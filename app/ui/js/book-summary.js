/* Shared book facts for both the Library details flap and the full book page (#library/<id>/details),
   so the two can never disagree on year, pages, reading time at your own pace, progress, chapters,
   marks, notes, or description. */
import { A, api } from './archive.js';
import { on } from './bus.js';
import { h } from './dom.js';
import { displayHeadingTitle, headingIndexAt, headingsOf } from './found-headings.js';
import { localDate } from './mind/dates.js';
import { count } from './pieces.js';
import { through } from './read.js';
import { openLabel } from './router.js';
import { runs } from './script.js';
import { store } from './store.js';
import { pace } from '../reading/days.js';
import { scheduleQuietSample } from './book-pages-browser.js';
import { createBookPageModel } from './places/book-pages-count.js';

export const fmtDate = raw => {
  if (!raw) return '';
  const d = localDate(raw);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};

export function fmtLastRead(w, bookSessions = null) {
  let latestMs = 0;
  let latestIso = '';
  const considerDate = raw => {
    if (!raw) return;
    const d = localDate(raw);
    const ms = d.getTime();
    if (!Number.isNaN(ms) && ms > latestMs) { latestMs = ms; latestIso = raw; }
  };
  const considerMs = ms => {
    if (Number.isFinite(ms) && ms > latestMs) { latestMs = ms; latestIso = ''; }
  };
  considerDate(w.lastOpened);
  considerMs(store.when('place.' + w.id));
  considerMs(store.when('last.' + w.id));
  if (Array.isArray(bookSessions)) {
    for (const s of bookSessions) considerDate(s.end || s.start);
  }
  if (!latestMs) return '';
  const d = latestIso ? localDate(latestIso) : new Date(latestMs);
  if (Number.isNaN(d.getTime())) return '';
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const thatDay = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diffDays = Math.round((today.getTime() - thatDay.getTime()) / 86400000);
  if (diffDays === 0) return 'today';
  if (diffDays === 1) return 'yesterday';
  const sameYear = d.getFullYear() === today.getFullYear();
  return d.toLocaleDateString('en-GB', sameYear
    ? { day: 'numeric', month: 'short' }
    : { day: 'numeric', month: 'short', year: 'numeric' });
}

export function cleanChapterLabel(label) {
  let s = String(label || '').replace(/^CHAPTER\s+(\d+)\.\s*/i, 'Ch. $1 · ').trim();
  const letters = s.replace(/[^A-Za-z]/g, '');
  if (letters.length >= 4 && s === s.toUpperCase() && s !== s.toLowerCase()) {
    const MINOR = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);
    const ROMAN = /^[IVXLCDM]+$/;
    s = s.replace(/[A-Za-z]+/g, (word, offset) => {
      if (ROMAN.test(word) && word.length <= 5) return word;
      const low = word.toLowerCase();
      if (offset > 0 && MINOR.has(low)) return low;
      return low.charAt(0).toUpperCase() + low.slice(1);
    });
  }
  return s;
}

export function formatReadingDuration(mins) {
  if (!Number.isFinite(mins) || mins <= 0) return '';
  const rounded = Math.max(1, Math.round(mins));
  if (rounded < 60) return count(rounded, 'minute');
  return count(Math.round(rounded / 60), 'hour');
}

// Lightweight shared reading-sessions cache so opening Library or switching books computes
// reading pace at most once instead of hitting /api/reading/sessions on every click.
let sessionCache = null;
let sessionPromise = null;
const SESSION_TTL_MS = 30_000;

on('archive:changed', () => { sessionCache = null; });

export function cachedReadingSessions() {
  if (sessionCache && Date.now() - sessionCache.at < SESSION_TTL_MS) return sessionCache;
  return null;
}

export async function loadReadingSessions() {
  const hit = cachedReadingSessions();
  if (hit) return hit;
  if (!sessionPromise) {
    sessionPromise = api('GET', '/api/reading/sessions')
      .then(res => {
        const rows = Array.isArray(res?.rows) ? res.rows : [];
        const byBook = new Map();
        for (const r of rows) {
          if (!r?.book) continue;
          let list = byBook.get(r.book);
          if (!list) byBook.set(r.book, list = []);
          list.push(r);
        }
        sessionCache = {
          at: Date.now(),
          rows,
          byBook,
          overallPace: pace(rows),
        };
        return sessionCache;
      })
      .catch(() => ({ at: Date.now(), rows: [], byBook: new Map(), overallPace: null }))
      .finally(() => { sessionPromise = null; });
  }
  return sessionPromise;
}

export function descriptionParagraphs(w) {
  const raw = typeof w?.description === 'string' ? w.description.trim() : '';
  if (!raw || /^(?:null|undefined)$/i.test(raw)) return [];
  return raw
    .split(/\n\s*\n+/)
    .map(p => p.trim())
    .filter(p => p && !/^(?:null|undefined)$/i.test(p));
}

const HYPHEN_TOKEN = /\S[-\u2010\u2012\u2013]\S/;

/**
 * Populate a book title element so hyphenated words (such as "Moby-Dick;") stay whole
 * instead of splitting at their own hyphen, while keeping exact plain-text content.
 */
export function setTitleContent(el, title) {
  if (!el) return;
  const text = String(title || '');
  if (!HYPHEN_TOKEN.test(text)) {
    el.textContent = text;
    return;
  }
  const parts = text.split(/(\s+)/);
  const nodes = [];
  for (const part of parts) {
    if (!part) continue;
    if (HYPHEN_TOKEN.test(part)) {
      nodes.push(h('span', { class: 'bk-nowrap' }, part));
    } else {
      nodes.push(document.createTextNode(part));
    }
  }
  el.replaceChildren(...nodes);
}

function measureTitleLayout(heading) {
  const cs = getComputedStyle(heading);
  const lh = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 20) * 1.15;
  const avail = heading.clientWidth;
  const lineTops = [];
  const pushTop = top => {
    if (!lineTops.some(t => Math.abs(t - top) <= lh * 0.45)) lineTops.push(top);
  };
  let splitWord = false;
  const rg = document.createRange();
  const tw = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
  for (let tn; (tn = tw.nextNode());) {
    const allowHyphenBreak = Boolean(tn.parentElement?.classList?.contains('bk-nowrap-break'));
    const tokenRe = allowHyphenBreak ? /[^\s\-\u2010\u2012\u2013]+/gu : /\S+/gu;
    for (const m of tn.data.matchAll(tokenRe)) {
      rg.setStart(tn, m.index);
      rg.setEnd(tn, m.index + m[0].length);
      const rects = [...rg.getClientRects()].filter(q => q.width > 0.5 && q.height > 0.5);
      for (const r of rects) pushTop(r.top);
      if (rects.length > 1 && Math.abs(rects.at(-1).top - rects[0].top) > lh * 0.45) splitWord = true;
    }
  }
  const overflowingSpans = [];
  for (const sp of heading.querySelectorAll('.bk-nowrap:not(.bk-nowrap-break)')) {
    if (sp.getBoundingClientRect().width > avail + 1.5) overflowingSpans.push(sp);
  }
  const overflows = heading.scrollWidth > avail + 1.5 || overflowingSpans.length > 0;
  return { lines: lineTops.length, splitWord, overflows, overflowingSpans };
}

/**
 * Fit a book title cleanly in the Library details flap and on the book's own page:
 * - Never splits a hyphenated word at its hyphen when it fits without shrinking the title
 *   below 80% of its display size; very long compounds wrap cleanly at their hyphen.
 * - Steps the font size down gently so an ordinary title sits in 1 or 2 balanced lines.
 */
export function fitBalancedTitle(heading, { ordinaryChars = 32 } = {}) {
  if (!heading || !heading.isConnected) return;
  heading.style.fontSize = '';
  const nowrapSpans = [...heading.querySelectorAll('.bk-nowrap')];
  for (const sp of nowrapSpans) sp.classList.remove('bk-nowrap-break');
  const avail = heading.clientWidth;
  if (avail < 40) return;
  const text = (heading.textContent || '').trim();
  if (!text) return;
  // Only genuinely short ordinary titles (not subtitled works) aim for 1–2 balanced lines;
  // longer and subtitled titles stay at full heading size and wrap naturally.
  const hasSubtitle = /[:—–]\s|\s-\s/.test(text);
  const maxLines = (!hasSubtitle && text.length <= ordinaryChars) ? 2 : Infinity;
  const cs = getComputedStyle(heading);
  const startFs = parseFloat(cs.fontSize) || 24;
  const rootCs = getComputedStyle(document.documentElement);
  const bodyFs = parseFloat(rootCs.getPropertyValue('--t-2')) || 15;
  // Never crush a heading down to body/author size just to trim lines; keep a clear heading size (>= 22px and >= 1.35x body).
  const lineFloorFs = Math.max(Math.min(startFs, Math.max(22, +(bodyFs * 1.35).toFixed(1))), +(startFs * 0.62).toFixed(1));
  const longHyphenFloorFs = Math.max(lineFloorFs, +(startFs * 0.81).toFixed(1));
  const overflowFloorFs = Math.max(15, bodyFs);

  let releasedHyphen = false;
  for (const sp of nowrapSpans) {
    if (sp.textContent.length > 14 && sp.getBoundingClientRect().width * (longHyphenFloorFs / startFs) > avail - 2) {
      sp.classList.add('bk-nowrap-break');
      releasedHyphen = true;
    }
  }

  let m = measureTitleLayout(heading);
  if (!m.splitWord && !m.overflows && m.lines <= maxLines) return;

  let fs = startFs;

  if (m.overflowingSpans.length) {
    const widest = Math.max(...m.overflowingSpans.map(sp => sp.getBoundingClientRect().width));
    if (widest > avail) {
      const needed = Math.floor(startFs * ((avail - 3) / widest) * 10) / 10;
      const anyLong = m.overflowingSpans.some(sp => sp.textContent.length > 14);
      const spanFloor = anyLong ? longHyphenFloorFs : lineFloorFs;
      if (needed >= spanFloor) {
        fs = needed;
        heading.style.fontSize = fs + 'px';
        m = measureTitleLayout(heading);
      } else {
        for (const sp of m.overflowingSpans) sp.classList.add('bk-nowrap-break');
        releasedHyphen = true;
        m = measureTitleLayout(heading);
      }
    }
  }

  const balanceFloorFs = releasedHyphen ? longHyphenFloorFs : lineFloorFs;
  if (m.lines > maxLines && fs > balanceFloorFs) {
    const beforeBalanceFs = fs;
    for (let i = 0; i < 10 && fs > balanceFloorFs && m.lines > maxLines; i++) {
      fs = Math.max(balanceFloorFs, +(fs * 0.93).toFixed(1));
      heading.style.fontSize = fs + 'px';
      m = measureTitleLayout(heading);
    }
    // If stepping down to the heading floor still cannot hit maxLines, keep the size before line-balancing.
    if (m.lines > maxLines && !m.splitWord && !m.overflows) {
      fs = beforeBalanceFs;
      heading.style.fontSize = beforeBalanceFs < startFs ? beforeBalanceFs + 'px' : '';
      m = measureTitleLayout(heading);
    }
  }

  // Only shrink below lineFloorFs when a single unbreakable word still physically overflows or splits mid-word.
  for (let i = 0; i < 14 && fs > overflowFloorFs && (m.splitWord || m.overflows); i++) {
    fs = Math.max(overflowFloorFs, +(fs * 0.93).toFixed(1));
    heading.style.fontSize = fs + 'px';
    m = measureTitleLayout(heading);
  }

  if (m.overflowingSpans.length) {
    for (const sp of m.overflowingSpans) sp.classList.add('bk-nowrap-break');
  }
}

/**
 * Render a book's cleaned description capped to 2–3 paragraphs with a quiet "More" / "Less" toggle.
 * Returns null if the book has no description.
 */
export function renderDescription(w, { maxParas = 3, maxChars = 480, className = 'bk-desc' } = {}) {
  const paras = descriptionParagraphs(w);
  if (!paras.length) return null;

  // Choose the preview slice: at most maxParas paragraphs, stopping early if adding another would exceed maxChars
  // (always keeping at least the first paragraph, trimmed cleanly on a word boundary if it is enormous).
  const preview = [];
  let len = 0;
  let truncated = false;
  for (let i = 0; i < paras.length; i++) {
    const p = paras[i];
    if (i >= maxParas) { truncated = true; break; }
    if (i === 0 && p.length > maxChars) {
      const cut = p.slice(0, maxChars).replace(/\s+\S*$/, '').replace(/[,;:\s–—-]+$/, '');
      preview.push((cut || p.slice(0, maxChars)) + '…');
      truncated = true;
      break;
    }
    if (i > 0 && len + p.length > maxChars) {
      truncated = true;
      break;
    }
    preview.push(p);
    len += p.length;
  }

  let expanded = false;
  const wrap = h('div', { class: className, ...runs(paras[0], w.lang) });
  const toggle = truncated
    ? h('button', {
      type: 'button',
      class: 'word bk-desc-more',
      'aria-expanded': 'false',
      onclick: () => { expanded = !expanded; paint(); },
    }, 'More')
    : null;
  const paint = () => {
    const shown = expanded ? paras : preview;
    for (const p of [...wrap.querySelectorAll('.bk-desc-p')]) p.remove();
    const nodes = shown.map(text => h('p', { class: 'bk-desc-p', dir: 'auto' }, text));
    if (toggle) {
      toggle.setAttribute('aria-expanded', String(expanded));
      toggle.textContent = expanded ? 'Less' : 'More';
      if (toggle.parentElement !== wrap) wrap.append(toggle);
      for (const n of nodes) wrap.insertBefore(n, toggle);
    } else {
      wrap.append(...nodes);
    }
  };
  paint();
  return wrap;
}

/**
 * Compute all shared book facts for Library and the full book page.
 * Pace-based duration is computed ONLY when the person's own reading pace is known.
 */
export function bookSummary(w, { sessions = null, overallPace = null, pageModel = null } = {}) {
  const isManuscript = w.id.startsWith('ms-');
  const model = isManuscript ? null : (pageModel || createBookPageModel(w));
  if (model && !model.complete && !model.scanOnly) scheduleQuietSample(w);
  const place = store.get('place.' + w.id, null);
  const rawProgress = Math.max(0, Math.min(1, w.progress || 0));
  const here = model ? model.pageForPlace(place, rawProgress) : { page: 0, frac: rawProgress, exact: false };
  const progress = isManuscript ? 0 : (rawProgress >= 1 ? 1 : (rawProgress > 0 || place ? here.frac : 0));
  const currentPage = model ? (progress >= 1 ? model.total : here.page) : 0;
  const currentPageExact = Boolean(model && (progress >= 1 ? model.complete : here.exact));
  const pct = (!model?.scanOnly && progress > 0)
    ? (progress >= 1 ? 100 : Math.min(99, Math.round(progress * 100)))
    : 0;

  const bookRows = Array.isArray(sessions) ? sessions : (cachedReadingSessions()?.byBook.get(w.id) || []);
  const sharedPace = overallPace ?? cachedReadingSessions()?.overallPace ?? null;
  const ownPace = pace(bookRows) || sharedPace || null;
  const wpm = ownPace?.wpm > 0 ? ownPace.wpm : 0;

  const totalChars = model ? model.chapters.reduce((n, c) => n + (c.chars || 0), 0) : 0;
  const totalWords = model?.hasPages
    ? (totalChars ? Math.round(totalChars / 5.2) : Math.round(model.total * 285))
    : 0;

  let totalMins = 0;
  let minsLeft = 0;
  let timePhrase = '';
  if (!isManuscript && !model?.scanOnly && totalWords > 0 && wpm > 0) {
    totalMins = Math.max(1, Math.round(totalWords / wpm));
    minsLeft = Math.max(1, Math.round(totalWords * (1 - progress) / wpm));
    if (progress > 0 && progress < 1) {
      const dur = formatReadingDuration(minsLeft);
      if (dur) timePhrase = `about ${dur} left`;
    } else if (progress === 0) {
      const dur = formatReadingDuration(totalMins);
      if (dur) timePhrase = `about ${dur}`;
    }
  }

  const pageWord = model?.hasPages ? ((model.complete ? '' : '~') + count(model.total, 'page')) : '';
  const lastRead = isManuscript ? '' : fmtLastRead(w, bookRows);

  const marks = (A.annotations || []).filter(a => a.workId === w.id && !a.waits);
  const markCount = marks.length || w.annotationCount || 0;
  const noteCount = marks.filter(a => a.note && a.note.trim()).length;
  const bestMark = marks.findLast(a => a.note && a.note.trim()) || marks.findLast(a => a.quote && a.quote.trim()) || null;

  const foundHds = !isManuscript ? headingsOf(w) : [];
  const currentChapterId = store.get('last.' + w.id, null) || place?.textId || null;
  const currentHeadingIdx = foundHds.length
    ? headingIndexAt(w, place || (currentChapterId ? { textId: currentChapterId } : null))
    : -1;
  const chapters = foundHds.length
    ? foundHds.map((hd, idx) => {
      const startPage = model?.headingPage ? model.headingPage(hd) : 1;
      return {
        id: hd.textId,
        blockId: hd.blockId,
        headingIdx: idx,
        opening: Boolean(hd.opening),
        label: hd.title,
        cleanLabel: displayHeadingTitle(hd.title),
        startPage,
        found: true,
      };
    })
    : (model
      ? model.chapters.filter(c => c.label).map(c => ({ ...c, cleanLabel: cleanChapterLabel(c.label) }))
      : []);
  const chapterTotal = foundHds.length
    ? (chapters.filter(c => !c.opening).length || chapters.length)
    : chapters.length;

  let openWord;
  if (isManuscript) {
    openWord = 'Write';
  } else if (through(w)) {
    openWord = 'Read again';
  } else if (progress > 0 && progress < 1 && model?.hasPages && currentPage >= 1) {
    openWord = `Continue on page ${currentPageExact ? '' : '~'}${model.formatPage(currentPage)}`;
  } else {
    openWord = openLabel(w);
  }

  return {
    isManuscript,
    pageModel: model,
    progress,
    currentPage,
    currentPageExact,
    pct,
    pageWord,
    wpm,
    totalMins,
    minsLeft,
    timePhrase,
    lastRead,
    marks,
    markCount,
    noteCount,
    bestMark,
    chapters,
    chapterTotal,
    currentChapterId,
    currentHeadingIdx,
    collections: (w.collections || []).map(c => (c == null ? '' : String(c).trim())).filter(c => c && !/^(?:null|undefined)$/i.test(c)),
    openWord,
    sessions: bookRows,
  };
}

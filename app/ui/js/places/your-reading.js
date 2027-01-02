import { pageRange } from '../page-range.js';
// Your reading — Candles on a table. Nothing from this page is put in the corpus.
import { A, api, openBook } from '../archive.js';
import { on } from '../bus.js';
import '../book-pages-browser.js';
import { h } from '../dom.js';
import { nothing, toast } from '../pieces.js';
import { openTarget } from '../router.js';
import { scale } from '../scale.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { readingDays, pace } from '../../reading/days.js';
import { dayPph, bookRemaining, buildCandleTable, formatDuration, realChapterName } from '../../reading/candles-data.js';
import { lastLineChoice, stillReading, through } from '../read.js';
import { chapterNameAt } from '../found-headings.js';
import { flameSvg, renderCandlesCanvas, renderMonthStubs } from '../../reading/candles-art.js';
import { buildBookForeEdge } from '../../reading/flat-book.js';
import { createBookPageModel, formatPage } from './book-pages-count.js';

const titleOf = id => A.get(id)?.short || A.get(id)?.title || 'A book no longer here';
const dateLong = key => new Date(key + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
const weekdayOf = key => new Date(key + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long' });
const weekdayShort = key => new Date(key + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' });
const hourOf = row => new Date(row.start).toLocaleTimeString('en-US', {
  hour: 'numeric', minute: '2-digit', second: row.seconds < 60 ? '2-digit' : undefined,
}).toLowerCase();
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const pageSpan = (a, b) => (a === b ? `p.\u00a0${a}` : `p.\u00a0${a} to ${b}`);

// Whole-book page numbers matching the Reader (book-pages-count.js).
function countedRows(rows) {
  const models = new Map();
  return rows.map(row => {
    const work = A.get(row.book), words = A.get(row.chapter)?.words;
    if (!work || !words) return { ...row, pages: 0 };
    if (!models.has(work)) models.set(work, createBookPageModel(work));
    const chapter = models.get(work).byId.get(row.chapter);
    return { ...row, pages: chapter ? chapter.pages * row.words / words : 0 };
  });
}

export function eveningSpan(passages) {
  const spans = passages.filter(p => p?.p0 != null && p.p1 != null);
  if (!spans.length) return '';
  return pageSpan(formatPage(Math.min(...spans.map(p => p.p0))), formatPage(Math.max(...spans.map(p => p.p1))));
}

/**
 * Chapter label for one book's rows in an evening caption:
 * - Single chapter: that chapter's name (when it is a real chapter name).
 * - Multiple chapters (or multiple discovered headings): "Start to End" when both ends
 *   have real chapter names, or "" (pages only) so a multi-chapter span is never
 *   attributed to only one of its chapters.
 */
export function eveningChapterLabel(rows, getPassage, bookTitle = '') {
  if (!rows?.length) return '';
  let loRow = rows[0], hiRow = rows.at(-1);
  let loP = Infinity, hiP = -Infinity;
  for (const r of rows) {
    const info = getPassage(r);
    if (info?.p0 != null && info.p0 < loP) { loP = info.p0; loRow = r; }
    if (info?.p1 != null && info.p1 > hiP) { hiP = info.p1; hiRow = r; }
  }
  const loInfo = getPassage(loRow);
  const hiInfo = getPassage(hiRow);
  const startName = realChapterName(loInfo?.startChTitle ?? loInfo?.chTitle, bookTitle);
  const endName = realChapterName(hiInfo?.chTitle ?? hiInfo?.startChTitle, bookTitle);
  const multi = rows.some(r => r.chapter !== rows[0].chapter)
    || Boolean(startName && endName && startName !== endName);
  if (!multi) return endName || startName || '';
  if (startName && endName) return startName === endName ? startName : `${startName} to ${endName}`;
  return '';
}

async function resolvePassage(row) {
  const work = A.get(row.book);
  if (!work) return null;
  if (!A.get(row.chapter)) {
    try { await openBook(row.book); } catch { return null; }
  }
  const chapter = A.get(row.chapter);
  if (!chapter || chapter.workId !== row.book) return null;
  const denom = Math.max(1, chapter.words || row.to || row.from || 1);
  const startFrac = row.from > 0 ? Math.min(1, row.from / denom) : 0;
  const endFrac = row.to > 0 ? Math.min(1, row.to / Math.max(1, chapter.words || row.to)) : startFrac;
  const startChTitle = chapterNameAt(work, { textId: row.chapter, frac: startFrac }, chapter, { hideRange: true });
  const chTitle = chapterNameAt(work, { textId: row.chapter, frac: endFrac }, chapter, { hideRange: true });
  let p0 = null, p1 = null;
  if (row.to > row.from) {
    const model = createBookPageModel(work);
    if (model.byId.has(row.chapter)) {
      const ch = model.byId.get(row.chapter);
      const at = word => model.pageForFraction(ch.f0 + (ch.f1 - ch.f0) *
        Math.min(1, (word + 0.5) / Math.max(1, chapter.words || row.to)));
      p0 = at(row.from);
      p1 = at(row.to - 1);
    }
  }
  return { startChTitle, chTitle, p0, p1 };
}

export function mount(main, route, ctx) {
  const page = h('div', { class: 'page even yr-page cd-page' });
  main.append(page);

  const rs = route?.restored && route.state && typeof route.state === 'object' ? route.state : null;
  if (rs) route.restored = false;

  let sessions = [];
  let activeLive = null;
  let data = null;
  let table = null;
  let activeMonth = rs?.month || null;
  let selectedDate = rs?.date || null;
  let hoverDate = null;
  let hoverBook = false;
  let focusedKeyboardDate = null;
  let editingDate = null;
  let remaining = null;
  let foreEdge = null;
  let remainingForBook = null;
  let pendingFocusRestore = false;
  let focusBookAfterRepaint = false;
  let lastPtrX = NaN;
  let lastPtrY = NaN;
  let busy = false;
  let trash = null;
  let resizeObs = null;
  let liveTimer = null;
  let dead = false;
  let monthsNav = null;
  let monthsCanvas = null;
  let monthsKey = '';
  const passageCache = new WeakMap();
  const phraseCache = new Map();
  const phraseInFlight = new Set();

  // Persistent page header and book-control nodes so late async redraws patch in place
  // without detaching focused or pressed buttons/links.
  const headPeriodEl = h('span', { class: 'cd-period' });
  const headUndoBtn = actionBtn('Step back', () => mutate('restore', { trash }), { class: 'word cd-undo' });
  const headRightEl = h('div', { class: 'cd-head-right' }, headPeriodEl);
  const headElPersistent = h('div', { class: 'yr-head cd-head' },
    h('h1', null, 'Your reading'),
    headRightEl);

  let currentOnStillReading = null;
  const bookHitEl = h('a', {
    class: 'cd-book-hit',
    onpointerenter() {
      if (editingDate || hoverBook) return;
      hoverBook = true;
      hoverDate = null;
      focusedKeyboardDate = null;
      repaintPointer();
    },
    onpointerleave() {
      if (!hoverBook) return;
      hoverBook = false;
      repaintPointer();
    },
    onfocus() {
      if (editingDate || hoverBook) return;
      hoverBook = true;
      hoverDate = null;
      focusedKeyboardDate = null;
      repaintPointer();
    },
    onblur() {
      if (!hoverBook) return;
      hoverBook = false;
      repaintPointer();
    },
  });
  const waxLeftEl = h('div', { class: 'cd-book-left cd-wax-left' });
  const bookInfoEl = h('div', { class: 'cd-book-info' });
  const bookGoLinkEl = h('a', { class: 'cd-laid-go' });
  const bookTitleLinkEl = h('a', { class: 'cd-book-title' });
  const bookTitleDivEl = h('div', { class: 'cd-book-title' });
  const bookSubEl = h('div', { class: 'cd-laid-ch' });
  const bookSubText = document.createTextNode('');
  const stillBtnEl = h('button', {
    type: 'button',
    class: 'word still-reading',
    onclick: () => currentOnStillReading?.(),
  }, 'Still reading');
  bookSubEl.append(bookSubText);
  const bookPaceEl = h('div', { class: 'cd-book-pace' });

  /** Ensures `parent` holds `child` before `beforeEl` without detaching `child` if already in place. */
  function ensureChild(parent, child, beforeEl = null) {
    if (child.parentElement === parent
      && (beforeEl === null ? child.nextSibling === null : (child === beforeEl || child.nextSibling === beforeEl))) {
      return;
    }
    parent.insertBefore(child, beforeEl);
  }

  function bookColor(id) {
    return A.get(id)?.spineColor || '#80674c';
  }

  /** Finds the most recently opened book in progress (same cues as Library), or null if none was ever opened. */
  function findOpenBook() {
    const works = (A.works || []).filter(w => w && !w.guide && !String(w.id).startsWith('ms-'));
    const openedAt = w => Math.max(store.when('place.' + w.id), store.when('last.' + w.id));
    const candidates = works.filter(w => {
      const p = store.get('place.' + w.id, null);
      const lastId = store.get('last.' + w.id, null);
      return Boolean(p || lastId || openedAt(w) > 0 || w.lastOpened || (w.progress > 0 && w.progress < 1) || /reading/i.test(String(w.status || '')));
    });
    if (!candidates.length) return null;
    candidates.sort((a, b) =>
      openedAt(b) - openedAt(a)
      || String(b.lastOpened || '').localeCompare(String(a.lastOpened || ''))
      || ((b.progress > 0 && b.progress < 1) ? 1 : 0) - ((a.progress > 0 && a.progress < 1) ? 1 : 0)
      || (b.progress || 0) - (a.progress || 0));
    const w = candidates[0];
    const place = store.get('place.' + w.id, null);
    const chapterId = place?.textId || store.get('last.' + w.id, null) || w.anchorTexts?.[0] || w.toc?.[0]?.textId || '';
    const ch = chapterId ? A.get(chapterId) : null;
    const pm = chapterId ? createBookPageModel(w) : null;
    const pmEntry = pm?.byId.get(chapterId) || null;
    let placeFrac = Number.isFinite(place?.book) && place.book > 0 ? place.book
      : Number.isFinite(w.progress) && w.progress > 0 ? w.progress : 0;
    if (!placeFrac && pmEntry) placeFrac = Math.max(0.02, pmEntry.f0);
    const rawChTitle = chapterNameAt(w, { textId: chapterId, block: place?.block, book: place?.book }, ch || pmEntry?.label || '');
    const cleanChTitle = rawChTitle && rawChTitle !== chapterId ? realChapterName(rawChTitle, w.short || w.title || '') : '';
    return {
      work: w,
      chapterId,
      chapterTitle: cleanChTitle,
      placeFrac: Math.max(0.02, Math.min(0.98, placeFrac || 0.04)),
      href: openTarget(w.id) || ('#reader/' + encodeURIComponent(chapterId || w.id)),
    };
  }

  function actionBtn(label, fn, attrs = {}) {
    return h('button', { type: 'button', class: 'word', onclick: fn, ...attrs }, label);
  }

  async function mutate(op, body) {
    if (busy) return;
    busy = true;
    try {
      const result = await api('POST', '/api/reading/sessions/' + op, body);
      trash = result.trash || null;
      if (result.incomplete) {
        toast('Some readings could not be moved. Step back to restore the others.', 10000);
      } else if (op === 'trim') {
        toast('Sitting trimmed.', 5000, trash ? { label: 'Step back', run: () => mutate('restore', { trash }) } : null);
      } else if (op === 'remove') {
        toast('Moved to the trash.', 5000, trash ? { label: 'Step back', run: () => mutate('restore', { trash }) } : null);
      } else {
        toast('Reading restored.');
      }
      if (dead || !page.isConnected) return;
      editingDate = null;
      hoverDate = null;
      focusedKeyboardDate = null;
      phraseCache.clear();
      await reload();
    } catch (e) {
      toast(e.message);
    } finally {
      busy = false;
    }
  }

  function describeCandle(slot) {
    const books = [...slot.day.books.keys()].map(titleOf).join(', ');
    const pauses = slot.notches.length ? `, ${slot.notches.length === 1 ? 'got up once' : `got up ${slot.notches.length} times`}` : '';
    return `${weekdayOf(slot.date)} ${dateLong(slot.date)} · ${books} · ${formatDuration(slot.seconds, { long: true })}${pauses}`;
  }

  function ensurePhrases(slot) {
    if (!slot?.rows?.length) return;
    const pending = slot.rows.filter(r => !r.live && r.kind !== 'aside' && r.id && !phraseCache.has(r.id) && !phraseInFlight.has(r.id)).map(r => r.id);
    // A single evening can now have more rows than the phrases endpoint accepts.
    for (let i = 0; i < pending.length; i += 40) fetchPhrases(slot, pending.slice(i, i + 40));
  }

  function fetchPhrases(slot, ids) {
    for (const id of ids) phraseInFlight.add(id);
    const q = encodeURIComponent(ids.join(','));
    api('GET', '/api/reading/phrases?ids=' + q).then(res => {
      const map = res?.phrases || {};
      for (const id of ids) {
        phraseInFlight.delete(id);
        phraseCache.set(id, map[id] || null);
      }
      if (!dead && page.isConnected && lastLayout && (hoverDate === slot.date || focusedKeyboardDate === slot.date)) {
        if (stageStale()) redrawStage();
        else paintDynamic(lastLayout);
      }
    }).catch(() => {
      for (const id of ids) phraseInFlight.delete(id);
    });
  }

  /** Returns the opening and closing whole phrases read across one evening, or null. */
  function eveningWords(slot) {
    if (!slot?.rows?.length) return null;
    const found = slot.rows.map(r => phraseCache.get(r.id)).filter(Boolean);
    if (!found.length) return null;
    const first = found[0], last = found.at(-1);
    const open = first.open || '';
    let close = last.close || (last !== first ? last.open || '' : '');
    if (close && close.toLowerCase() === open.toLowerCase()) close = '';
    if (!open) return null;
    return close ? `${open} \u2026 ${close}` : open;
  }

  function ensurePassages(slot) {
    if (!slot) return;
    const missing = slot.rows.filter(row => !passageCache.has(row));
    if (!missing.length) return;
    Promise.all(missing.map(async row => {
      const res = await resolvePassage(row);
      passageCache.set(row, res);
    })).then(() => {
      if (!dead && page.isConnected && lastLayout) {
        if (stageStale()) redrawStage();
        else paintDynamic(lastLayout);
      }
    }).catch(() => {});
  }

  /** Patches concise book + chapter + whole-book pages in place inside `host` so links stay connected. */
  function patchEveningBooks(host, slot, trailingNodes = []) {
    const byBook = [];
    for (const row of slot.rows) {
      let grp = byBook.find(g => g.book === row.book);
      if (!grp) { grp = { book: row.book, rows: [] }; byBook.push(grp); }
      grp.rows.push(row);
    }
    const existingLinks = new Map(
      [...host.querySelectorAll('.cd-cap-book[data-book]')].map(el => [el.dataset.book, el]),
    );
    const keep = new Set();
    const parts = [];
    byBook.forEach((grp, idx) => {
      if (idx > 0) parts.push(document.createTextNode(idx === byBook.length - 1 ? ', and ' : ', '));
      const last = grp.rows.at(-1);
      const name = titleOf(grp.book);
      const bookHref = last?.chapter ? '#reader/' + encodeURIComponent(last.chapter) : openTarget(grp.book);
      const exists = Boolean(A.get(grp.book));
      const wantTag = exists ? 'A' : 'SPAN';
      let el = existingLinks.get(grp.book);
      if (!el || el.tagName !== wantTag) {
        el = exists
          ? h('a', { class: 'cd-cap-book', 'data-book': grp.book, href: bookHref }, name)
          : h('span', { class: 'cd-cap-book', 'data-book': grp.book }, name);
      } else {
        if (exists) {
          if (el.getAttribute('href') !== bookHref) el.setAttribute('href', bookHref);
        }
        if (el.textContent !== name) el.textContent = name;
      }
      keep.add(el);
      const chName = byBook.length === 1 ? eveningChapterLabel(grp.rows, r => passageCache.get(r), name) : '';
      const pages = eveningSpan(grp.rows.map(row => passageCache.get(row)));
      if (chName || pages) {
        let headSpan = el.parentElement?.classList.contains('cd-cap-head') ? el.parentElement : null;
        if (!headSpan) headSpan = h('span', { class: 'cd-cap-head' }, el);
        const tailText = (chName ? `, ${chName}` : '') + (pages ? ',' : '');
        const afterEl = el.nextSibling;
        if (tailText) {
          if (afterEl && afterEl.nodeType === 3) {
            if (afterEl.nodeValue !== tailText) afterEl.nodeValue = tailText;
            while (afterEl.nextSibling) afterEl.nextSibling.remove();
          } else {
            while (el.nextSibling) el.nextSibling.remove();
            headSpan.append(document.createTextNode(tailText));
          }
        } else {
          while (el.nextSibling) el.nextSibling.remove();
        }
        keep.add(headSpan);
        parts.push(headSpan);
        if (pages) {
          parts.push(document.createTextNode(' '));
          const pgSpan = h('span', { class: 'cd-cap-pages' }, pages);
          keep.add(pgSpan);
          parts.push(pgSpan);
        }
      } else {
        parts.push(el);
      }
    });
    for (const extra of trailingNodes) if (extra) { keep.add(extra); parts.push(extra); }
    for (const child of [...host.childNodes]) {
      if (!keep.has(child)) child.remove();
    }
    let cursor = host.firstChild;
    for (const part of parts) {
      if (part === cursor) {
        cursor = cursor.nextSibling;
      } else {
        host.insertBefore(part, cursor);
      }
    }
  }

  // ---------- Stage (Canvas + Stable Interactive Hit Layer + Dynamic Callouts + Popover) ----------
  const stage = h('div', { class: 'cd-stage' });
  const canvas = h('canvas', { class: 'cd-canvas', 'aria-hidden': 'true' });
  const ticksLayer = h('div', { class: 'cd-ticks', 'aria-hidden': 'true' });
  const groupLayer = h('div', { class: 'cd-group', role: 'group', 'aria-label': 'Reading candles' });
  const flamesLayer = h('div', { class: 'cd-flames', 'aria-hidden': 'true' });
  const calloutsLayer = h('div', { class: 'cd-callouts', 'aria-live': 'polite' });
  const popLayer = h('div', { class: 'cd-pop-layer' });
  const overlay = h('div', { class: 'cd-overlay' }, ticksLayer, groupLayer, flamesLayer, calloutsLayer, popLayer);
  stage.append(canvas, overlay);
  let lastLayout = null;

  function positionPopover(pop, candle, layout) {
    const popW = Math.round(Math.min(340, Math.max(270, layout.W * 0.24), Math.max(220, innerWidth - 24)));
    pop.style.width = popW + 'px';
    pop.style.maxHeight = '';
    const sr = stage.getBoundingClientRect();
    const headEl = document.getElementById('head');
    const hr = headEl?.getBoundingClientRect();
    const headVis = Boolean(hr && hr.height > 0 && parseFloat(getComputedStyle(headEl).opacity) > 0.1);
    const leftBar = document.documentElement.dataset.nav === 'left';
    const vpLeft = (headVis && leftBar && hr.right > 12 ? Math.ceil(hr.right) + 8 : 12) - sr.left;
    const vpRight = (innerWidth - 12) - sr.left;
    const vpTop = Math.max(12, headVis && !leftBar ? Math.ceil(hr.bottom) + 8 : 12) - sr.top;
    const vpBottom = (innerHeight - 12) - sr.top;
    const availH = Math.max(120, Math.floor(vpBottom - vpTop));
    if (pop.offsetHeight > availH) pop.style.maxHeight = availH + 'px';

    const w = pop.offsetWidth || popW;
    const h = pop.offsetHeight || (56 + candle.slot.rows.length * 64);
    const minL = Math.max(8, Math.ceil(vpLeft));
    const maxL = Math.max(minL, Math.floor(Math.min(layout.W - 8, vpRight) - w));
    const minT = Math.max(8, Math.ceil(vpTop));
    const maxT = Math.max(minT, Math.floor(Math.min(layout.H - 8, vpBottom) - h));
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

    const PAD = 10;
    const notes = [...calloutsLayer.querySelectorAll('.cd-note, .cd-follow')]
      .map(el => el.getBoundingClientRect())
      .filter(r => r.width > 0 && r.height > 0)
      .map(r => ({
        left: r.left - sr.left - PAD,
        top: r.top - sr.top - PAD,
        right: r.right - sr.left + PAD,
        bottom: r.bottom - sr.top + PAD,
      }));
    const candleBox = {
      left: candle.x - candle.w / 2 - 8,
      top: Math.min(candle.wickY - 24, candle.topY - 8),
      right: candle.x + candle.w / 2 + 8,
      bottom: layout.tableY,
    };

    const overlapArea = (ax, ay, box) => {
      const ox = Math.max(0, Math.min(ax + w, box.right) - Math.max(ax, box.left));
      const oy = Math.max(0, Math.min(ay + h, box.bottom) - Math.max(ay, box.top));
      return ox * oy;
    };

    const preferRight = candle.x < layout.W * 0.56;
    const rightX = clamp(candle.x + candle.w / 2 + 16, minL, maxL);
    const leftX = clamp(candle.x - candle.w / 2 - w - 16, minL, maxL);
    const baseY = clamp(Math.round(candle.topY - 10), minT, maxT);
    const xOrder = preferRight ? [rightX, leftX] : [leftX, rightX];

    const cands = [];
    const push = (lx, ly) => cands.push({ left: clamp(Math.round(lx), minL, maxL), top: clamp(Math.round(ly), minT, maxT) });
    for (const x of xOrder) {
      push(x, baseY);
      for (const n of notes) {
        push(x, n.top - h);
        push(x, n.bottom);
      }
      push(x, maxT);
      push(x, minT);
    }
    for (const n of notes) {
      push(n.left - w, baseY);
      push(n.right, baseY);
      push(n.left - w, maxT);
      push(n.right, maxT);
      push(candle.x - w / 2, n.top - h);
      push(candle.x - w / 2, n.bottom);
    }

    let best = cands[0], bestScore = Infinity;
    for (let i = 0; i < cands.length; i++) {
      const c = cands[i];
      const noteHit = notes.reduce((sum, n) => sum + overlapArea(c.left, c.top, n), 0);
      const candleHit = overlapArea(c.left, c.top, candleBox);
      const belowTable = Math.max(0, c.top + h - layout.tableY) * 4;
      const dist = Math.hypot(c.left - xOrder[0], c.top - baseY);
      const score = noteHit * 1e6 + (candleHit > 0 ? 1e4 + candleHit : 0) + belowTable + dist + i * 0.1;
      if (score < bestScore) { bestScore = score; best = c; }
    }
    pop.style.left = best.left + 'px';
    pop.style.top = best.top + 'px';
  }

  /** Keep corrections tied to individual saved rows, even when several count together. */
  function buildPopover(candle, layout) {
    const { slot } = candle;
    const pop = h('div', {
      class: 'cd-pop',
      'data-date': slot.date,
      role: 'dialog',
      'aria-label': `Correct ${dateLong(slot.date)}`,
      onclick: e => e.stopPropagation(),
      onkeydown: e => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          editingDate = null;
          redrawStage();
          focusCandle(slot.date);
        }
      },
    });
    pop.append(h('div', { class: 'cd-pop-head' },
      h('span', null, `${dateLong(slot.date)} · ${formatDuration(slot.seconds)}`),
      h('button', {
        type: 'button', class: 'cd-pop-close', 'aria-label': 'Close',
        onclick: () => { editingDate = null; redrawStage(); focusCandle(slot.date); },
      }, '×')));

    function timeEditor(row) {
      // Trimming keeps at least one minute. A shorter row can only be removed.
      if (row.seconds < 60) return { editor: h('span', { class: 'cd-trim-inline' }, (Math.round(row.seconds) || '<1') + ' sec') };
      const origMins = Math.round(row.seconds / 60);
      let currentMins = origMins;

      const input = h('input', {
        type: 'number',
        class: 'cd-min-input',
        min: 0,
        max: origMins,
        step: 1,
        value: String(origMins),
        'aria-label': `Minutes for ${titleOf(row.book)} at ${hourOf(row)}`,
      });
      const keepBtn = h('button', {
        type: 'button',
        class: 'word cd-keep',
        hidden: true,
        onclick: () => commitTrim(),
      }, 'Keep');

      function syncValue(next) {
        const clamped = Math.max(0, Math.min(origMins, Math.round(next)));
        currentMins = clamped;
        input.value = String(clamped);
        keepBtn.hidden = clamped === origMins;
        keepBtn.textContent = clamped === 0 ? 'Remove' : 'Keep';
      }

      function commitTrim() {
        const val = parseInt(input.value, 10);
        if (!Number.isFinite(val) || val === origMins) return;
        if (val <= 0) {
          mutate('remove', { id: row.id });
        } else if (val < origMins) {
          mutate('trim', { id: row.id, seconds: val * 60 });
        }
      }

      input.addEventListener('input', () => {
        const v = parseInt(input.value, 10);
        if (!Number.isFinite(v)) { keepBtn.hidden = true; return; }
        currentMins = Math.max(0, Math.min(origMins, v));
        keepBtn.hidden = currentMins === origMins;
        keepBtn.textContent = currentMins === 0 ? 'Remove' : 'Keep';
      });
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); commitTrim(); }
      });

      const stepSize = () => (currentMins > 15 ? 5 : 1);
      const minus = h('button', {
        type: 'button', class: 'cd-step', 'aria-label': 'Shorter',
        onclick: () => syncValue(currentMins - stepSize()),
      }, '−');
      const plus = h('button', {
        type: 'button', class: 'cd-step', 'aria-label': 'Longer',
        onclick: () => syncValue(currentMins + stepSize()),
      }, '+');

      const editor = h('span', { class: 'cd-trim-inline' }, minus, input, plus, h('span', { class: 'cd-min-unit' }, 'min'));
      return { editor, keepBtn };
    }

    const list = h('div', { class: 'cd-pop-rows' });
    for (const row of slot.rows) {
      if (row.live) {
        list.append(h('div', { class: 'cd-pop-row is-live' },
          h('div', { class: 'cd-pop-line' },
            h('strong', null, titleOf(row.book)),
            h('span', { class: 'cd-pop-at' }, hourOf(row)),
            h('span', { class: 'cd-trim-inline' }, `${formatDuration(row.seconds)} · reading now`)),
          A.get(row.book) ? h('div', { class: 'cd-pop-acts' },
            h('a', { class: 'word cd-open', href: openTarget(row.book) }, 'Open')) : null));
        continue;
      }
      const { editor, keepBtn } = timeEditor(row);
      const rowEl = h('div', { class: 'cd-pop-row' },
        h('div', { class: 'cd-pop-line' },
          h('strong', null, titleOf(row.book)),
          h('span', { class: 'cd-pop-at' }, hourOf(row)),
          editor),
        h('div', { class: 'cd-pop-acts' },
          keepBtn,
          actionBtn('Remove', () => mutate('remove', { id: row.id }), {
            class: 'word cd-danger',
            'aria-label': `Remove ${titleOf(row.book)} at ${hourOf(row)}`,
          }),
          A.get(row.book) ? h('a', { class: 'word cd-open', href: row.chapter ? '#reader/' + encodeURIComponent(row.chapter) : openTarget(row.book) }, 'Open') : null));
      list.append(rowEl);
    }
    pop.append(list);
    return pop;
  }

  function focusCandle(date) {
    overlay.querySelector(`.cd-hit[data-date="${date}"]`)?.focus();
  }

  function selectCandle(date, { focus = false, openEdit = false } = {}) {
    selectedDate = date;
    if (focus) hoverDate = null;
    const hadEdit = Boolean(editingDate);
    if (openEdit) editingDate = editingDate === date ? null : date;
    else editingDate = null;
    const slot = table?.candles.find(c => c.date === date) || null;
    ensurePassages(slot);
    ensurePhrases(slot);
    if (!openEdit && !hadEdit && groupLayer.childElementCount > 0) {
      for (const el of groupLayer.children) {
        const on = el.dataset?.date === date;
        el.tabIndex = on ? 0 : -1;
        el.classList.toggle('is-selected', on);
      }
      if (focus) {
        focusedKeyboardDate = date;
        focusCandle(date);
      }
      repaintPointer();
      return;
    }
    redrawStage();
    if (openEdit && editingDate) {
      overlay.querySelector('.cd-pop input, .cd-pop button')?.focus();
    } else if (focus) {
      focusCandle(date);
    }
  }

  let monthsRaf = 0;
  function scheduleMonthsCanvas() {
    if (monthsRaf || dead || !monthsCanvas || !monthsNav || !table?.multiMonth) return;
    monthsRaf = requestAnimationFrame(() => {
      monthsRaf = 0;
      if (!dead) redrawMonthsCanvas();
    });
  }
  function redrawMonthsCanvas() {
    if (monthsRaf) { cancelAnimationFrame(monthsRaf); monthsRaf = 0; }
    if (!monthsCanvas || !monthsNav || !table?.multiMonth || !monthsNav.isConnected) return;
    renderMonthStubs(monthsCanvas, monthsNav, {
      months: table.months,
      themeId: state.theme,
      night: state.light === 'night',
      u: scale,
    });
  }

  function paintDynamic(layout) {
    const clearance = Math.max(26, 22 * scale);
    if (!layout || !table || table.empty) return;
    const pointedCandle = editingDate ? null : (
      (hoverDate && layout.candles.find(c => c.slot.date === hoverDate))
      || (focusedKeyboardDate && layout.candles.find(c => c.slot.date === focusedKeyboardDate))
      || null
    );
    const pointedDate = pointedCandle?.slot.date || null;

    // 1. Engraved day numbers along the front edge of the table (density follows slot width, no jump at day 8/10/14)
    ticksLayer.replaceChildren();
    const totalSlots = table.slots.length;
    const slotStep = (layout.candleRight - layout.candleLeft) / Math.max(1, totalSlots);
    const litDate = pointedDate || selectedDate;
    const litCandle = layout.candles.find(c => c.slot.date === litDate);
    const litEmpty = layout.empties.find(e => e.slot.date === litDate);
    const litX = litCandle ? litCandle.x : litEmpty?.x ?? null;
    for (let si = 0; si < totalSlots; si++) {
      const s = table.slots[si];
      const candle = layout.candles.find(c => c.slot.date === s.date);
      const empty = layout.empties.find(e => e.slot.date === s.date);
      const x = candle ? candle.x : empty?.x;
      if (x == null) continue;
      let label = '';
      if (totalSlots > 1) {
        const dayNum = +s.date.slice(8, 10);
        if (slotStep >= 62 * scale) {
          label = weekdayShort(s.date);
        } else if (slotStep >= 28 * scale) {
          label = String(dayNum);
        } else if (s.date === litDate) {
          label = String(dayNum);
        } else if (si === 0 || dayNum % 5 === 0 || si === totalSlots - 1) {
          if (litX == null || Math.abs(x - litX) >= 22 * scale) label = String(dayNum);
        }
      }
      if (!label) continue;
      ticksLayer.append(h('span', {
        class: 'cd-tick' + (s.date === litDate ? ' is-on' : '') + (!s.day ? ' is-empty' : ''),
        style: { left: x + 'px', top: (layout.tableY + layout.tableThickness + 12) + 'px' },
      }, label));
    }

    // 2. Plain-word callouts: patch notes in place so focused/pressed links & buttons stay connected!
    const existingNotes = [...calloutsLayer.children].filter(el => el.classList.contains('cd-note'));
    const keptNotes = new Set();
    const pruneNotes = () => {
      for (const el of existingNotes) if (!keptNotes.has(el)) el.remove();
    };

    // Geometry obstacles in .cd-stage coordinates (account for folded .cd-head extending into the top margin).
    const headEl = stage.previousElementSibling;
    const headOver = headEl ? Math.max(0, headEl.getBoundingClientRect().bottom - stage.getBoundingClientRect().top) : 0;
    const flameW = layout.flameW || Math.round((table.mode === 'single' ? 30 : 21) * scale);
    const flameH = Math.round(flameW * 34 / 24);
    // Clears the flame SVG plus the largest theme aura/rays/stars/glow above wickY (up to Lucubration's 52u halo & Habitus stipples).
    const flameClearTop = Math.max(flameH + 28 * scale, (68 + 18 * (layout.near || 0)) * scale);
    // Clears Tacet's ±46u acoustic hairpins & Lucubration's ±52u glow horizontally.
    const flameHalfW = Math.max(flameW / 2 + 24 * scale, 52 * scale);
    const minTop = Math.round(headOver + 8 * scale);
    const maxBottom = Math.round(layout.tableY - 12 * scale);

    const flameBoxes = layout.candles.filter(c => c.slot.burning).map(c => ({
      c,
      x0: c.x - flameHalfW,
      x1: c.x + flameHalfW,
      y0: c.wickY - flameClearTop,
      y1: c.wickY + 8 * scale,
    }));
    const bookBox = layout.book ? {
      x0: layout.book.x - 14 * scale,
      x1: layout.W,
      y0: Math.min(layout.book.waxTopY - 42 * scale, layout.book.y - 16 * scale),
      y1: layout.tableY,
    } : null;

    const hitArea = (a, b) => {
      const dx = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
      const dy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
      return dx > 0 && dy > 0 ? dx * dy : 0;
    };
    const hitsAnyFlame = (box) => flameBoxes.some(f => hitArea(box, f) > 0);
    const candleBoxOf = (c, pad = 10) => ({
      x0: c.x - c.w / 2 - pad,
      x1: c.x + c.w / 2 + pad,
      y0: c.wickY - 14 * scale,
      y1: layout.tableY,
    });
    const hitsCandle = (box, c, pad = 10) => {
      if (hitArea(box, candleBoxOf(c, pad)) > 0) return true;
      if (c.slot.burning) {
        const fb = flameBoxes.find(f => f.c === c);
        if (fb && hitArea(box, fb) > 0) return true;
      }
      return false;
    };
    const obstacleOverlap = (box, { pad = 10, ignore = null, includeBook = true } = {}) => {
      let area = 0;
      for (const c of layout.candles) {
        if (c === ignore) continue;
        area += hitArea(box, candleBoxOf(c, pad));
      }
      for (const f of flameBoxes) {
        if (f.c === ignore) continue;
        area += hitArea(box, f);
      }
      if (includeBook && bookBox) area += hitArea(box, bookBox);
      return area;
    };
    const ceilingInSpan = (x0, x1, { pad = 12, ignore = null, includeBook = true } = {}) => {
      let top = layout.tableY;
      for (const c of layout.candles) {
        if (c === ignore) continue;
        const half = c.slot.burning ? flameHalfW : c.w / 2 + pad;
        if (c.x + half > x0 && c.x - half < x1) {
          top = Math.min(top, c.slot.burning ? c.wickY - flameClearTop : c.wickY - 16 * scale);
        }
      }
      if (includeBook && bookBox && bookBox.x1 > x0 && bookBox.x0 < x1) {
        top = Math.min(top, bookBox.y0);
      }
      return top;
    };

    if (!layout.candles.length && table.mode !== 'laid') {
      const backMonth = table.lastCandleOverall?.slice(0, 7);
      const backLabel = backMonth ? new Date(backMonth + '-15T12:00:00').toLocaleDateString('en-GB', { month: 'long' }) : '';
      const cx = Math.round((layout.candleLeft + layout.candleRight) / 2);
      const silentKey = `${table.heading}|${backMonth && backMonth !== table.activeMonth ? backMonth : ''}`;
      let silentNote = existingNotes.find(el => el.classList.contains('cd-silent-note') && el.dataset.silentKey === silentKey);
      if (!silentNote) {
        silentNote = h('div', {
          class: 'cd-note cd-center cd-silent-note',
          'data-silent-key': silentKey,
        },
        h('div', null, `${table.heading} — no evenings read.`),
        backMonth && backMonth !== table.activeMonth
          ? h('div', { class: 'cd-silent-back' }, actionBtn(`Return to ${backLabel}`, () => selectMonth(backMonth)))
          : null);
        calloutsLayer.append(silentNote);
      }
      silentNote.style.left = cx + 'px';
      silentNote.style.top = Math.round(layout.tableY - 72 * scale) + 'px';
      keptNotes.add(silentNote);
      pruneNotes();
    } else if (pointedCandle) {
      const pc = pointedCandle;
      const { slot } = pc;
      const notes = [];
      const speed = dayPph({ rows: countedRows(slot.rows) });
      const dayPagesHr = speed.measured ? Math.round(speed.pph) : 0;
      if (dayPagesHr > 0 && slot.words >= 120) notes.push(dayPagesHr + ' pages an hour');
      if (slot.notches.length === 1) notes.push('got up once');
      else if (slot.notches.length > 1) notes.push(`got up ${slot.notches.length} times`);
      if (slot.burning && slot.live) notes.push('burning now');

      const words = eveningWords(slot);
      const leafMaxW = Math.round(Math.min(340 * scale, Math.max(220, layout.W * 0.24)));
      let leaf = existingNotes.find(el => el.classList.contains('cd-follow') && el.dataset.date === slot.date);
      if (!leaf) {
        leaf = h('div', { class: 'cd-note cd-follow', 'data-date': slot.date },
          h('div', { class: 'cd-cap-head' }, h('span', { class: 'cd-cap-date' }), document.createTextNode('')),
          h('div', { class: 'cd-cap-sub' }));
        calloutsLayer.append(leaf);
      }
      keptNotes.add(leaf);
      pruneNotes();
      leaf.classList.remove('is-center', 'is-right', 'is-left', 'has-ground');
      leaf.style.left = '0px';
      leaf.style.top = '0px';
      leaf.style.maxWidth = leafMaxW + 'px';
      const capHead = leaf.querySelector('.cd-cap-head');
      capHead.firstChild.textContent = dateLong(slot.date);
      capHead.lastChild.nodeValue = ` · ${formatDuration(slot.seconds, { long: true })}`;
      const capSub = leaf.querySelector('.cd-cap-sub');
      let capMeta = capSub.querySelector('.cd-cap-meta');
      if (notes.length) {
        if (!capMeta) capMeta = h('span', { class: 'cd-cap-meta' });
        capMeta.textContent = ` · ${notes.join(' · ')}`;
      } else {
        capMeta = null;
      }
      patchEveningBooks(capSub, slot, capMeta ? [capMeta] : []);
      let wordsEl = leaf.querySelector('.cd-words');
      if (words) {
        if (!wordsEl) { wordsEl = h('blockquote', { class: 'cd-words' }); leaf.append(wordsEl); }
        wordsEl.textContent = words;
      } else {
        wordsEl?.remove();
      }

      const lw = leaf.offsetWidth;
      const lh = leaf.offsetHeight;
      const edgePad = 10;
      const clampX = (x) => Math.max(edgePad, Math.min(layout.W - lw - edgePad, x));
      const clampY = (y) => Math.max(minTop, Math.min(maxBottom - lh, y));
      const ownSideClear = pc.slot.burning ? flameHalfW + 10 * scale : pc.w / 2 + Math.max(16 * scale, 14);
      const ownTopClear = pc.slot.burning ? pc.wickY - flameClearTop : pc.wickY - 18 * scale;

      const candidates = [];
      const tryCand = (x, y, align, pref = 0) => {
        if (x < edgePad - 1 || x + lw > layout.W - edgePad + 1) return;
        if (y < minTop - 1 || y + lh > maxBottom + 1) return;
        const box = { x0: x, x1: x + lw, y0: y, y1: y + lh };
        if (hitsAnyFlame(box) || hitsCandle(box, pc, 10)) return;
        const overlap = obstacleOverlap(box, { pad: 10, ignore: pc, includeBook: true });
        const dx = Math.abs((x + lw / 2) - pc.x);
        const dy = Math.abs((y + lh / 2) - Math.max(minTop + lh / 2, pc.topY + 24 * scale));
        candidates.push({ x, y, align, overlap, pref, dx, dy });
      };

      // 1. Empty sky directly above the pointed candle (lifted above the tallest candle its width would cross).
      for (const [ax, align, pref] of [
        [clampX(pc.x - lw / 2), 'is-center', 0],
        [clampX(pc.x - pc.w / 2), 'is-right', 1],
        [clampX(pc.x + pc.w / 2 - lw), 'is-left', 1],
      ]) {
        const ceil = Math.min(ownTopClear, ceilingInSpan(ax, ax + lw, { pad: 10, ignore: pc }));
        const ay = ceil - lh - 10 * scale;
        if (ay >= minTop) tryCand(ax, ay, align, pref);
      }

      // 2. Beside the pointed candle (right and left): at candle height, lifted above crossed neighbours, or at top clear air.
      const xRight = pc.x + ownSideClear;
      const xLeft = pc.x - ownSideClear - lw;
      const sideBaseY = clampY(Math.min(pc.topY + 4 * scale, pc.wickY - lh * 0.35));
      for (const [sx, align] of [[xRight, 'is-right'], [xLeft, 'is-left']]) {
        if (sx < edgePad - 1 || sx + lw > layout.W - edgePad + 1) continue;
        tryCand(sx, sideBaseY, align, 0);
        const sideCeil = ceilingInSpan(sx, sx + lw, { pad: 10, ignore: pc });
        const liftedY = sideCeil - lh - 10 * scale;
        if (liftedY >= minTop) tryCand(sx, liftedY, align, 1);
        tryCand(sx, minTop, align, 2);
      }

      // 3. Fallback when tightly hemmed in (e.g. short viewport): allow horizontal clamp beside pc while staying clear of pc & all flames.
      if (!candidates.length) {
        const rightFit = Math.max(xRight, layout.W - lw - edgePad);
        const leftFit = Math.min(xLeft, edgePad);
        for (const [sx, align] of [[clampX(xRight), 'is-right'], [clampX(xLeft), 'is-left'], [rightFit, 'is-right'], [leftFit, 'is-left']]) {
          for (const sy of [minTop, sideBaseY, clampY(pc.topY - lh * 0.5)]) {
            tryCand(sx, sy, align, 4);
          }
        }
      }

      // Prefer zero-overlap empty air first (closest to the candle), otherwise lowest overlap with soft paper ground.
      candidates.sort((a, b) => {
        const aClear = a.overlap === 0 ? 0 : 1;
        const bClear = b.overlap === 0 ? 0 : 1;
        if (aClear !== bClear) return aClear - bClear;
        if (a.overlap !== b.overlap) return a.overlap - b.overlap;
        // Among equally clear spots, prefer ones close vertically & horizontally so the candle stays unmistakably linked.
        const aScore = a.dy * 0.9 + a.dx * 0.55 + a.pref * 18;
        const bScore = b.dy * 0.9 + b.dx * 0.55 + b.pref * 18;
        return aScore - bScore;
      });

      const best = candidates[0] || {
        x: clampX(pc.x + ownSideClear <= layout.W - lw - edgePad ? pc.x + ownSideClear : pc.x - ownSideClear - lw),
        y: minTop,
        align: pc.x < layout.W / 2 ? 'is-right' : 'is-left',
        overlap: 1,
      };

      leaf.classList.add(best.align);
      leaf.style.left = Math.round(best.x) + 'px';
      leaf.style.top = Math.round(best.y) + 'px';
      const placedBox = {
        x0: Math.round(best.x),
        x1: Math.round(best.x) + leaf.offsetWidth,
        y0: Math.round(best.y),
        y1: Math.round(best.y) + leaf.offsetHeight,
      };
      if (best.overlap > 0 || obstacleOverlap(placedBox, { pad: 10, ignore: pc, includeBook: true }) > 0) {
        leaf.classList.add('has-ground');
      }
    } else if (table.mode === 'laid' || (hoverBook && !editingDate)) {
      // Laid table or hovering the resting book/unlit wax: keep the sky clear for its own callout.
      pruneNotes();
    } else {
      const todayCandle = layout.candles.find(c => c.slot.isToday) || layout.candles.at(-1);
      const activeRun = table.runs.find(r => r.active && r.length >= 2)
        || (table.activeChain?.dates.length >= 2 && todayCandle?.slot.isToday ? { members: [todayCandle.slot], length: table.activeChain.dates.length, active: true } : null)
        || table.runs.find(r => r.longest && r.length >= 2);
      const streakText = activeRun
        ? (activeRun.active ? `${activeRun.length} days in a row` : `Longest run · ${activeRun.length} days in a row`)
        : '';

      let todayNote = null;
      if (todayCandle) {
        const { slot } = todayCandle;
        const pauses = slot.notches.length === 1 ? ' · got up once' : slot.notches.length > 1 ? ` · got up ${slot.notches.length} times` : '';
        const dayGap = Math.round((Date.parse(table.today + 'T12:00:00Z') - Date.parse(slot.date + 'T12:00:00Z')) / 86400000);
        const whenLine = slot.isToday
          ? `${formatDuration(slot.seconds)} today${pauses}`
          : `${dayGap > 0 && dayGap <= 6 ? weekdayOf(slot.date) : dateLong(slot.date)}, ${formatDuration(slot.seconds)}${pauses}`;

        const hasStreak = Boolean(streakText && activeRun?.active);
        const flameTopForW = slot.burning ? todayCandle.wickY - flameClearTop : todayCandle.wickY - 26 * scale;
        const tallCrowd = layout.candles.filter(c => c !== todayCandle && c.wickY - 24 < flameTopForW);
        const crowdL = tallCrowd.filter(c => c.x < todayCandle.x);
        const crowdR = tallCrowd.filter(c => c.x > todayCandle.x);
        const clearLeft = crowdL.length ? Math.max(...crowdL.map(c => c.x + c.w / 2 + 24)) : 10;
        const clearRight = crowdR.length ? Math.min(layout.W - 10, ...crowdR.map(c => c.x - c.w / 2 - 24)) : layout.W - 10;
        const clearSpan = Math.max(240, clearRight - clearLeft);
        const maxW = Math.round(Math.min(480 * scale, clearSpan, Math.max(220, layout.W * 0.44)));
        let note = existingNotes.find(el => el.classList.contains('cd-note-today') && el.dataset.date === slot.date);
        if (!note) {
          note = h('div', { class: 'cd-note cd-note-today', 'data-date': slot.date },
            h('div', { class: 'cd-note-time' }),
            h('div', { class: 'cd-note-book' }));
          calloutsLayer.append(note);
        }
        todayNote = note;
        keptNotes.add(note);
        note.classList.remove('is-center', 'is-right', 'is-left', 'has-ground');
        note.style.left = '0px';
        note.style.top = '0px';
        note.style.maxWidth = maxW + 'px';
        let streakDiv = note.querySelector('.cd-note-streak');
        if (hasStreak) {
          if (!streakDiv) { streakDiv = h('div', { class: 'cd-note-streak' }); note.prepend(streakDiv); }
          streakDiv.textContent = streakText;
        } else {
          streakDiv?.remove();
        }
        note.querySelector('.cd-note-time').textContent = whenLine;
        patchEveningBooks(note.querySelector('.cd-note-book'), slot);

        const nw = note.offsetWidth;
        const nh = note.offsetHeight;
        const edgePad = 10;
        const clampX = (x) => Math.max(edgePad, Math.min(layout.W - nw - edgePad, x));
        const flameTopY = slot.burning ? todayCandle.wickY - flameClearTop : todayCandle.wickY - 26 * scale;
        const sideClear = slot.burning ? flameHalfW + 10 * scale : todayCandle.w / 2 + 24 * scale;

        // Check whether a much taller immediate left neighbour casts a steep incoming thread right over today's wick.
        const steepLeftThread = layout.candles.some(c =>
          c !== todayCandle && c.x < todayCandle.x &&
          todayCandle.x - c.x < 260 * scale && c.wickY < todayCandle.wickY - 70 * scale);

        const pickToday = () => {
          const valid = (x, y, pad = 24) => {
            if (x < edgePad - 1 || x + nw > layout.W - edgePad + 1) return false;
            if (y < minTop - 1 || y + nh > maxBottom + 1) return false;
            const box = { x0: x, x1: x + nw, y0: y, y1: y + nh };
            if (hitsAnyFlame(box) || hitsCandle(box, todayCandle, 14)) return false;
            return obstacleOverlap(box, { pad, ignore: todayCandle, includeBook: true }) === 0;
          };

          // 1. Directly above the flame's highest point and glow (when there is room below the header).
          const aboveY = flameTopY - nh - 6 * scale;
          if (aboveY >= minTop && !steepLeftThread) {
            const cx = clampX(todayCandle.x - nw / 2);
            if (valid(cx, aboveY, 24)) return { x: cx, y: aboveY, align: 'is-center', overlap: 0 };
            // Try lifting cleanly above any nearby tall candle crowding one side while staying over today's candle.
            const ceil = Math.min(flameTopY, ceilingInSpan(cx, cx + nw, { pad: 24, ignore: todayCandle }));
            const liftedY = ceil - nh - 6 * scale;
            if (liftedY >= minTop && valid(cx, liftedY, 24)) return { x: cx, y: liftedY, align: 'is-center', overlap: 0 };
            // Or shift horizontally into the clear corridor directly above the flame.
            const blockers = layout.candles.filter(c => c !== todayCandle && c.wickY - 24 < flameTopY);
            const leftB = blockers.filter(c => c.x < todayCandle.x);
            const rightB = blockers.filter(c => c.x > todayCandle.x);
            const corL = leftB.length ? Math.max(...leftB.map(c => c.x + c.w / 2 + 24)) : edgePad;
            const corR = rightB.length ? Math.min(layout.W - edgePad, ...rightB.map(c => c.x - c.w / 2 - 24)) : layout.W - edgePad;
            if (corR - corL >= nw) {
              const sx = Math.max(corL, Math.min(corR - nw, todayCandle.x - nw * 0.35));
              if (valid(sx, aboveY, 24)) return { x: sx, y: aboveY, align: 'is-right', overlap: 0 };
            }
          }

          // 2. No room above (or steep thread): move BESIDE the flame (right or left), NEVER under it and NEVER under the header.
          const xRight = todayCandle.x + sideClear;
          const xLeft = todayCandle.x - sideClear - nw;
          // Anchor vertically beside the flame / top of candle, never below the candle top.
          const besideY = Math.max(minTop, Math.min(maxBottom - nh, Math.min(todayCandle.wickY - nh * 0.55, todayCandle.topY + 8 * scale)));
          for (const pad of [24, 14]) {
            const sides = [
              [xRight, 'is-right'],
              [xLeft, 'is-left'],
            ];
            for (const [sx, align] of sides) {
              if (valid(sx, besideY, pad)) return { x: sx, y: besideY, align, overlap: 0 };
              const sideCeil = ceilingInSpan(sx, sx + nw, { pad, ignore: todayCandle });
              const sideLift = sideCeil - nh - 10 * scale;
              if (sideLift >= minTop && valid(sx, sideLift, pad)) return { x: sx, y: sideLift, align, overlap: 0 };
              if (valid(sx, minTop, pad)) return { x: sx, y: minTop, align, overlap: 0 };
            }
          }

          // 3. Even if steepLeftThread skipped above, check above with 14px pad before falling back to ground beside.
          if (aboveY >= minTop) {
            const cx = clampX(todayCandle.x - nw / 2);
            if (valid(cx, aboveY, 14)) return { x: cx, y: aboveY, align: 'is-center', overlap: 0 };
          }

          // 4. Tight viewport fallback: stand beside the flame with minimum neighbour overlap (never crossing any flame!) and soft paper ground.
          const fallbacks = [];
          for (const [sx, align] of [[xRight, 'is-right'], [xLeft, 'is-left']]) {
            if (sx < edgePad - 1 || sx + nw > layout.W - edgePad + 1) continue;
            for (const sy of [besideY, minTop]) {
              const box = { x0: sx, x1: sx + nw, y0: sy, y1: sy + nh };
              if (hitsAnyFlame(box) || hitsCandle(box, todayCandle, 8)) continue;
              fallbacks.push({ x: sx, y: sy, align, overlap: obstacleOverlap(box, { pad: 8, ignore: todayCandle, includeBook: true }) });
            }
          }
          fallbacks.sort((a, b) => a.overlap - b.overlap);
          return fallbacks[0] || {
            x: xRight + nw <= layout.W - edgePad ? xRight : Math.max(edgePad, xLeft),
            y: minTop,
            align: xRight + nw <= layout.W - edgePad ? 'is-right' : 'is-left',
            overlap: 1,
          };
        };

        const placed = pickToday();
        note.classList.add(placed.align);
        if (placed.overlap > 0) note.classList.add('has-ground');
        note.style.left = Math.round(placed.x) + 'px';
        note.style.top = Math.round(placed.y) + 'px';
      }
      if (streakText && activeRun && !activeRun.active) {
        const runCandles = activeRun.members.map(m => layout.candles.find(c => c.slot.date === m.date)).filter(Boolean);
        if (runCandles.length) {
          const midX = (runCandles[0].x + runCandles.at(-1).x) / 2;
          const topY = Math.min(...runCandles.map(c => c.wickY));
          const sx = Math.max(layout.tableLeft + 100, Math.min(layout.candleRight - 100 * scale, midX));
          const streak = h('div', {
            class: 'cd-note cd-note-streak-only cd-center',
            style: { left: Math.round(sx) + 'px', top: Math.round(Math.max(minTop, topY - 48 * scale)) + 'px' },
          }, streakText);
          calloutsLayer.append(streak);
          const streakBoxAt = (y) => {
            const sw = streak.offsetWidth, sh = streak.offsetHeight;
            return { x0: sx - sw / 2, x1: sx + sw / 2, y0: y, y1: y + sh };
          };
          const touches = () => {
            if (!todayNote) return false;
            const a = streak.getBoundingClientRect(), b = todayNote.getBoundingClientRect();
            return a.left < b.right + 16 && a.right > b.left - 16 && a.top < b.bottom + 6 && a.bottom > b.top - 6;
          };
          const badAt = (y) => {
            if (y < minTop) return true;
            const box = streakBoxAt(y);
            return hitsAnyFlame(box) || obstacleOverlap(box, { pad: 10, includeBook: true }) > 0;
          };
          let sy = Math.max(minTop, Math.round(topY - 48 * scale));
          if (touches() || badAt(sy)) {
            const lifted = todayNote ? Math.floor(todayNote.offsetTop - streak.offsetHeight - 10) : sy;
            if (!badAt(lifted)) {
              streak.style.top = lifted + 'px';
              sy = lifted;
            }
            if (badAt(sy) || touches()) streak.remove();
            else keptNotes.add(streak);
          } else {
            keptNotes.add(streak);
          }
        }
      }
      pruneNotes();
    }

    // 3. Current book lying at the table's end (or centered on the laid table) + unburnt wax + time/pages left.
    // Reuse DOM nodes in place so late async data never drops keyboard focus or an in-progress mouse click.
    if (layout.book && table.currentBook) {
      const b = layout.book;
      const cur = table.currentBook;
      const work = A.get(cur.id);
      const bookExists = Boolean(work);
      const choice = bookExists && lastLineChoice(work), done = bookExists && through(work);
      const href = done ? '#reader/' + encodeURIComponent(cur.id) + '?from=start'
        : cur.href || openTarget(cur.id);
      const bookName = titleOf(cur.id);
      const bookActionLabel = done ? `Read ${bookName} again` : `Continue ${bookName}`;
      currentOnStillReading = () => {
        focusBookAfterRepaint = true;
        stillReading(A.get(cur.id));
        remainingForBook = null;
        loadBookRemaining();
        if (lastLayout && !stageStale()) repaintPointer();
        else scheduleStage(false);
      };

      if (bookExists) {
        const hitRight = b.waxX + b.waxW / 2 + 6;
        if (bookHitEl.getAttribute('href') !== href) bookHitEl.setAttribute('href', href);
        if (bookHitEl.getAttribute('aria-label') !== bookActionLabel) bookHitEl.setAttribute('aria-label', bookActionLabel);
        bookHitEl.style.left = Math.round(b.x - 6) + 'px';
        bookHitEl.style.top = Math.round(b.waxTopY - 12) + 'px';
        bookHitEl.style.width = Math.round(hitRight - (b.x - 6)) + 'px';
        bookHitEl.style.height = Math.round(b.tableY - b.waxTopY + 18) + 'px';
        if (bookHitEl.parentElement !== calloutsLayer) calloutsLayer.append(bookHitEl);
      } else {
        bookHitEl.remove();
      }

      const waxLabel = !done && remaining && !remaining.finished
        ? (!choice && remaining.remainingSeconds
          ? `${formatDuration(remaining.remainingSeconds)} left`
          : table.mode === 'laid' && remaining.remainingPages > 0
            ? `${plural(remaining.remainingPages, 'page')} left to read`
            : `${Math.max(1, Math.min(100, Math.round(remaining.remainingFrac * 100)))}% left to read`)
        : '';
      const placeWaxLabel = () => {
        if (waxLabel) {
          const waxTop = Math.max(8, Math.round(b.waxTopY - 34 * scale));
          const waxRightMargin = Math.max(54 * scale, layout.W - b.waxX);
          const waxLeft = Math.min(layout.W - 60 * scale, b.waxX);
          waxLeftEl.style.left = Math.round(waxLeft) + 'px';
          waxLeftEl.style.top = waxTop + 'px';
          waxLeftEl.style.maxWidth = Math.round(Math.max(110, waxRightMargin * 2)) + 'px';
          if (waxLeftEl.textContent !== waxLabel) waxLeftEl.textContent = waxLabel;
          if (waxLeftEl.parentElement !== calloutsLayer) calloutsLayer.append(waxLeftEl);
        } else {
          waxLeftEl.remove();
        }
      };

      if (table.mode === 'laid') {
        placeWaxLabel();
        bookTitleLinkEl.remove();
        bookTitleDivEl.remove();
        bookPaceEl.remove();
        const place = store.get('place.' + cur.id, null);
        const ch = cur.lastRow?.chapter ? A.get(cur.lastRow.chapter) : null;
        const chName = realChapterName(chapterNameAt(work, { textId: cur.lastRow?.chapter || place?.textId, block: place?.block, book: place?.book }, cur.chapterTitle || ch), bookName);
        const pct = cur.placeFrac >= 0.01 ? `${Math.round(cur.placeFrac * 100)}%` : '';
        const meta = [chName, pct].filter(Boolean).join(' · ');
        const boxW = Math.max(b.w + b.waxW + 140, 360);
        const boxLeft = Math.max(8, Math.min(layout.W - boxW - 8, Math.round(b.cx - boxW / 2)));
        const boxTop = Math.round(layout.tableY + layout.tableThickness + 16);

        bookInfoEl.className = 'cd-book-info is-laid';
        bookInfoEl.style.left = boxLeft + 'px';
        bookInfoEl.style.top = boxTop + 'px';
        bookInfoEl.style.width = boxW + 'px';
        if (bookGoLinkEl.getAttribute('href') !== href) bookGoLinkEl.setAttribute('href', href);
        if (bookGoLinkEl.textContent !== bookActionLabel) bookGoLinkEl.textContent = bookActionLabel;
        ensureChild(bookInfoEl, bookGoLinkEl, bookInfoEl.firstChild);

        const subText = done ? 'Finished'
          : choice === 'reading' ? [chName, 'Reading'].filter(Boolean).join(' · ')
            : meta;
        const showStill = done && choice === 'read';
        if (subText || showStill) {
          bookSubEl.className = 'cd-laid-ch';
          if (bookSubText.nodeValue !== subText) bookSubText.nodeValue = subText;
          if (bookSubText.parentElement !== bookSubEl) bookSubEl.prepend(bookSubText);
          if (showStill) {
            if (stillBtnEl.parentElement !== bookSubEl) bookSubEl.append(stillBtnEl);
          } else {
            stillBtnEl.remove();
          }
          if (bookSubEl.parentElement !== bookInfoEl) bookInfoEl.append(bookSubEl);
        } else {
          stillBtnEl.remove();
          bookSubEl.remove();
        }
        if (bookInfoEl.parentElement !== calloutsLayer) calloutsLayer.append(bookInfoEl);
      } else {
        bookGoLinkEl.remove();
        const waxTimeText = !choice && remaining && !remaining.finished && remaining.remainingSeconds
          ? `${formatDuration(remaining.remainingSeconds)} left`
          : '';
        placeWaxLabel();
        const subText = choice === 'reading' ? 'Reading' : done ? 'Finished' : remaining
          ? (remaining.finished
            ? 'Finished'
            : remaining.remainingPages > 0
              ? `${plural(remaining.remainingPages, 'page')} left`
              : '')
          : '';
        const p = remaining?.pace;
        const paceParts = [
          p?.pph > 0 ? `${p.pph}\u00a0pages\u00a0an\u00a0hour` : '',
          p?.wpm > 0 ? `${p.wpm}\u00a0words\u00a0a\u00a0minute` : '',
        ].filter(Boolean);
        const paceLine = paceParts.join('\u00a0· ');

        const boxW = Math.max(b.w + 72, 230);
        const bookCenterX = b.x + b.w / 2;
        const boxLeft = Math.max(layout.candleRight + 6, Math.min(layout.W - boxW, Math.round(bookCenterX - boxW / 2)));
        const boxTop = Math.round(layout.tableY + layout.tableThickness + 12);

        bookInfoEl.className = 'cd-book-info';
        bookInfoEl.style.left = boxLeft + 'px';
        bookInfoEl.style.top = boxTop + 'px';
        bookInfoEl.style.width = boxW + 'px';

        if (bookExists) {
          bookTitleDivEl.remove();
          if (bookTitleLinkEl.getAttribute('href') !== href) bookTitleLinkEl.setAttribute('href', href);
          if (bookTitleLinkEl.textContent !== bookName) bookTitleLinkEl.textContent = bookName;
          ensureChild(bookInfoEl, bookTitleLinkEl, bookInfoEl.firstChild);
        } else {
          bookTitleLinkEl.remove();
          if (bookTitleDivEl.textContent !== bookName) bookTitleDivEl.textContent = bookName;
          ensureChild(bookInfoEl, bookTitleDivEl, bookInfoEl.firstChild);
        }

        const showStill = Boolean(subText) && choice === 'read';
        if (subText) {
          bookSubEl.className = waxTimeText ? 'cd-book-pages' : 'cd-book-left';
          if (bookSubText.nodeValue !== subText) bookSubText.nodeValue = subText;
          if (bookSubText.parentElement !== bookSubEl) bookSubEl.prepend(bookSubText);
          if (showStill) {
            if (stillBtnEl.parentElement !== bookSubEl) bookSubEl.append(stillBtnEl);
          } else {
            stillBtnEl.remove();
          }
          ensureChild(bookInfoEl, bookSubEl, bookPaceEl.parentElement === bookInfoEl ? bookPaceEl : null);
        } else {
          stillBtnEl.remove();
          bookSubEl.remove();
        }

        if (paceLine) {
          if (bookPaceEl.textContent !== paceLine) bookPaceEl.textContent = paceLine;
          if (bookPaceEl.parentElement !== bookInfoEl) bookInfoEl.append(bookPaceEl);
        } else {
          bookPaceEl.remove();
        }

        if (bookInfoEl.parentElement !== calloutsLayer) calloutsLayer.append(bookInfoEl);
      }

      if (hoverBook && !editingDate && !pointedCandle) {
        const pctLeft = remaining ? Math.max(1, Math.min(100, Math.round(remaining.remainingFrac * 100))) : 0;
        const detailParts = done
          ? ['Finished', 'Read again']
          : [
              remaining?.remainingPages > 0 ? `${plural(remaining.remainingPages, 'page')} left` : '',
              remaining?.remainingSeconds
                ? `about ${formatDuration(remaining.remainingSeconds, { long: true })} at your pace`
                : pctLeft ? `${pctLeft}% of the book left` : '',
            ].filter(Boolean);
        const leafMaxW = Math.round(Math.min(300 * scale, Math.max(200, layout.W * 0.22)));
        const bookLeaf = h('div', {
          class: 'cd-note cd-follow cd-book-follow is-left has-ground',
          style: { left: '0px', top: '0px', maxWidth: leafMaxW + 'px' },
        },
        h('div', { class: 'cd-cap-head' }, done ? bookName : `Left in ${bookName}`),
        detailParts.length ? h('div', { class: 'cd-cap-sub' }, detailParts.join(' · ')) : null);
        calloutsLayer.append(bookLeaf);
        const lw = bookLeaf.offsetWidth, lh = bookLeaf.offsetHeight;
        const edgePad = 10;
        const lx = Math.max(edgePad, Math.min(layout.W - lw - edgePad, Math.round(b.x - lw - 16 * scale)));
        const ly = Math.max(minTop, Math.min(maxBottom - lh, Math.round(Math.min(b.y - lh - 12 * scale, b.waxTopY + 8 * scale))));
        bookLeaf.style.left = lx + 'px';
        bookLeaf.style.top = ly + 'px';
      }

      if (focusBookAfterRepaint) {
        focusBookAfterRepaint = false;
        (bookInfoEl.querySelector('a') || (bookHitEl.isConnected ? bookHitEl : null))?.focus({ preventScroll: true });
      }
    } else {
      currentOnStillReading = null;
      bookHitEl.remove();
      waxLeftEl.remove();
      bookInfoEl.remove();
    }
  }

  let lastStageW = 0, lastStageH = 0, lastStageScale = 0;
  const stageStale = () => !lastLayout || stage.clientWidth !== lastStageW || stage.clientHeight !== lastStageH || scale !== lastStageScale;

  function repaintPointer() {
    if (!table || table.empty || !stage.isConnected) return;
    if (stageStale()) { redrawStage(); return; }
    const pointedDate = editingDate ? null : (hoverDate || focusedKeyboardDate);
    const rendered = renderCandlesCanvas(canvas, stage, {
      table,
      themeId: state.theme,
      night: state.light === 'night',
      u: scale,
      remaining,
      foreEdge,
      bookColorFn: bookColor,
      hoverDate: pointedDate,
      selectedDate,
    });
    if (!rendered) return;
    lastLayout = rendered.layout;
    paintDynamic(rendered.layout);
  }

  let redrawRaf = 0, redrawNeedFull = false;
  function scheduleStage(full = true) {
    if (full) redrawNeedFull = true;
    if (redrawRaf || dead) return;
    redrawRaf = requestAnimationFrame(() => {
      redrawRaf = 0;
      const doFull = redrawNeedFull;
      redrawNeedFull = false;
      if (dead || !stage.isConnected) return;
      if (doFull || stageStale()) redrawStage();
      else repaintPointer();
    });
  }
  function redrawStage() {
    if (redrawRaf) { cancelAnimationFrame(redrawRaf); redrawRaf = 0; redrawNeedFull = false; }
    if (!table || table.empty || !stage.isConnected) return;
    const pointedDate = editingDate ? null : (hoverDate || focusedKeyboardDate);
    const rendered = renderCandlesCanvas(canvas, stage, {
      table,
      themeId: state.theme,
      night: state.light === 'night',
      u: scale,
      remaining,
      foreEdge,
      bookColorFn: bookColor,
      hoverDate: pointedDate,
      selectedDate,
    });
    if (!rendered) return;
    const { layout } = rendered;
    lastLayout = layout;
    lastStageW = layout.W;
    lastStageH = layout.H;
    lastStageScale = scale;
    const existingHits = new Map([...groupLayer.querySelectorAll('.cd-hit')].map(el => [el.dataset.date, el]));
    const keptHits = new Set();
    const existingPop = popLayer.firstElementChild;
    const keepPop = Boolean(editingDate && existingPop && existingPop.dataset?.date === editingDate);
    const existingFlames = new Map([...flamesLayer.querySelectorAll('.cd-flame')].map(el => [el.dataset.date, el]));
    const keptFlames = new Set();

    if (!keepPop) popLayer.replaceChildren();

    const dates = layout.candles.map(c => c.slot.date);
    const activeTargetDate = dates.includes(selectedDate) ? selectedDate : dates.at(-1);

    for (const c of layout.candles) {
      const { slot } = c;
      const isSelected = slot.date === activeTargetDate;
      const hitW = Math.max(28, Math.round(c.w + 10));
      const hitTop = Math.max(4, Math.round(c.wickY - (slot.burning ? 36 : 14)));
      const hitH = Math.max(44, Math.round(layout.tableY - hitTop + 14));
      const hitCls = 'cd-hit' + (slot.date === selectedDate ? ' is-selected' : '') + (slot.date === editingDate ? ' is-editing' : '');
      const hitAria = describeCandle(slot);

      let btn = existingHits.get(slot.date);
      if (!btn) {
        btn = h('button', {
          type: 'button',
          class: hitCls,
          'data-date': slot.date,
          onpointerenter(e) {
            const s = btn._slot;
            if (!s || editingDate) return;
            if (e.isTrusted && focusedKeyboardDate && e.clientX === lastPtrX && e.clientY === lastPtrY) return;
            if (e.isTrusted) { lastPtrX = e.clientX; lastPtrY = e.clientY; }
            hoverBook = false;
            hoverDate = s.date;
            focusedKeyboardDate = null;
            ensurePassages(s);
            ensurePhrases(s);
            repaintPointer();
          },
          onpointermove(e) {
            const s = btn._slot;
            if (!s || editingDate || !e.isTrusted) return;
            if (Math.abs(e.clientX - lastPtrX) < 2 && Math.abs(e.clientY - lastPtrY) < 2) return;
            lastPtrX = e.clientX;
            lastPtrY = e.clientY;
            if (hoverDate === s.date && !focusedKeyboardDate) return;
            hoverBook = false;
            hoverDate = s.date;
            focusedKeyboardDate = null;
            ensurePassages(s);
            ensurePhrases(s);
            repaintPointer();
          },
          onpointerleave() {
            const s = btn._slot;
            if (!s || editingDate) return;
            if (hoverDate === s.date) {
              hoverDate = null;
              repaintPointer();
            }
          },
          onfocus() {
            const s = btn._slot;
            if (!s || editingDate) return;
            hoverBook = false;
            hoverDate = null;
            selectedDate = s.date;
            focusedKeyboardDate = s.date;
            ensurePassages(s);
            ensurePhrases(s);
            repaintPointer();
          },
          onblur() {
            const s = btn._slot;
            if (s && focusedKeyboardDate === s.date) {
              focusedKeyboardDate = null;
              repaintPointer();
            }
          },
          onclick(e) {
            const s = btn._slot;
            if (!s) return;
            e.stopPropagation();
            selectCandle(s.date, { openEdit: true });
          },
          onkeydown(e) {
            const s = btn._slot, curDates = btn._dates || [];
            if (!s) return;
            const i = curDates.indexOf(s.date);
            if (e.key === 'PageUp') { e.preventDefault(); stepMonth(-1); return; }
            if (e.key === 'PageDown') { e.preventDefault(); stepMonth(1); return; }
            const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: curDates.length - 1 }[e.key];
            if (to == null) return;
            e.preventDefault(); e.stopPropagation();
            const next = curDates[Math.max(0, Math.min(curDates.length - 1, to))];
            if (next) selectCandle(next, { focus: true });
          },
        });
        groupLayer.append(btn);
      }
      btn._slot = slot;
      btn._dates = dates;
      btn.className = hitCls;
      btn.tabIndex = isSelected ? 0 : -1;
      btn.setAttribute('aria-label', hitAria);
      btn.setAttribute('aria-pressed', String(slot.date === editingDate));
      btn.style.left = Math.round(c.x - hitW / 2) + 'px';
      btn.style.top = hitTop + 'px';
      btn.style.width = hitW + 'px';
      btn.style.height = hitH + 'px';
      keptHits.add(btn);

      if (slot.burning) {
        const fw = layout.flameW || Math.round((table.mode === 'single' ? 30 : 21) * scale);
        const fh = Math.round(fw * 34 / 24);
        const leftPx = Math.round(c.x - fw / 2) + 'px';
        const topPx = Math.round(c.wickY - fh + 4 * scale) + 'px';
        const prev = existingFlames.get(slot.date);
        if (prev && prev.dataset.theme === state.theme) {
          prev.style.left = leftPx;
          prev.style.top = topPx;
          prev.style.width = fw + 'px';
          prev.style.height = fh + 'px';
          keptFlames.add(prev);
        } else {
          const el = h('span', {
            class: 'cd-flame',
            'data-date': slot.date,
            'data-theme': state.theme,
            'aria-hidden': 'true',
            html: flameSvg(state.theme),
            style: { left: leftPx, top: topPx, width: fw + 'px', height: fh + 'px' },
          });
          flamesLayer.append(el);
          keptFlames.add(el);
        }
      }
    }
    for (const el of existingHits.values()) {
      if (!keptHits.has(el)) el.remove();
    }
    for (const el of existingFlames.values()) {
      if (!keptFlames.has(el)) el.remove();
    }

    paintDynamic(layout);

    if (editingDate) {
      const candle = layout.candles.find(c => c.slot.date === editingDate);
      if (candle) {
        const pop = keepPop ? existingPop : buildPopover(candle, layout);
        if (!keepPop) popLayer.append(pop);
        positionPopover(pop, candle, layout);
      } else if (table.mode === 'laid') {
        // Laid table has no candle popover.
      } else {
        popLayer.replaceChildren();
      }
    } else if (pendingFocusRestore) {
      pendingFocusRestore = false;
      const target = groupLayer.querySelector('.cd-hit[tabindex="0"]')
        || calloutsLayer.querySelector('.cd-silent-back button')
        || monthsNav?.querySelector('.cd-m-btn.is-on');
      target?.focus({ preventScroll: true });
    }

    scheduleMonthsCanvas();
  }

  // ---------- Month ribbon with larger engraved candle stubs & theme label typography ----------
  function syncMonthRibbon() {
    if (!table || !table.multiMonth) {
      monthsNav?.remove();
      monthsNav = null;
      monthsCanvas = null;
      monthsKey = '';
      return null;
    }
    const yIdx = table.years.indexOf(table.activeYear);
    const visMonths = table.months.filter(m => !m.future);
    const key = [
      table.activeYear,
      yIdx > 0 ? table.years[yIdx - 1] : '',
      yIdx + 1 < table.years.length ? table.years[yIdx + 1] : '',
      visMonths.map(m => m.key).join(','),
    ].join('|');

    if (monthsNav && monthsNav.isConnected && monthsKey === key) {
      for (const m of visMonths) {
        const btn = monthsNav.querySelector(`.cd-m-btn[data-month="${m.key}"]`);
        if (!btn) continue;
        const aria = m.seconds > 0
          ? `${m.long} ${table.activeYear} · ${formatDuration(m.seconds, { long: true })} across ${plural(m.evenings, 'evening')}`
          : `${m.long} ${table.activeYear} · no reading`;
        btn.className = 'cd-m-btn' + (m.active ? ' is-on' : '') + (m.seconds === 0 ? ' is-silent' : '');
        btn.setAttribute('aria-pressed', String(m.active));
        btn.setAttribute('aria-label', aria);
      }
      let yrBooks = monthsNav.querySelector('.cd-yr-books');
      if (table.booksInYear >= 4) {
        if (!yrBooks) { yrBooks = h('span', { class: 'cd-yr-books' }); monthsNav.append(yrBooks); }
        yrBooks.textContent = `${table.booksInYear} books in ${table.activeYear}`;
      } else {
        yrBooks?.remove();
      }
      return monthsNav;
    }

    const activeBtn = monthsNav?.contains(document.activeElement) ? document.activeElement : null;
    const focusMonth = activeBtn?.dataset?.month || null;
    const focusStep = activeBtn?.dataset?.yrDir || null;

    const nav = h('nav', { class: 'cd-months', 'aria-label': 'Months' });
    const mCanvas = h('canvas', { class: 'cd-months-canvas', 'aria-hidden': 'true' });
    nav.append(mCanvas);

    if (yIdx > 0) {
      nav.append(actionBtn('‹ ' + table.years[yIdx - 1], () => selectYear(table.years[yIdx - 1]), { class: 'word cd-yr-step', 'data-yr-dir': 'prev' }));
    }
    const strip = h('div', { class: 'cd-month-strip' });
    for (const m of visMonths) {
      const aria = m.seconds > 0
        ? `${m.long} ${table.activeYear} · ${formatDuration(m.seconds, { long: true })} across ${plural(m.evenings, 'evening')}`
        : `${m.long} ${table.activeYear} · no reading`;
      strip.append(h('button', {
        type: 'button',
        class: 'cd-m-btn' + (m.active ? ' is-on' : '') + (m.seconds === 0 ? ' is-silent' : ''),
        'data-month': m.key,
        'aria-pressed': String(m.active),
        'aria-label': aria,
        onclick: () => selectMonth(m.key),
      }, h('span', { class: 'cd-m-name' }, m.short)));
    }
    nav.append(strip);
    if (yIdx + 1 < table.years.length) {
      nav.append(actionBtn(table.years[yIdx + 1] + ' ›', () => selectYear(table.years[yIdx + 1]), { class: 'word cd-yr-step', 'data-yr-dir': 'next' }));
    }
    if (table.booksInYear >= 4) {
      nav.append(h('span', { class: 'cd-yr-books' }, `${table.booksInYear} books in ${table.activeYear}`));
    }
    if (monthsNav && monthsNav.parentElement === page) monthsNav.replaceWith(nav);
    else if (stage.parentElement === page) stage.after(nav);
    monthsNav = nav;
    monthsCanvas = mCanvas;
    monthsKey = key;
    if (focusMonth) nav.querySelector(`.cd-m-btn[data-month="${focusMonth}"]`)?.focus({ preventScroll: true });
    else if (focusStep) (nav.querySelector(`.cd-yr-step[data-yr-dir="${focusStep}"]`) || nav.querySelector('.cd-m-btn.is-on'))?.focus({ preventScroll: true });
    return nav;
  }

  function selectMonth(mk, { restoreFocus = false } = {}) {
    activeMonth = mk;
    editingDate = null;
    hoverDate = null;
    focusedKeyboardDate = null;
    pendingFocusRestore = restoreFocus;
    rebuild();
  }

  function selectYear(yr) {
    const lit = [...data.days.keys()].filter(d => d.startsWith(yr));
    selectMonth(lit.length ? lit.at(-1).slice(0, 7) : yr + '-12');
  }

  function stepMonth(delta) {
    if (!table || !table.multiMonth) return;
    const y = +table.activeMonth.slice(0, 4), m = +table.activeMonth.slice(5, 7);
    const d = new Date(Date.UTC(y, m - 1 + delta, 15));
    const next = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    if (next > table.today.slice(0, 7) && ![...data.days.keys()].some(k => k.startsWith(next))) return;
    const firstMonth = [...data.days.keys()].sort()[0]?.slice(0, 7);
    if (firstMonth && next < firstMonth) return;
    selectMonth(next, { restoreFocus: true });
  }

  function loadBookRemaining() {
    const cur = table?.currentBook;
    if (!cur || !A.get(cur.id)) { remaining = null; foreEdge = null; remainingForBook = null; return; }
    const saved = store.get('place.' + cur.id, null)?.book;
    if (Number.isFinite(saved)) cur.placeFrac = Math.max(0, Math.min(1, saved));
    const overallPace = table?.overallPace || pace(data?.rows || []) || null;
    const key = cur.id + ':' + (cur.lastRow?.chapter || '') + ':' + (cur.lastRow?.to || 0) + ':' + (cur.pace?.wpm || 0) + ':' + (overallPace?.wpm || 0) + ':' + (cur.rows?.length || 0) + ':' + (cur.placeFrac ?? '');
    if (remainingForBook === key) return;
    remainingForBook = key;
    openBook(cur.id).then(list => {
      if (dead || remainingForBook !== key) return;
      const w = A.get(cur.id);
      const model = createBookPageModel(w);
      const chapters = w?.anchorTexts?.length ? w.anchorTexts.map(id => A.get(id)).filter(Boolean) : list;
      if (!cur.rows?.length) {
        const ch = cur.lastRow?.chapter ? A.get(cur.lastRow.chapter) : null;
        const place = store.get('place.' + cur.id, null);
        if (!cur.chapterTitle) {
          cur.chapterTitle = realChapterName(chapterNameAt(w, { textId: cur.lastRow?.chapter || place?.textId, block: place?.block, book: place?.book }, ch), titleOf(cur.id));
        }
        const curPage = place?.textId && typeof model.pageForPlace === 'function'
          ? model.pageForPlace(place, cur.placeFrac).page
          : model.pageForFraction(cur.placeFrac);
        const remainingPages = model.hasPages && cur.placeFrac < 0.985 ? Math.max(0, model.total - curPage) : 0;
        remaining = { remainingFrac: Math.max(0.14, 1 - cur.placeFrac), finished: cur.placeFrac >= 0.985, remainingPages, remainingSeconds: 0 };
      } else {
        const bookPace = pace(countedRows(cur.rows)) || overallPace;
        remaining = bookRemaining(chapters, { ...cur, place: store.get('place.' + cur.id, null), pace: bookPace }, model);
      }
      const notes = (A.annotations || []).filter(a => a.workId === cur.id);
      foreEdge = buildBookForeEdge(chapters, cur.rows, notes, { id: cur.id, pages: model.total, spineColor: bookColor(cur.id), placeFrac: cur.placeFrac });
      const choice = w && lastLineChoice(w);
      if (remaining && (choice || through(w))) {
        remaining.finished = through(w);
        if (foreEdge) foreEdge.finished = remaining.finished;
      }
      scheduleStage(!lastLayout);
    }).catch(() => {});
  }

  // Only fetch chapter metadata for books visible this month. The archive loads
  // chapter lists lazily, so a cold start may have no word counts yet.
  async function measureVisible(current) {
    const rows = current.candles.flatMap(c => c.rows);
    const missing = new Set(rows.filter(r => A.get(r.book) && !A.get(r.chapter)).map(r => r.book));
    if (!missing.size) return;
    await Promise.allSettled([...missing].map(openBook));
    if (dead || current !== table) return;
    let changed = false;
    for (const slot of current.candles) {
      const speed = dayPph({ rows: countedRows(slot.rows) });
      if (speed.measured) {
        const next = Math.max(0, Math.min(1, (speed.pph - 12) / 56));
        if (Math.abs(next - (slot.widthRatio ?? -1)) > 1e-4) {
          slot.widthRatio = next;
          changed = true;
        }
      }
    }
    if (changed) scheduleStage(true);
  }

  function rebuild() {
    table = buildCandleTable(data, { month: activeMonth, active: activeLive });
    if (!table.empty) measureVisible(table);
    if (table.empty) {
      const open = findOpenBook();
      if (!open) {
        monthsNav = null; monthsCanvas = null; monthsKey = '';
        const undo = trash ? actionBtn('Step back', () => mutate('restore', { trash })) : null;
        page.replaceChildren(nothing('Your reading', h('a', { class: 'word', href: '#library' }, 'Choose a book'), undo));
        return;
      }
      table = {
        empty: false,
        mode: 'laid',
        heading: '',
        slots: [],
        candles: [],
        runs: [],
        months: [],
        years: [],
        multiMonth: false,
        currentBook: {
          id: open.work.id,
          rows: [],
          pace: null,
          lastRow: { chapter: open.chapterId, to: 0 },
          placeFrac: open.placeFrac,
          href: open.href,
          chapterTitle: open.chapterTitle,
        },
      };
    }

    activeMonth = table.activeMonth;
    if (!selectedDate || !table.candles.some(c => c.date === selectedDate)) {
      selectedDate = table.candles.at(-1)?.date || null;
    }

    const minDaySeconds = (data?.rules?.minutes ?? 1) * 60;
    const readingDays = table.candles.filter(c => c.seconds >= minDaySeconds).length;
    const periodText = table.heading && readingDays >= 2
      ? `${table.heading} · ${plural(readingDays, 'day')}`
      : (table.heading || '');
    if (headPeriodEl.textContent !== periodText) headPeriodEl.textContent = periodText;
    if (trash) {
      if (headUndoBtn.parentElement !== headRightEl) headRightEl.prepend(headUndoBtn);
    } else {
      headUndoBtn.remove();
    }

    if (stage.parentElement !== page) {
      monthsNav = null; monthsCanvas = null; monthsKey = '';
      page.replaceChildren(headElPersistent, stage);
    }
    syncMonthRibbon();

    loadBookRemaining();
    ensurePassages(table.candles.find(c => c.isToday) || table.candles.at(-1));
    // Defer the initial canvas render to the next frame so microtask-cached book metadata
    // (openBook / loadBookRemaining) settles first and Proof paints the canvas once instead of twice.
    if (!lastLayout) {
      groupLayer.replaceChildren();
      flamesLayer.replaceChildren();
      ticksLayer.replaceChildren();
      calloutsLayer.replaceChildren();
      scheduleStage(true);
    } else if (stage.clientWidth > 0 && stage.clientHeight > 0) {
      redrawStage();
    } else {
      scheduleStage(true);
    }
  }

  async function reload() {
    const res = await api('GET', '/api/reading/sessions');
    sessions = res.rows || [];
    activeLive = res.active || null;
    // Every day that earns a candle on the table (>= 1 min) counts toward consecutive days in a row
    // unless the user explicitly configured a higher minute threshold in reading.days.
    data = readingDays(countedRows(sessions), { minutes: 1, ...store.get('reading.days', {}) });
    if (dead || !page.isConnected) return;
    rebuild();
    scheduleLiveRefresh();
  }

  function scheduleLiveRefresh() {
    clearInterval(liveTimer);
    liveTimer = null;
    if (activeLive && !dead) {
      liveTimer = setInterval(() => {
        if (document.visibilityState === 'visible' && !editingDate && !busy) {
          reload().catch(() => {});
        }
      }, 15000);
    }
  }

  function retry() {
    page.replaceChildren();
    return reload().catch(e => {
      if (dead) return;
      const undo = trash ? actionBtn('Step back', () => mutate('restore', { trash })) : null;
      page.append(nothing('Your reading', actionBtn('Try again', retry), undo));
      toast(e.message);
    });
  }

  const onDocClick = () => {
    if (!editingDate) return;
    editingDate = null;
    redrawStage();
  };
  page.addEventListener('click', onDocClick);

  const syncStageSize = () => {
    if (dead || !stage.isConnected) return;
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h || (w === lastStageW && h === lastStageH && scale === lastStageScale)) return;
    redrawStage();
  };
  resizeObs = new ResizeObserver(syncStageSize);
  resizeObs.observe(stage);
  window.addEventListener('resize', syncStageSize);
  const offTheme = on('theme', () => { if (!dead) requestAnimationFrame(redrawStage); });
  const onFonts = () => { if (!dead && lastLayout) scheduleStage(false); };
  document.fonts?.addEventListener?.('loadingdone', onFonts);

  retry();

  return {
    focus() { (page.querySelector('.cd-hit[tabindex="0"], button, a'))?.focus(); },
    snapshot() { return { state: { month: activeMonth, date: selectedDate } }; },
    closeOne() {
      if (!editingDate) return false;
      const was = editingDate;
      editingDate = null;
      redrawStage();
      focusCandle(was);
      return true;
    },
    destroy() {
      dead = true;
      clearInterval(liveTimer);
      if (redrawRaf) cancelAnimationFrame(redrawRaf);
      if (monthsRaf) cancelAnimationFrame(monthsRaf);
      resizeObs?.disconnect();
      window.removeEventListener('resize', syncStageSize);
      offTheme();
      document.fonts?.removeEventListener?.('loadingdone', onFonts);
      page.removeEventListener('click', onDocClick);
    },
  };
}

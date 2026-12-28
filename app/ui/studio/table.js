// Studio Dashboard (#studio, #studio/<id>/home, #studio/<id>/table):
// The manuscript on the table, grown into the Studio's opening dashboard:
//   1. Where you stopped: the open sheet with your closing lines and caret (the biggest thing).
//   2. The whole book: scaled paper piles in order, parts named, plan slips, bare empty names.
//   3. How it is going: recent writing days as marks in the theme's hand + one plain sentence.
//   4. Since you were last here: recent notes, answers, running agent work, Word comments.
//   5. Open: newest three <!-- ask … --> marks and plan questions.
//   6. Other projects: small scaled piles with name and last written line, plus New and Bring in.
import { enc } from '../js/address.js';
import { h, shape } from '../js/dom.js';
import { placeIn } from './laid.js';
import { isOldPaper } from './living.js';
import { planKeeper } from './plan-keeper.js';
import {
  cleanExcerpt,
  hasPlanCardContent,
  openingParagraphs,
  planToCardText,
  queueTableTyping,
  tailParagraphs,
} from './table-plan.js';
import { nn, UNTITLED } from './text.js';

const num = (n) => Number(n || 0).toLocaleString('en');
const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;
const AGENT_LABEL = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };

function draftLayersOf(ch) {
  const w = Number(ch?.words || 0);
  if (w <= 0) return 0;
  return Math.max(1, Math.min(8, Math.round(w / 750)));
}

function projectLayersOf(words) {
  const w = Number(words || 0);
  if (w <= 0) return 0;
  return Math.max(1, Math.min(5, Math.round(w / 6000)));
}

function cardFormOf(ch, plan) {
  if (Number(ch?.words || 0) > 0) return 'draft';
  if (hasPlanCardContent(plan) || ch?.summary?.trim()) return 'plan';
  return 'empty';
}

function chapterLabel(ch, idx, isEssay) {
  if (ch?.title?.trim()) return ch.title.trim();
  return isEssay ? `Section ${idx + 1}` : `Chapter ${idx + 1}`;
}

function groupByParts(parts, chapters) {
  const partList = Array.isArray(parts) ? parts : [];
  if (!partList.length) return [{ part: null, title: '', chapters }];
  const partByN = new Map(partList.map((p) => [Number(p.n), p]));
  const groups = [];
  const seen = new Set();
  for (const ch of chapters) {
    const pn = ch.part != null && partByN.has(Number(ch.part)) ? Number(ch.part) : null;
    let g = groups.find((x) => x.part === pn);
    if (!g) {
      const pObj = pn !== null ? partByN.get(pn) : null;
      g = { part: pn, title: pObj?.title || (pn !== null ? `Part ${pn}` : 'Opening'), chapters: [] };
      groups.push(g);
      if (pn !== null) seen.add(pn);
    }
    g.chapters.push(ch);
  }
  for (const p of partList) {
    if (!seen.has(Number(p.n))) groups.push({ part: Number(p.n), title: p.title || `Part ${p.n}`, chapters: [] });
  }
  return groups;
}

/**
 * Fill `.tb-open-prose` cleanly with whole lines ending right at the caret:
 * drops earlier whole paragraphs while overflowing, then trims only the exact overflowing
 * leading lines on word boundaries from the first remaining paragraph.
 */
function fitWholeLinesToCaret(proseEl) {
  if (!proseEl || proseEl.clientHeight <= 0) return;
  const overflows = () => proseEl.scrollHeight > proseEl.clientHeight + 1;
  if (!overflows()) return;

  while (proseEl.children.length > 1 && overflows()) {
    const first = proseEl.firstElementChild;
    const second = first.nextElementSibling;
    const removedH = second.getBoundingClientRect().top - first.getBoundingClientRect().top;
    if (proseEl.scrollHeight - removedH > proseEl.clientHeight + 4) {
      first.remove();
    } else {
      break;
    }
  }

  if (!overflows()) return;
  const first = proseEl.firstElementChild;
  if (!first) return;
  const textNode = [...first.childNodes].find((n) => n.nodeType === 3 && n.nodeValue);
  if (!textNode) return;
  const full = textNode.nodeValue;
  const baseRaw = Number(first.dataset.rawFrom || 0);
  const starts = [0];
  for (let i = 0; i < full.length; i++) {
    if (full[i] === ' ' && i + 1 < full.length && full[i + 1] !== ' ') starts.push(i + 1);
  }

  let lo = 1, hi = starts.length - 1, best = -1;
  first.classList.add('is-mid-para');
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    textNode.nodeValue = full.slice(starts[mid]);
    if (!overflows()) {
      best = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  if (best >= 0) {
    textNode.nodeValue = full.slice(starts[best]);
    first.dataset.rawFrom = String(baseRaw + starts[best]);
  } else if (proseEl.children.length > 1) {
    first.remove();
  } else {
    textNode.nodeValue = full;
    first.classList.remove('is-mid-para');
  }
}

/** Resolve a pointer click inside `.tb-open-prose` to the exact raw character offset in the chapter. */
function clickedOffsetInProse(e, proseEl, rawProse) {
  if (!proseEl || !rawProse) return rawProse.length;
  let node = null, offset = 0;
  if (document.caretPositionFromPoint) {
    const pos = document.caretPositionFromPoint(e.clientX, e.clientY);
    if (pos) { node = pos.offsetNode; offset = pos.offset; }
  } else if (document.caretRangeFromPoint) {
    const range = document.caretRangeFromPoint(e.clientX, e.clientY);
    if (range) { node = range.startContainer; offset = range.startOffset; }
  }
  const p = node && (node.nodeType === 1 ? node : node.parentElement)?.closest?.('.tb-open-p');
  if (!p || !proseEl.contains(p)) return rawProse.length;
  const blockFrom = Math.max(0, Number(p.dataset.blockFrom || p.dataset.rawFrom || 0));
  const rawFrom = Math.max(0, Number(p.dataset.rawFrom || 0));
  const rawTo = Math.min(rawProse.length, Number(p.dataset.rawTo || rawProse.length));
  if (node.nodeType !== 3) return rawFrom;

  const text = node.nodeValue || '';
  const clamped = Math.max(0, Math.min(text.length, offset));
  const winStart = Math.max(0, clamped - 14);
  const winEnd = Math.min(text.length, clamped + 14);
  const needle = text.slice(winStart, winEnd).trim();
  if (needle) {
    const slice = rawProse.slice(blockFrom, rawTo);
    const idx = slice.indexOf(needle);
    if (idx >= 0) {
      const leadTrim = text.slice(winStart, winEnd).indexOf(needle);
      const rel = Math.max(0, clamped - (winStart + leadTrim));
      return Math.min(rawTo, blockFrom + idx + rel);
    }
  }
  return Math.min(rawTo, rawFrom + clamped);
}

/** Local YYYY-MM-DD key for N days ago. */
function localDayKey(daysAgo = 0) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - daysAgo);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Words written by hand on one day entry from /api/manuscripts/:id/days. */
function dayWordsOf(entry) {
  if (!entry) return 0;
  return (Number(entry.written) || 0) + (Number(entry.untold?.added) || 0);
}

/** Draw the last 28 writing days as marks in the theme's own hand (long days taller/heavier). */
function drawDaysMarks(daysList) {
  const byDay = new Map((daysList || []).map((d) => [d.day, dayWordsOf(d)]));
  const span = 28;
  const series = [];
  let maxW = 0;
  for (let i = span - 1; i >= 0; i--) {
    const day = localDayKey(i);
    const w = byDay.get(day) || 0;
    if (w > maxW) maxW = w;
    series.push({ day, w, isToday: i === 0 });
  }
  const scaleMax = Math.max(maxW, 400);
  const W = 280, H = 40, base = 36, step = W / span;
  const svg = shape('svg', { class: 'tb-days-svg', viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' });

  // Subtle baseline rule
  svg.append(shape('line', { class: 'tb-days-base', x1: '0', y1: String(base), x2: String(W), y2: String(base) }));

  series.forEach((d, idx) => {
    const x = idx * step + step * 0.5;
    if (d.w <= 0) {
      svg.append(shape('circle', {
        class: 'tb-day-dot' + (d.isToday ? ' is-today' : ''),
        cx: x.toFixed(1),
        cy: String(base - 2),
        r: d.isToday ? '1.8' : '1.1',
      }));
      return;
    }
    const frac = Math.pow(Math.min(1, d.w / scaleMax), 0.72);
    const hPx = Math.max(6, Math.round(6 + frac * 28));
    const sw = (1.8 + frac * 2.2).toFixed(2);
    svg.append(shape('line', {
      class: 'tb-day-mark' + (d.isToday ? ' is-today' : ''),
      x1: x.toFixed(1),
      y1: String(base),
      x2: x.toFixed(1),
      y2: String(base - hPx),
      'stroke-width': sw,
    }));
  });
  return svg;
}

/** Extract <!-- ask … --> marks and plan questions across chapters, newest/active first. */
function collectOpenMarks(chapters, texts, plansByN, msId, stoppedN) {
  const items = [];
  const chOrder = [...chapters].sort((a, b) => Number(Number(b.n) === Number(stoppedN)) - Number(Number(a.n) === Number(stoppedN)) || Number(b.n) - Number(a.n));
  const askRe = /<!--\s*ask\b([\s\S]*?)-->/gi;
  for (const ch of chOrder) {
    const n = Number(ch.n);
    const raw = texts?.[nn(n)]?.text || '';
    let m;
    askRe.lastIndex = 0;
    const foundInCh = [];
    while ((m = askRe.exec(raw))) {
      const body = m[1].replace(/\s+/g, ' ').trim();
      if (body) foundInCh.push({ n, text: body, rawOffset: m.index, kind: 'mark' });
    }
    for (const it of foundInCh.reverse()) {
      items.push({ ...it, href: `#studio/${msId}/${nn(n)}` });
    }
    const plan = plansByN.get(n);
    for (const q of [...(plan?.questions || [])].reverse()) {
      const clean = String(q || '').trim();
      if (clean) items.push({ n, text: clean, rawOffset: null, kind: 'plan', href: `#studio/${msId}/${nn(n)}` });
    }
  }
  return items.slice(0, 3);
}

/** Build 3-5 real "Since you were last here" lines from agent work, Word comments, and edited notes. */
function collectChanges({ msId, stoppedN, asked, suggestions, recentNotes, folders }) {
  const out = [];

  // 1. Running agent work first (live)
  for (const r of (asked || [])) {
    if (r.state === 'running') {
      const who = AGENT_LABEL[r.agent] || r.agent || 'Agent';
      const n = Number(r.about?.n) || stoppedN;
      out.push({
        who,
        agent: r.agent || null,
        running: true,
        text: cleanExcerpt(r.ask || 'Working on the draft…', 76),
        href: `#studio/${msId}/${nn(n)}`,
        sort: Number.MAX_SAFE_INTEGER,
      });
    }
  }

  // 2. Comments / edits from Word or agents waiting in suggestions
  for (const s of (suggestions || []).slice(0, 3)) {
    const isWord = /word|docx/i.test(String(s.from || s.source || s.by || s.agent || ''));
    const who = isWord ? 'Word' : (AGENT_LABEL[s.agent] || s.by || s.author || 'Edit');
    const n = Number(s.n) || stoppedN;
    const body = cleanExcerpt(s.reason || s.comment || s.instead || s.words || '', 78);
    if (!body) continue;
    out.push({
      who: isWord ? `Word · Ch. ${n}` : `${who} · Ch. ${n}`,
      agent: isWord ? null : (s.agent || null),
      text: body,
      href: `#studio/${msId}/${nn(n)}?panel=suggest`,
      sort: Date.parse(s.date || '') || 0,
    });
  }

  // 3. Completed agent answers/changes
  for (const r of (asked || [])) {
    if (r.state === 'done' || r.state === 'stopped') {
      const who = AGENT_LABEL[r.agent] || r.agent || 'Agent';
      const n = Number(r.about?.n) || stoppedN;
      const summary = cleanExcerpt(r.answer || r.ask || '', 78);
      if (!summary) continue;
      out.push({
        who,
        agent: r.agent || null,
        text: summary,
        href: `#studio/${msId}/${nn(n)}`,
        sort: Date.parse(r.at || '') || 0,
      });
    }
  }

  // 4. Recently changed notes belonging to this book
  const livingRecent = (recentNotes || [])
    .filter((n) => !isOldPaper(n.path, folders || []))
    .sort((a, b) => (Number(b.mtime_ms) || 0) - (Number(a.mtime_ms) || 0));
  const noteCap = out.length >= 3 ? 1 : 2;
  for (const note of livingRecent.slice(0, noteCap)) {
    const relFolder = String(note.folder || '').split('/').pop() || 'Notes';
    out.push({
      who: relFolder,
      agent: null,
      text: cleanExcerpt(note.title || UNTITLED, 72),
      href: `#human-memory/n/${enc(note.path)}`,
      sort: Number(note.mtime_ms) || 0,
    });
  }

  // Keep running work first, then mix diverse kinds up to 4 real lines
  const running = out.filter((x) => x.running);
  const rest = out.filter((x) => !x.running).sort((a, b) => b.sort - a.sort);
  return [...running, ...rest].slice(0, 4);
}

/**
 * Mount Studio Dashboard / Table (#studio, #studio/<id>/home, #studio/<id>/table).
 */
export function mountTable(host, route, ctx) {
  const arg = String(route.arg || '');
  const argId = arg.endsWith('/table')
    ? arg.slice(0, -6)
    : arg.endsWith('/home')
      ? arg.slice(0, -5)
      : arg.split('/')[0];
  const lastRaw = String(ctx.store.get('last.studio', '') || '');
  const lastId = lastRaw.split('/')[0];
  const lastCh = Number(lastRaw.split('/')[1]) || null;
  const knownIds = (ctx.A.manuscripts || []).map((m) => m.id);
  const msId =
    (argId && knownIds.includes(argId) && argId) ||
    (lastId && knownIds.includes(lastId) && lastId) ||
    knownIds[0] ||
    argId;

  let dead = false;
  let draft = null;
  let plansByN = new Map();
  let daysData = null;
  let askedList = [];
  let suggestionsList = [];
  let recentNotes = [];
  let bookFolders = [];
  let projectsList = [];
  let stoppedN = 1;
  let activePart = null;
  let compareNs = [];
  let plansEpoch = 0;

  const reads = new AbortController();
  const read = (url) => ctx.api('GET', url, null, { signal: reads.signal });
  const postRead = (url, body) => ctx.api('POST', url, body, { signal: reads.signal });

  const root = h('div', { class: 'page studio studio-table even', tabindex: '-1', 'data-ms': msId });
  const headerEl = h('header', { class: 'tb-head' });
  const bodyEl = h('div', { class: 'tb-dash-grid' });
  const manuscriptCol = h('main', { class: 'tb-manuscript', 'aria-label': 'Manuscript on the table' });
  const ledgerCol = h('aside', { class: 'tb-ledger', 'aria-label': 'Studio ledger', hidden: true });
  bodyEl.append(manuscriptCol, ledgerCol);
  const projectsFooter = h('section', { class: 'tb-projects-foot', 'aria-label': 'Other projects' });
  root.append(headerEl, bodyEl, projectsFooter);
  host.append(root);

  const chapters = () => draft?.manuscript?.chapters || [];
  const parts = () => draft?.manuscript?.parts || [];
  const chapterByN = (n) => chapters().find((c) => Number(c.n) === Number(n)) || null;
  const isEssayKind = () => /^(essays?|paper)$/i.test(String(draft?.manuscript?.kind || ''));
  const proseOf = (n) => draft?.texts?.[nn(n)]?.text || '';
  const planNow = (n) => planKeeper.planOf(msId, n, plansByN.get(Number(n)) || null);

  function resolveStoppedChapter() {
    const chs = chapters();
    if (!chs.length) return 1;
    const qCh = Number(route.query?.get?.('ch'));
    if (qCh && chs.some((c) => Number(c.n) === qCh)) return qCh;
    const kept = ctx.store.get('place.' + msId, null);
    if (kept?.kind === 'chapter' && chs.some((c) => Number(c.n) === Number(kept.n))) return Number(kept.n);
    if (lastId === msId && lastCh && chs.some((c) => Number(c.n) === lastCh)) return lastCh;
    let best = null;
    for (const c of chs) {
      if ((c.words || 0) > 0) {
        if (!best || String(c.lastEdited || '') >= String(best.lastEdited || '')) best = c;
      }
    }
    return Number((best || chs[0]).n);
  }

  function openChapterAt(n, rawOffset = null) {
    const ch = chapterByN(n);
    if (ch && rawOffset != null) ctx.store.set('place.' + msId, placeIn(ch, rawOffset));
    ctx.store.set('last.studio', `${msId}/${nn(n)}`);
    ctx.go(`#studio/${msId}/${nn(n)}`);
  }

  function toggleCompare(n) {
    const numN = Number(n);
    if (compareNs.includes(numN)) {
      compareNs = compareNs.filter((x) => x !== numN);
    } else if (!compareNs.length && numN !== Number(stoppedN)) {
      compareNs = [Number(stoppedN), numN];
    } else {
      compareNs = [...compareNs, numN].slice(-3);
    }
    renderHeader();
    renderManuscript();
  }

  function renderHeader() {
    if (!draft?.manuscript) return;
    const m = draft.manuscript;
    const chs = chapters();
    const essay = isEssayKind();
    const totalWords = chs.reduce((sum, c) => sum + (Number(c.words) || 0), 0);
    const stats = chs.length > 1
      ? [plural(chs.length, essay ? 'section' : 'chapter', essay ? 'sections' : 'chapters'), ...(totalWords > 0 ? [plural(totalWords, 'word', 'words')] : [])].join(' · ')
      : totalWords > 0
        ? plural(totalWords, 'word', 'words')
        : '';

    headerEl.replaceChildren(
      h(
        'div',
        { class: 'tb-head-left' },
        h('h1', { class: 'tb-title-text' }, m.title || UNTITLED),
        stats ? h('span', { class: 'tb-stats' }, stats) : null
      ),
      h(
        'nav',
        { class: 'tb-head-right', 'aria-label': 'Table actions' },
        compareNs.length
          ? h('button', { type: 'button', class: 'tb-tool-link', onclick: () => { compareNs = []; renderHeader(); renderManuscript(); } }, 'Close comparison')
          : null,
        h('button', { type: 'button', class: 'tb-tool-link', title: 'Return to writing (Esc)', onclick: () => openChapterAt(stoppedN) }, 'Write')
      )
    );
  }

  function buildCompareStage() {
    const chs = chapters();
    const essay = isEssayKind();
    const chIndexByN = new Map(chs.map((c, i) => [Number(c.n), i]));
    const leaves = compareNs
      .map((n) => chapterByN(n))
      .filter(Boolean)
      .map((ch) => {
        const n = Number(ch.n);
        const idx = chIndexByN.get(n) ?? 0;
        const plan = planNow(n);
        const form = cardFormOf(ch, plan);
        const layers = form === 'draft' ? `layers-${draftLayersOf(ch)}` : '';
        const paras = form === 'draft' ? openingParagraphs(proseOf(n), { maxChars: 680, maxParas: 4 }) : [];
        const planText = !paras.length && hasPlanCardContent(plan) ? cleanExcerpt(planToCardText(plan), 420) : '';
        return h(
          'article',
          { class: `tb-compare-leaf form-${form} ${layers}`.trim(), 'data-n': String(n) },
          h(
            'div',
            { class: 'tb-compare-bar' },
            h('span', { class: 'tb-folio-no' }, String(idx + 1)),
            h('button', { type: 'button', class: 'tb-compare-close', 'aria-label': `Put ${chapterLabel(ch, idx, essay)} back`, onclick: () => toggleCompare(n) }, '×')
          ),
          h(
            'button',
            { type: 'button', class: 'tb-compare-hit', 'aria-label': `Open ${chapterLabel(ch, idx, essay)} to write`, onclick: () => openChapterAt(n, 0) },
            h('h2', { class: 'tb-compare-title' }, chapterLabel(ch, idx, essay)),
            paras.length
              ? h('div', { class: 'tb-compare-prose' }, ...paras.map((p) => h('p', { class: 'tb-open-p' }, p)))
              : planText
                ? h('div', { class: 'tb-compare-prose is-plan-only' }, h('p', { class: 'tb-open-p' }, planText))
                : h('div', { class: 'tb-open-blank' }, h('span', { class: 'tb-caret is-blank', 'aria-hidden': 'true' }))
          )
        );
      });
    return h('section', { class: `tb-compare-stage count-${leaves.length}`, 'aria-label': 'Chapters side by side' }, ...leaves);
  }

  function buildOpenFocal(openCh, openIdx) {
    const ps = parts();
    const essay = isEssayKind();
    const openN = Number(openCh.n);
    const openPlan = planNow(openN);
    const openProse = proseOf(openN);
    const openForm = cardFormOf(openCh, openPlan);
    const openPartObj = openCh.part != null ? ps.find((p) => Number(p.n) === Number(openCh.part)) : null;

    const tail = openForm === 'draft' ? tailParagraphs(openProse, { maxChars: 2800, maxParas: 7 }) : null;
    const openPlanPreview = openForm === 'plan' ? cleanExcerpt(planToCardText(openPlan), 520) : '';

    let openBodyEl;
    if (tail?.paragraphs?.length) {
      openBodyEl = h(
        'div',
        { class: 'tb-open-prose' },
        ...tail.paragraphs.map((blk, i) => {
          const isLast = i === tail.paragraphs.length - 1;
          return h(
            'p',
            { class: 'tb-open-p', 'data-block-from': String(blk.rawFrom), 'data-raw-from': String(blk.rawFrom), 'data-raw-to': String(blk.rawTo) },
            blk.text,
            isLast ? h('span', { class: 'tb-caret', 'aria-hidden': 'true' }) : null
          );
        })
      );
    } else if (openPlanPreview) {
      openBodyEl = h('div', { class: 'tb-open-prose is-plan-only' }, h('p', { class: 'tb-open-p' }, openPlanPreview));
    } else {
      openBodyEl = h('div', { class: 'tb-open-blank' }, h('span', { class: 'tb-caret is-blank', 'aria-hidden': 'true' }));
    }

    const openLayers = openForm === 'draft' ? `layers-${draftLayersOf(openCh)}` : '';
    const openSheet = h(
      'div',
      { class: `tb-open-sheet form-${openForm} ${openLayers}`.trim(), 'data-n': String(openN) },
      h('span', { class: 'tb-reg is-tl', 'aria-hidden': 'true' }),
      h('span', { class: 'tb-reg is-br', 'aria-hidden': 'true' }),
      h(
        'button',
        {
          type: 'button',
          class: 'tb-open-hit',
          'aria-label': `Open ${chapterLabel(openCh, openIdx, essay)} to write`,
          onclick: (e) => {
            if (openForm === 'draft' && e.detail > 0) {
              const proseEl = openSheet.querySelector('.tb-open-prose');
              openChapterAt(openN, clickedOffsetInProse(e, proseEl, openProse));
            } else {
              openChapterAt(openN, openProse.length);
            }
          },
        },
        h(
          'div',
          { class: 'tb-open-top' },
          h(
            'span',
            { class: 'tb-open-folio' },
            h('span', { class: 'tb-folio-no' }, String(openIdx + 1)),
            openPartObj ? h('span', { class: 'tb-folio-part' }, openPartObj.title) : null
          ),
          (openCh.words || 0) > 0 ? h('span', { class: 'tb-open-words' }, plural(openCh.words, 'word', 'words')) : null
        ),
        h('h2', { class: 'tb-open-title' }, chapterLabel(openCh, openIdx, essay)),
        openBodyEl
      )
    );

    const hasPlan = hasPlanCardContent(openPlan);
    const planCard = hasPlan
      ? h(
          'aside',
          { class: 'tb-plan-card', 'data-card-n': String(openN), 'aria-label': 'Chapter plan' },
          h('div', { class: 'tb-card-top' }, h('span', { class: 'tb-card-label' }, 'Plan')),
          h('div', { class: 'tb-card-readonly' }, planToCardText(openPlan))
        )
      : null;

    return h(
      'section',
      { class: 'tb-focal' + (planCard ? '' : ' no-card'), 'aria-label': 'Open chapter' },
      h('div', { class: 'tb-open-wrap' }, openSheet),
      planCard
    );
  }

  function renderManuscript() {
    if (!draft?.manuscript) return;
    const chs = chapters();
    const ps = parts();
    const essay = isEssayKind();
    const openCh = chapterByN(stoppedN) || chs[0];
    if (!openCh) { manuscriptCol.replaceChildren(); return; }
    const openN = Number(openCh.n);
    const openIdx = chs.findIndex((c) => Number(c.n) === openN);
    const isSingle = chs.length === 1;
    root.classList.toggle('is-single-chapter', isSingle);
    root.classList.toggle('is-few-chapters', chs.length > 1 && chs.length <= 4 && ps.length <= 1);

    const topSection = compareNs.length >= 2 ? buildCompareStage() : buildOpenFocal(openCh, openIdx);

    // For a 1-chapter book, don't repeat chapter 1 as a small duplicate card beneath the big open sheet.
    if (isSingle) {
      manuscriptCol.replaceChildren(topSection);
      const fitNow = () => {
        if (dead) return;
        const proseEl = manuscriptCol.querySelector('.tb-open-prose:not(.is-plan-only)');
        if (proseEl) fitWholeLinesToCaret(proseEl);
      };
      fitNow();
      document.fonts?.ready?.then?.(fitNow);
      return;
    }

    const groups = groupByParts(ps, chs);
    const hasParts = ps.length > 1;
    if (hasParts) {
      if (activePart == null || !groups.some((g) => g.part === activePart)) {
        activePart = openCh.part != null ? Number(openCh.part) : groups[0]?.part ?? null;
      }
    } else {
      activePart = null;
    }

    const activeGroup = hasParts ? groups.find((g) => g.part === activePart) || groups[0] : groups[0];
    const chIndexByN = new Map(chs.map((c, i) => [Number(c.n), i]));
    const spreadChapters = activeGroup.chapters;
    const anySlip = spreadChapters.some((c) => Number(c.words || 0) > 0 && hasPlanCardContent(planNow(Number(c.n))));

    const partsBar = hasParts
      ? h(
          'div',
          { class: 'tb-parts-bar', role: 'tablist', 'aria-label': 'Parts' },
          ...groups.map((g) => {
            const on = g.part === activeGroup.part;
            return h(
              'button',
              { type: 'button', role: 'tab', class: 'tb-part-tab' + (on ? ' is-on' : ''), 'aria-selected': String(on), onclick: () => { activePart = g.part; renderManuscript(); } },
              h('span', { class: 'tb-part-name' }, g.title),
              h('span', { class: 'tb-part-count' }, num(g.chapters.length))
            );
          })
        )
      : null;

    const sheetNodes = spreadChapters.map((ch) => {
      const n = Number(ch.n);
      const idx = chIndexByN.get(n) ?? 0;
      const plan = planNow(n);
      const form = cardFormOf(ch, plan);
      const isHere = n === openN;
      const isCompared = compareNs.includes(n);
      const hasPlan = hasPlanCardContent(plan);
      const layers = form === 'draft' ? `layers-${draftLayersOf(ch)}` : '';
      const title = chapterLabel(ch, idx, essay);
      const paras = form === 'draft' ? openingParagraphs(proseOf(n), { maxChars: 145, maxParas: 2 }) : [];
      const planText = form === 'plan' ? cleanExcerpt(planToCardText(plan), 145) : '';
      const slipExcerpt = form === 'draft' && hasPlan ? cleanExcerpt(planToCardText(plan), 58) : '';

      const slipEl = form === 'draft' && hasPlan
        ? h('div', { class: 'tb-sheet-slip', 'aria-label': `Plan for ${idx + 1}. ${title}` }, h('span', { class: 'tb-slip-words' }, slipExcerpt))
        : null;

      const compareIcon = isCompared
        ? '×'
        : (() => {
            const svg = shape('svg', { class: 'tb-beside-ico', viewBox: '0 0 10 10', 'aria-hidden': 'true' });
            svg.append(
              shape('line', { x1: '3', y1: '1.5', x2: '3', y2: '8.5' }),
              shape('line', { x1: '7', y1: '1.5', x2: '7', y2: '8.5' })
            );
            return svg;
          })();

      const compareBtn = form !== 'empty'
        ? h(
            'button',
            {
              type: 'button',
              class: 'tb-sheet-beside' + (isCompared ? ' is-on' : ''),
              'aria-pressed': String(isCompared),
              'aria-label': isCompared ? `Remove ${title} from comparison` : `Lay ${title} side by side`,
              title: isCompared ? 'Put back' : 'Read side by side',
              onclick: (e) => { e.stopPropagation(); toggleCompare(n); },
            },
            compareIcon
          )
        : null;

      const sheetArticle = h(
        'article',
        { class: `tb-sheet form-${form} ${layers}${isHere ? ' is-here' : ''}${isCompared ? ' is-compared' : ''}`.trim(), 'data-n': String(n) },
        h(
          'button',
          {
            type: 'button',
            class: 'tb-sheet-open',
            'aria-label': `Write ${idx + 1}. ${title}`,
            onclick: (e) => { if (e.shiftKey && form !== 'empty') { toggleCompare(n); return; } openChapterAt(n); },
          },
          h(
            'div',
            { class: 'tb-sheet-top' },
            h('span', { class: 'tb-sheet-no' }, String(idx + 1)),
            (ch.words || 0) > 0 ? h('span', { class: 'tb-sheet-words' }, plural(ch.words, 'word', 'words')) : null,
            form === 'draft' ? h('span', { class: 'tb-reg is-sheet', 'aria-hidden': 'true' }) : null
          ),
          h('div', { class: 'tb-sheet-title' }, title),
          paras.length
            ? h('div', { class: 'tb-sheet-excerpt is-prose' }, paras.join(' '))
            : planText
              ? h('div', { class: 'tb-sheet-excerpt is-plan' }, planText)
              : null
        ),
        compareBtn
      );

      return h(
        'div',
        { class: `tb-slot form-${form}${hasPlan && form === 'draft' ? ' has-slip' : ''}${isHere ? ' is-here' : ''}`, 'data-n': String(n) },
        slipEl,
        sheetArticle
      );
    });

    const spreadSection = h(
      'section',
      { class: 'tb-spread' + (chs.length <= 4 && !hasParts ? ' is-compact' : '') + (anySlip ? ' has-slips' : ''), 'aria-label': 'Chapters' },
      partsBar,
      h('div', { class: 'tb-sheets' }, ...sheetNodes)
    );

    manuscriptCol.replaceChildren(topSection, spreadSection);
    const fitNow = () => {
      if (dead) return;
      const proseEl = manuscriptCol.querySelector('.tb-open-prose:not(.is-plan-only)');
      if (proseEl) fitWholeLinesToCaret(proseEl);
    };
    fitNow();
    document.fonts?.ready?.then?.(fitNow);
  }

  /** Render Sections 3 (How it is going), 4 (Since you were last here), and 5 (Open) in the quiet right ledger. */
  function renderLedger() {
    if (!draft?.manuscript) return;
    const chs = chapters();
    const totalWords = chs.reduce((sum, c) => sum + (Number(c.words) || 0), 0);
    const targetWords = Number(draft.manuscript.targetWords || 0) || null;

    // Section 3: How it is going (marks + 1 plain sentence; goal ONLY if set)
    const daysList = daysData?.days || [];
    const todayKey = localDayKey(0);
    const weekCut = localDayKey(6);
    const todayW = dayWordsOf(daysList.find((d) => d.day === todayKey));
    const weekW = daysList.filter((d) => d.day >= weekCut && d.day <= todayKey).reduce((s, d) => s + dayWordsOf(d), 0);
    const hasDays = daysList.some((d) => dayWordsOf(d) > 0);

    let goingSection = null;
    if (hasDays || targetWords) {
      const sentenceParts = [];
      if (todayW > 0 && weekW > todayW) sentenceParts.push(`${plural(todayW, 'word', 'words')} today, ${num(weekW)} this week`);
      else if (todayW > 0) sentenceParts.push(`${plural(todayW, 'word', 'words')} today`);
      else if (weekW > 0) sentenceParts.push(`${plural(weekW, 'word', 'words')} this week`);

      const lengthBit = targetWords
        ? `${num(totalWords)} of ${num(targetWords)} words`
        : totalWords > 0
          ? plural(totalWords, 'word', 'words')
          : '';
      if (lengthBit) sentenceParts.push(lengthBit);

      goingSection = h(
        'section',
        { class: 'tb-ledger-sec tb-going', 'aria-label': 'How it is going' },
        h(
          'a',
          { class: 'tb-days-link', href: `#studio/${msId}/${nn(stoppedN)}?panel=days`, title: 'Open writing days' },
          drawDaysMarks(daysList)
        ),
        h('p', { class: 'tb-going-line' }, sentenceParts.join(' · ') + '.')
      );
    }

    // Section 4: What changed since you were last here (3-5 lines; empty -> omitted)
    const changes = collectChanges({
      msId,
      stoppedN,
      asked: askedList,
      suggestions: suggestionsList,
      recentNotes,
      folders: bookFolders,
    });
    const changesSection = changes.length
      ? h(
          'section',
          { class: 'tb-ledger-sec tb-changes', 'aria-label': 'Since you were last here' },
          h('h2', { class: 'tb-ledger-h' }, 'Since you were last here'),
          h(
            'ul',
            { class: 'tb-ledger-list' },
            ...changes.map((item) =>
              h(
                'li',
                null,
                h(
                  'a',
                  { class: 'tb-ledger-row' + (item.running ? ' is-running' : ''), href: item.href, ...(item.agent ? { 'data-agent': item.agent } : {}) },
                  h('span', { class: 'tb-row-who' }, item.running ? h('i', { class: 'tb-live-dot', 'aria-hidden': 'true' }) : null, item.who),
                  h('span', { class: 'tb-row-text' }, item.text)
                )
              )
            )
          )
        )
      : null;

    // Section 5: What is open (newest 3 <!-- ask … --> marks and plan questions; empty -> omitted)
    const openItems = collectOpenMarks(chs, draft.texts, plansByN, msId, stoppedN);
    const openSection = openItems.length
      ? h(
          'section',
          { class: 'tb-ledger-sec tb-open-marks', 'aria-label': 'Open' },
          h('h2', { class: 'tb-ledger-h' }, 'Open'),
          h(
            'ul',
            { class: 'tb-ledger-list' },
            ...openItems.map((item) =>
              h(
                'li',
                null,
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'tb-ledger-row',
                    onclick: () => openChapterAt(item.n, item.rawOffset),
                  },
                  h('span', { class: 'tb-row-who' }, `Ch. ${item.n}`),
                  h('span', { class: 'tb-row-text is-italic' }, item.text)
                )
              )
            )
          )
        )
      : null;

    const pieces = [goingSection, changesSection, openSection].filter(Boolean);
    ledgerCol.hidden = pieces.length === 0;
    root.classList.toggle('has-ledger', pieces.length > 0);
    ledgerCol.replaceChildren(...pieces);
  }

  /** Render Section 6: The other projects as small piles with name and last line + New and Bring in. */
  function renderProjectsFooter() {
    const others = (projectsList || []).filter((p) => {
      if (p.notesOnly) return true;
      if (p.id === msId || p.chosenWorkId === msId) return false;
      if (p.works?.some((w) => w.id === msId)) return false;
      return true;
    });

    // Include sibling works within the same multi-work project (e.g. Volume II, Film) as switchable piles too!
    const myProj = (projectsList || []).find((p) => p.works?.some((w) => w.id === msId));
    const siblings = (myProj?.works || [])
      .filter((w) => w.id !== msId)
      .map((w) => ({
        id: w.id,
        title: w.title || UNTITLED,
        words: w.words || 0,
        lastLine: (w.lastPage || []).at(-1) || '',
        href: `#studio/${w.id}/home`,
        isThought: !w.words,
      }));

    const cards = [
      ...siblings,
      ...others.map((p) => ({
        id: p.chosenWorkId || p.folder,
        title: p.title || UNTITLED,
        words: p.totalWords || 0,
        lastLine: (p.leadWork?.lastPage || []).at(-1) || '',
        href: p.notesOnly ? `#studio/folder/${enc(p.folder)}` : `#studio/${p.chosenWorkId || p.id}/home`,
        isThought: Boolean(p.notesOnly || p.totalWords === 0),
      })),
    ].slice(0, 4);

    const actions = h(
      'div',
      { class: 'tb-foot-acts' },
      h('a', { class: 'tb-foot-link', href: '#studio/new' }, 'New'),
      h('a', { class: 'tb-foot-link', href: '#bring-in' }, 'Bring in')
    );

    if (!cards.length) {
      root.classList.remove('has-other-projects');
      projectsFooter.replaceChildren(h('div', { class: 'tb-projects-bar is-alone' }, actions));
      return;
    }

    root.classList.add('has-other-projects');
    projectsFooter.replaceChildren(
      h(
        'div',
        { class: 'tb-projects-bar' },
        h('h2', { class: 'tb-ledger-h' }, 'Other projects'),
        actions
      ),
      h(
        'div',
        { class: 'tb-project-piles' },
        ...cards.map((p) => {
          const layers = p.isThought ? '' : `layers-${projectLayersOf(p.words)}`;
          return h(
            'a',
            { class: `tb-proj-pile ${p.isThought ? 'is-slip' : 'is-paper'} ${layers}`.trim(), href: p.href },
            h('span', { class: 'tb-proj-name' }, p.title),
            p.lastLine ? h('span', { class: 'tb-proj-line' }, cleanExcerpt(p.lastLine, 92)) : null
          );
        })
      )
    );
  }

  function applyPlansRead(plansRes) {
    const map = plansRes?.plans || {};
    plansByN = new Map();
    for (const ch of chapters()) {
      const n = Number(ch.n);
      const serverPlan = map[nn(n)] || map[String(n)] || null;
      planKeeper.observeRead(msId, n, serverPlan, { emptyRev: plansRes?.emptyRev || null, verified: Boolean(plansRes) });
      plansByN.set(n, planKeeper.planOf(msId, n, serverPlan));
    }
  }

  async function loadAll() {
    const encId = encodeURIComponent(msId);
    const [draftRes, plansRes] = await Promise.all([
      read(`/api/manuscripts/${encId}/draft`),
      read(`/api/manuscripts/${encId}/plans`).catch(() => null),
    ]);
    if (dead || reads.signal.aborted) return;
    draft = draftRes;
    stoppedN = resolveStoppedChapter();
    applyPlansRead(plansRes);
    renderHeader();
    renderManuscript();
    renderLedger();
    renderProjectsFooter();

    // Stream dashboard data without blocking the open sheet or piles
    read(`/api/manuscripts/${encId}/days`).catch(() => null).then((r) => {
      if (dead || !r) return;
      daysData = r;
      renderLedger();
    });
    read(`/api/manuscripts/${encId}/asked`).catch(() => null).then((r) => {
      if (dead || !r) return;
      askedList = r.asked || [];
      renderLedger();
    });
    read(`/api/manuscripts/${encId}/suggestions`).catch(() => null).then((r) => {
      if (dead || !r) return;
      suggestionsList = r.suggestions || [];
      renderLedger();
    });
    postRead('/api/studio/notes', { id: msId, others: [], title: '', haystack: '', paths: [], find: true }).catch(() => null).then((r) => {
      if (dead || !r) return;
      bookFolders = r.belongs?.folders || [];
      recentNotes = r.notes || [];
      renderLedger();
    });
    read('/api/studio/projects').catch(() => null).then((r) => {
      if (dead || !r) return;
      projectsList = r.projects || [];
      renderProjectsFooter();
    });
  }

  async function reloadPlans() {
    const epoch = ++plansEpoch;
    const res = await read(`/api/manuscripts/${encodeURIComponent(msId)}/plans`).catch(() => null);
    if (dead || reads.signal.aborted || epoch !== plansEpoch || !res) return;
    applyPlansRead(res);
    renderManuscript();
    renderLedger();
  }

  const onKey = (e) => {
    if (dead || !draft || ctx.over?.(e)) return;
    const target = e.target;
    if (target?.closest?.('#head, #hand, #finder, .dlg, input, textarea, select, [contenteditable]')) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (compareNs.length) { compareNs = []; renderHeader(); renderManuscript(); return; }
      openChapterAt(stoppedN);
      return;
    }

    if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing && e.key.length === 1 && /[\p{L}"'“‘]/u.test(e.key)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const openCh = chapterByN(stoppedN) || chapters()[0];
      if (!openCh) return;
      const openN = Number(openCh.n);
      const raw = proseOf(openN);
      queueTableTyping(msId, openN, e.key);
      openChapterAt(openN, raw.length);
    }
  };
  document.addEventListener('keydown', onKey, true);

  let resizeTimer = 0;
  const onResize = () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (!dead && draft) renderManuscript(); }, 80);
  };
  window.addEventListener('resize', onResize);

  const ready = loadAll().catch((err) => {
    if (reads.signal.aborted) return;
    root.replaceChildren(
      h('p', { class: 'desk-gone' }, err?.status === 404 ? 'This work is not in the archive.' : 'The Studio could not be opened.')
    );
  });

  return {
    table: true,
    id: msId,
    ready,
    again() { if (draft) { renderManuscript(); renderLedger(); } },
    follow() { if (draft && !reads.signal.aborted) reloadPlans(); },
    focus() { root.focus({ preventScroll: true }); },
    save() { return planKeeper.settle(msId); },
    leave() { reads.abort(); },
    destroy() {
      reads.abort();
      dead = true;
      clearTimeout(resizeTimer);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
      root.remove();
    },
  };
}

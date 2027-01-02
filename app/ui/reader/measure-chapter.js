// The single chapter measurer for Alexandria: shared by the Reader's background page counter (flow.js),
// facing-pages side lookup (facing.js), and the Book's own page (book-pages-browser.js).
import { looks } from '../js/dom.js';
import { differing } from '../js/script.js';
import { SHY, hyphenatorFor, hyphenatorHere, keyOf } from './hyphenate.js';
import { headOf, offsetAt, rangeOf } from './offsets.js';
import { bookOn, cutVerse, h, markOpening, markPlay, setBlock, setNote, setOpening, theirs, wordsOf } from './set.js';

const plain = (t) => t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

let sharedLines = null;
let linesPromise = null;

/** Shared Knuth-Plass line compositor (shares module-level WIDTH_CACHE with flow.js). */
export function getLines() {
  return linesPromise ||= import('./lines.js').then((m) => {
    sharedLines = m.makeLines();
    return sharedLines;
  }, () => {
    sharedLines = { set() {}, free() {} };
    return sharedLines;
  });
}

export function getLinesSync() {
  return sharedLines;
}

/** Ensure fonts, Reader CSS (when called outside the Reader), line compositor, and hyphenators are ready. */
export async function readyForMeasure(langs = [], { css = false } = {}) {
  const tasks = [getLines().catch(() => null)];
  if (css && typeof document !== 'undefined') tasks.push(looks('page').catch(() => {}));
  if (typeof document !== 'undefined' && document.fonts?.ready) tasks.push(document.fonts.ready.catch(() => {}));
  const unique = [...new Set(langs.filter(Boolean).map(keyOf).filter(Boolean))];
  for (const l of unique) tasks.push(hyphenatorFor(l).catch(() => null));
  await Promise.all(tasks);
}

export const normHead = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export const ownOf = (chapter) => ({ lang: chapter.lang || 'en', dir: chapter.dir || 'ltr' });
export const rtlOf = (P) => P.own?.dir === 'rtl' || P.page?.dir === 'rtl';
export const proseOfEls = (els) => els.filter((el) => el._text && el.dataset.shy !== 'own' && el.dir !== 'rtl');
export const softenOf = (P, b, way) => (b.lang && keyOf(b.lang) !== keyOf(P.own.lang) ? hyphenatorHere(b.lang).soften : way?.lang ? plain : P.soften);

export function marksByBlock(marks) {
  const by = new Map();
  for (const m of marks || []) {
    const add = (block, start, end, cont) => {
      const list = by.get(block) || by.set(block, []).get(block);
      list.push({ id: m.id, start, end, kind: m.kind, hasNote: Boolean(m.note && m.note.trim()), ...(cont ? { cont: true } : {}) });
    };
    add(m.block, m.start, m.end, false);
    for (const part of m.further || []) add(part.block, part.start, part.end, true);
  }
  return by;
}

export function placeVerse(P, g) {
  if (P._hasVerse === false) { P.page.classList.remove('verse'); return; }
  const ls = [...P.col.querySelectorAll('.stanza .line')];
  const verse = ls.length > 5 && ls.length > P.blocks.size * .8 && P.col.querySelectorAll('.stanza').length > P.blocks.size * .6;
  P.page.classList.toggle('verse', verse);
  if (!verse) return;
  const wide = ls.slice(0, 400).map((l) => l._text?.length || l.textContent.length).sort((a, b) => a - b);
  const typical = wide[Math.floor(wide.length * .9)] * g.measure / (g.chars || 66) + 2.4 * g.read * .3;
  let set = Math.max(0, Math.round((g.measure - typical) / 2));
  if (set && P.page.isConnected) {
    const long = [...ls].sort((a, b) => b.textContent.length - a.textContent.length).slice(0, 24);
    const r = document.createRange();
    P.col.classList.add('unbroken');
    const most = Math.max(0, ...long.map((l) => {
      r.selectNodeContents(l);
      return r.getBoundingClientRect().width + (parseFloat(getComputedStyle(l).getPropertyValue('--in')) || 0) * g.read;
    }).filter((w) => w <= g.measure));
    P.col.classList.remove('unbroken');
    set = Math.max(0, Math.min(set, Math.floor(g.measure - most) - 1));
  }
  P.page.style.setProperty('--verse', set + 'px');
}

export function evenHead(P, g, isTurned = true, fontGen = 0) {
  const head = P.col.querySelector('.text-head');
  if (!head) return;
  if (!P.page.isConnected) { P._evenHead = ''; if (head.style.marginBottom) head.style.marginBottom = ''; return; }
  const key = `${g.letters},${g.line},${g.measure},${g.pageH},${P.page.classList.contains('close') ? 1 : 0},${isTurned ? 1 : 0},${fontGen}`;
  if (P._evenHead === key) return;
  P._evenHead = key;
  if (head.style.display === 'none') return;
  if (head.style.marginBottom) head.style.marginBottom = '';
  const below = parseFloat(getComputedStyle(head).marginBottom) || 0;
  const r = (head.getBoundingClientRect().height + below) % g.line;
  if (r) head.style.marginBottom = below + (r < 1 ? -r : g.line - r) + 'px';
}

export function measureTotalCols(col, isRtl, g) {
  const one = g.measure + g.fold;
  let n = Math.max(1, Math.round((col.scrollWidth + g.fold) / one));
  if (g.spread && n === 2) {
    const cRect = col.getBoundingClientRect();
    let maxFrom = -1;
    for (const el of col.children) {
      if (el.classList.contains('blank') || el.classList.contains('chunk-spacer')) continue;
      for (const r of el.getClientRects()) {
        if (!r.width && !r.height) continue;
        const from = isRtl ? cRect.right - r.right - col.scrollLeft : r.left - cRect.left + col.scrollLeft;
        if (from > maxFrom) maxFrom = from;
      }
    }
    if (maxFrom >= 0 && maxFrom < g.measure + g.fold / 2) n = 1;
  }
  return n;
}

const HALF = .55, ROUNDS = 5;
const platesOf = (P) => [...P.col.querySelectorAll(':scope > .plate.sized:not(.leaf-plate)')];

export function largePlates(P) {
  for (const el of platesOf(P)) {
    el.style.removeProperty('--pic-h');
    el.style.paddingBlock = '';
    delete el._full;
  }
}

export function fitPictures(P, again = false, g) {
  const all = platesOf(P);
  if (!all.length) return;
  const L = g.pageH / g.line;
  const even = (hh) => { const r = hh % g.line; return r > .5 ? g.line - r : 0; };
  if (!again) {
    largePlates(P);
    for (const [el, high, own] of all.map((el) => [el, el.querySelector('img').getBoundingClientRect().height, el.getBoundingClientRect().height])) {
      el._full = { high, more: own - high, to: null };
    }
  }
  const draw = (el) => {
    const { high, more, to } = el._full, pad = even((to ?? high) + more);
    if (to == null) el.style.removeProperty('--pic-h'); else el.style.setProperty('--pic-h', to + 'px');
    el.style.paddingBlock = pad ? pad / 2 - .01 + 'px' : '';
  };
  const lines = ({ high, more, to }) => Math.round(((to ?? high) + more + even((to ?? high) + more)) / g.line);
  const isRtl = rtlOf(P);
  const look = () => {
    const c = P.col.getBoundingClientRect(), x0 = Math.abs(P.col.scrollLeft);
    const at = (r, y) => Math.round((isRtl ? c.right - r.right : r.left - c.left) / (g.measure + g.fold) + x0 / (g.measure + g.fold) - .2) * L + (y - c.top) / g.line;
    return all.map((el) => {
      const up = [...(el.previousElementSibling?.getClientRects() || [])].at(-1), r = el.getBoundingClientRect();
      return { above: up ? at(up, up.bottom) : 0, top: at(r, r.top), foot: at(r, r.bottom) };
    });
  };
  const fit = (f, room) => {
    if (lines({ ...f, to: null }) <= room) return null;
    const to = Math.floor(room) * g.line - f.more - .5;
    return to >= f.high * HALF && to >= g.line * 5 ? to : false;
  };
  const roomAt = (above) => L - (((above - .05) % L + L) % L + .05) - 1;
  if (!again) all.forEach(draw);
  for (let round = 0; round < ROUNDS; round++) {
    const now = look();
    const i = now.findIndex((x, k) => {
      const f = all[k]._full, want = fit(f, roomAt(x.above) + .1);
      const over = Math.floor(x.top / L + .01) > Math.floor((x.above - .05) / L);
      return want === false ? f.to != null : over || Math.abs((want ?? f.high) - (f.to ?? f.high)) > 1;
    });
    if (i < 0) return;
    let foot = null;
    for (let n = i; n < all.length; n++) {
      const f = all[n]._full, above = foot == null ? now[n].above : foot + now[n].above - now[n - 1].foot;
      const to = fit(f, roomAt(above) + .1);
      f.to = to || null;
      foot = (to === false ? Math.ceil((above - .05) / L) * L : above + 1) + lines(f);
      draw(all[n]);
    }
  }
  const now = look();
  all.forEach((el, i) => { if (el._full.to != null && now[i].top % L < .1) { el._full.to = null; draw(el); } });
}

const PIECE = 9, TURN = 200, FACING = 40;
export function divideKept(P) {
  for (const { el, to } of P.kept || []) {
    el._turns = null;
    const r = to === undefined ? null : rangeOf(el, to, to + 1);
    if (r?.startContainer.nodeType === 3) r.startContainer.insertData(r.startOffset, SHY);
  }
  P.kept = [];
}

function holdWholeWord(P, el, off) {
  if (Array.isArray(off)) { el._turns = off; P.kept.push({ el, off }); return; }
  const { startContainer: node, startOffset: at } = rangeOf(el, off, off + 1);
  const word = /^\S+/.exec(node.data.slice(at))?.[0] || '';
  for (let i = word.length - 1; i >= 0; i--) {
    if (word[i] === SHY) { P.kept.push({ el, off, to: offsetAt(el, node, at + i) }); node.deleteData(at + i, 1); }
  }
}

export function keepWholeMeasure(P, g, recompose, setFn, lines) {
  if (P.kept?.length) recompose(P);
  if (rtlOf(P)) return;
  const colOff = P._chunked ? (P._chunkGlobalColStart || 0) : 0;
  const all = [...P.blocks.values()].map((x) => x.el);
  let start = 0;
  for (let pass = 0; pass < 16; pass++) {
    const from = P.col.getBoundingClientRect().left - P.col.scrollLeft;
    const leafOf = (r) => colOff + Math.floor((r.left - from + g.fold / 2) / (g.measure + g.fold));
    const turns = (a, b) => !g.spread || (a >> 1) !== (b >> 1);
    const found = [];
    for (let i = start; i < all.length; i++) {
      const el = all[i], boxes = el._text && el.dataset.shy !== 'own' ? [...el.getClientRects()] : [], parts = boxes.map(leafOf);
      const led = P.setting && el._held;
      if (parts.length < 2) continue;
      const high = led && parseFloat(getComputedStyle(el).lineHeight);
      let n = 0;
      const lies = (b) => Math.round(b.height / high);
      const ends = led ? parts.slice(1).map((p, k) => [(n = k + 2 < parts.length ? n + lies(boxes[k]) : el._lines - lies(boxes[k + 1])) - 1, turns(parts[k], p) ? TURN : FACING]) : null;
      for (let k = 1; k < parts.length; k++) {
        if (parts[k] > parts[k - 1] && (led || turns(parts[k - 1], parts[k]))) {
          let a = 0, b = el._text.length - 1;
          while (a < b) { const m = (a + b) >> 1, r = rangeOf(el, m, m + 1); if (leafOf(headOf(r)) >= parts[k]) b = m; else a = m + 1; }
          const r = rangeOf(el, a, a + 1), nd = r.startContainer, at = r.startOffset;
          if (nd.nodeType !== 3 || nd.data[at - 1] !== SHY) continue;
          if (led && String(ends) !== String(el._turns)) { found.push([el, ends]); break; }
          if (!turns(parts[k - 1], parts[k])) continue;
          const st = nd.data.slice(0, at).search(/\S+$/);
          if (nd.data.slice(st, at).replaceAll(SHY, '').length <= PIECE) found.push([el, offsetAt(el, nd, st)]);
        }
      }
    }
    if (!found.length) return;
    start = all.indexOf(found[0][0]);
    const els = [...new Set(found.map(([el]) => el))];
    lines?.free?.(els);
    for (const [el, off] of found) holdWholeWord(P, el, off);
    if (P.setting) setFn(P, els);
  }
}

export function levelOpening(P, g) {
  P.page.style.removeProperty('--sink');
  if (!g.spread || rtlOf(P) || P.lead || (P._chunked && P._domStart > 0)) return;
  const from = P.col.getBoundingClientRect().left - P.col.scrollLeft + g.measure + g.fold / 2;
  const r = document.createRange(), ends = [0, 0], over = from + g.measure + g.fold;
  const measure = () => {
    ends.fill(0);
    for (const el of P.col.children) {
      const l = el.getBoundingClientRect().left;
      if (l > over || el === P.end) break;
      r.selectNodeContents(el);
      for (const x of r.getClientRects()) if (x.width && x.left < over) { const i = x.left < from ? 0 : 1; ends[i] = Math.max(ends[i], x.bottom); }
    }
    return ends[0] ? (ends[1] - ends[0]) / g.line : 0;
  };
  const beforeCols = P.col.scrollWidth;
  const free = measure();
  if (Math.abs(free) < .04 || free > 3.5 || free < -1.4) return;
  P.page.style.setProperty('--sink', free - .01);
  if (Math.abs(measure()) > .1 || Math.abs(P.col.scrollWidth - beforeCols) > 2) P.page.style.removeProperty('--sink');
}

export function fillOpeningAndStanzas(P, g, recompose, fontGen = 0) {
  const eh = () => evenHead(P, g, true, fontGen);
  const c = P.page.classList;
  const leafOf = (r) => Math.round((r.left - P.col.getBoundingClientRect().left + P.col.scrollLeft) / (g.measure + g.fold));
  if (c.contains('close')) { c.remove('close'); recompose(P); eh(); }
  for (const el of P.col.querySelectorAll('.stanza.goes')) if (!el.dataset.carryLong) el.classList.remove('long', 'goes');
  const first = (!P._chunked || P._domStart === 0) ? P.col.querySelector(':scope > .text-head ~ .blk:not(.blk-h, .plate)') : null;
  const stanzas = [...P.col.querySelectorAll(':scope > .stanza:not(.long)')].filter((el) => el.childElementCount >= 6);
  if (!first && !stanzas.length) return;
  if (!P.page.isConnected || !P.col.getClientRects().length) return;
  if (!g.spread && first?._text && first.getClientRects().length && leafOf(first.getClientRects()[0]) === 1) {
    c.add('close'); recompose(P); eh();
    if (leafOf(first.getClientRects()[0]) && !first.matches('.stanza')) { c.remove('close'); recompose(P); eh(); }
  }
  for (const el of stanzas) {
    const up = [...(el.previousElementSibling?.getClientRects() || [])].at(-1), at = el.getClientRects()[0];
    if (!up || !at || leafOf(at) === leafOf(up)) continue;
    if (P.col.getBoundingClientRect().top + g.pageH - up.bottom > g.pageH * (c.contains('verse') ? .4 : .22)) el.classList.add('long', 'goes');
  }
}

function envSignature() {
  if (typeof document === 'undefined' || !document.documentElement) return '';
  const root = document.documentElement;
  const cs = getComputedStyle(root);
  return [
    root.dataset.theme || '',
    Math.round(window.innerWidth || 0),
    Math.round(window.innerHeight || 0),
    cs.fontSize || '',
    cs.getPropertyValue('--u').trim(),
  ].join('|');
}

function createMeasureBox(mg, { edge = 'even', numbers = false, readerFace = '', u = '' } = {}) {
  const uVal = u || (typeof document !== 'undefined' ? getComputedStyle(document.documentElement).getPropertyValue('--u').trim() : '');
  const box = document.createElement('div');
  box.className = 'reading-host turning idle-measure' + (mg.fullBook ? ' full-book' : '');
  box.setAttribute('aria-hidden', 'true');
  box.inert = true;
  box.style.cssText = 'position:fixed;left:-100000px;top:-100000px;visibility:hidden;pointer-events:none;contain:strict;z-index:-1;overflow:hidden;';
  box.style.width = Math.max(mg.W || 0, (mg.open || mg.measure) + 64) + 'px';
  box.style.height = Math.max(mg.H || 0, mg.pageH + 120) + 'px';
  if (uVal) box.style.setProperty('--u', uVal);
  if (readerFace) box.style.setProperty('--reader-face', readerFace);
  const pageEl = document.createElement('section');
  pageEl.className = 'page reading reader book even turned'
    + (mg.spread ? ' spread' : '')
    + (mg.narrow ? ' narrow' : '')
    + (mg.fullBook ? ' full-book' : '')
    + (edge === 'ragged' ? ' ragged' : '')
    + (numbers ? ' numbered' : '');
  const s = pageEl.style;
  s.setProperty('--close', (mg.close || 0) + 'em');
  s.setProperty('--read', mg.read + 'px');
  s.setProperty('--line', mg.line + 'px');
  s.setProperty('--measure', mg.measure + 'px');
  s.setProperty('--margin-w', (mg.margin || 0) + 'px');
  s.setProperty('--gutter', (mg.gutter || 14) + 'px');
  s.setProperty('--open-w', (mg.open || (mg.spread ? mg.measure * 2 + mg.fold : mg.measure)) + 'px');
  s.setProperty('--fold', mg.fold + 'px');
  s.setProperty('--page-h', mg.pageH + 'px');
  s.setProperty('--book-top', (mg.top || 0) + 'px');
  s.setProperty('--book-x', Math.round(Math.max(0, ((mg.W || 0) - (mg.bookW || mg.W || 0)) / 2)) + 'px');
  s.setProperty('--overlay-m', (mg.overlayMargin || 0) + 'px');
  const bodyEl = document.createElement('div');
  bodyEl.className = 'reading-body';
  bodyEl.style.paddingTop = (mg.top || 0) + 'px';
  const col = document.createElement('article');
  col.className = 'column';
  col.style.height = mg.pageH + 'px';
  bodyEl.append(col);
  pageEl.append(bodyEl);
  box.append(pageEl);
  box._page = pageEl;
  box._col = col;
  document.body.append(box);
  return box;
}

function buildHead(chapter, own, { book = null, isFirst = false, info = null } = {}) {
  const inf = info || {}, title = chapter.title || inf.title || '';
  const head = setOpening({
    label: chapter.label ?? inf.label,
    title,
    lang: chapter.lang,
    way: differing([title], own)[0],
    drawn: !theirs(chapter.blocks),
    book: !chapter.titlePage && isFirst && bookOn(book, chapter, title),
  });
  if (chapter.range || inf.range) {
    head.replaceChildren();
    head.style.display = 'none';
  }
  return { head, title };
}

function finalizeMeasureChunkCut(P, col, chunk, totalCols, g, chunkStep) {
  const blocks = P.chapter.blocks, N = blocks.length;
  const isLast = chunk.end >= N;
  const cRect = col.getBoundingClientRect(), scroll = col.scrollLeft, one = g.measure + g.fold, isRtl = rtlOf(P);
  const colOfRect = (r) => Math.max(0, Math.floor(((isRtl ? cRect.right - r.right - scroll : r.left - cRect.left + scroll) + 2) / one));
  let cutLocal = totalCols;
  if (!isLast) {
    const rawCut = totalCols - 2;
    let cutGlobal = chunk.globalColStart + rawCut;
    if (g.spread) cutGlobal -= cutGlobal % 2;
    cutLocal = cutGlobal - chunk.globalColStart;
    if (cutLocal <= chunk.showStart) return { needMoreBlocks: true };
  }
  let nextSpec = null;
  for (const el of col.children) {
    const bid = el.dataset?.block;
    if (!bid) continue;
    const rects = [...el.getClientRects()].filter((r) => r.width > 0.5 || r.height > 0.5);
    if (!rects.length) continue;
    const firstCol = colOfRect(rects[0]);
    let lastCol = firstCol;
    for (let k = 1; k < rects.length; k++) { const c = colOfRect(rects[k]); if (c > lastCol) lastCol = c; }
    const bi = P._blockIndex?.get(bid);
    const b = bi != null ? blocks[bi] : null;
    if (b && (b.foundHeading || b.kind === 'h') && firstCol >= chunk.showStart && firstCol < cutLocal) {
      P._headingPages?.set(bid, chunk.globalColStart + firstCol + 1);
    }
    if (!isLast && !nextSpec && lastCol >= cutLocal && bi != null) {
      const yRaw = Math.max(0, rects[0].top - cRect.top);
      const spacerH = yRaw < 0.5 ? 0 : Math.round(yRaw * 100) / 100;
      const textIndent = el.matches('p.blk') ? getComputedStyle(el).textIndent : null;
      const carryLong = el.classList.contains('goes');
      nextSpec = {
        start: bi,
        end: Math.min(N, bi + chunkStep),
        spacerH,
        textIndent,
        carryLong,
        globalColStart: chunk.globalColStart + firstCol,
        showStart: cutLocal - firstCol,
        showEnd: 0,
        ownedPages: 0,
        exact: false,
        nextSpec: null,
      };
    }
  }
  if (!isLast && !nextSpec) return { needMoreBlocks: true };
  chunk.showEnd = cutLocal;
  chunk.ownedPages = Math.max(1, cutLocal - chunk.showStart);
  chunk.exact = true;
  chunk.nextSpec = nextSpec;
  return { done: isLast, nextSpec };
}

/**
 * Create a steppable offscreen measurer for one chapter (normal or long >= chunkThreshold).
 * Steps keep each call within `budget` ms so neither Reader turning nor Book details ever stall.
 */
export function startMeasureChapter(chapter, mg, opts = {}) {
  if (!chapter?.blocks || !mg || typeof document === 'undefined' || !document.body) return null;
  const {
    wantBreaks = false,
    edge = mg.edge || 'even',
    numbers = false,
    readerFace = '',
    u = '',
    book = null,
    isFirst = false,
    isLast = false,
    info = null,
    colophon = null,
    asset = null,
    keys = null,
    fontGen = 0,
    lines = sharedLines,
    chunkThreshold = 600,
    chunkFirst = 84,
    chunkStep = 84,
    loadChunkCache = null,
    saveChunkCache = null,
    isDead = null,
  } = opts;
  const blocks = chapter.blocks, N = blocks.length;
  const own = ownOf(chapter);
  const { head, title } = buildHead(chapter, own, { book, isFirst, info });
  const cut = cutVerse(blocks);
  const marks = marksByBlock(chapter.marks);
  const titleNorm = normHead(title);
  const firstNonPic = blocks.find((b) => !b.picture);
  const skipFirstHead = N > 1 && !firstNonPic?.foundHeading && (firstNonPic?.duplicateTitle || (firstNonPic?.kind === 'h' && Boolean(titleNorm) && normHead(firstNonPic.text) === titleNorm)) && !(marks.get(firstNonPic.id)?.length) && !(firstNonPic.refs?.length);
  const softenBase = edge === 'ragged' ? plain : hyphenatorHere(own.lang).soften;
  const lettersKey = `${mg.letters || ''},${fontGen}`;
  // Every measuring job owns its own width table and its own hidden DOM box so concurrent jobs or live pages never interfere.
  const jobWidths = new Map();
  const linesOpts = { widths: jobWidths };
  const startEnv = envSignature();
  const startBookId = book?.id || chapter.workId || '';

  const setM = (target, list) => { if (lines?.set) lines.set(target.col, proseOfEls(list), lettersKey, linesOpts); };
  const composeM = (target) => {
    const all = [...target.blocks.values()].map((x) => x.el).filter((el) => el.matches('p.blk, .blk-quote'));
    const split = new Set((target.kept || []).map((k) => k.el));
    if (lines?.free) lines.free(split);
    divideKept(target);
    const setting = edge === 'ragged' || rtlOf(target) ? '' : (mg.letters || '') + mg.measure;
    if (!setting) { target.setting = ''; if (lines?.free) lines.free(all); return; }
    target.setting = setting;
    setM(target, all);
  };

  if (N >= chunkThreshold) {
    const P = { id: chapter.id, chapter, own, _blockIndex: new Map(), _headingPages: new Map(), _chunks: [], _chunksComplete: false };
    for (let i = 0; i < N; i++) P._blockIndex.set(blocks[i].id, i);
    if (!wantBreaks && loadChunkCache) {
      const cached = loadChunkCache(P, mg);
      if (cached?.chunks?.length) {
        const last = cached.chunks.at(-1);
        return { done: true, count: Math.max(1, last.globalColStart + last.showEnd), exact: true, breaks: null };
      }
    }
    P._chunks = [{ start: 0, end: Math.min(N, chunkFirst), spacerH: 0, textIndent: null, carryLong: false, globalColStart: 0, showStart: 0, showEnd: 0, ownedPages: 0, exact: false, nextSpec: null }];
    let box = createMeasureBox(mg, { edge, numbers, readerFace, u });
    let cur = null;
    let aborted = false;
    const outBreaks = wantBreaks ? [] : null;
    const setSingleCol = (col) => {
      col.style.columnWidth = 'auto';
      col.style.width = mg.measure + 'px';
      col.style.height = 'auto';
    };
    const restoreCol = (col) => {
      if (!col) return;
      col.style.columnWidth = '';
      col.style.width = '';
      col.style.height = mg.pageH + 'px';
    };
    const destroyBox = () => {
      if (box) { box.remove(); box = null; }
      jobWidths.clear();
    };
    const disturbed = () => aborted || Boolean(isDead?.()) || !box?.isConnected || envSignature() !== startEnv || (book?.id || chapter.workId || '') !== startBookId;
    const abort = () => {
      aborted = true;
      if (cur?.gen) { try { cur.gen.return(); } catch {} cur.gen = null; }
      restoreCol(cur?.col);
      cur = null;
      destroyBox();
    };
    return {
      done: false,
      abort,
      step(sliceStart = performance.now(), budget = 10) {
        if (disturbed()) { abort(); return { done: true, count: null, exact: false, breaks: null, aborted: true }; }
        const over = () => performance.now() - sliceStart >= budget;
        if (!cur) {
          let ci = P._chunks.findIndex((c) => !c.exact);
          if (ci < 0) {
            const last = P._chunks.at(-1);
            if (!last || last.end >= N || !last.nextSpec) {
              if (disturbed()) { abort(); return { done: true, count: null, exact: false, breaks: null, aborted: true }; }
              P._chunksComplete = true;
              saveChunkCache?.(P, mg);
              const total = Math.max(1, last ? last.globalColStart + last.showEnd : 1);
              if (outBreaks) {
                while (outBreaks.length < total - 1) outBreaks.push([N, 0]);
                outBreaks.length = Math.max(0, total - 1);
              }
              destroyBox();
              return { done: true, count: total, exact: true, breaks: outBreaks };
            }
            P._chunks.push({ ...last.nextSpec });
            ci = P._chunks.length - 1;
          }
          const chunk = P._chunks[ci];
          const pageEl = box._page, col = box._col;
          setSingleCol(col);
          pageEl.lang = own.lang || 'en';
          pageEl.dir = own.dir || 'ltr';
          pageEl.classList.toggle('title-leaf', Boolean(chapter.titlePage));
          pageEl.classList.remove('close', 'verse');
          pageEl.style.removeProperty('--sink');
          pageEl.style.removeProperty('--verse');
          const sliceBlocks = blocks.slice(chunk.start, chunk.end);
          const ways = differing(sliceBlocks.map(wordsOf), own);
          const sliceMap = new Map();
          const M = { page: pageEl, col, own, soften: softenBase, blocks: sliceMap, kept: [], setting: null, end: null, _chunked: true, _domStart: chunk.start, _chunkGlobalColStart: chunk.globalColStart, _evenHead: '' };
          cur = { ci, chunk, pageEl, col, sliceBlocks, ways, els: [], elsBySliceIdx: new Array(sliceBlocks.length).fill(null), sliceMap, M, j: 0, leafNo: null, phase: 'build', gen: null, headClone: null };
        }
        const { ci, chunk, col, sliceBlocks, ways, els, elsBySliceIdx, sliceMap, M } = cur;
        if (cur.phase === 'build') {
          const newLeaf = (at, x) => { if (!x.page || x.page === cur.leafNo) return []; cur.leafNo = x.page; return [{ at, page: x.page, label: x.pageLabel || String(x.page) }]; };
          while (cur.j < sliceBlocks.length) {
            const j = cur.j++, i = chunk.start + j, b = sliceBlocks[j], bn = b.n ?? i + 1;
            if (chunk.start === 0 && b === firstNonPic && skipFirstHead) continue;
            const leaves = b.kind === 'pdf-page' || b.kind === 'table' || chapter.scan ? [] : [...newLeaf(0, b), ...(b.pageBreaks || []).flatMap((x) => newLeaf(x.offset, x))];
            const el = setBlock(b, { soften: softenOf(M, b, ways[j]), way: ways[j], lang: chapter.lang, marks: marks.get(b.id), asset, keys, cut, n: bn, leaves, measure: true });
            sliceMap.set(b.id, { el, b, n: bn, leaves, way: ways[j] });
            els.push(el);
            elsBySliceIdx[j] = el;
            if (cur.j < sliceBlocks.length && (cur.j & 7) === 0 && over()) return { done: false };
          }
          const frag = document.createDocumentFragment();
          if (chunk.start === 0) {
            cur.headClone = head.cloneNode(true);
            cur.headClone.style.marginBottom = '';
            frag.append(cur.headClone);
          }
          markPlay(sliceBlocks.map((b, j) => [b, elsBySliceIdx[j]]).filter((x) => x[1]));
          if (chunk.start === 0 && !chapter.range && !chapter.titlePage) markOpening(els);
          if (chunk.start > 0 && els.length) {
            const spacer = document.createElement('div');
            spacer.className = 'chunk-spacer';
            spacer.setAttribute('data-x', '');
            spacer.setAttribute('aria-hidden', 'true');
            spacer.style.height = (chunk.spacerH || 0) + 'px';
            els[0].style.marginTop = '0px';
            if (chunk.textIndent != null) els[0].style.textIndent = chunk.textIndent;
            if (chunk.carryLong) { els[0].classList.add('long', 'goes'); els[0].dataset.carryLong = '1'; }
            frag.append(spacer, ...els);
          } else {
            frag.append(...els);
          }
          col.replaceChildren(frag);
          if (cur.headClone) evenHead(M, mg, true, fontGen);
          const setting = edge === 'ragged' || rtlOf(M) ? '' : (mg.letters || '') + mg.measure;
          if (setting && lines?.steps) {
            const pEls = proseOfEls([...M.blocks.values()].map((x) => x.el).filter((el) => el.matches('p.blk, .blk-quote')));
            M.setting = setting;
            if (pEls.length) {
              cur.gen = lines.steps(col, pEls, lettersKey, linesOpts);
              cur.phase = 'lines';
            } else {
              restoreCol(col);
              cur.phase = 'finish';
            }
          } else {
            M.setting = '';
            restoreCol(col);
            cur.phase = 'finish';
          }
          if (over()) return { done: false };
        }
        if (cur.phase === 'lines') {
          while (cur.gen) {
            const n = cur.gen.next();
            if (n.done) {
              cur.gen = null;
              restoreCol(col);
              cur.phase = 'finish';
              break;
            }
            if (over()) return { done: false };
          }
          if (over()) return { done: false };
        }
        if (cur.phase === 'finish') {
          largePlates(M);
          fillOpeningAndStanzas(M, mg, composeM, fontGen);
          fitPictures(M, false, mg);
          keepWholeMeasure(M, mg, composeM, setM, lines);
          if (chunk.start === 0 && wantBreaks) levelOpening(M, mg);
          fitPictures(M, true, mg);
          const isRtl = rtlOf(M);
          const totalCols = measureTotalCols(col, isRtl, mg);
          const res = finalizeMeasureChunkCut(P, col, chunk, totalCols, mg, chunkStep);
          if (res.needMoreBlocks && chunk.end < N) {
            chunk.end = Math.min(N, chunk.end + 50);
            cur = null;
            return { done: false };
          }
          if (outBreaks) {
            const one = mg.measure + mg.fold;
            const cRect = col.getBoundingClientRect();
            const colOf = (r) => clamp(Math.floor(((isRtl ? cRect.right - r.right : r.left - cRect.left) + 2) / one), 0, totalCols - 1);
            const firstOwnedGlobal = Math.max(1, chunk.globalColStart + chunk.showStart);
            const lastOwnedGlobal = chunk.globalColStart + chunk.showEnd;
            let nextGlobal = firstOwnedGlobal;
            for (let j = 0; j < elsBySliceIdx.length && nextGlobal < lastOwnedGlobal; j++) {
              const el = elsBySliceIdx[j];
              if (!el) continue;
              const rects = el.getClientRects();
              if (!rects.length) continue;
              const g0 = chunk.globalColStart + colOf(rects[0]);
              const g1 = chunk.globalColStart + colOf(rects[rects.length - 1]);
              const bi = chunk.start + j;
              while (nextGlobal < lastOwnedGlobal && g0 >= nextGlobal) { outBreaks[nextGlobal - 1] = [bi, 0]; nextGlobal++; }
              const textLen = el._text ? el._text.length : 0;
              while (nextGlobal < lastOwnedGlobal && g1 >= nextGlobal) {
                if (textLen <= 1) { outBreaks[nextGlobal - 1] = [bi, 0]; nextGlobal++; continue; }
                let lo = 0, hi = textLen - 1, ans = textLen - 1;
                while (lo <= hi) {
                  const mid = (lo + hi) >> 1;
                  const r = rangeOf(el, mid, mid + 1)?.getClientRects()[0];
                  if (r && chunk.globalColStart + colOf(r) >= nextGlobal) { ans = mid; hi = mid - 1; }
                  else lo = mid + 1;
                }
                outBreaks[nextGlobal - 1] = [bi, ans];
                nextGlobal++;
              }
            }
          }
          cur = null;
          if (res.done) {
            if (disturbed()) { abort(); return { done: true, count: null, exact: false, breaks: null, aborted: true }; }
            P._chunksComplete = true;
            saveChunkCache?.(P, mg);
            const total = Math.max(1, chunk.globalColStart + chunk.showEnd);
            if (outBreaks) {
              while (outBreaks.length < total - 1) outBreaks.push([N, 0]);
              outBreaks.length = Math.max(0, total - 1);
            }
            destroyBox();
            return { done: true, count: total, exact: true, breaks: outBreaks };
          }
          if (res.nextSpec) {
            if (ci + 1 < P._chunks.length) P._chunks[ci + 1] = { ...res.nextSpec };
            else P._chunks.push({ ...res.nextSpec });
          }
        }
        return { done: false };
      },
    };
  }

  let box = createMeasureBox(mg, { edge, numbers, readerFace, u });
  const pageEl = box._page, col = box._col;
  const M = { page: pageEl, col, own, soften: softenBase, blocks: new Map(), kept: [], setting: null, end: null, _evenHead: '' };
  const ways = differing(blocks.map(wordsOf), own);
  const els = [];
  const elsByIdx = new Array(N).fill(null);
  let leafNo = null;
  const newLeaf = (at, x) => { if (!x.page || x.page === leafNo) return []; leafNo = x.page; return [{ at, page: x.page, label: x.pageLabel || String(x.page) }]; };

  let phase = 'build', bi = 0, gen = null, count = 1, outBreaks = null, breakIdx = 0, nextPage = 1, one = mg.measure + mg.fold, cRect = null, isRtl = false;
  const setSingleCol = () => {
    col.style.columnWidth = 'auto';
    col.style.width = mg.measure + 'px';
    col.style.height = 'auto';
  };
  const restoreCol = () => {
    col.style.columnWidth = '';
    col.style.width = '';
    col.style.height = mg.pageH + 'px';
  };
  const destroyBox = () => {
    if (box) { box.remove(); box = null; }
    jobWidths.clear();
  };
  const disturbed = () => phase === 'done' || Boolean(isDead?.()) || !box?.isConnected || envSignature() !== startEnv || (book?.id || chapter.workId || '') !== startBookId;
  const needsFullLines = (c) => {
    if (wantBreaks) return true;
    if (col.querySelector(':scope > .plate.sized')) return true;
    let lastRect = null;
    for (let k = col.children.length - 1; k >= 0; k--) {
      const chEl = col.children[k];
      if (chEl.classList.contains('blank')) continue;
      const rs = chEl.getClientRects();
      if (rs.length) { lastRect = rs[rs.length - 1]; break; }
    }
    if (!lastRect) return true;
    const colTop = col.getBoundingClientRect().top;
    const usedLines = (lastRect.bottom - colTop) / Math.max(1, mg.line);
    const totalLines = mg.pageH / Math.max(1, mg.line);
    const freeLines = totalLines - usedLines;
    const band = Math.min(4, Math.max(2, Math.ceil(c * 0.12)));
    return (c > 1 && usedLines <= band) || freeLines <= band;
  };
  const abort = () => {
    if (gen) { try { gen.return(); } catch {} gen = null; }
    restoreCol();
    phase = 'done';
    destroyBox();
  };

  return {
    done: false,
    abort,
    step(sliceStart = performance.now(), budget = 10) {
      if (disturbed()) { abort(); return { done: true, count: null, exact: false, breaks: null, aborted: true }; }
      const over = () => performance.now() - sliceStart >= budget;
      if (phase === 'build') {
        if (bi === 0) {
          setSingleCol();
          pageEl.lang = own.lang || 'en';
          pageEl.dir = own.dir || 'ltr';
          pageEl.classList.toggle('title-leaf', Boolean(chapter.titlePage));
          pageEl.classList.remove('close', 'verse');
          pageEl.style.removeProperty('--sink');
          pageEl.style.removeProperty('--verse');
        }
        while (bi < N) {
          const i = bi++, b = blocks[i], bn = b.n ?? i + 1;
          if (b === firstNonPic && skipFirstHead) continue;
          const leaves = b.kind === 'pdf-page' || b.kind === 'table' || chapter.scan ? [] : [...newLeaf(0, b), ...(b.pageBreaks || []).flatMap((x) => newLeaf(x.offset, x))];
          const el = setBlock(b, { soften: softenOf(M, b, ways[i]), way: ways[i], lang: chapter.lang, marks: marks.get(b.id), asset, keys, cut, n: bn, leaves, measure: true });
          M.blocks.set(b.id, { el, b, n: bn, leaves, way: ways[i] });
          els.push(el);
          elsByIdx[i] = el;
          if (bi < N && (bi & 7) === 0 && over()) return { done: false };
        }
        markPlay([...M.blocks.values()].map((x) => [x.b, x.el]));
        if (!chapter.range && !chapter.titlePage) markOpening(els);
        col.replaceChildren(head, ...els);
        if (isLast && colophon) {
          const cText = colophon({ id: chapter.id, chapter, col });
          if (cText) col.append(h('footer', { class: 'book-colophon', 'data-x': '' }, cText));
        }
        for (const f of chapter.footnotes || []) {
          if (!col.querySelector(`.fnref[data-note="${CSS.escape(String(f.id))}"]`)) {
            col.append(h('div', { class: 'under' }, setNote(f, { soften: softenBase, lang: chapter.lang, page: own })));
          }
        }
        placeVerse(M, mg);
        evenHead(M, mg, true, fontGen);
        restoreCol();
        const setting = edge === 'ragged' || rtlOf(M) ? '' : (mg.letters || '') + mg.measure;
        const pEls = setting && lines?.steps
          ? proseOfEls([...M.blocks.values()].map((x) => x.el).filter((el) => el.matches('p.blk, .blk-quote')))
          : [];
        if (!pEls.length) {
          M.setting = setting || '';
          phase = 'finish';
        } else if (wantBreaks) {
          M.setting = setting;
          pageEl.classList.remove('close');
          pageEl.style.removeProperty('--sink');
          setSingleCol();
          gen = lines.steps(col, pEls, lettersKey, linesOpts);
          phase = 'lines';
        } else {
          M.setting = '';
          largePlates(M);
          fillOpeningAndStanzas(M, mg, () => {}, fontGen);
          fitPictures(M, false, mg);
          fitPictures(M, true, mg);
          isRtl = rtlOf(M);
          count = measureTotalCols(col, isRtl, mg);
          if (!needsFullLines(count)) {
            if (disturbed()) { abort(); return { done: true, count: null, exact: false, breaks: null, aborted: true }; }
            phase = 'done';
            destroyBox();
            return { done: true, count, exact: true, breaks: null };
          }
          M.setting = setting;
          pageEl.classList.remove('close');
          pageEl.style.removeProperty('--sink');
          setSingleCol();
          gen = lines.steps(col, pEls, lettersKey, linesOpts);
          phase = 'lines';
        }
        if (over()) return { done: false };
      }
      if (phase === 'lines') {
        while (gen) {
          const n = gen.next();
          if (n.done) {
            gen = null;
            restoreCol();
            phase = 'finish';
            break;
          }
          if (over()) return { done: false };
        }
        if (over()) return { done: false };
      }
      if (phase === 'finish') {
        largePlates(M);
        fillOpeningAndStanzas(M, mg, composeM, fontGen);
        fitPictures(M, false, mg);
        keepWholeMeasure(M, mg, composeM, setM, lines);
        if (wantBreaks) levelOpening(M, mg);
        fitPictures(M, true, mg);
        isRtl = rtlOf(M);
        count = measureTotalCols(col, isRtl, mg);
        if (!wantBreaks || count <= 1) {
          if (disturbed()) { abort(); return { done: true, count: null, exact: false, breaks: null, aborted: true }; }
          phase = 'done';
          destroyBox();
          return { done: true, count, exact: true, breaks: wantBreaks ? [] : null };
        }
        one = mg.measure + mg.fold;
        cRect = col.getBoundingClientRect();
        outBreaks = new Array(count - 1).fill(null);
        breakIdx = 0;
        nextPage = 1;
        phase = 'breaks';
        if (over()) return { done: false };
      }
      if (phase === 'breaks') {
        const colOf = (r) => clamp(Math.floor(((isRtl ? cRect.right - r.right : r.left - cRect.left) + 2) / one), 0, count - 1);
        while (breakIdx < elsByIdx.length && nextPage < count) {
          const i = breakIdx++, el = elsByIdx[i];
          if (!el) continue;
          const rects = el.getClientRects();
          if (!rects.length) continue;
          const c0 = colOf(rects[0]);
          const c1 = colOf(rects[rects.length - 1]);
          while (nextPage < count && c0 >= nextPage) { outBreaks[nextPage - 1] = [i, 0]; nextPage++; }
          const textLen = el._text ? el._text.length : 0;
          while (nextPage < count && c1 >= nextPage) {
            if (textLen <= 1) { outBreaks[nextPage - 1] = [i, 0]; nextPage++; continue; }
            let lo = 0, hi = textLen - 1, ans = textLen - 1;
            while (lo <= hi) {
              const mid = (lo + hi) >> 1;
              const r = rangeOf(el, mid, mid + 1)?.getClientRects()[0];
              if (r && colOf(r) >= nextPage) { ans = mid; hi = mid - 1; }
              else lo = mid + 1;
            }
            outBreaks[nextPage - 1] = [i, ans];
            nextPage++;
          }
          if (breakIdx < elsByIdx.length && nextPage < count && over()) return { done: false };
        }
        while (nextPage < count) { outBreaks[nextPage - 1] = [N, 0]; nextPage++; }
        if (disturbed()) { abort(); return { done: true, count: null, exact: false, breaks: null, aborted: true }; }
        phase = 'done';
        destroyBox();
        return { done: true, count, exact: true, breaks: outBreaks };
      }
      if (disturbed()) { abort(); return { done: true, count: null, exact: false, breaks: null, aborted: true }; }
      phase = 'done';
      destroyBox();
      return { done: true, count, exact: true, breaks: outBreaks };
    },
  };
}

/** Run the shared measurer synchronously (only when readyForMeasure has already completed). */
export function measureChapterSync(chapter, mg, opts = {}) {
  const job = startMeasureChapter(chapter, mg, opts);
  if (!job) return null;
  if (job.done) return job;
  let res = { done: false };
  try {
    while (!res.done) res = job.step(performance.now(), Infinity);
  } finally {
    if (!res?.done) job.abort?.();
  }
  return res;
}

/** Run the shared measurer asynchronously in short slices, loading Reader CSS/fonts/hyphenators first. */
export async function measureChapterAsync(chapter, mg, opts = {}) {
  if (!chapter?.blocks || !mg) return null;
  const langs = [chapter.lang, ...(chapter.blocks || []).map((b) => b.lang)].filter(Boolean);
  await readyForMeasure(langs, { css: opts.css !== false });
  if (opts.isDead?.()) return null;
  const job = startMeasureChapter(chapter, mg, { ...opts, lines: opts.lines || sharedLines });
  if (!job) return null;
  if (job.done) return job;
  const budget = opts.budget ?? 10;
  const yieldStep = () => new Promise((resolve) => {
    if (typeof MessageChannel === 'function') {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => { ch.port1.close(); ch.port2.close(); resolve(); };
      ch.port2.postMessage(null);
    } else {
      setTimeout(resolve, 0);
    }
  });
  let res = { done: false };
  try {
    while (!res.done) {
      if (opts.isDead?.()) { job.abort?.(); return null; }
      res = job.step(performance.now(), budget);
      if (!res.done) await yieldStep();
    }
  } finally {
    if (!res?.done) job.abort?.();
  }
  return res?.aborted ? null : res;
}

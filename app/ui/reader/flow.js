// The run of a book: chapter after chapter, scrolled or turned. Holds a few chapters at a time and says where the
// reader is. Everything it shows is set by set.js; everything beside the text is placed by margin.js.
import { makeFacing } from './facing.js';
import { h, bookOn, setBlock, setOpening, theirs, setNote, cutVerse, markOpening, markPlay, opening, textOf, turn as turnBlock, wordsOf } from './set.js';
import { SHY, hyphenatorFor, hyphenatorHere, keyOf } from './hyphenate.js';
import { differing } from '../js/script.js';
import { fold, layoutMargins, move, settleNearMargins, shut } from './margin.js';
import { offsetAt, rangeOf, headOf } from './offsets.js';
import { marksByBlock } from './annotation-ranges.js';
import { makeLeaf } from './leaf.js';

const SAMPLE = 'the whole of that afternoon was spent by the window, and when the light went nobody got up to find the lamp but they sat on ';
const SVG = 'http://www.w3.org/2000/svg';
const plain = (t) => t;                            // our words are broken by the rules of the page's language: another's are left whole
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
let fontGen = 0;                                   // shared across Reader mounts so lines.js width cache hits on reopen
const chunkCountCache = new Map();                 // bounded per-(chapter, layout) exact chunk chain + heading pages
const CHUNK_CACHE_MAX = 24;
const scrollBandCache = new Map();                 // bounded per-(chapter, layout) measured band heights for long scrolled chapters
const SCROLL_BAND_CACHE_MAX = 24;
// Real macrotask yield without the 4-15 ms nested setTimeout clamp (keeps slices < 30 ms even on 2,000+ paragraph chapters).
// Shared at module scope so no MessagePort closes over a Reader mount and retains detached DOM after destroy().
let sliceChannel = null;
const sliceQueue = [];
function yieldSlice() {
  if (typeof MessageChannel !== 'function') return new Promise((resolve) => setTimeout(resolve, 0));
  if (!sliceChannel) {
    sliceChannel = new MessageChannel();
    sliceChannel.port1.onmessage = () => { const fn = sliceQueue.shift(); if (fn) fn(); };
  }
  return new Promise((resolve) => { sliceQueue.push(resolve); sliceChannel.port2.postMessage(null); });
}

// o: { chapters:[{id,title,label,chars}], load(id) -> {blocks, footnotes, marks, lang}, items(P, chapter), furniture(P), onPlace(place), asset }
export function makeFlow(scroller, o) {
  const pages = new Map();                         // chapter id -> page
  const order = o.chapters.map((c) => c.id), info = new Map(o.chapters.map((c) => [c.id, c]));
  const before = []; let total = 0; for (const c of o.chapters) { before.push(total); total += c.chars || 1; }
  let type = { size: 20, leading: 1.56, chars: 66, edge: 'even', turned: false, numbers: false, ...o.type };
  let geo = null, active = null, sheet = 0, dead = false, suspended = false, moving = 0;
  let neighborFrame = 0, neighborTimer = 0, neighborIdle = 0;
  let lastUserAt = 0;
  let chunkTimer = 0, chunkMeasureBox = null, chunkMeasureGen = 0, lastTurnAt = 0;
  let idleMeasureBox = null;
  let scrollComposeFrame = 0;
  let bandMeasureTimer = 0, bandMeasureIdle = 0, bandMeasureGen = 0, scrollRefillTimer = 0, lastBesideAt = 0;
  let landing = null, adjustingScroll = false, scrollAnimActive = false, scrollAnimTimer = 0;
  let pendingFaces = false, facesTimer = 0;
  const removeIdleMeasureBox = () => { if (idleMeasureBox) { idleMeasureBox.remove(); idleMeasureBox = null; } };
  const CHUNK_THRESHOLD = o.chunkThreshold ?? 600, CHUNK_FIRST = 84, CHUNK_STEP = 84, CHUNK_HEAD_COMPOSE = 12, TURN_QUIET = 380;
  const BAND_HEAD = 16, BAND_SIZE = 32;
  const SCROLL_COMPOSE_BEFORE = 28, SCROLL_COMPOSE_AFTER = 24, SCROLL_OPEN_BUDGET = 4, SCROLL_SLICE_MAX = 6;
  const BAND_MEASURE_DELAY = 2000, BAND_MEASURE_QUIET = 1800;
  const activeSteps = new Set();
  // Facing pages: a chapter begins on the very next page, left or right (facing.js).
  const facing = makeFacing({ scroller, o, pages, order, geo: () => geo, type: () => type, sheet: () => sheet, active: () => active, rtl: (P) => rtl(P), to: (P, n) => to(P, n), open: (id) => open(id), dead: () => dead || suspended,
    dress: (P) => dress(P), count: (P) => count(P), settle: (P) => settle(P), setInSlices: async (P) => {
      if (type.edge === 'ragged' || rtl(P) || !lines?.steps) return;
      const els = proseOf(P), g = geo, gen = lines.steps(P.col, els, g.letters + ',' + fontGen);
      while (!dead && g === geo && !gen.next().done) await yieldSlice();
      P.setting = g.letters + g.measure; for (const el of els) el._late = false;
    }, busy: () => Boolean(o.isBusy?.()) || !!leafBed?.busy || hasSelection(active) || performance.now() - lastUserAt < 900, loadChunk: (P, ci, how) => loadChunk(P, ci, how), whole: (P) => ensureFullBlocks(P), relead: (P) => relead(P),
    measurePage: async (id) => { const c = await o.load(id), [hy] = await Promise.all([...[c.lang, ...(c.blocks || []).map((b) => b.lang).filter(Boolean)].map(hyphenatorFor), compositor()]); return () => makePage(c, hy.soften, { measure: true }); }, free: (P) => { stopSteps(P); lines?.free([...P.blocks.values()].map((x) => x.el)); },
    become: (Q, s) => become(Q, s) });
  const stopSteps = (P) => {
    if (!P?._steps) return;
    const gen = P._steps;
    P._steps = null;
    activeSteps.delete(P);
    try { gen.return(); } catch {}
  };
  const stopAllSteps = () => { for (const P of [...activeSteps]) stopSteps(P); };
  const stopScrollCompose = () => { cancelAnimationFrame(scrollComposeFrame); scrollComposeFrame = 0; };
  const stopBandMeasure = () => {
    bandMeasureGen++;
    clearTimeout(bandMeasureTimer); bandMeasureTimer = 0;
    if (bandMeasureIdle && typeof globalThis.cancelIdleCallback === 'function') globalThis.cancelIdleCallback(bandMeasureIdle);
    bandMeasureIdle = 0;
    clearTimeout(scrollRefillTimer); scrollRefillTimer = 0;
  };
  const clearLanding = () => { landing = null; };
  const setLanding = (textId, block, at, wantY, ms = 750) => {
    landing = block ? { textId, block, at: at || 0, wantY, until: performance.now() + ms } : null;
  };
  const setScrollTop = (y) => {
    adjustingScroll = true;
    scroller.scrollTop = y;
    adjustingScroll = false;
  };
  const stopChunkMeasure = () => {
    chunkMeasureGen++;
    clearTimeout(chunkTimer); chunkTimer = 0;
    if (chunkMeasureBox) { chunkMeasureBox.remove(); chunkMeasureBox = null; }
  };
  let pointerDown = false;
  const onPtrDown = (e) => { if (e.button === 0) pointerDown = true; };
  const onPtrUp = () => { pointerDown = false; };
  scroller.addEventListener('pointerdown', onPtrDown);
  for (const ev of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(ev, onPtrUp);
  // Range.collapsed checks DOM endpoints without forcing Blink's VisibleSelection layout/style recalc.
  const hasSelection = (P) => { if (pointerDown) return true; const s = getSelection?.(); return Boolean(s && s.rangeCount > 0 && !s.getRangeAt(0).collapsed && P?.col?.contains(s.anchorNode)); };
  const flushPendingFaces = () => {
    if (!pendingFaces || dead || suspended) return;
    if (leafBed.busy || hasSelection(active)) { clearTimeout(facesTimer); facesTimer = setTimeout(flushPendingFaces, 60); return; }
    pendingFaces = false;
    syncClamped();
    const moved = Boolean(active) && !carrying && strayed();
    reflow(!active ? null : carrying ? heldForActive() : (moved ? null : heldForActive() || (known?.textId !== active.id ? null : known)), moved);
  };
  const cancelNeighbors = () => {
    cancelAnimationFrame(neighborFrame); clearTimeout(neighborTimer);
    if (neighborIdle && typeof globalThis.cancelIdleCallback === 'function') globalThis.cancelIdleCallback(neighborIdle);
    neighborFrame = neighborTimer = neighborIdle = 0;
    stopAllSteps();
    stopChunkMeasure();
    stopScrollCompose();
    stopBandMeasure();
  };
  const afterPaint = (fn, delay = 0) => {
    cancelNeighbors();
    neighborFrame = requestAnimationFrame(() => {
      neighborFrame = 0;
      const run = () => {
        neighborTimer = neighborIdle = 0;
        if (!dead && !suspended) fn();
      };
      if (delay > 0) {
        neighborFrame = requestAnimationFrame(() => {
          neighborFrame = 0;
          neighborTimer = setTimeout(() => {
            neighborTimer = 0;
            if (dead || suspended) return;
            if (typeof globalThis.requestIdleCallback === 'function') neighborIdle = globalThis.requestIdleCallback(run, { timeout: 600 });
            else run();
          }, delay);
        });
      } else {
        neighborTimer = setTimeout(run, 0);
      }
    });
  };
  const yieldIdle = () => new Promise((resolve) => {
    if (typeof globalThis.requestIdleCallback === 'function') globalThis.requestIdleCallback(() => resolve(), { timeout: 80 });
    else setTimeout(resolve, 16);
  });
  // Comes with the first chapter. Without it the browser fills the lines, one after the other.
  let lines = null, coming = null; const compositor = () => coming ||= import('./lines.js').then((m) => { lines = m.makeLines(); }, () => { lines = { set() {}, free() {} }; });

  // ---- geometry: the measure is counted in real characters of the face on the page ----
  const isFullBook = () => type.turned && !o.beside && !scroller.parentElement?.classList.contains('beside');
  function syncRootClasses(g) {
    if (o.beside) return;
    const full = isFullBook();
    document.documentElement.classList.toggle('book-pages', full);
    document.documentElement.classList.toggle('book-edge', !!(full && g?.edgeBook));
  }
  function geometry() {
    const full = isFullBook();
    if (!o.beside) document.documentElement.classList.toggle('book-pages', full);
    const W = scroller.clientWidth, H = scroller.clientHeight, scale = o.scale?.() || 1;
    let read = Math.round(type.size * scale * 2) / 2, line = Math.round(read * type.leading);
    const probeStyle = 'position:absolute;visibility:hidden;white-space:nowrap;left:0;top:0';
    const pSample = h('span', { style: probeStyle }, SAMPLE), pGap = h('span', { style: probeStyle }, 'n n'), pTight = h('span', { style: probeStyle }, 'nn');
    const box = h('div', { class: 'book even', style: `--read:${read}px;position:absolute;contain:layout style` }, h('div', { class: 'column' }, pSample, pGap, pTight));
    scroller.append(box);
    let avg = pSample.getBoundingClientRect().width / SAMPLE.length;
    const avgRatio = avg / Math.max(1, read);
    const close = clamp(.195 - (pGap.getBoundingClientRect().width - pTight.getBoundingClientRect().width) / read, -.06, 0);
    const face = getComputedStyle(pSample).fontFamily;
    box.remove();   // close: words stand a little nearer than the face is made for, since a full line sets them apart again
    let gutter = Math.round((W < 1200 ? 30 : 46) * scale), measure = Math.round(avg * type.chars), chars = type.chars;
    const css = getComputedStyle(scroller), rail = Math.max(parseFloat(css.getPropertyValue('--rail-l')) || 0, parseFloat(css.getPropertyValue('--rail-r')) || 0) * scale;   // what the theme draws at the window's edge
    const least = 188 * scale, edge = 24 * scale + rail;
    const baseRead = read, baseLine = line, baseAvg = avg;
    const manualSize = Boolean(type.ownSize) || type.size !== 20;
    const manualWidth = Boolean(type.ownChars) || type.chars !== 66;
    function turnedBox(boxW, boxH, fullMode) {
      let r = baseRead, l = baseLine, a = baseAvg, m = Math.round(baseAvg * type.chars);
      let gtr = Math.round((boxW < 1200 ? 30 : 46) * scale);
      let nar = boxW - 2 * edge < m + 2 * (gtr + least);
      let fld = Math.round(76 * scale), spr = false, pOut = 0, pTop = 0, pBot = 0, eBook = false, bW = boxW, ovM = 0, op, mg, pH, tp;
      if (fullMode) {
        bW = boxW / Math.max(1, boxH) > 2.2 ? Math.round(boxH * 2.2) : boxW;
        eBook = bW >= boxW - 2;
        const leafW = bW / 2;
        const minInner = Math.round(clamp(leafW * 0.075, 36 * scale, 72 * scale));
        const minOuter = Math.round(clamp(leafW * 0.135, 58 * scale, 130 * scale));
        const availCol = leafW - minInner - minOuter;
        if (availCol >= a * 50) {
          spr = true;
          if (!manualSize) {
            const targetChars = manualWidth ? clamp(type.chars, 56, 72) : clamp(type.chars, 60, 62);
            const grown = clamp(Math.round(((leafW * 0.64) / (60 * avgRatio)) * 2) / 2, r, Math.round(28 * scale));
            if (grown > r + 0.25 && targetChars <= 72) {
              r = grown;
              l = Math.round(r * type.leading);
              a = avgRatio * r;
            }
          }
          const cap = boxW >= 1500 && !manualWidth ? Math.round(leafW * 0.69) : availCol;
          const wantChars = manualWidth ? clamp(type.chars, 56, 72) : clamp(type.chars, 56, 60);
          m = Math.round(Math.min(a * wantChars, cap, availCol));
          const slack = Math.max(0, leafW - m);
          const inner = Math.round(clamp(slack * 0.24, minInner, 84 * scale));
          fld = inner * 2;
          pOut = Math.round(leafW - m - inner);
        } else {
          const minSide = Math.round(clamp(bW * 0.09, 28 * scale, 120 * scale));
          m = Math.max(120, Math.round(Math.min(a * type.chars, bW - 2 * minSide)));
          pOut = Math.round(Math.max(minSide, (bW - m) / 2));
          fld = Math.round(48 * scale);
        }
        op = spr ? m * 2 + fld : m;
        const outerEdge = Math.round(26 * scale);
        const textGap = Math.round(16 * scale);
        const roomSide = pOut - outerEdge - textGap;
        nar = roomSide < Math.round(120 * scale);
        ovM = nar ? 0 : Math.min(roomSide, Math.round(260 * scale));
        mg = ovM;
        gtr = Math.round(14 * scale);
        const laptop = clamp((1040 - boxH) / 110, 0, 1);
        const macLights = document.documentElement.classList.contains('desktop-mac') && !document.documentElement.classList.contains('desktop-fullscreen');
        const minTop = Math.max(Math.round((54 - 12 * laptop) * scale), macLights ? 52 : 0);
        const baseTop = Math.round(clamp(boxH * (0.082 - 0.033 * laptop), minTop, 92 * scale));
        const baseBot = Math.round(clamp(boxH * (0.118 - 0.029 * laptop), Math.round(90 * scale), 132 * scale));
        pH = Math.max(l * 8, Math.floor((boxH - baseTop - baseBot) / l) * l);
        const extra = Math.max(0, boxH - baseTop - baseBot - pH);
        pTop = Math.round(baseTop + extra * 0.36);
        pBot = Math.round(baseBot + extra * 0.64);
        tp = pTop;
      } else {
        if (nar) m = Math.max(120, Math.min(m, boxW - 2 * edge - 60));
        fld = Math.round(64 * scale);
        const spreadOut = Math.round(clamp(boxW * 0.032, 48 * scale, 62 * scale));
        const spreadGutter = Math.max(gtr, spreadOut + Math.round(12 * scale));
        const room = (boxW - 2 * edge - fld - 2 * (spreadGutter + least)) / 2;
        if (room >= a * 42) {
          spr = true; pOut = spreadOut; gtr = spreadGutter; m = Math.round(Math.min(m, room));
        } else {
          pOut = nar ? Math.round(clamp(boxW * 0.024, 16 * scale, 24 * scale)) : Math.round(clamp(boxW * 0.032, 32 * scale, 52 * scale));
          if (!nar) gtr = Math.max(gtr, pOut + Math.round(12 * scale));
        }
        op = spr ? m * 2 + fld : m;
        mg = Math.round(clamp((boxW - op) / 2 - gtr - edge, 0, 320 * scale));
        const bookGap = Math.round(clamp(boxH * 0.013, 10 * scale, 14 * scale));
        const baseTop = Math.round(clamp(boxH * 0.036, 26 * scale, 36 * scale));
        const baseBot = Math.round(clamp(boxH * 0.058, 42 * scale, 60 * scale));
        const over = bookGap + baseTop, foot = 52 * scale + baseBot;
        pH = Math.max(l * 8, Math.floor((boxH - over - foot) / l) * l);
        const extra = Math.max(0, boxH - over - foot - pH);
        pTop = Math.round(baseTop + extra * 0.32);
        pBot = Math.round(baseBot + extra * 0.68);
        tp = bookGap + pTop;
      }
      const sChars = Math.round(clamp(Math.round(m / Math.max(1, a) / 2) * 2, 56, 72));
      return { read: r, line: l, avg: a, measure: m, fold: fld, pageH: pH, spread: spr, shownChars: sChars, padOut: pOut, padTop: pTop, padBot: pBot, bookW: bW, edgeBook: eBook, open: op, margin: mg, gutter: gtr, narrow: nar, overlayMargin: ovM, top: tp };
    }
    let narrow = W - 2 * edge < measure + 2 * (gutter + least);
    let fold = Math.round(76 * scale), spread = false, padOut = 0, padTop = 0, padBot = 0, edgeBook = false, bookW = W, overlayMargin = 0;
    let open, margin, pageH, top, setPage;
    if (type.turned) {
      const tb = turnedBox(W, H, full);
      ({ read, line, avg, measure, fold, pageH, spread, padOut, padTop, padBot, bookW, edgeBook, open, margin, gutter, narrow, overlayMargin, top } = tb);
      setPage = { read: tb.read, line: tb.line, avg: tb.avg, measure: tb.measure, fold: tb.fold, pageH: tb.pageH, spread: tb.spread, shownChars: tb.shownChars, narrow: tb.narrow, open: tb.open, margin: tb.margin, gutter: tb.gutter, top: tb.top, bookW: tb.bookW, overlayMargin: tb.overlayMargin, W, H, fullBook: full };
    } else {
      if (narrow) measure = Math.max(120, Math.min(measure, W - 2 * edge - 60));
      open = measure;
      margin = Math.round(clamp((W - open) / 2 - gutter - edge, 0, 320 * scale));
      const foot = 56 * scale;
      pageH = Math.max(line * 8, Math.floor((H - foot) / line) * line);
      top = 0;
      const canFull = !o.beside && !scroller.parentElement?.classList.contains('beside');
      const mainW = canFull ? (scroller.parentElement?.parentElement?.clientWidth || window.innerWidth) : W;
      const boxW = canFull ? mainW : W, boxH = canFull ? window.innerHeight : H;
      const sp = turnedBox(boxW, boxH, canFull);
      setPage = { read: sp.read, line: sp.line, avg: sp.avg, measure: sp.measure, fold: sp.fold, pageH: sp.pageH, spread: sp.spread, shownChars: sp.shownChars, narrow: sp.narrow, open: sp.open, margin: sp.margin, gutter: sp.gutter, top: sp.top, bookW: sp.bookW, overlayMargin: sp.overlayMargin, W: boxW, H: boxH, fullBook: canFull };
    }
    const shownChars = Math.round(clamp(Math.round(measure / Math.max(1, avg) / 2) * 2, 56, 72));
    const g = { W, H, scale, read, line, avg, gutter, measure, chars, shownChars, narrow, spread, open, margin, fold, top, pageH, padOut, padTop, padBot, bookW, edgeBook, fullBook: full, overlayMargin, close, setPage, letters: [face, read, avg, close].join() };
    syncRootClasses(g);
    return g;
  }
  // How the pages lie, for what stands on them: the ribbon hangs between the words and what is written beside them.
  function lie() {
    const s = scroller.parentElement; s.classList.toggle('turning', type.turned); s.classList.toggle('full-book', !!geo.fullBook);
    const halfRib = 6.5 * geo.scale, ribH = 54 * geo.scale, gap = 8 * geo.scale;
    let rOff = geo.fullBook ? (geo.W + geo.open) / 2 + 22 * geo.scale : (geo.W + geo.open + (geo.narrow ? 30 : geo.gutter)) / 2;
    rOff = Math.min(geo.W - 12 * geo.scale, rOff);
    let lOff = geo.fullBook ? (geo.W - geo.open) / 2 - 22 * geo.scale : (geo.W - geo.open - (geo.narrow ? 30 : geo.gutter)) / 2;
    lOff = Math.max(12 * geo.scale, lOff);
    const corner = document.getElementById('rail-corner');
    let hitsNav = false, navRight = 0;
    if (corner && !corner.hidden) {
      const hr = s.getBoundingClientRect(), cr = corner.getBoundingClientRect();
      if (cr.width > 0 && cr.height > 0 && (cr.top - hr.top) < ribH && (cr.bottom - hr.top) > 0) {
        navRight = cr.right - hr.left;
        if (navRight > 0 && lOff - halfRib < navRight + gap) hitsNav = true;
      }
    }
    const leftText = (geo.W - geo.open) / 2;
    const hitsText = lOff + halfRib > leftText - 4 * geo.scale;
    if ((hitsNav || hitsText) && geo.spread && geo.fold >= 24 * geo.scale) {
      lOff = geo.W / 2 - geo.fold / 4;
    } else if (hitsNav) {
      lOff = Math.max(lOff, navRight + gap + halfRib);
    }
    s.style.setProperty('--ribbon', Math.round(rOff) + 'px');
    s.style.setProperty('--ribbon-left', Math.round(lOff) + 'px');
  }
  function estBlockH(el, line, cpl) {
    if (el.matches('p.blk, .blk-quote')) return Math.max(1, Math.ceil((el._text?.length || 1) / cpl)) * line;
    if (el.classList.contains('blk-h')) return Math.round(line * 2.6);
    if (el.classList.contains('stanza')) return Math.max(1, el.childElementCount) * line;
    if (el.classList.contains('break')) return line * 2;
    if (el.classList.contains('plate') || el.classList.contains('table')) return Math.round(line * 10);
    return line * 2;
  }
  function bandEstimateCpl() {
    return Math.max(20, (Number(geo?.shownChars) || ((geo?.measure || 600) / Math.max(1, geo?.avg || 10)) || 60) * 0.92);
  }
  function appendBanded(P, els) {
    const line = Math.max(16, geo?.line || 31);
    const cpl = bandEstimateCpl();
    const frag = document.createDocumentFragment();
    const bands = [];
    const bandOfBlock = new Map();
    const headCount = Math.min(BAND_HEAD, els.length);
    for (let i = 0; i < headCount; i++) {
      frag.append(els[i]);
      if (els[i].dataset?.block) bandOfBlock.set(els[i].dataset.block, -1);
    }
    let band = null, bandStart = headCount, bandCount = 0, bandH = 0, prevEl = els[headCount - 1] || null;
    const canSplit = (prev, cur) => Boolean(prev?.matches('p.blk') && cur?.matches('p.blk') && !cur.classList.contains('stanza'));
    const flushBand = (endIdx) => {
      if (!band) return;
      const h0 = Math.max(line * 4, Math.round(bandH));
      band.style.setProperty('--cv-h', h0 + 'px');
      frag.append(band);
      bands.push({ el: band, start: bandStart, end: endIdx, estH: h0, h: h0, measured: false, live: false });
    };
    for (let i = headCount; i < els.length; i++) {
      const el = els[i];
      if (!band || (bandCount >= BAND_SIZE && canSplit(prevEl, el))) {
        flushBand(i);
        band = document.createElement('div');
        band.className = 'blk-band';
        bandStart = i;
        bandCount = 0;
        bandH = 0;
      }
      band.append(el);
      if (el.dataset?.block) bandOfBlock.set(el.dataset.block, bands.length);
      bandCount++;
      bandH += estBlockH(el, line, cpl);
      prevEl = el;
    }
    flushBand(els.length);
    P._bands = bands;
    P._bandOfBlock = bandOfBlock;
    P._bandHeadCount = headCount;
    P._bandsComplete = false;
    P._bandLayoutKey = '';
    P.col.append(frag);
  }
  const scrollBandLayoutKey = (P) => {
    const theme = typeof document !== 'undefined' ? (document.documentElement.dataset.theme || '') : '';
    const avgKey = Number.isFinite(geo.avg) ? geo.avg.toFixed(3) : '0';
    const closeKey = Number.isFinite(geo.close) ? geo.close.toFixed(4) : '0';
    const face = String(geo.letters || '').split(',')[0] || '';
    const stamp = P._chapterStamp || (P._chapterStamp = chapterStamp(P.chapter.blocks));
    return `sb|${P.id}|${P.chapter.blocks.length}|${P._bands?.length || 0}|${stamp}|${theme}|${face}|${geo.read}|${geo.line}|${avgKey}|${closeKey}|${geo.measure}|${type.edge}|${P.own?.dir || 'ltr'}|${geo.narrow ? 1 : 0}|${o.notesUnder?.() ? 1 : 0}`;
  };
  function hydrateScrollBandCache(P) {
    if (!P?._bands?.length || !geo) return false;
    const key = scrollBandLayoutKey(P);
    if (P._bandLayoutKey === key) return P._bandsComplete;
    P._bandLayoutKey = key;
    let cached = scrollBandCache.get(key);
    if (!cached && Array.isArray(globalThis.ALEXANDRIA_CHUNK_CUTS)) {
      const row = globalThis.ALEXANDRIA_CHUNK_CUTS.find((r) => r && r.key === key && Array.isArray(r.bands) && r.bands.length === P._bands.length);
      if (row) {
        cached = row.bands.slice();
        scrollBandCache.set(key, cached);
        while (scrollBandCache.size > SCROLL_BAND_CACHE_MAX) scrollBandCache.delete(scrollBandCache.keys().next().value);
      }
    }
    if (cached && cached.length === P._bands.length) {
      for (let i = 0; i < P._bands.length; i++) {
        const b = P._bands[i], h = Math.max(16, Math.round(cached[i]));
        b.h = h;
        b.measured = true;
        b.el.style.setProperty('--cv-h', h + 'px');
      }
      P._bandsComplete = true;
      return true;
    }
    const line = Math.max(16, geo.line || 31), cpl = bandEstimateCpl();
    for (const b of P._bands) {
      let est = 0;
      for (const el of b.el.children) est += estBlockH(el, line, cpl);
      const h0 = Math.max(line * 4, Math.round(est));
      b.estH = h0;
      b.h = h0;
      b.measured = false;
      b.el.style.setProperty('--cv-h', h0 + 'px');
    }
    P._bandsComplete = false;
    return false;
  }
  function saveScrollBandCache(P) {
    if (!P?._bands?.length || !P._bandsComplete || !geo) return;
    const key = scrollBandLayoutKey(P);
    const heights = P._bands.map((b) => Math.max(16, Math.round(b.h || b.estH || 100)));
    if (scrollBandCache.has(key)) scrollBandCache.delete(key);
    scrollBandCache.set(key, heights);
    while (scrollBandCache.size > SCROLL_BAND_CACHE_MAX) scrollBandCache.delete(scrollBandCache.keys().next().value);
    if (!o.beside && P.chapter.blocks.length >= CHUNK_THRESHOLD && typeof fetch === 'function' && typeof location !== 'undefined' && /^https?:/.test(location.protocol)) {
      const row = { key, bands: heights };
      const rows = Array.isArray(globalThis.ALEXANDRIA_CHUNK_CUTS) ? globalThis.ALEXANDRIA_CHUNK_CUTS : [];
      globalThis.ALEXANDRIA_CHUNK_CUTS = [row, ...rows.filter((r) => r && r.key !== key)].slice(0, 32);
      fetch('/api/chunk-cuts', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(row),
        keepalive: true,
        cache: 'no-store',
      }).catch(() => {});
    }
  }
  const isProtectedBand = (P, idx) => Boolean(P?._bands?.length && (idx === 0 || idx === P._bands.length - 1));
  function activateBand(P, b) {
    if (!b) return false;
    const wasLive = b.live;
    if (!b.live) {
      b.el.classList.add('band-live');
      b.live = true;
    }
    if (P.page.isConnected) {
      const h = b.el.offsetHeight;
      if (h > 0) {
        b.h = h;
        b.measured = true;
        b.el.style.setProperty('--cv-h', h + 'px');
      }
    }
    return !wasLive;
  }
  function deactivateBand(P, b) {
    if (!b || !b.live) return false;
    if (P.page.isConnected) {
      const h = b.el.offsetHeight;
      if (h > 0) {
        b.h = h;
        b.measured = true;
        b.el.style.setProperty('--cv-h', h + 'px');
      }
    }
    b.el.classList.remove('band-live');
    b.live = false;
    return true;
  }
  function measureLiveBands(P) {
    if (!P?._bands?.length || !P.page.isConnected) return;
    let allMeasured = true;
    for (const b of P._bands) {
      if (b.live) {
        const h = b.el.offsetHeight;
        if (h > 0) {
          b.h = h;
          b.measured = true;
          b.el.style.setProperty('--cv-h', h + 'px');
        }
      }
      if (!b.measured) allMeasured = false;
    }
    if (allMeasured && !P._bandsComplete) {
      P._bandsComplete = true;
      saveScrollBandCache(P);
    }
  }
  function calibrateUnmeasuredBands(P) {
    if (!P?._bands?.length || P._bandsComplete) return;
    let mActual = 0, mEst = 0;
    for (const b of P._bands) {
      if (b.measured && b.estH > 0 && b.h > 0) { mActual += b.h; mEst += b.estH; }
    }
    if (mEst <= 0) return;
    const ratio = clamp(mActual / mEst, 0.55, 1.85);
    for (const b of P._bands) {
      if (!b.measured && !b.live) {
        const nh = Math.max(64, Math.round(b.estH * ratio));
        if (Math.abs(nh - b.h) > 4) {
          b.h = nh;
          b.el.style.setProperty('--cv-h', nh + 'px');
        }
      }
    }
  }
  function bandIndexForPos(P, pos) {
    if (!P?._bands?.length) return -1;
    const bands = P._bands;
    if (pos == null || pos < (P._bandHeadCount || 0)) return 0;
    let lo = 0, hi = bands.length - 1, hit = bands.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (pos < bands[mid].end) { hit = mid; hi = mid - 1; }
      else lo = mid + 1;
    }
    return hit;
  }
  function activateBandsNearIndex(P, centerBand, radius = 2, { deactivateOthers = false, includeTail = true } = {}) {
    if (!P?._bands?.length) return;
    const bands = P._bands, n = bands.length;
    const lo = centerBand >= 0 ? Math.max(0, centerBand - radius) : 0;
    const hi = centerBand >= 0 ? Math.min(n - 1, centerBand + radius) : Math.min(n - 1, radius);
    const keep = new Set([0]);
    if (includeTail) keep.add(n - 1);
    for (let i = lo; i <= hi; i++) keep.add(i);
    if (deactivateOthers) {
      for (let i = 0; i < n; i++) if (!keep.has(i) && bands[i].live) deactivateBand(P, bands[i]);
    }
    for (const i of keep) activateBand(P, bands[i]);
  }
  function lineTopOf(P, blockId, at = 0) {
    if (!P || !blockId || !scroller.isConnected) return null;
    const x = P.blocks.get(blockId);
    if (!x) return null;
    const el = x.el;
    const w = el._text && rangeOf(el, at, at + 1);
    const b = w ? headOf(w) : el.getClientRects()[0] || el.getBoundingClientRect();
    return b && (b.width > 0 || b.height > 0) ? b.top - scroller.getBoundingClientRect().top : null;
  }
  function captureAnchor(P) {
    if (type.turned || !P?.page?.isConnected || !scroller.isConnected || scroller.clientHeight < 1) return null;
    if (landing && landing.textId === P.id && performance.now() < landing.until && P.blocks.has(landing.block)) {
      return { block: landing.block, at: landing.at, wantY: landing.wantY, locked: true };
    }
    const s = scroller.getBoundingClientRect(), r = P.col.getBoundingClientRect();
    const t = P.col.querySelector('.text-title')?.getBoundingClientRect();
    if (t && t.bottom > s.top && t.left >= r.left - 9 && t.left < r.right) {
      return { block: null, at: 0, wantY: scroller.scrollTop - P.page.offsetTop };
    }
    const y = Math.max(r.top, s.top);
    const all = [...P.blocks.values()];
    if (!all.length) return { block: null, at: 0, wantY: scroller.scrollTop - P.page.offsetTop };
    const [from, to] = visibleBlockRange(P, all, y);
    // Ensure the band we anchor to is live before reading its line rect.
    if (P._bands?.length && from >= (P._bandHeadCount || 0)) {
      const bi = bandIndexForPos(P, from);
      if (bi >= 0 && !P._bands[bi].live) activateBand(P, P._bands[bi]);
    }
    let idx = from, el = null;
    for (; idx < to; idx++) {
      if (all[idx].el.getBoundingClientRect().bottom > y) { el = all[idx].el; break; }
    }
    if (!el) return { block: null, at: 0, wantY: scroller.scrollTop - P.page.offsetTop };
    const w = wordsFrom(all, idx, y, { onSheet: false });
    const block = w?.block || el.dataset?.block || null;
    const at = w?.at || 0;
    const wantY = block ? lineTopOf(P, block, at) : null;
    if (wantY == null) return { block: null, at: 0, wantY: scroller.scrollTop - P.page.offsetTop };
    return { block, at, wantY };
  }
  function restoreAnchor(P, anchor) {
    if (!anchor || type.turned || !P?.page?.isConnected || !scroller.isConnected) return 0;
    const kept = Boolean(anchor.locked) || !strayed();
    if (anchor.block == null) {
      const wantTop = P.page.offsetTop + (anchor.wantY || 0);
      const d = wantTop - scroller.scrollTop;
      if (Math.abs(d) > 0.5) setScrollTop(wantTop);
      still = kept ? scroller.scrollTop : still + d;
      tall = scroller.scrollHeight;
      into = still - P.page.offsetTop;
      return d;
    }
    const bi = P._bandOfBlock?.get(anchor.block);
    if (bi != null && bi >= 0 && P._bands?.[bi] && !P._bands[bi].live) activateBand(P, P._bands[bi]);
    const nowY = lineTopOf(P, anchor.block, anchor.at);
    if (nowY == null) return 0;
    const d = nowY - anchor.wantY;
    if (Math.abs(d) > 0.25) {
      setScrollTop(scroller.scrollTop + d);
    }
    still = kept ? scroller.scrollTop : still + d;
    tall = scroller.scrollHeight;
    into = still - P.page.offsetTop;
    if (kept && known?.textId === P.id && known.block === anchor.block) stood = anchor.wantY;
    return d;
  }
  function keepAnchor(P, change, anchorOverride = null) {
    const anchor = anchorOverride || captureAnchor(P);
    const res = change();
    if (anchor) restoreAnchor(P, anchor);
    return res;
  }
  function syncLiveBands(P, { anchor = null, padAbove = 1.6, padBelow = 0.9, allowDeactivate = true, includeTail = true, maxActivate = Infinity } = {}) {
    if (dead || suspended || type.turned || !P?._scrollLazy || !P._bands?.length || !P.page.isConnected || !scroller.isConnected) return false;
    const bands = P._bands, n = bands.length;
    const locked = anchor || captureAnchor(P);
    let anyActivated = false, activatedCount = 0;
    const tryAct = (b) => {
      if (!b || b.live || activatedCount >= maxActivate) return false;
      if (activateBand(P, b)) { activatedCount++; return true; }
      return false;
    };
    for (let pass = 0; pass < 4 && activatedCount < maxActivate; pass++) {
      let passActivated = false;
      keepAnchor(P, () => {
        // Always keep opening band and last band live so the chapter end is laid out before the scrollbar can reach it.
        if (tryAct(bands[0])) passActivated = true;
        if (includeTail && tryAct(bands[n - 1])) passActivated = true;
        if (locked?.block) {
          const abi = P._bandOfBlock?.get(locked.block);
          if (abi != null && abi >= 0) {
            const rAbove = padAbove >= 1.5 ? 2 : 1, rBelow = padBelow >= 1.2 ? 2 : 1;
            for (let i = Math.max(0, abi - rAbove); i <= Math.min(n - 1, abi + rBelow); i++) {
              if (tryAct(bands[i])) passActivated = true;
            }
          }
        }
        const s = scroller.getBoundingClientRect();
        const vh = Math.max(geo?.H || 800, s.height || 800);
        const loY = s.top - vh * padAbove, hiY = s.bottom + vh * padBelow;
        for (let i = 0; i < n && activatedCount < maxActivate; i++) {
          const br = bands[i].el.getBoundingClientRect();
          if (br.bottom >= loY && br.top <= hiY) {
            if (tryAct(bands[i])) passActivated = true;
          }
        }
      }, locked);
      if (passActivated) anyActivated = true;
      else break;
    }
    if (allowDeactivate && !P.page.classList.contains('selecting-all') && !hasSelection(P)) {
      let liveCount = 0;
      for (const b of bands) if (b.live) liveCount++;
      if (liveCount > 8) {
        const s = scroller.getBoundingClientRect();
        const farPad = Math.max((geo?.H || 800) * 4, 3600);
        const anchorBi = locked?.block ? (P._bandOfBlock?.get(locked.block) ?? -1) : -1;
        keepAnchor(P, () => {
          for (let i = 0; i < n; i++) {
            if (!bands[i].live || isProtectedBand(P, i)) continue;
            if (anchorBi >= 0 && Math.abs(i - anchorBi) <= 2) continue;
            const br = bands[i].el.getBoundingClientRect();
            if (br.bottom < s.top - farPad || br.top > s.bottom + farPad) {
              deactivateBand(P, bands[i]);
            }
          }
        }, locked);
      }
    }
    if (!P._bandsComplete && bands.every((b) => b.measured)) {
      P._bandsComplete = true;
      saveScrollBandCache(P);
    }
    return anyActivated;
  }
  function ensureViewportBandsLive(P) {
    if (dead || suspended || type.turned || !P?._scrollLazy || !P._bands?.length || !P.page.isConnected) return;
    const s = scroller.getBoundingClientRect();
    const vh = Math.max(geo?.H || 800, s.height || 800);
    const guardAbove = scrollAnimActive ? 240 : vh * 0.9;
    const guardBelow = scrollAnimActive ? 240 : vh * 0.6;
    const loY = s.top - guardAbove, hiY = s.bottom + guardBelow;
    let missing = false;
    for (const b of P._bands) {
      if (b.live) continue;
      const br = b.el.getBoundingClientRect();
      if (br.bottom >= loY && br.top <= hiY) { missing = true; break; }
    }
    if (missing) {
      syncLiveBands(P, { padAbove: 1.0, padBelow: 0.7, allowDeactivate: false, includeTail: false, maxActivate: 2 });
    }
  }
  function scheduleScrollRefill(P, delay = 140) {
    if (dead || suspended || type.turned || !P?._scrollLazy) return;
    clearTimeout(scrollRefillTimer);
    scrollRefillTimer = setTimeout(() => {
      scrollRefillTimer = 0;
      if (dead || suspended || type.turned || active !== P || !P._scrollLazy || !P.page.isConnected) return;
      if (scrollAnimActive) { scheduleScrollRefill(P, 140); return; }
      const more = syncLiveBands(P, { padAbove: 1.6, padBelow: 0.9, allowDeactivate: true, includeTail: true, maxActivate: 1 });
      scheduleScrollCompose(P);
      if (more) { scheduleScrollRefill(P, 24); return; }
      if (!P._bandsComplete) scheduleBandMeasure(P);
    }, delay);
  }
  function scheduleBandMeasure(P, delay = BAND_MEASURE_DELAY) {
    if (dead || suspended || type.turned || !P?._scrollLazy || !P._bands?.length || P._bandsComplete || !P.page.isConnected) return;
    if (bandMeasureTimer || bandMeasureIdle) return;
    const gen = ++bandMeasureGen;
    const activeId = P.id;
    const step = () => {
      bandMeasureTimer = 0; bandMeasureIdle = 0;
      if (dead || suspended || type.turned || gen !== bandMeasureGen || active?.id !== activeId || !P._scrollLazy || P._bandsComplete || !P.page.isConnected) return;
      const panelOpen = Boolean(document.querySelector('.page-panel:not([hidden]), .type-sheet:not([hidden]), .selbar:not([hidden])'));
      if (besideFor || scrollAnimActive || wheeling || carrying || pointerDown || hasSelection(P) || panelOpen || (performance.now() - Math.max(lastUserAt, lastBesideAt) < BAND_MEASURE_QUIET)) {
        bandMeasureTimer = setTimeout(step, 350);
        return;
      }
      const bands = P._bands, n = bands.length;
      const vis = visibleBlockIndex(P);
      const curBi = Math.max(0, bandIndexForPos(P, vis));
      // Priority: last band, then nearest unmeasured band above the viewport (for wheel-up stability), then below, then rest.
      const pickNext = () => {
        if (!bands[n - 1].measured) return n - 1;
        for (let d = 1; d < n; d++) {
          if (curBi - d >= 0 && !bands[curBi - d].measured) return curBi - d;
          if (curBi + d < n && !bands[curBi + d].measured) return curBi + d;
        }
        return bands.findIndex((b) => !b.measured);
      };
      const t0 = performance.now();
      let did = 0;
      while (performance.now() - t0 < 12 || did === 0) {
        const idx = pickNext();
        if (idx < 0) {
          P._bandsComplete = true;
          saveScrollBandCache(P);
          return;
        }
        const b = bands[idx];
        const keepLive = isProtectedBand(P, idx);
        keepAnchor(P, () => {
          activateBand(P, b);
          if (!keepLive) {
            const s = scroller.getBoundingClientRect();
            const pad = Math.max(geo?.H || 800, s.height || 800) * 2.5;
            const br = b.el.getBoundingClientRect();
            if (br.bottom < s.top - pad || br.top > s.bottom + pad) deactivateBand(P, b);
          }
        });
        did++;
        if (bands.every((x) => x.measured)) {
          P._bandsComplete = true;
          saveScrollBandCache(P);
          return;
        }
        if (did >= 2) break;
      }
      if (typeof globalThis.requestIdleCallback === 'function') {
        bandMeasureIdle = globalThis.requestIdleCallback(step, { timeout: 120 });
      } else {
        bandMeasureTimer = setTimeout(step, 32);
      }
    };
    bandMeasureTimer = setTimeout(step, delay);
  }
  function initScrollLazy(P, centerIdx = null) {
    const lazy = !type.turned && P.chapter.blocks.length >= CHUNK_THRESHOLD && Boolean(P._bands?.length);
    P._scrollLazy = lazy;
    P.page.classList.toggle('long-scroll', lazy);
    if (!lazy) return;
    if (!P._blockIndex || P._blockIndex.size !== P.chapter.blocks.length) {
      const idx = new Map();
      for (let i = 0; i < P.chapter.blocks.length; i++) idx.set(P.chapter.blocks[i].id, i);
      P._blockIndex = idx;
    }
    if (!P._scrollComposed) P._scrollComposed = new Set();
    if (!P._scrollAll) {
      P._scrollAll = [...P.blocks.values()].map((x) => x.el).filter((el) => el.matches('p.blk, .blk-quote'));
    }
    const prevKey = P._bandLayoutKey;
    hydrateScrollBandCache(P);
    const keyChanged = prevKey !== P._bandLayoutKey;
    const cb = centerIdx != null ? bandIndexForPos(P, centerIdx) : bandIndexForPos(P, P.near || 0);
    const connected = P.page.isConnected;
    activateBandsNearIndex(P, cb, keyChanged || !connected ? 1 : 2, { deactivateOthers: keyChanged, includeTail: connected && !keyChanged });
    if (connected && !keyChanged) {
      measureLiveBands(P);
    }
  }
  // Find the first block index overlapping viewport top y without reading layout of skipped off-screen bands.
  function visibleBlockRange(P, all, y) {
    if (!P?._bands?.length) return [0, all.length];
    const hc = Math.min(P._bandHeadCount || 0, all.length);
    if (hc > 0 && all[hc - 1].el.getBoundingClientRect().bottom > y) return [0, hc];
    const bands = P._bands;
    let lo = 0, hi = bands.length - 1, hit = bands.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (bands[mid].el.getBoundingClientRect().bottom > y) { hit = mid; hi = mid - 1; }
      else lo = mid + 1;
    }
    const b = bands[hit];
    return [b.start, Math.min(all.length, b.end)];
  }
  function visibleBlockIndex(P) {
    const all = [...P.blocks.values()];
    if (!all.length) return 0;
    const s = scroller.getBoundingClientRect(), r = P.col.getBoundingClientRect();
    const y = Math.max(r.top, s.top);
    const [from, to] = visibleBlockRange(P, all, y);
    let lo = from, hi = Math.max(from, to - 1), hit = from;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (all[mid].el.getBoundingClientRect().bottom > y) { hit = mid; hi = mid - 1; }
      else lo = mid + 1;
    }
    return hit;
  }
  function composeScrollWindow(P, centerIdx, { budget = Infinity } = {}) {
    if (dead || suspended || type.turned || !P?._scrollLazy || !P.page.isConnected) return false;
    const setting = type.edge === 'ragged' || rtl(P) ? '' : geo.letters + geo.measure;
    if (!setting) return false;
    const all = P._scrollAll || (P._scrollAll = [...P.blocks.values()].map((x) => x.el).filter((el) => el.matches('p.blk, .blk-quote')));
    if (!all.length) return false;
    if (!P._scrollComposed) P._scrollComposed = new Set();
    const idx = clamp(centerIdx ?? P.near ?? 0, 0, all.length - 1);
    const lo = Math.max(0, idx - SCROLL_COMPOSE_BEFORE), hi = Math.min(all.length, idx + SCROLL_COMPOSE_AFTER);
    const isElLive = (el) => {
      const bi = P._bandOfBlock?.get(el.dataset?.block);
      return bi == null || bi < 0 || Boolean(P._bands?.[bi]?.live);
    };
    const below = [], above = [];
    for (let i = idx; i < hi && below.length + above.length < budget; i++) {
      const el = all[i];
      if (el._late && !folded(el) && isElLive(el)) below.push(el);
    }
    for (let i = idx - 1; i >= lo && below.length + above.length < budget; i--) {
      const el = all[i];
      if (el._late && !folded(el) && isElLive(el)) above.push(el);
    }
    const syncBandsOf = (els) => {
      if (!P._bands?.length || !els.length) return;
      const seenBands = new Set();
      for (const el of els) {
        const bi = P._bandOfBlock?.get(el.dataset?.block);
        if (bi != null && bi >= 0 && !seenBands.has(bi)) {
          seenBands.add(bi);
          const b = P._bands[bi];
          if (b?.live) {
            const h = b.el.offsetHeight;
            if (h > 0) { b.h = h; b.measured = true; b.el.style.setProperty('--cv-h', h + 'px'); }
          }
        }
      }
    };
    if (below.length) {
      set(P, below);
      for (const el of below) { el._late = false; P._scrollComposed.add(el); }
      syncBandsOf(below);
    }
    if (above.length) {
      keepAnchor(P, () => {
        set(P, above);
        syncBandsOf(above);
      });
      for (const el of above) { el._late = false; P._scrollComposed.add(el); }
    }
    for (let i = lo; i < hi; i++) if (all[i]._late && !folded(all[i]) && isElLive(all[i])) return true;
    return false;
  }
  function scheduleScrollCompose(P) {
    if (dead || suspended || type.turned || !P?._scrollLazy || scrollComposeFrame) return;
    scrollComposeFrame = requestAnimationFrame(() => {
      scrollComposeFrame = 0;
      if (dead || suspended || type.turned || active !== P || !P._scrollLazy || !P.page.isConnected) return;
      if (hasSelection(P)) return;
      const vis = visibleBlockIndex(P);
      P.near = vis;
      const more = composeScrollWindow(P, vis, { budget: SCROLL_SLICE_MAX });
      if (P._bands?.length && (P.items.left.length || P.items.right.length)) {
        settleNearMargins(P);
      }
      if (more) scheduleScrollCompose(P);
    });
  }
  function dress(P, { deferCompose = false, headOnly = false, center = null } = {}) {
    const g = geo, s = P.page.style; s.removeProperty('--sink'); s.setProperty('--close', g.close + 'em');
    s.setProperty('--read', g.read + 'px'); s.setProperty('--line', g.line + 'px'); s.setProperty('--measure', g.measure + 'px');
    s.setProperty('--margin-w', g.margin + 'px'); s.setProperty('--gutter', g.gutter + 'px'); s.setProperty('--open-w', g.open + 'px');
    s.setProperty('--fold', g.fold + 'px'); s.setProperty('--page-h', g.pageH + 'px');
    s.setProperty('--book-top', g.top + 'px'); s.setProperty('--book-x', Math.round(Math.max(0, (g.W - g.bookW) / 2)) + 'px'); s.setProperty('--overlay-m', g.overlayMargin + 'px');
    const c = P.page.classList;
    c.toggle('turned', type.turned); c.toggle('scrolled', !type.turned); c.toggle('spread', g.spread); c.toggle('narrow', g.narrow);
    c.toggle('full-book', !!g.fullBook);
    c.toggle('ragged', type.edge === 'ragged'); c.toggle('numbered', !!type.numbers);
    initScrollLazy(P, center);
    P.body.style.paddingTop = g.top + 'px'; P.col.style.height = type.turned ? g.pageH + 'px' : ''; if (!type.turned) { if (P.col.scrollLeft) P.col.scrollLeft = 0; facing.lay(P); large(P); } placeVerse(P);
    // The opening takes whole lines, so facing pages keep one set of baselines; measure before compose mutates text nodes.
    evenHead(P);
    if (P.page.isConnected) compose(P, { defer: deferCompose, headOnly, center });
    if (type.turned) P._needAfresh = true;
  }
  function evenHead(P, g = geo, isTurned = type.turned) {
    const head = P.col.querySelector('.text-head');
    if (!head) return;
    if (!P.page.isConnected) { P._evenHead = ''; if (head.style.marginBottom) head.style.marginBottom = ''; return; }
    const key = `${g.letters},${g.line},${g.measure},${g.pageH},${P.page.classList.contains('close') ? 1 : 0},${isTurned ? 1 : 0},${fontGen}`;
    if (P._evenHead === key) return;
    P._evenHead = key;
    if (head.style.display === 'none') return;
    if (head.style.marginBottom) head.style.marginBottom = '';
    const below = parseFloat(getComputedStyle(head).marginBottom) || 0, r = (head.getBoundingClientRect().height + below) % g.line;
    if (r) head.style.marginBottom = below + (r < 1 ? -r : g.line - r) + 'px';   // to the hair: a quarter of a pixel too much, and the last line of the page goes over
  }

  // Every paragraph is set as a whole (lines.js): those that are new, or all when the setting has changed. What
  // keepWhole() took out comes back first, and what lines.js did lies over it. One that is folded to a line waits until it is opened.
  const folded = (el) => el.classList.contains('shut');
  const proseOf = (P) => prose([...P.blocks.values()].map((x) => x.el).filter((el) => el.matches('p.blk, .blk-quote') && !folded(el)));
  function compose(P, { defer = false, headOnly = false, center = null } = {}) {
    stopSteps(P);
    if (!type.turned && P._scrollLazy) {
      stopScrollCompose();
      const all = P._scrollAll || (P._scrollAll = [...P.blocks.values()].map((x) => x.el).filter((el) => el.matches('p.blk, .blk-quote')));
      if (!P._scrollComposed) P._scrollComposed = new Set();
      const setting = type.edge === 'ragged' || rtl(P) ? '' : geo.letters + geo.measure;
      if (!setting) {
        if (P._scrollComposed.size) { lines.free([...P._scrollComposed]); P._scrollComposed.clear(); }
        for (const el of all) el._late = false;
        P.setting = '';
        return false;
      }
      if (P.setting !== setting) {
        if (P._scrollComposed.size) { lines.free([...P._scrollComposed]); P._scrollComposed.clear(); }
        for (const el of all) el._late = true;
        P.setting = setting;
      }
      if (defer) return false;
      const idx = center != null ? center : (P.page.isConnected ? visibleBlockIndex(P) : (P.near || 0));
      const more = composeScrollWindow(P, idx, { budget: SCROLL_OPEN_BUDGET });
      if (more) scheduleScrollCompose(P);
      return false;
    }
    const all = [...P.blocks.values()].map((x) => x.el).filter((el) => el.matches('p.blk, .blk-quote')), split = new Set((P.kept || []).map((k) => k.el)); lines.free(split); divide(P);
    const setting = type.edge === 'ragged' || rtl(P) ? '' : geo.letters + geo.measure, other = P.setting !== setting, todo = all.filter((el) => (el._late = other || el._late || el._held === undefined || split.has(el)) && !folded(el));
    if (!setting) { P.setting = ''; lines.free(all); for (const el of todo) el._late = false; return false; }
    if (defer && P._chunked && lines.steps) {
      lines.free(todo);
      for (const el of todo) el._late = true;
      P._chunkHeadOnly = true;
      P.setting = null;
      return true;
    }
    if (headOnly && P._chunked && lines.steps && todo.length > CHUNK_HEAD_COMPOSE) {
      const headTodo = todo.slice(0, CHUNK_HEAD_COMPOSE);
      const restTodo = todo.slice(CHUNK_HEAD_COMPOSE);
      lines.free(restTodo);
      P.setting = setting;
      set(P, headTodo);
      for (const el of headTodo) el._late = false;
      for (const el of restTodo) el._late = true;
      P._chunkHeadOnly = true;
      return true;
    }
    if (defer && lines.steps && todo.length && prose(todo).reduce((n, el) => n + el._text.length, 0) >= 2000) {
      lines.free(todo);
      P.setting = null;
      return true;
    }
    P._chunkHeadOnly = false;
    P.setting = setting;
    set(P, todo);
    for (const el of todo) el._late = false;
    return false;
  }
  const prose = els => els.filter(el => el._text && el.dataset.shy !== 'own' && el.dir !== 'rtl');
  const set = (P, els) => lines.set(P.col, prose(els), geo.letters + ',' + fontGen);
  // Yields while watching col so any mutation to its nodes during the pause stops and restarts composing.
  async function yieldWatching(col, pauseFn) {
    let dirty = false;
    const obs = new MutationObserver(() => { dirty = true; });
    obs.observe(col, { subtree: true, childList: true, characterData: true });
    try {
      await pauseFn();
      if (obs.takeRecords().length) dirty = true;
    } finally {
      obs.disconnect();
    }
    return dirty;
  }

  // Composes a mounted off-screen neighbour chapter in idle slices so scrolled beside() never stalls opening or scrolling.
  const userBusy = () => wheeling || carrying || leafBed.busy || hasSelection(active)
    || Boolean(document.querySelector('.page-panel:not([hidden]), .type-line:not([hidden]), .selbar:not([hidden])'))
    || (performance.now() - lastUserAt < 1200);
  async function composeBeside(P, activeId, aboveActive = false) {
    if (dead || suspended || type.turned || active?.id !== activeId || !P.page.isConnected || type.edge === 'ragged' || !lines.steps || rtl(P)) return;
    const g = geo, setting = g.letters + g.measure;
    if (P.setting === setting) return;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (dead || suspended || type.turned || active?.id !== activeId || g !== geo || !P.page.isConnected) return;
      if (P.setting === setting) return;
      const todo = proseOf(P).filter((el) => el._late || el._held === undefined || P.setting !== setting);
      if (!todo.length) { P.setting = setting; return; }
      stopSteps(P);
      const gen = lines.steps(P.col, todo, g.letters + ',' + fontGen);
      P._steps = gen;
      activeSteps.add(P);
      let dirty = false;
      try {
        while (true) {
          if (userBusy()) {
            dirty = await yieldWatching(P.col, () => new Promise((r) => setTimeout(r, 120)));
            if (P._steps !== gen || dead || suspended || type.turned || active?.id !== activeId || g !== geo || !P.page.isConnected) {
              if (P._steps === gen) {
                if (aboveActive) steady(() => stopSteps(P));
                else stopSteps(P);
              }
              return;
            }
            if (dirty) {
              if (aboveActive) steady(() => stopSteps(P));
              else stopSteps(P);
              break;
            }
            continue;
          }
          let step;
          if (aboveActive) steady(() => { step = gen.next(); });
          else step = gen.next();
          if (step.done) break;
          dirty = await yieldWatching(P.col, yieldIdle);
          if (P._steps !== gen || dead || suspended || type.turned || active?.id !== activeId || g !== geo || !P.page.isConnected) {
            if (P._steps === gen) {
              if (aboveActive) steady(() => stopSteps(P));
              else stopSteps(P);
            }
            if (dirty && !dead && !suspended && !type.turned && active?.id === activeId && g === geo && P.page.isConnected) break;
            return;
          }
          if (dirty) {
            if (aboveActive) steady(() => stopSteps(P));
            else stopSteps(P);
            break;
          }
        }
      } finally {
        if (P._steps === gen) { P._steps = null; activeSteps.delete(P); }
      }
      if (dirty || todo.some((el) => el._late)) {
        P.setting = null;
        if (aboveActive) pin();
        continue;
      }
      if (dead || suspended || type.turned || active?.id !== activeId || g !== geo || !P.page.isConnected) return;
      P.setting = setting;
      for (const el of todo) el._late = false;
      if (aboveActive) steady(() => { pin(); settle(P); });
      else settle(P);
      return;
    }
    if (!dead && !suspended && !type.turned && active?.id === activeId && g === geo && P.page.isConnected && P.setting !== setting) {
      if (aboveActive) steady(() => { compose(P); settle(P); });
      else { compose(P); settle(P); }
    }
  }

  // The first spread can contain thousands of words beyond its visible edge.
  // Measure in the actual column width without multi-column fragmentation until its lines are ready,
  // out of scroller flow so it never creates a scrollbar or triggers a resize.
  async function prepare(P, move) {
    if (dead || move !== moving || active || !type.turned || P._chunked || type.edge === 'ragged' || !lines.steps || P.own.dir === 'rtl') return P;
    const els = prose([...P.blocks.values()].map(x => x.el).filter(el => el.matches('p.blk, .blk-quote') && !folded(el)));
    if (els.reduce((n, el) => n + el._text.length, 0) < 12000) return P;
    const g = geo;
    const pause = () => (globalThis.scheduler?.yield ? globalThis.scheduler.yield().then(yieldSlice) : yieldSlice());
    await pause();
    if (dead || active || g !== geo || move !== moving) return P;
    dress(P);
    P.page.inert = true;
    P.page.style.position = 'fixed';
    P.page.style.top = '0';
    P.page.style.left = '0';
    P.page.style.width = g.W + 'px';
    P.page.style.height = g.H + 'px';
    P.page.style.overflow = 'hidden';
    P.page.style.visibility = 'hidden';
    P.page.style.pointerEvents = 'none';
    P.page.classList.add('reading-now');
    P.col.style.columnWidth = 'auto';
    P.col.style.width = g.measure + 'px';
    P.col.style.height = 'auto';
    scroller.append(P.page);
    let ready = false;
    let gen = null;
    try {
      stopSteps(P);
      gen = lines.steps(P.col, els, g.letters + ',' + fontGen);
      P._steps = gen;
      activeSteps.add(P);
      for (const _ of gen) {
        const dirty = await yieldWatching(P.col, pause);
        if (dirty || P._steps !== gen || dead || active || g !== geo || move !== moving || !P.page.isConnected) return P;
      }
      if (P._steps === gen) { P._steps = null; activeSteps.delete(P); }
      const dirty1 = await yieldWatching(P.col, pause);
      if (dirty1 || dead || active || g !== geo || move !== moving || !P.page.isConnected || els.some((el) => el._late)) return P;
      P.setting = g.letters + g.measure;
      for (const el of els) el._late = false;
      P.col.style.removeProperty('column-width');
      P.col.style.removeProperty('width');
      P.col.style.height = g.pageH + 'px';
      const dirty2 = await yieldWatching(P.col, pause);
      if (dirty2 || dead || active || g !== geo || move !== moving || !P.page.isConnected) return P;
      evenHead(P);
      const dirty3 = await yieldWatching(P.col, pause);
      ready = !dirty3 && !dead && !active && g === geo && move === moving && P.page.isConnected;
    } finally {
      if (gen && P._steps === gen) stopSteps(P);
      P.col.style.removeProperty('column-width');
      P.col.style.removeProperty('width');
      P.col.style.height = type.turned ? geo.pageH + 'px' : '';
      for (const prop of ['position', 'top', 'left', 'width', 'height', 'overflow', 'visibility', 'pointer-events']) P.page.style.removeProperty(prop);
      if (!ready) {
        P.setting = null;
        lines.free(els);
        P.page.remove();
      }
      P.page.inert = false;
    }
    return P;
  }

  const normHead = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  function syncColophon(P) {
    const existing = P.col.querySelector(':scope > .book-colophon');
    const text = P.id === order.at(-1) ? o.colophon?.(P) : '';
    if (!text) { existing?.remove(); return; }
    if (existing) {
      if (existing.textContent !== text) existing.textContent = text;
      if (P.col.lastElementChild !== existing) P.col.append(existing);
    } else {
      P.col.append(h('footer', { class: 'book-colophon', 'data-x': '' }, text));
    }
  }

  // After the last words of the book: what the app offers to read next (o.end). It is no page of the chapter: P.tail says how many sheets it takes by itself.
  function syncEnd(P) { if (P.id !== o.endsAt) return; P.end ??= o.end?.() || null; if (P.end && P.col.lastElementChild !== P.end) P.col.append(P.end); }

  // When the books come after the page, as at a first start, they are put there without moving you.
  function ending() { const P = pages.get(o.endsAt); if (!P?.page || P.end) return; const put = () => { syncEnd(P); if (P.end && type.turned && P === active) { P.sheets = count(P); sheet = clamp(sheet, 0, Math.max(0, P.sheets - 1)); P.col.scrollLeft = to(P, sheet); } }; if (P === active) stay(put); else put(); if (P.end && P.page.isConnected) settle(P); }

  // ---- a chapter as a page ----
  const ownOf = (chapter) => ({ lang: chapter.lang || 'en', dir: chapter.dir || 'ltr' });
  const estimateSlicePages = (blocks, start, end, g, hasHead) => {
    const linesPerPage = Math.max(6, Math.floor((g?.pageH || 700) / Math.max(1, g?.line || 30)));
    const rawCpl = (g?.measure || 600) / Math.max(1, g?.avg || 10);
    const cpl = Math.max(20, (rawCpl || Number(g?.shownChars) || 60) * (type.edge === 'ragged' ? 0.88 : 0.96));
    const verseCpl = Math.max(20, (rawCpl || 60) - 4);
    let totalLines = hasHead ? Math.ceil(linesPerPage * 0.45) : 0;
    for (let i = start; i < end; i++) {
      const b = blocks[i];
      if (!b || b.duplicateTitle) continue;
      if (b.kind === 'h') totalLines += 3;
      else if (b.kind === 'break') totalLines += 2;
      else if (b.kind === 'verse' || Array.isArray(b.lines)) {
        const ls = Array.isArray(b.lines) ? b.lines : [{ text: b.text || '' }];
        let vl = 1;
        for (const l of ls) {
          const len = (typeof l === 'string' ? l : (l?.text || '')).length;
          vl += len > verseCpl ? Math.ceil(len / verseCpl) : 1;
        }
        totalLines += vl;
      } else if (b.picture || b.kind === 'image' || b.kind === 'fig' || b.kind === 'pdf-page') {
        totalLines += Math.max(4, Math.round(linesPerPage * 0.55));
      } else {
        totalLines += Math.max(1, Math.ceil((String(b.text || '').length + 3) / cpl));
      }
    }
    let pages = Math.max(1, Math.ceil(totalLines / linesPerPage));
    if (g?.spread && end < blocks.length && pages % 2) pages++;
    return pages;
  };
  const chapterStamp = (blocks) => {
    const N = blocks.length;
    let h = 2166136261 ^ N;
    const mix = (s) => { for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); };
    let chars = 0;
    for (let i = 0; i < N; i++) {
      const b = blocks[i];
      chars += b.text ? b.text.length : (b.lines ? b.lines.length * 40 : (b.rows ? b.rows.length * 30 : 12));
    }
    h = Math.imul(h ^ chars, 16777619);
    for (const i of [0, N >> 2, N >> 1, (N * 3) >> 2, N - 1]) {
      const b = blocks[i];
      if (b) mix(`${i}:${b.id || ''}:${b.kind || ''}:${b.text ? b.text.length : 0}`);
    }
    return (h >>> 0).toString(36);
  };
  const chunkLayoutKey = (P, g = geo) => {
    const theme = typeof document !== 'undefined' ? (document.documentElement.dataset.theme || '') : '';
    const avgKey = Number.isFinite(g.avg) ? g.avg.toFixed(3) : '0';
    const closeKey = Number.isFinite(g.close) ? g.close.toFixed(4) : '0';
    const face = String(g.letters || '').split(',')[0] || '';
    const stamp = P._chapterStamp || (P._chapterStamp = chapterStamp(P.chapter.blocks));
    return `${P.id}|${P.chapter.blocks.length}|${stamp}|${theme}|${face}|${g.read}|${avgKey}|${closeKey}|${g.measure}|${g.pageH}|${g.fold}|${g.spread ? 1 : 0}|${type.edge}|${P.own?.dir || 'ltr'}|${g.narrow ? 1 : 0}|${o.notesUnder?.() ? 1 : 0}|${P.lead || 0}`;
  };
  const packChunk = (c) => [
    c.start,
    c.end,
    Math.round((c.spacerH || 0) * 100) / 100,
    c.textIndent ?? null,
    c.carryLong ? 1 : 0,
    c.globalColStart,
    c.showStart,
    c.showEnd,
    c.ownedPages,
  ];
  const unpackChunks = (packed) => {
    const out = packed.map((t) => ({
      start: t[0],
      end: t[1],
      spacerH: t[2],
      textIndent: t[3],
      carryLong: Boolean(t[4]),
      globalColStart: t[5],
      showStart: t[6],
      showEnd: t[7],
      ownedPages: t[8],
      exact: true,
      nextSpec: null,
    }));
    for (let i = 0; i < out.length - 1; i++) out[i].nextSpec = out[i + 1];
    return out;
  };
  function hydrateChunkCache(P) {
    const key = chunkLayoutKey(P);
    let cached = chunkCountCache.get(key);
    if (!cached && Array.isArray(globalThis.ALEXANDRIA_CHUNK_CUTS)) {
      const row = globalThis.ALEXANDRIA_CHUNK_CUTS.find((r) => r && r.key === key && Array.isArray(r.chunks) && r.chunks.length);
      if (row) {
        cached = { chunks: unpackChunks(row.chunks), headingPages: Array.isArray(row.headingPages) ? row.headingPages : [] };
        chunkCountCache.set(key, cached);
        while (chunkCountCache.size > CHUNK_CACHE_MAX) chunkCountCache.delete(chunkCountCache.keys().next().value);
      }
    }
    if (!cached?.chunks?.length) return false;
    const cloned = cached.chunks.map((c) => ({ ...c, exact: true, nextSpec: null }));
    for (let i = 0; i < cloned.length - 1; i++) cloned[i].nextSpec = cloned[i + 1];
    P._chunks = cloned;
    P._headingPages = new Map(cached.headingPages || []);
    P._chunkHeldTotal = null;
    P._chunksComplete = true;
    P._provisional = null;
    return true;
  }
  function saveChunkCache(P, g = geo) {
    if (!P?._chunks?.length || !P._chunksComplete) return;
    const key = chunkLayoutKey(P, g);
    const cloned = P._chunks.map((c) => ({ ...c, exact: true, nextSpec: null }));
    for (let i = 0; i < cloned.length - 1; i++) cloned[i].nextSpec = cloned[i + 1];
    const headingPages = [...(P._headingPages?.entries() || [])];
    if (chunkCountCache.has(key)) chunkCountCache.delete(key);
    chunkCountCache.set(key, { chunks: cloned, headingPages });
    while (chunkCountCache.size > CHUNK_CACHE_MAX) chunkCountCache.delete(chunkCountCache.keys().next().value);
    if (!o.beside && P.chapter.blocks.length >= CHUNK_THRESHOLD && typeof fetch === 'function' && typeof location !== 'undefined' && /^https?:/.test(location.protocol)) {
      const row = { key, chunks: cloned.map(packChunk), ...(headingPages.length ? { headingPages } : {}) };
      const rows = Array.isArray(globalThis.ALEXANDRIA_CHUNK_CUTS) ? globalThis.ALEXANDRIA_CHUNK_CUTS : [];
      globalThis.ALEXANDRIA_CHUNK_CUTS = [row, ...rows.filter((r) => r && r.key !== key)].slice(0, CHUNK_CACHE_MAX);
      fetch('/api/chunk-cuts', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(row),
        keepalive: true,
        cache: 'no-store',
      }).catch(() => {});
    }
  }
  function initChunks(P) {
    const blocks = P.chapter.blocks, N = blocks.length;
    if (!P._blockIndex || P._blockIndex.size !== N) {
      const idx = new Map();
      for (let i = 0; i < N; i++) idx.set(blocks[i].id, i);
      P._blockIndex = idx;
    }
    P._chunked = true;
    P._chunkLead = P.lead || 0;
    P._chunkIdx = 0;
    P._chunkLo = 0;
    P._chunkHi = 0;
    P._domStart = 0;
    P._domEnd = 0;
    P._chunkGlobalColStart = 0;
    P._chunkPageStart = 0;
    P._chunkSheetStart = 0;
    P._chunkSheetEnd = 1;
    P._chunkPages = 1;
    P._chunkSheets = 1;
    P._chunkLocalCols = 1;
    P._chunkTail = 0;
    P._chunkWordPages = 0;
    P._chunkCountReported = false;
    P._chunksReportedComplete = false;
    P._provisional = null;
    if (hydrateChunkCache(P)) {
      recomputeChunkTotals(P);
      return;
    }
    const end0 = Math.min(N, CHUNK_FIRST);
    const est0 = estimateSlicePages(blocks, 0, end0, geo, true);
    const estRest = end0 < N ? estimateSlicePages(blocks, end0, N, geo, false) : 0;
    P._chunks = [{
      start: 0, end: end0, spacerH: 0, textIndent: null, carryLong: false,
      globalColStart: 0, showStart: 0, showEnd: 0, ownedPages: est0,
      exact: false, nextSpec: null,
    }];
    P._headingPages = new Map();
    P._chunkHeldTotal = Math.max(1, est0 + estRest);
    P._chunksComplete = false;
    if (hydrateChunkCache(P)) recomputeChunkTotals(P);
  }
  // A long chapter's pieces are cut for the side it begins on: begun on the other one, they are cut again.
  function relead(P) {
    if (!type.turned || !P._chunked || P._chunkLead === (P.lead || 0)) return;
    stopSteps(P);
    initChunks(P);
    mountChunkForHint(P, null);
    if (P.page.isConnected) dress(P);
  }
  const chunkIndexForBlock = (P, blockId) => {
    if (!P?._chunked || !blockId) return 0;
    const bi = P._blockIndex?.get(blockId);
    if (bi == null) return -1;
    const exactPage = P._headingPages?.get(blockId);
    if (exactPage != null) {
      const col0 = exactPage - 1;
      for (let i = 0; i < P._chunks.length; i++) {
        const c = P._chunks[i];
        if (!c.exact) break;
        const lo = c.globalColStart + c.showStart, hi = c.globalColStart + c.showEnd;
        if (col0 >= lo && col0 < hi) return i;
      }
    }
    for (let i = 0; i < P._chunks.length; i++) {
      const c = P._chunks[i];
      if (!c.exact && i > 0) return -1;
      const next = P._chunks[i + 1];
      const cutBlock = c.nextSpec ? c.nextSpec.start : (next ? next.start : c.end);
      if (bi >= c.start && (bi < cutBlock || (c.exact && c.end >= P.chapter.blocks.length && bi < c.end))) return i;
    }
    if (P._chunksComplete) return P._chunks.length - 1;
    return -1;
  };
  const chunkIndexForPage = (P, localPage) => {
    if (!P?._chunked) return 0;
    const col0 = Math.max(0, Math.round(localPage) - 1);
    for (let i = 0; i < P._chunks.length; i++) {
      const c = P._chunks[i];
      if (!c.exact) return -1;
      const lo = c.globalColStart + c.showStart, hi = c.globalColStart + c.showEnd;
      if (col0 >= lo && col0 < hi) return i;
    }
    if (P._chunksComplete) return P._chunks.length - 1;
    return -1;
  };
  function makeProvisionalSpec(P, { block = null, localPage = 0 } = {}) {
    const blocks = P.chapter.blocks, N = blocks.length;
    let bi = block ? (P._blockIndex?.get(block) ?? -1) : -1;
    if (bi < 0 && localPage > 1) {
      const totalEst = Math.max(1, P._chunkHeldTotal || P.wordPages || 1);
      bi = clamp(Math.floor(((localPage - 1) / totalEst) * N), 0, N - 1);
    }
    if (bi < 0) bi = 0;
    const start = Math.max(0, bi - 10);
    const end = Math.min(N, Math.max(bi + CHUNK_STEP, start + CHUNK_STEP));
    let estBefore = start > 0 ? estimateSlicePages(blocks, 0, start, geo, true) : 0;
    if (geo.spread && estBefore % 2) estBefore++;
    return {
      start, end, spacerH: 0, textIndent: null, carryLong: false,
      globalColStart: estBefore, showStart: 0, showEnd: 0, totalCols: 1,
      targetBlock: block || blocks[bi]?.id || null,
    };
  }
  function recomputeChunkTotals(P) {
    if (!P?._chunked) return;
    const last = P._chunks.at(-1);
    const complete = Boolean(last && last.exact && last.end >= P.chapter.blocks.length);
    P._chunksComplete = complete;
    if (P._provisional) {
      const pv = P._provisional;
      const isLast = pv.end >= P.chapter.blocks.length;
      const tailSheets = isLast && P._chunkTail ? P._chunkTail : 0;
      const ownedColStart = pv.globalColStart + pv.showStart;
      const ownedColEnd = pv.globalColStart + Math.max(pv.showStart + 1, pv.showEnd || pv.totalCols || 1);
      P._chunkGlobalColStart = pv.globalColStart;
      P._chunkPageStart = ownedColStart;
      P._chunkSheetStart = geo.spread ? Math.floor(ownedColStart / 2) : ownedColStart;
      P._chunkSheetEnd = geo.spread ? Math.ceil(ownedColEnd / 2) : ownedColEnd;
      P._chunkPages = Math.max(1, ownedColEnd - ownedColStart);
      P._chunkSheets = Math.max(1, P._chunkSheetEnd - P._chunkSheetStart) + tailSheets;
      const displayed = Math.max(P._chunkHeldTotal || 1, ownedColEnd);
      P.wordPages = displayed - facing.leadOn(P);
      P.pages = displayed - facing.leadOn(P);
      P.sheets = (geo.spread ? Math.ceil(displayed / 2) : displayed) + tailSheets;
      P.tail = tailSheets;
      return;
    }
    const loCi = clamp(P._chunkLo ?? P._chunkIdx ?? 0, 0, P._chunks.length - 1);
    const hiCi = clamp(P._chunkHi ?? P._chunkIdx ?? 0, loCi, P._chunks.length - 1);
    const loC = P._chunks[loCi], hiC = P._chunks[hiCi];
    const isLastMounted = hiC.end >= P.chapter.blocks.length;
    const tailSheets = isLastMounted && P._chunkTail ? P._chunkTail : 0;
    const ownedColStart = loC.globalColStart + loC.showStart;
    const hiShowEnd = hiC.showEnd > hiC.showStart ? hiC.showEnd : Math.max(hiC.showStart + 1, P._chunkLocalCols || 1);
    const ownedColEnd = hiC.globalColStart + hiShowEnd;
    P._chunkGlobalColStart = loC.globalColStart;
    P._chunkPageStart = ownedColStart;
    P._chunkSheetStart = geo.spread ? Math.floor(ownedColStart / 2) : ownedColStart;
    P._chunkSheetEnd = geo.spread ? Math.ceil(ownedColEnd / 2) : ownedColEnd;
    P._chunkPages = Math.max(1, ownedColEnd - ownedColStart);
    P._chunkSheets = Math.max(1, P._chunkSheetEnd - P._chunkSheetStart) + tailSheets;
    if (complete) {
      const totalWordPages = Math.max(1, last.globalColStart + last.showEnd);
      P._chunkHeldTotal = null;
      P.wordPages = totalWordPages - facing.leadOn(P);
      P.pages = totalWordPages - facing.leadOn(P);
      const wordSheets = geo.spread ? Math.ceil(totalWordPages / 2) : totalWordPages;
      P.sheets = wordSheets + tailSheets;
      P.tail = tailSheets;
      return;
    }
    const displayed = Math.max(P._chunkHeldTotal || 1, ownedColEnd);
    P.wordPages = displayed - facing.leadOn(P);
    P.pages = displayed - facing.leadOn(P);
    const wordSheets = geo.spread ? Math.ceil(displayed / 2) : displayed;
    P.sheets = wordSheets + tailSheets;
    P.tail = tailSheets;
  }
  function measureTotalCols(col, isRtl, g) {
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
  function finalizeChunkCut(P, col, chunk, totalCols, g) {
    const blocks = P.chapter.blocks, N = blocks.length;
    const isLast = chunk.end >= N;
    const cRect = col.getBoundingClientRect(), scroll = col.scrollLeft, one = g.measure + g.fold, isRtl = rtl(P);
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
          end: Math.min(N, bi + CHUNK_STEP),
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
  function populateRange(P, start, end, { rebuildItems = false, spacerH = 0, textIndent = null, carryLong = false } = {}) {
    const chapter = P.chapter, inf = info.get(chapter.id) || {}, head = P.col.querySelector(':scope > .text-head');
    if (head) {
      if (chapter.range || inf.range || start > 0) head.style.display = 'none';
      else head.style.removeProperty('display');
    }
    for (let node = head ? head.nextSibling : P.col.firstChild; node;) {
      const next = node.nextSibling;
      node.remove();
      node = next;
    }
    P.blocks.clear();
    P.setting = null;
    P._evenHead = '';
    P.kept = [];
    P._domStart = start;
    P._domEnd = end;
    const marks = marksByBlock(chapter.marks);
    const titleNorm = normHead(P.title);
    const first = start === 0 ? chapter.blocks.find((b) => !b.picture) : null;
    const skipFirstHead = start === 0 && chapter.blocks.length > 1 && !first?.foundHeading && (first?.duplicateTitle || (first?.kind === 'h' && Boolean(titleNorm) && normHead(first.text) === titleNorm)) && !(marks.get(first.id)?.length) && !(first.refs?.length);
    let leafNo = null, hasLeaves = false, hasVerse = false;
    const newLeaf = (at, x) => { if (!x.page || x.page === leafNo) return []; leafNo = x.page; hasLeaves = true; return [{ at, page: x.page, label: x.pageLabel || String(x.page) }]; };
    const sliceBlocks = chapter.blocks.slice(start, end);
    const els = [], ways = differing(sliceBlocks.map(wordsOf), P.own);
    for (let j = 0; j < sliceBlocks.length; j++) {
      const i = start + j, b = sliceBlocks[j], bn = b.n ?? i + 1;
      if (b === first && skipFirstHead) continue;
      if (b.kind === 'verse') hasVerse = true;
      const leaves = b.kind === 'pdf-page' || b.kind === 'table' || chapter.scan ? [] : [...newLeaf(0, b), ...(b.pageBreaks || []).flatMap((x) => newLeaf(x.offset, x))];
      const el = setBlock(b, { soften: softenOf(P, b, ways[j]), way: ways[j], lang: chapter.lang, marks: marks.get(b.id), asset: o.asset, keys: o.keys, cut: P.cut, n: bn, leaves });
      P.blocks.set(b.id, { el, b, n: bn, leaves, way: ways[j] });
      els.push(el);
    }
    P._hasLeaves = hasLeaves;
    P._hasVerse = hasVerse;
    markPlay([...P.blocks.values()].map((x) => [x.b, x.el]));
    if (start === 0 && !chapter.range && !chapter.titlePage) markOpening(els);
    P._bands = null; P._bandHeadCount = 0;
    if (!type.turned && !P._chunked && els.length >= CHUNK_THRESHOLD) {
      appendBanded(P, els);
    } else if (start > 0 && els.length) {
      const spacer = document.createElement('div');
      spacer.className = 'chunk-spacer';
      spacer.setAttribute('data-x', '');
      spacer.setAttribute('aria-hidden', 'true');
      spacer.style.height = (spacerH || 0) + 'px';
      els[0].style.marginTop = '0px';
      if (textIndent != null) els[0].style.textIndent = textIndent;
      if (carryLong) { els[0].classList.add('long', 'goes'); els[0].dataset.carryLong = '1'; }
      P.col.append(spacer, ...els);
    } else {
      P.col.append(...els);
    }
    const isLast = end >= chapter.blocks.length;
    if (isLast) { syncColophon(P); syncEnd(P); }
    else { P.col.querySelector(':scope > .book-colophon')?.remove(); if (P.end?.parentNode === P.col) P.end.remove(); }
    for (let k = P.items.right.length - 1; k >= 0; k--) {
      if (P.items.right[k].kind === 'book') { P.items.right[k].el.remove(); P.items.right.splice(k, 1); }
    }
    P.notes.clear();
    const refs = new Map();
    for (const a of P.col.querySelectorAll('.fnref')) if (!refs.has(a.dataset.note)) refs.set(a.dataset.note, a);
    if (refs.size || (!P._chunked && chapter.footnotes?.length)) {
      for (const f of chapter.footnotes || []) {
        const ref = refs.get(String(f.id));
        if (!ref) {
          if (!P._chunked) { const el = setNote(f, { soften: P.soften, lang: chapter.lang, page: P.own }); P.notes.set(f.id, el); P.col.append(h('div', { class: 'under' }, el)); }
          continue;
        }
        const el = setNote(f, { soften: P.soften, lang: chapter.lang, page: P.own });
        P.notes.set(f.id, el);
        add(P, 'right', { el, anchor: ref, kind: 'book', id: f.id, order: 1 });
      }
    }
    if (rebuildItems) o.items?.(P);
    else tie(P);
    for (const img of P.col.querySelectorAll('.plate.sized img')) {
      if (!img.complete) {
        img.addEventListener('load', () => {
          if (!dead && type.turned && active === P && img.isConnected) {
            stay(() => { count(P); });
            leafBed.invalidate();
            settle(P);
          }
        }, { once: true });
      }
    }
  }
  function appendMoreBlocksToLive(P, newEnd) {
    const chapter = P.chapter, from = P._domEnd, toEnd = Math.min(chapter.blocks.length, newEnd);
    if (toEnd <= from) return [];
    const marks = marksByBlock(chapter.marks);
    const sliceBlocks = chapter.blocks.slice(from, toEnd);
    const els = [], ways = differing(sliceBlocks.map(wordsOf), P.own);
    let leafNo = null;
    const newLeaf = (at, x) => { if (!x.page || x.page === leafNo) return []; leafNo = x.page; return [{ at, page: x.page, label: x.pageLabel || String(x.page) }]; };
    for (let j = 0; j < sliceBlocks.length; j++) {
      const i = from + j, b = sliceBlocks[j], bn = b.n ?? i + 1;
      const leaves = b.kind === 'pdf-page' || b.kind === 'table' || chapter.scan ? [] : [...newLeaf(0, b), ...(b.pageBreaks || []).flatMap((x) => newLeaf(x.offset, x))];
      const el = setBlock(b, { soften: softenOf(P, b, ways[j]), way: ways[j], lang: chapter.lang, marks: marks.get(b.id), asset: o.asset, keys: o.keys, cut: P.cut, n: bn, leaves });
      P.blocks.set(b.id, { el, b, n: bn, leaves, way: ways[j] });
      els.push(el);
    }
    P.col.querySelector(':scope > .blank')?.remove();
    const tailAnchor = P.col.querySelector(':scope > .book-colophon') || (P.end?.parentNode === P.col ? P.end : null);
    if (tailAnchor) tailAnchor.before(...els);
    else P.col.append(...els);
    P._domEnd = toEnd;
    if (toEnd >= chapter.blocks.length) { syncColophon(P); syncEnd(P); }
    const refs = new Map();
    for (const el of els) for (const a of el.querySelectorAll('.fnref')) if (!refs.has(a.dataset.note)) refs.set(a.dataset.note, a);
    if (refs.size) {
      for (const f of chapter.footnotes || []) {
        if (P.notes.has(f.id)) continue;
        const ref = refs.get(String(f.id));
        if (!ref) continue;
        const el = setNote(f, { soften: P.soften, lang: chapter.lang, page: P.own });
        P.notes.set(f.id, el);
        add(P, 'right', { el, anchor: ref, kind: 'book', id: f.id, order: 1 });
      }
    }
    tie(P);
    if (P.setting && type.edge !== 'ragged' && !rtl(P)) {
      const proseNew = els.filter((el) => el.matches('p.blk, .blk-quote') && !folded(el));
      if (proseNew.length) { set(P, proseNew); for (const el of proseNew) el._late = false; }
    }
    return els;
  }
  function prependMoreBlocksToLive(P, prevChunk) {
    const chapter = P.chapter, from = prevChunk.start, toEnd = P._domStart;
    if (toEnd <= from) return [];
    const marks = marksByBlock(chapter.marks);
    const titleNorm = normHead(P.title);
    const first = from === 0 ? chapter.blocks.find((b) => !b.picture) : null;
    const skipFirstHead = from === 0 && chapter.blocks.length > 1 && !first?.foundHeading && (first?.duplicateTitle || (first?.kind === 'h' && Boolean(titleNorm) && normHead(first.text) === titleNorm)) && !(marks.get(first.id)?.length) && !(first.refs?.length);
    const sliceBlocks = chapter.blocks.slice(from, toEnd);
    const els = [], ways = differing(sliceBlocks.map(wordsOf), P.own);
    let leafNo = null;
    const newLeaf = (at, x) => { if (!x.page || x.page === leafNo) return []; leafNo = x.page; return [{ at, page: x.page, label: x.pageLabel || String(x.page) }]; };
    for (let j = 0; j < sliceBlocks.length; j++) {
      const i = from + j, b = sliceBlocks[j], bn = b.n ?? i + 1;
      if (b === first && skipFirstHead) continue;
      const leaves = b.kind === 'pdf-page' || b.kind === 'table' || chapter.scan ? [] : [...newLeaf(0, b), ...(b.pageBreaks || []).flatMap((x) => newLeaf(x.offset, x))];
      const el = setBlock(b, { soften: softenOf(P, b, ways[j]), way: ways[j], lang: chapter.lang, marks: marks.get(b.id), asset: o.asset, keys: o.keys, cut: P.cut, n: bn, leaves });
      P.blocks.set(b.id, { el, b, n: bn, leaves, way: ways[j] });
      els.push(el);
    }
    const head = P.col.querySelector(':scope > .text-head');
    const oldSpacer = P.col.querySelector(':scope > .chunk-spacer');
    const firstOld = oldSpacer ? oldSpacer.nextElementSibling : (head ? head.nextElementSibling : P.col.firstElementChild);
    if (firstOld) { firstOld.style.removeProperty('margin-top'); firstOld.style.removeProperty('text-indent'); delete firstOld.dataset.carryLong; }
    oldSpacer?.remove();
    const inf = info.get(chapter.id) || {};
    if (head) {
      if (chapter.range || inf.range || from > 0) head.style.display = 'none';
      else head.style.removeProperty('display');
    }
    if (from === 0 && !chapter.range && !chapter.titlePage) markOpening(els);
    const frag = document.createDocumentFragment();
    if (from > 0 && els.length) {
      const spacer = document.createElement('div');
      spacer.className = 'chunk-spacer';
      spacer.setAttribute('data-x', '');
      spacer.setAttribute('aria-hidden', 'true');
      spacer.style.height = (prevChunk.spacerH || 0) + 'px';
      els[0].style.marginTop = '0px';
      if (prevChunk.textIndent != null) els[0].style.textIndent = prevChunk.textIndent;
      if (prevChunk.carryLong) { els[0].classList.add('long', 'goes'); els[0].dataset.carryLong = '1'; }
      frag.append(spacer, ...els);
    } else {
      frag.append(...els);
    }
    if (firstOld) firstOld.before(frag);
    else P.col.append(frag);
    P._domStart = from;
    facing.lay(P);
    const refs = new Map();
    for (const el of els) for (const a of el.querySelectorAll('.fnref')) if (!refs.has(a.dataset.note)) refs.set(a.dataset.note, a);
    if (refs.size) {
      for (const f of chapter.footnotes || []) {
        if (P.notes.has(f.id)) continue;
        const ref = refs.get(String(f.id));
        if (!ref) continue;
        const el = setNote(f, { soften: P.soften, lang: chapter.lang, page: P.own });
        P.notes.set(f.id, el);
        add(P, 'right', { el, anchor: ref, kind: 'book', id: f.id, order: 1 });
      }
    }
    tie(P);
    if (P.setting && type.edge !== 'ragged' && !rtl(P)) {
      const proseNew = els.filter((el) => el.matches('p.blk, .blk-quote') && !folded(el));
      if (proseNew.length) { set(P, proseNew); for (const el of proseNew) el._late = false; }
    }
    return els;
  }
  function ensureNextChunk(P, ci) {
    if (!P?._chunked || P._provisional) return false;
    if (ci + 1 < P._chunks.length) return true;
    const cur = P._chunks[ci];
    if (!cur || cur.end >= P.chapter.blocks.length) return false;
    if (!cur.exact) {
      if (P._chunkHeadOnly) {
        stopSteps(P);
        P._chunkHeadOnly = false;
        compose(P);
      }
      count(P);
    }
    if (!cur.nextSpec) return false;
    P._chunks.push({ ...cur.nextSpec });
    return true;
  }
  function extendChunkForward(P) {
    if (!P?._chunked) return false;
    if (P._provisional) {
      const pv = P._provisional;
      if (pv.end >= P.chapter.blocks.length) return false;
      const nextEnd = Math.min(P.chapter.blocks.length, pv.end + CHUNK_STEP);
      appendMoreBlocksToLive(P, nextEnd);
      pv.end = nextEnd;
      const totalCols = measureTotalCols(P.col, rtl(P), geo);
      pv.totalCols = totalCols;
      const isLast = pv.end >= P.chapter.blocks.length;
      pv.showEnd = isLast ? totalCols : Math.max(pv.showStart + (geo.spread ? 2 : 1), totalCols - 2);
      if (isLast && geo.spread && ((pv.globalColStart + totalCols) % 2 === 1)) P.col.append(h('div', { class: 'blank' }));
      recomputeChunkTotals(P);
      return true;
    }
    const hiCi = P._chunkHi ?? P._chunkIdx;
    if (!ensureNextChunk(P, hiCi)) return false;
    const nextCi = hiCi + 1;
    const nextChunk = P._chunks[nextCi];
    if (nextChunk.end > P._domEnd) appendMoreBlocksToLive(P, nextChunk.end);
    if (!nextChunk.exact) {
      // Measure nextChunk offscreen or from the newly appended tail so showEnd / nextSpec are accurate.
      const totalCols = measureTotalCols(P.col, rtl(P), geo);
      const isLast = nextChunk.end >= P.chapter.blocks.length;
      const localOffset = nextChunk.globalColStart - P._chunkGlobalColStart;
      const subCols = Math.max(1, totalCols - localOffset);
      nextChunk.showEnd = isLast ? subCols : Math.max(nextChunk.showStart + (geo.spread ? 2 : 1), subCols - 2);
      if (geo.spread && !isLast) {
        let gEnd = nextChunk.globalColStart + nextChunk.showEnd;
        gEnd -= gEnd % 2;
        nextChunk.showEnd = Math.max(nextChunk.showStart + 2, gEnd - nextChunk.globalColStart);
      }
      nextChunk.ownedPages = Math.max(1, nextChunk.showEnd - nextChunk.showStart);
      if (isLast && geo.spread && ((P._chunkGlobalColStart + totalCols) % 2 === 1)) P.col.append(h('div', { class: 'blank' }));
    } else if (nextChunk.end >= P.chapter.blocks.length && geo.spread && ((nextChunk.globalColStart + nextChunk.showEnd) % 2 === 1)) {
      P.col.append(h('div', { class: 'blank' }));
    }
    P._chunkHi = nextCi;
    P._chunkIdx = nextCi;
    recomputeChunkTotals(P);
    return true;
  }
  function extendChunkBackward(P) {
    if (!P?._chunked || P._provisional) return false;
    const loCi = P._chunkLo ?? P._chunkIdx;
    if (loCi <= 0) return false;
    const prevCi = loCi - 1;
    const prevChunk = P._chunks[prevCi];
    prependMoreBlocksToLive(P, prevChunk);
    P._chunkLo = prevCi;
    P._chunkIdx = prevCi;
    recomputeChunkTotals(P);
    return true;
  }
  const releaseBlockFocus = (P) => {
    if (!type.turned || !P?.col) return;
    const ae = document.activeElement;
    if (ae && ae !== P.col && P.col.contains(ae) && ae.matches?.('[data-block], .text-title, mark')) {
      P.col.focus({ preventScroll: true });
    }
  };
  function loadChunk(P, ci, { atEnd = false, quiet = false, targetBlock = null, targetAt = 0, automatic = false } = {}) {
    if (!P?._chunked || ci < 0 || ci >= P._chunks.length) return;
    stopSteps(P);
    if (type.turned && P === active) leafBed.invalidate({ defer: true });
    P._provisional = null;
    P._chunkIdx = ci;
    P._chunkLo = ci;
    P._chunkHi = ci;
    const chunk = P._chunks[ci];
    P._chunkGlobalColStart = chunk.globalColStart;
    populateRange(P, chunk.start, chunk.end, { rebuildItems: false, spacerH: chunk.spacerH, textIndent: chunk.textIndent, carryLong: chunk.carryLong });
    dress(P, { deferCompose: false });
    count(P);
    if (type.turned && P === active) {
      if (targetBlock && P.blocks.has(targetBlock)) {
        const el = P.blocks.get(targetBlock).el;
        const target = el._text ? rangeOf(el, targetAt, Math.min(el._text.length, targetAt + 1)) || el : el;
        const first = target.startContainer ? headOf(target) : target.getClientRects?.()[0] || target.getBoundingClientRect();
        sheet = sheetOf(P, first);
      } else {
        const lastWordSheet = Math.max(P._chunkSheetStart, P._chunkSheetEnd - 1);
        sheet = atEnd === 'words'
          ? lastWordSheet
          : (atEnd ? (P._chunkSheetStart + P._chunkSheets - 1) : P._chunkSheetStart);
      }
      P.col.scrollLeft = to(P, sheet);
      leafBed.invalidate();
      releaseBlockFocus(P);
      if (!quiet) { settle(P); tellNow(!automatic); }
      else { settle(P); tellNow(!automatic); }
      const activeId = P.id;
      afterPaint(() => {
        if (active?.id !== activeId || !type.turned || !P._chunked) return;
        if (!P._chunksComplete) scheduleChunkMeasure(P);
      });
    }
  }
  function mountChunkForHint(P, hint = null, { rebuildItems = false } = {}) {
    const blocks = P.chapter.blocks, N = blocks.length;
    if (!hint?.block && (!hint?.localPage || hint.localPage <= 1)) {
      P._provisional = null;
      P._chunkIdx = P._chunkLo = P._chunkHi = 0;
      const c0 = P._chunks[0];
      P._chunkGlobalColStart = c0.globalColStart;
      populateRange(P, c0.start, c0.end, { rebuildItems, spacerH: c0.spacerH, textIndent: c0.textIndent, carryLong: c0.carryLong });
      return;
    }
    let ci = -1;
    if (hint?.block) ci = chunkIndexForBlock(P, hint.block);
    else if (hint?.localPage > 1) ci = chunkIndexForPage(P, hint.localPage);
    if (ci >= 0 && ci < P._chunks.length && (ci === 0 || P._chunks[ci].exact || P._chunksComplete)) {
      P._provisional = null;
      P._chunkIdx = P._chunkLo = P._chunkHi = ci;
      const c = P._chunks[ci];
      P._chunkGlobalColStart = c.globalColStart;
      populateRange(P, c.start, c.end, { rebuildItems, spacerH: c.spacerH, textIndent: c.textIndent, carryLong: c.carryLong });
      return;
    }
    const pv = makeProvisionalSpec(P, hint);
    P._provisional = pv;
    P._chunkIdx = P._chunkLo = P._chunkHi = 0;
    P._chunkGlobalColStart = pv.globalColStart;
    populateRange(P, pv.start, pv.end, { rebuildItems, spacerH: 0 });
  }
  function ensureFullBlocks(P) {
    if (!P?._chunked) return;
    stopChunkMeasure();
    stopSteps(P);
    P._chunked = false;
    P._chunks = null;
    P._headingPages = null;
    P._provisional = null;
    P._chunksComplete = false;
    P._chunksReportedComplete = false;
    P._chunkGlobalColStart = 0;
    P._chunkPageStart = 0;
    P._chunkSheetStart = 0;
    P._chunkSheetEnd = 1;
    P._chunkTail = 0;
    P._chunkWordPages = 0;
    P._chunkHeldTotal = null;
    P._chunkCountReported = false;
    P._scrollAll = null;
    P._cvSized = false;
    P._scrollComposed?.clear();
    populateRange(P, 0, P.chapter.blocks.length, { rebuildItems: false });
  }
  function ensureChunkMeasureBox(P) {
    if (chunkMeasureBox?.isConnected) return chunkMeasureBox;
    const g = geo;
    const hostEl = scroller.parentElement;
    const pageCs = getComputedStyle(P.page);
    const box = document.createElement('div');
    box.className = hostEl ? hostEl.className : 'reading-host turning';
    box.setAttribute('aria-hidden', 'true');
    box.inert = true;
    box.style.cssText = 'position:fixed;left:-100000px;top:-100000px;visibility:hidden;pointer-events:none;contain:strict;z-index:-1;overflow:hidden;';
    box.style.width = g.W + 'px';
    box.style.height = g.H + 'px';
    const uVal = pageCs.getPropertyValue('--u');
    if (uVal) box.style.setProperty('--u', uVal);
    const rfVal = hostEl?.style?.getPropertyValue('--reader-face') || pageCs.getPropertyValue('--reader-face');
    if (rfVal) box.style.setProperty('--reader-face', rfVal);
    const pageEl = document.createElement('section');
    pageEl.className = P.page.className;
    pageEl.classList.remove('reading-now');
    pageEl.lang = P.own.lang || 'en';
    pageEl.dir = P.own.dir || 'ltr';
    for (const prop of ['--close', '--read', '--line', '--measure', '--margin-w', '--gutter', '--open-w', '--fold', '--page-h', '--book-top', '--book-x', '--overlay-m', '--verse', '--title-room', '--title-low', '--fit']) {
      const v = P.page.style.getPropertyValue(prop);
      if (v) pageEl.style.setProperty(prop, v);
    }
    const bodyEl = document.createElement('div');
    bodyEl.className = 'reading-body';
    bodyEl.style.paddingTop = g.top + 'px';
    const col = document.createElement('article');
    col.className = 'column';
    col.style.height = g.pageH + 'px';
    bodyEl.append(col);
    pageEl.append(bodyEl);
    box.append(pageEl);
    box._page = pageEl;
    box._col = col;
    document.body.append(box);
    chunkMeasureBox = box;
    return box;
  }
  function scheduleChunkMeasure(P) {
    if (dead || suspended || !type.turned || !P?._chunked || P._chunksComplete || active !== P) return;
    stopChunkMeasure();
    const gen = ++chunkMeasureGen, g = geo, chapter = P.chapter, blocks = chapter.blocks, N = blocks.length;
    const inf = info.get(chapter.id) || {};
    const marks = marksByBlock(chapter.marks);
    const titleNorm = normHead(P.title);
    const firstNonPic = blocks.find((b) => !b.picture);
    const skipFirstHead = blocks.length > 1 && !firstNonPic?.foundHeading && (firstNonPic?.duplicateTitle || (firstNonPic?.kind === 'h' && Boolean(titleNorm) && normHead(firstNonPic.text) === titleNorm)) && !(marks.get(firstNonPic.id)?.length) && !(firstNonPic.refs?.length);
    const finishChain = () => {
      stopChunkMeasure();
      P._chunksComplete = true;
      saveChunkCache(P);
      if (P._provisional) {
        if (leafBed.busy || hasSelection(P) || (performance.now() - lastTurnAt < TURN_QUIET)) {
          recomputeChunkTotals(P);
          o.onCount?.(P);
          return;
        }
        const cur = place();
        const targetBlock = cur?.block || P._provisional.targetBlock;
        const targetAt = cur?.at || 0;
        const targetCi = Math.max(0, chunkIndexForBlock(P, targetBlock));
        loadChunk(P, targetCi, { quiet: true, targetBlock, targetAt, automatic: true });
        o.onCount?.(P);
        if (P === active) tellNow();
        return;
      }
      const prevSheetStart = P._chunkSheetStart;
      recomputeChunkTotals(P);
      facing.counted(P);
      if (P._chunkSheetStart !== prevSheetStart && P === active) sheet += P._chunkSheetStart - prevSheetStart;
      o.onCount?.(P);
      if (P === active) tellNow();
    };
    const step = async () => {
      chunkTimer = 0;
      if (dead || suspended || gen !== chunkMeasureGen || !type.turned || active !== P || g !== geo || !P._chunked) { stopChunkMeasure(); return; }
      const sinceTurn = performance.now() - lastTurnAt;
      if (leafBed.busy || hasSelection(P) || sinceTurn < TURN_QUIET) {
        chunkTimer = setTimeout(step, Math.max(120, TURN_QUIET - sinceTurn + 20));
        return;
      }
      let ci = P._chunks.findIndex((c) => !c.exact);
      if (ci < 0) {
        const last = P._chunks.at(-1);
        if (!last || last.end >= N || !last.nextSpec) { finishChain(); return; }
        P._chunks.push({ ...last.nextSpec });
        ci = P._chunks.length - 1;
      }
      const chunk = P._chunks[ci];
      const box = ensureChunkMeasureBox(P), col = box._col, pageEl = box._page;
      pageEl.style.removeProperty('--sink');
      pageEl.classList.remove('close');
      const frag = document.createDocumentFragment();
      let headClone = null;
      if (chunk.start === 0) {
        const liveHead = P.col.querySelector(':scope > .text-head');
        if (liveHead) {
          headClone = liveHead.cloneNode(true);
          headClone.style.marginBottom = '';
          if (chapter.range || inf.range) headClone.style.display = 'none';
          else headClone.style.removeProperty('display');
          frag.append(headClone);
        }
      }
      const sliceBlocks = blocks.slice(chunk.start, chunk.end);
      const ways = differing(sliceBlocks.map(wordsOf), P.own);
      const els = [];
      const sliceMap = new Map();
      let leafNo = null;
      const newLeaf = (at, x) => { if (!x.page || x.page === leafNo) return []; leafNo = x.page; return [{ at, page: x.page, label: x.pageLabel || String(x.page) }]; };
      for (let j = 0; j < sliceBlocks.length; j++) {
        const i = chunk.start + j, b = sliceBlocks[j], bn = b.n ?? i + 1;
        if (chunk.start === 0 && b === firstNonPic && skipFirstHead) continue;
        const leaves = b.kind === 'pdf-page' || b.kind === 'table' || chapter.scan ? [] : [...newLeaf(0, b), ...(b.pageBreaks || []).flatMap((x) => newLeaf(x.offset, x))];
        const el = setBlock(b, { soften: softenOf(P, b, ways[j]), way: ways[j], lang: chapter.lang, marks: marks.get(b.id), asset: o.asset, keys: o.keys, cut: P.cut, n: bn, leaves });
        sliceMap.set(b.id, { el, b, n: bn, leaves, way: ways[j] });
        els.push(el);
      }
      markPlay(sliceBlocks.map((b, j) => [b, els[j]]).filter((x) => x[1]));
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
      if (chunk.start === 0 && facing.leadOn(P)) frag.prepend(h('div', { class: 'lead' }));
      col.replaceChildren(frag);
      const pendingImgs = [...col.querySelectorAll('img')].filter((im) => !im.complete || !im.naturalHeight);
      if (pendingImgs.length) {
        for (const im of pendingImgs) if (im.loading === 'lazy') im.loading = 'eager';
        await Promise.all(pendingImgs.map((im) => im.decode().catch(() => {})));
        if (dead || suspended || gen !== chunkMeasureGen || !type.turned || active !== P || g !== geo || !P._chunked) { stopChunkMeasure(); return; }
      }
      const M = {
        page: pageEl, col, own: P.own, blocks: sliceMap, kept: [], setting: null, end: null,
        lead: P.lead, _chunked: true, _domStart: chunk.start, _chunkGlobalColStart: chunk.globalColStart, _evenHead: '',
      };
      if (headClone) evenHead(M);
      if (type.edge !== 'ragged' && !rtl(P)) {
        const proseEls = els.filter((el) => el.matches('p.blk, .blk-quote') && !folded(el));
        if (proseEls.length) set(M, proseEls);
        M.setting = g.letters + g.measure;
      }
      large(M); filled(M); pictures(M); keepWhole(M); if (chunk.start === 0) level(M); pictures(M, true);
      const totalCols = measureTotalCols(col, rtl(P), g);
      const res = finalizeChunkCut(P, col, chunk, totalCols, g);
      if (res.needMoreBlocks && chunk.end < N) {
        chunk.end = Math.min(N, chunk.end + 50);
        chunkTimer = setTimeout(step, 4);
        return;
      }
      if (res.done) {
        finishChain();
        return;
      }
      if (res.nextSpec) {
        if (ci + 1 < P._chunks.length) P._chunks[ci + 1] = { ...res.nextSpec };
        else P._chunks.push({ ...res.nextSpec });
      }
      chunkTimer = setTimeout(step, 16);
    };
    chunkTimer = setTimeout(step, 80);
  }
  function makePage(chapter, soften, hint = null) {
    const own = ownOf(chapter), page = h('section', { class: 'page reading reader book even', 'data-text': chapter.id, ...own });
    const furniture = h('div', { class: 'furniture', 'aria-hidden': 'true' }), left = h('div', { class: 'margin left' }), right = h('div', { class: 'margin right' }), col = h('article', { class: 'column', tabindex: '-1' });
    const tethers = document.createElementNS(SVG, 'svg'); tethers.setAttribute('class', 'tethers'); tethers.setAttribute('aria-hidden', 'true');
    const body = h('div', { class: 'reading-body' }, tethers, left, col, right);
    page.append(furniture, body);
    const P = { page, furniture, body, col, left, right, tethers, id: chapter.id, chapter, own, soften, items: { left: [], right: [] }, notes: new Map(), blocks: new Map(), pages: 1 }; P.seen = (el) => seen(P, el);
    const inf = info.get(chapter.id) || {}, title = chapter.title || inf.title || '';
    if (chapter.titlePage) page.classList.add('title-leaf');
    const head = setOpening({ label: chapter.label ?? inf.label, title, lang: chapter.lang, way: differing([title], own)[0], drawn: !theirs(chapter.blocks), book: !chapter.titlePage && chapter.id === order[0] && bookOn(o.book, chapter, title), bookHref: o.bookHref, onBookOpen: o.onBookOpen, scanTitle: Boolean(o.scan && o.bookHref && chapter.id === order[0]) }); P.title = title; if (!title && !chapter.label && !inf.label) col.setAttribute('aria-label', 'Chapter');
    // Where the keyboard comes back to: a passage, a marked sentence, or the chapter's name. The whole chapter would do for the keys, but a screen reader is silent there.
    const QUIET_LAND = '[data-block]:not(.shut), mark[data-a]';
    const clearQuiet = (at) => {
      delete at.dataset.quietFocus;
      if (at._quietTimer) { clearTimeout(at._quietTimer); at._quietTimer = 0; }
      if (at._quietWake) { at.removeEventListener('focusout', at._quietWake); at.removeEventListener('keydown', at._quietWake); at._quietWake = null; }
      if (at._quietEsc) { at.removeEventListener('keydown', at._quietEsc); at._quietEsc = null; }
      if (at._quietBlur) { at.removeEventListener('focusout', at._quietBlur); at._quietBlur = null; }
    };
    const armDashFade = (at) => {
      if (!at.matches?.(QUIET_LAND)) return;
      if (at._quietTimer) clearTimeout(at._quietTimer);
      at._quietTimer = setTimeout(() => {
        at._quietTimer = 0;
        if (document.activeElement === at && !at.hasAttribute('data-quiet-focus')) setQuiet(at);
      }, 1400);
    };
    const setQuiet = (at) => {
      if (!at.matches?.(QUIET_LAND)) return;
      if (at._quietTimer) { clearTimeout(at._quietTimer); at._quietTimer = 0; }
      if (at._quietWake) { at.removeEventListener('focusout', at._quietWake); at.removeEventListener('keydown', at._quietWake); at._quietWake = null; }
      at.dataset.quietFocus = '';
      const wake = (e) => {
        if (e.type === 'focusout') { clearQuiet(at); return; }
        if (e.type === 'keydown' && /^(j|k|Tab|ArrowUp|ArrowDown)$/.test(e.key)) {
          delete at.dataset.quietFocus;
          at.removeEventListener('focusout', wake);
          at.removeEventListener('keydown', wake);
          at._quietWake = null;
          armDashFade(at);
        }
      };
      at._quietWake = wake;
      at.addEventListener('focusout', wake);
      at.addEventListener('keydown', wake);
    };
    P.quietFocus = (at = document.activeElement) => {
      if (at && P.col.contains(at) && at.matches?.(QUIET_LAND)) setQuiet(at);
    };
    P.land = (block, { quiet = false, on = null } = {}) => {
      const raw = (on && P.col.contains(on) ? on : null) || (block != null && P.blocks.get(block)?.el) || head.querySelector('.text-title');
      let el = raw?.textContent.trim() ? raw : null;
      if (type.turned && el && !seen(P, el)) {
        const titleEl = head.querySelector('.text-title');
        el = [...P.blocks.values()].find((x) => x.el.textContent.trim() && seen(P, x.el))?.el
          || (titleEl?.textContent.trim() && seen(P, titleEl) ? titleEl : null);
      }
      const at = el || col;
      clearQuiet(at);
      at.tabIndex = -1;
      if (at.matches?.(QUIET_LAND)) {
        const onBlur = () => {
          clearQuiet(at);
          if (at.getAttribute('tabindex') === '-1') at.removeAttribute('tabindex');
        };
        at._quietBlur = onBlur;
        at.addEventListener('focusout', onBlur, { once: true });
        const onEsc = (e) => { if (e.key === 'Escape' && !at.hasAttribute('data-quiet-focus')) setQuiet(at); };
        at._quietEsc = onEsc;
        at.addEventListener('keydown', onEsc);
        if (quiet) setQuiet(at);
        else armDashFade(at);
      } else if (quiet) {
        at.dataset.quietFocus = '';
        const wake = (e) => { if (e.type === 'keydown' && /^(Escape|Shift|Control|Alt|Meta|ArrowLeft|ArrowRight|PageUp|PageDown| )$/.test(e.key)) return; clearQuiet(at); };
        at._quietWake = wake;
        at.addEventListener('focusout', wake);
        at.addEventListener('keydown', wake);
      }
      at.focus({ preventScroll: true });
    };
    // Keep the anchor used by pagination, without an opening or drop capital.
    if (chapter.range || inf.range) {
      head.replaceChildren();
      head.style.display = 'none';
      col.setAttribute('aria-label', 'Book text');
    }
    col.append(head);
    P.cut = cutVerse(chapter.blocks);
    if (!hint?.measure) facing.begin(P); else P.lead = 0;
    if (type.turned && chapter.blocks.length >= CHUNK_THRESHOLD && !hint?.measure) {
      initChunks(P);
      mountChunkForHint(P, hint, { rebuildItems: true });
      above.observe(page);
      return P;
    }
    const marks = marksByBlock(chapter.marks);
    // Older imported PDFs kept the chapter title as block 0. Hide that duplicate without rewriting archive files,
    // unless a mark, note, or footnote is anchored to it.
    const titleNorm = normHead(title);
    const first = chapter.blocks.find((b) => !b.picture);   // a cover may stand before it
    const skipFirstHead = chapter.blocks.length > 1 && !first?.foundHeading && (first?.duplicateTitle || (first?.kind === 'h' && Boolean(titleNorm) && normHead(first.text) === titleNorm)) && !(marks.get(first.id)?.length) && !(first.refs?.length);
    let leaf = null; const newLeaf = (at, x) => { if (!x.page || x.page === leaf) return []; leaf = x.page; return [{ at, page: x.page, label: x.pageLabel || String(x.page) }]; };
    const els = [], ways = differing(chapter.blocks.map(wordsOf), own);   // which way each runs, and in what language, where the page does not say it
    for (let i = 0; i < chapter.blocks.length; i++) {
      const b = chapter.blocks[i], bn = b.n ?? i + 1;
      if (b === first && skipFirstHead) continue;
      const leaves = b.kind === 'pdf-page' || b.kind === 'table' || chapter.scan ? [] : [...newLeaf(0, b), ...(b.pageBreaks || []).flatMap((x) => newLeaf(x.offset, x))];
      const el = setBlock(b, { soften: softenOf(P, b, ways[i]), way: ways[i], lang: chapter.lang, marks: marks.get(b.id), asset: o.asset, keys: o.keys, cut: P.cut, n: bn, leaves }); P.blocks.set(b.id, { el, b, n: bn, leaves, way: ways[i] }); els.push(el);
    }
    markPlay([...P.blocks.values()].map((x) => [x.b, x.el])); if (!chapter.range && !chapter.titlePage) markOpening(els);
    P._bands = null; P._bandHeadCount = 0;
    if (!type.turned && els.length >= CHUNK_THRESHOLD) appendBanded(P, els);
    else col.append(...els);
    syncColophon(P);
    if (hint?.measure) { for (const f of chapter.footnotes || []) if (!col.querySelector(`.fnref[data-note="${CSS.escape(String(f.id))}"]`)) col.append(h('div', { class: 'under' }, setNote(f, { soften, lang: chapter.lang, page: own }))); return P; }
    fillNotes(P); syncEnd(P); above.observe(page); return P;
  }

  // Words are broken by the rules of their own language: the paragraph's, where the book names it.
  const softenOf = (P, b, way) => b.lang && keyOf(b.lang) !== keyOf(P.own.lang) ? hyphenatorHere(b.lang).soften : way?.lang ? plain : P.soften;

  function sameBlock(old, b, leaves) {
    if (!old || old.b.kind !== b.kind || old.b.type !== b.type || old.b.page !== b.page) return false;
    if (textOf(old.b) !== textOf(b)) return false;
    if (Boolean(old.b.ocr?.uncertain) !== Boolean(b.ocr?.uncertain)) return false;
    const os = old.b.ocr?.uncertainSpans || null, ns = b.ocr?.uncertainSpans || null;
    if ((os?.length || 0) !== (ns?.length || 0)) return false;
    if (os && ns && JSON.stringify(os) !== JSON.stringify(ns)) return false;
    if ((old.leaves?.length || 0) !== leaves.length) return false;
    for (let i = 0; i < leaves.length; i++) if (old.leaves[i].at !== leaves[i].at || old.leaves[i].page !== leaves[i].page) return false;
    return true;
  }

  // Updates an open chapter's blocks in place (e.g. while OCR streams new pages) without disturbing blocks already read
  // or jumping the reader's position.
  function visibleAnchor(P, { preferProse = false, preferPage = 0 } = {}) {
    if (!P?.blocks?.size) return null;
    const vis = [];
    if (type.turned) {
      const r = P.col.getBoundingClientRect();
      for (const x of P.blocks.values()) {
        const q = x.el.getBoundingClientRect();
        if (q.right > r.left + 1 && q.left < r.right && q.bottom > r.top && q.top < r.bottom) {
          vis.push({ block: x.b.id, page: Number(x.b?.page) || 1, el: x.el, kind: x.b?.kind || '', rect: q });
        }
      }
    } else {
      const sr = scroller.getBoundingClientRect();
      const top = sr.top + 4;
      for (const x of P.blocks.values()) {
        const q = x.el.getBoundingClientRect();
        if (q.bottom > top && q.top < sr.bottom - 4) {
          vis.push({ block: x.b.id, page: Number(x.b?.page) || 1, el: x.el, kind: x.b?.kind || '', rect: q });
        }
      }
    }
    if (!vis.length) return null;
    const firstProseIdx = vis.findIndex((v) => v.kind !== 'pdf-page');
    if (preferPage > 0 && P.chapter?.machineReading) {
      const prefIdx = vis.findIndex((v) => v.page === preferPage && v.kind !== 'pdf-page');
      if (prefIdx >= 0) {
        if (type.turned || firstProseIdx < 0 || firstProseIdx === prefIdx) return vis[prefIdx];
        const hasGapBetween = vis.slice(Math.min(firstProseIdx, prefIdx), Math.max(firstProseIdx, prefIdx) + 1).some((v) => v.kind === 'pdf-page');
        if (hasGapBetween) return vis[prefIdx];
      }
    }
    if (preferProse && firstProseIdx >= 0) return vis[firstProseIdx];
    return vis[0];
  }

  function updateChapter(P, nextChapter, { fromScan = false, scanPage: requestedScanPage = 0, anchorBlock = null } = {}) {
    if (!P || dead) return;
    const own = ownOf(nextChapter), mirrored = own.dir !== P.own.dir;   // a scan says which way its book runs only when its words are read
    if (mirrored && P === active) arrive();
    const apply = () => {
      stopSteps(P);
      lines.free([...P.blocks.values()].map((x) => x.el)); divide(P); P.setting = null;
      P.chapter = nextChapter; P.own = own; P.page.lang = own.lang; P.page.dir = own.dir;
      const marks = marksByBlock(nextChapter.marks);
      const titleNorm = normHead(P.title);
      const first = nextChapter.blocks.find((b) => !b.picture);   // a cover may stand before it
      const skipFirstHead = nextChapter.blocks.length > 1 && !first?.foundHeading && (first?.duplicateTitle || (first?.kind === 'h' && Boolean(titleNorm) && normHead(first.text) === titleNorm)) && !(marks.get(first.id)?.length) && !(first.refs?.length);
      let leaf = null; const newLeaf = (at, x) => { if (!x.page || x.page === leaf) return []; leaf = x.page; return [{ at, page: x.page, label: x.pageLabel || String(x.page) }]; };
      const wanted = [], ways = differing(nextChapter.blocks.map(wordsOf), P.own);
      const wantedIds = new Set();
      for (let i = 0; i < nextChapter.blocks.length; i++) {
        const b = nextChapter.blocks[i], bn = b.n ?? i + 1;
        if (b === first && skipFirstHead) continue;
        const leaves = b.kind === 'pdf-page' || b.kind === 'table' || nextChapter.scan ? [] : [...newLeaf(0, b), ...(b.pageBreaks || []).flatMap((x) => newLeaf(x.offset, x))];
        wanted.push({ b, bn, leaves, way: ways[i] });
        wantedIds.add(b.id);
      }
      for (const [id, old] of P.blocks) {
        if (!wantedIds.has(id)) {
          old.el.remove();
          P.blocks.delete(id);
        }
      }
      const head = P.col.querySelector(':scope > .text-head'); if (head) turnBlock(head, {}, differing([P.title], own)[0]);
      let anchor = head;
      const nextMap = new Map();
      const els = [];
      for (const { b, bn, leaves, way } of wanted) {
        const old = P.blocks.get(b.id);
        let el;
        if (old && sameBlock(old, b, leaves)) {
          el = old.el; turnBlock(el, b, way);   // later paragraphs can tell more of its language; what stands beside it stays
          old.b = b;
          if (old.n !== bn) {
            old.n = bn;
            const pn = el.querySelector(':scope > .pn');
            if (pn) pn.textContent = String(bn);
          }
        } else {
          el = setBlock(b, { soften: softenOf(P, b, way), way, lang: P.chapter.lang, marks: marks.get(b.id), asset: o.asset, keys: o.keys, cut: P.cut, n: bn, leaves });
          if (old) old.el.replaceWith(el);
        }
        if (anchor && el.previousElementSibling !== anchor) {
          // Leave any inline .under margin notes attached right after anchor untouched
          let afterNode = anchor;
          while (afterNode.nextElementSibling?.classList.contains('under')) afterNode = afterNode.nextElementSibling;
          if (afterNode.nextElementSibling !== el) afterNode.after(el);
        } else if (!anchor && P.col.firstElementChild !== el) {
          P.col.prepend(el);
        }
        anchor = el;
        nextMap.set(b.id, { el, b, n: bn, leaves, way });
        els.push(el);
      }
      P.blocks = nextMap;
      if (P._scrollLazy) { P._scrollAll = null; P._cvSized = false; P._scrollComposed?.clear(); initScrollLazy(P); }
      tie(P);
      markPlay([...P.blocks.values()].map((x) => [x.b, x.el])); if (!P.chapter.range && !P.chapter.titlePage && (fromScan || !P.col.querySelector('.first'))) markOpening(els);
      syncColophon(P); syncEnd(P); if (P.page.isConnected) compose(P);
      // Recompute chapter lengths so progress stays accurate
      const inf = info.get(P.id);
      if (inf) {
        const chars = nextChapter.blocks.reduce((n, b) => n + (b.kind === 'pdf-page' ? 0 : textOf(b).length), 0) || 1;
        inf.chars = chars;
        before.length = 0; total = 0;
        for (const c of o.chapters) { before.push(total); total += c.chars || 1; }
      }
      if (type.turned && P === active) { P.sheets = count(P); if (mirrored) { sheet = clamp(sheet, 0, P.sheets - 1); P.col.scrollLeft = to(P, sheet); } }   // the same sheet, on the other side
      settle(P);
    };
    const scanPageOf = (P) => {
      if (!P?.blocks?.size) return 1;
      if (type.turned) {
        const cur = place();
        const hit = cur?.block ? P.blocks.get(cur.block) : null;
        if (hit?.b?.page) return Number(hit.b.page) || 1;
        const r = P.col.getBoundingClientRect();
        for (const x of P.blocks.values()) {
          if (!x.b?.page) continue;
          const q = x.el.getBoundingClientRect();
          if (q.right > r.left + 1 && q.left < r.right && q.bottom > r.top) return Number(x.b.page) || 1;
        }
        return 1;
      }
      const top = scroller.getBoundingClientRect().top + 4;
      for (const x of P.blocks.values()) {
        if (!x.b?.page) continue;
        if (x.el.getBoundingClientRect().bottom > top) return Number(x.b.page) || 1;
      }
      return 1;
    };
    if (fromScan) {
      const keepPage = requestedScanPage > 0 ? requestedScanPage : (P === active ? scanPageOf(P) : 1);
      apply();
      if (P === active) {
        const targetEntry = keepPage > 1 ? [...P.blocks.values()].find((x) => Number(x.b?.page) === keepPage) : null;
        const target = targetEntry?.el || null;
        if (type.turned) {
          if (target) {
            const rect = target.getClientRects?.()[0] || target.getBoundingClientRect();
            sheet = clamp(sheetOf(P, rect), 0, Math.max(0, P.sheets - 1));
            P.col.scrollLeft = to(P, sheet);
            leafBed.invalidate();
            settle(P);
          }
        } else if (target) {
          const top = scroller.scrollTop + target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 24;
          scroller.scrollTop = Math.max(P.page.offsetTop, top);
          still = scroller.scrollTop;
          tall = scroller.scrollHeight;
          into = still - active.page.offsetTop;
        } else {
          scroller.scrollTop = P.page.offsetTop;
          still = scroller.scrollTop;
          tall = scroller.scrollHeight;
          into = still - active.page.offsetTop;
        }
        if (targetEntry) hold({ textId: P.id, block: targetEntry.b.id, at: 0, top: 0.05 });
        else if (held?.textId === P.id && held.block && !P.blocks.has(held.block)) held = null;
        know();
      }
    } else {
      stay(apply, { anchorBlock, anchorPage: requestedScanPage });
      if (mirrored && type.turned && P === active) know();   // a page caught in its slide has arrived
    }
  }
  function fillNotes(P) {
    const refs = new Map(); for (const a of P.col.querySelectorAll('.fnref')) if (!refs.has(a.dataset.note)) refs.set(a.dataset.note, a);   // found once: a long chapter has hundreds
    for (const f of P.chapter.footnotes || []) {
      const ref = refs.get(String(f.id)), el = setNote(f, { soften: P.soften, lang: P.chapter.lang, page: P.own });
      P.notes.set(f.id, el); if (!ref) { P.col.append(h('div', { class: 'under' }, el)); continue; }
      add(P, 'right', { el, anchor: ref, kind: 'book', id: f.id, order: 1 });
    }
    o.items?.(P);
  }
  function add(P, side, it) {
    P[side].append(it.el); P.items[side].push(it); if (type.turned && P === active) leafBed.invalidate(); return foldable(P, it);
  }
  function foldable(P, it) {
    if (it.summons && it.el.matches('.gloss:not([data-taken], [data-two])')) return it;
    const unfold = (e) => { if (!it.el.classList.contains('folded') || (e.key && (e.target !== it.el || !['Enter', ' '].includes(e.key)))) return; it.open = true; e.stopPropagation(); if (e.key) e.preventDefault(); settle(P); if (e.key) o.said?.(it.el.innerText); };
    it.el.addEventListener('click', unfold); it.el.addEventListener('keydown', unfold);
    return it;
  }
  function drop(P, el) { P.items.right.find(it => it.el === el)?.leaf?.close({ leaving: true }); for (const s of ['left', 'right']) P.items[s] = P.items[s].filter((i) => i.el !== el); P.recount ||= el.classList.contains('under'); el.remove(); if (type.turned && P === active) leafBed.invalidate(); }
  // The same thing says something else now: it stays where it stood.
  function swap(P, it, el) { const under = it.el.classList.contains('under'); P.recount ||= under; el.classList.toggle('under', under); it.el.replaceWith(el); it.el = el; if (type.turned && P === active) leafBed.invalidate(); foldable(P, it); }

  // What stood beside a block that was set again stands beside the new one. Items that find their own anchor via a getter are left alone.
  const canSetAnchor = (it) => { const d = Object.getOwnPropertyDescriptor(it, 'anchor'); return !d || ('writable' in d ? d.writable : Boolean(d.set)); };
  function tie(P) { for (const s of ['left', 'right']) for (const it of P.items[s]) if (canSetAnchor(it) && !(it.anchor?.startContainer || it.anchor)?.isConnected) it.anchor = it.kind === 'book' ? P.col.querySelector(`.fnref[data-note="${CSS.escape(it.id)}"]`) : it.find?.() || P.blocks.get(it.block)?.el || null; }

  function replaceBlock(P, id, marks = marksByBlock(P.chapter.marks)) {                   // after a mark is made or removed: only this block is set again
    const x = P.blocks.get(id); if (!x || x.skipped) return;
    stopSteps(P);
    const el = setBlock(x.b, { soften: softenOf(P, x.b, x.way), way: x.way, lang: P.chapter.lang, marks: marks.get(id), asset: o.asset, keys: o.keys, cut: P.cut, n: x.n, leaves: x.leaves });
    const is = ['first', 'drop', 'speech', 'stage', 'own-letter', 'on-colour'].filter((c) => x.el.classList.contains(c)); if (is.length) opening(el, ...is);
    const had = x.el === document.activeElement, wasQuiet = had && x.el.hasAttribute('data-quiet-focus'); x.el.replaceWith(el); const was = (P.kept || []).filter((k) => k.el === x.el);
    if (P._scrollLazy) {
      if (P._scrollComposed) { P._scrollComposed.delete(x.el); }
      if (P._scrollAll) { const si = P._scrollAll.indexOf(x.el); if (si >= 0) P._scrollAll[si] = el; }
      if (x.el.style.getPropertyValue('--cv-h')) el.style.setProperty('--cv-h', x.el.style.getPropertyValue('--cv-h'));
    }
    x.el = el; if (was.length) { P.kept = P.kept.filter((k) => !was.includes(k)); for (const off of new Set(was.map((k) => k.off))) whole(P, el, off); } if (had) P.land(id, { quiet: wasQuiet });
    if (P.setting && el.matches('p.blk, .blk-quote')) { set(P, [el]); el._late = false; P._scrollComposed?.add(el); }
    for (const s of ['left', 'right']) for (const it of P.items[s]) if (!canSetAnchor(it)) continue; else if (it.block === id) it.anchor = it.find?.() || el; else if (it.kind === 'book' && !it.anchor?.isConnected) it.anchor = P.col.querySelector(`.fnref[data-note="${CSS.escape(it.id)}"]`);
    if (type.turned && P === active) leafBed.invalidate();
  }

  // ---- placing ----
  function view(P) {
    if (!type.turned) return null;
    const r = P.col.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, spread: geo.spread, middle: r.left + geo.measure + geo.fold / 2 };
  }
  // Where a block stands on the open page: its box there and the left edge of that page. Null when it is on another.
  function seen(P, el) {
    if (!type.turned) {
      if (P._bands?.length) {
        const band = el.parentElement?.classList.contains('blk-band') ? el.parentElement : null;
        if (band) {
          const vh = geo?.H || window.innerHeight || 900;
          const br = band.getBoundingClientRect();
          if (br.bottom < -vh || br.top > vh * 2) return null;
        }
      }
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, width: r.width, pageLeft: P.col.getBoundingClientRect().left };
    }
    const v = view(P), r = [...el.getClientRects()].find((q) => q.height > 1 && q.left >= v.left - 9 && q.left < v.right - 9); if (!r) return null;
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, width: r.width, pageLeft: geo.spread && r.left > v.middle ? v.left + geo.measure + geo.fold : v.left };
  }
  // A chapter of verse is set in from the edge by half of what its lines leave free, and by less when a long one would run over.
  function placeVerse(P, g = geo) {
    if (P._hasVerse === false) { P.page.classList.remove('verse'); return; }
    const lines = [...P.col.querySelectorAll('.stanza .line')]; const verse = lines.length > 5 && lines.length > P.blocks.size * .8 && P.col.querySelectorAll('.stanza').length > P.blocks.size * .6;
    P.page.classList.toggle('verse', verse); if (!verse) return;
    const wide = lines.slice(0, 400).map((l) => l._text?.length || l.textContent.length).sort((a, b) => a - b); const typical = wide[Math.floor(wide.length * .9)] * g.measure / g.chars + 2.4 * g.read * .3;
    let set = Math.max(0, Math.round((g.measure - typical) / 2)); if (set && P.page.isConnected) {
      const long = [...lines].sort((a, b) => b.textContent.length - a.textContent.length).slice(0, 24), r = document.createRange(); P.col.classList.add('unbroken');
      const most = Math.max(0, ...long.map((l) => { r.selectNodeContents(l); return r.getBoundingClientRect().width + (parseFloat(getComputedStyle(l).getPropertyValue('--in')) || 0) * g.read; }).filter((w) => w <= g.measure)); P.col.classList.remove('unbroken'); set = Math.max(0, Math.min(set, Math.floor(g.measure - most) - 1));
    }
    P.page.style.setProperty('--verse', set + 'px');
  }
  // No room beside the text, or notes wanted under it: each thing stands after the paragraph it belongs to.
  const NARROW_SIGNS = '◆●■◇○□';
  function under(P) {
    let moved = P.recount; P.recount = false;
    for (const side of ['left', 'right']) {
      // Agent answers on the left stay in .margin.left as quiet edge signs on narrow pages too,
      // so they are never hidden 30 lines below a long paragraph.
      const below = side === 'right' && ((!geo.fullBook && geo.narrow) || o.notesUnder?.());
      for (const it of P.items[side]) {
        if (it.beside || it.leaf) continue;   // stands beside the text or not at all
        if (geo.fullBook && geo.narrow && it.kind === 'book') {
          if (it.el.classList.contains('under')) { it.el.classList.remove('under'); move(P[side], it.el); moved = true; }
          const gone = !it.open;
          if (it.el.hidden !== gone) it.el.hidden = gone;
          it._shown = !!it.open;
          if (it.open) { it.el.style.top = ''; fold(it, false); } else it._top = null;
          continue;
        }
        const at = it.anchor?.startContainer || it.anchor, blk = below && (at?.nodeType === 1 ? at : at?.parentElement)?.closest('[data-block], .text-head');
        if (blk) { const gone = shut(it); if (it.el.hidden !== gone) { it.el.hidden = gone; moved = true; } it._shown = false; it._top = null; if (it._fold) fold(it, false); let last = blk; while (last.nextElementSibling?.classList.contains('under') && last.nextElementSibling !== it.el) last = last.nextElementSibling; if (it.el.previousElementSibling !== last) { it.el.classList.add('under'); it.el.style.top = ''; move(last.parentNode, it.el, last.nextSibling); moved = true; } }
        else if (!below && it.el.classList.contains('under')) {
          const z = P[side].currentCSSZoom || 1;
          const prevY = P[side].isConnected ? Math.max(0, Math.round((it.el.getBoundingClientRect().top - P[side].getBoundingClientRect().top) / z)) : 0;
          it.el.classList.remove('under');
          if (prevY > 0) it.el.style.top = prevY + 'px';
          move(P[side], it.el);
          moved = true;
        }
      }
    }
    if (moved && type.turned && P === active) { P.sheets = count(P); sheet = clamp(sheet, 0, Math.max(0, P.sheets - 1)); P.col.scrollLeft = to(P, sheet); leafBed.invalidate(); }
  }
  function settle(P = active, { syncLeaf = true, turn = false } = {}) {
    if (!P || dead || !P.page.isConnected) return;
    under(P); P.page.classList.toggle('folded-left', !!o.foldLeft?.());
    P.progress = progress(P);
    if (!geo.narrow) {
      for (const it of P.items.right) if (it.el.classList.contains('under')) { delete it.el.dataset.no; const m = it.last?.(); if (m) delete m.dataset.no; }
      for (const it of P.items.left) if (it.el.classList.contains('under')) it.el.querySelector('.who-no')?.remove();
    }
    outside(P);
    if (!geo.narrow) {
      P._narrowOverlay = false;
      for (const side of ['left', 'right']) for (const it of P.items[side]) {
        it.el.querySelector(':scope > .edge-sign-btn')?.remove();
        it.el.classList.remove('is-sign-open');
        const gt = it.el.querySelector(':scope > .gloss-toggle');
        if (gt && gt._narrowLabel) { gt.removeAttribute('aria-label'); delete gt._narrowLabel; }
      }
      const scrolledPast = !type.turned && P.page.getBoundingClientRect().bottom <= scroller.getBoundingClientRect().top + 2;
      const wasH = scrolledPast ? P.page.offsetHeight : 0;
      const wasTop = scrolledPast ? scroller.scrollTop : 0;
      const kept = scrolledPast && !strayed();
      layoutMargins(P, { view: view(P) });
      if (scrolledPast) {
        const d = P.page.offsetHeight - wasH;
        if (d) {
          scroller.scrollTop = wasTop + d;
          still = kept ? scroller.scrollTop : still + d;
          tall = scroller.scrollHeight;
          if (active?.page?.isConnected) into = still - active.page.offsetTop;
        }
      }
    } else {
      for (const side of ['left', 'right']) for (const it of P.items[side]) {
        if (it.el.classList.contains('under')) continue;
        if (it.el.matches('.gloss:is([data-taken], [data-two]), .cf')) {
          if (!it.el.querySelector(':scope > .edge-sign-btn')) {
            const asked = it.el.querySelector('.mk-asked')?.textContent?.trim();
            const who = it.el.querySelector('.who')?.textContent?.trim();
            const label = it.el.matches('.cf')
              ? (it.el.getAttribute('aria-label') || 'Open returning note')
              : (asked || (who ? `Open ${who}` : 'Open agent note'));
            const btn = h('button', {
              type: 'button',
              class: 'edge-sign-btn',
              'aria-label': label,
              'aria-expanded': 'false',
              title: label,
              onclick: (e) => { e.stopPropagation(); o.openMarginCard?.(P, it, btn); },
            });
            it.el.prepend(btn);
          }
        } else if (it.el.matches('.gloss:not(.ex-sign)')) {
          const gt = it.el.querySelector(':scope > .gloss-toggle');
          if (gt && !gt.hasAttribute('aria-label')) {
            const label = gt.title || (it.el.querySelector('.who')?.textContent?.trim() ? `Open ${it.el.querySelector('.who').textContent.trim()}` : 'Open answer');
            gt.setAttribute('aria-label', label);
            gt._narrowLabel = true;
          }
        }
      }
      layoutMargins(P, { view: view(P), tethers: false, skipBook: true });
      if (geo.fullBook) {
        // On narrow full-book pages, keep closed saved notes out of the text overlay until their mark is clicked (preserving _shown/_top for themes).
        for (const it of P.items.right) {
          if (it.kind !== 'yours' || it.leaf || it.el.classList.contains('under')) continue;
          if ((!P._narrowOverlay || !it._shown) && !it.el.contains(document.activeElement)) it.open = false;
          if (!it.open && !it.el.contains(document.activeElement) && !it.el.querySelector('.note-conflict')) it.el.hidden = true;
        }
        P._narrowOverlay = true;
      } else {
        P._narrowOverlay = false;
        // On narrow scrolled pages, keep each saved note's sign beside its highlighted words so notes are never out of sight.
        let signIdx = 0;
        for (const it of P.items.right) {
          if (it.kind !== 'yours') continue;
          const m = it.last?.();
          const sign = NARROW_SIGNS[signIdx++ % NARROW_SIGNS.length];
          it.el.dataset.no = sign;
          if (m) m.dataset.no = sign;
        }
      }
      if (P.tethers.childNodes.length) P.tethers.replaceChildren();
    }
    if (P.furniture.childNodes.length) P.furniture.replaceChildren();
    o.furniture?.(P);
    // What a theme fixes to the window's edge is there for one chapter at a time: the one you read.
    for (const e of P.furniture.children) e.classList.toggle('at-edge', getComputedStyle(e).position === 'fixed');
    if (!type.turned || !turn || sheet === 0) o.opens?.(P);
    P.end?.placed();
    if (P === active) { facing.sync(); if (syncLeaf) leafBed.sync(); }
  }
  // A turned page is cut at its edges, and the numbers of its paragraphs stand beyond them: those are drawn once more, on what lies under the page.
  function outside(P) {
    P.beyond?.replaceChildren(); if (!type.turned || !type.numbers || (P !== active && !facing.shows(P))) return;
    const c = P.col.getBoundingClientRect(), b = P.body.getBoundingClientRect(), here = [];
    for (const { el } of P.blocks.values()) {
      const no = el.firstElementChild, on = no?.matches('.pn') && el.getClientRects()[0]; if (!on || on.left < c.left - 9 || on.left >= c.right - 9) continue;
      const r = no.getBoundingClientRect(); if (r.width && (r.left < c.left || r.right > c.right)) here.push([no, r]);
    }
    if (!here.length) return; if (!P.beyond) P.body.append(P.beyond = h('div', { class: 'beyond', 'aria-hidden': 'true' }));
    P.beyond.append(...here.map(([no, r]) => { const x = no.cloneNode(true); x.style.cssText = `left:${r.left - b.left}px;right:auto;top:${r.top - b.top}px`; return x; }));
  }
  const stride = () => geo.spread ? 2 * (geo.measure + geo.fold) : geo.measure + geo.fold;
  // Pages of a text written from right to left lie the other way, and the browser counts them below nothing.
  // page.css sets .book[dir=rtl] .column { direction: rtl } from P.own.dir, so no getComputedStyle recalc is needed.
  const rtl = (P) => P.own?.dir === 'rtl' || P.page?.dir === 'rtl';
  const localSheetOf = (P, n) => (P?._chunked ? Math.max(0, n - (P._chunkSheetStart || 0)) : n);
  const to = (P, n) => {
    if (P?._chunked) {
      const globalCol = geo.spread ? n * 2 : n;
      const localCol = Math.max(0, globalCol - (P._chunkGlobalColStart || 0));
      return (rtl(P) ? -1 : 1) * localCol * (geo.measure + geo.fold);
    }
    return (rtl(P) ? -1 : 1) * n * stride();
  };
  // No word is divided over the turn of a page, as in a well-printed book: the places where that word could be broken are taken out, and it goes over whole.
  // They are put back before anything is set again. A long piece stays where it is, or its line would gape; and so does a word of two facing pages.
  // A paragraph set as a whole is chosen anew instead, with a divided word at the end of a page costing more: all its lines make room for it.
  const PIECE = 9, TURN = 200, FACING = 40;
  function divide(P) { for (const { el, to } of P.kept || []) { el._turns = null; const r = to === undefined ? null : rangeOf(el, to, to + 1); if (r?.startContainer.nodeType === 3) r.startContainer.insertData(r.startOffset, SHY); } P.kept = []; }   // by its letter: words of it may have been marked since
  function whole(P, el, off) { if (Array.isArray(off)) { el._turns = off; P.kept.push({ el, off }); return; } const { startContainer: node, startOffset: at } = rangeOf(el, off, off + 1), word = /^\S+/.exec(node.data.slice(at))?.[0] || ''; for (let i = word.length - 1; i >= 0; i--) if (word[i] === SHY) { P.kept.push({ el, off, to: offsetAt(el, node, at + i) }); node.deleteData(at + i, 1); } }
  function keepWhole(P, g = geo, recompose = null, setFn = null) {
    if (P.kept?.length) (recompose ? recompose(P) : compose(P)); if (rtl(P)) return;
    const colOff = P._chunked ? (P._chunkGlobalColStart || 0) : 0;
    const all = [...P.blocks.values()].map((x) => x.el); let start = 0;   // what stands before the first change stays as it is
    for (let pass = 0; pass < 16; pass++) {
      const from = P.col.getBoundingClientRect().left - P.col.scrollLeft, leafOf = (r) => colOff + Math.floor((r.left - from + g.fold / 2) / (g.measure + g.fold)), turns = (a, b) => !g.spread || a >> 1 !== b >> 1, found = [];
      for (let i = start; i < all.length; i++) {
        const el = all[i], boxes = el._text && el.dataset.shy !== 'own' ? [...el.getClientRects()] : [], parts = boxes.map(leafOf), led = P.setting && el._held; if (parts.length < 2) continue;
        const high = led && parseFloat(getComputedStyle(el).lineHeight); let n = 0; const lies = (b) => Math.round(b.height / high), ends = led ? parts.slice(1).map((p, i) => [(n = i + 2 < parts.length ? n + lies(boxes[i]) : el._lines - lies(boxes[i + 1])) - 1, turns(parts[i], p) ? TURN : FACING]) : null;   // counted from the end: a page may be left a line short for the last two
        for (let i = 1; i < parts.length; i++) if (parts[i] > parts[i - 1] && (led || turns(parts[i - 1], parts[i]))) {
          let a = 0, b = el._text.length - 1; while (a < b) { const m = (a + b) >> 1, r = rangeOf(el, m, m + 1); if (leafOf(headOf(r)) >= parts[i]) b = m; else a = m + 1; }   // the first letter after the turn
          const r = rangeOf(el, a, a + 1), n = r.startContainer, at = r.startOffset; if (n.nodeType !== 3 || n.data[at - 1] !== SHY) continue;
          if (led && String(ends) !== String(el._turns)) { found.push([el, ends]); break; } if (!turns(parts[i - 1], parts[i])) continue;   // where no choice of lines keeps it whole, its places are taken out here too
          const start = n.data.slice(0, at).search(/\S+$/); if (n.data.slice(start, at).replaceAll(SHY, '').length <= PIECE) found.push([el, offsetAt(el, n, start)]);
        }
      }
      if (!found.length) return;
      start = all.indexOf(found[0][0]); const els = [...new Set(found.map(([el]) => el))]; lines.free(els); for (const [el, off] of found) whole(P, el, off); if (P.setting) (setFn ? setFn(P, els) : set(P, els));
    }
  }
  // The first page of a chapter ends on the same line as the page that faces it: what is left under it goes over the title, and what
  // is too much is taken from there. A title may have any height, so it is seldom a whole line.
  function level(P, g = geo) {
    P.page.style.removeProperty('--sink'); if (!g.spread || rtl(P) || P.lead || (P._chunked && P._domStart > 0)) return;
    const from = P.col.getBoundingClientRect().left - P.col.scrollLeft + g.measure + g.fold / 2, r = document.createRange(), ends = [0, 0], over = from + g.measure + g.fold;
    const measure = () => { ends.fill(0); for (const el of P.col.children) { const l = el.getBoundingClientRect().left; if (l > over || el === P.end) break; r.selectNodeContents(el); for (const x of r.getClientRects()) if (x.width && x.left < over) { const i = x.left < from ? 0 : 1; ends[i] = Math.max(ends[i], x.bottom); } } return ends[0] ? (ends[1] - ends[0]) / g.line : 0; };
    const beforeCols = P.col.scrollWidth;
    const free = measure(); if (Math.abs(free) < .04 || free > 3.5 || free < -1.4) return; P.page.style.setProperty('--sink', free - .01); if (Math.abs(measure()) > .1 || Math.abs(P.col.scrollWidth - beforeCols) > 2) P.page.style.removeProperty('--sink');   // not if anything went over the page for it
  }
  // A page with nothing on it but names, because the first words just do not fit under them: they stand closer. Where that does not bring the words
  // either, it stays as it was. And a stanza that would leave two fifths of a page empty begins on it, a list of persons already for less.
  function filled(P, g = geo, recompose = null) {
    const comp = () => (recompose ? recompose(P) : compose(P));
    const eh = () => evenHead(P, g, true);
    const c = P.page.classList, leafOf = (r) => Math.round((r.left - P.col.getBoundingClientRect().left + P.col.scrollLeft) / (g.measure + g.fold)); if (c.contains('close')) { c.remove('close'); comp(); eh(); }
    for (const el of P.col.querySelectorAll('.stanza.goes')) if (!el.dataset.carryLong) el.classList.remove('long', 'goes');
    const first = (!P._chunked || P._domStart === 0) ? P.col.querySelector(':scope > .text-head ~ .blk:not(.blk-h, .plate)') : null;
    const stanzas = [...P.col.querySelectorAll(':scope > .stanza:not(.long)')].filter((el) => el.childElementCount >= 6);
    if (!first && !stanzas.length) return;
    if (!P.page.isConnected || !P.col.getClientRects().length) return;   // not in sight: it is counted again when it is
    if (!g.spread && first?._text && first.getClientRects().length && leafOf(first.getClientRects()[0]) === 1) { c.add('close'); comp(); eh(); if (leafOf(first.getClientRects()[0]) && !first.matches('.stanza')) { c.remove('close'); comp(); eh(); } }
    for (const el of stanzas) {
      const up = [...(el.previousElementSibling?.getClientRects() || [])].at(-1), at = el.getClientRects()[0]; if (!up || !at || leafOf(at) === leafOf(up)) continue;
      if (P.col.getBoundingClientRect().top + g.pageH - up.bottom > g.pageH * (c.contains('verse') ? .4 : .22)) el.classList.add('long', 'goes');
    }
  }
  // The browser may keep pages as they were laid for another size, with a first paragraph that went over whole: another height for a moment, and all are laid anew.
  function anew(P) {
    const prev = P._laidH;
    const dirty = Boolean(P._needAfresh);
    P._laidH = geo.pageH;
    P._needAfresh = false;
    if (!dirty && (!prev || prev === geo.pageH)) return;
    const y = P.col.style, x = P.col.scrollLeft;
    y.display = 'none';
    void P.col.offsetHeight;
    y.display = '';
    P.col.scrollLeft = x;
  }
  // A picture that just does not fit under the words before it would leave them alone on their page, and go over to the next. It is drawn
  // smaller where it keeps more than half its size by that. And it takes whole lines, so that those beside and under it stay level.
  // Every one of them moves all that come after. So where they will stand is reckoned for all at once, in lines, and then seen: a chapter
  // with three hundred is laid as often as one with three.
  const HALF = .55, ROUNDS = 5, platesOf = (P) => [...P.col.querySelectorAll(':scope > .plate.sized:not(.leaf-plate)')];
  const large = (P) => { for (const el of platesOf(P)) { el.style.removeProperty('--pic-h'); el.style.paddingBlock = ''; delete el._full; } };
  function pictures(P, again = false, g = geo) {
    const all = platesOf(P); if (!all.length) return; const L = g.pageH / g.line, even = (h) => { const r = h % g.line; return r > .5 ? g.line - r : 0; };
    if (!again) { large(P); for (const [el, high, own] of all.map((el) => [el, el.querySelector('img').getBoundingClientRect().height, el.getBoundingClientRect().height])) el._full = { high, more: own - high, to: null }; }
    const draw = (el) => { const { high, more, to } = el._full, pad = even((to ?? high) + more); if (to == null) el.style.removeProperty('--pic-h'); else el.style.setProperty('--pic-h', to + 'px'); el.style.paddingBlock = pad ? pad / 2 - .01 + 'px' : ''; };
    const lines = ({ high, more, to }) => Math.round(((to ?? high) + more + even((to ?? high) + more)) / g.line);
    /** Where each stands, and where what is above it ends: so many lines from the first page's top. */
    const look = () => { const c = P.col.getBoundingClientRect(), x0 = Math.abs(P.col.scrollLeft), at = (r, y) => Math.round((rtl(P) ? c.right - r.right : r.left - c.left) / (g.measure + g.fold) + x0 / (g.measure + g.fold) - .2) * L + (y - c.top) / g.line;
      return all.map((el) => { const up = [...(el.previousElementSibling?.getClientRects() || [])].at(-1), r = el.getBoundingClientRect(); return { above: up ? at(up, up.bottom) : 0, top: at(r, r.top), foot: at(r, r.bottom) }; }); };
    /** What becomes of one under so many lines of room: its size, or null where it is as large as it can be; false when it goes over. */
    const fit = (f, room) => { if (lines({ ...f, to: null }) <= room) return null; const to = Math.floor(room) * g.line - f.more - .5; return to >= f.high * HALF && to >= g.line * 5 ? to : false; };
    const roomAt = (above) => L - (((above - .05) % L + L) % L + .05) - 1;
    if (!again) all.forEach(draw);
    for (let round = 0; round < ROUNDS; round++) {
      const now = look(), i = now.findIndex((x, i) => { const f = all[i]._full, want = fit(f, roomAt(x.above) + .1), over = Math.floor(x.top / L + .01) > Math.floor((x.above - .05) / L); return want === false ? f.to != null : over || Math.abs((want ?? f.high) - (f.to ?? f.high)) > 1; }); if (i < 0) return;
      let foot = null; for (let n = i; n < all.length; n++) {   // those before it stand where they should
        const f = all[n]._full, above = foot == null ? now[n].above : foot + now[n].above - now[n - 1].foot, to = fit(f, roomAt(above) + .1); f.to = to || null;
        foot = (to === false ? Math.ceil((above - .05) / L) * L : above + 1) + lines(f); draw(all[n]);
      }
    }
    const now = look(); all.forEach((el, i) => { if (el._full.to != null && now[i].top % L < .1) { el._full.to = null; draw(el); } });   // smaller for nothing
  }
  function count(P) {
    facing.lay(P);
    P.col.querySelector(':scope > .blank')?.remove(); P.page.style.removeProperty('--sink'); P.end?.classList.remove('alone'); anew(P); large(P); filled(P); pictures(P); keepWhole(P); level(P); pictures(P, true);
    if (P.end && P.end.parentNode === P.col) { const up = [...(P.end.previousElementSibling?.getClientRects() || [])].at(-1); P.end.classList.toggle('alone', !!up && Math.abs(up.left - P.end.getBoundingClientRect().left) >= geo.measure); }
    const one = geo.measure + geo.fold;
    let n = measureTotalCols(P.col, rtl(P), geo);
    const endAttached = P.end && P.end.parentNode === P.col;
    const last = endAttached && [...(P.end.previousElementSibling?.getClientRects() || [])].at(-1);
    let localWordPages = n;
    if (last) {
      const cRect = P.col.getBoundingClientRect();
      const from = rtl(P) ? cRect.right - last.right - P.col.scrollLeft : last.left - cRect.left + P.col.scrollLeft;
      localWordPages = clamp(Math.floor((from + 2) / one) + 1, 1, n);
    }
    if (P._chunked) {
      if (P._provisional) {
        const pv = P._provisional;
        const isLast = pv.end >= P.chapter.blocks.length;
        const globalWordEnd = pv.globalColStart + localWordPages;
        if (isLast && geo.spread && (pv.globalColStart + n) % 2 === 1) P.col.append(h('div', { class: 'blank' }));
        const totalSheetsWithEnd = geo.spread ? Math.ceil((pv.globalColStart + n) / 2) : (pv.globalColStart + n);
        const wordSheetsEnd = geo.spread ? Math.ceil(globalWordEnd / 2) : globalWordEnd;
        P._chunkTail = isLast && endAttached ? Math.max(0, totalSheetsWithEnd - wordSheetsEnd) : 0;
        pv.totalCols = localWordPages;
        pv.showEnd = isLast ? localWordPages : Math.max(pv.showStart + (geo.spread ? 2 : 1), localWordPages - 2);
        P._chunkLocalCols = localWordPages;
        P._chunkWordPages = localWordPages;
        recomputeChunkTotals(P);
        facing.counted(P);
        if (!P._chunkCountReported) { P._chunkCountReported = true; o.onCount?.(P); }
        return P.sheets;
      }
      const loC = P._chunks[P._chunkLo ?? P._chunkIdx];
      const hiC = P._chunks[P._chunkHi ?? P._chunkIdx];
      const chunk = hiC;
      const isLastChunk = chunk.end >= P.chapter.blocks.length;
      if (!P._chunkHeadOnly && P._chunkLo === P._chunkHi && !chunk.exact) {
        const res = finalizeChunkCut(P, P.col, chunk, localWordPages, geo);
        if (res.needMoreBlocks && chunk.end < P.chapter.blocks.length) {
          chunk.end = Math.min(P.chapter.blocks.length, chunk.end + 50);
          appendMoreBlocksToLive(P, chunk.end);
          return count(P);
        }
        if (res.nextSpec && P._chunkIdx + 1 >= P._chunks.length) P._chunks.push({ ...res.nextSpec });
      } else if (P._chunkHeadOnly && P._chunkLo === P._chunkHi && !chunk.exact) {
        let tempEnd = isLastChunk ? localWordPages : Math.max(chunk.showStart + (geo.spread ? 2 : 1), localWordPages - 2);
        if (geo.spread && !isLastChunk) {
          let gEnd = chunk.globalColStart + tempEnd;
          gEnd -= gEnd % 2;
          tempEnd = Math.max(chunk.showStart + 2, gEnd - chunk.globalColStart);
        }
        chunk.showEnd = tempEnd;
      }
      const baseCol = loC.globalColStart;
      const globalWordEnd = baseCol + localWordPages;
      if (isLastChunk && geo.spread && (baseCol + n) % 2 === 1) P.col.append(h('div', { class: 'blank' }));
      const totalSheetsWithEnd = geo.spread ? Math.ceil((baseCol + n) / 2) : (baseCol + n);
      const wordSheetsEnd = geo.spread ? Math.ceil(globalWordEnd / 2) : globalWordEnd;
      P._chunkTail = isLastChunk && endAttached ? Math.max(0, totalSheetsWithEnd - wordSheetsEnd) : 0;
      P._chunkLocalCols = localWordPages;
      P._chunkWordPages = localWordPages;
      const prevSheetStart = P._chunkSheetStart;
      recomputeChunkTotals(P);
      facing.counted(P);
      if (P._chunkSheetStart !== prevSheetStart && P === active) sheet += P._chunkSheetStart - prevSheetStart;
      if (!P._chunkCountReported || P._chunksComplete) {
        P._chunkCountReported = true;
        o.onCount?.(P);
      }
      return P.sheets;
    }
    if (geo.spread && n % 2) P.col.append(h('div', { class: 'blank' }));
    const localSheets = geo.spread ? Math.ceil(n / 2) : n;
    P.sheets = localSheets;
    const localTail = last ? localSheets - 1 - sheetOf(P, last) : 0;
    const lead = facing.leadOn(P);
    P.pages = n - lead; P.tail = localTail; P.wordPages = localWordPages - lead;
    facing.counted(P);
    o.onCount?.(P);
    return localSheets;
  }
  const words = (P) => P.sheets - (P.tail || 0), high = (P) => P.page.offsetHeight - (P.end?.isConnected ? P.end.offsetHeight + geo.line * 3 : 0);   // what the chapter itself takes, in sheets or in pixels
  const progress = (P) => {
    if (type.turned) return words(P) > 1 ? Math.min(1, sheet / (words(P) - 1)) : sheet ? 1 : 0;
    const viewH = scroller.clientHeight || geo.H;
    const span = high(P) - viewH;
    if (span <= 1) {
      if (scroller.scrollTop > P.page.offsetTop + 1) return 1;
      return P.id === order.at(-1) && scroller.scrollTop + viewH >= P.page.offsetTop + P.page.offsetHeight - 2 ? 1 : 0;
    }
    if (P === active && scroller.scrollTop + viewH >= scroller.scrollHeight - 2) return 1;
    return clamp((scroller.scrollTop - P.page.offsetTop) / span, 0, 1);
  };
  // Which page of the chapter, and of how many. While the text scrolls, a page is as far as Page Down goes.
  const pageStep = () => Math.max(geo.line, geo.H - geo.line * 3);
  function leaf() {
    if (type.turned) { const n = active.sheets ? words(active) : 1; return { sheet: Math.min(sheet + 1, n), sheets: n }; }
    const far = Math.max(0, high(active) - geo.H) / pageStep(); return { sheet: 1 + Math.round(progress(active) * far), sheets: 1 + Math.round(far) };
  }

  async function open(id, hint = null) {
    if (pages.has(id)) return pages.get(id);
    const move = moving;
    const job = (async () => { const c = await o.load(id); const [hy] = await Promise.all([...[c.lang, ...(c.blocks || []).map((b) => b.lang).filter(Boolean)].map(hyphenatorFor), compositor()]); return prepare(makePage(c, hy.soften, hint), move); })();
    pages.set(id, job); try { const P = await job; pages.set(id, P); return P; } catch (e) { pages.delete(id); throw e; }   // asked for again the next time
  }
  const near = (id, d) => order[order.indexOf(id) + d];

  // Scrolled: the chapter before and after stand ready, and the page under the reading line is the active one.
  let retry = 0, besideFor = null, besideUrgent = false;
  const surround = (urgent = false) => {
    if (urgent) besideUrgent = true;
    if (!active || type.turned || besideFor === active.id) return;
    const id = active.id;
    besideFor = id;
    beside().catch(() => { clearTimeout(retry); if (!dead) retry = setTimeout(surround, 2500); }).finally(() => { if (besideFor === id) { besideFor = null; besideUrgent = false; } });
  };   // a neighbour that cannot be brought is tried again
  async function waitIdleForBeside(id) {
    while (!dead && !suspended && !type.turned && active?.id === id && !besideUrgent && userBusy()) {
      await new Promise((r) => setTimeout(r, 120));
    }
  }
  function pruneFar(id) {
    for (const [pid, P] of pages) if (P.page && Math.abs(order.indexOf(pid) - order.indexOf(id)) > 2) { const below = pages.get(near(pid, 1)); steady(() => P.page.remove()); pages.delete(pid); if (below?.page) settle(below); }
  }
  async function beside() {
    if (type.turned || !active) return;
    const id = active.id, next = near(id, 1), prev = near(id, -1);
    pruneFar(id);
    if (next) {
      await waitIdleForBeside(id);
      if (dead || suspended || type.turned || active?.id !== id) return;
      const P = await open(next); if (dead || suspended || type.turned || active?.id !== id) return;
      await waitIdleForBeside(id);
      if (dead || suspended || type.turned || active?.id !== id) return;
      if (!P.page.isConnected) {
        dress(P, { deferCompose: true });
        active.page.after(P.page);
        tall = scroller.scrollHeight;
        const deferred = compose(P, { defer: true });
        evenHead(P);
        settle(P);
        if (held && short > 1) shift(short); short = 0;
        if (deferred) { await yieldSlice(); await composeBeside(P, id, false); }
      }
    }
    if (prev) {
      if (dead || suspended || type.turned || active?.id !== id) return;
      await yieldSlice();
      await waitIdleForBeside(id);
      if (dead || suspended || type.turned || active?.id !== id) return;
      const P = await open(prev); if (dead || suspended || type.turned || active?.id !== id) return;
      await waitIdleForBeside(id);
      if (dead || suspended || type.turned || active?.id !== id) return;
      if (!P.page.isConnected) {
        dress(P, { deferCompose: true });
        let deferred = false;
        steady(() => { active.page.before(P.page); deferred = compose(P, { defer: true }); evenHead(P); settle(P); });
        await yieldSlice();
        if (dead || suspended || type.turned || active?.id !== id) return;
        stay(() => settle(active));
        if (deferred) { await yieldSlice(); await composeBeside(P, id, true); }
      }
    }
    if (dead || suspended || type.turned || active?.id !== id) return;
    lastBesideAt = performance.now();
    pruneFar(id);
  }
  // Pages added or taken away above do not move the reader: the words are measured, for an opening is shorter when a chapter
  // stands above it. The notes of the page below are then laid out again.
  function steady(change) {
    if (!type.turned && active?._scrollLazy) { keepAnchor(active, change); return; }
    const kept = !strayed(), a = active.col.querySelector('.blk, .stanza') || active.col, y = () => a.getBoundingClientRect().top + scroller.scrollTop, was = y(), top = scroller.scrollTop; change(); const d = y() - was; if (d || scroller.scrollTop !== top) { setScrollTop(top + d); still = kept ? scroller.scrollTop : still + d; } tall = scroller.scrollHeight; into = still - active.page.offsetTop;
  }   // set in one step, or the browser clamps it on the way
  // Marks that come or go by themselves do not move the reader either: the words at the top stay there, in the lines or on the sheet.
  function stay(change, { anchorBlock = null, anchorPage = 0 } = {}) {
    const P = active;
    if (!P) { change(); return; }
    const p = place();
    let anchorId = null, anchorAt = 0, oldPage = 0;
    if (anchorBlock && P.blocks.has(anchorBlock)) {
      anchorId = anchorBlock;
      oldPage = Number(P.blocks.get(anchorBlock)?.b?.page) || anchorPage || 0;
    } else if (anchorPage > 0) {
      const hit = [...P.blocks.values()].find((x) => Number(x.b?.page) === anchorPage);
      if (hit) { anchorId = hit.b.id; oldPage = anchorPage; }
    }
    if (!anchorId && p?.block && P.blocks.has(p.block) && P.blocks.get(p.block)?.b?.kind !== 'pdf-page') {
      anchorId = p.block;
      anchorAt = p.at || 0;
      oldPage = Number(P.blocks.get(anchorId)?.b?.page) || 0;
    }
    if (!anchorId && P.chapter?.machineReading) {
      const vis = visibleAnchor(P, { preferProse: true });
      if (vis) { anchorId = vis.block; oldPage = vis.page; }
    }
    if (!anchorId) {
      if (!p) { change(); return; }
      anchorId = p.block;
      anchorAt = p.at || 0;
      oldPage = anchorId ? Number(P.blocks.get(anchorId)?.b?.page) || 0 : 0;
    }
    const words = () => {
      const direct = anchorId ? P.blocks.get(anchorId)?.el : null;
      const el = direct || (oldPage ? [...P.blocks.values()].find((x) => Number(x.b?.page) === oldPage)?.el : null);
      return el && (direct && el._text && anchorAt > 0 && rangeOf(el, anchorAt, anchorAt + 1) || el);
    };
    const box = () => {
      const x = words();
      if (!x) return null;
      if (x.startContainer) return headOf(x);
      const rects = [...(x.getClientRects?.() || [])];
      return rects.find((r) => r.width > 1 && r.height > 1) || rects[0] || x.getBoundingClientRect();
    };
    const y = () => { const b = box(); return b ? b.top + scroller.scrollTop : null; };
    if (type.turned) {
      change();
      const directEntry = anchorId ? P.blocks.get(anchorId) : null;
      const resolvedEntry = directEntry || (oldPage ? [...P.blocks.values()].find((x) => Number(x.b?.page) === oldPage) : null);
      const afterBox = box();
      if (!afterBox) return false;
      const nextSheet = clamp(sheetOf(P, afterBox), P._chunked ? P._chunkSheetStart : 0, P._chunked ? P._chunkSheetStart + P._chunkSheets - 1 : Math.max(0, P.sheets - 1));
      const moved = nextSheet !== sheet;
      sheet = nextSheet;
      P.col.scrollLeft = to(P, sheet);
      if (resolvedEntry && (anchorBlock || anchorPage > 0 || (held?.textId === P.id && (!held.block || !P.blocks.has(held.block))))) {
        hold({ textId: P.id, block: resolvedEntry.b.id, at: directEntry ? anchorAt : 0, top: .02 });
      } else if (held?.textId === P.id && held.block && !P.blocks.has(held.block)) {
        held = null;
      }
      leafBed.invalidate();
      settle(P);
      know();
      return moved;
    }
    const was = y(), top = scroller.scrollTop; change(); const after = y();
    const d = was !== null && after !== null ? after - was : 0;
    if (carrying) { if (d || scroller.scrollTop !== top) { still += d; scroller.scrollTop = still; tall = scroller.scrollHeight; into = still - active.page.offsetTop; } return; }
    if (d || scroller.scrollTop !== top) scroller.scrollTop = Math.max(P.page.offsetTop, top + d);
    still = scroller.scrollTop; tall = scroller.scrollHeight; into = still - active.page.offsetTop;
    if (held?.textId === P.id && (!held.block || !P.blocks.has(held.block))) {
      const directEntry = anchorId ? P.blocks.get(anchorId) : null;
      const resolvedEntry = directEntry || (oldPage ? [...P.blocks.values()].find((x) => Number(x.b?.page) === oldPage) : null);
      if (resolvedEntry) hold({ textId: P.id, block: resolvedEntry.b.id, at: directEntry ? anchorAt : 0, top: .02 });
      else held = null;
    }
  }
  // Near the end of a chapter the page cannot go all the way until the next one stands below it: what is missing is made up then.
  let short = 0;
  function shift(d) { const kept = !strayed(), was = still; scroller.scrollTop += d; still = kept ? scroller.scrollTop : still + d; into += still - was; tell(); }
  // What stands above changes its height by itself too: a face arrives, a picture comes. The page has moved then and the
  // reader has not, so it is put back before anyone sees it, and never taken for scrolling.
  function pin() {
    if (type.turned || !active?.page.isConnected) return;
    if (active._scrollLazy) {
      if (landing && landing.textId === active.id && performance.now() < landing.until) {
        if (!strayed() || scroller.scrollHeight !== tall) { restoreAnchor(active, { ...landing, locked: true }); return; }
      }
      if (strayed()) return;
      if (known?.textId === active.id && known.block && stood != null) {
        restoreAnchor(active, { block: known.block, at: known.at, wantY: stood, locked: true });
        return;
      }
    }
    if (strayed()) return;
    const d = active.page.offsetTop + into - scroller.scrollTop;
    if (Math.abs(d) > 2) { setScrollTop(scroller.scrollTop + d); still = scroller.scrollTop; tall = scroller.scrollHeight; }
  }
  const above = new ResizeObserver(() => { if (!dead && !suspended && !resized()) pin(); });
  async function composeChunkTail(P, activeId) {
    const turnBusy = () => leafBed.busy || hasSelection(P) || (performance.now() - lastTurnAt < TURN_QUIET);
    for (let attempt = 0; attempt < 16; attempt++) {
      if (dead || suspended || !type.turned || !P?._chunked || !P._chunkHeadOnly || active?.id !== activeId || !P.page.isConnected || type.edge === 'ragged' || !lines.steps || rtl(P)) return;
      const g = geo, setting = g.letters + g.measure;
      const todo = proseOf(P).filter((el) => el._late);
      if (!todo.length) { P._chunkHeadOnly = false; return; }
      while (turnBusy()) {
        const d = await yieldWatching(P.col, () => new Promise((r) => setTimeout(r, 120)));
        if (dead || suspended || !type.turned || active?.id !== activeId || g !== geo || !P.page.isConnected || !P._chunkHeadOnly) return;
        if (d) break;
      }
      if (dead || suspended || !type.turned || active?.id !== activeId || g !== geo || !P.page.isConnected || !P._chunkHeadOnly) return;
      stopSteps(P);
      const gen = lines.steps(P.col, todo, g.letters + ',' + fontGen);
      P._steps = gen;
      activeSteps.add(P);
      let dirty = false, interrupted = false;
      try {
        while (true) {
          if (turnBusy()) {
            dirty = await yieldWatching(P.col, () => new Promise((r) => setTimeout(r, 120)));
            if (P._steps !== gen) { interrupted = true; break; }
            if (dirty || dead || suspended || !type.turned || active?.id !== activeId || g !== geo || !P.page.isConnected) break;
            continue;
          }
          const step = gen.next();
          if (step.done) break;
          dirty = await yieldWatching(P.col, yieldSlice);
          if (P._steps !== gen) { interrupted = true; break; }
          if (dirty || dead || suspended || !type.turned || active?.id !== activeId || g !== geo || !P.page.isConnected) break;
        }
      } finally {
        if (P._steps === gen) { P._steps = null; activeSteps.delete(P); }
      }
      if (dead || suspended || !type.turned || active?.id !== activeId || g !== geo || !P.page.isConnected || !P._chunkHeadOnly) return;
      if (dirty || interrupted) {
        await new Promise((r) => setTimeout(r, 60));
        continue;
      }
      while (turnBusy()) {
        const d = await yieldWatching(P.col, () => new Promise((r) => setTimeout(r, 120)));
        if (dead || suspended || !type.turned || active?.id !== activeId || g !== geo || !P.page.isConnected || !P._chunkHeadOnly) return;
        if (d) { dirty = true; break; }
      }
      if (dirty) {
        await new Promise((r) => setTimeout(r, 60));
        continue;
      }
      P._chunkHeadOnly = false;
      P.setting = setting;
      for (const el of todo) el._late = false;
      stay(() => { count(P); });
      leafBed.invalidate();
      return;
    }
  }
  function setActive(P, again) {
    if (active === P) return; const prevActive = active; active = P; cancelNeighbors(); for (const Q of pages.values()) Q.page?.classList.toggle('reading-now', Q === P);
    if (type.turned) {
      scroller.classList.remove('long-scroll-run'); facing.clear(P);
      for (const [id, Q] of pages) if (Q.page && Q !== P) { Q.page.remove(); if (Math.abs(order.indexOf(id) - order.indexOf(P.id)) > 2) pages.delete(id); }
      if (!P.page.isConnected) scroller.append(P.page);
      scroller.scrollTop = 0;
      const useHeadOnly = Boolean(P._chunked && !P._chunksComplete);
      dress(P, { deferCompose: useHeadOnly });
      P.sheets = count(P);
      if (useHeadOnly) compose(P, { headOnly: true });
      leafBed.invalidate();
      const activeId = P.id;
      afterPaint(() => {
        if (active?.id !== activeId || !type.turned) return;
        const goNext = () => {
          if (active?.id !== activeId || !type.turned) return;
          if (P._chunked && !P._chunksComplete) scheduleChunkMeasure(P);
          [1, -1].forEach((d) => { const n = near(activeId, d); if (n) open(n).then(() => { if (!dead && active?.id === activeId) facing.sync(); }).catch(() => {}); });
          facing.walk();
        };
        if (P._chunked && P._chunkHeadOnly) composeChunkTail(P, activeId).then(goNext);
        else goNext();
      }, prevActive ? 0 : TURN_QUIET);
    }
    else {
      if (P.page.isConnected && P.setting === null) stay(() => { compose(P); settle(P); });
      if (prevActive && P.page.isConnected) pruneFar(P.id);
      const activeId = P.id;
      const shortPage = P.page.isConnected && P.page.offsetHeight < geo.H * 1.5;
      if (P._scrollLazy && P._bands?.length && P.page.isConnected) {
        requestAnimationFrame(() => {
          if (dead || suspended || type.turned || active?.id !== activeId || !P.page.isConnected || !P._bands?.length) return;
          const n = P._bands.length;
          if (!P._bands[n - 1].live) {
            keepAnchor(P, () => {
              activateBand(P, P._bands[n - 1]);
            });
          }
        });
      }
      afterPaint(() => {
        if (active?.id !== activeId || type.turned) return;
        surround();
        if (P._scrollLazy && !P._bandsComplete) scheduleBandMeasure(P);
      }, prevActive || shortPage ? 0 : 220);
    }
    if (!again) o.onChapter?.(P);
  }

  function become(Q, s) {
    const old = active; held = null; endCarry(); cancelNeighbors();
    active = Q; sheet = s; for (const P of pages.values()) P.page?.classList.toggle('reading-now', P === Q);
    leafBed.invalidate({ defer: true }); o.onChapter?.(Q); settle(Q); settle(old); tellNow();
    const id = Q.id; afterPaint(() => { if (active?.id !== id || !type.turned) return; if (Q._chunked && !Q._chunksComplete) scheduleChunkMeasure(Q); [1, -1].forEach((d) => { const n = near(id, d); if (n) open(n).catch(() => {}); }); leafBed.invalidate(); facing.walk(); }, TURN_QUIET);
  }

  // ---- where the reader is, as a place in the text: survives any change of size, width or window ----
  // The exact words are held from the moment they are gone to until the reader moves, whatever is set in between.
  let held = null, still = 0, tall = 0, known = null, into = 0;  // tall: how high all of it was then; known, into: the last place told and how far into the chapter it was; a late face moves both before it says so
  const strayed = () => !type.turned && Math.abs(scroller.scrollTop - still) > 2;   // the reader has moved, though the browser may not have said so yet
  // A font or neighbour arriving can shorten the document while the reader stands at its very end,
  // so the browser clamps scrollTop to the new end without the reader having moved.
  const clamped = () => !type.turned && scroller.scrollTop < still && scroller.scrollHeight < tall && scroller.scrollTop >= scroller.scrollHeight - scroller.clientHeight - 2;
  const syncClamped = () => {
    if (!clamped()) return false;
    still = scroller.scrollTop; tall = scroller.scrollHeight;
    if (active?.page?.isConnected) into = still - active.page.offsetTop;
    return true;
  };
  const hold = (p) => { held = p; still = scroller.scrollTop; tall = scroller.scrollHeight; into = still - active.page.offsetTop; };
  function place() {
    if (!active) return null;
    if (!scroller.isConnected) return known;
    if (carrying && strayed()) scroller.scrollTop = still;
    syncClamped();
    if (strayed()) held = null;
    if (held && held.textId === active.id) return { ...held, ...leaf(), book: bookPlace(), title: active.title };
    const r = active.col.getBoundingClientRect(), s = scroller.getBoundingClientRect(), told = { textId: active.id, ...leaf(), book: bookPlace(), title: active.title, read: true };   // read: the reader went there, and was not put there
    const y = type.turned ? r.top + 2 : Math.max(r.top, s.top);
    let block = null, at = 0;
    // While the title is in view the reader is at the opening, whatever paragraph follows it.
    const t = active.col.querySelector('.text-title')?.getBoundingClientRect(); if (t && t.bottom > (type.turned ? r.top : s.top) && t.left >= r.left - 9 && t.left < r.right) return { ...told, block: null, at: 0 };
    const all = [...active.blocks.values()], under = (q) => type.turned ? q.right > r.left + 1 && q.left < r.right && q.bottom > r.top : q.bottom > y;
    let i = type.turned ? 0 : Math.max(0, Math.min(active.near || 0, all.length - 1));   // while you scroll it is close to where it was, however long the chapter
    if (!type.turned && active._bands?.length) {
      const [from, to] = visibleBlockRange(active, all, y);
      i = from;
      for (; i < to; i++) if ([...all[i].el.getClientRects()].some(under)) { block = all[i].el; active.near = i; break; }
    } else {
      if (!type.turned && all.length > 64) {
        const curB = all[i].el.getBoundingClientRect();
        const farDown = curB.bottom <= y && all[Math.min(all.length - 1, i + 16)].el.getBoundingClientRect().bottom <= y;
        const farUp = curB.top > y + geo.H && all[Math.max(0, i - 16)].el.getBoundingClientRect().top > y;
        if (farDown || farUp) {
          let lo = farDown ? i + 16 : 0, hi = farDown ? all.length - 1 : Math.max(0, i - 16);
          while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (all[mid].el.getBoundingClientRect().bottom > y) { i = mid; hi = mid - 1; }
            else lo = mid + 1;
          }
        }
      }
      for (let b; i > 0 && (!(b = [...all[i - 1].el.getClientRects()]).length || b.some(under)); i--);
      for (; i < all.length; i++) if ([...all[i].el.getClientRects()].some(under)) { block = all[i].el; active.near = i; break; }
    }
    // Find the first visible words geometrically (never caretPositionFromPoint), so overlays such as the left rail or
    // panels never mask the page and fall back to offset 0 of a continuing paragraph.
    // Pick the first line whose own box overlaps the page's top (at least half visible), rather than guessing a fraction of line-height.
    if (block) {
      const w = wordsFrom(all, i, y, { onSheet: type.turned });
      if (w) { block = w.el; at = w.at; }
    }
    if (!block && active.end) { const last = all.findLast((b) => b.el._text); if (last) return { ...told, block: last.el.dataset.block, at: Math.max(0, last.el._text.length - 1), behind: true }; }   // behind the last words you are still at them
    const mid = type.turned && block ? wordsFrom(all, i, r.top + r.height / 2, { onSheet: true }) : null;
    return { ...told, block: block?.dataset.block || null, at, ...(mid && { mid: { block: mid.block, at: mid.at } }) };   // mid: words in the middle of the page
  }
  const colStride = () => geo.measure + geo.fold;
  const colOf = (P, q) => {
    const c = P.col.getBoundingClientRect();
    const from = rtl(P) ? c.right - q.right - P.col.scrollLeft : q.left - c.left + P.col.scrollLeft;
    return (P?._chunked ? (P._chunkGlobalColStart || 0) : 0) + Math.max(0, Math.floor((from + geo.fold / 2) / colStride()));
  };
  const firstOffset = (el, past) => {
    const text = el._text;
    if (!text) return 0;
    const len = text.length;
    const boxAt = (k) => { const rg = rangeOf(el, k, k + 1), q = rg && headOf(rg); return q && (q.width > 0 || q.height > 0) ? q : null; };
    let lo = 0, hi = len - 1, found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      let k = mid;
      while (k < hi && /\s|\u00ad/.test(text[k])) k++;
      let q = boxAt(k);
      if (!q) {
        let j = mid - 1;
        while (j >= lo && /\s|\u00ad/.test(text[j])) j--;
        if (j >= lo) { k = j; q = boxAt(k); }
      }
      if (!q) { lo = mid + 1; continue; }
      if (past(q)) { found = k; hi = Math.min(mid, k) - 1; }
      else { lo = Math.max(mid, k) + 1; }
    }
    if (found < 0) return -1;
    while (found < len - 1 && /\s|\u00ad/.test(text[found])) found++;
    return found;
  };
  const wordsFrom = (all, fromIdx, targetY, { onSheet = false } = {}) => {
    const firstCol = geo.spread ? sheet * 2 : sheet;
    const blockPast = type.turned
      ? (q) => { const c = colOf(active, q); return c > firstCol || (c === firstCol && q.bottom > targetY); }
      : (q) => q.bottom > targetY;
    const charPast = type.turned
      ? blockPast
      : (q) => (q.top + q.bottom) / 2 >= targetY;
    for (let k = fromIdx; k < all.length; k++) {
      const el = all[k].el;
      if (![...el.getClientRects()].some(blockPast)) continue;
      if (!el._text) return { el, block: el.dataset.block, at: 0 };
      const off = firstOffset(el, charPast);
      if (off < 0) continue;
      if (onSheet) {
        const rg = rangeOf(el, off, off + 1), q = rg && headOf(rg);
        if (!q || sheetOf(active, q) !== sheet) return null;
      }
      return { el, block: el.dataset.block, at: off };
    }
    return null;
  };
  function bookPlace() { const i = order.indexOf(active.id); return (before[i] + (info.get(active.id).chars || 1) * progress(active)) / total; }
  // How far below the top the words of a place stand, in pixels, while the text scrolls: a face that arrives later puts them back there.
  let stood = null;
  const standing = (p) => { const x = !type.turned && p?.block && active.blocks.get(p.block); if (!x) return null; const w = x.el._text && rangeOf(x.el, p.at, p.at + 1), b = w ? headOf(w) : x.el.getClientRects()[0]; return b ? b.top - scroller.getBoundingClientRect().top : null; };
  const know = () => { pin(); known = place(); stood = standing(known); still = scroller.scrollTop; tall = scroller.scrollHeight; into = still - active.page.offsetTop; };
  // Taken off the page and put on it again, everything the browser had scrolled is back at its beginning: the reader is not.
  function rejoin() {
    if (!active) return;
    if (type.turned) active.col.scrollLeft = to(active, sheet);
    else {
      if (active._scrollLazy && active.page?.isConnected) {
        const a = heldForActive() || (known?.textId === active.id ? known : null);
        if (a?.block && active.blocks.has(a.block)) {
          const wantY = stood != null ? stood : (a.top != null ? geo.H * a.top : geo.H * 0.02);
          const bi = active._bandOfBlock?.get(a.block) ?? -1;
          activateBandsNearIndex(active, bi, 2);
          const el = active.blocks.get(a.block).el;
          const target = el._text ? rangeOf(el, a.at || 0, (a.at || 0) + 1) || el : el;
          const first = target.startContainer ? headOf(target) : target.getClientRects?.()[0] || target.getBoundingClientRect();
          if (first) setScrollTop(scroller.scrollTop + first.top - scroller.getBoundingClientRect().top - wantY);
          syncLiveBands(active, { anchor: { block: a.block, at: a.at || 0, wantY, locked: true }, padAbove: 1.8, padBelow: 1.0 });
          restoreAnchor(active, { block: a.block, at: a.at || 0, wantY, locked: true });
          setLanding(active.id, a.block, a.at || 0, wantY);
          if (!active._bandsComplete) scheduleBandMeasure(active);
        } else if (strayed()) {
          setScrollTop(still);
        }
      } else if (strayed()) {
        setScrollTop(still);
      }
      for (const P of pages.values()) if (P !== active && P.page?.isConnected) { o.furniture?.(P); o.opens?.(P); }
    }
  }
  let told = 0, toldUser = false;
  function tellNow(byUser = false) {
    cancelAnimationFrame(told); told = 0;
    const user = Boolean(byUser || toldUser);
    toldUser = false;
    if (dead || !active || !scroller.isConnected || scroller.clientWidth < 1 || scroller.clientHeight < 1) return;
    syncClamped();
    const went = strayed(); know(); o.onPlace?.(known, went, user);
    if (type.turned) leafBed.sync();
  }
  const tell = (byUser = false) => {
    if (byUser) toldUser = true;
    cancelAnimationFrame(told);
    told = requestAnimationFrame(() => {
      told = 0;
      const user = toldUser;
      toldUser = false;
      if (dead || !active || !scroller.isConnected || scroller.clientWidth < 1 || scroller.clientHeight < 1 || resized()) return;
      syncClamped();
      const went = strayed(); know(); o.onPlace?.(known, went, user);
    });
  };   // went: by the reader's own hand since the page was set

  function sheetOf(P, r) {
    const c = P.col.getBoundingClientRect(), from = rtl(P) ? c.right - r.right - P.col.scrollLeft : r.left - c.left + P.col.scrollLeft;
    const localCol = Math.max(0, Math.floor((from + geo.fold / 2) / colStride()));
    const globalCol = (P?._chunked ? (P._chunkGlobalColStart || 0) : 0) + localCol;
    const globalSheet = geo.spread ? Math.floor(globalCol / 2) : globalCol;
    return clamp(globalSheet, 0, Math.max(0, (P.sheets || 1) - 1));
  }
  function reveal(P, range, { top = .28, automatic = false } = {}) {
    arrive(); const el = range || P.col, r = el.getBoundingClientRect(), first = el.startContainer ? headOf(el) : el.getClientRects?.()[0] || r;
    if (type.turned) { sheet = sheetOf(P, first); P.col.scrollLeft = to(P, sheet); settle(P); }
    else { const y = scroller.scrollTop + first.top - scroller.getBoundingClientRect().top - geo.H * top; setScrollTop(y); short = y - scroller.scrollTop; if (P === active) { still = scroller.scrollTop; tall = scroller.scrollHeight; into = still - active.page.offsetTop; } }
    if (P === active && held?.textId === P.id && el?.dataset?.block && P.blocks.has(el.dataset.block) && (!held.block || !P.blocks.has(held.block))) {
      hold({ textId: P.id, block: el.dataset.block, at: 0, top });
    }
    const byUser = !automatic;
    if (P === active) { if (type.turned) tellNow(byUser); else { know(); tell(byUser); } } else tell(byUser);
  }
  async function go(id, { block, at = 0, end = at, start = !block, top = .28, come = null, localPage = 0, localPages = 0, automatic = false } = {}) {   // come: the first and the last paragraph of what you came for
    const move = ++moving; arrive(); clearLanding(); if (type.turned) { await facing.before(id); if (dead || move !== moving) return null; }
    const P = await open(id, { block, localPage }); if (dead || move !== moving) return null; held = null;   // not before: when it cannot be brought, you are still at the same words
    if (come) P.come?.(...come);
    if (type.turned) { await facing.arrive(P); if (dead || move !== moving) return null; }
    if (!type.turned && P._chunked) ensureFullBlocks(P);
    if (type.turned && P._chunked) {
      let needRemount = false;
      if (block) {
        const targetCi = chunkIndexForBlock(P, block);
        if (targetCi >= 0 && (P._provisional || targetCi < P._chunkLo || targetCi > P._chunkHi || !P.blocks.has(block))) {
          needRemount = true;
        } else if (targetCi < 0 && !P.blocks.has(block)) {
          needRemount = true;
        }
      } else if (localPage > 1) {
        const targetCi = chunkIndexForPage(P, localPage);
        if (targetCi >= 0 && (P._provisional || targetCi < P._chunkLo || targetCi > P._chunkHi)) needRemount = true;
        else if (targetCi < 0) needRemount = true;
      } else if (start && (P._provisional || P._chunkLo !== 0)) {
        needRemount = true;
      }
      if (needRemount) mountChunkForHint(P, { block, localPage }, { rebuildItems: false });
    }
    const momentum = wheeling || carrying; endCarry();
    const switched = !type.turned && !P.page.isConnected;
    const scrollTargetIdx = !type.turned && P.chapter.blocks.length >= CHUNK_THRESHOLD
      ? (block ? (P._blockIndex?.get(block) ?? P.chapter.blocks.findIndex((b) => b.id === block))
        : (localPage > 1 && localPages > 1 ? Math.floor(((localPage - 1) / (localPages - 1)) * P.chapter.blocks.length) : 0))
      : null;
    if (switched) {
      for (const [, Q] of pages) Q.page?.remove();
      dress(P, { center: scrollTargetIdx });
      scroller.append(P.page);
      if (P._scrollLazy) {
        measureLiveBands(P);
        if (!P._bandsComplete) calibrateUnmeasuredBands(P);
      }
      compose(P, { center: scrollTargetIdx });
      evenHead(P);
    }
    active = null; setActive(P);
    if (localPage > 1 && !block) {
      if (type.turned) {
        const ownPages = Math.max(1, P.wordPages || P.pages || 1);
        const target = clamp(Math.round(localPage), 1, ownPages);
        sheet = clamp(geo.spread ? Math.floor((target - 1 + facing.leadOn(P)) / 2) : target - 1, 0, Math.max(0, words(P) - 1));
        P.col.scrollLeft = to(P, sheet);
      } else {
        const viewH = scroller.clientHeight || geo.H;
        const far0 = Math.max(0, high(P) - viewH);
        const ownPages = localPages > 1 ? localPages : (1 + Math.round(far0 / pageStep()));
        const target = clamp(Math.round(localPage), 1, ownPages);
        const frac = ownPages > 1 ? (target - 1) / (ownPages - 1) : 0;
        if (P._scrollLazy) {
          if (scrollTargetIdx != null) activateBandsNearIndex(P, bandIndexForPos(P, scrollTargetIdx), 2);
          for (let pass = 0; pass < 3; pass++) {
            const far = Math.max(0, high(P) - viewH);
            setScrollTop(P.page.offsetTop + far * frac);
            const changed = syncLiveBands(P, { padAbove: 1.8, padBelow: 1.0, allowDeactivate: pass === 2 });
            if (!changed) break;
          }
          const far = Math.max(0, high(P) - viewH);
          setScrollTop(P.page.offsetTop + far * frac);
          composeScrollWindow(P, visibleBlockIndex(P));
          const far2 = Math.max(0, high(P) - viewH);
          setScrollTop(P.page.offsetTop + far2 * frac);
          syncLiveBands(P, { padAbove: 1.8, padBelow: 1.0, allowDeactivate: true });
        } else {
          setScrollTop(P.page.offsetTop + far0 * frac);
        }
      }
    } else if (start) {
      sheet = 0;
      if (type.turned) P.col.scrollLeft = 0;
      else {
        setScrollTop(P.page.offsetTop);
        if (P._scrollLazy) syncLiveBands(P, { padAbove: 1.0, padBelow: 0.9, includeTail: false });
      }
    }
    if (block && P.blocks.has(block)) {
      const el = P.blocks.get(block).el;
      if (!type.turned && P._scrollLazy) {
        const wantY = geo.H * top;
        const bi = P._bandOfBlock?.get(block) ?? -1;
        activateBandsNearIndex(P, bi, 2);
        composeScrollWindow(P, scrollTargetIdx);
        const target = el._text ? rangeOf(el, at, Math.max(at + 1, end)) || el : el;
        reveal(P, target, { top, automatic: true });
        syncLiveBands(P, { anchor: { block, at, wantY, locked: true }, padAbove: 1.8, padBelow: 1.0 });
        const target2 = el._text ? rangeOf(el, at, Math.max(at + 1, end)) || el : el;
        const first2 = target2.startContainer ? headOf(target2) : target2.getClientRects?.()[0] || target2.getBoundingClientRect();
        if (first2 && Math.abs((first2.top - scroller.getBoundingClientRect().top) - wantY) > 1) {
          reveal(P, target2, { top, automatic: true });
        }
        setLanding(id, block, at, wantY);
        settle(P);
        restoreAnchor(P, { block, at, wantY, locked: true });
      } else {
        const target = el._text ? rangeOf(el, at, Math.max(at + 1, end)) || el : el;
        reveal(P, target, { top, automatic: true });
        if (!type.turned) settle(P);
      }
    }
    else settle(P);
    if (localPage > 1 && !block) {
      const landed = place();
      hold({ textId: id, block: landed?.block || null, at: landed?.at || 0, top: .02, ...(landed?.mid && { mid: landed.mid }) });
      if (!type.turned && P._scrollLazy && landed?.block) {
        const wantY = lineTopOf(P, landed.block, landed.at);
        if (wantY != null) setLanding(id, landed.block, landed.at, wantY);
      }
    } else {
      hold({ textId: id, block: block && P.blocks.has(block) ? block : null, at, top });
    }
    if (!type.turned && P._scrollLazy && !P._bandsComplete) scheduleBandMeasure(P);
    if (momentum && !type.turned) carry();   // also when the chapter was on the page already
    if (!automatic) tellNow(true); else tell(false);
    return P;
  }

  // A drag stays in the same column of text. Do not replace it with a turning leaf
  // or open another chapter underneath the selection.
  function turnSelecting(d) {
    if (!type.turned || !active) return false;
    arrive();
    const P = active;
    const next = sheet + d;
    if (next < 0 || next >= words(P)) return false;
    if (P._chunked) {
      const minS = P._chunkSheetStart, maxS = P._chunkSheetEnd - 1;
      if (next > maxS) {
        if (!extendChunkForward(P)) return false;
      } else if (next < minS) {
        if (!extendChunkBackward(P)) return false;
      }
    }
    held = null; endCarry(); sheet = next; rejoin(); settle(P); tellNow(true);
    return true;
  }
  async function turn(d) {
    let P = active; if (!P) return; held = null; endCarry(); lastUserAt = performance.now();
    if (!type.turned) { const still = calm(), rested = still ? undefined : atRest(); scroller.scrollBy({ top: d * pageStep(), behavior: still ? 'auto' : 'smooth' }); return still ? new Promise(requestAnimationFrame) : rested; }   // without motion the scroll is told of with the next frame
    arrive();
    let crossed = false;
    if (facing.wants(d)) { try { await facing.cross(d); } catch (e) { if (!dead) o.onTrouble?.(e, () => turn(d)); return; } if (dead) return; crossed = active !== P; P = active; }
    const next = sheet + d;
    if (next < 0 || next >= P.sheets) { const id = near(P.id, d); if (!id) return; arrive(); let Q; try { Q = await open(id); } catch (e) { if (!dead) o.onTrouble?.(e, () => turn(d)); return; } if (dead || active !== P) return; facing.beside(P, Q, d); setActive(Q); under(Q); sheet = d > 0 ? 0 : Q.sheets - 1; Q.col.scrollLeft = to(Q, sheet); settle(Q); tellNow(true); return; }
    if (P._chunked) {
      const minS = P._chunkSheetStart, maxS = P._chunkSheetEnd - 1;
      if (P._provisional) {
        if (next > maxS && P._provisional.end < P.chapter.blocks.length) {
          lastTurnAt = performance.now();
          if (extendChunkForward(P)) { sheet = next; P.col.scrollLeft = to(P, sheet); leafBed.invalidate(); releaseBlockFocus(P); settle(P); tellNow(true); return; }
        }
        if (next < minS && P._provisional.start > 0) {
          lastTurnAt = performance.now();
          const prevIdx = Math.max(0, P._provisional.start - 36);
          await go(P.id, { block: P.chapter.blocks[prevIdx].id, at: 0 });
          tellNow(true);
          return;
        }
      } else {
        if (next > maxS) {
          if (ensureNextChunk(P, P._chunkHi)) { lastTurnAt = performance.now(); loadChunk(P, P._chunkHi + 1, { atEnd: false }); return; }
          if (P._chunkTail > 0 && next < P._chunkSheetStart + P._chunkSheets) {
            lastTurnAt = performance.now();
            leafBed.animate(P, sheet, next, d);
            return;
          }
          return;
        }
        if (next < minS && P._chunkLo > 0) { lastTurnAt = performance.now(); loadChunk(P, P._chunkLo - 1, { atEnd: true }); return; }
      }
    }
    lastTurnAt = performance.now();
    const from = sheet;
    leafBed.animate(P, from, next, d, { build: crossed });
  }
  // A chapter on or back; the start or the end of this one.
  function edge(end, { automatic = false } = {}) {
    const P = active; if (!P) return;
    if (type.turned) {
      if (P._chunked) {
        if (end) {
          if (P._chunksComplete) {
            const targetCi = P._chunks.length - 1;
            if (P._provisional || P._chunkIdx !== targetCi) { held = null; endCarry(); lastTurnAt = performance.now(); loadChunk(P, targetCi, { atEnd: 'words', automatic }); return; }
          } else {
            held = null; endCarry(); lastTurnAt = performance.now();
            go(P.id, { block: P.chapter.blocks.at(-1).id, at: 0, automatic });
            return;
          }
        } else if (P._provisional || P._chunkLo !== 0) {
          held = null; endCarry(); lastTurnAt = performance.now();
          loadChunk(P, 0, { atEnd: false, automatic });
          return;
        }
      }
      const from = sheet, next = end ? words(P) - 1 : 0; if (next === from) return; held = null; endCarry(); lastTurnAt = performance.now(); leafBed.animate(P, from, next, next > from ? 1 : -1);
    }
    else { held = null; endCarry(); scroller.scrollTo({ top: P.page.offsetTop + (end ? P.page.offsetHeight - geo.H * .8 : 0) }); tellNow(!automatic); }
  }
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  // When a smooth scroll has ended. At the start or the end of a book nothing moves and nothing ends, so not for ever.
  const atRest = () => new Promise((done) => { const end = () => { clearTimeout(late); scroller.removeEventListener('scrollend', end); done(); }, late = setTimeout(end, 1200); scroller.addEventListener('scrollend', end); });
  // The place is told when the page has come to rest. Anything else that moves the page ends the turn where it was going.
  const leafBed = makeLeaf(scroller, {
    active: () => active,
    geo: () => geo,
    rtl: () => !!active && rtl(active),
    turned: () => type.turned,
    sheet: () => sheet,
    setSheet: (n) => { sheet = clamp(n, 0, Math.max(0, (active?.sheets || 1) - 1)); },
    to,
    calm,
    folioPair: o.folioPair && ((P, s, spread, r) => facing.pair(o.folioPair, P, s, spread, r)),
    bedFolios: o.bedFolios && ((P, s, spread, r) => facing.folios(o.bedFolios, P, s, spread, r)),
    mate: (P, s) => facing.mateFor(P, s),
    cross(d) { if (!facing.wants(d) || !facing.mate) return false; facing.take(); return true; },
    canTurn: (d) => Boolean(active && ((sheet + d >= 0 && sheet + d < active.sheets) || near(active.id, d))),
    onCrossChapter: (d) => turn(d),
    bookProgress: () => (active ? bookPlace() : 0),
    onStart(P) {
      if (geo.fullBook && geo.narrow) for (const it of P.items.right) if (it.kind === 'book' || it.kind === 'yours') it.open = false;
      const ae = document.activeElement;
      if (ae && P.col.contains(ae) && ae.matches?.('[data-block]:not(.shut)')) P.col.focus({ preventScroll: true });   // the dash does not fly with the leaf, and the keyboard stays with the page
      P.beyond?.replaceChildren();
      o.onTurn?.(P);
    },
    onFinish(P, committed = true) {
      if (committed) { held = null; known = null; endCarry(); releaseBlockFocus(P); }
      settle(P, { syncLeaf: false, turn: true }); tellNow(Boolean(committed));
      if (pendingFaces && !dead && !suspended) {
        clearTimeout(facesTimer);
        facesTimer = setTimeout(flushPendingFaces, 0);
      }
    },
  });
  function arrive() { leafBed.arrive(); }

  /** A paragraph was opened that had been folded to a line: it is set like the others. */
  function unfold(P) { compose(P); settle(P); }
  // Anything that changes the setting keeps the reader on the same words.
  function reflow(given, gone = false) {   // gone: the reader has just gone on from what was chosen
    if (!scroller.isConnected || scroller.clientWidth < 1 || scroller.clientHeight < 1) return;
    pendingFaces = false; clearTimeout(facesTimer); facesTimer = 0; toldUser = false;
    arrive(); const off = !given && active && strayed() ? into + scroller.scrollTop - still : into, at = given || (active && place()), kept = at?.top !== undefined || scroller.parentElement.classList.contains('turning') ? null : !given ? standing(at) : given === known ? stood : null;   // off: how far into the chapter, also when the reader has just moved and the browser has not said so
    cancelNeighbors();
    leafBed.invalidate({ defer: true });
    const wasTurned = scroller.parentElement.classList.contains('turning');
    scroller.parentElement.classList.toggle('turning', type.turned); if (type.turned) scroller.scrollTop = 0; geo = geometry(); size = scroller.clientWidth * 1e5 + scroller.clientHeight; lastScale = geo.scale; lie(); facing.again();   // measured as it will stand: turned pages are higher than the scrolled one
    const P = active;
    facing.clear(null);
    // Turned pages take a long chapter in pieces: one brought while you scrolled is whole and in bands, and is brought again.
    // Leaving turned pages drops facing partners that were mounted in turn order so Scroll always builds chapters in book order.
    for (const [id, Q] of pages) {
      if (!Q.page || Q === P) continue;
      if (type.turned) { Q.page.remove(); if (!Q._chunked && Q.chapter.blocks.length >= CHUNK_THRESHOLD) pages.delete(id); }
      else if (wasTurned) { Q.page.remove(); if (Q._chunked) pages.delete(id); }
    }
    if (!type.turned) {
      const mounted = [...scroller.children].filter((el) => el.dataset?.text && order.includes(el.dataset.text));
      const sorted = [...mounted].sort((a, b) => order.indexOf(a.dataset.text) - order.indexOf(b.dataset.text));
      if (mounted.some((el, i) => el !== sorted[i])) for (const el of sorted) scroller.append(el);
    }
    if (P?.page) {
      if (type.turned && P.chapter.blocks.length >= CHUNK_THRESHOLD) {
        initChunks(P);
        mountChunkForHint(P, at?.block ? { block: at.block } : null, { rebuildItems: false });
      } else if (!type.turned && P._chunked) {
        ensureFullBlocks(P);
      }
      const scrollCenter = !type.turned && P.chapter.blocks.length >= CHUNK_THRESHOLD
        ? (at?.block ? (P._blockIndex?.get(at.block) ?? P.near ?? 0) : (P.near ?? 0))
        : null;
      if (!type.turned) dress(P, { deferCompose: Boolean(P.chapter.blocks.length >= CHUNK_THRESHOLD), center: scrollCenter });
    }
    o.onSet?.(gone); if (!at || !P) { leafBed.invalidate(); return; }
    active = null;
    if (!type.turned && !P.page.isConnected) {
      scroller.append(P.page);
      dress(P, { deferCompose: Boolean(P.chapter.blocks.length >= CHUNK_THRESHOLD), center: at?.block ? (P._blockIndex?.get(at.block) ?? P.near ?? 0) : (P.near ?? 0) });
    }
    setActive(P, true); o.onReflow?.(P);
    if (!type.turned && P._scrollLazy) scheduleScrollCompose(P);
    if (!type.turned) {
      const deferred = [];
      for (const [, Q] of pages) {
        if (Q.page && Q !== P && Q.page.isConnected) {
          dress(Q, { deferCompose: true });
          settle(Q);
          if (Q.setting === null) deferred.push(Q);
        }
      }
      const activeId = P.id;
      afterPaint(async () => {
        if (active?.id !== activeId || type.turned) return;
        for (const Q of deferred) {
          if (dead || suspended || type.turned || active?.id !== activeId) return;
          if (Q.page && Q !== active && Q.page.isConnected && Q.setting === null) {
            const aboveActive = Boolean(active.page.compareDocumentPosition(Q.page) & Node.DOCUMENT_POSITION_PRECEDING);
            await composeBeside(Q, activeId, aboveActive);
            await yieldSlice();
          }
        }
        surround();
        if (P._scrollLazy && !P._bandsComplete) scheduleBandMeasure(P);
      });
    }
    if (type.turned && at.behind && P.tail) { sheet = P.sheets - 1; P.col.scrollLeft = to(P, sheet); settle(P); tellNow(); o.onOverlays?.(); return; }   // you stay on the page behind the last words
    const words = (p) => { const x = p?.block && P.blocks.get(p.block); return x && (x.el._text ? rangeOf(x.el, p.at, p.at + 1) || x.el : x.el); }, x = words(at), mid = type.turned && x && words(at.mid);
    // A line less above, and the first words of the page you turned to stand at the foot of the one before: it stays open all the same.
    if (mid) { const box = (e) => e.startContainer ? headOf(e) : e.getClientRects()[0] || e.getBoundingClientRect(), a = box(x), foot = P.col.getBoundingClientRect().bottom - a.top < geo.line * 3.5; if (foot && sheetOf(P, box(mid)) === sheetOf(P, a) + 1) { held = null; reveal(P, mid, { automatic: true }); o.onOverlays?.(); return; } }
    if (x) {
      const wantFrac = at.top ?? (kept === null ? .02 : kept / geo.H);
      if (!type.turned) under(P);
      reveal(P, x, { top: wantFrac, automatic: true });
      if (!type.turned && P._scrollLazy && at.block) {
        const wantY = geo.H * wantFrac;
        syncLiveBands(P, { anchor: { block: at.block, at: at.at || 0, wantY, locked: true }, padAbove: 1.0, padBelow: 0.8, allowDeactivate: true, includeTail: false });
        restoreAnchor(P, { block: at.block, at: at.at || 0, wantY, locked: true });
        setLanding(P.id, at.block, at.at || 0, wantY);
        scheduleScrollRefill(P);
      }
      if (!type.turned) settle(P);
    }   // a passage you came to stays as far down the page as it was
    else if (type.turned) { sheet = 0; P.col.scrollLeft = 0; settle(P); tellNow(); } else { under(P); setScrollTop(P.page.offsetTop + Math.max(0, off)); if (P._scrollLazy) { syncLiveBands(P, { padAbove: 1.0, padBelow: 0.8, includeTail: false }); scheduleScrollRefill(P); } settle(P); tell(); }
    hold({ textId: P.id, block: at.block, at: at.at, top: !type.turned && at.top === undefined && kept !== null ? kept / geo.H : at.top, mid: at.mid });
    o.onOverlays?.();
  }
  const sameType = (a, b) => a.size === b.size && a.leading === b.leading && a.chars === b.chars && a.edge === b.edge && a.turned === b.turned && a.numbers === b.numbers && Boolean(a.ownSize) === Boolean(b.ownSize) && Boolean(a.ownChars) === Boolean(b.ownChars);
  const sameGeo = (a, b) => Boolean(a && b)
    && a.read === b.read && a.line === b.line && a.measure === b.measure && a.margin === b.margin
    && a.gutter === b.gutter && a.open === b.open && a.fold === b.fold && a.pageH === b.pageH
    && a.top === b.top && a.bookW === b.bookW && a.overlayMargin === b.overlayMargin
    && a.spread === b.spread && a.narrow === b.narrow && Boolean(a.fullBook) === Boolean(b.fullBook)
    && a.letters === b.letters && Math.abs(a.close - b.close) < 1e-4 && a.W === b.W && a.H === b.H;
  // The place is read before the setting changes: a turned page is measured differently from a scrolled one.
  // When only colours or ornaments differ (same typography and page geometry), refresh the theme furniture without recomposing the book.
  function setType(next, given) {
    arrive();
    const merged = { ...type, ...next };
    const unchanged = sameType(type, merged);
    if (unchanged && active?.page?.isConnected && scroller.clientWidth > 0 && scroller.clientHeight > 0) {
      type = merged;
      const nextGeo = geometry();
      if (sameGeo(geo, nextGeo)) {
        const P = active;
        let sheetsChanged = false;
        if (type.turned) {
          const prevSheets = P.sheets;
          const sheets = count(P);
          if (sheets !== prevSheets) {
            sheetsChanged = true;
            sheet = clamp(sheet, 0, Math.max(0, sheets - 1));
            leafBed.invalidate();
          }
          P.col.scrollLeft = to(P, sheet);
        }
        settle(P);
        if (type.turned && sheetsChanged) tellNow();
        if (!type.turned) {
          for (const [, Q] of pages) if (Q.page && Q !== P && Q.page.isConnected) settle(Q);
        }
        o.onReflow?.(P);
        o.onOverlays?.();
        return;
      }
    }
    const p = given || (active && place());
    type = merged;
    reflow(p);
  }

  // Words cut by the bar end softly. Where a chapter begins there is nothing to cut.
  const cut = () => { const y = scroller.scrollTop; scroller.classList.toggle('cut', !type.turned && y > 2 && ![...pages.values()].some((P) => P.page?.isConnected && Math.abs(P.page.offsetTop - y) < 40)); };
  // Wheel momentum started on a chapter you are leaving must not drag the chapter you jumped to off its passage. The browser
  // may say the jump's own scroll has ended before the last of it arrives, so only time or your own hand ends the holding.
  // The time is counted in frames: while the computer is busy setting the page, what the wheel left has not arrived either.
  let wheeling = false, wheelTimer = 0, carrying = false, carryFrame = 0;
  const endCarry = () => { carrying = false; cancelAnimationFrame(carryFrame); };
  function carry() {
    let left = 800, last = performance.now(); carrying = true;
    const on = (t) => { left -= clamp(t - last, 0, 50); last = t; if (left > 0) carryFrame = requestAnimationFrame(on); else { endCarry(); wheeling = false; clearTimeout(wheelTimer); } };
    cancelAnimationFrame(carryFrame); carryFrame = requestAnimationFrame(on);
  }
  const onWheel = () => {
    if (carrying) endCarry();
    clearLanding();
    wheeling = true; clearTimeout(wheelTimer); wheelTimer = setTimeout(() => { wheeling = false; }, 3000);
    scrollAnimActive = true; clearTimeout(scrollAnimTimer); scrollAnimTimer = setTimeout(() => { scrollAnimActive = false; }, 160);
  };
  const onScrollEnd = () => {
    clearTimeout(wheelTimer); wheelTimer = setTimeout(() => { wheeling = false; }, 250);
    scrollAnimActive = false; clearTimeout(scrollAnimTimer); scrollAnimTimer = 0;
    if (!dead && !suspended && !type.turned && active?._scrollLazy && active.page.isConnected) {
      const more = syncLiveBands(active, { padAbove: 1.8, padBelow: 0.9, allowDeactivate: true, maxActivate: 2 });
      scheduleScrollCompose(active);
      if (more) scheduleScrollRefill(active, 24);
      else if (!active._bandsComplete) scheduleBandMeasure(active);
    }
  };   // not at once: it may be the end of another scroll than the wheel's
  scroller.addEventListener('wheel', onWheel, { passive: true });
  scroller.addEventListener('scrollend', onScrollEnd, { passive: true });
  const onUserInterrupt = () => { endCarry(); clearLanding(); };
  for (const ev of ['pointerdown', 'touchstart']) scroller.addEventListener(ev, onUserInterrupt, { passive: true });
  window.addEventListener('keydown', onUserInterrupt, { passive: true });

  const heldForActive = () => (held && active && held.textId === active.id ? held : null);
  // The window or the foot has another size: the page is set again on the words it held. The browser may have cut the way short
  // meanwhile, and then the page stands at its very end; anywhere else it is you who moved it, in the same moment, and that stands. In a low
  // window the name of a chapter is smaller: the end is then where the text or the window had one of its two heights, whichever came first.
  function resized(given = null) {
    if (suspended || dead || !scroller.isConnected || scroller.clientWidth < 1 || scroller.clientHeight < 1) return false;
    const curScale = o.scale?.() || 1;
    const k = scroller.clientWidth * 1e5 + scroller.clientHeight; if ((k === size && curScale === lastScale) || !geo) return false; const was = size % 1e5; size = k; lastScale = curScale;
    const y = scroller.scrollTop, now = scroller.scrollHeight, high = scroller.clientHeight, atEnd = still >= tall - was - 2, cutShort = y < still && (y >= now - high - 2 || [now - was, tall - was, tall - high].some((end) => Math.abs(y - end) < 3) || (atEnd && y >= Math.min(now, tall) - Math.max(high, was) - 2));
    const keep = given || heldForActive() || (known?.textId === active?.id ? known : null);
    reflow(!carrying && strayed() && !cutShort && !given ? null : keep); return true;
  }
  const onScroll = () => {
    if (suspended || dead || adjustingScroll) return;
    cut(); if (type.turned || !scroller.isConnected) return;
    if (resized()) return;
    if (carrying) {
      if (strayed()) setScrollTop(still);
      pin(); return;
    }
    syncClamped();
    const moved = strayed();
    if (!moved) { pin(); return; }
    clearLanding();
    held = null; lastUserAt = performance.now(); active?.quietFocus?.();
    const y = scroller.scrollTop + geo.H * .4;
    let hit = active;
    if (moved) {
      let lastConn = null;
      for (const [, P] of pages) {
        if (!P.page?.isConnected) continue;
        if (!lastConn || P.page.offsetTop > lastConn.page.offsetTop) lastConn = P;
        if (P.page.offsetTop <= y && P.page.offsetTop + P.page.offsetHeight > y) hit = P;
      }
      if (lastConn && y >= lastConn.page.offsetTop + lastConn.page.offsetHeight) hit = lastConn;
    }
    if (hit && hit !== active) setActive(hit);
    else if (active?.page?.isConnected) {
      // If the reader scrolls close to either chapter edge before idle surround() ran, bring the neighbour immediately so there is no gap.
      const topGap = scroller.scrollTop - active.page.offsetTop;
      const botGap = active.page.offsetTop + active.page.offsetHeight - (scroller.scrollTop + geo.H);
      const needPrev = topGap < geo.H * 1.5 && near(active.id, -1) && !pages.get(near(active.id, -1))?.page?.isConnected;
      const needNext = botGap < geo.H * 1.5 && near(active.id, 1) && !pages.get(near(active.id, 1))?.page?.isConnected;
      if (needPrev || needNext) surround(true);
    }
    if (moved && active?._scrollLazy) {
      ensureViewportBandsLive(active);
      scheduleScrollRefill(active);
      scheduleScrollCompose(active);
    }
    tell(moved); active && active.onProgress?.(progress(active));
  };
  const onUser = () => { lastUserAt = performance.now(); };
  const onPointerQuiet = () => { lastUserAt = performance.now(); active?.quietFocus?.(); };
  scroller.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('pointermove', onUser, { passive: true });
  scroller.addEventListener('pointerdown', onPointerQuiet, { passive: true });
  window.addEventListener('keydown', onUser, { passive: true });
  // Turned: what the keyboard reaches on another page, a footnote's mark for one, the browser brings into view by itself,
  // and the pages stand cut in two. The page it is on is opened instead.
  const onTouch = (e) => { if (facing.owns(e.target)) facing.take(); };
  scroller.addEventListener('pointerdown', onTouch, true);
  const onFocus = (e) => {
    onTouch(e);
    const P = active, el = e.target; if (!type.turned || !P || el === P.col || !P.col.contains(el)) return;
    const atSheet = sheet;
    requestAnimationFrame(() => { if (dead || active !== P || document.activeElement !== el || sheet !== atSheet || (!leafBed.busy && Math.abs(P.col.scrollLeft - to(P, sheet)) < 2 && seen(P, el))) return; held = null; reveal(P, el); });
  };
  scroller.addEventListener('focusin', onFocus);
  // Reveal all content-visibility:auto bands before native Ctrl+A / Shift+End / Shift+Home selection so
  // selecting to the end of a long scrolled chapter reaches every paragraph; restore banding once collapsed.
  const onBandSelectKey = (e) => {
    const P = active;
    if (dead || suspended || type.turned || !P?._scrollLazy) return;
    const isSelectAll = (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'a';
    const isSelectFar = e.shiftKey && /^(End|Home|PageDown|PageUp)$/.test(e.key);
    if (!isSelectAll && !isSelectFar) return;
    if (P.page.contains(e.target) || e.target === scroller || e.target === document.body) {
      P.page.classList.add('selecting-all');
      void P.col.offsetHeight;
    }
  };
  const onBandSelectionChange = () => {
    const P = active;
    if (!P?.page?.classList.contains('selecting-all')) return;
    const s = getSelection?.();
    if (!s || s.isCollapsed) P.page.classList.remove('selecting-all');
  };
  window.addEventListener('keydown', onBandSelectKey, true);
  document.addEventListener('selectionchange', onBandSelectionChange);
  // A face can arrive for the title or even for a different screen. Recheck
  // the page and its margins, but retain breaks in plain paragraphs whose
  // font stack cannot use it. Initials and inline styles can use other faces.
  const faces = (e) => {
    if (suspended || dead) return;
    if (e?.fontfaces?.length && e.fontfaces.every((f) => /^g_d\d+_/.test(f.family))) return;
    const family = name => name.trim().replace(/^['"]|['"]$/g, '').toLowerCase();
    const loaded = new Set(e?.fontfaces?.map(f => family(f.family)));
    // One event can arrive for a UI or another-theme font not used in the book.
    // Inspect the actual stacks (headings, column, inline styles, initials, margins); an unnamed event still gets a full pass.
    if (active?.page.isConnected && loaded.size) {
      // Idle loading asks for regular and italic together. A different
      // style can still be the fallback, unless a matching cut already
      // covers the same weight, stretch and characters.
      const available = [...document.fonts].filter(f => f.status === 'loaded' && loaded.has(family(f.family)));
      const cuts = e.fontfaces.map(f => ({
        name: family(f.family), style: f.style,
        alternatives: available.filter(other => family(other.family) === family(f.family) &&
          other.weight === f.weight && other.stretch === f.stretch && other.unicodeRange === f.unicodeRange),
      }));
      const uses = style => style.fontFamily.split(',').some(name => {
        const key = family(name);
        return loaded.has(key) && cuts.some(c => c.name === key &&
          (c.style === style.fontStyle || !c.alternatives.some(f => f.style === style.fontStyle)));
      });
      const inBook = () => {
        const seen = new Set();
        const check = (el) => {
          const area = el.closest('.margin, .text-head, .column, .furniture')?.getAttribute('class') || '';
          const k = area + '|' + el.tagName + '|' + (el.getAttribute('class') || '') + '|' + (el.lang || '') + '|' + (el.style?.fontFamily || '');
          if (seen.has(k)) return false;
          seen.add(k);
          if (uses(getComputedStyle(el))) return true;
          if (el.classList.contains('drop') && uses(getComputedStyle(el, '::first-letter'))) return true;
          return false;
        };
        for (const el of scroller.querySelectorAll('.book, .book *')) if (check(el)) return true;
        return false;
      };
      if (!inBook()) {
        fontGen++;
        for (const P of pages.values()) if (P.page && !P.page.isConnected) P.setting = null;
        if (active?.page?.isConnected && !leafBed.busy) o.onOverlays?.();
        return;
      }
    }
    for (const P of pages.values()) {
      if (!P.page) continue;
      if (P !== active || !type.turned || !loaded.size) { P.setting = null; continue; }
      const colUses = getComputedStyle(P.col).fontFamily.split(',').some(s => loaded.has(family(s)));
      for (const { el } of P.blocks.values()) {
        if (colUses || el.querySelector(':scope > :not(.pn)') || el.classList.contains('drop') || (el.tagName !== 'P' || el.lang || el.style.fontFamily) && getComputedStyle(el).fontFamily.split(',').some(s => loaded.has(family(s)))) el._late = true;
      }
    }
    fontGen++; if (!dead && geo && !resized()) {   // also before the first page is there: its lines are counted already
      if (leafBed.busy || hasSelection(active)) {
        if (active?.page?.isConnected && !leafBed.busy) {
          active.furniture.replaceChildren(); o.furniture?.(active);
          for (const e of active.furniture.children) e.classList.toggle('at-edge', getComputedStyle(e).position === 'fixed');
          settle(active);
          o.onOverlays?.();
          requestAnimationFrame(() => { if (!dead && !suspended && active?.page?.isConnected && !leafBed.busy) { settle(active); o.onOverlays?.(); } });
        }
        pendingFaces = true; clearTimeout(facesTimer); facesTimer = setTimeout(flushPendingFaces, 60); return;
      }
      syncClamped();
      const moved = Boolean(active) && !carrying && strayed();
      reflow(!active ? null : carrying ? heldForActive() : (moved ? null : heldForActive() || (leafBed.busy || known?.textId !== active.id ? null : known)), moved);
    }
  }; document.fonts.addEventListener('loadingdone', faces);
  let size = 0, lastScale = 0; const ro = new ResizeObserver(() => { resized(); }); const onWinResize = () => { resized(); };
  scroller.parentElement.classList.toggle('turning', type.turned); geo = geometry(); size = scroller.clientWidth * 1e5 + scroller.clientHeight; lastScale = geo.scale; lie(); ro.observe(scroller); window.addEventListener('resize', onWinResize);

  function releaseOrnaments(P) {
    if (!P?.page) return;
    for (const el of P.page.querySelectorAll('.opens')) {
      el._near?.disconnect(); el._near = null;
      el._off?.(); el._off = null;
      el._key = null; el._sizes = null; el._want = null;
      el._wait = (el._wait || 0) + 1;
      for (const c of el.querySelectorAll('canvas')) { c.width = 0; c.height = 0; }
      el.replaceChildren();
    }
    P.col?.querySelector(':scope > .drop')?.classList.remove('own-letter', 'on-colour');
    if (P.furniture) {
      for (const c of P.furniture.querySelectorAll('canvas')) { c.width = 0; c.height = 0; }
      P.furniture.replaceChildren();
      P.onProgress = null;
    }
  }

  function setPageGeo() {
    if (!geo) return null;
    if (type.turned) return geo;
    const sp = geo.setPage || geo;
    const face = String(geo.letters || '').split(',')[0] || '';
    return {
      ...geo,
      W: sp.W ?? geo.W,
      H: sp.H ?? geo.H,
      read: sp.read,
      line: sp.line,
      avg: sp.avg,
      measure: sp.measure,
      fold: sp.fold,
      pageH: sp.pageH,
      spread: sp.spread,
      shownChars: sp.shownChars,
      narrow: sp.narrow ?? geo.narrow,
      open: sp.open ?? (sp.spread ? sp.measure * 2 + sp.fold : sp.measure),
      margin: sp.margin ?? geo.margin,
      gutter: sp.gutter ?? geo.gutter,
      top: sp.top ?? 0,
      bookW: sp.bookW ?? sp.W ?? geo.W,
      overlayMargin: sp.overlayMargin ?? 0,
      fullBook: sp.fullBook ?? (!o.beside && !scroller.parentElement?.classList.contains('beside')),
      letters: [face, sp.read, sp.avg, geo.close].join(),
    };
  }

  function ensureIdleMeasureBox(mg) {
    const sig = `${mg.W}|${mg.H}|${mg.read}|${mg.line}|${mg.measure}|${mg.fold}|${mg.pageH}|${mg.spread ? 1 : 0}|${mg.narrow ? 1 : 0}|${mg.fullBook ? 1 : 0}|${type.edge}|${type.numbers ? 1 : 0}|${scroller.style.getPropertyValue('--reader-face')}|${document.documentElement.dataset.theme || ''}`;
    if (idleMeasureBox?.isConnected && idleMeasureBox._sig === sig) return idleMeasureBox;
    removeIdleMeasureBox();
    const hostEl = scroller.parentElement;
    const refCs = getComputedStyle(active?.page || hostEl || document.documentElement);
    const box = document.createElement('div');
    box.className = 'reading-host turning idle-measure' + (mg.fullBook ? ' full-book' : '');
    box.setAttribute('aria-hidden', 'true');
    box.inert = true;
    box.style.cssText = 'position:fixed;left:-100000px;top:-100000px;visibility:hidden;pointer-events:none;contain:strict;z-index:-1;overflow:hidden;';
    box.style.width = Math.max(mg.W || 0, mg.open + 64) + 'px';
    box.style.height = Math.max(mg.H || 0, mg.pageH + 120) + 'px';
    const uVal = refCs.getPropertyValue('--u');
    if (uVal) box.style.setProperty('--u', uVal);
    const rfVal = scroller.style.getPropertyValue('--reader-face') || hostEl?.style?.getPropertyValue('--reader-face') || refCs.getPropertyValue('--reader-face');
    if (rfVal) box.style.setProperty('--reader-face', rfVal);
    const pageEl = document.createElement('section');
    pageEl.className = 'page reading reader book even turned'
      + (mg.spread ? ' spread' : '')
      + (mg.narrow ? ' narrow' : '')
      + (mg.fullBook ? ' full-book' : '')
      + (type.edge === 'ragged' ? ' ragged' : '')
      + (type.numbers ? ' numbered' : '');
    const s = pageEl.style;
    s.setProperty('--close', mg.close + 'em');
    s.setProperty('--read', mg.read + 'px');
    s.setProperty('--line', mg.line + 'px');
    s.setProperty('--measure', mg.measure + 'px');
    s.setProperty('--margin-w', mg.margin + 'px');
    s.setProperty('--gutter', mg.gutter + 'px');
    s.setProperty('--open-w', mg.open + 'px');
    s.setProperty('--fold', mg.fold + 'px');
    s.setProperty('--page-h', mg.pageH + 'px');
    s.setProperty('--book-top', mg.top + 'px');
    s.setProperty('--book-x', Math.round(Math.max(0, (mg.W - mg.bookW) / 2)) + 'px');
    s.setProperty('--overlay-m', mg.overlayMargin + 'px');
    const bodyEl = document.createElement('div');
    bodyEl.className = 'reading-body';
    bodyEl.style.paddingTop = mg.top + 'px';
    const col = document.createElement('article');
    col.className = 'column';
    col.style.height = mg.pageH + 'px';
    bodyEl.append(col);
    pageEl.append(bodyEl);
    box.append(pageEl);
    box._page = pageEl;
    box._col = col;
    box._sig = sig;
    document.body.append(box);
    idleMeasureBox = box;
    return box;
  }

  async function readyForMeasure(langs = []) {
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      await document.fonts.ready.catch(() => {});
    }
    await compositor().catch(() => {});
    const unique = [...new Set(langs.filter(Boolean).map(keyOf).filter(Boolean))];
    if (unique.length) await Promise.all(unique.map((l) => hyphenatorFor(l).catch(() => null)));
  }

  function buildMeasureHead(chapter, own) {
    const inf = info.get(chapter.id) || {}, title = chapter.title || inf.title || '';
    const head = setOpening({
      label: chapter.label ?? inf.label,
      title,
      lang: chapter.lang,
      way: differing([title], own)[0],
      drawn: !theirs(chapter.blocks),
      book: !chapter.titlePage && chapter.id === order[0] && bookOn(o.book, chapter, title),
    });
    if (chapter.range || inf.range) {
      head.replaceChildren();
      head.style.display = 'none';
    }
    return { head, title };
  }

  function startMeasureChapter(chapter, { wantBreaks = false } = {}) {
    if (dead || !chapter?.blocks || !geo) return null;
    const mg = setPageGeo();
    if (!mg) return null;
    const blocks = chapter.blocks;
    if (blocks.length >= CHUNK_THRESHOLD) return null;
    const box = ensureIdleMeasureBox(mg);
    const pageEl = box._page, col = box._col;
    const own = ownOf(chapter);
    const { head, title } = buildMeasureHead(chapter, own);
    const cut = cutVerse(blocks);
    const marks = marksByBlock(chapter.marks);
    const titleNorm = normHead(title);
    const first = blocks.find((b) => !b.picture);
    const skipFirstHead = blocks.length > 1 && !first?.foundHeading && (first?.duplicateTitle || (first?.kind === 'h' && Boolean(titleNorm) && normHead(first.text) === titleNorm)) && !(marks.get(first.id)?.length) && !(first.refs?.length);
    const softenBase = type.edge === 'ragged' ? plain : hyphenatorHere(own.lang).soften;
    const M = { page: pageEl, col, own, soften: softenBase, blocks: new Map(), kept: [], setting: null, end: null, _evenHead: '' };
    const ways = differing(blocks.map(wordsOf), own);
    const els = [];
    const elsByIdx = new Array(blocks.length).fill(null);
    let leafNo = null;
    const newLeaf = (at, x) => { if (!x.page || x.page === leafNo) return []; leafNo = x.page; return [{ at, page: x.page, label: x.pageLabel || String(x.page) }]; };
    const setM = (target, list) => { if (lines) lines.set(target.col, prose(list), mg.letters + ',' + fontGen); };
    const composeM = (target) => {
      const all = [...target.blocks.values()].map((x) => x.el).filter((el) => el.matches('p.blk, .blk-quote'));
      const split = new Set((target.kept || []).map((k) => k.el));
      if (lines) lines.free(split);
      divide(target);
      const setting = type.edge === 'ragged' || rtl(target) ? '' : mg.letters + mg.measure;
      if (!setting) { target.setting = ''; if (lines) lines.free(all); return; }
      target.setting = setting;
      setM(target, all);
    };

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
    };

    return {
      done: false,
      abort,
      step(sliceStart = performance.now(), budget = 10) {
        if (dead || !geo || phase === 'done') { abort(); return { done: true, count: null, exact: false }; }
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
          while (bi < blocks.length) {
            const i = bi++, b = blocks[i], bn = b.n ?? i + 1;
            if (b === first && skipFirstHead) continue;
            const leaves = b.kind === 'pdf-page' || b.kind === 'table' || chapter.scan ? [] : [...newLeaf(0, b), ...(b.pageBreaks || []).flatMap((x) => newLeaf(x.offset, x))];
            const el = setBlock(b, { soften: softenOf(M, b, ways[i]), way: ways[i], lang: chapter.lang, marks: marks.get(b.id), asset: o.asset, keys: o.keys, cut, n: bn, leaves, measure: true });
            M.blocks.set(b.id, { el, b, n: bn, leaves, way: ways[i] });
            els.push(el);
            elsByIdx[i] = el;
            if (bi < blocks.length && (bi & 7) === 0 && over()) return { done: false };
          }
          markPlay([...M.blocks.values()].map((x) => [x.b, x.el]));
          if (!chapter.range && !chapter.titlePage) markOpening(els);
          col.replaceChildren(head, ...els);
          syncColophon({ id: chapter.id, chapter, col });
          for (const f of chapter.footnotes || []) {
            if (!col.querySelector(`.fnref[data-note="${CSS.escape(String(f.id))}"]`)) {
              col.append(h('div', { class: 'under' }, setNote(f, { soften: softenBase, lang: chapter.lang, page: own })));
            }
          }
          // Measure verse indent and heading baseline snap in single-column mode, then switch once to multi-column
          // so Chromium lays out column breaks cleanly from scratch in a single pass.
          placeVerse(M, mg);
          evenHead(M, mg, true);
          restoreCol();
          const setting = type.edge === 'ragged' || rtl(M) ? '' : mg.letters + mg.measure;
          const pEls = setting && lines?.steps
            ? prose([...M.blocks.values()].map((x) => x.el).filter((el) => el.matches('p.blk, .blk-quote')))
            : [];
          if (!pEls.length) {
            M.setting = setting || '';
            phase = 'finish';
          } else {
            // Fast pass without Knuth-Plass: if the last page ends well clear of both column boundaries,
            // Knuth-Plass line balancing cannot change the chapter's total page count.
            M.setting = '';
            large(M);
            filled(M, mg, () => {});
            pictures(M, false, mg);
            pictures(M, true, mg);
            isRtl = rtl(M);
            count = measureTotalCols(col, isRtl, mg);
            if (!needsFullLines(count)) {
              phase = 'done';
              return { done: true, count, exact: true, breaks: null };
            }
            M.setting = setting;
            pageEl.classList.remove('close');
            pageEl.style.removeProperty('--sink');
            setSingleCol();
            gen = lines.steps(col, pEls, mg.letters + ',' + fontGen);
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
          large(M);
          filled(M, mg, composeM);
          pictures(M, false, mg);
          keepWhole(M, mg, composeM, setM);
          if (wantBreaks) level(M, mg);
          pictures(M, true, mg);
          isRtl = rtl(M);
          count = measureTotalCols(col, isRtl, mg);
          if (!wantBreaks || count <= 1) {
            phase = 'done';
            return { done: true, count, exact: true, breaks: null };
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
          while (nextPage < count) { outBreaks[nextPage - 1] = [blocks.length, 0]; nextPage++; }
          phase = 'done';
          return { done: true, count, exact: true, breaks: outBreaks };
        }
        return { done: true, count, exact: true, breaks: outBreaks };
      },
    };
  }

  function measureChapter(chapter, opts = {}) {
    const job = startMeasureChapter(chapter, opts);
    if (!job) return null;
    if (job.done) return job;
    let res = { done: false };
    while (!res.done) res = job.step(performance.now(), Infinity);
    return res;
  }

  function startMeasureLong(chapter) {
    if (dead || !chapter?.blocks?.length || !geo) return null;
    const mg = setPageGeo();
    if (!mg) return null;
    const blocks = chapter.blocks, N = blocks.length;
    const own = ownOf(chapter);
    const P = { id: chapter.id, chapter, own, _blockIndex: new Map(), _headingPages: new Map(), _chunks: [], _chunksComplete: false };
    for (let i = 0; i < N; i++) P._blockIndex.set(blocks[i].id, i);
    const key = chunkLayoutKey(P, mg);
    let cached = chunkCountCache.get(key);
    if (!cached && Array.isArray(globalThis.ALEXANDRIA_CHUNK_CUTS)) {
      const row = globalThis.ALEXANDRIA_CHUNK_CUTS.find((r) => r && r.key === key && Array.isArray(r.chunks) && r.chunks.length);
      if (row) {
        cached = { chunks: unpackChunks(row.chunks), headingPages: Array.isArray(row.headingPages) ? row.headingPages : [] };
        chunkCountCache.set(key, cached);
        while (chunkCountCache.size > CHUNK_CACHE_MAX) chunkCountCache.delete(chunkCountCache.keys().next().value);
      }
    }
    if (cached?.chunks?.length) {
      const last = cached.chunks.at(-1);
      return { done: true, count: Math.max(1, last.globalColStart + last.showEnd), exact: true };
    }
    const { head, title } = buildMeasureHead(chapter, own);
    const cut = cutVerse(blocks);
    const marks = marksByBlock(chapter.marks);
    const titleNorm = normHead(title);
    const firstNonPic = blocks.find((b) => !b.picture);
    const skipFirstHead = blocks.length > 1 && !firstNonPic?.foundHeading && (firstNonPic?.duplicateTitle || (firstNonPic?.kind === 'h' && Boolean(titleNorm) && normHead(firstNonPic.text) === titleNorm)) && !(marks.get(firstNonPic.id)?.length) && !(firstNonPic.refs?.length);
    const softenBase = type.edge === 'ragged' ? plain : hyphenatorHere(own.lang).soften;
    P._chunks = [{ start: 0, end: Math.min(N, CHUNK_FIRST), spacerH: 0, textIndent: null, carryLong: false, globalColStart: 0, showStart: 0, showEnd: 0, ownedPages: 0, exact: false, nextSpec: null }];
    let cur = null;
    const restoreCol = (col) => {
      if (!col) return;
      col.style.columnWidth = '';
      col.style.width = '';
      col.style.height = mg.pageH + 'px';
    };
    const abort = () => {
      if (cur?.gen) { try { cur.gen.return(); } catch {} cur.gen = null; }
      restoreCol(cur?.col);
      cur = null;
    };
    return {
      done: false,
      abort,
      step(sliceStart = performance.now(), budget = 10) {
        if (dead || !geo) { abort(); return { done: true, count: null, exact: false }; }
        const over = () => performance.now() - sliceStart >= budget;
        if (!cur) {
          let ci = P._chunks.findIndex((c) => !c.exact);
          if (ci < 0) {
            const last = P._chunks.at(-1);
            if (!last || last.end >= N || !last.nextSpec) {
              P._chunksComplete = true;
              saveChunkCache(P, mg);
              return { done: true, count: Math.max(1, last ? last.globalColStart + last.showEnd : 1), exact: true };
            }
            P._chunks.push({ ...last.nextSpec });
            ci = P._chunks.length - 1;
          }
          const chunk = P._chunks[ci];
          const box = ensureIdleMeasureBox(mg);
          const pageEl = box._page, col = box._col;
          restoreCol(col);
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
          cur = { ci, chunk, pageEl, col, sliceBlocks, ways, els: [], sliceMap, M, j: 0, leafNo: null, phase: 'build', gen: null, headClone: null };
        }
        const { ci, chunk, col, sliceBlocks, ways, els, sliceMap, M } = cur;
        const setM = (target, list) => { if (lines) lines.set(target.col, prose(list), mg.letters + ',' + fontGen); };
        const composeM = (target) => {
          const all = [...target.blocks.values()].map((x) => x.el).filter((el) => el.matches('p.blk, .blk-quote'));
          const split = new Set((target.kept || []).map((k) => k.el));
          if (lines) lines.free(split);
          divide(target);
          const setting = type.edge === 'ragged' || rtl(target) ? '' : mg.letters + mg.measure;
          if (!setting) { target.setting = ''; if (lines) lines.free(all); return; }
          target.setting = setting;
          setM(target, all);
        };
        if (cur.phase === 'build') {
          const newLeaf = (at, x) => { if (!x.page || x.page === cur.leafNo) return []; cur.leafNo = x.page; return [{ at, page: x.page, label: x.pageLabel || String(x.page) }]; };
          while (cur.j < sliceBlocks.length) {
            const j = cur.j++, i = chunk.start + j, b = sliceBlocks[j], bn = b.n ?? i + 1;
            if (chunk.start === 0 && b === firstNonPic && skipFirstHead) continue;
            const leaves = b.kind === 'pdf-page' || b.kind === 'table' || chapter.scan ? [] : [...newLeaf(0, b), ...(b.pageBreaks || []).flatMap((x) => newLeaf(x.offset, x))];
            const el = setBlock(b, { soften: softenOf(M, b, ways[j]), way: ways[j], lang: chapter.lang, marks: marks.get(b.id), asset: o.asset, keys: o.keys, cut, n: bn, leaves, measure: true });
            sliceMap.set(b.id, { el, b, n: bn, leaves, way: ways[j] });
            els.push(el);
            if (cur.j < sliceBlocks.length && (cur.j & 7) === 0 && over()) return { done: false };
          }
          const frag = document.createDocumentFragment();
          if (chunk.start === 0) {
            cur.headClone = head.cloneNode(true);
            cur.headClone.style.marginBottom = '';
            frag.append(cur.headClone);
          }
          markPlay(sliceBlocks.map((b, j) => [b, els[j]]).filter((x) => x[1]));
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
          if (cur.headClone) evenHead(M, mg, true);
          const setting = type.edge === 'ragged' || rtl(M) ? '' : mg.letters + mg.measure;
          if (setting && lines?.steps) {
            const all = [...M.blocks.values()].map((x) => x.el).filter((el) => el.matches('p.blk, .blk-quote'));
            const pEls = prose(all);
            M.setting = setting;
            if (pEls.length) {
              col.style.columnWidth = 'auto';
              col.style.width = mg.measure + 'px';
              col.style.height = 'auto';
              cur.gen = lines.steps(col, pEls, mg.letters + ',' + fontGen);
              cur.phase = 'lines';
            } else {
              cur.phase = 'finish';
            }
          } else {
            M.setting = '';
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
          large(M);
          filled(M, mg, composeM);
          pictures(M, false, mg);
          keepWhole(M, mg, composeM, setM);
          if (chunk.start === 0) level(M, mg);
          pictures(M, true, mg);
          const totalCols = measureTotalCols(col, rtl(M), mg);
          const res = finalizeChunkCut(P, col, chunk, totalCols, mg);
          cur = null;
          if (res.needMoreBlocks && chunk.end < N) {
            chunk.end = Math.min(N, chunk.end + 50);
            return { done: false };
          }
          if (res.done) {
            P._chunksComplete = true;
            saveChunkCache(P, mg);
            return { done: true, count: Math.max(1, chunk.globalColStart + chunk.showEnd), exact: true };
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

  function suspend() {
    if (suspended || dead) return;
    if (!type.turned && active?.page?.isConnected && scroller.isConnected && scroller.clientHeight > 0) know();
    suspended = true;
    clearLanding();
    arrive(); endCarry(); cancelNeighbors(); removeIdleMeasureBox(); clearTimeout(facesTimer); facesTimer = 0; cancelAnimationFrame(told); clearTimeout(retry); clearTimeout(scrollAnimTimer); scrollAnimTimer = 0; scrollAnimActive = false;
    active?.page?.classList.remove('selecting-all');
    ro.disconnect(); above.disconnect(); window.removeEventListener('resize', onWinResize); window.removeEventListener('keydown', onUser); window.removeEventListener('pointermove', onUser); scroller.removeEventListener('pointerdown', onPointerQuiet); document.fonts.removeEventListener('loadingdone', faces);
    for (const P of pages.values()) releaseOrnaments(P);
    if (!o.beside) { document.documentElement.classList.remove('book-pages', 'book-edge'); }
  }
  function resume() {
    if (!suspended || dead) return false;
    suspended = false;
    syncRootClasses(geo);
    lie();
    document.fonts.addEventListener('loadingdone', faces);
    ro.observe(scroller); window.addEventListener('resize', onWinResize); window.addEventListener('keydown', onUser, { passive: true }); window.addEventListener('pointermove', onUser, { passive: true }); scroller.addEventListener('pointerdown', onPointerQuiet, { passive: true });
    for (const P of pages.values()) if (P.page) above.observe(P.page);
    const k = scroller.clientWidth * 1e5 + scroller.clientHeight;
    return !geo || k !== size || geo.scale !== (o.scale?.() || 1);
  }
  // How far down the page the line of a place stands, as a part of its height: a line cut at the top comes back cut just so.
  function stands(p) {
    if (type.turned || !active || p?.textId !== active.id || !scroller.isConnected || scroller.clientHeight < 1) return null;
    const y = standing(p); return y === null || y < -geo.H || y > geo.H ? null : Math.round(y / geo.H * 1e4) / 1e4;
  }

  function scanPage() {
    const P = active;
    if (!P?.blocks?.size) return 1;
    if (type.turned) {
      const cur = place();
      const hit = cur?.block ? P.blocks.get(cur.block) : null;
      if (hit?.b?.page) return Number(hit.b.page) || 1;
      const r = P.col.getBoundingClientRect();
      for (const x of P.blocks.values()) {
        if (!x.b?.page) continue;
        const q = x.el.getBoundingClientRect();
        if (q.right > r.left + 1 && q.left < r.right && q.bottom > r.top) return Number(x.b.page) || 1;
      }
      return 1;
    }
    const top = scroller.getBoundingClientRect().top + 4;
    for (const x of P.blocks.values()) {
      if (!x.b?.page) continue;
      if (x.el.getBoundingClientRect().bottom > top) return Number(x.b.page) || 1;
    }
    return 1;
  }

  function readingAnchor(preferPage = 0) {
    const hit = visibleAnchor(active, { preferProse: true, preferPage });
    return hit ? { block: hit.block, page: hit.page, kind: hit.kind } : null;
  }

  return { go, turn, turnSelecting, arrive, ending, edge, place, stands, scanPage, readingAnchor, rejoin, settle, unfold, stay, setType, reflow, resized, reveal, add, drop, swap, replaceBlock, updateChapter, suspend, resume, syncRibbon: lie, readyForMeasure, startMeasureChapter, measureChapter, startMeasureLong, removeIdleMeasureBox, poseLeaf: (u, d) => leafBed.pose(u, d), get leafStats() { return leafBed.stats; }, syncFolios: () => leafBed.sync(), progressOf: (P) => (P ? progress(P) : 0), scroller, get active() { return active; }, get sheetIndex() { return sheet; }, get leafBusy() { return leafBed.busy; }, get type() { return type; }, leadOf: (P) => facing.leadOn(P), get mate() { return facing.mate; }, get geo() { return geo; }, get fontGen() { return fontGen; }, get rtl() { return !!active && rtl(active); }, near, order, pageOf: (id) => { const P = pages.get(id); return P?.page ? P : null; },
    destroy() { dead = true; suspended = true; pointerDown = false; clearLanding(); cancelNeighbors(); removeIdleMeasureBox(); clearTimeout(facesTimer); facesTimer = 0; clearTimeout(retry); clearTimeout(scrollAnimTimer); scrollAnimTimer = 0; scrollAnimActive = false; if (!o.beside) { document.documentElement.classList.remove('book-pages', 'book-edge'); } leafBed.destroy(); endCarry(); clearTimeout(wheelTimer); ro.disconnect(); above.disconnect(); window.removeEventListener('resize', onWinResize); window.removeEventListener('keydown', onUser); window.removeEventListener('pointermove', onUser); document.fonts.removeEventListener('loadingdone', faces); scroller.removeEventListener('scroll', onScroll); scroller.removeEventListener('pointerdown', onPointerQuiet); scroller.removeEventListener('focusin', onFocus); scroller.removeEventListener('pointerdown', onTouch, true); facing.destroy(); scroller.removeEventListener('wheel', onWheel); scroller.removeEventListener('scrollend', onScrollEnd); scroller.removeEventListener('pointerdown', onPtrDown); for (const ev of ['pointerup', 'pointercancel', 'blur']) window.removeEventListener(ev, onPtrUp); for (const ev of ['pointerdown', 'touchstart']) scroller.removeEventListener(ev, onUserInterrupt); window.removeEventListener('keydown', onUserInterrupt); window.removeEventListener('keydown', onBandSelectKey, true); document.removeEventListener('selectionchange', onBandSelectionChange); cancelAnimationFrame(told); if (document.body?._lineMeasureHost) { document.body._lineMeasureHost.remove(); document.body._lineMeasureHost = null; } for (const P of pages.values()) releaseOrnaments(P); for (const c of scroller.querySelectorAll('canvas')) { c.width = 0; c.height = 0; } pages.clear(); } };
}

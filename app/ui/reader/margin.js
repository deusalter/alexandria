// Puts what stands in the margins beside the line it belongs to. On a facing-page spread, what belongs to the left page
// stands in the left margin and what belongs to the right page stands in the right one; where the text scrolls or stands
// on one page, yours and the book's notes stand on the right and agents on the left. Items never overlap. When they would be pushed far from their lines, they fold instead.
import { rangeOf, wordsIn } from './offsets.js';

const NS = 'http://www.w3.org/2000/svg';
const GAP = 14, FAR = 200, LONG = 500, FEW = 5, ROW = 12;   // as they are at 1280; on a large screen they grow with what stands there
const tall = (it) => it.el.getBoundingClientRect().height;
// How large things stand there. One that belongs to another sheet is hidden, and says 1 whatever the screen.
/** Syncs soft top/bottom scroll-fade markers on a brimmed (scrolling) margin. */
function syncBrimFade(m) {
  if (!m) return;
  const brim = m.classList.contains('brim');
  const can = brim && m.scrollHeight > m.clientHeight + 2;
  m.toggleAttribute('data-scroll-top', can && m.scrollTop > 2);
  m.toggleAttribute('data-scroll-bottom', can && m.scrollHeight - m.clientHeight - m.scrollTop > 2);
}

/** What stands beside the page is brought into sight, where its margin holds more than the page and scrolls. */
export function bring(el, { caret = false, onlyIfOut = false } = {}) {
  const m = el.parentElement; if (!m?.classList.contains('brim')) return;
  const z = m.currentCSSZoom || 1 /* of the margin that is scrolled, not of the note in it, which is drawn larger on a large screen */;
  const r = el.getBoundingClientRect(), b = m.getBoundingClientRect();
  const pad = Math.round(14 * z);
  if (onlyIfOut) {
    const sel = getSelection();
    const range = sel && sel.rangeCount && el.contains(sel.focusNode) ? sel.getRangeAt(0) : null;
    const cr = range ? (range.getClientRects()[0] || range.getBoundingClientRect()) : null;
    const hasCaret = Boolean(cr && (cr.height > 0 || cr.bottom > 0));
    if (!hasCaret) return;
    if (cr.top >= b.top && cr.bottom <= b.bottom) return;
    const over = Math.min(0, cr.top - (b.top + pad));
    const under = Math.max(0, cr.bottom - (b.bottom - pad));
    if (over || under) m.scrollTop += (over || under) / z;
    syncBrimFade(m);
    return;
  }
  if (caret && r.height > b.height - 2 * pad) {
    const sel = getSelection();
    const range = sel && sel.rangeCount && el.contains(sel.focusNode) ? sel.getRangeAt(0) : null;
    const cr = range ? (range.getClientRects()[0] || range.getBoundingClientRect()) : null;
    const hasCaret = Boolean(cr && (cr.height || cr.bottom));
    const nearEnd = !hasCaret || (r.bottom - cr.bottom) < 64 * z;
    const targetTop = hasCaret ? cr.top : r.bottom - 24 * z;
    const targetBot = nearEnd ? r.bottom : cr.bottom;
    const over = Math.min(0, targetTop - (b.top + pad));
    const under = Math.max(0, targetBot - (b.bottom - pad));
    if (over || under) m.scrollTop += (over || under) / z;
  } else {
    const over = Math.min(0, r.top - (b.top + (caret ? pad : 0)));
    const under = Math.max(0, r.bottom - (b.bottom - (caret ? pad : 0)));
    m.scrollTop += (over || (caret ? under : Math.min(under, r.top - b.top))) / z;   // while typing keep the end and Remove in sight; otherwise as much as fits from its first line
  }
  syncBrimFade(m);
}
const grown = (items) => items.find((it) => it._shown)?.el.currentCSSZoom || 1;

const placeOf = (it) => { const a = it.anchor?.startContainer || it.anchor; return a?.nodeType === 3 ? a.parentElement : a; };
/** Whether the paragraph it belongs to is folded to a line by an agent (ui/js/mind/fold.js): it goes with it. */
export const shut = (it) => !!placeOf(it)?.closest('.shut');
const topOf = (it, view = null) => {
  if (!placeOf(it)?.isConnected || shut(it)) return null;
  if (it.anchorRect) { const r = it.anchorRect(view); return r && (r.width || r.height) ? r : null; }
  const rectsOf = (x) => { const rs = x ? [...x.getClientRects()].filter((r) => r.width || r.height) : []; return rs.length ? rs : null; };
  const span = it.wholePage ? 12 : 1;
  const fromStart = Number.isInteger(it.start) && it.anchor._text && it.start >= 0 && it.start < it.anchor._text.length ? rectsOf(rangeOf(it.anchor, it.start, Math.min(it.anchor._text.length, it.start + span))) : null;
  if (view && it.wholePage) {
    const inView = (r) => r.right > view.left + 2 && r.left < view.right - 2 && r.top < view.bottom && r.bottom > view.top;
    const on = fromStart?.find(inView) || ((!fromStart || it.open) && rectsOf(it.anchor)?.find(inView));
    if (on) return on;
  }
  const rects = fromStart
    || (it.quote && it.anchor._text && rectsOf(wordsIn(it.anchor, it.quote)))
    || rectsOf(it.anchor);   // beside its words: the paragraph may have begun on the page before
  if (!rects) return null;
  return rects[0];
};

// What is folded can be opened by keyboard too.
export const fold = (it, yes) => {
  const { el } = it; el.classList.toggle('folded', yes); it._fold = yes;
  if (yes) {
    el._was ||= { role: el.getAttribute('role'), 'aria-label': el.getAttribute('aria-label') }; el.tabIndex = 0; el.setAttribute('role', 'group');
    el.setAttribute('aria-label', (it.kind === 'yours' ? 'Your note' : it.kind === 'book' ? 'The book’s note' : el.querySelector('.mk-asked')?.textContent?.trim() || el.querySelector('.who')?.textContent?.trim() || 'A note') + ', folded');
  } else {
    el.tabIndex = -1; for (const [name, was] of Object.entries(el._was || {})) { if (was === null) el.removeAttribute(name); else el.setAttribute(name, was); } el._was = null;   // what it was belongs to it, and not to what stands in its place later
  }
};

// Two that belong to one line of your page stand in the order of their words: a number is raised, and not every one as high as the next.
function inRow(list, near) {
  for (let i = 0, j; i < list.length; i = j) { for (j = i + 1; j < list.length && list[j]._anchorY - list[i]._anchorY < near;) j++; const row = list.slice(i, j); if (j - i > 1 && row.every((x) => x.from != null)) list.splice(i, j - i, ...row.sort((a, b) => a.from - b.from)); }
  return list;
}
// Labels standing in the gutter beside the text (printed page numbers, and paragraph numbers when shown).
function marginLabels(P, col, view) {
  const out = { left: [], right: [] }, page = view ? { left: view.left, right: view.right } : col;
  const take = (el, kind) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return;
    if (view && (r.bottom < view.top || r.top > view.bottom)) return;
    const item = { left: r.left, right: r.right, top: r.top, bottom: r.bottom, kind };
    if (r.left >= page.right - 2) out.right.push(item);
    else if (r.right <= page.left + 2) out.left.push(item);
  };
  if (!view && P._hasLeaves !== false && P.page.closest('.reading-host')?.classList.contains('print-pages') !== false) {
    for (const el of P.col.querySelectorAll('.leaf-no')) {
      if (getComputedStyle(el).position === 'absolute') take(el, 'leaf');
    }
  }
  if (P.page.classList.contains('numbered')) {
    const src = view && P.beyond ? P.beyond.querySelectorAll('.pn') : P.col.querySelectorAll('.pn');
    for (const el of src) take(el, 'pn');
  }
  return out;
}

// Decide "is there a rest" from real visual truncation (scrollHeight > clientHeight), never by word count.
function syncGlossRest(list, narrow) {
  if (narrow) return;
  const checks = [];
  for (const it of list) {
    const el = it.el;
    if (!el.classList.contains('gloss') || el.classList.contains('ex-sign') || el.classList.contains('under')) continue;
    const toggle = el.querySelector(':scope > .gloss-toggle');
    if (!toggle) continue;
    const gx = el.querySelector(':scope > .gx');
    const gq = el.querySelector(':scope > .gq .mk-asked');
    const expanded = el.classList.contains('is-expanded');
    const gxCut = Boolean(gx && gx.clientHeight > 0 && gx.scrollHeight > gx.clientHeight + 2);
    const gqCut = Boolean(gq && gq.clientHeight > 0 && gq.scrollHeight > gq.clientHeight + 2);
    checks.push({ el, toggle, expanded, cut: gxCut || gqCut });
  }
  for (const { el, toggle, expanded, cut } of checks) {
    if (toggle._expandable) {
      const show = expanded || cut || Boolean(toggle._alwaysHasRest);
      if (toggle.hidden === show) toggle.hidden = !show;
      if (el.classList.contains('is-cut') !== cut) el.classList.toggle('is-cut', cut);
    } else if (toggle._baseLabel != null) {
      const next = cut || toggle._alwaysRest ? 'Read the rest' : toggle._baseLabel;
      if (toggle.textContent !== next) toggle.textContent = next;
      if (el.classList.contains('is-cut') !== cut) el.classList.toggle('is-cut', cut);
    } else if (el.classList.contains('is-cut') !== cut) {
      el.classList.toggle('is-cut', cut);
    }
  }
}

const SIGNS = '◆●■◇○□';   // one for each of your notes, so that two on a page are told apart

// view: the part of the column that can be seen when pages are turned (null when it scrolls).
export function layoutMargins(P, { view = null, tethers = true, skipBook = false } = {}) {
  const body = P.body.getBoundingClientRect(), col = P.col.getBoundingClientRect();
  const scaleZ = parseFloat(getComputedStyle(P.page).getPropertyValue('--ax-scale')) || 1;
  const labels = marginLabels(P, col, view);
  // Only the notes on this side inherit its inset. Setting it on the page
  // makes the browser style the entire chapter again for each margin.
  for (const [side, prop] of [['right', '--leaf-inset-r'], ['left', '--leaf-inset-l']]) {
    const target = P[side], box = target.getBoundingClientRect();
    let val = '';
    if (labels[side].length && box.width > 0) {
      let raw = 0;
      for (const r of labels[side]) {
        const gap = Math.round((r.kind === 'pn' ? 6 : 22) * scaleZ);
        raw = Math.max(raw, side === 'right' ? r.right + gap - box.left : box.right - (r.left - gap));
      }
      const cap = Math.max(0, Math.floor(box.width - 120 * scaleZ));
      const inset = Math.min(Math.ceil(raw), cap);
      if (inset > 0) val = Math.ceil(inset / scaleZ) + 'px';
    }
    if (target.style.getPropertyValue(prop) !== val) {
      if (val) target.style.setProperty(prop, val);
      else target.style.removeProperty(prop);
    }
  }
  const height = view ? view.bottom - body.top : Infinity, all = { left: [], right: [] };
  const vh = typeof window !== 'undefined' ? window.innerHeight || 900 : 900;
  const bandRectCache = !view && P._bands?.length ? new Map() : null;
  const bandOf = (it) => {
    if (!bandRectCache) return null;
    const band = placeOf(it)?.closest?.('.blk-band');
    if (!band) return null;
    let rec = bandRectCache.get(band);
    if (!rec) {
      const meta = P._bands.find((b) => b.el === band) || null;
      rec = { band, rect: band.getBoundingClientRect(), meta };
      bandRectCache.set(band, rec);
    }
    return rec;
  };
  // read everything first, write afterwards
  for (const side of ['left', 'right']) for (const it of P.items[side]) {
    // Only a Reader leaf takes its note out of the margin. Studio still lays its notes out here.
    if ((!P.view && it.leaf) || it.el.classList.contains('under') || (skipBook && it.kind === 'book')) continue;
    let r = null;
    const bInfo = bandOf(it);
    if (bInfo && (bInfo.rect.bottom < -vh * 1.5 || bInfo.rect.top > vh * 2.5)) {
      const bi = it.block && P._blockIndex ? P._blockIndex.get(it.block) : null;
      const span = bInfo.meta ? Math.max(1, bInfo.meta.end - bInfo.meta.start) : 1;
      const frac = bInfo.meta && bi != null ? Math.max(0, Math.min(1, (bi - bInfo.meta.start) / span)) : 0.5;
      const y = bInfo.rect.top + frac * bInfo.rect.height;
      r = { left: col.left, right: col.right, top: y, bottom: y + 20, width: col.width, height: 20 };
      it._bandApprox = bInfo.band;
    } else {
      it._bandApprox = null;
      r = topOf(it, view);
    }
    it._ar = r;
    it._shown = !!r && (!view || (r.right > view.left + 2 && r.left < view.right - 2 && r.top < view.bottom && r.bottom > view.top));
    if (r && it.rise) it.el.hidden = false; it._anchorY = r ? r.top - body.top : 0; it._y = r ? (it.rise ? it.rise(r.top) : r.top) - body.top : 0; if (!it._shown) it._top = null;   // rise: one that keeps in sight as long as its words are; what stands on another sheet has no place here
    it._riseMax = !view && it.open && it.riseMax ? it.riseMax() - body.top : null;
    it._riseMin = !view && it.open && it.riseMin ? it.riseMin() - body.top : null;
    const dest = !it._shown
      ? (it.el.parentNode === P.left ? 'left' : it.el.parentNode === P.right ? 'right' : side)
      : it.fixedSide
        ? it.fixedSide
        : view?.spread
          ? (r.left < view.middle ? 'left' : 'right')
          : (it.explain ? 'left' : side);
    it._side = dest;
    all[dest].push(it);
  }
  for (const side of ['left', 'right']) for (const it of all[side]) if (it.el.parentNode !== P[side]) move(P[side], it.el);
  let no = 0, own = 0;
  const lentOf = (side) => P.items.right
    .filter((it) => it.leaf && it.el.dataset.no && it.kind === 'yours')
    .map((it) => ({ it, r: topOf(it, view) }))
    .filter(({ r }) => r && (!view?.spread || (r.left < view.middle) === (side === 'left')))
    .map(({ it, r }) => ({ y: r.top - body.top, order: it.order || 0, at: P.items.right.indexOf(it) }));
  for (const side of ['left', 'right']) {
    clearActsShift(P[side]);
    P[side]._hoverPage = P;
    if (!P[side]._hoverActs) bindHoverActs(P[side]);
    const items = all[side], off = P[side].getBoundingClientRect().top - body.top;   // the margin may begin below the body's edge
    items.forEach((it) => { if (it.el.hidden === it._shown) it.el.hidden = !it._shown; if (it._shown && it._fold) fold(it, false); it._covered = false; it.el.classList.remove('under-ask'); });
    const z = grown(items), allShown = inRow(items.filter((it) => it._shown).sort((a, b) => a._anchorY - b._anchorY || (a.order || 0) - (b.order || 0)), ROW * z), gap = GAP * z;
    // Ask stands over the left margin without pushing suggestions apart; any suggestion directly beneath it waits quietly.
    const floating = side === 'left' && allShown.some((it) => it.over) ? allShown.filter((it) => it.over || it.under) : [];
    const shown = floating.length ? allShown.filter((it) => !it.over && !it.under) : allShown;
    // A footnote longer than the page, or than most of the window, does not take the whole margin until it is asked for.
    shown.forEach((it) => { if (it.el.style.getPropertyValue('--lines')) it.el.style.removeProperty('--lines'); }); shown.filter((it) => it.kind === 'book' && !it.open && tall(it) > (view ? height - off : LONG * z)).forEach((it) => fold(it, true));
    // Beside its own lines a note needs no sign; signs stay where a narrow page keeps notes in a leaf, or if an item is forced across the spread.
    for (const it of items) if (!it._shown) { if (it.el.dataset.no) delete it.el.dataset.no; const m = it.last?.(); if (m?.dataset.no) delete m.dataset.no; }
    // One that is open in a leaf keeps its sign, and those after it theirs.
    const lent = lentOf(side); let sideOwn = 0, hasSign = false;
    const before = (it) => lent.filter((x) => (x.y - it._y || x.order - (it.order || 0) || x.at - P.items.right.indexOf(it)) < 0).length;
    for (const it of shown) if (/^(yours|back)$/.test(it.kind)) {
      const far = Boolean(view?.spread && ((it._ar.left < view.middle) !== (side === 'left')));
      if (far || (skipBook && it.kind === 'yours')) {
        it.el.dataset.no = it.kind === 'yours' ? SIGNS[(own + sideOwn++ + before(it)) % SIGNS.length] : ++no;
        hasSign = true;
        const m = it.last?.(); if (m) m.dataset.no = it.el.dataset.no;
      } else {
        if (it.el.dataset.no) delete it.el.dataset.no;
        const m = it.last?.(); if (m?.dataset.no) delete m.dataset.no;
      }
    }
    P[side].classList.toggle('signed', hasSign);
    own += sideOwn + lent.length;
    const measureList = (list) => list.forEach((it) => { it._h = tall(it); });
    const stackList = (list) => {
      let floor = -Infinity; for (const it of list) { it._top = Math.max(it._y, floor); floor = it._top + it._h + gap; }
      if (floor - gap > height) { let ceil = height; for (const it of list.toReversed()) { it._top = Math.min(it._top, ceil - it._h); ceil = it._top - gap; } }
    };
    const measure = () => measureList(shown), stack = () => stackList(shown);
    // Sync "Read the rest" toggles from real line-clamp overflow before measuring heights.
    syncGlossRest(shown, P.page.classList.contains('narrow'));
    // Each beside its line or below the one before it; at the foot of a page the last ones rise as far as they must.
    measure(); stack();
    // Too many: fold the longest of those that crowd, until everything stands near its line again. A footnote on a page has its
    // number: there it may stand anywhere, so that you can read all of it.
    // On banded scrolled chapters, do not let far off-screen approximated items trigger full-margin folding.
    const crowdPool = bandRectCache ? shown.filter((it) => !it._bandApprox) : shown;
    const pastFoot = () => !view && crowdPool.some((it) => it._riseMax != null && it._top + it._h > it._riseMax && it._y + it._h <= it._riseMax + 4);
    const crowded = () => (view && crowdPool.length && crowdPool[0]._top < Math.min(off, crowdPool[0]._y))
      || crowdPool.some((it) => !(view && it.kind === 'book') && Math.abs(it._top - it._y) > FAR * z)
      || pastFoot();
    if (crowded()) {
      // All are folded and measured in one step, and those that need not be are opened again: one after the other, 300 notes take a tenth of a second.
      const may = crowdPool.filter((x) => x.fold !== false && !x._fold && !x.el.contains(document.activeElement) && !x.open).sort((a, b) => b._h - a._h), whole = may.map((it) => it._h); may.forEach((it) => fold(it, true)); const low = may.map(tall);
      let n = 0; do { if (n < may.length) may[n]._h = low[n]; stack(); } while (++n < may.length && crowded());
      may.filter((it, i) => i >= n || whole[i] - low[i] < 12 * z).forEach((it) => fold(it, false));   // a short one folds away nothing: it would only look cut
      measureList(crowdPool); stack();
    }
    // If an open scrolled note was still pushed below the foot by short resting items above it, lift it above the foot without scrolling the book.
    if (!view) {
      for (let i = shown.length - 1; i >= 0; i--) {
        const it = shown[i];
        if (it._riseMax == null || it._top + it._h <= it._riseMax || it._y + it._h > it._riseMax + 4) continue;
        const floorMin = it._riseMin != null ? it._riseMin : off;
        const target = Math.max(floorMin, it._riseMax - it._h);
        if (target < it._top) {
          it._top = target;
          let ceil = it._top - gap;
          for (let j = i - 1; j >= 0; j--) {
            if (shown[j]._top + shown[j]._h <= ceil) break;
            shown[j]._top = ceil - shown[j]._h;
            ceil = shown[j]._top - gap;
          }
        }
      }
    }
    // A footnote that is folded still says as much as there is room for, in whole lines. On a page the others rise for it as far
    // as they may; where the text scrolls they stay where they are.
    const tops = () => shown.map((x) => Math.round(x._top)).join();
    for (const it of shown) if (it.kind === 'book' && it._fold) {
      const row = parseFloat(getComputedStyle(it.el).lineHeight) * z, all = Math.round(it.el.scrollHeight * z / row), most = Math.min(all, view ? all : Math.floor(LONG * z / row)), was = tops(); let n = FEW;
      while (n < most) { it._h = (n + 1) * row; stack(); if (crowded() || (!view && tops() !== was)) break; n++; } it._h = Math.min(n, all) * row; stack(); if (n >= all) fold(it, false); else it.el.style.setProperty('--lines', n);
    }
    // More than the page holds: they follow each other from its top, and this margin scrolls.
    const brim = !!view && shown.reduce((n, it) => n + it._h + gap, -gap) > height - off; P[side].classList.toggle('brim', brim);
    if (brim && P[side]._first !== shown[0]) P[side].scrollTop = 0; P[side]._first = shown[0];   // another page’s begin at the first of them
    if (brim) { let y = shown.length === 1 && shown[0].open ? Math.max(off, Math.min(shown[0]._y, height - 120)) : off; for (const it of shown) { it._top = y; y += it._h + gap; } }
    if (floating.length) {
      measureList(floating); stackList(floating);
      for (const it of shown) {
        const covered = floating.some((f) => it._top < f._top + f._h + gap && it._top + it._h + gap > f._top);
        if (covered) { it._covered = true; it.el.classList.add('under-ask'); }
      }
      for (const it of floating) { const nextTop = Math.round(it._top - off) / z + 'px'; if (it.el.style.top !== nextTop) it.el.style.top = nextTop; }
    }
    for (const it of shown) { const nextTop = Math.round(it._top - off) / z + 'px'; if (it.el.style.top !== nextTop) it.el.style.top = nextTop; }
    if (brim && !P[side]._draws) { P[side]._draws = true; P[side].addEventListener('scroll', () => { syncBrimFade(P[side]); if (P[side].classList.contains('brim')) P._drawn?.(); }, { passive: true }); }
    syncBrimFade(P[side]);
    P[side].classList.toggle('empty', !allShown.length);
    if (P[side]._hoverActive?.isConnected && P[side]._hoverActive.parentElement === P[side] && P[side]._hoverActive.matches(':hover')) {
      syncHoverActs(P[side], P[side]._hoverActive, { redraw: false });
    }
  }
  if (!view) {
    const need = Math.round(Math.max(0, ...[...P.items.left, ...P.items.right].filter((i) => i._shown).map((i) => i._top + i._h)) + 64);
    if (Math.abs(need - (P._bodyMinH || 0)) > 2) {
      P._bodyMinH = need;
      P.body.style.minHeight = need + 'px'; // not only when the text is shorter: grown, its column is as tall as this, and would seem to need nothing
    }
  } else if (P._bodyMinH) { P._bodyMinH = 0; P.body.style.minHeight = ''; }
  P._drawn = () => drawTethers(P, body, col, view, grown([...P.items.left, ...P.items.right].filter((it) => !it.el.classList.contains('under'))));
  if (tethers) P._drawn();
}

/** Updates only margin items whose banded anchor just came near the viewport, avoiding full-margin relayout and furniture redraws while scrolling. */
export function settleNearMargins(P) {
  if (!P?._bands?.length || !P.page?.isConnected) return false;
  const vh = typeof window !== 'undefined' ? window.innerHeight || 900 : 900;
  const nearBands = new Set();
  for (const side of ['left', 'right']) {
    for (const it of P.items[side]) {
      const band = it._bandApprox;
      if (!band || nearBands.has(band)) continue;
      const br = band.getBoundingClientRect();
      if (br.bottom >= -vh * 1.5 && br.top <= vh * 2.5) nearBands.add(band);
    }
  }
  if (!nearBands.size) return false;
  const bodyTop = P.body.getBoundingClientRect().top;
  let movedTether = false;
  for (const side of ['left', 'right']) {
    const list = P.items[side];
    if (!list.length) continue;
    const off = P[side].getBoundingClientRect().top - bodyTop;
    const z = grown(list);
    const gap = GAP * z;
    const touched = [];
    for (const it of list) {
      if (!it._bandApprox || !nearBands.has(it._bandApprox)) continue;
      if (it.el.classList.contains('under') || it.leaf) continue;
      it._bandApprox = null;
      const r = topOf(it, null);
      if (!r) continue;
      it._ar = r;
      it._shown = true;
      it._anchorY = r.top - bodyTop;
      it._y = (it.rise ? it.rise(r.top) : r.top) - bodyTop;
      touched.push(it);
    }
    if (!touched.length) continue;
    syncGlossRest(touched, P.page.classList.contains('narrow'));
    for (const it of touched) it._h = tall(it);
    touched.sort((a, b) => a._anchorY - b._anchorY || (a.order || 0) - (b.order || 0));
    let floor = -Infinity;
    for (const it of touched) {
      it._top = Math.max(it._y, floor);
      floor = it._top + it._h + gap;
      const nextTop = Math.round(it._top - off) / z + 'px';
      if (it.el.style.top !== nextTop) {
        it.el.style.top = nextTop;
        if (side === 'left' || /^(yours|back)$/.test(it.kind)) movedTether = true;
      }
    }
  }
  if (movedTether) P._drawn?.();
  return true;
}

function drawTethers(P, body, col, view, z) {
  const svg = P.tethers;
  if (svg.childNodes.length) svg.replaceChildren();
  for (const e of P.col.querySelectorAll('.blk.told')) e.classList.remove('told');
  const bw = String(body.width), bh = String(body.height);
  if (svg.getAttribute('width') !== bw) svg.setAttribute('width', bw);
  if (svg.getAttribute('height') !== bh) svg.setAttribute('height', bh);
  const labels = marginLabels(P, col, view);
  const line = (x1, y1, x2, y2, cls, mx = (x1 + x2) / 2) => { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`); p.setAttribute('class', 'tether ' + cls); svg.append(p); };
  const route = (side, textX, textY, itemX, itemY) => {
    const list = labels[side], pad = 4;
    let tx = textX, mx = (textX + itemX) / 2;
    const loY = Math.min(textY, itemY) - pad, hiY = Math.max(textY, itemY) + pad;
    for (const r of list) {
      const t = r.top - body.top, b = r.bottom - body.top;
      if (b < loY || t > hiY) continue;
      const l = r.left - body.left, ri = r.right - body.left;
      if (side === 'right') {
        if (textY >= t - pad && textY <= b + pad) tx = Math.max(tx, ri + 6);
        else if (mx <= ri + 6 && itemX > ri + 8) mx = Math.max(mx, ri + 8);
      } else {
        if (textY >= t - pad && textY <= b + pad) tx = Math.min(tx, l - 6);
        else if (mx >= l - 6 && itemX < l - 8) mx = Math.min(mx, l - 8);
      }
    }
    if (side === 'right') {
      if (itemX - tx < 4) tx = itemX - 4;
      mx = Math.max(tx, Math.min(itemX, Math.max(mx, (tx + itemX) / 2)));
    } else {
      if (tx - itemX < 4) tx = itemX + 4;
      mx = Math.min(tx, Math.max(itemX, Math.min(mx, (tx + itemX) / 2)));
    }
    return { tx, mx };
  };
  const page = view ? { left: view.left, right: view.right } : col, from = new Map([...P.items.left, ...P.items.right].filter((it) => it._shown).map((it) => [it, it.el.getBoundingClientRect()]));   // read before anything is drawn
  // The number of what stands across the other page, before the paragraph it is about.
  const number = (it, no, cls) => {
    const block = it.anchor?.closest?.('.blk') || P.blocks.get(it.block)?.el, blockId = it.block || block?.dataset?.block || null, box = [...(block?.getClientRects() || [])].find((x) => x.left <= it._ar.left + 1 && x.right >= it._ar.left) || it._ar, back = !!block?.matches(':dir(rtl)'); block?.classList.add('told');
    const t = document.createElementNS(NS, 'text'); t.setAttribute('class', 'no ' + cls + (back ? ' back' : '')); t.setAttribute('x', back ? box.right - body.left + 10 : box.left - body.left - 10);   // where the paragraph begins
    t._y = it._ar.top - body.top + Math.min(it._ar.height, row) * .62; t.setAttribute('y', t._y); t.textContent = [...svg.querySelectorAll('text')].filter((x) => blockId && x._b === blockId && Math.abs(x._y - t._y) < row / 2).map((x) => (x.textContent && x.remove(), x.textContent)).concat(no).join(' '); t._b = blockId; svg.append(t);
  };
  const row = parseFloat(getComputedStyle(P.col).lineHeight) || 30;
  // In a margin that scrolls a line leads to what can be seen of it.
  const edge = Object.fromEntries(['left', 'right'].map((s) => [s, P[s].classList.contains('brim') && P[s].getBoundingClientRect()])), high = (it, s) => (edge[s] ? from.get(it).top - body.top : it._top + (it.el._actsShift || 0)), away = (it, s) => edge[s] && (from.get(it).top < edge[s].top - 6 || from.get(it).top + 20 * z > edge[s].bottom);
  for (const it of P.items.right) {
    if (!it._shown || !/^(yours|back)$/.test(it.kind) || (!view && !it.open && it._top - it._y > FAR * z)) continue;   // so far from its words, among so many, a line leads nowhere
    const side = it.el.parentNode === P.left ? 'left' : it.el.parentNode === P.right ? 'right' : null;
    if (!side) continue;
    const far = Boolean(view?.spread && ((it._ar.left < view.middle) !== (side === 'left')));
    if (far) { if (it.kind === 'back') number(it, it.el.dataset.no, 'you'); continue; }
    if (!away(it, side)) {
      const box = from.get(it), y1 = it._ar.top - body.top + it._ar.height / 2, y2 = high(it, side) + 11 * z;
      const cls = (it.kind === 'back' ? 'back' : 'you') + ' on-' + side;
      if (side === 'right') {
        const x2 = box.left - body.left - 6;
        const { tx, mx } = route('right', page.right - body.left + 8, y1, x2, y2);
        line(tx, y1, x2, y2, cls, mx);
      } else {
        const x1 = box.right - body.left + 6;
        const { tx, mx } = route('left', page.left - body.left - 8, y1, x1, y2);
        line(x1, y2, tx, y1, cls, mx);
      }
    }
  }
  let no = 0;
  for (const it of P.items.left) if (!it._shown || it._covered) it.el.querySelector('.who-no')?.remove();
  for (const it of P.items.left.filter((x) => x._shown && !x._covered).sort((a, b) => a._y - b._y)) {
    const side = it.el.parentNode === P.left ? 'left' : it.el.parentNode === P.right ? 'right' : null;
    if (!side) continue;
    const who = it.el.querySelector('.who'), far = Boolean(view?.spread && ((it._ar.left < view.middle) !== (side === 'left')));
    let mark = who?.querySelector('.who-no');
    if (who) { if (far) { if (!mark) who.append(mark = Object.assign(document.createElement('span'), { className: 'who-no' })); mark.textContent = ++no; } else mark?.remove(); }
    if (far) { number(it, no, 'a-' + (it.agent || '')); continue; }
    // A comparison points to the sentence under inspection without moving its list.
    const target = it.tether ? it.tether() : it._ar;
    if (target && !it.under && !away(it, side)) {
      const box = from.get(it), cls = 'agent a-' + (it.agent || '') + ' on-' + side;
      if (side === 'left') {
        const x1 = box.right - body.left + 6, y1 = high(it, 'left') + 12 * z, y2 = target.top - body.top + 12;
        const { tx, mx } = route('left', page.left - body.left - 8, y2, x1, y1);
        line(x1, y1, tx, y2, cls, mx);
      } else {
        const y1 = target.top - body.top + 12, x2 = box.left - body.left - 6, y2 = high(it, 'right') + 12 * z;
        const { tx, mx } = route('right', page.right - body.left + 8, y1, x2, y2);
        line(tx, y1, x2, y2, cls, mx);
      }
    }
  }
}

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function clearActsShift(margin) {
  const shifted = margin._actsShifted;
  if (!shifted || !shifted.size) return false;
  for (const el of shifted) {
    el.style.translate = '';
    el.style.transition = '';
    el._actsShift = 0;
  }
  shifted.clear();
  return true;
}

function syncHoverActs(margin, hovered, { redraw = true } = {}) {
  const heldShift = hovered && !hovered.hidden ? (hovered._actsShift || 0) : 0;
  const shifted = margin._actsShifted || (margin._actsShifted = new Set());
  const motion = reducedMotion() ? '' : 'translate var(--m-1, 140ms) var(--ease, ease)';
  // When moving the pointer down onto an already-shifted note, hold its current shift so it stays still under the pointer.
  if (!hovered || hovered.hidden) {
    const had = clearActsShift(margin);
    if (had && redraw) margin._hoverPage?._drawn?.();
    return;
  }
  const prevShifted = new Map([...shifted].map((el) => [el, el._actsShift || 0]));
  const had = clearActsShift(margin);
  const z = hovered.currentCSSZoom || 1;
  if (heldShift > 0) {
    hovered._actsShift = heldShift;
    hovered.style.transition = '';
    hovered.style.translate = `0 ${Math.ceil(heldShift / z)}px`;
    shifted.add(hovered);
  }
  const hr = hovered.getBoundingClientRect();
  const hTop = hr.top;
  const acts = !hovered.classList.contains('folded') && !hovered.matches(':focus-within, .held')
    ? hovered.querySelector(':scope > .note-acts, :scope > .cf-acts')
    : null;
  const cs = acts ? getComputedStyle(acts) : null;
  const ar = acts && cs.display !== 'none' && cs.position === 'absolute' ? acts.getBoundingClientRect() : null;
  const hasActs = Boolean(ar && ar.height >= 1 && ar.width >= 1);
  if (!hasActs && heldShift <= 0) {
    if (had && redraw) margin._hoverPage?._drawn?.();
    return;
  }
  const gap = Math.round(6 * z);
  const sibGap = Math.round(GAP * z);
  const sibs = [...margin.children]
    .filter((el) => el !== hovered && !el.hidden)
    .map((el) => {
      const r = el.getBoundingClientRect();
      return { el, top: r.top, bottom: r.bottom, height: r.height, prev: prevShifted.get(el) || 0 };
    })
    .filter((s) => s.height > 0 && s.top >= hTop - heldShift - 1)
    .sort((a, b) => a.top - b.top);
  let floor = hasActs ? Math.max(ar.bottom + gap, hr.bottom + sibGap) : hr.bottom + sibGap;
  for (const s of sibs) {
    const need = Math.max(s.top < floor ? floor - s.top : 0, heldShift > 0 ? Math.min(s.prev, heldShift) : 0);
    if (need > 0.5) {
      s.el._actsShift = need;
      if (motion) s.el.style.transition = motion;
      s.el.style.translate = `0 ${Math.ceil(need / (s.el.currentCSSZoom || 1))}px`;
      shifted.add(s.el);
      floor = Math.max(floor, s.bottom + need + sibGap);
    } else if (!heldShift) {
      break;
    }
  }
  if ((had || shifted.size) && redraw) margin._hoverPage?._drawn?.();
}

function bindHoverActs(margin) {
  if (margin._hoverActs) return;
  margin._hoverActs = true;
  margin.addEventListener('pointerover', (e) => {
    const item = e.target.closest?.('.note, .cf');
    const hit = item && item.parentElement === margin ? item : null;
    if (hit === margin._hoverActive) return;
    margin._hoverActive = hit;
    syncHoverActs(margin, hit);
  });
  margin.addEventListener('pointerleave', () => {
    if (!margin._hoverActive) return;
    margin._hoverActive = null;
    if (clearActsShift(margin)) margin._hoverPage?._drawn?.();
  });
}

/** Moves what stands beside the text without taking it off the page: a note you are writing in is not left by it, and keeps the caret. */
export function move(into, el, before = null) {
  const on = el.contains(document.activeElement) && document.activeElement, sel = getSelection(), caret = on && on.contains(sel.anchorNode) && [sel.anchorNode, sel.anchorOffset, sel.focusNode, sel.focusOffset];
  try { into.moveBefore(el, before); } catch { into.insertBefore(el, before); }
  if (!on) return;
  if (document.activeElement !== on) on.focus({ preventScroll: true });
  // The browser forgets at a move that what has the keyboard is in here (:focus-within), so it is written down until you leave.
  if (!el.classList.contains('held')) { el.classList.add('held'); const left = (e) => { if (el.contains(e.relatedTarget)) return; el.classList.remove('held'); el.removeEventListener('focusout', left); }; el.addEventListener('focusout', left); }
  if (caret) sel.setBaseAndExtent(...caret);
}

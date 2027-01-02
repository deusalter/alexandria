/* One floating leaf at the chosen words: under them or above them, on their page, never over them.
   Shared by word lookup, quick questions, and Explain. Styled in css/pieces.css. */
import { on } from './bus.js';
import { keyed } from './commands.js';
import { h } from './dom.js';
import { headSpace } from './head-space.js';
import { endPress } from './overlay.js';

const GAP = 10;
const EDGE = 12;
const COMPACT_W = 340;   // minimum readable card width (at scale 1); outer margins narrower than this never squeeze a card
const EXPANDED_W = 420;  // upper bound of the comfortable 340-420 px reading measure
const MIN_W = 240;       // fallback floor only when the whole viewport/pane is narrower than COMPACT_W
const MIN_H = 96;
const COMFORT_H = 320; // question + at least six lines of answer + last row (at scale 1)
const activeByHost = new WeakMap();
const leavingByHost = new WeakMap();

/** Visible prose and chapter-head rectangles in the open Reader columns so cards use wide margins or free space cleanly. */
function defaultReadingRects() {
  const cols = [...document.querySelectorAll('.book:not(.off) .column')];
  if (!cols.length) return [];
  const out = [];
  for (const col of cols) {
    const cr = col.getBoundingClientRect();
    const left = Math.max(0, cr.left), right = Math.min(innerWidth, cr.right);
    const top = Math.max(0, cr.top), bottom = Math.min(innerHeight, cr.bottom);
    if (right - left < 8 || bottom - top < 8) continue;
    for (const el of col.querySelectorAll('[data-block], .text-head')) {
      if (el.matches('.shut')) continue;
      for (const r of el.getClientRects()) {
        if (r.width > 4 && r.height > 4 && r.right > left + 1 && r.left < right - 1 && r.bottom > top + 1 && r.top < bottom - 1) {
          const l = Math.max(left, r.left), ri = Math.min(right, r.right);
          const t = Math.max(top, r.top), b = Math.min(bottom, r.bottom);
          if (ri - l > 4 && b - t > 4) out.push({ left: l, right: ri, top: t, bottom: b, width: ri - l, height: b - t });
        }
      }
    }
  }
  return out;
}

/** Resolves an anchor or bounds argument (DOMRect, Element, Range, or function returning one) into a viewport rect. */
function rectOf(target) {
  const v = typeof target === 'function' ? target() : target;
  if (!v) return null;
  if (typeof v.getBoundingClientRect === 'function') {
    const r = v.getBoundingClientRect();
    return (r.width || r.height) ? r : null;
  }
  if (typeof v.left === 'number' && typeof v.top === 'number') {
    const width = v.width ?? Math.max(0, (v.right ?? v.left) - v.left);
    const height = v.height ?? Math.max(0, (v.bottom ?? v.top) - v.top);
    return { left: v.left, top: v.top, right: v.right ?? v.left + width, bottom: v.bottom ?? v.top + height, width, height };
  }
  return null;
}

const scaleOf = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ax-scale')) || 1;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const asNodes = (v) => (v == null ? [] : Array.isArray(v) ? v.filter((x) => x != null && x !== false) : [v]);

/**
 * Opens one leaf anchored at the chosen words.
 *
 * Options:
 *   host          where the element is mounted (default document.body)
 *   anchor        DOMRect | Element | Range | () => ... of the chosen words (null centers calmly)
 *   bounds        DOMRect | Element | () => ... of the page column / safe region (stays on that page)
 *   label         aria-label of the dialog
 *   className     extra classes for the leaf element
 *   agent         optional agent id ('claude' | 'codex' | 'antigravity') for its ink hairline
 *   head          initial node(s) in the top bar beside the × close button
 *   body          initial node(s) in the scrollable body
 *   foot          initial node(s) in the pinned bottom row (hidden while empty)
 *   width         preferred width in px (at scale 1; scaled automatically)
 *   maxHeight     optional max height in px (defaults to min(60vh, available room on chosen side))
 *   focus         true (focus body/leaf) | Element | false
 *   from          element to return focus to on keyboard/button close (default document.activeElement)
 *   coexist       when true, does not auto-close another open leaf on the same host (default false: one leaf at a time)
 *   ignoreOutside (target) => boolean; pointerdown on matching targets does not close the leaf
 *   onKey         (e) => boolean; runs BEFORE built-in Escape handling; return true or preventDefault to keep open
 *   onClose       ({ reason, outside, leaving, from }) => void
 */
export function openLeaf(o = {}) {
  const host = o.host || document.body;
  if (!o.coexist) {
    const prior = activeByHost.get(host);
    if (prior && prior.open) prior.close({ reason: 'replaced', leaving: true, immediate: true });
    leavingByHost.get(host)?.();
  }
  const from = o.from !== undefined ? o.from : document.activeElement;
  let isOpen = true, expanded = false, dragged = false, chosenSide = null, sideLocked = false, dragPos = null;
  const asideItems = new Set();

  function restoreAside() {
    for (const item of asideItems) {
      item.classList.remove('leaf-aside', 'leaf-shifted');
      item.style.removeProperty('--leaf-dy');
    }
    asideItems.clear();
  }

  const isFocusedItem = (node) => Boolean(
    node && (node === document.activeElement || node.contains(document.activeElement) || node.matches?.(':focus-within, .held'))
  );

  function focusedMarginItem() {
    const ae = document.activeElement;
    if (!ae || el.contains(ae)) return null;
    const item = ae.closest?.('.book .margin > *');
    if (!item || item.hidden || item === el || item.contains(el)) return null;
    return item;
  }

  let dodgedForFocus = false;

  function dodgeFocusedMargin(focused) {
    if (!isOpen || !el.isConnected || el.hidden || dragged || !focused?.isConnected) return false;
    const fr = focused.getBoundingClientRect();
    const lr = el.getBoundingClientRect();
    if (fr.width <= 0 || fr.height <= 0 || lr.width <= 0 || lr.height <= 0) return false;
    const sc = scaleOf();
    const gap = Math.round(12 * sc);
    const overlaps = !(lr.bottom + gap <= fr.top || lr.top >= fr.bottom + gap || lr.right + gap <= fr.left || lr.left >= fr.right + gap);
    if (!overlaps) return false;

    const vp = viewportEdges();
    const box = safeBounds();
    const boxH = box.bottom - box.top;
    const vhCap = o.fullHeight ? boxH : (o.maxHeight ? o.maxHeight * sc : Math.round(innerHeight * 0.6));
    const fullCap = Math.max(MIN_H, Math.min(vhCap, boxH));
    const minBand = Math.min(lr.height, Math.round(180 * sc));

    // 1. Stay in the same margin below or above the focused note when there is comfortable room.
    const sameTopFloor = clearCornerTop(lr.left, lr.width, box.top);
    const belowTop = Math.max(sameTopFloor, fr.bottom + gap);
    const belowRoom = box.bottom - belowTop;
    const aboveBot = fr.top - gap;
    const aboveRoom = aboveBot - sameTopFloor;
    if (Math.max(belowRoom, aboveRoom) >= minBand) {
      const useBelow = belowRoom >= lr.height || belowRoom >= aboveRoom;
      const room = Math.floor(useBelow ? belowRoom : aboveRoom);
      const snapped = applyMaxHeight(Math.min(fullCap, room), sc);
      const actualH = Math.min(el.offsetHeight || lr.height, snapped);
      const y = useBelow
        ? Math.round(clamp(belowTop, sameTopFloor, Math.max(sameTopFloor, box.bottom - actualH)))
        : Math.round(clamp(aboveBot - actualH, sameTopFloor, Math.max(sameTopFloor, box.bottom - actualH)));
      el.style.top = y + 'px';
      dodgedForFocus = true;
      syncScrollFade();
      syncMarginAside({ noDodge: true });
      return true;
    }

    // 2. Otherwise move to the opposite outer margin (or facing page on narrow spreads, or beside the margin in scrolled mode).
    const margin = focused.closest('.margin');
    const onLeft = Boolean(margin?.classList.contains('left'));
    const book = margin?.closest('.book') || document.querySelector('.book');
    const col = book?.querySelector('.column');
    const colRect = col?.getBoundingClientRect();
    const turning = document.querySelector('.reading-host.turning');
    const spread = turning?.querySelector('.book.turned.spread:not(.off)');
    const hRect = spread ? turning.getBoundingClientRect() : null;
    const isSpread = Boolean(hRect && hRect.width >= 2 * MIN_W + 4 * EDGE);
    const readableW = COMPACT_W;
    const baseW = o.width
      ? clamp(o.width, COMPACT_W, EXPANDED_W)
      : (expanded ? EXPANDED_W : COMPACT_W);
    const prefW = clamp(Math.round(baseW * Math.min(1.12, Math.max(1, sc))), COMPACT_W, EXPANDED_W);

    let destL = 0, destR = 0;
    if (colRect) {
      const oppL = onLeft ? colRect.right + gap : vp.left;
      const oppR = onLeft ? vp.right : colRect.left - gap;
      if (oppR - oppL >= readableW) {
        destL = oppL; destR = oppR;
      }
    }
    if (destR - destL < MIN_W && isSpread && hRect) {
      const mid = hRect.left + hRect.width / 2;
      const fL = onLeft ? mid + EDGE : Math.max(vp.left, hRect.left + EDGE);
      const fR = onLeft ? Math.min(vp.right, hRect.right - EDGE) : mid - EDGE;
      if (fR - fL >= MIN_W) { destL = fL; destR = fR; }
    }
    if (destR - destL < MIN_W) {
      destL = onLeft ? Math.min(vp.right - MIN_W, fr.right + gap) : vp.left;
      destR = onLeft ? vp.right : Math.max(vp.left + MIN_W, fr.left - gap);
    }

    const availW = Math.max(MIN_W, destR - destL);
    const mw = Math.round(clamp(prefW, Math.min(readableW, availW), availW));
    el.classList.toggle('is-narrow', mw < 270);
    el.style.width = mw + 'px';
    const x = onLeft ? Math.round(clamp(destL, vp.left, vp.right - mw)) : Math.round(clamp(destR - mw, vp.left, vp.right - mw));
    const destTopFloor = clearCornerTop(x, mw, box.top);
    const snapped = applyMaxHeight(Math.min(fullCap, Math.max(MIN_H, box.bottom - destTopFloor)), sc);
    const actualH = Math.min(el.offsetHeight || lr.height, snapped);
    const y = Math.round(clamp(fr.top, destTopFloor, Math.max(destTopFloor, box.bottom - actualH)));
    el.style.left = x + 'px';
    el.style.top = y + 'px';
    dodgedForFocus = true;
    syncScrollFade();
    syncMarginAside({ noDodge: true });
    return true;
  }

  function syncMarginAside({ noDodge = false } = {}) {
    restoreAside();
    if (!isOpen || !el.isConnected || el.hidden) return;
    if (!noDodge) {
      const focused = focusedMarginItem();
      if (focused && dodgeFocusedMargin(focused)) return;
    }
    const lr = el.getBoundingClientRect();
    if (lr.width <= 0 || lr.height <= 0) return;
    const pad = 10;
    const foot = document.querySelector('.reading-host .read-foot');
    const footRect = foot && !foot.hidden && !document.body.classList.contains('book-away') ? foot.getBoundingClientRect() : null;
    const footTop = footRect && footRect.height > 0 ? footRect.top - 10 : innerHeight - 12;
    for (const margin of document.querySelectorAll('.book .margin')) {
      const mr = margin.getBoundingClientRect();
      if (mr.width <= 0 && !margin.children.length) continue;
      if (mr.width > 0 && (mr.left >= lr.right + pad || mr.right <= lr.left - pad)) continue;
      const kids = [...margin.children]
        .filter((c) => !c.hidden && c !== el && !c.contains(el) && !c.classList.contains('is-sign-open') && !c.matches('.dlg, .ex-card') && !isFocusedItem(c))
        .map((c) => ({ el: c, r: c.getBoundingClientRect() }))
        .filter(({ r }) => r.width > 0 && r.height > 0 && r.left < lr.right + pad && r.right > lr.left - pad)
        .sort((a, b) => a.r.top - b.r.top);
      if (!kids.length) continue;
      const hitIndices = [];
      for (let i = 0; i < kids.length; i++) {
        const { r } = kids[i];
        if (r.top < lr.bottom + pad && r.bottom > lr.top - pad) hitIndices.push(i);
      }
      if (!hitIndices.length) continue;
      // Try shifting overlapping items (and any below them) cleanly beneath the leaf if the stack still fits above the foot.
      const firstHit = hitIndices[0];
      let cursor = lr.bottom + 12;
      const plan = [];
      let fits = true;
      for (let i = firstHit; i < kids.length; i++) {
        const k = kids[i];
        const nextTop = Math.max(k.r.top, cursor);
        if (nextTop + k.r.height > footTop) { fits = false; break; }
        if (nextTop > k.r.top + 0.5) plan.push({ el: k.el, dy: nextTop - k.r.top });
        cursor = nextTop + k.r.height + 10;
      }
      if (fits && plan.length) {
        for (const p of plan) {
          const z = p.el.currentCSSZoom || 1;
          p.el.style.setProperty('--leaf-dy', Math.round(p.dy / z) + 'px');
          p.el.classList.add('leaf-shifted');
          asideItems.add(p.el);
        }
      } else {
        for (const i of hitIndices) {
          const item = kids[i].el;
          item.classList.add('leaf-aside');
          asideItems.add(item);
        }
      }
    }
  }

  const titleEl = h('div', { class: 'lf-title' });
  const closeBtn = h('button', {
    type: 'button',
    class: 'lf-close pp-close',
    'aria-label': 'Close',
    ...keyed('Esc', 'Close'),
    onclick: () => close({ reason: 'button' }),
  }, '×');
  const headEl = h('div', { class: 'lf-head' }, titleEl, closeBtn);
  const bodyEl = h('div', { class: 'lf-body', tabindex: '-1' });
  const footEl = h('div', { class: 'lf-foot', hidden: true });
  const el = h('aside', {
    class: ['at-leaf', 'even', o.className || ''].filter(Boolean).join(' '),
    role: 'dialog',
    'aria-label': o.label || 'Note',
    tabindex: '-1',
  }, headEl, bodyEl, footEl);

  if (o.agent) el.dataset.agent = o.agent;

  const setHead = (...kids) => {
    titleEl.replaceChildren(...kids.flatMap(asNodes));
    el.classList.toggle('lf-untitled', !titleEl.hasChildNodes());
  };
  const setBody = (...kids) => { bodyEl.replaceChildren(...kids.flatMap(asNodes)); };
  const setFoot = (...kids) => {
    const nodes = kids.flatMap(asNodes);
    footEl.replaceChildren(...nodes);
    footEl.hidden = nodes.length === 0;
  };
  const setAgent = (id) => {
    if (id) el.dataset.agent = id;
    else delete el.dataset.agent;
  };

  const scroller = () => (o.scrollSelector && el.querySelector(o.scrollSelector)) || bodyEl;

  function syncScrollFade() {
    if (!isOpen || !el.isConnected) return;
    const scEl = scroller();
    if (!scEl) return;
    const canScroll = scEl.scrollHeight > scEl.clientHeight + 2;
    scEl.toggleAttribute('data-scroll-top', canScroll && scEl.scrollTop > 2);
    scEl.toggleAttribute('data-scroll-bottom', canScroll && scEl.scrollHeight - scEl.clientHeight - scEl.scrollTop > 2);
  }

  /** When overflowing, snap max-height down so the scrolling edge ends cleanly on a whole entry or line instead of slicing a line in half. */
  function snapToWhole(cap, sc) {
    const scEl = scroller();
    if (!scEl || scEl.scrollHeight <= scEl.clientHeight + 2) return cap;
    const scRect = scEl.getBoundingClientRect();
    const maxH = scEl.clientHeight;
    if (maxH <= 0) return cap;
    const chromeH = Math.max(0, el.offsetHeight - maxH);

    if (o.snapSelector && expanded) {
      const items = [...scEl.querySelectorAll(o.snapSelector)];
      if (items.length >= 2) {
        let lastWholeBottom = 0;
        let cutEntry = null;
        for (const item of items) {
          const r = item.getBoundingClientRect();
          const top = r.top - scRect.top + scEl.scrollTop;
          const bottom = r.bottom - scRect.top + scEl.scrollTop;
          if (bottom <= maxH + 1) {
            lastWholeBottom = bottom;
          } else if (top < maxH - 1) {
            cutEntry = { item, top };
            break;
          } else {
            break;
          }
        }
        if (cutEntry && lastWholeBottom >= Math.min(120 * sc, maxH * 0.45)) {
          const padBottom = parseFloat(getComputedStyle(scEl).paddingBottom) || 0;
          const cutPadTop = parseFloat(getComputedStyle(cutEntry.item).paddingTop) || 0;
          const wantH = Math.min(maxH, Math.max(lastWholeBottom + padBottom, cutEntry.top + Math.max(0, cutPadTop - 2)));
          return Math.max(MIN_H, Math.min(cap, Math.floor(chromeH + wantH)));
        }
      }
    }

    if (!o.snapLines) return cap;
    const range = document.createRange();
    const walk = document.createTreeWalker(scEl, NodeFilter.SHOW_TEXT);
    let lastWholeBottom = 0;
    let cutLineTop = Infinity;
    while (walk.nextNode()) {
      const node = walk.currentNode;
      if (!node.nodeValue || !node.nodeValue.trim()) continue;
      range.selectNodeContents(node);
      for (const box of range.getClientRects()) {
        if (box.height < 4 || box.width < 1) continue;
        const top = box.top - scRect.top;
        const bottom = box.bottom - scRect.top;
        if (bottom > 0 && bottom <= maxH + 0.5) {
          if (bottom > lastWholeBottom) lastWholeBottom = bottom;
        } else if (top < maxH - 0.5 && bottom > maxH + 0.5) {
          if (top < cutLineTop) cutLineTop = top;
        }
      }
    }
    if (!Number.isFinite(cutLineTop) || lastWholeBottom < Math.min(80 * sc, maxH * 0.35)) return cap;
    const wantH = Math.min(maxH, Math.floor(Math.min(cutLineTop - 1, lastWholeBottom + 3)));
    if (wantH >= maxH) return cap;
    return Math.max(MIN_H, Math.min(cap, Math.floor(chromeH + wantH)));
  }

  function applyMaxHeight(cap, sc) {
    const clean = Math.max(MIN_H, Math.round(cap));
    el.style.maxHeight = clean + 'px';
    const snapped = snapToWhole(clean, sc);
    if (snapped !== clean) el.style.maxHeight = snapped + 'px';
    return snapped;
  }

  bodyEl.addEventListener('scroll', syncScrollFade, { passive: true, capture: true });

  setHead(o.head);
  setBody(o.body);
  setFoot(o.foot);

  function cornerObstruction() {
    const corner = document.getElementById('rail-corner');
    if (!corner || corner.hidden) return null;
    const cs = getComputedStyle(corner);
    if (cs.display === 'none' || cs.visibility === 'hidden') return null;
    const r = corner.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? r : null;
  }

  function clearCornerTop(left, width, minTop) {
    const c = cornerObstruction();
    if (!c) return minTop;
    const overlapsX = left < c.right + 8 && left + width > c.left - 8;
    return overlapsX ? Math.max(minTop, Math.ceil(c.bottom) + 8) : minTop;
  }

  function viewportEdges() {
    const hs = headSpace();
    const footEl = document.querySelector('.reading-host > .read-foot:not([hidden])');
    const footRect = footEl ? footEl.getBoundingClientRect() : null;
    const footCap = footRect && footRect.height > 0 ? Math.floor(footRect.top - 8) : innerHeight - EDGE;
    return {
      left: Math.max(EDGE, hs.left ? hs.left + 8 : EDGE),
      right: innerWidth - EDGE,
      top: Math.max(EDGE, hs.top ? hs.top + 6 : EDGE),
      bottom: Math.min(innerHeight - EDGE, footCap),
    };
  }

  const headInsets = viewportEdges;

  function safeBounds() {
    const vp = viewportEdges();
    const raw = rectOf(o.bounds);
    const left = Math.max(vp.left, raw ? raw.left : vp.left);
    const right = Math.min(vp.right, raw ? raw.right : vp.right);
    const top = Math.max(vp.top, raw ? raw.top : vp.top);
    const bottom = Math.min(vp.bottom, raw ? raw.bottom : vp.bottom);
    return { left, right: Math.max(left + 120, right), top, bottom: Math.max(top + MIN_H, bottom) };
  }

  function place(opts = {}) {
    if (!isOpen || !el.isConnected) return;
    const saved = [];
    for (const box of el.querySelectorAll('.ans-table-wrap, .ans-pre')) {
      if (box.scrollLeft > 0) saved.push([box, box.scrollLeft]);
    }
    try {
      placeNow(opts);
    } finally {
      for (const [box, left] of saved) {
        if (box.isConnected && box.scrollLeft !== left) box.scrollLeft = left;
      }
      for (const wrap of el.querySelectorAll('.ans-table-wrap')) {
        const max = wrap.scrollWidth - wrap.clientWidth;
        const can = max > 2;
        wrap.toggleAttribute('data-scroll-left', can && wrap.scrollLeft > 2);
        wrap.toggleAttribute('data-scroll-right', can && max - wrap.scrollLeft > 2);
      }
    }
  }

  function placeNow({ refit = false } = {}) {
    if (!isOpen || !el.isConnected) return;
    const sc = scaleOf();
    const gap = Math.round(GAP * sc);
    const vp = viewportEdges();
    const box = safeBounds();
    const boxW = box.right - box.left;
    const boxH = box.bottom - box.top;
    const readableW = COMPACT_W;
    const maxReadW = EXPANDED_W;
    const baseW = o.width ? clamp(o.width, readableW, maxReadW) : (expanded ? maxReadW : readableW);
    const prefW = clamp(Math.round(baseW * Math.min(1.12, Math.max(1, sc))), readableW, maxReadW);
    const maxBoxW = Math.max(Math.min(MIN_W, boxW), Math.min(boxW, innerWidth - 2 * EDGE));
    const w = Math.round(clamp(prefW, Math.min(readableW, maxBoxW), maxBoxW));
    el.style.width = w + 'px';

    const vhCap = o.fullHeight ? boxH : (o.maxHeight ? o.maxHeight * sc : Math.round(innerHeight * 0.68));
    const fullCap = Math.max(MIN_H, Math.min(vhCap, boxH));

    const rawAnc = typeof o.anchor === 'function' ? o.anchor() : o.anchor;
    const anc = rectOf(rawAnc);

    // Once dragged by the reader, keep their chosen coordinates and only clamp to viewport (clear of open navigation).
    // If they kept it above the anchor word (e.g. a small horizontal nudge), keep its bottom edge clear of the word when it grows.
    if (dragged && dragPos) {
      const hi = headInsets();
      const capH = dragPos.aboveAnchor && anc
        ? Math.max(MIN_H, Math.min(vhCap, Math.floor(anc.top - gap - hi.top)))
        : Math.max(MIN_H, Math.min(vhCap, innerHeight - hi.top - EDGE));
      const snappedH = applyMaxHeight(capH, sc);
      const hNow = Math.min(el.offsetHeight || MIN_H, snappedH);
      const x = Math.round(clamp(dragPos.x, hi.left, Math.max(hi.left, vp.right - w)));
      const rawY = dragPos.aboveAnchor && anc ? Math.min(dragPos.bottom, anc.top - gap) - hNow : dragPos.y;
      const y = Math.round(clamp(rawY, hi.top, Math.max(hi.top, innerHeight - hNow - EDGE)));
      dragPos = { x, y, bottom: y + hNow, aboveAnchor: dragPos.aboveAnchor };
      el.style.left = x + 'px';
      el.style.top = y + 'px';
      syncScrollFade();
      syncMarginAside();
      return;
    }

    if (!anc) {
      const x = Math.round(clamp(box.left + (boxW - w) / 2, box.left, Math.max(box.left, box.right - w)));
      const topFloor = clearCornerTop(x, w, box.top);
      const availH = Math.max(MIN_H, box.bottom - topFloor);
      const cap = Math.max(MIN_H, Math.min(vhCap, availH));
      applyMaxHeight(cap, sc);
      const y = Math.round(clamp(topFloor + Math.min(48 * sc, availH * 0.14), topFloor, Math.max(topFloor, box.bottom - (el.offsetHeight || MIN_H))));
      el.style.left = x + 'px';
      el.style.top = y + 'px';
      el.style.setProperty('--lf-ox', '50%');
      el.style.setProperty('--lf-oy', '0%');
      el.style.setProperty('--lf-from-y', '-8px');
      syncScrollFade();
      syncMarginAside();
      return;
    }

    // Measure natural height at the comfortable reading width up to fullCap.
    el.classList.remove('is-narrow');
    el.style.maxHeight = fullCap + 'px';
    const naturalH = el.offsetHeight || MIN_H;
    const populated = bodyEl.childNodes.length > 0;
    const unchosen = typeof o.avoidReading === 'function';

    const commitPlace = ({ left, top, width, maxH = fullCap, side, ox = '50%', oy = '0%', fromY = '-6px', clampToBoxX = false, minTop = null, maxBottom = null, alignBottom = false }) => {
      const rw = Math.round(width);
      el.classList.toggle('is-narrow', rw < 270);
      el.style.width = rw + 'px';
      const loX = clampToBoxX ? box.left : vp.left;
      const hiX = clampToBoxX ? box.right : vp.right;
      const x = Math.round(clamp(left, loX, Math.max(loX, hiX - rw)));
      const floorTop = clearCornerTop(x, rw, minTop ?? box.top);
      const ceilBot = Math.min(box.bottom, maxBottom ?? box.bottom);
      const availCap = Math.max(MIN_H, Math.min(maxH, Math.floor(ceilBot - floorTop)));
      const snapped = applyMaxHeight(availCap, sc);
      const actualH = Math.min(el.offsetHeight || naturalH, snapped);
      const rawTop = alignBottom ? ceilBot - actualH : top;
      const y = Math.round(clamp(rawTop, floorTop, Math.max(floorTop, ceilBot - actualH)));
      el.style.left = x + 'px';
      el.style.top = y + 'px';
      el.dataset.side = side;
      el.style.setProperty('--lf-ox', ox);
      el.style.setProperty('--lf-oy', oy);
      el.style.setProperty('--lf-from-y', fromY);
      chosenSide = side;
      if (populated) sideLocked = true;
      syncScrollFade();
      syncMarginAside();
    };

    // Unified placement for Reader cards (Explain, Ask, Quick Ask, Dictionary, Notes beside the page):
    // 1. Wide outer margin (>= 340 px at scale 1) — covers zero prose on either page.
    // 2. Free part of a page (zero prose under it, >= 340 px wide and tall enough for the card).
    // 3. On a two-page spread, the OTHER page of the spread (340-420 px wide, full readable height, never over the sentence/page being read).
    // 4. Otherwise (scrolled / single page with margin < 340 px, or cross-spread selection): below or above the chosen words, never over them.
    const turning = document.querySelector('.reading-host.turning');
    const spread = turning?.querySelector('.book.turned.spread:not(.off)');
    const hRect = spread ? turning.getBoundingClientRect() : null;
    const isSpread = Boolean(hRect && hRect.width >= 2 * MIN_W + 4 * EDGE);
    const mid = isSpread ? hRect.left + hRect.width / 2 : 0;
    const ancOnLeft = isSpread ? (anc.left + anc.right) / 2 < mid : false;
    const otherPage = rawAnc?.otherPage || null;
    const spansBoth = Boolean(isSpread && (otherPage || (anc.left < mid - gap && anc.right > mid + gap)));
    const leftChoice = spansBoth
      ? (otherPage ? (ancOnLeft ? anc : otherPage) : { left: anc.left, top: anc.top, right: mid - gap, bottom: anc.bottom })
      : (ancOnLeft ? anc : null);
    const rightChoice = spansBoth
      ? (otherPage ? (ancOnLeft ? otherPage : anc) : { left: mid + gap, top: anc.top, right: anc.right, bottom: anc.bottom })
      : (!ancOnLeft ? anc : null);

    const rawRects = typeof o.avoidReading === 'function'
      ? o.avoidReading()
      : typeof o.marginRects === 'function'
        ? o.marginRects()
        : (o.preferMargin || o.preferFacing) ? defaultReadingRects() : [];
    const rects = (rawRects || []).filter((r) => r && r.width > 4 && r.height > 4);

    // 1. Wide outer margin (>= 340 px) — never squeeze into a narrow strip.
    if (o.preferMargin || unchosen) {
      let mSide = null, mLeft = 0, mRight = 0;
      if (isSpread) {
        const leftRects = rects.filter((r) => (r.left + r.right) / 2 < mid);
        const rightRects = rects.filter((r) => (r.left + r.right) / 2 >= mid);
        const edgeLeft = leftRects.length
          ? Math.min(leftChoice ? leftChoice.left : Infinity, ...leftRects.map((r) => r.left))
          : (leftChoice ? leftChoice.left : null);
        const edgeRight = rightRects.length
          ? Math.max(rightChoice ? rightChoice.right : -Infinity, ...rightRects.map((r) => r.right))
          : (rightChoice ? rightChoice.right : null);
        const leftSpace = edgeLeft != null ? (edgeLeft - gap) - vp.left : 0;
        const rightSpace = edgeRight != null ? vp.right - (edgeRight + gap) : 0;
        if (spansBoth) {
          if (Math.max(leftSpace, rightSpace) >= readableW) {
            if (rightSpace >= leftSpace) { mSide = 'right'; mLeft = edgeRight + gap; mRight = vp.right; }
            else { mSide = 'left'; mLeft = vp.left; mRight = edgeLeft - gap; }
          }
        } else if (ancOnLeft && leftSpace >= readableW) {
          mSide = 'left'; mLeft = vp.left; mRight = edgeLeft - gap;
        } else if (!ancOnLeft && rightSpace >= readableW) {
          mSide = 'right'; mLeft = edgeRight + gap; mRight = vp.right;
        } else if (!o.nearAnchor && ancOnLeft && rightSpace >= readableW) {
          mSide = 'right'; mLeft = edgeRight + gap; mRight = vp.right;
        } else if (!o.nearAnchor && !ancOnLeft && leftSpace >= readableW) {
          mSide = 'left'; mLeft = vp.left; mRight = edgeLeft - gap;
        }
      } else {
        const edgeLeft = rects.length ? Math.min(anc.left, ...rects.map((r) => r.left)) : anc.left;
        const edgeRight = rects.length ? Math.max(anc.right, ...rects.map((r) => r.right)) : anc.right;
        const leftSpace = (edgeLeft - gap) - vp.left;
        const rightSpace = vp.right - (edgeRight + gap);
        if (Math.max(leftSpace, rightSpace) >= readableW) {
          const colMid = (edgeLeft + edgeRight) / 2;
          const ancMid = (anc.left + anc.right) / 2;
          const ownRight = !unchosen && ancMid >= colMid;
          const preferRight = !unchosen
            ? (ownRight ? rightSpace >= readableW : leftSpace < readableW)
            : (rightSpace >= leftSpace || (rightSpace >= prefW && leftSpace < prefW));
          if (preferRight && rightSpace >= readableW) {
            mSide = 'right'; mLeft = edgeRight + gap; mRight = vp.right;
          } else {
            mSide = 'left'; mLeft = vp.left; mRight = edgeLeft - gap;
          }
        }
      }
      if (mSide) {
        const mw = clamp(prefW, readableW, mRight - mLeft);
        const anchorTop = unchosen
          ? box.top + Math.round(12 * sc)
          : (mSide === 'right' && rightChoice ? rightChoice.top : (leftChoice ? leftChoice.top : anc.top));
        commitPlace({
          left: mSide === 'left' ? mRight - mw : mLeft,
          top: anchorTop,
          width: mw,
          maxH: fullCap,
          side: 'margin',
          ox: mSide === 'left' ? '100%' : '0%',
          oy: '0%',
          fromY: '-6px',
        });
        return;
      }
    }

    // 2. Free part of a page (zero prose underneath) at readable width (>= 340 px) and comfortable height.
    const clearNeedH = Math.min(fullCap, Math.max(naturalH, Math.round(220 * sc)));
    if ((o.preferMargin || o.preferFacing || unchosen) && rects.length) {
      if (isSpread) {
        const leftRects = rects.filter((r) => (r.left + r.right) / 2 < mid);
        const rightRects = rects.filter((r) => (r.left + r.right) / 2 >= mid);
        const rPageL = mid + EDGE, rPageR = Math.min(vp.right, hRect.right - EDGE);
        const lPageL = Math.max(vp.left, hRect.left + EDGE), lPageR = mid - EDGE;
        const candidates = [];
        const addPageZones = (pL, pR, pRects, onRight) => {
          const pW = pR - pL;
          if (pW < readableW) return;
          const pw = clamp(prefW, readableW, pW);
          const inset = Math.round(Math.min(48 * sc, Math.max(20 * sc, pW * 0.05)));
          const px = onRight ? pL + inset : pR - pw - inset;
          if (!pRects.length) {
            const wantTop = unchosen ? box.top + Math.round(12 * sc) : anc.top;
            candidates.push({ left: px, top: wantTop, width: pw, maxH: fullCap, side: 'clear', ox: onRight ? '0%' : '100%' });
            return;
          }
          const topGap = Math.min(...pRects.map((r) => r.top)) - gap - box.top;
          const botTop = Math.max(...pRects.map((r) => r.bottom)) + gap;
          const botGap = box.bottom - botTop;
          if (botGap >= clearNeedH) {
            const wantTop = unchosen ? botTop : clamp(anc.top, botTop, Math.max(botTop, box.bottom - Math.min(naturalH, botGap)));
            candidates.push({ left: px, top: wantTop, width: pw, maxH: Math.min(fullCap, botGap), minTop: botTop, side: 'clear', ox: onRight ? '0%' : '100%' });
          }
          if (topGap >= clearNeedH) {
            candidates.push({ left: px, top: box.top, width: pw, maxH: Math.min(fullCap, topGap), maxBottom: box.top + topGap, side: 'clear', ox: onRight ? '0%' : '100%' });
          }
        };
        if (ancOnLeft) {
          addPageZones(rPageL, rPageR, rightRects, true);
          if (unchosen) addPageZones(lPageL, lPageR, leftRects, false);
        } else {
          addPageZones(lPageL, lPageR, leftRects, false);
          if (unchosen) addPageZones(rPageL, rPageR, rightRects, true);
        }
        if (candidates.length) {
          commitPlace(candidates[0]);
          return;
        }
      } else if (unchosen) {
        const topGap = Math.min(...rects.map((r) => r.top)) - gap - box.top;
        const botTop = Math.max(...rects.map((r) => r.bottom)) + gap;
        const botGap = box.bottom - botTop;
        const cx = clamp(box.left + (boxW - w) / 2, box.left, Math.max(box.left, box.right - w));
        if (botGap >= clearNeedH) {
          commitPlace({ left: cx, top: botTop, width: w, maxH: Math.min(fullCap, botGap), minTop: botTop, side: 'clear', clampToBoxX: true });
          return;
        }
        if (topGap >= clearNeedH) {
          commitPlace({ left: cx, top: box.top, width: w, maxH: Math.min(fullCap, topGap), maxBottom: box.top + topGap, side: 'clear', clampToBoxX: true });
          return;
        }
        commitPlace({ left: cx, top: box.bottom - fullCap, width: w, maxH: fullCap, side: 'over-end', ox: '50%', oy: '100%', fromY: '8px', clampToBoxX: true, alignBottom: true });
        return;
      }
    }

    // 3. On a two-page spread where the outer margin is < 340 px, stand on the OTHER page of the spread
    // at readable width (340-420 px) and full height, keeping the entire page being read unobstructed.
    if ((o.preferFacing || unchosen) && isSpread && !spansBoth) {
      const fLeft = ancOnLeft ? mid + EDGE : Math.max(vp.left, hRect.left + EDGE);
      const fRight = ancOnLeft ? Math.min(vp.right, hRect.right - EDGE) : mid - EDGE;
      const fW = fRight - fLeft;
      if (fW >= MIN_W) {
        const fw = clamp(prefW, Math.min(readableW, fW), fW);
        const inset = Math.round(Math.min(48 * sc, Math.max(20 * sc, fW * 0.05)));
        const fx = ancOnLeft ? fLeft + inset : fRight - fw - inset;
        const wantTop = unchosen ? box.top + Math.round(12 * sc) : anc.top;
        commitPlace({
          left: fx,
          top: wantTop,
          width: fw,
          maxH: fullCap,
          side: 'facing',
          ox: ancOnLeft ? '0%' : '100%',
          oy: '0%',
          fromY: '-6px',
        });
        return;
      }
    }

    // 4. Scrolled / single page with margin < 340 px, or a selection spanning both pages of a spread:
    // place below or above the chosen words (never over them), falling back to over-end only if crushed.
    const belowRoom = clamp(box.bottom - (anc.bottom + gap), 0, boxH);
    const aboveRoom = clamp((anc.top - gap) - box.top, 0, boxH);
    const floorH = Math.min(fullCap, Math.round(COMFORT_H * sc));
    const needH = Math.min(naturalH, floorH);
    const comfy = Math.min(180 * sc, naturalH);

    if (isSpread && spansBoth) {
      const rightPageL = mid + EDGE, rightPageR = Math.min(vp.right, hRect.right - EDGE);
      const leftPageL = Math.max(vp.left, hRect.left + EDGE), leftPageR = mid - EDGE;
      const bands = [];
      if (rightPageR - rightPageL >= MIN_W && rightChoice) {
        const rBelow = clamp(box.bottom - (rightChoice.bottom + gap), 0, boxH);
        const rAbove = clamp((rightChoice.top - gap) - box.top, 0, boxH);
        if (rBelow > 0) bands.push({ room: rBelow, pL: rightPageL, pR: rightPageR, top: rightChoice.bottom + gap, bottom: box.bottom, anchor: rightChoice, below: true });
        if (rAbove > 0) bands.push({ room: rAbove, pL: rightPageL, pR: rightPageR, top: box.top, bottom: rightChoice.top - gap, anchor: rightChoice, below: false });
      }
      if (leftPageR - leftPageL >= MIN_W && leftChoice) {
        const lAbove = clamp((leftChoice.top - gap) - box.top, 0, boxH);
        const lBelow = clamp(box.bottom - (leftChoice.bottom + gap), 0, boxH);
        if (lAbove > 0) bands.push({ room: lAbove, pL: leftPageL, pR: leftPageR, top: box.top, bottom: leftChoice.top - gap, anchor: leftChoice, below: false });
        if (lBelow > 0) bands.push({ room: lBelow, pL: leftPageL, pR: leftPageR, top: leftChoice.bottom + gap, bottom: box.bottom, anchor: leftChoice, below: true });
      }
      bands.sort((a, b) => b.room - a.room);
      const best = bands[0];
      if (best && best.room >= Math.min(needH, Math.round(180 * sc))) {
        const bw = clamp(prefW, Math.min(readableW, best.pR - best.pL), best.pR - best.pL);
        const bx = clamp(best.anchor.left - Math.round(16 * sc), best.pL, Math.max(best.pL, best.pR - bw));
        const cap = Math.max(MIN_H, Math.min(vhCap, Math.floor(best.room)));
        commitPlace({
          left: bx,
          top: best.below ? best.top : best.bottom - Math.min(naturalH, cap),
          width: bw,
          maxH: cap,
          minTop: best.top,
          maxBottom: best.bottom,
          alignBottom: !best.below,
          side: 'facing',
          ox: '50%',
          oy: best.below ? '0%' : '100%',
          fromY: best.below ? '-6px' : '6px',
        });
        return;
      }
      const endChoice = rightChoice || anc;
      const endL = rightPageL, endR = rightPageR;
      const ew = clamp(w, Math.min(readableW, endR - endL), Math.max(MIN_W, endR - endL));
      commitPlace({
        left: clamp(endChoice.left - Math.round(16 * sc), endL, Math.max(endL, endR - ew)),
        top: box.bottom - fullCap,
        width: ew,
        maxH: fullCap,
        alignBottom: true,
        side: 'over-end',
        ox: '50%',
        oy: '100%',
        fromY: '8px',
      });
      return;
    }

    const bestVertical = Math.max(belowRoom, aboveRoom);
    if (bestVertical < Math.min(needH, Math.round(160 * sc))) {
      const overCap = Math.max(MIN_H, Math.min(fullCap, Math.max(floorH, Math.floor(box.bottom - (anc.top + Math.round(48 * sc))))));
      commitPlace({
        left: clamp(anc.left - Math.round(16 * sc), box.left, Math.max(box.left, box.right - w)),
        top: box.bottom - overCap,
        width: w,
        maxH: overCap,
        alignBottom: true,
        side: 'over-end',
        ox: '50%',
        oy: '100%',
        fromY: '8px',
        clampToBoxX: true,
      });
      return;
    }

    // Choose below or above once populated (keep stable during streaming unless crushed).
    let side = (chosenSide === 'below' || chosenSide === 'above') ? chosenSide : null;
    if (!side || !sideLocked || refit) {
      if (belowRoom >= naturalH || (belowRoom >= needH && belowRoom >= aboveRoom)) side = 'below';
      else if (aboveRoom >= belowRoom) side = 'above';
      else side = 'below';
      if (populated) sideLocked = true;
    } else if (side === 'below' && belowRoom < Math.max(comfy, needH) && aboveRoom >= needH) {
      side = 'above';
    } else if (side === 'above' && aboveRoom < Math.max(comfy, needH) && belowRoom >= needH) {
      side = 'below';
    }

    const avail = Math.max(MIN_H, Math.min(vhCap, Math.floor(side === 'below' ? belowRoom : aboveRoom)));
    const x = clamp(anc.left - Math.round(16 * sc), box.left, Math.max(box.left, box.right - w));
    const oxPct = clamp(((anc.left + anc.width / 2 - x) / Math.max(1, w)) * 100, 8, 92);
    commitPlace({
      left: x,
      top: side === 'below' ? anc.bottom + gap : anc.top - gap - Math.min(naturalH, avail),
      width: w,
      maxH: avail,
      minTop: side === 'below' ? anc.bottom + gap : box.top,
      maxBottom: side === 'below' ? box.bottom : anc.top - gap,
      alignBottom: side === 'above',
      side,
      ox: oxPct.toFixed(1) + '%',
      oy: side === 'below' ? '0%' : '100%',
      fromY: side === 'below' ? '-8px' : '8px',
      clampToBoxX: true,
    });
  }

  function syncFallbackFade() {
    if (!isOpen || !el.isConnected) return;
    const canScroll = bodyEl.scrollHeight > bodyEl.clientHeight + 2;
    bodyEl.toggleAttribute('data-scroll-top', canScroll && bodyEl.scrollTop > 2);
    bodyEl.toggleAttribute('data-scroll-bottom', canScroll && bodyEl.scrollHeight - bodyEl.clientHeight - bodyEl.scrollTop > 2);
  }
  bodyEl.addEventListener('scroll', syncFallbackFade, { passive: true });

  // ---- dragging by the head ----
  let drag = null;
  headEl.addEventListener('pointerdown', (e) => {
    if (!isOpen || e.button !== 0 || e.target.closest?.('button, input, a, textarea, select, [contenteditable]')) return;
    const r = el.getBoundingClientRect();
    drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: r.left, oy: r.top, moved: false };
    headEl.setPointerCapture?.(e.pointerId);
  });
  headEl.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    if (!drag.moved) { drag.moved = true; dragged = true; el.classList.add('is-dragging'); }
    const w = el.offsetWidth, hNow = el.offsetHeight;
    const hi = headInsets();
    const x = Math.round(clamp(drag.ox + dx, hi.left, Math.max(hi.left, innerWidth - w - EDGE)));
    const y = Math.round(clamp(drag.oy + dy, hi.top, Math.max(hi.top, innerHeight - hNow - EDGE)));
    const anc = rectOf(o.anchor);
    dragPos = { x, y, bottom: y + hNow, aboveAnchor: Boolean(anc && y + hNow <= anc.top + 2) };
    el.style.left = x + 'px';
    el.style.top = y + 'px';
    syncMarginAside();
  });
  const endDrag = (e) => {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    if (drag.moved) el.classList.remove('is-dragging');
    drag = null;
  };
  headEl.addEventListener('pointerup', endDrag);
  headEl.addEventListener('pointercancel', endDrag);

  // ---- keyboard and press beside it ----
  const handleKey = (e) => {
    if (!isOpen) return;
    if (o.onKey?.(e) || e.defaultPrevented) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close({ reason: 'escape' });
    }
  };
  el.addEventListener('keydown', handleKey);
  const onDocKey = (e) => {
    if (!isOpen || e.defaultPrevented || el.contains(e.target)) return;
    if (document.activeElement?.closest?.('#hand:not([hidden]), #finder:not([hidden])')) return;
    if (e.key === 'Escape') handleKey(e);
  };

  // A press beside the leaf only closes it: it neither starts a note in the margin nor turns the page.
  const beside = (t) => t.classList?.contains('margin') || t.closest?.('.turner, .book');
  const onOutside = (e) => {
    if (!isOpen || el.contains(e.target)) return;
    if (o.ignoreOutside?.(e.target)) return;
    if (beside(e.target)) endPress(e);
    close({ reason: 'outside', outside: true, leaving: true });
  };
  const onResize = () => place();
  let railRaf = 0;
  const onRailChange = () => {
    if (!isOpen || !el.isConnected) return;
    place({ refit: true });
    cancelAnimationFrame(railRaf);
    railRaf = requestAnimationFrame(() => {
      railRaf = 0;
      if (isOpen && el.isConnected) place({ refit: true });
    });
  };
  const headElRef = document.getElementById('head');
  const onHeadTransition = (e) => {
    if (e.target === headElRef && (e.propertyName === 'transform' || e.propertyName === 'width' || e.propertyName === 'opacity')) {
      onRailChange();
    }
  };
  const railObserver = new MutationObserver(onRailChange);
  railObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-nav', 'data-rail', 'data-rail-folded', 'data-rail-peek'],
  });

  let focusRaf = 0;
  let watchedFocusItem = null;
  const focusRO = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    if (!isOpen || !el.isConnected) return;
    const focused = focusedMarginItem();
    if (focused) {
      if (!dodgeFocusedMargin(focused)) syncMarginAside();
    }
  }) : null;
  const watchFocus = (item) => {
    if (watchedFocusItem === item) return;
    if (watchedFocusItem) focusRO?.unobserve(watchedFocusItem);
    watchedFocusItem = item || null;
    if (watchedFocusItem) focusRO?.observe(watchedFocusItem);
  };
  const onDocFocusIn = () => {
    if (!isOpen || !el.isConnected) return;
    const focused = focusedMarginItem();
    watchFocus(focused);
    if (!focused) return;
    syncMarginAside();
    cancelAnimationFrame(focusRaf);
    focusRaf = requestAnimationFrame(() => {
      focusRaf = 0;
      if (!isOpen || !el.isConnected) return;
      const cur = focusedMarginItem();
      watchFocus(cur);
      if (cur) syncMarginAside();
    });
  };
  let pointerInLeaf = false;
  let releaseTimer = 0;
  const onLeafPointerDown = () => {
    pointerInLeaf = true;
    clearTimeout(releaseTimer);
    const done = () => {
      window.removeEventListener('pointerup', done, true);
      window.removeEventListener('pointercancel', done, true);
      clearTimeout(releaseTimer);
      releaseTimer = setTimeout(() => {
        pointerInLeaf = false;
        if (!isOpen || !el.isConnected || !dodgedForFocus) return;
        if (focusedMarginItem() || el.contains(document.activeElement)) return;
        dodgedForFocus = false;
        place({ refit: true });
      }, 0);
    };
    window.addEventListener('pointerup', done, true);
    window.addEventListener('pointercancel', done, true);
  };
  el.addEventListener('pointerdown', onLeafPointerDown, true);

  const onDocFocusOut = (e) => {
    if (!isOpen || !el.isConnected) return;
    // Do not move a dodged leaf back while the pointer is pressing a control inside it or focus moves into it.
    if (pointerInLeaf || el.contains(e?.relatedTarget) || el.contains(document.activeElement)) return;
    cancelAnimationFrame(focusRaf);
    focusRaf = requestAnimationFrame(() => {
      focusRaf = 0;
      if (!isOpen || !el.isConnected || pointerInLeaf || el.contains(document.activeElement)) return;
      const cur = focusedMarginItem();
      watchFocus(cur);
      if (!cur && dodgedForFocus) {
        dodgedForFocus = false;
        place({ refit: true });
      }
    });
  };

  const onFonts = () => { if (isOpen && el.isConnected) onRailChange(); };

  document.addEventListener('keydown', onDocKey);
  document.addEventListener('pointerdown', onOutside, true);
  document.addEventListener('focusin', onDocFocusIn, true);
  document.addEventListener('focusout', onDocFocusOut, true);
  addEventListener('resize', onResize);
  document.fonts?.addEventListener('loadingdone', onFonts);
  headElRef?.addEventListener('transitionend', onHeadTransition);
  const offRail = on('rail:layout', onRailChange);
  const offNav = on('nav:changed', onRailChange);

  function expand(yes = !expanded) {
    expanded = Boolean(yes);
    el.classList.toggle('is-expanded', expanded);
    place();
  }

  function cleanup() {
    restoreAside();
    watchFocus(null);
    focusRO?.disconnect();
    cancelAnimationFrame(focusRaf);
    cancelAnimationFrame(railRaf);
    clearTimeout(releaseTimer);
    el.removeEventListener('pointerdown', onLeafPointerDown, true);
    document.removeEventListener('keydown', onDocKey);
    railObserver.disconnect();
    headElRef?.removeEventListener('transitionend', onHeadTransition);
    document.removeEventListener('pointerdown', onOutside, true);
    document.removeEventListener('focusin', onDocFocusIn, true);
    document.removeEventListener('focusout', onDocFocusOut, true);
    removeEventListener('resize', onResize);
    document.fonts?.removeEventListener('loadingdone', onFonts);
    if (activeByHost.get(host) === api) activeByHost.delete(host);
    offRail();
    offNav();
  }

  function close({ reason = 'api', outside = false, leaving = false, immediate = false } = {}) {
    if (!isOpen) return;
    isOpen = false;
    cleanup();
    el.inert = true;
    el.hidden = true;
    if (el.contains(document.activeElement)) document.activeElement.blur();
    const removeNow = () => {
      if (leavingByHost.get(host) === removeNow) leavingByHost.delete(host);
      if (!isOpen) el.remove();
    };
    if (immediate || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      removeNow();
    } else {
      leavingByHost.get(host)?.();
      leavingByHost.set(host, removeNow);
      const anims = el.getAnimations?.() || [];
      if (anims.length) Promise.allSettled(anims.map((a) => a.finished)).then(removeNow);
      else setTimeout(removeNow, 180);
    }
    o.onClose?.({ reason, outside, leaving, from: leaving ? null : from });
  }

  function destroy() {
    if (isOpen) {
      isOpen = false;
      cleanup();
    }
    el.remove();
  }

  const api = {
    el,
    headEl,
    bodyEl,
    footEl,
    closeBtn,
    place,
    expand,
    setHead,
    setBody,
    setFoot,
    setAgent,
    close,
    destroy,
    get open() { return isOpen; },
    get expanded() { return expanded; },
    get dragged() { return dragged; },
  };
  if (!o.coexist) activeByHost.set(host, api);

  host.append(el);
  place({ refit: true });
  if (o.focus instanceof HTMLElement) o.focus.focus({ preventScroll: true });
  else if (o.focus !== false) bodyEl.focus({ preventScroll: true });

  return api;
}

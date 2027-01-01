/* One floating leaf at the chosen words: under them or above them, on their page, never over them.
   Shared by word lookup, quick questions, and Explain. Styled in css/pieces.css. */
import { on } from './bus.js';
import { keyed } from './commands.js';
import { h } from './dom.js';
import { headSpace } from './head-space.js';
import { endPress } from './overlay.js';

const GAP = 10;
const EDGE = 12;
const COMPACT_W = 340;
const EXPANDED_W = 420;
const MIN_W = 240;
const NARROW_MARGIN_W = 190;
const MIN_H = 96;
const COMFORT_H = 320; // question + at least six lines of answer + last row (at scale 1)
const activeByHost = new WeakMap();
const leavingByHost = new WeakMap();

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
    const spread = turning?.querySelector('.book.turned.spread');
    const hRect = spread ? turning.getBoundingClientRect() : null;
    const isSpread = Boolean(hRect && hRect.width >= 2 * MIN_W + 4 * EDGE);
    const prefW = o.width ? o.width * sc : (expanded ? EXPANDED_W : COMPACT_W) * sc;

    let destL = 0, destR = 0, destNarrow = false;
    if (colRect) {
      const oppL = onLeft ? colRect.right + gap : vp.left;
      const oppR = onLeft ? vp.right : colRect.left - gap;
      if (oppR - oppL >= NARROW_MARGIN_W) {
        destL = oppL; destR = oppR; destNarrow = true;
      }
    }
    if (destR - destL < MIN_W && isSpread && hRect) {
      const mid = hRect.left + hRect.width / 2;
      const fL = onLeft ? mid + EDGE : Math.max(vp.left, hRect.left + EDGE);
      const fR = onLeft ? Math.min(vp.right, hRect.right - EDGE) : mid - EDGE;
      if (fR - fL >= MIN_W) { destL = fL; destR = fR; destNarrow = false; }
    }
    if (destR - destL < MIN_W) {
      destL = onLeft ? Math.min(vp.right - MIN_W, fr.right + gap) : vp.left;
      destR = onLeft ? vp.right : Math.max(vp.left + MIN_W, fr.left - gap);
      destNarrow = false;
    }

    const availW = Math.max(NARROW_MARGIN_W, destR - destL);
    const mw = Math.round(clamp(prefW, Math.min(destNarrow ? NARROW_MARGIN_W : MIN_W, availW), availW));
    el.classList.toggle('is-narrow', destNarrow && mw < Math.round(270 * sc));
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
    const prefW = o.width ? o.width * sc : (expanded ? EXPANDED_W : COMPACT_W) * sc;
    const w = Math.round(clamp(prefW, Math.min(MIN_W, boxW), Math.max(MIN_W, Math.min(boxW, innerWidth - 2 * EDGE))));
    el.style.width = w + 'px';

    const vhCap = o.fullHeight ? boxH : (o.maxHeight ? o.maxHeight * sc : Math.round(innerHeight * 0.6));

    const anc = rectOf(o.anchor);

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

    // Measure natural height up to vhCap so we know whether it fits cleanly below or above.
    const fullCap = Math.max(MIN_H, Math.min(vhCap, boxH));
    el.style.maxHeight = fullCap + 'px';
    const naturalH = el.offsetHeight || MIN_H;
    const populated = bodyEl.childNodes.length > 0;

    const belowRoom = clamp(box.bottom - (anc.bottom + gap), 0, boxH);
    const aboveRoom = clamp((anc.top - gap) - box.top, 0, boxH);
    const floorH = Math.min(fullCap, Math.round(COMFORT_H * sc));
    const needH = Math.min(naturalH, floorH);
    const comfy = Math.min(180 * sc, naturalH);

    // Opened from the bar with nothing chosen: stand in an outer margin if there is one,
    // otherwise in clear whitespace with no words under it, otherwise on the facing page away from the words you are reading.
    if (typeof o.avoidReading === 'function') {
      const rects = (o.avoidReading() || []).filter((r) => r && r.width > 4 && r.height > 4);
      const turning = document.querySelector('.reading-host.turning');
      const spread = turning?.querySelector('.book.turned.spread');
      const hRect = spread ? turning.getBoundingClientRect() : null;
      const isSpread = Boolean(hRect && hRect.width >= 2 * MIN_W + 4 * EDGE);
      const mid = isSpread ? hRect.left + hRect.width / 2 : 0;
      const ancOnLeft = isSpread ? (anc.left + anc.right) / 2 < mid : true;
      const minMarginW = NARROW_MARGIN_W;

      const placeAt = (left, top, width, maxH, side, ox = '50%', oy = '0%', fromY = '-6px') => {
        const topFloor = clearCornerTop(left, width, box.top);
        const capH = Math.max(MIN_H, Math.min(maxH, box.bottom - topFloor));
        el.classList.toggle('is-narrow', side === 'margin' && width < Math.round(270 * sc));
        el.style.width = Math.round(width) + 'px';
        const snapped = applyMaxHeight(capH, sc);
        const actualH = Math.min(el.offsetHeight || naturalH, snapped);
        const y = Math.round(clamp(top, topFloor, Math.max(topFloor, box.bottom - actualH)));
        el.style.left = Math.round(left) + 'px';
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

      if (rects.length) {
        const textLeft = Math.min(...rects.map((r) => r.left));
        const textRight = Math.max(...rects.map((r) => r.right));
        const rMarginW = vp.right - (textRight + gap);
        const lMarginW = (textLeft - gap) - vp.left;

        // 1. Outer margin beside the text (from ~190 px, using the narrow margin form when < 270 px)
        if (Math.max(rMarginW, lMarginW) >= minMarginW) {
          const useRight = isSpread && ancOnLeft ? lMarginW < minMarginW : rMarginW >= minMarginW;
          const mLeft = useRight ? textRight + gap : vp.left;
          const mRight = useRight ? vp.right : textLeft - gap;
          const mw = clamp(prefW, minMarginW, mRight - mLeft);
          placeAt(useRight ? mLeft : mRight - mw, anc.top, mw, fullCap, 'margin', useRight ? '0%' : '100%', '0%', '-6px');
          return;
        }

        // 2. Clear empty area on the spread with zero words underneath
        const clearH = o.fullHeight
          ? Math.min(fullCap, Math.max(naturalH, Math.round(220 * sc)))
          : Math.min(naturalH, Math.max(Math.round(220 * sc), floorH));
        if (isSpread) {
          const leftRects = rects.filter((r) => (r.left + r.right) / 2 < mid);
          const rightRects = rects.filter((r) => (r.left + r.right) / 2 >= mid);
          const rPageL = mid + EDGE, rPageR = Math.min(vp.right, hRect.right - EDGE);
          const lPageL = Math.max(vp.left, hRect.left + EDGE), lPageR = mid - EDGE;
          const candidates = [];
          const addPageZones = (pL, pR, pRects) => {
            if (pR - pL < MIN_W) return;
            const pw = clamp(prefW, Math.min(MIN_W, pR - pL), pR - pL);
            const px = Math.round(pL + Math.max(0, (pR - pL - pw) / 2));
            const topFloor = clearCornerTop(px, pw, box.top);
            if (!pRects.length) {
              candidates.push({ left: px, top: topFloor + Math.round(12 * sc), w: pw, maxH: Math.min(fullCap, box.bottom - topFloor), side: 'clear' });
              return;
            }
            const topGap = Math.min(...pRects.map((r) => r.top)) - gap - topFloor;
            const botTop = Math.max(topFloor, Math.max(...pRects.map((r) => r.bottom)) + gap);
            const botGap = box.bottom - botTop;
            if (botGap >= clearH) candidates.push({ left: px, top: botTop, w: pw, maxH: Math.min(fullCap, botGap), side: 'clear' });
            if (topGap >= clearH) candidates.push({ left: px, top: topFloor, w: pw, maxH: Math.min(fullCap, topGap), side: 'clear' });
          };
          // Prefer empty space on the facing page first, then the current page
          if (ancOnLeft) {
            addPageZones(rPageL, rPageR, rightRects);
            addPageZones(lPageL, lPageR, leftRects);
          } else {
            addPageZones(lPageL, lPageR, leftRects);
            addPageZones(rPageL, rPageR, rightRects);
          }
          if (candidates.length) {
            const pick = candidates[0];
            placeAt(pick.left, pick.top, pick.w, pick.maxH, pick.side);
            return;
          }

          // 3. Facing page away from the page you are reading (never lays the book out again)
          const fLeft = ancOnLeft ? rPageL : lPageL;
          const fRight = ancOnLeft ? rPageR : lPageR;
          if (fRight - fLeft >= MIN_W) {
            const fw = clamp(prefW, Math.min(MIN_W, fRight - fLeft), fRight - fLeft);
            const fx = Math.round(fLeft + Math.max(0, (fRight - fLeft - fw) / 2));
            const topFloor = clearCornerTop(fx, fw, box.top);
            placeAt(fx, topFloor + Math.round(12 * sc), fw, fullCap, 'facing', ancOnLeft ? '0%' : '100%', '0%', '-6px');
            return;
          }
        } else {
          const x = clamp(box.left + (boxW - w) / 2, box.left, Math.max(box.left, box.right - w));
          const topFloor = clearCornerTop(x, w, box.top);
          const topGap = Math.min(...rects.map((r) => r.top)) - gap - topFloor;
          const botTop = Math.max(topFloor, Math.max(...rects.map((r) => r.bottom)) + gap);
          const botGap = box.bottom - botTop;
          if (botGap >= clearH) { placeAt(x, botTop, w, Math.min(fullCap, botGap), 'clear'); return; }
          if (topGap >= clearH) { placeAt(x, topFloor, w, Math.min(fullCap, topGap), 'clear'); return; }
          placeAt(x, box.bottom, w, fullCap, 'over-end', '50%', '100%', '8px');
          return;
        }
      }
    }

    // With facing pages and an outer margin of >= 190 px, stand beside the chosen passage in the outer margin
    // (narrow and tall, covering zero words on either page) rather than dropping over the page.
    const turning = document.querySelector('.reading-host.turning');
    const spread = turning?.querySelector('.book.turned.spread');
    const hRect = spread ? turning.getBoundingClientRect() : null;
    const isSpread = Boolean(hRect && hRect.width >= 2 * MIN_W + 4 * EDGE);
    const mid = isSpread ? hRect.left + hRect.width / 2 : 0;
    const ancOnLeft = isSpread ? (anc.left + anc.right) / 2 < mid : false;

    if (o.preferMargin) {
      const rects = (typeof o.marginRects === 'function' ? o.marginRects() : [])
        .filter((r) => r && r.width > 4 && r.height > 4);
      let mSide = null, mLeft = 0, mRight = 0;
      if (isSpread) {
        const leftRects = rects.filter((r) => (r.left + r.right) / 2 < mid);
        const rightRects = rects.filter((r) => (r.left + r.right) / 2 >= mid);
        const edgeLeft = leftRects.length
          ? Math.min(ancOnLeft ? anc.left : Infinity, ...leftRects.map((r) => r.left))
          : (rects.length ? Math.min(anc.left, ...rects.map((r) => r.left)) : anc.left);
        const edgeRight = rightRects.length
          ? Math.max(!ancOnLeft ? anc.right : -Infinity, ...rightRects.map((r) => r.right))
          : (rects.length ? Math.max(anc.right, ...rects.map((r) => r.right)) : anc.right);
        const leftSpace = (edgeLeft - gap) - vp.left;
        const rightSpace = vp.right - (edgeRight + gap);
        if (ancOnLeft && leftSpace >= NARROW_MARGIN_W) {
          mSide = 'left'; mLeft = vp.left; mRight = edgeLeft - gap;
        } else if (!ancOnLeft && rightSpace >= NARROW_MARGIN_W) {
          mSide = 'right'; mLeft = edgeRight + gap; mRight = vp.right;
        } else if (!o.nearAnchor && ancOnLeft && rightSpace >= NARROW_MARGIN_W) {
          mSide = 'right'; mLeft = edgeRight + gap; mRight = vp.right;
        } else if (!o.nearAnchor && !ancOnLeft && leftSpace >= NARROW_MARGIN_W) {
          mSide = 'left'; mLeft = vp.left; mRight = edgeLeft - gap;
        }
      } else {
        const edgeLeft = rects.length ? Math.min(anc.left, ...rects.map((r) => r.left)) : anc.left;
        const edgeRight = rects.length ? Math.max(anc.right, ...rects.map((r) => r.right)) : anc.right;
        const leftSpace = (edgeLeft - gap) - vp.left;
        const rightSpace = vp.right - (edgeRight + gap);
        if (o.nearAnchor) {
          const wordMid = (anc.left + anc.right) / 2;
          const colMid = (edgeLeft + edgeRight) / 2;
          if (wordMid >= colMid && rightSpace >= NARROW_MARGIN_W) {
            mSide = 'right'; mLeft = edgeRight + gap; mRight = vp.right;
          } else if (wordMid < colMid && leftSpace >= NARROW_MARGIN_W) {
            mSide = 'left'; mLeft = vp.left; mRight = edgeLeft - gap;
          }
        } else if (leftSpace >= NARROW_MARGIN_W) {
          mSide = 'left'; mLeft = vp.left; mRight = edgeLeft - gap;
        } else if (rightSpace >= NARROW_MARGIN_W) {
          mSide = 'right'; mLeft = edgeRight + gap; mRight = vp.right;
        }
      }
      if (mSide) {
        const mw = Math.round(clamp(prefW, NARROW_MARGIN_W, mRight - mLeft));
        el.classList.toggle('is-narrow', mw < Math.round(270 * sc));
        el.style.width = mw + 'px';
        const x = mSide === 'left' ? Math.round(mRight - mw) : Math.round(mLeft);
        const topFloor = clearCornerTop(x, mw, box.top);
        const availH = Math.max(MIN_H, box.bottom - topFloor);
        const pinTop = Math.max(topFloor, anc.top);
        const belowPin = box.bottom - pinTop;
        const marginCap = !o.fullHeight && belowPin >= Math.round(COMFORT_H * sc)
          ? Math.min(availH, Math.floor(belowPin))
          : Math.min(fullCap, availH);
        const snapped = applyMaxHeight(marginCap, sc);
        const actualH = Math.min(el.offsetHeight || naturalH, snapped);
        const y = Math.round(clamp(anc.top, topFloor, Math.max(topFloor, box.bottom - actualH)));
        el.style.left = x + 'px';
        el.style.top = y + 'px';
        el.dataset.side = 'margin';
        el.style.setProperty('--lf-ox', mSide === 'left' ? '100%' : '0%');
        el.style.setProperty('--lf-oy', '0%');
        el.style.setProperty('--lf-from-y', '-6px');
        chosenSide = 'margin';
        if (populated) sideLocked = true;
        syncScrollFade();
        syncMarginAside();
        return;
      }
    }

    // When facing pages have no outer margin >= 190 px, stand over the facing page (for nearAnchor leaves, only when
    // there is no comfortable room directly under the word, aligned beside the word vertically).
    if (o.preferFacing && isSpread && (!o.nearAnchor || belowRoom < needH)) {
      const rawAnc = typeof o.anchor === 'function' ? o.anchor() : o.anchor;
      const spansBoth = Boolean(rawAnc?.otherPage || (anc.left < mid - gap && anc.right > mid + gap));
      if (!spansBoth) {
        const fLeft = ancOnLeft ? mid + EDGE : Math.max(vp.left, hRect.left + EDGE);
        const fRight = ancOnLeft ? Math.min(vp.right, hRect.right - EDGE) : mid - EDGE;
        if (fRight - fLeft >= MIN_W) {
          el.classList.remove('is-narrow');
          const fw = Math.round(clamp(prefW, Math.min(MIN_W, fRight - fLeft), fRight - fLeft));
          el.style.width = fw + 'px';
          const x = Math.round(fLeft + Math.max(0, (fRight - fLeft - fw) / 2));
          const topFloor = clearCornerTop(x, fw, box.top);
          const snapped = applyMaxHeight(Math.min(fullCap, Math.max(MIN_H, box.bottom - topFloor)), sc);
          const actualH = Math.min(el.offsetHeight || naturalH, snapped);
          const rawTop = o.nearAnchor ? anc.top : topFloor + Math.round(12 * sc);
          const y = Math.round(clamp(rawTop, topFloor, Math.max(topFloor, box.bottom - actualH)));
          el.style.left = x + 'px';
          el.style.top = y + 'px';
          el.dataset.side = 'facing';
          el.style.setProperty('--lf-ox', ancOnLeft ? '0%' : '100%');
          el.style.setProperty('--lf-oy', '0%');
          el.style.setProperty('--lf-from-y', '-6px');
          chosenSide = 'facing';
          if (populated) sideLocked = true;
          syncScrollFade();
          syncMarginAside();
          return;
        }
      }
    }

    // Tall-choice fallback when neither below nor above has room for the leaf without crushing it:
    // 1. beside the choice in the margin when there is one,
    // 2. otherwise over the facing page of a two-page spread (or an uncovered band when the choice spans both pages),
    // 3. otherwise over the part of the choice farthest from its beginning (bottom of the page),
    // always giving at least floorH (up to vhCap / boxH) with internal scrolling for longer answers.
    const tryFallback = () => {
      const fitFallbackHeight = (cap) => {
        const snapped = applyMaxHeight(cap, sc);
        return Math.min(el.offsetHeight || naturalH, snapped);
      };

      const finishFallback = (side, x, y, ox, oy, fromY) => {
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
        return true;
      };

      const rawAnc = typeof o.anchor === 'function' ? o.anchor() : o.anchor;
      const otherPage = rawAnc?.otherPage || null;
      const spansBoth = Boolean(isSpread && (otherPage || (anc.left < mid - gap && anc.right > mid + gap)));
      const leftChoice = spansBoth
        ? (otherPage ? (ancOnLeft ? anc : otherPage) : { left: anc.left, top: anc.top, right: mid - gap, bottom: anc.bottom })
        : (ancOnLeft ? anc : null);
      const rightChoice = spansBoth
        ? (otherPage ? (ancOnLeft ? otherPage : anc) : { left: mid + gap, top: anc.top, right: anc.right, bottom: anc.bottom })
        : (!ancOnLeft ? anc : null);
      const minMarginW = NARROW_MARGIN_W;

      // 1. Margin beside the choice (outer margin on a spread — either side if choice spans both pages — or wider side margin on single column)
      let mLeft = 0, mRight = 0, mSide = null;
      if (isSpread) {
        const l0 = Math.max(vp.left, hRect.left + EDGE), l1 = (leftChoice ? leftChoice.left : anc.left) - gap;
        const r0 = (rightChoice ? rightChoice.right : anc.right) + gap, r1 = Math.min(vp.right, hRect.right - EDGE);
        const lW = l1 - l0, rW = r1 - r0;
        if (spansBoth) {
          if (Math.max(lW, rW) >= minMarginW) {
            if (rW >= lW) { mLeft = r0; mRight = r1; mSide = 'right'; }
            else { mLeft = l0; mRight = l1; mSide = 'left'; }
          }
        } else if (ancOnLeft && lW >= minMarginW) { mLeft = l0; mRight = l1; mSide = 'left'; }
        else if (!ancOnLeft && rW >= minMarginW) { mLeft = r0; mRight = r1; mSide = 'right'; }
      } else {
        const lW = anc.left - gap - vp.left;
        const rW = vp.right - (anc.right + gap);
        if (Math.max(lW, rW) >= minMarginW) {
          if (rW >= lW) { mLeft = anc.right + gap; mRight = vp.right; mSide = 'right'; }
          else { mLeft = vp.left; mRight = anc.left - gap; mSide = 'left'; }
        }
      }
      if (mSide) {
        const mw = Math.round(clamp(prefW, minMarginW, mRight - mLeft));
        el.classList.toggle('is-narrow', mw < Math.round(270 * sc));
        el.style.width = mw + 'px';
        const anchorTop = mSide === 'right' && rightChoice ? rightChoice.top : (leftChoice ? leftChoice.top : anc.top);
        const x = mSide === 'left' ? Math.round(mRight - mw) : Math.round(mLeft);
        const topFloor = clearCornerTop(x, mw, box.top);
        const actualH = fitFallbackHeight(Math.min(fullCap, Math.max(MIN_H, box.bottom - topFloor)));
        const y = Math.round(clamp(anchorTop, topFloor, Math.max(topFloor, box.bottom - actualH)));
        return finishFallback('margin', x, y, mSide === 'left' ? '100%' : '0%', '0%', '-6px');
      }

      // 2. Facing page of a two-page spread — or, when the choice spans both pages, any uncovered band on either page
      if (isSpread && spansBoth) {
        el.classList.remove('is-narrow');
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
          const bw = Math.round(clamp(prefW, Math.min(MIN_W, best.pR - best.pL), best.pR - best.pL));
          el.style.width = bw + 'px';
          const cap = Math.max(MIN_H, Math.min(vhCap, Math.floor(best.room)));
          const actualH = fitFallbackHeight(cap);
          const x = Math.round(clamp(best.anchor.left - Math.round(16 * sc), best.pL, Math.max(best.pL, best.pR - bw)));
          const rawY = best.below ? best.top : best.bottom - actualH;
          const y = Math.round(clamp(rawY, best.top, Math.max(best.top, best.bottom - actualH)));
          return finishFallback('facing', x, y, '50%', best.below ? '0%' : '100%', best.below ? '-6px' : '6px');
        }
      } else if (isSpread) {
        el.classList.remove('is-narrow');
        const fLeft = ancOnLeft ? mid + EDGE : Math.max(vp.left, hRect.left + EDGE);
        const fRight = ancOnLeft ? Math.min(vp.right, hRect.right - EDGE) : mid - EDGE;
        if (fRight - fLeft >= MIN_W) {
          const fw = Math.round(clamp(prefW, Math.min(MIN_W, fRight - fLeft), fRight - fLeft));
          el.style.width = fw + 'px';
          const x = Math.round(fLeft + Math.max(0, (fRight - fLeft - fw) / 2));
          const topFloor = clearCornerTop(x, fw, box.top);
          const actualH = fitFallbackHeight(Math.min(fullCap, Math.max(MIN_H, box.bottom - topFloor)));
          const y = Math.round(clamp(anc.top, topFloor, Math.max(topFloor, box.bottom - actualH)));
          return finishFallback('facing', x, y, ancOnLeft ? '0%' : '100%', '0%', '-6px');
        }
      }

      // 3. Over the part of the choice farthest from its beginning (anchored to bottom of page)
      el.classList.remove('is-narrow');
      const endChoice = spansBoth && rightChoice ? rightChoice : anc;
      const endL = spansBoth && isSpread ? mid + EDGE : box.left;
      const endR = spansBoth && isSpread ? Math.min(vp.right, hRect.right - EDGE) : box.right;
      const ew = Math.round(clamp(w, Math.min(MIN_W, endR - endL), Math.max(MIN_W, endR - endL)));
      el.style.width = ew + 'px';
      const x = Math.round(clamp(endChoice.left - Math.round(16 * sc), endL, Math.max(endL, endR - ew)));
      const topFloor = clearCornerTop(x, ew, box.top);
      const overCap = spansBoth
        ? Math.min(fullCap, Math.max(MIN_H, box.bottom - topFloor))
        : Math.max(MIN_H, Math.min(fullCap, Math.max(MIN_H, box.bottom - topFloor), Math.max(floorH, Math.floor(box.bottom - (anc.top + Math.round(48 * sc))))));
      const actualH = fitFallbackHeight(overCap);
      const y = Math.round(clamp(box.bottom - actualH, topFloor, Math.max(topFloor, box.bottom - actualH)));
      return finishFallback('over-end', x, y, '50%', '100%', '8px');
    };

    const alreadyFallback = chosenSide === 'margin' || chosenSide === 'facing' || chosenSide === 'over-end';
    const bestVertical = Math.max(belowRoom, aboveRoom);
    const wantsTallFacing = Boolean(o.fullHeight && isSpread && naturalH > bestVertical + 40 * sc && bestVertical < fullCap * 0.65);
    const crushed = bestVertical < needH || wantsTallFacing;
    if ((alreadyFallback && (!refit || crushed)) || crushed) {
      if (tryFallback()) return;
    }

    // Choose side once the body actually has content (never lock while empty/loading), or on explicit refit;
    // keep the chosen side stable during streaming unless it would crush the body into an unreadable strip.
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
    chosenSide = side;

    el.classList.remove('is-narrow');
    // Align leaf left edge slightly before the word's start, strictly clamped inside the word's page bounds and viewport.
    const x = Math.round(clamp(anc.left - Math.round(16 * sc), box.left, Math.max(box.left, box.right - w)));
    const topFloor = clearCornerTop(x, w, box.top);
    const sideRoom = side === 'below' ? belowRoom : Math.max(0, (anc.top - gap) - topFloor);
    const avail = Math.max(MIN_H, Math.min(vhCap, Math.floor(sideRoom)));
    const snapped = applyMaxHeight(avail, sc);
    const actualH = Math.min(el.offsetHeight || naturalH, snapped);

    const rawY = side === 'below' ? anc.bottom + gap : anc.top - gap - actualH;
    const y = Math.round(clamp(rawY, topFloor, Math.max(topFloor, box.bottom - actualH)));

    el.style.left = x + 'px';
    el.style.top = y + 'px';
    el.dataset.side = side;

    const oxPct = clamp(((anc.left + anc.width / 2 - x) / Math.max(1, w)) * 100, 8, 92);
    el.style.setProperty('--lf-ox', oxPct.toFixed(1) + '%');
    el.style.setProperty('--lf-oy', side === 'below' ? '0%' : '100%');
    el.style.setProperty('--lf-from-y', side === 'below' ? '-8px' : '8px');
    syncScrollFade();
    syncMarginAside();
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

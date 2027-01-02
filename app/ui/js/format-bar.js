// Shared selection format bar for Studio and Notes: Italic, Bold, Underline, Mark, then Ask, Note, Copy.
// Never covers the chosen words or the line above, prefers the nearer free margin, then a line's free end
// or space between paragraphs, hides immediately on typing or scrolling, and works fully by keyboard.
import { h } from './dom.js';
import { keyed, keyLabel } from './commands.js';
import { FORMATS, formatKeyKind } from '../studio/format.js';

const GAP = 10, MARGIN_GAP = 16, EDGE = 8;

const overlaps = (a, b, pad = 0) => a.left < b.right + pad && a.right > b.left - pad && a.top < b.bottom + pad && a.bottom > b.top - pad;

export const visible = (el) => {
  if (!el || el.hidden || el.closest?.('[hidden]')) return false;
  const s = getComputedStyle(el);
  if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
  const r = el.getBoundingClientRect();
  return r.width > 1 && r.height > 1 ? r : null;
};

// Actual rendered glyph boxes of a block/line element (narrower than the full column width on short lines).
export function textRectsOf(el, box) {
  const out = [];
  if (!el.textContent?.trim()) return out;
  const range = document.createRange();
  range.selectNodeContents(el);
  for (const r of range.getClientRects()) {
    if (r.width > 0.5 && r.height > 0.5 && r.bottom >= box.top && r.top <= box.bottom) out.push(r);
  }
  return out;
}

export function formatBar({
  root,
  scrollEl,
  contentEl,
  enabled = () => true,
  hasSelection,
  editorFocused,
  active,
  toggle,
  geometry,
  focusBack,
  ask,
  canAsk = () => true,
  note,
  copy,
  consumeEscape = false,
  say = () => {},
}) {
  const events = new AbortController();
  const listen = (el, event, fn) => el.addEventListener(event, fn, { capture: true, signal: events.signal });
  const getRoot = typeof root === 'function' ? root : () => root;
  const getScroll = typeof scrollEl === 'function' ? scrollEl : () => scrollEl;
  const getContent = typeof contentEl === 'function' ? contentEl : () => contentEl;
  let timer, frame, dragging = false, extending = false, toggling = false, boundScroll = null;

  const fmtButtons = new Map();
  const formatButton = (f) => {
    const content = f.kind === 'mark' ? h('span', { class: 'sel-mk' }, f.glyph) : f.glyph;
    const btn = h('button', {
      type: 'button',
      class: 'sel-fmt sel-' + f.kind,
      'aria-label': f.label,
      'aria-pressed': 'false',
      ...keyed(f.key, f.label),
      onpointerdown: (e) => e.preventDefault(),
      onclick() {
        if (!enabled() || !hasSelection()) return hide();
        const fromBar = bar.contains(document.activeElement);
        toggling = true;
        try {
          toggle(f.kind, { fromBar });
          if (fromBar) btn.focus({ preventScroll: true });
        } finally { toggling = false; }
        sync();
        move();
      },
    }, content);
    fmtButtons.set(f.kind, btn);
    return btn;
  };

  const actionButton = (label, shortcut, fn) => h('button', {
    type: 'button',
    class: 'sel-act',
    ...(shortcut && keyed(shortcut, label)),
    onpointerdown: (e) => e.preventDefault(),
    onclick() {
      const valid = hasSelection();
      focusBack?.();
      hide();
      if (valid) fn();
    },
  }, label);

  const askBtn = ask ? actionButton('Ask', null, ask) : null;
  const actions = [
    ...(askBtn ? [askBtn] : []),
    ...(note ? [actionButton('Note', 'Ctrl Alt M', note)] : []),
    actionButton('Copy', 'Ctrl C', copy || (() => {
      if (!document.execCommand('copy')) say('Press ' + keyLabel('Ctrl C') + ' to copy.');
    })),
  ];

  const bar = h('div', { class: 'selbar fmt-bar', role: 'toolbar', 'aria-label': 'The selected words', hidden: true },
    ...FORMATS.map(formatButton),
    h('span', { class: 'sel-sep', 'aria-hidden': 'true' }),
    ...actions,
  );

  function ensureMounted() {
    const host = getRoot();
    if (!host) return null;
    if (bar.parentElement !== host) host.append(bar);
    const sc = getScroll();
    if (sc && sc !== boundScroll) {
      boundScroll = sc;
      listen(sc, 'scroll', move);
    }
    return host;
  }
  ensureMounted();

  function sync() {
    const on = active() || {};
    for (const [kind, btn] of fmtButtons) {
      btn.setAttribute('aria-pressed', String(!!on[kind]));
    }
    if (askBtn) askBtn.hidden = !canAsk();
  }

  function hide() {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    const wasOpen = !bar.hidden;
    bar.hidden = true;
    delete bar.dataset.place;
    if (wasOpen) window.dispatchEvent(new CustomEvent('alexandria:rail-corner'));
  }

  function place() {
    const hostEl = ensureMounted();
    if (!hostEl || !enabled() || (!editorFocused() && !bar.contains(document.activeElement)) || !hasSelection()) return hide();
    const g = geometry();
    if (!g || !g.rects?.length) return hide();
    const { rects, activeEdge, col, lineBlocks = [], textLines = [], headings = [], leftObs = [], rightObs = [], box, gutter = 0 } = g;
    const host = hostEl.getBoundingClientRect();
    const selTop = Math.min(...rects.map((r) => r.top));
    const selBottom = Math.max(...rects.map((r) => r.bottom));
    if (selTop >= box.bottom || selBottom <= box.top) return hide();

    sync();
    bar.style.left = '0px';
    bar.style.top = '0px';
    const wasHidden = bar.hidden;
    bar.hidden = false;
    if (wasHidden) window.dispatchEvent(new CustomEvent('alexandria:rail-corner'));
    const width = bar.offsetWidth, height = bar.offsetHeight;
    if (!width || !height) return hide();

    const inBox = (r) => r.left >= box.left + EDGE && r.right <= box.right - EDGE && r.top >= box.top + 4 && r.bottom <= box.bottom - 4;
    const clearOf = (r, list, pad = 2) => !list.some((o) => overlaps(r, o, pad));
    const clearOfBlocks = (r) => !lineBlocks.some(({ r: lr }) => overlaps(r, lr, 2));
    const clearOfText = (r, pad = 2) => !textLines.some(({ r: lr }) => overlaps(r, lr, pad));
    const clearOfSel = (r) => !rects.some((sr) => overlaps(r, sr, 2));

    const midY = Math.max(box.top + EDGE, Math.min(box.bottom - height - EDGE, (activeEdge.top + activeEdge.bottom - height) / 2));
    const makeBox = (left, top) => ({ left, top, right: left + width, bottom: top + height });
    const gaps = gutter > MARGIN_GAP ? [Math.round(gutter), MARGIN_GAP] : [MARGIN_GAP];

    // 1. Margin beside the chosen words: choose the nearer margin when the selection sits wholly in the left half.
    const selRight = Math.max(...rects.map((r) => r.right));
    const colMid = (col.left + col.right) / 2;
    const preferLeft = selRight <= colMid;
    const trySide = (side) => {
      const obs = side === 'left' ? leftObs : rightObs;
      for (const gap of gaps) {
        const x = side === 'left' ? col.left - gap - width : col.right + gap;
        const cand = makeBox(x, midY);
        if (inBox(cand) && clearOfBlocks(cand) && clearOf(cand, obs, 6) && clearOf(cand, headings, 4)) {
          setPos(cand, host, hostEl, side);
          return true;
        }
      }
      return false;
    };
    for (const side of (preferLeft ? ['left', 'right'] : ['right', 'left'])) {
      if (trySide(side)) return;
    }

    // Helper for horizontal centering on a row of selection rects, clamped inside the viewport and host.
    const centerOn = (edge) => {
      const row = rects.filter((r) => r.top < edge.bottom && r.bottom > edge.top);
      const midX = (Math.min(...row.map((r) => r.left)) + Math.max(...row.map((r) => r.right))) / 2;
      const minX = Math.max(box.left + EDGE, host.left + EDGE);
      const maxX = Math.min(box.right - EDGE, host.right - EDGE) - width;
      return Math.max(minX, Math.min(maxX, midX - width / 2));
    };

    // 2. When neither margin fits, prefer the line's own free end (no words covered; allow thin leading overhang).
    const activeRowGlyphs = textLines.filter(({ r }) => r.top < activeEdge.bottom && r.bottom > activeEdge.top && r.left >= col.left - 4 && r.right <= col.right + 4);
    if (activeRowGlyphs.length) {
      const lineEndX = Math.max(...activeRowGlyphs.map(({ r }) => r.right)) + MARGIN_GAP;
      const endCand = makeBox(lineEndX, midY);
      const trimY = Math.max(0, (height - (activeEdge.bottom - activeEdge.top)) / 2 + 2);
      const endCore = { left: endCand.left, right: endCand.right, top: endCand.top + trimY, bottom: endCand.bottom - trimY };
      if (inBox(endCand) && clearOfText(endCore, 3) && clearOfSel(endCand) && clearOf(endCand, rightObs, 6) && clearOf(endCore, headings, 3)) {
        return setPos(endCand, host, hostEl, 'end');
      }
    }

    // 3. Prefer open space between paragraphs (below or above) where no line of prose is covered.
    const belowX = centerOn(rects.at(-1));
    const belowCand = makeBox(belowX, selBottom + GAP);
    if (inBox(belowCand) && clearOfSel(belowCand) && clearOfText(belowCand, 2) && clearOf(belowCand, headings, 2)) {
      return setPos(belowCand, host, hostEl, 'below');
    }

    const aboveX = centerOn(rects[0]);
    const directAbove = makeBox(aboveX, selTop - height - GAP);
    if (inBox(directAbove) && clearOfSel(directAbove) && clearOfText(directAbove, 2) && clearOf(directAbove, headings, 2)) {
      return setPos(directAbove, host, hostEl, 'above');
    }

    // Check gap right below the paragraph containing the selection (if within ~2 lines so it stays near the words).
    const paraLinesBelow = textLines
      .filter(({ r }) => r.top >= selBottom - 2 && r.top <= selBottom + height * 2.5 && r.right > belowX && r.left < belowX + width)
      .sort((x, y) => x.r.top - y.r.top);
    if (paraLinesBelow.length) {
      for (const { r } of paraLinesBelow) {
        const gapCand = makeBox(belowX, r.bottom + GAP);
        if (inBox(gapCand) && clearOfSel(gapCand) && clearOfText(gapCand, 2) && clearOf(gapCand, headings, 2)) {
          return setPos(gapCand, host, hostEl, 'below');
        }
      }
    }

    // 4. Below the chosen words (clear of chosen words, headings, and the line above).
    if (inBox(belowCand) && clearOfSel(belowCand) && clearOf(belowCand, headings, 2)) {
      return setPos(belowCand, host, hostEl, 'below');
    }

    // 5. Last resort: above the line above so the line above stays readable.
    const linesAbove = textLines
      .map(({ r }) => r)
      .filter((r) => r.bottom <= selTop + 2 && r.right > aboveX && r.left < aboveX + width)
      .sort((x, y) => y.bottom - x.bottom);
    const lineAbove = linesAbove[0] || null;
    if (inBox(directAbove) && clearOfSel(directAbove) && clearOf(directAbove, headings, 2) && (!lineAbove || !overlaps(directAbove, lineAbove, 1))) {
      return setPos(directAbove, host, hostEl, 'above');
    }
    if (lineAbove) {
      const overAbove = makeBox(aboveX, lineAbove.top - height - GAP);
      if (inBox(overAbove) && clearOfSel(overAbove) && clearOf(overAbove, headings, 2) && !overlaps(overAbove, lineAbove, 1)) {
        return setPos(overAbove, host, hostEl, 'above');
      }
    }

    hide();
  }

  function setPos(r, host, hostEl, where) {
    bar.dataset.place = where;
    bar.style.left = Math.round(r.left - host.left + hostEl.scrollLeft) + 'px';
    bar.style.top = Math.round(r.top - host.top + hostEl.scrollTop) + 'px';
  }

  function later() {
    hide();
    if (!enabled()) return;
    if (!dragging && !extending && hasSelection()) timer = setTimeout(place, 240);
  }

  function move() {
    if (bar.hidden) return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(place);
  }

  listen(window, 'pointerdown', (e) => {
    if (bar.contains(e.target)) return;
    hide();
    const sc = getScroll();
    const onScrollbar = sc && e.target === sc && (e.offsetX > sc.clientWidth || e.offsetY > sc.clientHeight);
    const content = getContent();
    const inArea = (sc && sc.contains(e.target)) || (content && content.contains(e.target));
    dragging = !onScrollbar && inArea && !e.target.closest?.('.desk-sides') && e.button === 0;
  });
  listen(window, 'pointerup', () => {
    if (dragging) { dragging = false; later(); }
  });
  listen(window, 'pointercancel', () => { dragging = false; hide(); });
  listen(window, 'blur', (e) => { if (e.target === window) { extending = dragging = false; hide(); } });
  listen(document, 'focusin', (e) => {
    const content = getContent();
    if (!bar.contains(e.target) && !(content && content.contains(e.target))) hide();
  });
  listen(window, 'beforeinput', (e) => {
    const content = getContent();
    if (!toggling && content && content.contains(e.target)) hide();
  });
  listen(window, 'wheel', hide);
  listen(window, 'touchmove', hide);
  listen(window, 'resize', move);
  listen(window, 'keyup', (e) => {
    if (extending && !e.shiftKey) { extending = false; later(); }
  });

  function key(e) {
    const shortcut = !bar.hidden && bar.contains(e.target) && formatKeyKind(e);
    if (shortcut) {
      fmtButtons.get(shortcut)?.click();
      return true;
    }
    if (editorFocused() && e.shiftKey && /^(Arrow|Home|End|Page)/.test(e.key)) {
      extending = true;
      hide();
    }
    if (bar.hidden || e.ctrlKey || e.altKey || e.metaKey) return false;
    const buttons = [...bar.querySelectorAll('button:not([hidden])')], at = buttons.indexOf(e.target);
    if (at < 0 && !editorFocused()) return false;
    if (at < 0 && e.key === 'Escape') { hide(); return consumeEscape; }
    if (e.key === 'Escape' || (at >= 0 && e.key === 'Tab' && (e.shiftKey ? at === 0 : at === buttons.length - 1))) {
      focusBack?.(); hide(); return true;
    }
    if (at < 0 && e.key === 'Tab' && !e.shiftKey) { buttons[0]?.focus({ preventScroll: true }); return true; }
    if (at >= 0 && ['ArrowRight', 'ArrowLeft'].includes(e.key)) {
      buttons[(at + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length].focus({ preventScroll: true });
      return true;
    }
    if (at >= 0 && (e.key === 'Home' || e.key === 'End')) {
      (e.key === 'Home' ? buttons[0] : buttons.at(-1)).focus({ preventScroll: true });
      return true;
    }
    return false;
  }

  return {
    el: bar,
    key,
    hide,
    later,
    move,
    sync,
    destroy() { hide(); events.abort(); bar.remove(); },
  };
}

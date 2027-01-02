// The Studio's bar beside chosen words: Italic, Bold, Underline, Mark, then Ask, Note, Copy.
// Keeps the editor in charge of the selection, never covers the chosen words or the line above,
// prefers the nearer free margin, then a line's free end or space between paragraphs, and hides on typing or scroll.
import { h } from '../reader/set.js';
import { keyed, keyLabel } from '../js/commands.js';
import { indexAt, section } from './text.js';
import { activeFormats, FORMATS, toggleFormat } from './format.js';

const GAP = 10, MARGIN_GAP = 16, EDGE = 8;

const overlaps = (a, b, pad = 0) => a.left < b.right + pad && a.right > b.left - pad && a.top < b.bottom + pad && a.bottom > b.top - pad;
const visible = (el) => {
  if (!el || el.hidden || el.closest?.('[hidden]')) return false;
  const s = getComputedStyle(el);
  if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
  const r = el.getBoundingClientRect();
  return r.width > 1 && r.height > 1 ? r : null;
};

// Actual rendered glyph boxes of a .cm-line element (narrower than the full column width on short lines).
function textRectsOf(el, box) {
  const out = [];
  if (!el.textContent?.trim()) return out;
  const range = document.createRange();
  range.selectNodeContents(el);
  for (const r of range.getClientRects()) {
    if (r.width > 0.5 && r.height > 0.5 && r.bottom >= box.top && r.top <= box.bottom) out.push(r);
  }
  return out;
}

export function selectionBar({ root, view, ask, note, say, enabled = () => true }) {
  const events = new AbortController();
  const listen = (el, event, fn) => el.addEventListener(event, fn, { capture: true, signal: events.signal });
  let timer, frame, dragging = false, extending = false;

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
        if (!enabled() || !passage()) return hide();
        const fromBar = bar.contains(document.activeElement);
        toggleFormat(f.kind)(view);
        if (!fromBar) view.contentDOM.focus({ preventScroll: true });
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
      const valid = passage();
      hide();
      view.focus();
      if (valid) fn();
    },
  }, label);

  const actions = [
    ...(ask ? [actionButton('Ask', null, ask)] : []),
    actionButton('Note', 'Ctrl Alt M', note),
    actionButton('Copy', 'Ctrl C', () => {
      if (!document.execCommand('copy')) say('Press ' + keyLabel('Ctrl C') + ' to copy.');
    }),
  ];

  const bar = h('div', { class: 'selbar', role: 'toolbar', 'aria-label': 'The selected words', hidden: true },
    ...FORMATS.map(formatButton),
    h('span', { class: 'sel-sep', 'aria-hidden': 'true' }),
    ...actions,
  );
  root.append(bar);

  function passage() {
    if (!enabled()) return false;
    const state = view.state, { from, to } = state.selection.main;
    if (from === to || state.selection.ranges.length !== 1 || view.composing) return false;
    const s = section(state, indexAt(state, from));
    return s?.kind === 'chapter' && from >= s.body && to <= s.end && !!state.sliceDoc(from, to).trim();
  }

  function sync() {
    const active = activeFormats(view.state);
    for (const [kind, btn] of fmtButtons) {
      btn.setAttribute('aria-pressed', String(!!active[kind]));
    }
  }

  function hide() {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    const wasOpen = !bar.hidden;
    bar.hidden = true;
    delete bar.dataset.place;
    if (wasOpen) window.dispatchEvent(new CustomEvent('alexandria:rail-corner'));
  }

  // Visible text line rects (glyph bounds & block bounds), heading rects, and margin/panel obstacles.
  function obstacles(box) {
    const lineBlocks = [], textLines = [], headings = [], leftObs = [], rightObs = [];
    for (const el of view.contentDOM.querySelectorAll('.cm-line:not(.ed-hidden)')) {
      const bRects = [...el.getClientRects()].filter((r) => r.width > 1 && r.height > 1 && r.bottom >= box.top && r.top <= box.bottom);
      if (!bRects.length) continue;
      for (const r of bRects) lineBlocks.push({ el, r });
      const tRects = textRectsOf(el, box);
      for (const r of tRects) textLines.push({ el, r });
      if (el.matches('.ed-opening, .ed-part, .ed-h')) {
        for (const r of (tRects.length ? tRects : bRects)) headings.push(r);
      }
    }
    for (const el of root.querySelectorAll('.margin.right > *, .desk-beside:not([hidden])')) {
      const r = visible(el);
      if (r) rightObs.push(r);
    }
    for (const el of root.querySelectorAll('.margin.left > *, .desk-panel:not([hidden]), .said-spot, .ed-from')) {
      const r = visible(el);
      if (r) leftObs.push(r);
    }
    return { lineBlocks, textLines, headings, leftObs, rightObs };
  }

  // Find the column bounds [left, right] of the page/column containing the active selection edge.
  function columnFor(edge, pos) {
    const dom = view.domAtPos(pos).node;
    const lineEl = (dom.nodeType === 1 ? dom : dom.parentElement)?.closest('.cm-line');
    if (lineEl) {
      const rects = [...lineEl.getClientRects()].filter((r) => r.width > 1 && r.height > 1);
      const hit = rects.find((r) => r.top <= edge.bottom + 2 && r.bottom >= edge.top - 2 && r.left <= edge.right + 4 && r.right >= edge.left - 4);
      if (hit) return { left: hit.left, right: hit.right, lineEl };
    }
    const c = view.contentDOM.getBoundingClientRect();
    return { left: c.left, right: c.right, lineEl };
  }

  function place() {
    if (!enabled() || root.classList.contains('only') || (!view.hasFocus && !bar.contains(document.activeElement)) || !passage()) return hide();
    const { from, to, head } = view.state.selection.main;
    const first = view.coordsAtPos(from, 1), last = view.coordsAtPos(to, -1);
    if (!first || !last) return hide();
    const box = view.scrollDOM.getBoundingClientRect(), host = root.getBoundingClientRect();
    const range = document.createRange(), a = view.domAtPos(from), b = view.domAtPos(to);
    range.setStart(a.node, a.offset); range.setEnd(b.node, b.offset);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
    if (!rects.length) return hide();
    const selTop = Math.min(first.top, ...rects.map((r) => r.top));
    const selBottom = Math.max(last.bottom, ...rects.map((r) => r.bottom));
    if (selTop >= box.bottom || selBottom <= box.top) return hide();

    sync();
    const wasHidden = bar.hidden;
    bar.hidden = false;
    if (wasHidden) window.dispatchEvent(new CustomEvent('alexandria:rail-corner'));
    const width = bar.offsetWidth, height = bar.offsetHeight;
    if (!width || !height) return hide();

    const { lineBlocks, textLines, headings, leftObs, rightObs } = obstacles(box);
    const inBox = (r) => r.left >= box.left + EDGE && r.right <= box.right - EDGE && r.top >= box.top + 4 && r.bottom <= box.bottom - 4;
    const clearOf = (r, list, pad = 2) => !list.some((o) => overlaps(r, o, pad));
    const clearOfBlocks = (r) => !lineBlocks.some(({ r: lr }) => overlaps(r, lr, 2));
    const clearOfText = (r, pad = 2) => !textLines.some(({ r: lr }) => overlaps(r, lr, pad));
    const clearOfSel = (r) => !rects.some((sr) => overlaps(r, sr, 2));

    const activeEdge = head === from ? rects[0] : rects.at(-1);
    const col = columnFor(activeEdge, head === from ? from : Math.max(from, to - 1));
    const midY = Math.max(box.top + EDGE, Math.min(box.bottom - height - EDGE, (activeEdge.top + activeEdge.bottom - height) / 2));

    const makeBox = (left, top) => ({ left, top, right: left + width, bottom: top + height });
    const gutter = parseFloat(getComputedStyle(root.querySelector('.writing-page') || root).getPropertyValue('--gutter')) || 0;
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
          setPos(cand, host, side);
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
        return setPos(endCand, host, 'end');
      }
    }

    // 3. Prefer open space between paragraphs (below or above) where no line of prose is covered.
    const belowX = centerOn(rects.at(-1));
    const belowCand = makeBox(belowX, selBottom + GAP);
    if (inBox(belowCand) && clearOfSel(belowCand) && clearOfText(belowCand, 2) && clearOf(belowCand, headings, 2)) {
      return setPos(belowCand, host, 'below');
    }

    const aboveX = centerOn(rects[0]);
    const directAbove = makeBox(aboveX, selTop - height - GAP);
    if (inBox(directAbove) && clearOfSel(directAbove) && clearOfText(directAbove, 2) && clearOf(directAbove, headings, 2)) {
      return setPos(directAbove, host, 'above');
    }

    // Check gap right below the paragraph containing the selection (if within ~2 lines so it stays near the words).
    const paraLinesBelow = textLines
      .filter(({ r }) => r.top >= selBottom - 2 && r.top <= selBottom + height * 2.5 && r.right > belowX && r.left < belowX + width)
      .sort((x, y) => x.r.top - y.r.top);
    if (paraLinesBelow.length) {
      for (const { r } of paraLinesBelow) {
        const gapCand = makeBox(belowX, r.bottom + GAP);
        if (inBox(gapCand) && clearOfSel(gapCand) && clearOfText(gapCand, 2) && clearOf(gapCand, headings, 2)) {
          return setPos(gapCand, host, 'below');
        }
      }
    }

    // 4. Below the chosen words (clear of chosen words, headings, and the line above).
    if (inBox(belowCand) && clearOfSel(belowCand) && clearOf(belowCand, headings, 2)) {
      return setPos(belowCand, host, 'below');
    }

    // 5. Last resort: above the line above so the line above stays readable.
    const linesAbove = textLines
      .map(({ r }) => r)
      .filter((r) => r.bottom <= selTop + 2 && r.right > aboveX && r.left < aboveX + width)
      .sort((x, y) => y.bottom - x.bottom);
    const lineAbove = linesAbove[0] || null;
    if (inBox(directAbove) && clearOfSel(directAbove) && clearOf(directAbove, headings, 2) && (!lineAbove || !overlaps(directAbove, lineAbove, 1))) {
      return setPos(directAbove, host, 'above');
    }
    if (lineAbove) {
      const overAbove = makeBox(aboveX, lineAbove.top - height - GAP);
      if (inBox(overAbove) && clearOfSel(overAbove) && clearOf(overAbove, headings, 2) && !overlaps(overAbove, lineAbove, 1)) {
        return setPos(overAbove, host, 'above');
      }
    }

    hide();
  }

  function setPos(r, host, where) {
    bar.dataset.place = where;
    bar.style.left = Math.round(r.left - host.left) + 'px';
    bar.style.top = Math.round(r.top - host.top) + 'px';
  }

  function later() {
    hide();
    if (!enabled() || root.classList.contains('only')) return;
    if (!dragging && !extending && !view.state.selection.main.empty) timer = setTimeout(place, 240);
  }

  function move() {
    if (bar.hidden) return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(place);
  }

  listen(window, 'pointerdown', (e) => {
    if (bar.contains(e.target)) return;
    hide();
    const onScrollbar = e.target === view.scrollDOM && (e.offsetX > view.scrollDOM.clientWidth || e.offsetY > view.scrollDOM.clientHeight);
    dragging = !onScrollbar && view.scrollDOM.contains(e.target) && !e.target.closest('.desk-sides') && e.button === 0;
  });
  listen(window, 'pointerup', () => {
    if (dragging) { dragging = false; later(); }
  });
  listen(window, 'pointercancel', () => { dragging = false; hide(); });
  listen(window, 'blur', (e) => { if (e.target === window) { extending = dragging = false; hide(); } });
  listen(document, 'focusin', (e) => { if (!bar.contains(e.target) && !view.contentDOM.contains(e.target)) hide(); });
  listen(view.contentDOM, 'beforeinput', hide);
  listen(window, 'wheel', hide);
  listen(window, 'touchmove', hide);
  listen(view.scrollDOM, 'scroll', move);
  listen(window, 'resize', move);
  listen(window, 'keyup', (e) => {
    if (extending && !e.shiftKey) { extending = false; later(); }
  });

  function key(e) {
    if (view.hasFocus && e.shiftKey && /^(Arrow|Home|End|Page)/.test(e.key)) {
      extending = true;
      hide();
    }
    if (bar.hidden || e.ctrlKey || e.altKey || e.metaKey) return false;
    const buttons = [...bar.querySelectorAll('button')], at = buttons.indexOf(e.target);
    if (at < 0 && !view.hasFocus) return false;
    if (at < 0 && e.key === 'Escape') { hide(); return false; }
    if (e.key === 'Escape' || (at >= 0 && e.key === 'Tab' && (e.shiftKey ? at === 0 : at === buttons.length - 1))) {
      hide(); view.focus(); return true;
    }
    if (at < 0 && e.key === 'Tab' && !e.shiftKey) { buttons[0].focus({ preventScroll: true }); return true; }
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
    key,
    hide,
    later,
    update(u) {
      if (!enabled()) return hide();
      if (u.docChanged) {
        if (!bar.hidden && u.transactions.some((t) => t.isUserEvent('input.format')) && passage()) {
          sync();
          move();
        } else {
          hide();
        }
      } else if (u.selectionSet) later();
      else if (u.geometryChanged || u.viewportChanged) move();
    },
    destroy() { hide(); events.abort(); bar.remove(); },
  };
}

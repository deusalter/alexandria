// The Studio's adapter over the shared selection format bar (js/format-bar.js).
import { formatBar, textRectsOf, visible } from '../js/format-bar.js';
import { indexAt, section } from './text.js';
import { activeFormats, toggleFormat } from './format.js';

export function selectionBar({ root, view, ask, note, say, enabled = () => true }) {
  const isEnabled = () => enabled() && !root.classList.contains('only');

  function passage() {
    if (!isEnabled()) return false;
    const state = view.state, { from, to } = state.selection.main;
    if (from === to || state.selection.ranges.length !== 1 || view.composing) return false;
    const s = section(state, indexAt(state, from));
    return s?.kind === 'chapter' && from >= s.body && to <= s.end && !!state.sliceDoc(from, to).trim();
  }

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

  function geometry() {
    const { from, to, head } = view.state.selection.main;
    const first = view.coordsAtPos(from, 1), last = view.coordsAtPos(to, -1);
    if (!first || !last) return null;
    const box = view.scrollDOM.getBoundingClientRect();
    const range = document.createRange(), a = view.domAtPos(from), b = view.domAtPos(to);
    range.setStart(a.node, a.offset); range.setEnd(b.node, b.offset);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
    if (!rects.length) return null;
    const activeEdge = head === from ? rects[0] : rects.at(-1);
    const col = columnFor(activeEdge, head === from ? from : Math.max(from, to - 1));
    const gutter = parseFloat(getComputedStyle(root.querySelector('.writing-page') || root).getPropertyValue('--gutter')) || 0;
    return { rects, activeEdge, col, box, gutter, ...obstacles(box) };
  }

  const bar = formatBar({
    root,
    scrollEl: view.scrollDOM,
    contentEl: view.contentDOM,
    enabled: isEnabled,
    hasSelection: passage,
    editorFocused: () => view.hasFocus,
    active: () => activeFormats(view.state),
    toggle(kind, { fromBar }) {
      toggleFormat(kind)(view);
      if (!fromBar) view.contentDOM.focus({ preventScroll: true });
    },
    geometry,
    focusBack: () => view.focus(),
    ask,
    note,
    say,
  });

  return {
    key: bar.key,
    hide: bar.hide,
    later: bar.later,
    update(u) {
      if (!isEnabled()) return bar.hide();
      if (u.docChanged) {
        if (!bar.el.hidden && u.transactions.some((t) => t.isUserEvent('input.format')) && passage()) {
          bar.sync();
          bar.move();
        } else {
          bar.hide();
        }
      } else if (u.selectionSet) bar.later();
      else if (u.geometryChanged || u.viewportChanged) bar.move();
    },
    destroy: bar.destroy,
  };
}

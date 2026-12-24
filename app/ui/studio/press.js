// A press on the page. A hand is never quite still: until it has travelled this far it is a click, and the caret goes
// there and chooses nothing.
import { EditorSelection } from '../vendor/codemirror/state.js';
import { EditorView, ViewPlugin } from '../vendor/codemirror/view.js';
import { beginIn } from './blank.js';
import { beginning, ending } from './caret.js';
import { indexAt, section } from './text.js';

const FAR = 4;
const clicks = EditorView.domEventHandlers({ mousedown(e, view) {
  if (e.button) return false; const win = view.dom.ownerDocument.defaultView;
  const moved = (m) => { if (m.buttons & 1 && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < FAR) m.stopImmediatePropagation(); else over(); };
  const over = () => { win.removeEventListener('mousemove', moved, true); win.removeEventListener('mouseup', over, true); };
  win.addEventListener('mousemove', moved, true); win.addEventListener('mouseup', over, true); return false;
} });
// Beside the lines the browser would choose by itself, and know nothing of this: such a press is one on the line next to it.
const beside = ViewPlugin.define((view) => {
  const box = view.scrollDOM, down = (e) => {
    if (e.target !== box || e.button || e.defaultPrevented) return; const x = e.clientX - box.getBoundingClientRect().left - box.clientLeft; if (x < 0 || x >= box.clientWidth) return;   // the scrollbar
    e.preventDefault(); view.contentDOM.dispatchEvent(new MouseEvent('mousedown', e));
  };
  box.addEventListener('mousedown', down); return { destroy: () => box.removeEventListener('mousedown', down) };
});
// A line the caret leaves out of sight is measured by guess again. The editor only makes up for that, and holds the page
// where it was, when it has something else to measure: else all you see would slide away under the button.
const still = { key: 'still', read() {} };
const stays = EditorView.updateListener.of((u) => { if (u.selectionSet) u.view.requestMeasure(still); });

// The air around the name of a chapter is empty page, and no part of the name: under it you are in the words that begin
// there, above it in the last of the chapter before. What you write next must never become part of a name.
function inAir(view, y) {
  const st = view.state, block = view.lineBlockAtHeight(y - view.documentTop), i = indexAt(st, block.from), s = section(st, i); if (!s || st.doc.lineAt(block.from).from !== s.pos) return null;
  const at = view.domAtPos(s.name).node, line = (at.nodeType === 1 ? at : at.parentElement)?.closest('.cm-line'); if (!line) return null; const r = line.getBoundingClientRect(), css = getComputedStyle(line);
  if (y > r.bottom - parseFloat(css.paddingBottom)) return s.kind === 'chapter' ? beginIn(st, s) ?? beginning(st, s) : null;
  const before = y < r.top + parseFloat(css.paddingTop) && section(st, i - 1); return before && before.kind === 'chapter' ? ending(st, before) : null;
}
const airs = EditorView.mouseSelectionStyle.of((view, e) => {
  if (e.button) return null; const there = inAir(view, e.clientY); if (there == null) return null; let start = e.shiftKey ? view.state.selection.main.anchor : there;
  return {
    get: (now) => EditorSelection.single(start, inAir(view, now.clientY) ?? view.posAtCoords({ x: now.clientX, y: now.clientY }, false)),
    update(u) { if (u.docChanged) start = u.changes.mapPos(start); },
  };
});

export const presses = [clicks, beside, stays, airs];

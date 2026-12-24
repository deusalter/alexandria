// A press on the page. A hand is never quite still: until it has travelled this far it is a click, and the caret goes
// there and chooses nothing.
import { EditorView, ViewPlugin } from '../vendor/codemirror/view.js';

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

export const presses = [clicks, beside, stays];

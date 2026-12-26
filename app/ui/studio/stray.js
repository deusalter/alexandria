// Words that come from no key: an input method, a dead key, the emoji panel, dictation. The browser puts them where it had
// its selection last, also while the keyboard is in a list or on a button beside the page, and it cannot be refused that.
// There the page has long moved on, and the editor would read what it finds as chapters taken out.
import { Prec } from '../vendor/codemirror/state.js';
import { EditorView, ViewPlugin } from '../vendor/codemirror/view.js';

const writes = (el) => !!el?.isContentEditable || !!el?.matches?.('input, textarea');
// It says so beforehand, to whatever has the keyboard. If nothing can be written there, the selection is taken out of the page, and
// the words have nowhere to go. It stands again when you come back.
const elsewhere = ViewPlugin.define((view) => {
  const page = view.contentDOM, doc = page.ownerDocument, names = ['compositionstart', 'beforeinput']; let gone = false;
  const comes = (e) => { if (writes(e.target)) return; const s = doc.getSelection(); if (!page.contains(s.anchorNode)) return; s.removeAllRanges(); gone = true; if (e.type === 'beforeinput') e.preventDefault(); };
  const back = () => { if (gone) { gone = false; view.focus(); } };
  for (const n of names) doc.addEventListener(n, comes, true); page.addEventListener('focus', back);
  return { destroy() { for (const n of names) doc.removeEventListener(n, comes, true); page.removeEventListener('focus', back); } };
});
// Typing takes away what is chosen, or a few letters in one line. What the page seems to have lost beyond that, over the
// end of a line, no hand took away: it stands again.
const wide = Prec.highest(EditorView.inputHandler.of((view, from, to) => {
  const { doc, selection: { main: r } } = view.state, lost = doc.sliceString(from, Math.min(to, Math.max(from, r.from))) + '\0' + doc.sliceString(Math.max(from, Math.min(to, r.to)), to);
  if (!lost.split('\0').some((t) => /\S\s*\n\s*\S/.test(t))) return false;
  if (view.composing) queueMicrotask(() => { if (view.root.activeElement === view.contentDOM) { view.contentDOM.blur(); view.focus(); } }); return true;
}));
export const stray = [elsewhere, wide];

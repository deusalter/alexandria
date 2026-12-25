// The Studio's editor: one CodeMirror over the whole manuscript. It knows nothing of the archive or of the page around it.
import { Compartment, EditorSelection, EditorState, Prec, Transaction } from '../vendor/codemirror/state.js';
import { EditorView, ViewPlugin } from '../vendor/codemirror/view.js';
import { history, historyField, redo, undo } from '../vendor/codemirror/commands.js';
import { copied, fresh, indexAt, manuscript, named, section, structural } from './text.js';
import { markdownOf } from '../js/from-html.js';
import { beginIn } from './blank.js';
import { beginning, ending, renamed, standing } from './caret.js';
import { citesOf, follow, leaving } from './carry.js';
import { setting } from './setting.js';
import { htmlOf, OURS } from './to-html.js';
import { curl, keys } from './keys.js';

const LIMIT = 3.5e6;                                 // what is kept of the undo history, in characters

// A press on the page. A hand is never quite still: until it has travelled this far it is a click, and the caret goes
// there and chooses nothing.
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

// Words that become the name of a chapter. A name is printed wherever the book goes, so what somebody said beside it in the
// other program never goes into it: it stands at the first words of the chapter.
const beforeWords = (said, rest) => said + (/^(#|>|---|\s*(-|\d+\.) |\||\*\s?\*\s?\*)/.test(rest) ? '\n\n' : '');
function name(view, s, text) {
  const NOTE = /<!--[\s\S]*?-->/g, st = view.state, { from, to } = st.selection.main, gap = /\n\s*\n/.exec(text), first = gap ? text.slice(0, gap.index) : text, said = (first.match(NOTE) || []).join(''), bare = first.replace(NOTE, ''), how = { userEvent: 'input.paste', scrollIntoView: true };
  const at = !said || gap || s.kind === 'chapter' ? s : section(st, s.i + 1), rest = gap ? text.slice(gap.index + gap[0].length) : at ? st.sliceDoc(at.body, at.end) : '';
  if (!said || gap || to > s.head || at?.kind !== 'chapter' || at.body <= at.head) return view.dispatch(st.replaceSelection(st.toText(!said ? text : gap ? bare + '\n\n' + beforeWords(said, rest) + rest : bare + '\n\n' + said)), how);
  const now = bare.replace(/\s*\n\s*/g, ' ').trim(); view.dispatch({ changes: [{ from, to, insert: now }, { from: at.body, insert: st.toText(beforeWords(said, rest)) }], selection: { anchor: from + now.length }, annotations: structural.of(true), ...how });
}
// What you paste out of another program keeps its italics, headings, quotations and footnotes. Ctrl Shift V brings the words alone.
const pasted = Prec.high(EditorView.domEventHandlers({ paste(e, view) {
  const data = e.clipboardData, st = view.state, html = data?.getData('text/html') || '', text = !st.readOnly && !html.includes(OURS) && markdownOf(html, data?.getData('text/plain')); if (!text) return false; const { from, to } = st.selection.main, s = section(st, indexAt(st, from));
  // What becomes the name of a chapter has no sign of a heading: a single line, or the first where there is no name yet.
  const names = s && from <= s.head && (!/\n\s*\n/.test(text) || (to <= s.head && !(st.sliceDoc(s.name, Math.max(s.name, from)) + st.sliceDoc(Math.max(s.name, to), s.head)).trim()));
  if (names) return e.preventDefault(), name(view, s, text.replace(/^#{1,3} /, '')), true;
  // A heading, a quotation, a list, a table or a break has lines of its own, also where it comes into the middle of a paragraph.
  const OWN = /<li\b|mso-list:/i.test(html) ? /^(#{1,3} |> |\s*(-|\d+\.) |\| |\*\s?\*\s?\*$)/ : /^(#{1,3} |> |\| |\*\s?\*\s?\*$)/, all = text.replace(/(\n+\[\^\d+\]: .*(\n+    .*)*)+$/, '').split('\n'), body = !s || from > s.head, line = st.doc.lineAt(to);
  const before = body && OWN.test(all[0]) && st.sliceDoc(st.doc.lineAt(from).from, from).trim() ? '\n\n' : '', behind = body && OWN.test(all.at(-1)) && st.sliceDoc(to, line.to).trim() ? '\n\n' : '';
  e.preventDefault(); view.dispatch(st.replaceSelection(st.toText(before + text + behind)), { userEvent: 'input.paste', scrollIntoView: true }); return true;
} }));

// What you copy, cut or drag out is Markdown, as before, and beside it the same set in type for programs that take that.
// cites(state): the citations as they print, each with its place.
function dressed(view, left, cites) {
  const dress = (e) => {
    const data = e.clipboardData || e.dataTransfer, it = left(); if (!it || !data?.getData('text/plain')) return; const r = it.state.selection.main, gone = new Map(), s = section(it.state, indexAt(it.state, r.from));
    let text = leaving(it.text, it.state, (x) => copied(named(x)), (i, ids) => gone.set(i, ids)); if (s && r.from <= s.name && r.to > s.head && s.title.trim()) text = '# ' + text.replace('\n', '\n\n');   // the caret stands behind the mark of the first name
    const html = htmlOf(text, citesOf(cites?.(it.state) || [], it.state, gone)); if (html) data.setData('text/html', html);
  };
  for (const name of ['copy', 'cut', 'dragstart']) view.dom.addEventListener(name, dress);
}

// o: { parent, doc (from join), undo (from packUndo) or null, newN (the number of a new chapter), label, unnamed, refs, cite, cites, curl, lang, onChange(update), extensions }
export function makeEditor(o) {
  const quotes = new Compartment(); let left = null;
  const make = (was) => EditorState.create({ doc: o.doc, selection: was?.selection && EditorSelection.fromJSON(was.selection), extensions: [
    standing, renamed, follow, manuscript, o.newN ? fresh.of(o.newN) : [], history({ newGroupDelay: 700 }), was ? historyField.init((st) => historyField.spec.fromJSON(was.history, st)) : [], keys, presses, pasted, quotes.of(curl.of(o.curl ?? true)), setting(o),
    EditorView.lineWrapping, EditorView.perLineTextDirection.of(true), EditorView.contentAttributes.of({ class: 'ed', spellcheck: 'true', autocorrect: 'off', autocapitalize: 'off', 'aria-label': 'The manuscript', ...(o.lang ? { lang: o.lang } : {}) }),
    EditorView.clipboardOutputFilter.of((text, state) => { left = { text, state }; return leaving(text, state); }), EditorView.updateListener.of((u) => o.onChange?.(u)), o.extensions || [],
  ] });
  let state; try { state = make(o.undo); if (o.undo) for (const step of [undo, redo]) step({ state, dispatch(tr) { tr.newDoc.lines; } }); } catch { state = make(null); }   // a history that does not fit is dropped, never the words
  state = state.update({ selection: state.selection, annotations: Transaction.addToHistory.of(false) }).state;   // the caret begins where it may stand
  const view = new EditorView({ state, parent: o.parent }); dressed(view, () => { const it = left; left = null; return it; }, o.cites);
  return { view, get state() { return view.state; }, dispatch: (...t) => view.dispatch(...t), setCurl: (yes) => view.dispatch({ effects: quotes.reconfigure(curl.of(yes)) }), focus: () => view.focus(), destroy: () => view.destroy() };
}

// The undo history as it is kept between sittings: the oldest steps go first when it grows too long.
export function packUndo(state) {
  const { history: h, selection } = state.toJSON({ history: historyField }); let { done, undone } = h, size = JSON.stringify(h).length;
  while (size > LIMIT && done.length > 1) { const cut = Math.ceil(done.length / 4); done = done.slice(cut); size = JSON.stringify({ done, undone }).length; }
  return size > LIMIT ? null : { selection, history: { done, undone } };
}

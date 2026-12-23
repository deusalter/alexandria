// The Studio's editor: one CodeMirror over the whole manuscript. It knows nothing of the archive or of the page around it.
import { Compartment, EditorSelection, EditorState, Prec, Transaction } from '../vendor/codemirror/state.js';
import { EditorView } from '../vendor/codemirror/view.js';
import { history, historyField, redo, undo } from '../vendor/codemirror/commands.js';
import { fresh, indexAt, manuscript, section } from './text.js';
import { markdownOf } from '../js/from-html.js';
import { standing } from './caret.js';
import { follow, leaving } from './carry.js';
import { setting } from './setting.js';
import { curl, keys } from './keys.js';

const LIMIT = 3.5e6;                                 // what is kept of the undo history, in characters

// What you paste out of another program keeps its italics, headings, quotations and footnotes. Ctrl Shift V brings the words alone.
const pasted = Prec.high(EditorView.domEventHandlers({ paste(e, view) {
  const data = e.clipboardData, st = view.state, text = data && !st.readOnly && markdownOf(data.getData('text/html'), data.getData('text/plain')); if (!text) return false; const { from, to } = st.selection.main, s = section(st, indexAt(st, from));
  // What becomes the name of a chapter has no sign of a heading: a single line, or the first where there is no name yet.
  const names = s && from <= s.head && (!/\n\s*\n/.test(text) || (to <= s.head && !(st.sliceDoc(s.name, Math.max(s.name, from)) + st.sliceDoc(Math.max(s.name, to), s.head)).trim()));
  e.preventDefault(); view.dispatch(st.replaceSelection(st.toText(names ? text.replace(/^#{1,3} /, '') : text)), { userEvent: 'input.paste', scrollIntoView: true }); return true;
} }));

// o: { parent, doc (from join), undo (from packUndo) or null, newN (the number of a new chapter), label, unnamed, refs, cite, curl, lang, onChange(update), extensions }
export function makeEditor(o) {
  const quotes = new Compartment();
  const make = (was) => EditorState.create({ doc: o.doc, selection: was?.selection && EditorSelection.fromJSON(was.selection), extensions: [
    standing, follow, manuscript, o.newN ? fresh.of(o.newN) : [], history({ newGroupDelay: 700 }), was ? historyField.init((st) => historyField.spec.fromJSON(was.history, st)) : [], keys, pasted, quotes.of(curl.of(o.curl ?? true)), setting(o),
    EditorView.lineWrapping, EditorView.perLineTextDirection.of(true), EditorView.contentAttributes.of({ class: 'ed', spellcheck: 'true', autocorrect: 'off', autocapitalize: 'off', 'aria-label': 'The manuscript', ...(o.lang ? { lang: o.lang } : {}) }),
    EditorView.clipboardOutputFilter.of(leaving), EditorView.updateListener.of((u) => o.onChange?.(u)), o.extensions || [],
  ] });
  let state; try { state = make(o.undo); if (o.undo) for (const step of [undo, redo]) step({ state, dispatch(tr) { tr.newDoc.lines; } }); } catch { state = make(null); }   // a history that does not fit is dropped, never the words
  state = state.update({ selection: state.selection, annotations: Transaction.addToHistory.of(false) }).state;   // the caret begins where it may stand
  const view = new EditorView({ state, parent: o.parent });
  return { view, get state() { return view.state; }, dispatch: (...t) => view.dispatch(...t), setCurl: (yes) => view.dispatch({ effects: quotes.reconfigure(curl.of(yes)) }), focus: () => view.focus(), destroy: () => view.destroy() };
}

// The undo history as it is kept between sittings: the oldest steps go first when it grows too long.
export function packUndo(state) {
  const { history: h, selection } = state.toJSON({ history: historyField }); let { done, undone } = h, size = JSON.stringify(h).length;
  while (size > LIMIT && done.length > 1) { const cut = Math.ceil(done.length / 4); done = done.slice(cut); size = JSON.stringify({ done, undone }).length; }
  return size > LIMIT ? null : { selection, history: { done, undone } };
}

// The Studio's editor: one CodeMirror over the whole manuscript. It knows nothing of the archive or of the page around it.
import { Compartment, EditorSelection, EditorState } from '../vendor/codemirror/state.js';
import { EditorView } from '../vendor/codemirror/view.js';
import { history, historyField } from '../vendor/codemirror/commands.js';
import { manuscript, unmarked } from './text.js';
import { setting } from './setting.js';
import { curl, keys } from './keys.js';

const LIMIT = 3.5e6;                                 // what is kept of the undo history, in characters

// o: { parent, doc (from join), undo (from packUndo) or null, label, unnamed, refs, cite, curl, lang, onChange(update), extensions }
export function makeEditor(o) {
  const quotes = new Compartment();
  const make = (undo) => EditorState.create({ doc: o.doc, selection: undo?.selection && EditorSelection.fromJSON(undo.selection), extensions: [
    manuscript, history({ newGroupDelay: 700 }), undo ? historyField.init((st) => historyField.spec.fromJSON(undo.history, st)) : [], keys, quotes.of(curl.of(o.curl ?? true)), setting(o),
    EditorView.lineWrapping, EditorView.contentAttributes.of({ class: 'ed', spellcheck: 'true', autocorrect: 'off', autocapitalize: 'off', 'aria-label': 'The manuscript', ...(o.lang ? { lang: o.lang } : {}) }),
    EditorView.clipboardOutputFilter.of(unmarked), EditorView.updateListener.of((u) => o.onChange?.(u)), o.extensions || [],
  ] });
  let state; try { state = make(o.undo); } catch { state = make(null); }   // a history that does not fit is dropped, never the words
  const view = new EditorView({ state, parent: o.parent });
  return { view, get state() { return view.state; }, dispatch: (...t) => view.dispatch(...t), setCurl: (yes) => view.dispatch({ effects: quotes.reconfigure(curl.of(yes)) }), focus: () => view.focus(), destroy: () => view.destroy() };
}

// The undo history as it is kept between sittings: the oldest steps go first when it grows too long.
export function packUndo(state) {
  const { history: h, selection } = state.toJSON({ history: historyField }); let { done, undone } = h, size = JSON.stringify(h).length;
  while (size > LIMIT && done.length > 1) { const cut = Math.ceil(done.length / 4); done = done.slice(cut); size = JSON.stringify({ done, undone }).length; }
  return size > LIMIT ? null : { selection, history: { done, undone } };
}

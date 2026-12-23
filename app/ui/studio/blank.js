// The chapter you stand in, while nothing is written in it, has your chapter templates lying under the caret.
// They are drawn, never text: nothing that counts, keeps, exports or copies the words sees them.
import { StateField } from '../vendor/codemirror/state.js';
import { Decoration, EditorView, keymap, WidgetType } from '../vendor/codemirror/view.js';
import { offer } from '../js/mind/templates.js';
import { h } from '../reader/set.js';
import { indexAt, section } from './text.js';

function emptyHere(state) {
  const s = section(state, indexAt(state, state.selection.main.head)); if (s?.kind !== 'chapter') return null;
  for (const piece of state.doc.iterRange(s.body, s.end)) if (piece.trim()) return null;   // the first word ends the look
  return s;
}

// A template goes into an empty chapter as one change, so one undo takes it back. -> where the cursor stands in its words
export function writeIn(view, s, text, at, scrollIntoView = false) {
  const written = text.replaceAll('\r\n', '\n'), to = Math.min(written.length, text.slice(0, at).replaceAll('\r\n', '\n').length);
  view.dispatch({ changes: { from: s.body, to: s.end, insert: written }, selection: { anchor: s.body + to }, scrollIntoView, userEvent: 'input.template' });
  return to;
}

// meta(): the manuscript. Up and Down pass the names by; Tab goes to them and Esc comes back.
export function blank(meta) {
  let names = null;
  const lying = (view) => names ||= offer('chapter', {
    empty: () => !!emptyHere(view.state),
    vars: () => ({ chapter: emptyHere(view.state)?.title.trim(), manuscript: meta().title }),
    give: (text, at) => { const s = emptyHere(view.state); if (s) { writeIn(view, s, text, at, true); view.focus(); } },
    back: () => view.focus(),
    drawn: () => view.requestMeasure(),
  });
  class Names extends WidgetType {
    constructor(n) { super(); this.n = n; }
    eq(other) { return other.n === this.n; }
    toDOM(view) { const el = lying(view); el.sync(); return h('div', { class: 'ed-under' }, el); }
    ignoreEvent() { return true; }
  }
  // It lies before the next chapter's line, not after the empty one: after it, the first letter typed goes astray.
  const under = (state) => {
    const s = emptyHere(state); if (!s) return Decoration.none;
    const last = s.end === state.doc.length;
    return Decoration.set([Decoration.widget({ widget: new Names(s.n), block: true, side: last ? 1 : -1 }).range(last ? s.end : s.end + 1)]);
  };
  const field = StateField.define({ create: under, update: (was, tr) => tr.docChanged || tr.selection ? under(tr.state) : was, provide: (f) => EditorView.decorations.from(f) });
  return [field, keymap.of([{ key: 'Tab', run: (view) => !!(view.state.field(field).size && names?.isConnected && names.first()) }])];
}

// The chapter you stand in, while nothing is written in it, has your chapter templates lying under the caret.
// They are drawn, never text: nothing that counts, keeps, exports or copies the words sees them.
import { isolateHistory } from '../vendor/codemirror/commands.js';
import { StateField } from '../vendor/codemirror/state.js';
import { Decoration, EditorView, keymap, WidgetType } from '../vendor/codemirror/view.js';
import { offer } from '../js/mind/templates.js';
import { h } from '../reader/set.js';
import { indexAt, section } from './text.js';

// The chapter at a place in the draft, while nothing is written in it.
function emptyAt(state, pos) {
  const s = section(state, indexAt(state, pos)); if (s?.kind !== 'chapter') return null;
  for (const piece of state.doc.iterRange(s.body, s.end)) if (piece.trim()) return null;   // the first word ends the look
  return s;
}
const emptyHere = (state) => emptyAt(state, state.selection.main.head);

// A template goes into an empty chapter as one change, so one undo takes it back. -> where the cursor stands in its words
export function writeIn(view, s, text, at, scrollIntoView = false) {
  const written = text.replaceAll('\r\n', '\n'), to = Math.min(written.length, text.slice(0, at).replaceAll('\r\n', '\n').length);
  // A step of its own to take back: what you type straight after is not taken with it.
  view.dispatch({ changes: { from: s.body, to: s.end, insert: written }, selection: { anchor: s.body + to }, scrollIntoView, userEvent: 'input.template', annotations: isolateHistory.of('full') });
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
  // An empty chapter you have left keeps their room, unseen, while it stays empty. Taken away as you press on a line
  // below, the page would move under the button you are holding, and words you never meant would be selected.
  const room = () => { const copy = names.cloneNode(true); copy.hidden = !names.childElementCount; return copy; };
  class Names extends WidgetType {
    constructor(n, here) { super(); this.n = n; this.here = here; }
    eq(other) { return other.n === this.n && other.here === this.here; }
    toDOM(view) { const box = h('div', { class: 'ed-under' }); this.updateDOM(box, view); return box; }
    updateDOM(box, view) {
      const el = lying(view); if (this.here) el.sync();
      box.classList.toggle('kept', !this.here); box.replaceChildren(this.here ? el : room()); return true;
    }
    ignoreEvent() { return true; }
  }
  // seen: where the empty chapters that have had them begin. The widget lies before the next chapter's line, not after
  // the empty one: after it, the first letter typed goes astray.
  const rooms = (state, seen) => {
    const here = emptyHere(state), found = new Map();
    for (const at of here ? [...seen, here.body] : seen) { const s = emptyAt(state, at); if (s?.body === at) found.set(at, s); }
    const marks = [...found.values()].sort((a, b) => a.body - b.body).map((s) => {
      const last = s.end === state.doc.length;
      return Decoration.widget({ widget: new Names(s.n, s.body === here?.body), block: true, side: last ? 1 : -1 }).range(last ? s.end : s.end + 1);
    });
    return { seen: [...found.keys()], deco: Decoration.set(marks) };
  };
  const field = StateField.define({
    create: (state) => rooms(state, []),
    update: (was, tr) => tr.docChanged || tr.selection ? rooms(tr.state, was.seen.map((at) => tr.changes.mapPos(at, -1))) : was,
    provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
  });
  return [field, keymap.of([{ key: 'Tab', run: (view) => !!(emptyHere(view.state) && names?.isConnected && names.first()) }])];
}

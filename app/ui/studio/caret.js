// Where the caret may stand: never in a line nobody sees, which is an empty one between two paragraphs or after the last,
// or the words of a footnote. What you typed there would break the footnote, or stand somewhere you did not see.
import { EditorState, Facet } from '../vendor/codemirror/state.js';
import { again, indexAt, onset, propsEnd, section, structural } from './text.js';
import { ViewPlugin } from '../vendor/codemirror/view.js';
import { DEF, lines } from './setting.js';

const first = (x) => (x.lone ? x.line.to : x.line.from + (x.p?.a || 0)), last = (x) => x.line.from + (x.p ? x.p.b : x.line.length);
// Where the words of a chapter begin on the page, or null when there is no line to write in: only footnotes.
export function beginning(st, s) { const x = lines(st, s.body, s.end, -1).find((l) => !l.hidden && !l.e && (l.kind !== 'props' || l.lone)); return x ? first(x) : null; }
// And where they end: before its footnotes, which nobody sees there.
export function ending(st, s) { const x = lines(st, s.body, s.end, -1).findLast((l) => !l.hidden && !l.e); return x ? last(x) : null; }
// The nearest place that shows: the end of what stands before it in the chapter, or the beginning of what follows.
function seen(st, pos, own) {
  const all = lines(st, pos, pos, own); if (!all.at(-1).hidden) return pos;
  const before = all.findLast((x) => !x.hidden), s = section(st, indexAt(st, pos)); return before && !before.e ? last(before) : s ? beginning(st, s) ?? s.head : pos;
}
// A line to write in before anything else in a chapter: its first one, or one made for it above the footnotes it consists of.
// -> { at, gap } where the words go, and what goes in after them.
export function opened(st, s) { const at = beginning(st, s); return { at: at ?? onset(st, s), gap: at == null ? '\n\n' : '' }; }
// (state, pos) -> true for an empty line the caret may stand in all the same: one a template left for you.
export const lets = Facet.define();
// Going somewhere, moving chapters about, and putting in words that end with their footnotes: you go on after the last words
// you see. What you type is let be: a line you have just broken off is empty until the next letter.
export const standing = EditorState.transactionFilter.of((tr) => {
  if (!tr.selection && !tr.docChanged) return tr; const { empty, head } = tr.newSelection.main; if (!empty) return tr;
  if (tr.docChanged && !tr.annotation(structural)) {
    const l = tr.newDoc.lineAt(head), to = (spec) => [tr, { ...spec, sequential: true }];
    if (DEF.test(l.text)) { if (tr.isUserEvent('input.type')) return tr; const at = seen(tr.state, head, head); return at === head ? tr : to({ selection: { anchor: at } }); }
    // Everything after a footnote is gone, and its own line break too: one empty line stays between them, or the next words would be the note's.
    return tr.isUserEvent('delete') && !l.text.trim() && l.number > 1 && DEF.test(tr.newDoc.line(l.number - 1).text) ? to({ changes: { from: head, insert: '\n' }, selection: { anchor: head + 1 } }) : tr;
  }
  if (!tr.docChanged && tr.startState.facet(lets).some((may) => may(tr.startState, head))) return tr;
  const at = tr.docChanged ? seen(tr.state, head, tr.selection ? -1 : head) : seen(tr.startState, head); return at === head ? tr : [tr, { selection: { anchor: at }, sequential: true }];
});
// A name you change is another one: the heading that said the old one below it goes with the first letter, in the same step.
export const renamed = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !(tr.isUserEvent('input') || tr.isUserEvent('delete')) || tr.annotation(structural)) return tr;
  const st = tr.startState, gone = new Map(); tr.changes.iterChangedRanges((from, to) => {
    const s = section(st, indexAt(st, from)), l = s && !gone.has(s.i) && from >= s.name && to <= s.head ? again(st, s) : null; if (l) gone.set(s.i, { from: l.from, to: onset(st, s) });
  }, true);
  return gone.size ? [tr, { changes: [...gone.values()] }] : tr;
});
// The properties above a chapter stay what they are, folded or not: words written right behind them begin below, and
// nothing deleted from below runs into them. In a chapter without a line of its own for words you write there.
const isLone = (st, p) => { const l = lines(st, p, p).at(-1); return l.kind === 'props' && !!l.lone; };
const propsAbove = (st, pos) => { const p = propsEnd(st, section(st, indexAt(st, pos))); return p && pos >= p ? p : 0; };
const apart = EditorState.transactionFilter.of((tr) => {
  const st = tr.startState, { empty, head } = st.selection.main; if (tr.annotation(structural)) return tr;
  if (!tr.docChanged) {
    const to = tr.selection?.main; if (!to?.empty || !tr.isUserEvent('select.pointer')) return tr;
    const l = st.doc.lineAt(to.head), p = propsEnd(st, section(st, indexAt(st, to.head))); return p === l.to && to.head < p && isLone(st, p) ? [tr, { selection: { anchor: p }, sequential: true }] : tr;
  }
  let n = 0, x = null; tr.changes.iterChanges((from, to, _a, _b, ins) => { n++; x = { from, to, ins }; }); if (n !== 1) return tr;
  if (tr.isUserEvent('delete')) {
    const p = empty && propsAbove(st, head); if (!p || x.from > p || (head === p && !isLone(st, p))) return tr;
    const l = st.doc.lineAt(x.to); return x.from < p || st.sliceDoc(x.to, l.to).trim() ? [] : tr;
  }
  return tr.isUserEvent('input') && !tr.isUserEvent('input.type.compose') && x.from === x.to && x.ins.length && x.ins.line(1).length && propsAbove(st, x.from) === x.from ? [tr, { changes: { from: x.from, insert: '\n\n' }, sequential: true }] : tr;
});
// Letters that are put together from several keys need their line before the first of them: the page may not change under
// them. Where no key says that they come, the line is made when they are done.
const ready = ViewPlugin.fromClass(class {
  constructor() { this.at = null; }
  update(u) {
    if (this.at != null) this.at = u.changes.mapPos(this.at, -1);
    for (const tr of u.transactions) if (tr.isUserEvent('input.type.compose')) tr.changes.iterChanges((from, _to, _a, _b, ins) => { if (ins.length && propsAbove(tr.startState, from) === from) this.at = from; });
  }
}, { eventHandlers: {
  keydown(e, view) { if (e.keyCode !== 229) return; const { state: st } = view, { empty, head } = st.selection.main; if (empty && !view.composing && propsAbove(st, head) === head) view.dispatch({ changes: { from: head, insert: '\n\n' }, selection: { anchor: head + 2 }, userEvent: 'input' }); },
  compositionend(_e, view) { setTimeout(() => { const at = this.at; this.at = null; if (at != null && view.dom.isConnected && /^---\S/.test(view.state.sliceDoc(at - 3, at + 1))) view.dispatch({ changes: { from: at, insert: '\n\n' }, userEvent: 'input' }); }, 60); },
} });
export const below = [apart, ready];

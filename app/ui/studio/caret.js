// Where the caret may stand: never in a line nobody sees, which is an empty one between two paragraphs or after the last,
// or the words of a footnote. What you typed there would break the footnote, or stand somewhere you did not see.
import { EditorState, Facet } from '../vendor/codemirror/state.js';
import { again, indexAt, section, structural } from './text.js';
import { DEF, lines } from './setting.js';

const first = (x) => x.line.from + (x.p?.a || 0), last = (x) => x.line.from + (x.p ? x.p.b : x.line.length);
// Where the words of a chapter begin on the page, or null when there is no line to write in: only footnotes.
export function beginning(st, s) { const x = lines(st, s.body, s.end, -1).find((l) => !l.hidden && !l.e); return x ? first(x) : null; }
// And where they end: before its footnotes, which nobody sees there.
export function ending(st, s) { const x = lines(st, s.body, s.end, -1).findLast((l) => !l.hidden && !l.e); return x ? last(x) : null; }
// The nearest place that shows: the end of what stands before it in the chapter, or the beginning of what follows.
function seen(st, pos, own) {
  const all = lines(st, pos, pos, own); if (!all.at(-1).hidden) return pos;
  const before = all.findLast((x) => !x.hidden), s = section(st, indexAt(st, pos)); return before && !before.e ? last(before) : s ? beginning(st, s) ?? s.head : pos;
}
// A line to write in before anything else in a chapter: its first one, or one made for it above the footnotes it consists of.
// -> { at, gap } where the words go, and what goes in after them.
export function opened(st, s) { const at = beginning(st, s); return { at: at ?? s.body, gap: at == null ? '\n\n' : '' }; }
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
  const st = tr.startState; let from = Infinity, to = -1; tr.changes.iterChangedRanges((a, b) => { from = Math.min(from, a); to = Math.max(to, b); });
  const s = section(st, indexAt(st, from)), l = s && from >= s.name && to <= s.head ? again(st, s) : null; if (!l) return tr;
  let next = st.doc.line(l.number + 1); while (!next.text.trim() && next.to < s.end) next = st.doc.line(next.number + 1);
  return [tr, { changes: { from: l.from, to: next.from } }];
});

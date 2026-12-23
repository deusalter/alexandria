// Where the caret may stand: never in a line nobody sees, which is an empty one between two paragraphs or after the last,
// or the words of a footnote. What you typed there would break the footnote, or stand somewhere you did not see.
import { EditorState } from '../vendor/codemirror/state.js';
import { indexAt, section, structural } from './text.js';
import { lines } from './setting.js';

const first = (x) => x.line.from + (x.p?.a || 0), last = (x) => x.line.from + (x.p ? x.p.b : x.line.length);
// Where the words of a chapter begin on the page, or null when there is no line to write in: only footnotes.
export function beginning(st, s) { const x = lines(st, s.body, s.end, -1).find((l) => !l.hidden && !l.e); return x ? first(x) : null; }
// The nearest place that shows: the end of what stands before it in the chapter, or the beginning of what follows.
function seen(st, pos, own) {
  const all = lines(st, pos, pos, own); if (!all.at(-1).hidden) return pos;
  const before = all.findLast((x) => !x.hidden), s = section(st, indexAt(st, pos)); return before && !before.e ? last(before) : s ? beginning(st, s) ?? s.head : pos;
}
// A line to write in before anything else in a chapter: its first one, or one made for it above the footnotes it consists of.
// -> { at, gap } where the words go, and what goes in after them.
export function opened(st, s) { const at = beginning(st, s); return { at: at ?? s.body, gap: at == null ? '\n\n' : '' }; }
// Going somewhere, and moving chapters about. What you type is let be: a line you have just broken off is empty until the next letter.
export const standing = EditorState.transactionFilter.of((tr) => {
  if (!tr.selection && !tr.docChanged || (tr.docChanged && !tr.annotation(structural))) return tr;
  const { empty, head } = tr.newSelection.main; if (!empty) return tr;
  const at = tr.docChanged ? seen(tr.state, head, tr.selection ? -1 : head) : seen(tr.startState, head); return at === head ? tr : [tr, { selection: { anchor: at }, sequential: true }];
});

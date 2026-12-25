// Alt with an arrow moves the paragraph you are in, or all of those you have chosen: over the one beside it, and at the
// edge of a chapter on into the next. What stands between two paragraphs stays where it is, and footnotes go along.
import { indexAt, onset, places, section } from './text.js';
import { leaving } from './carry.js';

// The paragraphs of a chapter, a quotation or lines after a single break being one. note: the words of footnotes, which are passed over.
function blocks(st, s) {
  const out = []; if (s.kind !== 'chapter' || s.end === s.body) return out; let open = null;
  for (let l = st.doc.lineAt(onset(st, s)); ; l = st.doc.line(l.number + 1)) { const note = /^\[\^[^\]\s]+\]:/.test(l.text) || (!!out.at(-1)?.note && /^(\t| {2,})\S/.test(l.text)); if (!l.text.trim()) open = null; else if (open && open.note === note) open.to = l.to; else out.push(open = { from: l.from, to: l.to, note }); if (l.to >= s.end || l.number === st.doc.lines) return out; }
}
export const shift = (d) => ({ state: st, dispatch }) => {
  const r = st.selection.main, i = indexAt(st, r.from), s = section(st, i); if (!s || s.kind !== 'chapter' || r.from < s.body || (r.to > s.end && r.to > (section(st, i + 1)?.head ?? -1))) return false;   // chosen from the last line down, it reaches into the name below, and none of that goes along
  const all = blocks(st, s), mine = all.filter((b) => !b.note && (r.empty ? b.to >= r.from && b.from <= r.to : b.to > r.from && b.from < r.to));   // one the choice only touches is not chosen
  if (!mine.length) return true;
  const { from } = mine[0], { to } = mine.at(-1), text = st.sliceDoc(from, to), rest = all.filter((b) => !b.note), beside = d < 0 ? rest.findLast((b) => b.to < from) : rest.find((b) => b.from > to), within = (p) => Math.min(Math.max(from, p) - from, long); let long = to - from;
  const go = (changes, at, start) => { const set = st.changes(changes), a = set.mapPos(at, -1) + start; dispatch(st.update({ changes: set, selection: { anchor: a + within(r.anchor), head: a + within(r.head) }, userEvent: 'move.paragraph', scrollIntoView: true })); return true; };
  if (beside) {
    const other = st.sliceDoc(beside.from, beside.to), [a, b] = d < 0 ? [beside, { from, to }] : [{ from, to }, beside], put = d < 0 ? [text, other] : [other, text];
    return go([{ from: a.from, to: a.to, insert: st.toText(put[0]) }, { from: b.from, to: b.to, insert: st.toText(put[1]) }], a.from, d < 0 ? 0 : other.length + b.from - a.to);
  }
  let k = i + d; const l = st.field(places); while (l[k] && l[k].kind !== 'chapter') k += d; if (!l[k]) return true;
  const t = section(st, k), its = blocks(st, t), last = its.findLast((b) => !b.note), words = leaving(text, st.update({ selection: { anchor: from, head: to } }).state), before = all.findLast((b) => b.to < from), after = all.find((b) => b.from > to);
  long = Math.min(long, words.length); const cut = before && (d > 0 || !after) ? { from: before.to, to } : { from, to: after ? after.from : to }, at = d < 0 && last ? last.to : its.find((b) => !b.note)?.from ?? onset(st, t), gap = its.length ? '\n\n' : '';
  return go([cut, { from: at, insert: st.toText(d < 0 && last ? gap + words : words + gap) }], at, d < 0 && last ? gap.length : 0);
};

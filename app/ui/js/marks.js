/* The marks and notes of a book as they were on two days, set against each other one by one (places/days.js).
   Nothing here touches the screen, so it can be tested by itself. */

/** The marks in the text of a book's file, one on each line. A line that is none is passed over. */
export function marksIn(text) {
  return (text || '').replace(/^\uFEFF/, '').split(/\r?\n/).flatMap(line => {
    try { const m = JSON.parse(line); return m && typeof m === 'object' && typeof m.id === 'string' && (m.quote || m.note) ? [m] : []; } catch { return []; }
  });
}
const chapterOf = m => m.textId || String(m.target || '').split(':')[0];
const said = m => m && { quote: String(m.quote || ''), note: String(m.note || '') };
/** Whether two are one mark: its id may change in a sync, what it was given when it was made never does. */
const isOne = (a, b) => (a.uids?.length && b.uids?.length ? a.uids.some(u => b.uids.includes(u)) : a.id === b.id);

/** [{ chapter, same } | { chapter, mine, theirs }], in the order of the book. mine is how a mark is now, theirs how it was,
    each { quote, note }, or null when it was not there. chapters: their ids, in order. */
export function marksApart(now, then, chapters = []) {
  const left = marksIn(then), all = marksIn(now).map(mine => {
    const i = left.findIndex(x => isOne(x, mine));
    return { at: mine, mine, theirs: i < 0 ? null : left.splice(i, 1)[0] };
  }).concat(left.map(theirs => ({ at: theirs, mine: null, theirs })));
  const nth = new Map(chapters.map((id, i) => [id, i])), place = ({ at }) => [nth.get(chapterOf(at)) ?? chapters.length, Number(String(at.target || '').split(':')[1]) || 0, at.start || 0];
  const sorted = all.map((x, i) => [x, place(x), i]).sort(([, a, i], [, b, j]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || i - j).map(([x]) => x);
  return sorted.map(({ at, mine, theirs }) => {
    const [a, b] = [said(mine), said(theirs)], chapter = chapterOf(at);
    const target = at.target || at.block || null;
    return a && b && a.quote === b.quote && a.note === b.note ? { chapter, target, same: a } : { chapter, target, mine: a, theirs: b };
  });
}

/* How far you have read in a book, and whether you are reading it. */
const BEGUN = .005, DONE = .97, MOVED = .01; // of the whole book: a look at its title is not reading it, and after the last words come notes and a licence

/** Whether you have read on since you said it, or turned back: then it is over, also when you come by there again. */
export const movedOn = (place, said) => Math.abs((place ?? 0) - (said.at ?? 0)) >= MOVED;
/** Which chapter a book ends with: the last one before a transcriber's note, a list of other editions and the like, which the importer calls t-…-end-…; what is
    long is no such thing, whatever it is called. chapters: { id, chars } in order. */
export function endsWith(chapters) {
  const all = chapters.reduce((n, c) => n + (c.chars || 1), 0); let i = chapters.length - 1, after = 0;
  while (i > 0 && /-end-\d+$/.test(chapters[i].id) && (after += chapters[i].chars || 1) <= (1 - DONE) * all) i--;
  return i;
}
/** Whether you stand on its last page (place, as the Reader keeps it: { book, end }), or have said that you have read it and not read on since. DONE is
    not enough: in a long book that leaves many pages. */
export const finished = ({ status }, place, said = null) => /^read$/i.test(status || '') && (!!place?.end || place?.book >= .9999 || (said?.status === 'read' && !said.over && !movedOn(place?.book, said)));
/** { status, progress } of a book. It is given what the archive says, how far in it you are, and what you said last, with where you were.
    What you say is written into the book too. If that says something else now, something else wrote it later, and that counts. */
export function howFar({ status = 'unread', progress = 0 }, place, said = null) {
  // A finish observed here lives with the reading place. Only a status
  // set in Details is also written into the book itself.
  if (said && !said.fromLastLine && said.status !== status.toLowerCase()) said = null;
  const at = place ?? 0, reads = { status: 'reading', progress: place ?? progress }, read = { status: 'read', progress: 1 }, not = { status: 'unread', progress: 0 };
  if (said && !said.over && !movedOn(place, said)) return { read, unread: not }[said.status] || reads;
  if (!said && !/^(unread|reading)$/i.test(status)) return { status, progress: /^read$/i.test(status) ? 1 : place ?? progress }; // from before this was kept, or it came with the book
  if (at >= DONE) return read;
  if (at >= BEGUN || (said ? said.status === 'read' : /^reading$/i.test(status))) return reads;
  return said ? not : { status, progress };
}

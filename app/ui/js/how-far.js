/* How far you have read in a book, and whether you are reading it. */
const BEGUN = .005, DONE = .97, MOVED = .01; // of the whole book: a look at its title is not reading it, and after the last words come notes and a licence

/** { status, progress } of a book. It is given what the archive says, how far in it you are, and what you said last, with where you were. */
export function howFar({ status = 'unread', progress = 0 }, place, said = null) {
  const at = place ?? 0, reads = { status: 'reading', progress: place ?? progress }, read = { status: 'read', progress: 1 }, not = { status: 'unread', progress: 0 };
  if (said && Math.abs(at - (said.at ?? 0)) < MOVED) return { read, unread: not }[said.status] || reads;
  if (!said && !/^(unread|reading)$/i.test(status)) return { status, progress: status === 'read' ? 1 : place ?? progress }; // from before this was kept, or it came with the book
  if (at >= DONE) return read;
  if (at >= BEGUN || (said ? said.status === 'read' : /^reading$/i.test(status))) return reads;
  return said ? not : { status, progress };
}

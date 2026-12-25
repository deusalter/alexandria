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

const WEEKS = 60 * 864e5; // how long ago you may have been in a book that you are still reading
/** The book you go on with: the one you were in last. When you have read that to its end it gives way to the one you are still
    reading and were in last before it. one is the book itself, if it is still there; books are the others; been(book) says when
    you were in it, in milliseconds, or 0, and status(book) how far you are. */
export function goesOn(one, books, { now, been, status }) {
  const lately = books.filter(been).sort((a, b) => been(b) - been(a)), held = one || lately[0];
  return (held && status(held) === 'read' && lately.find(w => status(w) === 'reading' && now - been(w) < WEEKS)) || held;
}

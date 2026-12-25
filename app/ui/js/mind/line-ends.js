/* The line ends of a file. The page works on lines that end alike, as every field in a browser does; what each line ended
   in is kept beside them and put back to the letter. */

/** Every line ends in \n or \r\n, and every letter is where it was. */
export const inPlace = t => (t.includes('\r') ? t.replace(/\r(?!\n)/g, '\n') : t);

export const plain = t => (t.includes('\r') ? t.replace(/\r\n?/g, '\n') : t);

/** How the lines end: one kind for all of them, or a list with the end of each. */
export function endsOf(t) {
  if (!t.includes('\r')) return '\n';
  const all = t.match(/\r\n?|\n/g);
  return all.every(e => e === all[0]) ? all[0] : all;
}

const count = (t, to = t.length) => {
  let n = 0;
  for (let i = t.indexOf('\n'); i >= 0 && i < to; i = t.indexOf('\n', i + 1)) n++;
  return n;
};
/** The ends when the lines `was` have become `now`. A line that is new ends as the one above it. */
export function carry(ends, was, now) {
  if (typeof ends === 'string' || was === now) return ends;
  const most = Math.min(was.length, now.length);
  let a = 0,
    z = 0;
  while (a < most && was[a] === now[a]) a++;
  while (z < most - a && was.at(-1 - z) === now.at(-1 - z)) z++;
  const above = count(was, a),
    under = count(was.slice(was.length - z)),
    more = count(now) - above - under;
  if (more === ends.length - above - under) return ends; // as many lines as before: the same list, not another
  const mid = ends.slice(above, ends.length - under).slice(0, more),
    like = mid.at(-1) || ends[above - 1] || ends[0] || '\n';
  return [...ends.slice(0, above), ...mid, ...Array(more - mid.length).fill(like), ...ends.slice(ends.length - under)];
}

/** The text as it goes into the file. */
export function withEnds(src, ends) {
  if (ends === '\n') return src;
  if (typeof ends === 'string') return src.replaceAll('\n', ends);
  let k = 0;
  // \r and then \n would be read as one end: an empty line between them stays a line.
  return src.replace(/\n/g, (_, at) => (ends[k++] === '\r' && src[at + 1] === '\n' && ends[k] === '\n' ? '\r\n' : ends[k - 1]));
}

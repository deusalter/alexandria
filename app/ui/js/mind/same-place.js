/* Where a place in a text is after the text was written elsewhere. Line by line: a line that is still there is the same
   line, however many were added, taken out or changed around it. */

const MANY = 4e6; // pairs of lines that are compared at most

/** The same number of letters from the start, and then from the end, of both. */
function ends(a, b) {
  const least = Math.min(a.length, b.length);
  let head = 0, tail = 0;
  while (head < least && a[head] === b[head]) head++;
  while (tail < least - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  return { head, tail };
}
/** Which line of `now` each line of `was` is, or -1. */
function pairs(was, now) {
  const to = new Int32Array(was.length).fill(-1), { head, tail } = ends(was, now);
  for (let i = 0; i < head; i++) to[i] = i;
  for (let i = 1; i <= tail; i++) to[was.length - i] = now.length - i;
  const n = was.length - head - tail, m = now.length - head - tail;
  if (!n || !m) return to;
  if (n * m > MANY) { // too much is different: only lines that are there once in both are known again
    const once = list => { const at = new Map(); list.forEach((l, i) => at.set(l, at.has(l) ? -1 : i)); return at; }, a = once(was), b = once(now);
    for (let i = head; i < head + n; i++) if (was[i].trim() && a.get(was[i]) === i && b.get(was[i]) >= 0) to[i] = b.get(was[i]);
    return to;
  }
  // The most that can stay in its order; a line with words counts for more than an empty one.
  const best = new Uint32Array((n + 1) * (m + 1)), w = m + 1;
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    const l = was[head + i];
    best[i * w + j] = Math.max(best[(i + 1) * w + j], best[i * w + j + 1], l === now[head + j] ? best[(i + 1) * w + j + 1] + (l.trim() ? 4 : 1) : 0);
  }
  for (let i = 0, j = 0; i < n && j < m;) {
    const l = was[head + i];
    if (l === now[head + j] && best[i * w + j] === best[(i + 1) * w + j + 1] + (l.trim() ? 4 : 1)) to[head + i++] = head + j++;
    else if (best[(i + 1) * w + j] >= best[i * w + j + 1]) i++;
    else j++;
  }
  return to;
}
/** Gives a function: a place in `was` → the same place in `now`, or null when its line is gone. */
export function samePlace(was, now) {
  const a = was.split('\n'), b = now.split('\n'), to = pairs(a, b);
  const starts = list => { let at = 0; return list.map(l => { const s = at; at += l.length + 1; return s; }); }, from = starts(a), into = starts(b);
  return at => {
    let i = from.findLastIndex(s => s <= at);
    if (i < 0) i = 0;
    const col = at - from[i];
    if (to[i] >= 0) return into[to[i]] + col;
    // The line itself was changed: it is the one most like it between the lines around it that stayed.
    let lo = i, hi = i;
    while (lo >= 0 && to[lo] < 0) lo--;
    while (hi < a.length && to[hi] < 0) hi++;
    let like = null;
    for (let j = lo < 0 ? 0 : to[lo] + 1; j < (hi < a.length ? to[hi] : b.length); j++) {
      const { head, tail } = ends(a[i], b[j]), much = (head + tail) / Math.max(a[i].length, b[j].length, 1);
      if (much >= .5 && (!like || much > like.much)) like = { j, head, tail, much };
    }
    if (!like) return null;
    const { j, head, tail } = like, end = a[i].length - tail;
    return into[j] + (col <= head ? col : col >= end ? col + b[j].length - a[i].length : Math.min(col, b[j].length - tail));
  };
}

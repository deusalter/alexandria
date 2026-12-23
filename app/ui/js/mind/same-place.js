/* Where a place in a text is after the text was written elsewhere. A line that is still there is the same line; where lines
   were changed it goes by the words. A place is known by the word it is in or beside: when that word is gone, or could be
   another like it, the place is not known, and nobody guesses. */

const MANY = 4e6; // pairs that are compared at most

/** What of `a` is what in `b`, in order: for each its index there, or -1. As much as can stay does, and rather what stands together. */
function align(a, b, weight) {
  const to = new Int32Array(a.length).fill(-1);
  let head = 0, tail = 0;
  const least = Math.min(a.length, b.length);
  while (head < least && a[head] === b[head]) head++;
  while (tail < least - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  for (let i = 1; i <= tail; i++) to[a.length - i] = b.length - i;
  const n = a.length - head - tail, m = b.length - head - tail, w = m + 1;
  if (n * m > MANY) { for (let i = 0; i < head; i++) to[i] = i; return to; }
  const best = new Uint32Array((n + 1) * w), pair = new Uint32Array((n + 1) * w); // from here on; and with these two as a pair
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    const at = i * w + j, next = at + w + 1;
    if (a[head + i] === b[head + j]) pair[at] = weight(a[head + i]) + Math.max(best[next], pair[next] ? pair[next] + 2 : 0);
    best[at] = Math.max(best[at + w], best[at + 1], pair[at]);
  }
  for (let i = 0; i < head; i++) to[i] = i;
  for (let i = 0, j = 0, on = false; i < n && j < m;) {
    const at = i * w + j;
    if (pair[at] && (on || pair[at] === best[at])) {
      to[head + i] = head + j;
      const next = at + w + 1;
      on = !!pair[next] && pair[next] + 2 >= best[next];
      i++; j++;
    } else if (best[at + w] >= best[at + 1]) i++;
    else j++;
  }
  return to;
}
const once = (list, x) => list.indexOf(x) === list.lastIndexOf(x) && list.includes(x);
/** The words of a text and its signs, with where each stands and in which line. */
function wordsOf(text) {
  const out = [];
  let line = 0;
  for (const m of text.matchAll(/\n|[\p{L}\p{N}\p{M}_'’]+|[^\s\p{L}\p{N}\p{M}_'’]/gu)) if (m[0] === '\n') line++; else out.push({ s: m[0], at: m.index, end: m.index + m[0].length, line });
  return out;
}
/** The place among lines that were changed, by its word. */
function byWords(was, now, at) {
  const a = wordsOf(was), b = wordsOf(now);
  if (!a.length || !b.length || a.length * b.length > MANY) return null;
  const A = a.map(x => x.s), B = b.map(x => x.s), to = align(A, B, s => (/[\p{L}\p{N}]/u.test(s) ? Math.min(s.length, 12) + 1 : 1)), line = was.slice(0, at).split('\n').length - 1;
  // Known for certain: there once in both, or beside another that stayed beside it.
  const next = (i, d) => to[i + d] >= 0 && to[i + d] === to[i] + d;
  const last = (list, i) => list[i + 1]?.line !== list[i].line;
  /** A sign at the end of its line is there still, when most of the line is. */
  const ends = i => {
    if (!last(a, i) || !last(b, to[i])) return false;
    let all = 0, stay = 0;
    a.forEach((x, k) => { if (x.line === line && k !== i) { all += x.s.length; if (to[k] >= 0 && b[to[k]].line === b[to[i]].line) stay += x.s.length; } });
    return stay * 2 > all;
  };
  const sure = i => i >= 0 && i < a.length && a[i].line === line && to[i] >= 0 && ((once(A, A[i]) && once(B, A[i])) || next(i, 1) || next(i, -1) || ends(i));
  /** Where it is in or at the end of this word, or null. */
  const inWord = i => {
    const x = a[i], c = at - x.at;
    if (sure(i)) return b[to[i]].at + c;
    // The word itself was changed: it is what stands between the same two now, if it is still much like it.
    const y = sure(i - 1) && b[to[i - 1] + 1];
    if (!y || y.line !== b[to[i - 1]].line || !(last(a, i) ? last(b, to[i - 1] + 1) : sure(i + 1) && to[i + 1] === to[i - 1] + 2)) return null;
    let head = 0, tail = 0;
    const least = Math.min(x.s.length, y.s.length);
    while (head < least && x.s[head] === y.s[head]) head++;
    while (tail < least - head && x.s.at(-1 - tail) === y.s.at(-1 - tail)) tail++;
    if ((head + tail) * 2 < Math.max(x.s.length, y.s.length)) return null;
    return y.at + (c <= head ? c : c >= x.s.length - tail ? c + y.s.length - x.s.length : head);
  };
  const touched = a.map((x, i) => i).filter(i => a[i].at <= at && a[i].end >= at); // two, between a word and a sign
  if (touched.length) {
    for (const i of touched) { const got = inWord(i); if (got !== null) return got; }
    return null;
  }
  // Between spaces: as many on from the word before, or back from the one after.
  const before = a.findLastIndex(x => x.end < at), after = a.findIndex(x => x.at > at);
  if (sure(before)) { const l = b[to[before]].end; return l + Math.min(at - a[before].end, /^[^\S\n]*/.exec(now.slice(l))[0].length); }
  if (sure(after)) { const r = b[to[after]].at; return r - Math.min(a[after].at - at, /[^\S\n]*$/.exec(now.slice(0, r))[0].length); }
  return null;
}
/** Gives a function: a place in `was` → the same place in `now`, or null when it is not known. */
export function samePlace(was, now) {
  const a = was.split('\n'), b = now.split('\n'), to = align(a, b, l => (l.trim() ? 8 : 1));
  const starts = list => { let at = 0; return list.map(l => { const s = at; at += l.length + 1; return s; }); }, from = starts(a), into = starts(b);
  const many = list => { const n = new Map(); for (const l of list) n.set(l, (n.get(l) || 0) + 1); return n; }, inA = many(a), inB = many(b);
  return at => {
    const i = Math.max(0, from.findLastIndex(s => s <= at)), col = at - from[i], single = a[i].trim() && inA.get(a[i]) === 1 && inB.get(a[i]) === 1;
    if (to[i] >= 0) {
      const beside = d => (i + d < 0 || i + d >= a.length ? to[i] + d < 0 || to[i] + d >= b.length : to[i + d] === to[i] + d);
      if (single || beside(-1) || beside(1)) return into[to[i]] + col;
    } else if (single) return into[b.indexOf(a[i])] + col; // it was moved
    let lo = i, hi = i;
    while (lo >= 0 && (lo === i || to[lo] < 0)) lo--;
    while (hi < a.length && (hi === i || to[hi] < 0)) hi++;
    const top = lo < 0 ? 0 : to[lo] + 1, end = hi < a.length ? to[hi] : b.length, found = byWords(a.slice(lo + 1, hi).join('\n'), b.slice(top, end).join('\n'), at - from[lo + 1]);
    return found === null ? null : (into[top] ?? 0) + found;
  };
}

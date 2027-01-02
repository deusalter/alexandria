// Words that stood open when they were read and stand by now only in something that is closed: in a note to yourself, with or
// without a word of yours before them, in a footnote, or in a chapter agents may not read. last-look.mjs knows what is closed and
// has to leave a word or two alone, for they stand everywhere. This one compares two moments, so that here one word counts.
import crypto from 'node:crypto';
import { plain as even } from '../bare.mjs';
import { wordsOf } from '../team/since.mjs';
import { closed, NOTES, placesOf, struck } from '../../ui/desk/withheld.js';

const END = '\n', RUN = 6, PIECES = /[.!?…。！？؟।:;：；\n–—]+/;
const words = (t) => wordsOf(even(t.replace(/´/g, "'"))).words, line = (l) => ` ${l.join(' ')} `;
const times = (all, s) => { let n = 0; for (let i = all.indexOf(s); i >= 0; i = all.indexOf(s, i + 1)) n++; return n; };

/** A text with what stays with you struck out and everything else in its place, also where two halves of a mark come together when a note between them is gone. */
export function openIn(raw) {
  const out = struck(raw).split('');
  for (;;) {
    const left = []; out.forEach((c, i) => { if (c !== '\0') left.push(i); });
    const more = placesOf(left.map((i) => out[i]).join(''), NOTES);
    if (!more.length) return out.join('');
    for (const [from, to] of more) for (let i = from; i < to; i++) out[left[i]] = '\0';
  }
}

/** Chapters as they were at one moment, [{ raw, open }], in words: what of them agents might read, and what not. */
export function momentOf(chapters) {
  const open = [], held = [], piece = []; // piece[i]: how long the part of a sentence is that held[i] stands in
  const shut = (text) => { for (const s of text.split(PIECES)) { const its = words(s), p = { n: its.length }; for (const w of its) { held.push(w); piece.push(p); } } held.push(END); piece.push(null); };
  for (const c of chapters) {
    if (!c.open) { shut(c.raw); continue; }
    const its = openIn(c.raw);
    open.push(...words(closed(its)), END);
    for (const m of its.matchAll(/\0+/g)) shut(c.raw.slice(m.index, m.index + m[0].length));
  }
  return { open, held, piece };
}

/** The longest runs of words of one list that stand in another too: [[from, to]]. */
function shared(a, b) {
  const at = new Map(), out = [];
  b.forEach((w, i) => { if (w !== END) at.has(w) ? at.get(w).push(i) : at.set(w, [i]); });
  for (let i = 0, end = 0; i < a.length && end < a.length; i++) {
    let to = Math.max(end, i);
    for (const k of at.get(a[i]) || []) {
      if (to > i && b[k + to - i] !== a[to]) continue; // it ends no later than one that is known
      let n = 1;
      while (i + n < a.length && a[i + n] !== END && a[i + n] === b[k + n]) n++;
      if (i + n > to) to = i + n;
    }
    if (to > Math.max(end, i)) { out.push([i, to]); end = to; }
  }
  return out;
}

/**
 * What was closed between two moments, [{ words, most }]. today: all that stands open now. most: that it makes up the better part of what
 * it stands in now, or is long. “Took the moon out” is a note about your words, and “cut: It is only slow” is your words.
 */
export function closedSince(then, now, today) {
  const open = line(today), there = line(now.held), was = line(then.held), out = new Map();
  for (const [from, to] of shared(now.held, then.open)) {
    const its = now.held.slice(from, to), s = line(its);
    if (open.includes(s) || times(there, s) <= times(was, s)) continue;
    const most = its.length >= RUN || [...Map.groupBy(now.piece.slice(from, to), (p) => p)].some(([p, l]) => l.length > 1 && l.length * 2 > p.n);
    out.set(s, { words: its, most: most || out.get(s)?.most === true });
  }
  return [...out.values()];
}

/** The signs of what was closed since and stands in a text. any: a single word of it counts, as in the pages themselves. */
export function standing(since, text, today, any = false) {
  if (!since.length || !text) return [];
  const its = words(text), open = line(today);
  return since.filter((x) => (any || x.most) && shared(x.words, its).some(([from, to]) => (any || to - from === x.words.length || to - from >= RUN) && !open.includes(line(x.words.slice(from, to)))))
    .map((x) => crypto.createHash('sha256').update(x.words.join(' ')).digest('hex').slice(0, 12));
}

// Words found again in a book that is printed otherwise now. Straight and curly quotation marks, two hyphens and a dash, three
// dots and one sign for them, capitals, accents, and spaces of any kind are the same words. Which of several places is meant
// is told by the words around it, as they stood before.
const AROUND = 10; // words looked at on each side
const MOST = 400; // places looked at: words that stand more often than this say nothing
const END = '\u0001'; // between two paragraphs

const ones = new Map();
/** One sign as it is compared: nothing, one letter, or several. */
function plainSign(c) {
  let p = ones.get(c); if (p !== undefined) return p;
  p = /^[\u00ad\u200b-\u200f\u2060\ufeff_]/.test(c) ? '' : /^\s/.test(c) ? ' '
    : c.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase().replace(/[\u2018-\u201f\u00ab\u00bb\u2039\u203a"`\u00b4\u02bc]/g, "'").replace(/[\u2010-\u2015\u2212]/g, '-');
  if (ones.size < 20000) ones.set(c, p); return p;
}
/** text: as it is compared. from, to: for each of its letters, where the sign it comes from begins and ends in `raw`. */
export function fold(raw) {
  const s = String(raw || ''), from = [], to = []; let text = '', at = 0;
  for (const c of s.match(/\P{M}\p{M}*|\p{M}+/gu) || []) {
    const p = plainSign(c), last = text.at(-1);
    for (const x of p) {
      const again = (x === ' ' && (!text || last === ' ' || last === '-')) || (x === '-' && last === '-') || (x === "'" && last === "'");
      if (again) { if (x !== ' ') to[to.length - 1] = at + c.length; continue; }
      if (x === '-' && last === ' ') { text = text.slice(0, -1); from.pop(); to.pop(); }
      for (let k = 0; k < x.length; k++) { from.push(at); to.push(at + c.length); } text += x;
    }
    at += c.length;
  }
  return { text, from, to };
}
/** The same, without spaces at its ends: what a paragraph or a quotation is known by. */
export const plainOf = (raw) => fold(raw).text.trim();

const wordsIn = (s) => s.match(/[\p{L}\p{N}]+/gu) || [], isWord = (c) => !!c && /[\p{L}\p{N}]/u.test(c);
const isNote = (id) => /:fn\d+$/.test(id);
/** How many of these words stand in those too, in the same order. */
function inOrder(a, b) {
  let row = new Array(b.length + 1).fill(0);
  for (const x of a) { const next = [0]; b.forEach((y, i) => next.push(x === y ? row[i] + 1 : Math.max(row[i + 1], next[i]))); row = next; }
  return row.at(-1);
}

/** parts: [{ id, textId, words }] in the order they are read, and then the printed notes. */
export function wordsOfBook(parts) {
  const at = new Map(), starts = []; let all = '';
  for (const p of parts) { const f = fold(p.words), x = { ...p, f, i: all.length }; at.set(p.id, x); starts.push(x); all += f.text + END; }
  const read = starts.find((x) => isNote(x.id))?.i ?? all.length; // where the printed notes begin, behind what is read
  const partAt = (i) => { let lo = 0, hi = starts.length; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (starts[m].i <= i) lo = m; else hi = m; } return starts[lo]; };
  /** The words before i and after j: of the paragraphs beside this one too, but of a printed note only its own. */
  const near = (i, j) => { const x = partAt(i), [lo, hi] = isNote(x.id) ? [x.i, x.i + x.f.text.length] : [0, read]; return [wordsIn(all.slice(Math.max(lo, i - 160), i)).slice(-AROUND), wordsIn(all.slice(j, Math.min(hi, j + 160))).slice(0, AROUND)]; };
  const real = (x, i, n) => ({ textId: x.textId, target: x.id, start: x.f.from[i], end: x.f.to[i + n - 1], quote: x.words.slice(x.f.from[i], x.f.to[i + n - 1]) });

  return {
    has: (id) => at.has(id), wordsAt: (id) => at.get(id)?.words,
    /** Whether these words stand in one place only. */
    once(quote) { const q = plainOf(quote), i = q ? all.indexOf(q) : -1; return i >= 0 && all.indexOf(q, i + 1) < 0; },
    /** The words on both sides of a passage, to know it by later. */
    around(id, start, end) {
      const x = at.get(id); if (!x) return null; let i = x.f.to.findIndex((t) => t > start), j = x.f.from.findIndex((f) => f >= end);
      if (i < 0) i = x.f.text.length; if (j < 0) j = x.f.text.length; return near(x.i + i, x.i + j);
    },
    /** Words that begin in one paragraph and end in another, if they do so in one place only. */
    apart(quote) {
      const q = plainOf(quote), text = all.replaceAll(END, ' '), i = text.indexOf(q); if (!q || i < 0 || text.indexOf(q, i + 1) >= 0) return null;
      const x = partAt(i), z = partAt(i + q.length - 1); return { ...real(x, i - x.i, x.f.text.length - (i - x.i)), quote, apart: true, to: z.id, until: real(z, 0, i + q.length - z.i).end };
    },
    /**
     * Where these words stand. here: the paragraph that they stood in. beside: around() of where they stood, if that is known.
     * alone: they stood nowhere else, so that they are known by themselves.
     * A place, or { why: 'gone' } or { why: 'twice' }.
     */
    find(quote, here, beside, alone = false) {
      const q = plainOf(quote); if (!q) return { why: 'gone' };
      const long = q.length >= 24 && wordsIn(q).length >= 5, [open, shut] = [isWord(q[0]), isWord(q.at(-1))], known = beside ? beside[0].length + beside[1].length : 0;
      const some = (lo, hi) => {
        const out = []; for (let i = all.indexOf(q, lo); i >= 0 && i + q.length <= hi && out.length <= MOST; i = all.indexOf(q, i + 1)) out.push(i);
        // Whole words before parts of others: “art” is not in “heart”.
        const whole = out.filter((i) => !(open && isWord(all[i - 1])) && !(shut && isWord(all[i + q.length]))); return whole.length ? whole : out;
      };
      const cutIn = (i) => (open && isWord(all[i - 1])) || (shut && isWord(all[i + q.length])), home = at.get(here);
      // Its paragraph still says what stood around it, and not the words: they were mended there, and the same ones elsewhere are others.
      const mended = !!home && known > 0 && inOrder([...beside[0], ...beside[1]], wordsIn(home.f.text)) >= known * 0.45;
      const best = (list) => {
        if (!known) { const alike = list.filter((i) => isNote(partAt(i).id) === isNote(here)); if (alike.length) list = alike; } // in the text, or for words of a printed note among those
        if (!list.length) return { why: 'gone' }; if (list.length > MOST) return { why: 'twice' };
        const say = (i, n) => { const x = partAt(i); return { ...real(x, i - x.i, q.length), most: n }; };
        if (!known) return list.length > 1 ? { why: 'twice' } : say(list[0], 0);
        const rated = list.map((i) => { const n = near(i, i + q.length); return [inOrder(beside[0], n[0]) + inOrder(beside[1], n[1]), i]; }).sort((a, b) => b[0] - a[0]), [[most, i], next] = rated;
        const sure = most >= known * 0.45 || (list.length === 1 && (long || (alone && !mended && !cutIn(list[0]))));
        if (!sure) return { why: list.length > 1 ? 'twice' : 'gone' };
        return next && next[0] >= most ? { why: 'twice' } : say(i, most);
      };
      const x = at.get(here), own = x ? best(some(x.i, x.i + x.f.text.length)) : null, lead = quote.length - quote.trimStart().length;
      const bare = ({ most, ...p }) => { if (p.why) return p; const start = p.start - lead; return start >= 0 && at.get(p.target).words.startsWith(quote, start) ? { ...p, start, end: start + quote.length, quote } : p; }; // as it was written, where it stands so
      if (own && !own.why && own.most >= known * 0.75) return bare(own);
      const any = best(some(0, all.length)); return bare(own && !own.why && (any.why || any.most <= own.most + 2) ? own : any); // “Yes.” may go by the number of another “Yes.”
    },
  };
}

/** The words that a and b have in common, in order, each as early in b as it can be: pairs of places. */
function together(a, b) {
  const row = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1)); for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) row[i][j] = a[i] === b[j] ? row[i + 1][j + 1] + 1 : Math.max(row[i + 1][j], row[i][j + 1]);
  const met = []; for (let i = 0, j = 0; i < a.length && j < b.length;) if (a[i] === b[j]) met.push([i++, j++]); else if (row[i][j + 1] === row[i][j]) j++; else i++;
  return met;
}
/** Of a paragraph that was mended, the stretch that says these words now, if most of them are left. */
function mendedIn(words, quote) {
  const list = (s, most) => [...s.matchAll(/[\p{L}\p{N}]+/gu)].slice(0, most).map((m) => ({ w: plainOf(m[0]), from: m.index, to: m.index + m[0].length })), a = list(quote, 400), b = list(words, 4000), of = (l) => l.map((x) => x.w); if (a.length < 3) return null;
  const [i1, j1] = together(of(a), of(b)).at(-1) || []; if (i1 == null) return null; // it ends as early, and begins as late, as it can
  const upTo = b.slice(0, j1 + 1), back = together(of(a.slice(0, i1 + 1)).reverse(), of(upTo).reverse()), i0 = i1 - back.at(-1)[0], j0 = j1 - back.at(-1)[1];
  const first = j0 - i0, last = j1 + a.length - 1 - i1; if (back.length < a.length * 0.6 || first < 0 || last >= b.length || last - first + 1 > a.length * 1.6 + 2) return null; // a word that was mended at an end is counted in
  const marks = (s, re) => re.exec(s)[0].length, tail = marks(quote.trimEnd(), /[^\p{L}\p{N}\s]*$/u) && marks(words.slice(b[last].to), /^[^\p{L}\p{N}\s]*/u), lead = marks(quote.trimStart(), /^[^\p{L}\p{N}\s]*/u) && marks(words.slice(0, b[first].from), /[^\p{L}\p{N}\s]*$/u), start = b[first].from - lead, end = b[last].to + tail;
  return { start, end, quote: words.slice(start, end) };
}

/**
 * Where a passage stands that was written down as { block, start, quote }, in a book that may have been read in again since.
 * blocks: a map of what its paragraphs say. moved: where they went. all: gives wordsOfBook() of the whole book.
 * { textId, target, start, end, quote }, with `mended` where the book says it in other words now, and `apart` where it goes on
 * in the next paragraph, up to `until` in `to`; null where it is no more.
 */
export function passageNow({ block, start, quote }, { blocks, moved = {}, all }) {
  const at = blocks.has(block) ? block : moved[block], here = blocks.get(at), of = (p) => ({ textId: here.textId, target: at, ...p });
  if (here && start != null && here.words.startsWith(quote, start)) return of({ start, end: start + quote.length, quote });
  if (here) { // the nearest of them in its paragraph
    let best = -1; for (let i = here.words.indexOf(quote); i >= 0; i = here.words.indexOf(quote, i + 1)) if (best < 0 || Math.abs(i - start) < Math.abs(best - start)) best = i;
    if (best >= 0) return of({ start: best, end: best + quote.length, quote });
  }
  const p = all().find(quote, at); if (!p.why && (p.target === at || wordsIn(plainOf(quote)).length > 2)) return p; // a word or two that stand somewhere else are others
  const cut = p.why && all().apart(quote); if (cut) return cut; const now = here && p.why !== 'twice' && mendedIn(here.words, quote); return now ? of({ ...now, mended: true }) : null;
}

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
  p = /^[\u00ad\u00ac\u200b-\u200f\u2060\ufeff_]/.test(c) ? '' : /^\s/.test(c) ? ' '
    : c.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase().replace(/[\u2018-\u201f\u00ab\u00bb\u2039\u203a"`\u00b4\u02bc]/g, "'").replace(/[\u2010-\u2015\u2212]/g, '-');
  if (ones.size < 20000) ones.set(c, p); return p;
}
/** text: as it is compared. from, to: for each of its letters, where the sign it comes from begins and ends in `raw`. */
export function fold(raw) {
  const s = String(raw || ''), from = [], to = []; let text = '', at = 0, afterBreak = false;
  for (const c of s.match(/\P{M}\p{M}*|\p{M}+/gu) || []) {
    if (c === '\u00ac' || c === '\u00ad') { afterBreak = true; at += c.length; continue; }
    if (afterBreak && /^\s/.test(c)) { at += c.length; continue; }
    afterBreak = false;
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
  const at = new Map(), starts = []; let all = '', bareAll = null;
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
    /** The first of several places that say the same. */
    first(quote) { const q = plainOf(quote), i = all.indexOf(q), x = partAt(i); return real(x, i - x.i, q.length); },
    /**
     * Words that begin in one paragraph and end in another, known by their letters alone: in `here`, or in the first place that has
     * them. table: only its first line and its last are looked for, at the end of this paragraph and in the next: a table that
     * stands between is not written the same way here.
     */
    apart(quote, here, table = false) {
      const letters = (t) => { const at = []; let said = ''; for (let i = 0; i < t.length; i++) if (isWord(t[i])) { said += t[i]; at.push(i); } return { said, at }; };
      bareAll ||= letters(all.slice(0, read)); const q = letters(plainOf(quote)).said, home = at.get(here); if (!q) return null;
      const spot = (words, lo = 0, hi = Infinity) => { for (let i = bareAll.said.indexOf(words); i >= 0; i = bareAll.said.indexOf(words, i + 1)) { const k = bareAll.at[i]; if (k >= hi) return null; if (k >= lo) return [k, bareAll.at[i + words.length - 1]]; } return null; };
      const lines = quote.split(/\n+/).map((l) => letters(plainOf(l)).said).filter(Boolean), end = home && home.i + home.f.text.length;
      let two = table ? null : (home && spot(q, home.i, end)) || spot(q);
      if (table && home && lines.length > 1) { let n = starts.indexOf(home) + 1; while (starts[n]?.table) n++; const next = starts[n - 1]?.table ? starts[n] : null, first = next?.textId === home.textId && spot(lines[0], home.i, end), last = first && spot(lines.at(-1), next.i, next.i + next.f.text.length); if (last) two = [first[0], last[1]]; }
      if (!two) return null; const x = partAt(two[0]), z = partAt(two[1]), signs = /^[^\p{L}\p{N}\s]*/u.exec(quote.trimStart())[0], tail = /[^\p{L}\p{N}\s]*$/u.exec(quote.trimEnd())[0];
      const from = x.f.from[two[0] - x.i], to = z.f.to[two[1] - z.i], start = signs && x.words.slice(0, from).endsWith(signs) ? from - signs.length : from, until = tail && z.words.startsWith(tail, to) ? to + tail.length : to;
      return { textId: x.textId, target: x.id, start, end: x.words.length, quote, apart: true, to: z.id, until };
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

/**
 * Of a paragraph that was mended, the stretch that says these words now: the one that takes the fewest words changed, left out or put
 * in to be them, if most of them are left. near: where they stood, for two that are equally like.
 */
function mendedIn(words, quote, near) {
  const list = (s, most) => [...s.matchAll(/[\p{L}\p{N}]+(?:['\u2019][\p{L}\p{N}]+)*/gu)].slice(0, most).map((m) => ({ w: plainOf(m[0]), from: m.index, to: m.index + m[0].length })), a = list(quote, 400), b = list(words, 4000), n = a.length; if (n < 3 || !b.length) return null;
  // For each word of the paragraph: what the quotation up to its i-th word costs when it ends there, and where it then begins.
  let cost = Array.from({ length: n + 1 }, (_, i) => i), from = new Array(n + 1).fill(0), best = null;
  b.forEach((x, j) => {
    const c = [0], f = [j + 1]; // of two ways as short, the one that keeps the first word and the last
    for (let i = 1; i <= n; i++) {
      const end = i === 1 || i === n, same = cost[i - 1] + (x.w === a[i - 1].w ? 0 : end ? 1.01 : 1), more = cost[i] + 1, less = c[i - 1] + (end ? 1.02 : 1); c[i] = Math.min(same, more, less); f[i] = same === c[i] ? from[i - 1] : more === c[i] ? from[i] : f[i - 1];
    }
    cost = c; from = f; if (f[n] > j) return;
    const now = { cost: c[n], first: f[n], last: j, off: Math.abs(j - f[n] + 1 - n), far: near == null ? 0 : Math.abs(b[f[n]].from - near) };
    if (!best || now.cost < best.cost || (now.cost === best.cost && (now.off < best.off || (now.off === best.off && now.far < best.far)))) best = now;
  });
  if (!best || best.cost > n * 0.4) return null; const { first, last } = best;
  // Its signs at both ends, as many as it had.
  const marks = (s, re) => re.exec(s)[0].length, tail = Math.min(marks(quote.trimEnd(), /[^\p{L}\p{N}\s]*$/u), marks(words.slice(b[last].to), /^[^\p{L}\p{N}\s]*/u)), lead = Math.min(marks(quote.trimStart(), /^[^\p{L}\p{N}\s]*/u), marks(words.slice(0, b[first].from), /[^\p{L}\p{N}\s]*$/u)), start = b[first].from - lead, end = b[last].to + tail;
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
  const p = all().find(quote, at), n = wordsIn(plainOf(quote)).length; if (!p.why && (p.target === at || n > 4)) return p;
  const cut = p.why && n > 2 && all().apart(quote, at); if (cut && cut.to !== cut.target) return cut;
  const over = p.why && n > 2 && all().apart(quote, at, true); if (over) return { ...over, table: true };
  const now = here && mendedIn(here.words, quote, start); if (now) return of({ ...now, mended: true });
  return n > 2 && (p.why === 'twice' ? all().first(quote) : !p.why && p) || null; // a word or two that stand somewhere else are others
}

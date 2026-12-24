// Which words were added to a text and which were taken out, between two moments. A paragraph or a phrase that only
// moved is neither, wherever in the manuscript it went. The archive counts with it, and so does the Studio.
import { WORD, plain } from './count.js';

export const PHRASE = 5;               // so many words in a row that stand in both are the same words, moved
const MOST = 4_000_000;         // comparisons of single words for one sitting; beyond it only moved phrases are looked for
const PAIRS = 10_000;           // paragraphs against paragraphs; a sitting that changed more is looked at phrase by phrase
const OPENING = 16;
const SHORT = 40;
const ROOM = 300_000;            // so many phrases that went are remembered

const wordsOf = (line) => (line.match(WORD) || []).map((w) => w.toLowerCase());
const linesOf = (texts) => texts.flatMap((t) => plain(t).split(/\r\n?|\n/)).filter((l) => l.trim());

// What stands in one of the two only. -> [the words of each paragraph taken out, the words of each one added]
function apart(before, after) {
  const count = new Map();
  for (const l of linesOf(after)) count.set(l, (count.get(l) || 0) + 1);
  const gone = [];
  for (const l of linesOf(before)) { const n = count.get(l); if (n) count.set(l, n - 1); else gone.push(l); }
  const come = [];
  for (const [l, n] of count) for (let i = 0; i < n; i++) come.push(l);
  const words = (list) => list.map((l) => Object.assign(wordsOf(l), { line: l })).filter((w) => w.length);
  return [words(gone), words(come)];
}

// The paragraph each new one was made from: the one it shares most of its words with, if that is half of the shorter.
function pairs(gone, come) {
  if (gone.length * come.length > PAIRS) return [];
  const bags = gone.map((w) => { const m = new Map(); for (const x of w) m.set(x, (m.get(x) || 0) + 1); return m; });
  const found = [];
  come.forEach((w, c) => {
    const mine = new Map(); for (const x of w) mine.set(x, (mine.get(x) || 0) + 1);
    bags.forEach((bag, g) => { let same = 0; for (const [x, n] of mine) same += Math.min(n, bag.get(x) || 0); if (same && same * 2 >= Math.min(w.length, gone[g].length)) found.push({ g, c, same }); });
  });
  found.sort((a, b) => b.same - a.same);
  const usedG = new Set(), usedC = new Set();
  return found.filter(({ g, c }) => !usedG.has(g) && !usedC.has(c) && usedG.add(g) && usedC.add(c));
}

// One paragraph and what became of it: the runs of words that stand in only one of the two.
function runsApart(a, b, room) {
  let from = 0, endA = a.length, endB = b.length;
  while (from < endA && from < endB && a[from] === b[from]) from++;
  while (endA > from && endB > from && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const n = endA - from, m = endB - from;
  if (!n || !m || n * m > room.left) return [n ? [a.slice(from, endA)] : [], m ? [b.slice(from, endB)] : []];
  room.left -= n * m; const wide = m + 1, best = new Uint32Array((n + 1) * wide);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) best[i * wide + j] = a[from + i] === b[from + j] ? best[(i + 1) * wide + j + 1] + 1 : Math.max(best[(i + 1) * wide + j], best[i * wide + j + 1]);
  const outA = [[]], outB = [[]];
  for (let i = 0, j = 0; i < n || j < m;) {
    if (i < n && j < m && a[from + i] === b[from + j]) { i++; j++; if (outA.at(-1).length) outA.push([]); if (outB.at(-1).length) outB.push([]); }
    else if (j >= m || (i < n && best[(i + 1) * wide + j] >= best[i * wide + j + 1])) outA.at(-1).push(a[from + i++]);
    else outB.at(-1).push(b[from + j++]);
  }
  return [outA.filter((r) => r.length), outB.filter((r) => r.length)];
}

// Words that stand in phrases both sides have: moved, not written.
function moved(gone, come) {
  const phrases = (runs) => { const s = new Set(); for (const r of runs) for (let i = 0; i + PHRASE <= r.length; i++) s.add(r.slice(i, i + PHRASE).join(' ')); return s; };
  const covered = (runs, other) => { let n = 0; for (const r of runs) { let to = 0; for (let i = 0; i + PHRASE <= r.length; i++) if (other.has(r.slice(i, i + PHRASE).join(' '))) { n += i + PHRASE - Math.max(to, i); to = i + PHRASE; } } return n; };
  const a = phrases(gone), b = phrases(come);
  return a.size && b.size ? Math.min(covered(gone, b), covered(come, a)) : 0;
}

// The first new words, as they stand in the text: from where the paragraph stops being the old one.
function opening(come, made, gone) {
  let first = null;
  for (let c = 0; c < come.length; c++) {
    const old = gone[made.find((p) => p.c === c)?.g], w = come[c]; let from = 0; if (old) while (from < w.length && w[from] === old[from]) from++;
    if (from === w.length) continue; const at = [...w.line.matchAll(WORD)], said = w.line.slice(at[from].index, at[Math.min(w.length, from + OPENING) - 1].index + at[Math.min(w.length, from + OPENING) - 1][0].length);
    if (w.length - from >= 4) return said; first ??= said;
  }
  return first;
}

export const sum = (runs) => runs.reduce((n, r) => n + r.length, 0);

/** before, after: the texts of the same chapters at two moments, in any order. -> { added, out } in words, began: the first of the new ones, and size: how many words had to be looked at,
    gone, come: the runs of words themselves, moved ones among them; a run that is a whole paragraph has its `line`. */
export function tally(before, after) {
  const [gone, come] = apart(before, after), goneRuns = [], comeRuns = [], made = pairs(gone, come), room = { left: MOST };
  const usedG = new Set(made.map((p) => p.g)), usedC = new Set(made.map((p) => p.c));
  const parts = made.map(({ g, c }) => runsApart(gone[g], come[c], room)), alone = (list, used) => list.filter((_, i) => !used.has(i));
  // A line joined to a longer one, or parted from it: what is left of the longer one is where it went.
  const joined = (runs, side) => runs.filter((w) => {
    if (w.length > SHORT || parts.length > PAIRS / 10) return true; const p = parts.find((x) => { const have = x[side].flat(); return w.every((y) => { const i = have.indexOf(y); return i >= 0 && have.splice(i, 1); }); }); if (!p) return true;
    const [x, y] = runsApart(w, p[side].flat(), room); if (x.length) return true; p[side] = y; return false;
  });
  goneRuns.push(...joined(alone(gone, usedG), 1)); comeRuns.push(...joined(alone(come, usedC), 0)); for (const [x, y] of parts) { goneRuns.push(...x); comeRuns.push(...y); }
  const same = moved(goneRuns, comeRuns);
  const added = sum(comeRuns) - same;
  return { added, out: sum(goneRuns) - same, size: sum(gone) + sum(come), began: added ? opening(come, made, gone) : null, gone: goneRuns, come: comeRuns };
}

/** Words that went, kept to know them again when they come back. */
export function makePool() {
  const lines = new Map(), phrases = new Set(), key = (r) => r.join(' ');
  return {
    add(runs) { if (phrases.size > ROOM) { phrases.clear(); lines.clear(); } for (const r of runs) { if (r.length < PHRASE) lines.set(key(r), (lines.get(key(r)) || 0) + 1); for (let i = 0; i + PHRASE <= r.length; i++) phrases.add(key(r.slice(i, i + PHRASE))); } },
    /** Which of these runs were here, and which are new. Those that were are here no longer. */
    take(runs) {
      const back = [], rest = [], used = [];
      for (const r of runs) {
        if (r.length < PHRASE) { const n = lines.get(key(r)); if (n) lines.set(key(r), n - 1); (n ? back : rest).push(r); continue; }
        const mine = new Uint8Array(r.length); let n = 0; for (let i = 0; i + PHRASE <= r.length; i++) { const p = key(r.slice(i, i + PHRASE)); if (phrases.has(p)) { used.push(p); mine.fill(1, i, i + PHRASE); } }
        for (const x of mine) n += x; if (!n || n === r.length) { (n ? back : rest).push(r); continue; }
        for (let i = 0, j; i < r.length; i = j) { for (j = i + 1; j < r.length && mine[j] === mine[i];) j++; (mine[i] ? back : rest).push(r.slice(i, j)); }
      }
      for (const p of used) phrases.delete(p); return { back, rest };
    },
  };
}

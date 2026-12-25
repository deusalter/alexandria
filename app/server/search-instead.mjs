// What to look for when the words as you typed them find nothing, or next to nothing: words the index does have that are
// a letter from yours (two, in a word of eight letters or more), a letter missing, added, changed or two swapped.
// Only words from the books and your own writing are offered, so nothing is looked for that is not in them.

const LONG = 8, SHORTEST = 3, LONGEST = 40, RARE = 2, OFTENER = 10, EACH = 5, WORDS = 4, TRIES = 30, KEPT = 30_000, PAGE = 10_000;
const LETTERS = /^[\p{L}\p{M}]+$/u, UNSPACED = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\u0e00-\u0e7f]/u;

/** The index's own words, in order, and in how many places each stands. Read again when the archive has changed, though
 *  not sooner than half a minute after: while much is being written into it, a list a moment old offers as well. */
export function vocabulary(idx) {
  const was = idx._words;
  if (was && was.db === idx.db && (was.revision === idx.getRevision() || Date.now() - was.read < KEPT)) return Promise.resolve(was);
  return (idx._reading ||= readWords(idx).finally(() => { idx._reading = null; }));
}

/** A page of words at a time, a few thousandths of a second each, so that whoever else is asking is heard between them. */
async function readWords(idx) {
  const db = idx.db, revision = idx.getRevision(), words = [], places = [];
  db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS temp.search_words USING fts5vocab(main, search_fts, 'row')");
  // One long string is read in a third of the time that a row for every word takes.
  const page = db.prepare(`SELECT group_concat(term || ' ' || doc, char(10)) AS words, max(term) AS last, COUNT(*) AS n
    FROM (SELECT term, doc FROM temp.search_words WHERE term > ? LIMIT ${PAGE})`);
  for (let after = ''; ;) {
    const got = page.get(after);
    for (const line of got.words ? got.words.split('\n') : []) { const space = line.lastIndexOf(' '); words.push(line.slice(0, space)); places.push(Number(line.slice(space + 1))); }
    if (got.n < PAGE) break;
    after = got.last;
    await new Promise((go) => setImmediate(go));
  }
  return (idx._words = { db, revision, read: Date.now(), words, places });
}

let rows = [new Int16Array(LONGEST + 4), new Int16Array(LONGEST + 4), new Int16Array(LONGEST + 4)];
/** How many letters apart two words are, or max + 1. begun: b may go on past what was typed, as a word you are still typing does. */
export function apart(a, b, max, begun = false) {
  const m = a.length, n = begun ? Math.min(b.length, m + max) : b.length;
  if (m - b.length > max || (!begun && b.length - m > max) || n > LONGEST + 2) return max + 1;
  let [before, last, row] = rows;
  for (let j = 0; j <= n; j++) last[j] = j;
  for (let i = 1; i <= m; i++) {
    const x = a.charCodeAt(i - 1);
    let least = (row[0] = i);
    for (let j = 1; j <= n; j++) {
      const y = b.charCodeAt(j - 1);
      let d = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (x === y ? 0 : 1));
      if (i > 1 && j > 1 && x === b.charCodeAt(j - 2) && y === a.charCodeAt(i - 2)) d = Math.min(d, before[j - 2] + 1);
      row[j] = d;
      if (d < least) least = d;
    }
    if (least > max) return max + 1;
    [before, last, row] = [last, row, before];
  }
  if (!begun) return Math.min(last[n], max + 1);
  let best = max + 1;
  for (let j = Math.max(0, m - max); j <= n; j++) if (last[j] < best) best = last[j];
  return best;
}

/** The words that may have been meant by one of yours, nearest first and then the commonest. Empty where yours will do. */
function meant(list, word, growing, count, nothing) {
  const { words, places } = list, have = count(`"${word}" `), begins = growing && !have && count(word) > 0;
  // A word that is there is left alone, unless hardly anything has it (the search, we know, came to hardly anything).
  // So is the beginning of one, while you are still typing it, unless the words together find nothing at all.
  if (have > RARE || (begins && !nothing)) return [];
  const max = [...word].length >= LONG ? 2 : 1, some = [], letters = [...word].sort().join('');
  for (let i = 0; i < words.length; i++) {
    if (have && places[i] < have * OFTENER) continue;
    const d = apart(word, words[i], max, growing && !begins);
    if (d > max || words[i] === word || !LETTERS.test(words[i])) continue;
    some.push({ word: words[i], d, places: places[i], other: missed(word, words[i]) || [...words[i]].sort().join('') === letters ? 0 : 1 });
  }
  // A letter left out, or two swapped, is likelier than a wrong one: "lmp" is "lamp" before it is "lip", however common.
  const near = some.sort((a, b) => a.d - b.d || a.other - b.other || b.places - a.places).slice(0, EACH);
  // A beginning, and yet nothing together: tried as it is first, then as a whole word put right ("Moby Dik").
  return begins && near.length ? [{ word, d: 0, other: 0, places: 0 }, ...near] : near;
}
/** Whether all your letters are in the word, in your order: you only left some out. */
function missed(yours, word) {
  let i = 0;
  for (let j = 0; j < word.length && i < yours.length; j++) if (word[j] === yours[i]) i++;
  return i === yours.length;
}

/**
 * What else to look for. typed: the words as you typed them. found: how many things they found. fold: how the index
 * writes a word. count(q): how many things a search finds (it need not count past a few). Returns { words, changed } or null;
 * words is what you typed with those words put right, and what you set in quotes is left as it is.
 */
export async function otherWords(idx, typed, found, { fold, count }) {
  const text = String(typed || '').slice(0, 200).normalize('NFC');
  if (UNSPACED.test(text)) return null;
  const quoted = [...text.matchAll(/["\u201c][^"\u201d]*["\u201d]?/g)].map((q) => [q.index, q.index + q[0].length]);
  const tokens = [...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)];
  const list = await vocabulary(idx), doubtful = [];
  tokens.forEach((t, i) => {
    const word = fold(t[0]), length = [...word].length;
    if (length < SHORTEST || length > LONGEST || !LETTERS.test(word) || quoted.some(([a, z]) => t.index >= a && t.index < z)) return;
    const growing = i === tokens.length - 1 && t.index + t[0].length === text.length;
    const some = meant(list, word, growing, count, !found && tokens.length > 1);
    if (some.length && doubtful.length < WORDS) doubtful.push({ at: t.index, was: t[0], some });
  });
  if (!doubtful.length) return null;
  // The nearest and commonest together first; the first that finds more than you found is taken.
  let tries = [{ picks: [], d: 0, other: 0, weight: 0 }];
  for (const word of doubtful) tries = tries.flatMap((t) => word.some.map((c) => ({ picks: [...t.picks, c.word], d: t.d + c.d, other: t.other + c.other, weight: t.weight + Math.log(1 + c.places) }))).sort((a, b) => a.d - b.d || a.other - b.other || b.weight - a.weight).slice(0, TRIES);
  for (const { picks } of tries) {
    let words = '', from = 0;
    doubtful.forEach((word, i) => { words += text.slice(from, word.at) + picks[i]; from = word.at + word.was.length; });
    words += text.slice(from);
    if (count(words) > found) return { words, changed: picks };
  }
  return null;
}

/** The words put right, each as it is written where it was found: in small letters if it ever stands so. */
export function asWritten({ words, changed }, hits, fold) {
  let out = words;
  for (const word of changed) {
    let written = null;
    for (const hit of hits) {
      const said = [hit.title, hit.subtitle, hit.author, ...(hit.snippet || []).filter(([, marked]) => marked).map(([s]) => s)].join(' ').match(/[\p{L}\p{M}]+/gu) || [];
      for (const s of said) if (fold(s) === word && (!written || s === s.toLowerCase())) written = s;
      if (written && written === written.toLowerCase()) break;
    }
    if (written) out = out.replace(new RegExp(`(?<![\\p{L}\\p{M}])${word}(?![\\p{L}\\p{M}])`, 'u'), written);
  }
  return out;
}

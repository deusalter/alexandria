// Notes and days are saved while you write, so what you delete or write over is gone from the file a moment later, and the
// copy of the day is from its first minutes. Before a save that takes away much, what stood there goes to `.trash/`, where
// the earlier days of a page find it: as the Studio keeps a version before a large deletion. The same when another program
// writes over a page, or takes it away, and does not have in it what you wrote here last.
import fs from 'node:fs/promises';
import path from 'node:path';
import { copyToTrash, lastWritten } from './fs-atomic.mjs';

const MUCH = 200;  // letters: about a paragraph
const SOME = 20;   // or more than half of a page that has at least so many
const TOGETHER = 15; // letters, in three words or more: see runs
const FEW = 8;     // when another program takes them: a word that was put right is not lost
const PAGES = 40;  // as many are remembered as you may be writing on in turn
const WORD = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]\p{M}*|[\p{L}\p{M}\p{N}]+/gu;
const weight = (word) => (word.length < 3 && /[^\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}]/u.test(word) ? 3 : word.length);   // where one sign is a word

const FRONT = /^[ \t>]*(?:(?:[-*+]|\d{1,3}[.)])[ \t]+)?(?:\[[^\]]\][ \t]+)?/;   // of an item in a list: its number and its tick are not what it says
const linesOf = (text) => text.split('\n').map((line) => line.replace(FRONT, '').match(WORD) || []);

const letters = (text) => { let n = 0; for (const line of linesOf(text)) for (const w of line) n += weight(w); return n; };

/** The run of words that begins at each word, as short as can be: [first, end, words]. One by one most words of a page are in any long
    text, and in Thai or Japanese every sign is; so what is still there is what stands together there too. */
function* runs(words) {
  for (let i = 0, end = 0, sum = 0; i < words.length; sum -= weight(words[i++])) {
    while (end < words.length && (end - i < 3 || sum < TOGETHER)) sum += weight(words[end++]);
    if (end - i < 3 || sum < TOGETHER) return;
    yield [i, end, words.slice(i, end).join(' ')];
  }
}

/** How many letters of the words in `was` are not in `now` any more. A sentence that moved is still there, and so is a whole line, however short. */
export function takenAway(was, now) {
  let a = 0, z = 0; const most = Math.min(was.length, now.length), inWord = (s, i) => i > 0 && i < s.length && /[\p{L}\p{M}\p{N}\ud800-\udfff]/u.test(s[i - 1]) && /[\p{L}\p{M}\p{N}\ud800-\udfff]/u.test(s[i]);
  while (a < most && was[a] === now[a]) a++;
  while (a > 0 && (inWord(was, a) || inWord(now, a))) a--;
  while (z < most - a && was[was.length - 1 - z] === now[now.length - 1 - z]) z++;
  while (z > 0 && (inWord(was, was.length - z) || inWord(now, now.length - z))) z--;
  const before = linesOf(was.slice(a, was.length - z)), after = linesOf(now.slice(a, now.length - z)), old = before.flat(), stands = new Uint8Array(old.length);
  const count = (keys) => { const there = new Map(); for (const key of keys) there.set(key, (there.get(key) || 0) + 1); return (key) => { const n = there.get(key); if (n) there.set(key, n - 1); return n > 0; }; };
  const hasRun = count(Array.from(runs(after.flat()), ([, , run]) => run)), hasLine = count(after.map((line) => line.join(' ')));
  for (const [i, end, run] of runs(old)) if (hasRun(run)) stands.fill(1, i, end);
  let gone = 0, at = 0;
  for (const line of before) { const whole = hasLine(line.join(' ')); for (const word of line) if (!stands[at++] && !whole) gone += weight(word); }
  return gone;
}
const HEAD = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;   // the first lines of a day, which you do not write: a short page is short without them
const page = (text) => text.replace(HEAD, '');
const much = (was, now) => { if (takenAway(was, now) >= MUCH) return true; const gone = takenAway(page(was), page(now)); return gone >= SOME && gone * 2 > letters(page(was)); };

/**
 * file → { said, most }: what the last save wrote there, and what the page said when it said most since a copy was kept,
 * for a page can also be taken away a few letters at a time. When another program has written in it since: `seen`, what it
 * says now, and `theirs` once what you wrote is not in it any more, and a copy of that was kept.
 */
const known = new Map();
function remember(file, what) { known.delete(file); known.set(file, what); if (known.size > PAGES) known.delete(known.keys().next().value); }

/** What another program left of the page it wrote over, when more than a word of yours is missing there. */
const missed = (known, now) => !known.theirs && known.said !== now && takenAway(known.said, now) >= FEW;

/** A page is begun with these words, or comes back with them. If another had its name a moment ago, somebody took that one away. */
export async function began(archiveDir, file, text) {
  const key = path.resolve(file), before = known.get(key);
  if (before && missed(before, text || '')) await copyToTrash(archiveDir, file, { text: before.said }).catch(() => {});
  known.delete(key);
  if (text) remember(key, { said: text, most: text });
}

/** Whether the app wrote the file as it is now, in another way perhaps: a link in it that followed a note. */
const byUs = (file, stat) => { const own = lastWritten().get(file)?.stamp; return !!own && own[0] === stat.size && own[1] === stat.mtimeMs; };

/**
 * Looks at the pages you wrote on in a folder. Where another program has written since, the words of yours that are not in
 * the file any more go to `.trash/`. `came` are the files `{ absPath, size }` that are new there: one of them may be the page under another name.
 */
export async function lookForYours(archiveDir, folder, came = []) {
  const root = path.resolve(folder) + path.sep;
  for (const [file, what] of [...known]) {
    if (what.theirs || !file.startsWith(root)) continue;
    let stat, now;
    try { stat = await fs.lstat(file); if (what.stamp === `${stat.size} ${stat.mtimeMs}`) continue; now = await fs.readFile(file, 'utf8'); } catch (err) { if (err.code !== 'ENOENT') continue; now = null; }
    if (now === null) {
      const last = what.seen ?? what.said; let to = null;
      for (const { absPath, size } of came) if (size === Buffer.byteLength(last) && (await fs.readFile(absPath, 'utf8').catch(() => null)) === last) { to = absPath; break; }
      if (to) { wentTo(file, to); continue; }
    }
    const gone = !(now !== null && byUs(file, stat)) && missed(what, now ?? '');
    if (known.get(file) !== what) continue;
    if (gone && !(await copyToTrash(archiveDir, file, { text: what.said }).catch(() => null))) continue;   // no room: it is tried again the next time
    if (known.get(file) !== what) continue;
    if (now === null) known.delete(file);
    else known.set(file, { ...what, seen: now, stamp: `${stat.size} ${stat.mtimeMs}`, theirs: gone });
  }
}

/** A page or a folder has another name now, or (without `to`) is gone or to be forgotten: another page may get its name. */
export function wentTo(from, to = null) {
  const was = path.resolve(from), low = was.toLowerCase();
  for (const [file, what] of [...known]) if (file.toLowerCase() === low || file.toLowerCase().startsWith(low + path.sep)) { known.delete(file); if (to) known.set(path.resolve(to) + file.slice(was.length), what); }
}

/**
 * Saves with `write`, which puts `now` in the place of `was` in a file, and keeps a copy first if much of the page goes. When it is
 * not written, no copy stays. Your new words are saved also when there is no room for a copy.
 */
export async function keepWhatGoes(archiveDir, file, was, now, write) {
  const key = path.resolve(file), before = known.get(key), most = before?.said === was ? before.most : was;   // when it says something else now, another program or an earlier day wrote it, or it is another page
  const atOnce = much(was, now), goes = atOnce || much(most, now), copies = [];
  // What stood there last, what stood there when it said most, or both when each has words the other has not.
  const texts = !goes ? [] : !atOnce || !takenAway(was, `${most}\n${now}`) ? [most] : takenAway(most, `${was}\n${now}`) < SOME ? [was] : [most, was];
  if (before && missed(before, was) && !texts.includes(before.said) && !byUs(key, await fs.lstat(key).catch(() => ({})))) texts.unshift(before.said);   // another program has just taken them away
  for (const text of texts) { const copy = await copyToTrash(archiveDir, file, { text }).catch(() => null); if (copy) copies.push(copy); }
  try { await write(); } catch (err) { for (const copy of copies) await fs.rm(copy, { force: true }).catch(() => {}); throw err; }
  remember(key, { said: now, most: goes || known.get(key) !== before || letters(now) >= letters(most) ? now : most });
}

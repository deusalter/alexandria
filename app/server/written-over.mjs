// Notes and days are saved while you write, so what you delete or write over is gone from the file a moment later, and the
// copy of the day is from its first minutes. Before a save that takes away much, what stood there goes to `.trash/`, where
// the earlier days of a page find it: as the Studio keeps a version before a large deletion.
import path from 'node:path';
import { copyToTrash } from './fs-atomic.mjs';

const MUCH = 200;  // letters: about a paragraph
const SOME = 20;   // or more than half of a page that has at least so many
const PAGES = 40;  // as many are remembered as you may be writing on in turn
const WORD = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]\p{M}*|[\p{L}\p{M}\p{N}]+/gu;
const weight = (word) => (word.length < 3 && /[^\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}]/u.test(word) ? 3 : word.length);   // where one sign is a word

const letters = (text) => { let n = 0; for (const [w] of text.matchAll(WORD)) n += weight(w); return n; };

/** How many letters of the words in `was` are not in `now` any more. A word that moved is still there. */
export function takenAway(was, now) {
  let a = 0, z = 0; const most = Math.min(was.length, now.length), inWord = (s, i) => i > 0 && i < s.length && /[\p{L}\p{M}\p{N}\ud800-\udfff]/u.test(s[i - 1]) && /[\p{L}\p{M}\p{N}\ud800-\udfff]/u.test(s[i]);
  while (a < most && was[a] === now[a]) a++;
  while (a > 0 && (inWord(was, a) || inWord(now, a))) a--;
  while (z < most - a && was[was.length - 1 - z] === now[now.length - 1 - z]) z++;
  while (z > 0 && (inWord(was, was.length - z) || inWord(now, now.length - z))) z--;
  const there = new Map(); let gone = 0;
  for (const [w] of now.slice(a, now.length - z).matchAll(WORD)) there.set(w, (there.get(w) || 0) + 1);
  for (const [w] of was.slice(a, was.length - z).matchAll(WORD)) { const n = there.get(w); if (n) there.set(w, n - 1); else gone += weight(w); }
  return gone;
}
const much = (was, now) => { const gone = takenAway(was, now); return gone >= MUCH || (gone >= SOME && gone * 2 > letters(was)); };

/** file → what it said when it said most, since a copy was kept: a page can also be taken away a few letters at a time. */
const fullest = new Map();
function remember(file, text) { fullest.delete(file); fullest.set(file, text); if (fullest.size > PAGES) fullest.delete(fullest.keys().next().value); }

/**
 * Before `now` takes the place of `was` in a file: keeps a copy if much of it goes. Gives the path of the copy, or null.
 * Your new words are saved also when there is no room for a copy.
 */
export async function keepWhatGoes(archiveDir, file, was, now) {
  const key = path.resolve(file), most = fullest.get(key) ?? was;
  const lost = much(was, now) ? was : most !== was && much(most, now) ? most : null;
  if (lost !== null || letters(now) >= letters(most)) remember(key, now); else remember(key, most);
  return lost === null ? null : copyToTrash(archiveDir, file, { text: lost }).catch(() => null);
}

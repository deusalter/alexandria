// How many words a text has. The Studio's foot and the archive's record of writing days count alike.
import { captioned } from './picture.js';

const HIDDEN = /<!--[\s\S]*?-->|\[\^[^\]\s]+\]:?|\uE000[\uE002\uE003][\uE010-\uE019]+\uE001/g;   // notes to self, the marks of footnotes, and the marks of chapters
// The properties above a chapter, the sign of a callout, and of a link everything but the words it reads as.
const PROPS = /^---\r?\n(?=[A-Za-z_][\w -]{0,40}:(?:\s|$))(?:[\s\S]*?\r?\n)??---[ \t]*(?=\r?\n|$)/, CALL = /^(>[ \t]?)\[![\w-]+\][+-]?/gm;
const WIKI = /(?<![!\\])\[\[(?:[^\[\]\n|]*\|)?([^\[\]\n|]+)\]\]/g, LINK = /(?<![!\\])\[(?!\^)([^\[\]\n]+)\]\((?:[^()\s]|\([^()\s]*\))+(?:\s+"[^"\n]*")?\)/g;
const read = (text) => text.replace(PROPS, ' ').replace(CALL, '$1').replace(WIKI, (all, words) => words.slice(words.split('#')[0].lastIndexOf('/') + 1).replace(/#\^[\w-]+$/, '')).replace(LINK, '$1');
/* Signs over and under letters are part of their word (كَتَبَ, किताब), and so are the joints of Hebrew (צה״ל, תל־אביב) and Persian.
   Chinese and Japanese have no spaces: there every character counts, as word processors count them; but not in a Korean word (學校에서). */
const CHARACTER = String.raw`(?=\p{L})[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]\p{M}*`, LETTERS = String.raw`(?:(?!${CHARACTER})[\p{L}\p{N}]\p{M}*)+`;
const KOREAN = String.raw`\p{Script=Han}{0,8}\p{Script=Hangul}[\p{Script=Hangul}\p{Script=Han}]*`;
const JOINT = `['’.,\\-‑\u200c\u200d־׳״]`;
const WORD = new RegExp(`${KOREAN}|${CHARACTER}|${LETTERS}(?:(?:${JOINT}|(?<=[א-ת]\\p{M}*)"(?=[א-ת]))${LETTERS})*`, 'gu');
// With no characters counted singly, Korean runs or Hebrew quotation
// marks, the same rule can take a whole run without testing each letter.
const SPECIAL = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{Script=Hangul}א-ת]/u;
const RUN = String.raw`[\p{L}\p{N}][\p{L}\p{N}\p{M}]*`;
const SIMPLE = new RegExp(`${RUN}(?:${JOINT}${RUN})*`, 'gu');
// Thai, Lao, Khmer and Burmese have none either, and words of several letters: the browser and Node know them.
const JOINED = /[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff]/; let cutter = null;
/** The words of a text, each with where it begins. */
export function wordsAt(text) {
  const out = [];
  for (const m of text.matchAll(WORD)) {
    if (!JOINED.test(m[0])) { out.push({ word: m[0], at: m.index }); continue; }
    cutter ||= new Intl.Segmenter('th', { granularity: 'word' }); for (const s of cutter.segment(m[0])) if (s.isWordLike) out.push({ word: s.segment, at: m.index + s.index });
  }
  return out;
}
/** The text without what is not words: of a picture only what is written under it stays. */
export const plain = (text) => read(captioned(text)).replace(HIDDEN, ' ');
export function wordsIn(text) {
  const t = plain(text);
  if (JOINED.test(t)) return wordsAt(t).length;
  const pattern = SPECIAL.test(t) ? WORD : SIMPLE;
  // A count needs no array of all the words. The final miss resets lastIndex.
  let count = 0;
  while (pattern.test(t)) count++;
  return count;
}

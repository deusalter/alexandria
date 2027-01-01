// How many words a text has. The Studio's foot and the archive's record of writing days count alike.
import { captioned } from './picture.js';
import { pieces } from './inline.js';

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
const INLINE_SIGN = /[*_=~<\\]/;
const FMT_KIND = new Set(['em', 'strong', 'both', 'u', 'mark', 'strike', 'sc']);
function inlineCuts(line) {
  if (!INLINE_SIGN.test(line)) return null;
  const cut = [];
  for (const p of pieces(line, 0, [], { open: false })) {
    if (p.kind === 'esc') cut.push([p.from, p.from + 1]);
    else if (FMT_KIND.has(p.kind)) {
      if (p.a) cut.push([p.from, p.from + p.a]);
      if (p.b) cut.push([p.to - p.b, p.to]);
    }
  }
  if (!cut.length) return null;
  cut.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return cut;
}
function stripLineSigns(line) {
  const cut = inlineCuts(line);
  if (!cut) return line;
  let out = '', at = 0;
  for (const [a, b] of cut) {
    if (a > at) out += line.slice(at, a);
    if (b > at) at = b;
  }
  return at < line.length ? out + line.slice(at) : out;
}
/** Remove paired inline formatting signs without breaking words like ***Bram***'s. */
export function stripInlineSigns(text) {
  if (!text || !INLINE_SIGN.test(text)) return text;
  return text.split('\n').map(stripLineSigns).join('\n');
}
/** Words of a line with original [at, end) offsets even when inline formatting signs sit inside or beside them. */
export function wordsAtMarked(line) {
  const cut = line ? inlineCuts(line) : null;
  if (!cut) return wordsAt(line || '').map((w) => ({ word: w.word, at: w.at, end: w.at + w.word.length }));
  let stripped = '', at = 0;
  const map = [];
  for (const [a, b] of cut) {
    if (a > at) {
      stripped += line.slice(at, a);
      for (let i = at; i < a; i++) map.push(i);
    }
    if (b > at) at = b;
  }
  if (at < line.length) {
    stripped += line.slice(at);
    for (let i = at; i < line.length; i++) map.push(i);
  }
  return wordsAt(stripped).map((w) => ({
    word: w.word,
    at: map[w.at],
    end: map[w.at + w.word.length - 1] + 1,
  }));
}
/** The text without hidden remarks, footnotes or link targets, keeping inline formatting signs intact. */
export const rawPlain = (text) => read(captioned(text)).replace(HIDDEN, ' ');
/** The text without what is not words: of a picture only what is written under it stays. */
export const plain = (text) => stripInlineSigns(rawPlain(text));
export function wordsIn(text) {
  const t = plain(text);
  if (JOINED.test(t)) return wordsAt(t).length;
  const pattern = SPECIAL.test(t) ? WORD : SIMPLE;
  // A count needs no array of all the words. The final miss resets lastIndex.
  let count = 0;
  while (pattern.test(t)) count++;
  return count;
}

// How many words a text has. The Studio's foot and the archive's record of writing days count alike.
import { captioned } from './picture.js';

const HIDDEN = /<!--[\s\S]*?-->|\[\^[^\]\s]+\]:?|\uE000[\uE002\uE003][\uE010-\uE019]+\uE001/g;   // notes to self, the marks of footnotes, and the marks of chapters
/* Signs over and under letters are part of their word (كَتَبَ, किताब), and so are the joints of Hebrew (צה״ל, תל־אביב) and Persian.
   Chinese and Japanese have no spaces: there every character counts, as word processors count them. */
const CHARACTER = String.raw`(?=\p{L})[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]\p{M}*`, LETTERS = String.raw`(?:(?!${CHARACTER})[\p{L}\p{N}]\p{M}*)+`;
export const WORD = new RegExp(`${CHARACTER}|${LETTERS}(?:(?:['’.,\\-‑\u200c\u200d־׳״]|(?<=[א-ת])"(?=[א-ת]))${LETTERS})*`, 'gu');
/** The text without what is not words: of a picture only what is written under it stays. */
export const plain = (text) => captioned(text).replace(HIDDEN, ' ');
export const wordsIn = (text) => (plain(text).match(WORD) || []).length;

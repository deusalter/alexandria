// How many words a text has. The Studio's foot and the archive's record of writing days count alike.
import { captioned } from './picture.js';

const HIDDEN = /<!--[\s\S]*?-->|\[\^[^\]\s]+\]:?|\uE000[\uE002\uE003][\uE010-\uE019]+\uE001/g;   // notes to self, the marks of footnotes, and the marks of chapters
export const WORD = /[\p{L}\p{N}]+(?:['’.,\-‑][\p{L}\p{N}]+)*/gu;
/** The text without what is not words: of a picture only what is written under it stays. */
export const plain = (text) => captioned(text).replace(HIDDEN, ' ');
export const wordsIn = (text) => (plain(text).match(WORD) || []).length;

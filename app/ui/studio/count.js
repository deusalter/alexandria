// How many words a text has. The Studio's foot and the archive's record of writing days count alike.
export const HIDDEN = /<!--[\s\S]*?-->|\[\^[^\]\s]+\]:?|\uE000[\uE002\uE003][\uE010-\uE019]+\uE001/g;   // notes to self, the marks of footnotes, and the marks of chapters
export const WORD = /[\p{L}\p{N}]+(?:['’.,\-‑][\p{L}\p{N}]+)*/gu;
export const wordsIn = (text) => (text.replace(HIDDEN, ' ').match(WORD) || []).length;

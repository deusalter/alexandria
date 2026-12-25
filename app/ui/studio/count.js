// How many words a text has. The Studio's foot and the archive's record of writing days count alike.
import { captioned } from './picture.js';

const HIDDEN = /<!--[\s\S]*?-->|\[\^[^\]\s]+\]:?|\uE000[\uE002\uE003][\uE010-\uE019]+\uE001/g;   // notes to self, the marks of footnotes, and the marks of chapters
export const WORD = /[\p{L}\p{N}]+(?:['’.,\-‑][\p{L}\p{N}]+)*/gu;
// The properties above a chapter, the sign of a callout, and of a link everything but the words it reads as.
const PROPS = /^---\r?\n(?=[A-Za-z_][\w -]{0,40}:(?:\s|$))(?:[\s\S]*?\r?\n)??---[ \t]*(?=\r?\n|$)/, CALL = /^(>[ \t]?)\[![\w-]+\][+-]?/gm;
const WIKI = /(?<![!\\])\[\[(?:[^\[\]\n|]*\|)?([^\[\]\n|]+)\]\]/g, LINK = /(?<![!\\])\[(?!\^)([^\[\]\n]+)\]\((?:[^()\s]|\([^()\s]*\))+(?:\s+"[^"\n]*")?\)/g;
const read = (text) => text.replace(PROPS, ' ').replace(CALL, '$1').replace(WIKI, (all, words) => words.slice(words.split('#')[0].lastIndexOf('/') + 1).replace(/#\^[\w-]+$/, '')).replace(LINK, '$1');
/** The text without what is not words: of a picture only what is written under it stays. */
export const plain = (text) => read(captioned(text)).replace(HIDDEN, ' ');
export const wordsIn = (text) => (plain(text).match(WORD) || []).length;

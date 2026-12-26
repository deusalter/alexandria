/* The sentences of a text of yours, to be laid beside those it had when the day began. The evening reads them (js/evening.js),
   and where a note is saved their prints are kept, the first time that day (js/mind/folders.js). */
import { sentences } from '../desk/sentences.js';
import { starred, yoursAt } from './morning.js';

/** The sentences of a text with their places in it, each with the number of its paragraph. */
export const said = text => [...text.matchAll(/[^\n]+/g)].flatMap((line, par) => {
  const mark = /^\s*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?/.exec(line[0])[0].length, start = line.index + mark;
  return sentences(line[0].slice(mark)).map(([a, b]) => ({ par, start, from: start + a, to: start + b, words: line[0].slice(mark + a, mark + b) }));
}).filter(s => /[\p{L}\p{N}]/u.test(s.words));
/** A sentence as it is compared. */
export const key = words => words.replace(/\[[\^@][^\]\n]*\]/g, '').replace(/[\s*_]+/g, ' ').trim().toLowerCase();
/** The sentences of a note as they are compared. */
export const keysOf = text => said(starred(yoursAt(text)[0])).map(s => key(s.words));
/** A number for a sentence, out of which nobody can read it. */
export function print(words) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < words.length; i++) { const c = words.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  return (a >>> 0).toString(36);
}

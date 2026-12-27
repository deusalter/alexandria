/**
 * Words without the signs a person leaves out when they type them to find something: Greek accents and breathings,
 * Arabic vowel signs and lengthening strokes, Hebrew points, the dots of the Russian ё. The closing sigma is a sigma.
 * SQLite's own tokenizer takes accents only from Latin letters, so both the text it is given and what is asked of it go
 * through here first. Other scripts are left as they are: there a sign makes another letter (й, が, क़). Such a letter can
 * come in pieces from a Mac or out of a PDF, й as и and its bow, 한 as three signs: here it is one again.
 * Hindi is typed with the dot under a letter or without it, and हिन्दी as हिंदी. Letters and digits that are typed for one
 * another (đ and d, ی and ي, ١ and 1) are one here: see `alike`.
 */
import { GOES_ON, alike, begunDotted, dotted, inHebrew, leads } from '../ui/js/match.js';

const MARKED = /[\u0370-\u03ff\u1f00-\u1fff\u0401\u0451\u0591-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
const PIECES = /[\u0400-\u052f][\u0300-\u036f]|[\u1100-\u11ff\u3099\u309a\u0958-\u095f\u09dc-\u09df\u0a33-\u0a5e\u0b5c\u0b5d]/;
const LETTERS = '[\\p{Script=Greek}\\p{Script=Arabic}\\p{Script=Hebrew}\\u0640\\u0401\\u0451]';
const ONE_FOR_ONE = /[[øØłŁđĐ\u0629\u0649\u0671\u06a9\u06ccँ\uff01-\uff9d\p{Nd}]--[0-9]]/gv, WIDE = /[\uff01-\uff9f]+/g;
const PIECE = new RegExp(`${LETTERS}\\p{M}*`, 'gu');

const strip = (piece) => piece.normalize('NFD').replace(/[\p{M}\u0640]/gu, '').replace(/ς/g, 'σ');

/** What is no letter but a sign of how a letter before it looks (an emoji in colour). */
const LOOKS = /[\ufe00-\ufe0f\u20d0-\u20ff]/g;
export function bare(text) {
  let s = String(text || '');
  if (!/[^\x00-\x7f]/.test(s)) return s;
  s = s.replace(LOOKS, '').replace(WIDE, (c) => c.normalize('NFKC'));
  if (MARKED.test(s) || PIECES.test(s)) s = inHebrew(s.normalize('NFC')).replace(PIECE, strip);
  if (/[\u0900-\u097f]/.test(s)) s = dotted(s.replace(ONE_FOR_ONE, alike).replace(/\u093c/g, ''));
  return s.replace(ONE_FOR_ONE, alike);
}

/** The same in small letters and without any accents, to compare one text with another. */
const SIGNS = /[\u0300-\u036f\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u0610-\u061a\u0640\u064b-\u065f\u0670\u06d6-\u06dc\u06df-\u06e4\u06e7\u06e8\u06ea-\u06ed\u08ca-\u08e1\u08e3-\u08ff\u093c]+/g;
export const plain = (text) => String(text || '').normalize('NFKD').replace(SIGNS, '').replace(ONE_FOR_ONE, alike).toLowerCase().replace(/ς/g, 'σ');

/** Its letters alone: without accents, however they are written, and without the signs that show nothing (a soft hyphen, a zero-width space). For what an agent may be told, or may keep. */
export const lettersOf = (text) => String(text ?? '').normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '');

/** The same in small letters, and for each of its letters where it stands in the text: from at[i] to end[i]. */
export function bareWithPlaces(text) {
  const s = String(text || ''), at = [], end = [];
  let out = '';
  // A run of ASCII letters and punctuation keeps its offsets. Leave the
  // last letter with any combining marks that follow it, even at a boundary.
  for (const m of s.matchAll(/[\x00-\x7f]+(?!\p{M})|[\s\S]\p{M}*/gu)) {
    if (m[0].charCodeAt(m[0].length - 1) <= 127) {
      const stop = m.index + m[0].length;
      for (let i = m.index; i < stop; i++) { at.push(i); end.push(i + 1); }
      out += m[0].toLowerCase();
      continue;
    }
    const piece = plain(m[0]);
    for (let i = 0; i < piece.length; i++) { at.push(m.index); end.push(m.index + m[0].length); }
    out += piece;
  }
  return { text: out, at, end };
}

/** Letters that are printed as one, as the two that people type: Caesar, of Cæsar. */
const TWO = { æ: 'ae', œ: 'oe', ß: 'ss' }, ONE = { ae: 'æ', oe: 'œ', ss: 'ß' }, GROWN = { a: 'æ', o: 'œ', s: 'ß' };
export const apart = (text) => String(text || '').replace(/[æœß]/gi, (c) => TWO[c.toLowerCase()]);

/**
 * The words of a phrase as FTS5 is asked for them. An index keeps æ, œ and ß as they are printed: each of them may stand
 * for the two letters, wherever these are (the first five times; a phrase that has more is asked for as it was typed
 * too). `grows`: the last word may go on. A word of Korean, Arabic or Hebrew has small words set against it: `exactly` is without them.
 */
export function forIndex(words, grows, exactly = false) {
  const all = waysOf(words, grows, exactly);
  return all.length > 1 ? `(${all.join(' OR ')})` : all[0];
}

function waysOf(words, grows, exactly = false) {
  if (!exactly && GOES_ON.test(words)) grows = true;
  let said = [''];
  for (const part of apart(words).split(/(ae|oe|ss)/i)) {
    const one = said.length < 32 && ONE[part.toLowerCase()];
    said = said.flatMap((s) => (one ? [s + part, s + one] : [s + part]));
  }
  said.push(words);
  if (grows) said.push(...said.filter((s) => /[aos]$/i.test(s)).map((s) => s.slice(0, -1) + GROWN[s.at(-1).toLowerCase()])); // half typed: vertebra, of vertebræ
  if (grows && begunDotted(words)) said.push(begunDotted(words));
  const one = exactly ? words : words.replace(/(?<=\p{L})[-\u2010\u2011](?=\p{L})/gu, ''); // e-mail, as email. So short a one as coop, of co-op, does not go on
  const short = one !== words && one.length < 5; if (one !== words && !short) said.push(one);
  if (!exactly) said.push(...leads(words).map((w) => w + words));
  return [...new Set(said)].map((s) => `"${s}"${grows ? '*' : ''}`).concat(short ? `"${one}"` : []);
}

/** A text for an index that has each word of a hyphen as two: at its end these stand once more as one, so that today finds
 *  the to-day of an older book, and email an e-mail; and so do names like O'Brien and D'Arcy, and don't, as obrien and dont. Nothing else is found by it, as "from day to day" would be by "to day".
 *  A sign stands before each, or two of them would be neighbours that nobody wrote. */
const HYPHENED = /(?<![\p{L}\p{N}\p{M}-])\p{L}+(?:[-\u2010\u2011]\p{L}+){1,2}(?![\p{L}\p{N}\p{M}-])/gu;
const ELIDED = /(?<![\p{L}\p{N}\p{M}'\u2019])(?:o['\u2019]\p{L}{3,}|d['\u2019]\p{L}{4,}|\p{L}+n['\u2019]t(?![\p{L}\p{N}]))/giu;
export function withJoined(text) {
  const joined = new Set();
  for (const [word] of String(text || '').matchAll(HYPHENED)) {
    const one = word.replace(/[-\u2010\u2011]/g, '').toLowerCase();
    if (one.length > 3 && one.length < 25) joined.add(one);
  }
  if (/['\u2019]/.test(text)) for (const [word] of String(text).matchAll(ELIDED)) if (word.length < 25) joined.add(word.replace(/['\u2019]/g, '').toLowerCase());
  return joined.size ? `${text} \ue000 ${[...joined].join(' \ue000 ')}` : text;
}

/** Several of them, [words, grows] each, with at most `within` other words between the first and the last. Null for one alone, and where they can be printed in too many ways. */
export function nearForIndex(parts, within) {
  if (parts.length < 2) return null;
  let sets = [[]];
  for (const [words, grows] of parts) {
    sets = sets.flatMap((set) => waysOf(words, grows).map((way) => [...set, way]));
    if (sets.length > 32) return null;
  }
  return `(${sets.map((set) => `NEAR(${set.join(' ')}, ${within})`).join(' OR ')})`;
}
/** Any one of these words, [{ s, whole }], for FTS5. */
export const anyForm = (forms) => `(${forms.map((f) => forIndex(f.s, !f.whole)).join(' OR ')})`;

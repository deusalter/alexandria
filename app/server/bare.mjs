/**
 * Words without the signs a person leaves out when they type them to find something: Greek accents and breathings,
 * Arabic vowel signs and lengthening strokes, Hebrew points, the dots of the Russian ё. The closing sigma is a sigma.
 * SQLite's own tokenizer takes accents only from Latin letters, so both the text it is given and what is asked of it go
 * through here first. Other scripts are left as they are: there a sign makes another letter (й, が, क़). Such a letter can
 * come in pieces from a Mac or out of a PDF, й as и and its bow, 한 as three signs: here it is one again.
 * The dotted letters of India (ड़) are written as one sign or as two: here always as two.
 */
const MARKED = /[\u0370-\u03ff\u1f00-\u1fff\u0401\u0451\u0591-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
const PIECES = /[\u0400-\u052f][\u0300-\u036f]|[\u1100-\u11ff\u3099\u309a\u0958-\u095f\u09dc-\u09df\u0a33-\u0a5e\u0b5c\u0b5d]/;
const LETTERS = '[\\p{Script=Greek}\\p{Script=Arabic}\\p{Script=Hebrew}\\u0640\\u0401\\u0451]';
const PIECE = new RegExp(`${LETTERS}\\p{M}*`, 'gu');

const strip = (piece) => piece.normalize('NFD').replace(/[\p{M}\u0640]/gu, '').replace(/ς/g, 'σ');

export function bare(text) {
  const s = String(text || '');
  if (!MARKED.test(s) && !PIECES.test(s)) return s;
  return s.normalize('NFC').replace(PIECE, strip);
}

/** The same in small letters and without any accents, to compare one text with another. */
const SIGNS = /[\u0300-\u036f\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u0610-\u061a\u0640\u064b-\u065f\u0670\u06d6-\u06dc\u06df-\u06e4\u06e7\u06e8\u06ea-\u06ed\u08ca-\u08e1\u08e3-\u08ff]+/g;
export const plain = (text) => String(text || '').normalize('NFKD').replace(SIGNS, '').toLowerCase().replace(/ς/g, 'σ');

/** The same in small letters, and for each of its letters where it stands in the text: from at[i] to end[i]. */
export function bareWithPlaces(text) {
  const s = String(text || ''), at = [], end = [];
  let out = '';
  for (const m of s.matchAll(/(?:[\ud800-\udbff][\udc00-\udfff]|[\s\S])\p{M}*/gu)) {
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
 * too). `grows`: the last word may go on.
 */
export function forIndex(words, grows) {
  const all = waysOf(words, grows);
  return all.length > 1 ? `(${all.join(' OR ')})` : all[0];
}

function waysOf(words, grows) {
  let said = [''];
  for (const part of apart(words).split(/(ae|oe|ss)/i)) {
    const one = said.length < 32 && ONE[part.toLowerCase()];
    said = said.flatMap((s) => (one ? [s + part, s + one] : [s + part]));
  }
  said.push(words);
  if (grows) said.push(...said.filter((s) => /[aos]$/i.test(s)).map((s) => s.slice(0, -1) + GROWN[s.at(-1).toLowerCase()])); // half typed: vertebra, of vertebræ
  return [...new Set(said)].map((s) => `"${s}"${grows ? '*' : ''}`);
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

// A note's name found though you did not type it as it is: letters left out, the first letters of its words,
// or one slip (a letter wrong, missing, doubled, or two the wrong way round).
const fold = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ς/g, 'σ');
export const nameWords = (s) => fold(s).match(/[\p{L}\p{N}]+/gu) || [];

/** Whether two strings are one edit or one swap of neighbours apart, or less. */
function oneApart(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const rest = (s, n) => s.slice(i + n);
  return rest(a, 1) === rest(b, 1) || rest(a, 0) === rest(b, 1) || rest(a, 1) === rest(b, 0)
    || (a[i] === b[i + 1] && a[i + 1] === b[i] && rest(a, 2) === rest(b, 2));
}

/** 0: the word begins so. 1: it does with letters left out. 2: it does but for one slip. */
function cost(typed, word) {
  if (word.startsWith(typed)) return 0;
  if (typed.length < 3) return Infinity;
  if (typed[0] === word[0] && typed.length * 2 >= word.length) {
    let at = 0;
    for (const letter of word) if (letter === typed[at]) at++;
    if (at === typed.length) return 1;
  }
  if (typed[0] !== word[0] && !(typed[0] === word[1] && typed[1] === word[0])) return Infinity;
  return [0, -1, 1].some((more) => oneApart(typed, word.slice(0, typed.length + more))) ? 2 : Infinity;
}

/**
 * How far what was typed is from a name: 0 to 2 for the worst of its words, or Infinity. Each typed word needs
 * a word of the name to itself, in any order.
 */
export function farFrom(typed, name) {
  const words = nameWords(name);
  if (!typed.length || !words.length) return Infinity;
  const taken = new Set();
  let worst = 0;
  for (const t of typed) {
    let best = Infinity, which = -1;
    for (let i = 0; i < words.length && best > 0; i++) {
      if (taken.has(i)) continue;
      const c = cost(t, words[i]);
      if (c < best) { best = c; which = i; }
    }
    if (which < 0) break;
    taken.add(which);
    worst = Math.max(worst, best);
  }
  if (taken.size === typed.length) return worst;
  // "lob" for Lamps on bridges.
  return typed.length === 1 && typed[0].length >= 3 && words.map((w) => w[0]).join('').includes(typed[0]) ? 1 : Infinity;
}

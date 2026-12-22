// The words an ending may have been put on. Every guess is checked against the dictionary by the caller, which
// keeps only those that are there, and of the right kind: nothing here invents a word.

const DOUBLED = /([bdfglmnprtz])\1$/;
const SHORT = /^[^aeiou]*[aeiou][^aeiouwxy]$/; // "hop": with an ending it would have been "hopped", so "hoped" is "hope"

/** word without `end`: the stem with its silent e, bare, and with its doubled letter undone. */
function stems(word, end, kinds, least) {
  if (!word.endsWith(end)) return [];
  const stem = word.slice(0, -end.length);
  if (stem.length < least) return [];
  return [
    { base: `${stem}e`, kinds },
    { base: stem, kinds, unless: SHORT.test(stem) ? `${stem}e` : null },
    ...(DOUBLED.test(stem) ? [{ base: stem.slice(0, -1), kinds }] : []),
  ];
}

const swap = (word, end, start, kinds, least = 1) =>
  word.endsWith(end) && word.length - end.length >= least ? [{ base: word.slice(0, -end.length) + start, kinds }] : [];

/**
 * Plurals and the endings of verbs. These are tried even for a word the dictionary has (`known`), since "glasses" is
 * both spectacles and more than one glass; then the stem must be three letters, or "seed" would be "see".
 */
function inflections(word, known) {
  const least = known ? 3 : 2;
  return [
    ...(word.endsWith('ss') ? [] : swap(word, 's', '', 'nv', least)),
    ...swap(word, 'es', '', 'nv', least),
    ...swap(word, 'ies', 'y', 'nv', least - 1),
    ...stems(word, 'ed', 'v', least),
    ...swap(word, 'ied', 'y', 'v', least - 1),
    ...stems(word, 'ing', 'v', least),
  ];
}

const PRONOUNS = { others: 'other', theirs: 'their', yourselves: 'yourself' };

/**
 * Comparison, adverbs, possessives, the old verb endings and old spellings. Only for a word that is not there
 * itself, so that "forest", "best" and "teeth" are left alone.
 */
function others(word) {
  return [
    ...swap(word, "'s", '', ''),
    ...swap(word, "s'", 's', ''),
    ...swap(word, "'", '', ''),
    ...stems(word, 'er', 'a', 2),
    ...stems(word, 'est', 'av', 2),
    ...stems(word, 'st', 'v', 2),
    ...stems(word, 'eth', 'v', 2),
    ...swap(word, 'ieth', 'y', 'v'),
    ...swap(word, 'iest', 'y', 'av'),
    ...swap(word, 'ier', 'y', 'a'),
    ...swap(word, "'st", '', 'v', 2),
    ...(word.endsWith("'d") ? [...swap(word, "'d", '', 'v', 2), ...stems(`${word.slice(0, -2)}ed`, 'ed', 'v', 2)] : []),
    ...swap(word, "in'", 'ing', '', 2),
    ...swap(word, 'ly', '', 'a', 3),
    ...swap(word, 'ily', 'y', 'a', 2),
    ...swap(word, 'our', 'or', '', 2),
    ...swap(word, 'or', 'our', '', 2),
    ...swap(word, 'ise', 'ize', '', 2),
    ...swap(word, 'ize', 'ise', '', 2),
    ...swap(word, 'ised', 'ize', 'v', 2),
    ...swap(word, 'ising', 'ize', 'v', 2),
    ...swap(word, 'xion', 'ction', '', 3),
    ...swap(word, 'ick', 'ic', '', 3), // "musick", "publick"
    ...swap(word, 'icks', 'ic', '', 3),
    ...swap(word, 'men', 'man', 'n', 3), // "workmen"
    ...swap(word, 'pt', 'p', 'v', 2), // "stript", "dropt"
    ...(PRONOUNS[word] ? [{ base: PRONOUNS[word], kinds: '' }] : []),
    // "ev'ry", "heav'n": a letter left out for the metre.
    ...(/\p{L}'\p{L}/u.test(word) ? [{ base: word.replace("'", 'e'), kinds: '' }] : []),
  ];
}

export const guesses = (word, known) => (known ? inflections(word, true) : [...inflections(word, false), ...others(word)]);

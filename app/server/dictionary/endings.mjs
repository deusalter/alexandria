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
    ...(/(s|x|z|ch|sh|o)es$/.test(word) ? swap(word, 'es', '', 'nv', least) : []),
    ...swap(word, 'ies', 'y', 'nv', least - 1),
    ...stems(word, 'ed', 'v', least),
    ...swap(word, 'ied', 'y', 'v', least - 1),
    ...stems(word, 'ing', 'v', least),
  ];
}

// Maps, not objects: a word like "constructor" must find nothing here.
const PRONOUNS = new Map([['others', 'other'], ['theirs', 'their'], ['yourselves', 'yourself']]);

const OLD_SPELLINGS = [
  ['antient', 'ancient'],
  ['compleat', 'complete'],
  ['deceipt', 'deceit'],
  ['receit', 'receipt'],
  ['phancy', 'fancy'],
];

/** Old spellings of a word not kept under its own letters ("antient", "compleat", "cœlestial", "almanack"). */
function oldSpellings(word) {
  const out = [];
  for (const [oldPart, modernPart] of OLD_SPELLINGS) {
    if (word.includes(oldPart)) {
      const next = word.replaceAll(oldPart, modernPart);
      out.push({ base: next, kinds: '' }, ...inflections(next, false));
    }
  }
  // Classical digraphs ("cœlestial", "æther", "mediæval") only inside longer words, never Latin -ae plurals or "foes".
  if (word.length >= 6) {
    if (/oe(?!s?$)/.test(word)) out.push({ base: word.replaceAll('oe', 'e'), kinds: '' });
    if (/ae(?!s?$)/.test(word)) out.push({ base: word.replaceAll('ae', 'e'), kinds: '' });
  }
  return out;
}

/**
 * Comparison, adverbs, possessives, the old verb endings and old spellings. Only for a word that is not there
 * itself, so that "forest", "best" and "teeth" are left alone.
 */
function others(word) {
  const dStem = word.endsWith("'d") ? word.slice(0, -2) : '';
  const stStem = word.endsWith("'st") ? word.slice(0, -3) : '';
  const possStem = word.endsWith("'s") ? word.slice(0, -2) : (word.endsWith("s'") ? word.slice(0, -1) : '');
  return [
    ...swap(word, "'s", '', ''),
    ...swap(word, "s'", 's', ''),
    ...(possStem.length >= 3 ? [...inflections(possStem, false), ...swap(possStem, 'men', 'man', 'n', 3), ...swap(possStem, 'ack', 'ac', '', 4), ...swap(possStem, 'ick', 'ic', '', 3), ...swap(possStem, 'icks', 'ics', '', 3)] : []),
    ...swap(word, "'", '', ''),
    ...stems(word, 'er', 'ar', 2),
    ...stems(word, 'est', 'avr', 2),
    ...stems(word, 'st', 'v', 2),
    ...stems(word, 'eth', 'v', 2),
    ...swap(word, 'ieth', 'y', 'v'),
    ...swap(word, 'iest', 'y', 'av'),
    ...swap(word, 'ier', 'y', 'a'),
    ...swap(word, "'st", '', 'v', 2),
    ...(stStem.length >= 2 ? [{ base: `${stStem}e`, kinds: 'v', unlessForm: stStem }] : []),
    ...stems(word, 'edst', 'v', 2),
    ...(word.endsWith("'dst") ? [...stems(`${word.slice(0, -4)}ed`, 'ed', 'v', 2), ...swap(word, "'dst", 'd', 'v', 2)] : []),
    ...(dStem.length >= 2 ? [
      ...swap(word, "'d", '', 'v', 2),
      ...stems(`${dStem}ed`, 'ed', 'v', 2),
      { base: `${dStem}ed`, kinds: '', unlessForm: dStem },
    ] : []),
    ...swap(word, "in'", 'ing', '', 2),
    ...(word.endsWith("in'") && word.length >= 5 ? inflections(`${word.slice(0, -3)}ing`, false) : []),
    ...stems(word, 'ings', 'v', 3),
    ...stems(word, 'er', 'nv', 3),
    ...swap(word, 'ly', '', 'a', 3),
    ...swap(word, 'ily', 'y', 'a', 2),
    ...swap(word, 'eable', 'able', '', 3),
    ...swap(word, 'eably', 'ably', '', 3),
    ...swap(word, 'our', 'or', '', 2),
    ...swap(word, 'or', 'our', '', 2),
    ...swap(word, 'ise', 'ize', '', 2),
    ...swap(word, 'ize', 'ise', '', 2),
    ...swap(word, 'ised', 'ize', 'v', 2),
    ...swap(word, 'ising', 'ize', 'v', 2),
    ...swap(word, 'xion', 'ction', '', 3),
    ...swap(word, 'ick', 'ic', '', 3), // "musick", "publick"
    ...swap(word, 'icks', 'ics', '', 3), // "metaphysicks" -> "metaphysics"
    ...swap(word, 'icks', 'ic', '', 3),
    ...swap(word, 'ack', 'ac', '', 4), // "almanack", "zodiack"
    ...swap(word, 'men', 'man', 'n', 3), // "workmen"
    ...swap(word, 'pt', 'p', 'v', 2), // "stript", "dropt"
    ...swap(word, 'a', 'um', 'n', 3), // classical plurals: "frena" -> "frenum"
    ...oldSpellings(word),
    ...(PRONOUNS.has(word) ? [{ base: PRONOUNS.get(word), kinds: '' }] : []),
    ...(/^o'er./.test(word) ? [{ base: `over${word.slice(4)}`, kinds: '' }, ...guesses(`over${word.slice(4)}`, false)] : []), // "o'ercometh"
    ...(/^ne'er/.test(word) ? [{ base: `never${word.slice(5)}`, kinds: '' }, ...guesses(`never${word.slice(5)}`, false)] : []), // "ne'ertheless"
    ...(/e'er$/.test(word) ? [{ base: `${word.slice(0, -4)}ever`, kinds: '' }] : []), // "whoe'er", "whene'er", "e'er"
    ...(/e'en$/.test(word) ? [{ base: `${word.slice(0, -4)}even`, kinds: '' }] : []), // "e'en"
    ...(/^\p{L}{2,}'\p{L}{2,}$/u.test(word) ? ['a', 'e', 'i', 'o'].flatMap((v) => [{ base: word.replace("'", v), kinds: '', unlessForm: stStem }, ...inflections(word.replace("'", v), false)]) : []), // "tow'rds", "med'cines", but "go'st" is only "go"
    ...(/^a-[dltv]ying$/.test(word) ? [{ base: `${word[2]}ie`, kinds: 'v' }] : /^a-\p{L}{2,}ing$/u.test(word) ? [{ base: word.slice(2), kinds: '' }, ...inflections(word.slice(2), false)] : []), // "a-fishing"
    // "ev'ry", "heav'n": a letter left out for the metre.
    ...(/\p{L}{2}'[rn](?!e$)/u.test(word) ? [{ base: word.replace("'", 'e'), kinds: '' }] : []),
  ];
}

// Two words written as one. Each half is answered; "'d" and "'dst" are had or would, so only the pronoun is.
const NOT = new Map([["won't", 'will'], ["can't", 'can'], ["shan't", 'shall'], ["warn't", 'be'], ["wa'n't", 'be'], ["ha'n't", 'have'], ["hav'n't", 'have'], ["han't", 'have']]);
const HELPERS = new Set('do does did is are was were have has had could would should must need dare might may'.split(' '));
const PERSONS = 'i|you|he|she|it|we|they|thou|ye|who|that|there|what';
const SECOND = new Map([['ll', 'will'], ['re', 'are'], ['ve', 'have'], ['m', 'am']]);
const THOU_SECOND = new Map([['lt', 'will'], ['rt', 'be'], ['st', 'have']]);
// Leading-apostrophe aphaeresis common in older novels and dialogue (only when no closing quote apostrophe is attached).
const APHAERESIS = new Map(Object.entries({
  "'bout": ['about'], "'round": ['around'], "'gainst": ['against'], "'twixt": ['betwixt'],
  "'neath": ['beneath'], "'fore": ['before'], "'mid": ['amid'], "'midst": ['amidst'],
  "'mong": ['among'], "'mongst": ['amongst'], "'scape": ['escape'], "'scaped": ['escape'],
  "'cause": ['because'], "'til": ['until'], "'till": ['until'], "'pon": ['upon'], "'tween": ['between'],
}));

/** The words a contraction is made of, or null. */
export function contraction(word) {
  if (word === "let's") return ['let', 'us'];
  if (NOT.has(word)) return [NOT.get(word), 'not'];
  if (APHAERESIS.has(word)) return APHAERESIS.get(word);
  if (word === "d'ye") return ['do', 'you'];
  const not = /^(.+)n't$/.exec(word);
  if (not) return HELPERS.has(not[1]) ? [not[1], 'not'] : null;
  const it = /^'?t(is|was|were|will|would)$/.exec(word);
  if (it) return ['it', it[1]];
  const thou = /^thou'(lt|rt|st|dst)$/.exec(word);
  if (thou) return thou[1] === 'dst' ? ['thou'] : ['thou', THOU_SECOND.get(thou[1])];
  const person = new RegExp(`^(${PERSONS})'(ll|d|re|ve|m)$`).exec(word);
  if (person) return person[2] === 'd' ? [person[1]] : [person[1], SECOND.get(person[2])];
  return null;
}

// The old second and third persons and dialect spellings that no ending rule reads rightly: "canst" is not from "cane",
// "saw'st" is from "see" (not "saw"), and "thoo" is northern dialect for "thou".
const OLD_VERBS = new Map(Object.entries({ art: 'be', wast: 'be', wert: 'be', hast: 'have', hadst: 'have', hath: 'have', dost: 'do',
  didst: 'do', doth: 'do', canst: 'can', couldst: 'can', wilt: 'will', wouldst: 'will', shalt: 'shall', shouldst: 'shall',
  mayst: 'may', mightst: 'may', saith: 'say', "mad'st": 'make', madest: 'make',
  "saw'st": 'see', sawest: 'see', "cam'st": 'come', camest: 'come', "gav'st": 'give', gavest: 'give',
  "spak'st": 'speak', spakest: 'speak', "took'st": 'take', tookest: 'take', "knew'st": 'know', knewest: 'know',
  seeth: 'see', shewn: 'show', shewed: 'show', shewing: 'show', shews: 'show',
  thoo: 'thou', yer: 'your', "not'ing": 'nothing', summat: 'somewhat', nowt: 'nothing', owt: 'aught',
  "mother-o'-pearl": 'mother-of-pearl' }));

// Additional period spellings/forms resolved only for pre-1950 books.
const OLD_BOOK_VERBS = new Map(Object.entries({
  twixt: 'betwixt', squitchy: 'squishy', 'hove-to': 'heave', 'heave-to': 'heave',
}));

export function guesses(word, known, oldBook = false) {
  if (OLD_VERBS.has(word)) return [{ base: OLD_VERBS.get(word), kinds: '' }];
  if (oldBook && OLD_BOOK_VERBS.has(word)) return [{ base: OLD_BOOK_VERBS.get(word), kinds: '' }];
  return known ? inflections(word, true) : [...inflections(word, false), ...others(word)];
}

// The built-in English dictionary (english.bin, packed by scripts/build-dictionary.mjs). It is read from disk at the
// first word looked up, not before, and let go again after ten quiet minutes.
import fs from 'node:fs';
import { unpack } from './packed.mjs';
import { fold } from './fold.mjs';
import { contraction, guesses } from './endings.mjs';

const FILE = new URL('./english.bin', import.meta.url);
const IDLE = 10 * 60 * 1000;
const POS = { n: 'noun', v: 'verb', a: 'adjective', r: 'adverb' };
let held = null;
let timer = null;

function book() {
  held ||= unpack(fs.readFileSync(FILE));
  clearTimeout(timer);
  timer = setTimeout(() => { held = null; }, IDLE);
  timer.unref();
  return held;
}

/** Forgets what was read, as the idle timer does. */
export function release() {
  clearTimeout(timer);
  held = null;
}

export const sources = () => book().meta.sources;
export const sizes = () => book().meta.entries;

const has = (dict, key) => dict.find('words', key) !== undefined || dict.find('webster', key) !== undefined;

/**
 * Whether the word under this key can be a noun, verb, adjective or adverb, as `kinds` lists them. With `today`
 * only WordNet is asked, or "evening" would be a form of Webster's long dead verb "to evene".
 */
function isA(dict, key, kinds, today = false) {
  if (!kinds) return has(dict, key);
  const inWordNet = (dict.find('words', key) || []).some(([, groups]) => groups.some(([pos]) => kinds.includes(pos[0])));
  return inWordNet || !today && (dict.find('webster', key) || []).some(([, , pos]) => [...pos].some((p) => kinds.includes(p)));
}

/**
 * The words the packed table says this is a form of, without what the transcription's broken lines put there. Those
 * name a word that runs on well past the form ("dog", "dogtooth"); a letter or two more is a real form ("hid",
 * "hide"). And "can" is no longer "began".
 */
const formsOf = (dict, word) => (dict.find('forms', word) || [])
  .filter((of) => !(of.startsWith(word) && of.length - word.length > 2) && !(word === 'can' && of === 'begin'));

/** The keys to answer for a word: the word itself where it is kept, then the words it is a form of. */
function keysFor(dict, asked, allowCompound = true) {
  const parts = !has(dict, asked) && contraction(asked);
  if (parts) return { lemmas: parts.filter((key) => has(dict, key)) };
  // Quotation marks picked up with a word, or the apostrophe of "the whales' road".
  const bare = asked.replace(/^'+|'+$/g, '') || asked;
  const tries = [asked];
  // A word cut at the end of a line, or written open where the dictionary closes it up ("to-day").
  if (/[- ]/.test(asked)) tries.push(asked.replace(/[- ]/g, ''), asked.replace(/-/g, ' '), asked.replace(/ /g, '-'));
  tries.push(asked.replace(/\.$/, ''), bare);
  const own = tries.find((t) => has(dict, t));
  const word = own ?? bare;
  const lemmas = new Set(formsOf(dict, word));
  const tryGuesses = (target, known) => {
    for (const { base, kinds, unless, unlessForm } of guesses(target, known)) {
      if (base === target || (unless && isA(dict, unless, kinds))) continue;
      if (unlessForm && (isA(dict, unlessForm, 'v') || formsOf(dict, unlessForm).length > 0)) continue;
      if (isA(dict, base, kinds, known)) lemmas.add(base);
      else if (!known && base.length > 2) for (const further of formsOf(dict, base)) lemmas.add(further);
    }
  };
  tryGuesses(word, own !== undefined);
  // Inflected old-hyphenated spellings ("to-morrows" -> "tomorrow", "by-gones" -> "bygone") before splitting into parts.
  if (own === undefined && !lemmas.size && bare.includes('-')) {
    const closed = bare.replace(/-/g, '');
    for (const further of formsOf(dict, closed)) lemmas.add(further);
    tryGuesses(closed, false);
  }
  lemmas.delete(own);
  const found = [...lemmas].filter((key) => has(dict, key)).slice(0, 4);
  // A hyphenated compound that neither dictionary lists ("whale-fishers"): answer its parts only when every part is known.
  if (own === undefined && !found.length && allowCompound && bare.includes('-')) {
    const pieces = bare.split('-');
    if (pieces.length >= 2 && pieces.length <= 4 && pieces.every((p) => p.length >= 2)) {
      const resolved = pieces.map((p) => {
        const sub = keysFor(dict, p, false);
        return sub.own !== undefined ? [sub.own] : sub.lemmas.slice(0, 1);
      });
      if (resolved.every((r) => r.length > 0)) {
        return { own: undefined, lemmas: [...new Set(resolved.flat())].slice(0, 4) };
      }
    }
  }
  return { own, lemmas: found };
}

/** What Webster's entry begins with where the word holds a sentence together: "prep.", "pers. pron.", "definite article". */
const HOLDS = /^[a-z .,&]{0,40}\b(?:pron|prep|conj|interj)\.|^(?:in)?definite article/i;
const VERBS = new Set('be am is are was were have has had do does did can could may might shall should will would must ought dare need'.split(' '));
/** An entry nobody means: long dead, a note of music, a spelling. */
const SIDE = /^.{0,60}(?:\[Obs|\bobs\. form|\(Mus\.\)|\bWot not|old method of printing|first letter of|pseudonym)/s;
/** In what order Webster's entries of one spelling are read: "thee" is a pronoun before it is a verb of four hundred years ago. */
const rank = (key, [, text, pos]) => (SIDE.test(text) ? 3 : VERBS.has(key) ? (/^.{0,80}(?:auxiliary|\[imp\. Could)/s.test(text) ? 0 : /^(?:v\.|imp\.)/.test(text) ? 1 : 2) : pos.includes('f') || HOLDS.test(text) ? 0 : 2);

/** Everything kept under one key, each entry signed with where it comes from. */
function entriesAt(dict, key, spelled) {
  const { wordnet, webster } = dict.meta.sources;
  const nearest = ([a], [b]) => Number(b === spelled) - Number(a === spelled);
  const first = (dict.find('words', key) || []).slice().sort(nearest).map(([word, groups]) => ({
    word,
    source: wordnet.name,
    groups: groups.map(([pos, senses, ipa]) => ({
      pos: POS[pos],
      ipa: ipa.map(([value, variety]) => (variety ? { value, variety } : { value })),
      senses: senses.map((number) => {
        const [definitions, examples, members] = dict.at('synsets', number);
        return {
          definition: definitions.split('\n').join('; '),
          examples: examples ? examples.split('\n') : [],
          synonyms: members.split('\n').filter((m) => m && m !== word),
        };
      }),
    })),
  }));
  const kept = (dict.find('webster', key) || []).slice().sort((a, b) => rank(key, a) - rank(key, b));
  // Webster gives a word an entry for each part of speech: they are read as one, in the book's order.
  const old = [];
  for (const [word, text] of kept) {
    const same = old.find((e) => e.word.toLowerCase() === word.toLowerCase());
    if (same) same.texts.push(text);
    else old.push({ word, source: webster.name, texts: [text] });
  }
  // "may" and "will" are verbs that hold a sentence up before they are a month or a testament, and "he" is no letter.
  const letters = spelled.length > 1 && first[0]?.word === spelled && spelled === spelled.toUpperCase(); // "US", in capitals
  return !letters && kept.some((e) => e[2].includes('f') || rank(key, e) === 0) ? [...old, ...first] : [...first, ...old];
}

/**
 * One word or short phrase. `entries` is empty when nothing is kept; nothing is ever guessed at.
 * `form` on an entry is the word you asked about, where the entry is for the word it is a form of.
 */
export function lookup(spelled) {
  const dict = book();
  const { own, lemmas } = keysFor(dict, fold(spelled));
  const entries = [
    ...(own === undefined ? [] : entriesAt(dict, own, spelled)),
    ...lemmas.flatMap((key) => entriesAt(dict, key, key).map((entry) => ({ ...entry, form: spelled }))),
  ];
  // Written small, "it" is not information technology and "sat" is no Saturday: a name or an abbreviation comes last,
  // and as the word that this is a form of it does not come at all, unless there is nothing else.
  const name = (entry) => entry.groups && entry.word !== entry.word.toLowerCase() && entry.word !== spelled;
  const small = /^[^\p{L}]*\p{Ll}/u.test(spelled) ? entries.filter((entry) => !name(entry)) : [];
  return small.length ? [...small, ...entries.filter((entry) => name(entry) && !entry.form)] : entries;
}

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

/** The words that hold a sentence together, beside those the packed table marks. WordNet has none of these meanings; "law", which is also a cry, is not one of them. */
const SMALL = new Set(`i me my mine he him his she her hers it its we us our ours they them their theirs thou thee thy thine ye your yours who whom whoever whosoever whatever whatsoever aboard about above across after against
  along amid amidst among amongst around at athwart before behind below beneath beside besides between betwixt beyond by despite down except for from in into
  near nigh notwithstanding o'er of off on out over through throughout till to toward towards under underneath until unto up upon with withal within without
  albeit although and as because but however if lest nevertheless nor or peradventure since than that therefore tho though unless wherefore whereas whether
  ah ha ho lo o oh`.split(/\s+/));
/** What Webster's entry begins with where it means that: "prep.", "pers. pron.", "definite article". */
const HOLDS = /^[a-z .,&]{0,40}\b(?:pron|prep|conj)\.|^(?:in)?definite article/i;
const CRY = /^[a-z .,&]{0,40}\binterj\./i;
const VERBS = new Set('be am is are was were have has had do does did can could may might shall should will would must ought dare need'.split(' '));
/** An entry nobody means: long dead, a note of music, a spelling. */
const SIDE = /^.{0,60}(?:\[Obs|\bobs\. form|\(Mus\.\)|\bWot not|old method of printing|first letter of|pseudonym)/s;
/** In what order Webster's entries of one spelling are read: "thee" is a pronoun before it is a verb of four hundred years ago. */
const rank = (key, [, text, pos]) => (SIDE.test(text) ? 3 : VERBS.has(key) ? (/^.{0,80}(?:auxiliary|\[imp\. Could)/s.test(text) ? 0 : /^(?:v\.|imp\.)/.test(text) ? 1 : 2) : pos.includes('f') ? (/^n\./.test(text) ? 1 : 0) : !SMALL.has(key) ? (CRY.test(text) ? 2.5 : 2) : HOLDS.test(text) || CRY.test(text) && /^(?:o|[ahlo]{2})$/.test(key) ? 0 : CRY.test(text) ? 2 : /^adv\./.test(text) ? .5 : 1);

/**
 * What a word is first of all. "Out" is an adverb before it is a term of baseball; any other word is what it has by far the
 * most meanings as, or a noun: "go" and "see" are verbs, "long" and "old" are adjectives. Verbs are always cut finer. A verb
 * still comes before the only thing a word means as an adjective or adverb: "multiply" is not first of all "in several ways".
 * And what ends as only verbs do is a form of the verb: "dried", "uttering", "lying". So is any other form, "woke", "slept",
 * unless it ends as a plural or a comparison does, or is one of the old plurals.
 */
const ADJECTIVES = new Set(['hale', 'scant', 'weary']);
const PLURAL = /(?:s|er|est|men|feet|geese|teeth|mice|lice|dice|oxen|children|brethren|pence|kine|hosen|shoon|ly|i)$/i;   // and an adverb
const formOf = (word, form) => { const last = form.split(/[-\s]/).pop(), begins = (w) => w.slice(0, 2).toLowerCase().replace('y', 'i'); return /(?:ed|ing)$/i.test(last) ? begins(last) === begins(word) : last === form && last.replace('our', 'or') !== word && last[0].toLowerCase() === word[0].toLowerCase() && !PLURAL.test(last); }; // of "whale-fishing", "fish" and not "whale"
const much = (word, form) => ([kind, { length }]) => (kind === 'n' ? length : kind !== 'v' ? length / 1.5
  : form && formOf(word, form) ? 1e3 : length > 7 ? length / 2.4 : length > 1 && !ADJECTIVES.has(word) ? .8 : 0);

/** Everything kept under one key, each entry signed with where it comes from. */
function entriesAt(dict, key, spelled, form = null) {
  const { wordnet, webster } = dict.meta.sources;
  const nearest = ([a], [b]) => Number(b === spelled) - Number(a === spelled);
  const kept = (dict.find('webster', key) || []).slice().sort((a, b) => rank(key, a) - rank(key, b)), marked = kept.some((e) => e[2].includes('f'));
  const first = (dict.find('words', key) || []).slice().sort(nearest).map(([word, groups]) => ({
    word,
    source: wordnet.name,
    groups: groups.slice().sort((a, b) => (marked || SMALL.has(key) ? Number(b[0] === 'r') - Number(a[0] === 'r') : much(word, form)(b) - much(word, form)(a))).map(([pos, senses, ipa]) => ({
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
  // Webster gives a word an entry for each part of speech: they are read as one, in the book's order.
  const old = [];
  for (const [word, text] of kept) {
    const same = old.find((e) => e.word.toLowerCase() === word.toLowerCase());
    if (same) same.texts.push(text);
    else old.push({ word, source: webster.name, texts: [text] });
  }
  // "may" and "will" are verbs that hold a sentence up before they are a month or a testament, and "he" is no letter.
  const letters = spelled.length > 1 && first[0]?.word === spelled && spelled === spelled.toUpperCase(); // "US", in capitals
  return !letters && (marked || SMALL.has(key) && kept.some((e) => rank(key, e) < 1)) ? [...old, ...first] : [...first, ...old];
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
    ...lemmas.flatMap((key) => entriesAt(dict, key, key, spelled).map((entry) => ({ ...entry, form: spelled }))),
  ];
  // "it" is not information technology, nor is "'Tis", and "sat" is no Saturday: an abbreviation, and to a word written
  // small any name, comes last, and as the word that this is a form of it does not come at all, unless there is nothing else.
  const written = /^[^\p{L}]*\p{Ll}/u.test(spelled) ? /\p{Lu}/u : /\p{L}\p{Lu}|^\p{Lu}\p{L}?$/u;
  const name = (entry) => entry.groups && (entry.word !== spelled && written.test(entry.word) || entry.form && entry.word.length < 2);
  const words = entries.filter((entry) => !name(entry));
  return words.length ? [...words, ...entries.filter((entry) => name(entry) && !entry.form)] : entries;
}

/**
 * A word of the language, which is written all the time without meaning the note of that name. A name the dictionary
 * only knows with a capital (London, Plato), or does not know at all, is nobody else's.
 */
export function ordinary(name) {
  if (/\s/.test(name)) return false;
  const entries = lookup(name);
  const today = entries.filter((e) => e.source === sources().wordnet.name);
  if (today.some((e) => e.word === e.word.toLowerCase())) return true;
  // "it", "or" and "who" are kept today only as initials; the old book has the words.
  return today.every((e) => e.word === e.word.toUpperCase()) && entries.length > today.length;
}

/** Whether the built-in English dictionaries know this solid word (directly or as an inflection). */
export function knowsWord(spelled) {
  const key = fold(spelled);
  if (!key || /[-\s]/.test(key)) return false;
  const dict = book();
  if (has(dict, key)) return true;
  if (formsOf(dict, key).some((base) => has(dict, base))) return true;
  for (const { base, kinds, unless, unlessForm } of guesses(key, false)) {
    if (base === key || (unless && isA(dict, unless, kinds))) continue;
    if (unlessForm && (isA(dict, unlessForm, 'v') || formsOf(dict, unlessForm).length > 0)) continue;
    if (isA(dict, base, kinds, false)) return true;
    if (base.length > 2 && formsOf(dict, base).some((f) => has(dict, f))) return true;
  }
  return false;
}

/** Whether the built-in English dictionaries literally list this hyphenated compound. */
export function knowsHyphenated(spelled) {
  const key = fold(spelled);
  if (!key || !key.includes('-') || /\s/.test(key)) return false;
  return has(book(), key);
}

// The built-in English dictionary (english.bin, packed by scripts/build-dictionary.mjs). It is read from disk at the
// first word looked up, not before, and let go again after ten quiet minutes.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { unpack, unpackAsync } from './packed.mjs';
import { fold } from './fold.mjs';
import { contraction, guesses } from './endings.mjs';
import { afterFrame, inferPos, isProgressiveBe, verbSlot } from './context.mjs';
import { bookDomains, DOMAIN_SENSE_RE, effectiveYear, isAnachronisticSense, isModernSlangSense, isSwearingContext, isVulgarSense } from './era.mjs';
import { borrowIpa, hasUndifferentiatedHeteronymIpa, plainForEntry } from './pronounce.mjs';
import { WEBSTER_EXTRA } from './webster-extra.mjs';

const FILE = new URL('./english.bin', import.meta.url);
const IDLE = 10 * 60 * 1000;
const POS = { n: 'noun', v: 'verb', a: 'adjective', r: 'adverb' };
let held = null;
let warming = null;
let timer = null;

function touchIdle() {
  clearTimeout(timer);
  timer = setTimeout(() => { held = null; }, IDLE);
  timer.unref();
}

function book() {
  held ||= unpack(fs.readFileSync(FILE));
  touchIdle();
  return held;
}

/** Loads and unpacks the built-in English dictionary off the main event loop. */
export async function warmBook() {
  if (held) { touchIdle(); return held; }
  if (!warming) {
    warming = fsp.readFile(FILE)
      .then((buf) => unpackAsync(buf))
      .then((dict) => { held = dict; touchIdle(); return dict; })
      .finally(() => { warming = null; });
  }
  return warming;
}

/** Forgets what was read, as the idle timer does. */
export function release() {
  clearTimeout(timer);
  held = null;
  warming = null;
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

/** True when `key` has no WordNet entry and every Webster entry for it is a bare pointer or wholly obsolete. */
const BARE_POINTER = /^(?:(?:archaic\s+|obs\.?\s*)?(?:imp\.?|p\.\s*p\.?|pl\.?|obs\.?\s*form)(?:\s*&\s*p\.\s*p\.?)?\s+of\s+[A-Z][a-z']+|(?:See|Same as)\s+[A-Z][a-z']+|(?:A\s+)?contr\.?\s+of\s+[A-Z][a-z']+|An?\s+abbreviation\s+of\s+[A-Z][a-z']+|obs\.?$)/i;
const POINTER_TARGET = /\b(?:See|Same as|contr\.?\s+of|abbreviation\s+of|(?:archaic\s+|obs\.?\s*)?(?:imp|p\.\s*p|pl|obs\.?\s*form)\.?(?:\s*&\s*p\.\s*p\.?)?\s+of)\s+([A-Z][a-z']{1,24})\b/g;

function isWebsterOnlyStub(dict, key) {
  if (!key || dict.find('words', key) !== undefined) return false;
  const wb = dict.find('webster', key);
  if (!wb?.length) return false;
  return wb.every(([, text]) => {
    const b = websterBriefFrom(text, { skipObsolete: true });
    if (!b?.definition) return true;
    if (/^see\s+[A-Z][a-z']+,\s*(?:a|an|the)\s+[a-z]{3,}/i.test(b.definition)) return false;
    return BARE_POINTER.test(b.definition.trim()) || b.obsolete || /\bobs\.?\s*(?:imp|p\.\s*p|pl|form)\b/i.test(text.slice(0, 80));
  });
}

function websterPointerTargets(dict, key, depth = 0) {
  if (!key || depth > 1) return [];
  const wb = dict.find('webster', key);
  if (!wb?.length) return [];
  const out = [];
  for (const [, text] of wb) {
    const body = String(text || '').replace(/Etym:\s*\[[^\]]*\]/g, '');
    for (const m of body.matchAll(POINTER_TARGET)) {
      const target = fold(m[1].replace(/'$/, ''));
      if (!target || target === key || !has(dict, target)) continue;
      if (isWebsterOnlyStub(dict, target)) {
        for (const next of websterPointerTargets(dict, target, depth + 1)) {
          if (!out.includes(next)) out.push(next);
        }
      } else if (!out.includes(target)) {
        out.push(target);
      }
    }
  }
  return out;
}

/** The keys to answer for a word: the word itself where it is kept, then the words it is a form of. */
function keysFor(dict, asked, allowCompound = true, oldBook = false) {
  const parts = !has(dict, asked) && contraction(asked);
  if (parts) {
    const kept = parts.filter((key) => has(dict, key));
    return { lemmas: kept, contraction: kept.length > 1 };
  }
  // Quotation marks picked up with a word, or the apostrophe of "the whales' road".
  const bare = asked.replace(/^'+|'+$/g, '') || asked;
  const tries = [asked];
  // A word cut at the end of a line, or written open where the dictionary closes it up ("to-day").
  if (/[- ]/.test(asked)) tries.push(asked.replace(/[- ]/g, ''), asked.replace(/-/g, ' '), asked.replace(/ /g, '-'));
  tries.push(asked.replace(/\.$/, ''), bare);
  const own = tries.find((t) => has(dict, t));
  const word = own ?? bare;
  const ownStub = own !== undefined && isWebsterOnlyStub(dict, own);
  const lemmas = new Set();
  const tryGuesses = (target, known) => {
    for (const { base, kinds, unless, unlessForm } of guesses(target, known, oldBook)) {
      if (base === target || (unless && isA(dict, unless, kinds))) continue;
      if (unlessForm && (isA(dict, unlessForm, 'v') || formsOf(dict, unlessForm).length > 0)) continue;
      if (isA(dict, base, kinds, known)) lemmas.add(base);
      else if (!known && base.length > 2) for (const further of formsOf(dict, base)) lemmas.add(further);
    }
  };
  // When `own` is a wholly obsolete Webster stub (e.g. "seeth" = obs. imp. of Seethe, "pens" = obs. pl. of Penny),
  // resolve living forms and Webster pointer targets so the real word is answered immediately.
  if (ownStub) {
    // Only let explicit archaic-verb overrides ("seeth" -> "see") and regular plural of a living noun ("pens" -> "pen")
    // precede `formsOf`, so "drest"/"tost"/"staves" keep their true lemmas ("dress"/"toss"/"staff").
    if (word === 'seeth') lemmas.add('see');
    if (word === 'pens' && isA(dict, 'pen', 'n', true)) lemmas.add('pen');
    for (const f of formsOf(dict, word)) lemmas.add(f);
    for (const t of websterPointerTargets(dict, own)) lemmas.add(t);
    tryGuesses(word, false);
  } else {
    // Check explicit archaic verb mappings ("shewn" -> "show") before `formsOf` so narrow obsolete stems ("shew") don't shadow them.
    if (own === undefined && /^shew(?:n|ed|ing|s)$/.test(word)) lemmas.add('show');
    // When `asked` is a poetic contraction like "o'er" (which has a Webster stub entry alongside WordNet), follow its target too.
    for (const f of formsOf(dict, word)) lemmas.add(f);
    if (own !== undefined && own === "o'er") for (const t of websterPointerTargets(dict, own)) lemmas.add(t);
    // Preserve dialect trailing apostrophe for "-in'" ("runnin'", "nothin'") before stripping to bare.
    if (own === undefined && asked !== bare && asked.endsWith("in'")) tryGuesses(asked, false);
    tryGuesses(word, own !== undefined);
  }
  // Follow 1 hop if a resolved lemma itself is a bare Webster pointer ("metaphysicks" -> "metaphysic" -> "metaphysics").
  for (const lm of [...lemmas]) {
    if (isWebsterOnlyStub(dict, lm)) {
      for (const target of websterPointerTargets(dict, lm)) lemmas.add(target);
    }
  }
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
        const sub = keysFor(dict, p, false, oldBook);
        return sub.own !== undefined ? [sub.own] : sub.lemmas.slice(0, 1);
      });
      if (resolved.every((r) => r.length > 0)) {
        return { own: undefined, lemmas: [...new Set(resolved.flat())].slice(0, 4), compound: true };
      }
    }
  }
  return { own, lemmas: found, compound: false };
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

/** Explicit register/datedness markers already present in the dictionary text (never invented). */
function senseTag(text) {
  if (!text) return null;
  if (/\[(?:Obs\.|Archaic)\b|\((?:archaic|obsolete|dated)\)|\b(?:archaic|obsolete)\s+(?:word|term|form|sense|imp\.|p\.|past)\b/i.test(text)) return 'dated';
  if (/\[R\.\]|\(rare\)/i.test(text)) return 'rare';
  if (/\[Poetic\]|\(poetic\)/i.test(text)) return 'poetic';
  if (/\[(?:Dial\.|Prov\.\s*Eng\.|Scot\.|Colloq\.)|\((?:dialect|Scottish|Northern England)\)/i.test(text)) return 'dialect';
  return null;
}

const WB_POS_MATCH = {
  noun: /^n\./i,
  verb: /^(?:v\.|imp\.|p\.\s*p\.|archaic\s+imp\.)/i,
  adjective: /^(?:a\.|p\.\s*(?:p\.\s*&\s*)?a\.|p\.\s*pr\.\s*&\s*a\.)/i,
  adverb: /^adv\./i,
};

const OBS_MARK = /\[Obs\.?(?:\s|\]|,|;)/i;
const WB_HEAD_PREFIX = /^(?:p\.\s*p\.\s*&\s*a|p\.\s*pr\.\s*&\s*(?:a|vb\.\s*n)|p\.\s*a|p\.\s*p|p\.\s*pr|v\.\s*t\.\s*&\s*i|v\.\s*t\.\s*or\s+auxiliary|v\.\s*t\.\s*&\s*auxiliary|v\.\s*impers|v\.\s*t|v\.\s*i|n\.\s*pl|n\.?\s*;\s*pl\.[^.\n]*|n\.\s*&\s*v|a\.\s*&\s*n|adv\.\s*&\s*prep|prep\.\s*&\s*adv|n|a|adv|prep|conj|pron|interj)\.(?:\s*(?:&\s*(?:adv|conj|prep|n|v|a)\.))?\s*/i;

/** Parses one Webster 1913 paragraph into its cleaned definition line. */
function cleanWebsterPart(part, nextPart = '') {
  let first = part || '';
  if (nextPart && (/^(?:\d+\.\s*)?(?:\([^)]{1,28}\)\s*\.?\s*)$/.test(first) || /^(?:archaic|imp\.?|p\.\s*p\.?|pl\.?)$/i.test(first))) {
    first = `${first} ${nextPart}`;
  }
  const lines = first.split('\n').map((l) => l.trim()).filter(Boolean);
  let defLine = (lines[0] || '').replace(/^\d+\.\s*/, '');
  if (lines.length > 1 && defLine.length <= 16 && /^(?:archaic|imp\.?|p\.\s*p\.?|pl\.?|\([^)]+\))$/i.test(defLine)) {
    defLine = `${defLine} ${lines[1]}`;
  }
  // Drop stray leading punctuation left after Webster respelling stripping (e.g. ". A contraction of I am."),
  // trailing etymology brackets on short forms (e.g. "imp. of May. Etym: [...]"), and the Gutenberg #29765
  // truncated quote run-on in Webster's entry for "be".
  defLine = defLine
    .replace(/^[.,;:\s]+/, '')
    .replace(/\s*Etym:\s*\[[^\]]*\]\s*$/i, '')
    .replace(/;\s*to have ex\s+To be contents his natural desire\.?\s*Pope\.?$/i, '.')
    .trim();
  return defLine;
}

/** Extracts the leading plain definition verbatim from a Webster 1913 text block, skipping POS/Etym headers.
 *  When `skipObsolete` is true, prefers the first living (non-[Obs.]) sense in the block when one exists. */
function websterBriefFrom(text, { skipObsolete = false, interrogative = false, oldBook = false } = {}) {
  const rawParts = String(text || '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  if (!rawParts.length) return null;
  // Detect Webster POS label from the header line.
  const head = rawParts[0];
  let pos = null;
  if (/^(?:p\.\s*p\.\s*&\s*a|p\.\s*pr\.\s*&\s*a|p\.\s*a)\./i.test(head)) pos = 'adjective';
  else if (/^n\./i.test(head)) pos = 'noun';
  else if (oldBook
    ? /^(?:v\.|imp\.|p\.\s*p\.|archaic\s+imp\.|\d+(?:st|nd|rd|th)\s+(?:&\s*\d+(?:st|nd|rd|th)\s+)?pers\.)/i.test(head)
    : /^(?:v\.|imp\.|p\.\s*p\.|archaic\s+imp\.)/i.test(head)) pos = 'verb';
  else if (/^a\./i.test(head)) pos = 'adjective';
  else if (/^adv\./i.test(head)) pos = 'adverb';
  else if (/^prep\./i.test(head)) pos = 'preposition';
  else if (/^conj\./i.test(head)) pos = 'conjunction';
  else if (/^pron\./i.test(head)) pos = 'pronoun';
  else if (/^interj\./i.test(head)) pos = 'interjection';

  // Skip leading POS + Etym paragraph when followed by sense paragraphs (keep "imp." when followed by "of Dare").
  let parts = rawParts;
  if (parts.length > 1) {
    const p0 = parts[0];
    const isHeaderOnly = /Etym:/i.test(p0)
      || /^(?:p\.\s*p\.\s*&\s*a|p\.\s*pr\.\s*&\s*(?:a|vb\.\s*n)|p\.\s*a|v\.\s*impers|v\.\s*t|v\.\s*i|n\.\s*pl|n|a|adv|prep|conj|interj|pron)\.(?:\s*\([^)]{1,20}\))?$/i.test(p0)
      || (/^(?:v|n|a|adv|prep|conj|interj|pron)\.\s*/i.test(p0) && p0.length < 90 && !/[a-z]{4,};\s*[a-z]{4,}/i.test(p0))
      || (/^imp\.$|^p\.\s*p\.$/i.test(p0) && !/^of\b/i.test(parts[1]));
    if (isHeaderOnly) {
      // Preserve a domain tag like "(Naut.)" attached to a header like "p. p. & a. (Naut.)" when joining onto sense 1.
      const dom = /(\([A-Z][a-z.]{1,14}\))\s*$/.exec(p0)?.[1];
      parts = parts.slice(1);
      if (dom && parts[0] && !parts[0].startsWith('(')) parts[0] = `${dom} ${parts[0]}`;
    }
  }
  // Strip any leading POS + Etym header remaining on the first sense paragraph (e.g. single-paragraph entries like "p. p. & a. (Naut.) Worried...").
  if (parts.length) {
    let first = parts[0] || '';
    const afterEtym = first.replace(/^(?:[a-z.,;&\s]{1,48})?(?:\[[^\]]*\]\s*)?Etym:\s*\[[^\]]*\]\s*/i, '');
    if (afterEtym && afterEtym !== first) first = afterEtym;
    else {
      const stripped = first.replace(WB_HEAD_PREFIX, '');
      if (stripped && !/^of\b/i.test(stripped)) first = stripped;
    }
    parts = [first, ...parts.slice(1)];
  }

  let firstDef = '';
  let livingDef = '';
  let interDef = '';
  for (let i = 0; i < parts.length; i++) {
    if (/^Syn\./i.test(parts[i])) break;
    if (/^Note:/i.test(parts[i])) continue;
    let defLine = cleanWebsterPart(parts[i], parts[i + 1] || '');
    if (!defLine || /^Note:/i.test(defLine)) continue;
    // In old books, if a brief inflection pointer ("archaic imp. & p. p. of Wit, v.") is followed by a short gloss ("Knew."), include it.
    if (oldBook && BARE_POINTER.test(defLine) && parts[i + 1] && !/^(?:Syn|Note|Etym)\b/i.test(parts[i + 1])) {
      const gloss = cleanWebsterPart(parts[i + 1]);
      if (gloss && gloss.length <= 60 && !defLine.endsWith(gloss) && !/\b(?:See|Same as)\b/i.test(gloss)) {
        defLine = `${defLine} ${gloss}`;
      }
    }
    if (interrogative && !interDef && /used interrogatively/i.test(defLine)) interDef = defLine;
    if (!firstDef) firstDef = defLine;
    if (!OBS_MARK.test(defLine) && !livingDef) {
      livingDef = defLine;
      if (!interrogative) break;
    }
    if (!skipObsolete && !interrogative) break;
  }
  const chosen = (interrogative && interDef) ? interDef : (skipObsolete && livingDef ? livingDef : firstDef);
  if (!chosen) return null;
  const obsolete = OBS_MARK.test(chosen);
  const tag = senseTag(chosen) || (!skipObsolete ? senseTag(text.slice(0, 120)) : null);
  return { definition: chosen, pos, tag, obsolete, skippedObsolete: Boolean(skipObsolete && livingDef && firstDef && livingDef !== firstDef) };
}

/** Picks the best Webster 1913 brief for an entry. When `strictPos` is true, only considers texts matching `wantPos`. */
function websterBrief(texts, wantPos = null, strictPos = false, { skipObsolete = false, interrogative = false, oldBook = false } = {}) {
  if (!texts?.length) return null;
  const matcher = wantPos && WB_POS_MATCH[wantPos];
  const ordered = matcher
    ? (strictPos ? texts.filter((t) => matcher.test(t.trim())) : [...texts.filter((t) => matcher.test(t.trim())), ...texts.filter((t) => !matcher.test(t.trim()))])
    : texts;
  let fallbackObs = null;
  for (const t of ordered) {
    const b = websterBriefFrom(t, { skipObsolete, interrogative, oldBook });
    if (!b?.definition) continue;
    if (skipObsolete && b.obsolete) {
      if (!fallbackObs) fallbackObs = b;
      continue;
    }
    return b;
  }
  return fallbackObs;
}

const STOP = new Set(`a an the of to in on at by for with from as is are was were be been being or and not that which who whose it its this these those one any some such having made used into over under about naturally
  will would shall should can could may might must do does did have has had they them their our your her him his you she me us we my thy thee thou ye
  good great more most very much many all well also then than only just even still here there when where what how now ever never before after between through without upon every each other same little long first last own
  make take took give gave come came time like way man men day thing things part place`.split(/\s+/));
const stemWord = (w) => w.replace(/(?:ing|ed|es|s|ly)$/, '');
const contentList = (s) => String(s || '').replace(/^\([^)]+\)\s*/, '').toLowerCase().replace(/[^a-z]+/g, ' ').trim().split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));

/** True when Webster's 1913 first sense carries a genuinely distinct meaning from WordNet's first sense. */
function differsFrom(wbDef, wnDef) {
  if (!wbDef || !wnDef) return false;
  // Allow "See Leech, a physician. [Obs.]" (which carries a real gloss after the comma), but skip bare pointers ("See Dare, v. i.").
  if (/^see\s+[A-Z][a-z']+,\s*(?:a|an|the)\s+[a-z]{3,}/i.test(wbDef)) return true;
  if (/^(?:see |same as |(?:a\s+)?contr\.?\s+of |an?\s+abbreviation\s+of |(?:archaic\s+|obs\.?\s*)?(?:imp|p\.\s*p|pl|obs\.?\s*form)\.?\s+of )/i.test(wbDef)) return false;
  const aList = contentList(wbDef), bList = contentList(wnDef);
  if (aList.length < 1 || bList.length < 1) return false;
  // Same leading head noun/concept (e.g. "air moving..." vs "Air naturally in motion...") is a paraphrase, not a distinct sense.
  if (stemWord(aList[0]) === stemWord(bList[0])) return false;
  const a = new Set(aList.map(stemWord)), b = new Set(bList.map(stemWord));
  let shared = 0;
  for (const w of a) if (b.has(w)) shared += 1;
  if (shared >= 2) return false;
  if (Math.min(a.size, b.size) <= 4) return shared === 0;
  return (shared / Math.min(a.size, b.size)) < 0.25;
}

const SENSE_DOMAINS = [
  [new Set('ship ships sea seas ocean oceans whale whales whaler boat vessel mast deck sail sails sailing captain crew wind harbor anchor cannon port stern bow helm keel splash swim tail spout harpoon blubber breach tide'.split(' ')),
    new Set('ship vessel boat sail nautical wind water marine sea cetacean whale tail lobe'.split(' '))],
  [new Set('myrrh perfume incense scent smell fragrance aroma odor flowers rose spice spices'.split(' ')),
    new Set('odor odorous scent smell fragrant aromatic'.split(' '))],
  [new Set('fish shark whale sea ocean catch net hook fishing'.split(' ')),
    new Set('fish marine atlantic arctic ocean sea'.split(' '))],
  [new Set('fast rope cord chain tie tied bound knot hands secure'.split(' ')),
    new Set('bind rope cord chain tie fasten'.split(' '))],
  [new Set('word words term terms grammar speech phrase sentence language tongue'.split(' ')),
    new Set('word words grammar ungrammatical language speech'.split(' '))],
  [new Set('weakness faint exhaustion fatigue fever illness disease sank weary tired pain palpitation bed tumult sleep'.split(' ')),
    new Set('energy exhaustion weakness sluggishness fatigue vitality feebleness'.split(' '))],
  [new Set('disease malady cure heal physician doctor remedy thirst blood phlegm bile fluid fluids'.split(' ')),
    new Set('medicine healing medical fluids liquid body'.split(' '))],
  [new Set('herd crowd multitude mob people masses'.split(' ')),
    new Set('masses people populace plebeian'.split(' '))],
  [new Set('eyes gaze look glance inquiry inquiries question wonder child mind search'.split(' ')),
    new Set('investigate learn inquisitive'.split(' '))],
  [new Set('truth proof evidence trace track inlet solve mystery hint'.split(' ')),
    new Set('evidence solve validity demonstrate'.split(' '))],
  [new Set('driving calm melancholy gloom anger spite mood temper spirits soul despair'.split(' ')),
    new Set('anger resentful melancholy hypochondria mood'.split(' '))],
];

const NAUTICAL_DEF_GUARD = /\(nautical\)|\b(?:ship|ships|vessel|vessels|boat|boats|sail|sails|sailing|rigging|mast|masts|spar|spars|water\s+transportation|navigation|into\s+the\s+wind|before\s+the\s+wind|wind\s+is\s+used|ocean|sea|cetacean|whale|anchor|harbor|harbour|stern|prow|deck|hull|helm|rudder|dock|wharf|warship|smokestack)\b/i;

// Expanded historical domain cues used only for pre-1950 books.
// Each row is [triggers, targets, senseGuardRe?, isNautical?]: triggers must belong to the trade itself
// (never everyday words like "square", "speech", "wood", "seeds", "yard", "splash", "waves", "army"),
// and targets only score on definitions that genuinely belong to that trade.
const OLD_SENSE_DOMAINS = [
  [new Set('ship ships sea seas ocean oceans whale whales whaler whaling boat boats vessel vessels mast masts deck decks sail sails sailing captain crew harbor harbour anchor anchored stern prow helm keel harpoon blubber tide admiral bark frigate schooner brig galleon steamer bowsprit hawser cleat deadeye headwind starboard larboard squall rigging amidships mainsail jib gaff spar spars leeward windward halyard shroud shrouds yardarm forecastle quarterdeck mizzen topsail gunwale bulwark tiller rudder binnacle capstan scuppers bilge ballast fathom helmsman boatswain mariner seaman seamen hull poop aft abaft aloft hove careen careened caulked mooring quay wharf voyage voyages afloat adrift weather-sheet main-sheet fore-sheet ship-yard sea-fight'.split(' ')),
    new Set('ship vessel boat sail sails nautical marine sea cetacean whale tail lobe stern rigging mast spar water wind'.split(' ')),
    NAUTICAL_DEF_GUARD, true],
  [new Set('crow crowed crowing hen hens fowl fowls poultry barnyard rooster farmyard'.split(' ')),
    new Set('bird chicken fowl rooster poultry'.split(' ')),
    /\b(?:bird|chicken|fowl|rooster|poultry|hen)\b/i],
  [new Set('proclaim proclaimed announcement announcements herald summons edict'.split(' ')),
    new Set('announcements proclaim herald'.split(' ')),
    /\b(?:announcements?|proclaim|herald)\b/i],
  [new Set('myrrh perfume incense scent smell fragrance aroma odor flowers rose roses spice spices'.split(' ')),
    new Set('odor odorous scent smell fragrant aromatic'.split(' ')),
    /\b(?:odor|odorous|scent|smell|fragrant|aromatic)\b/i],
  [new Set('fish shark whale whaler catch net hook fishing splash swim spout breach'.split(' ')),
    new Set('fish marine cetacean whale tail lobe'.split(' ')),
    /\b(?:fish|marine|cetacean|whale|shark|aquatic)\b/i],
  [new Set('rope cord chain tie tied bound knot hawser cleat'.split(' ')),
    new Set('bind rope cord chain tie fasten'.split(' '))],
  [new Set('grammar phrase sentence language linguistics'.split(' ')),
    new Set('grammar ungrammatical linguistic language'.split(' '))],
  [new Set('weakness faint exhaustion fatigue fever illness disease weary tired palpitation'.split(' ')),
    new Set('energy exhaustion weakness sluggishness fatigue vitality feebleness'.split(' ')),
    /\b(?:exhaustion|weakness|sluggishness|fatigue|vitality|feebleness|energy)\b/i],
  [new Set('malady physician doctor remedy cure heal phlegm bile'.split(' ')),
    new Set('medicine healing medical physician'.split(' ')),
    /\b(?:medicine|healing|medical|physician|remedy|disease|malady)\b/i],
  [new Set('multitude mob populace throng'.split(' ')),
    new Set('populace plebeian multitude'.split(' '))],
  [new Set('eyes gaze look glance inquiry inquiries inquisitive question wonder search'.split(' ')),
    new Set('investigate inquisitive'.split(' '))],
  [new Set('truth proof evidence mystery'.split(' ')),
    new Set('evidence validity demonstrate'.split(' '))],
  [new Set('driving calm vent melancholy gloom anger spite mood temper despair hypochondria wrath resentment'.split(' ')),
    new Set('anger resentful melancholy hypochondria mood spite'.split(' ')),
    /\b(?:anger|resentful|melancholy|hypochondria|mood|spite|peevish|irritable)\b/i],
  [new Set('funeral grave corpse coffin tomb burial mourn mourning'.split(' ')),
    new Set('burial corpse coffin grave funeral'.split(' '))],
  [new Set('friar monk abbey monastery priest nun cloister'.split(' ')),
    new Set('religious attire monk friar monastery'.split(' '))],
  [new Set('carpenter carpentry joiner rafter joist woodworking'.split(' ')),
    new Set('carpenter carpentry woodworking'.split(' '))],
  [new Set('coach stagecoach coachman harness horses'.split(' ')),
    new Set('coach stagecoach horse-drawn carriage'.split(' '))],
  [new Set('ploughed plowed furrows furrow sow sowing harvest'.split(' ')),
    new Set('sow furrow tillage cultivation'.split(' '))],
  [new Set('skillet oven bake baking saucepan cauldron'.split(' ')),
    new Set('cooking baking batter pastry flour'.split(' '))],
  [new Set('legion battalion rampart siege battlefield artillery cannonade combat'.split(' ')),
    new Set('warfare siege weapon battlefield artillery'.split(' '))],
];

// Broad everyday substance, body, place, abstract, and modifier words that appear incidentally inside
// specialized definitions (e.g. "column of wood", "broad side of a ship", "cement and water", "formal expression").
// A single hit on one of these words alone must never promote a rare or technical sense over sense 0.
const GENERIC_CONTEXT_WORDS = new Set(
  ('wood water wind stone iron steel metal glass paper cloth sand ground fire light dark air heat cold rain snow wave waves '
  + 'plant animal human person body blood heart head hand hands face eyes voice speech word words name work mind life death world '
  + 'house room wall door floor roof land tree trees field fields road street river mountain forest garden horse '
  + 'gold silver copper brass lead money price trade office order power force form line side point area space region surface public formal '
  + 'broad wide narrow thick thin deep high tall short small large heavy hard soft open clear plain bright sharp round flat straight strong weak '
  + 'full empty free whole single double common general special natural simple certain various similar different young early present former '
  + 'upper lower inner outer front chief main major minor fine poor rich pure true real right wrong fast slow quick quiet sweet bitter fresh '
  + 'green white black red blue gray grey brown yellow golden wooden distant remote close near back left dead alive living local national modern '
  + 'ancient private social moral mental physical active fixed solid liquid loose tight rough smooth clean dirty warm cool mild wild fierce calm '
  + 'still silent sudden rapid brief huge vast tiny mere bare strange familiar usual ordinary regular proper direct exact equal ready able likely '
  + 'bound broken fallen rising falling moving running standing lying sitting passing coming going turning holding keeping giving taking making '
  + 'seeing looking feeling working calling bearing drawing setting putting getting').split(' '),
);

const NON_CONTENT_CONTEXT = new Set(
  ('something anything nothing everything someone anyone everyone somebody anybody nobody everybody '
  + 'another either neither several certain various whether however rather quite almost enough '
  + 'against toward towards beyond within without during since until among across along around '
  + 'behind below beneath beside between inside outside instead though although because while '
  + 'whose whom their there where these those being having doing going become became becomes '
  + 'member members').split(' '),
);
// Non-primary senses that explicitly belong to a nautical/ship trade must never lead unless the sentence names that trade.
const STRICT_NAUTICAL_SENSE_RE = /\(nautical\)|\b(?:of a ship|on a ship|of a vessel|a sailing ship|sail before the wind|decks of a ship|side of a ship|stern of a ship|bow of a ship|turn into the wind)\b/i;

const TO_VERB_DEF = /\b(?:have in mind as a purpose|intend or have as a purpose|propose or intend|reach a decision|forget to do something|make believe with the intent to deceive)\b/i;
const TO_VERB_EX = /\b(?:not |never )?to [a-z]{2,}\b/i;
const THAT_CLAUSE_EX = /\b[a-z]{3,}\s+that\s+[a-z]{2,}\b/i;

/** Promotes a verb sense when the grammatical complement after the verb clearly selects it
 *  (to + verb, to + person, person + to + verb, person + bare verb, person + that, that + clause, reflexive, person object). */
function matchVerbComplement(senses, after, hasPos) {
  const frame = afterFrame(after, hasPos);
  if (!frame || frame === 'thing') return false;

  const score = (s) => {
    const def = s.definition || '';
    const exs = s.examples || [];
    if (frame === 'to-verb') {
      if (TO_VERB_DEF.test(def)) return 4;
      if (/\b(?:intend|purpose|decide|resolve|remember|forget|fail|pretend|feign)\b/i.test(def) && exs.some((x) => TO_VERB_EX.test(x))) return 3;
      if (exs.some((x) => TO_VERB_EX.test(x)) && !/\bproposal\b/i.test(def)) return 2;
      return 0;
    }
    if (frame === 'to-person') {
      if (/\bask \(someone\) to marry\b/i.test(def)) return 4;
      if (/\b(?:make known|disclose|reveal)\b/i.test(def)) return 4;
      if (/\bmarry\b/i.test(def) && exs.some((x) => /\bto\s+(?:the\s+|a\s+)?(?:man|woman|me|him|us|them|you)\b/i.test(x))) return 3;
      return 0;
    }
    if (frame === 'person-to-verb') {
      if (/\b(?:consent to, give permission|permit)\b/i.test(def) && exs.some((x) => /\b(?:me|him|us|them|you|son|daughter|someone)\s+to\s+[a-z]{2,}\b/i.test(x))) return 4;
      if (/\b(?:ask for or request earnestly|ask someone)\b/i.test(def)) return 4;
      return 0;
    }
    if (frame === 'person-bare-verb') {
      if (/\b(?:ask for or request earnestly|ask someone|command|order|direct)\b/i.test(def)) return 4;
      if (/\b(?:consent to, give permission|permit)\b/i.test(def)) return 3;
      return 0;
    }
    if (frame === 'reflexive') {
      if (/\b(?:behave|conduct|comport|reflexive)\b/i.test(def)) return 4;
      return 0;
    }
    if (frame === 'person-that') {
      if (/\b(?:emotional or cognitive impact|impress|convince|assure|inform)\b/i.test(def)) return 4;
      return 0;
    }
    if (frame === 'that-clause') {
      if (/\b(?:logical consequence|make mention of|judge or regard)\b/i.test(def)) return 4;
      if (exs.some((x) => THAT_CLAUSE_EX.test(x))) return 3;
      return 0;
    }
    if (frame === 'person') {
      if (/\bintend to refer to\b/i.test(def)) return 4;
      return 0;
    }
    return 0;
  };

  const scores = senses.map(score);
  let bestIdx = 0;
  for (let i = 1; i < scores.length; i++) if (scores[i] > scores[bestIdx]) bestIdx = i;
  if (bestIdx > 0 && scores[bestIdx] > scores[0] && scores[bestIdx] >= 3) {
    const [picked] = senses.splice(bestIdx, 1);
    senses.unshift(picked);
    return true;
  }
  return scores[0] >= 3;
}

const SWEAR_DEF_RE = /\b(?:profane or obscene expression|utter obscenities or profanities)\b/i;

/**
 * Re-orders senses for pre-1950 books using the dictionary's own register and era marks:
 * - A sense marked vulgar/obscene/profane NEVER leads before 1950 when any non-vulgar sense exists,
 *   unless the word is "oath", "curse", "expletive", or "swearing" in a sentence about swearing.
 * - Modern slang/informal senses and era-anachronistic tech/aviation/sports/drug senses are demoted
 *   below living historical senses unless the surrounding sentence mentions that modern domain.
 * - Book-wide domains never reorder senses here (they only break ties when the sentence itself points there).
 */
function orderOldBookSenses(senses, era, ctxText = '', { allowSwearing = false } = {}) {
  if (!senses || senses.length <= 1 || era == null || era > 1950) return;
  const isBlockedVulgar = (def) => isVulgarSense(def) && !(allowSwearing && SWEAR_DEF_RE.test(def || ''));
  const rankSense = (s) => {
    const def = s.definition || '';
    if (isBlockedVulgar(def)) return 3;
    if (isAnachronisticSense(def, era, ctxText)) return 2;
    if (isModernSlangSense(def)) return 2;
    return 0;
  };
  const hasNormal = senses.some((s) => rankSense(s) === 0);
  if (!hasNormal) {
    const nonVulgar = senses.filter((s) => !isBlockedVulgar(s.definition));
    if (nonVulgar.length && isBlockedVulgar(senses[0].definition)) {
      const vulgar = senses.filter((s) => isBlockedVulgar(s.definition));
      senses.splice(0, senses.length, ...nonVulgar, ...vulgar);
    }
    return;
  }
  const tagged = senses.map((s, idx) => ({ s, idx, tier: rankSense(s) }));
  tagged.sort((a, b) => (a.tier !== b.tier ? a.tier - b.tier : a.idx - b.idx));
  senses.splice(0, senses.length, ...tagged.map((x) => x.s));
}

// Common everyday body-part, measure, and basic words whose plain primary sense must never be displaced
// merely by a broad background domain word (like "sailor", "sea", "board", "army") in the sentence.
const EVERYDAY_PLAIN_WORDS = new Set(
  'head hand lip lips eye eyes ear arm leg foot feet finger face neck heart blood bone skin hair tail belly mouth nose back top yard yards mile inch footstep step point carry bridge opening name cut draw sleep night form dome passage tender tenderness flash flashes axis perch grenadier blow'.split(' '),
);
const DOMAIN_TAG_RE = /^\((?:nautical|medicine|anatomy|pathology|physiology|military|law|architecture|construction|engineering|linguistics|grammar|printing|sports|baseball|football|golf|tennis|slang|botany|zoology|biology|geology|chemistry|physics|mathematics|finance|commerce|music|heraldry|forestry|mining|agriculture|horticulture|theater|astronomy|psychology|philosophy|theology)\)/i;

/** Absolute post-check: before 1950, a vulgar sense never leads if any non-vulgar sense exists (except swearing words in swearing context). */
function enforcePre1950VulgarGuard(senses, era, { allowSwearing = false } = {}) {
  if (!senses || senses.length <= 1 || era == null || era > 1950) return;
  const isBlockedVulgar = (def) => isVulgarSense(def) && !(allowSwearing && SWEAR_DEF_RE.test(def || ''));
  if (!isBlockedVulgar(senses[0]?.definition)) return;
  const idx = senses.findIndex((s) => !isBlockedVulgar(s.definition));
  if (idx > 0) {
    const [safe] = senses.splice(idx, 1);
    senses.unshift(safe);
  }
}

/** Promotes a sense in `senses` when verb complement grammar, collocations, nearby words, or their field clearly match it.
 *  The sentence decides first; in pre-1950 books, age-only preferences apply only when the sentence leaves the choice open. */
function matchSense(senses, word, before, after, pos = null, hasPos = null, year = null, form = null, domains = null, { allowSwearing = false, status = null } = {}) {
  if (!senses || senses.length <= 1) return false;
  if (pos === 'verb' && after && hasPos && matchVerbComplement(senses, after, hasPos)) {
    if (status) status.sentenceDecided = true;
    return true;
  }
  const self = fold(word).replace(/'s$|s'$/, '');
  const formFold = fold(form || word);
  const oldBook = year != null && year <= 1950;
  const cleanBefore = String(before || '').split(/[.!?;:\u2014\u2013\n]/).pop() || '';
  const cleanAfter = String(after || '').split(/[.!?;:\u2014\u2013\n]/)[0] || '';
  const beforeWords = (cleanBefore.toLowerCase().match(/[a-z]{2,}/g) || []);
  const afterWords = (cleanAfter.toLowerCase().match(/[a-z]{2,}/g) || []);
  const compoundWords = oldBook
    ? [
        ...(cleanBefore.toLowerCase().match(/[a-z]{2,}-[a-z]{2,}(?:-[a-z]{2,})*/g) || []).slice(-4),
        ...(cleanAfter.toLowerCase().match(/[a-z]{2,}-[a-z]{2,}(?:-[a-z]{2,})*/g) || []).slice(0, 4),
      ]
    : [];
  const sentBefore = String(before || '').split(/[.!?\n]/).pop() || '';
  const sentAfter = String(after || '').split(/[.!?\n]/)[0] || '';
  const near = [...beforeWords.filter((w) => w.length >= 3).slice(-8), ...afterWords.filter((w) => w.length >= 3).slice(0, 8)]
    .filter((w) => !STOP.has(w) && w !== self);
  const nextWord = afterWords[0] || '';
  const prevWord = beforeWords.at(-1) || '';
  const nearSet = new Set(near);
  const triggerNear = oldBook ? [...near, ...compoundWords] : near;

  // High-confidence structural collocations & literary-era sense cues (always choosing an existing dictionary sense).
  const promoteMatching = (re, markTag = null, bySentence = true) => {
    const idx = senses.findIndex((s) => re.test(s.definition || ''));
    if (idx < 0) return false;
    if (markTag && !senses[idx].tag) senses[idx].tag = markTag;
    if (idx > 0) {
      const [picked] = senses.splice(idx, 1);
      senses.unshift(picked);
    }
    if (bySentence && status) status.sentenceDecided = true;
    return true;
  };
  if (oldBook && allowSwearing) {
    if (promoteMatching(SWEAR_DEF_RE)) return true;
  }
  if (self === 'want' && pos === 'noun' && nextWord === 'of') {
    if (promoteMatching(/needing something that is absent|lack/i)) return true;
  }
  if (self === 'fond' && pos === 'adjective' && (nearSet.has('fancy') || nearSet.has('hope') || nearSet.has('hopes') || nearSet.has('dream') || nearSet.has('dreams') || nearSet.has('illusion') || nearSet.has('delusion') || nearSet.has('folly'))) {
    if (promoteMatching(/absurd or silly/i, 'dated')) return true;
  }
  if (self === 'bereft' && pos === 'adjective' && (nextWord === 'of' || beforeWords.includes('of'))) {
    if (promoteMatching(/loss or deprivation/i)) return true;
  }
  if (self === 'staff' && pos === 'noun' && formFold === 'staves') {
    if (promoteMatching(/strong rod or stick/i)) return true;
  }
  if (self === 'anon' && pos === 'adverb' && !(beforeWords.at(-2) === 'ever' && prevWord === 'and')) {
    if (promoteMatching(/in a little while/i, 'dated')) return true;
  }
  if (self === 'lassitude' && pos === 'noun' && !nearSet.has('sleeping') && !nearSet.has('sickness') && !nearSet.has('comatose')) {
    if (promoteMatching(/lack of interest or energy/i)) return true;
  }
  if (self === 'indifferent' && pos === 'adjective' && (nearSet.has('actions') || nearSet.has('action') || nearSet.has('matters') || nearSet.has('matter') || nearSet.has('things') || nearSet.has('evil'))) {
    if (promoteMatching(/lacking importance|not mattering/i)) return true;
  }
  if (self === 'spleen' && pos === 'noun' && (nearSet.has('driving') || nearSet.has('regulating') || nearSet.has('melancholy') || nearSet.has('gloom') || (oldBook && (nearSet.has('calm') || nearSet.has('vent') || nearSet.has('anger') || nearSet.has('spite') || nearSet.has('mood') || nearSet.has('temper'))))) {
    if (promoteMatching(/resentful anger/i)) return true;
  }
  if (oldBook) {
    if (self === 'heave' && pos === 'verb' && (formFold === 'hove' || formFold === 'hove-to' || formFold === 'heave-to' || nearSet.has('hull') || nearSet.has('vessel') || nearSet.has('ship') || nearSet.has('sail'))) {
      if (promoteMatching(/move or cause to move/i) || promoteMatching(/lift or elevate/i)) return true;
    }
    if (self === 'founder' && pos === 'noun' && nextWord === 'of') {
      if (promoteMatching(/person who founds|establishes/i)) return true;
    }
    if (self === 'repair' && pos === 'verb' && nextWord === 'to') {
      if (promoteMatching(/move, travel, or proceed/i)) return true;
    }
    if (self === 'attend' && pos === 'verb' && (!nextWord || nextWord === 'here' || nextWord === 'to' || nextWord === 'unto')) {
      if (promoteMatching(/give heed/i)) return true;
    }
    if ((self === 'humor' || self === 'humour') && pos === 'noun') {
      if (nearSet.has('thirst') || nearSet.has('blood') || nearSet.has('bile') || nearSet.has('phlegm') || nearSet.has('body')) {
        if (promoteMatching(/four fluids|liquid parts of the body/i, 'dated')) return true;
      }
      if (prevWord === 'good' || prevWord === 'ill' || prevWord === 'bad' || nearSet.has('temper') || nearSet.has('hilarity') || nearSet.has('mood')) {
        if (promoteMatching(/state of feeling/i)) return true;
      }
    }
    if (self === 'fancy' && pos === 'noun' && (/\b(?:take|takes|took|taken|taking)\s+(?:a|my|his|her|their|your|our)\s*$/i.test(cleanBefore) || (/\b(?:take|takes|took|taken|taking)\s+a\s+[a-z]+\s*$/i.test(cleanBefore) && nextWord === 'to'))) {
      if (promoteMatching(/predisposition to like/i)) return true;
    }
    if (self === 'running' && pos === 'noun') {
      const runObj = /^of\s+(?:(?:the|a|an|this|that|my|his|her|our|their)\s+)?(?:[a-z]+\s+)?(?:business|farm|house|household|inn|shop|store|office|company|companies|estate|mill|factory|government|affairs|establishment|school|college|hotel|bank|railway|railroad|enterprise|kitchen|tavern|mine|works)(?=$|[\s,.;:!?\u2014\u2013)])(?:\s+([a-z]+))?/i.exec(cleanAfter.trimStart());
      if (runObj) {
        const tail = (runObj[1] || '').toLowerCase();
        const nonCompoundTail = !tail
          || STOP.has(tail)
          || NON_CONTENT_CONTEXT.has(tail)
          || (tail.length > 4 && (tail.endsWith('ly') || tail.endsWith('ed')))
          || /^(?:as|while|when|where|now|then|better|best|worse|worst|well|soon|still|yet|already|always|never|often|daily|today|alone|itself|himself|herself|themselves|myself|yourself|ourselves|wore|took|fell|kept|cost|costs|left|gave|made|requires|required|demands|demanded|seemed|proved|became|grew|grows|went|goes|came|comes|began|begins|ended|ends|remained|remains|continued|continues|needed|needs|meant|means|brought|brings|wears|takes|falls|keeps|leaves|gives|makes|was|were|is|are|has|had|have|will|would|can|could|must|shall|should|may|might|in|at|on|for|with|by|from|to|and|or|but|that|which|before|after|since|until|till|during|without|within|through|throughout|across|around|under|over|about|between|among|against|towards?|beyond|despite|except)$/.test(tail);
        const isNounCompoundTail = !nonCompoundTail
          && Boolean(hasPos && (hasPos(tail, 'n') || (tail.endsWith('s') && hasPos(tail.slice(0, -1), 'n'))));
        if (!isNounCompoundTail && promoteMatching(/administering or being in charge/i)) return true;
      }
    }
    if (self === 'dole' && pos === 'noun' && (nearSet.has('charity') || nearSet.has('parish') || nearSet.has('alms') || nearSet.has('bread') || nearSet.has('coals') || nearSet.has('poor'))) {
      if (promoteMatching(/charitably given/i)) return true;
    }
    if (self === 'base' && pos === 'adjective' && year <= 1850 && (nearSet.has('birth') || nearSet.has('station') || nearSet.has('servile') || nearSet.has('noble') || nearSet.has('blood'))) {
      if (promoteMatching(/low birth or station/i, 'dated')) return true;
    }
    if (self === 'host' && pos === 'noun' && year <= 1850 && (nearSet.has('armed') || nearSet.has('angels') || nearSet.has('army') || nearSet.has('marched') || nearSet.has('battle') || nearSet.has('heaven') || nearSet.has('rebel'))) {
      if (promoteMatching(/archaic terms for army|vast multitude/i, 'dated')) return true;
    }
    if (self === 'list' && pos === 'noun' && (nearSet.has('starboard') || nearSet.has('larboard') || nearSet.has('vessel') || nearSet.has('ship') || nearSet.has('heel') || nearSet.has('tilt') || nearSet.has('port'))) {
      if (promoteMatching(/departs from the vertical|tilt|lean/i)) return true;
    }
    if (self === 'main' && pos === 'noun' && (nearSet.has('rolling') || nearSet.has('ocean') || nearSet.has('sea') || nearSet.has('sail') || nearSet.has('ship') || nearSet.has('land') || nearSet.has('waves'))) {
      if (promoteMatching(/any very large body of.*water|ocean/i)) return true;
    }
    if (self === 'apology' && pos === 'noun' && year <= 1900 && (nearSet.has('defence') || nearSet.has('defense') || nearSet.has('faith') || nearSet.has('christian') || nearSet.has('learned') || nearSet.has('wrote') || nearSet.has('written'))) {
      if (promoteMatching(/formal written defense/i)) return true;
    }
    if (self === 'address' && pos === 'noun' && (nearSet.has('delivered') || nearSet.has('deliver') || nearSet.has('stirring') || nearSet.has('speech') || nearSet.has('citizens') || nearSet.has('audience') || nearSet.has('senate') || nearSet.has('assembly'))) {
      if (promoteMatching(/spoken communication|speech/i)) return true;
    }
    if (self === 'nice' && pos === 'adjective' && year <= 1850 && (nearSet.has('distinction') || nearSet.has('point') || nearSet.has('judgment') || nearSet.has('sense') || nearSet.has('discernment') || nearSet.has('question') || nearSet.has('law'))) {
      if (promoteMatching(/delicacy and skill|fastidious/i, 'dated')) return true;
    }
    if (self === 'check' && pos === 'verb' && (nearSet.has('hospitality') || nearSet.has('affection') || nearSet.has('passion') || nearSet.has('pride') || nearSet.has('anger') || nearSet.has('ambition') || nearSet.has('advance') || nearSet.has('folly'))) {
      if (promoteMatching(/hold in restraint|lessen the intensity/i)) return true;
    }
    if (self === 'wax' && pos === 'verb' && nextWord && hasPos && hasPos(nextWord, 'a')) {
      if (promoteMatching(/go up or advance|increase in phase/i)) return true;
    }
    if (self === 'deuce' && pos === 'noun' && ((/\ba\s*$/i.test(cleanBefore) && nextWord === 'of') || (prevWord === 'the' && /^(?:what|who|where|how|why)$/.test(beforeWords.at(-2) || '')))) {
      if (promoteMatching(/exclamations?/i)) return true;
    }
    if (self === 'crier' && pos === 'noun' && (prevWord === 'town' || nearSet.has('bell') || nearSet.has('proclaim') || nearSet.has('announcements') || nearSet.has('herald'))) {
      if (promoteMatching(/official who made public announcements|proclaim/i)) return true;
    }
    if (self === 'lash' && pos === 'verb' && (nextWord === 'fast' || nearSet.has('rope') || nearSet.has('cord') || nearSet.has('mast') || nearSet.has('spar'))) {
      if (promoteMatching(/bind with a rope|fasten|tie/i)) return true;
    }
  } else {
    if (self === 'heave' && pos === 'verb' && (formFold === 'hove' || nearSet.has('hull') || nearSet.has('vessel') || nearSet.has('ship'))) {
      if (promoteMatching(/lift or elevate|move or cause to move/i)) return true;
    }
    if (self === 'humour' && pos === 'noun' && (nearSet.has('thirst') || nearSet.has('blood') || nearSet.has('bile') || nearSet.has('phlegm') || nearSet.has('body'))) {
      if (promoteMatching(/four fluids|liquid parts of the body/i, 'dated')) return true;
    }
  }
  if (self === 'see' && pos === 'verb' && /^(?:what|who|whom|which|how|why|where|when|whether|if|that)$/.test(nextWord)) {
    if (promoteMatching(/perceive by sight|perceive \(an idea/i)) return true;
  }
  if (self === 'cleave' && pos === 'verb' && nextWord === 'to') {
    if (promoteMatching(/stick or hold together/i)) return true;
  }
  if (self === 'bound' && pos === 'adjective' && (nextWord === 'for' || nextWord === 'on' || beforeWords.some((w) => /^(?:whither|where|homeward|eastward|westward|northward|southward|outward|inward|seaward|landward|upward|downward)$/.test(w)))) {
    if (promoteMatching(/headed or intending to head/i)) return true;
  }

  // Age-only period preferences: applied ONLY when the surrounding sentence leaves the sense open.
  const applyAgeFallback = () => {
    if (!oldBook) return false;
    if (self === 'awful' && pos === 'adjective' && year <= 1920) {
      if (promoteMatching(/causing fear or dread or terror|inspiring awe/i, 'dated', false)) return true;
    }
    if (self === 'poop' && pos === 'noun') {
      if (promoteMatching(/rear part of a ship/i, null, false)) return true;
    }
    if (self === 'coffer' && pos === 'noun' && !nearSet.has('ceiling') && !nearSet.has('dome') && !nearSet.has('panel') && !nearSet.has('vault') && !nearSet.has('arch')) {
      if (promoteMatching(/chest.*valuables|storing valuables/i, null, false)) return true;
    }
    if (self === 'founder' && pos === 'noun' && !nearSet.has('horse') && !nearSet.has('hoof') && !nearSet.has('laminitis')) {
      if (promoteMatching(/person who founds|establishes/i, null, false)) return true;
    }
    if (self === 'wit' && pos === 'noun' && year <= 1850 && !nearSet.has('joke') && !nearSet.has('jokes') && !nearSet.has('laughter') && !nearSet.has('laugh') && !nearSet.has('funny')) {
      if (promoteMatching(/mental ability/i, null, false)) return true;
    }
    if (self === 'base' && pos === 'noun' && year <= 1900 && !nearSet.has('military') && !nearSet.has('army') && !nearSet.has('troops') && !nearSet.has('soldiers') && !nearSet.has('camp')) {
      if (promoteMatching(/lowest support|bottom or lowest/i, null, false)) return true;
    }
    if (self === 'bounty' && pos === 'noun' && year <= 1900 && !nearSet.has('criminal') && !nearSet.has('reward') && !nearSet.has('government') && !nearSet.has('capture') && !nearSet.has('kill') && !nearSet.has('pay') && !nearSet.has('paid') && !nearSet.has('money') && !nearSet.has('whalemen')) {
      if (promoteMatching(/generosity|willingness to give freely/i, null, false)) return true;
    }
    if (self === 'fancy' && pos === 'noun' && year <= 1900) {
      if (promoteMatching(/imagination or fantasy/i, null, false)) return true;
    }
    if (self === 'tinker' && pos === 'noun' && year <= 1900) {
      if (promoteMatching(/formerly a person|mending pots/i, null, false)) return true;
    }
    if (self === 'presently' && pos === 'adverb' && year <= 1700) {
      if (promoteMatching(/at this time or period/i, 'dated', false)) return true;
    }
    if (self === 'running' && pos === 'noun' && !nearSet.has('business') && !nearSet.has('office') && !nearSet.has('company') && !nearSet.has('government') && !nearSet.has('household')) {
      if (promoteMatching(/act of running|traveling on foot/i, null, false)) return true;
    }
    if (self === 'pass' && pos === 'noun' && !nearSet.has('soldier') && !nearSet.has('leave') && !nearSet.has('furlough') && !nearSet.has('camp') && !nearSet.has('barracks') && !nearSet.has('regiment')) {
      if (promoteMatching(/location in the mountains|mountain|route|path|act of passing|narrow/i, null, false)) return true;
    }
    return false;
  };

  if (!near.length && !nextWord) return applyAgeFallback();

  const domainTable = oldBook ? OLD_SENSE_DOMAINS : SENSE_DOMAINS;
  const activeRows = [];
  let nauticalActive = false;
  for (const row of domainTable) {
    const [triggers, targets, senseGuardRe = null, isNautical = false] = row;
    const hitTriggers = triggerNear.filter((w) => triggers.has(w));
    // Sailing collocation: "yards" + "breeze" together ("trimmed the yards to the breeze") without making either word alone nautical.
    const sailingPair = oldBook && isNautical && nearSet.has('breeze') && (nearSet.has('yards') || nearSet.has('sails') || nearSet.has('canvas'));
    if (hitTriggers.length || sailingPair) {
      activeRows.push({ triggers: new Set(hitTriggers), targets, senseGuardRe, isNautical, sailingPair });
      if (isNautical) nauticalActive = true;
    }
  }
  const everydayProtected = oldBook && EVERYDAY_PLAIN_WORDS.has(self);
  const domainMatchesDef = (def) => {
    if (!oldBook || !domains?.size || !def) return false;
    for (const d of domains) {
      if (DOMAIN_SENSE_RE[d]?.test(def)) return true;
    }
    return false;
  };

  const score = (s, idx) => {
    let pts = 0;
    const defLow = s.definition.toLowerCase();
    // Explicit preposition collocation in WordNet ("(followed by ‘with’)", "(used with ‘of’ or ‘with’)", or example "<word> of").
    // Skip generic gerund "<V-ing> of" example matches in old books ("the running of the stag" is not "the running of two companies").
    if (nextWord && (nextWord === 'with' || nextWord === 'of')) {
      if (new RegExp(`(?:followed by|used with)[^)]*[‘'\`]${nextWord}[’'\`]`, 'i').test(s.definition)) pts += 3;
      else if (!(oldBook && pos === 'noun' && /ing$/.test(self) && nextWord === 'of') && (s.examples || []).some((ex) => new RegExp(`\\b${self}\\s+${nextWord}\\b`, 'i').test(ex))) pts += 3;
    }
    // In old books, skip unrelated multi-word idioms ("pop the question" under "propose") while keeping
    // compound synonyms and proper names that include the headword ("visiting card", "Benjamin Franklin").
    const synList = oldBook
      ? (s.synonyms || []).filter((syn) => !/\s/.test(syn) || syn.toLowerCase().includes(self))
      : (s.synonyms || []);
    const defBag = new Set(contentList(oldBook ? s.definition : [s.definition, ...synList].join(' ')));
    const synBag = oldBook ? new Set(contentList(synList.join(' '))) : null;
    const exBag = new Set(contentList((s.examples || []).join(' ')));
    let directPts = 0;
    let specificDirectPts = 0;
    const directMatched = new Set();
    for (const w of nearSet) {
      if (oldBook && NON_CONTENT_CONTEXT.has(w)) continue;
      if (w.length >= 4 && defBag.has(w)) {
        // In old books, a single generic everyday word (like "power" in "has the power to evoke laughter"
        // or "wood" in "column of wood") carries half weight so one stray weak word cannot decide alone.
        const isGeneric = oldBook && GENERIC_CONTEXT_WORDS.has(w);
        const weight = isGeneric ? 1 : 2;
        directPts += weight;
        if (!isGeneric) specificDirectPts += weight;
        directMatched.add(w);
      } else if (oldBook && w.length >= 4 && synBag.has(w)) {
        // A single synonym-only overlap on sense 0 (not in the definition itself, e.g. "unspeakable" on "awful")
        // carries half weight so one stray synonym cannot block book age on its own.
        const isGeneric = GENERIC_CONTEXT_WORDS.has(w);
        const weight = (idx === 0 || isGeneric) ? 1 : 2;
        directPts += weight;
        if (!isGeneric && idx > 0) specificDirectPts += weight;
      } else if (w.length >= 4 && exBag.has(w)) {
        directPts += 0.75;
      }
    }
    pts += directPts;
    // For everyday body-part / measure / common words, a broad domain trigger alone (e.g. "sailor" near "head")
    // must never override the plain primary sense unless the sentence directly matches the sense's own wording.
    let domainPts = 0;
    if (!everydayProtected || idx === 0 || directPts >= 2) {
      for (const { triggers, targets, senseGuardRe, sailingPair } of activeRows) {
        if (oldBook && senseGuardRe && !senseGuardRe.test(s.definition || '')) continue;
        // Never double-count a word already scored in directPts via a domain row triggered only by that same word.
        if (oldBook && !sailingPair && triggers.size > 0 && [...triggers].every((tw) => directMatched.has(tw))) continue;
        for (const t of targets) {
          if (oldBook && directMatched.has(t)) continue;
          if (defBag.has(t) || synBag?.has(t)) { domainPts += 1.5; break; }
        }
      }
      if ((oldBook ? nauticalActive : activeRows.length > 0) && /\(nautical\)/i.test(defLow)) domainPts += 1;
    }
    pts += domainPts;
    if (oldBook) {
      // Never let a vulgar or anachronistic sense win a sentence-context match in a pre-1950 book.
      if (isVulgarSense(s.definition) && !(allowSwearing && SWEAR_DEF_RE.test(s.definition || ''))) pts -= 10;
      if (isAnachronisticSense(s.definition, year, `${sentBefore} ${sentAfter}`)) pts -= 4;
      // A nautical/ship sense never leads over sense 0 unless the sentence itself has a nautical cue.
      if (idx > 0 && STRICT_NAUTICAL_SENSE_RE.test(s.definition || '') && !nauticalActive) pts = 0;
      // A domain-tagged technical sense needs genuine trade evidence (a specific content word or an active domain row),
      // never a coincidental match on generic everyday words alone.
      if (idx > 0 && DOMAIN_TAG_RE.test(s.definition || '') && specificDirectPts < 2 && domainPts < 1.5) pts = 0;
      // Everyday plain words: a specialized domain-tagged sense needs stronger direct evidence (>= 4) to displace sense 0.
      if (everydayProtected && idx > 0 && DOMAIN_TAG_RE.test(s.definition || '') && directPts < 4) pts = 0;
    }
    return pts;
  };

  const scores = senses.map((s, idx) => score(s, idx));
  if (scores[0] >= 1.5) {
    if (status) status.sentenceDecided = true;
    return false;
  }
  let bestIdx = 0;
  for (let i = 1; i < scores.length; i++) {
    if (scores[i] > scores[bestIdx]) {
      bestIdx = i;
    } else if (oldBook && scores[i] === scores[bestIdx] && scores[i] >= 1.5 && domains?.size) {
      // What the book is about only breaks an exact tie between senses with equal sentence evidence.
      if (domainMatchesDef(senses[i].definition) && !domainMatchesDef(senses[bestIdx].definition)) {
        bestIdx = i;
      }
    }
  }
  if (bestIdx > 0 && scores[bestIdx] >= 1.5 && (scores[bestIdx] > scores[0] || (oldBook && scores[bestIdx] === scores[0] && domainMatchesDef(senses[bestIdx].definition) && !domainMatchesDef(senses[0].definition)))) {
    const [picked] = senses.splice(bestIdx, 1);
    senses.unshift(picked);
    if (status) status.sentenceDecided = true;
    return true;
  }
  return applyAgeFallback();
}

/** True when a capitalized word inside a sentence looks like a proper name rather than an unlisted inflection of a common word. */
export function isMidSentenceName(spelled, before) {
  const s = String(spelled || '').trim();
  const b = String(before || '').trimEnd();
  if (!b || /[.!?;:\u2014\u2013\n"“‘(\[]$/.test(b)) return false;
  return /^(?:\p{Lu}\p{Ll}+(?:'s|’s|s'|s’)|\p{Lu}\p{Ll}+-\p{Lu}\p{Ll}+(?:'s|’s|s'|s’)?)$/u.test(s);
}

/** Extracts verifiable cross-reference target words from Webster texts ("See An't", "contr. of Over", "Same as ..."). */
const REF_RE = /\b(?:See|Same as|contr\.?\s+of|(?:archaic\s+)?(?:imp|p\.\s*p|pl|obs\.?\s*form)\.?\s+of)\s+([A-Z][a-z']{1,24})\b/g;
const REF_STOP = new Set(['the', 'a', 'an', 'this', 'that', 'it']);
function refsIn(dict, texts, selfKey) {
  const out = [];
  const seen = new Set([selfKey]);
  for (const text of texts || []) {
    // Skip etymology brackets so we don't turn "See Come." inside Etym into a sense cross-reference.
    const body = text.replace(/Etym:\s*\[[^\]]*\]/g, '');
    for (const m of body.matchAll(REF_RE)) {
      const target = m[1].replace(/'$/, '');
      const key = fold(target);
      if (!key || seen.has(key) || REF_STOP.has(key) || !has(dict, key)) continue;
      seen.add(key);
      out.push(target);
      if (out.length >= 4) return out;
    }
  }
  return out;
}

const EXAMPLE_TOKEN_RE = /\p{L}[\p{L}\p{M}'’\-]*\p{L}|\p{L}/gu;

function tokenMatchesWord(dict, rawTok, target) {
  const tok = fold(rawTok);
  if (!tok) return false;
  const bare = tok.replace(/^'+|'+$/g, '') || tok;
  if (tok === target || bare === target) return true;
  if (formsOf(dict, tok).includes(target)) return true;
  if (bare !== tok && formsOf(dict, bare).includes(target)) return true;
  if (guesses(bare, false).some((g) => g.base === target)) return true;
  const parts = contraction(bare);
  if (parts && parts.some((p) => p === target || formsOf(dict, p).includes(target))) return true;
  if (target.length >= 4) {
    if (bare === `${target}ness` || bare === `${target}ly`) return true;
    if (target.endsWith('y') && (bare === `${target.slice(0, -1)}iness` || bare === `${target.slice(0, -1)}ily`)) return true;
  }
  return false;
}

/** True when a synset example uses the headword or an inflected/derived form of it, not merely a synonym. */
function exampleHasWord(dict, example, word, spelled = null) {
  const raw = String(example || '');
  if (!raw.trim()) return false;
  const targets = [fold(word), spelled ? fold(spelled) : ''].filter((t, i, a) => t && a.indexOf(t) === i);
  if (!targets.length) return false;
  const tokens = [];
  for (const m of raw.matchAll(EXAMPLE_TOKEN_RE)) tokens.push(m[0]);
  if (!tokens.length) return false;
  for (const target of targets) {
    if (target.includes(' ')) {
      const parts = target.split(/\s+/).filter(Boolean);
      for (let i = 0; i < tokens.length; i += 1) {
        if (!tokenMatchesWord(dict, tokens[i], parts[0])) continue;
        let idx = i;
        let matched = true;
        for (let p = 1; p < parts.length; p += 1) {
          let found = -1;
          const limit = Math.min(tokens.length - 1, idx + 4);
          for (let j = idx + 1; j <= limit; j += 1) {
            if (tokenMatchesWord(dict, tokens[j], parts[p])) { found = j; break; }
          }
          if (found < 0) { matched = false; break; }
          idx = found;
        }
        if (matched) return true;
      }
      continue;
    }
    for (const tok of tokens) {
      if (tokenMatchesWord(dict, tok, target)) return true;
      if (!target.includes('-') && tok.includes('-')) {
        for (const sub of tok.split('-')) {
          if (sub && tokenMatchesWord(dict, sub, target)) return true;
        }
      }
    }
  }
  return false;
}

/** Everything kept under one key, each entry signed with where it comes from. */
function entriesAt(dict, key, spelled, form = null, oldBook = false) {
  const { wordnet, webster } = dict.meta.sources;
  const nearest = ([a], [b]) => Number(b === spelled) - Number(a === spelled);
  const rawKept = [...(dict.find('webster', key) || [])];
  for (const extra of WEBSTER_EXTRA.get(key) || []) {
    if (!rawKept.some(([, text]) => text === extra[1])) rawKept.push(extra);
  }
  const kept = rawKept.sort((a, b) => rank(key, a) - rank(key, b)), marked = kept.some((e) => e[2].includes('f'));
  const first = (dict.find('words', key) || []).slice().sort(nearest).map(([word, groups]) => {
    const built = groups.slice().sort((a, b) => (marked || SMALL.has(key) ? Number(b[0] === 'r') - Number(a[0] === 'r') : much(word, form)(b) - much(word, form)(a))).map(([pos, senses, ipa]) => ({
      pos: POS[pos],
      ipa: ipa.map(([value, variety]) => (variety ? { value, variety } : { value })),
      senses: senses.map((number) => {
        const [definitions, examples, members] = dict.at('synsets', number);
        const definition = definitions.split('\n').join('; ');
        const tag = senseTag(definition);
        return {
          definition,
          examples: examples ? examples.split('\n').filter((ex) => exampleHasWord(dict, ex, word, form || spelled)) : [],
          synonyms: members.split('\n').filter((m) => m && m !== word),
          ...(tag ? { tag } : {}),
        };
      }),
    }));
    // Borrow missing IPA from an inflected sibling in the dictionary (e.g. "victual" <- "victuals" /ˈvɪtl̩z/).
    // Attach to every group when the word had no IPA at all, so reordering POS (noun vs verb) keeps the pronunciation.
    const hasIpa = built.some((g) => g.ipa.length > 0);
    if (!hasIpa && built.length) {
      const borrowed = borrowIpa(dict, word);
      if (borrowed) for (const g of built) g.ipa = [borrowed];
    }
    return {
      word,
      source: wordnet.name,
      groups: built,
    };
  });
  // Webster gives a word an entry for each part of speech: they are read as one, in the book's order.
  const old = [];
  for (const [word, text, pos] of kept) {
    const same = old.find((e) => e.word.toLowerCase() === word.toLowerCase());
    if (same) { same.texts.push(text); if (!same._pos && pos) same._pos = pos; }
    else old.push({ word, source: webster.name, texts: [text], _pos: pos || '' });
  }
  for (const entry of old) {
    const wb = websterBrief(entry.texts, null, false, { skipObsolete: true, oldBook });
    if (wb?.definition) entry.brief = wb.definition;
    if (wb?.pos) entry.pos = wb.pos;
    else if (entry._pos && POS[entry._pos[0]]) entry.pos = POS[entry._pos[0]];
    delete entry._pos;
    if (wb?.tag) entry.tag = wb.tag;
    const refs = refsIn(dict, entry.texts, key);
    if (refs.length) entry.refs = refs;
  }
  // "may" and "will" are verbs that hold a sentence up before they are a month or a testament, and "he" is no letter.
  const letters = spelled.length > 1 && first[0]?.word === spelled && spelled === spelled.toUpperCase(); // "US", in capitals
  return !letters && (marked || SMALL.has(key) && kept.some((e) => rank(key, e) < 1)) ? [...old, ...first] : [...first, ...old];
}

/**
 * One word or short phrase. `entries` is empty when nothing is kept; nothing is ever guessed at.
 * `form` on an entry is the word you asked about, where the entry is for the word it is a form of.
 * Optional `opts`: `{ before, after, year }` for sentence-context part-of-speech ordering and pre-1930 Webster senses.
 */
export function lookup(spelled, opts = null) {
  const dict = book();
  const year = effectiveYear(opts);
  const oldBook = year != null && year <= 1950;
  const domains = oldBook ? bookDomains(opts) : null;
  const { own, lemmas, compound, contraction: isContraction } = keysFor(dict, fold(spelled), true, oldBook);
  const entries = [
    ...(own === undefined ? [] : entriesAt(dict, own, spelled, null, oldBook)),
    ...lemmas.flatMap((key) => entriesAt(dict, key, key, spelled, oldBook).map((entry) => ({
      ...entry,
      form: spelled,
      ...(compound ? { compound: true } : {}),
      ...(isContraction ? { contraction: true } : {}),
    }))),
  ];
  // "it" is not information technology, nor is "'Tis", and "sat" is no Saturday: an abbreviation, and to a word written
  // small any name, comes last, and as the word that this is a form of it does not come at all, unless there is nothing else.
  const written = /^[^\p{L}]*\p{Ll}/u.test(spelled) ? /\p{Lu}/u : /\p{L}\p{Lu}|^\p{Lu}\p{L}?$/u;
  const name = (entry) => entry.groups && (entry.word !== spelled && written.test(entry.word) || entry.form && entry.word.length < 2);
  const words = entries.filter((entry) => !name(entry));
  const ordered = words.length ? [...words, ...entries.filter((entry) => name(entry) && !entry.form)] : entries;

  const before = opts?.before || '';
  const after = opts?.after || '';
  // A capitalized possessive or hyphenated name inside a sentence with no entry of its own ("Fanning's", "Gay-Header's")
  // is a name, never an unrelated common word like "fan" or "gay".
  if (own === undefined && isMidSentenceName(spelled, before) && !ordered.some((e) => /^\p{Lu}/u.test(e.word) && e.source === dict.meta.sources.wordnet.name)) {
    return [];
  }
  const hasContext = Boolean(before || after);
  const hasPos = (w, kind) => isA(dict, fold(w), kind, true);
  const foldedSpelled = fold(spelled);
  const isInterrogative = /\?/.test(String(after || '').split(/[.!\n]/)[0] || '');

  // If the first entry is a bare Webster pointer or wholly obsolete stub (e.g. "spake", "durst", "strode",
  // "kelson", "trowsers", "pens", "seeth", "hove", "o'er", "'twixt") and a real resolved base entry exists,
  // put the real base entry first while keeping the pointer entry below it for More.
  // In old books, never replace a glossed archaic verb ("wot" = "of Wit, to know", "wist" = "... Knew.") with a noun-only homograph ("wit").
  const isStubEntry = (e) => {
    if (!e || e.groups?.length || !e.texts?.length) return false;
    const b = (e.brief || '').trim();
    if (!b) return true;
    if (/^see\s+[A-Z][a-z']+,\s*(?:a|an|the)\s+[a-z]{3,}/i.test(b)) return false;
    if (oldBook && /\bof\s+[A-Z][a-z']+,\s*to\s+[a-z]{2,}/i.test(b)) return false;
    if (oldBook && /\b(?:imp|p\.\s*p)\.?\s+of\s+[A-Z][a-z']+,\s*v\.\s+[A-Z][a-z]{2,}/i.test(b)) return false;
    return BARE_POINTER.test(b) || OBS_MARK.test(b);
  };
  if (ordered.length > 1 && !ordered[0].contraction && isStubEntry(ordered[0])) {
    const stub = ordered[0];
    const stubIsVerb = oldBook && (stub.pos === 'verb' || /\b(?:imp|p\.\s*p|pres|v)\./i.test(stub.brief || ''));
    const realIdx = ordered.findIndex((e, i) => {
      if (i === 0 || !e.form || isStubEntry(e) || name(e)) return false;
      if (stubIsVerb && e.groups?.length && !e.groups.some((g) => g.pos === 'verb')) return false;
      return true;
    });
    if (realIdx > 0) {
      const [real] = ordered.splice(realIdx, 1);
      if (!real.tag && stub.tag) real.tag = stub.tag;
      else if (!real.tag && /\b(?:archaic|obs\.?)\b/i.test(stub.brief || '')) real.tag = 'dated';
      ordered.unshift(real);
    }
  }

  // "wherefore" in an interrogative sentence ("wherefore art thou...?") prefers Webster's interrogative sense ("For what reason; why").
  if (oldBook && foldedSpelled === 'wherefore' && isInterrogative && ordered[0]?.texts?.length) {
    const wb = websterBrief(ordered[0].texts, 'adverb', false, { skipObsolete: true, interrogative: true, oldBook });
    if (wb?.definition) ordered[0].brief = wb.definition;
  }

  // "withal": when not at the end of a clause, prefer its adverb sense ("together with this; likewise") over the
  // obsolete postposed preposition ("with — put after its object at the end of sentence").
  if (foldedSpelled === 'withal' && hasContext && ordered[0]?.texts?.length > 1) {
    const afterTrim = String(after || '').trimStart();
    if (afterTrim && !/^[,.;:!?\u2014\u2013\n]/.test(afterTrim)) {
      const advTexts = ordered[0].texts.filter((t) => /^adv\./i.test(t.trim()));
      const restTexts = ordered[0].texts.filter((t) => !/^adv\./i.test(t.trim()));
      if (advTexts.length) {
        ordered[0].texts = [...advTexts, ...restTexts];
        const wb = websterBrief(ordered[0].texts, 'adverb', false, { skipObsolete: true });
        if (wb?.definition) ordered[0].brief = wb.definition;
        if (wb?.pos) ordered[0].pos = wb.pos;
        if (wb?.tag) ordered[0].tag = wb.tag;
      }
    }
  }

  // Progressive "-ing" / "-in'" after a be-auxiliary ("He was running.", "He was runnin'."): promote the competing
  // verb lemma ("run") ahead of the participial noun/adjective entry ("running").
  if (hasContext && /(?:ing|in')$/.test(foldedSpelled) && isProgressiveBe(before)) {
    const verbIdx = ordered.findIndex((e) => e.form && e.groups?.some((g) => g.pos === 'verb'));
    if (verbIdx > 0 && ordered[0]?.groups && !ordered[0].groups.some((g) => g.pos === 'verb')) {
      const [verbEntry] = ordered.splice(verbIdx, 1);
      const vGroupIdx = verbEntry.groups.findIndex((g) => g.pos === 'verb');
      if (vGroupIdx > 0) {
        const [vg] = verbEntry.groups.splice(vGroupIdx, 1);
        verbEntry.groups.unshift(vg);
      }
      verbEntry.matchedPos = 'verb';
      ordered.unshift(verbEntry);
    }
  }

  // Cross-entry POS disambiguation for inflected verb forms (regular "-ed" / "'d" like "stopped", "disseminated",
  // and irregular past/participles like "left", "found", "bound", "saw", "rose", "lay", "felt", "ground", "wound",
  // "bore", "spoke", "fell", "wrought") when a competing `form` lemma is a verb.
  if (ordered.length > 1 && !ordered[0].form && !ordered[0].compound && !ordered[0].contraction) {
    const e0 = ordered[0];
    const verbIdx = ordered.findIndex((e, i) => i > 0 && e.form && e.groups?.some((g) => g.pos === 'verb'));
    if (verbIdx > 0) {
      const verbEntry = ordered[verbIdx];
      const promoteVerbLemma = () => {
        const [picked] = ordered.splice(verbIdx, 1);
        const vGroupIdx = picked.groups.findIndex((g) => g.pos === 'verb');
        if (vGroupIdx > 0) {
          const [vg] = picked.groups.splice(vGroupIdx, 1);
          picked.groups.unshift(vg);
        }
        picked.matchedPos = 'verb';
        ordered.unshift(picked);
      };
      const keepOwnVerb = () => {
        const vGroupIdx = e0.groups?.findIndex((g) => g.pos === 'verb') ?? -1;
        if (vGroupIdx > 0) {
          const [vg] = e0.groups.splice(vGroupIdx, 1);
          e0.groups.unshift(vg);
        }
        if (vGroupIdx >= 0) e0.matchedPos = 'verb';
      };
      const e0Pos = e0.groups?.length === 1 ? e0.groups[0].pos : (!e0.groups && e0.pos ? e0.pos : null);
      const isEdForm = /(?:ed|'d)$/.test(foldedSpelled);
      const isIrregularForm = formsOf(dict, foldedSpelled).includes(fold(verbEntry.word));
      const participle = isEdForm || isIrregularForm;
      const lemmaVerbSenses = verbEntry.groups.find((g) => g.pos === 'verb')?.senses?.length || 0;
      const e0VerbSenses = e0.groups?.find((g) => g.pos === 'verb')?.senses?.length || 0;

      if (e0Pos === 'adjective' && (isEdForm || !e0.groups || e0.word.toLowerCase() === 'wrought')) {
        // Regular "-ed" inflected form whose own entry is adjective-only (e.g. "stopped" = "(of a nose) blocked"):
        // lead with the base verb unless sentence context clearly calls for the adjective.
        const e0Senses = e0.groups?.[0]?.senses || [];
        const narrowAdj = !e0.groups || (e0Senses.length <= 2 && lemmaVerbSenses >= 5 && (lemmaVerbSenses >= 8 || e0Senses.every((s) => /^\(of\b/i.test(s.definition || ''))));
        if (hasContext) {
          const { pos } = inferPos(spelled, before, after, new Set(['adjective', 'verb']), hasPos, { inflectedVerb: true, participle: true, ownAdj: true, oldBook });
          if (pos === 'verb' || (pos !== 'adjective' && isEdForm && narrowAdj)) promoteVerbLemma();
        } else if (isEdForm && narrowAdj) {
          promoteVerbLemma();
        }
      } else if (hasContext && isIrregularForm && !isEdForm && e0Pos !== 'adjective') {
        const afterTrim = String(after || '').trimStart();
        const allCan = new Set([...(e0.groups || []).map((g) => g.pos), 'verb']);
        const { pos } = inferPos(spelled, before, after, allCan, hasPos, { inflectedVerb: true, participle: true, oldBook });
        const grindObjRe = /^(?:(?:the|a|some|my|his|her|our|their|fresh|dry|dried|roasted|raw|coarse|fine)\s+){0,2}(?:coffee|corn|wheat|grain|pepper|spice|spices|meat|beef|pork|lamb|glass|lens|lenses|cinnamon|ginger|nutmeg|cloves|almonds|oats|meal|chalk|pigment|ochre|flax|mustard|teeth|knife|knives|blade|blades|axe|axes|flour|beans|seeds|herbs|salt)\b/i;
        if (foldedSpelled === 'ground' && fold(verbEntry.word) === 'grind'
            && (/^(?:coffee|corn|wheat|grain|pepper|spice|spices|meat|beef|pork|lamb|glass|lens|lenses|cinnamon|ginger|nutmeg|cloves|almonds|oats|meal|chalk|pigment|ochre|flax|mustard)\b/i.test(afterTrim)
              || (pos === 'verb' && grindObjRe.test(afterTrim)))) {
          promoteVerbLemma();
        } else if (pos === 'verb') {
          const slot = verbSlot(before, after, hasPos);
          if (!slot.baseOnly) {
            if (foldedSpelled === 'lay' && fold(verbEntry.word) === 'lie') {
              if (slot.intransitiveAfter) promoteVerbLemma();
            } else if (foldedSpelled === 'wound' && fold(verbEntry.word) === 'wind') {
              const windCue = slot.participleSlot || slot.singularThirdSubj
                || /\b(?:round|around|up|down|through|back|off|tight|clock|watch|rope|cord|thread|wire|yarn|spring|path|river|road|stream|bandage|ribbon|string|spool)\b/i.test(afterTrim.slice(0, 48));
              if (windCue) promoteVerbLemma();
            } else if (foldedSpelled === 'bore' && fold(verbEntry.word) === 'bear'
                && !slot.singularThirdSubj
                && /^(?:a\s+|the\s+|an\s+)?(?:hole|holes|tunnel|well|shaft|passage|through|into)\b/i.test(afterTrim)) {
              // Keep own verb "bore" (drill/make a hole).
              keepOwnVerb();
            } else if (foldedSpelled === 'saw' && fold(verbEntry.word) === 'see'
                && !slot.singularThirdSubj
                && (/^(?:in\s+(?:half|two)|through\s+(?:the|a)\s+(?:[a-z]+\s+)?(?:log|wood|timber|board|plank|branch)(?!\s+of\b)|off\s+(?:the|a)\s+(?:[a-z]+\s+)?(?:branch|limb))\b/i.test(afterTrim)
                  || (/^(?:a\s+|the\s+|some\s+)?(?:log|logs|wood|timber|board|boards|plank|planks|branch|branches|lumber|firewood)\b/i.test(afterTrim)
                    && /\b(?:in\s+half|in\s+two|into\s+(?:planks|boards|lengths|pieces|logs|firewood)|with\s+a\s+(?:hand\s*)?saw|for\s+a\s+living|apart)\b/i.test(afterTrim.slice(0, 64))))) {
              // Keep own verb "saw" (cut with a saw) only when the sentence explicitly says cutting/sawing,
              // never "I saw through the beam of light a moth", "I saw off the end of the pier a boat", or "We saw firewood for sale".
              keepOwnVerb();
            } else if (foldedSpelled === 'fell' && fold(verbEntry.word) === 'fall'
                && !slot.singularThirdSubj
                && /^(?:(?:tall|old|dead|large|great|thick)\s+)?(?:trees?|pines?|oaks?|firs?|cedars?|elms?|ashes?|timber)\b/i.test(afterTrim)) {
              // Keep own transitive verb "fell" (cut down trees) for plural/1st-person tree-felling.
              keepOwnVerb();
            } else if (!e0VerbSenses) {
              promoteVerbLemma();
            } else if (slot.participleSlot || slot.singularThirdSubj || lemmaVerbSenses >= e0VerbSenses * 2) {
              promoteVerbLemma();
            }
          }
        }
      }
    }
  }

  // Apply sentence-context POS ordering when context is supplied (or possessive/archaic morphology is unambiguous).
  // Skip split parts of an unlisted hyphenated compound ("well-fill'd" -> "well" + "fill") since each part has its own role.
  const wnCount = ordered.filter((e) => e.groups?.length).length;
  if (hasContext || /(?:'s|s'|eth|'st|'dst|edst)$/i.test(foldedSpelled) || (oldBook && /^hove(?:-to)?$/i.test(foldedSpelled))) {
    for (const entry of ordered) {
      if (entry.matchedPos || entry.compound || (entry.form && spelled.includes('-') && !entry.word.includes('-') && !(oldBook && /^(?:hove|heave)-to$/i.test(foldedSpelled)))) continue;
      if (entry.groups?.length > 1) {
        const can = new Set(entry.groups.map((g) => g.pos));
        const verbCount = entry.groups.find((g) => g.pos === 'verb')?.senses?.length || 0;
        const nounCount = entry.groups.find((g) => g.pos === 'noun')?.senses?.length || 0;
        const { pos, sure } = inferPos(spelled, before, after, can, hasPos, oldBook ? { oldBook: true, verbFavored: verbCount > nounCount } : null);
        if (pos && can.has(pos)) {
          const idx = entry.groups.findIndex((g) => g.pos === pos);
          if (idx > 0) {
            const [picked] = entry.groups.splice(idx, 1);
            entry.groups.unshift(picked);
          }
          entry.matchedPos = pos;
          // Only mark surePos when no competing WordNet lemma could claim another POS for this spelling.
          if (sure && wnCount === 1) entry.surePos = true;
        }
      } else if (entry.texts?.length > 1 && hasContext) {
        const can = new Set(['noun', 'verb', 'adjective', 'adverb'].filter((p) => entry.texts.some((t) => WB_POS_MATCH[p].test(t.trim()))));
        if (can.size > 1) {
          const { pos } = inferPos(spelled, before, after, can, hasPos, oldBook ? { oldBook: true } : null);
          if (pos && WB_POS_MATCH[pos]) {
            entry.texts = [
              ...entry.texts.filter((t) => WB_POS_MATCH[pos].test(t.trim())),
              ...entry.texts.filter((t) => !WB_POS_MATCH[pos].test(t.trim())),
            ];
            const wb = websterBrief(entry.texts, pos, false, { skipObsolete: true, oldBook });
            if (wb?.definition) entry.brief = wb.definition;
            if (wb?.pos) entry.pos = wb.pos;
            if (wb?.tag) entry.tag = wb.tag;
          }
        }
      }
    }
  }

  // Match verb complement grammar (to + verb, that + clause, to + person, etc.) or nearby sentence words/domain clues
  // to senses inside the chosen POS group (e.g. "propose to write", "hull" + "oceans", "replete with").
  // For pre-1950 books, apply historical sense ordering and the pre-1950 vulgarity guard as well.
  const fullCtx = `${before} ${after}`;
  const matchStatus = { sentenceDecided: false };
  if (ordered[0]?.groups?.[0]?.senses?.length > 1 && !ordered[0].compound && !ordered[0].contraction) {
    const allowSwearing = oldBook && isSwearingContext(before, after, fold(ordered[0].word), foldedSpelled);
    if (oldBook) orderOldBookSenses(ordered[0].groups[0].senses, year, fullCtx, { allowSwearing });
    if (hasContext || oldBook) {
      if (matchSense(ordered[0].groups[0].senses, ordered[0].word, before, after, ordered[0].groups[0].pos, hasPos, year, spelled, domains, { allowSwearing, status: matchStatus })) {
        ordered[0].matchedSense = true;
      }
    }
    if (oldBook) enforcePre1950VulgarGuard(ordered[0].groups[0].senses, year, { allowSwearing });
  }

  // Derive plain readable pronunciation AFTER POS reordering, from the selected primary group only, and omit when ambiguous.
  // For known POS-alternating heteronyms where WordNet copied one undifferentiated IPA across both parts of speech
  // (e.g. "use", "present", "produce"), clear the undifferentiated IPA too so the wrong reading is never displayed.
  for (const entry of ordered) {
    if (!entry.groups?.length) continue;
    if (hasUndifferentiatedHeteronymIpa(entry)) {
      for (const g of entry.groups) g.ipa = [];
      continue;
    }
    const plain = plainForEntry(entry);
    if (plain) entry.plain = plain;
  }

  // For books from 1930 or earlier, when Webster 1913's first sense genuinely differs from WordNet's, attach it as
  // `historical` on the primary WordNet entry so the reader sees the 1913 sense right under today's.
  if (year != null && year <= 1930 && ordered.length > 1 && ordered[0].groups?.length && !ordered[0].contraction) {
    const primary = ordered[0];
    const { webster } = dict.meta.sources;
    const wbEntry = ordered.find((e) => e.source === webster.name && e.word.toLowerCase() === primary.word.toLowerCase())
      || (primary.groups[0]?.pos === 'adjective' && /ed$/i.test(primary.word)
        ? ordered.find((e) => e.source === webster.name && e.form && e.texts?.length)
        : null);
    if (wbEntry) {
      const wantPos = wbEntry.word.toLowerCase() === primary.word.toLowerCase()
        ? (primary.matchedPos || primary.groups[0]?.pos || null)
        : null;
      // For books after 1700, never pull an obsolete [Obs.] 1913 sense when the dictionary already has a living sense
      // for the same part of speech (keep explicit spelling pointers like "See Leech, a physician. [Obs.]").
      const skipObsolete = year > 1700;
      const wb = websterBrief(wbEntry.texts, wantPos, Boolean(wantPos), { skipObsolete });
      const groupSenses = primary.groups[0]?.senses || [];
      const wnDef = groupSenses[0]?.definition || '';
      const isSpellingRef = Boolean(wb?.definition && /^see\s+[A-Z][a-z']+,\s*(?:a|an|the)\s+[a-z]{3,}/i.test(wb.definition));
      const alreadyCovered = Boolean(wb?.definition && !isSpellingRef && (wb.skippedObsolete || primary.matchedSense) && groupSenses.slice(0, 5).some((s) => !differsFrom(wb.definition, s.definition)));
      const dropObs = Boolean(skipObsolete && wb?.obsolete && !isSpellingRef && groupSenses.length > 0);
      if (wb?.definition && !alreadyCovered && !dropObs && differsFrom(wb.definition, wnDef)) {
        const histRefs = refsIn(dict, [wb.definition], fold(primary.word));
        primary.historical = {
          definition: wb.definition,
          year: 1913,
          source: webster.name,
          ...(wb.tag ? { tag: wb.tag } : {}),
          ...(histRefs.length ? { refs: histRefs } : {}),
        };

        // When the sentence/era strongly calls for the 1913 sense ahead of a narrow or modern-only WordNet sense
        // (e.g. "fain", "without let or hindrance", 1643 "physic", "nervous language", reflexive "demean themselves",
        // "inure to", pre-1900 "hypo", "meat for natural hunger", "quick", "weal", "dole", pre-1700 "prevent"/"convenient",
        // "leach's art"), place the verbatim 1913 sense first in the group clearly tagged `dated` with `year: 1913`,
        // keeping WordNet's modern sense directly below.
        const pw = primary.word.toLowerCase();
        const pPos = primary.groups[0]?.pos || '';
        const ctxText = `${before} ${after}`.toLowerCase();
        const afterClean = String(after || '').trimStart().toLowerCase();
        let leadWithHistorical = false;
        if (pw === 'fain' && pPos === 'adjective') leadWithHistorical = true;
        else if (pw === 'let' && pPos === 'noun' && (/hindrance|without\b/.test(ctxText) || (year <= 1920 && !matchStatus.sentenceDecided && !/\b(?:tennis|serve|served|serving|racket|racquet|net|court)\b/.test(ctxText)))) leadWithHistorical = true;
        else if (pw === 'physic' && pPos === 'noun' && (/\b(?:disease|malady|cure|doctor|physician|health|heal|medicine)\b/.test(ctxText) || (year <= 1850 && !matchStatus.sentenceDecided && !/\b(?:bowel|bowels|purgative|purge|laxative|evacuation)\b/.test(ctxText)))) leadWithHistorical = true;
        else if (pw === 'nervous' && pPos === 'adjective' && /\b(?:language|style|prose|diction|sentence|sentences|vigor|force|strength|arm|hand)\b/.test(ctxText)) {
          // Prefer sense 2 ("characterized by force or strength in sentiment or style") for language/style contexts.
          const styleDef = wbEntry.texts.flatMap((t) => t.split(/\n{2,}/)).find((p) => /sentiment or style/i.test(p));
          if (styleDef) primary.historical.definition = styleDef.replace(/^\d+\.\s*/, '').trim();
          leadWithHistorical = true;
        } else if (pw === 'demean' && pPos === 'verb' && /^(?:myself|yourself|himself|herself|itself|ourselves|yourselves|themselves|oneself)\b/.test(afterClean)) leadWithHistorical = true;
        else if (pw === 'quick' && pPos === 'adjective' && /\b(?:dead|natura|living|cause|spirit|vital)\b/.test(ctxText)) leadWithHistorical = true;
        else if (pw === 'meat' && pPos === 'noun' && /\b(?:meal|hunger|hungry|bread|drink|table|feast|nourishment)\b/.test(ctxText)) leadWithHistorical = true;
        else if (pw === 'inure' && pPos === 'verb' && /^to\b/.test(afterClean) && !/\b(?:was|were|is|are|been|be)\s+$/i.test(before)) leadWithHistorical = true;
        else if (pw === 'hypo' && pPos === 'noun' && year <= 1900 && !matchStatus.sentenceDecided && !/\b(?:photo|photograph|darkroom|develop|syringe|needle|inject)\b/.test(ctxText)) leadWithHistorical = true;
        else if (pw === 'weal' && pPos === 'noun' && year <= 1900 && !matchStatus.sentenceDecided && !/\b(?:whip|skin|mark|lash|bruise|welt|allerg)\b/.test(ctxText)) leadWithHistorical = true;
        else if (pw === 'dole' && pPos === 'noun' && (/\b(?:eternal|grief|sorrow|woe|weep|lament)\b/.test(ctxText) || (year <= 1800 && !matchStatus.sentenceDecided && !/\b(?:charity|charitably|bread|food|clothing|money|state|relief|alms|poor)\b/.test(ctxText)))) leadWithHistorical = true;
        else if (pw === 'prevent' && pPos === 'verb' && year <= 1700 && /\b(?:asleep|alive|before|precede|dawn|morning|coming)\b/.test(ctxText)) leadWithHistorical = true;
        else if (pw === 'convenient' && pPos === 'adjective' && year <= 1700 && !matchStatus.sentenceDecided) leadWithHistorical = true;
        else if (pw === 'leach' && pPos === 'noun' && isSpellingRef && /\b(?:art|skill|physician|doctor|heal|cure|medicin)\b/.test(ctxText)) leadWithHistorical = true;

        if (leadWithHistorical) {
          primary.groups[0].senses.unshift({
            definition: primary.historical.definition,
            examples: [],
            synonyms: [],
            tag: primary.historical.tag || 'dated',
            year: 1913,
            source: webster.name,
            ...(histRefs.length ? { refs: histRefs } : {}),
          });
        }
      }
    }
  }

  return ordered;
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

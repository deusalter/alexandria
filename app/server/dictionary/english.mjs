// The built-in English dictionary (english.bin, packed by scripts/build-dictionary.mjs). It is read from disk at the
// first word looked up, not before, and let go again after ten quiet minutes.
import fs from 'node:fs';
import { unpack } from './packed.mjs';
import { fold } from './fold.mjs';
import { contraction, guesses } from './endings.mjs';
import { afterFrame, inferPos, isProgressiveBe } from './context.mjs';
import { borrowIpa, hasUndifferentiatedHeteronymIpa, plainForEntry } from './pronounce.mjs';
import { WEBSTER_EXTRA } from './webster-extra.mjs';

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
  // Preserve dialect trailing apostrophe for "-in'" ("runnin'", "nothin'") before stripping to bare.
  if (own === undefined && asked !== bare && asked.endsWith("in'")) tryGuesses(asked, false);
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
  adjective: /^a\./i,
  adverb: /^adv\./i,
};

const OBS_MARK = /\[Obs\.?(?:\s|\]|,|;)/i;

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
  return defLine;
}

/** Extracts the leading plain definition verbatim from a Webster 1913 text block, skipping POS/Etym headers.
 *  When `skipObsolete` is true, prefers the first living (non-[Obs.]) sense in the block when one exists. */
function websterBriefFrom(text, { skipObsolete = false } = {}) {
  const rawParts = String(text || '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  if (!rawParts.length) return null;
  // Detect Webster POS label from the header line.
  const head = rawParts[0];
  let pos = null;
  if (/^n\./i.test(head)) pos = 'noun';
  else if (/^(?:v\.|imp\.|p\.\s*p\.|archaic\s+imp\.)/i.test(head)) pos = 'verb';
  else if (/^a\./i.test(head)) pos = 'adjective';
  else if (/^adv\./i.test(head)) pos = 'adverb';
  else if (/^prep\./i.test(head)) pos = 'preposition';
  else if (/^conj\./i.test(head)) pos = 'conjunction';
  else if (/^pron\./i.test(head)) pos = 'pronoun';
  else if (/^interj\./i.test(head)) pos = 'interjection';

  // Skip leading POS + Etym paragraph when followed by sense paragraphs (keep "imp." when followed by "of Dare").
  let parts = rawParts;
  if (parts.length > 1 && (/Etym:|^(?:v|n|a|adv|prep|conj|interj|pron)\.\s*/i.test(parts[0]) || (/^imp\.$|^p\.\s*p\.$/i.test(parts[0]) && !/^of\b/i.test(parts[1])))) {
    parts = parts.slice(1);
  }
  // If no double-newline split the etymology from the definition, strip the leading POS + Etym: [...] header cleanly.
  if (rawParts.length === 1) {
    let first = parts[0] || '';
    const afterEtym = first.replace(/^(?:[a-z.,&\s]{1,40})?(?:\[[^\]]*\]\s*)?Etym:\s*\[[^\]]*\]\s*/i, '');
    if (afterEtym && afterEtym !== first) first = afterEtym;
    else first = first.replace(/^(?:v\.\s*t\.\s*&\s*i|v\.\s*t|v\.\s*i|n|a|adv|prep|conj|pron|interj)\.(?:\s*(?:&\s*(?:adv|conj|prep|n|v|a)\.))?\s+/i, '');
    parts = [first];
  }

  let firstDef = '';
  let livingDef = '';
  for (let i = 0; i < parts.length; i++) {
    if (/^Syn\./i.test(parts[i])) break;
    const defLine = cleanWebsterPart(parts[i], parts[i + 1] || '');
    if (!defLine) continue;
    if (!firstDef) firstDef = defLine;
    if (!OBS_MARK.test(defLine)) {
      livingDef = defLine;
      break;
    }
    if (!skipObsolete) break;
  }
  const chosen = skipObsolete && livingDef ? livingDef : firstDef;
  if (!chosen) return null;
  const obsolete = OBS_MARK.test(chosen);
  const tag = senseTag(chosen) || (!skipObsolete ? senseTag(text.slice(0, 120)) : null);
  return { definition: chosen, pos, tag, obsolete, skippedObsolete: Boolean(skipObsolete && livingDef && firstDef && livingDef !== firstDef) };
}

/** Picks the best Webster 1913 brief for an entry. When `strictPos` is true, only considers texts matching `wantPos`. */
function websterBrief(texts, wantPos = null, strictPos = false, { skipObsolete = false } = {}) {
  if (!texts?.length) return null;
  const matcher = wantPos && WB_POS_MATCH[wantPos];
  const ordered = matcher
    ? (strictPos ? texts.filter((t) => matcher.test(t.trim())) : [...texts.filter((t) => matcher.test(t.trim())), ...texts.filter((t) => !matcher.test(t.trim()))])
    : texts;
  let fallbackObs = null;
  for (const t of ordered) {
    const b = websterBriefFrom(t, { skipObsolete });
    if (!b?.definition) continue;
    if (skipObsolete && b.obsolete) {
      if (!fallbackObs) fallbackObs = b;
      continue;
    }
    return b;
  }
  return fallbackObs;
}

const STOP = new Set('a an the of to in on at by for with from as is are was were be been being or and not that which who whose it its this these those one any some such having made used into over under about naturally'.split(' '));
const stemWord = (w) => w.replace(/(?:ing|ed|es|s|ly)$/, '');
const contentList = (s) => String(s || '').replace(/^\([^)]+\)\s*/, '').toLowerCase().replace(/[^a-z]+/g, ' ').trim().split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));

/** True when Webster's 1913 first sense carries a genuinely distinct meaning from WordNet's first sense. */
function differsFrom(wbDef, wnDef) {
  if (!wbDef || !wnDef) return false;
  // Allow "See Leech, a physician. [Obs.]" (which carries a real gloss after the comma), but skip bare pointers ("See Dare, v. i.").
  if (/^see\s+[A-Z][a-z']+,\s*(?:a|an|the)\s+[a-z]{3,}/i.test(wbDef)) return true;
  if (/^(?:see |same as |(?:a\s+)?contr\.?\s+of |(?:archaic\s+)?(?:imp|p\.\s*p|pl|obs\.?\s*form)\.?\s+of )/i.test(wbDef)) return false;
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
  [new Set('ship ships sea seas ocean oceans whale whales whaler boat vessel mast deck sail sails sailing captain crew wind harbor anchor cannon port stern bow helm keel'.split(' ')),
    new Set('ship vessel boat sail nautical wind water marine sea'.split(' '))],
  [new Set('myrrh perfume incense scent smell fragrance aroma odor flowers rose spice spices'.split(' ')),
    new Set('odor odorous scent smell fragrant aromatic'.split(' '))],
  [new Set('fish shark whale sea ocean catch net hook fishing'.split(' ')),
    new Set('fish marine atlantic arctic ocean sea'.split(' '))],
  [new Set('fast rope cord chain tie tied bound knot hands secure'.split(' ')),
    new Set('bind rope cord chain tie fasten'.split(' '))],
  [new Set('word words term terms grammar speech phrase sentence language tongue'.split(' ')),
    new Set('word words grammar ungrammatical language speech'.split(' '))],
];

const TO_VERB_DEF = /\b(?:have in mind as a purpose|intend or have as a purpose|propose or intend|reach a decision|forget to do something|make believe with the intent to deceive)\b/i;
const TO_VERB_EX = /\b(?:not |never )?to [a-z]{2,}\b/i;
const THAT_CLAUSE_EX = /\b[a-z]{3,}\s+that\s+[a-z]{2,}\b/i;

/** Promotes a verb sense when the grammatical complement after the verb clearly selects it
 *  (to + verb, to + person, person + to + verb, person + that, that + clause, person object). */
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
      if (/\bmarry\b/i.test(def) && exs.some((x) => /\bto\s+(?:the\s+|a\s+)?(?:man|woman|me|him|us|them|you)\b/i.test(x))) return 3;
      return 0;
    }
    if (frame === 'person-to-verb') {
      if (/\b(?:consent to, give permission|permit)\b/i.test(def) && exs.some((x) => /\b(?:me|him|us|them|you|son|daughter|someone)\s+to\s+[a-z]{2,}\b/i.test(x))) return 4;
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

/** Promotes a sense in `senses` when verb complement grammar, nearby words, or their field clearly match it. */
function matchSense(senses, word, before, after, pos = null, hasPos = null) {
  if (!senses || senses.length <= 1) return false;
  if (pos === 'verb' && after && hasPos && matchVerbComplement(senses, after, hasPos)) {
    return true;
  }
  const self = fold(word).replace(/'s$|s'$/, '');
  const cleanBefore = String(before || '').split(/[.!?;:\u2014\u2013\n]/).pop() || '';
  const cleanAfter = String(after || '').split(/[.!?;:\u2014\u2013\n]/)[0] || '';
  const near = [...(cleanBefore.toLowerCase().match(/[a-z]{3,}/g) || []).slice(-8), ...(cleanAfter.toLowerCase().match(/[a-z]{3,}/g) || []).slice(0, 8)]
    .filter((w) => !STOP.has(w) && w !== self);
  const nextWord = (/^\s*([a-z]{2,})/i.exec(cleanAfter)?.[1] || '').toLowerCase();
  if (!near.length && !nextWord) return false;

  const nearSet = new Set(near);
  const activeTargets = [];
  for (const [triggers, targets] of SENSE_DOMAINS) {
    if (near.some((w) => triggers.has(w))) activeTargets.push(targets);
  }

  const score = (s) => {
    let pts = 0;
    const defLow = s.definition.toLowerCase();
    // Explicit preposition collocation in WordNet ("(followed by ‘with’)", "(used with ‘of’ or ‘with’)").
    if (nextWord && (nextWord === 'with' || nextWord === 'of') && new RegExp(`(?:followed by|used with)[^)]*[‘'\`]${nextWord}[’'\`]`, 'i').test(s.definition)) {
      pts += 3;
    }
    const bag = new Set(contentList([s.definition, ...(s.examples || []), ...(s.synonyms || [])].join(' ')));
    for (const w of nearSet) {
      if (w.length >= 4 && bag.has(w)) pts += 2;
    }
    for (const targets of activeTargets) {
      for (const t of targets) { if (bag.has(t)) { pts += 1.5; break; } }
    }
    // Slight bonus if the exact definition mentions a nautical/domain tag like "(nautical)".
    if (activeTargets.length && /\(nautical\)/i.test(defLow)) pts += 1;
    return pts;
  };

  const scores = senses.map(score);
  if (scores[0] > 0) return false;
  let bestIdx = 0;
  for (let i = 1; i < scores.length; i++) if (scores[i] > scores[bestIdx]) bestIdx = i;
  if (bestIdx > 0 && scores[bestIdx] >= 1.5) {
    const [picked] = senses.splice(bestIdx, 1);
    senses.unshift(picked);
    return true;
  }
  return false;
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

/** Everything kept under one key, each entry signed with where it comes from. */
function entriesAt(dict, key, spelled, form = null) {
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
          examples: examples ? examples.split('\n') : [],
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
  for (const [word, text] of kept) {
    const same = old.find((e) => e.word.toLowerCase() === word.toLowerCase());
    if (same) same.texts.push(text);
    else old.push({ word, source: webster.name, texts: [text] });
  }
  for (const entry of old) {
    const wb = websterBrief(entry.texts);
    if (wb?.definition) entry.brief = wb.definition;
    if (wb?.pos) entry.pos = wb.pos;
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
  const { own, lemmas, compound } = keysFor(dict, fold(spelled));
  const entries = [
    ...(own === undefined ? [] : entriesAt(dict, own, spelled)),
    ...lemmas.flatMap((key) => entriesAt(dict, key, key, spelled).map((entry) => ({ ...entry, form: spelled, ...(compound ? { compound: true } : {}) }))),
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
  const year = opts?.year != null && opts.year !== '' && Number.isFinite(Number(opts.year)) ? Number(opts.year) : null;
  const hasContext = Boolean(before || after);
  const hasPos = (w, kind) => isA(dict, fold(w), kind, true);
  const foldedSpelled = fold(spelled);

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

  // Apply sentence-context POS ordering when context is supplied (or possessive/archaic morphology is unambiguous).
  // Skip split parts of an unlisted hyphenated compound ("well-fill'd" -> "well" + "fill") since each part has its own role.
  const wnCount = ordered.filter((e) => e.groups?.length).length;
  if (hasContext || /(?:'s|s'|eth|'st|'dst|edst)$/i.test(foldedSpelled)) {
    for (const entry of ordered) {
      if (entry.form && spelled.includes('-') && !entry.word.includes('-')) continue;
      if (entry.groups?.length > 1) {
        const can = new Set(entry.groups.map((g) => g.pos));
        const { pos, sure } = inferPos(spelled, before, after, can, hasPos);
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
          const { pos } = inferPos(spelled, before, after, can, hasPos);
          if (pos && WB_POS_MATCH[pos]) {
            entry.texts = [
              ...entry.texts.filter((t) => WB_POS_MATCH[pos].test(t.trim())),
              ...entry.texts.filter((t) => !WB_POS_MATCH[pos].test(t.trim())),
            ];
            const wb = websterBrief(entry.texts, pos);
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
  if (hasContext && ordered[0]?.groups?.[0]?.senses?.length > 1 && !ordered[0].compound) {
    if (matchSense(ordered[0].groups[0].senses, spelled, before, after, ordered[0].groups[0].pos, hasPos)) {
      ordered[0].matchedSense = true;
    }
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
  if (year != null && year <= 1930 && ordered.length > 1 && ordered[0].groups?.length) {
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

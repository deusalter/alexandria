// What agents may keep about you as a person: only what you said to one of them, in your own words, with the place where
// you said it. Nothing is concluded. What is nobody's business is kept only when you ask for it in so many words.
import { locateQuote } from '../agents/quotes.mjs';

/** What it is about, as the agent says. The first four may be kept when you say them; the others only when you ask. */
export const ABOUT_YOU_TOPICS = ['work', 'aims', 'likes', 'never', 'health', 'belief', 'politics', 'love', 'money', 'others'];
const FREE = new Set(ABOUT_YOU_TOPICS.slice(0, 4));

// The agent names the topic, and may name it wrongly. These words tell as well. One too many costs you a "remember that".
const CLOSE = {
  health: /\b(?:health\w*|ill|illness\w*|sick\w*|diseas\w*|diagnos\w*|cancer|tumou?r|diabet\w*|depress\w*|anxi\w*|panic|bipolar|adhd|autis\w*|dyslexi\w*|epilep\w*|asthma\w*|allerg\w*|migraine\w*|headache\w*|insomnia\w*|sleep\w*|medic(?:al|ation|ine)\w*|pills?|doctors?|therap\w*|psych\w*|hospital\w*|surger\w*|operation|symptom\w*|pregnan\w*|miscarr\w*|disab\w*|pain\w*|injur\w*|addict\w*|alcohol\w*|drunk|sober|overweight|diet\w*|dying|suicid\w*|grie(?:f|v\w*)|burn(?:ed|t)? ?out|deaf\w*|blind|menopaus\w*)\b/i,
  belief: /\b(?:belie(?:f|fs|ve|ves|ved|ver)|god|gods|faith\w*|relig\w*|church\w*|mosque|synagogue|temple|pray\w*|christian\w*|catholic\w*|protestant\w*|muslim\w*|islam\w*|jew|jews|jewish|judaism|hindu\w*|buddhis\w*|sikh\w*|atheis\w*|agnostic\w*|baptis\w*|spiritual\w*)\b/i,
  politics: /\b(?:politic\w*|vot(?:e|es|ed|ing|er)|elections?|democrat\w*|republican\w*|labour party|tory|tories|conservatives?|liberals?|socialis\w*|communis\w*|fascis\w*|left[- ]wing|right[- ]wing|government|parliament|president|prime minister|union member|protest(?:s|ed|er|ers)?|activis\w*|immigra\w*|abortion)\b/i,
  love: /\b(?:in love|lovers?|girlfriend|boyfriend|wife|husband|spouse|partners?|fianc\w*|marri\w*|marry|wedding|divorc\w*|separated|dating|sex|sexual\w*|gay|lesbian|bisexual|homosexual\w*|transgender|queer|love affair|heartbr\w*|infidel\w*|cheat(?:ed|ing) on|single again|crush on)\b/i,
  money: /\b(?:money|salar\w*|wages?|income|earn\w*|debts?|in debt|owe[sd]?|loans?|mortgage\w*|rent|savings|bank\w*|afford\w*|tax(?:es)?|poor|rich|wealth\w*|inherit\w*|pension|unemploy\w*)\b|[$£€¥]\s?\d|\d\s?[$£€¥]/i,
  others: /\b(?:my|your|our|his|her|their)\s+(?:(?:late|own|old|best|ex|former|new|step)[- ]?)*(?:mother|father|mum|mom|dad|parents?|brothers?|sisters?|siblings?|sons?|daughters?|child|children|kids?|baby|grand\w+|uncle|aunt|cousins?|nephew|niece|in-laws?|family|friends?|neighbou?rs?|colleagues?|co-?workers?|boss|manager|employees?|students?|teacher|landlord|tenant|roommate|flatmate|ex)\b/i,
};
/** Which of these a sentence touches, by its words. */
export const closeTopics = (text) => Object.keys(CLOSE).filter((topic) => CLOSE[topic].test(String(text || '')));

// "Remember that …", said to somebody. Not "I remember", not "do you remember", not "do not remember", and no question.
const REMEMBER = String.raw`(?:remember(?!\s+(?:when|how|what|who|why|where|the time)\b)|keep in mind|bear in mind|(?:do not|don['’]t|never) forget|make a note|merke? dir|denke? daran|vergiss nicht|behalte|souviens-toi|souvenez-vous|retiens|retenez|n['’]oublie pas|rappelle-toi|recuerda|acu[eé]rdate|no olvides|ricorda(?:ti)?|tieni a mente|non dimenticare|lembra-te|lembre-se|n[aã]o esque[cç]as|onthoud|vergeet niet)(?![\p{L}\p{N}])`;
const ASKS = new RegExp(String.raw`(?:^|[,;:–—(-]\s*)["“'‘]?(?:(?:and|so|then|also|but|ok(?:ay)?|yes|by the way|bitte|per favore|por favor)[,\s]+)*(?:please[,\s]+)?${REMEMBER}|\b(?:you (?:should|must|may|have to|need to|are to)|(?:could|will|would) you|(?:want|like|ask|asking|need) you to)\s+(?:please\s+|always\s+)?${REMEMBER}`, 'iu');
const BARE = /^\W*(?:(?:and|so|then|also|ok(?:ay)?|yes)[,\s]+)*(?:please[,\s]+)?(?:remember (?:that|this|it)|keep (?:that|this|it) in mind|(?:do not|don['’]t|never) forget (?:that|this|it)|make a note of (?:that|this|it)|merke? dir das|vergiss das nicht|retiens(?:-le| [cç]a)|recuérdalo|ricordalo|onthoud dat)(?:\s+about me)?(?:[,\s]+please)?\W*$/iu;
const isBare = (sentence) => BARE.test(sentence) && !/\?\s*$/.test(sentence);
const asks = (sentence) => isBare(sentence) || (ASKS.test(sentence) && !(/\?\s*$/.test(sentence) && !/\b(?:could|will|would) you\b/i.test(sentence)));

/** The sentences of a text, each with where it stands. */
function sentencesOf(text) {
  const out = [];
  for (const m of String(text).matchAll(/[^.!?\n]+(?:[.!?]+(?!\s|$)[^.!?\n]*)*[.!?]*/gu)) if (m[0].trim()) out.push({ start: m.index, end: m.index + m[0].length, text: m[0].trim() });
  return out;
}
/** Whether you asked, in so many words, that what stands from `start` to `end` be kept: in that sentence, or by "Remember that." beside it. */
function askedFor(text, start, end) {
  const all = sentencesOf(text);
  const said = all.map((s, i) => ({ ...s, i })).filter((s) => s.start < end && s.end > start);
  return said.length > 0 && said.every(({ i }) => asks(all[i].text) || (all[i + 1] && isBare(all[i + 1].text)) || (all[i - 1] && isBare(all[i - 1].text)));
}

const words = (text) => String(text || '').toLowerCase().replace(/[’]/g, "'").match(/[\p{L}\p{N}]+(?:'[\p{L}]+)?/gu) || [];
const plain = (text) => words(text).join(' ');
/** Whether two sentences say the same in the same words. */
export const sameWords = (a, b) => Boolean(plain(a)) && plain(a) === plain(b);

const FLIPS = new Set(['not', 'never', 'no', 'cannot', 'without']);
const LIKING = new Set(['like', 'love', 'prefer', 'enjoy', 'want', 'wish']), LOATHING = new Set(['dislike', 'hate', 'avoid', 'detest', 'loathe']);
const SMALL = new Set(['you', 'your', 'do', 'does', 'did', 'to', 'the', 'a', 'an', 'be', 'is', 'are', 'it', 'please', 'that', 'any', 'always', 'agents', 'agent', 'should', 'and', 'of', 'in', 'for', 'at', 'when']);
const PAIRS = [['short', 'long'], ['brief', 'long'], ['few', 'many'], ['less', 'more'], ['early', 'late'], ['formal', 'informal'], ['morning', 'evening'], ['morning', 'night'], ['plain', 'ornate'], ['slow', 'fast'], ['quiet', 'loud'], ['first', 'last'], ['before', 'after'], ['simple', 'complicated']];
function saysOf(claim) {
  let no = false;
  const rest = [];
  for (const w of words(claim)) {
    if (FLIPS.has(w) || w.endsWith("n't")) no = !no;
    else if (LOATHING.has(w.replace(/s$/, ''))) { no = !no; rest.push('like'); }
    else if (LIKING.has(w.replace(/s$/, ''))) rest.push('like');
    else if (!SMALL.has(w)) rest.push(w.length > 3 ? w.replace(/(?<!s)s$/, '') : w);
  }
  return { no, rest: [...new Set(rest)].sort() };
}
/** Whether two sentences about you plainly say the opposite: one with a "not" more, or "short" against "long". */
export function sayOpposite(a, b) {
  const x = saysOf(a), y = saysOf(b);
  if (!x.rest.length || x.rest.length !== y.rest.length) return false;
  const [onlyX, onlyY] = [x.rest.filter((w) => !y.rest.includes(w)), y.rest.filter((w) => !x.rest.includes(w))];
  if (!onlyX.length) return x.no !== y.no;
  return onlyX.length === 1 && x.no === y.no && PAIRS.some((pair) => pair.includes(onlyX[0]) && pair.includes(onlyY[0]));
}

// "You decided that Odile falls ill" is about the book. "You are ill" is not, whatever the agent calls it.
const STATE = /^(?:you|the (?:reader|person|user))\s+(?:(?:also|still|often|always|never|now|once|do not|don['’]t|does not|doesn['’]t)\s+)*(?:are|is|were|was|have|has|had|suffers?|suffered|struggles?|believes?|votes?|voted|supports?|owes?|earns?|sleeps?|feels?|takes?|drinks?|lives?|lost|love|loves)\b/i;
const YOURS = /^(?:your|the (?:reader|person|user)['’]s)\s/i;
/** Whether an agent means you with this, also when it does not say so. */
export function isAboutThePerson(input) {
  if (typeof input?.about === 'string' && /^(?:you|person|reader)$/i.test(input.about.trim())) return true;
  const claim = String(input?.claim || input?.title || input?.text || '').trim();
  return (STATE.test(claim) || (YOURS.test(claim) && CLOSE.others.test(claim))) && closeTopics(claim).length > 0;
}

/**
 * What an agent wants to keep about you, made into an entry, or `{ no: why }`.
 * said: your words it may rest on, `{ ref, text }`: the question it answers, and the one before. where: what you were asking about.
 */
export function keptAboutYou(act, { said = [], where = [] } = {}) {
  const claim = String(act?.claim || '').replace(/\s+/g, ' ').trim();
  const topic = String(act?.topic || '').trim().toLowerCase();
  if (!/^you(?:r|rs|['’]\w+)?\b/i.test(claim) || claim.length > 160) return { no: 'What is about the reader is one short sentence that begins with "You".' };
  if (/\b(?:probably|perhaps|maybe|might|seems?|apparently|likely|possibly|presumably|suggests?|tends? to)\b/i.test(claim)) return { no: 'Nothing about the reader is guessed.' };
  if (!ABOUT_YOU_TOPICS.includes(topic)) return { no: `What is about the reader needs a topic: ${ABOUT_YOU_TOPICS.join(', ')}.` };

  const [now, before] = said;
  // Of the question before, only what "Remember that." points at.
  const texts = now ? [now, ...(before && isBare(sentencesOf(now.text)[0]?.text || '') ? [before] : [])] : [];
  for (const { quote } of Array.isArray(act.evidence) ? act.evidence : []) {
    if (typeof quote !== 'string' || (quote.match(/[\p{L}\p{N}]+/gu) || []).length < 2) continue;
    for (const from of texts) {
      const found = locateQuote(from.text, quote);
      if (!found || isBare(found.quote)) continue;
      const last = sentencesOf(from.text).at(-1);
      const asked = from === before ? Boolean(last) && found.start >= last.start : askedFor(from.text, found.start, found.end);
      const its = closeTopics(claim), yours = closeTopics(found.quote);
      if (!asked && (!FREE.has(topic) || its.length || yours.length)) return { no: 'Health, belief, politics, love, money and other people are kept only when the reader asks for it in so many words.' };
      // What you asked for is what you said, and no more.
      if (yours.length ? its.some((x) => !yours.includes(x)) : its.length > 1) return { no: 'It says more about the reader than the words it rests on.' };
      return {
        entry: {
          kind: 'understanding', about: 'you', claim, topic, asked, sure: 1, note: 'You said so.',
          evidence: [{ ref: from.ref, quote: found.quote, for: true }, ...where.map(({ ref, workId, textId }) => ({ ref, workId, textId, note: 'Where you said it.', for: true }))],
        },
      };
    }
  }
  return { no: 'What is about the reader rests on their own words in the question you are answering, quoted exactly.' };
}

const later = (a, b) => {
  const at = (e) => String(e.at || e.updated || e.created || '');
  return at(b).localeCompare(at(a)) || String(b.id).localeCompare(String(a.id), undefined, { numeric: true });
};
/**
 * What agents keep about you, theirs all together, the latest first: `{ goes, stays }`. Taken back or answered with "not so",
 * it is neither. stays: kept before there was this rule, and nobody's business unless you asked. Of two that say the
 * opposite only the later one is in `goes`: a file may have come from another computer, or been written by hand.
 */
export function aboutYou(entries) {
  const held = entries.filter((e) => e.about === 'you' && e.status === 'held' && e.claim).sort(later);
  const mayGo = (e) => e.asked === true || closeTopics(e.claim).length === 0;
  const counts = held.filter((e, i) => !held.slice(0, i).some((newer) => sayOpposite(newer.claim, e.claim)));
  return { goes: counts.filter(mayGo), stays: counts.filter((e) => !mayGo(e)) };
}

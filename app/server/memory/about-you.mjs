// What agents may keep about you as a person: a sentence you said to one of them, word for word, with its day and the place.
// The agent only names the sentence. It is looked up here in your question, so there is nothing to conclude.
// The rule is no. Unasked, a sentence is kept only when every word of it is one of the few below, which say how you want
// answers and how you read and write. Anything else is kept when you ask for it.
import { apart, lettersOf, plain as small } from '../bare.mjs';
import { todayIso } from '../fs-atomic.mjs';

/** A text as its words are compared here, in its own case: the letters alone, one apostrophe and one hyphen. */
export const folded = (text) => lettersOf(String(text || '').replace(/[‘’‛ʼ´′]/g, "'")).replace(/[‐-―−]/g, '-');
const set = (text) => new Set(text.trim().split(/\s+/));
const NO = 'nor not no none never without neither nobody nothing';
const COUNT = 'half one two three four five six seven eight nine ten eleven twelve hundred thousand first second third fourth fifth';
const GRAMMAR = `a an the this these those that and or but so as than too very more most less least fewer much many few some any all both each every
  only just also even still again always often usually sometimes mostly rarely seldom ever when whenever while before after until during at in on of for from to
  into with about between by over under through if then because once twice other same own there here it its is are be being was were has have had which who whose`;
const GLUE = `${GRAMMAR} ${NO} ${COUNT} last next do does don't doesn't`;
const BOOK = `passage passages read reads reading write writes writing written chapter chapters scene scenes sentence sentences paragraph paragraphs page pages draft drafts novel
  novels novella book books story stories prose poem poems poetry essay essays dialogue dialogues monologue monologues description descriptions tense opening openings
  ending endings beginning beginnings title titles plot plots prologue epilogue narrator narrators character characters names word words footnote footnotes note
  notes comma commas dash dashes semicolon semicolons adverb adverbs adjective adjectives spelling grammar punctuation style outline outlines manuscript revise revises
  revising revision revisions edit edits editing`;
const ANSWER = `answer answers reply replies summary summaries list lists bullet bullets source sources quote quotes quotation quotations praise praising flatter flattery
  compliment compliments question questions emoji emojis jargon tone length heading headings table tables advice feedback explain explanation explanations example examples
  suggestion suggestions spoiler spoilers number numbers`;
const FORM = `short shorter shortest long longer longest brief plain plainly simple simply formal informal direct blunt honest detailed detail details dry clear clearly
  concise slow quick quickly fast exact precise literal numbered strict early late best better well briefly please`;
const WISH = `i i'd i'll me my like likes love hate prefer want need wish enjoy dislike try tend use avoid keep get give make show start begin finish`;
const HOURS = `morning mornings evening evenings night nights noon midnight afternoon afternoons day days daily week weeks weekly weekend weekends month months year hour
  hours minute minutes breakfast lunch dinner dawn dusk monday mondays tuesday tuesdays wednesday wednesdays thursday thursdays friday fridays saturday saturdays sunday
  sundays spring summer autumn winter january february march april may june july august september october november december`;
const PLAIN = set(GRAMMAR), OF_THE_BOOK = set(`${GLUE} ${BOOK} opens begins ends differ differs called named mean means stand stands show shows image images symbol symbols motif motifs metaphor metaphors
  verse verses stanza stanzas line lines moment episode section sections part parts text isn't aren't wasn't weren't can't won't`), SUBJECT = set(`${BOOK} ${ANSWER}`), MAY = set([GLUE, BOOK, ANSWER, FORM, WISH, HOURS].join(' ').replace(/ (?:was|were|has|have|had)\b/g, ''));
const TONGUES = 'english|french|german|spanish|italian|portuguese|dutch|swedish|danish|norwegian|finnish|polish|russian|ukrainian|czech|greek|turkish|arabic|hebrew|hindi|urdu|bengali|tamil|chinese|mandarin|japanese|korean|latin';
const PROSE = new RegExp(String.raw`\b(?:(?:first|second|third) person|point of view|bullet points|in (?:(?:plain|simple) )?(?:${TONGUES})|(?:british|american|canadian|australian) (?:spelling|english)|support my (?:claims|points)|(?<=i )work)\b|\b(?:past|present|future) (?=tense\b)`, 'gi');
const EMPTY = /\byour (?=(?:answers|replies|summaries)\b)|\b(?:in future|from now on|every time|at (?:all|least|most)|of course|as well)\b|(?<=\d)\s*[ap]m\b/gi;

const words = (text) => folded(text).toLowerCase().match(/[\p{L}\p{N}]+(?:'[\p{L}]+)?/gu) || [];
const plain = (text) => words(text).join(' ');

// ---------- one word and another, for the notes ----------
// Looked at in two ways. What a text says is taken strictly (`printed`). What must not go into a note is taken in every way it may be written (`waysOf`).
/** A text in its own letters and accents, however they are stored, without the signs that show nothing. */
const signed = (text) => String(text || '').replace(/[‘’‛ʼ´′]/g, "'").replace(/\u00AD(?=\s)/g, '-').normalize('NFKC').replace(/[‐‒−]/g, '-').replace(/[–—―]/g, ' ').replace(/\p{Cf}/gu, '');
const LETTER = String.raw`[\p{L}\p{N}][\p{L}\p{N}\p{M}]*`, PIECES = new RegExp(`${LETTER}(?:[-']${LETTER})*`, 'gu'), BROKEN = /(?<=\p{L}\p{M}*)-\s+(?=\p{L})/gu;
/** A word without the article before it and the 's behind it: l'île, dell'isola, Odile's. */
const alone = (word) => word.replace(/^(?:[cdjlmnst]|(?:jus|lors|puis|quoi)?qu|(?:d|n|s)?all|[dn]ell|un|quell)'(?=\p{L}{2})/iu, '').replace(/'s$/i, '');
/** The words that stand in a text, whole and with their accents. One that is broken over the end of a line is put together. parts: those a hyphen joins one by one as well. */
function printed(text, { parts = false } = {}) {
  const its = signed(text).toLowerCase(), all = ['', '-'].flatMap((by) => its.replace(BROKEN, by).match(PIECES) || []).flatMap((w) => [w, alone(w)]);
  return new Set(parts ? all.flatMap((w) => [w, ...w.split('-')]) : all);
}
/** A word in the letters people type: without accents, æ œ ß ø ł đ ı as they are typed, ü also as ue. */
const typed = (word) => [...new Set([word, word.replace(/[äöüøå]/gi, (c) => ({ å: 'aa' })[c.toLowerCase()] || `${lettersOf(small(c))}e`)])].map((w) => apart(small(lettersOf(w))).replace(/ı/g, 'i'));
/**
 * Every way a word may be written: whole without its hyphens and apostrophes, and each part of it and parts side by side.
 * `[{ word, ways }]`, word being that much of it as it stands there. A single letter beside an apostrophe or a hyphen is none.
 */
function waysOf(word) {
  const parts = word.split(/[-']/), out = [word.replace(/[-']/g, '')];
  for (let i = 0; i < parts.length; i++) for (let j = i + 1; j <= Math.min(parts.length, i + 4); j++) { const w = parts.slice(i, j).join(''); if (w.length > 1 || /\p{N}/u.test(w)) out.push(w); }
  return [...new Set(out)].map((w) => ({ word: w, ways: typed(w) }));
}
/** The words of a text for that, and each two side by side as one. */
function mayBeWritten(text) {
  const its = signed(String(text || '').replace(/\u200B/g, '-')).toLowerCase().replace(BROKEN, '-').match(PIECES) || [], one = [...new Set(its)];
  const pairs = [...new Set(its.slice(1).map((w, i) => `${its[i]}${w}`.replace(/[-']/g, '')))];
  return { words: one.map((w) => ({ whole: w, its: waysOf(w) })), pairs: pairs.map((w) => ({ word: w, ways: typed(w) })) };
}
const isNumber = (word) => /^\d{1,4}$/.test(word);
/** Whether two sentences say the same in the same words. */
export const sameWords = (a, b) => Boolean(plain(a)) && plain(a) === plain(b);

// ---------- the sentences of a question ----------
/** The sentences of a text, each with where it stands. A line is one too, unless it plainly goes on in the next. */
function sentencesOf(text) {
  const out = [];
  let start = 0;
  const end = (at) => {
    const raw = text.slice(start, at), lead = raw.match(/^\s*(?:(?:[-*•–]|\d+[.)])\s+)?/u)[0].length;
    if (/[\p{L}\p{N}]/u.test(raw)) out.push({ start: start + lead, end: start + raw.trimEnd().length, text: raw.slice(lead).trim() });
    start = at;
  };
  for (const m of text.matchAll(/[.!?…]+["”’»)\]]*(?=\s|$)|\n/gu)) {
    const before = text.slice(start, m.index), at = m.index + m[0].length;
    const goesOn = m[0] === '\n'
      ? /\S/.test(before) && /^[^\S\n]*\p{Ll}/u.test(text.slice(at)) || /(?:,|\b(?:and|or|but|not|when|if|because|that|than|while|so|the|a|to|of))[^\S\n]*$/i.test(before)
      : m[0] === '.' && /(?:^|[\s(])(?:Mrs?|Ms|Dr|Prof|St|Jr|Sr|vs|etc|e\.g|i\.e|z\.B|bzw|cf|No|[^\W\dI_])$/u.test(before);
    if (!goesOn) end(at);
  }
  end(text.length);
  return out;
}

const FILL = String.raw`(?:(?:and|so|then|also|but|ok(?:ay)?|yes|no|well|now|oh|hey|hi|ps|btw|by the way|one (?:more )?thing|please|bitte|per favore|por favor|claude|codex|gemini|antigravity)\b[\s,.:!–—-]*)*`;
const HOW = String.raw`(?:(?:can|could|will|would) you\s+|(?:I\s+(?:want|need|ask)|I(?:['’]d|\s+would)\s+like)\s+you\s+to\s+|you\s+(?:should|must|may|have to|need to|are to)\s+)?(?:(?:please|always|just)\s+)*`;
const KEEP = String.raw`(?:remember|keep in mind|bear in mind|(?:do not|don['’]?t|never) forget|make a note|save|write down)`;
const ABOUT = String.raw`(?:\s+(?:about|for)\s+me)?`;
const I = String.raw`(?:I|I['’]?(?:m|ve|d|ll)|my|mine|me|we|our)\b`;
// "Remember that I …", "Remember: I …", "Save this about me: I …". Not "remember to …", nor "remember that scene where I …".
const ASKS = new RegExp(String.raw`^${FILL}${HOW}${KEEP}(?:\s+(?:this|the following|it))?(?:\s+in mind)?${ABOUT}(?:\s*:\s*|\s+that\s+(?=(?:${I}|the|an?|this|these|when|if|in|on|at|after|before|he|she|they|it|you|no|nobody|everyone|never|always)\b)|\s+(?=${I}))`, 'iu');
const ASKS_NAMING = new RegExp(String.raw`^${FILL}${HOW}${KEEP}\s+that\s+(?=\p{Lu})`, 'iu'), NAMED = /\s+that\s+\p{Lu}[\p{L}'’-]*\s/u; // "Remember that Peter …"
const ASKS_ELSEWHERE = /^\W*(?:bitte\s+|per favore,?\s+|por favor,?\s+)?(?:merke? dir|denke? daran|vergiss nicht|behalte|souviens-toi|souvenez-vous|retiens|retenez|n['’]oublie pas|rappelle-toi|recuerda|acu[eé]rdate(?: de)?|no olvides|ricorda(?:ti)?|tieni a mente|non dimenticare|lembra-te(?: de)?|lembre-se(?: de)?|n[aã]o esque[cç]as|onthoud|vergeet niet)\s*(?::|,?\s*(?:dass|daß|que|che|dat)\s)\s*/iu;
// "Remember that.": it points back at what you said just before.
const BARE = new RegExp(String.raw`^${FILL}${HOW}(?:(?:remember|save|note|(?:do not|don['’]?t|never) forget|make a note of)\s+(?:that|this|it)|(?:keep|bear)\s+(?:that|this|it)\s+in mind|write\s+(?:that|this|it)\s+down)${ABOUT}(?:\s+(?:too|as well|always|please))*\s*(?:[.!…]*$|[,;]?\s*(?:and|then|but|please|thanks|thank you|ok(?:ay)?)\b)`, 'iu');
const BARE_ELSEWHERE = /^\W*(?:bitte\s+)?(?:merke? dir das|vergiss das nicht|retiens(?:-le| [cç]a)|recuérdalo|ricordalo|onthoud dat)\W*$/iu;
const isBare = ({ text }) => BARE.test(text.replace(new RegExp(String.raw`^(${FILL}(?:can|could|will|would) you\b.*)\?$`, 'iu'), '$1')) || BARE_ELSEWHERE.test(text);
/** Where in a sentence that asks for it what is to be kept begins; -1 when it does not ask. */
function asksFrom(text) {
  const m = ASKS.exec(text) || (NAMED.test(text) && ASKS_NAMING.exec(text)) || ASKS_ELSEWHERE.exec(text);
  return m ? m[0].length : -1;
}
const LONGEST = 20000; // longer than that it has a text of somebody's in it, and would be long to look through
// These ask as well, and say it in one: "From now on …", "You should always …", "Call me …".
const FOR_GOOD = new RegExp(String.raw`^${FILL}(?:(?:from now on|in future)\b(?![\s,:]*${I})|(?!${I}).*\b(?:from now on|in future)[.!]*$|you (?:should|must|have to|need to|are to) (?:always|never)\b)`, 'iu');
const CALL_ME = new RegExp(String.raw`^[Cc]all me (?!(?:A|An|The|When|If|Back|Later)\b)\p{Lu}[\p{L}'’.-]*(?: \p{Lu}[\p{L}'’.-]*){0,2}[.!]*$`, 'u');

const bare = (text) => String(text || '').replace(new RegExp(`^${FILL}`, 'iu'), '');
/** Whether a sentence only says how you want answers, or how you read and write. Of what was kept before: with "you" for "I". */
export function isOfHow(text, { ofOld = false } = {}) {
  const said = bare(text).replace(/^remember to\s+/i, '');
  if (said.length > 300 || /[^\p{L}\p{N}\s.,;:!'’()–—-]/u.test(said)) return false;
  const left = ofOld ? said.replace(/\byou(?=['’]d\b|\b)/gi, 'I').replace(/\byour\b/gi, 'my') : said;
  const order = /^(?:never|always|stop|do not|don['’]t|no more)\b/i.test(left) || /^(?:keep|make) (?:your |my |the |all )?(?:answers|replies|summaries|explanations)\b|^(?:answer|reply) (?:me )?(?:in|with|without|only|briefly|plainly|simply)\b/i.test(left);
  if (!order && !/^my\b/i.test(left) && !(/(?<![\p{L}\p{N}'’])I(?![\p{L}\p{N}])/iu.test(left) && !/^(?:do|does|which|who|whose|(?:read|write|edit|revise|answer|reply|quote|explain|list|give|show|use|keep|start|begin|finish|try|get)(?! I\b))\b/i.test(left))) return false;
  const its = words(left.replace(/^stop\b/i, '').replace(PROSE, ' prose ').replace(EMPTY, ' '));
  return its.some((w) => SUBJECT.has(w)) && its.every((w) => MAY.has(w) || isNumber(w));
}

// ---------- whose words they are ----------
const NOT_YOURS = '\u0000';
/** The text with what is quoted, and what is set after a colon ("This line is weak: …"), blotted out. */
function yoursOnly(text) {
  const out = text.split(''), blot = (from, to) => { for (let i = from; i < to; i++) if (out[i] !== '\n') out[i] = NOT_YOURS; };
  for (const find of [/```[\s\S]*?(?:```|$)/g, /^[^\S\n]*>.*$/gm, /“[^”]*(?:”|$)|«[^»]*(?:»|$)|„[^“”]*(?:[“”]|$)|"[^"]*(?:"|$)/g, /(?<![\p{L}\p{N}])[‘'](?=\S)[^\n]{0,600}?\S[’'](?![\p{L}\p{N}])/gu]) {
    for (const m of text.matchAll(find)) blot(m.index, m.index + m[0].length);
  }
  for (const m of text.matchAll(/:(?=\s|$)/g)) {
    if (out[m.index] === NOT_YOURS) continue;
    const before = text.slice(Math.max(0, m.index - 300), m.index), from = Math.max(before.lastIndexOf('\n'), ...[...before.matchAll(/[.!?…]\s/g)].map((x) => x.index)) + 1;
    const lead = before.slice(from).trim(), after = text.slice(m.index + 1), end = /^[^\S\n]*\n/.test(after) ? -1 : after.search(/\n\s*\n/); // set under it, it is all of the rest
    if (asksFrom(`${lead}:`) !== lead.length + 1) blot(m.index + 1, end < 0 ? text.length : m.index + 1 + end);
  }
  return out.join('');
}
const TO_DO = /\b(?:shorten|translate|correct|continue|rewrite|edit|proofread|fix|check|improve|polish|summari[sz]e|paraphrase|rephrase|reword|expand|tighten|trim|cut|review|critique|comment|revise)\b/i;

/** A question, taken apart: its sentences, and of each whether it is yours without a doubt (`own`), and whether it stands before any text to work on. */
function takenApart({ ref, text: raw, at }) {
  const text = String(raw || ''), left = yoursOnly(text);
  const all = sentencesOf(text).map((s) => ({ ...s, left: left.slice(s.start, s.end) }));
  const gap = (i) => (all[i + 1] ? text.slice(all[i].end, all[i + 1].start) : '');
  const asked = all.findIndex((s, i) => !isOfHow(s.left) && (TO_DO.test(s.left) || (/\b(?:this|these|following|below|here)\b/i.test(s.left) && asksFrom(s.left) < 0 && !isBare(s) && gap(i).includes('\n'))));
  const until = asked < 0 ? all.length : asked, end = all.findIndex((s, i) => /\n\s*\n/.test(gap(i)));
  // Asked for at the very end, or after an empty line, what stands above may be the text itself.
  const doubt = asked > 0 && ((asked === all.length - 1 && asked > 1) || (end >= 0 && end < asked));
  for (const [i, s] of all.entries()) Object.assign(s, { before: i < until, own: i < until && !doubt && (end < 0 || i <= end) });
  return { ref, at, all };
}

/**
 * Looks up the sentence an agent names by its words (`quote`), and makes an entry of it, or `{ no: why }`. What the agent
 * claims beside it is not looked at. said: `{ ref, text, at }`, the question it answers, and the one before. where: what you were asking about.
 */
export function keptAboutYou(act, { said = [], where = [] } = {}) {
  const named = [act?.quote, ...(Array.isArray(act?.evidence) ? act.evidence : []).map((ev) => ev?.quote)].map(plain).filter((x) => x.includes(' '));
  if (!named.length) return { no: 'Name the sentence of the reader, word for word, as "quote".' };
  if (said.some((x) => String(x.text || '').length > LONGEST)) return { no: 'The question is too long to look through.' };
  const [now, before] = said.map(takenApart);
  const keeps = (from, i) => {
    const s = from.all[i], start = asksFrom(s.left), next = from.all[i + 1];
    if (isBare(s)) return null;
    // "Remember that." points at the sentence just before it, and "Remember this." at the one after it.
    const pointedAt = from === now ? s.before && Boolean(next && isBare(next)) || (i === 1 && isBare(from.all[0]) && /\bthis\b/i.test(from.all[0].text)) || (i > 0 && /:$/.test(from.all[i - 1].left) && asksFrom(from.all[i - 1].left) === from.all[i - 1].left.length)
      : s.before && i === from.all.length - 1 && Boolean(now.all[0] && isBare(now.all[0]));
    const forGood = from === now && s.own && (FOR_GOOD.test(s.left) || CALL_ME.test(bare(s.left)));
    const asked = (from === now && start >= 0) || pointedAt || forGood;
    if (!asked && !(from === now && s.own && isOfHow(s.left))) return null;
    if (start < 0 && (/\?\W*$/.test(s.text) || s.left.includes(NOT_YOURS))) return null;
    const kept = (start < 0 ? s.text : s.text.slice(start).replace(/\?$/, '')).replace(/\s+/g, ' ').trim();
    if (words(kept).length < 2 || kept.length > 400) return null;
    return {
      kind: 'understanding', about: 'you', claim: kept, asked, sure: 1, note: 'You said so.', at: from.at,
      evidence: [{ ref: from.ref, quote: kept, for: true }, ...where.map(({ ref, workId, textId }) => ({ ref, workId, textId, note: 'Where you said it.', for: true }))],
    };
  };
  let there = false;
  for (const name of now ? named : []) for (const from of [now, before]) for (const [i, s] of (from?.all || []).entries()) {
    if (!` ${plain(s.text)} `.includes(` ${name} `)) continue;
    there = true;
    const entry = keeps(from, i);
    if (entry) return { entry };
  }
  return { no: there ? 'The reader has not asked for this to be kept. Unasked, only how they want answers, and how they read and write.' : 'It is no sentence of the reader in the question you are answering.' };
}

// ---------- notes for the work ----------
const OF_YOU = /\b(?:you|your|yours|yourself|readers?|user|i|me|my|mine|myself|we|us|our|ours)\b/i, WRITER = /\b(?:authors?|writers?)\b/i;
/** Whether it speaks of whoever wrote the text, and not by name. */
export const speaksOfTheWriter = (text) => WRITER.test(folded(text));
/** Whether an agent means you with this. */
export const isAboutThePerson = (input) => (typeof input?.about === 'string' && /^(?:you|person|reader)$/i.test(input.about.trim())) || OF_YOU.test(folded(input?.claim));
/** How many letters two words begin with alike. */
const shared = (a, b) => { let n = 0; while (n < a.length && a[n] === b[n]) n += 1; return n; };
const ENDING = /^(?:|s|es|e|d|ed|ing|ies|y|ied|n|en|er|em|a|o|as|os|\p{Script=Cyrillic}{1,2})$/u;
/** Whether it is one word, but for its ending: "lamps" and "lamp", and not "cancer" and "cancel". */
const isSame = (a, b) => { const n = shared(a, b); return a === b || (n >= 3 && ENDING.test(a.slice(n)) && ENDING.test(b.slice(n)) && (a.length === n || b.length === n || n >= 4)); };
const tokens = (text) => (signed(text).match(PIECES) || []).flatMap((w) => alone(w).split('-'));
const has = (there, word) => there.has(word.toLowerCase()) || [...there].some((t) => (/^\p{Lu}{2,}$/u.test(word) ? t === word.toLowerCase() : isSame(word.toLowerCase(), t)));
/** Whether a text says what the claim says: each word of it stands there, but for plain grammar. */
export function standsIn(claim, text) {
  const its = tokens(claim).filter((w) => !PLAIN.has(w.toLowerCase())), there = printed(text, { parts: true });
  return its.length > 0 && its.every((w) => has(there, w));
}

const NOBODY = set('he she they him her his hers them their theirs it someone somebody everyone one er sie ihr ihre il elle ils elles lui leur él ella ellos lei loro ele ela hij zij он она они');
const ARTICLE = set('der die das den ein eine le la les l un une el los las una il lo gli de het een det ett en');
const GERMAN = /(?<!\p{L})(?:der|die|das|den|dem|des|ein|eine|ist|sind|und|nicht|hat|für|steht|mit|auf|wird|zur|zum)(?!\p{L})/u; // there every noun has a capital, so it tells no name
const isFree = (word) => OF_THE_BOOK.has(word.toLowerCase()) || isNumber(word);
const isName = (word) => /^\p{Lu}\p{Ll}/u.test(word) && !isFree(word);
/**
 * Whether a sentence is about what stands in a text: it begins with something from there ("The lamp …", "Odile …"), and
 * nobody has a name in it who has none there, or in `others`, the texts it is set beside.
 */
function keepsTo(sentence, text, others = text) {
  const its = tokens(sentence).filter((w, i) => !isFree(w) && !(i === 0 && ARTICLE.has(w.toLowerCase()))), there = printed(text, { parts: true }), named = printed(others, { parts: true });
  return its.length > 0 && !NOBODY.has(its[0].toLowerCase()) && has(there, its[0]) && (GERMAN.test(sentence) || its.filter(isName).every((w) => has(named, w)));
}
/**
 * Whether a claim has a word of what else the agent was given (`told`), written in any way, that does not stand in the book
 * just as the claim has it. What may be yours counts in all its forms, a word of another book (`work`) only as it is.
 */
export function hasWhatWasTold(claim, book, told) {
  const [yours, others] = [false, true].map((of) => {
    const { words: its, pairs } = mayBeWritten(told.filter((x) => Boolean(x.work) === of).map((x) => x.text).join('\n\n'));
    return { words: new Set(its.flatMap((w) => w.its.flatMap((x) => x.ways))), pairs: new Set(pairs.flatMap((x) => x.ways)) };
  });
  const near = (a, b) => shared(a, b) >= Math.max(3, Math.min(a.length, b.length) - 2), there = printed(book), side = new Set(mayBeWritten(book).pairs.map((x) => x.word)), its = mayBeWritten(claim);
  const wasTold = (w) => [yours, others].some((x) => x.words.has(w) || x.pairs.has(w)) || [...yours.words].some((y) => near(y, w)) || [...others.words].some((y) => isSame(y, w));
  const stands = (w) => there.has(w) || OF_THE_BOOK.has(w);
  return its.words.some(({ whole, its: parts }) => !stands(whole) && !there.has(alone(whole)) && parts.some(({ word, ways }) => !stands(word) && ways.some(wasTold)))
    || its.pairs.some(({ word, ways }) => !stands(word) && !side.has(word) && ways.some((w) => yours.words.has(w) || others.words.has(w)));
}
/**
 * Whether a claim reads something into a passage of a book: each sentence keeps to the text it is from, one of its names or
 * telling words is in the passage, and none of them was only told.
 */
export function readsInto(claim, passages, { text, others = text, told }) {
  const there = printed(passages.join('\n\n'), { parts: true }), each = sentencesOf(claim.replace(/;\s/g, '. ')).map((s) => s.text);
  if (/[^\P{L}\p{Script=Latin}\p{Script=Cyrillic}]/u.test(claim)) return false; // here nobody could tell who is meant
  if (hasWhatWasTold(claim, others, told)) return false;
  return each.length > 0 && each.every((s) => keepsTo(s, text, others)) && tokens(claim).some((w) => !isFree(w) && w.length > 2 && ![NOBODY, ARTICLE].some((x) => x.has(w.toLowerCase())) && has(there, w));
}
/** The sentence of your question that these words name, `{ text, ref }`, when it is said of somebody who has a name in `text`, or null. */
export function saidOf(quotes, now, text) {
  if (!now || String(now.text || '').length > LONGEST) return null;
  const named = quotes.map(plain).filter((x) => x.includes(' '));
  const s = takenApart(now).all.find((x) => x.own && named.some((n) => ` ${plain(x.text)} `.includes(` ${n} `)));
  if (!s || /\?\W*$/.test(s.text) || s.left.includes(NOT_YOURS) || s.text.length > 400 || OF_YOU.test(folded(s.text)) || speaksOfTheWriter(s.text) || !keepsTo(s.text, text)) return null;
  const its = signed(text), name = tokens(s.text).some((w) => isName(w) && new RegExp(`(?<!\\p{L})${w}(?!\\p{L})`, 'u').test(its) && !new RegExp(`(?<!\\p{L})${w.toLowerCase()}(?!\\p{L})`, 'u').test(its));
  return name ? s.text.replace(/\s+/g, ' ') : null;
}

// ---------- the list ----------
const later = (a, b) => {
  const at = (e) => String(e.at || e.updated || e.created || '');
  return at(b).localeCompare(at(a)) || String(b.id).localeCompare(String(a.id), undefined, { numeric: true });
};
/** The day you said it. */
export const daySaid = (entry) => (entry.at ? todayIso(new Date(entry.at)) : entry.date || entry.created || '');
/**
 * What agents keep about you, theirs all together, the latest first: `{ goes, stays }`. Taken back or answered with "not so",
 * it is neither. stays: kept before there was this rule, and nothing you had asked for. Two that say the opposite both go,
 * each with its day.
 */
export function aboutYou(entries) {
  const held = entries.filter((e) => e.about === 'you' && e.status === 'held' && e.claim).sort(later);
  const mayGo = (e) => e.asked === true || Boolean(e.of) || isOfHow(e.claim, { ofOld: true });
  return { goes: held.filter(mayGo), stays: held.filter((e) => !mayGo(e)) };
}

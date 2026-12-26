// What agents may keep about you as a person: a sentence you said to one of them, word for word, with its day and the place.
// The agent only names the sentence. It is looked up here in your question, so there is nothing to conclude.
// The rule is no. Unasked, a sentence is kept only when every word of it is one of the few below, which say how you want
// answers and how you read and write. Anything else is kept when you ask for it.
import { todayIso } from '../fs-atomic.mjs';

const set = (text) => new Set(text.trim().split(/\s+/));
const GLUE = `a an the this these those that and or but nor not no none so as than too very more most less least fewer much many few some any all both each every
  only just also even still again always never often usually sometimes mostly rarely seldom when whenever while before after until during at in on of for from to
  into with without about between by over under through if then because once twice other same own there here it its is are be being which who whose
  do does don't doesn't half one two three four five six seven eight nine ten eleven twelve hundred thousand first second third fourth fifth last next`;
const BOOK = `read reads reading write writes writing written chapter chapters scene scenes sentence sentences paragraph paragraphs page pages draft drafts novel
  novels novella book books story stories prose poem poems poetry essay essays dialogue dialogues monologue monologues description descriptions tense opening openings
  ending endings beginning beginnings title titles plot plots prologue epilogue narrator narrators character characters names word words footnote footnotes note
  notes comma commas dash dashes semicolon semicolons adverb adverbs adjective adjectives spelling grammar punctuation style outline outlines manuscript revise revises
  revising revision revisions edit edits editing`;
const ANSWER = `answer answers reply replies summary summaries list lists bullet bullets source sources quote quotes quotation quotations praise praising flatter flattery
  compliment compliments question questions emoji emojis jargon tone length heading headings table tables advice feedback explain explanation explanations example examples
  suggestion suggestions spoiler spoilers`;
const FORM = `short shorter shortest long longer longest brief plain plainly simple simply formal informal direct blunt honest detailed detail details dry clear clearly
  concise slow quick quickly fast exact precise literal numbered strict early late best better well`;
const WISH = `i i'd i'll me my like likes love hate prefer want need wish enjoy dislike try tend use avoid keep get give show start begin finish`;
const HOURS = `morning mornings evening evenings night nights noon midnight afternoon afternoons day days daily week weeks weekly weekend weekends month months year hour
  hours minute minutes breakfast lunch dinner dawn dusk monday mondays tuesday tuesdays wednesday wednesdays thursday thursdays friday fridays saturday saturdays sunday
  sundays spring summer autumn winter january february march april may june july august september october november december`;
const OF_THE_BOOK = set(`${GLUE} ${BOOK} was were has have had opens begins ends differ differs called named`), SUBJECT = set(`${BOOK} ${ANSWER}`), MAY = set([GLUE, BOOK, ANSWER, FORM, WISH, HOURS].join(' '));
const TONGUES = 'english|french|german|spanish|italian|portuguese|dutch|swedish|danish|norwegian|finnish|polish|russian|ukrainian|czech|greek|turkish|arabic|hebrew|hindi|urdu|bengali|tamil|chinese|mandarin|japanese|korean|latin';
const PROSE = new RegExp(String.raw`\b(?:(?:first|second|third) person|point of view|in (?:${TONGUES})|(?:british|american|canadian|australian) (?:spelling|english)|support my (?:claims|points)|(?<=i )work)\b|\b(?:past|present|future) (?=tense\b)`, 'gi');
const EMPTY = /\b(?:in future|from now on|every time|at (?:all|least|most)|of course|as well)\b|(?<=\d)\s*[ap]m\b/gi;

const words = (text) => String(text || '').toLowerCase().replace(/[’]/g, "'").match(/[\p{L}\p{N}]+(?:'[\p{L}]+)?/gu) || [];
const plain = (text) => words(text).join(' ');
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
  const said = bare(text);
  if (said.length > 300 || /[^\p{L}\p{N}\s.,;:!'’()–—-]/u.test(said)) return false;
  const left = ofOld ? said.replace(/\byou(?=['’]d\b|\b)/gi, 'I').replace(/\byour\b/gi, 'my') : said;
  const order = /^(?:never|always|stop|do not|don['’]t|no more)\b/i.test(left);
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
    if (!words(kept).length || kept.length > 400) return null;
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
const whole = (list) => new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${list.trim().replace(/\s+/g, '|')})(?![\p{L}\p{N}])`, 'iu');
// You, and I, in the languages a book is likely to be in; and whoever reads or writes here.
const OF_YOU = whole(`you your yours yourself i me my mine myself we us our ours readers? users? (?:the|this)\\sperson who(?:ever)?\\s(?:wrote|writes|is\\swriting)
  ich mich mir mein\\p{L}{0,2} wir uns unser\\p{L}* du dich dir dein\\p{L}{0,2} euch leser(?:in)? nutzer(?:in)? je j moi mon ma mes suis nous notre nos tu toi ton ta tes vous votre vos lecteur lectrice
  utilisat\\p{L}+ yo mis soy estoy tengo usted lector(?:a)? usuari[oa] mi io mio miei mie sono ho tuo tua lettore lettrice utente eu meu minha sou estou tenho voc[êe] leitor(?:a)?
  ik mijn jij jouw lezer gebruiker jag jeg mig mitt ja jestem mam mój moja я меня мне мой моя мои мы ты вы ваш\\p{L}* читател\\p{L}*`);
const WRITER = whole(`(?:co)?authors? writers? novelists? essayists? auteure?s? autrice autor(?:a|in)? autore schriftsteller(?:in)? verfasser(?:in)? [ée]crivaine? escritor(?:a)? scrittore scrittrice schrijver författaren? forfatter(?:en)? автор\\p{L}* писател\\p{L}*`);
/** Whether it speaks of whoever wrote the text, and not by name. */
export const speaksOfTheWriter = (text) => WRITER.test(text);
/** Whether an agent means you with this. */
export const isAboutThePerson = (input) => (typeof input?.about === 'string' && /^(?:you|person|reader)$/i.test(input.about.trim())) || OF_YOU.test(String(input?.claim || ''));
const alike = (a, b) => {
  if (a === b) return true;
  let n = 0;
  while (n < a.length && a[n] === b[n]) n += 1;
  return n >= Math.max(4, Math.min(a.length, b.length) - 2);
};
/** Whether these passages say what the claim says: each word of it stands there, but for those that speak of any book. */
export function standsIn(claim, passages) {
  const [its, there] = [claim, passages.join(' ')].map((text) => words(String(text || '').replace(/['’]s\b/gi, '')));
  return its.length > 1 && its.every((w) => OF_THE_BOOK.has(w) || isNumber(w) || there.some((t) => alike(w, t)));
}

const NOBODY = set('he she they him her his hers them their theirs it someone somebody everyone one er sie ihr ihre il elle ils elles lui leur él ella ellos lei loro ele ela hij zij он она они');
const ARTICLE = set('der die das den ein eine le la les l un une el los las una il lo gli de het een det ett en');
const GERMAN = /(?<!\p{L})(?:der|die|das|den|dem|des|ein|eine|ist|sind|und|nicht|hat)(?!\p{L})/u; // there every noun has a capital, so it tells no name
const said = (text) => String(text || '').replace(/['’]s(?!\p{L})/gu, '').match(/[\p{L}\p{N}]+/gu) || [];
const isFree = (word) => OF_THE_BOOK.has(word.toLowerCase()) || isNumber(word);
const has = (there, word) => there.some((t) => alike(word.toLowerCase(), t) && Math.abs(t.length - word.length) < 4);
const isName = (word) => /^\p{Lu}\p{Ll}/u.test(word) && !isFree(word);
/**
 * Whether a sentence is about what stands in a text: it begins with something from there ("The lamp …", "Odile …"), and
 * nobody has a name in it who has none there, or in `others`, the texts it is set beside.
 */
function keepsTo(sentence, text, others = text) {
  const its = said(sentence).filter((w, i) => !isFree(w) && !(i === 0 && ARTICLE.has(w.toLowerCase()))), there = words(text), named = words(others);
  return its.length > 0 && !NOBODY.has(its[0].toLowerCase()) && has(there, its[0]) && (GERMAN.test(sentence) || its.filter(isName).every((w) => has(named, w)));
}
/** Whether a claim reads something into these passages: each sentence keeps to the text they are from, and one of its names or telling words is in them. */
export function readsInto(claim, passages, text, others = text) {
  const there = words(passages.join(' ')), each = sentencesOf(claim.replace(/;\s/g, '. ')).map((s) => s.text);
  if (/[^\P{L}\p{Script=Latin}\p{Script=Cyrillic}]/u.test(claim)) return false; // here nobody could tell who is meant
  return each.length > 0 && each.every((s) => keepsTo(s, text, others)) && said(claim).some((w) => !isFree(w) && w.length > 2 && ![NOBODY, ARTICLE].some((x) => x.has(w.toLowerCase())) && has(there, w));
}
/** The sentence of your question that these words name, `{ text, ref }`, when it is said of somebody who has a name in `text`, or null. */
export function saidOf(quotes, now, text) {
  if (!now || String(now.text || '').length > LONGEST) return null;
  const named = quotes.map(plain).filter((x) => x.includes(' '));
  const s = takenApart(now).all.find((x) => x.own && named.some((n) => ` ${plain(x.text)} `.includes(` ${n} `)));
  if (!s || /\?\W*$/.test(s.text) || s.left.includes(NOT_YOURS) || s.text.length > 400 || OF_YOU.test(s.text) || WRITER.test(s.text) || !keepsTo(s.text, text)) return null;
  const name = said(s.text).some((w) => isName(w) && new RegExp(`(?<!\\p{L})${w}(?!\\p{L})`, 'u').test(text) && !new RegExp(`(?<!\\p{L})${w.toLowerCase()}(?!\\p{L})`, 'u').test(text));
  return name ? { text: s.text.replace(/\s+/g, ' '), ref: now.ref } : null;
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
  const mayGo = (e) => e.asked === true || isOfHow(e.claim, { ofOld: true });
  return { goes: held.filter(mayGo), stays: held.filter((e) => !mayGo(e)) };
}

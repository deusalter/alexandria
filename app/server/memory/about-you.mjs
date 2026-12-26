// What agents may keep about you as a person: a sentence you said to one of them, word for word, with its day and the place.
// The agent only names the sentence. It is looked up here in your question, so there is nothing to conclude or to compare.
// What is nobody's business is kept only when you ask for it in so many words.
import { todayIso } from '../fs-atomic.mjs';

/** What it is about, as the agent says. The first four may be kept when you say them; the others only when you ask. */
export const ABOUT_YOU_TOPICS = ['work', 'aims', 'likes', 'never', 'health', 'belief', 'politics', 'love', 'money', 'others'];
const FREE = new Set(ABOUT_YOU_TOPICS.slice(0, 4));

// The agent names the topic, and may name it wrongly. These words tell as well. No such list is ever whole, so whatever is
// kept stands under the answer, too. One word too many costs you a "remember that".
const BE = String.raw`(?:am|['’]m|are|is|was|were|be|been|being|feel|felt|got|get)\s+(?:(?:so|very|too|quite|really|always|often|still|now|a bit|flat|not)\s+)*`;
const CLOSE = {
  health: new RegExp(String.raw`\b(?:health\w*|unwell|ill|illness\w*|sick\w*|diseas\w*|disorders?|syndrome|diagnos\w*|cancer|chemo\w*|tumou?rs?|diabet\w*|insulin|hiv|aids|covid|infect\w*|virus|stroke|seizures?|dementia|alzheimer\w*|parkinson\w*|sclerosis|arthritis|crohn\w*|heart (?:attack|condition|disease|failure)|blood pressure|depress\w*|anxi\w*|panic|bipolar|adhd|ocd|ptsd|trauma\w*|autis\w*|dyslexi\w*|dyscalculi\w*|dyspraxi\w*|stammer\w*|stutter\w*|epilep\w*|asthma\w*|allerg\w*|migraine\w*|headache\w*|insomnia\w*|sleep\w*|fatigue|exhaust\w*|medic(?:al|ation|ine)\w*|meds|pills?|tablets?|lithium|prozac|ritalin|\w*depressants?|opioids?|steroids?|doctors?|surgeons?|nurses?|clinic\w*|therap\w*|psych\w*|mental\w*|hospital\w*|surger\w*|operation|symptom\w*|pregnan\w*|miscarr\w*|infertil\w*|ivf|disab\w*|wheelchair|crutch\w*|hearing aids?|pain\w*|injur\w*|addict\w*|relaps\w*|rehab|alcohol\w*|drink(?:s|ing)?|drank|drunk|sober|smok(?:e|es|ed|ing)|drugs?|cocaine|heroin|cannabis|weed|overweight|obes\w*|anorexi\w*|bulimi\w*|eating disorder|diet\w*|dying|suicid\w*|(?:kill|hurt|harm|cut|starve)\w* myself|end(?:ing)? my life|grie(?:f|v\w*)|burn(?:ed|t)? ?out|deaf\w*|blind(?! to)|menopaus\w*)\b|\bcan(?:no|['’])t (?:walk|see|hear|breathe)\b`, 'i'),
  belief: /\b(?:belie(?:f|fs|ve|ves|ved|ver)|god|gods|jesus|christ|allah|buddha|bible|quran|koran|torah|gospel|faith\w*|relig\w*|church\w*|chapel|mosque|synagogue|temple|(?:to|at|after|before|sunday|attend) mass|mass on|sabbath|shabbat|ramadan|kosher|halal|pray\w*|christian\w*|catholic\w*|protestant\w*|orthodox|anglican\w*|lutheran\w*|methodist\w*|evangelical\w*|quaker\w*|mormon\w*|jehovah\w*|scientolog\w*|muslim\w*|islam\w*|jew|jews|jewish|judaism|hindu\w*|buddhis\w*|sikh\w*|pagan\w*|atheis\w*|agnostic\w*|baptis\w*|spiritual\w*)\b/i,
  politics: /\b(?:politic\w*|vot(?:e|es|ed|ing|er)|ballot|elections?|campaign\w*|support(?:s|ed|er|ing)?|democrat\w*|republican\w*|labour|labor party|the (?:left|right|greens)|tory|tories|conservatives?|liberals?|libertarian\w*|socialis\w*|social democrat\w*|communis\w*|marx\w*|lenin\w*|anarchis\w*|nationalis\w*|fascis\w*|feminis\w*|zionis\w*|left[- ]wing\w*|right[- ]wing\w*|government|parliament|president|prime minister|brexit\w*|trump\w*|(?:trade |labou?r )?union member|protest(?:s|ed|er|ers|ing)?|activis\w*|immigra\w*|refugee|asylum|abortion)\b/i,
  love: new RegExp(String.raw`\b(?:in love|love (?:him|her|them)|lovers?|girlfriend|boyfriend|wife|husband|widow\w*|spouse|partners?|fianc\w*|engaged to|marri\w*|marry|wedding(?! (?:scene|chapter))|divorc\w*|separated|dating|sex|sexual\w*|virgin|gay|lesbian|bisexual|homosexual\w*|asexual|heterosexual|trans|transgender|transsexual|non[- ]?binary|queer|polyam\w*|love affair|an affair|heartbr\w*|infidel\w*|cheat(?:ed|s|ing) on|left me|leaving me|dumped|(?:broke|breaking|break|split)[- ]?up|in a relationship|single again|crush on|${BE}single)\b`, 'i'),
  money: new RegExp(String.raw`\b(?:money|salar\w*|wages?|income|earn\w*|get paid|debts?|owe[sd]?|loans?|mortgage\w*|rent|savings|bank\w*|overdraft|afford\w*|tax(?:es)?|wealth\w*|inherit\w*|pension|benefits|welfare|gambl\w*|unemploy\w*|redundan\w*|laid off|fired|lost my job|out of work|penniless|${BE}(?:poor|rich|broke))\b|[$£€¥]\s?\d|\d\s?[$£€¥]`, 'i'),
  others: /\b(?:my|your|our|his|her|their)\s+(?:(?:late|own|old|best|ex|former|new|step|little|big|older|younger|elder|only|dead|poor)[- ]?)*(?:mother|father|mum|mummy|mom|dad|daddy|parents?|brothers?|sisters?|siblings?|twins?|sons?|daughters?|child|children|kids?|baby|grand\w+|gran|uncle|aunt\w*|cousins?|nephews?|nieces?|in-laws?|family|friends?|neighbou?rs?|colleagues?|co-?workers?|boss|manager|employees?|students?|pupils?|patients?|clients?|teacher|landlord|landlady|tenant|roommate|flatmate|housemate|ex)\b/i,
};
/** Which of these a sentence touches, by its words. */
export const closeTopics = (text) => Object.keys(CLOSE).filter((topic) => CLOSE[topic].test(String(text || '')));

const words = (text) => String(text || '').toLowerCase().replace(/[’]/g, "'").match(/[\p{L}\p{N}]+(?:'[\p{L}]+)?/gu) || [];
const plain = (text) => words(text).join(' ');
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
/** The lines right under "Remember about me:", up to an empty one. */
function listed(text, all) {
  const out = new Set();
  let on = false;
  for (const [i, s] of all.entries()) {
    const gap = i ? text.slice(all[i - 1].end, s.start) : '';
    on = on && gap.includes('\n') && !/\n[^\S\n]*\n/.test(gap);
    if (on) out.add(s);
    if (/:$/.test(s.text) && asksFrom(s.text) === s.text.length) on = true;
  }
  return out;
}
const LONGEST = 20000; // longer than that it has a text of somebody's in it, and would be long to look through

// ---------- whose words they are ----------
const NOT_YOURS = '\u0000';
// What may stand before a colon while what follows is still said of yourself.
const OF_MYSELF = new RegExp(String.raw`\b(?:about (?:me|myself)|my (?:rules|habits|likes|dislikes|wishes|preferences|way of working)|(?:what|how|things) I (?:like|want|prefer|need|work|do not like|don['’]?t like))\b[^:]*$|^${FILL}(?:note|rules?|important|first|second|third|again)?\s*$`, 'iu');
/** The text with everything that is somebody else's blotted out: what is quoted, and what is set after a colon ("This line is weak: …"). */
function yoursOnly(text) {
  const out = text.split(''), blot = (from, to) => { for (let i = from; i < to; i++) if (out[i] !== '\n') out[i] = NOT_YOURS; };
  for (const find of [/```[\s\S]*?(?:```|$)/g, /^[^\S\n]*>.*$/gm, /“[^”]*(?:”|$)|«[^»]*(?:»|$)|„[^“”]*(?:[“”]|$)|"[^"]*(?:"|$)/g, /(?<![\p{L}\p{N}])[‘'](?=\S)[^\n]{0,600}?\S[’'](?![\p{L}\p{N}])/gu]) {
    for (const m of text.matchAll(find)) blot(m.index, m.index + m[0].length);
  }
  for (const m of text.matchAll(/:(?=\s|$)/g)) {
    if (out[m.index] === NOT_YOURS) continue;
    const before = text.slice(Math.max(0, m.index - 300), m.index), from = Math.max(before.lastIndexOf('\n'), ...[...before.matchAll(/[.!?…]\s/g)].map((x) => x.index)) + 1;
    const lead = before.slice(from).trim(), after = text.slice(m.index + 1);
    if (OF_MYSELF.test(lead) || asksFrom(`${lead}:`) === lead.length + 1) continue;
    const list = /^[^\S\n]*\n/.test(after); // the rest is a text set under it
    if (!list && /\bI\b/.test(lead) && !new RegExp(String.raw`^\s*${I}`, 'iu').test(after)) continue; // "I like three things: …"
    const gap = list ? -1 : after.search(/\n\s*\n/);
    blot(m.index + 1, gap < 0 ? text.length : m.index + 1 + gap);
  }
  return out.join('');
}

const VERB = String.raw`(?:am|was|have|had|like|love|hate|want|write|work|prefer|need|do|don['’]?t|can|can['’]?t|cannot|never|always|usually|often|mostly|only|read|think|find|get|try|tend|enjoy|dislike|use|live|start|revise|draft|would|will|feel|also|still|really)\b`;
/** Whether you speak of yourself in it, in English: in another language the list of words above sees nothing, so there you have to ask. */
const ofYourself = (text) => /(?<![\p{L}\p{N}'’])I(?:['’](?:m|ve|d|ll))?(?![\p{L}\p{N}'’]|\s+\p{Ll}+i\b)/u.test(text)
  || new RegExp(String.raw`(?<![\p{L}\p{N}'’])i(?:['’]?(?:m|ve|d|ll)\b|\s+${VERB})`, 'iu').test(text)
  || /\b(?:my|mine|myself)\b/i.test(text)
  || (/\bme\b/i.test(text) && /\b(?:the|to|with|not|never|when|that|it|helps?|suits?|makes?|bores?|annoys?|and|of)\b/i.test(text));
const FOR_GOOD = new RegExp(String.raw`^${FILL}(?:never|always|do not|don['’]?t|stop|avoid|no more|only)\b|\b(?:from now on|in future|every time)\b`, 'iu'); // "Never praise me."
const ASKED_OF_THEM = new RegExp(String.raw`\?\W*$|^${FILL}(?:do|did|am|was|have|had|should|can|could|would|will|may|must|shall|might)\s+I\b|^${FILL}(?:what|why|how|where|who|which)\b.*\b(?:do|did|am|was|have|should|can|could|would|will)\s+I\b`, 'iu');
const TAKES_BACK = new RegExp(String.raw`^${FILL}${HOW}(?:forget|unlearn|delete|erase|(?:do not|don['’]?t|never|stop|need not) remember\w*|that is not so|that['’]s not so)\b`, 'iu');
const SOMEBODY_SAYS = /\b(?:says?|said|tells?|told|thinks?|thought|writes|wrote|asks?|asked|claims?|claimed|believes|swears|whispers?|shouts?|answers|answered|replies|replied)\b/i;
/** Why a sentence is none that you say of yourself, or null. */
function notSaidOfYou(text, own) {
  const first = own.search(/(?<![\p{L}\p{N}'’])I(?![\p{L}\p{N}])/u), before = own.slice(0, first < 0 ? own.length : first);
  if (new RegExp(String.raw`(?<![\p{L}\p{N}])${I}`, 'iu').test(text.replace(/./gsu, (c, i) => (own[i] === NOT_YOURS ? c : ' ')))) return 'These are somebody else’s words.';
  if (ASKED_OF_THEM.test(own)) return 'It is a question.';
  if (!FOR_GOOD.test(own) && SOMEBODY_SAYS.test(before) && (first >= 0 || own.includes(NOT_YOURS))) return 'These are somebody else’s words.';
  return null;
}

/**
 * Looks up the sentence an agent names, and makes an entry of it, or `{ no: why }`.
 * said: `{ ref, text, at }`, the question it answers, and the one before. where: what you were asking about.
 */
export function keptAboutYou(act, { said = [], where = [] } = {}) {
  const given = String(act?.topic || '').trim().toLowerCase();
  if (given && !ABOUT_YOU_TOPICS.includes(given)) return { no: `The topic is one of: ${ABOUT_YOU_TOPICS.join(', ')}.` };
  const named = [...(Array.isArray(act?.evidence) ? act.evidence : []).map((ev) => ev?.quote), act?.quote, act?.sentence, act?.claim].map(plain).filter((x) => x.includes(' '));

  if (said.some((x) => String(x.text || '').length > LONGEST)) return { no: 'The question is too long to look through.' };
  const [now, before] = said.map((x) => { const text = String(x.text || ''), own = yoursOnly(text), all = sentencesOf(text); return { ...x, text, own, all, asked: listed(text, all) }; });
  let no = null;
  const refuse = (why) => { no = no || why; };
  /** One sentence of a question, if it is one that may be kept. */
  const keeps = (from, i) => {
    const s = from.all[i], own = from.own.slice(s.start, s.end);
    if (isBare(s) || TAKES_BACK.test(own)) return refuse('It says what to do with a memory, and nothing of the reader.');
    const at = asksFrom(own), kept = (at < 0 ? s.text : s.text.slice(at).replace(/\?$/, '')).replace(/\s+/g, ' ').trim(), rest = at < 0 ? own : own.slice(at).replace(/\?$/, '');
    const asked = at >= 0 || from.asked.has(s)
      || (from === now ? Boolean(from.all[i + 1] && isBare(from.all[i + 1])) || (i === 1 && isBare(from.all[0]) && /\bthis\b/i.test(from.all[0].text)) : true);
    const why = notSaidOfYou(kept.length === rest.trim().length ? kept : at < 0 ? s.text : s.text.slice(at), rest);
    if (why) return refuse(why);
    if (!asked && !ofYourself(rest) && !FOR_GOOD.test(rest)) return refuse('It is not a sentence the reader says of themselves.');
    const close = closeTopics(kept);
    if (!asked && (close.length || (given && !FREE.has(given)))) return refuse('Health, belief, politics, love, money and other people are kept only when the reader asks for it in so many words.');
    if (kept.length > 400) return refuse('The sentence is too long.');
    const topic = close[0] || given;
    return {
      kind: 'understanding', about: 'you', claim: kept, ...(topic ? { topic } : {}), asked, sure: 1, note: 'You said so.', at: now.at,
      evidence: [{ ref: from.ref, quote: kept, for: true }, ...where.map(({ ref, workId, textId }) => ({ ref, workId, textId, note: 'Where you said it.', for: true }))],
    };
  };
  for (const name of now ? named : []) {
    for (const from of [now, before]) {
      if (!from) continue;
      for (const [i, s] of from.all.entries()) {
        if (!` ${plain(s.text)} `.includes(` ${name} `)) continue;
        // Of the question before, only what "Remember that." points at.
        if (from === before && (i !== from.all.length - 1 || !now.all[0] || !isBare(now.all[0]))) continue;
        const entry = keeps(from, i);
        if (entry) return { entry };
      }
    }
  }
  return { no: no || 'What is about the reader is one sentence of theirs in the question you are answering, word for word.' };
}

// ---------- notes about the book that speak of you ----------
const YOU = String.raw`(?:you|(?:the )?(?:reader|person|user))`;
const OF_YOU = new RegExp(String.raw`^(?:${YOU}|your)\b`, 'i');
const DEED = new RegExp(String.raw`^${YOU}(?:['’](?:ve|re|d))?\s+(?:(?:have|has|had|are|is|were|was|also|now|just|already|never|always|often|usually|do not|don['’]t|does not|doesn['’]t)\s+)*(?:decid|agree|settl|ma(?:ke|de|king)|set|cho+s|nam|call|mov|cut|plac|put|giv|gave|kill|wr[io]t|chang|keep|kept|plan|want|intend|us(?:e|es|ed|ing)\b|end|open|start|begin|began|begun|add|drop|let|turn|tell|told|said|say|split|merg|invent|describ|renam|introduc|reject|replac|treat|refer|spell)\w*`, 'i');
const WISH = new RegExp(String.raw`^${YOU}\s+(?:\S+\s+){0,3}?(?:keep|kept|plan|want|intend|us(?:e|es|ed|ing)\b|start|begin|began|say|said|tell|told|agree)\w*`, 'i');
const BOOK = /\b(?:book|novel|novella|stor(?:y|ies)|draft|manuscript|chapters?|scenes?|pages?|paragraphs?|prologue|epilogue|ending|title|plot|narrators?|characters?|hero(?:ine)?s?|protagonist|antagonist|villain|murderer|killer|victim|poems?|essay|tense|dialogue)\b/i;
const OF_ANOTHER = /\bthat\s+(?!you\b|your\b|the (?:reader|person|user)\b)\S+|\bwants?\s+(?:(?:the|every|each)\s+)?[\p{L}'’-]+\s+to\s/iu;
/** Whether it tells what you did with the book ("You are setting chapter two in a church."), and nothing of yourself. */
function ofTheBook(claim) {
  if (/^your\b/i.test(claim)) return BOOK.test(claim);
  if (!DEED.test(claim)) return false;
  return !closeTopics(claim).length || (!/\byou(?:r|rs|rself)?\b/i.test(claim.replace(OF_YOU, '')) && (OF_ANOTHER.test(claim) || (BOOK.test(claim) && !WISH.test(claim))));
}
const claimOf = (input) => String(input?.claim || input?.title || input?.text || '').trim();
const STATE = new RegExp(String.raw`^${YOU}\s+(?:(?:also|still|often|always|never|now|once|do not|don['’]t|does not|doesn['’]t)\s+)*(?:are|is|were|was|have|has|had|suffers?|suffered|struggles?|believes?|votes?|voted|supports?|owes?|earns?|sleeps?|feels?|takes?|uses?|drinks?|lives?|lost|love|loves)\b`, 'i');
/** Whether an agent means you with this, also when it does not say so. */
export function isAboutThePerson(input) {
  if (typeof input?.about === 'string' && /^(?:you|person|reader)$/i.test(input.about.trim())) return true;
  const claim = claimOf(input);
  return (STATE.test(claim) || (/^your\b/i.test(claim) && CLOSE.others.test(claim))) && closeTopics(claim).length > 0 && !ofTheBook(claim);
}
export const speaksOfYou = (entry) => entry?.about === 'you' || OF_YOU.test(claimOf(entry));
/**
 * What an agent notes for the work, and yet of you: why it is not kept, or null. It tells what you did with the book, and
 * rests on words of yours. said: your words, `{ text }`, where they are known.
 */
export function notForTheWork(act, said = null) {
  const claim = [act?.claim, act?.title, act?.text, act?.question, act?.summary].map((x) => String(x || '').trim()).filter((x) => OF_YOU.test(x)).sort((a, b) => ofTheBook(a) - ofTheBook(b))[0];
  if (!claim) return null;
  if (!ofTheBook(claim)) return 'This is about the reader. Name the sentence they said, with "about": "you".';
  const quotes = (Array.isArray(act.evidence) ? act.evidence : []).map((ev) => plain(ev?.quote)).filter((x) => x.includes(' '));
  const its = closeTopics(claim);
  const found = said ? quotes.some((q) => said.some(({ text }) => sentencesOf(String(text || '')).some((s) => ` ${plain(s.text)} `.includes(` ${q} `) && closeTopics(s.text).every((x) => its.includes(x))))) : quotes.length > 0;
  return found ? null : 'A note that speaks of the reader needs the words of theirs it rests on, as "quote".';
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
 * it is neither. stays: kept before there was this rule, and nobody's business unless you asked. Two that say the opposite
 * both go, each with its day.
 */
export function aboutYou(entries) {
  const held = entries.filter((e) => e.about === 'you' && e.status === 'held' && e.claim).sort(later);
  const mayGo = (e) => e.asked === true || closeTopics(e.claim).length === 0;
  return { goes: held.filter(mayGo), stays: held.filter((e) => !mayGo(e)) };
}

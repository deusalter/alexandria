// The words an agent's question on the morning page is about. The agent names them by a number and never says what they mean: the app
// takes them from the archive, sets them beside the question, and holds the question against them. Why: docs/design/morning.md.
import { sentences } from '../ui/desk/sentences.js';

const MOST = 45, FEW = 24; // words that stand beside a question; with more than a few of them there is room for one thing less
const long = (s) => (s.match(/\S+/g) || []).length;

/** A text in pieces that can stand beside a question, as [from, to]: its sentences, a very long one cut after a clause. A piece something was cut out of is not one. */
function pieces(text) {
  const out = [];
  for (const [a, b] of sentences(text)) {
    if (long(text.slice(a, b)) <= MOST) { out.push([a, b]); continue; }
    let from = a, to = a;
    for (const end of [...[...text.slice(a, b).matchAll(/[;:]\s+|[—–]\s*/g)].map((m) => a + m.index + m[0].length), b]) {
      if (to > from && long(text.slice(from, end)) > MOST) { out.push([from, to]); from = to; }
      to = end;
    }
    out.push([from, to]);
  }
  return out.filter(([a, b]) => { const s = text.slice(a, b); return /[\p{L}\p{N}]/u.test(s) && !s.includes('[…]') && long(s) <= MOST; });
}

/** Numbers what may be asked about. runs: a text as it is sent, in order: a string, or { ref, text } for words of the person or of a book.
    Gives the text with a number before each piece, and keeps in `all` where each is. */
export function number(runs, all) {
  return runs.map((run) => {
    if (typeof run === 'string') return run;
    let out = '', done = 0;
    for (const [from, to] of pieces(run.text)) { all.push({ run, from, to }); out += `${run.text.slice(done, from)}{${all.length}} `; done = from; }
    return out + run.text.slice(done);
  }).join('');
}

// ---------- a question held against the words ----------
const plain = (s) => s.normalize('NFC').replace(/[‘’ʼ]/g, "'").replace(/[“”„«»]/g, '"').replace(/[*_]/g, '').replace(/\s+/g, ' ');
const tokens = (s) => [...s.matchAll(/[\p{L}\p{N}\p{M}]+(?:'[\p{L}]+)*/gu)].map((m) => ({ at: m.index, word: m[0] }));
const bare = (w) => w.toLowerCase().replace(/'s$|'$/, '');
const COUNT = { two: 2, twice: 2, second: 2, three: 3, third: 3, thrice: 3, four: 4, fourth: 4, five: 5, fifth: 5, six: 6, sixth: 6, seven: 7, seventh: 7, eight: 8, eighth: 8, nine: 9, ninth: 9, ten: 10, tenth: 10, eleven: 11, eleventh: 11, twelve: 12, twelfth: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, dozen: 12, hundred: 100, thousand: 1000, million: 1e6 };
const numberOf = (w) => (/^\d/.test(w) ? String(Number(/^\d+/.exec(w)[0])) : Object.hasOwn(COUNT, w) ? String(COUNT[w]) : null);
const DAYS = /\b(?:yesterday|today|tonight|tomorrow|anniversary|birthday|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?|january|february|april|june|july|august|september|october|november|december|(?:last|this|next|past) (?:night|day|week|weekend|month|year|morning|afternoon|evening|spring|summer|autumn|fall|winter)|ago)\b/gi;
// A capital says nothing about these: a question may begin with them.
const BEGINS = new Set('what which who whom whose when where why how do does did don doesn didn is are was were isn aren wasn weren has have had hasn haven hadn can could couldn will would won wouldn shall should shouldn may might must if in on at of to for from by with without within after before between among about against behind beneath beyond during into like near over through toward towards under until upon while and or but so as than then now once suppose say tell a an the this that these those it its he she they we you your yours my mine our ours his her hers their theirs him them there here not no any some all each every either neither nor both one another other more most much many having being looking reading given is it\'s'.split(' '));

/** What a question names that is not in the words it is about: a name, a number, a day or a quotation. Null when there is nothing. */
export function notIn(question, words) {
  const q = plain(question), own = plain(words), low = own.toLowerCase(), has = new Set(tokens(own).flatMap(({ word }) => [bare(word), word.toLowerCase()])), counts = new Set([...has].map(numberOf).filter(Boolean));
  for (const m of [...q.matchAll(/"([^"]+)"/g), ...q.matchAll(/(?<![\p{L}\p{N}])'([^']+(?:'\p{L}[^']*)*)'(?![\p{L}\p{N}])/gu)]) {
    const said = m[1].trim().replace(/[\s.,;:!?…]+$/, '').toLowerCase();
    if (said && !low.includes(said)) return `“${m[1].trim()}”`;
  }
  for (const [day] of q.matchAll(DAYS)) if (!new RegExp(`\\b${day}\\b`, 'i').test(own)) return `“${day}”`;
  for (const { at, word } of tokens(q)) {
    const w = bare(word), n = numberOf(w);
    if (n !== null) { if (!has.has(w) && !counts.has(n)) return `“${word}”`; continue; }
    if (!/^\p{Lu}/u.test(word) || /^I(?:'|$)/.test(word) || has.has(w)) continue;
    const first = !/[\p{L}\p{N}]/u.test(q.slice(0, at)) || /[.?!:]["')]*\s*["'(]*$/.test(q.slice(0, at));
    if (!first || !BEGINS.has(w.split("'")[0])) return `“${word}”`;
  }
  return null;
}

/** A question as an agent asked it, { text, about: '12' or '12-13' }, with the words themselves: { question: { text, about, words } }, or { wrong }. all: what was numbered for it. */
export function besideWords({ text, about } = {}, all) {
  const said = String(text ?? '').trim(), named = /^[{(#]?(\d+)[)}]?(?:\s?[-–,]\s?[{(#]?(\d+)[)}]?)?$/.exec([].concat(about ?? '').join('-').trim());
  if (!named) return { wrong: '“about” has to be the number of the sentence the question is about: 12, or 12-13.' };
  const a = all[named[1] - 1], b = all[(named[2] || named[1]) - 1];
  if (!a || !b) return { wrong: `there is no sentence ${a ? named[2] : named[1]}.` };
  if (a.run !== b.run || b.from < a.from) return { wrong: 'the sentences it is about have to follow one another in one text.' };
  const words = a.run.text.slice(a.from, b.to).trim();
  if (words.includes('[…]') || (a !== b && long(words) > MOST)) return { wrong: `the sentences it is about are more than ${MOST} words. Name fewer.` };
  if (sentences(said).length > 1) return { wrong: 'the question has to be one sentence.' };
  const more = notIn(said, words);
  return more ? { wrong: `${more} is in the question and not in the sentence it is about. The question has to stand on that sentence alone.` } : { question: { text: said, about: a.run.ref, words }, full: long(words) > FEW };
}

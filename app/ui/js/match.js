/* Words found in text. Accents, capitals and curly quotes do not count, nor the vowel signs of Arabic and Hebrew; the original
   keeps its length, so that what is found can be marked in it. "quoted words" are a phrase, whatever stands between them; the last word may still be growing. */
const PLAIN = { '’': "'", '‘': "'", '“': '"', '”': '"', '–': '-', '—': '-', 'ø': 'o', 'Ø': 'O', 'ł': 'l', 'Ł': 'L', 'đ': 'd' };
const LATIN = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Arabic}\p{Script=Hebrew}ёЁ]/u, CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/u;
export const fold = s => String(s || '').replace(/[^\x00-\x7f]/g, c => PLAIN[c] || (LATIN.test(c) ? c.normalize('NFD')[0] : c)).toLowerCase().replace(/ς/g, 'σ');
/** What a word is made of, for a class in a regular expression: letters, digits, and in the scripts of India the signs that
    spell their vowels too. Not so in Thai and Khmer, which put no spaces between words. */
export const WORD = '\\p{L}\\p{N}\\u0900-\\u0963\\u0966-\\u096f\\u0971-\\u0dff';
const LETTER = new RegExp(`[${WORD}]`, 'u'), BETWEEN = new RegExp(`[^${WORD}]+`, 'u'), ENDS = new RegExp(`^[^\\p{L}\\p{N}]+|[^${WORD}]+$`, 'gu');
// Signs over and under letters, and the stroke that lengthens a word: they stay in the text, and a term is found through them.
const SIGN = '[\\u0300-\\u036f\\u0591-\\u05bd\\u05bf\\u05c1\\u05c2\\u05c4\\u05c5\\u05c7\\u0610-\\u061a\\u0640\\u064b-\\u065f\\u0670\\u06d6-\\u06ed]', SIGNS = new RegExp(SIGN, 'g'), SIGNED = new RegExp(SIGN);

/** Letters that are printed as one: Cæsar is found as Caesar, and the other way about. */
const JOINED = /([æœß]|ae|oe|ss)/, ONE = /[æœß]/, OTHER = { 'æ': 'ae', 'œ': 'oe', 'ß': 'ss', ae: 'æ', oe: 'œ', ss: 'ß' };
const HALF = /[aos]$/, GROWN = { a: 'æ', o: 'œ', s: 'ß' }; // vertebra, on the way to vertebræ
/** A word as a regular expression finds it, however those letters are printed. grows: it may be half typed. sign: what may
    stand between its letters. */
export const spelled = (w, grows, sign = '') => {
  const as = s => [...s].map(c => c.replace(/[.*+?^${}()|[\]\\]/, '\\$&')).join(sign);
  return w.split(JOINED).filter(Boolean).map((x, i, all) => OTHER[x] ? `(?:${as(x)}|${as(OTHER[x])})`
    : grows && i === all.length - 1 && HALF.test(x) ? as(x.slice(0, -1)) + (x.length > 1 ? sign : '') + `(?:${x.at(-1)}|${GROWN[x.at(-1)]})` : as(x)).join(sign);
};

/** Words that say nothing of a passage by themselves, when a book is looked for by its title. */
export const COMMON = new Set('a an and as at by for from in is it of on or the to with de del la le les des du el los las un une der das und il lo'.split(' '));
const ASKING = new Set('who whom whose what which when where why how there then than'.split(' ')); // among the small ones, but Nearest looks for them
/** And those that say little of a passage when others were typed beside them. */
const SMALL = new Set([...COMMON, ...'i me my we us our you your he him his she her its they them their this that was were be been am are has have had do did not no but so if'.split(' '), ...ASKING]);
export const isSmall = word => SMALL.has(word);
/** What tells among the words that were typed: all but the small ones, or all of them when there are no others. */
export const telling = terms => { const some = terms.filter(t => !SMALL.has(t.s)); return some.length ? some : terms; };

/** Whether so much was typed that all of it in a row is what is meant, also while the last word is still growing: two words that tell, and one after them. */
export const isPhrase = words => words.join(' ').split(/\s+/).slice(0, -1).filter(w => !SMALL.has(w)).length > 1;

const PIECES = /[\u0400-\u052f][\u0300-\u036f]|[\u1100-\u11ff\u3099\u309a\u0958-\u095f\u09dc-\u09df\u0a33-\u0a5e\u0b5c\u0b5d]/;
/** A letter can come in pieces from another computer, й as и and its bow, 한 as three signs: here it is one again. The
    dotted letters of India (ड़) are written as one sign or as two: here always as two. */
export const unbroken = s => (PIECES.test(s = String(s || '')) ? s.normalize('NFC') : s);
/** What was typed, as terms: { s, whole }. whole: the word ends where the term ends. The text to look through
    is to be `unbroken` before it is folded, as what was typed is. */
export function termsOf(typed) {
  const out = [], q = fold(String(typed || '').normalize('NFC')).replace(SIGNS, ''), rx = /"([^"]*)("?)|([^\s"]+)/g; let m;
  while ((m = rx.exec(q))) {
    const quoted = m[3] == null, s = (quoted ? m[1].replace(/\s+/g, ' ') : m[3]).replace(ENDS, '');
    if (s) out.push({ s, whole: quoted ? !!m[2] : rx.lastIndex < q.length });
  }
  return out;
}
/** Where a term next stands in folded text: [from, to], or null. */
function span(text, { s, whole }, from = 0) {
  if (SIGNED.test(text) && !CJK.test(s)) {
    const letters = s.split(BETWEEN).map((w, i, all) => spelled(w, !whole && i === all.length - 1, SIGN + '*')).join(`(?:[^${WORD}]|${SIGN})+`), rx = new RegExp(`(?<![${WORD}]${SIGN}*)${letters}${SIGN}*${whole ? `(?!${SIGN}*[${WORD}])` : ''}`, 'gu');
    rx.lastIndex = from; const m = rx.exec(text); return m && [m.index, m.index + m[0].length];
  }
  const phrase = s.includes(' ');
  if (phrase || ((s.search(JOINED) >= 0 || (!whole && HALF.test(s))) && (ONE.test(text) || ONE.test(s)))) { const rx = new RegExp(`(?<![${WORD}])${(phrase ? s.split(BETWEEN) : [s]).map((w, i, all) => spelled(w, !whole && i === all.length - 1)).join(`[^${WORD}]+`)}${whole ? `(?![${WORD}])` : ''}`, 'gu'); rx.lastIndex = from; const m = rx.exec(text); return m && [m.index, m.index + m[0].length]; }
  const cjk = CJK.test(s);
  for (let i = text.indexOf(s, from); i >= 0; i = text.indexOf(s, i + 1)) {
    if (!cjk && i && LETTER.test(text[i - 1])) continue;
    if (!cjk && whole && i + s.length < text.length && LETTER.test(text[i + s.length])) continue;
    return [i, i + s.length];
  }
  return null;
}
export const seek = (text, term, from) => { const at = span(text, term, from); return at ? at[0] : -1; };
export const holds = (text, terms) => terms.length > 0 && terms.every(t => seek(text, t) >= 0);
const ended = t => (t.whole ? t : { ...t, whole: true });
/** The same, each word to its end. */
export const holdsWhole = (text, terms) => holds(text, terms.map(ended));
/** The terms as they are looked for in this folded text: a word that stands whole in it is not looked for in longer ones ("lit" is not in "little"
    then); one that stands nowhere may still be growing. */
export function grownIn(text, terms) {
  if (terms.every(t => t.whole)) return terms;
  const sure = terms.map(t => (!t.whole && seek(text, ended(t)) >= 0 ? ended(t) : t)), last = terms.at(-1);
  // A phrase that stands here with its last word still growing is what is meant, though that word is whole elsewhere.
  return sure.at(-1) !== last && isPhrase(terms.map(t => t.s)) && !span(text, inARow(sure)) && span(text, inARow(terms)) ? [...sure.slice(0, -1), last] : sure;
}

/** Whether the last word typed stands in this folded text, whole or with an ending of its own. */
export const hasLast = (text, terms) => ['', 's', "'s", 'es', 'ed', 'ing'].some(end => seek(text, { s: terms.at(-1).s + end, whole: true }) >= 0);
/** Whether it stands there only in longer ones ("little" for "lit"), and not with an ending of its own either ("lamps" for "lamp"). */
export const outgrown = (text, terms) => seek(text, terms.at(-1)) >= 0 && !hasLast(text, terms);

/** All the words in a row, as they were typed, looked for as one: to the letter, and with the last of them still growing. */
const inARow = (terms, whole = terms.at(-1)?.whole) => (terms.length ? { s: terms.map(t => t.s).join(' '), whole } : null);
/** The row that is looked for in a text that has them as `here`. */
const asTyped = (terms, here) => inARow(isPhrase(terms.map(t => t.s)) ? terms : here);
const everyOne = (text, term) => { const out = []; for (let x = term && span(text, term); x; x = span(text, term, x[1])) out.push(x); return out; };
/** How well something says what was typed, the best first: the words to the letter and in a row; a phrase of which only the last word grows; the words to the
    letter close together, or far apart; then the same with the last of them still growing ("sea" is in "season" too). The server says it of a note the same way. */
export const HOW = { row: 0, phrase: 1, near: 2, apart: 3, rowGrows: 4, nearGrows: 5, apartGrows: 6 };
/** Which of these folded paragraphs says it best, the first of those that say it equally well: { at, how }. at is -1 when none has all the words. */
export function saysIt(paragraphs, terms) {
  const whole = terms.map(ended), grows = whole.some((t, i) => t !== terms[i]), row = isPhrase(terms.map(t => t.s)) ? HOW.phrase : HOW.rowGrows, first = [];
  for (let i = 0; i < paragraphs.length; i++) {
    const p = paragraphs[i]; if (!holds(p, terms)) continue;
    if (span(p, inARow(whole))) return { at: i, how: HOW.row };
    const all = !grows || holds(p, whole), how = grows && first[row] == null && (!all || row === HOW.phrase) && span(p, inARow(terms)) ? row : all ? HOW.near : HOW.nearGrows; first[how] ??= i;
  }
  const how = first.findIndex(i => i != null); return how < 0 ? { at: -1, how: grows ? HOW.apartGrows : HOW.apart } : { at: first[how], how };
}
/** The paragraph to begin at when something long is shown: the one that says it best, or, where none has all the words, the first that has the most of
    those that tell, the paragraph after it counted with it. */
export function beginsAt(paragraphs, terms) {
  const { at } = saysIt(paragraphs, terms); if (at >= 0) return at;
  const tell = telling(terms).map(t => (paragraphs.some(p => seek(p, ended(t)) >= 0) ? ended(t) : t)), has = paragraphs.map(p => tell.map(t => seek(p, t) >= 0));
  let most = 0, best = 0;
  has.forEach((here, i) => { const n = here.some(Boolean) ? here.filter((is, w) => is || has[i + 1]?.[w]).length : 0; if (n > most) { most = n; best = i; } });
  return best;
}
/** Where a folded text says it best: where the words stand in a row, or else where those that tell stand closest together. [from, to] of the first of them, or null. */
export function bestIn(text, terms) {
  if (!terms.length) return null;
  const typed = terms; terms = grownIn(text, terms); const row = span(text, inARow(terms, true)) || span(text, asTyped(typed, terms)); if (row) return row;
  const found = telling(terms).flatMap((t, which) => everyOne(text, t).map(x => [...x, which])).sort((a, b) => a[0] - b[0]), near = new Map();
  let best = null, most = 0, wide = Infinity;
  for (let i = 0, j = 0; j < found.length; j++) {
    near.set(found[j][2], (near.get(found[j][2]) || 0) + 1);
    for (; near.get(found[i][2]) > 1; i++) near.set(found[i][2], near.get(found[i][2]) - 1);
    const over = found[j][1] - found[i][0]; if (near.size > most || (near.size === most && over < wide)) { best = found[i]; most = near.size; wide = over; }
  }
  return best && best.slice(0, 2);
}

const TOGETHER = 350, MANY = 8; // letters from the first word to the last, and as many words are looked for
/** The words to look for where nothing holds all that was typed: those that tell, without the s of a plural, as the beginnings of longer words. None for one word. */
export function nearTerms(typed) {
  const out = new Map(), said = termsOf(String(typed || '').replace(/["“”]/g, ' ')); if (said.length < 2) return [];
  const tell = said.filter(t => !SMALL.has(t.s) || ASKING.has(t.s));
  for (const { s, whole } of tell.length ? tell : said) { const stem = s.length > 3 ? s.replace(/(?<=[^s])s$/, '') : s; out.set(stem, { s: stem, whole: whole && s.length < 4 }); }
  const all = [...out.values()], long = [...all].sort((a, b) => b.s.length - a.s.length).slice(0, MANY);
  return all.filter(t => long.includes(t));
}
/** Where folded paragraphs hold most of these words close together: { n, wide, at }, how many of them, over how many letters, and which
    paragraph says the most of them. Null where they hold no more than half. */
export function mostOf(paragraphs, terms) {
  const found = [], near = new Map(); let past = 0, best = null;
  paragraphs.forEach((p, at) => { terms.forEach((t, which) => { for (const [a, b] of everyOne(p, t)) found.push({ from: past + a, to: past + b, which, at }); }); past += p.length + 1; });
  found.sort((a, b) => a.from - b.from);
  for (let i = 0, j = 0; j < found.length; j++) {
    near.set(found[j].which, (near.get(found[j].which) || 0) + 1);
    for (; i < j && (near.get(found[i].which) > 1 || found[j].to - found[i].from > TOGETHER); i++) { const n = near.get(found[i].which) - 1; if (n) near.set(found[i].which, n); else near.delete(found[i].which); }
    const wide = found[j].to - found[i].from; if (!best || near.size > best.n || (near.size === best.n && wide < best.wide)) best = { n: near.size, wide, i, j };
  }
  if (!best || best.n * 2 <= terms.length) return null;
  const says = new Map(); for (const f of found.slice(best.i, best.j + 1)) says.set(f.at, (says.get(f.at) || new Set()).add(f.which));
  return { n: best.n, wide: best.wide, at: [...says].reduce((a, b) => (b[1].size > a[1].size ? b : a))[0] };
}
/** The most of the words first, and then where they stand closest together. */
export const nearer = (a, b) => b.n - a.n || a.wide - b.wide;

/** The text in pieces, [[text, isMatch], …], cut to about `most` characters from a few words before the place that says it best,
    or from at most `ahead` characters before it, however short the text is. "the" and its like are marked in a row with the others, not wherever they stand,
    and the beginning of a longer word only where the word itself stands nowhere in it. */
export function marked(text, terms, most = Infinity, ahead = 0) {
  text = unbroken(text); const folded = fold(text), typed = terms; terms = grownIn(folded, terms);
  const at = [], gap = /^[^\p{L}\p{N}]{0,3}$/u, rows = terms.length > 1 ? everyOne(folded, asTyped(typed, terms)) : [];
  const found = rows.length && terms.every(t => SMALL.has(t.s)) ? rows : [...rows, ...telling(terms).flatMap(t => everyOne(folded, t))];
  // The whole word is marked, and words that stand side by side as one.
  for (let [a, b] of found.sort((x, y) => x[0] - y[0])) {
    if (!CJK.test(text.slice(a, b))) while (b < text.length && (LETTER.test(text[b]) || /\p{M}/u.test(text[b]))) b++;
    const last = at.at(-1); if (last && gap.test(text.slice(last[1], a))) last[1] = Math.max(last[1], b); else at.push([a, b]);
  }
  let from = 0, to = text.length;
  const [first] = bestIn(folded, terms) || [0], best = Math.max(0, at.findIndex(x => x[0] <= first && first < x[1])), on = at[best];
  if (to > most || ahead || best) {
    const near = ahead || Math.round(most / 4);
    if (on && on[0] > near) { const start = on[0] - near, cut = CJK.test(text[start]) || /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u.test(text[start]) ? -1 : text.indexOf(' ', start); from = cut >= 0 ? cut + 1 : start; while (/[\uDC00-\uDFFF]|\p{M}/u.test(text[from])) from++; } // where words have no spaces, it begins anywhere
    if (from > (on || [0])[0]) from = on[0];
    if (from && best && at[best - 1][1] > from) { from = at[best - 1][1]; while (from < on[0] && !LETTER.test(text[from])) from++; } // it is the first that is marked in what is shown
    if (from + most < to) { const cut = text.lastIndexOf(' ', from + most); to = cut > from ? cut : from + most; }
  }
  const out = []; let x = from;
  for (const [a, b] of at) { if (a < x || a >= to) continue; if (a > x) out.push([text.slice(x, a), false]); out.push([text.slice(a, Math.min(b, to)), true]); x = b; }
  if (x < to) out.push([text.slice(x, to), false]);
  return out;
}

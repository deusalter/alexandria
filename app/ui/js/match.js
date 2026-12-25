/* Words found in text. Accents, capitals and curly quotes do not count, nor the vowel signs of Arabic and Hebrew; the original
   keeps its length, so that what is found can be marked in it. "quoted words" are a phrase, whatever stands between them; the last word may still be growing. */
const PLAIN = { '’': "'", '‘': "'", '“': '"', '”': '"', '–': '-', '—': '-', '־': '-', '׳': "'", '״': '"' };
/** Letters that are typed for one another, or that Unicode does not take apart: Hà Nội, Łódź; the yā' and kāf of Arabic, Persian and Egypt; ة and ه. */
const ALIKE = { 'ø': 'o', 'Ø': 'O', 'ł': 'l', 'Ł': 'L', 'đ': 'd', 'Đ': 'D', 'ى': 'ي', 'ی': 'ي', 'ک': 'ك', 'ة': 'ه', 'ٱ': 'ا', 'ँ': 'ं' };
const DIGIT = /\p{Nd}/u, digit = c => { let n = 0; while (DIGIT.test(String.fromCharCode(c.charCodeAt() - n - 1))) n++; return String(n); };
/** One sign for one sign: these letters, the digits of every script (١٩٤٨ is 1948), and the wide and narrow forms of Japanese type. */
export const alike = c => ALIKE[c] || (c.length > 1 ? c.normalize('NFKC') : c > '\x7f' && DIGIT.test(c) ? digit(c) : c >= '\uff01' && c <= '\uff9d' ? c.normalize('NFKC') : c);
const LATIN = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Arabic}\p{Script=Hebrew}ёЁ]/u, folded = new Map();
const foldOne = c => { let to = folded.get(c); if (to == null) folded.set(c, to = PLAIN[c] || alike(LATIN.test(c) ? c.normalize('NFD')[0] : c)); return to; };
export const fold = s => String(s || '').replace(/[^\x00-\x7f]/g, foldOne).toLowerCase().replace(/ς/g, 'σ');
/** Scripts that put no spaces between words: there a word is found wherever it stands. */
export const UNSPACED = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff]|[\ud840-\ud88d][\udc00-\udfff]/;
/** Korean sets the small words after a noun against it: 학교 is found in 학교에서, though it was typed to its end. */
export const GOES_ON = /[\uac00-\ud7a3]$/;
/** So do Arabic and Hebrew with those before it, and, in, to, from, the: كتاب is found in والكتاب, ספר in הספר. */
const each = (first, then) => first.flatMap(a => then.map(b => a + b)).filter(Boolean).sort((a, b) => b.length - a.length);
const ARABIC = each(['', 'و', 'ف'], ['', 'ال', 'ب', 'بال', 'ك', 'كال', 'ل', 'لل']), THE = each(['', 'و', 'ف'], ['', 'ب', 'ك']), HEBREW = each(['', 'ו'], ['', 'ה', 'ב', 'ל', 'מ', 'ש', 'כ', 'שה', 'שב', 'של', 'מה', 'כש', 'כשה']);
export const leads = word => (/^[א-ת]{2}(?:[א-ת]|[ "״-][א-ת])/.test(word) ? HEBREW : /^ال[ء-ي]{2}/.test(word) ? THE : /^[ء-ي]{3}/.test(word) ? ARABIC : []);
/** Hindi writes an n or m before its own kind of letter as a dot too (हिन्दी, हिंदी): here always as the dot. */
const NASAL = /ङ्(?=[क-घ])|ञ्(?=[च-झ])|ण्(?=[ट-ढ])|न्(?=[त-ध])|म्(?=[प-भ])/g;
export const dotted = s => s.replace(NASAL, 'ं').replace(/(?<=्)[\u200c\u200d]/g, '');
/** हिन् is on its way to हिन्दी, or to उन्हें: with the dot, or null. */
export const begunDotted = s => (/[ङञणनम]्$/.test(s) ? s.slice(0, -2) + 'ं' : null);
/** Hebrew writes short forms with what looks like a quotation mark, צה"ל: between two of its letters it is none. */
export const inHebrew = s => s.replace(/(?<=[א-ת])["“”״](?=[א-ת])/g, '״');
/** What a word is made of, for a class in a regular expression: letters, digits, and in the scripts of India the signs that
    spell their vowels too, as those of Thai, Lao, Khmer and Burmese. */
export const WORD = '\\p{L}\\p{N}\\u0e31-\\u0e4e\\u0eb1-\\u0ecd\\u102b-\\u109d\\u17b4-\\u17dd\\u0900-\\u0963\\u0966-\\u096f\\u0971-\\u0dff';
const LETTER = new RegExp(`[${WORD}]`, 'u'), BETWEEN = new RegExp(`[^${WORD}]+`, 'u'), ENDS = new RegExp(`^[^\\p{L}\\p{N}]+|[^${WORD}]+$`, 'gu');
// Signs over and under letters, and the stroke that lengthens a word: they stay in the text, and a term is found through them.
export const SIGN = '[\\u0300-\\u036f\\u0591-\\u05bd\\u05bf\\u05c1\\u05c2\\u05c4\\u05c5\\u05c7\\u0610-\\u061a\\u0640\\u064b-\\u065f\\u0670\\u06d6-\\u06ed\\u093c]', SIGNS = new RegExp(SIGN, 'g');
const SIGNED = new RegExp(SIGN);

/** Letters that are printed as one: Cæsar is found as Caesar, and the other way about. */
const JOINED = /([æœß]|ae|oe|ss)/, ONE = /[æœß]/, OTHER = { 'æ': 'ae', 'œ': 'oe', 'ß': 'ss', ae: 'æ', oe: 'œ', ss: 'ß' };
const HALF = /[aos]$/, GROWN = { a: 'æ', o: 'œ', s: 'ß' }; // vertebra, on the way to vertebræ
/** A word as a regular expression finds it, however those letters are printed. grows: it may be half typed. sign: what may
    stand between its letters. */
export const spelled = (w, grows, sign = '') => {
  const as = s => [...s].map(c => (c === 'ं' ? '(?:ं|[ङञणनम]्)' : c === '्' ? '्[\\u200c\\u200d]?' : c.replace(/[.*+?^${}()|[\]\\]/, '\\$&'))).join(sign);
  return w.split(JOINED).filter(Boolean).map((x, i, all) => OTHER[x] ? `(?:${as(x)}|${as(OTHER[x])})`
    : grows && i === all.length - 1 && HALF.test(x) ? as(x.slice(0, -1)) + (x.length > 1 ? sign : '') + `(?:${x.at(-1)}|${GROWN[x.at(-1)]})` : as(x)).join(sign);
};

/** Words that say nothing of a passage by themselves, when a book is looked for by its title. */
export const COMMON = new Set('a an and as at by for from in is it of on or the to with de del la le les des du el los las un une der das und il lo'.split(' '));
/** And those that say little of a passage when others were typed beside them. */
const SMALL = new Set([...COMMON, ...'i me my we us our you your he him his she her its they them their this that was were be been am are has have had do did not no but so if'.split(' ')]);
export const isSmall = word => SMALL.has(word);
/** What tells among the words that were typed: all but the small ones, or all of them when there are no others. */
export const telling = terms => { const some = terms.filter(t => !SMALL.has(t.s)); return some.length ? some : terms; };

const PIECES = /[\u0400-\u052f][\u0300-\u036f]|[\u1100-\u11ff\u3099\u309a\u0958-\u095f\u09dc-\u09df\u0a33-\u0a5e\u0b5c\u0b5d]/;
/** A letter can come in pieces from another computer, й as и and its bow, 한 as three signs: here it is one again. The
    dotted letters of India (ड़) are written as one sign or as two: here always as two. */
export const unbroken = s => (PIECES.test(s = String(s || '')) ? s.normalize('NFC') : s);
/** What was typed, as terms: { s, whole }. whole: the word ends where the term ends. The text to look through
    is to be `unbroken` before it is folded, as what was typed is. */
export function termsOf(typed) {
  const out = [], q = inHebrew(dotted(fold(String(typed || '').replace(/[\uff01-\uff9f]+/g, c => c.normalize('NFKC')).normalize('NFC')).replace(SIGNS, ''))), rx = /"([^"]*)("?)|([^\s"]+)/g; let m;
  while ((m = rx.exec(q))) {
    const quoted = m[3] == null, s = (quoted ? m[1].replace(/\s+/g, ' ') : m[3]).replace(ENDS, '');
    if (s) out.push({ s: s.replace(/״/g, '"'), whole: quoted ? !!m[2] : rx.lastIndex < q.length });
  }
  return out;
}
/** Where a term next stands in folded text: [from, to], or null. */
function span(text, { s, whole }, from = 0) {
  if (whole && GOES_ON.test(s)) whole = false;
  const begun = !whole && begunDotted(s);
  if (begun) { const a = span(text, { s: begun, whole }, from), b = at(text, `(?<![${WORD}])${spelled(s)}`, from); return a && b ? (a[0] <= b[0] ? a : b) : a || b; }
  if (UNSPACED.test(s)) {
    if (!BETWEEN.test(s)) { const i = text.indexOf(s, from); return i < 0 ? null : [i, i + s.length]; }
    return at(text, s.split(BETWEEN).map(w => spelled(w)).join(`[^${WORD}]*`), from);
  }
  const phrase = s.includes(' '), before = leads(s), signed = SIGNED.test(text) || /[ं्]/.test(s), sign = signed ? SIGN + '*' : '';
  if (phrase || signed || before.length || ((s.search(JOINED) >= 0 || (!whole && HALF.test(s))) && (ONE.test(text) || ONE.test(s)))) {
    const words = phrase || signed || before.length ? s.split(BETWEEN) : [s], letters = words.map((w, i) => spelled(w, !whole && i === words.length - 1, sign)).join(signed ? `(?:[^${WORD}]|${SIGN})+` : `[^${WORD}]+`);
    const lead = before.length ? `(?:(?:${before.map(w => [...w].join(sign)).join('|')})${sign})?` : '';
    return at(text, `(?<![${WORD}]${sign})${lead}${letters}${sign}${whole ? `(?!${sign}[${WORD}])` : ''}`, from);
  }
  for (let i = text.indexOf(s, from); i >= 0; i = text.indexOf(s, i + 1)) {
    if (i && LETTER.test(text[i - 1])) continue;
    if (whole && i + s.length < text.length && LETTER.test(text[i + s.length])) continue;
    return [i, i + s.length];
  }
  return null;
}
const at = (text, source, from) => { const rx = new RegExp(source, 'gu'); rx.lastIndex = from; const m = rx.exec(text); return m && [m.index, m.index + m[0].length]; };
export const seek = (text, term, from) => { const at = span(text, term, from); return at ? at[0] : -1; };
export const holds = (text, terms) => terms.length > 0 && terms.every(t => seek(text, t) >= 0);
/** The same, each word to its end. */
export const holdsWhole = (text, terms) => holds(text, terms.map(t => (t.whole ? t : { ...t, whole: true })));

/** All the words in a row, as they were typed, looked for as one: to the letter, and with the last of them still growing. */
const inARow = (terms, whole = terms.at(-1)?.whole) => (terms.length ? { s: terms.map(t => t.s).join(' '), whole } : null);
const everyOne = (text, term) => { const out = []; for (let x = term && span(text, term); x; x = span(text, term, x[1])) out.push(x); return out; };
/** Which of these folded paragraphs says it: the first that has the words in a row, to the letter before one where the last of them grows ("of the
    sea" is in "of the season" too), or else the first that has them all. { at, how }: how is 0, 1 or 2, in that order; at is -1 when none has. */
export function saysIt(paragraphs, terms) {
  const row = inARow(terms), whole = inARow(terms, true), first = [-1, -1, -1];
  for (let i = 0; i < paragraphs.length; i++) {
    const p = paragraphs[i]; if (!holds(p, terms)) continue;
    if (span(p, whole)) return { at: i, how: 0 };
    const how = terms.length < 2 || (first[1] < 0 && !row.whole && span(p, row)) ? 1 : 2; if (first[how] < 0) first[how] = i;
  }
  const how = first.findIndex(i => i >= 0); return { at: first[how] ?? -1, how: how < 0 ? 2 : how };
}
/** Where a folded text says it best: where the words stand in a row, or else where those that tell stand closest together. [from, to] of the first of them, or null. */
export function bestIn(text, terms) {
  if (!terms.length) return null;
  const row = span(text, inARow(terms, true)) || span(text, inARow(terms)); if (row) return row;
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
  for (const { s, whole } of telling(said)) { const stem = s.length > 3 ? s.replace(/(?<=[^s])s$/, '') : s; out.set(stem, { s: stem, whole: whole && s.length < 4 }); }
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
    or from at most `ahead` characters before it, however short the text is. "the" and its like are marked in a row with the others, not wherever they stand. */
export function marked(text, terms, most = Infinity, ahead = 0) {
  text = unbroken(text); const folded = fold(text);
  const at = [], gap = /^[^\p{L}\p{N}]{0,3}$/u, rows = terms.length > 1 ? everyOne(folded, inARow(terms)) : [];
  const found = rows.length && terms.every(t => SMALL.has(t.s)) ? rows : [...rows, ...telling(terms).flatMap(t => everyOne(folded, t))];
  // The whole word is marked, and words that stand side by side as one.
  for (let [a, b] of found.sort((x, y) => x[0] - y[0])) {
    if (!UNSPACED.test(text.slice(a, b))) while (b < text.length && (LETTER.test(text[b]) || /\p{M}/u.test(text[b]))) b++;
    const last = at.at(-1); if (last && gap.test(text.slice(last[1], a))) last[1] = Math.max(last[1], b); else at.push([a, b]);
  }
  let from = 0, to = text.length;
  const [first] = bestIn(folded, terms) || [0], best = Math.max(0, at.findIndex(x => x[0] <= first && first < x[1])), on = at[best];
  if (to > most || ahead || best) {
    const near = ahead || Math.round(most / 4);
    if (on && on[0] > near) { const start = on[0] - near, cut = UNSPACED.test(text[start]) ? -1 : text.indexOf(' ', start); from = cut >= 0 ? cut + 1 : start; while (/[\uDC00-\uDFFF]|\p{M}/u.test(text[from])) from++; } // where words have no spaces, it begins anywhere
    if (from > (on || [0])[0]) from = on[0];
    if (from && best && at[best - 1][1] > from) { from = at[best - 1][1]; while (from < on[0] && !LETTER.test(text[from])) from++; } // it is the first that is marked in what is shown
    if (from + most < to) { const cut = text.lastIndexOf(' ', from + most); to = cut > from ? cut : from + most; }
  }
  const out = []; let x = from;
  for (const [a, b] of at) { if (a < x || a >= to) continue; if (a > x) out.push([text.slice(x, a), false]); out.push([text.slice(a, Math.min(b, to)), true]); x = b; }
  if (x < to) out.push([text.slice(x, to), false]);
  return out;
}

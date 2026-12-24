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

/** What was typed, as terms: { s, whole }. whole: the word ends where the term ends. */
export function termsOf(typed) {
  const out = [], q = fold(typed).replace(SIGNS, ''), rx = /"([^"]*)("?)|([^\s"]+)/g; let m;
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

/** The text in pieces, [[text, isMatch], …], cut to about `most` characters from a few words before the first match,
    or from at most `ahead` characters before it, however short the text is. */
export function marked(text, terms, most = Infinity, ahead = 0) {
  text = String(text || ''); const folded = fold(text);
  const found = [], at = [], gap = /^[^\p{L}\p{N}]{0,3}$/u;
  for (const t of terms) for (let x = span(folded, t); x; x = span(folded, t, x[1])) found.push(x);
  // The whole word is marked, and words that stand side by side as one.
  for (let [a, b] of found.sort((x, y) => x[0] - y[0])) {
    if (!CJK.test(text.slice(a, b))) while (b < text.length && (LETTER.test(text[b]) || /\p{M}/u.test(text[b]))) b++;
    const last = at.at(-1); if (last && gap.test(text.slice(last[1], a))) last[1] = Math.max(last[1], b); else at.push([a, b]);
  }
  let from = 0, to = text.length;
  if (to > most || ahead) {
    const near = ahead || Math.round(most / 4);
    if (at.length && at[0][0] > near) { const start = at[0][0] - near, cut = CJK.test(text[start]) || /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u.test(text[start]) ? -1 : text.indexOf(' ', start); from = cut >= 0 ? cut + 1 : start; while (/[\uDC00-\uDFFF]|\p{M}/u.test(text[from])) from++; } // where words have no spaces, it begins anywhere
    if (from > (at[0] || [0])[0]) from = at[0][0];
    if (from + most < to) { const cut = text.lastIndexOf(' ', from + most); to = cut > from ? cut : from + most; }
  }
  const out = []; let x = from;
  for (const [a, b] of at) { if (a < x || a >= to) continue; if (a > x) out.push([text.slice(x, a), false]); out.push([text.slice(a, Math.min(b, to)), true]); x = b; }
  if (x < to) out.push([text.slice(x, to), false]);
  return out;
}

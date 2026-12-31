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
/** A note's path, or a rule about it, as names are compared: in small letters, and each letter one sign with its accents. A Mac
    and some sync programs write é as two signs; it is the same name. `e` is another letter here, unlike in what is searched. */
export const sameName = path => path.normalize('NFC').toLowerCase();
/** A rule without the spaces around the name it is about. It could lose them once: it still closes what it was about. */
export const looseRef = ref => sameName(ref.replace(/^(note(?:-folder)?:)\s+/, '$1').trim());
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

/** One word that may be printed with a hyphen in it: to-day, e-mail, whale-ship. HYPHEN may stand between its letters. */
export const mayPart = w => /^\p{L}{4,}$/u.test(w), HYPHEN = '[-\\u2010\\u2011]?', PARTED = /[-\u2010\u2011]/;
/** And the other way about: typed with a hyphen, printed with none or with a space (e-mail, ice-cream). */
const HYPHENED = /[\p{L}\p{N}]-[\p{L}\p{N}]/u, OR_NONE = `[^${WORD}]{0,3}`;
/** A word typed without the apostrophe it is printed with, as [before it, after it], or null: O'Brien, D'Arcy, don't. */
export const elided = w => (/^(?:ai|are|ca|could|did|do|does|had|has|have|is|might|must|need|should|was|were|wo|would)nt$/.test(w) ? [w.slice(0, -1), 't'] : /^o\p{L}{3,}$|^d\p{L}{4,}$/u.test(w) ? [w[0], w.slice(1)] : null);
/** One word as a regular expression finds it, however its hyphen or apostrophe is printed. */
export function asPrinted(w, grows) {
  if (HYPHENED.test(w)) return w.split('-').map((x, i, all) => spelled(x, grows && i === all.length - 1)).join(OR_NONE);
  const cut = elided(w), one = spelled(w, grows, mayPart(w) ? HYPHEN : '');
  return cut ? `(?:${one}|${spelled(cut[0])}['\u2019]${spelled(cut[1], grows)})` : one;
}

/** Words that say nothing of a passage by themselves, when a book is looked for by its title. */
export const COMMON = new Set('a an and as at by for from in is it of on or the to with de del la le les des du el los las un une der das und il lo'.split(' '));
/** And those that say little of a passage when others were typed beside them. */
const SMALL = new Set([...COMMON, ...'i me my we us our you your he him his she her its they them their this that was were be been am are has have had do did not no but so if who whom whose what which when where why how there then than'.split(' ')]);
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
  if (HYPHENED.test(s) || (mayPart(s) && PARTED.test(text)) || (text.includes("'") && elided(s))) return at(text, `(?<![${WORD}])${asPrinted(s, !whole)}${whole ? `(?![${WORD}])` : ''}`, from);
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
const ended = t => (t.whole || t.root ? t : { ...t, whole: true }); // root: a word of a question (`loosely`), which stands for all its endings; not the one you may still be typing
/** The same, each word to its end. */
export const holdsWhole = (text, terms) => holds(text, terms.map(ended));
/** The terms as they are looked for in this folded text: a word that stands whole in it is not looked for in longer ones ("lit" is not in "little"
    then); one that stands nowhere may still be growing. */
export function grownIn(text, terms) {
  if (terms.every(t => t.whole || t.root)) return terms;
  const sure = terms.map(t => (!t.whole && !t.root && seek(text, ended(t)) >= 0 ? ended(t) : t)), last = terms.at(-1);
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

/** The text in pieces, [[text, isMatch], …], cut to about `most` characters from a few words before the place that says it best,
    or from at most `ahead` characters before it, however short the text is. "the" and its like are marked in a row with the others, not wherever they stand,
    and the beginning of a longer word only where the word itself stands nowhere in it. */
export function marked(text, terms, most = Infinity, ahead = 0) {
  text = unbroken(text); const folded = fold(text), typed = terms; terms = grownIn(folded, terms);
  const at = [], gap = /^[^\p{L}\p{N}]{0,3}$/u, rows = terms.length > 1 ? everyOne(folded, asTyped(typed, terms)) : [];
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

// ---------- what nearly says it ----------
/** Words that say how a question is put, not what it is about. */
export const ASKING = new Set(('a about after all also am an and any are as ask asked asks at be been before being but by can could did do does find for from ' +
  'he her him his she ' +
  'had has have here how i if in into is it its just like me more most my no not of on one or other our out over ' +
  'passage passages quote quotes say said says show so some such tell text than that the their them then there these they ' +
  'think thinks this those thought through to up us was we were what when where which who whom whose why will with would you your').split(' '));
/** An English word without its ending, so that what it finds has any: clothes and clothing, quarrel and quarrelled. */
function root(w) {
  if (!/^[a-z]{4,}$/.test(w)) return w;
  const cut = w.replace(/^(.{4,})ies$/, '$1y').replace(/^(.{4,}?)(?:ing|ed)$/, '$1').replace(/([^aeiouls])\1$/, '$1').replace(/^(.{5,})ll$/, '$1l').replace(/([^s])s$/, '$1');
  return cut.length > 5 ? cut.replace(/[ey]$/, '') : cut;
}
/** Verbs that change in the middle: who types one form may have written, or read, another. */
const FORMS = new Map('begin began begun|bring brought|build built|buy bought|catch caught|choose chose|die died dying|draw drew|drink drank|drive drove|eat ate|fall fell|feel felt|fight fought|find found|fly flew|forget forgot|give gave|go goes going went gone|grow grew|hear heard|hide hid|hold held|keep kept|know knew|leave left|lose lost|make made making|meet met|pay paid|ring rang|rise rose|run ran|see saw|sell sold|sing sang|sleep slept|speak spoke|stand stood|steal stole|swim swam|take took|teach taught|tell told|throw threw|wake woke|wear wore|win won|write wrote'
  .split('|').flatMap(all => { const some = all.split(' '); return some.map(w => [w, some]); }));
/** Silent and silence, distant and distance: who remembers one may have read the other. */
const kin = r => { const m = /^([a-z]{3,}[ae]n)(t|ce?|cy?)$/.exec(r); return m ? [r, m[1] + (m[2] === 't' ? 'c' : 't')] : null; };
/** What was typed as a question: the words it is about, [{ s, forms, rx }], any of which may be missing from what answers it. Null where every
    word is meant as it stands: in quotes, one alone, or in a script that has no spaces. */
export function loosely(typed) {
  const terms = termsOf(typed), last = terms.at(-1), out = new Map();
  if (terms.length < 2 || /["“”„]/.test(typed) || UNSPACED.test(typed)) return null;
  for (const t of terms) {
    if (ASKING.has(t.s) || SMALL.has(t.s)) continue;
    for (const w of t.s.split(BETWEEN)) {
      const grows = t === last && !t.whole, r = root(w), forms = FORMS.get(w) || FORMS.get(r) || kin(r) || [r], s = forms[0]; if (r.length < 2 || out.has(s) || out.size > 7) continue;
      const short = x => x.length < 4 && (forms.length > 1 || x === w); // it is found as it is, and not in every word that begins so
      const spelt = x => spelled(x, false, x.length > 3 && x.length < 9 ? '-?' : '') + (grows && x === r ? '' : short(x) ? `(?![${WORD}])` : x.length < 4 ? `(?:[${x.at(-1)}]?(?:ed|ing|er|ers)|e?s)?(?![${WORD}])` : `(?:[${WORD}]{0,5}|fulness|lessness)(?![${WORD}])`); // wi-fi for wifi; and only an ending may follow, or "end" is in "endeavouring"
      out.set(s, { s, forms: forms.map(x => ({ s: x, whole: short(x) && !(grows && x === r), root: !(grows && x === w) })), rx: new RegExp(`(?<![${WORD}])(?:${forms.map(spelt).join('|')})`, 'gu') });
    }
  }
  return out.size ? [...out.values()] : null;
}
/** How much each of those words tells, where `counts` says how many of `all` things have it: the rarer the more. One that nothing has
    tells nothing, and then the others must be rare to answer without it. Null when nothing can. */
export function telltale(words, counts, all) {
  const weight = counts.map(n => (n ? Math.log(1 + all / n) : 0)), total = weight.reduce((a, b) => a + b, 0), most = Math.max(5, all / 100);
  if (!total || (counts.includes(0) && !counts.some(n => n && n <= most))) return null;
  return { words, weight, total, rare: counts.includes(0) ? counts.map(n => n > 0 && n <= most) : null };
}
/** Whether so many of the words are enough to be an answer: half of them, and most of what they tell, or nearly all. */
export const enough = ({ weight, total, rare }, has) => {
  let n = 0, w = 0, one = !rare; has.forEach((is, i) => { if (is) { n++; w += weight[i]; one ||= rare[i]; } });
  return one && ((n * 2 >= has.length && w >= total * .55) || (n > 2 && n * 4 >= has.length * 3)); // three of four are enough, also when the fourth, which you remember otherwise, is the rarest
};
const inIt = (rx, text) => { rx.lastIndex = 0; return rx.test(text); };
const BREATH = 260; // letters: what you half remember is a sentence or two
/** What the words that a paragraph has count for: whole where most of them are said in one breath, less when they lie scattered in it. found: [[word, places]]. */
function together(found, weight, close) {
  const all = found.flatMap(([k, at]) => at.map(i => [i, k])).sort((a, b) => a[0] - b[0]), have = new Map(); let from = 0, sum = 0, most = 0, whole = 0;
  let span = Infinity;
  for (const [k] of found) whole += weight[k];
  for (const [i, k] of all) {
    if (!have.get(k)) sum += weight[k]; have.set(k, (have.get(k) || 0) + 1);
    for (; i - all[from][0] > BREATH || have.get(all[from][1]) > 1; from++) { const out = all[from][1], n = have.get(out) - 1; have.set(out, n); if (!n) sum -= weight[out]; }
    if (sum > most) { most = sum; span = i - all[from][0]; }
    else if (sum === most) span = Math.min(span, i - all[from][0]);
  }
  if (close && most * 2 <= weight.length) return 0;
  // Words found close together outrank the same clues spread across the paragraph, whether partial or complete. Two that
  // stand side by side while the others are pages away say little: the bonus is for a breath that holds most of what was found.
  const bonus = span > 0 && span < BREATH ? most * .45 * (1 - span / BREATH) * Math.max(0, 2 * most / whole - 1) : 0;
  return most + (whole - most) * .4 + bonus;
}
/** How well a thing answers: { at, score }, at the paragraph that says it best, or -1 when only its name does; or null. name: what it is called,
    and by whom. title: when all that tells in it was typed, it is what was meant. All of them folded. */
export function nearly(tale, name, paragraphs, title = '') {
  const { words, weight } = tale, named = words.map(w => inIt(w.rx, name)), own = title.split(BETWEEN).filter(w => w && !ASKING.has(w) && !SMALL.has(w));
  const called = own.length > 0 && own.every(w => words.some(x => inIt(x.rx, w)));
  let best = null, before = words.map(() => false), here = null, after = paragraphs.length ? words.map(w => inIt(w.rx, paragraphs[0])) : null;
  for (let i = 0; i < paragraphs.length; i++) {
    here = after; after = i + 1 < paragraphs.length ? words.map(w => inIt(w.rx, paragraphs[i + 1])) : words.map(() => false);
    if (here.includes(true) && (called || enough(tale, words.map((_, k) => here[k] || named[k] || before[k] || after[k])))) {
      const p = paragraphs[i], found = []; let score = 0, last = null;
      words.forEach((w, k) => {
        if (!here[k]) { score += weight[k] * (named[k] ? .5 : before[k] || after[k] ? .3 : 0); last = null; return; }
        const at = []; w.rx.lastIndex = 0; for (let m; at.length < 24 && (m = w.rx.exec(p));) at.push(m.index);
        found.push([k, at]); score += weight[k] * (.12 * (Math.min(6, at.length) - 1) + (last?.some(a => at.some(b => b > a && b - a < 24)) ? .5 : 0)); last = at;
      });
      const value = together(found, weight, tale.close);
      if (tale.close && !value) { before = here; continue; }
      score += value;
      score -= Math.min(1, p.length / 4000) * .3;
      if (!best || score > best.score) best = { at: i, score };
    }
    before = here;
  }
  const byName = !tale.close && (called || enough(tale, named)) ? words.reduce((n, _, k) => n + (named[k] ? weight[k] * 1.5 : 0), 0) + (called ? tale.total : 0) : 0;
  return best ? { ...best, score: best.score + byName } : byName ? { at: -1, score: byName } : null;
}

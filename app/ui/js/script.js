// Which way a paragraph runs: the way of its first letter, as every reader and word processor decides it. Signs that are
// not the paragraph's own words are stepped over: notes to self, footnote marks, citations, addresses, code, tags,
// the box of a task, pictures, and where a link leads when it says something else.
const RTL = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Samaritan}\p{Script=Mandaic}\p{Script=Adlam}\p{Script=Hanifi_Rohingya}\u200F\u061C]/u;
const FIRST = /<!--[\s\S]*?-->|<\/?[a-z][^<>]*>|\[\^[^\]\s]+\]|\[![^\]\n]+\]|\[x\]\s|!\[\[[^\]]*\]\]|\[\[[^\]|]*\||!\[[^\]]*\]\([^()\s]*\)|\$(?!\s)[^$\n]+?(?<!\s)\$(?!\d)|&#?\w+;|(?<![\p{L}\p{N}_&/])#([\p{L}\p{N}_/-]+)|\[(?:[^[\]]*?\s)?-?@[^[\]]+\]|(?<=\])\([^()\s]*\)|(?:https?:\/\/|www\.)\S+|`[^`]*`|([\p{L}\u200E\u200F\u061C])/giu;
const way = (letter) => (RTL.test(letter) ? 'rtl' : 'ltr');

/** 'rtl', 'ltr', or `was` when there is no letter to tell by (nothing yet, a number, a row of dashes). A row of tags
    runs as the first of them. */
export function directionOf(text, was = null) {
  FIRST.lastIndex = 0; let tag = null;
  for (let m; (m = FIRST.exec(text)); ) if (m[2]) return way(m[2]); else tag ||= /\p{L}/u.exec(m[1] || '')?.[0];
  return tag ? way(tag) : was;
}

/** Whether these lines run both ways. A line you began with a single Enter is one of its own, and runs the way of its first letter. */
export const bothWays = (text) => text.includes('\n') && new Set(text.split('\n').map((l) => directionOf(l)).filter(Boolean)).size > 1;

/** What was drawn, in its order: one that has no letters of its own (el.runs is empty) runs as the one before it. Code
    runs from the left and tells the others nothing. */
export function direct(els) {
  let was = null;
  for (const el of els) {
    if (el.runs) { if (el.tagName !== 'PRE') was = el.runs; }
    else if (was) el.dir = was;
    else el.removeAttribute('dir');
  }
  // Characters alone could be of any of them: they are of the language of what stands before them, or else after.
  const all = [...els]; let sure = all.find((el) => EAST.test(el.lang))?.lang;
  if (sure) for (const el of all) if (EAST.test(el.lang)) sure = el.lang; else if (el.lang === 'zh') el.lang = sure;
}
/** A language that says which shapes the characters take; 'zh' alone does not. */
export const EAST = /^(ja|ko|zh-)/;

// The language of a paragraph, as far as its letters tell: enough for the browser to take a face that suits, to break
// lines where that script allows, and to read it aloud. Latin letters tell nothing, and null is said.
const BEYOND = /[\u0370-\u1DFF\u1F00-\u1FFF\u2E80-\uFEFF]/, count = (text, re) => text.match(re)?.length || 0;
const ONLY_SIMPLE = /[们这说时为对过发经进问门见车长东马书话语谁请让认识员现间题样实从个几关开气电无业产农历压厅严]/u, ONLY_FULL = /[們這說對發經學國會來與點體實從擇區單圖聲關鐵兩變讀賣歡觀應當歸爲麼嗎臺灣齊]/u;
const ADDRESS = /(?:https?:\/\/|www\.)\S+/gi;   // no word of any language
const HEBREW = /[\u0591-\u05B3\u05B5\u05B6\u05B9-\u05BB\u05C1]/;   // signs that Yiddish does not use
const SCRIPTS = [
  ['ar', /\p{Script=Arabic}/gu, (t) => (/[ٹڈڑںے]/.test(t) ? 'ur' : /[پچژگ]/.test(t) || (/[کی]/.test(t) && !/[كيىة]/.test(t)) ? 'fa' : 'ar'), ['ar', 'fa', 'ur', 'ps', 'ckb', 'ug', 'sd']],
  ['he', /\p{Script=Hebrew}/gu, (t) => (/[ײױװ]/.test(t) || (/אַ|אָ/.test(t) && !HEBREW.test(t)) ? 'yi' : 'he'), ['he', 'yi']],
  ['el', /[\p{Script=Greek}]/gu, () => 'el', ['el', 'grc']],
  ['ru', /\p{Script=Cyrillic}/gu, (t) => (/[їєґ]/i.test(t) ? 'uk' : /ў/i.test(t) ? 'be' : /[ђћџљњј]/i.test(t) ? 'sr' : 'ru'), ['ru', 'uk', 'be', 'sr', 'bg', 'mk', 'kk', 'ky', 'mn', 'tg']],
  ['hi', /\p{Script=Devanagari}/gu, () => 'hi', ['hi', 'mr', 'ne', 'sa']],
  ['th', /\p{Script=Thai}/gu, () => 'th', ['th']],
  ['ko', /\p{Script=Hangul}/gu, () => 'ko', ['ko']],
];
/** known: the language it is said to be in, which stands when the letters agree. */
export function languageOf(text, known = null) {
  if (!text || !BEYOND.test(text)) return null;
  const t = text.slice(0, 4000).replace(ADDRESS, '').slice(0, 2000), base = String(known || '').toLowerCase().split('-')[0], latin = count(t, /\p{Script=Latin}/gu) / 3;
  const kana = count(t, /[\p{Script=Hiragana}\p{Script=Katakana}]/gu), han = count(t, /\p{Script=Han}/gu); let most = [kana + han, null];
  for (const s of SCRIPTS) { const n = count(t, s[1]); if (n > most[0]) most = [n, s]; }
  if (most[0] <= latin) return null;
  if (most[1]) return most[1][3].includes(base) ? known : most[1][2](t);
  if (kana) return 'ja';
  if (['ja', 'zh', 'ko', 'yue'].includes(base)) return known;
  return ONLY_SIMPLE.test(t) ? 'zh-Hans' : ONLY_FULL.test(t) ? 'zh-Hant' : 'zh';
}
/** A name in capitals says so, whole or with a word of them that is no number: a theme whose names are in black letter
    sets it in another face, as printers do. Letters that know no capitals are left as they are. */
const IN_CAPITALS = /^[^\p{Ll}]*\p{Lu}[^\p{Ll}]*$|(?<!\p{L})(?![IVXLCDM]+(?!\p{L}))\p{Lu}{4,}/u;
export const capitals = (name) => ({ 'data-capitals': IN_CAPITALS.test(name || '') && !/\p{Lo}/u.test(name) ? '' : null });
/** Writes the language on an element. Where the letters do not tell it, the page's own stands. */
export const speak = (el, lang) => { if (lang) el.lang = lang; else el.removeAttribute('lang'); };
/** Whether one word or two among many is all that runs this way: then the words together run the other. An address is no word. */
function few(dir, text) { let right = 0, left = 0; for (const c of text.replace(ADDRESS, '').match(/\p{L}/gu) || []) if (RTL.test(c)) right++; else left++; return dir === 'rtl' ? left > right * 3 : right > left * 3; }
/** Whether words can run the way that is stored with them: a paragraph in English does not run from the right, whatever its book does. */
export const canRun = (dir, text) => /\p{L}/u.test(text) && !few(dir, text);
/** The way of a paragraph: the way of its first letter; but where that is one word or two among many, the way of the others. */
function runsOn(text) { const first = directionOf(text); return first && few(first, text) ? (first === 'rtl' ? 'ltr' : 'rtl') : first; }
/** What the paragraphs of a page say of themselves where they differ from it: { dir, lang } for each, or nothing. One
    without letters runs as the one before it. Latin letters on a page of another script are of no known language. */
export function differing(texts, page) {
  const LATIN = !languageOf(SAMPLE[String(page.lang || '').split('-')[0]] || ''); let was = page.dir, east = EAST.test(page.lang || '') ? page.lang : null;
  const all = texts.map((t) => { was = runsOn(t) || was; return { dir: was, lang: /\p{L}/u.test(t) ? languageOf(t, page.lang) || (LATIN ? null : 'und') : null }; });
  east ||= all.find((x) => EAST.test(x.lang))?.lang;
  return all.map(({ dir, lang }) => { if (EAST.test(lang)) east = lang; else if (lang === 'zh' && east) lang = east; return { ...(dir !== page.dir && { dir }), ...(lang && lang !== page.lang && { lang }) }; });
}
// One letter of each script a page can be in; a language that is not here is written with Latin letters, or can be.
const SAMPLE = { ar: 'ع', fa: 'ع', ur: 'ع', ps: 'ع', ckb: 'ع', ug: 'ع', sd: 'ع', he: 'א', yi: 'א', el: 'λ', grc: 'λ', ru: 'ж', uk: 'ж', be: 'ж', bg: 'ж', mk: 'ж', ky: 'ж', mn: 'ж', tg: 'ж', hi: 'क', mr: 'क', ne: 'क', th: 'ก', ko: '한', ja: 'の', zh: '字' };
/** What to write on an element that shows these words. */
export const runs = (text, known) => ({ dir: directionOf(text), lang: languageOf(text, known) });

/** What a line of a title does not break in: a word with a hyphen (One’s-Self), and a word with the dash after it, for no line begins with
    a dash. As long as they are short enough; a run of [words, whether they stay together]. */
export function together(name) {
  const out = []; let at = 0;
  for (const m of name.matchAll(/([^\s—–]+)(\s*[—–]+(?=\s*[^\s—–]))?/gu)) {
    const [all, word] = m, fits = (s) => [...s].length <= 16 && !/[\p{sc=Han}\p{sc=Hira}\p{sc=Kana}]/u.test(s), one = all !== word && fits(all) ? all : /[^-]-[^-]/.test(word) && fits(word) ? word : null; if (!one) continue;
    if (m.index > at) out.push([name.slice(at, m.index), false]); out.push([one, true]); at = m.index + one.length;
  }
  if (at < name.length) out.push([name.slice(at), false]); return out;
}
/** How large a title may stand: so many ems to the width of the page that its lines fill it, and no word goes over. One of a word or two
    has one line, a long one four or five. The theme says how wide its letters are, and what is too large and too small (page.css). */
export function fitOf(name) {
  // Counted in letters of ordinary width: an i is half of one, a W nearly two; a word all in capitals runs wider still. A sign as wide as it is high counts for more, and a line may end after any of them.
  const wide = (w) => [...w].reduce((n, c) => n + (/\p{M}/u.test(c) ? 0 : /[\p{sc=Han}\p{sc=Hira}\p{sc=Kana}\p{sc=Hang}\u3000-\u303F\uFF00-\uFF60]/u.test(c) ? 2.2 : /[ijl.,;:'’‘!|·\s]/u.test(c) ? .55 : /[ftrsI()–-]/u.test(c) ? .72 : /[acez]/u.test(c) ? .92 : /[mw]/u.test(c) ? 1.6 : c === '—' ? 2.2 : /[MW]/u.test(c) ? 1.95 : /\p{Lu}/u.test(c) ? 1.42 : /\d/.test(c) ? 1.2 : 1.06), 0);
  const n = wide(name) || 1, word = Math.max(1, ...together(name).flatMap(([s, one]) => one ? [s] : s.split(/[\s—–-]+|(?=[\p{sc=Han}\p{sc=Hira}\p{sc=Kana}])/u)).map((w) => wide(w) * (/\p{Lu}{3}/u.test(w) ? 1.14 : 1))), lines = n <= 13 ? 1 : n <= 32 ? 2 : n <= 60 ? 3 : n <= 110 ? 4 : 5;
  return Math.min(1 / word, lines === 1 ? 1 / n : lines / (n * 1.24)).toFixed(4);
}

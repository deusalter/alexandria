/**
 * Which way each paragraph of an exported book runs and which language it is in, told from its letters exactly as the
 * Studio tells it, so that a file opens right in a reader that knows nothing of Alexandria.
 */
import { directionOf, languageOf } from '../../ui/js/script.js';

const LANGUAGE_MAP = {
  english: 'en',
  french: 'fr',
  german: 'de',
  spanish: 'es',
  italian: 'it',
  portuguese: 'pt',
  dutch: 'nl',
  danish: 'da',
  swedish: 'sv',
  norwegian: 'no',
  polish: 'pl',
  latin: 'la',
  greek: 'el',
  russian: 'ru',
  japanese: 'ja',
  chinese: 'zh',
};

function normalizeBcp47(lang) {
  const raw = String(lang || '').trim();
  if (!raw) return 'en';
  const mapped = LANGUAGE_MAP[raw.toLowerCase()];
  if (mapped) return mapped;
  if (/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/i.test(raw)) {
    const parts = raw.split('-');
    return [parts[0].toLowerCase(), ...parts.slice(1)].join('-');
  }
  return 'en';
}

const base = (lang) => String(lang || '').toLowerCase().split(/[-_]/)[0];
const RTL = new Set(['ar', 'fa', 'ur', 'ps', 'ckb', 'ug', 'sd', 'he', 'yi', 'dv', 'syr']);
const EAST = new Set(['ja', 'zh', 'yue']);
const UPRIGHT = new Set([...RTL, 'ko', 'hi', 'mr', 'ne', 'sa', 'th']);

const BEYOND_LATIN = new Set([...UPRIGHT, ...EAST, 'el', 'grc', 'ru', 'uk', 'be', 'bg', 'mk', 'kk', 'ky', 'mn', 'tg']);

export const runsLeft = (lang) => RTL.has(base(lang));
/** Scripts without italics. 'dots': words set apart have a dot each. 'bold': they are heavier. null: italics. */
export const setApart = (lang) => (EAST.has(base(lang)) ? 'dots' : UPRIGHT.has(base(lang)) ? 'bold' : null);
/** Whether a script has capitals, and with them small capitals and a first line set in them. */
export const hasCapitals = (lang) => !setApart(lang);
export const isEastAsian = (lang) => EAST.has(base(lang)) || base(lang) === 'ko';

/** Selectors for a style sheet, once for every script without italics and capitals: '*' stands for its language. */
export const upright = (...what) => [...UPRIGHT, ...EAST].flatMap((l) => what.map((w) => w.replace('*', `:lang(${l})`))).join(', ');

const words = (inlines) => (inlines || []).map((n) => (n.type === 'text' ? n.text : n.type === 'lineBreak' ? '\n' : n.children ? words(n.children) : '')).join('');

// 'und': Latin letters, which do not tell their language.
const languageIn = (text, known) => languageOf(text, known) || (/\p{Script=Latin}/u.test(text) ? 'und' : null);
/** A line of its own (a title, a name), as { dir, lang }. */
export const lineWay = (text, book = {}) => ({ dir: directionOf(String(text || ''), book.dir || 'ltr'), lang: languageIn(String(text || ''), book.lang) });

const firstOf = (blocks) => { const b = (blocks || []).find((x) => x.type !== 'codeBlock' && x.dir); return b ? { dir: b.dir, lang: b.lang } : {}; };

/** Writes dir and lang on every block, and as `ways` on each line of a poem. One without letters runs as the one before it. */
export function setWays(blocks, book = {}) {
  let was = null;
  const all = [];
  const way = (inlines) => {
    const text = words(inlines), dir = directionOf(text);
    if (dir) was = dir;
    const out = { dir: dir || was || book.dir, lang: languageIn(text, book.lang) };
    all.push(out);
    return out;
  };
  const walk = (list) => {
    for (const b of list || []) {
      if (b.type === 'blockquote') { walk(b.blocks); Object.assign(b, firstOf(b.blocks)); }
      else if (b.type === 'list') { (b.items || []).forEach(walk); Object.assign(b, firstOf((b.items || []).flat())); }
      else if (b.type === 'verse') { b.ways = (b.lines || []).map(way); Object.assign(b, b.ways[0]); }
      else if (b.type === 'table') { for (const c of [b.head || [], ...b.rows].flat()) Object.assign(c, way(c.inlines)); Object.assign(b, firstOf([b.head || [], ...b.rows].flat())); }
      else if (b.type === 'codeBlock') b.dir = 'ltr';
      else if (b.inlines) { Object.assign(b, way(b.inlines)); all.push(b); }
    }
  };
  walk(blocks);
  // Chinese characters alone could be of three languages: they are of the one that stands around them.
  const sure = all.find((x) => /^(ja|ko|zh-)/.test(x.lang || ''))?.lang;
  if (sure) for (const x of all) if (x.lang === 'zh') x.lang = sure;
  return blocks;
}
/** A table as HTML. `cell` gives a cell's words, `way` its language and direction. */
export function tableHtml(block, { cell, way, cls = '' }) {
  const row = (cells, tag) => `<tr>${cells.map((c, i) => `<${tag}${tag === 'th' ? ' scope="col"' : ''}${block.aligns[i] === 'left' ? '' : ` class="${block.aligns[i]}"`}${way(c)}><p>${cell(c.inlines, tag === 'th')}</p></${tag}>`).join('')}</tr>`;
  return `<table${cls ? ` class="${cls}"` : ''}${way({ dir: block.dir })}>${block.head ? `<thead>${row(block.head, 'th')}</thead>` : ''}<tbody>${block.rows.map((r) => row(r, 'td')).join('')}</tbody></table>`;
}

/** The same for a chapter and the notes under it, as parseMarkdown gives them. */
export function setChapterWays({ blocks, footnotes }, book) {
  setWays(blocks, book);
  for (const note of footnotes?.values() || []) setWays(note, book);
}

const LATIN = /\p{Script=Latin}+/gu, SCRIPTS = [
  [/\p{Script=Arabic}+/gu], [/\p{Script=Hebrew}+/gu], [/\p{Script=Greek}+/gu], [/\p{Script=Cyrillic}+/gu], [/\p{Script=Devanagari}+/gu], [/\p{Script=Thai}+/gu],
  [/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu, 2], [/\p{Script=Thaana}+/gu, 1, 'dv'], [/\p{Script=Syriac}+/gu, 1, 'syr'],
];
// Code, tags, and where a link leads.
const NOT_WORDS = /^( {0,3})(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\2[`~]*[ \t]*$|(?![\s\S]))|`[^`\n]*`|<\/?[a-z][^<>\n]*>|(?<=\])\([^()\s]*(?:\s[^()\n]*)?\)|(?:https?:\/\/|www\.)[^\s<>)\]]+/gim;
// Latin letters do not tell their language, but its smallest words do. They are counted in a dozen places of the book.
// A word that several of them have says little: it counts for one, shared out among them. So each says here also what it shares with the others.
const SMALL = Object.entries({
  en: 'the and of to in that was he it his with had not you for she at from', de: 'der die und das nicht ich zu den ist sie ein mit sich auf dem es war von eine',
  fr: 'le la les et des un une que est dans pas il elle qui du je ne au se de en à', es: 'el la los que y en una por con no se las del un su lo más de a',
  it: 'il di che la e un per non una del si della con le i gli era è a da in', pt: 'que o a não uma os do da em com para se um ele ela na no mais de por',
  nl: 'de het een en van ik niet dat is te hij zijn op met voor was er aan om men kan nu af die bij naar zich maar', da: 'og det at en et den til er ikke jeg på med var af han som de der mig sig blev efter fra nu op ud hvad havde om men kan skal så',
  sv: 'och det att en ett den till är inte jag på med var av han som de där mig sig blev efter från nu upp ut vad hade om men kan skall så',
  no: 'og det at en et den til er ikke jeg på med var av han som de der meg seg ble etter fra nå opp ut hva hadde om men kan skal så ikkje eg dei å',
  pl: 'i w nie się na to że z do jest jak był ale tak co od po przez a o', la: 'et in est non ad cum ut qui sed quod esse nec atque ab ex si enim',
}), HAVE = new Map();
for (const [lang, words] of SMALL) for (const w of new Set(words.split(' '))) HAVE.set(w, [...(HAVE.get(w) || []), lang]);
function toldByWords(texts) {
  const all = texts.join('\n'), part = Math.max(1500, Math.floor(all.length / 12)), words = Array.from({ length: 12 }, (_, k) => all.slice(k * part, k * part + 1500)).join(' ').normalize('NFC').toLowerCase().match(/\p{L}+/gu) || [];
  if (words.length < 60) return null;
  const small = {}, told = {}, give = (to, langs = []) => { for (const l of langs) to[l] = (to[l] || 0) + 1 / langs.length / words.length; };
  // Its letters help where the small words are much the same, but do not make it a language of the list by themselves.
  for (const w of words) { give(small, HAVE.get(w)); give(told, HAVE.get(w)); give(told, /[äö]/.test(w) ? ['de', 'sv'] : /[æø]/.test(w) ? ['da', 'no'] : []); }
  const [best] = Object.entries(told).sort((a, b) => b[1] - a[1])[0] || []; return small[best] > 0.05 ? best : null;
}
/** The language and direction of the whole book: what it is said to be in, or else what its words are in, unless most of its letters are of another script.
    All its words are counted, letters without their signs, so that neither its title nor what its chapters open with nor long quotations decide it. A
    character of the East says more than a letter, and counts for two. */
export function bookWay(ms) {
  const all = [ms.title, ...(ms.chapters || []).map((c) => c.rawText)].map((x) => String(x || '').replace(NOT_WORDS, ' ')), said = String(ms.language || '').trim() ? normalizeBcp47(ms.language) : toldByWords(all) || 'en', letters = all.map((t) => t.replace(/\p{M}+/gu, ''));
  const count = (re, weight = 1) => { let n = 0; for (const t of letters) for (const m of t.match(re) || []) n += m.length; return n * weight; };
  const latin = count(LATIN); let most = [latin, null], leftward = 0;
  for (const [re, weight, lang] of SCRIPTS) {
    const n = count(re, weight), left = /Arabic|Hebrew|Thaana|Syriac/.test(re.source); if (left) leftward += n;
    if (n > most[0]) most = [n, re, lang];
  }
  if (most[1]) {
    // Its own letters tell the language, from ten places in the book.
    const own = all.flatMap((t) => t.match(most[1]) || []).join(' '), part = Math.max(200, Math.floor(own.length / 10));
    const found = most[2] || languageOf(Array.from({ length: 10 }, (_, k) => own.slice(k * part, k * part + 190)).join(' '), said) || said;
    return { lang: found, dir: runsLeft(found) ? 'rtl' : 'ltr' };
  }
  return { lang: said, dir: runsLeft(said) && (leftward || !latin) ? 'rtl' : 'ltr' };
}

/** What to write on an element of a page whose own way is `book`: nothing where they agree. */
export function wayAttrs({ dir, lang } = {}, book = {}, { xml = false } = {}) {
  const other = lang && lang !== book.lang && (lang !== 'und' || BEYOND_LATIN.has(base(book.lang))) ? lang : null;
  return (dir && dir !== book.dir ? ` dir="${dir}"` : '') + (other ? ` lang="${other}"${xml ? ` xml:lang="${other}"` : ''}` : '');
}

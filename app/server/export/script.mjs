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
/** The same for a chapter and the notes under it, as parseMarkdown gives them. */
export function setChapterWays({ blocks, footnotes }, book) {
  setWays(blocks, book);
  for (const note of footnotes?.values() || []) setWays(note, book);
}

const LEFTWARD = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/gu, LATIN = /\p{Script=Latin}/gu, count = (text, re) => text.match(re)?.length || 0;
/** The language and direction of the whole book: what it is said to be in, unless most of its letters are of another script.
    Neither its title nor long quotations decide it. */
export function bookWay(ms) {
  const said = normalizeBcp47(ms.language), chapters = ms.chapters || [];
  // languageOf looks at the first two thousand letters: all chapters are asked, in equal parts.
  const each = Math.max(60, Math.floor(1800 / Math.max(1, chapters.length)));
  const text = [ms.title, ...chapters.map((c) => String(c.rawText || '').slice(0, each))].join('\n');
  const found = languageOf(text, said), latin = count(text, LATIN), leftward = count(text, LEFTWARD);
  // For one paragraph fewer letters are enough. One character of the East stands for several letters, so there they are enough here too.
  const most = found && (found === said || isEastAsian(found) || count(text, /\p{L}/gu) - latin > latin);
  if (most) return { lang: found, dir: runsLeft(found) ? 'rtl' : 'ltr' };
  return { lang: said, dir: runsLeft(said) && (leftward || !latin) ? 'rtl' : 'ltr' };
}

/** What to write on an element of a page whose own way is `book`: nothing where they agree. */
export function wayAttrs({ dir, lang } = {}, book = {}, { xml = false } = {}) {
  const other = lang && lang !== book.lang && (lang !== 'und' || BEYOND_LATIN.has(base(book.lang))) ? lang : null;
  return (dir && dir !== book.dir ? ` dir="${dir}"` : '') + (other ? ` lang="${other}"${xml ? ` xml:lang="${other}"` : ''}` : '');
}

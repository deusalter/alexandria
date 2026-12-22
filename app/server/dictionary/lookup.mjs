// A word, looked up: in the language of the passage it stands in, and then in your own archive.
import fs from 'node:fs/promises';
import { safeResolve } from '../fs-atomic.mjs';
import { ISO3_TO_ISO1 } from '../import/calibre.mjs';
import { LANG_MAP } from '../import/common.mjs';
import { searchArchive } from '../search.mjs';
import { lookup } from './english.mjs';
import { lookupYours } from './yours.mjs';

const PLACES = 5;
const ID = /^[^/\\.][^/\\]*$/;

/**
 * "en", "eng", "en-GB", "English" and "English (US)" are one language; one this app does not know keeps the name it
 * came with. Null for what says nothing ("und").
 */
export function languageOf(said) {
  const text = String(said || '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const lower = text.toLowerCase();
  if (/^(und|mul|zxx|unknown)$/.test(lower)) return null;
  const byName = Object.entries(LANG_MAP).find(([, name]) => name.toLowerCase() === lower);
  let code = byName ? byName[0] : /^[a-z]{2,3}([-_][a-z0-9]+)*$/.test(lower) ? lower.split(/[-_]/)[0] : null;
  // "American English" is English; Old, Middle and Scots are not today's.
  if (!code && /\benglish\b/.test(lower) && !/\b(old|middle|anglo|creole|pidgin)\b/.test(lower)) code = 'en';
  if (!code) return { code: null, name: text };
  code = ISO3_TO_ISO1[code] || code;
  return { code, name: LANG_MAP[code] || new Intl.DisplayNames(['en'], { type: 'language' }).of(code) };
}

const readJson = (file) => fs.readFile(file, 'utf8').then((raw) => JSON.parse(raw.replace(/^\uFEFF/, ''))).catch(() => null);

/** The chapter of a book with this id: named by its number as a rule, and looked for if it is not. */
async function chapterOf(folder, textId) {
  const n = /-(\d+)$/.exec(textId);
  const usual = n && await readJson(safeResolve(folder, `${n[1].padStart(3, '0')}.json`));
  if (usual?.id === textId) return usual;
  for (const name of await fs.readdir(folder).catch(() => [])) {
    const chapter = name.endsWith('.json') && await readJson(safeResolve(folder, name));
    if (chapter && chapter.id === textId) return chapter;
  }
  return null;
}

/**
 * The language of the passage: what its block says, else its chapter, else its book or manuscript.
 * A passage that says nothing is read as English, as the importers read a book that says nothing.
 */
export async function passageLanguage(archiveDir, { lang, workId, textId, blockId, manuscript }) {
  let said = languageOf(lang) ? lang : null;
  if (!said && workId && ID.test(workId)) {
    const folder = safeResolve(archiveDir, 'books', workId);
    const chapter = textId ? await chapterOf(safeResolve(folder, 'text'), textId) : null;
    const block = chapter && blockId ? [...(chapter.blocks || []), ...(chapter.footnotes || [])].find((b) => b.id === blockId) : null;
    said = [block?.lang, chapter?.lang, (await readJson(safeResolve(folder, 'meta.json')))?.language].find((l) => languageOf(l));
  }
  if (!said && manuscript && ID.test(manuscript)) {
    said = (await readJson(safeResolve(archiveDir, 'manuscripts', manuscript, 'manuscript.json')))?.language;
  }
  return languageOf(said) || languageOf('en');
}

/**
 * The word as it would be written on its own: without the punctuation it was picked up with, and whole again if it
 * was cut at the end of a line. Two spellings come back for that last case, since "well-\nknown" keeps its hyphen.
 */
export function spellings(selected) {
  const bare = String(selected || '').replace(/\u00ad/g, '').normalize('NFC');
  const tidy = (s) => {
    const out = s.replace(/\s+/g, ' ').trim()
      .replace(/^[^\p{L}\p{N}'\u2019-]+|[^\p{L}\p{M}\p{N}'\u2019.-]+$/gu, '')
      .replace(/^-+|-+$/g, '');
    return /\.\p{L}/u.test(out) ? out : out.replace(/\.+$/, '');
  };
  const cut = /(\p{L})-[ \t]*\r?\n\s*(?=\p{L})/gu;
  return [...new Set([tidy(bare.replace(cut, '$1')), tidy(bare.replace(cut, '$1-'))])].filter(Boolean);
}

/** A handful of other places the word stands, leaving out the chapter you are reading. */
async function placesOf(archiveDir, forms, here) {
  // A book whose title has the word is not a place in its pages.
  const elsewhere = (hit) => !(hit.kind === 'passage' && !hit.textId) && !(here && (hit.textId === here || hit.id === here));
  const lists = [];
  for (const form of forms) {
    const q = `"${form.replace(/"/g, ' ')}"`;
    const search = (limit, offset) => searchArchive(archiveDir, { q, kind: ['passage', 'note', 'manuscript', 'memory'], limit, offset });
    const first = await search(20, 0);
    let hits = first.hits.filter(elsewhere);
    // What you are reading may hold the first twenty of them.
    for (let offset = 20; hits.length < PLACES && offset < Math.min(first.total, 420); offset += 200) {
      hits = hits.concat((await search(200, offset)).hits.filter(elsewhere));
    }
    lists.push(hits);
  }
  const seen = new Set();
  const out = [];
  for (let i = 0; out.length < PLACES && lists.some((list) => i < list.length); i++) {
    for (const list of lists) {
      const hit = list[i];
      if (!hit || out.length >= PLACES) continue;
      const id = `${hit.kind} ${hit.id} ${hit.blockId || ''}`;
      if (!seen.has(id)) { seen.add(id); out.push(hit); }
    }
  }
  return out;
}

/**
 * The dictionaries of yours that may answer for a language. Books of ancient Greek are often marked as Greek, so a
 * Greek passage with no modern Greek dictionary is answered from an ancient one, which each entry names.
 */
const codesFor = ({ code }) => (code === 'el' ? ['el', 'grc'] : code ? [code] : []);

export async function lookUp(archiveDir, asked) {
  const language = await passageLanguage(archiveDir, asked);
  const [joined, hyphened] = spellings(asked.word);
  const builtIn = language.code === 'en';
  const meanings = async (word) => {
    const yours = await lookupYours(archiveDir, codesFor(language), word, languageOf);
    return { ...yours, entries: [...(builtIn ? lookup(word) : []), ...yours.entries] };
  };
  let word = joined;
  let result = await meanings(joined);
  if (!result.entries.length && hyphened) {
    const other = await meanings(hyphened);
    if (other.entries.length) { word = hyphened; result = other; }
  }
  const { entries, skipped } = result;
  const answer = { word, language, dictionary: builtIn || result.covered, found: entries.length > 0, entries };
  if (skipped.length) answer.skipped = skipped;
  if (asked.places !== false) {
    // The word as you met it, and the words it is a form of: "went" also finds "go".
    const forms = [...new Set([word, ...entries.filter((e) => e.form).map((e) => e.word)].map((w) => w.toLowerCase()))].slice(0, 3);
    // Without the archive's index there is still a meaning to give.
    answer.places = await placesOf(archiveDir, forms, asked.textId).catch(() => null);
  }
  return answer;
}

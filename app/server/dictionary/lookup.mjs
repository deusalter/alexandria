// A word, looked up: in the language of the passage it stands in, and then in your own archive.
import fs from 'node:fs/promises';
import { safeResolve } from '../fs-atomic.mjs';
import { LANG_MAP } from '../import/common.mjs';
import { searchArchive } from '../search.mjs';
import { lookup } from './english.mjs';
import { lookupYours } from './yours.mjs';

const PLACES = 5;
const ID = /^[^/\\.][^/\\]*$/;

/** "en", "en-GB" and "English" are one language; one this app does not know keeps the name it came with. */
export function languageOf(said) {
  const text = String(said || '').trim();
  if (!text) return null;
  const lower = text.toLowerCase();
  const byName = Object.entries(LANG_MAP).find(([, name]) => name.toLowerCase() === lower);
  const code = byName ? byName[0] : /^[a-z]{2,3}([-_][a-z0-9]+)*$/.test(lower) ? lower.split(/[-_]/)[0] : null;
  if (!code) return { code: null, name: text };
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
  let said = lang;
  if (!said && workId && ID.test(workId)) {
    const folder = safeResolve(archiveDir, 'books', workId);
    const chapter = textId ? await chapterOf(safeResolve(folder, 'text'), textId) : null;
    const block = chapter && blockId ? [...(chapter.blocks || []), ...(chapter.footnotes || [])].find((b) => b.id === blockId) : null;
    said = block?.lang || chapter?.lang || (await readJson(safeResolve(folder, 'meta.json')))?.language;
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
  const lists = [];
  for (const form of forms) {
    const q = `"${form.replace(/"/g, ' ')}"`;
    lists.push((await searchArchive(archiveDir, { q, kind: ['passage', 'note', 'manuscript', 'memory'], limit: 20 })).hits);
  }
  const seen = new Set();
  const out = [];
  for (let i = 0; out.length < PLACES && lists.some((list) => i < list.length); i++) {
    for (const list of lists) {
      const hit = list[i];
      // A book whose title has the word is not a place in its pages.
      if (!hit || out.length >= PLACES || (hit.kind === 'passage' && !hit.textId) || (here && (hit.textId === here || hit.id === here))) continue;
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

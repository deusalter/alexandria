// Your own dictionaries, read where you put them: <archive>/dictionaries/<language>/…, the folder named by the
// language's code or English name ("la", "grc", "Latin"). Nothing is copied or written. Each is indexed at the first
// word looked up in its language and let go after ten quiet minutes; one that cannot be read is named and left out.
import fs from 'node:fs/promises';
import path from 'node:path';
import { safeResolve } from '../fs-atomic.mjs';
import { fold } from './fold.mjs';
import * as latin from './latin.mjs';
import { openStardict, openTabbed, stardictInfo, Unread } from './stardict.mjs';

const IDLE = 10 * 60 * 1000;
const MOST = { files: 200, depth: 3, entries: 8 };

/**
 * The spelling a word is found under: without accents and breathings, one sigma for both, and in Latin without the
 * difference between i and j or u and v, which editors settle each in their own way. Homograph numbers ("os2") go.
 */
export function keyOf(word, code) {
  let key = fold(word).replace(/ς/g, 'σ').replace(/(?<=\p{L})\s?\d+$/u, '');
  if (code === 'la') key = key.replace(/j/g, 'i').replace(/v/g, 'u');
  return key;
}

/** The dictionaries lying in the archive, found but not yet opened. */
async function found(archiveDir, languageOf) {
  const root = safeResolve(archiveDir, 'dictionaries');
  const dictionaries = [];
  const skipped = [];
  let seen = 0;
  async function walk(dir, code, depth) {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      if (entry.name.startsWith('.') || seen > MOST.files) continue;
      const file = path.join(dir, entry.name);
      const at = path.relative(root, file).split(path.sep).join('/');
      const kind = /\.ifo$/i.test(entry.name) ? 'stardict' : /\.(tsv|tab)$/i.test(entry.name) ? 'tabbed' : null;
      if (entry.isDirectory()) {
        const language = code || languageOf(entry.name)?.code;
        if (language) { if (depth < MOST.depth) await walk(file, language, depth + 1); }
        else skipped.push({ file: at, reason: 'Its folder is not named for a language. Use one such as dictionaries/la or dictionaries/grc.' });
      } else if (entry.isSymbolicLink()) {
        skipped.push({ file: at, reason: 'It is a link to somewhere else. Put the file itself here.' });
      } else if (kind) {
        if (++seen > MOST.files) skipped.push({ file: at, reason: `Only the first ${MOST.files} dictionaries are read. This one and any after it are left out.` });
        else if (code) dictionaries.push({ file, at, kind, language: code });
        else skipped.push({ file: at, reason: 'Put it in a folder named for its language, such as dictionaries/la.' });
      }
    }
  }
  await walk(root, null, 0);
  return { dictionaries, skipped };
}

const open = new Map(); // file → { stamp, loading, timer }
const reason = (err) => (err instanceof Unread ? err.message : 'It could not be read.');

/** What a dictionary's files looked like, to know when you have changed them. */
async function stampOf(file) {
  const base = file.replace(/\.ifo$/i, '');
  const names = base === file ? [file] : [file, ...['.idx', '.idx.gz', '.syn', '.syn.gz', '.syn.dz', '.dict', '.dict.dz'].map((e) => base + e)];
  const stats = await Promise.all(names.map((n) => fs.lstat(n).then((s) => `${s.size}:${s.mtimeMs}`, () => '-')));
  return stats.join(' ');
}

async function index({ file, kind, language }) {
  const words = new Map(); // key → entry numbers, headwords
  const forms = new Map(); // key → entry numbers, the dictionary's other forms
  const add = (word, n, isForm) => {
    const map = isForm ? forms : words;
    const key = keyOf(word, language);
    if (!key) return;
    const at = map.get(key);
    if (at === undefined) map.set(key, n);
    else if (Array.isArray(at)) at.push(n);
    else if (at !== n) map.set(key, [at, n]);
  };
  const book = await (kind === 'stardict' ? openStardict : openTabbed)(file, add);
  return { book, words, forms };
}

/** The opened dictionary, read again if its files have changed. Rejects with why it cannot be read. */
async function loaded(dictionary) {
  const stamp = await stampOf(dictionary.file);
  let held = open.get(dictionary.file);
  if (held?.stamp !== stamp) {
    held = { stamp, loading: index(dictionary) };
    held.loading.catch(() => {}); // a failure is kept, so a broken file is not read again at every word
    open.set(dictionary.file, held);
  }
  clearTimeout(held.timer);
  held.timer = setTimeout(() => open.delete(dictionary.file), IDLE);
  held.timer.unref();
  return held.loading;
}

/** A name for a dictionary that does not give one: its file's. */
const nameOf = (book, file) => book.name || path.basename(file).replace(/\.[^.]+$/, '');

/**
 * The entries a word has in one dictionary: under its own spelling, then by the dictionary's list of forms, then, for
 * Latin, under the headwords the table says it may be a form of. A word found no way at all that ends in "que" ("and")
 * is looked for without it.
 */
function entriesFor({ words, forms }, key, code) {
  const numbers = (map, k) => [map.get(k) ?? []].flat();
  const direct = numbers(words, key);
  const through = numbers(forms, key);
  if (code === 'la') through.push(...latin.headwords(key).flatMap((head) => numbers(words, head)));
  const all = [...new Set([...direct, ...through])];
  if (all.length || code !== 'la' || !/...que$/.test(key)) return { direct, all };
  return { direct: [], all: entriesFor({ words, forms }, key.slice(0, -3), code).all };
}

/** Forgets every index, as the idle timer does. */
export function releaseYours() {
  for (const { timer } of open.values()) clearTimeout(timer);
  open.clear();
  latin.release();
}

/**
 * The word in your dictionaries for the language `codes` names, the first of them you have one that opens.
 * `covered` is false when you have none; `skipped` names the files of yours that could not be read.
 */
export async function lookupYours(archiveDir, codes, word, languageOf) {
  const all = await found(archiveDir, languageOf);
  const skipped = [...all.skipped];
  const entries = [];
  let covered = null; // the language whose dictionaries are answering
  const asked = codes.flatMap((code) => all.dictionaries.filter((d) => d.language === code));
  for (const dictionary of asked) {
    const code = dictionary.language;
    if (covered && code !== covered) break;
    try {
      const { book, words, forms } = await loaded(dictionary);
      covered = code;
      const { direct, all: numbers } = entriesFor({ words, forms }, keyOf(word, code), code);
      // An entry that cannot be read does not take the others with it.
      const tried = await Promise.allSettled(numbers.slice(0, MOST.entries).map(async (n) => ({ n, ...await book.entry(n) })));
      const failed = tried.find((t) => t.status === 'rejected');
      if (failed) skipped.push({ file: dictionary.at, reason: reason(failed.reason) });
      const read = tried.filter((t) => t.status === 'fulfilled').map((t) => t.value);
      // Spelled as you asked, accents and all, comes first.
      const exact = (e) => Number(e.word.normalize('NFC').toLowerCase() === word.normalize('NFC').toLowerCase());
      for (const { n, word: headword, text } of read.sort((a, b) => exact(b) - exact(a))) {
        if (!text) continue;
        entries.push({ word: headword, source: nameOf(book, dictionary.file), texts: [text], ...(direct.includes(n) ? {} : { form: word }) });
      }
    } catch (err) {
      skipped.push({ file: dictionary.at, reason: reason(err) });
    }
  }
  return { entries, covered: Boolean(covered), skipped };
}

/** Every dictionary of yours, opened to see that it can be, and what was left out. */
export async function listYours(archiveDir, languageOf) {
  const all = await found(archiveDir, languageOf);
  const dictionaries = [];
  const skipped = [...all.skipped];
  for (const dictionary of all.dictionaries) {
    try {
      const { book } = await loaded(dictionary);
      const info = dictionary.kind === 'stardict' ? await stardictInfo(dictionary.file) : {};
      dictionaries.push({
        name: nameOf(book, dictionary.file),
        language: dictionary.language,
        builtIn: false,
        words: book.words,
        file: `dictionaries/${dictionary.at}`,
        ...(info.author ? { author: info.author } : {}),
      });
    } catch (err) {
      skipped.push({ file: dictionary.at, reason: reason(err) });
    }
  }
  return { dictionaries, skipped };
}

// A word, looked up: in the language of the passage it stands in, and then in your own archive.
import fs from 'node:fs/promises';
import { safeResolve } from '../fs-atomic.mjs';
import { withArchiveIndex } from '../archive.mjs';
import { ISO3_TO_ISO1 } from '../import/calibre.mjs';
import { LANG_MAP } from '../import/common.mjs';
import { searchArchive } from '../search.mjs';
import { isMidSentenceName, knowsWord, lookup, warmBook } from './english.mjs';
import { isLatin } from './latin.mjs';
import { keyOf, lookupYours } from './yours.mjs';

const PLACES = 5;
const ALL_PLACES = 200;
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
export async function chapterOf(folder, textId) {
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

const idOf = (hit) => `${hit.kind} ${hit.id} ${hit.blockId || ''}`;

/** The first of each place, in the order given. */
const once = (hits) => [...new Map(hits.map((hit) => [idOf(hit), hit]).reverse()).values()].reverse();

/**
 * Search gives one passage of each chapter; a book can be asked for all of them. Every paragraph of yours that holds
 * one of the words, a book at a time and in the book's own order. Where there are more than `most`, they are shared
 * out in turn, so that one long book does not crowd out your notes and your other books.
 */
async function everyPlace(archiveDir, asked, found, elsewhere, most) {
  const books = new Map(); // a book, or a single note or chapter of yours → its places
  for (const hit of found) {
    const id = hit.kind === 'passage' && hit.workId ? hit.workId : idOf(hit);
    if (!books.has(id)) books.set(id, { hit, places: [] });
    books.get(id).places.push(hit);
  }
  let cut = books.size > most; // more than can each be given a place
  const lists = [];
  for (const [id, { hit, places }] of [...books].slice(0, most)) {
    if (hit.kind !== 'passage' || !hit.workId) { lists.push(once(places)); continue; }
    const whole = [];
    for (const q of asked) {
      const answer = await searchArchive(archiveDir, { q, kind: ['passage'], workId: id, order: 'reading', limit: 1000 });
      cut ||= answer.total > 1000;
      whole.push(...answer.hits.filter(elsewhere));
    }
    lists.push(once(whole).sort((a, b) => String(a.blockId).localeCompare(String(b.blockId), 'en', { numeric: true })));
  }
  const share = lists.map(() => 0);
  for (let left = most, gave = true; left && gave;) {
    gave = false;
    lists.forEach((list, i) => { if (left && share[i] < list.length) { share[i] += 1; left -= 1; gave = true; } });
  }
  cut ||= lists.some((list, i) => share[i] < list.length);
  return { places: lists.flatMap((list, i) => list.slice(0, share[i])), more: cut };
}

/** Reading order of chapters in a book (textId -> 0-based index): index-backed when available, else text/*.json on disk. */
async function chapterOrder(archiveDir, workId) {
  if (!workId || !ID.test(workId)) return null;
  const fromIndex = await withArchiveIndex(archiveDir, (index) => index.getWorkById(workId)?.anchorTexts).catch(() => null);
  if (Array.isArray(fromIndex) && fromIndex.length) {
    return new Map(fromIndex.map((id, i) => [id, i]));
  }
  const folder = safeResolve(archiveDir, 'books', workId, 'text');
  const files = (await fs.readdir(folder).catch(() => []))
    .filter((f) => f.endsWith('.json'))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const ids = [];
  for (const name of files) {
    const ch = await readJson(safeResolve(folder, name));
    if (ch?.id) ids.push(ch.id);
  }
  return ids.length ? new Map(ids.map((id, i) => [id, i])) : null;
}

/** Block reading order for one chapter (blockId -> 0-based index), used when upTo differs from the chapter being read. */
async function blockOrderOf(archiveDir, workId, textId) {
  if (!workId || !ID.test(workId) || !textId) return null;
  const ch = await chapterOf(safeResolve(archiveDir, 'books', workId, 'text'), textId);
  const blocks = ch?.blocks;
  if (!Array.isArray(blocks) || !blocks.length) return null;
  return new Map(blocks.map((b, i) => [b.id, i]));
}

/** Other places the word stands, leaving out the chapter you are reading, any pages of that book ahead of `horizon.upTo`, or all pages of `outside`: a handful, or with `all` every one. */
async function placesOf(archiveDir, forms, here, all, outside, horizon = null) {
  const capWork = horizon?.workId && horizon?.upTo && ID.test(horizon.workId) ? horizon.workId : null;
  const order = capWork ? await chapterOrder(archiveDir, capWork) : null;
  const limitIdx = capWork ? (order?.has(horizon.upTo) ? order.get(horizon.upTo) : -1) : -1;
  const checkBlock = Boolean(capWork && limitIdx >= 0 && horizon.upToBlock && horizon.upTo !== here);
  const blockOrder = checkBlock ? await blockOrderOf(archiveDir, capWork, horizon.upTo) : null;
  const blockLimit = blockOrder?.has(horizon.upToBlock) ? blockOrder.get(horizon.upToBlock) : -1;

  // A book whose title has the word is not a place in its pages; inside the book you are reading, never show pages past your furthest place.
  const elsewhere = (hit) => {
    if (hit.kind === 'passage' && !hit.textId) return false;
    if (here && (hit.textId === here || hit.id === here)) return false;
    if (outside && hit.kind === 'passage' && hit.workId === outside) return false;
    if (capWork && hit.kind === 'passage' && hit.workId === capWork) {
      const idx = order?.get(hit.textId);
      if (idx == null || idx > limitIdx) return false;
      if (idx === limitIdx && checkBlock && hit.blockId) {
        if (blockLimit >= 0) {
          const bIdx = blockOrder.get(hit.blockId);
          if (bIdx == null ? String(hit.blockId).localeCompare(String(horizon.upToBlock), 'en', { numeric: true }) > 0 : bIdx > blockLimit) return false;
        } else if (String(hit.blockId).localeCompare(String(horizon.upToBlock), 'en', { numeric: true }) > 0) {
          return false;
        }
      }
    }
    return true;
  };
  const asked = forms.map((form) => `"${form.replace(/"/g, ' ')}"`);
  const most = all ? ALL_PLACES : PLACES;
  const lists = [];
  for (const q of asked) {
    const search = (limit, offset) => searchArchive(archiveDir, { q, kind: ['passage', 'note', 'manuscript', 'memory'], limit, offset });
    const first = await search(20, 0);
    let hits = first.hits.filter(elsewhere);
    // What you are reading may hold the first twenty of them.
    for (let offset = 20; hits.length <= most && offset < Math.min(first.total, most + 420); offset += 200) {
      hits = hits.concat((await search(200, offset)).hits.filter(elsewhere));
    }
    lists.push(hits);
  }
  // A few are taken in turn from each word asked for.
  const turns = Array.from({ length: Math.max(0, ...lists.map((list) => list.length)) }, (_, i) => lists.map((list) => list[i])).flat().filter(Boolean);
  if (all) {
    // A common word's passages can fill the whole ranking, so what you wrote yourself is asked for by itself too.
    for (const q of asked) turns.push(...(await searchArchive(archiveDir, { q, kind: ['note', 'manuscript', 'memory'], limit: most })).hits.filter(elsewhere));
    return everyPlace(archiveDir, asked, turns, elsewhere, most);
  }
  const out = once(turns);
  const places = out.slice(0, most);
  // A word met in few chapters may still stand in them more often than once each.
  const more = out.length > most || (await everyPlace(archiveDir, asked, turns, elsewhere, places.length)).more;
  return { places, more };
}

/**
 * The dictionaries of yours that may answer for a language. Books of ancient Greek are often marked as Greek, so a
 * Greek passage with no modern Greek dictionary is answered from an ancient one, which each entry names.
 */
const codesFor = ({ code }) => (code === 'el' ? ['el', 'grc'] : code ? [code] : []);

/** Reads book metadata from meta.json for historical era and domain context (year, author, translator, title, subjects). */
async function bookMeta(archiveDir, workId) {
  if (!workId || !ID.test(workId)) return null;
  const meta = await readJson(safeResolve(archiveDir, 'books', workId, 'meta.json'));
  if (!meta || typeof meta !== 'object') return null;
  const y = meta.year;
  return {
    year: y != null && y !== '' && Number.isFinite(Number(y)) ? Number(y) : null,
    author: typeof meta.author === 'string' ? meta.author : null,
    translator: typeof meta.translator === 'string' ? meta.translator : null,
    title: typeof meta.title === 'string' ? meta.title : null,
    subjects: Array.isArray(meta.subjects) ? meta.subjects : null,
  };
}

const LATIN_CLUE = new Set('ego est sunt non cum ad ut sed et si de qui quae quod quorum fui esse facit saltum beati scias primum motum'.split(' '));

/** True when a single word inside an English book sits inside a Latin clause (e.g. "Scias quod ego fui", "Beati quorum tecta sunt peccata"). */
function inLatinClause(plainWord, before, after) {
  if (!plainWord || /\s/.test(plainWord)) return false;
  if (!isLatin(keyOf(plainWord, 'la'))) return false;
  const nearBefore = (String(before || '').split(/[.!?;:\u2014\u2013\n"“‘]/).pop() || '').match(/[A-Za-z]{2,}/g) || [];
  const nearAfter = (String(after || '').split(/[.!?;:\u2014\u2013\n"”’]/)[0] || '').match(/[A-Za-z]{2,}/g) || [];
  const neighbors = [...nearBefore.slice(-3), ...nearAfter.slice(0, 3)].map((w) => w.toLowerCase());
  if (!neighbors.length) return false;
  let latinOnly = 0;
  let latinCue = 0;
  for (const w of neighbors) {
    const la = isLatin(keyOf(w, 'la'));
    if (la && !knowsWord(w)) latinOnly += 1;
    if (la && LATIN_CLUE.has(w)) latinCue += 1;
  }
  return latinOnly >= 2 || (latinOnly >= 1 && latinCue >= 1);
}

export async function lookUp(archiveDir, asked) {
  const [resolvedLang, meta] = await Promise.all([
    passageLanguage(archiveDir, asked),
    bookMeta(archiveDir, asked.workId),
    warmBook().catch(() => null),
  ]);
  let language = resolvedLang;
  const year = asked.year != null && asked.year !== '' && Number.isFinite(Number(asked.year))
    ? Number(asked.year)
    : (meta?.year ?? null);
  const authorYear = asked.authorYear != null && asked.authorYear !== '' && Number.isFinite(Number(asked.authorYear))
    ? Number(asked.authorYear)
    : null;
  const author = asked.author || meta?.author || null;
  const translator = asked.translator || meta?.translator || null;
  const title = asked.title || meta?.title || null;
  const subjects = asked.subjects || meta?.subjects || null;
  const opts = {
    before: asked.before || '',
    after: asked.after || '',
    ...(year != null ? { year } : {}),
    ...(authorYear != null ? { authorYear } : {}),
    ...(author ? { author } : {}),
    ...(translator ? { translator } : {}),
    ...(title ? { title } : {}),
    ...(subjects ? { subjects } : {}),
  };
  const [joined, hyphened] = spellings(asked.word);
  let builtIn = language.code === 'en';
  const plain = (joined || '').replace(/^['’‘]+|['’‘]+$/g, '');
  if (builtIn && inLatinClause(plain, opts.before, opts.after)) {
    language = languageOf('la');
    builtIn = false;
  }
  const meanings = async (word) => {
    const yours = await lookupYours(archiveDir, codesFor(language), word, languageOf);
    return { ...yours, entries: [...(builtIn ? lookup(word, opts) : []), ...yours.entries] };
  };
  let word = joined;
  let result = await meanings(joined);
  if (!result.entries.length && hyphened) {
    const other = await meanings(hyphened);
    if (other.entries.length) { word = hyphened; result = other; }
  }
  // An English book has Latin in it: a word that English does not know and Latin does is looked up as Latin.
  if (builtIn && !result.entries.length && isLatin(keyOf(plain, 'la'))) {
    language = languageOf('la');
    builtIn = false;
    result = await meanings(plain);
  }
  const { entries, skipped } = result;
  const answer = { word, language, dictionary: builtIn || result.covered, found: entries.length > 0, entries };
  if (builtIn && !entries.length && isMidSentenceName(word, asked.before)) answer.properName = true;
  if (skipped.length) answer.skipped = skipped;
  if (asked.places !== false) {
    // The word as you met it, and the words it is a form of: "went" also finds "go".
    const forms = [...new Set([word, ...entries.filter((e) => e.form).map((e) => e.word)].map((w) => w.toLowerCase()))].slice(0, 3);
    // Without the archive's index there is still a meaning to give.
    const horizon = asked.workId && asked.upTo ? { workId: asked.workId, upTo: asked.upTo, upToBlock: asked.upToBlock || null } : null;
    const found = await placesOf(archiveDir, forms, asked.textId, asked.places === 'all', asked.outside, horizon).catch(() => null);
    answer.places = found?.places ?? null;
    if (found?.more) answer.more = true;
  }
  return answer;
}

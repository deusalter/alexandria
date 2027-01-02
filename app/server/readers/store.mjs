// Where letters about your book are kept, and what the book is after.
//
//   manuscripts/<id>/letters/<l-2027-01-01-7f3a9c>.json   one reading: who read, what, the account of the stranger, the remarks
//                                                         with their places, the letter itself, and what was said about it since
//   manuscripts/<id>/poetics.json                         what this work is after, a list of short statements: what you said you
//                                                         mean, and what a reader took from the pages. Only you can say "meant".
//
// Both are readable without the app. A letter's file has a name that no other computer gives, so that two never meet in one.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { tellOfFiles } from '../archive.mjs';
import { enterArchiveRequest } from '../archive-gate.mjs';
import { atomicWriteJson, moveToTrash, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { assertManuscriptId, manuscriptDir, manuscriptMetaPath } from '../manuscripts/paths.mjs';
import { withArchiveLock } from '../memory/lock.mjs';
import { numbersOf } from './rests.mjs';

const LETTER = /^l-\d{4}-\d{2}-\d{2}-[a-f0-9]{6}$/, ENTRY = /^m-[a-f0-9]{8}$/;
export const isLetterId = (id) => typeof id === 'string' && LETTER.test(id);
const now = () => new Date().toISOString();
const gone = () => httpError(404, 'That letter is not here.');
const dirOf = (archiveDir, ms) => safeResolve(manuscriptDir(archiveDir, ms), 'letters');
const fileOf = (archiveDir, ms, id) => safeResolve(dirOf(archiveDir, ms), `${id}.json`);
const poeticsFile = (archiveDir, ms) => safeResolve(manuscriptDir(archiveDir, ms), 'poetics.json');
const locked = (archiveDir, ms, fn) => withArchiveLock(archiveDir, `letters-${ms}`, fn);

/** From the background: never while the whole archive is being restored. */
export async function apart(archiveDir, ms, fn) {
  const leave = await enterArchiveRequest(archiveDir);
  try { return await locked(archiveDir, ms, fn); } finally { leave(); }
}

export async function assertWork(archiveDir, ms) {
  assertManuscriptId(ms);
  await fs.access(manuscriptMetaPath(archiveDir, ms)).catch(() => { throw httpError(404, `Manuscript "${ms}" was not found.`); });
}

// ---------- letters ----------

const isLetter = (x, id) => x && typeof x === 'object' && x.id === id && typeof x.state === 'string' && Array.isArray(x.about?.chapters);

export async function getLetter(archiveDir, ms, id) {
  assertManuscriptId(ms);
  if (!isLetterId(id)) throw gone();
  const it = await readJsonIfExists(fileOf(archiveDir, ms, id), null).catch(() => null);
  if (!isLetter(it, id)) throw gone();
  return it;
}

/** All of them, the newest first. What somebody else put in the folder is left alone and not shown. */
export async function listLetters(archiveDir, ms) {
  assertManuscriptId(ms);
  const names = (await fs.readdir(dirOf(archiveDir, ms)).catch(() => [])).filter((f) => f.endsWith('.json') && LETTER.test(f.slice(0, -5)));
  const all = await Promise.all(names.map((f) => getLetter(archiveDir, ms, f.slice(0, -5)).catch(() => null)));
  return all.filter(Boolean).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : -1));
}

async function write(archiveDir, ms, it) {
  it.at = now();
  const file = fileOf(archiveDir, ms, it.id);
  await atomicWriteJson(file, it);
  await tellOfFiles(archiveDir, [file]).catch(() => {});
  return it;
}

export async function newLetter(archiveDir, ms, fields) {
  await assertWork(archiveDir, ms);
  return locked(archiveDir, ms, async () => {
    const date = now(), id = `l-${date.slice(0, 10)}-${crypto.randomBytes(3).toString('hex')}`;
    return write(archiveDir, ms, { id, date, ...fields });
  });
}

/** fn changes the letter in place; what it returns is answered. */
export const changeLetter = (archiveDir, ms, id, fn) => apart(archiveDir, ms, async () => {
  const it = await getLetter(archiveDir, ms, id);
  await fn(it);
  return write(archiveDir, ms, it);
});

/** mayGo: asked when nobody else can change it any more. */
export const putLetterAway = (archiveDir, ms, id, mayGo = () => {}) => locked(archiveDir, ms, async () => {
  mayGo();
  await getLetter(archiveDir, ms, id);
  const file = fileOf(archiveDir, ms, id);
  await moveToTrash(archiveDir, file);
  await tellOfFiles(archiveDir, [file]).catch(() => {});
});

// ---------- what the work is after ----------

export const MEANT = 'meant', READ = 'read';
const MOST_ENTRIES = 200, MOST_WORDS = 2000;
const isEntry = (e) => e && typeof e === 'object' && !e.gone && ENTRY.test(e.id || '') && typeof e.says === 'string' && [MEANT, READ].includes(e.kind);

export async function getPoetics(archiveDir, ms) {
  assertManuscriptId(ms);
  const raw = await readJsonIfExists(poeticsFile(archiveDir, ms), null).catch(() => null);
  return Array.isArray(raw?.entries) ? raw.entries.filter(isEntry) : [];
}

async function changePoetics(archiveDir, ms, fn) {
  await assertWork(archiveDir, ms);
  return locked(archiveDir, ms, async () => {
    const file = poeticsFile(archiveDir, ms);
    let raw = null;
    try { raw = JSON.parse(await fs.readFile(file, 'utf8')); if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('no list of ours'); } catch (e) { raw = null; if (e.code !== 'ENOENT') await moveToTrash(archiveDir, file).catch(() => {}); } // somebody's hand was in it: it is not written over
    const entries = Array.isArray(raw?.entries) ? raw.entries : [], out = await fn(entries);
    await atomicWriteJson(file, { ...raw, version: 1, entries });
    await tellOfFiles(archiveDir, [file]).catch(() => {});
    return out;
  });
}

const wordsOf = (says) => {
  const text = typeof says === 'string' ? says.replace(/\r\n?/g, '\n').trim() : '';
  if (!text) throw httpError(400, 'Say what is meant.');
  if (text.length > MOST_WORDS) throw httpError(413, `At most ${MOST_WORDS} characters.`);
  return text;
};
const chapterOf = (n) => { if (n === undefined || n === null) return {}; if (!Number.isInteger(n) || n < 1) throw httpError(400, 'n must be the number of a chapter.'); return { n }; };

/**
 * What you mean, in your words, for the whole work or for a chapter (n), and for a place in it (place: { before, words, after, at }).
 * from: the letter and the remark it answers.
 */
export const addMeant = (archiveDir, ms, { says, n, place = null, from = null, by = null }) => changePoetics(archiveDir, ms, async (entries) => {
  if (entries.filter((x) => !x?.gone).length >= MOST_ENTRIES) throw httpError(409, 'There is no room for more here. Take out what is settled.');
  const e = { id: `m-${crypto.randomBytes(4).toString('hex')}`, kind: by ? READ : MEANT, by: by || 'you', date: now(), says: wordsOf(says), ...chapterOf(n), ...(n && numbersOf(await readJsonIfExists(manuscriptMetaPath(archiveDir, ms), {}))), ...(place?.words && { place }), ...(from && { from }) };
  entries.push(e);
  return e;
});

/** Your words anew, or a reader's statement made yours by saying so. */
export const changeMeant = (archiveDir, ms, id, { says, kind }) => changePoetics(archiveDir, ms, (entries) => {
  const e = entries.find((x) => x?.id === id && !x.gone);
  if (!e) throw httpError(404, 'That is not here.');
  if (says !== undefined) e.says = wordsOf(says);
  // Who puts a statement into other words, or says yes to it, means it from then on.
  if (e.kind === READ && (kind === MEANT || says !== undefined)) Object.assign(e, { kind: MEANT, read: e.by, by: 'you' });
  e.changed = now();
  return e;
});

export const dropMeant = (archiveDir, ms, id) => changePoetics(archiveDir, ms, (entries) => {
  const i = entries.findIndex((x) => x?.id === id && !x.gone);
  if (i < 0) throw httpError(404, 'That is not here.');
  const was = entries[i];
  entries[i] = { id, kind: was.kind, date: was.date, changed: now(), gone: true }; // without its words: another computer that still has it learns that it is gone
  return was;
});

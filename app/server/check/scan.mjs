// One reading of the archive's plain files. It runs in a worker (see worker.mjs). It changes nothing but two things:
// an old unfinished save whose contents are accounted for goes to the trash, and what was seen is written to
// .alexandria/check.json, so that the next reading opens only what changed.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { atomicWriteFile, moveToTrash, todayIso } from '../fs-atomic.mjs';
import { backupsHere, findFilesInBackups, findInBackups } from './backups.mjs';
import { hashOf, isChapter, lookAtBooks, readChapter } from './books.mjs';
import { classifyArchiveFile, isSyncTempFile, parsePlaceholderFilename } from '../sync/names.mjs';
import { findGone, readPast } from './gone.mjs';
import { knownFrom, readOlderLetters } from './letters.mjs';
import { hasWords, mend } from './mend.mjs';
import { dayName, nameFor } from './names.mjs';
import { addCopies, isDay, lookAtDays, mendCopies } from './past.mjs';
import { ownFileStamp, rebuildParts, sparedIn } from './rebuild.mjs';
import { findSpoiled, joinWritten, marksOf } from './spoiled.mjs';
import { UNFINISHED_RE, isOnlineOnly, isSyncedFolder, checkSave, saveIdle, sameSave, saveStamp, statOrNull, weighUnfinished } from './files.mjs';

export const STATE_REL = ['.alexandria', 'check.json'];
const RESTORE_MARKER = ['.trash', '.restore-in-progress.json'];
// Where an unfinished save goes when you set it aside. Nothing in the app reads this folder.
export const UNFINISHED_DIR = 'unfinished';
// The second name is for an archive that already has a file of yours called by the first.
export const ASIDE_DIRS = [UNFINISHED_DIR, `${UNFINISHED_DIR} saves`];
const MOST_BYTES = 32 * 1024 * 1024;
const RETRY_MS = 4000;
const ARRIVING_MS = 10 * 60 * 1000;
const TRYING_MS = 20 * 1000;
const MOST_SAID = 3;
const SKIP_TOP = new Set(['.alexandria', '.trash', 'history', ...ASIDE_DIRS]);
const TEXT = new Set(['.md', '.markdown', '.txt']);
const UTF8 = new TextDecoder('utf-8', { fatal: true });
const BLANK = Buffer.alloc(4);
const CACHES = ['connections-cache.json', 'connections-notes-cache.json', 'discoveries-index.json'];
// It may be read the next time: gone meanwhile, held by another program, too many files open, a slow disk.
const PASSING = new Set(['ENOENT', 'ENOTDIR', 'EBUSY', 'EAGAIN', 'EMFILE', 'ENFILE', 'ETIMEDOUT']);

// Sorted so that what may be lost comes first.
export const KINDS = {
  restore: { rank: 0, problem: 'Bringing back a backup stopped partway.', fix: { kind: 'open', label: 'Put it back', href: '#settings/backup' } },
  alone: { rank: 1, problem: 'Only an unfinished save of this is left.', head: 'Only an unfinished save is left', fix: { kind: 'bring', label: 'Bring it back' } },
  gone: { rank: 2, problem: 'It is gone.', head: 'Gone', fix: { kind: 'open', label: 'Backups', href: '#settings/backup' }, leave: 'Leave it' },
  unreadable: { rank: 2, problem: 'It cannot be read.', head: 'Cannot be read', fix: { kind: 'open', label: 'Backups', href: '#settings/backup' } },
  part: { rank: 2, problem: 'Part of it cannot be read.', head: 'Partly unreadable', fix: { kind: 'open', label: 'Backups', href: '#settings/backup' } },
  empty: { rank: 2, problem: 'It is empty.', head: 'Empty', fix: { kind: 'open', label: 'Backups', href: '#settings/backup' } },
  blank: { rank: 2, problem: 'Part of it is blank, as if the writing stopped.', head: 'Partly blank', fix: { kind: 'open', label: 'Backups', href: '#settings/backup' } },
  marks: { rank: 2, problem: 'A mark in it is gone.', head: 'Marks are gone', fix: { kind: 'open', label: 'Backups', href: '#settings/backup' }, leave: 'Leave it' },
  cut: { rank: 2, problem: 'The end of it is missing.', head: 'The end is missing', fix: { kind: 'open', label: 'Backups', href: '#settings/backup' }, leave: 'Leave it' },
  swapped: { rank: 2, problem: 'It has the words of another chapter.', head: 'In each other’s place', fix: { kind: 'open', label: 'Backups', href: '#settings/backup' }, leave: 'Leave it' },
  book: { rank: 3, problem: 'Part of it is gone.', head: 'Books', fix: { kind: 'open', label: 'Backups', href: '#settings/backup' }, leave: 'Leave it' },
  past: { rank: 4, problem: 'Some cannot be read.', fix: { kind: 'open', label: 'Backups', href: '#settings/backup' }, leave: 'Leave it' },
  differs: { rank: 4, problem: 'A second version of it was never finished saving.', head: 'Different copies', fix: { kind: 'keep', label: 'Set it aside' } },
};

export const byRisk = (a, b) => KINDS[a.code].rank - KINDS[b.code].rank || a.file.localeCompare(b.file);

export const itemId = (code, rel) => 'chk-' + crypto.createHash('sha256').update(`${code}\0${rel}`).digest('hex').slice(0, 16);

export function makeItem(code, rel, extra = {}) {
  const target = extra.target || rel;
  const name = path.posix.basename(target).replace(/\.(md|markdown|txt|json|jsonl)$/i, '');
  return {
    id: itemId(code, rel), code, file: rel, name, href: classifyArchiveFile(target).openRoute,
    problem: KINDS[code].problem, ...(KINDS[code].head ? { head: KINDS[code].head } : {}), fix: { ...KINDS[code].fix }, ...(KINDS[code].leave ? { leave: KINDS[code].leave } : {}), ...extra,
  };
}

export async function readState(archiveDir) {
  try {
    const state = JSON.parse(await fs.readFile(path.join(archiveDir, ...STATE_REL), 'utf8'));
    if (state?.version === 1 && state.files && Array.isArray(state.items)) return state;
  } catch { /* a cache: read everything again */ }
  return { version: 1, fullAt: 0, checkedAt: 0, files: {}, items: [] };
}

export const writeState = (archiveDir, state) => atomicWriteFile(path.join(archiveDir, ...STATE_REL), JSON.stringify(state) + '\n');

// Whole as JSON, these are still nothing when they hold a list, a number or null instead of a record.
const RECORD = /^(?:state\.json|books\/[^/]+\/meta\.json|manuscripts\/[^/]+\/manuscript\.json|summons\/[^/.][^/]*\.json|scholar\/(?:sources|quotations)\/[^/]+\.json|scholar\/projects\/[^/]+\/project\.json|manuscripts\/[^/]+\/people\.json|(?:discoveries|errands|compositions)\/[^/.][^/]*\.json|privacy\/exclusions\.json)$/;
const isRecord = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** What is wrong with these bytes: a code of KINDS, or nothing. Your own notes may be in any lettering. */
export function faultOf(rel, buf) {
  const ext = path.posix.extname(rel).toLowerCase();
  const yours = rel.startsWith('memory/notes/');
  if (TEXT.has(ext)) {
    if (buf.includes(BLANK) && !(buf[0] === 0xff && buf[1] === 0xfe) && !(buf[0] === 0xfe && buf[1] === 0xff)) return ['blank'];
    if (!yours) try { UTF8.decode(buf); } catch (e) { return ['unreadable', e.message]; }
    return null;
  }
  const text = buf.toString('utf8').replace(/^\uFEFF/, '');
  if (ext === '.json') {
    if (!buf.length) return ['empty'];
    try {
      const value = JSON.parse(text);
      return (RECORD.test(rel) && !isRecord(value)) || (rel.startsWith('history/days/') && !isDay(value)) ? ['unreadable', 'There is no record in it.'] : null;
    } catch (e) { return ['unreadable', e.message]; }
  }
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    try {
      if (!isRecord(JSON.parse(lines[i].replace(/^\uFEFF/, '')))) return ['part', `line ${i + 1}: no record`];
    } catch (e) { return ['part', `line ${i + 1}: ${e.message}`]; }
  }
  return null;
}

const isRead = (rel) => {
  const ext = path.posix.extname(rel).toLowerCase();
  return TEXT.has(ext) || ((ext === '.json' || ext === '.jsonl') && !rel.startsWith('memory/notes/'));
};

/** The archive is being put back to an earlier day, here or on another computer. */
const restoresUnderway = async (base) => (await fs.readdir(path.join(base, '.trash')).catch(() => [])).some((n) => /^\.history-restore-in-progress/.test(n));

async function lookAt(abs, rel, stat) {
  if (stat.size > MOST_BYTES) return { fault: null, buf: null };
  const buf = await fs.readFile(abs);
  return { fault: faultOf(rel, buf), buf };
}

/** A database is asked whether it is whole. False only when it answers that it is not. */
export function databaseIsSound(file) {
  let db = null;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    return db.prepare('PRAGMA quick_check(1)').get()?.quick_check === 'ok';
  } catch (err) {
    return !(err?.errcode === 11 || err?.errcode === 26 || /malformed|not a database/i.test(String(err?.message)));
  } finally {
    try { db?.close(); } catch {}
  }
}

async function checkCaches(base, databases, inCloud) {
  const bad = { databases: [], files: [] };
  const sound = [];
  // A cache that is only in the cloud is left there: asking it anything would fetch it.
  const here = async (file) => {
    const stat = await statOrNull(file);
    return Boolean(stat) && !isOnlineOnly(stat, inCloud);
  };
  for (const file of databases) {
    if (!(await here(file))) continue;
    (databaseIsSound(file) ? sound : bad.databases).push(file);
  }
  for (const name of CACHES) {
    const file = path.join(base, '.alexandria', name);
    if (!(await here(file))) continue;
    try {
      JSON.parse(await fs.readFile(file, 'utf8'));
      sound.push(file);
    } catch {
      bad.files.push(file);
    }
  }
  // A copy set aside goes once its successor is there and whole. It is a cache, never your words.
  for (const file of sound) {
    for (const suffix of ['.aside', '-wal.aside', '-shm.aside']) await fs.rm(file + suffix, { force: true }).catch(() => {});
  }
  return bad;
}

// A file that cannot be read is offered back from the last day it was whole, when the history has one. What you can
// still read is never traded for it: a page with words in it is not offered, and a file of lines has only its broken
// lines made good.
// Answers with what it looked for, and with `sound`, which says whether some bytes would do.
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const LETTERS = { problem: 'Some of its letters cannot be read.', head: 'Letters that cannot be read', fix: { kind: 'letters', label: 'Mend them' }, detail: undefined };
async function offerEarlier(base, found, inCloud) {
  const now = new Map();
  for (const item of found) {
    if (item.code === 'gone' && item.file === item.known) { now.set(item.file, { item, buf: null, lines: false }); continue; }
    if (item.was) { now.set(item.file, { item, lines: Boolean(item.ids), exact: item.was }); continue; }
    if (!['unreadable', 'part', 'empty', 'blank'].includes(item.code)) continue;
    const buf = await fs.readFile(path.join(base, item.file)).catch(() => null);
    if (!buf) continue;
    if (TEXT.has(path.posix.extname(item.file).toLowerCase())) {
      const older = item.code === 'unreadable' ? readOlderLetters(buf) : null;
      if (older?.sure) Object.assign(item, LETTERS);
      else if (older) now.set(item.file, { item, older: older.text });
      if (older || hasWords(buf)) continue;
    }
    const lines = item.code === 'part' && mend(buf, Buffer.alloc(0)).whole > 0;
    now.set(item.file, { item, buf, lines });
  }
  if (!now.size) return { asked: now };
  const { findSoundVersions } = await import('../history/engine.mjs');
  const here = async (file) => {
    const stat = await statOrNull(file);
    return Boolean(stat) && !isOnlineOnly(stat, inCloud);
  };
  const sound = (rel, buf) => now.get(rel).older ? !faultOf(rel, buf) && knownFrom(now.get(rel).older, buf.toString('utf8')) : now.get(rel).exact ? sha(buf) === now.get(rel).exact : buf.length > 0 && !(isRead(rel) && faultOf(rel, buf)) && (!now.get(rel).lines || mend(now.get(rel).buf, buf).mended > 0);
  const held = new Set();
  const earlier = await findSoundVersions(base, [...now.keys()], { sound, here, held }).catch(() => null);
  for (const [rel, { item, lines, older }] of now) {
    const was = earlier?.get(rel);
    if (older) { if (was) Object.assign(item, LETTERS); now.delete(rel); } // no other copy is asked for: its words are here
    else if (was) item.fix = { kind: 'restore', ...was, ...(lines ? { mend: true } : {}), ...(item.ids ? { ids: item.ids } : {}) };
    // What no day holds any more (you had it forgotten, say) is not spoken of again.
    else if (item.known && earlier && !held.has(rel)) item.forgotten = true;
  }
  return { asked: now, sound };
}

/** What no day of the history holds whole may still be in a backup. */
async function offerFromBackups(items, before, { asked, sound, full, until, backups }) {
  const known = new Map((before.items || []).map((i) => [i.id, i]));
  const others = JSON.stringify(before.backups || []) !== JSON.stringify(backups.map((b) => b.file));
  const wanted = [];
  for (const item of items) {
    const was = known.get(item.id);
    // One that a day of the history held the last time was not looked for in them.
    if (full || others || !was || was.untried || was.fix.versionId || String(was.stamp) !== String(item.stamp)) wanted.push(item);
    else if (was.fix.backup) item.fix = was.fix;
  }
  const { found, left } = await findFilesInBackups(wanted.map((i) => i.file), { backups, sound, until });
  for (const item of wanted) {
    const at = found.get(item.file);
    if (at) item.fix = { kind: 'restore', ...at, ...(asked.get(item.file).lines ? { mend: true } : {}), ...(item.ids ? { ids: item.ids } : {}) };
    else if (left.has(item.file)) item.untried = true;
  }
  return left.size > 0;
}

/** Nothing holds it any more: that is said, with what is lost, and the line can be put away. */
function sayPlainly(item, was, marks) {
  item.leave ||= 'Leave it';
  if (item.untried) return;
  const copy = item.code === 'gone' || item.code === 'book' ? 'no copy' : 'no whole copy';
  item.problem += ` ${copy.replace('n', 'N')} was found.`;
  if (item.code !== 'book') item.head = `${item.head}, and ${copy} was found`;
  if (item.whole) item.lost = marks ? 'Your marks in it are still here.' : undefined;
  else if (was) item.lost = `It ${was.words && !/\.jsonl?$/.test(item.file) ? `had ${was.words.toLocaleString('en')} ${was.words === 1 ? 'word' : 'words'}` : 'was whole'} on ${dayName(todayIso(new Date(was.at)))}.`;
}

/**
 * A book is made whole from the file it came from, when that file still gives the same book, and otherwise from the
 * newest backup that has the same book.
 */
async function offerBooks(base, items, before, { full, until, backups }) {
  const known = new Map((before.items || []).map((i) => [i.id, i]));
  const others = JSON.stringify(before.backups || []) !== JSON.stringify(backups.map((b) => b.file));
  let untried = false;
  const asked = [];
  for (const item of items) {
    const was = known.get(item.id);
    item.source = `${item.source || ''} ${await ownFileStamp(base, item.dir)}`; // its chapters are compared with it as well
    // What its own file gives for all of it needs no other backup.
    const ofOwn = was?.fix.kind === 'book' && !was.fix.whole && !Object.keys(was.fix.from || {}).length && was.fix.rels.length >= item.parts?.length;
    if (!full && was && was.stamp === item.stamp && was.source === item.source && String(was.meta) === String(item.meta) && !was.untried && (ofOwn || !others)) { item.fix = was.fix; continue; }
    if (Date.now() > until) { item.untried = untried = true; continue; } // the list is not kept waiting: the next reading goes on
    const own = item.whole ? [] : (await rebuildParts(base, { dir: item.dir, rels: item.parts.map((p) => p.rel) }).catch(() => [])).map((p) => p.rel);
    asked.push({ item, own, dir: item.dir, whole: item.whole, hash: item.hash, last: item.last, parts: item.whole ? [] : item.parts.filter((p) => !own.includes(p.rel)) });
  }
  const found = await findInBackups(base, asked.filter((b) => b.whole || b.parts.length), { backups, until: until + TRYING_MS });
  for (const { item, own, dir } of asked) {
    const { from = {}, at = null, whole, without, lacks, damaged, details, late } = found.get(dir) || {};
    if (late) item.untried = untried = true;
    const rels = whole ? [] : await sparedIn(base, dir, [...own, ...Object.keys(from)]).catch(() => []);
    for (const rel of Object.keys(from)) if (!rels.includes(rel)) delete from[rel];
    if (whole && !(late && lacks)) item.fix = { kind: 'book', whole, at, details, ...(lacks ? { lacks, without, damaged } : {}) };
    else if (rels.length) item.fix = { kind: 'book', rels, from, at: own.length ? null : at };
  }
  return untried;
}

const json = (text) => { try { return JSON.parse(text); } catch { return null; } };

/** The entries for what is gone. A book whose whole folder is gone is one entry, not one for each of its files. */
async function goneItems(base, gone, { inCloud, now }) {
  const { readHistoryObject } = await import('../history/engine.mjs');
  const items = [];
  const was = new Map();
  for (const [rel, g] of Object.entries(gone)) {
    if (inCloud && now - g.seen < ARRIVING_MS) continue; // perhaps still on its way
    const book = /^books\/[^/]+(?=\/meta\.json$)/.exec(rel)?.[0];
    const whole = book && !(await statOrNull(path.join(base, book)));
    if (g.size <= MOST_BYTES) was.set(rel, (await readHistoryObject(base, g.obj, g.sha).catch(() => null))?.toString('utf8') || '');
    const meta = whole && json(was.get(rel));
    items.push(makeItem('gone', whole ? book : rel, { known: rel, href: null, ...(whole ? { dir: book, whole: true, ...(meta ? { hash: hashOf(meta), last: { meta, at: g.at, obj: g.obj, sha: g.sha } } : {}) } : {}) }));
  }
  return { items, was };
}

/** The history itself: a day that cannot be read, and the copies of your pages that are not what they were. */
async function lookAtPast(base, before, { full, inCloud, now, named }) {
  const known = before.past || {};
  const copies = new Map();
  // What could not be read is looked for only while a day still names it: you may have had the page forgotten since.
  const all = full || Boolean(known.lost?.length);
  const forgotten = await (await import('../history/engine.mjs')).whatWasForgotten(base);
  const { days, bad, vanished: gone } = await lookAtDays(base, { known: known.days, since: known.at, all, inCloud, each: (day, was) => all && addCopies(copies, day, was, forgotten) });
  const coming = bad.filter((d) => inCloud && now - d.mtimeMs < ARRIVING_MS);
  const items = bad.filter((d) => !coming.includes(d)).map((d) => makeItem('unreadable', d.rel, { href: null, stamp: d.stamp, detail: d.detail }));
  let lost = [];
  if (all) {
    const backups = await backupsHere(base);
    const others = String(known.backups || []) !== String(backups.map((b) => b.file));
    const were = new Set((known.lost || []).map((l) => l.obj));
    const done = await mendCopies(base, { copies: full ? copies.values() : [...copies.values()].filter((c) => were.has(c.obj)), inCloud, backups: full || others ? backups : [], stop: forgotten.changed });
    lost = done.lost;
    known.backups = done.again ? [] : backups.map((b) => b.file); // what was found there but not written is looked for again
  }
  const said = lost.filter((l) => !named(l)); // a page that is gone, or damaged itself, says so
  if (said.length) {
    const names = [];
    for (const l of said.slice(0, MOST_SAID)) {
      const name = await nameFor(base, { file: l.path }, inCloud).catch(() => null);
      names.push(`${(typeof name === 'string' ? name : name?.name) || path.posix.basename(l.path).replace(/\.[^.]+$/, '')}, ${dayName(todayIso(new Date(l.at)))}`);
    }
    items.push(makeItem('past', 'history/objects', {
      name: 'Earlier versions', href: null, stamp: sha(said.map((l) => l.obj).sort().join()).slice(0, 16),
      problem: said.length === 1 ? 'One of them cannot be read.' : `${said.length.toLocaleString('en')} of them cannot be read.`,
      lost: `${names.join('; ')}${said.length > names.length ? `; and ${(said.length - names.length).toLocaleString('en')} more` : ''}.`,
    }));
  }
  const vanished = gone || (known.vanished?.some((name) => name in days) ? null : known.vanished) || null;
  if (vanished) items.push(makeItem('past', 'history/days', { name: 'Earlier versions', href: null, stamp: vanished.at(-1), problem: 'They are gone.', lost: `They went back to ${dayName(vanished[0].slice(0, 10))}.` }));
  return { items, arriving: coming.length > 0, past: { at: now, days, lost, backups: known.backups, ...(vanished ? { vanished } : {}) } };
}

// A first preference may be written before the delayed scan. Remember which
// copies were already newer (or the only readable settings) before that write.
export async function pendingSettings(dir) {
  const names = (await fs.readdir(dir)).filter(n => UNFINISHED_RE.exec(n)?.[1] === 'state.json');
  if (!names.length) return [];
  const file = path.join(dir, 'state.json'), stat = await statOrNull(file);
  if (!stat?.isFile() || stat.size > MOST_BYTES || isOnlineOnly(stat, isSyncedFolder(dir))) return names;
  const bytes = await fs.readFile(file);
  if (!readableSettings(bytes) || !sameSave(file, saveStamp(stat))) return names;
  const pending = [];
  for (const name of names) {
    if ((await statOrNull(path.join(dir, name)))?.mtimeMs >= stat.mtimeMs) pending.push(name);
  }
  return pending;
}

function readableSettings(bytes) {
  try { UTF8.decode(bytes); return isRecord(JSON.parse(bytes.toString('utf8'))); } catch { return false; }
}

const savedAt = ({ mtime }) => dayName(todayIso(mtime)) + ' at ' + mtime.toTimeString().slice(0, 5);

// A date can settle which settings to keep. For anything that may hold someone's
// writing, require the entire run of bytes, in order, in the readable original.
async function unfinishedSave(base, rel, target, it, inCloud, onlyUnfinished, pending) {
  if (!it || !['spare', 'alone', 'differs'].includes(it.kind) || !saveIdle(base, it.pid)) return null;
  const stamp = saveStamp(it.stat), targetStamp = saveStamp(it.targetStat);
  const lastLook = () => checkSave(base, it.file, it.target, stamp, targetStamp);
  const spare = async () => { await moveToTrash(base, it.file, { lastLook }); return null; };
  if (it.kind === 'spare') return spare();

  const item = makeItem(it.kind, rel, { target, stamp, targetStamp });
  const saved = it.targetStat, page = !onlyUnfinished && TEXT.has(path.extname(target).toLowerCase());
  const settings = target === 'state.json';
  const machine = settings || CACHES.includes(target) || /^books\/[^/]+\/ocr-state\.json$/.test(target);
  const local = stat => stat && stat.size <= MOST_BYTES && !isOnlineOnly(stat, inCloud);
  const read = async (file, stat) => {
    if (!local(stat) || !isRead(target)) return null;
    const bytes = await fs.readFile(file);
    if (settings) return readableSettings(bytes) ? bytes : null;
    try { UTF8.decode(bytes); } catch { return null; }
    return faultOf(target, bytes) ? null : bytes;
  };
  const real = await read(it.target, saved);
  if (machine && !pending && real && saved.mtimeMs > it.stat.mtimeMs && local(it.stat)) return spare();
  const copy = await read(it.file, it.stat);
  if (page && real && copy && real.includes(copy)) return spare();

  const when = savedAt(it.stat);
  if (!saved) {
    item.problem = `Only the copy from ${when} remains.`;
    if (settings && !copy) item.fix = { kind: 'keep', label: 'Set it aside' };
  } else {
    item.problem = `The copy from ${when} differs from the one in use.`;
    if (page) item.fix = { kind: 'open', label: 'See both', href: '#versions/' + item.id };
    if (settings && copy && local(saved)) {
      item.problem = real ? `The copy from ${when} differs from your settings saved on ${savedAt(saved)}.`
        : `Your settings cannot be read, but the copy from ${when} can.`;
      item.fix = { kind: 'use', label: 'Use this copy' };
    }
  }
  if (settings && !copy && local(it.stat)) item.problem = `The copy from ${when} cannot be read.`;
  if (item.fix.kind === 'keep') item.leave = 'Leave it';
  else item.aside = 'Set it aside';
  return item;
}

/**
 * Read the archive. `full` reads every file and asks the databases; otherwise only what changed since the last time,
 * and what was wrong then. `last` is what that time saw, when it could not be written.
 */
export async function scanArchive(archiveDir, { full = false, databases = [], retryMs = RETRY_MS, now = Date.now(), synced, own = {}, last = null, pending = [] } = {}) {
  const base = path.resolve(archiveDir);
  const inCloud = synced ?? (isSyncedFolder(base) || Boolean(await statOrNull(path.join(base, '.stfolder'))));
  const before = last || await readState(base);
  const undecided = new Set([...pending, ...before.items.filter(i => i.target === 'state.json' && (i.fix.kind === 'use' || i.fix.kind === 'bring')).map(i => i.file)]);
  const all = new Map(); // every file seen, with its size where it was asked for
  const unread = [];
  const files = {};
  const pictures = new Map(); // of the chapters read this time
  const found = [];
  const doubtful = [];
  // A chapter is known by its id, so that one in another's place is seen.
  const seen = (rel, stat, fault, buf) => {
    files[rel] = [stat.size, stat.mtimeMs, fault ? 1 : 0];
    if (!isChapter(rel)) return;
    const chapter = !fault && buf ? readChapter(buf) : null;
    files[rel].push(chapter?.id ?? null);
    if (chapter) pictures.set(rel, chapter.pictures);
  };
  const restoring = Boolean(await statOrNull(path.join(base, ...RESTORE_MARKER)));

  async function walk(dir, prefix, onlyUnfinished = false) {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (err) {
      if (err?.code !== 'ENOENT') unread.push(prefix); // nothing is known of what is in there
      return;
    }
    const names = entries.map((e) => e.name);
    // Something beside it says a new copy is on its way.
    const arriving = (name) => names.some((n) => n !== name && n.includes(name) && /^(?:\.syncthing\.|~syncthing~)|\.(?:part|partial|crdownload|download)$/i.test(n));
    for (const entry of entries) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && !(!prefix && SKIP_TOP.has(entry.name)) && rel !== 'history/objects') await walk(abs, rel, onlyUnfinished);
        continue;
      }
      if (onlyUnfinished && !UNFINISHED_RE.test(entry.name)) continue;
      if (!entry.isFile()) {
        unread.push(rel); // a link to somewhere else
        continue;
      }
      all.set(rel, null);
      const away = parsePlaceholderFilename(entry.name)?.originalName;
      if (away) all.set(prefix ? `${prefix}/${away}` : away, null);
      try {
        const unfinished = UNFINISHED_RE.exec(entry.name);
        if (unfinished) {
          if (restoring || arriving(unfinished[1])) continue;
          const target = prefix ? `${prefix}/${unfinished[1]}` : unfinished[1];
          const it = await weighUnfinished(abs, { synced: inCloud, now, ageMs: !inCloud && target === 'state.json' ? 0 : undefined });
          const item = await unfinishedSave(base, rel, target, it, inCloud, onlyUnfinished, undecided.has(rel) || (target === 'state.json' && undecided.has('*')));
          if (item) found.push(item);
          continue;
        }
        if (isSyncTempFile(entry.name) || parsePlaceholderFilename(entry.name) || !isRead(rel)) continue;
        const stat = await fs.lstat(abs);
        all.set(rel, stat);
        if (isOnlineOnly(stat, inCloud) || arriving(entry.name)) continue;
        const was = before.files[rel];
        const stamp = [stat.size, stat.mtimeMs];
        if (!full && was && was[0] === stamp[0] && was[1] === stamp[1] && !was[2] && (was.length > 3 || !isChapter(rel))) {
          files[rel] = was;
          continue;
        }
        const { fault, buf } = await lookAt(abs, rel, stat);
        if (fault) doubtful.push({ abs, rel });
        else seen(rel, stat, null, buf);
      } catch (err) {
        // Busy, or gone while being read: the next reading sees it. What the system will not open is asked once more.
        if (isRead(rel) && !PASSING.has(err?.code)) doubtful.push({ abs, rel });
      }
    }
  }
  await walk(base, '');
  // The steps back of a draft and the days of the history are read elsewhere; only their unfinished saves are not.
  await walk(path.join(base, '.alexandria', 'undo'), '.alexandria/undo', true);
  await walk(path.join(base, 'history'), 'history', true);

  // Somebody may have been saving it: what failed is read once more.
  if (doubtful.length && retryMs > 0) await new Promise((done) => setTimeout(done, retryMs));
  for (const { abs, rel } of doubtful) {
    try {
      const stat = await fs.lstat(abs);
      const { fault, buf } = await lookAt(abs, rel, stat).catch((err) => {
        if (PASSING.has(err?.code)) throw err;
        return { fault: ['unreadable', err.message], buf: null }; // refused by the system
      });
      if (fault && inCloud && now - stat.mtimeMs < ARRIVING_MS) continue; // still on its way; read again next time
      seen(rel, stat, fault, buf);
      if (fault) found.push(makeItem(fault[0], rel, { stamp: [stat.size, stat.mtimeMs], ...(fault[1] ? { detail: fault[1] } : {}) }));
    } catch { /* gone, or busy */ }
  }

  if (restoring) found.push(makeItem('restore', RESTORE_MARKER.join('/'), { name: 'Your archive', href: '#settings/backup' }));

  const left = before.left || {};
  let gone = before.gone || {};
  let books = before.books || {};
  let arriving = false;
  let spoiled = before.spoiled || {};
  let written = joinWritten(before.written, own);
  const leftMarks = { ...before.leftMarks };
  let was = new Map();
  let history = before.past;
  if (!restoring && !(await restoresUnderway(base))) {
    const settled = (rel) => [rel, rel.replace(/\/meta\.json$/, '')].some((r) => itemId('gone', r) in left);
    const past = await readPast(base, { known: gone, settled, since: before.checkedAt, inCloud });
    gone = await findGone(base, { files: all, unread, past, known: gone, settled, wasRead: (rel) => rel in before.files, own: written, inCloud, now });
    spoiled = await findSpoiled(base, { files: all, past, known: spoiled, own: written, leftSo: leftMarks, inCloud });
    // What a day of the history holds as it was written says no more than the day does.
    written = Object.fromEntries(Object.entries(written).filter(([rel, [, , when]]) => all.has(rel) && !(when < Date.parse(past.versions.get(rel)?.at(-1).at))));
    // A program that saves by moving files about may be in the middle of it.
    if (Object.keys(gone).length && retryMs > 0 && !doubtful.length) await new Promise((done) => setTimeout(done, retryMs));
    for (const rel of Object.keys(gone)) if (await statOrNull(path.join(base, rel))) delete gone[rel];
    const lost = await goneItems(base, gone, { inCloud, now });
    found.push(...lost.items);
    was = lost.was;
    for (const [rel, s] of Object.entries(spoiled)) {
      const stat = await statOrNull(path.join(base, ...rel.split('/')));
      if (!stat || String([stat.size, stat.mtimeMs]) !== String(s.stamp)) { delete spoiled[rel]; continue; } // being written just now
      if (inCloud && now - stat.mtimeMs < ARRIVING_MS) { delete spoiled[rel]; arriving = true; continue; }
      const listed = found.find((i) => i.file === rel);
      const more = { known: rel, was: s.sha, stamp: s.stamp, leave: 'Leave it', ...(s.ids ? { ids: s.ids, more: s.more, problem: marksOf(s).length === 1 ? 'A mark in it is gone.' : `${marksOf(s).length.toLocaleString('en')} marks in it are gone.` } : {}) };
      if (!listed) found.push(makeItem(s.code, rel, more));
      else if (s.code === 'cut' && listed.code === 'unreadable') found[found.indexOf(listed)] = makeItem('cut', rel, more); // cut off inside a letter
      else if (s.ids) Object.assign(listed, { known: rel, was: s.sha, ids: s.ids, more: s.more }); // a torn line, and marks after it
    }
    const whole = await lookAtBooks(base, { files: all, states: files, pictures, unread, before: books, full, inCloud, retryMs, now });
    books = whole.books;
    const parts = new Set(whole.items.flatMap((b) => b.parts.map((p) => p.rel)));
    for (let i = found.length - 1; i >= 0; i--) if (parts.has(found[i].file)) found.splice(i, 1); // said once, with its book
    for (const book of whole.items) {
      if (inCloud && now - book.seen < ARRIVING_MS) { arriving = true; continue; }
      const file = book.parts.length === 1 ? book.parts[0].rel : book.dir;
      const stamp = book.parts.map((p) => [p.rel, p.why, ...(p.stamp || [])].join()).sort().join('|');
      found.push(makeItem('book', book.dir, {
        file, dir: book.dir, hash: book.hash, href: book.opens ? `#reader/${book.dir.split('/')[1]}` : null, parts: book.parts, meta: book.meta, source: book.key, problem: book.problem, stays: book.stays, ...(book.detail ? { detail: book.detail } : {}),
        stamp: crypto.createHash('sha256').update(stamp).digest('hex').slice(0, 16),
      }));
    }
  }

  if (!restoring) {
    const shas = new Set([...Object.values(gone), ...Object.values(spoiled)].map((g) => g.sha));
    const looked = await lookAtPast(base, before, { full, inCloud, now, named: (copy) => shas.has(copy.sha) || found.some((i) => i.file === copy.path) });
    history = looked.past;
    arriving ||= looked.arriving;
    found.push(...looked.items);
  }
  const earlier = await offerEarlier(base, found, inCloud);
  for (const item of found) if (item.forgotten) { delete gone[item.known]; delete spoiled[item.known]; }
  const settledNow = {};
  const usable = found.some(i => i.fix.kind === 'use');
  const open = found.filter((item) => {
    if (usable && item.file === 'state.json' && item.fix.kind !== 'restore') return false;
    if (item.forgotten || (!item.leave && item.fix.kind !== 'open') || !(item.id in left) || JSON.stringify(left[item.id]) !== JSON.stringify(item.stamp || 0)) return !item.forgotten;
    settledNow[item.id] = left[item.id];
    return false;
  });
  const asking = open.filter((i) => i.code === 'book' || i.whole);
  const missed = open.filter((i) => i.fix.kind === 'open' && !i.whole && earlier.asked.has(i.file));
  const backups = asking.length || missed.length ? await backupsHere(base) : [];
  const until = Date.now() + TRYING_MS;
  const untried = [await offerBooks(base, asking, before, { full, until, backups }), missed.length > 0 && await offerFromBackups(missed, before, { ...earlier, full, until, backups })].some(Boolean);
  for (const item of open) {
    if (item.fix.kind !== 'open' || item.code === 'restore' || item.code === 'alone' || item.code === 'differs') continue;
    // A page that still has its words is read as it is; what an earlier day has of it is not offered here.
    if (!asking.includes(item) && !missed.includes(item)) item.leave ||= 'Leave it';
    else sayPlainly(item, gone[item.known] || spoiled[item.known], item.whole && all.get(`notes/${json(was.get(item.known))?.id || item.dir.slice(6)}.jsonl`)?.size > 0);
  }
  await Promise.all(open.filter((i) => i.code !== 'restore').map(async (item) => {
    const named = await nameFor(base, item, inCloud, was).catch(() => null);
    delete item.known;
    delete item.was;
    delete item.last;
    if (named) Object.assign(item, typeof named === 'string' ? { name: named } : named);
  }));

  const previous = new Map(before.items.map(i => [i.id, i]));
  const items = open.map(i => {
    const old = previous.get(i.id);
    return { ...i, since: old?.since || new Date(now).toISOString(), ...(old?.notified ? { notified: true } : {}) };
  }).sort(byRisk);

  const caches = full ? await checkCaches(base, databases, inCloud) : { databases: [], files: [] };
  const state = { version: 1, fullAt: full ? now : before.fullAt, checkedAt: now, files, items, gone, spoiled, written, leftMarks, books, backups: backups.map((b) => b.file), past: history, left: settledNow };
  const again = untried ? RETRY_MS : arriving || (inCloud && Object.values(gone).some((g) => now - g.seen < ARRIVING_MS)) ? ARRIVING_MS : 0;
  const signs = (list) => list.map((i) => `${i.id} ${i.stamp} ${i.targetStamp} ${i.fix.kind}`).join();
  // On a full disk the list is still a list: it is kept in memory until there is room.
  const saved = await writeState(base, state).then(() => true, () => false);
  return { items, fullAt: state.fullAt, checkedAt: now, changed: signs(items) !== signs(before.items), caches, ...(again ? { again } : {}), ...(saved ? {} : { state }) };
}

// The history is what brings a page back, so it is looked after itself. A copy it keeps is named by its own words: one
// that no longer matches its name is put right from the page as it stands, or from a backup, without a word. What
// nothing holds any more is said once, with the pages and days it is of.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { atomicWriteFile, copyToTrash, safeResolve } from '../fs-atomic.mjs';
import { findFilesInBackups, readFromBackup } from './backups.mjs';
import { isFull, isOnlineOnly, statOrNull } from './files.mjs';

const DAYS = 'history/days';
const OBJECTS = 'history/objects';
const OBJ_RE = /^[0-9a-f]{2}\/([0-9a-f]{64})\.[a-z0-9]{1,10}$/;

const at = (base, rel) => safeResolve(base, ...rel.split('/'));
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** One day of the history: which files there were, and which copy is of each. */
export const isDay = (value) => Boolean(value) && typeof value === 'object' && typeof value.id === 'string' && Array.isArray(value.files);

/**
 * The days that cannot be read, by path with their stamp; and in `days` the stamps of those that could, so that they
 * are not opened again. `vanished` names all the days there were when not one of them is left, which the app never does
 * itself. `each(day, before)` is called with every day read this time, and whether it was here before.
 */
export async function lookAtDays(base, { known = {}, all = false, inCloud, each = () => {} }) {
  const days = {};
  const bad = [];
  const were = Object.keys(known);
  const entries = await fs.readdir(at(base, DAYS), { withFileTypes: true }).catch((err) => (err?.code === 'ENOENT' ? [] : null));
  if (!entries) return { days: known, bad, vanished: null };
  const vanished = were.length && !entries.some((e) => were.some((name) => e.name.includes(name))) && !(await wasPutAway(base)) ? were.sort() : null;
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json') || entry.name.startsWith('.')) continue;
    const rel = `${DAYS}/${entry.name}`;
    const stat = await statOrNull(at(base, rel));
    if (!stat || isOnlineOnly(stat, inCloud)) continue;
    const stamp = [stat.size, stat.mtimeMs];
    if (!all && String(known[entry.name]) === String(stamp)) { days[entry.name] = stamp; continue; }
    const text = await fs.readFile(at(base, rel), 'utf8').catch(() => null);
    if (text === null) continue; // busy, or gone while being read
    let value = null;
    let detail = 'There is no record in it.';
    try { value = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (err) { detail = err.message; }
    if (!isDay(value)) { bad.push({ rel, stamp, mtimeMs: stat.mtimeMs, detail }); continue; }
    days[entry.name] = stamp;
    each(value, Boolean(known[entry.name]));
  }
  return { days, bad, vanished };
}

/** Going back to a backup puts the archive as it was, its history too, in the trash. */
async function wasPutAway(base) {
  for (const name of await fs.readdir(at(base, '.trash')).catch(() => [])) if (name.startsWith('pre-') && await statOrNull(at(base, `.trash/${name}/${DAYS}`)).catch(() => null)) return true;
  return false;
}

/** Adds the copies a day names to `copies`, by their place: whose each is, and when that was last so. */
export function addCopies(copies, day, before) {
  for (const f of day.files) {
    const hash = typeof f?.obj === 'string' && OBJ_RE.exec(f.obj)?.[1];
    if (!hash || f.sha256 !== hash || typeof f.path !== 'string') continue;
    let copy = copies.get(f.obj);
    if (!copy) copies.set(f.obj, (copy = { obj: f.obj, sha: hash, size: f.size, path: f.path, at: day.at, paths: [], before: false }));
    if (day.at > copy.at) Object.assign(copy, { path: f.path, at: day.at });
    if (!copy.paths.includes(f.path)) copy.paths.push(f.path);
    copy.before ||= before;
  }
}

/**
 * Reads these copies, and puts right those that are missing or not what they were. Answers with those that could not
 * be. `backups` is where else to look.
 */
export async function mendCopies(base, { copies, inCloud, backups }) {
  const bad = [];
  for (const copy of copies) {
    const file = at(base, `${OBJECTS}/${copy.obj}`);
    const stat = await statOrNull(file);
    if (stat && isOnlineOnly(stat, inCloud)) continue;
    const buf = stat && await fs.readFile(file).catch(() => undefined);
    if (buf === undefined && stat) continue; // held by another program
    if (!buf || sha(buf) !== copy.sha) bad.push({ ...copy, broken: Boolean(buf) });
  }
  const lost = [];
  for (const copy of bad) if (!(await put(base, copy, await fromPage(base, copy, inCloud)))) lost.push(copy);
  // On a synced folder another computer's day may be here before its copies are.
  const spoken = (list) => list.filter((c) => !inCloud || c.broken || c.before);
  if (!lost.length || !backups.length) return spoken(lost);

  // A backup packs the history too.
  const wanted = new Map(lost.map((c) => [`${OBJECTS}/${c.obj}`, c]));
  const { found } = await findFilesInBackups([...wanted.keys()], { backups, sound: (rel, buf) => sha(buf) === wanted.get(rel).sha });
  const still = [];
  for (const [rel, copy] of wanted) {
    if (!(await put(base, copy, found.has(rel) && await readFromBackup(found.get(rel).backup, rel)))) still.push(copy);
  }
  return spoken(still);
}

/** The page may still be as it was then. */
async function fromPage(base, copy, inCloud) {
  for (const rel of copy.paths) {
    const stat = await statOrNull(at(base, rel)).catch(() => null);
    if (!stat?.isFile() || stat.size !== copy.size || isOnlineOnly(stat, inCloud)) continue;
    const buf = await fs.readFile(at(base, rel)).catch(() => null);
    if (buf && sha(buf) === copy.sha) return buf;
  }
  return null;
}

/** Only ever the very bytes the copy is named by. What stood there may hold some words still, and goes to the trash. */
async function put(base, copy, buf) {
  if (!buf || sha(buf) !== copy.sha) return false;
  const file = at(base, `${OBJECTS}/${copy.obj}`);
  try {
    if (copy.broken) await copyToTrash(base, file);
    await atomicWriteFile(file, buf);
    return true;
  } catch (err) {
    if (!isFull(err) && !err?.statusCode) throw err;
    return false; // no room, or the folder cannot be written: it is tried again
  }
}

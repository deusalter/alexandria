// A file that is still there and can be read, and yet is not what it was: emptied, cut off, with marks missing, or with
// the words of another chapter. The days the history keeps say what stood in it. What you did in the app is known by its
// traces (a removed mark is in the trash, and what the app wrote last is remembered), and is not spoken of.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { slugify } from '../fs-atomic.mjs';
import { isOnlineOnly, statOrNull } from './files.mjs';
import { hasWords } from './mend.mjs';

const PAGE_RE = /\.(?:md|markdown|txt)$/i;
const MOST_BYTES = 32 * 1024 * 1024;
// Only the app writes these. Your notes may end anywhere, as your own editor leaves them.
const APPS_OWN = /^(?:manuscripts|memory\/yours)\//;
const MARKS = /^notes\/([^/]+)\.jsonl$/;

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const nothing = (buf) => buf.subarray(0, 16).every((b) => b === 0) && buf.every((b) => b === 0);
const parse = (line) => { try { return JSON.parse(line.replace(/^\uFEFF/, '')); } catch { return null; } };
export const marksIn = (buf) => buf.toString('utf8').split('\n').map(parse).filter((m) => m && typeof m.id === 'string');

/**
 * `past` is what the history knew since the archive was last read (see readPast in gone.mjs), `known` what was spoiled
 * before, `own` what the app itself wrote last: [size, time, when, ids of marks]. The newest day that has more than there
 * is now gives it back. By path: { code, sha, size, obj, at, stamp, ids? }.
 */
export async function findSpoiled(base, { files, past, known = {}, own = {}, inCloud }) {
  const { readHistoryObject } = await import('../history/engine.mjs');
  const spoiled = {};
  const at = (rel) => path.join(base, ...rel.split('/'));
  const statOf = async (rel) => files.get(rel) || statOrNull(at(rel)).catch(() => null);
  const read = (rel) => fs.readFile(at(rel)).catch(() => Buffer.alloc(0));
  let marksHere = null; // every mark the archive has, in whichever book
  const allMarks = async () => {
    if (marksHere) return marksHere;
    marksHere = new Set();
    for (const rel of files.keys()) if (MARKS.test(rel)) for (const m of marksIn(await read(rel))) marksHere.add(m.id);
    return marksHere;
  };

  for (const rel of new Set([...past.versions.keys(), ...Object.keys(known)])) {
    if (!files.has(rel) || rel.startsWith('books/')) continue;
    const stat = await statOf(rel);
    if (!stat?.isFile() || stat.size > MOST_BYTES || isOnlineOnly(stat, inCloud)) continue;
    const stamp = [stat.size, stat.mtimeMs];
    if (String(known[rel]?.stamp) === String(stamp)) { spoiled[rel] = known[rel]; continue; }
    const versions = [...(known[rel] ? [known[rel]] : []), ...(past.versions.get(rel) || [])];
    if (versions.length === 1 && stat.size === versions[0].size && Math.round(stat.mtimeMs) === versions[0].mtimeMs) continue;
    const page = PAGE_RE.test(rel);
    const work = MARKS.exec(rel)?.[1];
    const [size, time, when = 0, ids] = own[rel] || [];
    if (!work && String([size, time]) === String(stamp)) continue; // the app left it so
    const now = await fs.readFile(at(rel)).catch(() => null);
    if (!now || (!page && !work && !nothing(now))) continue; // a picture is only asked whether it holds anything
    const is = sha(now);
    for (const was of versions) {
      if (was.sha === is) continue;
      const since = Math.max(Date.parse(was.at) || 0, was.after || 0);
      const inTrash = async (name, after) => (await past.trash()).knows(name, after);
      const then = await readHistoryObject(base, was.obj, was.sha).catch(() => null);
      if (!then || (page ? !hasWords(then) : nothing(then))) continue;
      // A mark the app wrote last is not one you removed, whatever copy of it is in the trash.
      const removed = async (id) => !ids?.includes(id) && (await inTrash(rel, since) || inTrash(`notes/${slugify(work, 'work').slice(0, 40)}__${slugify(id, 'note').slice(0, 32)}.jsonl`, since));
      const found = await compare({ rel, work, page, was, now, is, then, removed });
      // Written over by you, with a copy kept. One that is older than what the app wrote last says nothing of what came after.
      if (!found || (!work && await inTrash(rel, Math.max(since, when + 1)))) continue;
      spoiled[rel] = { ...found, sha: was.sha, size: was.size, obj: was.obj, at: was.at, ...(was.words ? { words: was.words } : {}), stamp, ...(was.after ? { after: was.after } : {}) };
      break;
    }
  }
  return spoiled;

  async function compare({ rel, work, page, was, now, is, then, removed }) {
    if (work) {
      const here = new Set(marksIn(now).map((m) => m.id));
      const missing = (was.ids || marksIn(then).map((m) => m.id)).filter((id) => !here.has(id));
      const elsewhere = missing.length ? await allMarks() : null;
      const ids = [];
      for (const id of missing) if (!elsewhere.has(id) && !(await removed(id))) ids.push(id);
      return ids.length ? { code: 'marks', ids } : null;
    }
    if (page ? !hasWords(now) : nothing(now)) return { code: 'empty' };
    if (!page || !APPS_OWN.test(rel)) return null;
    if (now.length < then.length && then.at(-1) === 10 && now.at(-1) !== 10 && then.subarray(0, now.length).equals(now)) return { code: 'cut' };
    if (!rel.startsWith('manuscripts/')) return null;
    const day = past.on(was.at);
    const folder = path.posix.dirname(rel);
    const other = [...day].find(([r, f]) => r !== rel && path.posix.dirname(r) === folder && f.sha256 === is)?.[0];
    const order = `${folder}/manuscript.json`;
    // A new order of the chapters is written in the draft's own list. When that is as it was, only the files changed places.
    return other && files.has(other) && files.has(order) && sha(await read(other)) === was.sha && sha(await read(order)) === day.get(order)?.sha256 ? { code: 'swapped' } : null;
  }
}

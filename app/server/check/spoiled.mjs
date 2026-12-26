// A file that is still there and can be read, and yet is not what it was: emptied, cut off, with marks missing, or with
// the words of another chapter. The days the history keeps say what stood in it. What you did in the app is known by its
// traces (a removed mark is in the trash, and what the app wrote last is remembered), and is not spoken of.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { linePrint } from '../sync/merge.mjs';
import { isOnlineOnly, statOrNull } from './files.mjs';
import { hasWords } from './mend.mjs';

const PAGE_RE = /\.(?:md|markdown|txt)$/i;
const MOST_BYTES = 32 * 1024 * 1024;
// Only the app writes these. Your notes may end anywhere, as your own editor leaves them.
const APPS_OWN = /^(?:manuscripts|memory\/yours)\//;
export const MARKS = /^notes\/([^/]+)\.jsonl$/;

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const nothing = (buf) => buf.subarray(0, 16).every((b) => b === 0) && buf.every((b) => b === 0);
const parse = (line) => { try { return JSON.parse(line.replace(/^\uFEFF/, '')); } catch { return null; } };
export const marksIn = (buf) => buf.toString('utf8').split('\n').map(parse).filter((m) => m && typeof m.id === 'string');

/** All the marks an entry speaks of, whichever day each comes from. */
export const marksOf = ({ ids = [], more = [] }) => [...ids, ...more.flatMap((m) => m.ids)];

/**
 * What the app wrote last, put together with what was known of it before: of marks also when it last wrote each of those
 * that it has since written the file without. By path: [size, time, when, ids of marks, { id: when }].
 */
export function joinWritten(before = {}, own = {}) {
  const all = { ...before, ...own };
  for (const [rel, [size, time, when, ids, were]] of Object.entries(own)) {
    const [, , then, had, earlier] = before[rel] || [];
    if (!ids || !had) continue;
    const last = { ...earlier, ...Object.fromEntries(had.map((id) => [id, then])), ...were };
    for (const id of ids) delete last[id];
    all[rel] = [size, time, when, ids, last];
  }
  return all;
}

/**
 * `past` is what the history knew since the archive was last read (see readPast in gone.mjs), `known` what was spoiled
 * before, `own` what the app itself wrote last (see joinWritten), `leftSo` the marks you left as they are, by path. The
 * newest day that has more than there is now gives it back; of marks, each comes from the newest that has it. By path:
 * { code, sha, size, obj, at, stamp, ids?, more? }, where `more` are other days and the marks that come from them.
 */
export async function findSpoiled(base, { files, past, known = {}, own = {}, leftSo = {}, inCloud }) {
  const { readHistoryObject } = await import('../history/engine.mjs');
  const spoiled = {};
  const at = (rel) => path.join(base, ...rel.split('/'));
  const statOf = async (rel) => files.get(rel) || statOrNull(at(rel)).catch(() => null);
  const read = (rel) => fs.readFile(at(rel)).catch(() => Buffer.alloc(0));
  const wasIn = (was) => readHistoryObject(base, was.obj, was.sha).catch(() => null);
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
    const before = known[rel];
    if (before && String(before.stamp) === String(stamp)) { spoiled[rel] = before; continue; }
    // A day that holds the damage we knew of already says nothing new. Of marks it still says which there were.
    const kept = (past.versions.get(rel) || []).filter((v) => !before || MARKS.test(rel) || v.size !== before.stamp[0] || v.mtimeMs !== Math.round(before.stamp[1]));
    const versions = [...(before ? [before, ...(before.more || [])] : []), ...kept].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    if (versions.length === 1 && stat.size === versions[0].size && Math.round(stat.mtimeMs) === versions[0].mtimeMs) continue;
    const after = before?.after || 0;
    const since = (was) => Math.max(Date.parse(was.at) || 0, after);
    const entry = (was) => ({ sha: was.sha, size: was.size, obj: was.obj, at: was.at, ...(was.words ? { words: was.words } : {}) });
    if (MARKS.test(rel)) {
      const now = await fs.readFile(at(rel)).catch(() => null);
      const lost = now ? await lostMarks({ rel, versions, now, since, entry }) : [];
      if (lost.length) spoiled[rel] = { code: 'marks', ...lost[0], ...(lost.length > 1 ? { more: lost.slice(1) } : {}), stamp, ...(after ? { after } : {}) };
      continue;
    }
    const page = PAGE_RE.test(rel);
    const [size, time, when = 0] = own[rel] || [];
    if (String([size, time]) === String(stamp)) continue; // the app left it so
    const now = await fs.readFile(at(rel)).catch(() => null);
    if (!now || (!page && !nothing(now))) continue; // a picture is only asked whether it holds anything
    const is = sha(now);
    for (const was of versions) {
      if (was.sha === is) continue;
      const then = await wasIn(was);
      if (!then || (page ? !hasWords(then) : nothing(then))) continue;
      const code = await compare({ rel, page, was, now, is, then });
      // Written over by you, with a copy kept. One that is older than what the app wrote last says nothing of what came after.
      if (!code || (await past.trash()).knows(rel, Math.max(since(was), when + 1), { copies: true })) continue;
      // Emptied by an earlier version of the app, which took out one record after the other: what is remembered here does not say so.
      if (code === 'empty' && !page && await (await past.trash()).records(rel, marksIn(then).map((m) => m.id), since(was))) continue;
      spoiled[rel] = { code, ...entry(was), stamp, ...(after ? { after } : {}) };
      break;
    }
  }
  return spoiled;

  /** The marks that are missing and that you neither removed nor left so: { sha, size, obj, at, ids }, newest first. */
  async function lostMarks({ rel, versions, now, since, entry }) {
    const seen = new Set(marksIn(now).map((m) => m.id));
    const [, , when = 0, ids = [], were = {}] = own[rel] || [];
    leftSo[rel] = (leftSo[rel] || []).filter((id) => !seen.has(id));
    if (!leftSo[rel].length) delete leftSo[rel];
    // You removed a mark, here or on another computer, when it lies in the trash as it was, or was put there after the
    // app last wrote it with the rest. Where the app wrote it last of all, a copy of the whole file is not enough.
    let trash = null;
    const removed = async (mark, from) => {
      trash ||= await (await past.trash()).marks(rel);
      if (trash.removed.has(linePrint(mark))) return true;
      const last = ids.includes(mark.id);
      const least = Math.max(from, (last ? when : were[mark.id] || 0) + 1);
      return trash.copies.some(([put, has, alone]) => (alone || !last) && !(put < least) && has(mark.id));
    };
    const sha256 = sha(now);
    const lost = [];
    for (const was of versions) {
      const then = was.sha !== sha256 && await wasIn(was);
      if (!then) continue;
      const missing = [];
      for (const mark of marksIn(then)) {
        if (seen.has(mark.id) || (was.ids && !was.ids.includes(mark.id))) continue;
        seen.add(mark.id); // an older day has nothing newer to say of it
        if (!leftSo[rel]?.includes(mark.id) && !(await allMarks()).has(mark.id) && !(await removed(mark, since(was)))) missing.push(mark.id);
      }
      if (missing.length) lost.push({ ...entry(was), ids: missing });
    }
    return lost;
  }

  async function compare({ rel, page, was, now, is, then }) {
    if (page ? !hasWords(now) : nothing(now)) return 'empty';
    if (!page || !APPS_OWN.test(rel)) return null;
    if (now.length < then.length && then.at(-1) === 10 && now.at(-1) !== 10 && then.subarray(0, now.length).equals(now)) return 'cut';
    if (!rel.startsWith('manuscripts/')) return null;
    const day = past.on(was.at);
    const folder = path.posix.dirname(rel);
    const other = [...day].find(([r, f]) => r !== rel && path.posix.dirname(r) === folder && f.sha256 === is)?.[0];
    const order = `${folder}/manuscript.json`;
    // A new order of the chapters is written in the draft's own list. When that is as it was, only the files changed places.
    return other && files.has(other) && files.has(order) && sha(await read(other)) === was.sha && sha(await read(order)) === day.get(order)?.sha256 ? 'swapped' : null;
  }
}

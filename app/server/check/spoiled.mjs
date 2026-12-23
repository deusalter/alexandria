// A file that is still there and can be read, and yet is not what it was: emptied, cut off, with marks missing, or with
// the words of another chapter. The days the history keeps say what stood in it. What you did in the app is known by its
// traces (a removed mark is in the trash, a page the app itself left bare is remembered), and is not spoken of.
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
const nothing = (buf) => !buf.length || (buf.length <= 4096 && buf.every((b) => b === 0));
const parse = (line) => { try { return JSON.parse(line.replace(/^\uFEFF/, '')); } catch { return null; } };
export const marksIn = (buf) => buf.toString('utf8').split('\n').map(parse).filter((m) => m && typeof m.id === 'string');

/**
 * `past` is what the history last knew (see readPast in gone.mjs), `known` what was spoiled before and has not changed since,
 * `own` the bare pages the app left itself. By path: { code, sha, size, obj, at, stamp, ids? }.
 */
export async function findSpoiled(base, { files, past, known = {}, own = {}, inCloud }) {
  const { readHistoryObject } = await import('../history/engine.mjs');
  const spoiled = {};
  const at = (rel) => path.join(base, ...rel.split('/'));
  const statOf = async (rel) => files.get(rel) || statOrNull(at(rel)).catch(() => null);
  let marksHere = null; // every mark the archive has, in whichever book
  const allMarks = async () => {
    if (marksHere) return marksHere;
    marksHere = new Set();
    for (const rel of files.keys()) if (MARKS.test(rel)) for (const m of marksIn(await fs.readFile(at(rel)).catch(() => Buffer.alloc(0)))) marksHere.add(m.id);
    return marksHere;
  };
  const last = new Map([...past.before].map(([rel, was]) => [rel, known[rel] || was]));
  for (const [rel, was] of Object.entries(known)) if (!last.has(rel)) last.set(rel, was);

  for (const [rel, was] of last) {
    if (!files.has(rel) || rel.startsWith('books/')) continue;
    const stat = await statOf(rel);
    if (!stat?.isFile() || stat.size > MOST_BYTES || isOnlineOnly(stat, inCloud)) continue;
    const stamp = [stat.size, stat.mtimeMs];
    if (was.stamp && String(was.stamp) === String(stamp)) { spoiled[rel] = was; continue; }
    if (stat.size === was.size && Math.round(stat.mtimeMs) === was.mtimeMs) continue;
    if (String(own[rel]) === String(stamp)) continue;
    const page = PAGE_RE.test(rel);
    if (!page && !MARKS.test(rel) && stat.size) continue; // a picture is only asked whether it holds anything
    const now = await fs.readFile(at(rel)).catch(() => null);
    if (!now || sha(now) === was.sha) continue;
    const then = await readHistoryObject(base, was.obj, was.sha).catch(() => null);
    if (!then || (page ? !hasWords(then) : nothing(then))) continue;
    const { knows: inTrash } = await past.trash();
    const since = Date.parse(was.at) || 0;
    if (inTrash(rel, since)) continue; // written over by you, with a copy kept
    const found = (code, more = {}) => { spoiled[rel] = { code, sha: was.sha, size: was.size, obj: was.obj, at: was.at, ...(was.words ? { words: was.words } : {}), stamp, ...more }; };

    const work = MARKS.exec(rel)?.[1];
    if (work) {
      const here = new Set(marksIn(now).map((m) => m.id));
      const missing = marksIn(then).map((m) => m.id).filter((id) => !here.has(id) && !inTrash(`notes/${slugify(work, 'work').slice(0, 40)}__${slugify(id, 'note').slice(0, 32)}.jsonl`, since));
      const elsewhere = missing.length ? await allMarks() : null;
      const ids = missing.filter((id) => !elsewhere.has(id));
      if (ids.length) found('marks', { ids });
    } else if (page ? !hasWords(now) : nothing(now)) {
      found('empty');
    } else if (page && APPS_OWN.test(rel)) {
      const cut = now.length < then.length && then.at(-1) === 10 && now.at(-1) !== 10 && then.subarray(0, now.length).equals(now);
      if (cut) found('cut');
      else if (/^manuscripts\//.test(rel)) {
        const other = [...past.before].find(([r, w]) => r !== rel && path.posix.dirname(r) === path.posix.dirname(rel) && w.sha === sha(now))?.[0];
        const back = other && files.has(other) && sha(await fs.readFile(at(other)).catch(() => Buffer.alloc(0))) === was.sha;
        const order = `${path.posix.dirname(rel)}/manuscript.json`;
        // A new order of the chapters is written in the draft's own list. When that is as it was, only the files changed places.
        if (back && files.has(order) && sha(await fs.readFile(at(order)).catch(() => Buffer.alloc(0))) === past.before.get(order)?.sha) found('swapped');
      }
    }
  }
  return spoiled;
}

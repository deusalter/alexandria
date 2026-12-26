// What is not where it was. The days the history keeps say what the archive held. Whatever of that is no longer there,
// and was not moved, renamed or put in the trash, is gone, and stays listed until it is back or you leave it.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { canonicalPathKey as keyOf, numberInName } from '../sync/names.mjs';
import { removedFrom, removedMarkName } from '../sync/removed.mjs';
import { isOnlineOnly, statOrNull } from './files.mjs';
import { marksIn } from './spoiled.mjs';

const PAGE_RE = /\.(?:md|markdown|txt)$/i;
const MOST_BYTES = 1024 * 1024;

const at = (base, rel) => path.join(base, ...rel.split('/'));

/** The days kept since the last reading and the one it knew, newest first; only the newest when there was no reading. */
async function recentDays(base, since, inCloud) {
  const dir = path.join(base, 'history', 'days');
  const names = (await fs.readdir(dir).catch(() => [])).filter((n) => /^\d{4}-\d{2}-\d{2}.*\.json$/.test(n)).sort().reverse();
  const days = [];
  let enough = null; // the date in the name of a day that was already kept then
  for (const name of names) {
    if (enough && name.slice(0, 10) < enough) break;
    const file = path.join(dir, name);
    if (isOnlineOnly(await statOrNull(file), inCloud)) continue;
    try {
      const day = JSON.parse(await fs.readFile(file, 'utf8'));
      if (Array.isArray(day?.files) && typeof day.at === 'string') {
        days.push(day);
        if (!enough && (!(since > 0) || Date.parse(day.at) <= since)) enough = name.slice(0, 10);
      }
    } catch { /* a day that cannot be read says nothing */ }
  }
  return days.sort((a, b) => (a.at < b.at ? 1 : -1));
}

async function filesUnder(base, rel, out = []) {
  for (const e of await fs.readdir(at(base, rel), { withFileTypes: true }).catch(() => [])) {
    const one = `${rel}/${e.name}`;
    if (e.isDirectory()) await filesUnder(base, one, out);
    else if (e.isFile()) out.push(one);
  }
  return out;
}

// A name in the trash says when it was put there: 20261222T190510123Z-, 2026-12-22T19-05-10-123Z- (a folder of a restore
// without the thousandths), or the milliseconds.
const WHEN_RE = /(\d{4})-?(\d\d)-?(\d\d)T(\d\d)-?(\d\d)-?(\d\d)(?:-?(\d{3}))?Z?-(?:[0-9a-f]{6}-)?|(?<!\d)(\d{13})-[0-9a-f]{4,8}(?:-|(?=\/|$))/i;
function putThere(rel) {
  const book = /^trash\/books\/[^/]*-(\d{13})-[0-9a-f]{4}(?=\/|$)/.exec(rel); // its number may be thirteen long too
  if (book) return Number(book[1]);
  const m = WHEN_RE.exec(rel);
  if (!m) return NaN;
  return m[8] ? Number(m[8]) : Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${m[7] || 999}Z`);
}

// Of these the file itself stayed in its place, or a new one came there: it was not thrown away.
const COPY_RE = /^(?:\.trash\/[^/-]+-copy|trash\/replaced\/)/;

/** Whether the name says that this is that file, put there or copied before it was written over. */
const isCopyOf = (stampFor, t, rel) => t.startsWith('.trash/') && Boolean(t.startsWith('.trash/pre-') ? keyOf(t).endsWith('/' + keyOf(rel)) : stampFor(t.slice(7), rel));

/**
 * What the trash knows of the marks of one book: `removed` are the prints of those you removed, letter for letter, and
 * `copies` whatever lies there, a mark by itself or the whole file: [when, whether a mark is in it, whether it was removed].
 */
async function marksTrashed(base, trash, rel, inCloud) {
  const { trashStampFor } = await import('../history/engine.mjs');
  const { start } = removedMarkName(path.posix.basename(rel, '.jsonl'));
  const copies = [];
  for (const [t, when] of trash) {
    // The wording before a change says "copy" instead, and nothing of a removal. Version 0.2.0 gave a removed mark no ending.
    const alone = t.startsWith('.trash/') && t.endsWith('.jsonl') && t.slice(7).replace(/^[^Z]*Z-[0-9a-f]+-/i, '').startsWith(start);
    if (!alone && !isCopyOf(trashStampFor, t, rel)) continue;
    if (isOnlineOnly(await statOrNull(at(base, t)), inCloud)) { copies.push([when, () => true, alone]); continue; } // it is not fetched to be asked
    const ids = new Set(marksIn(await fs.readFile(at(base, t)).catch(() => Buffer.alloc(0))).map((m) => m.id));
    copies.push([when, (id) => ids.has(id), alone]);
  }
  return { copies, removed: await removedFrom(base, rel) };
}

/** What an agent keeps and what it proposed: whether each of these records lies in the trash by itself, put there after `after`. */
async function recordsTrashed(base, trash, rel, ids, after) {
  const agent = /^memory\/agents\/([^/]+)\/[^/]+\.jsonl$/.exec(rel)?.[1];
  if (!agent && rel !== 'proposals/notes.jsonl') return false;
  const left = new Set(ids);
  if (!left.size) return false;
  for (const [t, when] of trash) {
    if (when < after || !t.endsWith('.json') || !t.startsWith(agent ? 'trash/agent-memory/' : 'trash/proposals/')) continue;
    const it = await fs.readFile(at(base, t), 'utf8').then(JSON.parse).catch(() => null);
    const was = agent ? it?.entry : it?.proposal;
    if (was && (!agent || was.agent === agent)) left.delete(was.id);
  }
  return !left.size;
}

/**
 * Whether the trash says that this file was put there: under its own name, after `after`, when it was last seen in its
 * place. A copy is also made there before a file is written over, which counts only when `copies` are asked for, and an
 * earlier one of the same name may lie there.
 */
async function trashKnows(base, trash, inCloud) {
  const { trashStampFor } = await import('../history/engine.mjs');
  const notes = (await fs.readFile(at(base, 'trash/notes/manifest.jsonl'), 'utf8').catch(() => '')).split('\n')
    .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((e) => typeof e?.originalPath === 'string')
    .map((e) => ({ path: keyOf(e.originalPath), at: Math.max(Date.parse(e.trashedAt), ...(inCloud ? trash.filter(([t]) => t.startsWith(`trash/notes/${e.id}/`)).map(([, when]) => when) : [])) }));
  const kept = trash.filter(([t]) => t.startsWith('trash/') && !t.startsWith('trash/notes/')).map(([t, when]) => [t.split('/').slice(1), when]);
  return (rel, after, { copies = false } = {}) => {
    const parts = rel.split('/');
    if (rel.startsWith('memory/notes/')) {
      const own = keyOf(parts.slice(2).join('/'));
      if (notes.some((e) => (own === e.path || own.startsWith(e.path + '/')) && !(e.at < after))) return true;
    }
    for (const [t, when] of trash) {
      if (!(when < after) && (copies || !COPY_RE.test(t)) && isCopyOf(trashStampFor, t, rel)) return true;
    }
    // A file by itself, or one in a folder that was put there: then the folder is one of its own.
    return kept.some(([[area, ...names], when]) => {
      if (area !== parts[0] || when < after) return false;
      if (area === 'books') return names[0].startsWith(parts[1].slice(0, 160) + '-') && /^\d{10}/.test(names[0].slice(parts[1].slice(0, 160).length + 1));
      const last = names.pop().replace(WHEN_RE, '');
      const own = [last, last.replace(/-\d+(?=\.[^.]+$)/, '')].map(keyOf); // a second one of a name has a number
      return own.includes(keyOf(area === 'templates' ? parts.slice(1).join('__') : parts.at(-1)))
        && names.filter((n) => WHEN_RE.test(n)).every((n) => parts.some((p) => keyOf(p) === keyOf(n.replace(WHEN_RE, ''))));
    });
  };
}

/** Everything in the two trashes, each with when it was put there. From another computer it may have come only later. */
async function readTrash(base, inCloud) {
  return Promise.all([...await filesUnder(base, '.trash'), ...await filesUnder(base, 'trash')].map(async (t) => {
    const stat = inCloud ? await statOrNull(at(base, t)).catch(() => null) : null;
    return [t, Math.max(putThere(t), stat?.ctimeMs || 0, stat?.birthtimeMs || 0)];
  }));
}

const linesOf = (text) => [...new Set(text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '').split(/\r?\n/).map((l) => l.trim()).filter((l) => /[\p{L}\p{N}]/u.test(l) && !/^#{1,6}\s/.test(l)))];
const idOf = (text) => /^---\r?\n[\s\S]*?^id:\s*["']?([^\s"']+)/m.exec(text.slice(0, 4096))?.[1];
const half = (own, now) => { const shared = own.filter((l) => now.has(l)).length; return shared > 0 && shared * 2 >= own.length; };

/**
 * What the history last knew of each file (`last`), and what it knew of it since the archive was last read, newest first
 * (`versions`): a day kept since then may already hold the damage. `on(at)` is one of those days, by path. `trash()`
 * answers what the trash knows; it is read when first asked for.
 */
export async function readPast(base, { known = {}, settled = () => false, since = 0, inCloud }) {
  const asked = Object.entries(known).filter(([rel]) => !settled(rel));
  const days = await recentDays(base, Math.min(since, ...asked.map(([, g]) => Date.parse(g.at) || since)), inCloud);
  const last = new Map();
  const versions = new Map();
  const complete = new Set(); // those whose version of the last reading is there
  for (const day of days) {
    const then = !(since > 0) || Date.parse(day.at) <= since;
    for (const f of day.files) {
      // The file a book came from is known by name only, and an empty file had nothing in it to lose.
      if (typeof f?.path !== 'string' || typeof f.sha256 !== 'string' || !f.obj || !f.size) continue;
      const was = { sha: f.sha256, size: f.size, obj: f.obj, at: day.at, tag: day.machineTag, ...(f.words ? { words: f.words } : {}) };
      if (!last.has(f.path)) last.set(f.path, was);
      if (complete.has(f.path)) continue;
      const its = versions.get(f.path) || [];
      if (its.at(-1)?.sha !== was.sha) its.push({ ...was, mtimeMs: f.mtimeMs });
      versions.set(f.path, its);
      if (then) complete.add(f.path);
    }
  }
  const byPath = new Map();
  const on = (at) => {
    if (!byPath.has(at)) byPath.set(at, new Map((days.find((d) => d.at === at)?.files || []).map((f) => [f?.path, f])));
    return byPath.get(at);
  };
  let trash = null;
  return { days, since, last, versions, on, trash: () => (trash ||= (async () => {
    const files = await readTrash(base, inCloud);
    return { files: new Map(files), knows: await trashKnows(base, files, inCloud), marks: (rel) => marksTrashed(base, files, rel, inCloud), records: (rel, ids, after) => recordsTrashed(base, files, rel, ids, after) };
  })()) };
}

/**
 * `files` is every file seen in this reading, `unread` the folders that could not be looked into, `known` what was gone
 * before, `settled` which of that you left as it is, `wasRead` what the last reading opened, `own` what the app itself
 * wrote last (see joinWritten). Answers with what is gone now, by path: { sha, size, obj, at, seen, after }, the last for
 * when it was still in its place.
 */
export async function findGone(base, { files, unread, past, known = {}, settled = () => false, wasRead = () => false, own: written = {}, inCloud, now }) {
  const { days, since } = past;
  const last = new Map(past.last);
  for (const [rel, g] of Object.entries(known)) {
    const newer = last.get(rel);
    last.set(rel, { ...(newer || g), seen: g.seen, after: g.after });
  }

  const here = new Set([...files.keys()].map(keyOf));
  const missing = [];
  for (const [rel, was] of last) {
    if (here.has(keyOf(rel)) || unread.some((dir) => dir === '' || rel.startsWith(dir + '/'))) continue;
    if (!(await statOrNull(at(base, rel)))) missing.push([rel, was]);
  }
  if (!missing.length) return {};

  // On a synced folder another computer's day may be here before its files are.
  let own = null;
  if (inCloud) own = await (await import('../history/engine.mjs')).getMachineHistoryTag(base).catch(() => null);

  const { readHistoryObject } = await import('../history/engine.mjs');
  const { files: trashed, knows: inTrash } = await past.trash();
  const heldOn = new Map(days.map((d) => [d.at, new Set(d.files.map((f) => keyOf(String(f?.path))))]));
  const isNew = (rel, was) => !heldOn.get(was.at)?.has(keyOf(rel));

  const sizes = new Map();
  for (const rel of [...files.keys(), ...trashed.keys()]) {
    const stat = files.get(rel) || (await statOrNull(at(base, rel)).catch(() => null));
    if (stat) sizes.set(stat.size, [...(sizes.get(stat.size) || []), [rel, stat]]);
  }
  const shas = new Map();
  const shaOf = async (rel) => {
    if (!shas.has(rel)) shas.set(rel, await fs.readFile(at(base, rel)).then((b) => crypto.createHash('sha256').update(b).digest('hex'), () => null));
    return shas.get(rel);
  };
  // Its very bytes stand somewhere they did not stand on the day it was last seen, or were put in the trash since.
  const moved = async (was) => {
    for (const day of days) if (day.at > was.at && day.files.some((f) => f?.sha256 === was.sha && isNew(String(f.path), was))) return true;
    for (const [rel, stat] of sizes.get(was.size) || []) {
      if (!isNew(rel, was) || trashed.get(rel) < was.after || COPY_RE.test(rel)) continue;
      if (isOnlineOnly(stat, inCloud) || (await shaOf(rel)) === was.sha) return true;
    }
    return false;
  };
  const pages = new Map();
  const pageOf = async (rel) => {
    if (!pages.has(rel)) {
      const stat = files.get(rel) || (await statOrNull(at(base, rel)));
      pages.set(rel, stat && stat.size <= MOST_BYTES && !isOnlineOnly(stat, inCloud) ? await fs.readFile(at(base, rel), 'utf8').catch(() => '') : '');
    }
    return pages.get(rel);
  };
  const wordsOf = async (was) => (await readHistoryObject(base, was.obj, was.sha).catch(() => null))?.toString('utf8') || '';
  // Lines that are not a page's own: they stand in a template, on another page, or on several of the pages now missing.
  const commons = new Map();
  const commonLines = async (top, was) => {
    const key = `${top} ${was.at}`;
    if (commons.has(key)) return commons.get(key);
    const common = new Set();
    const lost = new Set();
    for (const f of files.keys()) {
      if (PAGE_RE.test(f) && (f.startsWith('templates/') || (f.startsWith(`${top}/`) && !isNew(f, was)))) for (const l of linesOf(await pageOf(f))) common.add(l);
    }
    for (const [rel, other] of missing) {
      if (PAGE_RE.test(rel) && other.size <= MOST_BYTES) for (const l of linesOf(await wordsOf(other))) (lost.has(l) ? common : lost).add(l);
    }
    commons.set(key, common);
    return common;
  };
  const renamed = async (rel, was) => {
    if (!PAGE_RE.test(rel)) return false;
    const [top, second] = rel.split('/');
    const beside = [...files.keys()].filter((f) => f.startsWith(`${top}/${second}/`) && PAGE_RE.test(f) && isNew(f, was));
    const numberOf = (f) => numberInName(path.posix.basename(f));
    if (top === 'manuscripts' && numberOf(rel) !== null && beside.some((f) => numberOf(f) === numberOf(rel))) return true;
    if (!beside.length) return false;
    const words = await wordsOf(was);
    if (!words) return false;
    // The same page has its own id, or every line this one had, or half of those that were its own and something new.
    // One with only some of the lines and nothing else is a new page from the same template, or part of one lost.
    const had = linesOf(words);
    const like = [];
    for (const f of beside) {
      const now = await pageOf(f);
      if (idOf(words) && idOf(words) === idOf(now)) return true;
      const lines = new Set(linesOf(now));
      if (had.length && had.every((l) => lines.has(l))) return true;
      if (had.some((l) => lines.has(l)) && [...lines].some((l) => !had.includes(l))) like.push(lines);
    }
    if (!like.length) return false;
    const common = await commonLines(top, was);
    const own = had.filter((l) => !common.has(l));
    return like.some((lines) => half(own, lines));
  };

  const writtenAt = new Map(); // under the name the disk knows it by, whatever its letters were when it was written
  for (const [rel, [, , when]] of Object.entries(written)) writtenAt.set(keyOf(rel), Math.max(when, writtenAt.get(keyOf(rel)) || 0));
  const gone = {};
  for (const [rel, was] of missing) {
    const { tag, ...rest } = was;
    was.after = rest.after = Math.max(Date.parse(was.at) || 0, was.after || 0, wasRead(rel) ? since : 0, writtenAt.get(keyOf(rel)) || 0);
    if (settled(rel)) { gone[rel] = rest; continue; }
    if (own && tag && tag !== own && !was.seen) continue;
    if (inTrash(rel, was.after) || (await moved(was)) || (await renamed(rel, was))) continue;
    gone[rel] = { ...rest, seen: was.seen || now };
  }
  return gone;
}

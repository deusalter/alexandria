// What you closed to agents, when two computers wrote it before they met: a sync program keeps the other computer's file
// beside this one, git writes both into one. Agents may read only what both computers let them read. So it is from the
// moment the other file is here, whoever asks; the sync then makes one file of the two.
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson, copyToTrash, moveToTrash, safeResolve } from '../fs-atomic.mjs';
import { numbersOfTwo, underNumbersNow } from '../manuscripts/chapter-numbers.mjs';
import { nameOfWaiting } from '../memory/entry-rules.mjs';
import { withArchiveLock } from '../memory/lock.mjs';
import { agentAccess, withoutHidden } from '../notes/privacy.mjs';
import { sameName, wholeRef } from '../notes/same-name.mjs';
import { detectGitConflictMarkers, unwrapConflictFilename } from './names.mjs';
import { knownComputerNames } from './pages.mjs';
import { writeArchiveSettingsMark } from './archive-meta.mjs';
import { inspectRulesSig, noteOwnRulesWrite } from './folder-arrival.mjs';
import { getIdenticalCopyQuietMs } from './identical-hold.mjs';
import { clearUnreadableFile, httpReadError, isUnreadableFileError, noteUnreadableFile } from './unreadable.mjs';

export const RULES_REL = 'privacy/exclusions.json';
const NAME = path.posix.basename(RULES_REL);

const isObject = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const isFiled = (ref) => ref.startsWith('note:') || ref.startsWith('note-folder:');
const keyOf = (ref) => (isFiled(ref) ? sameName(ref) : ref);
const openOf = (ref) => (isFiled(ref) && /^(win32|darwin)$/.test(process.platform) ? ref.toLowerCase() : ref);
const listOf = (list) => (Array.isArray(list) ? list : []).filter((x) => typeof x?.ref === 'string' && x.ref.trim()).map((x) => ({ ...x, ref: wholeRef(x.ref) }));
const filesOf = (x) => (Array.isArray(x.files) && x.files.length ? x.files : null);
const textOf = (x) => JSON.stringify(x);

/** One rule out of two about the same thing, the same whichever comes first. */
function oneOf(a, b, files) {
  if (textOf(a) === textOf(b)) return a;
  const [first, second] = [a, b].sort((x, y) => (textOf(x) < textOf(y) ? -1 : 1));
  const { files: _, fromRename: _f, closedAt: _c, ...rest } = { ...second, ...first };
  const added = [a.added, b.added].filter((d) => typeof d === 'string' && d).sort()[0];
  const closedAt = [a.closedAt, b.closedAt].filter((d) => typeof d === 'string' && d).sort().at(-1);
  const targets = [a.fromRename, b.fromRename].filter((v) => typeof v === 'string' && v).sort();
  const fromRename = targets[0] || (a.fromRename || b.fromRename ? true : null);
  return { ...rest, label: first.label || second.label || '', ...(added ? { added } : {}), ...(closedAt ? { closedAt } : {}), ...(files?.length ? { files } : {}), ...(fromRename ? { fromRename } : {}), ...(a.numbered || b.numbered ? { numbered: numbersOfTwo(a, b) } : {}) };
}

/** Whether two rules with one id are about one thing. An entry's id can pass to another file, so for these their files say it. */
function isOne(a, b) {
  const [mine, theirs] = [filesOf(a), filesOf(b)];
  return (mine && theirs ? mine.some((f) => theirs.includes(f)) : !mine && !theirs) && ['was', 'id'].every((key) => !a[key] || !b[key] || a[key] === b[key])
    && ['shared', 'numbered'].every((key) => textOf(a[key] || null) === textOf(b[key] || null));
}

/** A rule about an entry whose id another one has on the other computer: it waits for its file (`learnFiles`). */
function waiting(rule, items) {
  const own = nameOfWaiting(rule);
  const moved = { ...rule, was: rule.was || rule.ref };
  let ref = own;
  for (let n = 2; items.has(ref) && !isOne(items.get(ref), moved); n += 1) ref = `${own}-${n}`;
  return { ...moved, ref };
}

/**
 * The rules of two computers as one: private is what is private on either, open only what is open on both. When one
 * opened something and the other changed any rule meanwhile, nobody can say which came last, and it stays private.
 */
export function joinRules(one, other) {
  const docs = [one, other].map((doc) => ({ ...doc, items: listOf(doc?.items), allow: listOf(doc?.allow) }));
  const items = new Map();
  const add = (x) => {
    const was = items.get(keyOf(x.ref));
    items.set(keyOf(x.ref), was ? oneOf(was, x, [...new Set([...(filesOf(was) || []), ...(filesOf(x) || [])])].sort()) : x);
  };
  const moving = [];
  for (const x of docs.flatMap((doc) => doc.items).sort((a, b) => Boolean(filesOf(a)) - Boolean(filesOf(b)) || (textOf(a) < textOf(b) ? -1 : 1))) {
    const was = items.get(keyOf(x.ref));
    if (was && !isOne(was, x) && (filesOf(x) || x.id)) {
      moving.push(x);
      // The one that names no file is about an entry that has the id written in it, and says so from now on.
      if (!filesOf(was) && !was.id) items.set(keyOf(x.ref), { ...was, id: x.ref });
    } else add(x);
  }
  for (const x of moving) add(waiting(x, items));

  const allow = new Map();
  docs.forEach((doc, i) => {
    const there = docs[1 - i];
    const access = agentAccess(there);
    const opened = new Map(there.allow.map((x) => [openOf(x.ref), x]));
    for (const x of doc.allow) {
      const its = opened.get(openOf(x.ref));
      if (isFiled(x.ref)) {
        const isFolder = x.ref.startsWith('note-folder:');
        try {
          if (!access(x.ref.slice(x.ref.indexOf(':') + 1), { isFolder }).allowed) continue;
        } catch {
          continue; // not a path
        }
        allow.set(openOf(x.ref), its ? oneOf(x, its) : x);
      } else if (its) {
        if (isOne(x, its)) allow.set(x.ref, oneOf(x, its, filesOf(x)?.filter((f) => its.files.includes(f)).sort()));
      }
    }
  });

  const agents = docs.map((doc) => (Array.isArray(doc.allowedUnisolatedAgents) ? doc.allowedUnisolatedAgents : []));
  const byRef = (a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0);
  for (const [key, x] of allow) if (items.has(keyOf(x.ref))) allow.delete(key); // private and open at once is private
  const joined = withoutHidden({ items: [...items.values()], allow: [...allow.values()] });
  return {
    version: 1,
    updated: docs.map((doc) => doc.updated).filter((d) => typeof d === 'string').sort().at(-1) || null,
    items: joined.items.sort(byRef),
    allow: joined.allow.sort(byRef),
    allowedUnisolatedAgents: [...new Set(agents[0])].filter((id) => agents[1].includes(id)).sort(),
    ...(docs.some((doc) => doc.sharedNotesClosedOnce) ? { sharedNotesClosedOnce: true } : {}),
  };
}

/** Both sides of a file into which git wrote two, as one; null when it is no such file, or a side is not whole. */
function ofBothSides(text) {
  const { oursText, theirsText } = detectGitConflictMarkers(text) || {};
  try {
    const sides = [JSON.parse(oursText), JSON.parse(theirsText)];
    return sides.every(isObject) ? joinRules(...sides) : null;
  } catch {
    return null;
  }
}

const parsed = (text) => JSON.parse(text.replace(/^\uFEFF/, ''));

/** What is written: the `rules` of every computer as one, or null, and the `copies` that lie beside the file; `two` when it is two in one. */
async function readAll(archiveDir) {
  const file = safeResolve(archiveDir, ...RULES_REL.split('/'));
  const dir = path.dirname(file);
  let rules = null;
  let two = false;
  const text = await fs.readFile(file, 'utf8').catch((err) => {
    if (err.code === 'ENOENT') return null;
    if (isUnreadableFileError(err)) {
      noteUnreadableFile(archiveDir, RULES_REL, err);
      throw httpReadError(RULES_REL, err);
    }
    throw err;
  });
  if (text !== null) {
    clearUnreadableFile(archiveDir, RULES_REL);
    try {
      rules = parsed(text);
    } catch (err) {
      rules = ofBothSides(text.replace(/^\uFEFF/, ''));
      if (!rules) throw err;
      two = true;
    }
  }
  const copies = [];
  const names = await fs.readdir(dir).catch(() => []);
  const knownHosts = names.length > 1 ? await knownComputerNames(archiveDir).catch(() => null) : null;
  // The copy is one also when the file it was made from is away, and through chains of copies.
  const beside = [...names, NAME];
  for (const name of names) {
    if (name === NAME || !name.endsWith('.json') || unwrapConflictFilename(name, beside, { allowAmbiguous: true, knownHosts })?.originalName !== NAME) continue;
    try {
      const copyPath = path.join(dir, name);
      const copyText = await fs.readFile(copyPath, 'utf8');
      const other = parsed(copyText);
      clearUnreadableFile(archiveDir, `privacy/${name}`);
      if (!isObject(other)) continue;
      rules = joinRules(rules || {}, other);
      copies.push({ path: copyPath, identicalToPrimary: text !== null && copyText === text });
    } catch (err) {
      if (isUnreadableFileError(err)) noteUnreadableFile(archiveDir, `privacy/${name}`, err);
      // It has not come whole yet; the sync says so.
    }
  }
  return { file, rules, copies, two };
}

/**
 * The rules, joined with those of every other computer that lie beside them. Null when there are none. Those for chapters
 * have the numbers that the chapters have now; `asWritten` leaves them as they are.
 */
export async function readRules(archiveDir, { asWritten = false } = {}) {
  const { rules } = await readAll(archiveDir);
  return asWritten ? rules : underNumbersNow(archiveDir, rules);
}

/** Writes one file of all there are, and puts the others away. True when there was something to do. Call it in the lock. */
export async function settleRules(archiveDir) {
  const { file, rules, copies, two } = await readAll(archiveDir);
  const now = Date.now();
  const quietMs = getIdenticalCopyQuietMs();
  const retireable = [];
  for (const copy of copies) {
    if (copy.identicalToPrimary) {
      const st = await fs.stat(copy.path).catch(() => null);
      const touched = st ? Math.max(st.mtimeMs, st.ctimeMs || 0) : now;
      if (now - touched < quietMs) continue;
    }
    retireable.push(copy.path);
  }
  if (!retireable.length && !two) return false;
  const before = await inspectRulesSig(path.resolve(archiveDir)).catch(() => null);
  await copyToTrash(archiveDir, file).catch(() => {});
  await atomicWriteJson(file, rules);
  await writeArchiveSettingsMark(archiveDir, (rules?.items || []).length).catch(() => {});
  for (const copyPath of retireable) await moveToTrash(archiveDir, copyPath);
  if (before?.ready) {
    await noteOwnRulesWrite(archiveDir, before.sig).catch(() => {});
  }
  return true;
}

/** Does `work`, which changes the rules, with one file of them: else what you open would be closed again by the other one. */
export const withRules = (archiveDir, work) =>
  withArchiveLock(archiveDir, 'privacy', async () => {
    // A copy that cannot be put away now still counts at reading.
    await settleRules(archiveDir).catch(() => false);
    const before = await inspectRulesSig(path.resolve(archiveDir)).catch(() => null);
    const result = await work();
    if (before?.ready) {
      await noteOwnRulesWrite(archiveDir, before.sig).catch(() => {});
    }
    return result;
  });

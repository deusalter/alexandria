// What you closed to agents, when two computers wrote it before they met: a sync program keeps the other computer's file
// beside this one, git writes both into one. Agents may read only what both computers let them read. So it is from the
// moment the other file is here, whoever asks; the sync then makes one file of the two.
import fs from 'node:fs/promises';
import path from 'node:path';
import { readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { agentAccess, withoutHidden } from '../notes/privacy.mjs';
import { detectGitConflictMarkers, parseConflictFilename } from './names.mjs';

export const RULES_REL = 'privacy/exclusions.json';
const NAME = path.posix.basename(RULES_REL);

const isObject = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const isFiled = (ref) => ref.startsWith('note:') || ref.startsWith('note-folder:');
const keyOf = (ref) => (isFiled(ref) ? ref.toLowerCase() : ref);
const listOf = (list) => (Array.isArray(list) ? list : []).filter((x) => typeof x?.ref === 'string' && x.ref.trim()).map((x) => ({ ...x, ref: x.ref.trim() }));
const filesOf = (x) => (Array.isArray(x.files) && x.files.length ? x.files : null);

/** One rule out of two about the same thing, the same whichever comes first. */
function oneOf(a, b, files) {
  const [first, second] = [a, b].sort((x, y) => (JSON.stringify(x) < JSON.stringify(y) ? -1 : 1));
  const { files: _, ...rest } = { ...second, ...first };
  const added = [a.added, b.added].filter((d) => typeof d === 'string' && d).sort()[0];
  return { ...rest, label: first.label || second.label || '', ...(added ? { added } : {}), ...(files?.length ? { files } : {}) };
}

/**
 * The rules of two computers as one: private is what is private on either, open only what is open on both. When one
 * opened something and the other changed any rule meanwhile, nobody can say which came last, and it stays private.
 */
export function joinRules(one, other) {
  const docs = [one, other].map((doc) => ({ ...doc, items: listOf(doc?.items), allow: listOf(doc?.allow) }));
  const items = new Map();
  for (const x of docs.flatMap((doc) => doc.items)) {
    const was = items.get(keyOf(x.ref));
    const files = was && [...new Set([...(filesOf(was) || []), ...(filesOf(x) || [])])].sort();
    items.set(keyOf(x.ref), was ? oneOf(was, x, files) : x);
  }

  const allow = new Map();
  docs.forEach((doc, i) => {
    const there = docs[1 - i];
    const access = agentAccess(there);
    const opened = new Map(there.allow.map((x) => [keyOf(x.ref), x]));
    for (const x of doc.allow) {
      const its = opened.get(keyOf(x.ref));
      if (isFiled(x.ref)) {
        const isFolder = x.ref.startsWith('note-folder:');
        try {
          if (!access(x.ref.slice(x.ref.indexOf(':') + 1), { isFolder }).allowed) continue;
        } catch {
          continue; // not a path
        }
        allow.set(keyOf(x.ref), its ? oneOf(x, its) : x);
      } else if (its) {
        // A permission that names files is for these alone.
        const [mine, theirs] = [filesOf(x), filesOf(its)];
        const files = mine && theirs ? mine.filter((f) => theirs.includes(f)).sort() : mine || theirs;
        if (!files || files.length) allow.set(x.ref, oneOf(x, its, files));
      }
    }
  });

  const agents = docs.map((doc) => (Array.isArray(doc.allowedUnisolatedAgents) ? doc.allowedUnisolatedAgents : []));
  const byRef = (a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0);
  for (const key of items.keys()) allow.delete(key); // private and open at once is private
  const joined = withoutHidden({ items: [...items.values()], allow: [...allow.values()] });
  return {
    version: 1,
    updated: docs.map((doc) => doc.updated).filter((d) => typeof d === 'string').sort().at(-1) || null,
    items: joined.items.sort(byRef),
    allow: joined.allow.sort(byRef),
    allowedUnisolatedAgents: agents[0].filter((id) => agents[1].includes(id)).sort(),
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

/** The rules as they are written, joined with those of every other computer that lie beside them. Null when there are none. */
export async function readRules(archiveDir) {
  const file = safeResolve(archiveDir, ...RULES_REL.split('/'));
  let rules;
  try {
    rules = await readJsonIfExists(file, null);
  } catch (err) {
    rules = ofBothSides(await fs.readFile(file, 'utf8').catch(() => ''));
    if (!rules) throw err;
  }
  const names = await fs.readdir(path.dirname(file)).catch(() => []);
  for (const name of names.length > 1 ? names : []) {
    if (name === NAME || !name.endsWith('.json') || parseConflictFilename(name, names, { allowAmbiguous: true })?.originalName !== NAME) continue;
    const text = await fs.readFile(path.join(path.dirname(file), name), 'utf8').catch(() => '');
    try {
      const other = JSON.parse(text.replace(/^\uFEFF/, ''));
      if (isObject(other)) rules = joinRules(rules || {}, other);
    } catch {
      // It has not come whole yet; the sync says so.
    }
  }
  return rules;
}

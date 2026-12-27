// Tells which entry a private one became when another program renamed its file. A file says nothing of its old name,
// but it still holds the same words: so the size and the hash of every file that a rule names are remembered. This is
// a cache in `.alexandria/`; without it a renamed entry is only as private as its day.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';

const cachePath = (archiveDir) => safeResolve(archiveDir, '.alexandria', 'entry-prints.json');
const namedBy = (rules) => [...new Set([...rules.items, ...rules.allow].flatMap((x) => x.files || []))];

async function printOf(dirAbs, name) {
  const bytes = await fs.readFile(path.join(dirAbs, name));
  return bytes && { size: bytes.length, hash: crypto.createHash('sha256').update(bytes).digest('hex') };
}

const same = (a, b) => a && b && a.size === b.size && a.hash === b.hash;

/** What was remembered the last time: `{ files: { name: print }, seen: [names of all entries], left: { old name: new } }`, or null. */
export async function readPrints(archiveDir) {
  const raw = await readJsonIfExists(cachePath(archiveDir), null).catch(err => {
    if (err instanceof SyntaxError) return null; // rebuild from the entries on this pass
    throw err; // a busy file may still hold a complete reading
  });
  return raw && typeof raw.files === 'object' && raw.files && Array.isArray(raw.seen) ? raw : null;
}

/**
 * The files of rules that have another name now, `Map(old -> new)`: the old one is gone, and exactly one file that
 * was not there the last time holds the same words.
 */
export async function findRenamed(dirAbs, rules, names, prints) {
  const out = new Map();
  const gone = prints ? namedBy(rules).filter((f) => !names.has(f) && prints.files[f]) : [];
  if (!gone.length) return out;
  const seen = new Set(prints.seen);
  const come = [];
  for (const name of names) {
    if (!seen.has(name)) come.push({ name, print: await printOf(dirAbs, name) });
  }
  for (const f of gone) {
    const fits = come.filter((c) => same(c.print, prints.files[f]));
    const rivals = gone.filter((g) => same(prints.files[g], prints.files[f]));
    if (fits.length === 1 && rivals.length === 1) out.set(f, fits[0].name);
  }
  return out;
}

/** The rules with the new names in place of the old ones. */
export function withRenamed(rules, renamed) {
  const list = (some) => some.map((x) => (x.files?.some((f) => renamed.has(f))
    ? { ...x, files: [...new Set(x.files.map((f) => renamed.get(f) || f))] }
    : x));
  return { ...rules, items: list(rules.items), allow: list(rules.allow) };
}

/** The names that marks left for others: `{ old: new }`, as long as the old one is not there and the mark is. */
export function namesLeft(rules, names, renamed, prints) {
  const marked = new Set(rules.items.flatMap((x) => x.files || []));
  const all = { ...prints?.left, ...Object.fromEntries(renamed) };
  return Object.fromEntries(Object.entries(all)
    .map(([old, now]) => [old, renamed.get(now) || now])
    .filter(([old, now]) => old !== now && !names.has(old) && marked.has(now))
    .sort(([a], [b]) => (a < b ? -1 : 1)));
}

/**
 * The rules when nobody can say which of two files is the one that was marked, or null when there is no doubt. The
 * mark then holds for both, and an opening is given up:
 * - a file is back that a mark had left, because another one held the same words;
 * - a file is new, and holds the words of a marked one: it is a copy of it. When that one is gone, and more than one
 *   holds its words, each may be it. What you opened stays open, and its copy is not opened with it;
 * - a file has other words than the last time, and its old ones are in another: the two may have swapped names.
 */
export async function withDoubted(dirAbs, rules, names, prints) {
  if (!prints) return null;
  const twins = new Map();
  for (const [old, now] of Object.entries(prints.left || {})) if (names.has(old)) twins.set(now, [old]);
  const seen = new Set(prints.seen);
  const come = [...names].filter((name) => !seen.has(name));
  if (come.length) {
    const marked = [];
    for (const f of namedBy({ items: rules.items, allow: [] })) {
      const print = names.has(f) ? !come.includes(f) && (await printOf(dirAbs, f)) : prints.files[f];
      if (print?.size) marked.push([f, print]);
    }
    for (const name of marked.length ? come : []) {
      const size = (await fs.stat(path.join(dirAbs, name))).size;
      if (!marked.some(([, print]) => print.size === size)) continue;
      const its = await printOf(dirAbs, name);
      for (const [f, print] of marked) if (same(its, print)) twins.set(f, [...(twins.get(f) || []), name]);
    }
  }
  const changed = [];
  for (const f of namedBy(rules)) {
    const was = prints.files[f];
    if (was?.size && names.has(f) && !same(await printOf(dirAbs, f), was)) changed.push([f, was]);
  }
  if (changed.length) {
    for (const name of names) {
      const size = (await fs.stat(path.join(dirAbs, name))).size;
      for (const [f, was] of changed) {
        // One that had these words the last time too is a copy, and the other was only written in.
        if (f === name || size !== was.size || same(prints.files[name], was) || !same(await printOf(dirAbs, name), was)) continue;
        twins.set(f, [...(twins.get(f) || []), name]);
      }
    }
  }
  if (!twins.size) return null;
  const swapped = new Set(changed.map(([f]) => f).filter((f) => twins.has(f)));
  return {
    ...rules,
    items: rules.items.map((x) => {
      const files = [...new Set((x.files || []).flatMap((f) => [f, ...(twins.get(f) || [])]))];
      return files.length > (x.files?.length || 0) ? { ...x, files } : x;
    }),
    allow: rules.allow.filter((x) => !x.files?.some((f) => swapped.has(f))),
  };
}

/** Remembers the files the rules name as they are now; one that is not there keeps what is known of it. */
export async function rememberPrints(archiveDir, dirAbs, rules, names, prints, renamed) {
  const files = {};
  for (const f of namedBy(rules).sort()) {
    const print = (names.has(f) && (await printOf(dirAbs, f))) || prints?.files[f];
    if (print) files[f] = print;
  }
  const next = { files, seen: [...names].sort(), left: namesLeft(rules, names, renamed, prints) };
  if (JSON.stringify(next) !== JSON.stringify(prints)) await atomicWriteJson(cachePath(archiveDir), next);
}

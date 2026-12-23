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
  const bytes = await fs.readFile(path.join(dirAbs, name)).catch(() => null);
  return bytes && { size: bytes.length, hash: crypto.createHash('sha256').update(bytes).digest('hex') };
}

/** What was remembered the last time: `{ files: { name: print }, seen: [names of all entries] }`, or null. */
export async function readPrints(archiveDir) {
  const raw = await readJsonIfExists(cachePath(archiveDir), null).catch(() => null);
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
  const same = (a, b) => a && b && a.size === b.size && a.hash === b.hash;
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

/** Remembers the files the rules name as they are now; one that is not there keeps what is known of it. */
export async function rememberPrints(archiveDir, dirAbs, rules, names, prints) {
  const files = {};
  for (const f of namedBy(rules).sort()) {
    const print = (names.has(f) && (await printOf(dirAbs, f))) || prints?.files[f];
    if (print) files[f] = print;
  }
  const next = { files, seen: [...names].sort() };
  if (JSON.stringify(next) !== JSON.stringify(prints)) await atomicWriteJson(cachePath(archiveDir), next);
}

// Which pages of yours are only a copy that a sync program made of another one. Those wait side by side under
// "two versions" and are left out of lists, Find and the graph; so nothing may be taken for one by a likely name alone.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { slugify, todayIso } from '../fs-atomic.mjs';
import { parseFrontMatter } from '../front-matter.mjs';
import { buildSiblingLookup, canonicalPathKey, isStructuredArchiveDir, numberInName, originalNameOf, parseConflictFilename } from './names.mjs';

const HEAD_BYTES = 16 * 1024;

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }); // made once: a folder of a vault has thousands of names
export function naturalSort(a, b) {
  return byName.compare(String(a), String(b));
}

/**
 * A linked note (`memory/notes/`) that is a sync copy of a note beside it, as `parseConflictFilename` gives it,
 * else null. Only names no person gives count, and a copy whose note is gone is the note.
 */
export function copyOfNote(name, siblingNames) {
  const copy = parseConflictFilename(name, siblingNames);
  return copy && copy.matchedSibling ? copy : null;
}

const normDevice = (s) => String(s || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/**
 * Computer names known to this archive: this machine's hostname, peer entries in `.alexandria/peers/*.json`,
 * and computer tags from `history/days/` snapshots.
 */
export async function knownComputerNames(archiveDir) {
  const out = new Set();
  const addHost = (raw) => {
    if (typeof raw !== 'string') return;
    const trimmed = raw.trim();
    if (!trimmed) return;
    const full = normDevice(trimmed);
    if (full.length >= 2) out.add(full);
    const short = normDevice(trimmed.replace(/\.(?:local|lan|home|localdomain)$/i, ''));
    if (short.length >= 2) out.add(short);
  };
  addHost(os.hostname());
  if (!archiveDir) return out;
  const base = path.resolve(archiveDir);
  const peersDir = path.join(base, '.alexandria', 'peers');
  const entries = await fs.readdir(peersDir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith('.json')) continue;
    try {
      const data = JSON.parse(await fs.readFile(path.join(peersDir, e.name), 'utf8'));
      if (!data || typeof data !== 'object') continue;
      addHost(data.machineId);
      addHost(data.hostname);
      addHost(data.hostName);
      addHost(data.device);
    } catch {}
  }
  const daysDir = path.join(base, 'history', 'days');
  const dayEntries = await fs.readdir(daysDir, { withFileTypes: true }).catch(() => []);
  for (const e of dayEntries) {
    if (!e.isFile()) continue;
    const m = /^\d{4}-\d{2}-\d{2}-([a-z0-9][a-z0-9_-]*)\.json$/i.exec(e.name);
    if (!m) continue;
    const tag = m[1].toLowerCase();
    if (tag === 'cp' || /^cp-\d+$/.test(tag)) continue;
    addHost(tag);
  }
  return out;
}
export const knownPeerMachines = knownComputerNames;

async function readHeadText(filePath) {
  let fh = null;
  try {
    fh = await fs.open(filePath, 'r');
    const buf = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await fh.read(buf, 0, HEAD_BYTES, 0);
    return buf.subarray(0, bytesRead).toString('utf8').replace(/^\uFEFF/, '');
  } catch {
    return null;
  } finally {
    await fh?.close().catch(() => {});
  }
}

function bodyLinesOf(raw) {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const { body } = parseFrontMatter(text);
  const rawLines = body.split('\n');
  const out = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i].trim();
    if (!line) continue;
    if (/^#{1,6}(?:\s|$)/.test(line)) continue;
    const next = i + 1 < rawLines.length ? rawLines[i + 1].trim() : '';
    if (next && /^(?:={2,}|-{2,})$/.test(next)) {
      i += 1;
      continue;
    }
    if (/^(?:={3,}|-{3,})$/.test(line)) continue;
    out.push(line);
  }
  return out;
}

/**
 * Whether two note files on disk are plainly versions of one another:
 * both completely empty, or nearly all (>= 85%) of the shorter file's body lines
 * (excluding front matter and headings) appear in the longer file.
 */
export async function areVersionsOfOneAnother(pathA, pathB) {
  const [rawA, rawB] = await Promise.all([readHeadText(pathA), readHeadText(pathB)]);
  if (rawA === null || rawB === null) return false;
  const trimA = rawA.replace(/^\uFEFF/, '').trim();
  const trimB = rawB.replace(/^\uFEFF/, '').trim();
  if (!trimA && !trimB) return true;
  if (!trimA || !trimB) return false;

  const linesA = bodyLinesOf(rawA);
  const linesB = bodyLinesOf(rawB);
  if (!linesA.length || !linesB.length) return false;

  const [shorter, longer] = linesA.length <= linesB.length ? [linesA, linesB] : [linesB, linesA];
  const counts = new Map();
  for (const line of longer) counts.set(line, (counts.get(line) || 0) + 1);
  let shared = 0;
  for (const line of shorter) {
    const n = counts.get(line) || 0;
    if (n > 0) {
      shared += 1;
      counts.set(line, n - 1);
    }
  }
  if (shorter.length === 1) {
    return shared === 1 && shorter[0].length >= 12 && longer.length <= 3;
  }
  return shared / shorter.length >= 0.85;
}

/**
 * Like `copyOfNote`, plus OneDrive computer-name copies in `memory/notes/` ONLY when:
 * - the file was not already seen as a note of its own (`seenNotes`), AND
 * - the computer name is known here (`knownComputerNames`) OR (for standard Mac/Windows-style suffixes)
 *   nearly all body lines of the shorter text appear in the longer one.
 */
export async function copyOfNoteOnDisk(archiveDir, dirAbs, name, siblingNames, { peers = null, seenNotes = null, relPrefix = '' } = {}) {
  const sure = copyOfNote(name, siblingNames);
  if (sure) return sure;
  const relNote = relPrefix ? `${relPrefix}/${name}` : name;
  const knownHosts = peers || (await knownComputerNames(archiveDir));
  const maybe = parseConflictFilename(name, siblingNames, { allowAmbiguous: true, knownHosts });
  if (!maybe || !maybe.matchedSibling || maybe.provider !== 'onedrive' || !maybe.device) return null;
  const baseRel = relPrefix ? `${relPrefix}/${maybe.matchedSibling}` : maybe.matchedSibling;
  if (seenNotes && seenNotes.has(canonicalPathKey(relNote)) && seenNotes.has(canonicalPathKey(baseRel))) return null;
  if (maybe.knownHost || knownHosts.has(normDevice(maybe.device))) return maybe;
  if (await areVersionsOfOneAnother(path.join(dirAbs, name), path.join(dirAbs, maybe.matchedSibling))) return maybe;
  return null;
}

async function listedChapterKeys(dirAbs) {
  try {
    const raw = await fs.readFile(path.join(dirAbs, 'manuscript.json'), 'utf8');
    const meta = JSON.parse(raw.replace(/^\uFEFF/, ''));
    const chapters = Array.isArray(meta?.chapters) ? meta.chapters : [];
    return new Set(chapters.map((c) => (typeof c?.file === 'string' ? canonicalPathKey(c.file) : '')).filter(Boolean));
  } catch {
    return new Set();
  }
}

/**
 * The names that the other versions of the note `from` get when it is called `to`: `[[name, its new name]]`, a version
 * after the one it was made from. `names` is what lies in the folder of `from`. One that would not be known by its new
 * name as a version of `to` is left out.
 */
export function versionsGoAlong(from, to, names) {
  const start = path.posix.parse(from.normalize('NFC')), end = path.posix.parse(to), out = new Map([[from, to]]);
  const alike = (a, b) => canonicalPathKey(a) === canonicalPathKey(b);
  const left = names.filter((name) => name !== from).map((name) => [name, copyOfNote(name, names)?.matchedSibling]).filter(([, of]) => of);
  for (let more = true; more;) {
    more = false;
    for (const [name, of] of left) {
      const its = path.posix.parse(name.normalize('NFC')), stem = its.name.slice(0, start.name.length);
      if (out.has(name) || !out.has(of) || !alike(stem, start.name) || !alike(its.ext, start.ext)) continue;
      const now = end.name + its.name.slice(stem.length) + end.ext;
      if (copyOfNote(now, [now, out.get(of)])?.matchedSibling !== out.get(of)) continue;
      out.set(name, now);
      more = true;
    }
  }
  out.delete(from);
  return [...out];
}

/**
 * The `id`, `date` and `title` at the head of an entry's file, each null where there is none, and the `day` the
 * file was last changed: an entry that says no date has that one, here and in the index.
 */
async function entryHead(filePath, strict) {
  let file = null;
  try {
    file = await fs.open(filePath, 'r');
    const { bytesRead, buffer } = await file.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0);
    const text = (raw) => raw.replace(/^\uFEFF/, '');
    let start = text(buffer.toString('utf8', 0, bytesRead));
    // The head may be longer than what was read.
    if (bytesRead === HEAD_BYTES && /^---\r?\n/.test(start) && !/\n---\r?\n/.test(start)) start = text(await fs.readFile(filePath, 'utf8'));
    const { fm } = parseFrontMatter(start);
    const said = (key) => (typeof fm[key] === 'string' && fm[key] ? fm[key] : null);
    return {
      id: said('id'),
      date: said('date'),
      title: typeof fm.title === 'string' ? fm.title : null,
      day: todayIso((await file.stat()).mtime),
    };
  } catch (err) {
    if (strict) throw err;
    return { id: null, date: null, title: null, day: null };
  } finally {
    await file?.close().catch(() => {});
  }
}

/**
 * The same for an entry (`memory/yours/`). "Rome 2", "Rome (1)" and "Rome - Copy" may well be entries of their
 * own: they are copies only when both files carry the same `id`, which a sync program copies and a new entry
 * never gets.
 */
export async function copyOfEntry(dirAbs, name, siblingNames) {
  const sure = copyOfNote(name, siblingNames);
  if (sure) return sure;
  const maybe = parseConflictFilename(name, siblingNames, { allowAmbiguous: true });
  if (!maybe || !maybe.matchedSibling) return null;
  const { id } = await entryHead(path.join(dirAbs, name));
  return id && id === (await entryHead(path.join(dirAbs, maybe.matchedSibling))).id ? maybe : null;
}

/** The entry a name like "Rome 2" or "Rome (1)" was perhaps copied from: the one beside it, or null. */
const lookedLike = (name, siblings) => parseConflictFilename(name, siblings, { allowAmbiguous: true })?.matchedSibling || null;

/**
 * Entries in the order in which they get their ids. Two without an `id` of the same day want the same one, and
 * the first has it: "Walk 2.md" sorts before "Walk.md", so whatever looks like a copy comes after its original.
 */
export function entriesInOrder(rels) {
  const dirs = new Map();
  for (const rel of rels) {
    const dir = path.posix.dirname(rel);
    if (!dirs.has(dir)) dirs.set(dir, []);
    dirs.get(dir).push(path.posix.basename(rel));
  }
  for (const [dir, names] of dirs) dirs.set(dir, buildSiblingLookup(names));
  const steps = new Map();
  for (const rel of rels) {
    const siblings = dirs.get(path.posix.dirname(rel));
    let n = 0;
    for (let at = lookedLike(path.posix.basename(rel), siblings); at; at = lookedLike(at, siblings)) n += 1;
    steps.set(rel, n);
  }
  return [...rels].sort((a, b) => steps.get(a) - steps.get(b) || naturalSort(a, b));
}

/**
 * The ids entries are known by: `Map(id -> entry)`, for `[{ rel, raw, long }]`. The first has the id it asks for
 * (`raw`), any other that asks for the same one its `long` id.
 */
export function giveIds(entries) {
  const byRel = new Map(entries.map((e) => [e.rel, e]));
  const given = new Map();
  for (const rel of entriesInOrder([...byRel.keys()])) {
    const e = byRel.get(rel);
    let id = e.raw;
    if (given.has(id)) id = e.long;
    for (let n = 2; given.has(id); n++) id = `${e.long}-${n}`;
    given.set(id, e);
  }
  return given;
}

/**
 * What the entries of a folder say about their ids: `carried`, every id a file has written in it;
 * `besides`, for an entry with an id of its own whose name looks like a copy, the id of the one beside it; and
 * `given`, by the id an entry has now, its file, when that has no id in it its long id, and whether it says no
 * date, the day it has, and the id that is written in it: `{ file, long, undated, date, says }`;
 * `names`, the names of all the files, and `dir`, where they are.
 */
export async function idsOfEntries(dirAbs, { strict = false } = {}) {
  const names = (await fs.readdir(dirAbs).catch(err => {
    if (strict && err.code !== 'ENOENT') throw err;
    return [];
  })).filter((n) => n.toLowerCase().endsWith('.md'));
  const siblings = buildSiblingLookup(names);
  const heads = new Map();
  for (let i = 0; i < names.length; i += 32) {
    await Promise.all(names.slice(i, i + 32).map(async (n) => heads.set(n, await entryHead(path.join(dirAbs, n), strict))));
  }
  const stem = (name) => name.replace(/\.md$/i, '');
  const written = (name) => heads.get(name)?.id || null;
  const own = (name) => written(name) || (stem(name).startsWith('h-') ? stem(name) : null);
  const carried = new Set();
  const besides = new Map();
  for (const name of names) {
    const id = own(name);
    if (!id) continue;
    carried.add(id);
    const first = lookedLike(name, siblings);
    if (!first) continue;
    const date = heads.get(first)?.date || /^\d{4}-\d{2}-\d{2}/.exec(first)?.[0];
    const of = own(first) || (date ? `h-${date}` : null);
    if (of && of !== id) besides.set(id, of);
  }
  const shown = [];
  for (const name of names) {
    const copy = copyOfNote(name, names) || (own(name) && own(lookedLike(name, siblings) || '') === own(name));
    if (copy) continue;
    const { date: said, title, day } = heads.get(name);
    const dated = /^(\d{4}-\d{2}-\d{2})(?:-(.+))?$/.exec(stem(name));
    const date = said || dated?.[1] || day || todayIso();
    shown.push({ date, undated: !said && !dated, rel: name, raw: own(name) || `h-${date}`, long: `h-${date}-${dated?.[2] || slugify(title ?? stem(name), 'entry')}` });
  }
  const given = new Map();
  // Two files can have one `id` written in them, when you copied one: then only the first is known by it.
  for (const [id, { rel, long, undated, date }] of giveIds(shown)) given.set(id, { file: rel, long: written(rel) === id ? null : long, undated, date, says: written(rel) });
  return { dir: dirAbs, carried, besides, given, names: new Set(names), wrote: new Map(names.map((name) => [name, written(name)])) };
}

/** The notes a sync program's copy was made from, by its path alone, nearest first; [] for any other note. */
export function originalsOfNote(rel) {
  const slash = rel.lastIndexOf('/') + 1;
  const out = [];
  for (let name = originalNameOf(rel.slice(slash)); name; name = originalNameOf(name)) out.push(rel.slice(0, slash) + name);
  return out;
}

// What the import from Obsidian calls a chapter it keeps beside yours, because both had changed.
const FROM_OBSIDIAN_RE = /^(.+) \((from Obsidian \d{4}-\d{2}-\d{2})(?:, \d+)?\)(?: \d+)?(\.md)$/i;
export const isKeptFromObsidian = (name) => FROM_OBSIDIAN_RE.test(name);

/** The file beside which a chapter was kept, by its name; and the name it has beside another file. */
export const besideWhichKept = (name) => name.replace(FROM_OBSIDIAN_RE, '$1$3');
export const keptBeside = (file, name) => file.replace(/\.md$/i, '') + name.slice(besideWhichKept(name).length - '.md'.length);

/**
 * The same for a file in a draft's folder. A chapter kept from Obsidian is the other version of yours that has its
 * number. The Studio never changes a chapter's number, only the rest of its file's name, and a move that changes
 * the numbers takes what was kept along. Titles say nothing: many chapters may share one. When no chapter has
 * its number, it is a chapter itself.
 *
 * Beside a chapter that the app named, `01-quay 2.md` is a copy. Beside a file that you put there, `Rome 2.md` is
 * another one of yours.
 */
export function copyOfChapter(name, siblingNames, { knownHosts = null } = {}) {
  const m = FROM_OBSIDIAN_RE.exec(name);
  if (!m) {
    const copy = parseConflictFilename(name, siblingNames, { allowAmbiguous: true, knownHosts });
    const yours = copy && !copy.unambiguous && !copy.knownHost && /\.md$/i.test(name) && !/^\d{1,3}(?:-\S*)?\.md$/i.test(copy.originalName);
    return yours ? null : copy;
  }
  const named = `${m[1]}${m[3]}`.normalize('NFC').toLowerCase();
  const n = numberInName(named);
  const its = siblingNames.filter((s) => n !== null && numberInName(s) === n && !isKeptFromObsidian(s)
    && !copyOfChapter(s, siblingNames, { knownHosts }));
  const mine = siblingNames.find((s) => s.normalize('NFC').toLowerCase() === named) || (its.length === 1 ? its[0] : null);
  if (!mine) return null;
  return {
    provider: 'obsidian',
    originalName: mine,
    matchedSibling: mine,
    device: 'Obsidian',
    timestamp: null,
    unambiguous: true,
    detail: `Kept ${m[2]}`,
  };
}

/** What a file in the folder `rel` of the archive is a copy of, by the rule of that folder; null when of nothing. */
export async function copyIn(rel, dirAbs, name, siblingNames, { archiveDir = null, peers = null, seenNotes = null, listedChapters = null } = {}) {
  if (rel === 'memory/yours' || rel === 'memory/her') return copyOfEntry(dirAbs, name, siblingNames);
  const root = archiveDir || (dirAbs && rel ? path.resolve(dirAbs, ...rel.split('/').map(() => '..')) : null);
  const knownHosts = peers || (root ? await knownComputerNames(root) : null);
  if (`${rel}/`.startsWith('memory/notes/')) {
    const noteSubdir = rel === 'memory/notes' ? '' : rel.slice('memory/notes/'.length);
    return copyOfNoteOnDisk(root, dirAbs, name, siblingNames, { peers: knownHosts, seenNotes, relPrefix: noteSubdir });
  }
  if (/^manuscripts\/[^/]+$/.test(rel)) {
    const listed = listedChapters || (dirAbs ? await listedChapterKeys(dirAbs) : new Set());
    if (listed.has(canonicalPathKey(name))) return null;
    return copyOfChapter(name, siblingNames, { knownHosts });
  }
  return parseConflictFilename(name, siblingNames, { allowAmbiguous: isStructuredArchiveDir(rel), anyStem: rel === 'compositions', knownHosts });
}

/**
 * Pages that were left out as copies of one that is gone now: they are to be shown from here on. `rels` are
 * the changed paths below `rootAbs`; gives the paths of those copies.
 */
export async function copiesLeftAlone(rootAbs, rels) {
  const gone = new Map(); // folder -> names that are no longer there
  const here = new Set();
  for (let i = 0; i < rels.length; i += 32) await Promise.all(rels.slice(i, i + 32).map(async (rel) => await fs.stat(path.join(rootAbs, ...rel.split('/'))).catch(() => null) && here.add(rel)));
  for (const rel of rels) {
    if (here.has(rel)) continue;
    const dir = path.posix.dirname(rel);
    if (!gone.has(dir)) gone.set(dir, []);
    gone.get(dir).push(path.posix.basename(rel));
  }
  const out = [];
  for (const [dir, names] of gone) {
    const there = await fs.readdir(path.join(rootAbs, ...dir.split('/'))).catch(() => []);
    const missing = new Set(names);
    const all = [...there, ...names];
    for (const name of there) {
      const copy = parseConflictFilename(name, all, { allowAmbiguous: true });
      if (copy && missing.has(copy.matchedSibling)) out.push(dir === '.' ? name : `${dir}/${name}`);
    }
  }
  return out;
}

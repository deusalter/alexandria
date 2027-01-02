// Keeps private notes private when another program gives them, or their folder, another name. A file says nothing of
// its old name, but it still holds the same words: so what every private note held is remembered, and what it and its
// folder were called before: open pages may still link to that name. This is a cache in `.alexandria/`; without it a
// rule only knows the name it was given.
// One rule holds for whatever another program does: a file that is not as it was when it was looked at last, and holds
// words that a private note had, is private, whatever it is called, until you open it yourself.
import crypto from 'node:crypto';
import { statSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { atomicWriteJson, readJsonIfExists, safeResolve, todayIso } from '../fs-atomic.mjs';
import { parseFrontMatter } from '../front-matter.mjs';
import { withArchiveLock } from '../memory/lock.mjs';
import { isSyncTempFile } from '../sync/names.mjs';
import { rulesChanged } from '../memory/rules-changed.mjs';
import { agentAccess, closedWhereItIs, copiesLeft, movedRules, readPrivacyDoc, SCOPES, withoutHidden } from './privacy.mjs';
import { isSharedArchive } from '../sync/shared.mjs';
import { inspectRulesSig, noteOwnRulesWrite } from '../sync/folder-arrival.mjs';
import { commitRulesDiff } from '../sync/rules.mjs';
import { byName, looseRef, sameName } from './same-name.mjs';

const RULES = ['privacy', 'exclusions.json'];
const CACHE = ['.alexandria', 'note-prints.json'];
const WORDS = 3; // with fewer of its own a text says nothing it could be known by, like "# Untitled": many notes hold the same
const LETTERS = 32; // but one word as long as this is no common one, like an address or a key,
const DIGITS = 4; // nor is a number as long as this, unless it is a year
const LITTLE = 4096; // bytes; what is longer always says something
const AWAY = 2_000; // as many private notes are waited for whose place another has taken
const MANY = 20_000; // as many texts that private notes had are remembered; those they hold now stay in any case
const LONG = 4 * 1024 * 1024; // bytes; of a longer file, a film for example, only the beginning is read
const SETTLE_MS = 80; // what another program does at once is told in several pieces
const GATHER_MS = 1000; // and at most so long while much is coming, as when thousands of notes move in
const RETRY_MS = 1000; // then twice as long each time, up to a minute
const NOTE = 'note:';
const FOLDER = 'note-folder:';

const WINDOWS = process.platform === 'win32';
const EXACT = { bigint: true }; // the number of a file on Windows is longer than what a number holds here

const low = sameName;
/** Of a path in `folder`, what comes after that folder: by its parts, as two spellings of one name are not as long as each other. */
const after = (rel, folder) => rel.split('/').slice(folder.split('/').length);
const isAbout = (rules) => rules.items.some((x) => x.ref.startsWith(NOTE) || x.ref.startsWith(FOLDER) || SCOPES.includes(x.ref));
const foldersIn = (rules) => rules.items.filter((x) => x.ref.startsWith(FOLDER)).map((x) => x.ref.slice(FOLDER.length)).filter((folder) => folder !== '.');
const lowSet = (list) => new Set(list.map(low));
const hash = (what) => crypto.createHash('sha256').update(what).digest('hex');
const same = (a, b) => a.size === b.size && a.hash === b.hash;
/** A file as it lies there, by its `EXACT` stat: whoever writes in it, or puts another in its place, changes this. */
const stampOf = (st) => [st.size, st.mtimeNs, st.ino, st.birthtimeNs, st.ctimeNs].join(' ');
/**
 * Which file it is, whatever it is called and holds. '' when the disk does not say. Linux gives the number of a deleted
 * file to the next one, so its birth belongs to it. Windows never does, but there a file that is called like one that went
 * a moment ago has the birth of that one.
 */
const fileOf = (stamp) => { const [, , ino, born] = String(stamp || '').split(' '); return Number(ino) && (WINDOWS || Number(born)) ? (WINDOWS ? ino : `${ino} ${born}`) : ''; };
const sizeOf = (stamp) => Number(stamp.split(' ')[0]);
/** How long it is, and when it was written in: another name changes neither. */
const lookOf = (stamp) => String(stamp).split(' ', 2).join(' ');
const wordsOf = (print) => print.hash.slice(0, 32);
/** Whether a note can be known by its words, or only by its file. An older version wrote down no more than how long it was. */
const speaks = (print) => print.says ?? print.size >= 64;
/** Of a private note that is away: its words, and its file. */
const awayOf = (key) => { const at = key.indexOf(' '); return [key.slice(0, at), key.slice(at + 1)]; };
const UNSPACED = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;
/** Whether a text has a few words of its own, beside the signs of Markdown, the names of properties, and one for a date. */
export function saysMuch(buf) {
  if (buf.length > LITTLE) return true;
  const text = buf.toString('utf8')
    .replace(/^\uFEFF?---[ \t]*\r?\n([^]*?\n)??---[ \t]*(?=\r?\n|$)/, (all, its = '') => its.replace(/^[ \t]*[^\s:#-][^:\n]*:(?=\s)/gm, ' '))
    .replace(/^[ \t>]*(?:[-*+]|\d{1,3}[.)])(?:[ \t]+(?:\[.\](?=\s|$))?|$)/gm, ' ').replace(/<br\s*\/?>|&nbsp;/gi, ' ')
    .replace(/(?<![\d-])(?:\d{4}-\d\d?-\d\d?|\d\d?([./:-])\d\d?(?:\1\d{2,4})?)(?![\d-])/g, '0');
  let words = 0, letters = 0;
  for (const [piece] of text.matchAll(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:[-'’]\p{L}[\p{L}\p{M}\p{N}]*)*/gu)) {
    letters += piece.length;
    words += UNSPACED.test(piece) ? [...new Intl.Segmenter('en', { granularity: 'word' }).segment(piece)].filter((x) => x.isWordLike).length : 1;
    if (words >= WORDS || letters >= LETTERS || (piece.match(/\p{Nd}/gu)?.length >= DIGITS && !/^(?:19|20)\d\d$/.test(piece))) return true;
  }
  return false;
}

/** What is written down of an open note, 'stamp hash' or only its stamp, as a print. */
const restOf = (said) => { const its = said.split(' '), stamp = its.slice(0, 5).join(' '); return { size: Number(its[0]), stamp, ...(its[5] ? { hash: its[5] } : {}) }; };

/** Every file and folder among the notes. Agents can be given any of them by its name, not only those the index knows. */
export async function filesOf(archiveDir, meta = null) {
  const names = [];
  const folders = [];
  let sawIcloud = false;
  const walk = async (dir, rel) => {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch((e) => {
      if (e.code === 'ENOENT') return [];
      throw e;
    });
    await Promise.all(entries.map(async (e) => {
      if (e.name.startsWith('.')) {
        if (e.name.endsWith('.icloud')) sawIcloud = true;
        return;
      }
      if (e.isFile() && isSyncTempFile(e.name)) return;
      const its = rel ? `${rel}/${e.name}` : e.name;
      if (e.isFile()) names.push(its);
      if (!e.isDirectory()) return;
      folders.push(its);
      await walk(path.join(dir, e.name), its);
    }));
  };
  await walk(safeResolve(archiveDir, 'memory', 'notes'), '');
  if (meta) meta.sawIcloud = sawIcloud;
  return { names: names.sort(), folders: folders.sort() };
}

let lastNotesWalk = null;

/** Return and clear the fresh `memory/notes/` walk produced by `notesNow(archiveDir)` in this check, if clean. */
export function takeRecentNotesWalk(archiveDir) {
  if (!lastNotesWalk) return null;
  const base = path.resolve(archiveDir);
  const hit = lastNotesWalk;
  lastNotesWalk = null;
  if (hit.base !== base || Date.now() - hit.at > 2000) return null;
  return hit;
}

/** What the rules about notes are learnt from, as it is now: another word when a note came, went, was written in, has another name, or that of another. Null without such rules. */
export async function notesNow(archiveDir) {
  const rules = await readPrivacyDoc(archiveDir);
  if (!isAbout(rules)) return null;
  const meta = { sawIcloud: false };
  const all = await filesOf(archiveDir, meta);
  const fileStats = new Map();
  const stamps = await readStamps(archiveDir, all.names, fileStats);
  if (stamps.size !== all.names.length || stampsOf(archiveDir, all.folders).size !== all.folders.length) throw new Error('The notes are still being read.');
  lastNotesWalk = meta.sawIcloud
    ? null
    : { base: path.resolve(archiveDir), at: Date.now(), folders: all.folders, files: all.names, fileStats };
  return hash(JSON.stringify([saidBy(rules), all, [...stamps.values()]]));
}

/** `Map(path -> stamp)` of those that are there. One after another, which for thousands is much quicker than side by side. */
export function noteFileIds(archiveDir, names) {
  return new Map([...stampsOf(archiveDir, names)].map(([rel, stamp]) => [rel, fileOf(stamp)]));
}

async function readStamps(archiveDir, names, fileStats = null) {
  const out = new Map();
  for (let i = 0; i < names.length; i += 128) {
    if (i) await nextTurn();
    stampsOf(archiveDir, names.slice(i, i + 128), out, fileStats);
  }
  return out;
}

function stampsOf(archiveDir, names, out = new Map(), fileStats = null) {
  const top = safeResolve(archiveDir, 'memory', 'notes');
  for (const rel of names) {
    let st = null;
    try { st = statSync(path.join(top, rel), { throwIfNoEntry: false, ...EXACT }); } catch { /* held by another program: not as it was */ }
    if (st) {
      out.set(rel, stampOf(st));
      if (fileStats) fileStats.set(rel, { size: Number(st.size), blocks: Number(st.blocks ?? 0), mtimeMs: Number(st.mtimeMs) });
    }
  }
  return out;
}

/**
 * As of the last time, or null: `{ files, open, seen, folders, was, foldersWas, rules }`. `files` are the private notes and
 * `open` those of them that you opened since, each `{ path: { size, time, stamp, hash, says } }`, and with `common` when an open
 * note had these words first, like a template. `rest` are the other notes, `{ path: 'stamp hash' }`, the hash only where a
 * private one is as long; null when nobody wrote it down yet. `words` is what private notes hold or ever held, `Map(hash ->
 * size)`, the latest last. `seen` and `folders` are the paths of all. `was` and `foldersWas` are the paths that private
 * notes and folders had, `{ path: [[the next one, or '' when it was deleted, when]] }`: read as a `Map` by the path in
 * small letters, `{ rel, to }`. `rules` says which rules it was learnt with. `dirs` are the folders with a rule, `{ file: path }`.
 * `away` are the private notes that are nowhere while another has their name, or their folder another one, `Map('hash file' -> size)`:
 * each is known again by its file, and by its words, which are among `words`, when it `says` something.
 */
async function readPrints(archiveDir) {
  const raw = await readCache(archiveDir);
  const is = (x) => x && typeof x === 'object';
  if (!(is(raw) && is(raw.files) && is(raw.open) && Array.isArray(raw.seen) && Array.isArray(raw.folders))) return null;
  const paths = (list) => list.filter((x) => typeof x === 'string'), prints = (its) => Object.fromEntries(Object.entries(its).filter(([, x]) => is(x)));
  const words = new Map(Object.entries(is(raw.words) ? raw.words : {}).filter(([, size]) => Number.isFinite(size)));
  // Most of this cache is the stamps of the open pages. Keep the parsed table.
  const rest = is(raw.rest) ? raw.rest : null;
  if (rest) for (const rel of Object.keys(rest)) if (typeof rest[rel] !== 'string') delete rest[rel];
  const dirs = is(raw.dirs) ? Object.fromEntries(Object.entries(raw.dirs).filter(([, x]) => typeof x === 'string')) : {};
  const away = new Map(Object.entries(is(raw.away) ? raw.away : {}).filter(([, size]) => Number.isFinite(size)));
  const copies = Array.isArray(raw.copies)
    ? raw.copies
      .filter((c) => is(c) && typeof c.from === 'string' && c.from && typeof c.to === 'string' && c.to)
      .map((c) => ({
        from: c.from,
        to: c.to,
        open: is(c.open)
          ? Object.fromEntries(Object.entries(c.open).filter(([, h]) => typeof h === 'string' && h))
          : {},
      }))
    : [];
  const aliasesWas = aliasesMapOf(raw.aliasesWas);
  if (raw.seen.length > 2000) await nextTurn();
  return { ...raw, words, rest, dirs, away, copies, aliasesWas, files: prints(raw.files), open: prints(raw.open), seen: paths(raw.seen), folders: paths(raw.folders), was: waysOf(raw.was), foldersWas: waysOf(raw.foldersWas) };
}

/** What is written there, or null when nothing is, or no JSON. Another program may hold the file for a moment: then it is not known, which is not the same as nothing. */
async function readCache(archiveDir) {
  for (let i = 0; ; i++) {
    try {
      return await readJsonIfExists(safeResolve(archiveDir, ...CACHE), null);
    } catch (err) {
      if (err instanceof SyntaxError) return null;
      if (i === 6) throw err;
      await new Promise((next) => setTimeout(next, 10 * 2 ** i));
    }
  }
}

const isStep = (x) => Array.isArray(x) && typeof x[0] === 'string' && Number.isFinite(x[1]);
const waysOf = (raw) => new Map(Object.entries(raw || {}).map(([rel, to]) => [low(rel), { rel, to: Array.isArray(to) ? to.filter(isStep) : [] }]).filter(([, { to }]) => to.length));
const aliasesMapOf = (raw) => new Map(
  Object.entries(raw && typeof raw === 'object' ? raw : {})
    .map(([rel, list]) => [low(rel), { rel, list: Array.isArray(list) ? list.filter((a) => typeof a === 'string' && a.trim()) : [] }])
    .filter(([, { list }]) => list.length)
);
function mergeAliases(map, rel, list) {
  if (!Array.isArray(list) || !list.length) return false;
  const key = low(rel);
  const existing = map.get(key) || { rel, list: [] };
  const seen = new Set(existing.list.map(low));
  let changed = false;
  for (const item of list) {
    const clean = typeof item === 'string' ? item.trim() : '';
    if (!clean || seen.has(low(clean))) continue;
    seen.add(low(clean));
    existing.list.push(clean);
    changed = true;
  }
  if (existing.list.length) map.set(key, existing);
  return changed;
}
function aliasesOfBuf(rel, buf) {
  if (!/\.(?:md|markdown)$/i.test(rel)) return [];
  const text = buf.toString('utf8').replace(/^\uFEFF/, '');
  if (!text.startsWith('---')) return [];
  const { fm } = parseFrontMatter(text);
  const raw = [];
  for (const key of ['aliases', 'alias']) {
    const v = fm[key];
    if (Array.isArray(v)) raw.push(...v);
    else if (typeof v === 'string' && v.trim()) raw.push(v);
  }
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const clean = String(item ?? '').trim();
    if (!clean || seen.has(low(clean))) continue;
    seen.add(low(clean));
    out.push(clean);
  }
  return out;
}
const asJson = ({ files, open, rest, words, seen, folders, was, foldersWas, rules, dirs, away, copies, aliasesWas }) => {
  const plain = (ways) => Object.fromEntries([...ways.values()].map(({ rel, to }) => [rel, to]));
  const plainAliases = aliasesWas?.size ? Object.fromEntries([...aliasesWas.values()].map(({ rel, list }) => [rel, list])) : null;
  return { files, open, rest, words: Object.fromEntries(words), seen, folders, was: plain(was), foldersWas: plain(foldersWas), rules, dirs, away: Object.fromEntries(away), ...(copies?.length ? { copies } : {}), ...(plainAliases ? { aliasesWas: plainAliases } : {}) };
};
/** What the rules say about notes, in one word. Those about books, drafts or days change nothing here. */
const saidBy = (rules) => hash(JSON.stringify([rules.items, rules.allow].map((list) => list.map((x) => x.ref).filter((ref) => ref.startsWith(NOTE) || ref.startsWith(FOLDER) || SCOPES.includes(ref)))));

/**
 * What came of what was at `rel`: `[[path, since when]]`, where it is now or was last. Others may have been there before and
 * after it: of one that came at `since`, the first step after that is its own. Without that, all that ever were there.
 */
function cameOf(ways, rel, since = 0, seen = new Set()) {
  const key = `${since} ${low(rel)}`;
  if (seen.has(key)) return [];
  seen.add(key);
  const later = (ways.get(low(rel))?.to || []).filter(([, at]) => at > since);
  const first = since && later.length ? Math.min(...later.map(([, at]) => at)) : 0;
  const next = later.filter(([, at]) => !first || at === first);
  return next.length ? next.flatMap(([to, at]) => (to ? cameOf(ways, to, at, seen) : [[rel, at]])) : [[rel, since]];
}

/** Everything that is known by a former path, by the last one it had. */
const endsOf = (ways) => [...new Map([...ways.values()].flatMap(({ rel }) => cameOf(ways, rel)).map(([rel]) => [low(rel), rel])).values()];

/** Now, and after everything that is written down already, whatever became of the clock. */
const timeAfter = (...all) => Math.max(Date.now(), ...all.map((ways) => [...ways.values()].reduce((last, { to }) => Math.max(last, ...to.map(([, at]) => at + 1)), 0)));

/** What was at `rel` went to the paths `to`, or was deleted. */
function goes(ways, rel, to, at) {
  const next = to.filter((x) => low(x) !== low(rel));
  if (to.length && !next.length) return; // the same name in other letters
  const before = ways.get(low(rel))?.to || [];
  // One that was deleted may be found again, or its folder went on.
  const kept = before.length && !before.at(-1)[0] ? before.slice(0, -1) : before;
  ways.set(low(rel), { rel, to: [...kept, ...(next.length ? next : ['']).map((x) => [x, at])] });
}

/** Of the paths `rels`, those that lay in a folder that moved went with it. moves: `[[from, to]]`; the nearest folder counts. */
function goAlong(ways, rels, moves, at) {
  for (const rel of rels) {
    const its = moves.filter(([from]) => low(rel) === low(from) || low(rel).startsWith(`${low(from)}/`));
    const nearest = Math.max(...its.map(([from]) => from.split('/').length));
    const to = its.filter(([from]) => from.split('/').length === nearest).map(([from, there]) => [there, ...after(rel, from)].join('/'));
    if (to.length) goes(ways, rel, to, at);
  }
}

/**
 * The names that private notes and their folders had, as long as what came of them is private. `former`:
 * `[{ was, now: [paths], here, at }]`, `folders`: `[{ was, here, at }]`; `here`: something else has that name now, and
 * `at` is when the private one gave it up. `last`: the names of the private notes when last seen.
 */
export async function formerNames(archiveDir) {
  const prints = await readPrints(archiveDir);
  if (!prints) return { former: [], folders: [], last: [], aliases: [] };
  const here = lowSet(prints.seen), dirs = lowSet(prints.folders);
  const aliases = [...new Set([...(prints.aliasesWas?.values() || [])].flatMap((x) => x.list))];
  return {
    former: [...prints.was.values()].map(({ rel, to }) => ({ was: rel, now: cameOf(prints.was, rel).map(([end]) => end), here: here.has(low(rel)), at: to.at(-1)[1] })),
    folders: [...prints.foldersWas.values()].map(({ rel, to }) => ({ was: rel, here: dirs.has(low(rel)), at: to.at(-1)[1] })),
    last: Object.keys(prints.files),
    aliases,
  };
}

/** The same by reference, for what was written down before: `get('note:…' or 'note-folder:…')` is `{ here, at }`, however the name is written. */
export async function formerRefs(archiveDir) {
  const { former, folders } = await formerNames(archiveDir);
  const all = new Map([...former.map((x) => [low(NOTE + x.was), x]), ...folders.map((x) => [low(FOLDER + x.was), x])]);
  return { size: all.size, get: (ref) => all.get(low(ref)) };
}

/** What a note holds. One that nobody touched is not read again. */
async function printOf(archiveDir, rel, known = null) {
  try {
    const file = safeResolve(archiveDir, 'memory', 'notes', rel);
    const st = await fs.stat(file, EXACT);
    const stamp = stampOf(st);
    if (known?.hash && known.says !== undefined && known.stamp === stamp) return known;
    const its = { size: Number(st.size), time: Number(st.mtimeMs), stamp };
    if (st.size <= LONG) {
      const buf = await fs.readFile(file);
      const aliases = aliasesOfBuf(rel, buf);
      return { ...its, hash: hash(buf), says: saysMuch(buf), ...(aliases.length ? { aliases } : {}) };
    }
    const handle = await fs.open(file);
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(65536), 0, 65536, 0);
      return { ...its, hash: hash(buffer.subarray(0, bytesRead)), says: true };
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

/** `Map(what `key` says of it -> all of these)` */
function groupsOf(list, key) {
  const out = new Map();
  for (const x of list) out.get(key(x))?.push(x) || out.set(key(x), [x]);
  return out;
}

async function each(list, fn) {
  const out = [];
  for (let i = 0; i < list.length; i += 32) {
    if (i && i % 512 === 0) await nextTurn();
    out.push(...await Promise.all(list.slice(i, i + 32).map(fn)));
  }
  return out;
}

/** Asks for those of `list` that hold what a print says, or are the very file it was made of. */
function likeIn(list, printOfOne) {
  const byHash = groupsOf(list, (x) => printOfOne(x).hash), byFile = groupsOf(list, (x) => fileOf(printOfOne(x).stamp));
  byFile.delete('');
  return (print) => [...new Set([...(byHash.get(print.hash) || []), ...(byFile.get(fileOf(print.stamp)) || [])])];
}

/** The rule for a folder stands where that very folder is now, too: when it changed places with another one, both are private. */
function foldersAlong(rules, dirs, dirsAt) {
  let next = rules;
  for (const [file, was] of Object.entries(dirs)) {
    const to = dirsAt.get(file), its = next.items.find((x) => low(x.ref) === low(FOLDER + was));
    if (!to || !its || low(to) === low(was) || !agentAccess(next)(to, { isFolder: true }).allowed) continue;
    next = { ...next, items: [...next.items, { ...its, ref: FOLDER + to, label: to }], allow: next.allow.filter((x) => low(x.ref) !== low(FOLDER + to)) };
  }
  return next;
}

/** The folder that `folder` became when its note `from` is now at `to`, or null when that note went alone. */
function folderNow(folder, from, to) {
  const rest = after(from, folder), parts = to.split('/'), head = parts.slice(0, -rest.length);
  return head.length && low(parts.slice(-rest.length).join('/')) === low(rest.join('/')) ? head.join('/') : null;
}

/**
 * The rules once more, after notes came, went and were written in: one that holds the words of a private one is private.
 * - When that one is gone, it was given another name, and its rule goes along: that for the note, or that for its
 *   folder when the folder is gone as well and the new one was not there before.
 * - When it is still there, or nobody knows any more whose words they were, the other one has a rule of its own.
 * - When a private one is gone and nothing has its words, one that came at the same moment, in its folder or with its
 *   name, may be it with other words.
 * One page too many stays private, rather than one too few. But what you opened stays open, also under another name.
 * `come` are the notes that are new or not as they were: `{ rel, print, isNew, isPrivate, was }`: whether it is a private one by
 * its file, and what an open one was called that only got another name.
 */
function followed(rules, come, { names, folders }, prints, { keepOld = false, closed = null } = {}) {
  let next = rules;
  const here = new Set(names.map(low));
  const dirs = new Set(folders.map(low));
  const dirsBefore = new Set(prints.folders.map(low));
  const seen = new Set(prints.seen.map(low));
  const gone = (rel) => !here.has(low(rel));
  // Another one that this rule closes too, because only the spaces around its name differ (`looseRef`), is still here.
  const near = new Map(); // what is here, by such a name
  const stays = (kind, rel, all) => {
    if (!near.has(kind)) near.set(kind, all.reduce((some, x) => some.set(looseRef(kind + x), [...(some.get(looseRef(kind + x)) || []), x]), new Map()));
    return (near.get(kind).get(looseRef(kind + rel)) || []).some((x) => low(x) !== low(rel) && !byName(next.items).same.has(low(kind + x)));
  };
  const before = agentAccess(rules);
  const shut = Object.keys(prints.files).filter((rel) => !before(rel).allowed);
  const opened = new Set(); // new names of what you opened; when a private one with the same words went too, nobody can say
  for (const [was, print] of Object.entries(prints.open)) {
    // Only a missing name needs a match. An import can leave thousands of open
    // notes in place beside thousands of private ones.
    if (!gone(was)) continue;
    const doubt = shut.some((rel) => same(prints.files[rel], print) && gone(rel) && (speaks(print) || seen.has(low(rel))));
    const now = come.find((c) => c.was === was) || (!doubt && come.find((c) => c.isNew && !c.was && !opened.has(c.rel) && same(c.print, print)));
    if (now) opened.add(now.rel);
  }
  const found = new Set();
  const newLike = likeIn(come.filter((c) => c.isNew && !c.was), (c) => c.print);

  // Folders first: what is not known by its words, because it was changed too, is private with the others.
  const goneFolders = foldersIn(rules).filter((folder) => !dirs.has(low(folder)))
    .sort((a, b) => a.length - b.length);
  const moves = new Map(); // one line for each -> [from, to]
  for (const from of goneFolders.length ? shut.filter(gone) : []) {
    const its = goneFolders.filter((folder) => low(from).startsWith(`${low(folder)}/`));
    for (const { rel } of its.length ? newLike(prints.files[from]) : []) {
      for (const folder of its) {
        const to = folderNow(folder, from, rel);
        if (!to || !dirs.has(low(to)) || dirsBefore.has(low(to))) continue;
        found.add(from);
        if (moves.has(`${folder}\n${to}`)) continue;
        moves.set(`${folder}\n${to}`, [folder, to]);
        // One that went along with the folder around it has its new name already.
        const moved = movedRules(next, folder, to, true, stays(FOLDER, folder, folders), { keepOld });
        if (moved.items !== next.items) next = { ...next, ...closedWhereItIs(moved, folder, to) };
      }
    }
  }

  // Split copy-then-delete renames: when a closed folder was copied to a new name first
  // (closing the copy while keeping the original and its opened notes untouched) and the
  // original folder is now gone, carry its rules along to the single surviving copy and
  // never leave stale allow rules behind under the removed folder name.
  const priorCopies = Array.isArray(prints.copies) ? prints.copies : [];
  if (goneFolders.length && priorCopies.length) {
    const nameByLow = new Map(names.map((r) => [low(r), r]));
    const dirByLow = new Map(folders.map((d) => [low(d), d]));
    const comeByLow = new Map(come.map((c) => [low(c.rel), c.print]));
    const openByLow = new Map(Object.entries(prints.open || {}).map(([r, p]) => [low(r), p]));
    const fileByLow = new Map(Object.entries(prints.files || {}).map(([r, p]) => [low(r), p]));
    const closedByLow = new Map(closed ? [...closed.entries()].map(([r, p]) => [low(r), p]) : []);
    const printNow = (rel) => {
      const k = low(rel);
      return closedByLow.get(k) || comeByLow.get(k) || fileByLow.get(k) || openByLow.get(k) || null;
    };
    const isUnder = (ref, folder) => {
      const p = /^note(?:-folder)?:(.*)$/s.exec(low(ref))?.[1];
      const f = low(folder);
      return p === f || Boolean(p?.startsWith(`${f}/`));
    };
    const movedFromSet = new Set([...moves.values()].map(([from]) => low(from)));
    for (const folder of goneFolders) {
      if (movedFromSet.has(low(folder))) continue;
      const surviving = [];
      const seenTo = new Set();
      for (const c of priorCopies) {
        if (low(c.from) !== low(folder) || !dirs.has(low(c.to))) continue;
        const k = low(c.to);
        if (seenTo.has(k)) continue;
        seenTo.add(k);
        surviving.push(c);
      }
      if (!surviving.length) continue;

      const folderAllows = next.allow.filter((x) => isUnder(x.ref, folder));
      const remainingAllow = folderAllows.length
        ? next.allow.filter((x) => !isUnder(x.ref, folder))
        : next.allow;

      if (surviving.length === 1) {
        const copy = surviving[0];
        const to = dirByLow.get(low(copy.to)) || copy.to;
        const movedItems = movedRules(
          { items: next.items, allow: [] },
          folder,
          to,
          true,
          stays(FOLDER, folder, folders),
          { keepOld: true }
        );
        next = { ...next, items: movedItems.items, allow: remainingAllow };
        moves.set(`${folder}\n${to}`, [folder, to]);

        const toParent = to.includes('/') ? to.slice(0, to.lastIndexOf('/')) : '';
        const toParentOpen = !toParent || agentAccess(next)(toParent, { isFolder: true }).allowed;
        if (toParentOpen && folderAllows.length) {
          const folderShutHashes = new Set(
            shut
              .filter((r) => low(r).startsWith(`${low(folder)}/`))
              .map((r) => prints.files[r]?.hash)
              .filter(Boolean)
          );
          const addedAllow = [];
          const existingAllowRefs = new Set(next.allow.map((x) => low(x.ref)));
          for (const rule of folderAllows) {
            if (rule.ref.startsWith(NOTE)) {
              const oldRel = rule.ref.slice(NOTE.length);
              const rest = after(oldRel, folder).join('/');
              const actualNewRel = nameByLow.get(low(`${to}/${rest}`));
              if (!actualNewRel) continue;
              const cur = printNow(actualNewRel);
              const expected = new Set([openByLow.get(low(oldRel))?.hash, copy.open?.[low(rest)]].filter(Boolean));
              if (!cur?.hash || !expected.size || !expected.has(cur.hash) || folderShutHashes.has(cur.hash)) continue;
              const newRef = NOTE + actualNewRel;
              if (!existingAllowRefs.has(low(newRef))) {
                addedAllow.push({ ...rule, ref: newRef, label: actualNewRel });
                existingAllowRefs.add(low(newRef));
              }
            } else if (rule.ref.startsWith(FOLDER)) {
              const oldSub = rule.ref.slice(FOLDER.length);
              if (low(oldSub) === low(folder)) continue;
              const rest = after(oldSub, folder).join('/');
              const actualNewSub = dirByLow.get(low(`${to}/${rest}`));
              if (!actualNewSub) continue;
              const subPrefix = `${low(actualNewSub)}/`;
              const subFiles = names.filter((r) => low(r).startsWith(subPrefix));
              const subClean = subFiles.every((r) => {
                const cur = printNow(r);
                if (!cur?.hash) return false;
                if (folderShutHashes.has(cur.hash)) return false;
                const relInFolder = after(r, to).join('/');
                const oldFileRel = `${folder}/${relInFolder}`;
                const expected = new Set([openByLow.get(low(oldFileRel))?.hash, copy.open?.[low(relInFolder)]].filter(Boolean));
                if (expected.has(cur.hash)) return true;
                return !prints.words.has(wordsOf(cur));
              });
              if (!subClean) continue;
              const newRef = FOLDER + actualNewSub;
              if (!existingAllowRefs.has(low(newRef))) {
                addedAllow.push({ ...rule, ref: newRef, label: actualNewSub });
                existingAllowRefs.add(low(newRef));
              }
            }
          }
          if (addedAllow.length) {
            next = { ...next, allow: [...next.allow, ...addedAllow] };
          }
        }
      } else if (folderAllows.length) {
        // Multiple surviving copies: drop stale allow rules under the removed folder while keeping copies closed.
        next = { ...next, allow: remainingAllow };
      }
    }
  }

  // Copied or out-of-order renamed closed folders whose original folder is still on disk:
  // when a brand-new folder arrives holding a copy of a closed folder's note, close it too
  // while keeping the original folder's rules and any explicit exceptions on it untouched.
  const trackedCopies = new Map();
  for (const c of priorCopies) {
    if (dirs.has(low(c.from)) && dirs.has(low(c.to))) {
      trackedCopies.set(`${low(c.from)}\n${low(c.to)}`, c);
    }
  }
  const presentFolders = foldersIn(rules).filter((folder) => dirs.has(low(folder)))
    .sort((a, b) => a.length - b.length);
  if (presentFolders.length) {
    const copied = new Set();
    const presentNotes = new Map();
    const pushPrint = (rel, print) => {
      if (!print || !speaks(print) || print.common) return;
      const list = presentNotes.get(rel);
      if (list) list.push(print);
      else presentNotes.set(rel, [print]);
    };
    for (const rel of shut) pushPrint(rel, prints.files[rel]);
    if (closed) for (const [rel, print] of closed) pushPrint(rel, print);
    for (const [from, printList] of presentNotes) {
      const its = presentFolders.filter((folder) => low(from).startsWith(`${low(folder)}/`));
      if (!its.length) continue;
      for (const print of printList) {
        for (const { rel } of newLike(print)) {
          for (const folder of its) {
            const to = folderNow(folder, from, rel);
            if (!to || !dirs.has(low(to)) || dirsBefore.has(low(to)) || low(to) === low(folder)) continue;
            const pairKey = `${folder}\n${to}`;
            if (moves.has(pairKey) || copied.has(pairKey)) continue;
            copied.add(pairKey);
            const moved = movedRules({ items: next.items, allow: [] }, folder, to, true, true, { keepOld });
            if (moved.items !== next.items) {
              const toLow = low(to);
              const allow = next.allow.filter((x) => {
                const p = /^note(?:-folder)?:(.*)$/s.exec(low(x.ref))?.[1];
                return p !== toLow && !p?.startsWith(`${toLow}/`);
              });
              next = { ...next, items: moved.items, allow };
              const openMap = {};
              const folderPrefix = `${low(folder)}/`;
              for (const [openRel, openPrint] of Object.entries(prints.open || {})) {
                if (low(openRel).startsWith(folderPrefix) && openPrint?.hash) {
                  openMap[low(after(openRel, folder).join('/'))] = openPrint.hash;
                }
              }
              for (const [fileRel, filePrint] of Object.entries(prints.files || {})) {
                if (low(fileRel).startsWith(folderPrefix) && filePrint?.hash && before(fileRel).allowed) {
                  const subKey = low(after(fileRel, folder).join('/'));
                  if (!openMap[subKey]) openMap[subKey] = filePrint.hash;
                }
              }
              trackedCopies.set(`${low(folder)}\n${toLow}`, { from: folder, to, open: openMap });
            }
          }
        }
      }
    }
  }

  let asked = { rules: null, access: null };
  const mark = (rel, from) => {
    if (asked.rules !== next) asked = { rules: next, access: agentAccess(next) };
    const access = asked.access(rel);
    if (!access.allowed) return;
    next = { ...next, allow: next.allow.filter((x) => low(x.ref) !== low(NOTE + rel)) }; // that was for what it held before
    const its = from && next.items.find((x) => low(x.ref) === low(NOTE + from));
    const items = [...next.items.filter((x) => x !== its || stays(NOTE, from, names)), { kind: 'linked-note', added: todayIso(), ...its, ref: NOTE + rel, label: rel }];
    next = { ...next, items: its ? [...items, ...copiesLeft({ ...next, items }, from, names)] : items };
  };
  const shutLike = likeIn(shut, (rel) => prints.files[rel]);
  const unknown = [];
  for (const { rel, print, isNew, isPrivate, was } of come) {
    if (opened.has(rel) || was) continue;
    const isKnown = isPrivate || (speaks(print) && prints.words.has(wordsOf(print)));
    // Many notes that say nothing hold the same, also open ones: then one counts when a private one went as this one came, or when it is that very file.
    const like = shutLike(print).filter((from) => isKnown || (isNew && gone(from) && (speaks(print) || seen.has(low(from)))) || (fileOf(print.stamp) && fileOf(print.stamp) === fileOf(prints.files[from].stamp)));
    if (!like.length && !isKnown) {
      if (isNew) unknown.push(rel);
      continue;
    }
    const went = like.filter(gone);
    for (const from of went) found.add(from);
    mark(rel, like.length === 1 ? went[0] : null);
  }
  const lost = shut.filter((from) => gone(from) && !found.has(from) && seen.has(low(from)));
  const lostDirs = new Set(lost.map((from) => path.posix.dirname(from)));
  const lostNames = new Set(lost.map((from) => path.posix.basename(from)));
  for (const rel of unknown) if (lostDirs.has(path.posix.dirname(rel)) || lostNames.has(path.posix.basename(rel))) mark(rel, null);
  return { next, found, opened, moves: [...moves.values()], copies: [...trackedCopies.values()] };
}

/**
 * The app itself gives a note or folder another name, and takes its rules along: only the names it had are kept. Called before
 * the move; what it answers is called when the rules have moved too. Whoever learnt in between saw the new name without its
 * rule, or the rule without its note, and let go of what was known. `versions` are those of a note that go with it, `[[from, to]]`.
 */
export async function movedInApp(archiveDir, from, to, isFolder, versions = []) {
  const moves = [[from, to], ...versions];
  // What was closed or written a moment ago is learnt first.
  const known = await readPrints(archiveDir).catch(() => null), said = await readPrivacyDoc(archiveDir);
  if (isAbout(said) && known?.rules !== saidBy(said)) await learnNoteRules(archiveDir).catch(() => {});
  const names = await withArchiveLock(archiveDir, 'privacy', async () => {
    const prints = await readPrints(archiveDir);
    if (!prints) return null;
    const rules = await readPrivacyDoc(archiveDir);
    const alone = new Map(moves.map(([was, is]) => [low(was), is]));
    const now = (rel) => alone.get(low(rel)) || (isFolder && low(rel).startsWith(`${low(from)}/`) ? [to, ...after(rel, from)].join('/') : null);
    const moved = (list) => list && Object.fromEntries(Object.entries(list).map(([rel, print]) => [now(rel) || rel, print]));
    const { was, foldersWas } = prints, at = timeAfter(was, foldersWas);
    // An open page may be where a private one was last: that one does not go along.
    const seen = lowSet(prints.seen), dirs = lowSet(prints.folders), shut = agentAccess(rules);
    const notes = [...new Set([...Object.keys(prints.files), ...endsOf(was).filter((rel) => !seen.has(low(rel))), ...(isFolder ? [] : moves.map(([was]) => was).filter((rel) => !shut(rel).allowed))])].filter((rel) => now(rel));
    const folders = isFolder ? [...new Set([...foldersIn(rules), ...endsOf(foldersWas).filter((rel) => !dirs.has(low(rel)) || !shut(rel, { isFolder: true }).allowed)])].filter((rel) => now(rel)) : [];
    goAlong(was, notes, moves, at);
    goAlong(foldersWas, folders, [[from, to]], at);
    const next = (list) => [...new Set(list.map((rel) => now(rel) || rel))];
    const movedAliases = new Map();
    for (const { rel, list } of prints.aliasesWas?.values() || []) mergeAliases(movedAliases, now(rel) || rel, list);
    const rest = moved(prints.rest);
    if (prints.seen.length > 2000) await nextTurn();
    await atomicWriteJson(safeResolve(archiveDir, ...CACHE), asJson({ ...prints, files: moved(prints.files), open: moved(prints.open), rest, seen: next(prints.seen), folders: next(prints.folders), aliasesWas: movedAliases }));
    // Every way that leads to where it is now.
    const isNew = lowSet([...notes, ...folders].map((rel) => now(rel)));
    const targets = lowSet(moves.map(([, is]) => is));
    const along = (list) => Object.entries(moved(list)).filter(([rel]) => targets.has(low(rel)) || low(rel).startsWith(`${low(to)}/`));
    const movedAliasesAlong = [...movedAliases.values()].filter(({ rel }) => targets.has(low(rel)) || low(rel).startsWith(`${low(to)}/`));
    return { at, now, ways: [was, foldersWas].map((ways) => [...ways].filter(([, { rel }]) => cameOf(ways, rel).some(([end]) => isNew.has(low(end))))), files: along(prints.files), open: along(prints.open), aliasesAlong: movedAliasesAlong, moved, next };
  }).catch(() => null);
  return async () => {
    if (!names) return;
    await withArchiveLock(archiveDir, 'privacy', async () => {
      const prints = await readPrints(archiveDir);
      if (!prints) return;
      const kept = JSON.stringify(asJson(prints));
      [prints.was, prints.foldersWas].forEach((ways, i) => {
        // One that was still where it had been seemed to have gone back there.
        for (const [key, one] of [...ways]) {
          one.to = one.to.filter(([rel, at]) => !(at > names.at && names.now(rel) && low(names.now(rel)) === key));
          if (!one.to.length) ways.delete(key);
        }
        for (const [key, one] of names.ways[i]) {
          const all = new Map([...one.to, ...(ways.get(key)?.to || [])].map((step) => [JSON.stringify(step), step]));
          ways.set(key, { ...one, to: [...all.values()].sort((a, b) => a[1] - b[1]) });
        }
      });
      const aliasesWas = new Map();
      for (const { rel, list } of prints.aliasesWas?.values() || []) mergeAliases(aliasesWas, names.now(rel) || rel, list);
      for (const { rel, list } of names.aliasesAlong || []) mergeAliases(aliasesWas, rel, list);
      // And what its notes held: by that they are known when another program moves them on.
      const files = names.moved(prints.files), open = names.moved(prints.open);
      for (const [rel, print] of names.files) { files[rel] ||= open[rel] || print; delete open[rel]; }
      for (const [rel, print] of names.open) if (!files[rel]) open[rel] ||= print;
      const rest = names.moved(prints.rest);
      if (prints.seen.length > 2000) await nextTurn();
      const next = asJson({ ...prints, files, open, rest, seen: names.next(prints.seen), folders: names.next(prints.folders), aliasesWas });
      if (JSON.stringify(next) !== kept) await atomicWriteJson(safeResolve(archiveDir, ...CACHE), next);
    }).catch(() => {});
  };
}

/** Remember aliases of a private markdown note before an in-app edit replaces its content. */
export async function rememberNoteAliases(archiveDir, rel, oldContent) {
  if (typeof oldContent !== 'string' || !/\.(?:md|markdown)$/i.test(rel)) return;
  const oldAliases = aliasesOfBuf(rel, Buffer.from(oldContent, 'utf8'));
  if (!oldAliases.length) return;
  const rules = await readPrivacyDoc(archiveDir);
  if (!isAbout(rules) || agentAccess(rules)(rel).allowed) return;
  const existing = await readPrints(archiveDir).catch(() => null);
  if (!existing) await learnNoteRules(archiveDir).catch(() => {});
  await withArchiveLock(archiveDir, 'privacy', async () => {
    const prints = await readPrints(archiveDir);
    if (!prints) return;
    if (mergeAliases(prints.aliasesWas, rel, oldAliases)) {
      await atomicWriteJson(safeResolve(archiveDir, ...CACHE), asJson(prints));
    }
  }).catch(() => {});
}

const activeFollows = new Map();

/** Wait for an active or pending rule-follow pass on `archiveDir`, capped at `maxMs`, only when one is underway. */
export async function waitForNoteRules(archiveDir, { maxMs = 1000 } = {}) {
  const entry = activeFollows.get(path.resolve(archiveDir));
  if (!entry || !entry.pending()) return true;
  const work = entry.flush();
  if (!work) return true;
  let timer = null;
  try {
    const done = await Promise.race([
      work.then(() => true, () => false),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(false), maxMs);
      }),
    ]);
    return done;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Lets the rules about notes follow them now, and again whenever a note or a rule changes. `await stop()` ends it. */
export function followNoteRules(archiveDir, index) {
  const key = path.resolve(archiveDir);
  let running = null;
  let again = false;
  let soon = null;
  let retry = null;
  let wait = RETRY_MS;
  let said = null; // by the rules, when all was learnt last
  let isNew = true; // something else than the rules may have changed since
  let took = 0;
  const learn = () => {
    soon = null;
    again = true;
    running ||= (async () => {
      let whole = true;
      while (again) {
        again = false;
        const now = await readPrivacyDoc(archiveDir).then(saidBy, () => null);
        if (!isNew && now && now === said) continue;
        isNew = false;
        const begun = performance.now();
        whole = await learnNoteRules(archiveDir).catch(() => false);
        took = performance.now() - begun;
        said = whole ? now : null;
      }
      running = null;
      // Another program held a file at that moment. Nothing need happen here before it lets go: so it is looked at again.
      clearTimeout(retry);
      retry = whole || stopped ? null : setTimeout(later, wait);
      retry?.unref?.();
      wait = whole ? RETRY_MS : Math.min(wait * 2, 60_000);
    })();
    return running;
  };
  let stopped = false;
  const ofRules = () => { soon ||= setTimeout(learn, Math.min(GATHER_MS, Math.max(SETTLE_MS, 2 * took))); };
  const later = () => { isNew = true; ofRules(); };
  const onChange = (event) => {
    if ((event?.changes || []).some((c) => c.kind === 'note-doc')) later();
  };
  index.on('change', onChange);
  const onFile = (rel) => (rel === 'privacy/exclusions.json' ? ofRules() : later());
  index.on('notes-or-rules', onFile);
  const onRules = (dir) => { if (path.resolve(dir) === key) ofRules(); };
  rulesChanged.on('change', onRules);
  const entry = {
    pending: () => Boolean(running || soon),
    flush: () => {
      if (soon) {
        clearTimeout(soon);
        soon = null;
        return learn();
      }
      return running;
    },
  };
  activeFollows.set(key, entry);
  learn();
  return {
    async stop() {
      stopped = true;
      if (activeFollows.get(key) === entry) activeFollows.delete(key);
      const due = soon;
      soon = null;
      clearTimeout(due);
      clearTimeout(retry);
      index.off('change', onChange);
      index.off('notes-or-rules', onFile);
      rulesChanged.off('change', onRules);
      if (due) learn(); // what is private since a moment ago is known by its words, also when it moves while the app is closed
      await running;
    },
  };
}

/**
 * You write these words into a note yourself, in the app, and agents may read it: an earlier page of your own that you go
 * back to, or a template. Called before they are written, so that nobody takes them for those of a private note that
 * another program put there. A new note with the words that a private one holds now is a copy of it, and private.
 */
export async function wroteHere(archiveDir, rel, content, { isNew = false } = {}) {
  await areYours(archiveDir, [[rel, Buffer.from(content, 'utf8')]], isNew);
}

/** The same for the notes that say nothing, before a note or a folder, which lies at `from`, comes out of the trash to `rel` with the rules it had. */
export async function comesBack(archiveDir, from, rel, isFolder) {
  const rules = await readPrivacyDoc(archiveDir), access = agentAccess(rules), all = [];
  if (!isAbout(rules)) return;
  const inside = isFolder ? (await fs.readdir(from, { withFileTypes: true, recursive: true })).filter((e) => e.isFile()).map((e) => path.relative(from, path.join(e.parentPath, e.name))) : [''];
  for (const its of inside) {
    const file = path.join(from, its), to = its ? `${rel}/${its.replaceAll('\\', '/')}` : rel;
    if (access(to).allowed && (await fs.stat(file)).size <= LITTLE) all.push([to, await fs.readFile(file)]);
  }
  await areYours(archiveDir, all.filter(([, buf]) => !saysMuch(buf)));
}

async function areYours(archiveDir, notes, isNew = false) {
  const rules = await readPrivacyDoc(archiveDir);
  if (!isAbout(rules)) return;
  const access = agentAccess(rules);
  const written = notes.filter(([rel, buf]) => buf.length <= LONG && access(rel).allowed).map(([rel, buf]) => [rel, { size: buf.length, hash: hash(buf), says: saysMuch(buf) }]);
  /** Those that would be taken for a private one. One that says nothing is no copy of it. */
  const taken = (prints) => {
    if (!prints || !written.length) return [];
    const held = new Set(Object.values(prints.files).map(wordsOf));
    return written.filter(([, print]) => (speaks(print) ? prints.words.has(wordsOf(print)) && !(isNew && held.has(wordsOf(print))) : held.has(wordsOf(print))));
  };
  if (!taken(await readPrints(archiveDir)).length) return;
  await withArchiveLock(archiveDir, 'privacy', async () => {
    const prints = await readPrints(archiveDir), its = taken(prints);
    if (its.length) await atomicWriteJson(safeResolve(archiveDir, ...CACHE), asJson({ ...prints, open: { ...prints.open, ...Object.fromEntries(its) } }));
  });
}

/**
 * Lets the rules about notes follow them. `updated` stays as it is: two computers that learn the same write the same.
 * False when a note that came could not be read, so that nobody knows yet whether it is one of the private ones.
 */
export async function learnNoteRules(archiveDir) {
  const cache = safeResolve(archiveDir, ...CACHE);
  if (!isAbout(await readPrivacyDoc(archiveDir))) {
    // Nothing is private by its name any more, so nothing is remembered of what was.
    await fs.rm(cache, { force: true }).catch(() => {});
    return true;
  }
  return withArchiveLock(archiveDir, 'privacy', async () => {
    const asWritten = await readPrivacyDoc(archiveDir);
    const all = await filesOf(archiveDir);
    const stamps = await readStamps(archiveDir, all.names);
    const prints = await readPrints(archiveDir);
    const folders = stampsOf(archiveDir, all.folders);
    if (stamps.size !== all.names.length || folders.size !== all.folders.length) return false;
    const dirsAt = new Map([...folders].map(([rel, stamp]) => [fileOf(stamp), rel]).filter(([file]) => file));
    const rules = foldersAlong(withoutHidden(asWritten), prints?.dirs || {}, dirsAt);
    const before = prints && JSON.stringify(asJson(prints));
    const known = new Map();
    let count = 0;
    for (const list of [prints?.rest, prints?.open, prints?.files]) {
      for (const rel of Object.keys(list || {})) {
        if (++count % 2048 === 0) await nextTurn();
        const x = list[rel];
        known.set(rel, typeof x === 'string' ? restOf(x) : x);
      }
    }
    const isUntouched = (rel) => stamps.has(rel) && known.get(rel)?.stamp === stamps.get(rel);
    const held = new Map();
    /** What a note holds now. It may have got another name since the names were read: then null. */
    const read = async (rel) => {
      if (!held.has(rel)) held.set(rel, await printOf(archiveDir, rel, known.get(rel)));
      return held.get(rel);
    };
    let access = agentAccess(rules);
    const isShut = (rel) => !access(rel).allowed;

    // First what the private ones hold by now: another program may have written in one and copied it in one go.
    const words = new Map(prints?.words);
    const remember = (print) => { if (speaks(print) && !print.common && !words.has(wordsOf(print))) words.set(wordsOf(print), print.size); };
    Object.values(prints?.files || {}).forEach(remember);
    const shut = (await each(all.names, rel => isShut(rel) ? rel : null)).filter(Boolean);
    const closedNames = new Set(shut);
    await each(shut, read);
    if (shut.some(rel => !held.get(rel))) return false;
    // One that was closed just now had its words by itself; so had one that was private when the open notes were not written down yet.
    const isOwn = (rel) => !prints?.rest || (known.has(rel) && !prints.files[rel]);
    const closed = new Map([...Object.entries(prints?.files || {}).filter(([rel]) => !stamps.has(rel)), ...shut.filter((rel) => held.get(rel)).map((rel) => [rel, held.get(rel)])]);
    const openFirst = await heldByOpen([...closed].filter(([rel, print]) => speaks(print) && !isOwn(rel) && !words.has(wordsOf(print))).map(([, print]) => print));
    /** As it is written down: `common` only for as long as an open note still holds the same, and no private one had these words by itself. */
    const asPrivate = (print) => {
      const { common, ...its } = print;
      return openFirst.has(wordsOf(its)) && !words.has(wordsOf(its)) ? { ...its, common: true } : its;
    };
    /** Which of these words an open note has now, and had before. */
    async function heldByOpen(list) {
      const sizes = new Set(list.map((print) => print.size));
      const old = sizes.size ? all.names.filter((rel) => !closedNames.has(rel) && stamps.has(rel) && sizes.has(sizeOf(stamps.get(rel))) && (isUntouched(rel) || known.get(rel)?.hash)) : [];
      return new Set((await each(old, async (rel) => { const was = known.get(rel), print = isUntouched(rel) && was.hash ? was : await read(rel); return print && (isUntouched(rel) || same(was, print)) ? wordsOf(print) : null; })).filter(Boolean));
    }
    for (const print of closed.values()) remember(asPrivate(print));

    const filesNow = new Set([...stamps.values()].map(fileOf));
    if (stamps.size > 2000) await nextTurn();
    const wasAt = new Map();
    for (const [rel, x] of known) wasAt.set(fileOf(x.stamp), rel);
    filesNow.delete(''); wasAt.delete('');
    /**
     * Where a private one may be whose file is nowhere, while another has its name: at the name that this other had, or that
     * the one there had in turn, when the file there now was not known before. It was written anew as it came there.
     */
    function placesLeft() {
      const out = new Set();
      for (const [rel, print] of Object.entries(prints.files)) {
        if (!isShut(rel) || filesNow.has(fileOf(print.stamp))) continue;
        const been = new Set([rel]);
        let at = rel;
        for (let from; (from = wasAt.get(fileOf(stamps.get(at)))) && !been.has(from); at = from) been.add(from);
        if (at !== rel && stamps.has(at) && !wasAt.has(fileOf(stamps.get(at)))) out.add(at);
      }
      return out;
    }

    let next = rules;
    let found = new Set();
    let opened = new Set();
    let come = [];
    let moves = [];
    let copies = [];
    const unread = new Set();
    let keepOld = false;
    if (prints) {
      const seen = new Set(prints.seen);
      // An older version wrote nothing down of the open ones: then only a private one that is not where it was can be told to lie there.
      const isWhereItWas = ([rel, print]) => { const [size, when] = (stamps.get(rel) || '0 0').split(' '); return Number(size) === print.size && Number(BigInt(when) / 1_000_000n) === Math.floor(print.time); };
      const sizes = new Set(prints.rest ? words.values() : Object.entries(prints.files).filter((x) => !isWhereItWas(x)).map(([, print]) => print.size));
      const files = new Set(Object.entries(prints.files).filter(([rel]) => isShut(rel)).map(([, print]) => fileOf(print.stamp)).filter(Boolean));
      const others = all.names.filter((rel) => !closedNames.has(rel) || !seen.has(rel));
      const awayFiles = new Set([...prints.away.keys()].map((key) => awayOf(key)[1])), places = placesLeft();
      for (const file of awayFiles) files.add(file);
      /** What an open note was called that only got another name: it is the same file, and holds what it held. '' for any other. */
      const wasCalled = (print) => {
        const from = wasAt.get(fileOf(print.stamp)), was = known.get(from);
        if (!was || prints.files[from] || isShut(from)) return '';
        const isAsItWas = was.hash ? same(was, print) : lookOf(was.stamp) === lookOf(print.stamp) && !words.has(wordsOf(print));
        return isAsItWas ? from : '';
      };
      // Written in and then moved: what it holds by now is private too, also where it was copied to.
      await each(others.filter((rel) => !isUntouched(rel) && files.has(fileOf(stamps.get(rel)))), async (rel) => { if (await read(rel)) { remember(held.get(rel)); if (prints.rest) sizes.add(held.get(rel).size); } });
      come = (await each(others, async (rel) => {
        const isNew = !seen.has(rel), stamp = stamps.get(rel);
        if (!isNew && !places.has(rel) && (isUntouched(rel) || (stamp && !sizes.has(sizeOf(stamp)) && !files.has(fileOf(stamp))))) return null;
        const print = await read(rel);
        if (!print) unread.add(rel);
        // What holds what it held stays as it was, also when a private one holds the same.
        const was = known.get(rel);
        return print && !(was?.hash && same(was, print)) && { rel, print, isNew, isPrivate: places.has(rel) || awayFiles.has(fileOf(print.stamp)), was: isNew ? wasCalled(print) : '' };
      })).filter(Boolean);
      keepOld = foldersIn(rules).length > 0 && (await isSharedArchive(archiveDir));
      ({ next, found, opened, moves, copies } = followed(rules, come, all, { ...prints, words }, { keepOld, closed }));
    }
    if (unread.size || ![...held.values()].every(Boolean)) return false;
    next = withoutHidden(next);
    if (next !== asWritten) {
      const beforeSig = await inspectRulesSig(path.resolve(archiveDir)).catch(() => null);
      for (const list of [next.items, next.allow]) list.sort((a, b) => a.ref.localeCompare(b.ref));
      const moveRecords = moves.map(([from, to]) => [from, to, true, { keepOld }]);
      next = await commitRulesDiff(archiveDir, next, { moves: moveRecords, updateMark: false });
      if (beforeSig?.ready) await noteOwnRulesWrite(archiveDir, beforeSig.sig, beforeSig.maxUpdatedMs).catch(() => {});
    }
    access = agentAccess(next);
    const named = lowSet(all.names);
    const files = {};
    const open = {};
    const rest = {};
    // One that is gone may come back under another name, a moment later or whenever it is.
    for (const [rel, print] of Object.entries(prints?.files || {})) {
      if (!named.has(low(rel)) && isShut(rel) && !found.has(rel)) files[rel] = asPrivate(print);
    }
    const own = new Set(next.allow.map((x) => low(x.ref)));
    const closedFolderPrefixes = foldersIn(next).map((f) => `${low(f)}/`);
    const openedSubfolderPrefixes = next.allow
      .filter((x) => x.ref.startsWith(FOLDER))
      .map((x) => low(x.ref.slice(FOLDER.length)))
      .filter((f) => closedFolderPrefixes.some((p) => f.startsWith(p)))
      .map((f) => `${f}/`);
    const isInOpenedSub = (rel) => openedSubfolderPrefixes.length > 0 && openedSubfolderPrefixes.some((p) => low(rel).startsWith(p));
    const others = [];
    await each(all.names, async (rel) => {
      const wasShut = !!prints?.files[rel];
      if (!isShut(rel) && !wasShut && !prints?.open[rel] && !opened.has(rel) && !own.has(low(NOTE + rel)) && !isInOpenedSub(rel)) return others.push(rel);
      // Moved in the middle of this look, what it held is still what it is known by.
      const print = await read(rel) || known.get(rel);
      if (!print?.hash) return;
      if (!isShut(rel)) open[rel] = print;
      else remember(files[rel] = asPrivate(print));
    });
    // What you opened may be read, and so may its copies, unless another private note holds the same.
    const holds = new Set(Object.values(files).map(wordsOf));
    for (const [rel, print] of Object.entries(prints?.files || {})) if (open[rel] && same(open[rel], print) && !holds.has(wordsOf(print))) words.delete(wordsOf(print));
    for (const its of words.keys()) {
      if (words.size <= MANY) break;
      if (!holds.has(its)) words.delete(its);
    }
    // Nor is one waited for any more that is here again, or whose words you opened.
    const away = new Map(prints?.away), wasShutAt = agentAccess(rules);
    for (const [rel, print] of Object.entries(prints?.files || {})) {
      const file = fileOf(print.stamp);
      if (!file || filesNow.has(file)) continue;
      // Another has its name; or its folder has another one, and the rule went along while the note was somewhere else.
      if (isShut(rel) ? files[rel] && !same(files[rel], print) : !wasShutAt(rel).allowed && !found.has(rel)) away.set(`${wordsOf(print)} ${file}`, print.size);
    }
    const yours = new Set(Object.entries(prints?.files || {}).filter(([rel, print]) => open[rel] && same(open[rel], print) && !holds.has(wordsOf(print))).map(([, print]) => wordsOf(print)));
    for (const rel of unread) filesNow.delete(fileOf(stamps.get(rel))); // nobody has seen yet what it is
    for (const key of [...away.keys()]) if (filesNow.has(awayOf(key)[1]) || yours.has(awayOf(key)[0]) || away.size > AWAY) away.delete(key);
    // Of the others, only one that is as long as a private one can be mistaken for it later.
    const sizes = new Set([...words.values(), ...away.values(), ...Object.values(files).map((print) => print.size)]);
    await each(others, async (rel) => {
      const stamp = stamps.get(rel);
      if (unread.has(rel) && prints.rest?.[rel]) rest[rel] = prints.rest[rel]; // as it was, until it can be read
      if (!stamp || unread.has(rel)) return;
      const print = held.get(rel) || (isUntouched(rel) && known.get(rel).hash ? known.get(rel) : sizes.has(sizeOf(stamp)) ? await read(rel) : null);
      rest[rel] = print ? `${print.stamp} ${print.hash}` : stamp;
    });
    const { was = new Map(), foldersWas = new Map() } = prints || {};
    const aliasesWas = new Map();
    for (const { rel, list } of prints?.aliasesWas?.values() || []) mergeAliases(aliasesWas, rel, list);
    for (const [rel, print] of Object.entries(files)) if (print?.aliases?.length) mergeAliases(aliasesWas, rel, print.aliases);
    const at = timeAfter(was, foldersWas);
    const cameWith = likeIn(come.filter((c) => !c.was && (c.isNew || speaks(c.print))), (c) => c.print);
    const seen = lowSet(prints?.seen || []);
    for (const [rel, print] of Object.entries(prints?.files || {})) {
      if (print?.aliases?.length) mergeAliases(aliasesWas, rel, print.aliases);
      if (named.has(low(rel))) continue;
      const to = cameWith(print).map((c) => c.rel);
      if (to.length || seen.has(low(rel))) goes(was, rel, to, at);
      if (to.length && aliasesWas.has(low(rel))) {
        const list = aliasesWas.get(low(rel)).list;
        for (const toRel of to) mergeAliases(aliasesWas, toRel, list);
      }
    }
    for (const [from, to] of moves) {
      for (const [key, { rel, list }] of [...aliasesWas]) {
        if (key.startsWith(`${low(from)}/`)) mergeAliases(aliasesWas, [to, ...after(rel, from)].join('/'), list);
      }
    }
    // One that was deleted, or changed too, went with its folder nevertheless.
    goAlong(was, endsOf(was).filter((rel) => !named.has(low(rel))), moves, at);
    goAlong(foldersWas, new Set([...foldersIn(rules), ...endsOf(foldersWas)]), moves, at);
    // The app writes down a name before it moves a note, and its rule comes last: so one that is on its way is kept.
    const dirs = lowSet(all.folders);
    const isOnItsWay = ([rel, since], there) => at - since < 60_000 && !there.has(low(rel));
    for (const one of was.values()) if (named.has(low(one.rel))) one.to = one.to.filter(([to]) => to); // it is back, or another is there
    const isOver = ({ rel, to }) => !to.length || !cameOf(was, rel).some((end) => isShut(end[0]) || isOnItsWay(end, named));
    const isOpen = ({ rel }) => cameOf(foldersWas, rel).every((end) => access(end[0], { isFolder: true }).allowed && !isOnItsWay(end, dirs));
    for (const x of [...was.values()].filter(isOver)) was.delete(low(x.rel));
    for (const x of [...foldersWas.values()].filter(isOpen)) foldersWas.delete(low(x.rel));
    for (const [key, { rel }] of [...aliasesWas]) {
      if (!isShut(rel) && !was.has(key)) aliasesWas.delete(key);
    }
    // A folder that is on its way is known until its rule goes.
    const withRule = lowSet(foldersIn(next));
    const dirsNow = Object.fromEntries([...Object.entries(prints?.dirs || {}).filter(([file]) => !dirsAt.has(file)), ...dirsAt].filter(([, rel]) => withRule.has(low(rel))));
    // A later reading must start from the last completed set.
    if (![...held.values()].every(Boolean)) return false;
    const now = asJson({ files, open, rest, words, seen: all.names, folders: all.folders, was, foldersWas, rules: saidBy(next), dirs: dirsNow, away, copies, aliasesWas });
    if (!prints || JSON.stringify(now) !== before) await atomicWriteJson(cache, now);
    return true;
  });
}

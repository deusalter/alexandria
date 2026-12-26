// Keeps private notes private when another program gives them, or their folder, another name. A file says nothing of
// its old name, but it still holds the same words: so what every private note held is remembered, and what it and its
// folder were called before: open pages may still link to that name. This is a cache in `.alexandria/`; without it a
// rule only knows the name it was given.
import crypto from 'node:crypto';
import { statSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson, readJsonIfExists, safeResolve, todayIso } from '../fs-atomic.mjs';
import { withArchiveLock } from '../memory/lock.mjs';
import { isSyncTempFile } from '../sync/names.mjs';
import { rulesChanged } from '../memory/rules-changed.mjs';
import { agentAccess, closedWhereItIs, copiesLeft, movedRules, readPrivacyDoc, SCOPES, withoutHidden } from './privacy.mjs';
import { openedName, restOf, sameName } from './same-name.mjs';

const RULES = ['privacy', 'exclusions.json'];
const CACHE = ['.alexandria', 'note-prints.json'];
const SHORT = 64; // bytes; many notes that are this short hold the same, like "# Untitled"
const LONG = 4 * 1024 * 1024; // bytes; of a longer file, a film for example, only the beginning is read
const SETTLE_MS = 80; // what another program does at once is told in several pieces
const GATHER_MS = 1000; // and at most so long while much is coming, as when thousands of notes move in
const LATELY_MS = 24 * 3600 * 1000; // two notes that change places by way of another folder are not there at once
const RETRY_MS = 1000; // then twice as long each time, up to a minute
const NOTE = 'note:';
const FOLDER = 'note-folder:';

const low = sameName;
/** Of a path in `folder`, what comes after that folder: by its parts, as two spellings of one name are not as long as each other. */
const after = (rel, folder) => rel.split('/').slice(folder.split('/').length);
const isAbout = (rules) => rules.items.some((x) => x.ref.startsWith(NOTE) || x.ref.startsWith(FOLDER) || SCOPES.includes(x.ref));
const foldersIn = (rules) => rules.items.filter((x) => x.ref.startsWith(FOLDER)).map((x) => x.ref.slice(FOLDER.length)).filter((folder) => folder !== '.');
const lowSet = (list) => new Set(list.map(low));
const hash = (what) => crypto.createHash('sha256').update(what).digest('hex');
const same = (a, b) => a.size === b.size && a.hash === b.hash;

/** Every file and folder among the notes. Agents can be given any of them by its name, not only those the index knows. */
export async function filesOf(archiveDir) {
  const names = [];
  const folders = [];
  const walk = async (dir, rel) => {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    await Promise.all(entries.map(async (e) => {
      if (e.name.startsWith('.') || isSyncTempFile(e.name)) return;
      const its = rel ? `${rel}/${e.name}` : e.name;
      if (e.isFile()) names.push(its);
      if (!e.isDirectory()) return;
      folders.push(its);
      await walk(path.join(dir, e.name), its);
    }));
  };
  await walk(safeResolve(archiveDir, 'memory', 'notes'), '');
  return { names: names.sort(), folders: folders.sort() };
}

/** What the rules about notes are learnt from, as it is now: another word when a note came, went, has another name, or that of another, and when one was written in. Null without such rules. */
export async function notesNow(archiveDir) {
  const rules = await readPrivacyDoc(archiveDir);
  if (!isAbout(rules)) return null;
  const all = await filesOf(archiveDir);
  const its = await each(all.names, async (rel) => Object.values(await stampOf(archiveDir, rel) || {}));
  const top = safeResolve(archiveDir, 'memory', 'notes');
  const times = ['', ...all.folders].map((rel) => statSync(path.join(top, rel), { throwIfNoEntry: false })?.mtimeMs); // of two that changed places, the names are the same
  return hash(JSON.stringify([saidBy(rules), all, times, its]));
}

/**
 * As of the last time, or null: `{ files, open, seen, folders, was, foldersWas, rules, dirs, lately, at }`. `files` are the private
 * notes and `open` those of them that you opened since, or that were the same as a private one from the start, each `{ path: { size, time, file, hash } }`; `seen` and `folders` are
 * the paths of all. `was` and `foldersWas` are the paths that private notes and folders had, `{ path: [[the next one, or ''
 * when it was deleted, when]] }`: read as a `Map` by the path in small letters, `{ rel, to }`. `rules` says which rules it
 * was learnt with, `at` when; `dirs` which folder is at each path. `lately`, when there are any: what private notes held until they went or another file took their
 * place, for a day.
 */
async function readPrints(archiveDir) {
  const raw = await readCache(archiveDir);
  const is = (x) => x && typeof x === 'object';
  if (!(is(raw) && is(raw.files) && is(raw.open) && Array.isArray(raw.seen) && Array.isArray(raw.folders))) return null;
  const paths = (list) => list.filter((x) => typeof x === 'string'), prints = (its) => Object.fromEntries(Object.entries(its).filter(([, x]) => is(x)));
  return { ...raw, files: prints(raw.files), open: prints(raw.open), seen: paths(raw.seen), folders: paths(raw.folders), was: waysOf(raw.was), foldersWas: waysOf(raw.foldersWas), dirs: is(raw.dirs) ? raw.dirs : {}, lately: Array.isArray(raw.lately) ? raw.lately.filter(is) : [], at: Number.isFinite(raw.at) ? raw.at : undefined };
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
const asJson = ({ files, open, seen, folders, was, foldersWas, rules, dirs, lately, at }) => {
  const plain = (ways) => Object.fromEntries([...ways.values()].map(({ rel, to }) => [rel, to]));
  return { files, open, seen, folders, was: plain(was), foldersWas: plain(foldersWas), rules, dirs, ...(lately?.length ? { lately } : {}), at };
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
  if (!prints) return { former: [], folders: [], last: [] };
  const here = lowSet(prints.seen), dirs = lowSet(prints.folders);
  return {
    former: [...prints.was.values()].map(({ rel, to }) => ({ was: rel, now: cameOf(prints.was, rel).map(([end]) => end), here: here.has(low(rel)), at: to.at(-1)[1] })),
    folders: [...prints.foldersWas.values()].map(({ rel, to }) => ({ was: rel, here: dirs.has(low(rel)), at: to.at(-1)[1] })),
    last: Object.keys(prints.files),
  };
}

/** The same by reference, for what was written down before: `get('note:…' or 'note-folder:…')` is `{ here, at }`, however the name is written. */
export async function formerRefs(archiveDir) {
  const { former, folders } = await formerNames(archiveDir);
  const all = new Map([...former.map((x) => [low(NOTE + x.was), x]), ...folders.map((x) => [low(FOLDER + x.was), x])]);
  return { size: all.size, get: (ref) => all.get(low(ref)) };
}

/** The size of a note, when it was last written, which file it is, and since when it is there as it is (which only a copy on Windows can say otherwise: it has all times of the first). */
const stamped = (st) => ({ size: st.size, time: st.mtimeMs, file: st.ino, since: st.ctimeMs });
/** The same, or null when it is gone. */
const stampOf = (archiveDir, rel) => fs.stat(safeResolve(archiveDir, 'memory', 'notes', rel)).then(stamped, () => null);
/** Whether it is the file it was at `lastAt`, and nothing was done to it since. */
const asItWas = (stamp, print, lastAt) => stamp.size === print.size && stamp.time === print.time && stamp.file === print.file && stamp.since < lastAt;

/** What a note holds. One that is as it was at `lastAt` is not read again. */
async function printOf(archiveDir, rel, known = null, lastAt = 0) {
  try {
    const file = safeResolve(archiveDir, 'memory', 'notes', rel);
    const st = await fs.stat(file);
    const now = stamped(st);
    if (known && asItWas(now, known, lastAt)) return known;
    const print = (what) => ({ size: now.size, time: now.time, file: now.file, hash: hash(what) });
    if (st.size <= LONG) return print(await fs.readFile(file));
    const handle = await fs.open(file);
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(65536), 0, 65536, 0);
      return print(buffer.subarray(0, bytesRead));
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
  for (let i = 0; i < list.length; i += 32) out.push(...await Promise.all(list.slice(i, i + 32).map(fn)));
  return out;
}

/** Which of the names there were are gone. One that is only spelled another way now is not. */
function goneSince(before, now) {
  const here = new Set(now), known = new Set(before);
  const came = new Set(now.filter((x) => !known.has(x)).map(sameName));
  return (name) => !here.has(name) && !came.has(sameName(name));
}

/** The folder that `folder` became when its note `from` is now at `to`, or null when that note went alone. */
function folderNow(folder, from, to) {
  const rest = `/${restOf(from, folder)}`;
  return sameName(to).endsWith(sameName(rest)) ? to.split('/').slice(0, 1 - rest.split('/').length).join('/') || null : null;
}

/**
 * The rules once more, after notes came and went: a note that came with the words of a private one is private.
 * - When that one is gone, it was given another name, and its rule goes along: that for the note, or that for its
 *   folder when the folder is gone as well and the new one was not there before.
 * - When it is still there, the new one is a copy, and has a rule of its own.
 * - When a private one is gone and nothing has its words, one that came at the same moment, in its folder or with its
 *   name, may be it with other words.
 * - When it is still there and holds something else, the words may have changed places with those of an open one, or gone
 *   over it: then both are private. So are two folders that changed places, with what comes into them later.
 * One page too many stays private, rather than one too few. But what you opened stays open, also under another name, for as
 * long as it holds what it held.
 * `come` are the notes that are new, or may hold now what a private one held: `{ rel, print, isNew, from }`. `from` are the
 * private ones it changed places with, `isLately` says that one held it until lately. `left` are the private ones that are gone or hold something else.
 */
function followed(rules, come, { names, folders }, prints, left) {
  let next = rules;
  const here = new Set(names.map(sameName));
  const dirs = new Set(folders.map(sameName));
  const dirsBefore = new Set(prints.folders.map(sameName));
  const seen = new Set(prints.seen.map(sameName));
  const gone = goneSince(prints.seen, names), dirGone = goneSince(prints.folders, folders);
  const asSpelled = groupsOf(prints.folders, sameName);
  const before = agentAccess(rules);
  const shut = Object.keys(prints.files).filter((rel) => !before(rel).allowed);
  const opened = new Set(); // new names of what you opened; when a private one with the same words went too, nobody can say
  for (const [was, print] of Object.entries(prints.open)) {
    const doubt = shut.some((rel) => gone(rel) && same(prints.files[rel], print));
    const now = gone(was) && !doubt && come.find((c) => c.isNew && !opened.has(c.rel) && same(c.print, print));
    if (now) opened.add(now.rel);
  }
  const found = new Set();
  const newWith = groupsOf(come.filter((c) => c.isNew), (c) => c.print.hash);

  // Folders first: what is not known by its words, because it was changed too, is private with the others.
  const goneFolders = foldersIn(rules).flatMap((folder) => asSpelled.get(low(folder)) || [folder]).filter(dirGone)
    .sort((a, b) => a.split('/').length - b.split('/').length);
  const moves = new Map(); // one line for each -> [from, to]
  for (const from of goneFolders.length ? shut.filter(gone) : []) {
    const its = goneFolders.filter((folder) => sameName(from).startsWith(`${sameName(folder)}/`));
    for (const { rel } of its.length ? newWith.get(prints.files[from].hash) || [] : []) {
      for (const folder of its) {
        const to = folderNow(folder, from, rel);
        if (!to || !dirs.has(sameName(to)) || dirsBefore.has(sameName(to))) continue;
        found.add(from);
        if (moves.has(`${folder}\n${to}`)) continue;
        moves.set(`${folder}\n${to}`, [folder, to]);
        // One that went along with the folder around it has its new name already.
        const moved = movedRules(next, folder, to, true, dirs.has(sameName(folder)));
        if (moved.items !== next.items) next = { ...next, ...closedWhereItIs(moved, folder, to) };
      }
    }
  }

  let asked = { rules: null, access: null };
  const mark = (rel, from, isOther = false) => {
    if (asked.rules !== next) asked = { rules: next, access: agentAccess(next) };
    const access = asked.access(rel);
    const isIts = (x) => sameName(x || '') === sameName(NOTE + rel);
    if (!access.allowed || (!isOther && isIts(access.matchedRule))) return;
    if (isOther) next = { ...next, allow: next.allow.filter((x) => !isIts(x.ref)) }; // that was for what it held before
    const its = from && next.items.find((x) => sameName(x.ref) === sameName(NOTE + from));
    const items = [...next.items.filter((x) => x !== its || here.has(sameName(from))), { kind: 'linked-note', added: todayIso(), ...its, ref: NOTE + rel, label: rel }];
    next = { ...next, items: its ? [...items, ...copiesLeft({ ...next, items }, from, names)] : items };
  };
  const byHash = groupsOf(shut, (rel) => prints.files[rel].hash);
  const unknown = [];
  const wasAt = new Map(); // where the words were that left their place
  for (const { rel, print, isNew, isLately, from: places = [] } of come) {
    if (opened.has(rel)) continue;
    const like = (byHash.get(print.hash) || []).filter((from) => places.includes(from) || (gone(from) ? isNew || print.size >= SHORT : isNew && print.size >= SHORT));
    if (!like.length && isLately) mark(rel, null, !isNew);
    else if (!like.length && isNew) unknown.push(rel);
    if (!like.length) continue;
    const went = like.filter(gone);
    for (const from of went) found.add(from);
    wasAt.set(rel, like.filter((from) => left.has(from)));
    mark(rel, like.length === 1 ? went[0] : null, !isNew);
  }
  const under = (list, folder) => list.filter((rel) => sameName(rel).startsWith(`${sameName(folder)}/`));
  for (const x of !wasAt.size ? [] : rules.items.filter((x) => x.ref.startsWith(FOLDER) && dirs.has(sameName(x.ref.slice(FOLDER.length))))) {
    const folder = x.ref.slice(FOLDER.length);
    if (!under(names, folder).length || !under(shut, folder).every((rel) => left.has(rel))) continue;
    const placesOf = (rel) => (wasAt.get(rel) || []).filter((from) => under([from], folder).length).map((from) => folderNow(folder, from, rel)).filter(Boolean);
    for (const to of new Set([...wasAt.keys()].flatMap(placesOf))) {
      const ref = FOLDER + to;
      if (sameName(to) === sameName(folder) || !agentAccess(next)(to, { isFolder: true }).allowed || !under(names, to).every((rel) => placesOf(rel).includes(to))) continue;
      next = { ...next, items: [...next.items, { ...x, ref, label: to }], allow: next.allow.filter((y) => sameName(y.ref) !== sameName(ref)) };
    }
  }
  const lost = shut.filter((from) => gone(from) && !found.has(from) && seen.has(sameName(from)));
  const dirOf = (rel) => sameName(path.posix.dirname(rel)), nameOf = (rel) => sameName(path.posix.basename(rel));
  const lostDirs = new Set(lost.map(dirOf));
  const lostNames = new Set(lost.map(nameOf));
  for (const rel of unknown) if (lostDirs.has(dirOf(rel)) || lostNames.has(nameOf(rel))) mark(rel, null);
  return { next, found, opened, moves: [...moves.values()] };
}

/**
 * The app itself gives a note or folder another name, and takes its rules along: only the names it had are kept. Called before
 * the move; what it answers is called when the rules have moved too. Whoever learnt in between saw the new name without its
 * rule, or the rule without its note, and let go of what was known.
 */
export async function movedInApp(archiveDir, from, to, isFolder) {
  // What was closed or written a moment ago is learnt first.
  const known = await readPrints(archiveDir).catch(() => null), said = await readPrivacyDoc(archiveDir);
  if (isAbout(said) && known?.rules !== saidBy(said)) await learnNoteRules(archiveDir).catch(() => {});
  const names = await withArchiveLock(archiveDir, 'privacy', async () => {
    const prints = await readPrints(archiveDir);
    if (!prints) return null;
    const rules = await readPrivacyDoc(archiveDir);
    // The name goes along however it is written, but of two files side by side only the one that was moved.
    const goesTo = (name) => (rel) => (name(rel) === name(from) ? to : isFolder && name(rel).startsWith(`${name(from)}/`) ? `${to}/${restOf(rel, from)}` : null);
    const now = goesTo(low), nowThis = goesTo(openedName);
    const moved = (list) => Object.fromEntries(Object.entries(list).map(([rel, print]) => [nowThis(rel) || rel, print]));
    const { was, foldersWas } = prints, at = timeAfter(was, foldersWas);
    // An open page may be where a private one was last: that one does not go along.
    const seen = lowSet(prints.seen), dirs = lowSet(prints.folders), shut = agentAccess(rules);
    const notes = [...new Set([...Object.keys(prints.files), ...endsOf(was).filter((rel) => !seen.has(low(rel))), ...(!isFolder && !shut(from).allowed ? [from] : [])])].filter((rel) => now(rel));
    const folders = isFolder ? [...new Set([...foldersIn(rules), ...endsOf(foldersWas).filter((rel) => !dirs.has(low(rel)) || !shut(rel, { isFolder: true }).allowed)])].filter((rel) => now(rel)) : [];
    goAlong(was, notes, [[from, to]], at);
    goAlong(foldersWas, folders, [[from, to]], at);
    const next = (list) => [...new Set(list.map((rel) => nowThis(rel) || rel))];
    await atomicWriteJson(safeResolve(archiveDir, ...CACHE), asJson({ ...prints, files: moved(prints.files), open: moved(prints.open), seen: next(prints.seen), folders: next(prints.folders) }));
    // Every way that leads to where it is now.
    const isNew = lowSet([...notes, ...folders].map((rel) => now(rel)));
    const along = (list) => Object.entries(moved(list)).filter(([rel]) => low(rel) === low(to) || low(rel).startsWith(`${low(to)}/`));
    return { at, now, ways: [was, foldersWas].map((ways) => [...ways].filter(([, { rel }]) => cameOf(ways, rel).some(([end]) => isNew.has(low(end))))), files: along(prints.files), open: along(prints.open), moved, next };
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
      // And what its notes held: by that they are known when another program moves them on.
      const files = names.moved(prints.files), open = names.moved(prints.open);
      for (const [rel, print] of names.files) { files[rel] ||= open[rel] || print; delete open[rel]; }
      for (const [rel, print] of names.open) if (!files[rel]) open[rel] ||= print;
      const next = asJson({ ...prints, files, open, seen: names.next(prints.seen), folders: names.next(prints.folders) });
      if (JSON.stringify(next) !== kept) await atomicWriteJson(safeResolve(archiveDir, ...CACHE), next);
    }).catch(() => {});
  };
}

/** Lets the rules about notes follow them now, and again whenever a note or a rule changes. `await stop()` ends it. */
export function followNoteRules(archiveDir, index) {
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
  const onRules = (dir) => { if (path.resolve(dir) === path.resolve(archiveDir)) ofRules(); };
  rulesChanged.on('change', onRules);
  learn();
  return {
    async stop() {
      stopped = true;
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
  const look = async (more) => {
    const asWritten = await readPrivacyDoc(archiveDir);
    const rules = withoutHidden(asWritten);
    const all = await filesOf(archiveDir);
    const here = new Set(all.names);
    const prints = await readPrints(archiveDir);
    const before = prints && JSON.stringify({ ...asJson(prints), at: 0 });
    const gone = goneSince(prints?.seen || [], all.names);
    // One that is only spelled another way now did not come, and is what it was.
    const seenOnce = new Set(prints?.seen), spelledElse = new Set((prints?.seen || []).filter((rel) => !here.has(rel)).map(sameName));
    const came = (rel) => !seenOnce.has(rel) && !spelledElse.has(sameName(rel));
    const stampsOf = (list) => each(list, async (rel) => [rel, await stampOf(archiveDir, rel)]);
    const stamps = new Map(await stampsOf(prints ? all.names.filter((rel) => !came(rel)) : all.names)); // what came is read anyway
    const fileAt = Object.fromEntries((await stampsOf(all.folders)).map(([rel, stamp]) => [rel, stamp?.file]));
    const others = all.folders.filter((rel) => prints?.dirs[rel] && prints.dirs[rel] !== fileAt[rel]).map((rel) => `${rel}/`); // another folder is there now: what is in it was not touched itself
    let next = rules;
    let found = new Set();
    let opened = new Set();
    let come = [];
    let moves = [];
    const unread = new Set();
    const begun = Date.now(), lastAt = Math.min(begun, prints?.at ?? (prints && (await fs.stat(cache).catch(() => null))?.mtimeMs) ?? 0);
    // The clock of the files is a little behind. But what was looked at the last time is not new again.
    const learntAt = Math.max(lastAt, begun - (prints ? 20 : 0));
    const yours = Object.values(prints?.open || {}); // what you opened since is not private any more
    const lately = (prints?.lately || []).filter((x) => Date.now() - x.at < LATELY_MS && !yours.some((y) => same(x, y)));
    // The same words in two files are two: where one of them goes is told by its time.
    const remember = (print) => { if (print.size >= SHORT && !yours.some((x) => same(x, print)) && !lately.some((x) => same(x, print) && x.time === print.time)) lately.push({ ...print, at: Date.now() }); };
    if (prints) {
      const known = { ...prints.files, ...prints.open };
      const knownBefore = new Map(Object.entries(known).map(([rel, print]) => [sameName(rel), print]));
      const access = agentAccess(rules);
      // One, or a copy of it, can also have been laid over a note that was there already, or have changed places with it.
      const anyGone = prints.seen.some((rel) => !prints.files[rel] && gone(rel));
      const held = await each(Object.entries(prints.files), async ([rel, print]) => {
        if (!here.has(rel)) {
          remember(print);
          return { rel, print, isLeft: true, isGone: gone(rel) };
        }
        const stamp = stamps.get(rel);
        const now = await printOf(archiveDir, rel, print, lastAt);
        if (now && same(now, print)) {
          if (print.file && now.file !== print.file) remember(print); // a copy took its place
          return { rel, print };
        }
        // Written in, or another file: that was not there before, or has an older time than its place here, or an open one is gone.
        if (!seenOnce.has(rel) || stamp?.since - stamp?.time > 2000 || anyGone) remember(print);
        return { rel, print, isLeft: true };
      });
      const bySize = groupsOf([...held, ...lately.map((print) => ({ rel: null, print, isLeft: true }))], (x) => x.print.size);
      come = (await each(all.names, async (rel) => {
        const isNew = came(rel);
        const was = isNew ? null : known[rel] || knownBefore.get(sameName(rel));
        let its = [];
        if (!isNew) {
          if (!bySize.size || !access(rel).allowed) return null;
          const stamp = stamps.get(rel);
          its = bySize.get(stamp?.size) || [];
          if (!its.length) return null;
          // Notes can hold the same from the start. The words came here from another only if this one was touched since, or has the time of that one.
          const isTouched = stamp.since >= lastAt || others.some((folder) => rel.startsWith(folder));
          its = its.filter((x) => (stamp.time === x.print.time || isTouched ? x.isLeft || x.print.size >= SHORT : x.isGone && x.print.size >= SHORT));
          if (!its.length) return null;
        }
        const print = await printOf(archiveDir, rel);
        if (!print) unread.add(rel);
        if (!isNew && print && was && same(print, was)) return null;
        return print && { rel, print, isNew, isLately: lately.some((x) => same(x, print)), from: its.filter((x) => x.rel && same(x.print, print)).map((x) => x.rel) };
      })).filter(Boolean);
      ({ next, found, opened, moves } = followed(rules, come, all, prints, new Set(held.filter((x) => x.isLeft).map((x) => x.rel))));
      // Files were on their way while they were read: what is said of them now is of no moment they were ever in.
      if (more && next !== rules && JSON.stringify(await filesOf(archiveDir)) !== JSON.stringify(all)) return look(more - 1);
    }
    next = withoutHidden(next);
    if (next !== asWritten) {
      for (const list of [next.items, next.allow]) list.sort((a, b) => a.ref.localeCompare(b.ref));
      await atomicWriteJson(safeResolve(archiveDir, ...RULES), next);
    }
    const access = agentAccess(next);
    const isShut = (rel) => !access(rel).allowed;
    const named = lowSet(all.names);
    const files = {};
    const open = {};
    // One that is gone may come back under another name a moment later. A short one is not waited for.
    for (const [rel, print] of Object.entries(prints?.files || {})) {
      if (gone(rel) && isShut(rel) && !found.has(rel) && print.size >= SHORT) files[rel] = print;
    }
    const known = { ...prints?.open, ...prints?.files };
    const knownNow = new Set(Object.keys(known).map(sameName));
    const own = new Set(next.allow.map((x) => sameName(x.ref)));
    const held = await each(all.names, async (rel) => {
      const shut = isShut(rel);
      if (!shut && !knownNow.has(sameName(rel)) && !opened.has(rel) && !own.has(sameName(NOTE + rel))) return null;
      // It may have got another name since the names were read: then what it held is still what it is known by.
      const print = await printOf(archiveDir, rel, known[rel], lastAt) || known[rel];
      return print && { rel, print, shut };
    });
    for (const { rel, print, shut } of held.filter(Boolean)) (shut ? files : open)[rel] = print;
    // An open one can be the same as a private one, also in its time, because that is a copy of it: it was not laid there.
    const copied = groupsOf(Object.values(files).filter((x) => x.size >= SHORT), (x) => `${x.size} ${x.time}`);
    for (const [rel, stamp] of stamps) {
      const its = !open[rel] && !files[rel] && copied.get(`${stamp?.size} ${stamp?.time}`);
      const print = its && await printOf(archiveDir, rel);
      if (print && its.some((x) => same(x, print))) open[rel] = print;
    }
    const { was = new Map(), foldersWas = new Map() } = prints || {};
    const at = timeAfter(was, foldersWas);
    const newWith = groupsOf(come.filter((c) => c.isNew || c.print.size >= SHORT), (c) => c.print.hash);
    const seen = lowSet(prints?.seen || []);
    for (const [rel, print] of Object.entries(prints?.files || {})) {
      if (named.has(low(rel))) continue;
      const to = newWith.get(print.hash)?.map((c) => c.rel) || [];
      if (to.length || seen.has(low(rel))) goes(was, rel, to, at);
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
    // One that could not be read counts as new the next time.
    const now = asJson({ files, open, seen: all.names.filter((rel) => !unread.has(rel)), folders: all.folders, was, foldersWas, rules: saidBy(next), dirs: fileAt, lately, at: learntAt });
    if (!prints || JSON.stringify({ ...now, at: 0 }) !== before) await atomicWriteJson(cache, now);
    return !unread.size;
  };
  return withArchiveLock(archiveDir, 'privacy', () => look(3));
}

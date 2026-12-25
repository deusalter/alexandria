// Keeps private notes private when another program gives them, or their folder, another name. A file says nothing of
// its old name, but it still holds the same words: so what every note held that is private by a rule for itself or
// for a folder is remembered. This is a cache in `.alexandria/`; without it a rule only knows the name it was given.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson, readJsonIfExists, safeResolve, todayIso } from '../fs-atomic.mjs';
import { withArchiveLock } from '../memory/lock.mjs';
import { isSyncTempFile } from '../sync/names.mjs';
import { rulesChanged } from '../memory/rules-changed.mjs';
import { agentAccess, closedWhereItIs, copiesLeft, movedRules, readPrivacyDoc, withoutHidden } from './privacy.mjs';
import { openedName, restOf, sameName } from './same-name.mjs';

const RULES = ['privacy', 'exclusions.json'];
const CACHE = ['.alexandria', 'note-prints.json'];
const SHORT = 64; // bytes; many notes that are this short hold the same, like "# Untitled"
const LONG = 4 * 1024 * 1024; // bytes; of a longer file, a film for example, only the beginning is read
const SETTLE_MS = 80; // what another program does at once is told in several pieces
const FORMER_MS = 24 * 3600 * 1000; // two notes that change places by way of another folder are not there at once
const RETRY_MS = 1000; // then twice as long each time, up to a minute
const NOTE = 'note:';
const FOLDER = 'note-folder:';

const isAbout = (rules) => rules.items.some((x) => x.ref.startsWith(NOTE) || x.ref.startsWith(FOLDER));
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

/** What the rules about notes are learnt from, as it is now: another word when a note came, went or has another name, and when one was written in. Null without such rules. */
export async function notesNow(archiveDir) {
  const rules = await readPrivacyDoc(archiveDir);
  if (!isAbout(rules)) return null;
  const all = await filesOf(archiveDir);
  const its = await each(all.names, async (rel) => { const now = await stampOf(archiveDir, rel); return now && [now.size, now.time, now.since]; });
  return hash(JSON.stringify([rules.items, rules.allow, all, its]));
}

/**
 * As of the last time, or null: `{ files, open, seen, folders, at }`. `files` are the private notes and `open` those of
 * them that you opened since, each `{ path: { size, time, file, hash } }`; `seen` and `folders` are the paths of all, `at` is
 * when that was. `former`, when there are any: what private notes held until they went or another file took their place, for a day.
 */
async function readPrints(archiveDir) {
  const raw = await readJsonIfExists(safeResolve(archiveDir, ...CACHE), null).catch(() => null);
  const is = (x) => x && typeof x === 'object';
  return is(raw) && is(raw.files) && is(raw.open) && Array.isArray(raw.seen) && Array.isArray(raw.folders) ? raw : null;
}

/** The size of a note, when it was last written, which file it is, and since when it is there as it is (which no program can say otherwise). */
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
 * private ones it changed places with, `isFormer` says that one held it until lately. `left` are the private ones that are gone or hold something else.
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
  const goneFolders = rules.items.filter((x) => x.ref.startsWith(FOLDER)).map((x) => x.ref.slice(FOLDER.length))
    .flatMap((folder) => asSpelled.get(sameName(folder)) || [folder]).filter((folder) => folder !== '.' && dirGone(folder))
    .sort((a, b) => a.split('/').length - b.split('/').length);
  const moves = new Set();
  for (const from of goneFolders.length ? shut.filter(gone) : []) {
    const its = goneFolders.filter((folder) => sameName(from).startsWith(`${sameName(folder)}/`));
    for (const { rel } of its.length ? newWith.get(prints.files[from].hash) || [] : []) {
      for (const folder of its) {
        const to = folderNow(folder, from, rel);
        if (!to || !dirs.has(sameName(to)) || dirsBefore.has(sameName(to))) continue;
        found.add(from);
        if (moves.has(`${folder}\n${to}`)) continue;
        moves.add(`${folder}\n${to}`);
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
  for (const { rel, print, isNew, isFormer, from: places = [] } of come) {
    if (opened.has(rel)) continue;
    const like = (byHash.get(print.hash) || []).filter((from) => places.includes(from) || (gone(from) ? isNew || print.size >= SHORT : isNew && print.size >= SHORT));
    if (!like.length && isFormer) mark(rel, null, !isNew);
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
  return { next, found, opened };
}

/** The app itself gives a note or folder another name, and takes its rules along: then there is nothing to follow. */
export async function movedInApp(archiveDir, from, to, isFolder) {
  await withArchiveLock(archiveDir, 'privacy', async () => {
    const prints = await readPrints(archiveDir);
    if (!prints) return;
    const now = (rel) => (openedName(rel) === openedName(from) ? to : isFolder && openedName(rel).startsWith(`${openedName(from)}/`) ? `${to}/${restOf(rel, from)}` : null);
    const without = (list) => Object.fromEntries(Object.entries(list).filter(([rel]) => !now(rel)));
    const also = (list) => [...new Set([...list, ...list.map(now).filter(Boolean)])];
    await atomicWriteJson(safeResolve(archiveDir, ...CACHE), { ...prints, files: without(prints.files), open: without(prints.open), seen: also(prints.seen), folders: also(prints.folders) });
  }).catch(() => {});
}

/** Lets the rules about notes follow them now, and again whenever a note or a rule changes. `await stop()` ends it. */
export function followNoteRules(archiveDir, index) {
  let running = null;
  let again = false;
  let soon = null;
  let retry = null;
  let wait = RETRY_MS;
  const learn = () => {
    soon = null;
    again = true;
    running ||= (async () => {
      let whole = true;
      while (again) {
        again = false;
        whole = await learnNoteRules(archiveDir).catch(() => false);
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
  const later = () => { soon ||= setTimeout(learn, SETTLE_MS); };
  const onChange = (event) => {
    if ((event?.changes || []).some((c) => c.kind === 'note-doc')) later();
  };
  index.on('change', onChange);
  index.on('notes-or-rules', later);
  const onRules = (dir) => { if (path.resolve(dir) === path.resolve(archiveDir)) later(); };
  rulesChanged.on('change', onRules);
  learn();
  return {
    async stop() {
      stopped = true;
      clearTimeout(soon);
      clearTimeout(retry);
      index.off('change', onChange);
      index.off('notes-or-rules', later);
      rulesChanged.off('change', onRules);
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
  return withArchiveLock(archiveDir, 'privacy', async () => {
    const asWritten = await readPrivacyDoc(archiveDir);
    const rules = withoutHidden(asWritten);
    const all = await filesOf(archiveDir);
    const here = new Set(all.names);
    const prints = await readPrints(archiveDir);
    const gone = goneSince(prints?.seen || [], all.names);
    let next = rules;
    let found = new Set();
    let opened = new Set();
    const unread = new Set();
    const { at: atBefore, ...before } = prints || {};
    const lastAt = atBefore ?? (await fs.stat(cache).catch(() => null))?.mtimeMs ?? 0;
    // The clock of the files is a little behind. The first time nothing went before that could be missed.
    const at = Date.now() - (prints ? 20 : 0);
    const yours = Object.values(prints?.open || {}); // what you opened since is not private any more
    const former = (Array.isArray(prints?.former) ? prints.former : []).filter((x) => Date.now() - x?.at < FORMER_MS && !yours.some((y) => same(x, y)));
    const remember = (print) => { if (print.size >= SHORT && ![...former, ...yours].some((x) => same(x, print))) former.push({ ...print, at: Date.now() }); };
    if (prints) {
      const seen = new Set(prints.seen);
      // One that is only spelled another way now did not come, and is what it was.
      const spelledElse = new Set(prints.seen.filter((rel) => !here.has(rel)).map(sameName));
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
        const stamp = await stampOf(archiveDir, rel);
        const now = await printOf(archiveDir, rel, print, lastAt);
        if (now && same(now, print)) return { rel, print };
        // Written in, or another file: that was not there before, or has an older time than its place here, or an open one is gone.
        if (!seen.has(rel) || stamp?.since - stamp?.time > 2000 || anyGone) remember(print);
        return { rel, print, isLeft: true };
      });
      const bySize = groupsOf([...held, ...former.map((print) => ({ rel: null, print, isLeft: true }))], (x) => x.print.size);
      const come = await each(all.names, async (rel) => {
        const isNew = !seen.has(rel) && !spelledElse.has(sameName(rel));
        const was = isNew ? null : known[rel] || knownBefore.get(sameName(rel));
        let its = [];
        if (!isNew) {
          if (!bySize.size || !access(rel).allowed) return null;
          const stamp = await stampOf(archiveDir, rel);
          its = bySize.get(stamp?.size) || [];
          if (!its.length) return null;
          // Notes can hold the same from the start. The words came here from another only if this one was touched since, or has the time that one had.
          its = its.filter((x) => (x.isLeft && stamp.time === x.print.time) || (stamp.since >= lastAt && (x.isLeft || x.print.size >= SHORT)) || (x.isGone && x.print.size >= SHORT));
          if (!its.length) return null;
        }
        const print = await printOf(archiveDir, rel);
        if (!print) unread.add(rel);
        if (!isNew && print && was && same(print, was)) return null;
        return print && { rel, print, isNew, isFormer: former.some((x) => same(x, print)), from: its.filter((x) => x.rel && same(x.print, print)).map((x) => x.rel) };
      });
      ({ next, found, opened } = followed(rules, come.filter(Boolean), all, prints, new Set(held.filter((x) => x.isLeft).map((x) => x.rel))));
    }
    next = withoutHidden(next);
    if (next !== asWritten) {
      for (const list of [next.items, next.allow]) list.sort((a, b) => a.ref.localeCompare(b.ref));
      await atomicWriteJson(safeResolve(archiveDir, ...RULES), next);
    }
    const access = agentAccess(next);
    const byName = (rel) => {
      const { allowed, matchedRule } = access(rel);
      return !allowed && /^note(?:-folder)?:/.test(matchedRule);
    };
    const files = {};
    const open = {};
    // One that is gone may come back under another name a moment later. A short one is not waited for.
    for (const [rel, print] of Object.entries(prints?.files || {})) {
      if (gone(rel) && byName(rel) && !found.has(rel) && print.size >= SHORT) files[rel] = print;
    }
    const known = { ...prints?.open, ...prints?.files };
    const knownNow = new Set(Object.keys(known).map(sameName));
    const own = new Set(next.allow.map((x) => sameName(x.ref)));
    await each(all.names, async (rel) => {
      const shut = byName(rel);
      if (!shut && !knownNow.has(sameName(rel)) && !opened.has(rel) && !own.has(sameName(NOTE + rel))) return;
      // It may have got another name since the names were read: then what it held is still what it is known by.
      const print = await printOf(archiveDir, rel, known[rel], lastAt) || known[rel];
      if (print) (shut ? files : open)[rel] = print;
    });
    // One that could not be read counts as new the next time.
    const now = { files, open, seen: all.names.filter((rel) => !unread.has(rel)), folders: all.folders, ...(former.length ? { former } : {}) };
    if (JSON.stringify(now) !== JSON.stringify(before)) await atomicWriteJson(cache, { ...now, at });
    return !unread.size;
  });
}

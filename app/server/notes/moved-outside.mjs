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

/** What the rules about notes are learnt from, as it is now: another word when a note came, went or has another name. Null without such rules. */
export async function notesNow(archiveDir) {
  const rules = await readPrivacyDoc(archiveDir);
  return isAbout(rules) ? hash(JSON.stringify([rules.items, rules.allow, await filesOf(archiveDir)])) : null;
}

/**
 * As of the last time, or null: `{ files, open, seen, folders }`. `files` are the private notes and `open` those of
 * them that you opened since, each `{ path: { size, time, hash } }`; `seen` and `folders` are the paths of all.
 */
async function readPrints(archiveDir) {
  const raw = await readJsonIfExists(safeResolve(archiveDir, ...CACHE), null).catch(() => null);
  const is = (x) => x && typeof x === 'object';
  return is(raw) && is(raw.files) && is(raw.open) && Array.isArray(raw.seen) && Array.isArray(raw.folders) ? raw : null;
}

/** What a note holds. One that has the size and the time it had is not read again. */
async function printOf(archiveDir, rel, known = null) {
  try {
    const file = safeResolve(archiveDir, 'memory', 'notes', rel);
    const st = await fs.stat(file);
    if (known && known.size === st.size && known.time === st.mtimeMs) return known;
    if (st.size <= LONG) return { size: st.size, time: st.mtimeMs, hash: hash(await fs.readFile(file)) };
    const handle = await fs.open(file);
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(65536), 0, 65536, 0);
      return { size: st.size, time: st.mtimeMs, hash: hash(buffer.subarray(0, bytesRead)) };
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
 * One page too many stays private, rather than one too few. But what you opened stays open, also under another name.
 * `come` are the notes that are new, or have the size of a private one that is gone: `{ rel, print, isNew }`.
 */
function followed(rules, come, { names, folders }, prints) {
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
  const mark = (rel, from) => {
    if (asked.rules !== next) asked = { rules: next, access: agentAccess(next) };
    const access = asked.access(rel);
    if (!access.allowed || sameName(access.matchedRule || '') === sameName(NOTE + rel)) return;
    const its = from && next.items.find((x) => sameName(x.ref) === sameName(NOTE + from));
    const items = [...next.items.filter((x) => x !== its || here.has(sameName(from))), { kind: 'linked-note', added: todayIso(), ...its, ref: NOTE + rel, label: rel }];
    next = { ...next, items: its ? [...items, ...copiesLeft({ ...next, items }, from, names)] : items };
  };
  const byHash = groupsOf(shut, (rel) => prints.files[rel].hash);
  const unknown = [];
  for (const { rel, print, isNew } of come) {
    if (opened.has(rel)) continue;
    const like = (byHash.get(print.hash) || []).filter((from) => (gone(from) ? isNew || print.size >= SHORT : isNew && print.size >= SHORT));
    if (!like.length && isNew) unknown.push(rel);
    if (!like.length) continue;
    const went = like.filter(gone);
    for (const from of went) found.add(from);
    mark(rel, like.length === 1 ? went[0] : null);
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
    await atomicWriteJson(safeResolve(archiveDir, ...CACHE), { files: without(prints.files), open: without(prints.open), seen: also(prints.seen), folders: also(prints.folders) });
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
    if (prints) {
      const seen = new Set(prints.seen);
      // One that is only spelled another way now did not come, and is what it was.
      const spelledElse = new Set(prints.seen.filter((rel) => !here.has(rel)).map(sameName));
      const openBefore = new Set(Object.keys(prints.open).map(sameName));
      const access = agentAccess(rules);
      // One can also have been laid over a note that was there already.
      const sizes = new Set(Object.entries(prints.files).filter(([rel]) => gone(rel)).map(([, print]) => print.size));
      const come = await each(all.names, async (rel) => {
        const isNew = !seen.has(rel) && !spelledElse.has(sameName(rel));
        if (!isNew) {
          if (!sizes.size || openBefore.has(sameName(rel)) || !access(rel).allowed) return null;
          const st = await fs.stat(safeResolve(archiveDir, 'memory', 'notes', rel)).catch(() => null);
          if (!sizes.has(st?.size)) return null;
        }
        const print = await printOf(archiveDir, rel);
        if (!print) unread.add(rel);
        return print && { rel, print, isNew };
      });
      ({ next, found, opened } = followed(rules, come.filter(Boolean), all, prints));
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
    await each(all.names, async (rel) => {
      const shut = byName(rel);
      if (!shut && !knownNow.has(sameName(rel)) && !opened.has(rel)) return;
      // It may have got another name since the names were read: then what it held is still what it is known by.
      const print = await printOf(archiveDir, rel, known[rel]) || known[rel];
      if (print) (shut ? files : open)[rel] = print;
    });
    // One that could not be read counts as new the next time.
    const now = { files, open, seen: all.names.filter((rel) => !unread.has(rel)), folders: all.folders };
    if (JSON.stringify(now) !== JSON.stringify(prints)) await atomicWriteJson(cache, now);
    return !unread.size;
  });
}

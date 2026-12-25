// Keeps private notes private when another program gives them, or their folder, another name. A file says nothing of
// its old name, but it still holds the same words: so what every private note held is remembered, and what it and its
// folder were called before: open pages may still link to that name. This is a cache in `.alexandria/`; without it a
// rule only knows the name it was given.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson, readJsonIfExists, safeResolve, todayIso } from '../fs-atomic.mjs';
import { withArchiveLock } from '../memory/lock.mjs';
import { isSyncTempFile } from '../sync/names.mjs';
import { rulesChanged } from '../memory/rules-changed.mjs';
import { agentAccess, closedWhereItIs, copiesLeft, movedRules, readPrivacyDoc, SCOPES, withoutHidden } from './privacy.mjs';
import { sameName } from './same-name.mjs';

const RULES = ['privacy', 'exclusions.json'];
const CACHE = ['.alexandria', 'note-prints.json'];
const SHORT = 64; // bytes; many notes that are this short hold the same, like "# Untitled"
const LONG = 4 * 1024 * 1024; // bytes; of a longer file, a film for example, only the beginning is read
const SETTLE_MS = 80; // what another program does at once is told in several pieces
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

/** What the rules about notes are learnt from, as it is now: another word when a note came, went or has another name. Null without such rules. */
export async function notesNow(archiveDir) {
  const rules = await readPrivacyDoc(archiveDir);
  return isAbout(rules) ? hash(JSON.stringify([rules.items, rules.allow, await filesOf(archiveDir)])) : null;
}

/**
 * As of the last time, or null: `{ files, open, seen, folders, was, foldersWas, rules }`. `files` are the private notes and
 * `open` those of them that you opened since, each `{ path: { size, time, hash } }`; `seen` and `folders` are the paths
 * of all. `was` and `foldersWas` are the paths that private notes and folders had, `{ path: [[the next one, or '' when it
 * was deleted, when]] }`: read as a `Map` by the path in small letters, `{ rel, to }`. `rules` says which rules it was
 * learnt with.
 */
async function readPrints(archiveDir) {
  const raw = await readJsonIfExists(safeResolve(archiveDir, ...CACHE), null).catch(() => null);
  const is = (x) => x && typeof x === 'object';
  return is(raw) && is(raw.files) && is(raw.open) && Array.isArray(raw.seen) && Array.isArray(raw.folders) ? { ...raw, was: waysOf(raw.was), foldersWas: waysOf(raw.foldersWas) } : null;
}

const waysOf = (raw) => new Map(Object.entries(raw || {}).filter(([, to]) => Array.isArray(to) && to.every(Array.isArray)).map(([rel, to]) => [low(rel), { rel, to }]));
const asJson = ({ files, open, seen, folders, was, foldersWas, rules }) => {
  const plain = (ways) => Object.fromEntries([...ways.values()].map(({ rel, to }) => [rel, to]));
  return { files, open, seen, folders, was: plain(was), foldersWas: plain(foldersWas), rules };
};
const saidBy = (rules) => hash(JSON.stringify([rules.items, rules.allow].map((list) => list.map((x) => x.ref))));

/**
 * What came of what was at `rel`: `[[path, since when]]`, where it is now or was last. Others may have been there before and
 * after it: of one that came at `since`, the first step from then on is its own. Without that, all that ever were there.
 */
function cameOf(ways, rel, since = 0, seen = new Set()) {
  const key = `${since} ${low(rel)}`;
  if (seen.has(key)) return [];
  seen.add(key);
  const later = (ways.get(low(rel))?.to || []).filter(([, at]) => at >= since);
  const first = since && later.length ? Math.min(...later.map(([, at]) => at)) : 0;
  const next = later.filter(([, at]) => !first || at === first);
  return next.length ? next.flatMap(([to, at]) => (to ? cameOf(ways, to, at, seen) : [[rel, at]])) : [[rel, since]];
}

/** Everything that is known by a former path, by the last one it had. */
const endsOf = (ways) => [...new Map([...ways.values()].flatMap(({ rel }) => cameOf(ways, rel)).map(([rel]) => [low(rel), rel])).values()];

/** Now, and not before anything that is written down already, whatever became of the clock. */
const timeAfter = (...all) => Math.max(Date.now(), ...all.map((ways) => [...ways.values()].reduce((last, { to }) => Math.max(last, to.at(-1)?.[1] || 0), 0)));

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

/** The folder that `folder` became when its note `from` is now at `to`, or null when that note went alone. */
function folderNow(folder, from, to) {
  const rest = after(from, folder), parts = to.split('/'), head = parts.slice(0, -rest.length);
  return head.length && low(parts.slice(-rest.length).join('/')) === low(rest.join('/')) ? head.join('/') : null;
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
  const here = new Set(names.map(low));
  const dirs = new Set(folders.map(low));
  const dirsBefore = new Set(prints.folders.map(low));
  const seen = new Set(prints.seen.map(low));
  const gone = (rel) => !here.has(low(rel));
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
  const goneFolders = foldersIn(rules).filter((folder) => !dirs.has(low(folder)))
    .sort((a, b) => a.length - b.length);
  const moves = new Map(); // one line for each -> [from, to]
  for (const from of goneFolders.length ? shut.filter(gone) : []) {
    const its = goneFolders.filter((folder) => low(from).startsWith(`${low(folder)}/`));
    for (const { rel } of its.length ? newWith.get(prints.files[from].hash) || [] : []) {
      for (const folder of its) {
        const to = folderNow(folder, from, rel);
        if (!to || !dirs.has(low(to)) || dirsBefore.has(low(to))) continue;
        found.add(from);
        if (moves.has(`${folder}\n${to}`)) continue;
        moves.set(`${folder}\n${to}`, [folder, to]);
        // One that went along with the folder around it has its new name already.
        const moved = movedRules(next, folder, to, true);
        if (moved.items !== next.items) next = { ...next, ...closedWhereItIs(moved, folder, to) };
      }
    }
  }

  let asked = { rules: null, access: null };
  const mark = (rel, from) => {
    if (asked.rules !== next) asked = { rules: next, access: agentAccess(next) };
    const access = asked.access(rel);
    if (!access.allowed || low(access.matchedRule || '') === low(NOTE + rel)) return;
    const its = from && next.items.find((x) => low(x.ref) === low(NOTE + from));
    const items = [...next.items.filter((x) => x !== its), { kind: 'linked-note', added: todayIso(), ...its, ref: NOTE + rel, label: rel }];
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
  const lost = shut.filter((from) => gone(from) && !found.has(from) && seen.has(low(from)));
  const lostDirs = new Set(lost.map((from) => path.posix.dirname(from)));
  const lostNames = new Set(lost.map((from) => path.posix.basename(from)));
  for (const rel of unknown) if (lostDirs.has(path.posix.dirname(rel)) || lostNames.has(path.posix.basename(rel))) mark(rel, null);
  return { next, found, opened, moves: [...moves.values()] };
}

/**
 * The app itself gives a note or folder another name, and takes its rules along: only the names it had are kept. Called before
 * the move; what it answers is called when the rules have moved too. Whoever learnt in between saw the new name without its
 * rule, and let the old one go.
 */
export async function movedInApp(archiveDir, from, to, isFolder) {
  // What was closed or written a moment ago is learnt first.
  const known = await readPrints(archiveDir), said = await readPrivacyDoc(archiveDir);
  if (isAbout(said) && known?.rules !== saidBy(said)) await learnNoteRules(archiveDir).catch(() => {});
  const names = await withArchiveLock(archiveDir, 'privacy', async () => {
    const prints = await readPrints(archiveDir);
    if (!prints) return null;
    const rules = await readPrivacyDoc(archiveDir);
    const now = (rel) => (low(rel) === low(from) ? to : isFolder && low(rel).startsWith(`${low(from)}/`) ? [to, ...after(rel, from)].join('/') : null);
    const moved = (list) => Object.fromEntries(Object.entries(list).map(([rel, print]) => [now(rel) || rel, print]));
    const { was, foldersWas } = prints, at = timeAfter(was, foldersWas);
    // An open page may be where a private one was last: that one does not go along.
    const seen = lowSet(prints.seen), dirs = lowSet(prints.folders), shut = agentAccess(rules);
    const notes = [...new Set([...Object.keys(prints.files), ...endsOf(was).filter((rel) => !seen.has(low(rel))), ...(!isFolder && !shut(from).allowed ? [from] : [])])].filter((rel) => now(rel));
    const folders = isFolder ? [...new Set([...foldersIn(rules), ...endsOf(foldersWas).filter((rel) => !dirs.has(low(rel)) || !shut(rel, { isFolder: true }).allowed)])].filter((rel) => now(rel)) : [];
    goAlong(was, notes, [[from, to]], at);
    goAlong(foldersWas, folders, [[from, to]], at);
    const next = (list) => [...new Set(list.map((rel) => now(rel) || rel))];
    await atomicWriteJson(safeResolve(archiveDir, ...CACHE), asJson({ ...prints, files: moved(prints.files), open: moved(prints.open), seen: next(prints.seen), folders: next(prints.folders) }));
    // Every way that leads to where it is now.
    const isNew = lowSet([...notes, ...folders].map((rel) => now(rel)));
    return [was, foldersWas].map((ways) => [...ways].filter(([, { rel }]) => cameOf(ways, rel).some(([end]) => isNew.has(low(end)))));
  }).catch(() => null);
  return async () => {
    if (!names) return;
    await withArchiveLock(archiveDir, 'privacy', async () => {
      const prints = await readPrints(archiveDir);
      if (!prints) return;
      const kept = JSON.stringify(asJson(prints));
      [prints.was, prints.foldersWas].forEach((ways, i) => {
        for (const [key, one] of names[i]) {
          const all = new Map([...one.to, ...(ways.get(key)?.to || [])].map((step) => [JSON.stringify(step), step]));
          ways.set(key, { ...one, to: [...all.values()].sort((a, b) => a[1] - b[1]) });
        }
      });
      const next = asJson(prints);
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
      const due = soon;
      soon = null;
      clearTimeout(due);
      clearTimeout(retry);
      index.off('change', onChange);
      index.off('notes-or-rules', later);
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
  return withArchiveLock(archiveDir, 'privacy', async () => {
    const asWritten = await readPrivacyDoc(archiveDir);
    const rules = withoutHidden(asWritten);
    const all = await filesOf(archiveDir);
    const here = new Set(all.names);
    const prints = await readPrints(archiveDir);
    const before = prints && JSON.stringify(asJson(prints));
    let next = rules;
    let found = new Set();
    let opened = new Set();
    let come = [];
    let moves = [];
    const unread = new Set();
    if (prints) {
      const seen = new Set(prints.seen);
      const access = agentAccess(rules);
      // One can also have been laid over a note that was there already.
      const sizes = new Set(Object.entries(prints.files).filter(([rel]) => !here.has(rel)).map(([, print]) => print.size));
      come = (await each(all.names, async (rel) => {
        const isNew = !seen.has(rel);
        if (!isNew) {
          if (!sizes.size || prints.open[rel] || !access(rel).allowed) return null;
          const st = await fs.stat(safeResolve(archiveDir, 'memory', 'notes', rel)).catch(() => null);
          if (!sizes.has(st?.size)) return null;
        }
        const print = await printOf(archiveDir, rel);
        if (!print) unread.add(rel);
        return print && { rel, print, isNew };
      })).filter(Boolean);
      ({ next, found, opened, moves } = followed(rules, come, all, prints));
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
      if (!named.has(low(rel)) && isShut(rel) && !found.has(rel) && print.size >= SHORT) files[rel] = print;
    }
    const known = { ...prints?.open, ...prints?.files };
    await each(all.names, async (rel) => {
      const shut = isShut(rel);
      if (!shut && !known[rel] && !opened.has(rel)) return;
      // It may have got another name since the names were read: then what it held is still what it is known by.
      const print = await printOf(archiveDir, rel, known[rel]) || known[rel];
      if (print) (shut ? files : open)[rel] = print;
    });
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
    const now = JSON.stringify(asJson({ files, open, seen: all.names.filter((rel) => !unread.has(rel)), folders: all.folders, was, foldersWas, rules: saidBy(next) }));
    if (!prints || now !== before) await atomicWriteJson(cache, JSON.parse(now));
    return !unread.size;
  });
}

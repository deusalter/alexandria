// Keeps private notes private when another program gives them, or their folder, another name. A file says nothing of
// its old name, but it still holds the same words: so what every note held that is private by a rule for itself or
// for a folder is remembered. This is a cache in `.alexandria/`; without it a rule only knows the name it was given.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { atomicWriteJson, readJsonIfExists, safeResolve, todayIso } from '../fs-atomic.mjs';
import { walkLinkedNoteFiles } from '../index-db.mjs';
import { withArchiveLock } from '../memory/lock.mjs';
import { agentAccess, evaluateAgentAccess, movedRules, readPrivacyDoc } from './privacy.mjs';

const RULES = ['privacy', 'exclusions.json'];
const CACHE = ['.alexandria', 'note-prints.json'];
const SHORT = 64; // bytes; many notes that are this short hold the same, like "# Untitled"
const NOTE = 'note:';
const FOLDER = 'note-folder:';

const isAbout = (rules) => rules.items.some((x) => x.ref.startsWith(NOTE) || x.ref.startsWith(FOLDER));
const namesOf = async (archiveDir) => (await walkLinkedNoteFiles(safeResolve(archiveDir, 'memory', 'notes'))).map((x) => x.rel);
const hash = (what) => crypto.createHash('sha256').update(what).digest('hex');

/** What the rules about notes are learnt from, as it is now: another word when a note came, went or has another name. Null without such rules. */
export async function notesNow(archiveDir) {
  const rules = await readPrivacyDoc(archiveDir);
  return isAbout(rules) ? hash(JSON.stringify([rules.items, rules.allow, await namesOf(archiveDir)])) : null;
}

/** `{ files: { path: { size, time, hash } }, seen: [paths of all notes] }` as of the last time, or null. */
async function readPrints(archiveDir) {
  const raw = await readJsonIfExists(safeResolve(archiveDir, ...CACHE), null).catch(() => null);
  return raw && raw.files && typeof raw.files === 'object' && Array.isArray(raw.seen) ? raw : null;
}

/** What a note holds. One that has the size and the time it had is not read again. */
async function printOf(archiveDir, rel, known = null) {
  try {
    const file = safeResolve(archiveDir, 'memory', 'notes', rel);
    const st = await fs.stat(file);
    if (known && known.size === st.size && known.time === st.mtimeMs) return known;
    const bytes = await fs.readFile(file);
    return { size: bytes.length, time: st.mtimeMs, hash: hash(bytes) };
  } catch {
    return null;
  }
}

async function each(list, fn) {
  const out = [];
  for (let i = 0; i < list.length; i += 32) out.push(...await Promise.all(list.slice(i, i + 32).map(fn)));
  return out;
}

/** The folder that `folder` became when its note `from` is now at `to`, or null when that note went alone. */
function folderNow(folder, from, to) {
  const rest = from.slice(folder.length);
  return to.length > rest.length && to.toLowerCase().endsWith(rest.toLowerCase()) ? to.slice(0, -rest.length) : null;
}

/**
 * The rules once more, after notes came and went: a note that came with the words of a private one is private.
 * - When that one is gone, it was given another name, and its rule goes along: that for the note, or that for its
 *   folder when the folder is gone as well.
 * - When it is still there, the new one is a copy, and has a rule of its own.
 * A note that you opened yourself, by its name, stays open.
 */
function followed(rules, come, names, prints) {
  let next = rules;
  let news = false;
  const shut = (rel) => !evaluateAgentAccess(next, rel).allowed;
  const here = new Set(names.map((rel) => rel.toLowerCase()));
  const byHash = new Map();
  for (const [rel, print] of Object.entries(prints.files)) byHash.set(print.hash, [...(byHash.get(print.hash) || []), rel]);
  const gone = (rel) => !here.has(rel.toLowerCase());
  // Folders first: what is not known by its words, because it was changed too, is private with the others.
  for (const { rel, print } of come) {
    for (const from of (byHash.get(print.hash) || []).filter(gone)) {
      const { allowed, matchedRule } = evaluateAgentAccess(next, from);
      if (allowed || !matchedRule.startsWith(FOLDER)) continue;
      const folder = matchedRule.slice(FOLDER.length);
      const to = folder === '.' || names.some((n) => n.toLowerCase().startsWith(`${folder}/`.toLowerCase())) ? null : folderNow(folder, from, rel);
      if (!to || to.toLowerCase() === folder.toLowerCase()) continue;
      next = { ...next, ...movedRules(next, folder, to, true) };
      news = true;
    }
  }
  for (const { rel, print } of come) {
    if (shut(rel) || next.allow.some((x) => x.ref.toLowerCase() === `${NOTE}${rel}`.toLowerCase())) continue;
    const like = (byHash.get(print.hash) || []).filter((from) => gone(from) || print.size >= SHORT);
    if (!like.length) continue;
    const own = like.length === 1 && gone(like[0]) ? `${NOTE}${like[0]}`.toLowerCase() : null;
    const its = own && next.items.find((x) => x.ref.toLowerCase() === own);
    const rule = { kind: 'linked-note', added: todayIso(), ...its, ref: `${NOTE}${rel}`, label: rel };
    next = { ...next, items: [...next.items.filter((x) => x !== its), rule] };
    news = true;
  }
  return news ? next : null;
}

/** The app itself gives a note or folder another name, and takes its rules along: then there is nothing to follow. */
export async function movedInApp(archiveDir, from, to, isFolder) {
  await withArchiveLock(archiveDir, 'privacy', async () => {
    const prints = await readPrints(archiveDir);
    if (!prints) return;
    const now = (rel) => (rel === from ? to : isFolder && rel.startsWith(`${from}/`) ? to + rel.slice(from.length) : null);
    const files = Object.fromEntries(Object.entries(prints.files).filter(([rel]) => !now(rel)));
    await atomicWriteJson(safeResolve(archiveDir, ...CACHE), { files, seen: [...new Set([...prints.seen, ...prints.seen.map(now).filter(Boolean)])] });
  }).catch(() => {});
}

/** Lets the rules about notes follow them now, and again whenever a note or a rule changes. `await stop()` ends it. */
export function followNoteRules(archiveDir, index) {
  let running = null;
  let again = false;
  const learn = () => {
    again = true;
    running ||= (async () => {
      while (again) {
        again = false;
        await learnNoteRules(archiveDir).catch(() => {});
      }
      running = null;
    })();
  };
  const onChange = (event) => {
    if ((event?.changes || []).some((c) => c.kind === 'note-doc')) learn();
  };
  index.on('change', onChange);
  index.on('rules', learn);
  learn();
  return {
    async stop() {
      index.off('change', onChange);
      index.off('rules', learn);
      await running;
    },
  };
}

/** Lets the rules about notes follow them. `updated` stays as it is: two computers that learn the same write the same. */
export async function learnNoteRules(archiveDir) {
  if (!isAbout(await readPrivacyDoc(archiveDir))) return;
  await withArchiveLock(archiveDir, 'privacy', async () => {
    const rules = await readPrivacyDoc(archiveDir);
    const names = await namesOf(archiveDir);
    const prints = await readPrints(archiveDir);
    let next = rules;
    if (prints) {
      const seen = new Set(prints.seen);
      const come = (await each(names.filter((rel) => !seen.has(rel)), async (rel) => ({ rel, print: await printOf(archiveDir, rel) }))).filter((x) => x.print);
      const learnt = come.length ? followed(rules, come, names, prints) : null;
      if (learnt) {
        next = learnt;
        for (const list of [next.items, next.allow]) list.sort((a, b) => a.ref.localeCompare(b.ref));
        await atomicWriteJson(safeResolve(archiveDir, ...RULES), next);
      }
    }
    const access = agentAccess(next);
    const byRule = (rel) => {
      const { allowed, matchedRule } = access(rel);
      return !allowed && /^note(?:-folder)?:/.test(matchedRule);
    };
    const files = {};
    const here = new Set(names);
    // One that is gone may come back under another name a moment later. A short one is not waited for.
    for (const [rel, print] of Object.entries(prints?.files || {})) if (!here.has(rel) && print.size >= SHORT) files[rel] = print;
    const shut = names.filter(byRule);
    (await each(shut, (rel) => printOf(archiveDir, rel, prints?.files[rel]))).forEach((print, i) => { if (print) files[shut[i]] = print; });
    const now = { files, seen: names };
    if (JSON.stringify(now) !== JSON.stringify(prints)) await atomicWriteJson(safeResolve(archiveDir, ...CACHE), now);
  });
}

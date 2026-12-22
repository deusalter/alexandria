import fs from 'node:fs/promises';
import { safeResolve } from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { evaluateAgentAccess, noteRef, readPrivacyDoc, setEntityAgentAccess } from '../notes/privacy.mjs';
import { collectTrackedArchiveFiles, eachAtOnce, readAllSnapshotManifests, readHistoryObject } from './engine.mjs';

const NOTES = 'memory/notes/';
const isNote = (rel) => rel.startsWith(NOTES);
const inNotes = (rel) => rel.slice(NOTES.length);
const refOf = (rel) => noteRef(inNotes(rel));
const isPrivate = (doc, rel) => !evaluateAgentAccess(doc, inNotes(rel)).allowed;

const LONG = 12; // characters: a line this long does not stand in two notes by chance
const isHeading = (line) => /^#{1,6}\s/.test(line);

/** The lines of a note with words in them, without its front matter. */
function linesOf(buf) {
  const body = buf.toString('utf8').replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/, '');
  return new Set(body.split(/\r?\n/).map((l) => l.trim()).filter((l) => /[\p{L}\p{N}]/u.test(l)));
}

/** Whether half of either note is in the other. A heading alone does not make two notes the same. */
function areTheSameNote(a, b) {
  const [x, y] = [a, b].map((lines) => [...lines].filter((l) => !isHeading(l)));
  if (x.length === 0 && y.length === 0) return [...a].some((l) => b.has(l));
  const shared = x.filter((l) => b.has(l)).length;
  return shared > 0 && shared * 2 >= Math.min(x.length, y.length);
}

/**
 * Rules for free notes belong to a path and follow a page when it moves. Going back to a day brings old
 * paths back, where the rule no longer is. This finds the notes that agents could then read although you
 * kept them out since:
 * - a note that is not here now, if it was private that day, or if any note was made private since. Which
 *   of the notes that was cannot be known once its words were edited, so all of them stay private;
 * - a note whose name now belongs to quite another one, if any note was made private since;
 * - a note that would open words again that now stand in a private note, and not in the open one.
 * A note you allowed by its own name stays allowed. `comingBack` is `[{ path, existedBefore, buf }]`.
 */
export async function notesToKeepPrivate(base, record, comingBack) {
  let now;
  try {
    now = await readPrivacyDoc(base);
  } catch {
    throw httpError(409, 'Your privacy choices cannot be read, so going back could show agents a private page.');
  }
  const allowedByName = new Set(now.allow.map((x) => x.ref.toLowerCase()));
  const open = comingBack.filter(
    (x) => isNote(x.path) && !isPrivate(now, x.path) && !allowedByName.has(refOf(x.path).toLowerCase())
  );
  if (open.length === 0) return [];

  // What an earlier restore did by itself is not a choice of yours.
  const byRestore = new Set((record.madePrivateByRestore || []).map((p) => refOf(p).toLowerCase()));
  const broughtByRestore = new Set((record.addedByRestore || []).map((x) => x.path));
  const inRecord = new Set(record.files.map((f) => f?.path));

  const live = (await collectTrackedArchiveFiles(base)).filter((f) => isNote(f.path) && isPrivate(now, f.path));
  let then = { items: [], allow: [] };
  let doubt = false;
  const rulesFile = record.files.find((f) => f?.path === 'privacy/exclusions.json');
  if (rulesFile) {
    try {
      const doc = JSON.parse((await readHistoryObject(base, rulesFile.obj, rulesFile.sha256)).toString('utf8'));
      const rules = (list) => (Array.isArray(list) ? list : []).filter((x) => x && typeof x.ref === 'string');
      then = { items: rules(doc.items), allow: rules(doc.allow) };
    } catch {
      doubt = true;
    }
  }

  const forNotes = (x) => /^(note:|note-folder:|all:)/.test(x.ref);
  const refsOf = (list) => new Set(list.filter(forNotes).map((x) => x.ref.toLowerCase()));
  const [itemsNow, itemsThen, allowThen] = [refsOf(now.items), refsOf(then.items), refsOf(then.allow)];
  const madePrivateSince = async () => {
    if (doubt) return true;
    if (itemsNow.size === 0) return false;
    if ([...itemsNow].some((ref) => !itemsThen.has(ref) && !byRestore.has(ref))) return true;
    if ([...allowThen].some((ref) => !allowedByName.has(ref))) return true;
    if (live.some((f) => !inRecord.has(f.path) && !broughtByRestore.has(f.path))) return true;
    // Moved into a private folder since, and no longer there.
    const since = new Set();
    for (const m of await readAllSnapshotManifests(base)) {
      if (!(m.at > record.at)) continue;
      for (const f of m.files) if (f && typeof f.path === 'string' && isNote(f.path)) since.add(f.path);
    }
    return [...since].some((p) => !inRecord.has(p) && !broughtByRestore.has(p) && isPrivate(now, p));
  };

  const keep = new Set();
  let answer = null;
  const anyMadePrivate = () => (answer ??= madePrivateSince());
  for (const x of open) {
    if (!x.existedBefore && (isPrivate(then, x.path) || (await anyMadePrivate()))) keep.add(x.path);
  }
  const read = (rel) => fs.readFile(safeResolve(base, ...rel.split('/'))).catch(() => Buffer.alloc(0));
  const opened = []; // the words each note would show agents that it does not show them now
  for (const x of open) {
    if (keep.has(x.path)) continue;
    const thatDay = linesOf(x.buf);
    const today = linesOf(x.existedBefore ? await read(x.path) : Buffer.alloc(0));
    const lines = [...thatDay].filter((l) => !today.has(l));
    if (lines.length === 0) continue;
    if (x.existedBefore && !areTheSameNote(thatDay, today) && (await anyMadePrivate())) keep.add(x.path);
    else opened.push({ path: x.path, lines });
  }
  if (opened.length > 0 && live.length > 0) {
    const standsIn = new Map(); // line -> the private notes it stands in
    await eachAtOnce(live, async (f, i) => {
      for (const line of linesOf(await read(f.path))) {
        if (!standsIn.has(line)) standsIn.set(line, []);
        standsIn.get(line).push(i);
      }
    });
    for (const x of opened) {
      const short = x.lines.filter((l) => l.length < LONG && !isHeading(l));
      const shared = new Map(); // private note -> how many of the short lines stand in it
      for (const l of short) for (const i of standsIn.get(l) || []) shared.set(i, (shared.get(i) || 0) + 1);
      const inPrivate =
        x.lines.some((l) => l.length >= LONG && standsIn.has(l)) || [...shared.values()].some((n) => n * 2 >= short.length);
      if (inPrivate) keep.add(x.path);
    }
  }
  return [...keep].sort();
}

export async function keepNotesPrivate(base, paths) {
  const entries = paths.map((p) => ({ ref: refOf(p), kind: 'linked-note', label: inNotes(p), allowAgents: false }));
  await setEntityAgentAccess(base, entries);
}

/** Take away rules a restore had added. A note you have allowed by name since stays allowed. */
export async function forgetRestoreRules(base, paths) {
  if (paths.length === 0) return;
  const items = new Set((await readPrivacyDoc(base)).items.map((x) => x.ref.toLowerCase()));
  const entries = paths
    .filter((p) => isNote(p) && items.has(refOf(p).toLowerCase()))
    .map((p) => ({ ref: refOf(p), kind: 'linked-note', allowAgents: true }));
  await setEntityAgentAccess(base, entries);
}

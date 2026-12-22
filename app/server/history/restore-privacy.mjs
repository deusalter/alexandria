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

/** The lines that tell one page from another, without the short ones every page has, unless it has no others. */
function tellingLines(buf) {
  const all = buf.toString('utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const long = all.filter((l) => l.length >= 12);
  return new Set(long.length >= 3 ? long : all);
}

/** Whether half of either page is in the other. */
function areTheSamePage(a, b) {
  if (a.buf.length > 0 && a.buf.equals(b.buf)) return true;
  let shared = 0;
  for (const line of a.lines) if (b.lines.has(line)) shared += 1;
  return shared > 0 && shared * 2 >= Math.min(a.lines.size, b.lines.size);
}

/**
 * Rules for free notes belong to a path and follow a page when it moves. Going back to a day brings old
 * paths back, where the rule no longer is. This finds the notes that agents could then read although you
 * kept them out since:
 * - a note that is not here now, if it was private that day, or if any note was made private since. Which
 *   of the notes that was cannot be known once its words were edited, so all of them stay private;
 * - a note that is here now and gets the words of a page that is private under another name, or whose name
 *   now belongs to quite another page, if any note was made private since.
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
  const replaced = open.filter((x) => x.existedBefore).map((x) => ({ ...x, lines: tellingLines(x.buf) }));
  for (const x of replaced) {
    if (x.lines.size === 0) continue;
    const buf = await fs.readFile(safeResolve(base, ...x.path.split('/'))).catch(() => Buffer.alloc(0));
    if (!areTheSamePage(x, { buf, lines: tellingLines(buf) }) && (await anyMadePrivate())) keep.add(x.path);
  }
  if (replaced.length > 0 && live.length > 0) {
    const byLine = new Map(); // so each page is compared only with the private pages that share a line
    const privatePages = new Array(live.length);
    await eachAtOnce(live, async (f, i) => {
      const buf = await fs.readFile(safeResolve(base, ...f.path.split('/'))).catch(() => null);
      if (buf) privatePages[i] = { buf, lines: tellingLines(buf) };
    });
    for (const p of privatePages) {
      if (!p) continue;
      for (const key of [...p.lines, `=${p.buf.length}`]) {
        if (!byLine.has(key)) byLine.set(key, []);
        byLine.get(key).push(p);
      }
    }
    for (const x of replaced) {
      const near = new Set([...x.lines, `=${x.buf.length}`].flatMap((key) => byLine.get(key) || []));
      if ([...near].some((p) => areTheSamePage(x, p))) keep.add(x.path);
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

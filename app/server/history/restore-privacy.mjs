import fs from 'node:fs/promises';
import path from 'node:path';
import { safeResolve } from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { evaluateAgentAccess, noteRef, readPrivacyDoc, setEntityAgentAccess } from '../notes/privacy.mjs';
import { openedName, sameName } from '../notes/same-name.mjs';
import { collectTrackedArchiveFiles, eachAtOnce, readAllSnapshotManifests, readHistoryObject } from './engine.mjs';

const NOTES = 'memory/notes/';
const isNote = (rel) => rel.startsWith(NOTES);
const inNotes = (rel) => rel.slice(NOTES.length);
const refOf = (rel) => noteRef(inNotes(rel));
const isPrivate = (doc, rel) => !evaluateAgentAccess(doc, inNotes(rel)).allowed;

const LONG = 12; // characters: a line this long does not stand in two notes by chance
const isHeading = (line) => /^#{1,6}\s/.test(line);

/** The lines of a note with words in them, front matter too, without marks of lists, tasks and quotes. */
function linesOf(buf) {
  const lines = buf.toString('utf8').split(/\r?\n/).map((l) => l.trim().replace(/^(?:(?:[-*+>]|\d+[.)]|\[[ xX]\])\s+)+/, ''));
  return new Set(lines.filter((l) => /[\p{L}\p{N}]/u.test(l)));
}

/** Whether half of the shorter list is in the other one. */
function halfShared(a, b) {
  const inB = new Set(b);
  const shared = a.filter((l) => inB.has(l)).length;
  return shared > 0 && shared * 2 >= Math.min(a.length, b.length);
}

/**
 * Rules for free notes belong to a path and follow a page when it moves. Going back to a day brings old
 * paths back, where the rule no longer is. This finds the notes that agents could then read although you
 * kept them out since:
 * - a note that is not here now, if it was private that day, or if any note was made private since. Which
 *   of the notes that was cannot be known once its words were edited, so all of them stay private;
 * - a note whose name now belongs to quite another one, if any note was made private since. Only lines that
 *   stand in no other note show that it is still the same one: not headings, nor the lines of a template;
 * - a note that would open words again that now stand in a private note, and not in the open one;
 * - a note that has half of its words in common with a private one.
 * - a note whose words, or whose day, could not be read (it has no `buf`).
 * A note you allowed by its own name stays allowed. `comingBack` is `[{ path, existedBefore, buf }]`. `record` is the day
 * they come from; of a backup it has the rules themselves, in `buf`.
 */
export async function notesToKeepPrivate(base, record, comingBack) {
  let now;
  try {
    now = await readPrivacyDoc(base);
  } catch {
    throw httpError(409, 'Your privacy choices cannot be read, so going back could show agents a private page.');
  }
  const allowedByName = new Set(now.allow.map((x) => openedName(x.ref)));
  const open = comingBack.filter(
    (x) => isNote(x.path) && !isPrivate(now, x.path) && !allowedByName.has(openedName(refOf(x.path)))
  );
  const keep = new Set(open.filter((x) => !x.buf).map((x) => x.path));
  if (open.length === keep.size) return [...keep].sort();

  // What an earlier restore did by itself is not a choice of yours.
  const byRestore = new Set((record.madePrivateByRestore || []).map((p) => sameName(refOf(p))));
  const broughtByRestore = new Set((record.addedByRestore || []).map((x) => x.path));
  const inRecord = new Set(record.files.map((f) => f?.path));

  // A day keeps every name in one spelling. A rule is asked by the one on the disk, where two notes can lie side by side.
  const here = (await collectTrackedArchiveFiles(base)).filter((f) => isNote(f.path)).map((f) => {
    const rel = path.relative(path.resolve(base), f.abs).split(path.sep).join('/');
    return { ...f, rel, shut: isPrivate(now, rel) };
  });
  const live = here.filter((f) => f.shut);
  const timesIn = (files) => files.reduce((all, f) => all.set(f?.path, (all.get(f?.path) || 0) + 1), new Map());
  let then = { items: [], allow: [] };
  let doubt = false;
  const rulesFile = record.files.find((f) => f?.path === 'privacy/exclusions.json');
  if (rulesFile) {
    try {
      const doc = JSON.parse((rulesFile.buf || await readHistoryObject(base, rulesFile.obj, rulesFile.sha256)).toString('utf8'));
      const rules = (list) => (Array.isArray(list) ? list : []).filter((x) => x && typeof x.ref === 'string');
      then = { items: rules(doc.items), allow: rules(doc.allow) };
    } catch {
      doubt = true;
    }
  }

  const forNotes = (x) => /^(note:|note-folder:|all:)/.test(x.ref);
  const refsOf = (list, name) => new Set(list.filter(forNotes).map((x) => name(x.ref)));
  const [itemsNow, itemsThen, allowThen] = [refsOf(now.items, sameName), refsOf(then.items, sameName), refsOf(then.allow, openedName)];
  const madePrivateSince = async () => {
    if (doubt) return true;
    if (itemsNow.size === 0) return false;
    if ([...itemsNow].some((ref) => !itemsThen.has(ref) && !byRestore.has(ref))) return true;
    if ([...allowThen].some((ref) => !allowedByName.has(ref))) return true;
    const [timesNow, timesThen] = [timesIn(here), timesIn(record.files)];
    if (live.some((f) => timesNow.get(f.path) > (timesThen.get(f.path) || 0) && !broughtByRestore.has(f.path))) return true;
    // Moved into a private folder since, and no longer there.
    const since = new Set();
    for (const m of await readAllSnapshotManifests(base)) {
      if (!(m.at > record.at)) continue;
      for (const f of m.files) if (f && typeof f.path === 'string' && isNote(f.path)) since.add(f.path);
    }
    return [...since].some((p) => !inRecord.has(p) && !broughtByRestore.has(p) && (isPrivate(now, p) || isPrivate(now, p.normalize('NFD'))));
  };

  let answer = null;
  const anyMadePrivate = () => (answer ??= madePrivateSince());
  for (const x of open) {
    if (!keep.has(x.path) && !x.existedBefore && (isPrivate(then, x.path) || (await anyMadePrivate()))) keep.add(x.path);
  }
  const read = async (file) => linesOf(await fs.readFile(file).catch(() => Buffer.alloc(0)));
  const opened = []; // notes that would show agents lines that they do not show them now
  for (const x of open) {
    if (keep.has(x.path)) continue;
    const thatDay = [...linesOf(x.buf)];
    const today = x.existedBefore ? await read(safeResolve(base, ...x.path.split('/'))) : new Set();
    const lines = thatDay.filter((l) => !today.has(l));
    if (lines.length > 0) opened.push({ path: x.path, existedBefore: x.existedBefore, thatDay, today: [...today], lines });
  }
  if (opened.length === 0) return [...keep].sort();

  // The private notes as they are now, whatever their kind. The open ones only tell the lines of a template.
  const comparePages = opened.some((x) => x.existedBefore) && (await anyMadePrivate());
  const isOpenText = (f) => !f.shut && /\.(md|markdown|txt)$/i.test(f.path);
  const notes = comparePages ? [...live, ...here.filter(isOpenText)] : live;
  const standsIn = new Map(); // line -> the notes it stands in
  const privateNotes = new Map(); // path -> its lines
  await eachAtOnce(notes, async (f) => {
    const lines = await read(f.abs), name = f.shut ? f.rel : f.path;
    if (f.shut) privateNotes.set(name, lines);
    for (const line of lines) {
      if (!standsIn.has(line)) standsIn.set(line, []);
      standsIn.get(line).push(name);
    }
  });
  const isLong = (l) => l.length >= LONG;
  for (const x of opened) {
    const itsOwn = (l) => !isHeading(l) && !(standsIn.get(l) || []).some((p) => p !== x.path);
    if (x.existedBefore && comparePages && !halfShared(x.thatDay.filter(itsOwn), x.today.filter(itsOwn))) {
      keep.add(x.path);
      continue;
    }
    const near = new Set(x.thatDay.flatMap((l) => standsIn.get(l) || []).filter((p) => privateNotes.has(p)));
    const short = x.lines.filter((l) => !isLong(l) && !isHeading(l));
    const inPrivate = [...near].some((p) => {
      const there = privateNotes.get(p);
      return (
        x.lines.some((l) => isLong(l) && there.has(l)) ||
        (short.length > 0 && short.filter((l) => there.has(l)).length * 2 >= short.length) ||
        halfShared(x.thatDay.filter(isLong), [...there].filter(isLong))
      );
    });
    if (inPrivate) keep.add(x.path);
  }
  return [...keep].sort();
}

export async function keepNotesPrivate(base, paths) {
  const entries = paths.map((p) => ({ ref: refOf(p), kind: 'linked-note', label: inNotes(p), allowAgents: false }));
  await setEntityAgentAccess(base, entries);
}

/** Take away rules a restore had added, not one you made since for another of the same name. A note you have allowed by name since stays allowed. */
export async function forgetRestoreRules(base, paths) {
  if (paths.length === 0) return;
  const items = new Set((await readPrivacyDoc(base)).items.map((x) => openedName(x.ref)));
  const entries = paths
    .filter((p) => isNote(p) && items.has(openedName(refOf(p))))
    .map((p) => ({ ref: refOf(p), kind: 'linked-note', allowAgents: true }));
  await setEntityAgentAccess(base, entries);
}

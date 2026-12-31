import fs from 'node:fs/promises';
import { safeResolve } from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { isOfDraft, numberIn, numberingNow, numberingOf, under } from '../manuscripts/chapter-numbers.mjs';
import { formatChapterId, formatChapterKey, isManuscriptId, numberInName } from '../manuscripts/paths.mjs';
import { isChapterRef } from '../manuscripts/shared-numbers.mjs';
import { chaptersShown } from '../manuscripts/draft.mjs';
import { chaptersForRules, getExclusions, matchExclusion } from '../memory/privacy.mjs';
import { chaptersNumbered, closedThenToo, evaluateAgentAccess, noteRef, readPrivacyDoc, setEntityAgentAccess } from '../notes/privacy.mjs';
import { openedName, sameName } from '../notes/same-name.mjs';
import { collectTrackedArchiveFiles, eachAtOnce, readAllSnapshotManifests, readHistoryObject, sha256Buf } from './engine.mjs';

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
  // A day keeps every name in one spelling. A rule is asked by the one on the disk, where two notes can lie side by side.
  const diskOf = (x) => x.diskPath || x.path;
  const allowedByName = new Set(now.allow.map((x) => openedName(x.ref)));
  const open = comingBack.filter((x) => isNote(x.path) && !isPrivate(now, diskOf(x)) && !allowedByName.has(openedName(refOf(diskOf(x)))));
  const keep = new Set(open.filter((x) => !x.buf).map(diskOf));
  if (open.length === keep.size) return [...keep].sort();

  // What an earlier restore did by itself is not a choice of yours.
  const byRestore = new Set((record.madePrivateByRestore || []).map((p) => sameName(refOf(p))));
  const broughtByRestore = new Set((record.addedByRestore || []).map((x) => x.path));
  const inRecord = new Set(record.files.map((f) => f?.path));

  const here = (await collectTrackedArchiveFiles(base)).filter((f) => isNote(f.path)).map((f) => ({ ...f, shut: isPrivate(now, diskOf(f)) }));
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
    const dp = diskOf(x);
    if (!keep.has(dp) && !x.existedBefore && (isPrivate(then, dp) || isPrivate(then, x.path) || (await anyMadePrivate()))) {
      keep.add(dp);
    }
  }
  const read = async (file) => linesOf(await fs.readFile(file).catch(() => Buffer.alloc(0)));
  const opened = []; // notes that would show agents lines that they do not show them now
  for (const x of open) {
    const dp = diskOf(x);
    if (keep.has(dp)) continue;
    const thatDay = [...linesOf(x.buf)];
    const today = x.existedBefore ? await read(safeResolve(base, ...dp.split('/'))) : new Set();
    const lines = thatDay.filter((l) => !today.has(l));
    if (lines.length > 0) opened.push({ path: x.path, diskPath: dp, existedBefore: x.existedBefore, thatDay, today: [...today], lines });
  }
  if (opened.length === 0) return [...keep].sort();

  // The private notes as they are now, whatever their kind. The open ones only tell the lines of a template.
  const comparePages = opened.some((x) => x.existedBefore) && (await anyMadePrivate());
  const isOpenText = (f) => !f.shut && /\.(md|markdown|txt)$/i.test(f.path);
  const notes = comparePages ? [...live, ...here.filter(isOpenText)] : live;
  const standsIn = new Map(); // line -> the notes it stands in
  const privateNotes = new Map(); // diskPath -> its lines
  await eachAtOnce(notes, async (f) => {
    const lines = await read(f.abs), dp = diskOf(f);
    if (f.shut) privateNotes.set(dp, lines);
    for (const line of lines) {
      if (!standsIn.has(line)) standsIn.set(line, []);
      standsIn.get(line).push(dp);
    }
  });
  const isLong = (l) => l.length >= LONG;
  for (const x of opened) {
    const dp = x.diskPath;
    const itsOwn = (l) => !isHeading(l) && !(standsIn.get(l) || []).some((p) => p !== dp);
    if (x.existedBefore && comparePages && !halfShared(x.thatDay.filter(itsOwn), x.today.filter(itsOwn))) {
      keep.add(dp);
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
    if (inPrivate) keep.add(dp);
  }
  return [...keep].sort();
}

/**
 * A draft goes back to a day on which its chapters had other numbers, and so other files. Those of now would stay beside
 * them and be shown as chapters of your own. This names the ones that go, for the checkpoint has them: a chapter whose words
 * that day has too, and one you keep from agents that comes back under its own number of then, or that nobody would be shown because
 * its number is another's. One you keep from agents that is shown stays closed. `thatDay` is the `manuscript.json`
 * that comes back, `words` what that day has of the draft: of each hash the file. Resolves to a map of the file to the
 * chapter that it is on that day, `{ path, id, n, numbering }`, or null.
 */
export async function chaptersLeftOver(base, msId, thatDay, words) {
  let now, then;
  try {
    [now, then] = [await fs.readFile(safeResolve(base, 'manuscripts', msId, 'manuscript.json')), thatDay].map((x) => JSON.parse(x.toString('utf8')));
  } catch {
    return new Map(); // nobody can say what its chapters are
  }
  const [here, there] = [now, then].map(numberingOf);
  if (here === there) return new Map();
  const chapters = (meta) => (Array.isArray(meta?.chapters) ? meta.chapters : []).filter((c) => typeof c?.file === 'string' && Number.isInteger(Number(c.n)));
  const byNumber = new Map(chapters(then).map((c) => [formatChapterKey(Number(c.n)), c]));
  const byFile = new Map(chapters(then).map((c) => [c.file.toLowerCase(), c]));
  const as = (c) => (c ? { path: `manuscripts/${msId}/${c.file}`, id: c.id || formatChapterId(msId, Number(c.n)), n: Number(c.n), numbering: there } : null);
  const rules = (await readPrivacyDoc(base)).items.filter(isOfDraft(msId));
  const go = new Map(), stay = [];
  for (const c of chapters(now)) {
    const nn = formatChapterKey(Number(c.n)), its = rules.find((x) => numberIn(x, here) === nn), was = its && numberIn(its, there);
    if (its && was === null && !byNumber.has(nn)) stay.push(nn);
    else if (its && was !== undefined) go.set(c.file, as(byNumber.get(was)));
    else if (!its) {
      const same = words.get(await fs.readFile(safeResolve(base, 'manuscripts', msId, c.file)).then(sha256Buf, () => null));
      if (same) go.set(c.file, as(byFile.get(same.toLowerCase())));
    }
  }
  if (stay.length) await closedThenToo(base, msId, here, there, stay);
  return go;
}

const lowerName = (file) => file.normalize('NFC').toLowerCase();
const refOfChapter = (msId, n) => formatChapterId(msId, n);
const ruleFor = (rules, msId, n, chapters = null) => matchExclusion(rules, refOfChapter(msId, n), { kind: 'chapter', manuscriptId: msId }, { chapters });
const couldClose = (rules) => rules.items.some((x) => /^(ms-|all:manuscripts$)/i.test(x.ref));

/**
 * Before a day comes back: which chapters agents may not read afterwards, because it was so on that day or is so now. One
 * that you opened by its own number stays open, as a note does. For each draft
 * `{ msId, lift, allowed, whole, closed: [{ file, known, then }] }`: `known` is the number it has under the numbering of now,
 * `then` that only that day had it closed, and `whole` that this day had all of the draft closed. All of it is closed while
 * its files change (`closeDrafts`), and at the end `chaptersClosed` closes the chapters one by one, under the numbers that
 * they have then. `changing` are the paths that change.
 */
export async function chaptersToKeepClosed(base, record, changing) {
  const now = await getExclusions(base), written = (await readPrivacyDoc(base, { asWritten: true })).items;
  const read = async (f) => f.buf || (await readHistoryObject(base, f.obj, f.sha256));
  let then = { items: [], allow: [] }, doubt = false;
  const rulesFile = record.files.find((f) => f?.path === 'privacy/exclusions.json');
  if (rulesFile) {
    try {
      const doc = JSON.parse((await read(rulesFile)).toString('utf8'));
      const rules = (list) => (Array.isArray(list) ? list : []).filter((x) => typeof x?.ref === 'string');
      then = { items: rules(doc.items), allow: rules(doc.allow) };
    } catch {
      doubt = true; // nobody can say what was closed that day
    }
  }
  if (!doubt && !couldClose(now) && !couldClose(then)) return [];
  const shared = await chaptersForRules(base, now), plans = [];
  for (const entry of record.files) {
    const msId = /^manuscripts\/([^/]+)\/manuscript\.json$/i.exec(entry?.path || '')?.[1];
    if (!msId || !isManuscriptId(msId)) continue;
    let list = null;
    try {
      list = JSON.parse((await read(entry)).toString('utf8'));
    } catch {
      // that day does not say what its chapters are
    }
    const there = numberingOf(list), here = (await numberingNow(base, msId))?.numbering ?? null;
    const thatDay = (Array.isArray(list?.chapters) ? list.chapters : []).filter((c) => typeof c?.file === 'string' && Number.isInteger(Number(c.n)));
    const at = (x) => (isOfDraft(msId)(x) ? under(x, there) : x);
    const rulesThen = { items: then.items.map(at), allow: then.allow.map(at) };
    const unknown = rulesThen.items.some((x) => isOfDraft(msId)(x) && numberIn(x, there) === undefined);
    const shown = await chaptersShown(base, msId);
    const inDay = new Map(record.files.filter((f) => f?.path).map((f) => [lowerName(f.path), f.sha256]));
    const pathOf = (file) => lowerName(`manuscripts/${msId}/${file}`);
    const doubtful = !written.some((x) => x.ref === msId); // a rule for all of it that nobody wrote: it is not known whose number is whose
    const closed = new Map();
    for (const c of shown) {
      const hit = ruleFor(now, msId, c.n, shared);
      if (!hit) continue;
      const comes = thatDay.some((x) => lowerName(x.file) === lowerName(c.file));
      // Under a name that comes back with other numbers there may be another chapter: its rule says which number it has there.
      if (comes && here !== there && (hit.ref !== msId || doubtful)) continue;
      closed.set(lowerName(c.file), { file: c.file, known: here ? { [here]: formatChapterKey(c.n) } : {} });
    }
    const hashes = here === there ? [] : await Promise.all(shown.map((c) => fs.readFile(safeResolve(base, 'manuscripts', msId, c.file)).then(sha256Buf, () => null)));
    const only = (list) => (list.length === 1 ? list[0] : null);
    for (const c of thatDay) {
      if (closed.has(lowerName(c.file)) || now.allow.some((x) => isOfDraft(msId)(x) && numberIn(x, there) === formatChapterKey(Number(c.n))) || !(doubt || unknown || ruleFor(rulesThen, msId, Number(c.n)))) continue;
      const its = here === there ? { n: Number(c.n) } : only(shown.filter((_, i) => hashes[i] && hashes[i] === inDay.get(pathOf(c.file)))) || only(shown.filter((x) => c.title && x.title === c.title));
      closed.set(lowerName(c.file), { file: c.file, known: here && its ? { [here]: formatChapterKey(its.n) } : {}, then: true });
    }
    const changes = changing.some((p) => lowerName(p).startsWith(lowerName(`manuscripts/${msId}/`)));
    const isOpen = ({ file }) => shown.some((c) => lowerName(c.file) === lowerName(file) && !ruleFor(now, msId, c.n, shared));
    if (!closed.size || !(changes || [...closed.values()].some(isOpen))) continue;
    const whole = thatDay.length > 0 && thatDay.every((c) => ruleFor(rulesThen, msId, Number(c.n)) && !isChapterRef(ruleFor(rulesThen, msId, Number(c.n)).ref));
    plans.push({ msId, whole, title: list?.title || msId, lift: doubtful, allowed: now.allow.find((x) => x.ref === msId) || null, closed: [...closed.values()] });
  }
  return plans;
}

/** Until the chapters have the numbers that they will have, all of the draft is closed. */
export const closeDrafts = (base, plans) =>
  setEntityAgentAccess(base, plans.filter((p) => p.lift).map((p) => ({ ref: p.msId, kind: 'manuscript', label: p.title, allowAgents: false })));

/**
 * The files are as they will be: closes the chapters of `plans` that agents could read now, and opens the rest of the draft
 * again. It stays closed when nobody can say which chapter has which number. `asBefore`: nothing came back after all, but for
 * the files in `left`.
 */
export async function chaptersClosed(base, plans, { asBefore = false, left = new Set() } = {}) {
  for (const { msId, lift, allowed, whole, closed } of Array.isArray(plans) ? plans : []) {
    const now = await numberingNow(base, msId), rules = await getExclusions(base);
    if (!now) { // no such draft: there is nothing in it to read
      if (lift) await chaptersNumbered(base, msId, { lift: msId, allowed });
      continue;
    }
    const shared = await chaptersForRules(base, rules);
    const others = lift ? { items: rules.items.filter((x) => x.ref !== msId), allow: [...rules.allow, ...(allowed ? [allowed] : [])] } : rules;
    const its = new Map(closed.filter((c) => !asBefore || !c.then || left.has(`manuscripts/${msId}/${c.file}`)).map((c) => [lowerName(c.file), c]));
    const open = (await chaptersShown(base, msId)).filter((c) => its.has(lowerName(c.file)) && !ruleFor(others, msId, c.n, shared));
    if (asBefore && !open.length && !now.numbering) {
      if (lift) await chaptersNumbered(base, msId, { lift: msId, allowed });
      continue;
    }
    // The number of a file whose name has none is another one's as soon as you add a file.
    if (!now.numbering || (whole && !asBefore) || open.some((c) => !c.listed && numberInName(c.file) !== c.n)) {
      if (open.length) await setEntityAgentAccess(base, [{ ref: msId, kind: 'manuscript', label: now.title || msId, allowAgents: false }]);
      if (open.length || !now.numbering) continue;
    }
    const chapters = open.map((c) => ({ ref: refOfChapter(msId, c.n), label: c.title, closed: true, known: its.get(lowerName(c.file)).known }));
    if (lift || chapters.length) await chaptersNumbered(base, msId, { from: now.numbering, chapters, lift: lift ? msId : null, allowed });
  }
}

/**
 * Only the list of a draft comes back, `buf`, by itself: a chapter that is closed now is closed under it too. `write` puts it
 * there; when it fails, or resolves to null, all is as before.
 */
export async function withChaptersClosed(base, listPath, buf, write) {
  const plans = await chaptersToKeepClosed(base, { files: [{ path: listPath, buf }] }, [listPath]);
  if (!plans.length) return write();
  await closeDrafts(base, plans);
  let done = false;
  try {
    const out = await write();
    done = out !== null;
    return out;
  } finally {
    await chaptersClosed(base, plans, { asBefore: !done });
  }
}

/** Whether the chapter `n` has a rule of its own that closes it. When all of its draft is closed, a file beside it is too. */
export async function isChapterClosed(base, msId, n) {
  const rules = await getExclusions(base);
  return isChapterRef(ruleFor(rules, msId, n, await chaptersForRules(base, rules))?.ref || '');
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

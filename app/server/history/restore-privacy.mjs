import fs from 'node:fs/promises';
import { safeResolve } from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { chaptersOf, isGuarded, knownIn, nameInRule, isOfDraft, namesOf, namesOfOpenFiles } from '../manuscripts/chapter-names.mjs';
import { formatChapterKey } from '../manuscripts/paths.mjs';
import { matchExclusion } from '../memory/privacy.mjs';
import { closeAsThen, closeByName, closeDrafts, evaluateAgentAccess, noteRef, openByName, openChapters, openDrafts, readPrivacyDoc, setEntityAgentAccess } from '../notes/privacy.mjs';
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
  const diskOf = (x) => x.diskPath || x.path;
  const allowedByName = new Set(now.allow.map((x) => x.ref.toLowerCase()));
  const open = comingBack.filter((x) => {
    const dp = diskOf(x);
    return isNote(x.path) && !isPrivate(now, dp) && !allowedByName.has(refOf(dp).toLowerCase());
  });
  const keep = new Set(open.filter((x) => !x.buf).map((x) => diskOf(x)));
  if (open.length === keep.size) return [...keep].sort();

  // What an earlier restore did by itself is not a choice of yours.
  const byRestore = new Set((record.madePrivateByRestore || []).map((p) => refOf(p).toLowerCase()));
  const broughtByRestore = new Set((record.addedByRestore || []).map((x) => x.path));
  const inRecord = new Set(record.files.map((f) => f?.path));

  const tracked = await collectTrackedArchiveFiles(base);
  const live = tracked.filter((f) => isNote(f.path) && (isPrivate(now, f.diskPath || f.path) || isPrivate(now, f.path)));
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

  let answer = null;
  const anyMadePrivate = () => (answer ??= madePrivateSince());
  for (const x of open) {
    const dp = diskOf(x);
    if (!keep.has(dp) && !x.existedBefore && (isPrivate(then, dp) || isPrivate(then, x.path) || (await anyMadePrivate()))) {
      keep.add(dp);
    }
  }
  const readAbs = async (absPath) => linesOf(await fs.readFile(absPath).catch(() => Buffer.alloc(0)));
  const read = async (rel) => readAbs(safeResolve(base, ...rel.split('/')));
  const opened = []; // notes that would show agents lines that they do not show them now
  for (const x of open) {
    const dp = diskOf(x);
    if (keep.has(dp)) continue;
    const thatDay = [...linesOf(x.buf)];
    const today = x.existedBefore ? await read(dp) : new Set();
    const lines = thatDay.filter((l) => !today.has(l));
    if (lines.length > 0) opened.push({ path: x.path, diskPath: dp, existedBefore: x.existedBefore, thatDay, today: [...today], lines });
  }
  if (opened.length === 0) return [...keep].sort();

  // The private notes as they are now, whatever their kind. The open ones only tell the lines of a template.
  const comparePages = opened.some((x) => x.existedBefore) && (await anyMadePrivate());
  const isTrackedPrivate = (f) => isPrivate(now, f.diskPath || f.path) || isPrivate(now, f.path);
  const isOpenText = (f) => isNote(f.path) && !isTrackedPrivate(f) && /\.(md|markdown|txt)$/i.test(f.path);
  const notes = comparePages ? [...live, ...tracked.filter(isOpenText)] : live;
  const standsIn = new Map(); // line -> the notes it stands in
  const privateNotes = new Map(); // diskPath -> its lines
  await eachAtOnce(notes, async (f) => {
    const dp = f.diskPath || f.path;
    const lines = await readAbs(f.abs);
    if (isTrackedPrivate(f)) privateNotes.set(dp, lines);
    for (const line of lines) {
      if (!standsIn.has(line)) standsIn.set(line, []);
      standsIn.get(line).push(dp);
    }
  });
  const isLong = (l) => l.length >= LONG;
  for (const x of opened) {
    const dp = x.diskPath;
    const itsOwn = (l) => !isHeading(l) && !(standsIn.get(l) || []).some((p) => p !== dp && p !== x.path);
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
 * them and be shown as chapters of your own. This names the ones that go, for the checkpoint has them: a chapter that is on
 * that day under another file name, and a file with the very words of one. `thatDay` is the `manuscript.json` that comes back,
 * `files` what that day has of the draft: of each file the hash. Resolves to a map of the file to the chapter that it is on that
 * day, `{ path, id, n, own }`.
 */
export async function chaptersLeftOver(base, msId, thatDay, files) {
  const dir = safeResolve(base, 'manuscripts', msId), go = new Map();
  let now, then;
  try {
    [now, then] = [await fs.readFile(safeResolve(dir, 'manuscript.json')), thatDay].map((x) => JSON.parse(x.toString('utf8')));
  } catch {
    return go; // nobody can say what its chapters are
  }
  if (!now?.ownNames && !then?.ownNames) return go;
  const low = (name) => String(name).normalize('NFC').toLowerCase(), empty = sha256Buf(Buffer.alloc(0));
  const there = new Set([...files.keys()].map(low)), back = chaptersOf(then).filter((c) => typeof c.file === 'string');
  const byWords = new Map([...files].filter(([, sha]) => sha !== empty).map(([file, sha]) => [sha, back.find((c) => low(c.file) === low(file))]));
  const listed = new Map(chaptersOf(now).filter((c) => typeof c.file === 'string').map((c) => [low(c.file), c]));
  for (const file of await fs.readdir(dir).catch(() => [])) {
    if (!/\.md$/i.test(file) || there.has(low(file))) continue;
    const c = listed.get(low(file)), names = c ? namesOf(now, c) : [];
    const its = back.find((x) => namesOf(then, x).some((name) => names.includes(name))) || byWords.get(await fs.readFile(safeResolve(dir, file)).then(sha256Buf, () => null));
    if (its) go.set(file, { path: `manuscripts/${msId}/${its.file}`, id: its.id || `${msId}/${formatChapterKey(Number(its.n))}`, n: Number(its.n), own: namesOf(then, its)[0] });
  }
  return go;
}

/**
 * What agents could not read on that day they cannot read when it comes back, unless you opened that chapter by itself since: by a
 * rule for each chapter, or for all of a draft that was closed as a whole. Resolves to what was not closed before,
 * `[{ msId, names }]`, without `names` for a whole draft: `openAgain` takes it back.
 */
export async function closeAsThatDay(base, record) {
  const now = await readPrivacyDoc(base), done = [], read = async (path) => {
    const f = record.files.find((x) => x?.path === path);
    return f && JSON.parse(String(await readHistoryObject(base, f.obj, f.sha256)));
  };
  let then = null, doubt = false; // when nobody can say what was closed that day, all was
  try {
    then = await read('privacy/exclusions.json');
  } catch {
    doubt = true;
  }
  const list = (key) => (Array.isArray(then?.[key]) ? then[key] : []).filter((x) => typeof x?.ref === 'string');
  const rules = { items: list('items'), allow: list('allow'), open: then?.open };
  if (!doubt && !rules.items.some((x) => /^(ms-|all:manuscripts$)/i.test(x.ref))) return done;
  for (const { path } of record.files.filter((f) => /^manuscripts\/ms-[a-z0-9-]+\/manuscript\.json$/i.test(f?.path || ''))) {
    const msId = path.split('/')[1], its = isOfDraft(msId), meta = await read(path).catch(() => null);
    const chapters = chaptersOf(meta).map((c) => ({ names: namesOf(meta, c), n: formatChapterKey(Number(c.n)), label: c.title }));
    const allowed = (doc, c) => doc.allow.some((x) => its(x) && c.names.includes(nameInRule(x)));
    const whole = matchExclusion({ items: rules.items.filter((x) => !its(x)), allow: rules.allow }, msId, { kind: 'manuscript' });
    if (doubt || whole) {
      if (!matchExclusion({ items: now.items.filter((x) => !its(x)), allow: now.allow }, msId, { kind: 'manuscript' }) && (await closeDrafts(base, [msId], { label: meta?.title, always: true })).length) done.push({ msId });
      continue;
    }
    if (!isGuarded(rules, msId)) continue;
    const known = knownIn(rules, msId), open = (c) => known(c.names) || allowed(rules, c);
    const names = await closeByName(base, msId, chapters.filter((c) => !open(c) && !allowed(now, c)), chapters.filter(open).flatMap((c) => c.names));
    if (names.length) done.push({ msId, names });
  }
  return done;
}
export async function openAgain(base, closed) {
  for (const { msId, names } of closed || []) await (names ? openByName(base, msId, names) : openDrafts(base, [msId]));
}

/** The same for the chapters that come back with a day, `[{ path, buf }]`: `list` is the draft's `manuscript.json` of that day. */
export async function closeChaptersBack(base, msId, list, comingBack) {
  let then;
  try { then = JSON.parse(String(list)); } catch { return; } // it names none of them, and what no list names is closed
  const low = (name) => String(name).normalize('NFC').toLowerCase(), texts = new Map(comingBack.map((x) => [low(x.path.split('/').pop()), x.buf]));
  // A file that is there already with these very words may be another chapter's now.
  const here = (c) => fs.readFile(safeResolve(base, 'manuscripts', msId, c.file)).catch(() => null);
  await closeAsThen(base, msId, await Promise.all(chaptersOf(then).filter((c) => typeof c.file === 'string').map(async (c) => ({ names: namesOf(then, c), label: c.title, text: texts.get(low(c.file)) || (await here(c)) }))));
}

/** The drafts in which a number is another chapter's when these files come back. */
export async function draftsRenumbered(base, comingBack) {
  const out = [], numbers = (meta) => new Map(chaptersOf(meta).map((c) => [Number(c.n), namesOf(meta, c)[0]]));
  for (const x of comingBack) {
    const msId = /^manuscripts\/([^/]+)\/manuscript\.json$/i.exec(x.path)?.[1];
    if (!msId) continue;
    const [now, then] = await Promise.all([fs.readFile(safeResolve(base, ...x.path.split('/'))).catch(() => '{}'), x.buf].map(async (b) => { try { return numbers(JSON.parse(String(await b))); } catch { return null; } }));
    if (!now || !then || [...then].some(([n, own]) => now.get(n) !== own)) out.push(msId);
  }
  return out;
}

/** Before a draft goes back to a day: a chapter that agents may read now, and whose file `stays`, can still be read when no list names it any more. */
export async function keepChaptersOpen(base, msId, stays) {
  await openChapters(base, msId, await namesOfOpenFiles(base, msId, await readPrivacyDoc(base), stays));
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

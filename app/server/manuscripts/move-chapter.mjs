// A chapter goes to another book, with what belongs to it: its words, its plan, its versions, the margin notes and
// changes beside it, what you asked about it, the links in your notes that name it and what an agent may know about it.
// Everything is written into the other book before it is taken from this one, so nothing is ever in one place only, and
// what is taken lies in the trash. One Step back (`moveBack`) is the same move the other way, under the number it had.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, atomicWriteJson, copyToTrash, ensureDir, moveToTrash, readJsonIfExists, safeResolve, todayIso } from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { getExclusions, matchExclusion } from '../memory/privacy.mjs';
import { alsoClosedAs } from '../notes/privacy.mjs';
import { isObsidianImportRunning } from '../notes/obsidian-state.mjs';
import { acknowledgeLocalFileChange } from '../sync/identical-hold.mjs';
import { wordsIn } from '../../ui/studio/count.js';
import { computeNextN, getDraft, keepNumbersFor } from './draft.mjs';
import { formerFiles } from './former-files.mjs';
import {
  assertManuscriptId, chapterFileName, chapterNameBeside, formatChapterId, formatChapterKey, manuscriptDir, manuscriptMetaPath,
  manuscriptVersionsDir, manuscriptVersionsTextDir, parseChapterN, readChapterBytes, withManuscriptLock,
} from './paths.mjs';
import { createVersionSnapshot } from './versions.mjs';

const movesDir = (archiveDir) => safeResolve(archiveDir, '.alexandria', 'chapter-moves');
const PICTURE = /\]\(pictures\/([^)\s]+)\)/g;

const readMeta = async (archiveDir, ms) => {
  const meta = await readJsonIfExists(manuscriptMetaPath(archiveDir, ms), null);
  if (!meta || typeof meta !== 'object') throw httpError(404, 'Manuscript not found.');
  return meta;
};
const list = async (dir) => fs.readdir(dir).catch(() => []);
const json = async (file) => readJsonIfExists(file, null).catch(() => null);
/** Both books at once, always taken in the same order, so that two moves never wait for each other. */
const both = (archiveDir, a, b, fn) => {
  const [first, second] = [a, b].sort();
  return withManuscriptLock(archiveDir, first, () => withManuscriptLock(archiveDir, second, fn));
};

async function chapterOf(archiveDir, from, rawN, to) {
  assertManuscriptId(from);
  assertManuscriptId(to);
  if (from.toLowerCase() === to.toLowerCase()) throw httpError(400, 'The chapter is in that book already.');
  const n = parseChapterN(rawN, 'n');
  await keepNumbersFor(archiveDir, `${from}/${n}`); // a file you added by hand gets its number written down first
  const meta = await readMeta(archiveDir, from), index = (meta.chapters || []).findIndex((c) => Number(c?.n) === n);
  if (index < 0) throw httpError(404, 'That chapter is not in this book.');
  return { n, meta, index, entry: meta.chapters[index] };
}

const askedOf = async (archiveDir, ms, n) => {
  const dir = safeResolve(manuscriptDir(archiveDir, ms), 'asked');
  let count = 0;
  for (const name of (await list(dir)).filter((f) => /^a-\d+\.json$/.test(f))) {
    const job = await json(safeResolve(dir, name));
    if (job && [job.about?.n, ...(job.changes || []).map((c) => c.n ?? c.chapter)].some((x) => Number(x) === n)) count++;
  }
  return count;
};
const disagreementsOf = async (archiveDir, ms, n) => {
  const all = await json(safeResolve(manuscriptDir(archiveDir, ms), 'disagreements.json'));
  return (Array.isArray(all) ? all : []).filter((d) => [d?.first?.chapter, d?.second?.chapter].includes(n) && d.first?.chapter !== d.second?.chapter).length;
};

/** What to say before it moves, in one line, or ''. */
export async function beforeMoving(archiveDir, from, rawN, to) {
  const { n, meta } = await chapterOf(archiveDir, from, rawN, to);
  const there = await readMeta(archiveDir, to);
  const asked = await askedOf(archiveDir, from, n), odd = await disagreementsOf(archiveDir, from, n);
  const stays = [
    asked && (asked === 1 ? 'the work you asked of agents on it' : `${asked} pieces of work you asked of agents on it`),
    odd && (odd === 1 ? 'one disagreement with another chapter' : `${odd} disagreements with other chapters`),
  ].filter(Boolean);
  const rules = await getExclusions(archiveDir);
  const closed = (ms, ref) => Boolean(matchExclusion(rules, ref, { manuscriptId: ms, kind: 'chapter' }));
  // Its own rule goes with it: what opens is only what the book it is in had closed.
  const own = rules.items.some((r) => r.ref === `${from}/${formatChapterKey(n)}`);
  const opens = !own && closed(from, from) && !closed(to, to);
  return [
    stays.length && `Stays in “${meta.title}”: ${stays.join(' and ')}.`,
    opens && `Agents can read it in “${there.title}”.`,
  ].filter(Boolean).join(' ');
}

// ---------- what goes along ----------
async function movePlan(archiveDir, from, to, n, m, title) {
  const dir = safeResolve(manuscriptDir(archiveDir, from), 'plans');
  const mine = (await list(dir)).filter((f) => /\.md$/i.test(f) && Number(/^(\d+)/.exec(f)?.[1]) === n).sort();
  if (!mine.length) return;
  const into = safeResolve(manuscriptDir(archiveDir, to), 'plans');
  await ensureDir(into);
  await atomicWriteFile(safeResolve(into, chapterFileName(m, title)), await fs.readFile(safeResolve(dir, mine[0])));
  for (const f of mine) await moveToTrash(archiveDir, safeResolve(dir, f));
}

/** Every version of the book it leaves that had other words or another title of it: kept in the other one as a version of this chapter alone. */
async function moveVersions(archiveDir, from, to, n, m) {
  const dir = manuscriptVersionsDir(archiveDir, from), into = manuscriptVersionsDir(archiveDir, to);
  const made = [];
  let last = '';
  for (const name of (await list(dir)).filter((f) => /^[^.].*\.json$/.test(f)).sort()) {
    const version = await json(safeResolve(dir, name)), entry = version?.entries?.find((e) => Number(e.n) === n);
    if (!entry?.textFile || `${entry.rev}\n${entry.title}` === last) continue;
    last = `${entry.rev}\n${entry.title}`;
    const words = await fs.readFile(safeResolve(manuscriptVersionsTextDir(archiveDir, from), path.basename(entry.textFile))).catch(() => null);
    if (!words) continue;
    await ensureDir(manuscriptVersionsTextDir(archiveDir, to));
    const textFile = `${formatChapterKey(m)}-${path.basename(entry.textFile).replace(/^\d+-/, '')}`;
    await atomicWriteFile(safeResolve(manuscriptVersionsTextDir(archiveDir, to), textFile), words);
    let id = String(version.id);
    for (let i = 2; await json(safeResolve(into, `${id}.json`)); i++) id = `${version.id}-${i}`;
    const moved = { ...entry, n: m, nn: formatChapterKey(m), textFile, part: null };
    await atomicWriteJson(safeResolve(into, `${id}.json`), { id, at: version.at, name: version.name ?? null, auto: Boolean(version.auto), only: true, words: moved.words || 0, chapters: 1, order: [{ n: m, title: moved.title }], entries: [moved] });
    made.push(id);
  }
  return made;
}

async function moveSuggestions(archiveDir, from, to, n, m) {
  const file = (ms) => safeResolve(manuscriptDir(archiveDir, ms), 'suggestions.json');
  const here = await json(file(from));
  if (!Array.isArray(here)) return;
  const going = here.filter((s) => s?.chapter === n);
  if (!going.length) return;
  const raw = await json(file(to)), there = Array.isArray(raw) ? raw : [];
  if (raw && !Array.isArray(raw)) await copyToTrash(archiveDir, file(to));
  let next = there.reduce((max, s) => Math.max(max, Number(/^s-(\d+)$/.exec(s?.id)?.[1]) || 0), 0);
  await atomicWriteJson(file(to), [...there, ...going.map((s) => ({ ...s, id: 's-' + String(++next).padStart(4, '0'), chapter: m }))]);
  await copyToTrash(archiveDir, file(from));
  await atomicWriteJson(file(from), here.filter((s) => s?.chapter !== n));
}

/** `ms-a/03` and what stands under it (`ms-a/03:…`), wherever it is named in `value`. */
const renamed = (value, was, now) => {
  if (typeof value === 'string') return value === was || (value.startsWith(was) && /^[:@#?]/.test(value.slice(was.length))) ? now + value.slice(was.length) : value;
  if (Array.isArray(value)) return value.map((x) => renamed(x, was, now));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, x]) => [k, renamed(x, was, now)]));
  return value;
};

/** Marks and notes kept on the chapter as on a page you read. */
async function moveMarks(archiveDir, from, to, was, now) {
  const file = (ms) => safeResolve(archiveDir, 'notes', `${ms}.jsonl`);
  const lines = (await fs.readFile(file(from), 'utf8').catch(() => '')).split(/\r?\n/).filter((l) => l.trim());
  const going = [], staying = [];
  for (const line of lines) {
    let row = null;
    try { row = JSON.parse(line); } catch { /* kept where it is */ }
    if (row && (row.textId === was)) going.push(JSON.stringify(renamed(row, was, now))); else staying.push(line);
  }
  if (!going.length) return;
  const there = (await fs.readFile(file(to), 'utf8').catch(() => '')).split(/\r?\n/).filter((l) => l.trim());
  await ensureDir(safeResolve(archiveDir, 'notes'));
  await atomicWriteFile(file(to), [...there, ...going].join('\n') + '\n', 'utf8');
  await copyToTrash(archiveDir, file(from));
  await atomicWriteFile(file(from), staying.length ? staying.join('\n') + '\n' : '', 'utf8');
}

/** What you asked about it is asked about it still. */
async function moveQuestions(archiveDir, from, to, was, now) {
  const dir = safeResolve(archiveDir, 'summons');
  for (const name of (await list(dir)).filter((f) => f.endsWith('.json'))) {
    const thread = await json(safeResolve(dir, name));
    if (!thread) continue;
    const along = (anchor) => {
      const next = renamed(anchor, was, now);
      if (JSON.stringify(next) === JSON.stringify(anchor)) return anchor;
      return next.workId === from ? { ...next, workId: to } : next;
    };
    const next = { ...thread, ...(thread.anchor && { anchor: along(thread.anchor) }), ...(Array.isArray(thread.turns) && { turns: thread.turns.map((t) => (t?.anchor ? { ...t, anchor: along(t.anchor) } : t)) }) };
    if (JSON.stringify(next) !== JSON.stringify(thread)) await atomicWriteJson(safeResolve(dir, name), next);
  }
}

/** A link in a note of yours that leads to the chapter leads to it where it is now. Only the address changes. */
async function moveLinks(archiveDir, was, now) {
  const address = new RegExp(`(#studio/)${was.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'g');
  for (const root of ['notes', 'yours']) {
    const dir = safeResolve(archiveDir, 'memory', root);
    for (const found of await fs.readdir(dir, { recursive: true, withFileTypes: true }).catch(() => [])) {
      if (!found.isFile() || !/\.(md|canvas)$/i.test(found.name)) continue;
      const file = path.join(found.parentPath, found.name), text = await fs.readFile(file, 'utf8').catch(() => '');
      const next = text.replace(address, `$1${now}`);
      if (next === text) continue;
      await copyToTrash(archiveDir, file);
      await atomicWriteFile(file, next, 'utf8');
    }
  }
}

/** Its pictures are copied over; one whose name another picture there has gets a new name, also in the chapter. */
async function copyPictures(archiveDir, from, to, text) {
  let out = text;
  for (const [, name] of text.matchAll(PICTURE)) {
    let file, words;
    try { file = safeResolve(manuscriptDir(archiveDir, from), 'pictures', decodeURIComponent(name)); words = await fs.readFile(file); } catch { continue; }
    const dir = safeResolve(manuscriptDir(archiveDir, to), 'pictures'), ext = path.extname(file), stem = path.basename(file, ext);
    await ensureDir(dir);
    let called = path.basename(file), same = null;
    for (const other of (await list(dir)).filter((f) => path.extname(f) === ext)) if (!same && (await fs.readFile(safeResolve(dir, other)).catch(() => null))?.equals(words)) same = other;
    if (same) called = same;
    for (let i = 2; !same; i++) {
      const there = await fs.readFile(safeResolve(dir, called)).catch(() => null);
      if (!there) { await atomicWriteFile(safeResolve(dir, called), words); break; }
      called = `${stem}-${i}${ext}`;
    }
    if (called !== path.basename(file)) out = out.split(`](pictures/${name})`).join(`](pictures/${encodeURIComponent(called)})`);
  }
  return out;
}

// ---------- the move ----------
/** Where it goes in the other book: after the last chapter of the part, or where it stood before (`at`). */
function placeIn(chapters, parts, part, at) {
  if (Number.isInteger(at)) return Math.max(0, Math.min(at, chapters.length));
  if (part == null) return chapters.length;
  const order = parts.map((p) => p.n);
  let place = 0;
  chapters.forEach((c, i) => { if (c.part == null || order.indexOf(c.part) <= order.indexOf(part)) place = i + 1; });
  return place;
}

async function carry(archiveDir, from, rawN, to, { part = null, asN = null, at = null, versions = true } = {}) {
  if (isObsidianImportRunning(archiveDir)) throw httpError(409, 'Wait until your notes are in.');
  await getDraft(archiveDir, from);
  await getDraft(archiveDir, to); // finishes what an import left undone, in either book
  const { n } = await chapterOf(archiveDir, from, rawN, to);
  return both(archiveDir, from, to, async () => {
    const left = await readMeta(archiveDir, from), right = await readMeta(archiveDir, to);
    const index = (left.chapters || []).findIndex((c) => Number(c?.n) === n), entry = left.chapters?.[index];
    if (!entry) throw httpError(404, 'That chapter is not in this book.');
    const msDir = manuscriptDir(archiveDir, from), toDir = manuscriptDir(archiveDir, to);
    const read = await readChapterBytes(msDir, entry, null, left.chapters);
    if (!read.exists) throw httpError(409, 'The file of this chapter is not there.');
    const parts = Array.isArray(right.parts) ? right.parts : [];
    const into = parts.length ? (parts.some((p) => p.n === part) ? part : Number.isInteger(at) ? null : parts.at(-1).n) : null;
    const chapters = [...(right.chapters || [])];
    const m = asN && !chapters.some((c) => Number(c.n) === asN) ? asN : await computeNextN(archiveDir, to, right);
    const was = `${from}/${formatChapterKey(n)}`, now = formatChapterId(to, m);

    // Both books are kept as they are now.
    await createVersionSnapshot(archiveDir, from, { meta: left, auto: true, once: true });
    if (chapters.length) await createVersionSnapshot(archiveDir, to, { meta: right, auto: true, once: true });

    // What is closed to agents is closed where it goes before a word of it is there.
    await alsoClosedAs(archiveDir, was, now);

    const text = read.text, placed = await copyPictures(archiveDir, from, to, text);
    const buf = placed === text ? read.buf : Buffer.from(placed, 'utf8');
    await ensureDir(toDir);
    const file = await chapterNameBeside(toDir, chapterFileName(m, entry.title), null, { next: buf, theirs: (name) => chapters.some((c) => c.file === name) });
    const taken = await fs.readFile(safeResolve(toDir, file)).catch(() => null);
    if (taken && !taken.equals(buf)) await moveToTrash(archiveDir, safeResolve(toDir, file));
    await atomicWriteFile(safeResolve(toDir, file), buf);
    const made = versions ? await moveVersions(archiveDir, from, to, n, m) : [];
    const words = wordsIn(placed), rev = crypto.createHash('sha256').update(buf).digest('hex');
    const { formerFiles: _names, ...kept } = entry;
    const moved = { ...kept, id: now, manuscriptId: to, n: m, file, ...formerFiles({ file }, file), part: into, words, rev: read.rev === rev ? read.rev : (await readChapterBytes(toDir, { n: m, file }, null, [])).rev, lastEdited: todayIso() };
    chapters.splice(placeIn(chapters, parts, into, at), 0, moved);
    await atomicWriteJson(manuscriptMetaPath(archiveDir, to), { ...right, words: chapters.reduce((sum, c) => sum + (Number(c.words) || 0), 0), nextN: Math.max(m + 1, Number(right.nextN) || 1), chapters });

    // It is in the other book now: from here on it is taken from this one.
    const rest = left.chapters.filter((_, i) => i !== index);
    await atomicWriteJson(manuscriptMetaPath(archiveDir, from), { ...left, words: rest.reduce((sum, c) => sum + (Number(c.words) || 0), 0), nextN: Math.max(n + 1, Number(left.nextN) || 1), chapters: rest });
    await moveToTrash(archiveDir, read.fullPath);
    await movePlan(archiveDir, from, to, n, m, entry.title);
    await moveSuggestions(archiveDir, from, to, n, m);
    await moveMarks(archiveDir, from, to, was, now);
    await moveQuestions(archiveDir, from, to, was, now);
    await moveLinks(archiveDir, was, now);
    for (const ms of [from, to]) await acknowledgeLocalFileChange(archiveDir, `manuscripts/${ms}`, { prefix: true }).catch(() => {});
    return { from, n, to, m, index, part: entry.part ?? null, made };
  });
}

/** Moves chapter `n` of `from` to the end of `to`, or of its part `part`. -> `{ chapter, move }` */
export async function moveChapter(archiveDir, from, rawN, body = {}) {
  const done = await carry(archiveDir, from, rawN, String(body.to || ''), { part: Number.isInteger(body.part) ? body.part : null });
  const id = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  await ensureDir(movesDir(archiveDir));
  await atomicWriteJson(safeResolve(movesDir(archiveDir), `${id}.json`), done);
  return { chapter: formatChapterId(done.to, done.m), n: done.m, move: id };
}

/** One Step back: the chapter comes back under its number to its place, with what was written on it since. */
export async function moveBack(archiveDir, id) {
  const file = /^\d+-[0-9a-f]+$/.test(id) ? safeResolve(movesDir(archiveDir), `${id}.json`) : null;
  const done = file && await json(file);
  if (!done) throw httpError(404, 'There is nothing to step back from.');
  await carry(archiveDir, done.to, done.m, done.from, { asN: done.n, at: done.index, part: done.part, versions: false });
  for (const version of done.made || []) await moveToTrash(archiveDir, safeResolve(manuscriptVersionsDir(archiveDir, done.to), `${version}.json`));
  await fs.rm(file, { force: true });
  return { chapter: formatChapterId(done.from, done.n), n: done.n };
}

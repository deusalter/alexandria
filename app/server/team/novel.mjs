// What belongs to a novel besides its chapters: the folders of notes you keep for it. Said once for each novel, in
// manuscripts/<id>/belongs.json: { "folders": ["The Salt Assize"], "showFirst": false }. Until you say it, a folder with
// the novel's own name is taken for it. showFirst: what an agent does to this novel waits until you have seen it.
import fs from 'node:fs/promises';
import { atomicWriteJson, moveToTrash, safeResolve } from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { getDraft } from '../manuscripts/draft.mjs';
import { assertManuscriptId, formatChapterId, manuscriptDir, manuscriptMetaPath, withManuscriptLock } from '../manuscripts/paths.mjs';
import { filterOutboundItems } from '../memory/privacy.mjs';
import { listNotes, validateRelPath } from '../notes/store.mjs';
import { castFor } from '../people/index.mjs';
import { keyOf } from '../people/cast.mjs';

const filePath = (archiveDir, id) => safeResolve(manuscriptDir(archiveDir, id), 'belongs.json');
const under = (path, folder) => path.toLowerCase().startsWith(folder.toLowerCase() + '/');
export const inFolders = (path, folders) => folders.some((f) => under(path, f));

async function metaOf(archiveDir, id) {
  assertManuscriptId(id); try { return JSON.parse(await fs.readFile(manuscriptMetaPath(archiveDir, id), 'utf8')); } catch (e) { if (e.code === 'ENOENT') throw httpError(404, `Manuscript "${id}" not found.`); throw e; }
}
const everyNote = async (archiveDir) => (await listNotes(archiveDir, { limit: 5000 })).notes.filter((n) => n.kind === 'markdown');
const foldersOf = (notes) => { const all = new Set(); for (const n of notes) { const p = (n.folder || '').split('/').filter(Boolean); p.forEach((_, i) => all.add(p.slice(0, i + 1).join('/'))); } return [...all]; };
const nameOf = (path) => path.slice(path.lastIndexOf('/') + 1);

/** { id, title, folders, showFirst, guessed }: guessed when you have not said it yet. */
export async function novelOf(archiveDir, id, notes = null) {
  const { title } = await metaOf(archiveDir, id); let said = null;
  try { const o = JSON.parse(await fs.readFile(filePath(archiveDir, id), 'utf8')); if (o && Array.isArray(o.folders)) said = o; } catch (e) { if (e.code !== 'ENOENT' && !(e instanceof SyntaxError)) throw e; }
  if (said) return { id, title, folders: said.folders.filter((f) => typeof f === 'string' && f), showFirst: said.showFirst === true, guessed: false };
  const like = foldersOf(notes || await everyNote(archiveDir)).filter((f) => keyOf(nameOf(f)) === keyOf(title || '')).sort((a, b) => a.length - b.length);
  return { id, title, folders: like.slice(0, 1), showFirst: false, guessed: true };
}

export async function sayNovel(archiveDir, id, body) {
  const was = await novelOf(archiveDir, id), folders = body?.folders === undefined ? was.folders : body.folders, showFirst = body?.showFirst === undefined ? was.showFirst : body.showFirst;
  if (!Array.isArray(folders) || folders.length > 40 || typeof showFirst !== 'boolean') throw httpError(400, 'Say folders (a list) and showFirst (true or false).');
  const clean = [...new Set(folders.map((f) => validateRelPath(f)))], there = new Set(foldersOf(await everyNote(archiveDir)).map((f) => f.toLowerCase()));
  const none = clean.find((f) => !there.has(f.toLowerCase())); if (none) throw httpError(404, `There is no folder "${none}" with notes in it.`);
  await withManuscriptLock(archiveDir, id, async () => {
    const file = filePath(archiveDir, id); try { JSON.parse(await fs.readFile(file, 'utf8')); } catch (e) { if (e instanceof SyntaxError) await moveToTrash(archiveDir, file); else if (e.code !== 'ENOENT') throw e; }   // somebody's hand was in it
    await atomicWriteJson(file, { folders: clean, showFirst });
  });
  return novelOf(archiveDir, id);
}

/** The novel a note belongs to: { novel } or, when that cannot be told, { among: [{ id, title }] } to choose from once. */
export async function novelOfNote(archiveDir, path) {
  const rel = validateRelPath(path), notes = await everyNote(archiveDir), all = [];
  for (const e of await fs.readdir(safeResolve(archiveDir, 'manuscripts'), { withFileTypes: true }).catch(() => [])) if (e.isDirectory()) try { all.push(await novelOf(archiveDir, e.name, notes)); } catch { /* no manuscript */ }
  const deep = (n) => Math.max(0, ...n.folders.filter((f) => under(rel, f)).map((f) => f.length)), its = all.filter(deep).sort((a, b) => deep(b) - deep(a));
  return its.length && !(its[1] && deep(its[1]) === deep(its[0])) ? { novel: its[0] } : { among: (its.length ? its : all).map(({ id, title }) => ({ id, title })) };
}

/**
 * What an agent may work on in this novel, and where what you pointed at is found in it.
 * about: { n } a chapter, { n, part: { words, before, after, at } } words in it, { path } a note, { name } somebody or a place.
 */
export async function reachOf(archiveDir, novel, about) {
  const [draft, notes, cast] = await Promise.all([getDraft(archiveDir, novel.id), everyNote(archiveDir), castFor(archiveDir, novel.id, { now: true }).catch(() => ({ lines: [] }))]);
  const { allowed } = await filterOutboundItems(archiveDir, draft.manuscript.chapters.map((c) => ({ ref: formatChapterId(novel.id, c.n), manuscriptId: novel.id, kind: 'chapter', text: '' })));
  const open = new Set(allowed.map((x) => x.ref)), chapters = draft.manuscript.chapters.map((c) => ({ n: c.n, ref: formatChapterId(novel.id, c.n), title: c.title || '', summary: c.summary || '', words: c.words, open: open.has(formatChapterId(novel.id, c.n)) }));
  const its = notes.filter((n) => inFolders(n.path, novel.folders)).map((n) => ({ path: n.path, title: n.title || nameOf(n.path).replace(/\.md$/i, ''), also: n.aliases || [], words: n.words, open: n.allowAgents }));
  const page = about.path && its.find((n) => n.path.toLowerCase() === about.path.toLowerCase()), called = about.name || page?.title || '';
  const words = (s) => keyOf(s).split(/\s+/).filter(Boolean), alike = (a, b) => { const x = words(a), y = words(b); return x.length && y.length && (x.every((w) => y.includes(w)) || y.every((w) => x.includes(w))); };
  const line = called && (cast.lines.find((l) => [l.name, ...l.also].some((s) => keyOf(s) === keyOf(called))) || cast.lines.find((l) => alike(l.name, called)));
  const own = page || (called && (its.find((n) => [n.title, ...n.also].some((s) => keyOf(s) === keyOf(called))) || its.find((n) => alike(n.title, called)))) || null;
  const where = line ? Object.keys(line.at).map(Number).sort((a, b) => a - b).filter((n) => chapters.some((c) => c.n === n && c.open)) : [];
  return { draft, chapters, notes: its, name: line?.name || about.name || null, page: own?.open ? own.path : null, where: about.n && !where.includes(about.n) ? [about.n, ...where] : where };
}

import { displayBook } from '../book-title.mjs';
// What a page of an earlier day is called where you know it from. The history knows files; you know a book, a source, a
// question. A page that is still there has the name it has now, one that is gone the name it had on that day.
import fs from 'node:fs/promises';
import path from 'node:path';

import { parseFrontMatter } from '../front-matter.mjs';
import { safeResolve } from '../fs-atomic.mjs';
import { listTrash } from '../import/works.mjs';
import { readDay, readHistoryObject } from './engine.mjs';

const AT_ONCE = 24; // files read at the same time
const FEW_WORDS = 9;

const word = (v) => (typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ') : null);
const json = (text) => { try { return JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch { return null; } };
/** 'w-moby-dick' is 'Moby dick', when nothing says its title any more. */
const plain = (id) => {
  const words = id.replace(/^(w|ms|proj)-/, '').replace(/[-_]+/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : id;
};
const by = (work) => (work?.author === 'Unknown' ? null : word(work?.author));
const said = (text) => {
  const words = (word(text) || '').split(' ').filter(Boolean);
  return words.length ? `“${words.slice(0, FEW_WORDS).join(' ')}${words.length > FEW_WORDS ? '…' : ''}”` : null;
};

/** `(path) -> { name, of }`, or null when the file's own name says it best (a note). `of` is what it belongs to, or null. */
function namer(now, then, trashed) {
  const kept = new Map();
  const held = (key, get) => { if (!kept.has(key)) kept.set(key, get().catch(() => null)); return kept.get(key); };
  const read = { now: (rel) => held('now ' + rel, () => now(rel)), then: (rel) => held('then ' + rel, () => then(rel)) };
  const once = async (rel) => (await read.now(rel)) ?? (await read.then(rel)) ?? '';
  const book = async (id) => {
    const meta = displayBook(json(await once(`books/${id}/meta.json`)));
    if (word(meta?.title)) return { name: word(meta.title), of: by(meta) };
    const gone = (await trashed()).find((x) => x.originalId === id);
    return { name: word(gone?.title) || plain(id), of: by(gone) };
  };

  return async (rel) => {
    const parts = rel.split('/'), [top, area, third] = parts, stem = path.posix.basename(rel).replace(/\.[^.]+$/, '');
    if (top === 'books' && parts.length > 2) return book(area);
    if (top === 'notes' && parts.length === 2 && rel.endsWith('.jsonl')) return book(stem);
    if (top === 'manuscripts' && parts.length === 3) {
      const list = `manuscripts/${area}/manuscript.json`, about = json(await once(list)), draft = word(about?.title) || plain(area);
      if (rel === list) return { name: draft, of: null };
      for (const text of [await read.now(list), await read.then(list)]) {
        const all = [json(text)?.chapters].flat().filter(Boolean), its = all.find((c) => c.file === third);
        if (its) return { name: word(its.title) || (about?.kind === 'essay' ? 'Untitled' : `Chapter ${all.indexOf(its) + 1}`), of: draft }; // counted as the Studio counts them, not by the number of its file
      }
      return null;
    }
    if (top === 'scholar' && area === 'sources' && parts.length === 3) {
      const source = json(await once(rel)), who = source?.author?.[0] || source?.editor?.[0], year = source?.issued?.['date-parts']?.[0]?.[0];
      return { name: word(source?.title) || plain(stem), of: [word(who?.family) || word(who?.literal), year].filter(Boolean).join(', ') || null };
    }
    if (top === 'scholar' && area === 'quotations' && parts.length === 3) {
      const taken = json(await once(rel));
      return { name: said(taken?.quote) || 'A quotation', of: word(taken?.workTitle) };
    }
    if (top === 'scholar' && area === 'projects' && parts.length > 3) {
      const project = word(json(await once(`scholar/projects/${third}/project.json`))?.title) || plain(third);
      if (parts[3] === 'project.json') return { name: project, of: null };
      const { fm, body } = parseFrontMatter(await once(rel));
      return { name: word(fm.title) || said(body) || 'A line', of: project };
    }
    if (top === 'summons' && parts.length === 2) {
      const talk = json(await once(rel)), first = talk?.prompt || talk?.turns?.find?.((t) => t?.by === 'you')?.text;
      return { name: said(first) || 'A conversation', of: null };
    }
    if (top === 'discoveries' && /^d-.*\.json$/.test(area || '')) {
      const found = json(await once(rel));
      return { name: word(found?.title) || word(found?.thesis) || 'A discovery', of: null };
    }
    if (rel === 'proposals/notes.jsonl') return { name: 'Proposed notes', of: null };
    return null;
  };
}

const reader = (base) => (rel) => fs.readFile(safeResolve(base, ...rel.split('/')), 'utf8');
const trashOf = (base) => { let list = null; return () => (list ??= listTrash(base).then((r) => r.items, () => [])); };

/** A file as it was on this day. */
function readerOf(base, snapshotId) {
  let day = null;
  return async (rel) => {
    day ??= readDay(base, snapshotId).then((d) => new Map((d?.files || []).map((f) => [f.path, f])));
    const f = (await day).get(rel);
    return f?.obj && !f.referenceOnly ? (await readHistoryObject(base, f.obj, f.sha256))?.toString('utf8') : null;
  };
}

/** What one page is called now, or was on this day when it is gone. */
export const nameOfPage = (archiveDir, rel, snapshotId = null) => { const base = path.resolve(archiveDir); return namer(reader(base), snapshotId ? readerOf(base, snapshotId) : async () => null, trashOf(base))(rel); };

const longDay = (day) => (/^\d{4}-\d{2}-\d{2}$/.test(day || '') ? new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : null);

/** A day of the daybook goes by its title, or by its date when it has none; a chapter without a title by its number. */
async function nameWithin(archiveDir, rel) {
  const file = path.posix.basename(rel).replace(/\.[^.]+$/, '');
  if (rel === 'memory/yours/words.jsonl') return 'Words you looked up';
  if (rel.startsWith('memory/yours/') || rel.startsWith('memory/her/')) {
    const [, day, slug] = /^(\d{4}-\d{2}-\d{2})(?:-(.+))?$/.exec(file) || [];
    const { fm } = parseFrontMatter(await reader(path.resolve(archiveDir))(rel).then((t) => t.replace(/^\uFEFF/, ''), () => '')), title = word(fm.title);
    if (title) return longDay(title) || title;
    const date = longDay(day) || longDay(fm.date);
    return slug && plain(slug).toLowerCase() !== date?.toLowerCase() ? plain(slug) : date || file;
  }
  const chapter = /^manuscripts\/[^/]+\/(\d+)(?:-chapter)?\.md$/.exec(rel);
  return (await nameOfPage(archiveDir, rel).catch(() => null))?.name || (chapter ? `Chapter ${Number(chapter[1])}` : file);
}

const MOST_LETTERS = 70; // the name of a day is cut at 120, and the date at its end is to stay
const short = (name) => (name.length > MOST_LETTERS ? `${name.slice(0, MOST_LETTERS).replace(/\s+\S*$/, '')}…` : name);

/** What the copy is called that is kept before you go back to a day, undo that, or bring back one page of it. */
export async function nameOfCopyBefore(archiveDir, day, rel = null, { undo = false } = {}) {
  const then = longDay(day);
  if (undo) return 'Before going back was undone';
  if (!rel) return then ? `Before going back to ${then}` : 'Before going back';
  return `Before ${short(await nameWithin(archiveDir, rel))} came back${then ? ` from ${then}` : ''}`;
}

/** The files of a day (`getHistoryDay`), each that has changed or is gone with its `name`, and with `of`. */
export async function withNames(archiveDir, snapshotId, files) {
  const base = path.resolve(archiveDir);
  const nameOf = namer(reader(base), readerOf(base, snapshotId), trashOf(base)), out = [...files], wanted = out.map((f, i) => [f, i]).filter(([f]) => f.status === 'changed' || f.status === 'removed-since');
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let next = wanted.pop(); next; next = wanted.pop()) {
      const [f, i] = next, got = await nameOf(f.path).catch(() => null);
      if (got) out[i] = { ...f, ...got };
    }
  }));
  return out;
}

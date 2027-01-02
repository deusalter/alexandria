// Single source of truth for per-book / per-manuscript leave-out lists (`knows-left-out.json`).
// Every way of asking an agent about a book or manuscript (Reader Ask, Explain, Quick Ask,
// Studio Ask, Notes Ask, Work Asked, Suggestions, Disagreements) asks `bookAllowance` here
// whether a chapter, note, plan, or item may go along for this book.
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { withArchiveLock } from './lock.mjs';

function isValidWorkOrMsId(id) {
  return typeof id === 'string' && /^(?:w|ms)-[a-z0-9._-]+$/i.test(id.trim());
}

function leftOutFilePath(archiveDir, workId) {
  const folder = workId.startsWith('ms-') ? 'manuscripts' : 'books';
  return safeResolve(archiveDir, folder, workId, 'knows-left-out.json');
}

export async function readBookLeftOut(archiveDir, workId) {
  if (!isValidWorkOrMsId(workId)) {
    return { version: 1, workId: workId || '', leftOut: [] };
  }
  const cleanWorkId = workId.trim();
  const raw = await readJsonIfExists(leftOutFilePath(archiveDir, cleanWorkId), null);
  const leftOut = (Array.isArray(raw?.leftOut) ? raw.leftOut : [])
    .filter((x) => x && typeof x.ref === 'string' && x.ref.trim())
    .map((x) => ({
      ref: x.ref.trim(),
      kind: typeof x.kind === 'string' && x.kind.trim() ? x.kind.trim() : 'item',
      label: typeof x.label === 'string' ? x.label.trim() : '',
      addedAt: typeof x.addedAt === 'string' ? x.addedAt : null,
    }));
  return { version: 1, workId: cleanWorkId, leftOut };
}

/**
 * Add or remove a ref (thread id `s-...`, note id `a-...`, chapter/block `t-...`/`ms-...`,
 * linked note `note:...`, or category `kind:story` / `kind:plan` / `kind:notes` / `kind:earlier-questions` / `kind:earlier-places`)
 * from this book or manuscript's "leave out" list.
 */
export async function setBookLeftOut(archiveDir, workId, { ref, kind = 'item', label = '', leaveOut = true } = {}) {
  if (!isValidWorkOrMsId(workId)) {
    throw httpError(400, 'Invalid book or manuscript id.');
  }
  const cleanWorkId = workId.trim();
  const cleanRef = typeof ref === 'string' ? ref.trim() : '';
  if (!cleanRef || /[\0\\]/.test(cleanRef) || cleanRef.includes('..')) {
    throw httpError(400, 'A valid ref is required.');
  }
  const resolvedArchiveDir = path.resolve(archiveDir);
  const isMs = cleanWorkId.startsWith('ms-');
  const metaPath = safeResolve(resolvedArchiveDir, isMs ? 'manuscripts' : 'books', cleanWorkId, isMs ? 'manuscript.json' : 'meta.json');
  const metaExists = await fs.access(metaPath).then(() => true, () => false);
  if (!metaExists) throw httpError(404, `${isMs ? 'Manuscript' : 'Book'} "${cleanWorkId}" not found.`);

  const next = await withArchiveLock(resolvedArchiveDir, `knows:${cleanWorkId}`, async () => {
    const cur = await readBookLeftOut(resolvedArchiveDir, cleanWorkId);
    const list = cur.leftOut.filter((x) => x.ref !== cleanRef);
    if (leaveOut !== false) {
      list.push({
        ref: cleanRef,
        kind: typeof kind === 'string' && kind.trim() ? kind.trim() : 'item',
        label: typeof label === 'string' ? label.trim().slice(0, 140) : '',
        addedAt: new Date().toISOString(),
      });
    }
    const next = { version: 1, workId: cleanWorkId, leftOut: list };
    await atomicWriteJson(leftOutFilePath(resolvedArchiveDir, cleanWorkId), next);
    return next;
  });
  if (leaveOut !== false && isMs) {
    const { purgeNoteTracesInAsked } = await import('../team/asked.mjs');
    if (cleanRef === 'kind:notes') await purgeNoteTracesInAsked(resolvedArchiveDir, { all: true, msId: cleanWorkId }).catch(() => {});
    else if (cleanRef === 'kind:chapters') await purgeNoteTracesInAsked(resolvedArchiveDir, { allChapters: true, msId: cleanWorkId }).catch(() => {});
    else if (cleanRef.startsWith('note-folder:')) await purgeNoteTracesInAsked(resolvedArchiveDir, { path: cleanRef.slice('note-folder:'.length), isFolder: true, msId: cleanWorkId }).catch(() => {});
    else if (cleanRef.startsWith('note:')) await purgeNoteTracesInAsked(resolvedArchiveDir, { path: cleanRef.slice('note:'.length), isFolder: false, msId: cleanWorkId }).catch(() => {});
    else if (cleanRef.startsWith(cleanWorkId + '/')) {
      const n = Number(cleanRef.slice(cleanWorkId.length + 1));
      if (Number.isInteger(n) && n > 0) await purgeNoteTracesInAsked(resolvedArchiveDir, { msId: cleanWorkId, chapterN: n }).catch(() => {});
    }
  }
  return next;
}

function normalizeCandidateRef(ref, kind) {
  const clean = typeof ref === 'string' ? ref.trim() : '';
  if (!clean) return '';
  if (kind === 'note' && !clean.startsWith('note:') && !/^a-/.test(clean)) {
    return `note:${clean}`;
  }
  return clean;
}

function buildAllowanceFromDoc(doc, workId) {
  const cleanWorkId = doc?.workId || (typeof workId === 'string' ? workId.trim() : '');
  const leftOutList = Array.isArray(doc?.leftOut) ? doc.leftOut : [];
  const refs = new Set(leftOutList.map((x) => x.ref));
  const byRef = new Map(leftOutList.map((x) => [x.ref, x]));

  const matchRef = (rawRef, kind = '') => {
    const ref = normalizeCandidateRef(rawRef, kind);
    if (!ref && cleanWorkId && refs.has(cleanWorkId)) return cleanWorkId;
    if (!ref) return null;
    if (refs.has(ref)) return ref;
    const isNote = kind === 'note' || kind === 'linked-note' || ref.startsWith('note:');
    if (isNote && refs.has('kind:notes')) return 'kind:notes';
    if (kind === 'plan' && refs.has('kind:plan')) return 'kind:plan';
    if (kind === 'story' && refs.has('kind:story')) return 'kind:story';
    if (kind === 'question' && refs.has('kind:earlier-questions')) return 'kind:earlier-questions';
    const base = (ref.includes(':') || ref.includes('#')) && !ref.startsWith('note:') && !ref.startsWith('kind:')
      ? ref.split(/[:#]/)[0]
      : '';
    if (base && refs.has(base)) return base;
    if (cleanWorkId && refs.has(cleanWorkId) && (kind === 'chapter' || kind === 'manuscript' || kind === 'book' || /^(?:ms-|t-|w-)/.test(ref))) {
      return cleanWorkId;
    }
    return null;
  };

  const isLeftOut = (ref, kind = '') => Boolean(matchRef(ref, kind));
  const mayGo = (ref, kind = '') => !isLeftOut(ref, kind);
  const leftOutInfo = (ref, kind = '', fallbackLabel = '') => {
    const hit = matchRef(ref, kind);
    if (!hit) return null;
    const saved = byRef.get(hit);
    const hitKind = hit === 'kind:notes'
      ? 'notes'
      : hit === 'kind:plan'
        ? 'plan'
        : (saved?.kind && saved.kind !== 'item' ? saved.kind : (kind || (hit.startsWith('note:') ? 'note' : 'chapter')));
    const hitLabel = hit === 'kind:notes'
      ? 'Notes'
      : (hit === cleanWorkId
        ? (saved?.label || fallbackLabel || cleanWorkId)
        : (fallbackLabel || saved?.label || hit.replace(/^note:/, '').split('/').at(-1).replace(/\.md$/i, '')));
    return {
      workId: cleanWorkId,
      ref: hit,
      kind: hitKind,
      label: hitLabel,
    };
  };

  return {
    workId: cleanWorkId,
    leftOutList,
    refs,
    leftOut: isLeftOut,
    mayGo,
    leftOutInfo,
  };
}

/**
 * Load one reusable book-allowance checker for a book or manuscript:
 * - `mayGo(ref, kind?)`: true when `ref` is not left out for this book
 * - `leftOut(ref, kind?)`: true when `ref` (or its containing chapter/book/kind) is left out
 * - `leftOutInfo(ref, kind?, label?)`: structured `{ workId, ref, kind, label }` for Put-back UI
 */
export async function bookAllowance(archiveDir, workId) {
  const doc = await readBookLeftOut(archiveDir, workId).catch(() => ({ workId: workId || '', leftOut: [] }));
  return buildAllowanceFromDoc(doc, workId);
}

/**
 * Load every book and manuscript in the archive that currently has at least one left-out item.
 * Returns a Map<workId, allowance>.
 */
export async function loadAllBookAllowances(archiveDir) {
  const map = new Map();
  const resolved = path.resolve(archiveDir);
  const scanFolder = async (folder) => {
    const entries = await fs.readdir(safeResolve(resolved, folder), { withFileTypes: true }).catch(() => []);
    await Promise.all(entries.map(async (ent) => {
      if (!ent.isDirectory() || !isValidWorkOrMsId(ent.name)) return;
      const doc = await readBookLeftOut(resolved, ent.name).catch(() => null);
      if (doc && doc.leftOut.length > 0) {
        map.set(doc.workId, buildAllowanceFromDoc(doc, doc.workId));
      }
    }));
  };
  await Promise.all([scanFolder('books'), scanFolder('manuscripts')]);
  return map;
}

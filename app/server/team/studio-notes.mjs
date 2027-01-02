// The part of a book's notes that Studio Home has room for. Matching is
// against the chapter and plan on the screen, including changes just made.
import fs from 'node:fs/promises';
import path from 'node:path';
import { savedRuleChoices } from '../agents/project-rules.mjs';
import { setImmediate } from 'node:timers/promises';
import { folderTier } from '../../ui/studio/living.js';
import { classifyLooseNote, LOOSE_GROUP_LABELS, makeLooseKey } from '../../ui/studio/loose-groups.js';
import { mentionsIn, mentionsName } from '../../ui/studio/mentions.js';
import { httpError } from '../http.mjs';
import { exclusionsForAgents } from '../memory/privacy.mjs';
import { agentAccess } from '../notes/privacy.mjs';
import { studioNotes } from '../notes/store.mjs';
import { inFolders, novelOf } from './novel.mjs';

const normName = (s) => String(s || '').toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim().replace(/^the\s+/, '');

async function readCachedCast(archiveDir, id) {
  if (!id || /[\\/]/.test(id)) return null;
  try {
    const raw = await fs.readFile(path.join(archiveDir, '.alexandria', 'people', `${id}.json`), 'utf8');
    const parsed = JSON.parse(raw);
    const lines = Array.isArray(parsed?.lines) ? parsed.lines : [];
    const people = new Set(), places = new Set();
    for (const l of lines) {
      const target = l.kind === 'people' ? people : l.kind === 'places' ? places : null;
      if (!target) continue;
      for (const name of [l.name, ...(Array.isArray(l.also) ? l.also : [])]) {
        const k = normName(name);
        if (k) target.add(k);
      }
    }
    return people.size || places.size ? { people, places } : null;
  } catch {
    return null;
  }
}

export async function homeNotes(archiveDir, request, res) {
  const { id, others = [], title = '', haystack = '', paths = [], find, folder, everywhere = false } = request || {};
  if (typeof id !== 'string' || !Array.isArray(others) || !Array.isArray(paths) ||
      typeof title !== 'string' || typeof haystack !== 'string') throw httpError(400, 'A book and its chapter are required.');
  const rows = await studioNotes(archiveDir);
  const belongs = await novelOf(archiveDir, id, rows);
  const pool = rows.filter(n => inFolders(n.path, belongs.folders));
  const searchPool = pool.length || !everywhere ? pool : rows;
  const rootSet = new Set((belongs.folders || []).map(f => String(f || '').replace(/\/+$/, '').toLowerCase()).filter(Boolean));
  const hasLooseAtRoot = pool.some(n => rootSet.has(String(n.folder || '').toLowerCase()));
  const cast = hasLooseAtRoot ? await readCachedCast(archiveDir, id) : null;
  const subByKey = new Map();
  for (const n of pool) {
    const f = String(n.folder || '');
    if (f && !subByKey.has(f.toLowerCase())) subByKey.set(f.toLowerCase(), f);
  }
  const looseKindOf = (n) => (rootSet.has(String(n.folder || '').toLowerCase()) ? classifyLooseNote(n, { cast }) : null);
  async function cards(notes) {
    if (!notes.length) return [];
    // Resolve permissions last, after the matching loop has yielded.
    const access = agentAccess(await exclusionsForAgents(archiveDir));
    return notes.map(n => ({
      path: n.path, title: n.title, opening: n.opening, folder: n.folder, mtime_ms: n.mtime_ms || 0, allowAgents: access(n.path).allowed,
    }));
  }
  const group = n => {
    if (folderTier(n.path, belongs.folders) === 2) return '__old_paper__';
    const kind = looseKindOf(n);
    if (kind) {
      const existingSub = subByKey.get(`${String(n.folder || '').toLowerCase()}/${LOOSE_GROUP_LABELS[kind].toLowerCase()}`);
      return existingSub || makeLooseKey(n.folder, kind);
    }
    return n.folder;
  };
  if (find && request.dashboard) {
    const rules = new Set((await savedRuleChoices(archiveDir)).map(r => r.path));
    return { belongs, notes: pool.filter(n => !rules.has(n.path)).map((n) => {
      const looseKind = looseKindOf(n);
      return {
        path: n.path, title: n.title, folder: n.folder, opening: n.opening, mtime_ms: n.mtime_ms, words: n.words,
        ...(looseKind ? { looseKind } : {}),
      };
    }) };
  }
  if (find) return { belongs, notes: await cards(pool) };
  const opened = [];
  let next = performance.now() + 8;

  const counts = new Map();
  for (const n of pool.length ? pool : rows) {
    if (performance.now() >= next) {
      await setImmediate();
      if (res.destroyed) return null;
      next = performance.now() + 8;
    }
    const name = pool.length ? group(n) : n.folder.split('/')[0];
    if (folder && name === folder && pool.length) opened.push(n);
    if (name) counts.set(name, (counts.get(name) || 0) + 1);
  }
  if (folder) return { notes: await cards(opened) };
  const folders = [...counts].map(([folder, count]) => ({ folder, count }));
  const used = [];
  if (!pool.length) {
    // Only the chooser needs to put other books' folders last.
    const books = await Promise.all(others.slice(0, 12).map(other => novelOf(archiveDir, other, rows).catch(() => null)));
    for (const b of books) for (const f of b?.folders || []) used.push(f.split('/')[0].toLowerCase());
  }
  const matchedPaths = new Set(paths);
  const mentions = searchPool.length >= 64 ? mentionsIn(haystack) : name => mentionsName(haystack, name);
  const scored = [];
  for (const note of searchPool) {
    if (performance.now() >= next) {
      await setImmediate();
      if (res.destroyed) return null;
      next = performance.now() + 8;
    }
    let score = matchedPaths.has(note.path.toLowerCase()) ? 10 : 0;
    if (mentions(note.title)) score += 6;
    if (JSON.parse(note.aliases_json || '[]').some(mentions)) score += 4;
    if (!score && title.trim().length >= 4 && mentionsName(note.opening, title)) score += 2;
    if (score) scored.push({ note, score, tier: folderTier(note.path, belongs.folders) });
  }
  const living = scored.filter(s => s.tier < 2);
  const picked = living.length ? living : scored;
  picked.sort((a, b) => a.tier - b.tier || b.score - a.score || b.note.words - a.note.words);
  return { belongs, folders, used, total: pool.length, notes: await cards(picked.map(s => s.note)) };
}

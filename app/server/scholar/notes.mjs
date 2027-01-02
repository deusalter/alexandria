import { wrote } from '../writers.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  atomicWriteFile,
  atomicWriteJson,
  ensureDir,
  readJsonIfExists,
  safeResolve,
  slugify,
} from '../fs-atomic.mjs';
import { momentNumber } from '../given-ids.mjs';

export const NOTE_KINDS = new Set(['question', 'claim', 'evidence']);
export const LINK_RELATIONS = new Set(['supports', 'contradicts', 'answers', 'context', 'cites']);

const DEFAULT_STATUS_BY_KIND = {
  question: 'open',
  claim: 'draft',
  evidence: 'verified',
};

const MANAGED_FM_KEYS = new Set([
  'id',
  'projectId',
  'kind',
  'title',
  'status',
  'proposedBy',
  'proposedTitle',
  'parentId',
  'relatedIds',
  'tags',
  'links',
  'created',
  'updated',
]);

const ARCHIVE_LOCKS = new Map();

export async function withLock(archiveDir, fn) {
  const key = path.resolve(archiveDir).toLowerCase();
  const prev = ARCHIVE_LOCKS.get(key) || Promise.resolve();
  let release;
  const gate = new Promise((r) => { release = r; });
  const tail = prev.then(() => gate);
  ARCHIVE_LOCKS.set(key, tail);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (ARCHIVE_LOCKS.get(key) === tail) ARCHIVE_LOCKS.delete(key);
  }
}

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function assertObject(val, label = 'Input') {
  if (!val || typeof val !== 'object' || Array.isArray(val)) {
    throw httpError(400, `${label} must be a JSON object.`);
  }
}

function isSafeId(val) {
  return (
    typeof val === 'string' &&
    val.length >= 1 &&
    val.length <= 128 &&
    /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(val) &&
    !val.includes('..')
  );
}

function assertSafeId(val, label = 'id') {
  if (!isSafeId(val)) throw httpError(400, `Invalid ${label}.`);
  return val;
}

function foldText(str) {
  return String(str || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

async function safeReadDir(dirPath) {
  try {
    return await fs.readdir(dirPath, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
}

async function pathExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function moveToTrash(archiveDir, targetPath, category) {
  const trashDir = safeResolve(archiveDir, 'trash', 'scholar', slugify(category, 'notes'));
  await ensureDir(trashDir);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const suffix = crypto.randomBytes(3).toString('hex');
  const dest = safeResolve(trashDir, `${stamp}-${suffix}-${path.basename(targetPath)}`);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      wrote(targetPath);
      await fs.rename(targetPath, dest);
      return path.relative(path.resolve(archiveDir), dest).replaceAll('\\', '/');
    } catch (err) {
      if (err && (err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY') && attempt < 5) {
        await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Lossless YAML front matter serializer & parser
// Preserves unknown hand-written keys (including block scalars and keys with spaces) verbatim.
// ---------------------------------------------------------------------------

function yamlScalar(val) {
  if (val === null || val === undefined) return 'null';
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  const s = String(val);
  if (
    s === '' ||
    /^\s|\s$/.test(s) ||
    /[:#\r\n"'{}[\],&*!?|>%@`\\]/.test(s) ||
    /^[-?]\s/.test(s) ||
    /^(true|false|yes|no|on|off|null|~|[+-]?\d+(\.\d+)?)$/i.test(s)
  ) {
    return JSON.stringify(s);
  }
  return s;
}

function parseYamlScalar(raw) {
  const s = String(raw ?? '').trim();
  if (s === '' || s === 'null' || s === '~') return null;
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (/^-?\d+$/.test(s)) return Number(s);
  if (s.startsWith('"') && s.endsWith('"')) {
    try {
      return JSON.parse(s);
    } catch {
      return s.slice(1, -1);
    }
  }
  if (s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    const items = [];
    let cur = '';
    let inQuote = null;
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      if (inQuote) {
        cur += ch;
        if (ch === inQuote && inner[i - 1] !== '\\') inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
        cur += ch;
      } else if (ch === ',') {
        const v = parseYamlScalar(cur);
        if (v !== null && v !== '') items.push(String(v));
        cur = '';
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) {
      const v = parseYamlScalar(cur);
      if (v !== null && v !== '') items.push(String(v));
    }
    return items;
  }
  return s;
}

/** What an agent wrote beside the passage it found; '' when it wrote nothing of its own. */
const agentTitle = (note) => ((note.links || []).some((l) => String(l.quote || '').trim() === note.title.trim()) ? '' : note.title);

/** Whether the note beside an agent's find is no longer the agent's: you have written it anew, here or in the file. */
export function isReworded(note) {
  return Boolean(note?.proposedBy) && typeof note.proposedTitle === 'string' && note.title.trim() !== note.proposedTitle.trim() && agentTitle(note) !== '';
}

function serializeNoteMarkdown(note, extraFrontMatterLines = []) {
  const lines = ['---'];
  lines.push(`id: ${yamlScalar(note.id)}`);
  lines.push(`projectId: ${yamlScalar(note.projectId)}`);
  lines.push(`kind: ${yamlScalar(note.kind)}`);
  lines.push(`title: ${yamlScalar(note.title)}`);
  lines.push(`status: ${yamlScalar(note.status)}`);
  if (note.proposedBy) lines.push(`proposedBy: ${yamlScalar(note.proposedBy)}`);
  if (typeof note.proposedTitle === 'string') lines.push(`proposedTitle: ${yamlScalar(note.proposedTitle)}`);
  if (note.parentId) lines.push(`parentId: ${yamlScalar(note.parentId)}`);
  if (note.relatedIds?.length) {
    lines.push('relatedIds:');
    for (const r of note.relatedIds) lines.push(`  - ${yamlScalar(r)}`);
  }
  if (note.tags?.length) {
    lines.push('tags:');
    for (const t of note.tags) lines.push(`  - ${yamlScalar(t)}`);
  }
  if (note.links?.length) {
    lines.push('links:');
    for (const l of note.links) {
      const entries = Object.entries(l).filter(([, v]) => v !== null && v !== undefined && v !== '');
      entries.forEach(([k, v], idx) => {
        lines.push(`${idx === 0 ? '  - ' : '    '}${k}: ${yamlScalar(v)}`);
      });
    }
  }
  if (note.created) lines.push(`created: ${yamlScalar(note.created)}`);
  if (note.updated) lines.push(`updated: ${yamlScalar(note.updated)}`);

  // Preserve any custom/hand-written front matter fields verbatim
  for (const extraLine of extraFrontMatterLines) {
    lines.push(extraLine);
  }

  lines.push('---', '');

  const body = typeof note.body === 'string' ? note.body : '';
  return lines.join('\n') + (body ? `\n${body}` : '');
}

function parseNoteMarkdownWithMeta(rawText, fallbackId, projectId) {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n\r?\n|\r?\n|$)/.exec(text);
  if (!fmMatch) {
    return {
      note: {
        id: fallbackId,
        projectId,
        kind: 'evidence',
        title: fallbackId,
        status: 'verified',
        proposedBy: null,
        proposedTitle: null,
        parentId: null,
        relatedIds: [],
        tags: [],
        links: [],
        created: null,
        updated: null,
        body: text,
      },
      extraFrontMatterLines: [],
    };
  }

  const fmLines = fmMatch[1].split(/\r?\n/);
  const fm = {};
  const extraFrontMatterLines = [];
  let currentKey = null;
  let currentManaged = false;
  let currentObj = null;

  // s: a value can hold U+2028 or U+2029, which "." does not take. A book's or a web page's words do now and then.
  for (const line of fmLines) {
    // Indented continuation of current block
    if (/^[ \t]+/.test(line) || line === '') {
      if (!currentManaged) {
        if (line !== '' || extraFrontMatterLines.length) {
          extraFrontMatterLines.push(line);
        }
        continue;
      }
      if (!line.trim() || line.trim().startsWith('#')) continue;

      const subKv = /^ {4}([A-Za-z0-9_-]+):\s*(.*)$/s.exec(line);
      if (subKv && currentKey && currentObj) {
        currentObj[subKv[1]] = parseYamlScalar(subKv[2]);
        continue;
      }

      const listItem = /^ {2}-\s+(.*)$/s.exec(line);
      if (listItem && currentKey) {
        if (!Array.isArray(fm[currentKey])) fm[currentKey] = [];
        const itemKv = /^([A-Za-z0-9_-]+):\s*(.*)$/s.exec(listItem[1]);
        if (itemKv && currentKey === 'links') {
          currentObj = { [itemKv[1]]: parseYamlScalar(itemKv[2]) };
          fm[currentKey].push(currentObj);
        } else {
          currentObj = null;
          const val = parseYamlScalar(listItem[1]);
          if (val !== null) fm[currentKey].push(String(val));
        }
        continue;
      }
      continue;
    }

    if (line.trim().startsWith('#')) {
      extraFrontMatterLines.push(line);
      currentKey = null;
      currentManaged = false;
      currentObj = null;
      continue;
    }

    // Top-level key (supports keys with spaces like `see also:`)
    const topKv = /^([^:#\r\n]+?):\s*(.*)$/s.exec(line);
    if (topKv) {
      const k = topKv[1].trim();
      const rest = topKv[2].trim();
      currentObj = null;

      if (MANAGED_FM_KEYS.has(k)) {
        currentKey = k;
        currentManaged = true;
        if (rest === '') {
          fm[k] = [];
        } else {
          fm[k] = parseYamlScalar(rest);
        }
      } else {
        currentKey = k;
        currentManaged = false;
        extraFrontMatterLines.push(line);
      }
    } else {
      currentKey = null;
      currentManaged = false;
      extraFrontMatterLines.push(line);
    }
  }

  const body = text.slice(fmMatch[0].length);
  const rawKind = fm.kind != null ? String(fm.kind).trim() : '';
  const lowerKind = rawKind.toLowerCase();
  // Preserve hand-written custom kinds verbatim when reading; default only when absent
  const kind = NOTE_KINDS.has(lowerKind) ? lowerKind : (rawKind || 'evidence');
  const titleStr = fm.title !== undefined && fm.title !== null && String(fm.title).trim() !== ''
    ? String(fm.title)
    : fallbackId;
  const idStr = fm.id !== undefined && fm.id !== null && String(fm.id).trim() !== ''
    ? String(fm.id)
    : fallbackId;
  const projStr = fm.projectId !== undefined && fm.projectId !== null && String(fm.projectId).trim() !== ''
    ? String(fm.projectId)
    : projectId;
  const statusStr = fm.status !== undefined && fm.status !== null && String(fm.status).trim() !== ''
    ? String(fm.status)
    : (DEFAULT_STATUS_BY_KIND[kind] || 'open');

  return {
    note: {
      id: idStr,
      projectId: projStr,
      kind,
      title: titleStr,
      status: statusStr,
      proposedBy: fm.proposedBy != null && String(fm.proposedBy).trim() !== '' ? String(fm.proposedBy).trim() : null,
      proposedTitle: fm.proposedTitle === undefined ? null : String(fm.proposedTitle ?? ''),
      parentId: fm.parentId != null && String(fm.parentId).trim() !== '' ? String(fm.parentId) : null,
      relatedIds: Array.isArray(fm.relatedIds) ? fm.relatedIds.map(String) : [],
      tags: Array.isArray(fm.tags) ? fm.tags.map(String) : [],
      links: Array.isArray(fm.links) ? fm.links.filter((x) => x && typeof x === 'object') : [],
      created: fm.created != null ? String(fm.created) : null,
      updated: fm.updated != null ? String(fm.updated) : null,
      body,
    },
    extraFrontMatterLines,
  };
}

function normalizePassageLinks(links) {
  if (links == null) return [];
  if (!Array.isArray(links)) {
    throw httpError(400, 'links must be an array.');
  }
  const out = [];
  for (const raw of links) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw httpError(400, 'Each passage link must be an object.');
    }
    const ref = raw.ref || raw.blockId || raw.textId || raw.workId || raw.sourceId || '';
    if (!String(ref).trim()) {
      throw httpError(400, 'Each passage link must include ref, blockId, textId, workId, or sourceId.');
    }
    const relation = raw.relation ? String(raw.relation).trim().toLowerCase() : 'context';
    if (!LINK_RELATIONS.has(relation)) {
      throw httpError(400, `Unsupported passage link relation: ${raw.relation}`);
    }
    const item = { ref: String(ref).trim(), relation };
    if (raw.workId) item.workId = assertSafeId(String(raw.workId).trim(), 'link workId');
    if (raw.textId) item.textId = assertSafeId(String(raw.textId).trim(), 'link textId');
    if (raw.blockId) item.blockId = String(raw.blockId).trim();
    if (raw.blockId && raw.endBlockId) item.endBlockId = String(raw.endBlockId).trim(); // the paragraph `end` is counted in, when it is another
    if (raw.sourceId) item.sourceId = assertSafeId(String(raw.sourceId).trim(), 'link sourceId');
    if (raw.page != null && String(raw.page).trim() !== '') item.page = String(raw.page).trim();
    if (typeof raw.start === 'number' && Number.isInteger(raw.start) && raw.start >= 0) item.start = raw.start;
    if (typeof raw.end === 'number' && Number.isInteger(raw.end) && raw.end >= 0) item.end = raw.end;
    if (typeof raw.quote === 'string' && raw.quote.trim()) item.quote = raw.quote;
    out.push(item);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Projects CRUD (<archive>/scholar/projects/<projectId>/project.json)
// ---------------------------------------------------------------------------

export function projectsRoot(archiveDir) {
  return safeResolve(archiveDir, 'scholar', 'projects');
}

export async function listProjects(archiveDir) {
  const root = projectsRoot(archiveDir);
  const entries = (await safeReadDir(root))
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const projects = [];
  for (const dirName of entries) {
    let meta = null;
    try {
      meta = await readJsonIfExists(safeResolve(root, dirName, 'project.json'), null);
    } catch {
      continue;
    }
    if (!meta || typeof meta !== 'object') continue;
    const notesDir = safeResolve(root, dirName, 'notes');
    const noteFiles = (await safeReadDir(notesDir)).filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md'));
    projects.push({
      id: meta.id || dirName,
      title: meta.title || dirName,
      description: meta.description || '',
      manuscriptId: meta.manuscriptId || null,
      noteCount: noteFiles.length,
      created: meta.created || null,
      updated: meta.updated || null,
    });
  }
  return projects;
}

async function findProjectDirCaseInsensitive(archiveDir, projectId) {
  const entries = await safeReadDir(projectsRoot(archiveDir));
  const target = projectId.toLowerCase();
  const hit = entries.find((d) => d.isDirectory() && d.name.toLowerCase() === target);
  return hit ? hit.name : null;
}

export async function getProject(archiveDir, projectId) {
  assertSafeId(projectId, 'projectId');
  const actual = await findProjectDirCaseInsensitive(archiveDir, projectId);
  if (!actual || actual !== projectId) return null;
  const meta = await readJsonIfExists(safeResolve(projectsRoot(archiveDir), actual, 'project.json'), null);
  if (!meta) return null;
  const notes = await listResearchNotes(archiveDir, projectId);
  return {
    ...meta,
    id: meta.id || actual,
    noteCount: notes.length,
    counts: {
      question: notes.filter((n) => n.kind === 'question').length,
      claim: notes.filter((n) => n.kind === 'claim').length,
      evidence: notes.filter((n) => n.kind === 'evidence').length,
    },
  };
}

export async function createProject(archiveDir, input) {
  assertObject(input, 'Project');
  if (typeof input.title !== 'string' || !input.title.trim()) {
    throw httpError(400, 'Project title is required.');
  }
  const title = input.title.trim();

  return withLock(archiveDir, async () => {
    const existingDirs = new Set(
      (await safeReadDir(projectsRoot(archiveDir)))
        .filter((d) => d.isDirectory())
        .map((d) => d.name.toLowerCase())
    );
    // Reserve trashed project IDs for auto-generated slugs so re-creating a project by title alone never
    // silently reuses an old ID; an explicit caller-supplied `id` only collides with active projects.
    const reservedDirs = new Set(existingDirs);
    const trashProjDir = safeResolve(archiveDir, 'trash', 'scholar', 'projects');
    for (const d of await safeReadDir(trashProjDir)) {
      const lower = d.name.toLowerCase();
      reservedDirs.add(lower);
      const stripped = lower.replace(/^\d{4}-\d{2}-\d{2}t[\d-]+z-[a-f0-9]+-/, '');
      if (stripped) reservedDirs.add(stripped);
    }

    let id;
    if (input.id != null && String(input.id).trim() !== '') {
      id = assertSafeId(String(input.id).trim(), 'projectId');
      if (existingDirs.has(id.toLowerCase())) {
        throw httpError(409, `Research project "${id}" already exists.`);
      }
    } else {
      const base = `proj-${slugify(title, 'research')}`;
      id = base;
      let n = 2;
      while (reservedDirs.has(id.toLowerCase())) {
        id = `${base}-${n}`;
        n += 1;
      }
    }

    const manuscriptId = input.manuscriptId ? assertSafeId(String(input.manuscriptId).trim(), 'manuscriptId') : null;
    const now = new Date().toISOString();
    const project = {
      id,
      title,
      description: typeof input.description === 'string' ? input.description.trim() : '',
      manuscriptId,
      created: now,
      updated: now,
    };

    const pDir = safeResolve(projectsRoot(archiveDir), id);
    await ensureDir(safeResolve(pDir, 'notes'));
    await atomicWriteJson(safeResolve(pDir, 'project.json'), project);
    return { ...project, noteCount: 0 };
  });
}

export async function updateProject(archiveDir, projectId, patch) {
  assertSafeId(projectId, 'projectId');
  assertObject(patch, 'Project update');
  if (patch.id !== undefined && patch.id !== projectId) {
    throw httpError(400, 'Project id cannot be changed.');
  }

  return withLock(archiveDir, async () => {
    const metaPath = safeResolve(projectsRoot(archiveDir), projectId, 'project.json');
    const existing = await readJsonIfExists(metaPath, null);
    if (!existing) throw httpError(404, `Research project "${projectId}" not found.`);

    const title = patch.title !== undefined
      ? (typeof patch.title === 'string' && patch.title.trim() ? patch.title.trim() : (() => { throw httpError(400, 'Project title cannot be empty.'); })())
      : existing.title;
    const description = patch.description !== undefined ? String(patch.description ?? '').trim() : (existing.description || '');
    const manuscriptId = patch.manuscriptId !== undefined
      ? (patch.manuscriptId ? assertSafeId(String(patch.manuscriptId).trim(), 'manuscriptId') : null)
      : (existing.manuscriptId || null);

    const updated = {
      ...existing,
      id: projectId,
      title,
      description,
      manuscriptId,
      ...(patch.tableSources !== undefined ? { tableSources: Array.isArray(patch.tableSources) ? [...new Set(patch.tableSources.map((s) => String(s).trim()).filter(Boolean))] : [] } : {}),
      ...(patch.tableChecks !== undefined ? { tableChecks: Array.isArray(patch.tableChecks) ? patch.tableChecks : [] } : {}),
      updated: new Date().toISOString(),
    };
    await atomicWriteJson(metaPath, updated);
    return updated;
  });
}

/**
 * Atomically read-modify-write a project's project.json inside the archive lock.
 */
export async function mutateProject(archiveDir, projectId, mutator) {
  assertSafeId(projectId, 'projectId');
  return withLock(archiveDir, async () => {
    const metaPath = safeResolve(projectsRoot(archiveDir), projectId, 'project.json');
    const existing = await readJsonIfExists(metaPath, null);
    if (!existing) throw httpError(404, `Research project "${projectId}" not found.`);
    const patch = await mutator(existing);
    if (!patch || typeof patch !== 'object') return existing;
    const updated = {
      ...existing,
      ...patch,
      id: projectId,
      updated: new Date().toISOString(),
    };
    await atomicWriteJson(metaPath, updated);
    return updated;
  });
}

export async function deleteProject(archiveDir, projectId) {
  assertSafeId(projectId, 'projectId');
  return withLock(archiveDir, async () => {
    const pDir = safeResolve(projectsRoot(archiveDir), projectId);
    if (!(await pathExists(pDir))) {
      throw httpError(404, `Research project "${projectId}" not found.`);
    }
    const trashedTo = await moveToTrash(archiveDir, pDir, 'projects');
    return { ok: true, id: projectId, trashedTo };
  });
}

// ---------------------------------------------------------------------------
// Research Notes CRUD (<archive>/scholar/projects/<projectId>/notes/<noteId>.md)
// ---------------------------------------------------------------------------

/**
 * Allocate next note ID checking BOTH active notes and trash so deleted IDs are never reused.
 */
async function nextNoteId(archiveDir, notesDir) {
  const trashDir = safeResolve(archiveDir, 'trash', 'scholar', 'notes');
  const [activeEntries, trashEntries] = await Promise.all([
    safeReadDir(notesDir),
    safeReadDir(trashDir),
  ]);

  let maxNum = 0;
  const seen = new Set();

  for (const d of activeEntries) {
    if (!d.isFile() || !d.name.toLowerCase().endsWith('.md')) continue;
    const base = path.basename(d.name, '.md');
    seen.add(base.toLowerCase());
    const m = /^rn-(\d+)$/i.exec(base);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }

  for (const d of trashEntries) {
    if (!d.isFile() || !d.name.toLowerCase().endsWith('.md')) continue;
    const m = /(?:^|-)rn-(\d+)\.md$/i.exec(d.name);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
      seen.add(`rn-${String(n).padStart(3, '0')}`);
    }
  }

  // After every other one, for they stand in the order of their numbers; and not the next one, which another computer would give too.
  let next = Math.max(maxNum + 1, Number(momentNumber()));
  let candidate = `rn-${String(next).padStart(3, '0')}`;
  while (seen.has(candidate.toLowerCase())) {
    next += 1;
    candidate = `rn-${String(next).padStart(3, '0')}`;
  }
  return candidate;
}

export async function listResearchNotes(archiveDir, projectId, filter = {}) {
  assertSafeId(projectId, 'projectId');
  const notesDir = safeResolve(projectsRoot(archiveDir), projectId, 'notes');
  const entries = (await safeReadDir(notesDir))
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md'))
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const qFold = filter.q ? foldText(filter.q).trim() : '';
  const tagFold = filter.tag ? foldText(filter.tag).trim() : '';

  const notes = [];
  for (const fileName of entries) {
    const raw = await fs.readFile(safeResolve(notesDir, fileName), 'utf8');
    const { note } = parseNoteMarkdownWithMeta(raw, path.basename(fileName, '.md'), projectId);

    if (filter.kind && note.kind !== filter.kind) continue;
    if (filter.status && note.status !== filter.status) continue;
    if (filter.parentId && note.parentId !== filter.parentId) continue;
    if (tagFold && !note.tags.some((t) => foldText(t) === tagFold)) continue;
    if (qFold) {
      const hay = foldText([
        note.id,
        note.title,
        note.body,
        ...note.tags,
        ...note.links.map((l) => `${l.ref || ''} ${l.quote || ''}`),
      ].join(' '));
      if (!hay.includes(qFold)) continue;
    }
    notes.push(note);
  }
  return notes;
}

export async function getResearchNote(archiveDir, projectId, noteId) {
  assertSafeId(projectId, 'projectId');
  assertSafeId(noteId, 'noteId');
  const filePath = safeResolve(projectsRoot(archiveDir), projectId, 'notes', `${noteId}.md`);
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return parseNoteMarkdownWithMeta(raw, noteId, projectId).note;
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

export async function createResearchNote(archiveDir, projectId, input) {
  assertSafeId(projectId, 'projectId');
  assertObject(input, 'Research note');

  const kind = input.kind ? String(input.kind).trim().toLowerCase() : 'evidence';
  if (!NOTE_KINDS.has(kind)) {
    throw httpError(400, 'Research note kind must be question, claim, or evidence.');
  }
  if (typeof input.title !== 'string' || !input.title.trim()) {
    throw httpError(400, 'Research note title is required.');
  }
  const title = input.title.trim();
  const body = input.body !== undefined && input.body !== null ? String(input.body) : '';
  const links = normalizePassageLinks(input.links);
  const tags = Array.isArray(input.tags)
    ? [...new Set(input.tags.map((t) => String(t).trim()).filter(Boolean))]
    : [];
  const relatedIds = Array.isArray(input.relatedIds)
    ? [...new Set(input.relatedIds.map((r) => assertSafeId(String(r).trim(), 'relatedId')))]
    : [];
  const parentId = input.parentId ? assertSafeId(String(input.parentId).trim(), 'parentId') : null;
  const status = typeof input.status === 'string' && input.status.trim()
    ? input.status.trim()
    : DEFAULT_STATUS_BY_KIND[kind];
  const proposedBy = input.proposedBy != null && String(input.proposedBy).trim() !== ''
    ? assertSafeId(String(input.proposedBy).trim(), 'proposedBy')
    : null;

  return withLock(archiveDir, async () => {
    const metaPath = safeResolve(projectsRoot(archiveDir), projectId, 'project.json');
    if (!(await pathExists(metaPath))) {
      throw httpError(404, `Research project "${projectId}" not found.`);
    }

    const notesDir = safeResolve(projectsRoot(archiveDir), projectId, 'notes');
    await ensureDir(notesDir);

    let id;
    if (input.id != null && String(input.id).trim() !== '') {
      id = assertSafeId(String(input.id).trim(), 'noteId');
      const existing = (await safeReadDir(notesDir))
        .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md'))
        .map((d) => path.basename(d.name, '.md').toLowerCase());
      if (existing.includes(id.toLowerCase())) {
        throw httpError(409, `Research note "${id}" already exists in project "${projectId}".`);
      }
    } else {
      id = await nextNoteId(archiveDir, notesDir);
    }

    const now = new Date().toISOString();
    const note = {
      id,
      projectId,
      kind,
      title,
      status,
      proposedBy,
      proposedTitle: !proposedBy ? null : typeof input.proposedTitle === 'string' ? input.proposedTitle.trim() : agentTitle({ title, links }),
      parentId,
      relatedIds,
      tags,
      links,
      created: now,
      updated: now,
      body,
    };

    await atomicWriteFile(safeResolve(notesDir, `${id}.md`), serializeNoteMarkdown(note), 'utf8');
    return note;
  });
}

function serializeFieldLines(key, note) {
  if (key === 'updated' && !note.updated) return [];
  if (key === 'id' || key === 'projectId' || key === 'kind' || key === 'title' || key === 'status' || key === 'updated') {
    return [`${key}: ${yamlScalar(note[key])}`];
  }
  if (key === 'proposedBy') {
    return note.proposedBy ? [`proposedBy: ${yamlScalar(note.proposedBy)}`] : [];
  }
  if (key === 'proposedTitle') {
    return typeof note.proposedTitle === 'string' ? [`proposedTitle: ${yamlScalar(note.proposedTitle)}`] : [];
  }
  if (key === 'parentId') {
    return note.parentId ? [`parentId: ${yamlScalar(note.parentId)}`] : [];
  }
  if (key === 'relatedIds') {
    if (!note.relatedIds?.length) return [];
    return ['relatedIds:', ...note.relatedIds.map((r) => `  - ${yamlScalar(r)}`)];
  }
  if (key === 'tags') {
    if (!note.tags?.length) return [];
    return ['tags:', ...note.tags.map((t) => `  - ${yamlScalar(t)}`)];
  }
  if (key === 'links') {
    if (!note.links?.length) return [];
    const out = ['links:'];
    for (const l of note.links) {
      const entries = Object.entries(l).filter(([, v]) => v !== null && v !== undefined && v !== '');
      entries.forEach(([k, v], idx) => {
        out.push(`${idx === 0 ? '  - ' : '    '}${k}: ${yamlScalar(v)}`);
      });
    }
    return out;
  }
  return [];
}

/**
 * Surgically patch only the keys present in `patch` (plus `updated`) inside an existing
 * Markdown note's YAML front matter, leaving every untouched key, comment, indentation,
 * multi-line scalar, flow array, and untouched body byte-for-byte verbatim.
 */
function patchNoteMarkdown(rawText, patch, updatedNote) {
  const hasBom = rawText.startsWith('\uFEFF');
  const text = hasBom ? rawText.slice(1) : rawText;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const fmMatch = /^---(\r?\n)([\s\S]*?)\r?\n---(\r?\n\r?\n|\r?\n|$)/.exec(text);
  if (!fmMatch) {
    return serializeNoteMarkdown(updatedNote);
  }

  const fmLines = fmMatch[2].split(/\r?\n/);
  const entries = [];
  for (let i = 0; i < fmLines.length; i++) {
    const line = fmLines[i];
    const prev = entries.length ? entries[entries.length - 1] : null;

    // A comment or blank line at column 0 stays as its own untouched entry unless it is a blank line
    // inside an indented block scalar (followed by another indented line).
    if (line === '') {
      const nextIndented = i + 1 < fmLines.length && /^[ \t]+\S/.test(fmLines[i + 1]);
      if (prev && prev.key && prev.allowsBlock && nextIndented) {
        prev.lines.push(line);
      } else {
        entries.push({ key: null, allowsBlock: false, lines: [line] });
      }
      continue;
    }

    if (/^[ \t]*#/.test(line) && !/^[ \t]+/.test(line)) {
      entries.push({ key: null, allowsBlock: false, lines: [line] });
      continue;
    }

    // Indented comment directly below a single-line scalar (e.g. `status: open`) stays untouched
    if (/^[ \t]+#/.test(line) && (!prev || !prev.allowsBlock)) {
      entries.push({ key: null, allowsBlock: false, lines: [line] });
      continue;
    }

    // Indented continuation line belongs to previous key
    if (/^[ \t]+/.test(line)) {
      if (prev) prev.lines.push(line);
      else entries.push({ key: null, allowsBlock: false, lines: [line] });
      continue;
    }

    // Unindented sequence item (`- ...`) belongs to previous key only if previous key opened a sequence
    if (/^-(?:\s|$)/.test(line)) {
      if (prev && prev.key && prev.allowsBlock) prev.lines.push(line);
      else entries.push({ key: null, allowsBlock: false, lines: [line] });
      continue;
    }

    // Any column-0 YAML mapping line (including ASCII, Unicode, or quoted keys) starts a new entry.
    const managedMatch = /^([A-Za-z][A-Za-z0-9_-]*):(?:\s*(.*))?$/s.exec(line);
    if (managedMatch) {
      const key = managedMatch[1];
      const rest = (managedMatch[2] || '').trim();
      const allowsBlock =
        rest === '' ||
        rest.startsWith('#') ||
        rest.startsWith('|') ||
        rest.startsWith('>') ||
        (rest.startsWith('[') && !rest.endsWith(']'));
      entries.push({ key, allowsBlock, lines: [line] });
      continue;
    }

    // Any other column-0 line (non-ASCII key, quoted key, key with spaces, etc.) is its own untouched entry.
    entries.push({ key: null, allowsBlock: true, lines: [line] });
  }

  const keysToRewrite = new Set(['updated']);
  for (const k of ['id', 'projectId', 'kind', 'title', 'status', 'proposedBy', 'proposedTitle', 'parentId', 'relatedIds', 'tags', 'links']) {
    if (patch[k] !== undefined) keysToRewrite.add(k);
  }

  const seen = new Set();
  const outLines = [];
  for (const entry of entries) {
    if (entry.key && keysToRewrite.has(entry.key)) {
      if (!seen.has(entry.key)) {
        seen.add(entry.key);
        outLines.push(...serializeFieldLines(entry.key, updatedNote));
      }
    } else {
      outLines.push(...entry.lines);
    }
  }

  for (const key of keysToRewrite) {
    if (!seen.has(key)) {
      outLines.push(...serializeFieldLines(key, updatedNote));
    }
  }

  const rawBody = text.slice(fmMatch[0].length);
  const finalBody = patch.body !== undefined ? String(patch.body ?? '') : rawBody;
  const sep = fmMatch[3] || (finalBody ? `${eol}${eol}` : eol);
  return `${hasBom ? '\uFEFF' : ''}---${eol}${outLines.join(eol)}${eol}---${sep}${finalBody}`;
}

export async function updateResearchNote(archiveDir, projectId, noteId, patch) {
  assertSafeId(projectId, 'projectId');
  assertSafeId(noteId, 'noteId');
  assertObject(patch, 'Research note update');
  if (patch.id !== undefined && patch.id !== noteId) {
    throw httpError(400, 'Research note id cannot be changed.');
  }

  return withLock(archiveDir, async () => {
    const filePath = safeResolve(projectsRoot(archiveDir), projectId, 'notes', `${noteId}.md`);
    let raw;
    try {
      raw = await fs.readFile(filePath, 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        throw httpError(404, `Research note "${noteId}" not found in project "${projectId}".`);
      }
      throw err;
    }

    const { note: existing } = parseNoteMarkdownWithMeta(raw, noteId, projectId);
    if (patch.expectedTitle !== undefined && String(existing.title || '') !== String(patch.expectedTitle || '')) {
      throw httpError(409, 'This note changed elsewhere.');
    }
    if (patch.expectedUpdated !== undefined && String(existing.updated || '') !== String(patch.expectedUpdated || '')) {
      throw httpError(409, 'This note changed elsewhere.');
    }

    const kind = patch.kind !== undefined ? String(patch.kind).trim().toLowerCase() : existing.kind;
    if (patch.kind !== undefined && !NOTE_KINDS.has(kind)) {
      throw httpError(400, 'Research note kind must be question, claim, or evidence.');
    }
    const title = patch.title !== undefined
      ? (typeof patch.title === 'string' && patch.title.trim() ? patch.title.trim() : (() => { throw httpError(400, 'Research note title cannot be empty.'); })())
      : existing.title;
    const status = patch.status !== undefined && String(patch.status).trim() ? String(patch.status).trim() : existing.status;
    const proposedBy = patch.proposedBy !== undefined
      ? (patch.proposedBy ? assertSafeId(String(patch.proposedBy).trim(), 'proposedBy') : null)
      : (existing.proposedBy || null);
    const parentId = patch.parentId !== undefined
      ? (patch.parentId ? assertSafeId(String(patch.parentId).trim(), 'parentId') : null)
      : existing.parentId;
    const relatedIds = patch.relatedIds !== undefined
      ? (Array.isArray(patch.relatedIds) ? [...new Set(patch.relatedIds.map((r) => assertSafeId(String(r).trim(), 'relatedId')))] : [])
      : existing.relatedIds;
    const tags = patch.tags !== undefined
      ? (Array.isArray(patch.tags) ? [...new Set(patch.tags.map((t) => String(t).trim()).filter(Boolean))] : [])
      : existing.tags;
    const links = patch.links !== undefined ? normalizePassageLinks(patch.links) : existing.links;
    const body = patch.body !== undefined ? String(patch.body ?? '') : existing.body;

    // A find kept before this was written down: what stood there until now was the agent's.
    const proposedTitle = existing.proposedTitle ?? (proposedBy && title !== existing.title ? agentTitle(existing) : null);

    const updated = {
      ...existing,
      kind,
      title,
      status,
      proposedBy,
      proposedTitle,
      parentId,
      relatedIds,
      tags,
      links,
      body,
      updated: new Date().toISOString(),
    };

    await atomicWriteFile(filePath, patchNoteMarkdown(raw, { ...patch, proposedTitle: proposedTitle === existing.proposedTitle ? undefined : proposedTitle }, updated), 'utf8');
    return updated;
  });
}

/**
 * A question goes to another project with everything that stands under it: the same files, in the other folder. One whose
 * number is taken there gets a new one, and what points at it follows. If a file cannot go, those that went come back.
 */
export async function moveResearchQuestion(archiveDir, projectId, noteId, toProjectId) {
  assertSafeId(projectId, 'projectId');
  assertSafeId(noteId, 'noteId');
  assertSafeId(toProjectId, 'projectId');
  if (projectId.toLowerCase() === toProjectId.toLowerCase()) throw httpError(400, 'The question is there already.');

  return withLock(archiveDir, async () => {
    const at = (id, ...rest) => safeResolve(projectsRoot(archiveDir), id, ...rest);
    const [from, to] = await Promise.all([projectId, toProjectId].map((id) => readJsonIfExists(at(id, 'project.json'), null)));
    if (!from || !to) throw httpError(404, `Research project "${from ? toProjectId : projectId}" not found.`);

    const names = async (id) => (await safeReadDir(at(id, 'notes'))).filter((d) => d.isFile() && /\.md$/i.test(d.name)).map((d) => d.name);
    const files = await Promise.all((await names(projectId)).map(async (name) => {
      const raw = await fs.readFile(at(projectId, 'notes', name), 'utf8');
      const bare = path.basename(name, path.extname(name));
      return { name, bare, raw, note: parseNoteMarkdownWithMeta(raw, bare, projectId).note };
    }));
    const first = files.find((f) => f.note.id === noteId);
    if (!first) throw httpError(404, `Research note "${noteId}" not found in project "${projectId}".`);
    if (first.note.kind !== 'question') throw httpError(400, 'Only a question can go to another project.');
    const going = [first];
    for (const f of going) going.push(...files.filter((x) => x.note.parentId === f.note.id && !going.includes(x)));

    if (new Set(going.map((f) => f.note.id.toLowerCase())).size < going.length) throw httpError(409, 'Two notes under this question have the same number.');

    const taken = new Set((await names(toProjectId)).map((name) => path.basename(name, path.extname(name)).toLowerCase()));
    const ids = new Map();
    let next = Number(/\d+$/.exec(await nextNoteId(archiveDir, at(toProjectId, 'notes')))[0]);
    for (const { note, bare } of going) if (taken.has(note.id.toLowerCase()) || taken.has(bare.toLowerCase())) ids.set(note.id, `rn-${next++}`);
    const now = (id) => ids.get(id) || id;

    const moved = [];
    const go = async (src, dest, tries = 5) => {
      try {
        wrote(src, dest);
        await fs.rename(src, dest);
      } catch (err) {
        if (!tries || !['EPERM', 'EACCES', 'EBUSY'].includes(err?.code)) throw err;
        await new Promise((r) => setTimeout(r, 25 * (6 - tries)));
        await go(src, dest, tries - 1);
      }
    };
    await ensureDir(at(toProjectId, 'notes'));
    try {
      for (const { name, raw, note } of going) {
        const patch = { projectId: toProjectId };
        if (ids.has(note.id)) patch.id = now(note.id);
        if (ids.has(note.parentId)) patch.parentId = now(note.parentId);
        if (note.relatedIds?.some((id) => ids.has(id))) patch.relatedIds = note.relatedIds.map(now);
        if (note.links?.some((l) => ids.has(l.ref))) patch.links = note.links.map((l) => (ids.has(l.ref) ? { ...l, ref: now(l.ref) } : l));
        const src = at(projectId, 'notes', name), dest = at(toProjectId, 'notes', ids.has(note.id) ? `${now(note.id)}.md` : name);
        await go(src, dest);
        moved.push({ src, dest, raw });
        await atomicWriteFile(dest, patchNoteMarkdown(raw, patch, { ...note, ...patch }), 'utf8');
      }
    } catch (err) {
      for (const { src, dest, raw } of moved.reverse()) {
        await go(dest, src).then(() => atomicWriteFile(src, raw, 'utf8')).catch(() => {});
      }
      if (['EPERM', 'EACCES', 'EBUSY'].includes(err?.code)) throw httpError(409, 'Another program holds one of its files open.');
      throw err;
    }

    // Where an agent found nothing for this question in a book, that goes along, and so does the book if you had added it.
    const checks = (from.tableChecks || []).filter((c) => c && going.some((f) => f.note.id === c.questionId));
    if (checks.length) {
      const updated = new Date().toISOString(), books = (from.tableSources || []).filter((x) => checks.some((c) => c.rowKey === x) && !(to.tableSources || []).includes(x));
      await atomicWriteJson(at(toProjectId, 'project.json'), { ...to, tableChecks: [...(to.tableChecks || []), ...checks.map((c) => ({ ...c, questionId: now(c.questionId) }))], ...(books.length ? { tableSources: [...(to.tableSources || []), ...books] } : {}), updated });
      await atomicWriteJson(at(projectId, 'project.json'), { ...from, tableChecks: from.tableChecks.filter((c) => !checks.includes(c)), updated });
    }
    return { ok: true, id: now(noteId), projectId: toProjectId, moved: going.length, renumbered: Object.fromEntries(ids) };
  });
}

export async function deleteResearchNote(archiveDir, projectId, noteId) {
  assertSafeId(projectId, 'projectId');
  assertSafeId(noteId, 'noteId');
  return withLock(archiveDir, async () => {
    const filePath = safeResolve(projectsRoot(archiveDir), projectId, 'notes', `${noteId}.md`);
    if (!(await pathExists(filePath))) {
      throw httpError(404, `Research note "${noteId}" not found in project "${projectId}".`);
    }
    const trashedTo = await moveToTrash(archiveDir, filePath, 'notes');
    return { ok: true, id: noteId, projectId, trashedTo };
  });
}

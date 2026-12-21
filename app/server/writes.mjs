import fs from 'node:fs/promises';
import path from 'node:path';
import {
  safeResolve,
  atomicWriteFile,
  atomicWriteJson,
  moveToTrash,
  contentRevision,
  readJsonIfExists,
  slugify,
  todayIso,
  wordCount,
} from './fs-atomic.mjs';

const ALLOWED_ANNOTATION_KINDS = new Set([
  'mark',
  'note',
  'highlight',
  'crossref',
  'objection',
  'question',
]);

const ALLOWED_MANUSCRIPT_KINDS = new Set(['novel', 'essay', 'essays']);
const FORBIDDEN_STATE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const writeQueues = new Map();

/**
 * Serialize async write operations sharing a resource key so concurrent
 * read-modify-write sequences never interleave or drop updates.
 */
export function enqueueWrite(key, fn) {
  const k = String(key);
  const prev = writeQueues.get(k) || Promise.resolve();
  const run = prev.then(() => fn());
  const tail = run
    .then(
      () => {},
      () => {}
    )
    .finally(() => {
      if (writeQueues.get(k) === tail) {
        writeQueues.delete(k);
      }
    });
  writeQueues.set(k, tail);
  return run;
}

function archiveQueueKey(archiveDir, scope) {
  const resolved = path.resolve(archiveDir);
  const normalized = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  return `${normalized}::${scope}`;
}

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function assertObject(value, label = 'Request body') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw httpError(400, `${label} must be a JSON object.`);
  }
}

function splitParagraphs(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

async function pathExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function listDirEntries(dirPath) {
  try {
    return await fs.readdir(dirPath, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
}

function isSafeIdSegment(value) {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9._-]*$/i.test(value) && !value.includes('..');
}

function isValidIsoDate(str) {
  if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const [y, m, d] = str.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function yamlScalar(value) {
  const s = String(value ?? '');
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

function readJsonlLines(raw) {
  const lines = String(raw || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => line.trim().length > 0);
  const items = [];
  for (const line of lines) {
    try {
      items.push({ raw: line, obj: JSON.parse(line) });
    } catch {
      // Preserve unreadable lines rather than silently discarding user data.
      items.push({ raw: line, obj: null });
    }
  }
  return items;
}

async function resolveWorkIdForAnnotation(archiveDir, textId, explicitWorkId) {
  if (explicitWorkId !== undefined && explicitWorkId !== null && explicitWorkId !== '') {
    if (typeof explicitWorkId !== 'string' || !isSafeIdSegment(explicitWorkId)) {
      throw httpError(400, 'Invalid workId.');
    }
    const metaPath = safeResolve(archiveDir, 'books', explicitWorkId, 'meta.json');
    if (await pathExists(metaPath)) {
      return explicitWorkId;
    }
    if (!textId) {
      throw httpError(404, 'Work not found.');
    }
  }

  if (!textId) {
    throw httpError(400, 'textId or workId is required.');
  }
  if (typeof textId !== 'string' || !textId.trim()) {
    throw httpError(400, 'Invalid textId.');
  }

  const booksDir = safeResolve(archiveDir, 'books');
  const entries = await listDirEntries(booksDir);
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const workDirName = entry.name;
    if (!isSafeIdSegment(workDirName)) continue;
    const workDir = safeResolve(booksDir, workDirName);

    const meta = await readJsonIfExists(safeResolve(workDir, 'meta.json'), null);
    if (meta) {
      const textLists = [meta.textIds, meta.anchorTexts];
      for (const list of textLists) {
        if (Array.isArray(list) && list.includes(textId)) {
          return isSafeIdSegment(meta.id) ? meta.id : workDirName;
        }
      }
    }

    const textDir = safeResolve(workDir, 'text');
    const textFiles = await listDirEntries(textDir);
    for (const tf of textFiles) {
      if (!tf.isFile() || !tf.name.endsWith('.json')) continue;
      const tJson = await readJsonIfExists(safeResolve(textDir, tf.name), null);
      if (tJson && tJson.id === textId) {
        return meta && isSafeIdSegment(meta.id) ? meta.id : workDirName;
      }
    }
  }

  throw httpError(404, 'Text not found.');
}

async function nextAnnotationId(archiveDir) {
  const notesDir = safeResolve(archiveDir, 'notes');
  const entries = await listDirEntries(notesDir);
  let maxNum = 0;
  const seen = new Set();

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
    const filePath = safeResolve(notesDir, entry.name);
    let raw = '';
    try {
      raw = await fs.readFile(filePath, 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') continue;
      throw err;
    }
    for (const { obj } of readJsonlLines(raw)) {
      if (!obj || typeof obj.id !== 'string') continue;
      seen.add(obj.id);
      const m = /^a-(\d+)$/i.exec(obj.id);
      if (m) {
        const num = Number(m[1]);
        if (Number.isFinite(num) && num > maxNum) maxNum = num;
      }
    }
  }

  let next = maxNum + 1;
  let candidate = `a-${String(next).padStart(3, '0')}`;
  while (seen.has(candidate)) {
    next += 1;
    candidate = `a-${String(next).padStart(3, '0')}`;
  }
  return candidate;
}

async function findAnnotationFile(archiveDir, id) {
  const notesDir = safeResolve(archiveDir, 'notes');
  const entries = await listDirEntries(notesDir);
  const files = entries
    .filter((e) => e.isFile() && e.name.endsWith('.jsonl'))
    .map((e) => e.name)
    .sort();

  for (const fileName of files) {
    const filePath = safeResolve(notesDir, fileName);
    let raw = '';
    try {
      raw = await fs.readFile(filePath, 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') continue;
      throw err;
    }
    const items = readJsonlLines(raw);
    const index = items.findIndex((x) => x.obj && x.obj.id === id);
    if (index !== -1) {
      return { filePath, items, index };
    }
  }
  return null;
}

export async function createAnnotation(archiveDir, body) {
  assertObject(body);

  const textId = body.textId !== undefined && body.textId !== null && body.textId !== ''
    ? String(body.textId).trim()
    : null;
  if (typeof body.quote !== 'string') {
    throw httpError(400, 'quote must be a string.');
  }

  const rawKind = body.kind === undefined || body.kind === null || body.kind === ''
    ? 'note'
    : body.kind;
  if (typeof rawKind !== 'string' || !ALLOWED_ANNOTATION_KINDS.has(rawKind)) {
    throw httpError(400, 'Invalid annotation kind.');
  }

  return enqueueWrite(archiveQueueKey(archiveDir, 'notes'), async () => {
    const workId = await resolveWorkIdForAnnotation(archiveDir, textId, body.workId);

    let target;
    if (body.block !== undefined && body.block !== null && String(body.block).trim() !== '') {
      const blockStr = String(body.block).trim();
      if (blockStr.includes(':')) {
        target = blockStr;
      } else if (textId) {
        target = `${textId}:${blockStr}`;
      } else {
        target = `${workId}:${blockStr}`;
      }
    } else {
      target = textId || workId;
    }

    const quote = String(body.quote);
    const start = typeof body.start === 'number' && Number.isFinite(body.start) ? body.start : 0;
    const end = typeof body.end === 'number' && Number.isFinite(body.end) ? body.end : quote.length;
    const id = await nextAnnotationId(archiveDir);

    const annotation = {
      id,
      date: todayIso(),
      kind: rawKind,
      workId,
      textId: textId || null,
      target,
      targetType: target.includes(':') ? 'block' : 'text',
      quote,
      start,
      end,
      note: body.note != null ? String(body.note) : '',
      motifs: Array.isArray(body.motifs) ? body.motifs.map(String) : [],
      links: Array.isArray(body.links) ? body.links.map(String) : [],
    };

    const notesPath = safeResolve(archiveDir, 'notes', `${workId}.jsonl`);
    let existingLines = [];
    try {
      const raw = await fs.readFile(notesPath, 'utf8');
      existingLines = raw
        .replace(/\r\n/g, '\n')
        .split('\n')
        .filter((line) => line.trim().length > 0);
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }

    existingLines.push(JSON.stringify(annotation));
    await atomicWriteFile(notesPath, existingLines.join('\n') + '\n', 'utf8');

    return { annotation };
  });
}

export async function updateAnnotation(archiveDir, id, body) {
  if (typeof id !== 'string' || !/^a-[a-z0-9-]+$/i.test(id)) {
    throw httpError(400, 'Invalid annotation id.');
  }
  assertObject(body);

  if (body.kind !== undefined) {
    if (typeof body.kind !== 'string' || !ALLOWED_ANNOTATION_KINDS.has(body.kind)) {
      throw httpError(400, 'Invalid annotation kind.');
    }
  }

  return enqueueWrite(archiveQueueKey(archiveDir, 'notes'), async () => {
    const found = await findAnnotationFile(archiveDir, id);
    if (!found) {
      throw httpError(404, 'Annotation not found.');
    }

    const { filePath, items, index } = found;
    const updated = { ...items[index].obj };
    if (body.note !== undefined) {
      updated.note = body.note === null ? '' : String(body.note);
    }
    if (body.kind !== undefined) {
      updated.kind = body.kind;
    }

    items[index] = { raw: JSON.stringify(updated), obj: updated };
    const output = items.map((x) => x.raw).join('\n') + '\n';
    await atomicWriteFile(filePath, output, 'utf8');

    return { annotation: updated };
  });
}

export async function deleteAnnotation(archiveDir, id) {
  if (typeof id !== 'string' || !/^a-[a-z0-9-]+$/i.test(id)) {
    throw httpError(400, 'Invalid annotation id.');
  }

  return enqueueWrite(archiveQueueKey(archiveDir, 'notes'), async () => {
    const found = await findAnnotationFile(archiveDir, id);
    if (!found) {
      throw httpError(404, 'Annotation not found.');
    }

    const { filePath, items, index } = found;
    items.splice(index, 1);

    if (items.length === 0) {
      await moveToTrash(archiveDir, filePath);
    } else {
      const output = items.map((x) => x.raw).join('\n') + '\n';
      await atomicWriteFile(filePath, output, 'utf8');
    }

    return { ok: true };
  });
}

export async function createManuscript(archiveDir, body) {
  assertObject(body);

  if (typeof body.title !== 'string' || !body.title.trim()) {
    throw httpError(400, 'Manuscript title is required.');
  }
  const title = body.title.trim();

  const rawKind = body.kind === undefined || body.kind === null || body.kind === ''
    ? 'novel'
    : body.kind;
  if (typeof rawKind !== 'string' || !ALLOWED_MANUSCRIPT_KINDS.has(rawKind)) {
    throw httpError(400, 'Manuscript kind must be novel or essay.');
  }

  return enqueueWrite(archiveQueueKey(archiveDir, 'manuscripts'), async () => {
    const baseSlug = slugify(title, 'manuscript');
    let id = `ms-${baseSlug}`;
    let suffix = 2;
    while (await pathExists(safeResolve(archiveDir, 'manuscripts', id))) {
      id = `ms-${baseSlug}-${suffix}`;
      suffix += 1;
    }

    const manuscript = {
      id,
      title,
      kind: rawKind,
      status: 'drafting',
      started: todayIso(),
      words: 0,
      targetWords: null,
      dayTarget: null,
      premise: body.premise != null ? String(body.premise) : '',
      synopsis: [],
      parts: [],
      characters: [],
      motifs: [],
      chapters: [],
    };

    const metaPath = safeResolve(archiveDir, 'manuscripts', id, 'manuscript.json');
    await atomicWriteJson(metaPath, manuscript);

    return { manuscript };
  });
}

async function readExistingChapterOnDisk(msDir, chNum, oldFile, newFile) {
  if (oldFile) {
    const oldPath = safeResolve(msDir, oldFile);
    try {
      const text = await fs.readFile(oldPath, 'utf8');
      return { existingPath: oldPath, existingFile: oldFile, currentText: text };
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }
  }

  const newPath = safeResolve(msDir, newFile);
  if (!oldFile || newPath !== safeResolve(msDir, oldFile)) {
    try {
      const text = await fs.readFile(newPath, 'utf8');
      return { existingPath: newPath, existingFile: newFile, currentText: text };
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }
  }

  const entries = await listDirEntries(msDir);
  const mdFiles = entries
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.md'))
    .map((e) => e.name)
    .sort();
  for (const name of mdFiles) {
    const m = /^(\d+)(?:-(.*))?\.md$/i.exec(name);
    if (m && parseInt(m[1], 10) === chNum) {
      const candidatePath = safeResolve(msDir, name);
      try {
        const text = await fs.readFile(candidatePath, 'utf8');
        return { existingPath: candidatePath, existingFile: name, currentText: text };
      } catch (err) {
        if (!err || err.code !== 'ENOENT') throw err;
      }
    }
  }

  return { existingPath: null, existingFile: null, currentText: null };
}

export async function saveManuscriptChapter(archiveDir, msId, n, body) {
  if (typeof msId !== 'string' || !/^ms-[a-z0-9-]+$/i.test(msId)) {
    throw httpError(400, 'Invalid manuscript id.');
  }

  const nStr = String(n ?? '').trim();
  const chNum = /^\d+$/.test(nStr) ? Number(nStr) : NaN;
  if (!Number.isInteger(chNum) || chNum < 1 || chNum > 999) {
    throw httpError(400, 'Chapter number must be an integer between 1 and 999.');
  }

  assertObject(body);
  if (typeof body.text !== 'string') {
    throw httpError(400, 'Chapter text must be a string.');
  }
  if (body.title !== undefined && body.title !== null && typeof body.title !== 'string') {
    throw httpError(400, 'Chapter title must be a string.');
  }

  let checkRevision = false;
  let expectedRev = null;
  if (body.baseRevision !== undefined) {
    if (body.baseRevision !== null && typeof body.baseRevision !== 'string') {
      throw httpError(400, 'baseRevision must be a string or null.');
    }
    checkRevision = true;
    expectedRev = body.baseRevision;
  } else if (body.expectedRevision !== undefined) {
    if (body.expectedRevision !== null && typeof body.expectedRevision !== 'string') {
      throw httpError(400, 'expectedRevision must be a string or null.');
    }
    checkRevision = true;
    expectedRev = body.expectedRevision;
  }

  return enqueueWrite(archiveQueueKey(archiveDir, `manuscript::${msId}`), async () => {
    const msDir = safeResolve(archiveDir, 'manuscripts', msId);
    const metaPath = safeResolve(msDir, 'manuscript.json');
    const meta = await readJsonIfExists(metaPath, null);
    if (!meta) {
      throw httpError(404, 'Manuscript not found.');
    }

    const nn = String(chNum).padStart(2, '0');
    const chId = `${msId}/${nn}`;
    const chapters = Array.isArray(meta.chapters) ? [...meta.chapters] : [];
    const existingIdx = chapters.findIndex((c) => c && (c.n === chNum || c.id === chId));
    const existing = existingIdx !== -1 ? chapters[existingIdx] : null;

    const title =
      body.title !== undefined && body.title !== null && body.title.trim() !== ''
        ? body.title.trim()
        : existing && existing.title
          ? existing.title
          : `Chapter ${chNum}`;

    const newFile = `${nn}-${slugify(title, 'chapter')}.md`;
    const oldFile = existing && typeof existing.file === 'string' ? existing.file : null;
    const chapterPath = safeResolve(msDir, newFile);

    const { existingPath, currentText: currentDiskText } = await readExistingChapterOnDisk(
      msDir,
      chNum,
      oldFile,
      newFile
    );
    const currentRevision = currentDiskText !== null ? contentRevision(currentDiskText) : null;

    if (checkRevision && expectedRev !== currentRevision) {
      const err = httpError(409, 'This chapter changed since you opened it.');
      err.conflict = true;
      err.currentRevision = currentRevision;
      err.currentText = currentDiskText;
      throw err;
    }

    // Write the author's words verbatim, atomically.
    await atomicWriteFile(chapterPath, body.text, 'utf8');

    const newRevision = contentRevision(body.text);
    const words = wordCount(body.text);
    const chapterEntry = {
      ...(existing || {}),
      id: chId,
      manuscriptId: msId,
      n: chNum,
      title,
      file: newFile,
      part: existing && existing.part !== undefined ? existing.part : 1,
      words,
      rev: newRevision,
      status: existing && existing.status && existing.status !== 'unwritten' ? existing.status : 'drafted',
      lastEdited: todayIso(),
      summary: (existing && existing.summary) || '',
      motifs: existing && Array.isArray(existing.motifs) ? existing.motifs : [],
    };
    delete chapterEntry.text;
    delete chapterEntry.hasFullText;

    if (existingIdx !== -1) {
      chapters[existingIdx] = chapterEntry;
    } else {
      chapters.push(chapterEntry);
    }

    const updatedMeta = {
      ...meta,
      chapters,
      ...(typeof meta.nextN === 'number' ? { nextN: Math.max(meta.nextN, chNum + 1) } : {}),
      words: chapters.reduce((sum, c) => sum + (Number(c.words) || 0), 0),
    };
    await atomicWriteJson(metaPath, updatedMeta);

    const previousPath = oldFile ? safeResolve(msDir, oldFile) : existingPath;
    if (previousPath) {
      const samePath =
        process.platform === 'win32'
          ? previousPath.toLowerCase() === chapterPath.toLowerCase()
          : previousPath === chapterPath;
      if (!samePath) {
        await moveToTrash(archiveDir, previousPath);
      }
    }

    const paragraphs = splitParagraphs(body.text);
    return {
      chapter: {
        ...chapterEntry,
        hasFullText: true,
        text: paragraphs,
      },
      words,
      revision: newRevision,
    };
  });
}

async function scanExistingMemoryIds(yourDir) {
  const entries = await listDirEntries(yourDir);
  const existingIds = new Set();
  const existingFiles = new Set();

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
    existingFiles.add(entry.name);
    const filePath = safeResolve(yourDir, entry.name);
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
      if (fmMatch) {
        const idMatch = /^id:\s*(.+)$/m.exec(fmMatch[1]);
        if (idMatch) {
          let val = idMatch[1].trim();
          if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
          }
          if (val) existingIds.add(val);
        }
      }
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }
  }
  return { existingIds, existingFiles };
}

export async function createMemoryEntry(archiveDir, body) {
  assertObject(body);

  if (typeof body.title !== 'string' || !body.title.trim()) {
    throw httpError(400, 'Memory title is required.');
  }
  if (typeof body.body !== 'string') {
    throw httpError(400, 'Memory body must be a string.');
  }

  const title = body.title.trim();
  const date =
    body.date !== undefined && body.date !== null && String(body.date).trim() !== ''
      ? String(body.date).trim()
      : todayIso();

  if (!isValidIsoDate(date)) {
    throw httpError(400, 'Date must be a valid YYYY-MM-DD date.');
  }

  const kind =
    typeof body.kind === 'string' && body.kind.trim()
      ? body.kind.trim()
      : 'journal';

  return enqueueWrite(archiveQueueKey(archiveDir, 'memory::yours'), async () => {
    const yourDir = safeResolve(archiveDir, 'memory', 'yours');
    const { existingIds, existingFiles } = await scanExistingMemoryIds(yourDir);

    const slug = slugify(title, 'entry');

    let id = `h-${date}`;
    if (existingIds.has(id)) {
      const slugId = `h-${date}-${slug}`;
      if (!existingIds.has(slugId)) {
        id = slugId;
      } else {
        let suffix = 2;
        while (existingIds.has(`h-${date}-${suffix}`)) {
          suffix += 1;
        }
        id = `h-${date}-${suffix}`;
      }
    }

    let filename = `${date}-${slug}.md`;
    if (existingFiles.has(filename)) {
      let suffix = 2;
      while (existingFiles.has(`${date}-${slug}-${suffix}.md`)) {
        suffix += 1;
      }
      filename = `${date}-${slug}-${suffix}.md`;
    }

    const filePath = safeResolve(yourDir, filename);
    const frontMatter = [
      '---',
      `id: ${yamlScalar(id)}`,
      `date: ${date}`,
      `title: ${yamlScalar(title)}`,
      `kind: ${yamlScalar(kind)}`,
      '---',
      '',
      '',
    ].join('\n');

    // Preserve the user's body verbatim.
    await atomicWriteFile(filePath, frontMatter + body.body, 'utf8');

    const paragraphs = splitParagraphs(body.body);
    const words = wordCount(body.body);

    const entry = {
      id,
      date,
      kind,
      title,
      text: paragraphs,
      source: filename,
      voice: 'human',
      links: Array.isArray(body.links) ? body.links.map(String) : [],
      motifs: Array.isArray(body.motifs) ? body.motifs.map(String) : [],
      words,
    };

    return { entry };
  });
}

export async function getState(archiveDir) {
  const statePath = safeResolve(archiveDir, 'state.json');
  const data = await readJsonIfExists(statePath, {});
  const state = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  return { state };
}

export async function putState(archiveDir, body) {
  assertObject(body);

  if (typeof body.key !== 'string' || body.key.length === 0) {
    throw httpError(400, 'State key must be a non-empty string.');
  }
  if (FORBIDDEN_STATE_KEYS.has(body.key)) {
    throw httpError(400, 'Invalid state key.');
  }

  return enqueueWrite(archiveQueueKey(archiveDir, 'state'), async () => {
    const statePath = safeResolve(archiveDir, 'state.json');
    const existing = await readJsonIfExists(statePath, {});
    const nextState = Object.create(null);

    if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
      for (const [k, v] of Object.entries(existing)) {
        if (!FORBIDDEN_STATE_KEYS.has(k)) {
          nextState[k] = v;
        }
      }
    }
    nextState[body.key] = body.value;

    const plainState = Object.fromEntries(Object.entries(nextState));
    await atomicWriteJson(statePath, plainState);

    return { state: plainState };
  });
}

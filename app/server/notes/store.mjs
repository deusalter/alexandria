import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  safeResolve,
  ensureDir,
  atomicWriteFile,
  readJsonIfExists,
} from '../fs-atomic.mjs';
import { parseMarkdown, rewriteLinksInMarkdown } from './markdown.mjs';
import {
  classifyExtension,
  notesRootDir,
  openNoteIndex,
  syncNoteIndex,
  isFullSyncDone,
  indexSingleFile,
  removeIndexedPaths,
  buildLookupFromDb,
  resolveLinkTarget,
  queryBacklinks,
  queryOutgoingLinks,
  queryUnresolvedLinks,
  querySearchNotes,
} from './index-db.mjs';
import {
  readPrivacyDoc,
  evaluateAgentAccess,
  updatePrivacyForMove,
} from './privacy.mjs';

const WINDOWS_RESERVED_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
// Refuse OS-illegal chars plus `# ^ [ ]` which conflict with wiki-link syntax
const ILLEGAL_SEGMENT_RE = /[<>:"|?*#^\[\]\x00-\x1f]/;
const MARKDOWN_EXT_RE = /\.(?:md|markdown)$/i;
const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true });

const writeQueues = new Map();

function enqueueWrite(archiveDir, fn) {
  const key = path.resolve(archiveDir);
  const prev = writeQueues.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  writeQueues.set(key, next.catch(() => {}));
  return next;
}

function isMarkdownPath(p) {
  return MARKDOWN_EXT_RE.test(String(p || ''));
}

function stripMarkdownExt(p) {
  return String(p || '').replace(MARKDOWN_EXT_RE, '');
}

function markdownExtOf(p) {
  const m = MARKDOWN_EXT_RE.exec(String(p || ''));
  return m ? m[0] : '';
}

function decodeStrictUtf8(buf) {
  try {
    return { ok: true, text: STRICT_UTF8.decode(buf) };
  } catch {
    return { ok: false, text: null };
  }
}

const MIME_TYPES = {
  '.md': 'text/markdown; charset=utf-8',
  '.markdown': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.tsv': 'text/tab-separated-values; charset=utf-8',
  '.canvas': 'application/json; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

const SANDBOX_EXTS = new Set(['.svg', '.html', '.htm', '.xml']);

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

/**
 * Validate and normalize a POSIX relative path inside `memory/notes/`.
 */
export function validateRelPath(rawPath, { allowEmpty = false } = {}) {
  if (typeof rawPath !== 'string') {
    throw httpError(400, 'Path must be a string.');
  }
  const cleaned = rawPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').trim();
  if (!cleaned) {
    if (allowEmpty) return '';
    throw httpError(400, 'Path is required.');
  }
  if (/^[A-Za-z]:/.test(cleaned)) {
    throw httpError(400, 'Absolute drive paths are not allowed.');
  }
  const segments = cleaned.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      throw httpError(400, 'Invalid path segment.');
    }
    if (seg.startsWith('.')) {
      throw httpError(400, 'Hidden dot paths are not allowed in notes.');
    }
    if (ILLEGAL_SEGMENT_RE.test(seg) || WINDOWS_RESERVED_RE.test(seg)) {
      throw httpError(400, `Invalid file or folder name "${seg}".`);
    }
  }
  return segments.join('/');
}

async function pathStat(absPath) {
  try {
    return await fsp.lstat(absPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

/**
 * Walk every path segment from `rootDir` down to `relPath` with `lstat`,
 * rejecting any symlink or Windows NTFS junction so nothing can escape `rootDir`.
 * Also verifies `realpath` containment for the deepest existing directory/file.
 */
async function assertNoSymlinkEscape(rootDir, relPath) {
  const absRoot = path.resolve(rootDir);
  const rootStat = await pathStat(absRoot);
  if (rootStat && rootStat.isSymbolicLink()) {
    throw httpError(403, 'Notes root cannot be a symbolic link.');
  }
  const realRoot = rootStat ? await fsp.realpath(absRoot) : absRoot;

  if (!relPath) return absRoot;

  const segments = relPath.split('/');
  let cur = absRoot;
  let deepestExisting = rootStat ? absRoot : null;

  for (const seg of segments) {
    cur = path.join(cur, seg);
    const st = await pathStat(cur);
    if (!st) break;
    if (st.isSymbolicLink()) {
      throw httpError(403, 'Symbolic links and junctions are not allowed inside notes.');
    }
    deepestExisting = cur;
  }

  if (deepestExisting && rootStat) {
    const realTarget = await fsp.realpath(deepestExisting);
    const rel = path.relative(realRoot, realTarget);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw httpError(403, 'Path escapes notes directory.');
    }
  }

  return safeResolve(absRoot, relPath);
}

async function moveFileOrDirAtomic(srcAbs, destAbs) {
  await ensureDir(path.dirname(destAbs));
  let lastErr = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await fsp.rename(srcAbs, destAbs);
      return;
    } catch (err) {
      lastErr = err;
      if (err && (err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY')) {
        await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
        continue;
      }
      if (err && err.code === 'EXDEV') {
        await fsp.cp(srcAbs, destAbs, { recursive: true, errorOnExist: true });
        await fsp.rm(srcAbs, { recursive: true, force: true });
        return;
      }
      throw err;
    }
  }
  throw lastErr;
}

function buildFolderTree(folders, fileRows, privacyDoc, { includeAttachments = true } = {}) {
  const root = {
    path: '',
    name: '',
    allowAgents: evaluateAgentAccess(privacyDoc, '', { isFolder: true }).allowed,
    noteCount: 0,
    attachmentCount: 0,
    totalWords: 0,
    folders: [],
    files: [],
  };

  const nodeMap = new Map([['', root]]);

  const ensureFolderNode = (folderPath) => {
    if (!folderPath) return root;
    if (nodeMap.has(folderPath)) return nodeMap.get(folderPath);
    const parentPath = path.posix.dirname(folderPath) === '.' ? '' : path.posix.dirname(folderPath);
    const parentNode = ensureFolderNode(parentPath);
    const node = {
      path: folderPath,
      name: path.posix.basename(folderPath),
      allowAgents: evaluateAgentAccess(privacyDoc, folderPath, { isFolder: true }).allowed,
      noteCount: 0,
      attachmentCount: 0,
      totalWords: 0,
      folders: [],
      files: [],
    };
    parentNode.folders.push(node);
    nodeMap.set(folderPath, node);
    return node;
  };

  for (const folder of folders) {
    ensureFolderNode(folder);
  }

  for (const row of fileRows) {
    const isNote = row.kind === 'markdown' || row.kind === 'text';
    if (!isNote && !includeAttachments) continue;
    const node = ensureFolderNode(row.folder);
    node.files.push({
      id: `note:${row.path}`,
      path: row.path,
      folder: row.folder,
      name: row.name,
      ext: row.ext,
      kind: row.kind,
      title: row.title,
      words: row.words,
      mtimeMs: row.mtime_ms,
      size: row.size,
      tags: JSON.parse(row.tags_json || '[]'),
      allowAgents: evaluateAgentAccess(privacyDoc, row.path, { isFolder: false }).allowed,
    });
    if (isNote) node.noteCount += 1;
    else node.attachmentCount += 1;
    node.totalWords += row.words || 0;
  }

  // Sort recursively and aggregate recursive counts
  const finalize = (node) => {
    node.folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    node.files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    let totalNotes = node.noteCount;
    let totalAttachments = node.attachmentCount;
    let totalWords = node.totalWords;
    for (const child of node.folders) {
      finalize(child);
      totalNotes += child.totalNoteCount;
      totalAttachments += child.totalAttachmentCount;
      totalWords += child.totalWords;
    }
    node.totalNoteCount = totalNotes;
    node.totalAttachmentCount = totalAttachments;
    node.totalWords = totalWords;
  };
  finalize(root);
  return root;
}

/**
 * List the folder tree and metadata of all free notes (no bodies loaded).
 */
export async function getNotesTree(archiveDir, { folder = '', includeAttachments = true } = {}) {
  const folderNorm = validateRelPath(folder, { allowEmpty: true });
  const { db, folders } = await syncNoteIndex(archiveDir);
  const privacyDoc = await readPrivacyDoc(archiveDir);

  let rows;
  let filteredFolders = folders;
  if (folderNorm) {
    const prefix = `${folderNorm}/%`;
    rows = db.prepare(`
      SELECT path, folder, name, ext, kind, title, words, mtime_ms, size, tags_json
      FROM files
      WHERE folder = ? OR folder LIKE ?
      ORDER BY path ASC
    `).all(folderNorm, prefix);
    filteredFolders = folders.filter((f) => f === folderNorm || f.startsWith(`${folderNorm}/`));
  } else {
    rows = db.prepare(`
      SELECT path, folder, name, ext, kind, title, words, mtime_ms, size, tags_json
      FROM files
      ORDER BY path ASC
    `).all();
  }

  const tree = buildFolderTree(filteredFolders, rows, privacyDoc, { includeAttachments });
  return {
    root: folderNorm,
    tree: folderNorm ? findSubtree(tree, folderNorm) || {
      path: folderNorm,
      name: path.posix.basename(folderNorm),
      allowAgents: evaluateAgentAccess(privacyDoc, folderNorm, { isFolder: true }).allowed,
      noteCount: 0,
      attachmentCount: 0,
      totalNoteCount: 0,
      totalAttachmentCount: 0,
      totalWords: 0,
      folders: [],
      files: [],
    } : tree,
    counts: {
      files: rows.length,
      notes: rows.filter((r) => r.kind === 'markdown' || r.kind === 'text').length,
      attachments: rows.filter((r) => r.kind !== 'markdown' && r.kind !== 'text').length,
      folders: filteredFolders.length,
    },
  };
}

function findSubtree(node, targetPath) {
  if (node.path === targetPath) return node;
  for (const child of node.folders) {
    if (targetPath === child.path || targetPath.startsWith(`${child.path}/`)) {
      return findSubtree(child, targetPath);
    }
  }
  return null;
}

/**
 * List notes with optional filtering by folder, tag, kind, sort, and pagination.
 */
export async function listNotes(
  archiveDir,
  { folder = '', recursive = true, tag = null, kind = null, sort = 'name', limit = 500, offset = 0 } = {}
) {
  const folderNorm = validateRelPath(folder, { allowEmpty: true });
  const { db } = await syncNoteIndex(archiveDir);
  const privacyDoc = await readPrivacyDoc(archiveDir);

  const where = [];
  const params = [];

  if (folderNorm) {
    if (recursive) {
      where.push('(f.folder = ? OR f.folder LIKE ?)');
      params.push(folderNorm, `${folderNorm}/%`);
    } else {
      where.push('f.folder = ?');
      params.push(folderNorm);
    }
  } else if (!recursive) {
    where.push("f.folder = ''");
  }

  if (kind) {
    where.push('f.kind = ?');
    params.push(String(kind));
  }

  if (tag) {
    const tLower = String(tag).trim().replace(/^#/, '').toLowerCase();
    where.push('EXISTS (SELECT 1 FROM tags t WHERE t.source_path = f.path AND t.tag_lower = ?)');
    params.push(tLower);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const orderSql =
    sort === 'updated'
      ? 'ORDER BY f.mtime_ms DESC, f.path ASC'
      : sort === 'words'
        ? 'ORDER BY f.words DESC, f.path ASC'
        : 'ORDER BY f.path ASC';

  const cap = Math.max(1, Math.min(5000, Number(limit) || 500));
  const off = Math.max(0, Number(offset) || 0);

  const totalRow = db.prepare(`SELECT COUNT(*) AS c FROM files f ${whereSql}`).get(...params);
  const rows = db.prepare(`
    SELECT path, folder, name, ext, kind, title, words, mtime_ms, size, has_frontmatter, tags_json, aliases_json
    FROM files f
    ${whereSql}
    ${orderSql}
    LIMIT ? OFFSET ?
  `).all(...params, cap, off);

  return {
    total: totalRow?.c || 0,
    limit: cap,
    offset: off,
    notes: rows.map((r) => ({
      id: `note:${r.path}`,
      path: r.path,
      folder: r.folder,
      name: r.name,
      ext: r.ext,
      kind: r.kind,
      title: r.title,
      words: r.words,
      mtimeMs: r.mtime_ms,
      size: r.size,
      hasFrontMatter: Boolean(r.has_frontmatter),
      tags: JSON.parse(r.tags_json || '[]'),
      aliases: JSON.parse(r.aliases_json || '[]'),
      allowAgents: evaluateAgentAccess(privacyDoc, r.path, { isFolder: false }).allowed,
    })),
  };
}

/**
 * Open any note instantly: reads the exact bytes directly from disk without
 * walking the full archive, parses Markdown metadata on demand, and attaches
 * cached backlinks + outgoing link resolutions + agent privacy state.
 */
export async function getNote(archiveDir, relPath) {
  const normPath = validateRelPath(relPath);
  const root = notesRootDir(archiveDir);
  const absPath = await assertNoSymlinkEscape(root, normPath);
  const st = await pathStat(absPath);
  if (!st || !st.isFile()) {
    throw httpError(404, 'Note not found.');
  }

  const folder = path.posix.dirname(normPath) === '.' ? '' : path.posix.dirname(normPath);
  const name = path.posix.basename(normPath);
  const ext = path.posix.extname(name).toLowerCase();
  const stem = ext ? name.slice(0, -ext.length) : name;
  const kind = classifyExtension(ext);
  const mtimeMs = Math.round(st.mtimeMs);
  const size = st.size;

  const privacyDoc = await readPrivacyDoc(archiveDir);
  const allowAgents = evaluateAgentAccess(privacyDoc, normPath, { isFolder: false }).allowed;

  // Query cached backlinks without forcing a full-tree walk on every open.
  // If a full sync has never run on this cache yet, sync once so backlinks are complete.
  const db = await openNoteIndex(archiveDir);
  if (!isFullSyncDone(db)) {
    await syncNoteIndex(archiveDir);
  }
  const backlinks = queryBacklinks(db, normPath);

  if (kind === 'markdown') {
    const content = await fsp.readFile(absPath, 'utf8');
    const parsed = parseMarkdown(content, { fallbackTitle: stem || name });
    const lookup = buildLookupFromDb(db);
    const outgoingLinks = parsed.links.map((link) => {
      const resolved = resolveLinkTarget(lookup, link, normPath);
      const targetInfo = resolved.resolvedPath ? lookup.byPath.get(resolved.resolvedPath) : null;
      return {
        kind: link.kind,
        raw: link.raw,
        target: link.target,
        subpath: link.subpath,
        heading: link.heading,
        blockId: link.blockId,
        alias: link.alias,
        line: link.line,
        snippet: link.snippet,
        resolvedPath: resolved.resolvedPath,
        matchedBy: resolved.matchedBy,
        status: resolved.status,
        candidates: resolved.candidates,
        targetKind: targetInfo?.kind || null,
      };
    });

    return {
      id: `note:${normPath}`,
      path: normPath,
      folder,
      name,
      ext,
      kind,
      title: parsed.title,
      mtimeMs,
      size,
      words: parsed.words,
      isBinary: false,
      content,
      frontMatter: parsed.frontMatter.data,
      hasFrontMatter: parsed.frontMatter.hasFrontMatter,
      aliases: parsed.aliases,
      tags: parsed.tags,
      headings: parsed.headings,
      blocks: parsed.blocks,
      tasks: parsed.tasks,
      callouts: parsed.callouts,
      footnotes: parsed.footnotes,
      highlights: parsed.highlights,
      tables: parsed.tables,
      codeBlocks: parsed.codeBlocks,
      features: parsed.features,
      outgoingLinks,
      embeds: outgoingLinks.filter((l) => l.kind === 'embed' || l.kind === 'md-embed'),
      backlinks,
      allowAgents,
    };
  }

  if (kind === 'text' || kind === 'table' || kind === 'canvas') {
    const content = await fsp.readFile(absPath, 'utf8');
    let canvas = null;
    if (kind === 'canvas') {
      try {
        canvas = JSON.parse(content);
      } catch {
        canvas = null;
      }
    }
    return {
      id: `note:${normPath}`,
      path: normPath,
      folder,
      name,
      ext,
      kind,
      title: stem || name,
      mtimeMs,
      size,
      words: (content.match(/\S+/g) || []).length,
      isBinary: false,
      content,
      ...(canvas ? { canvas } : {}),
      frontMatter: {},
      hasFrontMatter: false,
      aliases: [],
      tags: [],
      headings: [],
      blocks: [],
      tasks: [],
      outgoingLinks: [],
      embeds: [],
      backlinks,
      allowAgents,
    };
  }

  // Binary attachment (image, PDF, Word, audio, video, etc.)
  return {
    id: `note:${normPath}`,
    path: normPath,
    folder,
    name,
    ext,
    kind,
    title: stem || name,
    mtimeMs,
    size,
    words: 0,
    isBinary: true,
    content: null,
    mimeType: MIME_TYPES[ext] || 'application/octet-stream',
    rawUrl: `/api/notes/raw?path=${encodeURIComponent(normPath)}`,
    frontMatter: {},
    hasFrontMatter: false,
    aliases: [],
    tags: [],
    headings: [],
    blocks: [],
    tasks: [],
    outgoingLinks: [],
    embeds: [],
    backlinks,
    allowAgents,
  };
}

/**
 * Create a new plain Markdown (or text) note atomically without altering content.
 */
export async function createNote(archiveDir, { path: rawPath, folder = '', title = '', content = '' } = {}) {
  let relPath;
  if (typeof rawPath === 'string' && rawPath.trim()) {
    relPath = validateRelPath(rawPath);
    if (!path.posix.extname(relPath)) relPath += '.md';
  } else if (typeof title === 'string' && title.trim()) {
    const cleanTitle = title.trim().replace(/[<>:"/\\|?*#^\[\]\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleanTitle) throw httpError(400, 'Note title is required.');
    const folderNorm = validateRelPath(folder, { allowEmpty: true });
    relPath = validateRelPath(folderNorm ? `${folderNorm}/${cleanTitle}.md` : `${cleanTitle}.md`);
  } else {
    throw httpError(400, 'Note path or title is required.');
  }

  if (typeof content !== 'string') {
    throw httpError(400, 'Note content must be a string.');
  }

  return enqueueWrite(archiveDir, async () => {
    const absPath = await assertNoSymlinkEscape(notesRootDir(archiveDir), relPath);
    if (await pathStat(absPath)) {
      throw httpError(409, `A note already exists at "${relPath}".`);
    }

    await atomicWriteFile(absPath, content, 'utf8');
    await indexSingleFile(archiveDir, relPath, { reResolveAll: true });
    return getNote(archiveDir, relPath);
  });
}

/**
 * Save exact note bytes verbatim, atomically. Never alters or drops anything.
 */
export async function saveNote(archiveDir, relPath, content, { expectedMtimeMs = null } = {}) {
  const normPath = validateRelPath(relPath);
  if (typeof content !== 'string') {
    throw httpError(400, 'Note content must be a string.');
  }

  return enqueueWrite(archiveDir, async () => {
    const absPath = await assertNoSymlinkEscape(notesRootDir(archiveDir), normPath);
    const st = await pathStat(absPath);
    if (!st || !st.isFile()) {
      throw httpError(404, 'Note not found.');
    }

    const prevDiskMs = Math.round(st.mtimeMs);
    if (expectedMtimeMs !== null && expectedMtimeMs !== undefined) {
      if (Math.abs(prevDiskMs - Number(expectedMtimeMs)) > 5) {
        const err = httpError(409, 'This note changed on disk since you opened it.');
        err.diskMtimeMs = prevDiskMs;
        throw err;
      }
    }

    // Write the person's words verbatim, atomically.
    await atomicWriteFile(absPath, content, 'utf8');

    // Guarantee mtime advances strictly beyond prevDiskMs so concurrent saves with
    // the same expectedMtimeMs within the same millisecond always detect a conflict.
    const afterStat = await fsp.stat(absPath);
    if (Math.round(afterStat.mtimeMs) - prevDiskMs <= 5) {
      const nextMs = Math.max(Date.now(), prevDiskMs + 20);
      const nextDate = new Date(nextMs);
      await fsp.utimes(absPath, nextDate, nextDate);
    }

    await indexSingleFile(archiveDir, normPath, { reResolveAll: false });
    return getNote(archiveDir, normPath);
  });
}

/**
 * Create a folder inside `memory/notes/`.
 */
export async function createFolder(archiveDir, folderPath) {
  const norm = validateRelPath(folderPath);
  return enqueueWrite(archiveDir, async () => {
    const absDir = await assertNoSymlinkEscape(notesRootDir(archiveDir), norm);
    const existing = await pathStat(absDir);
    if (existing && !existing.isDirectory()) {
      throw httpError(409, `A file already exists at "${norm}".`);
    }
    await ensureDir(absDir);
    return { folder: norm, ref: `note-folder:${norm}` };
  });
}

/**
 * Save a binary or text attachment atomically inside `memory/notes/`.
 */
export async function saveAttachment(archiveDir, relPath, buffer, { overwrite = false } = {}) {
  const normPath = validateRelPath(relPath);
  return enqueueWrite(archiveDir, async () => {
    const absPath = await assertNoSymlinkEscape(notesRootDir(archiveDir), normPath);
    if (!overwrite && (await pathStat(absPath))) {
      throw httpError(409, `A file already exists at "${normPath}".`);
    }
    await atomicWriteFile(absPath, buffer);
    await indexSingleFile(archiveDir, normPath, { reResolveAll: true });
    return getNote(archiveDir, normPath);
  });
}

/**
 * Read raw attachment bytes + safe HTTP headers metadata.
 */
export async function readAttachment(archiveDir, relPath) {
  const normPath = validateRelPath(relPath);
  const absPath = await assertNoSymlinkEscape(notesRootDir(archiveDir), normPath);
  const st = await pathStat(absPath);
  if (!st || !st.isFile()) {
    throw httpError(404, 'File not found.');
  }
  const ext = path.posix.extname(normPath).toLowerCase();
  const data = await fsp.readFile(absPath);
  return {
    path: normPath,
    name: path.posix.basename(normPath),
    ext,
    size: data.length,
    mtimeMs: Math.round(st.mtimeMs),
    mimeType: MIME_TYPES[ext] || 'application/octet-stream',
    sandbox: SANDBOX_EXTS.has(ext),
    data,
  };
}

function formatNewWikiTarget(oldTargetRaw, newRelPath, newStemCountMap, newNameCountMap, { forceFullPath = false } = {}) {
  const isMd = isMarkdownPath(newRelPath);
  const hadMdExt = isMarkdownPath(oldTargetRaw);
  const hadSlash = oldTargetRaw.includes('/');
  const newName = path.posix.basename(newRelPath);
  const newExt = markdownExtOf(newName);
  const newStem = isMd ? newName.slice(0, -newExt.length) : newName;
  const newNoExt = isMd ? stripMarkdownExt(newRelPath) : newRelPath;

  const isUnique = isMd
    ? (newStemCountMap.get(newStem.toLowerCase()) || 0) <= 1
    : (newNameCountMap.get(newName.toLowerCase()) || 0) <= 1;

  if (!forceFullPath && !hadSlash && isUnique) {
    return isMd ? (hadMdExt ? newName : newStem) : newName;
  }
  return isMd ? (hadMdExt ? newRelPath : newNoExt) : newRelPath;
}

function computeRelativeTarget(fromNotePath, toTargetPath, preserveDotSlash, preserveMdExt) {
  const fromDir = path.posix.dirname(fromNotePath) === '.' ? '' : path.posix.dirname(fromNotePath);
  let rel = path.posix.relative(fromDir, toTargetPath);
  if (preserveDotSlash && !rel.startsWith('../') && !rel.startsWith('./')) {
    rel = `./${rel}`;
  }
  if (!preserveMdExt && isMarkdownPath(rel)) {
    rel = stripMarkdownExt(rel);
  }
  return rel;
}

/**
 * Build a simulated post-move lookup from preLookup + movedMap so we can check
 * whether any moved note's own shortest-path links would silently repoint or turn ambiguous.
 */
function buildPostMoveLookup(preLookup, movedMap) {
  const byPath = new Map();
  const byPathLower = new Map();
  const byPathNoExtLower = new Map();
  const byStemLower = new Map();
  const byNameLower = new Map();
  const byAliasLower = new Map();

  for (const [oldRel, info] of preLookup.byPath.entries()) {
    const p = movedMap.get(oldRel) || oldRel;
    const folder = path.posix.dirname(p) === '.' ? '' : path.posix.dirname(p);
    const name = path.posix.basename(p);
    const ext = path.posix.extname(name).toLowerCase();
    const stem = ext ? name.slice(0, -ext.length) : name;
    const nextInfo = { ...info, path: p, folder, name, ext };

    byPath.set(p, nextInfo);
    byPathLower.set(p.toLowerCase(), p);
    if (nextInfo.kind === 'markdown') {
      const noExt = ext ? p.slice(0, -ext.length) : p;
      byPathNoExtLower.set(noExt.toLowerCase(), p);
      const sl = stem.toLowerCase();
      if (!byStemLower.has(sl)) byStemLower.set(sl, []);
      byStemLower.get(sl).push(p);
    }
    const nl = name.toLowerCase();
    if (!byNameLower.has(nl)) byNameLower.set(nl, []);
    byNameLower.get(nl).push(p);
  }

  for (const [al, paths] of preLookup.byAliasLower.entries()) {
    byAliasLower.set(al, paths.map((oldRel) => movedMap.get(oldRel) || oldRel));
  }

  return {
    byPath,
    byPathLower,
    byPathNoExtLower,
    byStemLower,
    byNameLower,
    byAliasLower,
    getHeadings: (p) => {
      const info = byPath.get(p);
      if (!info) return [];
      if (!info.headings) {
        try { info.headings = JSON.parse(info._headingsJson || '[]'); } catch { info.headings = []; }
      }
      return info.headings;
    },
    getBlocks: (p) => {
      const info = byPath.get(p);
      if (!info) return [];
      if (!info.blocks) {
        try { info.blocks = JSON.parse(info._blocksJson || '[]'); } catch { info.blocks = []; }
      }
      return info.blocks;
    },
  };
}

/**
 * Rename or move a note, attachment, or folder, surgically updating all wiki-links,
 * embeds, local Markdown links, and Obsidian `.canvas` file nodes across the archive.
 */
export async function moveNoteOrFolder(archiveDir, fromRaw, toRaw, { updateLinks = true } = {}) {
  const fromPath = validateRelPath(fromRaw);
  const toPath = validateRelPath(toRaw);
  if (fromPath === toPath) {
    throw httpError(400, 'Source and destination paths are identical.');
  }

  return enqueueWrite(archiveDir, async () => {
    const root = notesRootDir(archiveDir);
    const srcAbs = await assertNoSymlinkEscape(root, fromPath);
    const destAbs = await assertNoSymlinkEscape(root, toPath);

    const srcStat = await pathStat(srcAbs);
    if (!srcStat) {
      throw httpError(404, 'Source note or folder not found.');
    }
    const isDir = srcStat.isDirectory();
    if (isDir && toPath.startsWith(`${fromPath}/`)) {
      throw httpError(400, 'Cannot move a folder inside itself.');
    }

    // Validate privacy document BEFORE mutating anything on disk so a corrupt privacy file
    // can never leave a move half-completed.
    await readPrivacyDoc(archiveDir);

    // Case-only rename on Windows/macOS needs special care because lstat(destAbs) finds srcAbs!
    const isCaseOnlyRename =
      fromPath.toLowerCase() === toPath.toLowerCase() &&
      path.posix.dirname(fromPath).toLowerCase() === path.posix.dirname(toPath).toLowerCase();

    const destStat = await pathStat(destAbs);
    if (destStat && !isCaseOnlyRename) {
      throw httpError(409, `Destination "${toPath}" already exists.`);
    }

    // Ensure index is current BEFORE the move so we know exact pre-move link resolutions!
    const { db } = await syncNoteIndex(archiveDir);
    const preLookup = buildLookupFromDb(db);

    // Build map of every moved file: oldRelPath -> newRelPath
    const movedMap = new Map();
    if (isDir) {
      const prefix = `${fromPath}/`;
      for (const p of preLookup.byPath.keys()) {
        if (p.startsWith(prefix)) {
          movedMap.set(p, `${toPath}/${p.slice(prefix.length)}`);
        }
      }
    } else {
      movedMap.set(fromPath, toPath);
    }

    // Build pre-move and post-move stem/name frequency counts so we know:
    // (a) whether a moved file's new basename is unique
    // (b) whether any existing unmoved file just became newly colliding and needs shortest-path disambiguation
    const preStemCounts = new Map();
    const preNameCounts = new Map();
    const postStemCounts = new Map();
    const postNameCounts = new Map();
    for (const [oldRel, info] of preLookup.byPath.entries()) {
      const oldName = path.posix.basename(oldRel);
      const oldExt = path.posix.extname(oldName).toLowerCase();
      const oldStem = oldExt ? oldName.slice(0, -oldExt.length) : oldName;
      preNameCounts.set(oldName.toLowerCase(), (preNameCounts.get(oldName.toLowerCase()) || 0) + 1);
      if (info.kind === 'markdown') {
        preStemCounts.set(oldStem.toLowerCase(), (preStemCounts.get(oldStem.toLowerCase()) || 0) + 1);
      }

      const effectivePath = movedMap.get(oldRel) || oldRel;
      const name = path.posix.basename(effectivePath);
      const ext = path.posix.extname(name).toLowerCase();
      const stem = ext ? name.slice(0, -ext.length) : name;
      postNameCounts.set(name.toLowerCase(), (postNameCounts.get(name.toLowerCase()) || 0) + 1);
      if (info.kind === 'markdown') {
        postStemCounts.set(stem.toLowerCase(), (postStemCounts.get(stem.toLowerCase()) || 0) + 1);
      }
    }

    const postLookup = buildPostMoveLookup(preLookup, movedMap);

    // Find unmoved files whose basename just became ambiguous due to the move
    const newlyCollidingTargets = new Set();
    for (const [oldRel, info] of preLookup.byPath.entries()) {
      if (movedMap.has(oldRel)) continue;
      const name = path.posix.basename(oldRel);
      const ext = path.posix.extname(name).toLowerCase();
      const stem = ext ? name.slice(0, -ext.length) : name;
      if (info.kind === 'markdown') {
        if ((preStemCounts.get(stem.toLowerCase()) || 0) === 1 && (postStemCounts.get(stem.toLowerCase()) || 0) > 1) {
          newlyCollidingTargets.add(oldRel);
        }
      } else {
        if ((preNameCounts.get(name.toLowerCase()) || 0) === 1 && (postNameCounts.get(name.toLowerCase()) || 0) > 1) {
          newlyCollidingTargets.add(oldRel);
        }
      }
    }

    // Identify candidate referencing files BEFORE moving on disk
    const candidateSources = new Set();
    const canvasFiles = [];
    if (updateLinks) {
      const stmt = db.prepare('SELECT DISTINCT source_path FROM links WHERE resolved_path = ?');
      for (const oldRel of movedMap.keys()) {
        for (const row of stmt.all(oldRel)) {
          candidateSources.add(row.source_path);
        }
      }
      for (const colRel of newlyCollidingTargets) {
        for (const row of stmt.all(colRel)) {
          candidateSources.add(row.source_path);
        }
      }
      // Also check moved Markdown files themselves (their relative or shortest-path links may change meaning!)
      for (const oldRel of movedMap.keys()) {
        if (isMarkdownPath(oldRel)) {
          candidateSources.add(oldRel);
        }
      }
      // Check .canvas files for file-node references to moved files
      for (const [oldRel, info] of preLookup.byPath.entries()) {
        if (info.kind === 'canvas') {
          canvasFiles.push(oldRel);
        }
      }
    }

    // Perform the filesystem move (for case-only rename on case-insensitive FS, use temp hop)
    if (isCaseOnlyRename) {
      const tmpAbs = path.join(path.dirname(srcAbs), `.rename-${crypto.randomBytes(6).toString('hex')}.tmp`);
      await moveFileOrDirAtomic(srcAbs, tmpAbs);
      await moveFileOrDirAtomic(tmpAbs, destAbs);
    } else {
      await moveFileOrDirAtomic(srcAbs, destAbs);
    }

    // Keep privacy exclusions attached to the moved note/folder
    await updatePrivacyForMove(archiveDir, fromPath, toPath, isDir);

    const updatedFiles = [];
    const skippedFiles = [];

    if (updateLinks && candidateSources.size > 0) {
      for (const oldSourceRel of candidateSources) {
        if (!isMarkdownPath(oldSourceRel)) continue;
        const newSourceRel = movedMap.get(oldSourceRel) || oldSourceRel;
        const sourceAbs = safeResolve(root, newSourceRel);
        let rawBuf;
        try {
          rawBuf = await fsp.readFile(sourceAbs);
        } catch (err) {
          if (err && err.code === 'ENOENT') continue;
          throw err;
        }

        // Never corrupt non-UTF-8 files (e.g. Windows-1252 / Latin-1) during automated link rewrites
        const decoded = decodeStrictUtf8(rawBuf);
        if (!decoded.ok) {
          skippedFiles.push({ path: newSourceRel, reason: 'non-utf8' });
          continue;
        }
        const raw = decoded.text;

        const sourceMoved = movedMap.has(oldSourceRel);

        const { content: rewritten, changes } = rewriteLinksInMarkdown(raw, (link) => {
          if (link.external || !link.target) return null;

          // Resolve using the PRE-move index from the PRE-move source path
          const resolved = resolveLinkTarget(preLookup, link, oldSourceRel);
          if (!resolved.resolvedPath) return null;

          const targetWasMoved = movedMap.has(resolved.resolvedPath);
          const targetNewlyCollides = newlyCollidingTargets.has(resolved.resolvedPath);
          const newTargetRel = movedMap.get(resolved.resolvedPath) || resolved.resolvedPath;

          // If the link resolved via front-matter alias, keep alias unless it would repoint
          if (resolved.matchedBy === 'alias') {
            if (!sourceMoved) return null;
            const postCheck = resolveLinkTarget(postLookup, link, newSourceRel);
            if (postCheck.resolvedPath === newTargetRel) return null;
            return {
              target: formatNewWikiTarget(link.target, newTargetRel, postStemCounts, postNameCounts, { forceFullPath: true }),
            };
          }

          const isRelativeSyntax =
            link.target.startsWith('./') ||
            link.target.startsWith('../') ||
            link.kind === 'markdown' ||
            link.kind === 'md-embed';

          // Check whether moving the source note silently repoints or breaks a shortest-path link
          let sourceMoveRepoints = false;
          if (sourceMoved && !targetWasMoved && !isRelativeSyntax) {
            const postCheck = resolveLinkTarget(postLookup, link, newSourceRel);
            if (postCheck.resolvedPath !== newTargetRel) {
              sourceMoveRepoints = true;
            }
          }

          if (!targetWasMoved && !targetNewlyCollides && !sourceMoveRepoints && !(sourceMoved && isRelativeSyntax)) {
            return null;
          }

          if (link.kind === 'wikilink' || link.kind === 'embed') {
            if (link.target.startsWith('./') || link.target.startsWith('../')) {
              if (!targetWasMoved && !sourceMoved) return null;
              const nextRel = computeRelativeTarget(
                newSourceRel,
                newTargetRel,
                link.target.startsWith('./'),
                isMarkdownPath(link.target) || !isMarkdownPath(newTargetRel)
              );
              return { target: nextRel };
            }
            const nextWiki = formatNewWikiTarget(
              link.target,
              newTargetRel,
              postStemCounts,
              postNameCounts,
              { forceFullPath: sourceMoveRepoints }
            );
            return { target: nextWiki };
          }

          if (!targetWasMoved && !sourceMoved) return null;

          // Standard Markdown link / image: always recompute relative path from source folder
          const preserveDotSlash = link.target.startsWith('./');
          const preserveMdExt =
            isMarkdownPath(link.target) || !isMarkdownPath(newTargetRel);
          const nextRel = computeRelativeTarget(
            newSourceRel,
            newTargetRel,
            preserveDotSlash,
            preserveMdExt
          );
          return { target: nextRel };
        });

        if (changes > 0) {
          await atomicWriteFile(sourceAbs, rewritten, 'utf8');
          updatedFiles.push({ path: newSourceRel, count: changes });
        }
      }
    }

    // Update `.canvas` file nodes pointing to moved files
    if (updateLinks && canvasFiles.length > 0 && movedMap.size > 0) {
      for (const oldCanvasRel of canvasFiles) {
        const newCanvasRel = movedMap.get(oldCanvasRel) || oldCanvasRel;
        const canvasAbs = safeResolve(root, newCanvasRel);
        let rawBuf;
        try {
          rawBuf = await fsp.readFile(canvasAbs);
        } catch (err) {
          if (err && err.code === 'ENOENT') continue;
          throw err;
        }
        const decoded = decodeStrictUtf8(rawBuf);
        if (!decoded.ok) {
          skippedFiles.push({ path: newCanvasRel, reason: 'non-utf8' });
          continue;
        }
        let parsedCanvas;
        try {
          parsedCanvas = JSON.parse(decoded.text);
        } catch {
          continue;
        }
        if (!parsedCanvas || !Array.isArray(parsedCanvas.nodes)) continue;
        let canvasChanges = 0;
        for (const node of parsedCanvas.nodes) {
          if (node && node.type === 'file' && typeof node.file === 'string') {
            const normFile = node.file.replace(/\\/g, '/').replace(/^\/+/, '');
            if (movedMap.has(normFile)) {
              node.file = movedMap.get(normFile);
              canvasChanges += 1;
            }
          }
        }
        if (canvasChanges > 0) {
          await atomicWriteFile(canvasAbs, JSON.stringify(parsedCanvas, null, 2) + '\n', 'utf8');
          updatedFiles.push({ path: newCanvasRel, count: canvasChanges });
        }
      }
    }

    // Resync index cleanly after move + rewrites
    await syncNoteIndex(archiveDir);

    return {
      moved: {
        from: fromPath,
        to: toPath,
        isDir,
        filesMoved: movedMap.size,
      },
      updatedFiles,
      ...(skippedFiles.length ? { skippedFiles } : {}),
    };
  });
}

function trashManifestPath(archiveDir) {
  return safeResolve(archiveDir, 'trash', 'notes', 'manifest.jsonl');
}

async function readTrashEntries(archiveDir) {
  const mPath = trashManifestPath(archiveDir);
  let raw;
  try {
    raw = await fsp.readFile(mPath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
  const items = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      items.push(JSON.parse(line));
    } catch {}
  }
  return items;
}

async function writeTrashEntries(archiveDir, entries) {
  const mPath = trashManifestPath(archiveDir);
  const content = entries.map((e) => JSON.stringify(e)).join('\n') + (entries.length ? '\n' : '');
  await atomicWriteFile(mPath, content, 'utf8');
}

/**
 * Move a note, attachment, or folder to `<archive>/trash/notes/`. Never permanently deletes.
 */
export async function trashPath(archiveDir, relPath) {
  const normPath = validateRelPath(relPath);
  return enqueueWrite(archiveDir, async () => {
    const root = notesRootDir(archiveDir);
    const srcAbs = await assertNoSymlinkEscape(root, normPath);
    const st = await pathStat(srcAbs);
    if (!st) {
      throw httpError(404, 'Note or folder not found.');
    }

    const isDir = st.isDirectory();
    const trashId = `tr-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const baseName = path.posix.basename(normPath);
    const trashRelPath = `${trashId}/${baseName}`;
    const destAbs = safeResolve(archiveDir, 'trash', 'notes', trashId, baseName);

    await moveFileOrDirAtomic(srcAbs, destAbs);

    const entry = {
      id: trashId,
      originalPath: normPath,
      trashRelPath,
      isDir,
      trashedAt: new Date().toISOString(),
    };

    const entries = await readTrashEntries(archiveDir);
    entries.push(entry);
    await writeTrashEntries(archiveDir, entries);

    if (isDir) {
      await syncNoteIndex(archiveDir);
    } else {
      await removeIndexedPaths(archiveDir, [normPath]);
    }

    return { trashed: entry };
  });
}

export async function listTrash(archiveDir) {
  const entries = await readTrashEntries(archiveDir);
  return { items: [...entries].reverse() };
}

/**
 * Restore a trashed note or folder back into `memory/notes/` without overwriting.
 */
export async function restoreTrash(archiveDir, trashId, { targetPath = null } = {}) {
  if (typeof trashId !== 'string' || !/^tr-[a-z0-9-]+$/i.test(trashId)) {
    throw httpError(400, 'Invalid trash id.');
  }
  return enqueueWrite(archiveDir, async () => {
    const entries = await readTrashEntries(archiveDir);
    const idx = entries.findIndex((e) => e.id === trashId);
    if (idx === -1) {
      throw httpError(404, 'Trash item not found.');
    }

    const entry = entries[idx];
    const destRel = validateRelPath(targetPath || entry.originalPath);
    const srcAbs = safeResolve(archiveDir, 'trash', 'notes', ...entry.trashRelPath.split('/'));
    const destAbs = await assertNoSymlinkEscape(notesRootDir(archiveDir), destRel);

    if (!(await pathStat(srcAbs))) {
      throw httpError(404, 'Trashed file is no longer on disk.');
    }
    if (await pathStat(destAbs)) {
      throw httpError(409, `Cannot restore: "${destRel}" already exists.`);
    }

    await moveFileOrDirAtomic(srcAbs, destAbs);
    // Clean empty wrapper dir `<archive>/trash/notes/<trashId>`
    await fsp.rmdir(safeResolve(archiveDir, 'trash', 'notes', trashId)).catch(() => {});

    entries.splice(idx, 1);
    await writeTrashEntries(archiveDir, entries);

    if (entry.isDir) {
      await syncNoteIndex(archiveDir);
    } else {
      await indexSingleFile(archiveDir, destRel, { reResolveAll: true });
    }

    return { restored: { id: trashId, path: destRel, isDir: entry.isDir } };
  });
}

export async function getBacklinks(archiveDir, relPath) {
  const normPath = validateRelPath(relPath);
  const { db } = await syncNoteIndex(archiveDir);
  return { path: normPath, backlinks: queryBacklinks(db, normPath) };
}

export async function getOutgoingLinks(archiveDir, relPath) {
  const normPath = validateRelPath(relPath);
  const { db } = await syncNoteIndex(archiveDir);
  return { path: normPath, links: queryOutgoingLinks(db, normPath) };
}

export async function resolveLink(archiveDir, rawTarget, fromPath = '') {
  const { db } = await syncNoteIndex(archiveDir);
  const lookup = buildLookupFromDb(db);
  const fromNorm = fromPath ? validateRelPath(fromPath) : '';

  const hashIdx = String(rawTarget || '').indexOf('#');
  const target = hashIdx === -1 ? String(rawTarget || '') : String(rawTarget).slice(0, hashIdx);
  const subpath = hashIdx === -1 ? '' : String(rawTarget).slice(hashIdx + 1);
  let heading = null;
  let blockId = null;
  if (subpath.startsWith('^')) blockId = subpath.slice(1) || null;
  else if (subpath) heading = subpath;

  return resolveLinkTarget(lookup, { target, heading, blockId, external: false }, fromNorm);
}

export async function listTags(archiveDir) {
  const { db } = await syncNoteIndex(archiveDir);
  const rows = db.prepare(`
    SELECT MIN(tag) AS tag, tag_lower AS tagLower, COUNT(DISTINCT source_path) AS count
    FROM tags
    GROUP BY tag_lower
    ORDER BY count DESC, tag ASC
  `).all();
  return { tags: rows };
}

export async function listTasks(archiveDir, { status = 'all', folder = '', tag = null } = {}) {
  const folderNorm = validateRelPath(folder, { allowEmpty: true });
  const { db } = await syncNoteIndex(archiveDir);

  const where = [];
  const params = [];
  if (status === 'open') {
    where.push('t.done = 0');
  } else if (status === 'done') {
    where.push('t.done = 1');
  }
  if (folderNorm) {
    where.push('(f.folder = ? OR f.folder LIKE ?)');
    params.push(folderNorm, `${folderNorm}/%`);
  }
  if (tag) {
    const tLower = String(tag).trim().replace(/^#/, '').toLowerCase();
    where.push('EXISTS (SELECT 1 FROM tags tg WHERE tg.source_path = t.source_path AND tg.tag_lower = ?)');
    params.push(tLower);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rows = db.prepare(`
    SELECT
      t.source_path AS path,
      f.title,
      f.folder,
      t.line,
      t.status,
      t.done,
      t.text
    FROM tasks t
    JOIN files f ON f.path = t.source_path
    ${whereSql}
    ORDER BY t.source_path ASC, t.line ASC
  `).all(...params);

  return {
    tasks: rows.map((r) => ({ ...r, done: Boolean(r.done) })),
  };
}

export async function searchNotes(archiveDir, query, opts = {}) {
  const { db } = await syncNoteIndex(archiveDir);
  const folder = opts.folder ? validateRelPath(opts.folder, { allowEmpty: true }) : null;
  const results = querySearchNotes(db, query, { ...opts, folder });
  return { query: String(query || ''), results };
}

export async function getUnresolvedLinks(archiveDir, opts = {}) {
  const { db } = await syncNoteIndex(archiveDir);
  const folder = opts.folder ? validateRelPath(opts.folder, { allowEmpty: true }) : null;
  return { links: queryUnresolvedLinks(db, { ...opts, folder }) };
}

export { readJsonIfExists };

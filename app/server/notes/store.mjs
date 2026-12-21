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
const ILLEGAL_SEGMENT_RE = /[<>:"|?*\x00-\x1f]/;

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
  const absPath = safeResolve(root, normPath);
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
  // If the cache is brand new (empty), sync once so links/backlinks are populated.
  const db = await openNoteIndex(archiveDir);
  const countRow = db.prepare('SELECT COUNT(*) AS c FROM files').get();
  if ((countRow?.c || 0) === 0) {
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
    const cleanTitle = title.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleanTitle) throw httpError(400, 'Note title is required.');
    const folderNorm = validateRelPath(folder, { allowEmpty: true });
    relPath = validateRelPath(folderNorm ? `${folderNorm}/${cleanTitle}.md` : `${cleanTitle}.md`);
  } else {
    throw httpError(400, 'Note path or title is required.');
  }

  if (typeof content !== 'string') {
    throw httpError(400, 'Note content must be a string.');
  }

  const absPath = safeResolve(notesRootDir(archiveDir), relPath);
  if (await pathStat(absPath)) {
    throw httpError(409, `A note already exists at "${relPath}".`);
  }

  await atomicWriteFile(absPath, content, 'utf8');
  await indexSingleFile(archiveDir, relPath, { reResolveAll: true });
  return getNote(archiveDir, relPath);
}

/**
 * Save exact note bytes verbatim, atomically. Never alters or drops anything.
 */
export async function saveNote(archiveDir, relPath, content, { expectedMtimeMs = null } = {}) {
  const normPath = validateRelPath(relPath);
  if (typeof content !== 'string') {
    throw httpError(400, 'Note content must be a string.');
  }

  const absPath = safeResolve(notesRootDir(archiveDir), normPath);
  const st = await pathStat(absPath);
  if (!st || !st.isFile()) {
    throw httpError(404, 'Note not found.');
  }

  if (expectedMtimeMs !== null && expectedMtimeMs !== undefined) {
    const diskMs = Math.round(st.mtimeMs);
    if (Math.abs(diskMs - Number(expectedMtimeMs)) > 5) {
      const err = httpError(409, 'This note changed on disk since you opened it.');
      err.diskMtimeMs = diskMs;
      throw err;
    }
  }

  // Write the person's words verbatim, atomically.
  await atomicWriteFile(absPath, content, 'utf8');
  await indexSingleFile(archiveDir, normPath, { reResolveAll: false });
  return getNote(archiveDir, normPath);
}

/**
 * Create a folder inside `memory/notes/`.
 */
export async function createFolder(archiveDir, folderPath) {
  const norm = validateRelPath(folderPath);
  const absDir = safeResolve(notesRootDir(archiveDir), norm);
  const existing = await pathStat(absDir);
  if (existing && !existing.isDirectory()) {
    throw httpError(409, `A file already exists at "${norm}".`);
  }
  await ensureDir(absDir);
  return { folder: norm, ref: `note-folder:${norm}` };
}

/**
 * Save a binary or text attachment atomically inside `memory/notes/`.
 */
export async function saveAttachment(archiveDir, relPath, buffer, { overwrite = false } = {}) {
  const normPath = validateRelPath(relPath);
  const absPath = safeResolve(notesRootDir(archiveDir), normPath);
  if (!overwrite && (await pathStat(absPath))) {
    throw httpError(409, `A file already exists at "${normPath}".`);
  }
  await atomicWriteFile(absPath, buffer);
  await indexSingleFile(archiveDir, normPath, { reResolveAll: true });
  return getNote(archiveDir, normPath);
}

/**
 * Read raw attachment bytes + safe HTTP headers metadata.
 */
export async function readAttachment(archiveDir, relPath) {
  const normPath = validateRelPath(relPath);
  const absPath = safeResolve(notesRootDir(archiveDir), normPath);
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

function formatNewWikiTarget(oldTargetRaw, newRelPath, newStemCountMap, newNameCountMap) {
  const isMd = newRelPath.toLowerCase().endsWith('.md');
  const hadMdExt = oldTargetRaw.toLowerCase().endsWith('.md');
  const hadSlash = oldTargetRaw.includes('/');
  const newName = path.posix.basename(newRelPath);
  const newStem = isMd ? newName.slice(0, -3) : newName;
  const newNoExt = isMd ? newRelPath.slice(0, -3) : newRelPath;

  const isUnique = isMd
    ? (newStemCountMap.get(newStem.toLowerCase()) || 0) <= 1
    : (newNameCountMap.get(newName.toLowerCase()) || 0) <= 1;

  if (!hadSlash && isUnique) {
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
  if (!preserveMdExt && rel.toLowerCase().endsWith('.md')) {
    rel = rel.slice(0, -3);
  }
  return rel;
}

/**
 * Rename or move a note, attachment, or folder, surgically updating all wiki-links,
 * embeds, and local Markdown links across the archive so links survive renames and moves.
 */
export async function moveNoteOrFolder(archiveDir, fromRaw, toRaw, { updateLinks = true } = {}) {
  const fromPath = validateRelPath(fromRaw);
  const toPath = validateRelPath(toRaw);
  if (fromPath === toPath) {
    throw httpError(400, 'Source and destination paths are identical.');
  }

  const root = notesRootDir(archiveDir);
  const srcAbs = safeResolve(root, fromPath);
  const destAbs = safeResolve(root, toPath);

  const srcStat = await pathStat(srcAbs);
  if (!srcStat) {
    throw httpError(404, 'Source note or folder not found.');
  }
  const isDir = srcStat.isDirectory();
  if (isDir && toPath.startsWith(`${fromPath}/`)) {
    throw httpError(400, 'Cannot move a folder inside itself.');
  }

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
    // Also check moved Markdown files themselves (their relative links `./` / `../` may need updating)
    for (const oldRel of movedMap.keys()) {
      if (oldRel.toLowerCase().endsWith('.md')) {
        candidateSources.add(oldRel);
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

  if (updateLinks && candidateSources.size > 0) {
    for (const oldSourceRel of candidateSources) {
      if (!oldSourceRel.toLowerCase().endsWith('.md')) continue;
      const newSourceRel = movedMap.get(oldSourceRel) || oldSourceRel;
      const sourceAbs = safeResolve(root, newSourceRel);
      let raw;
      try {
        raw = await fsp.readFile(sourceAbs, 'utf8');
      } catch (err) {
        if (err && err.code === 'ENOENT') continue;
        throw err;
      }

      const sourceMoved = movedMap.has(oldSourceRel);

      const { content: rewritten, changes } = rewriteLinksInMarkdown(raw, (link) => {
        if (link.external || !link.target) return null;

        // Resolve using the PRE-move index from the PRE-move source path
        const resolved = resolveLinkTarget(preLookup, link, oldSourceRel);
        if (!resolved.resolvedPath) return null;

        const targetWasMoved = movedMap.has(resolved.resolvedPath);
        const targetNewlyCollides = newlyCollidingTargets.has(resolved.resolvedPath);
        const newTargetRel = movedMap.get(resolved.resolvedPath) || resolved.resolvedPath;

        // If the link resolved via front-matter alias and didn't move, or moved but alias still matches,
        // keep the alias text unless target path changed and was path-based.
        if (resolved.matchedBy === 'alias') {
          return null;
        }

        const isRelativeSyntax =
          link.target.startsWith('./') ||
          link.target.startsWith('../') ||
          link.kind === 'markdown' ||
          link.kind === 'md-embed';

        if (!targetWasMoved && !targetNewlyCollides && !(sourceMoved && isRelativeSyntax)) {
          return null;
        }

        if (link.kind === 'wikilink' || link.kind === 'embed') {
          if (link.target.startsWith('./') || link.target.startsWith('../')) {
            if (!targetWasMoved && !sourceMoved) return null;
            const nextRel = computeRelativeTarget(
              newSourceRel,
              newTargetRel,
              link.target.startsWith('./'),
              link.target.toLowerCase().endsWith('.md') || !newTargetRel.toLowerCase().endsWith('.md')
            );
            return { target: nextRel };
          }
          const nextWiki = formatNewWikiTarget(
            link.target,
            newTargetRel,
            postStemCounts,
            postNameCounts
          );
          return { target: nextWiki };
        }

        if (!targetWasMoved && !sourceMoved) return null;

        // Standard Markdown link / image: always recompute relative path from source folder
        const preserveDotSlash = link.target.startsWith('./');
        const preserveMdExt =
          link.target.toLowerCase().endsWith('.md') || !newTargetRel.toLowerCase().endsWith('.md');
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
  };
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
  const root = notesRootDir(archiveDir);
  const srcAbs = safeResolve(root, normPath);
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
  const entries = await readTrashEntries(archiveDir);
  const idx = entries.findIndex((e) => e.id === trashId);
  if (idx === -1) {
    throw httpError(404, 'Trash item not found.');
  }

  const entry = entries[idx];
  const destRel = validateRelPath(targetPath || entry.originalPath);
  const srcAbs = safeResolve(archiveDir, 'trash', 'notes', ...entry.trashRelPath.split('/'));
  const destAbs = safeResolve(notesRootDir(archiveDir), destRel);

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

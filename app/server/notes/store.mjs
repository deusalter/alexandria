import fs from 'node:fs';
import { signFiling } from './filed-links.mjs';
import { fold } from '../../ui/js/match.js';
import { openTaskQuery, tagsAsked } from '../../ui/js/mind/tags.js';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { standsIn } from '../import/own-queue.mjs';
import { cleanClientKey, lookupClientKey, rememberClientKey, rekeyNotePath } from '../idempotency.mjs';
import {
  safeResolve,
  todayIso,
  nowIsoMs,
  ensureDir,
  atomicWriteFile,
  contentRevision,
  copyToTrash,
  moveToTrash,
  rememberTime,
  renameLetters,
  readJsonIfExists,
  bytesNow,
  isThere,
  holdsNow,
  otherAt,
  statHere,
  untilKept,
  DEFAULT_LOCK_WAIT_MS,
  translateWriteError,
  wordCount,
} from '../fs-atomic.mjs';
import { normalizeHeading, parseMarkdown, renameLeadingHeading, rewriteLinksInMarkdown, slugifyHeading } from './markdown.mjs';
import { pagesBeyond, relinkBeyond } from './beyond.mjs';
import { resolveBookLinks } from './book-links.mjs';
import {
  classifyExtension,
  notesRootDir,
  openNoteIndex,
  syncNoteIndex,
  ensureNoteIndexReady,
  enqueueArchiveOp,
  bumpArchiveWriteGen,
  escapeSqlLike,
  recordIndexedFolder,
  isFullSyncDone,
  indexSingleFile,
  applyMoveIndexUpdate,
  indexFiling,
  removeIndexedPaths,
  knownIndexedNotePaths,
  settleNotes,
  getCachedLookup,
  extractTargetLeafLower,
  resolveLinkTarget,
  asKey,
  queryBacklinks,
  queryOutgoingLinks,
  queryUnresolvedLinks,
  filesTagged,
  queryListSearch,
  queryOpenTaskNotes,
  queryNameMatches,
  queryNamed,
  querySearchNotes,
} from './index-db.mjs';
import { getActiveArchiveIndex, notifyArchiveChanged } from '../index-db.mjs';
import { wrote } from '../writers.mjs';
import { began, keepWhatGoes, lookForYours, wentTo } from '../written-over.mjs';
import {
  readPrivacyDoc,
  agentAccess,
  evaluateAgentAccess,
  filingRules,
  rulesAlong,
  rulesAtBothNames,
  rulesBack,
  closeAsBefore,
  isNoteAllowedForAgents,
  noteRef,
  rulesIn,
  takeAllowToTrash,
  setEntityAgentAccess,
  openIfNeededForApp,
  openIfNeededForAppLocked,
} from './privacy.mjs';
import { isFileHeldArrived, isFolderHeldArrived, listNotePaths, noteOwnAppFile, noteOwnAppFolder, noteOwnAppPaths } from '../sync/folder-arrival.mjs';
import {
  acknowledgeLocalFileChange,
  createWaitingCopyChecker,
  findIdenticalWaitingCopiesForFile,
  noteLocalFileMove,
} from '../sync/identical-hold.mjs';
import { fieldsIn } from './fields.mjs';
import { getMachineHistoryTag, hadName } from '../history/engine.mjs';
import { wasRenamed } from '../history/renamed.mjs';
import { followAtlasFolderRename } from '../graph-places.mjs';
import { beginMove, endMove, finishMove, namesChanged } from './half-moved.mjs';
import { comesBack, movedInApp, rememberNoteAliases, wroteHere } from './moved-outside.mjs';
import { cannotBeHere, notForWindows } from './same-name.mjs';
import { originalsOfNote, versionsGoAlong } from '../sync/pages.mjs';
import { withRules } from '../sync/rules.mjs';
import { openingOf } from './opening.mjs';

// Characters that break wiki-link syntax (refused on newly created / rename-target paths)
const LINK_META_SEGMENT_RE = /[#^\[\]]/;
/** With these a wiki-link would lead somewhere else: `|` begins the words it is shown with. */
const LINK_BREAKING_RE = /[#[\]|]/;
const MARKDOWN_EXT_RE = /\.(?:md|markdown)$/i;
// ignoreBOM: true preserves any leading UTF-8 BOM (\uFEFF) verbatim on read/rewrite
const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function enqueueWrite(archiveDir, fn) {
  return enqueueArchiveOp(archiveDir, async () => {
    bumpArchiveWriteGen(archiveDir);
    return fn();
  });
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
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.aac': 'audio/aac',
  '.3gp': 'audio/3gpp',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.ogv': 'video/ogg',
  '.mkv': 'video/x-matroska',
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
 * `forWriteTarget`: when true (creating or renaming/moving TO a path), also refuses
 * `#`, `^`, `[`, `]` in segments because they break wiki-link syntax. Existing files
 * with those characters can still be read, moved away from, or trashed.
 */
export function validateRelPath(rawPath, { allowEmpty = false, forWriteTarget = false } = {}) {
  if (typeof rawPath !== 'string') {
    throw httpError(400, 'Path must be a string.');
  }
  const cleaned = rawPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!cleaned.trim()) {
    if (allowEmpty) return '';
    throw httpError(400, 'Path is required.');
  }
  if ((process.platform === 'win32' ? /^\s*[A-Za-z]:/ : /^\s*[A-Za-z]:(?:\/|$)/).test(cleaned)) {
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
    if (cannotBeHere(seg)) {
      throw httpError(400, `Invalid file or folder name "${seg}".`);
    }
    if (forWriteTarget && LINK_META_SEGMENT_RE.test(seg)) {
      throw httpError(400, `Name "${seg}" cannot contain #, ^, [, or ].`);
    }
  }
  const normalizedSegments = forWriteTarget ? segments.map((s) => s.normalize('NFC')) : segments;
  return normalizedSegments.join('/');
}

/**
 * Refuse what a link or Windows cannot have in a name (`#`, `^`, `[`, `]`, `?`, `:` …) only on path segments that do NOT
 * already exist on disk, so a person can still create notes, save attachments, or move files inside an
 * existing folder whose name has them (such as `Papers [2024]` or `What? #1`). `own`: what is moved is called this already.
 */
async function assertGoodNewSegments(rootDir, relPath, own = null) {
  const segments = relPath.split('/');
  let cur = path.resolve(rootDir);
  let existsPrefix = true;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    cur = path.join(cur, seg);
    const isLast = i === segments.length - 1;
    if (existsPrefix && !isLast) {
      const st = await pathStat(cur);
      if (st && st.isDirectory()) {
        continue;
      }
      existsPrefix = false;
    }
    if (isLast && seg === own) continue;
    if (!hasRoom(seg)) throw httpError(400, 'That name is too long.');
    if (notForWindows(seg)) throw httpError(400, `Invalid file or folder name "${seg}".`);
    if (LINK_META_SEGMENT_RE.test(seg)) {
      throw httpError(400, `Name "${seg}" cannot contain #, ^, [, or ].`);
    }
  }
}

/** A path that something new is asked for at, without spaces around it, unless a folder there begins with one. */
async function newRelPath(rootDir, relPath) {
  const end = relPath.trimEnd(), top = end.split('/')[0];
  return top === top.trimStart() || (end.includes('/') && (await pathStat(path.join(rootDir, top)))) ? end : end.trimStart();
}

/**
 * Resolve the exact on-disk casing of an existing relative path under `rootDir`.
 * Returns the canonical POSIX relative path, or null if not found.
 */
async function resolveCanonicalRelPath(rootDir, relPath) {
  const segments = relPath.split('/');
  let curAbs = path.resolve(rootDir);
  const resolvedSegs = [];

  for (const seg of segments) {
    let entries;
    try {
      entries = await fsp.readdir(curAbs);
    } catch {
      return null;
    }
    let match = entries.find((e) => e === seg);
    if (!match) {
      const segNfc = seg.normalize('NFC');
      match = entries.find((e) => e.normalize('NFC') === segNfc);
    }
    if (!match) {
      const lower = seg.normalize('NFC').toLowerCase();
      match = entries.find((e) => e.normalize('NFC').toLowerCase() === lower);
    }
    if (!match) return null;
    resolvedSegs.push(match);
    curAbs = path.join(curAbs, match);
  }
  return resolvedSegs.join('/');
}

/**
 * Canonicalize any existing leading directory segments of `relPath` to their exact
 * on-disk casing (so on case-insensitive disks, writing `F/H/x.md` when `f/H` already
 * exists indexes and returns `f/H/x.md`, matching a full rebuild).
 *
 * Uses `pathStat` on each candidate segment first so case-sensitive filesystems (Linux)
 * keep distinct-case folder names verbatim.
 *
 * When `includeFinal` is true (e.g. `createFolder`), the final segment is also
 * canonicalized if it already exists as a directory. When false (files or move targets),
 * only existing parent directory segments are canonicalized so case-only renames work.
 */
async function canonicalizeExistingSegments(rootDir, relPath, { includeFinal = false } = {}) {
  if (!relPath) return '';
  const segments = relPath.split('/');
  const limit = includeFinal ? segments.length : segments.length - 1;
  let curAbs = path.resolve(rootDir);
  const out = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (i < limit) {
      const segSt = await pathStat(path.join(curAbs, seg));
      if (segSt && segSt.isDirectory()) {
        let match = seg;
        try {
          const entries = await fsp.readdir(curAbs);
          if (!entries.includes(seg)) {
            const segNfc = seg.normalize('NFC');
            const nfcMatch = entries.find((e) => e.normalize('NFC') === segNfc);
            if (nfcMatch) {
              match = nfcMatch;
            } else {
              const lower = segNfc.toLowerCase();
              const ci = entries.find((e) => e.normalize('NFC').toLowerCase() === lower);
              if (ci) match = ci;
            }
          }
        } catch {}
        out.push(match);
        curAbs = path.join(curAbs, match);
        continue;
      }
      for (let j = i; j < segments.length; j++) out.push(segments[j]);
      return out.join('/');
    }
    out.push(seg);
  }
  return out.join('/');
}

/** Changes in a text, as changes in the JSON string that says it: what stays keeps its signs, also one written as \u00f8. */
function editsInLiteral(rawText, span, edits) {
  const at = [];
  for (let i = span.start + 1; i < span.end - 1; i += rawText[i] !== '\\' ? 1 : rawText[i + 1] === 'u' ? 6 : 2) at.push(i);
  at.push(span.end - 1);
  return edits.map((e) => ({ start: at[e.start], end: at[e.end], replacement: JSON.stringify(e.replacement).slice(1, -1) }));
}

/**
 * Surgically rewrite `"file"` string values inside `"type": "file"` nodes of an
 * Obsidian `.canvas` JSON document, and the links in its text cards (`inCard`: the
 * changes in a card's text, as rewriteLinksInMarkdown gives them), without reformatting, losing BOM, or altering
 * whitespace, key order, trailing newlines, or large integer precision.
 */
function rewriteCanvasFileRefs(rawText, movedMap, inCard) {
  // Confirm valid JSON canvas structure before scanning tokens
  let parsed;
  try {
    const cleanForParse = rawText.startsWith('\uFEFF') ? rawText.slice(1) : rawText;
    parsed = JSON.parse(cleanForParse);
  } catch {
    return { content: rawText, changes: 0 };
  }
  if (!parsed || !Array.isArray(parsed.nodes)) {
    return { content: rawText, changes: 0 };
  }

  // Tokenize JSON strictly enough to track object scopes and string key/value spans
  const edits = [];
  const stack = []; // frames: { kind: 'obj'|'arr', expectingKey, lastKey, isFileNode, fileSpan, fileNorm, isCard, words }
  let i = rawText.startsWith('\uFEFF') ? 1 : 0;
  const n = rawText.length;

  const readJsonString = () => {
    const start = i;
    i++; // skip opening "
    while (i < n) {
      const ch = rawText[i];
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '"') {
        i++;
        const rawLit = rawText.slice(start, i);
        let value = null;
        try { value = JSON.parse(rawLit); } catch {}
        return { start, end: i, value };
      }
      i++;
    }
    return null;
  };

  while (i < n) {
    const ch = rawText[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++;
      continue;
    }
    const top = stack.length ? stack[stack.length - 1] : null;

    if (ch === '{') {
      if (top && top.kind === 'obj') top.lastKey = null;
      stack.push({ kind: 'obj', expectingKey: true, lastKey: null, isFileNode: false, fileSpan: null, fileNorm: null, isCard: false, words: null });
      i++;
      continue;
    }
    if (ch === '}') {
      const frame = stack.pop();
      if (frame && frame.kind === 'obj' && frame.isFileNode && frame.fileSpan && frame.fileNorm && movedMap.has(frame.fileNorm)) {
        const nextVal = movedMap.get(frame.fileNorm);
        edits.push({
          start: frame.fileSpan.start,
          end: frame.fileSpan.end,
          replacement: JSON.stringify(nextVal),
        });
      }
      if (frame?.isCard && frame.words?.value?.includes('[')) edits.push(...editsInLiteral(rawText, frame.words, inCard(frame.words.value)));
      i++;
      continue;
    }
    if (ch === '[') {
      if (top && top.kind === 'obj') top.lastKey = null;
      stack.push({ kind: 'arr' });
      i++;
      continue;
    }
    if (ch === ']') {
      stack.pop();
      i++;
      continue;
    }
    if (ch === ':') {
      if (top && top.kind === 'obj') top.expectingKey = false;
      i++;
      continue;
    }
    if (ch === ',') {
      if (top && top.kind === 'obj') {
        top.expectingKey = true;
        top.lastKey = null;
      }
      i++;
      continue;
    }
    if (ch === '"') {
      const str = readJsonString();
      if (!str) break;
      if (top && top.kind === 'obj') {
        if (top.expectingKey) {
          top.lastKey = str.value;
        } else {
          if (top.lastKey === 'type' && str.value === 'file') {
            top.isFileNode = true;
          } else if (top.lastKey === 'file' && typeof str.value === 'string') {
            const norm = str.value.replace(/\\/g, '/').replace(/^\/+/, '');
            top.fileSpan = { start: str.start, end: str.end };
            top.fileNorm = norm;
          } else if (top.lastKey === 'type' && str.value === 'text') {
            top.isCard = true;
          } else if (top.lastKey === 'text' && typeof str.value === 'string') {
            top.words = str;
          }
          top.lastKey = null;
        }
      }
      continue;
    }
    // Primitive token (number, true, false, null)
    while (i < n && !/[\s,}\]:]/.test(rawText[i])) i++;
    if (top && top.kind === 'obj') top.lastKey = null;
  }

  if (edits.length === 0) {
    return { content: rawText, changes: 0 };
  }
  edits.sort((a, b) => a.start - b.start);
  const parts = [];
  let from = 0;
  for (const e of edits) {
    parts.push(rawText.slice(from, e.start), e.replacement);
    from = e.end;
  }
  return { content: parts.join('') + rawText.slice(from), changes: edits.length };
}

async function pathStat(absPath) {
  try {
    return await fsp.lstat(absPath);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENAMETOOLONG')) return null; // nothing can have a name that long
    throw err;
  }
}

/**
 * Walk every path segment from `rootDir` down to `relPath` with `lstat`,
 * rejecting any symlink or Windows NTFS junction so nothing can escape `rootDir`.
 * Also verifies `realpath` containment for the deepest existing directory/file.
 */
export async function assertNoSymlinkEscape(rootDir, relPath) {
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

/** Whether a file can have this name: 255 letters, or bytes where a name is counted in them. */
const hasRoom = (name) => (process.platform === 'win32' || process.platform === 'darwin' ? name.length : Buffer.byteLength(name)) <= 255;

/**
 * The other versions of a note that wait beside it, as `[from, to]`: they go where it goes, or nobody would find that they
 * are of it. One whose new name is taken stays where it is.
 */
async function versionsBeside(root, fromPath, toPath) {
  const [was, is] = [fromPath, toPath].map((p) => path.posix.dirname(p)), base = path.posix.basename(fromPath), out = [], taken = new Set();
  const names = (await fsp.readdir(safeResolve(root, was), { withFileTypes: true }).catch(() => [])).filter((e) => e.isFile()).map((e) => e.name);
  for (const [name, now] of versionsGoAlong(base, path.posix.basename(toPath), [...names.filter((n) => n !== path.posix.basename(toPath) || was !== is), base])) {
    if (!hasRoom(now)) throw httpError(400, 'That name is too long.');
    const from = path.posix.join(was, name), to = path.posix.join(is, now);
    if (from === to || taken.has(now.toLowerCase()) || otherAt(safeResolve(root, from), safeResolve(root, to))) continue;
    taken.add(now.toLowerCase());
    out.push([from, to]);
  }
  return out;
}

/** `free` is asked right before the file goes there, and throws when another program has put something in its place meanwhile. */
async function moveFileOrDirAtomic(srcAbs, destAbs, free = () => {}) {
  await ensureDir(path.dirname(destAbs));
  let lastErr = null;
  const startedAt = Date.now();
  const delays = [25, 50, 75, 100, 150, 200, 250];
  for (let attempt = 0; ; attempt++) {
    try {
      free();
      wrote(srcAbs, destAbs);
      fs.renameSync(srcAbs, destAbs); // at once: nobody can put anything there between the look and this
      return;
    } catch (err) {
      lastErr = err;
      if (err && (err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY' || err.code === 'UNKNOWN')) {
        if (Date.now() - startedAt < DEFAULT_LOCK_WAIT_MS) {
          await new Promise((r) => setTimeout(r, delays[Math.min(attempt, delays.length - 1)]));
          continue;
        }
      }
      if (err && err.code === 'ENOENT') throw httpError(404, 'It is not here any more.'); // another program took it away a moment ago
      if (err && err.code === 'EXDEV') {
        await fsp.cp(srcAbs, destAbs, { recursive: true, errorOnExist: true });
        await fsp.rm(srcAbs, { recursive: true, force: true });
        return;
      }
      throw translateWriteError(err, destAbs || srcAbs);
    }
  }
}

function safeNotifyDataIndex(archiveDir, relNotePaths = null) {
  try {
    const dirty = Array.isArray(relNotePaths)
      ? relNotePaths.map((p) => `memory/notes/${String(p).replace(/^\/+/, '')}`)
      : null;
    Promise.resolve(notifyArchiveChanged(archiveDir, dirty)).catch(() => {});
  } catch {
    // Non-fatal if unified archive index is not active
  }
}

function buildTrail(folderNorm) {
  if (!folderNorm) return [];
  const parts = folderNorm.split('/');
  const trail = [];
  for (let i = 0; i < parts.length; i++) {
    trail.push({
      path: parts.slice(0, i + 1).join('/'),
      name: parts[i],
    });
  }
  return trail;
}

// Only a view which follows the reading count can use an unfinished list.
// An explicit sync and callers outside those three views still wait.
async function forDisplay(archiveDir, sync, partial) {
  if (!sync && partial && getActiveArchiveIndex(archiveDir)?.readingFolder()) {
    const db = await openNoteIndex(archiveDir);
    return { db, folders: db.prepare('SELECT path FROM folders ORDER BY path').all().map(row => row.path), partial: true };
  }
  const ready = await ensureNoteIndexReady(archiveDir, { force: Boolean(sync) });
  return { ...ready, partial: false };
}

/**
 * List one level of folders and direct files inside `folder` (fast warm SQLite query).
 * Each returned child folder includes recursive `notes` count, direct subfolder count,
 * latest `updated` ISO timestamp across its subtree, and `allowAgents`. With `forAgents` each also
 * says how many of its notes an agent may read (`open`): a note or a folder in it can be private by itself.
 */
// Recent folder moves/renames per archive so another window whose side list is still open
// in the old folder path can follow the folder to its new path cleanly.
const recentFolderMoves = new Map(); // archiveKey -> Array<{ from, to, at }>
const MAX_RECENT_FOLDER_MOVES = 64;

function recordFolderMove(archiveDir, fromRel, toRel) {
  const from = String(fromRel || '').normalize('NFC');
  const to = String(toRel || '').normalize('NFC');
  if (!from || !to || from === to) return;
  const key = path.resolve(archiveDir);
  const list = recentFolderMoves.get(key) || [];
  list.push({ from, to, at: Date.now() });
  if (list.length > MAX_RECENT_FOLDER_MOVES) list.splice(0, list.length - MAX_RECENT_FOLDER_MOVES);
  recentFolderMoves.set(key, list);
}

async function resolveMovedFolder(archiveDir, folderNorm) {
  const key = path.resolve(archiveDir);
  const list = recentFolderMoves.get(key);
  if (!list || !list.length) return null;
  let cur = String(folderNorm || '').normalize('NFC');
  let afterIdx = -1;
  let changed = false;
  for (let steps = 0; steps < list.length; steps++) {
    let matchIdx = -1;
    for (let i = list.length - 1; i > afterIdx; i--) {
      const m = list[i];
      if (cur === m.from || cur.startsWith(`${m.from}/`)) {
        matchIdx = i;
        break;
      }
    }
    if (matchIdx === -1) break;
    const m = list[matchIdx];
    cur = cur === m.from ? m.to : m.to + cur.slice(m.from.length);
    afterIdx = matchIdx;
    changed = true;
  }
  if (!changed || cur === folderNorm) return null;
  const st = await pathStat(safeResolve(notesRootDir(archiveDir), cur));
  return st && st.isDirectory() ? cur : null;
}

async function dirFsId(absPath) {
  try {
    const st = await fsp.stat(absPath, { bigint: true });
    return st.isDirectory() ? `${st.dev}:${st.ino}` : null;
  } catch {
    return null;
  }
}

async function findFolderByFsId(root, fsId) {
  if (!fsId || typeof fsId !== 'string' || !/^\d+:\d+$/.test(fsId)) return null;
  const queue = [''];
  while (queue.length) {
    const cur = queue.shift();
    const dirAbs = cur ? path.join(root, ...cur.split('/')) : root;
    const ents = await fsp.readdir(dirAbs, { withFileTypes: true }).catch(() => []);
    for (const ent of ents) {
      if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
      const rel = cur ? `${cur}/${ent.name}` : ent.name;
      const abs = path.join(dirAbs, ent.name);
      if ((await dirFsId(abs)) === fsId) return rel;
      queue.push(rel);
    }
  }
  return null;
}

export async function getNotesTree(
  archiveDir,
  { folder = '', includeAttachments = true, sync = false, forAgents = false, partial = false, allFolders: wantAllFolders = false } = {}
) {
  const folderNorm = validateRelPath(folder, { allowEmpty: true });
  const { db, folders: allFolders, partial: isPartial } = await forDisplay(archiveDir, sync, partial && !forAgents);
  const privacyDoc = await readPrivacyDoc(archiveDir);

  const prefix = folderNorm ? `${folderNorm}/` : '';

  // Aggregate counts per folder in a single SQLite GROUP BY query (~30 rows even at 1,750+ notes)
  const aggRows = folderNorm
    ? db.prepare(`
        SELECT
          folder,
          SUM(CASE WHEN kind IN ('markdown', 'text') THEN 1 ELSE 0 END) AS notes,
          SUM(CASE WHEN kind NOT IN ('markdown', 'text') THEN 1 ELSE 0 END) AS attachments,
          SUM(CASE WHEN kind = 'image' THEN 1 ELSE 0 END) AS pictures,
          SUM(words) AS words,
          MAX(mtime_ms) AS max_mtime
        FROM files
        WHERE folder = ? OR folder LIKE ? ESCAPE '\\'
        GROUP BY folder
      `).all(folderNorm, `${escapeSqlLike(folderNorm)}/%`)
    : db.prepare(`
        SELECT
          folder,
          SUM(CASE WHEN kind IN ('markdown', 'text') THEN 1 ELSE 0 END) AS notes,
          SUM(CASE WHEN kind NOT IN ('markdown', 'text') THEN 1 ELSE 0 END) AS attachments,
          SUM(CASE WHEN kind = 'image' THEN 1 ELSE 0 END) AS pictures,
          SUM(words) AS words,
          MAX(mtime_ms) AS max_mtime
        FROM files
        GROUP BY folder
      `).all();

  const knownFolders = new Set();
  for (const f of allFolders) {
    if (!folderNorm || f === folderNorm || f.startsWith(prefix)) {
      knownFolders.add(f);
    }
  }
  for (const r of aggRows) {
    if (r.folder) {
      const parts = r.folder.split('/');
      for (let i = 1; i <= parts.length; i++) {
        const anc = parts.slice(0, i).join('/');
        if (!folderNorm || anc === folderNorm || anc.startsWith(prefix)) {
          knownFolders.add(anc);
        }
      }
    }
  }

  // Direct child folders of folderNorm
  const directChildren = new Map(); // childPath -> { path, name, notes, attachments, words, maxMtime, subFolders: Set }
  for (const f of knownFolders) {
    if (!f || f === folderNorm) continue;
    const rest = folderNorm ? f.slice(prefix.length) : f;
    const slashIdx = rest.indexOf('/');
    const childName = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
    const childPath = folderNorm ? `${folderNorm}/${childName}` : childName;
    if (!directChildren.has(childPath)) {
      directChildren.set(childPath, {
        path: childPath,
        name: childName,
        notes: 0,
        attachments: 0,
        pictures: 0,
        words: 0,
        maxMtime: 0,
        subFolders: new Set(),
        ...(forAgents ? { open: 0 } : {}),
      });
    }
    if (slashIdx !== -1) {
      const deeper = rest.slice(slashIdx + 1);
      const nextSlash = deeper.indexOf('/');
      const directSub = nextSlash === -1 ? deeper : deeper.slice(0, nextSlash);
      directChildren.get(childPath).subFolders.add(directSub);
    }
  }

  let totalNotes = 0;
  let totalAttachments = 0;
  let totalFiles = 0;
  for (const r of aggRows) {
    const n = Number(r.notes) || 0;
    const a = Number(r.attachments) || 0;
    const w = Number(r.words) || 0;
    const m = Number(r.max_mtime) || 0;
    totalNotes += n;
    totalAttachments += a;
    totalFiles += n + a;

    if (r.folder && r.folder !== folderNorm) {
      const rest = folderNorm ? r.folder.slice(prefix.length) : r.folder;
      const slashIdx = rest.indexOf('/');
      const childName = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
      const childPath = folderNorm ? `${folderNorm}/${childName}` : childName;
      const entry = directChildren.get(childPath);
      if (entry) {
        entry.notes += n;
        entry.attachments += a;
        entry.pictures += Number(r.pictures) || 0;
        entry.words += w;
        if (m > entry.maxMtime) entry.maxMtime = m;
      }
    }
  }

  if (forAgents) {
    const access = agentAccess(privacyDoc);
    for (const r of db.prepare("SELECT path FROM files WHERE kind IN ('markdown', 'text')").all()) {
      if (!r.path.startsWith(prefix)) continue;
      const slash = r.path.indexOf('/', prefix.length), child = slash > 0 && directChildren.get(r.path.slice(0, slash));
      if (child && access(r.path, { isFolder: false }).allowed) child.open++;
    }
  }

  const notesRoot = notesRootDir(archiveDir);
  const foldersOut = await Promise.all(
    [...directChildren.values()]
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
      .map(async (c) => {
        const fsId = await dirFsId(path.join(notesRoot, ...c.path.split('/')));
        return {
          path: c.path,
          name: c.name,
          ...(fsId ? { fsId } : {}),
          notes: c.notes,
          ...(forAgents ? { open: c.open } : {}),
          folders: c.subFolders.size,
          attachments: c.attachments,
          pictures: c.pictures,
          words: c.words,
          updated: c.maxMtime > 0 ? new Date(c.maxMtime).toISOString() : null,
          mtimeMs: c.maxMtime || null,
          allowAgents: evaluateAgentAccess(privacyDoc, c.path, { isFolder: true }).allowed,
        };
      })
  );

  // Direct files inside folderNorm only
  const directFileRows = includeAttachments
    ? db.prepare(`
        SELECT path, folder, name, ext, kind, title, opening, words, mtime_ms, size, tags_json
        FROM files
        WHERE folder = ?
        ORDER BY name ASC
      `).all(folderNorm)
    : db.prepare(`
        SELECT path, folder, name, ext, kind, title, opening, words, mtime_ms, size, tags_json
        FROM files
        WHERE folder = ? AND kind IN ('markdown', 'text')
        ORDER BY name ASC
      `).all(folderNorm);

  const filesOut = directFileRows.map((r) => ({
    id: `note:${r.path}`,
    path: r.path,
    folder: r.folder,
    name: r.name,
    ext: r.ext,
    kind: r.kind,
    title: r.title,
    opening: r.opening || '',
    words: r.words,
    updated: r.mtime_ms ? new Date(r.mtime_ms).toISOString() : null,
    mtimeMs: r.mtime_ms,
    size: r.size,
    tags: JSON.parse(r.tags_json || '[]'),
    allowAgents: evaluateAgentAccess(privacyDoc, r.path, { isFolder: false }).allowed,
  }));

  const trail = buildTrail(folderNorm);
  const currentAllowAgents = evaluateAgentAccess(privacyDoc, folderNorm, { isFolder: true }).allowed;
  let folderExists = !folderNorm || knownFolders.has(folderNorm);
  if (!folderExists) {
    const st = await pathStat(safeResolve(notesRootDir(archiveDir), folderNorm));
    folderExists = Boolean(st && st.isDirectory());
  }
  const movedTo = !folderExists ? await resolveMovedFolder(archiveDir, folderNorm) : null;
  const folderFsId = folderNorm ? await dirFsId(path.join(notesRoot, ...folderNorm.split('/'))) : null;

  return {
    root: folderNorm,
    folder: folderNorm,
    exists: folderExists,
    ...(isPartial ? { reading: true } : {}),
    ...(movedTo ? { movedTo } : {}),
    ...(folderFsId ? { folderFsId } : {}),
    allowAgents: currentAllowAgents,
    trail,
    folders: foldersOut,
    ...(wantAllFolders
      ? { allFolders: [...knownFolders].filter(Boolean).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })) }
      : {}),
    files: filesOut,
    tree: {
      path: folderNorm,
      name: folderNorm ? path.posix.basename(folderNorm) : '',
      allowAgents: currentAllowAgents,
      folders: foldersOut,
      files: filesOut,
    },
    counts: {
      files: totalFiles,
      notes: totalNotes,
      attachments: totalAttachments,
      folders: knownFolders.size,
    },
  };
}

/**
 * Fast all-notes catalogue snapshot from the SQLite index (reads no note files from disk and fetches
 * opening text only for the top `recent` notes): returns recent notes with openings, each top-level
 * folder's count, direct subfolders, and top `perFolder` notes (without openings), plus loose root notes.
 */
export async function getNotesCatalogue(
  archiveDir,
  { recent = 4, perFolder = 7, looseLimit = 21, sort = 'name', sync = false } = {}
) {
  const { db, folders: allFolders, partial: isPartial } = await forDisplay(archiveDir, Boolean(sync), true);
  const recentLimit = Math.max(0, Math.min(12, Number(recent) || 4));
  const folderLimit = Math.max(1, Math.min(24, Number(perFolder) || 7));
  const looseCap = Math.max(folderLimit, Math.min(5000, Number(looseLimit) || 21));

  const recentRows = recentLimit
    ? db.prepare(`
        SELECT path, folder, name, title, opening, mtime_ms
        FROM files
        WHERE kind IN ('markdown', 'text')
        ORDER BY mtime_ms DESC, path ASC
        LIMIT ?
      `).all(recentLimit)
    : [];

  const totalRow = db.prepare(`
    SELECT COUNT(*) AS total
    FROM files
    WHERE kind IN ('markdown', 'text')
  `).get();
  const total = Number(totalRow?.total || 0);

  const aggRows = db.prepare(`
    SELECT folder, COUNT(*) AS notes, MAX(mtime_ms) AS max_mtime
    FROM files
    WHERE kind IN ('markdown', 'text')
    GROUP BY folder
  `).all();

  const byTop = new Map();
  const subsByTop = new Map();
  let looseTotal = 0;

  const ensureTop = (top) => {
    let rec = byTop.get(top);
    if (!rec) {
      rec = { path: top, name: top, count: 0, maxMtime: 0, subs: [], notes: [] };
      byTop.set(top, rec);
    }
    return rec;
  };
  const noteSub = (folderPath) => {
    const slash = folderPath.indexOf('/');
    if (slash < 0) return;
    const top = folderPath.slice(0, slash);
    const rest = folderPath.slice(slash + 1);
    const child = rest.includes('/') ? rest.slice(0, rest.indexOf('/')) : rest;
    if (!child) return;
    let set = subsByTop.get(top);
    if (!set) subsByTop.set(top, (set = new Set()));
    set.add(child);
  };

  for (const f of allFolders || []) {
    if (typeof f !== 'string' || !f) continue;
    const slash = f.indexOf('/');
    const top = slash < 0 ? f : f.slice(0, slash);
    ensureTop(top);
    if (slash >= 0) noteSub(f);
  }
  for (const r of aggRows) {
    const f = r.folder || '';
    const count = Number(r.notes || 0);
    const maxM = Number(r.max_mtime || 0);
    if (!f) {
      looseTotal += count;
      continue;
    }
    const slash = f.indexOf('/');
    const top = slash < 0 ? f : f.slice(0, slash);
    const rec = ensureTop(top);
    rec.count += count;
    if (maxM > rec.maxMtime) rec.maxMtime = maxM;
    if (slash >= 0) noteSub(f);
  }

  const recentPaths = recentRows.map((r) => r.path);
  const notIn = recentPaths.length ? `AND path NOT IN (${recentPaths.map(() => '?').join(',')})` : '';
  const rankedRows = total > recentRows.length
    ? db.prepare(`
        WITH ranked AS (
          SELECT
            path, folder, name, title, mtime_ms,
            CASE WHEN instr(folder, '/') > 0 THEN substr(folder, 1, instr(folder, '/') - 1) ELSE folder END AS top_folder,
            ROW_NUMBER() OVER (
              PARTITION BY CASE WHEN instr(folder, '/') > 0 THEN substr(folder, 1, instr(folder, '/') - 1) ELSE folder END
              ORDER BY mtime_ms DESC, path ASC
            ) AS rn
          FROM files
          WHERE kind IN ('markdown', 'text') ${notIn}
        )
        SELECT path, folder, name, title, mtime_ms, top_folder
        FROM ranked
        WHERE rn <= CASE WHEN top_folder = '' THEN ? ELSE ? END
        ORDER BY top_folder ASC, rn ASC
      `).all(...recentPaths, looseCap, folderLimit)
    : [];

  const looseNotes = [];
  for (const r of rankedRows) {
    const item = { path: r.path, folder: r.folder, name: r.name, title: r.title, mtimeMs: r.mtime_ms };
    if (!r.top_folder) looseNotes.push(item);
    else ensureTop(r.top_folder).notes.push(item);
  }

  const cmpName = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  for (const [top, rec] of byTop.entries()) {
    const subs = subsByTop.get(top);
    rec.subs = subs ? [...subs].sort(cmpName).map((name) => ({ path: `${top}/${name}`, name })) : [];
  }

  const folders = [...byTop.values()];
  if (sort === 'updated') {
    const root = notesRootDir(archiveDir);
    await Promise.all(
      folders
        .filter((f) => f.count === 0 && f.maxMtime === 0)
        .map(async (f) => {
          const st = await pathStat(path.join(root, f.path)).catch(() => null);
          if (st?.mtimeMs) f.maxMtime = st.mtimeMs;
        })
    );
    folders.sort((a, b) => (b.maxMtime - a.maxMtime) || cmpName(a.name, b.name));
  } else {
    folders.sort((a, b) => cmpName(a.name, b.name));
  }

  const recentLoose = recentRows.filter((r) => !r.folder).length;
  return {
    total,
    ...(isPartial ? { reading: true } : {}),
    recent: recentRows.map((r) => ({
      path: r.path,
      folder: r.folder,
      name: r.name,
      title: r.title,
      opening: r.opening || '',
      mtimeMs: r.mtime_ms,
    })),
    folders,
    loose: {
      count: looseTotal,
      remaining: Math.max(0, looseTotal - recentLoose),
      notes: looseNotes,
    },
  };
}

// Projects use the same first 5,000 files as listNotes, filtering by kind
// after the limit. Unlike the live chapter view, they need a complete list.
// These rows are for the person's window only. They carry no permissions.
export async function projectNotes(archiveDir, { foldersOnly = false } = {}) {
  const { db } = await ensureNoteIndexReady(archiveDir);
  if (foldersOnly) {
    return db.prepare(`
      SELECT DISTINCT folder FROM
        (SELECT folder, kind FROM files ORDER BY path LIMIT 5000)
      WHERE kind = 'markdown'
    `).all();
  }
  return db.prepare(`
    SELECT path, folder, title, opening, mtime_ms FROM
      (SELECT path, folder, title, opening, mtime_ms, kind FROM files ORDER BY path LIMIT 5000)
    WHERE kind = 'markdown' ORDER BY path
  `).all();
}

// The first letter in Search should not have to wait for a body search.
export async function listNoteNames(archiveDir) {
  const { db, folders } = await forDisplay(archiveDir, false, true);
  const notes = db.prepare(`
    SELECT path, title FROM files
    WHERE kind IN ('markdown','text','canvas') OR ext = '.base'
    ORDER BY mtime_ms DESC, path LIMIT 25000
  `).all();
  return { notes, folders: folders.slice(0, 25000) };
}

// Keep the same page and order as the former Studio request, without
// serialising every field for notes outside the selected chapter.
export async function studioNotes(archiveDir) {
  const { db } = await forDisplay(archiveDir, false, true);
  return db.prepare(`
    SELECT path, folder, title, opening, words, aliases_json, tags_json, headings_json, frontmatter_json, mtime_ms FROM
      (SELECT path, folder, title, opening, words, aliases_json, tags_json, headings_json, frontmatter_json, mtime_ms, kind FROM files ORDER BY path LIMIT 5000)
    WHERE kind = 'markdown' ORDER BY path
  `).all();
}

/**
 * List notes with optional filtering by folder, tag, kind, live query `q` (titles first,
 * then body words with `{ text, start, end }` match), sort, and pagination.
 */
export async function listNotes(
  archiveDir,
  {
    folder = '',
    recursive = true,
    tag = null,
    kind = null,
    q = null,
    sort = 'name',
    limit = 500,
    offset = 0,
    sync = false,
    among = [],
    near = false,
    finder = null,
    namesOnly = false,
    partial = false,
  } = {}
) {
  const folderNorm = validateRelPath(folder, { allowEmpty: true });
  const { db, folders, partial: isPartial } = await forDisplay(archiveDir, sync, partial);
  const access = agentAccess(await readPrivacyDoc(archiveDir).catch(() => ({
    version: 1,
    updated: null,
    items: [
      { ref: 'all:notes', kind: 'scope', label: '', added: '' },
      { ref: 'all:linked-notes', kind: 'scope', label: '', added: '' },
    ],
    allow: [],
  })));

  const cap = Math.max(1, Math.min(5000, Number(limit) || 500));
  const off = Math.max(0, Number(offset) || 0);
  if (namesOnly && typeof q === 'string' && q.trim()) {
    const { total, rows } = queryNameMatches(db, q, { limit: cap });
    return {
      total,
      limit: cap,
      offset: 0,
      q: q.trim(),
      notes: rows.map((r) => ({
        id: `note:${r.path}`,
        path: r.path,
        folder: r.folder,
        name: r.name,
        ext: r.ext,
        kind: r.kind,
        title: r.title,
        opening: r.opening || '',
        words: r.words,
        updated: r.mtime_ms ? new Date(r.mtime_ms).toISOString() : null,
        mtimeMs: r.mtime_ms,
        size: r.size,
        hasFrontMatter: Boolean(r.has_frontmatter),
        tags: JSON.parse(r.tags_json || '[]'),
        aliases: JSON.parse(r.aliases_json || '[]'),
        allowAgents: access(r.path).allowed,
        ...(r.shared ? { shared: true } : {}),
        ...(r.folderOnly ? { folderOnly: true } : {}),
      })),
    };
  }
  // #book is the tag, not the word: those that have it, and that say what else is typed.
  const asked = among.length ? { tags: [] } : tagsAsked(q), tagged = asked.tags.length ? filesTagged(db, asked.tags) : null;
  const openTask = among.length ? null : openTaskQuery(tagged ? asked.rest : q);
  if (tagged && !asked.rest) sort = 'updated';

  if (among.length || (typeof q === 'string' && q.trim() && (!tagged || asked.rest || openTask))) {
    const search = !among.length && !openTask && ['notes', 'files'].includes(finder);
    const { total, rows, fileCount } = among.length
      ? queryNamed(db, among)
      : openTask
        ? queryOpenTaskNotes(db, openTask.rest, {
            tagged,
            folder: folderNorm,
            recursive,
            tag,
            kind,
            limit: cap,
            offset: off,
          })
        : queryListSearch(db, tagged ? asked.rest : q, {
            tagged,
            folder: folderNorm,
            recursive,
            tag,
            kind,
            limit: cap,
            offset: off,
            nearlyToo: near,
            finder: search ? finder : null,
          });
    const named = [];
    if (search && finder === 'notes' && !off && !tagged) {
      const name = fold(q.trim().normalize('NFC'));
      for (const path of folders) if (path && fold(path.split('/').pop().normalize('NFC')) === name) named.push({ path, notes: 0 });
      if (named.length) {
        const counts = db.prepare("SELECT folder, count(*) AS n FROM files WHERE kind IN ('markdown','text') GROUP BY folder").all();
        for (const f of named) for (const r of counts) if (r.folder === f.path || r.folder.startsWith(f.path + '/')) f.notes += r.n;
      }
    }
    return {
      ...(search && finder === 'notes' && !off ? { fileCount, folders: named } : {}),
      ...(isPartial ? { reading: true } : {}),
      total,
      limit: cap,
      offset: off,
      q: (q || '').trim(),
      ...(tagged ? { tagged: true } : {}),
      ...(openTask ? { openTasks: true } : {}),
      notes: rows.map((r) => ({
        id: `note:${r.path}`,
        path: r.path,
        folder: r.folder,
        name: r.name,
        ext: r.ext,
        kind: r.kind,
        title: r.title,
        opening: r.opening || '',
        words: r.words,
        updated: r.mtime_ms ? new Date(r.mtime_ms).toISOString() : null,
        mtimeMs: r.mtime_ms,
        size: r.size,
        hasFrontMatter: Boolean(r.has_frontmatter),
        tags: JSON.parse(r.tags_json || '[]'),
        aliases: JSON.parse(r.aliases_json || '[]'),
        allowAgents: access(r.path).allowed,
        ...(r.match ? { match: r.match } : {}),
        ...(r.shared ? { shared: true } : {}),
        ...(r.near ? { near: true } : {}),
      })),
    };
  }

  const where = [];
  const params = [];

  if (folderNorm) {
    if (recursive) {
      where.push("(f.folder = ? OR f.folder LIKE ? ESCAPE '\\')");
      params.push(folderNorm, `${escapeSqlLike(folderNorm)}/%`);
    } else {
      where.push('f.folder = ?');
      params.push(folderNorm);
    }
  } else if (!recursive) {
    where.push("f.folder = ''");
  }

  if (kind === 'note') {
    where.push("f.kind IN ('markdown', 'text')");
  } else if (kind) {
    where.push('f.kind = ?');
    params.push(String(kind));
  }

  if (tag) {
    const tLower = String(tag).trim().replace(/^#/, '').toLowerCase();
    where.push('EXISTS (SELECT 1 FROM tags t WHERE t.source_path = f.path AND t.tag_lower = ?)');
    params.push(tLower);
  }

  if (tagged) {
    where.push(tagged.sql);
    params.push(...tagged.params);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const orderSql =
    sort === 'updated'
      ? 'ORDER BY f.mtime_ms DESC, f.path ASC'
      : sort === 'words'
        ? 'ORDER BY f.words DESC, f.path ASC'
        : 'ORDER BY f.path ASC';

  const totalRow = db.prepare(`SELECT COUNT(*) AS c FROM files f ${whereSql}`).get(...params);
  const rows = db.prepare(`
    SELECT path, folder, name, ext, kind, title, opening, words, mtime_ms, size, has_frontmatter, tags_json, aliases_json, headings_json, frontmatter_json
    FROM files f
    ${whereSql}
    ${orderSql}
    LIMIT ? OFFSET ?
  `).all(...params, cap, off);

  const visibleRows = [];
  let hiddenWaiting = 0;
  const isWaitingCopy = createWaitingCopyChecker(archiveDir);
  for (const r of rows) {
    if (await isWaitingCopy(`memory/notes/${r.path}`, { checkSiblings: originalsOfNote(r.path).length > 0 })) {
      hiddenWaiting += 1;
      continue;
    }
    visibleRows.push(r);
  }

  return {
    total: Math.max(0, (totalRow?.c || 0) - hiddenWaiting),
    limit: cap,
    offset: off,
    ...(isPartial ? { reading: true } : {}),
    ...(tagged ? { tagged: true } : {}),
    notes: visibleRows.map((r) => ({
      id: `note:${r.path}`,
      path: r.path,
      folder: r.folder,
      name: r.name,
      ext: r.ext,
      kind: r.kind,
      title: r.title,
      opening: r.opening || '',
      words: r.words,
      updated: r.mtime_ms ? new Date(r.mtime_ms).toISOString() : null,
      mtimeMs: r.mtime_ms,
      size: r.size,
      hasFrontMatter: Boolean(r.has_frontmatter),
      tags: JSON.parse(r.tags_json || '[]'),
      aliases: JSON.parse(r.aliases_json || '[]'),
      headings: JSON.parse(r.headings_json || '[]'),
      frontmatter: JSON.parse(r.frontmatter_json || '{}'),
      allowAgents: access(r.path).allowed,
    })),
  };
}

/**
 * Open any note instantly: reads the exact bytes directly from disk without
 * walking the full archive, parses Markdown metadata on demand, and attaches
 * cached backlinks + outgoing link resolutions + agent privacy state.
 *
 * written: { content, mtimeMs } answers a save. Another editor may have written just after it. The sender is told of
 * the version it wrote, never of theirs as its own, or its next save would take their words away without a conflict.
 */
export async function getNote(archiveDir, relPath, { alreadyQueued = false, written = null, partial = false } = {}) {
  const requestedPath = validateRelPath(relPath);
  const root = notesRootDir(archiveDir);
  await assertNoSymlinkEscape(root, requestedPath);
  const canonicalPath = await resolveCanonicalRelPath(root, requestedPath);
  if (!canonicalPath) {
    throw httpError(404, 'Note not found.');
  }
  const normPath = canonicalPath;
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
  let mtimeMs = Math.round(st.mtimeMs);
  let size = st.size;
  const readBytes = async () => {
    const there = await fsp.readFile(absPath);
    if (!written || contentRevision(there) === contentRevision(written.content)) return there;
    const mine = Buffer.from(written.content, 'utf8');
    mtimeMs = written.mtimeMs;
    size = mine.length;
    return mine;
  };

  const privacyDoc = await readPrivacyDoc(archiveDir);
  const allowAgents = evaluateAgentAccess(privacyDoc, normPath, { isFolder: false }).allowed;
  const agentHeld = allowAgents ? !(await isNoteAllowedForAgents(archiveDir, normPath).catch(() => true)) : false;

  // Query cached backlinks without forcing a full-tree walk on every open. The first time after a start this waits
  // for what changed meanwhile, or a note that has another name by now would still be said to lead here.
  let db;
  if (alreadyQueued) {
    db = await openNoteIndex(archiveDir);
    // A save has already indexed this file. During a large first reading let
    // the window ask for the full margin when the folder is ready. Holding
    // the write queue for every other note would hold up the next keystrokes.
    if (!isFullSyncDone(db) && !getActiveArchiveIndex(archiveDir)?.readingFolder()) {
      await syncNoteIndex(archiveDir, { alreadyQueued });
    }
  } else ({ db } = await forDisplay(archiveDir, false, partial));
  const backlinks = queryBacklinks(db, normPath);

  if (kind === 'markdown') {
    const rawBuf = await readBytes();
    const decoded = decodeStrictUtf8(rawBuf);
    if (!decoded.ok) {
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
        isBinary: false,
        encoding: 'non-utf8',
        readOnly: true,
        content: null,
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

    const content = decoded.text;
    const rev = contentRevision(rawBuf);
    const isUntitledEmpty = /^Untitled(?: \d+)?$/i.test(stem) && content.trim() === '';
    const parsed = parseMarkdown(content, { fallbackTitle: isUntitledEmpty ? '' : (stem || name), fileName: stem });
    const lookup = getCachedLookup(archiveDir, db);
    const aboutFile = db.prepare('SELECT title, opening FROM files WHERE path = ?');
    const unresolvedTargets = [];
    const outgoingLinks = parsed.links.map((link) => {
      const resolved = resolveLinkTarget(lookup, link, normPath);
      const targetInfo = resolved.resolvedPath ? lookup.byPath.get(resolved.resolvedPath) : null;
      const about = resolved.resolvedPath ? aboutFile.get(resolved.resolvedPath) : null;
      const bookQuery = !link.external && !resolved.resolvedPath && resolved.status === 'unresolved' && link.target
        ? (link.heading ? `${link.target}#${link.heading}` : link.target)
        : '';
      if (bookQuery) unresolvedTargets.push(bookQuery);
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
        title: about?.title || null,
        opening: about?.opening || '',
        ...(bookQuery ? { _bookQuery: bookQuery } : {}),
      };
    });
    if (unresolvedTargets.length) {
      const bookHits = await resolveBookLinks(archiveDir, unresolvedTargets).catch(() => new Map());
      for (const item of outgoingLinks) {
        if (!item._bookQuery) continue;
        const hit = bookHits.get(item._bookQuery);
        delete item._bookQuery;
        if (hit) {
          item.status = hit.status;
          if (hit.book) item.book = hit.book;
          if (hit.bookCandidates) item.bookCandidates = hit.bookCandidates;
        }
      }
    }

    return {
      id: `note:${normPath}`,
      path: normPath,
      folder,
      name,
      ext,
      kind,
      title: parsed.title,
      opening: parsed.opening || '',
      updated: new Date(mtimeMs).toISOString(),
      mtimeMs,
      birthtimeMs: st.birthtimeMs > 0 ? Math.round(st.birthtimeMs) : null,
      rev,
      size,
      words: parsed.words,
      isBinary: false,
      encoding: 'utf-8',
      readOnly: false,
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
      ...(agentHeld ? { agentHeld: true } : {}),
    };
  }

  if (kind === 'text' || kind === 'table' || kind === 'canvas') {
    const rawBuf = await readBytes();
    const decoded = decodeStrictUtf8(rawBuf);
    if (!decoded.ok) {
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
        isBinary: false,
        encoding: 'non-utf8',
        readOnly: true,
        content: null,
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

    const content = decoded.text;
    const rev = contentRevision(rawBuf);
    let canvas = null;
    if (kind === 'canvas') {
      try {
        canvas = JSON.parse(content.startsWith('\uFEFF') ? content.slice(1) : content);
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
      rev,
      size,
      words: wordCount(content),
      isBinary: false,
      encoding: 'utf-8',
      readOnly: false,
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
      ...(agentHeld ? { agentHeld: true } : {}),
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

/** Return relative folder paths along `relPath` that do not exist on disk yet. */
async function missingAncestorFolders(root, relPath, isFolder) {
  const folder = isFolder ? relPath : (relPath.includes('/') ? path.posix.dirname(relPath) : '');
  if (!folder || folder === '.') return [];
  const parts = folder.split('/').filter(Boolean);
  const missing = [];
  let cur = '';
  for (const seg of parts) {
    cur = cur ? `${cur}/${seg}` : seg;
    if (!(await pathStat(path.join(root, ...cur.split('/'))))) missing.push(cur);
  }
  return missing;
}

/**
 * Create a new plain Markdown (or text) note atomically without altering content.
 */
export async function createNote(
  archiveDir,
  { path: rawPath, folder = '', title = '', content = '', clientKey = null, expectedRev = null, unique = false, keepClosed = false, keepHeld = false, startClosed = false } = {}
) {
  if (rawPath !== undefined && rawPath !== null && typeof rawPath !== 'string') {
    throw httpError(400, 'Note path must be a string.');
  }
  if (title !== undefined && title !== null && typeof title !== 'string') {
    throw httpError(400, 'Note title must be a string.');
  }
  if (folder !== undefined && folder !== null && typeof folder !== 'string') {
    throw httpError(400, 'Folder path must be a string.');
  }
  if (typeof content !== 'string') {
    throw httpError(400, 'Note content must be a string.');
  }
  let checkRev = false;
  let wantedRev = null;
  if (expectedRev !== null && expectedRev !== undefined) {
    if (typeof expectedRev !== 'string' || !expectedRev.trim()) {
      throw httpError(400, 'expectedRev must be a non-empty string.');
    }
    checkRev = true;
    wantedRev = expectedRev.trim();
  }

  const cKey = cleanClientKey(clientKey);
  let relPath = null;
  let untitledMode = false;

  if (typeof rawPath === 'string' && rawPath.trim()) {
    relPath = validateRelPath(rawPath).trimEnd();
    if (!path.posix.extname(relPath)) relPath += '.md';
  } else if (typeof title === 'string' && title.trim()) {
    const cleanTitle = title.trim().replace(/[<>:"/\\|?*#^\[\]\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleanTitle) throw httpError(400, 'Note title is required.');
    const folderNorm = validateRelPath(folder, { allowEmpty: true });
    relPath = validateRelPath(folderNorm ? `${folderNorm}/${cleanTitle}.md` : `${cleanTitle}.md`);
  } else {
    // Allow creating an untitled note in `folder` (returns `Untitled.md`, `Untitled 2.md`, ... with `title: ""`)
    untitledMode = true;
  }

  return enqueueWrite(archiveDir, async () => {
    const root = notesRootDir(archiveDir);
    if (cKey) {
      const prev = lookupClientKey(archiveDir, 'note', cKey);
      if (prev?.path) {
        const normPrev = await resolveCanonicalRelPath(root, prev.path).catch(() => null);
        if (normPrev) {
          const prevAbs = await assertNoSymlinkEscape(root, normPrev);
          const prevSt = await pathStat(prevAbs);
          if (prevSt && prevSt.isFile()) {
            const curBuf = await fsp.readFile(prevAbs).catch(() => null);
            const curDecoded = curBuf ? decodeStrictUtf8(curBuf) : null;
            const curRaw = curDecoded?.ok ? curDecoded.text : null;
            const currentRev = curBuf ? contentRevision(curBuf) : null;
            const makeConflict = () => {
              const err = httpError(409, 'This note changed on disk since you opened it.');
              err.conflict = true;
              err.currentRev = currentRev;
              err.currentContent = curRaw;
              err.diskMtimeMs = Math.round(prevSt.mtimeMs);
              return err;
            };
            if (checkRev) {
              if (!currentRev || wantedRev !== currentRev) throw makeConflict();
              if (curRaw !== null && content === curRaw) {
                return getNote(archiveDir, normPrev, { alreadyQueued: true });
              }
              if (curRaw !== null && content !== curRaw) {
                await wroteHere(archiveDir, normPrev, content).catch(() => {});
                await atomicWriteFile(prevAbs, content, 'utf8');
                const writtenMs = Math.round((await fsp.stat(prevAbs)).mtimeMs);
                await indexSingleFile(archiveDir, normPrev, { reResolveAll: true });
                const updated = await getNote(archiveDir, normPrev, { alreadyQueued: true, written: { content, mtimeMs: writtenMs } });
                rememberClientKey(archiveDir, 'note', cKey, { path: normPrev, rev: updated.rev });
                safeNotifyDataIndex(archiveDir, [normPrev]);
                return updated;
              }
            }
            if (curRaw !== null && content === curRaw) {
              return getNote(archiveDir, normPrev, { alreadyQueued: true });
            }
            // Refuse silent overwrite via clientKey if the note changed after createNote wrote it.
            if (prev.rev && currentRev && prev.rev !== currentRev) {
              throw makeConflict();
            }
            if (curRaw !== null && content && content !== curRaw && content.length >= curRaw.length) {
              await wroteHere(archiveDir, normPrev, content).catch(() => {});
              await atomicWriteFile(prevAbs, content, 'utf8');
              const writtenMs = Math.round((await fsp.stat(prevAbs)).mtimeMs);
              await indexSingleFile(archiveDir, normPrev, { reResolveAll: true });
              const updated = await getNote(archiveDir, normPrev, { alreadyQueued: true, written: { content, mtimeMs: writtenMs } });
              rememberClientKey(archiveDir, 'note', cKey, { path: normPrev, rev: updated.rev });
              safeNotifyDataIndex(archiveDir, [normPrev]);
              return updated;
            }
            return getNote(archiveDir, normPrev, { alreadyQueued: true });
          }
        }
      }
    }
    if (untitledMode) {
      const rawFolder = validateRelPath(folder || '', { allowEmpty: true });
      const folderNorm = rawFolder
        ? await canonicalizeExistingSegments(root, rawFolder, { includeFinal: true })
        : '';
      let candidate = folderNorm ? `${folderNorm}/Untitled.md` : 'Untitled.md';
      let n = 2;
      while (await pathStat(await assertNoSymlinkEscape(root, candidate))) {
        candidate = folderNorm ? `${folderNorm}/Untitled ${n}.md` : `Untitled ${n}.md`;
        n += 1;
      }
      relPath = candidate;
    } else if (unique) {
      const normalized = await canonicalizeExistingSegments(root, await newRelPath(root, relPath), { includeFinal: false });
      const parsed = path.posix.parse(normalized);
      const dir = parsed.dir;
      const base = parsed.name;
      const ext = parsed.ext || '.md';
      let candidate = normalized;
      let n = 2;
      while (await pathStat(await assertNoSymlinkEscape(root, candidate))) {
        candidate = dir ? `${dir}/${base} ${n}${ext}` : `${base} ${n}${ext}`;
        n += 1;
      }
      relPath = candidate;
    } else {
      relPath = await canonicalizeExistingSegments(root, await newRelPath(root, relPath), { includeFinal: false });
    }

    await assertGoodNewSegments(root, relPath);
    const absPath = await assertNoSymlinkEscape(root, relPath);
    const taken = () => {
      if (isThere(absPath)) throw httpError(409, `A note already exists at "${relPath}".`);
    };
    taken();

    const newlyCreatedFolders = await missingAncestorFolders(root, relPath, false);
    if (startClosed) {
      await closeAsBefore(archiveDir, relPath, relPath, false, { closed: true });
    }
    await wroteHere(archiveDir, relPath, content, { isNew: true }).catch(() => {});
    // Looked at again as the words go into place: another program may have made the file meanwhile.
    await atomicWriteFile(absPath, content, 'utf8', { lastLook: taken });
    if (!startClosed) {
      if (!relPath.includes('/')) {
        if (!keepClosed) await openIfNeededForApp(archiveDir, relPath, false).catch(() => false);
        if (!keepHeld) await noteOwnAppFile(archiveDir, relPath).catch(() => {});
      } else if (newlyCreatedFolders.length > 0) {
        if (!keepClosed && !newlyCreatedFolders[0].includes('/')) {
          await openIfNeededForApp(archiveDir, newlyCreatedFolders[0], true).catch(() => false);
        }
        if (!keepHeld) await noteOwnAppPaths(archiveDir, { folders: newlyCreatedFolders, files: [relPath] }).catch(() => {});
      } else if (!keepHeld) {
        await noteOwnAppFile(archiveDir, relPath).catch(() => {});
      }
    }
    const writtenMs = Math.round((await fsp.stat(absPath)).mtimeMs);
    await acknowledgeLocalFileChange(archiveDir, `memory/notes/${relPath}`).catch(() => {});
    await began(archiveDir, absPath, content);
    await indexSingleFile(archiveDir, relPath, { reResolveAll: true });
    const note = await getNote(archiveDir, relPath, { alreadyQueued: true, written: { content, mtimeMs: writtenMs } });
    if (cKey) rememberClientKey(archiveDir, 'note', cKey, { path: relPath, rev: note.rev });
    safeNotifyDataIndex(archiveDir, [relPath]); // last: you wait for your note, and not for where every link leads now
    return note;
  });
}

/**
 * What you wrote in a note that changed somewhere else, as a note of its own next to it, and as private. `closed`: it was
 * private when you opened it, for by now it may be gone, and its rule with it. Asked twice for the same words, by the page
 * and by its window as it closes, it makes one.
 */
export async function keepBeside(archiveDir, relPath, content, { closed = false } = {}) {
  const at = validateRelPath(relPath), { dir, name, ext } = path.posix.parse(at);
  const clean = name.replace(/[#^[\]<>:"|?*]/g, ' ').replace(/\s+/g, ' ').trim(); // signs that a new note cannot have in its name
  const saved = Boolean(closed) || !evaluateAgentAccess(await readPrivacyDoc(archiveDir), at).allowed;
  const keepClosed = saved || !(await isNoteAllowedForAgents(archiveDir, at));
  for (let k = 1; ; k++) {
    const its = path.posix.join(dir, `${clean} (yours, ${todayIso()}${k > 1 ? ` ${k}` : ''})${ext || '.md'}`.trim());
    const there = await getNote(archiveDir, its).catch((err) => { if (err.statusCode !== 404) throw err; return null; });
    if (there && there.content === content) return there;
    if (there) continue;
    await closeAsBefore(archiveDir, at, its, false, { closed: saved });
    try {
      return await createNote(archiveDir, { path: its, content, keepClosed, keepHeld: keepClosed });
    } catch (err) {
      if (err.statusCode !== 409 || k > 50) throw err;
    }
  }
}

/**
 * Save exact note bytes verbatim, atomically. Never alters or drops anything.
 * Refuses to overwrite a non-UTF-8 file unless `allowEncodingConversion` is explicitly true.
 */
export async function saveNote(
  archiveDir,
  relPath,
  content,
  { expectedRev = null, expectedMtimeMs = null, priorContent = null, saveKey = null, allowEncodingConversion = false, startClosed = false } = {}
) {
  const requestedPath = validateRelPath(relPath);
  if (typeof content !== 'string') {
    throw httpError(400, 'Note content must be a string.');
  }
  const sKey = cleanClientKey(saveKey);
  let checkRev = false;
  let wantedRev = null;
  if (expectedRev !== null && expectedRev !== undefined) {
    if (typeof expectedRev !== 'string' || !expectedRev.trim()) {
      throw httpError(400, 'expectedRev must be a non-empty string.');
    }
    checkRev = true;
    wantedRev = expectedRev.trim();
  }

  return enqueueWrite(archiveDir, async () => {
    const root = notesRootDir(archiveDir);
    await assertNoSymlinkEscape(root, requestedPath);
    const normPath = await resolveCanonicalRelPath(root, requestedPath);
    if (!normPath) {
      throw httpError(404, 'Note not found.');
    }
    const absPath = await assertNoSymlinkEscape(root, normPath);
    const st = await pathStat(absPath);
    if (!st || !st.isFile()) {
      throw httpError(404, 'Note not found.');
    }

    const existingBuf = await fsp.readFile(absPath);
    const existingDecoded = decodeStrictUtf8(existingBuf);
    // Refuse silent destructive overwrite of non-UTF-8 files (e.g. Latin-1 / Windows-1252)
    if (!allowEncodingConversion && !existingDecoded.ok) {
      throw httpError(422, 'This file is not valid UTF-8 and cannot be saved without risking character loss.');
    }

    const prevDiskMs = Math.round(st.mtimeMs);
    const currentRev = contentRevision(existingBuf);
    const nextRev = contentRevision(content);
    const makeConflict = (buf = existingBuf, ms = prevDiskMs) => {
      const there = decodeStrictUtf8(buf);
      const err = httpError(409, 'This note changed on disk since you opened it.');
      err.conflict = true;
      err.currentRev = contentRevision(buf);
      err.currentContent = there.ok ? there.text : null;
      err.diskMtimeMs = ms;
      return err;
    };

    // A repeated saveKey succeeds only while disk still holds the exact text that key wrote (same hash),
    // returning that text's version. Otherwise fall through as an ordinary save against expectedRev.
    if (sKey) {
      const done = lookupClientKey(archiveDir, 'note-save', sKey);
      if (done?.path === normPath && done.rev === nextRev && currentRev === done.rev) {
        return getNote(archiveDir, normPath, { alreadyQueued: true, written: { content, mtimeMs: prevDiskMs } });
      }
    }

    // The same words are there already: a closing window sends its last ones twice.
    if (existingDecoded.ok && existingDecoded.text === content) {
      if (sKey) rememberClientKey(archiveDir, 'note-save', sKey, { path: normPath, rev: currentRev });
      return getNote(archiveDir, normPath, { alreadyQueued: true, written: { content, mtimeMs: prevDiskMs } });
    }

    const matchesPrior = typeof priorContent === 'string' && existingDecoded.ok && existingDecoded.text === priorContent;
    if (checkRev) {
      if (wantedRev !== currentRev && !matchesPrior) {
        throw makeConflict();
      }
    } else if (expectedMtimeMs !== null && expectedMtimeMs !== undefined) {
      if (Math.abs(prevDiskMs - Number(expectedMtimeMs)) > 5 && !matchesPrior) {
        throw makeConflict();
      }
    }

    // Any replacement whose prior text was not confirmed by hash goes to archive .trash/ first, and so does what the
    // page knew if much of it goes.
    let trashBackupPath = null;
    const confirmed = (checkRev || matchesPrior) && existingDecoded.ok;
    if (nextRev !== currentRev && !confirmed) {
      trashBackupPath = await copyToTrash(archiveDir, absPath);
    }

    // Writing the words out takes a moment, and another editor may save in it: look once more, right before they take
    // the place of what is there.
    const lastLook = () => {
      const now = bytesNow(absPath);
      if (!now) throw httpError(404, 'Note not found.');
      if (!now.equals(existingBuf)) throw makeConflict(now, Math.round(fs.lstatSync(absPath, { throwIfNoEntry: false })?.mtimeMs || prevDiskMs));
    };

    // Write the closing rule before the new words appear on disk.
    if (startClosed) await closeAsBefore(archiveDir, normPath, normPath, false, { closed: true });
    if (existingDecoded.ok && isMarkdownPath(normPath)) await rememberNoteAliases(archiveDir, normPath, existingDecoded.text).catch(() => {});
    // Write the person's words verbatim, atomically.
    await wroteHere(archiveDir, normPath, content).catch(() => {});
    const write = () => atomicWriteFile(absPath, content, 'utf8', { lastLook });
    try {
      await (confirmed ? keepWhatGoes(archiveDir, absPath, existingDecoded.text, content, write) : write());
    } catch (writeErr) {
      if (trashBackupPath) {
        await fsp.unlink(trashBackupPath).catch(() => {});
      }
      throw writeErr;
    }
    if (sKey) rememberClientKey(archiveDir, 'note-save', sKey, { path: normPath, rev: nextRev });

    // Guarantee mtime advances strictly beyond prevDiskMs so concurrent saves with
    // the same expectedMtimeMs within the same millisecond always detect a conflict.
    let writtenMs = Math.round((await fsp.stat(absPath)).mtimeMs);
    if (writtenMs - prevDiskMs <= 5) {
      writtenMs = Math.max(Date.now(), prevDiskMs + 20);
      const nextDate = new Date(writtenMs);
      await fsp.utimes(absPath, nextDate, nextDate);
      await rememberTime(absPath);
    }

    await acknowledgeLocalFileChange(archiveDir, `memory/notes/${normPath}`).catch(() => {});
    await indexSingleFile(archiveDir, normPath, { reResolveAll: false });
    safeNotifyDataIndex(archiveDir, [normPath]);
    return getNote(archiveDir, normPath, { alreadyQueued: true, written: { content, mtimeMs: writtenMs } });
  });
}

/**
 * Create a folder inside `memory/notes/`.
 */
export async function createFolder(archiveDir, folderPath) {
  const requested = validateRelPath(folderPath);
  return enqueueWrite(archiveDir, async () => {
    const root = notesRootDir(archiveDir);
    const norm = await canonicalizeExistingSegments(root, await newRelPath(root, requested), { includeFinal: true });
    await assertGoodNewSegments(root, norm);
    const absDir = await assertNoSymlinkEscape(root, norm);
    const existing = await pathStat(absDir);
    if (existing && !existing.isDirectory()) {
      throw httpError(409, `A file already exists at "${norm}".`);
    }
    const newlyCreatedFolders = await missingAncestorFolders(root, norm, true);
    await ensureDir(absDir);
    if (newlyCreatedFolders.length > 0) {
      if (!newlyCreatedFolders[0].includes('/')) {
        await openIfNeededForApp(archiveDir, newlyCreatedFolders[0], true).catch(() => false);
      }
      await noteOwnAppFolder(archiveDir, newlyCreatedFolders).catch(() => {});
    }
    await recordIndexedFolder(archiveDir, norm);
    return { folder: norm, ref: `note-folder:${norm}` };
  });
}

/**
 * Save a binary or text attachment atomically inside `memory/notes/`.
 */
export async function saveAttachment(archiveDir, relPath, buffer, { overwrite = false, keepClosed = false } = {}) {
  const requested = validateRelPath(relPath);
  return enqueueWrite(archiveDir, async () => {
    const root = notesRootDir(archiveDir);
    let normPath = await canonicalizeExistingSegments(root, await newRelPath(root, requested), { includeFinal: false });
    await assertGoodNewSegments(root, normPath);
    let absPath = await assertNoSymlinkEscape(root, normPath);
    const existingStat = await pathStat(absPath);
    if (existingStat) {
      if (!overwrite) {
        throw httpError(409, `A file already exists at "${normPath}".`);
      }
      const exactExisting = await resolveCanonicalRelPath(root, normPath);
      if (exactExisting) {
        normPath = exactExisting;
        absPath = await assertNoSymlinkEscape(root, normPath);
      }
    }
    const lastLook = () => {
      if (!overwrite && isThere(absPath)) throw httpError(409, `A file already exists at "${normPath}".`);
    };
    const newlyCreatedFolders = existingStat ? [] : await missingAncestorFolders(root, normPath, false);
    await atomicWriteFile(absPath, buffer, 'utf8', { lastLook });
    if (!existingStat) {
      if (!normPath.includes('/')) {
        if (!keepClosed) await openIfNeededForApp(archiveDir, normPath, false).catch(() => false);
        await noteOwnAppFile(archiveDir, normPath).catch(() => {});
      } else if (newlyCreatedFolders.length > 0) {
        if (!keepClosed && !newlyCreatedFolders[0].includes('/')) {
          await openIfNeededForApp(archiveDir, newlyCreatedFolders[0], true).catch(() => false);
        }
        await noteOwnAppPaths(archiveDir, { folders: newlyCreatedFolders, files: [normPath] }).catch(() => {});
      } else {
        await noteOwnAppFile(archiveDir, normPath).catch(() => {});
      }
    }
    await acknowledgeLocalFileChange(archiveDir, `memory/notes/${normPath}`).catch(() => {});
    await indexSingleFile(archiveDir, normPath, { reResolveAll: true });
    safeNotifyDataIndex(archiveDir, [normPath]);
    return getNote(archiveDir, normPath, { alreadyQueued: true });
  });
}

/**
 * Read raw attachment bytes + safe HTTP headers metadata.
 */
export async function readAttachment(archiveDir, relPath) {
  const requestedPath = validateRelPath(relPath);
  const root = notesRootDir(archiveDir);
  await assertNoSymlinkEscape(root, requestedPath);
  const normPath = await resolveCanonicalRelPath(root, requestedPath);
  if (!normPath) {
    throw httpError(404, 'File not found.');
  }
  const absPath = await assertNoSymlinkEscape(root, normPath);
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
    byPathLower.set(asKey(p), p);
    if (nextInfo.kind === 'markdown') {
      const noExt = ext ? p.slice(0, -ext.length) : p;
      if (ext === '.md' || !byPathNoExtLower.has(asKey(noExt))) byPathNoExtLower.set(asKey(noExt), p);
      const sl = asKey(stem);
      if (!byStemLower.has(sl)) byStemLower.set(sl, []);
      byStemLower.get(sl).push(p);
    }
    const nl = asKey(name);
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

async function carry(archiveDir, plan, free, { selfPage = null } = {}) {
    const { from: fromPath, to: toPath, isDir, versions } = plan, root = notesRootDir(archiveDir);
    const moves = [[fromPath, toPath, isDir], ...versions.map(([from, to]) => [from, to, false])];
    const at = await beginMove(archiveDir, plan);
    let selfDone = null;

    const moveIt = async (from, to, look) => {
      const [src, dest] = [from, to].map((rel) => safeResolve(root, rel));
      if (from.toLowerCase() !== to.toLowerCase()) await moveFileOrDirAtomic(src, dest, () => look(src, dest));
      else {
        await ensureDir(path.dirname(dest));
        await renameLetters(src, dest, () => look(src, dest)).catch(async (err) => {
          if (err?.code === 'ENOENT') throw httpError(404, 'It is not here any more.');
          // It has its name also when the disk was not sure to have written that.
          if (err?.statusCode === 409 || !(await statHere(dest)) || (await statHere(src))) throw err;
        });
      }
      wentTo(src, dest);
    };
    const notTaken = (src, dest) => { if (plan.filing ? isThere(dest) : otherAt(src, dest)) throw httpError(409, `There is already a file called ${path.basename(dest)}.`); };
    const newlyCreatedParentFolders = await missingAncestorFolders(root, toPath, false);
    const wasOpenBefore = await (async () => {
      try {
        const doc = await readPrivacyDoc(archiveDir);
        if (!evaluateAgentAccess(doc, fromPath, { isFolder: isDir }).allowed) return false;
        if (isDir) {
          if (await isFolderHeldArrived(archiveDir, fromPath)) return false;
        } else {
          if (await isFileHeldArrived(archiveDir, fromPath)) return false;
        }
        return true;
      } catch {
        return false;
      }
    })();
    const destAllowsAppOpen =
      !toPath.includes('/')
      || (newlyCreatedParentFolders.length > 0 && !newlyCreatedParentFolders[0].includes('/'));
    const rulesMoved = await movedInApp(archiveDir, fromPath, toPath, isDir, versions);
    await withRules(archiveDir, async () => {
      const gone = [];
      let closed = null;
      try {
        let ruleMoves = moves;
        if (plan.filing) {
          const doc = await readPrivacyDoc(archiveDir), access = agentAccess(doc);
          ruleMoves = filingRules(doc, moves);
          if (moves.some(([from, to]) => !access(from).allowed || !access(to).allowed)) throw httpError(409, 'One of these notes is closed.');
        }
        // What is private is so under both names before anything moves. Of each a second try finds nothing to do when the
        // rules were written all the same.
        const atBoth = () => rulesAtBothNames(archiveDir, ruleMoves, async (rules) => { closed = rules; await beginMove(archiveDir, { ...plan, at, rules }); });
        await atBoth().catch(atBoth);
        // When a renamed note's own leading heading or self-links change, write them right before the rename
        // so the file never appears under its new name on disk with the old heading.
        if (selfPage && !isDir) {
          if (free) free();
          const srcAbs = safeResolve(root, fromPath);
          try {
            await untilKept(async () => {
              const rawBuf = await fsp.readFile(srcAbs).catch((err) => { if (err.code === 'ENOENT') return null; throw err; });
              if (!rawBuf) return;
              const page = selfPage.was === contentRevision(rawBuf) ? selfPage : selfPage.work(selfPage.rel, rawBuf);
              if (page?.dirty || page?.changes > 0) {
                const beforeText = rawBuf.toString('utf8');
                const afterRev = contentRevision(page.text);
                await beginMove(archiveDir, { ...plan, at, rules: closed, selfRevert: { path: fromPath, afterRev, beforeText } });
                await atomicWriteFile(srcAbs, page.text, 'utf8', { lastLook: () => holdsNow(srcAbs, beforeText) });
                selfDone = {
                  path: page.path,
                  was: page.was,
                  beforeText,
                  afterText: page.text,
                  afterRev,
                  changes: page.changes,
                  headingChanged: page.headingChanged,
                  skipped: page.skipped,
                };
              } else if (page?.skipped) {
                selfDone = { path: page.path, skipped: page.skipped };
              }
            });
          } catch (err) {
            if (err?.statusCode !== 503) throw err;
          }
        }
        for (const move of moves) {
          await moveIt(move[0], move[1], move === moves[0] && free ? free : notTaken);
          gone.push(move);
        }
        const along = () => rulesAlong(archiveDir, ruleMoves);
        await along().catch(along);
        if (destAllowsAppOpen && wasOpenBefore) {
          await openIfNeededForAppLocked(archiveDir, toPath, isDir).catch(() => false);
        }
      } catch (err) {
        // All of it goes back, the note itself last. When that cannot be, what is written down stays, and is ended later.
        try {
          for (const [from, to] of gone.reverse()) await moveIt(to, from, notTaken);
          if (selfDone?.afterText != null) {
            const srcAbs = safeResolve(root, fromPath);
            const cur = await fsp.readFile(srcAbs).catch(() => null);
            if (cur && contentRevision(cur) === selfDone.afterRev) {
              await atomicWriteFile(srcAbs, selfDone.beforeText, 'utf8', { lastLook: () => holdsNow(srcAbs, selfDone.afterText) });
            }
          }
          // What is at a new name still is of another program, or a part of what is private here.
          const isLeft = err?.statusCode !== 409 && moves.some(([from, to]) => otherAt(safeResolve(root, from), safeResolve(root, to)));
          if (closed && !isLeft) await rulesBack(archiveDir, closed);
          await endMove(archiveDir);
        } catch {}
        throw err;
      }
    });
    await rulesMoved();
    if (isDir && wasOpenBefore) {
      const { folders: allFolders, files: allFiles } = await listNotePaths(archiveDir).catch(() => ({ folders: [], files: [] }));
      const subFolders = allFolders.filter((f) => f === toPath || f.startsWith(`${toPath}/`));
      const subFiles = allFiles.filter((f) => f.startsWith(`${toPath}/`));
      await noteOwnAppPaths(archiveDir, {
        folders: [...newlyCreatedParentFolders, toPath, ...subFolders],
        files: subFiles,
      }).catch(() => {});
    } else if (!isDir && wasOpenBefore) {
      await noteOwnAppPaths(archiveDir, {
        folders: newlyCreatedParentFolders,
        files: [toPath],
      }).catch(() => {});
    } else if (newlyCreatedParentFolders.length > 0) {
      await noteOwnAppFolder(archiveDir, newlyCreatedParentFolders).catch(() => {});
    }
    // Its earlier days are under the name it had. Without this line they are still in the copies, so the move stands.
    await namesChanged(archiveDir, moves, at).catch(() => {});
    return selfDone;
}

/**
 * Rename or move a note, attachment, or folder, surgically updating all wiki-links,
 * embeds, local Markdown links, and Obsidian `.canvas` file nodes across the archive.
 */
// Bounded in-memory snapshots of link-rewritten files so one Step back restores exact original link text verbatim.
const moveSnapshots = new Map();
function keepMoveSnapshot(snap) {
  if (!snap.notes.length && !snap.beyond.length) return null;
  const id = crypto.randomUUID();
  moveSnapshots.set(id, snap);
  while (moveSnapshots.size > 32) moveSnapshots.delete(moveSnapshots.keys().next().value);
  return id;
}

export async function moveNoteOrFolder(archiveDir, fromRaw, toRaw, { updateLinks = true, linkRevisions, undoId = null, clientKey = null, fromId = null, unique = false, alreadyQueued = false } = {}) {
  const requestedFrom = validateRelPath(fromRaw);
  const requestedTo = validateRelPath(toRaw);
  if (!requestedTo.split('/').every(hasRoom)) throw httpError(400, 'That name is too long.');

  const run = async () => {
    await finishMove(archiveDir, { letGo: true }); // one that broke off, on a full disk perhaps
    const root = notesRootDir(archiveDir);
    let toPath = await canonicalizeExistingSegments(root, requestedTo, { includeFinal: false });
    await assertNoSymlinkEscape(root, requestedFrom);
    let canonicalFrom = await resolveCanonicalRelPath(root, requestedFrom);
    if (!canonicalFrom && typeof fromId === 'string' && /^\d+:\d+$/.test(fromId)) {
      const relocated = await findFolderByFsId(root, fromId);
      if (relocated) {
        canonicalFrom = relocated;
        const fromDir = path.posix.dirname(requestedFrom);
        const toDir = path.posix.dirname(requestedTo);
        if (fromDir === toDir) {
          const curParent = path.posix.dirname(relocated);
          const newBase = path.posix.basename(requestedTo);
          toPath = curParent && curParent !== '.' ? `${curParent}/${newBase}` : newBase;
          toPath = await canonicalizeExistingSegments(root, toPath, { includeFinal: false });
        }
      }
    }
    if (!canonicalFrom) {
      throw httpError(404, fromId ? 'That folder is not here any more.' : 'Source note or folder not found.');
    }
    const fromPath = canonicalFrom;
    const srcAbs = await assertNoSymlinkEscape(root, fromPath);
    let destAbs = await assertNoSymlinkEscape(root, toPath);

    const srcStat = await pathStat(srcAbs);
    if (!srcStat) {
      throw httpError(404, 'Source note or folder not found.');
    }
    const isDir = srcStat.isDirectory();
    if (isDir && toPath.toLowerCase().startsWith(`${fromPath.toLowerCase()}/`)) {
      throw httpError(400, 'Cannot move a folder inside itself.');
    }

    // When a brand-new untitled note is given a name that is already taken, keep that title and append " 2", " 3", ...
    let isCaseOnlyRename =
      fromPath.toLowerCase() === toPath.toLowerCase() &&
      path.posix.dirname(fromPath).toLowerCase() === path.posix.dirname(toPath).toLowerCase();
    if (unique && !isDir && !isCaseOnlyRename && fs.lstatSync(destAbs, { throwIfNoEntry: false })) {
      const parsed = path.posix.parse(toPath);
      const dir = parsed.dir;
      const base = parsed.name;
      const ext = parsed.ext || '.md';
      let n = 2;
      let candidate = dir ? `${dir}/${base} ${n}${ext}` : `${base} ${n}${ext}`;
      while (candidate.toLowerCase() !== fromPath.toLowerCase() && await pathStat(await assertNoSymlinkEscape(root, candidate))) {
        n += 1;
        candidate = dir ? `${dir}/${base} ${n}${ext}` : `${base} ${n}${ext}`;
      }
      toPath = candidate;
      destAbs = await assertNoSymlinkEscape(root, toPath);
      isCaseOnlyRename =
        fromPath.toLowerCase() === toPath.toLowerCase() &&
        path.posix.dirname(fromPath).toLowerCase() === path.posix.dirname(toPath).toLowerCase();
    }

    // A name it had before is no new one: it can have it back.
    await assertGoodNewSegments(root, toPath, path.posix.basename(canonicalFrom)).catch(async (err) => {
      if (!(await hadName(archiveDir, `memory/notes/${canonicalFrom}`, `memory/notes/${toPath}`))) throw err;
    });
    if (fromPath === toPath) {
      if (unique) {
        return {
          moved: { from: fromPath, to: toPath, isDir },
          note: isDir ? null : await getNote(archiveDir, toPath, { alreadyQueued: true }),
          updatedFiles: [],
          updatedBeyond: [],
        };
      }
      throw httpError(400, 'Source and destination paths are identical.');
    }

    // Validate privacy document BEFORE mutating anything on disk so a corrupt privacy file
    // can never leave a move half-completed.
    await readPrivacyDoc(archiveDir);

    const free = () => {
      // Where capitals make another name (Linux), the one that is there may be another note.
      const destStat = isCaseOnlyRename ? otherAt(srcAbs, destAbs) : fs.lstatSync(destAbs, { throwIfNoEntry: false });
      if (!destStat) return;
      const there = path.posix.basename(toPath), at = path.posix.basename(path.posix.dirname(toPath));
      const called = destStat.isDirectory() ? there : there.replace(/\.(?:md|markdown|txt)$/i, '');
      const what = destStat.isDirectory() ? 'folder' : called !== there ? 'note' : 'file';
      throw httpError(409, `There is already a ${what} called ${called}${at === '.' ? '' : ' in ' + at}.`);
    };
    free();

    // Ensure index is current BEFORE the move so any externally written notes/canvas files are included
    const { db } = await syncNoteIndex(archiveDir, { alreadyQueued: true });
    const preLookup = getCachedLookup(archiveDir, db);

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

    // Build post-move stem/name frequency counts and simulated post-move lookup
    const postStemCounts = new Map();
    const postNameCounts = new Map();
    for (const [oldRel, info] of preLookup.byPath.entries()) {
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

    // Collect every new target leaf key introduced by moved files so we catch ANY link in the
    // archive that could silently repoint (including alias shadowing or moving into root beside
    // existing subfolder notes) via the indexed links(target_leaf_lower) lookup instead of a full scan.
    const affectedNewLeafKeys = new Set();
    for (const newRel of movedMap.values()) {
      const name = path.posix.basename(newRel);
      const leaf = extractTargetLeafLower(name);
      if (leaf) affectedNewLeafKeys.add(leaf);
      if (name.includes('#')) {
        const beforeHash = extractTargetLeafLower(name.split('#')[0]);
        if (beforeHash) affectedNewLeafKeys.add(beforeHash);
      }
      if (isMarkdownPath(newRel)) {
        const stripped = extractTargetLeafLower(stripMarkdownExt(name));
        if (stripped) affectedNewLeafKeys.add(stripped);
      }
    }

    // Identify candidate referencing files BEFORE moving on disk
    const isNoteRename = !isDir && isMarkdownPath(fromPath) && isMarkdownPath(toPath);
    const fromStem = isNoteRename ? stripMarkdownExt(path.posix.basename(fromPath)) : '';
    const toStem = isNoteRename ? stripMarkdownExt(path.posix.basename(toPath)) : '';
    const syncHeading = isNoteRename && fromStem.normalize('NFC') !== toStem.normalize('NFC');
    const candidateSources = new Set();
    const canvasFiles = [];
    if (syncHeading) candidateSources.add(fromPath);
    if (updateLinks) {
      const byResolvedStmt = db.prepare('SELECT DISTINCT source_path FROM links WHERE resolved_path = ?');
      for (const oldRel of movedMap.keys()) {
        for (const row of byResolvedStmt.all(oldRel)) {
          candidateSources.add(row.source_path);
        }
      }
      // Indexed lookup on links(target_leaf_lower) for any link whose leaf matches a moved file's new name
      if (affectedNewLeafKeys.size > 0) {
        const byLeafStmt = db.prepare(
          "SELECT DISTINCT source_path FROM links WHERE target_leaf_lower = ? AND status != 'external' AND resolved_path IS NOT NULL"
        );
        for (const leafKey of affectedNewLeafKeys) {
          for (const row of byLeafStmt.all(leafKey)) {
            candidateSources.add(row.source_path);
          }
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

    const readIfThere = (rel) => fsp.readFile(safeResolve(root, rel)).catch((err) => { if (err.code === 'ENOENT') return null; throw err; });
    // Only rewrite `#Heading` subpaths pointing at the renamed note when its leading H1 actually matches its old name.
    let headingRenamed = null;
    if (syncHeading) {
      const fromBuf = await readIfThere(fromPath);
      const fromDecoded = fromBuf && decodeStrictUtf8(fromBuf);
      if (fromDecoded?.ok && renameLeadingHeading(fromDecoded.text, fromStem, toStem).changed) {
        headingRenamed = { path: fromPath, from: fromStem, to: toStem };
      }
    }
    const headingSubpathOf = (link) => {
      if (!headingRenamed || !link.heading || !link.subpath) return null;
      const parts = link.subpath.split('#');
      const first = parts[0].trim();
      if (!first || first.startsWith('^')) return null;
      const fromNorm = normalizeHeading(headingRenamed.from);
      const fromSlug = slugifyHeading(headingRenamed.from);
      const isMd = link.kind === 'markdown' || link.kind === 'md-embed' || link.kind === 'md-refdef';
      let replacement = null;
      if (isMd && fromSlug && first === fromSlug && first !== headingRenamed.from) {
        replacement = slugifyHeading(headingRenamed.to) || headingRenamed.to;
      } else if (normalizeHeading(first) === fromNorm) {
        replacement = headingRenamed.to;
      } else if (isMd && fromSlug && first.toLowerCase() === fromSlug) {
        replacement = slugifyHeading(headingRenamed.to) || headingRenamed.to;
      }
      if (!replacement || replacement === first) return null;
      if (!isMd && LINK_BREAKING_RE.test(replacement)) return null;
      parts[0] = replacement;
      return parts.join('#');
    };

    /** For the links in one file, named as it was before: where each has to lead now. `cannot`: called when no link can say it. */
    const following = (oldSourceRel, cannot) => {
      const newSourceRel = movedMap.get(oldSourceRel) || oldSourceRel;
      const sourceMoved = movedMap.has(oldSourceRel);
      return (link) => {
        if (link.external) return null;
        if (!link.target) {
          if (headingRenamed && oldSourceRel === headingRenamed.path) {
            const subpath = headingSubpathOf(link);
            return subpath ? { subpath } : null;
          }
          return null;
        }

        // Resolve using the PRE-move index from the PRE-move source path
        const resolved = resolveLinkTarget(preLookup, link, oldSourceRel);
        if (!resolved.resolvedPath) return null;

        const targetWasMoved = movedMap.has(resolved.resolvedPath);
        const expectedNewTarget = movedMap.get(resolved.resolvedPath) || resolved.resolvedPath;

        // Check whether leaving the link untouched would break, become ambiguous, or repoint
        const postCheck = resolveLinkTarget(postLookup, link, newSourceRel);
        const wouldRepointOrBreak = postCheck.resolvedPath !== expectedNewTarget;

        // Its `#` is in the name of the note, not before a heading: no other name fits in its place.
        if (resolved.matchedBy === 'whole') {
          if (wouldRepointOrBreak) cannot();
          return null;
        }

        const subpath = resolved.resolvedPath === headingRenamed?.path ? headingSubpathOf(link) : null;
        const withSub = (res) => (res && subpath ? { ...res, subpath } : res || (subpath ? { subpath } : null));

        const leadsThere = (target) =>
          resolveLinkTarget(postLookup, { ...link, target }, newSourceRel).resolvedPath === expectedNewTarget;

        // Helper: ensure any wiki-link target we emit never contains `# [ ] |` (e.g. when a note moves
        // into a pre-existing folder like `C#/` or `Papers [2024]/`). Prefer bare stem when unambiguous;
        // otherwise leave link unchanged and mark the file skipped rather than corrupting the link.
        const pickSafeWikiTarget = (candidateTarget) => {
          if (!LINK_BREAKING_RE.test(candidateTarget)) {
            return { target: candidateTarget };
          }
          const isMd = isMarkdownPath(expectedNewTarget);
          const hadMdExt = isMarkdownPath(link.target);
          const baseName = path.posix.basename(expectedNewTarget);
          const bareStem = isMd ? (hadMdExt ? baseName : stripMarkdownExt(baseName)) : baseName;
          if (
            !LINK_BREAKING_RE.test(bareStem) &&
            resolveLinkTarget(postLookup, { ...link, target: bareStem }, newSourceRel).resolvedPath === expectedNewTarget
          ) {
            return { target: bareStem };
          }
          cannot();
          return null;
        };

        // If the link resolved via front-matter alias and STILL resolves to expectedNewTarget, keep it
        if (resolved.matchedBy === 'alias') {
          if (!wouldRepointOrBreak) return withSub(null);
          let nextWiki = formatNewWikiTarget(link.target, expectedNewTarget, postStemCounts, postNameCounts);
          if (resolveLinkTarget(postLookup, { ...link, target: nextWiki }, newSourceRel).resolvedPath !== expectedNewTarget) {
            nextWiki = formatNewWikiTarget(link.target, expectedNewTarget, postStemCounts, postNameCounts, { forceFullPath: true });
          }
          return withSub(pickSafeWikiTarget(nextWiki));
        }

        const isRelativeSyntax =
          link.target.startsWith('./') ||
          link.target.startsWith('../') ||
          link.kind === 'markdown' ||
          link.kind === 'md-embed' ||
          link.kind === 'md-refdef';

        if (!targetWasMoved && !wouldRepointOrBreak && !(sourceMoved && isRelativeSyntax)) {
          return withSub(null);
        }

        if (link.kind === 'wikilink' || link.kind === 'embed') {
          if (link.target.startsWith('./') || link.target.startsWith('../')) {
            if (!targetWasMoved && !sourceMoved && !wouldRepointOrBreak) return withSub(null);
            const way = (withEnding) =>
              computeRelativeTarget(newSourceRel, expectedNewTarget, link.target.startsWith('./'), withEnding);
            const nextRel = way(isMarkdownPath(link.target) || !isMarkdownPath(expectedNewTarget));
            return withSub(pickSafeWikiTarget(leadsThere(nextRel) ? nextRel : way(true)));
          }
          let nextWiki = formatNewWikiTarget(
            link.target,
            expectedNewTarget,
            postStemCounts,
            postNameCounts,
            { forceFullPath: wouldRepointOrBreak && !targetWasMoved }
          );
          // Verify post-move resolution; if shortest-path would still repoint or be ambiguous, force full path
          if (resolveLinkTarget(postLookup, { ...link, target: nextWiki }, newSourceRel).resolvedPath !== expectedNewTarget) {
            nextWiki = formatNewWikiTarget(
              link.target,
              expectedNewTarget,
              postStemCounts,
              postNameCounts,
              { forceFullPath: true }
            );
          }
          // Beside another of the same name with another ending (Plan.md, Plan.markdown) only its ending says which.
          if (isMarkdownPath(expectedNewTarget) && !leadsThere(nextWiki)) nextWiki = expectedNewTarget;
          return withSub(pickSafeWikiTarget(nextWiki));
        }

        if (!targetWasMoved && !sourceMoved && !wouldRepointOrBreak) return withSub(null);

        // Standard Markdown link / image / reference link definition: recompute relative path
        const preserveDotSlash = link.target.startsWith('./');
        const preserveMdExt =
          isMarkdownPath(link.target) || !isMarkdownPath(expectedNewTarget);
        const nextRel = computeRelativeTarget(
          newSourceRel,
          expectedNewTarget,
          preserveDotSlash,
          preserveMdExt
        );
        // A name alone is looked for from the first folder on: where another stands there, the way says that it begins here.
        return withSub({ target: leadsThere(nextRel) || nextRel.startsWith('.') ? nextRel : `./${nextRel}` });
      };
    };
    // What each page says after the move, which is known before it. Non-UTF-8 files (Windows-1252, Latin-1) stay as they are.
    const linksIn = (oldSourceRel, rawBuf) => {
      const newSourceRel = movedMap.get(oldSourceRel) || oldSourceRel;
      const decoded = decodeStrictUtf8(rawBuf);
      if (!decoded.ok) return { path: newSourceRel, skipped: 'non-utf8' };
      let lost = false;
      let text = decoded.text;
      let changes = 0;
      if (updateLinks) {
        const rw = rewriteLinksInMarkdown(text, following(oldSourceRel, () => (lost = true)));
        text = rw.content;
        changes = rw.changes;
      }
      let headingChanged = false;
      if (syncHeading && oldSourceRel === fromPath) {
        const rh = renameLeadingHeading(text, fromStem, toStem);
        if (rh.changed) {
          text = rh.content;
          headingChanged = true;
        }
      }
      const dirty = changes > 0 || headingChanged;
      return { path: newSourceRel, was: contentRevision(rawBuf), text: dirty ? text : null, changes, headingChanged, dirty, ...(lost && { skipped: 'unrepresentable-wikilink-target' }) };
    };
    const boardOf = (oldCanvasRel, rawBuf) => {
      const newCanvasRel = movedMap.get(oldCanvasRel) || oldCanvasRel;
      const decoded = decodeStrictUtf8(rawBuf);
      if (!decoded.ok) return { path: newCanvasRel, skipped: 'non-utf8' };
      let lost = false;
      const { content, changes } = rewriteCanvasFileRefs(decoded.text, movedMap, (words) =>
        rewriteLinksInMarkdown(words, following(oldCanvasRel, () => (lost = true))).edits
      );
      return { path: newCanvasRel, was: contentRevision(rawBuf), text: changes > 0 ? content : null, changes, ...(lost && { skipped: 'unrepresentable-wikilink-target' }) };
    };
    // Restore only the exact reverse move, and only over the revision that move wrote.
    // The ordinary write plan then protects concurrent edits and crash recovery too.
    const savedMove = undoId && moveSnapshots.get(undoId);
    const undoSnap = savedMove && savedMove.archiveDir === archiveDir && savedMove.to === fromPath && savedMove.from === toPath ? savedMove : null;
    const originals = new Map(undoSnap?.notes.map(entry => [entry.path, entry]));
    for (const rel of originals.keys()) if (isMarkdownPath(rel)) candidateSources.add(rel);
    const runLimited = async (items, limit, fn) => {
      if (!items.length) return [];
      const out = new Array(items.length);
      let next = 0;
      let firstErr = null;
      const worker = async () => {
        while (!firstErr && next < items.length) {
          const i = next++;
          try {
            out[i] = await fn(items[i], i);
          } catch (err) {
            if (!firstErr) firstErr = err;
            return;
          }
        }
      };
      await Promise.allSettled(Array.from({ length: Math.min(limit, items.length) }, worker));
      if (firstErr) throw firstErr;
      return out;
    };
    const pages = [];
    for (const [rels, work] of [[[...candidateSources].filter(isMarkdownPath), linksIn], [movedMap.size > 0 ? canvasFiles : [], boardOf]]) {
      const built = await runLimited(rels, 16, async (rel) => {
        const rawBuf = await readIfThere(rel);
        const page = rawBuf && work(rel, rawBuf);
        const old = originals.get(rel);
        if (old && rawBuf && contentRevision(rawBuf) === old.afterRev) {
          return { path: movedMap.get(rel) || rel, was: old.afterRev, text: old.beforeText, changes: page?.changes || (old.headingChanged ? 0 : 1), headingChanged: !!(page?.headingChanged || old.headingChanged), dirty: true, rel, work };
        }
        return page ? { ...page, rel, work } : null;
      });
      for (const p of built) if (p) pages.push(p);
    }
    // Chapters of your books and your days stand outside the notes: their links are read from the top. No note has this name.
    const lead = following('.beyond.md', () => {}), inOthers = (text, isOwn) => rewriteLinksInMarkdown(text, (link) => (link.target && isOwn(link.target) ? null : lead(link)));
    const beyond = updateLinks ? await pagesBeyond(archiveDir, inOthers) : [];
    for (const old of undoSnap?.beyond || []) {
      const planned = beyond.find(p => p.path === old.path);
      if (!planned) beyond.push({ path: old.path, was: old.afterRev, text: old.beforeText });
      else if (planned.was === old.afterRev) planned.text = old.beforeText;
    }
    const versions = isDir ? [] : await versionsBeside(root, fromPath, toPath);
    const selfPage = !isDir ? pages.find((p) => p.path === toPath && (p.dirty || p.changes > 0)) || null : null;
    const plan = { from: fromPath, to: toPath, isDir, versions, writes: pages.filter((p) => p.dirty || p.changes > 0).map((p) => ({ path: p.path, was: p.was, text: p.text })), beyond };
    const selfDone = await carry(archiveDir, plan, free, { selfPage });
    rekeyNotePath(archiveDir, fromPath, toPath);
    if (clientKey && !isDir) rememberClientKey(archiveDir, 'note', clientKey, { path: toPath });

    const updatedFiles = [];
    const writtenPaths = new Set();
    let headingUpdated = false;
    const skippedFiles = [];
    const snapNotes = [];
    if (selfDone) {
      if (selfDone.afterRev) {
        linkRevisions?.set(selfDone.path, { was: selfDone.was, rev: selfDone.afterRev });
        writtenPaths.add(selfDone.path);
        if (selfDone.changes > 0) updatedFiles.push({ path: selfDone.path, count: selfDone.changes });
        if (selfDone.headingChanged) headingUpdated = true;
        if (!undoSnap) snapNotes.push({ path: selfDone.path, beforeText: selfDone.beforeText, afterRev: selfDone.afterRev, ...(selfDone.headingChanged ? { headingChanged: true } : {}) });
      }
      if (selfDone.skipped) skippedFiles.push({ path: selfDone.path, reason: selfDone.skipped });
    }
    const toWritePages = pages.filter((planned) => !(selfDone && planned.path === toPath));
    let others;
    try {
      await runLimited(toWritePages, 8, async (planned) => {
        const file = safeResolve(root, planned.path);
        // Another program may write in it meanwhile: then its links are changed in what that one wrote. One that is written
        // in again and again keeps its links, for the move itself is done.
        try {
          await untilKept(async () => {
            const rawBuf = await readIfThere(planned.path);
            if (!rawBuf) return;
            const page = planned.was === contentRevision(rawBuf) ? planned : planned.work(planned.rel, rawBuf);
            if (page?.dirty || page?.changes > 0) {
              const beforeText = rawBuf.toString('utf8');
              await atomicWriteFile(file, page.text, 'utf8', { lastLook: () => holdsNow(file, beforeText) });
              const afterRev = contentRevision(page.text);
              linkRevisions?.set(page.path, { was: page.was, rev: afterRev });
              writtenPaths.add(page.path);
              if (page.changes > 0) updatedFiles.push({ path: page.path, count: page.changes });
              if (page.headingChanged) headingUpdated = true;
              if (!undoSnap) snapNotes.push({ path: page.path, beforeText, afterRev, ...(page.headingChanged ? { headingChanged: true } : {}) });
            }
            if (page?.skipped) skippedFiles.push({ path: page.path, reason: page.skipped });
          });
        } catch (err) {
          if (err?.statusCode !== 503) throw err;
          skippedFiles.push({ path: planned.path, reason: 'busy' });
        }
      });
      others = await relinkBeyond(archiveDir, beyond, inOthers);
    } catch (err) {
      // Every started worker has finished and no new one began. Keep the move journal on disk so the
      // next start finishes any remaining link rewrites once the disk or file is free again.
      await syncNoteIndex(archiveDir, { alreadyQueued: true }).catch(() => {});
      throw err;
    }
    const snapBeyond = !undoSnap
      ? beyond
          .filter((b) => others.updated.some((u) => u.path === b.path))
          .map((b) => ({ path: b.path, beforeText: b.before, afterRev: contentRevision(b.text) }))
      : [];
    await endMove(archiveDir);
    if (undoSnap) moveSnapshots.delete(undoId);
    const nextUndoId = !undoSnap ? keepMoveSnapshot({ archiveDir, from: fromPath, to: toPath, notes: snapNotes, beyond: snapBeyond }) : null;

    // Update index incrementally for single-note renames and small folder moves (avoids walking 10k+ files)
    const allUpdatedNotePaths = [...writtenPaths];
    if (movedMap.size + allUpdatedNotePaths.length <= 100) {
      const addedFolders = [];
      if (isDir) {
        addedFolders.push(toPath);
        for (const dest of movedMap.values()) {
          const d = path.posix.dirname(dest);
          if (d && d !== '.') addedFolders.push(d);
        }
      } else {
        const d = path.posix.dirname(toPath);
        if (d && d !== '.') addedFolders.push(d);
      }
      await applyMoveIndexUpdate(archiveDir, {
        deletedPaths: [...movedMap.keys()],
        updatedPaths: [...movedMap.values(), ...allUpdatedNotePaths],
        removedFolderPrefix: isDir ? fromPath : null,
        renamedFolderTo: isDir ? toPath : null,
        addedFolders,
      });
    } else {
      await syncNoteIndex(archiveDir, { alreadyQueued: true });
    }
    safeNotifyDataIndex(archiveDir, [
      ...movedMap.keys(),
      ...movedMap.values(),
      ...versions.flat(),
      ...allUpdatedNotePaths,
    ]);

    let movedNote = null;
    if (!isDir && isMarkdownPath(toPath)) {
      try {
        const destAbsNow = safeResolve(root, toPath);
        const [rawBuf, st] = await Promise.all([fsp.readFile(destAbsNow), fsp.stat(destAbsNow)]);
        const decoded = decodeStrictUtf8(rawBuf);
        if (decoded.ok) {
          movedNote = { path: toPath, content: decoded.text, mtimeMs: st.mtimeMs, rev: contentRevision(rawBuf) };
        }
      } catch { /* non-fatal: client falls back to GET /api/notes/file */ }
    }

    const atlasFollowed = isDir
      ? await followAtlasFolderRename(archiveDir, fromPath, toPath).catch(() => false)
      : false;
    await noteLocalFileMove(archiveDir, `memory/notes/${fromPath}`, `memory/notes/${toPath}`, {
      isFolder: isDir,
      extraMoves: versions.map(([f, t]) => [`memory/notes/${f}`, `memory/notes/${t}`]),
    }).catch(() => {});
    if (isDir) recordFolderMove(archiveDir, fromPath, toPath);

    return {
      moved: {
        from: fromPath,
        to: toPath,
        isDir,
        filesMoved: movedMap.size,
      },
      ...(movedNote ? { note: movedNote } : {}),
      updatedFiles,
      ...(headingUpdated ? { headingUpdated: true } : {}),
      ...(nextUndoId ? { undoId: nextUndoId } : {}),
      ...(atlasFollowed ? { atlasFollowed: true } : {}),
      ...(others.updated.length ? { updatedBeyond: others.updated } : {}), // chapters and days, by their paths in the archive
      ...(skippedFiles.length || others.skipped.length ? { skippedFiles: [...skippedFiles, ...others.skipped] } : {}),
    };
  };
  if (alreadyQueued) return run();
  await settleNotes(archiveDir);
  return enqueueWrite(archiveDir, run);
}

/** Moves many notes or folders in a single write-lock batch, returning per-item results and failures. */
export async function moveNotesBatch(archiveDir, rawItems, { updateLinks = true } = {}) {
  if (!Array.isArray(rawItems) || !rawItems.length) {
    throw httpError(400, 'At least one item to move is required.');
  }
  if (rawItems.length > 500) {
    throw httpError(400, 'Too many items in one move.');
  }
  for (const it of rawItems) {
    if (!it || typeof it.from !== 'string' || typeof it.to !== 'string') {
      throw httpError(400, 'Each item requires "from" and "to" paths.');
    }
  }
  await settleNotes(archiveDir);
  return enqueueWrite(archiveDir, async () => {
    const moved = [];
    const failed = [];
    for (const it of rawItems) {
      const linkRevisions = new Map();
      const undoId = typeof it.undoId === 'string' && it.undoId ? it.undoId : null;
      try {
        const res = await moveNoteOrFolder(archiveDir, it.from, it.to, {
          updateLinks,
          linkRevisions,
          undoId,
          alreadyQueued: true,
        });
        moved.push({ ...res, linkRevisions });
      } catch (err) {
        failed.push({
          from: it.from,
          to: it.to,
          status: err?.statusCode || 500,
          error: err?.message || 'Could not move.',
        });
      }
    }
    return { moved, failed };
  });
}

function trashManifestPath(archiveDir) {
  return safeResolve(archiveDir, 'trash', 'notes', 'manifest.jsonl');
}

/** Whether what a line of the list names lies in the folder of its own number. A line that does not say so stays in the list's file. */
async function isInTrash(archiveDir, entry) {
  if (typeof entry?.id !== 'string' || !/^tr-[a-z0-9-]+$/i.test(entry.id) || typeof entry.trashRelPath !== 'string') return false;
  const root = path.resolve(archiveDir, 'trash', 'notes'), at = path.resolve(root, entry.trashRelPath);
  return at.startsWith(path.join(root, entry.id) + path.sep) && (await standsIn(root, path.dirname(at))) && !(await pathStat(at))?.isSymbolicLink();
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
export async function trashPath(
  archiveDir,
  relPath,
  { expectedRev = null, expectedMtimeMs = null, onlyEmpty = false } = {}
) {
  const requestedPath = validateRelPath(relPath);
  let wantedRev = null;
  if (expectedRev !== null && expectedRev !== undefined) {
    if (typeof expectedRev !== 'string' || !expectedRev.trim()) {
      throw httpError(400, 'expectedRev must be a non-empty string.');
    }
    wantedRev = expectedRev.trim();
  }
  let checkMtime = false;
  let expectedMs = null;
  if (expectedMtimeMs !== null && expectedMtimeMs !== undefined) {
    expectedMs = Number(expectedMtimeMs);
    if (!Number.isFinite(expectedMs)) {
      throw httpError(400, 'expectedMtimeMs must be a finite number.');
    }
    checkMtime = true;
  }
  const guarded = Boolean(wantedRev || checkMtime || onlyEmpty);
  if (!guarded && (await pathStat(safeResolve(notesRootDir(archiveDir), requestedPath)))?.isDirectory()) await settleNotes(archiveDir);
  const out = await enqueueWrite(archiveDir, async () => {
    const root = notesRootDir(archiveDir);
    await assertNoSymlinkEscape(root, requestedPath);
    const normPath = await resolveCanonicalRelPath(root, requestedPath);
    if (!normPath) {
      throw httpError(404, 'Note or folder not found.');
    }
    const srcAbs = await assertNoSymlinkEscape(root, normPath);
    const st = await pathStat(srcAbs);
    if (!st) {
      throw httpError(404, 'Note or folder not found.');
    }

    const isDir = st.isDirectory();
    let existingBuf = null;
    if (guarded) {
      if (isDir) {
        throw httpError(409, 'This note changed somewhere else.');
      }
      existingBuf = await fsp.readFile(srcAbs);
      const existingDecoded = decodeStrictUtf8(existingBuf);
      const currentRev = contentRevision(existingBuf);
      const prevDiskMs = Math.round(st.mtimeMs);
      if (
        (wantedRev && wantedRev !== currentRev) ||
        (!wantedRev && checkMtime && Math.abs(prevDiskMs - expectedMs) > 5) ||
        (onlyEmpty && (!existingDecoded.ok || existingDecoded.text.trim()))
      ) {
        throw httpError(409, 'This note changed somewhere else.');
      }
    }
    if (!isDir && !existingBuf) {
      existingBuf = await fsp.readFile(srcAbs).catch(() => null);
    }
    const waitingCopies = !isDir && existingBuf
      ? await findIdenticalWaitingCopiesForFile(archiveDir, `memory/notes/${normPath}`, existingBuf, {
          seenNotes: knownIndexedNotePaths(archiveDir),
        }).catch(() => [])
      : [];
    const trashId = `tr-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const baseName = path.posix.basename(normPath);
    const trashRelPath = `${trashId}/${baseName}`;
    const destAbs = safeResolve(archiveDir, 'trash', 'notes', trashId, baseName);
    const was = rulesIn(await readPrivacyDoc(archiveDir), normPath, isDir); // another may take its name, and be opened, before it comes back
    const held = isDir
      ? await isFolderHeldArrived(archiveDir, normPath).catch(() => false)
      : await isFileHeldArrived(archiveDir, normPath).catch(() => false);
    await lookForYours(archiveDir, root); // another program may have written over it a moment ago
    const wentAt = nowIsoMs();

    const entry = {
      id: trashId,
      originalPath: normPath,
      trashRelPath,
      isDir,
      trashedAt: wentAt,
      rules: was, // also when agents could read it: what is allowed to another of its name is not allowed to it
      ...(held ? { held: true } : {}),
    };

    const entries = await readTrashEntries(archiveDir);
    entries.push(entry);
    // Listed before it goes: were the app to stop in between, nobody would find it in the trash.
    await writeTrashEntries(archiveDir, entries);
    try {
      await moveFileOrDirAtomic(srcAbs, destAbs);
    } catch (err) {
      await writeTrashEntries(archiveDir, entries.filter((e) => e !== entry)).catch(() => {});
      throw err;
    }
    wentTo(srcAbs);
    await takeAllowToTrash(archiveDir, normPath, isDir).catch(() => {});
    const movedCopyNoteRels = [];
    for (const copy of waitingCopies) {
      const movedCopy = await moveToTrash(archiveDir, copy.abs).catch(() => null);
      if (movedCopy) {
        wentTo(copy.abs);
        if (copy.rel.startsWith('memory/notes/')) {
          movedCopyNoteRels.push(copy.rel.slice('memory/notes/'.length));
        }
      }
    }

    if (isDir) {
      await syncNoteIndex(archiveDir, { alreadyQueued: true });
    } else {
      await removeIndexedPaths(archiveDir, [normPath, ...movedCopyNoteRels]);
    }
    await acknowledgeLocalFileChange(archiveDir, `memory/notes/${normPath}`, { prefix: isDir }).catch(() => {});
    safeNotifyDataIndex(archiveDir, isDir ? null : [normPath, ...movedCopyNoteRels]);

    return { trashed: entry, _purge: { path: normPath, isFolder: isDir } };
  });
  const { purgeNoteTracesInAsked } = await import('../team/asked.mjs');
  await purgeNoteTracesInAsked(archiveDir, out._purge).catch(() => {});
  return { trashed: out.trashed };
}

const IGNORABLE_OS_DIR_ENTRIES = new Set(['.ds_store', 'desktop.ini', 'thumbs.db']);

/**
 * Copy a note's bytes into Notes > Trash (`trash/notes/`) under the note's own name without
 * removing the live file, so it appears in Notes > Trash and can be restored later.
 */
export async function copyNoteToTrash(archiveDir, relPath, contentBuf) {
  const normPath = validateRelPath(relPath);
  return enqueueWrite(archiveDir, async () => {
    const trashId = `tr-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const baseName = path.posix.basename(normPath);
    const trashRelPath = `${trashId}/${baseName}`;
    const destAbs = safeResolve(archiveDir, 'trash', 'notes', trashId, baseName);
    const was = rulesIn(await readPrivacyDoc(archiveDir), normPath, false);
    const held = await isFileHeldArrived(archiveDir, normPath).catch(() => false);
    const entry = {
      id: trashId,
      originalPath: normPath,
      trashRelPath,
      isDir: false,
      trashedAt: new Date().toISOString(),
      rules: was,
      ...(held ? { held: true } : {}),
    };
    await atomicWriteFile(destAbs, contentBuf);
    const entries = await readTrashEntries(archiveDir);
    entries.push(entry);
    await writeTrashEntries(archiveDir, entries);
    return entry;
  });
}

/** What is in the trash, the last thrown away first: a note with its first words, a folder with the first of the notes in it. */
export async function listTrash(archiveDir) {
  const note = /\.(?:md|markdown|txt)$/i;
  const at = (e) => path.join(archiveDir, 'trash', 'notes', ...String(e.trashRelPath).split('/'));
  const entries = await readTrashEntries(archiveDir);
  // One that has not gone yet, or has come back already, is not in the trash; nor is what lies elsewhere.
  const there = await Promise.all(entries.map(async (e) => (await isInTrash(archiveDir, e)) && (await pathStat(at(e)))));
  const items = entries.filter((_, i) => there[i]).reverse();
  for (let i = 0; i < items.length; i += 24) {
    await Promise.all(items.slice(i, i + 24).map(async (e) => {
      if (e.isDir) e.holds = (await fsp.readdir(at(e)).catch(() => [])).filter((f) => note.test(f)).sort((a, b) => a.localeCompare(b)).slice(0, 8).map((f) => f.replace(note, ''));
      else if (note.test(e.trashRelPath)) Object.assign(e, await openingOf(at(e), archiveDir));
    }));
  }
  return { items };
}

/**
 * Restore a trashed note or folder back into `memory/notes/` without overwriting. When another has its name now, it
 * comes back beside that one ("Ideas 2"), as private as it was.
 */
export async function restoreTrash(archiveDir, trashId, { targetPath = null } = {}) {
  if (typeof trashId !== 'string' || !/^tr-[a-z0-9-]+$/i.test(trashId)) {
    throw httpError(400, 'Invalid trash id.');
  }
  if ((await readTrashEntries(archiveDir)).find((e) => e.id === trashId)?.isDir) await settleNotes(archiveDir);
  return enqueueWrite(archiveDir, async () => {
    const entries = await readTrashEntries(archiveDir);
    const idx = entries.findIndex((e) => e.id === trashId);
    if (idx === -1 || !(await isInTrash(archiveDir, entries[idx]))) {
      throw httpError(404, 'Trash item not found.');
    }

    const entry = entries[idx];
    const root = notesRootDir(archiveDir);
    let destRel = await canonicalizeExistingSegments(
      root,
      validateRelPath(targetPath || entry.originalPath),
      { includeFinal: false }
    );
    const srcAbs = safeResolve(archiveDir, 'trash', 'notes', ...entry.trashRelPath.split('/'));
    let destAbs = await assertNoSymlinkEscape(root, destRel);

    if (!(await pathStat(srcAbs))) {
      throw httpError(404, 'Trashed file is no longer on disk.');
    }
    const there = await pathStat(destAbs);
    let fillEmptyDir = false;
    let ignorableInDest = [];
    if (there) {
      if (entry.isDir && there.isDirectory()) {
        const kids = await fsp.readdir(destAbs).catch(() => null);
        if (Array.isArray(kids) && kids.every((k) => IGNORABLE_OS_DIR_ENTRIES.has(k.toLowerCase()))) {
          let allFiles = true;
          for (const k of kids) {
            const ks = await pathStat(path.join(destAbs, k));
            if (!ks || !ks.isFile()) { allFiles = false; break; }
          }
          if (allFiles) {
            fillEmptyDir = true;
            ignorableInDest = kids;
          }
        }
      }
      if (!fillEmptyDir) {
        if (targetPath) throw httpError(409, `Cannot restore: "${destRel}" already exists.`);
        const { dir, name, ext } = path.posix.parse(destRel);
        const [called, kind] = entry.isDir ? [name + ext, ''] : [name, ext];
        if (!entry.isDir && there.isFile() && (await fsp.readFile(srcAbs)).equals(await fsp.readFile(destAbs))) {
          throw httpError(409, `“${called}” is there already, word for word.`);
        }
        for (let n = 2; await pathStat(destAbs); n++) {
          destRel = path.posix.join(dir, `${called} ${n}${kind}`);
          destAbs = await assertNoSymlinkEscape(root, destRel);
        }
      }
    }
    let beforeRes = await closeAsBefore(archiveDir, entry.originalPath, destRel, entry.isDir, entry.rules || null, { trashedAt: entry.trashedAt });
    if (entry.rules) await comesBack(archiveDir, srcAbs, destRel, entry.isDir).catch(() => {});

    const newlyCreatedFolders = await missingAncestorFolders(root, destRel, entry.isDir);
    if (fillEmptyDir) {
      try {
        // The system's own files go to .trash, never deleted; one that will not move leaves the folder not empty.
        for (const k of ignorableInDest) {
          await moveToTrash(archiveDir, path.join(destAbs, k)).catch(() => {});
        }
        await fsp.rmdir(destAbs);
      } catch (rmErr) {
        if (rmErr && (rmErr.code === 'ENOTEMPTY' || rmErr.code === 'EEXIST')) {
          fillEmptyDir = false;
          const { dir, name, ext } = path.posix.parse(destRel);
          const called = name + ext;
          for (let n = 2; await pathStat(destAbs); n++) {
            destRel = path.posix.join(dir, `${called} ${n}`);
            destAbs = await assertNoSymlinkEscape(root, destRel);
          }
          beforeRes = await closeAsBefore(archiveDir, entry.originalPath, destRel, entry.isDir, entry.rules || null, { trashedAt: entry.trashedAt });
        } else {
          throw rmErr;
        }
      }
    }
    try {
      await moveFileOrDirAtomic(srcAbs, destAbs, () => {
        if (isThere(destAbs)) throw httpError(409, `Cannot restore: "${destRel}" already exists.`);
      });
    } catch (moveErr) {
      if (fillEmptyDir) await fsp.mkdir(destAbs).catch(() => {});
      throw moveErr;
    }
    const keepClosed = !entry.rules || Boolean(entry.rules.closed) || Boolean(entry.held) || Boolean(beforeRes?.withheld);
    if (!keepClosed) {
      if (!destRel.includes('/')) {
        await openIfNeededForApp(archiveDir, destRel, entry.isDir).catch(() => false);
      } else if (newlyCreatedFolders.length > 0 && !newlyCreatedFolders[0].includes('/')) {
        await openIfNeededForApp(archiveDir, newlyCreatedFolders[0], true).catch(() => false);
      }
    }
    if (entry.isDir) {
      const { folders: allFolders, files: allFiles } = await listNotePaths(archiveDir).catch(() => ({ folders: [], files: [] }));
      const subFolders = allFolders.filter((f) => f === destRel || f.startsWith(`${destRel}/`));
      const subFiles = allFiles.filter((f) => f.startsWith(`${destRel}/`));
      await noteOwnAppPaths(archiveDir, {
        folders: keepClosed ? newlyCreatedFolders : [...newlyCreatedFolders, destRel, ...subFolders],
        files: keepClosed ? [] : subFiles,
      }).catch(() => {});
    } else {
      await noteOwnAppPaths(archiveDir, {
        folders: newlyCreatedFolders,
        files: keepClosed ? [] : [destRel],
      }).catch(() => {});
    }
    // Clean empty wrapper dir `<archive>/trash/notes/<trashId>`
    await fsp.rmdir(safeResolve(archiveDir, 'trash', 'notes', trashId)).catch(() => {});

    entries.splice(idx, 1);
    await writeTrashEntries(archiveDir, entries);
    // Its earlier days are its own still, and not those of another one that had its name meanwhile.
    await getMachineHistoryTag(archiveDir).then((tag) => wasRenamed(archiveDir, tag, `memory/notes/${entry.originalPath}`, `memory/notes/${destRel}`, { away: entry.trashedAt })).catch(() => {});

    if (entry.isDir) {
      await syncNoteIndex(archiveDir, { alreadyQueued: true });
    } else {
      if (isMarkdownPath(destRel)) await began(archiveDir, destAbs, await fsp.readFile(destAbs, 'utf8').catch(() => null));
      await indexSingleFile(archiveDir, destRel, { reResolveAll: true });
    }
    safeNotifyDataIndex(archiveDir, entry.isDir ? null : [destRel]);

    return { restored: { id: trashId, path: destRel, isDir: entry.isDir } };
  });
}

export async function getBacklinks(archiveDir, relPath, { sync = false } = {}) {
  const normPath = validateRelPath(relPath);
  const { db } = await ensureNoteIndexReady(archiveDir, { force: Boolean(sync) });
  return { path: normPath, backlinks: queryBacklinks(db, normPath) };
}

export async function getOutgoingLinks(archiveDir, relPath, { sync = false } = {}) {
  const normPath = validateRelPath(relPath);
  const { db } = await ensureNoteIndexReady(archiveDir, { force: Boolean(sync) });
  return { path: normPath, links: queryOutgoingLinks(db, normPath) };
}

export async function resolveLink(archiveDir, rawTarget, fromPath = '', { sync = false } = {}) {
  const { db } = await ensureNoteIndexReady(archiveDir, { force: Boolean(sync) });
  const fromNorm = fromPath ? validateRelPath(fromPath) : '';

  const hashIdx = String(rawTarget || '').indexOf('#');
  const target = hashIdx === -1 ? String(rawTarget || '') : String(rawTarget).slice(0, hashIdx);
  const subpath = hashIdx === -1 ? '' : String(rawTarget).slice(hashIdx + 1);
  let heading = null;
  let blockId = null;
  if (subpath.startsWith('^')) blockId = subpath.slice(1) || null;
  else if (subpath) heading = subpath;

  const look = () => resolveLinkTarget(getCachedLookup(archiveDir, db), { target, heading, blockId, external: false }, fromNorm);
  const found = look();
  if (found.resolvedPath) return found;
  // It may be among the files that were written a moment ago and are not read yet.
  await ensureNoteIndexReady(archiveDir, { upToDate: true });
  return look();
}

/** Every file with its properties, tags and links, for the views of a base. made: also when each was made. said: also what its text says of itself, and its tasks. */
export async function listRows(archiveDir, { made = false, said = false } = {}) {
  const { db } = await ensureNoteIndexReady(archiveDir);
  const links = new Map();
  for (const l of db.prepare('SELECT source_path AS at, COALESCE(resolved_path, target_path_raw) AS leads, kind FROM links ORDER BY source_path, link_start').all()) {
    if (!l.leads) continue;
    if (!links.has(l.at)) links.set(l.at, { links: new Set(), embeds: new Set() });
    links.get(l.at)[l.kind.includes('embed') ? 'embeds' : 'links'].add(l.leads);
  }
  const rows = db.prepare('SELECT path, size, mtime_ms, tags_json, frontmatter_json FROM files ORDER BY path').all().map((r) => ({
    path: r.path, size: r.size, mtime: r.mtime_ms, tags: JSON.parse(r.tags_json || '[]'), props: JSON.parse(r.frontmatter_json || '{}'),
    links: [...(links.get(r.path)?.links || [])], embeds: [...(links.get(r.path)?.embeds || [])],
  }));
  if (said) {
    const at = new Map(rows.map((r) => [r.path, r]));
    for (const t of db.prepare('SELECT source_path AS at, line, status, done, text FROM tasks ORDER BY source_path, line').all()) (at.get(t.at).tasks ||= []).push({ line: t.line, status: t.status, done: !!t.done, text: t.text });
    for (const n of db.prepare("SELECT path, coalesce(said, body) AS text FROM notes_fts WHERE instr(body, '::')").iterate()) {
      const fields = /\.md$/i.test(n.path) && fieldsIn(n.text);
      if (fields) at.get(n.path).fields = fields;
    }
  }
  if (made) {
    const root = notesRootDir(archiveDir);
    for (let i = 0; i < rows.length; i += 64) await Promise.all(rows.slice(i, i + 64).map(async (r) => { const st = await pathStat(path.join(root, r.path)); if (st) r.ctime = Math.round(st.birthtimeMs || st.mtimeMs); }));
  }
  return { rows };
}

export async function listTags(archiveDir, { sync = false } = {}) {
  const { db } = await ensureNoteIndexReady(archiveDir, { force: Boolean(sync) });
  const rows = db.prepare(`
    SELECT MIN(tag) AS tag, tag_lower AS tagLower, COUNT(DISTINCT source_path) AS count
    FROM tags
    GROUP BY tag_lower
    ORDER BY count DESC, tag ASC
  `).all();
  return { tags: rows };
}

export async function listTasks(archiveDir, { status = 'all', folder = '', tag = null, sync = false } = {}) {
  const folderNorm = validateRelPath(folder, { allowEmpty: true });
  const { db } = await ensureNoteIndexReady(archiveDir, { force: Boolean(sync) });

  const where = [];
  const params = [];
  if (status === 'open') {
    where.push('t.done = 0');
  } else if (status === 'done') {
    where.push('t.done = 1');
  }
  if (folderNorm) {
    where.push("(f.folder = ? OR f.folder LIKE ? ESCAPE '\\')");
    params.push(folderNorm, `${escapeSqlLike(folderNorm)}/%`);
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
  const { db } = await ensureNoteIndexReady(archiveDir, { force: Boolean(opts.sync) });
  const folder = opts.folder ? validateRelPath(opts.folder, { allowEmpty: true }) : null;
  const rawResults = querySearchNotes(db, query, { ...opts, folder });
  const results = [];
  const isWaitingCopy = createWaitingCopyChecker(archiveDir);
  for (const r of rawResults) {
    if (await isWaitingCopy(`memory/notes/${r.path}`, { checkSiblings: true })) continue;
    results.push(r);
  }
  return { query: String(query || ''), results };
}

export async function getUnresolvedLinks(archiveDir, opts = {}) {
  const { db } = await ensureNoteIndexReady(archiveDir, { force: Boolean(opts.sync) });
  const folder = opts.folder ? validateRelPath(opts.folder, { allowEmpty: true }) : null;
  return { links: queryUnresolvedLinks(db, { ...opts, folder }) };
}

export { readJsonIfExists };

// All the notes have one journal. The first goes first and returns last, just
// as a single note does when it takes its other versions along.
export async function moveTogether(archiveDir, prepare) {
  await settleNotes(archiveDir);
  return enqueueWrite(archiveDir, async () => {
    await finishMove(archiveDir, { letGo: true });
    const root = notesRootDir(archiveDir), { moves, filing } = await prepare();
    const { step } = filing, made = new Set(step.created), seen = new Set(), checked = new Set();
    // Before movedInApp records where private names went, and again under the rules lock.
    const access = agentAccess(await readPrivacyDoc(archiveDir));
    if (moves.some(m => !access(m.from).allowed || !access(m.to).allowed)) throw httpError(409, 'One of these notes is closed.');
    const stale = () => httpError(409, 'The notes have changed. Open Put away again.');
    for (const { from, to, rev } of moves) {
      if (seen.has(from) || !isMarkdownPath(from) || validateRelPath(from) !== from || validateRelPath(to) !== to ||
          path.posix.basename(from) !== path.posix.basename(to)) throw stale();
      seen.add(from);
      const src = await assertNoSymlinkEscape(root, from), dest = await assertNoSymlinkEscape(root, to);
      await assertGoodNewSegments(root, to, path.posix.basename(from));
      const st = await fsp.lstat(src).catch(() => null);
      if (!st?.isFile() || (!step.back && Math.round(st.mtimeMs) + '/' + st.size !== rev) || isThere(dest)) throw stale();
      const folder = path.posix.dirname(to);
      if (!checked.has(folder)) {
        checked.add(folder);
        const dir = await fsp.lstat(path.dirname(dest)).catch(e => { if (e.code !== 'ENOENT') throw e; });
        if (made.has(folder) ? dir : !dir?.isDirectory()) throw stale();
      }
    }
    const [first, ...others] = moves;
    await carry(archiveDir, { from: first.from, to: first.to, isDir: false, versions: others.map(m => [m.from, m.to]), writes: [], filing });
    await signFiling(archiveDir, filing);
    const removed = [];
    if (step.back) for (const folder of made) {
      if (moves.some(m => path.posix.dirname(m.from) === folder)) {
        await fsp.rmdir(safeResolve(root, folder)).then(() => removed.push(folder), () => {});
      }
    }
    await endMove(archiveDir);
    await indexFiling(archiveDir, moves, removed);
    safeNotifyDataIndex(archiveDir, moves.flatMap(m => [m.from, m.to]));
    return moves;
  });
}

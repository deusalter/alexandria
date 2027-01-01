import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  safeResolve,
  ensureDir,
  atomicWriteJson,
  readJsonIfExists,
  todayIso,
  wordCount,
} from '../fs-atomic.mjs';
import { FIRST, numberingOf } from '../manuscripts/chapter-numbers.mjs';
import { ONLY_CHAPTERS, ONLY_STRUCTURE } from './chapter-names.mjs';
import { besideChapters, booksInParts, holdsBooks, isAside, isExplicitChapterName, isSeveralFolder } from './novel-folders.mjs';
import { byFolder, longformOf, notListed } from './longform.mjs';
import { parseMarkdown } from './markdown.mjs';
import { addSkills } from './skill-notes.mjs';
import { placeAmongNotes } from './safe-names.mjs';
import { homesOf, movedFolder, whereTheyWere } from './chapters-moved.mjs';
import {
  classifyExtension,
  notesRootDir,
} from './index-db.mjs';
import { templateFileName } from './templates.mjs';
import { agesOf } from './vault-look.mjs';
import { byFormat, daysNamed } from '../../ui/js/mind/day-names.js';
import { onlyDate } from '../../ui/js/mind/dates.js';

const MANIFEST_REL = ['imports', 'obsidian.json'];
const JOURNAL_REL = ['imports', 'obsidian-journal.jsonl'];
export const MAX_SAVED_REPORTS = 50;
export const READ_CONCURRENCY = 32;
export const COPY_CONCURRENCY = 16;
export const STREAM_THRESHOLD_BYTES = 16 * 1024 * 1024;
export const MAX_TEXT_IMPORT_BYTES = 128 * 1024 * 1024;
export const NON_FILE_HASH_SENTINEL = '__NON_FILE__';

const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

const BLOCKED_EXTS = new Set([
  '.exe', '.dll', '.so', '.dylib', '.app', '.msi', '.dmg',
  '.bat', '.cmd', '.sh', '.ps1', '.vbs',
  '.js', '.mjs', '.cjs', '.ts', '.py', '.rb', '.jar', '.class', '.pyc',
  '.zip', '.tar', '.gz', '.7z', '.rar',
  '.tmp', '.bak', '.swp', '.lock',
]);

const BLOCKED_EXACT_NAMES = new Set(['thumbs.db', 'desktop.ini']);

export const NOTE_EXTS = new Set(['.md', '.markdown', '.txt']);
export const MARKDOWN_EXTS = new Set(['.md', '.markdown']);
export const SOURCE_DOC_EXTS = new Set(['.epub', '.pdf', '.docx', '.doc', '.md', '.markdown', '.txt', '.html', '.htm']);
const SOURCE_BINARY_EXTS = new Set(['.pdf', '.epub', '.docx', '.doc']);

const VALID_ACTIONS = new Set(['notes', 'daybook', 'manuscript', 'sources', 'templates', 'exclude']);

const DAYBOOK_FOLDER_RE = /^(?:daily|daybook|journal|journals|diary|diaries|daily[-_\s]?notes)$/i;
const MANUSCRIPT_FOLDER_RE = /^(?:manuscripts?|novels?|drafts?|chapters?|fiction|thesis|dissertation|book)$/i;
const WORK_PARENT_RE = /^(?:my\s+)?(?:novels?|manuscripts?|fiction|books?|works|writing|writings|stories)$/i;
const REPORT_WORD_RE = /\b(?:audit|report|review|analysis|critique|summary|check|brief|memo|spec|meeting|session|eval(?:uation)?|feedback|assessment|pacing|continuity|outline|plan|notes?|draft|round|pass|log)\b/i;
const VERSION_MARKER_RE = /(?:^|[\s._(-])(?:v\d+|ver(?:sion)?[\s._-]*\d+|draft[\s._-]*\d+|rev(?:ision)?[\s._-]*\d+|copy[\s._-]*\d*|final[\s._-]*\d*|edited|backup|old|alt)(?:$|[\s._)-])/i;
const PLAIN_CHAPTER_STEM_RE = /^(?:(?:(?:\d{1,3}[\s._-]+)?(?:ch(?:apter)?|part|scene|act|canto|letter)[\s._-]*)?(?:\d{1,3}|[ivxl]+)|(?:\d{1,3}|[ivxl]+)[\s._-]+(?:ch(?:apter)?|part|scene|act|canto|letter))$/i;
const SOURCES_FOLDER_RE = /^(?:sources?|references?|bibliography|bib|books?|library|readings?|papers?|articles?|clippings?|pdfs?)$/i;

/** Folders of what you read: a "Novels" or "Essays" in one holds notes about other people's books, not drafts of yours. */
const READING_FOLDER_RE = /^(?:readings?|reading notes|read|books|library|sources|references|research|clippings)$/i;
/** And here the notes on them lie, one for each book, when they are written as notes are. */
const BOOK_NOTES_FOLDER_RE = /^(?:books?|library|readings?)$/i;
const FIRST_LINE_LINK_RE = /^(?:<https?:\/\/\S+>|https?:\/\/\S+|\[[^\]]*\]\(https?:\/\/[^)\s]+\))$/i;
const A_TEXT = 3000; // words: longer than this on the average, they are the texts themselves

function namesSource(text, frontMatter) {
  const data = frontMatter?.data;
  if (data && typeof data === 'object') {
    for (const [k, v] of Object.entries(data)) {
      if (/^(?:source|url)$/i.test(k) && String(v ?? '').trim()) return true;
    }
  }
  const body = String(text || '').slice(frontMatter?.bodyOffset || 0);
  const firstLine = body.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
  return FIRST_LINE_LINK_RE.test(firstLine);
}
const unnumbered = (name) => name.replace(/^\d+(?:\.\d+)?[\s._-]+/, ''); // "40 Reading" is Reading
const DATED_FILENAME_RE = /^(\d{4}-\d{2}-\d{2})(?:[\s._-].*)?$/;
export const ANY_DATE_IN_NAME_RE = /(\d{4}-\d{2}-\d{2})/;
const NUMBERED_CHAPTER_RE = /^(?:(?:ch(?:apter)?|part|section|act|scene|canto|letter)[\s._-]*)?(\d{1,3})(?:[\s._-]+.*)?$/i;
const ROMAN_CHAPTER_RE = /^(?:ch(?:apter)?|part|act|canto|book|section)[\s._-]+([ivxlcdm]+)(?:[\s._-]+.*)?$/i;



export function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

export function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function sha256FileStream(absPath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(absPath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

export function decodeStrictUtf8(buf) {
  try {
    return { ok: true, text: STRICT_UTF8.decode(buf) };
  } catch {
    return { ok: false, text: null };
  }
}

export function isValidIsoDate(str) {
  if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const [y, m, d] = str.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function parseIsoDateCandidate(raw) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  if (m && isValidIsoDate(m[1])) return m[1];
  return null;
}

export function mtimeToIsoDate(mtimeMs) {
  const d = new Date(Number.isFinite(mtimeMs) ? mtimeMs : Date.now());
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function romanToInt(roman) {
  if (!roman || typeof roman !== 'string') return null;
  const s = roman.toUpperCase().trim();
  if (!/^[IVXLCDM]+$/.test(s)) return null;
  const map = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const cur = map[s[i]];
    const next = map[s[i + 1]] || 0;
    if (cur < next) total -= cur;
    else total += cur;
  }
  return total > 0 && total < 1000 ? total : null;
}

export function naturalCompare(a, b) {
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

function normalizePosixFolder(raw) {
  if (raw === null || raw === undefined) return '';
  const s = String(raw).replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''); // spaces around a name are part of it: what you chose is for that folder
  if (!s.trim() || s === '.') return '';
  const parts = s.split('/');
  for (const seg of parts) {
    if (!seg || seg === '.' || seg === '..' || seg.includes('\0')) {
      throw httpError(400, `Invalid folder path "${raw}".`);
    }
  }
  return parts.join('/');
}

export function yamlScalar(value) {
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

function canonicalFsPath(p) {
  const resolved = path.resolve(p);
  return process.platform === 'win32' || process.platform === 'darwin'
    ? resolved.toLowerCase()
    : resolved;
}

function isSameOrInside(parentPath, childPath) {
  const p = canonicalFsPath(parentPath);
  const c = canonicalFsPath(childPath);
  if (p === c) return true;
  const rel = path.relative(p, c);
  return (
    rel !== '' &&
    rel !== '..' &&
    !rel.startsWith(`..${path.sep}`) &&
    !rel.startsWith('../') &&
    !path.isAbsolute(rel)
  );
}

async function resolveRealOrAbs(p) {
  const abs = path.resolve(p);
  try {
    return await fsp.realpath(abs);
  } catch {
    return abs;
  }
}

export async function mapConcurrent(items, limit, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const cur = idx++;
      results[cur] = await fn(items[cur], cur);
    }
  }
  const count = Math.min(limit, items.length);
  if (count === 0) return results;
  await Promise.all(Array.from({ length: count }, worker));
  return results;
}

export function formatImportFileError(err) {
  const code = err && typeof err === 'object' ? err.code : null;
  if (code === 'EBUSY') return 'Could not read this file because another program has it open.';
  if (code === 'EACCES' || code === 'EPERM') return 'Could not read this file (permission denied).';
  if (code === 'ENOENT') return 'File could not be found.';
  if (code === 'EISDIR') return 'Expected a file, but found a folder.';
  if (code === 'ENOTDIR') return 'A file already has the name of a parent folder.';
  if (code === 'ERR_FS_FILE_TOO_LARGE') return 'File is too large to read in memory.';
  if (code === 'ENOSPC') return 'Not enough free disk space.';
  if (code === 'EMFILE' || code === 'ENFILE') return 'Too many files are open at once.';
  if (err && typeof err === 'object' && (err.syscall || err.path)) {
    return code ? `Could not read this file (${code}).` : 'Could not read this file.';
  }
  const msg = err && typeof err === 'object' && typeof err.message === 'string' ? err.message : String(err || '');
  return msg || 'Could not read this file.';
}

export async function statIfExists(absPath) {
  try {
    return await fsp.lstat(absPath);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return null;
    throw err;
  }
}

export async function hashFileIfExists(absPath) {
  let st;
  try {
    st = await fsp.lstat(absPath);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return null;
    throw err;
  }
  if (!st.isFile()) return NON_FILE_HASH_SENTINEL;
  if (st.size > STREAM_THRESHOLD_BYTES) {
    return sha256FileStream(absPath);
  }
  const buf = await fsp.readFile(absPath);
  return sha256(buf);
}

/**
 * Check whether any parent segment of `relPath` inside `rootDir` already exists
 * as a non-directory (e.g. a regular file with the same name as a vault folder).
 * Returns the POSIX relative path of the first blocking ancestor, or `null`.
 */
export async function findBlockingFileAncestor(rootDir, relPath) {
  const parts = String(relPath || '').split('/').filter(Boolean);
  if (parts.length <= 1) return null;
  for (let i = 0; i < parts.length - 1; i++) {
    const segAbs = safeResolve(rootDir, ...parts.slice(0, i + 1));
    const st = await statIfExists(segAbs);
    if (!st) return null;
    if (!st.isDirectory()) return parts.slice(0, i + 1).join('/');
  }
  return null;
}

/**
 * Validate `vaultPath` strictly (read-only): must exist, be a directory, and
 * must not be equal to, inside, or an ancestor of `archiveDir`.
 */
export async function validateObsidianVaultPath(archiveDir, vaultPath) {
  if (typeof vaultPath !== 'string' || !vaultPath.trim()) {
    throw httpError(400, 'Vault path is required.');
  }
  if (vaultPath.includes('\0')) {
    throw httpError(400, 'Vault path is invalid.');
  }

  const resolvedVault = path.resolve(vaultPath.trim());
  let st;
  try {
    st = await fsp.stat(resolvedVault);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
      throw httpError(400, 'Vault folder does not exist.');
    }
    throw httpError(400, `Cannot read vault folder: ${err?.message || err}`);
  }
  if (!st.isDirectory()) {
    throw httpError(400, 'Vault path must be a folder.');
  }

  const realVault = await resolveRealOrAbs(resolvedVault);
  const resolvedArchive = path.resolve(archiveDir);
  const realArchive = await resolveRealOrAbs(resolvedArchive);

  if (
    isSameOrInside(resolvedArchive, resolvedVault) ||
    isSameOrInside(resolvedVault, resolvedArchive) ||
    isSameOrInside(realArchive, realVault) ||
    isSameOrInside(realVault, realArchive)
  ) {
    throw httpError(400, 'Vault path cannot be inside the Alexandria archive or contain it.');
  }

  return {
    vaultPath: resolvedVault,
    vaultKey: canonicalFsPath(realVault),
  };
}

/**
 * Validate optional `folders` array passed to `importObsidianVault`.
 */
export function validateFolderChoices(folders) {
  if (folders === undefined || folders === null) return [];
  if (!Array.isArray(folders)) {
    throw httpError(400, '"folders" must be an array.');
  }
  const out = [];
  for (const raw of folders) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw httpError(400, 'Each folder choice must be an object.');
    }
    const folderPath = normalizePosixFolder(raw.path ?? '');
    let action = undefined;
    if (raw.action !== undefined && raw.action !== null) {
      if (typeof raw.action !== 'string' || !VALID_ACTIONS.has(raw.action)) {
        throw httpError(
          400,
          `Invalid action "${raw.action}" for folder "${folderPath || '/'}".`
        );
      }
      action = raw.action;
    }
    let allowAgents = undefined;
    if (raw.allowAgents !== undefined && raw.allowAgents !== null) {
      if (typeof raw.allowAgents !== 'boolean') {
        throw httpError(400, `"allowAgents" for folder "${folderPath || '/'}" must be a boolean.`);
      }
      allowAgents = raw.allowAgents;
    }
    const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : null;
    const chapterOrder = Array.isArray(raw.chapterOrder)
      ? raw.chapterOrder.map((x) => String(x || '').replace(/\\/g, '/').trim()).filter(Boolean)
      : null;

    out.push({
      path: folderPath,
      action,
      allowAgents,
      title,
      chapterOrder,
    });
  }
  return out;
}

// ---------- Default skip rules & strictly read-only vault walk ----------

function classifySkippedEntry(name, isDir, isSymlink) {
  if (isSymlink) {
    return 'Symbolic link or junction (not followed)';
  }
  const lower = name.toLowerCase();

  if (name.startsWith('.')) {
    if (lower === '.obsidian') return 'Obsidian configuration folder';
    if (lower === '.git') return 'Git repository folder';
    if (lower === '.trash') return 'Obsidian trash folder';
    if (lower.startsWith('.~lock.')) return 'Editor lock file';
    if (lower === '.ds_store' || lower === '.stfolder') return 'System or sync metadata';
    return isDir ? 'Hidden folder' : 'Hidden file';
  }

  if (isDir) {
    if (lower.endsWith('.app')) return 'Application bundle';
    return null;
  }

  if (BLOCKED_EXACT_NAMES.has(lower)) {
    return 'System metadata file';
  }
  if (name.startsWith('~$')) {
    return 'Office temporary lock file';
  }

  const ext = path.posix.extname(lower);
  if (ext && BLOCKED_EXTS.has(ext)) {
    if (['.tmp', '.bak', '.swp', '.lock'].includes(ext)) return `Temporary or lock file (${ext})`;
    if (['.zip', '.tar', '.gz', '.7z', '.rar'].includes(ext)) return `Archive file (${ext})`;
    return `Program or script file (${ext})`;
  }

  return null;
}

/**
 * Strictly READ-ONLY recursive walk of `vaultPath`.
 * Uses `lstat` on every entry so symlinks and Windows NTFS junctions are never followed.
 */
export async function walkVaultReadOnly(vaultPath) {
  const files = [];
  const folders = new Set(); // non-empty or discovered directories (POSIX rel paths, excluding '')
  const skipped = [], roots = [];

  async function walk(absDir, relPrefix) {
    let entries;
    try {
      entries = await fsp.readdir(absDir, { withFileTypes: true });
    } catch (err) {
      skipped.push({
        path: relPrefix || '.',
        why: `Unreadable folder (${err?.code || err?.message || 'error'})`,
      });
      return;
    }

    entries.sort((a, b) => naturalCompare(a.name, b.name));

    for (const entry of entries) {
      const name = entry.name;
      const absChild = path.join(absDir, name);
      const relChild = relPrefix ? `${relPrefix}/${name}` : name;

      let st;
      try {
        st = await fsp.lstat(absChild);
      } catch (err) {
        skipped.push({
          path: relChild,
          why: `Unreadable entry (${err?.code || err?.message || 'error'})`,
        });
        continue;
      }

      const isSymlink = entry.isSymbolicLink() || st.isSymbolicLink();
      const isDir = !isSymlink && st.isDirectory();
      if (isDir && ['.agents', '.claude', 'skills'].includes(name)) {
        const provider = name === 'skills' ? '' : name === '.agents' ? 'Agents' : 'Claude';
        roots.push({ at: provider ? path.join(absChild, 'skills') : absChild, from: provider ? relChild + '/skills' : relChild,
          into: relPrefix ? relPrefix + '/skills' : 'skills', provider });
      }
      const skipWhy = classifySkippedEntry(name, isDir, isSymlink);
      if (skipWhy) {
        skipped.push({ path: relChild, why: skipWhy });
        continue;
      }

      if (isDir) {
        folders.add(relChild);
        await walk(absChild, relChild);
      } else if (st.isFile()) {
        const ext = path.posix.extname(name).toLowerCase();
        const stem = ext ? name.slice(0, -ext.length) : name;
        files.push({
          relPath: relChild,
          absPath: absChild,
          folder: relPrefix,
          name,
          stem,
          ext,
          size: st.size,
          mtimeMs: Math.round(st.mtimeMs),
          bornMs: Math.round(st.birthtimeMs || 0),
          isNote: NOTE_EXTS.has(ext),
          isMarkdown: MARKDOWN_EXTS.has(ext),
          kind: classifyExtension(ext),
        });
      } else {
        skipped.push({ path: relChild, why: 'Special filesystem entry' });
      }
    }
  }

  await walk(vaultPath, '');
  if (roots.length) await addSkills(roots, files, folders, skipped, classifySkippedEntry);
  return { files, folders: [...folders].sort(naturalCompare), skipped };
}

// ---------- Manifest (`<archive>/imports/obsidian.json`) ----------

const journalStates = new Map();

function getJournalState(archiveDir) {
  const key = path.resolve(archiveDir);
  let state = journalStates.get(key);
  if (!state) {
    state = { pendingLines: [], waiters: [], flushing: null, dirEnsured: false };
    journalStates.set(key, state);
  }
  return { key, state };
}

async function flushJournalState(archiveDir, state) {
  const journalPath = safeResolve(archiveDir, ...JOURNAL_REL);
  try {
    while (state.pendingLines.length > 0) {
      const lines = state.pendingLines.splice(0, state.pendingLines.length);
      const waiters = state.waiters.splice(0, state.waiters.length);
      try {
        if (!state.dirEnsured) {
          await ensureDir(path.dirname(journalPath));
          state.dirEnsured = true;
        }
        await fsp.appendFile(journalPath, lines.join(''), 'utf8');
        for (const w of waiters) w.resolve();
      } catch (err) {
        state.dirEnsured = false;
        for (const w of waiters) w.reject(err);
      }
    }
  } finally {
    state.flushing = null;
  }
}

export function appendManifestJournal(archiveDir, record) {
  const { state } = getJournalState(archiveDir);
  const line = JSON.stringify(record) + '\n';
  return new Promise((resolve, reject) => {
    state.pendingLines.push(line);
    state.waiters.push({ resolve, reject });
    if (!state.flushing) {
      state.flushing = flushJournalState(archiveDir, state);
    }
  });
}

export async function clearManifestJournal(archiveDir) {
  const { key, state } = getJournalState(archiveDir);
  while (state.flushing) {
    await state.flushing.catch(() => {});
  }
  state.dirEnsured = false;
  journalStates.delete(key);
  const journalPath = safeResolve(archiveDir, ...JOURNAL_REL);
  await fsp.rm(journalPath, { force: true }).catch(() => {});
}

/**
 * Note one imported file in its vault's record. A file's record is replaced when it is imported again, so
 * the entries that got their date from the file's time are also kept in `datesFromFiles`
 * (path in the archive -> that date) until the file says its own date.
 */
export function recordImportedFile(vaultEntry, relPath, entry) {
  const keep = (rel, date) => {
    if (!rel || !date) return;
    if (!vaultEntry.datesFromFiles || typeof vaultEntry.datesFromFiles !== 'object') vaultEntry.datesFromFiles = {};
    vaultEntry.datesFromFiles[rel] = date;
  };
  for (const e of [vaultEntry.files[relPath], entry]) {
    if (!e) continue;
    keep(e.destRelPath, e.dateFromFile);
    keep(e.lastConflictCopy, e.copyDateFromFile);
  }
  if (entry.action === 'daybook' && !entry.dateFromFile && vaultEntry.datesFromFiles) {
    delete vaultEntry.datesFromFiles[entry.destRelPath];
  }
  vaultEntry.files[relPath] = entry;
}

/** Chapters that have other names in the vault by now: `files` and `folders` say what is known under each name, null for nothing. */
export function recordMoved(vaultEntry, { files, folders }) {
  for (const [now, said] of [[vaultEntry.files, files], [vaultEntry.manuscriptsByFolder, folders]]) {
    for (const [name, what] of Object.entries(said || {})) {
      if (what) now[name] = what;
      else delete now[name];
    }
  }
}

export async function readManifest(archiveDir) {
  const filePath = safeResolve(archiveDir, ...MANIFEST_REL);
  let raw;
  try {
    raw = await readJsonIfExists(filePath, null);
  } catch (err) {
    if (err instanceof SyntaxError) {
      throw httpError(400, 'Saved Obsidian import record (imports/obsidian.json) is damaged and could not be read.');
    }
    throw err;
  }
  const manifest = !raw || typeof raw !== 'object'
    ? { version: 1, updated: null, vaults: {}, reports: [] }
    : {
        version: 1,
        updated: typeof raw.updated === 'string' ? raw.updated : null,
        vaults: raw.vaults && typeof raw.vaults === 'object' && !Array.isArray(raw.vaults) ? raw.vaults : {},
        reports: Array.isArray(raw.reports) ? raw.reports : [],
      };

  // Replay any uncompacted crash-recovery journal entries (ignores a partial last line if killed mid-write)
  const journalPath = safeResolve(archiveDir, ...JOURNAL_REL);
  let journalRaw = null;
  try {
    journalRaw = await fsp.readFile(journalPath, 'utf8');
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }
  if (journalRaw) {
    for (const line of journalRaw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let rec;
      try {
        rec = JSON.parse(trimmed);
      } catch {
        continue; // Ignore truncated trailing line from an interrupted write
      }
      if (!rec || typeof rec !== 'object' || typeof rec.vaultKey !== 'string') continue;
      if (!manifest.vaults[rec.vaultKey] || typeof manifest.vaults[rec.vaultKey] !== 'object') {
        manifest.vaults[rec.vaultKey] = {
          vaultPath: rec.vaultPath || '',
          lastImportAt: null,
          folderConfigs: [],
          files: {},
          manuscriptsByFolder: {},
        };
      }
      const ve = manifest.vaults[rec.vaultKey];
      if (!ve.files || typeof ve.files !== 'object') ve.files = {};
      if (!ve.manuscriptsByFolder || typeof ve.manuscriptsByFolder !== 'object') ve.manuscriptsByFolder = {};

      if (rec.type === 'file' && typeof rec.relPath === 'string' && rec.entry && typeof rec.entry === 'object') {
        recordImportedFile(ve, rec.relPath, rec.entry);
      } else if (rec.type === 'moved') {
        recordMoved(ve, rec);
      } else if (rec.type === 'manuscript' && typeof rec.folder === 'string' && typeof rec.msId === 'string') {
        ve.manuscriptsByFolder[rec.folder] = rec.msId;
      } else if (rec.type === 'vaultMeta') {
        if (typeof rec.vaultPath === 'string') ve.vaultPath = rec.vaultPath;
        if (Array.isArray(rec.folderConfigs)) ve.folderConfigs = rec.folderConfigs;
        if (rec.closedToCome === true) ve.closedToCome = true;
      }
    }
  }

  return manifest;
}

export async function writeManifest(archiveDir, manifest) {
  const filePath = safeResolve(archiveDir, ...MANIFEST_REL);
  const next = {
    version: 1,
    updated: new Date().toISOString(),
    vaults: manifest.vaults || {},
    reports: Array.isArray(manifest.reports) ? manifest.reports.slice(0, MAX_SAVED_REPORTS) : [],
  };
  await atomicWriteJson(filePath, next);
}

/** The record of a chapter, whose id and number are those of this numbering of its draft. */
export function asChapter({ numbering: _, ...rec }, numbering) {
  return { ...rec, ...(numbering && numbering !== FIRST ? { numbering } : {}) };
}

/**
 * Remove Obsidian manifest entries whose archive files were actually removed by
 * a whole-archive history restore so a later re-import brings those missing files
 * back, while keeping records for files that still exist (even if rewritten).
 * A chapter that is there under another name and number again keeps its record too:
 * `moved` has `{ path, becomes: { path, id, n, numbering } }` for each.
 */
export async function pruneObsidianManifestPaths(archiveDir, removedRelPaths, moved = []) {
  if (!Array.isArray(removedRelPaths) || removedRelPaths.length === 0) return { pruned: 0 };
  const manifestPath = safeResolve(archiveDir, ...MANIFEST_REL);
  const journalPath = safeResolve(archiveDir, ...JOURNAL_REL);
  if (!(await statIfExists(manifestPath)) && !(await statIfExists(journalPath))) {
    return { pruned: 0 };
  }

  let manifest;
  try {
    manifest = await readManifest(archiveDir);
  } catch {
    return { pruned: 0 };
  }

  const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin';
  const normKey = (rel) => {
    const clean = String(rel || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').normalize('NFC');
    return caseInsensitive ? clean.toLowerCase() : clean;
  };
  const removed = new Set(removedRelPaths.map(normKey).filter(Boolean));
  const became = new Map(moved.filter((x) => x?.becomes).map((x) => [normKey(x.path), x.becomes]));
  if (removed.size === 0) return { pruned: 0 };

  const isGoneOnDisk = async (rel) => {
    if (!rel) return false;
    const parts = String(rel).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
    if (parts.length === 0) return false;
    try {
      return !(await statIfExists(safeResolve(archiveDir, ...parts)));
    } catch {
      return false;
    }
  };

  let pruned = 0;
  let changed = false;

  for (const ve of Object.values(manifest.vaults || {})) {
    if (!ve || typeof ve !== 'object') continue;
    if (ve.files && typeof ve.files === 'object') {
      for (const [relPath, rec] of Object.entries(ve.files)) {
        if (!rec || typeof rec !== 'object') continue;
        const destHit = rec.destRelPath && removed.has(normKey(rec.destRelPath)) && (await isGoneOnDisk(rec.destRelPath));
        const copyHit =
          rec.lastConflictCopy &&
          removed.has(normKey(rec.lastConflictCopy)) &&
          (await isGoneOnDisk(rec.lastConflictCopy));
        const now = destHit && rec.action === 'manuscript' && became.get(normKey(rec.destRelPath));
        if (now) {
          ve.files[relPath] = asChapter({ ...rec, destRelPath: now.path, chapterId: now.id, chapterN: now.n }, now.numbering);
          changed = true;
        } else if (destHit || copyHit) {
          delete ve.files[relPath];
          if (ve.datesFromFiles && typeof ve.datesFromFiles === 'object') {
            if (rec.destRelPath) delete ve.datesFromFiles[rec.destRelPath];
            if (rec.lastConflictCopy) delete ve.datesFromFiles[rec.lastConflictCopy];
          }
          pruned += 1;
          changed = true;
        }
      }
    }
    if (ve.manuscriptsByFolder && typeof ve.manuscriptsByFolder === 'object') {
      for (const [folder, msId] of Object.entries(ve.manuscriptsByFolder)) {
        if (typeof msId !== 'string' || !msId) continue;
        const metaRel = `manuscripts/${msId}/manuscript.json`;
        if (!removed.has(normKey(metaRel))) continue;
        if (await isGoneOnDisk(metaRel)) {
          delete ve.manuscriptsByFolder[folder];
          changed = true;
        }
      }
    }
  }

  if (changed) {
    await writeManifest(archiveDir, manifest);
    await clearManifestJournal(archiveDir);
  }
  return { pruned };
}

/**
 * Return saved Obsidian import reports, newest first.
 */
export async function listObsidianReports(archiveDir) {
  const manifest = await readManifest(archiveDir);
  return [...manifest.reports].sort((a, b) => String(b?.at || '').localeCompare(String(a?.at || '')));
}

// ---------- Folder suggestion & chapter ordering ----------

export function extractChapterOrder(file, fmData = null) {
  if (fmData && typeof fmData === 'object') {
    for (const key of ['chapter', 'order', 'chapter_number', 'chapterNumber']) {
      const val = fmData[key];
      if (typeof val === 'number' && Number.isFinite(val)) return val;
      if (typeof val === 'string' && /^\d+$/.test(val.trim())) return Number(val.trim());
    }
  }
  if (file.day || DATED_FILENAME_RE.test(file.stem)) return null;
  const numMatch = NUMBERED_CHAPTER_RE.exec(file.stem);
  if (numMatch) {
    const n = Number(numMatch[1]);
    if (Number.isFinite(n)) return n;
  }
  const romanMatch = ROMAN_CHAPTER_RE.exec(file.stem);
  if (romanMatch) {
    const n = romanToInt(romanMatch[1]);
    if (n !== null) return n;
  }
  return null;
}

const ONLY_A_VAULT = /^(?:my |the )?(?:obsidian(?:[\s._-]*vault)?|vault|notes|notizen|documents)$/i;

/**
 * What a manuscript is called that comes out of these folders: `The Drowned Bell/Chapters` is "The Drowned Bell". A folder
 * that only says what is in it gives way to the one round it, at last to the vault. Two out of one folder say which they are.
 */
export function manuscriptTitles(folders, vaultName = '') {
  const leaf = (folder) => folder.split('/').at(-1), low = (name) => name?.toLowerCase();
  const called = folders.map((folder) => {
    const parts = folder.split('/').filter(Boolean);
    const own = parts.findLast((name, idx) => {
      const trimmed = name.trim();
      if (ONLY_STRUCTURE.test(trimmed)) return false;
      // A trailing "Book" or "Novel" inside a named folder (e.g. "Dusk/Book") gives way to its parent,
      // while top-level "Book" or "Novel/Draft 1" keeps its own name.
      if (/^(?:book|novel)$/i.test(trimmed) && idx > 0 && parts.slice(0, idx).some((p) => !ONLY_STRUCTURE.test(p.trim()) && !WORK_PARENT_RE.test(unnumbered(p.trim())))) {
        return false;
      }
      return true;
    });
    return own || (vaultName && !ONLY_A_VAULT.test(vaultName.trim()) ? vaultName : leaf(folder) || vaultName);
  });
  // Of the folders of twins only the names in which they differ, and no more of these than it takes.
  const apart = folders.map((folder, i) => {
    const twins = folders.filter((_, j) => low(called[j]) === low(called[i])).map((name) => name.split('/'));
    return twins.length < 2 ? [] : folder.split('/').filter((name, k) => name && low(name) !== low(called[i]) && twins.some((other) => low(other[k]) !== low(name)));
  });
  return new Map(folders.map((folder, i) => {
    const first = (l, n) => low(l.slice(0, n).join('/')), others = apart.filter((_, j) => j !== i && low(called[j]) === low(called[i]));
    let n = Math.min(1, apart[i].length); while (n < apart[i].length && others.some((l) => first(l, n) === first(apart[i], n))) n++;
    return [folder, [called[i], ...apart[i].slice(0, n)].join(', ')];
  }));
}

export function cleanChapterTitle(stem, parsedTitle) {
  if (parsedTitle && parsedTitle !== stem) return parsedTitle;
  const stripped = stem
    .replace(/^\d{4}-\d{2}-\d{2}[\s._-]+(?=.*\p{L})/u, '')
    .replace(/^(?:(?:ch(?:apter)?|part|section)[\s._-]*)?\d{1,3}(?:\.\d{1,3})*[\s._:-]+/i, '') // "1.2 Quay" is Quay
    .trim();
  if (stripped) {
    return stripped.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  return stem;
}

const FRONT_MATTER_RE = /^(?:\d+[\s._-]+)?(?:dedication|epigraph|foreword|preface|introduction|front\s*matter|note to the reader|prologue)(?![\p{L}\p{N}])/iu;
const FRONT_MATTER_ORDER = [/dedication/i, /epigraph/i, /foreword/i, /preface/i, /introduction|front\s*matter|note to the reader/i, /prologue/i];
const BACK_MATTER_RE = /^(?:\d+[\s._-]+)?(?:epilogue|afterword|coda|postscript|appendix|acknowledge?ments|author.s note|about the author)(?![\p{L}\p{N}])/iu;
const BACK_MATTER_ORDER = [/epilogue/i, /afterword/i, /coda/i, /postscript/i, /appendix/i, /acknowledge?ments/i, /author.s note|about the author/i];

function chapterBookBand(item) {
  if (item.order !== null) return { band: 0, sub: item.order };
  const stem = String(item.stem || '');
  if (FRONT_MATTER_RE.test(stem)) {
    const idx = FRONT_MATTER_ORDER.findIndex((re) => re.test(stem));
    return { band: -1, sub: idx >= 0 ? idx : FRONT_MATTER_ORDER.length };
  }
  if (BACK_MATTER_RE.test(stem)) {
    const idx = BACK_MATTER_ORDER.findIndex((re) => re.test(stem));
    return { band: 2, sub: idx >= 0 ? idx : BACK_MATTER_ORDER.length };
  }
  return { band: 1, sub: 0 };
}

export function orderManuscriptChapters(chapterItems, explicitOrder = null) {
  const orderMap = new Map();
  if (Array.isArray(explicitOrder) && explicitOrder.length > 0) {
    explicitOrder.forEach((raw, idx) => {
      const norm = String(raw).replace(/\\/g, '/').replace(/^\/+/, '').normalize('NFC').toLowerCase();
      if (!orderMap.has(norm)) orderMap.set(norm, idx);
    });
  }

  const getExplicitIdx = (item) => {
    if (orderMap.size === 0) return null;
    const checks = [
      item.relPath,
      item.name,
      item.stem,
    ].map((k) => k.normalize('NFC').toLowerCase());
    for (const k of checks) {
      if (orderMap.has(k)) return orderMap.get(k);
    }
    return null;
  };

  return [...chapterItems].sort((a, b) => {
    const ea = getExplicitIdx(a);
    const eb = getExplicitIdx(b);
    if (ea !== null && eb !== null) return ea - eb;
    if (ea !== null) return -1;
    if (eb !== null) return 1;

    const ba = chapterBookBand(a);
    const bb = chapterBookBand(b);
    if (ba.band !== bb.band) return ba.band - bb.band;
    if (ba.sub !== bb.sub) return ba.sub - bb.sub;

    return naturalCompare(a.relPath, b.relPath);
  });
}

const COUNTS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const PART_NAME = new RegExp(`^(?:\\d+[\\s._-]+)?(?:part|book|act)[\\s._-]*(\\d+|[ivxl]+|${COUNTS.join('|')})(?![\\p{L}\\p{N}])[\\s.:_\\u2013\\u2014-]*`, 'iu');
// "Part Two - The Flood" is the second part, called The Flood; "3 Thaw" is the third.
export function partName(folder) {
  const m = PART_NAME.exec(folder), lead = /^(\d+)[\s._-]+/.exec(folder);
  if (m) { const w = m[1].toLowerCase(), n = /^\d+$/.test(w) ? Number(w) : COUNTS.indexOf(w) + 1 || romanToInt(w); return { n, title: folder.slice(m[0].length).trim() }; }
  return { n: lead ? Number(lead[1]) : null, title: (lead ? folder.slice(lead[0].length) : folder).trim() };
}

// The chapters of a book in order, and the number of its part for each, when they stand in folders of their parts. Some may
// stand beside those folders: an epilogue and what else ends a book after them, the others before them, in no part (0).
// Numbers that run through the whole book decide; numbers that begin again in each part are read part by part.
export function orderWithParts(chapters, ownerFolder, explicitOrder = null) {
  const sorted = orderManuscriptChapters(chapters, explicitOrder), inside = (c) => (ownerFolder ? c.relPath.slice(ownerFolder.length + 1) : c.relPath), none = (ordered) => ({ ordered, parts: [], partOf: () => 0 });
  const folderOf = (c) => (inside(c).includes('/') ? inside(c).split('/')[0] : null), folders = [...new Set(sorted.map(folderOf))].filter((f) => f !== null);
  if (folders.length < 2) return none(sorted);
  const rank = folders.map((f) => partName(f).n), byNumber = rank.every((n) => n !== null) && new Set(rank).size === rank.length;
  const throughout = sorted.every((c) => c.order !== null) && new Set(sorted.map((c) => c.order)).size === sorted.length;
  const inOrder = [...folders].sort((a, b) => (byNumber ? partName(a).n - partName(b).n : naturalCompare(a, b)));
  /** Of one part, the chapters that are folders with scenes in them, one after the other. */
  const within = (list, depth) => {
    const at = (c) => inside(c).split('/'), dirs = [...new Set(list.filter((c) => at(c).length > depth + 1).map((c) => at(c)[depth]))];
    if (!dirs.length) return list;
    const numbers = dirs.map((d) => partName(d).n), loose = list.filter((c) => at(c).length === depth + 1);
    dirs.sort((a, b) => (numbers.includes(null) ? 0 : partName(a).n - partName(b).n) || naturalCompare(a, b));
    return [...loose.filter((c) => !ends(c)), ...dirs.flatMap((d) => within(list.filter((c) => at(c).length > depth + 1 && at(c)[depth] === d), depth + 1)), ...loose.filter(ends)];
  };
  const beside = sorted.filter((c) => folderOf(c) === null), ends = (c) => BACK_MATTER_RE.test(c.stem);
  const ordered = explicitOrder?.length || throughout ? sorted : [...beside.filter((c) => !ends(c)), ...inOrder.flatMap((f) => within(sorted.filter((c) => folderOf(c) === f), 1)), ...beside.filter(ends)];
  const runs = ordered.map(folderOf).filter((f, i, all) => i === 0 || f !== all[i - 1]), parted = runs.filter((f, i) => f !== null || (i > 0 && i < runs.length - 1));
  if (parted.length !== folders.length || parted.includes(null)) return none(ordered);   // they are not parts if one is within another's run
  return { ordered, parts: parted.map((f, i) => ({ n: i + 1, title: partName(f).title })), partOf: (c) => parted.indexOf(folderOf(c)) + 1 };
}

function chaptersOf(folder, files, order = null) {
  const { ordered } = orderWithParts(files.map((f) => ({ relPath: f.relPath, name: f.name, stem: f.stem, title: cleanChapterTitle(f.stem, f.title), order: f.chapterOrder })), folder, order);
  return ordered.map((c, i) => ({ n: i + 1, path: c.relPath, name: c.name, title: c.title, order: c.order }));
}

function isDatedReport(stem, day) {
  if (!day || onlyDate(stem, day)) return false;
  // "2026-11-12-pacing-audit" or "2025-01-24-some-article" (hyphen/underscore slug after ISO date)
  if (/^\d{4}-\d{2}-\d{2}[-_]\S/u.test(stem)) return true;
  // "2025-01-24 Some Saved Article" (two or more words after date)
  if (/^\d{4}-\d{2}-\d{2}\s+\S+\s+\S+/u.test(stem)) return true;
  return REPORT_WORD_RE.test(stem);
}

function versionStemKey(stem) {
  return stem
    .toLowerCase()
    .replace(/\b\d{4}[-_.]\d{2}[-_.]\d{2}\b/g, ' ')
    .replace(/(?:^|[\s._(-])(?:v\d+|ver(?:sion)?[\s._-]*\d+|draft[\s._-]*\d+|rev(?:ision)?[\s._-]*\d+|copy[\s._-]*\d*|final[\s._-]*\d*|edited|backup|old|alt)(?:$|[\s._)-])/gi, ' ')
    .replace(/\b\d+\b/g, ' ')
    .replace(/[^a-z0-9\p{L}]+/gu, ' ')
    .trim();
}

/** True when a folder looks like many versions of one text (e.g. 80 application essay drafts) rather than sequential chapters. */
function looksLikeVersionPile(noteFiles) {
  if (noteFiles.length < 6) return false;
  const nonPlain = noteFiles.filter((f) => !PLAIN_CHAPTER_STEM_RE.test(f.stem.trim()));
  if (nonPlain.length < 6) return false;
  const withVersion = nonPlain.filter((f) => VERSION_MARKER_RE.test(f.stem)).length;
  if (withVersion / nonPlain.length >= 0.35) return true;
  const keys = new Set(nonPlain.map((f) => versionStemKey(f.stem)).filter(Boolean));
  if (nonPlain.length >= 8 && keys.size / nonPlain.length < 0.4) return true;
  return false;
}

/** keepsDays: Obsidian itself keeps the days of this vault in another folder than this one. */
function suggestFolderAction(folderPath, directFiles, subtreeFiles, keepsDays = false) {
  if (!folderPath) return { suggest: 'notes', chapters: null };

  const leafName = path.posix.basename(folderPath);
  const segments = folderPath.split('/');
  const sample = subtreeFiles.length > 0 ? subtreeFiles : directFiles;
  if (sample.length === 0) {
    if (SOURCES_FOLDER_RE.test(leafName)) return { suggest: 'sources', chapters: null };
    if (DAYBOOK_FOLDER_RE.test(leafName)) return { suggest: 'daybook', chapters: null };
    return { suggest: 'notes', chapters: null };
  }

  const noteFiles = sample.filter((f) => f.isNote);
  const binarySourceFiles = sample.filter((f) => SOURCE_BINARY_EXTS.has(f.ext));

  // 1. Mostly PDF / EPUB / DOCX -> sources (never a folder with zero notes and only attachments unless named as a book/source folder)
  if (
    binarySourceFiles.length > 0 &&
    binarySourceFiles.length / sample.length > 0.5 &&
    (noteFiles.length > 0 || SOURCES_FOLDER_RE.test(leafName))
  ) {
    return { suggest: 'sources', chapters: null };
  }

  // 2. Daybook: evaluated over the folder as a whole (subtree), excluding dated reports like 2026-11-12-pacing-audit
  if (noteFiles.length > 0) {
    const isDayFolder = DAYBOOK_FOLDER_RE.test(leafName);
    const directNotes = directFiles.filter((f) => f.isNote);
    let datedFilenameCount = 0;
    let dayNoteCount = 0;
    let directDayNoteCount = 0;
    let explicitDateCount = 0;
    for (const f of noteFiles) {
      const m = DATED_FILENAME_RE.exec(f.stem);
      const day = f.day || (m && isValidIsoDate(m[1]) ? m[1] : null);
      if (day) {
        datedFilenameCount += 1;
        if (!isDatedReport(f.stem, day)) {
          dayNoteCount += 1;
          explicitDateCount += 1;
          if (f.folder === folderPath) directDayNoteCount += 1;
        }
      } else if (f.fmDate) {
        explicitDateCount += 1;
      }
    }
    // "2025-03-01 The quay" in a folder called Novel is a chapter that says when it was begun.
    const datedChapters = MANUSCRIPT_FOLDER_RE.test(leafName) && noteFiles.filter((f) => /^\d{4}-\d{2}-\d{2}[\s._-]+.*\p{L}/u.test(f.stem)).length * 2 > noteFiles.length;
    // "2026-03-02 Budget with Ana" beside a folder of daily notes is a note on a meeting.
    const called = noteFiles.filter((f) => { const day = f.day || DATED_FILENAME_RE.exec(f.stem)?.[1]; return day && /\p{L}/u.test(f.stem) && !onlyDate(f.stem, day); }).length;
    if (keepsDays && !datedChapters && !isDayFolder && datedFilenameCount && called / noteFiles.length >= 0.6) return { suggest: 'notes', chapters: null };
    const directFitsDaybook = directNotes.length === 0 || directDayNoteCount / directNotes.length >= 0.6;
    if (
      (dayNoteCount / noteFiles.length >= 0.6 && directFitsDaybook && !datedChapters) ||
      (isDayFolder && (noteFiles.length < 3 ? explicitDateCount >= 1 : explicitDateCount / noteFiles.length >= 0.5))
    ) {
      return { suggest: 'daybook', chapters: null };
    }
  }

  // 3. Manuscript: only explicit work folders holding chapters directly (multi-part novels are handled by booksInParts)
  if (noteFiles.length > 0) {
    const blocked = segments.some((part) => READING_FOLDER_RE.test(unnumbered(part)) || isAside(part) || DAYBOOK_FOLDER_RE.test(part));
    if (!blocked) {
      // Only consider notes standing directly in this folder so a parent folder like "Novels" with an Index.md
      // never swallows separate works inside its subfolders. Notes named by a date alone (e.g. 2026-10-12.md) are not chapters.
      const ownNotes = directFiles.filter((f) => {
        if (!f.isNote) return false;
        const m = DATED_FILENAME_RE.exec(f.stem);
        const day = f.day || (m && isValidIsoDate(m[1]) ? m[1] : null);
        return !(day && onlyDate(f.stem, day));
      });
      if (ownNotes.length > 0 && !looksLikeVersionPile(ownNotes)) {
        const numbered = ownNotes.filter((f) => f.chapterOrder !== null);
        const explicitNamed = ownNotes.filter((f) => isExplicitChapterName(f.stem));
        const datedChapters = ownNotes.filter((f) => /^\d{4}-\d{2}-\d{2}[\s._-]+.*\p{L}/u.test(f.stem) && !isDatedReport(f.stem, f.stem.slice(0, 10)));
        const chapterSignal = ownNotes.filter((f) => f.chapterOrder !== null || isExplicitChapterName(f.stem) || datedChapters.includes(f));
        const parentName = segments.length > 1 ? segments.at(-2) : '';
        const underWorks = Boolean(parentName && WORK_PARENT_RE.test(unnumbered(parentName)));
        const isPluralCollection = isSeveralFolder(leafName);
        const isSelfMsName = !isPluralCollection && (MANUSCRIPT_FOLDER_RE.test(unnumbered(leafName)) || ONLY_STRUCTURE.test(leafName.trim()));
        const isGenericDrafts = /^drafts$/i.test(unnumbered(leafName));
        const chapterRatio = numbered.length / ownNotes.length;
        const signalRatio = chapterSignal.length / ownNotes.length;
        const hasChapters =
          (isSelfMsName && !isGenericDrafts && chapterSignal.length >= 1 && (signalRatio >= 0.4 || ownNotes.length <= 25)) ||
          (isGenericDrafts && numbered.length >= 2 && chapterRatio >= 0.5) ||
          (underWorks && numbered.length >= 2 && chapterRatio >= 0.5) ||
          (!isSelfMsName && !underWorks && numbered.length >= 3 && chapterRatio >= 0.5 && explicitNamed.length >= 1);
        if (hasChapters) {
          return { suggest: 'manuscript', chapters: chaptersOf(folderPath, ownNotes) };
        }
      }
    }
  }

  // 4. Explicit Sources / References / Bibliography / Books / Reading / Clippings folder name:
  //    short Markdown files are notes unless they mostly name where they come from (source:/url: or a first-line link);
  //    EPUB/PDF/DOCX and long texts go to the Library by themselves.
  if (SOURCES_FOLDER_RE.test(unnumbered(leafName)) && (noteFiles.length > 0 || binarySourceFiles.length > 0)) {
    const words = noteFiles.reduce((n, f) => n + f.words, 0);
    const longTexts = noteFiles.length > 0 && words / noteFiles.length >= A_TEXT;
    const sourcedNotes = noteFiles.length > 0 &&
      noteFiles.filter((f) => f.hasSource).length / noteFiles.length > 0.5;
    return { suggest: binarySourceFiles.length > 0 || longTexts || sourcedNotes ? 'sources' : 'notes', chapters: null };
  }

  return { suggest: 'notes', chapters: null };
}

// ---------- Templates, from the folder Obsidian itself names ----------

const MAX_SETTINGS_BYTES = 4 * 1024 * 1024;

/** What a file of the vault's settings says, or null. No link is followed, and nothing too large for settings is read. */
async function readVaultSettings(vaultPath, ...parts) {
  let at = vaultPath;
  try {
    for (const part of parts) {
      at = path.join(at, part);
      const st = await fsp.lstat(at);
      if (st.isSymbolicLink() || (st.isFile() && st.size > MAX_SETTINGS_BYTES)) return null;
    }
    const said = JSON.parse((await fsp.readFile(at, 'utf8')).replace(/^\uFEFF/, ''));
    return said && typeof said === 'object' ? said : null;
  } catch {
    return null;
  }
}

/** One spelling for a path in the vault: as people type it into settings, and as another computer may keep it. */
const pathKey = (raw) => (typeof raw === 'string' ? raw : '').replace(/\\/g, '/').split('/').map((p) => p.trim()).filter((p) => p && p !== '.').join('/').normalize('NFC').toLowerCase();

/**
 * Which folders hold the templates: the one named in Obsidian's own Templates, and the one named in Templater. When
 * neither names one nothing is guessed. `day`: the template the daily notes are made from.
 */
export async function templatesOfVault(vaultPath, folders) {
  const [own, templater, daily] = await Promise.all([
    readVaultSettings(vaultPath, '.obsidian', 'templates.json'),
    readVaultSettings(vaultPath, '.obsidian', 'plugins', 'templater-obsidian', 'data.json'),
    readVaultSettings(vaultPath, '.obsidian', 'daily-notes.json'),
  ]);
  const named = new Set([pathKey(own?.folder), pathKey(templater?.templates_folder)].filter(Boolean));
  return { folders: folders.filter((f) => named.has(pathKey(f))), day: pathKey(daily?.template).replace(/\.(?:md|markdown)$/, '') };
}

/**
 * Puts on each note that is named after a day which one it is (`day`), when that is not written 2026-03-01 anyway: as
 * Obsidian's own daily notes or Periodic Notes make the name, or as people write a day. Of 03-04-2026 the other notes of
 * the folder, then of the vault, say which number is the month; where none does, it stays unsaid.
 */
export async function nameDays(vaultPath, files) {
  const [own, periodic] = await Promise.all([
    readVaultSettings(vaultPath, '.obsidian', 'daily-notes.json'),
    readVaultSettings(vaultPath, '.obsidian', 'plugins', 'periodic-notes', 'data.json'),
  ]);
  const made = [own, periodic?.daily]
    .filter((s) => s && typeof s.format === 'string' && s.format.trim())
    .map((s) => ({ under: pathKey(s.folder), dayOf: byFormat(s.format.trim()) }));
  const open = []; // those that can be two days
  const seen = new Map(); // folder, and null for the vault -> which orders its notes show
  for (const f of files) {
    if (!f.isNote || DATED_FILENAME_RE.test(f.stem)) continue;
    const way = f.folder ? `${f.folder}/${f.stem}` : f.stem;
    for (const { under, dayOf } of made) {
      const depth = under ? under.split('/').length : 0;
      const inIt = !under || pathKey(f.folder) === under || pathKey(f.folder).startsWith(`${under}/`);
      if (!f.day && inIt) f.day = dayOf(way.split('/').slice(depth).join('/')) || undefined;
    }
    if (f.day) continue;
    const days = daysNamed(way);
    if (days.length && daysNamed(way, true)[0] !== daysNamed(way, false)[0]) open.push([f, way, days]);
    else if (days.length) {
      f.day = days[0];
      const [, first] = /^\D*(\d{1,2})\D+\d{1,2}\D+\d{4}\D*$/.exec(f.stem) || [];
      const day = Number(f.day.slice(8)), month = Number(f.day.slice(5, 7));
      if (first && day !== month) for (const at of [f.folder, null]) seen.set(at, (seen.get(at) || new Set()).add(Number(first) === month));
    }
  }
  for (const [f, way, days] of open) {
    // With dots the day is first nearly everywhere: only its own folder can say otherwise.
    const order = [seen.get(f.folder), days.length > 1 ? seen.get(null) : null].find((s) => s?.size === 1);
    if (order) f.day = daysNamed(way, [...order][0])[0];
    else if (days.length === 1) f.day = days[0];
  }
}

/** The folders in which Obsidian keeps the days of the vault, as its settings name them and where days do lie. */
export async function folderOfDays(vaultPath, files) {
  const [own, periodic] = await Promise.all([
    readVaultSettings(vaultPath, '.obsidian', 'daily-notes.json'),
    readVaultSettings(vaultPath, '.obsidian', 'plugins', 'periodic-notes', 'data.json'),
  ]);
  const within = (f, folder) => pathKey(f) === folder || pathKey(f).startsWith(`${folder}/`);
  const named = [own?.folder, periodic?.daily?.folder].map(pathKey).filter(Boolean).filter((folder) => files.some((f) => f.isNote && within(f.folder, folder) && (f.day || DATED_FILENAME_RE.test(f.stem))));
  return { none: !named.length, holds: (f) => named.some((folder) => within(f, folder)) };
}

/** Commands of Templater, which only Obsidian can carry out. */
export const hasTemplaterCommands = (text) => /<%[\s\S]*?%>/.test(text);

/**
 * Where each template goes: `templates/note/<name>.md`, and `templates/day/…` for the one the daily notes are made from.
 * One that came before keeps its place. Of two with one name, the second has its folder's name behind its own.
 */
export function templatePlaces(files, { day = '', vaultFiles = {} } = {}) {
  const places = new Map();
  const taken = new Set();
  const put = (f, dest) => {
    places.set(f.relPath, dest);
    taken.add(dest.toLowerCase());
  };
  for (const f of files) {
    const prev = vaultFiles?.[f.relPath];
    if (prev?.action === 'templates' && prev.destRelPath) put(f, prev.destRelPath);
  }
  // So many letters, and few enough bytes for every file system.
  const short = (s, n) => {
    const some = Array.from(s).slice(0, n);
    while (Buffer.byteLength(some.join('')) > n * 2) some.pop();
    return some.join('').trim();
  };
  const deep = (f) => f.relPath.split('/').length;
  for (const f of [...files].sort((a, b) => deep(a) - deep(b) || naturalCompare(a.relPath, b.relPath))) {
    if (places.has(f.relPath)) continue;
    const dir = `templates/${day && pathKey(f.relPath).replace(/\.(?:md|markdown)$/, '') === day ? 'day' : 'note'}`;
    const name = templateFileName(f.stem);
    let dest = `${dir}/${name}.md`;
    for (let k = 1; taken.has(dest.toLowerCase()); k += 1) {
      const which = [f.folder ? short(templateFileName(path.posix.basename(f.folder)), 40) : '', k > 1 ? k : null].filter(Boolean).join(', ');
      dest = `${dir}/${short(name, 60)} (${which || 1}).md`;
    }
    put(f, dest);
  }
  return places;
}

// ---------- File classification (`new` | `changed` | `same` | `conflict`) ----------

/** `templateDest`: where a file goes that is to be a template, from `templatePlaces`. */
export async function classifyFileAgainstArchive(archiveDir, vaultFilesManifest, file, srcHash, targetAction, templateDest = null) {
  let prev = vaultFilesManifest?.[file.relPath] || null;

  if (prev && prev.action === targetAction) {
    // Follow a Studio-retitled manuscript chapter (where the file was renamed in place while keeping chapterId)
    let effectiveDestRel = prev.destRelPath || null;
    let studioRetitled = false;
    if (targetAction === 'manuscript' && prev.manuscriptId && prev.chapterId) {
      const metaPath = safeResolve(archiveDir, 'manuscripts', prev.manuscriptId, 'manuscript.json');
      const msMeta = await readJsonIfExists(metaPath, null).catch(() => null);
      // A number of another numbering than the draft has now is another chapter's: you went back to a day before it.
      if (msMeta && numberingOf(prev) !== numberingOf(msMeta)) prev = { ...prev, chapterId: null };
      const matched = prev.chapterId && Array.isArray(msMeta?.chapters)
        ? msMeta.chapters.find((c) => c && c.id === prev.chapterId && typeof c.file === 'string' && c.file)
        : null;
      if (matched) {
        const movedRel = `manuscripts/${prev.manuscriptId}/${matched.file}`;
        if (movedRel !== effectiveDestRel) {
          effectiveDestRel = movedRel;
          studioRetitled = true;
        }
      }
    }

    if (prev.sourceSha256 === srcHash) {
      return { status: 'same', prev, effectiveDestRel, studioRetitled };
    }
    // Vault file changed since last import: check if destination was modified in Alexandria
    if (effectiveDestRel) {
      if (studioRetitled) {
        return { status: 'conflict', prev, conflictReason: 'edited-in-both', effectiveDestRel, studioRetitled };
      }
      const destAbs = safeResolve(archiveDir, ...effectiveDestRel.split('/'));
      const curDestHash = await hashFileIfExists(destAbs);
      if (curDestHash === null) {
        if (targetAction === 'notes') {
          const blockingAncestor = await findBlockingFileAncestor(notesRootDir(archiveDir), file.at);
          if (blockingAncestor) {
            return {
              status: 'conflict',
              prev,
              conflictReason: 'destination-parent-is-file',
              blockingAncestor,
              effectiveDestRel,
            };
          }
        }
        return { status: 'changed', prev, effectiveDestRel };
      }
      if (curDestHash === NON_FILE_HASH_SENTINEL) {
        return { status: 'conflict', prev, conflictReason: 'destination-is-directory', effectiveDestRel };
      }
      if (curDestHash === prev.destSha256) {
        return { status: 'changed', prev, effectiveDestRel };
      }
      if (curDestHash === srcHash && (targetAction === 'notes' || targetAction === 'templates')) {
        return { status: 'same', prev, effectiveDestRel }; // you made it the same yourself
      }
      return { status: 'conflict', prev, conflictReason: prev.destSha256 ? 'edited-in-both' : 'existing-file-differs', effectiveDestRel };
    }
    return { status: 'changed', prev };
  }

  // Never imported before (or action changed): check pre-existing file for a target that keeps the file's name
  if (targetAction === 'notes' || targetAction === 'templates') {
    const destRel = targetAction === 'notes' ? `memory/notes/${file.at}` : templateDest;
    const destAbs = safeResolve(archiveDir, ...destRel.split('/'));
    const curDestHash = await hashFileIfExists(destAbs);
    if (curDestHash === null) {
      const blockingAncestor = await findBlockingFileAncestor(notesRootDir(archiveDir), file.at);
      if (blockingAncestor) {
        return { status: 'conflict', prev: null, conflictReason: 'destination-parent-is-file', blockingAncestor };
      }
      return { status: 'new', prev: null };
    }
    if (curDestHash === NON_FILE_HASH_SENTINEL) {
      return { status: 'conflict', prev: null, conflictReason: 'destination-is-directory' };
    }
    if (curDestHash === srcHash) {
      return { status: 'same', prev: null, existingSameDestRel: destRel };
    }
    return { status: 'conflict', prev: null, conflictReason: 'existing-file-differs' };
  }

  return { status: 'new', prev: null };
}

/** Earlier versions left the properties of a day behind. They come with the next move, where you have changed nothing since. */
export async function cameWithoutProperties(archiveDir, cls, hasProperties) {
  const prev = cls.status === 'same' && hasProperties && cls.prev;
  if (!prev || prev.action !== 'daybook' || prev.properties || !prev.destRelPath || !prev.destSha256) return false;
  return (await hashFileIfExists(safeResolve(archiveDir, ...prev.destRelPath.split('/')))) === prev.destSha256;
}

// ---------- Conflict sibling filename helper ----------

export async function pickConflictSiblingPath(destAbs, dateStr = todayIso()) {
  const dir = path.dirname(destAbs);
  const ext = path.extname(destAbs);
  const stem = ext ? path.basename(destAbs, ext) : path.basename(destAbs);

  let candidate = path.join(dir, `${stem} (from Obsidian ${dateStr})${ext}`);
  if (!(await statIfExists(candidate))) return candidate;

  let n = 2;
  while (true) {
    // Inside the brackets: a name that ends in " 2" looks like a copy made by iCloud.
    candidate = path.join(dir, `${stem} (from Obsidian ${dateStr}, ${n})${ext}`);
    if (!(await statIfExists(candidate))) return candidate;
    n += 1;
  }
}

/**
 * Pick a safe destination path under `rootDir` when one or more parent folder
 * segments of `relPath` collide with an existing regular file. Reuses an existing
 * sibling directory (`<name> (from Obsidian YYYY-MM-DD)`) for other files from the
 * same folder, and falls back to `pickConflictSiblingPath` if the leaf already exists.
 */
export async function pickConflictFolderPath(rootDir, blockingAncestorRel, relPath, dateStr = todayIso()) {
  let candidateRel = String(relPath || '');
  let blocking = blockingAncestorRel;
  const maxDepth = candidateRel.split('/').length + 1;

  for (let step = 0; step < maxDepth && blocking; step++) {
    const rest = candidateRel.slice(blocking.length + 1);
    const parent = path.posix.dirname(blocking);
    const leaf = path.posix.basename(blocking);
    const makeRel = (name) => (parent && parent !== '.' ? `${parent}/${name}` : name);

    let chosenAncestor = makeRel(`${leaf} (from Obsidian ${dateStr})`);
    let st = await statIfExists(safeResolve(rootDir, ...chosenAncestor.split('/')));
    let n = 2;
    while (st && !st.isDirectory()) {
      chosenAncestor = makeRel(`${leaf} (from Obsidian ${dateStr}, ${n})`);
      st = await statIfExists(safeResolve(rootDir, ...chosenAncestor.split('/')));
      n += 1;
    }

    candidateRel = `${chosenAncestor}/${rest}`;
    blocking = await findBlockingFileAncestor(rootDir, candidateRel);
  }

  const destAbs = safeResolve(rootDir, ...candidateRel.split('/'));
  if (await statIfExists(destAbs)) {
    return pickConflictSiblingPath(destAbs, dateStr);
  }
  return destAbs;
}

export function toArchiveRelPosix(archiveDir, absPath) {
  return path.relative(path.resolve(archiveDir), path.resolve(absPath)).replace(/\\/g, '/');
}

/** What stands in a source that could not be read, before the name of its file. */
export const NO_WORDS = 'Source file imported verbatim: ';

export async function isWordless(archiveDir, id) {
  const text = await readJsonIfExists(safeResolve(archiveDir, 'books', id, 'text', '001.json'), null).catch(() => null);
  return text?.blocks?.length === 1 && String(text.blocks[0].text).startsWith(NO_WORDS);
}

/** An earlier version brought a PDF without its words. They come with the next move, if it can be read. */
export async function cameWithoutWords(archiveDir, file, cls) {
  const id = cls.status === 'same' && cls.prev?.action === 'sources' && !cls.prev.unreadable && file.ext === '.pdf' && file.size <= MAX_TEXT_IMPORT_BYTES && cls.prev.workId;
  return Boolean(id) && isWordless(archiveDir, id);
}

// ---------- Dry-run ----------

/**
 * Inspect an Obsidian vault strictly read-only and return a folder-by-folder
 * preview with suggested destinations, word/file counts, skip list, and
 * incremental status (`new`, `changed`, `same`, `conflict`).
 */
export async function dryRunObsidianVault(archiveDir, { vaultPath }) {
  const t0 = performance.now();
  const { vaultPath: resolvedVault, vaultKey } = await validateObsidianVaultPath(archiveDir, vaultPath);
  const manifest = await readManifest(archiveDir);
  const vaultManifest = manifest.vaults[vaultKey]?.files || {};

  const { files, folders: walkedFolders, skipped } = await walkVaultReadOnly(resolvedVault);
  await nameDays(resolvedVault, files);
  const notUnderstood = [];
  placeAmongNotes(files, vaultManifest);

  // Read & inspect every discovered file read-only with bounded concurrency.
  // Large files and binary attachments are hashed as streams so files over 2 GiB
  // never exhaust memory; unreadable or locked files are listed in `skipped[]`.
  const inspectedRaw = await mapConcurrent(files, READ_CONCURRENCY, async (f) => {
    try {
      let srcHash;
      let words = 0;
      let title = f.stem || f.name;
      let fmDate = null;
      let opening = '';
      let chapterOrder = extractChapterOrder(f, null);
      let templater = false;
      let hasProperties = false;
      let hasSource = false;
      let longform = null;
      let linked = false;

      const useStreamOnly = !f.isNote || f.size > STREAM_THRESHOLD_BYTES;
      if (useStreamOnly) {
        srcHash = await sha256FileStream(f.absPath);
        if (f.ext === '.canvas') {
          notUnderstood.push({
            path: f.relPath,
            kind: 'canvas',
            detail: 'Obsidian Canvas file will be copied verbatim.',
          });
        } else if (f.name.toLowerCase().endsWith('.excalidraw.md') || f.ext === '.excalidraw') {
          notUnderstood.push({
            path: f.relPath,
            kind: 'excalidraw',
            detail: 'Excalidraw drawing file will be copied verbatim.',
          });
        }
      } else {
        const buf = await fsp.readFile(f.absPath);
        srcHash = sha256(buf);
        if (f.name.toLowerCase().endsWith('.excalidraw.md')) {
          notUnderstood.push({
            path: f.relPath,
            kind: 'excalidraw',
            detail: 'Excalidraw drawing file will be copied verbatim.',
          });
        }
        if (f.isMarkdown) {
          const decoded = decodeStrictUtf8(buf);
          if (decoded.ok) {
            const parsed = parseMarkdown(decoded.text, { fallbackTitle: f.stem || f.name });
            words = parsed.words;
            hasProperties = parsed.frontMatter.hasFrontMatter;
            hasSource = namesSource(decoded.text, parsed.frontMatter);
            linked = parsed.links.some((l) => !l.external);
            templater = hasTemplaterCommands(decoded.text);
            title = parsed.title;
            opening = parsed.opening;
            fmDate = parseIsoDateCandidate(parsed.frontMatter?.data?.date);
            chapterOrder = extractChapterOrder(f, parsed.frontMatter?.data);
            longform = longformOf(f.relPath, parsed.frontMatter?.data);
          } else {
            notUnderstood.push({
              path: f.relPath,
              kind: 'non-utf8',
              detail: 'File is not valid UTF-8; will be copied verbatim as raw bytes.',
            });
          }
        } else if (f.ext === '.txt') {
          const decoded = decodeStrictUtf8(buf);
          if (decoded.ok) {
            words = wordCount(decoded.text);
          } else {
            notUnderstood.push({
              path: f.relPath,
              kind: 'non-utf8',
              detail: 'File is not valid UTF-8; will be copied verbatim as raw bytes.',
            });
          }
        }
      }

      return {
        ...f,
        srcHash,
        words,
        title,
        fmDate,
        opening,
        chapterOrder,
        templater,
        hasProperties,
        hasSource,
        longform,
        linked,
      };
    } catch (err) {
      skipped.push({
        path: f.relPath,
        why: formatImportFileError(err),
      });
      return null;
    }
  });
  const inspected = inspectedRaw.filter(Boolean);

  // The folder of templates, unless you sent it, or a folder it is in, somewhere else in an earlier move. What goes for the
  // whole vault was not said of the templates.
  const said = new Map((manifest.vaults[vaultKey]?.folderConfigs || []).filter((c) => c.action).map((c) => [c.path, c.action]));
  const chosenBefore = { get: (f) => { for (let p = f; p; p = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '') if (said.has(p)) return said.get(p); } };
  const templates = await templatesOfVault(resolvedVault, walkedFolders);
  const templateFolders = templates.folders.filter((f) => ['templates', undefined].includes(chosenBefore.get(f)));
  const holdsTemplates = (folder) => ['templates', undefined].includes(chosenBefore.get(folder)) && templateFolders.some((t) => folder === t || folder.startsWith(`${t}/`));
  const templateFiles = inspected.filter((f) => !f.skill && f.isMarkdown && holdsTemplates(f.folder));
  const places = templatePlaces(templateFiles, { day: templates.day, vaultFiles: vaultManifest });
  for (const f of inspected) {
    if (f.templater) { // of any folder: which of them become templates is yours to say
      notUnderstood.push({ path: f.relPath, kind: 'templater', detail: 'Commands of Templater stay as they are written.' });
    }
  }

  // Group files by direct folder and ensure all ancestor folders exist
  const directByFolder = new Map();
  const allFolderSet = new Set(walkedFolders);
  for (const f of inspected) {
    if (!directByFolder.has(f.folder)) directByFolder.set(f.folder, []);
    directByFolder.get(f.folder).push(f);
    if (f.folder) {
      const parts = f.folder.split('/');
      for (let i = 1; i <= parts.length; i++) {
        allFolderSet.add(parts.slice(0, i).join('/'));
      }
    }
  }

  // Include vault root `""` if root has direct files
  const orderedFolders = [];
  if ((directByFolder.get('') || []).length > 0) {
    orderedFolders.push('');
  }
  orderedFolders.push(...[...allFolderSet].sort(naturalCompare));

  // Build subtree file lists per folder
  const subtreeByFolder = new Map();
  for (const fp of orderedFolders) {
    if (fp === '') {
      subtreeByFolder.set('', directByFolder.get('') || []);
    } else {
      const prefix = `${fp}/`;
      subtreeByFolder.set(
        fp,
        inspected.filter((f) => f.folder === fp || f.folder.startsWith(prefix))
      );
    }
  }

  // A manuscript whose folder has another name or place by now is still one.
  const vaultEntry = manifest.vaults[vaultKey], there = new Set(files.map((f) => f.relPath)), gone = new Map();
  for (const msId of new Set(Object.values(vaultEntry?.manuscriptsByFolder || {}))) {
    const its = Object.entries(vaultManifest).filter(([, rec]) => rec?.action === 'manuscript' && rec.manuscriptId === msId);
    if (!its.some(([rel]) => there.has(rel))) for (const [, rec] of its) gone.set(rec.sourceSha256, rec);
  }
  const recordOf = (f) => vaultManifest[f.relPath] || gone.get(f.srcHash);

  /**
   * Where most of these files went in an earlier move. What is no note goes to the notes from beside days and chapters too,
   * and says nothing then; only where nothing else says anything does a paper among the notes.
   */
  const wentTo = (files) => {
    const count = new Map(), came = files.filter((f) => recordOf(f)?.action && recordOf(f).action !== 'exclude');
    for (const f of came) {
      const to = recordOf(f).action;
      if (f.isNote || to !== 'notes') count.set(to, (count.get(to) || 0) + 1);
    }
    return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] || (came.some((f) => SOURCE_DOC_EXTS.has(f.ext)) ? 'notes' : null);
  };
  /** What you said of this very folder, when a copy was stopped before it came to it. One you left behind is offered again. */
  const explicit = (folder) => (said.get(folder) !== 'exclude' && folder ? said.get(folder) : null);

  const made = vaultEntry?.manuscriptsByFolder || {}, notesIn = (fp) => (subtreeByFolder.get(fp) || []).filter((f) => f.isNote);
  const isReading = (fp) => fp.split('/').some((name) => READING_FOLDER_RE.test(unnumbered(name)) || DAYBOOK_FOLDER_RE.test(name)) || holdsTemplates(fp);
  const books = booksInParts(orderedFolders.filter(Boolean), { notesIn, isReading, isBook: (fp) => MANUSCRIPT_FOLDER_RE.test(path.posix.basename(fp)) });
  const isIn = (fp, folder) => fp === folder || !folder || fp.startsWith(`${folder}/`);
  /** What a folder is in a book kept in folders, when its files by themselves do not say it. */
  const longforms = byFolder(inspected.map((f) => f.longform).filter((x) => x?.folder && x.order.some((rel) => there.has(rel))));
  const inBook = (fp, its) => {
    if (longforms.some((x) => x.folder === fp)) return { suggest: 'manuscript', chapters: null };
    const up = [...suggestionByFolder].filter(([f, x]) => f && f !== fp && isIn(fp, f) && x.suggest === 'manuscript').map(([f]) => f)[0], book = [...books.keys()].find((b) => isIn(fp, b));
    if (its.suggest === 'manuscript' && !fp.split('/').every((name) => !isAside(name)) && (book || up !== undefined)) return { suggest: 'notes', chapters: null };
    if (book !== undefined && fp !== '' && (fp === book || (books.get(book).some((part) => isIn(fp, part)) && !fp.slice(book.length).split('/').some((name) => name && isAside(name))))) return { ...its, suggest: 'manuscript' };
    const kidsOf = (folder) => orderedFolders.filter((f) => f && path.posix.dirname(f) === folder && notesIn(f).length);
    const onlyFolders = (folder) => !(directByFolder.get(folder) || []).some((f) => f.isNote);
    if (its.suggest === 'manuscript' && onlyFolders(fp) && ([...books.keys()].some((b) => isIn(b, fp)) || holdsBooks(fp, kidsOf(fp)))) return { suggest: 'notes', chapters: null };
    // "Thaw" and "Flood" in a novel that is nothing but these two are its parts.
    const round = path.posix.dirname(fp);
    if (its.suggest === 'notes' && notesIn(fp).length && !isAside(path.posix.basename(fp)) && suggestionByFolder.get(round)?.suggest === 'manuscript' && onlyFolders(round) && !kidsOf(round).some((f) => ONLY_CHAPTERS.test(path.posix.basename(f)))) return { suggest: 'manuscript', chapters: null };
    return its;
  };

  // Determine suggested action per folder
  const days = await folderOfDays(resolvedVault, inspected);
  const suggestionByFolder = new Map();
  for (const fp of orderedFolders) {
    const direct = directByFolder.get(fp) || [];
    const subtree = subtreeByFolder.get(fp) || [];
    let its = holdsTemplates(fp) ? { suggest: 'templates', chapters: null } : inBook(fp, suggestFolderAction(fp, direct, subtree, !days.none && !days.holds(fp)));
    // A folder goes where what is in it went before: notes would come a second time as days.
    const cameAsParts = !made[fp] && (its.suggest === 'manuscript' || !direct.some((f) => f.isNote)) && Object.keys(made).some((f) => f && f !== fp && isIn(f, fp)); // what came as several stays so
    const before = its.suggest === 'templates' ? null : made[fp] && [undefined, 'manuscript'].includes(said.get(fp)) ? 'manuscript' : cameAsParts ? 'notes' : wentTo(direct.some((f) => f.isNote || SOURCE_DOC_EXTS.has(f.ext)) ? direct : subtree) || (subtree.some((f) => vaultManifest[f.relPath]) ? null : explicit(fp));
    if (before && before !== its.suggest) its = { suggest: before, chapters: null };
    if (subtree.length && subtree.every(f => f.skill)) its = { suggest: 'notes', chapters: null };
    suggestionByFolder.set(fp, its);
  }
  // A folder in which a separate work was found further down is not a work of its own by its name
  // (unless this folder itself is a multi-part book, a Longform project, previously imported as one work,
  // or directly wraps a single chapter container like Novel/Chapters beside Prologue.md and Epilogue.md).
  for (const fp of orderedFolders) {
    if (!fp || suggestionByFolder.get(fp)?.suggest !== 'manuscript') continue;
    if ([...books.keys()].some((b) => isIn(fp, b)) || longforms.some((x) => x.folder === fp) || made[fp]) continue;
    const childWorks = orderedFolders.filter(
      (other) => other !== fp && other.startsWith(`${fp}/`) && suggestionByFolder.get(other)?.suggest === 'manuscript'
    );
    if (!childWorks.length) continue;
    const wrapsOwnChapters =
      childWorks.length === 1 &&
      path.posix.dirname(childWorks[0]) === fp &&
      ONLY_CHAPTERS.test(path.posix.basename(childWorks[0]));
    if (!wrapsOwnChapters) {
      suggestionByFolder.set(fp, { suggest: 'notes', chapters: null });
    }
  }
  const noChapters = new Set();
  for (const [fp, its] of suggestionByFolder) {
    if (!fp || its.suggest !== 'manuscript' || suggestionByFolder.get(path.posix.dirname(fp))?.suggest === 'manuscript') continue;
    const all = notesIn(fp).filter((f) => { for (let at = f.folder; at !== fp; at = path.posix.dirname(at)) if (suggestionByFolder.get(at)?.suggest !== 'manuscript') return false; return true; });
    const longform = longforms.find((x) => isIn(x.folder, fp));
    for (const f of longform ? notListed(longform, all) : besideChapters(fp, all)) if ((longform || f.chapterOrder === null) && recordOf(f)?.action !== 'manuscript') noChapters.add(f);
    its.chapters = chaptersOf(fp, all.filter((f) => !noChapters.has(f)), longform?.order);
  }

  // A chapter is known under the name it has by now.
  const known = { ...vaultManifest }, drafts = new Map();
  if (vaultEntry) for (const f of inspected) {
    if (!f.isNote || noChapters.has(f) || suggestionByFolder.get(f.folder)?.suggest !== 'manuscript') continue;
    let owner = f.folder;
    for (let up = owner; up.includes('/'); ) if (suggestionByFolder.get((up = up.slice(0, up.lastIndexOf('/'))))?.suggest === 'manuscript') owner = up; else break;
    drafts.set(owner, [...(drafts.get(owner) || []), f]);
  }
  const chosen = [...drafts];
  drafts.clear();
  for (const [owner, chapters] of chosen) {
    const homes = await homesOf(archiveDir, vaultEntry, owner, chapters);
    for (const f of chapters) drafts.set(homes.get(f.relPath), [...(drafts.get(homes.get(f.relPath)) || []), f]);
  }
  for (const [owner, chapters] of drafts) {
    const folder = vaultEntry.manuscriptsByFolder?.[owner] ? owner : await movedFolder(archiveDir, vaultEntry, chapters, { folders: drafts, there });
    const was = folder === null ? [] : await whereTheyWere(archiveDir, vaultEntry.manuscriptsByFolder[folder], vaultManifest, chapters, there, { byWords: folder !== owner });
    if (folder !== null) for (const f of chapters) if (known[f.relPath]?.action === 'manuscript') delete known[f.relPath];
    for (const [now, then] of was) known[now] = vaultManifest[then];
  }

  // Classify each file against manifest + current archive state
  const statusByPath = new Map();
  await mapConcurrent(inspected, READ_CONCURRENCY, async (f) => {
    try {
      const prev = known[f.relPath];
      const suggested = suggestionByFolder.get(f.folder)?.suggest || 'notes';
      // Notes of an earlier move that are templates now come as templates; what is not Markdown beside them is a file among the notes.
      const targetAction = places.has(f.relPath) ? 'templates' : prev?.action || (suggested === 'templates' || noChapters.has(f) ? 'notes' : suggested);
      const cls = await classifyFileAgainstArchive(archiveDir, known, f, f.srcHash, targetAction, places.get(f.relPath));
      statusByPath.set(f.relPath, (await cameWithoutProperties(archiveDir, cls, f.hasProperties)) ? 'changed' : cls.status);
    } catch (err) {
      skipped.push({
        path: f.relPath,
        why: formatImportFileError(err),
      });
    }
  });

  for (const f of inspected) {
    const cls = { status: statusByPath.get(f.relPath), prev: vaultManifest[f.relPath] };
    if (await cameWithoutWords(archiveDir, f, cls)) statusByPath.set(f.relPath, 'changed');
  }

  // Build folder summaries
  const foldersOut = orderedFolders.map((fp) => {
    const list = subtreeByFolder.get(fp) || [];
    const { suggest, chapters } = suggestionByFolder.get(fp);
    let notes = 0;
    let words = 0;
    let attachments = 0;
    let countNew = 0;
    let countChanged = 0;
    let countSame = 0;
    let countConflict = 0;

    for (const f of list) {
      const st = statusByPath.get(f.relPath);
      if (!st) continue;
      if (f.isNote) notes += 1;
      else attachments += 1;
      words += f.words;
      if (st === 'new') countNew += 1;
      else if (st === 'changed') countChanged += 1;
      else if (st === 'same') countSame += 1;
      else if (st === 'conflict') countConflict += 1;
    }

    const entry = {
      path: fp,
      name: fp ? path.posix.basename(fp) : (path.basename(resolvedVault) || 'Vault root'),
      depth: fp ? fp.split('/').length : 0,
      notes,
      words,
      attachments,
      new: countNew,
      changed: countChanged,
      same: countSame,
      conflict: countConflict,
      suggest,
      allowAgents: false,
      ...agesOf(directByFolder.get(fp) || []), // of what lies in it, not in a folder in it
    };
    if (suggest === 'manuscript' && chapters) {
      entry.chapters = chapters;
    }
    return entry;
  });

  // Vault-wide totals (computed once over unique discovered files)
  const totals = {
    files: statusByPath.size,
    notes: 0,
    words: 0,
    attachments: 0,
    new: 0,
    changed: 0,
    same: 0,
    conflict: 0,
    skipped: skipped.length,
    folders: foldersOut.length,
    totalDiscovered: statusByPath.size + skipped.length,
  };
  for (const f of inspected) {
    const st = statusByPath.get(f.relPath);
    if (!st) continue;
    if (f.isNote) totals.notes += 1;
    else totals.attachments += 1;
    totals.words += f.words;
    if (st === 'new') totals.new += 1;
    else if (st === 'changed') totals.changed += 1;
    else if (st === 'same') totals.same += 1;
    else if (st === 'conflict') totals.conflict += 1;
  }

  return {
    vaultPath: resolvedVault,
    folders: foldersOut,
    totals,
    skipped,
    notUnderstood,
    ms: Math.round((performance.now() - t0) * 100) / 100,
  };
}


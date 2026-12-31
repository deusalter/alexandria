import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import AdmZip from 'adm-zip';
import { parseDocument } from 'htmlparser2';
import {
  safeResolve,
  ensureDir,
  atomicWriteFile,
  atomicWriteJson,
  readJsonIfExists,
  slugify,
  todayIso,
  wordCount,
} from '../fs-atomic.mjs';
import { importEpubBuffer } from '../epub.mjs';
import { importBuffer } from '../import/index.mjs';
import { findDuplicateWork } from '../import/works.mjs';
import { mergePreservedUserMeta } from '../import/common.mjs';
import { getActiveArchiveIndex, notifyArchiveChanged } from '../index-db.mjs';
import { activeImports, pendingImportTokens, isObsidianImportRunning } from './obsidian-state.mjs';
export { isObsidianImportRunning };
import { parseMarkdown } from './markdown.mjs';
import { notesRootDir, syncNoteIndex } from './index-db.mjs';
import { filesOf } from './moved-outside.mjs';
import { withTemplateLock } from './templates.mjs';
import { agentAccess, chaptersNumbered, closeNotesToCome, readPrivacyDoc, setFoldersAgentAccess, setEntityAgentAccess } from './privacy.mjs';
import { placeAmongNotes } from './safe-names.mjs';
import { onDisk, sameName } from './same-name.mjs';
import { besideChapters, isPart } from './novel-folders.mjs';
import { longformFor, notListed } from './longform.mjs';
import { homesOf, inOrder, inParts, movedFolder, whereTheyWere } from './chapters-moved.mjs';
import { daysHere } from './days-here.mjs';
import { wordsIn } from '../../ui/studio/count.js';
import { dayAtHead } from '../../ui/js/mind/day-names.js';
import { copyOfChapter, copyOfNote, besideWhichKept, idsOfEntries, isKeptFromObsidian, keptBeside } from '../sync/pages.mjs';
import { noteOwnAppPaths } from '../sync/folder-arrival.mjs';
import { chaptersForRules, getExclusions, loadArchiveExclusionMap, matchExclusion, takenEntryIds } from '../memory/privacy.mjs';
import { FIRST, numberingOf } from '../manuscripts/chapter-numbers.mjs';
import { formatChapterId, formatChapterKey, lastNumberIn } from '../manuscripts/paths.mjs';
import { isChapterRef } from '../manuscripts/shared-numbers.mjs';
import {
  MAX_SAVED_REPORTS,
  COPY_CONCURRENCY,
  STREAM_THRESHOLD_BYTES,
  MAX_TEXT_IMPORT_BYTES,
  NON_FILE_HASH_SENTINEL,
  SOURCE_DOC_EXTS,
  ANY_DATE_IN_NAME_RE,
  sha256,
  sha256FileStream,
  decodeStrictUtf8,
  isValidIsoDate,
  parseIsoDateCandidate,
  mtimeToIsoDate,
  naturalCompare,
  yamlScalar,
  mapConcurrent,
  formatImportFileError,
  statIfExists,
  hashFileIfExists,
  validateObsidianVaultPath,
  validateFolderChoices,
  nameDays,
  walkVaultReadOnly,
  cameWithoutWords,
  isWordless,
  NO_WORDS,
  readManifest,
  recordImportedFile,
  recordMoved,
  writeManifest,
  appendManifestJournal,
  clearManifestJournal,
  listObsidianReports,
  extractChapterOrder,
  cleanChapterTitle,
  manuscriptTitles,
  orderWithParts,
  asChapter,
  classifyFileAgainstArchive,
  cameWithoutProperties,
  pickConflictSiblingPath,
  pickConflictFolderPath,
  toArchiveRelPosix,
  templatesOfVault,
  templatePlaces,
  hasTemplaterCommands,
  dryRunObsidianVault,
} from './obsidian-scan.mjs';

export {
  validateObsidianVaultPath,
  validateFolderChoices,
  dryRunObsidianVault,
  listObsidianReports,
};

const HTML_FORBIDDEN_TAGS = new Set([
  'script', 'style', 'noscript', 'svg', 'iframe', 'object', 'embed',
  'link', 'meta', 'head', 'template', 'audio', 'video', 'canvas',
  'form', 'input', 'button', 'select', 'textarea', 'nav',
]);
const HTML_HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const HTML_BLOCK_TAGS = new Set([
  'p', 'div', 'section', 'article', 'main', 'blockquote', 'pre',
  'li', 'dt', 'dd', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
]);
const BOOKCLOTH_PALETTE = [
  '#3c4f5c', '#6e2e32', '#354d3e', '#8c6a32', '#2b3a55', '#5a4334',
  '#5c6b57', '#4e374b', '#3b3b3d', '#7c432e', '#465446', '#61483b',
];

const importQueues = new Map();

function enqueueImport(archiveDir, fn) {
  const key = path.resolve(archiveDir);
  const prev = importQueues.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  importQueues.set(key, next.catch(() => {}));
  return next;
}

/**
 * Request an in-flight (and any queued) Obsidian import for `archiveDir` to stop cleanly
 * between files. Everything already copied stays on disk with its privacy exclusions and
 * manifest intact.
 */
export function stopObsidianImport(archiveDir) {
  const key = path.resolve(archiveDir);
  const state = activeImports.get(key);
  const queued = pendingImportTokens.get(key);
  let stoppedQueued = false;
  if (queued && queued.size > 0) {
    for (const tok of queued) {
      tok.stopping = true;
      stoppedQueued = true;
    }
  }
  if (!state || !state.running) {
    return { stopping: stoppedQueued, running: false };
  }
  state.stopping = true;
  return {
    stopping: true,
    running: true,
    done: state.done,
    total: state.total,
    folder: state.folder,
  };
}

/**
 * Register a pending import token before async pre-flight validation so a concurrent
 * `stopObsidianImport()` cancels the import even while its vault path is being checked.
 */
export function registerPendingObsidianImport(archiveDir) {
  const key = path.resolve(archiveDir);
  const token = { stopping: false };
  if (!pendingImportTokens.has(key)) pendingImportTokens.set(key, new Set());
  pendingImportTokens.get(key).add(token);
  return token;
}

export function releasePendingObsidianImport(archiveDir, token) {
  if (!token) return;
  const key = path.resolve(archiveDir);
  const set = pendingImportTokens.get(key);
  if (set) {
    set.delete(token);
    if (set.size === 0) pendingImportTokens.delete(key);
  }
}

/**
 * Record an error for an idle archive (e.g. a failed pre-flight validation on `/run`)
 * so `/progress` clears any stale `lastReport` and exposes `lastError`.
 * Never clobbers an import that is currently running.
 */
export function recordObsidianImportFailure(archiveDir, err, vaultPath = '') {
  const key = path.resolve(archiveDir);
  const existing = activeImports.get(key);
  if (existing && existing.running) return;
  activeImports.set(key, {
    running: false,
    stopping: false,
    done: 0,
    total: 0,
    folder: '',
    vaultPath: typeof vaultPath === 'string' ? vaultPath : '',
    startedAt: null,
    lastReport: null,
    lastError: err?.message || String(err),
  });
}

/**
 * Inspect whether an Obsidian import is currently running for `archiveDir`,
 * returning live progress (or `{ running: false, lastReport?, lastError? }` when idle).
 */
export function getObsidianImportProgress(archiveDir) {
  const key = path.resolve(archiveDir);
  const state = activeImports.get(key);
  if (state && state.running) {
    return {
      running: true,
      stopping: Boolean(state.stopping),
      done: state.done,
      total: state.total,
      folder: state.folder,
      startedAt: state.startedAt,
    };
  }
  const pending = pendingImportTokens.get(key);
  if (pending && pending.size > 0) {
    return {
      running: true,
      stopping: [...pending].some((t) => t.stopping),
      done: 0,
      total: 0,
      folder: '',
      startedAt: null,
    };
  }
  if (!state) {
    return { running: false, stopping: false };
  }
  return {
    running: false,
    stopping: false,
    ...(state.lastReport ? { lastReport: state.lastReport } : {}),
    ...(state.lastError ? { lastError: state.lastError } : {}),
  };
}

function safeNotifyArchive(archiveDir) {
  try {
    Promise.resolve(notifyArchiveChanged(archiveDir, null)).catch(() => {});
  } catch {
    // Non-fatal if unified archive index is not active
  }
}

async function renameWithRetry(srcAbs, dstAbs) {
  let lastErr = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await fsp.rename(srcAbs, dstAbs);
      return;
    } catch (err) {
      lastErr = err;
      if (err && (err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY')) {
        await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

async function removeWithRetry(targetAbs) {
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await fsp.rm(targetAbs, { force: true });
      return true;
    } catch (err) {
      if (err && (err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY')) {
        await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
        continue;
      }
      return false;
    }
  }
  return false;
}

/**
 * Recover any interrupted two-phase manuscript chapter renames recorded in
 * `<msDir>/.reorg-plan.json` before reading `manuscript.json` or scanning `msDir`.
 *
 * Phases:
 * - `phase-a`: roll back any already-moved `tmpFile -> oldFile` (never overwriting an existing file).
 * - `phase-b`: finish any remaining `tmpFile -> newFile` (never touching `oldFile` and never overwriting
 *   an existing file), then update `manuscript.json` / manifest pointers if not already stamped with `reorgId`.
 * - `done`: all file renames completed; touch ZERO chapter files, only finish metadata/manifest if
 *   not yet stamped with `reorgId`, then remove `.reorg-plan.json`.
 */
export async function recoverPendingChapterRenames(msDir, metaPath, { msId = null, vaultFiles = null, journalFile = null } = {}) {
  const planPath = safeResolve(msDir, '.reorg-plan.json');
  const plan = await readJsonIfExists(planPath, null).catch(() => null);
  if (!plan || !Array.isArray(plan.renames)) return;

  const phase = typeof plan.phase === 'string' ? plan.phase : 'legacy';
  const reorgId = typeof plan.reorgId === 'string' && plan.reorgId ? plan.reorgId : null;
  const planMsId = msId || plan.msId || null;

  if (phase === 'phase-a') {
    // Roll back any files moved to tmpFile during Phase A back to oldFile without overwriting
    let allClean = true;
    for (const r of plan.renames) {
      if (!r || !r.oldFile || !r.tmpFile) continue;
      const oldAbs = safeResolve(msDir, r.oldFile);
      const tmpAbs = safeResolve(msDir, r.tmpFile);
      if (await statIfExists(tmpAbs)) {
        if (!(await statIfExists(oldAbs))) {
          await renameWithRetry(tmpAbs, oldAbs);
        } else {
          allClean = false;
        }
      }
    }
    if (allClean) {
      await removeWithRetry(planPath);
    }
    return;
  }

  // `phase-b`, `done`, or `legacy`: NEVER move oldFile -> tmpFile!
  // For `phase-b` / `legacy`, only finish any remaining tmpFile -> newFile without overwriting existing files.
  let hasUnresolvedCollision = false;
  if (phase !== 'done') {
    for (const r of plan.renames) {
      if (!r || !r.tmpFile || !r.newFile) continue;
      const tmpAbs = safeResolve(msDir, r.tmpFile);
      const newAbs = safeResolve(msDir, r.newFile);
      if (await statIfExists(tmpAbs)) {
        if (!(await statIfExists(newAbs))) {
          await renameWithRetry(tmpAbs, newAbs);
        } else {
          hasUnresolvedCollision = true;
        }
      }
    }
  }

  if (hasUnresolvedCollision) return;

  // Update manuscript.json file pointers ONLY if it was not already updated for this reorgId. A plan that waits for the next
  // import (below) says so itself: an earlier manuscript.json that you go back to has the earlier files beside it.
  const meta = await readJsonIfExists(metaPath, null).catch(() => null);
  const metaAlreadyApplied = plan.metaApplied === true || Boolean(reorgId && meta && meta.lastReorgId === reorgId);
  if (meta && Array.isArray(meta.chapters) && !metaAlreadyApplied) {
    const byOld = new Map(
      plan.renames
        .filter((r) => r && r.oldFile && r.newFile)
        .map((r) => [r.oldFile.toLowerCase(), r])
    );
    let touched = false;
    for (const ch of meta.chapters) {
      if (ch && typeof ch.file === 'string') {
        const entry = byOld.get(ch.file.toLowerCase());
        if (entry && entry.newFile !== ch.file) {
          ch.file = entry.newFile;
          if (entry.newId && entry.newId !== ch.id && plan.numbering) meta.numbering = plan.numbering; // the rules know it already
          if (entry.newId) ch.id = entry.newId;
          if (typeof entry.newN === 'number') ch.n = entry.newN;
          touched = true;
        }
      }
    }
    if (touched || reorgId) {
      if (reorgId) meta.lastReorgId = reorgId;
      await atomicWriteJson(metaPath, meta);
    }
  }

  // Update manifest pointers for any tracked vault chapters whose journal update hadn't run before crash. Not once you went
  // back to a day before that import: the chapters have their earlier files, and the manifest names these.
  const wentBack = plan.metaApplied === true && reorgId && meta && meta.lastReorgId !== reorgId;
  if (vaultFiles && planMsId && !wentBack) {
    if (Array.isArray(plan.journalEntries) && plan.journalEntries.length > 0) {
      for (const je of plan.journalEntries) {
        if (!je || !je.relPath || !je.record || typeof je.record !== 'object') continue;
        const cur = vaultFiles[je.relPath];
        if (reorgId && cur && cur.reorgId === reorgId) continue;
        const updatedRec = {
          ...je.record,
          ...(reorgId ? { reorgId } : {}),
        };
        if (typeof journalFile === 'function') {
          await journalFile(je.relPath, updatedRec);
        } else {
          vaultFiles[je.relPath] = updatedRec;
        }
      }
    } else {
      for (const r of plan.renames) {
        if (!r || !r.oldFile || !r.newFile || !r.relPath) continue;
        const rec = vaultFiles[r.relPath];
        if (!rec || rec.action !== 'manuscript') continue;
        if (reorgId && rec.reorgId === reorgId) continue;
        const expectedOld = `manuscripts/${planMsId}/${r.oldFile}`;
        if (typeof rec.destRelPath === 'string' && rec.destRelPath.toLowerCase() === expectedOld.toLowerCase()) {
          const updatedRec = {
            ...asChapter(rec, plan.numbering || rec.numbering),
            destRelPath: `manuscripts/${planMsId}/${r.newFile}`,
            ...(r.newId ? { chapterId: r.newId } : {}),
            ...(typeof r.newN === 'number' ? { chapterN: r.newN } : {}),
            ...(reorgId ? { reorgId } : {}),
          };
          if (typeof journalFile === 'function') {
            await journalFile(r.relPath, updatedRec);
          } else {
            vaultFiles[r.relPath] = updatedRec;
          }
        }
      }
    }
  }

  // If called from Studio (without vaultFiles) while vault manifest pointers still need updating,
  // stamp phase='done' and keep .reorg-plan.json so the next Obsidian import updates its manifest cleanly.
  const hasPendingManifestPointers =
    !vaultFiles &&
    (Boolean(Array.isArray(plan.journalEntries) && plan.journalEntries.length > 0) ||
      plan.renames.some((r) => r && r.relPath));
  if (hasPendingManifestPointers) {
    const metaApplied = metaAlreadyApplied || Array.isArray(meta?.chapters);
    if (phase !== 'done' || metaApplied !== (plan.metaApplied === true)) {
      await atomicWriteJson(planPath, { ...plan, phase: 'done', metaApplied });
    }
    return;
  }

  await removeWithRetry(planPath);
}

async function atomicCopyFileStream(srcAbs, destAbs) {
  const dir = path.dirname(destAbs);
  await ensureDir(dir);
  const tmpName = `.${path.basename(destAbs)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const tmpPath = path.join(dir, tmpName);
  try {
    await pipeline(fs.createReadStream(srcAbs), fs.createWriteStream(tmpPath));
    let lastErr = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        await fsp.rename(tmpPath, destAbs);
        return;
      } catch (err) {
        lastErr = err;
        if (err && (err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY')) {
          await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  } catch (err) {
    try { await fsp.unlink(tmpPath); } catch {}
    throw err;
  }
}

// ---------- Folder choice inheritance ----------

function buildChoiceResolver(validatedChoices) {
  // The folder may be spelled another way than when you chose. Of two side by side each has its own choice.
  const byFolder = new Map(validatedChoices.map((c) => [c.path, c]));
  const byName = new Map();
  for (const c of validatedChoices) if (byName.get(sameName(c.path))?.allowAgents !== false) byName.set(sameName(c.path), c);
  const choiceFor = (folder) => byFolder.get(folder) || byName.get(sameName(folder));

  function ancestorChain(folderPath) {
    const out = [];
    if (folderPath) {
      const parts = folderPath.split('/');
      for (let i = parts.length; i >= 1; i--) {
        out.push(parts.slice(0, i).join('/'));
      }
    }
    out.push('');
    return out;
  }

  return function resolveChoice(folderPath) {
    const chain = ancestorChain(folderPath);
    let action = 'notes';
    let actionOwner = folderPath;
    let actionConfig = null;
    for (const anc of chain) {
      const cfg = choiceFor(anc);
      if (cfg && cfg.action !== undefined) {
        action = cfg.action;
        actionOwner = anc;
        actionConfig = cfg;
        break;
      }
    }

    let allowAgents = false;
    for (const anc of chain) {
      const cfg = choiceFor(anc);
      if (cfg && cfg.allowAgents !== undefined) {
        allowAgents = cfg.allowAgents === true;
        break;
      }
    }

    return {
      action,
      allowAgents,
      actionOwner,
      actionConfig,
    };
  };
}

// ---------- Source document text extraction (no scripts/styles, zero new deps) ----------

function deterministicShelfStyle(id, title, pages) {
  const hash = crypto.createHash('sha256').update(`${id}:${title}`).digest();
  const spineColor = BOOKCLOTH_PALETTE[hash[0] % BOOKCLOTH_PALETTE.length];
  const heightMm = 190 + (hash[1] % 51);
  const spineMm = Math.max(8, Math.min(68, Math.round(pages * 0.055 + 4)));
  return { spineColor, heightMm, spineMm };
}

function computeAuthorSort(author) {
  const s = String(author || '').trim();
  if (!s) return 'Unknown';
  if (s.includes(',')) return s;
  const parts = s.split(/\s+/);
  if (parts.length <= 1) return s;
  return `${parts[parts.length - 1]}, ${parts.slice(0, -1).join(' ')}`;
}

/** Who wrote it, as people say it in properties: `Ana Marin`, `"[[People/Ana Marin|Ana]]"`, or a list of these. */
function authorOf(data) {
  const said = [data?.author, data?.authors].map((x) => (Array.isArray(x) ? x : [x])
    .filter((name) => typeof name === 'string')
    .map((name) => name.replace(/\[\[(?:[^\]|]*[|/])?([^\]|/]*)\]\]/g, '$1').replace(/^\[+([^\]]*)\]+$/, '$1').replace(/\.md$/, '').trim())
    .filter(Boolean).join(' & '));
  return said.find(Boolean) || 'Unknown';
}

function markdownToBookBlocks(text, name) {
  const parsed = parseMarkdown(text, { fallbackTitle: name });
  const body = text.slice(parsed.frontMatter.endOffset || 0).replace(/\r\n?/g, '\n');
  const rawParas = body.split(/\n{2,}/);
  const blocks = [];

  for (const para of rawParas) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    const hMatch = /^#{1,6}\s+(.+?)\s*#*$/.exec(trimmed);
    if (hMatch) {
      blocks.push({ kind: 'h', text: hMatch[1].trim() });
      continue;
    }
    if (/^>\s?/.test(trimmed)) {
      const qText = trimmed
        .split('\n')
        .map((l) => l.replace(/^>\s?/, '').trim())
        .filter(Boolean)
        .join(' ');
      if (qText) blocks.push({ kind: 'quote', text: qText });
      continue;
    }
    const clean = trimmed.replace(/\s+/g, ' ').trim();
    if (clean) blocks.push({ kind: 'p', text: clean });
  }
  return { parsed, blocks };
}

function htmlToBookBlocks(htmlText) {
  const doc = parseDocument(htmlText);
  let htmlTitle = '';
  const blocks = [];

  function extractText(node) {
    if (!node) return '';
    if (node.type === 'text') return node.data || '';
    if (node.type === 'tag' || node.type === 'script' || node.type === 'style') {
      const tag = String(node.name || '').toLowerCase();
      if (HTML_FORBIDDEN_TAGS.has(tag)) return '';
      if (tag === 'br') return ' ';
      return (node.children || []).map(extractText).join('');
    }
    return '';
  }

  function hasBlockChild(node) {
    return (node.children || []).some(
      (c) => (c.type === 'tag') && HTML_BLOCK_TAGS.has(String(c.name || '').toLowerCase())
    );
  }

  function walk(node) {
    if (!node) return;
    if (node.type === 'tag' || node.type === 'script' || node.type === 'style') {
      const tag = String(node.name || '').toLowerCase();
      if (tag === 'title' && !htmlTitle) {
        const t = (node.children || [])
          .filter((c) => c.type === 'text')
          .map((c) => c.data || '')
          .join('')
          .replace(/\s+/g, ' ')
          .trim();
        if (t) htmlTitle = t;
        return;
      }
      if (HTML_FORBIDDEN_TAGS.has(tag)) return;
      if (HTML_HEADING_TAGS.has(tag)) {
        const t = extractText(node).replace(/\s+/g, ' ').trim();
        if (t) {
          if (!htmlTitle && tag === 'h1') htmlTitle = t;
          blocks.push({ kind: 'h', text: t });
        }
        return;
      }
      if (tag === 'blockquote') {
        const t = extractText(node).replace(/\s+/g, ' ').trim();
        if (t) blocks.push({ kind: 'quote', text: t });
        return;
      }
      if ((tag === 'p' || tag === 'li' || tag === 'pre') || (HTML_BLOCK_TAGS.has(tag) && !hasBlockChild(node))) {
        const t = extractText(node).replace(/\s+/g, ' ').trim();
        if (t) blocks.push({ kind: 'p', text: t });
        return;
      }
    }
    if (node.children) {
      for (const ch of node.children) walk(ch);
    }
  }

  walk(doc);
  return { title: htmlTitle, blocks };
}

function decodeXmlEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));
}

function docxBufferToBlocks(buf) {
  try {
    const zip = new AdmZip(buf);
    const entry = zip.getEntry('word/document.xml');
    if (!entry) return [];
    const xml = entry.getData().toString('utf8');
    const blocks = [];
    const paraRe = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
    let pm;
    while ((pm = paraRe.exec(xml)) !== null) {
      const inner = pm[1];
      const texts = [];
      const tRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
      let tm;
      while ((tm = tRe.exec(inner)) !== null) {
        texts.push(decodeXmlEntities(tm[1]));
      }
      const line = texts.join('').replace(/\s+/g, ' ').trim();
      if (line) {
        const isHeading = /<w:pStyle\b[^>]*w:val="Heading/i.test(inner);
        blocks.push({ kind: isHeading ? 'h' : 'p', text: line });
      }
    }
    return blocks;
  } catch {
    return [];
  }
}

// ---------- Existing memory/yours scanner ----------

async function scanExistingMemories(archiveDir) {
  const yourDir = safeResolve(archiveDir, 'memory', 'yours');
  const existingFiles = new Set();
  let entries = [];
  try {
    entries = await fsp.readdir(yourDir, { withFileTypes: true });
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }
  for (const entry of entries) {
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) existingFiles.add(entry.name.toLowerCase());
  }
  return { existingIds: await takenEntryIds(archiveDir), existingFiles };
}

/** What the app itself reads at the head of an entry. A property of yours with one of these names says something else. */
const HEAD_OF_AN_ENTRY = /^(["']?)(id|date|title|kind|links|motifs|turns|source|with|voice)\1(?=[ \t]*:)/;

/**
 * The properties of a daily note as they are written, for the head of its entry. One that the app would take for its own
 * is called `obsidian-<name>` there, unless `said` ({ date, title, kind } of the entry) says the same already.
 */
function propertiesOfDay(text, parsed, said) {
  const { hasFrontMatter, startOffset, endOffset, data } = parsed?.frontMatter || {};
  if (!hasFrontMatter) return '';
  const lines = text.slice(startOffset, endOffset).trimEnd().split('\n').slice(1, -1);
  const kept = [];
  let dropped = false; // what is set in under a line that is left out goes with it
  for (const line of lines) {
    if (dropped && /^(?:[ \t]|-[ \t])/.test(line)) continue;
    const name = HEAD_OF_AN_ENTRY.exec(line)?.[2];
    dropped = Boolean(name) && name in said && String(data[name] ?? '').trim() === said[name];
    if (!dropped) kept.push(name ? line.replace(HEAD_OF_AN_ENTRY, 'obsidian-$2') : line);
  }
  return kept.some((line) => line.trim()) ? kept.join('\n').replace(/^(?:[ \t]*\r?\n)+|\s+$/g, '') : '';
}

function allocateDaybookId(dateStr, slug, existingIds) {
  let id = `h-${dateStr}`;
  if (existingIds.has(id)) {
    const slugId = `h-${dateStr}-${slug}`;
    if (!existingIds.has(slugId)) {
      id = slugId;
    } else {
      let suffix = 2;
      while (existingIds.has(`h-${dateStr}-${suffix}`)) {
        suffix += 1;
      }
      id = `h-${dateStr}-${suffix}`;
    }
  }
  existingIds.add(id);
  return id;
}

function allocateDaybookFilename(dateStr, slug, existingFiles) {
  let filename = `${dateStr}-${slug}.md`;
  if (existingFiles.has(filename.toLowerCase())) {
    let suffix = 2;
    while (existingFiles.has(`${dateStr}-${slug}-${suffix}.md`.toLowerCase())) {
      suffix += 1;
    }
    filename = `${dateStr}-${slug}-${suffix}.md`;
  }
  existingFiles.add(filename.toLowerCase());
  return filename;
}

// ---------- Unknown construct / plugin feature detection ----------

function collectNotUnderstood(file, buf, decoded, parsed, notUnderstood) {
  if (file.ext === '.canvas') {
    notUnderstood.push({
      path: file.relPath,
      kind: 'canvas',
      detail: 'Obsidian Canvas file copied verbatim.',
    });
    return;
  }
  if (file.name.toLowerCase().endsWith('.excalidraw.md') || file.ext === '.excalidraw') {
    notUnderstood.push({
      path: file.relPath,
      kind: 'excalidraw',
      detail: 'Excalidraw drawing file copied verbatim.',
    });
  }
  if ((file.isMarkdown || file.ext === '.txt') && decoded && !decoded.ok) {
    notUnderstood.push({
      path: file.relPath,
      kind: 'non-utf8',
      detail: 'File is not valid UTF-8; copied verbatim as raw bytes.',
    });
    return;
  }
  if (parsed && Array.isArray(parsed.features?.pluginBlocks) && parsed.features.pluginBlocks.length > 0) {
    for (const pb of parsed.features.pluginBlocks) {
      notUnderstood.push({
        path: file.relPath,
        kind: pb.lang || 'plugin-block',
        detail: `Obsidian plugin code block (${pb.lang || 'unknown'}) on line ${pb.line}; kept verbatim.`,
      });
    }
  }
}

// ---------- Main Importer ----------

function buildCancelledReport(vaultPath, today) {
  return {
    id: `imp-${today}-${crypto.randomBytes(4).toString('hex')}`,
    at: new Date().toISOString(),
    vaultPath: typeof vaultPath === 'string' ? vaultPath : '',
    ms: 0,
    stopped: true,
    remaining: 0,
    totalDiscovered: 0,
    copied: 0,
    updated: 0,
    unchanged: 0,
    excluded: 0,
    attachments: 0,
    notesImported: 0,
    manuscripts: [],
    daybookEntries: 0,
    sources: [],
    templates: 0,
    words: 0,
    linksKept: 0,
    unresolved: [],
    notUnderstood: [],
    conflicts: [],
    renamed: [],
    skipped: [],
    errors: [],
    privacy: {
      defaultAllowAgents: false,
      excludedFolders: [],
      allowedFolders: [],
      excludedRefs: [],
    },
  };
}

/**
 * Import an Obsidian vault into the Alexandria archive.
 * Strictly READ-ONLY on `vaultPath`. Atomic writes on archive.
 * Runs a single `syncNoteIndex` + `notifyArchiveChanged` at the end.
 */
export async function importObsidianVault(
  archiveDir,
  { vaultPath, folders = undefined, onProgress = null, _runToken = null } = {}
) {
  const runKey = path.resolve(archiveDir);
  const runToken = _runToken || registerPendingObsidianImport(archiveDir);

  const cleanupToken = () => releasePendingObsidianImport(archiveDir, runToken);

  // Enqueue synchronously BEFORE any await so concurrent calls execute in strict FIFO
  // call order and stopObsidianImport() sees every queued import immediately.
  return enqueueImport(archiveDir, async () => {
    const t0 = performance.now();
    const today = todayIso();

    // If stopped while waiting in the queue (before this run started), exit immediately
    // without overwriting the previous run's lastReport, manifest history, or saved folder choices.
    if (runToken.stopping) {
      cleanupToken();
      return buildCancelledReport(vaultPath, today);
    }

    let resolvedVault;
    let vaultKey;
    let callerProvidedFolders;
    let validatedChoices;
    try {
      ({ vaultPath: resolvedVault, vaultKey } = await validateObsidianVaultPath(archiveDir, vaultPath));
      callerProvidedFolders = Array.isArray(folders) && folders.length > 0;
      validatedChoices = validateFolderChoices(folders ?? []);
    } catch (err) {
      cleanupToken();
      recordObsidianImportFailure(archiveDir, err, vaultPath);
      throw err;
    }

    // Re-check after async path validation in case Stop arrived during validation.
    if (runToken.stopping) {
      cleanupToken();
      return buildCancelledReport(resolvedVault, today);
    }

    const runState = {
      running: true,
      stopping: runToken.stopping,
      done: 0,
      total: 0,
      folder: '',
      vaultPath: resolvedVault,
      startedAt: new Date().toISOString(),
      lastReport: null,
      lastError: null,
    };
    activeImports.set(runKey, runState);

    const isStopping = () => runState.stopping || runToken.stopping;
    let reading = null;

    try {
    const manifest = await readManifest(archiveDir);
    if (!manifest.vaults[vaultKey]) {
      manifest.vaults[vaultKey] = {
        vaultPath: resolvedVault,
        lastImportAt: null,
        folderConfigs: [],
        files: {},
        manuscriptsByFolder: {},
      };
    }
    const vaultEntry = manifest.vaults[vaultKey];
    if (!vaultEntry.files || typeof vaultEntry.files !== 'object') vaultEntry.files = {};
    if (!vaultEntry.manuscriptsByFolder || typeof vaultEntry.manuscriptsByFolder !== 'object') {
      vaultEntry.manuscriptsByFolder = {};
    }

    // Later #3: if re-running without specifying folders, reuse saved folderConfigs for this vault
    const effectiveChoices =
      !callerProvidedFolders && Array.isArray(vaultEntry.folderConfigs) && vaultEntry.folderConfigs.length > 0
        ? validateFolderChoices(vaultEntry.folderConfigs)
        : validatedChoices;

    const explicitAllowFolders = new Set(
      effectiveChoices.filter((c) => c.allowAgents === true).map((c) => sameName(c.path))
    );

    // Clean up any abandoned `.alexandria/.epub-stage-*` directories left by a previously interrupted import
    const dotAlexDir = safeResolve(archiveDir, '.alexandria');
    try {
      for (const name of await fsp.readdir(dotAlexDir)) {
        if (name.startsWith('.epub-stage-')) {
          await fsp.rm(path.join(dotAlexDir, name), { recursive: true, force: true }).catch(() => {});
        }
      }
    } catch {}

    const { files: discoveredFiles, skipped } = await walkVaultReadOnly(resolvedVault);
    await nameDays(resolvedVault, discoveredFiles);
    const totalWork = discoveredFiles.length;
    if (totalWork > 200) reading = getActiveArchiveIndex(archiveDir);
    const totalDiscovered = totalWork + skipped.length;
    runState.total = totalWork;

    placeAmongNotes(discoveredFiles, vaultEntry.files);
    const resolveChoice = buildChoiceResolver(effectiveChoices);

    await appendManifestJournal(archiveDir, {
      type: 'vaultMeta',
      vaultKey,
      vaultPath: resolvedVault,
      folderConfigs: effectiveChoices,
    });

    const journalFile = async (relPath, entry) => {
      recordImportedFile(vaultEntry, relPath, entry);
      await appendManifestJournal(archiveDir, {
        type: 'file',
        vaultKey,
        relPath,
        entry,
      });
    };

    let doneCount = 0;
    let lastProgressAt = 0;
    const emitProgress = (folder, force = false) => {
      runState.done = doneCount;
      runState.total = totalWork;
      runState.folder = folder || '';
      if (reading && (force || doneCount % Math.ceil(totalWork / 100) === 0)) reading.importing(doneCount, totalWork);
      if (typeof onProgress !== 'function') return;
      const now = Date.now();
      const step = totalWork <= 50 ? 1 : Math.max(1, Math.floor(totalWork / 100));
      if (force || doneCount === 0 || doneCount === totalWork || doneCount % step === 0 || now - lastProgressAt >= 40) {
        lastProgressAt = now;
        try {
          onProgress({
            done: doneCount,
            total: totalWork,
            folder: folder || '',
            ...(isStopping() ? { stopping: true } : {}),
          });
        } catch {
          // Never let a listener error abort the import
        }
      }
    };

    emitProgress('', true);

    // Report accumulators
    let copied = 0;
    let updated = 0;
    let unchanged = 0;
    let excluded = 0;
    let attachments = 0;
    const notesBrought = new Set();
    let daybookEntries = 0;
    let templates = 0;
    let totalWords = 0;
    const manuscriptsOut = [];
    const sourcesOut = [];
    const notUnderstood = [];
    const conflicts = [];
    const errors = [];

    // Privacy tracking
    const importedNotesFolders = new Map(); // folderPath -> boolean (allowAgents)
    const entityPrivacyEntries = []; // { ref, kind, label, allowAgents }

    // Track all `notes`-action destination relative paths (inside memory/notes/) for link reporting
    const importedNotePathsForLinks = new Set();

    // Bucket discovered files by effective action
    const notesBucket = [];
    const daybookBucket = [];
    const manuscriptGroups = new Map(); // ownerFolder -> { ownerFolder, config, allowAgents (of any of it), closed: files, chapters: [], extras: [] }
    const sourcesBucket = [];
    const templatesBucket = [];

    // An outline in the folder of a novel is a note, not a chapter, unless it came as one before or says which it is.
    const noChapters = new Set(), longforms = new Map(); // folder -> what Longform says of the novel in it
    for (const [owner, files] of Map.groupBy(discoveredFiles.filter((f) => !f.skill && f.isNote && resolveChoice(f.folder).action === 'manuscript'), (f) => resolveChoice(f.folder).actionOwner)) {
      if (resolveChoice(owner).actionConfig?.chapterOrder) continue;
      const longform = await longformFor(owner, discoveredFiles);
      if (longform) longforms.set(owner, longform);
      for (const file of longform ? notListed(longform, files) : besideChapters(owner, files)) {
        if (vaultEntry.files[file.relPath]?.action === 'manuscript') continue;
        if (longform) {
          noChapters.add(file);
          continue;
        }
        const text = file.isMarkdown && file.size <= MAX_TEXT_IMPORT_BYTES ? await fsp.readFile(file.absPath, 'utf8').catch(() => '') : '';
        if (extractChapterOrder(file, parseMarkdown(text, { fallbackTitle: file.stem }).frontMatter?.data) === null) noChapters.add(file);
      }
    }

    for (const file of discoveredFiles) {
      if (isStopping()) break;
      const choice = resolveChoice(file.folder);
      if (choice.action === 'exclude') {
        excluded += 1;
        doneCount += 1;
        emitProgress(file.folder);
        continue;
      }

      if (file.skill || choice.action === 'notes') {
        notesBucket.push({ file, allowAgents: choice.allowAgents });
      } else if (choice.action === 'daybook') {
        if (file.isNote) {
          daybookBucket.push({ file, allowAgents: choice.allowAgents });
        } else {
          // Preserve non-note attachments inside daybook folders under memory/notes
          notesBucket.push({ file, allowAgents: choice.allowAgents });
        }
      } else if (choice.action === 'manuscript') {
        const owner = choice.actionOwner;
        if (!manuscriptGroups.has(owner)) {
          manuscriptGroups.set(owner, {
            ownerFolder: owner,
            config: choice.actionConfig,
            allowAgents: false,
            closed: new Set(),
            chapters: [],
            extras: [],
          });
        }
        const grp = manuscriptGroups.get(owner);
        if (file.isNote && !noChapters.has(file)) {
          grp.chapters.push(file);
          if (choice.allowAgents) grp.allowAgents = true;
          else grp.closed.add(file);
        } else {
          notesBucket.push({ file, allowAgents: choice.allowAgents });
        }
      } else if (choice.action === 'sources') {
        if (SOURCE_DOC_EXTS.has(file.ext)) {
          sourcesBucket.push({ file, allowAgents: choice.allowAgents });
        } else {
          notesBucket.push({ file, allowAgents: choice.allowAgents });
        }
      } else if (choice.action === 'templates') {
        // A picture beside the templates is a file among the notes, as everywhere.
        if (file.isMarkdown) templatesBucket.push(file);
        else notesBucket.push({ file, allowAgents: false }); // nobody was asked whether agents may read it
      }
    }

    const folderAt = (file) => file.at.split('/').slice(0, -1).join('/'); // among the notes, where a name may have changed
    const openedHere = new Set(); // the folders you opened yourself, by what they are called there
    const recordNotesFolderPrivacy = (file, allowAgents) => {
      const folderPath = folderAt(file), inVault = file.folder.split('/');
      // Root-level files (`folderPath === ''`) use per-note exclusions (`note:<relPath>`)
      // rather than `note-folder:.` so pre-existing Alexandria root notes keep their privacy setting.
      if (!folderPath) return;
      if (explicitAllowFolders.has(sameName(file.folder))) openedHere.add(folderPath);
      if (!importedNotesFolders.has(folderPath)) {
        importedNotesFolders.set(folderPath, allowAgents === true);
      } else if (allowAgents !== true) {
        // Deny wins if conflicting files ever land in the same folder
        importedNotesFolders.set(folderPath, false);
      }
      const parts = folderPath.split('/');
      for (let i = 1; i < parts.length; i++) {
        const anc = parts.slice(0, i).join('/');
        const ancChoice = resolveChoice(inVault.slice(0, i).join('/'));
        if (explicitAllowFolders.has(sameName(inVault.slice(0, i).join('/')))) openedHere.add(anc);
        if (ancChoice.action === 'notes' && !importedNotesFolders.has(anc)) {
          importedNotesFolders.set(anc, ancChoice.allowAgents === true);
        }
      }
    };

    // ----- 0. Pre-write fail-closed privacy exclusions BEFORE any notes hit disk (B5, B6, Later #2) -----
    const rootNoteExclusions = [];
    for (const { file, allowAgents } of notesBucket) {
      if (file.folder) {
        recordNotesFolderPrivacy(file, allowAgents);
      } else if (!allowAgents) {
        rootNoteExclusions.push({
          ref: `note:${file.at}`,
          kind: 'linked-note',
          label: file.name,
          allowAgents: false,
        });
      }
    }

    // Sort shallowest-first so child allow overrides see ancestor exclusions.
    // B6: NEVER remove an existing user exclusion in privacy/exclusions.json on re-import
    // (neither on the imported folder itself nor on any subfolder). Only apply denials
    // (`allowAgents: false`) or explicit `allowAgents: true` on folders not already excluded.
    const entityExistsOnDisk = async (item, getLiveMemoryIdsLower, read) => {
      if (!item || typeof item.ref !== 'string' || !item.ref.trim()) return false;
      const ref = item.ref.trim();
      try {
        if (item.kind === 'work') {
          return Boolean(await statIfExists(safeResolve(archiveDir, 'books', ref, 'meta.json')));
        }
        if (item.kind === 'manuscript') {
          return Boolean(await statIfExists(safeResolve(archiveDir, 'manuscripts', ref, 'manuscript.json')));
        }
        if (item.kind === 'memory') {
          const liveIds = await getLiveMemoryIdsLower();
          return liveIds.has(ref.toLowerCase());
        }
        if (ref.startsWith('note:')) {
          const rel = ref.slice(5);
          if (!rel) return false;
          return (await onDisk(notesRootDir(archiveDir), rel, read)).length > 0;
        }
      } catch {
        return false;
      }
      return false;
    };

    const PRIVACY_BATCH_SIZE = 32;
    const ensureEntityExclusions = async (items) => {
      // Re-read live privacy/exclusions.json so exclusions set manually via API mid-import
      // are recognised as already present and never rolled back if Stop fires mid-chunk.
      const livePriv = await readPrivacyDoc(archiveDir);
      const liveExcluded = new Set(livePriv.items.map((x) => sameName(x.ref)));
      const liveAllow = new Set(livePriv.allow.map((x) => sameName(x.ref)));
      const needed = [];
      const seen = new Set();
      for (const item of items) {
        if (!item || item.allowAgents || typeof item.ref !== 'string' || !item.ref.trim()) continue;
        const name = sameName(item.ref.trim());
        if (seen.has(name)) continue;
        if (liveExcluded.has(name) && !liveAllow.has(name)) continue;
        seen.add(name);
        needed.push(item);
      }
      if (needed.length === 0) return [];
      await setEntityAgentAccess(archiveDir, needed);
      return needed;
    };
    const rollbackUnwrittenExclusions = async (addedItems, startedRefsLower) => {
      let liveMemoryIdsLower = null;
      const getLiveMemoryIdsLower = async () => {
        if (!liveMemoryIdsLower) {
          const { carried, given } = await idsOfEntries(safeResolve(archiveDir, 'memory', 'yours'));
          liveMemoryIdsLower = new Set([...carried, ...given.keys()].map((id) => id.toLowerCase()));
        }
        return liveMemoryIdsLower;
      };
      const toRemove = [], read = new Map();
      for (const item of addedItems) {
        if (startedRefsLower.has(item.ref.trim().toLowerCase())) continue;
        // Never remove an exclusion for an entity that already exists on disk (e.g. a re-imported
        // work, daybook entry, or note whose exclusion may also have been set manually mid-import).
        if (await entityExistsOnDisk(item, getLiveMemoryIdsLower, read)) continue;
        toRemove.push(item);
      }
      if (toRemove.length === 0) return;
      await setEntityAgentAccess(
        archiveDir,
        toRemove.map((item) => ({ ref: item.ref, kind: item.kind, label: item.label, allowAgents: true }))
      ).catch(() => {});
    };

    const existingPriv = await readPrivacyDoc(archiveDir);
    const existingExcludedRefs = new Set(existingPriv.items.map((x) => sameName(x.ref)));

    const notesPrivacyEntries = [...importedNotesFolders.entries()]
      .sort(([a], [b]) => {
        const da = a ? a.split('/').length : 0;
        const db = b ? b.split('/').length : 0;
        return da !== db ? da - db : naturalCompare(a, b);
      })
      .map(([folder, allowAgents]) => ({ folder, allowAgents }));

    const notesPrivacyToApply = notesPrivacyEntries.filter(
      (e) =>
        !e.allowAgents ||
        (openedHere.has(e.folder) && !existingExcludedRefs.has(sameName(`note-folder:${e.folder}`)))
    );

    if (notesPrivacyToApply.length > 0) {
      await setFoldersAgentAccess(archiveDir, notesPrivacyToApply);
    }
    if (rootNoteExclusions.length > 0) {
      await setEntityAgentAccess(archiveDir, rootNoteExclusions);
      entityPrivacyEntries.push(...rootNoteExclusions);
    }
    // Nothing of it is opened to agents: then neither is what another program puts among the notes later, in a new folder
    // or at the top, where none of the rules above reaches. Once for a vault: you may have opened it all since.
    if (!vaultEntry.closedToCome && !isStopping() && notesBucket.length > 0 && notesBucket.every((x) => !x.allowAgents)) {
      await closeNotesToCome(archiveDir, (await filesOf(archiveDir)).names);
      vaultEntry.closedToCome = true;
      await appendManifestJournal(archiveDir, { type: 'vaultMeta', vaultKey, closedToCome: true });
    }

    // ----- 1. Process `notes` bucket (concurrent atomic byte-for-byte copy) -----
    const notesRoot = notesRootDir(archiveDir);
    const importedOwnFiles = new Set();
    const importedOwnFolders = new Set();
    const rememberImportedNotePath = (relUnderNotes) => {
      if (!relUnderNotes) return;
      importedOwnFiles.add(relUnderNotes);
      const parts = relUnderNotes.split('/');
      for (let i = 1; i < parts.length; i += 1) {
        importedOwnFolders.add(parts.slice(0, i).join('/'));
      }
    };
    await mapConcurrent(notesBucket, COPY_CONCURRENCY, async ({ file, allowAgents }) => {
      if (isStopping()) return;
      try {

        const useStream = !file.isNote || file.size > STREAM_THRESHOLD_BYTES;
        let buf = null;
        let srcHash;
        let decoded = null;
        let parsed = null;
        let fileWords = 0;

        if (useStream) {
          srcHash = await sha256FileStream(file.absPath);
        } else {
          buf = await fsp.readFile(file.absPath);
          srcHash = sha256(buf);
          decoded = (file.isMarkdown || file.ext === '.txt') ? decodeStrictUtf8(buf) : null;
          parsed = file.isMarkdown && decoded?.ok
            ? parseMarkdown(decoded.text, { fallbackTitle: file.stem || file.name })
            : null;
          fileWords = parsed ? parsed.words : (file.ext === '.txt' && decoded?.ok ? wordCount(decoded.text) : 0);
        }

        collectNotUnderstood(file, buf, decoded, parsed, notUnderstood);

        const cls = await classifyFileAgainstArchive(archiveDir, vaultEntry.files, file, srcHash, 'notes');
        const destAbs = safeResolve(notesRoot, ...file.at.split('/'));
        const destRel = `memory/notes/${file.at}`;

        const writeDest = async (targetAbs) => {
          if (useStream) {
            await atomicCopyFileStream(file.absPath, targetAbs);
          } else {
            await atomicWriteFile(targetAbs, buf);
          }
          // It keeps the day you last wrote in it: your notes stand in that order, and not as they happened to be copied.
          if (file.mtimeMs > 0) await fsp.utimes(targetAbs, new Date(), new Date(file.mtimeMs)).catch(() => {});
          const writtenRel = toArchiveRelPosix(archiveDir, targetAbs);
          if (writtenRel.startsWith('memory/notes/')) {
            rememberImportedNotePath(writtenRel.slice('memory/notes/'.length));
          }
        };

        if (cls.status === 'same') {
          unchanged += 1;
          if (!cls.prev) {
            await journalFile(file.relPath, {
              action: 'notes',
              sourceSha256: srcHash,
              destRelPath: destRel,
              destSha256: srcHash,
              importedAt: new Date().toISOString(),
            });
          }
          if (file.isMarkdown) importedNotePathsForLinks.add(file.at);
        } else if (cls.status === 'conflict') {
          const siblingAbs =
            cls.conflictReason === 'destination-parent-is-file' && cls.blockingAncestor
              ? await pickConflictFolderPath(notesRoot, cls.blockingAncestor, file.at, today)
              : await pickConflictSiblingPath(destAbs, today);
          const keptRel = toArchiveRelPosix(archiveDir, siblingAbs);
          if (!allowAgents && keptRel.startsWith('memory/notes/')) {
            const keptNoteRel = keptRel.slice('memory/notes/'.length);
            const keptFolder = path.posix.dirname(keptNoteRel) === '.' ? '' : path.posix.dirname(keptNoteRel);
            if (!file.folder && !keptFolder) {
              const keptNoteRef = `note:${keptNoteRel}`;
              const privItem = { ref: keptNoteRef, kind: 'linked-note', label: path.basename(siblingAbs), allowAgents: false };
              await setEntityAgentAccess(archiveDir, [privItem]);
              entityPrivacyEntries.push(privItem);
            } else if (keptFolder && keptFolder !== folderAt(file)) {
              await setFoldersAgentAccess(archiveDir, [{ folder: keptFolder, allowAgents: false }]);
              if (!notesPrivacyEntries.some((e) => e.folder === keptFolder)) {
                notesPrivacyEntries.push({ folder: keptFolder, allowAgents: false });
              }
            }
          }
          await writeDest(siblingAbs);
          conflicts.push({
            path: file.relPath,
            kept: keptRel,
            reason: cls.conflictReason || 'edited-in-both',
          });
          if (cls.prev) {
            await journalFile(file.relPath, {
              ...cls.prev,
              sourceSha256: srcHash,
              lastConflictCopy: keptRel,
              importedAt: new Date().toISOString(),
            });
          } else {
            // The one that stands there is yours and never came from the vault: no later move may write over it.
            await journalFile(file.relPath, {
              action: 'notes',
              sourceSha256: srcHash,
              destRelPath: destRel,
              destSha256: null,
              lastConflictCopy: keptRel,
              importedAt: new Date().toISOString(),
            });
          }
          if (file.isNote) {
            notesBrought.add(file.relPath);
            totalWords += fileWords;
          } else {
            attachments += 1;
          }
          if (file.isMarkdown) {
            importedNotePathsForLinks.add(file.at);
            if (keptRel.startsWith('memory/notes/')) {
              importedNotePathsForLinks.add(keptRel.slice('memory/notes/'.length));
            }
          }
        } else {
          // `new` or `changed`
          await writeDest(destAbs);
          if (cls.status === 'changed') updated += 1;
          else copied += 1;

          await journalFile(file.relPath, {
            action: 'notes',
            sourceSha256: srcHash,
            destRelPath: destRel,
            destSha256: srcHash,
            importedAt: new Date().toISOString(),
          });
          if (file.isNote) {
            notesBrought.add(file.relPath);
            totalWords += fileWords;
          } else {
            attachments += 1;
          }
          if (file.isMarkdown) importedNotePathsForLinks.add(file.at);
        }
      } catch (err) {
        errors.push({ path: file.relPath, error: formatImportFileError(err) });
      } finally {
        doneCount += 1;
        emitProgress(file.folder);
      }
    });

    if (importedOwnFiles.size > 0 || importedOwnFolders.size > 0) {
      await noteOwnAppPaths(archiveDir, {
        folders: [...importedOwnFolders],
        files: [...importedOwnFiles],
      }).catch(() => {});
    }

    // ----- 2. Process `daybook` bucket (chunked fail-closed privacy batching, atomic per-file writes) -----
    if (daybookBucket.length > 0 && !isStopping()) {
      const yourDir = safeResolve(archiveDir, 'memory', 'yours');
      await ensureDir(yourDir);
      const { existingIds, existingFiles } = await scanExistingMemories(archiveDir);

      for (let offset = 0; offset < daybookBucket.length; offset += PRIVACY_BATCH_SIZE) {
        if (isStopping()) break;
        const chunk = daybookBucket.slice(offset, offset + PRIVACY_BATCH_SIZE);
        const prepared = [];
        const sameItems = [];
        const preparedPrivToApply = [];

        for (const { file, allowAgents } of chunk) {
          if (isStopping()) break;
          try {
            if (file.size > MAX_TEXT_IMPORT_BYTES) {
              errors.push({ path: file.relPath, error: 'File is too large to read as a daybook entry.' });
              doneCount += 1;
              emitProgress(file.folder);
              continue;
            }
            const buf = await fsp.readFile(file.absPath);
            const srcHash = sha256(buf);
            const decoded = decodeStrictUtf8(buf);
            const parsed = decoded.ok && file.isMarkdown
              ? parseMarkdown(decoded.text, { fallbackTitle: file.stem || file.name })
              : null;

            let cls = await classifyFileAgainstArchive(archiveDir, vaultEntry.files, file, srcHash, 'daybook');
            const lacksProperties = await cameWithoutProperties(archiveDir, cls, parsed?.frontMatter?.hasFrontMatter);
            if (lacksProperties) cls = { ...cls, status: 'changed' };
            if (cls.status === 'same') {
              sameItems.push({
                file,
                buf,
                decoded,
                parsed,
                privItem: cls.prev?.memoryId
                  ? {
                      ref: cls.prev.memoryId,
                      kind: 'memory',
                      label: file.stem,
                      allowAgents,
                    }
                  : null,
              });
              continue;
            }

            // Determine date: the day its name means -> front matter date -> mtime
            const nameDateMatch = ANY_DATE_IN_NAME_RE.exec(file.stem);
            const nameDate = file.day || (nameDateMatch && isValidIsoDate(nameDateMatch[1]) ? nameDateMatch[1] : null);
            const fmDate = parsed
              ? parseIsoDateCandidate(parsed.frontMatter?.data?.date ?? parsed.frontMatter?.data?.created)
              : null;
            const headDate = nameDate || fmDate ? null : dayAtHead(file.stem); // 01.03.2024 Meeting; a date you wrote in it says more
            const entryDate = nameDate || fmDate || headDate || (lacksProperties && cls.prev.dateFromFile) || mtimeToIsoDate(file.mtimeMs);
            // Kept in the import's record, so nothing later takes the file's time for a date you wrote.
            const dateFromFile = nameDate || fmDate || headDate ? null : entryDate;

            // Determine title & verbatim body
            const cleanedStem = file.stem.replace(/^\d{4}-\d{2}-\d{2}[\s._-]*/, '').trim();
            const title =
              (parsed && typeof parsed.frontMatter?.data?.title === 'string' && parsed.frontMatter.data.title.trim()) ||
              (parsed && parsed.headings?.find((h) => h.level === 1)?.text) ||
              file.day ||
              cleanedStem ||
              file.stem;
            const kind =
              (parsed && typeof parsed.frontMatter?.data?.kind === 'string' && parsed.frontMatter.data.kind.trim()) ||
              'journal';

            const slug = slugify(cleanedStem || title, 'entry'); // links find a day by the name its note had: dayCalled()

            const properties = decoded.ok ? propertiesOfDay(decoded.text, parsed, { date: entryDate, title, kind }) : '';

            let bodyBuf;
            let entryWords = 0;
            if (decoded.ok) {
              const bodyStart = parsed && parsed.frontMatter.hasFrontMatter
                ? parsed.frontMatter.endOffset
                : (decoded.text.startsWith('\uFEFF') ? 1 : 0);
              const verbatimBody = decoded.text.slice(bodyStart);
              entryWords = wordCount(verbatimBody);
              bodyBuf = Buffer.from(verbatimBody, 'utf8');
            } else {
              bodyBuf = buf;
            }

            const buildMemoryBuf = (memId) => {
              const fmText = [
                '---',
                `id: ${yamlScalar(memId)}`,
                `date: ${entryDate}`,
                `title: ${yamlScalar(title)}`,
                `kind: ${yamlScalar(kind)}`,
                ...(properties ? [properties] : []),
                '---',
                '',
                '',
              ].join('\n');
              return Buffer.concat([Buffer.from(fmText, 'utf8'), bodyBuf]);
            };

            if (cls.status === 'conflict') {
              const origAbs = safeResolve(archiveDir, ...cls.prev.destRelPath.split('/'));
              const siblingAbs = await pickConflictSiblingPath(origAbs, today);
              existingFiles.add(path.basename(siblingAbs).toLowerCase());
              const conflictId = allocateDaybookId(entryDate, slug, existingIds);
              const outBuf = buildMemoryBuf(conflictId);
              const privItems = [];
              if (!allowAgents) {
                privItems.push({ ref: conflictId, kind: 'memory', label: title, allowAgents: false });
                if (cls.prev.memoryId) {
                  privItems.push({ ref: cls.prev.memoryId, kind: 'memory', label: title, allowAgents: false });
                }
                preparedPrivToApply.push(...privItems);
              }
              prepared.push({
                kind: 'conflict',
                file,
                allowAgents,
                entryDate,
                dateFromFile,
                slug,
                title,
                buildMemoryBuf,
                buf,
                decoded,
                parsed,
                srcHash,
                cls,
                destAbs: siblingAbs,
                outBuf,
                entryWords,
                privItems,
              });
            } else if (cls.status === 'changed' && cls.prev?.destRelPath) {
              const destAbs = safeResolve(archiveDir, ...cls.prev.destRelPath.split('/'));
              const memId = cls.prev.memoryId || allocateDaybookId(entryDate, slug, existingIds);
              const outBuf = buildMemoryBuf(memId);
              const privItems = !allowAgents
                ? [{ ref: memId, kind: 'memory', label: title, allowAgents: false }]
                : [];
              if (privItems.length) preparedPrivToApply.push(...privItems);
              prepared.push({
                kind: 'changed',
                lacksProperties,
                file,
                allowAgents,
                entryDate,
                dateFromFile,
                slug,
                title,
                buildMemoryBuf,
                buf,
                decoded,
                parsed,
                srcHash,
                cls,
                memId,
                destAbs,
                destRel: cls.prev.destRelPath,
                outBuf,
                entryWords,
                privItems,
              });
            } else {
              const memId = allocateDaybookId(entryDate, slug, existingIds);
              const filename = allocateDaybookFilename(entryDate, slug, existingFiles);
              const destAbs = safeResolve(yourDir, filename);
              const destRel = `memory/yours/${filename}`;
              const outBuf = buildMemoryBuf(memId);
              const privItems = !allowAgents
                ? [{ ref: memId, kind: 'memory', label: title, allowAgents: false }]
                : [];
              if (privItems.length) preparedPrivToApply.push(...privItems);
              prepared.push({
                kind: 'new',
                file,
                allowAgents,
                entryDate,
                dateFromFile,
                slug,
                title,
                buildMemoryBuf,
                buf,
                decoded,
                parsed,
                srcHash,
                cls,
                memId,
                destAbs,
                destRel,
                outBuf,
                entryWords,
                privItems,
              });
            }
          } catch (err) {
            errors.push({ path: file.relPath, error: formatImportFileError(err) });
            doneCount += 1;
            emitProgress(file.folder);
          }
        }

        // Handle unchanged items first (record per-file errors instead of aborting if privacy fails)
        if (sameItems.length > 0) {
          const samePriv = sameItems.map((s) => s.privItem).filter((p) => p && !p.allowAgents);
          try {
            if (samePriv.length > 0) await ensureEntityExclusions(samePriv);
            for (const s of sameItems) {
              collectNotUnderstood(s.file, s.buf, s.decoded, s.parsed, notUnderstood);
              unchanged += 1;
              if (s.privItem) entityPrivacyEntries.push(s.privItem);
              doneCount += 1;
              emitProgress(s.file.folder);
            }
          } catch (privErr) {
            for (const s of sameItems) {
              errors.push({ path: s.file.relPath, error: formatImportFileError(privErr) });
              doneCount += 1;
              emitProgress(s.file.folder);
            }
          }
        }

        if (isStopping()) break;

        // B5: persist fail-closed privacy exclusions for the chunk BEFORE any daybook file hits disk
        let addedPreparedPriv = [];
        try {
          if (preparedPrivToApply.length > 0) {
            addedPreparedPriv = await ensureEntityExclusions(preparedPrivToApply);
          }
        } catch (privErr) {
          for (const item of prepared) {
            errors.push({ path: item.file.relPath, error: formatImportFileError(privErr) });
            doneCount += 1;
            emitProgress(item.file.folder);
          }
          continue;
        }

        const startedRefsLower = new Set();
        for (const item of prepared) {
          if (isStopping()) break;
          for (const p of item.privItems) startedRefsLower.add(p.ref.trim().toLowerCase());
          try {
            // Re-check live archive hash right before writing so an edit saved in Alexandria
            // while earlier files in this chunk were writing is never overwritten.
            if (item.kind === 'changed' || item.kind === 'new') {
              const liveCls = await classifyFileAgainstArchive(
                archiveDir,
                vaultEntry.files,
                item.file,
                item.srcHash,
                'daybook'
              );
              if (liveCls.status === 'same' && !(item.lacksProperties && (await cameWithoutProperties(archiveDir, liveCls, true)))) {
                collectNotUnderstood(item.file, item.buf, item.decoded, item.parsed, notUnderstood);
                unchanged += 1;
                if (item.privItems.length) entityPrivacyEntries.push(...item.privItems);
                continue;
              }
              if (liveCls.status === 'conflict') {
                const origAbs = safeResolve(archiveDir, ...(liveCls.prev?.destRelPath || item.destRel).split('/'));
                const siblingAbs = await pickConflictSiblingPath(origAbs, today);
                existingFiles.add(path.basename(siblingAbs).toLowerCase());
                const conflictId = allocateDaybookId(item.entryDate, item.slug, existingIds);
                const conflictBuf = item.buildMemoryBuf(conflictId);
                const conflictPriv = [];
                if (!item.allowAgents) {
                  conflictPriv.push({ ref: conflictId, kind: 'memory', label: item.title, allowAgents: false });
                  if (liveCls.prev?.memoryId) {
                    conflictPriv.push({ ref: liveCls.prev.memoryId, kind: 'memory', label: item.title, allowAgents: false });
                  }
                  await ensureEntityExclusions(conflictPriv);
                  for (const p of conflictPriv) startedRefsLower.add(p.ref.trim().toLowerCase());
                  entityPrivacyEntries.push(...conflictPriv);
                }
                collectNotUnderstood(item.file, item.buf, item.decoded, item.parsed, notUnderstood);
                await atomicWriteFile(siblingAbs, conflictBuf);
                const keptRel = toArchiveRelPosix(archiveDir, siblingAbs);
                conflicts.push({
                  path: item.file.relPath,
                  kept: keptRel,
                  reason: liveCls.conflictReason || 'edited-in-both',
                });
                await journalFile(item.file.relPath, {
                  ...(liveCls.prev || item.cls.prev || {}),
                  sourceSha256: item.srcHash,
                  lastConflictCopy: keptRel,
                  copyDateFromFile: item.dateFromFile || undefined,
                  importedAt: new Date().toISOString(),
                });
                daybookEntries += 1;
                totalWords += item.entryWords;
                continue;
              }
            }

            collectNotUnderstood(item.file, item.buf, item.decoded, item.parsed, notUnderstood);
            if (item.privItems.length) entityPrivacyEntries.push(...item.privItems);
            await atomicWriteFile(item.destAbs, item.outBuf);

            if (item.kind === 'conflict') {
              const keptRel = toArchiveRelPosix(archiveDir, item.destAbs);
              conflicts.push({
                path: item.file.relPath,
                kept: keptRel,
                reason: item.cls.conflictReason || 'edited-in-both',
              });
              await journalFile(item.file.relPath, {
                ...item.cls.prev,
                sourceSha256: item.srcHash,
                lastConflictCopy: keptRel,
                copyDateFromFile: item.dateFromFile || undefined,
                importedAt: new Date().toISOString(),
              });
            } else {
              if (item.kind === 'changed') updated += 1;
              else copied += 1;
              await journalFile(item.file.relPath, {
                action: 'daybook',
                sourceSha256: item.srcHash,
                destRelPath: item.destRel,
                destSha256: sha256(item.outBuf),
                memoryId: item.memId,
                properties: true,
                ...(item.dateFromFile ? { dateFromFile: item.dateFromFile } : {}),
                importedAt: new Date().toISOString(),
              });
            }
            daybookEntries += 1;
            totalWords += item.entryWords;
          } catch (err) {
            errors.push({ path: item.file.relPath, error: formatImportFileError(err) });
          } finally {
            doneCount += 1;
            emitProgress(item.file.folder);
          }
        }

        if (addedPreparedPriv.length > 0 && isStopping()) {
          await rollbackUnwrittenExclusions(addedPreparedPriv, startedRefsLower);
        }
      }
    }

    // ----- 3. Process `manuscript` groups -----
    // Parts at the top of the vault are those of one book: the vault is the novel. Not when one of them came as a book before.
    const topParts = [...manuscriptGroups.values()].filter((grp) => !grp.ownerFolder.includes('/') && isPart(grp.ownerFolder));
    if (topParts.length >= 2 && !manuscriptGroups.has('') && !topParts.some((grp) => vaultEntry.manuscriptsByFolder[grp.ownerFolder])) {
      for (const { ownerFolder } of topParts) manuscriptGroups.delete(ownerFolder);
      manuscriptGroups.set('', { ownerFolder: '', config: null, allowAgents: topParts.some((grp) => grp.allowAgents), closed: new Set(topParts.flatMap((grp) => [...grp.closed])), chapters: topParts.flatMap((grp) => grp.chapters), extras: [] });
    }
    for (const [owner, grp] of [...manuscriptGroups]) {
      const homes = await homesOf(archiveDir, vaultEntry, owner, grp.chapters);
      const away = grp.chapters.filter((file) => homes.get(file.relPath) !== owner);
      if (!away.length) continue;
      grp.chapters = grp.chapters.filter((file) => homes.get(file.relPath) === owner);
      grp.allowAgents = grp.chapters.some((file) => !grp.closed.has(file));
      for (const file of away) {
        const home = homes.get(file.relPath);
        if (!manuscriptGroups.has(home)) manuscriptGroups.set(home, { ...grp, ownerFolder: home, allowAgents: false, closed: new Set(), chapters: [], extras: [] });
        const its = manuscriptGroups.get(home);
        its.chapters.push(file);
        if (grp.closed.has(file)) its.closed.add(file);
        else its.allowAgents = true;
      }
    }
    const titles = manuscriptTitles([...manuscriptGroups.entries()].filter(([, grp]) => grp.chapters.length).map(([folder]) => folder), path.basename(resolvedVault));
    const inVault = new Set(discoveredFiles.map((f) => f.relPath));
    for (const [ownerFolder, grp] of manuscriptGroups.entries()) {
      if (isStopping()) break;
      if (grp.chapters.length === 0) continue;

      const msTitle =
        grp.config?.title ||
        longforms.get(ownerFolder)?.title ||
        titles.get(ownerFolder) ||
        'Untitled Manuscript';

      // Read all chapters read-only to compute ordering, titles, hashes, and word counts
      const readChapters = [];
      for (const file of grp.chapters) {
        if (isStopping()) break;
        try {
          if (file.size > MAX_TEXT_IMPORT_BYTES) {
            errors.push({ path: file.relPath, error: 'File is too large to read as a chapter.' });
            doneCount += 1;
            emitProgress(file.folder);
            continue;
          }
          const buf = await fsp.readFile(file.absPath);
          const srcHash = sha256(buf);
          const decoded = decodeStrictUtf8(buf);
          const parsed = decoded.ok && file.isMarkdown
            ? parseMarkdown(decoded.text, { fallbackTitle: file.stem || file.name })
            : null;
          const chNotUnderstood = [];
          collectNotUnderstood(file, buf, decoded, parsed, chNotUnderstood);
          const order = extractChapterOrder(file, parsed?.frontMatter?.data);
          const chTitle = cleanChapterTitle(file.stem, parsed?.title);
          const chWords = decoded?.ok ? wordsIn(decoded.text) : 0;
          readChapters.push({
            file,
            buf,
            srcHash,
            title: chTitle,
            order,
            words: chWords,
            relPath: file.relPath,
            name: file.name,
            stem: file.stem,
            notUnderstood: chNotUnderstood,
          });
        } catch (err) {
          errors.push({ path: file.relPath, error: formatImportFileError(err) });
          doneCount += 1;
          emitProgress(file.folder);
        }
      }

      if (isStopping() || readChapters.length === 0) continue;

      let msId = vaultEntry.manuscriptsByFolder[ownerFolder] || null;
      const renamed = msId ? null : await movedFolder(archiveDir, vaultEntry, readChapters, { folders: manuscriptGroups, there: inVault });
      if (renamed) msId = vaultEntry.manuscriptsByFolder[renamed];
      if (!msId) {
        const baseSlug = slugify(msTitle, 'manuscript');
        msId = `ms-${baseSlug}`;
        let suffix = 2;
        while (await statIfExists(safeResolve(archiveDir, 'manuscripts', msId))) {
          msId = `ms-${baseSlug}-${suffix}`;
          suffix += 1;
        }
      }

      const msDir = safeResolve(archiveDir, 'manuscripts', msId);
      const metaPath = safeResolve(msDir, 'manuscript.json');
      // Only recover/read existing manuscript dir if it already exists — never create an empty
      // folder before reading chapters so stopping mid-read cannot leave an empty dir behind.
      const msDirExistedBefore = Boolean(await statIfExists(msDir));
      let existingMeta = null;
      if (msDirExistedBefore) {
        await recoverPendingChapterRenames(msDir, metaPath, {
          msId,
          vaultFiles: vaultEntry.files,
          journalFile,
        });
        existingMeta = await readJsonIfExists(metaPath, null);
      }

      // What is known of a chapter goes with it to the name that it has in the vault by now.
      const wasAt = await whereTheyWere(archiveDir, msId, vaultEntry.files, readChapters, inVault, { byWords: Boolean(renamed) }); // in another folder a name alone says nothing
      const leftFolder = (ch) => wasAt.has(ch.relPath) && path.posix.dirname(wasAt.get(ch.relPath)) !== path.posix.dirname(ch.relPath);
      const moves = [...wasAt].filter(([rel, was]) => rel !== was);
      if (moves.length || renamed) {
        const files = Object.fromEntries(readChapters.filter((ch) => !wasAt.has(ch.relPath) && vaultEntry.files[ch.relPath]?.manuscriptId === msId).map((ch) => [ch.relPath, null]));
        for (const [, was] of moves) files[was] = null;
        for (const [rel, was] of moves) files[rel] = { ...vaultEntry.files[was], formerly: [...new Set([...(vaultEntry.files[was].formerly || []), was])].filter((x) => x !== rel) };
        const step = { files, folders: renamed ? { [renamed]: null, [ownerFolder]: msId } : {} };
        await appendManifestJournal(archiveDir, { type: 'moved', vaultKey, ...step }); // all in one line: it is known whole, or not at all
        recordMoved(vaultEntry, step);
      }

      const { ordered, parts: folderParts, partOf } = orderWithParts(readChapters, ownerFolder, grp.config?.chapterOrder || longforms.get(ownerFolder)?.order || null);
      // The parts the book has are kept; a book that is new takes them from its folders.
      const partsBefore = Array.isArray(existingMeta?.parts) ? existingMeta.parts : [];
      const nowInParts = Boolean(existingMeta) && !partsBefore.length && folderParts.length > 0 && ordered.some(leftFolder); // you made folders for them since
      const parts = existingMeta && !nowInParts ? [...partsBefore] : folderParts;
      const partOfNow = (ch) => {
        const rec = vaultEntry.files[ch.relPath];
        return rec?.chapterId && numberingOf(rec) === numberingOf(existingMeta) ? existingMeta.chapters?.find((c) => c?.id === rec.chapterId)?.part : newParts.get(partOf(ch));
      };
      // There, a chapter that is new stands where those of its folder stand by now, or in the part called as the folder is.
      const partFor = (ch) => {
        const n = partOf(ch), title = n && folderParts[n - 1].title;
        if (!n || !existingMeta || nowInParts) return n || null;
        const others = ordered.filter((c) => partOf(c) === n && !leftFolder(c)).map((c) => vaultEntry.files[c.relPath]).filter((rec) => rec && numberingOf(rec) === numberingOf(existingMeta)).map((rec) => rec.chapterId).filter(Boolean);
        const beside = (existingMeta.chapters || []).find((c) => c?.part != null && others.includes(c.id))?.part;
        return beside ?? (title ? parts.find((p) => p.title === title)?.n : null) ?? newParts.get(n) ?? null;
      };
      // A folder that nothing came from so far is a new part, behind the one before it.
      const newParts = new Map();
      if (partsBefore.length && !nowInParts) folderParts.forEach(({ n, title }, i) => {
        const its = ordered.filter((c) => partOf(c) === n);
        if (its.some((c) => wasAt.has(c.relPath)) || partFor(its[0]) != null) return;
        const last = i ? ordered.filter((c) => partOf(c) === i).map(partOfNow).findLast((p) => p != null) : null, at = parts.findIndex((p) => p.n === last);
        newParts.set(n, Math.max(0, ...parts.map((p) => Number(p.n) || 0)) + 1);
        parts.splice(last == null ? (i ? parts.length : 0) : at + 1, 0, { n: newParts.get(n), title });
      });

      // B5: write manuscript exclusion BEFORE creating/writing any chapter files
      if (!grp.allowAgents) {
        const msPriv = { ref: msId, kind: 'manuscript', label: existingMeta?.title || msTitle, allowAgents: false };
        await setEntityAgentAccess(archiveDir, [msPriv]);
        entityPrivacyEntries.push(msPriv);
      }
      if (isStopping()) continue;
      // Agents may read a part of it, and which chapter has which number is known only at the end: until then all of it
      // is closed. When the move breaks off in between it stays closed, for you to open.
      const rulesBefore = await getExclusions(archiveDir);
      const chapterRules = rulesBefore.items;
      const sharedBefore = await chaptersForRules(archiveDir, rulesBefore);
      const wasClosed = (ref) => Boolean(matchExclusion({ ...rulesBefore, items: chapterRules.filter((x) => isChapterRef(x.ref)) }, ref, { kind: 'chapter', manuscriptId: msId }, { chapters: sharedBefore }));
      const closedMeanwhile =
        (grp.closed.size > 0 || chapterRules.some((x) => x.ref.toLowerCase().startsWith(`${msId}/`.toLowerCase()))) &&
        !chapterRules.some((x) => x.ref === msId)
          ? msId
          : null;
      const allowed = closedMeanwhile && rulesBefore.allow.find((x) => x.ref === msId);
      if (closedMeanwhile) {
        await setEntityAgentAccess(archiveDir, [{ ref: msId, kind: 'manuscript', label: existingMeta?.title || msTitle, allowAgents: false }]);
      }
      const numberBefore = new Map(); // chapterEntry -> the ref it had until now
      const isNew = new Set(); // the chapterEntries that never had one
      const notBefore = new Set(); // those that are not in the draft as it was before this move: you went back to a day before they came
      const numberingBefore = numberingOf(existingMeta);
      const toClose = new Set(); // the chapterEntries that agents may not read

      // B1 + B2 + B3: pre-populate usedFilenames and usedChapterIds from disk, existingMeta, and manifest
      // so new chapters can NEVER overwrite existing/edited chapters or steal another chapter's metadata.
      const existingChapters = Array.isArray(existingMeta?.chapters) ? existingMeta.chapters : [];
      const usedFilenames = new Set();
      const usedChapterIds = new Set();
      if (msDirExistedBefore) {
        try {
          for (const name of await fsp.readdir(msDir)) {
            if (name.toLowerCase().endsWith('.md')) usedFilenames.add(name.toLowerCase());
          }
        } catch {}
      }
      for (const c of existingChapters) {
        if (c && typeof c.file === 'string' && c.file) usedFilenames.add(c.file.toLowerCase());
        if (c && typeof c.id === 'string' && c.id) usedChapterIds.add(c.id);
      }
      for (const rec of Object.values(vaultEntry.files)) {
        if (rec?.action === 'manuscript' && typeof rec.destRelPath === 'string' && rec.destRelPath.startsWith(`manuscripts/${msId}/`)) {
          usedFilenames.add(rec.destRelPath.slice(`manuscripts/${msId}/`.length).toLowerCase());
        }
        if (rec?.action === 'manuscript' && rec.manuscriptId === msId && typeof rec.chapterId === 'string') {
          usedChapterIds.add(rec.chapterId);
        }
      }

      const allocateChapterId = (preferredNum) => {
        let candidate = formatChapterId(msId, preferredNum);
        if (!usedChapterIds.has(candidate)) {
          usedChapterIds.add(candidate);
          return candidate;
        }
        let n = Math.max(preferredNum + 1, existingChapters.length + 1);
        while (usedChapterIds.has(formatChapterId(msId, n))) {
          n += 1;
        }
        candidate = formatChapterId(msId, n);
        usedChapterIds.add(candidate);
        return candidate;
      };

      const handledExistingFiles = new Set();
      const handledExistingIds = new Set();
      const chapterMetaEntries = [];
      const vaultChapterRelByEntry = new Map(); // chapterEntry -> { relPath, manifestRecord }
      const entryOf = new Map(); // a chapter as it was in the draft -> its chapterEntry
      const placeOf = new Map(); // the same -> its place in the vault at the last move
      let msWords = 0;
      let msDirEnsured = msDirExistedBefore;
      const ensureManuscriptReady = async () => {
        if (!msDirEnsured) {
          await ensureDir(msDir);
          msDirEnsured = true;
        }
        if (vaultEntry.manuscriptsByFolder[ownerFolder] !== msId) {
          vaultEntry.manuscriptsByFolder[ownerFolder] = msId;
          await appendManifestJournal(archiveDir, {
            type: 'manuscript',
            vaultKey,
            folder: ownerFolder,
            msId,
          });
        }
      };

      for (let i = 0; i < ordered.length; i++) {
        if (isStopping()) break;
        const ch = ordered[i];
        const chNum = i + 1;
        const nn = String(chNum).padStart(2, '0');
        let chapterWritten = false;

        try {
          await ensureManuscriptReady();
          const cls = await classifyFileAgainstArchive(archiveDir, vaultEntry.files, ch.file, ch.srcHash, 'manuscript');
          const trackedDestRel = cls.effectiveDestRel || cls.prev?.destRelPath || null;

          // Match existing chapter ONLY for previously tracked vault files (never steal another chapter's metadata)
          let prevChMeta = null;
          let destFile;
          let chId;

          if (trackedDestRel && trackedDestRel.startsWith(`manuscripts/${msId}/`)) {
            destFile = trackedDestRel.slice(`manuscripts/${msId}/`.length);
            prevChMeta = existingChapters.find(
              (c) => c && c.file && c.file.toLowerCase() === destFile.toLowerCase()
            );
            if (!prevChMeta && cls.prev?.chapterId && !(await statIfExists(safeResolve(msDir, destFile)))) {
              const byId = existingChapters.find(
                (c) => c && c.id === cls.prev.chapterId && (!c.file || !handledExistingFiles.has(c.file.toLowerCase()))
              );
              if (byId) prevChMeta = byId;
            }
            if (prevChMeta && typeof prevChMeta.file === 'string' && prevChMeta.file) {
              destFile = prevChMeta.file;
            }
            chId = prevChMeta?.id || cls.prev?.chapterId || allocateChapterId(chNum);
          } else {
            const baseSlug = slugify(ch.title, 'chapter');
            destFile = `${nn}-${baseSlug}.md`;
            let suf = 2;
            while (
              usedFilenames.has(destFile.toLowerCase()) ||
              (await statIfExists(safeResolve(msDir, destFile)))
            ) {
              destFile = `${nn}-${baseSlug}-${suf}.md`;
              suf += 1;
            }
            chId = allocateChapterId(chNum);
          }
          const destAbs = safeResolve(msDir, destFile);
          if (cls.status === 'same' && !prevChMeta && !(await statIfExists(destAbs))) {
            // You removed it here, and it is as it was in the vault: it stays removed, as a note does. Its number and
            // its file's name may be another chapter's by now.
            unchanged += 1;
            await journalFile(ch.relPath, { ...cls.prev, destRelPath: null, chapterId: null });
            continue;
          }
          usedFilenames.add(destFile.toLowerCase());
          usedChapterIds.add(chId);

          const destRel = `manuscripts/${msId}/${destFile}`;
          const prevImportedTitle = cls.prev?.importedTitle ?? null;
          let nextManifestRec = null;

          if (cls.status === 'same') {
            unchanged += 1;
            nextManifestRec = {
              ...(cls.prev || {
                action: 'manuscript',
                sourceSha256: ch.srcHash,
                destSha256: ch.srcHash,
                manuscriptId: msId,
              }),
              destRelPath: destRel,
              chapterId: chId,
              importedTitle: prevImportedTitle || ch.title,
            };
          } else if (cls.status === 'conflict') {
            const siblingAbs = await pickConflictSiblingPath(destAbs, today);
            await atomicWriteFile(siblingAbs, ch.buf);
            usedFilenames.add(path.basename(siblingAbs).toLowerCase());
            const keptRel = toArchiveRelPosix(archiveDir, siblingAbs);
            conflicts.push({
              path: ch.relPath,
              kept: keptRel,
              reason: cls.conflictReason || 'edited-in-both',
            });
            nextManifestRec = {
              ...cls.prev,
              destRelPath: destRel,
              chapterId: chId,
              importedTitle: prevImportedTitle || ch.title,
              sourceSha256: ch.srcHash,
              lastConflictCopy: keptRel,
              importedAt: new Date().toISOString(),
            };
            totalWords += ch.words;
          } else {
            // Write exact chapter bytes verbatim
            await atomicWriteFile(destAbs, ch.buf);
            if (cls.status === 'changed') updated += 1;
            else copied += 1;
            totalWords += ch.words;
            chapterWritten = true;
            nextManifestRec = {
              action: 'manuscript',
              sourceSha256: ch.srcHash,
              destRelPath: destRel,
              destSha256: ch.srcHash,
              manuscriptId: msId,
              chapterId: chId,
              chapterN: chNum,
              importedTitle: prevImportedTitle || ch.title,
              importedAt: new Date().toISOString(),
            };
          }

          nextManifestRec = { ...asChapter(nextManifestRec, numberingBefore), vaultN: chNum };

          // Compute live word count of the chapter file on disk for manuscript.json
          let diskWords = ch.words;
          try {
            const diskText = await fsp.readFile(destAbs, 'utf8');
            diskWords = wordsIn(diskText);
          } catch {}
          msWords += diskWords;

          handledExistingFiles.add(destFile.toLowerCase());
          handledExistingIds.add(chId);

          // B2: never overwrite a Studio-customized chapter title even if the vault text later changes
          const studioRenamedTitle = Boolean(
            prevChMeta?.title &&
            prevChMeta.title !== (prevImportedTitle || ch.title)
          );
          const finalTitle =
            prevChMeta?.title && (cls.status === 'same' || cls.status === 'conflict' || cls.studioRetitled || studioRenamedTitle)
              ? (wasAt.get(ch.relPath) === ch.relPath || studioRenamedTitle || ch.title !== cleanChapterTitle(ch.stem) ? prevChMeta.title : ch.title)
              : ch.title;
          // Track latest vault title whenever the user has not customized the title in Studio
          nextManifestRec.importedTitle = studioRenamedTitle ? (prevImportedTitle || ch.title) : ch.title;

          const entryObj = {
            ...(prevChMeta || {}),
            id: chId,
            manuscriptId: msId,
            n: chapterMetaEntries.length + 1,
            title: finalTitle,
            file: destFile,
            // What stands before the first part is in none; what stands after the last is read with it, as the Studio has it.
            part: (prevChMeta && !nowInParts ? (leftFolder(ch) ? partFor(ch) : null) ?? prevChMeta.part : partFor(ch) ?? chapterMetaEntries.at(-1)?.part) ?? (parts.length ? null : 1),
            words: diskWords,
            status: prevChMeta?.status && prevChMeta.status !== 'unwritten' ? prevChMeta.status : 'drafted',
            lastEdited: chapterWritten ? today : (prevChMeta?.lastEdited || today),
            summary: prevChMeta?.summary || '',
            motifs: Array.isArray(prevChMeta?.motifs) ? prevChMeta.motifs : [],
          };
          chapterMetaEntries.push(entryObj);
          if (prevChMeta) entryOf.set(prevChMeta, entryObj);
          if (prevChMeta && numberingOf(cls.prev) === numberingBefore) placeOf.set(prevChMeta, cls.prev?.vaultN ?? cls.prev?.chapterN);
          const before = prevChMeta?.id || (existingChapters.some((c) => c?.id === cls.prev?.chapterId) ? null : cls.prev?.chapterId);
          if (before) numberBefore.set(entryObj, before);
          else if (!cls.prev) isNew.add(entryObj);
          else if (numberingOf(cls.prev) !== numberingBefore) notBefore.add(entryObj);
          if (grp.allowAgents && grp.closed.has(ch.file)) toClose.add(entryObj);
          vaultChapterRelByEntry.set(entryObj, { relPath: ch.relPath, manifestRecord: nextManifestRec });
          if (ch.notUnderstood.length > 0) notUnderstood.push(...ch.notUnderstood);
        } catch (err) {
          errors.push({ path: ch.relPath, error: formatImportFileError(err) });
        } finally {
          doneCount += 1;
          emitProgress(ch.file.folder);
        }
      }

      if (chapterMetaEntries.length === 0 && existingChapters.length === 0) {
        if (!msDirExistedBefore && msDirEnsured) {
          await fsp.rmdir(msDir).catch(() => {});
          if (vaultEntry.manuscriptsByFolder[ownerFolder] === msId) {
            delete vaultEntry.manuscriptsByFolder[ownerFolder];
          }
        }
        if (closedMeanwhile) await chaptersNumbered(archiveDir, msId, { lift: closedMeanwhile, allowed });
        continue;
      }

      // B1: preserve any chapters written directly in Alexandria (or vault chapters temporarily
      // absent from the vault) so neither text nor manifest tracking is lost across re-imports.
      const trackedByFileLower = new Map();
      const trackedByChapterId = new Map();
      for (const [relPath, rec] of Object.entries(vaultEntry.files)) {
        if (!rec || rec.action !== 'manuscript' || rec.manuscriptId !== msId) continue;
        if (typeof rec.destRelPath === 'string' && rec.destRelPath.startsWith(`manuscripts/${msId}/`)) {
          trackedByFileLower.set(rec.destRelPath.slice(`manuscripts/${msId}/`.length).toLowerCase(), { relPath, rec });
        }
        if (typeof rec.chapterId === 'string' && rec.chapterId && numberingOf(rec) === numberingBefore) {
          trackedByChapterId.set(rec.chapterId, { relPath, rec });
        }
      }

      const cameNow = [...chapterMetaEntries], keptOf = new Map();
      for (const existingCh of existingChapters) {
        if (!existingCh || typeof existingCh !== 'object') continue;
        const fileKey = typeof existingCh.file === 'string' ? existingCh.file.toLowerCase() : '';
        if ((fileKey && handledExistingFiles.has(fileKey)) || (existingCh.id && handledExistingIds.has(existingCh.id))) {
          continue;
        }
        let diskWords = Number(existingCh.words) || 0;
        let fileExistsOnDisk = false;
        if (existingCh.file) {
          try {
            const diskText = await fsp.readFile(safeResolve(msDir, existingCh.file), 'utf8');
            diskWords = wordsIn(diskText);
            fileExistsOnDisk = true;
          } catch {}
        }
        const owner = (fileKey && trackedByFileLower.get(fileKey)) || (existingCh.id && trackedByChapterId.get(existingCh.id)) || null;
        // Skip empty ghost entries whose file does not exist on disk and whose vault source is gone
        if (!fileExistsOnDisk && owner) continue;

        msWords += diskWords;
        const preservedObj = {
          ...existingCh,
          manuscriptId: msId,
          n: chapterMetaEntries.length + 1,
          words: diskWords,
        };
        chapterMetaEntries.push(preservedObj);
        keptOf.set(existingCh, preservedObj);
        if (existingCh.id) numberBefore.set(preservedObj, existingCh.id);
        if (owner) {
          vaultChapterRelByEntry.set(preservedObj, { relPath: owner.relPath, manifestRecord: owner.rec });
        }
      }

      const inTheirOrder = inOrder(cameNow, existingChapters, { now: (c) => entryOf.get(c) || null, place: (c) => placeOf.get(c), own: (c) => keptOf.get(c) || null });
      chapterMetaEntries.splice(0, Infinity, ...inTheirOrder);
      if (existingMeta) inParts(chapterMetaEntries, parts);

      // N1: keep `n`, `id` (`<msId>/<nn>`), and the leading `<nn>-` filename prefix strictly aligned
      // across all chapters using a collision-free two-phase rename so saving ANY chapter in Studio
      // (including non-Latin or duplicate titles that share a slug) can NEVER overwrite another chapter.
      const diskFilesNow = new Set();
      const keptHere = [];
      const listedFiles = new Set(chapterMetaEntries.map((c) => String(c.file || '').toLowerCase()));
      try {
        for (const name of await fsp.readdir(msDir)) {
          if (name.toLowerCase().endsWith('.md')) diskFilesNow.add(name.toLowerCase());
          if (isKeptFromObsidian(name) && !listedFiles.has(name.toLowerCase())) keptHere.push(name);
        }
      } catch {}

      const plannedRenames = []; // { entryObj, oldFile, newFile, tmpFile }
      const claimedFinalNames = new Set();
      const shiftingSourceNames = new Set();

      for (let idx = 0; idx < chapterMetaEntries.length; idx++) {
        const entryObj = chapterMetaEntries[idx];
        const finalN = idx + 1;
        const nn = formatChapterKey(finalN);
        const finalId = formatChapterId(msId, finalN);
        entryObj.n = finalN;
        entryObj.id = finalId;

        const curFile = typeof entryObj.file === 'string' ? entryObj.file : '';
        const slug = slugify(entryObj.title, 'chapter');
        const canonicalFile = `${nn}-${slug}.md`;

        // Keep current file untouched if it already matches `<nn>-...` and has no duplicate-disambiguation suffix
        // colliding with its own canonical name (unless another chapter claimed it).
        const needsRename =
          curFile &&
          (!curFile.startsWith(`${nn}-`) ||
            (curFile.toLowerCase() !== canonicalFile.toLowerCase() &&
              !claimedFinalNames.has(canonicalFile.toLowerCase())));

        if (needsRename) {
          shiftingSourceNames.add(curFile.toLowerCase());
        } else if (curFile) {
          claimedFinalNames.add(curFile.toLowerCase());
        }
      }

      for (let idx = 0; idx < chapterMetaEntries.length; idx++) {
        const entryObj = chapterMetaEntries[idx];
        const finalN = idx + 1;
        const nn = String(finalN).padStart(2, '0');
        const curFile = typeof entryObj.file === 'string' ? entryObj.file : '';
        if (!curFile || !shiftingSourceNames.has(curFile.toLowerCase())) continue;

        const slug = slugify(entryObj.title, 'chapter');
        let targetFile = `${nn}-${slug}.md`;
        let suf = 2;
        while (
          claimedFinalNames.has(targetFile.toLowerCase()) ||
          (diskFilesNow.has(targetFile.toLowerCase()) && !shiftingSourceNames.has(targetFile.toLowerCase()))
        ) {
          targetFile = `${nn}-${slug}-${suf}.md`;
          suf += 1;
        }
        claimedFinalNames.add(targetFile.toLowerCase());

        if (targetFile !== curFile) {
          const tmpFile = `.reorg-${process.pid}-${idx}-${crypto.randomBytes(4).toString('hex')}.md.tmp`;
          plannedRenames.push({ entryObj, oldFile: curFile, newFile: targetFile, tmpFile });
        }
      }

      // What was kept beside a chapter goes where that chapter goes: only the number says which one it belongs to.
      const keptMoves = [];
      const key = (name) => name.normalize('NFC').toLowerCase();
      const filesBefore = existingChapters.map((c) => String(c?.file || '')).filter((f) => diskFilesNow.has(f.toLowerCase()));
      for (const name of keptHere) {
        const beside = besideWhichKept(name);
        const keptNow = conflicts.some((c) => c.kept === `manuscripts/${msId}/${name}`);
        const its = copyOfChapter(name, filesBefore)?.matchedSibling || (keptNow ? beside : null);
        const r = its && plannedRenames.find((p) => key(p.oldFile) === key(its));
        if (r) keptMoves.push({ oldFile: name, newFile: keptBeside(r.newFile, name) });
        // Its chapter is gone, and another one may get that number now: it stays a chapter of its own, under a name
        // without a number, also when its title begins with one.
        else if (!its && /^\d+-./.test(beside)) keptMoves.push({ oldFile: name, newFile: name.replace(/^\d+-(?=(\d)?)/, (_, digit) => (digit ? 'chapter-' : '')) });
      }
      const keptLeaving = new Set(keptMoves.map((k) => k.oldFile.toLowerCase()));
      for (const [i, k] of keptMoves.entries()) {
        const taken = (name) =>
          claimedFinalNames.has(name.toLowerCase()) ||
          (diskFilesNow.has(name.toLowerCase()) && !keptLeaving.has(name.toLowerCase()));
        const wanted = k.newFile;
        for (let n = 2; taken(k.newFile); n += 1) k.newFile = wanted.replace(/(?:, \d+)?\)( \d+)?(\.md)$/i, `, ${n})$2`);
        claimedFinalNames.add(k.newFile.toLowerCase());
        plannedRenames.push({ entryObj: {}, ...k, tmpFile: `.reorg-${process.pid}-kept-${i}-${crypto.randomBytes(4).toString('hex')}.md.tmp` });
        const said = conflicts.find((c) => c.kept === `manuscripts/${msId}/${k.oldFile}`);
        if (said) said.movesTo = `manuscripts/${msId}/${k.newFile}`;
      }

      // Another chapter has a number now than before: then an earlier day or version has other numbers than now. What you say
      // to agents about a chapter knows its number under both before any file has another name, so it holds wherever this ends.
      const isMoved = (c) => (numberBefore.has(c) ? numberBefore.get(c).toLowerCase() !== c.id.toLowerCase() : c.n <= lastNumberIn(existingMeta));
      const numbering = chapterMetaEntries.some(isMoved) ? crypto.randomBytes(4).toString('hex') : numberingBefore;
      const { shared: _, ...metaBefore } = existingMeta || {};
      const chapters = chapterMetaEntries.map((c) => {
        const was = numberBefore.get(c);
        return { ref: c.id, was, isNew: isNew.has(c), notBefore: notBefore.has(c), label: c.title, closed: toClose.has(c) || Boolean(was && wasClosed(was)), shared: Boolean(was && sharedBefore?.has(was)) };
      });
      await chaptersNumbered(archiveDir, msId, { from: numberingBefore, to: numbering, chapters });
      entityPrivacyEntries.push(...[...toClose].map((c) => ({ ref: c.id, kind: 'chapter', label: c.title, allowAgents: false })));

      const reorgPlanPath = safeResolve(msDir, '.reorg-plan.json');
      const reorgId = plannedRenames.length > 0
        ? `reorg-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`
        : null;
      if (plannedRenames.length > 0) {
        const finalFileByEntry = new Map(plannedRenames.map((r) => [r.entryObj, r.newFile]));
        const planEntries = plannedRenames.map((r) => {
          const tracked = vaultChapterRelByEntry.get(r.entryObj);
          return {
            oldFile: r.oldFile,
            tmpFile: r.tmpFile,
            newFile: r.newFile,
            newId: r.entryObj.id,
            newN: r.entryObj.n,
            ...(tracked?.relPath ? { relPath: tracked.relPath } : {}),
          };
        });
        const journalEntries = [];
        for (const entryObj of chapterMetaEntries) {
          const tracked = vaultChapterRelByEntry.get(entryObj);
          if (!tracked) continue;
          const postFile = finalFileByEntry.get(entryObj) || entryObj.file;
          journalEntries.push({
            relPath: tracked.relPath,
            record: asChapter({
              ...tracked.manifestRecord,
              destRelPath: `manuscripts/${msId}/${postFile}`,
              chapterId: entryObj.id,
              chapterN: entryObj.n,
              reorgId,
            }, numbering),
          });
        }
        // Persist rename plan (phase-a) before moving any file so an interrupted import recovers cleanly
        await atomicWriteJson(reorgPlanPath, {
          reorgId,
          msId,
          phase: 'phase-a',
          numbering,
          renames: planEntries,
          journalEntries,
        });
        // Phase A: move all shifting files to unique temp names so swaps/shifts never collide
        try {
          for (const r of plannedRenames) {
            const oldAbs = safeResolve(msDir, r.oldFile);
            if (await statIfExists(oldAbs)) {
              await renameWithRetry(oldAbs, safeResolve(msDir, r.tmpFile));
              r.movedToTmp = true;
            }
          }
        } catch (phaseAErr) {
          // Roll back any Phase A moves so chapters stay intact at their original paths
          let rollbackClean = true;
          for (const r of plannedRenames) {
            if (!r.movedToTmp) continue;
            try {
              const oldAbs = safeResolve(msDir, r.oldFile);
              if (!(await statIfExists(oldAbs))) {
                await renameWithRetry(safeResolve(msDir, r.tmpFile), oldAbs);
              }
            } catch {
              rollbackClean = false;
            }
          }
          if (rollbackClean) {
            await removeWithRetry(reorgPlanPath);
          }
          throw phaseAErr;
        }
        // Transition to phase-b before placing any final files
        await atomicWriteJson(reorgPlanPath, {
          reorgId,
          msId,
          phase: 'phase-b',
          numbering,
          renames: planEntries,
          journalEntries,
        });
        // Phase B: move all temp files to their final aligned `<nn>-<slug>.md` names (never overwriting)
        for (const r of plannedRenames) {
          if (r.movedToTmp) {
            const newAbs = safeResolve(msDir, r.newFile);
            if (await statIfExists(newAbs)) {
              throw new Error(`Refusing to overwrite existing chapter file "${r.newFile}" during reorganization.`);
            }
            await renameWithRetry(safeResolve(msDir, r.tmpFile), newAbs);
          }
          r.entryObj.file = r.newFile;
        }
        for (const c of conflicts) {
          if (c.movesTo) c.kept = c.movesTo;
          delete c.movesTo;
        }
        // Mark file moves complete so recovery never replays renames if interrupted before manuscript.json
        await atomicWriteJson(reorgPlanPath, {
          reorgId,
          msId,
          phase: 'done',
          numbering,
          renames: planEntries,
          journalEntries,
        });
      }

      for (let idx = 0; idx < chapterMetaEntries.length; idx++) {
        const entryObj = chapterMetaEntries[idx];
        const tracked = vaultChapterRelByEntry.get(entryObj);
        if (tracked) {
          await journalFile(tracked.relPath, asChapter({
            ...tracked.manifestRecord,
            destRelPath: `manuscripts/${msId}/${entryObj.file}`,
            chapterId: entryObj.id,
            chapterN: entryObj.n,
            ...(reorgId ? { reorgId } : {}),
          }, numbering));
        }
      }

      const nextMeta = {
        ...(numbering === numberingBefore ? existingMeta : metaBefore),
        ...(numbering === FIRST ? {} : { numbering }),
        id: msId,
        title: existingMeta?.title || msTitle,
        kind: existingMeta?.kind || 'novel',
        status: existingMeta?.status || 'drafting',
        started: existingMeta?.started || today,
        words: msWords,
        targetWords: existingMeta?.targetWords ?? null, // how long it is to be is yours to say
        premise: existingMeta?.premise || '',
        synopsis: Array.isArray(existingMeta?.synopsis) ? existingMeta.synopsis : [],
        parts,
        characters: Array.isArray(existingMeta?.characters) ? existingMeta.characters : [],
        motifs: Array.isArray(existingMeta?.motifs) ? existingMeta.motifs : [],
        chapters: chapterMetaEntries,
        ...(reorgId ? { lastReorgId: reorgId } : {}),
      };
      await atomicWriteJson(metaPath, nextMeta);
      if (closedMeanwhile) await chaptersNumbered(archiveDir, msId, { from: numbering, lift: closedMeanwhile, allowed });
      if (plannedRenames.length > 0) {
        await removeWithRetry(reorgPlanPath);
      }

      manuscriptsOut.push({
        id: msId,
        title: nextMeta.title,
        folder: ownerFolder,
        chapters: chapterMetaEntries.length,
        words: msWords,
      });
    }

    // ----- 4. Process `sources` bucket -----
    if (sourcesBucket.length > 0) {
      const booksRoot = safeResolve(archiveDir, 'books');
      const reservedWorkIds = new Set();
      try {
        for (const name of await fsp.readdir(booksRoot)) {
          reservedWorkIds.add(name);
        }
      } catch (err) {
        if (!err || err.code !== 'ENOENT') throw err;
      }

      const allocateSyncWorkId = (title) => {
        const baseSlug = slugify(title, 'source');
        let id = `w-${baseSlug}`;
        let suffix = 2;
        while (reservedWorkIds.has(id)) {
          id = `w-${baseSlug}-${suffix}`;
          suffix += 1;
        }
        reservedWorkIds.add(id);
        return id;
      };

      // EPUBs use importEpubBuffer which checks books/ on disk, so keep them sequential;
      // run non-EPUB source documents concurrently with pre-reserved unique work IDs.
      // A PDF and a Word file are read as when you add them in the Library. One that cannot be read comes as the file it is.
      const read = (file) => (file.ext === '.pdf' || file.ext === '.docx') && file.size <= MAX_TEXT_IMPORT_BYTES;
      const epubSources = sourcesBucket.filter((x) => x.file.ext === '.epub' || read(x.file));
      const otherSources = sourcesBucket.filter((x) => !epubSources.includes(x));
      const unreadable = new Set(); // it was tried: the next move does not offer it again
      const readSource = async ({ file, allowAgents }, buf, srcHash, cls, wordless) => {
        const mine = cls.prev?.workId;
        // A book that stands for another file as well stays that one's when this file changes.
        const shared = cls.prev?.shared || Object.entries(vaultEntry.files).some(([rel, e]) => rel !== file.relPath && mine && e?.workId === mine);
        const meta = mine ? await readJsonIfExists(safeResolve(booksRoot, mine, 'meta.json'), null).catch(() => null) : null;
        // Words recognised on its pages are in no file: that book stays too, and the changed file becomes another.
        let known = meta && (wordless || (!shared && !meta.ocr && !meta.ocrProgress)) ? mine : null;
        let privItem = null;
        let same = known ? null : (await findDuplicateWork(archiveDir, { sourceHash: srcHash }))?.match;
        if (same && (await isWordless(archiveDir, same.id))) { // its file has another name by now
          known = same.id;
          same = null;
        }
        if (same) { // it is in the Library: nothing of that book is written again, with your marks in it and the words read off its pages
          if (!allowAgents) {
            privItem = { ref: same.id, kind: 'work', label: same.title, allowAgents: false };
            await ensureEntityExclusions([privItem]);
            entityPrivacyEntries.push(privItem);
          }
          unchanged += 1;
          await journalFile(file.relPath, { action: 'sources', sourceSha256: srcHash, destRelPath: `books/${same.id}/source${file.ext}`, destSha256: srcHash, workId: same.id, shared: true, importedAt: new Date().toISOString() });
          return;
        }
        const { work } = await importBuffer(archiveDir, buf, file.name, {
          ...(known ? { workIdOverride: known } : { sourceIsNew: true }),
          onBeforeWrite: async (meta) => { // closed before anything of it is there
            meta.sourcePath = file.relPath;
            if (allowAgents) return;
            privItem = { ref: meta.id, kind: 'work', label: meta.title, allowAgents: false };
            await ensureEntityExclusions([privItem]);
          },
        });
        if (privItem) entityPrivacyEntries.push(privItem);
        reservedWorkIds.add(work.id);
        if (!known) copied += 1;
        else updated += 1;
        totalWords += (work.pages || 0) * 275;
        await journalFile(file.relPath, {
          action: 'sources',
          sourceSha256: srcHash,
          destRelPath: `books/${work.id}/source${file.ext}`,
          destSha256: srcHash,
          workId: work.id,
          importedAt: new Date().toISOString(),
        });
        sourcesOut.push({ id: work.id, title: work.title, path: file.relPath, format: file.ext.slice(1) });
      };

      const processOneEpubSource = async ({ file, allowAgents }) => {
        if (isStopping()) return;
        let later = false; // it cannot be read, and comes with the others
        try {
          if (file.size > MAX_TEXT_IMPORT_BYTES) {
            errors.push({ path: file.relPath, error: 'File is too large to read as a book.' });
            return;
          }
          const buf = await fsp.readFile(file.absPath);
          const srcHash = sha256(buf);
          const cls = await classifyFileAgainstArchive(archiveDir, vaultEntry.files, file, srcHash, 'sources');

          if (cls.status !== 'conflict' && file.ext !== '.epub') {
            const wordless = await cameWithoutWords(archiveDir, file, cls);
            if (cls.status !== 'same' || wordless) {
              try {
                return await readSource({ file, allowAgents }, buf, srcHash, cls, wordless);
              } catch (err) {
                if (!(err?.statusCode >= 400 && err.statusCode < 500)) throw err;
                if (wordless) await journalFile(file.relPath, { ...cls.prev, unreadable: true }); // it is not tried again, nor offered
                else {
                  later = true;
                  unreadable.add(file);
                  otherSources.push({ file, allowAgents });
                  return;
                }
              }
            }
          }

          if (cls.status === 'same') {
            unchanged += 1;
            if (cls.prev?.workId && !allowAgents) {
              const privItem = { ref: cls.prev.workId, kind: 'work', label: file.stem, allowAgents: false };
              await ensureEntityExclusions([privItem]);
              entityPrivacyEntries.push(privItem);
            }
            return;
          }

          if (cls.status === 'conflict') {
            const origAbs = safeResolve(archiveDir, ...cls.prev.destRelPath.split('/'));
            const siblingAbs = await pickConflictSiblingPath(origAbs, today);
            if (cls.prev.workId && !allowAgents) {
              const privItem = { ref: cls.prev.workId, kind: 'work', label: file.stem, allowAgents: false };
              await ensureEntityExclusions([privItem]);
              entityPrivacyEntries.push(privItem);
            }
            await atomicWriteFile(siblingAbs, buf);
            const keptRel = toArchiveRelPosix(archiveDir, siblingAbs);
            conflicts.push({
              path: file.relPath,
              kept: keptRel,
              reason: cls.conflictReason || 'edited-in-both',
            });
            await journalFile(file.relPath, {
              ...cls.prev,
              sourceSha256: srcHash,
              lastConflictCopy: keptRel,
              importedAt: new Date().toISOString(),
            });
            return;
          }

          if (file.ext === '.epub') {
            // B5: stage EPUB extraction inside `.alexandria/` (invisible to agents), write the
            // exclusion to `privacy/exclusions.json` FIRST, then atomically move into `books/`.
            // When updating an already-imported EPUB (`cls.status === 'changed' && cls.prev?.workId`),
            // keep the existing `workId` and `workSlug` (so text IDs and highlights stay attached),
            // preserve all user-edited & custom fields in `meta.json`, and move the replaced book
            // folder to `trash/books/` instead of deleting it.
            const isInPlaceUpdate = cls.status === 'changed' && Boolean(cls.prev?.workId);
            const targetWorkId = isInPlaceUpdate ? cls.prev.workId : null;
            const stageDir = safeResolve(archiveDir, '.alexandria', `.epub-stage-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
            let imported;
            let finalWorkId;
            let finalTitle;
            try {
              const stageBooks = path.join(stageDir, 'books');
              await ensureDir(stageBooks);
              // Mirror existing book directory names (excluding targetWorkId on in-place update)
              for (const existingId of reservedWorkIds) {
                if (isInPlaceUpdate && existingId === targetWorkId) continue;
                await ensureDir(path.join(stageBooks, existingId));
              }

              const existingBookDir = isInPlaceUpdate ? safeResolve(booksRoot, targetWorkId) : null;
              const existingWorkMeta = isInPlaceUpdate
                ? await readJsonIfExists(safeResolve(existingBookDir, 'meta.json'), null).catch(() => null)
                : null;

              let importOpts = {};
              if (isInPlaceUpdate) {
                const firstTid = Array.isArray(existingWorkMeta?.textIds) ? existingWorkMeta.textIds[0] : null;
                const tidMatch =
                  typeof firstTid === 'string'
                    ? /^(?:t-(.+)-(?:pre|end)-\d+|t-(.+)-\d+)$/.exec(firstTid)
                    : null;
                const existingWorkSlug = (tidMatch && (tidMatch[1] || tidMatch[2])) || targetWorkId.replace(/^w-/, '');
                importOpts = {
                  workIdOverride: targetWorkId,
                  workSlugOverride: existingWorkSlug,
                };
              }

              imported = await importEpubBuffer(stageDir, buf, file.name, importOpts);
              const stagedId = imported.work.id;
              finalWorkId = targetWorkId || stagedId;
              reservedWorkIds.add(finalWorkId);
              const stagedBookDir = path.join(stageBooks, stagedId);
              const finalBookDir = safeResolve(booksRoot, finalWorkId);

              if (isInPlaceUpdate && existingWorkMeta && typeof existingWorkMeta === 'object') {
                const stagedMetaPath = path.join(stagedBookDir, 'meta.json');
                const stagedMeta = await readJsonIfExists(stagedMetaPath, null).catch(() => null);
                if (stagedMeta) {
                  const mergedMeta = mergePreservedUserMeta(existingWorkMeta, stagedMeta);
                  if (existingWorkMeta.heightMm !== undefined) mergedMeta.heightMm = existingWorkMeta.heightMm;
                  if (existingWorkMeta.spineMm !== undefined) mergedMeta.spineMm = existingWorkMeta.spineMm;

                  // Carry over custom hand-added keys, but never carry over a stale `cover` or `coverCustom`
                  // pointer without its image file on disk.
                  for (const [k, v] of Object.entries(existingWorkMeta)) {
                    if (k === 'cover' || k === 'coverCustom') continue;
                    if (!(k in mergedMeta) && v !== undefined) {
                      mergedMeta[k] = v;
                    }
                  }

                  // Preserve a user-chosen custom cover image and metadata cleanly (matching writeImportedWork)
                  const existingCoverFile =
                    existingWorkMeta.cover && typeof existingWorkMeta.cover === 'string'
                      ? existingWorkMeta.cover
                      : existingWorkMeta.cover && typeof existingWorkMeta.cover.file === 'string'
                        ? existingWorkMeta.cover.file
                        : null;
                  const safeCoverName =
                    existingCoverFile && !existingCoverFile.includes('/') && !existingCoverFile.includes('\\')
                      ? existingCoverFile
                      : null;
                  const existingCoverAbs = safeCoverName ? safeResolve(existingBookDir, safeCoverName) : null;
                  const existingCoverStat = existingCoverAbs ? await statIfExists(existingCoverAbs) : null;

                  if (existingWorkMeta.coverCustom === true && existingCoverStat && existingCoverStat.isFile()) {
                    const stagedCoverFile =
                      stagedMeta.cover && typeof stagedMeta.cover === 'string'
                        ? stagedMeta.cover
                        : stagedMeta.cover && typeof stagedMeta.cover.file === 'string'
                          ? stagedMeta.cover.file
                          : null;
                    if (
                      stagedCoverFile &&
                      stagedCoverFile !== safeCoverName &&
                      !stagedCoverFile.includes('/') &&
                      !stagedCoverFile.includes('\\')
                    ) {
                      await fsp.unlink(safeResolve(stagedBookDir, stagedCoverFile)).catch(() => {});
                    }
                    const coverBuf = await fsp.readFile(existingCoverAbs);
                    await atomicWriteFile(safeResolve(stagedBookDir, safeCoverName), coverBuf);
                    mergedMeta.cover = existingWorkMeta.cover;
                    mergedMeta.coverCustom = true;
                  } else {
                    delete mergedMeta.coverCustom;
                  }

                  mergedMeta.id = finalWorkId;
                  await atomicWriteJson(stagedMetaPath, mergedMeta);
                  finalTitle = mergedMeta.title || file.stem;
                }
              }
              finalTitle = finalTitle || imported.work.title || file.stem;

              if (!allowAgents) {
                const privItem = { ref: finalWorkId, kind: 'work', label: finalTitle, allowAgents: false };
                await ensureEntityExclusions([privItem]);
                entityPrivacyEntries.push(privItem);
              }
              await ensureDir(booksRoot);

              if (isInPlaceUpdate && (await statIfExists(finalBookDir))) {
                // Never permanently delete the previous version: move it to `<archive>/trash/books/`
                const trashBooksDir = safeResolve(archiveDir, 'trash', 'books');
                await ensureDir(trashBooksDir);
                const idPrefix = finalWorkId.slice(0, 160);
                let trashId = '';
                let trashDir = '';
                for (let attempt = 0; attempt < 8; attempt++) {
                  trashId = `${idPrefix}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
                  trashDir = safeResolve(trashBooksDir, trashId);
                  if (!(await statIfExists(trashDir))) break;
                }
                await renameWithRetry(finalBookDir, trashDir);
                const trashMetaPath = safeResolve(trashDir, 'trash-meta.json');
                const prevSourceHash =
                  (existingWorkMeta && typeof existingWorkMeta.sourceHash === 'string' && existingWorkMeta.sourceHash) ||
                  cls.prev?.destSha256 ||
                  undefined;
                await atomicWriteJson(trashMetaPath, {
                  id: trashId,
                  originalId: finalWorkId,
                  title: existingWorkMeta?.title || finalTitle,
                  author: existingWorkMeta?.author || 'Unknown',
                  ...(prevSourceHash ? { sourceHash: prevSourceHash } : {}),
                  trashedAt: new Date().toISOString(),
                  reason: 'replaced-by-obsidian-import',
                  notesPreserved: true,
                });
                try {
                  await renameWithRetry(stagedBookDir, finalBookDir);
                } catch (swapErr) {
                  await fsp.unlink(trashMetaPath).catch(() => {});
                  await renameWithRetry(trashDir, finalBookDir).catch(() => {});
                  throw swapErr;
                }
              } else {
                await renameWithRetry(stagedBookDir, finalBookDir);
              }
            } finally {
              await fsp.rm(stageDir, { recursive: true, force: true }).catch(() => {});
            }

            const workId = finalWorkId;
            const destRel = `books/${workId}/source.epub`;
            if (cls.status === 'changed') updated += 1;
            else copied += 1;

            const epubWords = (imported.work.pages || 0) * 275;
            totalWords += epubWords;
            await journalFile(file.relPath, {
              action: 'sources',
              sourceSha256: srcHash,
              destRelPath: destRel,
              destSha256: srcHash,
              workId,
              importedAt: new Date().toISOString(),
            });
            sourcesOut.push({
              id: workId,
              title: finalTitle,
              path: file.relPath,
              format: 'epub',
            });
          }
        } catch (err) {
          errors.push({ path: file.relPath, error: formatImportFileError(err) });
        } finally {
          if (!later) doneCount += 1;
          emitProgress(file.folder);
        }
      };

      for (const item of epubSources) {
        if (isStopping()) break;
        await processOneEpubSource(item);
      }

      // Process non-EPUB sources in fail-closed privacy batches so `privacy/exclusions.json`
      // is written once per chunk (before any book files in the chunk hit disk) instead of
      // once per file, while keeping every book write atomic and stoppable between files.
      for (let offset = 0; offset < otherSources.length; offset += PRIVACY_BATCH_SIZE) {
        if (isStopping()) break;
        const chunk = otherSources.slice(offset, offset + PRIVACY_BATCH_SIZE);
        const prepared = [];
        const sameItems = [];
        const preparedPrivToApply = [];

        await mapConcurrent(chunk, COPY_CONCURRENCY, async ({ file, allowAgents }) => {
          if (isStopping()) return;
          try {
            const isVerbatimBinary = file.ext === '.pdf' || file.ext === '.doc';
            const useStream = isVerbatimBinary && file.size > STREAM_THRESHOLD_BYTES;
            if (!isVerbatimBinary && file.size > MAX_TEXT_IMPORT_BYTES) {
              errors.push({ path: file.relPath, error: 'File is too large to read as a source document.' });
              doneCount += 1;
              emitProgress(file.folder);
              return;
            }
            const buf = useStream ? null : await fsp.readFile(file.absPath);
            const srcHash = useStream ? await sha256FileStream(file.absPath) : sha256(buf);
            const cls = await classifyFileAgainstArchive(archiveDir, vaultEntry.files, file, srcHash, 'sources');

            if (cls.status === 'same') {
              sameItems.push({
                file,
                privItem: cls.prev?.workId && !allowAgents
                  ? { ref: cls.prev.workId, kind: 'work', label: file.stem, allowAgents: false }
                  : null,
              });
              return;
            }

            if (cls.status === 'conflict') {
              const origAbs = safeResolve(archiveDir, ...cls.prev.destRelPath.split('/'));
              const siblingAbs = await pickConflictSiblingPath(origAbs, today);
              const privItem = cls.prev.workId && !allowAgents
                ? { ref: cls.prev.workId, kind: 'work', label: file.stem, allowAgents: false }
                : null;
              if (privItem) preparedPrivToApply.push(privItem);
              prepared.push({
                kind: 'conflict',
                file,
                allowAgents,
                buf,
                useStream,
                srcHash,
                cls,
                siblingAbs,
                privItem,
              });
              return;
            }

            let title = file.stem || file.name;
            let author = 'Unknown';
            let rawBlocks = [];
            let decoded = null;
            let parsed = null;

            if (file.isMarkdown) {
              decoded = decodeStrictUtf8(buf);
              if (decoded.ok) {
                const mdRes = markdownToBookBlocks(decoded.text, title);
                parsed = mdRes.parsed;
                title = parsed.title || title;
                author = authorOf(parsed.frontMatter?.data);
                rawBlocks = mdRes.blocks;
              }
            } else if (file.ext === '.txt') {
              decoded = decodeStrictUtf8(buf);
              if (decoded.ok) {
                rawBlocks = decoded.text
                  .replace(/\r\n?/g, '\n')
                  .split(/\n{2,}/)
                  .map((p) => p.trim())
                  .filter(Boolean)
                  .map((text) => ({ kind: 'p', text }));
              }
            } else if (file.ext === '.html' || file.ext === '.htm') {
              decoded = decodeStrictUtf8(buf);
              const htmlStr = decoded.ok ? decoded.text : buf.toString('latin1');
              const parsedHtml = htmlToBookBlocks(htmlStr);
              if (parsedHtml.title) title = parsedHtml.title;
              rawBlocks = parsedHtml.blocks;
            } else if (file.ext === '.docx') {
              rawBlocks = docxBufferToBlocks(buf);
            } else if (file.ext === '.pdf' || file.ext === '.doc') {
              rawBlocks = [];
            }

            if (rawBlocks.length === 0) {
              rawBlocks = [{ kind: 'p', text: NO_WORDS + file.name }];
            }

            const workId =
              cls.status === 'changed' && cls.prev?.workId
                ? cls.prev.workId
                : allocateSyncWorkId(title);
            const privItem = !allowAgents
              ? { ref: workId, kind: 'work', label: title, allowAgents: false }
              : null;
            if (privItem) preparedPrivToApply.push(privItem);

            prepared.push({
              kind: 'doc',
              file,
              allowAgents,
              buf,
              useStream,
              decoded,
              parsed,
              srcHash,
              cls,
              workId,
              title,
              author,
              rawBlocks,
              privItem,
            });
          } catch (err) {
            errors.push({ path: file.relPath, error: formatImportFileError(err) });
            doneCount += 1;
            emitProgress(file.folder);
          }
        });

        // Handle unchanged items first (record per-file errors instead of aborting if privacy fails)
        if (sameItems.length > 0) {
          const samePriv = sameItems.map((s) => s.privItem).filter(Boolean);
          try {
            if (samePriv.length > 0) await ensureEntityExclusions(samePriv);
            for (const s of sameItems) {
              unchanged += 1;
              if (s.privItem) entityPrivacyEntries.push(s.privItem);
              doneCount += 1;
              emitProgress(s.file.folder);
            }
          } catch (privErr) {
            for (const s of sameItems) {
              errors.push({ path: s.file.relPath, error: formatImportFileError(privErr) });
              doneCount += 1;
              emitProgress(s.file.folder);
            }
          }
        }

        if (isStopping()) break;

        // B5: write fail-closed privacy exclusions for the chunk BEFORE any book files hit disk
        let addedPreparedPriv = [];
        try {
          if (preparedPrivToApply.length > 0) {
            addedPreparedPriv = await ensureEntityExclusions(preparedPrivToApply);
          }
        } catch (privErr) {
          for (const item of prepared) {
            errors.push({ path: item.file.relPath, error: formatImportFileError(privErr) });
            doneCount += 1;
            emitProgress(item.file.folder);
          }
          continue;
        }

        const startedRefsLower = new Set();
        await mapConcurrent(prepared, COPY_CONCURRENCY, async (item) => {
          if (isStopping()) return;
          if (item.privItem) startedRefsLower.add(item.privItem.ref.trim().toLowerCase());
          const { file } = item;
          const writeSourceDest = async (targetAbs) => {
            if (item.useStream) {
              await atomicCopyFileStream(file.absPath, targetAbs);
            } else {
              await atomicWriteFile(targetAbs, item.buf);
            }
          };
          try {
            if (item.privItem) entityPrivacyEntries.push(item.privItem);

            if (item.kind === 'conflict') {
              await writeSourceDest(item.siblingAbs);
              const keptRel = toArchiveRelPosix(archiveDir, item.siblingAbs);
              conflicts.push({
                path: file.relPath,
                kept: keptRel,
                reason: item.cls.conflictReason || 'edited-in-both',
              });
              await journalFile(file.relPath, {
                ...item.cls.prev,
                sourceSha256: item.srcHash,
                lastConflictCopy: keptRel,
                importedAt: new Date().toISOString(),
              });
              return;
            }

            // Re-check live archive hash right before writing so an edit saved while earlier
            // files in this chunk were writing is never overwritten.
            const liveCls = await classifyFileAgainstArchive(
              archiveDir,
              vaultEntry.files,
              file,
              item.srcHash,
              'sources'
            );
            if (liveCls.status === 'same') {
              unchanged += 1;
              return;
            }
            if (liveCls.status === 'conflict') {
              const origRel = liveCls.prev?.destRelPath || `books/${item.workId}/source${file.ext || ''}`;
              const origAbs = safeResolve(archiveDir, ...origRel.split('/'));
              const siblingAbs = await pickConflictSiblingPath(origAbs, today);
              await writeSourceDest(siblingAbs);
              const keptRel = toArchiveRelPosix(archiveDir, siblingAbs);
              conflicts.push({
                path: file.relPath,
                kept: keptRel,
                reason: liveCls.conflictReason || 'edited-in-both',
              });
              await journalFile(file.relPath, {
                ...(liveCls.prev || item.cls.prev || {}),
                sourceSha256: item.srcHash,
                lastConflictCopy: keptRel,
                importedAt: new Date().toISOString(),
              });
              return;
            }

            if (file.isMarkdown || file.ext === '.txt') {
              collectNotUnderstood(file, item.buf, item.decoded, item.parsed, notUnderstood);
            }

            const { workId, title, author, rawBlocks, cls, srcHash, buf } = item;
            const textId = `t-${workId.replace(/^w-/, '')}-1`;
            const bookDir = safeResolve(booksRoot, workId);
            const textDir = safeResolve(bookDir, 'text');

            // B4: preserve user-edited book metadata (note, status, progress, author, motifs, tags, etc.) on update
            const existingWorkMeta = cls.status === 'changed'
              ? await readJsonIfExists(safeResolve(bookDir, 'meta.json'), null).catch(() => null)
              : null;

            const blocks = rawBlocks.map((b, idx) => ({
              id: `${textId}:${idx + 1}`,
              n: idx + 1,
              kind: b.kind || 'p',
              text: b.text,
            }));
            const docWords = blocks.reduce((sum, b) => sum + wordCount(b.text), 0);
            const pages = Math.max(1, Math.round(docWords / 275));
            const { spineColor, heightMm, spineMm } = deterministicShelfStyle(workId, title, Math.max(20, pages));

            await ensureDir(textDir);

            const sourceFileName = `source${file.ext || ''}`;
            await writeSourceDest(safeResolve(bookDir, sourceFileName));

            const effectiveTitle = existingWorkMeta?.title || title;
            const textObj = {
              id: textId,
              workId,
              n: 1,
              title: effectiveTitle,
              short: existingWorkMeta?.short || effectiveTitle,
              label: 'Document',
              form: 'prose',
              words: docWords,
              blocks,
              footnotes: [],
            };
            await atomicWriteJson(safeResolve(textDir, '001.json'), textObj);

            const workMeta = {
              id: workId,
              title,
              short: title,
              author,
              authorSort: computeAuthorSort(author.split(' & ')[0]),
              year: null,
              yearLabel: '',
              language: 'English',
              originalLanguage: 'English',
              kind: 'source',
              subjects: [],
              motifs: [],
              acquired: today,
              addedAt: new Date().toISOString(), // `acquired` is only a day: this keeps the order in which the books of one day came
              lastOpened: null,
              status: 'unread',
              progress: 0,
              timesRead: 0,
              note: '',
              edition: (file.ext || '').replace(/^\./, '').toUpperCase() || 'SOURCE',
              pages,
              format: 'document',
              spineColor,
              heightMm,
              spineMm,
              rights: 'personal',
              quotable: true,
              ...(existingWorkMeta && typeof existingWorkMeta === 'object' ? existingWorkMeta : {}),
              id: workId,
              pages,
              sourceFilename: file.name,
              sourcePath: file.relPath,
              textIds: [textId],
            };
            if (existingWorkMeta && !existingWorkMeta.addedAt) delete workMeta.addedAt; // it came before moments were kept, and has only its day
            await atomicWriteJson(safeResolve(bookDir, 'meta.json'), workMeta);

            if (cls.status === 'changed') updated += 1;
            else copied += 1;
            totalWords += docWords;

            await journalFile(file.relPath, {
              action: 'sources',
              sourceSha256: srcHash,
              destRelPath: `books/${workId}/${sourceFileName}`,
              ...(unreadable.has(file) ? { unreadable: true } : {}),
              destSha256: srcHash,
              workId,
              importedAt: new Date().toISOString(),
            });
            sourcesOut.push({
              id: workId,
              title: workMeta.title,
              path: file.relPath,
              format: (file.ext || '').replace(/^\./, '') || 'file',
            });
          } catch (err) {
            errors.push({ path: file.relPath, error: formatImportFileError(err) });
          } finally {
            doneCount += 1;
            emitProgress(file.folder);
          }
        });

        if (addedPreparedPriv.length > 0 && isStopping()) {
          await rollbackUnwrittenExclusions(addedPreparedPriv, startedRefsLower);
        }
      }
    }

    // ----- 5. Process `templates` bucket (byte for byte; agents are never given templates) -----
    if (templatesBucket.length > 0) {
      const { day } = await templatesOfVault(resolvedVault, []);
      const places = templatePlaces(templatesBucket, { day, vaultFiles: vaultEntry.files });
      for (const file of templatesBucket) {
        if (isStopping()) break;
        try {
          const buf = await fsp.readFile(file.absPath);
          const srcHash = sha256(buf);
          const decoded = decodeStrictUtf8(buf);
          if (!decoded.ok) {
            notUnderstood.push({ path: file.relPath, kind: 'non-utf8', detail: 'File is not valid UTF-8; copied verbatim as raw bytes.' });
          } else if (hasTemplaterCommands(decoded.text)) {
            notUnderstood.push({ path: file.relPath, kind: 'templater', detail: 'Commands of Templater stay as they are written.' });
          }
          const destRelPath = places.get(file.relPath);
          const destAbs = safeResolve(archiveDir, ...destRelPath.split('/'));
          // Nobody can save a template between the look at what stands there and the write.
          await withTemplateLock(archiveDir, async () => {
            const cls = await classifyFileAgainstArchive(archiveDir, vaultEntry.files, file, srcHash, 'templates', destRelPath);
            const prevChosen = cls.prev?.chosenDefault ? { chosenDefault: true } : {};
            const prevConflictDefaults = Array.isArray(cls.prev?.chosenConflictDefaults) && cls.prev.chosenConflictDefaults.length
              ? { chosenConflictDefaults: cls.prev.chosenConflictDefaults } : {};
            const prevConflicts = Array.isArray(cls.prev?.conflictCopies) ? cls.prev.conflictCopies : (cls.prev?.lastConflictCopy ? [cls.prev.lastConflictCopy] : []);
            const entry = {
              action: 'templates',
              sourceSha256: srcHash,
              destRelPath,
              destSha256: srcHash,
              importedAt: new Date().toISOString(),
              ...prevChosen,
              ...prevConflictDefaults,
              ...(prevConflicts.length ? { conflictCopies: prevConflicts } : {}),
            };
            if (cls.status === 'same') {
              unchanged += 1;
              if (!cls.prev) await journalFile(file.relPath, entry);
              return;
            }
            templates += 1;
            if (cls.status === 'conflict') {
              const siblingAbs = await pickConflictSiblingPath(destAbs, today);
              const kept = toArchiveRelPosix(archiveDir, siblingAbs);
              await atomicWriteFile(siblingAbs, buf);
              conflicts.push({ path: file.relPath, kept, reason: cls.conflictReason || 'edited-in-both' });
              const conflictCopies = [...new Set([...prevConflicts, kept])];
              // One of yours that never came from the vault is not to be written over by a later move either.
              await journalFile(file.relPath, { ...entry, destSha256: cls.prev?.destSha256 ?? null, lastConflictCopy: kept, conflictCopies });
              return;
            }
            await atomicWriteFile(destAbs, buf);
            if (cls.status === 'changed') updated += 1;
            else copied += 1;
            await journalFile(file.relPath, entry);
          });
        } catch (err) {
          errors.push({ path: file.relPath, error: err?.message || String(err) });
        } finally {
          doneCount += 1;
          emitProgress(file.folder);
        }
      }
    }

    // ----- 6. Privacy summary (exclusions were already applied fail-closed before content writes) -----
    const privacySummary = {
      defaultAllowAgents: false,
      excludedFolders: notesPrivacyEntries.filter((e) => !e.allowAgents).map((e) => e.folder),
      allowedFolders: notesPrivacyEntries.filter((e) => e.allowAgents).map((e) => e.folder),
      excludedRefs: [...new Set(entityPrivacyEntries.filter((e) => !e.allowAgents).map((e) => e.ref))],
    };

    // ----- 7. Single final index sync + archive change notification -----
    // Once copying is over, both indexes can read beside one another. The report
    // still waits for its links and a change during the read is reconciled below.
    const [syncRes] = await Promise.all([syncNoteIndex(archiveDir), reading?.indexImportedNotes()]);
    safeNotifyArchive(archiveDir);

    // Query resolved & unresolved links across imported `notes` files from SQLite cache
    let linksKept = 0;
    const chaptersHere = new Set([...manuscriptGroups.values()].flatMap((g) => g.chapters.map((f) => f.stem.toLowerCase())));
    const leafOf = (raw) => String(raw).replace(/^!?\[\[|\]\]$/g, '').split(/[|#]/)[0].trim().split('/').pop().replace(/\.md$/i, '').toLowerCase();
    const unresolved = [];
    if (importedNotePathsForLinks.size > 0 && syncRes?.db) {
      const db = syncRes.db;
      const leadsToDay = await daysHere(archiveDir); // those that came earlier, and those you wrote here, count too
      const linkRows = db
        .prepare(
          'SELECT source_path, raw_target, target_path_raw, status FROM links ORDER BY source_path ASC, line ASC'
        )
        .all();
      for (const r of linkRows) {
        if (!importedNotePathsForLinks.has(r.source_path)) continue;
        // A link to one of your days leads to the daybook, one to a chapter opens it in the Studio (movedChapter below).
        if (r.status === 'resolved' || (r.status === 'unresolved' && (leadsToDay(r.target_path_raw) || chaptersHere.has(leafOf(r.raw_target))))) {
          linksKept += 1;
        } else if (
          r.status === 'unresolved' ||
          r.status === 'ambiguous' ||
          r.status === 'missing-heading' ||
          r.status === 'missing-block'
        ) {
          unresolved.push({
            path: r.source_path,
            link: r.raw_target,
            reason: r.status,
          });
        }
      }
    }

    emitProgress('', true);

    // Notes the app takes for a sync program's copy of another one, and so leaves out of its lists.
    const syncCopies = [];
    const namesIn = new Map(); // folder -> the names in it, in the archive and in the vault
    for (const { file } of notesBucket) {
      if (!namesIn.has(folderAt(file))) {
        namesIn.set(folderAt(file), await fsp.readdir(path.join(notesRoot, ...folderAt(file).split('/'))).catch(() => []));
      }
      namesIn.get(folderAt(file)).push(path.posix.basename(file.at));
    }
    for (const { file } of notesBucket) {
      const copy = copyOfNote(path.posix.basename(file.at), namesIn.get(folderAt(file)));
      if (copy) syncCopies.push({ path: file.relPath, of: folderAt(file) ? `${folderAt(file)}/${copy.matchedSibling}` : copy.matchedSibling });
    }

    // Those that are called something else here, because not every computer takes the name they have in the vault.
    const renamed = [];
    for (const { file } of notesBucket) if (file.at !== file.relPath && (await statIfExists(safeResolve(notesRoot, ...file.at.split('/'))))) renamed.push({ path: file.relPath, kept: `memory/notes/${file.at}` });

    // What you said agents may read, and what stays private all the same: a move only ever closes, so what was closed
    // before is yours to open. It is named, for you to know. `ref`: what became of it, when that is not a note.
    const staysPrivate = [];
    const rules = await getExclusions(archiveDir).catch(() => null); // not to be read: then nobody can say, and `errors` has it
    if (rules?.items.length) {
      const mayRead = agentAccess(rules);
      const leftOut = new Set(syncCopies.map((c) => c.path));
      let map = null;
      const chapters = new Map(); // by manuscript: the chapters it has now
      const inManuscript = async (id, chapter) => {
        if (!chapters.has(id)) {
          const doc = await readJsonIfExists(safeResolve(archiveDir, 'manuscripts', id, 'manuscript.json'), null).catch(() => null);
          chapters.set(id, new Set((doc?.chapters || []).map((c) => c?.id)));
        }
        return chapters.get(id).has(chapter);
      };
      // What you have thrown away since is nowhere to be opened, so it is not named.
      const isHere = (rec) =>
        rec.memoryId ? map.entries?.given.has(rec.memoryId) : rec.chapterId ? inManuscript(rec.manuscriptId, rec.chapterId) : map.knownWorks.has(rec.workId);
      for (const file of discoveredFiles) {
        const rec = vaultEntry.files[file.relPath];
        if (!rec || leftOut.has(file.relPath)) continue;
        const choice = resolveChoice(file.folder);
        if (!choice.allowAgents || choice.action === 'exclude') continue;
        if (rec.action === 'notes') {
          const at = file.isNote && rec.destRelPath?.startsWith('memory/notes/') && rec.destRelPath.slice('memory/notes/'.length);
          if (!at || mayRead(at).allowed || !(await statIfExists(safeResolve(notesRoot, ...at.split('/'))))) continue;
          staysPrivate.push({ path: file.at });
          continue;
        }
        const ref = rec.memoryId || rec.chapterId || rec.workId;
        if (!ref) continue;
        map ||= await loadArchiveExclusionMap(archiveDir);
        if (matchExclusion(rules, ref, { manuscriptId: rec.manuscriptId }, map) && (await isHere(rec))) staysPrivate.push({ path: file.relPath, ref });
      }
      staysPrivate.sort((a, b) => naturalCompare(a.path, b.path));
    }

    const processed = copied + updated + unchanged + conflicts.length + excluded + errors.length;
    const remaining = Math.max(0, totalWork - processed);
    const stopped = Boolean(isStopping() && remaining > 0);

    const nowIso = new Date().toISOString();
    const report = {
      id: `imp-${today}-${crypto.randomBytes(4).toString('hex')}`,
      at: nowIso,
      vaultPath: resolvedVault,
      ms: Math.round((performance.now() - t0) * 100) / 100,
      stopped,
      remaining,
      totalDiscovered,
      copied,
      updated,
      unchanged,
      excluded,
      attachments,
      // As many as there are to be seen now: a sync program's copy is left out of the lists.
      notesImported: notesBrought.size - syncCopies.filter((c) => notesBrought.has(c.path)).length,
      manuscripts: manuscriptsOut,
      daybookEntries,
      sources: sourcesOut,
      templates,
      words: totalWords,
      linksKept,
      unresolved,
      notUnderstood,
      conflicts,
      syncCopies,
      renamed,
      staysPrivate,
      skipped,
      errors,
      privacy: privacySummary,
    };

    vaultEntry.vaultPath = resolvedVault;
    vaultEntry.lastImportAt = nowIso;
    vaultEntry.folderConfigs = effectiveChoices;
    manifest.reports = [report, ...manifest.reports].slice(0, MAX_SAVED_REPORTS);
    await writeManifest(archiveDir, manifest);
    await clearManifestJournal(archiveDir);

    runState.lastReport = report;
    return report;
    } catch (err) {
      runState.lastReport = null;
      runState.lastError = err?.message || String(err);
      throw err;
    } finally {
      reading?.importing(0, 0);
      runState.running = false;
      runState.stopping = false;
      cleanupToken();
    }
  });
}

/**
 * A link in a note to a file that moved into the Studio as a chapter: where that chapter is now, or null. Where several
 * files have the name (an old draft beside the new one), one that had it in an earlier move comes last, then a folder called
 * old, then the longer manuscript wins.
 */
export async function movedChapter(archiveDir, target) {
  const bare = (s) => String(s || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.(md|markdown|txt)$/i, '').toLowerCase();
  const want = bare(String(target || '').split('#')[0]);
  if (!want) return null;
  const found = [];
  for (const vault of Object.values((await readManifest(archiveDir)).vaults)) {
    for (const [rel, entry] of Object.entries(vault?.files || {})) {
      if (entry?.action !== 'manuscript' || !entry.manuscriptId || !entry.chapterId) continue;
      for (const at of [rel, ...(entry.formerly || [])].map(bare)) {
        if (at !== want && !at.endsWith('/' + want)) continue;
        found.push({ ...entry, former: at !== bare(rel), old: /(^|\/)[^/]*\b(old|archived?|backups?|previous)\b[^/]*\//.test(at) });
        break;
      }
    }
  }
  const metas = new Map();
  for (const x of found) {
    if (!metas.has(x.manuscriptId)) metas.set(x.manuscriptId, await readJsonIfExists(safeResolve(archiveDir, 'manuscripts', x.manuscriptId, 'manuscript.json'), null).catch(() => null));
    const chapters = metas.get(x.manuscriptId)?.chapters || [];
    x.length = chapters.length;
    x.chapter = chapters.find((c) => c.id === x.chapterId);
  }
  const [best] = found.filter((x) => x.chapter).sort((a, b) => a.former - b.former || a.old - b.old || b.length - a.length);
  return best ? { id: best.chapterId, title: best.chapter.title || '' } : null;
}

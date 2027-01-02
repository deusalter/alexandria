import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  areSameFile,
  atomicWriteFile,
  atomicWriteJson,
  contentRevision,
  copyToTrash,
  ensureDir,
  moveToTrash,
  renameWithRetry,
  safeResolve,
  stillHolds,
  untilKept,
  wordCount,
} from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { computeLineDiff } from '../line-diff.mjs';
import { createVersionSnapshot } from '../manuscripts/versions.mjs';
import { manuscriptMetaPath, stemBesideChapter, withManuscriptLock } from '../manuscripts/paths.mjs';
import { archiveQueueKey, enqueueWrite } from '../writes.mjs';
import {
  buildSiblingLookup,
  canonicalPathKey,
  checkPortableFilename,
  classifyArchiveFile,
  detectCloudPlaceholder,
  detectGitConflictMarkers,
  isStructuredArchiveDir,
  isSyncTempFile,
  normalizeNfcPath,
  parseConflictFilename,
  unwrapConflictFilename,
} from './names.mjs';
import { madeOf, settleMade } from './made.mjs';
import { copyIn, copyOfNote, knownComputerNames } from './pages.mjs';
import { knownIndexedNotePaths } from '../notes/index-db.mjs';
import {
  mergeGitConflictedJsonl,
  mergeJsonlContent,
  mergeStateJson,
  splitMark,
} from './merge.mjs';
import { removedFrom } from './removed.mjs';
import { RULES_REL, settleRules } from './rules.mjs';
import { hasLocalRulesJournal } from './rules-journal.mjs';
import { ARCHIVE_META_REL, initArchiveSettingsMark, localMarkerKey } from './archive-meta.mjs';
import { initKnownFolders, isFileHeldArrived, noteOwnAppFile } from './folder-arrival.mjs';
import {
  acknowledgeLocalFileChange,
  checkIdenticalPairReady,
  clearIdenticalHold,
  dirEntrySignature,
  pruneIdenticalPairs,
  recordRetiredIdentical,
  recoverMissingRetiredCopies,
  retireOrphanedWaitingCopies,
} from './identical-hold.mjs';
import { clearSyncInstance, noteSyncInstance } from './shared.mjs';
import {
  clearUnreadableFile,
  httpReadError,
  isUnreadableFileError,
  listUnreadableFiles,
  noteUnreadableFile,
  plainReadErrorMessage,
  waitForUnreadableRecovery,
} from './unreadable.mjs';
import { ensureSharedNotesClosedOnce } from '../notes/privacy.mjs';
import { withArchiveLock } from '../memory/lock.mjs';
import { rulesChanged } from '../memory/rules-changed.mjs';

// An app says that it is there when it starts and when you write, not by the clock: in a synced folder every saying is sent
// to your other computers, and an app left open would go on saying it all day.
const PEER_AGAIN_MS = 30 * 60 * 1000;
const PEER_STALE_MS = 2 * 60 * 60 * 1000;
const PEER_PRUNE_MS = 24 * 60 * 60 * 1000;
const INCOMPLETE_RETRY_DELAYS_MS = [250, 750, 2000];
const MAX_CONFLICT_TEXT_BYTES = 8 * 1024 * 1024;
const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

const USER_SCAN_ROOTS = [
  'books',
  'notes',
  'manuscripts',
  'memory/yours',
  'memory/notes',
  'memory/agents',
  'proposals',
  'privacy',
  'discoveries',
  'scholar',
  'summons',
  'templates',
  'errands',
  'compositions',
  'mornings',
];

const TEXT_EXTENSIONS = new Set([
  '.md',
  '.markdown',
  '.txt',
  '.json',
  '.jsonl',
  '.csv',
  '.tsv',
  '.yaml',
  '.yml',
  '.xml',
  '.csl',
  '.bib',
  '.ris',
]);

// Process-scoped opaque machine identifier (no username or hostname ever written to disk).
const PROCESS_MACHINE_ID = `${process.platform}-${crypto.randomBytes(4).toString('hex')}`;

// Per-archive live sync monitor state.
const syncMonitors = new Map();
// Lightweight per-archive file stat cache (`relPath -> { mtimeMs, size, status }`)
// so repeated reconcile passes at 1,700+ notes never re-read unchanged files.
const archiveFileCheckCaches = new Map();

function getFileCheckCache(archiveDir) {
  const k = archiveKey(archiveDir);
  let map = archiveFileCheckCaches.get(k);
  if (!map) {
    map = new Map();
    archiveFileCheckCaches.set(k, map);
  }
  return map;
}

/**
 * Invalidate the cached reconcile snapshot for `archiveDir` (called when files change).
 */
export function invalidateSyncCache(archiveDir) {
  const state = syncMonitors.get(archiveKey(archiveDir));
  if (state) {
    state.lastSnapshot = null;
  }
}

function extractMemoryFrontMatterId(text) {
  if (typeof text !== 'string') return null;
  const fm = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!fm) return null;
  const m = /^id:\s*(.+)$/m.exec(fm[1]);
  if (!m) return null;
  let val = m[1].trim();
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    val = val.slice(1, -1);
  }
  return val || null;
}

function resolveOpenRoute(cls, primaryText = null) {
  if (cls.domain === 'memory' && typeof primaryText === 'string') {
    const id = extractMemoryFrontMatterId(primaryText);
    if (id) return `#human-memory/${encodeURIComponent(id)}`;
  }
  return cls.openRoute;
}

function archiveKey(archiveDir) {
  const resolved = path.resolve(archiveDir);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function getSyncMachineId() {
  return PROCESS_MACHINE_ID;
}

async function safeReadDir(dirPath) {
  try {
    return await fs.readdir(dirPath, { withFileTypes: true });
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return [];
    if (isUnreadableFileError(err)) return [];
    throw err;
  }
}

async function safeStat(filePath) {
  try {
    return await fs.stat(filePath);
  } catch {
    return null;
  }
}

async function safeReadBuffer(filePath, maxBytes = MAX_CONFLICT_TEXT_BYTES) {
  try {
    const st = await fs.stat(filePath);
    if (!st.isFile()) return null;
    if (st.size > maxBytes) {
      const fh = await fs.open(filePath, 'r');
      try {
        const buf = Buffer.alloc(maxBytes);
        const { bytesRead } = await fh.read(buf, 0, maxBytes, 0);
        return { buf: buf.subarray(0, bytesRead), stat: st, truncated: true };
      } finally {
        await fh.close().catch(() => {});
      }
    }
    const buf = await fs.readFile(filePath);
    return { buf, stat: st, truncated: false };
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return null;
    }
    if (isUnreadableFileError(err)) {
      return { unreadable: true, err };
    }
    throw err;
  }
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function conflictIdFor(kind, relPath, otherRelPath = '') {
  const digest = crypto
    .createHash('sha256')
    .update(`${kind}\0${canonicalPathKey(relPath)}\0${canonicalPathKey(otherRelPath)}`)
    .digest('hex')
    .slice(0, 16);
  return `conf-${digest}`;
}

function isTextExt(fileName) {
  return TEXT_EXTENSIONS.has(path.posix.extname(String(fileName || '')).toLowerCase());
}

function hasNullPadding(buf) {
  if (!buf || buf.length < 4) return false;
  // Detect sparse zero-filled transfer blocks (4+ consecutive NUL bytes in a text/JSON file).
  return buf.includes(Buffer.from([0, 0, 0, 0]));
}

/**
 * Inspect whether a text/JSON/JSONL file is ready to read, half-written during sync,
 * a cloud placeholder, or contains git in-file conflict markers.
 */
export async function inspectFileIntegrity(filePath, fileName, preStat = null, { archiveDir = null, relPath = null } = {}) {
  const stat = preStat || (await safeStat(filePath));
  const placeholder = detectCloudPlaceholder(fileName, stat);
  if (placeholder) {
    return { status: 'placeholder', placeholder, stat };
  }
  if (!stat || !stat.isFile()) {
    return { status: 'missing', stat: null };
  }
  if (!isTextExt(fileName)) {
    return { status: 'ok', binary: true, stat };
  }

  const read = await safeReadBuffer(filePath);
  if (!read) {
    return { status: 'incomplete', reason: 'File is busy or unavailable while syncing.', stat };
  }
  if (read.unreadable) {
    if (archiveDir && relPath) noteUnreadableFile(archiveDir, relPath, read.err);
    return {
      status: 'incomplete',
      unreadable: true,
      code: read.err?.code || 'UNKNOWN',
      reason: plainReadErrorMessage(relPath || fileName, read.err),
      stat,
    };
  }
  if (archiveDir && relPath) clearUnreadableFile(archiveDir, relPath);
  const { buf } = read;
  if (hasNullPadding(buf)) {
    return { status: 'incomplete', reason: 'File contains unwritten zero blocks (still syncing).', stat };
  }

  let text;
  try {
    text = STRICT_UTF8.decode(buf);
  } catch {
    return { status: 'incomplete', reason: 'File has incomplete UTF-8 bytes (still syncing).', stat };
  }

  const markers = detectGitConflictMarkers(text);
  if (markers) {
    return { status: 'git-markers', text, buf, markers, stat };
  }

  const ext = path.posix.extname(fileName).toLowerCase();
  if (ext === '.json' && buf.length > 0) {
    try {
      const json = JSON.parse(text);
      return { status: 'ok', text, buf, json, stat };
    } catch {
      return { status: 'incomplete', reason: 'JSON file is truncated (still syncing).', stat };
    }
  }

  if (ext === '.jsonl' && buf.length > 0) {
    if (endsInHalfALine(text)) return { status: 'incomplete', reason: 'JSONL file ends with an incomplete record (still syncing).', stat };
  }

  return { status: 'ok', text, buf, stat };
}

function endsInHalfALine(text) {
  const last = text.replace(/^\uFEFF/, '').trimEnd().split('\n').at(-1);
  try { if (last) JSON.parse(last); return false; } catch { return true; }
}

/**
 * Ensure `.alexandria/` has ignore markers so sync tools / git do not sync machine-local caches,
 * and clean up any conflict copies that a sync tool created inside `.alexandria/`.
 */
export async function ensureCacheSyncProtection(archiveDir) {
  const cacheDir = path.join(path.resolve(archiveDir), '.alexandria');
  await ensureDir(cacheDir);
  const gitignorePath = path.join(cacheDir, '.gitignore');
  try {
    await fs.access(gitignorePath);
  } catch {
    await atomicWriteFile(gitignorePath, '*\n', 'utf8').catch(() => {});
  }
  const nobackupPath = path.join(cacheDir, '.nobackup');
  try {
    await fs.access(nobackupPath);
  } catch {
    await atomicWriteFile(nobackupPath, '', 'utf8').catch(() => {});
  }
  return cleanCacheConflictCopies(archiveDir);
}

/**
 * Remove unambiguous sync conflict copies inside `.alexandria/` (index, undo, caches).
 * Uses strict `parseConflictFilename(..., { allowAmbiguous: false })` only, so real undo
 * files (including titles like `ms-sync-conflict-diary.json`) are never removed.
 */
export async function cleanCacheConflictCopies(archiveDir) {
  const cacheDir = path.join(path.resolve(archiveDir), '.alexandria');
  let cleaned = 0;

  async function walkCache(dirPath) {
    const entries = await safeReadDir(dirPath);
    const names = entries.filter((e) => e.isFile()).map((e) => e.name);
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        await walkCache(full);
        continue;
      }
      if (!entry.isFile()) continue;
      if (parseConflictFilename(entry.name, names, { allowAmbiguous: false }) !== null) {
        try {
          await fs.unlink(full);
          cleaned += 1;
        } catch {
          // Ignore locked files; will be cleaned on next pass.
        }
      }
    }
  }

  await walkCache(cacheDir);
  return cleaned;
}

/**
 * Write or refresh this server instance's presence file in `.alexandria/peers/`.
 * Each instance owns its own filename so two open apps never conflict on presence.
 */
export async function writePeerHeartbeat(
  archiveDir,
  { instanceId = PROCESS_MACHINE_ID, machineId = PROCESS_MACHINE_ID, pid = process.pid, startedAt } = {}
) {
  const peersDir = path.join(path.resolve(archiveDir), '.alexandria', 'peers');
  await ensureDir(peersDir);
  const fileName = `${instanceId}.json`;
  const filePath = path.join(peersDir, fileName);
  const nowIso = new Date().toISOString();
  const payload = {
    instanceId,
    machineId,
    computer: localMarkerKey(archiveDir),
    platform: process.platform,
    pid,
    startedAt: startedAt || nowIso,
    heartbeatAt: nowIso,
  };
  await atomicWriteJson(filePath, payload).catch(() => {});
  return filePath;
}

/**
 * Remove this server instance's presence file on clean shutdown.
 */
export async function removePeerHeartbeat(archiveDir, { instanceId = PROCESS_MACHINE_ID } = {}) {
  const filePath = path.join(path.resolve(archiveDir), '.alexandria', 'peers', `${instanceId}.json`);
  await fs.unlink(filePath).catch(() => {});
}

/**
 * List other Alexandria instances open on this archive and started or written in lately (same computer or synced).
 */
export async function listActivePeers(
  archiveDir,
  { selfInstanceId = null, selfMachineId = PROCESS_MACHINE_ID, selfPid = process.pid, nowMs = Date.now() } = {}
) {
  const peersDir = path.join(path.resolve(archiveDir), '.alexandria', 'peers');
  const entries = await safeReadDir(peersDir);
  const peers = [];

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const full = path.join(peersDir, entry.name);
    let data = null;
    try {
      const raw = await fs.readFile(full, 'utf8');
      data = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!data || typeof data !== 'object') continue;
    if (selfInstanceId && data.instanceId === selfInstanceId) {
      continue;
    }
    if (!selfInstanceId && !data.instanceId && data.machineId === selfMachineId && Number(data.pid) === Number(selfPid)) {
      continue;
    }
    const hbMs = Date.parse(data.heartbeatAt || '') || 0;
    const ageMs = nowMs - hbMs;
    if (ageMs > PEER_PRUNE_MS) {
      await fs.unlink(full).catch(() => {});
      continue;
    }
    if (ageMs <= PEER_STALE_MS && ageMs >= -60_000) {
      peers.push({
        instanceId: String(data.instanceId || `${data.machineId || 'unknown'}-${data.pid || 0}`),
        machineId: String(data.machineId || 'unknown'),
        platform: String(data.platform || 'unknown'),
        startedAt: data.startedAt || null,
        heartbeatAt: data.heartbeatAt || null,
        sameMachine: data.machineId === selfMachineId,
      });
    }
  }
  return peers;
}

function friendlyTitleForPath(relPath, domain) {
  const rel = normalizeNfcPath(relPath);
  const base = path.posix.basename(rel);
  const stem = base.replace(/\.[^.]+$/, '');
  if (domain === 'manuscript') {
    const parts = rel.split('/');
    const msId = parts[1] || '';
    return `${msId} · ${stem}`;
  }
  if (domain === 'annotations') {
    return `Notes on ${stem}`;
  }
  if (domain === 'note') {
    return rel.replace(/^memory\/notes\//, '').replace(/\.md$/i, '');
  }
  if (domain === 'memory') {
    return stem;
  }
  return rel;
}

function makeConflictSummary(c) {
  return {
    id: c.id,
    kind: c.kind,
    provider: c.provider,
    domain: c.domain,
    title: c.title,
    relPath: c.relPath,
    otherRelPath: c.otherRelPath,
    openRoute: c.openRoute,
    detectedAt: c.detectedAt,
    currentMtime: c.currentMtime,
    otherMtime: c.otherMtime,
    currentWords: c.currentWords,
    otherWords: c.otherWords,
    detail: c.detail,
    ...(c.collisionKind ? { collisionKind: c.collisionKind } : {}),
    ...(c.recordConflictCount ? { recordConflictCount: c.recordConflictCount } : {}),
    ...(c.otherBy !== undefined ? { otherBy: c.otherBy } : {}),
  };
}

/**
 * Scan the archive for sync conflicts, cloud placeholders, half-written files, and
 * Windows/macOS name collisions. Optionally auto-merges safe append-only `.jsonl`
 * files and `state.json` (moving superseded conflict copies to `.trash/`).
 */
export async function reconcileSyncArchive(
  archiveDir,
  { autoMerge = true, cleanCache = true, force = false, onAutoMerged = null } = {}
) {
  const base = path.resolve(archiveDir);
  const nowIso = new Date().toISOString();
  const fileCheckCache = getFileCheckCache(base);
  const seenFilesThisPass = new Set();

  let cacheCleaned = 0;
  if (cleanCache) {
    cacheCleaned = await cleanCacheConflictCopies(base);
  }

  // Retire any waiting identical copy whose original was removed from outside while the copy stayed unchanged.
  const retiredOrphans = autoMerge ? await retireOrphanedWaitingCopies(base).catch(() => []) : [];
  if (retiredOrphans.length > 0) {
    for (const copyRel of retiredOrphans) fileCheckCache.delete(copyRel);
    const orphanNotes = retiredOrphans
      .filter((r) => r.startsWith('memory/notes/'))
      .map((r) => r.slice('memory/notes/'.length));
    if (orphanNotes.length > 0) {
      const { removeIndexedPaths } = await import('../notes/index-db.mjs');
      await removeIndexedPaths(base, orphanNotes).catch(() => {});
    }
    const { notifyArchiveChanged } = await import('../index-db.mjs');
    Promise.resolve(notifyArchiveChanged(base, retiredOrphans)).catch(() => {});
  }

  // Safety net: if a copy retired by an earlier automatic pass has words now absent from every
  // active file, conflict copy, and kept version on this computer, restore it before scanning.
  const recoveredCopies = await recoverMissingRetiredCopies(base).catch(() => []);
  const effectiveForce = force || recoveredCopies.length > 0 || retiredOrphans.length > 0;

  // Fast path: when nothing changed since the last pass (watcher has not invalidated snapshot,
  // all directory mtimes match, and any active conflict files still have identical mtime/size),
  // answer from the last pass in < 1 ms while refreshing live peers.
  const monitorState = syncMonitors.get(archiveKey(base));
  if (!effectiveForce && !cleanCache && monitorState && monitorState.lastSnapshot) {
    const snap = monitorState.lastSnapshot;
    let unchanged =
      snap.incompleteCount === 0 &&
      (snap.pendingIdenticalCount || 0) === 0 &&
      listUnreadableFiles(base).length === 0 &&
      (snap.autoMerge || !autoMerge);
    if (unchanged) {
      for (const [dirAbs, prevMtime] of snap.dirMtimes) {
        const st = await safeStat(dirAbs);
        if ((st ? st.mtimeMs : -1) !== prevMtime) {
          unchanged = false;
          break;
        }
      }
    }
    if (unchanged) {
      for (const [fileAbs, prevStat] of snap.conflictFileStats) {
        const st = await safeStat(fileAbs);
        if (!st || st.mtimeMs !== prevStat.mtimeMs || st.size !== prevStat.size) {
          unchanged = false;
          break;
        }
      }
    }
    if (unchanged) {
      const peers = await listActivePeers(base, { selfInstanceId: monitorState.instanceId });
      if (peers.length > 0) {
        await initKnownFolders(base).catch(() => {});
        await ensureSharedNotesClosedOnce(base).catch(() => false);
      }
      const status = {
        ...snap.status,
        multipleOpen: peers.length > 0,
        peers,
        autoMerged: 0,
        cacheCleaned: 0,
        mergedRelPaths: [],
      };
      return { status, conflicts: snap.conflicts };
    }
  }

  const visitedDirMtimes = new Map();
  let peerMachines = null;
  const getPeerMachines = async () => (peerMachines ||= await knownComputerNames(base));
  let seenNotes = null;
  const getSeenNotes = () => (seenNotes ??= knownIndexedNotePaths(base));
  const conflictFileStats = new Map();

  const conflicts = [];
  const placeholders = [];
  const incomplete = [];
  const nameIssues = [];
  let autoMerged = retiredOrphans.length;
  let pendingIdenticalCount = 0;
  const mergedRelPaths = [];
  const seenIdenticalKeys = new Set();

  const seenConflictIds = new Set();
  let sliceSteps = 0;
  const maybeYieldSlice = async () => {
    sliceSteps += 1;
    if (sliceSteps % 25 === 0) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };

  async function inspectDirectory(dirAbs, relPrefix, { recursive = true } = {}) {
    await maybeYieldSlice();
    const dirStat = await safeStat(dirAbs);
    visitedDirMtimes.set(dirAbs, dirStat ? dirStat.mtimeMs : -1);
    const entries = await safeReadDir(dirAbs);
    if (entries.length === 0) return;

    const fileEntries = entries.filter((e) => e.isFile());
    const dirEntries = entries.filter((e) => e.isDirectory());
    const siblingFileNames = fileEntries.map((e) => e.name);
    const siblingLookup = buildSiblingLookup(siblingFileNames);
    const dirSig = dirEntrySignature(entries);

    // 1. Detect case-only and Unicode NFC/NFD name collisions among siblings in this directory.
    const groups = new Map();
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      if (isSyncTempFile(e.name)) continue;
      const key = canonicalPathKey(e.name);
      let list = groups.get(key);
      if (!list) {
        list = [];
        groups.set(key, list);
      }
      list.push(e);
    }

    const collisionSecondaryNames = new Set();
    for (const [, list] of groups) {
      if (list.length < 2) continue;
      // Sort so NFC-normalized name (and lowercase / shorter) is preferred as `current`.
      list.sort((a, b) => {
        const aNfc = a.name === a.name.normalize('NFC') ? 0 : 1;
        const bNfc = b.name === b.name.normalize('NFC') ? 0 : 1;
        if (aNfc !== bNfc) return aNfc - bNfc;
        return a.name.localeCompare(b.name, 'en');
      });
      const primary = list[0];
      for (let i = 1; i < list.length; i++) {
        const secondary = list[i];
        if (!primary.isFile() || !secondary.isFile()) {
          // Directory name collision (e.g. `Research` vs `research` or NFC/NFD folder): record name issue.
          const relA = relPrefix ? `${relPrefix}/${primary.name}` : primary.name;
          const relB = relPrefix ? `${relPrefix}/${secondary.name}` : secondary.name;
          nameIssues.push({
            relPath: relB,
            conflictWith: relA,
            reasons: [
              primary.name.normalize('NFC') === secondary.name.normalize('NFC')
                ? 'Two folders have the same name with different accent encoding (macOS NFD vs Windows NFC).'
                : 'Two folders differ only in capital letters (Windows and macOS treat them as one folder).',
            ],
          });
          continue;
        }
        collisionSecondaryNames.add(secondary.name);
        const relA = relPrefix ? `${relPrefix}/${primary.name}` : primary.name;
        const relB = relPrefix ? `${relPrefix}/${secondary.name}` : secondary.name;
        const absA = path.join(dirAbs, primary.name);
        const absB = path.join(dirAbs, secondary.name);
        const isUnicode = primary.name.normalize('NFC') === secondary.name.normalize('NFC');
        const infoA = await inspectFileIntegrity(absA, primary.name, null, { archiveDir: base, relPath: relA });
        const infoB = await inspectFileIntegrity(absB, secondary.name, null, { archiveDir: base, relPath: relB });

        if (infoA.status === 'incomplete' || infoB.status === 'incomplete') {
          const badRel = infoA.status === 'incomplete' ? relA : relB;
          incomplete.push({ relPath: badRel, openRoute: classifyArchiveFile(badRel).openRoute, reason: 'Incomplete file in name collision.' });
          continue;
        }
        const shaA = infoA.buf ? sha256Hex(infoA.buf) : null;
        const shaB = infoB.buf ? sha256Hex(infoB.buf) : null;
        if (shaA && shaB && shaA === shaB) {
          // Identical bytes under NFC vs NFD (or case duplicate): hidden at once, retired only after
          // staying identical and quiet across two passes with no folder changes in between.
          if (await areSameFile(absA, absB)) {
            continue;
          }
          const pairKey = `twin|${relA}|${relB}`;
          seenIdenticalKeys.add(pairKey);
          if (autoMerge) {
            const readyRes = await checkIdenticalPairReady(base, {
              pairKey,
              primaryRel: relA,
              copyRel: relB,
              kind: 'name-collision',
              primaryAbs: absA,
              copyAbs: absB,
              primaryStat: infoA.stat,
              copyStat: infoB.stat,
              hash: shaA,
              dirSignature: dirSig,
            });
            if (readyRes.ready) {
              const moved = await moveToTrash(base, absB).catch(() => null);
              if (moved) {
                const trashPath = typeof moved === 'string' ? moved : moved.trashPath;
                if (trashPath) {
                  await recordRetiredIdentical(base, {
                    primaryRel: relA,
                    copyRel: relB,
                    hash: shaA,
                    trashRel: path.relative(base, trashPath).replace(/\\/g, '/'),
                    domain: classifyArchiveFile(relA).domain,
                    bytes: infoB.buf.length,
                    kind: 'name-collision',
                    firstSeenAt: readyRes.firstSeenAt,
                    quietMs: readyRes.quietMs,
                  }).catch(() => {});
                }
                autoMerged += 1;
                mergedRelPaths.push(relA);
              }
            } else {
              pendingIdenticalCount += 1;
              if (infoA.stat) conflictFileStats.set(absA, { mtimeMs: infoA.stat.mtimeMs, size: infoA.stat.size });
              if (infoB.stat) conflictFileStats.set(absB, { mtimeMs: infoB.stat.mtimeMs, size: infoB.stat.size });
            }
          }
          continue;
        }

        const cls = classifyArchiveFile(relA);
        const id = conflictIdFor('name-collision', relA, relB);
        if (!seenConflictIds.has(id)) {
          seenConflictIds.add(id);
          conflicts.push({
            id,
            kind: 'name-collision',
            collisionKind: isUnicode ? 'unicode' : 'case',
            provider: 'filesystem',
            domain: cls.domain,
            title: friendlyTitleForPath(relA, cls.domain),
            relPath: relA,
            otherRelPath: relB,
            openRoute: cls.openRoute,
            detectedAt: nowIso,
            currentMtime: infoA.stat ? new Date(infoA.stat.mtimeMs).toISOString() : null,
            otherMtime: infoB.stat ? new Date(infoB.stat.mtimeMs).toISOString() : null,
            currentWords: infoA.text ? wordCount(infoA.text) : 0,
            otherWords: infoB.text ? wordCount(infoB.text) : 0,
            detail: isUnicode
              ? 'Same file name with different accent encoding (Windows NFC vs macOS NFD)'
              : 'Two files differ only in capital letters (Windows/macOS collision)',
          });
        }
      }
    }

    // 2. Inspect each file in this directory.
    const isOrdinaryBookChapterDir = relPrefix.startsWith('books/') && relPrefix.endsWith('/text');
    // Read ordinary small notes in bounded groups. Never speculate on a
    // batch with sibling conflicts, or pass a prefetched body to a merge.
    // The loop below still handles every result in directory order.
    const notes = (relPrefix === 'memory/notes' || relPrefix.startsWith('memory/notes/')) &&
      !collisionSecondaryNames.size;
    const batch = 8;
    let inspected;
    async function inspectNote({ name }) {
      if (name.startsWith('.') || isSyncTempFile(name) || !/\.(md|markdown|txt)$/i.test(name)) return;
      const abs = path.join(dirAbs, name);
      const stat = await safeStat(abs);
      if (!stat?.isFile() || stat.size > 256 * 1024 || detectCloudPlaceholder(name, stat)) return;
      const noteRel = relPrefix + '/' + name;
      const cached = fileCheckCache.get(noteRel);
      if (cached?.status === 'ok' && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return { stat };
      const info = await inspectFileIntegrity(abs, name, stat, { archiveDir: base, relPath: noteRel });
      return { stat, info };
    }
    const peersNow = await getPeerMachines();
    const knownHosts = notes ? peersNow : null;
    for (let i = 0; i < fileEntries.length; i++) {
      if (notes && i % batch === 0) {
        const group = fileEntries.slice(i, i + batch);
        // Fast path skips full sync parse only when no file in the group even looks like a copy.
        const maybeCopyInGroup = (e) => {
          if (copyOfNote(e.name, siblingLookup)) return true;
          const maybe = parseConflictFilename(e.name, siblingLookup, { allowAmbiguous: true, knownHosts, oneDriveDeviceOnly: true });
          return Boolean(maybe && maybe.matchedSibling && maybe.provider === 'onedrive' && maybe.device);
        };
        inspected = group.some(maybeCopyInGroup) ? null : await Promise.all(group.map(inspectNote));
      }
      const entry = fileEntries[i], early = inspected?.[i % batch];
      await maybeYieldSlice();
      const name = entry.name;
      const relPath = relPrefix ? `${relPrefix}/${name}` : name;
      const fullPath = path.join(dirAbs, name);

      // In `books/*/text/`, still inspect every filename for conflict copies and cloud placeholders
      // in small slices, without stat'ing thousands of clean numbered chapter JSON files.
      if (isOrdinaryBookChapterDir) {
        const namePlaceholder = detectCloudPlaceholder(name, null);
        const nameConflict =
          !name.startsWith('.') &&
          !isSyncTempFile(name) &&
          !collisionSecondaryNames.has(name) &&
          parseConflictFilename(name, siblingLookup, { allowAmbiguous: true, knownHosts: peersNow });
        if (!namePlaceholder && !nameConflict) {
          if (!name.startsWith('.') && !isSyncTempFile(name)) {
            const portableProblems = checkPortableFilename(name);
            if (portableProblems.length > 0) {
              nameIssues.push({ relPath, reasons: portableProblems });
            }
          }
          continue;
        }
      }

      // Cloud placeholders (including dot-prefixed `.file.icloud`)
      const st = early?.stat || await safeStat(fullPath);
      const placeholder = detectCloudPlaceholder(name, st);
      if (placeholder) {
        const originalRelPath = relPrefix ? `${relPrefix}/${placeholder.originalName}` : placeholder.originalName;
        placeholders.push({
          relPath,
          originalRelPath,
          provider: placeholder.provider,
          openRoute: classifyArchiveFile(originalRelPath).openRoute,
        });
        continue;
      }

      if (name.startsWith('.') || isSyncTempFile(name)) continue;

      // Cross-OS filename portability warnings
      const portableProblems = checkPortableFilename(name);
      if (portableProblems.length > 0) {
        nameIssues.push({ relPath, reasons: portableProblems });
      }

      if (collisionSecondaryNames.has(name)) continue;

      let parsedConflict = inspected ? null : await copyIn(relPrefix, dirAbs, name, siblingLookup, {
        archiveDir: base,
        peers: peersNow,
        seenNotes: `${relPrefix}/`.startsWith('memory/notes/') ? getSeenNotes() : null,
      });
      // Unwrap chained copies ("copy of a copy") back to the root file for auto-mergeable archive files
      // (rules, archive metadata, state.json, and append-only JSONL lists).
      if (!inspected && isStructuredArchiveDir(relPrefix)) {
        const rootUnwrapped = unwrapConflictFilename(name, siblingLookup, { allowAmbiguous: true, knownHosts: peersNow });
        if (rootUnwrapped) {
          const rootName = rootUnwrapped.matchedSibling || rootUnwrapped.originalName;
          const rootRel = relPrefix ? `${relPrefix}/${rootName}` : rootName;
          const rootCls = classifyArchiveFile(rootRel);
          const isAutoRoot =
            rootRel === RULES_REL ||
            rootRel === ARCHIVE_META_REL ||
            rootCls.domain === 'state' ||
            rootCls.isAppendOnlyJsonl;
          if (isAutoRoot) parsedConflict = rootUnwrapped;
        }
      }
      if (parsedConflict) {
        const primaryName = parsedConflict.matchedSibling || parsedConflict.originalName;
        const primaryRel = relPrefix ? `${relPrefix}/${primaryName}` : primaryName;
        const primaryAbs = path.join(dirAbs, primaryName);
        const cls = classifyArchiveFile(primaryRel);

        const conflictInfo = await inspectFileIntegrity(fullPath, name, st, { archiveDir: base, relPath });
        if (conflictInfo.status === 'missing') continue; // put away since, with another one
        if (conflictInfo.status === 'incomplete') {
          incomplete.push({ relPath, openRoute: classifyArchiveFile(relPath).openRoute, reason: conflictInfo.reason });
          continue;
        }

        const primaryStat = await safeStat(primaryAbs);
        const primaryExists = Boolean(primaryStat && primaryStat.isFile());
        const primaryInfo = primaryExists ? await inspectFileIntegrity(primaryAbs, primaryName, primaryStat, { archiveDir: base, relPath: primaryRel }) : null;
        if (primaryInfo && primaryInfo.status === 'incomplete') {
          incomplete.push({ relPath: primaryRel, openRoute: classifyArchiveFile(primaryRel).openRoute, reason: primaryInfo.reason });
          continue;
        }

        const madeKind = madeOf(primaryRel)?.kind || null;
        const isPairedPicture =
          madeKind === 'picture' &&
          Boolean(await safeStat(fullPath.replace(/\.jpg$/i, '.json')));

        // Identical duplicate copy: hide at once, but move to `.trash/` only after both files
        // keep the same bytes and times across two passes and the quiet hold with no folder changes.
        if (
          !isPairedPicture &&
          primaryInfo &&
          primaryInfo.buf &&
          conflictInfo.buf &&
          sha256Hex(primaryInfo.buf) === sha256Hex(conflictInfo.buf)
        ) {
          const hash = sha256Hex(conflictInfo.buf);
          const pairKey = `copy|${primaryRel}|${relPath}`;
          seenIdenticalKeys.add(pairKey);
          if (autoMerge) {
            const readyRes = await checkIdenticalPairReady(base, {
              pairKey,
              primaryRel,
              copyRel: relPath,
              kind: 'file-copy',
              primaryAbs,
              copyAbs: fullPath,
              primaryStat,
              copyStat: st,
              hash,
              dirSignature: dirSig,
            });
            if (readyRes.ready) {
              const moved = await moveToTrash(base, fullPath).catch(() => null);
              if (moved) {
                const trashPath = typeof moved === 'string' ? moved : moved.trashPath;
                if (trashPath) {
                  await recordRetiredIdentical(base, {
                    primaryRel,
                    copyRel: relPath,
                    hash,
                    trashRel: path.relative(base, trashPath).replace(/\\/g, '/'),
                    domain: cls.domain,
                    bytes: conflictInfo.buf.length,
                    kind: 'file-copy',
                    firstSeenAt: readyRes.firstSeenAt,
                    quietMs: readyRes.quietMs,
                  }).catch(() => {});
                }
                autoMerged += 1;
                mergedRelPaths.push(primaryRel);
              }
            } else {
              pendingIdenticalCount += 1;
              if (primaryStat) conflictFileStats.set(primaryAbs, { mtimeMs: primaryStat.mtimeMs, size: primaryStat.size });
              if (st) conflictFileStats.set(fullPath, { mtimeMs: st.mtimeMs, size: st.size });
            }
          }
          continue;
        }

        // What agents made is settled without a question (`made.mjs`).
        if (madeKind && conflictInfo.status === 'ok' && (autoMerge || conflictInfo.binary)) {
          const done = await settleMade(base, primaryRel, { copyAbs: fullPath }).catch(() => false);
          if (done && !conflictInfo.binary) {
            fileCheckCache.delete(primaryRel);
            autoMerged += 1;
            mergedRelPaths.push(primaryRel);
          }
          if (done === false) incomplete.push({ relPath, openRoute: cls.openRoute, reason: 'File is busy or unavailable while syncing.' });
          if (done !== null) continue;
        }

        // Smart merge for `state.json` conflict copies (never resurrects stepped-back arrangements).
        if (cls.domain === 'state' && autoMerge && conflictInfo.status === 'ok' && conflictInfo.json) {
          await inTurn(base, primaryRel, () => untilKept(async () => {
            const curRaw = await fs.readFile(primaryAbs, 'utf8').catch((e) => (e?.code === 'ENOENT' ? null : Promise.reject(e)));
            const curStat = curRaw !== null ? await safeStat(primaryAbs) : null;
            let curObj = {};
            if (curRaw !== null) {
              try {
                const parsed = JSON.parse(curRaw.replace(/^\uFEFF/, ''));
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) curObj = parsed;
              } catch {}
            }
            const { merged, changed } = mergeStateJson(curObj, conflictInfo.json, {
              primaryMtimeMs: curStat ? curStat.mtimeMs : 0,
              conflictMtimeMs: st ? st.mtimeMs : 0,
            });
            if (changed || curRaw === null) {
              if (curRaw !== null) await copyToTrash(base, primaryAbs).catch(() => {});
              await atomicWriteJson(primaryAbs, merged, { beforeRename: () => stillHolds(primaryAbs, curRaw) });
            }
          }));
          await moveToTrash(base, fullPath).catch(() => {});
          autoMerged += 1;
          mergedRelPaths.push(primaryRel);
          continue;
        }

        // What you closed to agents on either computer is closed (`rules.mjs`): never a choice between the two.
        if (primaryRel === RULES_REL && autoMerge && conflictInfo.status === 'ok' && conflictInfo.json) {
          const settled = await writeJoinedRules(base, { deferTrash: true });
          if (settled.ok) {
            if (settled.changed) {
              autoMerged += 1;
              mergedRelPaths.push(primaryRel);
            }
          } else {
            incomplete.push({ relPath: primaryRel, openRoute: cls.openRoute, reason: 'File is busy or unavailable while syncing.' });
          }
          continue;
        }

        // Record-level merge for append-only `.jsonl` files (notes/*.jsonl, agent memory, logs).
        if (cls.isAppendOnlyJsonl && conflictInfo.status === 'ok') {
          const merge = async (raw) => mergeJsonlContent(raw || '', conflictInfo.text || '', { domain: cls.domain, removed: await removedFrom(base, primaryRel) });
          const seen = primaryInfo?.text ?? null;
          const res = await merge(seen);
          if (res.recordConflicts.length === 0) {
            if (autoMerge) {
              if (!(await mergeInto(base, primaryRel, seen, merge))) {
                incomplete.push({ relPath: primaryRel, openRoute: cls.openRoute, reason: 'File is busy or unavailable while syncing.' });
                continue;
              }
              await moveToTrash(base, fullPath).catch(() => {});
              autoMerged += 1;
              mergedRelPaths.push(primaryRel);
              continue;
            }
          } else {
            // Same record edited differently on both computers -> keep BOTH files and surface conflict!
            const id = conflictIdFor('jsonl-record', primaryRel, relPath);
            if (!seenConflictIds.has(id)) {
              seenConflictIds.add(id);
              conflicts.push({
                id,
                kind: 'jsonl-record',
                provider: parsedConflict.provider,
                domain: cls.domain,
                title: friendlyTitleForPath(primaryRel, cls.domain),
                relPath: primaryRel,
                otherRelPath: relPath,
                otherBy: parsedConflict.device || null,
                openRoute: resolveOpenRoute(cls, primaryInfo?.text),
                detectedAt: nowIso,
                currentMtime: primaryStat ? new Date(primaryStat.mtimeMs).toISOString() : null,
                otherMtime: st ? new Date(st.mtimeMs).toISOString() : null,
                currentWords: primaryInfo?.text ? wordCount(primaryInfo.text) : 0,
                otherWords: conflictInfo.text ? wordCount(conflictInfo.text) : 0,
                detail: `${parsedConflict.detail} (${res.recordConflicts.length} edited record conflict${res.recordConflicts.length === 1 ? '' : 's'})`,
                recordConflictCount: res.recordConflicts.length,
              });
            }
            continue;
          }
        }

        // Prose / page / metadata conflict copy: ALWAYS keep both and surface to the user!
        const id = conflictIdFor('file-copy', primaryRel, relPath);
        if (!seenConflictIds.has(id)) {
          seenConflictIds.add(id);
          conflicts.push({
            id,
            kind: 'file-copy',
            provider: parsedConflict.provider,
            domain: cls.domain,
            title: friendlyTitleForPath(primaryRel, cls.domain),
            relPath: primaryRel,
            otherRelPath: relPath,
            otherBy: parsedConflict.device || null,
            openRoute: resolveOpenRoute(cls, primaryInfo?.text),
            detectedAt: nowIso,
            currentMtime: primaryStat ? new Date(primaryStat.mtimeMs).toISOString() : null,
            otherMtime: st ? new Date(st.mtimeMs).toISOString() : null,
            currentWords: primaryInfo?.text ? wordCount(primaryInfo.text) : 0,
            otherWords: conflictInfo.text ? wordCount(conflictInfo.text) : 0,
            detail: parsedConflict.detail,
          });
        }
        continue;
      }

      // Non-conflict file: check integrity (half-written / git in-file markers).
      // Skip reading bodies of ordinary imported book chapters (`books/*/text/*.json`) to stay
      // fast on 500-book archives, and reuse per-file stat cache for unchanged clean files.
      const isOrdinaryBookChapter = relPrefix.startsWith('books/') && relPrefix.endsWith('/text');
      if (isTextExt(name) && !isOrdinaryBookChapter) {
        seenFilesThisPass.add(relPath);
        const cached = st ? fileCheckCache.get(relPath) : null;
        if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size && cached.status === 'ok') {
          continue;
        }
        const info = early?.info || await inspectFileIntegrity(fullPath, name, st, { archiveDir: base, relPath });
        if (st) {
          fileCheckCache.set(relPath, { mtimeMs: st.mtimeMs, size: st.size, status: info.status });
        }
        if (info.status === 'incomplete') {
          incomplete.push({ relPath, openRoute: classifyArchiveFile(relPath).openRoute, reason: info.reason });
          continue;
        }
        if (info.status === 'git-markers') {
          const cls = classifyArchiveFile(relPath);
          if (cls.isAppendOnlyJsonl && autoMerge) {
            const merge = async (raw) => mergeGitConflictedJsonl(raw, { domain: cls.domain, removed: await removedFrom(base, relPath) });
            const res = await merge(info.text);
            if (res && res.recordConflicts.length === 0) {
              fileCheckCache.delete(relPath);
              if (!(await mergeInto(base, relPath, info.text, merge, { keepOld: true }))) {
                incomplete.push({ relPath, openRoute: cls.openRoute, reason: 'File is busy or unavailable while syncing.' });
                continue;
              }
              autoMerged += 1;
              mergedRelPaths.push(relPath);
              continue;
            }
          }
          if (madeOf(relPath) && autoMerge && (await settleMade(base, relPath, { sides: [info.markers.oursText, info.markers.theirsText] }).catch(() => false))) {
            fileCheckCache.delete(relPath);
            autoMerged += 1;
            mergedRelPaths.push(relPath);
            continue;
          }
          if (relPath === RULES_REL && autoMerge && (await writeJoinedRules(base, { deferTrash: true })).ok) {
            fileCheckCache.delete(relPath);
            autoMerged += 1;
            mergedRelPaths.push(relPath);
            continue;
          }
          if (cls.domain === 'state' && autoMerge) {
            try {
              const oursObj = JSON.parse(info.markers.oursText);
              const theirsObj = JSON.parse(info.markers.theirsText);
              if (oursObj && typeof oursObj === 'object' && theirsObj && typeof theirsObj === 'object') {
                const { merged } = mergeStateJson(oursObj, theirsObj);
                await inTurn(base, relPath, async () => {
                  await copyToTrash(base, fullPath).catch(() => {});
                  await atomicWriteJson(fullPath, merged);
                });
                fileCheckCache.delete(relPath);
                autoMerged += 1;
                mergedRelPaths.push(relPath);
                continue;
              }
            } catch {
              // Fall through to surface git conflict
            }
          }
          const id = conflictIdFor('git-markers', relPath, '');
          if (!seenConflictIds.has(id)) {
            seenConflictIds.add(id);
            conflicts.push({
              id,
              kind: 'git-markers',
              provider: 'git',
              domain: cls.domain,
              title: friendlyTitleForPath(relPath, cls.domain),
              relPath,
              otherRelPath: relPath,
              openRoute: resolveOpenRoute(cls, info.markers.oursText),
              detectedAt: nowIso,
              currentMtime: null,
              otherMtime: null,
              currentWords: wordCount(info.markers.oursText),
              otherWords: wordCount(info.markers.theirsText),
              detail: `Git conflict markers (${info.markers.hunkCount} section${info.markers.hunkCount === 1 ? '' : 's'})`,
            });
          }
        }
      }
    }

    // 3. Recurse into subdirectories (skipping version blobs & hidden/trash directories).
    if (recursive) {
      for (const dir of dirEntries) {
        if (dir.name.startsWith('.')) continue;
        if (dir.name === 'versions' && relPrefix.startsWith('manuscripts/')) continue;
        const childRel = relPrefix ? `${relPrefix}/${dir.name}` : dir.name;
        await inspectDirectory(path.join(dirAbs, dir.name), childRel, { recursive: true });
      }
    }
  }

  // Scan archive root non-recursively (catches `state.json` conflicts & root placeholders).
  await inspectDirectory(base, '', { recursive: false });
  // Scan every user archive root recursively.
  for (const rootRel of USER_SCAN_ROOTS) {
    const abs = path.join(base, ...rootRel.split('/'));
    const st = await safeStat(abs);
    if (st && st.isDirectory()) {
      await inspectDirectory(abs, rootRel, { recursive: true });
    }
  }

  // Also track `.alexandria/peers/` mtime so a newly arriving peer invalidates the fast path.
  const peersDirAbs = safeResolve(base, '.alexandria', 'peers');
  const peersDirStat = await safeStat(peersDirAbs);
  visitedDirMtimes.set(peersDirAbs, peersDirStat ? peersDirStat.mtimeMs : -1);

  conflicts.sort((a, b) => a.relPath.localeCompare(b.relPath, 'en') || a.id.localeCompare(b.id, 'en'));
  await pruneIdenticalPairs(base, seenIdenticalKeys, {
    keepRels: new Set(incomplete.map((x) => x.relPath)),
  }).catch(() => {});

  if (autoMerge && !mergedRelPaths.includes(RULES_REL) && hasLocalRulesJournal(base)) {
    const reasserted = await writeJoinedRules(base, { deferTrash: true });
    if (reasserted.ok && reasserted.changed) {
      autoMerged += 1;
      mergedRelPaths.push(RULES_REL);
    }
  }

  await initKnownFolders(base).catch(() => {});
  await ensureSharedNotesClosedOnce(base).catch(() => false);

  const state = syncMonitors.get(archiveKey(base));
  const peers = await listActivePeers(base, {
    selfInstanceId: state ? state.instanceId : null,
  });
  const waiting = listUnreadableFiles(base);
  const incompleteByRel = new Map();
  for (const x of incomplete) {
    incompleteByRel.set(x.relPath, { ...x, openRoute: classifyArchiveFile(x.relPath).openRoute });
  }
  for (const w of waiting) {
    if (!incompleteByRel.has(w.relPath)) {
      incompleteByRel.set(w.relPath, {
        relPath: w.relPath,
        name: w.name,
        reason: w.reason,
        code: w.code,
        openRoute: w.openRoute,
      });
    }
  }
  const mergedIncomplete = [...incompleteByRel.values()];

  const summary = {
    machineId: PROCESS_MACHINE_ID,
    multipleOpen: peers.length > 0,
    peers,
    conflictsCount: conflicts.length,
    placeholders,
    waiting,
    incomplete: mergedIncomplete,
    nameIssues,
    autoMerged,
    cacheCleaned,
    mergedRelPaths,
    lastReconcileAt: nowIso,
  };

  for (const key of [...fileCheckCache.keys()]) {
    if (!seenFilesThisPass.has(key)) fileCheckCache.delete(key);
  }
  for (const c of conflicts) {
    for (const rel of [c.relPath, c.otherRelPath]) {
      if (!rel) continue;
      const abs = safeResolve(base, ...rel.split('/'));
      const st = await safeStat(abs);
      if (st) conflictFileStats.set(abs, { mtimeMs: st.mtimeMs, size: st.size });
    }
  }

  if (state) {
    state.lastStatus = summary;
    state.lastConflicts = conflicts;
    state.lastSnapshot = {
      dirMtimes: visitedDirMtimes,
      conflictFileStats,
      incompleteCount: mergedIncomplete.length,
      pendingIdenticalCount,
      autoMerge,
      status: summary,
      conflicts,
    };
    if (incomplete.length > 0) {
      scheduleIncompleteRetry(base, state);
    } else {
      state.retryAttempt = 0;
      if (state.retryTimer) {
        clearTimeout(state.retryTimer);
        state.retryTimer = null;
      }
    }
  }

  if (autoMerged > 0 && typeof onAutoMerged === 'function') {
    await onAutoMerged(mergedRelPaths);
  }
  await waitForUnreadableRecovery(base);

  return { status: summary, conflicts };
}

function scheduleIncompleteRetry(archiveDir, state) {
  if (state.stopped || state.retryTimer) return;
  if (state.retryAttempt >= INCOMPLETE_RETRY_DELAYS_MS.length) return;
  const delay = INCOMPLETE_RETRY_DELAYS_MS[state.retryAttempt++];
  const timer = setTimeout(() => {
    state.retryTimer = null;
    if (state.stopped) return;
    reconcileSyncArchive(archiveDir, {
      autoMerge: true,
      cleanCache: false,
      onAutoMerged: state.onAutoMerged,
    })
      .then((res) => {
        if (typeof state.onRetryComplete === 'function') {
          state.onRetryComplete(res);
        }
      })
      .catch(() => {});
  }, delay);
  if (typeof timer.unref === 'function') timer.unref();
  state.retryTimer = timer;
}

async function syncConflict(base, conflictId) {
  invalidateSyncCache(base);
  const { conflicts } = await reconcileSyncArchive(base, { autoMerge: false, cleanCache: false, force: true });
  return conflicts.find((c) => c.id === conflictId) || null;
}

// An unfinished save the archive check found beside its page: two versions, settled like any other two.
async function unfinishedConflict(base, id) {
  const { unfinishedPair } = await import('../check/index.mjs');
  const pair = await unfinishedPair(base, id);
  if (!pair) return null;
  const { item, saved, other } = pair;
  const domain = classifyArchiveFile(item.target).domain;
  return {
    id, kind: 'file-copy', provider: 'alexandria', domain, title: friendlyTitleForPath(item.target, domain),
    relPath: item.target, otherRelPath: item.file, openRoute: item.href, detectedAt: item.since, detail: item.problem,
    currentMtime: saved.mtime.toISOString(), otherMtime: other.mtime.toISOString(), currentBy: 'Saved file', otherBy: 'Unfinished save',
  };
}

/**
 * Load full side-by-side detail (both texts + line diff + allowed actions) for one conflict id.
 */
export async function getSyncConflictDetail(archiveDir, conflictId) {
  const base = path.resolve(archiveDir);
  return (await readConflict(base, await findConflict(base, conflictId)))?.detail || null;
}

const findConflict = (base, id) => (String(id).startsWith('chk-') ? unfinishedConflict(base, id) : syncConflict(base, id));

/** Both texts of a conflict as they are now, and `held`: all that its file held when they were read. */
async function readConflict(base, item) {
  if (!item) return null;

  const currentAbs = safeResolve(base, ...item.relPath.split('/'));
  const otherAbs = safeResolve(base, ...item.otherRelPath.split('/'));

  let currentText = '';
  let otherText = '';
  let currentBy = null;
  let otherBy = null;
  let currentRev = null;
  let otherRev = null;
  let currentMtime = item.currentMtime;
  let otherMtime = item.otherMtime;
  let held = null;

  if (item.kind === 'git-markers') {
    const info = await inspectFileIntegrity(currentAbs, path.posix.basename(item.relPath));
    if (info.status !== 'git-markers') return null; // settled elsewhere meanwhile
    held = info.buf.toString('utf8');
    currentText = info.markers.oursText;
    otherText = info.markers.theirsText;
    currentBy = info.markers.oursLabel && info.markers.oursLabel !== 'HEAD' ? info.markers.oursLabel : null;
    otherBy = info.markers.theirsLabel && info.markers.theirsLabel !== 'incoming' ? info.markers.theirsLabel : null;
    currentRev = contentRevision(info.buf);
    otherRev = currentRev;
    currentMtime = null;
    otherMtime = null;
  } else {
    const curRead = await safeReadBuffer(currentAbs);
    const othRead = await safeReadBuffer(otherAbs);
    if (curRead?.unreadable) throw httpReadError(item.relPath, curRead.err);
    if (othRead?.unreadable) throw httpReadError(item.otherRelPath, othRead.err);
    currentText = curRead && curRead.buf ? curRead.buf.toString('utf8') : '';
    otherText = othRead && othRead.buf ? othRead.buf.toString('utf8') : '';
    held = curRead && curRead.buf ? currentText : null;
    currentRev = curRead && curRead.buf ? contentRevision(curRead.buf) : null;
    otherRev = othRead && othRead.buf ? contentRevision(othRead.buf) : null;
    currentBy = item.currentBy || null;
    otherBy = item.otherBy || null;
  }

  let recordConflicts = null;
  const cls = classifyArchiveFile(item.relPath);
  if (item.kind === 'jsonl-record' || (item.kind === 'git-markers' && cls.isAppendOnlyJsonl)) {
    const merged = mergeJsonlContent(currentText, otherText, { domain: item.domain, removed: await removedFrom(base, item.relPath) });
    recordConflicts = merged.recordConflicts;
  }

  const diff = computeLineDiff(currentText, otherText);
  const rev = { current: currentRev, other: otherRev };

  const detail = {
    ...makeConflictSummary(item),
    rev,
    current: {
      by: currentBy,
      relPath: item.relPath,
      mtime: currentMtime,
      rev: currentRev,
      words: wordCount(currentText),
      text: currentText,
    },
    other: {
      by: otherBy,
      relPath: item.otherRelPath,
      mtime: otherMtime,
      rev: otherRev,
      words: wordCount(otherText),
      text: otherText,
    },
    diff,
    ...(recordConflicts ? { recordConflicts } : {}),
    actions: ['keep-current', 'keep-other', 'keep-both', 'save-merged'],
  };
  return { detail, held };
}

async function allocateNonConflictSibling(dirAbs, baseName, requestedName = null, { domain = 'other' } = {}) {
  const entries = await safeReadDir(dirAbs);
  const existingKeys = new Set(entries.map((e) => canonicalPathKey(e.name)));
  const siblingNames = entries.map((e) => e.name);

  if (typeof requestedName === 'string' && requestedName.trim()) {
    const clean = path.posix.basename(requestedName.trim().replace(/\\/g, '/')).normalize('NFC');
    if (!clean || clean.startsWith('.') || checkPortableFilename(clean).length > 0) {
      throw httpError(400, 'Invalid keepBothName.');
    }
    if (existingKeys.has(canonicalPathKey(clean))) {
      throw httpError(409, `A file named "${clean}" already exists.`);
    }
    if (parseConflictFilename(clean, siblingNames) !== null) {
      throw httpError(400, 'Chosen file name looks like a sync conflict copy; choose another name.');
    }
    return clean;
  }

  const ext = path.posix.extname(baseName);
  let stem = (ext ? baseName.slice(0, -ext.length) : baseName).normalize('NFC');
  // For manuscript chapters, strip leading chapter number (e.g. `01-opening` -> `opening`) so
  // `discoverUnlistedChapters` treats the kept sibling as a new chapter rather than an interrupted-rename leftover.
  if (domain === 'manuscript') {
    stem = stemBesideChapter(stem, 'chapter');
  }
  for (let n = 1; n <= 999; n++) {
    const suffix = n === 1 ? '-other' : `-other-${n}`;
    const candidate = `${stem}${suffix}${ext}`;
    if (!existingKeys.has(canonicalPathKey(candidate)) && parseConflictFilename(candidate, siblingNames) === null) {
      return candidate;
    }
  }
  throw httpError(500, 'Could not allocate a sibling file name.');
}

async function snapshotManuscriptBeforeReplace(archiveDir, relPath) {
  const parts = normalizeNfcPath(relPath).split('/');
  if (parts[0] !== 'manuscripts' || parts.length < 3) return;
  const msId = parts[1];
  try {
    await withManuscriptLock(archiveDir, msId, async () => {
      const metaPath = manuscriptMetaPath(archiveDir, msId);
      const raw = await fs.readFile(metaPath, 'utf8').catch(() => null);
      if (!raw) return;
      const meta = JSON.parse(raw);
      await createVersionSnapshot(archiveDir, msId, {
        meta,
        name: 'Before two versions became one',
        auto: true,
      });
    });
  } catch {
    // Non-fatal: copyToTrash still preserves the file before replacement.
  }
}

/** What you save here takes its turn to write a book's marks, state, or your words, and so does a sync: neither writes over the other. */
const inTurn = (base, relPath, work) => {
  const domain = classifyArchiveFile(relPath).domain;
  const queue = { annotations: 'notes', words: 'memory::yours', state: 'state' }[domain];
  const lock = { annotations: 'notes', state: 'state' }[domain];
  const run = lock ? () => withArchiveLock(base, lock, work) : work;
  return queue ? enqueueWrite(archiveQueueKey(base, queue), run) : run();
};

/** Writes down the rules of both computers as one, and puts the others away (after the quiet hold when `deferTrash`). */
async function writeJoinedRules(base, { deferTrash = false } = {}) {
  try {
    const changed = await withArchiveLock(base, 'privacy', () => settleRules(base, { deferTrash }));
    if (changed) rulesChanged.emit('change', base);
    return { ok: true, changed };
  } catch {
    return { ok: false, changed: false };
  }
}

/**
 * Writes the lines of both into the file, which held `seen` when they were first looked at. When something was saved there
 * since, it is done anew with what is there now. False when that does not end, or when there is half a line now, or the two
 * differ over one: the next pass looks again.
 */
async function mergeInto(base, relPath, seen, merge, { keepOld = false } = {}) {
  const filePath = safeResolve(base, ...relPath.split('/'));
  try {
    return await inTurn(base, relPath, () => untilKept(async () => {
      const raw = await fs.readFile(filePath, 'utf8').catch((err) => { if (err.code === 'ENOENT') return null; throw err; });
      if (raw && raw !== seen && endsInHalfALine(raw)) return false;
      const res = await merge(raw);
      if (!res || res.recordConflicts.length) return false;
      if (keepOld) await copyToTrash(base, filePath).catch(() => {});
      if (keepOld || res.changed || raw === null) await atomicWriteFile(filePath, res.mergedText, 'utf8', { beforeRename: () => stillHolds(filePath, raw) });
      return true;
    }));
  } catch (err) {
    if (err.statusCode === 503) return false;
    throw err;
  }
}

/**
 * Safely resolve a conflict by id. Every replaced or retired file is moved or copied into
 * `<archive>/.trash/` (never permanently deleted), and manuscript chapters capture a version first.
 */
export async function resolveSyncConflict(archiveDir, conflictId, body = {}) {
  const base = path.resolve(archiveDir);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw httpError(400, 'Request body must be a JSON object.');
  }
  const choice = String(body.choice || '').trim();
  if (!['keep-current', 'keep-other', 'keep-both', 'save-merged'].includes(choice)) {
    throw httpError(400, 'choice must be keep-current, keep-other, keep-both, or save-merged.');
  }
  if (choice === 'save-merged' && typeof body.mergedText !== 'string') {
    throw httpError(400, 'mergedText is required when choice is save-merged.');
  }

  const item = await findConflict(base, conflictId);
  if (!item) {
    throw httpError(404, 'Conflict not found.');
  }
  return inTurn(base, item.relPath, () => settleConflict(base, item, body, choice));
}

async function settleConflict(base, item, body, choice) {
  const found = await readConflict(base, item);
  if (!found) {
    throw httpError(404, 'Conflict not found.');
  }
  const { detail, held } = found;

  // Optimistic revision check: if either file changed since GET /api/sync/conflicts/:id,
  // refuse with 409 and return the fresh conflict detail so nothing unseen is decided on.
  if (body.rev !== undefined && body.rev !== null) {
    const expected = body.rev;
    let stale = false;
    if (typeof expected === 'object' && !Array.isArray(expected)) {
      if ('current' in expected && expected.current !== detail.rev.current) stale = true;
      if ('other' in expected && expected.other !== detail.rev.other) stale = true;
    } else {
      stale = true;
    }
    if (stale) {
      const err = httpError(409, 'One of the files changed since you opened this conflict.');
      err.conflict = detail;
      throw err;
    }
  }

  const currentAbs = safeResolve(base, ...detail.relPath.split('/'));
  const otherAbs = safeResolve(base, ...detail.otherRelPath.split('/'));
  const trashedPaths = [];
  let currentTrashAbs = null;
  let otherTrashAbs = null;
  let createdPath = null;

  const trackTrash = (res, role = null) => {
    const p = typeof res === 'string' ? res : res?.trashPath;
    if (p) {
      trashedPaths.push(path.relative(base, p).replace(/\\/g, '/'));
      if (role === 'current') currentTrashAbs = p;
      else if (role === 'other') otherTrashAbs = p;
    }
  };

  if (detail.domain === 'manuscript' && (choice === 'keep-other' || choice === 'save-merged')) {
    await snapshotManuscriptBeforeReplace(base, detail.relPath);
  }

  // What another program wrote since the two were read is not written over: you are asked to choose again.
  const seen = { beforeRename: () => stillHolds(currentAbs, held) };
  const isJsonlGitConflict = detail.kind === 'git-markers' && classifyArchiveFile(detail.relPath).isAppendOnlyJsonl;

  if (detail.kind === 'jsonl-record' || isJsonlGitConflict) {
    const isFilePair = detail.kind === 'jsonl-record';
    if (choice === 'save-merged') {
      for (const line of body.mergedText.replace(/\r\n/g, '\n').split('\n')) {
        if (!line.trim()) continue;
        try {
          JSON.parse(line);
        } catch {
          throw httpError(400, 'mergedText for a .jsonl file must contain valid JSON on every line.');
        }
      }
      if (await safeStat(currentAbs)) trackTrash(await copyToTrash(base, currentAbs), 'current');
      await atomicWriteFile(currentAbs, body.mergedText.endsWith('\n') || !body.mergedText ? body.mergedText : `${body.mergedText}\n`, 'utf8', seen);
      if (isFilePair) trackTrash(await moveToTrash(base, otherAbs), 'other');
    } else {
      const removed = await removedFrom(base, detail.relPath);
      const merged = mergeJsonlContent(detail.current.text, detail.other.text, { domain: detail.domain, removed });
      let finalText = merged.mergedText;
      if (choice === 'keep-other') {
        const rev = mergeJsonlContent(detail.other.text, detail.current.text, { domain: detail.domain, removed });
        finalText = rev.mergedText;
      } else if (choice === 'keep-both') {
        // Keep current's records + all non-conflicting records from both sides, AND append each
        // conflicting `other` record with a deterministic unique id inside the SAME .jsonl file!
        const extraLines = [];
        if (detail.domain === 'annotations') {
          const split = new Set(merged.recordConflicts.map((rc) => rc.id));
          finalText = finalText.split('\n').map((line) => {
            let rec = null;
            try { rec = JSON.parse(line); } catch { return line; }
            return split.has(rec?.id) ? JSON.stringify(splitMark(rec)) : line;
          }).join('\n');
        }
        for (const rc of merged.recordConflicts) {
          const suffix = crypto.createHash('sha256').update(JSON.stringify(rc.other)).digest('hex').slice(0, 6);
          const cloned = { ...(detail.domain === 'annotations' ? splitMark(rc.other) : rc.other), id: `${rc.id}-${suffix}` };
          extraLines.push(JSON.stringify(cloned));
        }
        finalText = finalText + (extraLines.length > 0 ? extraLines.join('\n') + '\n' : '');
      }
      if (await safeStat(currentAbs)) trackTrash(await copyToTrash(base, currentAbs), 'current');
      await atomicWriteFile(currentAbs, finalText, 'utf8', seen);
      if (isFilePair) trackTrash(await moveToTrash(base, otherAbs), 'other');
    }
  } else if (detail.kind === 'git-markers') {
    trackTrash(await copyToTrash(base, currentAbs), 'current');
    if (choice === 'keep-current') {
      await atomicWriteFile(currentAbs, detail.current.text, 'utf8', seen);
    } else if (choice === 'keep-other') {
      await atomicWriteFile(currentAbs, detail.other.text, 'utf8', seen);
    } else if (choice === 'keep-both') {
      await atomicWriteFile(currentAbs, detail.current.text, 'utf8', seen);
      const dirAbs = path.dirname(currentAbs);
      const siblingName = await allocateNonConflictSibling(dirAbs, path.basename(currentAbs), body.keepBothName, { domain: detail.domain });
      const siblingAbs = path.join(dirAbs, siblingName);
      await atomicWriteFile(siblingAbs, detail.other.text, 'utf8');
      createdPath = path.relative(base, siblingAbs).replace(/\\/g, '/');
    } else if (choice === 'save-merged') {
      await atomicWriteFile(currentAbs, body.mergedText, 'utf8', seen);
    }
  } else if (detail.kind === 'name-collision') {
    const sameInode = await areSameFile(currentAbs, otherAbs);
    const nfcAbs = safeResolve(base, ...normalizeNfcPath(detail.relPath).split('/'));
    if (choice === 'keep-current') {
      if (!sameInode) trackTrash(await moveToTrash(base, otherAbs), 'other');
    } else if (choice === 'keep-other') {
      const otherFullBuf = await fs.readFile(otherAbs).catch(() => Buffer.from(detail.other.text, 'utf8'));
      if (await safeStat(currentAbs)) trackTrash(await copyToTrash(base, currentAbs), 'current');
      if (!sameInode) trackTrash(await moveToTrash(base, otherAbs), 'other');
      await atomicWriteFile(nfcAbs, otherFullBuf);
    } else if (choice === 'keep-both') {
      const dirAbs = path.dirname(currentAbs);
      const siblingName = await allocateNonConflictSibling(dirAbs, path.basename(nfcAbs), body.keepBothName, { domain: detail.domain });
      const siblingAbs = path.join(dirAbs, siblingName);
      if (sameInode) {
        const otherFullBuf = await fs.readFile(otherAbs).catch(() => Buffer.from(detail.other.text, 'utf8'));
        await atomicWriteFile(siblingAbs, otherFullBuf);
      } else {
        await renameWithRetry(otherAbs, siblingAbs);
      }
      createdPath = path.relative(base, siblingAbs).replace(/\\/g, '/');
    } else if (choice === 'save-merged') {
      if (await safeStat(currentAbs)) trackTrash(await copyToTrash(base, currentAbs), 'current');
      if (!sameInode) trackTrash(await moveToTrash(base, otherAbs), 'other');
      await atomicWriteFile(nfcAbs, body.mergedText, 'utf8');
    }
  } else {
    // Standard `file-copy` conflict (Syncthing, Dropbox, OneDrive, iCloud, Git .orig, Alexandria .conflict-*)
    if (choice === 'keep-current') {
      trackTrash(await moveToTrash(base, otherAbs), 'other');
    } else if (choice === 'keep-other') {
      const otherFullBuf = await fs.readFile(otherAbs).catch(() => Buffer.from(detail.other.text, 'utf8'));
      if (await safeStat(currentAbs)) trackTrash(await copyToTrash(base, currentAbs), 'current');
      await atomicWriteFile(currentAbs, otherFullBuf);
      trackTrash(await moveToTrash(base, otherAbs), 'other');
    } else if (choice === 'keep-both') {
      const dirAbs = path.dirname(currentAbs);
      const siblingName = await allocateNonConflictSibling(dirAbs, path.basename(currentAbs), body.keepBothName, { domain: detail.domain });
      const siblingAbs = path.join(dirAbs, siblingName);
      await renameWithRetry(otherAbs, siblingAbs);
      createdPath = path.relative(base, siblingAbs).replace(/\\/g, '/');
    } else if (choice === 'save-merged') {
      if (await safeStat(currentAbs)) trackTrash(await copyToTrash(base, currentAbs), 'current');
      await atomicWriteFile(currentAbs, body.mergedText, 'utf8');
      trackTrash(await moveToTrash(base, otherAbs), 'other');
    }
  }

  if (createdPath && createdPath.startsWith('memory/notes/')) {
    const srcNoteRel = detail.relPath.startsWith('memory/notes/') ? detail.relPath.slice('memory/notes/'.length) : '';
    const heldSrc = srcNoteRel ? await isFileHeldArrived(base, srcNoteRel).catch(() => false) : false;
    if (!heldSrc) {
      await noteOwnAppFile(base, createdPath.slice('memory/notes/'.length)).catch(() => {});
    }
  }

  await acknowledgeLocalFileChange(base, detail.relPath).catch(() => {});
  const afterRead = await safeReadBuffer(currentAbs);
  const afterRev = afterRead ? contentRevision(afterRead.buf) : null;
  const undoId = (currentTrashAbs || otherTrashAbs || createdPath)
    ? rememberConflictUndo({
        archiveDir: base,
        conflictId: item.id,
        kind: detail.kind,
        choice,
        relPath: detail.relPath,
        otherRelPath: detail.otherRelPath,
        currentTrashAbs,
        otherTrashAbs,
        createdPath,
        afterRev,
      })
    : null;
  invalidateSyncCache(base);
  const after = await reconcileSyncArchive(base, { autoMerge: false, cleanCache: false, force: true });
  return {
    ok: true,
    id: item.id,
    choice,
    keptPath: detail.relPath,
    trashedPaths,
    ...(createdPath ? { createdPath } : {}),
    ...(undoId ? { undoId } : {}),
    remainingCount: after.conflicts.length,
  };
}

const conflictUndoRecords = new Map();
const MAX_CONFLICT_UNDOS = 32;

function rememberConflictUndo(rec) {
  const id = `cu-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  conflictUndoRecords.set(id, rec);
  if (conflictUndoRecords.size > MAX_CONFLICT_UNDOS) {
    const oldest = conflictUndoRecords.keys().next().value;
    if (oldest !== undefined) conflictUndoRecords.delete(oldest);
  }
  return id;
}

/**
 * Undo a recent Two-versions resolution, putting the discarded version(s) back from `.trash/`
 * so both versions stand side by side again. Refuses with 409 if the page changed meanwhile.
 */
export async function undoSyncConflictResolution(archiveDir, undoId) {
  const base = path.resolve(archiveDir);
  if (typeof undoId !== 'string' || !undoId.trim()) {
    throw httpError(400, 'undoId is required.');
  }
  const rec = conflictUndoRecords.get(undoId.trim());
  if (!rec || rec.archiveDir !== base) {
    throw httpError(404, 'Nothing left to undo.');
  }
  return inTurn(base, rec.relPath, async () => {
    const currentAbs = safeResolve(base, ...rec.relPath.split('/'));
    const otherAbs = rec.otherRelPath ? safeResolve(base, ...rec.otherRelPath.split('/')) : null;
    if (rec.afterRev) {
      const nowRead = await safeReadBuffer(currentAbs);
      const nowRev = nowRead ? contentRevision(nowRead.buf) : null;
      if (nowRev !== rec.afterRev) {
        throw httpError(409, 'This page has changed since you settled it.');
      }
    }
    let keptMergedTrash = null;
    let keptMergedNoteTrashId = null;
    if (rec.currentTrashAbs) {
      const prevRead = await safeReadBuffer(rec.currentTrashAbs);
      if (!prevRead) throw httpError(404, 'The earlier version is no longer in .trash.');
      const keepBeforeOverwrite =
        rec.choice === 'save-merged' ||
        rec.kind === 'jsonl-record' ||
        rec.relPath.endsWith('.jsonl');
      if (keepBeforeOverwrite && (await safeStat(currentAbs))) {
        const curRead = await safeReadBuffer(currentAbs);
        const copied = await copyToTrash(base, currentAbs);
        if (copied) keptMergedTrash = path.relative(base, copied).replace(/\\/g, '/');
        if (curRead && rec.relPath.startsWith('memory/notes/')) {
          const noteRel = rec.relPath.slice('memory/notes/'.length);
          const { copyNoteToTrash } = await import('../notes/store.mjs');
          const entry = await copyNoteToTrash(base, noteRel, curRead.buf).catch(() => null);
          if (entry) keptMergedNoteTrashId = entry.id;
        }
      }
      await atomicWriteFile(currentAbs, prevRead.buf);
      await fs.unlink(rec.currentTrashAbs).catch(() => {});
    }
    if (rec.otherTrashAbs && otherAbs) {
      if (!(await safeStat(rec.otherTrashAbs))) {
        throw httpError(404, 'The other version is no longer in .trash.');
      }
      if (!(await safeStat(otherAbs))) {
        await renameWithRetry(rec.otherTrashAbs, otherAbs);
      }
    }
    if (rec.createdPath) {
      const createdAbs = safeResolve(base, ...rec.createdPath.split('/'));
      if (await safeStat(createdAbs)) {
        if (otherAbs && rec.kind !== 'git-markers' && !(await safeStat(otherAbs))) {
          await renameWithRetry(createdAbs, otherAbs);
        } else {
          await moveToTrash(base, createdAbs).catch(() => {});
        }
      }
    }
    conflictUndoRecords.delete(undoId.trim());
    invalidateSyncCache(base);
    const after = await reconcileSyncArchive(base, { autoMerge: false, cleanCache: false, force: true });
    const restored = after.conflicts.find((c) => c.relPath === rec.relPath) || null;
    return {
      ok: true,
      conflictId: restored ? restored.id : rec.conflictId,
      relPath: rec.relPath,
      remainingCount: after.conflicts.length,
      ...(keptMergedTrash ? { keptMergedTrash } : {}),
      ...(keptMergedNoteTrashId ? { keptMergedNoteTrashId } : {}),
    };
  });
}

/**
 * Save an unsaved draft right beside `relPath` as an Alexandria side-by-side conflict copy
 * (e.g. when a live save hits 409 because another computer edited the same page while it was open).
 */
export async function saveConflictCopy(archiveDir, { relPath, text, label = null } = {}) {
  const base = path.resolve(archiveDir);
  if (typeof relPath !== 'string' || !relPath.trim()) {
    throw httpError(400, 'relPath is required.');
  }
  if (typeof text !== 'string') {
    throw httpError(400, 'text must be a string.');
  }
  const cleanRel = path.posix.normalize(normalizeNfcPath(relPath)).replace(/^\/+/, '');
  const segs = cleanRel.split('/').filter(Boolean);
  if (
    !cleanRel ||
    cleanRel === '.' ||
    cleanRel === '..' ||
    cleanRel.startsWith('../') ||
    segs.some((s) => s === '.' || s === '..' || s.startsWith('.')) ||
    segs[0] === 'trash'
  ) {
    throw httpError(400, 'Invalid archive path.');
  }

  const targetAbs = safeResolve(base, ...segs);
  const targetSt = await safeStat(targetAbs);
  if (!targetSt) {
    throw httpError(404, 'Archive file not found.');
  }
  if (!targetSt.isFile()) {
    throw httpError(400, 'relPath must point to a file, not a folder.');
  }
  const dirAbs = path.dirname(targetAbs);
  const baseName = path.basename(targetAbs);
  const ext = path.posix.extname(baseName);
  const stem = ext ? baseName.slice(0, -ext.length) : baseName;

  const now = new Date();
  const ymd = now.toISOString().slice(0, 10).replace(/-/g, '');
  const hms = now.toISOString().slice(11, 19).replace(/:/g, '');
  const tag = (typeof label === 'string' && label.trim()
    ? label.trim().replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 24)
    : PROCESS_MACHINE_ID
  ).replace(/^-+|-+$/g, '') || 'copy';

  let conflictName = `${stem}.conflict-${ymd}-${hms}-${tag}${ext}`;
  let suffix = 2;
  while (await safeStat(path.join(dirAbs, conflictName))) {
    conflictName = `${stem}.conflict-${ymd}-${hms}-${tag}-${suffix++}${ext}`;
  }

  const conflictAbs = path.join(dirAbs, conflictName);
  await atomicWriteFile(conflictAbs, text, 'utf8');
  const otherRelPath = path.relative(base, conflictAbs).replace(/\\/g, '/');
  if (otherRelPath.startsWith('memory/notes/')) {
    const srcNoteRel = cleanRel.startsWith('memory/notes/') ? cleanRel.slice('memory/notes/'.length) : '';
    const heldSrc = srcNoteRel ? await isFileHeldArrived(base, srcNoteRel).catch(() => false) : false;
    if (!heldSrc) {
      await noteOwnAppFile(base, otherRelPath.slice('memory/notes/'.length)).catch(() => {});
    }
  }

  invalidateSyncCache(base);
  const { conflicts } = await reconcileSyncArchive(base, { autoMerge: false, cleanCache: false, force: true });
  const created = conflicts.find(
    (c) => canonicalPathKey(c.otherRelPath) === canonicalPathKey(otherRelPath)
  );
  return {
    conflict: created ? makeConflictSummary(created) : null,
    relPath: cleanRel,
    otherRelPath,
  };
}

/**
 * Say that this app is there + initial sync protection & reconciliation for a server.
 */
export function startSyncMonitor(
  archiveDir,
  { onAutoMerged = null, onRetryComplete = null, isBusy = null } = {}
) {
  const base = path.resolve(archiveDir);
  const key = archiveKey(base);
  const existing = syncMonitors.get(key);
  if (existing && !existing.stopped) {
    existing.refCount += 1;
    return existing;
  }

  const startedAt = new Date().toISOString();
  const instanceId = `${PROCESS_MACHINE_ID}-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;
  const state = {
    archiveDir: base,
    instanceId,
    refCount: 1,
    stopped: false,
    startedAt,
    saidAt: Date.now(),
    initTimer: null,
    retryTimer: null,
    retryAttempt: 0,
    lastStatus: null,
    lastConflicts: [],
    onAutoMerged,
    onRetryComplete,
  };
  syncMonitors.set(key, state);
  noteSyncInstance(base, instanceId, PROCESS_MACHINE_ID);

  state.readyPromise = Promise.all([
    ensureCacheSyncProtection(base),
    writePeerHeartbeat(base, { instanceId, startedAt }),
    initArchiveSettingsMark(base),
    initKnownFolders(base),
  ])
    .then(() => ensureSharedNotesClosedOnce(base))
    .catch(() => {});

  // Defer background reconciliation well past cold startup so cold indexing and initial
  // requests never share the event loop; reconcileSyncArchive also yields in small slices.
  const runDeferredReconcile = () => {
    state.initTimer = null;
    if (state.stopped) return;
    if (typeof isBusy === 'function' && isBusy()) {
      state.initTimer = setTimeout(runDeferredReconcile, 5000);
      if (typeof state.initTimer.unref === 'function') state.initTimer.unref();
      return;
    }
    reconcileSyncArchive(base, { autoMerge: true, cleanCache: false, onAutoMerged }).catch(() => {});
  };
  state.initTimer = setTimeout(runDeferredReconcile, 15_000);
  if (typeof state.initTimer.unref === 'function') state.initTimer.unref();

  return state;
}

/**
 * You wrote something here: say again that this app is there, if that was last said a while ago.
 */
export function notePeerActivity(archiveDir, now = Date.now()) {
  const state = syncMonitors.get(archiveKey(path.resolve(archiveDir)));
  if (!state || state.stopped || Math.abs(now - state.saidAt) < PEER_AGAIN_MS) return;
  state.saidAt = now;
  state.saying = writePeerHeartbeat(state.archiveDir, { instanceId: state.instanceId, startedAt: state.startedAt }).catch(() => {});
}

/**
 * Cancel retry timers, and remove our presence file on server close.
 */
export async function stopSyncMonitor(archiveDir) {
  const base = path.resolve(archiveDir);
  const key = archiveKey(base);
  const state = syncMonitors.get(key);
  if (!state) return;

  state.refCount -= 1;
  if (state.refCount > 0) return;

  state.stopped = true;
  if (state.initTimer) {
    clearTimeout(state.initTimer);
    state.initTimer = null;
  }
  if (state.retryTimer) {
    clearTimeout(state.retryTimer);
    state.retryTimer = null;
  }
  syncMonitors.delete(key);
  clearSyncInstance(base, state.instanceId);
  clearIdenticalHold(base);
  archiveFileCheckCaches.delete(key);
  await Promise.all([state.readyPromise, state.saying]);
  await removePeerHeartbeat(base, { instanceId: state.instanceId });
}

/**
 * Return current live sync status (refreshing peers and conflicts).
 */
export async function getSyncStatus(archiveDir, { autoMerge = true } = {}) {
  const res = await reconcileSyncArchive(archiveDir, { autoMerge, cleanCache: false });
  return res.status;
}

/**
 * Return the list of current conflicts (summary shape).
 */
export async function listSyncConflicts(archiveDir, { autoMerge = true } = {}) {
  const res = await reconcileSyncArchive(archiveDir, { autoMerge, cleanCache: false });
  return res.conflicts.map(makeConflictSummary);
}

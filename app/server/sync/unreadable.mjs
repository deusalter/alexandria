// Tracks archive files that cannot be read right now (e.g. OneDrive online-only placeholders
// offline, transient OS/sync locks, or I/O errors), formats plain-English messages without raw
// system errors, and probes them in the background so they are read automatically once ready.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { classifyArchiveFile } from './names.mjs';

export const UNREADABLE_CODES = new Set([
  'UNKNOWN',
  'EBUSY',
  'EPERM',
  'EACCES',
  'EIO',
  'EAGAIN',
  'ENETUNREACH',
  'ETIMEDOUT',
  'EHOSTUNREACH',
]);

export function isUnreadableFileError(err) {
  return Boolean(err && typeof err === 'object' && typeof err.code === 'string' && UNREADABLE_CODES.has(err.code));
}

function archiveKey(archiveDir) {
  const abs = path.resolve(archiveDir);
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
}

export function normalizeRelPosix(relPath) {
  return String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
}

export function fileLabelFor(relPath) {
  const clean = normalizeRelPosix(relPath);
  if (!clean) return 'this file';
  const base = path.posix.basename(clean);
  if (base === 'exclusions.json' && clean.startsWith('privacy/')) return 'privacy rules';
  if (base === 'meta.json' && clean.startsWith('books/')) {
    const parts = clean.split('/');
    return parts[1] ? `${parts[1]} (book details)` : 'book details';
  }
  if (base === 'manuscript.json' && clean.startsWith('manuscripts/')) {
    const parts = clean.split('/');
    return parts[1] ? `${parts[1]} (manuscript details)` : 'manuscript details';
  }
  return base;
}

/**
 * Plain-English explanation naming the file and what to do, never a raw system error.
 */
export function plainReadErrorMessage(relPath, err) {
  const label = fileLabelFor(relPath);
  const code = err && typeof err.code === 'string' ? err.code : '';
  if (code === 'UNKNOWN') {
    return `OneDrive has not brought this file down yet (${label}). Reconnect or keep this folder on your computer, and Alexandria will read it once it arrives.`;
  }
  if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
    return `${label} is in use by another program right now. Wait a moment or close the other program, then try again.`;
  }
  return `${label} could not be read right now. Check your disk or cloud connection, then try again.`;
}

export function httpReadError(relPath, err) {
  const message = plainReadErrorMessage(relPath, err);
  const out = new Error(message);
  out.statusCode = err?.code === 'EPERM' || err?.code === 'EACCES' ? 403 : 503;
  out.code = err?.code || 'UNKNOWN';
  out.unreadable = true;
  out.relPath = normalizeRelPosix(relPath);
  out.cause = err;
  return out;
}

const PROBE_DELAYS_MS = [300, 600, 1000, 1500, 2000, 3000];
const states = new Map(); // archiveKey -> { archiveDir, files: Map<rel, entry>, timer, attempt, probing, onReady, pendingRecovered: Set<string>, flushing: Promise|null }

function getState(archiveDir, create = false) {
  const key = archiveKey(archiveDir);
  let st = states.get(key);
  if (!st && create) {
    st = {
      archiveDir: path.resolve(archiveDir),
      files: new Map(),
      timer: null,
      attempt: 0,
      probing: false,
      onReady: null,
      pendingRecovered: new Set(),
      flushing: null,
    };
    states.set(key, st);
  }
  return st || null;
}

function flushRecovered(st) {
  if (!st || st.pendingRecovered.size === 0 || typeof st.onReady !== 'function') {
    return st?.flushing || Promise.resolve();
  }
  if (st.flushing) return st.flushing;
  st.flushing = (async () => {
    try {
      while (st.pendingRecovered.size > 0 && typeof st.onReady === 'function') {
        const batch = [...st.pendingRecovered];
        st.pendingRecovered.clear();
        st.attempt = 0;
        try {
          await st.onReady(batch);
        } catch {
          // Handler logs or re-notes any still-unreadable file.
        }
      }
    } finally {
      st.flushing = null;
      if (st.pendingRecovered.size > 0 && typeof st.onReady === 'function') {
        void flushRecovered(st);
      }
    }
  })();
  return st.flushing;
}

/**
 * Single point that removes entries from the waiting list and notifies `onReady` so every
 * recovered file is indexed regardless of which reader or probe discovered it was readable.
 */
function recoverFiles(st, relPaths) {
  if (!st || !relPaths || relPaths.length === 0) return Promise.resolve();
  let removed = false;
  for (const raw of relPaths) {
    const rel = normalizeRelPosix(raw);
    if (!rel) continue;
    if (st.files.delete(rel)) {
      st.pendingRecovered.add(rel);
      removed = true;
    }
  }
  if (!removed) return st.flushing || Promise.resolve();
  if (st.files.size === 0) {
    if (st.timer) {
      clearTimeout(st.timer);
      st.timer = null;
    }
    st.attempt = 0;
  }
  return flushRecovered(st);
}

function scheduleProbe(st) {
  if (!st || st.timer || st.files.size === 0) return;
  const idx = Math.min(st.attempt, PROBE_DELAYS_MS.length - 1);
  const delay = PROBE_DELAYS_MS[idx];
  st.attempt += 1;
  st.timer = setTimeout(() => {
    st.timer = null;
    void probeWaitingFiles(st);
  }, delay);
  if (typeof st.timer.unref === 'function') st.timer.unref();
}

async function canReadNow(absPath) {
  try {
    const st = await fsp.stat(absPath);
    if (!st.isFile()) return true;
    if (st.size <= 2 * 1024 * 1024) {
      await fsp.readFile(absPath);
      return true;
    }
    const fh = await fsp.open(absPath, 'r');
    try {
      const probe = Buffer.allocUnsafe(Math.min(64, st.size));
      await fh.read(probe, 0, probe.length, 0);
      return true;
    } finally {
      await fh.close().catch(() => {});
    }
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return true;
    if (isUnreadableFileError(err)) return false;
    return false;
  }
}

async function probeWaitingFiles(st) {
  if (!st || st.probing || st.files.size === 0) return;
  st.probing = true;
  const recovered = [];
  try {
    for (const [rel, entry] of [...st.files.entries()]) {
      const abs = path.join(st.archiveDir, ...rel.split('/'));
      if (await canReadNow(abs)) {
        recovered.push(rel);
      } else {
        entry.lastCheckedAt = new Date().toISOString();
      }
    }
  } finally {
    st.probing = false;
  }

  if (recovered.length > 0) {
    await recoverFiles(st, recovered);
  }
  if (st.files.size > 0) {
    scheduleProbe(st);
  } else {
    st.attempt = 0;
  }
}

export function noteUnreadableFile(archiveDir, relPath, err) {
  if (!archiveDir || !relPath) return null;
  const rel = normalizeRelPosix(relPath);
  if (!rel) return null;
  const st = getState(archiveDir, true);
  const cls = classifyArchiveFile(rel);
  const prev = st.files.get(rel);
  const entry = {
    relPath: rel,
    name: fileLabelFor(rel),
    code: err?.code || 'UNKNOWN',
    reason: plainReadErrorMessage(rel, err),
    openRoute: cls.openRoute,
    since: prev?.since || new Date().toISOString(),
  };
  st.files.set(rel, entry);
  st.pendingRecovered.delete(rel);
  if (!prev) st.attempt = 0;
  scheduleProbe(st);
  return entry;
}

export function clearUnreadableFile(archiveDir, relPath) {
  if (!archiveDir || !relPath) return Promise.resolve();
  const st = getState(archiveDir, false);
  if (!st) return Promise.resolve();
  return recoverFiles(st, [relPath]);
}

export function listUnreadableFiles(archiveDir) {
  const st = getState(archiveDir, false);
  if (!st || st.files.size === 0) return [];
  return [...st.files.values()].sort((a, b) => a.relPath.localeCompare(b.relPath, 'en'));
}

export function setUnreadableReadyHandler(archiveDir, fn) {
  const st = getState(archiveDir, true);
  st.onReady = typeof fn === 'function' ? fn : null;
  if (st.pendingRecovered.size > 0 && st.onReady) {
    void flushRecovered(st);
  }
  if (st.files.size > 0) scheduleProbe(st);
}

export function stopUnreadableMonitor(archiveDir) {
  const key = archiveKey(archiveDir);
  const st = states.get(key);
  if (!st) return;
  if (st.timer) {
    clearTimeout(st.timer);
    st.timer = null;
  }
  st.onReady = null;
  st.pendingRecovered.clear();
  states.delete(key);
}

/** Wait for any in-flight recovery indexing triggered by clearing waiting files. */
export async function waitForUnreadableRecovery(archiveDir) {
  const st = getState(archiveDir, false);
  if (!st) return;
  if (st.flushing) await st.flushing;
  if (st.pendingRecovered.size > 0 && typeof st.onReady === 'function') {
    await flushRecovered(st);
  }
}

/** Force an immediate re-probe of waiting files (used by tests and manual scans). */
export async function probeArchiveUnreadableNow(archiveDir) {
  const st = getState(archiveDir, false);
  if (!st) return [];
  if (st.files.size > 0) await probeWaitingFiles(st);
  await waitForUnreadableRecovery(archiveDir);
  return listUnreadableFiles(archiveDir);
}

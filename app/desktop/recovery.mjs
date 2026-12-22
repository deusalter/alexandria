import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson, ensureDir, readJsonIfExists } from '../server/fs-atomic.mjs';

const RECOVERY_DIR = 'recovery';
const CONFLICTS_DIR = 'conflicts';
const DRAFTS_FILE = 'drafts.json';
const SESSION_FILE = 'session.json';
const LOGS_DIR = 'logs';
const CRASH_LOG = 'crashes.log';

function archiveKey(archiveDir) {
  const resolved = path.resolve(archiveDir || '');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function hashDraftContent(title, text) {
  const normTitle = String(title ?? '').replace(/\r\n/g, '\n').trim();
  const normText = String(text ?? '').replace(/\r\n/g, '\n');
  return crypto.createHash('sha256').update(`${normTitle}\0${normText}`, 'utf8').digest('hex');
}

function atomicWriteJsonSync(filePath, obj) {
  const dir = path.dirname(filePath);
  fsSync.mkdirSync(dir, { recursive: true });
  const tmpName = `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const tmpPath = path.join(dir, tmpName);
  try {
    fsSync.writeFileSync(tmpPath, JSON.stringify(obj, null, 2) + '\n', 'utf8');
    fsSync.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      fsSync.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup error.
    }
    throw err;
  }
}

/**
 * Read a Studio chapter's current title and markdown text directly from the archive on disk.
 * Returns null if the manuscript/chapter cannot be located.
 */
export function readArchiveChapterSync(archiveDir, chId) {
  if (!archiveDir || typeof chId !== 'string' || !chId.includes('/')) return null;
  const slashIdx = chId.lastIndexOf('/');
  const msId = chId.slice(0, slashIdx);
  const chPart = chId.slice(slashIdx + 1);
  if (!msId || !chPart || msId.includes('..') || msId.includes('\\') || chPart.includes('..')) return null;

  const msDir = path.join(path.resolve(archiveDir), 'manuscripts', msId);
  const msJsonPath = path.join(msDir, 'manuscript.json');
  let ms = null;
  try {
    ms = JSON.parse(fsSync.readFileSync(msJsonPath, 'utf8'));
  } catch {
    return null;
  }
  if (!ms || typeof ms !== 'object') return null;

  const chNum = parseInt(chPart, 10);
  const chapters = Array.isArray(ms.chapters) ? ms.chapters : [];
  const meta =
    chapters.find((c) => c && c.id === chId) ||
    (Number.isFinite(chNum) ? chapters.find((c) => c && Number(c.n) === chNum) : null);

  let mdFile = meta && typeof meta.file === 'string' ? meta.file : null;
  if (!mdFile && Number.isFinite(chNum)) {
    try {
      const files = fsSync.readdirSync(msDir).filter((f) => f.toLowerCase().endsWith('.md')).sort();
      for (const f of files) {
        const m = /^(\d+)(?:-.*)?\.md$/i.exec(f);
        if (m && parseInt(m[1], 10) === chNum) {
          mdFile = f;
          break;
        }
      }
    } catch {
      return null;
    }
  }

  let rawText = '';
  if (mdFile) {
    try {
      rawText = fsSync.readFileSync(path.join(msDir, mdFile), 'utf8');
    } catch {
      return null;
    }
  } else if (meta && typeof meta.rawText === 'string') {
    rawText = meta.rawText;
  } else if (meta && Array.isArray(meta.text)) {
    rawText = meta.text.join('\n\n');
  } else {
    return null;
  }

  // Match Studio's chapterTextToMarkdown normalization: paragraphs joined by \n\n.
  const trimmed = String(rawText || '').trim();
  const normalizedText = trimmed
    ? trimmed.split(/\r?\n\s*\r?\n/).map((p) => p.trim()).filter(Boolean).join('\n\n')
    : '';
  const unit = ms.kind === 'essay' || ms.kind === 'essays' ? 'Essay' : 'Chapter';
  const title = (meta && typeof meta.title === 'string' && meta.title) || (Number.isFinite(chNum) ? `${unit} ${chNum}` : chId);

  return { title, text: normalizedText, rawText };
}

export class RecoveryStore {
  constructor(userDataDir) {
    this.userDataDir = path.resolve(userDataDir);
    this.recoveryDir = path.join(this.userDataDir, RECOVERY_DIR);
    this.conflictsDir = path.join(this.recoveryDir, CONFLICTS_DIR);
    this.draftsPath = path.join(this.recoveryDir, DRAFTS_FILE);
    this.sessionPath = path.join(this.recoveryDir, SESSION_FILE);
    this.logsDir = path.join(this.userDataDir, LOGS_DIR);
    this.crashLogPath = path.join(this.logsDir, CRASH_LOG);
    this._writeQueue = Promise.resolve();
    this._cache = null;
  }

  _enqueue(fn) {
    const next = this._writeQueue.then(fn, fn);
    this._writeQueue = next.catch(() => {});
    return next;
  }

  _readDraftMapSync() {
    if (this._cache) return this._cache;
    try {
      const raw = fsSync.readFileSync(this.draftsPath, 'utf8');
      const data = JSON.parse(raw);
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        this._cache = data;
        return this._cache;
      }
    } catch {
      // Missing or corrupt recovery file: start clean without crashing.
    }
    this._cache = {};
    return this._cache;
  }

  async _readDraftMap() {
    if (this._cache) return this._cache;
    try {
      const data = await readJsonIfExists(this.draftsPath, null);
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        this._cache = data;
        return this._cache;
      }
    } catch {
      // Corrupt recovery file: start clean without crashing.
    }
    this._cache = {};
    return this._cache;
  }

  async init() {
    await this._readDraftMap();
  }

  async wasUncleanShutdown() {
    try {
      const session = await readJsonIfExists(this.sessionPath, null);
      return Boolean(session && typeof session === 'object');
    } catch {
      return false;
    }
  }

  async markSessionStart(archiveDir) {
    return this._enqueue(async () => {
      await ensureDir(this.recoveryDir);
      await atomicWriteJson(this.sessionPath, {
        pid: process.pid,
        archiveDir: archiveDir ? path.resolve(archiveDir) : null,
        startedAt: new Date().toISOString(),
      });
    });
  }

  async markCleanShutdown() {
    return this._enqueue(async () => {
      try {
        await fs.unlink(this.sessionPath);
      } catch (err) {
        if (!err || err.code !== 'ENOENT') throw err;
      }
    });
  }

  _resolveBaseHashForDraft(archiveDir, key, draft, existingDraft) {
    // Preserve an existing active draft's original baseHash so external disk edits made while
    // the app is still open never get treated as the draft's starting point.
    if (existingDraft && typeof existingDraft.baseHash === 'string' && existingDraft.baseHash) {
      return existingDraft.baseHash;
    }
    // Otherwise anchor Studio recovery drafts to the real file on disk (never renderer DOM guesses).
    if (key.startsWith('studio:')) {
      const chId = key.slice('studio:'.length);
      const disk = readArchiveChapterSync(archiveDir, chId);
      if (disk) {
        return hashDraftContent(disk.title, disk.text);
      }
    }
    if (typeof draft.baseHash === 'string' && draft.baseHash) {
      return draft.baseHash;
    }
    if (typeof draft.baseText === 'string' || typeof draft.baseTitle === 'string') {
      return hashDraftContent(draft.baseTitle || '', draft.baseText || '');
    }
    return null;
  }

  _buildDraftRecord(archiveDir, key, draft, existingDraft = null) {
    const title = typeof draft.title === 'string' ? draft.title : '';
    const text = draft.text;
    const baseHash = this._resolveBaseHashForDraft(archiveDir, key, draft, existingDraft);
    const now = Date.now();
    const capturedAt = typeof draft.capturedAt === 'number' && Number.isFinite(draft.capturedAt) ? draft.capturedAt : now;
    return {
      key,
      title,
      text,
      baseHash,
      route: typeof draft.route === 'string' ? draft.route : '',
      capturedAt,
      updatedAt: now,
    };
  }

  saveDraftSync(archiveDir, draftKey, draft) {
    if (!archiveDir || typeof draftKey !== 'string' || !draftKey.trim()) return false;
    if (!draft || typeof draft !== 'object' || typeof draft.text !== 'string') return false;

    const aKey = archiveKey(archiveDir);
    const key = draftKey.trim();
    const map = this._readDraftMapSync();
    if (!map[aKey] || typeof map[aKey] !== 'object') {
      map[aKey] = {};
    }
    map[aKey][key] = this._buildDraftRecord(archiveDir, key, draft, map[aKey][key] || null);
    atomicWriteJsonSync(this.draftsPath, map);
    return true;
  }

  async saveDraft(archiveDir, draftKey, draft) {
    if (!archiveDir || typeof draftKey !== 'string' || !draftKey.trim()) return;
    if (!draft || typeof draft !== 'object' || typeof draft.text !== 'string') return;

    const aKey = archiveKey(archiveDir);
    const key = draftKey.trim();

    return this._enqueue(async () => {
      const map = await this._readDraftMap();
      if (!map[aKey] || typeof map[aKey] !== 'object') {
        map[aKey] = {};
      }
      map[aKey][key] = this._buildDraftRecord(archiveDir, key, draft, map[aKey][key] || null);
      await ensureDir(this.recoveryDir);
      await atomicWriteJson(this.draftsPath, map);
    });
  }

  clearOrReanchorAfterSave(archiveDir, draftKey, maxUpdatedAt) {
    if (!archiveDir || typeof draftKey !== 'string' || !draftKey.trim()) return Promise.resolve();
    const aKey = archiveKey(archiveDir);
    const key = draftKey.trim();

    return this._enqueue(async () => {
      const map = await this._readDraftMap();
      const existing = map[aKey] && map[aKey][key];
      if (!existing) return;
      const ts = typeof existing.capturedAt === 'number' ? existing.capturedAt : existing.updatedAt;
      if (typeof maxUpdatedAt === 'number' && typeof ts === 'number' && ts > maxUpdatedAt) {
        // User typed newer words while our own save was in flight: re-anchor baseHash to the
        // file our server just saved so a subsequent crash recovers cleanly without a false conflict.
        if (key.startsWith('studio:')) {
          const chId = key.slice('studio:'.length);
          const disk = readArchiveChapterSync(archiveDir, chId);
          if (disk) {
            existing.baseHash = hashDraftContent(disk.title, disk.text);
            await ensureDir(this.recoveryDir);
            await atomicWriteJson(this.draftsPath, map);
          }
        }
        return;
      }
      delete map[aKey][key];
      if (Object.keys(map[aKey]).length === 0) {
        delete map[aKey];
      }
      await ensureDir(this.recoveryDir);
      await atomicWriteJson(this.draftsPath, map);
    });
  }

  clearDraftIfOlder(archiveDir, draftKey, maxUpdatedAt) {
    return this.clearOrReanchorAfterSave(archiveDir, draftKey, maxUpdatedAt);
  }

  clearDraftSync(archiveDir, draftKey) {
    if (!archiveDir || typeof draftKey !== 'string' || !draftKey.trim()) return false;
    const aKey = archiveKey(archiveDir);
    const key = draftKey.trim();
    const map = this._readDraftMapSync();
    if (!map[aKey] || !(key in map[aKey])) return false;
    delete map[aKey][key];
    if (Object.keys(map[aKey]).length === 0) {
      delete map[aKey];
    }
    atomicWriteJsonSync(this.draftsPath, map);
    return true;
  }

  async clearDraft(archiveDir, draftKey) {
    if (!archiveDir || typeof draftKey !== 'string' || !draftKey.trim()) return;
    const aKey = archiveKey(archiveDir);
    const key = draftKey.trim();

    return this._enqueue(async () => {
      const map = await this._readDraftMap();
      if (!map[aKey] || !(key in map[aKey])) return;
      delete map[aKey][key];
      if (Object.keys(map[aKey]).length === 0) {
        delete map[aKey];
      }
      await ensureDir(this.recoveryDir);
      await atomicWriteJson(this.draftsPath, map);
    });
  }

  _saveConflictCopySync(key, draft) {
    try {
      fsSync.mkdirSync(this.conflictsDir, { recursive: true });
      const safeKey = key.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 60) || 'draft';
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const filePath = path.join(this.conflictsDir, `${safeKey}-${stamp}.md`);
      const header = draft.title ? `# ${draft.title}\n\n` : '';
      fsSync.writeFileSync(filePath, `${header}${draft.text}\n`, 'utf8');
      return filePath;
    } catch {
      return null;
    }
  }

  /**
   * Reconcile saved recovery drafts against the live archive on disk.
   * - If the disk chapter already equals the draft: drop the stale draft.
   * - If the disk chapter matches the draft's baseHash (or has no baseHash and disk is unchanged): safe to hydrate.
   * - If the disk chapter was edited externally since the draft was captured: NEVER overwrite disk;
   *   save the conflicting draft to userData/recovery/conflicts/ and omit from auto-hydration.
   */
  reconcileDraftsForArchiveSync(archiveDir) {
    if (!archiveDir) return { safeDrafts: {}, conflicts: [] };
    const aKey = archiveKey(archiveDir);
    const map = this._readDraftMapSync();
    const bucket = map[aKey];
    if (!bucket || typeof bucket !== 'object') return { safeDrafts: {}, conflicts: [] };

    const safeDrafts = {};
    const conflicts = [];
    let mutated = false;

    for (const [key, draft] of Object.entries(bucket)) {
      if (!draft || typeof draft.text !== 'string') {
        delete bucket[key];
        mutated = true;
        continue;
      }

      if (!key.startsWith('studio:')) {
        safeDrafts[key] = draft;
        continue;
      }

      const chId = key.slice('studio:'.length);
      const disk = readArchiveChapterSync(archiveDir, chId);
      if (!disk) {
        // Chapter doesn't exist on disk (e.g. test fixture or deleted chapter): keep draft available.
        safeDrafts[key] = draft;
        continue;
      }

      const draftHash = hashDraftContent(draft.title || disk.title, draft.text);
      const diskNormHash = hashDraftContent(disk.title, disk.text);
      const diskRawHash = hashDraftContent(disk.title, disk.rawText);

      // Already saved on disk -> drop stale draft.
      if (draftHash === diskNormHash || draftHash === diskRawHash) {
        delete bucket[key];
        mutated = true;
        continue;
      }

      // A draft without a recorded baseHash, or whose baseHash no longer matches disk,
      // must NEVER auto-hydrate over a different file on disk: keep disk untouched and save a conflict copy.
      if (!draft.baseHash || (draft.baseHash !== diskNormHash && draft.baseHash !== diskRawHash)) {
        const conflictPath = this._saveConflictCopySync(key, draft);
        conflicts.push({ key, chId, conflictPath, title: draft.title || disk.title });
        delete bucket[key];
        mutated = true;
        continue;
      }

      safeDrafts[key] = draft;
    }

    if (mutated) {
      if (Object.keys(bucket).length === 0) {
        delete map[aKey];
      }
      try {
        atomicWriteJsonSync(this.draftsPath, map);
      } catch {
        // Ignore cleanup write error.
      }
    }

    return { safeDrafts, conflicts };
  }

  getDraftsForArchiveSync(archiveDir) {
    if (!archiveDir) return {};
    const aKey = archiveKey(archiveDir);
    const map = this._readDraftMapSync();
    const bucket = map[aKey];
    if (!bucket || typeof bucket !== 'object') return {};
    return { ...bucket };
  }

  async getDraftsForArchive(archiveDir) {
    if (!archiveDir) return {};
    const aKey = archiveKey(archiveDir);
    await this._writeQueue.catch(() => {});
    const map = await this._readDraftMap();
    const bucket = map[aKey];
    if (!bucket || typeof bucket !== 'object') return {};
    return { ...bucket };
  }

  async recordCrash(details = {}) {
    return this._enqueue(async () => {
      await ensureDir(this.logsDir);
      const entry = {
        at: new Date().toISOString(),
        kind: String(details.kind || 'crash'),
        reason: String(details.reason || 'unknown'),
        exitCode: typeof details.exitCode === 'number' ? details.exitCode : null,
        route: typeof details.route === 'string' ? details.route : null,
      };
      await fs.appendFile(this.crashLogPath, `${JSON.stringify(entry)}\n`, 'utf8');
    });
  }
}

import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson, ensureDir, readJsonIfExists } from '../server/fs-atomic.mjs';

const RECOVERY_DIR = 'recovery';
const DRAFTS_FILE = 'drafts.json';
const SESSION_FILE = 'session.json';
const LOGS_DIR = 'logs';
const CRASH_LOG = 'crashes.log';

function archiveKey(archiveDir) {
  const resolved = path.resolve(archiveDir || '');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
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

export class RecoveryStore {
  constructor(userDataDir) {
    this.userDataDir = path.resolve(userDataDir);
    this.recoveryDir = path.join(this.userDataDir, RECOVERY_DIR);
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

  saveDraftSync(archiveDir, draftKey, draft) {
    if (!archiveDir || typeof draftKey !== 'string' || !draftKey.trim()) return false;
    if (!draft || typeof draft !== 'object' || typeof draft.text !== 'string') return false;

    const aKey = archiveKey(archiveDir);
    const key = draftKey.trim();
    const map = this._readDraftMapSync();
    if (!map[aKey] || typeof map[aKey] !== 'object') {
      map[aKey] = {};
    }
    map[aKey][key] = {
      key,
      title: typeof draft.title === 'string' ? draft.title : '',
      text: draft.text,
      route: typeof draft.route === 'string' ? draft.route : '',
      updatedAt: Date.now(),
    };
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
      map[aKey][key] = {
        key,
        title: typeof draft.title === 'string' ? draft.title : '',
        text: draft.text,
        route: typeof draft.route === 'string' ? draft.route : '',
        updatedAt: Date.now(),
      };
      await ensureDir(this.recoveryDir);
      await atomicWriteJson(this.draftsPath, map);
    });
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

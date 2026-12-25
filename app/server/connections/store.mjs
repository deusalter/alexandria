// Atomic plain-file persistence and fast indexed listing for Alexandria discoveries.
// Plain files under <archive>/discoveries/:
//   d-NNN.json       one readable file per discovery (never deleted; trashed to trash/discoveries/)
//   settings.json    user limits & mode (strictly mode: 'off' by default)
//   feedback.jsonl   append-only verdict history (kept, contested with verbatim reason, dismissed, new undo)
//   judged.jsonl     append-only log of judged candidate pairs so refused pairs are never repeated
//   usage.jsonl      append-only log of agent calls for strict daily ceiling enforcement
// Rebuildable index cache: <archive>/.alexandria/discoveries-index.json (safe to delete anytime).

import fs from 'node:fs/promises';
import path from 'node:path';
import {
  atomicWriteFile,
  atomicWriteJson,
  ensureDir,
  readJsonIfExists,
  safeResolve,
  todayIso,
} from '../fs-atomic.mjs';
import { withArchiveLock } from '../memory/lock.mjs';
import { A_LOOK } from './reads.mjs';
import { assertIsolatedJudgeAgent, JUDGE_AGENT_IDS, normalizeAgentId, WHILE_WRITING_AGENT_IDS } from './judge.mjs';

export const VALID_MODES = ['off', 'ask', 'daily'];
export const VALID_VERDICTS = ['new', 'kept', 'contested', 'dismissed'];

export const DEFAULT_DISCOVERY_SETTINGS = Object.freeze({
  mode: 'off',
  perDay: 3,
  ceiling: 10,
  agent: 'claude',
  respectBattery: true,
  idleSeconds: 90,
  localEmbeddings: { enabled: false, model: null },
  // "While you write" has its own yes and its own day. `allowed` is null until the person has answered.
  // A yes is given to one agent by name, since the words go to whoever makes it: `agent` is kept with it, and
  // is no yes to another. It has nothing to do with `agent` above. A no is a no to all of them.
  whileWriting: Object.freeze({ allowed: null, ceiling: 60 }),
});

export const WHILE_WRITING = 'while-writing';
const MAX_WHILE_WRITING_CEILING = 500;

const MODE_SET = new Set(VALID_MODES);
const VERDICT_SET = new Set(VALID_VERDICTS);
const DISCOVERY_FILE_RE = /^d-(\d+)\.json$/;
const VALID_ID_RE = /^d-\d{1,8}$/;
const INDEX_VERSION = 1;
// A file changed in place leaves its folder's time as it was, so each file is looked at: with many, not for every question.
const DIRECT_STAT_THRESHOLD = 250;
const LOOKED_MS = 2000;

const memoryCache = new Map();

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function assertValidDiscoveryId(id) {
  if (typeof id !== 'string' || !VALID_ID_RE.test(id)) {
    throw httpError(400, 'Invalid discovery id.');
  }
}

function parseIdNum(id) {
  const m = /^d-(\d+)$/.exec(String(id || ''));
  return m ? Number(m[1]) : 0;
}

function normalizeSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const mode = MODE_SET.has(s.mode) ? s.mode : DEFAULT_DISCOVERY_SETTINGS.mode;
  const perDay = Number.isInteger(s.perDay) && s.perDay >= 1 && s.perDay <= 20
    ? s.perDay
    : DEFAULT_DISCOVERY_SETTINGS.perDay;
  const ceiling = Number.isInteger(s.ceiling) && s.ceiling >= 1 && s.ceiling <= 100
    ? s.ceiling
    : DEFAULT_DISCOVERY_SETTINGS.ceiling;
  const rawAgent = normalizeAgentId(s.agent);
  const agent = rawAgent && JUDGE_AGENT_IDS.includes(rawAgent)
    ? rawAgent
    : DEFAULT_DISCOVERY_SETTINGS.agent;
  const respectBattery = typeof s.respectBattery === 'boolean'
    ? s.respectBattery
    : DEFAULT_DISCOVERY_SETTINGS.respectBattery;
  const idleSeconds = Number.isInteger(s.idleSeconds) && s.idleSeconds >= 15 && s.idleSeconds <= 3600
    ? s.idleSeconds
    : DEFAULT_DISCOVERY_SETTINGS.idleSeconds;
  const le = s.localEmbeddings && typeof s.localEmbeddings === 'object' ? s.localEmbeddings : {};
  const localEmbeddings = {
    enabled: Boolean(le.enabled),
    model: typeof le.model === 'string' && le.model.trim() ? le.model.trim().slice(0, 64) : null,
  };
  const ww = s.whileWriting && typeof s.whileWriting === 'object' ? s.whileWriting : {};
  const whileWriting = {
    ...yesOrNo(ww),
    ceiling: isWhileWritingCeiling(ww.ceiling) ? ww.ceiling : DEFAULT_DISCOVERY_SETTINGS.whileWriting.ceiling,
  };
  return { mode, perDay, ceiling, agent, respectBattery, idleSeconds, localEmbeddings, whileWriting, yes: yesTo(s.yes, agent) };
}

/** The yes to looking for discoveries: given to one agent, for so much in one look (reads.mjs). For another agent, or for more, there is none. */
const yesTo = (yes, chosen) => (yes?.agent === chosen && yes.own >= A_LOOK.own && yes.others >= A_LOOK.others ? { agent: chosen, own: yes.own, others: yes.others } : null);

const yesOrNo = (ww) => (ww.allowed === true && WHILE_WRITING_AGENT_IDS.includes(ww.agent) ? { allowed: true, agent: ww.agent } : { allowed: ww.allowed === false ? false : null });

const isWhileWritingCeiling = (n) => Number.isInteger(n) && n >= 2 && n <= MAX_WHILE_WRITING_CEILING;

function withUsage(settings, usage) {
  const { whileWriting, yes, ...rest } = settings;
  return {
    ...rest,
    asks: !yes,
    reads: A_LOOK,
    whileWriting: {
      ...whileWriting,
      usedToday: usage.whileWritingToday,
      remainingToday: Math.max(0, whileWriting.ceiling - usage.whileWritingToday),
    },
    usedToday: usage.usedToday,
    remainingToday: Math.max(0, settings.ceiling - usage.usedToday),
  };
}

async function readJsonl(filePath) {
  let raw;
  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
  const out = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const obj = JSON.parse(line);
      if (obj && typeof obj === 'object') out.push(obj);
    } catch {}
  }
  return out;
}

async function appendJsonl(filePath, record) {
  let prev = '';
  try {
    prev = await fs.readFile(filePath, 'utf8');
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }
  const prefix = prev && !prev.endsWith('\n') ? `${prev}\n` : prev;
  await atomicWriteFile(filePath, `${prefix}${JSON.stringify(record)}\n`, 'utf8');
}

function isValidStoredDiscovery(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return false;
  if (typeof d.id !== 'string' || !VALID_ID_RE.test(d.id)) return false;
  if (!Array.isArray(d.nodes)) return false;
  for (const n of d.nodes) {
    if (!n || typeof n !== 'object' || typeof n.ref !== 'string') return false;
  }
  return true;
}

function buildSearchBlob(d) {
  const parts = [
    d.id,
    d.title,
    d.thesis,
    d.explanation,
    d.wrongIf,
    d.kind,
    d.agent,
    d.response?.text || (typeof d.response === 'string' ? d.response : ''),
  ];
  for (const n of Array.isArray(d.nodes) ? d.nodes : []) {
    if (!n || typeof n !== 'object') continue;
    if (typeof n.quote === 'string') parts.push(n.quote);
    if (typeof n.role === 'string') parts.push(n.role);
    if (typeof n.ref === 'string') parts.push(n.ref);
  }
  for (const a of Array.isArray(d.answers) ? d.answers : []) {
    if (!a || typeof a !== 'object') continue;
    if (typeof a.text === 'string') parts.push(a.text);
  }
  return parts.filter((x) => typeof x === 'string' && x.length > 0).join(' ').toLowerCase();
}

function summarizeForIndex(d, mtimeMs = 0, size = 0) {
  return {
    id: d.id,
    num: parseIdNum(d.id),
    date: String(d.date || ''),
    status: VERDICT_SET.has(d.status) ? d.status : 'new',
    mtimeMs,
    size,
    searchBlob: buildSearchBlob(d),
    record: d,
  };
}

function serializeIndexEntry(entry) {
  return {
    id: entry.id,
    num: entry.num,
    date: entry.date,
    status: entry.status,
    mtimeMs: entry.mtimeMs,
    size: entry.size,
    record: entry.record,
  };
}

function compareSummaryDesc(a, b) {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  return b.num - a.num;
}

function computeCounts(entries) {
  const counts = { new: 0, kept: 0, contested: 0, dismissed: 0 };
  for (const e of entries) {
    const st = VERDICT_SET.has(e.status) ? e.status : 'new';
    counts[st] += 1;
  }
  return counts;
}

export function invalidateDiscoveryCache(archiveDir) {
  if (archiveDir) memoryCache.delete(path.resolve(archiveDir));
  else memoryCache.clear();
}

async function persistIndexFile(archiveDir, entriesByFile, dirMtimeMs) {
  const indexPath = safeResolve(archiveDir, '.alexandria', 'discoveries-index.json');
  const filesObj = {};
  for (const [f, entry] of entriesByFile) {
    filesObj[f] = serializeIndexEntry(entry);
  }
  const payload = {
    version: INDEX_VERSION,
    dirMtimeMs,
    files: filesObj,
  };
  await atomicWriteJson(indexPath, payload).catch(() => {});
}

async function statEntriesInBatches(discDir, files, batchSize = 64) {
  const results = new Array(files.length);
  for (let i = 0; i < files.length; i += batchSize) {
    const end = Math.min(files.length, i + batchSize);
    const slice = [];
    for (let j = i; j < end; j++) {
      slice.push(fs.stat(path.join(discDir, files[j])).catch(() => null));
    }
    const batch = await Promise.all(slice);
    for (let j = i; j < end; j++) results[j] = batch[j - i];
  }
  return results;
}

async function loadIndexedEntries(archiveDir) {
  const resolvedRoot = path.resolve(archiveDir);
  const discDir = safeResolve(archiveDir, 'discoveries');

  let dirStat = null;
  let files = [];
  try {
    dirStat = await fs.stat(discDir);
    const names = await fs.readdir(discDir);
    files = names.filter((n) => DISCOVERY_FILE_RE.test(n));
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      const empty = { sorted: [], counts: { new: 0, kept: 0, contested: 0, dismissed: 0 }, byFile: new Map(), unreadable: new Map(), dirMtimeMs: 0, lookedAt: 0 };
      memoryCache.set(resolvedRoot, empty);
      return empty;
    }
    throw err;
  }

  const dirMtimeMs = dirStat ? dirStat.mtimeMs : 0;
  const fileSet = new Set(files);
  const cached = memoryCache.get(resolvedRoot);

  let stats = null;
  let lookedAt = 0;
  // Fast path: warm in-memory cache matches directory mtime and file list. A file that can't be read is known too.
  const known = (f) => cached.byFile.get(f) || cached.unreadable.get(f);
  if (cached && cached.byFile.size + cached.unreadable.size === files.length && cached.dirMtimeMs === dirMtimeMs) {
    let allPresent = true;
    for (const f of files) {
      if (!known(f)) { allPresent = false; break; }
    }
    if (allPresent) {
      if (files.length <= DIRECT_STAT_THRESHOLD || performance.now() - cached.lookedAt > LOOKED_MS) {
        lookedAt = performance.now();
        stats = await statEntriesInBatches(discDir, files);
        let dirty = false;
        for (let i = 0; i < files.length; i++) {
          const st = stats[i];
          const entry = known(files[i]); // gone when it was thrown away meanwhile
          if (!st || !entry || st.mtimeMs !== entry.mtimeMs || st.size !== entry.size) {
            dirty = true;
            break;
          }
        }
        if (!dirty) {
          cached.lookedAt = lookedAt;
          return cached;
        }
      } else {
        return cached;
      }
    }
  }

  // Hydrate baseline from in-memory cache or rebuildable on-disk index cache
  const byFile = new Map();
  let diskDirMtimeMs = -1;
  if (cached) {
    diskDirMtimeMs = cached.dirMtimeMs;
    for (const [f, entry] of cached.byFile) {
      if (fileSet.has(f)) byFile.set(f, entry);
    }
  } else {
    const indexPath = safeResolve(archiveDir, '.alexandria', 'discoveries-index.json');
    const diskIdx = await readJsonIfExists(indexPath, null).catch(() => null);
    if (diskIdx && diskIdx.version === INDEX_VERSION && diskIdx.files && typeof diskIdx.files === 'object') {
      diskDirMtimeMs = typeof diskIdx.dirMtimeMs === 'number' ? diskIdx.dirMtimeMs : -1;
      for (const [f, entry] of Object.entries(diskIdx.files)) {
        if (fileSet.has(f) && entry && isValidStoredDiscovery(entry.record)) {
          byFile.set(f, {
            ...entry,
            searchBlob: typeof entry.searchBlob === 'string' ? entry.searchBlob : buildSearchBlob(entry.record),
          });
        }
      }
    }
  }

  let indexMutated = byFile.size !== files.length || diskDirMtimeMs !== dirMtimeMs;
  if (!stats) {
    lookedAt = performance.now();
    stats = await statEntriesInBatches(discDir, files);
  }
  const unreadable = new Map();

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const existing = byFile.get(f);
    const fp = path.join(discDir, f);
    const st = stats[i];
    if (!st) {
      byFile.delete(f);
      indexMutated = true;
      continue;
    }
    if (existing && existing.mtimeMs === st.mtimeMs && existing.size === st.size) {
      continue;
    }
    const doc = await readJsonIfExists(fp, null).catch(() => null);
    if (isValidStoredDiscovery(doc)) {
      byFile.set(f, summarizeForIndex(doc, st.mtimeMs, st.size));
      indexMutated = true;
    } else {
      unreadable.set(f, { mtimeMs: st.mtimeMs, size: st.size });
      if (existing) {
        byFile.delete(f);
        indexMutated = true;
      }
    }
  }

  const sorted = [...byFile.values()].sort(compareSummaryDesc);
  const counts = computeCounts(sorted);
  const state = { sorted, counts, byFile, unreadable, dirMtimeMs, lookedAt };
  memoryCache.set(resolvedRoot, state);

  if (indexMutated && files.length > 0) {
    await persistIndexFile(archiveDir, byFile, dirMtimeMs);
  }
  return state;
}

async function readDirMtime(discDir) {
  const st = await fs.stat(discDir).catch(() => null);
  return st ? st.mtimeMs : null;
}

async function applyCacheMutation(archiveDir, fileName, recordOrNull, beforeDirMtime = null) {
  const resolvedRoot = path.resolve(archiveDir);
  const discDir = safeResolve(archiveDir, 'discoveries');
  const dirStat = await fs.stat(discDir).catch(() => null);
  const dirMtimeMs = dirStat ? dirStat.mtimeMs : 0;
  const st = recordOrNull ? await fs.stat(path.join(discDir, fileName)).catch(() => null) : null;
  const entry = recordOrNull ? summarizeForIndex(recordOrNull, st ? st.mtimeMs : 0, st ? st.size : 0) : null;

  const cached = memoryCache.get(resolvedRoot);
  if (cached) {
    const wasClean = beforeDirMtime !== null
      ? cached.dirMtimeMs === beforeDirMtime
      : cached.dirMtimeMs === 0;
    if (entry) cached.byFile.set(fileName, entry);
    else cached.byFile.delete(fileName);
    cached.sorted = [...cached.byFile.values()].sort(compareSummaryDesc);
    cached.counts = computeCounts(cached.sorted);
    if (wasClean) {
      cached.dirMtimeMs = dirMtimeMs;
      await persistIndexFile(archiveDir, cached.byFile, dirMtimeMs);
    } else {
      // Another process modified discoveries/ before our write; leave dirMtimeMs stale so the next
      // listDiscoveries detects and re-stats external edits instead of hiding them.
      cached.dirMtimeMs = -1;
    }
    return;
  }

  // Cold in-memory cache: patch on-disk index if present so same-millisecond updates never go stale
  const indexPath = safeResolve(archiveDir, '.alexandria', 'discoveries-index.json');
  const diskIdx = await readJsonIfExists(indexPath, null).catch(() => null);
  if (diskIdx && diskIdx.version === INDEX_VERSION && diskIdx.files && typeof diskIdx.files === 'object') {
    const wasClean = beforeDirMtime !== null
      ? diskIdx.dirMtimeMs === beforeDirMtime
      : diskIdx.dirMtimeMs === 0;
    if (entry) diskIdx.files[fileName] = serializeIndexEntry(entry);
    else delete diskIdx.files[fileName];
    diskIdx.dirMtimeMs = wasClean ? dirMtimeMs : -1;
    await atomicWriteJson(indexPath, diskIdx).catch(() => {});
  }
}

async function syncDirMtimeOnly(archiveDir, beforeDirMtime = null) {
  const resolvedRoot = path.resolve(archiveDir);
  const cached = memoryCache.get(resolvedRoot);
  if (!cached) return;
  const wasClean = beforeDirMtime !== null
    ? cached.dirMtimeMs === beforeDirMtime
    : cached.dirMtimeMs === 0;
  if (!wasClean) {
    cached.dirMtimeMs = -1;
    return;
  }
  const discDir = safeResolve(archiveDir, 'discoveries');
  const afterMtime = await readDirMtime(discDir);
  if (afterMtime !== null) cached.dirMtimeMs = afterMtime;
}

// ---------- Discovery CRUD (atomic, locked, trash-only delete) ----------

export async function saveDiscovery(archiveDir, discoveryInput) {
  return withArchiveLock(archiveDir, 'connections', async () => {
    const discDir = safeResolve(archiveDir, 'discoveries');
    const trashDir = safeResolve(archiveDir, 'trash', 'discoveries');
    const counterPath = safeResolve(archiveDir, 'discoveries', '.counters.json');
    const beforeDirMtime = await readDirMtime(discDir);
    await ensureDir(discDir);

    // Prevent saving duplicate active discoveries with the same pairKey under concurrent searches
    if (typeof discoveryInput?.pairKey === 'string' && discoveryInput.pairKey) {
      const state = await loadIndexedEntries(archiveDir);
      const dup = state.sorted.find((e) => e.record?.pairKey === discoveryInput.pairKey);
      if (dup) {
        return { ...dup.record, duplicate: true };
      }
    }

    const [activeFiles, trashFiles, counters] = await Promise.all([
      fs.readdir(discDir).catch(() => []),
      fs.readdir(trashDir).catch(() => []),
      readJsonIfExists(counterPath, {}).catch(() => ({})),
    ]);

    let maxNum = Number.isInteger(counters?.discovery) ? counters.discovery : 0;
    for (const f of [...activeFiles, ...trashFiles]) {
      const m = DISCOVERY_FILE_RE.exec(f);
      if (m) {
        const n = Number(m[1]);
        if (n > maxNum) maxNum = n;
      }
    }

    const nextNum = maxNum + 1;
    const id = `d-${String(nextNum).padStart(3, '0')}`;
    const record = {
      ...discoveryInput,
      id,
      date: discoveryInput.date || todayIso(),
      status: VERDICT_SET.has(discoveryInput.status) ? discoveryInput.status : 'new',
      answers: Array.isArray(discoveryInput.answers) ? discoveryInput.answers : [],
      motifs: Array.isArray(discoveryInput.motifs) ? discoveryInput.motifs : [],
    };

    const preWriteMtime = (await readDirMtime(discDir)) ?? beforeDirMtime;
    const filePath = safeResolve(discDir, `${id}.json`);
    await atomicWriteJson(filePath, record);
    await atomicWriteJson(counterPath, { ...(counters || {}), discovery: nextNum });

    await applyCacheMutation(archiveDir, `${id}.json`, record, preWriteMtime);
    return record;
  });
}

export async function getDiscovery(archiveDir, id) {
  assertValidDiscoveryId(id);
  const filePath = safeResolve(archiveDir, 'discoveries', `${id}.json`);
  const doc = await readJsonIfExists(filePath, null).catch((err) => {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  });
  return doc && typeof doc === 'object' ? doc : null;
}

export async function updateDiscovery(archiveDir, id, updater) {
  assertValidDiscoveryId(id);
  return withArchiveLock(archiveDir, 'connections', async () => {
    const discDir = safeResolve(archiveDir, 'discoveries');
    const filePath = safeResolve(discDir, `${id}.json`);
    const current = await readJsonIfExists(filePath, null);
    if (!current) throw httpError(404, `Discovery ${id} was not found.`);
    const updated = await updater(structuredClone(current));
    if (!updated || typeof updated !== 'object') {
      throw httpError(500, 'Discovery update produced an invalid record.');
    }
    updated.id = current.id;
    const beforeDirMtime = await readDirMtime(discDir);
    await atomicWriteJson(filePath, updated);
    await applyCacheMutation(archiveDir, `${id}.json`, updated, beforeDirMtime);
    return updated;
  });
}

export async function trashDiscovery(archiveDir, id) {
  assertValidDiscoveryId(id);
  return withArchiveLock(archiveDir, 'connections', async () => {
    const discDir = safeResolve(archiveDir, 'discoveries');
    const srcPath = safeResolve(discDir, `${id}.json`);
    const existing = await readJsonIfExists(srcPath, null);
    if (!existing) throw httpError(404, `Discovery ${id} was not found.`);

    const trashDir = safeResolve(archiveDir, 'trash', 'discoveries');
    await ensureDir(trashDir);
    let destName = `${id}.json`;
    let destPath = safeResolve(trashDir, destName);
    for (let n = 2; ; n++) {
      try {
        await fs.access(destPath);
        destName = `${id}-${n}.json`;
        destPath = safeResolve(trashDir, destName);
      } catch {
        break;
      }
    }
    const beforeDirMtime = await readDirMtime(discDir);
    await fs.rename(srcPath, destPath);
    await applyCacheMutation(archiveDir, `${id}.json`, null, beforeDirMtime);
    return { ok: true, id, trashedTo: `trash/discoveries/${destName}` };
  });
}

/**
 * List discoveries with optional status filter, text search q, and stable keyset cursor pagination.
 * Designed to stay fast at 200 and 5,000 discoveries.
 */
export async function listDiscoveries(archiveDir, { status = '', q = '', limit = 40, cursor = '' } = {}) {
  const state = await loadIndexedEntries(archiveDir);
  const statusFilter = typeof status === 'string' && status.trim() && status.trim() !== 'all'
    ? status.trim().toLowerCase()
    : '';
  if (statusFilter && !VERDICT_SET.has(statusFilter)) {
    throw httpError(400, `Invalid status filter "${statusFilter}".`);
  }

  const query = typeof q === 'string' ? q.trim().toLowerCase() : '';
  const queryTerms = query ? query.split(/\s+/).filter(Boolean) : [];
  const lim = Math.min(200, Math.max(1, Number.isFinite(Number(limit)) ? Math.floor(Number(limit)) : 40));

  const filtered = [];
  for (const e of state.sorted) {
    if (statusFilter && e.status !== statusFilter) continue;
    if (queryTerms.length > 0) {
      let ok = true;
      for (const term of queryTerms) {
        if (!e.searchBlob.includes(term)) { ok = false; break; }
      }
      if (!ok) continue;
    }
    filtered.push(e);
  }

  let startIdx = 0;
  const rawCursor = typeof cursor === 'string' ? cursor.trim() : '';
  if (rawCursor) {
    const pipe = rawCursor.indexOf('|');
    if (pipe > 0) {
      const cDate = rawCursor.slice(0, pipe);
      const cNum = Number(rawCursor.slice(pipe + 1));
      if (Number.isFinite(cNum)) {
        startIdx = filtered.findIndex((e) => e.date < cDate || (e.date === cDate && e.num < cNum));
        if (startIdx === -1) startIdx = filtered.length;
      }
    } else if (VALID_ID_RE.test(rawCursor)) {
      const idx = filtered.findIndex((e) => e.id === rawCursor);
      startIdx = idx >= 0 ? idx + 1 : filtered.length;
    } else if (/^\d+$/.test(rawCursor)) {
      startIdx = Math.min(filtered.length, Number(rawCursor));
    }
  }

  const slice = filtered.slice(startIdx, startIdx + lim);
  const hasMore = startIdx + slice.length < filtered.length;
  const last = slice.length > 0 ? slice[slice.length - 1] : null;
  const nextCursor = hasMore && last ? `${last.date}|${last.num}` : null;

  return {
    items: slice.map((e) => e.record),
    nextCursor,
    total: filtered.length,
    counts: { ...state.counts },
  };
}

export async function loadAllDiscoveries(archiveDir) {
  const state = await loadIndexedEntries(archiveDir);
  return state.sorted.map((e) => e.record);
}

// ---------- Settings, Usage Ceiling, Judged Log, Feedback Log ----------

export async function getUsageForDate(archiveDir, date = todayIso()) {
  const filePath = safeResolve(archiveDir, 'discoveries', 'usage.jsonl');
  const rows = await readJsonl(filePath);
  const today = rows.filter((r) => r.date === date);
  const matching = today.filter((r) => r.purpose !== WHILE_WRITING);
  let judgedToday = 0;
  let answeredToday = 0;
  for (const r of matching) {
    if (r.purpose === 'contest-answer') answeredToday += 1;
    else judgedToday += 1;
  }
  return {
    date,
    usedToday: matching.length,
    judgedToday,
    answeredToday,
    whileWritingToday: today.length - matching.length,
    entries: matching,
  };
}

export async function getFoundTodayCount(archiveDir, date = todayIso()) {
  const state = await loadIndexedEntries(archiveDir);
  let count = 0;
  for (const e of state.sorted) {
    if (e.date === date) count += 1;
  }
  return count;
}

export async function getDiscoverySettings(archiveDir, { date = todayIso() } = {}) {
  const filePath = safeResolve(archiveDir, 'discoveries', 'settings.json');
  const raw = await readJsonIfExists(filePath, null).catch(() => null);
  const settings = normalizeSettings(raw);
  const usage = await getUsageForDate(archiveDir, date);
  const foundToday = await getFoundTodayCount(archiveDir, date);
  return { ...withUsage(settings, usage), foundToday };
}

/** `writingAgent`: who would be asked now while you write (whoIsAsked in while-writing.mjs), when that is known. */
export async function updateDiscoverySettings(archiveDir, patch, { date = todayIso(), writingAgent = null } = {}) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw httpError(400, 'Settings update must be a JSON object.');
  }
  return withArchiveLock(archiveDir, 'connections', async () => {
    const filePath = safeResolve(archiveDir, 'discoveries', 'settings.json');
    const prev = normalizeSettings(await readJsonIfExists(filePath, null).catch(() => null));
    const next = { ...prev, localEmbeddings: { ...prev.localEmbeddings }, whileWriting: { ...prev.whileWriting } };

    if ('mode' in patch) {
      if (!MODE_SET.has(patch.mode)) {
        throw httpError(400, `Invalid mode "${patch.mode}". Expected off, ask, or daily.`);
      }
      next.mode = patch.mode;
    }
    if ('perDay' in patch) {
      if (!Number.isInteger(patch.perDay) || patch.perDay < 1 || patch.perDay > 20) {
        throw httpError(400, 'perDay must be an integer between 1 and 20.');
      }
      next.perDay = patch.perDay;
    }
    if ('ceiling' in patch) {
      if (!Number.isInteger(patch.ceiling) || patch.ceiling < 1 || patch.ceiling > 100) {
        throw httpError(400, 'ceiling must be an integer between 1 and 100.');
      }
      next.ceiling = patch.ceiling;
    }
    if ('agent' in patch) {
      const norm = normalizeAgentId(patch.agent);
      if (!norm) throw httpError(400, 'agent must be claude, codex, or antigravity.');
      assertIsolatedJudgeAgent(norm);
      next.agent = norm;
    }
    if ('yes' in patch) {
      const { agent, own, others } = patch.yes || {};
      if (!normalizeAgentId(agent) || ![own, others].every((n) => Number.isInteger(n) && n > 0)) {
        throw httpError(400, 'yes must name the agent and how much it may read in one look.');
      }
      if (normalizeAgentId(agent) !== next.agent) throw httpError(409, 'Another agent has been chosen since you were asked.');
      if (own < A_LOOK.own || others < A_LOOK.others) throw httpError(409, 'More is sent now than you were asked about.');
      next.yes = { agent: next.agent, ...A_LOOK };
    }
    if ('respectBattery' in patch) {
      if (typeof patch.respectBattery !== 'boolean') {
        throw httpError(400, 'respectBattery must be a boolean.');
      }
      next.respectBattery = patch.respectBattery;
    }
    if ('idleSeconds' in patch) {
      if (!Number.isInteger(patch.idleSeconds) || patch.idleSeconds < 15 || patch.idleSeconds > 3600) {
        throw httpError(400, 'idleSeconds must be an integer between 15 and 3600.');
      }
      next.idleSeconds = patch.idleSeconds;
    }
    if ('localEmbeddings' in patch) {
      if (!patch.localEmbeddings || typeof patch.localEmbeddings !== 'object' || Array.isArray(patch.localEmbeddings)) {
        throw httpError(400, 'localEmbeddings must be an object.');
      }
      if ('enabled' in patch.localEmbeddings) next.localEmbeddings.enabled = Boolean(patch.localEmbeddings.enabled);
      if ('model' in patch.localEmbeddings) {
        const m = patch.localEmbeddings.model;
        if (m !== null && (typeof m !== 'string' || !/^[a-zA-Z0-9._-]{1,64}$/.test(m.trim()))) {
          throw httpError(400, 'localEmbeddings.model must be null or a safe model name.');
        }
        next.localEmbeddings.model = m ? m.trim() : null;
      }
    }
    if ('whileWriting' in patch) {
      const ww = patch.whileWriting;
      if (!ww || typeof ww !== 'object' || Array.isArray(ww)) {
        throw httpError(400, 'whileWriting must be an object.');
      }
      if ('allowed' in ww) {
        if (typeof ww.allowed !== 'boolean') throw httpError(400, 'whileWriting.allowed must be true or false.');
        // The question named an agent: a yes to that one is no yes to the one who would be asked by now.
        const named = normalizeAgentId(ww.agent);
        const asked = writingAgent || (WHILE_WRITING_AGENT_IDS.includes(named) ? named : prev.whileWriting.agent || WHILE_WRITING_AGENT_IDS[0]);
        if (ww.allowed && ww.agent !== undefined && named !== asked) {
          throw httpError(409, 'Another agent has been chosen since you were asked.');
        }
        next.whileWriting.allowed = ww.allowed;
        next.whileWriting.agent = asked;
      }
      if ('ceiling' in ww) {
        if (!isWhileWritingCeiling(ww.ceiling)) {
          throw httpError(400, `whileWriting.ceiling must be an integer between 2 and ${MAX_WHILE_WRITING_CEILING}.`);
        }
        next.whileWriting.ceiling = ww.ceiling;
      }
    }

    next.yes = yesTo(next.yes, next.agent);
    next.whileWriting = { ...yesOrNo(next.whileWriting), ceiling: next.whileWriting.ceiling };

    const beforeDirMtime = await readDirMtime(safeResolve(archiveDir, 'discoveries'));
    await atomicWriteJson(filePath, next);
    await syncDirMtimeOnly(archiveDir, beforeDirMtime);
    const usage = await getUsageForDate(archiveDir, date);
    const foundToday = await getFoundTodayCount(archiveDir, date);
    return { ...withUsage(next, usage), foundToday };
  });
}

/**
 * Atomically check and reserve one daily agent-call slot under archive lock so
 * concurrent requests can never exceed settings.ceiling. Calls made while the person writes have
 * a ceiling of their own (`whileWriting.ceiling`): neither kind uses up the other's day.
 */
export async function reserveUsageSlot(
  archiveDir,
  { agent, purpose = 'judge', pairKey = null, discoveryId = null, date = todayIso(), ceilingOverride = null } = {}
) {
  return withArchiveLock(archiveDir, 'connections', async () => {
    const settingsPath = safeResolve(archiveDir, 'discoveries', 'settings.json');
    const settings = normalizeSettings(await readJsonIfExists(settingsPath, null).catch(() => null));
    const ceiling = Number.isInteger(ceilingOverride) && ceilingOverride >= 1
      ? ceilingOverride
      : purpose === WHILE_WRITING ? settings.whileWriting.ceiling : settings.ceiling;

    const usagePath = safeResolve(archiveDir, 'discoveries', 'usage.jsonl');
    const rows = await readJsonl(usagePath);
    const usedToday = rows.filter((r) => r.date === date && (r.purpose === WHILE_WRITING) === (purpose === WHILE_WRITING)).length;
    if (usedToday >= ceiling) {
      return { allowed: false, usedToday, ceiling, remainingToday: 0 };
    }

    const entry = {
      slotId: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      at: new Date().toISOString(),
      date,
      agent: normalizeAgentId(agent) || settings.agent,
      purpose,
      ...(pairKey ? { pairKey } : {}),
      ...(discoveryId ? { discoveryId } : {}),
    };
    const beforeDirMtime = await readDirMtime(safeResolve(archiveDir, 'discoveries'));
    await appendJsonl(usagePath, entry);
    await syncDirMtimeOnly(archiveDir, beforeDirMtime);
    return {
      allowed: true,
      slotId: entry.slotId,
      usedToday: usedToday + 1,
      ceiling,
      remainingToday: Math.max(0, ceiling - (usedToday + 1)),
      entry,
    };
  });
}

/**
 * Release a previously reserved usage slot if the call never dispatched (e.g. aborted,
 * privacy-blocked, or agent binary not installed).
 */
export async function releaseUsageSlot(archiveDir, slotId) {
  if (!slotId) return false;
  return withArchiveLock(archiveDir, 'connections', async () => {
    const usagePath = safeResolve(archiveDir, 'discoveries', 'usage.jsonl');
    const rows = await readJsonl(usagePath);
    const next = rows.filter((r) => r.slotId !== slotId);
    if (next.length === rows.length) return false;
    const body = next.length > 0 ? next.map((r) => JSON.stringify(r)).join('\n') + '\n' : '';
    const beforeDirMtime = await readDirMtime(safeResolve(archiveDir, 'discoveries'));
    await atomicWriteFile(usagePath, body, 'utf8');
    await syncDirMtimeOnly(archiveDir, beforeDirMtime);
    return true;
  });
}

export async function recordJudgedPair(archiveDir, entry) {
  return withArchiveLock(archiveDir, 'connections', async () => {
    const filePath = safeResolve(archiveDir, 'discoveries', 'judged.jsonl');
    const record = {
      at: new Date().toISOString(),
      date: entry.date || todayIso(),
      pairKey: entry.pairKey || null,
      refA: entry.refA || null,
      refB: entry.refB || null,
      signal: entry.signal || null,
      accepted: Boolean(entry.accepted),
      ...(entry.discoveryId ? { discoveryId: entry.discoveryId } : {}),
      agent: entry.agent || null,
      ...(entry.reason ? { reason: String(entry.reason).slice(0, 240) } : {}),
    };
    const beforeDirMtime = await readDirMtime(safeResolve(archiveDir, 'discoveries'));
    await appendJsonl(filePath, record);
    await syncDirMtimeOnly(archiveDir, beforeDirMtime);
    return record;
  });
}

export async function readJudgedLog(archiveDir) {
  return readJsonl(safeResolve(archiveDir, 'discoveries', 'judged.jsonl'));
}

export async function recordFeedback(archiveDir, entry) {
  return withArchiveLock(archiveDir, 'connections', async () => {
    const filePath = safeResolve(archiveDir, 'discoveries', 'feedback.jsonl');
    const record = {
      at: new Date().toISOString(),
      date: entry.date || todayIso(),
      discoveryId: entry.discoveryId,
      pairKey: entry.pairKey || null,
      signal: entry.signal || null,
      kind: entry.kind || null,
      provenances: Array.isArray(entry.provenances) ? entry.provenances : [],
      workIds: Array.isArray(entry.workIds) ? entry.workIds : [],
      verdict: entry.verdict,
      reason: typeof entry.reason === 'string' ? entry.reason : '',
      terms: Array.isArray(entry.terms) ? entry.terms : [],
    };
    const beforeDirMtime = await readDirMtime(safeResolve(archiveDir, 'discoveries'));
    await appendJsonl(filePath, record);
    await syncDirMtimeOnly(archiveDir, beforeDirMtime);
    return record;
  });
}

export async function readFeedbackLog(archiveDir) {
  return readJsonl(safeResolve(archiveDir, 'discoveries', 'feedback.jsonl'));
}

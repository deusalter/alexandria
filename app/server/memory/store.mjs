import fs from 'node:fs/promises';
import path from 'node:path';
import {
  safeResolve,
  ensureDir,
  atomicWriteFile,
  atomicWriteJson,
  readJsonIfExists,
  todayIso,
} from '../fs-atomic.mjs';
import { withArchiveLock } from './lock.mjs';
import { linePrint } from '../sync/merge.mjs';
import { isSyncTempFile, parseConflictFilename } from '../sync/names.mjs';
import {
  exclusionsForAgents,
  loadArchiveExclusionMap,
  isMemoryEntryExcluded,
  resolveAnchorRef,
} from './privacy.mjs';
import { aboutYou, sameWords } from './about-you.mjs';
import { thatStand } from './place.mjs';

export const AGENT_IDS = ['claude', 'codex', 'antigravity'];
export const MEMORY_KINDS = ['understanding', 'interpretation', 'hypothesis', 'research'];
export const MEMORY_ABOUTS = ['you', 'work'];
export const MEMORY_STATUSES = ['held', 'contested', 'withdrawn'];

const KIND_TO_BUCKET = {
  understanding: 'understanding',
  interpretation: 'interpretations',
  interpretations: 'interpretations',
  hypothesis: 'hypotheses',
  hypotheses: 'hypotheses',
  research: 'research',
};

const BUCKET_TO_KIND = {
  understanding: 'understanding',
  interpretations: 'interpretation',
  hypotheses: 'hypothesis',
  research: 'research',
};

const AGENT_PREFIX = {
  claude: 'cl',
  codex: 'cx',
  antigravity: 'ag',
};

const KIND_CHAR = {
  understanding: 'u',
  interpretation: 'i',
  hypothesis: 'h',
  research: 'r',
};

const STATUS_MAP = {
  held: 'held',
  active: 'held',
  open: 'held',
  supported: 'held',
  weakened: 'held',
  'confirmed-by-human': 'held',
  confirmed: 'held',
  contested: 'contested',
  'contested-by-human': 'contested',
  rejected: 'contested',
  'rejected-by-human': 'contested',
  withdrawn: 'withdrawn',
  retracted: 'withdrawn',
  abandoned: 'withdrawn',
};

const HUMAN_DECIDED_STATUSES = new Set([
  'contested',
  'contested-by-human',
  'rejected-by-human',
  'confirmed-by-human',
]);

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'being', 'but', 'by',
  'can', 'could', 'did', 'do', 'does', 'for', 'from', 'had', 'has', 'have',
  'here', 'how', 'if', 'in', 'into',
  'is', 'it', 'its', 'just', 'like', 'may', 'me', 'might', 'more', 'most',
  'my', 'no', 'not', 'now', 'of', 'on', 'one', 'only', 'or', 'other', 'our',
  'out', 'over', 'should', 'so', 'some', 'such', 'than', 'that', 'the',
  'their', 'them', 'then', 'there', 'these', 'they', 'this', 'those', 'through',
  'to', 'too', 'under', 'up', 'very', 'was', 'we', 'were', 'what', 'when',
  'where', 'which', 'while', 'who', 'whom', 'why', 'will', 'with', 'would',
  'you', 'your', 'yours',
]);

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function naturalSort(a, b) {
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

export function normalizeAgentId(agent) {
  if (typeof agent !== 'string') return null;
  const cleaned = agent.trim().toLowerCase();
  if (cleaned === 'claude-code') return 'claude';
  return AGENT_IDS.includes(cleaned) ? cleaned : null;
}

export function normalizeMemoryKind(rawKind) {
  if (typeof rawKind !== 'string') return null;
  const cleaned = rawKind.trim().toLowerCase();
  const bucket = KIND_TO_BUCKET[cleaned];
  return bucket ? BUCKET_TO_KIND[bucket] : null;
}

export function normalizeMemoryStatus(rawStatus, fallback = 'held') {
  if (rawStatus === undefined || rawStatus === null || rawStatus === '') return fallback;
  if (typeof rawStatus !== 'string') return null;
  const mapped = STATUS_MAP[rawStatus.trim().toLowerCase()];
  return mapped || null;
}

function normalizeAbout(rawAbout, kind) {
  if (rawAbout === undefined || rawAbout === null || rawAbout === '') {
    return kind === 'understanding' ? 'you' : 'work';
  }
  if (typeof rawAbout !== 'string') {
    throw httpError(400, 'About must be "you" or "work".');
  }
  const cleaned = rawAbout.trim().toLowerCase();
  if (cleaned === 'you' || cleaned === 'person' || cleaned === 'reader') return 'you';
  if (cleaned === 'work' || cleaned === 'books' || cleaned === 'writing') return 'work';
  throw httpError(400, 'About must be "you" or "work".');
}

/** What agents keep about you is one list, whichever of them you said it to: `{ goes, stays }` (about-you.mjs). */
export const listAboutYou = async (archiveDir) => aboutYou(await listAgentMemory(archiveDir, { includeWithdrawn: false }));
/** The other entries about you with the very same words: forgotten together, or one of them would come up again. */
export const sameAboutYou = async (archiveDir, entry) => (entry?.about !== 'you' ? [] : (await listAgentMemory(archiveDir, { includeWithdrawn: false })).filter((e) => e.about === 'you' && e.id !== entry.id && sameWords(e.claim, entry.claim)));

function bucketForKind(kind) {
  return KIND_TO_BUCKET[kind] || 'understanding';
}

function validateSure(rawSure, rawConfidence, fallback = 0.6) {
  const value = rawSure !== undefined ? rawSure : rawConfidence;
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    throw httpError(400, 'Sure (confidence) must be a number between 0 and 1.');
  }
  return Math.round(value * 1000) / 1000;
}

function normalizeEvidence(rawEvidence) {
  if (rawEvidence === undefined || rawEvidence === null) return [];
  if (!Array.isArray(rawEvidence)) {
    throw httpError(400, 'Evidence must be an array.');
  }
  const out = [];
  for (const item of rawEvidence) {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (trimmed) out.push({ ref: trimmed, quote: '', note: trimmed, for: true, weight: 1 });
      continue;
    }
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw httpError(400, 'Each evidence item must be an object or reference string.');
    }
    const ref = resolveAnchorRef(item);
    const quote = typeof item.quote === 'string' ? item.quote : '';
    const rawNote = typeof item.note === 'string' ? item.note.trim() : '';
    const note = rawNote || quote || ref;
    let isFor = true;
    if (typeof item.for === 'boolean') {
      isFor = item.for;
    } else if (item.weight === -1) {
      isFor = false;
    }
    if (!ref && !quote.trim() && !rawNote) continue;
    out.push({
      ref,
      ...(typeof item.workId === 'string' && item.workId.trim() ? { workId: item.workId.trim() } : {}),
      ...(typeof item.textId === 'string' && item.textId.trim() ? { textId: item.textId.trim() } : {}),
      ...(typeof item.manuscriptId === 'string' && item.manuscriptId.trim() ? { manuscriptId: item.manuscriptId.trim() } : {}),
      ...(typeof item.title === 'string' && item.title.trim() ? { title: item.title.trim() } : {}),
      quote,
      note,
      for: isFor,
      weight: isFor ? 1 : -1,
    });
  }
  return out;
}

function normalizeSources(rawSources) {
  if (rawSources === undefined || rawSources === null) return [];
  if (!Array.isArray(rawSources)) {
    throw httpError(400, 'Sources must be an array.');
  }
  const out = [];
  for (const s of rawSources) {
    if (typeof s === 'string') {
      const trimmed = s.trim();
      if (trimmed) out.push({ title: trimmed });
      continue;
    }
    if (!s || typeof s !== 'object' || Array.isArray(s)) {
      throw httpError(400, 'Each source must be an object or string.');
    }
    const title = typeof s.title === 'string' ? s.title.trim() : '';
    const ref = resolveAnchorRef(s);
    if (!title && !ref) continue;
    out.push({
      title: title || ref,
      ...(typeof s.author === 'string' && s.author.trim() ? { author: s.author.trim() } : {}),
      ...(s.year != null && s.year !== '' ? { year: s.year } : {}),
      ...(ref ? { ref } : {}),
      ...(typeof s.workId === 'string' && s.workId.trim() ? { workId: s.workId.trim() } : {}),
      ...(typeof s.textId === 'string' && s.textId.trim() ? { textId: s.textId.trim() } : {}),
      ...(typeof s.manuscriptId === 'string' && s.manuscriptId.trim() ? { manuscriptId: s.manuscriptId.trim() } : {}),
    });
  }
  return out;
}

function normalizeStringArray(raw, label) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw httpError(400, `${label} must be an array of strings.`);
  }
  return raw.map((x) => String(x || '').trim()).filter(Boolean);
}

function parseJsonlEntries(raw) {
  const lines = String(raw || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => line.trim().length > 0);
  const rows = [];
  for (const line of lines) {
    try {
      const obj = JSON.parse(line);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        rows.push({ raw: line, obj });
      } else {
        rows.push({ raw: line, obj: null });
      }
    } catch {
      rows.push({ raw: line, obj: null });
    }
  }
  return rows;
}

async function readJsonlRows(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return parseJsonlEntries(raw);
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
}

async function writeJsonlRows(filePath, rows) {
  await ensureDir(path.dirname(filePath));
  if (rows.length === 0) {
    await atomicWriteFile(filePath, '', 'utf8');
    return;
  }
  const text = rows.map((r) => (r.obj ? JSON.stringify(r.obj) : r.raw)).join('\n') + '\n';
  await atomicWriteFile(filePath, text, 'utf8');
}

async function listAgentJsonlFiles(archiveDir, agentId) {
  const agentDir = safeResolve(archiveDir, 'memory', 'agents', agentId);
  let dirents;
  try {
    dirents = await fs.readdir(agentDir, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
  const siblingNames = dirents.filter((d) => d.isFile()).map((d) => d.name);
  return dirents
    .filter(
      (d) =>
        d.isFile() &&
        d.name.toLowerCase().endsWith('.jsonl') &&
        !isSyncTempFile(d.name) &&
        parseConflictFilename(d.name, siblingNames, { allowAmbiguous: true }) === null
    )
    .map((d) => d.name)
    .sort(naturalSort)
    .map((name) => safeResolve(agentDir, name));
}

function inferBucketFromEntryAndFile(entry, filePath) {
  const raw = String(entry?.kind || '').toLowerCase();
  if (raw === 'understanding') return 'understanding';
  if (raw === 'interpretation' || raw === 'interpretations') return 'interpretations';
  if (raw === 'hypothesis' || raw === 'hypotheses') return 'hypotheses';
  if (raw === 'research') return 'research';

  const base = path.basename(filePath, '.jsonl').toLowerCase();
  if (base.includes('interpret')) return 'interpretations';
  if (base.includes('hypothes')) return 'hypotheses';
  if (base.includes('research')) return 'research';
  return 'understanding';
}

function synthesizeId(agentId, bucket, bucketIdx) {
  const kind = BUCKET_TO_KIND[bucket] || 'understanding';
  const prefix = AGENT_PREFIX[agentId] || agentId.slice(0, 2);
  const kindChar = KIND_CHAR[kind] || 'u';
  return `${prefix}-${kindChar}-${String(bucketIdx + 1).padStart(2, '0')}`;
}

function hydrateEvidenceItem(ev) {
  if (!ev || typeof ev !== 'object') return null;
  const isFor = typeof ev.for === 'boolean' ? ev.for : ev.weight !== -1;
  const quote = typeof ev.quote === 'string' ? ev.quote : '';
  const rawNote = typeof ev.note === 'string' ? ev.note : '';
  const ref = resolveAnchorRef(ev);
  return {
    ref,
    ...(typeof ev.workId === 'string' && ev.workId.trim() ? { workId: ev.workId.trim() } : {}),
    ...(typeof ev.textId === 'string' && ev.textId.trim() ? { textId: ev.textId.trim() } : {}),
    ...(typeof ev.manuscriptId === 'string' && ev.manuscriptId.trim() ? { manuscriptId: ev.manuscriptId.trim() } : {}),
    ...(typeof ev.title === 'string' && ev.title.trim() ? { title: ev.title.trim() } : {}),
    quote,
    note: rawNote || quote || ref,
    for: isFor,
    weight: isFor ? 1 : -1,
  };
}

const isRecord = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const listOf = (x) => (Array.isArray(x) ? x : x == null || x === '' ? [] : [x]);
/** The steps of an entry as its line has them. They stand under one name or the other. */
const stepsOf = (rawEntry) => (listOf(rawEntry.history).length ? listOf(rawEntry.history) : listOf(rawEntry.revisions));

/** What a step was made from is for a sync alone. */
const asShown = ({ madeFrom, ...step }) => step;

function hydrateHistory(rawEntry, fallbackSure) {
  return stepsOf(rawEntry)
    .filter(isRecord)
    .map((h) => {
      const sure = typeof h.sure === 'number' && Number.isFinite(h.sure)
        ? h.sure
        : (typeof h.confidence === 'number' && Number.isFinite(h.confidence) ? h.confidence : fallbackSure);
      return {
        ...asShown(h),
        date: typeof h.date === 'string' && h.date ? h.date : (rawEntry.updated || rawEntry.date || rawEntry.created || todayIso()),
        sure,
        confidence: sure,
        note: typeof h.note === 'string' ? h.note : '',
      };
    });
}

/**
 * `history` and `revisions` of an entry with one more step. The ones before stay as they were written, by the app, an agent
 * or a person, and so do two lists that say different things. The new one says what it was made from (`madeFrom`, a print of the
 * whole line): by that a sync knows which of two copies came after the other. Only the file has it.
 */
function withStep(rawEntry, kind, said) {
  const step = { ...said, madeFrom: linePrint(rawEntry) };
  const steps = stepsOf(rawEntry);
  const others = listOf(rawEntry.revisions);
  const history = [...steps, step];
  if (others.length && JSON.stringify(others) !== JSON.stringify(steps)) return { history, revisions: [...others, step] };
  return { history, ...(rawEntry.revisions != null || kind !== 'hypothesis' ? { revisions: history } : {}) };
}

function hydrateReply(rawEntry) {
  const humanStance = typeof rawEntry.human?.stance === 'string' && rawEntry.human.stance
    ? rawEntry.human.stance
    : null;
  if (rawEntry.reply && typeof rawEntry.reply === 'object' && typeof rawEntry.reply.text === 'string') {
    const stance = typeof rawEntry.reply.stance === 'string' && rawEntry.reply.stance
      ? rawEntry.reply.stance
      : humanStance;
    return {
      text: rawEntry.reply.text,
      date: typeof rawEntry.reply.date === 'string' && rawEntry.reply.date ? rawEntry.reply.date : todayIso(),
      ...(stance ? { stance } : {}),
    };
  }
  if (rawEntry.human && typeof rawEntry.human === 'object' && typeof rawEntry.human.text === 'string') {
    return {
      text: rawEntry.human.text,
      date: typeof rawEntry.human.date === 'string' && rawEntry.human.date ? rawEntry.human.date : todayIso(),
      ...(humanStance ? { stance: humanStance } : {}),
    };
  }
  return null;
}

// A list in a file that was written by hand or by an agent may hold a `null`, or be a single text. This is how it is
// shown; what is written back is taken from the line itself (rawEntry).
const given = (list) => (Array.isArray(list) ? list : [list]).filter((x) => x != null);
const sourcesOf = (list) => given(list).filter((s) => s !== '' && !Array.isArray(s)).map((s) => (typeof s === 'object' ? s : { title: String(s) }));

function hydrateEntry(agentId, rawEntry, bucket, resolvedId) {
  const kind = normalizeMemoryKind(rawEntry.kind) || BUCKET_TO_KIND[bucket] || 'understanding';
  const sure = typeof rawEntry.sure === 'number' && Number.isFinite(rawEntry.sure)
    ? rawEntry.sure
    : (typeof rawEntry.confidence === 'number' && Number.isFinite(rawEntry.confidence) ? rawEntry.confidence : 0.6);
  const rawStatus = typeof rawEntry.status === 'string' && rawEntry.status ? rawEntry.status : 'held';
  const normalizedStatus = normalizeMemoryStatus(rawStatus, 'held') || 'held';
  const about = rawEntry.about === 'you' || rawEntry.about === 'work'
    ? rawEntry.about
    : (kind === 'understanding' ? 'you' : 'work');
  const claim = (typeof rawEntry.claim === 'string' && rawEntry.claim.trim())
    || (typeof rawEntry.title === 'string' && rawEntry.title.trim())
    || (typeof rawEntry.question === 'string' && rawEntry.question.trim())
    || (typeof rawEntry.text === 'string' && rawEntry.text.trim())
    || (typeof rawEntry.summary === 'string' && rawEntry.summary.trim())
    || '';
  const evidence = Array.isArray(rawEntry.evidence)
    ? rawEntry.evidence.map(hydrateEvidenceItem).filter(Boolean)
    : [];
  const history = hydrateHistory(rawEntry, sure);
  const reply = hydrateReply(rawEntry);
  const replies = Array.isArray(rawEntry.replies)
    ? given(rawEntry.replies)
    : (reply ? [{ text: reply.text, date: reply.date }] : []);

  return {
    ...rawEntry,
    id: resolvedId,
    agent: agentId,
    kind,
    claim,
    about,
    sure,
    confidence: sure,
    evidence,
    history,
    revisions: Array.isArray(rawEntry.revisions) ? given(rawEntry.revisions).map((h) => (isRecord(h) ? asShown(h) : h)) : history,
    ...(rawEntry.sources !== undefined && { sources: sourcesOf(rawEntry.sources) }),
    ...(rawEntry.findings !== undefined && { findings: given(rawEntry.findings) }),
    status: normalizedStatus,
    rawStatus,
    reply,
    replies,
    updated: rawEntry.updated || rawEntry.date || rawEntry.created || todayIso(),
  };
}

function isContestedOrRejected(rawEntry) {
  const st = String(rawEntry?.status || '').toLowerCase();
  if (st === 'contested' || st === 'contested-by-human' || st === 'rejected-by-human') return true;
  const hStance = String(rawEntry?.human?.stance || '').toLowerCase();
  if (hStance === 'contested' || hStance === 'rejected') return true;
  return false;
}

function isHumanDecided(rawEntry) {
  const st = String(rawEntry?.status || '').toLowerCase();
  if (HUMAN_DECIDED_STATUSES.has(st)) return true;
  const prevSt = String(rawEntry?.statusBeforeWithdraw || '').toLowerCase();
  if (prevSt === 'confirmed-by-human' || prevSt === 'rejected-by-human') return true;
  const stance = String(rawEntry?.human?.stance || '').toLowerCase();
  if (stance === 'contested' || stance === 'confirmed' || stance === 'rejected') return true;
  if (rawEntry?.reply && typeof rawEntry.reply.text === 'string' && rawEntry.reply.text.length > 0) return true;
  if (rawEntry?.human && typeof rawEntry.human.text === 'string' && rawEntry.human.text.length > 0) return true;
  return false;
}

/**
 * Scan every entry for an agent matching archive.mjs's exact bucket indexing so
 * hand-written entries without an explicit `id` get the exact same unique synthetic ID
 * as loadArchive(), never duplicating an existing explicit ID or reusing a trashed ID.
 */
async function scanAgentEntries(archiveDir, agentId) {
  const files = await listAgentJsonlFiles(archiveDir, agentId);
  const fileData = [];
  const usedIds = new Set();

  for (const filePath of files) {
    const rows = await readJsonlRows(filePath);
    fileData.push({ filePath, rows });
    for (const row of rows) {
      if (row.obj && typeof row.obj.id === 'string' && row.obj.id.trim()) {
        usedIds.add(row.obj.id.trim());
      }
    }
  }

  // Also avoid assigning synthetic IDs that belong to previously deleted entries in trash.
  const trashDir = safeResolve(archiveDir, 'trash', 'agent-memory');
  const trashFiles = await fs.readdir(trashDir).catch(() => []);
  const prefix = AGENT_PREFIX[agentId] || agentId.slice(0, 2);
  const trashIdRe = new RegExp(`-(${prefix}-[uihr]-\\d+)\\.json$`);
  for (const f of trashFiles) {
    const m = trashIdRe.exec(f);
    if (m) usedIds.add(m[1]);
  }

  const bucketCounts = { understanding: 0, interpretations: 0, hypotheses: 0, research: 0 };
  const results = [];

  for (const { filePath, rows } of fileData) {
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      if (!row.obj) continue;
      const bucket = inferBucketFromEntryAndFile(row.obj, filePath);
      const bucketIdx = bucketCounts[bucket] || 0;
      bucketCounts[bucket] = bucketIdx + 1;
      let resolvedId = (typeof row.obj.id === 'string' && row.obj.id.trim())
        ? row.obj.id.trim()
        : '';
      if (!resolvedId) {
        let candidateIdx = bucketIdx;
        resolvedId = synthesizeId(agentId, bucket, candidateIdx);
        while (usedIds.has(resolvedId)) {
          candidateIdx += 1;
          resolvedId = synthesizeId(agentId, bucket, candidateIdx);
        }
        usedIds.add(resolvedId);
      }
      results.push({
        agent: agentId,
        filePath,
        rows,
        index,
        bucket,
        rawEntry: row.obj,
        id: resolvedId,
        entry: hydrateEntry(agentId, row.obj, bucket, resolvedId),
      });
    }
  }
  return results;
}

/**
 * Materialize explicit `id` fields onto any hand-written id-less (or empty/null id) rows
 * for `agentId` so subsequent deletes or edits never shift another entry's ID or detach an exclusion.
 */
async function materializeMissingIds(archiveDir, agentId) {
  const scanned = await scanAgentEntries(archiveDir, agentId);
  const dirtyFiles = new Map();
  for (const item of scanned) {
    const hasExplicitId = typeof item.rawEntry.id === 'string' && item.rawEntry.id.trim().length > 0;
    if (!hasExplicitId) {
      const updated = { ...item.rawEntry, id: item.id };
      item.rows[item.index] = { raw: JSON.stringify(updated), obj: updated };
      dirtyFiles.set(item.filePath, item.rows);
    }
  }
  for (const [filePath, rows] of dirtyFiles.entries()) {
    await writeJsonlRows(filePath, rows);
  }
}

async function locateEntry(archiveDir, id) {
  if (typeof id !== 'string' || !id.trim()) return null;
  const wanted = id.trim();
  for (const agentId of AGENT_IDS) {
    const scanned = await scanAgentEntries(archiveDir, agentId);
    const hit = scanned.find((x) => x.id === wanted);
    if (hit) return hit;
  }
  return null;
}

async function nextMonotonicMemoryId(archiveDir, agentId, kind) {
  const prefix = `${AGENT_PREFIX[agentId]}-${KIND_CHAR[kind]}-`;
  const counterPath = safeResolve(archiveDir, 'memory', 'agents', '.counters.json');
  const counters = (await readJsonIfExists(counterPath, {})) || {};
  let maxNum = Number.isInteger(counters[prefix]) ? counters[prefix] : 0;
  const seen = new Set();

  // Scan active entries.
  const scanned = await scanAgentEntries(archiveDir, agentId);
  for (const item of scanned) {
    seen.add(item.id);
    if (item.id.startsWith(prefix)) {
      const tail = item.id.slice(prefix.length);
      if (/^\d+$/.test(tail)) {
        const n = Number(tail);
        if (n > maxNum) maxNum = n;
      }
    }
  }

  // Also scan trash/agent-memory so deleted IDs are never reused even if .counters.json was removed.
  const trashDir = safeResolve(archiveDir, 'trash', 'agent-memory');
  const trashFiles = await fs.readdir(trashDir).catch(() => []);
  const re = new RegExp(`-${prefix.replace('-', '\\-')}(\\d+)\\.json$`);
  for (const f of trashFiles) {
    const m = re.exec(f);
    if (m) {
      const n = Number(m[1]);
      if (n > maxNum) maxNum = n;
    }
  }

  let next = maxNum + 1;
  let candidate = `${prefix}${String(next).padStart(2, '0')}`;
  while (seen.has(candidate)) {
    next += 1;
    candidate = `${prefix}${String(next).padStart(2, '0')}`;
  }

  counters[prefix] = next;
  await atomicWriteJson(counterPath, counters);
  return candidate;
}

/**
 * List agent memory entries. Never reads personal memory (memory/yours).
 */
export async function listAgentMemory(archiveDir, filters = {}) {
  const wantedAgent = filters.agent ? normalizeAgentId(filters.agent) : null;
  if (filters.agent && !wantedAgent) {
    throw httpError(400, 'Invalid agent. Expected claude, codex, or antigravity.');
  }
  const wantedKind = filters.kind ? normalizeMemoryKind(filters.kind) : null;
  if (filters.kind && !wantedKind) {
    throw httpError(400, 'Invalid memory kind. Expected understanding, interpretation, hypothesis, or research.');
  }
  const wantedAbout = filters.about ? normalizeAbout(filters.about, 'understanding') : null;
  const includeWithdrawn = filters.includeWithdrawn !== false && filters.includeRetracted !== false;
  const wantedStatus = filters.status ? normalizeMemoryStatus(filters.status, null) : null;
  if (filters.status && !wantedStatus) {
    throw httpError(400, 'Invalid status. Expected held, contested, or withdrawn.');
  }

  const agents = wantedAgent ? [wantedAgent] : AGENT_IDS;
  const entries = [];

  for (const agentId of agents) {
    const scanned = await scanAgentEntries(archiveDir, agentId);
    for (const { entry } of scanned) {
      if (wantedKind && entry.kind !== wantedKind) continue;
      if (wantedAbout && entry.about !== wantedAbout) continue;
      if (!includeWithdrawn && entry.status === 'withdrawn') continue;
      if (wantedStatus && entry.status !== wantedStatus) continue;
      entries.push(entry);
    }
  }

  return entries;
}

export async function getMemoryEntry(archiveDir, id) {
  const found = await locateEntry(archiveDir, id);
  return found ? found.entry : null;
}

/**
 * Add a new entry to an agent's own memory.
 * Stored atomically under <archive>/memory/agents/<agent>/<bucket>.jsonl with cross-process locking.
 * stands: a note for the work that was held against its passage (place.mjs).
 */
export async function addMemoryEntry(archiveDir, rawAgent, input, { stands = false } = {}) {
  const agent = normalizeAgentId(rawAgent);
  if (!agent) {
    throw httpError(400, 'Invalid agent. Expected claude, codex, or antigravity.');
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw httpError(400, 'Memory entry must be a JSON object.');
  }

  const about = normalizeAbout(input.about, null); // the work, when nothing is said
  const inferredKind = input.kind
    ? normalizeMemoryKind(input.kind)
    : (about === 'you' ? 'understanding' : 'hypothesis');
  if (!inferredKind) {
    throw httpError(400, 'Invalid memory kind. Expected understanding, interpretation, hypothesis, or research.');
  }

  const sure = validateSure(input.sure, input.confidence, 0.6);
  const evidence = normalizeEvidence(input.evidence);
  const today = todayIso();
  const threadId = typeof input.threadId === 'string' && input.threadId.trim() ? input.threadId.trim() : undefined;
  const initNote = typeof input.note === 'string' && input.note.trim() ? input.note.trim() : 'First recorded.';

  const rawClaim = (typeof input.claim === 'string' && input.claim.trim())
    || (typeof input.title === 'string' && input.title.trim())
    || (typeof input.question === 'string' && input.question.trim())
    || (typeof input.text === 'string' && input.text.trim())
    || (typeof input.summary === 'string' && input.summary.trim())
    || '';

  if (!rawClaim) {
    throw httpError(400, 'Memory entry requires a claim.');
  }

  const history = [{ date: today, sure, confidence: sure, note: initNote }];
  const shared = {
    agent,
    kind: inferredKind,
    claim: rawClaim,
    about,
    sure,
    confidence: sure,
    evidence,
    history,
    revisions: history,
    status: 'held',
    reply: null,
    replies: [],
    created: today,
    date: today,
    updated: today,
    ...(threadId ? { threadId } : {}),
    ...(about === 'you' ? { at: input.at || new Date().toISOString() } : {}), // when you said it: of two that differ the later one counts
    ...(about === 'you' && typeof input.asked === 'boolean' ? { asked: input.asked } : {}),
    ...(about === 'you' && typeof input.of === 'string' ? { of: input.of } : {}), // the draft or the note it is said of
    ...(about !== 'you' && stands ? { stands: true } : {}),
  };

  let recordBase;
  if (inferredKind === 'understanding') {
    const title = typeof input.title === 'string' && input.title.trim() ? input.title.trim() : rawClaim;
    const text = typeof input.text === 'string' && input.text.trim() ? input.text.trim() : rawClaim;
    recordBase = { ...shared, title, text };
  } else if (inferredKind === 'interpretation') {
    const title = typeof input.title === 'string' && input.title.trim() ? input.title.trim() : rawClaim;
    const text = typeof input.text === 'string' && input.text.trim() ? input.text.trim() : rawClaim;
    const target = typeof input.target === 'string' && input.target.trim()
      ? input.target.trim()
      : (evidence[0]?.ref || '');
    recordBase = { ...shared, target, title, text };
  } else if (inferredKind === 'hypothesis') {
    recordBase = { ...shared, title: rawClaim };
  } else {
    const question = typeof input.question === 'string' && input.question.trim() ? input.question.trim() : rawClaim;
    const summary = typeof input.summary === 'string' && input.summary.trim()
      ? input.summary.trim()
      : (typeof input.text === 'string' && input.text.trim() ? input.text.trim() : rawClaim);
    recordBase = {
      ...shared,
      question,
      summary,
      findings: normalizeStringArray(input.findings, 'findings'),
      sources: normalizeSources(input.sources),
    };
  }

  return withArchiveLock(archiveDir, 'agent-memory', async () => {
    await materializeMissingIds(archiveDir, agent);
    const id = await nextMonotonicMemoryId(archiveDir, agent, inferredKind);
    const entry = { id, ...recordBase };
    const bucket = bucketForKind(inferredKind);
    const filePath = safeResolve(archiveDir, 'memory', 'agents', agent, `${bucket}.jsonl`);
    const rows = await readJsonlRows(filePath);
    rows.push({ raw: JSON.stringify(entry), obj: entry });
    await writeJsonlRows(filePath, rows);
    return hydrateEntry(agent, entry, bucket, id);
  });
}

/** The entry as it stands in its file once it is taken back, with the step that says so. */
function takenBack(found, by, note) {
  const { rawEntry: raw, entry } = found, today = todayIso();
  const status = String(raw.status || '').toLowerCase();
  const before = raw.statusBeforeWithdraw || (status === 'confirmed-by-human' || status === 'rejected-by-human' ? status : undefined);
  return {
    ...raw, id: found.id, agent: found.agent, status: 'withdrawn',
    ...(before ? { statusBeforeWithdraw: before } : {}),
    sure: 0, confidence: 0, updated: today, withdrawnAt: today, withdrawnReason: note,
    ...withStep(raw, entry.kind, { date: today, sure: 0, confidence: 0, note, action: 'withdrawn', ...(by !== found.agent ? { by } : {}) }),
  };
}
async function writeBack(found, next) {
  found.rows[found.index] = { raw: JSON.stringify(next), obj: next };
  await writeJsonlRows(found.filePath, found.rows);
}

/** You said it again: the entry has the day of that now, whichever agent keeps it. */
export async function saidAgain(archiveDir, id, at) {
  return withArchiveLock(archiveDir, 'agent-memory', async () => {
    const found = await locateEntry(archiveDir, id);
    if (!found || !(String(at) > String(found.rawEntry.at || ''))) return;
    const { rawEntry: raw, entry } = found, today = todayIso();
    await writeBack(found, { ...raw, id: found.id, agent: found.agent, at, updated: today, ...withStep(raw, entry.kind, { date: today, sure: entry.sure, confidence: entry.sure, note: 'You said it again.' }) });
  });
}

/**
 * Revise an agent's own memory entry.
 * - Only the owning agent may revise its entry.
 * - An agent can never overturn a person's contest, rejection, or confirmation.
 * - Preserves existing on-disk status and confidence history without lossy rewriting.
 * byAgent: what is about you is not written over. What you say later is an entry of its own.
 */
export async function reviseMemoryEntry(archiveDir, rawAgent, id, patch, { byAgent = false, stands = false } = {}) {
  const agent = normalizeAgentId(rawAgent);
  if (!agent) {
    throw httpError(400, 'Invalid agent. Expected claude, codex, or antigravity.');
  }
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw httpError(400, 'Revision patch must be a JSON object.');
  }

  return withArchiveLock(archiveDir, 'agent-memory', async () => {
    const foundInitial = await locateEntry(archiveDir, id);
    if (!foundInitial) {
      throw httpError(404, 'Memory entry not found.');
    }
    await materializeMissingIds(archiveDir, foundInitial.agent);
    const found = await locateEntry(archiveDir, id);
    if (found.agent !== agent) {
      throw httpError(403, `Agent ${agent} cannot revise an entry owned by ${found.agent}.`);
    }

    const raw = found.rawEntry;
    const prevHydrated = found.entry;

    if (byAgent && prevHydrated.about === 'you') {
      throw httpError(403, 'What is about the reader is not revised. When they say something else, it is a new entry.');
    }

    // It would stay withdrawn, while the agent believes that it keeps this.
    if (prevHydrated.status === 'withdrawn') {
      throw httpError(403, 'This entry was withdrawn. Add what is so as a new entry.');
    }

    if (isContestedOrRejected(raw)) {
      throw httpError(
        403,
        'An agent cannot revise or overturn a contested entry; withdraw it or wait for the reader to restore it.'
      );
    }

    const ALLOWED_CONFIRMED_PATCH_KEYS = new Set(['sure', 'confidence', 'note']);
    const mutatesCoreContent = Object.keys(patch).some(
      (k) => patch[k] !== undefined && !ALLOWED_CONFIRMED_PATCH_KEYS.has(k)
    );

    if (isHumanDecided(raw) && mutatesCoreContent) {
      throw httpError(
        403,
        'An agent cannot rewrite a claim, findings, sources, or verdict that the reader has already decided; add a new entry instead.'
      );
    }

    if (patch.status !== undefined) {
      const requestedStatus = normalizeMemoryStatus(patch.status, null);
      if (!requestedStatus) {
        throw httpError(400, `Invalid status "${patch.status}". Expected held or withdrawn.`);
      }
      if (isHumanDecided(raw) && requestedStatus !== 'withdrawn') {
        throw httpError(403, 'An agent cannot overwrite the reader\'s verdict on this entry.');
      }
    }

    // Start from the raw on-disk record so legacy statuses and history fields are preserved.
    const next = { ...raw, id: found.id, agent };
    if (stands) next.stands = true;
    else if (patch.claim || patch.title || patch.text || patch.evidence) delete next.stands;
    const today = todayIso();
    const revisionNote = typeof patch.note === 'string' && patch.note.trim()
      ? patch.note.trim()
      : 'Revised entry.';

    let nextSure = prevHydrated.sure;
    if (patch.sure !== undefined || patch.confidence !== undefined) {
      nextSure = validateSure(patch.sure, patch.confidence, prevHydrated.sure);
      next.sure = nextSure;
      next.confidence = nextSure;
    }

    if (patch.about) { // nothing said, and it stays what it was
      next.about = normalizeAbout(patch.about, prevHydrated.kind);
    }

    if (patch.evidence !== undefined) {
      const normalizedEv = normalizeEvidence(patch.evidence);
      const existingEv = Array.isArray(raw.evidence)
        ? raw.evidence.map(hydrateEvidenceItem).filter(Boolean)
        : [];
      next.evidence = patch.replaceEvidence === true
        ? normalizedEv
        : [...existingEv, ...normalizedEv];
    }

    if (patch.status !== undefined && !isHumanDecided(raw)) {
      next.status = normalizeMemoryStatus(patch.status, raw.status || 'held');
    }

    if (typeof patch.claim === 'string' && patch.claim.trim()) {
      next.claim = patch.claim.trim();
      if (prevHydrated.kind === 'understanding' || prevHydrated.kind === 'interpretation') {
        if (!patch.title) next.title = next.claim;
        if (!patch.text) next.text = next.claim;
      } else if (prevHydrated.kind === 'hypothesis') {
        next.title = next.claim;
      }
    }

    if (typeof patch.title === 'string' && patch.title.trim()) {
      next.title = patch.title.trim();
      if (!patch.claim) next.claim = next.title;
    }
    if (typeof patch.text === 'string' && patch.text.trim()) {
      next.text = patch.text.trim();
      if (!patch.claim && !patch.title) next.claim = next.text;
    }
    if (prevHydrated.kind === 'interpretation' && patch.target !== undefined) {
      next.target = typeof patch.target === 'string' && patch.target.trim() ? patch.target.trim() : '';
    }
    if (prevHydrated.kind === 'research') {
      if (typeof patch.question === 'string' && patch.question.trim()) next.question = patch.question.trim();
      if (typeof patch.summary === 'string' && patch.summary.trim()) next.summary = patch.summary.trim();
      if (patch.findings !== undefined) next.findings = normalizeStringArray(patch.findings, 'findings');
      if (patch.sources !== undefined) next.sources = normalizeSources(patch.sources);
    }

    const historyItem = {
      date: today,
      sure: nextSure,
      confidence: nextSure,
      note: revisionNote,
      ...(prevHydrated.claim !== (next.claim || prevHydrated.claim) ? { previousClaim: prevHydrated.claim } : {}),
    };
    Object.assign(next, withStep(raw, prevHydrated.kind, historyItem));
    next.updated = today;

    found.rows[found.index] = { raw: JSON.stringify(next), obj: next };
    await writeJsonlRows(found.filePath, found.rows);
    return hydrateEntry(agent, next, found.bucket, found.id);
  });
}

/**
 * Withdraw / retract an agent's own memory entry, keeping an audit trail and any reader reply intact.
 * Only the owning agent may withdraw its own entry; what is about you, any of them that you tell to forget it.
 */
export async function retractMemoryEntry(archiveDir, rawAgent, id, reason = '') {
  const agent = normalizeAgentId(rawAgent);
  if (!agent) {
    throw httpError(400, 'Invalid agent. Expected claude, codex, or antigravity.');
  }

  return withArchiveLock(archiveDir, 'agent-memory', async () => {
    const foundInitial = await locateEntry(archiveDir, id);
    if (!foundInitial) {
      throw httpError(404, 'Memory entry not found.');
    }
    await materializeMissingIds(archiveDir, foundInitial.agent);
    const found = await locateEntry(archiveDir, id);
    if (found.agent !== agent && found.entry.about !== 'you') {
      throw httpError(403, `Agent ${agent} cannot withdraw an entry owned by ${found.agent}.`);
    }
    if (found.entry.about === 'you' && found.entry.status === 'withdrawn') return found.entry; // it is done, and for which reason stays there

    const next = takenBack(found, agent, typeof reason === 'string' && reason.trim() ? reason.trim() : 'Withdrawn by agent.');
    await writeBack(found, next);
    return hydrateEntry(found.agent, next, found.bucket, found.id);
  });
}

/**
 * Record the person's reply / contestation on an agent memory entry.
 * The person's words in `text` are kept strictly word for word, never edited or trimmed.
 * Prior replies are preserved in `replies[]` so no words written by the person are ever lost.
 */
export async function contestMemoryEntry(archiveDir, id, { text = '', status = 'contested', stance = null } = {}) {
  const rawStance = typeof stance === 'string' ? stance.trim().toLowerCase() : null;
  const canonicalStance = rawStance === 'right'
    ? 'confirmed'
    : (rawStance === 'not-so' ? 'contested' : rawStance);
  const replyStance = rawStance === 'right' || rawStance === 'not-so' ? rawStance : canonicalStance;
  const requested = canonicalStance || status || 'contested';
  const nextNormalized = normalizeMemoryStatus(requested, null);
  if (!nextNormalized || nextNormalized === 'withdrawn') {
    throw httpError(400, 'Status must be contested or held (or stance right/not-so/confirmed/contested/rejected).');
  }
  if (text !== null && text !== undefined && typeof text !== 'string') {
    throw httpError(400, 'Reply text must be a string.');
  }

  return withArchiveLock(archiveDir, 'agent-memory', async () => {
    const foundInitial = await locateEntry(archiveDir, id);
    if (!foundInitial) {
      throw httpError(404, 'Memory entry not found.');
    }
    await materializeMissingIds(archiveDir, foundInitial.agent);
    const found = await locateEntry(archiveDir, id);

    const raw = found.rawEntry;
    const prevHydrated = found.entry;
    const today = todayIso();
    const nowIso = new Date().toISOString();
    const hasReplyText = typeof text === 'string' && text.length > 0;

    const existingReplies = Array.isArray(raw.replies)
      ? raw.replies.slice()
      : (prevHydrated.reply ? [{ text: prevHydrated.reply.text, date: prevHydrated.reply.date }] : []);

    let reply = prevHydrated.reply;
    let nextReplies = existingReplies;
    if (hasReplyText) {
      reply = { text, date: today, ...(replyStance ? { stance: replyStance } : {}) };
      nextReplies = [...existingReplies, { text, date: today, at: nowIso, ...(replyStance ? { stance: replyStance } : {}) }];
    } else if (rawStance === 'right' || rawStance === 'not-so') {
      // Prior replies remain preserved verbatim on disk in replies[]; when a reader clears their
      // reply text via empty text on `not-so`, mark prior entries cleared so agents don't receive them.
      if (rawStance === 'not-so' && prevHydrated.reply?.text) {
        nextReplies = existingReplies.map((r) => (
          r && typeof r === 'object' ? { ...r, cleared: true, clearedAt: r.clearedAt || nowIso } : r
        ));
      }
      reply = {
        text: '',
        date: today,
        stance: rawStance,
      };
    }

    const storedStatus = canonicalStance === 'confirmed'
      ? 'confirmed-by-human'
      : canonicalStance === 'rejected'
        ? 'rejected-by-human'
        : nextNormalized;

    const note = hasReplyText
      ? (nextNormalized === 'contested' ? 'Contested by reader.' : 'Reader replied.')
      : (nextNormalized === 'contested' ? 'Marked contested by reader.' : 'Confirmed by reader.');

    const historyItem = {
      date: today,
      sure: prevHydrated.sure,
      confidence: prevHydrated.sure,
      note,
      by: 'you',
    };

    const next = {
      ...raw,
      id: found.id,
      agent: found.agent,
      status: storedStatus,
      updated: today,
      reply,
      replies: nextReplies,
      human: reply
        ? { date: reply.date, stance: canonicalStance || nextNormalized, text: reply.text }
        : (raw.human || { date: today, stance: canonicalStance || nextNormalized, text: '' }),
      ...withStep(raw, prevHydrated.kind, historyItem),
    };
    delete next.statusBeforeWithdraw;
    delete next.withdrawnAt;
    delete next.withdrawnReason;

    found.rows[found.index] = { raw: JSON.stringify(next), obj: next };
    await writeJsonlRows(found.filePath, found.rows);
    return hydrateEntry(found.agent, next, found.bucket, found.id);
  });
}

async function archiveReplyToTrash(archiveDir, entryId, agent, replyObj, allReplies) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const trashPath = safeResolve(
    archiveDir,
    'trash',
    'agent-memory-replies',
    `${stamp}-${agent}-${entryId}.json`
  );
  await atomicWriteJson(trashPath, {
    archivedAt: new Date().toISOString(),
    entryId,
    agent,
    reply: replyObj,
    replies: allReplies,
  });
  return trashPath;
}

/**
 * Restore a contested or withdrawn agent memory entry back to `held`.
 * If `clearReply: true` is passed, the person's prior reply words are copied into
 * archive trash and retained in `replies[]` before clearing the active `reply` field.
 */
async function restoreFromTrashUnlocked(archiveDir, id, note) {
  const cleanId = typeof id === 'string' ? id.trim() : '';
  if (!cleanId || /[\\/]/.test(cleanId) || cleanId.includes('..')) return null;

  const trashDir = safeResolve(archiveDir, 'trash', 'agent-memory');
  const files = await fs.readdir(trashDir).catch(() => []);
  const suffix = `-${cleanId}.json`;
  const matching = files.filter((f) => f.endsWith(suffix)).sort().reverse();
  for (const fname of matching) {
    const filePath = safeResolve(trashDir, fname);
    const snap = await readJsonIfExists(filePath, null);
    if (!snap || !snap.entry || snap.entry.id !== cleanId) continue;

    const agentId = normalizeAgentId(snap.entry.agent);
    if (!agentId) continue;
    const kind = normalizeMemoryKind(snap.entry.kind) || 'understanding';
    const bucket = bucketForKind(kind);
    const targetFile = safeResolve(archiveDir, 'memory', 'agents', agentId, `${bucket}.jsonl`);
    const rows = await readJsonlRows(targetFile);
    const today = todayIso();
    const restoredSure = typeof snap.entry.sure === 'number' ? snap.entry.sure : 0.6;
    const historyItem = {
      date: today,
      sure: restoredSure,
      confidence: restoredSure,
      note: typeof note === 'string' && note.trim() ? note.trim() : 'Restored from trash by reader.',
      action: 'restored',
      by: 'you',
    };
    const next = {
      ...snap.entry,
      id: cleanId,
      agent: agentId,
      status: typeof snap.entry.rawStatus === 'string' && snap.entry.rawStatus ? snap.entry.rawStatus : snap.entry.status,
      updated: today,
      ...withStep(snap.entry, kind, historyItem),
    };
    delete next.rawStatus;
    rows.push({ raw: JSON.stringify(next), obj: next });
    await writeJsonlRows(targetFile, rows);
    await fs.unlink(filePath).catch(() => {});
    return hydrateEntry(agentId, next, bucket, cleanId);
  }
  return null;
}

export async function restoreMemoryEntry(archiveDir, id, { clearReply = false, note = '' } = {}) {
  return withArchiveLock(archiveDir, 'agent-memory', async () => {
    const foundInitial = await locateEntry(archiveDir, id);
    if (!foundInitial) {
      const fromTrash = await restoreFromTrashUnlocked(archiveDir, id, note);
      if (fromTrash) return fromTrash;
      throw httpError(404, 'Memory entry not found.');
    }
    await materializeMissingIds(archiveDir, foundInitial.agent);
    const found = await locateEntry(archiveDir, id);

    const raw = found.rawEntry;
    const prevHydrated = found.entry;
    const today = todayIso();

    let restoredSure = prevHydrated.sure;
    const existingHistory = hydrateHistory(raw, prevHydrated.sure);
    if (restoredSure === 0) {
      for (let i = existingHistory.length - 1; i >= 0; i--) {
        if (typeof existingHistory[i].sure === 'number' && existingHistory[i].sure > 0) {
          restoredSure = existingHistory[i].sure;
          break;
        }
      }
      if (restoredSure === 0) restoredSure = 0.5;
    }

    const existingReplies = Array.isArray(raw.replies)
      ? raw.replies.slice()
      : (prevHydrated.reply ? [{ text: prevHydrated.reply.text, date: prevHydrated.reply.date }] : []);

    let replyTrashPath = null;
    if (clearReply && (prevHydrated.reply || existingReplies.length > 0)) {
      replyTrashPath = await archiveReplyToTrash(
        archiveDir,
        found.id,
        found.agent,
        prevHydrated.reply,
        existingReplies
      );
    }

    const historyItem = {
      date: today,
      sure: restoredSure,
      confidence: restoredSure,
      note: typeof note === 'string' && note.trim() ? note.trim() : 'Restored by reader.',
      action: 'restored',
      by: 'you',
    };

    const wasConfirmed = !clearReply && (
      String(raw.status || '').toLowerCase() === 'confirmed-by-human' ||
      String(raw.statusBeforeWithdraw || '').toLowerCase() === 'confirmed-by-human' ||
      String(raw.human?.stance || '').toLowerCase() === 'confirmed'
    );
    const wasWithdrawnRejection = !clearReply &&
      String(raw.status || '').toLowerCase() === 'withdrawn' &&
      String(raw.statusBeforeWithdraw || '').toLowerCase() === 'rejected-by-human';

    const restoredStatus = wasConfirmed
      ? 'confirmed-by-human'
      : (wasWithdrawnRejection ? 'rejected-by-human' : 'held');

    const clearedAtIso = new Date().toISOString();
    const nextReplies = clearReply
      ? existingReplies.map((r) => (
        r && typeof r === 'object' ? { ...r, cleared: true, clearedAt: r.clearedAt || clearedAtIso } : r
      ))
      : existingReplies;

    const next = {
      ...raw,
      id: found.id,
      agent: found.agent,
      status: restoredStatus,
      sure: restoredSure,
      confidence: restoredSure,
      updated: today,
      reply: clearReply ? null : prevHydrated.reply,
      replies: nextReplies,
      ...withStep(raw, prevHydrated.kind, historyItem),
    };
    delete next.statusBeforeWithdraw;
    if (clearReply) {
      delete next.human;
    } else if (wasConfirmed) {
      next.human = raw.human ? { ...raw.human, stance: 'confirmed' } : { date: today, stance: 'confirmed', text: '' };
    } else if (wasWithdrawnRejection) {
      // Undoing the agent's withdrawal keeps the person's rejection intact until an explicit second restore.
    } else if (raw.human && typeof raw.human === 'object') {
      const prevStance = String(raw.human.stance || '').toLowerCase();
      if (prevStance === 'contested' || prevStance === 'rejected') {
        next.human = { ...raw.human, stance: 'restored', restoredDate: today };
      }
    }
    delete next.withdrawnAt;
    delete next.withdrawnReason;

    await writeBack(found, next);
    const hydrated = hydrateEntry(found.agent, next, found.bucket, found.id);
    if (replyTrashPath) hydrated.replyTrashPath = replyTrashPath;
    return hydrated;
  });
}

/** What could not be taken out of its file was not removed, and must not count as removed. */
async function writeOrTakeBack(filePath, rows, trashed) {
  try {
    await writeJsonlRows(filePath, rows);
  } catch (err) {
    for (const p of trashed) await fs.unlink(p).catch(() => {});
    throw err;
  }
}

// The line goes there as it was written: it is the only copy, and what is brought back.
async function moveEntryToTrash(archiveDir, { entry: shown, rawEntry }) {
  const { id, agent, kind, sure, confidence, rawStatus } = shown;
  const { history, revisions } = rawEntry;
  const entry = { ...shown, ...rawEntry, history, revisions, id, agent, kind, sure, confidence, rawStatus };
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const trashPath = safeResolve(
    archiveDir,
    'trash',
    'agent-memory',
    `${stamp}-${entry.agent}-${entry.id}.json`
  );
  await atomicWriteJson(trashPath, {
    deletedAt: new Date().toISOString(),
    entry,
    was: linePrint(rawEntry), // so that a sync with another computer does not bring it back
  });
  return trashPath;
}

/**
 * Delete a single agent memory entry (moves a snapshot into archive trash before removing).
 */
export async function deleteMemoryEntry(archiveDir, id) {
  return withArchiveLock(archiveDir, 'agent-memory', async () => {
    const foundInitial = await locateEntry(archiveDir, id);
    if (!foundInitial) {
      throw httpError(404, 'Memory entry not found.');
    }
    await materializeMissingIds(archiveDir, foundInitial.agent);
    const found = await locateEntry(archiveDir, id);
    const trashPath = await moveEntryToTrash(archiveDir, found);
    found.rows.splice(found.index, 1);
    await writeOrTakeBack(found.filePath, found.rows, [trashPath]);
    return { ok: true, id: found.entry.id, agent: found.agent, trashPath };
  });
}

/**
 * Delete all memory entries for one agent or all agents (moved to archive trash).
 */
export async function clearAgentMemory(archiveDir, rawAgent = null) {
  const wantedAgent = rawAgent ? normalizeAgentId(rawAgent) : null;
  if (rawAgent && !wantedAgent) {
    throw httpError(400, 'Invalid agent. Expected claude, codex, or antigravity.');
  }

  return withArchiveLock(archiveDir, 'agent-memory', async () => {
    const agents = wantedAgent ? [wantedAgent] : AGENT_IDS;
    let deletedCount = 0;
    const deletedIds = [];

    for (const agentId of agents) {
      const scanned = await scanAgentEntries(archiveDir, agentId);
      for (const filePath of new Set(scanned.map((item) => item.filePath))) {
        const items = scanned.filter((item) => item.filePath === filePath);
        const trashed = [];
        for (const item of items) trashed.push(await moveEntryToTrash(archiveDir, item));
        await writeOrTakeBack(filePath, items[0].rows.filter((r) => !r.obj), trashed);
        deletedCount += items.length;
        deletedIds.push(...items.map((item) => item.id));
      }
    }

    return { ok: true, deletedCount, deletedIds };
  });
}

function tokenize(text) {
  const words = String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .match(/[a-z0-9]{3,}/g);
  if (!words) return new Set();
  const out = new Set();
  for (const w of words) {
    if (!STOPWORDS.has(w)) out.add(w);
  }
  return out;
}

function entryTextForSearch(entry) {
  const bits = [
    entry.claim,
    entry.title,
    entry.text,
    entry.question,
    entry.summary,
    ...(Array.isArray(entry.findings) ? entry.findings : []),
    ...(Array.isArray(entry.evidence) ? entry.evidence.map((e) => `${e.ref || ''} ${e.quote || ''} ${e.note || ''}`) : []),
    ...(entry.reply?.text ? [entry.reply.text] : []),
  ];
  return bits.filter(Boolean).join(' ');
}

function collectEntryRefs(entry) {
  const refs = new Set();
  if (typeof entry.target === 'string' && entry.target) refs.add(entry.target);
  if (Array.isArray(entry.evidence)) {
    for (const e of entry.evidence) {
      if (e && typeof e.ref === 'string' && e.ref) refs.add(e.ref);
    }
  }
  if (Array.isArray(entry.sources)) {
    for (const s of entry.sources) {
      if (s && typeof s.ref === 'string' && s.ref) refs.add(s.ref);
    }
  }
  return refs;
}

function refMatches(entryRef, wantedRef) {
  if (!entryRef || !wantedRef) return false;
  if (entryRef === wantedRef) return true;
  if (entryRef.startsWith(`${wantedRef}:`) || entryRef.startsWith(`${wantedRef}/`)) return true;
  if (wantedRef.startsWith(`${entryRef}:`) || wantedRef.startsWith(`${entryRef}/`)) return true;
  return false;
}

/**
 * Select the most relevant slice of an agent's own memory to seed a conversation.
 * - Excludes withdrawn entries.
 * - What is about you goes along whole, whichever agent keeps it: asked what they remember about you, each has the true list.
 * - "Forget that" names nothing by itself: what the last turns spoke of (`lately`) or changed (`changed`, ids) goes along
 *   too, so that the agent has the id of what is meant.
 * - Respects privacy exclusions: skips any memory entry that is itself excluded OR
 *   whose target, evidence, or sources reference an excluded book, memory, or note.
 */
export async function selectRelevantMemory(
  archiveDir,
  rawAgent,
  {
    prompt = '',
    anchorRef = null,
    anchorWorkId = null,
    targetRefs = [],
    lately = '',
    changed = [],
    limit = 6,
    respectExclusions = true,
  } = {}
) {
  const agent = normalizeAgentId(rawAgent);
  if (!agent) return [];

  const kept = (await listAgentMemory(archiveDir, { agent, includeWithdrawn: false })).filter((e) => e.about !== 'you');
  const { goes } = await listAboutYou(archiveDir);
  if (kept.length === 0 && goes.length === 0) return [];

  let exclusions = null;
  let archiveMap = null;
  if (respectExclusions) {
    exclusions = await exclusionsForAgents(archiveDir);
    if (exclusions.items.length > 0) {
      archiveMap = await loadArchiveExclusionMap(archiveDir);
    }
  }

  const wantedRefs = [anchorRef, anchorWorkId, ...(Array.isArray(targetRefs) ? targetRefs : [])]
    .filter((r) => typeof r === 'string' && r.trim())
    .map((r) => r.trim());
  const promptTokens = tokenize(prompt);
  const latelyTokens = tokenize(lately);

  const you = exclusions?.items.length > 0 ? goes.filter((e) => !isMemoryEntryExcluded(exclusions, e, archiveMap)) : goes;
  const scored = [];
  const open = exclusions?.items.length > 0 ? kept.filter((e) => !isMemoryEntryExcluded(exclusions, e, archiveMap)) : kept;
  for (const entry of await thatStand(archiveDir, open, { exclusions: exclusions || { items: [], allow: [] }, archiveMap })) {

    let refScore = 0;
    const refs = collectEntryRefs(entry);
    for (const wanted of wantedRefs) {
      for (const er of refs) {
        if (refMatches(er, wanted)) {
          refScore += er === wanted ? 10 : 6;
        }
      }
    }

    let tokenScore = 0;
    if (promptTokens.size > 0) {
      const entryTokens = tokenize(entryTextForSearch(entry));
      let overlap = 0;
      for (const tok of promptTokens) {
        if (entryTokens.has(tok)) overlap += 1;
      }
      tokenScore = Math.min(8, overlap * 2);
    }

    let latelyScore = changed.includes(entry.id) ? 12 : 0;
    if (!latelyScore && latelyTokens.size > 0) {
      const claimTokens = [...tokenize(entry.claim)];
      const share = claimTokens.filter((tok) => latelyTokens.has(tok)).length / (claimTokens.length || 1);
      if (share >= 0.5) latelyScore = 6 * share;
    }

    if (entry.status === 'contested' && refScore === 0 && tokenScore === 0 && latelyScore === 0) {
      continue;
    }

    let score = refScore + tokenScore + latelyScore;
    score += (typeof entry.sure === 'number' ? entry.sure : 0.5) * 1.2;

    if (score > 0) {
      scored.push({ entry, score });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const da = String(a.entry.updated || a.entry.date || a.entry.created || '');
    const db = String(b.entry.updated || b.entry.date || b.entry.created || '');
    if (db !== da) return db.localeCompare(da);
    return String(a.entry.id).localeCompare(String(b.entry.id));
  });

  const cap = Math.max(1, Math.min(20, Number(limit) || 6));
  return [...you, ...scored.slice(0, cap).map((s) => s.entry)];
}

import fs from 'node:fs/promises';
import path from 'node:path';
import {
  safeResolve,
  ensureDir,
  atomicWriteFile,
  atomicWriteJson,
  todayIso,
} from '../fs-atomic.mjs';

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

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'being', 'but', 'by',
  'can', 'could', 'did', 'do', 'does', 'for', 'from', 'had', 'has', 'have',
  'he', 'her', 'here', 'hers', 'him', 'his', 'how', 'i', 'if', 'in', 'into',
  'is', 'it', 'its', 'just', 'like', 'may', 'me', 'might', 'more', 'most',
  'my', 'no', 'not', 'now', 'of', 'on', 'one', 'only', 'or', 'other', 'our',
  'out', 'over', 'she', 'should', 'so', 'some', 'such', 'than', 'that', 'the',
  'their', 'them', 'then', 'there', 'these', 'they', 'this', 'those', 'through',
  'to', 'too', 'under', 'up', 'very', 'was', 'we', 'were', 'what', 'when',
  'where', 'which', 'while', 'who', 'whom', 'why', 'will', 'with', 'would',
  'you', 'your', 'yours',
]);

const writeQueues = new Map();

function enqueueWrite(archiveDir, fn) {
  const key = path.resolve(archiveDir);
  const prev = writeQueues.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  writeQueues.set(key, next.catch(() => {}));
  return next;
}

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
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
      if (trimmed) out.push({ ref: trimmed, quote: '', note: '', for: true, weight: 1 });
      continue;
    }
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw httpError(400, 'Each evidence item must be an object or reference string.');
    }
    const ref = typeof item.ref === 'string' && item.ref.trim() ? item.ref.trim() : null;
    const quote = typeof item.quote === 'string' ? item.quote : '';
    const note = typeof item.note === 'string' ? item.note.trim() : '';
    let isFor = true;
    if (typeof item.for === 'boolean') {
      isFor = item.for;
    } else if (item.weight === -1) {
      isFor = false;
    }
    if (!ref && !quote.trim() && !note) continue;
    out.push({
      ref,
      quote,
      for: isFor,
      weight: isFor ? 1 : -1,
      ...(note ? { note } : {}),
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
    const ref = typeof s.ref === 'string' && s.ref.trim() ? s.ref.trim() : undefined;
    if (!title && !ref) continue;
    out.push({
      title: title || ref,
      ...(typeof s.author === 'string' && s.author.trim() ? { author: s.author.trim() } : {}),
      ...(s.year != null && s.year !== '' ? { year: s.year } : {}),
      ...(ref ? { ref } : {}),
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
  return dirents
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.jsonl'))
    .map((d) => safeResolve(agentDir, d.name))
    .sort();
}

function inferBucketFromFilename(filePath) {
  const base = path.basename(filePath, '.jsonl').toLowerCase();
  if (base.includes('interpret')) return 'interpretations';
  if (base.includes('hypothes')) return 'hypotheses';
  if (base.includes('research')) return 'research';
  return 'understanding';
}

function hydrateEvidenceItem(ev) {
  if (!ev || typeof ev !== 'object') return null;
  const isFor = typeof ev.for === 'boolean' ? ev.for : ev.weight !== -1;
  return {
    ref: typeof ev.ref === 'string' && ev.ref ? ev.ref : null,
    quote: typeof ev.quote === 'string' ? ev.quote : '',
    for: isFor,
    weight: isFor ? 1 : -1,
    ...(typeof ev.note === 'string' && ev.note ? { note: ev.note } : {}),
  };
}

function hydrateHistory(rawEntry, fallbackSure) {
  const rawList = Array.isArray(rawEntry.history)
    ? rawEntry.history
    : (Array.isArray(rawEntry.revisions) ? rawEntry.revisions : []);
  return rawList
    .filter((h) => h && typeof h === 'object')
    .map((h) => {
      const sure = typeof h.sure === 'number'
        ? h.sure
        : (typeof h.confidence === 'number' ? h.confidence : fallbackSure);
      return {
        date: typeof h.date === 'string' && h.date ? h.date : (rawEntry.updated || rawEntry.date || rawEntry.created || todayIso()),
        sure,
        note: typeof h.note === 'string' ? h.note : '',
        ...(h.action ? { action: h.action } : {}),
        ...(h.by ? { by: h.by } : {}),
      };
    });
}

function hydrateReply(rawEntry) {
  if (rawEntry.reply && typeof rawEntry.reply === 'object' && typeof rawEntry.reply.text === 'string') {
    return {
      text: rawEntry.reply.text,
      date: typeof rawEntry.reply.date === 'string' && rawEntry.reply.date ? rawEntry.reply.date : todayIso(),
    };
  }
  if (rawEntry.human && typeof rawEntry.human === 'object' && typeof rawEntry.human.text === 'string') {
    return {
      text: rawEntry.human.text,
      date: typeof rawEntry.human.date === 'string' && rawEntry.human.date ? rawEntry.human.date : todayIso(),
    };
  }
  return null;
}

function hydrateEntry(agentId, rawEntry, fallbackBucket = 'understanding') {
  const kind = normalizeMemoryKind(rawEntry.kind) || BUCKET_TO_KIND[fallbackBucket] || 'understanding';
  const sure = typeof rawEntry.sure === 'number' && Number.isFinite(rawEntry.sure)
    ? rawEntry.sure
    : (typeof rawEntry.confidence === 'number' && Number.isFinite(rawEntry.confidence) ? rawEntry.confidence : 0.6);
  const status = normalizeMemoryStatus(rawEntry.status, 'held') || 'held';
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

  return {
    ...rawEntry,
    agent: agentId,
    kind,
    claim,
    about,
    sure,
    confidence: sure,
    evidence,
    history,
    revisions: Array.isArray(rawEntry.revisions) ? rawEntry.revisions : history,
    status,
    reply,
    updated: rawEntry.updated || rawEntry.date || rawEntry.created || todayIso(),
  };
}

async function nextMemoryId(archiveDir, agentId, kind) {
  const prefix = `${AGENT_PREFIX[agentId]}-${KIND_CHAR[kind]}-`;
  const files = await listAgentJsonlFiles(archiveDir, agentId);
  let maxNum = 0;
  const seen = new Set();

  for (const filePath of files) {
    const rows = await readJsonlRows(filePath);
    for (const { obj } of rows) {
      if (!obj || typeof obj.id !== 'string') continue;
      seen.add(obj.id);
      if (obj.id.startsWith(prefix)) {
        const tail = obj.id.slice(prefix.length);
        if (/^\d+$/.test(tail)) {
          const n = Number(tail);
          if (n > maxNum) maxNum = n;
        }
      }
    }
  }

  let next = maxNum + 1;
  let candidate = `${prefix}${String(next).padStart(2, '0')}`;
  while (seen.has(candidate)) {
    next += 1;
    candidate = `${prefix}${String(next).padStart(2, '0')}`;
  }
  return candidate;
}

async function locateEntry(archiveDir, id) {
  if (typeof id !== 'string' || !id.trim()) return null;
  const wanted = id.trim();
  for (const agentId of AGENT_IDS) {
    const files = await listAgentJsonlFiles(archiveDir, agentId);
    for (const filePath of files) {
      const rows = await readJsonlRows(filePath);
      const index = rows.findIndex((r) => r.obj && r.obj.id === wanted);
      if (index !== -1) {
        return {
          agent: agentId,
          filePath,
          rows,
          index,
          entry: hydrateEntry(agentId, rows[index].obj, inferBucketFromFilename(filePath)),
        };
      }
    }
  }
  return null;
}

/**
 * List agent memory entries. Never reads human memory (memory/her or memory/yours).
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
    const files = await listAgentJsonlFiles(archiveDir, agentId);
    for (const filePath of files) {
      const fallbackBucket = inferBucketFromFilename(filePath);
      const rows = await readJsonlRows(filePath);
      for (const { obj } of rows) {
        if (!obj) continue;
        const entry = hydrateEntry(agentId, obj, fallbackBucket);
        if (wantedKind && entry.kind !== wantedKind) continue;
        if (wantedAbout && entry.about !== wantedAbout) continue;
        if (!includeWithdrawn && entry.status === 'withdrawn') continue;
        if (wantedStatus && entry.status !== wantedStatus) continue;
        entries.push(entry);
      }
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
 * Stored atomically under <archive>/memory/agents/<agent>/<bucket>.jsonl.
 * Every entry conforms to:
 *   { id, agent, claim, about: 'you'|'work', sure: 0..1, evidence: [{ ref, quote, for }],
 *     history: [{ date, sure, note }], status: 'held'|'contested'|'withdrawn', reply: { text, date }|null }
 * while preserving bucket/archive compatibility fields (kind, title, text, confidence, etc.).
 */
export async function addMemoryEntry(archiveDir, rawAgent, input) {
  const agent = normalizeAgentId(rawAgent);
  if (!agent) {
    throw httpError(400, 'Invalid agent. Expected claude, codex, or antigravity.');
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw httpError(400, 'Memory entry must be a JSON object.');
  }

  const inferredKind = input.kind
    ? normalizeMemoryKind(input.kind)
    : (input.about === 'work' ? 'hypothesis' : 'understanding');
  if (!inferredKind) {
    throw httpError(400, 'Invalid memory kind. Expected understanding, interpretation, hypothesis, or research.');
  }

  const about = normalizeAbout(input.about, inferredKind);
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

  const history = [{ date: today, sure, note: initNote }];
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
    created: today,
    date: today,
    updated: today,
    ...(threadId ? { threadId } : {}),
  };

  let recordBase;
  if (inferredKind === 'understanding') {
    const title = typeof input.title === 'string' && input.title.trim() ? input.title.trim() : rawClaim;
    const text = typeof input.text === 'string' && input.text.trim() ? input.text.trim() : rawClaim;
    recordBase = { ...shared, title, text };
  } else if (inferredKind === 'interpretation') {
    const title = typeof input.title === 'string' && input.title.trim() ? input.title.trim() : rawClaim;
    const text = typeof input.text === 'string' && input.text.trim() ? input.text.trim() : rawClaim;
    const target = typeof input.target === 'string' && input.target.trim() ? input.target.trim() : null;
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

  return enqueueWrite(archiveDir, async () => {
    const id = await nextMemoryId(archiveDir, agent, inferredKind);
    const entry = { id, ...recordBase };
    const bucket = bucketForKind(inferredKind);
    const filePath = safeResolve(archiveDir, 'memory', 'agents', agent, `${bucket}.jsonl`);
    const rows = await readJsonlRows(filePath);
    rows.push({ raw: JSON.stringify(entry), obj: entry });
    await writeJsonlRows(filePath, rows);
    return hydrateEntry(agent, entry, bucket);
  });
}

/**
 * Revise an agent's own memory entry. Only the owning agent may revise its entry.
 */
export async function reviseMemoryEntry(archiveDir, rawAgent, id, patch) {
  const agent = normalizeAgentId(rawAgent);
  if (!agent) {
    throw httpError(400, 'Invalid agent. Expected claude, codex, or antigravity.');
  }
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw httpError(400, 'Revision patch must be a JSON object.');
  }

  return enqueueWrite(archiveDir, async () => {
    const found = await locateEntry(archiveDir, id);
    if (!found) {
      throw httpError(404, `Memory entry "${id}" not found.`);
    }
    if (found.agent !== agent) {
      throw httpError(403, `Agent ${agent} cannot revise an entry owned by ${found.agent}.`);
    }

    const prev = found.entry;
    const next = { ...prev };
    const today = todayIso();
    const revisionNote = typeof patch.note === 'string' && patch.note.trim()
      ? patch.note.trim()
      : 'Revised entry.';

    if (patch.sure !== undefined || patch.confidence !== undefined) {
      const nextSure = validateSure(patch.sure, patch.confidence, prev.sure);
      next.sure = nextSure;
      next.confidence = nextSure;
    }

    if (patch.about !== undefined) {
      next.about = normalizeAbout(patch.about, prev.kind);
    }

    if (patch.evidence !== undefined) {
      const normalizedEv = normalizeEvidence(patch.evidence);
      next.evidence = patch.replaceEvidence === true
        ? normalizedEv
        : [...(Array.isArray(prev.evidence) ? prev.evidence : []), ...normalizedEv];
    }

    if (patch.status !== undefined) {
      const mapped = normalizeMemoryStatus(patch.status, null);
      if (!mapped) {
        throw httpError(400, `Invalid status "${patch.status}". Expected held, contested, or withdrawn.`);
      }
      next.status = mapped;
    }

    if (typeof patch.claim === 'string' && patch.claim.trim()) {
      next.claim = patch.claim.trim();
      if (prev.kind === 'understanding' || prev.kind === 'interpretation') {
        if (!patch.title) next.title = next.claim;
        if (!patch.text) next.text = next.claim;
      } else if (prev.kind === 'hypothesis') {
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
    if (prev.kind === 'interpretation' && patch.target !== undefined) {
      next.target = typeof patch.target === 'string' && patch.target.trim() ? patch.target.trim() : null;
    }
    if (prev.kind === 'research') {
      if (typeof patch.question === 'string' && patch.question.trim()) next.question = patch.question.trim();
      if (typeof patch.summary === 'string' && patch.summary.trim()) next.summary = patch.summary.trim();
      if (patch.findings !== undefined) next.findings = normalizeStringArray(patch.findings, 'findings');
      if (patch.sources !== undefined) next.sources = normalizeSources(patch.sources);
    }

    const historyItem = {
      date: today,
      sure: next.sure,
      note: revisionNote,
      ...(prev.claim !== next.claim ? { previousClaim: prev.claim } : {}),
    };
    next.history = [...(Array.isArray(prev.history) ? prev.history : []), historyItem];
    next.revisions = next.history;
    next.updated = today;

    found.rows[found.index] = { raw: JSON.stringify(next), obj: next };
    await writeJsonlRows(found.filePath, found.rows);
    return hydrateEntry(agent, next, inferBucketFromFilename(found.filePath));
  });
}

/**
 * Withdraw / retract an agent's own memory entry, keeping an audit trail.
 * Only the owning agent may withdraw its own entry.
 */
export async function retractMemoryEntry(archiveDir, rawAgent, id, reason = '') {
  const agent = normalizeAgentId(rawAgent);
  if (!agent) {
    throw httpError(400, 'Invalid agent. Expected claude, codex, or antigravity.');
  }

  return enqueueWrite(archiveDir, async () => {
    const found = await locateEntry(archiveDir, id);
    if (!found) {
      throw httpError(404, `Memory entry "${id}" not found.`);
    }
    if (found.agent !== agent) {
      throw httpError(403, `Agent ${agent} cannot withdraw an entry owned by ${found.agent}.`);
    }

    const prev = found.entry;
    const today = todayIso();
    const note = typeof reason === 'string' && reason.trim()
      ? reason.trim()
      : 'Withdrawn by agent.';

    const historyItem = {
      date: today,
      sure: 0,
      note,
      action: 'withdrawn',
    };
    const next = {
      ...prev,
      status: 'withdrawn',
      sure: 0,
      confidence: 0,
      updated: today,
      withdrawnAt: today,
      withdrawnReason: note,
      history: [...(Array.isArray(prev.history) ? prev.history : []), historyItem],
    };
    next.revisions = next.history;

    found.rows[found.index] = { raw: JSON.stringify(next), obj: next };
    await writeJsonlRows(found.filePath, found.rows);
    return hydrateEntry(agent, next, inferBucketFromFilename(found.filePath));
  });
}

/**
 * Record the person's reply / contestation on an agent memory entry.
 * The person's words in `text` are kept strictly word for word, never edited or trimmed.
 */
export async function contestMemoryEntry(archiveDir, id, { text = '', status = 'contested', stance = null } = {}) {
  const requested = stance || status || 'contested';
  const nextStatus = normalizeMemoryStatus(requested, null);
  if (!nextStatus || nextStatus === 'withdrawn') {
    throw httpError(400, 'Status must be contested or held (or stance contested/confirmed/rejected).');
  }
  if (text !== null && text !== undefined && typeof text !== 'string') {
    throw httpError(400, 'Reply text must be a string.');
  }

  return enqueueWrite(archiveDir, async () => {
    const found = await locateEntry(archiveDir, id);
    if (!found) {
      throw httpError(404, `Memory entry "${id}" not found.`);
    }

    const prev = found.entry;
    const today = todayIso();
    const hasReplyText = typeof text === 'string' && text.length > 0;
    const reply = hasReplyText
      ? { text, date: today }
      : prev.reply;

    const note = hasReplyText
      ? (nextStatus === 'contested' ? 'Contested by reader.' : 'Reader replied.')
      : (nextStatus === 'contested' ? 'Marked contested by reader.' : 'Confirmed by reader.');

    const historyItem = {
      date: today,
      sure: prev.sure,
      note,
      by: 'you',
    };

    const next = {
      ...prev,
      status: nextStatus,
      updated: today,
      reply,
      human: reply ? { date: reply.date, stance: stance || nextStatus, text: reply.text } : prev.human,
      history: [...(Array.isArray(prev.history) ? prev.history : []), historyItem],
    };
    next.revisions = next.history;

    found.rows[found.index] = { raw: JSON.stringify(next), obj: next };
    await writeJsonlRows(found.filePath, found.rows);
    return hydrateEntry(found.agent, next, inferBucketFromFilename(found.filePath));
  });
}

/**
 * Restore a contested or withdrawn agent memory entry back to `held`.
 */
export async function restoreMemoryEntry(archiveDir, id, { clearReply = false, note = '' } = {}) {
  return enqueueWrite(archiveDir, async () => {
    const found = await locateEntry(archiveDir, id);
    if (!found) {
      throw httpError(404, `Memory entry "${id}" not found.`);
    }

    const prev = found.entry;
    const today = todayIso();
    // If the entry was withdrawn (sure dropped to 0), restore its last non-zero sure if known.
    let restoredSure = prev.sure;
    if (restoredSure === 0 && Array.isArray(prev.history)) {
      for (let i = prev.history.length - 1; i >= 0; i--) {
        if (typeof prev.history[i].sure === 'number' && prev.history[i].sure > 0) {
          restoredSure = prev.history[i].sure;
          break;
        }
      }
      if (restoredSure === 0) restoredSure = 0.5;
    }

    const historyItem = {
      date: today,
      sure: restoredSure,
      note: typeof note === 'string' && note.trim() ? note.trim() : 'Restored by reader.',
      action: 'restored',
      by: 'you',
    };

    const next = {
      ...prev,
      status: 'held',
      sure: restoredSure,
      confidence: restoredSure,
      updated: today,
      reply: clearReply ? null : prev.reply,
      history: [...(Array.isArray(prev.history) ? prev.history : []), historyItem],
    };
    if (clearReply) delete next.human;
    delete next.withdrawnAt;
    delete next.withdrawnReason;
    next.revisions = next.history;

    found.rows[found.index] = { raw: JSON.stringify(next), obj: next };
    await writeJsonlRows(found.filePath, found.rows);
    return hydrateEntry(found.agent, next, inferBucketFromFilename(found.filePath));
  });
}

async function moveEntryToTrash(archiveDir, entry) {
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
  });
  return trashPath;
}

/**
 * Delete a single agent memory entry (moves a snapshot into archive trash before removing).
 */
export async function deleteMemoryEntry(archiveDir, id) {
  return enqueueWrite(archiveDir, async () => {
    const found = await locateEntry(archiveDir, id);
    if (!found) {
      throw httpError(404, `Memory entry "${id}" not found.`);
    }
    const trashPath = await moveEntryToTrash(archiveDir, found.entry);
    found.rows.splice(found.index, 1);
    await writeJsonlRows(found.filePath, found.rows);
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

  return enqueueWrite(archiveDir, async () => {
    const agents = wantedAgent ? [wantedAgent] : AGENT_IDS;
    let deletedCount = 0;
    const deletedIds = [];

    for (const agentId of agents) {
      const files = await listAgentJsonlFiles(archiveDir, agentId);
      for (const filePath of files) {
        const fallbackBucket = inferBucketFromFilename(filePath);
        const rows = await readJsonlRows(filePath);
        let removedFromFile = false;
        const kept = [];
        for (const row of rows) {
          if (!row.obj) {
            kept.push(row);
            continue;
          }
          const entry = hydrateEntry(agentId, row.obj, fallbackBucket);
          await moveEntryToTrash(archiveDir, entry);
          deletedCount += 1;
          deletedIds.push(entry.id);
          removedFromFile = true;
        }
        if (removedFromFile) {
          await writeJsonlRows(filePath, kept);
        }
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
 * Excludes withdrawn entries by default; keeps contested entries if they directly match
 * so the agent sees the reader's verbatim correction and does not repeat a contested claim.
 */
export async function selectRelevantMemory(
  archiveDir,
  rawAgent,
  { prompt = '', anchorRef = null, anchorWorkId = null, targetRefs = [], limit = 6 } = {}
) {
  const agent = normalizeAgentId(rawAgent);
  if (!agent) return [];

  const all = await listAgentMemory(archiveDir, { agent, includeWithdrawn: false });
  if (all.length === 0) return [];

  const wantedRefs = [anchorRef, anchorWorkId, ...(Array.isArray(targetRefs) ? targetRefs : [])]
    .filter((r) => typeof r === 'string' && r.trim())
    .map((r) => r.trim());
  const promptTokens = tokenize(prompt);

  const scored = [];
  for (const entry of all) {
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

    // Contested entries only surface when directly relevant to the current topic/ref
    // (so the agent respects the reader's correction), not as generic background.
    if (entry.status === 'contested' && refScore === 0 && tokenScore === 0) {
      continue;
    }

    let score = refScore + tokenScore;
    if (entry.about === 'you' && entry.status === 'held') {
      score += 1.5;
    }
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
  return scored.slice(0, cap).map((s) => s.entry);
}

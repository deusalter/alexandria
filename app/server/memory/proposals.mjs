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
import { normalizeAgentId } from './store.mjs';
import { isSameProposal, laterProposal, linePrint } from '../sync/merge.mjs';

const PROPOSALS_REL = ['proposals', 'notes.jsonl'];
const PROPOSALS_COUNTER_REL = ['proposals', '.counters.json'];
const VALID_NOTE_KINDS = new Set(['note', 'mark', 'highlight', 'crossref', 'objection', 'question']);
const VALID_STATUSES = new Set(['pending', 'accepted', 'dismissed']);

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

async function readRows(filePath) {
  let raw;
  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
  const rows = [];
  for (const line of raw.replace(/\r\n/g, '\n').split('\n')) {
    if (!line.trim()) continue;
    try {
      const obj = JSON.parse(line);
      rows.push({ raw: line, obj: obj && typeof obj === 'object' ? obj : null });
    } catch {
      rows.push({ raw: line, obj: null });
    }
  }
  return rows;
}

async function writeRows(filePath, rows) {
  await ensureDir(path.dirname(filePath));
  if (rows.length === 0) {
    await atomicWriteFile(filePath, '', 'utf8');
    return;
  }
  const out = rows.map((r) => (r.obj ? JSON.stringify(r.obj) : r.raw)).join('\n') + '\n';
  await atomicWriteFile(filePath, out, 'utf8');
}

async function nextProposalId(archiveDir, rows) {
  const counterPath = safeResolve(archiveDir, ...PROPOSALS_COUNTER_REL);
  const counters = (await readJsonIfExists(counterPath, {})) || {};
  let maxNum = Number.isInteger(counters.proposals) ? counters.proposals : 0;

  for (const { obj } of rows) {
    const m = typeof obj?.id === 'string' ? /^pn-(\d+)$/.exec(obj.id) : null;
    if (m) {
      const n = Number(m[1]);
      if (n > maxNum) maxNum = n;
    }
  }

  const trashDir = safeResolve(archiveDir, 'trash', 'proposals');
  const trashFiles = await fs.readdir(trashDir).catch(() => []);
  for (const f of trashFiles) {
    const m = /-pn-(\d+)\.json$/.exec(f);
    if (m) {
      const n = Number(m[1]);
      if (n > maxNum) maxNum = n;
    }
  }

  const next = maxNum + 1;
  counters.proposals = next;
  await atomicWriteJson(counterPath, counters);
  return `pn-${String(next).padStart(3, '0')}`;
}

/**
 * Propose a note on a passage. Stored under <archive>/proposals/notes.jsonl;
 * NEVER modifies <archive>/notes/*.jsonl (the person's own notes).
 * disputed: { agent, note } when another agent did not agree. What it said goes along, so the note never stands there as
 * if it were settled. against: { agent, note } when it is an objection itself, with what it was said against. Neither is
 * part of the input: no agent can say it for another.
 */
export async function proposeNote(archiveDir, rawAgent, input, { disputed = null, against = null } = {}) {
  const agent = normalizeAgentId(rawAgent);
  if (!agent) {
    throw httpError(400, 'Invalid agent. Expected claude, codex, or antigravity.');
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw httpError(400, 'Proposal must be a JSON object.');
  }

  const target = typeof input.target === 'string' && input.target.trim()
    ? input.target.trim()
    : (typeof input.textId === 'string' ? input.textId.trim() : '');
  if (!target) {
    throw httpError(400, 'Proposal requires a target or textId.');
  }

  const note = typeof input.note === 'string' ? input.note.trim() : '';
  if (!note) {
    throw httpError(400, 'Proposal requires a non-empty note.');
  }

  const kind = typeof input.kind === 'string' && VALID_NOTE_KINDS.has(input.kind.trim())
    ? input.kind.trim()
    : 'note';

  return withArchiveLock(archiveDir, 'proposals', async () => {
    const filePath = safeResolve(archiveDir, ...PROPOSALS_REL);
    const rows = await readRows(filePath);
    const id = await nextProposalId(archiveDir, rows);
    const proposal = {
      id,
      date: todayIso(),
      at: new Date().toISOString(),
      agent,
      status: 'pending',
      target,
      textId: typeof input.textId === 'string' && input.textId.trim() ? input.textId.trim() : (target.includes(':') ? target.split(':')[0] : target),
      workId: typeof input.workId === 'string' && input.workId.trim() ? input.workId.trim() : null,
      quote: typeof input.quote === 'string' ? input.quote.trim() : '',
      kind,
      note,
      ...(typeof input.reason === 'string' && input.reason.trim() ? { reason: input.reason.trim() } : {}),
      ...(typeof input.source === 'string' && input.source.trim() ? { source: input.source.trim() } : {}),
      ...(input.untrustedData ? { untrustedData: true } : {}),
      ...(disputed ? { disputed: { agent: disputed.agent, note: disputed.note } } : {}),
      ...(against ? { against: { agent: against.agent, note: against.note } } : {}),
    };

    rows.push({ raw: JSON.stringify(proposal), obj: proposal });
    await writeRows(filePath, rows);
    return proposal;
  });
}

/** The other agent read it only after you had taken it, and does not agree. */
export async function disputeProposedNote(archiveDir, id, { agent, note }) {
  return withArchiveLock(archiveDir, 'proposals', async () => {
    const filePath = safeResolve(archiveDir, ...PROPOSALS_REL);
    const rows = await readRows(filePath);
    const row = rows.find((r) => r.obj && r.obj.id === id);
    if (!row) return;
    row.obj = { ...row.obj, disputed: { agent, note } };
    row.raw = JSON.stringify(row.obj);
    await writeRows(filePath, rows);
  });
}

/** Two computers could leave a note twice in the file, decided and not yet: it is one, as you decided it. */
function eachOnce(rows) {
  const byId = new Map();
  const out = [];
  for (const { obj } of rows) {
    if (!obj) continue;
    const its = byId.get(obj.id) || [];
    const at = its.find((i) => isSameProposal(out[i], obj));
    if (at !== undefined) out[at] = laterProposal(out[at], obj);
    else {
      byId.set(obj.id, [...its, out.length]);
      out.push(obj);
    }
  }
  return out;
}

export async function listProposedNotes(archiveDir, { agent = null, workId = null, textId = null, status = null } = {}) {
  const filePath = safeResolve(archiveDir, ...PROPOSALS_REL);
  const rows = await readRows(filePath);
  const wantAgent = agent ? normalizeAgentId(agent) : null;
  const out = [];
  for (const obj of eachOnce(rows)) {
    if (wantAgent && obj.agent !== wantAgent) continue;
    if (workId && obj.workId !== workId) continue;
    if (textId && obj.textId !== textId) continue;
    if (status && obj.status !== status) continue;
    out.push(obj);
  }
  return out;
}

/**
 * was: { status, note } as the person saw it. When it is no longer so, nothing is changed, and the error carries the
 * proposal as it is now. place: where it stands once it is taken.
 */
export async function updateProposedNoteStatus(archiveDir, id, status, { was = null, place = null } = {}) {
  if (typeof status !== 'string' || !VALID_STATUSES.has(status)) {
    throw httpError(400, 'Status must be pending, accepted, or dismissed.');
  }
  return withArchiveLock(archiveDir, 'proposals', async () => {
    const filePath = safeResolve(archiveDir, ...PROPOSALS_REL);
    const rows = await readRows(filePath);
    const its = eachOnce(rows).filter((p) => p.id === id);
    const now = its.find((p) => was && p.note === was.note) || its[0];
    if (!now) {
      throw httpError(404, `Proposed note "${id}" not found.`);
    }
    if (now.status === status) return now;
    if (was && (now.status !== was.status || now.note !== was.note)) {
      throw Object.assign(httpError(409, 'This note has changed meanwhile.'), { proposal: now });
    }
    const { place: _before, ...rest } = now;
    const updated = {
      ...rest,
      status,
      ...(place ? { place } : {}),
      resolvedAt: new Date().toISOString(),
    };
    const first = rows.findIndex((r) => r.obj && isSameProposal(r.obj, now));
    rows[first] = { raw: JSON.stringify(updated), obj: updated };
    await writeRows(filePath, rows.filter((r, i) => i === first || !r.obj || !isSameProposal(r.obj, now)));
    return updated;
  });
}

export async function deleteProposedNote(archiveDir, id) {
  return withArchiveLock(archiveDir, 'proposals', async () => {
    const filePath = safeResolve(archiveDir, ...PROPOSALS_REL);
    const rows = await readRows(filePath);
    const idx = rows.findIndex((r) => r.obj && r.obj.id === id);
    if (idx === -1) {
      throw httpError(404, `Proposed note "${id}" not found.`);
    }
    const removed = rows[idx].obj;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const trashPath = safeResolve(archiveDir, 'trash', 'proposals', `${stamp}-${removed.id}.json`);
    await atomicWriteJson(trashPath, { deletedAt: new Date().toISOString(), proposal: removed, was: linePrint(removed) });
    rows.splice(idx, 1);
    try {
      await writeRows(filePath, rows);
    } catch (err) {
      await fs.unlink(trashPath).catch(() => {}); // it was not removed
      throw err;
    }
    return { ok: true, id: removed.id, trashPath };
  });
}

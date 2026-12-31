import { stopAnswer } from '../agents/going-on.mjs';
import { isFiledRefPresent } from '../notes/privacy.mjs';
import {
  listAgents,
  handleSummon,
  keepQuickAnswer,
  keepConversationAsNote,
  stopConversation,
  computeCrux,
  getConversation,
  listConversations,
  deleteConversation,
  restoreConversation,
  previewConversationOutbound,
  withMemory,
} from '../agents.mjs';
import {
  handleArrange,
  listArrangements,
  keepArrangement,
  listKeptArrangements,
  getKeptArrangement,
  deleteKeptArrangement,
} from '../arrange.mjs';
import {
  listAgentMemory,
  getMemoryEntry,
  addMemoryEntry,
  reviseMemoryEntry,
  retractMemoryEntry,
  contestMemoryEntry,
  restoreMemoryEntry,
  deleteMemoryEntry,
  getExclusions,
  listAlike,
  setEntriesExcluded,
  setExclusion,
  setAllowance,
  setUnisolatedAgentAllowance,
  listOutbound,
  listProposedNotes,
  updateProposedNoteStatus,
  deleteProposedNote,
} from '../memory/index.mjs';
import { getTextById, getWorkById, loadArchive } from '../archive.mjs';
import { readBookLeftOut, readBookStory, setBookLeftOut } from '../agents/knows.mjs';
import { broadcastArchiveChange } from '../events.mjs';
import { ofErrand } from '../../ui/desk/passage.js';
import { chapterOfNote, placeOf } from '../../ui/desk/proposed-place.js';
import { keepNumbersFor } from '../manuscripts/draft.mjs';
import {
  getExternalMcpStatus,
  changeExternalLimits,
  connectExternalAgent,
  disconnectExternalAgent,
  disableExternalMcp,
} from '../mcp/index.mjs';
import { handleAgentMemoryRead, enrichMemoryEvidenceTitles } from '../agents/read-me.mjs';

function parseBoolParam(val) {
  return val === '1' || val === 'true' || val === 'yes';
}

async function readOptionalJsonBody(req, readRawBody, httpError) {
  const buf = await readRawBody(req);
  const text = buf.toString('utf8').trim();
  if (!text) return {};
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw httpError(400, 'Invalid JSON in request body.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw httpError(400, 'Request body must be a JSON object.');
  }
  return parsed;
}

export const routes = [
  // ---------- Agent discovery & MCP setup ----------
  {
    method: 'GET',
    path: '/api/agents',
    async handler(req, res, { archiveDir, query, sendJson }) {
      const force = parseBoolParam(query?.get('refresh')) || parseBoolParam(req.headers?.['x-alexandria-refresh']);
      const agents = await listAgents(archiveDir, { force });
      sendJson(res, 200, agents);
    },
  },
  {
    method: 'GET',
    path: '/api/mcp/external',
    async handler(_req, res, { archiveDir, sendJson }) {
      sendJson(res, 200, await getExternalMcpStatus(archiveDir));
    },
  },
  {
    method: 'PUT',
    path: '/api/mcp/external',
    async handler(req, res, { archiveDir, readJsonBody, sendJson, httpError }) {
      const body = await readJsonBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw httpError(400, 'Request body must be a JSON object.');
      }
      let disconnected = [];
      let warnings = [];
      if (body.enabled === false) {
        const offRes = await disableExternalMcp(archiveDir);
        disconnected = offRes.disconnected;
        warnings = offRes.warnings;
        if (body.scope !== undefined || body.projects !== undefined) {
          // Off comes first and never fails for a folder. The limits hold also for one whose CLI did not let go.
          const { warnings: more } = await changeExternalLimits(archiveDir, {
            ...(body.scope !== undefined ? { scope: body.scope } : {}),
            ...(body.projects !== undefined ? { projects: body.projects } : {}),
          }, { validateProjects: false });
          warnings = [...warnings, ...more];
        }
      } else {
        ({ warnings } = await changeExternalLimits(archiveDir, {
          ...(body.enabled !== undefined ? { enabled: Boolean(body.enabled) } : {}),
          ...(body.scope !== undefined ? { scope: body.scope } : {}),
          ...(body.projects !== undefined ? { projects: body.projects } : {}),
        }));
      }
      const status = await getExternalMcpStatus(archiveDir);
      sendJson(res, 200, { ...status, disconnected, warnings });
    },
  },
  {
    method: 'POST',
    path: '/api/mcp/external/connect',
    async handler(req, res, { archiveDir, readJsonBody, sendJson, httpError }) {
      const body = await readJsonBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw httpError(400, 'Request body must be a JSON object.');
      }
      const { warnings } = await connectExternalAgent(archiveDir, body.agent, {
        ...(body.scope !== undefined ? { scope: body.scope } : {}),
        ...(body.projects !== undefined ? { projects: body.projects } : {}),
        ...(body.byHand !== undefined ? { byHand: Boolean(body.byHand) } : {}),
      });
      sendJson(res, 200, { ...(await getExternalMcpStatus(archiveDir)), warnings });
    },
  },
  {
    method: 'POST',
    path: '/api/mcp/external/disconnect',
    async handler(req, res, { archiveDir, readJsonBody, sendJson, httpError }) {
      const body = await readJsonBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw httpError(400, 'Request body must be a JSON object.');
      }
      const { warnings } = await disconnectExternalAgent(archiveDir, body.agent, { byHand: body.byHand === true });
      const status = await getExternalMcpStatus(archiveDir);
      sendJson(res, 200, { ...status, warnings });
    },
  },

  // ---------- Summons & multi-turn conversations ----------
  {
    method: 'POST',
    path: '/api/summon',
    async handler(req, res, { archiveDir, readJsonBody }) {
      const body = await readJsonBody(req);
      await handleSummon(req, res, archiveDir, body);
    },
  },
  {
    method: 'POST',
    path: '/api/conversations/keep',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const thread = await keepQuickAnswer(archiveDir, body);
      sendJson(res, 200, { conversation: thread, summon: thread });
    },
  },
  {
    method: 'GET',
    path: '/api/conversations',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const anchorRef = query.get('anchorRef') || null;
      const limit = Number(query.get('limit')) || 50;
      const conversations = await listConversations(archiveDir, { anchorRef, limit });
      sendJson(res, 200, { conversations });
    },
  },
  {
    method: 'POST',
    path: '/api/conversations',
    async handler(req, res, { archiveDir, readJsonBody }) {
      const body = await readJsonBody(req);
      await handleSummon(req, res, archiveDir, body);
    },
  },
  {
    method: 'POST',
    path: '/api/conversations/restore',
    async handler(req, res, { archiveDir, readJsonBody, sendJson, httpError }) {
      const body = await readJsonBody(req);
      const id = typeof body?.id === 'string' ? body.id.trim() : '';
      if (!id) throw httpError(400, 'id is required.');
      const conversation = await restoreConversation(archiveDir, id);
      sendJson(res, 200, { conversation });
    },
  },
  {
    method: 'GET',
    path: '/api/conversations/:id',
    async handler(_req, res, { archiveDir, params, sendJson, httpError }) {
      const conversation = await getConversation(archiveDir, params.id);
      if (!conversation) throw httpError(404, `Conversation "${params.id}" not found.`);
      sendJson(res, 200, { conversation: await withMemory(archiveDir, conversation) });
    },
  },
  {
    method: 'DELETE',
    path: '/api/conversations/:id',
    async handler(_req, res, { archiveDir, params, sendJson }) {
      const result = await deleteConversation(archiveDir, params.id);
      sendJson(res, 200, {
        ok: true,
        trashed: { id: result.id, trashPath: result.trashPath },
      });
    },
  },
  {
    method: 'POST',
    path: '/api/conversations/:id/restore',
    async handler(_req, res, { archiveDir, params, sendJson }) {
      const conversation = await restoreConversation(archiveDir, params.id);
      sendJson(res, 200, { conversation });
    },
  },
  {
    method: 'POST',
    path: '/api/conversations/:id/keep-note',
    async handler(req, res, { archiveDir, params, readRawBody, sendJson, httpError }) {
      const body = await readOptionalJsonBody(req, readRawBody, httpError);
      const result = await keepConversationAsNote(archiveDir, params.id, body);
      sendJson(res, result.created ? 201 : 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/conversations/:id/turns',
    async handler(req, res, { archiveDir, params, readJsonBody }) {
      const body = await readJsonBody(req);
      await handleSummon(req, res, archiveDir, body, { threadId: params.id });
    },
  },
  {
    method: 'POST',
    path: '/api/conversations/:id/invite',
    async handler(req, res, { archiveDir, params, readJsonBody }) {
      const body = await readJsonBody(req);
      await handleSummon(req, res, archiveDir, body, { threadId: params.id });
    },
  },
  {
    method: 'POST',
    path: '/api/conversations/:id/retry',
    async handler(req, res, { archiveDir, params, readJsonBody }) {
      const body = await readJsonBody(req);
      await handleSummon(req, res, archiveDir, body, { threadId: params.id, retry: true });
    },
  },
  {
    method: 'POST',
    path: '/api/conversations/:id/stop',
    async handler(_req, res, { archiveDir, params, sendJson }) {
      stopAnswer(archiveDir, params.id); // so that it is not brought to you as one that went on
      const result = stopConversation(archiveDir, params.id);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/conversations/:id/crux',
    async handler(req, res, { archiveDir, params, readRawBody, sendJson, httpError }) {
      const body = await readOptionalJsonBody(req, readRawBody, httpError);
      const resCrux = await computeCrux(archiveDir, params.id, { agent: body.agent || null });
      sendJson(res, 200, { crux: resCrux.crux, conversation: resCrux.thread });
    },
  },
  {
    method: 'GET',
    path: '/api/works/:id/story',
    async handler(_req, res, { archiveDir, params, sendJson, httpError }) {
      const work = await getWorkById(archiveDir, params.id);
      if (!work) throw httpError(404, `Book "${params.id}" not found.`);
      sendJson(res, 200, await readBookStory(archiveDir, work.id));
    },
  },
  {
    method: 'GET',
    path: '/api/works/:id/knows',
    async handler(_req, res, { archiveDir, params, sendJson, httpError }) {
      const id = String(params.id || '').trim();
      const isMs = id.startsWith('ms-');
      if (!isMs) {
        const work = await getWorkById(archiveDir, id);
        if (!work) throw httpError(404, `Book "${id}" not found.`);
      }
      const [leftOut, story] = await Promise.all([
        readBookLeftOut(archiveDir, id),
        isMs ? Promise.resolve(null) : readBookStory(archiveDir, id),
      ]);
      sendJson(res, 200, { workId: id, leftOut: leftOut.leftOut, ...(story ? { story } : {}) });
    },
  },
  {
    method: 'POST',
    path: '/api/works/:id/knows/leave-out',
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson, httpError }) {
      const id = String(params.id || '').trim();
      if (!id.startsWith('ms-')) {
        const work = await getWorkById(archiveDir, id);
        if (!work) throw httpError(404, `Book "${id}" not found.`);
      }
      const body = await readJsonBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw httpError(400, 'Request body must be a JSON object.');
      }
      const updated = await setBookLeftOut(archiveDir, id, {
        ref: body.ref,
        kind: body.kind,
        label: body.label,
        leaveOut: body.leaveOut !== false,
      });
      sendJson(res, 200, updated);
    },
  },

  // ---------- Arrangements & kept views ----------
  {
    method: 'POST',
    path: '/api/arrange',
    async handler(req, res, { archiveDir, readJsonBody }) {
      const body = await readJsonBody(req);
      await handleArrange(req, res, archiveDir, body);
    },
  },
  {
    method: 'GET',
    path: '/api/arrangements',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const limit = Number(query.get('limit')) || 50;
      const [arrangements, kept] = await Promise.all([
        listArrangements(archiveDir, { limit }),
        listKeptArrangements(archiveDir),
      ]);
      sendJson(res, 200, { arrangements, kept });
    },
  },
  {
    method: 'GET',
    path: '/api/arrangements/kept',
    async handler(_req, res, { archiveDir, sendJson }) {
      const items = await listKeptArrangements(archiveDir);
      sendJson(res, 200, { items });
    },
  },
  {
    method: 'POST',
    path: '/api/arrangements/kept',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const kept = await keepArrangement(archiveDir, body || {});
      sendJson(res, 201, { kept });
    },
  },
  {
    method: 'GET',
    path: '/api/arrangements/kept/:name',
    async handler(_req, res, { archiveDir, params, sendJson, httpError }) {
      const kept = await getKeptArrangement(archiveDir, params.name);
      if (!kept) throw httpError(404, `Kept arrangement "${params.name}" not found.`);
      sendJson(res, 200, { kept });
    },
  },
  {
    method: 'DELETE',
    path: '/api/arrangements/kept/:name',
    async handler(_req, res, { archiveDir, params, sendJson }) {
      const trashed = await deleteKeptArrangement(archiveDir, params.name);
      sendJson(res, 200, { trashed });
    },
  },

  // ---------- Agents' own memory (aligned with design: mind) ----------
  {
    method: 'GET',
    path: '/api/agent-memory',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const agent = query.get('agent') || undefined;
      const kind = query.get('kind') || undefined;
      const includeWithdrawn = parseBoolParam(query.get('includeWithdrawn'));
      const rawItems = await listAgentMemory(archiveDir, { agent, kind, includeWithdrawn });
      const items = await enrichMemoryEvidenceTitles(archiveDir, rawItems);
      sendJson(res, 200, { items });
    },
  },
  {
    method: 'POST',
    path: '/api/agent-memory',
    async handler(req, res, { archiveDir, readJsonBody, sendJson, httpError }) {
      const body = await readJsonBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw httpError(400, 'Request body must be a JSON object.');
      }
      const item = await addMemoryEntry(archiveDir, body.agent, body);
      const [enriched] = await enrichMemoryEvidenceTitles(archiveDir, [item]);
      sendJson(res, 201, { item: enriched });
    },
  },
  {
    method: 'POST',
    path: '/api/agent-memory/read',
    async handler(req, res, { archiveDir, readJsonBody }) {
      const body = await readJsonBody(req);
      await handleAgentMemoryRead(req, res, archiveDir, body);
    },
  },
  {
    method: 'POST',
    path: '/api/agent-memory/restore',
    async handler(req, res, { archiveDir, readJsonBody, sendJson, httpError }) {
      const body = await readJsonBody(req);
      const id = typeof body?.id === 'string' ? body.id.trim() : '';
      if (!id) throw httpError(400, 'id is required.');
      const item = await restoreMemoryEntry(archiveDir, id, {
        clearReply: Boolean(body?.clearReply),
        note: typeof body?.note === 'string' ? body.note : '',
      });
      const [enriched] = await enrichMemoryEvidenceTitles(archiveDir, [item]);
      sendJson(res, 200, { item: enriched });
    },
  },
  {
    method: 'GET',
    path: '/api/agent-memory/:id',
    async handler(_req, res, { archiveDir, params, sendJson, httpError }) {
      const item = await getMemoryEntry(archiveDir, params.id);
      if (!item) throw httpError(404, `Memory entry "${params.id}" not found.`);
      const [enriched] = await enrichMemoryEvidenceTitles(archiveDir, [item]);
      sendJson(res, 200, { item: enriched });
    },
  },
  {
    method: 'PATCH',
    path: '/api/agent-memory/:id',
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson, httpError }) {
      const body = await readJsonBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw httpError(400, 'Request body must be a JSON object.');
      }
      const item = body.action === 'withdraw'
        ? await retractMemoryEntry(archiveDir, body.agent, params.id, body.reason || body.note || '')
        : await reviseMemoryEntry(archiveDir, body.agent, params.id, body);
      const [enriched] = await enrichMemoryEvidenceTitles(archiveDir, [item]);
      sendJson(res, 200, { item: enriched });
    },
  },
  {
    method: 'POST',
    path: '/api/agent-memory/:id/reply',
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson, httpError }) {
      const body = await readJsonBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw httpError(400, 'Request body must be a JSON object.');
      }
      const stance = typeof body.stance === 'string' ? body.stance.trim() : '';
      const status = typeof body.status === 'string' ? body.status.trim() : '';
      if (!stance && !status) {
        throw httpError(400, 'stance is required (right, not-so, confirmed, contested, or rejected).');
      }
      const item = await contestMemoryEntry(archiveDir, params.id, {
        text: typeof body.text === 'string' ? body.text : '',
        stance: stance || null,
        status: status || undefined,
      });
      const [enriched] = await enrichMemoryEvidenceTitles(archiveDir, [item]);
      sendJson(res, 200, { item: enriched });
    },
  },
  {
    method: 'POST',
    path: '/api/agent-memory/:id/restore',
    async handler(req, res, { archiveDir, params, readRawBody, sendJson, httpError }) {
      const body = await readOptionalJsonBody(req, readRawBody, httpError);
      const item = await restoreMemoryEntry(archiveDir, params.id, {
        clearReply: Boolean(body.clearReply),
        note: typeof body.note === 'string' ? body.note : '',
      });
      const [enriched] = await enrichMemoryEvidenceTitles(archiveDir, [item]);
      sendJson(res, 200, { item: enriched });
    },
  },
  {
    method: 'DELETE',
    path: '/api/agent-memory/:id',
    async handler(_req, res, { archiveDir, params, sendJson }) {
      const result = await deleteMemoryEntry(archiveDir, params.id);
      sendJson(res, 200, {
        ok: true,
        trashed: { id: result.id, agent: result.agent, trashPath: result.trashPath },
      });
    },
  },

  // ---------- Outbound privacy visibility & exclusions ----------
  {
    method: 'GET',
    path: '/api/privacy/exclusions',
    async handler(_req, res, { archiveDir, sendJson }) {
      const exclusions = await getExclusions(archiveDir);
      const items = await Promise.all(
        exclusions.items.map(async (x) => {
          if (!x.fromRename) return x;
          if (await isFiledRefPresent(archiveDir, x.ref)) {
            const { fromRename: _drop, ...rest } = x;
            return rest;
          }
          return x;
        })
      );
      const entries = items.some((x) => x.ref.startsWith('h-')) ? (await loadArchive(archiveDir, { includeBlocks: false, includeTexts: false })).memories : [];
      sendJson(res, 200, { ...exclusions, items, alike: await listAlike(archiveDir, exclusions, entries.map((m) => m.id)) });
    },
  },
  {
    method: 'POST',
    path: '/api/privacy/exclusions',
    async handler(req, res, { archiveDir, readJsonBody, sendJson, httpError }) {
      const body = await readJsonBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw httpError(400, 'Request body must be a JSON object.');
      }
      if (Array.isArray(body.entries)) return sendJson(res, 200, { exclusions: await setEntriesExcluded(archiveDir, body.entries, body.excluded !== false) });
      const ref = typeof body.ref === 'string' ? body.ref.trim() : '';
      if (!ref) throw httpError(400, 'ref is required.');
      if (body.allow === true || body.excluded !== false) await keepNumbersFor(archiveDir, ref);
      let exclusions;
      if (body.allow === true) {
        exclusions = await setAllowance(archiveDir, ref, true, {
          label: body.label || '',
          kind: body.kind || null,
        });
      } else {
        exclusions = await setExclusion(archiveDir, ref, body.excluded !== false, {
          label: body.label || '',
          kind: body.kind || null,
        });
      }
      sendJson(res, 200, { exclusions });
    },
  },
  {
    method: 'DELETE',
    path: '/api/privacy/exclusions',
    async handler(req, res, { archiveDir, query, readRawBody, sendJson, httpError }) {
      const body = await readOptionalJsonBody(req, readRawBody, httpError);
      const ref = (query.get('ref') || (typeof body.ref === 'string' ? body.ref : '')).trim();
      if (!ref) throw httpError(400, 'ref is required.');
      const exclusions = body.allow === true || parseBoolParam(query.get('allow'))
        ? await setAllowance(archiveDir, ref, false)
        : await setExclusion(archiveDir, ref, false);
      sendJson(res, 200, { exclusions });
    },
  },
  {
    method: 'POST',
    path: '/api/privacy/agents',
    async handler(req, res, { archiveDir, readJsonBody, sendJson, httpError }) {
      const body = await readJsonBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw httpError(400, 'Request body must be a JSON object.');
      }
      if (typeof body.allow !== 'boolean') {
        throw httpError(400, 'allow must be a boolean.');
      }
      const exclusions = await setUnisolatedAgentAllowance(archiveDir, body.agent, body.allow);
      const agents = await listAgents(archiveDir);
      sendJson(res, 200, { exclusions, agents });
    },
  },
  {
    method: 'POST',
    path: '/api/privacy/preview',
    async handler(req, res, { archiveDir, readJsonBody, sendJson, httpError }) {
      const body = await readJsonBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw httpError(400, 'Request body must be a JSON object.');
      }
      const preview = await previewConversationOutbound(archiveDir, body);
      sendJson(res, 200, preview);
    },
  },
  {
    method: 'GET',
    path: '/api/privacy/outbound',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const agent = query.get('agent') || undefined;
      const source = query.get('source') || undefined;
      const limit = Number(query.get('limit')) || 100;
      const records = await listOutbound(archiveDir, { agent, source, limit });
      sendJson(res, 200, { records });
    },
  },

  // ---------- Agent-proposed notes ----------
  {
    method: 'GET',
    path: '/api/proposals',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const status = query.get('status') || undefined;
      const proposals = await listProposedNotes(archiveDir, { status });
      sendJson(res, 200, { proposals });
    },
  },
  {
    method: 'PATCH',
    path: '/api/proposals/:id',
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson, httpError }) {
      const body = await readJsonBody(req);
      const status = typeof body?.status === 'string' ? body.status.trim() : '';
      if (!status) throw httpError(400, 'status is required.');
      const was = body.was && typeof body.was === 'object' ? body.was : null;
      let at = null;
      if (status === 'accepted') {
        const its = (await listProposedNotes(archiveDir)).filter((p) => p.id === params.id);
        const p = its.find((x) => was && x.note === was.note) || its[0];
        if (p && p.status !== status && !ofErrand(p)) {
          at = placeOf(p, await getTextById(archiveDir, chapterOfNote(p)));
          if (!at) return sendJson(res, 409, { error: 'The passage of this note is gone.', gone: true, proposal: p });
        }
      }
      try {
        const proposal = await updateProposedNoteStatus(archiveDir, params.id, status, { was, place: at?.place });
        broadcastArchiveChange(archiveDir, [{ kind: 'proposal', action: 'change', id: params.id }]);
        sendJson(res, 200, { proposal });
      } catch (err) {
        if (!err?.proposal) throw err;
        sendJson(res, 409, { error: err.message, proposal: err.proposal });
      }
    },
  },
  {
    method: 'DELETE',
    path: '/api/proposals/:id',
    async handler(_req, res, { archiveDir, params, sendJson }) {
      const trashed = await deleteProposedNote(archiveDir, params.id);
      broadcastArchiveChange(archiveDir, [{ kind: 'proposal', action: 'removed', id: params.id }]);
      sendJson(res, 200, { trashed });
    },
  },
];

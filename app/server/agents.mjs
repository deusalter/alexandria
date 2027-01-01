import {
  AGENT_IDS,
  AGENT_ISOLATION,
  normalizeAgentId,
  getAgentIsolation,
  assertAgentAllowedOnArchive,
  listAgents,
  classifyCliError,
  setConversationRunner,
  resetConversationRunner,
} from './agents/cli.mjs';
import {
  runConversationTurn,
  keepQuickAnswer,
  keepConversationAsNote,
  stopConversation,
  isConversationRunning,
  computeCrux,
  getConversation,
  listConversations,
  deleteConversation,
  restoreConversation,
  previewConversationOutbound,
  withMemory,
} from './agents/threads.mjs';
import { sanitizeModelId } from './agents/models.mjs';
import { goOn } from './agents/going-on.mjs';

export {
  AGENT_IDS,
  AGENT_ISOLATION,
  getAgentIsolation,
  assertAgentAllowedOnArchive,
  listAgents,
  classifyCliError,
  setConversationRunner,
  resetConversationRunner,
  runConversationTurn,
  keepQuickAnswer,
  keepConversationAsNote,
  stopConversation,
  isConversationRunning,
  computeCrux,
  getConversation,
  listConversations,
  deleteConversation,
  restoreConversation,
  previewConversationOutbound,
  withMemory,
};

function sendJson(res, statusCode, payload) {
  if (res.writableEnded) return;
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

async function readJsonBodyFallback(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

/**
 * Exported: POST /api/summon (also powers conversation follow-up, invite, and retry).
 * Streams SSE events:
 *   started { threadId, turnId, agent, outboundId }
 *   delta { text }
 *   arrangement { id, agent, scope, graph, say, do, refused }  (when agent chooses to rearrange)
 *   done { summon, thread, turn, do, refused, arrangement, memoryUpdates, outbound, ms }
 *   error { message, code, thread?, turn? }
 * With `run`, a name of its own, it goes on when the window that asked is gone (agents/going-on.mjs).
 */
export async function handleSummon(req, res, archiveDir, body, extraOpts = {}) {
  let payload = body;
  if (payload === undefined) {
    try {
      payload = await readJsonBodyFallback(req);
    } catch {
      sendJson(res, 400, { error: 'Invalid JSON request body.' });
      return;
    }
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    sendJson(res, 400, { error: 'Request body must be a JSON object.' });
    return;
  }

  const agent = normalizeAgentId(payload.agent);
  if (!agent) {
    sendJson(res, 400, { error: 'Invalid agent. Expected claude, codex, or antigravity.' });
    return;
  }

  const threadId = typeof extraOpts.threadId === 'string'
    ? extraOpts.threadId
    : (typeof payload.threadId === 'string' && payload.threadId.trim() ? payload.threadId.trim() : null);
  const retry = Boolean(extraOpts.retry || payload.retry);
  const retryTurnId = typeof payload.retryTurnId === 'string' && payload.retryTurnId.trim()
    ? payload.retryTurnId.trim()
    : null;
  const replyToTurnId = typeof payload.replyToTurnId === 'string' && payload.replyToTurnId.trim()
    ? payload.replyToTurnId.trim()
    : null;
  let run;
  try {
    run = goOn(archiveDir, res, { name: payload.run, threadId: threadId?.toLowerCase() });
  } catch (err) {
    sendJson(res, err?.statusCode || 500, { error: err?.message || String(err) });
    return;
  }
  try {
    await answerAs(run, { res, archiveDir, payload, agent, threadId, retry, retryTurnId, replyToTurnId, extraOpts });
  } finally {
    run.end();
  }
}

async function answerAs(run, { res, archiveDir, payload, agent, threadId, retry, retryTurnId, replyToTurnId, extraOpts }) {
  const blind = Boolean(extraOpts.blind || payload.blind);
  const skipCrux = Boolean(extraOpts.skipCrux || payload.skipCrux);
  const rawPrompt = typeof payload.prompt === 'string' ? payload.prompt : '';
  const explain = payload.explain === true
    ? {}
    : (payload.explain && typeof payload.explain === 'object' && !Array.isArray(payload.explain) ? payload.explain : null);
  const quick = Boolean(payload.quick) || String(payload.mode || '').trim().toLowerCase() === 'quick';
  const mode = typeof payload.mode === 'string' && payload.mode.trim() ? payload.mode.trim() : null;
  const horizonHint = payload.horizonHint && typeof payload.horizonHint === 'object' && !Array.isArray(payload.horizonHint)
    ? payload.horizonHint
    : null;

  if (!threadId && !rawPrompt.trim() && !explain) {
    sendJson(res, 400, { error: 'Prompt must be a non-empty string.' });
    return;
  }

  const anchor = payload.anchor && typeof payload.anchor === 'object' ? payload.anchor : null;
  const place = typeof payload.place === 'string' ? payload.place : 'reader';
  const graph = typeof payload.graph === 'string' ? payload.graph : null;
  const state = payload.state && typeof payload.state === 'object' && !Array.isArray(payload.state)
    ? payload.state
    : null;
  let allowRearrange = payload.allowRearrange !== false;
  let useMcp = payload.useMcp !== false;
  const ephemeral = payload.ephemeral === true;
  const trigger = ['quick', 'normal', 'stronger'].includes(payload.trigger) ? payload.trigger : (quick ? 'quick' : 'normal');
  const escalatedKinds = Array.isArray(payload.escalatedKinds)
    ? payload.escalatedKinds.filter((x) => typeof x === 'string' && x.length <= 24).slice(0, 10)
    : [];
  const rawModel = typeof payload.model === 'string' ? payload.model.trim() : '';
  const model = rawModel === 'auto' ? 'auto' : (rawModel ? sanitizeModelId(rawModel) : null);
  if (rawModel && !model) {
    sendJson(res, 400, { error: 'That model name is not valid.' });
    return;
  }

  // Pre-flight check: verify unisolated agent is allowed on this archive, thread exists
  // (if continuing), and anchor is not excluded BEFORE opening SSE so 403/404 return crisp JSON.
  try {
    await assertAgentAllowedOnArchive(archiveDir, agent);
  } catch (err) {
    sendJson(res, err?.statusCode || 403, { error: err?.message || 'This agent is not allowed on this archive.' });
    return;
  }

  let existing = null;
  if (threadId) {
    existing = await getConversation(archiveDir, threadId);
    if (!existing) {
      sendJson(res, 404, { error: `Conversation "${threadId}" not found.` });
      return;
    }
    if (isConversationRunning(archiveDir, threadId)) {
      sendJson(res, 409, { error: 'This conversation already has an answer in progress. Stop it first.' });
      return;
    }
  }

  if (explain || existing?.kind === 'explain' || quick) {
    allowRearrange = false;
    useMcp = false;
  }

  let preflight;
  try {
    preflight = await previewConversationOutbound(archiveDir, {
      agent,
      prompt: rawPrompt,
      anchor,
      threadId,
      place,
      replyToTurnId,
      retry,
      retryTurnId,
      explain,
      quick,
      mode,
      horizonHint,
      blind,
    });
  } catch (err) {
    sendJson(res, err?.statusCode || 400, { error: err?.message || String(err) });
    return;
  }
  if (!preflight.allowed) {
    sendJson(res, preflight.leftOut ? 409 : 403, {
      error: preflight.blockedReason || 'This item is marked never to be sent to agents.',
      ...(preflight.blockedRef ? { private: preflight.blockedRef } : {}),
      ...(preflight.leftOut ? { code: 'left_out', leftOut: preflight.leftOut } : {}),
    });
    return;
  }

  run.open(res);
  const sendSse = run.tell;

  try {
    const result = await runConversationTurn(archiveDir, {
      threadId,
      agent,
      prompt: rawPrompt,
      anchor,
      place,
      graph,
      state,
      replyToTurnId,
      blind,
      skipCrux,
      retry,
      retryTurnId,
      allowRearrange,
      useMcp,
      model,
      explain,
      quick,
      mode,
      horizonHint,
      trigger,
      escalatedKinds,
      ephemeral,
      signal: run.signal,
      runner: extraOpts.runner || null,
      onDelta: (text) => sendSse('delta', { text }),
      onEvent: (name, data) => sendSse(name, data),
    });

    if (ephemeral) {
      sendSse('done', {
        turn: result.turn,
        route: result.route || null,
        outbound: result.outbound,
        ...(result.knows ? { knows: result.knows } : {}),
        ms: result.ms,
      });
      return;
    }

    const thread = await withMemory(archiveDir, result.thread);
    sendSse('done', {
      summon: thread,
      thread,
      turn: thread.turns.find((t) => t.id === result.turn.id),
      route: result.route || null,
      do: result.do,
      refused: result.refused,
      arrangement: result.arrangement,
      memoryUpdates: result.memoryUpdates,
      outbound: result.outbound,
      ...(result.knows ? { knows: result.knows } : {}),
      ...(result.storyUpdated !== undefined ? { storyUpdated: result.storyUpdated } : {}),
      ms: result.ms,
    });
  } catch (err) {
    sendSse('error', {
      message: err?.message || String(err),
      code: err?.errorCode || 'cli_error',
      ...(err?.thread ? { thread: err.thread } : {}),
      ...(err?.turn ? { turn: err.turn } : {}),
    });
  }
}

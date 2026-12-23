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
  stopConversation,
  isConversationRunning,
  computeCrux,
  getConversation,
  conversationNow,
  listConversations,
  deleteConversation,
  restoreConversation,
  previewConversationOutbound,
} from './agents/threads.mjs';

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
  stopConversation,
  isConversationRunning,
  computeCrux,
  getConversation,
  conversationNow,
  listConversations,
  deleteConversation,
  restoreConversation,
  previewConversationOutbound,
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
  const blind = Boolean(extraOpts.blind || payload.blind);
  const skipCrux = Boolean(extraOpts.skipCrux || payload.skipCrux);
  const rawPrompt = typeof payload.prompt === 'string' ? payload.prompt : '';

  if (!threadId && !rawPrompt.trim()) {
    sendJson(res, 400, { error: 'Prompt must be a non-empty string.' });
    return;
  }

  const anchor = payload.anchor && typeof payload.anchor === 'object' ? payload.anchor : null;
  const place = typeof payload.place === 'string' ? payload.place : 'reader';
  const graph = typeof payload.graph === 'string' ? payload.graph : null;
  const state = payload.state && typeof payload.state === 'object' && !Array.isArray(payload.state)
    ? payload.state
    : null;
  const allowRearrange = payload.allowRearrange !== false;
  const useMcp = payload.useMcp !== false;

  // Pre-flight check: verify unisolated agent is allowed on this archive, thread exists
  // (if continuing), and anchor is not excluded BEFORE opening SSE so 403/404 return crisp JSON.
  try {
    await assertAgentAllowedOnArchive(archiveDir, agent);
  } catch (err) {
    sendJson(res, err?.statusCode || 403, { error: err?.message || 'This agent is not allowed on this archive.' });
    return;
  }

  if (threadId) {
    const existing = await getConversation(archiveDir, threadId);
    if (!existing) {
      sendJson(res, 404, { error: `Conversation "${threadId}" not found.` });
      return;
    }
    if (isConversationRunning(threadId)) {
      sendJson(res, 409, { error: 'This conversation already has an answer in progress. Stop it first.' });
      return;
    }
  }

  const preflight = await previewConversationOutbound(archiveDir, {
    agent,
    prompt: rawPrompt,
    anchor,
    threadId,
    place,
    replyToTurnId,
    retry,
    retryTurnId,
  });
  if (!preflight.allowed) {
    sendJson(res, 403, { error: preflight.blockedReason || 'This item is marked never to be sent to agents.' });
    return;
  }

  // Open SSE stream.
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  let ended = false;
  const abortController = new AbortController();

  const sendSse = (eventName, dataObj) => {
    if (ended || res.writableEnded) return;
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(dataObj)}\n\n`);
  };

  const onClose = () => {
    if (!ended) {
      abortController.abort();
    }
  };
  res.on('close', onClose);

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
      signal: abortController.signal,
      runner: extraOpts.runner || null,
      onDelta: (text) => sendSse('delta', { text }),
      onEvent: (name, data) => sendSse(name, data),
    });

    sendSse('done', {
      summon: result.thread,
      thread: result.thread,
      turn: result.turn,
      do: result.do,
      refused: result.refused,
      arrangement: result.arrangement,
      memoryUpdates: result.memoryUpdates,
      outbound: result.outbound,
      ms: result.ms,
    });
  } catch (err) {
    sendSse('error', {
      message: err?.message || String(err),
      code: err?.errorCode || 'cli_error',
      ...(err?.thread ? { thread: err.thread } : {}),
      ...(err?.turn ? { turn: err.turn } : {}),
    });
  } finally {
    ended = true;
    res.off('close', onClose);
    if (!res.writableEnded) res.end();
  }
}

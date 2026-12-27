// HTTP API routes for Alexandria discoveries (auto-discovered by app/server/router.mjs).
// Endpoints agreed with design: mind:
//   GET  /api/discoveries?status=&q=&limit=&cursor=
//   GET  /api/discoveries/settings
//   PUT  /api/discoveries/settings
//   POST /api/discoveries/activity
//   GET  /api/discoveries/candidates
//   GET  /api/discoveries/graph-links
//   POST /api/discoveries/look                  (SSE: looking, then found or none)
//   GET  /api/discoveries/:id
//   POST /api/discoveries/:id/verdict           ({ verdict: kept|contested|dismissed|new, reason?, answer?, agent? })
//   POST /api/discoveries/:id/answer            ({ agent?, reason? })
//   DELETE /api/discoveries/:id                 (moves to trash/discoveries/, never deletes)
//   POST /api/connections/nearby-note           ({ text, ref })
//   POST /api/connections/while-writing         ({ paragraph, manuscriptId?, chapterId?, dismissedRefs? })

import { loadArchive } from '../archive.mjs';
import { broadcastArchiveChange } from '../events.mjs';
import { todayIso } from '../fs-atomic.mjs';
import { nearbyNotes } from '../connections/nearby-notes.mjs';
import { untilGone } from '../http.mjs';
import { API_SECURITY_HEADERS } from '../security.mjs';
import { generateCandidates, isStrongLocalCandidate } from '../connections/candidates.mjs';
import {
  assertIsolatedContestAgent,
  assertIsolatedJudgeAgent,
  buildPrivacyChecker,
  CONTEST_ANSWER_AGENT_IDS,
  JUDGE_AGENT_IDS,
  WHILE_WRITING_AGENT_IDS,
  normalizeAgentId,
} from '../connections/judge.mjs';
import { getConversationRunner } from '../agents/cli.mjs';
import { buildLearningProfile } from '../connections/learning.mjs';
import { getPowerStatus } from '../connections/power.mjs';
import {
  getDiscoveryScheduler,
  recordArchiveActivity,
} from '../connections/scheduler.mjs';
import {
  getDiscovery,
  getDiscoverySettings,
  listDiscoveries,
  trashDiscovery,
  updateDiscoverySettings,
} from '../connections/store.mjs';
import { canonicalPairKey } from '../connections/text-utils.mjs';
import {
  NOT_ASKED,
  abortActiveLooks,
  applyDiscoveryVerdict,
  getDiscoveryGraphLinks,
  isContestAnswerInFlight,
  respondToContestedDiscovery,
} from '../connections/index.mjs';
import {
  abortActiveWhileWriting,
  findWhileWriting,
  forgetWhileWritingTrouble,
  whileWritingTrouble,
  whoIsAsked,
} from '../connections/while-writing.mjs';
import { lookForOne } from '../connections/finding.mjs';
import { nearYours } from '../connections/near.mjs';
import { giveWay, sawPair } from '../connections/thoughts-kept.mjs';
import { CALLS } from '../connections/reads.mjs';

let testRunner = null;
let testPowerProbe = null;

export function setConnectionsTestHooks({ runner = null, powerProbe = null } = {}) {
  testRunner = typeof runner === 'function' ? runner : null;
  testPowerProbe = typeof powerProbe === 'function' ? powerProbe : null;
}

export function resetConnectionsTestHooks() {
  testRunner = null;
  testPowerProbe = null;
}

async function readOptionalJsonBody(req, readRawBody, httpError) {
  const buf = await readRawBody(req, 1024 * 1024);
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

async function buildSettingsPayload(archiveDir) {
  const payload = await discoverySettingsPayload(archiveDir);
  const may = payload.whileWriting;
  const agent = await whoIsAsked(may, testRunner) || may.agent || WHILE_WRITING_AGENT_IDS[0];
  // A yes is given to one agent: with that one gone, nobody has answered for the next.
  const allowed = may.allowed && may.agent !== agent ? null : may.allowed;
  payload.whileWriting = { ...may, allowed, agent, trouble: whileWritingTrouble(archiveDir) };
  return payload;
}

async function discoverySettingsPayload(archiveDir) {
  const sched = getDiscoveryScheduler(archiveDir);
  if (sched && !testPowerProbe) {
    const st = await sched.getStatus();
    return {
      ...st.settings,
      supportedAgents: [...JUDGE_AGENT_IDS],
      answerAgents: [...CONTEST_ANSWER_AGENT_IDS],
      pausedReason: st.pausedReason,
      onBattery: st.onBattery,
      busy: st.busy,
      lastActivityAt: st.lastActivityAt,
      lastRunAt: st.lastRunAt,
    };
  }
  const settings = await getDiscoverySettings(archiveDir);
  const needPower =
    settings.mode === 'daily' && !settings.asks &&
    settings.respectBattery &&
    settings.usedToday < settings.ceiling &&
    settings.foundToday < settings.perDay;
  const power = (needPower || typeof testPowerProbe === 'function')
    ? await getPowerStatus({ probe: testPowerProbe })
    : { onBattery: false, source: 'skipped' };
  let pausedReason = null;
  if (settings.mode === 'off') pausedReason = 'Off until you turn discoveries on.';
  else if (settings.mode === 'ask') pausedReason = 'Only looks when you ask.';
  else if (settings.asks) pausedReason = NOT_ASKED;
  else if (settings.usedToday >= settings.ceiling) pausedReason = `Daily ceiling of ${settings.ceiling} agent calls reached.`;
  else if (settings.foundToday >= settings.perDay) pausedReason = `Daily target of ${settings.perDay} discoveries reached.`;
  else if (settings.respectBattery && power.onBattery) pausedReason = 'Paused while running on battery power.';

  return {
    ...settings,
    supportedAgents: [...JUDGE_AGENT_IDS],
    answerAgents: [...CONTEST_ANSWER_AGENT_IDS],
    pausedReason,
    onBattery: power.onBattery,
    busy: false,
  };
}

export const routes = [
  {
    method: 'GET',
    path: '/api/discoveries',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const status = query.get('status') || '';
      const q = query.get('q') || '';
      const rawLimit = query.get('limit');
      const limit = rawLimit !== null && rawLimit !== '' ? Number(rawLimit) : 40;
      const cursor = query.get('cursor') || '';
      const result = await listDiscoveries(archiveDir, { status, q, limit, cursor });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/discoveries/settings',
    async handler(_req, res, { archiveDir, sendJson }) {
      const payload = await buildSettingsPayload(archiveDir);
      sendJson(res, 200, payload);
    },
  },
  {
    method: 'PUT',
    path: '/api/discoveries/settings',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const writingAgent = body?.whileWriting?.allowed === true
        ? await whoIsAsked((await getDiscoverySettings(archiveDir)).whileWriting, testRunner)
        : null;
      const updated = await updateDiscoverySettings(archiveDir, body, { writingAgent });
      if (updated.mode === 'off') {
        abortActiveLooks(archiveDir, 'Discoveries were turned off.');
      } else if ('agent' in body && updated.asks) {
        abortActiveLooks(archiveDir, NOT_ASKED);
      }
      const sched = getDiscoveryScheduler(archiveDir);
      if (updated.mode !== 'daily' || updated.asks) sched?.abortActive();
      sched?.settingsChanged();
      if (updated.whileWriting.allowed !== true) abortActiveWhileWriting(archiveDir);
      else if (body.whileWriting?.allowed === true) forgetWhileWritingTrouble(archiveDir);
      const payload = await buildSettingsPayload(archiveDir);
      sendJson(res, 200, payload);
    },
  },
  {
    method: 'POST',
    path: '/api/discoveries/activity',
    async handler(req, res, { archiveDir, readRawBody, sendJson, httpError }) {
      const said = await readOptionalJsonBody(req, readRawBody, httpError);
      giveWay(archiveDir);
      const lastActivityAt = said?.looking ? null : recordArchiveActivity(archiveDir); // at a graph: only the reading on this computer waits
      sendJson(res, 200, { ok: true, lastActivityAt });
    },
  },
  {
    method: 'GET',
    path: '/api/discoveries/candidates',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const about = query.get('about') || null;
      const rawLimit = Number(query.get('limit') || 20);
      const limit = Math.min(60, Math.max(1, Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 20));
      const settings = await getDiscoverySettings(archiveDir);
      const localModelName = settings.localEmbeddings?.enabled && settings.localEmbeddings?.model
        ? settings.localEmbeddings.model
        : null;
      const archive = await loadArchive(archiveDir);
      const profile = await buildLearningProfile(archiveDir, { archive, includeTasteDigest: false });
      const privacyChecker = await buildPrivacyChecker(archiveDir, archive);
      const resCand = await generateCandidates(archive, {
        archiveDir,
        about,
        excludeKeys: profile.excludedKeys,
        preferences: profile.preferences,
        localModelName,
        limit: Math.min(120, Math.max(limit * 2, 40)),
        isRefExcluded: privacyChecker.hasExclusions ? privacyChecker.isExcluded : null,
        isCandidateExcluded: privacyChecker.hasExclusions
          ? (c) => privacyChecker.isExcluded(c.left) || privacyChecker.isExcluded(c.right)
          : null,
        localOnlyLimit: limit,
        useCache: true,
      });

      const formatSide = (s) => ({
        ref: s.ref,
        workTitle: s.workTitle,
        ...(s.folder !== undefined ? { folder: s.folder } : {}),
        author: s.author,
        quote: s.quote,
        start: s.start,
        end: s.end,
      });

      const postPrivacy = await buildPrivacyChecker(archiveDir, archive);
      const candidates = [];
      const localOnly = [];
      for (const c of resCand.candidates) {
        if (profile.excludedRefPairs.has(canonicalPairKey(c.left.ref, c.right.ref))) continue;
        const priv = postPrivacy.checkEntries([c.left, c.right]);
        if (!priv.allowed) {
          if (isStrongLocalCandidate(c) && localOnly.length < limit) {
            localOnly.push({
              key: c.key,
              signal: c.signal,
              score: c.score,
              whyLocal: c.whyLocal,
              unjudged: true,
              localOnly: true,
              privateRefs: priv.excluded.map((e) => e.ref).filter(Boolean),
              left: formatSide(c.left),
              right: formatSide(c.right),
            });
          }
          continue;
        }
        if (candidates.length < limit) {
          candidates.push({
            key: c.key,
            signal: c.signal,
            score: c.score,
            whyLocal: c.whyLocal,
            left: formatSide(c.left),
            right: formatSide(c.right),
          });
        }
      }
      for (const c of resCand.localOnlyCandidates || []) {
        if (localOnly.length >= limit) break;
        if (profile.excludedRefPairs.has(canonicalPairKey(c.left.ref, c.right.ref))) continue;
        const priv = postPrivacy.checkEntries([c.left, c.right]);
        if (!priv.allowed && isStrongLocalCandidate(c)) {
          localOnly.push({
            key: c.key,
            signal: c.signal,
            score: c.score,
            whyLocal: c.whyLocal,
            unjudged: true,
            localOnly: true,
            privateRefs: priv.excluded.map((e) => e.ref).filter(Boolean),
            left: formatSide(c.left),
            right: formatSide(c.right),
          });
        }
      }
      sendJson(res, 200, { candidates, localOnly, stats: resCand.stats });
    },
  },
  {
    method: 'POST',
    path: '/api/discoveries/near/shown',
    async handler(req, res, { archiveDir, readJsonBody, sendJson, httpError }) {
      const { key } = await readJsonBody(req);
      if (typeof key !== 'string' || !key || key.length > 2000) throw httpError(400, 'Which pair lay open?');
      await sawPair(archiveDir, key, todayIso());
      sendJson(res, 200, { ok: true });
    },
  },
  {
    method: 'GET',
    path: '/api/discoveries/near',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      sendJson(res, 200, await nearYours(archiveDir, { wait: 1500, open: query.get('open') || '' }));
    },
  },
  {
    method: 'GET',
    path: '/api/discoveries/graph-links',
    async handler(_req, res, { archiveDir, sendJson }) {
      const links = await getDiscoveryGraphLinks(archiveDir);
      sendJson(res, 200, { links });
    },
  },
  {
    method: 'POST',
    path: '/api/discoveries/look',
    async handler(req, res, { archiveDir, readRawBody, httpError }) {
      const { signal } = untilGone(res);
      const body = await readOptionalJsonBody(req, readRawBody, httpError);
      const between = body.between ?? null;
      const about = typeof body.about === 'string' && body.about.trim() ? body.about.trim() : null;
      const maxAttempts = body.maxAttempts !== undefined ? Number(body.maxAttempts) : CALLS.asked;

      let normalizedBetween = null;
      let normalizedAbout = about;
      if (between !== null) {
        if (
          !Array.isArray(between) ||
          (between.length !== 1 && between.length !== 2) ||
          between.some((x) => typeof x !== 'string' || !x.trim())
        ) {
          throw httpError(400, 'between must be a one- or two-element array of passage or book refs.');
        }
        if (between.length === 1) {
          normalizedAbout = between[0].trim();
        } else {
          const a = between[0].trim();
          const b = between[1].trim();
          if (a === b) {
            throw httpError(400, 'Choose two different passages or books.');
          }
          normalizedBetween = [a, b];
        }
      }
      if (!Number.isFinite(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) {
        throw httpError(400, 'maxAttempts must be a number between 1 and 10.');
      }

      const settings = await getDiscoverySettings(archiveDir);
      const rawAgent = body.agent !== undefined && body.agent !== null ? body.agent : settings.agent;
      const chosenAgent = normalizeAgentId(rawAgent);
      if (!chosenAgent) {
        throw httpError(400, 'Invalid agent. Expected claude, codex, or antigravity.');
      }
      if (!testRunner) {
        assertIsolatedJudgeAgent(chosenAgent);
      }

      // Begin SSE stream
      res.writeHead(200, {
        ...API_SECURITY_HEADERS,
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      if (typeof res.flushHeaders === 'function') res.flushHeaders();

      const sendEvent = (name, data) => {
        if (signal.aborted || res.writableEnded) return false;
        res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
        return true;
      };

      try {
        const result = await lookForOne(archiveDir, {
          between: normalizedBetween,
          about: normalizedAbout,
          agent: chosenAgent,
          maxAttempts: Math.min(CALLS.asked, Math.floor(maxAttempts)), // no more than you said yes to
          signal,
          runner: testRunner,
          onLooking: (payload) => {
            if (!sendEvent('looking', payload)) {
              const err = new Error('Discovery stream closed.');
              err.aborted = true;
              throw err;
            }
          },
        });

        if (signal.aborted) return;

        if (result.status === 'found' && result.discovery) {
          sendEvent('found', { discovery: result.discovery, attempts: result.attempts });
        } else {
          sendEvent('none', {
            reason: result.reason || 'No genuine connection found in this check.',
            attempts: result.attempts || 0,
            ...(result.blocked ? { blocked: true } : {}),
            ...(result.ceilingReached ? { ceilingReached: true } : {}),
            ...(result.modeOff ? { modeOff: true } : {}),
            ...(result.asks ? { asks: true } : {}),
            ...(result.aborted ? { aborted: true } : {}),
            ...(result.duplicate ? { duplicate: true, existingDiscoveryId: result.existingDiscoveryId } : {}),
            ...(result.alreadyContested ? { alreadyContested: true, existingDiscoveryId: result.existingDiscoveryId } : {}),
            ...(result.alreadyDismissed ? { alreadyDismissed: true, existingDiscoveryId: result.existingDiscoveryId } : {}),
            ...(result.alreadyLinked ? { alreadyLinked: true } : {}),
            ...(Array.isArray(result.localOnly) && result.localOnly.length > 0 ? { localOnly: result.localOnly } : {}),
          });
        }
      } catch (err) {
        if (!signal.aborted && !res.writableEnded) {
          sendEvent('error', { message: err?.message || 'Discovery check failed.' });
        }
      } finally {
        if (!res.writableEnded) res.end();
      }
    },
  },
  {
    method: 'GET',
    path: '/api/discoveries/:id',
    paramLabels: { id: 'discovery id' },
    async handler(_req, res, { archiveDir, params, sendJson, httpError }) {
      const discovery = await getDiscovery(archiveDir, params.id);
      if (!discovery) throw httpError(404, `Discovery ${params.id} was not found.`);
      sendJson(res, 200, { discovery });
    },
  },
  {
    method: 'POST',
    path: '/api/discoveries/:id/verdict',
    paramLabels: { id: 'discovery id' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const result = await applyDiscoveryVerdict(archiveDir, params.id, {
        verdict: body.verdict,
        reason: body.reason !== undefined ? body.reason : '',
        answer: Boolean(body.answer),
        agent: body.agent || null,
        runner: testRunner,
      });
      const rawClientId = req.headers['x-alexandria-client'];
      const clientId = typeof rawClientId === 'string' && rawClientId.trim() ? rawClientId.trim().slice(0, 128) : null;
      broadcastArchiveChange(archiveDir, [{ kind: 'discovery', action: 'change', id: params.id }], { clientId });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/discoveries/:id/answer',
    paramLabels: { id: 'discovery id' },
    async handler(req, res, { archiveDir, params, readRawBody, sendJson, httpError }) {
      const { signal } = untilGone(res);
      const body = await readOptionalJsonBody(req, readRawBody, httpError);
      const rawClientId = req.headers['x-alexandria-client'];
      const clientId = typeof rawClientId === 'string' && rawClientId.trim() ? rawClientId.trim().slice(0, 128) : null;
      const objection = typeof body.reason === 'string' && body.reason.trim() ? body.reason : null;
      const wantsStream = Boolean(body.stream) || String(req.headers.accept || '').includes('text/event-stream');

      if (!wantsStream) {
        const result = await respondToContestedDiscovery(archiveDir, params.id, {
          agent: body.agent || null,
          objection,
          runner: testRunner,
          signal,
        });
        if (result.answer) {
          broadcastArchiveChange(archiveDir, [{ kind: 'discovery', action: 'change', id: params.id }], { clientId });
        }
        if (!signal.aborted && !res.writableEnded) {
          const status = result.ceilingReached ? 429 : 200;
          sendJson(res, status, result);
        }
        return;
      }

      // Validate upfront before opening SSE headers so 400/404/409 stay real HTTP errors
      const existing = await getDiscovery(archiveDir, params.id);
      if (!existing) throw httpError(404, `Discovery ${params.id} was not found.`);
      if (existing.status !== 'contested') {
        throw httpError(400, 'Only a contested discovery can be answered.');
      }
      const hasStoredReason = Boolean(
        objection ||
        (typeof existing.response === 'string' && existing.response.trim()) ||
        (typeof existing.response?.text === 'string' && existing.response.text.trim())
      );
      if (!hasStoredReason) {
        throw httpError(400, 'A contested discovery needs a reason before an agent can answer it.');
      }
      const ownerAgent = normalizeAgentId(existing.agent);
      const requestedAgent = body.agent != null && String(body.agent).trim() ? normalizeAgentId(body.agent) : null;
      if (body.agent != null && String(body.agent).trim() && !requestedAgent) {
        throw httpError(400, 'Invalid agent.');
      }
      if (ownerAgent && requestedAgent && requestedAgent !== ownerAgent) {
        throw httpError(400, `This discovery was made by ${ownerAgent}; only ${ownerAgent} can answer it.`);
      }
      const settings = await getDiscoverySettings(archiveDir);
      const chosenAgent = ownerAgent || requestedAgent || normalizeAgentId(settings.agent) || 'claude';
      if (!testRunner && !getConversationRunner()) {
        assertIsolatedContestAgent(chosenAgent);
      }
      if (isContestAnswerInFlight(archiveDir, params.id)) {
        throw httpError(409, 'This discovery is already being answered.');
      }

      res.writeHead(200, {
        ...API_SECURITY_HEADERS,
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      if (typeof res.flushHeaders === 'function') res.flushHeaders();

      const sendEvent = (name, data) => {
        if (signal.aborted || res.writableEnded) return false;
        res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
        return true;
      };

      sendEvent('started', { discoveryId: existing.id, agent: chosenAgent });

      try {
        const result = await respondToContestedDiscovery(archiveDir, params.id, {
          agent: chosenAgent,
          objection,
          runner: testRunner,
          signal,
          onDelta: (text) => {
            if (text) sendEvent('delta', { text });
          },
        });
        if (result.answer) {
          broadcastArchiveChange(archiveDir, [{ kind: 'discovery', action: 'change', id: params.id }], { clientId });
        }
        if (!signal.aborted && !res.writableEnded) {
          sendEvent('done', result);
        }
      } catch (err) {
        if (!signal.aborted && !res.writableEnded) {
          sendEvent('error', {
            message: err?.message || 'Could not answer this discovery.',
            ...(err?.errorCode ? { code: err.errorCode } : {}),
          });
        }
      } finally {
        if (!res.writableEnded) res.end();
      }
    },
  },
  {
    method: 'DELETE',
    path: '/api/discoveries/:id',
    paramLabels: { id: 'discovery id' },
    async handler(req, res, { archiveDir, params, sendJson }) {
      const result = await trashDiscovery(archiveDir, params.id);
      const rawClientId = req.headers['x-alexandria-client'];
      const clientId = typeof rawClientId === 'string' && rawClientId.trim() ? rawClientId.trim().slice(0, 128) : null;
      broadcastArchiveChange(archiveDir, [{ kind: 'discovery', action: 'remove', id: params.id }], { clientId });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/connections/nearby-note',
    async handler(req, res, { archiveDir, readJsonBody, sendJson, httpError }) {
      const { signal } = untilGone(res);
      const { text, ref } = await readJsonBody(req) || {};
      if (typeof text !== 'string' || typeof ref !== 'string' || !/^(?:note:.+|ms-[^/]+\/\d+)$/.test(ref)) {
        throw httpError(400, 'Expected the words of a note or paragraph and its reference.');
      }
      // Strictly local. In particular, never pass this result to the while-writing judge.
      const [first] = await nearbyNotes(archiveDir, { text, ref, limit: 1, signal });
      const item = first && first.terms.length >= 3 && first.score >= 0.68 ? first : null;
      sendJson(res, 200, { item });
    },
  },
  {
    method: 'POST',
    path: '/api/connections/while-writing',
    async handler(req, res, { archiveDir, readJsonBody, sendJson, httpError }) {
      const { signal } = untilGone(res);
      const body = await readJsonBody(req);
      if (typeof body.paragraph !== 'string') {
        throw httpError(400, 'paragraph must be a string.');
      }
      if (body.manuscriptId !== undefined && body.manuscriptId !== null && typeof body.manuscriptId !== 'string') {
        throw httpError(400, 'manuscriptId must be a string.');
      }
      if (body.chapterId !== undefined && body.chapterId !== null && typeof body.chapterId !== 'string') {
        throw httpError(400, 'chapterId must be a string.');
      }
      if (body.dismissedRefs !== undefined && (!Array.isArray(body.dismissedRefs) || body.dismissedRefs.some((x) => typeof x !== 'string'))) {
        throw httpError(400, 'dismissedRefs must be an array of strings.');
      }

      const result = await findWhileWriting(archiveDir, {
        paragraph: body.paragraph,
        manuscriptId: body.manuscriptId || null,
        chapterId: body.chapterId || null,
        dismissedRefs: body.dismissedRefs || [],
        runner: testRunner,
        signal,
      });
      if (!res.writableEnded) sendJson(res, 200, result);
    },
  },
];

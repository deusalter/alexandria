// While-writing consent still lives in discovery settings.
//   GET, PUT /api/discoveries/settings
//   POST /api/connections/nearby-note           ({ text, ref })
//   POST /api/connections/while-writing         ({ paragraph, manuscriptId?, chapterId?, dismissedRefs? })

import { marginNote } from '../connections/margin.mjs';
import { untilGone } from '../http.mjs';
import {
  CONTEST_ANSWER_AGENT_IDS,
  JUDGE_AGENT_IDS,
  WHILE_WRITING_AGENT_IDS,
} from '../connections/judge.mjs';
import {
  getDiscoverySettings,
  updateDiscoverySettings,
} from '../connections/store.mjs';
import {
  abortActiveWhileWriting,
  findWhileWriting,
  forgetWhileWritingTrouble,
  whileWritingTrouble,
  whoIsAsked,
} from '../connections/while-writing.mjs';

let testRunner = null;

export function setConnectionsTestHooks({ runner = null } = {}) {
  testRunner = typeof runner === 'function' ? runner : null;
}

export function resetConnectionsTestHooks() {
  testRunner = null;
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
  const settings = await getDiscoverySettings(archiveDir);
  return {
    ...settings,
    supportedAgents: [...JUDGE_AGENT_IDS],
    answerAgents: [...CONTEST_ANSWER_AGENT_IDS],
    busy: false,
  };
}

export const routes = [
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
      if (updated.whileWriting.allowed !== true) abortActiveWhileWriting(archiveDir);
      else if (body.whileWriting?.allowed === true) forgetWhileWritingTrouble(archiveDir);
      const payload = await buildSettingsPayload(archiveDir);
      sendJson(res, 200, payload);
    },
  },
  {
    method: 'POST',
    path: '/api/connections/nearby-note',
    async handler(req, res, { archiveDir, readJsonBody, sendJson, httpError }) {
      const { signal } = untilGone(res);
      const { text, ref, open } = await readJsonBody(req) || {};
      if (typeof text !== 'string' || typeof ref !== 'string' || !/^(?:note:.+|ms-[^/]+\/\d+)$/.test(ref)) {
        throw httpError(400, 'Expected the words of a note or paragraph and its reference.');
      }
      // Strictly local. In particular, never pass this result to the while-writing judge.
      const item = await marginNote(archiveDir, { text, ref, open, signal });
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

// Answers that go on without their window (agents/going-on.mjs).
import { hearAnswer, stopAnswer } from '../agents/going-on.mjs';
import { whatWentOn } from '../arrange.mjs';

const paramLabels = { name: 'answer name' };
export const routes = [
  { method: 'POST', path: '/api/answers/left', async handler(_req, res, { archiveDir, sendJson }) { sendJson(res, 200, await whatWentOn(archiveDir)); } },
  {
    method: 'GET', path: '/api/answers/:name', paramLabels,
    async handler(_req, res, { archiveDir, params, sendJson }) { if (!hearAnswer(archiveDir, params.name, res)) sendJson(res, 404, { error: 'That answer is not being given now.' }); },
  },
  { method: 'POST', path: '/api/answers/:name/stop', paramLabels, async handler(_req, res, { archiveDir, params, sendJson }) { sendJson(res, 200, stopAnswer(archiveDir, params.name)); } },
];

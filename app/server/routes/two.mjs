import { askTwo, decideTwo, getTwo, goOnTwo, planTwo, stopTwo } from '../agents/two.mjs';

const paramLabels = { id: 'conversation id', turn: 'turn id', claim: 'claim id' };
const route = (method, path, status, fn) => ({
  method,
  path,
  paramLabels,
  async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
    sendJson(res, status, await fn(archiveDir, params, method === 'GET' ? null : await readJsonBody(req)));
  },
});

export const routes = [
  route('POST', '/api/two/plan', 200, (dir, _p, body) => planTwo(dir, body)),
  route('POST', '/api/two', 202, async (dir, _p, body) => ({ conversation: await askTwo(dir, body) })),
  route('GET', '/api/two/:id', 200, async (dir, p) => ({ conversation: await getTwo(dir, p.id) })),
  route('POST', '/api/two/:id/go-on', 202, async (dir, p, body) => ({ conversation: await goOnTwo(dir, p.id, body) })),
  route('POST', '/api/two/:id/stop', 200, async (dir, p, body) => ({ conversation: await stopTwo(dir, p.id, body?.agent) })),
  route('PUT', '/api/two/:id/claims/:turn/:claim', 200, async (dir, p, body) => ({ conversation: await decideTwo(dir, p.id, p.turn, p.claim, body) })),
];

import { castFor, saySo } from '../people/index.mjs';

const labels = { id: 'manuscript id' };
export const routes = [
  { method: 'GET', path: '/api/manuscripts/:id/people', paramLabels: labels, async handler(_req, res, { archiveDir, params, query, sendJson }) { sendJson(res, 200, await castFor(archiveDir, params.id, { now: (query.get ? query.get('now') : query.now) === '1' })); } },
  { method: 'PUT', path: '/api/manuscripts/:id/people', paramLabels: labels, async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) { const { status, ...body } = await saySo(archiveDir, params.id, await readJsonBody(req)); sendJson(res, status, body); } },
];

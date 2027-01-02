import { getState, getStateWithMeta, putState } from '../writes.mjs';
import { wrapState } from '../http.mjs';

export const routes = [
  {
    method: 'GET',
    path: '/api/state',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      if (query.get('meta') === '1') {
        sendJson(res, 200, await getStateWithMeta(archiveDir));
        return;
      }
      const state = await getState(archiveDir);
      sendJson(res, 200, wrapState(state));
    },
  },
  {
    method: 'PUT',
    path: '/api/state',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      sendJson(res, 200, await putState(archiveDir, body));
    },
  },
];

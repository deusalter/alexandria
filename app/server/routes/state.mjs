import { getState, putState } from '../writes.mjs';
import { wrapState } from '../http.mjs';

export const routes = [
  {
    method: 'GET',
    path: '/api/state',
    async handler(_req, res, { archiveDir, sendJson }) {
      const state = await getState(archiveDir);
      sendJson(res, 200, wrapState(state));
    },
  },
  {
    method: 'PUT',
    path: '/api/state',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const state = await putState(archiveDir, body);
      sendJson(res, 200, wrapState(state));
    },
  },
];

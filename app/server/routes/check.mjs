import { getCheck, resolveCheck, runCheck } from '../check/index.mjs';

export const routes = [
  {
    method: 'GET',
    path: '/api/archive/check',
    async handler(_req, res, { archiveDir, sendJson }) {
      sendJson(res, 200, await getCheck(archiveDir));
    },
  },
  {
    method: 'POST',
    path: '/api/archive/check',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      await runCheck(archiveDir, { full: body?.full === true });
      sendJson(res, 200, await getCheck(archiveDir));
    },
  },
  {
    method: 'POST',
    path: '/api/archive/check/resolve',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      try {
        sendJson(res, 200, await resolveCheck(archiveDir, body));
      } catch (err) {
        if (!err?.items) throw err;
        sendJson(res, 409, { error: err.message, items: err.items });
      }
    },
  },
];

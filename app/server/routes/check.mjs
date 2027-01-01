import { claimNotices, getCheck, resolveCheck, runCheck } from '../check/index.mjs';
import { getVectors, missingFromApp } from '../vectors-fetch.mjs';
import { noBackup } from './export.mjs';

/** What needs you, and apart from it what is missing from the app itself. */
const listed = async (archiveDir) => ({ ...(await getCheck(archiveDir)), app: await missingFromApp(archiveDir) });

export const routes = [
  {
    method: 'GET',
    path: '/api/archive/check',
    async handler(_req, res, { archiveDir, sendJson }) {
      const none = await noBackup(archiveDir);
      sendJson(res, 200, { ...(await listed(archiveDir)), ...(none ? { noBackup: none } : {}) });
    },
  },
  {
    method: 'POST',
    path: '/api/archive/check',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      await runCheck(archiveDir, { full: body?.full === true });
      sendJson(res, 200, await listed(archiveDir));
    },
  },
  {
    method: 'POST',
    path: '/api/archive/check/notice',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      sendJson(res, 200, { ids: await claimNotices(archiveDir, body?.ids) });
    },
  },
  {
    method: 'POST',
    path: '/api/archive/check/resolve',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      try {
        sendJson(res, 200, { ...(await resolveCheck(archiveDir, body)), app: await missingFromApp(archiveDir) });
      } catch (err) {
        if (!err?.items) throw err;
        sendJson(res, 409, { error: err.message, items: err.items, app: await missingFromApp(archiveDir) });
      }
    },
  },
  {
    method: 'POST',
    path: '/api/app/vectors',
    async handler(_req, res, { archiveDir, sendJson }) {
      try {
        await getVectors(archiveDir);
      } catch (err) {
        console.error(`The word vectors could not be fetched: ${err?.message || err}`);
        return sendJson(res, 502, { error: 'The file could not be fetched.' });
      }
      sendJson(res, 200, { ...(await listed(archiveDir)), done: 'Search by meaning is on.' });
    },
  },
];

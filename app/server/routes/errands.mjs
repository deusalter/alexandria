import {
  decideClaim,
  getErrand,
  isRemoved,
  listErrands,
  planErrand,
  removeErrand,
  restoreErrand,
  resumeErrand,
  seenErrand,
  sendErrand,
  stopErrand,
} from '../agents/errands.mjs';

const paramLabels = { id: 'errand id', claim: 'claim id' };

export const routes = [
  {
    method: 'GET',
    path: '/api/errands',
    async handler(_req, res, { archiveDir, sendJson }) {
      sendJson(res, 200, { errands: await listErrands(archiveDir) });
    },
  },
  {
    method: 'POST',
    path: '/api/errands',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      sendJson(res, 202, { errand: await sendErrand(archiveDir, await readJsonBody(req)) });
    },
  },
  {
    method: 'POST',
    path: '/api/errands/plan',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      sendJson(res, 200, await planErrand(archiveDir, await readJsonBody(req)));
    },
  },
  {
    method: 'POST',
    path: '/api/errands/restore',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      sendJson(res, 200, { errand: await restoreErrand(archiveDir, (await readJsonBody(req))?.id) });
    },
  },
  {
    method: 'GET',
    path: '/api/errands/:id',
    paramLabels,
    async handler(_req, res, { archiveDir, params, sendJson }) {
      try {
        sendJson(res, 200, { errand: await getErrand(archiveDir, params.id) });
      } catch (err) {
        if (err.statusCode !== 404 || !(await isRemoved(archiveDir, params.id))) throw err;
        sendJson(res, 404, { error: 'You removed this errand.', removed: true });
      }
    },
  },
  {
    method: 'DELETE',
    path: '/api/errands/:id',
    paramLabels,
    async handler(_req, res, { archiveDir, params, sendJson }) {
      sendJson(res, 200, await removeErrand(archiveDir, params.id));
    },
  },
  {
    method: 'POST',
    path: '/api/errands/:id/stop',
    paramLabels,
    async handler(_req, res, { archiveDir, params, sendJson }) {
      sendJson(res, 200, { errand: await stopErrand(archiveDir, params.id) });
    },
  },
  {
    method: 'POST',
    path: '/api/errands/:id/go-on',
    paramLabels,
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      sendJson(res, 202, { errand: await resumeErrand(archiveDir, params.id, await readJsonBody(req)) });
    },
  },
  {
    method: 'POST',
    path: '/api/errands/:id/seen',
    paramLabels,
    async handler(_req, res, { archiveDir, params, sendJson }) {
      sendJson(res, 200, { errand: await seenErrand(archiveDir, params.id) });
    },
  },
  {
    method: 'PUT',
    path: '/api/errands/:id/claims/:claim',
    paramLabels,
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      const { state, passage } = (await readJsonBody(req)) || {};
      sendJson(res, 200, { errand: await decideClaim(archiveDir, params.id, params.claim, state, passage) });
    },
  },
];

import { addGuide, guideFor } from '../guide.mjs';
import { addStarter, listStarters } from '../starters.mjs';

export const routes = [
  {
    method: 'GET',
    path: '/api/starters',
    async handler(_req, res, { archiveDir, sendJson }) {
      sendJson(res, 200, { books: await listStarters(archiveDir), guide: await guideFor(archiveDir) });
    },
  },
  {
    method: 'POST',
    path: '/api/guide',
    async handler(_req, res, { archiveDir, sendJson }) {
      sendJson(res, 200, await addGuide(archiveDir));
    },
  },
  {
    method: 'POST',
    path: '/api/starters/:name',
    paramLabels: { name: 'book name' },
    async handler(_req, res, { archiveDir, params, sendJson }) {
      sendJson(res, 200, await addStarter(archiveDir, params.name));
    },
  },
];

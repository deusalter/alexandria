// The morning page an agent made for a day: GET /api/morning?day=YYYY-MM-DD → { page } or { page: null }.
import { readMorning } from '../morning.mjs';

export const routes = [
  {
    method: 'GET',
    path: '/api/morning',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const page = await readMorning(archiveDir, query.get('day'));
      sendJson(res, 200, { page: page && { day: page.day, agent: page.agent, do: page.do } });
    },
  },
];

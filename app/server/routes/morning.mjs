// The morning page an agent made for a day: GET /api/morning?day=YYYY-MM-DD → { page } or { page: null }.
// What you wrote some time ago, for the page of a day: GET /api/morning/note?day=YYYY-MM-DD, or with &id= the one that stands on it → { notes }.
import { readMorning } from '../morning.mjs';
import { olderNotes } from '../older-note.mjs';

export const routes = [
  {
    method: 'GET',
    path: '/api/morning',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const page = await readMorning(archiveDir, query.get('day'));
      sendJson(res, 200, { page: page && { day: page.day, agent: page.agent, do: page.do } });
    },
  },
  {
    method: 'GET',
    path: '/api/morning/note',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      sendJson(res, 200, { notes: await olderNotes(archiveDir, { day: query.get('day'), id: query.get('id') }) });
    },
  },
];

import { subscribeArchiveEvents } from '../events.mjs';

function parseLastEventId(req, url) {
  const raw = req.headers['last-event-id'] ?? url.searchParams.get('lastEventId');
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(String(raw).trim());
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

export const routes = [
  {
    method: 'GET',
    path: '/api/events',
    async handler(req, res, { archiveDir, url }) {
      const lastEventId = parseLastEventId(req, url);
      subscribeArchiveEvents(archiveDir, req, res, { lastEventId });
    },
  },
];

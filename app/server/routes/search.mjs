import { placesIn, searchArchive } from '../search.mjs';
import { inTurn } from '../turns.mjs';

export const routes = [
  {
    method: 'GET',
    path: '/api/search',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const kinds = query.getAll('kind');
      const result = await inTurn(res, () => searchArchive(archiveDir, {
        q: query.get('q') || '',
        limit: query.get('limit'),
        offset: query.get('offset'),
        kind: kinds.length > 1 ? kinds : (kinds[0] || null),
        workId: query.get('workId') || query.get('work') || null,
        manuscript: query.get('manuscript') || null,
        author: query.get('author') || null,
        order: query.get('order') || 'relevance',
      }));
      if (result) sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/search/places',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const result = await inTurn(res, () => placesIn(archiveDir, query.get('work') || '', query.get('q') || ''));
      if (result) sendJson(res, 200, result);
    },
  },
];

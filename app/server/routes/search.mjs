import { placesIn, readyWords, searchForgiving } from '../search.mjs';
import { nearestTo } from '../search-nearest.mjs';
import { inTurn } from '../turns.mjs';

export const routes = [
  {
    method: 'GET',
    path: '/api/search',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const kinds = query.getAll('kind');
      const result = await inTurn(res, () => searchForgiving(archiveDir, {
        q: query.get('q') || '',
        typed: query.get('typed') || '', // as typed: found hardly at all, a letter may be put right
        limit: query.get('limit'),
        offset: query.get('offset'),
        kind: kinds.length > 1 ? kinds : (kinds[0] || null),
        workId: query.get('workId') || query.get('work') || null,
        manuscript: query.get('manuscript') || null,
        author: query.get('author') || null,
        order: query.get('order') || 'relevance',
      }));
      if (result) sendJson(res, 200, result);
      if (result && query.get('typed')) readyWords(archiveDir);
    },
  },
  {
    method: 'GET',
    path: '/api/search/nearest',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const result = await inTurn(res, () => nearestTo(archiveDir, query.get('q') || ''));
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

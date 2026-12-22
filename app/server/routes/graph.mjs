import { getCachedGraph, getLinksForRef } from '../graph-cache.mjs';
import { getGraphTimeline } from '../graph-days.mjs';

export const routes = [
  {
    method: 'GET',
    path: '/api/graph',
    async handler(_req, res, { archiveDir, url, sendJson }) {
      const rawSeed = url.searchParams.get('seed');
      const seed = rawSeed !== null && rawSeed !== '' && Number.isFinite(Number(rawSeed))
        ? Math.trunc(Number(rawSeed))
        : 1;
      const group = url.searchParams.get('group') || null;
      const rawNotesOffset = url.searchParams.get('notesOffset');
      const rawNotesLimit = url.searchParams.get('notesLimit');
      const notesOffset = rawNotesOffset !== null && rawNotesOffset !== '' ? Number(rawNotesOffset) : null;
      const notesLimit = rawNotesLimit !== null && rawNotesLimit !== '' ? Number(rawNotesLimit) : null;
      const graph = await getCachedGraph(archiveDir, { seed, group, notesOffset, notesLimit });
      if (!graph) {
        sendJson(res, 404, { error: 'Graph group not found.' });
        return;
      }
      sendJson(res, 200, graph);
    },
  },
  {
    // The same graph, with the day each node and tie came into the archive
    method: 'GET',
    path: '/api/graph/timeline',
    async handler(_req, res, { archiveDir, url, sendJson }) {
      const rawSeed = url.searchParams.get('seed');
      const seed = rawSeed !== null && rawSeed !== '' && Number.isFinite(Number(rawSeed))
        ? Math.trunc(Number(rawSeed))
        : 1;
      const graph = await getGraphTimeline(archiveDir, { seed, group: url.searchParams.get('group') || null });
      if (!graph) {
        sendJson(res, 404, { error: 'Graph group not found.' });
        return;
      }
      sendJson(res, 200, graph);
    },
  },
  {
    method: 'GET',
    path: '/api/links',
    async handler(_req, res, { archiveDir, url, sendJson }) {
      const ref = (url.searchParams.get('ref') || '').trim();
      if (!ref) {
        sendJson(res, 400, { error: 'Query parameter ref is required.' });
        return;
      }
      const rawLimit = url.searchParams.get('limit');
      const limit = rawLimit !== null && rawLimit !== '' ? Number(rawLimit) : 50;
      const links = await getLinksForRef(archiveDir, ref, { limit });
      sendJson(res, 200, links);
    },
  },
];

import { sendJsonBytes } from '../http.mjs';
import { getCachedGraph, getLinksForRef } from '../graph-cache.mjs';
import { getGraphTimeline } from '../graph-days.mjs';
import { keepSight, lastSight, MOST_BYTES } from '../graph-sight.mjs';
import { getPlaces, keepPlaces, MOST_BYTES as PLACES_MOST_BYTES } from '../graph-places.mjs';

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
      const shape = url.searchParams.get('shape') === 'atlas' ? 'atlas' : null;
      const allowStale = shape === 'atlas' && url.searchParams.get('stale') === '1';
      const allowSkeleton = allowStale && url.searchParams.get('skeleton') === '1';
      const rawNotesOffset = url.searchParams.get('notesOffset');
      const rawNotesLimit = url.searchParams.get('notesLimit');
      const notesOffset = rawNotesOffset !== null && rawNotesOffset !== '' ? Number(rawNotesOffset) : null;
      const notesLimit = rawNotesLimit !== null && rawNotesLimit !== '' ? Number(rawNotesLimit) : null;
      const result = await getCachedGraph(archiveDir, {
        encoded: true,
        seed,
        group,
        shape,
        notesOffset,
        notesLimit,
        allowStale,
        allowSkeleton,
        withMeta: allowStale,
      });
      const graph = allowStale ? result?.graph : result;
      if (!graph) {
        sendJson(res, 404, { error: 'Graph group not found.' });
        return;
      }
      const extraHeaders = allowStale && result?.stale
        ? {
            'X-Graph-Stale': '1',
            'X-Graph-Revision': String(result.revision || 0),
            ...(result.skeleton ? { 'X-Graph-Skeleton': '1' } : {}),
          }
        : {};
      if (Buffer.isBuffer(graph)) sendJsonBytes(res, 200, graph, extraHeaders);
      else sendJson(res, 200, graph);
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
      const shape = url.searchParams.get('shape') === 'atlas' ? 'atlas' : null;
      const graph = await getGraphTimeline(archiveDir, { seed, shape, group: url.searchParams.get('group') || null });
      if (!graph) {
        sendJson(res, 404, { error: 'Graph group not found.' });
        return;
      }
      sendJson(res, 200, graph);
    },
  },
  {
    // What a graph looked like the last time it opened, for while it is being drawn again
    method: 'GET',
    path: '/api/graph/sight',
    async handler(_req, res, { archiveDir, query }) {
      const picture = await lastSight(archiveDir, query.get('graph'), query.get('theme'), query.get('light'), query.get('v'));
      if (!picture) return void res.writeHead(204, { 'Cache-Control': 'no-store' }).end();
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': String(picture.length), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(picture);
    },
  },
  {
    method: 'POST',
    path: '/api/graph/sight',
    async handler(req, res, { archiveDir, query, readRawBody, sendJson }) {
      await keepSight(archiveDir, query.get('graph'), query.get('theme'), query.get('light'), await readRawBody(req, MOST_BYTES), query.get('v'));
      sendJson(res, 201, { kept: true });
    },
  },
  {
    // Cached node/land positions and camera view for a graph (204 when none cached)
    method: 'GET',
    path: '/api/graph/places',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const places = await getPlaces(archiveDir, query.get('graph'));
      if (!places) return void res.writeHead(204, { 'Cache-Control': 'no-store' }).end();
      sendJson(res, 200, places);
    },
  },
  {
    method: 'PUT',
    path: '/api/graph/places',
    async handler(req, res, { archiveDir, query, readJsonBody, sendJson }) {
      const saved = await keepPlaces(archiveDir, query.get('graph'), await readJsonBody(req, PLACES_MOST_BYTES));
      sendJson(res, 200, saved);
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

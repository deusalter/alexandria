import {
  getArchiveHealth,
  getTextById,
  getTextsByIds,
  getWorkById,
  getWorkTexts,
} from '../archive.mjs';
import { buildCorpusData, buildCorpusScript } from '../corpus.mjs';
import { API_SECURITY_HEADERS } from '../security.mjs';

const MAX_BATCH_TEXT_IDS = 20;

export const routes = [
  {
    method: 'GET',
    path: '/api/health',
    async handler(_req, res, { archiveDir, sendJson }) {
      const health = await getArchiveHealth(archiveDir);
      sendJson(res, 200, health);
    },
  },
  {
    method: 'GET',
    path: '/api/corpus.js',
    async handler(_req, res, { archiveDir, query }) {
      const mode = (query.get('mode') || '').toLowerCase();
      const includeBlocks = mode !== 'lean';
      const script = await buildCorpusScript(archiveDir, { includeBlocks });
      const output =
        query.get('format') === 'esm'
          ? `${String(script)}\nexport default globalThis.ALEXANDRIA;\n`
          : String(script);
      const body = Buffer.from(output, 'utf8');
      res.writeHead(200, {
        ...API_SECURITY_HEADERS,
        'Content-Type': 'application/javascript; charset=utf-8',
        'Content-Length': String(body.length),
        'Cache-Control': 'no-store',
      });
      res.end(body);
    },
  },
  {
    method: 'GET',
    path: '/api/corpus.json',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const mode = (query.get('mode') || 'lean').toLowerCase();
      const includeBlocks = mode === 'full';
      const data = await buildCorpusData(archiveDir, { includeBlocks });
      sendJson(res, 200, data);
    },
  },
  {
    method: 'GET',
    path: '/api/texts',
    async handler(_req, res, { archiveDir, query, httpError, sendJson }) {
      const rawIds = query.get('ids');
      if (!rawIds || !rawIds.trim()) {
        throw httpError(400, 'Query parameter "ids" is required.');
      }
      const ids = [...new Set(rawIds.split(',').map((s) => s.trim()).filter(Boolean))];
      if (ids.length === 0) {
        throw httpError(400, 'Query parameter "ids" must contain at least one text id.');
      }
      if (ids.length > MAX_BATCH_TEXT_IDS) {
        throw httpError(400, `At most ${MAX_BATCH_TEXT_IDS} chapter ids may be requested at once.`);
      }
      const texts = await getTextsByIds(archiveDir, ids);
      sendJson(res, 200, { texts });
    },
  },
  {
    method: 'GET',
    path: '/api/texts/:id',
    paramLabels: { id: 'text id' },
    async handler(_req, res, { archiveDir, params, httpError, sendJson }) {
      const text = await getTextById(archiveDir, params.id);
      if (!text) {
        throw httpError(404, 'Chapter not found.');
      }
      sendJson(res, 200, text);
    },
  },
  {
    method: 'GET',
    path: '/api/works/:id/texts',
    paramLabels: { id: 'work id' },
    async handler(_req, res, { archiveDir, params, query, httpError, sendJson }) {
      const work = await getWorkById(archiveDir, params.id);
      if (!work) {
        throw httpError(404, 'Work not found.');
      }
      const includeBlocks = (query.get('include') || '').toLowerCase() === 'blocks';
      const texts = await getWorkTexts(archiveDir, work.id, { includeBlocks });
      sendJson(res, 200, { workId: work.id, texts });
    },
  },
];

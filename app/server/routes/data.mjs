import zlib from 'node:zlib';
import {
  getArchiveHealth,
  getTextById,
  getTextsByIds,
  getWorkById,
  getWorkTexts,
  searchTextsByName,
} from '../archive.mjs';
import { buildCorpusData, buildCorpusScript } from '../corpus.mjs';

const MAX_BATCH_TEXT_IDS = 20;
const FULL_CORPUS_MAX_CHAPTERS = 2000;
const GZIP_MIN_BYTES = 16384;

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
    async handler(req, res, { archiveDir, query, sendJson }) {
      const mode = (query.get('mode') || '').toLowerCase();
      const isGraphMode = mode === 'graph';
      const isLeanMode = mode === 'lean';
      const includeBlocks = !isLeanMode && !isGraphMode;
      if (includeBlocks && query.get('force') !== '1') {
        const health = await getArchiveHealth(archiveDir);
        const chapterCount = (health && health.counts && health.counts.texts) || 0;
        if (chapterCount > FULL_CORPUS_MAX_CHAPTERS) {
          sendJson(res, 413, {
            error: `This archive has ${chapterCount} chapters, which is too large for a full /api/corpus.js load. Use /api/corpus.js?mode=lean (or ?mode=graph for graph views) with /api/works/:id/texts, /api/texts/:id, and /api/graph instead.`,
          });
          return;
        }
      }
      const script = await buildCorpusScript(archiveDir, {
        mode: isGraphMode ? 'graph' : (isLeanMode ? 'lean' : 'full'),
        includeBlocks,
        includeTexts: includeBlocks,
        includeGraph: includeBlocks || isGraphMode,
      });
      let body = Buffer.from(String(script), 'utf8');
      const headers = {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-store',
        Vary: 'Accept-Encoding',
      };
      const acceptEnc = String(req.headers['accept-encoding'] || '');
      if (body.length >= GZIP_MIN_BYTES && /\bgzip\b/i.test(acceptEnc)) {
        body = zlib.gzipSync(body, { level: 1 });
        headers['Content-Encoding'] = 'gzip';
      }
      headers['Content-Length'] = String(body.length);
      res.writeHead(200, headers);
      res.end(body);
    },
  },
  {
    method: 'GET',
    path: '/api/corpus.json',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const mode = (query.get('mode') || 'lean').toLowerCase();
      const includeBlocks = mode === 'full';
      const includeTexts = includeBlocks || query.get('include') === 'texts';
      const data = await buildCorpusData(archiveDir, { includeBlocks, includeTexts });
      sendJson(res, 200, data);
    },
  },
  {
    method: 'GET',
    path: '/api/texts',
    async handler(_req, res, { archiveDir, query, httpError, sendJson }) {
      const q = query.get('q');
      if (q !== null) {
        const limit = Number(query.get('limit') || 40);
        const texts = await searchTextsByName(archiveDir, q, { limit });
        sendJson(res, 200, { texts });
        return;
      }
      const rawIds = query.get('ids');
      if (!rawIds || !rawIds.trim()) {
        throw httpError(400, 'Query parameter "ids" or "q" is required.');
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

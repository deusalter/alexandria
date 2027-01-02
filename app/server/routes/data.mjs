import { promisify } from 'node:util';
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
import { API_SECURITY_HEADERS } from '../security.mjs';
import { inTurn } from '../turns.mjs';

let readingsModPromise = null;
const loadReadings = () => (readingsModPromise ||= import('../import/readings.mjs'));

const gzipAsync = promisify(zlib.gzip);
const MAX_BATCH_TEXT_IDS = 20;
const MAX_FULL_CORPUS_TEXTS = 2000;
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
    handler: async function corpus(req, res, ctx, retry = true) {
      const { archiveDir, query, sendJson } = ctx;
      const mode = (query.get('mode') || '').toLowerCase();
      const isGraphMode = mode === 'graph';
      const isLeanMode = mode === 'lean';
      const includeBlocks = !isLeanMode && !isGraphMode;
      if (includeBlocks && query.get('force') !== '1') {
        const health = await getArchiveHealth(archiveDir);
        const totalTexts = Number(health?.counts?.texts || 0);
        if (totalTexts > MAX_FULL_CORPUS_TEXTS) {
          sendJson(res, 413, {
            error: `Archive has ${totalTexts} chapters; full /api/corpus.js is capped at ${MAX_FULL_CORPUS_TEXTS} chapters. Use /api/corpus.js?mode=lean (or ?mode=graph for graphs) and fetch chapters via GET /api/texts/:id.`,
            counts: health.counts,
            leanUrl: '/api/corpus.js?mode=lean',
            graphUrl: '/api/corpus.js?mode=graph',
          });
          return;
        }
      }
      let script;
      try {
        script = await buildCorpusScript(archiveDir, {
          mode: isGraphMode ? 'graph' : (isLeanMode ? 'lean' : 'full'),
          includeBlocks,
          includeTexts: includeBlocks,
          includeGraph: includeBlocks || isGraphMode,
        });
      } catch (error) {
        // The graph worker discarded both snapshots. Start this read once more
        // from the size check, so the graph and the words are fetched together.
        if (retry && error.code === 'GRAPH_SNAPSHOT_CHANGED' && !res.destroyed) return corpus(req, res, ctx, false);
        throw error;
      }
      const output =
        query.get('format') === 'esm'
          ? `${String(script)}\nexport default globalThis.ALEXANDRIA;\n`
          : String(script);
      let body = Buffer.from(output, 'utf8');
      const headers = {
        ...API_SECURITY_HEADERS,
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-store',
        Vary: 'Accept-Encoding',
      };
      const acceptEnc = String(req.headers['accept-encoding'] || '');
      if (body.length >= GZIP_MIN_BYTES && /\bgzip\b/i.test(acceptEnc)) {
        body = await gzipAsync(body, { level: 1 });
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
    async handler(req, res, { archiveDir, query }) {
      const mode = (query.get('mode') || 'lean').toLowerCase();
      const includeBlocks = mode === 'full';
      const includeTexts = includeBlocks || query.get('include') === 'texts';
      const data = await buildCorpusData(archiveDir, { includeBlocks, includeTexts });
      let body = Buffer.from(JSON.stringify(data), 'utf8');
      const headers = {
        ...API_SECURITY_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        Vary: 'Accept-Encoding',
      };
      const acceptEnc = String(req.headers['accept-encoding'] || '');
      if (body.length >= GZIP_MIN_BYTES && /\bgzip\b/i.test(acceptEnc)) {
        body = await gzipAsync(body, { level: 1 });
        headers['Content-Encoding'] = 'gzip';
      }
      headers['Content-Length'] = String(body.length);
      res.writeHead(200, headers);
      res.end(body);
    },
  },
  {
    method: 'GET',
    path: '/api/texts',
    async handler(_req, res, { archiveDir, query, httpError, sendJson }) {
      const q = query.get('q');
      if (q !== null) {
        const limit = Number(query.get('limit') || 40);
        const texts = await inTurn(res, () => searchTextsByName(archiveDir, q, { limit }), 'texts');
        if (texts) sendJson(res, 200, { texts });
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
      let text = await getTextById(archiveDir, params.id);
      if (!text) {
        throw httpError(404, 'Chapter not found.');
      }
      const { readingsFor } = await loadReadings();
      if (await readingsFor(archiveDir, text.workId)) text = await getTextById(archiveDir, params.id);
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

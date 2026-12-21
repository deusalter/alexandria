import { getArchiveHealth } from '../archive.mjs';
import { buildCorpusScript } from '../corpus.mjs';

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
    async handler(_req, res, { archiveDir }) {
      const script = await buildCorpusScript(archiveDir);
      const body = Buffer.from(String(script), 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Content-Length': String(body.length),
        'Cache-Control': 'no-store',
      });
      res.end(body);
    },
  },
];

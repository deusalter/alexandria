import { getArchiveHealth } from '../archive.mjs';
import { buildCorpusScript } from '../corpus.mjs';
import { API_SECURITY_HEADERS } from '../security.mjs';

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
      const script = await buildCorpusScript(archiveDir);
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
];

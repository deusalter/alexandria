import { importEpubBuffer, importEpubFile } from '../epub.mjs';
import { MAX_UPLOAD_BYTES } from '../http.mjs';

export const routes = [
  {
    method: 'POST',
    path: '/api/import',
    async handler(req, res, { archiveDir, httpError, readJsonBody, readRawBody, sendJson }) {
      const contentType = String(req.headers['content-type'] || '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      let result;
      if (contentType === 'application/json') {
        const body = await readJsonBody(req);
        if (typeof body.path !== 'string' || !body.path.trim()) {
          throw httpError(400, 'Import path must be a non-empty string.');
        }
        result = await importEpubFile(archiveDir, body.path);
      } else {
        const buf = await readRawBody(req, MAX_UPLOAD_BYTES);
        if (!buf.length) {
          throw httpError(400, 'Import body is empty.');
        }
        const rawFilename = req.headers['x-filename'];
        const filename =
          typeof rawFilename === 'string' && rawFilename.trim()
            ? rawFilename.trim()
            : 'book.epub';
        result = await importEpubBuffer(archiveDir, buf, filename);
      }
      sendJson(res, 200, result);
    },
  },
];

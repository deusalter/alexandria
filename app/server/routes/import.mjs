import fs from 'node:fs/promises';
import path from 'node:path';
import { importEpubBuffer, importEpubFile } from '../epub.mjs';
import { safeResolve, readJsonIfExists } from '../fs-atomic.mjs';
import { MAX_UPLOAD_BYTES } from '../http.mjs';

const ASSET_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

async function sendImageFile(res, filePath, httpError) {
  const ext = path.extname(filePath).toLowerCase();
  const mime = ASSET_MIME[ext];
  if (!mime) {
    throw httpError(404, 'Asset not found.');
  }
  let data;
  try {
    data = await fs.readFile(filePath);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'EISDIR')) {
      throw httpError(404, 'Asset not found.');
    }
    throw err;
  }
  const headers = {
    'Content-Type': mime,
    'Content-Length': String(data.length),
    'Cache-Control': 'private, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  };
  if (ext === '.svg') {
    headers['Content-Security-Policy'] = "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'";
  }
  res.writeHead(200, headers);
  res.end(data);
}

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
  {
    method: 'GET',
    path: '/api/works/:id/cover',
    paramLabels: { id: 'work id' },
    async handler(req, res, { archiveDir, params, httpError }) {
      const bookDir = safeResolve(archiveDir, 'books', params.id);
      const meta = await readJsonIfExists(safeResolve(bookDir, 'meta.json'), null);
      if (!meta || !meta.cover) {
        throw httpError(404, 'Cover not found.');
      }
      const coverFile = typeof meta.cover === 'string' ? meta.cover : meta.cover.file;
      if (!coverFile || coverFile.includes('/') || coverFile.includes('\\')) {
        throw httpError(404, 'Cover not found.');
      }
      await sendImageFile(res, safeResolve(bookDir, coverFile), httpError);
    },
  },
  {
    method: 'GET',
    path: '/api/works/:id/assets/:name',
    paramLabels: { id: 'work id', name: 'asset name' },
    async handler(req, res, { archiveDir, params, httpError }) {
      const assetPath = safeResolve(archiveDir, 'books', params.id, 'assets', params.name);
      await sendImageFile(res, assetPath, httpError);
    },
  },
];

import fs from 'node:fs/promises';
import path from 'node:path';
import { displayBook } from '../book-title.mjs';
import { safeResolve, readJsonIfExists } from '../fs-atomic.mjs';
import { MAX_UPLOAD_BYTES } from '../http.mjs';
import { notifyArchiveChanged } from '../archive.mjs';
import { importBuffer, importFile, formatImportError } from '../import/index.mjs';
import { importMarkdownBook } from '../import/markdown.mjs';
import { getImportQueue, placesOf } from '../import/queue.mjs';
import { setWorkCover, deleteWorkCover } from '../import/works.mjs';
import {
  listWaitingHighlights,
  reconcileWaitingHighlights,
  trashWaitingHighlight,
  restoreWaitingHighlight,
} from '../import/highlights.mjs';
import {
  getOcrCapabilities,
  getWorkOcrStatus,
  startWorkOcr,
  stopWorkOcr,
} from '../import/ocr.mjs';
import {
  dryRunCalibreLibrary,
  runCalibreImport,
  readCalibreBookCover,
  readCalibreColours,
  findCalibreLibraryPath,
} from '../import/calibre.mjs';
import { findAllSources } from '../find-sources.mjs';
import { importZoteroDataDirectory } from '../scholar/zotero.mjs';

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

/** What an import touched. The highlights that waited for a book say so themselves. */
const changedBy = (result) => (result?.kind === 'highlights' ? ['notes'] : placesOf(result?.work));

function parseCollectionsHeader(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

async function handleQueueEnqueue(req, res, { archiveDir, query, httpError, readJsonBody, readRawBody, sendJson }) {
  const contentType = String(req.headers['content-type'] || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const queue = getImportQueue(archiveDir);

  if (contentType === 'application/json') {
    const body = await readJsonBody(req);
    const collections = Array.isArray(body.collections) ? body.collections : undefined;

    if (typeof body.url === 'string' && body.url.trim()) {
      const item = await queue.enqueueUrl(body.url.trim(), { collections });
      sendJson(res, 202, { item, items: [item] });
      return;
    }

    if (typeof body.folder === 'string' && body.folder.trim()) {
      const result = await queue.enqueueFolder(body.folder.trim(), {
        collections,
        recursive: body.recursive !== false,
        allowOutsideArchive: false,
      });
      sendJson(res, 202, result);
      return;
    }

    if (Array.isArray(body.paths) && body.paths.length > 0) {
      const items = [];
      for (const p of body.paths) {
        if (typeof p !== 'string' || !p.trim()) {
          throw httpError(400, 'Each import path must be a non-empty string.');
        }
        const added = await queue.enqueuePath(p.trim(), { collections: collections || [], allowOutsideArchive: false });
        items.push(...added);
      }
      sendJson(res, 202, { items });
      return;
    }

    if (typeof body.path === 'string' && body.path.trim()) {
      const items = await queue.enqueuePath(body.path.trim(), {
        collections: collections || [],
        allowOutsideArchive: false,
      });
      sendJson(res, 202, items.length === 1 ? { item: items[0], items } : { items });
      return;
    }

    throw httpError(400, 'Provide a file path, paths array, or folder to import.');
  }

  const buf = await readRawBody(req, MAX_UPLOAD_BYTES);
  if (!buf.length) {
    throw httpError(400, 'This file is empty. Choose a file with readable text.');
  }
  // A header can hold only Latin letters; the page sends names in the address.
  const rawFilename = query.get('name') || req.headers['x-filename'];
  const filename =
    typeof rawFilename === 'string' && rawFilename.trim()
      ? rawFilename.trim()
      : 'book.epub';
  const into = (query.get('in') || '').trim();
  const relPath = (query.get('rel') || '').trim();
  const collections = into ? [into] : parseCollectionsHeader(req.headers['x-collections']);
  const item = await queue.enqueueBuffer(buf, filename, {
    collections,
    upload: req.headers['x-upload-id'],
    ...(relPath ? { relPath } : {}),
  });
  if (!item) return sendJson(res, 200, { item: null, items: [], cancelled: true });
  sendJson(res, 202, { item, items: [item] });
}

export const routes = [
  {
    method: 'GET',
    path: '/api/import',
    async handler(_req, res, { archiveDir, sendJson }) {
      const queue = getImportQueue(archiveDir);
      const data = await queue.list();
      sendJson(res, 200, data);
    },
  },
  {
    method: 'GET',
    path: '/api/import/events',
    async handler(req, res, { archiveDir }) {
      const queue = getImportQueue(archiveDir);
      const snapshot = await queue.list();

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });

      const writeEvent = (event, payload) => {
        if (res.writableEnded || res.destroyed) return;
        res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
      };

      writeEvent('snapshot', snapshot);

      const onChange = (evt) => {
        if (evt.type === 'item') writeEvent('item', { item: evt.item });
        else if (evt.type === 'removed') writeEvent('removed', { id: evt.id });
        else if (evt.type === 'snapshot') writeEvent('snapshot', { items: evt.items, away: evt.away });
        else if (evt.type === 'away') writeEvent('away', { away: evt.away });
      };
      queue.on('change', onChange);

      const heartbeat = setInterval(() => {
        if (!res.writableEnded && !res.destroyed) {
          res.write(': keepalive\n\n');
        }
      }, 25000);
      heartbeat.unref();

      const cleanup = () => {
        clearInterval(heartbeat);
        queue.off('change', onChange);
      };
      req.once('close', cleanup);
      res.once('close', cleanup);
    },
  },
  {
    method: 'POST',
    path: '/api/import/queue',
    handler: handleQueueEnqueue,
  },
  {
    method: 'GET',
    path: '/api/import/highlights/waiting',
    async handler(_req, res, { archiveDir, sendJson }) {
      const result = await listWaitingHighlights(archiveDir);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/import/highlights/reconcile',
    async handler(req, res, { archiveDir, readRawBody, sendJson, httpError }) {
      let body = {};
      const raw = await readRawBody(req, 64 * 1024);
      const txt = raw.toString('utf8').trim();
      if (txt) {
        try {
          body = JSON.parse(txt);
        } catch {
          throw httpError(400, 'Invalid JSON in request body.');
        }
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw httpError(400, 'Request body must be a JSON object.');
        }
      }
      const key = typeof body.key === 'string' && body.key.trim() ? body.key.trim() : null;
      const workId = typeof body.workId === 'string' && body.workId.trim() ? body.workId.trim() : null;
      const result = await reconcileWaitingHighlights(archiveDir, { key, workId });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'DELETE',
    path: '/api/import/highlights/waiting/:id',
    paramLabels: { id: 'waiting highlight id' },
    async handler(_req, res, { archiveDir, params, sendJson }) {
      const result = await trashWaitingHighlight(archiveDir, params.id);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/import/highlights/waiting/:id/restore',
    paramLabels: { id: 'waiting highlight id' },
    async handler(_req, res, { archiveDir, params, sendJson }) {
      const result = await restoreWaitingHighlight(archiveDir, params.id);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/import/found',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const onlyParam = (query.get('only') || '').trim();
      const only = onlyParam ? onlyParam.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : undefined;
      const result = await findAllSources(archiveDir, { only });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/import/found/bring',
    async handler(req, res, { archiveDir, httpError, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const kind = typeof body?.kind === 'string' ? body.kind.trim().toLowerCase() : '';
      const rawPath = typeof body?.path === 'string' ? body.path.trim() : '';
      if (!['books', 'zotero'].includes(kind) || !rawPath) throw httpError(400, 'Choose a discovered books folder or Zotero library to bring in.');
      const norm = async (p) => { const r = await fs.realpath(p).catch(() => path.resolve(p)); return process.platform === 'win32' ? r.toLowerCase() : r; };
      const targetKey = await norm(rawPath), found = await findAllSources(archiveDir, { only: [kind] });
      let matched = null;
      for (const item of Array.isArray(found[kind]) ? found[kind] : []) if ((await norm(item.path)) === targetKey) { matched = item; break; }
      if (!matched) throw httpError(403, 'This folder was not found among your discovered sources.');
      const queue = getImportQueue(archiveDir), matchedReal = await fs.realpath(matched.path).catch(() => path.resolve(matched.path));
      const inside = (root, cand) => { if (!root || !cand) return false; const r = path.relative(root, cand); return !r.startsWith('..') && !path.isAbsolute(r); };
      const queueDirect = async (dir, boundary, collection) => {
        const out = [];
        for (const ent of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
          if (!ent.isFile() || !/\.(?:epub|pdf)$/i.test(ent.name)) continue;
          const fileReal = await fs.realpath(path.join(dir, ent.name)).catch(() => null);
          if (inside(boundary, fileReal)) out.push(...(await queue.enqueuePath(fileReal, { collections: [collection], allowOutsideArchive: true })));
        }
        return out;
      };
      if (kind === 'books') {
        const items = await queueDirect(matchedReal, matchedReal, matched.name);
        if (!items.length) throw httpError(400, 'No readable books were found in this folder.');
        sendJson(res, 202, { kind: 'books', total: items.length, items });
        return;
      }
      const sources = await importZoteroDataDirectory(archiveDir, matchedReal);
      if (!sources) throw httpError(400, 'Could not read zotero.sqlite in this Zotero library.');
      const items = [];
      const liveFiles = Array.isArray(sources.liveStorageFiles) ? sources.liveStorageFiles : [];
      delete sources.liveStorageFiles;
      for (const fileReal of liveFiles) {
        items.push(...(await queue.enqueuePath(fileReal, { collections: [matched.name || 'Zotero'], allowOutsideArchive: true })));
      }
      const refCount = (sources.imported?.length || 0) + (sources.completed?.length || 0) + (sources.skipped?.length || 0);
      if (!refCount && !items.length) throw httpError(400, 'No references or readable books were found in this Zotero library.');
      sendJson(res, items.length ? 202 : 200, { kind: 'zotero', total: items.length, items, sources });
    },
  },
  {
    method: 'GET',
    path: '/api/import/calibre/where',
    async handler(_req, res, { archiveDir, sendJson }) {
      const result = await findCalibreLibraryPath(archiveDir);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/import/calibre/cover',
    async handler(_req, res, { archiveDir, query }) {
      const folder = query.get('folder') || '';
      const id = query.get('id') || '';
      const { data, mime } = await readCalibreBookCover(archiveDir, { folder, id });
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': String(data.length),
        'Cache-Control': 'private, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(data);
    },
  },
  {
    method: 'POST',
    path: '/api/import/calibre/dry-run',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const folder = typeof body.folder === 'string' ? body.folder : body.path;
      const result = await dryRunCalibreLibrary(archiveDir, { folder });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/import/calibre/colours',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const { folder, ids } = await readJsonBody(req);
      sendJson(res, 200, await readCalibreColours(archiveDir, { folder, ids }));
    },
  },
  {
    method: 'POST',
    path: '/api/import/calibre/run',
    async handler(req, res, { archiveDir, httpError, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const folder = typeof body.folder === 'string' ? body.folder : body.path;
      if (body.bookIds !== undefined && body.bookIds !== null && !Array.isArray(body.bookIds)) {
        throw httpError(400, 'bookIds must be an array of book ids.');
      }
      const result = await runCalibreImport(archiveDir, {
        folder,
        bookIds: Array.isArray(body.bookIds) ? body.bookIds : null,
        collection: typeof body.collection === 'string' ? body.collection : null,
        skipAlreadyHere: body.skipAlreadyHere !== false,
      });
      sendJson(res, 202, result);
    },
  },
  {
    method: 'POST',
    path: '/api/import/markdown-book',
    async handler(req, res, { archiveDir, httpError, readJsonBody, sendJson }) {
      const body = await readJsonBody(req, MAX_UPLOAD_BYTES);
      if (!body || !Array.isArray(body.files) || !body.files.length) {
        throw httpError(400, 'Provide Markdown files to bring in as a book.');
      }
      try {
        const result = await importMarkdownBook(archiveDir, {
          title: typeof body.title === 'string' ? body.title : '',
          files: body.files,
          assets: Array.isArray(body.assets) ? body.assets : [],
          collections: Array.isArray(body.collections) ? body.collections : [],
        });
        await notifyArchiveChanged(archiveDir, changedBy(result)).catch(() => {});
        sendJson(res, 200, result.work ? { ...result, work: displayBook(result.work) } : result);
      } catch (err) {
        const status = err && typeof err.statusCode === 'number' ? err.statusCode : 400;
        throw httpError(status, formatImportError(err, body.title || 'book.md'));
      }
    },
  },
  {
    method: 'POST',
    path: '/api/import/url',
    async handler(req, res, { archiveDir, httpError, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      if (!body || typeof body.url !== 'string' || !body.url.trim()) {
        throw httpError(400, 'Enter a web address to save.');
      }
      const collections = Array.isArray(body.collections) ? body.collections : [];
      const queue = getImportQueue(archiveDir);
      // Never accept test network overrides from HTTP requests
      const item = await queue.enqueueUrl(body.url.trim(), { collections });
      sendJson(res, 202, { item, items: [item] });
    },
  },
  {
    method: 'POST',
    path: '/api/import/cancel-all',
    async handler(req, res, { archiveDir, readRawBody, httpError, sendJson }) {
      const raw = await readRawBody(req, 64 * 1024);
      let upload;
      let includeReading = false;
      let dismiss = false;
      const txt = raw.toString('utf8').trim();
      if (txt) {
        const contentType = String(req.headers['content-type'] || '').toLowerCase();
        if (contentType.includes('application/json') || txt.startsWith('{')) {
          let body;
          try {
            body = JSON.parse(txt);
          } catch {
            throw httpError(400, 'Invalid JSON in request body.');
          }
          if (!body || typeof body !== 'object' || Array.isArray(body)) {
            throw httpError(400, 'Request body must be a JSON object.');
          }
          upload = body.upload;
          includeReading = Boolean(body.includeReading);
          dismiss = Boolean(body.dismiss);
        }
      }
      const queue = getImportQueue(archiveDir);
      const result = await queue.cancelAllWaiting({ includeReading, dismiss, upload });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/import',
    async handler(req, res, ctx) {
      const { archiveDir, query, httpError, readJsonBody, readRawBody, sendJson } = ctx;
      const wantQueue =
        query.get('queue') === '1' ||
        query.get('queue') === 'true' ||
        query.get('async') === '1';

      if (wantQueue) {
        await handleQueueEnqueue(req, res, ctx);
        return;
      }

      const contentType = String(req.headers['content-type'] || '')
        .split(';')[0]
        .trim()
        .toLowerCase();

      if (contentType === 'application/json') {
        const body = await readJsonBody(req);
        if (body && (body.queue === true || typeof body.folder === 'string' || Array.isArray(body.paths))) {
          const queue = getImportQueue(archiveDir);
          const collections = Array.isArray(body.collections) ? body.collections : undefined;
          if (typeof body.url === 'string' && body.url.trim()) {
      const item = await queue.enqueueUrl(body.url.trim(), { collections });
      sendJson(res, 202, { item, items: [item] });
      return;
    }

    if (typeof body.folder === 'string' && body.folder.trim()) {
            const result = await queue.enqueueFolder(body.folder.trim(), {
              collections,
              recursive: body.recursive !== false,
              allowOutsideArchive: false,
            });
            sendJson(res, 202, result);
            return;
          }
          if (Array.isArray(body.paths) && body.paths.length > 0) {
            const items = [];
            for (const p of body.paths) {
              if (typeof p !== 'string' || !p.trim()) {
                throw httpError(400, 'Each import path must be a non-empty string.');
              }
              const added = await queue.enqueuePath(p.trim(), { collections: collections || [], allowOutsideArchive: false });
              items.push(...added);
            }
            sendJson(res, 202, { items });
            return;
          }
          if (typeof body.path === 'string' && body.path.trim()) {
            const items = await queue.enqueuePath(body.path.trim(), {
              collections: collections || [],
              allowOutsideArchive: false,
            });
            sendJson(res, 202, items.length === 1 ? { item: items[0], items } : { items });
            return;
          }
          throw httpError(400, 'Provide a file path, paths array, or folder to import.');
        }

        if (!body || typeof body.path !== 'string' || !body.path.trim()) {
          throw httpError(400, 'Import path must be a non-empty string.');
        }
        try {
          const collections = Array.isArray(body.collections) ? body.collections : undefined;
          const result = await importFile(archiveDir, body.path, {
            ...(collections ? { collections } : {}),
            allowOutsideArchive: false,
          });
          await notifyArchiveChanged(archiveDir, changedBy(result)).catch(() => {});
          sendJson(res, 200, result.work ? { ...result, work: displayBook(result.work) } : result);
          return;
        } catch (err) {
          const status = err && typeof err.statusCode === 'number' ? err.statusCode : 400;
          throw httpError(status, formatImportError(err, body.path));
        }
      }

      const buf = await readRawBody(req, MAX_UPLOAD_BYTES);
      if (!buf.length) {
        throw httpError(400, 'Import body is empty.');
      }
      const rawFilename = req.headers['x-filename'];
      const filename =
        typeof rawFilename === 'string' && rawFilename.trim()
          ? rawFilename.trim()
          : 'book.epub';
      const collections = parseCollectionsHeader(req.headers['x-collections']);
      try {
        const result = await importBuffer(archiveDir, buf, filename, {
          ...(collections.length ? { collections } : {}),
        });
        await notifyArchiveChanged(archiveDir, changedBy(result)).catch(() => {});
        sendJson(res, 200, result.work ? { ...result, work: displayBook(result.work) } : result);
      } catch (err) {
        const status = err && typeof err.statusCode === 'number' ? err.statusCode : 400;
        throw httpError(status, formatImportError(err, filename));
      }
    },
  },
  {
    method: 'POST',
    path: '/api/import/:id',
    paramLabels: { id: 'import item id' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const queue = getImportQueue(archiveDir);
      const result = await queue.act(params.id, body && body.action);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/works/:id/cover',
    paramLabels: { id: 'work id' },
    async handler(_req, res, { archiveDir, params, httpError }) {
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
    method: 'PUT',
    path: '/api/works/:id/cover',
    paramLabels: { id: 'work id' },
    async handler(req, res, { archiveDir, params, readRawBody, sendJson }) {
      const buf = await readRawBody(req, MAX_UPLOAD_BYTES);
      const result = await setWorkCover(archiveDir, params.id, buf);
      await notifyArchiveChanged(archiveDir, [`books/${params.id}/meta.json`]).catch(() => {});
      sendJson(res, 200, result);
    },
  },
  {
    method: 'DELETE',
    path: '/api/works/:id/cover',
    paramLabels: { id: 'work id' },
    async handler(_req, res, { archiveDir, params, sendJson }) {
      const result = await deleteWorkCover(archiveDir, params.id);
      await notifyArchiveChanged(archiveDir, [`books/${params.id}/meta.json`]).catch(() => {});
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/works/:id/assets/:name',
    paramLabels: { id: 'work id', name: 'asset name' },
    async handler(_req, res, { archiveDir, params, httpError }) {
      const assetPath = safeResolve(archiveDir, 'books', params.id, 'assets', params.name);
      await sendImageFile(res, assetPath, httpError);
    },
  },
  {
    method: 'GET',
    path: '/api/ocr/capabilities',
    async handler(_req, res, { sendJson }) {
      const caps = await getOcrCapabilities();
      sendJson(res, 200, caps);
    },
  },
  {
    method: 'GET',
    path: '/api/works/:id/ocr',
    paramLabels: { id: 'work id' },
    async handler(_req, res, { archiveDir, params, sendJson }) {
      const status = await getWorkOcrStatus(archiveDir, params.id);
      sendJson(res, 200, status);
    },
  },
  {
    method: 'POST',
    path: '/api/works/:id/ocr/start',
    paramLabels: { id: 'work id' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      let body = {};
      const ct = String(req.headers['content-type'] || '').toLowerCase();
      if (ct.includes('application/json')) {
        body = (await readJsonBody(req).catch(() => ({}))) || {};
      }
      const language = typeof body.language === 'string' && body.language.trim() ? body.language.trim() : null;
      const force = Boolean(body.force);
      const rawPage = Number(body.page);
      const startPage = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
      const started = await startWorkOcr(archiveDir, params.id, { language, force, startPage });
      const { _job, ...pub } = started;
      sendJson(res, 202, pub);
    },
  },
  {
    method: 'POST',
    path: '/api/works/:id/ocr/stop',
    paramLabels: { id: 'work id' },
    async handler(_req, res, { archiveDir, params, sendJson }) {
      const stopped = await stopWorkOcr(archiveDir, params.id);
      sendJson(res, 200, stopped);
    },
  },
];

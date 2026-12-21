import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { serveStatic } from './static.mjs';
import { ensureArchiveLayout, getArchiveHealth } from './archive.mjs';
import { buildCorpusScript } from './corpus.mjs';
import { importEpubBuffer, importEpubFile } from './epub.mjs';
import {
  createAnnotation,
  updateAnnotation,
  deleteAnnotation,
  createManuscript,
  saveManuscriptChapter,
  createMemoryEntry,
  getState,
  putState,
} from './writes.mjs';
import { listAgents, handleSummon } from './agents.mjs';
import { handleArrange } from './arrange.mjs';

const DEFAULT_ARCHIVE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dev-archive');
const DEFAULT_PORT = 4180;
const BIND_HOST = '127.0.0.1';
const MAX_JSON_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(body.length),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function readRawBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let rejected = false;

    req.on('data', (chunk) => {
      if (rejected) return;
      total += chunk.length;
      if (total > maxBytes) {
        rejected = true;
        reject(httpError(413, 'Request body is too large.'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (rejected) return;
      resolve(Buffer.concat(chunks, total));
    });

    req.on('error', (err) => {
      if (rejected) return;
      rejected = true;
      reject(err);
    });

    req.on('aborted', () => {
      if (rejected) return;
      rejected = true;
      reject(httpError(400, 'Request was aborted.'));
    });
  });
}

async function readJsonBody(req) {
  const buf = await readRawBody(req, MAX_JSON_BYTES);
  const text = buf.toString('utf8').trim();
  if (!text) {
    throw httpError(400, 'Request body must be valid JSON.');
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw httpError(400, 'Invalid JSON in request body.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw httpError(400, 'Request body must be a JSON object.');
  }
  return parsed;
}

function decodeParam(segment, label) {
  let decoded;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    throw httpError(400, `Malformed ${label} in URL.`);
  }
  if (!decoded || decoded.includes('\0') || decoded.includes('/') || decoded.includes('\\') || decoded === '..' || decoded === '.') {
    throw httpError(400, `Invalid ${label} in URL.`);
  }
  return decoded;
}

function wrapSingle(result, key, entityKey = 'id') {
  if (result && typeof result === 'object' && key in result && !(entityKey in result)) {
    return result;
  }
  return { [key]: result };
}

function wrapState(result) {
  if (
    result &&
    typeof result === 'object' &&
    !Array.isArray(result) &&
    Object.keys(result).length === 1 &&
    'state' in result &&
    result.state &&
    typeof result.state === 'object'
  ) {
    return result;
  }
  return { state: result };
}

async function handleApiRequest(req, res, pathname, archiveDir) {
  const method = (req.method || 'GET').toUpperCase();

  // GET /api/health
  if (pathname === '/api/health') {
    if (method !== 'GET') {
      sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'GET' });
      return;
    }
    const health = await getArchiveHealth(archiveDir);
    sendJson(res, 200, health);
    return;
  }

  // GET /api/corpus.js
  if (pathname === '/api/corpus.js') {
    if (method !== 'GET') {
      sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'GET' });
      return;
    }
    const script = await buildCorpusScript(archiveDir);
    const body = Buffer.from(String(script), 'utf8');
    res.writeHead(200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Content-Length': String(body.length),
      'Cache-Control': 'no-store',
    });
    res.end(body);
    return;
  }

  // POST /api/import
  if (pathname === '/api/import') {
    if (method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'POST' });
      return;
    }
    const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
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
    return;
  }

  // POST /api/annotations
  if (pathname === '/api/annotations') {
    if (method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'POST' });
      return;
    }
    const body = await readJsonBody(req);
    const result = await createAnnotation(archiveDir, body);
    sendJson(res, 201, wrapSingle(result, 'annotation'));
    return;
  }

  // PATCH /api/annotations/:id and DELETE /api/annotations/:id
  const annMatch = pathname.match(/^\/api\/annotations\/([^/]+)$/);
  if (annMatch) {
    const id = decodeParam(annMatch[1], 'annotation id');
    if (method === 'PATCH') {
      const body = await readJsonBody(req);
      const result = await updateAnnotation(archiveDir, id, body);
      sendJson(res, 200, wrapSingle(result, 'annotation'));
      return;
    }
    if (method === 'DELETE') {
      await deleteAnnotation(archiveDir, id);
      sendJson(res, 200, { ok: true });
      return;
    }
    sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'PATCH, DELETE' });
    return;
  }

  // POST /api/manuscripts
  if (pathname === '/api/manuscripts') {
    if (method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'POST' });
      return;
    }
    const body = await readJsonBody(req);
    const result = await createManuscript(archiveDir, body);
    sendJson(res, 201, wrapSingle(result, 'manuscript'));
    return;
  }

  // PUT /api/manuscripts/:msId/chapters/:n
  const chapterMatch = pathname.match(/^\/api\/manuscripts\/([^/]+)\/chapters\/([^/]+)$/);
  if (chapterMatch) {
    if (method !== 'PUT') {
      sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'PUT' });
      return;
    }
    const msId = decodeParam(chapterMatch[1], 'manuscript id');
    const n = decodeParam(chapterMatch[2], 'chapter number');
    const body = await readJsonBody(req);
    const result = await saveManuscriptChapter(archiveDir, msId, n, body);
    sendJson(res, 200, result);
    return;
  }

  // POST /api/memory
  if (pathname === '/api/memory') {
    if (method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'POST' });
      return;
    }
    const body = await readJsonBody(req);
    const result = await createMemoryEntry(archiveDir, body);
    sendJson(res, 201, wrapSingle(result, 'entry'));
    return;
  }

  // GET /api/agents
  if (pathname === '/api/agents') {
    if (method !== 'GET') {
      sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'GET' });
      return;
    }
    const agents = await listAgents();
    sendJson(res, 200, agents);
    return;
  }

  // POST /api/summon
  if (pathname === '/api/summon') {
    if (method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'POST' });
      return;
    }
    const body = await readJsonBody(req);
    await handleSummon(req, res, archiveDir, body);
    return;
  }

  // POST /api/arrange
  if (pathname === '/api/arrange') {
    if (method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'POST' });
      return;
    }
    const body = await readJsonBody(req);
    await handleArrange(req, res, archiveDir, body);
    return;
  }

  // GET /api/state and PUT /api/state
  if (pathname === '/api/state') {
    if (method === 'GET') {
      const state = await getState(archiveDir);
      sendJson(res, 200, wrapState(state));
      return;
    }
    if (method === 'PUT') {
      const body = await readJsonBody(req);
      const state = await putState(archiveDir, body);
      sendJson(res, 200, wrapState(state));
      return;
    }
    sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'GET, PUT' });
    return;
  }

  sendJson(res, 404, { error: 'Unknown API endpoint.' });
}

export function createAppServer({ archiveDir } = {}) {
  const resolvedArchiveDir = path.resolve(archiveDir || DEFAULT_ARCHIVE);

  const server = http.createServer((req, res) => {
    (async () => {
      const rawUrl = req.url || '/';
      const qIdx = rawUrl.indexOf('?');
      const hashIdx = rawUrl.indexOf('#');
      let endIdx = rawUrl.length;
      if (qIdx !== -1 && qIdx < endIdx) endIdx = qIdx;
      if (hashIdx !== -1 && hashIdx < endIdx) endIdx = hashIdx;
      const rawPath = rawUrl.slice(0, endIdx) || '/';

      if (rawPath === '/api' || rawPath.startsWith('/api/')) {
        let parsedUrl;
        try {
          parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
        } catch {
          sendJson(res, 400, { error: 'Malformed request URL.' });
          return;
        }
        if (parsedUrl.pathname !== '/api' && !parsedUrl.pathname.startsWith('/api/')) {
          sendJson(res, 403, { error: 'Invalid API path.' });
          return;
        }
        await handleApiRequest(req, res, parsedUrl.pathname, resolvedArchiveDir);
        return;
      }

      const handled = await serveStatic(req, res);
      if (!handled && !res.headersSent) {
        sendJson(res, 404, { error: 'Not found.' });
      }
    })().catch((err) => {
      const statusCode =
        err && typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600
          ? err.statusCode
          : 500;
      const message =
        err && typeof err.message === 'string' && err.message.trim()
          ? err.message.trim()
          : 'Internal server error.';

      if (!res.headersSent) {
        sendJson(res, statusCode, { error: message });
      } else if (!res.writableEnded) {
        res.end();
      }
    });
  });

  return server;
}

export async function startServer({
  archiveDir,
  port = DEFAULT_PORT,
  host = BIND_HOST,
} = {}) {
  const resolvedArchiveDir = path.resolve(archiveDir || DEFAULT_ARCHIVE);
  const bindHost = BIND_HOST;
  if (host && host !== BIND_HOST) {
    throw httpError(400, 'Alexandria server only binds to 127.0.0.1.');
  }

  await ensureArchiveLayout(resolvedArchiveDir);

  const server = createAppServer({
    archiveDir: resolvedArchiveDir,
  });

  await new Promise((resolve, reject) => {
    const onError = (err) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, bindHost);
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;

  const close = () =>
    new Promise((resolve, reject) => {
      server.close((err) => {
        if (err) reject(err);
        else resolve();
      });
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
    });

  return {
    server,
    port: actualPort,
    host: bindHost,
    archiveDir: resolvedArchiveDir,
    close,
  };
}

function parseCliArgs(argv) {
  let archiveDir = null;
  let port = DEFAULT_PORT;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--archive') {
      const val = argv[++i];
      if (!val) throw new Error('Missing value for --archive.');
      archiveDir = val;
    } else if (arg.startsWith('--archive=')) {
      const val = arg.slice('--archive='.length);
      if (!val) throw new Error('Missing value for --archive.');
      archiveDir = val;
    } else if (arg === '--port') {
      const val = argv[++i];
      if (val === undefined) throw new Error('Missing value for --port.');
      port = Number(val);
    } else if (arg.startsWith('--port=')) {
      const val = arg.slice('--port='.length);
      if (!val) throw new Error('Missing value for --port.');
      port = Number(val);
    }
  }

  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid port number: ${port}`);
  }

  return { archiveDir, port };
}

function isDirectEntry() {
  if (!process.argv[1]) return false;
  const entry = path.resolve(process.argv[1]);
  const self = path.resolve(fileURLToPath(import.meta.url));
  if (process.platform === 'win32') {
    return entry.toLowerCase() === self.toLowerCase();
  }
  return entry === self;
}

if (isDirectEntry()) {
  (async () => {
    const { archiveDir, port } = parseCliArgs(process.argv.slice(2));
    const started = await startServer({ archiveDir, port });
    console.log(
      `Alexandria server listening at http://${started.host}:${started.port}/ (archive: ${started.archiveDir})`
    );
  })().catch((err) => {
    console.error(`Failed to start Alexandria server: ${err?.message || err}`);
    process.exit(1);
  });
}

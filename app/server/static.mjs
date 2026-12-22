import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { safeResolve } from './fs-atomic.mjs';

const DEFAULT_UI_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../ui');
const START_PATH = '/ui/index.html';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.wasm': 'application/wasm',
};

function sendJson(res, statusCode, payload, { head = false, headers = {} } = {}) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(body.length),
    ...headers,
  });
  res.end(head ? undefined : body);
}

function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] || 'application/octet-stream';
}

function isStaticPrefix(p) {
  return p === '/' || p === '/ui' || p.startsWith('/ui/');
}

/**
 * Serve static routes for Alexandria:
 * - GET/HEAD / -> 302 redirect to the interface
 * - GET/HEAD /ui/** -> app/ui/**
 *
 * Returns true if the request was handled, false if not a static path.
 */
export async function serveStatic(req, res, { uiRoot = DEFAULT_UI_ROOT } = {}) {
  const method = (req.method || 'GET').toUpperCase();
  const isHead = method === 'HEAD';
  const rawUrl = req.url || '/';

  const qIdx = rawUrl.indexOf('?');
  const hashIdx = rawUrl.indexOf('#');
  let endIdx = rawUrl.length;
  if (qIdx !== -1 && qIdx < endIdx) endIdx = qIdx;
  if (hashIdx !== -1 && hashIdx < endIdx) endIdx = hashIdx;
  const rawPath = rawUrl.slice(0, endIdx) || '/';

  if (rawPath.includes('\0')) {
    if (isStaticPrefix(rawPath)) {
      sendJson(res, 400, { error: 'Invalid request path.' }, { head: isHead });
      return true;
    }
    return false;
  }

  let decodedPath;
  try {
    decodedPath = decodeURIComponent(rawPath);
  } catch {
    if (isStaticPrefix(rawPath)) {
      sendJson(res, 400, { error: 'Malformed URL encoding.' }, { head: isHead });
      return true;
    }
    return false;
  }

  if (!isStaticPrefix(rawPath) && !isStaticPrefix(decodedPath)) {
    return false;
  }

  if (method !== 'GET' && method !== 'HEAD') {
    sendJson(
      res,
      405,
      { error: 'Method not allowed.' },
      { head: isHead, headers: { Allow: 'GET, HEAD' } }
    );
    return true;
  }

  if (decodedPath.includes('\0')) {
    sendJson(res, 400, { error: 'Invalid request path.' }, { head: isHead });
    return true;
  }

  if (decodedPath.includes('\\')) {
    sendJson(res, 403, { error: 'Path escapes allowed directory.' }, { head: isHead });
    return true;
  }

  const segments = decodedPath.split('/');
  if (segments.includes('..')) {
    sendJson(res, 403, { error: 'Path escapes allowed directory.' }, { head: isHead });
    return true;
  }

  // Root redirect. It names no theme: a theme in the address would stand above the one the person chose.
  if (decodedPath === '/') {
    const asked = new URL(req.url, 'http://127.0.0.1').search.slice(1);
    res.writeHead(302, {
      Location: `${START_PATH}?${asked ? `${asked}&` : ''}nohint`,
      'Cache-Control': 'no-store',
    });
    res.end();
    return true;
  }

  const normalizedPath = path.posix.normalize(decodedPath);
  if (normalizedPath !== '/ui' && !normalizedPath.startsWith('/ui/')) {
    sendJson(res, 403, { error: 'Path escapes allowed directory.' }, { head: isHead });
    return true;
  }
  const baseDir = path.resolve(uiRoot);
  const relPath = normalizedPath.slice('/ui/'.length);

  if (!relPath || relPath.startsWith('/')) {
    sendJson(res, 404, { error: 'Not found.' }, { head: isHead });
    return true;
  }

  let filePath;
  try {
    filePath = safeResolve(baseDir, relPath);
  } catch (err) {
    sendJson(
      res,
      err?.statusCode || 403,
      { error: err?.message || 'Path escapes allowed directory.' },
      { head: isHead }
    );
    return true;
  }

  let stat;
  try {
    stat = await fs.stat(filePath);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
      sendJson(res, 404, { error: 'Not found.' }, { head: isHead });
      return true;
    }
    throw err;
  }

  if (!stat.isFile()) {
    sendJson(res, 404, { error: 'Not found.' }, { head: isHead });
    return true;
  }

  const contentType = getMimeType(filePath);
  const headers = {
    'Content-Type': contentType,
    'Content-Length': String(stat.size),
    'Cache-Control': 'no-cache',
  };

  if (isHead) {
    res.writeHead(200, headers);
    res.end();
    return true;
  }

  const data = await fs.readFile(filePath);
  headers['Content-Length'] = String(data.length);
  res.writeHead(200, headers);
  res.end(data);
  return true;
}

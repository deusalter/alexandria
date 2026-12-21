import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { safeResolve } from './fs-atomic.mjs';
import {
  STATIC_SECURITY_HEADERS,
  LOCKED_HTML_SECURITY_HEADERS,
  SESSION_CLIENT_SCRIPT,
  buildHtmlSecurityHeaders,
  buildSessionCookie,
  hasValidPageSession,
  injectSessionIntoHtml,
  tokensEqual,
} from './security.mjs';

const DEFAULT_UI_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../ui');
const START_PATH = '/ui/index.html?theme=mordant&nohint';
const SESSION_SCRIPT_BUF = Buffer.from(SESSION_CLIENT_SCRIPT, 'utf8');
const LOCKED_HTML_BUF = Buffer.from(
  `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Alexandria</title><style>body{font-family:system-ui,sans-serif;max-width:34rem;margin:14vh auto;padding:0 1.5rem;line-height:1.5;color:#222;background:#f7f5f0}</style></head>
<body><h1>Alexandria</h1><p>Open this archive using the link printed when the server started, or through the desktop app.</p></body>
</html>`,
  'utf8'
);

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
    ...STATIC_SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(body.length),
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(head ? undefined : body);
}

function sendLockedPage(req, res, { head = false } = {}) {
  const accept = String(req.headers.accept || '');
  if (accept.includes('text/html')) {
    res.writeHead(403, {
      ...LOCKED_HTML_SECURITY_HEADERS,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': String(LOCKED_HTML_BUF.length),
    });
    res.end(head ? undefined : LOCKED_HTML_BUF);
    return;
  }
  sendJson(res, 403, { error: 'Session required. Open Alexandria using the startup link.' }, { head });
}

function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] || 'application/octet-stream';
}

function isStaticPrefix(p) {
  return p === '/' || p === '/ui' || p.startsWith('/ui/');
}

function buildCleanRedirectTarget(pathname, rawSearch) {
  const params = new URLSearchParams(rawSearch || '');
  params.delete('token');
  const qs = params.toString();
  if (pathname === '/') {
    if (!qs) return START_PATH;
    return `/ui/index.html?${qs}`;
  }
  return qs ? `${pathname}?${qs}` : pathname;
}

/**
 * Serve static routes for Alexandria:
 * - GET/HEAD / -> 302 redirect to the interface (sets session cookie when ?token= matches)
 * - GET/HEAD /ui/_session.js -> client fetch token bridge
 * - GET/HEAD /ui/** -> app/ui/** (HTML pages require session and inject the per-run token)
 *
 * Returns true if the request was handled, false if not a static path.
 */
export async function serveStatic(req, res, { uiRoot = DEFAULT_UI_ROOT, token = null } = {}) {
  const method = (req.method || 'GET').toUpperCase();
  const isHead = method === 'HEAD';
  const rawUrl = req.url || '/';

  const qIdx = rawUrl.indexOf('?');
  const hashIdx = rawUrl.indexOf('#');
  let endIdx = rawUrl.length;
  if (qIdx !== -1 && qIdx < endIdx) endIdx = qIdx;
  if (hashIdx !== -1 && hashIdx < endIdx) endIdx = hashIdx;
  const rawPath = rawUrl.slice(0, endIdx) || '/';
  const rawSearch =
    qIdx !== -1 && (hashIdx === -1 || qIdx < hashIdx)
      ? rawUrl.slice(qIdx + 1, hashIdx === -1 ? rawUrl.length : hashIdx)
      : '';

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

  if (/[\x00-\x1f\x7f]/.test(decodedPath)) {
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

  const normalizedStaticPath = decodedPath === '/' ? '/' : path.posix.normalize(decodedPath);
  if (normalizedStaticPath !== '/' && normalizedStaticPath !== '/ui' && !normalizedStaticPath.startsWith('/ui/')) {
    sendJson(res, 403, { error: 'Path escapes allowed directory.' }, { head: isHead });
    return true;
  }

  const queryParams = new URLSearchParams(rawSearch);
  if (token && queryParams.has('token')) {
    const provided = queryParams.get('token');
    if (!tokensEqual(provided, token)) {
      sendJson(res, 403, { error: 'Invalid access token.' }, { head: isHead });
      return true;
    }
    const target = buildCleanRedirectTarget(normalizedStaticPath, rawSearch);
    res.writeHead(302, {
      ...STATIC_SECURITY_HEADERS,
      Location: target,
      'Set-Cookie': buildSessionCookie(token),
      'Cache-Control': 'no-store',
    });
    res.end();
    return true;
  }

  // Root redirect
  if (decodedPath === '/') {
    res.writeHead(302, {
      ...STATIC_SECURITY_HEADERS,
      Location: START_PATH,
      'Cache-Control': 'no-store',
    });
    res.end();
    return true;
  }

  // Per-run client fetch bridge (no secrets inside the script itself)
  if (decodedPath === '/ui/_session.js') {
    res.writeHead(200, {
      ...STATIC_SECURITY_HEADERS,
      'Content-Type': 'application/javascript; charset=utf-8',
      'Content-Length': String(SESSION_SCRIPT_BUF.length),
      'Cache-Control': 'no-store',
    });
    res.end(isHead ? undefined : SESSION_SCRIPT_BUF);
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

  const ext = path.extname(filePath).toLowerCase();
  const contentType = getMimeType(filePath);

  if (ext === '.html') {
    if (token && !hasValidPageSession(req, token)) {
      sendLockedPage(req, res, { head: isHead });
      return true;
    }

    const rawHtml = await fs.readFile(filePath, 'utf8');
    const html = token ? injectSessionIntoHtml(rawHtml, token) : rawHtml;
    const body = Buffer.from(html, 'utf8');
    const allowBootHash = rawHtml.includes('<script>AX.boot();</script>');
    const headers = {
      ...buildHtmlSecurityHeaders({ allowBootHash }),
      'Content-Type': contentType,
      'Content-Length': String(body.length),
      'Cache-Control': 'no-store',
    };
    res.writeHead(200, headers);
    res.end(isHead ? undefined : body);
    return true;
  }

  const headers = {
    ...STATIC_SECURITY_HEADERS,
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

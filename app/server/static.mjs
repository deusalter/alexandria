import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { safeResolve } from './fs-atomic.mjs';
import {
  SHELL_HEADER,
  STATIC_SECURITY_HEADERS,
  SCRIPT_SECURITY_HEADERS,
  BOOT_LOADER_SCRIPT,
  SESSION_CLIENT_SCRIPT,
  buildHtmlSecurityHeaders,
  hasValidHeaderToken,
  prepareShellHtml,
  tokensEqual,
} from './security.mjs';

const require = createRequire(import.meta.url);
const PDFJS_ROOT = path.dirname(require.resolve('pdfjs-dist/package.json'));
const PDFJS_BUILD_ALLOWLIST = new Set(['pdf.min.mjs', 'pdf.worker.min.mjs']);
const TEMML_ROOT = path.dirname(require.resolve('temml/package.json'));
const TEMML_ALLOWLIST = new Set(['temml.min.js', 'Temml-Local.css', 'Temml.woff2']);
const MERMAID_ROOT = path.dirname(require.resolve('mermaid/package.json'));
const MERMAID_ALLOWLIST = new Set(['mermaid.min.js']);
const PDFJS_SUBDIR_EXTS = {
  cmaps: new Set(['.bcmap']),
  standard_fonts: new Set(['.pfb', '.ttf', '.otf']),
  wasm: new Set(['.wasm', '.js']),
};
const PDFJS_SCRIPT_HEADERS = Object.freeze({
  ...SCRIPT_SECURITY_HEADERS,
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; object-src 'none'; base-uri 'none'",
});

const DEFAULT_UI_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../ui');
const START_PATH = '/ui/index.html';
const BOOT_SCRIPT_BUF = Buffer.from(BOOT_LOADER_SCRIPT, 'utf8');
const SESSION_SCRIPT_BUF = Buffer.from(SESSION_CLIENT_SCRIPT, 'utf8');
const LOADER_HTML_BUF = Buffer.from(
  `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Alexandria</title><script src="/ui/_boot.js"></script></head>
<body><noscript>Alexandria requires JavaScript.</noscript></body>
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
  '.wav': 'audio/wav',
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

/** What is not there. Somebody who opened the address as a page is shown so in the app; whatever else asked is told. */
export function sendMissing(req, res) {
  const isHead = (req.method || 'GET').toUpperCase() === 'HEAD';
  if (String(req.headers['sec-fetch-dest'] || '').toLowerCase() !== 'document') return sendJson(res, 404, { error: 'Not found.' }, { head: isHead });
  res.writeHead(302, { ...STATIC_SECURITY_HEADERS, Location: `${START_PATH}#nowhere`, 'Cache-Control': 'no-store' });
  res.end();
}

function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] || 'application/octet-stream';
}

function isStaticPrefix(p) {
  return p === '/' || p === '/ui' || p.startsWith('/ui/');
}

function buildTokenRedirectTarget(pathname, rawSearch, token) {
  const params = new URLSearchParams(rawSearch || '');
  params.delete('token');
  const qs = params.toString();
  const base = (pathname === '/' ? START_PATH : pathname) + (qs ? `?${qs}` : '');
  return token ? `${base}#alexandria-token=${encodeURIComponent(token)}` : base;
}

/**
 * Serve static routes for Alexandria:
 * - GET/HEAD / -> 302 redirect to the interface (hands valid ?token= over via URL fragment, never cookies)
 * - GET/HEAD /ui/_boot.js -> origin-scoped localStorage loader
 * - GET/HEAD /ui/_session.js -> client fetch token bridge
 * - GET/HEAD /ui/** -> app/ui/**
 *
 * Returns true if the request was handled, false if not a static path.
 */
export async function serveStatic(req, res, { uiRoot = DEFAULT_UI_ROOT, token = null, ticketStore = null } = {}) {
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

  // Reject backslashes and colons (blocks Windows NTFS Alternate Data Streams such as ::$DATA).
  if (decodedPath.includes('\\') || decodedPath.includes(':')) {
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
      // An old link, opened as a page: the same page without it, with the session you have or the word how to get one.
      if (String(req.headers.accept || '').includes('text/html')) {
        res.writeHead(302, { ...STATIC_SECURITY_HEADERS, Location: buildTokenRedirectTarget(normalizedStaticPath, rawSearch, ''), 'Cache-Control': 'no-store' });
        res.end();
        return true;
      }
      sendJson(res, 403, { error: 'Invalid access token.' }, { head: isHead });
      return true;
    }
    const target = buildTokenRedirectTarget(normalizedStaticPath, rawSearch, token);
    res.writeHead(302, {
      ...STATIC_SECURITY_HEADERS,
      Location: target,
      'Cache-Control': 'no-store',
    });
    res.end();
    return true;
  }

  // Root redirect. It names no theme: a theme in the address would stand above the one the person chose.
  if (normalizedStaticPath === '/') {
    res.writeHead(302, {
      ...STATIC_SECURITY_HEADERS,
      Location: START_PATH + (rawSearch ? `?${rawSearch}` : ''),
      'Cache-Control': 'no-store',
    });
    res.end();
    return true;
  }

  // Origin-scoped shell loader script (contains zero secrets)
  if (normalizedStaticPath === '/ui/_boot.js') {
    res.writeHead(200, {
      ...SCRIPT_SECURITY_HEADERS,
      'Content-Type': 'application/javascript; charset=utf-8',
      'Content-Length': String(BOOT_SCRIPT_BUF.length),
      'Cache-Control': 'no-store',
    });
    res.end(isHead ? undefined : BOOT_SCRIPT_BUF);
    return true;
  }

  // Client fetch token bridge (reads token from origin-scoped localStorage; contains zero secrets)
  if (normalizedStaticPath === '/ui/_session.js') {
    res.writeHead(200, {
      ...SCRIPT_SECURITY_HEADERS,
      'Content-Type': 'application/javascript; charset=utf-8',
      'Content-Length': String(SESSION_SCRIPT_BUF.length),
      'Cache-Control': 'no-store',
    });
    res.end(isHead ? undefined : SESSION_SCRIPT_BUF);
    return true;
  }

  // Bundled pdf.js viewer runtime, CMaps, standard fonts, and WASM scan decoders (read-only allowlist)
  if (normalizedStaticPath.startsWith('/ui/vendor/pdfjs/')) {
    const sub = normalizedStaticPath.slice('/ui/vendor/pdfjs/'.length);
    const parts = sub.split('/');
    let vendorPath = null;
    if (parts.length === 1 && PDFJS_BUILD_ALLOWLIST.has(parts[0])) {
      vendorPath = safeResolve(PDFJS_ROOT, 'build', parts[0]);
    } else if (parts.length === 2 && PDFJS_SUBDIR_EXTS[parts[0]]) {
      const ext = path.extname(parts[1]).toLowerCase();
      if (PDFJS_SUBDIR_EXTS[parts[0]].has(ext)) {
        vendorPath = safeResolve(PDFJS_ROOT, parts[0], parts[1]);
      }
    }
    if (!vendorPath) {
      sendJson(res, 404, { error: 'Not found.' }, { head: isHead });
      return true;
    }
    let data;
    try {
      data = await fs.readFile(vendorPath);
    } catch (err) {
      if (err && (err.code === 'ENOENT' || err.code === 'EISDIR')) {
        sendJson(res, 404, { error: 'Not found.' }, { head: isHead });
        return true;
      }
      throw err;
    }
    const ext = path.extname(vendorPath).toLowerCase();
    const isJs = ext === '.js' || ext === '.mjs';
    res.writeHead(200, {
      ...(isJs ? PDFJS_SCRIPT_HEADERS : STATIC_SECURITY_HEADERS),
      'Content-Type': getMimeType(vendorPath),
      'Content-Length': String(data.length),
      'Cache-Control': 'public, max-age=86400',
    });
    res.end(isHead ? undefined : data);
    return true;
  }

  // Bundled Temml mathematics runtime and Mermaid diagram runtime (strict read-only allowlist, lazy-loaded)
  if (normalizedStaticPath.startsWith('/ui/vendor/temml/') || normalizedStaticPath.startsWith('/ui/vendor/mermaid/')) {
    const isTemml = normalizedStaticPath.startsWith('/ui/vendor/temml/');
    const sub = normalizedStaticPath.slice(isTemml ? '/ui/vendor/temml/'.length : '/ui/vendor/mermaid/'.length);
    const allow = isTemml ? TEMML_ALLOWLIST : MERMAID_ALLOWLIST;
    const root = isTemml ? TEMML_ROOT : MERMAID_ROOT;
    const vendorPath = !sub.includes('/') && allow.has(sub) ? safeResolve(root, 'dist', sub) : null;
    if (!vendorPath) {
      sendJson(res, 404, { error: 'Not found.' }, { head: isHead });
      return true;
    }
    let data;
    try {
      data = await fs.readFile(vendorPath);
    } catch (err) {
      if (err && (err.code === 'ENOENT' || err.code === 'EISDIR')) {
        sendJson(res, 404, { error: 'Not found.' }, { head: isHead });
        return true;
      }
      throw err;
    }
    const ext = path.extname(vendorPath).toLowerCase();
    const isJs = ext === '.js' || ext === '.mjs';
    res.writeHead(200, {
      ...(isJs ? SCRIPT_SECURITY_HEADERS : STATIC_SECURITY_HEADERS),
      'Content-Type': getMimeType(vendorPath),
      'Content-Length': String(data.length),
      'Cache-Control': 'public, max-age=86400',
    });
    res.end(isHead ? undefined : data);
    return true;
  }

  const baseDir = path.resolve(uiRoot);
  const relPath = normalizedStaticPath.slice('/ui/'.length);

  if (!relPath || relPath.startsWith('/')) {
    sendMissing(req, res);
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
      sendMissing(req, res);
      return true;
    }
    throw err;
  }

  if (!stat.isFile()) {
    sendMissing(req, res);
    return true;
  }

  // Resolve real filename (handles Windows 8.3 short names like INDEX~1.HTM and symlinks)
  // so extension checks and HTML session gates cannot be bypassed.
  let realFilePath;
  try {
    realFilePath = await fs.realpath(filePath);
    safeResolve(await fs.realpath(baseDir), path.relative(await fs.realpath(baseDir), realFilePath));
  } catch {
    sendJson(res, 403, { error: 'Path escapes allowed directory.' }, { head: isHead });
    return true;
  }

  const ext = path.extname(realFilePath).toLowerCase();
  const contentType = getMimeType(realFilePath);

  if (ext === '.html') {
    if (token && !hasValidHeaderToken(req, token)) {
      const accept = String(req.headers.accept || '');
      if (accept.includes('text/html')) {
        res.writeHead(200, {
          ...buildHtmlSecurityHeaders({ allowBootHash: true }),
          'Content-Type': contentType,
          'Content-Length': String(LOADER_HTML_BUF.length),
          'Cache-Control': 'no-store',
        });
        res.end(isHead ? undefined : LOADER_HTML_BUF);
        return true;
      }
      sendJson(res, 403, { error: 'Session required. Open Alexandria using the startup link.' }, { head: isHead });
      return true;
    }

    const rawHtml = await fs.readFile(filePath, 'utf8');
    const isShellFetch = req.headers[SHELL_HEADER] === '1';
    let html = rawHtml;
    if (token && isShellFetch) {
      const corpusTicket = ticketStore ? ticketStore.issue({ pathname: '/api/corpus.js', uses: 4 }) : null;
      const startTicket = ticketStore ? ticketStore.issue({ pathname: '/api/start.js', uses: 4 }) : null;
      html = prepareShellHtml(rawHtml, corpusTicket, startTicket);
    }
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

  const baseHeaders = ext === '.js' || ext === '.mjs' ? SCRIPT_SECURITY_HEADERS : STATIC_SECURITY_HEADERS;
  const headers = {
    ...baseHeaders,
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

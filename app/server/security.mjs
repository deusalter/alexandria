import crypto from 'node:crypto';

export const TOKEN_HEADER = 'x-alexandria-token';
export const SESSION_COOKIE_NAME = 'alexandria_session';

const AX_BOOT_HASH = `'sha256-${crypto.createHash('sha256').update('AX.boot();', 'utf8').digest('base64')}'`;

// Endpoints that browser tags (<script>, EventSource) load without custom headers.
const COOKIE_GET_ENDPOINTS = new Set(['/api/corpus.js', '/api/events']);

export const API_SECURITY_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
});

export const STATIC_SECURITY_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Frame-Options': 'SAMEORIGIN',
});

export const LOCKED_HTML_SECURITY_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  'Cache-Control': 'no-store',
});

export function buildHtmlSecurityHeaders({ allowBootHash = false } = {}) {
  const scriptSrc = allowBootHash ? `'self' ${AX_BOOT_HASH}` : "'self'";
  return {
    ...STATIC_SECURITY_HEADERS,
    'Content-Security-Policy': [
      "default-src 'self'",
      `script-src ${scriptSrc}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "worker-src 'self'",
      "frame-src 'self'",
      "frame-ancestors 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
    ].join('; '),
  };
}

export const SESSION_CLIENT_SCRIPT = `(function () {
  'use strict';
  var meta = document.querySelector('meta[name="alexandria-token"]');
  var token = meta ? meta.getAttribute('content') : '';
  if (meta && meta.parentNode) meta.parentNode.removeChild(meta);
  if (!token) return;

  var origFetch = window.fetch;
  if (typeof origFetch !== 'function') return;

  window.fetch = function (input, init) {
    try {
      var rawUrl = typeof input === 'string' ? input : (input && input.url) || '';
      var u = new URL(rawUrl, window.location.href);
      if (u.origin === window.location.origin && (u.pathname === '/api' || u.pathname.startsWith('/api/'))) {
        if (input instanceof Request) {
          var reqHeaders = new Headers(input.headers);
          if (init && init.headers) {
            new Headers(init.headers).forEach(function (v, k) { reqHeaders.set(k, v); });
          }
          reqHeaders.set('X-Alexandria-Token', token);
          var nextInit = init ? Object.assign({}, init, { headers: reqHeaders }) : { headers: reqHeaders };
          return origFetch.call(this, new Request(input, nextInit));
        }
        var headers = new Headers((init && init.headers) || undefined);
        headers.set('X-Alexandria-Token', token);
        var merged = init ? Object.assign({}, init, { headers: headers }) : { headers: headers };
        return origFetch.call(this, input, merged);
      }
    } catch (_err) {
      // Fall through to native fetch on unparseable URLs.
    }
    return origFetch.call(this, input, init);
  };
})();
`;

export function generateToken() {
  return crypto.randomBytes(32).toString('hex');
}

export function isValidConfiguredToken(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{32,256}$/.test(value);
}

export function tokensEqual(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || !provided || !expected) {
    return false;
  }
  const a = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

export function parseCookies(cookieHeader) {
  const out = Object.create(null);
  if (typeof cookieHeader !== 'string' || !cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (name && !(name in out)) {
      out[name] = val;
    }
  }
  return out;
}

export function buildSessionCookie(token) {
  return `${SESSION_COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Path=/`;
}

export function extractHeaderToken(req) {
  const direct = req.headers[TOKEN_HEADER];
  if (typeof direct === 'string' && direct.trim()) {
    return direct.trim();
  }
  const auth = req.headers.authorization;
  if (typeof auth === 'string') {
    const m = /^Bearer\s+(\S+)$/i.exec(auth.trim());
    if (m) return m[1];
  }
  return null;
}

export function extractSessionCookieToken(req) {
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE_NAME] || null;
}

export function hasValidPageSession(req, token) {
  const headerToken = extractHeaderToken(req);
  if (headerToken && tokensEqual(headerToken, token)) {
    return true;
  }
  const cookieToken = extractSessionCookieToken(req);
  if (cookieToken && tokensEqual(cookieToken, token)) {
    return true;
  }
  return false;
}

export function isAllowedHost(hostHeader, port) {
  if (typeof hostHeader !== 'string') return false;
  const trimmed = hostHeader.trim();
  if (!trimmed || /[\s@\\/]/.test(trimmed)) return false;
  const lower = trimmed.toLowerCase();

  if (Number.isInteger(port) && port > 0) {
    if (lower === `127.0.0.1:${port}` || lower === `localhost:${port}`) {
      return true;
    }
    if (port === 80 && (lower === '127.0.0.1' || lower === 'localhost')) {
      return true;
    }
    return false;
  }

  return /^(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/.test(lower);
}

export function isAllowedOrigin(originHeader, port) {
  if (originHeader === undefined) return true;
  if (typeof originHeader !== 'string') return false;
  const trimmed = originHeader.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null') return false;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:') return false;
  if (parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username || parsed.password) {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost') return false;

  const originPort = parsed.port ? Number(parsed.port) : 80;
  if (Number.isInteger(port) && port > 0) {
    return originPort === port;
  }
  return Number.isInteger(originPort) && originPort > 0 && originPort <= 65535;
}

export function checkSecFetchSite(req, { isApi }) {
  const rawSite = req.headers['sec-fetch-site'];
  if (rawSite === undefined) return true;
  if (typeof rawSite !== 'string') return false;
  const site = rawSite.trim().toLowerCase();

  if (isApi) {
    return site === 'same-origin';
  }

  if (site === 'same-origin' || site === 'none') {
    return true;
  }

  // Allow only top-level document navigations from external openers/bookmarks; block cross-site subresources.
  const mode = String(req.headers['sec-fetch-mode'] || '').trim().toLowerCase();
  const dest = String(req.headers['sec-fetch-dest'] || '').trim().toLowerCase();
  return mode === 'navigate' && dest === 'document';
}

export function validateApiAuth(req, pathname, token) {
  const headerToken = extractHeaderToken(req);
  if (headerToken && tokensEqual(headerToken, token)) {
    return true;
  }

  const method = (req.method || 'GET').toUpperCase();
  if (method === 'GET' && COOKIE_GET_ENDPOINTS.has(pathname)) {
    const site = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
    const cookieToken = extractSessionCookieToken(req);
    if (site === 'same-origin' && cookieToken && tokensEqual(cookieToken, token)) {
      return true;
    }
  }

  return false;
}

export function injectSessionIntoHtml(html, token) {
  const snippet = `<meta name="alexandria-token" content="${token}">\n<script src="/ui/_session.js"></script>\n`;
  if (/<head(?:\s[^>]*)?>/i.test(html)) {
    return html.replace(/<head(?:\s[^>]*)?>/i, (m) => `${m}\n${snippet}`);
  }
  return snippet + html;
}

import crypto from 'node:crypto';

export const TOKEN_HEADER = 'x-alexandria-token';
export const SHELL_HEADER = 'x-alexandria-shell';

const AX_BOOT_HASH = `'sha256-${crypto.createHash('sha256').update('AX.boot();', 'utf8').digest('base64')}'`;

// Endpoints that browser tags (<script>, EventSource) can load with a short-lived ticket.
const TICKET_GET_ENDPOINTS = new Set(['/api/start.js', '/api/corpus.js', '/api/events']);
// The pages of an export are shown in a frame, which cannot send a header either: one ticket, one look.
export const PREVIEW_ENDPOINT = '/api/export/preview';
const ticketScope = (pathname) => pathname.startsWith(PREVIEW_ENDPOINT + '/') ? PREVIEW_ENDPOINT : TICKET_GET_ENDPOINTS.has(pathname) ? pathname : null;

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

export const SCRIPT_SECURITY_HEADERS = Object.freeze({
  ...STATIC_SECURITY_HEADERS,
  // Applies to classic scripts, ES modules, and Web Workers (e.g. cloisonne/js/worker.js).
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'",
});

export function buildHtmlSecurityHeaders({ allowBootHash = false } = {}) {
  const scriptSrc = allowBootHash ? `'self' 'wasm-unsafe-eval' ${AX_BOOT_HASH}` : "'self' 'wasm-unsafe-eval'";
  return {
    ...STATIC_SECURITY_HEADERS,
    'Content-Security-Policy': [
      "default-src 'self'",
      `script-src ${scriptSrc}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "media-src 'self' blob:",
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

/**
 * Short-lived, per-server ticket store for same-origin <script src="/api/corpus.js?ticket=...">
 * and EventSource("/api/events?ticket=...") loads without using cross-port cookies.
 */
export function createTicketStore({ ttlMs = 30_000, maxEntries = 512 } = {}) {
  const tickets = new Map();

  function prune(now) {
    for (const [key, entry] of tickets.entries()) {
      if (entry.expiresAt <= now || entry.usesLeft <= 0) {
        tickets.delete(key);
      }
    }
  }

  return {
    issue({ pathname = '/api/corpus.js', uses = 4 } = {}) {
      const now = Date.now();
      if (tickets.size >= maxEntries) {
        prune(now);
        while (tickets.size >= maxEntries) {
          const oldestKey = tickets.keys().next().value;
          if (!oldestKey) break;
          tickets.delete(oldestKey);
        }
      }
      const id = crypto.randomBytes(24).toString('hex');
      tickets.set(id, {
        pathname,
        usesLeft: uses,
        expiresAt: now + ttlMs,
      });
      return id;
    },

    consume(id, pathname) {
      if (typeof id !== 'string' || !id) return false;
      const now = Date.now();
      const entry = tickets.get(id);
      if (!entry) return false;
      if (entry.expiresAt <= now || entry.usesLeft <= 0) {
        tickets.delete(id);
        return false;
      }
      if (entry.pathname !== pathname) {
        return false;
      }
      entry.usesLeft -= 1;
      if (entry.usesLeft <= 0) {
        tickets.delete(id);
      }
      return true;
    },
  };
}

// Client loader served for unauthenticated HTML navigations: reads the origin-scoped
// token from localStorage (or handoff URL fragment), fetches the real HTML page with
// X-Alexandria-Token, and writes it synchronously into the document before load fires.
export const BOOT_LOADER_SCRIPT = `(function () {
  'use strict';
  var STORAGE_KEY = 'alexandria.token';
  var FRAG_PREFIX = '#alexandria-token=';

  function showLocked() {
    // In the look that was worn here last (ui/js/themes.js): what it is comes from the archive, which is closed.
    var look = null;
    try { look = /^([a-z]+) (day|night)$/.exec(window.localStorage.getItem('alexandria.look') || ''); } catch (_e) {}
    var theme = look ? look[1] : 'mordant', light = look ? look[2] : 'day';
    var msg = '<!DOCTYPE html><html lang="en" data-theme="' + theme + '" data-light="' + light + '"><head><meta charset="utf-8"><title>Alexandria</title>'
      + '<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="/ui/icon.png">'
      + ['fonts/fonts', 'css/shell', 'css/scale', 'css/pieces', 'themes/' + theme + '/theme'].map(function (s) { return '<link rel="stylesheet" href="/ui/' + s + '.css">'; }).join('')
      + '</head><body><main id="main"><div class="nothing"><div class="no-words"><h1>Alexandria</h1><p class="no-said">Open this archive using the link printed when the server started, or through the desktop app.</p></div></div></main></body></html>';
    document.open();
    document.write(msg);
    document.close();
  }

  function kept() {
    try { return window.localStorage.getItem(STORAGE_KEY) || ''; } catch (_e) { return ''; }
  }

  // Opens the page with this token; it is kept once the server has taken it.
  function opens(token) {
    if (!token) return false;
    try {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', window.location.pathname + window.location.search, false);
      xhr.setRequestHeader('X-Alexandria-Token', token);
      xhr.setRequestHeader('X-Alexandria-Shell', '1');
      xhr.send();
      if (xhr.status === 200 && xhr.responseText) {
        try { window.localStorage.setItem(STORAGE_KEY, token); } catch (_e) {}
        document.open();
        document.write(xhr.responseText);
        document.close();
        return true;
      }
      if (xhr.status === 403 && token === kept()) {
        try { window.localStorage.removeItem(STORAGE_KEY); } catch (_e) {}
      }
    } catch (_e) {}
    return false;
  }

  var token = '';
  var hash = window.location.hash || '';
  if (hash.indexOf(FRAG_PREFIX) === 0) {
    var raw = hash.slice(FRAG_PREFIX.length);
    var ampIdx = raw.indexOf('&hash=');
    var extracted = ampIdx >= 0 ? raw.slice(0, ampIdx) : raw;
    var restHash = '';
    try { restHash = ampIdx >= 0 ? decodeURIComponent(raw.slice(ampIdx + 6)) : ''; } catch (_e) {}
    try { token = decodeURIComponent(extracted); } catch (_e) { token = extracted; }
    var cleanUrl = window.location.pathname + window.location.search + (restHash && restHash[0] === '#' ? restHash : '');
    try { window.history.replaceState(window.history.state, '', cleanUrl); } catch (_e) {}
  }

  if (opens(token) || opens(kept())) return;
  showLocked();
})();
`;

// Injected at top of authenticated HTML pages: reads the current origin-scoped token from
// localStorage on each same-origin /api/** fetch() so tabs left open across a server restart
// automatically pick up the fresh token once another tab opens the new startup link.
export const SESSION_CLIENT_SCRIPT = `(function () {
  'use strict';
  var STORAGE_KEY = 'alexandria.token';

  // A start link opened where the app is open already: the page begins anew with it, and nothing remembers the address.
  function anew(e) {
    if (window.location.hash.indexOf('#alexandria-token=') !== 0) return;
    e.stopImmediatePropagation();
    if (e.type === 'hashchange') window.location.reload();
  }
  window.addEventListener('popstate', anew, true); // it comes first
  window.addEventListener('hashchange', anew, true);

  var origFetch = window.fetch;
  if (typeof origFetch !== 'function') return;

  function currentToken() {
    try { return window.localStorage.getItem(STORAGE_KEY) || ''; } catch (_e) { return ''; }
  }

  window.fetch = function (input, init) {
    try {
      var token = currentToken();
      if (!token) return origFetch.call(this, input, init);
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
      return origFetch.call(this, input, init);
    } catch (_err) {
      // Fall through to native fetch on unparseable URLs.
    }
    return origFetch.call(this, input, init);
  };

  var blobCache = new Map();
  var MAX_CACHED_BLOBS = 128;

  // afresh: its file is another one now. Without an element it is only forgotten.
  window.__alexandriaLoadImage = function (imgEl, url, afresh) {
    if (!url) return;
    var key = String(url);
    if (afresh) blobCache.delete(key);
    if (!imgEl) return;
    imgEl.dataset.from = key;
    var pending = blobCache.get(key);
    if (!pending) {
      pending = window.fetch(key).then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.blob();
      }).then(function (blob) {
        return URL.createObjectURL(blob);
      }).catch(function (err) {
        blobCache.delete(key);
        throw err;
      });
      if (blobCache.size >= MAX_CACHED_BLOBS) {
        var oldestKey = blobCache.keys().next().value;
        blobCache.delete(oldestKey);
      }
      blobCache.set(key, pending);
    }
    imgEl.alexandriaAsked = pending; // an older answer may come after a newer one
    pending.then(function (blobUrl) {
      if (imgEl.alexandriaAsked === pending) imgEl.src = blobUrl;
    }).catch(function () { if (imgEl.alexandriaAsked === pending) imgEl.dispatchEvent(new Event('error')); });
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

export function hasValidHeaderToken(req, token) {
  const headerToken = extractHeaderToken(req);
  return Boolean(headerToken && tokensEqual(headerToken, token));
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

export function validateApiAuth(req, parsedUrl, token, ticketStore) {
  if (hasValidHeaderToken(req, token)) {
    return true;
  }

  const method = (req.method || 'GET').toUpperCase();
  const scope = ticketScope(parsedUrl.pathname);
  if (method === 'GET' && scope && ticketStore) {
    const site = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
    const ticket = parsedUrl.searchParams.get('ticket');
    if (site === 'same-origin' && ticket && ticketStore.consume(ticket, scope)) {
      return true;
    }
  }

  return false;
}

export function prepareShellHtml(html, corpusTicket, startTicket) {
  let out = html;
  if (startTicket) {
    out = out.replace('<script src="/api/start.js">', () => `<script src="/api/start.js?ticket=${startTicket}">`);
  }
  if (corpusTicket) {
    out = out.replace(
      /<script\s+src="\/api\/corpus\.js(\?[^"]*)?"\s*><\/script>/gi,
      (_m, qs = '') => `<script src="/api/corpus.js${qs ? `${qs}&` : '?'}ticket=${corpusTicket}"></script>`
    );
  }
  const snippet = '<script src="/ui/_session.js"></script>\n';
  if (/<head(?:\s[^>]*)?>/i.test(out)) {
    return out.replace(/<head(?:\s[^>]*)?>/i, (m) => `${m}\n${snippet}`);
  }
  return snippet + out;
}

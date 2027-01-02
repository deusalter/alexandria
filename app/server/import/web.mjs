import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import fs from 'node:fs/promises';
import { parseDocument } from 'htmlparser2';
import {
  httpError,
  collapseProseWhitespace,
  computeSourceHash,
  inspectAndSanitizeImage,
  sanitizeAssetFilename,
  decodeTextBuffer,
  parseYearValue,
  finalizeDocumentWork,
  wordCount,
  countTextWords,
  safeResolve,
} from './common.mjs';
import { readJsonIfExists } from '../fs-atomic.mjs';
import { assertSafeDomDepth } from '../import-guard.mjs';
import {
  isElement,
  tagName,
  getAttr,
  getClasses,
  findFirstTag,
  extractPlainTextSimple,
  extractHtmlDocument,
} from './html-extract.mjs';

export const WEB_USER_AGENT = 'Alexandria/0.1';
export const MAX_WEB_HTML_BYTES = 5 * 1024 * 1024;       // 5 MB HTML cap (compressed & decompressed)
export const MAX_WEB_IMAGE_BYTES = 5 * 1024 * 1024;      // 5 MB per image
export const MAX_WEB_TOTAL_IMAGE_BYTES = 25 * 1024 * 1024; // 25 MB total images per page
export const MAX_WEB_IMAGES = 40;
export const MAX_WEB_REDIRECTS = 5;
export const WEB_HTML_TIMEOUT_MS = 15_000;
export const WEB_IMAGE_TIMEOUT_MS = 10_000;
export const WEB_TOTAL_PAGE_TIMEOUT_MS = 45_000;
export const MIN_ARTICLE_WORDS = 200;

const BLOCKED_HOST_EXACT = new Set([
  'localhost',
  'ip6-localhost',
  'ip6-loopback',
  'broadcasthost',
  'metadata.google.internal',
]);

const BLOCKED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.home.arpa',
  '.localdomain',
  '.lan',
  '.home',
];

// ---------- Strict IP & SSRF Validation ----------

function parseIpv4ToUint32(ip) {
  const parts = String(ip || '').split('.');
  if (parts.length !== 4) return null;
  let val = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    val = (val * 256) + n;
  }
  return val >>> 0;
}

function isBlockedIpv4Uint32(u32) {
  if (u32 === null || u32 === undefined) return true;
  const a = (u32 >>> 24) & 0xff;
  const b = (u32 >>> 16) & 0xff;
  const c = (u32 >>> 8) & 0xff;

  if (a === 0) return true;                             // 0.0.0.0/8
  if (a === 10) return true;                            // 10.0.0.0/8 (RFC 1918)
  if (a === 100 && b >= 64 && b <= 127) return true;    // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true;                           // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true;              // 169.254.0.0/16 (link-local / metadata)
  if (a === 172 && b >= 16 && b <= 31) return true;     // 172.16.0.0/12 (RFC 1918)
  if (a === 192 && b === 0 && c === 0) return true;     // 192.0.0.0/24 (IETF protocol)
  if (a === 192 && b === 0 && c === 2) return true;     // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 88 && c === 99) return true;   // 192.88.99.0/24 (6to4 relay)
  if (a === 192 && b === 168) return true;              // 192.168.0.0/16 (RFC 1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a === 198 && b === 51 && c === 100) return true;  // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true;   // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true;                            // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
  return false;
}

function parseIpv6Groups(rawIp) {
  let ip = String(rawIp || '').trim().toLowerCase();
  if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1);
  if (!ip || ip.includes('%')) return null; // Reject zone identifiers

  // Handle dotted IPv4 tail (e.g. ::ffff:127.0.0.1)
  const lastColon = ip.lastIndexOf(':');
  if (lastColon !== -1 && ip.slice(lastColon + 1).includes('.')) {
    const v4 = parseIpv4ToUint32(ip.slice(lastColon + 1));
    if (v4 === null) return null;
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    ip = `${ip.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const dbl = ip.indexOf('::');
  let headParts = [];
  let tailParts = [];
  if (dbl !== -1) {
    if (ip.indexOf('::', dbl + 2) !== -1) return null;
    const headStr = ip.slice(0, dbl);
    const tailStr = ip.slice(dbl + 2);
    headParts = headStr ? headStr.split(':') : [];
    tailParts = tailStr ? tailStr.split(':') : [];
    if (headParts.length + tailParts.length > 7) return null;
  } else {
    headParts = ip.split(':');
    if (headParts.length !== 8) return null;
  }

  const parsePart = (s) => {
    if (!/^[0-9a-f]{1,4}$/.test(s)) return null;
    return parseInt(s, 16);
  };

  const groups = [];
  for (const p of headParts) {
    const n = parsePart(p);
    if (n === null) return null;
    groups.push(n);
  }
  if (dbl !== -1) {
    const zeros = 8 - headParts.length - tailParts.length;
    for (let i = 0; i < zeros; i++) groups.push(0);
    for (const p of tailParts) {
      const n = parsePart(p);
      if (n === null) return null;
      groups.push(n);
    }
  }
  return groups.length === 8 ? groups : null;
}

export function isBlockedIp(ip) {
  const clean = String(ip || '').trim().replace(/^\[|\]$/g, '');
  const family = net.isIP(clean);
  if (family === 4) {
    return isBlockedIpv4Uint32(parseIpv4ToUint32(clean));
  }
  if (family === 6) {
    const g = parseIpv6Groups(clean);
    if (!g) return true;
    // IPv4-mapped ::ffff:0:0/96 or IPv4-compatible ::/96
    const first5Zero = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0;
    if (first5Zero && (g[5] === 0xffff || g[5] === 0)) {
      if (g[5] === 0 && g[6] === 0 && (g[7] === 0 || g[7] === 1)) return true; // :: and ::1
      const embeddedV4 = ((g[6] << 16) | g[7]) >>> 0;
      return isBlockedIpv4Uint32(embeddedV4);
    }
    // NAT64 64:ff9b::/96 or 64:ff9b:1::/48
    if (g[0] === 0x0064 && g[1] === 0xff9b) {
      if (g[2] === 1) return true;
      if (g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
        const embeddedV4 = ((g[6] << 16) | g[7]) >>> 0;
        return isBlockedIpv4Uint32(embeddedV4);
      }
    }
    // Only allow Global Unicast 2000::/3 (blocks ::/128, ::1, fc00::/7 ULA, fe80::/10 link-local, ff00::/8 multicast, etc.)
    if (g[0] < 0x2000 || g[0] > 0x3fff) return true;
    // Block documentation / benchmarking / ORCHID / Teredo inside 2000::/3
    if (g[0] === 0x2001) {
      if (g[1] === 0x0db8) return true;                // 2001:db8::/32 documentation
      if (g[1] === 0x0000) return true;                // 2001::/32 Teredo
      if (g[1] === 0x0002 && g[2] === 0) return true;  // 2001:2::/48 benchmarking
      if ((g[1] & 0xfff0) === 0x0010) return true;     // 2001:10::/28 ORCHID
      if ((g[1] & 0xfff0) === 0x0020) return true;     // 2001:20::/28 ORCHIDv2
    }
    // 6to4 2002::/16 — inspect embedded IPv4
    if (g[0] === 0x2002) {
      const embeddedV4 = ((g[1] << 16) | g[2]) >>> 0;
      return isBlockedIpv4Uint32(embeddedV4);
    }
    return false;
  }
  return true;
}

function isHostAllowedForTest(bareHost, testNetwork) {
  if (!testNetwork || !testNetwork.allowHosts) return false;
  const list = testNetwork.allowHosts;
  if (list instanceof Set) return list.has(bareHost);
  if (Array.isArray(list)) return list.includes(bareHost);
  return false;
}

function isRawNumericIpv4Form(host) {
  // Catch octal (0177.0.0.1), hex (0x7f000001), decimal (2130706433), or shorthand (127.1) IPv4 literals
  const parts = host.split('.');
  if (parts.length < 1 || parts.length > 4) return false;
  return parts.every((p) => /^(?:0x[0-9a-f]+|0[0-7]*|[1-9]\d*)$/i.test(p));
}

export function validateWebUrlSyntax(rawUrl, { _testNetwork = null } = {}) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw httpError(400, 'Enter a web address to save.');
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length > 2048 || /[\x00-\x1f\x7f]/.test(trimmed)) {
    throw httpError(400, 'That web address is not valid.');
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw httpError(400, 'That web address is not valid.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw httpError(400, 'Only http and https web addresses can be saved.');
  }
  if (parsed.username || parsed.password) {
    throw httpError(400, 'Web addresses with a username or password cannot be saved.');
  }
  if (parsed.port) {
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      throw httpError(400, 'That web address has an invalid port.');
    }
  }

  const rawHostname = parsed.hostname.toLowerCase();
  const bareHost = rawHostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!bareHost || bareHost.includes('%')) {
    throw httpError(400, 'That web address is not valid.');
  }

  const testAllowed = isHostAllowedForTest(bareHost, _testNetwork);
  if (!testAllowed) {
    if (BLOCKED_HOST_EXACT.has(bareHost) || BLOCKED_HOST_SUFFIXES.some((suf) => bareHost.endsWith(suf))) {
      throw httpError(400, 'That web address points to a local or private network and cannot be fetched.');
    }
    const ipFamily = net.isIP(bareHost);
    if (ipFamily !== 0) {
      if (isBlockedIp(bareHost)) {
        throw httpError(400, 'That web address points to a local or private network and cannot be fetched.');
      }
    } else if (isRawNumericIpv4Form(bareHost)) {
      throw httpError(400, 'That web address points to a local or private network and cannot be fetched.');
    }
  }

  return { parsed, bareHost };
}

async function resolveAndPinHost(bareHost, { _testNetwork = null, timeoutMs = WEB_HTML_TIMEOUT_MS } = {}) {
  const testAllowed = isHostAllowedForTest(bareHost, _testNetwork);

  // IP literal: no DNS lookup needed — validate directly and pin
  const literalFamily = net.isIP(bareHost);
  if (literalFamily !== 0) {
    if (!testAllowed && isBlockedIp(bareHost)) {
      throw httpError(400, 'That web address points to a local or private network and cannot be fetched.');
    }
    return [{ address: bareHost, family: literalFamily }];
  }

  const lookupFn = (_testNetwork && typeof _testNetwork.dnsLookup === 'function')
    ? _testNetwork.dnsLookup
    : (h, opts) => dns.promises.lookup(h, opts);

  let records;
  const dnsTimeout = Math.max(100, Math.min(timeoutMs, 10_000));
  let timer;
  try {
    records = await Promise.race([
      lookupFn(bareHost, { all: true, verbatim: true }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(httpError(504, 'The website took too long to respond.')), dnsTimeout);
        if (typeof timer.unref === 'function') timer.unref();
      }),
    ]);
  } catch (err) {
    if (err && err.statusCode === 504) throw err;
    throw httpError(502, 'Could not find that website. Check the address and try again.');
  } finally {
    clearTimeout(timer);
  }

  const list = Array.isArray(records)
    ? records
    : (records && records.address ? [records] : []);
  if (list.length === 0) {
    throw httpError(502, 'Could not find that website. Check the address and try again.');
  }

  const pinned = [];
  for (const rec of list) {
    const addr = String(rec?.address || '').trim();
    const fam = rec?.family || net.isIP(addr);
    if (!addr || (fam !== 4 && fam !== 6)) continue;
    if (!testAllowed && isBlockedIp(addr)) {
      throw httpError(400, 'That web address points to a local or private network and cannot be fetched.');
    }
    pinned.push({ address: addr, family: fam });
  }
  if (pinned.length === 0) {
    throw httpError(502, 'Could not find that website. Check the address and try again.');
  }
  return pinned;
}

function makeAbortError(message = 'Import was cancelled.') {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function singlePinnedRequest(parsedUrl, bareHost, pinnedAddresses, { accept, maxBytes, timeoutMs, signal }) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(makeAbortError());
      return;
    }

    const isHttps = parsedUrl.protocol === 'https:';
    const transport = isHttps ? https : http;
    const port = parsedUrl.port ? Number(parsedUrl.port) : (isHttps ? 443 : 80);
    const isIpLiteral = net.isIP(bareHost) !== 0;

    let settled = false;
    let req = null;
    let activeStream = null;

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      if (err) {
        try { if (activeStream) activeStream.destroy(); } catch {}
        try { if (req) req.destroy(); } catch {}
        reject(err);
      } else {
        resolve(val);
      }
    };

    const onAbort = () => finish(makeAbortError());
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      finish(httpError(504, 'The website took too long to respond.'));
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    const reqOpts = {
      protocol: parsedUrl.protocol,
      hostname: bareHost,
      port,
      method: 'GET',
      path: `${parsedUrl.pathname || '/'}${parsedUrl.search || ''}`,
      headers: {
        'User-Agent': WEB_USER_AGENT,
        Accept: accept,
        'Accept-Encoding': 'gzip, deflate, br',
        Host: parsedUrl.host,
        Connection: 'close',
      },
      // Pin socket connection strictly to the validated IP(s) resolved before this call.
      lookup: (_host, opts, cb) => {
        if (opts && opts.all) {
          cb(null, pinnedAddresses.map((p) => ({ address: p.address, family: p.family })));
        } else {
          cb(null, pinnedAddresses[0].address, pinnedAddresses[0].family);
        }
      },
      // Do not send SNI for bare IP literals (RFC 6066)
      ...(isHttps && !isIpLiteral ? { servername: bareHost } : {}),
      // Avoid Node autoSelectFamily extra lookups outside our pinned list
      autoSelectFamily: false,
    };

    req = transport.request(reqOpts, (res) => {
      const status = res.statusCode || 0;
      const headers = res.headers || {};

      // Redirect: destroy connection immediately (do not keep downloading redirect body) and follow next hop
      if (status >= 300 && status < 400 && headers.location) {
        res.destroy();
        req.destroy();
        finish(null, { status, headers, buffer: Buffer.alloc(0) });
        return;
      }

      const contentLen = Number(headers['content-length']);
      if (Number.isFinite(contentLen) && contentLen > maxBytes) {
        res.destroy();
        req.destroy();
        finish(httpError(413, 'This web page is too large to save.'));
        return;
      }

      const encoding = String(headers['content-encoding'] || '').trim().toLowerCase();
      let rawBytes = 0;
      let outBytes = 0;
      const chunks = [];

      res.on('data', (chunk) => {
        rawBytes += chunk.length;
        if (rawBytes > maxBytes) {
          finish(httpError(413, 'This web page is too large to save.'));
        }
      });

      let stream = res;
      if (encoding === 'gzip' || encoding === 'x-gzip') {
        const gunzip = zlib.createGunzip();
        res.pipe(gunzip);
        stream = gunzip;
      } else if (encoding === 'deflate') {
        const inflate = zlib.createInflate();
        res.pipe(inflate);
        stream = inflate;
      } else if (encoding === 'br') {
        const brotli = zlib.createBrotliDecompress();
        res.pipe(brotli);
        stream = brotli;
      }
      activeStream = stream;

      res.on('error', () => {
        finish(httpError(502, 'Could not read the response from that website.'));
      });
      stream.on('error', () => {
        finish(httpError(502, 'Could not read the response from that website.'));
      });
      stream.on('data', (chunk) => {
        outBytes += chunk.length;
        if (outBytes > maxBytes) {
          finish(httpError(413, 'This web page is too large to save.'));
          return;
        }
        chunks.push(chunk);
      });
      stream.on('end', () => {
        finish(null, { status, headers, buffer: Buffer.concat(chunks) });
      });
    });

    req.on('error', (err) => {
      if (err && err.name === 'AbortError') {
        finish(err);
        return;
      }
      finish(httpError(502, 'Could not connect to that website.'));
    });

    req.end();
  });
}

export async function safeFetchUrl(rawUrl, {
  accept = 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
  maxBytes = MAX_WEB_HTML_BYTES,
  timeoutMs = WEB_HTML_TIMEOUT_MS,
  maxRedirects = MAX_WEB_REDIRECTS,
  signal = null,
  _testNetwork = null,
} = {}) {
  let currentUrlStr = rawUrl;
  const deadline = Date.now() + timeoutMs;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      throw httpError(504, 'The website took too long to respond.');
    }
    const { parsed, bareHost } = validateWebUrlSyntax(currentUrlStr, { _testNetwork });
    const pinned = await resolveAndPinHost(bareHost, { _testNetwork, timeoutMs: remainingMs });
    const afterDnsMs = deadline - Date.now();
    if (afterDnsMs <= 0) {
      throw httpError(504, 'The website took too long to respond.');
    }
    const resp = await singlePinnedRequest(parsed, bareHost, pinned, {
      accept,
      maxBytes,
      timeoutMs: afterDnsMs,
      signal,
    });

    if (resp.status >= 300 && resp.status < 400 && resp.headers.location) {
      if (hop === maxRedirects) {
        throw httpError(502, 'That web address redirected too many times.');
      }
      const loc = Array.isArray(resp.headers.location)
        ? resp.headers.location[0]
        : String(resp.headers.location);
      let nextUrl;
      try {
        nextUrl = new URL(loc, parsed.href).href;
      } catch {
        throw httpError(502, 'That web address redirected to an invalid address.');
      }
      currentUrlStr = nextUrl;
      continue;
    }

    return {
      status: resp.status,
      headers: resp.headers,
      buffer: resp.buffer,
      finalUrl: parsed.href,
    };
  }

  throw httpError(502, 'That web address redirected too many times.');
}

// ---------- URL Canonicalization (Condition 2) ----------

export function normalizeStoredUrl(rawUrl) {
  const u = new URL(rawUrl);
  u.hash = '';
  if ((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443')) {
    u.port = '';
  }
  return u.href;
}

export function resolveSafeCanonicalUrl(finalUrl, canonicalHref) {
  const cleanFinal = normalizeStoredUrl(finalUrl);
  if (!canonicalHref || typeof canonicalHref !== 'string' || !canonicalHref.trim()) {
    return cleanFinal;
  }
  try {
    const finalParsed = new URL(cleanFinal);
    const cand = new URL(canonicalHref.trim(), finalParsed.href);
    if (cand.protocol !== 'http:' && cand.protocol !== 'https:') return cleanFinal;
    if (cand.hostname.toLowerCase() !== finalParsed.hostname.toLowerCase()) return cleanFinal;
    // Refuse site root canonicals (e.g. "https://example.com/") so distinct articles don't collide
    const cleanPath = (cand.pathname || '/').replace(/\/+$/, '');
    if (!cleanPath) return cleanFinal;
    return normalizeStoredUrl(cand.href);
  } catch {
    return cleanFinal;
  }
}

// ---------- HTML Metadata, JSON-LD, & Boilerplate Stripping ----------

// Whole CSS class/id tokens representing page chrome (never matched on layout/state modifiers like "has-sidebar" or "comments-section-enabled")
const LAYOUT_MODIFIER_TOKEN_RE = /^(?:has|no|with|without|is|layout|page|grid|col|cols|show|hide)-/i;
const STATE_MODIFIER_SUFFIX_RE =
  /[-_](?:enabled|disabled|allowed|disallowed|count|available|ready|supported|present)$/i;
// Page-state suffixes (e.g. "cookie-banner-visible", "site-header-fixed") often stand on <body> or
// an outer wrapper around the article; strip bare banners carrying them, but never drop a wrapper
// that holds the article itself.
const STATE_WRAPPER_SUFFIX_RE =
  /[-_](?:visible|fixed|sticky|open|closed|shown|active|pinned|floating|docked)$/i;

const BOILERPLATE_TOKEN_RE =
  /^(?:nav|navbar|navigation|site-nav|main-nav|top-nav|post-nav|post-navigation|nav-links|menu|menubar|sidebar|side-bar|right-sidebar|left-sidebar|sidebar-widget|sidebar-box|aside-widget|breadcrumb|breadcrumbs|cookie|cookies|cookie-banner|cookie-banner-wrapper|cookie-notice|cookie-consent|consent-banner|gdpr|gdpr-banner|popup|modal|overlay|share|sharing|share-bar|share-buttons|share-links|social-share|social-links|social-buttons|related-posts|related-articles|related-stories|more-stories|read-next|recommended-posts|comments?|comment-list|comment-section|comments-section|comments-area|comments-wrapper|comments-wrap|comment-thread|comment-threads|comment-box|comment-respond|comment-form|user-comments|reader-comments|disqus|respond|newsletter|newsletter-box|newsletter-signup|subscribe-box|subscription-box|signup-box|sign-up-box|paywall|promo|promo-box|advert|advertisement|ad-slot|ad-container|ad-banner|sponsored|footer|site-footer|page-footer|site-header|top-bar|topbar|toolbar|skip-link|screen-reader|sr-only|visually-hidden|print-only|author-bio-box|tags-list|legal-notice|legal-footer|copyright|privacy-notice|terms-notice)$/i;

const BOILERPLATE_COMPOUND_RE =
  /(?:^|[-_])(?:comments?-area|comment-list|comment-section|comments-section|comments-wrapper|comment-thread|comment-respond|comment-form|reader-comments|user-comments|sidebar-widget|aside-widget|post-navigation|nav-links|related-posts|related-articles|related-stories|share-buttons|social-share|newsletter-signup|newsletter-box|cookie-banner|cookie-notice|cookie-consent|ad-slot|ad-container|site-footer|page-footer|site-header)(?:$|[-_])/i;

// Containers that unambiguously represent comments, sidebar widgets, or page chrome rather than a
// page-layout or page-builder wrapper (so an inner .post-content or <article class="comment"> inside
// them must not rescue them). Never match generic `widget`/`widget-wrap` used by Blogger/Elementor/SiteOrigin.
const STRICT_CHROME_CONTAINER_RE =
  /^(?:comments?|comment-list|comment-section|comments-section|comments-area|comments-wrapper|comments-wrap|comment-thread|comment-threads|comment-box|comment-respond|comment-form|user-comments|reader-comments|disqus|respond|sidebar-widget|sidebar-box|aside-widget|related-posts|related-articles|related-stories|more-stories|read-next|recommended-posts|share-bar|share-buttons|share-links|social-share|newsletter-box|newsletter-signup|subscribe-box|subscription-box|cookie-banner|cookie-banner-wrapper|cookie-notice|cookie-consent|consent-banner|ad-slot|ad-container|ad-banner)$/i;

const POST_OR_LAYOUT_CLASS_RE =
  /^(?:post|post-wrap|post-wrapper|entry|entry-wrap|entry-wrapper|story|story-wrap|story-wrapper|article|article-wrap|article-wrapper|row|container|container-fluid|wrap|wrapper|layout|grid|page|site|site-content|page-content|main-content|content-wrap|content-wrapper|page-wrap|page-wrapper|layout-wrap|layout-wrapper)$/i;

const PAGE_BUILDER_WIDGET_RE = /^(?:blog|so-panel|sow-|elementor-|vc_|et_pb_|wp-block-)/i;

const COMMENT_OR_CARD_ARTICLE_RE =
  /\b(?:comment|comments|comment-body|comment-content|comment-list|comment-item|reply|related|card|teaser|promo)\b/i;

// Secondary non-story sibling containers (ignored only when outside a real <article> on a page that already has one)
const UNRELATED_SIBLING_RE =
  /^(?:about|about-us|about-site|about-author|author-bio|author-info|author-box|bio|colophon|site-info|site-description|meta-box|widget|widgets|widget-area)$/i;

const POSITIVE_CONTENT_RE =
  /\b(?:article|article-body|article-content|post-content|post-body|entry-content|entry-body|story-body|story-content|main-content|page-content|markdown-body|prose|reading-body|rich-text|text-body|blog-post)\b/i;

const EMPTY_APP_ROOT_ID_RE = /^(?:root|app|__next|__nuxt|gatsby-focus-wrapper|svelte|main-app)$/i;

const PAYWALL_TEXT_RE =
  /\b(?:subscribe to continue|sign in to continue|log in to continue|create a free account to read|already a subscriber|this article is for subscribers|unlock this article|membership required|become a member to read|register to keep reading)\b/i;

const JS_SHELL_RE =
  /\b(?:enable javascript|javascript is required|requires javascript|turn on javascript|please enable js|browser does not support javascript|need to enable javascript)\b/i;

function parseIsoDate(raw) {
  if (!raw || typeof raw !== 'string') return { published: '', year: null };
  const s = raw.trim();
  const iso = s.match(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    if (y >= 1000 && y <= 2999 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return { published: `${iso[1]}-${iso[2]}-${iso[3]}`, year: y };
    }
  }
  const y = parseYearValue(s);
  return { published: '', year: y };
}

function extractAuthorFromJsonLd(val) {
  if (!val) return '';
  if (typeof val === 'string') return collapseProseWhitespace(val);
  if (Array.isArray(val)) {
    const names = val.map(extractAuthorFromJsonLd).filter(Boolean);
    return names.join(', ');
  }
  if (typeof val === 'object') {
    if (typeof val.name === 'string') return collapseProseWhitespace(val.name);
    if (Array.isArray(val.name)) return extractAuthorFromJsonLd(val.name);
  }
  return '';
}

function rawChildText(node) {
  if (!node) return '';
  if (node.type === 'text') return node.data || '';
  if (!node.children) return '';
  let out = '';
  for (const ch of node.children) out += rawChildText(ch);
  return out;
}

function collectJsonLdSignals(doc) {
  const out = {
    title: '',
    author: '',
    rawDate: '',
    siteName: '',
    isPaywalled: false,
  };

  function visitObj(obj) {
    if (!obj || typeof obj !== 'object') return;
    if (Array.isArray(obj)) {
      for (const item of obj) visitObj(item);
      return;
    }
    if (Array.isArray(obj['@graph'])) {
      visitObj(obj['@graph']);
    }
    const rawType = obj['@type'];
    const types = Array.isArray(rawType) ? rawType : (rawType ? [rawType] : []);
    const isArticle = types.some((t) =>
      /^(?:Article|NewsArticle|BlogPosting|ScholarlyArticle|Report|WebPage|Essay|OpinionNewsArticle)$/i.test(String(t))
    );
    if (obj.isAccessibleForFree === false || String(obj.isAccessibleForFree).toLowerCase() === 'false') {
      out.isPaywalled = true;
    }
    if (isArticle) {
      if (!out.title && typeof obj.headline === 'string') out.title = collapseProseWhitespace(obj.headline);
      if (!out.title && typeof obj.name === 'string') out.title = collapseProseWhitespace(obj.name);
      if (!out.author && obj.author) out.author = extractAuthorFromJsonLd(obj.author);
      if (!out.rawDate && typeof obj.datePublished === 'string') out.rawDate = obj.datePublished;
      if (!out.rawDate && typeof obj.dateCreated === 'string') out.rawDate = obj.dateCreated;
      if (!out.siteName && obj.publisher && typeof obj.publisher.name === 'string') {
        out.siteName = collapseProseWhitespace(obj.publisher.name);
      }
    }
  }

  function walk(node) {
    if (!node) return;
    if (isElement(node) && tagName(node) === 'script') {
      const t = getAttr(node, 'type').toLowerCase().split(';')[0].trim();
      if (t === 'application/ld+json') {
        const text = rawChildText(node).trim();
        if (text && text.length <= 512 * 1024) {
          try {
            visitObj(JSON.parse(text));
          } catch {
            // ignore malformed JSON-LD
          }
        }
      }
      return;
    }
    if (node.children) {
      for (const ch of node.children) walk(ch);
    }
  }
  walk(doc);
  return out;
}

function extractPageMetadataAndSignals(doc, finalUrl) {
  const head = findFirstTag(doc, 'head');
  const htmlEl = findFirstTag(doc, 'html');
  const bodyEl = findFirstTag(doc, 'body');

  let titleTag = '';
  let ogTitle = '';
  let author = '';
  let description = '';
  let rawDate = '';
  let siteName = '';
  let canonicalHref = '';
  const keywords = [];

  const titleEl = head ? findFirstTag(head, 'title') : findFirstTag(doc, 'title');
  if (titleEl) titleTag = collapseProseWhitespace(extractPlainTextSimple(titleEl));

  const lang = (
    (bodyEl && (getAttr(bodyEl, 'xml:lang') || getAttr(bodyEl, 'lang'))) ||
    (htmlEl && (getAttr(htmlEl, 'xml:lang') || getAttr(htmlEl, 'lang'))) ||
    ''
  ).trim();
  const dir = (
    (bodyEl && getAttr(bodyEl, 'dir')) ||
    (htmlEl && getAttr(htmlEl, 'dir')) ||
    ''
  ).trim().toLowerCase();

  let hasPasswordInput = false;
  let scriptCount = 0;
  let noscriptJsRequired = false;
  let hasVisiblePaywallClass = false;
  let hasEmptyAppRoot = false;
  let hasSemanticArticleProse = false;
  let timeDate = '';
  let relAuthor = '';

  function walk(node) {
    if (!node) return;
    if (isElement(node)) {
      const t = tagName(node);
      if (t === 'script') {
        scriptCount++;
        return;
      }
      if (t === 'noscript') {
        const txt = rawChildText(node);
        if (JS_SHELL_RE.test(txt)) noscriptJsRequired = true;
        return;
      }
      if (t === 'input') {
        if (getAttr(node, 'type').toLowerCase() === 'password') {
          hasPasswordInput = true;
        }
      } else if (t === 'meta') {
        const name = (getAttr(node, 'name') || getAttr(node, 'property') || '').trim().toLowerCase();
        const content = collapseProseWhitespace(getAttr(node, 'content'));
        if (name && content) {
          if (!ogTitle && (name === 'og:title' || name === 'twitter:title' || name === 'dc.title')) {
            ogTitle = content;
          } else if (
            !author &&
            (name === 'author' || name === 'dc.creator' || name === 'dcterms.creator' || name === 'byl' || name === 'parsely-author')
          ) {
            author = content;
          } else if (!author && name === 'article:author' && !/^https?:\/\//i.test(content)) {
            author = content;
          } else if (!description && (name === 'description' || name === 'og:description' || name === 'dc.description')) {
            description = content;
          } else if (!siteName && (name === 'og:site_name' || name === 'application-name')) {
            siteName = content;
          } else if (
            !rawDate &&
            (name === 'article:published_time' ||
              name === 'og:published_time' ||
              name === 'publish-date' ||
              name === 'pubdate' ||
              name === 'date' ||
              name === 'dc.date' ||
              name === 'dc.date.issued' ||
              name === 'parsely-pub-date')
          ) {
            rawDate = content;
          } else if (name === 'keywords' || name === 'dc.subject') {
            for (const kw of content.split(/[;,]+/)) {
              const c = collapseProseWhitespace(kw);
              if (c) keywords.push(c);
            }
          }
        }
      } else if (t === 'link') {
        const rel = getAttr(node, 'rel').toLowerCase().split(/\s+/);
        if (!canonicalHref && rel.includes('canonical')) {
          canonicalHref = getAttr(node, 'href').trim();
        }
      } else if (t === 'time' && !timeDate) {
        const dt = getAttr(node, 'datetime').trim();
        if (dt && /\d{4}/.test(dt)) timeDate = dt;
      } else if ((t === 'a' || t === 'span') && !relAuthor) {
        const rel = getAttr(node, 'rel').toLowerCase().split(/\s+/);
        if (rel.includes('author')) {
          const txt = collapseProseWhitespace(extractPlainTextSimple(node));
          if (txt && txt.length <= 120) relAuthor = txt;
        }
      }

      const nodeId = getAttr(node, 'id').trim();
      if (EMPTY_APP_ROOT_ID_RE.test(nodeId)) {
        const rootTxt = collapseProseWhitespace(extractPlainTextSimple(node));
        if (rootTxt.length <= 20) hasEmptyAppRoot = true;
      }
      if (t === 'article' || t === 'main' || getAttr(node, 'role').toLowerCase() === 'main') {
        const artTxt = collapseProseWhitespace(extractFormAwarePlainText(node));
        if (wordCount(artTxt) >= MIN_ARTICLE_WORDS) hasSemanticArticleProse = true;
      }

      const idAndClass = `${nodeId} ${getAttr(node, 'class')}`;
      if (
        !isHiddenElement(node) &&
        /\b(?:paywall|subscribe-wall|metered-wall|login-wall|regwall)\b/i.test(idAndClass) &&
        collapseProseWhitespace(extractPlainTextSimple(node)).length > 10
      ) {
        hasVisiblePaywallClass = true;
      }
    }
    if (node.children) {
      for (const ch of node.children) walk(ch);
    }
  }
  walk(doc);

  const jsonLd = collectJsonLdSignals(doc);
  let chosenTitle = ogTitle || jsonLd.title || titleTag;
  const chosenSiteName = siteName || jsonLd.siteName || new URL(finalUrl).hostname.replace(/^www\./i, '');

  // Strip trailing " | Site Name" or " — Site Name" from <title> when it duplicates siteName
  if (chosenTitle && chosenSiteName && chosenTitle === titleTag) {
    const escapedSite = chosenSiteName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const stripped = chosenTitle.replace(new RegExp(`\\s*[|—–\\-·:]\\s*${escapedSite}\\s*$`, 'i'), '').trim();
    if (stripped.length >= 4) chosenTitle = stripped;
  }

  const chosenAuthor = author || jsonLd.author || relAuthor || '';
  const { published, year } = parseIsoDate(rawDate || jsonLd.rawDate || timeDate);
  const canonicalUrl = resolveSafeCanonicalUrl(finalUrl, canonicalHref);

  return {
    title: chosenTitle,
    author: chosenAuthor,
    description,
    keywords: [...new Set(keywords)],
    siteName: chosenSiteName,
    published,
    year,
    lang,
    dir: dir === 'rtl' || dir === 'ltr' ? dir : '',
    canonicalUrl,
    signals: {
      hasPasswordInput,
      scriptCount,
      noscriptJsRequired,
      hasEmptyAppRoot,
      hasSemanticArticleProse,
      jsonLdPaywalled: Boolean(jsonLd.isPaywalled),
      hasVisiblePaywallClass,
      isPaywalled: hasVisiblePaywallClass || Boolean(jsonLd.isPaywalled),
    },
  };
}

// ---------- Readable Article Container Scoring ----------

const PRUNE_TAGS = new Set([
  'head',
  'title',
  'meta',
  'link',
  'script',
  'style',
  'noscript',
  'template',
  'iframe',
  'object',
  'embed',
  'svg',
  'canvas',
  'form',
  'nav',
  'aside',
  'footer',
  'button',
  'input',
  'select',
  'textarea',
  'dialog',
]);

// Content-bearing prose tags must never be dropped solely by their id/class attributes
// (lists like <ul class="menu"> or <ul class="related-posts"> CAN still be dropped as boilerplate).
const NEVER_BOILERPLATE_TAGS = new Set([
  'html',
  'body',
  'main',
  'article',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'blockquote',
  'pre',
  'code',
  'table',
  'figure',
  'figcaption',
]);

function isHiddenElement(node) {
  if (!isElement(node)) return false;
  if (node.attribs && Object.prototype.hasOwnProperty.call(node.attribs, 'hidden')) return true;
  if (getAttr(node, 'aria-hidden').toLowerCase() === 'true') return true;
  const st = getAttr(node, 'style').toLowerCase().replace(/\s+/g, '');
  if (st.includes('display:none') || st.includes('visibility:hidden')) return true;
  return false;
}

const EXPLICIT_PAGE_FORM_RE = /^(?:aspnetform|form1|mainform|pageform|theform|masterform)$/i;
const NON_PAGE_FORM_RE =
  /\b(?:comment|comments|comment-form|commentform|respond|reply|search|search-form|searchform|login|signin|sign-in|log-in|signup|sign-up|register|newsletter|subscribe|subscription|checkout|cart|contact|contact-form|feedback|poll|survey|paywall|cookie|consent)\b/i;
const FORM_CONTROL_TEXT_TAGS = new Set(['label', 'option', 'optgroup', 'fieldset', 'legend', 'button', 'select', 'textarea', 'input']);
const pageWrapperFormCache = new WeakMap();

function extractFormAwarePlainText(node, { skipControls = false } = {}) {
  if (!node) return '';
  if (node.type === 'text') return node.data || '';
  if (node.type === 'root') {
    return (node.children || []).map((ch) => extractFormAwarePlainText(ch, { skipControls })).join('');
  }
  if (!isElement(node)) return '';
  const t = tagName(node);
  if (t === 'form') {
    if (!isPageWrapperForm(node)) return '';
    return (node.children || []).map((ch) => extractFormAwarePlainText(ch, { skipControls })).join('');
  }
  if (PRUNE_TAGS.has(t) || isHiddenElement(node)) return '';
  if (skipControls && FORM_CONTROL_TEXT_TAGS.has(t)) return '';
  if (t === 'rt' || t === 'rp' || t === 'annotation' || t === 'annotation-xml') return '';
  return (node.children || []).map((ch) => extractFormAwarePlainText(ch, { skipControls })).join('');
}

function isPositiveContentContainer(node) {
  if (!isElement(node)) return false;
  const sig = `${getAttr(node, 'id')} ${getAttr(node, 'class')}`.trim();
  return Boolean(sig && POSITIVE_CONTENT_RE.test(sig) && !COMMENT_OR_CARD_ARTICLE_RE.test(sig));
}

function isModifierToken(tok) {
  return LAYOUT_MODIFIER_TOKEN_RE.test(tok) || STATE_MODIFIER_SUFFIX_RE.test(tok);
}

function isStrictChromeContainer(node) {
  if (!isElement(node)) return false;
  const t = tagName(node);
  if (NEVER_BOILERPLATE_TAGS.has(t)) return false;
  const rawClass = getAttr(node, 'class').trim();
  const rawId = getAttr(node, 'id').trim();
  const classTokens = rawClass ? rawClass.split(/\s+/).filter(Boolean) : [];
  if (classTokens.some((tok) => POST_OR_LAYOUT_CLASS_RE.test(tok))) return false;
  const tokens = rawId && t !== 'section' ? [...classTokens, rawId] : classTokens;
  return tokens.some((tok) => !isModifierToken(tok) && !STATE_WRAPPER_SUFFIX_RE.test(tok) && (STRICT_CHROME_CONTAINER_RE.test(tok) || BOILERPLATE_COMPOUND_RE.test(tok)));
}

function inspectPageWrapperForm(node) {
  if (!isElement(node) || tagName(node) !== 'form') return { unwrap: false, isExplicitOrProtected: false };
  if (pageWrapperFormCache.has(node)) return pageWrapperFormCache.get(node);
  // Pre-seed false to guard against any unexpected re-entry on the same node
  const rejected = { unwrap: false, isExplicitOrProtected: false };
  pageWrapperFormCache.set(node, rejected);

  if (isHiddenElement(node)) return rejected;
  const role = getAttr(node, 'role').toLowerCase();
  if (role === 'search' || role === 'dialog' || role === 'navigation' || role === 'complementary' || role === 'contentinfo') {
    return rejected;
  }
  const rawId = getAttr(node, 'id').trim();
  const rawName = getAttr(node, 'name').trim();
  const rawClass = getAttr(node, 'class').trim();
  const sig = `${rawId} ${rawName} ${rawClass}`.trim();
  if (sig && NON_PAGE_FORM_RE.test(sig)) return rejected;

  let isExplicitPageForm = EXPLICIT_PAGE_FORM_RE.test(rawId) || EXPLICIT_PAGE_FORM_RE.test(rawName);
  let hasProtectedInner = false;
  let hasDirectUserInput = false;
  let visibleControls = 0;
  let totalChars = 0;
  let linkChars = 0;
  let pCount = 0;
  let brCount = 0;
  const proseChunks = [];

  const scan = (n, inLink, inCode) => {
    if (!n) return;
    if (n.type === 'text') {
      const txt = collapseProseWhitespace(n.data || '');
      if (!txt) return;
      totalChars += txt.length;
      if (inLink) linkChars += txt.length;
      proseChunks.push(txt);
      return;
    }
    if (!isElement(n)) return;
    const t = tagName(n);
    if (isHiddenElement(n)) return;
    if (t === 'input') {
      const inName = getAttr(n, 'name').trim();
      const inId = getAttr(n, 'id').trim();
      const inType = getAttr(n, 'type').trim().toLowerCase() || 'text';
      if (inType === 'hidden' && /^(?:__VIEWSTATE|__EVENTVALIDATION|__VIEWSTATEGENERATOR)$/i.test(inName || inId)) {
        isExplicitPageForm = true;
      } else if (!['hidden', 'submit', 'button', 'image', 'reset'].includes(inType)) {
        visibleControls += 1;
        if (inType === 'password' || inType === 'email') hasDirectUserInput = true;
      }
      return;
    }
    if (t === 'select' || t === 'textarea') {
      visibleControls += 1;
      if (t === 'textarea') hasDirectUserInput = true;
      return;
    }
    if (t === 'form' || PRUNE_TAGS.has(t) || FORM_CONTROL_TEXT_TAGS.has(t)) return;
    if (t === 'header') {
      const hTxt = collapseProseWhitespace(extractPlainTextSimple(n));
      if (wordCount(hTxt) < 60) return;
    }
    if (!inCode && isStrictChromeContainer(n)) return;
    const nSig = `${getAttr(n, 'id')} ${getAttr(n, 'class')}`.trim();
    const nRole = getAttr(n, 'role').toLowerCase();
    if (
      nRole === 'navigation' ||
      nRole === 'banner' ||
      nRole === 'complementary' ||
      nRole === 'contentinfo' ||
      nRole === 'search' ||
      nRole === 'dialog'
    ) {
      return;
    }
    if (!NEVER_BOILERPLATE_TAGS.has(t) && nSig) {
      const clsToks = getAttr(n, 'class').trim().split(/\s+/).filter(Boolean);
      const idTok = t !== 'section' ? getAttr(n, 'id').trim() : '';
      const toks = idTok ? [...clsToks, idTok] : clsToks;
      const hasLayout = clsToks.some((tok) => POST_OR_LAYOUT_CLASS_RE.test(tok));
      if (!hasLayout && !isPositiveContentContainer(n) && toks.some((tok) => !isModifierToken(tok) && !STATE_WRAPPER_SUFFIX_RE.test(tok) && (BOILERPLATE_TOKEN_RE.test(tok) || BOILERPLATE_COMPOUND_RE.test(tok)))) {
        return;
      }
    }
    if (t === 'article' || t === 'main' || nRole === 'main') {
      if (!COMMENT_OR_CARD_ARTICLE_RE.test(nSig)) {
        const innerTxt = collapseProseWhitespace(extractFormAwarePlainText(n, { skipControls: true }));
        if (wordCount(innerTxt) >= 80) hasProtectedInner = true;
      }
    } else if (isPositiveContentContainer(n) && isExplicitPageForm) {
      const innerTxt = collapseProseWhitespace(extractFormAwarePlainText(n, { skipControls: true }));
      if (wordCount(innerTxt) >= 80) hasProtectedInner = true;
    }
    if (t === 'p') {
      const pt = collapseProseWhitespace(extractFormAwarePlainText(n, { skipControls: true }));
      if (pt.length >= 25) pCount += 1;
    } else if (t === 'br') {
      brCount += 1;
    }
    const nextInLink = inLink || t === 'a';
    const nextInCode = inCode || t === 'pre' || t === 'code';
    if (n.children) {
      for (const ch of n.children) scan(ch, nextInLink, nextInCode);
    }
  };

  for (const ch of node.children || []) scan(ch, false, false);

  const proseWords = wordCount(proseChunks.join(' '));
  const linkDensity = totalChars > 0 ? linkChars / totalChars : 1;
  const hasStructuredProse = proseWords >= MIN_ARTICLE_WORDS && linkDensity < 0.35 && (pCount >= 2 || brCount >= 4);
  const unwrap = Boolean(
    hasProtectedInner ||
      (isExplicitPageForm && hasStructuredProse && visibleControls <= 8) ||
      (hasStructuredProse && !hasDirectUserInput && visibleControls <= 2)
  );
  const info = { unwrap, isExplicitOrProtected: Boolean(hasProtectedInner || isExplicitPageForm) };
  pageWrapperFormCache.set(node, info);
  return info;
}

function isPageWrapperForm(node, { insideArticle = false, insideContent = false } = {}) {
  if (!isElement(node) || tagName(node) !== 'form') return false;
  if (insideArticle) return false;
  const info = inspectPageWrapperForm(node);
  if (!info.unwrap) return false;
  if (insideContent && !info.isExplicitOrProtected) return false;
  return true;
}

function isPrunedNode(node, { insideArticle = false, insideContent = false } = {}) {
  const t = tagName(node);
  if (t === 'form') return !isPageWrapperForm(node, { insideArticle, insideContent });
  return PRUNE_TAGS.has(t);
}

function containsProtectedArticle(node, { tagsOnly = false } = {}) {
  if (!node || !node.children) return false;
  for (const ch of node.children) {
    if (!isElement(ch)) continue;
    const t = tagName(ch);
    if (isPrunedNode(ch) || isHiddenElement(ch)) continue;
    if (isStrictChromeContainer(ch)) continue;
    const sig = `${getAttr(ch, 'id')} ${getAttr(ch, 'class')}`;
    const isCommentOrCard = COMMENT_OR_CARD_ARTICLE_RE.test(sig);
    const isPositive = sig.trim() && POSITIVE_CONTENT_RE.test(sig);
    if (isCommentOrCard && !isPositive) continue;
    if (t === 'article') {
      if (isCommentOrCard) continue;
      if (wordCount(collapseProseWhitespace(extractFormAwarePlainText(ch))) >= 80) return true;
      continue;
    }
    if (t === 'main' || getAttr(ch, 'role').toLowerCase() === 'main') {
      if (wordCount(collapseProseWhitespace(extractFormAwarePlainText(ch))) >= 80) return true;
      continue;
    }
    if (!tagsOnly && isPositive && !isCommentOrCard) {
      if (wordCount(collapseProseWhitespace(extractFormAwarePlainText(ch))) >= 80) return true;
    }
    if (containsProtectedArticle(ch, { tagsOnly })) return true;
  }
  return false;
}

function isBoilerplateContainer(node, { insideArticle = false, insideContent = false, pageHasMainArticle = false } = {}) {
  if (!isElement(node)) return false;
  const t = tagName(node);
  if (NEVER_BOILERPLATE_TAGS.has(t)) return false;
  const role = getAttr(node, 'role').toLowerCase();
  if (role === 'navigation' || role === 'banner' || role === 'complementary' || role === 'contentinfo' || role === 'search' || role === 'dialog') {
    return true;
  }
  const rawClass = getAttr(node, 'class').trim();
  const rawId = getAttr(node, 'id').trim();
  const sig = `${rawId} ${rawClass}`.trim();
  if (!sig) return false;
  if (POSITIVE_CONTENT_RE.test(sig) && !COMMENT_OR_CARD_ARTICLE_RE.test(sig)) return false;

  // Check CSS class tokens on any non-prose container, and check id on non-section containers
  // (keeping <section id="related-work"> and <section id="share-of-income"> safe while stripping <div id="comments"> and <div id="sidebar">).
  const classTokens = rawClass ? rawClass.split(/\s+/).filter(Boolean) : [];
  const tokensToCheck = [...classTokens];
  if (rawId && t !== 'section') {
    tokensToCheck.push(rawId);
  }

  const isPageBuilderWidget = classTokens.some((tok) => PAGE_BUILDER_WIDGET_RE.test(tok));
  let matchedChrome = false;
  let matchedStrictChrome = false;
  let matchedStateWrapper = false;
  for (const tok of tokensToCheck) {
    if (isModifierToken(tok)) continue;
    if (BOILERPLATE_TOKEN_RE.test(tok) || BOILERPLATE_COMPOUND_RE.test(tok)) {
      matchedChrome = true;
      if (STATE_WRAPPER_SUFFIX_RE.test(tok)) {
        matchedStateWrapper = true;
      } else if (STRICT_CHROME_CONTAINER_RE.test(tok) || BOILERPLATE_COMPOUND_RE.test(tok)) {
        matchedStrictChrome = true;
      }
      continue;
    }
    if (pageHasMainArticle && !insideArticle && !isPageBuilderWidget && t !== 'section' && UNRELATED_SIBLING_RE.test(tok)) {
      matchedChrome = true;
    }
  }
  if (!matchedChrome) return false;

  const hasPostOrLayoutClass = classTokens.some((tok) => POST_OR_LAYOUT_CLASS_RE.test(tok));

  // Already inside <article>: chrome containers here are never outer page wrappers.
  if (insideArticle) return true;

  // Explicit comment-thread, widget, related-posts, newsletter, or ad containers without a layout/post
  // wrapper class must not be rescued by an inner .post-content or <article class="comment">.
  if (matchedStrictChrome && !hasPostOrLayoutClass) return true;

  // Inside a positive content container (e.g. .post-content): drop nested non-layout chrome
  // (such as .sidebar or #comments inside .post-content), while keeping outer layout wrappers
  // like .main-content > .row.right-sidebar > .col-md-8.
  if (insideContent && !hasPostOrLayoutClass) return true;

  // Never discard a layout wrapper (e.g. "site-content right-sidebar", "row right-sidebar > .col-md-8")
  // that encloses the actual <article>, <main>, .entry-content, or a substantial prose column.
  // When the page already has a real <article>, do not let a bare chrome box without a layout class
  // (e.g. <div class="sidebar"><div class="post-content">...</div></div>) be rescued by a class match alone.
  if (containsProtectedArticle(node, { tagsOnly: pageHasMainArticle && !hasPostOrLayoutClass })) return false;
  if (matchedStateWrapper && !matchedStrictChrome && !pageHasMainArticle) {
    let totalChars = 0, linkChars = 0, pCount = 0;
    for (const ch of node.children || []) {
      if (!isElement(ch)) continue;
      if (isPrunedNode(ch, { insideArticle }) || isHiddenElement(ch)) continue;
      const st = computeTextStats(ch, { insideArticle, insideContent, pageHasMainArticle });
      totalChars += st.totalChars;
      linkChars += st.linkChars;
      pCount += st.pCount;
    }
    const words = wordCount(collapseProseWhitespace(extractFormAwarePlainText(node)));
    const linkDensity = totalChars > 0 ? linkChars / totalChars : 1;
    if (words >= MIN_ARTICLE_WORDS && linkDensity < 0.35 && pCount >= 2) return false;
  }
  const SIDEBAR_ID_RE = /^(?:sidebar|side-bar|right-sidebar|left-sidebar|widgets?|aside)(?:[-_][\w-]+)?$/i;
  const PURE_LAYOUT_CLASS_RE = /^(?:row|container|container-fluid|wrap|wrapper|layout|grid|page|site|site-content|page-content|main-content|content-wrap|content-wrapper|page-wrap|page-wrapper|layout-wrap|layout-wrapper)$/i;
  const SIDEBAR_LAYOUT_CLASS_RE = /^(?:right-sidebar|left-sidebar|has-sidebar|with-sidebar|two-column|sidebar-right|sidebar-left)$/i;
  if (
    !SIDEBAR_ID_RE.test(rawId) &&
    classTokens.some((tok) => PURE_LAYOUT_CLASS_RE.test(tok)) &&
    classTokens.some((tok) => SIDEBAR_LAYOUT_CLASS_RE.test(tok))
  ) {
    for (const ch of node.children || []) {
      if (!isElement(ch)) continue;
      const ct = tagName(ch);
      if (isPrunedNode(ch, { insideArticle }) || isHiddenElement(ch)) continue;
      const csig = `${getAttr(ch, 'id')} ${getAttr(ch, 'class')}`;
      if (/\b(?:sidebar|side-bar|right-sidebar|left-sidebar|widget|widgets)\b/i.test(csig)) continue;
      const st = computeTextStats(ch, { insideArticle, insideContent, pageHasMainArticle });
      const words = wordCount(collapseProseWhitespace(extractFormAwarePlainText(ch)));
      if (words < MIN_ARTICLE_WORDS || st.linkDensity >= 0.35) continue;
      if (st.pCount >= 1) return false;
      let brCount = 0;
      const scanBr = (n) => {
        if (!n || brCount >= 2) return;
        if (isElement(n) && tagName(n) === 'br') brCount += 1;
        if (n.children) for (const k of n.children) scanBr(k);
      };
      scanBr(ch);
      if (brCount >= 2) return false;
    }
  }
  return true;
}

function hasRealMainArticle(root) {
  let found = false;
  function walk(n) {
    if (!n || found) return;
    if (isElement(n)) {
      const t = tagName(n);
      if (isPrunedNode(n) || isHiddenElement(n) || isStrictChromeContainer(n)) return;
      const sig = `${getAttr(n, 'id')} ${getAttr(n, 'class')}`;
      if (t === 'article' && !COMMENT_OR_CARD_ARTICLE_RE.test(sig) && !/\bexcerpt\b/i.test(sig)) {
        if (wordCount(collapseProseWhitespace(extractFormAwarePlainText(n))) >= MIN_ARTICLE_WORDS) {
          found = true;
          return;
        }
      }
    }
    if (n.children) {
      for (const ch of n.children) walk(ch);
    }
  }
  walk(root);
  return found;
}

function computeTextStats(node, { insideArticle = false, insideContent = false, pageHasMainArticle = false } = {}) {
  let totalChars = 0;
  let linkChars = 0;
  let pCount = 0;
  let pChars = 0;
  let commas = 0;

  function walk(n, inLink, inCode, inArt, inContent) {
    if (!n) return;
    if (n.type === 'text') {
      const txt = collapseProseWhitespace(n.data || '');
      if (!txt) return;
      totalChars += txt.length;
      if (inLink) linkChars += txt.length;
      const m = txt.match(/[,;،、]/g);
      if (m) commas += m.length;
      return;
    }
    if (n.type === 'root') {
      if (n.children) {
        for (const ch of n.children) walk(ch, inLink, inCode, inArt, inContent);
      }
      return;
    }
    if (!isElement(n)) return;
    const t = tagName(n);
    if (isPrunedNode(n, { insideArticle: inArt, insideContent: inContent }) || isHiddenElement(n)) return;
    if (!inCode && isBoilerplateContainer(n, { insideArticle: inArt, insideContent: inContent, pageHasMainArticle })) return;
    if (t === 'p') {
      const pt = collapseProseWhitespace(extractFormAwarePlainText(n));
      if (pt.length >= 25) {
        pCount++;
        pChars += pt.length;
      }
    }
    const nextInLink = inLink || t === 'a';
    const nextInCode = inCode || t === 'pre' || t === 'code';
    const nextInArt = inArt || t === 'article';
    const nextInContent = inContent || nextInArt || isPositiveContentContainer(n);
    if (n.children) {
      for (const ch of n.children) walk(ch, nextInLink, nextInCode, nextInArt, nextInContent);
    }
  }
  walk(node, false, false, insideArticle, insideContent);

  const linkDensity = totalChars > 0 ? linkChars / totalChars : 1;
  return { totalChars, linkChars, linkDensity, pCount, pChars, commas };
}

function pickBestArticleNode(doc) {
  const root = findFirstTag(doc, 'body') || findFirstTag(doc, 'html') || doc;
  const pageHasMainArticle = hasRealMainArticle(root);
  const candidates = [];

  function walk(node, inArt, inContent) {
    if (!node) return;
    if (node.type === 'root') {
      const stats = computeTextStats(node, { insideArticle: false, insideContent: false, pageHasMainArticle });
      if (stats.totalChars >= 120) {
        let score = (stats.pChars + stats.pCount * 40 + stats.commas * 12 + stats.totalChars * 0.25) * 0.85;
        if (stats.linkDensity > 0.5) score *= 0.15;
        else if (stats.linkDensity > 0.3) score *= 0.6;
        candidates.push({ node, score, stats });
      }
      if (node.children) {
        for (const ch of node.children) walk(ch, inArt, inContent);
      }
      return;
    }
    if (!isElement(node)) return;
    const t = tagName(node);
    if (isPrunedNode(node, { insideArticle: inArt, insideContent: inContent }) || isHiddenElement(node) || isBoilerplateContainer(node, { insideArticle: inArt, insideContent: inContent, pageHasMainArticle })) {
      return;
    }

    const nextInArt = inArt || t === 'article';
    const nextInContent = inContent || nextInArt || isPositiveContentContainer(node);
    if (t === 'article' || t === 'main' || t === 'section' || t === 'div' || t === 'body' || t === 'html' || t === 'form') {
      const stats = computeTextStats(node, { insideArticle: nextInArt, insideContent: nextInContent, pageHasMainArticle });
      if (stats.totalChars >= 120) {
        // Include a modest totalChars term so <br><br> essays without <p> tags still score cleanly
        let score = stats.pChars + stats.pCount * 40 + stats.commas * 12 + stats.totalChars * 0.25;
        const role = getAttr(node, 'role').toLowerCase();
        const sig = `${getAttr(node, 'id')} ${getAttr(node, 'class')}`;
        if (t === 'article') score *= 1.35;
        else if (t === 'main' || role === 'main') score *= 1.25;
        if (POSITIVE_CONTENT_RE.test(sig)) score *= 1.25;
        if (stats.linkDensity > 0.5) score *= 0.15;
        else if (stats.linkDensity > 0.3) score *= 0.6;
        if (t === 'body' || t === 'html' || t === 'form') score *= 0.88;
        candidates.push({ node, score, stats });
      }
    }
    if (node.children) {
      for (const ch of node.children) walk(ch, nextInArt, nextInContent);
    }
  }
  walk(root, false, false);

  if (candidates.length === 0) {
    return { node: root, stats: computeTextStats(root, { pageHasMainArticle }), pageHasMainArticle };
  }
  candidates.sort((a, b) => b.score - a.score);
  return { ...candidates[0], pageHasMainArticle };
}

// ---------- Clean Fragment Serialization + Image URL Discovery ----------

function escapeHtmlText(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlAttr(s) {
  return escapeHtmlText(s).replace(/"/g, '&quot;');
}

const PLACEHOLDER_IMG_RE = /(?:^|\/)(?:placeholder|spacer|blank|pixel|transparent|loading|lazy|1x1)(?:[._-][^/]*)?\.(?:gif|png|svg|webp)$/i;

function pickImageUrlFromElement(node, baseUrl) {
  const wAttr = parseInt(getAttr(node, 'width'), 10);
  const hAttr = parseInt(getAttr(node, 'height'), 10);
  if ((Number.isFinite(wAttr) && wAttr <= 2) || (Number.isFinite(hAttr) && hAttr <= 2)) {
    return null;
  }

  const srcAttr = getAttr(node, 'src').trim();
  const lazyAttr =
    getAttr(node, 'data-src').trim() ||
    getAttr(node, 'data-original').trim() ||
    getAttr(node, 'data-lazy-src').trim();

  // Prefer lazy real image over placeholder/data-URI src
  let raw = srcAttr;
  if (lazyAttr && (!raw || raw.startsWith('data:') || PLACEHOLDER_IMG_RE.test(raw.split(/[?#]/)[0]))) {
    raw = lazyAttr;
  }

  if (!raw || raw.startsWith('data:')) {
    const srcset = getAttr(node, 'srcset') || getAttr(node, 'data-srcset');
    if (srcset) {
      const firstCandidate = srcset.split(',')[0]?.trim().split(/\s+/)[0];
      if (firstCandidate) raw = firstCandidate;
    }
  }

  raw = String(raw || '').trim();
  if (!raw || raw.startsWith('data:') || raw.startsWith('blob:') || raw.startsWith('javascript:')) {
    return null;
  }

  try {
    const resolved = new URL(raw, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
    return resolved.href;
  } catch {
    return null;
  }
}

const VOID_HTML_TAGS = new Set(['br', 'hr', 'img', 'wbr']);
const KEPT_ATTRS = new Set(['href', 'alt', 'title', 'lang', 'dir', 'colspan', 'rowspan', 'id', 'class']);

function serializeCleanedArticle(rootNode, baseUrl, imageUrlsOut, { pageHasMainArticle = false } = {}) {
  const seenImgSet = new Set();

  function walk(node, isRoot, insideArticle, insideContent, inCode) {
    if (!node) return '';
    if (node.type === 'text') {
      return escapeHtmlText(node.data || '');
    }
    if (node.type === 'root') {
      let inner = '';
      if (node.children) {
        for (const ch of node.children) inner += walk(ch, false, insideArticle, insideContent, inCode);
      }
      return inner;
    }
    if (!isElement(node)) return '';
    const t = tagName(node);
    if (isPrunedNode(node, { insideArticle, insideContent }) || isHiddenElement(node)) return '';
    if (!isRoot && !inCode && isBoilerplateContainer(node, { insideArticle, insideContent, pageHasMainArticle })) return '';

    // Unwrap top-level html/body containers and page-wrapping ASP.NET <form> containers cleanly
    // so valid HTML without <body> or wrapped in <form id="aspnetForm"> never drops its article text.
    if (t === 'html' || t === 'body' || t === 'form') {
      let inner = '';
      if (node.children) {
        for (const ch of node.children) inner += walk(ch, false, insideArticle, insideContent, inCode);
      }
      return inner;
    }

    // Skip <header> inside non-root boilerplate if it has navigation links and little prose
    if (!isRoot && t === 'header') {
      const st = computeTextStats(node);
      if (st.linkDensity > 0.5 && st.pCount === 0) return '';
    }

    if (t === 'img') {
      const absUrl = pickImageUrlFromElement(node, baseUrl);
      if (!absUrl) return '';
      if (!seenImgSet.has(absUrl) && imageUrlsOut.length < MAX_WEB_IMAGES) {
        seenImgSet.add(absUrl);
        imageUrlsOut.push(absUrl);
      }
      const alt = getAttr(node, 'alt');
      return `<img src="${escapeHtmlAttr(absUrl)}"${alt ? ` alt="${escapeHtmlAttr(alt)}"` : ''} />`;
    }

    // Unwrap 1990s/2000s layout tables (no <th>, either single-column prose OR 1-2 row multi-column page-layout
    // frames holding a nested table or a long prose cell with paragraphs/<br><br>) so classic essays extract as
    // paragraphs instead of being skipped as link-grid tables, while keeping multi-row data tables intact.
    if (t === 'table') {
      let hasTh = false;
      let maxCols = 0;
      let minCols = Infinity;
      let rowCount = 0;
      let hasNestedTable = false;
      let hasLongProseCell = false;
      let hasEmptyOrImgOnlyCell = false;
      let hasColspan = false;
      let hasHeadingTag = false;
      let hasVerticalNavCell = false;
      let maxCellChars = 0;
      const NAV_CELL_WORDS_RE = /\b(?:home|about|contact|archive|blog|essays?|articles?|index|login|sign\s*in|subscribe|rss|feed|search|privacy|terms|menu|previous|next)\b/i;
      const cellHasProseBreaks = (cell) => {
        if (findFirstTag(cell, 'p') || findFirstTag(cell, 'div') || findFirstTag(cell, 'h1') || findFirstTag(cell, 'h2')) {
          return true;
        }
        let brCount = 0;
        const scanBr = (n) => {
          if (!n || brCount >= 2) return;
          if (isElement(n) && tagName(n) === 'br') brCount += 1;
          if (n.children) for (const c of n.children) scanBr(c);
        };
        scanBr(cell);
        return brCount >= 2;
      };
      const countLinks = (n) => {
        let count = 0;
        const scan = (x) => {
          if (!x) return;
          if (isElement(x) && tagName(x) === 'a') count += 1;
          if (x.children) for (const c of x.children) scan(c);
        };
        scan(n);
        return count;
      };
      const isNavLinkCell = (cell) => {
        if (countLinks(cell) < 3) return false;
        const st = computeTextStats(cell, { insideArticle, insideContent, pageHasMainArticle });
        if (st.linkDensity <= 0.6 || st.totalChars - st.linkChars >= 200 || st.pCount !== 0) return false;
        const rawTxt = collapseProseWhitespace(extractPlainTextSimple(cell));
        return Boolean(
          findFirstTag(cell, 'br') ||
            findFirstTag(cell, 'li') ||
            findFirstTag(cell, 'div') ||
            /[|·•»]/.test(rawTxt) ||
            NAV_CELL_WORDS_RE.test(rawTxt)
        );
      };
      const walkTable = (n) => {
        if (!n || !n.children) return;
        for (const ch of n.children) {
          if (!isElement(ch)) continue;
          const ct = tagName(ch);
          if (ct === 'th') hasTh = true;
          else if (ct === 'tr') {
            const cells = (ch.children || []).filter((c) => isElement(c) && (tagName(c) === 'td' || tagName(c) === 'th'));
            if (cells.length > 0) {
              rowCount += 1;
              if (cells.length > maxCols) maxCols = cells.length;
              if (cells.length < minCols) minCols = cells.length;
            }
            for (const c of cells) {
              if (tagName(c) === 'th') hasTh = true;
              const cs = parseInt(getAttr(c, 'colspan'), 10);
              if (Number.isFinite(cs) && cs > 1) hasColspan = true;
              if (findFirstTag(c, 'h1') || findFirstTag(c, 'h2')) hasHeadingTag = true;
              const txt = collapseProseWhitespace(extractPlainTextSimple(c));
              const txtLen = txt.length;
              if (txtLen > maxCellChars) maxCellChars = txtLen;
              if (txtLen === 0) hasEmptyOrImgOnlyCell = true;
              if (txtLen > 500 && cellHasProseBreaks(c)) hasLongProseCell = true;
              if (findFirstTag(c, 'table')) hasNestedTable = true;
              if (isNavLinkCell(c)) hasVerticalNavCell = true;
            }
          } else if (ct === 'tbody' || ct === 'thead' || ct === 'tfoot') {
            walkTable(ch);
          }
        }
      };
      walkTable(node);
      const isSingleColProseTable = !hasTh && maxCols <= 1 && extractPlainTextSimple(node).length > 300;
      // Decide purely from the table's own cells: keep a 2-row table without <th> as a table only when it is
      // a compact uniform non-empty grid (maxCellChars < 1200, no colspan/headings/nav-list). Longer essay cells
      // always unwrap into paragraphs, and collectCells never drops non-nav inline linked names.
      const isPureDataTable2Row =
        rowCount === 2 &&
        !hasNestedTable &&
        !hasColspan &&
        !hasHeadingTag &&
        !hasVerticalNavCell &&
        !hasEmptyOrImgOnlyCell &&
        minCols === maxCols &&
        maxCellChars < 1200;
      const isMultiColLayoutTable =
        !hasTh &&
        maxCols >= 2 &&
        rowCount <= 2 &&
        (hasNestedTable || (hasLongProseCell && !isPureDataTable2Row));
      if (isSingleColProseTable || isMultiColLayoutTable) {
        let unwrapped = '';
        const collectCells = (n) => {
          if (!n || !n.children) return;
          for (const ch of n.children) {
            if (!isElement(ch)) continue;
            const ct = tagName(ch);
            if (ct === 'td') {
              if (isMultiColLayoutTable) {
                const st = computeTextStats(ch, { insideArticle, insideContent, pageHasMainArticle });
                if (st.totalChars === 0 && !findFirstTag(ch, 'img')) continue;
                if (isNavLinkCell(ch)) continue;
              }
              let cellHtml = '';
              for (const c of ch.children || []) cellHtml += walk(c, false, insideArticle, insideContent, inCode);
              const trimmedCell = cellHtml.trim();
              if (trimmedCell) {
                const hasBlock = /<(?:p|div|h[1-6]|blockquote|pre|ul|ol|table)\b/i.test(trimmedCell);
                unwrapped += hasBlock ? `<div>${trimmedCell}</div>` : `<p>${trimmedCell}</p>`;
              }
            } else if (ct === 'tr' || ct === 'tbody' || ct === 'thead' || ct === 'tfoot') {
              collectCells(ch);
            }
          }
        };
        collectCells(node);
        return unwrapped;
      }
    }

    const attrs = [];
    if (node.attribs) {
      for (const [k, v] of Object.entries(node.attribs)) {
        const lk = k.toLowerCase();
        if (!KEPT_ATTRS.has(lk)) continue;
        // Strip javascript: / data: links so nothing unsafe survives
        if (lk === 'href' && /^\s*(?:javascript|vbscript|data):/i.test(String(v || ''))) continue;
        attrs.push(`${lk}="${escapeHtmlAttr(v)}"`);
      }
    }

    if (VOID_HTML_TAGS.has(t)) {
      return `<${t}${attrs.length ? ' ' + attrs.join(' ') : ''} />`;
    }

    const nextInsideArticle = insideArticle || t === 'article';
    const nextInsideContent = insideContent || nextInsideArticle || isPositiveContentContainer(node);
    const nextInCode = inCode || t === 'pre' || t === 'code';
    let inner = '';
    if (node.children) {
      for (const ch of node.children) inner += walk(ch, false, nextInsideArticle, nextInsideContent, nextInCode);
    }
    return `<${t}${attrs.length ? ' ' + attrs.join(' ') : ''}>${inner}</${t}>`;
  }

  const rootIsArt = isElement(rootNode) && tagName(rootNode) === 'article';
  const rootIsContent = rootIsArt || isPositiveContentContainer(rootNode);
  let bodyInner = walk(rootNode, true, rootIsArt, rootIsContent, false);
  // Split classic <br><br> essay paragraphs outside <pre> blocks into real <p> blocks
  if (/(?:<br\s*\/>\s*){2,}/i.test(bodyInner)) {
    bodyInner = bodyInner
      .split(/(<pre\b[\s\S]*?<\/pre>)/gi)
      .map((part, idx) => (idx % 2 === 1 ? part : part.replace(/(?:<br\s*\/>\s*){2,}/gi, '</p><p>')))
      .join('');
  }
  return `<!DOCTYPE html><html><body>${bodyInner}</body></html>`;
}

function normHeadingCompare(s) {
  return String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function countExtractedWords(items) {
  // Chinese and Japanese have no spaces to count words by: countTextWords counts their characters.
  let total = 0;
  for (const it of items) {
    if (it.text) total += countTextWords(it.text);
    if (Array.isArray(it.lines)) {
      for (const l of it.lines) total += countTextWords(typeof l === 'string' ? l : l?.text || '');
    }
    if (Array.isArray(it.rows)) {
      for (const r of it.rows) {
        if (Array.isArray(r)) for (const cell of r) total += countTextWords(cell);
      }
    }
  }
  return total;
}

// ---------- Duplicate Lookup by Canonical URL or Hash ----------

export async function findExistingWebWork(archiveDir, { canonicalUrl, sourceHash }) {
  const booksDir = safeResolve(archiveDir, 'books');
  let entries;
  try {
    entries = await fs.readdir(booksDir, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }

  let urlMatch = null;
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const meta = await readJsonIfExists(safeResolve(booksDir, e.name, 'meta.json'), null);
    if (!meta || typeof meta !== 'object') continue;
    const id = meta.id || e.name;
    if (sourceHash && meta.sourceHash === sourceHash) {
      return {
        reason: 'identical',
        existing: {
          id,
          title: meta.title || id,
          author: meta.author || 'Unknown',
          sourceUrl: meta.sourceUrl || '',
        },
      };
    }
    if (!urlMatch && canonicalUrl && typeof meta.sourceUrl === 'string' && meta.sourceUrl === canonicalUrl) {
      urlMatch = {
        reason: 'changed',
        existing: {
          id,
          title: meta.title || id,
          author: meta.author || 'Unknown',
          sourceUrl: meta.sourceUrl,
        },
      };
    }
  }

  return urlMatch;
}

// ---------- Main Web Page Importer ----------

function makeSlugFilenameFromUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    const seg = u.pathname.split('/').filter(Boolean).pop() || u.hostname;
    const clean = seg.replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'webpage';
    return clean.endsWith('.html') ? clean : `${clean}.html`;
  } catch {
    return 'webpage.html';
  }
}

export function urlDisplayName(urlStr) {
  try {
    const u = new URL(urlStr);
    const host = u.hostname.replace(/^www\./i, '');
    const p = u.pathname && u.pathname !== '/' ? u.pathname.replace(/\/+$/, '') : '';
    const full = `${host}${p}`;
    return full.length > 72 ? `${full.slice(0, 69)}...` : full;
  } catch {
    return String(urlStr || 'web page').slice(0, 72);
  }
}

function extractMetaCharset(headAscii) {
  let i = 0;
  const len = headAscii.length;
  while (i < len) {
    const lt = headAscii.indexOf('<', i);
    if (lt === -1) break;
    if (headAscii.startsWith('<!--', lt)) {
      const endComment = headAscii.indexOf('-->', lt + 4);
      i = endComment === -1 ? len : endComment + 3;
      continue;
    }
    let j = lt + 1;
    let quote = '';
    while (j < len) {
      const ch = headAscii[j];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    if (j >= len) break;
    const inside = headAscii.slice(lt + 1, j);
    i = j + 1;
    const rawTag = /^(script|style|title|textarea|noscript)(?:\s|\/|$)/i.exec(inside);
    if (rawTag && !/\/\s*$/.test(inside)) {
      const closeRe = new RegExp(`</${rawTag[1]}\\s*>`, 'i');
      const cm = closeRe.exec(headAscii.slice(i));
      i = cm ? i + cm.index + cm[0].length : len;
      continue;
    }
    if (!/^meta(?:\s|\/|$)/i.test(inside)) continue;
    const attrs = {};
    const attrRe = /([a-z][a-z0-9_-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
    let a;
    while ((a = attrRe.exec(inside.slice(4)))) {
      attrs[a[1].toLowerCase()] = (a[2] ?? a[3] ?? a[4] ?? '').trim();
    }
    if (attrs.charset) {
      const c = attrs.charset.trim().toLowerCase();
      if (/^[a-z0-9._-]+$/.test(c)) return c;
    }
    if (attrs['http-equiv'] && attrs['http-equiv'].toLowerCase() === 'content-type' && attrs.content) {
      const cm = /(?:^|[;\s])charset\s*=\s*["']?\s*([a-z0-9._-]+)/i.exec(attrs.content);
      if (cm) return cm[1].trim().toLowerCase();
    }
  }
  return '';
}

function decodeHtmlBuffer(buf, rawContentType = '') {
  if (!buf || buf.length === 0) return '';
  if (
    (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) ||
    (buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff)))
  ) {
    return decodeTextBuffer(buf);
  }
  let charset = '';
  const ctMatch = /charset\s*=\s*["']?([a-z0-9._-]+)/i.exec(String(rawContentType || ''));
  if (ctMatch) charset = ctMatch[1].trim().toLowerCase();
  if (!charset) {
    const headAscii = buf.subarray(0, Math.min(buf.length, 2048)).toString('latin1');
    charset = extractMetaCharset(headAscii);
  }
  if (charset && charset !== 'utf-8' && charset !== 'utf8') {
    try {
      return new TextDecoder(charset).decode(buf);
    } catch {
      // Unknown charset label -> fall back cleanly
    }
  }
  return decodeTextBuffer(buf);
}

export async function importWebPage(archiveDir, rawUrl, options = {}) {
  if (!archiveDir || typeof archiveDir !== 'string') {
    throw httpError(400, 'Archive directory is required.');
  }

  // Strictly validate URL syntax & non-local rules first (also enforced on every redirect & image hop)
  validateWebUrlSyntax(rawUrl, { _testNetwork: options._testNetwork });

  let htmlBuffer = options._prefetchedHtmlBuffer || null;
  let finalUrl = options._prefetchedFinalUrl || null;
  let rawContentType = options._prefetchedContentType || '';
  let contentType = rawContentType.split(';')[0].trim().toLowerCase();
  const totalTimeoutMs = Math.max(
    100,
    Number(options.totalTimeoutMs) || WEB_TOTAL_PAGE_TIMEOUT_MS
  );
  const pageDeadline = Date.now() + totalTimeoutMs;

  if (!htmlBuffer) {
    const htmlTimeoutMs = Math.min(
      options.timeoutMs || WEB_HTML_TIMEOUT_MS,
      Math.max(100, pageDeadline - Date.now())
    );
    const fetched = await safeFetchUrl(rawUrl, {
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
      maxBytes: MAX_WEB_HTML_BYTES,
      timeoutMs: htmlTimeoutMs,
      maxRedirects: MAX_WEB_REDIRECTS,
      signal: options.signal || null,
      _testNetwork: options._testNetwork || null,
    });

    if (fetched.status === 401 || fetched.status === 403) {
      throw httpError(422, 'This page requires signing in or blocked access.');
    }
    if (fetched.status === 404 || fetched.status === 410) {
      throw httpError(404, 'That web page could not be found.');
    }
    if (fetched.status < 200 || fetched.status >= 300) {
      throw httpError(502, `The website returned status ${fetched.status}.`);
    }

    rawContentType = String(fetched.headers['content-type'] || '');
    contentType = rawContentType.split(';')[0].trim().toLowerCase();
    if (contentType && !['text/html', 'application/xhtml+xml', 'text/plain'].includes(contentType)) {
      throw httpError(400, 'That address does not point to a web page.');
    }
    htmlBuffer = fetched.buffer;
    finalUrl = fetched.finalUrl;
  }

  if (!htmlBuffer || htmlBuffer.length === 0) {
    throw httpError(422, 'That web page was empty.');
  }

  const rawHtml = decodeHtmlBuffer(htmlBuffer, rawContentType);
  if (!rawHtml.trim()) {
    throw httpError(422, 'That web page contained no readable text.');
  }

  const doc = parseDocument(rawHtml, { recognizeSelfClosing: true, decodeEntities: true });
  assertSafeDomDepth(doc);

  const meta = extractPageMetadataAndSignals(doc, finalUrl);
  const picked = pickBestArticleNode(doc);
  const articleNode = picked.node;
  const articleStats = picked.stats;
  const imageUrls = [];
  const cleanedHtml = serializeCleanedArticle(articleNode, finalUrl, imageUrls, {
    pageHasMainArticle: picked.pageHasMainArticle,
  });

  // First extract text structure without images to validate readable prose count & failure gates
  // BEFORE downloading any images or touching the archive!
  const probeData = extractHtmlDocument(cleanedHtml, {
    sourcePath: 'page.html',
    resolveImage: null,
    defaultDir: meta.dir,
    defaultLang: meta.lang,
  });
  const probeItems = probeData.items.filter((it) => it.kind !== 'chapter-marker' && it.kind !== 'fn-inline');
  const proseWords = countExtractedWords(probeItems);
  const fullExtractedText = probeItems.map((it) => it.text || '').join(' ');
  const hasPaywallCopy = PAYWALL_TEXT_RE.test(fullExtractedText);
  const declaredPaywallTeaser =
    (meta.signals.jsonLdPaywalled && (hasPaywallCopy || meta.signals.hasVisiblePaywallClass || proseWords < 600)) ||
    (meta.signals.hasVisiblePaywallClass && hasPaywallCopy) ||
    ((hasPaywallCopy || meta.signals.hasVisiblePaywallClass) && proseWords < 300);

  if (declaredPaywallTeaser) {
    throw httpError(422, 'This page appears to require signing in or a subscription to read.');
  }

  // Script shell with an empty SPA mount (#root/#app) and <noscript> warning (even if legal/footer prose exists)
  if (meta.signals.noscriptJsRequired && meta.signals.hasEmptyAppRoot && !meta.signals.hasSemanticArticleProse) {
    throw httpError(422, 'This page needs scripts to load its text and could not be saved.');
  }

  if (proseWords < MIN_ARTICLE_WORDS) {
    if (meta.signals.hasPasswordInput || meta.signals.isPaywalled || hasPaywallCopy) {
      throw httpError(422, 'This page appears to require signing in or a subscription to read.');
    }
    if (meta.signals.noscriptJsRequired || (meta.signals.scriptCount >= 3 && proseWords < 60)) {
      throw httpError(422, 'This page needs scripts to load its text and could not be saved.');
    }
    throw httpError(422, 'Could not find enough readable text on this page to save as a book.');
  }

  const nonLinkChars = articleStats ? Math.max(0, articleStats.totalChars - articleStats.linkChars) : 0;
  if (
    articleStats &&
    (articleStats.linkDensity > 0.75 || (articleStats.linkDensity > 0.55 && (nonLinkChars < 2800 || articleStats.pCount < 8)))
  ) {
    throw httpError(422, 'This page looks like a list of links rather than an article.');
  }

  const sourceHash = computeSourceHash(htmlBuffer);

  // Condition 2 & 3: check duplicate by sourceHash OR safe canonical URL BEFORE touching the archive.
  // Unless the caller explicitly requested keep-both (forceNewId) or replace (replaceWorkId),
  // leave the existing book and its marks untouched and return its identity.
  if (!options.forceNewId && !options.replaceWorkId) {
    const dup = await findExistingWebWork(archiveDir, {
      canonicalUrl: meta.canonicalUrl,
      sourceHash,
    });
    if (dup) {
      return {
        duplicate: true,
        reason: dup.reason,
        existing: dup.existing,
        canonicalUrl: meta.canonicalUrl,
        finalUrl,
        htmlBuffer,
      };
    }
  }

  // Fetch article images strictly through the same SSRF-guarded, DNS-pinned fetcher
  const extractedAssets = [];
  const imageMap = new Map();
  let totalImageBytes = 0;

  for (const imgUrl of imageUrls) {
    if (options.signal && options.signal.aborted) {
      throw makeAbortError();
    }
    if (extractedAssets.length >= MAX_WEB_IMAGES || totalImageBytes >= MAX_WEB_TOTAL_IMAGE_BYTES) break;
    const remainingPageMs = pageDeadline - Date.now();
    if (remainingPageMs <= 0) break;
    try {
      const remaining = Math.min(MAX_WEB_IMAGE_BYTES, MAX_WEB_TOTAL_IMAGE_BYTES - totalImageBytes);
      const imgResp = await safeFetchUrl(imgUrl, {
        accept: 'image/webp,image/png,image/jpeg,image/gif,*/*;q=0.1',
        maxBytes: remaining,
        timeoutMs: Math.min(options.imageTimeoutMs || WEB_IMAGE_TIMEOUT_MS, remainingPageMs),
        maxRedirects: MAX_WEB_REDIRECTS,
        signal: options.signal || null,
        _testNetwork: options._testNetwork || null,
      });
      if (imgResp.status < 200 || imgResp.status >= 300 || !imgResp.buffer.length) continue;

      const imgMime = String(imgResp.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (imgMime && !imgMime.startsWith('image/')) continue;

      const urlPath = new URL(imgResp.finalUrl).pathname;
      const checked = inspectAndSanitizeImage(imgResp.buffer, imgMime, urlPath);
      if (!checked) continue;
      if (checked.width && checked.height && checked.width <= 2 && checked.height <= 2) continue;

      totalImageBytes += checked.buffer.length;
      const assetFilename = sanitizeAssetFilename(urlPath, extractedAssets.length + 1, checked.ext);
      extractedAssets.push({ filename: assetFilename, buffer: checked.buffer });
      imageMap.set(imgUrl, {
        src: `assets/${assetFilename}`,
        width: checked.width,
        height: checked.height,
        filename: assetFilename,
      });
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      // Skip unreachable or SSRF-blocked images without leaking remote URLs
    }
  }

  const docData = extractHtmlDocument(cleanedHtml, {
    sourcePath: 'page.html',
    resolveImage: (src) => imageMap.get(src) || null,
    defaultDir: meta.dir,
    defaultLang: meta.lang,
  });

  let contentItems = docData.items.filter((it) => it.kind !== 'chapter-marker' && it.kind !== 'fn-inline');
  const firstHeading = contentItems.find((it) => it.kind === 'h');
  const title = collapseProseWhitespace(meta.title || (firstHeading ? firstHeading.text : '') || urlDisplayName(meta.canonicalUrl));

  // Avoid duplicating the page title as block 0 when the article opens with an identical <h1>
  if (
    contentItems.length > 1 &&
    contentItems[0].kind === 'h' &&
    normHeadingCompare(contentItems[0].text) === normHeadingCompare(title)
  ) {
    contentItems = contentItems.slice(1);
  }

  const extraMeta = {
    sourceUrl: meta.canonicalUrl,
    fetchedAt: new Date().toISOString(),
    ...(meta.siteName ? { siteName: meta.siteName } : {}),
    ...(meta.published ? { published: meta.published } : {}),
  };

  const result = await finalizeDocumentWork(archiveDir, {
    title,
    author: meta.author || 'Unknown',
    year: meta.year,
    rawLang: meta.lang || docData.lang,
    subjects: meta.keywords,
    note: '',
    edition: 'Web',
    sourceFormat: 'web',
    sourceExt: '.html',
    filename: makeSlugFilenameFromUrl(meta.canonicalUrl),
    sourceBuffer: htmlBuffer,
    sourceHash,
    assets: extractedAssets,
    extraMeta,
    sections: [
      {
        title,
        label: '',
        matter: 'body',
        depth: 0,
        tocAncestors: [],
        tocParentGroup: null,
        docDir: meta.dir || docData.docDir || '',
        docLang: meta.lang || docData.docLang || '',
        bodyItems: contentItems,
      },
    ],
    options,
  });

  return {
    ...result,
    canonicalUrl: meta.canonicalUrl,
    finalUrl,
    imageCount: extractedAssets.length,
  };
}

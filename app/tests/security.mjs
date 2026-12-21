import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { launchBrowser } from './ui-harness.mjs';

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FAIL: ${name} — ${msg}`);
  }
}

function rawRequest(port, { method = 'GET', path: reqPath = '/', headers = {}, body = null, endBody = true } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: reqPath,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', (err) => {
      // Ignore ECONNRESET/EPIPE when server intentionally closes connection after 413.
      if (err && (err.code === 'ECONNRESET' || err.code === 'EPIPE')) return;
      reject(err);
    });
    if (body !== null && body !== undefined) {
      req.write(body);
    }
    if (endBody) {
      req.end();
    }
  });
}

function rawTcpRequest(port, rawHttp) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => {
      socket.write(rawHttp);
    });
    const chunks = [];
    socket.on('data', (c) => chunks.push(c));
    socket.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      const m = /^HTTP\/\d\.\d\s+(\d+)/.exec(text);
      resolve({ status: m ? Number(m[1]) : 0, raw: text });
    });
    socket.on('error', reject);
  });
}

async function run() {
  const tmpArchive = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-sec-test-'));
  let srv = null;

  try {
    srv = await startServer({ archiveDir: tmpArchive, port: 0, host: '127.0.0.1' });
    const validHost = `127.0.0.1:${srv.port}`;
    const validHeaders = { Host: validHost, 'X-Alexandria-Token': srv.token };

    // 1. Host header & DNS rebinding defense
    await check('rejects DNS rebinding and non-loopback/wrong-port Host headers', async () => {
      const badHosts = [
        `evil.example:${srv.port}`,
        `127.0.0.1.nip.io:${srv.port}`,
        `127.0.0.1:${srv.port + 1}`,
        `localhost:${srv.port + 1}`,
        `127.0.0.1@evil.com:${srv.port}`,
        'evil.example',
      ];
      for (const h of badHosts) {
        const apiRes = await rawRequest(srv.port, {
          path: '/api/health',
          headers: { Host: h, 'X-Alexandria-Token': srv.token },
        });
        assert.equal(apiRes.status, 403, `Expected 403 for API Host "${h}", got ${apiRes.status}`);

        const uiRes = await rawRequest(srv.port, {
          path: '/ui/index.html',
          headers: { Host: h, 'X-Alexandria-Token': srv.token },
        });
        assert.equal(uiRes.status, 403, `Expected 403 for UI Host "${h}", got ${uiRes.status}`);
      }

      // Empty Host header over raw TCP is also rejected (400 or 403)
      const emptyHost = await rawTcpRequest(
        srv.port,
        `GET /api/health HTTP/1.1\r\nHost:\r\nX-Alexandria-Token: ${srv.token}\r\nConnection: close\r\n\r\n`
      );
      assert.ok(
        emptyHost.status === 400 || emptyHost.status === 403,
        `Expected 400/403 for empty Host, got ${emptyHost.status}`
      );

      // localhost with matching port is allowed
      const localhostRes = await rawRequest(srv.port, {
        path: '/api/health',
        headers: { Host: `localhost:${srv.port}`, 'X-Alexandria-Token': srv.token },
      });
      assert.equal(localhostRes.status, 200);
    });

    // 2. Origin header checks and no CORS headers
    await check('rejects cross-origin and null Origin headers and sends no ACAO', async () => {
      const badOrigins = [
        'https://evil.example',
        'null',
        `http://127.0.0.1:${srv.port + 1}`,
        `https://127.0.0.1:${srv.port}`,
        `http://evil.example:${srv.port}`,
      ];
      for (const origin of badOrigins) {
        const res = await rawRequest(srv.port, {
          method: 'PUT',
          path: '/api/state',
          headers: { ...validHeaders, Origin: origin, 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: 'theme', value: 'mordant' }),
        });
        assert.equal(res.status, 403, `Expected 403 for Origin "${origin}", got ${res.status}`);
        assert.equal(res.headers['access-control-allow-origin'], undefined);
      }

      const okRes = await rawRequest(srv.port, {
        method: 'GET',
        path: '/api/health',
        headers: { ...validHeaders, Origin: `http://127.0.0.1:${srv.port}` },
      });
      assert.equal(okRes.status, 200);
      assert.equal(okRes.headers['access-control-allow-origin'], undefined);
    });

    // 3. Sec-Fetch-Site checks
    await check('blocks cross-site, same-site, and non-same-origin Sec-Fetch-Site on /api/**', async () => {
      for (const site of ['cross-site', 'same-site', 'none']) {
        const res = await rawRequest(srv.port, {
          path: '/api/health',
          headers: { ...validHeaders, 'Sec-Fetch-Site': site },
        });
        assert.equal(res.status, 403, `Expected 403 for /api/health Sec-Fetch-Site=${site}, got ${res.status}`);
      }

      const okRes = await rawRequest(srv.port, {
        path: '/api/health',
        headers: { ...validHeaders, 'Sec-Fetch-Site': 'same-origin' },
      });
      assert.equal(okRes.status, 200);

      // Cross-site subresource load of static script is blocked
      const staticSub = await rawRequest(srv.port, {
        path: '/ui/js/core.js',
        headers: {
          Host: validHost,
          'Sec-Fetch-Site': 'cross-site',
          'Sec-Fetch-Mode': 'no-cors',
          'Sec-Fetch-Dest': 'script',
        },
      });
      assert.equal(staticSub.status, 403);
    });

    // 4. Per-run secret enforcement & protection against other OS accounts
    await check('requires per-run secret on /api/** and gates HTML pages against scraping', async () => {
      // Unauthenticated API requests fail
      for (const [method, p] of [
        ['GET', '/api/health'],
        ['GET', '/api/corpus.js'],
        ['GET', '/api/state'],
        ['PUT', '/api/state'],
      ]) {
        const res = await rawRequest(srv.port, {
          method,
          path: p,
          headers: { Host: validHost, 'Content-Type': 'application/json' },
          body: method === 'PUT' ? JSON.stringify({ key: 'theme', value: 'tacet' }) : null,
        });
        assert.equal(res.status, 403, `Expected 403 for unauthenticated ${method} ${p}, got ${res.status}`);
      }

      // Wrong token fails
      const wrong = await rawRequest(srv.port, {
        path: '/api/health',
        headers: { Host: validHost, 'X-Alexandria-Token': '0'.repeat(64) },
      });
      assert.equal(wrong.status, 403);

      // Bearer token succeeds
      const bearer = await rawRequest(srv.port, {
        path: '/api/health',
        headers: { Host: validHost, Authorization: `Bearer ${srv.token}` },
      });
      assert.equal(bearer.status, 200);

      // Unauthenticated HTML page request does NOT hand out the token
      const unauthHtml = await rawRequest(srv.port, {
        path: '/ui/index.html',
        headers: { Host: validHost, Accept: 'text/html' },
      });
      assert.equal(unauthHtml.status, 403);
      assert.ok(!unauthHtml.body.includes(srv.token), 'Unauthenticated HTML response leaked token');

      const unauthGraph = await rawRequest(srv.port, {
        path: '/ui/graphs/celestial/index.html',
        headers: { Host: validHost },
      });
      assert.equal(unauthGraph.status, 403);
      assert.ok(!unauthGraph.body.includes(srv.token), 'Unauthenticated graph HTML leaked token');

      // Wrong bootstrap token fails
      const badBoot = await rawRequest(srv.port, {
        path: `/?token=${'f'.repeat(64)}`,
        headers: { Host: validHost },
      });
      assert.equal(badBoot.status, 403);

      // Valid bootstrap sets HttpOnly SameSite=Strict cookie and strips token from Location
      const boot = await rawRequest(srv.port, {
        path: `/?token=${encodeURIComponent(srv.token)}`,
        headers: { Host: validHost },
      });
      assert.equal(boot.status, 302);
      assert.equal(boot.headers.location, '/ui/index.html?theme=mordant&nohint');
      const setCookie = Array.isArray(boot.headers['set-cookie'])
        ? boot.headers['set-cookie'][0]
        : String(boot.headers['set-cookie'] || '');
      assert.match(setCookie, /alexandria_session=/);
      assert.match(setCookie, /HttpOnly/i);
      assert.match(setCookie, /SameSite=Strict/i);

      // Session cookie alone is NOT accepted on JSON API mutations or reads
      const cookieHeader = `alexandria_session=${srv.token}`;
      const cookieState = await rawRequest(srv.port, {
        method: 'GET',
        path: '/api/state',
        headers: { Host: validHost, Cookie: cookieHeader, 'Sec-Fetch-Site': 'same-origin' },
      });
      assert.equal(cookieState.status, 403);

      // Session cookie IS accepted on same-origin GET /api/corpus.js, rejected on cross-site
      const cookieCorpusOk = await rawRequest(srv.port, {
        path: '/api/corpus.js',
        headers: { Host: validHost, Cookie: cookieHeader, 'Sec-Fetch-Site': 'same-origin' },
      });
      assert.equal(cookieCorpusOk.status, 200);

      const cookieCorpusCross = await rawRequest(srv.port, {
        path: '/api/corpus.js',
        headers: { Host: validHost, Cookie: cookieHeader, 'Sec-Fetch-Site': 'cross-site' },
      });
      assert.equal(cookieCorpusCross.status, 403);
    });

    // 5. Strict CSP and nosniff headers
    await check('sends strict CSP (no unsafe-eval, no unsafe-inline scripts) and nosniff', async () => {
      const htmlRes = await rawRequest(srv.port, {
        path: '/ui/index.html',
        headers: validHeaders,
      });
      assert.equal(htmlRes.status, 200);
      assert.equal(htmlRes.headers['x-content-type-options'], 'nosniff');
      assert.equal(htmlRes.headers['referrer-policy'], 'no-referrer');
      assert.equal(htmlRes.headers['cross-origin-resource-policy'], 'same-origin');
      const csp = String(htmlRes.headers['content-security-policy'] || '');
      assert.ok(csp.includes("default-src 'self'"), `Missing default-src 'self' in CSP: ${csp}`);
      assert.ok(csp.includes("object-src 'none'"), `Missing object-src 'none' in CSP: ${csp}`);
      assert.ok(csp.includes("base-uri 'none'"), `Missing base-uri 'none' in CSP: ${csp}`);
      assert.ok(csp.includes("frame-ancestors 'self'"), `Missing frame-ancestors 'self' in CSP: ${csp}`);
      assert.ok(!csp.includes("'unsafe-eval'"), `CSP must not allow unsafe-eval: ${csp}`);
      const scriptDirective = csp.split(';').map((s) => s.trim()).find((s) => s.startsWith('script-src')) || '';
      assert.ok(!scriptDirective.includes("'unsafe-inline'"), `script-src must not allow unsafe-inline: ${scriptDirective}`);

      const apiRes = await rawRequest(srv.port, {
        path: '/api/health',
        headers: validHeaders,
      });
      assert.equal(apiRes.status, 200);
      assert.equal(apiRes.headers['x-content-type-options'], 'nosniff');
      assert.equal(apiRes.headers['content-security-policy'], "default-src 'none'; frame-ancestors 'none'");

      const jsRes = await rawRequest(srv.port, {
        path: '/ui/js/core.js',
        headers: { Host: validHost },
      });
      assert.equal(jsRes.status, 200);
      assert.equal(jsRes.headers['x-content-type-options'], 'nosniff');
    });

    // 6. Body size and URL length limits
    await check('enforces body size limits (413) and URL length limits (414)', async () => {
      // Declared Content-Length exceeding MAX_JSON_BYTES (2 MB) is rejected immediately without buffering
      const tooBigDeclared = await rawRequest(srv.port, {
        method: 'PUT',
        path: '/api/state',
        headers: {
          ...validHeaders,
          'Content-Type': 'application/json',
          'Content-Length': String(3 * 1024 * 1024),
        },
        body: '{}',
        endBody: false,
      });
      assert.equal(tooBigDeclared.status, 413, `Expected 413 for declared Content-Length, got ${tooBigDeclared.status}`);

      // Chunked body exceeding MAX_JSON_BYTES (2 MB) is rejected during streaming
      const bigChunk = JSON.stringify({ key: 'big', value: 'x'.repeat(2_200_000) });
      const tooBigStream = await rawRequest(srv.port, {
        method: 'PUT',
        path: '/api/state',
        headers: {
          ...validHeaders,
          'Content-Type': 'application/json',
          'Transfer-Encoding': 'chunked',
        },
        body: bigChunk,
      });
      assert.equal(tooBigStream.status, 413, `Expected 413 for chunked body, got ${tooBigStream.status}`);

      // Oversized URL is rejected with 414
      const longUrl = await rawRequest(srv.port, {
        path: '/api/health?' + 'a='.repeat(5000),
        headers: validHeaders,
      });
      assert.equal(longUrl.status, 414, `Expected 414, got ${longUrl.status}`);
    });

    // 7. Server restart rotates per-run secret
    await check('server restart rotates per-run secret and invalidates the old secret', async () => {
      const oldToken = srv.token;
      await srv.close();
      srv = await startServer({ archiveDir: tmpArchive, port: 0, host: '127.0.0.1' });
      assert.notEqual(srv.token, oldToken, 'Expected fresh per-run token after restart');

      const oldRes = await rawRequest(srv.port, {
        path: '/api/health',
        headers: { Host: `127.0.0.1:${srv.port}`, 'X-Alexandria-Token': oldToken },
      });
      assert.equal(oldRes.status, 403);
    });

    // 8. End-to-end Chromium test: bootstrap URL -> clean redirect -> zero CSP violations -> eval blocked
    await check('browser bootstrap authenticates seamlessly with zero CSP violations and blocks eval', async () => {
      const browser = await launchBrowser();
      try {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        const page = await ctx.newPage();
        const pageErrors = [];
        const cspViolations = [];

        page.on('pageerror', (e) => pageErrors.push(e.message));
        await page.addInitScript(() => {
          window.__cspViolations = [];
          window.addEventListener('securitypolicyviolation', (e) => {
            window.__cspViolations.push(`${e.violatedDirective}: ${e.blockedURI}`);
          });
        });

        await page.goto(`http://127.0.0.1:${srv.port}/?token=${encodeURIComponent(srv.token)}`, {
          waitUntil: 'load',
        });
        await page.waitForSelector('.live-empty', { timeout: 8000 });

        const info = await page.evaluate(async () => {
          // Verify token stripped from URL bar and meta tag removed from DOM
          const urlHasToken = window.location.href.includes('token=');
          const metaLeft = Boolean(document.querySelector('meta[name="alexandria-token"]'));
          // Verify authenticated API call works via /ui/_session.js fetch bridge
          const putRes = await fetch('/api/state', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key: 'theme', value: 'mordant' }),
          });
          // Verify refreshCorpus works under strict CSP without unsafe-eval
          await window.AX.live.refreshCorpus();
          // Verify eval is blocked by CSP
          let evalBlocked = false;
          try {
            // eslint-disable-next-line no-eval
            (0, eval)('1 + 1');
          } catch {
            evalBlocked = true;
          }
          return {
            urlHasToken,
            metaLeft,
            putStatus: putRes.status,
            live: Boolean(window.ALEXANDRIA?.meta?.live),
            evalBlocked,
          };
        });

        // Give any violation events from our intentional eval test a tick to settle, then check violations
        // before eval — wait: we only want zero violations from the app itself.
        assert.equal(info.urlHasToken, false, 'Bootstrap token was left in browser URL');
        assert.equal(info.metaLeft, false, 'Token meta tag was not removed after capture');
        assert.equal(info.putStatus, 200, `Expected PUT /api/state 200, got ${info.putStatus}`);
        assert.equal(info.live, true, 'Expected window.ALEXANDRIA.meta.live === true');
        assert.equal(info.evalBlocked, true, 'Expected CSP to block eval()');
        assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join(' | ')}`);

        const rawViolations = await page.evaluate(() => window.__cspViolations);
        const unexpected = rawViolations.filter((v) => !v.includes('eval'));
        assert.equal(unexpected.length, 0, `Unexpected CSP violations: ${unexpected.join(' | ')}`);

        await ctx.close();
      } finally {
        await browser.close();
      }
    });
  } finally {
    if (srv) {
      await srv.close().catch(() => {});
    }
    await fs.rm(tmpArchive, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`failed: ${failed}`);
  process.exitCode = failed === 0 ? 0 : 1;
}

run().catch((err) => {
  console.error(err);
  failed += 1;
  console.log(`failed: ${failed}`);
  process.exitCode = 1;
});

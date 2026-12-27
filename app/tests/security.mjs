import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import AdmZip from 'adm-zip';
import { startServer } from '../server/index.mjs';
import { launchBrowser } from './ui-harness.mjs';

function makeTinyPng(width, height) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((1 + width * 3) * height);
  for (let y = 0; y < height; y++) {
    const off = y * (1 + width * 3);
    raw[off] = 0;
    for (let x = 0; x < width; x++) {
      raw[off + 1 + x * 3] = 48;
      raw[off + 1 + x * 3 + 1] = 96;
      raw[off + 1 + x * 3 + 2] = 144;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function makeIllustratedEpub() {
  const zip = new AdmZip();
  zip.addFile('mimetype', Buffer.from('application/epub+zip', 'utf8'));
  zip.addFile(
    'META-INF/container.xml',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
      'utf8'
    )
  );
  zip.addFile(
    'OEBPS/content.opf',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">urn:uuid:illustrated-sec</dc:identifier><dc:title>Illustrated Atlas</dc:title><dc:creator>Ada Lovelace</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/><item id="fig" href="fig.png" media-type="image/png"/></manifest><spine><itemref idref="ch1"/></spine></package>',
      'utf8'
    )
  );
  zip.addFile('OEBPS/fig.png', makeTinyPng(48, 32));
  zip.addFile(
    'OEBPS/ch1.xhtml',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Chapter 1. Plate</h1><p>An illustrated plate appears below.</p><figure><img src="fig.png" alt="Plate One"/><figcaption>Fig. 1. Plate One.</figcaption></figure></body></html>',
      'utf8'
    )
  );
  return zip.toBuffer();
}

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

function rawRequest(port, { method = 'GET', path: reqPath = '/', headers = {}, body = null } = {}) {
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
    req.on('error', reject);
    if (body !== null && body !== undefined) {
      req.write(body);
    }
    req.end();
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
  const tmpArchive2 = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-sec-test-2-'));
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

      const emptyHost = await rawTcpRequest(
        srv.port,
        `GET /api/health HTTP/1.1\r\nHost:\r\nX-Alexandria-Token: ${srv.token}\r\nConnection: close\r\n\r\n`
      );
      assert.ok(
        emptyHost.status === 400 || emptyHost.status === 403,
        `Expected 400/403 for empty Host, got ${emptyHost.status}`
      );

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

      const staticSub = await rawRequest(srv.port, {
        path: '/ui/js/main.js',
        headers: {
          Host: validHost,
          'Sec-Fetch-Site': 'cross-site',
          'Sec-Fetch-Mode': 'no-cors',
          'Sec-Fetch-Dest': 'script',
        },
      });
      assert.equal(staticSub.status, 403);
    });

    // 4. Per-run secret enforcement, ticket scoping, no cookies, ADS blocking
    await check('requires per-run secret on /api/**, sets no cookies, and blocks ADS bypasses', async () => {
      for (const [method, p] of [
        ['GET', '/api/health'],
        ['GET', '/api/corpus.js'],
        ['GET', '/api/start.js'],
        ['GET', '/api/state'],
        ['PUT', '/api/state'],
        ['POST', '/api/session/ticket'],
      ]) {
        const res = await rawRequest(srv.port, {
          method,
          path: p,
          headers: { Host: validHost, 'Content-Type': 'application/json' },
          body: method === 'PUT' ? JSON.stringify({ key: 'theme', value: 'tacet' }) : null,
        });
        assert.equal(res.status, 403, `Expected 403 for unauthenticated ${method} ${p}, got ${res.status}`);
      }

      // Wrong token fails with a plain restart message (not raw "Missing or invalid access token")
      const wrong = await rawRequest(srv.port, {
        path: '/api/health',
        headers: { Host: validHost, 'X-Alexandria-Token': '0'.repeat(64) },
      });
      assert.equal(wrong.status, 403);
      const wrongJson = JSON.parse(wrong.body);
      assert.equal(wrongJson.code, 'invalid_token');
      assert.match(wrongJson.error, /restarted/i);
      assert.match(wrongJson.error, /new link/i);
      assert.ok(!/access token/i.test(wrongJson.error), `Raw token jargon leaked: ${wrongJson.error}`);

      // Bearer token succeeds
      const bearer = await rawRequest(srv.port, {
        path: '/api/health',
        headers: { Host: validHost, Authorization: `Bearer ${srv.token}` },
      });
      assert.equal(bearer.status, 200);

      // Unauthenticated HTML without Accept: text/html gets 403; with Accept: text/html gets secret-free loader
      const unauthProbe = await rawRequest(srv.port, {
        path: '/ui/index.html',
        headers: { Host: validHost },
      });
      assert.equal(unauthProbe.status, 403);
      assert.ok(!unauthProbe.body.includes(srv.token), 'Unauthenticated probe leaked token');

      const unauthNav = await rawRequest(srv.port, {
        path: '/ui/index.html',
        headers: { Host: validHost, Accept: 'text/html' },
      });
      assert.equal(unauthNav.status, 200);
      assert.ok(!unauthNav.body.includes(srv.token), 'Loader HTML leaked token');
      assert.ok(!unauthNav.body.includes('/api/corpus.js'), 'Loader HTML leaked app markup');

      // Windows NTFS Alternate Data Stream bypass is blocked
      const adsRes = await rawRequest(srv.port, {
        path: '/ui/index.html::$DATA',
        headers: { Host: validHost },
      });
      assert.equal(adsRes.status, 403, `Expected 403 for ::$DATA, got ${adsRes.status}`);

      // Wrong bootstrap token fails
      const badBoot = await rawRequest(srv.port, {
        path: `/?token=${'f'.repeat(64)}`,
        headers: { Host: validHost },
      });
      assert.equal(badBoot.status, 403);

      // Valid bootstrap redirects via URL fragment and sets NO cookies
      const boot = await rawRequest(srv.port, {
        path: `/?token=${encodeURIComponent(srv.token)}`,
        headers: { Host: validHost },
      });
      assert.equal(boot.status, 302);
      assert.equal(boot.headers['set-cookie'], undefined, 'Bootstrap must not set cookies');
      assert.equal(
        boot.headers.location,
        `/ui/index.html#alexandria-token=${encodeURIComponent(srv.token)}`
      );

      // Short-lived ticket works only for same-origin GET /api/corpus.js
      const ticketRes = await rawRequest(srv.port, {
        method: 'POST',
        path: '/api/session/ticket',
        headers: validHeaders,
      });
      assert.equal(ticketRes.status, 200);
      const { ticket } = JSON.parse(ticketRes.body);
      assert.ok(typeof ticket === 'string' && ticket.length >= 32);

      // Ticket rejected on cross-site Sec-Fetch-Site
      const crossTicket = await rawRequest(srv.port, {
        path: `/api/corpus.js?ticket=${encodeURIComponent(ticket)}`,
        headers: { Host: validHost, 'Sec-Fetch-Site': 'cross-site' },
      });
      assert.equal(crossTicket.status, 403);

      // Ticket rejected on non-corpus endpoints
      const wrongEndpointTicket = await rawRequest(srv.port, {
        path: `/api/state?ticket=${encodeURIComponent(ticket)}`,
        headers: { Host: validHost, 'Sec-Fetch-Site': 'same-origin' },
      });
      assert.equal(wrongEndpointTicket.status, 403);

      // One script's ticket does not open the other: what the page remembers has its own
      const wrongScript = await rawRequest(srv.port, {
        path: `/api/start.js?ticket=${encodeURIComponent(ticket)}`,
        headers: { Host: validHost, 'Sec-Fetch-Site': 'same-origin' },
      });
      assert.equal(wrongScript.status, 403);

      // Ticket succeeds on same-origin GET /api/corpus.js
      const okTicket = await rawRequest(srv.port, {
        path: `/api/corpus.js?ticket=${encodeURIComponent(ticket)}`,
        headers: { Host: validHost, 'Sec-Fetch-Site': 'same-origin' },
      });
      assert.equal(okTicket.status, 200);
    });

    // 5. Strict CSP on HTML, JS/worker scripts, and API + nosniff + requestTimeout active
    await check('sends strict CSP on HTML, JS/workers, and API, plus nosniff and active requestTimeout', async () => {
      assert.ok(
        srv.server.requestTimeout > 0,
        `Expected positive requestTimeout, got ${srv.server.requestTimeout}`
      );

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
      assert.equal(csp.split(';').map((s) => s.trim()).find((s) => s.startsWith('media-src')), "media-src 'self' blob:", 'sound and film come from here alone');
      assert.ok(!csp.includes("'unsafe-eval'"), `CSP must not allow unsafe-eval: ${csp}`);
      const scriptDirective = csp.split(';').map((s) => s.trim()).find((s) => s.startsWith('script-src')) || '';
      assert.ok(!scriptDirective.includes("'unsafe-inline'"), `script-src must not allow unsafe-inline: ${scriptDirective}`);

      // Worker script and static JS carry strict CSP (no unsafe-eval) and nosniff
      for (const jsPath of ['/ui/js/main.js', '/ui/graphs/cloisonne/js/worker.js']) {
        const jsRes = await rawRequest(srv.port, {
          path: jsPath,
          headers: { Host: validHost },
        });
        assert.equal(jsRes.status, 200);
        assert.equal(jsRes.headers['x-content-type-options'], 'nosniff');
        const jsCsp = String(jsRes.headers['content-security-policy'] || '');
        assert.ok(jsCsp.includes("script-src 'self'"), `Missing script-src 'self' on ${jsPath}: ${jsCsp}`);
        assert.ok(!jsCsp.includes("'unsafe-eval'"), `${jsPath} CSP must not allow unsafe-eval`);
      }

      const apiRes = await rawRequest(srv.port, {
        path: '/api/health',
        headers: validHeaders,
      });
      assert.equal(apiRes.status, 200);
      assert.equal(apiRes.headers['x-content-type-options'], 'nosniff');
      assert.equal(apiRes.headers['content-security-policy'], "default-src 'none'; frame-ancestors 'none'");
    });

    // 6. Body size and URL length limits (HTTP)
    await check('enforces body size limits (413) and URL length limits (414)', async () => {
      const bigBody = JSON.stringify({ key: 'big', value: 'x'.repeat(2_200_000) });
      const tooBig = await rawRequest(srv.port, {
        method: 'PUT',
        path: '/api/state',
        headers: {
          ...validHeaders,
          'Content-Type': 'application/json',
          'Content-Length': String(Buffer.byteLength(bigBody)),
        },
        body: bigBody,
      });
      assert.equal(tooBig.status, 413, `Expected 413 for oversized body, got ${tooBig.status}`);

      const tooBigChunked = await rawRequest(srv.port, {
        method: 'PUT',
        path: '/api/state',
        headers: {
          ...validHeaders,
          'Content-Type': 'application/json',
          'Transfer-Encoding': 'chunked',
        },
        body: bigBody,
      });
      assert.equal(tooBigChunked.status, 413, `Expected 413 for chunked body, got ${tooBigChunked.status}`);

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

    // 8. End-to-end Chromium tests:
    //    - bootstrap URL -> clean URL -> zero CSP violations -> eval blocked
    //    - oversized fetch from browser returns clean 413 JSON (not Failed to fetch)
    //    - another server on 127.0.0.1 receives ZERO cookies/tokens
    //    - two running copies of Alexandria on different ports stay completely isolated
    await check('browser: clean bootstrap, browser 413, zero cross-port cookie leak, and multi-instance isolation', async () => {
      const srv2 = await startServer({ archiveDir: tmpArchive2, port: 0, host: '127.0.0.1' });
      let capturedCookieOnOtherPort = null;
      const otherServer = http.createServer((req, res) => {
        capturedCookieOnOtherPort = req.headers.cookie || null;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!DOCTYPE html><title>Other local app</title><p>hi</p>');
      });
      await new Promise((resolve) => otherServer.listen(0, '127.0.0.1', resolve));
      const otherPort = otherServer.address().port;

      const browser = await launchBrowser();
      try {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        const page1 = await ctx.newPage();
        const pageErrors = [];
        page1.on('pageerror', (e) => pageErrors.push(e.message));
        await page1.addInitScript(() => {
          window.__cspViolations = [];
          window.addEventListener('securitypolicyviolation', (e) => {
            window.__cspViolations.push(`${e.violatedDirective}: ${e.blockedURI}`);
          });
        });

        // Open copy 1 via startup link
        await page1.goto(`http://127.0.0.1:${srv.port}/?token=${encodeURIComponent(srv.token)}&nopharos`, {
          waitUntil: 'load',
        });
        await page1.waitForSelector('.lib-start, .live-empty', { timeout: 8000 });

        const info = await page1.evaluate(async () => {
          const urlHasToken = window.location.href.includes('token=');
          const putRes = await fetch('/api/state', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key: 'theme', value: 'mordant' }),
          });
          await window.AX.live.refreshCorpus();

          // Oversized fetch from browser must receive 413 JSON, never Failed to fetch
          const bigRes = await fetch('/api/memory', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: new Uint8Array(3_000_000),
          });
          const bigJson = await bigRes.json();

          let evalBlocked = false;
          try {
            (0, eval)('1 + 1');
          } catch {
            evalBlocked = true;
          }
          return {
            urlHasToken,
            putStatus: putRes.status,
            bigStatus: bigRes.status,
            bigError: bigJson?.error || '',
            live: Boolean(window.ALEXANDRIA?.meta?.live),
            evalBlocked,
          };
        });

        assert.equal(info.urlHasToken, false, 'Bootstrap token was left in browser URL');
        assert.equal(info.putStatus, 200, `Expected PUT /api/state 200, got ${info.putStatus}`);
        assert.equal(info.bigStatus, 413, `Expected browser oversized fetch 413, got ${info.bigStatus}`);
        assert.match(info.bigError, /too large/i);
        assert.equal(info.live, true, 'Expected window.ALEXANDRIA.meta.live === true');
        assert.equal(info.evalBlocked, true, 'Expected CSP to block eval()');

        // Visit another server on 127.0.0.1 in the same browser context: must receive NO cookies
        const otherPage = await ctx.newPage();
        await otherPage.goto(`http://127.0.0.1:${otherPort}/`, { waitUntil: 'load' });
        assert.equal(capturedCookieOnOtherPort, null, `Token/cookie leaked to another port: ${capturedCookieOnOtherPort}`);
        await otherPage.close();

        // Open second Alexandria copy in the same browser context
        const page2 = await ctx.newPage();
        await page2.goto(`http://127.0.0.1:${srv2.port}/?token=${encodeURIComponent(srv2.token)}&nopharos`, {
          waitUntil: 'load',
        });
        await page2.waitForSelector('.lib-start, .live-empty', { timeout: 8000 });

        // First Alexandria copy must STILL work: refreshCorpus() and full reload both succeed
        await page1.evaluate(() => window.AX.live.refreshCorpus());
        await page1.reload({ waitUntil: 'load' });
        await page1.waitForSelector('.lib-start, .live-empty', { timeout: 8000 });
        const stillLive = await page1.evaluate(() => Boolean(window.ALEXANDRIA?.meta?.live));
        assert.equal(stillLive, true, 'First copy lost its session after opening second copy');

        // Tab left open across a server restart gets a plain message before another tab opens the new link,
        // and picks up the fresh token once another tab opens the new link
        const restartedPort = srv.port;
        await srv.close();
        srv = await startServer({ archiveDir: tmpArchive, port: restartedPort, host: '127.0.0.1' });

        const beforeNewLink = await page1.evaluate(async () => {
          const r = await fetch('/api/state', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key: 'beforeNewLink', value: true }),
          });
          return { status: r.status, body: await r.json().catch(() => null) };
        });
        assert.equal(beforeNewLink.status, 403);
        assert.equal(beforeNewLink.body?.code, 'invalid_token');
        assert.match(beforeNewLink.body?.error || '', /restarted/i);
        assert.match(beforeNewLink.body?.error || '', /new link/i);
        assert.ok(!/access token/i.test(beforeNewLink.body?.error || ''));

        const tabAfterRestart = await ctx.newPage();
        await tabAfterRestart.goto(`http://127.0.0.1:${srv.port}/?token=${encodeURIComponent(srv.token)}&nopharos`, {
          waitUntil: 'load',
        });
        await tabAfterRestart.waitForSelector('.lib-start, .live-empty', { timeout: 8000 });
        await tabAfterRestart.close();

        const saveAfterRestart = await page1.evaluate(async () => {
          const r = await fetch('/api/state', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key: 'afterRestart', value: true }),
          });
          return r.status;
        });
        assert.equal(saveAfterRestart, 200, `Open tab failed to save after restart (${saveAfterRestart})`);

        // Imported book pictures load in the reader via authenticated fetch -> blob: URL,
        // while direct unauthenticated /api/works/:id/assets/:name stays 403.
        const epubBuf = makeIllustratedEpub();
        const importRes = await rawRequest(srv.port, {
          method: 'POST',
          path: '/api/import',
          headers: {
            'Content-Type': 'application/epub+zip',
            'X-Filename': 'illustrated-atlas.epub',
            'X-Alexandria-Token': srv.token,
          },
          body: epubBuf,
        });
        assert.equal(importRes.status, 200, `Expected 200 importing illustrated EPUB, got ${importRes.status}: ${importRes.body}`);
        const imported = JSON.parse(importRes.body);
        const workId = imported.work.id;
        const textId = imported.texts[0];
        const chFile = JSON.parse(
          await fs.readFile(path.join(tmpArchive, 'books', workId, 'text', '001.json'), 'utf8')
        );
        const imgBlk = chFile.blocks.find((b) => b.kind === 'image');
        assert.ok(imgBlk && imgBlk.src, 'Expected imported image block');

        const unauthAsset = await rawRequest(srv.port, {
          method: 'GET',
          path: `/api/works/${encodeURIComponent(workId)}/${imgBlk.src}`,
        });
        assert.equal(unauthAsset.status, 403, `Expected 403 for unauthenticated book asset, got ${unauthAsset.status}`);

        const failedAssetStatuses = [];
        page1.on('response', (resp) => {
          if (resp.url().includes('/api/works/') && resp.status() >= 400) {
            failedAssetStatuses.push(`${resp.status()} ${resp.url()}`);
          }
        });
        await page1.evaluate(() => window.AX.live.refreshCorpus());
        await page1.evaluate((tid) => {
          window.AX.go(`#reader/${tid}`);
        }, textId);
        await page1.waitForSelector('.blk.plate img', { timeout: 8000 });
        await page1.waitForFunction(
          () => {
            const img = document.querySelector('.blk.plate img');
            return Boolean(img && img.complete && img.naturalWidth > 0);
          },
          { timeout: 8000 }
        );
        const imgState = await page1.evaluate(() => {
          const img = document.querySelector('.blk.plate img');
          return {
            src: img?.getAttribute('src') || '',
            naturalWidth: img?.naturalWidth || 0,
            naturalHeight: img?.naturalHeight || 0,
          };
        });
        assert.equal(imgState.naturalWidth, 48, `Expected loaded picture width 48, got ${imgState.naturalWidth}`);
        assert.equal(imgState.naturalHeight, 32, `Expected loaded picture height 32, got ${imgState.naturalHeight}`);
        assert.ok(imgState.src.startsWith('blob:'), `Expected blob: URL on reader img, got ${imgState.src}`);
        assert.equal(failedAssetStatuses.length, 0, `Reader image triggered 4xx/5xx: ${failedAssetStatuses.join(', ')}`);

        assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join(' | ')}`);
        const rawViolations = await page1.evaluate(() => window.__cspViolations || []);
        const unexpected = rawViolations.filter((v) => !v.includes('eval'));
        assert.equal(unexpected.length, 0, `Unexpected CSP violations: ${unexpected.join(' | ')}`);

        await ctx.close();
      } finally {
        await browser.close();
        await srv2.close().catch(() => {});
        await new Promise((resolve) => otherServer.close(resolve));
      }
    });

    await check('browser: a start link counts once the server has taken it, and the session you have stays', async () => {
      const browser = await launchBrowser();
      try {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } }), page = await ctx.newPage();
        const base = `http://127.0.0.1:${srv.port}`, kept = () => page.evaluate(() => localStorage.getItem('alexandria.token'));
        const goes = async (address) => { await page.goto('about:blank'); await page.goto(base + address, { waitUntil: 'load' }); };
        const isOpen = () => page.waitForSelector('#main .page', { timeout: 8000 });
        await goes(`/?token=${srv.token}`);
        await isOpen();
        assert.equal(await kept(), srv.token);
        for (const old of ['0'.repeat(64), 'an%20old%0Aone', '%E0%A4%A', '']) {
          await goes(`/ui/index.html#alexandria-token=${old}&hash=${encodeURIComponent('#settings')}`);
          await isOpen();
          assert.equal(await kept(), srv.token, `the session is lost after ${old}`);
          assert.equal(await page.evaluate(() => location.hash.startsWith('#settings')), true, 'the page that the link names is opened');
        }
        // The link as it is printed, from an earlier start or cut short.
        for (const old of ['0'.repeat(64), srv.token.slice(0, 20), '']) {
          await goes(`/?token=${old}`);
          await isOpen();
          assert.equal(await kept(), srv.token);
          assert.equal(await page.evaluate(() => location.href.includes('token')), false);
        }
        // A link where the app is open already.
        await goes('/ui/index.html#settings');
        await isOpen();
        await page.evaluate(() => { window.before = true; location.hash = '#alexandria-token=' + 'e'.repeat(64); });
        await page.waitForFunction(() => !window.before && document.querySelector('#main .page'), null, { timeout: 8000 });
        assert.equal(await kept(), srv.token);
        const { body } = await rawRequest(srv.port, { path: '/api/state', headers: { Host: `127.0.0.1:${srv.port}`, 'X-Alexandria-Token': srv.token } });
        assert.ok(!body.includes('alexandria-token') && !(await page.evaluate(() => location.href.includes('token'))), 'the link is not remembered');
        // A session of before the app was started anew, and the new link.
        await page.evaluate(() => localStorage.setItem('alexandria.token', 'f'.repeat(64)));
        await goes(`/ui/index.html#alexandria-token=${srv.token}`);
        await isOpen();
        assert.equal(await kept(), srv.token);
        // One that no longer counts, and no link.
        await page.evaluate(() => localStorage.setItem('alexandria.token', 'f'.repeat(64)));
        await goes(`/?token=${'0'.repeat(64)}`);
        await page.getByText('Open this archive using the link').waitFor({ timeout: 8000 });
        assert.equal(await kept(), null);
      } finally {
        await browser.close();
      }
    });
  } finally {
    if (srv) {
      await srv.close().catch(() => {});
    }
    await fs.rm(tmpArchive, { recursive: true, force: true }).catch(() => {});
    await fs.rm(tmpArchive2, { recursive: true, force: true }).catch(() => {});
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

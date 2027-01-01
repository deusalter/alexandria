import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { startServer } from '../server/index.mjs';
import {
  WEB_USER_AGENT,
  isBlockedIp,
  validateWebUrlSyntax,
  resolveSafeCanonicalUrl,
  safeFetchUrl,
  importWebPage,
} from '../server/import/web.mjs';
import { getImportQueue, closeImportQueue } from '../server/import/queue.mjs';
import { notifyArchiveChanged } from '../server/archive.mjs';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL ${name}:`, err && err.stack ? err.stack : err);
    failed++;
  }
}

// Build a valid minimal RGB PNG of arbitrary width x height (using pure Node zlib)
function makePng(width, height, r = 40, g = 90, b = 150) {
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
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([t, data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    const off = y * (1 + width * 3);
    raw[off] = 0;
    for (let x = 0; x < width; x++) {
      raw[off + 1 + x * 3] = r;
      raw[off + 2 + x * 3] = g;
      raw[off + 3 + x * 3] = b;
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function makeLongProse(marker = 'first edition') {
  const paras = [
    `In the quiet harbor of the northern coast, the archivists kept a ledger of every lantern lit along the breakwater during the ${marker} of winter storms. Each entry noted the wind direction, the clarity of the horizon, and the hour at which the keeper climbed the narrow stone stair to trim the wick.`,
    'For nearly two centuries these observations were transcribed by hand into folio notebooks bound in linen and dark calfskin. Readers who examine the earliest pages notice how the handwriting steadies during calm weeks and tilts sharply whenever a gale rattled the shutters above the desk.',
    'Scholars comparing the coastal logs with inland parish records discovered that the maritime observers recorded atmospheric shifts nearly twelve hours before similar changes reached the valley towns. That modest lead time gave merchants and ferrymen a reliable warning long before telegraph wires crossed the hills.',
    'Today the surviving volumes sit side by side in cool cabinets, still smelling faintly of salt air and cedar shavings. When studied patiently without haste, their margins reveal not only weather and tides, but an enduring habit of careful attention to ordinary days.',
  ];
  return paras;
}

function buildArticleHtml({
  title = 'Lanterns of the Northern Breakwater',
  author = 'Clara Lin',
  date = '2025-04-12',
  siteName = 'Harbor Review',
  canonical = '',
  marker = 'first edition',
  imgUrl = '/images/lantern.png',
  extraImgTag = '',
} = {}) {
  const paras = makeLongProse(marker);
  const canonicalTag = canonical ? `<link rel="canonical" href="${canonical}">` : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${title} | ${siteName}</title>
  <meta name="author" content="${author}">
  <meta property="og:site_name" content="${siteName}">
  <meta property="article:published_time" content="${date}T08:30:00Z">
  ${canonicalTag}
  <script>window.__shouldNeverRun = true; document.write("BAD_SCRIPT");</script>
  <style>body { color: black; }</style>
</head>
<body>
  <header class="site-header"><nav><a href="/">Home</a> <a href="/about">About</a> <a href="/subscribe">Subscribe</a></nav></header>
  <div class="cookie-banner">We use cookies to track visitors across websites.</div>
  <main>
    <article>
      <h1>${title}</h1>
      <p>${paras[0]}</p>
      <figure>
        <img src="${imgUrl}" alt="Breakwater lantern sketch" width="320" height="200" />
        <figcaption>Figure 1: Sketch of the northern breakwater lantern.</figcaption>
      </figure>
      <img src="/images/pixel.png" width="1" height="1" alt="" />
      ${extraImgTag}
      <h2>Archival Continuity</h2>
      <p>${paras[1]}</p>
      <blockquote><p>A faithful record outlives the storm that prompted it.</p></blockquote>
      <p>${paras[2]}</p>
      <p>${paras[3]}</p>
    </article>
  </main>
  <aside class="sidebar"><h3>Related Stories</h3><a href="/other">Click here for more</a></aside>
  <footer class="site-footer">Copyright 2025 Harbor Review. All rights reserved.</footer>
</body>
</html>`;
}

async function main() {
  const cleanupDirs = [];
  const makeTmp = async (prefix) => {
    const d = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
    cleanupDirs.push(d);
    return d;
  };

  // Start one local mock web server for controlled offline tests
  const goodPng = makePng(64, 48, 30, 80, 140);
  const pixelPng = makePng(1, 1, 0, 0, 0);
  let articleVersion = 'first edition';
  let requestLog = [];

  const mockWeb = http.createServer((req, res) => {
    requestLog.push({
      url: req.url,
      headers: { ...req.headers },
    });

    if (req.url === '/essays/lanterns') {
      const html = buildArticleHtml({
        marker: articleVersion,
        canonical: 'http://mock.example/essays/lanterns-canonical',
      });
      const gz = zlib.gzipSync(Buffer.from(html, 'utf8'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Encoding': 'gzip' });
      res.end(gz);
      return;
    }

    if (req.url === '/essays/canonical-root') {
      const html = buildArticleHtml({ canonical: 'http://mock.example/' });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    if (req.url === '/essays/canonical-other-host') {
      const html = buildArticleHtml({ canonical: 'http://hijack.other/essays/stolen' });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    if (req.url === '/essays/with-local-img') {
      const html = buildArticleHtml({
        extraImgTag: `<img src="http://127.0.0.1:${mockPort}/images/secret.png" alt="Blocked local image" />`,
      });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    if (req.url === '/images/lantern.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(goodPng);
      return;
    }

    if (req.url === '/images/pixel.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(pixelPng);
      return;
    }

    if (req.url === '/redirect-to-loopback') {
      res.writeHead(302, { Location: `http://127.0.0.1:${mockPort}/essays/lanterns` });
      res.end();
      return;
    }

    if (req.url === '/short-page') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><head><title>Short</title></head><body><article><h1>Short</h1><p>Just ten words here, far too short to be saved.</p></article></body></html>');
      return;
    }

    if (req.url === '/script-shell') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><head><title>App</title><script src="/a.js"></script><script src="/b.js"></script><script src="/c.js"></script></head><body><noscript>Please enable JavaScript to view this page.</noscript><div id="root"></div></body></html>');
      return;
    }

    if (req.url === '/login-wall') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><head><title>Sign in</title></head><body><main><h1>Sign in to continue</h1><p>Subscribe to continue reading this article.</p><form><input type="email"><input type="password"></form></main></body></html>');
      return;
    }

    if (req.url === '/huge-page') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      const bigChunk = Buffer.alloc(512 * 1024, 0x61); // 512 KB of 'a'
      for (let i = 0; i < 12; i++) res.write(bigChunk); // 6 MB > 5 MB cap
      res.end();
      return;
    }

    if (req.url === '/slow-page') {
      // Never responds quickly; triggers timeout
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end('<html><body>too late</body></html>');
        }
      }, 3000).unref();
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  });

  await new Promise((resolve) => mockWeb.listen(0, '127.0.0.1', resolve));
  const mockPort = mockWeb.address().port;

  // Test-only resolver passed strictly via JS function options (never env var or HTTP field)
  const testNetwork = {
    allowHosts: new Set(['mock.example']),
    dnsLookup: async (host) => {
      if (host === 'mock.example') return [{ address: '127.0.0.1', family: 4 }];
      if (host === 'rebind.example') return [{ address: '127.0.0.1', family: 4 }];
      if (host === 'private6.example') return [{ address: 'fe80::1', family: 6 }];
      throw new Error('ENOTFOUND');
    },
  };

  try {
    await test('blocks loopback, private, link-local, CGNAT, IPv6 brackets, decimal/octal/hex IPv4, ports, and non-http schemes', async () => {
      assert.equal(isBlockedIp('127.0.0.1'), true);
      assert.equal(isBlockedIp('10.2.3.4'), true);
      assert.equal(isBlockedIp('172.16.0.1'), true);
      assert.equal(isBlockedIp('192.168.1.5'), true);
      assert.equal(isBlockedIp('169.254.169.254'), true);
      assert.equal(isBlockedIp('100.64.0.1'), true);
      assert.equal(isBlockedIp('0.0.0.0'), true);
      assert.equal(isBlockedIp('::1'), true);
      assert.equal(isBlockedIp('::ffff:127.0.0.1'), true);
      assert.equal(isBlockedIp('::ffff:7f00:1'), true);
      assert.equal(isBlockedIp('fe80::1'), true);
      assert.equal(isBlockedIp('fc00::1'), true);
      assert.equal(isBlockedIp('93.184.216.34'), false);
      assert.equal(isBlockedIp('2606:2800:220:1:248:1893:25c8:1946'), false);

      const badUrls = [
        'http://localhost/test',
        'http://localhost:4180/api/health',
        'http://127.0.0.1/test',
        'http://127.0.0.1:4180/api/health',
        'http://10.0.0.1/router',
        'http://172.16.1.2/admin',
        'http://192.168.0.1/admin',
        'http://169.254.169.254/latest/meta-data/',
        'http://[::1]/secret',
        'http://[::1]:8080/secret',
        'http://[::ffff:127.0.0.1]/secret',
        'http://[fe80::1]/secret',
        'http://2130706433/decimal-loopback',
        'http://0177.0.0.1/octal-loopback',
        'http://0x7f000001/hex-loopback',
        'http://printer.local/status',
        'http://metadata.internal/secret',
        'file:///etc/hosts',
        'ftp://example.com/file',
        'javascript:alert(1)',
        'https://user:pass@example.com/private',
      ];

      for (const u of badUrls) {
        assert.throws(() => validateWebUrlSyntax(u), /local|private|http|username|valid/i, `Expected SSRF/syntax block for ${u}`);
      }

      // DNS resolution returning loopback on an un-allowlisted host is blocked even with a normal domain name
      await assert.rejects(
        () => safeFetchUrl(`http://rebind.example:${mockPort}/essays/lanterns`, { _testNetwork: testNetwork }),
        /local or private network/i
      );
      await assert.rejects(
        () => safeFetchUrl(`http://private6.example:${mockPort}/essays/lanterns`, { _testNetwork: testNetwork }),
        /local or private network/i
      );

      // Redirect from allowed host to loopback is blocked
      await assert.rejects(
        () => safeFetchUrl(`http://mock.example:${mockPort}/redirect-to-loopback`, { _testNetwork: testNetwork }),
        /local or private network/i
      );
    });

    await test('refuses short pages, script shells, login/paywalls, oversized responses, and timeouts without writing anything', async () => {
      const dir = await makeTmp('alex-web-fail-');

      await assert.rejects(
        () => importWebPage(dir, `http://mock.example:${mockPort}/short-page`, { _testNetwork: testNetwork }),
        /enough readable text/i
      );
      await assert.rejects(
        () => importWebPage(dir, `http://mock.example:${mockPort}/script-shell`, { _testNetwork: testNetwork }),
        /scripts/i
      );
      await assert.rejects(
        () => importWebPage(dir, `http://mock.example:${mockPort}/login-wall`, { _testNetwork: testNetwork }),
        /signing in|subscription/i
      );
      await assert.rejects(
        () => importWebPage(dir, `http://mock.example:${mockPort}/huge-page`, { _testNetwork: testNetwork }),
        /too large/i
      );
      await assert.rejects(
        () => importWebPage(dir, `http://mock.example:${mockPort}/slow-page`, { timeoutMs: 250, _testNetwork: testNetwork }),
        /too long/i
      );

      // Confirm nothing was written to books/
      const booksExists = await fs.stat(path.join(dir, 'books')).then(() => true, () => false);
      assert.equal(booksExists, false, 'Failed web imports must not create any book folder');
    });

    await test('canonical URL trusted only on same host and non-root path', async () => {
      assert.equal(
        resolveSafeCanonicalUrl('https://example.org/p/1?ref=a#top', 'https://example.org/essays/real-path'),
        'https://example.org/essays/real-path'
      );
      assert.equal(
        resolveSafeCanonicalUrl('https://example.org/essays/one', 'https://example.org/'),
        'https://example.org/essays/one'
      );
      assert.equal(
        resolveSafeCanonicalUrl('https://example.org/essays/one', 'https://other.org/essays/one'),
        'https://example.org/essays/one'
      );

      const dir = await makeTmp('alex-web-canon-');
      const r1 = await importWebPage(dir, `http://mock.example:${mockPort}/essays/canonical-root`, { _testNetwork: testNetwork });
      assert.equal(r1.canonicalUrl, `http://mock.example:${mockPort}/essays/canonical-root`);
      const r2 = await importWebPage(dir, `http://mock.example:${mockPort}/essays/canonical-other-host`, { _testNetwork: testNetwork });
      assert.equal(r2.canonicalUrl, `http://mock.example:${mockPort}/essays/canonical-other-host`);
    });

    await test('saves clean single-chapter book with offline images, plain UA, no cookies/Referer, and strips SSRF images', async () => {
      const dir = await makeTmp('alex-web-save-');
      requestLog = [];

      const res = await importWebPage(dir, `http://mock.example:${mockPort}/essays/with-local-img`, {
        _testNetwork: testNetwork,
      });

      assert.equal(res.work.title, 'Lanterns of the Northern Breakwater');
      assert.equal(res.work.author, 'Clara Lin');
      assert.equal(res.work.year, 2025);
      assert.equal(res.work.published, '2025-04-12');
      assert.equal(res.work.siteName, 'Harbor Review');
      assert.equal(res.work.sourceFormat, 'web');
      assert.equal(res.work.sourceUrl, `http://mock.example:${mockPort}/essays/with-local-img`);
      assert.equal(res.texts.length, 1, 'Web page must be saved as a single chapter');
      assert.equal(res.imageCount, 1, 'Should save the real lantern PNG and drop 1x1 pixel + blocked loopback image');

      // Check outgoing headers: plain honest User-Agent, NO Referer, NO Cookie, NO Authorization
      assert.ok(requestLog.length >= 2);
      for (const req of requestLog) {
        assert.equal(req.headers['user-agent'], WEB_USER_AGENT);
        assert.equal(req.headers['referer'], undefined);
        assert.equal(req.headers['cookie'], undefined);
        assert.equal(req.headers['authorization'], undefined);
        assert.notEqual(req.url, '/images/secret.png', 'Blocked loopback image URL must never be fetched');
      }

      const ch = JSON.parse(
        await fs.readFile(path.join(dir, 'books', res.work.id, 'text', '001.json'), 'utf8')
      );
      const joinedText = ch.blocks.map((b) => b.text || '').join('\n');
      assert.ok(joinedText.includes('quiet harbor of the northern coast'));
      assert.ok(joinedText.includes('A faithful record outlives the storm'));
      assert.ok(!joinedText.includes('BAD_SCRIPT'), 'Scripts must never be executed or kept');
      assert.ok(!joinedText.includes('We use cookies'), 'Cookie banner boilerplate must be stripped');
      assert.ok(!joinedText.includes('Click here for more'), 'Sidebar boilerplate must be stripped');
      assert.ok(!joinedText.includes('Copyright 2025 Harbor Review'), 'Footer boilerplate must be stripped');

      // Ensure zero remote http:// image URLs remain in blocks and asset file exists on disk
      const imgBlocks = ch.blocks.filter((b) => b.kind === 'img' || b.type === 'img' || b.src);
      assert.equal(imgBlocks.length, 1);
      assert.ok(imgBlocks[0].src.startsWith('assets/'), `Expected local asset src, got ${imgBlocks[0].src}`);
      const assetStat = await fs.stat(path.join(dir, 'books', res.work.id, imgBlocks[0].src));
      assert.ok(assetStat.size > 0);
    });

    await test('refetching a changed page leaves existing copy and marks untouched until the person chooses keep-both or replace', async () => {
      const dir = await makeTmp('alex-web-dup-');
      articleVersion = 'first edition';

      const q = getImportQueue(dir);
      const waitSettled = (id) =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('queue timeout')), 10000);
          const checkList = async () => {
            const snap = await q.list();
            const found = snap.items.find((x) => x.id === id);
            if (found && ['done', 'same', 'failed', 'cancelled'].includes(found.state)) {
              clearTimeout(timer);
              q.off('change', onChange);
              resolve(found);
            }
          };
          const onChange = (evt) => {
            if (evt.type === 'item' && evt.item.id === id && ['done', 'same', 'failed', 'cancelled'].includes(evt.item.state)) {
              clearTimeout(timer);
              q.off('change', onChange);
              resolve(evt.item);
            }
          };
          q.on('change', onChange);
          checkList();
        });

      // 1. First fetch via queue
      const item1 = await q.enqueueUrl(`http://mock.example:${mockPort}/essays/lanterns`, { _testNetwork: testNetwork });
      const done1 = await waitSettled(item1.id);
      assert.equal(done1.state, 'done');
      const work1Id = done1.work.id;

      // Save a mark on work1
      await fs.mkdir(path.join(dir, 'notes'), { recursive: true });
      const notesFile = path.join(dir, 'notes', `${work1Id}.jsonl`);
      const markLine = JSON.stringify({
        id: 'a-web-1',
        kind: 'highlight',
        workId: work1Id,
        textId: done1.work.startTextId,
        target: `${done1.work.startTextId}:1`,
        start: 0,
        end: 20,
        quote: 'In the quiet harbor',
        date: '2026-01-01',
      });
      await fs.writeFile(notesFile, markLine + '\n', 'utf8');

      // 2. Page changes on the server -> refetching pauses as 'same' ('changed') and leaves work1 + marks untouched
      articleVersion = 'revised second edition';
      const item2 = await q.enqueueUrl(`http://mock.example:${mockPort}/essays/lanterns`, { _testNetwork: testNetwork });
      const dup2 = await waitSettled(item2.id);
      assert.equal(dup2.state, 'same');
      assert.equal(dup2.same, work1Id);
      assert.equal(dup2.sameReason, 'changed');

      const ch1Before = await fs.readFile(path.join(dir, 'books', work1Id, 'text', '001.json'), 'utf8');
      assert.ok(ch1Before.includes('first edition'), `Existing copy must remain untouched when changed page is fetched; got: ${ch1Before.slice(0, 300)}`);
      assert.equal((await fs.readFile(notesFile, 'utf8')).trim(), markLine, 'Existing marks must remain untouched');

      // 3. Person explicitly chooses keep-both -> second copy is saved alongside original
      await q.act(item2.id, 'keep-both');
      const kept2 = await waitSettled(item2.id);
      assert.equal(kept2.state, 'done');
      assert.notEqual(kept2.work.id, work1Id);
      const ch2Text = await fs.readFile(path.join(dir, 'books', kept2.work.id, 'text', '001.json'), 'utf8');
      assert.ok(ch2Text.includes('revised second edition'));
      const ch1After = await fs.readFile(path.join(dir, 'books', work1Id, 'text', '001.json'), 'utf8');
      assert.ok(ch1After.includes('first edition'), 'Original book still untouched after keep-both');

      // 4. Restarting queue with an unfinished URL item NEVER auto-fetches it on startup
      closeImportQueue(dir);
      const queueFile = path.join(dir, '.alexandria', 'import-queue.json');
      const savedQ = JSON.parse(await fs.readFile(queueFile, 'utf8'));
      savedQ.items.push({
        id: 'imp-interrupted-url',
        filename: 'mock.example/essays/lanterns',
        state: 'reading',
        sourceUrl: `http://mock.example:${mockPort}/essays/lanterns`,
      });
      await fs.writeFile(queueFile, JSON.stringify(savedQ), 'utf8');
      const countBeforeRestart = requestLog.length;
      const q2 = getImportQueue(dir);
      const snapAfterRestart = await q2.list();
      const interrupted = snapAfterRestart.items.find((x) => x.id === 'imp-interrupted-url');
      assert.equal(interrupted.state, 'failed', 'Interrupted web URL must not auto-fetch on restart');
      assert.equal(requestLog.length, countBeforeRestart, 'Zero outgoing requests allowed on restart');
      closeImportQueue(dir);
    });

    await test('opening, searching, marking, and citing a saved web page makes ZERO outgoing requests, and HTTP route rejects local URLs & ignores _testNetwork', async () => {
      const dir = await makeTmp('alex-web-offline-');
      articleVersion = 'first edition';

      const imp = await importWebPage(dir, `http://mock.example:${mockPort}/essays/lanterns`, {
        _testNetwork: testNetwork,
      });
      await notifyArchiveChanged(dir, ['books']);

      // Snapshot request count on the mock web server — nothing after this may touch it!
      const countAfterImport = requestLog.length;

      const srv = await startServer({ archiveDir: dir, port: 0 });
      try {
        const baseUrl = srv.url || `http://127.0.0.1:${srv.port}`;
        const headers = { 'X-Alexandria-Token': srv.token };
        const postHeaders = { ...headers, 'Content-Type': 'application/json' };

        // 1. HTTP route refuses loopback and ignores any attacker-supplied _testNetwork field
        const badLocal = await fetch(`${baseUrl}/api/import/url`, {
          method: 'POST',
          headers: postHeaders,
          body: JSON.stringify({
            url: `http://127.0.0.1:${mockPort}/essays/lanterns`,
            _testNetwork: { allowHosts: ['127.0.0.1'] },
          }),
        });
        assert.equal(badLocal.status, 400);

        // 2. Open book, chapter, and offline asset
        const corpusResp = await fetch(`${baseUrl}/api/corpus.json`, { headers });
        assert.equal(corpusResp.status, 200);
        const corpusJson = await corpusResp.json();
        const savedWork = (corpusJson.works || []).find((w) => w.id === imp.work.id);
        assert.ok(savedWork, 'Saved web work must appear in /api/corpus.json');
        assert.equal(savedWork.sourceUrl, 'http://mock.example/essays/lanterns-canonical');

        const textResp = await fetch(`${baseUrl}/api/texts/${encodeURIComponent(imp.texts[0])}`, { headers });
        assert.equal(textResp.status, 200);
        const textJson = await textResp.json();
        const textObj = textJson.text || textJson;
        const imgBlk = (textObj.blocks || []).find((b) => b.src);
        assert.ok(imgBlk && imgBlk.src.startsWith('assets/'));
        const assetName = imgBlk.src.replace(/^assets\//, '');
        const assetResp = await fetch(
          `${baseUrl}/api/works/${encodeURIComponent(imp.work.id)}/assets/${encodeURIComponent(assetName)}`,
          { headers }
        );
        assert.equal(assetResp.status, 200);

        // 3. Search saved text
        const searchResp = await fetch(`${baseUrl}/api/search?q=breakwater`, { headers });
        assert.equal(searchResp.status, 200);
        const searchJson = await searchResp.json();
        assert.ok(JSON.stringify(searchJson).includes(imp.work.id), 'Saved web page must be searchable offline');

        // 4. Mark saved passage
        const annResp = await fetch(`${baseUrl}/api/annotations`, {
          method: 'POST',
          headers: postHeaders,
          body: JSON.stringify({
            textId: imp.texts[0],
            block: textObj.blocks[0].id,
            start: 0,
            end: 20,
            quote: textObj.blocks[0].text.slice(0, 20),
            kind: 'mark',
          }),
        });
        assert.equal(annResp.status, 201);

        // 5. Cite saved web page via Scholar without synthetic "Web" edition
        const citeResp = await fetch(
          `${baseUrl}/api/scholar/sources/from-work/${encodeURIComponent(imp.work.id)}`,
          { method: 'POST', headers: postHeaders, body: '{}' }
        );
        assert.equal(citeResp.status, 201);
        const citeJson = await citeResp.json();
        assert.equal(citeJson.source.type, 'webpage');
        assert.equal(citeJson.source.URL, 'http://mock.example/essays/lanterns-canonical');
        assert.equal(citeJson.source['container-title'], 'Harbor Review');
        assert.equal(citeJson.source.edition, undefined, 'Must not emit synthetic "Web" edition');
        assert.deepEqual(citeJson.source.issued, { 'date-parts': [[2025, 4, 12]] });

        // Zero outgoing requests hit the mock web server during all reading, searching, marking, and citing!
        assert.equal(
          requestLog.length,
          countAfterImport,
          `Expected 0 outgoing requests after saving, saw ${requestLog.length - countAfterImport}`
        );
      } finally {
        await srv.close();
      }
    });

    await test('saves a Chinese or Japanese page whose source breaks its lines: it is not taken for too short', async () => {
      const dir = await makeTmp('alex-web-east-');
      const line = '吾輩は猫である。名前はまだ無い。どこで生れたかとんと見当がつかぬ。';
      const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>吾輩は猫である</title></head><body><article><h1>吾輩は猫である</h1>${Array(10).fill(`<p>${Array(25).fill(line).join('\n')}</p>`).join('\n')}</article></body></html>`;
      const res = await importWebPage(dir, 'https://example.org/neko', {
        _prefetchedHtmlBuffer: Buffer.from(html, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/neko',
      });
      const ch = JSON.parse(await fs.readFile(path.join(dir, 'books', res.work.id, 'text', '001.json'), 'utf8'));
      assert.ok(ch.blocks.some((b) => b.text === line.repeat(25)), 'a paragraph is one run of characters');
    });

    await test('preserves article section/heading ids, has-sidebar wrappers, body-less HTML, and rejects paywall teasers & script shells with legal text', async () => {
      const dir = await makeTmp('alex-web-regress-');
      const p30 = 'Archival scholars examined coastal notebooks and recorded how steady observation across decades revealed weather shifts long before instruments arrived on the shore.';
      const repeatP = (n) => Array.from({ length: n }, (_, i) => `<p>Paragraph ${i + 1}: ${p30}</p>`).join('\n');

      // 1. Section & heading IDs containing "related", "cookie", "social", "share" must NEVER be dropped
      const idHtml = `<!doctype html><html><head><title>Study</title></head><body><article>
        <h1>Study</h1>
        ${repeatP(6)}
        <section id="related-work"><h2>Related work</h2>${repeatP(3)}</section>
        <h2 id="the-cookie-problem">The cookie problem</h2>${repeatP(2)}
        <h2 id="social-effects">Social effects</h2>
        <section id="share-of-income">${repeatP(2)}</section>
      </article></body></html>`;
      const rIds = await importWebPage(dir, 'https://example.org/study', {
        _prefetchedHtmlBuffer: Buffer.from(idHtml, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/study',
      });
      const chIds = JSON.parse(await fs.readFile(path.join(dir, 'books', rIds.work.id, 'text', '001.json'), 'utf8'));
      const txtIds = chIds.blocks.map((b) => b.text || '').join('\n');
      assert.ok(txtIds.includes('Related work'), 'Missing section#related-work heading');
      assert.ok(txtIds.includes('The cookie problem'), 'Missing h2#the-cookie-problem');
      assert.ok(txtIds.includes('Social effects'), 'Missing h2#social-effects');
      assert.ok(chIds.blocks.length >= 13, `Expected all paragraphs and headings preserved, got ${chIds.blocks.length}`);
      assert.equal(rIds.work.author, 'Unknown', 'Missing author must stay Unknown, not hostname');

      // 2. Layout wrappers with "has-sidebar" and "no-sidebar" must NOT drop the article
      for (const cls of ['content-area has-sidebar', 'layout no-sidebar']) {
        const wrapHtml = `<!doctype html><html><head><title>Wrapped ${cls}</title></head><body>
          <div class="${cls}"><div class="entry-content">${repeatP(10)}</div></div>
        </body></html>`;
        const rWrap = await importWebPage(dir, `https://example.org/${cls.replace(/\s+/g, '-')}`, {
          _prefetchedHtmlBuffer: Buffer.from(wrapHtml, 'utf8'),
          _prefetchedFinalUrl: `https://example.org/${cls.replace(/\s+/g, '-')}`,
        });
        assert.equal(rWrap.texts.length, 1);
      }

      // 3. Valid HTML omitting literal <body> tag must save cleanly
      const noBodyHtml = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Input Lag Notes</title><main><h1>Input Lag Notes</h1>${repeatP(10)}</main>`;
      const rNoBody = await importWebPage(dir, 'https://example.org/input-lag/', {
        _prefetchedHtmlBuffer: Buffer.from(noBodyHtml, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/input-lag/',
      });
      assert.equal(rNoBody.work.title, 'Input Lag Notes');
      assert.equal(rNoBody.texts.length, 1);

      // 4. Declared paywall teaser > 300 words MUST be refused
      const paywallTeaserHtml = `<!doctype html><html><head>
        <script type="application/ld+json">{"@type":"NewsArticle","isAccessibleForFree":false,"headline":"Locked"}</script>
        <title>Locked</title>
      </head><body><article>${repeatP(12)}<p>Subscribe to continue reading.</p></article></body></html>`;
      await assert.rejects(
        () => importWebPage(dir, 'https://example.org/locked', {
          _prefetchedHtmlBuffer: Buffer.from(paywallTeaserHtml, 'utf8'),
          _prefetchedFinalUrl: 'https://example.org/locked',
        }),
        /signing in|subscription/i
      );

      // 5. Script shell with 200+ words of legal text MUST be refused
      const scriptLegalHtml = `<!doctype html><html><head><title>App</title></head><body>
        <div id="root"></div>
        <noscript>You need to enable JavaScript to run this app.</noscript>
        <div class="legal">${repeatP(10)}</div>
      </body></html>`;
      await assert.rejects(
        () => importWebPage(dir, 'https://example.org/app-shell', {
          _prefetchedHtmlBuffer: Buffer.from(scriptLegalHtml, 'utf8'),
          _prefetchedFinalUrl: 'https://example.org/app-shell',
        }),
        /scripts/i
      );

      // 6. Free article with empty hidden <div class="paywall" hidden></div> is NOT falsely refused
      const hiddenPaywallHtml = `<!doctype html><html><head><title>Open Essay</title></head><body>
        <div class="paywall" hidden></div>
        <article>${repeatP(9)}</article>
      </body></html>`;
      const rFree = await importWebPage(dir, 'https://example.org/open-essay', {
        _prefetchedHtmlBuffer: Buffer.from(hiddenPaywallHtml, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/open-essay',
      });
      assert.equal(rFree.texts.length, 1);

      // 7. <br><br> essay splits into multiple paragraph blocks
      const brEssayHtml = `<!doctype html><html><head><title>Great Work</title></head><body>
        <table><tr><td>${Array.from({ length: 10 }, (_, i) => `Section ${i + 1}: ${p30}`).join('<br><br>')}</td></tr></table>
      </body></html>`;
      const rBr = await importWebPage(dir, 'https://example.org/br-essay', {
        _prefetchedHtmlBuffer: Buffer.from(brEssayHtml, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/br-essay',
      });
      const chBr = JSON.parse(await fs.readFile(path.join(dir, 'books', rBr.work.id, 'text', '001.json'), 'utf8'));
      assert.ok(chBr.blocks.length >= 5, `Expected <br><br> essay to split into paragraphs, got ${chBr.blocks.length}`);

      // 8. Link-heavy index page is refused
      const indexHtml = `<!doctype html><html><head><title>News Index</title></head><body>
        <div>${Array.from({ length: 50 }, (_, i) => `<div><a href="/item/${i}">Headline number ${i} about software systems and engineering news today</a></div>`).join('\n')}</div>
      </body></html>`;
      await assert.rejects(
        () => importWebPage(dir, 'https://example.org/news-index', {
          _prefetchedHtmlBuffer: Buffer.from(indexHtml, 'utf8'),
          _prefetchedFinalUrl: 'https://example.org/news-index',
        }),
        /list of links|readable text/i
      );

      // 9. WordPress comments, share/related/menu lists, newsletter/cookie boxes, and inner #comments/#sidebar are stripped
      const wpHtml = `<!doctype html><html><head><title>WordPress Post</title></head><body>
        <main class="site-main">
          <article>
            <div class="entry-content">${repeatP(9)}</div>
            <div id="comments">INNERCOMMENT</div>
            <div id="sidebar">INNERSIDEBAR</div>
            <ul class="related-posts"><li>RELATEDPOSTITEM</li></ul>
            <ul class="share-buttons"><li>SHAREBTN</li></ul>
            <ul class="menu"><li>MENULINK</li></ul>
            <div class="post-navigation">PREVNEXTNAV</div>
            <div class="newsletter-signup">NEWSLETTERPITCH</div>
            <div class="cookie-banner-wrapper">COOKIEWRAPPER</div>
          </article>
          <div id="comments" class="comments-area">
            <h2>3 thoughts</h2>
            <ol class="comment-list"><li><article class="comment-body">${repeatP(3)} STRANGERCOMMENT</article></li></ol>
            <div id="respond" class="comment-respond"><h3>LEAVEAREPLY</h3></div>
          </div>
        </main>
      </body></html>`;
      const rWp = await importWebPage(dir, 'https://example.org/wp-post', {
        _prefetchedHtmlBuffer: Buffer.from(wpHtml, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/wp-post',
      });
      const chWp = JSON.parse(await fs.readFile(path.join(dir, 'books', rWp.work.id, 'text', '001.json'), 'utf8'));
      const txtWp = chWp.blocks.map((b) => b.text || '').join('\n');
      for (const bad of ['STRANGERCOMMENT', 'LEAVEAREPLY', 'INNERCOMMENT', 'INNERSIDEBAR', 'RELATEDPOSTITEM', 'SHAREBTN', 'MENULINK', 'PREVNEXTNAV', 'NEWSLETTERPITCH', 'COOKIEWRAPPER']) {
        assert.ok(!txtWp.includes(bad), `Chrome clutter "${bad}" leaked into saved article`);
      }

      // 10. Paywall teasers ~260 words (copy alone OR visible .paywall box alone) MUST be refused
      const teaserCopyOnly = `<!doctype html><html><head><title>Teaser 1</title></head><body><article>${repeatP(8)}<p>Subscribe to continue reading.</p></article></body></html>`;
      await assert.rejects(
        () => importWebPage(dir, 'https://example.org/teaser-1', {
          _prefetchedHtmlBuffer: Buffer.from(teaserCopyOnly, 'utf8'),
          _prefetchedFinalUrl: 'https://example.org/teaser-1',
        }),
        /signing in|subscription/i
      );
      const teaserClassOnly = `<!doctype html><html><head><title>Teaser 2</title></head><body><article>${repeatP(8)}<div class="paywall">This story is for members. Join today.</div></article></body></html>`;
      await assert.rejects(
        () => importWebPage(dir, 'https://example.org/teaser-2', {
          _prefetchedHtmlBuffer: Buffer.from(teaserClassOnly, 'utf8'),
          _prefetchedFinalUrl: 'https://example.org/teaser-2',
        }),
        /signing in|subscription/i
      );

      // 11. Layout wrappers mentioning sidebar/newsletter/comments that wrap the real article MUST NOT drop it
      const wrapperCases = [
        ['right-sidebar-entry', `<div class="site-content right-sidebar"><div class="entry-content">${repeatP(10)}<p>WRAPPER_OK_1</p></div></div>`],
        ['left-sidebar-article', `<div class="row left-sidebar"><article>${repeatP(10)}<p>WRAPPER_OK_2</p></article></div>`],
        ['content-right-sidebar', `<div id="content" class="right-sidebar"><main><article>${repeatP(10)}<p>WRAPPER_OK_3</p></article></main></div>`],
        ['wrap-sidebar', `<div class="wrap sidebar"><article>${repeatP(10)}<p>WRAPPER_OK_4</p></article></div>`],
        ['post-newsletter', `<div class="post newsletter"><article>${repeatP(10)}<p>WRAPPER_OK_5</p></article></div>`],
        ['post-comments', `<div class="post comments"><article>${repeatP(10)}<p>WRAPPER_OK_6</p></article></div>`],
        ['id-sidebar', `<div id="sidebar"><article>${repeatP(10)}<p>WRAPPER_OK_7</p></article></div>`],
        ['sidebar-vs-about-8', `<div class="container sidebar"><article>${repeatP(10)}<p>WRAPPER_OK_8</p></article></div><div class="about">${repeatP(8)}<p>WRONG_ABOUT</p></div>`],
        ['sidebar-vs-about-16', `<div class="container sidebar"><article>${repeatP(10)}<p>WRAPPER_OK_9</p></article></div><div class="about">${repeatP(16)}<p>WRONG_ABOUT</p></div>`],
      ];
      for (let i = 0; i < wrapperCases.length; i++) {
        const [slug, bodyHtml] = wrapperCases[i];
        const html = `<!doctype html><html><head><title>Wrapper ${slug}</title></head><body>${bodyHtml}</body></html>`;
        const res = await importWebPage(dir, `https://example.org/wrap-${slug}`, {
          _prefetchedHtmlBuffer: Buffer.from(html, 'utf8'),
          _prefetchedFinalUrl: `https://example.org/wrap-${slug}`,
        });
        const ch = JSON.parse(await fs.readFile(path.join(dir, 'books', res.work.id, 'text', '001.json'), 'utf8'));
        const txt = ch.blocks.map((b) => b.text || '').join('\n');
        assert.ok(txt.includes(`WRAPPER_OK_${i + 1}`), `Wrapper case ${slug} dropped article content`);
        if (slug.startsWith('sidebar-vs-about')) {
          assert.ok(!txt.includes('WRONG_ABOUT'), `Must save the article, not the outside about block (${slug})`);
        }
      }

      // 11b. Multi-part pages with <article> + continuation, sibling <article>s, or embedded <article class="excerpt"> keep ALL text
      const multiPartCases = [
        ['continuation', `<div class="content-inner"><article>${repeatP(8)}<p>PART_A</p></article><div class="more-text">${repeatP(5)}<p>PART_B</p></div></div>`],
        ['split-6-6', `<div class="content-inner"><article>${repeatP(6)}<p>PART_A</p></article><div class="more-text">${repeatP(6)}<p>PART_B</p></div></div>`],
        ['sibling-articles', `<article>${repeatP(12)}<p>PART_A</p></article><article>${repeatP(10)}<p>PART_B</p></article>`],
        ['embedded-excerpt', `<div id="content">${repeatP(12)}<p>PART_A</p><article class="excerpt">${repeatP(9)}<p>PART_B</p></article></div>`],
        ['qa-thread', `<div class="thread"><article>${repeatP(9)}<p>PART_A</p></article><div class="answers"><article>${repeatP(8)}<p>PART_B</p></article></div></div>`],
      ];
      for (const [slug, bodyHtml] of multiPartCases) {
        const html = `<!doctype html><html><head><title>Multi ${slug}</title></head><body>${bodyHtml}</body></html>`;
        const res = await importWebPage(dir, `https://example.org/multi-${slug}`, {
          _prefetchedHtmlBuffer: Buffer.from(html, 'utf8'),
          _prefetchedFinalUrl: `https://example.org/multi-${slug}`,
        });
        const ch = JSON.parse(await fs.readFile(path.join(dir, 'books', res.work.id, 'text', '001.json'), 'utf8'));
        const txt = ch.blocks.map((b) => b.text || '').join('\n');
        assert.ok(txt.includes('PART_A') && txt.includes('PART_B'), `Multi-part case ${slug} dropped part of the page`);
      }

      // 12. Prism-highlighted code comments inside <pre>/<code> and <div id="disclaimer"> / <ol class="legal"> survive
      const codeAndLegalHtml = `<!doctype html><html><head><title>Code & Legal</title></head><body><article>
        ${repeatP(9)}
        <pre><code><span class="token comment">// PRISM_COMMENT_KEPT</span>\nconst answer = 42;</code></pre>
        <div id="disclaimer"><p>DISCLAIMER_KEPT: Author worked on a related compiler.</p></div>
        <ol class="legal"><li>LEGAL_CLAUSE_KEPT: Notice must be given in writing.</li></ol>
      </article></body></html>`;
      const rCode = await importWebPage(dir, 'https://example.org/code-legal', {
        _prefetchedHtmlBuffer: Buffer.from(codeAndLegalHtml, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/code-legal',
      });
      const chCode = JSON.parse(await fs.readFile(path.join(dir, 'books', rCode.work.id, 'text', '001.json'), 'utf8'));
      const txtCode = chCode.blocks.map((b) => b.text || '').join('\n');
      assert.ok(txtCode.includes('PRISM_COMMENT_KEPT'), 'Prism code comments inside <pre><code> must be preserved');
      assert.ok(txtCode.includes('DISCLAIMER_KEPT'), '<div id="disclaimer"> inside article must be preserved');
      assert.ok(txtCode.includes('LEGAL_CLAUSE_KEPT'), '<ol class="legal"> inside article must be preserved');

      // 13. Long article with a large linked contributor list is saved, while a 30-item linked-headline + blurb index is refused
      const releaseHtml = `<!doctype html><html><head><title>Release 6.6</title></head><body><article>
        ${repeatP(20)}
        <p>${Array.from({ length: 180 }, (_, i) => `<a href="/u/${i}">ContributorName${i}</a>`).join(', ')}</p>
      </article></body></html>`;
      const rRel = await importWebPage(dir, 'https://example.org/release-notes', {
        _prefetchedHtmlBuffer: Buffer.from(releaseHtml, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/release-notes',
      });
      assert.equal(rRel.texts.length, 1);

      const blurbIndexHtml = `<!doctype html><html><head><title>Headlines</title></head><body><div>
        ${Array.from({ length: 30 }, (_, i) => `<div><h3><a href="/p/${i}">Detailed headline number ${i} about distributed engineering systems and research</a></h3><p>Brief summary note ${i} with a few extra words.</p></div>`).join('\n')}
      </div></body></html>`;
      await assert.rejects(
        () => importWebPage(dir, 'https://example.org/blurb-index', {
          _prefetchedHtmlBuffer: Buffer.from(blurbIndexHtml, 'utf8'),
          _prefetchedFinalUrl: 'https://example.org/blurb-index',
        }),
        /list of links|readable text/i
      );

      // 14. Classic multi-column layout-table essay (e.g. nav | spacer | nested prose table with links & <br><br> & scripts)
      //     extracts cleanly as paragraphs (not skipped as a TOC link table -> 0 words -> "needs scripts")
      const pgParagraph = (i) =>
        `Paragraph ${i}: If you collected lists of techniques for doing great work across many different fields, what would the intersection look like? See <a href="#f${i}">note ${i}</a> for historical examples and follow-up details.`;
      const pgLayoutHtml = `<html><head><title>How to Do Great Work</title></head><body>
        <table border="0"><tr valign="top">
          <td><a href="/index.html">Home</a><br><a href="/articles.html">Essays</a><br><a href="/faq.html">FAQ</a><br><a href="/side.html">SIDENAVLINK</a></td>
          <td></td>
          <td>
            <table border="0" width="435"><tr><td><font size="2" face="verdana">
              July 2023<br><br>
              ${Array.from({ length: 20 }, (_, i) => pgParagraph(i + 1)).join('<br><br>')}
            </font></td></tr></table>
          </td>
        </tr></table>
        <script>var a=1;</script><script>var b=2;</script><script>var c=3;</script>
      </body></html>`;
      const rPg = await importWebPage(dir, 'https://example.org/greatwork.html', {
        _prefetchedHtmlBuffer: Buffer.from(pgLayoutHtml, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/greatwork.html',
      });
      const chPg = JSON.parse(await fs.readFile(path.join(dir, 'books', rPg.work.id, 'text', '001.json'), 'utf8'));
      const txtPg = chPg.blocks.map((b) => b.text || '').join('\n');
      assert.ok(chPg.blocks.length >= 10, `Expected multi-column layout-table essay to split into paragraphs, got ${chPg.blocks.length}`);
      assert.ok(txtPg.includes('Paragraph 1:') && txtPg.includes('Paragraph 20:'), 'All essay paragraphs must be preserved');
      assert.ok(!txtPg.includes('SIDENAVLINK'), 'Pure navigation sidebar cell in layout table should be dropped');

      // 15. One-column short-row tables (with or without links) keep all paragraphs; multi-row data tables with one
      //     long cell and linked names stay real table blocks; script shells with 520+ words of legal text are still refused
      const oneColRows = (withLinks) =>
        Array.from({ length: 20 }, (_, i) => `<tr><td>Sentence ${i} is ordinary prose about how a reader, a writer, and a friend spend an afternoon with books and notes.${withLinks ? ` <a href="#n${i}">note</a>` : ''}</td></tr>`).join('');
      for (const [slug, withLinks] of [['one-col-plain', false], ['one-col-links', true]]) {
        const html = `<html><head><title>One Col ${slug}</title></head><body><table>${oneColRows(withLinks)}</table></body></html>`;
        const r = await importWebPage(dir, `https://example.org/${slug}`, {
          _prefetchedHtmlBuffer: Buffer.from(html, 'utf8'),
          _prefetchedFinalUrl: `https://example.org/${slug}`,
        });
        const ch = JSON.parse(await fs.readFile(path.join(dir, 'books', r.work.id, 'text', '001.json'), 'utf8'));
        assert.ok(ch.blocks.length >= 20, `${slug}: expected >= 20 paragraphs, got ${ch.blocks.length}`);
      }

      const dataTableHtml = `<html><head><title>Comparison</title></head><body><article>
        ${repeatP(10)}
        <table>${['Alphaname', 'Betaname', 'Gammaname', 'Deltaname'].map((name, i) => `<tr><td><a href="/${i}">${name}</a></td><td>${i ? 'Short note' : Array(6).fill(p30).join(' ')}</td></tr>`).join('')}</table>
      </article></body></html>`;
      const rTbl = await importWebPage(dir, 'https://example.org/data-table', {
        _prefetchedHtmlBuffer: Buffer.from(dataTableHtml, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/data-table',
      });
      const chTbl = JSON.parse(await fs.readFile(path.join(dir, 'books', rTbl.work.id, 'text', '001.json'), 'utf8'));
      assert.ok(chTbl.blocks.some((b) => b.type === 'table'), 'Multi-row data table with a long cell must stay a table block');
      assert.ok(JSON.stringify(chTbl.blocks).includes('Alphaname') && JSON.stringify(chTbl.blocks).includes('Deltaname'), 'Linked names in data table must be preserved');

      const shell520Html = `<html><head><title>App</title></head><body>
        <div id="root"></div>
        <noscript>You need to enable JavaScript to run this app.</noscript>
        <div>${Array.from({ length: 26 }, (_, i) => `<p>Legal ${i}: we and our partners use cookies and similar technology to process data about your visit to this service today.</p>`).join('')}</div>
      </body></html>`;
      await assert.rejects(
        () => importWebPage(dir, 'https://example.org/shell-520', {
          _prefetchedHtmlBuffer: Buffer.from(shell520Html, 'utf8'),
          _prefetchedFinalUrl: 'https://example.org/shell-520',
        }),
        /scripts/i
      );

      // 16. Known gaps from #40:
      // (a) Headerless 2-row table with one long multi-paragraph cell and a 3+ link cell stays a table keeping all names
      const twoRowTblHtml = `<html><head><title>Two Row Data</title></head><body><article>
        ${repeatP(10)}
        <table>
          <tr><td><a href="/a">AdaLovelace</a>, <a href="/b">CharlesBabbage</a>, <a href="/c">GraceHopper</a></td><td><p>${p30}</p><p>${p30}</p><p>${p30}</p><p>${p30}</p></td></tr>
          <tr><td><a href="/d">AlanTuring</a></td><td>Short summary entry.</td></tr>
        </table>
      </article></body></html>`;
      const rTwoRow = await importWebPage(dir, 'https://example.org/two-row-data', {
        _prefetchedHtmlBuffer: Buffer.from(twoRowTblHtml, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/two-row-data',
      });
      const chTwoRow = JSON.parse(await fs.readFile(path.join(dir, 'books', rTwoRow.work.id, 'text', '001.json'), 'utf8'));
      assert.ok(chTwoRow.blocks.some((b) => b.type === 'table'), 'Headerless 2-row data table without nested table must remain a table');
      const sTwoRow = JSON.stringify(chTwoRow.blocks);
      assert.ok(sTwoRow.includes('AdaLovelace') && sTwoRow.includes('GraceHopper') && sTwoRow.includes('AlanTuring'), 'All linked names in 2-row table must survive');

      // (a2) Two-row page-layout frame table (no nested table) still unwraps into separate essay paragraphs
      //      even when followed by a copyright footer, intro paragraphs, <nav>, or hidden text outside the table.
      const essayBr = Array.from({ length: 10 }, (_, i) => `EssayPara${i} ${p30}`).join('<br><br>');
      const twoRowFrameHtml = `<html><head><title>Old Two Row Layout</title></head><body>
        <nav>${Array.from({ length: 14 }, (_, i) => `<a href="/n${i}">NavLink${i}</a>`).join(' ')}</nav>
        <p>${p30}</p><p>${p30}</p>
        <table>
          <tr><td><a href="/">Home</a></td><td><img src="/b.gif" alt="banner"></td></tr>
          <tr><td><a href="/1">One</a><br><a href="/2">Two</a><br><a href="/3">Three</a></td><td>${essayBr}</td></tr>
        </table>
        <p><small>Copyright 1998-2004 the author. All rights reserved. No part of this essay may be reproduced without written permission. Please send comments by electronic mail.</small></p>
        <div style="display:none">${p30} ${p30}</div>
      </body></html>`;
      const rTwoRowFrame = await importWebPage(dir, 'https://example.org/two-row-layout', {
        _prefetchedHtmlBuffer: Buffer.from(twoRowFrameHtml, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/two-row-layout',
      });
      const chTwoRowFrame = JSON.parse(await fs.readFile(path.join(dir, 'books', rTwoRowFrame.work.id, 'text', '001.json'), 'utf8'));
      assert.ok(!chTwoRowFrame.blocks.some((b) => b.type === 'table'), 'Two-row page-layout table must unwrap even with footer/nav/intro/hidden text outside');
      const paraCountFrame = chTwoRowFrame.blocks.filter((b) => b.type === 'para').length;
      assert.ok(paraCountFrame >= 10, `Expected >= 10 essay paragraphs from two-row layout frame, got ${paraCountFrame}`);

      // (a3) Headerless 2-row data table with long prose & linked names keeps all linked names (never dropped)
      const twoRowMostArtHtml = `<html><head><title>Data Table Article</title></head><body><article>
        <h1>Directory</h1><p>Short introduction to the entries below.</p>
        <table>
          <tr><td>Name AdaLovelace</td><td>${essayBr}</td></tr>
          <tr><td><a href="/a">AdaLovelace</a>, <a href="/b">GraceHopper</a>, <a href="/c">AlanTuring</a></td><td>Short summary.</td></tr>
        </table>
      </article></body></html>`;
      const rTwoRowMost = await importWebPage(dir, 'https://example.org/two-row-most-article', {
        _prefetchedHtmlBuffer: Buffer.from(twoRowMostArtHtml, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/two-row-most-article',
      });
      const chTwoRowMost = JSON.parse(await fs.readFile(path.join(dir, 'books', rTwoRowMost.work.id, 'text', '001.json'), 'utf8'));
      const sTwoRowMost = JSON.stringify(chTwoRowMost.blocks);
      assert.ok(sTwoRowMost.includes('GraceHopper') && sTwoRowMost.includes('AlanTuring'), 'Linked names must survive in 2-row article data table');

      // (a4) Two-row layout tables inside <article>/<main>, after 7 intro <p>s, or split across two tables all unwrap
      const artColspanTbl = `<html><head><title>Article Table</title></head><body><article><h1>Title</h1><table>
        <tr><td colspan="2">${essayBr}</td></tr>
        <tr><td><a href="/p">Previous</a></td><td><a href="/n">Next</a></td></tr>
      </table></article></body></html>`;
      const rArtColspan = await importWebPage(dir, 'https://example.org/art-colspan', {
        _prefetchedHtmlBuffer: Buffer.from(artColspanTbl, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/art-colspan',
      });
      const chArtColspan = JSON.parse(await fs.readFile(path.join(dir, 'books', rArtColspan.work.id, 'text', '001.json'), 'utf8'));
      assert.ok(!chArtColspan.blocks.some((b) => b.type === 'table'), 'Colspan 2-row layout table inside <article> must unwrap');

      const mainHeadTbl = `<html><head><title>Main Table</title></head><body><main><table>
        <tr><td><h1>On Things</h1></td><td>March 2003</td></tr>
        <tr><td><a href="/">Home</a></td><td>${essayBr}</td></tr>
      </table></main></body></html>`;
      const rMainHead = await importWebPage(dir, 'https://example.org/main-head-tbl', {
        _prefetchedHtmlBuffer: Buffer.from(mainHeadTbl, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/main-head-tbl',
      });
      const chMainHead = JSON.parse(await fs.readFile(path.join(dir, 'books', rMainHead.work.id, 'text', '001.json'), 'utf8'));
      assert.ok(!chMainHead.blocks.some((b) => b.type === 'table'), '2-row layout table with <h1> inside <main> must unwrap');

      const longIntroTbl = `<html><head><title>Long Intro Table</title></head><body>
        ${repeatP(7)}
        <table><tr><td>Head</td><td>Sub</td></tr><tr><td>Aside</td><td>${essayBr}</td></tr></table>
      </body></html>`;
      const rLongIntro = await importWebPage(dir, 'https://example.org/long-intro-tbl', {
        _prefetchedHtmlBuffer: Buffer.from(longIntroTbl, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/long-intro-tbl',
      });
      const chLongIntro = JSON.parse(await fs.readFile(path.join(dir, 'books', rLongIntro.work.id, 'text', '001.json'), 'utf8'));
      assert.ok(!chLongIntro.blocks.some((b) => b.type === 'table'), '2-row essay layout table after 7 intro paragraphs must unwrap');

      // (a5) Two-row layout tables where the essay <p>s have 3+ links OR a footer row under the essay has 3 inline links still unwrap
      const essayPWithLinks = Array.from({ length: 10 }, (_, i) =>
        i < 3 ? `<p>EssayP${i} ${p30} See <a href="/ref${i}">reference ${i}</a>.</p>` : `<p>EssayP${i} ${p30}</p>`
      ).join('');
      const linkedEssayTbl = `<html><head><title>Linked Essay Layout</title></head><body><table>
        <tr><td>Head</td><td>Sub</td></tr>
        <tr><td>Aside</td><td>${essayPWithLinks}</td></tr>
      </table></body></html>`;
      const rLinkedEssay = await importWebPage(dir, 'https://example.org/linked-essay-tbl', {
        _prefetchedHtmlBuffer: Buffer.from(linkedEssayTbl, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/linked-essay-tbl',
      });
      const chLinkedEssay = JSON.parse(await fs.readFile(path.join(dir, 'books', rLinkedEssay.work.id, 'text', '001.json'), 'utf8'));
      assert.ok(!chLinkedEssay.blocks.some((b) => b.type === 'table'), '2-row layout table whose <p> essay contains 3+ links must unwrap');

      const footerLinksTbl = `<html><head><title>Footer Links Layout</title></head><body><table>
        <tr><td>Side</td><td>${essayBr}</td></tr>
        <tr><td>Note</td><td><a href="/r">Ringsurf</a> <a href="/w">Webring</a> <a href="/e">Email me</a></td></tr>
      </table></body></html>`;
      const rFooterLinks = await importWebPage(dir, 'https://example.org/footer-links-tbl', {
        _prefetchedHtmlBuffer: Buffer.from(footerLinksTbl, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/footer-links-tbl',
      });
      const chFooterLinks = JSON.parse(await fs.readFile(path.join(dir, 'books', rFooterLinks.work.id, 'text', '001.json'), 'utf8'));
      assert.ok(!chFooterLinks.blocks.some((b) => b.type === 'table'), '2-row layout table with 3 inline footer links below essay must unwrap');

      // (a6) Two-row layout tables with 3 inline links in a DIFFERENT column from the essay (side or footer) also unwrap
      const diffColLinks1 = `<html><head><title>Diff Col Footer Links</title></head><body><table>
        <tr><td>Side</td><td>${essayBr}</td></tr>
        <tr><td><a href="/r">Ringsurf</a> <a href="/w">Webring</a> <a href="/e">Email me</a></td><td>Copyright 2003</td></tr>
      </table></body></html>`;
      const rDiff1 = await importWebPage(dir, 'https://example.org/diff-col-links-1', {
        _prefetchedHtmlBuffer: Buffer.from(diffColLinks1, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/diff-col-links-1',
      });
      const chDiff1 = JSON.parse(await fs.readFile(path.join(dir, 'books', rDiff1.work.id, 'text', '001.json'), 'utf8'));
      assert.ok(!chDiff1.blocks.some((b) => b.type === 'table'), '2-row layout table with 3 inline links in bottom-left cell must unwrap');

      const diffColLinks2 = `<html><head><title>Diff Col Side Links</title></head><body><table>
        <tr><td><a href="/r">Ringsurf</a> <a href="/w">Webring</a> <a href="/e">Email me</a></td><td>${essayBr}</td></tr>
        <tr><td></td><td>Copyright 2003</td></tr>
      </table></body></html>`;
      const rDiff2 = await importWebPage(dir, 'https://example.org/diff-col-links-2', {
        _prefetchedHtmlBuffer: Buffer.from(diffColLinks2, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/diff-col-links-2',
      });
      const chDiff2 = JSON.parse(await fs.readFile(path.join(dir, 'books', rDiff2.work.id, 'text', '001.json'), 'utf8'));
      assert.ok(!chDiff2.blocks.some((b) => b.type === 'table'), '2-row layout table with 3 inline links in side column must unwrap');

      // (b) One-column table mixing loose text and a list in each cell keeps rows separated (never glued together)
      const mixColHtml = `<html><head><title>Mixed Cell Rows</title></head><body><table>
        ${Array.from({ length: 10 }, (_, i) => `<tr><td>RowLead${i} ${p30}<ul><li>Item${i}</li></ul>RowTail${i}</td></tr>`).join('')}
      </table></body></html>`;
      const rMix = await importWebPage(dir, 'https://example.org/mixed-cells', {
        _prefetchedHtmlBuffer: Buffer.from(mixColHtml, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/mixed-cells',
      });
      const chMix = JSON.parse(await fs.readFile(path.join(dir, 'books', rMix.work.id, 'text', '001.json'), 'utf8'));
      const mixJoined = chMix.blocks.map((b) => b.text || '').join('\n');
      assert.ok(!/RowTail0RowLead1/.test(mixJoined), 'Adjacent rows in mixed one-column table must not glue without separation');

      // (c) Sidebar-named layout wrapper around a plain prose div (.row.right-sidebar > .col-md-8, even with 2 long <p>s) saves cleanly,
      //     while an actual sidebar (#sidebar.widget-wrap) inside the content column is still stripped.
      const plainSidebarWrap = `<!doctype html><html><head><title>Plain Col</title></head><body>
        <div class="row right-sidebar">
          <div class="col-md-8"><p>${p30} ${p30} ${p30} ${p30} ${p30}</p><p>${p30} ${p30} ${p30} ${p30} ${p30} PLAIN_COL_SURVIVED</p></div>
          <div class="sidebar"><p>SIDEBAR_WIDGET_DROPPED</p></div>
        </div>
      </body></html>`;
      const rPlainCol = await importWebPage(dir, 'https://example.org/plain-col', {
        _prefetchedHtmlBuffer: Buffer.from(plainSidebarWrap, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/plain-col',
      });
      const chPlainCol = JSON.parse(await fs.readFile(path.join(dir, 'books', rPlainCol.work.id, 'text', '001.json'), 'utf8'));
      const txtPlainCol = chPlainCol.blocks.map((b) => b.text || '').join('\n');
      assert.ok(txtPlainCol.includes('PLAIN_COL_SURVIVED'), 'Plain .col-md-8 inside .row.right-sidebar (2 long paras) must be saved');
      assert.ok(!txtPlainCol.includes('SIDEBAR_WIDGET_DROPPED'), 'Inner .sidebar must still be stripped');

      const innerWidgetWrap = `<!doctype html><html><head><title>Inner Sidebar</title></head><body>
        <div class="content-area">
          ${repeatP(10)}
          <div id="sidebar" class="widget-wrap"><div>
            <p>SIDEBAR_JUNK_MUST_DROP ${p30} ${p30} ${p30}</p><p>${p30} ${p30}</p><p>${p30} ${p30}</p>
          </div></div>
          <div class="sidebar wrap"><div>
            <p>SIDEBAR_WRAP_JUNK_DROP ${p30} ${p30} ${p30}</p><p>${p30} ${p30}</p><p>${p30} ${p30}</p>
          </div></div>
        </div>
      </body></html>`;
      const rInnerSidebar = await importWebPage(dir, 'https://example.org/inner-sidebar', {
        _prefetchedHtmlBuffer: Buffer.from(innerWidgetWrap, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/inner-sidebar',
      });
      const chInnerSidebar = JSON.parse(await fs.readFile(path.join(dir, 'books', rInnerSidebar.work.id, 'text', '001.json'), 'utf8'));
      const txtInnerSidebar = chInnerSidebar.blocks.map((b) => b.text || '').join('\n');
      assert.ok(!txtInnerSidebar.includes('SIDEBAR_JUNK_MUST_DROP'), '#sidebar.widget-wrap inside content-area must be stripped');
      assert.ok(!txtInnerSidebar.includes('SIDEBAR_WRAP_JUNK_DROP'), '.sidebar.wrap inside content-area must be stripped');

      // (d) Declared Windows-1252 / ISO-8859-1 charset decodes accented characters accurately (even after a meta mentioning <title>),
      //     and a meta description / HTML comment / data-charset mentioning shift_jis never garbles UTF-8.
      const latin1Html = `<!doctype html><html><head><meta name="d" content="About <title> tags"><meta charset="windows-1252"><title>Caf\xE9 Essay</title></head><body><article>${repeatP(10)}<p>The caf\xE9 in Zur\xFCch served cr\xE8me br\xFBl\xE9e.</p></article></body></html>`;
      const rLatin = await importWebPage(dir, 'https://example.org/latin1', {
        _prefetchedHtmlBuffer: Buffer.from(latin1Html, 'latin1'),
        _prefetchedFinalUrl: 'https://example.org/latin1',
      });
      const chLatin = JSON.parse(await fs.readFile(path.join(dir, 'books', rLatin.work.id, 'text', '001.json'), 'utf8'));
      const txtLatin = chLatin.blocks.map((b) => b.text || '').join('\n');
      assert.ok(txtLatin.includes('café') && txtLatin.includes('crème brûlée'), `Expected windows-1252 accented text, got: ${txtLatin.slice(-120)}`);

      const fakeCharsetUtf8 = `<!doctype html><html><head>
        <!-- <meta charset="shift_jis"> -->
        <title>Why <meta charset="shift_jis"> fails</title>
        <script>const ex = '<meta charset="shift_jis">';</script>
        <meta name="description" content="Why charset=shift_jis breaks your site">
        <meta data-charset="shift_jis">
        <link rel="help" title='<meta charset="shift_jis">' href="/help">
      </head><body><article>${repeatP(10)}<p>The café served naïve readers well.</p></article></body></html>`;
      const rUtf8Safe = await importWebPage(dir, 'https://example.org/utf8-meta-mention', {
        _prefetchedHtmlBuffer: Buffer.from(fakeCharsetUtf8, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/utf8-meta-mention',
      });
      const chUtf8Safe = JSON.parse(await fs.readFile(path.join(dir, 'books', rUtf8Safe.work.id, 'text', '001.json'), 'utf8'));
      const txtUtf8Safe = chUtf8Safe.blocks.map((b) => b.text || '').join('\n');
      assert.ok(txtUtf8Safe.includes('café') && txtUtf8Safe.includes('naïve'), `Mentioning charset=shift_jis in meta description/comment/data-charset must not garble UTF-8: ${txtUtf8Safe.slice(-120)}`);

      // (e) DNS lookup obeys timeoutMs cleanly
      await assert.rejects(
        () => safeFetchUrl('https://slow-dns.example/page', {
          timeoutMs: 120,
          _testNetwork: {
            allowHosts: ['slow-dns.example'],
            dnsLookup: () => new Promise(() => {}),
          },
        }),
        /too long/i
      );

      // 17. ASP.NET <form id="aspnetForm"> and full-page <form> wrappers save cleanly while real forms stay pruned
      const aspnetHtml = `<!doctype html><html><head><title>ASP.NET Essay</title></head><body>
        <form method="post" action="./essay.aspx" id="aspnetForm">
          <input type="hidden" name="__VIEWSTATE" value="abc123" />
          <header><a href="/">Home</a> <a href="/archive">Archive</a> <input type="text" name="q" /><button>Search</button></header>
          <div class="content-column">
            <h1>Notes on Rivers</h1>
            ${repeatP(10)}
            <p>ASPNET_ARTICLE_SURVIVED</p>
          </div>
          <div class="sidebar"><p>ASPNET_SIDEBAR_DROPPED ${p30}</p></div>
          <footer><p>ASPNET_FOOTER_DROPPED Copyright 2014.</p></footer>
        </form>
      </body></html>`;
      const rAsp = await importWebPage(dir, 'https://example.org/aspnet-essay.aspx', {
        _prefetchedHtmlBuffer: Buffer.from(aspnetHtml, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/aspnet-essay.aspx',
      });
      const chAsp = JSON.parse(await fs.readFile(path.join(dir, 'books', rAsp.work.id, 'text', '001.json'), 'utf8'));
      const txtAsp = chAsp.blocks.map((b) => b.text || '').join('\n');
      assert.ok(txtAsp.includes('ASPNET_ARTICLE_SURVIVED'), 'Article inside <form id="aspnetForm"> must be saved');
      assert.ok(!txtAsp.includes('ASPNET_SIDEBAR_DROPPED'), 'Sidebar inside aspnetForm must still be stripped');
      assert.ok(!txtAsp.includes('ASPNET_FOOTER_DROPPED'), 'Footer inside aspnetForm must still be stripped');

      const aspnetDirectHtml = `<!doctype html><html><head><title>Direct Form Essay</title></head><body>
        <form id="aspnetForm" method="post">
          <input type="hidden" name="__VIEWSTATE" value="xyz" />
          ${repeatP(10)}<p>ASPNET_DIRECT_SURVIVED</p>
        </form>
      </body></html>`;
      const rAspDirect = await importWebPage(dir, 'https://example.org/aspnet-direct.aspx', {
        _prefetchedHtmlBuffer: Buffer.from(aspnetDirectHtml, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/aspnet-direct.aspx',
      });
      const chAspDirect = JSON.parse(await fs.readFile(path.join(dir, 'books', rAspDirect.work.id, 'text', '001.json'), 'utf8'));
      assert.ok(chAspDirect.blocks.map((b) => b.text || '').join('\n').includes('ASPNET_DIRECT_SURVIVED'), 'Direct paragraphs inside aspnetForm must save');

      const genericPageFormHtml = `<!doctype html><html><head><title>Generic Form Wrapper</title></head><body>
        <form method="post" action="/read"><main><article>${repeatP(10)}<p>GENERIC_FORM_SURVIVED</p></article></main></form>
      </body></html>`;
      const rGenForm = await importWebPage(dir, 'https://example.org/generic-form', {
        _prefetchedHtmlBuffer: Buffer.from(genericPageFormHtml, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/generic-form',
      });
      const chGenForm = JSON.parse(await fs.readFile(path.join(dir, 'books', rGenForm.work.id, 'text', '001.json'), 'utf8'));
      assert.ok(chGenForm.blocks.map((b) => b.text || '').join('\n').includes('GENERIC_FORM_SURVIVED'), 'Generic full-page <form> wrapping <main><article> must save');

      // Non-page forms (comment form, newsletter form, survey form, login form) must still be pruned/refused
      const embeddedFormsHtml = `<!doctype html><html><head><title>Embedded Forms</title></head><body><article>
        ${repeatP(10)}<p>STORY_CLEAN_OK</p>
        <form id="commentform">${repeatP(9)}<p>COMMENT_FORM_JUNK</p><textarea name="comment"></textarea><button>Post</button></form>
        <form class="newsletter-form">${repeatP(9)}<p>NEWSLETTER_FORM_JUNK</p><input type="email" /><button>Join</button></form>
      </article></body></html>`;
      const rEmbForm = await importWebPage(dir, 'https://example.org/embedded-forms', {
        _prefetchedHtmlBuffer: Buffer.from(embeddedFormsHtml, 'utf8'),
        _prefetchedFinalUrl: 'https://example.org/embedded-forms',
      });
      const chEmbForm = JSON.parse(await fs.readFile(path.join(dir, 'books', rEmbForm.work.id, 'text', '001.json'), 'utf8'));
      const txtEmbForm = chEmbForm.blocks.map((b) => b.text || '').join('\n');
      assert.ok(txtEmbForm.includes('STORY_CLEAN_OK'), 'Main story must survive alongside embedded forms');
      assert.ok(!txtEmbForm.includes('COMMENT_FORM_JUNK') && !txtEmbForm.includes('NEWSLETTER_FORM_JUNK'), 'Embedded comment/newsletter forms must stay pruned');

      const surveyFormHtml = `<!doctype html><html><head><title>Survey</title></head><body>
        <form action="/submit">${repeatP(9)}
          <input type="text" name="a" /><input type="text" name="b" /><input type="text" name="c" /><input type="text" name="d" />
          <select name="e"><option>One</option></select><textarea name="f"></textarea>
        </form>
      </body></html>`;
      await assert.rejects(
        () => importWebPage(dir, 'https://example.org/survey-form', {
          _prefetchedHtmlBuffer: Buffer.from(surveyFormHtml, 'utf8'),
          _prefetchedFinalUrl: 'https://example.org/survey-form',
        }),
        /readable text/i
      );

      const aspnetLoginHtml = `<!doctype html><html><head><title>Sign In</title></head><body>
        <form id="aspnetForm"><input type="hidden" name="__VIEWSTATE" value="1" /><p>Please sign in to your account.</p><input type="text" /><input type="password" /></form>
      </body></html>`;
      await assert.rejects(
        () => importWebPage(dir, 'https://example.org/aspnet-login', {
          _prefetchedHtmlBuffer: Buffer.from(aspnetLoginHtml, 'utf8'),
          _prefetchedFinalUrl: 'https://example.org/aspnet-login',
        }),
        /signing in/i
      );

      // 18. 80+ word clutter inside <article> / .post-content / <main> (non-WordPress comment threads in .post-content,
      //     80+ word sidebar widgets & author-bio boxes inside <main> or <article>) must be stripped cleanly
      const clutterCases = [
        [
          'comments-post-content-in-article',
          `<article>${repeatP(10)}<p>STORY_KEEP</p><div id="comments"><div class="post-content">${repeatP(4)}<p>CLUTTER_MUST_DROP</p></div></div></article>`,
        ],
        [
          'comments-post-content-in-post-content',
          `<div class="post-content">${repeatP(10)}<p>STORY_KEEP</p><div class="comments-section"><div class="post-content">${repeatP(4)}<p>CLUTTER_MUST_DROP</p></div></div></div>`,
        ],
        [
          'comments-post-content-sibling-in-main',
          `<main><article>${repeatP(10)}<p>STORY_KEEP</p></article><div id="comments"><div class="post-content">${repeatP(4)}<p>CLUTTER_MUST_DROP</p></div></div></main>`,
        ],
        [
          'comments-post-content-no-article-tag',
          `<main><div class="post-content">${repeatP(10)}<p>STORY_KEEP</p></div><div class="comment-thread"><div class="post-content">${repeatP(4)}<p>CLUTTER_MUST_DROP</p></div></div></main>`,
        ],
        [
          'widget-80w-in-main',
          `<main><article>${repeatP(10)}<p>STORY_KEEP</p></article><div class="widget">${repeatP(4)}<p>CLUTTER_MUST_DROP</p></div></main>`,
        ],
        [
          'sidebar-widget-post-content-in-main',
          `<main><article>${repeatP(10)}<p>STORY_KEEP</p></article><div class="sidebar-widget"><div class="post-content">${repeatP(4)}<p>CLUTTER_MUST_DROP</p></div></div></main>`,
        ],
        [
          'author-bio-in-main',
          `<main><article>${repeatP(10)}<p>STORY_KEEP</p></article><div class="author-bio">${repeatP(4)}<p>CLUTTER_MUST_DROP</p></div></main>`,
        ],
        [
          'sidebar-widget-in-article',
          `<article>${repeatP(10)}<p>STORY_KEEP</p><div class="sidebar-widget">${repeatP(4)}<p>CLUTTER_MUST_DROP</p></div></article>`,
        ],
        [
          'compound-suffix-chrome-wrappers',
          `<article>${repeatP(10)}<p>STORY_KEEP</p>
            <div class="related-posts-wrapper"><p>CLUTTER_MUST_DROP related</p></div>
            <div class="comments-area-wrapper"><p>CLUTTER_MUST_DROP comments</p></div>
            <div class="cookie-consent-banner"><p>CLUTTER_MUST_DROP consent</p></div>
            <div class="ad-slot-1"><p>CLUTTER_MUST_DROP ad</p></div>
            <div class="cookie-banner-visible"><p>CLUTTER_MUST_DROP banner</p></div>
          </article>`,
        ],
        [
          'layout-inside-main-content',
          `<div class="main-content"><div class="row right-sidebar"><div class="col-md-8">${repeatP(10)}<p>STORY_KEEP</p></div><div class="sidebar">${repeatP(4)}<p>CLUTTER_MUST_DROP</p></div></div></div>`,
        ],
      ];
      for (const [slug, bodyHtml] of clutterCases) {
        const html = `<!doctype html><html><head><title>Clutter ${slug}</title></head><body>${bodyHtml}</body></html>`;
        const r = await importWebPage(dir, `https://example.org/clutter-${slug}`, {
          _prefetchedHtmlBuffer: Buffer.from(html, 'utf8'),
          _prefetchedFinalUrl: `https://example.org/clutter-${slug}`,
        });
        const ch = JSON.parse(await fs.readFile(path.join(dir, 'books', r.work.id, 'text', '001.json'), 'utf8'));
        const txt = ch.blocks.map((b) => b.text || '').join('\n');
        assert.ok(txt.includes('STORY_KEEP'), `Clutter case ${slug} dropped main story`);
        assert.ok(!txt.includes('CLUTTER_MUST_DROP'), `Clutter case ${slug} kept 80+ word clutter`);
      }

      // 19. Page-builder widget containers (Blogger, Elementor, SiteOrigin) and state-modifier classes
      //     (e.g. comments-section-enabled) must NEVER drop or truncate the article
      const builderCases = [
        [
          'blogger-widget-blog',
          `<div class="widget Blog"><div class="post hentry"><div class="post-body entry-content">${repeatP(10)}<p>BUILDER_BODY_KEEP</p></div></div></div>`,
          ['BUILDER_BODY_KEEP'],
          [],
        ],
        [
          'elementor-standalone',
          `<div class="elementor-widget-wrap elementor-element-populated"><div class="elementor-widget-container">${repeatP(10)}<p>BUILDER_BODY_KEEP</p></div></div>`,
          ['BUILDER_BODY_KEEP'],
          [],
        ],
        [
          'elementor-in-article',
          `<article><div class="entry-content">${repeatP(6)}<p>BUILDER_LEAD_KEEP</p><div class="elementor-widget-wrap elementor-element-populated"><div class="elementor-widget-container">${repeatP(5)}<p>BUILDER_BODY_KEEP</p></div></div></div></article>`,
          ['BUILDER_LEAD_KEEP', 'BUILDER_BODY_KEEP'],
          [],
        ],
        [
          'siteorigin-in-article',
          `<article><div class="entry-content"><p>Short lead paragraph.</p><div class="so-panel widget widget_sow-editor">${repeatP(10)}<p>BUILDER_BODY_KEEP</p></div></div></article>`,
          ['BUILDER_BODY_KEEP'],
          [],
        ],
        [
          'article-with-plain-widget-body',
          `<article>${repeatP(6)}<p>BUILDER_LEAD_KEEP</p><div class="widget">${repeatP(5)}<p>BUILDER_BODY_KEEP</p></div></article>`,
          ['BUILDER_LEAD_KEEP', 'BUILDER_BODY_KEEP'],
          [],
        ],
        [
          'comments-section-enabled-wrapper',
          `<div class="post-wrapper comments-section-enabled"><div class="post-content">${repeatP(10)}<p>BUILDER_BODY_KEEP</p></div></div>`,
          ['BUILDER_BODY_KEEP'],
          [],
        ],
        [
          'blogger-vs-long-column-sidebar',
          `<div class="widget Blog"><div class="post-body entry-content">${repeatP(10)}<p>BUILDER_BODY_KEEP</p></div></div><div class="column">${repeatP(9)}<p>SIDEBAR_COLUMN_TEXT</p></div>`,
          ['BUILDER_BODY_KEEP'],
          [],
        ],
        [
          'cookie-banner-visible-wrapper-around-article',
          `<div class="cookie-banner-visible"><article><h1>Harbour Chronicle</h1>${repeatP(10)}<p>BUILDER_BODY_KEEP</p></article></div>`,
          ['BUILDER_BODY_KEEP'],
          [],
        ],
        [
          'site-header-fixed-wrapper-around-main',
          `<div class="site-header-fixed"><main><h1>Coastal Ledger</h1>${repeatP(10)}<p>BUILDER_BODY_KEEP</p></main></div>`,
          ['BUILDER_BODY_KEEP'],
          [],
        ],
        [
          'cookie-banner-visible-wrapper-around-plain-prose',
          `<div class="cookie-banner-visible"><h1>Plain Prose Story</h1>${repeatP(10)}<p>BUILDER_BODY_KEEP</p></div>`,
          ['BUILDER_BODY_KEEP'],
          [],
        ],
      ];
      for (const [slug, bodyHtml, mustKeep, mustNotOnly] of builderCases) {
        const html = `<!doctype html><html><head><title>Builder ${slug}</title></head><body class="cookie-banner-visible site-header-fixed">${bodyHtml}</body></html>`;
        const r = await importWebPage(dir, `https://example.org/builder-${slug}`, {
          _prefetchedHtmlBuffer: Buffer.from(html, 'utf8'),
          _prefetchedFinalUrl: `https://example.org/builder-${slug}`,
        });
        const ch = JSON.parse(await fs.readFile(path.join(dir, 'books', r.work.id, 'text', '001.json'), 'utf8'));
        const txt = ch.blocks.map((b) => b.text || '').join('\n');
        for (const needle of mustKeep) {
          assert.ok(txt.includes(needle), `Builder case ${slug} dropped expected text ${needle}`);
        }
        for (const forbidden of mustNotOnly) {
          assert.ok(!txt.includes(forbidden), `Builder case ${slug} picked sidebar instead of main post`);
        }
      }
    });
  } finally {
    await new Promise((resolve) => mockWeb.close(resolve));
    for (const d of cleanupDirs) {
      closeImportQueue(d);
      await fs.rm(d, { recursive: true, force: true }).catch(() => {});
    }
  }

  console.log(`passed: ${passed}, failed: ${failed}`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

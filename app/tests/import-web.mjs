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

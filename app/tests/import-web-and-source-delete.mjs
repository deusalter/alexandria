#!/usr/bin/env node
// Tests for:
// 1. Combined overall page deadline in importWebPage (caps HTML + slow image fetches cleanly and still saves prose).
// 2. Deleting a book while a client holds an open /api/works/:id/source stream succeeds without EPERM on Windows.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { importWebPage } from '../server/import/web.mjs';

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL: ${name}\n`, err?.stack || err);
  }
}

function makeEssayHtml(imagePaths) {
  const para =
    'A long maritime monograph examining harbour currents, lighthouse lenses, stone piers, tidal tables, and coastal seamanship across winter voyages along the northern archipelago.';
  const body = Array.from({ length: 12 }, (_, i) => `<p>${para} Section ${i + 1}.</p>`).join('\n');
  const imgs = imagePaths.map((p, i) => `<img src="${p}" alt="Figure ${i + 1}">`).join('\n');
  return `<!doctype html><html><head><title>Harbour Monograph</title></head><body><article><h1>Harbour Monograph</h1>${imgs}${body}</article></body></html>`;
}

async function main() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-web-srcdel-'));
  const archiveDir = path.join(tmpRoot, 'archive');
  await fs.mkdir(archiveDir, { recursive: true });

  try {
    await check('importWebPage enforces a combined overall page deadline across slow images and still saves the article', async () => {
      const slowSockets = new Set();
      let imageRequests = 0;
      const webSrv = http.createServer((req, res) => {
        if (req.url === '/essay') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(makeEssayHtml(['/img/1.png', '/img/2.png', '/img/3.png', '/img/4.png', '/img/5.png']));
          return;
        }
        if (req.url && req.url.startsWith('/img/')) {
          imageRequests++;
          slowSockets.add(req.socket);
          req.socket.once('close', () => slowSockets.delete(req.socket));
          // Intentionally stall longer than the combined deadline
          const t = setTimeout(() => {
            if (!res.writableEnded) {
              res.writeHead(200, { 'Content-Type': 'image/png' });
              res.end();
            }
          }, 15_000);
          t.unref();
          return;
        }
        res.writeHead(404);
        res.end();
      });

      await new Promise((resolve) => webSrv.listen(0, '127.0.0.1', resolve));
      const { port } = webSrv.address();
      try {
        const t0 = Date.now();
        const res = await importWebPage(archiveDir, `http://127.0.0.1:${port}/essay`, {
          totalTimeoutMs: 700,
          imageTimeoutMs: 5_000,
          _testNetwork: { allowHosts: ['127.0.0.1'] },
        });
        const elapsed = Date.now() - t0;
        assert.ok(res.work && res.work.id, 'Article prose must still save when overall image deadline expires');
        assert.ok(elapsed < 4000, `Expected combined deadline (~700 ms) to stop image loop promptly, took ${elapsed} ms`);
        assert.ok(imageRequests < 5, `Expected remaining slow images skipped after deadline, fetched ${imageRequests}`);
      } finally {
        for (const s of slowSockets) s.destroy();
        await new Promise((resolve) => webSrv.close(resolve));
      }
    });

    await check('DELETE /api/works/:id succeeds while a client holds an open stream on /api/works/:id/source', async () => {
      const srv = await startServer({ archiveDir, port: 0, host: '127.0.0.1' });
      let openReq = null;
      try {
        // Seed a work with a large ~2 MB source file so the stream stays actively open while paused
        const workId = 'w-stream-delete';
        const bookDir = path.join(archiveDir, 'books', workId);
        await fs.mkdir(path.join(bookDir, 'text'), { recursive: true });
        await fs.writeFile(
          path.join(bookDir, 'meta.json'),
          JSON.stringify({
            id: workId,
            title: 'Streamed Source Book',
            author: 'Ada Sterling',
            sourceFormat: 'txt',
            textIds: ['t-stream-delete-1'],
            startTextId: 't-stream-delete-1',
            toc: [{ label: 'Chapter 1', textId: 't-stream-delete-1', depth: 0, chars: 20 }],
          }, null, 2),
          'utf8'
        );
        await fs.writeFile(
          path.join(bookDir, 'text', '001.json'),
          JSON.stringify({ id: 't-stream-delete-1', n: 1, title: 'Chapter 1', blocks: [{ id: 't-stream-delete-1:1', n: 1, kind: 'p', text: 'Held open during delete.' }] }),
          'utf8'
        );
        await fs.writeFile(path.join(bookDir, 'source.txt'), Buffer.alloc(2 * 1024 * 1024, 0x41));

        // Open a GET /source stream and intentionally pause reading so the server keeps the ReadStream open!
        const streamOpened = await new Promise((resolve, reject) => {
          openReq = http.get(
            {
              host: '127.0.0.1',
              port: srv.port,
              path: `/api/works/${workId}/source`,
              headers: { 'X-Alexandria-Token': srv.token },
            },
            (res) => {
              assert.equal(res.statusCode, 200);
              res.pause();
              resolve(res);
            }
          );
          openReq.on('error', () => {
            // Expected when DELETE closes the active stream cleanly
          });
          setTimeout(() => reject(new Error('Timed out opening /source stream')), 5000).unref();
        });
        assert.ok(streamOpened);

        // DELETE /api/works/:id must succeed cleanly (never EPERM on Windows!)
        const delRes = await fetch(`http://127.0.0.1:${srv.port}/api/works/${workId}`, {
          method: 'DELETE',
          headers: { 'X-Alexandria-Token': srv.token },
        });
        assert.equal(delRes.status, 200, `Expected 200 on DELETE while streaming /source, got ${delRes.status}`);
        const delJson = await delRes.json();
        assert.equal(delJson.ok, true);
        assert.equal(await fs.stat(bookDir).then(() => true, () => false), false, 'Book folder must be moved to trash');
      } finally {
        if (openReq) openReq.destroy();
        await srv.close();
      }
    });
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`import-web-and-source-delete: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

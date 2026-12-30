#!/usr/bin/env node
// A note with many backlinks does not populate hidden inline backlink DOM on desktop,
// populates it on demand when revealed on narrow viewports, and large JSON responses
// compress with gzip when the client advertises Accept-Encoding: gzip.
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const srv = await startRealServer();
const browser = await launchBrowser();
const pageErrors = [];

function rawGet(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
  });
}

try {
  const notesDir = path.join(srv.archiveDir, 'memory', 'notes');
  await fs.mkdir(notesDir, { recursive: true });
  const writes = [
    fs.writeFile(path.join(notesDir, 'Hub Note.md'), '# Hub Note\n\nCentral hub with many incoming links.\n', 'utf8'),
  ];
  for (let i = 1; i <= 120; i++) {
    const num = String(i).padStart(3, '0');
    writes.push(fs.writeFile(
      path.join(notesDir, `Spoke ${num}.md`),
      `# Spoke ${num}\n\nPoints back to [[Hub Note]] with context ${num}.\n`,
      'utf8',
    ));
  }
  await Promise.all(writes);
  await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

  await runner.check('Large JSON responses compress with gzip when Accept-Encoding: gzip is sent', async () => {
    const raw = await rawGet(`${srv.baseUrl}/api/notes/file?path=${encodeURIComponent('Hub Note.md')}`, { ...srv.headers, 'Accept-Encoding': 'identity' });
    const gz = await rawGet(`${srv.baseUrl}/api/notes/file?path=${encodeURIComponent('Hub Note.md')}`, { ...srv.headers, 'Accept-Encoding': 'gzip' });
    ok(raw.status === 200 && gz.status === 200, `unexpected status ${raw.status} / ${gz.status}`);
    ok(raw.body.length >= 8192, `test payload must be >= 8 KB, got ${raw.body.length}`);
    ok(raw.headers['content-encoding'] !== 'gzip', 'identity request must not be gzipped');
    ok(gz.headers['content-encoding'] === 'gzip', `expected gzip Content-Encoding, got ${gz.headers['content-encoding']}`);
    ok(gz.body.length < raw.body.length * 0.5, `expected >50% compression, got ${gz.body.length} vs ${raw.body.length}`);
    const parsed = JSON.parse(gunzipSync(gz.body).toString('utf8'));
    ok(parsed.note?.backlinks?.length === 120, `decompressed backlinks count mismatch: ${parsed.note?.backlinks?.length}`);
  });

  await runner.check('Desktop keeps hidden .ns-backlinks empty while narrow viewport builds them on demand', async () => {
    const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, reducedMotion: 'reduce' });
    await authenticateContext(context, srv);
    const page = await context.newPage();
    page.on('pageerror', e => pageErrors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint#human-memory/n/Hub%20Note.md`, { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelectorAll('.nt-side a, .nt-side button').length > 0);
    const desktop = await page.evaluate(() => ({
      hidden: document.querySelector('.ns-backlinks')?.hidden,
      inlineChildren: document.querySelector('.ns-backlinks')?.childElementCount ?? -1,
      backCount: document.querySelector('.ns-back-count')?.textContent?.trim(),
    }));
    ok(desktop.hidden === true, 'inline backlinks stay hidden on desktop');
    ok(desktop.inlineChildren === 0, `expected 0 DOM children inside hidden .ns-backlinks on desktop, got ${desktop.inlineChildren}`);
    ok(desktop.backCount === '120 backlinks', `expected "120 backlinks", got "${desktop.backCount}"`);

    // Narrow viewport where margin collapses: clicking the backlinks button builds them lazily.
    await page.setViewportSize({ width: 820, height: 800 });
    await page.waitForFunction(() => !document.querySelector('.nt-side')?.offsetWidth);
    await page.locator('.ns-back-count').click();
    await page.waitForFunction(() => {
      const el = document.querySelector('.ns-backlinks');
      return el && !el.hidden && el.querySelectorAll('a').length === 120;
    });
    await context.close();
  });

  await runner.check('No uncaught page errors', () => ok(!pageErrors.length, pageErrors.join('; ')));
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);

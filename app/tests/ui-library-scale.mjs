#!/usr/bin/env node
// Large library shelves: gzipped /api/corpus.json, lazy near-viewport row rendering,
// and clean Order / Which books / Find transitions across Proof, Mordant, and Legenda.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { equal, ok } from './helpers/bare.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-lib-scale-'));
const COUNT = 360;
const errors = [];

const WORDS = ['Salt', 'Harbor', 'Lantern', 'Glass', 'Meridian', 'Winter', 'Orchard', 'Atlas', 'Chronicle', 'Shore', 'Bridge', 'Letter', 'Garden', 'Compass', 'Cinder', 'Ferry', 'Loom', 'Quarry', 'Tide', 'Vesper', 'Meadow', 'Spindle', 'Trellis', 'Almanac', 'Belfry', 'Cairn'];
const AUTHORS = ['Ada Wick', 'Bramwell Holt', 'Clara Vance', 'Dorian Finch', 'Elena Rostova', 'Felix Thorne', 'Giselle Moreau', 'Henrik Lind', 'Iris Castell', 'Jonas Meyer', 'Klara Novak', 'Lukas Weber', 'Maren Solberg', 'Nadia Haddad', 'Owen Pritchard', 'Petra Koval', 'Quentin Brooks', 'Rosa Delgado', 'Soren Dalgaard', 'Tessa Gallagher', 'Ulrich Brandt', 'Vera Lindholm', 'Walter Osei', 'Xenia Popova', 'Yusuf Mansour', 'Zora Hale'];
const KINDS = ['novel', 'essays', 'poetry', 'philosophy', 'natural history', 'travel'];

for (let i = 0; i < COUNT; i++) {
  const id = `w-${String(i + 1).padStart(4, '0')}`;
  const bdir = path.join(dir, 'books', id);
  const tdir = path.join(bdir, 'text');
  fs.mkdirSync(tdir, { recursive: true });
  const title = i === COUNT - 1
    ? 'Zirconia of the Far Shoal'
    : `${WORDS[i % WORDS.length]} of ${WORDS[(i * 7 + 3) % WORDS.length]} ${i + 1}`;
  const author = AUTHORS[i % AUTHORS.length];
  const chId = `t-${id}-01`;
  fs.writeFileSync(path.join(bdir, 'meta.json'), JSON.stringify({
    id,
    title,
    author,
    authorSort: author.split(' ').reverse().join(', '),
    year: 1700 + ((i * 19) % 320),
    kind: KINDS[i % KINDS.length],
    status: i < 8 ? 'reading' : i < 20 ? 'read' : 'unread',
    progress: i < 8 ? +(0.15 + i * 0.08).toFixed(2) : i < 20 ? 1 : 0,
    acquired: `2025-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`,
    lastOpened: i < 20 ? `2026-06-${String(1 + (i % 28)).padStart(2, '0')}T10:00:00Z` : null,
    heightMm: 190 + ((i * 13) % 60),
    spineMm: 16 + ((i * 9) % 32),
    startTextId: chId,
    toc: [{ textId: chId, title: 'Chapter I', chars: 80 }],
  }));
  fs.writeFileSync(path.join(tdir, '001.json'), JSON.stringify({
    id: chId,
    workId: id,
    title: 'Chapter I',
    blocks: [{ type: 'para', text: `Opening line of ${title}.` }],
  }));
}

function rawGet(port, urlPath, headers) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: urlPath, method: 'GET', headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

let srv = null, browser = null, context = null;
try {
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });

  await runner.check('/api/corpus.json compresses with gzip when requested and stays plain otherwise', async () => {
    const plain = await rawGet(srv.port, '/api/corpus.json', { ...srv.headers, 'Accept-Encoding': 'identity' });
    const gz = await rawGet(srv.port, '/api/corpus.json', { ...srv.headers, 'Accept-Encoding': 'gzip' });
    equal(plain.status, 200, 'plain status');
    equal(gz.status, 200, 'gzip status');
    ok(!plain.headers['content-encoding'], 'plain has no content-encoding');
    equal(gz.headers['content-encoding'], 'gzip', 'gzip header');
    ok(gz.body.length < plain.body.length * 0.4, `gzip (${gz.body.length}) much smaller than plain (${plain.body.length})`);
    const plainData = JSON.parse(plain.body.toString('utf8'));
    const gzData = JSON.parse(zlib.gunzipSync(gz.body).toString('utf8'));
    equal(plainData.works.length, COUNT, 'all works present');
    equal(gzData.works.length, COUNT, 'gzip works match');
  });

  browser = await launchBrowser();
  context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(context, srv);

  for (const theme of ['proof', 'mordant', 'legenda']) {
    await runner.check(`${theme}: large shelf renders lazily and keeps the chosen book in view across Order, Filter and Find`, async () => {
      const page = await context.newPage();
      page.setDefaultTimeout(20000);
      page.on('pageerror', (e) => errors.push(`${theme}: ${e.message}`));
      try {
        await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=night&nohint#library`, { timeout: 45000 });
        await page.waitForSelector('.page.library .shelf [id^="book-"]');
        await page.waitForFunction(() => document.querySelectorAll('.m-row, .st-row').length > 4);

        const initial = await page.evaluate(() => ({
          rows: document.querySelectorAll('.m-row, .st-row').length,
          drawn: document.querySelectorAll('.page.library .shelf [id^="book-"]').length,
          selected: document.querySelector('.page.library .shelf [aria-selected="true"]')?.id || null,
        }));
        ok(initial.drawn > 0 && initial.drawn < COUNT, `${theme}: expected lazy rendering (< ${COUNT}), drew ${initial.drawn}`);
        equal(initial.selected, null, `${theme}: Library opens with nothing chosen`);

        // Choose a book on first press, then switch Order -> Title: chosen book stays rendered and within the visible shelf viewport
        await page.locator('.page.library .shelf [id^="book-"]').first().click();
        await page.waitForSelector('.page.library .shelf [aria-selected="true"]');
        await page.click('[data-lib-sort="title"]');
        await page.waitForSelector('.page.library .shelf [aria-selected="true"]');
        const afterTitle = await page.evaluate(() => {
          const shelf = document.querySelector('.page.library .shelf');
          const sel = shelf?.querySelector('[aria-selected="true"]');
          if (!shelf || !sel) return null;
          const sr = shelf.getBoundingClientRect(), br = sel.getBoundingClientRect();
          return {
            id: sel.id,
            drawn: shelf.querySelectorAll('[id^="book-"]').length,
            inView: br.bottom > sr.top && br.top < sr.bottom,
          };
        });
        ok(afterTitle && afterTitle.inView, `${theme}: chosen book stays in view after Order -> Title: ${JSON.stringify(afterTitle)}`);
        ok(afterTitle.drawn < COUNT, `${theme}: stays lazy after Order -> Title (${afterTitle.drawn})`);

        // Filter -> Being read -> All books
        await page.click('[data-lib-show="reading"]');
        await page.waitForFunction(() => document.querySelectorAll('.page.library .shelf [id^="book-"]').length === 8);
        await page.click('[data-lib-show="all"]');
        await page.waitForFunction(() => document.querySelectorAll('.m-row, .st-row').length > 4);

        // Find a distant book at the very end of Title order ("Zirconia")
        await page.fill('.lib-find input', 'Zirconia');
        await page.waitForFunction(() => document.querySelector('.page.library .shelf [aria-selected="true"]')?.id === 'book-w-0360');
        const found = await page.evaluate(() => {
          const shelf = document.querySelector('.page.library .shelf');
          const sel = document.getElementById('book-w-0360');
          if (!shelf || !sel) return null;
          const sr = shelf.getBoundingClientRect(), br = sel.getBoundingClientRect();
          return { inView: br.bottom > sr.top && br.top < sr.bottom, scrollTop: shelf.scrollTop };
        });
        ok(found && found.inView && found.scrollTop > 0, `${theme}: Find jumped to distant match: ${JSON.stringify(found)}`);
      } finally {
        await page.close();
      }
    });
  }

  await runner.check('no page errors across themes', () => {
    equal(errors.length, 0, errors.join('; '));
  });
} finally {
  if (context) await context.close().catch(() => {});
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(false).catch(() => {});
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);

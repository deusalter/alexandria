#!/usr/bin/env node
// UI test: Planet and Cloisonné on a one-year archive, a thirty-year archive, and a faked January 2027 clock.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { importEpubBuffer } from '../server/epub.mjs';
import { createMemoryEntry } from '../server/writes.mjs';
import { startServer } from '../server/index.mjs';
import { createSampleEpub, launchBrowser, createRunner } from './ui-harness.mjs';

const PATIENCE = process.env.CI ? 40000 : 20000;
const SIZE = { width: 640, height: 480 };
const NOW_YEAR = new Date().getFullYear();

const runner = createRunner();
let browser = null;
const cleanups = [];

async function makeArchive(name, years) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `alex-years-${name}-`));
  cleanups.push(() => fs.rm(dir, { recursive: true, force: true }).catch(() => {}));
  await ensureArchiveLayout(dir);
  const firstYear = years[0];
  const epub = createSampleEpub({
    title: `Notes from ${firstYear}`,
    author: 'Test Author',
    year: String(firstYear),
  });
  await importEpubBuffer(dir, epub, `notes-${firstYear}.epub`);
  for (let i = 0; i < years.length; i++) {
    const y = years[i];
    await createMemoryEntry(dir, {
      title: `Entry for ${y}`,
      date: `${y}-05-${String((i % 20) + 1).padStart(2, '0')}`,
      body: `A short real memory recorded in ${y} about benchmarks and soundings.`,
    });
  }
  const srv = await startServer({ archiveDir: dir, port: 0 });
  cleanups.push(() => srv.close().catch(() => {}));
  return { ...srv, baseUrl: `http://${srv.host}:${srv.port}` };
}

async function openGraph(baseUrl, graph, { fakeIso = null } = {}) {
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (fakeIso) {
    await page.addInitScript((iso) => {
      const fixed = new Date(iso).valueOf();
      const RealDate = Date;
      class FakeDate extends RealDate {
        constructor(...args) { super(...(args.length ? args : [fixed])); }
        static now() { return fixed; }
      }
      FakeDate.UTC = RealDate.UTC;
      FakeDate.parse = RealDate.parse;
      window.Date = FakeDate;
    }, fakeIso);
  }
  await page.goto(`${baseUrl}/ui/graphs/${graph}/index.html?calm=0.2&intro=0`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window.graph && typeof window.graph.direct === 'function'), null, { timeout: PATIENCE, polling: 80 });
  return { page, context, errors };
}

try {
  browser = await launchBrowser();
  const oneYearSrv = await makeArchive('one', [NOW_YEAR, NOW_YEAR]);
  const thirtyYearSrv = await makeArchive('thirty', [NOW_YEAR - 29, NOW_YEAR - 15, NOW_YEAR]);

  await runner.check('Planet on a one-year archive hides the year column and refuses a years directive', async () => {
    const { page, context, errors } = await openGraph(oneYearSrv.baseUrl, 'planet');
    try {
      const colHidden = await page.evaluate(() => document.getElementById('column').hidden);
      assert.equal(colHidden, true, 'expected #column to be hidden on a one-year archive');
      const res = await page.evaluate(() => window.graph.direct([
        { agent: 'claude-code', verb: 'years', params: { from: 2020, to: 2026, over: 0 }, reason: 'Show years.' },
      ]));
      assert.equal(res.length, 1);
      assert.equal(res[0].ok, false, 'expected years directive to be refused on a one-year archive');
      assert.ok(String(res[0].why || '').includes(String(NOW_YEAR)), `expected refusal to explain why: ${res[0].why}`);
      assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    } finally {
      await context.close();
    }
  });

  await runner.check('Cloisonne on a one-year archive hides the year scale and refuses a time directive', async () => {
    const { page, context, errors } = await openGraph(oneYearSrv.baseUrl, 'cloisonne');
    try {
      const scrubHidden = await page.evaluate(() => document.getElementById('scrub').hidden);
      assert.equal(scrubHidden, true, 'expected #scrub to be hidden on a one-year archive');
      const res = await page.evaluate(() => window.graph.direct([
        { agent: 'claude-code', verb: 'time', target: null, params: { year: 2026 }, reason: 'Pin year.' },
      ]));
      assert.equal(res.length, 1);
      assert.equal(res[0].result, 'refused', `expected time directive to be refused on a one-year archive: ${JSON.stringify(res)}`);
      assert.ok(String(res[0].said || '').includes(String(NOW_YEAR)), `expected refusal to explain why: ${res[0].said}`);
      assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    } finally {
      await context.close();
    }
  });

  await runner.check('Planet on a thirty-year archive groups into at most sixteen bands and accepts years', async () => {
    const { page, context, errors } = await openGraph(thirtyYearSrv.baseUrl, 'planet');
    try {
      const info = await page.evaluate(() => {
        const col = document.getElementById('column');
        const bands = col.querySelectorAll('.band').length;
        const ends = [...col.querySelectorAll('.yl.end')].map((el) => el.textContent.trim());
        return { hidden: col.hidden, bands, ends };
      });
      assert.equal(info.hidden, false, 'expected #column visible on a thirty-year archive');
      assert.ok(info.bands >= 2 && info.bands <= 16, `expected 2..16 bands, got ${info.bands}`);
      assert.deepEqual(info.ends, [String(NOW_YEAR - 29), String(NOW_YEAR)]);
      const res = await page.evaluate((y0) => window.graph.direct([
        { agent: 'claude-code', verb: 'years', params: { from: y0, to: y0 + 15, over: 0 }, reason: 'Midpoint.' },
      ]), NOW_YEAR - 29);
      assert.equal(res[0].ok, true, `expected years directive to succeed: ${JSON.stringify(res)}`);
      assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    } finally {
      await context.close();
    }
  });

  await runner.check('Cloisonne on a thirty-year archive shows the archive span and accepts time', async () => {
    const { page, context, errors } = await openGraph(thirtyYearSrv.baseUrl, 'cloisonne');
    try {
      const info = await page.evaluate(() => ({
        hidden: document.getElementById('scrub').hidden,
        from: document.querySelector('#scrub .from').textContent.trim(),
        to: document.querySelector('#scrub .to').textContent.trim(),
      }));
      assert.equal(info.hidden, false, 'expected #scrub visible on a thirty-year archive');
      assert.equal(info.from, String(NOW_YEAR - 29));
      assert.equal(info.to, String(NOW_YEAR));
      const res = await page.evaluate((y0) => window.graph.direct([
        { agent: 'claude-code', verb: 'time', target: null, params: { year: y0 + 10 }, reason: 'Ten years in.' },
      ]), NOW_YEAR - 29);
      assert.equal(res[0].result, 'done', `expected time directive to succeed: ${JSON.stringify(res)}`);
      assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    } finally {
      await context.close();
    }
  });

  await runner.check('Faked January 2027 clock extends the scale to 2027 without code changes', async () => {
    const futureYear = Math.max(2027, NOW_YEAR + 1);
    const { page, context, errors } = await openGraph(oneYearSrv.baseUrl, 'cloisonne', { fakeIso: `${futureYear}-01-15T12:00:00Z` });
    try {
      const info = await page.evaluate(() => ({
        hidden: document.getElementById('scrub').hidden,
        from: document.querySelector('#scrub .from').textContent.trim(),
        to: document.querySelector('#scrub .to').textContent.trim(),
      }));
      assert.equal(info.hidden, false, 'expected #scrub visible once clock moves into next year');
      assert.equal(info.from, String(NOW_YEAR));
      assert.equal(info.to, String(futureYear));
      const res = await page.evaluate((yr) => window.graph.direct([
        { agent: 'claude-code', verb: 'time', target: null, params: { year: yr }, reason: 'Reveal future year.' },
      ]), futureYear);
      assert.equal(res[0].result, 'done', `expected time directive for ${futureYear} to succeed: ${JSON.stringify(res)}`);
      assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    } finally {
      await context.close();
    }
  });
} finally {
  if (browser) await browser.close();
  for (const fn of cleanups.reverse()) await fn();
}

process.exit(runner.finish() ? 1 : 0);

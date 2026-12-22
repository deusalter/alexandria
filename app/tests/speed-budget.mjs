#!/usr/bin/env node
// Count-based speed regression guard for `npm test`.
// Asserts deterministic counts (requests, payload bytes, DOM nodes, rAF ticks) rather than
// wall-clock seconds so an overloaded machine or CI runner never flakes on it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const tmpArchive = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-speed-guard-'));
let srv = null;
let browser = null;

try {
  await generateSyntheticArchive({
    archiveDir: tmpArchive,
    books: 20,
    chapters: 4,
    notes: 30,
    manuscripts: 2,
    memories: 6,
    seed: 7,
    force: true,
  });

  srv = await startRealServer({ archiveDir: tmpArchive, keepArchive: true });
  browser = await launchBrowser();

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();

  const requests = [];
  const responses = [];
  page.on('request', (req) => {
    const url = req.url();
    if (url.startsWith(srv.baseUrl)) requests.push(url.slice(srv.baseUrl.length));
  });
  page.on('response', (res) => {
    const url = res.url();
    if (url.startsWith(srv.baseUrl)) {
      responses.push({
        path: url.slice(srv.baseUrl.length).split('?')[0],
        bytes: Number(res.headers()['content-length'] || 0),
        enc: res.headers()['content-encoding'] || '',
      });
    }
  });

  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&fresh=1#library`, { waitUntil: 'load' });
  await page.waitForFunction(() => Boolean(document.querySelector('.page.library .lib-title')?.textContent?.trim()), null, {
    timeout: 15000,
  });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

  await runner.check('lean startup loads zero chapter blocks, zero graph, bounded requests and DOM nodes', async () => {
    const startup = await page.evaluate(() => ({
      works: window.ALEXANDRIA.works.length,
      blocksLoaded: window.ALEXANDRIA.texts.filter((t) => Array.isArray(t.blocks) && t.blocks.length > 0).length,
      graphOnDemand: Boolean(window.ALEXANDRIA.meta && window.ALEXANDRIA.meta.graphOnDemand),
      domNodes: document.getElementsByTagName('*').length,
    }));
    assert.equal(startup.works, 20);
    assert.equal(startup.blocksLoaded, 0, 'lean startup must not embed chapter blocks');
    assert.equal(startup.graphOnDemand, true, 'lean startup must defer graph construction');
    assert.ok(startup.domNodes < 1500, `Library DOM bloated: ${startup.domNodes} nodes (limit 1500)`);
    // Master currently makes ~180 requests on a 20-book archive before lazy startup lands (#173).
    assert.ok(requests.length <= 200, `Open made ${requests.length} requests (limit 200)`);

    const textFetches = requests.filter((r) => r.startsWith('/api/texts/') || /^\/api\/works\/[^/]+\/texts/.test(r));
    assert.equal(textFetches.length, 0, `Open unexpectedly fetched chapters: ${textFetches.join(', ')}`);

    const corpusRes = responses.find((r) => r.path === '/api/corpus.js');
    assert.ok(corpusRes, 'expected /api/corpus.js response');
    assert.ok(corpusRes.bytes < 120 * 1024, `lean corpus.js grew to ${Math.round(corpusRes.bytes / 1024)} KB (limit 120 KB)`);
  });

  await runner.check('next chapter uses prefetched cache with zero blocking chapter fetches and bounded DOM', async () => {
    const work = await page.evaluate(() => window.ALEXANDRIA.works[0].id);
    const chaptersRes = await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(work)}/texts`, { headers: srv.headers });
    const { texts } = await chaptersRes.json();
    assert.ok(texts.length >= 2, 'need at least 2 chapters');

    const beforeOpen = requests.length;
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&fresh=1#reader/${encodeURIComponent(texts[0].id)}`, {
      waitUntil: 'load',
    });
    await page.waitForSelector('.book .blk, .page.reader .blk', { timeout: 15000 });
    await page.waitForFunction((id) => Boolean(window.ALEXANDRIA.isTextLoaded(id)), texts[1].id, {
      timeout: 6000,
      polling: 20,
    });

    const openChapterFetches = requests.slice(beforeOpen).filter((r) => r.startsWith('/api/texts'));
    assert.ok(openChapterFetches.length <= 4, `Opening one chapter fetched ${openChapterFetches.length} chapter endpoints (limit 4)`);

    const beforeNext = requests.length;
    const nextBtn = page.locator('.live-chap-nav button', { hasText: 'Next' });
    if ((await nextBtn.count()) > 0) {
      await nextBtn.click();
    } else {
      await page.keyboard.press(']');
    }
    await page.waitForFunction(
      (id) =>
        (window.AX && window.AX.state && ((window.AX.state.page && window.AX.state.page.id === id) || (window.AX.state.route && window.AX.state.route.arg === id))) &&
        Boolean(document.querySelector(`.book[data-text="${id}"] .blk, .page.reader .blk`)),
      texts[1].id,
      { timeout: 6000 }
    );
    const directFetchOfNext = requests
      .slice(beforeNext)
      .filter((r) => r.startsWith(`/api/texts/${encodeURIComponent(texts[1].id)}`));
    assert.equal(directFetchOfNext.length, 0, 'Next chapter should already be prefetched');

    const readerNodes = await page.evaluate(() => document.getElementsByTagName('*').length);
    assert.ok(readerNodes < 2000, `Reader DOM bloated: ${readerNodes} nodes (limit 2000)`);
  });

  await runner.check('switching places never refetches corpus.js and does not leak DOM nodes', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&fresh=1#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library', { timeout: 15000 });
    const baseNodes = await page.evaluate(() => document.getElementsByTagName('*').length);
    const beforeNav = requests.length;

    const places = ['reader', 'studio', 'human-memory', 'agent-memory', 'discovery', 'library'];
    for (let cycle = 0; cycle < 3; cycle++) {
      for (const surface of places) {
        await page.locator(`#places a[href="#${surface}"]`).click();
        await page.waitForFunction(
          (s) => document.documentElement.dataset.surface === s && Boolean(document.querySelector('#main .page')),
          surface,
          { timeout: 8000 }
        );
        const nodes = await page.evaluate(() => document.getElementsByTagName('*').length);
        assert.ok(nodes < 2500, `Place #${surface} DOM bloated: ${nodes} nodes (limit 2500)`);
      }
    }

    const corpusReloads = requests.slice(beforeNav).filter((r) => r.startsWith('/api/corpus.js'));
    assert.equal(corpusReloads.length, 0, `Place switching refetched corpus.js ${corpusReloads.length} times`);

    const endNodes = await page.evaluate(() => document.getElementsByTagName('*').length);
    assert.ok(
      endNodes <= Math.ceil(baseNodes * 1.25) + 40,
      `DOM grew across 3 navigation cycles: ${baseNodes} -> ${endNodes} nodes`
    );
  });

  await runner.check('search sends one query per typed term and renders bounded initial hits', async () => {
    const beforeSearch = requests.length;
    await page.click('#to-search');
    await page.waitForSelector('#finder input[role="combobox"]', { timeout: 5000 });
    await page.fill('#finder input[role="combobox"]', 'the');
    await page.waitForSelector('#finder .fi-list[aria-busy=false]', { timeout: 8000 });

    const searchReqs = requests.slice(beforeSearch).filter((r) => r.startsWith('/api/search?'));
    const textReqs = requests.slice(beforeSearch).filter((r) => r.startsWith('/api/texts?'));
    assert.ok(searchReqs.length <= 1, `Expected at most 1 /api/search call, got ${searchReqs.length}`);
    assert.ok(textReqs.length <= 1, `Expected at most 1 /api/texts?q= call, got ${textReqs.length}`);

    const hitNodes = await page.locator('#finder .fi-hit').count();
    assert.ok(hitNodes <= 100, `Search rendered ${hitNodes} hit nodes at once (limit 100)`);
    await page.keyboard.press('Escape');
  });

  await runner.check('idle Library schedules zero requestAnimationFrame ticks and zero background API polls', async () => {
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await page.waitForTimeout(300);
    const beforeIdle = requests.length;
    const rafCount = await page.evaluate(
      () =>
        new Promise((resolve) => {
          let count = 0;
          const orig = window.requestAnimationFrame;
          window.requestAnimationFrame = function (cb) {
            count++;
            return orig.call(window, cb);
          };
          setTimeout(() => {
            window.requestAnimationFrame = orig;
            resolve(count);
          }, 1500);
        })
    );
    const idleReqs = requests.slice(beforeIdle).filter((r) => r.startsWith('/api/') && !r.startsWith('/api/state'));
    assert.equal(rafCount, 0, `Idle Library ran ${rafCount} rAF callbacks in 1.5 s`);
    assert.equal(idleReqs.length, 0, `Idle Library polled API: ${idleReqs.join(', ')}`);
  });

  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(false);
  fs.rmSync(tmpArchive, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);

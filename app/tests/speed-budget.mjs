#!/usr/bin/env node
// Count- and script-budget speed regression guard for `npm test`.
// Asserts deterministic counts (requests, uncompressed payload bytes, DOM nodes, rAF ticks)
// and renderer-only JS execution budgets (CDP ScriptDuration) so a busy computer or CI runner
// stays green while real regressions fail immediately.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { startRealServer, launchBrowser, authenticateContext, createRunner, nav } from './ui-harness.mjs';

const runner = createRunner();
const tmpArchive = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-speed-guard-'));
let srv = null;
let browser = null;

const median = (vals) => {
  const s = [...vals].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

try {
  await generateSyntheticArchive({
    archiveDir: tmpArchive,
    books: 20,
    chapters: 8,
    notes: 30,
    manuscripts: 2,
    memories: 6,
    seed: 7,
    force: true,
  });

  srv = await startRealServer({ archiveDir: tmpArchive, keepArchive: true });
  // A new archive is indexed as the server starts, and an open page is then told that every book has changed, reads
  // everything again and asks for the open chapter a second time. That happens at an archive's first start only. What
  // is measured here is every other start, so the indexing is let finish first.
  for (const end = Date.now() + 60000; (await (await fetch(`${srv.baseUrl}/api/health`, { headers: srv.headers })).json()).indexing;) {
    assert.ok(Date.now() < end, 'the new archive was still being indexed after a minute');
    await new Promise((r) => setTimeout(r, 100));
  }
  browser = await launchBrowser();

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);

  const requests = [], kept = new Set();
  let corpusBytes = 0;
  const bodyReads = [];
  const attachPage = async (p, { trackCorpus = false } = {}) => {
    const cdp = await ctx.newCDPSession(p);
    await cdp.send('Performance.enable');
    const getScriptMs = async () => {
      const { metrics } = await cdp.send('Performance.getMetrics');
      return (metrics.find((m) => m.name === 'ScriptDuration')?.value || 0) * 1000;
    };
    p.on('request', (req) => {
      const url = req.url();
      if (!url.startsWith(srv.baseUrl)) return;
      requests.push(url.slice(srv.baseUrl.length));
      if (req.method() === 'PUT') kept.add(url.slice(srv.baseUrl.length));
    });
    if (trackCorpus) {
      p.on('response', (res) => {
        const url = res.url();
        if (url.startsWith(srv.baseUrl) && url.slice(srv.baseUrl.length).split('?')[0] === '/api/corpus.js') {
          bodyReads.push(
            res
              .body()
              .then((buf) => {
                corpusBytes = buf.length;
              })
              .catch(() => {})
          );
        }
      });
    }
    return { getScriptMs };
  };

  // Only what opening needs is counted. Keep the no-op requestIdleCallback on its own page so
  // later checks (such as Reader neighbour prefetch) run with real idle callbacks.
  const leanPage = await ctx.newPage();
  const { getScriptMs: getLeanScriptMs } = await attachPage(leanPage, { trackCorpus: true });
  await leanPage.addInitScript(() => { window.requestIdleCallback = () => 0; });

  const openScriptBefore = await getLeanScriptMs();
  await leanPage.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&fresh=1#library`, { waitUntil: 'load' });
  await leanPage.waitForFunction(() => document.querySelectorAll('.page.library .shelf [role=option]').length > 0, null, {
    timeout: 15000,
  });
  await leanPage.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await Promise.all(bodyReads);
  const openScriptMs = (await getLeanScriptMs()) - openScriptBefore;

  await runner.check('lean startup loads zero chapter blocks, zero graph, bounded requests, payload, DOM, and script work', async () => {
    const startup = await leanPage.evaluate(() => ({
      works: window.ALEXANDRIA.works.length,
      blocksLoaded: window.ALEXANDRIA.texts.filter((t) => Array.isArray(t.blocks) && t.blocks.length > 0).length,
      graphOnDemand: Boolean(window.ALEXANDRIA.meta && window.ALEXANDRIA.meta.graphOnDemand),
      domNodes: document.getElementsByTagName('*').length,
    }));
    assert.equal(startup.works, 20);
    assert.equal(startup.blocksLoaded, 0, 'lean startup must not embed chapter blocks');
    assert.equal(startup.graphOnDemand, true, 'lean startup must defer graph construction');
    assert.ok(startup.domNodes < 500, `Library DOM bloated: ${startup.domNodes} nodes (limit 500)`);
    // Lazy startup (ui/js/loader.js): the shell, the worn theme and the opening screen, and every theme's small script.
    // 141 on GitHub (some of the start’s own questions of the server are counted there; the last to come is what draws the name of what you rest on, from the first moment on): the limit is that plus two, and later the leaf beside the shelf and the rules and skills Ask offers. A new file that comes with the start counts; fetch it where it is used.
    // What you open now and then comes when you first do.
    const early = requests.filter((r) => /\/(studio\/(people|days|versions|second|openings)|reader\/(lines|word)|desk\/(press|bringin)|themes\/\w+\/(strand|nothing|month|opening)|themes\/(legenda\/skins|habitus\/specimens|habitus\/drawing|mordant\/vine)|js\/(caret|opening|nothing|month|whole|mind\/(cast|face|prints|desk|join)))\.js|\/css\/(people|filing)\.css/.test(r));
    assert.deepEqual(early, [], 'fetched before anybody opened it');
    assert.deepEqual(requests.filter(r => /\/(css\/details\.css|js\/book-pages-browser\.js|js\/places\/(classics|details|book-draw|book-pages-count)\.js)/.test(r)), [],
      'the ordinary shelf fetched another Library page before opening it');
    // What is kept of where you are is sent a moment later, before the count or after it: it is not counted.
    const asked = requests.filter((r) => !kept.has(r));
    // Every screen needs js/fullscreen.js to follow the desktop window.
    assert.ok(asked.length <= 152, `Open made ${asked.length} requests (limit 152): ${asked.map((r) => r.split('?')[0]).join(' ')}`);
    assert.ok(openScriptMs < 3500, `Open ran ${Math.round(openScriptMs)} ms of renderer script work (limit 3500 ms)`);

    const textFetches = requests.filter((r) => r.startsWith('/api/texts/') || /^\/api\/works\/[^/]+\/texts/.test(r));
    assert.equal(textFetches.length, 0, `Open unexpectedly fetched chapters: ${textFetches.join(', ')}`);

    assert.ok(corpusBytes > 0, 'expected non-empty /api/corpus.js response');
    assert.ok(
      corpusBytes < 220 * 1024,
      `lean corpus.js grew to ${Math.round(corpusBytes / 1024)} KB uncompressed (limit 220 KB)`
    );
  });

  const firstWorkId = await leanPage.evaluate(() => window.ALEXANDRIA.works[0].id);
  // Warm Reader scripts into the browser context cache before closing the lean-start page.
  await leanPage.evaluate(() => import('/ui/js/loader.js').then((m) => m.fetchScreen('reader')));
  await leanPage.close();

  const page = await ctx.newPage();
  const { getScriptMs } = await attachPage(page);

  await runner.check('next chapter prefetches neighbours and turns without blocking chapter fetches', async () => {
    const chaptersRes = await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(firstWorkId)}/texts`, { headers: srv.headers });
    const { texts } = await chaptersRes.json();
    assert.ok(texts.length >= 4, 'need at least 4 chapters');

    // Open a middle chapter (chapter 2 of 8) so both neighbour prefetch (/api/texts?ids=)
    // and bounded chapter fetching (<= 4 of 8 chapters) are genuinely exercised.
    const beforeOpen = requests.length;
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&fresh=1#reader/${encodeURIComponent(texts[1].id)}`, {
      waitUntil: 'load',
    });
    await page.waitForSelector('.book .blk, .page.reader .blk', { timeout: 15000 });
    await page.waitForFunction(
      ([prevId, nextId]) => Boolean(window.ALEXANDRIA.isTextLoaded(prevId) && window.ALEXANDRIA.isTextLoaded(nextId)),
      [texts[0].id, texts[2].id],
      { timeout: 6000, polling: 20 }
    );

    const openReqs = requests.slice(beforeOpen);
    const openChapterFetches = openReqs.filter((r) => r.startsWith('/api/texts'));
    assert.ok(
      openChapterFetches.length <= 4,
      `Opening 1 chapter of an 8-chapter book made ${openChapterFetches.length} chapter fetches (limit 4): ${openChapterFetches.join(' ')}`
    );
    const fetchedChapterIds = new Set();
    for (const req of openChapterFetches) {
      const u = new URL(srv.baseUrl + req);
      if (u.pathname === '/api/texts') {
        for (const id of (u.searchParams.get('ids') || '').split(',').filter(Boolean)) fetchedChapterIds.add(id);
      } else if (u.pathname.startsWith('/api/texts/')) {
        fetchedChapterIds.add(decodeURIComponent(u.pathname.slice('/api/texts/'.length)));
      }
    }
    assert.ok(
      fetchedChapterIds.size <= 3,
      `Opening 1 chapter of an 8-chapter book fetched ${fetchedChapterIds.size} distinct chapters (limit 3): ${[...fetchedChapterIds].join(', ')}`
    );
    const prefetchCalls = openReqs.filter((r) => r.startsWith('/api/texts?ids='));
    assert.ok(
      prefetchCalls.length >= 1,
      `Expected neighbour prefetch (/api/texts?ids=) when opening a middle chapter; saw: ${openChapterFetches.join(', ')}`
    );

    const turnTo = async (targetId, nextPrefetchId) => {
      const beforeTurn = requests.length;
      await page.keyboard.press(']');
      await page.waitForFunction(
        (id) =>
          Boolean(
            window.AX &&
              window.AX.state &&
              ((window.AX.state.page && window.AX.state.page.id === id) ||
                (window.AX.state.route && window.AX.state.route.arg === id))
          ) && Boolean(document.querySelector(`.book[data-text="${id}"] .blk, .page.reader .blk`)),
        targetId,
        { timeout: 6000 }
      );
      const directFetch = requests
        .slice(beforeTurn)
        .filter((r) => r.startsWith(`/api/texts/${encodeURIComponent(targetId)}`));
      assert.equal(directFetch.length, 0, `Chapter ${targetId} should already be prefetched before turning to it`);
      if (nextPrefetchId) {
        await page.waitForFunction((id) => Boolean(window.ALEXANDRIA.isTextLoaded(id)), nextPrefetchId, {
          timeout: 6000,
          polling: 20,
        });
      }
    };

    // Turn chapter 2 -> 3, then chapter 3 -> 4: both turns must hit the prefetched cache.
    await turnTo(texts[2].id, texts[3].id);
    await turnTo(texts[3].id, null);

    const readerNodes = await page.evaluate(() => document.getElementsByTagName('*').length);
    assert.ok(readerNodes < 1200, `Reader DOM bloated: ${readerNodes} nodes (limit 1200)`);
  });

  await runner.check('switching places never refetches corpus.js, keeps script work low, and does not leak DOM nodes', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&fresh=1#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library', { timeout: 15000 });
    const baseNodes = await page.evaluate(() => document.getElementsByTagName('*').length);
    const beforeNav = requests.length;
    const switchScriptMs = [];

    const places = ['reader', 'studio', 'human-memory', 'library'];
    for (let cycle = 0; cycle < 3; cycle++) {
      for (const surface of places) {
        await nav.show(page);
        const sBefore = await getScriptMs();
        await page.locator(`#places a[href="#${surface}"]`).click();
        await page.waitForFunction(
          (s) => document.documentElement.dataset.surface === s && Boolean(document.querySelector('#main .page')),
          surface,
          { timeout: 8000 }
        );
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
        switchScriptMs.push((await getScriptMs()) - sBefore);
        const nodes = await page.evaluate(() => document.getElementsByTagName('*').length);
        assert.ok(nodes < 1500, `Place #${surface} DOM bloated: ${nodes} nodes (limit 1500)`);
      }
    }

    const corpusReloads = requests.slice(beforeNav).filter((r) => r.startsWith('/api/corpus.js'));
    assert.equal(corpusReloads.length, 0, `Place switching refetched corpus.js ${corpusReloads.length} times`);

    const medSwitch = median(switchScriptMs);
    assert.ok(
      medSwitch < 250,
      `Median place-switch renderer script work reached ${Math.round(medSwitch)} ms (limit 250 ms)`
    );

    const endNodes = await page.evaluate(() => document.getElementsByTagName('*').length);
    assert.ok(
      endNodes <= Math.ceil(baseNodes * 1.25) + 40,
      `DOM grew across 3 navigation cycles: ${baseNodes} -> ${endNodes} nodes`
    );
  });

  await runner.check('search debounces typed keystrokes and renders bounded initial hits', async () => {
    const beforeSearch = requests.length;
    await nav.clickHead(page, '#to-search');
    const input = page.locator('#finder input[role="combobox"]');
    await input.waitFor({ state: 'visible', timeout: 5000 });
    // Dispatch 5 progressive input events in one browser turn (zero IPC gap) so CPU load
    // never stretches keystrokes past the 12 ms debounce, while removing debounce/cancel still fails.
    await page.evaluate(() => {
      const el = document.querySelector('#finder input[role="combobox"]');
      el.focus();
      for (const prefix of ['t', 'th', 'the', 'ther', 'there']) {
        el.value = prefix;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    await page.waitForSelector('#finder .fi-list[aria-busy=false]', { timeout: 8000 });

    const searchReqs = requests.slice(beforeSearch).filter((r) => r.startsWith('/api/search?'));
    const textReqs = requests.slice(beforeSearch).filter((r) => r.startsWith('/api/texts?'));
    assert.deepEqual(
      searchReqs.map((r) => new URLSearchParams(r.split('?')[1]).get('kind')).sort(),
      ['passage', 'plan'],
      'Expected 5 rapid keystrokes to ask once for the words and once for the plans of chapters'
    );
    assert.ok(textReqs.length <= 1, `Expected at most 1 /api/texts?q= call for 5 rapid keystrokes, got ${textReqs.length}`);

    const hitNodes = await page.locator('#finder .fi-hit').count();
    assert.ok(hitNodes <= 100, `Search rendered ${hitNodes} hit nodes at once (limit 100)`);
    await page.keyboard.press('Escape');
  });

  await runner.check('idle Library schedules zero animation frames, zero API polls, and near-zero script work', async () => {
    // What the archive's check found before the window was here is asked for once, six seconds after it opens.
    await page.waitForFunction(() => performance.now() > 7000);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    // Worker painting and the final fade both keep data-dry on the canvas.
    await page.waitForFunction(() => !document.querySelector('.m-shelf [data-dry]'));
    const beforeIdle = requests.length;
    const idleScriptBefore = await getScriptMs();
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
    const idleScriptMs = (await getScriptMs()) - idleScriptBefore;
    const idleReqs = requests.slice(beforeIdle).filter((r) => r.startsWith('/api/'));
    // The server looks through the archive once, a moment after the start, and the page asks what it found: once is no poll.
    if (idleReqs.includes('/api/archive/check')) idleReqs.splice(idleReqs.indexOf('/api/archive/check'), 1);
    assert.equal(rafCount, 0, `Idle Library ran ${rafCount} rAF callbacks in 1.5 s`);
    assert.equal(idleReqs.length, 0, `Idle Library polled API: ${idleReqs.join(', ')}`);
    assert.ok(idleScriptMs < 150, `Idle Library spent ${Math.round(idleScriptMs)} ms of script work in 1.5 s (limit 150 ms)`);
  });

  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(false);
  fs.rmSync(tmpArchive, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);

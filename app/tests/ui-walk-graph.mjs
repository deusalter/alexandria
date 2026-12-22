#!/usr/bin/env node
// Behaviour walk: Graph place through the screen only (no window.AX / internal access).
import {
  createSampleEpub,
  startRealServer,
  launchBrowser,
  createRunner,
  MOCK_AGENTS,
  makeSse,
  importEpubApi,
  waitForCondition,
  authenticateContext,
} from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;
const pageErrors = [];
const failedAssets = [];

const epubBuf = createSampleEpub({
  title: 'The Northern Soundings',
  author: 'Clara Fenwick',
  year: '1894',
});

const FIVE_GRAPHS = [
  { id: 'celestial', name: 'Uranographia' },
  { id: 'cloisonne', name: 'Cloisonné' },
  { id: 'murmuration', name: 'Murmuration' },
  { id: 'pixelfield', name: 'Pixelfield' },
  { id: 'planet', name: 'Planet' },
];

async function waitForActiveGraphDrawn(page, graphId) {
  await page.waitForFunction(
    (id) => {
      const host = document.getElementById('graph-host');
      const frame = host && host.querySelector('iframe.graph-frame:not([hidden])');
      return host && host.dataset.graph === id && host.dataset.state === 'ready' &&
        frame && frame.src.includes(`/graphs/${id}/`);
    },
    graphId,
    { timeout: 15000 }
  );
  const frameHandle = await page.waitForSelector('#graph-host iframe.graph-frame:not([hidden])', { timeout: 6000 });
  const frame = await frameHandle.contentFrame();
  if (!frame) throw new Error(`Could not access iframe for graph "${graphId}"`);

  // Verify the graph script actually initialized and sized its WebGL canvas (uninitialized default is 300x150)
  await waitForCondition(async () => {
    const info = await frame.evaluate(() => {
      const glCanvas = document.querySelector('canvas#gl, canvas');
      if (!glCanvas) return null;
      return { w: glCanvas.width, h: glCanvas.height };
    });
    return info && info.w > 300 && info.h > 150;
  }, `Graph "${graphId}" canvas did not initialize beyond default 300x150`, 8000);

  if (failedAssets.length) {
    throw new Error(`Graph "${graphId}" had failed asset loads: ${failedAssets.join(', ')}`);
  }
  return frame;
}

try {
  srv = await startRealServer();
  const imported = await importEpubApi(srv.baseUrl, epubBuf, 'northern-soundings.epub');
  const ch1Id = imported.texts[0];

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', e => pageErrors.push(e.message));
  page.on('response', res => {
    if (res.status() >= 400 && res.url().includes('/graphs/')) {
      failedAssets.push(`${res.status()} ${res.url()}`);
    }
  });

  await page.route('**/api/agents', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(MOCK_AGENTS),
  }));

  // 1. Graph opens and draws its default graph
  await runner.check('Graph: opens and draws default graph iframe', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#graph`, { waitUntil: 'load' });
    await page.waitForSelector('.page.graph .graph-btn', { timeout: 6000 });
    await page.waitForSelector('#graph-host[data-state="ready"]', { timeout: 15000 });
    const defaultId = await page.evaluate(() => document.getElementById('graph-host')?.dataset.graph);
    if (!defaultId) throw new Error('Default graph id not set on #graph-host');
    await waitForActiveGraphDrawn(page, defaultId);
  });

  // 2. Chooser switches among all five graphs and each draws
  await runner.check('Graph: chooser switches among all five graphs and each draws', async () => {
    await page.locator('.graph-btn').click();
    await page.waitForSelector('#graph-menu:not([hidden]) .graph-opt', { timeout: 4000 });
    const menuIds = await page.locator('#graph-menu .graph-opt').evaluateAll(els => els.map(e => e.dataset.id));
    for (const g of FIVE_GRAPHS) {
      if (!menuIds.includes(g.id)) {
        throw new Error(`Graph chooser missing "${g.id}"; found: ${menuIds.join(', ')}`);
      }
    }
    await page.keyboard.press('Escape');

    // Visit all five graphs, ending on celestial for the open & arrange checks
    const order = ['cloisonne', 'murmuration', 'pixelfield', 'planet', 'celestial'];
    for (const id of order) {
      await page.locator('.graph-btn').click();
      await page.waitForSelector('#graph-menu:not([hidden])', { timeout: 4000 });
      await page.locator(`#graph-menu .graph-opt[data-id="${id}"]`).click();
      await waitForActiveGraphDrawn(page, id);
    }
  });

  // 3. Real keyboard/click open of a node in celestial navigates to Reader, and Back returns to Graph
  await runner.check('Graph: selecting and opening a node in celestial navigates to Reader and Back returns', async () => {
    const frame = await waitForActiveGraphDrawn(page, 'celestial');

    // Focus the celestial canvas, open seek with /, search for "Northern", click the work/chapter star (not constellation), press Enter
    await frame.locator('canvas#gl').click({ position: { x: 200, y: 200 } });
    await page.keyboard.press('/');
    const seekInput = frame.locator('#seek-in');
    await seekInput.waitFor({ state: 'visible', timeout: 5000 });
    await seekInput.fill('Northern');
    const starResult = frame.locator('#seek-out li').filter({ hasNotText: 'constellation' }).first();
    await starResult.waitFor({ state: 'visible', timeout: 5000 });
    await starResult.click();

    // Press Enter on the selected star to trigger celestial's real openLeaf -> postMessage({ type: 'graph.open' })
    await page.keyboard.press('Enter');

    await page.waitForFunction(
      (id) => location.hash.startsWith('#reader/') && location.hash.includes(id),
      ch1Id,
      { timeout: 6000 }
    );
    await page.waitForSelector('.page.reader .blk', { timeout: 6000 });

    // Come back to Graph via Back button
    await page.locator('#back').click();
    await page.waitForFunction(
      () => location.hash === '#graph' && document.querySelector('.page.graph') !== null,
      undefined,
      { timeout: 6000 }
    );
  });

  // 4. Agent arranges the open graph through stubbed /api/arrange, graph visibly changes, Step back returns it
  await runner.check('Graph: agent arranges open graph through /api/arrange and Step back returns it', async () => {
    const frame = await waitForActiveGraphDrawn(page, 'celestial');
    const initialIsNight = await frame.evaluate(() => document.body.classList.contains('night'));
    const targetCondition = initialIsNight ? 'chart' : 'night';
    const targetClass = targetCondition === 'chart' ? 'chart' : 'night';
    const initialClass = initialIsNight ? 'night' : 'chart';

    let capturedArrangeBody = null;
    await page.route('**/api/arrange', route => {
      try {
        capturedArrangeBody = route.request().postDataJSON();
      } catch {
        capturedArrangeBody = null;
      }
      route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        body: makeSse([
          { event: 'progress', data: { message: 'Setting the celestial plate…' } },
          {
            event: 'done',
            data: {
              id: 'arr-graph-walk-01',
              agent: 'claude',
              scope: 'graph',
              graph: 'celestial',
              say: `Switched the celestial plate to ${targetCondition}.`,
              do: [
                {
                  agent: 'claude',
                  verb: 'ink',
                  target: null,
                  params: { condition: targetCondition },
                  reason: `Switch plate to ${targetCondition}.`,
                },
              ],
              refused: [],
              ms: 90,
            },
          },
        ]),
      });
    });

    try {
      await page.locator('#ask').click();
      await page.waitForSelector('.summon.composer .ask-input', { timeout: 5000 });
      await page.waitForSelector('.summon.composer .ask-agents button[data-agent="claude"]:not([disabled])', { timeout: 5000 });
      const askInput = page.locator('.summon.composer .ask-input');
      await askInput.fill(`@claude switch the celestial chart to ${targetCondition}`);
      await askInput.press('Enter');

      // Verify /api/arrange received graph context
      await waitForCondition(() => capturedArrangeBody !== null, 'Expected /api/arrange request for graph', 6000);
      if (capturedArrangeBody.place !== 'graph' || capturedArrangeBody.graph !== 'celestial' || capturedArrangeBody.agent !== 'claude') {
        throw new Error(`Unexpected /api/arrange graph payload: ${JSON.stringify(capturedArrangeBody)}`);
      }

      // Verify #stamp shows signed arrangement AND celestial iframe body class visibly changed
      await page.waitForFunction(
        () => !document.getElementById('stamp').hidden && /Claude Code/i.test(document.getElementById('stamp').innerText),
        undefined,
        { timeout: 6000 }
      );
      await waitForCondition(
        () => frame.evaluate((cls) => document.body.classList.contains(cls), targetClass),
        `Expected celestial iframe body to switch to class "${targetClass}"`,
        8000
      );

      // Step back returns celestial to its original condition and hides #stamp
      await page.locator('#stamp').getByRole('button', { name: /Step back/i }).click();
      await page.waitForFunction(() => document.getElementById('stamp').hidden === true, undefined, { timeout: 6000 });
      await waitForCondition(
        () => frame.evaluate((cls) => document.body.classList.contains(cls), initialClass),
        `Expected celestial iframe body to return to class "${initialClass}" after Step back`,
        8000
      );
    } finally {
      await page.unroute('**/api/arrange');
    }
  });

  await runner.check('Graph: zero uncaught page errors', async () => {
    if (pageErrors.length) throw new Error(pageErrors.join(' | '));
  });

  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(true);
}

process.exit(runner.finish() ? 1 : 0);

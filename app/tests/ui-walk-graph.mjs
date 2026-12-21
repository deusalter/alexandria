#!/usr/bin/env node
// Behaviour walk: Graph place through the screen only (no window.AX / internal access).
import {
  createSampleEpub,
  startRealServer,
  launchBrowser,
  createRunner,
  importEpubApi,
} from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;
const pageErrors = [];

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

try {
  srv = await startRealServer();
  const imported = await importEpubApi(srv.baseUrl, epubBuf, 'northern-soundings.epub');
  const workId = imported.work.id;
  const ch1Id = imported.texts[0];

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => pageErrors.push(e.message));

  // 1. Graph opens
  await runner.check('Graph: opens and mounts graph iframe', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#graph`, { waitUntil: 'load' });
    await page.waitForSelector('.page.graph .graph-btn', { timeout: 6000 });
    await page.waitForSelector('#graph-host iframe.graph-frame', { state: 'attached', timeout: 8000 });
  });

  // 2. Chooser switches among all five graphs
  await runner.check('Graph: chooser lists and switches among all five graphs', async () => {
    await page.locator('.graph-btn').click();
    await page.waitForSelector('#graph-menu:not([hidden]) .graph-opt', { timeout: 4000 });
    const menuIds = await page.locator('#graph-menu .graph-opt').evaluateAll(els => els.map(e => e.dataset.id));
    for (const g of FIVE_GRAPHS) {
      if (!menuIds.includes(g.id)) {
        throw new Error(`Graph chooser missing "${g.id}"; found: ${menuIds.join(', ')}`);
      }
    }
    await page.keyboard.press('Escape');

    for (const g of FIVE_GRAPHS) {
      await page.locator('.graph-btn').click();
      await page.waitForSelector('#graph-menu:not([hidden])', { timeout: 4000 });
      await page.locator(`#graph-menu .graph-opt[data-id="${g.id}"]`).click();
      await page.waitForFunction(
        (id) => {
          const host = document.getElementById('graph-host');
          const frame = host && host.querySelector('iframe.graph-frame:not([hidden])');
          return host && host.dataset.graph === id && frame && frame.src.includes(`/graphs/${id}/`);
        },
        g.id,
        { timeout: 8000 }
      );
    }
  });

  // 3. Opening a node via postMessage({type:'graph.open', id}) goes to the right place, and coming back works
  await runner.check('Graph: opening a node navigates to Reader and Back returns to Graph', async () => {
    const frameHandle = await page.waitForSelector('#graph-host iframe.graph-frame:not([hidden])', { timeout: 6000 });
    const frame = await frameHandle.contentFrame();
    if (!frame) throw new Error('Could not access active graph iframe');

    await frame.evaluate((id) => {
      window.parent.postMessage({ type: 'graph.open', id }, '*');
    }, workId);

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

  await runner.check('Graph: zero uncaught page errors', async () => {
    if (pageErrors.length) throw new Error(pageErrors.join(' | '));
  });

  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(true);
}

process.exit(runner.finish() ? 1 : 0);

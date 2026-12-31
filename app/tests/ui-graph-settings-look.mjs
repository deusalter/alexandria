#!/usr/bin/env node
// UI test: Graph style lives in Settings → Look as a radio group of five still pictures,
// and no longer stands in the Graph's left bar or top-bar foot menu.
import { createSampleEpub, importEpubApi, startRealServer, launchBrowser, authenticateContext, createRunner, nav } from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;

try {
  srv = await startRealServer();
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }), 'one.epub');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();

  await runner.check('Left bar in Graph omits Drawing and keeps Views (Pictures, Days, Legend)', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#graph`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#graph-host[data-state=ready]', { timeout: 30000 });
    const rail = await page.evaluate(() => ({
      labels: [...document.querySelectorAll('#rail-here .rh-label')].map(e => e.textContent.trim()),
      items: [...document.querySelectorAll('#rail-here .rh-item')].map(e => e.textContent.trim()),
      hasWhich: !!document.querySelector('.gfoot-which'),
    }));
    if (rail.labels.includes('Drawing')) throw new Error(`Drawing group still in left bar: ${JSON.stringify(rail)}`);
    if (!rail.labels.includes('Views')) throw new Error(`Views group missing: ${JSON.stringify(rail)}`);
    for (const v of ['Pictures', 'Days', 'Legend']) {
      if (!rail.items.includes(v)) throw new Error(`Missing "${v}" in left bar: ${JSON.stringify(rail)}`);
    }
    if (rail.hasWhich) throw new Error('Plain graph should not render .gfoot-which');
  });

  await runner.check('Top bar in Graph has no style-switching .gfoot-which menu at rest', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nav=top&nohint&theme=mordant&light=day#graph`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#graph-host[data-state=ready]', { timeout: 30000 });
    const foot = await page.evaluate(() => ({
      hasWhich: !!document.querySelector('.gfoot-which'),
      links: [...document.querySelectorAll('.gfoot a')].map(a => a.textContent.trim()),
    }));
    if (foot.hasWhich) throw new Error('Top bar graph still rendered .gfoot-which');
    if (!foot.links.includes('Pictures') || !foot.links.includes('Days')) {
      throw new Error(`Expected Pictures and Days at foot, got ${JSON.stringify(foot.links)}`);
    }
  });

  await runner.check('Settings → Look shows Graph radio group below themes and above Light, works by mouse and arrows, and persists graph.<theme>', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=proof&light=night#settings/look`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.set-graphs [role="radio"]');

    const layout = await page.evaluate(() => {
      const looks = document.querySelector('.looks').getBoundingClientRect();
      const graph = document.querySelector('.set-graph-block').getBoundingClientRect();
      const lines = document.querySelector('.set-look .set-lines').getBoundingClientRect();
      const group = document.querySelector('.set-graphs');
      const radios = [...group.querySelectorAll('[role="radio"]')];
      return {
        orderOk: looks.bottom <= graph.top + 2 && graph.bottom <= lines.top + 2,
        role: group.getAttribute('role'),
        label: group.getAttribute('aria-label'),
        names: radios.map(r => r.getAttribute('aria-label')),
        ids: radios.map(r => r.dataset.id),
        svgs: radios.every(r => r.querySelector('.sg-emb svg')),
        checked: group.querySelector('[aria-checked="true"]')?.dataset.id,
      };
    });

    if (!layout.orderOk) throw new Error('Order on Settings → Look must be themes, graph, then the rest');
    if (layout.role !== 'radiogroup' || layout.label !== 'Graph') throw new Error(`Bad radiogroup semantics: ${JSON.stringify(layout)}`);
    if (layout.names.length !== 6 || !layout.svgs) throw new Error(`Expected 6 SVG style radios: ${JSON.stringify(layout)}`);
    if (layout.ids[0] !== 'atlas') throw new Error(`Atlas must stand first, got ${layout.ids[0]}`);
    if (layout.checked !== 'atlas') throw new Error(`Proof should default to atlas, got ${layout.checked}`);

    // Arrow key navigation inside the radio group
    await page.locator('.set-graphs [aria-checked="true"]').focus();
    await page.keyboard.press('ArrowRight');
    const afterArrow = await page.evaluate(() => ({
      checked: document.querySelector('.set-graphs [aria-checked="true"]')?.dataset.id,
      focused: document.activeElement?.dataset?.id,
      stored: JSON.parse(localStorage.getItem('alexandria:state-pending:default') || '{}')['graph.of.proof']?.v || null,
    }));
    if (afterArrow.checked !== 'celestial' || afterArrow.focused !== 'celestial') {
      throw new Error(`ArrowRight did not move to celestial: ${JSON.stringify(afterArrow)}`);
    }

    // Mouse click selects Uranographia, persists across navigating to #graph, and Back from Settings lands on the chosen graph
    await page.locator('.set-graphs [role="radio"][data-id="celestial"]').click();
    await nav.place(page, '#graph');
    await page.waitForSelector('#graph-host[data-state=ready][data-graph=celestial]', { timeout: 30000 });

    // Switch theme in Settings → Look and verify Graph radio updates to that theme's stored/default style
    await nav.clickHead(page, '#to-settings');
    await page.waitForSelector('.looks .look[data-id="mordant"]');
    await page.locator('.looks .look[data-id="mordant"]').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'mordant');
    const mordantChecked = await page.evaluate(() => document.querySelector('.set-graphs [aria-checked="true"]')?.dataset.id);
    if (mordantChecked !== 'atlas') {
      throw new Error(`Expected Mordant to default to atlas, got ${mordantChecked}`);
    }

    // Atlas has its own SVG thumb and full-bleed plate, distinct from Planet
    const atlasThumbHtml = await page.locator('.set-graphs [data-id="atlas"] .sg-emb svg').innerHTML();
    const planetThumbHtml = await page.locator('.set-graphs [data-id="planet"] .sg-emb svg').innerHTML();
    if (!atlasThumbHtml || atlasThumbHtml === planetThumbHtml) {
      throw new Error('Atlas SVG thumbnail must be distinct from Planet');
    }
    await page.waitForSelector('.set-graph-plate canvas.sgp-canvas');
    await page.waitForTimeout(80);
    const atlasPlate = await page.evaluate(() => document.querySelector('.set-graph-plate canvas.sgp-canvas').toDataURL());
    await page.locator('.set-graphs [role="radio"][data-id="planet"]').click();
    await page.waitForTimeout(80);
    const planetPlate = await page.evaluate(() => document.querySelector('.set-graph-plate canvas.sgp-canvas').toDataURL());
    if (!atlasPlate || atlasPlate === planetPlate) {
      throw new Error('Atlas full-bleed plate must be distinct from Planet');
    }
    // Restore Atlas
    await page.locator('.set-graphs [role="radio"][data-id="atlas"]').click();
  });

  await runner.check('Atlas legend opens with concise marks, ties, and hold hints, and closes on Escape', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant&light=day#graph`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#graph-host[data-state=ready][data-graph=atlas]', { timeout: 30000 });
    await page.locator('#rail-here .rh-item', { hasText: 'Legend' }).click();
    const fh = await page.locator('#graph-host iframe:not([hidden])').elementHandle();
    const f = await fh.contentFrame();
    await f.waitForSelector('#legend:not([hidden])', { timeout: 8000 });
    const text = await f.locator('#legend').innerText();
    for (const word of ['Note', 'Book', 'Sheet', 'Passage', 'Link', 'Mention']) {
      if (!text.includes(word)) throw new Error(`Atlas legend missing "${word}": ${text}`);
    }
    await page.keyboard.press('Escape');
    await f.waitForSelector('#legend[hidden]', { state: 'attached', timeout: 8000 });
  });

  await runner.check('A picture chosen before there was the Atlas gives way to it, and one chosen since stays', async () => {
    await fetch(`${srv.baseUrl}/api/state`, {
      method: 'PUT',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'graph.habitus', value: 'planet' }),
    });
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx2, srv);
    const page2 = await ctx2.newPage();
    try {
      await page2.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=habitus&light=day#graph`, { waitUntil: 'domcontentloaded' });
      await page2.waitForSelector('#graph-host[data-state=ready][data-graph=atlas]', { timeout: 30000 });
      await page2.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=habitus&light=day#settings/look`, { waitUntil: 'domcontentloaded' });
      await page2.waitForSelector('.set-graphs [data-id="atlas"][aria-checked="true"]', { timeout: 15000 });
      await page2.locator('.set-graphs [role="radio"][data-id="planet"]').click();
      await page2.waitForSelector('.set-graphs [data-id="planet"][aria-checked="true"]', { timeout: 10000 });
      await nav.place(page2, '#graph');
      await page2.waitForSelector('#graph-host[data-state=ready][data-graph=planet]', { timeout: 30000 });
      await page2.reload({ waitUntil: 'domcontentloaded' });
      await page2.waitForSelector('#graph-host[data-state=ready][data-graph=planet]', { timeout: 30000 });
    } finally {
      await ctx2.close();
    }
  });

  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
}

runner.finish();

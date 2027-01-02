#!/usr/bin/env node
// UI test for Part B: Atlas land context menu (right press + keyboard), Only this,
// Colour (7 theme hues + land's own), Shut / Open round island, state.json `atlas`
// persistence across reload, sharp theme-native geometry, Escape / outside close, and Step back.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner, waitInPage } from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;

async function waitAtlasReady(page) {
  await page.waitForFunction(
    () => document.getElementById('graph-host')?.dataset.graph === 'atlas' && document.getElementById('graph-host')?.dataset.state === 'ready',
    null,
    { timeout: 30000 },
  );
  const frame = page.frameLocator('#graph-host iframe');
  await frame.locator('#gl').waitFor({ state: 'visible', timeout: 15000 });
  const fh = await page.locator('#graph-host iframe').elementHandle();
  const contentFrame = await fh.contentFrame();
  await contentFrame.waitForFunction(
    () => window.graph?.atlas && !window.graph.atlas.moving && !window.graph.atlas.travels && window.graph.atlas.names.boxes.length > 0,
    null,
    { timeout: 20000 },
  );
  return contentFrame;
}

try {
  srv = await startRealServer();
  const noteRoot = path.join(srv.archiveDir, 'memory', 'notes');
  const folders = [
    ['Quarry', ['Slate Ledge', 'Chalk Seam', 'Kiln Wall', 'Masonry Log', 'Dust Basin', 'Ridge Line']],
    ['Harbor', ['Salt Bridge', 'Tide Sluice', 'Quay Watch', 'Outer Shoal', 'Buoy Chart', 'Jetty Note']],
    ['Orchard', ['Damson Row', 'Frost Guard', 'Pruning Log', 'Cider Press', 'Graft Book', 'Winter Mulch']],
  ];
  for (const [folder, titles] of folders) {
    const dir = path.join(noteRoot, folder);
    await fsp.mkdir(dir, { recursive: true });
    for (const title of titles) {
      const linkLine = folder === 'Quarry' && title === 'Slate Ledge'
        ? 'The limestone haulage road runs south from the upper quarry ridge toward [[Salt Bridge]] beside the old tidal sluice gate.'
        : 'These quiet field notes record seasonal survey bearings along the limestone ridge and the lower drainage ditch.';
      await fsp.writeFile(
        path.join(dir, `${title}.md`),
        `---\ntitle: "${title}"\n---\n\n# ${title}\n\n${linkLine}\n`,
        'utf8',
      );
    }
  }
  await fetch(`${srv.baseUrl}/api/graph?shape=atlas`, { headers: srv.headers });

  browser = await launchBrowser();

  await runner.check('right-click opens sharp theme land menu with Only this, 7 hues + own, Shut, closes on Escape and outside press', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
      const f = await waitAtlasReady(page);

      // Find Quarry's label box and right-click it
      const box = await f.evaluate(() => {
        const a = window.graph.atlas;
        const k = a.lands.findIndex(l => l.id === 'Quarry');
        const b = a.names.boxes.find(x => x[0] === k);
        return b ? { k, x: (b[1] + b[3]) / 2, y: (b[2] + b[4]) / 2 } : null;
      });
      assert.ok(box, 'Quarry label box must be placed');

      await f.locator('#gl').click({ button: 'right', position: { x: box.x, y: box.y } });
      const menu = f.locator('#land-menu');
      await menu.waitFor({ state: 'visible', timeout: 5000 });

      const info = await f.evaluate(() => {
        const m = document.getElementById('land-menu');
        const acts = [...m.querySelectorAll('.lm-act')].map(b => b.textContent.trim());
        const sw = [...m.querySelectorAll('.lm-sw')];
        const radius = getComputedStyle(m).borderRadius;
        const swRadius = sw.map(s => getComputedStyle(s).borderRadius);
        return { acts, swatchCount: sw.length, ownCount: sw.filter(s => s.classList.contains('lm-own')).length, radius, swRadius };
      });
      assert.deepEqual(info.acts, ['Only this', 'Shut'], 'menu must contain only Only this, Colour, and Shut');
      assert.equal(info.swatchCount, 8, 'Colour must show 7 theme hues + land own swatch');
      assert.equal(info.ownCount, 1);
      assert.equal(info.radius, '0px', 'menu must have sharp corners (no rounded box)');
      assert.ok(info.swRadius.every(r => r === '0px'), 'swatches must have sharp corners');

      // Escape closes menu
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'hidden', timeout: 3000 });

      // Right-click again, then click outside to close
      await f.locator('#gl').click({ button: 'right', position: { x: box.x, y: box.y } });
      await menu.waitFor({ state: 'visible', timeout: 3000 });
      await f.locator('#gl').click({ position: { x: 10, y: 10 } });
      await menu.waitFor({ state: 'hidden', timeout: 3000 });
    } finally {
      await ctx.close();
    }
  });

  await runner.check('Only this, Colour, Shut/Open persist in state.json atlas key, survive reload, and undo via Step back', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
      let f = await waitAtlasReady(page);

      const getBox = async (id) => {
        await f.waitForFunction(
          (targetId) => {
            const a = window.graph?.atlas;
            if (!a || a.moving || a.travels) return false;
            const k = a.lands.findIndex(l => l.id === targetId);
            return a.names.boxes.some(x => x[0] === k);
          },
          id,
          { timeout: 15000 },
        );
        return f.evaluate((targetId) => {
          const a = window.graph.atlas;
          const k = a.lands.findIndex(l => l.id === targetId);
          const b = a.names.boxes.find(x => x[0] === k);
          return b ? { k, x: (b[1] + b[3]) / 2, y: (b[2] + b[4]) / 2 } : null;
        }, id);
      };

      // 1. Only this -> filters to Quarry, Step back restores all
      let qBox = await getBox('Quarry');
      await f.locator('#gl').click({ button: 'right', position: { x: qBox.x, y: qBox.y } });
      await f.locator('#land-menu .lm-act', { hasText: 'Only this' }).click();
      await f.waitForFunction(() => window.graph.atlas.userAtlas().onlyLand >= 0, null, { timeout: 5000 });
      // Step back undoes Only this
      const steppedOnly = await f.evaluate(() => window.graph.stepBack());
      assert.equal(steppedOnly, true);
      await f.waitForFunction(() => window.graph.atlas.userAtlas().onlyLand === -1, null, { timeout: 5000 });

      // 2. Colour -> choose swatch 2 -> saved by family in state.json atlas.colourFamilies (with legacy numeric colours)
      await f.waitForFunction(() => !window.graph.atlas.moving && window.graph.atlas.names.boxes.length > 0, null, { timeout: 15000 });
      qBox = await getBox('Quarry');
      await f.locator('#gl').click({ button: 'right', position: { x: qBox.x, y: qBox.y } });
      const sw2 = f.locator('#land-menu .lm-sw[data-hue="2"]');
      const pickedFamily = await sw2.getAttribute('data-family');
      await sw2.click();
      await page.keyboard.press('Escape');

      // 3. Shut -> collapses Harbor into round island -> saved in state.json atlas.shut
      const hBox = await getBox('Harbor');
      await f.locator('#gl').click({ button: 'right', position: { x: hBox.x, y: hBox.y } });
      await f.locator('#land-menu .lm-act', { hasText: 'Shut' }).click();

      // Wait until PUT /api/state has persisted both colourFamilies/colours and shut
      await waitInPage(page, async fam => {
        const r = await fetch('/api/state', { cache: 'no-store' }).then(x => x.json());
        return r?.state?.atlas?.colourFamilies?.Quarry === fam && Number.isInteger(r?.state?.atlas?.colours?.Quarry) && r?.state?.atlas?.shut?.Harbor === true;
      }, pickedFamily, 'atlas colours and shut persisted', 8000);

      // Reload page -> Quarry colour & Harbor shut island persist!
      await page.reload({ waitUntil: 'domcontentloaded' });
      f = await waitAtlasReady(page);
      const afterReload = await f.evaluate(() => window.graph.atlas.userAtlas());
      assert.equal(afterReload.colourFamilies.Quarry, pickedFamily, 'chosen colour family must persist across reload');
      assert.ok(Number.isInteger(afterReload.colours.Quarry), 'legacy numeric colour must stay recorded across reload');
      assert.equal(afterReload.shut.Harbor, true, 'shut land must persist across reload');

      // Right-click Harbor's shut island -> menu offers Open
      const islandBox = await getBox('Harbor');
      assert.ok(islandBox, 'shut land island must stay clickable via its label box');
      await f.locator('#gl').click({ button: 'right', position: { x: islandBox.x, y: islandBox.y } });
      const shutLabel = await f.locator('#land-menu .lm-act').nth(1).textContent();
      assert.equal(shutLabel.trim(), 'Open', 'shut land menu must offer Open');
      await f.locator('#land-menu .lm-act', { hasText: 'Open' }).click();
      assert.equal((await f.evaluate(() => window.graph.atlas.userAtlas().shut.Harbor)), undefined, 'Open must clear shut');

      // One Step back re-shuts Harbor!
      assert.equal(await f.evaluate(() => window.graph.stepBack()), true);
      assert.equal((await f.evaluate(() => window.graph.atlas.userAtlas().shut.Harbor)), true, 'Step back must undo Open');

      // Keyboard reach: enter Quarry, focus #way current button, press Shift+F10 -> menu opens!
      await f.evaluate(() => window.graph.stepBack()); // open Harbor again if needed
      const q2 = await getBox('Quarry');
      await f.locator('#gl').click({ position: { x: q2.x, y: q2.y } });
      await f.locator('#way button[aria-current]').waitFor({ state: 'visible', timeout: 8000 });
      await f.locator('#way button[aria-current]').focus();
      await page.keyboard.press('Shift+F10');
      await f.locator('#land-menu').waitFor({ state: 'visible', timeout: 5000 });
      await page.keyboard.press('Escape');
      await f.locator('#land-menu').waitFor({ state: 'hidden', timeout: 3000 });

      // Edge-safe land titles: no placed land title box is cut off by the viewport edge
      const clipped = await f.evaluate(() => {
        const w = innerWidth, h = innerHeight;
        return window.graph.atlas.names.boxes.filter(([, l, t, r, b]) => l < -2 || r > w + 2 || t < -2 || b > h + 2);
      });
      assert.equal(clipped.length, 0, `no land title may be cut by the window edge: ${JSON.stringify(clipped)}`);
      // Reset state.json atlas so subsequent tests start clean
      await fetch(`${srv.baseUrl}/api/state`, {
        method: 'PUT',
        headers: { ...srv.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: 'atlas', value: { moved: {}, colours: {}, shut: {} } }),
      });
    } finally {
      await ctx.close();
    }
  });

  await runner.check('note card keeps the first link at the exact same y from the moment it appears (fast and slow note fetch)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
      const f = await waitAtlasReady(page);

      // Delay `/api/notes/file` by 420 ms (> 250 ms card wait) to verify the 4-line reserved room holds the first link steady
      await page.route('**/api/notes/file*', async route => {
        await new Promise(r => setTimeout(r, 420));
        await route.continue();
      });

      const getSlatePos = async () => {
        await f.waitForFunction(() => window.graph?.atlas && !window.graph.atlas.moving && !window.graph.atlas.travels, null, { timeout: 15000 });
        return f.evaluate(() => {
          const a = window.graph.atlas;
          const idx = a.nodes.findIndex(n => n.id === 'note:Quarry/Slate Ledge.md');
          return idx >= 0 ? { x: a.X(idx), y: a.Y(idx) } : null;
        });
      };

      const slatePos = await getSlatePos();
      assert.ok(slatePos, 'Slate Ledge node must be present');

      await f.locator('#gl').click({ position: { x: slatePos.x, y: slatePos.y } });
      await page.locator('.gc:not([hidden]) .gc-ties button').first().waitFor({ state: 'visible', timeout: 6000 });
      const yFirst = await page.locator('.gc .gc-ties button').first().evaluate(el => el.getBoundingClientRect().y);
      // Wait for the delayed note words to arrive and fade into the reserved slot
      await page.locator('.gc .gc-words.arrived').waitFor({ state: 'visible', timeout: 5000 });
      const yAfter = await page.locator('.gc .gc-ties button').first().evaluate(el => el.getBoundingClientRect().y);
      const arrivedText = await page.locator('.gc .gc-words').textContent();
      assert.ok(arrivedText && arrivedText.includes('limestone haulage road'), 'first passage must fade in');
      assert.ok(Math.abs(yAfter - yFirst) < 0.5, `first link y must not shift when words arrive: before=${yFirst}, after=${yAfter}`);

      // Also verify fast fetch (< 250 ms): words are already present on first paint with zero shift
      await page.unroute('**/api/notes/file*');
      await page.keyboard.press('Escape');
      await page.locator('.gc').waitFor({ state: 'hidden', timeout: 3000 });
      const slatePos2 = await getSlatePos();
      await f.locator('#gl').click({ position: { x: slatePos2.x, y: slatePos2.y } });
      await page.locator('.gc:not([hidden]) .gc-ties button').first().waitFor({ state: 'visible', timeout: 6000 });
      const fastText = await page.locator('.gc .gc-words').textContent();
      const yFast1 = await page.locator('.gc .gc-ties button').first().evaluate(el => el.getBoundingClientRect().y);
      assert.ok(fastText && fastText.includes('limestone haulage road'), 'fast fetch must show words on first paint');
      await page.waitForTimeout(300);
      const yFast2 = await page.locator('.gc .gc-ties button').first().evaluate(el => el.getBoundingClientRect().y);
      assert.ok(Math.abs(yFast2 - yFast1) < 0.5, `fast fetch first link y must stay identical: ${yFast1} vs ${yFast2}`);
    } finally {
      await ctx.close();
    }
  });
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
}

runner.finish();

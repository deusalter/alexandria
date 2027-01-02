#!/usr/bin/env node
// Verifies the Atlas trail (#way) never stays stuck on an earlier folder when moving to another
// top-level folder by panning, zooming, Find, goLand out of "Only this", or across live updates.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRunner, authenticateContext, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-atlas-way-'));
const notesRoot = path.join(dir, 'memory', 'notes');

const seeded = [
  ['Research/Physics', 16, 'Optics'],
  ['Research/History', 8, 'Annals'],
  ['Orchard', 10, 'Pruning'],
  ['Quarry', 12, 'Limestone'],
  ['Harbor', 10, 'Soundings'],
];
for (const [folder, count, stem] of seeded) {
  fs.mkdirSync(path.join(notesRoot, ...folder.split('/')), { recursive: true });
  for (let i = 1; i <= count; i++) {
    const next = i < count ? `${stem} ${i + 1}` : `${stem} 1`;
    fs.writeFileSync(
      path.join(notesRoot, ...folder.split('/'), `${stem} ${i}.md`),
      `# ${stem} ${i}\n\nField entry linking [[${next}]].\n`,
    );
  }
}

let srv = null;
let browser = null;

try {
  [srv, browser] = await Promise.all([
    startRealServer({ archiveDir: dir, keepArchive: true }),
    launchBrowser(),
  ]);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();

  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#graph-host[data-state="ready"][data-graph="atlas"]', { timeout: 25000 });
  const fh = await page.locator('#graph-host iframe.graph-frame').elementHandle();
  const f = await fh.contentFrame();
  await f.waitForFunction(() => window.graph?.atlas && !window.graph.atlas.moving, null, { timeout: 20000 });

  const wayItems = () => f.evaluate(() => [...document.querySelectorAll('#way button')].map(b => b.textContent.trim()));
  const goLandById = (landId) => page.evaluate((id) => {
    const frame = document.querySelector('#graph-host iframe.graph-frame');
    frame.contentWindow.postMessage({ type: 'graph.control', op: 'goLand', land: id }, location.origin);
  }, landId);

  await runner.check('panning or zooming onto another top folder clears a nested entered trail', async () => {
    await goLandById('Research/Physics');
    await f.waitForFunction(() => {
      const texts = [...document.querySelectorAll('#way button')].map(b => b.textContent.trim());
      return texts.join(' / ') === 'All / Research / Physics';
    }, null, { timeout: 8000 });

    // Pan/center directly onto Orchard via host restore/pan (without goLand), at a zoom where Orchard is below 0.36 threshold.
    await f.evaluate(() => {
      const a = window.graph.atlas;
      const k = a.lands.findIndex(l => l.id === 'Orchard');
      const ox = a.at[2 * (a.nodes.length + k)];
      const oy = a.at[2 * (a.nodes.length + k) + 1];
      a.cam.x = a.to.x = ox;
      a.cam.y = a.to.y = oy;
      // Trigger a tiny wheel/resize wake so renderFrame runs crumbs() on the new view.
      window.dispatchEvent(new Event('resize'));
    });
    await f.waitForFunction(() => {
      const texts = [...document.querySelectorAll('#way button')].map(b => b.textContent.trim());
      return !texts.includes('Research') && !texts.includes('Physics');
    }, null, { timeout: 5000 });

    // Zoom deeply into Orchard -> trail must name Orchard, never Research/Physics.
    await f.evaluate(() => {
      const a = window.graph.atlas;
      const k = a.lands.findIndex(l => l.id === 'Orchard');
      const l = a.lands[k];
      a.cam.x = a.to.x = a.at[2 * (a.nodes.length + k)];
      a.cam.y = a.to.y = a.at[2 * (a.nodes.length + k) + 1];
      a.cam.k = a.to.k = Math.max(a.cam.k, (Math.min(innerWidth, innerHeight) * 0.5) / Math.max(1, l.inner));
      window.dispatchEvent(new Event('resize'));
    });
    await f.waitForFunction(() => {
      const texts = [...document.querySelectorAll('#way button')].map(b => b.textContent.trim());
      return texts.join(' / ') === 'All / Orchard';
    }, null, { timeout: 5000 });
  });

  await runner.check('jumping to a note in another folder via Find clears the earlier entered trail', async () => {
    await goLandById('Research/Physics');
    await f.waitForFunction(() => {
      const texts = [...document.querySelectorAll('#way button')].map(b => b.textContent.trim());
      return texts.join(' / ') === 'All / Research / Physics';
    }, null, { timeout: 8000 });

    // Jump to a Quarry note through the host's Find/go path (`bring`).
    await page.evaluate(() => {
      const frame = document.querySelector('#graph-host iframe.graph-frame');
      frame.contentWindow.postMessage({ type: 'graph.control', op: 'go', id: 'note:Quarry/Limestone 1.md' }, location.origin);
    });
    await f.waitForFunction(() => {
      const texts = [...document.querySelectorAll('#way button')].map(b => b.textContent.trim());
      return !texts.includes('Research') && !texts.includes('Physics');
    }, null, { timeout: 8000 });
  });

  await runner.check('goLand to another top folder clears "Only this" and updates the trail', async () => {
    const physicsIdx = await f.evaluate(() => window.graph.atlas.lands.findIndex(l => l.id === 'Research/Physics'));
    assert.ok(physicsIdx >= 0, 'Research/Physics land must exist');
    await f.evaluate((k) => {
      window.graph.atlas.openLandMenu(k, 240, 240);
    }, physicsIdx);
    await f.locator('#land-menu button', { hasText: 'Only this' }).click();
    await f.waitForFunction(() => {
      const texts = [...document.querySelectorAll('#way button')].map(b => b.textContent.trim());
      return texts.join(' / ') === 'All / Research / Physics';
    }, null, { timeout: 5000 });

    // Navigate to another top folder via goLand -> "Only this" must clear and #way must show Orchard.
    await goLandById('Orchard');
    await f.waitForFunction(() => {
      const texts = [...document.querySelectorAll('#way button')].map(b => b.textContent.trim());
      return window.graph.atlas.arranged.userOnlyLand() === -1 && texts.join(' / ') === 'All / Orchard';
    }, null, { timeout: 8000 });
  });

  await runner.check('live update adding an earlier-sorted folder remaps enteredLand by id', async () => {
    await goLandById('Research/Physics');
    await f.waitForFunction(() => {
      const texts = [...document.querySelectorAll('#way button')].map(b => b.textContent.trim());
      return texts.join(' / ') === 'All / Research / Physics';
    }, null, { timeout: 8000 });

    // Add a new top-level folder "Aardvark" that sorts before Research so numeric land indices shift.
    fs.mkdirSync(path.join(notesRoot, 'Aardvark'), { recursive: true });
    for (let i = 1; i <= 4; i++) {
      fs.writeFileSync(path.join(notesRoot, 'Aardvark', `Burrow ${i}.md`), `# Burrow ${i}\n\nAdded live.\n`);
    }
    const prevUpdates = await f.evaluate(() => window.graph.atlas.updates);
    await f.evaluate(() => window.graph.atlas.update());
    await f.waitForFunction((n) => window.graph.atlas.updates > n, prevUpdates, { timeout: 10000 });

    const texts = await wayItems();
    assert.equal(texts.join(' / '), 'All / Research / Physics', `trail shifted to wrong land after live update: ${texts.join(' / ')}`);
  });

  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(false).catch(() => {});
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

process.exit(runner.finish() ? 1 : 0);

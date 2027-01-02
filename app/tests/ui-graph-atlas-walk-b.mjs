#!/usr/bin/env node
// Atlas walk-0213 Part B:
// 1. Local graph ("Around" / 1 step / 2 steps) gathers connected notes radially around a note without mutating real places or history, and Esc returns cleanly.
// 2. "Stand alone" in the left rail lights and lists unlinked notes; picking one focuses it and Esc returns.
// 3. Renaming a folder (both live while open and offline across reload) keeps its place, hand-moved pin, colour, and state.json key.
// 4. Colours hold still: an agent colouring one folder never repaints others, Step back restores exact colours, and dragging a small folder + reloading keeps its colour.
// 5. After Find + Esc, narrowing the window to 760x600 refits the whole map cleanly inside the viewport.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner, waitInPage, createSampleEpub, importEpubApi } from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;

async function waitAtlasReady(page, timeout = 30000) {
  await page.waitForFunction(
    () => document.getElementById('graph-host')?.dataset.graph === 'atlas' && document.getElementById('graph-host')?.dataset.state === 'ready',
    null,
    { timeout },
  );
  const fh = await page.locator('#graph-host iframe:not([hidden])').elementHandle();
  const f = await fh.contentFrame();
  await f.waitForFunction(() => window.graph?.atlas && !window.graph.atlas.moving && !window.graph.atlas.travels, null, { timeout });
  return f;
}

async function waitStill(f, timeout = 20000) {
  try {
    await f.waitForFunction(() => window.graph?.atlas && !window.graph.atlas.moving && !window.graph.atlas.travels, null, { timeout });
  } catch (err) {
    const diag = await f.evaluate(() => {
      const a = window.graph?.atlas;
      return a ? { moving: a.moving, travels: a.travels, skeleton: a.skeleton, cam: a.cam, to: a.to } : null;
    }).catch(() => null);
    throw new Error(`waitStill(${timeout}ms) diag=${JSON.stringify(diag)} :: ${String(err?.message || err).split('\n')[0]}`);
  }
}

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');

  const writeNote = async (folder, title, body) => {
    const dir = path.join(root, folder);
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, `${title}.md`), `# ${title}\n\n${body}\n`, 'utf8');
  };

  // Hub note in Harbor with 1-step ties across 3 folders, and 2-step ties beyond them
  await writeNote('Harbor', 'Captain Vane', 'Keeps [[Tide Ledger]], [[North Quay]], [[Iron Bell]], and [[Chalk Rim]].');
  await writeNote('Harbor', 'Tide Ledger', 'Cross-referenced with [[Salt Steps]] and [[Pilot House]].');
  await writeNote('Harbor', 'North Quay', 'Connects to [[Stone Mole]].');
  await writeNote('Harbor', 'Salt Steps', 'Low water steps by [[Tide Ledger]].');
  await writeNote('Harbor', 'Pilot House', 'Watches the narrows.');
  await writeNote('Harbor', 'Stone Mole', 'Outer granite arm.');

  await writeNote('Chronicle', 'Iron Bell', 'Cast at [[Anneal Hearth]] and rung for [[Harbor Fog]].');
  await writeNote('Chronicle', 'Harbor Fog', 'Winter record of visibility.');
  await writeNote('Chronicle', 'Signal Lamp', 'Notes on [[Iron Bell]].');

  await writeNote('Quarry', 'Chalk Rim', 'Cut above [[Lime Pit]] and [[Basalt Shelf]].');
  await writeNote('Quarry', 'Lime Pit', 'Kiln supply.');
  await writeNote('Quarry', 'Basalt Shelf', 'Dark stone stratum.');
  await writeNote('Quarry', 'Drainage Cut', 'Channel by [[Chalk Rim]].');

  await writeNote('Foundry', 'Anneal Hearth', 'Tempers fittings for [[Sand Mold]].');
  await writeNote('Foundry', 'Sand Mold', 'Casting bed.');
  await writeNote('Foundry', 'Crucible', 'Smelting pot beside [[Anneal Hearth]].');

  // Three genuinely unlinked standalone notes in Orchard (zero links, zero title mentions)
  await writeNote('Orchard', 'Cold Frame', 'Glass sashes over winter seedlings.');
  await writeNote('Orchard', 'Quince Tree', 'Late autumn harvest along the south wall.');
  await writeNote('Orchard', 'Cider Loft', 'Oak barrels stored on the upper beams.');

  browser = await launchBrowser();

  // 1. Local graph (1 step & 2 steps) + Esc back without mutating real positions or Ctrl+Z history
  await runner.check('local graph gathers 1-step and 2-step neighbours radially around a note and Esc returns cleanly', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#graph`, { waitUntil: 'domcontentloaded' });
      const f = await waitAtlasReady(page);

      const beforeSnap = await f.evaluate(() => {
        const a = window.graph.atlas;
        const idx = a.nodes.findIndex(n => n.label === 'Captain Vane');
        const atCopy = Array.from(a.at.slice(0, a.nodes.length * 2));
        return { idx, id: a.nodes[idx]?.id, atCopy, logLen: window.graph.log().length };
      });
      assert.ok(beforeSnap.idx >= 0, 'Captain Vane must exist in Atlas');

      // Select Captain Vane through hosted go
      await page.evaluate(id => {
        const iframe = document.querySelector('#graph-host iframe:not([hidden])');
        iframe.contentWindow.postMessage({ type: 'graph.control', op: 'go', id }, location.origin);
      }, beforeSnap.id);

      await page.locator('.gc .gc-around').waitFor({ state: 'visible', timeout: 10000 });
      await page.locator('.gc .gc-around').click();

      await f.waitForFunction(() => window.graph?.atlas?.localGraph?.depth === 1 && window.graph.atlas.localProg === 1 && !window.graph.atlas.travels, null, { timeout: 10000 });

      const step1 = await f.evaluate(() => {
        const a = window.graph.atlas;
        const lg = a.localGraph;
        const labels = [...lg.nodes].map(i => a.nodes[i]?.label);
        const cx = a.drawAt[2 * lg.center], cy = a.drawAt[2 * lg.center + 1];
        const radii = [...lg.hop1].map(i => Math.hypot(a.drawAt[2 * i] - cx, a.drawAt[2 * i + 1] - cy));
        return { depth: lg.depth, count: lg.nodes.size, labels, radii, atSlice: Array.from(a.at.slice(0, a.nodes.length * 2)) };
      });
      assert.equal(step1.depth, 1);
      assert.ok(step1.labels.includes('Captain Vane') && step1.labels.includes('Tide Ledger') && step1.labels.includes('Iron Bell') && step1.labels.includes('Chalk Rim'), `1-step must include direct ties: ${step1.labels}`);
      assert.ok(!step1.labels.includes('Cold Frame'), 'unrelated orphan must not appear in 1-step local graph');
      assert.ok(!step1.labels.includes('Anneal Hearth'), '2-step note must not appear in 1-step local graph');
      assert.ok(step1.radii.every(r => r >= 70 && r <= 340), `1-step neighbours must sit on radial ring, got ${JSON.stringify(step1.radii)}`);
      // Real positions `at` must be completely untouched
      for (let i = 0; i < beforeSnap.atCopy.length; i++) {
        assert.ok(Math.abs(step1.atSlice[i] - beforeSnap.atCopy[i]) < 0.01, `real at[${i}] mutated during local graph`);
      }

      // Drag a 1-step neighbour inside Around view by 90x60: real coordinates must remain untouched
      const nbPt = await f.evaluate(() => {
        const a = window.graph.atlas;
        const ni = a.nodes.findIndex(n => n.label === 'Tide Ledger');
        return ni >= 0 ? { x: a.SX(ni), y: a.SY(ni), ni } : null;
      });
      assert.ok(nbPt, 'Tide Ledger must exist for Around drag check');
      const fb = await page.locator('#graph-host iframe:not([hidden])').boundingBox();
      await page.mouse.move(fb.x + nbPt.x, fb.y + nbPt.y);
      await page.mouse.down();
      await page.mouse.move(fb.x + nbPt.x + 90, fb.y + nbPt.y + 60, { steps: 8 });
      await page.mouse.up();
      await page.waitForTimeout(200);
      const nbAfter = await f.evaluate(ni => ({
        sx: window.graph.atlas.SX(ni),
        sy: window.graph.atlas.SY(ni),
        atSlice: Array.from(window.graph.atlas.at.slice(0, window.graph.atlas.nodes.length * 2)),
      }), nbPt.ni);
      assert.ok(Math.hypot(nbAfter.sx - nbPt.x, nbAfter.sy - nbPt.y) > 40, 'Around drag must actually move the temporary view position');
      for (let i = 0; i < beforeSnap.atCopy.length; i++) {
        assert.ok(Math.abs(nbAfter.atSlice[i] - beforeSnap.atCopy[i]) < 0.01, `Around drag mutated real at[${i}]`);
      }

      // Expand to 2 steps
      const step2Btn = page.locator('.gc .gc-step[data-depth="2"]');
      await step2Btn.waitFor({ state: 'visible', timeout: 6000 });
      await step2Btn.click();
      await f.waitForFunction(() => window.graph?.atlas?.localGraph?.depth === 2 && window.graph.atlas.localProg === 1 && !window.graph.atlas.travels, null, { timeout: 10000 });

      const step2 = await f.evaluate(() => {
        const a = window.graph.atlas;
        const lg = a.localGraph;
        return { depth: lg.depth, count: lg.nodes.size, labels: [...lg.nodes].map(i => a.nodes[i]?.label) };
      });
      assert.equal(step2.depth, 2);
      assert.ok(step2.count > step1.count, `2-step (${step2.count}) must include more notes than 1-step (${step1.count})`);
      assert.ok(step2.labels.includes('Anneal Hearth') && step2.labels.includes('Salt Steps'), `2-step must include 2-hop notes: ${step2.labels}`);
      assert.ok(!step2.labels.includes('Cold Frame'), 'unrelated orphan must stay excluded in 2-step local graph');

      // Press Escape -> back to full map cleanly, history untouched
      await page.keyboard.press('Escape');
      await f.waitForFunction(() => !window.graph?.atlas?.localGraph && window.graph.atlas.localProg === 0 && window.graph.atlas.chosen < 0, null, { timeout: 10000 });
      await page.waitForFunction(() => document.querySelector('.gc')?.hidden === true, null, { timeout: 6000 });
      const afterEsc = await f.evaluate(() => ({
        logLen: window.graph.log().length,
        atSlice: Array.from(window.graph.atlas.at.slice(0, window.graph.atlas.nodes.length * 2)),
      }));
      assert.equal(afterEsc.logLen, beforeSnap.logLen, 'local graph must not enter Ctrl+Z history');
      for (let i = 0; i < beforeSnap.atCopy.length; i++) {
        assert.ok(Math.abs(afterEsc.atSlice[i] - beforeSnap.atCopy[i]) < 0.01, `real at[${i}] drifted after leaving local graph`);
      }
    } finally {
      await ctx.close();
    }
  });

  // 2. Stand alone in left rail lights and lists unlinked notes; clicking opens note card; Esc returns
  await runner.check('Stand alone in the left rail lights and lists unlinked notes, lets you jump to one, and Esc returns', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#graph`, { waitUntil: 'domcontentloaded' });
      const f = await waitAtlasReady(page);

      const aloneBtn = page.locator('#rail-here button', { hasText: 'Stand alone' });
      await aloneBtn.waitFor({ state: 'visible', timeout: 8000 });
      await aloneBtn.click();

      await page.waitForFunction(() => {
        const c = document.querySelector('.gc');
        return c && !c.hidden && c.querySelector('h2')?.textContent === 'Standing alone';
      }, null, { timeout: 10000 });

      const pressed = await aloneBtn.getAttribute('aria-pressed');
      assert.equal(pressed, 'true', 'Stand alone button must report aria-pressed=true');

      const cardRows = await page.locator('.gc .gc-ties button').allTextContents();
      assert.equal(cardRows.length, 3, `expected 3 standalone notes in card, got ${JSON.stringify(cardRows)}`);
      assert.ok(cardRows.some(t => t.includes('Cold Frame')) && cardRows.some(t => t.includes('Quince Tree')) && cardRows.some(t => t.includes('Cider Loft')), `missing expected orphans: ${JSON.stringify(cardRows)}`);

      const litInfo = await f.evaluate(() => {
        const a = window.graph.atlas;
        const litLabels = a.nodes.map((n, i) => (a.litGoal[i] > 0.5 ? n.label : null)).filter(Boolean);
        return { litLabels, orphanCount: a.orphanList?.length ?? 0 };
      });
      assert.equal(litInfo.orphanCount, 3);
      assert.deepEqual(litInfo.litLabels.sort(), ['Cider Loft', 'Cold Frame', 'Quince Tree']);

      // Clicking an orphan jumps to that note's card and clears Stand alone toggle
      await page.locator('.gc .gc-ties button', { hasText: 'Cold Frame' }).click();
      await page.waitForFunction(() => document.querySelector('.gc h2')?.textContent === 'Cold Frame', null, { timeout: 8000 });
      assert.equal(await aloneBtn.getAttribute('aria-pressed'), 'false', 'Stand alone toggle must clear after selecting a note');

      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.querySelector('.gc')?.hidden === true, null, { timeout: 6000 });
    } finally {
      await ctx.close();
    }
  });

  // 3. Colours hold still: agent colour never repaints others, Step back restores exact colours, and dragging a small folder + reload keeps its colour
  await runner.check('agent colouring one folder never repaints others, Step back restores exact colours, and dragging a small folder keeps its colour across reload', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#graph`, { waitUntil: 'domcontentloaded' });
      const f = await waitAtlasReady(page);
      // Wait for initial places + hues to be saved
      await page.waitForTimeout(1200);

      const initialColors = await f.evaluate(() => {
        const map = {};
        for (const l of window.graph.atlas.landColors()) {
          map[l.id] = { family: l.family, shore: l.shore.map(v => Math.round(v * 255)) };
        }
        return map;
      });
      assert.ok(Object.keys(initialColors).length >= 5, `expected 5 lands, got ${Object.keys(initialColors).length}`);

      // Pick a pigment that differs from Foundry's current family
      const targetColour = initialColors.Foundry.family === 'ochre' ? 'carmine' : 'ochre';
      const dirRes = await page.evaluate(
        col => window.alexandria.direct([{
          agent: 'claude',
          verb: 'graph.direct',
          target: {},
          params: { list: [{ verb: 'colour', target: { land: 'Foundry' }, params: { colour: col } }] },
        }]),
        targetColour,
      );
      assert.equal(dirRes[0]?.status, 'sent', `direct colour failed: ${JSON.stringify(dirRes)}`);
      await page.waitForFunction(() => {
        const last = window.alexandria.log.at(-1);
        return last && last.status !== 'sent';
      }, null, { timeout: 8000 });
      const lastEntry = await page.evaluate(() => window.alexandria.log.at(-1));
      assert.equal(lastEntry?.status, 'applied', `direct colour was not applied: ${JSON.stringify(lastEntry)}`);

      const afterAgent = await f.evaluate(() => {
        const map = {};
        for (const l of window.graph.atlas.landColors()) {
          map[l.id] = { family: l.family, shore: l.shore.map(v => Math.round(v * 255)) };
        }
        return map;
      });
      assert.notDeepEqual(afterAgent.Foundry.shore, initialColors.Foundry.shore, 'Foundry colour must change under agent direction');
      for (const [id, orig] of Object.entries(initialColors)) {
        if (id === 'Foundry') continue;
        assert.deepEqual(afterAgent[id], orig, `agent colouring Foundry must NOT repaint ${id}: was ${JSON.stringify(orig)}, now ${JSON.stringify(afterAgent[id])}`);
      }

      // Step back restores every land including Foundry to its exact initial colour
      await f.evaluate(() => window.graph.stepBack());
      const afterBack = await f.evaluate(() => {
        const map = {};
        for (const l of window.graph.atlas.landColors()) {
          map[l.id] = { family: l.family, shore: l.shore.map(v => Math.round(v * 255)) };
        }
        return map;
      });
      assert.deepEqual(afterBack, initialColors, 'Step back must restore exact original colours for every land');

      // Drag the small folder (Orchard) right next to Harbor, wait for settle + save, then reload -> Orchard keeps its colour!
      const orchardFamilyBefore = initialColors.Orchard.family;
      const dragPts = await f.evaluate(() => {
        const a = window.graph.atlas;
        const oi = a.lands.findIndex(l => l.id === 'Orchard');
        const hi = a.lands.findIndex(l => l.id === 'Harbor');
        const box = a.names.boxes.find(b => b[0] === oi);
        const startX = box ? (box[1] + box[3]) / 2 : a.X(a.nodes.length + oi);
        const startY = box ? (box[2] + box[4]) / 2 : a.Y(a.nodes.length + oi);
        const targetX = a.X(a.nodes.length + hi) + 40;
        const targetY = a.Y(a.nodes.length + hi) + 40;
        return { startX, startY, targetX, targetY };
      });
      const frameBox = await page.locator('#graph-host iframe:not([hidden])').boundingBox();
      await page.mouse.move(frameBox.x + dragPts.startX, frameBox.y + dragPts.startY);
      await page.mouse.down();
      await page.mouse.move(frameBox.x + dragPts.targetX, frameBox.y + dragPts.targetY, { steps: 10 });
      await page.mouse.up();
      await waitStill(f);
      await waitInPage(page, async () => {
        const s = await fetch('/api/state').then(r => r.json()).catch(() => null);
        return Array.isArray(s?.state?.atlas?.moved?.Orchard);
      }, null, 'Orchard move saved to state.json', 8000);
      await page.waitForTimeout(1100);

      await page.reload({ waitUntil: 'domcontentloaded' });
      const f2 = await waitAtlasReady(page);
      const afterReload = await f2.evaluate(() => window.graph.atlas.landColors().find(l => l.id === 'Orchard'));
      assert.equal(afterReload?.family, orchardFamilyBefore, `dragging Orchard and reloading must keep its colour family (${orchardFamilyBefore}), got ${afterReload?.family}`);
    } finally {
      await ctx.close();
    }
  });

  // 4. Renamed folder keeps its place, hand-given pin, colour, and state.json key (live AND offline)
  await runner.check('renaming a folder live and offline keeps its hand-given place, colour, and state.json key', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#graph`, { waitUntil: 'domcontentloaded' });
      const f = await waitAtlasReady(page);

      // Drag Quarry to a distinct spot and wait for settle + save
      const qDrag = await f.evaluate(() => {
        const a = window.graph.atlas;
        const qi = a.lands.findIndex(l => l.id === 'Quarry');
        const box = a.names.boxes.find(b => b[0] === qi);
        const startX = box ? (box[1] + box[3]) / 2 : a.X(a.nodes.length + qi);
        const startY = box ? (box[2] + box[4]) / 2 : a.Y(a.nodes.length + qi);
        return { startX, startY, endX: Math.min(1140, startX + 120), endY: Math.max(90, startY - 70) };
      });
      const frameBox = await page.locator('#graph-host iframe:not([hidden])').boundingBox();
      await page.mouse.move(frameBox.x + qDrag.startX, frameBox.y + qDrag.startY);
      await page.mouse.down();
      await page.mouse.move(frameBox.x + qDrag.endX, frameBox.y + qDrag.endY, { steps: 10 });
      await page.mouse.up();
      await waitStill(f);

      await waitInPage(page, async () => {
        const s = await fetch('/api/state').then(r => r.json()).catch(() => null);
        return Array.isArray(s?.state?.atlas?.moved?.Quarry);
      }, null, 'Quarry hand move saved', 8000);

      // Tag the iframe element to prove no remount happens on live rename
      await page.evaluate(() => { document.querySelector('#graph-host iframe:not([hidden])').dataset.sameFrame = 'yes'; });
      const quarryBefore = await f.evaluate(() => {
        const a = window.graph.atlas;
        const qi = a.lands.findIndex(l => l.id === 'Quarry');
        const N = a.nodes.length;
        const col = a.landColors().find(l => l.id === 'Quarry');
        return { x: a.at[2 * (N + qi)], y: a.at[2 * (N + qi) + 1], family: col?.family, pinned: Boolean(a.lands[qi]?.pinned) };
      });
      assert.ok(quarryBefore.pinned, 'Quarry must be pinned after drag');

      // Live rename on disk: Quarry -> Basalt (wait for live watcher update into same iframe)
      await fsp.rename(path.join(root, 'Quarry'), path.join(root, 'Basalt'));
      await f.waitForFunction(() => window.graph?.atlas?.lands?.some(l => l.id === 'Basalt'), null, { timeout: 15000 });
      await waitStill(f);

      const sameFrame = await page.evaluate(() => document.querySelector('#graph-host iframe:not([hidden])')?.dataset.sameFrame);
      assert.equal(sameFrame, 'yes', 'live folder rename must keep the same iframe without remounting');

      const basaltLive = await f.evaluate(() => {
        const a = window.graph.atlas;
        const bi = a.lands.findIndex(l => l.id === 'Basalt');
        const N = a.nodes.length;
        const col = a.landColors().find(l => l.id === 'Basalt');
        return bi < 0 ? null : { x: a.at[2 * (N + bi)], y: a.at[2 * (N + bi) + 1], family: col?.family, pinned: Boolean(a.lands[bi]?.pinned) };
      });
      assert.ok(basaltLive, 'Basalt land must appear after live rename');
      const liveDist = Math.hypot(basaltLive.x - quarryBefore.x, basaltLive.y - quarryBefore.y);
      assert.ok(liveDist < 8, `live-renamed Basalt drifted ${liveDist.toFixed(1)} units from Quarry's hand-given place`);
      assert.ok(basaltLive.pinned, 'live-renamed Basalt must keep pinned=true');
      assert.equal(basaltLive.family, quarryBefore.family, `live-renamed Basalt must keep Quarry's colour (${quarryBefore.family}), got ${basaltLive.family}`);

      await waitInPage(page, async () => {
        const s = await fetch('/api/state').then(r => r.json()).catch(() => null);
        return Array.isArray(s?.state?.atlas?.moved?.Basalt) && !s?.state?.atlas?.moved?.Quarry;
      }, null, 'state.json rekeyed Quarry -> Basalt', 8000);
      await page.waitForTimeout(1100);

      // Offline rename while app is closed: Basalt -> Shale
      await ctx.close();
      const archiveDir = srv.archiveDir;
      await srv.stop(false);
      await fsp.rename(path.join(root, 'Basalt'), path.join(root, 'Shale'));
      srv = await startRealServer({ archiveDir, keepArchive: true });

      const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx2, srv);
      const page2 = await ctx2.newPage();
      try {
        await page2.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#graph`, { waitUntil: 'domcontentloaded' });
        const f2 = await waitAtlasReady(page2);
        const shaleOffline = await f2.evaluate(() => {
          const a = window.graph.atlas;
          const si = a.lands.findIndex(l => l.id === 'Shale');
          const N = a.nodes.length;
          const col = a.landColors().find(l => l.id === 'Shale');
          return si < 0 ? null : { x: a.at[2 * (N + si)], y: a.at[2 * (N + si) + 1], family: col?.family, pinned: Boolean(a.lands[si]?.pinned) };
        });
        assert.ok(shaleOffline, 'Shale land must appear after offline rename');
        const offDist = Math.hypot(shaleOffline.x - quarryBefore.x, shaleOffline.y - quarryBefore.y);
        assert.ok(offDist < 8, `offline-renamed Shale drifted ${offDist.toFixed(1)} units from hand-given place`);
        assert.ok(shaleOffline.pinned, 'offline-renamed Shale must stay pinned');
        assert.equal(shaleOffline.family, quarryBefore.family, `offline-renamed Shale must keep colour (${quarryBefore.family}), got ${shaleOffline.family}`);
      } finally {
        await ctx2.close();
      }
      return;
    } finally {
      await ctx.close();
    }
  });

  // 5. Smaller window fits the map again after Find + Esc
  await runner.check('narrowing the window to 760x600 after Find and Esc refits the whole map cleanly inside the viewport', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#graph`, { waitUntil: 'domcontentloaded' });
      const f = await waitAtlasReady(page);

      // Open Find, type a query, then Esc out
      const input = page.locator('.gfoot-find');
      await input.waitFor({ state: 'visible', timeout: 6000 });
      await input.click();
      await input.fill('Vane');
      await page.locator('.gfoot-hits button').first().waitFor({ state: 'visible', timeout: 6000 });
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.querySelector('.gfoot-find')?.value === '', null, { timeout: 6000 });

      // Narrow the window to 760x600
      await page.setViewportSize({ width: 760, height: 600 });
      await f.waitForFunction(() => window.innerWidth <= 760 && window.graph?.atlas && !window.graph.atlas.travels, null, { timeout: 10000 });
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

      const fit = await f.evaluate(() => {
        const a = window.graph.atlas;
        const N = a.nodes.length;
        const W = window.innerWidth, H = window.innerHeight;
        const tops = a.lands.map((l, k) => ({ l, k })).filter(({ l }) => l.parent < 0 && l.name);
        const out = tops.map(({ l, k }) => {
          const sx = a.X(N + k), sy = a.Y(N + k), sr = l.r * a.cam.k;
          return { id: l.id, sx, sy, sr, inside: sx - sr >= -28 && sx + sr <= W + 28 && sy - sr >= -28 && sy + sr <= H + 28 };
        });
        return { W, H, k: a.cam.k, out };
      });
      const clipped = fit.out.filter(x => !x.inside);
      assert.equal(clipped.length, 0, `lands clipped after narrowing to ${fit.W}x${fit.H}: ${JSON.stringify(clipped)}`);
    } finally {
      await ctx.close();
    }
  });

  // 6. Calm rest layout: mark-free titles across themes, bundled cross-land bands, and hidden books appearing on hover & first zoom step
  await runner.check('titles clear neighbouring marks in every theme, cross-land bundles merge through the strait, and crowded books appear on hover and zoom', async () => {
    const srv6 = await startRealServer();
    try {
      const notesDir = path.join(srv6.archiveDir, 'memory', 'notes');
      const addNote = async (folder, title, body) => {
        const dir = path.join(notesDir, folder);
        await fsp.mkdir(dir, { recursive: true });
        await fsp.writeFile(path.join(dir, `${title}.md`), `# ${title}\n\n${body}\n`, 'utf8');
      };
      // Two lands linked by 5 distinct cross-land connections (bundle test)
      for (let i = 1; i <= 5; i++) {
        await addNote('Reading', `Reading Note ${i}`, `Responds to [[Essay Draft ${i}]] and [[Reading Note ${i === 5 ? 1 : i + 1}]].`);
        await addNote('Essays', `Essay Draft ${i}`, `Builds on [[Reading Note ${i}]] and [[Essay Draft ${i === 5 ? 1 : i + 1}]].`);
      }
      // Manuscript beside dense notes & characters
      const msDir = path.join(srv6.archiveDir, 'manuscripts', 'ms-cost');
      await fsp.mkdir(msDir, { recursive: true });
      await fsp.writeFile(path.join(msDir, '01-opening.md'), '# Opening\n\nMentions [[Reading Note 1]] and [[Essay Draft 1]].\n', 'utf8');
      await fsp.writeFile(path.join(msDir, 'manuscript.json'), JSON.stringify({
        id: 'ms-cost',
        title: 'The Cost of a Thing',
        kind: 'novel',
        started: '2026-01-10',
        chapters: [{ id: 'ch-cost-1', n: 1, title: 'Opening', file: '01-opening.md' }],
        characters: [{ id: 'char-cost-1', name: 'A. Mercer' }, { id: 'char-cost-2', name: 'B. Vale' }],
      }, null, 2), 'utf8');

      // Ten books in the Books ring
      const bookTitles = [
        'Heart of Darkness', 'The Divine Comedy', 'Moby-Dick', 'Walden', 'The Odyssey',
        'Middlemarch', 'Crime and Punishment', 'Jane Eyre', 'The Tempest', 'Persuasion',
      ];
      for (let bi = 0; bi < bookTitles.length; bi++) {
        await importEpubApi(srv6.baseUrl, createSampleEpub({
          title: bookTitles[bi],
          author: `Author ${bi + 1}`,
          chapters: [{ title: 'Chapter 1', body: [`${bookTitles[bi]} — notes connected to Reading Note ${(bi % 5) + 1}.`] }],
        }), `book-${bi + 1}.epub`, srv6.token);
      }

      for (const [theme, light] of [['proof', 'night'], ['mordant', 'day']]) {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
        await authenticateContext(ctx, srv6);
        const page = await ctx.newPage();
        try {
          await page.goto(`${srv6.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#graph`, { waitUntil: 'domcontentloaded' });
          const f = await waitAtlasReady(page);
          await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

          const check = await f.evaluate(() => {
            const a = window.graph.atlas;
            const n = a.near();
            const hits = [];
            for (const [i, box] of a.names.titleBoxes.entries()) {
              for (let j = 0; j < a.nodes.length; j++) {
                if (j === i) continue;
                const sx = a.SX(j), sy = a.SY(j);
                const br = Math.max(a.size[j] * n, 0.95);
                const tp = a.nodes[j].type;
                const hw = tp === 'work' ? br * 0.74 : tp === 'manuscript' || tp === 'scene' ? br * 0.8 : br;
                if (box[0] < sx + hw && box[2] > sx - hw && box[1] < sy + br && box[3] > sy - br) {
                  hits.push({ title: a.nodes[i].label, hitNode: a.nodes[j].label });
                }
              }
            }
            // Cross-land bundle convergence: Reading <-> Essays
            const readingK = a.lands.findIndex(l => l.id === 'Reading');
            const essaysK = a.lands.findIndex(l => l.id === 'Essays');
            const st = a.straits.find(s => (s.a === readingK && s.b === essaysK) || (s.a === essaysK && s.b === readingK));
            let midSpread = null, endSpread = null;
            if (st && st.edges.length >= 3) {
              const spreadAt = t => {
                const pts = st.edges.map(ei => a.edgePoint(ei, t)).filter(Boolean);
                let mx = 0;
                for (let u = 0; u < pts.length; u++) for (let v = u + 1; v < pts.length; v++) {
                  mx = Math.max(mx, Math.hypot(pts[u][0] - pts[v][0], pts[u][1] - pts[v][1]));
                }
                return mx;
              };
              midSpread = spreadAt(0.5);
              endSpread = Math.max(spreadAt(0.05), spreadAt(0.95));
            }
            const bookIndices = a.nodes.map((nd, idx) => (nd.type === 'work' ? idx : -1)).filter(idx => idx >= 0);
            const shownAtRest = bookIndices.filter(idx => a.names.titleBoxes.has(idx));
            const hiddenAtRest = bookIndices.filter(idx => !a.names.titleBoxes.has(idx));
            return { hits, midSpread, endSpread, bookCount: bookIndices.length, shownAtRest, hiddenAtRest };
          });

          assert.equal(check.hits.length, 0, `${theme}/${light}: rendered title overlapped another node mark: ${JSON.stringify(check.hits)}`);
          assert.ok(check.midSpread != null && check.endSpread != null, `${theme}/${light}: Reading<->Essays strait bundle must exist`);
          assert.ok(check.midSpread < 2.5, `${theme}/${light}: cross-land bundle must converge into one band at waist (got spread ${check.midSpread.toFixed(2)}px)`);
          assert.ok(check.endSpread > check.midSpread + 10, `${theme}/${light}: cross-land bundle must open near its ends (mid=${check.midSpread.toFixed(1)}, end=${check.endSpread.toFixed(1)})`);

          // Any book without a name at rest appears on hover AND after one step of zoom
          if (theme === 'proof' && check.hiddenAtRest.length > 0) {
            const targetIdx = check.hiddenAtRest[0];
            const pt = await f.evaluate(i => ({ x: window.graph.atlas.SX(i), y: window.graph.atlas.SY(i) }), targetIdx);
            const fb = await page.locator('#graph-host iframe:not([hidden])').boundingBox();
            await page.mouse.move(fb.x + pt.x, fb.y + pt.y);
            await f.waitForFunction(i => window.graph?.atlas?.names?.titleBoxes?.has(i), targetIdx, { timeout: 6000 });
            // Move away and zoom one step into Books ring
            await page.mouse.move(fb.x + 10, fb.y + 10);
            const booksCenter = await f.evaluate(() => {
              const a = window.graph.atlas;
              const bk = a.lands.findIndex(l => l.id === 'books' || l.name === 'Books');
              return bk >= 0 ? { x: a.X(a.nodes.length + bk), y: a.Y(a.nodes.length + bk) } : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
            });
            await page.mouse.move(fb.x + booksCenter.x, fb.y + booksCenter.y);
            await page.mouse.wheel(0, -240);
            await waitStill(f);
            await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
            const shownAfterZoom = await f.evaluate(() => {
              const a = window.graph.atlas;
              return a.nodes.filter((nd, idx) => nd.type === 'work' && a.names.titleBoxes.has(idx)).length;
            });
            assert.ok(shownAfterZoom > check.shownAtRest.length, `first zoom step must reveal hidden book titles (rest=${check.shownAtRest.length}, zoomed=${shownAfterZoom})`);
          }
        } finally {
          await ctx.close();
        }
      }
    } finally {
      await srv6.stop().catch(() => {});
    }
  });

  // 7. Large archive (>64 KiB places payload): keepPlaces saves atlas-places.json without hitting keepalive's 64 KiB browser cap
  await runner.check('large archive with >64 KiB places payload saves atlas-places.json and restores note positions on reload', async () => {
    const srvLarge = await startRealServer();
    try {
      const notesDir = path.join(srvLarge.archiveDir, 'memory', 'notes');
      const folders = Array.from({ length: 12 }, (_, k) => `Section-${String(k + 1).padStart(2, '0')}`);
      for (const fl of folders) await fsp.mkdir(path.join(notesDir, fl), { recursive: true });
      const total = 1440; // ~85 KiB places JSON (> 64 KiB keepalive cap)
      for (let base = 0; base < total; base += 64) {
        const batch = [];
        for (let i = base; i < Math.min(total, base + 64); i++) {
          const fl = folders[i % folders.length];
          const name = `Entry-${String(i + 1).padStart(4, '0')}`;
          batch.push(fsp.writeFile(path.join(notesDir, fl, `${name}.md`), `# ${name}\n\nNote ${i + 1}.\n`, 'utf8'));
        }
        await Promise.all(batch);
      }

      const placesPath = path.join(srvLarge.archiveDir, '.alexandria', 'graph', 'atlas-places.json');
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srvLarge);
      const page = await ctx.newPage();
      try {
        await page.goto(`${srvLarge.baseUrl}/ui/index.html?theme=proof&light=night&nohint#graph`, { waitUntil: 'domcontentloaded' });
        const f = await waitAtlasReady(page, 60000);

        // Wait for keepPlaces (900ms debounce + PUT) to write atlas-places.json > 64 KiB
        const deadline = Date.now() + 15000;
        let stat = null;
        while (Date.now() < deadline) {
          stat = await fsp.stat(placesPath).catch(() => null);
          if (stat && stat.size > 65536) break;
          await page.waitForTimeout(200);
        }
        assert.ok(stat && stat.size > 65536, `expected atlas-places.json > 64 KiB, got ${stat ? stat.size : 'missing'}`);

        const firstPos = await f.evaluate(() => {
          const a = window.graph.atlas;
          const out = {};
          for (let i = 0; i < a.nodes.length; i++) out[a.nodes[i].id] = [a.at[2 * i], a.at[2 * i + 1]];
          return out;
        });

        await page.reload({ waitUntil: 'domcontentloaded' });
        const f2 = await waitAtlasReady(page, 60000);
        const secondPos = await f2.evaluate(() => {
          const a = window.graph.atlas;
          const out = {};
          for (let i = 0; i < a.nodes.length; i++) out[a.nodes[i].id] = [a.at[2 * i], a.at[2 * i + 1]];
          return out;
        });

        let moved = 0, maxDrift = 0;
        for (const [id, p1] of Object.entries(firstPos)) {
          const p2 = secondPos[id];
          assert.ok(p2, `note ${id} missing after reload`);
          const d = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
          if (d > maxDrift) maxDrift = d;
          if (d > 4) moved++;
        }
        assert.equal(moved, 0, `${moved} of ${total} notes stood elsewhere after reload (max drift ${maxDrift.toFixed(1)} units)`);
      } finally {
        await ctx.close();
      }
    } finally {
      await srvLarge.stop().catch(() => {});
    }
  });
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
}
runner.finish();

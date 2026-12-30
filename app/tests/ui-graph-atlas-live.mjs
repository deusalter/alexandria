#!/usr/bin/env node
// Live archive updates in the Graph:
// 1. Write, rename, move, and remove notes while Atlas is open, zoomed in, with a drag held:
//    same iframe element, view unchanged, new note in map with link, renamed note keeps its place,
//    moved note joins destination land, removed note gone, Only-this and Ctrl+Z stack preserved.
// 2. 300 notes written within 10 seconds coalesce into few updates on the same iframe with no frame > 100 ms.
// 3. Older drawing (Uranographia) coalesces and swaps softly at the same view when the archive changes.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;

async function waitAtlasReady(page) {
  await page.waitForFunction(
    () => document.getElementById('graph-host')?.dataset.graph === 'atlas' && document.getElementById('graph-host')?.dataset.state === 'ready',
    null,
    { timeout: 30000 },
  );
  const fh = await page.locator('#graph-host iframe:not([hidden])').elementHandle();
  const f = await fh.contentFrame();
  await f.waitForFunction(
    () => window.graph?.atlas && !window.graph.atlas.moving && !window.graph.atlas.travels && window.graph.atlas.names.boxes.length > 0,
    null,
    { timeout: 25000 },
  );
  return f;
}

try {
  srv = await startRealServer();
  const notesRoot = path.join(srv.archiveDir, 'memory', 'notes');
  const initial = {
    Quarry: ['Limestone Ridge', 'Chalk Seam', 'Sluice Gate', 'Drainage Weir', 'Kiln Chimney', 'Basalt Bench'],
    Harbor: ['Salt Bridge', 'North Jetty', 'Tide Gauge', 'Beacon Lantern', 'Dry Dock', 'Pilot House'],
    Orchard: ['Quince Wall', 'Cider Press', 'Root Cellar', 'Pear Standard', 'Winter Mulch', 'Stone Cistern'],
  };
  for (const [folder, titles] of Object.entries(initial)) {
    const dir = path.join(notesRoot, folder);
    await fsp.mkdir(dir, { recursive: true });
    for (const title of titles) {
      await fsp.writeFile(path.join(dir, `${title}.md`), `# ${title}\n\nNotes for ${title}.\n`, 'utf8');
    }
  }

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));

  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
  const f = await waitAtlasReady(page);

  await runner.check('write, rename, move, and remove notes while zoomed in with drag held keeps same iframe, exact view, and Ctrl+Z / Only-this state', async () => {
    // Remember the live iframe DOM node
    await page.evaluate(() => {
      window.__atlasFrame = document.querySelector('#graph-host iframe:not([hidden])');
    });

    // Make one user change (colour Orchard) so Ctrl+Z history has a real entry to survive the live update
    const oBox = await f.evaluate(() => {
      const a = window.graph.atlas;
      const oi = a.lands.findIndex(l => l.id === 'Orchard');
      const b = a.names.boxes.find(x => x[0] === oi);
      return b ? { x: (b[1] + b[3]) / 2, y: (b[2] + b[4]) / 2 } : null;
    });
    assert.ok(oBox, 'Orchard label must be visible');
    await f.locator('#gl').click({ button: 'right', position: { x: oBox.x, y: oBox.y } });
    await f.locator('#land-menu .lm-sw[data-hue="2"]').click();
    await page.keyboard.press('Escape');

    // Zoom in and pan slightly so follows === false and view is bespoke
    const frameRect = await page.locator('#graph-host iframe:not([hidden])').boundingBox();
    await page.mouse.move(frameRect.x + frameRect.width * 0.45, frameRect.y + frameRect.height * 0.45);
    await page.mouse.wheel(0, -320);
    await f.waitForFunction(() => !window.graph.atlas.travels, null, { timeout: 6000 });

    const before = await f.evaluate(() => {
      const a = window.graph.atlas;
      const chalkIdx = a.nodes.findIndex(n => n.id === 'note:Quarry/Chalk Seam.md');
      const ridgeIdx = a.nodes.findIndex(n => n.id === 'note:Quarry/Limestone Ridge.md');
      return {
        cam: { x: a.cam.x, y: a.cam.y, k: a.cam.k },
        chalk: [a.at[2 * chalkIdx], a.at[2 * chalkIdx + 1]],
        ridgeScreen: [a.X(ridgeIdx), a.Y(ridgeIdx)],
        updates: a.updates,
      };
    });

    // Hold a drag on Limestone Ridge while archive mutations arrive
    await page.mouse.move(frameRect.x + before.ridgeScreen[0], frameRect.y + before.ridgeScreen[1]);
    await page.mouse.down();
    await page.mouse.move(frameRect.x + before.ridgeScreen[0] + 18, frameRect.y + before.ridgeScreen[1] + 12, { steps: 4 });

    // Perform write, rename, move, and remove directly in the archive (outside this window)
    await fsp.writeFile(
      path.join(notesRoot, 'Quarry', 'Fresh Vein.md'),
      '# Fresh Vein\n\nNew vein connected to [[Limestone Ridge]].\n',
      'utf8',
    );
    await fsp.rename(
      path.join(notesRoot, 'Quarry', 'Chalk Seam.md'),
      path.join(notesRoot, 'Quarry', 'Chalk Bed.md'),
    );
    await fsp.rename(
      path.join(notesRoot, 'Harbor', 'Tide Gauge.md'),
      path.join(notesRoot, 'Quarry', 'Tide Gauge.md'),
    );
    await fsp.unlink(path.join(notesRoot, 'Harbor', 'Dry Dock.md'));

    // Wait for the live update to flow into the SAME Atlas frame while drag is still held
    await f.waitForFunction(() => {
      const a = window.graph.atlas;
      const ids = new Set(a.nodes.map(n => n.id));
      return ids.has('note:Quarry/Fresh Vein.md')
        && ids.has('note:Quarry/Chalk Bed.md')
        && ids.has('note:Quarry/Tide Gauge.md')
        && !ids.has('note:Quarry/Chalk Seam.md')
        && !ids.has('note:Harbor/Dry Dock.md');
    }, null, { timeout: 15000 });

    // Release the drag
    await page.mouse.up();
    await f.waitForFunction(() => !window.graph.atlas.moving && !window.graph.atlas.travels, null, { timeout: 12000 });

    const sameIframe = await page.evaluate(() => {
      const frames = document.querySelectorAll('#graph-host iframe');
      return frames.length === 1 && frames[0] === window.__atlasFrame;
    });
    assert.equal(sameIframe, true, 'Atlas must keep the exact same single iframe element across live updates');

    const after = await f.evaluate(() => {
      const a = window.graph.atlas;
      const freshIdx = a.nodes.findIndex(n => n.id === 'note:Quarry/Fresh Vein.md');
      const ridgeIdx = a.nodes.findIndex(n => n.id === 'note:Quarry/Limestone Ridge.md');
      const bedIdx = a.nodes.findIndex(n => n.id === 'note:Quarry/Chalk Bed.md');
      const movedIdx = a.nodes.findIndex(n => n.id === 'note:Quarry/Tide Gauge.md');
      const hasNewLink = a.edges.some(
        e => (e.source === freshIdx && e.target === ridgeIdx) || (e.source === ridgeIdx && e.target === freshIdx),
      );
      const orchardIdx = a.lands.findIndex(l => l.id === 'Orchard');
      return {
        cam: { x: a.cam.x, y: a.cam.y, k: a.cam.k },
        freshLand: a.nodes[freshIdx]?.land,
        movedLand: a.nodes[movedIdx]?.land,
        hasNewLink,
        bedPos: [a.at[2 * bedIdx], a.at[2 * bedIdx + 1]],
        orchardHue: a.arranged.chosenHueOfLand(orchardIdx),
        updates: a.updates,
      };
    });

    assert.ok(
      Math.abs(after.cam.x - before.cam.x) < 1e-3
        && Math.abs(after.cam.y - before.cam.y) < 1e-3
        && Math.abs(after.cam.k - before.cam.k) < 1e-4,
      `zoomed view must not shift during live update: before=${JSON.stringify(before.cam)} after=${JSON.stringify(after.cam)}`,
    );
    assert.equal(after.freshLand, 'Quarry', 'new note must belong to Quarry');
    assert.equal(after.movedLand, 'Quarry', 'moved note must belong to Quarry');
    assert.equal(after.hasNewLink, true, 'link from new note to Limestone Ridge must be drawn');
    const renameDrift = Math.hypot(after.bedPos[0] - before.chalk[0], after.bedPos[1] - before.chalk[1]);
    assert.ok(renameDrift < 45, `renamed note should stay near its old place (drift=${renameDrift.toFixed(1)})`);
    assert.equal(after.orchardHue, 2, 'user colour must survive live update');

    // Ctrl+Z still undoes Orchard's colour after the live update!
    await page.evaluate(() => document.getElementById('main')?.focus());
    await page.keyboard.press('Control+z');
    await f.waitForFunction(() => {
      const a = window.graph.atlas;
      return a.arranged.chosenHueOfLand(a.lands.findIndex(l => l.id === 'Orchard')) === null;
    }, null, { timeout: 5000 });

    // Only-this stays active across a live note addition too
    const qBox = await f.evaluate(() => {
      const a = window.graph.atlas;
      const qi = a.lands.findIndex(l => l.id === 'Quarry');
      const b = a.names.boxes.find(x => x[0] === qi);
      return b ? { x: (b[1] + b[3]) / 2, y: (b[2] + b[4]) / 2 } : null;
    });
    assert.ok(qBox, 'Quarry label must be visible');
    await f.locator('#gl').click({ button: 'right', position: { x: qBox.x, y: qBox.y } });
    await f.locator('#land-menu .lm-act', { hasText: 'Only this' }).click();
    await f.waitForFunction(() => window.graph.atlas.arranged.userOnlyLand() >= 0, null, { timeout: 5000 });
    await fsp.writeFile(path.join(notesRoot, 'Quarry', 'Marl Shelf.md'), '# Marl Shelf\n\nAnother Quarry note.\n', 'utf8');
    await f.waitForFunction(() => window.graph.atlas.nodes.some(n => n.id === 'note:Quarry/Marl Shelf.md'), null, { timeout: 15000 });
    const onlyAfter = await f.evaluate(() => {
      const a = window.graph.atlas;
      const idx = a.arranged.userOnlyLand();
      return idx >= 0 ? a.lands[idx]?.id : null;
    });
    assert.equal(onlyAfter, 'Quarry', 'Only-this must remain on Quarry across live update');
    await page.keyboard.press('Escape');
    await f.waitForFunction(() => window.graph.atlas.arranged.userOnlyLand() === -1, null, { timeout: 5000 });
  });

  await runner.check('300 notes written within 10 seconds coalesce into few updates on the same iframe with no frame over 100 ms', async () => {
    const startUpdates = await f.evaluate(() => window.graph.atlas.updates);

    // Measure main-thread frame gaps & longtasks in both Atlas frame and parent shell throughout the burst
    await page.evaluate(() => {
      window.__parentLong = { max: 0, over100: 0 };
      try {
        window.__parentObs = new PerformanceObserver(list => {
          for (const e of list.getEntries()) {
            if (e.duration > window.__parentLong.max) window.__parentLong.max = e.duration;
            if (e.duration > 100) window.__parentLong.over100++;
          }
        });
        window.__parentObs.observe({ type: 'longtask', buffered: false });
      } catch {}
    });
    await f.evaluate(() => {
      window.__frameProbe = { active: true, maxGap: 0, over100: 0, maxLong: 0, longOver100: 0, last: performance.now() };
      try {
        window.__frameObs = new PerformanceObserver(list => {
          for (const e of list.getEntries()) {
            if (e.duration > window.__frameProbe.maxLong) window.__frameProbe.maxLong = e.duration;
            if (e.duration > 100) window.__frameProbe.longOver100++;
          }
        });
        window.__frameObs.observe({ type: 'longtask', buffered: false });
      } catch {}
      const tick = now => {
        const p = window.__frameProbe;
        if (!p.active) return;
        const dt = now - p.last;
        p.last = now;
        if (dt > p.maxGap) p.maxGap = dt;
        if (dt > 100) p.over100++;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });

    // Write 300 notes across 3 folders in 20 bursts spaced 300 ms apart (~6 s total, well within 10 s)
    const targetFolders = ['Quarry', 'Harbor', 'Orchard'];
    for (let batch = 0; batch < 20; batch++) {
      await Promise.all(
        Array.from({ length: 15 }, (_, j) => {
          const n = batch * 15 + j + 1;
          const folder = targetFolders[n % targetFolders.length];
          return fsp.writeFile(
            path.join(notesRoot, folder, `Field Record ${String(n).padStart(3, '0')}.md`),
            `# Field Record ${n}\n\nSurvey entry ${n} in ${folder}.\n`,
            'utf8',
          );
        }),
      );
      await new Promise(r => setTimeout(r, 300));
    }

    // Wait for the final coalesced update to include all 300 new notes
    await f.waitForFunction(
      () => window.graph.atlas.nodes.filter(n => n.id.includes('Field Record ')).length === 300,
      null,
      { timeout: 25000 },
    );

    const parentLong = await page.evaluate(() => {
      try { window.__parentObs?.disconnect(); } catch {}
      return window.__parentLong;
    });
    const probe = await f.evaluate(() => {
      window.__frameProbe.active = false;
      try { window.__frameObs?.disconnect(); } catch {}
      return {
        maxGap: window.__frameProbe.maxGap,
        over100: window.__frameProbe.over100,
        maxLong: window.__frameProbe.maxLong,
        longOver100: window.__frameProbe.longOver100,
        updates: window.graph.atlas.updates,
        maxUpdateMs: window.graph.atlas.maxUpdateMs,
      };
    });
    const sameIframe = await page.evaluate(() => {
      const frames = document.querySelectorAll('#graph-host iframe');
      return frames.length === 1 && frames[0] === window.__atlasFrame;
    });
    const deltaUpdates = probe.updates - startUpdates;
    assert.equal(sameIframe, true, '300-note burst must stay on the exact same iframe');
    assert.ok(deltaUpdates >= 1 && deltaUpdates <= 8, `expected coalesced updates (1..8) for 300 notes, got ${deltaUpdates}`);
    assert.ok(
      probe.maxUpdateMs <= 100 && probe.maxLong <= 100 && parentLong.max <= 100,
      `expected no frame/task over 100 ms during 300-note burst, got maxUpdateMs=${probe.maxUpdateMs.toFixed(1)} ms, maxLong=${probe.maxLong.toFixed(1)} ms, parentLong=${parentLong.max.toFixed(1)} ms, maxGap=${probe.maxGap.toFixed(1)} ms (over100=${probe.over100})`,
    );
  });

  await runner.check('older drawing (Uranographia) swaps softly at the same view when the archive changes', async () => {
    await page.evaluate(async () => {
      const { store } = await import('/ui/js/store.js');
      await store.set('graph.of.mordant', 'celestial', { immediate: true });
    });
    await page.goto('about:blank');
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => document.getElementById('graph-host')?.dataset.graph === 'celestial' && document.getElementById('graph-host')?.dataset.state === 'ready',
      null,
      { timeout: 30000 },
    );

    // Zoom in on Uranographia so view differs from home
    await page.keyboard.press('+');
    await page.keyboard.press('+');
    await page.waitForTimeout(250);
    const beforeView = await page.evaluate(() => {
      const f = document.querySelector('#graph-host iframe:not([hidden])');
      window.__oldCelestial = f;
      return f?.contentWindow?.graph?.view?.() ?? null;
    });
    assert.ok(beforeView != null, 'Uranographia must report a view');

    // Add a note -> triggers coalesced shadow swap on Uranographia
    await fsp.writeFile(path.join(notesRoot, 'Orchard', 'Late Graft.md'), '# Late Graft\n\nSpring note.\n', 'utf8');
    await page.waitForFunction(
      () => {
        const frames = [...document.querySelectorAll('#graph-host iframe')];
        return frames.length === 1 && frames[0] !== window.__oldCelestial && document.getElementById('graph-host')?.dataset.state === 'ready';
      },
      null,
      { timeout: 25000 },
    );
    const afterView = await page.evaluate(() => {
      const f = document.querySelector('#graph-host iframe:not([hidden])');
      return f?.contentWindow?.graph?.view?.() ?? null;
    });
    assert.ok(afterView != null, 'swapped Uranographia must report a view');
    // Compare numeric fields of the restored view
    for (const key of Object.keys(beforeView)) {
      if (typeof beforeView[key] === 'number' && typeof afterView[key] === 'number') {
        assert.ok(Math.abs(afterView[key] - beforeView[key]) < 0.15, `swapped Uranographia view.${key} drifted: ${beforeView[key]} -> ${afterView[key]}`);
      }
    }
    assert.equal(pageErrors.length, 0, `no page errors expected: ${pageErrors.join('; ')}`);
  });

  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
}

runner.finish();

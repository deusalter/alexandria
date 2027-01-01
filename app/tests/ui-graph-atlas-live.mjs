#!/usr/bin/env node
// Live archive updates in the Graph:
// 1. Write, rename, move, and remove notes while Atlas is open, zoomed in, with a drag held:
//    same iframe element, view unchanged, new note in map with link, renamed note keeps its place,
//    moved note joins destination land, removed note gone, Only-this and Ctrl+Z stack preserved.
// 2. 300 notes written within 10 seconds coalesce into few updates on the same iframe with no frame > 100 ms.
// 3. Older drawing (Uranographia) coalesces and swaps softly at the same view when the archive changes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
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

  await runner.check('gather released cleanly by Ctrl+Z after a live update; dragged group brings note along and reload keeps it', async () => {
    // Open a clean Atlas page with distinct lands and verify gather + overlays across live update
    const srv2 = await startRealServer();
    try {
      const root2 = path.join(srv2.archiveDir, 'memory', 'notes');
      for (const [folder, titles] of Object.entries({
        Novel: ['Mira', 'Harbor Steps', 'Silt Gauge', 'South Lock'],
        Garden: ['Bed 2', 'Cold Frame', 'Rain Barrel', 'Seed Tin'],
        Workshop: ['Lathe Bench', 'Plane Iron', 'Glue Pot', 'Chisel Roll'],
      })) {
        const dir = path.join(root2, folder);
        await fsp.mkdir(dir, { recursive: true });
        for (const title of titles) {
          const link = title === 'Mira' ? '\n\nSee [[Harbor Steps]].\n' : '';
          await fsp.writeFile(path.join(dir, `${title}.md`), `# ${title}\n\nNotes for ${title}.${link}\n`, 'utf8');
        }
      }
      const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx2, srv2);
      const p2 = await ctx2.newPage();
      try {
        await p2.goto(`${srv2.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
        const f2 = await waitAtlasReady(p2);

        // 1. Apply persistent overlays (ring, point, light, colour, shut) + a separate gather batch on top
        const d1 = await p2.evaluate(() =>
          window.alexandria.direct([{
            agent: 'claude',
            verb: 'graph.direct',
            target: {},
            params: {
              list: [
                { agent: 'claude', verb: 'colour', target: { land: 'Garden' }, params: { colour: 'cobalt' } },
                { agent: 'claude', verb: 'shut', target: { land: 'Workshop' }, params: {} },
                { agent: 'claude', verb: 'ring', target: { land: 'Novel' }, params: { label: 'Novel arc' } },
                { agent: 'claude', verb: 'point', target: { node: 'note:Novel/Harbor Steps.md' }, params: { text: 'Opening scene' } },
                { agent: 'claude', verb: 'light', target: { node: 'note:Novel/Harbor Steps.md' }, params: { neighbours: true } },
              ],
            },
            reason: 'Apply overlays before gather.',
          }]),
        );
        assert.equal(d1[0].status, 'sent', `first direct batch must send: ${JSON.stringify(d1)}`);
        await p2.waitForFunction(() => window.alexandria.log.at(-1)?.status === 'applied', null, { timeout: 8000 });

        const d2 = await p2.evaluate(() =>
          window.alexandria.direct([{
            agent: 'claude',
            verb: 'graph.direct',
            target: {},
            params: {
              list: [
                {
                  agent: 'claude',
                  verb: 'gather',
                  target: { nodes: ['note:Novel/Mira.md', 'note:Garden/Bed 2.md'] },
                  params: { name: 'Crossing' },
                },
              ],
            },
            reason: 'Compare Mira and Bed 2 across folders.',
          }]),
        );
        assert.equal(d2[0].status, 'sent', `gather direct batch must send: ${JSON.stringify(d2)}`);
        await p2.waitForFunction(() => window.alexandria.log.at(-1)?.status === 'applied', null, { timeout: 8000 });
        await f2.waitForFunction(() => window.graph.atlas.arranged.state().gathers.length === 1 && !window.graph.atlas.moving, null, { timeout: 15000 });

        // 2. Write a new note anywhere and wait for the live update to arrive on the same iframe
        const beforeUpdates = await f2.evaluate(() => window.graph.atlas.updates);
        await fsp.writeFile(path.join(root2, 'Garden', 'Compost Heap.md'), '# Compost Heap\n\nAutumn leaves.\n', 'utf8');
        await f2.waitForFunction(
          prev => window.graph.atlas.updates > prev && window.graph.atlas.nodes.some(n => n.id === 'note:Garden/Compost Heap.md'),
          beforeUpdates,
          { timeout: 20000 },
        );

        // Verify all active overlays survived the live update cleanly
        const overlays = await f2.evaluate(() => {
          const st = window.graph.atlas.arranged.state();
          return {
            gathers: st.gathers.length,
            rings: st.rings.length,
            points: st.points.length,
            lit: st.lit ? st.lit.size : 0,
            shut: st.shut.size,
            landColours: st.landColours.size,
          };
        });
        assert.equal(overlays.gathers, 1, 'gather must survive live update');
        assert.equal(overlays.rings, 1, 'ring must survive live update');
        assert.equal(overlays.points, 1, 'point must survive live update');
        assert.ok(overlays.lit > 0, 'light must survive live update');
        assert.equal(overlays.shut, 1, 'shut group must survive live update');
        assert.ok(overlays.landColours >= 1, 'land colour must survive live update');

        // 3. Ctrl+Z to step back the gather (after the live update!)
        await p2.keyboard.press('Control+z');
        await f2.waitForFunction(
          () => window.graph.atlas.arranged.state().gathers.length === 0 && !window.graph.atlas.moving && !window.graph.atlas.travels && window.graph.atlas.tidied,
          null,
          { timeout: 20000 },
        );

        // 4. Drag the Novel group to the right; Mira MUST move along with Novel (not stay pinned behind!)
        const frameRect2 = await p2.locator('#graph-host iframe:not([hidden])').boundingBox();
        const novelDrag = await f2.evaluate(() => {
          const a = window.graph.atlas;
          const nk = a.lands.findIndex(l => l.id === 'Novel');
          const b = a.names.boxes.find(x => x[0] === nk);
          const mi = a.nodes.findIndex(n => n.id === 'note:Novel/Mira.md');
          return b ? {
            x: (b[1] + b[3]) / 2,
            y: (b[2] + b[4]) / 2,
            miraX: a.at[2 * mi],
            miraY: a.at[2 * mi + 1],
            novelX: a.at[2 * (a.nodes.length + nk)],
            novelY: a.at[2 * (a.nodes.length + nk) + 1],
          } : null;
        });
        assert.ok(novelDrag, 'Novel label box must be present');
        const sx = frameRect2.x + novelDrag.x, sy = frameRect2.y + novelDrag.y;
        await p2.mouse.move(sx, sy);
        await p2.mouse.down();
        await p2.mouse.move(sx + 160, sy - 20, { steps: 10 });
        await p2.mouse.up();
        await f2.waitForFunction(() => !window.graph.atlas.moving, null, { timeout: 20000 });

        const checkMiraInNovel = async (frame, label) => {
          const pos = await frame.evaluate(() => {
            const a = window.graph.atlas;
            const nk = a.lands.findIndex(l => l.id === 'Novel');
            const mi = a.nodes.findIndex(n => n.id === 'note:Novel/Mira.md');
            const l = a.lands[nk];
            const nx = a.at[2 * (a.nodes.length + nk)], ny = a.at[2 * (a.nodes.length + nk) + 1];
            const mx = a.at[2 * mi], my = a.at[2 * mi + 1];
            return { dist: Math.hypot(mx - nx, my - ny), r: l.r, nx, mx };
          });
          assert.ok(
            pos.dist <= pos.r + 55,
            `${label}: Mira must stay inside Novel (dist=${pos.dist.toFixed(1)}, Novel r=${pos.r.toFixed(1)})`,
          );
          return pos;
        };
        const afterDrag = await checkMiraInNovel(f2, 'after drag');
        assert.ok(afterDrag.nx > novelDrag.novelX + 40, 'Novel must have moved right');

        // 5. Reload and verify Mira STILL stays inside Novel (never pinned back at the old gather point)
        await p2.reload({ waitUntil: 'domcontentloaded' });
        const f2Reload = await waitAtlasReady(p2);
        await checkMiraInNovel(f2Reload, 'after reload');

        // 6. Holding a note with the mouse while it is removed from disk lets go cleanly without panning the map
        const holdTarget = await f2Reload.evaluate(() => {
          const a = window.graph.atlas;
          const idx = a.nodes.findIndex(n => n.id === 'note:Garden/Compost Heap.md');
          return idx >= 0 ? { x: a.X(idx), y: a.Y(idx) } : null;
        });
        assert.ok(holdTarget, 'Compost Heap must be on the map');
        const fr = await p2.locator('#graph-host iframe:not([hidden])').boundingBox();
        const hx = fr.x + holdTarget.x, hy = fr.y + holdTarget.y;
        await p2.mouse.move(hx, hy);
        await p2.mouse.down();
        await p2.mouse.move(hx + 12, hy + 10, { steps: 3 });

        const updBefore = await f2Reload.evaluate(() => window.graph.atlas.updates);
        await fsp.rm(path.join(root2, 'Garden', 'Compost Heap.md'));
        await f2Reload.waitForFunction(
          prev => window.graph.atlas.updates > prev && !window.graph.atlas.nodes.some(n => n.id === 'note:Garden/Compost Heap.md'),
          updBefore,
          { timeout: 20000 },
        );
        const camBeforeMove = await f2Reload.evaluate(() => ({ x: window.graph.atlas.cam.x, y: window.graph.atlas.cam.y, k: window.graph.atlas.cam.k }));
        // Keep dragging with mouse button still held down — view MUST NOT pan!
        await p2.mouse.move(hx + 150, hy + 90, { steps: 8 });
        const camAfterMove = await f2Reload.evaluate(() => ({ x: window.graph.atlas.cam.x, y: window.graph.atlas.cam.y, k: window.graph.atlas.cam.k }));
        await p2.mouse.up();
        assert.ok(
          Math.abs(camAfterMove.x - camBeforeMove.x) < 1e-3 && Math.abs(camAfterMove.y - camBeforeMove.y) < 1e-3,
          `removing held note must let go without panning the view: ${JSON.stringify({ camBeforeMove, camAfterMove })}`,
        );
      } finally {
        await ctx2.close();
      }
    } finally {
      await srv2.stop().catch(() => {});
    }
  });

  await runner.check('Atlas: zooming back out by wheel counts as seeing all of it', async () => {
    const f = await waitAtlasReady(page);
    const box = await page.locator('#graph-host iframe:not([hidden])').boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    await page.evaluate(() => {
      window.__wholeSeen = 0;
      window.addEventListener('message', ev => { if (ev.data?.type === 'graph.whole') window.__wholeSeen++; });
    });
    await page.mouse.move(cx, cy);
    await page.mouse.wheel(0, -360);
    await f.waitForFunction(() => window.graph.away() && window.graph.resting(), null, { timeout: 10000 });
    for (let i = 0; i < 10; i++) {
      if (await f.evaluate(() => !window.graph.away())) break;
      await page.mouse.wheel(0, 360);
      await page.waitForTimeout(40);
    }
    assert.equal(await f.evaluate(() => window.graph.away()), false, 'Atlas wheel zoom-out must clear away');
    assert.ok((await page.evaluate(() => window.__wholeSeen)) >= 1, 'Atlas wheel zoom-out must notify graph.whole');
  });

  await runner.check('older drawing (Uranographia) swaps softly at the same view when the archive changes, and keeps a zoomed view across reload', async () => {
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

    const readCelestialView = () => page.evaluate(() => {
      const f = document.querySelector('#graph-host iframe:not([hidden]):not([data-shadow])');
      const v = f?.contentWindow?.graph?.view?.() ?? null;
      return v?.books ?? v;
    });
    const assertSameView = (a, b, label) => {
      assert.ok(a && b && typeof a.s === 'number' && typeof b.s === 'number', `${label}: views with numeric s must exist`);
      for (const key of ['s', 'k']) {
        assert.ok(Math.abs(b[key] - a[key]) < 0.15, `${label} view.${key} drifted: ${a[key]} -> ${b[key]}`);
      }
      for (const key of ['F', 'U', 'off']) {
        if (Array.isArray(a[key]) && Array.isArray(b[key])) {
          for (let i = 0; i < a[key].length; i++) {
            assert.ok(Math.abs(b[key][i] - a[key][i]) < 0.02, `${label} view.${key}[${i}] drifted: ${a[key][i]} -> ${b[key][i]}`);
          }
        }
      }
    };

    await page.waitForFunction(
      () => document.querySelector('#graph-host iframe:not([hidden]):not([data-shadow])')?.contentWindow?.graph?.resting?.(),
      null,
      { timeout: 10000 },
    );
    const homeView = await readCelestialView();
    assert.ok(homeView != null && typeof homeView.s === 'number', 'Uranographia must report a numeric view.s');

    // 1. Zoom out past default scaleFar() by wheel so view.s differs from home while still seeing all of it:
    //    adding a note triggers a live double-buffered soft swap that must preserve the non-default view.
    const box = await page.locator('#graph-host iframe:not([hidden]):not([data-shadow])').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 600);
    await page.waitForFunction(
      hs => {
        const f = document.querySelector('#graph-host iframe:not([hidden]):not([data-shadow])');
        const g = f?.contentWindow?.graph;
        const v = g?.view?.();
        const s = (v?.books ?? v)?.s;
        return g?.resting?.() && !g.away() && typeof s === 'number' && s < hs * 0.88;
      },
      homeView.s,
      { timeout: 10000 },
    ).catch(async () => {
      const st = await page.evaluate(() => {
        const g = document.querySelector('#graph-host iframe:not([hidden]):not([data-shadow])')?.contentWindow?.graph;
        return { away: g?.away?.(), resting: g?.resting?.(), view: g?.view?.() };
      });
      throw new Error(`step 1 zoom-out did not settle (homeView.s=${homeView.s}): ${JSON.stringify(st)}`);
    });
    const beforeView = await page.evaluate(() => {
      const f = document.querySelector('#graph-host iframe:not([hidden]):not([data-shadow])');
      window.__oldCelestial = f;
      const v = f?.contentWindow?.graph?.view?.() ?? null;
      return v?.books ?? v;
    });
    assert.ok(beforeView.s < homeView.s * 0.88, `expected zoomed-out scale < ${(homeView.s * 0.88).toFixed(1)}, got ${beforeView.s}`);

    await fsp.writeFile(path.join(notesRoot, 'Orchard', 'Late Graft.md'), '# Late Graft\n\nSpring note.\n', 'utf8');
    await page.waitForFunction(
      () => {
        const frames = [...document.querySelectorAll('#graph-host iframe')];
        return frames.length === 1 && !frames[0].dataset.shadow && frames[0] !== window.__oldCelestial && document.getElementById('graph-host')?.dataset.state === 'ready';
      },
      null,
      { timeout: 25000 },
    );
    const afterView = await readCelestialView();
    assertSameView(beforeView, afterView, 'swapped Uranographia (zoomed out)');

    // 2. Zoom IN so view.s > homeView.s * 1.3 (away === true):
    //    live swap defers while zoomed in; leaving to Library, changing the archive (drops frame), and going Back
    //    mounts a fresh Uranographia frame with the new note and restores the exact zoomed-in view.
    await page.evaluate(async () => (await import('/ui/js/places/graph.js')).graphHost.post({ type: 'graph.control', op: 'whole' }));
    await page.waitForFunction(
      hs => {
        const g = document.querySelector('#graph-host iframe:not([hidden]):not([data-shadow])')?.contentWindow?.graph;
        const v = g?.view?.();
        const s = (v?.books ?? v)?.s;
        return g?.resting?.() && typeof s === 'number' && Math.abs(s - hs) < hs * 0.05;
      },
      homeView.s,
      { timeout: 10000 },
    ).catch(async () => {
      const st = await page.evaluate(() => {
        const g = document.querySelector('#graph-host iframe:not([hidden]):not([data-shadow])')?.contentWindow?.graph;
        return { away: g?.away?.(), resting: g?.resting?.(), view: g?.view?.() };
      });
      throw new Error(`step 2 whole did not settle (homeView.s=${homeView.s}): ${JSON.stringify(st)}`);
    });
    await page.evaluate(async () => {
      const { graphHost } = await import('/ui/js/places/graph.js');
      graphHost.post({ type: 'graph.control', op: 'nearer' });
      graphHost.post({ type: 'graph.control', op: 'nearer' });
    });
    await page.waitForFunction(
      hs => {
        const f = document.querySelector('#graph-host iframe:not([hidden]):not([data-shadow])');
        const g = f?.contentWindow?.graph;
        const v = g?.view?.();
        const s = (v?.books ?? v)?.s;
        return g?.resting?.() && g.away() && typeof s === 'number' && s > hs * 1.3;
      },
      homeView.s,
      { timeout: 10000 },
    ).catch(async () => {
      const st = await page.evaluate(() => {
        const g = document.querySelector('#graph-host iframe:not([hidden]):not([data-shadow])')?.contentWindow?.graph;
        return { away: g?.away?.(), resting: g?.resting?.(), view: g?.view?.() };
      });
      throw new Error(`step 2 zoom-in did not settle (homeView.s=${homeView.s}): ${JSON.stringify(st)}`);
    });
    const zoomedView = await page.evaluate(() => {
      const f = document.querySelector('#graph-host iframe:not([hidden]):not([data-shadow])');
      window.__zoomedCelestial = f;
      const v = f?.contentWindow?.graph?.view?.() ?? null;
      return v?.books ?? v;
    });
    await page.locator('#places a[href="#library"]').click();
    await page.waitForSelector('.page.library');
    await fsp.writeFile(path.join(notesRoot, 'Orchard', 'Winter Bud.md'), '# Winter Bud\n\nDormant note.\n', 'utf8');
    // Wait for Graph to drop its parked frame after the archive change while away.
    await page.waitForFunction(
      () => document.querySelectorAll('#graph-host iframe').length === 0,
      null,
      { timeout: 20000 },
    );
    await page.goBack();
    await page.waitForFunction(
      () => {
        const frames = [...document.querySelectorAll('#graph-host iframe')];
        return frames.length === 1 && !frames[0].dataset.shadow && frames[0] !== window.__zoomedCelestial
          && document.getElementById('graph-host')?.dataset.state === 'ready'
          && frames[0].contentWindow?.graph?.resting?.();
      },
      null,
      { timeout: 25000 },
    );
    const afterZoomedView = await readCelestialView();
    assert.ok(afterZoomedView.s > homeView.s * 1.3, `expected restored zoomed scale > ${(homeView.s * 1.3).toFixed(1)}, got ${afterZoomedView.s}`);
    assertSameView(zoomedView, afterZoomedView, 'reloaded Uranographia (zoomed in)');
    assert.equal(pageErrors.length, 0, `no page errors expected: ${pageErrors.join('; ')}`);
  });

  await runner.check('live edit that changes only a tie sentence updates the open Atlas and its open link card', async () => {
    const dirTie = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-atlas-tie-why-'));
    const rootTie = path.join(dirTie, 'memory', 'notes');
    await fsp.mkdir(path.join(rootTie, 'Harbor'), { recursive: true });
    await fsp.mkdir(path.join(rootTie, 'Quarry'), { recursive: true });
    await fsp.writeFile(
      path.join(rootTie, 'Quarry', 'North Lantern.md'),
      '# North Lantern\n\nCoastal signal lamp above the quarry cliff.\n',
      'utf8',
    );
    const watchPath = path.join(rootTie, 'Harbor', 'Spring Log.md');
    await fsp.writeFile(
      watchPath,
      '# Spring Log\n\nIn spring the morning tide passed North Lantern in calm water.\n',
      'utf8',
    );
    const srvTie = await startRealServer({ archiveDir: dirTie, keepArchive: true });
    const ctxTie = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await authenticateContext(ctxTie, srvTie);
      const pTie = await ctxTie.newPage();
      await pTie.goto(`${srvTie.baseUrl}/ui/index.html?theme=proof&light=night&nohint#graph`, { waitUntil: 'domcontentloaded' });
      const fTie = await waitAtlasReady(pTie);

      const edgeIdx = await fTie.evaluate(() => {
        const a = window.graph.atlas;
        return a.edges.findIndex(e => e.kind === 'mentions' && /morning tide/i.test(e.why || ''));
      });
      assert.ok(edgeIdx >= 0, 'expected mentions edge carrying the initial sentence');

      await pTie.evaluate(async (idx) => {
        const { graphHost } = await import('/ui/js/places/graph.js');
        graphHost.post({ type: 'graph.control', op: 'link', id: String(idx) });
      }, edgeIdx);
      await pTie.waitForSelector('.gc:not([hidden]) .gc-why', { timeout: 8000 });
      const beforeWhy = await pTie.locator('.gc .gc-why').textContent();
      assert.match(beforeWhy || '', /morning tide/i, `expected initial link card quote, got "${beforeWhy}"`);

      // Alter ONLY the sentence around the same mention (same nodes, same lands, same edge endpoints & kind).
      const beforeUpdates = await fTie.evaluate(() => window.graph.atlas.updates);
      await fsp.writeFile(
        watchPath,
        '# Spring Log\n\nIn autumn the gale swept past North Lantern at dusk.\n',
        'utf8',
      );
      await fTie.waitForFunction(
        prev => window.graph.atlas.updates > prev && window.graph.atlas.edges.some(e => e.kind === 'mentions' && /gale swept/i.test(e.why || '')),
        beforeUpdates,
        { timeout: 20000 },
      );
      await pTie.waitForFunction(
        () => /gale swept/i.test(document.querySelector('.gc .gc-why')?.textContent || ''),
        null,
        { timeout: 8000 },
      );
      const afterWhy = await pTie.locator('.gc .gc-why').textContent();
      assert.match(afterWhy || '', /gale swept/i, `open link card must quote the updated sentence, got "${afterWhy}"`);
      assert.ok(!/morning tide/i.test(afterWhy || ''), `open link card must no longer quote the old sentence: "${afterWhy}"`);
    } finally {
      await ctxTie.close();
      await srvTie.stop(false).catch(() => {});
      fs.rmSync(dirTie, { recursive: true, force: true, maxRetries: 5 });
    }
  });

  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
}

runner.finish();

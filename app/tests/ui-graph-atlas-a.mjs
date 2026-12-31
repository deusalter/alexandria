#!/usr/bin/env node
// Atlas UI suite A: ready & settled, non-overlapping lands with cross-folder mentions,
// hover lights neighbours (and shows 5 tied titles with room), edge-safe titles at 1280x800,
// note drag (tied follows, zero text selection, persists across reload), land drag (others make room),
// land click -> #way breadcrumb, places file persistence + minimal shift on reopen + new note in its land,
// and press -> card -> second press -> opens.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;

async function waitAtlasSettled(page) {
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
  const noteRoot = path.join(srv.archiveDir, 'memory', 'notes');

  // Seed invented folders with explicit links (5 ties on Limestone Ridge) + unlinked cross-folder mentions
  const folders = {
    Quarry: [
      ['Limestone Ridge', 'Main seam linked to [[Quarry/Chalk Seam]], [[Quarry/Sluice Gate]], [[Quarry/Drainage Weir]], [[Quarry/Kiln Chimney]], and [[Harbor/Salt Bridge]].'],
      ['Chalk Seam', 'Upper bench referencing Salt Bridge and North Jetty in field survey records.'],
      ['Sluice Gate', 'Timber watergate controlling runoff down toward Tide Gauge and Beacon Lantern.'],
      ['Drainage Weir', 'Stone weir measured after spring melt beside Limestone Ridge.'],
      ['Kiln Chimney', 'Brick flue above [[Quarry/Chalk Seam]] and [[Quarry/Basalt Bench]].'],
      ['Basalt Bench', 'Dark lower cut linked to [[Quarry/Drainage Weir]].'],
    ],
    Harbor: [
      ['Salt Bridge', 'Tidal span mentioning Limestone Ridge and Sluice Gate in harbour logs.'],
      ['North Jetty', 'Granite pier linked to [[Harbor/Salt Bridge]] and [[Harbor/Tide Gauge]].'],
      ['Tide Gauge', 'Brass gauge mentioning Chalk Seam and [[Harbor/Beacon Lantern]].'],
      ['Beacon Lantern', 'Oil lamp linked to [[Harbor/Dry Dock]] and [[Harbor/North Jetty]].'],
      ['Dry Dock', 'Caulked timber basin linked to [[Harbor/Salt Bridge]].'],
      ['Pilot House', 'Lookout timber shed linked to [[Harbor/Beacon Lantern]].'],
    ],
    Orchard: [
      ['Quince Wall', 'South brick wall linked to [[Orchard/Cider Press]] and [[Orchard/Root Cellar]].'],
      ['Cider Press', 'Oak screw press linked to [[Orchard/Pear Standard]].'],
      ['Root Cellar', 'Cool stone vault linked to [[Orchard/Winter Mulch]].'],
      ['Pear Standard', 'Grafted row linked to [[Orchard/Quince Wall]].'],
      ['Winter Mulch', 'Straw cover linked to [[Orchard/Cider Press]].'],
      ['Stone Cistern', 'Rain barrel linked to [[Orchard/Root Cellar]].'],
    ],
    Foundry: [
      ['Smelt Hearth', 'Clay furnace linked to [[Foundry/Sand Mould]] and [[Foundry/Anvil Block]].'],
      ['Sand Mould', 'Casting floor linked to [[Foundry/Crucible Tongs]].'],
      ['Anvil Block', 'Iron horn linked to [[Foundry/Quench Trough]].'],
      ['Crucible Tongs', 'Forged iron linked to [[Foundry/Smelt Hearth]].'],
      ['Quench Trough', 'Water tank linked to [[Foundry/Sand Mould]].'],
      ['Charcoal Clamp', 'Wood kiln linked to [[Foundry/Anvil Block]].'],
    ],
  };

  for (const [folder, entries] of Object.entries(folders)) {
    const dir = path.join(noteRoot, folder);
    await fsp.mkdir(dir, { recursive: true });
    for (const [title, body] of entries) {
      await fsp.writeFile(path.join(dir, `${title}.md`), `# ${title}\n\n${body}\n`, 'utf8');
    }
  }

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));

  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
  let f = await waitAtlasSettled(page);

  await runner.check('ready & settled, cross-folder mentions stay two non-overlapping lands, and no title is cut off at 1280x800', async () => {
    const info = await f.evaluate(() => {
      const a = window.graph.atlas;
      const hasMentions = a.edges.some(e => e.kind === 'mentions');
      const qi = a.lands.findIndex(l => l.id === 'Quarry');
      const hi = a.lands.findIndex(l => l.id === 'Harbor');
      const boxOf = k => {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const i of a.lands[k].own) {
          const x = a.at[2 * i], y = a.at[2 * i + 1];
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
        return { minX, maxX, minY, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
      };
      const q = boxOf(qi), h = boxOf(hi);
      const overlap = q.minX < h.maxX && q.maxX > h.minX && q.minY < h.maxY && q.maxY > h.minY;
      const clipped = a.names.boxes.filter(([, l, t, r, b]) => l < -2 || r > innerWidth + 2 || t < -2 || b > innerHeight + 2);
      return { hasMentions, overlap, dist: Math.hypot(q.cx - h.cx, q.cy - h.cy), clipped };
    });
    assert.equal(info.hasMentions, true, 'Atlas must carry unlinked mentions edges');
    assert.equal(info.overlap, false, 'Quarry and Harbor must remain two non-overlapping lands despite mentions');
    assert.ok(info.dist > 80, `lands must stay separated (dist=${info.dist})`);
    assert.equal(info.clipped.length, 0, `no title may be cut off at 1280x800: ${JSON.stringify(info.clipped)}`);
  });

  await runner.check('hover lights neighbours and nothing else, and shows tied titles that have room', async () => {
    // Zoom slightly in on Quarry so all 5 tied neighbours have ample room for their titles
    await f.evaluate(() => window.graph.direct([{ agent: 'claude', verb: 'go', target: { land: 'Quarry' }, params: {} }]));
    await f.waitForFunction(() => !window.graph.atlas.travels, null, { timeout: 10000 });

    const target = await f.evaluate(() => {
      const a = window.graph.atlas;
      const idx = a.nodes.findIndex(n => n.id === 'note:Quarry/Limestone Ridge.md');
      const tied = new Set([idx]);
      for (const e of a.edges) {
        if (e.source === idx) tied.add(e.target);
        if (e.target === idx) tied.add(e.source);
      }
      return { idx, x: a.X(idx), y: a.Y(idx), tied: [...tied] };
    });
    assert.ok(target.tied.length >= 6, `Limestone Ridge must have >= 5 ties (got ${target.tied.length - 1})`);

    await f.locator('#gl').hover({ position: { x: target.x, y: target.y } });
    await f.waitForFunction(
      idx => window.graph.atlas.litGoal[idx] === 1 && window.graph.atlas.litGoal.some(v => v === 0),
      target.idx,
      { timeout: 5000 },
    );
    // Let titles fade in for hovered neighbours
    await f.waitForFunction(
      ids => {
        const shown = window.graph.atlas.names.shownTitles();
        return ids.filter(i => shown[i] > 0.1).length >= 5;
      },
      target.tied,
      { timeout: 5000 },
    );

    const checkLit = await f.evaluate(ids => {
      const a = window.graph.atlas;
      const set = new Set(ids);
      let wrongLit = 0, missingLit = 0;
      for (let i = 0; i < a.nodes.length; i++) {
        if (set.has(i) && a.litGoal[i] !== 1) missingLit++;
        if (!set.has(i) && a.litGoal[i] !== 0) wrongLit++;
      }
      const shown = a.names.shownTitles();
      const shownCount = ids.filter(i => shown[i] > 0.1).length;
      return { wrongLit, missingLit, shownCount };
    }, target.tied);
    assert.equal(checkLit.missingLit, 0, 'all tied neighbours must light up');
    assert.equal(checkLit.wrongLit, 0, 'unrelated notes must not light up');
    assert.ok(checkLit.shownCount >= 5, `at least 5 tied titles must show (got ${checkLit.shownCount})`);

    // Move mouse away and return to whole view
    await f.locator('#gl').hover({ position: { x: 8, y: 8 } });
    await f.evaluate(() => window.graph.untouched());
    await f.waitForFunction(() => !window.graph.atlas.travels && !window.graph.atlas.moving, null, { timeout: 10000 });
  });

  await runner.check('places are written to atlas-places.json, reopen moves notes little, and a new note begins in its land', async () => {
    const placesFile = path.join(srv.archiveDir, '.alexandria', 'graph', 'atlas-places.json');
    // Wait until keepPlaces writes atlas-places.json (debounced ~900 ms after settle)
    const startWait = Date.now();
    let saved = null;
    while (Date.now() - startWait < 8000) {
      try {
        const raw = await fsp.readFile(placesFile, 'utf8');
        saved = JSON.parse(raw);
        if (saved?.nodes && Object.keys(saved.nodes).length >= 24) break;
      } catch {}
      await page.waitForTimeout(150);
    }
    assert.ok(saved?.nodes && Object.keys(saved.nodes).length >= 24, 'atlas-places.json must be written on disk');

    const before = await f.evaluate(() => {
      const a = window.graph.atlas;
      return Object.fromEntries(a.nodes.map((n, i) => [n.id, [a.at[2 * i], a.at[2 * i + 1]]]));
    });

    await page.reload({ waitUntil: 'domcontentloaded' });
    f = await waitAtlasSettled(page);
    const after = await f.evaluate(() => {
      const a = window.graph.atlas;
      return Object.fromEntries(a.nodes.map((n, i) => [n.id, [a.at[2 * i], a.at[2 * i + 1]]]));
    });
    let maxMove = 0;
    for (const [id, [x0, y0]] of Object.entries(before)) {
      const [x1, y1] = after[id];
      maxMove = Math.max(maxMove, Math.hypot(x1 - x0, y1 - y0));
    }
    assert.ok(maxMove < 35, `second opening must keep notes close to kept places (maxMove=${maxMove.toFixed(1)})`);

    // Create a brand-new note in Quarry and reload -> it begins inside Quarry's land
    const addRes = await fetch(`${srv.baseUrl}/api/notes/file`, {
      method: 'POST',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder: 'Quarry', title: 'Fresh Core', content: '# Fresh Core\n\nNewly logged limestone core.\n' }),
    });
    assert.equal(addRes.status, 201);
    await page.reload({ waitUntil: 'domcontentloaded' });
    f = await waitAtlasSettled(page);
    const freshPos = await f.evaluate(() => {
      const a = window.graph.atlas;
      const idx = a.nodes.findIndex(n => n.id === 'note:Quarry/Fresh Core.md');
      const qi = a.lands.findIndex(l => l.id === 'Quarry');
      if (idx < 0 || qi < 0) return null;
      const qx = a.at[2 * (a.nodes.length + qi)], qy = a.at[2 * (a.nodes.length + qi) + 1];
      return { dist: Math.hypot(a.at[2 * idx] - qx, a.at[2 * idx + 1] - qy), radius: Math.max(a.lands[qi].r * 2.2, 180) };
    });
    assert.ok(freshPos, 'new note must appear in Atlas');
    assert.ok(freshPos.dist < freshPos.radius, `new note must begin inside Quarry (dist=${freshPos.dist.toFixed(1)})`);
  });

  await runner.check('dragging a note moves it, tied notes follow, zero text selected, and dragged place persists across reload', async () => {
    const pick = await f.evaluate(() => {
      const a = window.graph.atlas;
      const idx = a.nodes.findIndex(n => n.id === 'note:Orchard/Quince Wall.md');
      const nb = a.nodes.findIndex(n => n.id === 'note:Orchard/Cider Press.md');
      return {
        idx, nb,
        sx: a.X(idx), sy: a.Y(idx),
        wx0: a.at[2 * idx], wy0: a.at[2 * idx + 1],
        nbx0: a.at[2 * nb], nby0: a.at[2 * nb + 1],
      };
    });
    const box = await page.locator('#graph-host iframe:not([hidden])').boundingBox();
    const x0 = box.x + pick.sx, y0 = box.y + pick.sy;
    const x1 = x0 + 95, y1 = y0 - 55;
    await page.mouse.move(x0, y0);
    await page.mouse.down();
    for (let s = 1; s <= 10; s++) {
      await page.mouse.move(x0 + ((x1 - x0) * s) / 10, y0 + ((y1 - y0) * s) / 10);
      await page.waitForTimeout(20);
    }
    const selParent = await page.evaluate(() => String(window.getSelection?.() || ''));
    const selFrame = await f.evaluate(() => String(window.getSelection?.() || ''));
    assert.equal(selParent, '', 'dragging must not select text in parent');
    assert.equal(selFrame, '', 'dragging must not select text in iframe');

    const mid = await f.evaluate(({ idx, nb }) => {
      const a = window.graph.atlas;
      return { wx: a.at[2 * idx], wy: a.at[2 * idx + 1], nbx: a.at[2 * nb], nby: a.at[2 * nb + 1] };
    }, pick);
    await page.mouse.up();
    await f.waitForFunction(() => !window.graph.atlas.moving, null, { timeout: 15000 });

    const movedNode = Math.hypot(mid.wx - pick.wx0, mid.wy - pick.wy0);
    const movedNb = Math.hypot(mid.nbx - pick.nbx0, mid.nby - pick.nby0);
    assert.ok(movedNode > 40, `dragged note must move (moved=${movedNode.toFixed(1)})`);
    assert.ok(movedNb > 2, `tied neighbour must follow dragged note (moved=${movedNb.toFixed(1)})`);

    const settledPos = await f.evaluate(idx => [window.graph.atlas.at[2 * idx], window.graph.atlas.at[2 * idx + 1]], pick.idx);
    // Wait until keepPlaces writes the dragged note's new coordinates to atlas-places.json
    const placesFile = path.join(srv.archiveDir, '.alexandria', 'graph', 'atlas-places.json');
    const tSave = Date.now();
    while (Date.now() - tSave < 8000) {
      try {
        const saved = JSON.parse(await fsp.readFile(placesFile, 'utf8'));
        const pt = saved?.nodes?.['note:Orchard/Quince Wall.md'];
        if (pt && Math.hypot(pt[0] - settledPos[0], pt[1] - settledPos[1]) < 5) break;
      } catch {}
      await page.waitForTimeout(100);
    }
    await page.reload({ waitUntil: 'domcontentloaded' });
    f = await waitAtlasSettled(page);
    const reloadedPos = await f.evaluate(idx => [window.graph.atlas.at[2 * idx], window.graph.atlas.at[2 * idx + 1]], pick.idx);
    const drift = Math.hypot(reloadedPos[0] - settledPos[0], reloadedPos[1] - settledPos[1]);
    assert.ok(drift < 45, `dragged note must stay where let go after reload (drift=${drift.toFixed(1)})`);
  });

  await runner.check('dragging a land onto another settles quickly, stays where dropped, others make room, and Step back restores all', async () => {
    const before = await f.evaluate(() => {
      const a = window.graph.atlas;
      const n = a.nodes.length;
      const fi = a.lands.findIndex(l => l.id === 'Foundry');
      const oi = a.lands.findIndex(l => l.id === 'Orchard');
      const fb = a.names.boxes.find(b => b[0] === fi);
      return {
        fi, oi,
        fx: fb ? (fb[1] + fb[3]) / 2 : a.X(n + fi),
        fy: fb ? (fb[2] + fb[4]) / 2 : a.Y(n + fi),
        oxScreen: a.X(n + oi),
        oyScreen: a.Y(n + oi),
        allBefore: a.lands.map((l, k) => [a.at[2 * (n + k)], a.at[2 * (n + k) + 1]]),
      };
    });
    const box = await page.locator('#graph-host iframe:not([hidden])').boundingBox();
    const x0 = box.x + before.fx, y0 = box.y + before.fy;
    const x1 = box.x + before.oxScreen, y1 = box.y + before.oyScreen;
    await page.mouse.move(x0, y0);
    await page.mouse.down();
    for (let s = 1; s <= 12; s++) {
      await page.mouse.move(x0 + ((x1 - x0) * s) / 12, y0 + ((y1 - y0) * s) / 12);
    }
    // Release immediately while still overlapping Orchard (no pause before mouse.up)
    const droppedAt = await f.evaluate(({ fi, x0_, y0_, x1_, y1_ }) => {
      const a = window.graph.atlas;
      const n = a.nodes.length;
      const dx = (x1_ - x0_) / a.cam.k, dy = (y1_ - y0_) / a.cam.k;
      return [a.at[2 * (n + fi)], a.at[2 * (n + fi) + 1], dx, dy];
    }, { fi: before.fi, x0_: x0, y0_: y0, x1_: x1, y1_: y1 });
    await page.mouse.up();
    // (1) moving clears within a few seconds
    await f.waitForFunction(() => !window.graph.atlas.moving, null, { timeout: 6000 });

    const after = await f.evaluate(({ fi, oi }) => {
      const a = window.graph.atlas;
      const n = a.nodes.length;
      return {
        fwx: a.at[2 * (n + fi)], fwy: a.at[2 * (n + fi) + 1],
        owx: a.at[2 * (n + oi)], owy: a.at[2 * (n + oi) + 1],
      };
    }, before);
    const expectedDropX = before.allBefore[before.fi][0] + droppedAt[2];
    const expectedDropY = before.allBefore[before.fi][1] + droppedAt[3];
    const dropDrift = Math.hypot(after.fwx - expectedDropX, after.fwy - expectedDropY);
    const fMove = Math.hypot(after.fwx - before.allBefore[before.fi][0], after.fwy - before.allBefore[before.fi][1]);
    const oMove = Math.hypot(after.owx - before.allBefore[before.oi][0], after.owy - before.allBefore[before.oi][1]);
    assert.ok(fMove > 50, `dragged land Foundry must move (moved=${fMove.toFixed(1)})`);
    assert.ok(oMove > 5, `neighbour land Orchard must make room (moved=${oMove.toFixed(1)})`);
    // (2) dropped land stays where mouse let it go (within 2 units)
    assert.ok(dropDrift <= 2, `dropped land Foundry must stay where released within 2 units (drift=${dropDrift.toFixed(2)})`);

    // (3) Step back brings every land back to its old place
    const stepped = await f.evaluate(() => window.graph.stepBack());
    assert.equal(stepped, true, 'Step back must undo the land drag');
    await f.waitForFunction(() => !window.graph.atlas.moving, null, { timeout: 8000 });
    const restored = await f.evaluate(() => {
      const a = window.graph.atlas;
      const n = a.nodes.length;
      return a.lands.map((_, k) => [a.at[2 * (n + k)], a.at[2 * (n + k) + 1]]);
    });
    let maxBackDrift = 0;
    for (let k = 0; k < before.allBefore.length; k++) {
      maxBackDrift = Math.max(maxBackDrift, Math.hypot(restored[k][0] - before.allBefore[k][0], restored[k][1] - before.allBefore[k][1]));
    }
    assert.ok(maxBackDrift < 4, `Step back must return every land to its old place (maxDrift=${maxBackDrift.toFixed(2)})`);
  });

  await runner.check('pressing a land name goes there with #way at top, and press -> card -> second press -> opens', async () => {
    const qBox = await f.evaluate(() => {
      const a = window.graph.atlas;
      const k = a.lands.findIndex(l => l.id === 'Quarry');
      const b = a.names.boxes.find(x => x[0] === k);
      return b ? { x: (b[1] + b[3]) / 2, y: (b[2] + b[4]) / 2 } : null;
    });
    assert.ok(qBox, 'Quarry title box must exist');
    await f.locator('#gl').click({ position: { x: qBox.x, y: qBox.y } });
    await f.locator('#way button[aria-current="location"]').waitFor({ state: 'visible', timeout: 8000 });
    const wayText = await f.locator('#way').textContent();
    assert.ok(wayText.includes('All') && wayText.includes('Quarry'), `#way must show All and Quarry, got "${wayText}"`);

    await f.waitForFunction(() => !window.graph.atlas.travels, null, { timeout: 10000 });

    // First press on Limestone Ridge -> card opens
    const pos1 = await f.evaluate(() => {
      const a = window.graph.atlas;
      const idx = a.nodes.findIndex(n => n.id === 'note:Quarry/Limestone Ridge.md');
      return { idx, x: a.X(idx), y: a.Y(idx) };
    });
    await f.locator('#gl').click({ position: { x: pos1.x, y: pos1.y } });
    await page.locator('.gc:not([hidden])').waitFor({ state: 'visible', timeout: 6000 });
    const cardTitle = await page.locator('.gc .gc-head h2').textContent();
    assert.equal(cardTitle.trim(), 'Limestone Ridge');

    // Wait for aside() glide to finish, then second press on the same note -> opens it!
    await f.waitForFunction(() => !window.graph.atlas.travels, null, { timeout: 10000 });
    const pos2 = await f.evaluate(idx => ({ x: window.graph.atlas.X(idx), y: window.graph.atlas.Y(idx) }), pos1.idx);
    await f.locator('#gl').click({ position: { x: pos2.x, y: pos2.y } });
    await page.waitForFunction(() => location.hash.includes('Limestone') || location.hash.startsWith('#human-memory'), null, { timeout: 8000 });
    assert.equal(pageErrors.length, 0, `no page errors expected: ${pageErrors.join('; ')}`);
  });

  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
}

runner.finish();

#!/usr/bin/env node
// Atlas land-name ownership & note-card clearance:
// 1. A land's name never stands nearer to another land than to its own, nor floats detached in empty space
//    (checked across 5 and 20 lands with 1-to-8-word folder names at 1280x800, 1920x1080, and 2560x1440,
//    in Proof night, Mordant day, and Legenda).
// 2. When pressing a note in the spot where the right-hand card would open, the card opens beside the spot
//    (never over it), so a second stationary press at the exact same spot opens that note.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();

function seedArchive(folderSpecs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-atlas-name-home-'));
  const notesRoot = path.join(dir, 'memory', 'notes');
  fs.mkdirSync(notesRoot, { recursive: true });
  const allTitles = [];
  for (const spec of folderSpecs) {
    const fdir = path.join(notesRoot, ...spec.name.split('/'));
    fs.mkdirSync(fdir, { recursive: true });
    for (let i = 1; i <= spec.count; i++) {
      const title = `${spec.prefix} ${i}`;
      allTitles.push({ folder: spec.name, title, dir: fdir });
    }
  }
  for (let idx = 0; idx < allTitles.length; idx++) {
    const cur = allTitles[idx];
    const next = allTitles[(idx + 1) % allTitles.length];
    const cross = allTitles[(idx * 7 + 3) % allTitles.length];
    fs.writeFileSync(
      path.join(cur.dir, `${cur.title}.md`),
      `# ${cur.title}\n\nSurvey entry linking [[${next.title}]] and [[${cross.title}]].\n`,
    );
  }
  return dir;
}

const FIVE_LANDS = [
  { name: 'Harbor', prefix: 'Harbor Log', count: 48 },
  { name: 'Grand Archive of the Northern Coast', prefix: 'Northern Entry', count: 42 },
  { name: 'Field Survey Notes from the Eastern Tidal Basin', prefix: 'Tidal Reading', count: 30 },
  { name: 'Old Salt Works', prefix: 'Salt Note', count: 18 },
  { name: 'Quarry', prefix: 'Quarry Seam', count: 24 },
];

const TWENTY_LANDS = [
  { name: 'Harbor', prefix: 'HNote', count: 42 },
  { name: 'Grand Archive of the Northern Coast', prefix: 'GNote', count: 38 },
  { name: 'Field Survey Notes from the Eastern Tidal Basin', prefix: 'FNote', count: 34 },
  { name: 'Chronicle', prefix: 'CNote', count: 30 },
  { name: 'Upper Limestone Quarry', prefix: 'QNote', count: 26 },
  { name: 'Winter Lantern Signals Along the Strait', prefix: 'WNote', count: 24 },
  { name: 'Orchard', prefix: 'ONote', count: 22 },
  { name: 'Foundry Ledger and Castings', prefix: 'LNote', count: 20 },
  { name: 'Saltmarsh', prefix: 'SNote', count: 18 },
  { name: 'Letters from the Old Lighthouse Keeper', prefix: 'KNote', count: 16 },
  { name: 'Charts of the Outer Shoals', prefix: 'MNote', count: 15 },
  { name: 'Botanical Pressing Book', prefix: 'BNote', count: 14 },
  { name: 'Dry Dock Timber Accounts', prefix: 'DNote', count: 13 },
  { name: 'Soundings', prefix: 'PNote', count: 12 },
  { name: 'Glass and Prism Optics', prefix: 'VNote', count: 11 },
  { name: 'Tide Gauge Calibrations by Month', prefix: 'TNote', count: 10 },
  { name: 'River Barge Manifests', prefix: 'RNote', count: 9 },
  { name: 'Almanac', prefix: 'ANote', count: 8 },
  { name: 'High Ridge Weather Observations for Autumn', prefix: 'ENote', count: 7 },
  { name: 'Granite Pier Repairs', prefix: 'ZNote', count: 6 },
];

async function waitAtlasSettled(page) {
  await page.waitForFunction(
    () => document.getElementById('graph-host')?.dataset.graph === 'atlas' && document.getElementById('graph-host')?.dataset.state === 'ready',
    null,
    { timeout: 30000 },
  );
  const fh = await page.locator('#graph-host iframe:not([hidden])').elementHandle();
  const f = await fh.contentFrame();
  await f.waitForFunction(
    () => Boolean(window.graph?.atlas && !window.graph.atlas.skeleton && !window.graph.atlas.moving && !window.graph.atlas.travels && window.graph.atlas.names.boxes.length >= 2),
    null,
    { timeout: 45000 },
  );
  await page.waitForTimeout(160);
  return { fh, f };
}

async function auditLandNames(f) {
  return f.evaluate(() => {
    const a = window.graph.atlas;
    const isAncOf = (anc, k) => {
      for (let cur = k; cur >= 0; cur = a.lands[cur].parent) if (cur === anc) return true;
      return false;
    };
    const bounds = a.lands.map((l, k) => {
      let ll = Infinity, lr = -Infinity, lt = Infinity, lb = -Infinity;
      const walk = (idx) => {
        const x = a.lands[idx];
        for (const i of x.own) {
          const sx = a.X(i), sy = a.Y(i), r = a.size[i] * a.near();
          if (sx - r < ll) ll = sx - r;
          if (sx + r > lr) lr = sx + r;
          if (sy - r < lt) lt = sy - r;
          if (sy + r > lb) lb = sy + r;
        }
        for (const c of x.kids) walk(c);
      };
      walk(k);
      if (ll > lr) { ll = lr = a.X(a.nodes.length + k); lt = lb = a.Y(a.nodes.length + k); }
      return { l: ll, t: lt, r: lr, b: lb, w: Math.max(1, lr - ll), h: Math.max(1, lb - lt) };
    });
    const ptToRect = (px, py, R) => {
      const dx = px < R.l ? R.l - px : px > R.r ? px - R.r : 0;
      const dy = py < R.t ? R.t - py : py > R.b ? py - R.b : 0;
      return Math.hypot(dx, dy);
    };
    const rectToRect = (bl, bt, br, bb, R) => {
      const dx = br < R.l ? R.l - br : bl > R.r ? bl - R.r : 0;
      const dy = bb < R.t ? R.t - bb : bt > R.b ? bt - R.b : 0;
      return Math.hypot(dx, dy);
    };

    const drawn = [];
    const violations = [];
    const labelRects = [];
    for (const [k, info] of a.names.landInfo.entries()) {
      const l = a.lands[k];
      const own = bounds[k];
      const bl = info.x - info.wide / 2, bt = info.y - info.high * 0.45;
      const br = info.x + info.wide / 2, bb = info.y + info.high * 0.45;
      const ownCenterD = ptToRect(info.x, info.y, own);
      const ownEdgeD = rectToRect(bl, bt, br, bb, own);
      let nearestOther = null;
      let minOtherCenterD = Infinity;
      let minOtherEdgeD = Infinity;
      for (let j = 0; j < a.lands.length; j++) {
        if (j === k || a.lands[j].there < 0.05) continue;
        if (l.depth === 0 && a.lands[j].depth > 0) continue;
        if (isAncOf(k, j) || isAncOf(j, k)) continue;
        const other = bounds[j];
        const ocd = ptToRect(info.x, info.y, other);
        const oed = rectToRect(bl, bt, br, bb, other);
        if (ocd < minOtherCenterD) { minOtherCenterD = ocd; nearestOther = a.lands[j].name; }
        if (oed < minOtherEdgeD) minOtherEdgeD = oed;
      }
      const maxCenter = Math.max(82, Math.max(own.w, own.h) * 0.62 + 38);
      const rec = {
        name: l.name,
        text: info.text,
        lines: info.text.split('\n').length,
        px: Math.round(info.px * 10) / 10,
        ownCenterD: Math.round(ownCenterD),
        minOtherCenterD: Number.isFinite(minOtherCenterD) ? Math.round(minOtherCenterD) : null,
        ownEdgeD: Math.round(ownEdgeD),
        minOtherEdgeD: Number.isFinite(minOtherEdgeD) ? Math.round(minOtherEdgeD) : null,
        nearestOther,
      };
      drawn.push(rec);
      labelRects.push({ name: l.name, bl, bt, br, bb });
      if (ownCenterD >= minOtherCenterD) {
        violations.push({ why: 'center nearer to another land', ...rec });
      }
      if (ownEdgeD >= minOtherEdgeD || minOtherEdgeD <= 0) {
        violations.push({ why: 'box nearer to or touching another land', ...rec });
      }
      if (ownEdgeD > 42 || ownCenterD > maxCenter) {
        violations.push({ why: 'detached from own land', maxCenter: Math.round(maxCenter), ...rec });
      }
      if (bl < 2 || br > innerWidth - 2 || bt < 2 || bb > innerHeight - 2) {
        violations.push({ why: 'clipped by viewport', box: [bl, bt, br, bb], W: innerWidth, H: innerHeight, ...rec });
      }
    }
    for (let i = 0; i < labelRects.length; i++) {
      for (let j = i + 1; j < labelRects.length; j++) {
        const A = labelRects[i], B = labelRects[j];
        if (A.bl < B.br && A.br > B.bl && A.bt < B.bb && A.bb > B.bt) {
          violations.push({ why: 'overlapping land names', a: A.name, b: B.name });
        }
      }
    }
    return { W: innerWidth, H: innerHeight, totalLands: a.lands.filter((l) => l.name).length, drawn, violations };
  });
}

const dirs = [];
let srv = null;
let browser = null;

try {
  browser = await launchBrowser();

  // 1. 5 lands (1 to 8 words): every land drawn cleanly beside its own land across 3 viewports and 3 themes.
  const dir5 = seedArchive(FIVE_LANDS);
  dirs.push(dir5);
  srv = await startRealServer({ archiveDir: dir5, keepArchive: true });

  const CASES_5 = [
    { theme: 'proof', light: 'night', vp: { width: 1280, height: 800 } },
    { theme: 'mordant', light: 'day', vp: { width: 1920, height: 1080 } },
    { theme: 'legenda', light: 'night', vp: { width: 2560, height: 1440 } },
  ];

  await runner.check('5 lands (1-8 words): every land name sits nearer to its own land than any other across 1280, 1920, and 2560 in Proof, Mordant, and Legenda', async () => {
    for (const c of CASES_5) {
      const ctx = await browser.newContext({ viewport: c.vp, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      try {
        await page.goto(`${srv.baseUrl}/ui/index.html?theme=${c.theme}&light=${c.light}&nohint#graph`, { waitUntil: 'domcontentloaded' });
        const { f } = await waitAtlasSettled(page);
        const res = await auditLandNames(f);
        assert.equal(res.violations.length, 0, `${c.theme}/${c.light} ${c.vp.width}x${c.vp.height} violations: ${JSON.stringify(res.violations)}`);
        assert.equal(res.drawn.length, 5, `${c.theme}/${c.light} ${c.vp.width}x${c.vp.height}: all 5 lands should be named cleanly, got ${res.drawn.length}`);
        const grand = res.drawn.find((d) => d.name === 'Grand Archive of the Northern Coast');
        assert.ok(grand, `${c.theme}/${c.light} ${c.vp.width}x${c.vp.height}: Grand Archive of the Northern Coast must be drawn`);
      } finally {
        await ctx.close();
      }
    }
  });

  // 2. Card-avoidance check: pressing a note inside the right-hand card zone opens the card beside the spot
  //    (never over it), so a second stationary press at the exact same spot opens that note.
  await runner.check('note card opens beside a right-side pressed spot rather than over it, so a second stationary press opens that note', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#graph`, { waitUntil: 'domcontentloaded' });
      const { fh, f } = await waitAtlasSettled(page);
      const frameBox = await fh.boundingBox();

      // Enter the largest land so notes span the right-hand card zone cleanly.
      const harborBox = await f.evaluate(() => {
        const a = window.graph.atlas;
        const k = a.lands.findIndex((l) => l.id === 'Harbor');
        const b = a.names.boxes.find((x) => x[0] === k);
        return b ? { x: (b[1] + b[3]) / 2, y: (b[2] + b[4]) / 2 } : null;
      });
      assert.ok(harborBox, 'Harbor label box must exist');
      await page.mouse.click(frameBox.x + harborBox.x, frameBox.y + harborBox.y);
      await f.waitForFunction(() => !window.graph.atlas.travels, null, { timeout: 10000 });
      await page.waitForTimeout(200);

      // Pan slightly left if needed so there is definitely a note inside the upper-right card zone (x > W - 320, y in 60..280).
      let target = await f.evaluate(() => {
        const a = window.graph.atlas;
        const pick = () => {
          const cands = [];
          for (let i = 0; i < a.nodes.length; i++) {
            if (a.nodes[i].type !== 'note') continue;
            const x = a.X(i), y = a.Y(i);
            if (x > innerWidth - 320 && x < innerWidth - 50 && y > 60 && y < 280) {
              cands.push({ i, id: a.nodes[i].id, x, y });
            }
          }
          cands.sort((p, q) => Math.abs(p.y - 160) - Math.abs(q.y - 160));
          return cands[0] || null;
        };
        return pick();
      });
      if (!target) {
        // Pan the camera left/down so Harbor's notes enter the upper-right card area.
        await page.mouse.move(frameBox.x + frameBox.width * 0.5, frameBox.y + frameBox.height * 0.5);
        await page.mouse.down();
        await page.mouse.move(frameBox.x + frameBox.width * 0.82, frameBox.y + frameBox.height * 0.28, { steps: 8 });
        await page.mouse.up();
        await f.waitForFunction(() => !window.graph.atlas.travels, null, { timeout: 5000 });
        await page.waitForTimeout(150);
        target = await f.evaluate(() => {
          const a = window.graph.atlas;
          const cands = [];
          for (let i = 0; i < a.nodes.length; i++) {
            if (a.nodes[i].type !== 'note') continue;
            const x = a.X(i), y = a.Y(i);
            if (x > innerWidth - 320 && x < innerWidth - 50 && y > 50 && y < 320) {
              cands.push({ i, id: a.nodes[i].id, x, y });
            }
          }
          cands.sort((p, q) => Math.abs(p.y - 160) - Math.abs(q.y - 160));
          return cands[0] || null;
        });
      }
      assert.ok(target, 'must find a note in the upper-right zone where the card normally opens');

      await page.evaluate(() => {
        window.__openedIds = [];
        window.addEventListener('message', (e) => {
          if (e.data?.type === 'graph.open') window.__openedIds.push(e.data.id);
        });
      });

      const clickX = frameBox.x + target.x;
      const clickY = frameBox.y + target.y;

      // First press selects the note and opens the card.
      await page.mouse.move(clickX, clickY);
      await page.mouse.down();
      await page.mouse.up();
      await f.waitForFunction((idx) => window.graph.atlas.chosen === idx, target.i, { timeout: 5000 });
      await page.waitForSelector('.gc:not([hidden])', { timeout: 5000 });
      await page.waitForTimeout(550);

      // Verify the card did NOT open over (clickX, clickY).
      const cardRect = await page.locator('.gc').boundingBox();
      assert.ok(cardRect, 'note card must be visible');
      const coversSpot =
        clickX >= cardRect.x && clickX <= cardRect.x + cardRect.width &&
        clickY >= cardRect.y && clickY <= cardRect.y + cardRect.height;
      assert.equal(coversSpot, false, `card opened over pressed spot (${Math.round(clickX)},${Math.round(clickY)}): card=${JSON.stringify(cardRect)}`);

      // Second stationary press at the EXACT SAME spot must open that note.
      await page.mouse.down();
      await page.mouse.up();
      await page.waitForFunction(() => window.__openedIds.length >= 1, null, { timeout: 5000 });
      const opened = await page.evaluate(() => window.__openedIds.slice());
      assert.equal(opened[0], target.id, `second press at same spot must open "${target.id}", got ${JSON.stringify(opened)}`);
    } finally {
      await ctx.close();
    }
  });

  await srv.stop(false);
  srv = null;

  // 3. 20 lands (1 to 8 words): zero ownership violations across 1280x800, 1920x1080, 2560x1440 and 3 themes.
  const dir20 = seedArchive(TWENTY_LANDS);
  dirs.push(dir20);
  srv = await startRealServer({ archiveDir: dir20, keepArchive: true });

  const CASES_20 = [
    { theme: 'proof', light: 'night', vp: { width: 1280, height: 800 } },
    { theme: 'mordant', light: 'day', vp: { width: 1920, height: 1080 } },
    { theme: 'legenda', light: 'day', vp: { width: 2560, height: 1440 } },
  ];

  await runner.check('20 lands (1-8 words): every drawn land name sits nearer to its own land than any other across 1280, 1920, and 2560 in Proof, Mordant, and Legenda', async () => {
    for (const c of CASES_20) {
      const ctx = await browser.newContext({ viewport: c.vp, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      try {
        await page.goto(`${srv.baseUrl}/ui/index.html?theme=${c.theme}&light=${c.light}&nohint#graph`, { waitUntil: 'domcontentloaded' });
        const { f } = await waitAtlasSettled(page);
        const res = await auditLandNames(f);
        assert.equal(res.violations.length, 0, `${c.theme}/${c.light} ${c.vp.width}x${c.vp.height} violations: ${JSON.stringify(res.violations)}`);
        assert.ok(res.drawn.length >= 10, `${c.theme}/${c.light} ${c.vp.width}x${c.vp.height}: expected >= 10 lands named cleanly out of 20, got ${res.drawn.length}`);
      } finally {
        await ctx.close();
      }
    }
  });
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(false).catch(() => {});
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 });
}

process.exit(runner.finish() ? 1 : 0);

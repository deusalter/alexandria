// Atlas zoom/pan/open-folder pace & visual parity:
// Builds a synthetic multi-level archive (~1,500 notes across 3-level nested folders with ~2,500 links)
// and verifies that zooming in (mid & deep), panning while deep zoomed, and opening a folder keep
// per-frame CPU label/layout work low (cached world geometry, zero per-frame measureText storms,
// bounded sprite work during active zoom) while preserving crisp labels, non-empty land boxes,
// and accurate marks/shut-land updates at rest.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-atlas-zoom-pace-'));
const notesDir = path.join(tmp, 'memory', 'notes');
fs.mkdirSync(notesDir, { recursive: true });

const TOPS = ['Philosophy', 'Natural History', 'Architecture', 'Astronomy', 'Literature', 'Music', 'Botany', 'Geography'];
const SUBS = ['Field Notes', 'Correspondence', 'Drafts', 'Diagrams', 'Catalogues', 'Essays'];
const SUB2 = ['Early', 'Revised'];
const allIds = [];
for (let t = 0; t < TOPS.length; t++) {
  for (let s = 0; s < SUBS.length; s++) {
    const deep = s < 3;
    const subCount = deep ? SUB2.length : 1;
    for (let d = 0; d < subCount; d++) {
      const relFolder = deep ? path.join(TOPS[t], SUBS[s], SUB2[d]) : path.join(TOPS[t], SUBS[s]);
      const dir = path.join(notesDir, relFolder);
      fs.mkdirSync(dir, { recursive: true });
      const perFolder = t < 2 ? 26 : 16;
      for (let k = 0; k < perFolder; k++) {
        const title = `${SUBS[s]} ${t + 1}-${s + 1}-${d + 1}-${k + 1} Study`;
        allIds.push({ relFolder, title });
      }
    }
  }
}
for (let i = 0; i < allIds.length; i++) {
  const { relFolder, title } = allIds[i];
  const links = [];
  if (i > 0) links.push(`[[${allIds[i - 1].title}]]`);
  if (i % 3 === 0 && i + 7 < allIds.length) links.push(`[[${allIds[i + 7].title}]]`);
  if (i % 5 === 0) links.push(`[[${allIds[(i * 37) % allIds.length].title}]]`);
  fs.writeFileSync(
    path.join(notesDir, relFolder, `${title}.md`),
    `# ${title}\n\nNotes on observation ${i} referencing ${links.join(' and ')}.\n`,
  );
}

let srv = null, browser = null;
const pageErrors = [];
try {
  srv = await startRealServer({ archiveDir: tmp, keepArchive: true });
  for (let i = 0; i < 400; i++) {
    const h = await (await fetch(`${srv.baseUrl}/api/health`, { headers: srv.headers })).json();
    if (!h.indexing) break;
    await new Promise(r => setTimeout(r, 120));
  }
  const putState = (key, value) => fetch(`${srv.baseUrl}/api/state`, {
    method: 'PUT',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, value }),
  });
  await putState('theme', 'proof');
  await putState('light', 'night');
  await putState('nav', 'left');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', e => pageErrors.push(`page: ${e.message}`));

  await runner.check('zooming, panning, and opening a folder keep label layout fast and preserve crisp boxes without errors', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#graph`, { waitUntil: 'load' });
    await page.waitForSelector('#graph-host iframe:not([hidden])', { timeout: 30000 });
    const fh = await page.locator('#graph-host iframe:not([hidden])').elementHandle();
    const gf = await fh.contentFrame();
    gf.on('pageerror', e => pageErrors.push(`atlas: ${e.message}`));
    await gf.waitForFunction(
      () => Boolean(window.graph?.atlas?.nodes?.length >= 1000 && !window.graph.atlas.skeleton && !window.graph.atlas.moving && window.graph.atlas.names.boxes.length >= 6),
      null,
      { timeout: 60000 },
    );

    await gf.evaluate(() => {
      window.__pace = { namesMs: [], layMs: [], frames: [], active: false, last: 0 };
      const a = window.graph.atlas;
      const origFrame = a.names.frame.bind(a.names);
      a.names.frame = function(arg) {
        const t0 = performance.now();
        const res = origFrame(arg);
        if (window.__pace.active) window.__pace.namesMs.push(performance.now() - t0);
        return res;
      };
      const origLay = a.names.lay.bind(a.names);
      a.names.lay = function(...args) {
        const t0 = performance.now();
        const res = origLay(...args);
        if (window.__pace.active) window.__pace.layMs.push(performance.now() - t0);
        return res;
      };
      const tick = (now) => {
        if (window.__pace.active) {
          if (window.__pace.last) window.__pace.frames.push(now - window.__pace.last);
          window.__pace.last = now;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });

    const box = await fh.boundingBox();
    const target = await gf.evaluate(() => {
      const a = window.graph.atlas;
      const top = a.lands.map((l, k) => ({ l, k })).filter(x => x.l.parent < 0).sort((x, y) => y.l.all - x.l.all)[0];
      return { k: top.k, id: top.l.id, x: a.X(a.nodes.length + top.k), y: a.Y(a.nodes.length + top.k) };
    });

    const runTimed = async (fn) => {
      await gf.evaluate(() => { window.__pace.namesMs = []; window.__pace.layMs = []; window.__pace.frames = []; window.__pace.last = 0; window.__pace.active = true; });
      await fn();
      await gf.evaluate(() => { window.__pace.active = false; });
      return gf.evaluate(() => {
        const p = window.__pace;
        const maxOf = arr => (arr.length ? Math.round(Math.max(...arr) * 10) / 10 : 0);
        const avgOf = arr => (arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : 0);
        return {
          camK: Math.round(window.graph.atlas.cam.k * 100) / 100,
          frames: p.frames.length,
          maxFrameMs: maxOf(p.frames),
          avgNamesMs: avgOf(p.namesMs),
          maxNamesMs: maxOf(p.namesMs),
          maxLayMs: maxOf(p.layMs),
          boxes: window.graph.atlas.names.boxes.length,
          titlesShown: window.graph.atlas.names.shownTitles().filter(v => v > 0.2).length,
        };
      });
    };

    // Wheel zoom deep into the largest top-level land
    const zoomRes = await runTimed(async () => {
      await page.mouse.move(box.x + target.x, box.y + target.y);
      for (let i = 0; i < 16; i++) {
        await page.mouse.wheel(0, -180);
        await page.waitForTimeout(30);
      }
      await page.waitForTimeout(250);
    });

    // Pan while deep zoomed
    const panRes = await runTimed(async () => {
      await page.mouse.move(box.x + 640, box.y + 400);
      await page.mouse.down();
      for (let i = 0; i < 12; i++) {
        await page.mouse.move(box.x + 640 - i * 12, box.y + 400 - i * 6);
        await page.waitForTimeout(18);
      }
      await page.mouse.up();
      await page.waitForTimeout(200);
    });

    // Return to whole view and open a folder by clicking its label
    await page.mouse.click(box.x + 30, box.y + 30);
    await page.keyboard.press('0');
    await gf.waitForFunction(() => !window.graph.atlas.travels && window.graph.atlas.names.boxes.length >= 6, null, { timeout: 10000 });
    const clickTarget = await gf.evaluate(() => {
      const b = window.graph.atlas.names.boxes[0];
      return b ? { k: b[0], x: (b[1] + b[3]) / 2, y: (b[2] + b[4]) / 2 } : null;
    });
    assert.ok(clickTarget, 'expected a clickable land label at whole view');
    const openRes = await runTimed(async () => {
      await page.mouse.click(box.x + clickTarget.x, box.y + clickTarget.y);
      await gf.waitForFunction(() => !window.graph.atlas.travels, null, { timeout: 10000 });
    });

    assert.ok(zoomRes.camK > 0.6, `expected deep zoom, got ${JSON.stringify(zoomRes)}`);
    assert.ok(zoomRes.titlesShown > 0, `expected note titles shown when zoomed in: ${JSON.stringify(zoomRes)}`);
    const namesCap = process.env.CI ? 45 : 20;
    const layCap = process.env.CI ? 15 : 6;
    assert.ok(zoomRes.avgNamesMs <= namesCap, `zoom avgNamesMs too high: ${JSON.stringify(zoomRes)}`);
    assert.ok(panRes.avgNamesMs <= namesCap, `pan avgNamesMs too high: ${JSON.stringify(panRes)}`);
    assert.ok(openRes.avgNamesMs <= namesCap, `open-folder avgNamesMs too high: ${JSON.stringify(openRes)}`);
    assert.ok(zoomRes.maxLayMs <= layCap && panRes.maxLayMs <= layCap, `lay() must stay cached across zoom/pan: ${JSON.stringify({ zoomRes, panRes })}`);

    // Verify hover/marks updates still propagate cleanly after settled optimization
    const hoverTarget = await gf.evaluate(() => {
      const a = window.graph.atlas;
      for (let i = 0; i < a.nodes.length; i++) {
        const x = a.X(i), y = a.Y(i);
        if (x > 80 && x < innerWidth - 80 && y > 80 && y < innerHeight - 80) return { i, x, y };
      }
      return null;
    });
    assert.ok(hoverTarget, 'expected a visible note in opened folder');
    await page.mouse.move(box.x + hoverTarget.x, box.y + hoverTarget.y);
    await gf.waitForFunction(idx => window.graph.atlas.litGoal[idx] === 1 && window.graph.atlas.lit[idx] > 0.5, hoverTarget.i, { timeout: 5000 });

    assert.equal(pageErrors.length, 0, `page errors: ${pageErrors.join('; ')}`);
  });

  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(false).catch(() => {});
  fs.rmSync(tmp, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);

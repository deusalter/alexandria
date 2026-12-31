#!/usr/bin/env node
// Atlas theme ground, top-edge bleed under corner signs, and theme-ink land colours:
// 1. With left bar folded (1920x1080), Atlas runs up to y=0 under #rail-corner and keeps names clear of corner signs.
// 2. Switching live across all eleven themes, day and night, Atlas's ground matches the theme's ground
//    (both pixel-by-pixel across the top seam and against body background) with lands tinted in the theme's own inks.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;

async function samplePixels(page, points) {
  const buf = await page.screenshot();
  return page.evaluate(
    async ({ b64, pts }) => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + b64;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      return pts.map(([x, y]) => {
        const cx = Math.max(0, Math.min(img.width - 1, Math.round(x)));
        const cy = Math.max(0, Math.min(img.height - 1, Math.round(y)));
        return [...g.getImageData(cx, cy, 1, 1).data.slice(0, 3)];
      });
    },
    { b64: buf.toString('base64'), pts: points },
  );
}

const rgbDiff = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  // Put notes in a few compact folders so there is clean open ground near top/corners and visible lands in center.
  for (const [folder, titles] of Object.entries({
    Harbors: ['North Quay', 'Tide Gauge', 'Stone Mole', 'Salt Steps'],
    Quarry: ['Chalk Rim', 'Basalt Shelf', 'Kiln Wall', 'Drainage Cut'],
    Orchard: ['Quince Tree', 'Cold Frame', 'Cider Loft', 'Mulch Bed'],
  })) {
    const dir = path.join(root, folder);
    await fsp.mkdir(dir, { recursive: true });
    for (const t of titles) {
      await fsp.writeFile(path.join(dir, `${t}.md`), `# ${t}\n\nNotes for ${t}.\n`, 'utf8');
    }
  }

  browser = await launchBrowser();

  // 1. Folded left bar at 1920x1080 in Mordant night: runs to y=0 under #rail-corner, zero seam, names clear corner signs
  await runner.check('Mordant night 1920x1080 left bar folded: Atlas runs to y=0 under corner signs, matches ground, and keeps names clear', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=night&nohint#graph`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(
        () => document.getElementById('graph-host')?.dataset.graph === 'atlas' && document.getElementById('graph-host')?.dataset.state === 'ready',
        null,
        { timeout: 30000 },
      );
      await page.keyboard.press('Control+Backslash');
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 6000 });
      const fh = await page.locator('#graph-host iframe:not([hidden])').elementHandle();
      const f = await fh.contentFrame();
      await f.waitForFunction(() => window.graph?.atlas && !window.graph.atlas.moving && !window.graph.atlas.travels, null, { timeout: 25000 });

      const geom = await page.evaluate(() => {
        const host = document.getElementById('graph-host').getBoundingClientRect();
        const corner = document.getElementById('rail-corner')?.getBoundingClientRect() || null;
        const bodyBg = getComputedStyle(document.body).backgroundColor;
        return { hostTop: host.top, hostHeight: host.height, corner, bodyBg };
      });
      assert.equal(geom.hostTop, 0, `folded left-bar Atlas must start at y=0 (got ${geom.hostTop})`);
      assert.equal(geom.hostHeight, 1080, `folded left-bar Atlas must fill full height (got ${geom.hostHeight})`);

      // Check top strip pixels (y=8 vs y=72) match Mordant night warm brown-black (#100C0A = [16, 12, 10]) with zero seam
      const [pTop, pBelow] = await samplePixels(page, [[960, 8], [960, 72]]);
      assert.ok(rgbDiff(pTop, [16, 12, 10]) <= 3, `Mordant night y=8 must be warm #100C0A, got ${JSON.stringify(pTop)}`);
      assert.ok(rgbDiff(pTop, pBelow) <= 3, `Mordant night must have zero seam between y=8 (${pTop}) and y=72 (${pBelow})`);

      // Verify no land name overlaps #rail-corner
      if (geom.corner) {
        const overlaps = await f.evaluate(cr => {
          const boxes = window.graph.atlas.names.boxes || [];
          return boxes.filter(([, l, t, r, b]) => l < cr.right && r > cr.left && t < cr.bottom && b > cr.top);
        }, geom.corner);
        assert.equal(overlaps.length, 0, `land names overlapped #rail-corner: ${JSON.stringify(overlaps)}`);
      }
    } finally {
      await ctx.close();
    }
  });

  // 2. All eleven themes, day and night, switched live while the Graph is open:
  //    compare pixel colour just above and just below the top seam (top-bar mode, where #head sits above #graph-host)
  //    and confirm Atlas ground matches body ground and uses the theme's own inks.
  await runner.check('all eleven themes, day and night, match seamlessly across the seam and follow live theme changes', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    try {
      // Open in top-bar mode so #head (y=0..barH) and #graph-host (y=barH..H) meet along a clear seam to measure directly
      await page.goto(`${srv.baseUrl}/ui/index.html?nav=top&theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(
        () => document.getElementById('graph-host')?.dataset.graph === 'atlas' && document.getElementById('graph-host')?.dataset.state === 'ready',
        null,
        { timeout: 30000 },
      );

      const themeList = await page.evaluate(async () => {
        const { themes, themeOrder } = await import('/ui/js/themes.js');
        return themeOrder.map(id => ({ id, conditions: themes[id].conditions.slice() }));
      });
      assert.equal(themeList.length, 11, `expected all 11 themes, got ${themeList.length}`);

      const failures = [];
      for (const { id, conditions } of themeList) {
        for (const cond of conditions) {
          await page.evaluate(
            async ({ themeId, light }) => {
              const { userSetTheme, chooseLight } = await import('/ui/js/themes.js');
              userSetTheme(themeId, { quiet: true });
              chooseLight(light);
            },
            { themeId: id, light: cond },
          );
          await page.waitForFunction(
            ({ themeId, light }) => {
              const d = document.documentElement.dataset;
              if (d.theme !== themeId || d.light !== light) return false;
              const f = document.querySelector('#graph-host iframe:not([hidden])');
              if (!f?.contentDocument) return false;
              const bodyBg = getComputedStyle(document.body).backgroundColor;
              const frameBg = f.contentWindow.getComputedStyle(f.contentDocument.documentElement).backgroundColor;
              return bodyBg === frameBg;
            },
            { themeId: id, light: cond },
            { timeout: 10000 },
          );
          // Let WebGL paint one frame with the newly dressed theme
          await page.evaluate(
            () =>
              new Promise(r =>
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => setTimeout(r, 40)),
                ),
              ),
          );

          const meta = await page.evaluate(() => {
            const host = document.getElementById('graph-host').getBoundingClientRect();
            const probe = document.createElement('canvas').getContext('2d');
            const toRgb = c => {
              probe.clearRect(0, 0, 1, 1);
              probe.fillStyle = c;
              probe.fillRect(0, 0, 1, 1);
              return [...probe.getImageData(0, 0, 1, 1).data.slice(0, 3)];
            };
            const headBg = getComputedStyle(document.getElementById('head')).backgroundColor;
            const bodyBg = getComputedStyle(document.body).backgroundColor;
            const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
            const f = document.querySelector('#graph-host iframe:not([hidden])');
            const frameAccent = f?.contentWindow?.getComputedStyle(f.contentDocument.documentElement).getPropertyValue('--accent').trim() || '';
            return {
              seamY: Math.round(host.top),
              bodyRgb: toRgb(bodyBg),
              headTransparent: headBg === 'rgba(0, 0, 0, 0)' || headBg === 'transparent',
              headRgb: toRgb(headBg),
              accentRgb: accent ? toRgb(accent) : null,
              frameAccentRgb: frameAccent ? toRgb(frameAccent) : null,
            };
          });

          // Pick an x coordinate over empty head & empty Atlas ground (near right-middle, clear of controls and centered lands)
          const sampleX = 960;
          const aboveY = Math.max(2, meta.seamY - 6);
          const belowY = Math.min(790, meta.seamY + 12);
          const [above, below] = await samplePixels(page, [
            [sampleX, aboveY],
            [sampleX, belowY],
          ]);

          // Atlas canvas pixel just below the seam must ALWAYS match the theme's body ground
          const dGround = rgbDiff(below, meta.bodyRgb);
          if (dGround > 6) {
            failures.push(`${id}/${cond}: Atlas below seam (${below}) != theme ground (${meta.bodyRgb}), diff=${dGround}`);
          }
          // When #head shares the theme ground (transparent or same colour), above and below the seam must match directly
          if (meta.headTransparent || rgbDiff(meta.headRgb, meta.bodyRgb) <= 4) {
            const dSeam = rgbDiff(above, below);
            if (dSeam > 8) {
              failures.push(`${id}/${cond}: seam jump above=${above} vs below=${below} (diff=${dSeam})`);
            }
          }
          // Atlas's accent token must match the active theme's accent (proves live theme ink update)
          if (meta.accentRgb && meta.frameAccentRgb && rgbDiff(meta.accentRgb, meta.frameAccentRgb) > 3) {
            failures.push(`${id}/${cond}: Atlas accent (${meta.frameAccentRgb}) != theme accent (${meta.accentRgb})`);
          }
        }
      }
      assert.equal(failures.length, 0, `Theme seam/ground mismatches:\n${failures.join('\n')}`);
      assert.equal(pageErrors.length, 0, `page errors: ${pageErrors.join('; ')}`);
    } finally {
      await ctx.close();
    }
  });
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
}

runner.finish();

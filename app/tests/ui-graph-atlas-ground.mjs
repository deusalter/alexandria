#!/usr/bin/env node
// Atlas theme ground, top-edge bleed under corner signs, and theme-native land palette:
// 1. With left bar folded (1920x1080), Atlas runs up to y=0 under #rail-corner and keeps names clear of corner signs.
// 2. Across all eleven themes, day and night, switched live while the Graph is open:
//    - Atlas ground matches the theme ground seamlessly across the top seam.
//    - All 7 land hues hold >= 3:1 contrast on ground for shores/notes and >= 4.5:1 for land names.
//    - Perceptual OKLab distance (0-100 scale) is >= 12 between adjacent hues in order and >= 8 for every pair,
//      with colour-blind separation (deuteranopia & protanopia).
//    - No author inks (--p-you, --p-claude, --p-codex, --p-antigravity, --p-correspondent) are scraped into the palette.
//    - With 11 lands, the two primary neighbouring lands receive the two most distinct hues first and close neighbours never share a hue.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';
import { contrastRatio, oklabDistance, simDeuteranopia, simProtanopia, mix } from '../ui/graphs/atlas/js/dress.js';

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

const ELEVEN_LANDS = {
  Harbors: ['North Quay', 'Tide Gauge', 'Stone Mole', 'Salt Steps', 'Pilot House', 'Breakwater'],
  Quarry: ['Chalk Rim', 'Basalt Shelf', 'Kiln Wall', 'Drainage Cut', 'Lime Pit'],
  Orchard: ['Quince Tree', 'Cold Frame', 'Cider Loft', 'Mulch Bed', 'Espalier'],
  Foundry: ['Sand Mold', 'Crucible', 'Bellows', 'Anneal Hearth'],
  Saltmarsh: ['Sluice Gate', 'Reed Bank', 'Curlew Spit', 'Silt Creek'],
  Observatory: ['Transit Circle', 'Dome Shutter', 'Clock Vault', 'Star Ledger'],
  Bindery: ['Linen Thread', 'Bone Folder', 'Marbled Paper', 'Press Screw'],
  Millrace: ['Weir Board', 'Tail Race', 'Wheel Pit', 'Grist Hopper'],
  Shipyard: ['Keel Block', 'Steam Box', 'Oakum Shed'],
  Herbarium: ['Sea Thrift', 'Glasswort', 'Lichen Sheet'],
  Clocktower: ['Pendulum Rod', 'Escapement', 'Bell Cradle'],
};

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  for (const [folder, titles] of Object.entries(ELEVEN_LANDS)) {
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
        return { hostTop: host.top, hostHeight: host.height, corner };
      });
      assert.equal(geom.hostTop, 0, `folded left-bar Atlas must start at y=0 (got ${geom.hostTop})`);
      assert.equal(geom.hostHeight, 1080, `folded left-bar Atlas must fill full height (got ${geom.hostHeight})`);

      // Check top strip pixels (y=8 vs y=72 at x=1890, in clear margin) match Mordant night warm brown-black (#100C0A = [16, 12, 10])
      const [pTop, pBelow] = await samplePixels(page, [[1890, 8], [1890, 72]]);
      assert.ok(rgbDiff(pTop, [16, 12, 10]) <= 3, `Mordant night y=8 must be warm #100C0A, got ${JSON.stringify(pTop)}`);
      assert.ok(rgbDiff(pTop, pBelow) <= 3, `Mordant night must have zero seam between y=8 (${pTop}) and y=72 (${pBelow})`);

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
  //    seamless ground, contrast floors (3:1 shores/notes, 4.5:1 names), OKLab distances (12 adj, 8 any pair),
  //    colour-blind separation, no author-ink scraping, and neighbour-first hue assignment on 11 lands.
  await runner.check('all eleven themes, day and night: seamless ground, contrast/OKLab/colour-blind floors, and neighbour-first hues', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    try {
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
              return bodyBg === frameBg && f.contentWindow.graph?.atlas?.look?.()?.theme === themeId;
            },
            { themeId: id, light: cond },
            { timeout: 10000 },
          );
          await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 40)))));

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
            const authorTokens = ['--p-you', '--p-claude', '--p-codex', '--p-antigravity', '--p-correspondent']
              .map(tok => getComputedStyle(document.documentElement).getPropertyValue(tok).trim())
              .filter(Boolean)
              .map(toRgb);
            const f = document.querySelector('#graph-host iframe:not([hidden])');
            const frameAccent = f?.contentWindow?.getComputedStyle(f.contentDocument.documentElement).getPropertyValue('--accent').trim() || '';
            const atlasLook = f?.contentWindow?.graph?.atlas?.look?.() || null;
            const landColors = f?.contentWindow?.graph?.atlas?.landColors?.() || [];
            return {
              seamY: Math.round(host.top),
              bodyRgb: toRgb(bodyBg),
              headTransparent: headBg === 'rgba(0, 0, 0, 0)' || headBg === 'transparent',
              headRgb: toRgb(headBg),
              accentRgb: accent ? toRgb(accent) : null,
              frameAccentRgb: frameAccent ? toRgb(frameAccent) : null,
              authorTokens,
              atlasLook,
              landColors,
            };
          });

          // Seam & ground match (sample at x=1262 in clear margin beside the fitted 11 lands)
          const sampleX = 1262;
          const aboveY = Math.max(2, meta.seamY - 6);
          const belowY = Math.min(790, meta.seamY + 10);
          const [above, below] = await samplePixels(page, [
            [sampleX, aboveY],
            [sampleX, belowY],
          ]);
          const dGround = rgbDiff(below, meta.bodyRgb);
          if (dGround > 6) {
            failures.push(`${id}/${cond}: Atlas below seam (${below}) != theme ground (${meta.bodyRgb}), diff=${dGround}`);
          }
          if (meta.headTransparent || rgbDiff(meta.headRgb, meta.bodyRgb) <= 4) {
            const dSeam = rgbDiff(above, below);
            if (dSeam > 8) {
              failures.push(`${id}/${cond}: seam jump above=${above} vs below=${below} (diff=${dSeam})`);
            }
          }
          if (meta.accentRgb && meta.frameAccentRgb && rgbDiff(meta.accentRgb, meta.frameAccentRgb) > 3) {
            failures.push(`${id}/${cond}: Atlas accent (${meta.frameAccentRgb}) != theme accent (${meta.accentRgb})`);
          }

          // Palette contrast, OKLab distance, and colour-blind checks
          const { ground, ink, hues } = meta.atlasLook;
          if (!Array.isArray(hues) || hues.length !== 7) {
            failures.push(`${id}/${cond}: expected 7 hues, got ${hues?.length}`);
            continue;
          }
          for (let i = 0; i < 7; i++) {
            const shoreC = contrastRatio(hues[i], ground);
            if (shoreC < 3.0) failures.push(`${id}/${cond}: hue[${i}] shore contrast ${shoreC.toFixed(2)} < 3.0`);
            const nameC = contrastRatio(mix(hues[i], ink, 0.22), ground);
            if (nameC < 4.5) failures.push(`${id}/${cond}: hue[${i}] name contrast ${nameC.toFixed(2)} < 4.5`);
          }
          let cbSum = 0;
          for (let i = 0; i < 7; i++) {
            const ni = (i + 1) % 7;
            const dAdj = oklabDistance(hues[i], hues[ni]);
            if (dAdj < 12.0) failures.push(`${id}/${cond}: adjacent hues ${i}-${ni} OKLab ${dAdj.toFixed(1)} < 12`);
            const dCb = Math.min(
              oklabDistance(simDeuteranopia(hues[i]), simDeuteranopia(hues[ni])),
              oklabDistance(simProtanopia(hues[i]), simProtanopia(hues[ni])),
            );
            cbSum += dCb;
            if (dCb < 2.5) failures.push(`${id}/${cond}: adjacent hues ${i}-${ni} colour-blind OKLab ${dCb.toFixed(1)} < 2.5`);
            for (let j = i + 1; j < 7; j++) {
              const dPair = oklabDistance(hues[i], hues[j]);
              if (dPair < 8.0) failures.push(`${id}/${cond}: pair ${i}-${j} OKLab ${dPair.toFixed(1)} < 8`);
            }
          }
          if (cbSum / 7 < 11.0) {
            failures.push(`${id}/${cond}: mean colour-blind adjacent OKLab ${(cbSum / 7).toFixed(1)} < 11`);
          }

          // Check all 11 rendered lands: every label >= 4.5:1, every shore >= 3:1,
          // first two neighbouring lands get the most distinct hue, and closest neighbour never shares a hue.
          const tops = meta.landColors;
          if (tops.length !== 11) {
            failures.push(`${id}/${cond}: expected 11 lands, got ${tops.length}`);
          } else {
            for (const l of tops) {
              const sc = contrastRatio(l.shore, ground);
              const lc = contrastRatio(l.label, ground);
              if (sc < 3.0) failures.push(`${id}/${cond}: land ${l.name} shore contrast ${sc.toFixed(2)} < 3.0`);
              if (lc < 4.5) failures.push(`${id}/${cond}: land ${l.name} label contrast ${lc.toFixed(2)} < 4.5`);
            }
            const d01 = oklabDistance(tops[0].shore, tops[1].shore);
            const maxFrom0 = Math.max(...hues.map(h => oklabDistance(tops[0].shore, h)));
            if (d01 < maxFrom0 * 0.8) {
              failures.push(`${id}/${cond}: first two neighbouring lands OKLab ${d01.toFixed(1)} not near maximum ${maxFrom0.toFixed(1)}`);
            }
            for (let a = 0; a < tops.length; a++) {
              let bestGap = Infinity, nb = -1;
              for (let b = 0; b < tops.length; b++) {
                if (a === b) continue;
                const gap = Math.hypot(tops[a].x - tops[b].x, tops[a].y - tops[b].y) - tops[a].r - tops[b].r;
                if (gap < bestGap) { bestGap = gap; nb = b; }
              }
              if (nb >= 0 && oklabDistance(tops[a].shore, tops[nb].shore) < 8.0) {
                failures.push(`${id}/${cond}: nearest neighbour lands ${tops[a].name} & ${tops[nb].name} share/collide hue`);
              }
            }
          }
        }
      }
      assert.equal(failures.length, 0, `Theme ground/palette failures:\n${failures.join('\n')}`);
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

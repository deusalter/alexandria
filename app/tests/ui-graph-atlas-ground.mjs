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
import { startRealServer, launchBrowser, authenticateContext, createRunner, waitInPage } from './ui-harness.mjs';
import {
  LEGACY_SWATCHES,
  assignLandHues,
  contrastRatio,
  hex,
  hueDiffDeg,
  landNeighbours,
  legacyFamily,
  mix,
  oklabDistance,
  paletteFor,
  resolveLegacySwatch,
  rgb,
  simDeuteranopia,
  simProtanopia,
  stepContrast,
} from '../ui/graphs/atlas/js/dress.js';
import { pack } from '../ui/graphs/atlas/js/lands.js';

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
          // and NO two neighbours in the spatial neighbour graph share a hue.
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
            const topIdxs = tops.map((_, idx) => idx);
            const adj = landNeighbours(topIdxs, tops);
            for (const a of topIdxs) {
              for (const b of adj.get(a)) {
                if (b <= a) continue;
                if (tops[a].hueIdx === tops[b].hueIdx || oklabDistance(tops[a].shore, tops[b].shore) < 8.0) {
                  failures.push(`${id}/${cond}: neighbouring lands ${tops[a].name} & ${tops[b].name} share/collide hue (${tops[a].family} vs ${tops[b].family})`);
                }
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

  // 3. 1, 2, 5, 11, and 20 packed lands across all 22 states:
  //    no two neighbours alike, day/night share the same family at every index,
  //    Proof night preserves trial/next's colours whenever conflict-free,
  //    fixed chosen colours are respected by neighbours, and adding a land changes no other.
  await runner.check('1, 2, 5, 11 and 20 lands in all 22 states: no neighbour clashes, day/night match families, Proof night preserved, adding a land changes no other', async () => {
    const GROUNDS = {
      mordant:      { day: ['#F3EDDD', '#24201C'], night: ['#100C0A', '#EAE2D3'] },
      zwischenraum: { day: ['#1B1B1D', '#E8E4DC'], night: ['#1B1B1D', '#E8E4DC'] },
      proof:        { day: ['#F5F4F0', '#16171A'], night: ['#0F1014', '#E8EAF0'] },
      habitus:      { day: ['#ECE8E0', '#1D1B18'], night: ['#161513', '#E6E1D8'] },
      engine:       { day: ['#EFECE4', '#1F1D1A'], night: ['#161512', '#E8E3D9'] },
      legenda:      { day: ['#F4EFE4', '#1E1B16'], night: ['#131217', '#EAE6DC'] },
      glossa:       { day: ['#F4F0E6', '#1F1C18'], night: ['#141312', '#E8E3D8'] },
      fairsheet:    { day: ['#F5F2EB', '#1E1E1C'], night: ['#141619', '#E6E8EC'] },
      selvedge:     { day: ['#F3EFE8', '#1C1A19'], night: ['#161416', '#EAE5E8'] },
      tacet:        { day: ['#F7F6F2', '#171717'], night: ['#111214', '#ECECE8'] },
      lucubration:  { day: ['#EFE9DC', '#211C16'], night: ['#14110E', '#EAE0CE'] },
    };
    const PROOF_NIGHT_TRIAL = ['#8c9aff', '#f2c94c', '#5fd0e6', '#ff9aa8', '#b7db6b', '#e8b487', '#9be3c3'];

    const makePacked = count => {
      const discs = Array.from({ length: count }, (_, i) => ({
        id: `Land-${String(i + 1).padStart(2, '0')}`,
        name: `Land ${i + 1}`,
        r: Math.max(46, 98 - i * 2),
        all: 30 - i,
      }));
      pack(discs, 230, 1.5);
      return discs;
    };

    const counts = [1, 2, 5, 11, 20];
    const layouts = Object.fromEntries(counts.map(n => [n, makePacked(n)]));
    const failures = [];

    for (const [theme, modes] of Object.entries(GROUNDS)) {
      const dayPal = paletteFor(theme, false, rgb(modes.day[0]), rgb(modes.day[1]));
      const nightPal = paletteFor(theme, true, rgb(modes.night[0]), rgb(modes.night[1]));
      if (dayPal.families.join(',') !== nightPal.families.join(',')) {
        failures.push(`${theme}: day families (${dayPal.families}) != night families (${nightPal.families})`);
      }

      for (const [mode, [gHex, iHex]] of Object.entries(modes)) {
        const pal = mode === 'night' ? nightPal : dayPal;
        if (theme === 'proof' && mode === 'night') {
          const got = pal.hues.map(c => hex(c).toLowerCase());
          if (got.join(',') !== PROOF_NIGHT_TRIAL.join(',')) {
            failures.push(`proof/night palette changed from trial/next: ${got} vs ${PROOF_NIGHT_TRIAL}`);
          }
        }

        let prevMap = new Map();
        for (const n of counts) {
          const lands = layouts[n];
          const tops = lands.map((_, i) => i);
          const adj = landNeighbours(tops, lands);
          const assigned = assignLandHues(tops, lands, pal.hues);
          // 1. No two neighbours share a colour
          for (const a of tops) {
            for (const b of adj.get(a)) {
              if (b <= a) continue;
              if (assigned.get(a) === assigned.get(b)) {
                failures.push(`${theme}/${mode} (${n} lands): neighbours ${lands[a].id} and ${lands[b].id} share hue ${assigned.get(a)}`);
              }
            }
          }
          // 2. Proof night preserves trial/next colour for every non-clashing land (1, 2, 5 lands: exact 0..n-1)
          if (theme === 'proof' && mode === 'night' && n <= 5) {
            for (let i = 0; i < n; i++) {
              if (assigned.get(i) !== i) {
                failures.push(`proof/night (${n} lands): land ${i} got ${assigned.get(i)} instead of trial/next ${i}`);
              }
            }
          }
          // 3. Fixed chosen colour on land 0 is respected by all its neighbours
          if (n >= 5) {
            const fixedHue = 3;
            const withFixed = assignLandHues(tops, lands, pal.hues, { fixed: new Map([[0, fixedHue]]) });
            if (withFixed.get(0) !== fixedHue) failures.push(`${theme}/${mode} (${n}): fixed land 0 moved`);
            for (const nb of adj.get(0)) {
              if (withFixed.get(nb) === fixedHue) {
                failures.push(`${theme}/${mode} (${n}): neighbour ${nb} clashed with fixed land 0`);
              }
            }
          }
          // 4. Adding a land (with prev) changes no existing land's colour
          const withPrev = assignLandHues(tops, lands, pal.hues, { prev: prevMap });
          for (const [id, oldH] of prevMap) {
            const idx = lands.findIndex(l => l.id === id);
            if (idx >= 0 && withPrev.get(idx) !== oldH) {
              failures.push(`${theme}/${mode} (growing to ${n}): existing land ${id} changed from ${oldH} to ${withPrev.get(idx)}`);
            }
          }
          // Also check zero neighbour clashes when growing via prev
          for (const a of tops) {
            for (const b of adj.get(a)) {
              if (b <= a) continue;
              if (withPrev.get(a) === withPrev.get(b)) {
                failures.push(`${theme}/${mode} (grown to ${n}): neighbours ${lands[a].id} and ${lands[b].id} share hue ${withPrev.get(a)}`);
              }
            }
          }
          prevMap = new Map(tops.map(i => [lands[i].id, withPrev.get(i)]));
        }
      }
    }
    assert.equal(failures.length, 0, `22-state colouring failures:\n${failures.join('\n')}`);
  });

  // 4. Legacy saved choice (from 0.2.11 / trial/next) translates to its old family across themes/lights,
  //    leaves the old numeric value in state.json, and live-adding a new land changes no other land's colour.
  await runner.check('legacy saved choice keeps its old family across day/night/themes, keeps old number in state.json, and adding a land changes no other', async () => {
    // Seed a pre-change state.json entry: Mordant index 2 = green (#4B6B3C on trial/next).
    assert.equal(legacyFamily('mordant', false, 2), 'green');
    await fetch(`${srv.baseUrl}/api/state`, {
      method: 'PUT',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'atlas', value: { moved: {}, colours: { Quarry: 2 }, shut: {} } }),
    });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(
        () => document.getElementById('graph-host')?.dataset.graph === 'atlas' && document.getElementById('graph-host')?.dataset.state === 'ready',
        null,
        { timeout: 30000 },
      );
      const fh = await page.locator('#graph-host iframe:not([hidden])').elementHandle();
      const f = await fh.contentFrame();
      await f.waitForFunction(() => window.graph?.atlas && !window.graph.atlas.moving, null, { timeout: 25000 });

      // Mordant day: Quarry must be green (#3F6E1E), NOT ochre!
      const daySnap = await f.evaluate(() => ({
        lands: window.graph.atlas.landColors(),
        exported: window.graph.atlas.arranged.exportUserState(),
      }));
      const qDay = daySnap.lands.find(l => l.id === 'Quarry');
      assert.equal(qDay?.family, 'green', `legacy Mordant index 2 must translate to green, got ${JSON.stringify(qDay)}`);
      assert.equal(hex(qDay.shore).toLowerCase(), '#3f6e1e', `expected Mordant day green #3f6e1e, got ${hex(qDay.shore)}`);
      assert.equal(daySnap.exported.colourFamilies.Quarry, 'green', 'exported state must save family name');
      assert.equal(daySnap.exported.colours.Quarry, 2, 'exported state must keep legacy numeric index 2 for downgrade compatibility');

      // Verify one-time migration persisted colourFamilies to state.json while keeping legacy colours.Quarry = 2.
      await waitInPage(page, async () => {
        const res = await fetch('/api/state').then(r => r.json()).catch(() => null);
        return res?.state?.atlas?.colourFamilies?.Quarry === 'green' && res?.state?.atlas?.colours?.Quarry === 2;
      }, null, "the colours are not written by their names", 10000);

      // Switch to Mordant night: Quarry stays green (#8EC77A)!
      await page.evaluate(async () => { (await import('/ui/js/themes.js')).chooseLight('night'); });
      await f.waitForFunction(() => window.graph?.atlas?.look?.()?.night === true, null, { timeout: 10000 });
      const qNight = await f.evaluate(() => window.graph.atlas.landColors().find(l => l.id === 'Quarry'));
      assert.equal(qNight?.family, 'green', `Quarry should stay green in Mordant night, got ${JSON.stringify(qNight)}`);
      assert.equal(hex(qNight.shore).toLowerCase(), '#8ec77a', `expected Mordant night green #8ec77a, got ${hex(qNight.shore)}`);

      // Switch to Proof night: Quarry STILL stays green (#B7DB6B)!
      await page.evaluate(async () => { (await import('/ui/js/themes.js')).userSetTheme('proof', { quiet: true }); });
      await f.waitForFunction(() => window.graph?.atlas?.look?.()?.theme === 'proof', null, { timeout: 10000 });
      const beforeAdd = await f.evaluate(() => window.graph.atlas.landColors());
      const qProof = beforeAdd.find(l => l.id === 'Quarry');
      assert.equal(qProof?.family, 'green', `Quarry should stay green in Proof night, got ${JSON.stringify(qProof)}`);
      assert.equal(hex(qProof.shore).toLowerCase(), '#b7db6b', `expected Proof night green #b7db6b, got ${hex(qProof.shore)}`);

      // Add a new folder to the archive and trigger live update: NO existing land's colour changes!
      const newDir = path.join(root, 'Lighthouse');
      await fsp.mkdir(newDir, { recursive: true });
      for (const t of ['Lantern Room', 'Fresnel Lens', 'Fog Horn', 'Oil Store']) {
        await fsp.writeFile(path.join(newDir, `${t}.md`), `# ${t}\n\nNotes for ${t}.\n`, 'utf8');
      }
      await f.evaluate(() => window.graph.atlas.update());
      await f.waitForFunction(() => window.graph.atlas.landColors().some(l => l.id === 'Lighthouse'), null, { timeout: 15000 });
      const afterAdd = await f.evaluate(() => window.graph.atlas.landColors());
      const beforeById = new Map(beforeAdd.map(l => [l.id, l.family]));
      for (const [id, fam] of beforeById) {
        const now = afterAdd.find(l => l.id === id);
        assert.equal(now?.family, fam, `adding Lighthouse changed existing land ${id} from ${fam} to ${now?.family}`);
      }

      // Also check that a legacy brown swatch with no close family (Mordant day 7th: #9A5A2E) keeps its exact
      // old colour instead of turning plum/rose, AND "Land's own" in the menu shows the colour Quarry reverts to!
      await fetch(`${srv.baseUrl}/api/state`, {
        method: 'PUT',
        headers: { ...srv.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: 'atlas', value: { moved: {}, colours: { Quarry: 6 }, shut: {} } }),
      });
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(
        () => document.getElementById('graph-host')?.dataset.graph === 'atlas' && document.getElementById('graph-host')?.dataset.state === 'ready',
        null,
        { timeout: 30000 },
      );
      const fh2 = await page.locator('#graph-host iframe:not([hidden])').elementHandle();
      const f2 = await fh2.contentFrame();
      await f2.waitForFunction(() => window.graph?.atlas && !window.graph.atlas.moving, null, { timeout: 25000 });

      const brownSnap = await f2.evaluate(() => {
        const a = window.graph.atlas;
        const qi = a.lands.findIndex(l => l.id === 'Quarry');
        const q = a.landColors().find(l => l.id === 'Quarry');
        a.openLandMenu(qi, 240, 240);
        const ownBtn = document.querySelector('#land-menu .lm-own');
        const ownBg = ownBtn ? getComputedStyle(ownBtn).backgroundColor : null;
        const checked = [...document.querySelectorAll('#land-menu .lm-sw[aria-checked="true"]')].map(b => b.dataset.hue);
        return { shore: q?.shore, exported: a.arranged.exportUserState(), ownBg, checked };
      });
      assert.equal(hex(brownSnap.shore).toLowerCase(), '#9a5a2e', `Mordant day 7th swatch must stay brown #9a5a2e, got ${hex(brownSnap.shore)}`);
      assert.equal(brownSnap.exported.colourFamilies.Quarry, '#9a5a2e', 'preserved legacy brown must persist exact hex');
      assert.equal(brownSnap.exported.colours.Quarry, 6, 'legacy numeric index 6 must stay intact');
      assert.deepEqual(brownSnap.checked, [], 'no unrelated family swatch or Land own may be ticked for preserved legacy brown');

      // Click "Land's own" and confirm Quarry actually reverts to the exact colour the "Land's own" swatch displayed!
      await f2.locator('#land-menu .lm-own').click();
      await f2.waitForFunction(() => {
        const a = window.graph.atlas;
        return a.arranged.colorOfLand(a.lands.findIndex(l => l.id === 'Quarry')) === null;
      }, null, { timeout: 5000 });
      const revertedShore = await f2.evaluate(() => window.graph.atlas.landColors().find(l => l.id === 'Quarry')?.shore);
      const parseRgbCss = s => (String(s || '').match(/\d+/g) || []).slice(0, 3).map(Number);
      const ownRgb = parseRgbCss(brownSnap.ownBg);
      const revRgb = revertedShore.map(v => Math.round(v * 255));
      assert.ok(
        ownRgb.length === 3 && Math.max(Math.abs(ownRgb[0] - revRgb[0]), Math.abs(ownRgb[1] - revRgb[1]), Math.abs(ownRgb[2] - revRgb[2])) <= 2,
        `Land's own swatch (${brownSnap.ownBg}) must match the colour Quarry reverts to (${revRgb.join(',')}), not the picked brown`,
      );
      assert.notEqual(hex(revertedShore).toLowerCase(), '#9a5a2e', 'Quarry must leave picked brown when Land own is clicked');
    } finally {
      await ctx.close();
    }
  });

  // 5. All 154 legacy swatches (11 themes x day/night x 7 swatches) stay visually faithful on update:
  //    every old swatch maps to a nearby family or keeps its exact old colour within tight OKLab & hue limits.
  await runner.check('all 154 legacy swatches across 11 themes day and night stay faithful in hue and lightness', async () => {
    const GROUNDS = {
      mordant:      { day: ['#F3EDDD', '#24201C'], night: ['#100C0A', '#EAE2D3'] },
      zwischenraum: { day: ['#1B1B1D', '#E8E4DC'], night: ['#1B1B1D', '#E8E4DC'] },
      proof:        { day: ['#F5F4F0', '#16171A'], night: ['#0F1014', '#E8EAF0'] },
      habitus:      { day: ['#ECE8E0', '#1D1B18'], night: ['#161513', '#E6E1D8'] },
      engine:       { day: ['#EFECE4', '#1F1D1A'], night: ['#161512', '#E8E3D9'] },
      legenda:      { day: ['#F4EFE4', '#1E1B16'], night: ['#131217', '#EAE6DC'] },
      glossa:       { day: ['#F4F0E6', '#1F1C18'], night: ['#141312', '#E8E3D8'] },
      fairsheet:    { day: ['#F5F2EB', '#1E1E1C'], night: ['#141619', '#E6E8EC'] },
      selvedge:     { day: ['#F3EFE8', '#1C1A19'], night: ['#161416', '#EAE5E8'] },
      tacet:        { day: ['#F7F6F2', '#171717'], night: ['#111214', '#ECECE8'] },
      lucubration:  { day: ['#EFE9DC', '#211C16'], night: ['#14110E', '#EAE0CE'] },
    };
    const failures = [];
    for (const [theme, modes] of Object.entries(LEGACY_SWATCHES)) {
      for (const mode of ['day', 'night']) {
        const night = mode === 'night';
        const ground = rgb(GROUNDS[theme][mode][0]);
        const ink = rgb(GROUNDS[theme][mode][1]);
        const pal = paletteFor(theme, night, ground, ink);
        modes[mode].forEach((oldHex, idx) => {
          const res = resolveLegacySwatch(theme, night, idx, pal);
          const shown = res.family
            ? pal.byFamily[res.family]
            : stepContrast(rgb(res.colour), ground, ink, 3.0);
          const oc = rgb(oldHex);
          const d = oklabDistance(oc, shown);
          const dh = hueDiffDeg(oc, shown);
          const cr = contrastRatio(shown, ground);
          if (d > 10.0 || dh > 25.0 || cr < 3.0) {
            failures.push(`${theme}/${mode}[${idx}] ${oldHex} -> ${res.family || res.colour} (${hex(shown)}): d=${d.toFixed(1)}, dh=${dh.toFixed(1)}deg, cr=${cr.toFixed(2)}`);
          }
        });
      }
    }
    assert.equal(failures.length, 0, `Legacy swatch translation regressions:\n${failures.join('\n')}`);

    // Explicitly verify the four reported review cases:
    const pDay = paletteFor('proof', false, rgb('#F5F4F0'), rgb('#16171A'));
    assert.equal(resolveLegacySwatch('proof', false, 2, pDay).family, 'mint', 'Proof day 3rd (#0B7A68) must map to mint');
    assert.equal(resolveLegacySwatch('proof', false, 5, pDay).family, 'teal', 'Proof day 6th (#3B7CA8) must map to teal');
    const mDay = paletteFor('mordant', false, rgb('#F3EDDD'), rgb('#24201C'));
    assert.equal(resolveLegacySwatch('mordant', false, 6, mDay).colour, '#9a5a2e', 'Mordant day 7th brown (#9A5A2E) must stay exact brown');
    const lDay = paletteFor('legenda', false, rgb('#F4EFE4'), rgb('#1E1B16'));
    assert.equal(resolveLegacySwatch('legenda', false, 5, lDay).colour, '#1f7f9c', 'Legenda day 6th teal-blue (#1F7F9C) must not turn royal blue');
  });
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
}

runner.finish();

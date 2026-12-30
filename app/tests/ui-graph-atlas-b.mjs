#!/usr/bin/env node
// Atlas UI suite B: keyboard navigation (arrows, +, -, 0, Enter, Escape), reduced motion,
// theme & day/night repaint, empty archive, single-note archive, and 5,000-note readiness budget (< 4 s).
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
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
    () => window.graph?.atlas && !window.graph.atlas.moving && !window.graph.atlas.travels,
    null,
    { timeout: 25000 },
  );
  return f;
}

try {
  browser = await launchBrowser();

  // 1. Empty archive & single-note archive
  await runner.check('empty archive waits cleanly and single-note archive renders in Atlas without errors', async () => {
    const srv = await startRealServer();
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
      await page.getByText('Add a book').waitFor({ state: 'visible', timeout: 15000 });
      assert.equal(errors.length, 0, `empty archive must not throw: ${errors.join('; ')}`);

      // Add a single invented note -> Atlas renders 1 node and settles cleanly
      const res = await fetch(`${srv.baseUrl}/api/notes/file`, {
        method: 'POST',
        headers: { ...srv.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder: 'Fieldwork', title: 'Lone Cairn', content: '# Lone Cairn\n\nSingle boundary marker on the moor.\n' }),
      });
      assert.equal(res.status, 201);
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
      await page.reload({ waitUntil: 'domcontentloaded' });
      const f = await waitAtlasSettled(page);
      const count = await f.evaluate(() => window.graph.atlas.nodes.length);
      assert.equal(count, 1, 'single-note archive must render 1 node in Atlas');
      assert.equal(errors.length, 0, `single-note archive must not throw: ${errors.join('; ')}`);
    } finally {
      await ctx.close();
      await srv.stop().catch(() => {});
    }
  });

  // 2. Keyboard (arrows, +, -, 0, Enter, Escape), reduced motion, and theme + day/night repaint
  await runner.check('keyboard (+, -, 0, arrows, Escape, Enter), reduced motion, and theme/day-night repaint all work', async () => {
    const srv = await startRealServer();
    try {
      const root = path.join(srv.archiveDir, 'memory', 'notes');
      for (const [folder, titles] of [
        ['Quarry', ['Slate Ledge', 'Chalk Seam', 'Kiln Wall', 'Sluice Gate']],
        ['Harbor', ['Salt Bridge', 'North Jetty', 'Tide Gauge', 'Dry Dock']],
      ]) {
        const dir = path.join(root, folder);
        await fsp.mkdir(dir, { recursive: true });
        for (let i = 0; i < titles.length; i++) {
          const next = titles[(i + 1) % titles.length];
          await fsp.writeFile(
            path.join(dir, `${titles[i]}.md`),
            `# ${titles[i]}\n\nLinked to [[${folder}/${next}]] and [[Harbor/Salt Bridge]].\n`,
            'utf8',
          );
        }
      }

      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      try {
        await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
        const f = await waitAtlasSettled(page);

        // Under reduced motion, zoom & pan settle cleanly right away
        const k0 = await f.evaluate(() => window.graph.atlas.cam.k);
        await page.keyboard.press('+');
        await f.waitForFunction(prev => window.graph.atlas.cam.k > prev * 1.05 && !window.graph.atlas.travels, k0, { timeout: 6000 });
        const kPlus = await f.evaluate(() => window.graph.atlas.cam.k);
        assert.ok(kPlus > k0, `+ must zoom in (${k0} -> ${kPlus})`);

        await page.keyboard.press('-');
        await f.waitForFunction(prev => window.graph.atlas.cam.k < prev * 0.95 && !window.graph.atlas.travels, kPlus, { timeout: 6000 });
        const kMinus = await f.evaluate(() => window.graph.atlas.cam.k);
        assert.ok(kMinus < kPlus, `- must zoom out (${kPlus} -> ${kMinus})`);

        await page.keyboard.press('+');
        await f.waitForFunction(prev => window.graph.atlas.cam.k > prev * 1.05, kMinus, { timeout: 6000 });
        await page.keyboard.press('0');
        await f.waitForFunction(base => Math.abs(window.graph.atlas.cam.k - base) < base * 0.25 && !window.graph.atlas.travels, k0, { timeout: 6000 });

        // ArrowDown selects a hub & opens the card; Escape closes it
        await page.keyboard.press('ArrowDown');
        await page.locator('.gc:not([hidden])').waitFor({ state: 'visible', timeout: 6000 });
        await page.keyboard.press('Escape');
        await page.locator('.gc').waitFor({ state: 'hidden', timeout: 5000 });

        // Theme & day/night change repaints the Atlas canvas ground & CSS variables
        const bgMordantDay = await f.evaluate(() => document.documentElement.style.background);
        await page.evaluate(async () => {
          const { setTheme, chooseLight } = await import('/ui/js/themes.js');
          await setTheme('proof');
          chooseLight('night');
        });
        await f.waitForFunction(prev => document.documentElement.style.background !== prev, bgMordantDay, { timeout: 8000 });
        const bgProofNight = await f.evaluate(() => document.documentElement.style.background);
        assert.notEqual(bgProofNight, bgMordantDay, 'changing to Proof night must repaint Atlas');

        await page.evaluate(async () => {
          const { chooseLight } = await import('/ui/js/themes.js');
          chooseLight('day');
        });
        await f.waitForFunction(prev => document.documentElement.style.background !== prev, bgProofNight, { timeout: 8000 });
        const bgProofDay = await f.evaluate(() => document.documentElement.style.background);
        assert.notEqual(bgProofDay, bgProofNight, 'toggling day/night must repaint Atlas');

        // ArrowDown + Enter opens the selected note
        await page.keyboard.press('ArrowDown');
        await page.locator('.gc:not([hidden]) .mbt.main').waitFor({ state: 'visible', timeout: 6000 });
        await page.locator('.gc .mbt.main').focus();
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => location.hash.startsWith('#human-memory') || location.hash.includes('notes'), null, { timeout: 8000 });
        assert.equal(errors.length, 0, `no page errors expected: ${errors.join('; ')}`);
      } finally {
        await ctx.close();
      }
    } finally {
      await srv.stop().catch(() => {});
    }
  });

  // 3. 5,000 notes ready in under 4 s
  await runner.check('5,000-note archive reaches Atlas ready state in under 4 s', async () => {
    const srv = await startRealServer();
    try {
      const root = path.join(srv.archiveDir, 'memory', 'notes');
      const folders = Array.from({ length: 20 }, (_, i) => `Realm-${String(i + 1).padStart(2, '0')}`);
      for (const folder of folders) {
        const dir = path.join(root, folder);
        await fsp.mkdir(dir, { recursive: true });
        const writes = [];
        for (let j = 0; j < 250; j++) {
          const a = (j + 1) % 250;
          const cross = j % 25 === 0 ? ` [[Realm-01/Entry-${j}]]` : '';
          writes.push(fsp.writeFile(path.join(dir, `Entry-${j}.md`), `# Entry ${j}\n\n[[${folder}/Entry-${a}]]${cross}\n`, 'utf8'));
        }
        await Promise.all(writes);
      }
      // Warm server cache so we measure Atlas page load + layout + first ready frame cleanly
      const g = await fetch(`${srv.baseUrl}/api/graph?shape=atlas`, { headers: srv.headers }).then(r => r.json());
      assert.equal(g.nodes.length, 5000, `expected 5,000 nodes, got ${g.nodes.length}`);

      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      try {
        const t0 = performance.now();
        await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#graph`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(
          () => document.getElementById('graph-host')?.dataset.graph === 'atlas' && document.getElementById('graph-host')?.dataset.state === 'ready',
          null,
          { timeout: 15000 },
        );
        const fh = await page.locator('#graph-host iframe:not([hidden])').elementHandle();
        const f = await fh.contentFrame();
        await f.waitForFunction(() => window.graph?.atlas?.nodes?.length === 5000, null, { timeout: 10000 });
        const elapsedMs = Math.round(performance.now() - t0);
        console.log(`Atlas 5,000 notes ready in ${elapsedMs} ms`);
        assert.ok(elapsedMs < 4000, `5,000 notes must be ready under 4000 ms (took ${elapsedMs} ms)`);
      } finally {
        await ctx.close();
      }
    } finally {
      await srv.stop().catch(() => {});
    }
  });

  // 4. Dominant 7-letter land & inner folder never cut; only names > 30 letters wrap and end in "…"
  await runner.check('dominant 7-letter land and inner folder stay whole at 1920x1080 Proof night; >30-letter name wraps with ellipsis', async () => {
    const srv = await startRealServer();
    try {
      const root = path.join(srv.archiveDir, 'memory', 'notes');
      const longName = 'Chronicles of the Northern Tidal Survey and Coastal Boundary Measurements';
      const writeGroup = async (rel, count, prefix) => {
        const dir = path.join(root, ...rel.split('/'));
        await fsp.mkdir(dir, { recursive: true });
        await Promise.all(
          Array.from({ length: count }, (_, i) =>
            fsp.writeFile(path.join(dir, `${prefix}-${i + 1}.md`), `# ${prefix} ${i + 1}\n\nEntry ${i + 1}.\n`, 'utf8'),
          ),
        );
      };
      // One giant 7-letter land (Harbors: 120 notes + inner folder Channels: 20 notes) vs small 6-note neighbours + very long land
      await writeGroup('Harbors', 100, 'Berth');
      await writeGroup('Harbors/Channels', 20, 'Sounding');
      await writeGroup('Quarry', 6, 'Stone');
      await writeGroup('Orchard', 6, 'Bough');
      await writeGroup(longName, 8, 'Survey');

      const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      try {
        await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#graph`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(
          () => document.getElementById('graph-host')?.dataset.graph === 'atlas' && document.getElementById('graph-host')?.dataset.state === 'ready',
          null,
          { timeout: 25000 },
        );
        const fh = await page.locator('#graph-host iframe:not([hidden])').elementHandle();
        const f = await fh.contentFrame();
        await f.waitForFunction(
          () => window.graph?.atlas && !window.graph.atlas.moving && !window.graph.atlas.travels && window.graph.atlas.names.boxes.length >= 4,
          null,
          { timeout: 25000 },
        );
        const info = await f.evaluate(longId => {
          const a = window.graph.atlas;
          const byId = id => {
            const idx = a.lands.findIndex(l => l.id === id);
            return {
              idx,
              text: idx >= 0 ? a.names.landTexts.get(idx) || null : null,
              box: idx >= 0 ? a.names.boxes.find(b => b[0] === idx) || null : null,
            };
          };
          return {
            W: innerWidth,
            harbors: byId('Harbors'),
            channels: byId('Harbors/Channels'),
            quarry: byId('Quarry'),
            longLand: byId(longId),
          };
        }, longName);

        assert.equal(info.harbors.text, 'Harbors', `giant 7-letter land Harbors must never be cut: got "${info.harbors.text}"`);
        assert.ok(info.harbors.box && info.harbors.box[1] >= -2 && info.harbors.box[3] <= info.W + 2, 'Harbors label must fit unclipped');
        assert.equal(info.quarry.text, 'Quarry', `Quarry must be whole: got "${info.quarry.text}"`);
        if (info.channels.text) {
          assert.equal(info.channels.text, 'Channels', `inner folder Channels must not be cut: got "${info.channels.text}"`);
        }
        assert.ok(info.longLand.text && info.longLand.text.includes('\n') && info.longLand.text.endsWith('…'), `>30-letter land should wrap onto 2 lines ending in ellipsis: got "${info.longLand.text}"`);
        assert.ok(info.longLand.box && info.longLand.box[1] >= -2 && info.longLand.box[3] <= info.W + 2, 'long land label must stay inside window');
      } finally {
        await ctx.close();
      }
    } finally {
      await srv.stop().catch(() => {});
    }
  });
} finally {
  if (browser) await browser.close().catch(() => {});
}

runner.finish();

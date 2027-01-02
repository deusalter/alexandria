#!/usr/bin/env node
// Atlas land names: never cut while they can be shown whole (group width up to 0.42 of window,
// then two balanced lines, then smaller letters down to minimum size, and only if still too wide,
// ellipsis at a word boundary). Tested across 4/7/12/24-letter names in 1/2/5 words, large and
// small groups, 1280x800 and 1920x1080, opening view plus zoomed out and zoomed in.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;

// Strictly invented folder names covering 4, 7, 12, 24 letters in 1 word, 2 words, and 5 words,
// across both large (120 notes) and small (5-8 notes) groups.
const GROUPS = [
  { name: 'Harbors', count: 110, prefix: 'Berth' },                        // 7 letters, 1 word, LARGE
  { name: 'Harbors/Channels', count: 20, prefix: 'Sounding' },             // inner folder of LARGE
  { name: 'Tide', count: 6, prefix: 'Mark' },                              // 4 letters, 1 word, small
  { name: 'Soundingbook', count: 60, prefix: 'Log' },                      // 12 letters, 1 word, large
  { name: 'North Harbor', count: 6, prefix: 'Quay' },                      // 12 chars, 2 words, small
  { name: 'Electroencephalographies', count: 8, prefix: 'Trace' },         // 24 letters, 1 word, small
  { name: 'Hydrographic Soundings', count: 35, prefix: 'Chart' },          // 22 chars, 2 words, medium
  { name: 'Logs of the North Harbor', count: 7, prefix: 'Watch' },         // 24 chars, 5 words, small
  { name: 'Maps of a Quiet Bay Area', count: 40, prefix: 'Plot' },         // 24 chars, 6 words (5+ words), medium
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
    () => window.graph?.atlas && !window.graph.atlas.moving && !window.graph.atlas.travels && window.graph.atlas.names.boxes.length >= 6,
    null,
    { timeout: 25000 },
  );
  return f;
}

async function readDrawnNames(f) {
  return f.evaluate(() => {
    const a = window.graph.atlas;
    const out = [];
    for (let k = 0; k < a.lands.length; k++) {
      const l = a.lands[k];
      const text = a.names.landTexts.get(k) || null;
      const box = a.names.boxes.find(b => b[0] === k) || null;
      out.push({ id: l.id, name: l.name, depth: l.depth, text, box });
    }
    return { W: innerWidth, H: innerHeight, lands: out };
  });
}

try {
  srv = await startRealServer();
  const notesRoot = path.join(srv.archiveDir, 'memory', 'notes');
  for (const g of GROUPS) {
    const dir = path.join(notesRoot, ...g.name.split('/'));
    await fsp.mkdir(dir, { recursive: true });
    await Promise.all(
      Array.from({ length: g.count }, (_, i) =>
        fsp.writeFile(path.join(dir, `${g.prefix}-${i + 1}.md`), `# ${g.prefix} ${i + 1}\n\nEntry ${i + 1}.\n`, 'utf8'),
      ),
    );
  }

  browser = await launchBrowser();
  const topExpected = GROUPS.filter(g => !g.name.includes('/')).map(g => g.name);

  for (const vp of [{ width: 1280, height: 800 }, { width: 1920, height: 1080 }]) {
    await runner.check(`${vp.width}x${vp.height} Proof night: 4/7/12/24-letter 1/2/5-word names stay whole at opening, zoomed out, and zoomed in`, async () => {
      const ctx = await browser.newContext({ viewport: vp, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      const pageErrors = [];
      page.on('pageerror', e => pageErrors.push(e.message));
      try {
        await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#graph`, { waitUntil: 'domcontentloaded' });
        const f = await waitAtlasSettled(page);

        // 1. Opening view: EVERY top land name must be shown whole (zero "…") and within the window
        const openState = await readDrawnNames(f);
        for (const name of topExpected) {
          const entry = openState.lands.find(l => l.id === name);
          assert.ok(entry && entry.text, `[${vp.width}x${vp.height} opening] missing drawn name for "${name}"`);
          assert.ok(
            !entry.text.includes('…'),
            `[${vp.width}x${vp.height} opening] "${name}" was cut to "${entry.text}"`,
          );
          assert.equal(
            entry.text.replace(/\n/g, ' '),
            name,
            `[${vp.width}x${vp.height} opening] "${name}" text mismatch: "${entry.text}"`,
          );
          assert.ok(
            entry.box && entry.box[1] >= 0 && entry.box[3] <= openState.W,
            `[${vp.width}x${vp.height} opening] "${name}" box outside window: ${JSON.stringify(entry.box)} (W=${openState.W})`,
          );
        }

        // 2. Zoomed out: zero "…" on any drawn land name from the matrix
        await f.locator('#gl').focus();
        await page.keyboard.press('-');
        await page.keyboard.press('-');
        await f.waitForFunction(() => !window.graph.atlas.travels, null, { timeout: 10000 });
        await page.waitForTimeout(150);
        const outState = await readDrawnNames(f);
        const cutOut = outState.lands.filter(l => l.text && l.text.includes('…'));
        assert.equal(
          cutOut.length,
          0,
          `[${vp.width}x${vp.height} zoomed out] cut names: ${JSON.stringify(cutOut.map(x => [x.name, x.text]))}`,
        );

        // 3. Zoomed in on the dominant 7-letter land (Harbors + inner Channels): zero "…"
        await page.keyboard.press('0');
        await f.waitForFunction(() => !window.graph.atlas.travels, null, { timeout: 10000 });
        const harborBox = await f.evaluate(() => {
          const a = window.graph.atlas;
          const k = a.lands.findIndex(l => l.id === 'Harbors');
          const b = a.names.boxes.find(x => x[0] === k);
          return b ? { x: (b[1] + b[3]) / 2, y: (b[2] + b[4]) / 2 } : null;
        });
        assert.ok(harborBox, `[${vp.width}x${vp.height}] Harbors label box must exist`);
        await f.locator('#gl').click({ position: { x: harborBox.x, y: harborBox.y } });
        await f.waitForFunction(() => !window.graph.atlas.travels, null, { timeout: 10000 });
        await page.waitForTimeout(150);
        const inState = await readDrawnNames(f);
        const cutIn = inState.lands.filter(l => l.text && l.text.includes('…'));
        assert.equal(
          cutIn.length,
          0,
          `[${vp.width}x${vp.height} zoomed in] cut names: ${JSON.stringify(cutIn.map(x => [x.name, x.text]))}`,
        );
        const channels = inState.lands.find(l => l.id === 'Harbors/Channels');
        if (channels?.text) {
          assert.equal(channels.text.replace(/\n/g, ' '), 'Channels', 'inner folder Channels must stay whole');
        }

        assert.equal(pageErrors.length, 0, `page errors: ${pageErrors.join('; ')}`);
      } finally {
        await ctx.close();
      }
    });
  }
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
}

runner.finish();

#!/usr/bin/env node
// First light: a page is seen with its own faces, or not yet. Nothing on it changes its face or its place before your eyes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { startRealServer, launchBrowser, authenticateContext, createRunner, ALL_THEMES } from './ui-harness.mjs';

const runner = createRunner();
const archive = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-first-light-'));
await generateSyntheticArchive({ archiveDir: archive, books: 3, chapters: 3, notes: 6, manuscripts: 1, memories: 4, seed: 11, force: true });
const srv = await startRealServer({ archiveDir: archive, keepArchive: true });
const browser = await launchBrowser();

/** Opens the app with its faces arriving late, and writes down, frame by frame, how wide the words are that can be seen. */
async function open(theme, hash, late = 120) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  await ctx.addInitScript(() => {
    window.requestIdleCallback = () => 0; // what the app fetches in advance stays away
    const was = new Map(), told = (window.changed = []);
    window.seenAt = null;
    const look = () => {
      const main = document.getElementById('main'), held = main?.getAnimations().some(a => a.playState === 'paused'); // where its movement begins nothing of it is seen
      const words = [...document.querySelectorAll('#head .wordmark, #places a, #tools .tool, #main h1, #main h2, #main .blk, #main .cm-line, #main button, #main a')].filter(el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !(held && main.contains(el)) && el.getClientRects().length).slice(0, 160);
      if (words.length && main?.firstElementChild) window.seenAt ??= performance.now();
      for (const el of words) {
        const r = el.getBoundingClientRect(), now = [r.left, r.width, r.height].map(Math.round), before = was.get(el);
        if (before && now.some((n, i) => Math.abs(n - before[i]) > 1)) told.push(`${el.id || el.className || el.tagName} “${el.textContent.slice(0, 24)}”: ${before} → ${now}`);
        was.set(el, now);
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  const page = await ctx.newPage();
  await page.route('**/*.woff2', async r => { await new Promise(done => setTimeout(done, late)); await r.continue().catch(() => {}); });
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&fresh=1${hash}`);
  await page.waitForFunction(() => window.seenAt != null);
  return { ctx, page };
}
const rested = page => page.evaluate(async () => { await document.fonts.ready; for (let i = 0; i < 12; i++) await new Promise(r => requestAnimationFrame(r)); return window.changed; });

try {
  const work = fs.readdirSync(path.join(archive, 'books'))[0];
  for (const hash of ['#library', '#reader/' + work, '#morning']) await runner.check(`${hash.split('/')[0]} opens in its own faces in every theme, and no word changes its width or place afterwards`, async () => {
    const wrong = [];
    for (const theme of ALL_THEMES) {
      const { ctx, page } = await open(theme, hash);
      const changed = await rested(page);
      if (changed.length) wrong.push(`${theme}: ${changed.slice(0, 3).join('; ')}`);
      await ctx.close();
    }
    assert.deepEqual(wrong, []);
  });

  await runner.check('nor does one on any place you go to for the first time', async () => {
    const wrong = [], draft = fs.readdirSync(path.join(archive, 'manuscripts'))[0];
    for (const theme of ['mordant', 'habitus', 'tacet']) {
      const { ctx, page } = await open(theme, '#library');
      await rested(page);
      for (const hash of ['#reader/' + work, '#morning', '#studio/' + draft, '#human-memory', '#discovery', '#sources', '#settings']) {
        await page.evaluate(async to => {
          const before = document.querySelector('#main > *'); window.changed.length = 0; location.hash = to;
          while (document.querySelector('#main > *') === before || !document.querySelector('#main > *')) await new Promise(r => requestAnimationFrame(r));
          for (const end = performance.now() + 600; performance.now() < end;) await new Promise(r => requestAnimationFrame(r));
        }, hash);
        const changed = await rested(page);
        if (changed.length) wrong.push(`${theme} ${hash.split('/')[0]}: ${changed.slice(0, 4).join('; ')}`);
      }
      await ctx.close();
    }
    assert.deepEqual(wrong, []);
  });

  await runner.check('faces that do not come hold the page for a moment only', async () => {
    const { ctx, page } = await open('mordant', '#library', 20000);
    const after = await page.evaluate(() => window.seenAt - performance.getEntriesByType('resource').find(e => e.name.includes('/js/shell.js')).responseEnd);
    assert.ok(after < 4500, `seen ${Math.round(after)} ms after the app was there`);
    await ctx.close();
  });
} finally {
  await browser.close();
  await srv.stop(false);
  fs.rmSync(archive, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);

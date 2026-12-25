#!/usr/bin/env node
// Three hundred books in a pile, for choosing one: only those in sight and near it are laid out, and each that comes into
// sight has its author on it where there is room, as it had when all of them were laid out at once.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner(), archive = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-long-pile-'));
let srv = null, browser = null;
try {
  await generateSyntheticArchive({ archiveDir: archive, books: 300, chapters: 1, notes: 0, manuscripts: 0, memories: 0, seed: 7, force: true });
  srv = await startRealServer({ archiveDir: archive, keepArchive: true });
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&fresh=1#discovery`);
  await page.waitForSelector('.pick.l .sp[data-by]');

  // In sight: laid out, and signed exactly where the author fits beside the title.
  const inSight = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => {
    const author = new Map(window.ALEXANDRIA.works.map((w) => [w.short || w.title, w.author]));
    const pick = document.querySelector('.pick.l'), box = pick.getBoundingClientRect();
    const seen = [...pick.querySelectorAll('.sp')].filter((b) => { const r = b.getBoundingClientRect(); return r.bottom > box.top && r.top < box.bottom; });
    done(seen.map((b) => {
      const drawn = b.firstElementChild.checkVisibility({ contentVisibilityAuto: true }), signed = Boolean(b.dataset.by);
      b.dataset.by = author.get(b.textContent);
      const room = b.scrollWidth <= b.clientWidth;
      if (!signed) delete b.dataset.by;
      return { name: b.textContent, drawn, room, signed };
    }));
  }))));
  const right = (seen) => { assert.ok(seen.length > 5, `${seen.length} in sight`); for (const s of seen) assert.ok(s.drawn && s.signed === s.room, JSON.stringify(s)); };

  await runner.check('at first only what is in sight, and near it, is laid out', async () => {
    right(await inSight());
    const drawn = await page.evaluate(() => [...document.querySelectorAll('.pick.l .sp > span')].filter((s) => s.checkVisibility({ contentVisibilityAuto: true })).length);
    assert.ok(drawn < 100, `${drawn} of 300 were laid out`);
  });
  await runner.check('the last book is reached by its arrow, and by its name', async () => {
    await page.locator('.pick.l .any').focus();
    await page.keyboard.press('ArrowUp');
    const last = await page.evaluate(() => { const all = document.querySelectorAll('.pick.l button'); return document.activeElement === all[all.length - 1]; });
    assert.ok(last, 'the arrow did not go to the last one');
    const seen = await inSight();
    right(seen);
    assert.ok(seen.some((s) => s.signed), 'nobody signed there');
    const middle = await page.evaluate(() => document.querySelectorAll('.pick.l .sp')[150].textContent);
    await page.waitForTimeout(950); // what was typed is forgotten
    await page.keyboard.type(middle.toLowerCase());
    assert.equal(await page.evaluate(() => document.activeElement.textContent), middle);
    right(await inSight());
  });
} finally {
  await browser?.close();
  await srv?.stop?.();
  fs.rmSync(archive, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);

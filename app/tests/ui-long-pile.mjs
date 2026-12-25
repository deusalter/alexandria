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
  // A new archive's books come in parts, and the page is drawn again with each: what is looked at here is what comes after.
  for (const end = Date.now() + 60000; (await (await fetch(`${srv.baseUrl}/api/health`, { headers: srv.headers })).json()).indexing;) {
    assert.ok(Date.now() < end, 'the new archive was still being indexed after a minute');
    await new Promise((r) => setTimeout(r, 50));
  }
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&fresh=1#discovery`);
  await page.waitForSelector('.pick.l .sp[data-by]');
  assert.equal(await page.locator('.pick.l .sp').count(), 300);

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
  await runner.check('in a narrow window too, the chosen book is in sight, and when you come back', async () => {
    const chosen = () => page.evaluate(() => { const on = document.querySelector('.pick.l .on'), box = on.closest('.pick').getBoundingClientRect(), r = on.getBoundingClientRect(); return { name: on.textContent, seen: r.top >= box.top - 1 && r.bottom <= box.bottom + 1, at: [r.top, r.bottom, box.top, box.bottom].map(Math.round) }; });
    for (const width of [700, 900]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('about:blank'); // nothing is laid out yet
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&fresh=1#discovery`);
      await page.waitForSelector('.pick.l .sp[data-by]');
      await page.locator('.pick.l .any').focus();
      await page.keyboard.press('ArrowUp');
      const last = await chosen();
      assert.ok(last.seen, `${width}: ${JSON.stringify(last)}`);
      await page.evaluate(() => window.AX.go('#library'));
      await page.waitForSelector('.page.library');
      await page.evaluate(() => window.AX.go('#discovery'));
      await page.waitForSelector('.pick.l .on.sp');
      const back = await chosen();
      assert.ok(back.seen && back.name === last.name, `${width}, back: ${JSON.stringify(back)}`);
    }
  });
  await runner.check('where several may be chosen, the one you press or reach is in sight, not the first chosen', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('about:blank');
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&fresh=1#errands/new`);
    await page.waitForSelector('.en > .pick .sp[data-by]');
    const focused = () => page.evaluate(() => { const it = document.activeElement, pick = it.closest('.pick'), box = pick.getBoundingClientRect(), r = it.getBoundingClientRect(); return { name: it.textContent, top: pick.scrollTop, seen: r.top >= box.top - 1 && r.bottom <= box.bottom + 1 }; });
    await page.locator('.en > .pick button').first().focus();
    for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowDown');
    const reached = await focused();
    assert.ok(reached.seen && reached.top > 0, `by the arrows: ${JSON.stringify(reached)}`);
    await page.locator('.en > .pick button').nth(3).click();
    await page.evaluate(() => { document.querySelector('.en > .pick').scrollTop = 2500; });
    await page.waitForTimeout(100); // what came into sight is laid out
    const at = await page.evaluate(() => { const pick = document.querySelector('.en > .pick'), box = pick.getBoundingClientRect(), b = [...pick.children].find((x) => x.getBoundingClientRect().top > box.top + 100), r = b.getBoundingClientRect(); return [r.left + 40, r.top + r.height / 2, b.textContent]; });
    await page.mouse.click(at[0], at[1]);
    const pressed = await focused();
    assert.ok(pressed.seen && pressed.name === at[2] && pressed.top > 2000, `by the mouse: ${JSON.stringify(pressed)}`);
    assert.equal(await page.locator('.en > .pick .on').count(), 2);
  });
} finally {
  await browser?.close();
  await srv?.stop?.();
  fs.rmSync(archive, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);

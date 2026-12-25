#!/usr/bin/env node
// Tacet's daybook: between two days stand the rests of the days without one, as many as there were, and never on a word.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), DAY = 864e5, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-silence-'));
const iso = (ago) => { const d = new Date(Date.now() - ago * DAY); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
// So many days ago something was written: today, the day before, and then after 1, 2, 3, 6, 8, 9, 20 and 80 days without.
const wrote = [0, 1, 3, 6, 10, 17, 26, 36, 57, 138], quiet = [0, 1, 2, 3, 6, 8, 9, 20, 80];
fs.mkdirSync(path.join(dir, 'memory/yours'), { recursive: true });
for (const ago of wrote) fs.writeFileSync(path.join(dir, 'memory/yours', `${iso(ago)}-entry.md`), `---\nid: h-${iso(ago)}\ndate: ${iso(ago)}\ntitle: ${iso(ago)}\nkind: journal\n---\n\nOne line of ${iso(ago)}.\n\nAnd another under it.\n`);
const srv = await startRealServer({ archiveDir: dir, keepArchive: true }), browser = await launchBrowser();
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);
  const page = await context.newPage(); page.setDefaultTimeout(8000);
  const open = async (hash, theme = 'tacet') => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=${theme}&light=day#${hash}`); await page.waitForSelector('.db-day'); };
  const drawn = () => page.waitForFunction((n) => document.querySelectorAll('.t-silence.of').length === n, quiet.filter(Boolean).length);

  await runner.check('under each day stand the days of silence before it, and none where there were none', async () => {
    await open('human-memory'); await drawn();
    assert.deepEqual(await page.locator('.db-day').evaluateAll((all) => all.map((r) => Number(r.dataset.silence || 0))), [...quiet, 0]);
  });
  await runner.check('the rests add up: up to eight days are counted out, more are as long as they were', async () => {
    const got = await page.evaluate(() => [...document.querySelectorAll('.db-day[data-silence]')].map((row) => {
      row.style.contentVisibility = 'visible'; const s = row.querySelector('.t-silence.of'), u = s.getBoundingClientRect().height / 33;
      return { n: Number(row.dataset.silence), room: s.getBoundingClientRect().width, rests: [...s.querySelectorAll('.rest')].map((r) => { const b = r.getBoundingClientRect(); return { w: b.width / u, h: b.height / u, px: b.width }; }) };
    }));
    for (const { n, room, rests } of got) {
      if (n <= 8) assert.equal(rests.reduce((sum, r) => sum + (r.h > 12 ? 4 : r.h > 6 ? 2 : 1), 0), n, `${n} days: ${JSON.stringify(rests)}`);
      else { const long = rests.filter((r) => r.w > 5); assert.equal(long.length, Math.ceil(n / 31)); const share = long.reduce((s, r) => s + r.px, 0) / room; assert.ok(Math.abs(share - Math.min(1, n / 31)) < .05, `${n} days: ${share}`); }
    }
  });
  await runner.check('no rest lies on a word, in a wide window and in a small one', async () => {
    for (const width of [1920, 1280, 700]) {
      await page.setViewportSize({ width, height: 800 }); await open('human-memory'); await drawn();
      const bad = await page.evaluate(() => { const on = []; document.querySelectorAll('.db-day, .db-month').forEach((e) => { e.style.contentVisibility = 'visible'; });
        const words = [...document.querySelectorAll('.db :is(p, b, span, textarea, .db-month, .db-date)')].map((e) => { const r = document.createRange(); r.selectNodeContents(e); const b = r.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, say: e.className + e.tagName + e.textContent.slice(0, 20) }; }).filter((b) => b.width);
        for (const s of document.querySelectorAll('.t-silence')) { const a = s.getBoundingClientRect(); for (const b of words) if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) on.push(`${s.parentNode.dataset.date}: ${b.say}`); } return on; });
      assert.deepEqual(bad, [], String(width));
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  });
  await runner.check('another theme has no rests, and they go when you change to one', async () => {
    await open('human-memory'); await drawn(); await page.evaluate(() => { document.activeElement?.blur(); }); await open('human-memory', 'mordant');
    assert.equal(await page.locator('.t-silence, .db-day[data-silence]').count(), 0);
  });
} finally { await browser.close(); await srv.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
process.exit(runner.finish() ? 1 : 0);

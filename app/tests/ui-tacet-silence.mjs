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
  await runner.check('an entry with a time in its date, one of a day to come and one without a day that can be read leave the others their rests', async () => {
    const odd = [[iso(3), `${iso(3)}T21:40`], [iso(-5), iso(-5)], ['odd', '2026-19-77']];
    for (const [name, date] of odd) fs.writeFileSync(path.join(dir, 'memory/yours', `${name}-odd.md`), `---\nid: h-odd-${name}\ndate: ${date}\ntitle: Odd ${name}\nkind: journal\n---\n\nOdd.\n`);
    await page.waitForTimeout(300); const said = () => page.locator('.db-day').evaluateAll((all) => all.filter((r) => Number(r.dataset.silence)).map((r) => Number(r.dataset.silence)));
    for (let k = 0; k < 40; k++) { await open('human-memory'); if (await page.getByText('Odd.', { exact: true }).count() === 3) break; await page.waitForTimeout(200); }
    assert.equal(await page.getByText('Odd.', { exact: true }).count(), 3, 'the three entries are on the page');
    // From five days to come to yesterday: four days without anything, since today is on the page.
    assert.deepEqual((await said()).sort((a, b) => a - b), [...quiet.filter(Boolean), 4].sort((a, b) => a - b));
    for (const [name] of odd) fs.rmSync(path.join(dir, 'memory/yours', `${name}-odd.md`));
  });
  await runner.check('a page that does not go by date has no rests', async () => {
    const got = await page.evaluate(async () => {
      const { currentTheme } = await import('/ui/js/theme-kit.js'), seen = (days) => { const main = document.createElement('main'); main.innerHTML = '<div class="nts days"><div class="db">' + days.map(([id, d]) => `<section class="db-day" data-id="${id}" data-date="${d}"></section>`).join('') + '</div></div>'; currentTheme().decorate(main, {}); return [...main.querySelectorAll('.db-day')].map((r) => Number(r.dataset.silence || 0)); };
      return { mixed: seen([['today', '2026-06-30'], ['a', '2026-06-01'], ['b', '2026-06-20'], ['c', '2026-06-10']]), up: seen([['today', '2026-06-30'], ['a', '2026-06-01'], ['b', '2026-06-10'], ['c', '2026-06-20']]) };
    });
    assert.deepEqual(got, { mixed: [0, 0, 0, 0], up: [0, 8, 9, 0] });
  });
  await runner.check('years of silence are bars that can be told apart, as many as there were', async () => {
    for (const [n, bars] of [[700, 23], [3650, 10], [7300, 20], [10950, 3]]) for (const width of [1920, 1280, 700]) {
      await page.setViewportSize({ width, height: 800 });
      const got = await page.evaluate(async (days) => { const { silence } = await import('/ui/themes/tacet/silence.js'), row = document.querySelector('.db-day'); row.querySelectorAll('.t-silence').forEach((e) => e.remove()); const was = row.dataset.silence; row.dataset.silence = days; silence(row); const all = [...row.querySelectorAll('.rest:not(.end)')].map((r) => r.getBoundingClientRect()); row.querySelectorAll('.t-silence').forEach((e) => e.remove()); if (was) row.dataset.silence = was; else delete row.dataset.silence; return { n: all.length, thin: Math.min(...all.slice(0, -1).map((b) => b.width)), near: Math.min(...all.slice(1).map((b, i) => b.left - all[i].right)) }; }, n);
      assert.equal(got.n, bars, `${n} days`); assert.ok(got.thin >= 4 && got.near >= 2.5, `${n} days at ${width}: ${JSON.stringify(got)}`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  });
  await runner.check('another theme has no rests, and they go when you change to one', async () => {
    await open('human-memory'); await drawn(); await page.evaluate(() => { document.activeElement?.blur(); }); await open('human-memory', 'mordant');
    assert.equal(await page.locator('.t-silence, .db-day[data-silence]').count(), 0);
  });
} finally { await browser.close(); await srv.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
process.exit(runner.finish() ? 1 : 0);

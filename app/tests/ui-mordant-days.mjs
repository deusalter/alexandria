#!/usr/bin/env node
// Mordant: the Daybook grows. A day you wrote on has a blossom, the wider the more you wrote; a place in a book has a leaf in the
// colour of that book's flower; today is in bud until you write, and opens under your hands.
import fs from 'node:fs';
import path from 'node:path';
import { equal, ok, openReader, select } from './helpers/reader.mjs';

const iso = (ago) => { const d = new Date(Date.now() - ago * 864e5); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const LONG = [3, 4, 5, 6, 7, 8, 9].find((ago) => new Date(iso(ago) + 'T12:00').getDay() === 3); // the most words on a Wednesday, whose name is the longest
const t = await openReader(['w-moby-dick', 'w-phaedrus']), check = t.runner.check, WORDS = 'The hedge has only now begun to close again. ';
const day = (ago, text) => { const at = path.join(t.dir, 'memory/yours'); fs.mkdirSync(at, { recursive: true }); fs.writeFileSync(path.join(at, `${iso(ago)}-entry.md`), `---\nid: h-${iso(ago)}\ndate: ${iso(ago)}\ntitle: ${iso(ago)}\nkind: journal\n---\n\n${text}\n`); };
const flowers = (p) => p.$$eval('.db-day', (rows) => Object.fromEntries(rows.map((r) => { const o = r.querySelector('.m-day .m-open'); return [r.dataset.date, o ? +/scale\(([\d.]+)/.exec(o.getAttribute('transform'))[1] : r.querySelector('.m-day .m-bud') ? 'bud' : r.querySelector('.m-one') ? 'leaf' : '']; }).reverse()));
const leaves = (p) => p.$$eval('.db-day .m-one', (l) => l.map((e) => [e.dataset.book, e.querySelector('.m-dye').dataset.dye]));
const mordant = async (p) => { await p.evaluate(() => AX.userSetTheme('mordant', { quiet: true })); await p.waitForSelector('.db .m-grown', { state: 'attached' }); };

await check('a blossom for every day you wrote, wider for more words; a bud for today; a leaf for each place in a book', async () => {
  day(1, WORDS); day(2, WORDS.repeat(12)); day(LONG, WORDS.repeat(120)); await t.restart(); const p = await t.page('#human-memory', { ready: '.db' }); await mordant(p);
  await p.waitForFunction((d) => document.querySelectorAll('.m-day .m-open').length === 3 && document.querySelector(`[data-date="${d}"] .m-bud`), iso(0)).catch(async () => { throw new Error('there is ' + JSON.stringify(await flowers(p))); });
  equal(await p.evaluate(() => [...document.querySelectorAll('.db-day')].filter((r) => { const top = r.getBoundingClientRect().top - parseFloat(getComputedStyle(r).overflowClipMargin); return [...r.querySelectorAll('.m-open path')].some((e) => e.getBoundingClientRect().top < top); }).map((r) => r.dataset.date)), [], 'petals cut off at the top'); const f = await flowers(p); ok(f[iso(1)] < f[iso(2)] && f[iso(2)] < f[iso(LONG)], 'wider with more words: ' + JSON.stringify(f)); equal(await leaves(p), [], 'no leaves yet'); await p.close();
});
await check('today opens while you write, and closes when you take the words out again', async () => {
  const p = await t.page('#human-memory', { ready: '.db' }); await mordant(p); const box = p.locator('.today .db-write'); await box.click(); await p.keyboard.type('Rain.'); await p.waitForSelector('.today .m-open'); await box.fill(''); await p.waitForSelector('.today .m-bud'); await p.close();
});
await check('a place you marked has a leaf in the dye of its book, on the Daybook and among your marks, and the stem goes on between them', async () => {
  const p = await t.page('#reader/t-moby-dick-42'); await p.evaluate(() => AX.userSetTheme('mordant', { quiet: true }));
  for (const [block, words] of [['t-moby-dick-42:1', 'What the white whale was to Ahab'], ['t-moby-dick-42:2', 'Aside from those']]) { await select(p, block, words); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Mine.'); await p.keyboard.press('Escape'); }
  await p.waitForFunction(() => document.querySelectorAll('.m-vine .m-open').length === 2); const flower = await p.evaluate(() => +document.querySelector('.m-vine .m-open .m-tint').dataset.cell.at(-1));
  for (const place of ['#human-memory', '#human-memory/marks']) {
    await p.evaluate((h) => { location.hash = h; }, place); await p.waitForFunction(() => document.querySelectorAll('.db-day .m-one').length === 2);
    equal(await leaves(p), Array(2).fill(['w-moby-dick', ['ochre', 'rose', 'slate', '', 'russet'][flower]]), 'the leaves in ' + place);
    equal(await p.evaluate(() => {
      const out = [], box = (r) => [r.left, r.top, r.right, r.bottom], rows = [...document.querySelectorAll('.db-day')].filter((r) => r.querySelector('.m-grown')), words = [...document.querySelectorAll('.db-date b, .db-date span, .db-quote, .db-note p, .db-from, .sheet p')].flatMap((e) => { const r = document.createRange(); r.selectNodeContents(e); return [...r.getClientRects()].map((c) => [e.textContent.slice(0, 20), box(c)]); });
      for (const e of document.querySelectorAll('.db :is(.m-one, .m-open, .m-bud) > path[fill=none]')) { const g = box(e.getBoundingClientRect()); for (const [text, w] of words) if (g[0] < w[2] - 1 && g[2] > w[0] + 1 && g[1] < w[3] - 4 && g[3] > w[1] + 4) out.push(text); }
      for (const r of rows) { const on = r.querySelector('.m-on > path'), after = r.nextElementSibling?.querySelector('.m-day > path'); if (on && !(after && Math.abs(on.getBoundingClientRect().bottom - after.getBoundingClientRect().top) < 1.5)) out.push('the stem breaks'); if (on && on.getBoundingClientRect().bottom - r.getBoundingClientRect().bottom > parseFloat(getComputedStyle(r).overflowClipMargin) + .5) out.push('the stem is cut off'); } return out;
    }), [], 'on a word, or broken, in ' + place);
  }
  await p.close();
});
await check('the rows stand where they stand without it, and it is gone in a small window and in another theme', async () => {
  const p = await t.page('#human-memory', { ready: '.db' }); await mordant(p); await p.waitForFunction(() => document.querySelectorAll('.db .m-open').length === 3);
  const tops = () => p.$$eval('.db-day > :last-child', (l) => l.map((e) => Math.round(e.getBoundingClientRect().top))), now = await tops();
  equal(await p.evaluate(() => [...document.querySelectorAll('.db-day')].every((r) => !r.lastElementChild.matches('.m-grown'))), true, 'the words are the last in their row');
  const eyes = await p.evaluate(() => [...document.querySelectorAll('.db .m-grown')].every((e) => e.getAttribute('aria-hidden') === 'true' && getComputedStyle(e).pointerEvents === 'none')); equal(eyes, true, 'for the eyes alone'); await p.evaluate(() => document.querySelectorAll('.db .m-grown').forEach((e) => e.remove())); equal(await tops(), now, 'the days'); await p.reload(); await p.waitForSelector('.db .m-grown', { state: 'attached' });
  await p.setViewportSize({ width: 700, height: 800 }); equal(await p.locator('.db .m-grown').filter({ visible: true }).count(), 0, 'at 700'); await p.setViewportSize({ width: 1280, height: 800 });
  await p.evaluate(() => AX.userSetTheme('tacet', { quiet: true })); await p.waitForFunction(() => document.documentElement.dataset.theme === 'tacet' && document.querySelector('.db')); equal(await p.locator('.m-grown').filter({ visible: true }).count(), 0, 'in Tacet'); await p.close();
});
await t.finish();

#!/usr/bin/env node
// Habitus: the ground beside the trash holds what is in the trash, in its order, and nothing else.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';
import { fossil, kinds, lay, layers } from '../ui/themes/habitus/fossils.js';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); }, DAY = 864e5, now = Date.UTC(2026, 5, 15, 12);
const some = (n, days) => Array.from({ length: n }, (_, i) => ({ id: 'tr-' + i, at: now - days(i) * DAY - i }));

await runner.check('what was thrown away earlier lies deeper, and no two lie on each other, however many there are', () => {
  for (const [w, h, u] of [[190, 480, 1], [290, 700, 1], [420, 1100, 1.2]]) for (const n of [1, 2, 6, 40, 100, 300]) for (const days of [() => 0, (i) => i, (i) => i * 40, (i) => Math.floor(i / 9) * 13]) {
    const items = some(n, days), { size, beds, foot } = lay(items, { w, h, u, now }), all = beds.flatMap((b) => b.items); ok(all.map((x) => x.it.id).join() === items.map((x) => x.id).join(), 'not everything is there, in its order');
    beds.forEach((b, i) => { ok(b.foot > b.top && (!i || b.top > beds[i - 1].foot), 'a layer in another'); for (const o of b.items) ok(o.y - size * .42 >= b.top - 1 && o.y + size * .42 <= b.foot + 1 && o.x > 0 && o.x < w, `${n} in ${w}×${h}: one lies outside its layer`); });
    ok(foot <= h, `${n} in ${w}×${h}: the last layer is out of sight`); all.forEach((a, i) => all.slice(i + 1).forEach((b) => ok(Math.hypot(a.x - b.x, a.y - b.y) > size * .5, `${n}: two on each other`)));
  }
});
await runner.check('longer without throwing anything away is thicker rock', () => { const { beds } = lay([{ id: 'a', at: now }, { id: 'b', at: now - DAY }, { id: 'c', at: now - 90 * DAY }], { w: 290, h: 700, u: 1, now }); ok(beds.length === 3 && beds[2].top - beds[1].foot > (beds[1].top - beds[0].foot) * 1.5, JSON.stringify(beds.map((b) => [b.top, b.foot]))); });
await runner.check('a layer for each day, or month, or year', () => { ok(layers(some(5, (i) => i)).length === 5, 'days'); ok(layers(some(60, (i) => i)).length <= 3, 'months'); const old = layers(some(30, (i) => i * 365)); ok(old.length === 7 && old.flatMap((l) => l.items).length === 30, 'years'); });
await runner.check('one kind for a folder, and every drawing whole', () => {
  const k = kinds(['Essays', 'People', 'Essays', '']); ok(k.size === 3 && new Set(k.values()).size === 3, 'two folders with one kind');
  const eggs = (holds) => fossil({ id: 'n', kind: 'folder', holds }, 104).length; ok(eggs(1) < eggs(2) && eggs(2) < eggs(6), 'a nest does not say how many'); ok(new Set([0, 1, 2, 3].map((n) => fossil({ id: 'n', kind: 'folder', holds: n }, 104))).size === 4, 'a folder of which nothing is known looks like another');
  const some = ['A', 'B', 'C', 'D', 'E', 'F', 'G']; for (let i = 1; i < 7; i++) { const a = kinds(some.slice(0, i)), b = kinds(some.slice(0, i + 1)); ok([...a].every(([f, kind]) => b.get(f) === kind), `${some[i]} joining them changes another`); }
  for (const high of [12, 40, 170]) for (const what of [...Array(7).keys()].map((folder) => ({ kind: 'note', folder })).concat({ kind: 'folder', holds: 3 }, { kind: 'template' }, { kind: 'file' })) for (let i = 0; i < 12; i++) ok(!/NaN|undefined|Infinity/.test(fossil({ id: 'x' + i, ...what }, high)), JSON.stringify(what));
});

const srv = await startRealServer(), browser = await launchBrowser(), errors = [];
try {
  const notes = path.join(srv.archiveDir, 'memory/notes'), put = (p) => { const at = path.join(notes, p); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, 'A few words.\n'); };
  ['Plans/One.md', 'Plans/Two.md', 'Old/Three.md', 'Box/a.md', 'Box/b.md'].forEach(put);
  const post = async (url, body) => { const r = await fetch(srv.baseUrl + url, { method: 'POST', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify(body) }); ok(r.ok, `${url}: ${r.status}`); };
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);
  const page = await context.newPage(); page.on('pageerror', (e) => errors.push(e.message));
  const open = async (theme = 'habitus') => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint#human-memory/trash`, { waitUntil: 'load' }); };
  await runner.check('an empty trash has no ground beside it', async () => { await open(); await page.waitForSelector('.no-art.is-drawn'); ok(!(await page.locator('.hb-ground').count()), 'there is one'); });
  await runner.check('one for each thing in the trash, and the one you point at is marked', async () => {
    for (const p of ['Plans/One.md', 'Plans/Two.md', 'Old/Three.md', 'Box']) await post('/api/notes/trash', { path: p });
    await open(); await page.waitForSelector('.hb-ground use'); ok(await page.locator('.hb-ground use').count() === 4 && await page.locator('.tr-row').count() === 4, 'not as many as rows');
    for (const i of [2, 0]) { await page.locator('.tr-row').nth(i).hover(); await page.waitForSelector(`.hb-ground use.is-at[data-at="${i}"]`, { state: "attached" }); ok(await page.locator('.hb-ground use.is-at').count() === 1, 'more than one is marked'); }
    await page.locator('.tr-row > button').nth(3).focus(); await page.waitForSelector('.hb-ground use.is-at[data-at="3"]');
  });
  await runner.check('it is out of the way of hand and ear, and of the words', async () => {
    const it = await page.evaluate(() => { const g = document.querySelector('.hb-ground'), a = g.getBoundingClientRect(), b = document.querySelector('.nt-leaf').getBoundingClientRect(); return { ear: g.getAttribute('aria-hidden'), hand: getComputedStyle(g).pointerEvents, clear: a.left > b.right, wide: document.documentElement.scrollWidth <= innerWidth }; });
    ok(it.ear === 'true' && it.hand === 'none' && it.clear && it.wide, JSON.stringify(it));
  });
  await runner.check('after Put back by keyboard the next one is marked, as its button has the focus', async () => {
    await page.locator('.tr-row > button').nth(1).press('Enter'); await page.waitForFunction(() => document.querySelectorAll('.hb-ground use').length === 3 && document.activeElement.closest('.tr-row')); const at = await page.evaluate(() => [...document.querySelectorAll('.tr-row')].indexOf(document.activeElement.closest('.tr-row'))); await page.waitForSelector(`.hb-ground use.is-at[data-at="${at}"]`, { state: 'attached', timeout: 3000 });
  });
  await runner.check('put back, it lies there no more', async () => { await page.locator('.tr-row > button').first().click(); await page.waitForFunction(() => document.querySelectorAll('.hb-ground').length === 1 && document.querySelectorAll('.hb-ground use').length === 2); });
  await runner.check('no other theme and no small window has it', async () => {
    await page.setViewportSize({ width: 700, height: 800 }); await open(); await page.waitForSelector('.tr-row'); await page.waitForTimeout(400); ok(!(await page.locator('.hb-ground').isVisible()), 'in a small window');
    await page.setViewportSize({ width: 1280, height: 800 }); await page.waitForSelector('.hb-ground use'); await open('mordant'); await page.waitForSelector('.tr-row'); ok(!(await page.locator('.hb-ground').count()), 'in Mordant');
  });
  await runner.check('by night they are drawn in light on dark, and by day in ink on paper', async () => {
    for (const [light, less] of [['day', true], ['night', false]]) {
      await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=habitus&light=${light}&nohint#human-memory/trash`); await page.waitForSelector('.hb-ground use', { state: 'attached' }); const clip = await page.locator('.hb-ground use').first().evaluate((g) => { const r = g.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
      const png = (await page.screenshot({ clip })).toString('base64'), shares = await page.evaluate(async (png) => { const img = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))])), c = new OffscreenCanvas(img.width, img.height).getContext('2d'); c.drawImage(img, 0, 0); const d = c.getImageData(0, 0, img.width, img.height).data; let dark = 0, pale = 0; for (let i = 0; i < d.length; i += 4) { if (d[i + 1] < 70) dark++; if (d[i + 1] > 150) pale++; } return { dark: dark * 4 / d.length, pale: pale * 4 / d.length }; }, png);
      ok(shares.dark > .04 && shares.pale > .04 && (less ? shares.pale > shares.dark : shares.dark > shares.pale), light + ' ' + JSON.stringify(shares));
    }
  });
  await runner.check('no page threw an error', async () => ok(!errors.length, errors.join('; ')));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);

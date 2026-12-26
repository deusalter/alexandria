#!/usr/bin/env node
// UI test: in Paper Engine each month of your days lies under its table of the moon. The moons are those of these evenings, a cut stands
// under each day you wrote on and no other, as long as what you wrote, pressing a day goes to it, and nothing moves when it comes.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`); }, must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;
try {
  srv = await startRealServer();
  const write = (date, words) => { const at = path.join(srv.archiveDir, 'memory', 'yours', `${date}-entry.md`); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, `---\nid: h-${date}\ndate: ${date}\ntitle: ${date}\nkind: journal\n---\n\n${words}\n`); };
  write('2024-04-08', 'a'.repeat(400)); write('2024-04-23', 'b'.repeat(100)); write('2024-04-30', 'c'.repeat(25)); write('2024-02-29', 'd'.repeat(400));
  for (let d = 1; d <= 28; d++) write(`2023-02-${String(d).padStart(2, '0')}`, 'Some words.\n\nAnd more of them.');
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);
  const page = await context.newPage(), errors = []; page.on('pageerror', (e) => errors.push(e.message));
  const open = async (where = '') => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=engine&light=day&nohint#human-memory${where}`); await page.waitForSelector('.pe-moons'); };
  const tables = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.pe-moons')].map((e) => [e.dataset.month, { days: +e.dataset.days, wrote: e.dataset.wrote, cuts: [...(e.querySelector('.m-cut')?.getAttribute('d') || '').matchAll(/v([\d.]+)/g)].map((m) => +m[1]), over: e.closest('.db-month').textContent }])));

  await runner.check('the moon is new, half and full when it was', async () => {
    const found = await page.goto(srv.baseUrl + '/ui/index.html?theme=engine').then(() => page.evaluate(async (times) => { const { moon } = await import('/ui/themes/engine/moons.js'); return times.map((t) => moon(new Date(t))); }, ['2024-04-08T18:21Z', '2017-08-21T18:30Z', '2025-03-14T06:55Z', '2019-01-21T05:16Z', '2024-04-15T19:13Z', '2024-04-02T03:15Z']));
    for (const [i, is] of [0, 0, .5, .5, .25, .75].entries()) { const off = Math.abs(found[i] - is), far = Math.min(off, 1 - off); must(far < .004, `${found[i]}, not ${is}`); }
  });
  await runner.check('each month has its table, a cut under each day you wrote on, as long as the root of what you wrote', async () => {
    await open(); const t = await tables(); same(t['2024-04'].wrote, '8 23 30', 'April'); same([t['2024-04'].days, t['2024-02'].days, t['2023-02'].days], [30, 29, 28], 'days'); same(t['2024-02'].wrote, '29', 'February'); same(t['2024-04'].over, 'April 2024', 'the heading, to a screen reader');
    const [a, b, c] = t['2024-04'].cuts, near = (x, y) => Math.abs(x - y) < .1; must(near((a - 4) / (b - 4), 2) && near((a - 4) / (c - 4), 4), `cuts ${a} ${b} ${c}`); same(t['2023-02'].cuts.length, 28, 'every day of a month');
  });
  await runner.check('the dark of each moon is as large as it should be, and on the right side', async () => {
    // How much of the left and of the right half is dark, by looking at points of it.
    const found = await page.evaluate(() => { const e = document.querySelector('.pe-moons[data-month="2024-04"]'), all = (c) => e.querySelector(c).getAttribute('d').split('Z').filter(Boolean), darks = all('.m-dark'), r = e.querySelector('.m-round').getBBox().height / 2; return [8, 15, 23, 2].map((d) => { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', darks[d - 1] + 'Z'); e.append(p); const [, x, top] = /M([\d.]+) ([\d.]+)/.exec(darks[d - 1]).map(Number), y = top + r, n = [[0, 0], [0, 0]]; for (let i = -19; i < 20; i += 2) for (let j = -19; j < 20; j += 2) if (Math.hypot(i, j) < 19) { const side = n[i < 0 ? 0 : 1], q = e.createSVGPoint(); q.x = x + i / 20 * r; q.y = y + j / 20 * r; side[0]++; if (p.isPointInFill(q)) side[1]++; } p.remove(); return n.map(([of, dark]) => dark / of); }); });
    for (const [i, [left, right]] of [[1, 1], [1, 0], [0, 0], [0, 1]].entries()) must(Math.abs(found[i][0] - left) < .3 && Math.abs(found[i][1] - right) < .3, `${['new', 'waxing half', 'full', 'waning half'][i]}: ${found[i]}`); // noon where you are can be most of a day after the quarter
  });
  await runner.check('it lies across the leaf, on no word, and what stands under it does not move when it comes', async () => {
    for (const [width, height] of [[1280, 800], [700, 800], [900, 700], [1920, 1080]]) {
      await page.setViewportSize({ width, height }); await waitForCondition(() => page.evaluate(() => { const e = document.querySelector('.pe-moons').getBoundingClientRect(), l = document.querySelector('.nts .db'); return Math.abs(e.left - l.getBoundingClientRect().left) < 1.5 && Math.abs(e.width - l.clientWidth) < 1.5; }), `not as wide as the leaf at ${width}`, 4000);
      const bad = await page.evaluate(() => { for (const e of document.querySelectorAll('.pe-moons')) { const b = e.getBoundingClientRect(), head = e.closest('.db-month'), r = document.createRange(); r.selectNode(head.firstChild); if (r.getBoundingClientRect().bottom > b.top - 6) return 'on its heading'; if (head.nextElementSibling.getBoundingClientRect().top < b.bottom) return 'on the day under it'; } const l = document.querySelector('.nts .db'); return l.scrollWidth > l.clientWidth ? 'sideways' : ''; }); same(bad, '', `${width}`);
      same(await page.evaluate(() => { const at = () => [...document.querySelectorAll('.db-day')].map((r) => r.offsetTop), a = at(); for (const e of document.querySelectorAll('.pe-moons')) e.style.display = 'none'; const b = at(); for (const e of document.querySelectorAll('.pe-moons')) e.style.display = ''; return JSON.stringify(a) === JSON.stringify(b); }), true, 'moved');
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  });
  await runner.check('pressing a day goes to it', async () => {
    await open(); for (let i = 0; i < 3; i++) await page.evaluate(() => { document.querySelector('.pe-moons[data-month="2023-02"]').scrollIntoView(); return new Promise((go) => setTimeout(go, 100)); });
    const box = await page.evaluate(() => { const e = document.querySelector('.pe-moons[data-month="2023-02"]'), b = e.getBoundingClientRect(), m = e.querySelector('.m-cut').getAttribute('d').split('M')[20].split(' '); return [b.left + +m[0], b.top + 20]; });
    await page.mouse.click(...box); await page.waitForFunction(() => { const list = document.querySelector('.db').getBoundingClientRect(), r = document.querySelector('[data-date="2023-02-20"]').getBoundingClientRect(); return Math.abs(r.top - list.top - 60) < 40; });
  });
  await runner.check('the hand is shown over the days that lead somewhere, and over no other', async () => {
    await open(); const found = await page.evaluate(() => { const out = {}; for (const month of ['2024-04', '2023-02']) { const e = document.querySelector(`.pe-moons[data-month="${month}"]`); e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(), pad = [...e.querySelector('.m-long').getAttribute('d').matchAll(/M([\d.]+)/g)].map((m) => +m[1]), days = +e.dataset.days, each = (pad.at(-1) - pad[0]) / days; out[month] = Array.from({ length: days }, (_, i) => i + 1).filter((d) => [8, 20, 40].every((y) => { const at = document.elementFromPoint(b.left + pad[0] + (d - .5) * each, b.top + y); return getComputedStyle(at).cursor === 'pointer'; })).join(' '); } return out; });
    same(found, { '2024-04': '8 23 30', '2023-02': Array.from({ length: 28 }, (_, i) => i + 1).join(' ') }, 'days with a hand');
  });
  await runner.check('what you write today has its cut a moment later', async () => {
    await open(); const today = await page.evaluate(() => new Date().getDate()); await page.locator('.today .db-write').fill('A line for today.'); await waitForCondition(async () => Object.values(await tables())[0].wrote === String(today), 'no cut for today', 5000);
    same(await page.evaluate(() => document.activeElement.matches('.db-write')), true, 'you are still writing'); same(await page.locator('.pe-moons .m-now').count(), 1, 'one today');
  });
  await runner.check('writing on in a day that has words makes its cut longer, never shorter: today and an older day', async () => {
    const cutOf = async (month, day) => { const t = (await tables())[month]; return t.cuts[t.wrote.split(' ').indexOf(String(+day))]; }, now = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
    // An archive in which nothing was written today yet.
    await page.goto('about:blank'); await srv.stop(); srv = await startRealServer(); await authenticateContext(context, srv); write('2024-04-08', 'a'.repeat(400)); write('2024-04-23', 'b'.repeat(100)); write('2024-02-29', 'd'.repeat(400));
    write(now, 'First.\n\n' + 'e'.repeat(90) + '\n\nThe end.');
    // The server has them all before the page opens: told of one later, the page would be drawn again under the hand.
    await waitForCondition(async () => { const all = await (await fetch(`${srv.baseUrl}/api/corpus.js?mode=lean`, { headers: srv.headers })).text(); return [now, '2024-04-08', '2024-04-23', '2024-02-29'].every((d) => all.includes(`h-${d}`)); }, 'the days never came', 9000);
    for (const [day, row] of [[now, '.today'], ['2024-04-23', '[data-date="2024-04-23"]']]) {
      await open();
      const month = day.slice(0, 7), date = day.slice(8), was = await cutOf(month, date), others = await page.evaluate((m) => [...document.querySelectorAll('.pe-moons')].filter((e) => e.dataset.month !== m).map((e) => (e.old = true)).length, month);
      await page.locator(`${row} .sheet p`).last().click(); await page.waitForSelector(`${row} textarea`); await page.keyboard.press('End'); await page.keyboard.type(' And'); await page.waitForTimeout(900);
      const first = await cutOf(month, date); must(first >= was, `${day}: ${was} became ${first}`); await page.keyboard.type(' some more words, enough of them to be seen under the moon.'.repeat(3));
      await waitForCondition(async () => await cutOf(month, date) > was + .5, `${day}: the cut did not grow`, 8000); same(await page.evaluate(() => document.activeElement.matches('textarea')), true, 'you are still writing');
      same(await page.evaluate((m) => [...document.querySelectorAll('.pe-moons')].filter((e) => e.dataset.month !== m && e.old).length, month), others, 'tables of other months that stayed');
      await page.keyboard.press('Escape'); await waitForCondition(() => /under the moon/.test(fs.readFileSync(path.join(srv.archiveDir, 'memory', 'yours', `${day}-entry.md`), 'utf8')), 'it was not saved', 8000);
    }
  });
  await runner.check('it goes with the theme and with the page', async () => {
    await page.evaluate(() => document.activeElement.blur()); await page.evaluate(() => AX.userSetTheme('mordant')); await page.waitForFunction(() => document.documentElement.dataset.theme === 'mordant' && document.querySelector('.db-month') && !document.querySelector('.pe-moons'));
    await page.evaluate(() => AX.userSetTheme('engine')); await page.waitForSelector('.pe-moons'); const n = await page.locator('.db-month').count(); same(await page.locator('.pe-moons').count(), n, 'one for each month');
  });
  same(errors, [], 'errors');
} catch (e) { await runner.check('the suite ran', () => { throw e; }); } finally { await browser?.close(); await srv?.stop(); }
process.exit(runner.finish() ? 1 : 0);

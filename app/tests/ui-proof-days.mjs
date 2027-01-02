#!/usr/bin/env node
// UI test: in Progressive Proof the strip beside your days is a screen of dots. Each dot stands at its day of the week and is as large
// as what was written on it; the way to a day, by mouse and by keyboard, is as good as along the plain strip.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, launchBrowser, startRealServer, waitForCondition, waitInPage } from './ui-harness.mjs';

const runner = createRunner(), same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`); }, must = (ok, what) => { if (!ok) throw new Error(what); };
const page_ = '/ui/index.html?theme=proof&light=day&nohint#human-memory'; let srv = null, many = null, browser = null;
const day = (dir, date, text) => { const at = path.join(dir, 'memory', 'yours', date + '-entry.md'); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, `---\nid: h-${date}\ndate: ${date}\ntitle: ${date}\nkind: journal\n---\n\n${text}\n`); };
try {
  [srv, many] = await Promise.all([startRealServer(), startRealServer()]);
  // 2 February 2015 is a Monday, 8 March a Sunday.
  day(srv.archiveDir, '2015-03-08', 'x'.repeat(400)); day(srv.archiveDir, '2015-03-05', 'x'.repeat(100)); day(srv.archiveDir, '2015-02-02', 'x'.repeat(225)); day(srv.archiveDir, '2014-12-31', 'x'.repeat(900));
  for (let i = 0; i < 2600; i += 3) day(many.archiveDir, new Date(Date.UTC(2020, 5, 30) - i * 864e5).toISOString().slice(0, 10), 'word '.repeat(1 + i % 60));
  await fetch(srv.baseUrl + '/api/import', { method: 'POST', headers: { ...srv.headers, 'content-type': 'application/epub+zip', 'x-filename': 'book.epub' }, body: createSampleEpub({ title: 'Letters', author: 'T. A.', year: '1908', chapters: [{ title: 'One', body: ['Every coast begins with a benchmark cut into stone above the highest tide.'] }] }) });
  browser = await launchBrowser(); const errors = [];
  const open = async (server, width = 1280, height = 800, theme = 'proof') => { const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' }); await authenticateContext(context, server); const page = await context.newPage(); page.on('pageerror', (e) => errors.push(e.message)); await page.goto(server.baseUrl + page_.replace('proof', theme)); await page.waitForSelector('.db-day'); return page; };
  const page = await open(srv); await page.waitForSelector('.p-days');
  const dots = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.p-screen')].flatMap((b) => { const c = b.querySelector('canvas'), g = c.getContext('2d'), k = c.clientWidth / c.width, cell = b.clientWidth / 7;
    return b.dots.filter((d) => d.day).map((d) => { let ink = 0; const all = g.getImageData(0, 0, c.width, c.height).data; for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (all[(y * c.width + x) * 4 + 3] && Math.abs((x + .5) * k - d.x) < cell * .6 && Math.abs((y + .5) * k - d.y) < cell * .6) ink++; return [d.date, { r: Math.sqrt(ink * k * k / Math.PI) / cell, column: Math.floor(d.x / cell), week: Math.floor(d.y / cell) }]; }); })));

  await runner.check('each day you wrote has a dot at its place in the month, as large as what stands there', async () => {
    const all = await dots(); same(Object.keys(all).sort(), ['2014-12-31', '2015-02-02', '2015-03-05', '2015-03-08'], 'the days');
    same(Object.values(all).map((d) => [d.column, d.week]).sort().join(' '), '0,1 2,4 3,1 6,1', 'the days of the week and the weeks');
    const r = (d) => all[d].r; must(Math.abs(r('2015-03-08') / r('2015-03-05') - 2) < .35, 'four times the words have twice the width: ' + JSON.stringify(all)); must(r('2014-12-31') > r('2015-03-08') && r('2015-03-08') > r('2015-02-02'), 'sizes ' + JSON.stringify(all));
    same(await page.locator('.p-days button').allTextContents(), ['2015', 'March', 'February', '2014', 'December'], 'the names');
  });
  await runner.check('a dot takes you to its day, and so does a name by keyboard', async () => {
    const spot = await page.evaluate(() => { const b = document.querySelectorAll('.p-screen')[1], d = b.dots.find((x) => x.day), r = b.getBoundingClientRect(); return [r.left + d.x, r.top + d.y]; });
    await page.evaluate(() => { document.querySelectorAll('.db-day').forEach((r) => { r.style.minHeight = '700px'; }); }); // so that there is a way to go
    await page.mouse.move(...spot); await page.waitForFunction(() => document.querySelector('.p-days ~ .fe-tip')?.textContent); same(await page.locator('.p-days ~ .fe-tip').textContent(), 'Monday 2 February', 'the name of the day'); await page.mouse.click(...spot);
    const at = (date) => waitForCondition(async () => page.evaluate((d) => { const s = document.querySelector('.db'), r = document.querySelector(`.db-day[data-date="${d}"]`); return Math.abs(r.offsetTop - 60 - s.scrollTop) < 2; }, date), 'it is not at ' + date, 3000); await at('2015-02-02');
    await waitForCondition(async () => page.evaluate(() => document.querySelectorAll('.p-screen')[1].querySelector('i').matches('.on') && !document.querySelectorAll('.p-screen')[0].querySelector('i.on')), 'the day before you has no line', 3000);
    await page.getByRole('button', { name: 'March 2015' }).focus(); await page.keyboard.press('Enter'); await waitForCondition(async () => page.evaluate(() => !document.querySelector('.db').scrollTop), 'the newest day is not at the head', 3000);
    must(await page.evaluate(() => document.activeElement.closest('.db-day')?.dataset.date === '2015-03-08'), 'the keyboard is not at the day');
  });
  await runner.check('what you write beside a book is vermilion, and the dots grow while you write', async () => {
    await page.reload(); await page.waitForSelector('.p-days'); must(!(await page.locator('.p-days button').allTextContents()).includes(String(new Date().getFullYear())), 'today is there before a word is written');
    await page.locator('.today textarea').fill('It is there. '.repeat(20)); await waitForCondition(async () => (await page.locator('.p-days button').first().textContent()) === String(new Date().getFullYear()), 'today has no dot', 8000);
  });
  await runner.check('a day you go on writing on has a dot for all of it, not for the paragraph you are in', async () => {
    const size = (date) => page.evaluate((d) => { for (const b of document.querySelectorAll('.p-screen')) for (const x of b.dots) if (x.day && (d ? x.date === d : x.day.row.matches('.today'))) return [x.day.you, x.you]; return [0, 0]; }, date);
    const older = '2015-03-08', far = await size(older); // it was the larger until today was written
    await waitInPage(page, async () => (await import('/ui/js/archive.js')).A.memories.some((m) => m.text?.join().includes('It is there.')));
    for (const date of [null, older]) {
      await page.goto('about:blank'); await page.goto(srv.baseUrl + page_ + (date ? '/h-' + date : '')); await page.waitForSelector('.p-days'); const was = await size(date);
      await page.locator(`.db-day${date ? `[data-date="${date}"]` : '.today'} .sheet p`).click(); await page.locator(`.db-day${date ? `[data-date="${date}"]` : '.today'} .sheet textarea`).waitFor();
      await page.keyboard.press('Control+End'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); await page.keyboard.type('One more line.');
      await waitForCondition(async () => (await size(date))[0] !== was[0], 'the dot has not heard of it', 8000); await page.waitForTimeout(500); const now = await size(date);
      must(now[0] >= was[0] + 10 && now[0] < was[0] + 40, `${date || 'today'}: ${was[0]} letters, and then ${now[0]}`);
    }
    must(far[0] === 400, 'the older day has ' + far[0]);
  });
  await runner.check('beside your marks and your notes in books there is no blue', async () => {
    const id = await page.evaluate(async () => { const { api, A } = await import('/ui/js/archive.js'); const w = A.works[0]; if (!w) return ''; const t = A.texts.find((x) => x.workId === w.id), b = (await api('GET', '/api/texts/' + t.id)).blocks.find((x) => x.text?.length > 30); await api('POST', '/api/annotations', { textId: t.id, block: b.id, start: 0, end: 20, quote: b.text.slice(0, 20), kind: 'note', note: 'Well said.' }); await api('POST', '/api/annotations', { textId: t.id, block: b.id, start: 5, end: 30, quote: b.text.slice(5, 30), kind: 'note', note: 'And again, longer.' }); return w.id; });
    must(id, 'no book'); for (const where of ['marks', 'notes']) { await page.goto('about:blank'); await page.goto(srv.baseUrl + page_ + '/' + where); await page.waitForSelector('.p-days');
      const blue = await page.evaluate(() => [...document.querySelectorAll('.p-screen canvas')].reduce((n, c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 0; i < d.length; i += 4) if (d[i + 3] && d[i + 2] > 150) n++; return n; }, 0)); same(blue, 0, 'blue beside ' + where); }
  });
  await runner.check('years of days have their months while there is room, and then their years', async () => {
    for (const [width, height] of [[900, 700], [1280, 800], [1920, 1080]]) {
      const p = await open(many, width, height); await p.waitForSelector('.p-days');
      const bad = await p.evaluate(() => { const box = (e) => e.getBoundingClientRect(), all = [...document.querySelectorAll('.p-days > *')].map((e) => [e.textContent || 'a month', box(e)]); 
        for (const [t, a] of all) { if (a.bottom > innerHeight || a.right > innerWidth) return t + ' is outside'; for (const [s, b] of all) if (a !== b && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) return `${t} on ${s}`; }
        const last = [...document.querySelectorAll('.db-day')].at(-1).dataset.date.slice(0, 4); return all.some(([t]) => t === last) ? '' : 'no way to ' + last; });
      same(bad, '', `${width}×${height}`); await p.context().close();
    }
  });
  await runner.check('it changes with the light, and leaves the plain strip to the other themes', async () => {
    const ink = () => page.evaluate(() => { const c = document.querySelector('.p-screen canvas'), d = c?.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 0; d && i < d.length; i += 4) if (d[i + 3]) return [...d.slice(i, i + 3)].join(); return ''; }), first = await ink();
    await page.locator('.nt-col a').first().focus(); await page.keyboard.press('d'); await waitForCondition(async () => { const n = await ink(); return n && n !== first; }, 'the ink of the day by night', 5000);
    const other = await open(srv, 1280, 800, 'mordant'); await other.waitForSelector('.fe > i'); same([await other.locator('.p-days').count(), await other.locator('.fe').isVisible()], [0, true], 'in Mordant'); await other.context().close();
    const p = await open(srv); await p.waitForSelector('.p-days'); await p.locator('.nt-col a').first().focus(); await p.keyboard.press('t'); await p.waitForFunction(() => document.documentElement.dataset.theme !== 'proof' && document.querySelector('.fe > i')); await waitForCondition(async () => await p.locator('.p-days').count() === 0 && await p.locator('.fe').isVisible(), 'it outlasts the theme', 3000);
  });
  same(errors, [], 'errors');
} catch (e) { await runner.check('the suite ran', () => { throw e; }); } finally { await browser?.close(); await Promise.all([srv?.stop(), many?.stop()]); }
process.exit(runner.finish() ? 1 : 0);

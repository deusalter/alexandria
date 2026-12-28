#!/usr/bin/env node
// UI test: in Paper Engine a folder of notes is a wheel. Each note has a cut as wide as its length says, in the order of the list;
// a thread for every link between two of them and no other; the hand stands at the note you point at; and it goes with the theme.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`); }, must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;
try {
  srv = await startRealServer();
  const notes = path.join(srv.archiveDir, 'memory', 'notes'); let now = Date.now() / 1000 - 9e5;
  const put = (file, text) => { const at = path.join(notes, file); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text); now += 60; fs.utimesSync(at, now, now); };
  put('Quay/Ice.md', 'About ice, see [[Ice]] and [[Nowhere]].'.padEnd(400, '.')); // leads to itself, and to nothing
  put('Quay/Pond.md', 'A pond, see [[Reeds]].'.padEnd(1600, '.'));
  put('Quay/Reeds.md', 'They stand in the [[Pond]], twice in the [[Pond|water]].'.padEnd(400, '.'));
  put('Quay/Élan & Ünter #1.md', 'To the [pond](Pond.md), and ![[Third]].'.padEnd(900, '.'));
  put('Elsewhere/Third.md', 'To [[Reeds]].');
  put('Elsewhere/Fourth.md', 'To [[Third]].'); // no business of this folder
  put('One/Alone.md', 'Nothing leads here.');
  for (let i = 1; i <= 205; i++) put(`Long/L${i}.md`, i < 205 ? `To [[L${i + 1}]].` : 'The last.');
  // Each a thousand letters, and one, three, two and two bytes for each of them.
  for (const [name, c] of [['Latin', 'a'], ['日本', '水'], ['Море', 'м'], ['بحر', 'ب']]) put(`Scripts/${name}.md`, c.repeat(1000));
  for (const c of 'abc') put(`Long names/${c}, a name that somebody gave to it on a long evening without asking who would have to read it again.md`, 'Words.');
  for (let i = 1; i <= 420; i++) put(`Crowd/C${i}.md`, i < 420 ? `To [[C${i + 1}]].` : 'To [[Fourth]].');
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);
  const page = await context.newPage(), errors = [], asked = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('request', (r) => asked.push(r.url().replace(srv.baseUrl, '')));
  const open = async (folder, wheel = true) => { asked.length = 0; await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=engine&light=day&nohint#human-memory/f/${folder}`); await page.waitForSelector('.fp > a.fp-row'); if (wheel) await page.waitForSelector('.pe-folder .f-hand'); };
  const base = (p) => p?.split('/').pop().replace('.md', '');
  const seen = async () => { const x = await page.evaluate(() => { const el = document.querySelector('.pe-folder'), all = (s) => [...el.querySelectorAll(s)].map((e) => ({ ...e.dataset, on: e.classList.contains('on') })); return { cuts: all('.f-cut'), ties: all('.f-tie'), out: all('.f-out'), hand: parseFloat(el.querySelector('.f-hand').style.transform.slice(7)), at: el.dataset.at, rows: [...document.querySelectorAll('a.fp-row b')].map((b) => b.textContent) }; }); return { ...x, at: base(x.at), ties: x.ties.map((t) => ({ pair: [base(t.a), base(t.b)].sort().join(' – '), on: t.on })), cuts: x.cuts.map((c) => ({ name: base(c.path), wide: c.to - c.from, mid: (+c.from + +c.to) / 2, on: c.on })) }; };

  await runner.check('a cut for each note, in the order of the list, as wide as the root of its length', async () => {
    await open('Quay'); const s = await seen();
    same(s.cuts.map((c) => c.name), ['Élan & Ünter #1', 'Reeds', 'Pond', 'Ice'], 'the cuts'); same(s.rows, s.cuts.map((c) => c.name), 'the rows');
    const ice = s.cuts[3].wide, near = (a, b) => Math.abs(a - b) < .02; must(near(s.cuts[1].wide / ice, 1) && near(s.cuts[2].wide / ice, 2) && near(s.cuts[0].wide / ice, 1.5), 'widths ' + s.cuts.map((c) => c.wide));
    same(asked.filter((u) => u.startsWith('/api/notes/rows')).length, 1, 'times it asked who leads where');
  });
  await runner.check('a thread for each two that are linked, once, and a pecked one to the folder a link leads to or comes from', async () => {
    const s = await seen(); same(s.ties.map((t) => t.pair).sort(), ['Pond – Reeds', 'Pond – Élan & Ünter #1'], 'the threads');
    same(s.out.map((t) => `${base(t.a)} > ${t.to}`).sort(), ['Reeds > Elsewhere', 'Élan & Ünter #1 > Elsewhere'], 'the threads that leave');
  });
  await runner.check('the hand stands at the last note written, then where you point, by mouse and by keyboard', async () => {
    const at = async (name, lit) => { await page.waitForFunction((n) => document.querySelector('.pe-folder').dataset.at.endsWith(n + '.md'), name); const s = await seen(), c = s.cuts.find((c) => c.name === name); must(Math.abs(s.hand - c.mid) < .02, `the hand is at ${s.hand}, ${name} at ${c.mid}`); same(s.cuts.filter((c) => c.on).map((c) => c.name), [name], 'lit'); same(s.ties.filter((t) => t.on).length + s.out.filter((t) => t.on).length, lit, 'its threads'); };
    await at('Élan & Ünter #1', 2); await page.locator('a.fp-row', { hasText: 'Pond' }).last().hover(); await at('Pond', 2); await page.locator('a.fp-row', { hasText: 'Ice' }).last().focus(); await at('Ice', 0);
    await page.evaluate(() => document.querySelectorAll('.f-room')[1].dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))); await at('Reeds', 2);
    same(await page.locator('a.fp-row.pe-at b').allTextContents(), ['Reeds'], 'the row of the cut you point at');
  });
  await runner.check('pressing a cut opens its note', async () => {
    const box = await page.evaluate(() => { const g = document.querySelectorAll('.f-cut')[2], svg = g.ownerSVGElement.getBoundingClientRect(), a = (+g.dataset.from + +g.dataset.to) / 360 * Math.PI, R = Math.min(svg.width, svg.height / 2); for (let q = .95; q > .6; q -= .01) { const x = svg.left + Math.cos(a) * R * q, y = svg.top + svg.height / 2 + Math.sin(a) * R * q; if (document.elementFromPoint(x, y)?.closest('.f-cut') === g) return [x, y]; } });
    must(box, 'nothing to press'); await page.mouse.click(...box); await page.waitForFunction(() => location.hash === '#human-memory/n/Quay/Pond.md');
  });
  await runner.check('one note has the whole rim, and two hundred have one each, more when you ask for them', async () => {
    await open('One'); let s = await seen(); same(s.cuts.length, 1, 'cuts'); must(Math.abs(s.cuts[0].wide - 166) < .02 && !s.ties.length && !s.out.length, 'one alone');
    await open('Long'); s = await seen(); same(s.cuts.length, 200, 'cuts'); same(s.ties.length, 199, 'threads'); same(s.out.length, 0, 'threads to other folders, while one of this folder is not in the list yet');
    await page.getByRole('button', { name: '5 more' }).click(); await page.waitForFunction(() => document.querySelectorAll('.f-cut').length === 205); s = await seen(); same([s.ties.length, s.out.length], [204, 0], 'threads'); same(await page.locator('.pe-folder').count(), 1, 'wheels');
  });
  await runner.check('a note is as long as its letters, in every script', async () => {
    await open('Scripts'); const wide = (await seen()).cuts.map((c) => c.wide); same(wide.length, 4, 'cuts'); must(Math.max(...wide) - Math.min(...wide) < .6, 'widths ' + wide);
  });
  await runner.check('the cut you point at says its name, also when its row is out of sight, whole and inside the wheel, however many notes there are', async () => {
    const names = async (folder, places) => {
      for (const part of places) {
        const [x, y] = await page.evaluate((part) => { const b = [...document.querySelectorAll('.pe-folder')].at(-1).getBoundingClientRect(), R = Math.min(b.width, b.height / 2), a = part * 83 * Math.PI / 180; for (let q = .95; q > .6; q -= .01) { const x = b.left + Math.cos(a) * R * q, y = b.top + b.height / 2 + Math.sin(a) * R * q; if (document.elementFromPoint(x, y)?.matches('.f-room')) return [x, y]; } }, part);
        await page.mouse.move(2, 2); await page.mouse.move(x, y); await page.waitForTimeout(60);
        const s = await page.evaluate(() => { const tag = document.querySelector('.pe-name'), b = tag?.getBoundingClientRect(), w = [...document.querySelectorAll('.pe-folder')].at(-1).getBoundingClientRect(), R = Math.min(w.width, w.height / 2), cy = w.top + w.height / 2, row = document.querySelector('a.fp-row.pe-at b')?.textContent; return { row, says: tag?.checkVisibility() ? tag.textContent : null, inside: !!b && b.left >= w.left && [b.top, b.bottom].every((y) => Math.hypot(b.right - w.left, y - cy) < R * .82), cut: !!tag && tag.scrollWidth > tag.clientWidth + 1 }; });
        must(s.row, `no row for ${part} in ${folder}`); same(s, { row: s.row, says: s.row, inside: true, cut: false }, `${folder}, ${part}`);
      }
      await page.mouse.move(2, 2); await page.waitForTimeout(60); same(await page.locator('.pe-name').isVisible(), false, 'a name when you point at nothing');
    };
    await open('Long names'); await names('Long names', [-.95, 0, .95]); await open('Long'); await names('Long', [-.98, .1, .98]);
    await open('Crowd'); for (const n of [220, 20]) { await page.getByRole('button', { name: n + ' more' }).click(); await page.getByRole('button', { name: n + ' more' }).waitFor({ state: 'detached' }); } await page.waitForSelector('.pe-over'); await names('Crowd', [-.98, .1, .98]);
  });
  await runner.check('of very many notes each is still found: by its row, and by its place on the rim', async () => {
    await open('Crowd'); for (const n of [220, 20]) { await page.getByRole('button', { name: n + ' more' }).click(); await page.getByRole('button', { name: n + ' more' }).waitFor({ state: 'detached' }); }
    await page.waitForSelector('.pe-over .f-lit', { state: 'attached' }); same(await page.locator('.pe-folder').count(), 2, 'the wheel, and what lies over it');
    const lit = () => page.evaluate(() => { const e = document.querySelector('.pe-over'); return [e.dataset.at.split('/').pop(), e.querySelectorAll('.f-tie.on').length, e.querySelectorAll('.f-out.on').length]; });
    same(await lit(), ['C20.md', 2, 0], 'the first of those that came, which has the keyboard'); await page.mouse.move(2, 2); await page.locator('a.fp-row').first().focus(); same(await lit(), ['C420.md', 1, 1], 'the last written'); await page.locator('a.fp-row').nth(3).focus(); same(await lit(), ['C417.md', 2, 0], 'by its row');
    const at = await page.evaluate(() => { const b = document.querySelector('.pe-over').getBoundingClientRect(), R = Math.min(b.width, b.height / 2); for (let q = .95; q > .6; q -= .01) { const x = b.left + R * q, y = b.top + b.height / 2; if (document.elementFromPoint(x, y)?.matches('.f-room')) return [x, y]; } });
    await page.mouse.move(...at); const [name] = await lit(), n = parseInt(name.slice(1), 10); must(Math.abs(n - 210) < 12, 'the middle of the rim is ' + name); same(await page.locator('a.fp-row.pe-at b').textContent(), 'C' + n, 'its row'); await page.mouse.click(...at); await page.waitForFunction((x) => location.hash === '#human-memory/n/Crowd/' + x, name);
  });
  await runner.check('when it cannot be read who leads where, the list is there, and the wheel comes a little later', async () => {
    let times = 0; await page.route('**/api/notes/rows*', (r) => (times++ ? r.continue() : r.fulfill({ status: 500, body: '{}' }))); await open('Quay', false); await page.waitForTimeout(300); same(await page.locator('.pe-folder').count(), 0, 'wheels at first');
    await page.waitForSelector('.pe-folder .f-hand', { timeout: 8000 }); same([(await seen()).cuts.length, times], [4, 2], 'cuts, and times it asked'); await page.unroute('**/api/notes/rows*');
  });
  await runner.check('with letters half as large again nothing is cut off or covered', async () => {
    const big = await context.newPage(); await big.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '24px'; })); await big.goto(`${srv.baseUrl}/ui/index.html?theme=engine&light=day&nohint#human-memory/f/Quay`); await big.waitForSelector('a.fp-row'); await big.waitForTimeout(700);
    const s = await big.evaluate(() => { const e = document.querySelector('.pe-folder'), side = document.querySelector('.nt-side').getBoundingClientRect().width, leaf = document.querySelector('.nt-leaf').getBoundingClientRect(), b = e?.getBoundingClientRect(); return { sideways: document.documentElement.scrollWidth > innerWidth, off: e ? Math.round(b.left - leaf.right) : 0, inside: !e || b.right <= innerWidth && b.bottom <= innerHeight + 1 && b.width > 60, asked: !!e === side > 0 }; }); same(s, { sideways: false, off: 0, inside: true, asked: true }, 'at 24 pixels'); if (process.env.LOOK) await big.screenshot({ path: process.env.LOOK }); await big.close();
  });
  await runner.check('what is written elsewhere meanwhile is sewn in without asking for it', async () => {
    await open('Quay'); fs.writeFileSync(path.join(notes, 'Quay', 'Later.md'), 'To [[Ice]].\n'); await waitForCondition(async () => (await seen()).ties.some((t) => t.pair === 'Ice – Later'), 'the new thread did not come', 15000);
  });
  await runner.check('it stands clear of every word and inside the window at each size, is not there without room, and is hidden from a screen reader', async () => {
    for (const [width, height] of [[1280, 800], [900, 700], [700, 800], [1920, 1080]]) {
      await page.setViewportSize({ width, height }); await page.evaluate(() => new Promise((go) => requestAnimationFrame(() => setTimeout(go, 150))));
      const s = await page.evaluate(() => { const e = document.querySelector('.pe-folder'), b = e?.getBoundingClientRect(), leaf = document.querySelector('.nt-leaf').getBoundingClientRect(); return { there: !!e, inside: !e || b.right <= innerWidth && b.top >= leaf.top - 1 && b.bottom <= innerHeight + 1, off: e ? b.left - leaf.right : 0, hidden: !!document.querySelector('.pe-folder-wrap[aria-hidden=true]'), wide: document.documentElement.scrollWidth > innerWidth }; });
      same(s, { there: width > 860, inside: true, off: 0, hidden: true, wide: false }, `${width}`);
    }
  });
  await runner.check('it does not outlast the theme, and comes back with it', async () => {
    await page.evaluate(() => AX.userSetTheme('mordant')); await page.waitForFunction(() => document.documentElement.dataset.theme === 'mordant' && document.querySelector('a.fp-row') && !document.querySelector('.pe-folder-wrap'));
    await page.evaluate(() => AX.userSetTheme('engine')); await page.waitForSelector('.pe-folder .f-hand'); same(await page.locator('.pe-folder').count(), 1, 'wheels');
    await page.evaluate(() => AX.go('#human-memory/daybook')); await page.waitForSelector('.db'); same(await page.locator('.pe-folder').count(), 0, 'wheels beside the days');
  });
  same(errors, [], 'errors');
} catch (e) { await runner.check('the suite ran', () => { throw e; }); } finally { await browser?.close(); await srv?.stop(); }
process.exit(runner.finish() ? 1 : 0);

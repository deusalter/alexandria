#!/usr/bin/env node
// UI test: in Glossa a folder of notes is a text with its commentary. Beside each note stand the names of the notes that lead to
// it, and no others; the brace that gathers them is as tall as they are; and it all goes when the theme does.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`); }, must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;
try {
  srv = await startRealServer();
  const notes = path.join(srv.archiveDir, 'memory', 'notes'); let now = Date.now() / 1000 - 9e5;
  const put = (file, text) => { const at = path.join(notes, file); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text + '\n'); now += 60; fs.utimesSync(at, now, now); };
  put('Quay/Ice.md', 'About ice, see [[Ice]].'); // leads only to itself
  put('Quay/Pond.md', 'A pond.');
  put('Quay/Reeds.md', 'They stand in the [[Pond]], twice in the [[Pond|water]].');
  put('Quay/Hub.md', 'Everything leads here.');
  put('Elsewhere/Named.md', '---\ntitle: Élan & Ünter\n---\nTo [[Reeds]] and ![[Pond]].');
  put('Elsewhere/Third.md', 'To the [pond](../Quay/Pond.md), and to [[Nowhere]].');
  for (let i = 1; i <= 9; i++) put(`Many/N${i}.md`, 'To [[Hub]].');
  for (let i = 1; i <= 205; i++) put(`Long/L${i}.md`, i < 205 ? `To [[L${i + 1}]].` : 'The last.');
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);
  const page = await context.newPage(), errors = [], asked = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('request', (r) => asked.push(r.url().replace(srv.baseUrl, '')));
  const open = async (folder) => { asked.length = 0; await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=glossa&light=day&nohint#human-memory/f/${folder}`); await page.waitForSelector('.fp > a.fp-row'); };
  const glosses = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.fp > a.fp-row')].map((row) => { const by = row.nextElementSibling; return [row.querySelector('b').textContent, by?.matches('.gl-from') ? [...by.querySelectorAll('a')].map((a) => a.textContent) : []]; })));

  await runner.check('beside each note stand the notes that lead to it, the last written first, and beside none nothing', async () => {
    await open('Quay'); await page.waitForSelector('.gl-from');
    same(await glosses(), { Hub: ['N9', 'N8', 'N7', 'N6', 'N5', '4 more'], Reeds: ['Élan & Ünter'], Pond: ['Third', 'Élan & Ünter', 'Reeds'], Ice: [] }, 'the names');
    same(asked.filter((u) => u.startsWith('/api/notes/rows')).length, 1, 'times it asked who leads where');
  });
  await runner.check('the brace is as tall as the names it gathers, and its point is at the middle of its note', async () => {
    const all = await page.evaluate(() => [...document.querySelectorAll('.gl-from')].map((ul) => { const r = ul.getBoundingClientRect(), row = ul.previousElementSibling.getBoundingClientRect(), words = [...ul.previousElementSibling.lastElementChild.children].map((x) => x.getBoundingClientRect()), half = (s) => parseFloat(getComputedStyle(ul, s).height) || 0, names = [...ul.children].map((x) => x.getBoundingClientRect()); return { n: names.length, one: ul.hasAttribute('data-one'), brace: half('::before') + half('::after'), names: names.at(-1).bottom - names[0].top, off: Math.abs(r.top + r.height / 2 - (words[0].top + words.at(-1).bottom) / 2), beside: r.left > row.right }; }));
    must(all.length === 3, all.length + ' of them'); must(all[0].n === 6, 'the note with many names is not among them');
    for (const g of all) { must(g.beside, 'it does not stand beside its note'); must(g.off < 2, `${g.off} off the middle of the words of its note`); must(g.one === (g.n === 1), 'one name has no brace'); if (!g.one) must(Math.abs(g.brace - g.names) < 1, `a brace of ${g.brace} for names of ${g.names}`); }
  });
  await runner.check('a name is a link, by keyboard too, and says to a screen reader what it is', async () => {
    must(await page.getByRole('list', { name: 'Linked from, Pond' }).count() === 1, 'the list has no name');
    await page.locator('a.fp-row', { hasText: 'Pond' }).last().focus(); await page.keyboard.press('Tab');
    same(await page.evaluate(() => document.activeElement.textContent), 'Third', 'after the note comes'); await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.hash === '#human-memory/n/Elsewhere/Third.md');
    await page.goBack(); await page.waitForSelector('.gl-from');
  });
  await runner.check('what is written elsewhere meanwhile is there without asking for it', async () => {
    fs.writeFileSync(path.join(notes, 'Elsewhere', 'Later.md'), 'To [[Ice]].\n');
    await waitForCondition(async () => (await glosses()).Ice?.[0] === 'Later', 'the new name did not come', 15000);
  });
  await runner.check('it does not outlast the theme or the page, and nothing is asked for then', async () => {
    await page.evaluate(() => { const list = document.querySelector('.fp'); window.old = list.parentElement; }); await page.keyboard.press('t');
    await page.waitForFunction(() => document.documentElement.dataset.theme !== 'glossa' && document.querySelector('.fp > a.fp-row')); await page.waitForTimeout(300);
    same(await page.locator('.gl-from').count(), 0, 'names in another theme');
    asked.length = 0; await page.evaluate(() => { const row = old.querySelector('a.fp-row').cloneNode(true); delete row.dataset.gl; old.querySelector('.fp').append(row); }); await page.waitForTimeout(200);
    same(asked.filter((u) => u.startsWith('/api/notes/rows')), [], 'asked after the theme was gone');
  });
  await runner.check('the rest of a long folder has its names when you ask for it, and who leads where is not asked again', async () => {
    await open('Long'); await page.waitForSelector('.gl-from'); const before = await page.locator('.gl-from').count();
    await page.getByRole('button', { name: '5 more' }).click(); await waitForCondition(async () => await page.locator('.gl-from').count() === 204, 'they have no names', 8000);
    must(before < 204, 'all were there before'); const all = await glosses(); for (let i = 2; i <= 205; i++) same(all['L' + i], ['L' + (i - 1)], 'beside L' + i);
    same(asked.filter((u) => u.startsWith('/api/notes/rows')).length, 1, 'times it asked who leads where');
  });
  await runner.check('the bar and the paper beside the names belong to the list, and the wheel moves it there', async () => {
    for (const [width, height] of [[900, 700], [1280, 800], [1920, 1080]]) {
      await page.setViewportSize({ width, height }); await open('Long'); await page.waitForSelector('.gl-from');
      const at = await page.evaluate(() => { const fp = document.querySelector('.fp'), b = fp.getBoundingClientRect(), y = b.top + b.height * .6; return [b.right - 4, b.right - 40].map((x) => ({ x, y, on: !!document.elementFromPoint(x, y)?.closest('.fp') })); });
      for (const p of at) { must(p.on, `${width}: something lies over the list at ${p.x}`); const was = await page.evaluate(() => document.querySelector('.fp').scrollTop); await page.mouse.move(p.x, p.y); await page.mouse.wheel(0, 300); await page.waitForFunction((was) => document.querySelector('.fp').scrollTop > was, was, { timeout: 5000 }); }
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  });
  await runner.check('Back from a name leads to where you were, not to where you left the list before', async () => {
    const top = () => page.evaluate(() => document.querySelector('.fp').scrollTop), spot = (href) => page.evaluate((href) => document.querySelector(`a.fp-row[href="${href}"]`)?.getBoundingClientRect().top, href), to = (y) => page.evaluate((y) => { document.querySelector('.fp').scrollTop = y; }, y);
    const leave = async (a) => { const was = await page.evaluate(() => location.hash); await a.click(); await page.waitForFunction((was) => location.hash !== was, was); await page.waitForSelector('.nt-leaf .ns'); await page.goBack(); await page.waitForSelector('.gl-from'); await page.waitForTimeout(400); };
    await open('Long'); await page.waitForSelector('.gl-from'); await to(4000); await page.waitForTimeout(200);
    await leave(page.locator('a.fp-row[href$="/L150.md"]')); must(await top() > 2000, 'Back from a row did not lead to it');
    for (const [y, note] of [[120, 'L203'], [6000, 'L130']]) {
      await to(y); await page.waitForTimeout(200); const name = page.locator(`a.fp-row[href$="/${note}.md"] + .gl-from a`); await name.scrollIntoViewIfNeeded(); const href = '#human-memory/n/Long/' + note + '.md', was = await spot(href);
      await leave(name); const now = await spot(href); must(Math.abs(now - was) < 3, `${note} stood at ${was}, and stands at ${now}`);
    }
  });
  await runner.check('the keyboard stays on a name when the list is drawn afresh', async () => {
    await open('Quay'); await page.waitForSelector('.gl-from'); const name = page.getByRole('list', { name: 'Linked from, Pond' }).getByRole('link', { name: 'Reeds' });
    await name.focus(); await page.evaluate(() => { document.querySelector('.fp').dataset.old = ''; }); fs.writeFileSync(path.join(notes, 'Quay', 'New.md'), 'To [[Hub]].\n');
    await page.waitForFunction(() => document.querySelector('.fp') && !document.querySelector('.fp[data-old]') && document.querySelector('.gl-from'), null, { timeout: 15000 }); await page.waitForTimeout(200);
    same(await page.evaluate(() => { const a = document.activeElement; return [a.textContent, a.closest('.gl-from')?.getAttribute('aria-label')]; }), ['Reeds', 'Linked from, Pond'], 'the keyboard is on');
  });
  await runner.check('in every window the names stand clear of the notes and inside the page', async () => {
    for (const [width, height] of [[700, 800], [900, 700], [1280, 800], [1920, 1080]]) {
      await page.setViewportSize({ width, height }); await open('Quay'); await page.waitForSelector('.gl-from');
      const bad = await page.evaluate(() => { const box = (e) => e.getBoundingClientRect(), words = [...document.querySelectorAll('.fp-row b, .fp-opening, .gl-from a')].map((e) => [e.textContent, box(e)]), fp = document.querySelector('.fp'); if (fp.scrollWidth > fp.clientWidth) return 'it scrolls sideways'; for (const [t, a] of words) { if (a.right > innerWidth || a.height < 1) return t + ' is outside'; for (const [s, b] of words) if (a !== b && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) return `${t} on ${s}`; } return [...document.querySelectorAll('.gl-from a')].some((a) => box(a).height < 27.9) ? 'too low to press' : ''; });
      same(bad, '', `${width}×${height}`);
    }
  });
  same(errors, [], 'errors');
} catch (e) { await runner.check('the suite ran', () => { throw e; }); } finally { await browser?.close(); await srv?.stop(); }
process.exit(runner.finish() ? 1 : 0);

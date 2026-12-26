#!/usr/bin/env node
// UI test: in Glossa the number of a day is the heavier the more you wrote on it, in the daybook and beside your books, and what
// an agent wrote does not count. It gains weight as you write, stays in its margin, and is as before in another theme.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), must = (ok, what) => { if (!ok) throw new Error(what); }, same = (a, b, what) => must(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`);
let srv = null, browser = null;
try {
  srv = await startRealServer(); await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Soundings' }), 'one.epub');
  const put = (date, letters, more = '', name = 'entry') => { const at = path.join(srv.archiveDir, 'memory', 'yours', `${date}-${name}.md`); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, `---\nid: h-${date}-${name}\ndate: ${date}\ntitle: ${date}\n${more}---\n\n${'word '.repeat(letters / 5).trim()}.\n`); };
  put('2024-03-28', 1600); put('2024-03-27', 400); put('2024-03-26', 100); put('2024-03-25', 50); put('2024-03-25', 50, '', 'second'); put('2024-03-24', 1600, 'voice: claude\n');
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);
  const page = await context.newPage(), errors = []; page.on('pageerror', (e) => errors.push(e.message));
  const open = async (place = '', theme = 'glossa') => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint#human-memory${place}`); await page.waitForSelector('.db-day .db-date b'); };
  const weights = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.db-day')].filter((d) => d.querySelector('.db-date b')).map((d) => [d.classList.contains('today') ? 'today' : d.dataset.date.slice(5), +getComputedStyle(d.querySelector('.db-date b')).fontWeight])));
  const settled = () => page.waitForFunction(() => [...document.querySelectorAll('.db-date b')].every((b) => b.style.getPropertyValue('--gl-heavy')));
  const near = (a, b, what) => must(Math.abs(a - b) <= 4, `${what}: ${a}, not ${b}`);

  await runner.check('a day is as heavy as what you wrote on it is long, by the root, beside your fullest day', async () => {
    await open(); await settled(); const w = await weights();
    near(w['03-28'], 800, '1600 letters'); near(w['03-27'], 500, '400 letters'); near(w['03-26'], 350, '100 letters'); near(w['03-25'], 350, 'twice 50 letters'); same(w.today, 200, 'today, with nothing on it');
    if ('03-24' in w) same(w['03-24'], 200, 'a day on which only an agent wrote');
  });
  await runner.check('today gains weight as you write', async () => {
    const box = page.locator('.today .db-write'); await box.fill('word '.repeat(79) + 'word.'); await waitForCondition(async () => (await weights()).today > 480, 'it stays as light as it was', 15000); near((await weights()).today, 500, '400 letters');
    must((await box.inputValue()).startsWith('word'), 'the words went away');
  });
  await runner.check('what you write beside a book counts for its day', async () => {
    const before = (await weights()).today, of = async (at) => (await fetch(srv.baseUrl + at, { headers: srv.headers })).json(), list = await of('/api/works/w-soundings/texts'), text = await of('/api/texts/' + (list.texts || list)[0].id), blocks = (text.text || text).blocks, block = blocks.find((b) => b.text?.length > 20), quote = block.text.slice(0, 20);
    const r = await fetch(srv.baseUrl + '/api/annotations', { method: 'POST', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify({ textId: block.id.split(':')[0], block: block.id, start: 0, end: 20, quote, kind: 'note', note: 'word '.repeat(100).trim() + '.' }) }); must(r.ok, 'the note was not made');
    await open(); await settled(); const now = (await weights()).today; must(now > before + 100, `${before} before, ${now} after`);
    await open('/marks'); await settled(); near(Object.values(await weights())[0], now, 'the same day among your marks');
  });
  await runner.check('the numbers stay in their margin, clear of the words', async () => {
    for (const [width, height] of [[700, 800], [900, 700], [1280, 800], [1920, 1080]]) {
      await page.setViewportSize({ width, height }); await open(); await settled(); await page.evaluate(() => document.fonts.ready);
      same(await page.evaluate(() => { const leaf = document.querySelector('.nt-leaf').getBoundingClientRect(); for (const b of document.querySelectorAll('.db-date b')) { const r = document.createRange(); r.selectNodeContents(b); const n = r.getBoundingClientRect(), day = b.closest('.db-day').children[1].getBoundingClientRect(); if (n.left < leaf.left + 2) return b.textContent + ' leaves the page'; if (day.top < n.bottom - 1 && day.left < n.right + 4) return b.textContent + ' is on the words'; } return ''; }), '', `${width}×${height}`);
    }
  });
  await runner.check('another theme has its own numbers, and nothing goes on there', async () => {
    await open('', 'mordant'); const plain = await weights(), size = () => page.evaluate(() => getComputedStyle(document.querySelector('.db-day:not(.today) .db-date b')).fontSize), small = await size();
    await open(); await settled(); must(await size() !== small, 'it is no larger'); await page.evaluate(async () => (await import('/ui/js/themes.js')).userSetTheme('mordant')); await page.waitForFunction(() => document.documentElement.dataset.theme === 'mordant' && ![...document.querySelectorAll('.db-date b')].some((b) => b.style.length));
    same(await weights(), plain, 'the weights'); same(await size(), small, 'the size');
  });
  must(!errors.length, errors.join('\n'));
} catch (e) { await runner.check('the suite ran', () => { throw e; }); } finally { await browser?.close(); await srv?.stop(); }
process.exit(runner.finish() ? 1 : 0);

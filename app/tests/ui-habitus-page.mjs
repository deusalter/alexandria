#!/usr/bin/env node
// Habitus, beside a page: the chain is the whole chapter and says where you are, and the leaf ends with the line under the bar.
import { createSampleEpub, importEpubApi, launchBrowser, startRealServer, authenticateContext, createRunner, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); };

const srv = await startRealServer(), browser = await launchBrowser(), errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);
  const page = await context.newPage(); page.on('pageerror', (e) => errors.push(e.message));
  const open = async (hash, extra = '') => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=habitus&light=day&nohint${extra}#${hash}`, { waitUntil: 'load' }); };

  // A long chapter: more paragraphs than there are cells.
  const body = Array.from({ length: 120 }, (_, i) => `Paragraph ${i + 1}. ${'The tide went out over the flats and came back without a word. '.repeat(1 + i % 5)}`);
  const { work } = await importEpubApi(srv.baseUrl, createSampleEpub({ chapters: [{ title: 'The Flats', body }, { title: 'Talk', body: [...Array.from({ length: 60 }, (_, i) => `No, said ${i}.`), ...body.slice(0, 20).map((p) => p.repeat(4))] }, { title: 'The Channel', body: body.slice(0, 3) }] }), 'tides.epub');

  await runner.check('the chain beside a chapter is all of the chapter, stands under the bar, and is red where you are', async () => {
    await open('reader/' + work.id); await page.waitForFunction(() => [...document.querySelectorAll('.hb-chain')].some((c) => c.querySelectorAll('.cell').length === 36));
    const chain = () => page.evaluate(() => { const c = [...document.querySelectorAll('.hb-chain')].find((x) => x.querySelectorAll('.cell').length === 36), cells = [...c.querySelectorAll('.cell')], r = cells.map((x) => x.querySelector('.cb').getBoundingClientRect()); const bar = document.documentElement.dataset.nav === 'left' ? 0 : document.getElementById('head').getBoundingClientRect().bottom; return { on: cells.map((x) => x.classList.contains('on')), top: r[0].top, foot: r.at(-1).bottom, bar, words: c.textContent.trim(), end: document.querySelector('.read-foot').getBoundingClientRect().top }; });
    let now = await chain(); ok(now.top - now.bar < 24 && now.top > now.bar, `it begins ${now.top - now.bar} under the bar`); ok(now.foot < now.end, 'it runs into the line at the foot'); ok(!now.words, 'it has words in it');
    ok(now.on[0] && !now.on.at(-1) && now.on.filter(Boolean).length < 12, 'at the top it is not the first cells that are red');
    await page.evaluate(() => { const long = [...document.querySelectorAll('.column')].sort((a, b) => b.offsetHeight - a.offsetHeight)[0], last = [...long.querySelectorAll('[data-block]')].at(-1); last.scrollIntoView({ block: 'end' }); });
    await waitForCondition(async () => { now = await chain(); return now.on.at(-1) && !now.on[0]; }, 'at the end of the chapter its last cell is not red');
  });

  // Sixty lines of talk and then long paragraphs: letters say little about where a line stands.
  const uneven = async (how) => {
    const wrong = () => page.evaluate(() => {
      const page = [...document.querySelectorAll('.page.reader')].find((p) => /^Talk/.test(p.querySelector('.text-title')?.textContent || '')), cells = [...page.querySelectorAll('.hb-chain .cell')], blocks = [...page.querySelectorAll('.column [data-block]')], from = cells.map((c) => blocks.findIndex((b) => b.dataset.block === c.dataset.from));
      const top = document.documentElement.dataset.nav === 'left' ? 0 : document.getElementById('head').getBoundingClientRect().bottom, foot = document.querySelector('.read-foot').getBoundingClientRect().top, shown = blocks.map((b) => [...b.getClientRects()].some((r) => r.bottom > top + 30 && r.top < foot - 30 && r.left >= 0 && r.right <= innerWidth));
      const red = cells.map((c) => c.classList.contains('on')), must = from.map((f, i) => shown.slice(f, from[i + 1]).some(Boolean)), n = red.filter(Boolean).length;
      return { missing: must.filter((m, i) => m && !red[i]).length, more: n - must.filter(Boolean).length, n };
    });
    let last = null; await waitForCondition(async () => { last = await wrong(); return last.n && !last.missing && last.more <= 2; }, how).catch((e) => { throw new Error(`${e.message}: ${JSON.stringify(last)}`); });
  };
  await runner.check('what is red is what stands in the window, also where short lines and long paragraphs follow each other', async () => {
    await page.waitForFunction(() => [...document.querySelectorAll('.page.reader')].some((x) => /^Talk/.test(x.querySelector('.text-title')?.textContent || '')));
    for (const at of [20, 58, 66, 76]) { await page.evaluate((n) => { const p = [...document.querySelectorAll('.page.reader')].find((x) => /^Talk/.test(x.querySelector('.text-title')?.textContent || '')); p.querySelectorAll('.column [data-block]')[n].scrollIntoView({ block: 'center' }); }, at); await uneven(`at paragraph ${at}`); }
  });

  await runner.check('it is right too after you turned pages and went back to scrolling', async () => {
    const how = async (name) => { await page.getByRole('button', { name: 'Type', exact: true }).click(); await page.getByRole('radio', { name }).or(page.getByRole('button', { name, exact: true })).first().click(); await page.keyboard.press('Escape'); await page.waitForSelector(`.page.reader.${name === 'Turn' ? 'turned' : 'scrolled'}`); };
    await how('Turn'); await uneven('with pages turned'); await how('Scroll'); await uneven('back to scrolling');
  });
  await runner.check('the leaf ends with the line under the bar', async () => {
    await open('reader/' + work.id, '&nav=top'); await page.waitForSelector('.hb-leaf');
    const [leaf, line] = await page.evaluate(() => [document.querySelector('.hb-leaf').getBoundingClientRect().right, document.getElementById('head').getBoundingClientRect().right - parseFloat(getComputedStyle(document.getElementById('head')).paddingRight)]);
    ok(Math.abs(leaf - line) <= 1.5, `${leaf} and ${line}`);
  });
  await runner.check('no page threw an error', async () => ok(!errors.length, errors.join('; ')));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);

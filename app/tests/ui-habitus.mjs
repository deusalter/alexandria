#!/usr/bin/env node
// Habitus: every book is a drawing of its own, in outline before it is yours and inked as far as it is read.
import { createSampleEpub, importEpubApi, launchBrowser, startRealServer, authenticateContext, createRunner } from './ui-harness.mjs';
import { manuscript, specimen } from '../ui/themes/habitus/specimens.js';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const shapes = (svg) => svg.match(/<path/g).length, inked = (svg) => (svg.match(/class="hb-k" d="([^"]*)"/g) || []).join('').length;

await runner.check('a drawing is the same every time, and has no hole in its numbers', async () => {
  for (const kind of ['novel', 'essays', 'poetry', 'drama', 'natural history', 'article', undefined]) for (const pages of [undefined, 12, 140, 240, 400, 900]) for (const year of [undefined, null, -400, 1600, 1850, 1980]) for (const progress of [undefined, 0, .001, .4, 1]) for (const offered of [false, true]) {
    const w = { id: 'w-' + kind + pages, kind, pages, year, progress, offered, annotationCount: 9 }, how = { high: 90, chapters: pages && pages % 60, days: 3 }, svg = specimen(w, how);
    ok(!/NaN|undefined|Infinity/.test(svg), `${JSON.stringify(w)}: ${svg.match(/.{30}(NaN|undefined|Infinity)/)?.[0]}`); ok(svg === specimen(w, how), 'drawn another way the second time'); ok(svg.length < 60000, `${JSON.stringify(w)}: ${svg.length} letters`);
    ok(offered === !/hb-k/.test(svg), 'an outline has no ink, and a book of yours has');
  }
  for (const chapters of [undefined, [], [{}], Array.from({ length: 90 }, (_, i) => ({ words: i * 40, status: i > 60 ? 'unwritten' : 'drafted' }))]) ok(!/NaN|undefined|Infinity/.test(manuscript({ id: 'ms', chapters }, 90)), 'a manuscript');
  for (const kind of ['novel', 'essays', 'poetry', 'drama', 'article']) { const at = (progress) => specimen({ id: 'w', kind, pages: 400, progress }); ok(new Set([0, .02, .3, .7, 1].map(at)).size === 5, kind + ' does not show how far you are'); ok(specimen({ id: 'w', kind, pages: 400 }) !== specimen({ id: 'w', kind, pages: 400, annotationCount: 30 }), kind + ' does not show your marks'); }
  ok(inked(manuscript({ id: 'm', chapters: Array(6).fill({ words: 900 }) })) > inked(manuscript({ id: 'm', chapters: Array(2).fill({ words: 900 }) })), 'chapters are not on the stem'); ok(shapes(specimen({ id: 'w', offered: true })) > 0, 'nothing in outline');
});

const srv = await startRealServer(), browser = await launchBrowser(), errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);
  const page = await context.newPage(); page.on('pageerror', (e) => errors.push(e.message));
  const open = async (hash) => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=habitus&light=day&nohint#${hash}`, { waitUntil: 'load' }); };

  await runner.check('the first books you are offered stand in distinct cabinet bindings with readable titles', async () => {
    await open('library'); await page.waitForSelector('.st-book.offered[aria-selected=true]');
    const all = await page.locator('.st-book').evaluateAll((els) => els.map((el) => ({ bg: getComputedStyle(el).backgroundColor, high: el.getBoundingClientRect().height, text: el.textContent.trim().length > 0 })));
    ok(all.length >= 10, all.length + ' books'); ok(new Set(all.map((b) => b.bg)).size >= 4, 'bindings are told apart'); ok(all.every((b) => b.high > 80 && b.text), 'standing volumes with titles');
  });

  await runner.check('a book you have read in has a red heart, and one you have not has none', async () => {
    const [a, b] = [await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Read In' }), 'a.epub'), await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Left Alone', author: 'Somebody Else' }), 'b.epub')].map((r) => r.work.id);
    await open('reader/' + a); await page.waitForSelector('.page.reader .blk'); await page.keyboard.press('1');
    await page.waitForFunction(([x, y]) => document.getElementById('book-' + x)?.querySelector('.hb-h') && document.getElementById('book-' + y) && !document.getElementById('book-' + y).querySelector('.hb-h'), [a, b], { timeout: 6000 });
  });
  await runner.check('Book page uses stage-micrometer scale, taped herbarium margin, and pinned specimen-tag action', async () => {
    const { id } = (await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Flora of the Moor', author: 'Clara Fenwick' }), 'flora.epub')).work;
    await open(`library/${id}/details`);
    await page.waitForSelector('.page.book-sheet .bs-actions .primary');
    const m = await page.evaluate(() => {
      const act = getComputedStyle(document.querySelector('.page.book-sheet .bs-actions .primary'));
      const head = getComputedStyle(document.querySelector('.page.book-sheet .bs-head'));
      return { font: act.fontFamily, clip: act.clipPath, scale: /repeating-linear-gradient/.test(head.backgroundImage) };
    });
    ok(/Special Elite/.test(m.font), 'specimen tag uses botanist typewriter face: ' + m.font);
    ok(/polygon/.test(m.clip), 'specimen tag clips upper-right corner: ' + m.clip);
    ok(m.scale, 'Book page head draws stage-micrometer scale');
  });
  await runner.check('no page threw an error', async () => ok(!errors.length, errors.join('; ')));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);

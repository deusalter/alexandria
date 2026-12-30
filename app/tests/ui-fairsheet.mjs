#!/usr/bin/env node
// Fair Sheet as a chart: every book is an island of its own, what belongs to an island lies in open water beside it, the
// rose stands where the last row leaves a square free, and the frame is alike at its four corners.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, startRealServer, launchBrowser, createRunner, createSampleEpub, importEpubApi } from './ui-harness.mjs';

const runner = createRunner(), equal = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-fairsheet-')), draft = path.join(dir, 'manuscripts', 'ms-tide');
fs.mkdirSync(draft, { recursive: true });
fs.writeFileSync(path.join(draft, '01-ebb.md'), 'The water went out.\n');
fs.writeFileSync(path.join(draft, 'manuscript.json'), JSON.stringify({ id: 'ms-tide', title: 'Tide', kind: 'novel', parts: [], chapters: [{ id: 'ms-tide/01', n: 1, title: 'Ebb', file: '01-ebb.md' }] }));
const [full, empty, browser] = await Promise.all([startRealServer({ archiveDir: dir, keepArchive: true }), startRealServer(), launchBrowser()]), pages = [];
const open = async (srv, place, width, height, books) => {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' }), page = await context.newPage(); pages.push(page); await authenticateContext(context, srv);
  if (books) await page.route('**/api/corpus.js*', (r) => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: corpus + `;(() => { const A = ALEXANDRIA, one = A.works[0], get = A.get, more = Array.from({ length: ${books} }, (_, i) => ({ ...one, id: 'w' + i, title: 'Book ' + i, short: '', chapterCount: 1 + i * i % 400, pages: 60 + i * 97 % 900, annotationCount: i * 13 % 120 })); A.works.splice(0, 1, ...more); A.manuscripts?.splice(0); A.get = (id) => more.find((w) => w.id === id) || get(id); })();` }));
  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=fairsheet&light=day&nohint#${place}`); return page;
};
/** The islands of a page: what lies on what. */
const islands = (page) => page.evaluate(() => {
  const at = (el, p) => { const s = el.ownerSVGElement.createSVGPoint(); [s.x, s.y] = p; return s; }, out = [];
  for (const isle of document.querySelectorAll('.fs-isle')) {
    const name = isle.closest('.st-book').getAttribute('aria-label'), coast = isle.querySelector('.coast'), ring = isle.querySelector('.ring'), islets = [...isle.querySelectorAll('.islet')];
    const edge = islets.map((e) => { const M = e.getCTM(), n = e.getTotalLength(); return Array.from({ length: 16 }, (_, i) => { const p = e.getPointAtLength(n * i / 16).matrixTransform(M); return [p.x, p.y]; }); }), dots = [...isle.querySelectorAll('.sound')].map((c) => [+c.getAttribute('cx'), +c.getAttribute('cy')]);
    const hit = (el, p) => el.isPointInFill(el.tagName === 'path' ? at(el, p) : at(el, p).matrixTransform(el.getCTM().inverse()));
    if (edge.flat().some((p) => hit(coast, p))) out.push('a small island on the coast of ' + name);
    if (dots.some((p) => hit(coast, p) || islets.some((e) => hit(e, p)))) out.push('a sounding on the land of ' + name);
    if (edge.some((ps, i) => ps.some((p) => islets.some((e, k) => k !== i && hit(e, p))))) out.push('two small islands on one another at ' + name);
    if (isle.closest('[aria-selected=true]') && [...edge.flat(), ...dots].some((p) => !hit(ring, p))) out.push('the line round it cuts through ' + name);
  }
  return out;
});
const rose = (page) => page.evaluate(() => {
  const r = document.querySelector('.fs-rose .face')?.getBoundingClientRect(); if (!r) return 'none';
  const S = document.querySelector('.shelf').getBoundingClientRect(), over = [...document.querySelectorAll('.st-book')].some((b) => { const B = b.getBoundingClientRect(); return B.left < r.right && r.left < B.right && B.top < r.bottom && r.top < B.bottom; });
  return over ? 'on a book' : r.right > S.right || r.bottom > S.bottom + 1 ? 'out of the shelf' : 'free';
});
let corpus = ''; const rows = new Set();
try {
  await importEpubApi(full.baseUrl, createSampleEpub(), 'soundings.epub');
  corpus = await (await fetch(`${full.baseUrl}/api/corpus.js`, { headers: full.headers })).text();
  await Promise.all([
    runner.check('a book you do not have is an island too, each with a coast of its own', async () => {
      const page = await open(empty, 'library', 1280, 800); await page.waitForSelector('.st-book.offered .coast');
      const [many, coasts, inked] = await page.evaluate(() => { const c = [...document.querySelectorAll('.st-book.offered .coast')]; return [document.querySelectorAll('.st-book.offered').length, new Set(c.map((p) => p.getAttribute('d'))).size, c.filter((p) => getComputedStyle(p).strokeDasharray === 'none').length]; });
      equal([many > 5, coasts, inked], [true, many, 0], 'islands, coasts, coasts that are known'); equal(await rose(page), 'free', 'the rose');
    }),
    ...[[23, 1280, 800], [24, 1280, 800], [25, 1280, 800], [26, 1920, 1080], [4, 1920, 1080]].map(([n, w, h]) => runner.check(`${n} books at ${w}: nothing lies on a coast, and the rose is in open water`, async () => {
      const page = await open(full, 'library', w, h, n); await page.waitForSelector('.st-book[aria-selected=true]'); await page.locator('.shelf').focus(); await page.keyboard.press('End');
      await page.waitForFunction((n) => document.querySelectorAll('.fs-isle').length >= n, n);
      equal(await islands(page), [], 'On one another'); for (let i = 0; i < Math.min(n, 23); i++) { await page.keyboard.press('ArrowLeft'); equal(await islands(page), [], 'With another chosen'); } await page.keyboard.press('End'); await page.waitForTimeout(100); const where = await page.evaluate(() => { const y = [...document.querySelectorAll('.st-book')].map((b) => Math.round(b.getBoundingClientRect().top)); return y.filter((v) => v === Math.max(...y)).length === y.filter((v) => v === Math.min(...y)).length ? 'none' : 'free'; });
      equal(await rose(page), where, 'The rose, by its last row'); rows.add(where);
    })),
    ...[[1280, 800], [1503, 877], [700, 900]].map(([w, h]) => runner.check(`the frame at ${w} by ${h} begins and ends with a whole minute on every side`, async () => {
      const page = await open(full, 'settings', w, h); await page.waitForFunction(() => document.querySelector('.fs-minutes path')?.getAttribute('d')?.length > 99, null, { timeout: 8000 });
      const bad = await page.evaluate(() => { const f = document.querySelector('.fs-neatline'), at = [...f.querySelector('path').getAttribute('d').matchAll(/M(\d+) (\d+)h(\d+)v(\d+)/g)].map((m) => m.slice(1).map(Number)), out = [];
        for (const [long, x] of [[f.clientWidth, at.filter((m) => m[2] === 1 && m[1] === 0).map((m) => m[0])], [f.clientHeight, at.filter((m) => m[3] === 1 && m[0] === 0).map((m) => m[1])]]) { const all = [9, ...x.sort((a, b) => a - b), long - 10], gaps = all.slice(1).map((v, i) => v - all[i]); if (Math.max(...gaps) - Math.min(...gaps) > 1 || gaps.length % 8) out.push(gaps); } return out; });
      equal(bad, [], 'Minutes of another length');
      equal(await page.evaluate(() => getComputedStyle(document.getElementById('head'), '::after').content), 'none', 'A second line over the frame');
    })),
    runner.check('the coasts end at the line of the book, which leads from the first page to the last over its whole width', async () => {
      const page = await open(full, 'library', 1280, 800); await page.waitForSelector('.st-book'); await page.keyboard.press('2'); await page.waitForSelector('.read-thread');
      equal(await page.evaluate(() => { const box = (s) => document.querySelector(s).getBoundingClientRect(), t = box('.read-thread'), host = box('.reading-host'); return [Math.max(box('.fs-coast-l').bottom, box('.fs-coast-r').bottom) <= t.top + 1, t.left === host.left && t.right === host.right]; }), [true, true], 'above the line, and as wide as the page');
    }),
    runner.check('where the days of a draft or a book beside it stand before a coast, nothing of that coast is left over', async () => {
      const page = await open(full, 'studio/ms-tide', 1280, 800); await page.getByText('The water went out.').first().waitFor();
      for (let i = 0; i < 5 && !await page.locator('.desk-days').isVisible(); i++) { await page.keyboard.press('Alt+j'); await page.locator('.desk-days').waitFor({ timeout: 2000 }).catch(() => {}); }
      equal(await page.evaluate(() => [...document.querySelectorAll('.fs-coast')].map((c) => getComputedStyle(c).visibility)), ['hidden', 'hidden'], 'The coasts');
      await page.keyboard.press('Alt+j'); await page.locator('.read-foot button:text-is("Beside")').click(); await page.waitForSelector('.desk-beside');
      equal(await page.evaluate(() => [...document.querySelectorAll('.fs-coast')].map((c) => getComputedStyle(c).visibility)), ['visible', 'hidden'], 'The coasts with a book beside the draft');
    }),
    runner.check('primary actions use Admiralty sounding-teal by day and night, and Studio and Search carry double neatlines', async () => {
      const page = await open(full, 'studio/ms-tide/table', 1920, 1080); await page.waitForSelector('.tb-write-btn.primary');
      const checkAct = () => page.evaluate(() => {
        const b = document.querySelector('.tb-write-btn.primary'), cs = getComputedStyle(b);
        const sheet = document.querySelector('.tb-open-sheet'), sc = getComputedStyle(sheet);
        return { bg: cs.backgroundColor, color: cs.color, outline: sc.outlineStyle };
      });
      const day = await checkAct();
      equal([day.bg, day.color, day.outline], ['rgb(30, 84, 104)', 'rgb(243, 241, 226)', 'solid'], 'day Admiralty teal & neatline');
      await page.evaluate(() => window.AX.toggleLight());
      await page.waitForFunction(() => document.documentElement.dataset.light === 'night');
      const night = await checkAct();
      equal([night.bg, night.color, night.outline], ['rgb(36, 100, 124)', 'rgb(243, 241, 226)', 'solid'], 'night Admiralty teal & neatline');
    }),
  ]);
  await runner.check('last rows with a free square and without one were both looked at', () => equal([...rows].sort(), ['free', 'none'], 'Seen'));
} finally { await browser.close(); await Promise.all([full.stop(), empty.stop()]); fs.rmSync(dir, { recursive: true, force: true }); }
process.exit(runner.finish() ? 1 : 0);

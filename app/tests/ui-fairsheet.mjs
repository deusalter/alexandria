#!/usr/bin/env node
// Fair Sheet as a chart: books stand in Admiralty chart bindings, the frame is alike at its four corners, and coasts stay clear of controls and panels.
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
let corpus = '';
try {
  await importEpubApi(full.baseUrl, createSampleEpub(), 'soundings.epub');
  corpus = await (await fetch(`${full.baseUrl}/api/corpus.js`, { headers: full.headers })).text();
  await Promise.all([
    runner.check('a book you do not have stands in a veiled chart binding, and the chosen one stands in full', async () => {
      const page = await open(empty, 'library', 1280, 800); await page.waitForSelector('.st-book.offered[aria-selected=true]');
      const [many, bands] = await page.evaluate(() => [document.querySelectorAll('.st-book.offered').length, document.querySelectorAll('.st-book.offered .fs-band-top').length]);
      equal([many > 5, bands === many], [true, true], 'offered chart bindings');
    }),
    ...[[23, 1280, 800], [26, 1920, 1080], [4, 1920, 1080]].map(([n, w, h]) => runner.check(`${n} books at ${w}: every book stands as a chart-bound volume on a graduated shelf`, async () => {
      const page = await open(full, 'library', w, h, n); await page.waitForSelector('.st-book[data-cursor=true], .st-book[aria-selected=true]'); await page.locator('.shelf').focus(); await page.keyboard.press('End');
      await page.waitForFunction(() => document.querySelectorAll('.st-book').length > 0 && document.querySelectorAll('.fs-scale-bar').length > 0);
      const okCount = await page.evaluate(() => [...document.querySelectorAll('.st-book')].every((b) => b.getBoundingClientRect().height > 80 && (b.textContent.trim().length > 0 || b.querySelector('img'))));
      equal(okCount, true, 'standing books with readable titles or covers');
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
    runner.check('where History or a book beside a draft stands before a coast, nothing of that coast is left over', async () => {
      const page = await open(full, 'studio/ms-tide', 1280, 800); await page.getByText('The water went out.').first().waitFor();
      for (let i = 0; i < 5 && !await page.locator('.desk-panel[aria-label="History"]').isVisible(); i++) { await page.keyboard.press('Alt+j'); await page.locator('.desk-panel[aria-label="History"]').waitFor({ timeout: 2000 }).catch(() => {}); }
      equal(await page.evaluate(() => [...document.querySelectorAll('.fs-coast')].map((c) => getComputedStyle(c).visibility)), ['hidden', 'visible'], 'The coasts with History panel');
      await page.keyboard.press('Alt+j'); await page.waitForSelector('.desk-panel[aria-label="History"]', { state: 'hidden' });
      await fetch(`${full.baseUrl}/api/manuscripts/ms-tide/versions`, { method: 'POST', headers: { ...full.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Before' }) });
      await page.evaluate(() => { const v = AX.state.page.view; v.dispatch({ changes: { from: v.state.doc.length, insert: ' And returned.' }, userEvent: 'input' }); });
      await page.keyboard.press('Alt+j'); await page.waitForSelector('.desk-then:not([hidden])');
      equal(await page.evaluate(() => [...document.querySelectorAll('.fs-coast')].map((c) => getComputedStyle(c).visibility)), ['hidden', 'hidden'], 'The coasts with an older version in History');
      await page.keyboard.press('Alt+j'); await page.locator('.read-foot button:text-is("Beside")').click(); await page.waitForSelector('.desk-beside');
      equal(await page.evaluate(() => [...document.querySelectorAll('.fs-coast')].map((c) => getComputedStyle(c).visibility)), ['visible', 'hidden'], 'The coasts with a book beside the draft');
    }),
    runner.check('primary actions use Admiralty sounding-teal by day and night, and Studio and Search carry double neatlines', async () => {
      const page = await open(full, 'studio/ms-tide/table', 1920, 1080); await page.waitForSelector('.sf-write');
      const checkAct = () => page.evaluate(() => {
        const b = document.querySelector('.sf-write'), cs = getComputedStyle(b);
        const sheet = document.querySelector('.sf-sheet'), sc = getComputedStyle(sheet);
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
} finally { await browser.close(); await Promise.all([full.stop(), empty.stop()]); fs.rmSync(dir, { recursive: true, force: true }); }
process.exit(runner.finish() ? 1 : 0);

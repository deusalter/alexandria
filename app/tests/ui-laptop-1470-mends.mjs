#!/usr/bin/env node
// Regression checks for the 1470x920 laptop walk mends:
// 1. Proof left-rail foot tools (Search, Ask, Settings) stay >= 13px and fit cleanly at 1280x800, 1470x920, 1920x1080.
// 2. Your reading folded title clears #rail-corner like Library/Notes/Studio/Settings across all 11 themes while keeping candles in place.
// 3. Proof Library with left bar open at 1470x920 gives the first column the same gap from the bar as the last column has from the details panel.
import fs from 'node:fs';
import path from 'node:path';
import { ok, openReader } from './helpers/reader.mjs';

const THEMES = ['mordant', 'proof', 'legenda', 'glossa', 'zwischenraum', 'habitus', 'engine', 'fairsheet', 'selvedge', 'tacet', 'lucubration'];
const BOOKS = [
  'w-divine-comedy-longfellow-s-translation-complete',
  'w-essays-by-ralph-waldo-emerson',
  'w-frankenstein',
  'w-heart-of-darkness',
  'w-leaves-of-grass',
  'w-moby-dick',
  'w-on-the-origin-of-species-by-means-of-natural-selection',
  'w-phaedrus',
  'w-walden-and-on-the-duty-of-civil-disobedience',
];

const t = await openReader(BOOKS);
t.timezoneId = 'UTC';

const sessDir = path.join(t.dir, 'reading', 'sessions');
fs.mkdirSync(sessDir, { recursive: true });
const rows = [
  { id: 's-1', book: 'w-moby-dick', chapter: 't-moby-dick-41', start: '2026-12-28T19:00:00Z', end: '2026-12-28T20:15:00Z', kind: 'read', from: 0, to: 14000, seconds: 4500, words: 14000, paceWords: 14000, paceSeconds: 4500, pages: 48, printed: false },
  { id: 's-2', book: 'w-moby-dick', chapter: 't-moby-dick-42', start: '2026-12-30T19:30:00Z', end: '2026-12-30T20:45:00Z', kind: 'read', from: 0, to: 15000, seconds: 4500, words: 15000, paceWords: 15000, paceSeconds: 4500, pages: 51, printed: false },
];
fs.writeFileSync(path.join(sessDir, '2026-12.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');

await t.runner.check('Proof left-rail Search, Ask, Settings stay >= 13px and fit cleanly at 1280x800, 1470x920, and 1920x1080', async () => {
  const p = await t.page('#library', { ready: '.page.library .shelf', query: '?fresh&theme=proof&light=night&nav=left&nohint', w: 1470, h: 920 });
  if (await p.evaluate(() => document.documentElement.dataset.railFolded === 'true')) {
    await p.click('#rail-fold');
    await p.waitForFunction(() => document.documentElement.dataset.railFolded !== 'true', { timeout: 5000 });
  }
  for (const vp of [{ width: 1280, height: 800 }, { width: 1470, height: 920 }, { width: 1920, height: 1080 }]) {
    await p.setViewportSize(vp);
    await p.waitForTimeout(160);
    const got = await p.evaluate(() => {
      const head = document.getElementById('head').getBoundingClientRect();
      const tools = document.getElementById('tools').getBoundingClientRect();
      const items = [...document.querySelectorAll('#tools .tool')].filter((el) => !el.hidden && el.offsetWidth > 0);
      return {
        headRight: Math.round(head.right),
        toolsRight: Math.round(tools.right),
        items: items.map((el) => {
          const r = el.getBoundingClientRect();
          return {
            text: el.textContent.trim(),
            fs: parseFloat(getComputedStyle(el).fontSize),
            top: Math.round(r.top),
            right: Math.round(r.right),
            fits: r.right <= head.right + 1,
          };
        }),
      };
    });
    ok(got.items.length >= 3, `${vp.width}x${vp.height}: expected Search, Ask, Settings visible`);
    const tops = got.items.map((x) => x.top);
    ok(Math.max(...tops) - Math.min(...tops) <= 4, `${vp.width}x${vp.height}: #tools wrapped onto two lines (${JSON.stringify(got.items)})`);
    for (const item of got.items) {
      ok(item.fs >= 12.95, `${vp.width}x${vp.height}: Proof "${item.text}" dropped below 13px (${item.fs}px)`);
      ok(item.fits, `${vp.width}x${vp.height}: Proof "${item.text}" overflows rail (${item.right} > ${got.headRight})`);
    }
  }
});

await t.runner.check('Your reading folded title clears #rail-corner across all 11 themes without moving the candle stage', async () => {
  const p = await t.page('#library', { ready: '.page.library .shelf', query: '?fresh&theme=mordant&light=day&nav=left&nohint', w: 1470, h: 920 });
  await p.clock.setFixedTime(new Date('2026-12-30T22:00:00Z'));
  await p.evaluate(() => { location.hash = '#your-reading'; });
  await p.waitForSelector('.cd-page .cd-head h1');
  await p.waitForSelector('.cd-stage');
  if (await p.evaluate(() => document.documentElement.dataset.railFolded === 'true')) {
    await p.click('#rail-fold');
    await p.waitForFunction(() => document.documentElement.dataset.railFolded !== 'true', { timeout: 5000 });
  }
  const settle = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const switchTheme = async (th) => {
    await p.evaluate((id) => window.AX.userSetTheme(id, { quiet: true }), th);
    await p.waitForFunction((id) => document.documentElement.dataset.theme === id && !!document.querySelector('.cd-page .cd-stage') && !!document.querySelector('.cd-head h1'), th, { timeout: 10000 });
    await settle();
  };
  const openByTheme = {};
  for (const theme of THEMES) {
    await switchTheme(theme);
    openByTheme[theme] = await p.evaluate(() => {
      const r = document.querySelector('.cd-stage').getBoundingClientRect();
      return { top: Math.round(r.top), height: Math.round(r.height) };
    });
  }

  await p.click('#rail-fold');
  await p.mouse.move(900, 500);
  await p.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', { timeout: 5000 });
  await settle();

  for (const theme of THEMES) {
    await switchTheme(theme);
    const openStage = openByTheme[theme];
    const m = await p.evaluate(() => {
      const corner = document.getElementById('rail-corner').getBoundingClientRect();
      const h1 = document.querySelector('.cd-head h1').getBoundingClientRect();
      const stage = document.querySelector('.cd-stage').getBoundingClientRect();
      return {
        gapY: Math.round(h1.top - corner.bottom),
        stageTop: Math.round(stage.top),
        stageH: Math.round(stage.height),
      };
    });
    ok(m.gapY >= 24, `${theme}: folded "Your reading" title too close to #rail-corner (gapY=${m.gapY}px, expected >= 24px)`);
    ok(Math.abs(m.stageTop - openStage.top) <= 2 && Math.abs(m.stageH - openStage.height) <= 2,
      `${theme}: folding bar shifted candle stage (open=${JSON.stringify(openStage)}, folded=${JSON.stringify(m)})`);
  }
});

await t.runner.check('Proof Library with bar open at 1470x920 balances first-column gap from bar with last-column gap from details panel', async () => {
  const p = await t.page('#library/w-divine-comedy-longfellow-s-translation-complete', {
    ready: '.lib-flap:not([hidden]) .lib-flap-title',
    query: '?fresh&theme=proof&light=night&nav=left&nohint',
    w: 1470,
    h: 920,
  });
  if (await p.evaluate(() => document.documentElement.dataset.railFolded === 'true')) {
    await p.click('#rail-fold');
    await p.waitForFunction(() => document.documentElement.dataset.railFolded !== 'true', { timeout: 5000 });
  }
  await p.waitForTimeout(250);
  const g = await p.evaluate(() => {
    const head = document.getElementById('head').getBoundingClientRect();
    const flap = document.querySelector('.lib-flap').getBoundingClientRect();
    const books = [...document.querySelectorAll('.lib-shelf-pane > .shelf .st-book')].map((el) => el.getBoundingClientRect());
    const minL = Math.min(...books.map((b) => b.left));
    const maxR = Math.max(...books.map((b) => b.right));
    return {
      leftGap: Math.round(minL - head.right),
      rightGap: Math.round(flap.left - maxR),
      count: books.length,
    };
  });
  ok(g.count >= 6, `expected books rendered, got ${g.count}`);
  ok(Math.abs(g.leftGap - g.rightGap) <= 2, `Proof Library 1470x920 column gaps must match (left=${g.leftGap}px, right=${g.rightGap}px)`);
});

await t.finish();

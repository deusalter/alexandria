#!/usr/bin/env node
// The titles in the pixel graph stand beside their shape, not on it and not on each other: what lies under each is looked at in
// the picture itself, with one large book, with a few, and with the ten that come with the app.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSampleEpub, importEpubApi, startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
let browser = null;
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const book = ([title, count]) =>
  createSampleEpub({
    title,
    chapters: Array.from({ length: count }, (_, c) => ({
      title: `Chapter ${c + 1}`,
      body: Array.from(
        { length: 10 },
        (_, p) => `Mark ${c * 10 + p + 1} of ${title} was cut above the highest tide, and read again in calm weather.`,
      ),
    })),
  });
const SMALL = [1280, 800],
  LARGE = [1920, 1080];
// two shapes an agent pushes together, whose titles then want the same free place
const TOGETHER = ['gather', 'part'].map(verb => ({
  agent: 'claude',
  verb,
  target: { motif: 0 },
  params: verb === 'part' ? { d: 0.14 } : { k: 0.6 },
  reason: 'A test.',
}));
const SHELVES = {
  'one large book': { books: [['The Northern Soundings', 100]], sizes: [SMALL, LARGE] },
  'two books': {
    books: [
      ['The Northern Soundings', 60],
      ['Notes on Fog', 14],
    ],
    sizes: [SMALL, LARGE],
  },
  'four books of all sizes': {
    books: [
      ['The Northern Soundings', 60],
      ['Harbour Datums', 36],
      ['Notes on Fog', 14],
      ['A Pilot’s Book', 6],
    ],
    sizes: [SMALL, LARGE],
  },
  'the ten books of the app': { books: null, sizes: [[1024, 768], SMALL, LARGE] },
};

async function look(srv, [width, height], least, arranged) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(90000);
  await page.goto(`${srv.baseUrl}/ui/graphs/pixelfield/index.html?embed=1&hosted=1`);
  await page.waitForFunction(n => window.graph?.resting?.() && window.__pf.titles().length >= n, least);
  if (arranged) {
    must(
      await page.evaluate(list => window.graph.direct(list).then(done => done.refused === 0 || done.refused?.length === 0), arranged),
      'the arrangement was refused',
    );
    await page.waitForFunction(() => window.graph.resting());
  }
  const titles = await page.evaluate(() => window.__pf.titles());
  await page.addStyleTag({ content: '#ov { visibility: hidden }' });
  const picture = (await page.screenshot()).toString('base64');
  const under = await page.evaluate(
    async ([picture, titles]) => {
      const image = new Image();
      image.src = `data:image/png;base64,${picture}`;
      await image.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }),
        c = canvas.getContext('2d');
      c.drawImage(image, 0, 0);
      const paper = c.getImageData(2, 2, 1, 1).data;
      return titles.map(({ name, box: [x0, y0, x1, y1] }) => {
        const { data } = c.getImageData(x0, y0, x1 - x0, y1 - y0);
        let inked = 0;
        for (let i = 0; i < data.length; i += 4)
          if (Math.abs(data[i] - paper[0]) + Math.abs(data[i + 1] - paper[1]) + Math.abs(data[i + 2] - paper[2]) > 60) inked++;
        return [name, Math.round((inked / (data.length / 4)) * 1000) / 10, `at ${x0},${y0},${x1},${y1}`];
      });
    },
    [picture, titles],
  );
  await ctx.close();
  const on = under.filter(([, share]) => share > (arranged ? 10 : 4)); // a road that passes behind a title is broken there
  must(!on.length, `a title lies on what is drawn (share of its place that is inked): ${on.map(n => n.join(' ')).join(', ')}`);
  for (const [i, { name, box: a }] of titles.entries())
    for (const { name: other, box: b } of titles.slice(i + 1))
      must(a[0] >= b[2] || b[0] >= a[2] || a[1] >= b[3] || b[1] >= a[3], `${name} and ${other} lie on each other`);
}

/** Something is chosen, and the app's card lies over the right side: no title stands under it, in a smaller window neither. */
async function besideCard(srv) {
  const CARD = 380;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(90000);
  await page.goto(`${srv.baseUrl}/ui/graphs/pixelfield/index.html?embed=1&hosted=1`);
  await page.waitForFunction(() => window.graph?.resting?.() && window.__pf.titles().length > 7);
  const places = await page.evaluate(
    card =>
      Array.from({ length: 60 }, (_, i) => window.graph.at(i)).filter(
        p => p && p[0] > 60 && p[0] < innerWidth - card && p[1] > 60 && p[1] < 700,
      ),
    CARD,
  );
  for (const [x, y] of places) {
    await page.mouse.click(x, y);
    if (await page.evaluate(() => window.graph.lit().length)) break;
  }
  must(await page.evaluate(() => window.graph.lit().length), 'nothing could be chosen');
  await page.evaluate(card => window.postMessage({ type: 'graph.control', op: 'room', right: card, bottom: 64 }, '*'), CARD);
  for (const width of [1280, 1100]) {
    await page.setViewportSize({ width, height: 800 });
    const under = card =>
      window.__pf
        .titles()
        .filter(t => t.box[2] > innerWidth - card + 1)
        .map(t => t.name);
    await page.waitForFunction(w => innerWidth === w && window.graph.resting() && window.__pf.titles().length, width);
    // the window's new size and the card's are told one after the other
    await page.waitForFunction(`!(${under})(${CARD}).length`, null, { timeout: 10000 }).catch(() => {});
    const names = await page.evaluate(`(${under})(${CARD})`);
    must(!names.length, `${width} wide, under the card: ${names.join(', ')}`);
  }
  await ctx.close();
}

try {
  browser = await launchBrowser();
  for (const [shelf, { books, sizes }] of Object.entries(SHELVES)) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-graph-names-'));
    if (!books) execFileSync(process.execPath, ['scripts/seed.mjs', '--archive', dir], { stdio: 'ignore' });
    const srv = await startRealServer({ archiveDir: dir });
    try {
      for (const [i, b] of (books || []).entries()) await importEpubApi(srv.baseUrl, book(b), `book-${i}.epub`);
      for (const size of sizes)
        await runner.check(`${shelf} at ${size.join('×')}: every shape is whole, with its title beside it`, () =>
          look(srv, size, books?.length || 8),
        );
      if (!books)
        await runner.check(`${shelf}, two of them pushed together by an agent: no title on another`, () => look(srv, SMALL, 8, TOGETHER));
      if (!books) await runner.check(`${shelf}, with one chosen: no title stands under the card`, () => besideCard(srv));
    } finally {
      await srv.stop(true);
    }
  }
} finally {
  if (browser) await browser.close();
}
process.exit(runner.finish() ? 1 : 0);

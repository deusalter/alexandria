// What the suites of ui-graph-names share: archives of one, two, four and ten books, and the titles in the pixel graph looked at in
// the picture itself: what lies under each of them.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSampleEpub, importEpubApi, startRealServer, launchBrowser, authenticateContext, createRunner } from '../ui-harness.mjs';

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
export const SMALL = [1280, 800],
  LARGE = [1920, 1080];
// what the app leaves the graph of these windows, below its bar, and what its line at the foot covers of that
const IN_APP = [
    [1280, 725],
    [1920, 1005],
  ],
  FOOT = 74;
// two shapes an agent pushes together, whose titles then want the same free place
export const TOGETHER = ['gather', 'part'].map(verb => ({
  agent: 'claude',
  verb,
  target: { motif: 0 },
  params: verb === 'part' ? { d: 0.14 } : { k: 0.6 },
  reason: 'A test.',
}));
const SHELVES = {
  'one large book': { books: [['The Northern Soundings', 100]], sizes: IN_APP },
  'one small book': { books: [['Notes on Fog', 3]], sizes: IN_APP },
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

export async function look(srv, [width, height], least, arranged) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(90000);
  const alone = least === 1; // the only book is looked at as the app shows it, with the swell on the water and the app's line at the foot
  await page.goto(`${srv.baseUrl}/ui/graphs/pixelfield/index.html?embed=1&hosted=1${alone ? '' : '&deco=0'}`);
  await page.waitForFunction(n => window.graph?.resting?.() && window.__pf.titles().length >= n, least);
  if (alone) {
    await page.evaluate(bottom => window.postMessage({ type: 'graph.control', op: 'room', bottom }, '*'), FOOT);
    await page.waitForFunction(foot => window.graph.resting() && window.__pf.titles().some(t => t.box[3] <= innerHeight - foot), FOOT);
  }
  if (arranged) {
    must(
      await page.evaluate(list => window.graph.direct(list).then(done => done.refused === 0 || done.refused?.length === 0), arranged),
      'the arrangement was refused',
    );
    await page.waitForFunction(() => window.graph.resting());
  }
  const [titles, shapes] = await page.evaluate(() => [window.__pf.titles(), window.__pf.shapes()]);
  // Where the land stands up, a name is not read as that of the next island: it does not stand at its tip or on its side.
  const far = ([x0, y0, x1, y1], [x, y, tall]) => Math.round(Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - tall - y1)));
  for (const { name, of, box } of arranged ? [] : titles) {
    const own = far(box, shapes[of]);
    for (const { name: other, of: k } of titles) must(k === of || own <= far(box, shapes[k]) || far(box, shapes[k]) > 28, `${name} stands ${own} px from its own island and ${far(box, shapes[k])} px from ${other}`);
  }
  await page.addStyleTag({ content: '#ov { visibility: hidden }' });
  const picture = (await page.screenshot()).toString('base64');
  if (alone) titles.push({ name: 'the edge of the window', of: -1, box: [Math.round(shapes[0][0]) - 120, 0, Math.round(shapes[0][0]) + 120, 8] });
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
  // The only book is seen whole, with its name in the middle below it.
  if (alone) {
    const [{ box }] = titles,
      [x, y] = shapes[0];
    must(Math.abs((box[0] + box[2]) / 2 - x) < 12 && box[1] > y, `the name stands at ${box}, the hill at ${Math.round(x)},${Math.round(y)}`);
  }
  const on = under.filter(([, share]) => share > (arranged ? 10 : 4)); // a road that passes behind a title is broken there
  must(!on.length, `a title lies on what is drawn (share of its place that is inked): ${on.map(n => n.join(' ')).join(', ')}`);
  for (const [i, { name, box: a }] of titles.entries())
    for (const { name: other, box: b } of titles.slice(i + 1))
      must(a[0] >= b[2] || b[0] >= a[2] || a[1] >= b[3] || b[1] >= a[3], `${name} and ${other} lie on each other`);
}

// The app says how much its card covers when the graph is ready, before anything is chosen, and again only when the window's size
// changes. The card is there as long as something is chosen.
const CARD = 380;
export const NAMES = {
  pixelfield: () => window.__pf.titles().map(t => [t.name, t.box[2]]),
  planet: () =>
    [...document.querySelectorAll('#labels .lb .nm')]
      .filter(el => getComputedStyle(el.closest('.lb')).opacity > 0.5 && el.getClientRects().length)
      .map(el => [el.textContent, el.getBoundingClientRect().right]),
};
export async function besideCard(srv, graph) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  await ctx.addInitScript(`
    window.namesNow = ${NAMES[graph]};
    window.underCard = () => namesNow().filter(([, right]) => right > innerWidth - ${CARD} + 1).map(([name]) => name);`);
  const page = await ctx.newPage();
  page.setDefaultTimeout(90000);
  await page.goto(`${srv.baseUrl}/ui/graphs/${graph}/index.html?embed=1&hosted=1`);
  await page.waitForFunction(() => window.graph?.resting?.() && window.namesNow().length > 5);
  const ask = m => page.evaluate(m => window.postMessage({ type: 'graph.control', ...m }, '*'), m);
  await ask({ op: 'room', right: CARD, bottom: 64 });
  await page.waitForFunction(() => window.graph.resting() && window.underCard().length); // with nothing chosen the whole window is the graph's
  const clear = async when => {
    await page.waitForTimeout(400); // it was clear a moment ago as well: let what was asked for begin
    await page
      .waitForFunction(() => window.graph.resting() && window.namesNow().length && !window.underCard().length, null, { timeout: 10000 })
      .catch(() => {});
    const left = await page.evaluate(() => window.underCard());
    must(!left.length, `${when}, under the card: ${left.join(', ')}`);
  };
  // on the globe the first click goes down to a mountain, and the next one chooses
  const chosen = () => page.evaluate(() => window.graph.lit().length);
  for (let i = 0; i < 20 && !(await chosen()); i++) {
    await page.waitForFunction(() => window.graph.resting());
    const places = await page.evaluate(
      card =>
        Array.from({ length: 200 }, (_, i) => window.graph.at(i)).filter(
          p => p && p[0] > 60 && p[0] < innerWidth - card && p[1] > 60 && p[1] < 700,
        ),
      CARD,
    );
    must(places.length, 'nothing is in sight');
    await page.mouse.click(...places[i % places.length]);
  }
  must(await chosen(), 'nothing could be chosen');
  await clear('chosen with a click');
  await ask({ op: 'whole' });
  await clear('the whole graph again');
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.waitForFunction(() => innerWidth === 1100);
  await clear('1100 wide');
  await ctx.close();
}

/** For each of these shelves: checks({ check, srv, shelf, books, sizes }). */
export async function onShelves(shelves, checks) {
  try {
    browser = await launchBrowser();
    for (const shelf of shelves) {
      const { books, sizes } = SHELVES[shelf],
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-graph-names-'));
      if (!books) execFileSync(process.execPath, ['scripts/seed.mjs', '--archive', dir], { stdio: 'ignore' });
      const srv = await startRealServer({ archiveDir: dir });
      try {
        for (const [i, b] of (books || []).entries()) await importEpubApi(srv.baseUrl, book(b), `book-${i}.epub`);
        await checks({ check: runner.check, srv, shelf, books, sizes });
      } finally {
        await srv.stop(true);
      }
    }
  } finally {
    if (browser) await browser.close();
  }
  process.exit(runner.finish() ? 1 : 0);
}

/** Every shape is whole, with its title beside it, at each of these sizes. */
export const atSizes = async ({ check, srv, shelf, books, sizes }) => {
  for (const size of sizes) await check(`${shelf} at ${size.join('×')}: every shape is whole, with its title beside it`, () => look(srv, size, books?.length || 8));
};

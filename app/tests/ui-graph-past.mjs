#!/usr/bin/env node
// UI test: each of the five graphs looks back (ui/graphs/came.js). On an early day only what had come by then is drawn,
// later there is more, and when nobody looks back any more the graph is exactly as it was.
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, inTwoBrowsers, launchBrowser, startRealServer } from './ui-harness.mjs';

const SIZE = { width: 420, height: 280 };
const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browsers = [],
  desk = null; // a page that compares pictures

/** How far two pictures are from each other on average, 0 to 255. */
const apart = (a, b) =>
  desk.evaluate(
    async pair => {
      const [one, two] = await Promise.all(
        pair.map(async base64 => {
          const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + base64)).blob()),
            pen = new OffscreenCanvas(image.width, image.height).getContext('2d');
          pen.drawImage(image, 0, 0);
          return pen.getImageData(0, 0, image.width, image.height).data;
        }),
      );
      return one.reduce((sum, v, i) => sum + Math.abs(v - two[i]), 0) / (one.length * 0.75);
    },
    [a, b].map(p => p.toString('base64')),
  );

/** A graph by itself, at rest: f(page, rests, picture). */
async function alone(browser, name, reducedMotion, f) {
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1, reducedMotion });
  await authenticateContext(context, srv);
  const page = await context.newPage(),
    errors = [];
  page.setDefaultTimeout(90000);
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(`${srv.baseUrl}/ui/graphs/${name}/index.html?embed=1&hosted=1&calm=0.2&hour=11`, { waitUntil: 'commit' });
    await page.waitForFunction(() => window.graph?.moment && window.graph.resting?.());
    const rests = () => page.waitForFunction(() => document.fonts.status === 'loaded' && window.graph.resting());
    const picture = async () => {
      await rests();
      let last = await page.screenshot();
      for (let i = 0; i < 60; i++) {
        await page.waitForTimeout(120);
        await rests();
        const next = await page.screenshot();
        if (last.equals(next)) return next;
        last = next;
      }
      throw new Error('it never stands still');
    };
    await f(page, rests, picture);
    must(!errors.length, errors.join(' | '));
  } finally {
    await context.close();
  }
}
/** Tells the graph when everything came: a book with all that is in it on the day of its number, unless every thing has the same. */
const tellDays = (page, things = null, ties = null) =>
  page.evaluate(
    async ([headers, things, ties]) => {
      const { nodes, edges, clusters } = await (await fetch('/api/graph/timeline', { headers })).json(),
        of = new Map(nodes.map(n => [n.id, n.cluster]));
      window.graph.came({
        days: clusters.length,
        nodes: nodes.map(n => [n.id, things ?? n.cluster]),
        edges: edges.map(e => ties ?? Math.max(of.get(e.source) ?? 0, of.get(e.target) ?? 0)),
      });
      return clusters.length;
    },
    [srv.headers, things, ties],
  );

const looksBack = (name, browser) =>
  alone(browser, name, 'reduce', async (page, rests, picture) => {
    const at = async day => (await page.evaluate(day => window.graph.moment(day), day), picture());
    const whole = await picture();
    const days = await tellDays(page);
    must(days >= 3, `${days} groups`);
    must((await apart(whole, await picture())) < 0.5, 'only told of the days, it looks otherwise');
    const none = await at(0),
      first = await at(1),
      last = await at(days);
    const [begun, more, all] = [await apart(none, first), await apart(first, last), await apart(none, last)];
    must(begun > 0.1, `on its first day nothing came: ${begun}`);
    must(more > 0.1, `nothing came after the first day: ${more}`);
    must(all > begun, `no more came than on the first day: ${all}, ${begun}`);
    const again = await apart(whole, await at(null));
    must(again < 0.5, `afterwards it is not as it was: ${again}`);
  });

try {
  srv = await startRealServer();
  for (const [i, title] of ['The Northern Soundings', 'Harbour Datums', 'Notes on Fog'].entries())
    await importEpubApi(srv.baseUrl, createSampleEpub({ title, author: `Pilot ${i}`, year: `${1890 + i}` }), `${i}.epub`);
  browsers = await Promise.all([launchBrowser(), launchBrowser()]);
  const [browser] = browsers;
  desk = await (await browser.newContext()).newPage();
  await inTwoBrowsers(browsers, ['celestial', 'cloisonne', 'murmuration', 'pixelfield', 'planet'], (name, browser) =>
    runner.check(`${name}: what had come by a day, and all of it again afterwards`, () => looksBack(name, browser)));
  await runner.check('celestial: a tie is not drawn before its own day, though both its ends are there', () =>
    alone(browser, 'celestial', 'reduce', async (page, rests, picture) => {
      const at = async (ties, day) => (await tellDays(page, 0, ties), await page.evaluate(d => window.graph.moment(d), day), picture());
      const [tied, not, later] = [await at(0, 1), await at(2, 1), await at(2, 3)];
      const [without, come] = [await apart(tied, not), await apart(not, later)];
      must(without > 0.01, `the ties of a later day are drawn: ${without}`);
      must(come > 0.01, `they never come: ${come}`);
    }),
  );
  await runner.check('cloisonne: nothing is written on a pane before its glass is in', () =>
    alone(browser, 'cloisonne', 'reduce', async (page, rests) => {
      await page.evaluate(() => [1, 2, 3, 4].forEach(() => window.postMessage({ type: 'graph.control', op: 'nearer' }, location.origin)));
      const written = () => page.locator('.ins.on').count();
      await page.waitForFunction(() => document.querySelector('.ins.on'));
      await tellDays(page);
      await page.evaluate(() => window.graph.moment(0));
      await page.waitForTimeout(300);
      await rests();
      must((await written()) === 0, `${await written()} are`);
      await page.evaluate(() => window.graph.moment(null));
      await page.waitForFunction(() => document.querySelector('.ins.on'));
    }),
  );
  await runner.check('murmuration: it comes to rest on a day before the last flock has come', () =>
    alone(browser, 'murmuration', 'no-preference', async (page, rests) => {
      await tellDays(page);
      await page.evaluate(() => window.graph.moment(1));
      await page.waitForTimeout(300);
      await rests();
    }),
  );
} finally {
  for (const browser of browsers) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);

#!/usr/bin/env node
// UI test: each of the five graphs looks back (ui/graphs/came.js). On an early day only what had come by then is drawn,
// later there is more, and when nobody looks back any more the graph is exactly as it was.
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const SIZE = { width: 420, height: 280 };
const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null,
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

async function looksBack(name) {
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await authenticateContext(context, srv);
  const page = await context.newPage(),
    errors = [];
  page.setDefaultTimeout(+process.env.WAIT || 90000);
  page.on('pageerror', e => errors.push(e.message));page.on('console', m => process.env.SHOW && console.log(m.text().slice(0, 300)));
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
    const at = async day => (await page.evaluate(day => window.graph.moment(day), day), picture());
    const whole = await picture();
    // Each book came on a day of its own, with all that is in it.
    const days = await page.evaluate(async headers => {
      const { nodes, edges, clusters } = await (await fetch('/api/graph/timeline', { headers })).json(),
        of = new Map(nodes.map(n => [n.id, n.cluster]));
      window.graph.came({
        days: clusters.length,
        nodes: nodes.map(n => [n.id, n.cluster]),
        edges: edges.map(e => Math.max(of.get(e.source) ?? 0, of.get(e.target) ?? 0)),
      });
      return clusters.length;
    }, srv.headers);
    must(days >= 3, `${days} groups`);
    must((await apart(whole, await picture())) < 0.5, 'only told of the days, it looks otherwise');
    const none = await at(0),
      first = await at(1),
      last = await at(days);
    const [begun, more, all] = [await apart(none, first), await apart(first, last), await apart(none, last)];
    if (process.env.SHOW) console.log(name, { begun, more, all, whole: await apart(last, whole) });
    must(begun > 0.1, `on its first day nothing came: ${begun}`);
    must(more > 0.1, `nothing came after the first day: ${more}`);
    must(all > begun, `no more came than on the first day: ${all}, ${begun}`);
    const again = await apart(whole, await at(null));
    must(again < 0.5, `afterwards it is not as it was: ${again}`);
    must(!errors.length, errors.join(' | '));
  } finally {
    await context.close();
  }
}

try {
  srv = await startRealServer();
  for (const [i, title] of ['The Northern Soundings', 'Harbour Datums', 'Notes on Fog'].entries())
    await importEpubApi(srv.baseUrl, createSampleEpub({ title, author: `Pilot ${i}`, year: `${1890 + i}` }), `${i}.epub`);
  browser = await launchBrowser();
  desk = await (await browser.newContext()).newPage();
  for (const name of process.env.ONLY ? [process.env.ONLY] : ['celestial', 'cloisonne', 'murmuration', 'pixelfield', 'planet'])
    await runner.check(`${name}: what had come by a day, and all of it again afterwards`, () => looksBack(name));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);

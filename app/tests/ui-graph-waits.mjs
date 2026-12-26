#!/usr/bin/env node
// UI test: on a computer whose graphics card answers slowly, a graph hardly ever stands still for an answer while the camera
// travels. Murmuration asks where its birds are, the Planet how light the ground is under a name; neither is worth a picture
// that comes late. The clock is the test's own, and every such question takes 25 ms.
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi } from './ui-harness.mjs';

const SIZE = { width: 420, height: 280 };
const PICTURES = 60; // of 19 ms each: a good second of a journey
const MOST = { murmuration: 1, planet: 3 };
const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;

async function waits(name) {
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 2 });
  await authenticateContext(context, srv);
  const page = await context.newPage(),
    errors = [];
  page.setDefaultTimeout(60000);
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    const raf = requestAnimationFrame.bind(window);
    let seen = 0,
      clock = performance.now();
    [window.asked, window.every, window.pictures] = [0, 40, 0];
    window.requestAnimationFrame = f =>
      raf(t => {
        if (t !== seen) [seen, clock, window.pictures] = [t, clock + window.every, window.pictures + 1];
        f(clock);
      });
    for (const name of ['getBufferSubData', 'checkFramebufferStatus']) {
      const ask = WebGL2RenderingContext.prototype[name];
      WebGL2RenderingContext.prototype[name] = function (...a) {
        window.asked++;
        for (const from = performance.now(); performance.now() - from < 25; );
        return ask.apply(this, a);
      };
    }
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, options) {
      if (kind === 'webgl2') window.picture ||= this;
      return get.call(this, kind, options);
    };
    addEventListener('message', e => e.data?.type === 'graph.ready' && (window.isReady = true));
  });
  try {
    await page.goto(`${srv.baseUrl}/ui/graphs/${name}/index.html?embed=1&hosted=1&calm=0.2`, { waitUntil: 'commit' });
    await page.waitForFunction(() => window.isReady);
    const wide = () => page.evaluate(() => window.picture.width),
      all = await wide();
    // It has asked at least once: otherwise the names would stand anywhere.
    await page.waitForFunction(() => window.asked > 0);
    // A picture every 40 ms is too slow for the hand: it is drawn more coarsely.
    await page.mouse.move(210, 140);
    await page.mouse.down();
    for (let i = 0; i < 400 && (await wide()) > all / 1.5; i++) await page.mouse.move(210 + Math.sin(i / 5) * 60, 140 + Math.cos(i / 5) * 30);
    must((await wide()) <= all / 1.5, `while it travels it is ${await wide()} of ${all} wide`);
    const start = await page.evaluate(() => ((window.every = 19), (window.asked = 0), window.pictures));
    for (let i = 0; (await page.evaluate(() => window.pictures)) < start + PICTURES; i++) await page.mouse.move(210 + Math.sin(i / 9) * 60, 140 + Math.cos(i / 9) * 30);
    const asked = await page.evaluate(() => window.asked);
    console.log(`${name}: ${asked} times`);
    must(asked <= MOST[name], `while it travels the page waits ${asked} times for the graphics card`);
    // Once it rests, it asks again.
    // Counted from the moment the hand lets go: it may ask before anybody could say so from outside, and then not again.
    await page.evaluate(() => { for (const up of ['pointerup', 'mouseup']) addEventListener(up, () => (window.asked = 0), { capture: true, once: true }); });
    await page.mouse.up();
    await page.waitForFunction(() => window.asked > 0);
    must(!errors.length, errors.join(' | '));
  } finally {
    await context.close();
  }
}

try {
  srv = await startRealServer();
  for (const [title, author, year] of [
    ['The Northern Soundings', 'Clara Fenwick', '1894'],
    ['Harbour Datums', 'Arthur Venn', '1902'],
  ])
    await importEpubApi(srv.baseUrl, createSampleEpub({ title, author, year }), `${year}.epub`);
  browser = await launchBrowser();
  for (const name of Object.keys(MOST)) await runner.check(`${name}: hardly ever stands still for the graphics card while it travels`, () => waits(name));
} finally {
  await browser?.close();
  await srv?.stop();
}
process.exit(runner.finish() ? 1 : 0);

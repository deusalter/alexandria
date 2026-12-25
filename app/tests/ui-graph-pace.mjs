#!/usr/bin/env node
// UI test: on a computer that cannot draw all of a graph sixty times a second, the graph is drawn with fewer pixels while the
// camera travels, its names are not, and once it rests every pixel is there again (ui/graphs/pace.js). The clock is the
// test's own, so it does not matter how fast the computer that runs it is.
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi } from './ui-harness.mjs';

const SIZE = { width: 420, height: 280 };
// The points of the finest thing in a picture, with every point and at most while a slow computer moves:
// a tie of Murmuration, a figure of Uranographia (whose arcs have 18 points and at most 10).
const FINEST = { murmuration: [98, 34], celestial: [4704, 1176] };
const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;

async function paces(name, strong) {
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 2 });
  await authenticateContext(context, srv);
  const page = await context.newPage(),
    errors = [];
  page.setDefaultTimeout(60000);
  page.on('pageerror', e => errors.push(e.message));
  // Each picture takes as long as it has pixels: 40 ms for all of them on the weak computer.
  await page.addInitScript(
    ({ full }) => {
      const raf = requestAnimationFrame.bind(window),
        share = () => (window.whole ? window.picture.width / window.whole : 1);
      let seen = 0,
        sheets = 0,
        birds = 0,
        clock = performance.now();
      window.requestAnimationFrame = f =>
        raf(t => {
          if (t !== seen)
            [seen, clock, window.points, window.kinds, window.drawing, window.steps, sheets, window.birds, birds] = [
              t,
              clock + (window.every || Math.max(8, full * share() ** 2)),
              Math.max(...window.drawing),
              window.drawing,
              [0],
              sheets,
              0,
              birds,
              0,
            ];
          f(clock);
        });
      addEventListener('message', e => e.data?.type === 'graph.ready' && (window.isReady = true));
      // How many points one thing in the last picture has: a curve, a figure.
      window.drawing = [0];
      const curves = WebGL2RenderingContext.prototype.drawArraysInstanced;
      WebGL2RenderingContext.prototype.drawArraysInstanced = function (kind, first, points, many) {
        window.drawing.push(points);
        if (points === 4) birds = Math.max(birds, many);
        return curves.call(this, kind, first, points, many);
      };
      // And how many things that fill the whole picture: in Murmuration the sky, the light, and each step of the birds' flight.
      const sheet = WebGL2RenderingContext.prototype.drawArrays;
      WebGL2RenderingContext.prototype.drawArrays = function (...a) {
        sheets++;
        return sheet.apply(this, a);
      };
      // What stops the page until the graphics card answers: that takes a weak one 25 ms.
      window.asked = 0;
      for (const name of ['getBufferSubData', 'checkFramebufferStatus']) {
        const ask = WebGL2RenderingContext.prototype[name];
        WebGL2RenderingContext.prototype[name] = function (...a) {
          window.asked++;
          for (const from = performance.now(); full === 40 && performance.now() - from < 25; );
          return ask.apply(this, a);
        };
      }
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, options) {
        if (kind === 'webgl2') window.picture ||= this;
        return get.call(this, kind, options);
      };
    },
    { full: strong ? 8 : 40 },
  );
  try {
    await page.goto(`${srv.baseUrl}/ui/graphs/${name}/index.html?embed=1&hosted=1&calm=0.2`, { waitUntil: 'commit' });
    await page.waitForFunction(() => window.isReady);
    const wide = () => page.evaluate(() => window.picture.width);
    // Every pixel: two for each point of the window, or one on a Planet drawn without a graphics card.
    const all = await page.evaluate(() => (window.whole = window.picture.width));
    must(all === 840 || (all === 420 && name === 'planet'), `at first it is ${all} wide`);
    let least = all;
    await page.mouse.move(210, 140);
    const travel = async () => {
      await page.mouse.down();
      for (let i = 0; i < 400 && least > all / 1.5 && !(strong && i > 80); i++) {
        await page.mouse.move(210 + Math.sin(i / 5) * 60, 140 + Math.cos(i / 5) * 30);
        least = Math.min(least, await wide());
      }
    };
    if (name === 'murmuration') {
      await page.waitForFunction(() => window.points === 4); // all the birds fly: no tie is drawn
      const flock = await page.evaluate(() => window.birds);
      await travel();
      await page.mouse.move(214, 143); // one more picture of the journey
      const birds = await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(window.birds)))));
      must(strong ? birds === flock : birds > flock * 0.5 && birds < flock * 0.7, `while it travels ${birds} of ${flock} birds are drawn`);
      await page.mouse.up();
      await page.waitForFunction(flock => window.birds === flock && window.picture.width === window.whole, flock); // and all of them at rest
      least = all;
      for (let i = 0; i < 8; i++) await page.mouse.wheel(0, -240);
    }
    const [every, few] = FINEST[name] || [];
    if (every) await page.waitForFunction(every => window.points === every, every); // the birds have landed, and each tie has all its points
    await travel();
    if (every) {
      await page.mouse.move(214, 143); // one more picture of the journey
      const kinds = await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(window.kinds))))),
        points = Math.max(...kinds);
      must(strong ? points === every : points > 4 && points <= few, `while it travels it has ${points} points`);
      must(name !== 'celestial' || kinds.includes(strong ? 18 : 10), `while it travels its arcs have not the points they should: ${kinds}`);
    }
    if (name === 'murmuration' && !strong) {
      // A picture every 30 ms: one step of the birds' flight is enough for it, not four of 8 ms.
      let most = 0;
      await page.evaluate(() => (window.every = 30));
      for (let i = 0; i < 8; i++) {
        await page.mouse.move(210 + i * 5, 140 + i * 3);
        most = Math.max(most, await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(window.steps))))));
      }
      await page.evaluate(() => (window.every = 0));
      must(most > 1 && most <= 3, `while it travels ${most} things fill a picture: more than the sky, one step and the light`);
    }
    const waits = { murmuration: 1, planet: 4 }[name];
    if (waits && !strong) {
      // Three quarters of a second of a journey: where the birds are, and how light the ground is under a name, is not worth more waiting.
      await page.evaluate(() => ((window.every = 19), (window.asked = 0)));
      for (let i = 0; i < 20; i++) {
        await page.mouse.move(210 + i * 3, 140 + i * 2);
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      }
      const asked = await page.evaluate(() => ((window.every = 0), window.asked));
      must(asked <= waits, `while it travels the page waits ${asked} times for the graphics card`);
    }
    const names = await page.evaluate(() =>
      [...document.querySelectorAll('canvas')].filter(c => c !== window.picture && c.width >= 420).map(c => c.width),
    );
    await page.mouse.up();
    must(strong ? least === all : least <= all / 1.5, `while it travels it is ${least} wide`);
    must(
      names.every(w => w === 840),
      `what lies over it is ${names} wide`,
    );
    await page.waitForFunction(() => window.picture.width === window.whole);
    if (every) await page.waitForFunction(every => window.points === every, every); // and every point
    // A click is no journey: nothing is drawn more coarsely while the pointer is held where it is.
    await page.mouse.down();
    const held = await page.evaluate(
      () =>
        new Promise(done => {
          let n = 0,
            least = 1e9;
          const look = () => ((least = Math.min(least, window.picture.width)), ++n < 12 ? requestAnimationFrame(look) : done(least));
          look();
        }),
    );
    await page.mouse.up();
    must(held === all, `while the pointer is only held it is ${held} wide`);
    must(!errors.length, errors.join(' | '));
  } finally {
    await context.close();
  }
}

try {
  srv = await startRealServer();
  await importEpubApi(
    srv.baseUrl,
    createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }),
    'one.epub',
  );
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Harbour Datums', author: 'Arthur Venn', year: '1902' }), 'two.epub');
  browser = await launchBrowser();
  for (const name of ['celestial', 'cloisonne', 'murmuration', 'planet'])
    await runner.check(`${name}: fewer pixels while it travels, all of them at rest`, () => paces(name, false));
  for (const name of Object.keys(FINEST))
    await runner.check(`${name}: a strong computer draws every pixel and every point all the time`, () => paces(name, true));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);

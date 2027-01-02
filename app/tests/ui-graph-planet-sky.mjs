#!/usr/bin/env node
// UI test: the Planet's sky is painted after its ground, as far away as there is, so the graphics card works it out only
// where no ground stands before it (drawWorld in ui/graphs/planet/js/gl.js). It used to be painted over the whole window first.
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi } from './ui-harness.mjs';

const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;

async function sky() {
  const context = await browser.newContext({ viewport: { width: 420, height: 280 } });
  await authenticateContext(context, srv);
  const page = await context.newPage(),
    errors = [];
  page.setDefaultTimeout(60000);
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    // What the last whole picture was made of: the land from its triangles, the sky as one that covers everything, and how
    // much of each reached the picture.
    const GL = WebGL2RenderingContext.prototype,
      { drawElements, drawArrays, clear } = GL;
    let made = [];
    const note = function (gl, what) {
      made.push({ what, range: [...gl.getParameter(gl.DEPTH_RANGE)], tested: gl.isEnabled(gl.DEPTH_TEST) });
    };
    GL.clear = function (bits) {
      if (bits & this.DEPTH_BUFFER_BIT && !this.getParameter(this.FRAMEBUFFER_BINDING)) made = [];
      return clear.call(this, bits);
    };
    GL.drawElements = function (...a) {
      if (!this.getParameter(this.FRAMEBUFFER_BINDING)) note(this, 'land');
      return drawElements.apply(this, a);
    };
    GL.drawArrays = function (...a) {
      const seen = !this.getParameter(this.FRAMEBUFFER_BINDING);
      if (seen) note(this, 'sky');
      drawArrays.apply(this, a);
      if (!seen) return;
      const at = (x, y) => {
        const one = new Uint8Array(4);
        this.readPixels(Math.floor(this.drawingBufferWidth * x), Math.floor(this.drawingBufferHeight * y), 1, 1, this.RGBA, this.UNSIGNED_BYTE, one);
        return [...one.slice(0, 3)];
      };
      window.picture = { made, corner: at(0.02, 0.97), middle: at(0.5, 0.5) };
    };
    addEventListener('message', e => e.data?.type === 'graph.ready' && (window.isReady = true));
  });
  try {
    await page.goto(`${srv.baseUrl}/ui/graphs/planet/index.html?embed=1&hosted=1&calm=0.2`, { waitUntil: 'commit' });
    await page.waitForFunction(() => window.isReady && window.picture);
    const { made, corner, middle } = await page.evaluate(() => window.picture),
      land = made.filter(({ what }) => what === 'land'),
      last = made.at(-1);
    console.log(JSON.stringify({ made, corner, middle }));
    must(land.length && made.filter(({ what }) => what === 'sky').length === 1, `a picture is made of ${JSON.stringify(made)}`);
    must(last.what === 'sky' && last.tested && last.range.every(z => z === 1), `the sky is not painted behind the ground that is there: ${JSON.stringify(made)}`);
    must(land.every(({ range }) => range[0] === 0 && range[1] === 1), `the ground is drawn at another depth: ${JSON.stringify(land)}`);
    must(Math.max(...middle.map((v, i) => Math.abs(v - corner[i]))) > 12, `no ground stands before the sky: ${JSON.stringify({ corner, middle })}`);
    must(!errors.length, errors.join(' | '));
  } finally {
    await context.close();
  }
}

async function shadedHemisphere() {
  for (const [title, author, year] of [
    ['The Salt Ledger', 'Aldous Fen', '1888'],
    ['Winter Soundings', 'Harriet Oakhurst', '1902'],
    ['Estuary Charts', 'M. Bramwell', '1914'],
    ['Pilotage Notes', 'E. Corbyn', '1921'],
    ['Breakwater Almanac', 'R. Hallow', '1934'],
  ]) {
    await importEpubApi(
      srv.baseUrl,
      createSampleEpub({
        title,
        author,
        year,
        chapters: Array.from({ length: 6 }, (_, i) => ({
          title: `Chapter ${i + 1}`,
          body: [`Passage ${i + 1} from ${title} on tide lines, soundings, granite walls and lantern bearings.`],
        })),
      }),
      `${title.toLowerCase().replace(/\s+/g, '-')}.epub`,
    );
  }
  const context = await browser.newContext({ viewport: { width: 640, height: 480 }, reducedMotion: 'reduce' });
  await authenticateContext(context, srv);
  const page = await context.newPage(),
    errors = [];
  page.setDefaultTimeout(60000);
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.addInitScript(() => addEventListener('message', e => e.data?.type === 'graph.ready' && (window.isReady = true)));
    await page.goto(`${srv.baseUrl}/ui/graphs/planet/index.html?embed=1&hosted=1&calm=0.2`, { waitUntil: 'commit' });
    await page.waitForFunction(() => window.isReady && window.__planet && window.graph?.resting?.());
    await page.addStyleTag({ content: '#labels, #hud, #legend, #col { visibility: hidden }' });
    const picture = (await page.screenshot()).toString('base64');
    const stats = await page.evaluate(async picture => {
      const { C, S } = window.__planet;
      const image = new Image();
      image.src = `data:image/png;base64,${picture}`;
      await image.decode();
      const ctx = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }).getContext('2d');
      ctx.drawImage(image, 0, 0);
      const { data } = ctx.getImageData(0, 0, image.width, image.height);
      const lum = (x, y) => {
        const k = (y * image.width + x) * 4;
        return 0.2126 * data[k] + 0.7152 * data[k + 1] + 0.0722 * data[k + 2];
      };
      const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      const seaR = C.radius(0) + 1e-6;
      const space = [], sunLand = [], darkLand = [], darkSea = [];
      for (let y = 24; y < image.height - 24; y += 8) {
        for (let x = 24; x < image.width - 24; x += 8) {
          const d = C.toGround(x, y, true);
          const l = lum(x, y);
          if (!d) {
            if (x < 96 || x > image.width - 96) space.push(l);
            continue;
          }
          const sun = dot(d, S.sun);
          const isLand = C.groundR(d) > seaR;
          if (isLand && sun > 0.35) sunLand.push(l);
          else if (isLand && sun < -0.10) darkLand.push(l);
          else if (!isLand && sun < -0.15) darkSea.push(l);
        }
      }
      const mean = a => (a.length ? a.reduce((p, q) => p + q, 0) / a.length : 0);
      return {
        n: { space: space.length, sunLand: sunLand.length, darkLand: darkLand.length, darkSea: darkSea.length },
        space: mean(space),
        sunLand: mean(sunLand),
        darkLand: mean(darkLand),
        darkSea: mean(darkSea),
      };
    }, picture);
    console.log(JSON.stringify(stats));
    must(stats.n.sunLand >= 8 && stats.n.darkLand >= 8 && stats.n.darkSea >= 8, `too few hemisphere samples: ${JSON.stringify(stats.n)}`);
    must(stats.darkLand > stats.space + 22, `shaded land merges into space: ${JSON.stringify(stats)}`);
    must(stats.darkLand > stats.darkSea + 12, `shaded land does not separate from shaded sea: ${JSON.stringify(stats)}`);
    must(stats.sunLand > stats.darkLand * 1.25, `terminator contrast lost: ${JSON.stringify(stats)}`);
    must(!errors.length, errors.join(' | '));
  } finally {
    await context.close();
  }
}

try {
  srv = await startRealServer();
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }), 'one.epub');
  browser = await launchBrowser();
  await runner.check('the sky is painted where no ground stands before it', sky);
  await runner.check('the shaded hemisphere keeps its land readable above space', shadedHemisphere);
} finally {
  await browser?.close();
  await srv?.stop();
}
process.exit(runner.finish() ? 1 : 0);

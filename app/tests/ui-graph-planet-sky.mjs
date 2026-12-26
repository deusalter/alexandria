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

try {
  srv = await startRealServer();
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }), 'one.epub');
  browser = await launchBrowser();
  await runner.check('the sky is painted where no ground stands before it', sky);
} finally {
  await browser?.close();
  await srv?.stop();
}
process.exit(runner.finish() ? 1 : 0);

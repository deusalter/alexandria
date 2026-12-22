#!/usr/bin/env node
// UI test: Cloisonné and Planet draw their first pictures with a program that leaves out what only an arrangement
// needs. The whole program takes over later, or at once when something is arranged, and nobody can see the change.
import fs from 'node:fs';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const PATIENCE = process.env.CI ? 90000 : 40000;
const SIZE = { width: 300, height: 190 };
const GRAPHS = {
  cloisonne: { agent: 'codex', verb: 'light', target: { all: true }, params: { weather: 'rain' }, reason: 'Rain.' },
  planet: { agent: 'codex', verb: 'atmosphere', target: null, params: { kind: 'nocturne', over: 0.1 }, reason: 'Night.' },
};
const runner = createRunner();
let srv = null,
  browser = null;

try {
  srv = await startRealServer();
  const res = await fetch(`${srv.baseUrl}/api/import`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': 'one.epub' },
    body: createSampleEpub(),
  });
  if (!res.ok) throw new Error(`import failed: ${await res.text()}`);
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await authenticateContext(context, srv);

  const look = async (name, directive) => {
    const page = await context.newPage(),
      errors = [];
    page.setDefaultTimeout(PATIENCE);
    page.on('pageerror', e => errors.push(e.message));
    // How many programs there are says when the whole one is begun and when the first one is let go.
    // Record gone at the first WebGL draw and defer the 600 ms background pre-compile until after the first screenshot
    // so slow software-GL CI machines do not swap to the whole program before the first picture is captured.
    await page.addInitScript(() => {
      window.programs = { made: 0, gone: 0, firstDrawGone: null, holdBackground: true, deferred: [] };
      const { createProgram, deleteProgram, drawArrays, drawElements } = WebGL2RenderingContext.prototype;
      const markDraw = () => {
        if (programs.firstDrawGone === null) programs.firstDrawGone = programs.gone;
      };
      WebGL2RenderingContext.prototype.createProgram = function () {
        programs.made++;
        return createProgram.call(this);
      };
      WebGL2RenderingContext.prototype.deleteProgram = function (p) {
        programs.gone++;
        return deleteProgram.call(this, p);
      };
      WebGL2RenderingContext.prototype.drawArrays = function (...args) {
        markDraw();
        return drawArrays.apply(this, args);
      };
      WebGL2RenderingContext.prototype.drawElements = function (...args) {
        markDraw();
        return drawElements.apply(this, args);
      };
      const origSetTimeout = window.setTimeout.bind(window);
      let nextHeldId = 100000;
      window.setTimeout = function (fn, ms, ...args) {
        if (programs.holdBackground && ms === 600 && typeof fn === 'function') {
          programs.deferred.push(() => origSetTimeout(fn, 0, ...args));
          return ++nextHeldId;
        }
        return origSetTimeout(fn, ms, ...args);
      };
    });
    const quiet = () => page.waitForFunction(() => window.graph?.resting?.(), null, { polling: 100 });
    const differ = async (a, b) =>
      page.evaluate(
        async pictures => {
          const [p, q] = await Promise.all(
            pictures.map(async data => {
              const image = new Image();
              image.src = 'data:image/png;base64,' + data;
              await image.decode();
              const g = new OffscreenCanvas(image.width, image.height).getContext('2d');
              g.drawImage(image, 0, 0);
              return g.getImageData(0, 0, image.width, image.height).data;
            }),
          );
          return p.reduce((most, v, i) => Math.max(most, Math.abs(v - q[i])), 0);
        },
        [a.toString('base64'), b.toString('base64')],
      );
    await page.goto(`${srv.baseUrl}/ui/graphs/${name}/index.html?embed=1&hosted=1&intro=0&hour=11`);
    await page.addStyleTag({ content: 'body * { visibility: hidden } body #gl { visibility: visible }' }); // the drawing without its names
    await quiet();
    const first = await page.screenshot();
    const firstStats = await page.evaluate(() => {
      programs.holdBackground = false;
      const stats = { firstDrawGone: programs.firstDrawGone, gone: programs.gone };
      while (programs.deferred.length) programs.deferred.shift()();
      return stats;
    });
    if (firstStats.firstDrawGone !== 0 || firstStats.gone !== 0) {
      throw new Error(`the first picture was drawn with the whole program (firstDrawGone=${firstStats.firstDrawGone}, gone=${firstStats.gone})`);
    }

    await page.evaluate(d => window.graph.direct([d]), directive);
    await page.waitForFunction(() => programs.gone === 1);
    await quiet();
    const arranged = await page.screenshot();
    if ((await differ(first, arranged)) < 20) throw new Error('nothing was arranged');

    await page.evaluate(() => window.graph.stepBack());
    await page.waitForTimeout(200);
    await quiet();
    const again = await page.screenshot(),
      most = await differ(first, again);
    if (process.env.SHOT) [first, arranged, again].forEach((p, i) => fs.writeFileSync(`${process.env.SHOT}/${name}-${i}.png`, p));
    if (most > 3) throw new Error(`the two programs do not draw the same: ${most} of 255 apart`);
    if (errors.length) throw new Error(errors.join(' | '));
    await page.close();
  };
  for (const [name, directive] of Object.entries(GRAPHS))
    await runner.check(`${name}: both programs draw the same picture`, () => look(name, directive));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);

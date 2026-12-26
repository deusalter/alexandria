#!/usr/bin/env node
// UI test: the pictures drawn of your graph (ui/js/mind/pictures.js) are let go of once your archive has changed and you
// have left them. Until then each stays, also the one you take along to the graph. The graphs and the server are real.
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi } from './ui-harness.mjs';

const runner = createRunner(),
  errors = [];
let srv = null,
  browser = null;
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};

try {
  srv = await startRealServer();
  await importEpubApi(srv.baseUrl, createSampleEpub(), 'one.epub');
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 900, height: 560 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(60000);
  page.on('pageerror', e => errors.push(e.message));
  // The addresses that hold a picture now.
  await page.addInitScript(() => {
    const make = URL.createObjectURL.bind(URL),
      end = URL.revokeObjectURL.bind(URL);
    window.holds = new Set();
    URL.createObjectURL = what => (window.holds.add(make(what)), [...window.holds].at(-1));
    URL.revokeObjectURL = at => (window.holds.delete(at), end(at));
  });
  const place = async (hash, there) => {
    await page.evaluate(h => (location.hash = h), hash);
    await page.waitForSelector(there);
  };
  const changes = () => page.evaluate(async () => (await import('/ui/js/bus.js')).emit('archive:changed', { changes: [] }));
  const here = '.sh[data-here]:not(.sh-blank) .sh-pic[src^="blob:"]';
  const drawn = async () => {
    await page.waitForFunction(sel => document.querySelector(sel)?.naturalWidth > 0, here);
    return page.evaluate(sel => document.querySelector(sel).src, here);
  };
  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#graph/pictures`);
  await page.waitForSelector('.pictures[data-ready]');
  const first = await drawn();

  await runner.check('a picture you look at stays when something changes', async () => {
    await changes();
    const wide = await page.evaluate(async at => {
      const again = Object.assign(new Image(), { src: at });
      await again.decode().catch(() => {});
      return window.holds.has(at) && again.naturalWidth;
    }, first);
    must(wide === 1600, `it is ${wide} wide`);
  });

  await runner.check('once you have left, it is let go of', async () => {
    await place('#library', '.page.library');
    await page.waitForFunction(at => !window.holds.has(at), first);
  });

  await runner.check('those of your things as they are now are there when you come back, and are not drawn again', async () => {
    await place('#graph/pictures', '.pictures[data-ready]');
    const second = await drawn();
    must(second !== first, 'it is the old one');
    await place('#library', '.page.library');
    await place('#graph/pictures', '.pictures[data-ready]');
    must((await drawn()) === second, 'it was drawn a second time');
  });

  await runner.check('the picture you put on is seen until the graph is there, though something changed', async () => {
    const was = await drawn();
    await page.waitForTimeout(760); // a key soon after another is taken for typing
    await page.keyboard.press('ArrowRight'); // the one before you is on already
    await page.waitForFunction(at => document.querySelector('.sh[data-here] .sh-pic')?.src !== at, was);
    await drawn();
    await changes();
    await page.click('.sh[data-here] >> text=Wear');
    await page.waitForFunction(() => {
      const pic = document.querySelector('.graph-veil .gv-pic');
      return pic?.complete && pic.naturalWidth > 0;
    });
  });
  must(!errors.length, errors.join(' | '));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);

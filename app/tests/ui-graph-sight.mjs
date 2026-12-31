#!/usr/bin/env node
// UI test: while a graph is being drawn something of it is there already (ui/js/mind/first-sight.js). The first time it is
// your books in pencil, afterwards the picture of how it opened the last time. The graph's own page is held back here, so
// what is seen does not come from it, however fast this computer is.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const ONLY = process.argv[2]; // 'pencil': what needs no graph to be drawn
let srv = null,
  browser = null;

/** The app at the Graph, whose page does not come before let(). */
async function open(graph, { light = 'day', held = true } = {}) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 640 } });
  await authenticateContext(context, srv);
  const page = await context.newPage(),
    errors = [];
  page.setDefaultTimeout(60000);
  page.on('pageerror', e => errors.push(e.message));
  let letIt = () => {};
  const wait = held ? new Promise(done => (letIt = done)) : null;
  let there = null; // whether something was to be seen when the graph's page was asked for
  await page.route(/\/graphs\/\w+\/index\.html/, async route => {
    there ??= page.evaluate(() => !!document.querySelector('.gv-sketch, .gv-pic')).catch(() => false);
    await wait;
    route.continue().catch(() => {});
  });
  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=${light}`);
  await page.evaluate(async g => {
    (await import('/ui/js/store.js')).store.set('graph.of.mordant', g);
    (await import('/ui/js/router.js')).go('#graph');
  }, graph);
  return { page, errors, let: letIt, first: async () => (await until(() => there), there), close: () => (letIt(), context.close()) };
}
const until = async is => {
  for (let i = 0; i < 300 && !is(); i++) await new Promise(done => setTimeout(done, 50));
};
const kept = (graph, light = 'day') => path.join(srv.archiveDir, '.alexandria', 'graph', `${graph}-${light}.jpg`);
const seen = page => page.evaluate(() => ({ state: document.getElementById('graph-host').dataset.state, name: document.querySelector('.gv-name').textContent, books: [...document.querySelectorAll('.gv-sketch g[data-id] text')].map(t => [...t.children].map(l => l.textContent).join(' ')), picture: !!document.querySelector('.gv-pic') }));

try {
  srv = await startRealServer();
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Harbour Datums', author: 'Arthur Venn', year: '1902' }), 'one.epub');
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'A Treatise on Tidal Slack', author: 'Ada Wren', year: '1911' }), 'two.epub');
  browser = await launchBrowser();

  await runner.check('the first time each graph has your books in pencil, and not its name', async () => {
    for (const graph of ['celestial', 'cloisonne', 'murmuration', 'pixelfield', 'planet']) {
      const o = await open(graph);
      await o.page.waitForSelector('.gv-sketch g[data-id] text');
      const now = await seen(o.page);
      must(now.state === 'loading' && !now.name && !now.picture, `${graph}: ${JSON.stringify(now)}`);
      must(now.books.toSorted().join('|') === 'A Treatise on Tidal Slack|Harbour Datums', `${graph}: it has ${now.books.join('|')}`);
      const apart = await o.page.evaluate(() => {
        const at = [...document.querySelectorAll('.gv-sketch g[data-id]')].map(g => g.getBoundingClientRect()), veil = document.querySelector('.graph-veil').getBoundingClientRect();
        const inside = at.every(r => r.left >= veil.left && r.right <= veil.right && r.top >= veil.top && r.bottom <= veil.bottom), [a, b] = at;
        return inside && (a.right < b.left || b.right < a.left || a.bottom < b.top || b.bottom < a.top);
      });
      must(apart, `${graph}: the two lie on each other, or outside`);
      must(await o.first(), `${graph}: its own page, which keeps the window busy, came before the pencil`);
      must(!o.errors.length, o.errors.join('; '));
      await o.close();
    }
  });
  await runner.check('they are all there at once, and nothing moves', async () => {
    const o = await open('celestial');
    await o.page.waitForSelector('.gv-sketch');
    must((await o.page.evaluate(() => document.querySelector('.gv-sketch').getAnimations({ subtree: true }).length)) === 0, 'something moves');
    await o.close();
  });
  await runner.check('the pencil sketch leaves before the painted graph fades in, never two graphs at once', async () => {
    const o = await open('cloisonne');
    await o.page.waitForSelector('.gv-sketch');
    await o.page.evaluate(() => {
      window.__overlaps = [];
      const start = performance.now();
      const tick = () => {
        const host = document.getElementById('graph-host');
        const veil = host?.querySelector('.graph-veil');
        const frame = host?.querySelector('.graph-frame');
        if (veil && frame && !host.querySelector('.gv-pic')) {
          const vo = parseFloat(getComputedStyle(veil).opacity);
          const fo = parseFloat(getComputedStyle(frame).opacity);
          if (Math.min(vo, fo) > 0.001) window.__overlaps.push({ vo, fo, state: host.dataset.state });
        }
        if (performance.now() - start < 5000) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    o.let();
    await o.page.waitForSelector('#graph-host[data-state=ready]');
    const timing = await o.page.evaluate(() => {
      const host = document.getElementById('graph-host');
      const veil = host.querySelector('.graph-veil');
      const frame = host.querySelector('.graph-frame');
      const ms = (s) => { const n = parseFloat(s) || 0; return /ms$/i.test(s) ? n : n * 1000; };
      return {
        veilDur: ms(getComputedStyle(veil).transitionDuration),
        veilDelay: ms(getComputedStyle(veil).transitionDelay),
        frameDelay: ms(getComputedStyle(frame).transitionDelay),
      };
    });
    must(timing.veilDur + timing.veilDelay <= timing.frameDelay, `sketch fade (${timing.veilDur}+${timing.veilDelay}ms) overlaps frame delay (${timing.frameDelay}ms)`);
    await o.page.waitForTimeout(450);
    const overlaps = await o.page.evaluate(() => window.__overlaps);
    must(overlaps.length === 0, `two graphs visible simultaneously: ${JSON.stringify(overlaps.slice(0, 3))}`);
    await o.close();
  });
  await runner.check('the server keeps a picture for each graph by day and by night, and nothing else', async () => {
    const o = await open('planet');
    const said = await o.page.evaluate(async () => {
      const send = async (ask, body) => (await fetch('/api/graph/sight?' + ask, { method: 'POST', body, headers: { 'Content-Type': 'image/jpeg' } })).status;
      const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
      return [await send('graph=planet&light=night', jpeg), await send('graph=planet&light=night', new Uint8Array(20)), await send('graph=../planet&light=night', jpeg), await send('graph=planet&light=dusk', jpeg), (await fetch('/api/graph/sight?graph=planet&light=day')).status, new Uint8Array(await (await fetch('/api/graph/sight?graph=planet&light=night')).arrayBuffer()).length];
    });
    must(said.join() === '201,415,400,400,204,8', said.join());
    must(fs.readdirSync(path.dirname(kept('planet'))).join() === 'planet-night.jpg', 'there is something else');
    await o.close();
  });

  if (ONLY !== 'pencil')
    await runner.check('once drawn, its picture is kept, and stands there the next time; a page that you have touched is not', async () => {
      const once = await open('cloisonne', { held: false });
      await once.page.waitForSelector('#graph-host[data-state=ready]');
      const box = await once.page.locator('#graph-host').boundingBox();
      await once.page.mouse.move(box.x + 300, box.y + 200);
      await once.page.mouse.wheel(0, -300);
      await once.page.waitForTimeout(3000);
      must(!fs.existsSync(kept('cloisonne')), 'it was kept as you had moved it');
      await once.close();
      const o = await open('cloisonne', { held: false });
      await o.page.waitForSelector('#graph-host[data-state=ready]');
      for (let i = 0; i < 300 && !fs.existsSync(kept('cloisonne')); i++) await o.page.waitForTimeout(200);
      must(fs.existsSync(kept('cloisonne')), 'it was not kept');
      must(!o.errors.length, o.errors.join('; '));
      await o.close();
      const again = await open('cloisonne');
      await again.page.waitForSelector('.gv-pic');
      const now = await seen(again.page),
        wide = await again.page.evaluate(() => document.querySelector('.gv-pic').decode().then(() => document.querySelector('.gv-pic').naturalWidth));
      must(now.state === 'loading' && !now.name && !now.books.length && wide === 1000, `${JSON.stringify(now)} ${wide}`);
      again.let();
      await again.page.waitForSelector('#graph-host[data-state=ready]');
      must(!again.errors.length, again.errors.join('; '));
      await again.close();
    });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);

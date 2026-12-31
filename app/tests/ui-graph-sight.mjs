#!/usr/bin/env node
// UI test: while a graph is being drawn something of it is there already (ui/js/mind/first-sight.js). The first time it is
// your books in pencil, afterwards the picture of how it opened the last time — only when taken in the same theme, light,
// drawing version, and window shape. Never another theme's picture, not for a frame.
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
async function open(graph, { theme = 'mordant', light = 'day', held = true, viewport = { width: 1000, height: 640 }, reducedMotion = 'no-preference' } = {}) {
  const context = await browser.newContext({ viewport, reducedMotion });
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
  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}`);
  await page.evaluate(
    async ({ g, th }) => {
      (await import('/ui/js/store.js')).store.set('graph.of.' + th, g);
      (await import('/ui/js/router.js')).go('#graph');
    },
    { g: graph, th: theme },
  );
  return { page, errors, let: letIt, first: async () => (await until(() => there), there), close: () => (letIt(), context.close()) };
}
const until = async is => {
  for (let i = 0; i < 300 && !is(); i++) await new Promise(done => setTimeout(done, 50));
};
const sightDir = () => path.join(srv.archiveDir, '.alexandria', 'graph');
const kept = (graph, theme = 'mordant', light = 'day', v = 2) => path.join(sightDir(), `${graph}-${theme}-${light}-v${v}.jpg`);
const seen = page =>
  page.evaluate(() => ({
    state: document.getElementById('graph-host').dataset.state,
    name: document.querySelector('.gv-name').textContent,
    books: [...document.querySelectorAll('.gv-sketch g[data-id] text')].map(t => [...t.children].map(l => l.textContent).join(' ')),
    picture: !!document.querySelector('.gv-pic'),
    ground: getComputedStyle(document.getElementById('graph-host')).backgroundColor,
    bodyGround: getComputedStyle(document.body).backgroundColor,
  }));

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
        const at = [...document.querySelectorAll('.gv-sketch g[data-id]')].map(g => g.getBoundingClientRect()),
          veil = document.querySelector('.graph-veil').getBoundingClientRect();
        const inside = at.every(r => r.left >= veil.left && r.right <= veil.right && r.top >= veil.top && r.bottom <= veil.bottom),
          [a, b] = at;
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
      const ms = s => {
        const n = parseFloat(s) || 0;
        return /ms$/i.test(s) ? n : n * 1000;
      };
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
  await runner.check('the server keys pictures by graph, theme, light, and version, validates theme names, drops legacy names, and caps cache size', async () => {
    // Seed a legacy unversioned file to prove it is never read and gets pruned on write
    fs.mkdirSync(sightDir(), { recursive: true });
    fs.writeFileSync(path.join(sightDir(), 'planet-night.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9, 9]));
    const o = await open('planet');
    const said = await o.page.evaluate(async () => {
      const send = async (ask, body) => (await fetch('/api/graph/sight?' + ask, { method: 'POST', body, headers: { 'Content-Type': 'image/jpeg' } })).status;
      const get = async ask => (await fetch('/api/graph/sight?' + ask)).status;
      const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
      return {
        legacyIgnored: await get('graph=planet&theme=mordant&light=night&v=2'),
        saved: await send('graph=planet&theme=mordant&light=night&v=2', jpeg),
        badMime: await send('graph=planet&theme=mordant&light=night&v=2', new Uint8Array(20)),
        badGraph: await send('graph=../planet&theme=mordant&light=night&v=2', jpeg),
        badTheme: await send('graph=planet&theme=../mordant&light=night&v=2', jpeg),
        unknownTheme: await send('graph=planet&theme=no-such-theme&light=night&v=2', jpeg),
        missingTheme: await send('graph=planet&light=night&v=2', jpeg),
        badLight: await send('graph=planet&theme=mordant&light=dusk&v=2', jpeg),
        oldVerGet: await get('graph=planet&theme=mordant&light=night&v=1'),
        otherTheme: await get('graph=planet&theme=proof&light=night&v=2'),
        otherLight: await get('graph=planet&theme=mordant&light=day&v=2'),
        sameLen: new Uint8Array(await (await fetch('/api/graph/sight?graph=planet&theme=mordant&light=night&v=2')).arrayBuffer()).length,
      };
    });
    must(
      said.legacyIgnored === 204 &&
        said.saved === 201 &&
        said.badMime === 415 &&
        said.badGraph === 400 &&
        said.badTheme === 400 &&
        said.unknownTheme === 400 &&
        said.missingTheme === 400 &&
        said.badLight === 400 &&
        said.oldVerGet === 204 &&
        said.otherTheme === 204 &&
        said.otherLight === 204 &&
        said.sameLen === 8,
      JSON.stringify(said),
    );
    must(fs.readdirSync(sightDir()).join() === 'planet-mordant-night-v2.jpg', `unexpected files: ${fs.readdirSync(sightDir()).join()}`);

    // Posting 6 themes for planet prunes the cache to at most 4 files per graph
    await o.page.evaluate(async () => {
      const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
      for (const th of ['proof', 'habitus', 'engine', 'legenda', 'glossa']) {
        await fetch(`/api/graph/sight?graph=planet&theme=${th}&light=night&v=2`, { method: 'POST', body: jpeg, headers: { 'Content-Type': 'image/jpeg' } });
      }
    });
    const planetFiles = fs.readdirSync(sightDir()).filter(f => f.startsWith('planet-'));
    must(planetFiles.length <= 4, `cache should stay small (<=4 per graph), got ${planetFiles.length}: ${planetFiles.join(', ')}`);
    await o.close();
  });

  if (ONLY !== 'pencil')
    await runner.check('kept in theme A, theme B shows B ground with no <img> of A, returning to A shows its picture, and mismatched shape falls back to pencil', async () => {
      // Touching before rest prevents keeping
      const once = await open('cloisonne', { theme: 'mordant', light: 'day', held: false });
      await once.page.waitForSelector('#graph-host[data-state=ready]');
      const box = await once.page.locator('#graph-host').boundingBox();
      await once.page.mouse.move(box.x + 300, box.y + 200);
      await once.page.mouse.wheel(0, -300);
      await once.page.waitForTimeout(3000);
      must(!fs.existsSync(kept('cloisonne', 'mordant', 'day')), 'it was kept as you had moved it');
      await once.close();

      // Untouched open in Theme A (mordant day) keeps its picture
      const o = await open('cloisonne', { theme: 'mordant', light: 'day', held: false });
      await o.page.waitForSelector('#graph-host[data-state=ready]');
      for (let i = 0; i < 300 && !fs.existsSync(kept('cloisonne', 'mordant', 'day')); i++) await o.page.waitForTimeout(200);
      must(fs.existsSync(kept('cloisonne', 'mordant', 'day')), 'it was not kept in theme A');
      must(!o.errors.length, o.errors.join('; '));
      await o.close();

      // Open in Theme B (proof night): first painted frame has B's ground and NO <img> of A; pencil sketch shows instead
      const themeB = await open('cloisonne', { theme: 'proof', light: 'night', held: true });
      await themeB.page.waitForSelector('.gv-sketch');
      const seenB = await seen(themeB.page);
      must(!seenB.picture, `Theme B showed an <img> from Theme A: ${JSON.stringify(seenB)}`);
      must(seenB.ground === seenB.bodyGround && seenB.ground === 'rgb(15, 16, 20)', `Theme B ground mismatch: ${JSON.stringify(seenB)}`);
      must(seenB.books.length === 2, `Theme B should show pencil sketch: ${JSON.stringify(seenB)}`);
      await themeB.close();

      // Go back to Theme A (mordant day) at matching shape: its own picture comes and cross-fades cleanly
      const again = await open('cloisonne', { theme: 'mordant', light: 'day', held: true });
      await again.page.waitForSelector('.gv-pic');
      const now = await seen(again.page),
        wide = await again.page.evaluate(() => document.querySelector('.gv-pic').decode().then(() => document.querySelector('.gv-pic').naturalWidth));
      must(now.state === 'loading' && !now.name && !now.books.length && wide === 1000, `${JSON.stringify(now)} ${wide}`);
      again.let();
      await again.page.waitForSelector('#graph-host[data-state=ready]');
      const fade = await again.page.evaluate(() => {
        const ms = s => {
          const n = parseFloat(s) || 0;
          return /ms$/i.test(s) ? n : n * 1000;
        };
        return {
          frameDur: ms(getComputedStyle(document.querySelector('#graph-host .graph-frame')).transitionDuration),
          veilDur: ms(getComputedStyle(document.querySelector('#graph-host .graph-veil')).transitionDuration),
        };
      });
      must(fade.frameDur > 0 && fade.veilDur > 0, `expected soft cross-fade with normal motion: ${JSON.stringify(fade)}`);
      must(!again.errors.length, again.errors.join('; '));
      await again.close();

      // Reduced motion: no cross-fade transition
      const calm = await open('cloisonne', { theme: 'mordant', light: 'day', held: true, reducedMotion: 'reduce' });
      await calm.page.waitForSelector('.gv-pic');
      calm.let();
      await calm.page.waitForSelector('#graph-host[data-state=ready]');
      const calmFade = await calm.page.evaluate(() => {
        const ms = s => {
          const n = parseFloat(s) || 0;
          return /ms$/i.test(s) ? n : n * 1000;
        };
        return {
          frameDur: ms(getComputedStyle(document.querySelector('#graph-host .graph-frame')).transitionDuration),
          veilDur: ms(getComputedStyle(document.querySelector('#graph-host .graph-veil')).transitionDuration),
        };
      });
      must(calmFade.frameDur === 0 && calmFade.veilDur === 0, `expected no cross-fade under reduced motion: ${JSON.stringify(calmFade)}`);
      await calm.close();

      // Very different window shape (narrow portrait 520x780 vs 1000x640 landscape): picture is not stretched/cropped, pencil shows instead
      const tall = await open('cloisonne', { theme: 'mordant', light: 'day', held: true, viewport: { width: 520, height: 780 } });
      await tall.page.waitForSelector('.gv-sketch');
      const seenTall = await seen(tall.page);
      must(!seenTall.picture && seenTall.books.length === 2, `mismatched window shape should show pencil sketch, not cropped picture: ${JSON.stringify(seenTall)}`);
      await tall.close();

      // Atlas too: kept in Mordant night -> Proof night has Proof ground and no Mordant <img> -> back to Mordant night brings its own picture
      const atlA = await open('atlas', { theme: 'mordant', light: 'night', held: false });
      await atlA.page.waitForSelector('#graph-host[data-state=ready][data-graph=atlas]');
      for (let i = 0; i < 300 && !fs.existsSync(kept('atlas', 'mordant', 'night')); i++) await atlA.page.waitForTimeout(200);
      must(fs.existsSync(kept('atlas', 'mordant', 'night')), 'Atlas picture was not kept in mordant night');
      await atlA.close();

      const atlB = await open('atlas', { theme: 'proof', light: 'night', held: true });
      await atlB.page.waitForSelector('.gv-sketch');
      const seenAtlB = await seen(atlB.page);
      must(!seenAtlB.picture && seenAtlB.ground === 'rgb(15, 16, 20)', `Atlas Proof night leaked Mordant picture or ground: ${JSON.stringify(seenAtlB)}`);
      await atlB.close();

      const atlBack = await open('atlas', { theme: 'mordant', light: 'night', held: true });
      await atlBack.page.waitForSelector('.gv-pic');
      const seenAtlBack = await seen(atlBack.page);
      must(seenAtlBack.picture && seenAtlBack.ground === 'rgb(16, 12, 10)', `Atlas Mordant night did not restore its own picture: ${JSON.stringify(seenAtlBack)}`);
      atlBack.let();
      await atlBack.page.waitForSelector('#graph-host[data-state=ready][data-graph=atlas]');
      await atlBack.close();
    });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);

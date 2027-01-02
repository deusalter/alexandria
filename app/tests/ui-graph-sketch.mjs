#!/usr/bin/env node
// UI test: each graph shows only its own pencil sketch (Planet alone has the globe; Atlas shows its lands
// at their real places, or empty ground when no layout is known yet); pressing a book or land on the sketch
// opens the same thing once the graph stands; Atlas names are readable from the first moment and settle within ~300 ms.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
  startRealServer,
} from './ui-harness.mjs';

const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};

let srv = null;
let browser = null;
const tmpArchive = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-graph-sketch-'));

async function openHeld(graph, { theme = 'mordant', light = 'day', holdIframe = true, delayAtlasData = false, viewport = { width: 1280, height: 800 } } = {}) {
  const context = await browser.newContext({ viewport });
  await authenticateContext(context, srv);
  const page = await context.newPage();
  const errors = [];
  page.setDefaultTimeout(60000);
  page.on('pageerror', e => errors.push(e.message));
  let releaseIframe = () => {};
  const waitIframe = holdIframe ? new Promise(done => { releaseIframe = done; }) : null;
  await page.route(/\/graphs\/\w+\/index\.html/, async route => {
    if (waitIframe) await waitIframe;
    await route.continue().catch(() => {});
  });
  let releaseData = () => {};
  if (delayAtlasData) {
    const waitData = new Promise(done => { releaseData = done; });
    await page.route(/\/api\/graph(\/places)?(\?|$)/, async route => {
      await waitData;
      await route.continue().catch(() => {});
    });
  }
  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}`);
  await page.evaluate(
    async ({ g, th }) => {
      (await import('/ui/js/store.js')).store.set('graph.of.' + th, g);
      (await import('/ui/js/router.js')).go('#graph');
    },
    { g: graph, th: theme },
  );
  return {
    page,
    errors,
    release: () => { releaseData(); releaseIframe(); },
    close: () => { releaseData(); releaseIframe(); return context.close(); },
  };
}

try {
  srv = await startRealServer({ archiveDir: tmpArchive, keepArchive: true });
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Harbour Datums', author: 'Arthur Venn', year: '1902' }), 'one.epub');
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Tidal Notes', author: 'Ada Wren', year: '1911' }), 'two.epub');

  for (const [folder, files] of [
    ['Harbours', ['Stone Pier', 'Sea Wall', 'Breakwater', 'Jetty Lights', 'Outer Buoy', 'Channel Marker']],
    ['Craft', ['Oak Pilings', 'Lime Mortar', 'Tarred Rope', 'Iron Bolts', 'Granite Blocks', 'Sounding Lead']],
    ['Weather', ['Winter Gale', 'North Swell', 'Sea Fog', 'Barometer', 'Spring Tide', 'Neap Tide']],
  ]) {
    const dir = path.join(tmpArchive, 'memory', 'notes', folder);
    fs.mkdirSync(dir, { recursive: true });
    for (const title of files) {
      fs.writeFileSync(path.join(dir, `${title}.md`), `# ${title}\n\nNotes on ${title} and [[Stone Pier]].\n`, 'utf8');
    }
  }
  for (const end = Date.now() + 30000; (await (await fetch(`${srv.baseUrl}/api/health`, { headers: srv.headers })).json()).indexing;) {
    must(Date.now() < end, 'archive still indexing');
    await new Promise(r => setTimeout(r, 100));
  }

  browser = await launchBrowser();

  await runner.check('the globe belongs to Planet alone; each graph shows its own sketch', async () => {
    for (const graph of ['planet', 'celestial', 'cloisonne', 'murmuration', 'pixelfield', 'atlas']) {
      const o = await openHeld(graph, { theme: 'mordant', light: 'day', holdIframe: true });
      await o.page.waitForSelector('.gv-sketch');
      const info = await o.page.evaluate(() => {
        const svg = document.querySelector('.gv-sketch');
        return {
          graph: svg?.getAttribute('data-graph'),
          ellipses: svg?.querySelectorAll('ellipse').length || 0,
          rects: svg?.querySelectorAll('rect').length || 0,
          lands: [...document.querySelectorAll('.gv-sketch g[data-land]')].map(g => ({
            id: g.getAttribute('data-land'),
            text: g.querySelector('text')?.textContent?.trim() || '',
          })),
          books: [...document.querySelectorAll('.gv-sketch g[data-id]')].map(g => g.getAttribute('data-id')),
        };
      });
      must(info.graph === graph, `${graph}: expected data-graph=${graph}, got ${info.graph}`);
      if (graph === 'planet') {
        must(info.ellipses >= 2, `planet sketch should draw globe meridians (ellipses), got ${info.ellipses}`);
      } else {
        must(info.ellipses === 0, `${graph} sketch must never draw Planet's globe, found ${info.ellipses} ellipses`);
      }
      if (graph === 'atlas') {
        must(info.books.length === 0 && info.lands.length >= 3, `atlas sketch should show lands, not book islands: ${JSON.stringify(info)}`);
        const names = info.lands.map(l => l.text);
        must(names.includes('Harbours') && names.includes('Craft') && names.includes('Weather'), `atlas sketch missing real land names: ${JSON.stringify(names)}`);
      } else {
        must(info.books.length === 2, `${graph} sketch should show the 2 books, got ${info.books.length}`);
      }
      must(!o.errors.length, o.errors.join('; '));
      await o.close();
    }
  });

  await runner.check('Atlas with no layout known yet shows only the empty ground', async () => {
    const o = await openHeld('atlas', { theme: 'proof', light: 'night', holdIframe: true, delayAtlasData: true });
    // Wait past the 180 ms preload race cap while graph data & places are held
    await o.page.waitForTimeout(320);
    const seen = await o.page.evaluate(() => ({
      state: document.getElementById('graph-host')?.dataset.state,
      hasSketch: Boolean(document.querySelector('.gv-sketch')),
      hasPic: Boolean(document.querySelector('.gv-pic')),
      name: document.querySelector('.gv-name')?.textContent?.trim() || '',
      ground: getComputedStyle(document.getElementById('graph-host')).backgroundColor,
      bodyGround: getComputedStyle(document.body).backgroundColor,
    }));
    must(
      seen.state === 'loading' && !seen.hasSketch && !seen.hasPic && !seen.name && seen.ground === seen.bodyGround,
      `expected empty ground only when no Atlas layout is known yet: ${JSON.stringify(seen)}`,
    );
    must(!o.errors.length, o.errors.join('; '));
    await o.close();
  });

  await runner.check('Atlas pencil lands match live Atlas places and names are readable immediately (<= 300 ms)', async () => {
    const o = await openHeld('atlas', { theme: 'mordant', light: 'day', holdIframe: true });
    await o.page.waitForSelector('.gv-sketch[data-graph=atlas] g[data-land]');
    const sketchCenters = await o.page.evaluate(() => {
      const hostRect = document.getElementById('graph-host').getBoundingClientRect();
      return Object.fromEntries(
        [...document.querySelectorAll('.gv-sketch g[data-land]')].map(g => {
          const r = g.querySelector('path')?.getBoundingClientRect() || g.getBoundingClientRect();
          return [g.getAttribute('data-land'), { x: r.left + r.width / 2 - hostRect.left, y: r.top + r.height / 2 - hostRect.top }];
        }),
      );
    });
    o.release();
    await o.page.waitForSelector('#graph-host[data-state=ready][data-graph=atlas]', { timeout: 25000 });
    const atReady = await o.page.evaluate(() => {
      const win = document.querySelector('#graph-host iframe')?.contentWindow;
      const a = win?.graph?.atlas;
      if (!a) return null;
      const shownLands = [...a.names.shownLands()];
      const topAlphas = a.lands.map((l, k) => (l.parent < 0 && l.name ? shownLands[k] : null)).filter(v => v !== null);
      const liveCenters = {};
      a.lands.forEach((l, k) => {
        if (l.parent < 0 && l.name) {
          const members = [];
          const walk = idx => { for (const i of a.lands[idx].own) members.push(i); a.lands[idx].kids.forEach(walk); };
          walk(k);
          let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
          for (const i of members) {
            const sx = a.X(i), sy = a.Y(i);
            if (sx < minX) minX = sx; if (sx > maxX) maxX = sx;
            if (sy < minY) minY = sy; if (sy > maxY) maxY = sy;
          }
          if (minX <= maxX) liveCenters[l.id] = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
        }
      });
      return { minAlphaAtReady: Math.min(...topAlphas), count: topAlphas.length, liveCenters };
    });
    must(atReady && atReady.count >= 3, `expected >= 3 top-level lands, got ${JSON.stringify(atReady)}`);
    must(atReady.minAlphaAtReady >= 0.8, `land names must be readable from the first moment (>= 0.8), got ${atReady.minAlphaAtReady}`);

    // Verify pencil sketch land centers align with live Atlas land centers (no big jump).
    for (const id of ['Harbours', 'Craft', 'Weather']) {
      const sc = sketchCenters[id], lc = atReady.liveCenters[id];
      must(sc && lc, `missing center for ${id}: sketch=${JSON.stringify(sc)} live=${JSON.stringify(lc)}`);
      const dist = Math.hypot(sc.x - lc.x, sc.y - lc.y);
      must(dist < 90, `Atlas sketch land "${id}" jumped by ${dist.toFixed(1)} px (sketch=${JSON.stringify(sc)}, live=${JSON.stringify(lc)})`);
    }

    // Within 320 ms of ready, all top-level land names must be at full opacity (1.0).
    await o.page.waitForTimeout(320);
    const after300 = await o.page.evaluate(() => {
      const a = document.querySelector('#graph-host iframe')?.contentWindow?.graph?.atlas;
      const shownLands = [...a.names.shownLands()];
      const topAlphas = a.lands.map((l, k) => (l.parent < 0 && l.name ? shownLands[k] : null)).filter(v => v !== null);
      return { minAlpha: Math.min(...topAlphas) };
    });
    must(after300.minAlpha >= 0.99, `expected all top-level land names at full opacity within ~300 ms, got ${after300.minAlpha}`);
    must(!o.errors.length, o.errors.join('; '));
    await o.close();
  });

  await runner.check('pressing a book on a pencil sketch opens that book once the graph stands', async () => {
    const o = await openHeld('planet', { theme: 'mordant', light: 'day', holdIframe: true });
    await o.page.waitForSelector('.gv-sketch[data-graph=planet] g[data-id]');
    const pickedId = await o.page.evaluate(() => {
      const hit = [...document.querySelectorAll('.gv-sketch g[data-id]')].find(g => /Harbour Datums/.test(g.textContent || ''));
      if (!hit) return null;
      hit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      return hit.getAttribute('data-id');
    });
    must(Boolean(pickedId), 'could not click Harbour Datums on Planet sketch');
    o.release();
    await o.page.waitForFunction(() => location.hash.startsWith('#reader/'), null, { timeout: 25000 });
    const openedHash = await o.page.evaluate(() => location.hash);
    must(openedHash.startsWith('#reader/'), `expected Reader to open, got ${openedHash}`);
    must(!o.errors.length, o.errors.join('; '));
    await o.close();
  });

  await runner.check('pressing a land on the Atlas pencil sketch frames that land once Atlas stands', async () => {
    const o = await openHeld('atlas', { theme: 'proof', light: 'night', holdIframe: true });
    await o.page.waitForSelector('.gv-sketch[data-graph=atlas] g[data-land="Harbours"]');
    await o.page.locator('.gv-sketch g[data-land="Harbours"]').click();
    o.release();
    await o.page.waitForSelector('#graph-host[data-state=ready][data-graph=atlas]', { timeout: 25000 });
    await o.page.waitForFunction(
      () => Boolean(document.querySelector('#graph-host iframe')?.contentWindow?.graph?.away?.()),
      null,
      { timeout: 10000 },
    );
    const crumbText = await o.page.evaluate(() => document.querySelector('#graph-host iframe')?.contentDocument?.getElementById('way')?.textContent || '');
    must(/Harbours/i.test(crumbText), `expected Atlas to frame Harbours after sketch press, breadcrumb: "${crumbText}"`);
    must(!o.errors.length, o.errors.join('; '));
    await o.close();
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(false);
  fs.rmSync(tmpArchive, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);

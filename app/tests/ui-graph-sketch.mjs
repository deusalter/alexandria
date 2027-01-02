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
  // Also create a nested subfolder inside Harbours (>= 5 notes so readLands gives it its own nested child land)
  const subDir = path.join(tmpArchive, 'memory', 'notes', 'Harbours', 'Soundings');
  fs.mkdirSync(subDir, { recursive: true });
  for (const title of ['Lead Line', 'Fathom Mark', 'Silt Bar', 'Shoal Edge', 'Channel Depth', 'Slack Water']) {
    fs.writeFileSync(path.join(subDir, `${title}.md`), `# ${title}\n\nNotes on ${title} and [[Stone Pier]].\n`, 'utf8');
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

  await runner.check('While notes are read the Atlas says how far, and news does not begin it anew', async () => {
    const o = await openHeld('atlas', { theme: 'proof', light: 'night', holdIframe: false, delayAtlasData: true });
    let asked = 0;
    o.page.on('request', r => { if (/\/api\/graph\?shape=atlas/.test(r.url()) && r.frame() !== o.page.mainFrame()) asked++; }); // the page itself asks once more after a kept picture
    await o.page.waitForSelector('.graph-frame', { state: 'attached' });
    const read = (done, total) => o.page.evaluate(async ([d, t]) => {
      const slot = document.getElementById('reading-files');
      slot.hidden = !t;
      slot.textContent = t ? d + ' of ' + t + ' notes' : '';
      (await import('/ui/js/bus.js')).emit('search:reading', { active: Boolean(t), counted: true, done: d, total: t });
    }, [done, total]);
    await read(12, 90);
    await o.page.waitForFunction(() => document.querySelector('.gv-name').textContent === '12 of 90 notes');
    await o.page.evaluate(() => { document.querySelector('.graph-frame').dataset.first = 'yes'; });
    asked = 0; // the first time is on its way
    for (let i = 0; i < 3; i++) {
      await o.page.evaluate(async () => (await import('/ui/js/bus.js')).emit('elsewhere', { changes: [{ kind: 'note-doc', id: 'x' }], own: false }));
      await o.page.waitForTimeout(500); // each is taken in after 350 ms of quiet
    }
    must(await o.page.evaluate(() => document.querySelectorAll('.graph-frame').length === 1 && document.querySelector('.graph-frame').dataset.first === 'yes'), 'the Atlas was begun anew while it was on its way');
    must(asked === 0, 'it was asked for ' + asked + ' more times');
    await read(0, 0);
    o.release();
    await o.page.waitForFunction(() => document.getElementById('graph-host').dataset.state === 'ready');
    await o.page.waitForFunction(() => getComputedStyle(document.querySelector('.graph-veil')).opacity === '0');
    for (const end = Date.now() + 9000; !asked && Date.now() < end;) await o.page.waitForTimeout(100);
    must(asked === 1, 'what came meanwhile is asked for once it stands, and once: ' + asked);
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
    must(after300.minAlpha >= 0.95, `expected all top-level land names at full opacity within ~300 ms, got ${after300.minAlpha}`);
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

  await runner.check('pressing a land on the Atlas pencil sketch frames that land once Atlas stands and follows it to rest when unsettled', async () => {
    // Delete any kept places and cached sight pictures so Atlas starts unsettled from its pencil sketch.
    fs.rmSync(path.join(tmpArchive, '.alexandria', 'graph', 'atlas-places.json'), { force: true });
    fs.rmSync(path.join(tmpArchive, '.alexandria', 'graph', 'sight'), { recursive: true, force: true });
    const o = await openHeld('atlas', { theme: 'proof', light: 'night', holdIframe: true });
    await o.page.waitForSelector('.gv-sketch[data-graph=atlas] g[data-land="Harbours"]');
    // Verify nested child land Soundings sits inside its parent Harbours in the unsettled sketch!
    const nesting = await o.page.evaluate(() => {
      const boxOf = id => {
        const p = document.querySelector(`.gv-sketch g[data-land="${id}"] path`);
        if (!p) return null;
        const r = p.getBoundingClientRect();
        return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, r: Math.max(r.width, r.height) / 2 };
      };
      return { parent: boxOf('Harbours'), child: boxOf('Harbours/Soundings') };
    });
    must(nesting.parent && nesting.child, `expected Harbours and nested Harbours/Soundings in unsettled sketch: ${JSON.stringify(nesting)}`);
    const nestDist = Math.hypot(nesting.child.cx - nesting.parent.cx, nesting.child.cy - nesting.parent.cy);
    must(
      nestDist + nesting.child.r <= nesting.parent.r + 18,
      `nested Soundings must lie inside Harbours (dist=${nestDist.toFixed(1)}, childR=${nesting.child.r.toFixed(1)}, parentR=${nesting.parent.r.toFixed(1)})`,
    );

    await o.page.locator('.gv-sketch g[data-land="Harbours"]').click();
    o.release();
    await o.page.waitForSelector('#graph-host[data-state=ready][data-graph=atlas]', { timeout: 25000 });
    await o.page.waitForFunction(
      () => {
        const a = document.querySelector('#graph-host iframe')?.contentWindow?.graph?.atlas;
        return a && !a.moving && !a.travels && a.tidied;
      },
      null,
      { timeout: 20000 },
    );
    const settled = await o.page.evaluate(() => {
      const f = document.querySelector('#graph-host iframe');
      const a = f?.contentWindow?.graph?.atlas;
      const w = f?.contentWindow?.innerWidth || 0;
      const h = f?.contentWindow?.innerHeight || 0;
      const crumb = f?.contentDocument?.getElementById('way')?.textContent || '';
      const hk = a.lands.findIndex(l => l.id === 'Harbours');
      const members = [];
      const walk = idx => { for (const i of a.lands[idx].own) members.push(i); a.lands[idx].kids.forEach(walk); };
      walk(hk);
      const pts = members.map(i => [a.X(i), a.Y(i)]);
      const inView = pts.filter(([x, y]) => x > 40 && x < w - 40 && y > 40 && y < h - 40).length;
      return { crumb, inView, total: pts.length, away: Boolean(f?.contentWindow?.graph?.away?.()) };
    });
    must(/Harbours/i.test(settled.crumb), `expected #way to name Harbours, got "${settled.crumb}"`);
    must(settled.away, 'expected Atlas to remain framed on Harbours (away=true)');
    must(settled.inView >= settled.total * 0.8, `Harbours notes must stay centred in view after settling (${settled.inView}/${settled.total} in view)`);
    must(!o.errors.length, o.errors.join('; '));
    await o.close();
  });

  await runner.check('at 1920x1080 settled sketch matches live Atlas font size (no 42px cap) and land circles without jumping', async () => {
    // First visit to settle and write atlas-places.json + localStorage layout
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#graph`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#graph-host[data-state=ready][data-graph=atlas]', { timeout: 25000 });
    await page.waitForFunction(
      () => {
        const a = document.querySelector('#graph-host iframe')?.contentWindow?.graph?.atlas;
        return a && !a.moving && !a.travels;
      },
      null,
      { timeout: 20000 },
    );
    // Wait until keepPlaces writes both localStorage layout and atlas-places.json on disk
    await page.waitForFunction(
      () => Object.keys(localStorage).some(k => k.startsWith('alexandria:atlas-layout:')),
      null,
      { timeout: 10000 },
    );
    for (const end = Date.now() + 8000; Date.now() < end;) {
      try {
        const kept = JSON.parse(fs.readFileSync(path.join(tmpArchive, '.alexandria', 'graph', 'atlas-places.json'), 'utf8'));
        if (kept?.nodes && Object.keys(kept.nodes).length >= 20) break;
      } catch {}
      await new Promise(r => setTimeout(r, 100));
    }

    // Switch to a theme/light with no cached sight JPEG yet -> triggers Atlas pencil sketch from kept layout!
    // Hold the Atlas iframe so we can measure the sketch SVG before live Atlas takes over.
    let releaseIframe = () => {};
    const waitIframe = new Promise(done => { releaseIframe = done; });
    await page.route(/\/graphs\/atlas\/index\.html/, async route => {
      await waitIframe;
      await route.continue().catch(() => {});
    });
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=legenda&light=night#graph`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.gv-sketch[data-graph=atlas] g[data-land="Harbours"]');
    const sketchMetrics = await page.evaluate(() => {
      const hostRect = document.getElementById('graph-host').getBoundingClientRect();
      const out = {};
      for (const g of document.querySelectorAll('.gv-sketch g[data-land]')) {
        const id = g.getAttribute('data-land');
        if (id.includes('/')) continue;
        const p = g.querySelector('path')?.getBoundingClientRect();
        const t = g.querySelector('text');
        out[id] = {
          cx: p ? p.left + p.width / 2 - hostRect.left : 0,
          cy: p ? p.top + p.height / 2 - hostRect.top : 0,
          rx: p ? p.width / 2 : 0,
          ry: p ? p.height / 2 : 0,
          fontPx: t ? parseFloat(t.getAttribute('font-size') || '0') : 0,
        };
      }
      return out;
    });
    releaseIframe();
    await page.waitForSelector('#graph-host[data-state=ready][data-graph=atlas]', { timeout: 25000 });
    await page.waitForFunction(
      () => {
        const a = document.querySelector('#graph-host iframe')?.contentWindow?.graph?.atlas;
        return a && !a.moving && !a.travels;
      },
      null,
      { timeout: 20000 },
    );
    const liveMetrics = await page.evaluate(() => {
      const win = document.querySelector('#graph-host iframe')?.contentWindow;
      const a = win?.graph?.atlas;
      const W = win?.innerWidth || 0;
      const H = win?.innerHeight || 0;
      const laid = a.names.lay(a.at, a.cam.k, a.nodes.length);
      const out = {};
      a.lands.forEach((l, k) => {
        if (l.parent >= 0 || !l.name) return;
        const s = laid[k];
        const coast = Math.max(20, Math.min(54, 14 + Math.sqrt(Math.max(1, l.all)) * 8.2));
        out[l.id] = {
          cx: ((s.left + s.right) / 2 - a.cam.x) * a.cam.k + W / 2,
          cy: ((s.topMin + s.botMax) / 2 - a.cam.y) * a.cam.k + H / 2,
          rx: ((s.right - s.left) / 2 + coast) * a.cam.k,
          ry: ((s.botMax - s.topMin) / 2 + coast) * a.cam.k,
          fontPx: s.px,
        };
      });
      return out;
    });
    // Also verify sketchAtlas follows Atlas's 92px cap (not capped at 42px) for a large land at 1920x1080.
    const bigFontPx = await page.evaluate(async () => {
      const { sketchAtlas } = await import('/ui/js/mind/graph-sketch.js');
      const svg = sketchAtlas([
        { id: 'Books', name: 'Books', depth: 0, settled: true, x: 0, y: 0, r: 220, inner: 180, em: 78, minX: -160, maxX: 160, minY: -140, maxY: 140, count: 300 },
      ], 1920, 1080, { bottom: 64 });
      return parseFloat(svg?.querySelector('text')?.getAttribute('font-size') || '0');
    });
    must(bigFontPx > 60 && bigFontPx <= 92, `sketchAtlas must follow Atlas 92px title cap instead of 42px, got ${bigFontPx}`);
    for (const id of ['Harbours', 'Craft', 'Weather']) {
      const s = sketchMetrics[id], l = liveMetrics[id];
      must(s && l, `missing metrics for ${id}: sketch=${JSON.stringify(s)} live=${JSON.stringify(l)}`);
      const dCenter = Math.hypot(s.cx - l.cx, s.cy - l.cy);
      const dPx = Math.abs(s.fontPx - l.fontPx);
      const dRad = Math.max(Math.abs(s.rx - l.rx), Math.abs(s.ry - l.ry));
      must(dCenter < 35, `1920x1080 ${id} center jumped ${dCenter.toFixed(1)} px (sketch=${JSON.stringify(s)}, live=${JSON.stringify(l)})`);
      must(dPx < 8, `1920x1080 ${id} title font-size jumped ${dPx.toFixed(1)} px (sketch=${s.fontPx}, live=${l.fontPx})`);
      must(dRad < 32, `1920x1080 ${id} circle radius jumped ${dRad.toFixed(1)} px (sketch=${s.rx.toFixed(1)}x${s.ry.toFixed(1)}, live=${l.rx.toFixed(1)}x${l.ry.toFixed(1)})`);
    }
    must(!errors.length, errors.join('; '));
    await ctx.close();
  });

  await runner.check('renaming or removing a folder updates the displayed Atlas sketch when fresh server data arrives', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    // Seed stale cached layout in localStorage with old folder names (Weather + Craft) on a theme with no cached sight JPEG
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=glossa&light=day#library`, { waitUntil: 'domcontentloaded' });
    await page.evaluate(async () => {
      const mod = await import('/ui/js/mind/first-sight.js');
      mod.saveAtlasLayout([
        { id: 'Harbours', name: 'Harbours', depth: 0, settled: true, x: -200, y: 0, r: 120, inner: 90, em: 26, minX: -280, maxX: -120, minY: -80, maxY: 80, count: 12 },
        { id: 'Weather', name: 'Weather', depth: 0, settled: true, x: 200, y: -80, r: 90, inner: 70, em: 22, minX: 140, maxX: 260, minY: -140, maxY: -20, count: 6 },
        { id: 'Craft', name: 'Craft', depth: 0, settled: true, x: 200, y: 120, r: 90, inner: 70, em: 22, minX: 140, maxX: 260, minY: 60, maxY: 180, count: 6 },
      ]);
    });

    // Rename Weather -> Storms and delete Craft on disk, wait until server graph reflects Storms
    fs.renameSync(path.join(tmpArchive, 'memory', 'notes', 'Weather'), path.join(tmpArchive, 'memory', 'notes', 'Storms'));
    fs.rmSync(path.join(tmpArchive, 'memory', 'notes', 'Craft'), { recursive: true, force: true });
    for (const end = Date.now() + 10000; Date.now() < end;) {
      const g = await fetch(`${srv.baseUrl}/api/graph?shape=atlas`, { headers: srv.headers }).then(r => r.json()).catch(() => null);
      if (g?.lands?.some(l => l.id === 'Storms') && !g?.lands?.some(l => l.id === 'Weather' || l.id === 'Craft')) break;
      await new Promise(r => setTimeout(r, 150));
    }

    // Hold iframe AND delay /api/graph by 120 ms (> 30 ms cache race) so the cached sketch paints first,
    // then the fresh server answer arrives and MUST update the sketch SVG in place!
    let releaseIframe = () => {};
    const waitIframe = new Promise(done => { releaseIframe = done; });
    await page.route(/\/graphs\/atlas\/index\.html/, async route => {
      await waitIframe;
      await route.continue().catch(() => {});
    });
    await page.route(/\/api\/graph(\?|$)/, async route => {
      await new Promise(r => setTimeout(r, 120));
      await route.continue().catch(() => {});
    });

    await page.evaluate(async () => { (await import('/ui/js/router.js')).go('#graph'); });
    await page.waitForSelector('.gv-sketch[data-graph=atlas] g[data-land="Storms"]', { timeout: 10000 });
    const namesAfter = await page.evaluate(() =>
      [...document.querySelectorAll('.gv-sketch[data-graph=atlas] g[data-land]')].map(g => g.getAttribute('data-land')),
    );
    must(namesAfter.includes('Storms'), `sketch must update to renamed folder Storms: ${JSON.stringify(namesAfter)}`);
    must(!namesAfter.includes('Weather') && !namesAfter.includes('Craft'), `sketch must drop stale Weather/Craft names: ${JSON.stringify(namesAfter)}`);
    releaseIframe();
    must(!errors.length, errors.join('; '));
    await ctx.close();
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(false);
  fs.rmSync(tmpArchive, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);

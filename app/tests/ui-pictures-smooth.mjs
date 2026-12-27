#!/usr/bin/env node
// Profile & regression test for #graph/pictures (ui/js/mind/pictures.js, easel.js, compositions.js) at 2560x1440.
// Measures on arrival, while leafing sheet to sheet, and while an agent paints:
// paint counts & painted megapixels, image decodes, layouts, style recalcs, long tasks, and live filters/layers.
import fs from 'node:fs';
import path from 'node:path';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi } from './ui-harness.mjs';

const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};

// Seed 10 valid Cloisonné compositions with real 1600x1000 JPEGs so #graph/pictures has 16 sheets (blank + 10 paintings + 5 plain).
async function seedPaintings(srv, browser, count = 10) {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const base64s = await page.evaluate(async n => {
    const out = [];
    for (let k = 0; k < n; k++) {
      const c = new OffscreenCanvas(1600, 1000), pen = c.getContext('2d');
      const g = pen.createLinearGradient(0, 0, 1600, 1000);
      g.addColorStop(0, `hsl(${(k * 37) % 360} 45% 18%)`);
      g.addColorStop(1, `hsl(${(k * 37 + 90) % 360} 55% 42%)`);
      pen.fillStyle = g;
      pen.fillRect(0, 0, 1600, 1000);
      for (let i = 0; i < 40; i++) {
        pen.fillStyle = `hsla(${(k * 53 + i * 19) % 360} 70% 65% / 0.35)`;
        pen.beginPath();
        pen.arc(((i * 197 + k * 83) % 1500) + 50, ((i * 131 + k * 71) % 900) + 50, 20 + (i % 7) * 14, 0, Math.PI * 2);
        pen.fill();
      }
      const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.86 });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (let j = 0; j < bytes.length; j += 8192) s += String.fromCharCode(...bytes.subarray(j, j + 8192));
      out.push(btoa(s));
    }
    return out;
  }, count);
  await ctx.close();
  const dir = path.join(srv.archiveDir, 'compositions');
  fs.mkdirSync(dir, { recursive: true });
  const agents = ['claude', 'codex', 'antigravity'];
  for (let k = 0; k < count; k++) {
    const id = `study-${k + 1}`;
    const comp = {
      id,
      graph: 'cloisonne',
      title: `Study ${k + 1} in Ink and Glass`,
      agent: agents[k % agents.length],
      made: `2026-12-${String(10 + k).padStart(2, '0')}T12:00:00.000Z`,
      reason: 'Warm edges along the stronger ties, with the older works kept quiet.',
      colours: { coal: '#200604', ember: '#e01404' },
      pane: { colour: 'mix(ember, coal, 0.2)' },
      ground: { colour: 'coal' },
    };
    fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(comp, null, 2));
    fs.writeFileSync(path.join(dir, `${id}.jpg`), Buffer.from(base64s[k], 'base64'));
  }
}

/** Records a CDP trace around fn() and summarises paints, painted megapixels, image decodes, layouts, style recalcs, and long tasks. */
async function profile(cdp, page, label, fn) {
  const chunks = [];
  const onData = ({ value }) => chunks.push(...value);
  cdp.on('Tracing.dataCollected', onData);
  const done = new Promise(r => cdp.once('Tracing.tracingComplete', r));
  await cdp.send('Tracing.start', {
    categories: 'devtools.timeline,disabled-by-default-devtools.timeline,blink.user_timing,v8.execute',
    transferMode: 'ReportEvents',
  });
  await page.evaluate(() => {
    window.__prof = { frames: [], last: performance.now(), long: [] };
    window.__profRun = true;
    const step = now => {
      window.__prof.frames.push(now - window.__prof.last);
      window.__prof.last = now;
      if (window.__profRun) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    window.__profObs = new PerformanceObserver(l => {
      for (const e of l.getEntries()) window.__prof.long.push(e.duration);
    });
    try { window.__profObs.observe({ type: 'longtask', buffered: false }); } catch {}
  });
  const t0 = performance.now();
  await fn();
  const elapsed = performance.now() - t0;
  const client = await page.evaluate(() => {
    window.__profRun = false;
    window.__profObs?.disconnect();
    const fs = window.__prof.frames.slice(1).sort((a, b) => a - b);
    const avg = fs.length ? fs.reduce((a, b) => a + b, 0) / fs.length : 0;
    const p95 = fs[Math.floor(fs.length * 0.95)] || 0;
    const max = fs.at(-1) || 0;
    const over17 = fs.filter(x => x > 16.7).length;
    const imgs = [...document.querySelectorAll('.sh-pic, .sh-under, .sh-draft')].filter(e => e.tagName === 'IMG');
    const decoded = imgs.filter(i => i.complete && i.naturalWidth > 0);
    const totalSheets = document.querySelectorAll('.sh').length;
    const liveSheets = [...document.querySelectorAll('.sh')].filter(el => {
      const cs = getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.contentVisibility !== 'hidden';
    }).length;
    const activeFilters = [...document.querySelectorAll('.sh-wash, .sh-draft, .sh-under, .sh-pic')].filter(el => {
      const cs = getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.filter && cs.filter !== 'none';
    }).map(el => `${el.className}:${getComputedStyle(el).filter.slice(0, 36)}`);
    const easels = document.querySelectorAll('iframe.easel').length;
    return {
      frames: fs.length, avg: +avg.toFixed(1), p95: +p95.toFixed(1), max: +max.toFixed(1), over17,
      longCount: window.__prof.long.length, longMax: +(Math.max(0, ...window.__prof.long)).toFixed(1),
      imgs: imgs.length, decoded: decoded.length,
      decodedMP: +(decoded.reduce((s, i) => s + i.naturalWidth * i.naturalHeight, 0) / 1e6).toFixed(2),
      totalSheets, liveSheets, easels, activeFilters,
    };
  });
  await cdp.send('Tracing.end');
  await done;
  cdp.off('Tracing.dataCollected', onData);

  let paints = 0, paintMs = 0, paintMP = 0, maxPaintMP = 0;
  let decodes = 0, decodeMs = 0, layouts = 0, layoutMs = 0, styles = 0, styleMs = 0;
  let longTasks = 0, maxTaskMs = 0, rasterTasks = 0, rasterMs = 0;
  for (const e of chunks) {
    const dur = (e.dur || 0) / 1000;
    if (e.name === 'Paint') {
      paints++;
      paintMs += dur;
      const clip = e.args?.data?.clip;
      if (Array.isArray(clip) && clip.length >= 6) {
        const w = Math.min(2560, Math.abs(clip[2] - clip[0])), h = Math.min(1440, Math.abs(clip[5] - clip[1]));
        const mp = (w * h) / 1e6;
        paintMP += mp;
        if (mp > maxPaintMP) maxPaintMP = mp;
      }
    } else if (e.name === 'Decode Image' || e.name === 'ImageDecodeTask') {
      decodes++;
      decodeMs += dur;
    } else if (e.name === 'RasterTask') {
      rasterTasks++;
      rasterMs += dur;
    } else if (e.name === 'Layout') {
      layouts++;
      layoutMs += dur;
    } else if (e.name === 'UpdateLayoutTree' || e.name === 'RecalculateStyles') {
      styles++;
      styleMs += dur;
    } else if (e.name === 'RunTask' && dur >= 50) {
      longTasks++;
      if (dur > maxTaskMs) maxTaskMs = dur;
    }
  }
  const summary = {
    label, elapsedMs: Math.round(elapsed),
    paints, paintMs: +paintMs.toFixed(1), paintMP: +paintMP.toFixed(1), maxPaintMP: +maxPaintMP.toFixed(2),
    rasterTasks, rasterMs: +rasterMs.toFixed(1),
    decodes, decodeMs: +decodeMs.toFixed(1),
    layouts, layoutMs: +layoutMs.toFixed(1),
    styles, styleMs: +styleMs.toFixed(1),
    longTasks, maxTaskMs: +maxTaskMs.toFixed(1),
    ...client,
  };
  console.log(`PROFILE [${label}]:`, JSON.stringify(summary));
  return summary;
}

let srv = null, browser = null;
try {
  srv = await startRealServer();
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }), 'one.epub');
  browser = await launchBrowser();
  await seedPaintings(srv, browser, 10);

  const ctx = await browser.newContext({ viewport: { width: 2560, height: 1440 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(60000);
  await page.route('**/api/agents', r =>
    r.fulfill({ json: { agents: ['claude', 'codex'].map(id => ({ id, installed: true, version: '1' })) } }),
  );
  await page.addInitScript(() => {
    const real = window.fetch;
    window.asked = [];
    window.fetch = (url, o) => {
      if (!String(url).endsWith('/api/compositions/ask')) return real(url, o);
      let line;
      const stream = new ReadableStream({ start: c => (line = c) });
      window.asked.push(JSON.parse(o.body));
      window.says = (kind, data) => line.enqueue(new TextEncoder().encode(`event: ${kind}\ndata: ${JSON.stringify(data)}\n\n`));
      return Promise.resolve(new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }));
    };
  });
  const cdp = await ctx.newCDPSession(page);

  await runner.check('profile on arrival, sheet-to-sheet scrolling, and painting at 2560x1440', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#library`);
    await page.waitForSelector('#main .page');

    // Scenario A: Arrival at #graph/pictures with 16 sheets
    const arrival = await profile(cdp, page, 'arrival', async () => {
      await page.evaluate(() => (location.hash = '#graph/pictures'));
      await page.waitForSelector('.pictures[data-ready]');
      await page.waitForTimeout(500);
    });

    // Scenario B: Going from sheet to sheet across paintings and into the plain graphs
    const leafing = await profile(cdp, page, 'leafing', async () => {
      await page.keyboard.press('ArrowLeft');
      await page.waitForTimeout(350);
      for (let i = 0; i < 11; i++) {
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(260);
      }
      await page.waitForTimeout(350);
    });

    // Once settled on a plain graph, both the centered sheet and its visible peeking neighbours (dist === 1) must carry pictures (no empty grey strip).
    await page.waitForFunction(
      () => {
        const here = document.querySelector('.sh[data-here]');
        const imgOf = el => el?.querySelector('.sh-pic[src], .sh-under[src]');
        const ok = el => !el || (imgOf(el)?.complete && imgOf(el)?.naturalWidth > 0);
        return !!here && ok(here) && ok(here.previousElementSibling) && ok(here.nextElementSibling);
      },
      null,
      { timeout: 90000 },
    );
    const settled = await page.evaluate(() => {
      const here = document.querySelector('.sh[data-here]');
      const wOf = el => el?.querySelector('.sh-pic[src], .sh-under[src]')?.naturalWidth || 0;
      return {
        hereId: here?.dataset.id,
        hereW: wOf(here),
        prevId: here?.previousElementSibling?.dataset.id,
        prevW: wOf(here?.previousElementSibling),
        nextId: here?.nextElementSibling?.dataset.id,
        nextW: wOf(here?.nextElementSibling),
      };
    });
    must(settled.hereW > 0 && settled.prevW > 0 && settled.nextW > 0, `settled peeking neighbour missing picture: ${JSON.stringify(settled)}`);

    // Scenario C: While one is drawn (washes blooming on blank sheet + blurred draft reveal)
    await page.keyboard.press('Home');
    await page.waitForSelector('.sh-blank[data-here]');
    await page.waitForFunction(() => !document.querySelector('.sh-blank .sh-foot')?.inert);
    await page.locator('.sh-blank .choice >> text=Cloisonné').click();
    await page.fill('.sh-blank input.sh-title', 'amber lantern over dark glass');
    await page.click('.sh-who button[data-agent=claude]');
    await page.locator('.sh-blank >> text=Send it').waitFor();
    await page.click('.sh-blank >> text=Send it');
    await page.waitForFunction(() => window.asked.length === 1);

    const painting = await profile(cdp, page, 'painting-washes', async () => {
      const swatches = [
        ['coal', '#200604'], ['amber', '#d97b1c'], ['ochre', '#c89b3c'],
        ['slate', '#2a3d52'], ['vermilion', '#c9341e'], ['umber', '#59331e'],
      ];
      for (const [name, hex] of swatches) {
        await page.evaluate(([n, h]) => window.says('colour', { name: n, hex: h }), [name, hex]);
        await page.waitForTimeout(200);
      }
      await page.waitForTimeout(1000);
    });

    await page.evaluate(() => window.says('done', {
      composition: {
        graph: 'cloisonne',
        title: 'Amber Lantern',
        colours: { coal: '#200604', amber: '#d97b1c' },
        pane: { colour: 'mix(amber, coal, 0.2)' },
        ground: { colour: 'coal' },
        reason: 'Warm panes over dark lead.',
      },
    }));
    await page.waitForFunction(() => window.asked.length === 2, { timeout: 45000 });
    const draftReveal = await profile(cdp, page, 'draft-reveal', async () => {
      await page.waitForTimeout(1200);
    });
    await page.evaluate(() => window.says('done', { done: true }));

    // Budgets: fail before our fix, pass after!
    must(arrival.decoded <= 6, `arrival decoded ${arrival.decoded} images (${arrival.decodedMP} MP) instead of only visible sheets`);
    must(arrival.liveSheets <= 6, `arrival kept all ${arrival.liveSheets}/${arrival.totalSheets} sheets alive`);
    must(leafing.activeFilters.every(f => !f.includes('sh-water')), `SVG filter #sh-water active while leafing: ${leafing.activeFilters}`);
    must(leafing.liveSheets <= 6, `leafing kept ${leafing.liveSheets}/${leafing.totalSheets} sheets alive`);
    must(leafing.longTasks === 0, `leafing had ${leafing.longTasks} long tasks (max ${leafing.maxTaskMs}ms)`);
    must(painting.activeFilters.every(f => !f.includes('sh-water')), `live SVG filter #sh-water running during washes: ${painting.activeFilters}`);
    must(draftReveal.activeFilters.every(f => !f.includes('blur(')), `live full-sheet CSS blur running on draft: ${draftReveal.activeFilters}`);
  });

  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);

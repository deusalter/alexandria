// Shared setup and CDP profiler for ui-pictures-smooth and ui-pictures-smooth-paint at 2560x1440.
import fs from 'node:fs';
import path from 'node:path';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi } from '../ui-harness.mjs';

export const must = (ok, what) => {
  if (!ok) throw new Error(what);
};

// Seed 10 valid Cloisonné compositions with real 1600x1000 JPEGs so #graph/pictures has 16 sheets (blank + 10 paintings + 5 plain).
export async function seedPaintings(srv, browser, count = 10) {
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
export async function profile(cdp, page, label, fn) {
  const chunks = [];
  const onData = ({ value }) => chunks.push(...value);
  cdp.on('Tracing.dataCollected', onData);
  const done = new Promise(r => cdp.once('Tracing.tracingComplete', r));
  await cdp.send('Tracing.start', {
    categories: 'devtools.timeline,disabled-by-default-devtools.timeline,blink.user_timing,v8.execute',
    transferMode: 'ReportEvents',
  });
  await page.evaluate(() => {
    if (window.__prof?.raf) cancelAnimationFrame(window.__prof.raf);
    if (window.__prof) window.__prof.run = false;
    window.__profObs?.disconnect();
    const prof = { frames: [], last: performance.now(), long: [], run: true, raf: 0 };
    window.__prof = prof;
    const step = now => {
      if (!prof.run) return;
      prof.frames.push(now - prof.last);
      prof.last = now;
      prof.raf = requestAnimationFrame(step);
    };
    prof.raf = requestAnimationFrame(step);
    const obs = new PerformanceObserver(l => {
      if (!prof.run) return;
      for (const e of l.getEntries()) prof.long.push(e.duration);
    });
    window.__profObs = obs;
    try { obs.observe({ type: 'longtask', buffered: false }); } catch {}
  });
  const t0 = performance.now();
  await fn();
  const elapsed = performance.now() - t0;
  const client = await page.evaluate(() => {
    const prof = window.__prof;
    if (prof) {
      prof.run = false;
      if (prof.raf) cancelAnimationFrame(prof.raf);
      prof.raf = 0;
    }
    window.__profObs?.disconnect();
    const fs = (prof?.frames || []).slice(1).sort((a, b) => a - b);
    const avg = fs.length ? fs.reduce((a, b) => a + b, 0) / fs.length : 0;
    const p90 = fs[Math.floor(fs.length * 0.90)] || 0;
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
      frames: fs.length, avg: +avg.toFixed(1), p90: +p90.toFixed(1), p95: +p95.toFixed(1), max: +max.toFixed(1), over17,
      longCount: window.__prof.long.length,
      longMax: +(Math.max(0, ...window.__prof.long)).toFixed(1),
      longSum: +(window.__prof.long.reduce((a, b) => a + b, 0)).toFixed(1),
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
  const ownWork = +(paintMs + layoutMs + styleMs + decodeMs).toFixed(1);
  const mainWork = +(paintMs + layoutMs + styleMs).toFixed(1);
  const summary = {
    label, elapsedMs: Math.round(elapsed),
    paints, paintMs: +paintMs.toFixed(1), paintMP: +paintMP.toFixed(1), maxPaintMP: +maxPaintMP.toFixed(2),
    rasterTasks, rasterMs: +rasterMs.toFixed(1),
    decodes, decodeMs: +decodeMs.toFixed(1),
    layouts, layoutMs: +layoutMs.toFixed(1),
    styles, styleMs: +styleMs.toFixed(1),
    ownWork, mainWork,
    longTasks, maxTaskMs: +maxTaskMs.toFixed(1),
    ...client,
  };
  console.log(`PROFILE [${label}]:`, JSON.stringify(summary));
  return summary;
}

export async function runPicturesSmooth(fn) {
  const runner = createRunner();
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

    async function measureBaseline() {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#library`);
      await page.waitForSelector('#main .page');
      // Measure a plain page's own frame pace first in the same run (after initial load settles, with a gentle 1px tick
      // so headless Chromium actually drives rAF at its real cadence) so limits stay strict on fast machines while
      // reflecting this runner's baseline pace.
      await page.waitForTimeout(400);
      const baseline = await profile(cdp, page, 'plain-baseline', async () => {
        await page.evaluate(
          () =>
            new Promise(done => {
              const dot = document.createElement('div');
              dot.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0.01;pointer-events:none';
              document.body.append(dot);
              let n = 0;
              const end = performance.now() + 900;
              const tick = () => {
                dot.style.transform = `translate3d(${n++ & 1}px,0,0)`;
                if ((performance.now() < end || n < 12) && n < 60) requestAnimationFrame(tick);
                else {
                  dot.remove();
                  done();
                }
              };
              requestAnimationFrame(tick);
            }),
        );
      });
      const baseP95 = baseline.frames >= 5 ? baseline.p95 : Math.max(baseline.p95, 66.7);
      // Compare like with like against the plain baseline taken immediately before in this same run:
      // a slow CI runner shifts baseline too, while a genuinely slower page exceeds own-work or long-task budgets.
      const judgeSmooth = (s) => {
        const ratio = Math.max(1, (s.elapsedMs || 1000) / Math.max(500, baseline.elapsedMs || 900));
        const p95Limit = +Math.max(34, baseP95 * 1.5 + 16).toFixed(1);
        const ownWorkLimit = +Math.max(550, baseline.ownWork * ratio + 550).toFixed(1);
        const mainWorkLimit = +Math.max(260, baseline.mainWork * ratio + 260).toFixed(1);
        const longCountLimit = Math.max(2, Math.ceil(baseline.longCount * ratio) + 2);
        const longMaxLimit = +Math.max(200, baseline.longMax + 100, baseline.maxTaskMs + 100).toFixed(1);
        const longSumLimit = +Math.max(350, baseline.longSum * ratio + Math.max(350, baseline.longMax + 150, baseline.maxTaskMs * 0.6)).toFixed(1);
        const reasons = [];
        if (s.p95 > p95Limit) reasons.push(`p95=${s.p95}ms > ${p95Limit}ms`);
        if (s.ownWork > ownWorkLimit) reasons.push(`ownWork=${s.ownWork}ms > ${ownWorkLimit}ms`);
        if (s.mainWork > mainWorkLimit) reasons.push(`mainWork=${s.mainWork}ms > ${mainWorkLimit}ms`);
        if (s.longCount > longCountLimit) reasons.push(`longCount=${s.longCount} > ${longCountLimit}`);
        if (s.longMax > longMaxLimit) reasons.push(`longMax=${s.longMax}ms > ${longMaxLimit}ms`);
        if (s.longSum > longSumLimit) reasons.push(`longSum=${s.longSum}ms > ${longSumLimit}ms`);
        return {
          ok: reasons.length === 0,
          reasons,
          limits: { p95Limit, ownWorkLimit, mainWorkLimit, longCountLimit, longMaxLimit, longSumLimit },
        };
      };
      const smoothOk = (s) => judgeSmooth(s).ok;
      return { baseline, judgeSmooth, smoothOk };
    }

    await fn({ runner, page, cdp, measureBaseline });
    await ctx.close();
  } finally {
    if (browser) await browser.close();
    if (srv) await srv.stop();
  }
  process.exit(runner.finish() ? 1 : 0);
}

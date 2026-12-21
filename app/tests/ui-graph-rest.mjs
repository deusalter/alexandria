#!/usr/bin/env node
// UI test: all five WebGL graphs rest cleanly with zero scheduled rAFs when idle or hidden,
// wake on pointer move and graph.direct at rest, and redraw immediately when shown after resize.
import { createSampleEpub, startRealServer, launchBrowser, createRunner } from './ui-harness.mjs';

const GRAPHS = [
  {
    name: 'celestial',
    direct: [{ agent: 'claude', verb: 'light', target: null, params: { exposure: 1.15 }, reason: 'Brighten plate.' }],
  },
  {
    name: 'cloisonne',
    direct: [{ agent: 'claude', verb: 'light', target: { all: true }, params: { hour: 15, weather: 'clear' }, reason: 'Afternoon sun.' }],
  },
  {
    name: 'murmuration',
    direct: [{ agent: 'claude-code', verb: 'light', target: null, params: { sun: -3.5 }, reason: 'Deepen dusk.' }],
  },
  {
    name: 'pixelfield',
    direct: [{ agent: 'claude', verb: 'ink', target: null, params: { ink: 'vellum' }, reason: 'Vellum proof.' }],
  },
  {
    name: 'planet',
    direct: [{ agent: 'claude-code', verb: 'light', target: null, params: { azimuth: 200, altitude: 22 }, reason: 'Shift sun.' }],
  },
];

const runner = createRunner();
let srv = null;
let browser = null;

async function waitQuiet(page, minQuietMs = 180, timeout = 14000) {
  await page.waitForFunction(
    (quietMs) => {
      const f = document.getElementById('g');
      const w = f && f.contentWindow;
      if (!w || !w.__rafTrack) return false;
      const t = w.__rafTrack;
      if (t.pending > 0) {
        t.quietSince = 0;
        return false;
      }
      const now = performance.now();
      if (!t.quietSince || t.lastCount !== t.count) {
        t.lastCount = t.count;
        t.quietSince = now;
        return false;
      }
      return (now - t.quietSince) >= quietMs;
    },
    minQuietMs,
    { timeout, polling: 40 }
  );
}

async function testGraph(browser, baseUrl, spec) {
  const ctx = await browser.newContext({ viewport: { width: 960, height: 640 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => {
    const track = (window.__rafTrack = { count: 0, pending: 0, ids: new Set(), quietSince: 0, lastCount: 0 });
    const origRAF = window.requestAnimationFrame.bind(window);
    const origCAF = window.cancelAnimationFrame.bind(window);
    window.requestAnimationFrame = function (cb) {
      let id = 0;
      id = origRAF((ts) => {
        if (track.ids.delete(id)) track.pending = track.ids.size;
        track.count++;
        return cb(ts);
      });
      track.ids.add(id);
      track.pending = track.ids.size;
      return id;
    };
    window.cancelAnimationFrame = function (id) {
      if (track.ids.delete(id)) track.pending = track.ids.size;
      return origCAF(id);
    };
  });

  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));

  await page.route(`${baseUrl}/ui/_rest-host.html`, (route) => {
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html><body style="margin:0;overflow:hidden">
        <iframe id="g" src="${baseUrl}/ui/graphs/${spec.name}/index.html?embed=1&hosted=1&calm=0.5"
          style="position:fixed;inset:0;width:100vw;height:100vh;border:0"></iframe>
      </body></html>`,
    });
  });

  try {
    await page.goto(`${baseUrl}/ui/_rest-host.html`, { waitUntil: 'load' });
    await page.waitForFunction(() => {
      const f = document.getElementById('g');
      const w = f && f.contentWindow;
      return !!(w && w.graph && typeof w.graph.direct === 'function');
    }, null, { timeout: 15000, polling: 40 });

    // 1. Settles to zero scheduled requestAnimationFrame callbacks
    await waitQuiet(page, 220, 15000);
    const atRest = await page.evaluate(() => {
      const t = document.getElementById('g').contentWindow.__rafTrack;
      return { count: t.count, pending: t.pending };
    });
    if (atRest.count <= 0) throw new Error('never rendered any frames');
    if (atRest.pending !== 0) throw new Error(`expected 0 pending rAFs at rest, got ${atRest.pending}`);

    // 2. Pointer move wakes it, then it settles again
    await page.mouse.move(460, 310);
    await page.mouse.move(500, 330);
    await page.waitForFunction(
      (prev) => document.getElementById('g').contentWindow.__rafTrack.count > prev,
      atRest.count,
      { timeout: 5000 }
    );
    await waitQuiet(page, 200, 12000);

    // 3. graph.direct arriving at rest is applied and answered
    const beforeDirect = await page.evaluate(() => document.getElementById('g').contentWindow.__rafTrack.count);
    const reply = await page.evaluate((list) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for graph.directed')), 8000);
      const onMsg = (ev) => {
        const d = ev.data;
        if (d && d.type === 'graph.directed') {
          clearTimeout(timer);
          window.removeEventListener('message', onMsg);
          resolve(d);
        }
      };
      window.addEventListener('message', onMsg);
      document.getElementById('g').contentWindow.postMessage({ type: 'graph.direct', list }, '*');
    }), spec.direct);

    if (!reply || !reply.ok || reply.applied < 1) {
      throw new Error(`graph.direct at rest failed: ${JSON.stringify(reply)}`);
    }
    await page.waitForFunction(
      (prev) => document.getElementById('g').contentWindow.__rafTrack.count > prev,
      beforeDirect,
      { timeout: 5000 }
    );

    // 4. Hiding stops it at once; resize while hidden + show draws immediately at new size
    await page.mouse.move(480, 320);
    await page.mouse.move(510, 340);
    await page.evaluate(() => { document.getElementById('g').hidden = true; });
    await waitQuiet(page, 180, 5000);
    const hiddenSnap = await page.evaluate(() => {
      const t = document.getElementById('g').contentWindow.__rafTrack;
      return { count: t.count, pending: t.pending };
    });
    if (hiddenSnap.pending !== 0) throw new Error(`expected 0 pending rAFs while hidden, got ${hiddenSnap.pending}`);

    await page.setViewportSize({ width: 1120, height: 700 });
    await page.evaluate(() => { document.getElementById('g').hidden = false; });
    await page.waitForFunction(
      (prev) => {
        const w = document.getElementById('g').contentWindow;
        const cv = w.document.getElementById('gl');
        return w.__rafTrack.count > prev && cv && cv.width === 1120 && cv.height === 700;
      },
      hiddenSnap.count,
      { timeout: 6000 }
    );

    // 5. graph.control sleep stops immediately and wakes on sleep: false
    const sleepOff = await page.evaluate(() => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for graph.controlled sleep:true')), 5000);
      const onMsg = (ev) => {
        if (ev.data && ev.data.type === 'graph.controlled' && ev.data.op === 'sleep') {
          clearTimeout(timer);
          window.removeEventListener('message', onMsg);
          resolve(ev.data);
        }
      };
      window.addEventListener('message', onMsg);
      document.getElementById('g').contentWindow.postMessage({ type: 'graph.control', op: 'sleep', on: true }, '*');
    }));
    if (!sleepOff || !sleepOff.ok) throw new Error(`sleep:true failed: ${JSON.stringify(sleepOff)}`);
    await waitQuiet(page, 180, 5000);
    const sleepCount = await page.evaluate(() => document.getElementById('g').contentWindow.__rafTrack.count);

    const sleepOn = await page.evaluate(() => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for graph.controlled sleep:false')), 5000);
      const onMsg = (ev) => {
        if (ev.data && ev.data.type === 'graph.controlled' && ev.data.op === 'sleep') {
          clearTimeout(timer);
          window.removeEventListener('message', onMsg);
          resolve(ev.data);
        }
      };
      window.addEventListener('message', onMsg);
      document.getElementById('g').contentWindow.postMessage({ type: 'graph.control', op: 'sleep', on: false }, '*');
    }));
    if (!sleepOn || !sleepOn.ok) throw new Error(`sleep:false failed: ${JSON.stringify(sleepOn)}`);
    await page.waitForFunction(
      (prev) => document.getElementById('g').contentWindow.__rafTrack.count > prev,
      sleepCount,
      { timeout: 5000 }
    );

    if (errs.length) throw new Error(`pageerror: ${errs.join(' | ')}`);
  } finally {
    await ctx.close();
  }
}

try {
  srv = await startRealServer();
  const epub1 = createSampleEpub();
  const epub2 = createSampleEpub({
    title: 'Letters from the Salt Marsh',
    author: 'Thomas Aldridge',
    year: '1908',
    chapters: [
      {
        title: 'Letter I. Winter Tides',
        body: [
          'Every coast begins with a benchmark cut into stone above the highest tide, where salt cannot blur the line.',
          'The surveyors measured twice across the grey channel before trusting a single sounding on white paper.',
        ],
      },
      {
        title: 'Letter II. Bearings',
        body: [
          'Nothing on a nautical chart speaks louder than an empty bay where fog settles over the outer skerries.',
          'A conscientious hydrographer leaves doubt visible on white paper rather than inventing a shoal.',
        ],
      },
    ],
  });

  for (const [name, buf] of [['northern-soundings.epub', epub1], ['salt-marsh-letters.epub', epub2]]) {
    const res = await fetch(`${srv.baseUrl}/api/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/epub+zip', 'x-filename': name },
      body: buf,
    });
    if (!res.ok) throw new Error(`import ${name} failed: ${await res.text()}`);
  }

  browser = await launchBrowser();

  await Promise.all(
    GRAPHS.map((spec) => runner.check(`${spec.name}: rests, wakes on move & graph.direct, stops on hide/sleep`, () => testGraph(browser, srv.baseUrl, spec)))
  );
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}

process.exit(runner.finish() ? 1 : 0);

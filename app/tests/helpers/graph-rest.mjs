// Used by ui-graph-rest-a and -b, which share the five graphs out so that each half has a machine of its own.
// A graph that loads out of sight has drawn its picture by the time it is shown and rests. All five rest cleanly with zero scheduled rAFs when idle or hidden,
// wake on pointer move and graph.direct at rest, and redraw immediately when shown after resize.
// What an agent asks for while nobody can see the graph is carried out and answered then, and can be stepped back.
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner } from '../ui-harness.mjs';

const GRAPHS = [
  {
    name: 'celestial',
    direct: [{ agent: 'claude', verb: 'light', target: null, params: { exposure: 1.15 }, reason: 'Brighten plate.' }],
    then: { params: { exposure: 0.9 }, reason: 'A shorter exposure.' },
  },
  {
    name: 'cloisonne',
    direct: [{ agent: 'claude', verb: 'light', target: { all: true }, params: { hour: 15, weather: 'clear' }, reason: 'Afternoon sun.' }],
    then: { params: { hour: 9, weather: 'clear' }, reason: 'Morning sun.' },
  },
  {
    name: 'murmuration',
    direct: [{ agent: 'claude-code', verb: 'light', target: null, params: { sun: -3.5 }, reason: 'Deepen dusk.' }],
    then: { params: { sun: -1 }, reason: 'A little earlier.' },
  },
  {
    name: 'pixelfield',
    direct: [{ agent: 'claude', verb: 'ink', target: null, params: { ink: 'vellum' }, reason: 'Vellum proof.' }],
    then: { verb: 'hold', params: { ms: 200 }, reason: 'A pause.' },
  },
  {
    name: 'planet',
    direct: [{ agent: 'claude-code', verb: 'light', target: null, params: { azimuth: 200, altitude: 22 }, reason: 'Shift sun.' }],
    ask: 'present', // its own answer to being asked: several steps, one after another
  },
];

// Very small, and patient: a machine without a graphics card pays for every point it draws.
const SMALL = { width: 180, height: 120 }, SHOWN = { width: 210, height: 130 };
const PATIENCE = process.env.CI ? 90000 : 40000;

const runner = createRunner();
let srv = null;
let browser = null;

async function waitQuiet(page, minQuietMs = 180, timeout = PATIENCE) {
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

// How much of the screen is not of its commonest colour: 0 when nothing is drawn.
async function drawnShare(page) {
  const png = (await page.screenshot()).toString('base64');
  return page.evaluate(async (data) => {
    const img = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
    const c = new OffscreenCanvas(img.width, img.height).getContext('2d');
    c.drawImage(img, 0, 0);
    const count = new Map(), px = new Uint32Array(c.getImageData(0, 0, img.width, img.height).data.buffer);
    let most = 0;
    for (const v of px) {
      const n = (count.get(v) || 0) + 1;
      count.set(v, n);
      if (n > most) most = n;
    }
    return 1 - most / px.length;
  }, png);
}

async function testGraph(browser, srv, spec) {
  const { baseUrl } = srv;
  const ctx = await browser.newContext({ viewport: SMALL, deviceScaleFactor: 1 });
  await authenticateContext(ctx, srv);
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
        <iframe id="g" src="${baseUrl}/ui/graphs/${spec.name}/index.html?embed=1&hosted=1&calm=0.3&hour=12" hidden
          style="position:fixed;inset:0;width:100vw;height:100vh;border:0"></iframe>
      </body></html>`,
    });
  });

  try {
    await page.goto(`${baseUrl}/ui/_rest-host.html`, { waitUntil: 'load', timeout: PATIENCE });
    await page.waitForFunction(() => {
      const f = document.getElementById('g');
      const w = f && f.contentWindow;
      return !!(w && w.graph && typeof w.graph.direct === 'function');
    }, null, { timeout: PATIENCE, polling: 40 });

    // 1. Loaded out of sight and then shown: it draws, and settles to zero scheduled requestAnimationFrame callbacks
    await page.evaluate(() => { document.getElementById('g').hidden = false; });
    await page.waitForFunction(() => document.getElementById('g').contentWindow.__rafTrack.count > 0, null, { timeout: PATIENCE });
    await waitQuiet(page, 220);
    const drawn = await drawnShare(page);
    if (drawn < 0.02) throw new Error(`at rest with nothing drawn: ${(drawn * 100).toFixed(1)} % of the window`);
    const atRest = await page.evaluate(() => {
      const t = document.getElementById('g').contentWindow.__rafTrack;
      return { count: t.count, pending: t.pending };
    });
    if (atRest.count <= 0) throw new Error('never rendered any frames');
    if (atRest.pending !== 0) throw new Error(`expected 0 pending rAFs at rest, got ${atRest.pending}`);

    // 2. Pointer move wakes it, then it settles again
    await page.mouse.move(85, 55);
    await page.mouse.move(95, 62);
    await page.waitForFunction(
      (prev) => document.getElementById('g').contentWindow.__rafTrack.count > prev,
      atRest.count,
      { timeout: PATIENCE }
    );
    await waitQuiet(page, 200);

    // 3. graph.direct arriving at rest is applied and answered
    const beforeDirect = await page.evaluate(() => document.getElementById('g').contentWindow.__rafTrack.count);
    const reply = await page.evaluate(({ list, patience }) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for graph.directed')), patience);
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
    }), { list: spec.direct, patience: PATIENCE });

    if (!reply || !reply.ok || reply.applied < 1) {
      throw new Error(`graph.direct at rest failed: ${JSON.stringify(reply)}`);
    }
    await page.waitForFunction(
      (prev) => document.getElementById('g').contentWindow.__rafTrack.count > prev,
      beforeDirect,
      { timeout: PATIENCE }
    );

    // 4. Hiding stops it at once; resize while hidden + show draws immediately at new size
    await page.mouse.move(88, 57);
    await page.mouse.move(98, 65);
    await page.evaluate(() => { document.getElementById('g').hidden = true; });
    await waitQuiet(page, 180, 5000);
    const hiddenSnap = await page.evaluate(() => {
      const t = document.getElementById('g').contentWindow.__rafTrack;
      return { count: t.count, pending: t.pending };
    });
    if (hiddenSnap.pending !== 0) throw new Error(`expected 0 pending rAFs while hidden, got ${hiddenSnap.pending}`);

    await page.setViewportSize(SHOWN);
    await page.evaluate(() => { document.getElementById('g').hidden = false; });
    await page.waitForFunction(
      ({ prev, size }) => {
        const w = document.getElementById('g').contentWindow;
        const cv = w.document.getElementById('gl');
        return w.__rafTrack.count > prev && cv && cv.width === size.width && cv.height === size.height;
      },
      { prev: hiddenSnap.count, size: SHOWN },
      { timeout: PATIENCE }
    );

    // 5. graph.control sleep stops immediately and wakes on sleep: false
    const sleepOff = await page.evaluate((patience) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for graph.controlled sleep:true')), patience);
      const onMsg = (ev) => {
        if (ev.data && ev.data.type === 'graph.controlled' && ev.data.op === 'sleep') {
          clearTimeout(timer);
          window.removeEventListener('message', onMsg);
          resolve(ev.data);
        }
      };
      window.addEventListener('message', onMsg);
      document.getElementById('g').contentWindow.postMessage({ type: 'graph.control', op: 'sleep', on: true }, '*');
    }), PATIENCE);
    if (!sleepOff || !sleepOff.ok) throw new Error(`sleep:true failed: ${JSON.stringify(sleepOff)}`);
    await waitQuiet(page, 180, 5000);
    const sleepCount = await page.evaluate(() => document.getElementById('g').contentWindow.__rafTrack.count);

    const sleepOn = await page.evaluate((patience) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for graph.controlled sleep:false')), patience);
      const onMsg = (ev) => {
        if (ev.data && ev.data.type === 'graph.controlled' && ev.data.op === 'sleep') {
          clearTimeout(timer);
          window.removeEventListener('message', onMsg);
          resolve(ev.data);
        }
      };
      window.addEventListener('message', onMsg);
      document.getElementById('g').contentWindow.postMessage({ type: 'graph.control', op: 'sleep', on: false }, '*');
    }), PATIENCE);
    if (!sleepOn || !sleepOn.ok) throw new Error(`sleep:false failed: ${JSON.stringify(sleepOn)}`);
    await page.waitForFunction(
      (prev) => document.getElementById('g').contentWindow.__rafTrack.count > prev,
      sleepCount,
      { timeout: PATIENCE }
    );

    // 6. Out of sight or asleep, a rearrangement of several steps is still finished, answered and undone
    for (const how of ['hidden', 'asleep']) {
      const { made, undone } = await page.evaluate(async ({ how, spec, patience }) => {
        const f = document.getElementById('g'), w = f.contentWindow;
        const answer = (type, send) => new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error(`${how}: no ${type} within ${Math.round(patience / 1000)} seconds`)), patience);
          const heard = ev => {
            if (ev.source !== w || !ev.data || ev.data.type !== type) return;
            clearTimeout(timer);
            window.removeEventListener('message', heard);
            resolve(ev.data);
          };
          window.addEventListener('message', heard);
          w.postMessage(send, '*');
        });
        if (how === 'hidden') {
          f.style.visibility = 'hidden';
          await new Promise(r => setTimeout(r, 60));
        } else await answer('graph.controlled', { type: 'graph.control', op: 'sleep', on: true });
        const list = spec.ask ? w.graph.compose(spec.ask, 'claude-code') : [spec.direct[0], { ...spec.direct[0], ...spec.then }];
        const made = { asked: list.length, ...(await answer('graph.directed', { type: 'graph.direct', list })) };
        const undone = await answer('graph.controlled', { type: 'graph.control', op: 'stepBack' });
        if (how === 'hidden') f.style.visibility = '';
        else await answer('graph.controlled', { type: 'graph.control', op: 'sleep', on: false });
        return { made, undone };
      }, { how, spec, patience: PATIENCE });
      if (made.asked < 2 || made.applied < 2) throw new Error(`${how}: ${JSON.stringify(made)}`);
      if (!undone.ok) throw new Error(`${how}: step back refused`);
    }

    if (errs.length) throw new Error(`pageerror: ${errs.join(' | ')}`);
  } finally {
    await ctx.close();
  }
}

export async function restSuite(names) {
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
        headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': name },
        body: buf,
      });
      if (!res.ok) throw new Error(`import ${name} failed: ${await res.text()}`);
    }

    browser = await launchBrowser();

    // Two at a time: without a graphics card, five drawings starting at once keep each other waiting.
    const queue = names.map((name) => GRAPHS.find((g) => g.name === name));
    const lane = async () => {
      for (let spec; (spec = queue.shift()); ) {
        await runner.check(`${spec.name}: draws when shown, rests, wakes on move & graph.direct, stops on hide/sleep`, () => testGraph(browser, srv, spec));
      }
    };
    await Promise.all([lane(), lane()]);
  } finally {
    if (browser) await browser.close();
    if (srv) await srv.stop();
  }

  process.exit(runner.finish() ? 1 : 0);
}

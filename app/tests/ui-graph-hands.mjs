#!/usr/bin/env node
// UI test: a drag or a key that is taken away from a graph (another window comes to the front, the system wants the finger)
// ends there, and a flock that came down under a resting pointer stays down. Either way the graph comes to rest.
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi } from './ui-harness.mjs';

const SIZE = { width: 640, height: 420 };
const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;

async function open(name) {
  const context = await browser.newContext({ viewport: SIZE, reducedMotion: 'reduce' });
  await authenticateContext(context, srv);
  const page = await context.newPage();
  page.setDefaultTimeout(process.env.CI ? 60000 : 30000);
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  await page.addInitScript(() => {
    const raf = requestAnimationFrame.bind(window),
      caf = cancelAnimationFrame.bind(window),
      waiting = new Set();
    window.drawn = 0;
    window.requestAnimationFrame = f => {
      const id = raf(t => {
        waiting.delete(id);
        window.drawn++;
        f(t);
      });
      waiting.add(id);
      return id;
    };
    window.cancelAnimationFrame = id => (waiting.delete(id), caf(id));
    // Nothing is drawn, or going to be, for a moment.
    let since = 0,
      then = -1;
    window.rests = () => {
      if (waiting.size || window.drawn !== then) [since, then] = [performance.now(), window.drawn];
      return performance.now() - since > 200;
    };
    addEventListener('message', e => e.data?.type === 'graph.ready' && (window.isReady = true));
  });
  await page.goto(`${srv.baseUrl}/ui/graphs/${name}/index.html?embed=1&hosted=1&calm=0`, { waitUntil: 'commit' });
  await page.waitForFunction(() => window.isReady);
  await page.mouse.move(320, 210);
  await rests(page);
  return page;
}
const rests = page => page.waitForFunction(() => window.rests(), null, { polling: 40 });
const moves = async page => {
  const before = await page.evaluate(() => window.drawn);
  await page.waitForFunction(n => window.drawn > n + 3, before);
};

async function taken(name) {
  const page = await open(name);
  try {
    must((await page.evaluate(() => getComputedStyle(document.getElementById('gl')).touchAction)) === 'none', 'a finger scrolls the page');
    for (const how of ['pointercancel', 'blur']) {
      await page.mouse.move(320, 210);
      await page.mouse.down();
      for (let i = 1; i < 6; i++) await page.mouse.move(320 + i * 8, 210 + i * 5);
      if (how === 'blur') await page.keyboard.down('ArrowRight');
      await moves(page);
      await page.evaluate(how => {
        const canvas = document.getElementById('gl');
        if (how === 'blur') window.dispatchEvent(new Event('blur'));
        else canvas.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true }));
      }, how);
      await rests(page).catch(() => must(false, `after ${how} it never rests`));
      await page.mouse.up();
      if (how === 'blur') await page.keyboard.up('ArrowRight');
    }
    must(!page.errors.length, page.errors.join(' | '));
  } finally {
    await page.context().close();
  }
}

// Nearer and nearer, with the pointer left where it is each time: under it, or a little beside it, hang birds.
async function rested() {
  const page = await open('murmuration');
  try {
    const never = [];
    for (let step = 0; step < 6; step++) {
      if (step) await page.mouse.wheel(0, -200);
      for (const [x, y] of [
        [320, 210],
        [250, 170],
        [390, 170],
        [250, 250],
        [390, 250],
        [180, 210],
        [460, 210],
      ]) {
        await page.mouse.move(x, y);
        await page.waitForFunction(() => window.rests(), null, { polling: 40, timeout: 6000 }).catch(() => never.push([step, x, y]));
      }
    }
    must(!never.length, 'it never rests with the pointer at ' + JSON.stringify(never));
    must(!page.errors.length, page.errors.join(' | '));
  } finally {
    await page.context().close();
  }
}

try {
  srv = await startRealServer();
  await importEpubApi(
    srv.baseUrl,
    createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }),
    'one.epub',
  );
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Harbour Datums', author: 'Arthur Venn', year: '1902' }), 'two.epub');
  browser = await launchBrowser();
  if (!process.env.ONLY)
    for (const name of ['celestial', 'cloisonne', 'murmuration', 'pixelfield', 'planet'])
      await runner.check(`${name}: a drag or a key that is taken away ends there`, () => taken(name));
  await runner.check('murmuration: a flock stays down while the pointer rests', rested);
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);

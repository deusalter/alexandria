// What ui-graph-hands, -b and -c check: a drag or a key that is taken away from a graph (another window comes to the front, the system wants the finger)
// ends there, and a flock that came down under a resting pointer stays down. Either way the graph comes to rest.
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi } from '../ui-harness.mjs';

const SIZE = { width: 640, height: 420 };
const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;

/** app: as it stands in the app, where its own keys are silent. */
async function open(name, app = true) {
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
  await page.goto(`${srv.baseUrl}/ui/graphs/${name}/index.html?embed=1&calm=0&hour=12${app ? '&hosted=1' : ''}`, { waitUntil: 'commit' });
  await page.waitForFunction(app => (app ? window.isReady : window.graph?.direct), app);
  await page.mouse.move(320, 210);
  await rests(page);
  return page;
}
const rests = (page, what = 'it') =>
  page
    .waitForFunction(() => window.rests(), null, { polling: 40, timeout: process.env.CI ? 40000 : 30000 })
    .catch(() => must(false, `${what} never rests`));
const moves = async page => {
  const before = await page.evaluate(() => window.drawn);
  await page.waitForFunction(n => window.drawn > n + 3, before);
};

async function taken(name) {
  const page = await open(name);
  try {
    must((await page.evaluate(() => getComputedStyle(document.getElementById('gl')).touchAction)) === 'none', 'a finger scrolls the page');
    // The first button takes hold, and only while it is down: another one, or one let go of where nobody could tell, does not.
    const view = () => page.evaluate(() => JSON.stringify(window.graph.view()));
    const still = async (how, what) => {
      await rests(page);
      const was = await view();
      await what();
      await rests(page, `after ${how} it`);
      must((await view()) === was, `${how} has it in the hand`);
    };
    await still('another button', async () => {
      await page.mouse.down({ button: 'right' });
      for (let i = 1; i < 6; i++) await page.mouse.move(320 + i * 8, 210 + i * 5);
      await page.mouse.up({ button: 'right' });
    });
    await page.mouse.move(320, 210);
    for (const [what, buttons] of [
      ['a button that is up', 0],
      ['the right button, with the first one up', 2],
    ]) {
      await still(what, async () => {
        await page.mouse.down();
        await page.evaluate(buttons => {
          for (let i = 1; i < 6; i++)
            document.getElementById('gl').dispatchEvent(
              new PointerEvent('pointermove', {
                pointerId: 1,
                bubbles: true,
                buttons,
                clientX: 320 + i * 8,
                clientY: 210 + i * 5,
                movementX: 8,
                movementY: 5,
              }),
            );
        }, buttons);
      });
      await page.mouse.up();
    }
    // Pressed on something, and the window lost before it was let go: it was not chosen.
    const heard = async lost => {
      await page.evaluate(() => {
        window.chosen = 0;
        addEventListener('message', e => ((e.data?.type === 'graph.select' && e.data.node) || e.data?.type === 'graph.open') && window.chosen++);
      });
      const [x, y] = await page.evaluate(() => {
        const g = window.graph;
        for (let i = 0; i < 40; i++) {
          const at = g.at(i);
          if (at?.[0] > 60 && at[0] < 580 && at[1] > 60 && at[1] < 360) return at;
        }
        return [320, 210];
      });
      await page.mouse.move(x, y);
      await page.mouse.down();
      if (lost) await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      await page.mouse.up();
      await rests(page);
      return page.evaluate(() => window.chosen);
    };
    must((await heard(true)) === 0, 'what you let go of after the window was lost is chosen');
    if (name === 'cloisonne') must((await heard(false)) > 0, 'what you press is not chosen');
    for (const how of ['pointercancel', 'blur']) {
      await page.mouse.move(320, 210);
      await page.mouse.down();
      for (let i = 1; i < 6; i++) await page.mouse.move(320 + i * 8, 210 + i * 5);
      await moves(page);
      await page.evaluate(how => {
        const canvas = document.getElementById('gl');
        if (how === 'blur') window.dispatchEvent(new Event('blur'));
        else canvas.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true }));
      }, how);
      await rests(page).catch(() => must(false, `after ${how} it never rests`));
      await page.mouse.up();
    }
    must(!page.errors.length, page.errors.join(' | '));
  } finally {
    await page.context().close();
  }
}

// By itself, outside the app, a graph has keys of its own that move it while they are down.
async function key(name) {
  const page = await open(name, false);
  try {
    await page.keyboard.down('ArrowRight');
    await moves(page);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await rests(page).catch(() => must(false, 'the key is held still'));
    await page.keyboard.up('ArrowRight');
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

/** graphs: those that are taken by the hand; flock: also whether a flock stays down under a resting pointer. */
export async function handsSuite(graphs, { flock = false } = {}) {
  try {
    srv = await startRealServer();
    await importEpubApi(
      srv.baseUrl,
      createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }),
      'one.epub',
    );
    await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Harbour Datums', author: 'Arthur Venn', year: '1902' }), 'two.epub');
    browser = await launchBrowser();
    for (const name of graphs) {
      await runner.check(`${name}: a drag that is taken away ends there, and only the first button takes hold`, () => taken(name));
      await runner.check(`${name}: a key that is taken away is let go`, () => key(name));
    }
    if (flock) await runner.check('murmuration: a flock stays down while the pointer rests', rested);
  } finally {
    if (browser) await browser.close();
    if (srv) await srv.stop();
  }
  process.exit(runner.finish() ? 1 : 0);
}

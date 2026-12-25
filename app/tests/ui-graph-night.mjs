#!/usr/bin/env node
// UI test: Murmuration in a dark room. It opens an hour later than by day, does not light the room up, its names can be read,
// and when you change the light the evening comes, or goes, in the graph you are looking at.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-graph-night-'));
for (const [id, title] of Object.entries({ soundings: 'The Northern Soundings', tides: 'A Book of Tides', ice: 'Ice' })) {
  const at = path.join(dir, 'books', 'w-' + id);
  fs.mkdirSync(path.join(at, 'text'), { recursive: true });
  fs.writeFileSync(path.join(at, 'meta.json'), JSON.stringify({ id: 'w-' + id, title, author: 'A. Pilot', year: 1850 }));
  for (const n of [1, 2, 3])
    fs.writeFileSync(
      path.join(at, 'text', `00${n}.json`),
      JSON.stringify({
        id: `t-w-${id}-${n}`,
        title: `Chapter ${n}`,
        blocks: [{ id: `t-w-${id}-${n}:1`, kind: 'p', text: 'The bar was dry.' }],
        footnotes: [],
      }),
    );
}

let srv = null,
  browser = null;
try {
  srv = await startRealServer({ archiveDir: dir });
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 900, height: 600 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage(),
    errors = [];
  page.setDefaultTimeout(60000);
  page.on('pageerror', e => errors.push(e.message));
  const graph = () => page.frames().find(f => f.url().includes('/graphs/murmuration/'));
  const rests = async () => {
    await page.waitForSelector('#graph-host[data-state=ready][data-graph=murmuration]', { state: 'attached' });
    await graph().waitForFunction(() => window.graph?.resting?.());
  };
  /** The hour, how light the sky and the water are from 0 to 1, and how each name stands out from what is behind it. */
  const seen = async () => {
    await rests();
    const names = await graph().evaluate(() =>
      [...document.querySelectorAll('.cap i')]
        .filter(e => e.textContent && +getComputedStyle(e).opacity > 0.5)
        .map(e =>
          (({ x, y, width, height }) => ({ name: e.textContent, ink: getComputedStyle(e).color, box: [x, y, width, height] }))(
            e.getBoundingClientRect(),
          ),
        ),
    );
    const hide = await graph().addStyleTag({ content: '.cap { visibility: hidden }' });
    const picture = (await page.locator('#graph-host').screenshot()).toString('base64');
    await hide.evaluate(e => e.remove());
    return {
      sun: await graph().evaluate(() => window.MURM.sun()),
      ...(await page.evaluate(
        async ([picture, names]) => {
          const image = new Image();
          image.src = `data:image/png;base64,${picture}`;
          await image.decode();
          const c = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }).getContext('2d');
          c.drawImage(image, 0, 0);
          const light = rgb => rgb.reduce((s, v, i) => s + [0.2126, 0.7152, 0.0722][i] * ((v / 255 + 0.055) / 1.055) ** 2.4, 0);
          const behind = box => {
            const { data } = c.getImageData(...box);
            let sum = 0;
            for (let i = 0; i < data.length; i += 4) sum += light([data[i], data[i + 1], data[i + 2]]);
            return sum / (data.length / 4);
          };
          return {
            light: behind([0, 0, image.width, image.height]),
            names: names.map(({ name, ink, box }) => {
              const [a, b] = [
                light(
                  ink
                    .match(/[\d.]+/g)
                    .slice(0, 3)
                    .map(Number),
                ),
                behind(box),
              ].sort((x, y) => y - x);
              return [name, Math.round(((a + 0.05) / (b + 0.05)) * 10) / 10];
            }),
          };
        },
        [picture, names],
      )),
    };
  };
  const turn = () => page.evaluate(() => import('/ui/js/themes.js').then(m => m.toggleLight()));

  let night, day;
  await runner.check('by night the sun has gone, and the names can be read', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=night#graph`);
    await page.click('.gfoot-which');
    await page.click('.mind-menu >> text=Murmuration');
    night = await seen();
    must(night.sun < -6, `the sun stands at ${night.sun}`);
    const slide = await graph().evaluate(
      () => [...document.querySelectorAll('.cap')].filter(e => getComputedStyle(e).transitionDuration !== '0s').length,
    );
    must(!slide, 'without motion the names still slide to their flocks');
    must(night.names.length === 3, `names: ${JSON.stringify(night.names)}`);
    must(
      night.names.every(([, much]) => much >= 3),
      `hard to read: ${JSON.stringify(night.names)}`,
    );
  });
  await runner.check('the light changes in the graph you are looking at, both ways', async () => {
    await graph().evaluate(() => (window.kept = true));
    await turn();
    await graph().waitForFunction(() => window.MURM.sun() > -3);
    day = await seen();
    must(await graph().evaluate(() => window.kept), 'it was loaded anew');
    must(night.light < day.light / 3, `it lights the room up: ${night.light} by night, ${day.light} by day`);
    await turn();
    await graph().waitForFunction(() => window.MURM.sun() < -6);
  });
  await runner.check('an agent’s sky stays whatever the light is, and Step back brings the evening back', async () => {
    await page.evaluate(() => {
      const list = [{ agent: 'codex', verb: 'light', target: null, params: { sun: -1.7 }, reason: 'Clear.' }];
      window.alexandria.direct([
        { agent: 'codex', verb: 'graph.direct', target: { graph: 'murmuration' }, params: { list }, reason: 'Clear.' },
      ]);
    });
    await graph().waitForFunction(() => window.MURM.sun() > -2);
    await turn();
    await turn();
    await rests();
    must((await graph().evaluate(() => window.MURM.sun())) > -2, 'the light took the agent’s sky away');
    const { light } = await seen();
    must(light > night.light * 2, `the sun is up and it is dark: ${light}, by night ${night.light}`);
    await page.evaluate(() => window.alexandria.stepBack());
    await graph().waitForFunction(() => window.MURM.sun() < -6);
  });
  await runner.check('the lights on the water glow in any night, and not on plain paper', async () => {
    const glows = much => graph().waitForFunction(m => Math.abs(window.MURM.glow() - m) < 0.05, much);
    await glows(1);
    await graph().evaluate(() => window.MURM.setDeco(false));
    await glows(0);
    await graph().evaluate(() => window.MURM.setDeco(true));
    await turn();
    await glows(0);
    await page.evaluate(() => {
      const list = [{ agent: 'codex', verb: 'light', target: null, params: { sun: -8.5, mood: 'night' }, reason: 'Night.' }];
      window.alexandria.direct([
        { agent: 'codex', verb: 'graph.direct', target: { graph: 'murmuration' }, params: { list }, reason: 'Night.' },
      ]);
    });
    await glows(1);
    await page.evaluate(() => window.alexandria.stepBack());
    await glows(0);
    await turn();
    await glows(1);
  });
  await runner.check('the light changes while the graph is still being drawn, with an agent’s hand on it', async () => {
    const held = () => page.evaluate(() => import('/ui/js/hand.js').then(m => m.hand.graphHeld('murmuration')));
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=tacet&light=night#graph`); // its own graph is Murmuration
    await rests();
    await page.evaluate(() => {
      const list = [{ agent: 'codex', verb: 'tempo', target: null, params: { rate: 0.5 }, reason: 'Slower.' }];
      window.alexandria.direct([
        { agent: 'codex', verb: 'graph.direct', target: { graph: 'murmuration' }, params: { list }, reason: 'Slower.' },
      ]);
    });
    must(await held(), 'the agent’s hand is not on it');
    let go;
    const lit = new Promise(r => (go = r));
    await page.route('**/graphs/murmuration/js/main.js*', async route => {
      await lit; // it is drawn only when the light has changed
      await route.continue();
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#graph-host[data-state=loading][data-graph=murmuration]', { state: 'attached' });
    must(await held(), 'the agent’s hand is gone');
    await turn();
    must((await page.getAttribute('#graph-host', 'data-state')) === 'loading', 'it was drawn before the light changed');
    go();
    await rests();
    await graph().waitForFunction(() => window.MURM.sun() > -3);
  });
  await runner.check('no errors in the page', () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);

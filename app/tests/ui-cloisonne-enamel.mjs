#!/usr/bin/env node
// UI test: on Cloisonné every name can be read where it stands. The name of a book, and one in a coloured pane, stands on the
// enamel itself, fired deeper there in its own colour; one in the white panes of your notes is dark, and they stay white.
import fs from 'node:fs';
import path from 'node:path';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi } from './ui-harness.mjs';

const SIZE = { width: 640, height: 480 };
const FIRST = ['Narrative', 'Estuary', 'Print', 'Shorebird', 'Ocean', 'Whaling', 'Archival', 'Driftwood'],
  LAST = ['Framing', 'Bars', 'Typography', 'Counts', 'Currents', 'Specimens', 'Introduction'];
const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;

try {
  const launching = launchBrowser();
  srv = await startRealServer();
  // One book for each colour of the enamel.
  const books = [];
  for (const title of ['The Northern Soundings', 'Salt Marsh', 'Lamplight', 'Ferry Songs', 'Cold Harbours', 'The Tide Clerk', 'Rope and Tar', 'Winter Quay']) books.push((await importEpubApi(srv.baseUrl, createSampleEpub({ title, author: 'Clara Fenwick', year: '1894' }), 'one.epub')).work.id);
  const folder = path.join(srv.archiveDir, 'memory', 'notes', 'Harbour');
  fs.mkdirSync(folder, { recursive: true });
  for (const name of FIRST.flatMap(a => LAST.map(b => `${a} ${b}`))) fs.writeFileSync(path.join(folder, `${name}.md`), `${name}, set down on the quay.\n`);
  browser = await launching;

  async function runAtHour(hour) {
    const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1, reducedMotion: 'reduce' });
    await authenticateContext(context, srv);
    const page = await context.newPage(),
      errors = [];
    page.setDefaultTimeout(60000);
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => addEventListener('message', e => e.data?.type === 'graph.ready' && (window.isReady = true)));
    await page.goto(`${srv.baseUrl}/ui/graphs/cloisonne/index.html?embed=1&hosted=1&calm=0&hour=${hour}`, { waitUntil: 'commit' });
    const rests = () => page.waitForFunction(() => window.isReady && window.graph?.resting?.());
    await rests();
    await page.evaluate(() => document.fonts.ready);

    const eye = await context.newPage(), all = []; // looks at the pictures
    const look = async () => {
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      await rests();
      // The letters go, and keep their colour in the page. Nothing fades: the picture would still have them.
      await page.evaluate(() => {
        const bare = new window.CSSStyleSheet();
        bare.replaceSync('.ins *, .bname * { -webkit-text-fill-color: transparent !important; text-shadow: none !important; -webkit-text-stroke: 0 !important; transition: none !important; } #tip { display: none; } body::after { content: ""; position: fixed; inset: 0 auto auto 0; width: 4px; height: 4px; background: #f0f; z-index: 99999; }');
        document.adoptedStyleSheets = [bare];
      });
      const lines = () => page.evaluate(() => {
        const out = [];
        for (const el of document.querySelectorAll('.ins.on:not(.pin) :is(.tt, .qq), .bname .n')) {
          const outer = el.closest('.ins, .bname'), own = el.getBoundingClientRect(), range = document.createRange();
          if (getComputedStyle(outer).opacity < 0.95) continue;
          range.selectNodeContents(el);
          for (const r of range.getClientRects())
            if (r.width > 4 && r.bottom < own.bottom + 3 && r.left > 0 && r.top > 0 && r.right < innerWidth && r.bottom < innerHeight) out.push({ text: el.textContent.slice(0, 24), kind: outer.className.replace(' on', ''), colour: getComputedStyle(el).color.match(/[\d.]+/g).map(Number), box: [r.x, r.y, r.width, r.height].map(Math.round) });
        }
        return out;
      });
      let seen = null;
      // A picture counts when every line stands where it stood before it, and the mark in its corner says that the letters are gone.
      for (let tries = 0; !seen && tries < 20; tries++) {
        const before = await lines(), png = (await page.screenshot()).toString('base64');
        if (JSON.stringify(before) === JSON.stringify(await lines())) seen = await read(png, before);
      }
      await page.evaluate(() => (document.adoptedStyleSheets = []));
      must(seen, `hour=${hour}: no still picture without the letters`);
      all.push(...seen);
    };
    const read = (png, lines) => eye.evaluate(async ({ png, lines }) => {
      const image = new Image(), canvas = document.createElement('canvas');
      image.src = 'data:image/png;base64,' + png;
      await image.decode();
      [canvas.width, canvas.height] = [image.width, image.height];
      const paper = canvas.getContext('2d', { willReadFrequently: true });
      paper.drawImage(image, 0, 0);
      const mark = paper.getImageData(1, 1, 1, 1).data;
      if (mark[0] < 200 || mark[1] > 60 || mark[2] < 200) return null;
      const light = c => c.map(x => (x /= 255) <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4).reduce((sum, x, i) => sum + x * [0.2126, 0.7152, 0.0722][i], 0);
      return lines.map(({ text, kind, colour: [r, g, b, a = 1], box }) => {
        const at = paper.getImageData(...box).data, ratios = [], colours = [], lights = [];
        for (let i = 0; i < at.length; i += 4) {
          const under = [at[i], at[i + 1], at[i + 2]], [x, y] = [light(under), light([r, g, b].map((c, k) => c * a + under[k] * (1 - a)))];
          ratios.push((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05));
          colours.push(Math.max(...under) - Math.min(...under));
          lights.push(light(under));
        }
        const nth = (list, part) => list.sort((x, y) => x - y)[Math.floor(list.length * part)];
        return { text, kind, ratio: nth(ratios, 0.1), colour: nth(colours, 0.8), light: nth(lights, 0.5) }; // a gold wire may cross a line, and the name of a small book goes over its edge
      });
    }, { png, lines });
    const control = m => page.evaluate(m => window.postMessage({ type: 'graph.control', ...m }, location.origin), m);
    for (const id of [...books, 'note:Harbour/Print Typography.md']) {
      await control({ op: 'go', id });
      await page.waitForFunction(id => JSON.stringify(window.graph.lit()).includes(id) && window.graph.resting(), id);
      await control({ op: 'clear', back: false });
      await page.waitForFunction(() => !window.graph.lit().length);
      await look();
      must(!(await page.$('#tip.on')), `hour=${hour}: the card of the pane that was at the pointer before is still there`);
      await page.mouse.move(SIZE.width / 2, SIZE.height / 2);
      for (const [by, times] of [[-200, 3], [240, 6]]) {
        for (let i = 0; i < times; i++) await page.mouse.wheel(0, by);
        await look();
      }
    }
    await eye.close();
    const worst = [...all].sort((a, b) => a.ratio - b.ratio), said = x => `${x.text} (${x.kind}) ${x.ratio.toFixed(1)}:1, colour ${x.colour}, light ${x.light.toFixed(2)}`;
    const count = kind => all.filter(x => x.kind.startsWith(kind)).length;
    console.log(`     hour=${hour}: ${all.length} lines, ${count('ins')} in panes, ${count('bname')} on plates; the weakest: ${said(worst[0])}`);
    must(count('ins') > 30 && count('bname') > 8, `hour=${hour}: too few lines were seen`);
    must(worst[0].ratio >= 4.5, `hour=${hour} hard to read: ${worst.filter(x => x.ratio < 4.5).slice(0, 6).map(said).join('; ')}`);
    const white = all.filter(x => /pale/.test(x.kind)), dark = white.filter(x => x.light < 0.35);
    must(white.length > 10, `hour=${hour}: only ${white.length} lines were seen on white enamel`);
    must(!dark.length, `hour=${hour} white enamel went dark: ${dark.slice(0, 6).map(said).join('; ')}`);
    const grey = all.filter(x => /^ins \w+ book|^bname$/.test(x.kind) && x.colour < 12); // a black plate has 9 at most
    must(!grey.length, `hour=${hour} without a colour of its own: ${grey.slice(0, 6).map(said).join('; ')}`);
    must(!errors.length, `hour=${hour}: ${errors.join(' | ')}`);
    return { context, page, rests };
  }

  let dayRun = null, nightRun = null;
  await runner.check('at hour 12 and hour 22 the letters of every name stand 4.5:1 or more on what is under them, and coloured enamel keeps its colour there', async () => {
    [dayRun, nightRun] = await Promise.all([runAtHour(12), runAtHour(22)]);
  });
  await runner.check('white enamel stays white beside a pane that is chosen, wherever the names of books go', async () => {
    const checkWhite = async ({ page, rests }, hour) => {
      const dark = [];
      let seen = 0;
      for (const id of [...books, ...['Narrative Bars', 'Ocean Counts', 'Driftwood Framing', 'Whaling Specimens', 'Print Typography', 'Archival Currents'].map(name => `note:Harbour/${name}.md`)]) {
        await page.evaluate(id => window.postMessage({ type: 'graph.control', op: 'go', id }, location.origin), id);
        await page.waitForFunction(id => JSON.stringify(window.graph.lit()).includes(id) && window.graph.resting(), id);
        for (const by of [0, 240, 240, 240, 240]) {
          await page.mouse.move(SIZE.width / 2, SIZE.height / 2);
          if (by) await page.mouse.wheel(0, by);
          await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
          await rests();
          const now = await page.evaluate(() => {
            const { W, state } = window.__cloisonne;
            return W.g.nodes.map((_, i) => i).filter(i => W.opal[W.cl[i]] && window.graph.at(i) && W.incR[i] * state.zoom > 24).map(i => ({ name: W.g.nodes[i].label, deep: W.deepT[i] }));
          });
          seen += now.length;
          dark.push(...now.filter(p => p.deep > 0).map(p => `${p.name}, with ${id} chosen`));
        }
      }
      must(seen > 100, `hour=${hour}: only ${seen} white panes were seen`);
      must(!dark.length, `hour=${hour}: ${dark.length} of ${seen} went dark: ${dark.slice(0, 4).join('; ')}`);
    };
    await Promise.all([checkWhite(dayRun, 12), checkWhite(nightRun, 22)]);
    await Promise.all([dayRun.context.close(), nightRun.context.close()]);
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);

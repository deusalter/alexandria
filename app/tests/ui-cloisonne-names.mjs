#!/usr/bin/env node
// UI test: on Cloisonné a name stands inside its pane with its words whole, however close you are. A name too wide for its
// pane waits until you are closer; its last letter never falls to a line of its own, nor its last line under the edge.
// It stands on the enamel itself, fired deeper there in its own colour, and can be read on it.
import fs from 'node:fs';
import path from 'node:path';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi } from './ui-harness.mjs';

const SIZE = { width: 640, height: 480 };
const FIRST = ['Narrative', 'Estuary', 'Print', 'Shorebird', 'Ocean', 'Whaling', 'Archival', 'Driftwood'],
  LAST = ['Framing', 'Bars', 'Typography', 'Counts', 'Currents', 'Specimens', 'Introduction'],
  LONG = ['Harbour lanterns counting shorebirds', 'Distant lanterns between harbours', 'Winter currents against driftwood', 'Evening whalers without instruments', 'Morning soundings before breakfast', 'Northern stations without keepers', 'Written letters between stations', 'Does injustice correct itself'];
// Two words held together by the space between them, and names that have no spaces at all.
const HELD = ['Lanterns of\u00a0Harbourmaster', 'Soundings\u00a0XIV off Ostend', 'Letters from Mrs\u00a0Winterbourne'],
  HAN = ['港の灯台と渡り鳥の観察記録', '冬の海流について書いた手紙', '北方灯塔守望者的航海日志', '港のコーヒーとチョコレート', 'ロッキー・ショアのノート'];
const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;

try {
  srv = await startRealServer();
  // One book for each colour of the enamel.
  const books = [];
  for (const title of ['The Northern Soundings', 'Salt Marsh', 'Lamplight', 'Ferry Songs', 'Cold Harbours', 'The Tide Clerk', 'Rope and Tar', 'Winter Quay']) books.push((await importEpubApi(srv.baseUrl, createSampleEpub({ title, author: 'Clara Fenwick', year: '1894' }), 'one.epub')).work.id);
  const folder = path.join(srv.archiveDir, 'memory', 'notes', 'Harbour');
  fs.mkdirSync(folder, { recursive: true });
  for (const name of [...FIRST.flatMap(a => LAST.map(b => `${a} ${b}`)), ...LONG, ...HELD, ...HAN]) fs.writeFileSync(path.join(folder, `${name}.md`), `${name}, set down on the quay.\n`);
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await authenticateContext(context, srv);
  const page = await context.newPage(),
    errors = [];
  page.setDefaultTimeout(60000);
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => addEventListener('message', e => e.data?.type === 'graph.ready' && (window.isReady = true)));
  await page.goto(`${srv.baseUrl}/ui/graphs/cloisonne/index.html?embed=1&hosted=1&calm=0`, { waitUntil: 'commit' });
  const rests = () => page.waitForFunction(() => window.isReady && window.graph?.resting?.());
  await rests();
  await page.evaluate(() => document.fonts.ready);

  await runner.check('the words of a name are whole, at every step of coming closer', async () => {
    const control = m => page.evaluate(m => window.postMessage({ type: 'graph.control', ...m }, location.origin), m);
    const goTo = async (name) => {
      await control({ op: 'go', id: `note:Harbour/${name}.md` });
      await page.waitForFunction(() => window.graph.at && window.graph.resting());
      await page.waitForTimeout(400);
      await control({ op: 'clear', back: false });
    };
    await goTo('Print Typography');
    // A name breaks, if at all, when its pane has just become wide enough for it: out to the whole window, in to where
    // the first names come, and on from there in small steps.
    const wheel = async (by, times = 1) => {
      await page.mouse.move(SIZE.width / 2, SIZE.height / 2);
      for (let i = 0; i < times; i++) await page.mouse.wheel(0, by);
    };
    await wheel(240, 6);
    await rests();
    await wheel(-200, 4);
    let names = 0;
    const cut = new Set(), inTwo = new Set();
    const look = async (step) => {
      await page.waitForTimeout(250);
      await rests();
      const now = await page.evaluate(() => {
        const cut = [], inTwo = [], han = /[\u3040-\u30ff\u3400-\u9fff]/,
          all = [...document.querySelectorAll('.ins.on:not(.pin) .tt')];
        for (const name of all) {
          const words = name.firstChild;
          let from = 0;
          if (name.getBoundingClientRect().bottom > name.parentElement.getBoundingClientRect().bottom) cut.push(`the last line of ${words.data}`);
          if (han.test(words.data) && name.getClientRects()[0].height > 1.8 * parseFloat(getComputedStyle(name).fontSize)) inTwo.push(words.data);
          for (const word of words.data.split(han.test(words.data) ? '' : /(?<=[ —–-])/)) {
            const range = document.createRange();
            range.setStart(words, from);
            range.setEnd(words, from + word.trimEnd().length);
            if (new Set([...range.getClientRects()].map(r => Math.round(r.top))).size > 1) cut.push(`${word.trim()} in ${words.data}`);
            from += word.length;
          }
        }
        return { names: all.length, cut, inTwo };
      });
      names += now.names;
      now.cut.forEach(x => cut.add(x));
      now.inTwo.forEach(x => inTwo.add(x));
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/step-${step}.png` });
    };
    for (let step = 0; step < 12; step++) {
      await wheel(-50);
      await look(step);
    }
    // Which panes stand in the middle is another matter on every machine: the names without spaces are gone to.
    for (const [i, name] of HAN.entries()) {
      await goTo(name);
      await wheel(200, 2);
      for (let step = 0; step < 4; step++) {
        await look(`${i}-${step}`);
        await wheel(-100);
      }
    }
    console.log(`     ${names} names looked at`);
    must(names > 30, `only ${names} names were seen`);
    must(inTwo.size, 'no name in Chinese or Japanese was seen on more than one line');
    must(!cut.size, `cut: ${[...cut].join('; ')}`);
    must(!errors.length, errors.join(' | '));
  });

  await runner.check('a name stands on its own colour, and its letters 4.5:1 or more on it, in every bloom', async () => {
    const eye = await browser.newPage(), all = []; // looks at the pictures
    const look = async () => {
      await page.waitForTimeout(400);
      await rests();
      // The letters go, and keep their colour in the page. Nothing fades: the picture would still have them.
      await page.evaluate(() => {
        const bare = new window.CSSStyleSheet();
        bare.replaceSync('.ins *, .bname * { -webkit-text-fill-color: transparent !important; text-shadow: none !important; -webkit-text-stroke: 0 !important; transition: none !important; } body::after { content: ""; position: fixed; inset: 0 auto auto 0; width: 4px; height: 4px; background: #f0f; z-index: 99999; }');
        document.adoptedStyleSheets = [bare];
      });
      const lines = () => page.evaluate(() => {
        const out = [];
        for (const el of document.querySelectorAll('.ins.on:not(.pin) :is(.tt, .qq), .bname .n')) {
          const outer = el.closest('.ins, .bname'), own = el.getBoundingClientRect(), range = document.createRange();
          if (getComputedStyle(outer).opacity < 0.95) continue;
          range.selectNodeContents(el);
          for (const r of range.getClientRects())
            if (r.width > 4 && r.bottom < own.bottom + 3 && r.left > 0 && r.top > 0 && r.right < innerWidth && r.bottom < innerHeight) out.push({ text: el.textContent.slice(0, 24), kind: outer.className.split(' ').slice(0, 3).join(' '), colour: getComputedStyle(el).color.match(/[\d.]+/g).map(Number), box: [r.x, r.y, r.width, r.height].map(Math.round) });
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
      must(seen, 'no still picture without the letters');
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
        const at = paper.getImageData(...box).data, ratios = [], colours = [];
        for (let i = 0; i < at.length; i += 4) {
          const under = [at[i], at[i + 1], at[i + 2]], [x, y] = [light(under), light([r, g, b].map((c, k) => c * a + under[k] * (1 - a)))];
          ratios.push((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05));
          colours.push(Math.max(...under) - Math.min(...under));
        }
        const nth = (list, part) => list.sort((x, y) => x - y)[Math.floor(list.length * part)];
        return { text, kind, ratio: nth(ratios, 0.1), colour: nth(colours, 0.5) }; // a gold wire may cross a line
      });
    }, { png, lines });
    const control = m => page.evaluate(m => window.postMessage({ type: 'graph.control', ...m }, location.origin), m);
    for (const id of [...books, 'note:Harbour/Print Typography.md']) {
      await control({ op: 'go', id });
      await page.waitForFunction(id => JSON.stringify(window.graph.lit()).includes(id) && window.graph.resting(), id);
      await control({ op: 'clear', back: false });
      await page.waitForFunction(() => !window.graph.lit().length);
      await look();
      await page.mouse.move(SIZE.width / 2, SIZE.height / 2);
      for (const [by, times] of [[-200, 3], [240, 6]]) {
        for (let i = 0; i < times; i++) await page.mouse.wheel(0, by);
        await look();
      }
    }
    await eye.close();
    const worst = [...all].sort((a, b) => a.ratio - b.ratio), said = x => `${x.text} (${x.kind}) ${x.ratio.toFixed(1)}:1, colour ${x.colour}`;
    const count = kind => all.filter(x => x.kind.startsWith(kind)).length;
    console.log(`     ${all.length} lines, ${count('ins')} in panes, ${count('bname')} on plates; the weakest: ${said(worst[0])}`);
    must(count('ins') > 30 && count('bname') > 8, 'too few lines were seen');
    must(worst[0].ratio >= 4.5, `hard to read: ${worst.filter(x => x.ratio < 4.5).slice(0, 6).map(said).join('; ')}`);
    const grey = all.filter(x => /^ins \w+ book|^bname$/.test(x.kind) && x.colour < 24);
    must(!grey.length, `without a colour of its own: ${grey.slice(0, 6).map(said).join('; ')}`);
    must(!errors.length, errors.join(' | '));
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);

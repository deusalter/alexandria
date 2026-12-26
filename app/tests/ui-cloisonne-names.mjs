#!/usr/bin/env node
// UI test: on Cloisonné a name stands inside its pane with its words whole, however close you are. A name too wide for its
// pane waits until you are closer; its last letter never falls to a line of its own, nor its last line under the edge.
// Whether it can be read there is looked at in ui-cloisonne-enamel.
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
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }), 'one.epub');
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
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);

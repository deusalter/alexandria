#!/usr/bin/env node
// UI test: on Cloisonné a name stands inside its pane with its words whole, however close you are. A name too wide for its
// pane waits until you are closer; its last letter never falls to a line of its own, nor its last line under the edge.
import fs from 'node:fs';
import path from 'node:path';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi } from './ui-harness.mjs';

const SIZE = { width: 640, height: 480 };
const FIRST = ['Narrative', 'Estuary', 'Print', 'Shorebird', 'Ocean', 'Whaling', 'Archival', 'Driftwood'],
  LAST = ['Framing', 'Bars', 'Typography', 'Counts', 'Currents', 'Specimens', 'Introduction'],
  LONG = ['Harbour lanterns counting shorebirds', 'Distant lanterns between harbours', 'Winter currents against driftwood', 'Evening whalers without instruments', 'Morning soundings before breakfast', 'Northern stations without keepers', 'Written letters between stations', 'Does injustice correct itself'];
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
  for (const name of [...FIRST.flatMap(a => LAST.map(b => `${a} ${b}`)), ...LONG]) fs.writeFileSync(path.join(folder, `${name}.md`), `${name}, set down on the quay.\n`);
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
    await control({ op: 'go', id: 'note:Harbour/Print Typography.md' });
    await page.waitForFunction(() => window.graph.at && window.graph.resting());
    await page.waitForTimeout(400);
    await control({ op: 'clear', back: false });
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
    const cut = new Set();
    for (let step = 0; step < 12; step++) {
      await wheel(-50);
      await page.waitForTimeout(250);
      await rests();
      const now = await page.evaluate(() => {
        const cut = [],
          all = [...document.querySelectorAll('.ins.on:not(.pin) .tt')];
        for (const name of all) {
          const words = name.firstChild;
          let from = 0;
          if (name.getBoundingClientRect().bottom > name.parentElement.getBoundingClientRect().bottom) cut.push(`the last line of ${words.data}`);
          for (const word of words.data.split(/(?<=[\s—–-])/)) {
            const range = document.createRange();
            range.setStart(words, from);
            range.setEnd(words, from + word.trimEnd().length);
            if (new Set([...range.getClientRects()].map(r => Math.round(r.top))).size > 1) cut.push(`${word.trim()} in ${words.data}`);
            from += word.length;
          }
        }
        return { names: all.length, cut };
      });
      names += now.names;
      now.cut.forEach(x => cut.add(x));
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/step-${step}.png` });
    }
    console.log(`     ${names} names looked at`);
    must(names > 30, `only ${names} names were seen`);
    must(!cut.size, `cut: ${[...cut].join('; ')}`);
    must(!errors.length, errors.join(' | '));
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);

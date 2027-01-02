// What ui-cloisonne-names and -scripts share: a folder of notes with long and short names in Cloisonné, gone to and come closer to a little
// at a time, and at every step the names looked at: whether a word is cut, and which stand on more than one line.
import fs from 'node:fs';
import path from 'node:path';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi } from '../ui-harness.mjs';

const SIZE = { width: 640, height: 480 };
const FIRST = ['Narrative', 'Estuary', 'Print', 'Shorebird', 'Ocean', 'Whaling', 'Archival', 'Driftwood'],
  LAST = ['Framing', 'Bars', 'Typography', 'Counts', 'Currents', 'Specimens', 'Introduction'],
  LONG = ['Harbour lanterns counting shorebirds', 'Distant lanterns between harbours', 'Winter currents against driftwood', 'Evening whalers without instruments', 'Morning soundings before breakfast', 'Northern stations without keepers', 'Written letters between stations', 'Does injustice correct itself'];
// Two words held together by the space between them, and names that have no spaces at all.
const HELD = ['Lanterns of\u00a0Harbourmaster', 'Soundings\u00a0XIV off Ostend', 'Letters from Mrs\u00a0Winterbourne'];
export const HAN = ['港の灯台と渡り鳥の観察記録', '冬の海流について書いた手紙', '北方灯塔守望者的航海日志', '港のコーヒーとチョコレート', 'ロッキー・ショアのノート'];
const runner = createRunner();
export const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;

/** checks(t) does the checks. looked(): what was seen since the start, over all steps. */
export async function namesSuite(checks) {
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
    await page.goto(`${srv.baseUrl}/ui/graphs/cloisonne/index.html?embed=1&hosted=1&calm=0&hour=12`, { waitUntil: 'commit' });
    const rests = () => page.waitForFunction(() => window.isReady && window.graph?.resting?.());
    await rests();
    await page.evaluate(() => document.fonts.ready);

    const control = m => page.evaluate(m => window.postMessage({ type: 'graph.control', ...m }, location.origin), m);
    const goTo = async (name) => {
      await control({ op: 'go', id: `note:Harbour/${name}.md` });
      await page.waitForFunction(() => window.graph.at && window.graph.resting());
      await page.waitForTimeout(400);
      await control({ op: 'clear', back: false });
    };
    const wheel = async (by, times = 1) => {
      await page.mouse.move(SIZE.width / 2, SIZE.height / 2);
      for (let i = 0; i < times; i++) await page.mouse.wheel(0, by);
    };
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
    await checks({ check: runner.check, goTo, wheel, rests, look, looked: () => ({ names, cut, inTwo }) });
    must(!errors.length, errors.join(' | '));
  } finally {
    if (browser) await browser.close();
    if (srv) await srv.stop();
  }
  process.exit(runner.finish() ? 1 : 0);
}

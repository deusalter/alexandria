#!/usr/bin/env node
// The names in the pixel field can be read in any letters: its pixel faces have the Latin ones, and what they lack is set
// whole in a face that has it. A name longer than the sheet is wide is shortened, and still finds its place.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const LONG = 'Ærøskøbing: Čapek’s Žižka & the Übermenschen of Łódź, or a Very Long Title that Goes On Past Every Edge of the Sheet';
const NAMES = [LONG, 'Žluťoučký kůň', 'Война и мир', 'Οδύσσεια', 'Ὀδύσσεια', 'ألف ليلة وليلة', 'שיר השירים'];
const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-field-letters-'));
let srv = null,
  browser = null;

try {
  execFileSync(process.execPath, ['scripts/seed.mjs', '--archive', dir, '--books', String(NAMES.length), '--notes', '4'], { stdio: 'ignore' });
  fs.readdirSync(path.join(dir, 'books')).forEach((book, i) => {
    const file = path.join(dir, 'books', book, 'meta.json');
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), title: NAMES[i], short: NAMES[i] }));
  });
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1000, height: 700 }, reducedMotion: 'reduce' });
  await authenticateContext(context, srv);
  const page = await context.newPage();
  page.setDefaultTimeout(process.env.CI ? 60000 : 30000);
  await page.goto(`${srv.baseUrl}/ui/graphs/pixelfield/index.html?embed=1&hosted=1`);
  await page.waitForFunction(() => window.graph?.resting?.() && window.__pf.titles().length > 3);
  const print = name => page.evaluate(name => window.__pf.print(name), name);

  await runner.check('the pixel faces are there with all of their letters before a name is set', async () => {
    const [c, caron] = [await print('CZL'), await print('ČŽŁ')];
    must(!caron[0].other && !caron[1].other, 'Czech and Polish letters are taken for strange ones');
    must(caron[0].ink > c[0].ink && caron[1].ink > c[1].ink, `the marks on Č Ž Ł are lost: ${JSON.stringify([c, caron])}`);
    for (const name of ['Война', 'Ґанок', '100 € → 7'])
      must((await print(name))[1].other === false, `the small face has all of “${name}”, and it is not used`);
  });

  await runner.check('letters they lack are set larger in another face, with all of their strokes', async () => {
    for (const name of NAMES.slice(3)) {
      const said = await print(name);
      for (const { w, h, ink, other } of said) must(other && h >= 14 && ink > w * h * 0.09, `“${name}” is specks: ${JSON.stringify(said)}`);
    }
  });

  await runner.check('in a large window the small face is larger, and loses no strokes', async () => {
    for (const name of ['The Measure of Annealed Caustics', 'Война и мир']) {
      const [, small, large] = await print(name);
      must(!large.other && large.ink > small.ink, `“${name}” has ${small.ink} pixels of ink at 11 and ${large.ink} at 13`);
    }
  });

  await runner.check('every book is named, the one with the long name too', async () => {
    const titles = await page.evaluate(() => window.__pf.titles());
    const missing = NAMES.filter(name => !titles.some(t => t.name === name));
    must(!missing.length, `no title for ${missing.join(', ')}`);
    const { box } = titles.find(t => t.name === LONG);
    must(box[0] >= 0 && box[2] <= 1000 && box[2] - box[0] < 700, `the long title is ${Math.round(box[2] - box[0])} px wide`);
  });
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);

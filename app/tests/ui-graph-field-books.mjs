#!/usr/bin/env node
// Finding a book in the pixel field when there are more books than shapes: from afar the land under your hand says which of
// its books is nearest, one step nearer the books are named before their chapters, and Escape or the sea takes you back.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const W = 1280,
  H = 740;
const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-field-books-'));
let srv = null,
  browser = null,
  page = null;
const zoom = () => page.evaluate(() => window.__pf.state.zoom);
const zoomed = (far, what) =>
  page
    .waitForFunction(far => (far ? Math.abs(window.__pf.state.zoom - 1) < 0.01 : window.__pf.state.zoom > 1.8) && window.graph.resting(), far)
    .catch(() => must(false, what));
const tell = message => page.evaluate(m => window.postMessage({ type: 'graph.control', ...m }, '*'), message);
/** The pointer goes there, and what it says is said once the picture has been drawn. */
const say = async (x, y) => {
  await page.mouse.move(x, y);
  await page.waitForTimeout(100); // a thing under the pointer is taken for meant after 70 ms
  await page.waitForFunction(() => window.graph.resting());
  return page.evaluate(() => window.__pf.named());
};
const shapes = async () => (await page.evaluate(() => window.__pf.shapes())).filter(([x, y]) => x > 140 && x < W - 140 && y > 90 && y < H - 130);

try {
  execFileSync(process.execPath, ['scripts/seed.mjs', '--archive', dir, '--books', '200', '--notes', '100', '--memories', '20'], { stdio: 'ignore' });
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: W, height: H }, reducedMotion: 'reduce' });
  await authenticateContext(context, srv);
  page = await context.newPage();
  page.setDefaultTimeout(process.env.CI ? 60000 : 30000);
  await page.goto(`${srv.baseUrl}/ui/graphs/pixelfield/index.html?embed=1&hosted=1`);
  await page.waitForFunction(() => window.graph?.resting?.() && window.__pf.titles().length > 3);
  let land = null;

  await runner.check('from afar the land under your hand names its nearest book, inside the window', async () => {
    const titled = new Set(await page.evaluate(() => window.__pf.titles().map(t => t.name))),
      said = new Set();
    for (const [x, y] of (await shapes()).slice(0, 14))
      for (const [dx, dy] of [
        [20, 18],
        [-20, -18],
      ]) {
        const it = await say(x + dx, y + dy);
        if (!it) continue;
        const [x0, y0, x1, y1] = it.box;
        must(x0 >= 0 && y0 >= 0 && x1 <= W && y1 <= H, `“${it.name}” runs out of the window: ${it.box}`);
        must(!titled.has(it.name), `“${it.name}” is written there already`);
        said.add(it.name);
        land = [x + dx, y + dy];
      }
    must(said.size >= 8, `the hand found only these: ${[...said].join(', ')}`);
    must(!(await say(6, 6)), 'the sea has a name');
  });

  await runner.check('one step nearer the books are named, not their chapters', async () => {
    await page.mouse.click(...land);
    await zoomed(false, 'pressing land does not bring you nearer');
    await page.mouse.move(2, 2);
    await page.waitForFunction(() => window.__pf.labels().length > 10);
    const labels = await page.evaluate(() => window.__pf.labels());
    const other = labels.filter(l => l.type !== 'work');
    must(other.length < labels.length / 4, `${other.length} of ${labels.length} names are not of books: ${other.map(l => l.name).join(', ')}`);
  });

  await runner.check('Escape takes you back to the whole, and so does the sea around the land', async () => {
    await page.keyboard.press('Escape');
    await zoomed(true, 'Escape leaves you there');
    await page.mouse.click(...land);
    await zoomed(false, 'pressing land does not bring you nearer');
    // The sheet goes under the hand until there is only sea.
    for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => window.graph.resting());
    await page.mouse.click(8, H / 2);
    await zoomed(true, 'pressing the sea leaves you there');
  });

  await runner.check('Escape first lets go of what you chose', async () => {
    const id = await page.evaluate(() => window.__pf.labels().length === 0 && window.graph.at && window.ALEXANDRIA.works[0].id);
    await tell({ op: 'go', id });
    await page.waitForFunction(() => window.__pf.state.selected >= 0 && window.graph.resting());
    const near = await zoom();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.__pf.state.selected < 0 && window.graph.resting());
    must(Math.abs((await zoom()) - 1) < 0.01 && near > 2, 'the view you had is not given back');
  });

  await runner.check('no name lies where the app says its line is', async () => {
    await tell({ op: 'room', right: 0, bottom: 120, night: false });
    await page.mouse.click(...land);
    await zoomed(false, 'pressing land does not bring you nearer');
    const low = await page.evaluate(h => window.__pf.titles().filter(t => t.box[3] > h).map(t => t.name), H - 120);
    must(!low.length, `these do: ${low.join(', ')}`);
  });
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);

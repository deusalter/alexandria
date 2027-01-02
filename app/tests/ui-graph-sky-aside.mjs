#!/usr/bin/env node
// UI test: in Uranographia the names of your folders keep clear of the titles of the books, a star you choose does not stay
// under the card that tells of it (and the sky goes back when you let go), and the wheel over your notes brings you to them.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const FOLDERS = ['Harbour', 'Kitchen garden', 'Letters home', 'Essays', 'People', 'Dreams', 'Fieldnotes'];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-graph-sky-names-'));
let srv = null,
  browser = null;
try {
  execFileSync(process.execPath, ['scripts/seed.mjs', '--books', '12', '--notes', '20', '--manuscripts', '2', '--memories', '6', '--archive', dir], { stdio: 'ignore' });
  for (const [f, folder] of FOLDERS.entries()) {
    fs.mkdirSync(path.join(dir, 'memory/notes', folder), { recursive: true });
    for (let i = 0; i < 6; i++) fs.writeFileSync(path.join(dir, 'memory/notes', folder, `Tide ${f} ${i}.md`), `# Tide ${f} ${i}\n\nA lamp and a ledger.\n`);
  }
  srv = await startRealServer({ archiveDir: dir });
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 736 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(60000);
  // Folder names are written letter by letter on #yours, titles are laid as pictures of letters on #ink.
  await page.addInitScript(() => {
    window.letters = [];
    window.laid = [];
    const kind = window.CanvasRenderingContext2D.prototype,
      { fillText, drawImage, clearRect } = kind;
    const at = pen => {
      const m = pen.getTransform(),
        k = pen.canvas.width / innerWidth;
      return [m.e / k, m.f / k, Math.hypot(m.b, m.c)];
    };
    kind.clearRect = function (...a) {
      if (this.canvas.id === 'ink') window.laid = [];
      if (this.canvas.id === 'yours') window.letters = [];
      return clearRect.apply(this, a);
    };
    kind.fillText = function (text, ...a) {
      if (this.canvas.id === 'yours' && String(text).trim().length === 1) window.letters.push(at(this));
      return fillText.call(this, text, ...a);
    };
    kind.drawImage = function (...a) {
      // The letters that are turned are those of the titles and of the ecliptic and the equator, which come after them.
      if (this.canvas.id === 'ink' && a.length === 5 && at(this)[2] > 0) window.laid.push(at(this));
      return drawImage.apply(this, a);
    };
  });
  await page.goto(`${srv.baseUrl}/ui/graphs/celestial/index.html?embed=1&hosted=1&calm=0`, { waitUntil: 'commit' });
  const rests = () => page.waitForFunction(() => window.graph?.resting?.());
  const control = async (op, more) => {
    await page.evaluate(m => postMessage(m, location.origin), { type: 'graph.control', op, ...more });
    await page.waitForTimeout(80);
    await rests();
  };
  await rests();

  await runner.check('no folder is written over the title of a book', async () => {
    const { letters, laid } = await page.evaluate(() => ({ letters: window.letters, laid: window.laid }));
    must(letters.length > 30, `only ${letters.length} letters of the folders are there`);
    must(laid.length > 80, `only ${laid.length} letters of the titles are there`);
    const over = letters.filter(([x, y]) => laid.some(([a, b]) => Math.hypot(x - a, y - b) < 11)).length;
    must(over <= 2, `${over} of ${letters.length} letters lie on a title`);
  });

  await runner.check('what you choose moves out from under the card, and back', async () => {
    const [i, [x, y]] = await page.evaluate(() =>
      Array.from({ length: 200 }, (_, i) => [i, window.graph.at(i)])
        .filter(s => s[1])
        .sort((a, b) => b[1][0] - a[1][0])[0],
    );
    const card = 1280 - x + 60;
    await page.mouse.click(x, y, { button: 'right' }); // its card, and not the thing itself
    await control('room', { right: card, bottom: 64 });
    const [now] = await page.evaluate(i => window.graph.at(i), i);
    must(now < 1280 - card, `it is at ${Math.round(now)} and the card begins at ${Math.round(1280 - card)}`);
    await control('clear', { back: true });
    await control('room', { right: 0, bottom: 64 });
    const [bx, by] = await page.evaluate(i => window.graph.at(i), i);
    must(Math.hypot(bx - x, by - y) < 2, `it was at ${[x, y].map(Math.round)} and is at ${[bx, by].map(Math.round)}`);
  });

  await runner.check('all of the sky, and what a tie leads to, leave it there too', async () => {
    const [i, [x, y]] = await page.evaluate(() =>
      Array.from({ length: 200 }, (_, i) => [i, window.graph.at(i)])
        .filter(s => s[1])
        .sort((a, b) => b[1][0] - a[1][0])[0],
    );
    const card = 1280 - x + 60,
      at = () => page.evaluate(i => window.graph.at(i), i);
    await page.mouse.click(x, y, { button: 'right' }); // its card, and not the thing itself
    await control('room', { right: card, bottom: 64 });
    await control('whole');
    const [now] = await at();
    must(now < 1280 - card, `with all of the sky it is at ${Math.round(now)}, and the card begins at ${Math.round(1280 - card)}`);
    const tie = await page.evaluate(i => window.ALEXANDRIA.makeGraph({ nodes: 5000, seed: 1 }).edges.findIndex(e => e.source === i || e.target === i), i);
    must(tie >= 0, 'nothing is tied to it');
    await control('link', { id: tie });
    await control('clear', { back: true });
    await control('room', { right: 0, bottom: 64 });
    const [bx, by] = await at();
    must(Math.hypot(bx - x, by - y) < 2, `it was at ${[x, y].map(Math.round)} and is at ${[bx, by].map(Math.round)}`);
  });

  await runner.check('a note under the pointer stays there while you come nearer', async () => {
    // It starts within a few pixels of the pointer, and what is near is drawn apart. No star of a book is beside it.
    await control('nearer');
    await control('nearer');
    const spots = await page.evaluate(() => {
      const g = window.ALEXANDRIA.makeGraph({ nodes: 5000, seed: 1 }),
        stars = g.nodes.map((n, i) => (g.clusters[n.cluster].kind === 'folder' ? null : window.graph.at(i))).filter(Boolean),
        found = [];
      for (let y = 60; y < innerHeight - 60; y += 4)
        for (let x = 60; x < innerWidth - 60; x += 4) {
          dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y }));
          if ('onYours' in document.documentElement.dataset) found.push([x, y, Math.min(...stars.map(s => Math.hypot(s[0] - x, s[1] - y)))]);
        }
      return found.sort((a, b) => b[2] - a[2]);
    });
    must(spots.length && spots[0][2] > 75, `no note stands by itself: ${spots[0]}`);
    await page.mouse.move(spots[0][0], spots[0][1]);
    for (let k = 0; k < 4; k++) await page.mouse.wheel(0, -200);
    await page.waitForTimeout(80);
    await rests();
    const off = await page.evaluate(([x, y]) => {
      const g = window.ALEXANDRIA.makeGraph({ nodes: 5000, seed: 1 });
      return Math.min(...g.nodes.map((n, i) => (g.clusters[n.cluster].kind === 'folder' && window.graph.at(i)) || [9999, 9999]).map(s => Math.hypot(s[0] - x, s[1] - y)));
    }, spots[0]);
    must(off < 45, `the nearest note is ${Math.round(off)} pixels away`);
  });
} finally {
  await browser?.close();
  await srv?.stop(true);
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);

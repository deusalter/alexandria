#!/usr/bin/env node
// Uranographia: the name of a folder of yours, written along its stretch of the Milky Way, stands on no name of a book and on
// no other folder's. With a dozen books and thirty notes, in both sizes of window.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner, waitForCondition } from './ui-harness.mjs';
import { seedNotesGraphFixture } from './helpers/notes-graph-fixture.mjs';

const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const BOOKS = ['On the Origin of Species', 'Walden', 'Phaedrus', 'Religio Medici', 'Leaves of Grass', 'Heart of Darkness', 'Moby-Dick', 'The Divine Comedy', 'Emerson, Essays', 'Middlemarch', 'Frankenstein', 'Ice'];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-sky-names-'));
BOOKS.forEach((title, b) => {
  const at = path.join(dir, 'books', 'w-' + b);
  fs.mkdirSync(path.join(at, 'text'), { recursive: true });
  fs.writeFileSync(path.join(at, 'meta.json'), JSON.stringify({ id: 'w-' + b, title, author: 'A. Pilot', year: 1850 + b }));
  for (let n = 1; n <= 4 + (b % 5) * 6; n++) {
    const id = `t-w-${b}-${n}`,
      blocks = [1, 2, 3].map(k => ({ id: `${id}:${k}`, kind: 'p', text: 'The bar was dry, and the tide stood off the land.' }));
    fs.writeFileSync(path.join(at, 'text', `00${n}.json`), JSON.stringify({ id, title: `Chapter ${n}`, blocks, footnotes: [] }));
  }
});
await seedNotesGraphFixture(dir);

let srv = null,
  browser = null;
try {
  srv = await startRealServer({ archiveDir: dir });
  await fetch(`${srv.baseUrl}/api/state`, {
    method: 'PUT',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: 'graph.of.lucubration', value: 'celestial' }),
  });
  browser = await launchBrowser();
  const errors = [];
  for (const [width, height] of [
    [1280, 800],
    [1920, 1080],
  ]) {
    const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(60000);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=lucubration&light=night&nohint#graph`);
    await page.waitForSelector('#graph-host[data-state=ready][data-graph=celestial]', { state: 'attached' });
    const graph = () => page.frames().find(f => f.url().includes('/graphs/celestial/')); // asked for each time: the map may be opened anew
    /** The folders whose name lies on another one, and how many letters do; nothing while the map still moves. */
    const over = () =>
      graph()?.evaluate(() => {
        if (!window.graph?.resting?.() || !window.__atlas?.named().folders.length) return null;
        const { books, folders } = window.__atlas.named(),
          on = (a, b) => a[2] > b[0] + 1 && a[0] < b[2] - 1 && a[3] > b[1] + 1 && a[1] < b[3] - 1;
        const bad = folders.map(({ name, boxes }) => {
          const others = [...books, ...folders.filter(f => f.name !== name).flatMap(f => f.boxes)];
          return [name, boxes.filter(a => others.some(b => on(a, b))).length];
        });
        return { books: books.length, folders: folders.length, bad: bad.filter(([, n]) => n).map(([name, n]) => `${name}: ${n} letters`) };
      });
    await runner.check(`no folder's name lies on another name at ${width}×${height}`, async () => {
      const { books, folders, bad } = await waitForCondition(over, 'the star map does not come to rest', 60000);
      must(books > 60 && folders >= 3, `${books} letters of books and ${folders} folders are named`);
      must(!bad.length, bad.join('; '));
    });
    await ctx.close();
  }
  await runner.check('no errors', () => must(!errors.length, errors.join('\n')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);

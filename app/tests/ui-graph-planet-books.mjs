#!/usr/bin/env node
// Planet: a book is found by its name. Each book is a summit (up to 24 on one land); its name is on the land once, also on the way down, and never
// under the line at the foot of the app; the nearer, the more names; and pressing a name opens the card of that book.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REPO_ROOT, startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'alex-planet-books-')), 'archive');
const made = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', dir, '--books', '80'], { cwd: path.join(REPO_ROOT, 'app'), encoding: 'utf8' });
must(!made.status, made.stderr);

let srv = null,
  browser = null;
try {
  srv = await startRealServer({ archiveDir: dir });
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage(),
    errors = [];
  page.setDefaultTimeout(60000);
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=habitus&light=day&nohint#graph`);
  await page.waitForSelector('#graph-host[data-state=ready][data-graph=planet]', { state: 'attached' });
  const graph = page.frames().find(f => f.url().includes('/graphs/planet/'));
  const rest = () => graph.waitForFunction(() => window.graph?.resting?.());
  await rest();

  await runner.check('every book is a summit', async () => {
    const { books, without, together } = await graph.evaluate(() => {
      const { W } = window.__planet,
        books = W.g.nodes.map((n, i) => [n, i]).filter(([n]) => n.type === 'work');
      return { books: books.length, without: books.filter(([, i]) => W.head[i] !== i).map(([n]) => n.label), together: W.massifs.filter(m => m.several).length };
    });
    must(books >= 80 && together > 0, `${books} books, ${together} lands with several`); // your manuscripts are among them
    must(!without.length, `no summit: ${without.join('; ')}`);
  });

  /** The names in sight, with their places in the window of the app. */
  const names = () =>
    graph.evaluate(() => {
      const f = window.frameElement.getBoundingClientRect();
      return [...window.__planet.L.shown.values()]
        .filter(r => +r.op > 0.4 && r.item.kind !== 'pass')
        .map(({ el, item }) => {
          const b = el.querySelector('.nm').getBoundingClientRect();
          return { text: el.querySelector('.nm').textContent.trim(), kind: item.kind, book: !!window.__planet.W.massifs[item.c]?.book, x: b.left + f.left, y: b.top + f.top, w: b.width, h: b.height };
        });
    });
  const foot = await page.evaluate(() => (({ left, top, right, bottom }) => ({ left, top, right, bottom }))(document.querySelector('.gfoot').getBoundingClientRect()));

  // Down over a land with several books, a turn of the wheel at a time.
  const seen = [['the whole globe', await names()]];
  const over = await graph.evaluate(() => {
    const { W } = window.__planet,
      f = window.frameElement.getBoundingClientRect();
    const near = W.massifs
      .map(m => [m, window.graph.at(m.top.node)])
      .filter(([m, at]) => at && Math.hypot(at[0] - innerWidth / 2, at[1] - innerHeight / 2) < 220)
      .sort(([a], [b]) => b.several - a.several || b.count - a.count)[0][1];
    return [near[0] + f.left, near[1] + f.top];
  });
  await page.mouse.move(...over);
  const depth = () => graph.evaluate(() => window.__planet.C.D);
  for (let turn = 0; turn < 12 && (await depth()) > 0.5; turn++) {
    await page.mouse.wheel(0, -420);
    await page.waitForTimeout(400); // a new turn of the wheel, not the same one going on
    await rest();
    seen.push([`${(await depth()).toFixed(2)} above the land`, await names()]);
  }

  await runner.check('no name goes under the foot of the app', () => {
    const under = seen.flatMap(([D, all]) => all.filter(n => n.x < foot.right && n.x + n.w > foot.left && n.y < foot.bottom && n.y + n.h > foot.top).map(n => `${n.text} at ${D}`));
    must(!under.length, under.join('; '));
  });
  await runner.check('no book has its name twice', () => {
    for (const [D, all] of seen) {
      const books = all.filter(n => n.kind !== 'record').map(n => n.text.toLowerCase()),
        twice = books.filter((n, k) => books.indexOf(n) !== k);
      must(!twice.length, `${twice.join('; ')} at ${D}`);
    }
  });
  await runner.check('half way down there are names of books and of their chapters', () => {
    const [, all] = seen.at(-1),
      chapters = all.filter(n => n.kind === 'record');
    must(all.length - chapters.length >= 4 && chapters.length >= 4, `${all.length} names, ${chapters.length} of chapters`);
  });

  await runner.check('the names stay while the pointer goes over the land', async () => {
    const all = (await names()).map(n => n.text);
    const dot = await graph.evaluate(() => {
      const { S, W } = window.__planet,
        f = window.frameElement.getBoundingClientRect();
      for (let k = 0; k < S.pick.length; k += 3) {
        const [i, x, y] = S.pick.slice(k, k + 3);
        if (W.head[i] !== i && x > 300 && x < innerWidth - 300 && y > 150 && y < innerHeight - 150 && !window.__planet.L.at(x, y)) return [x + f.left, y + f.top];
      }
    });
    await page.mouse.move(...dot);
    await graph.waitForFunction(() => window.__planet.S.hover >= 0);
    await rest();
    const now = new Set((await names()).map(n => n.text)),
      gone = all.filter(n => !now.has(n));
    must(gone.length < all.length / 3, `${gone.length} of ${all.length} names went: ${gone.slice(0, 6).join('; ')}`);

    const summit = (await names()).find(n => n.kind === 'summit' && n.x > 300);
    const at = [summit.x + 12, summit.y + summit.h / 2];
    await page.mouse.move(...at);
    await rest();
    const after = (await names()).find(n => n.text === summit.text);
    must(after && Math.hypot(after.x - summit.x, after.y - summit.y) < 1.5, `${summit.text} moved away from under the pointer`);
    await page.mouse.click(...at);
    await page.waitForSelector('.gc');
    must((await page.locator('.gc').innerText()).includes(summit.text), `not the card of ${summit.text}`);
    await page.keyboard.press('Escape');
    await rest();
  });

  await runner.check('pressing the name of a book opens its card', async () => {
    await page.keyboard.press('0');
    await rest();
    await page.mouse.move(640, 20);
    // beside the globe, where there is nothing but the name
    const book = (await names()).filter(n => n.kind === 'massif' && n.book && n.x > 40).sort((a, b) => a.x - b.x)[0];
    const at = [book.x + 12, book.y + book.h / 2];
    await page.mouse.move(...at);
    await graph.waitForFunction(() => document.querySelector('#gl').style.cursor === 'pointer');
    await rest();
    const after = (await names()).find(n => n.text === book.text);
    must(after && Math.abs(after.x - book.x) < 1 && Math.abs(after.y - book.y) < 1, 'the name moved away from under the pointer');
    await page.mouse.click(...at);
    await page.waitForSelector('.gc');
    const card = await page.locator('.gc').innerText();
    must(card.includes(book.text), `${book.text}: ${card.slice(0, 80)}`);
  });
  await runner.check('no errors', () => must(!errors.length, errors.join('\n')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  fs.rmSync(path.dirname(dir), { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);

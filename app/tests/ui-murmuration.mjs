#!/usr/bin/env node
// UI test: finding your way in Murmuration. A name stands beside its own flock from however near you look, pressing it takes
// you to the book and Esc back, wherever you go there are birds in sight, and a title is written as it is.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { startRealServer, launchBrowser, authenticateContext, createRunner, REPO_ROOT } from './ui-harness.mjs';

const SIZE = { width: 1000, height: 660 };
const SIGNS = 'Ice & <b>Fire</b>';
const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), 'alex-murmuration-'));
const few = temporary(),
  many = temporary();
[SIGNS, 'The Northern Soundings', 'A Book of Tides', 'Lamplight', 'Salt', 'Harbour Lights'].forEach((title, k) => {
  const id = `w-${k}`,
    at = path.join(few, 'books', id);
  fs.mkdirSync(path.join(at, 'text'), { recursive: true });
  fs.writeFileSync(path.join(at, 'meta.json'), JSON.stringify({ id, title, author: `Pilot ${k}`, year: 1700 + k * 50 }));
  for (let n = 1; n < 7; n++) {
    const blocks = [{ id: `t-${id}-${n}:1`, kind: 'p', text: 'The bar was dry.' }];
    fs.writeFileSync(path.join(at, 'text', `00${n}.json`), JSON.stringify({ id: `t-${id}-${n}`, title: `Chapter ${n}`, blocks, footnotes: [] }));
  }
});
// So many books that some share a flock.
const seeded = spawnSync(
  process.execPath,
  ['scripts/seed.mjs', '--archive', many, '--books', '60', '--chapters', '5', '--notes', '0', '--manuscripts', '0', '--memories', '0', '--force'],
  { cwd: path.join(REPO_ROOT, 'app'), encoding: 'utf8' },
);

let browser = null;
const servers = [];
async function open(archiveDir) {
  const srv = await startRealServer({ archiveDir });
  servers.push(srv);
  const context = await browser.newContext({ viewport: SIZE, reducedMotion: 'reduce' });
  await authenticateContext(context, srv);
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  await page.goto(`${srv.baseUrl}/ui/graphs/murmuration/index.html?embed=1&hosted=1&calm=0`, { waitUntil: 'commit' });
  await page.waitForFunction(() => window.graph?.resting?.());
  // Two pictures later it rests again: what was pressed has been answered.
  page.rests = async () => {
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    await page.waitForFunction(() => window.graph.resting());
  };
  page.names = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('.cap')].flatMap((cap, c) => {
        const box = cap.firstChild.getBoundingClientRect();
        return +cap.firstChild.style.opacity > 0.5 ? [{ c, name: cap.firstChild.textContent, x: box.x, y: box.y, w: box.width, h: box.height }] : [];
      }),
    );
  /** How far each name and the end of its line are from the birds of its flock, those of them that can be seen. */
  page.gaps = () =>
    page.evaluate(() => {
      const M = window.MURM,
        lines = document.querySelectorAll('.lead');
      return [...document.querySelectorAll('.cap')].flatMap((cap, c) => {
        if (+cap.firstChild.style.opacity <= 0.5) return [];
        const box = cap.firstChild.getBoundingClientRect(),
          birds = M.members(c).map(i => window.graph.at(i));
        if (birds.includes(null)) return []; // some of it is out of sight
        const from = (x, y, w = 0, h = 0) =>
          Math.min(...birds.map(([a, b]) => Math.hypot(Math.max(x - a, 0, a - x - w), Math.max(y - b, 0, b - y - h))));
        const line = lines[c],
          drawn = +line.style.opacity > 0.05 && parseFloat(line.style.width) < 129;
        const [, x, y, turn] = /translate3d\(([-\d.]+)px, ([-\d.]+)px.*rotate\(([-\d.]+)rad/.exec(line.style.transform) || [];
        const end = drawn ? from(+x + parseFloat(line.style.width) * Math.cos(turn), +y + parseFloat(line.style.width) * Math.sin(turn)) : 0;
        return [{ name: cap.textContent, gap: from(box.x, box.y, box.width, box.height), end }];
      });
    });
  page.inSight = () =>
    page.evaluate(() => Array.from({ length: window.MURM.N }, (_, i) => window.MURM.screenOf(i)).filter(([x, y]) => x > 0 && y > 0 && x < innerWidth && y < innerHeight).length);
  return page;
}

try {
  must(seeded.status === 0, seeded.stderr);
  browser = await launchBrowser();
  const page = await open(few);

  await runner.check('every flock has its name, written as it is', async () => {
    const names = (await page.names()).map(n => n.name);
    must(names.length === 6 && names.includes(SIGNS), `named: ${names.join(' | ')}`);
  });

  await runner.check('a name stands beside its own flock, and its line ends there, from far and from near', async () => {
    let seen = 0;
    for (const nearer of [0, 1, 1, 1]) {
      if (nearer) await page.keyboard.press('+');
      await page.rests();
      for (const { name, gap, end } of await page.gaps()) {
        seen++;
        must(gap < 75, `${name} stands ${Math.round(gap)} from its flock`);
        must(end < 14, `the line of ${name} ends ${Math.round(end)} from its flock`);
      }
    }
    must(seen > 8, `only ${seen} names were seen`);
    await page.keyboard.press('0');
    await page.rests();
  });

  await runner.check('pressing a name goes to its book, and Esc goes back to where you were', async () => {
    const view = () => page.evaluate(() => JSON.stringify(window.graph.view())),
      before = await view(),
      { x, y, w, h } = (await page.names()).find(n => n.name === 'Lamplight');
    await page.evaluate(() => {
      window.chosen = null;
      addEventListener('message', e => {
        if (e.data?.type !== 'graph.select') return;
        window.chosen = e.data.node;
        // As the app does it: its card opens on the right.
        if (e.data.node) postMessage({ type: 'graph.control', op: 'room', right: 340, bottom: 60 }, location.origin);
      });
    });
    await page.mouse.move(x + w / 2, y + h / 2);
    await page.rests();
    await page.evaluate(() => new Promise(done => setTimeout(done, 1500))); // resting on it brings the flock down, and it is still the name you mean
    await page.mouse.move(x + w / 2 + 1, y + h / 2);
    await page.rests();
    must((await page.evaluate(() => document.getElementById('gl').style.cursor)) === 'pointer', 'a name does not look as if it could be pressed');
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForFunction(() => window.chosen);
    await page.rests();
    const chosen = await page.evaluate(() => window.chosen);
    must(chosen.title === 'Lamplight' && chosen.kind === 'work', `chosen: ${chosen.kind} ${chosen.title}`);
    const birds = await page.evaluate(() => window.MURM.members(window.MURM.cl.findIndex(k => k.name === 'Lamplight')).map(i => window.graph.at(i)));
    must(birds.every(at => at && at[0] > 0 && at[0] < SIZE.width - 340 && at[1] > 0), 'not all of the book is in the free part of the window');
    await page.keyboard.press('Escape');
    await page.rests();
    must((await view()) === before, `not back: ${await view()} from ${before}`);
    must((await page.evaluate(() => window.chosen)) === null, 'the book is still chosen');
  });

  await runner.check('when the view moves under a resting pointer, the name that is there now is meant', async () => {
    const at = n => [n.x + n.w / 2, n.y + n.h / 2],
      on = (n, [x, y]) => x > n.x - 6 && x < n.x + n.w + 6 && y > n.y - 6 && y < n.y + n.h + 6,
      far = await page.names();
    await page.mouse.move(5, 5);
    await page.keyboard.press('+');
    await page.rests();
    // One that stands elsewhere when all of it is seen again, where its own birds do not fly either: they would open it too.
    const moved = (await page.names()).filter(n => far.every(f => f.name !== n.name || !on(f, at(n))));
    must(moved.length, 'every name stays where it is');
    const press = async () => {
      await page.evaluate(() => (window.chosen = null));
      await page.mouse.down();
      await page.mouse.up();
      await page.rests();
      const title = await page.evaluate(() => window.chosen?.title);
      await page.keyboard.press('Escape');
      await page.keyboard.press('0');
      await page.rests();
      return title;
    };
    let one = null;
    for (const n of moved) {
      await page.keyboard.press('0');
      await page.rests();
      await page.mouse.move(5, 5);
      await page.mouse.move(...at(n));
      await page.rests();
      if ((await press()) !== n.name) { one = n; break; }
    }
    must(one, 'where a name stood, its own birds fly, whichever name it is');
    await page.mouse.move(5, 5);
    await page.keyboard.press('+');
    await page.rests();
    must((await page.names()).some(n => n.name === one.name && on(n, at(one))), `${one.name} does not come back to its place`);
    await page.mouse.move(...at(one));
    await page.rests();
    await page.keyboard.press('0');
    await page.rests();
    must(!(await page.names()).some(n => n.name === one.name && on(n, at(one))), `${one.name} is still there`);
    const title = await press();
    must(title !== one.name, `${one.name} is opened, and it is no longer there`);
  });

  await runner.check('wherever you look closely, and whichever way you go on, there are birds in sight', async () => {
    for (const [x, y] of [[500, 200], [80, 60], [500, 420]]) {
      await page.mouse.move(x, y);
      for (let k = 0; k < 13; k++) await page.mouse.wheel(0, -240);
      await page.rests();
      must(await page.inSight(), `no bird in sight after looking closely at ${x}, ${y}`);
      await page.keyboard.press('0');
      await page.rests();
    }
    for (let k = 0; k < 5; k++) await page.keyboard.press('+');
    await page.rests();
    const across = async (key, times) => {
      const seen = new Set();
      for (let k = 0; k < times; k++) {
        await page.keyboard.press(key);
        await page.rests();
        must(await page.inSight(), `no bird in sight on the way (${key})`);
        seen.add(await page.evaluate(() => Math.round(window.MURM.cam.x)));
      }
      return [...seen];
    };
    const [left, right] = [await across('ArrowLeft', 7), await across('ArrowRight', 14)];
    const wide = await page.evaluate(() => Math.max(...window.MURM.homeX) - Math.min(...window.MURM.homeX));
    must(Math.max(...right) - Math.min(...left) > wide * 0.4, 'the arrows stay with one book');
  });
  must(!page.errors.length, page.errors.join(' | '));
  await page.context().close();

  await runner.check('where books share a flock, a chapter is written without the name of its book', async () => {
    const page = await open(many);
    const at = await page.evaluate(() => {
      const M = window.MURM,
        works = c => M.members(c).filter(i => !M.label(i).includes(' · '));
      const c = M.cl.findIndex(k => works(k.c).length > 1);
      if (c < 0) return null;
      M.flyToFlock(c);
      window.graph.step(0); // which wakes it
      return works(c).map(M.label);
    });
    must(at, 'no flock is of several books');
    await page.rests();
    await page.keyboard.press('+');
    await page.waitForFunction(() => [...document.querySelectorAll('.lab.on')].some(l => /^Chapter \d/.test(l.textContent)));
    await page.rests();
    const twice = await page.evaluate(() => [...document.querySelectorAll('.lab')].filter(l => l.style.display !== 'none' && / · Chapter \d/.test(l.textContent)).map(l => l.textContent));
    must(!twice.length, `the book is named once more: ${twice.slice(0, 3).join(' | ')}`);
    must(!page.errors.length, page.errors.join(' | '));
  });
} catch (e) {
  await runner.check('it runs', () => {
    throw e;
  });
} finally {
  await browser?.close();
  for (const srv of servers) await srv.stop();
  for (const dir of [few, many]) fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);

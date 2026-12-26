#!/usr/bin/env node
// UI test: finding your way in Murmuration. A name stands beside its own flock from however near you look, pressing it takes
// you to the book and Esc back, and a title is written as it is. Under your hand: -under-hand; from quite near: -near.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { REPO_ROOT } from './ui-harness.mjs';
import { must, murmurationSuite, SIGNS, SIZE, temporary } from './helpers/murmuration.mjs';

// So many books that some share a flock.
const many = temporary();
const seeded = spawnSync(
  process.execPath,
  ['scripts/seed.mjs', '--archive', many, '--books', '60', '--chapters', '5', '--notes', '0', '--manuscripts', '0', '--memories', '0', '--force'],
  { cwd: path.join(REPO_ROOT, 'app'), encoding: 'utf8' },
);
process.on('exit', () => fs.rmSync(many, { recursive: true, force: true }));

await murmurationSuite(async ({ check, page, open }) => {
  must(seeded.status === 0, seeded.stderr);
  await check('every flock has its name, written as it is', async () => {
    const names = (await page.names()).map(n => n.name);
    must(names.length === 6 && names.includes(SIGNS), `named: ${names.join(' | ')}`);
  });

  await check('a name stands beside its own flock, and its line ends there, from far and from near', async () => {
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

  await check('pressing a name goes to its book, and Esc goes back to where you were', async () => {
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
  await page.context().close();

  await check('where books share a flock, a chapter is written without the name of its book', async () => {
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
});

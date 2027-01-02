#!/usr/bin/env node
// UI test: Murmuration with 60 books where books share a flock: chapters are written without repeating their book name.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { REPO_ROOT } from './ui-harness.mjs';
import { must, murmurationSuite, temporary } from './helpers/murmuration.mjs';

const many = temporary();
const seeded = spawnSync(
  process.execPath,
  ['scripts/seed.mjs', '--archive', many, '--books', '60', '--chapters', '5', '--notes', '0', '--manuscripts', '0', '--memories', '0', '--force'],
  { cwd: path.join(REPO_ROOT, 'app'), encoding: 'utf8' },
);
process.on('exit', () => fs.rmSync(many, { recursive: true, force: true }));

await murmurationSuite(async ({ check, page, open }) => {
  must(seeded.status === 0, seeded.stderr);
  await page.context().close();

  await check('where books share a flock, a chapter is written without the name of its book', async () => {
    const p = await open(many);
    const at = await p.evaluate(() => {
      const M = window.MURM,
        works = c => M.members(c).filter(i => !M.label(i).includes(' · '));
      const c = M.cl.findIndex(k => works(k.c).length > 1);
      if (c < 0) return null;
      M.flyToFlock(c);
      window.graph.step(0); // which wakes it
      return works(c).map(M.label);
    });
    must(at, 'no flock is of several books');
    await p.rests();
    await p.keyboard.press('+');
    await p.waitForFunction(() => [...document.querySelectorAll('.lab.on')].some(l => /^Chapter \d/.test(l.textContent)));
    await p.rests();
    const twice = await p.evaluate(() => [...document.querySelectorAll('.lab')].filter(l => l.style.display !== 'none' && / · Chapter \d/.test(l.textContent)).map(l => l.textContent));
    must(!twice.length, `the book is named once more: ${twice.slice(0, 3).join(' | ')}`);
    must(!p.errors.length, p.errors.join(' | '));
  });
});

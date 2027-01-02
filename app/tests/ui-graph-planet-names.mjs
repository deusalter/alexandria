#!/usr/bin/env node
// Planet: a name on the land can be read where the ring of your notes crosses it, and the names that need an edge have
// the colour of the others. With a dozen books and thirty notes, in both sizes of window.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';
import { seedNotesGraphFixture } from './helpers/notes-graph-fixture.mjs';

const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const BOOKS = ['On the Origin of Species', 'Walden', 'Phaedrus', 'The Northern Soundings', 'A Book of Tides', 'Ice', 'Moby-Dick', 'The Divine Comedy', 'Essays', 'The Marriage of Heaven and Hell', 'Frankenstein', 'Middlemarch'];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-planet-names-'));
BOOKS.forEach((title, b) => {
  const at = path.join(dir, 'books', 'w-' + b);
  fs.mkdirSync(path.join(at, 'text'), { recursive: true });
  fs.writeFileSync(path.join(at, 'meta.json'), JSON.stringify({ id: 'w-' + b, title, author: 'A. Pilot', year: 1850 + b }));
  for (let n = 1; n <= 4 + (b % 4) * 7; n++) {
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
    body: JSON.stringify({ key: 'graph.of.habitus', value: 'planet' }),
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
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=habitus&light=day&nohint#graph`);
    await page.waitForSelector('#graph-host[data-state=ready][data-graph=planet]', { state: 'attached' });
    const graph = page.frames().find(f => f.url().includes('/graphs/planet/'));
    await graph.waitForFunction(() => window.graph?.resting?.() && document.querySelector('#yours'));
    /** Every name on the land: how much of its place the ring marks, and how it is written. */
    const names = await graph.evaluate(() => {
      const ring = document.querySelector('#yours'),
        pen = ring.getContext('2d'),
        by = ring.width / innerWidth;
      const all = [...window.__planet.L.shown.values()].filter(r => r.g && +(r.op ?? 1) > 0.5);
      return all.map(({ el, item }) => {
        let marked = 0;
        for (const word of el.querySelectorAll('.nm')) {
          const { left, top, right, bottom } = word.getBoundingClientRect(),
            [x, y] = [left, top].map(v => Math.round(v * by));
          const { data } = pen.getImageData(x, y, Math.max(1, Math.round((right - left) * by)), Math.max(1, Math.round((bottom - top) * by)));
          for (let i = 3; i < data.length; i += 4) if (data[i] > 60) marked++;
        }
        return { name: el.textContent.trim(), kind: item.kind, marked, light: el.classList.contains('light'), edged: el.classList.contains('halo') };
      });
    });
    await runner.check(`no line and no note of the ring goes through a name at ${width}×${height}`, () => {
      must(names.length > 5, `only ${names.length} names`);
      const bad = names.filter(n => n.marked).map(n => `${n.name}: ${n.marked} px`);
      must(!bad.length, bad.join('; '));
    });
    await runner.check(`a name with an edge has the colour of the others at ${width}×${height}`, () => {
      const plain = names.filter(n => !n.edged),
        light = 2 * plain.filter(n => n.light).length >= plain.length,
        odd = names.filter(n => n.edged && n.light !== light);
      console.log(`  ${names.length} names, ${names.length - plain.length} with an edge, most are ${light ? 'light' : 'dark'}`);
      must(!odd.length, odd.map(n => n.name).join('; '));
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

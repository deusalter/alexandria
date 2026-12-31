// A note chosen in Planet, Uranographia and Murmuration: its name, and those of the notes it is tied to, stand on no name of a folder,
// a book or a year; and in Murmuration none of them lies behind the line at the foot. As Find chooses, with the ten books and thirty notes.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from '../ui-harness.mjs';
import { seedNotesGraphFixture } from './notes-graph-fixture.mjs';

// Each graph in a suite of its own: the three together took five minutes on a slow machine.
export async function noteNames(graph, theme) {
  const runner = createRunner();
  const must = (ok, what) => {
    if (!ok) throw new Error(what);
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-note-names-'));
  let srv = null,
    browser = null;
  try {
    execFileSync(process.execPath, ['scripts/seed.mjs', '--archive', dir], { stdio: 'ignore' });
    const ids = await seedNotesGraphFixture(dir);
    srv = await startRealServer({ archiveDir: dir });
    await fetch(`${srv.baseUrl}/api/state`, {
      method: 'PUT',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: `graph.of.${theme}`, value: graph }),
    });
    browser = await launchBrowser();
    const errors = [];
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(60000);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=${theme}&nohint#graph`);
    await page.waitForSelector(`#graph-host[data-state=ready][data-graph=${graph}]`, { state: 'attached' });
    const frame = page.frames().find(f => f.url().includes(`/graphs/${graph}/`));
    await frame.waitForFunction(() => window.graph?.resting?.());
    const over = [],
      hidden = [];
    let written = 0;
    for (const id of ids) {
      await page.evaluate(async id => (await import('/ui/js/places/graph.js')).graphHost.post({ type: 'graph.control', op: 'go', id }), id);
      await frame.waitForFunction(id => window.graph.lit()[0]?.id === id && window.graph.resting(), id);
      const said = await frame.evaluate(() => {
        const { names, others } = window.graph.written(),
          foot = window.parent.document.querySelector('.gfoot').getBoundingClientRect(),
          stage = window.frameElement.getBoundingClientRect(),
          g = window.ALEXANDRIA.makeGraph({ nodes: 5000, seed: 1 }),
          i = g.nodes.findIndex(n => (n.ref || n.id) === window.graph.lit()[0].id),
          near = g.edges.filter(e => e.source === i || e.target === i).map(e => (e.source === i ? e.target : e.source));
        const on = (a, b) => a[2] > b[0] + 1 && a[0] < b[2] - 1 && a[3] > b[1] + 2 && a[1] < b[3] - 2;
        return {
          names: names.length,
          over: names.filter((n, k) => [...others, ...names.slice(0, k).map(m => m.box)].some(b => on(n.box, b))).map(n => n.name),
          hidden: [i, ...near].filter(k => {
            const at = window.graph.at(k);
            return at && at[0] < foot.right - stage.left && at[1] > foot.top - stage.top;
          }).map(k => g.nodes[k].label),
        };
      });
      written += said.names;
      if (said.over.length) over.push(`${id}: ${said.over.join(', ')}`);
      if (said.hidden.length) hidden.push(`${id}: ${said.hidden.join(', ')}`);
    }
    await runner.check(`${graph}: the names of notes stand on no other name`, () => {
      must(written > 50, `only ${written} names are written`);
      must(!over.length, over.join('; '));
    });
    if (graph === 'murmuration') await runner.check('murmuration: no note that is tied to it lies behind the line at the foot', () => must(!hidden.length, hidden.join('; ')));
    await ctx.close();
    await runner.check('no errors', () => must(!errors.length, errors.join('\n')));
  } finally {
    if (browser) await browser.close();
    if (srv) await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.exit(runner.finish() ? 1 : 0);
}

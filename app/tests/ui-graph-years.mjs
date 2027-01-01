#!/usr/bin/env node
// UI test: the graphs in later years. What you write in 2028 is on the Planet, is marked and named, and the scales of years
// end with the year it is, not with the one in which this was made.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-graph-years-'));
const put = (rel, body) => {
  const file = path.join(dir, ...rel.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
};
put('books/w-soundings/meta.json', { id: 'w-soundings', title: 'The Northern Soundings', author: 'A. Pilot', year: 1850 });
for (const n of [1, 2, 3])
  put(`books/w-soundings/text/00${n}.json`, {
    id: `t-w-soundings-${n}`,
    title: `Chapter ${n}`,
    blocks: [{ id: `t-w-soundings-${n}:1`, kind: 'p', text: `The first words of chapter ${n}.` }],
    footnotes: [],
  });
put('memory/yours/2025-04-02-walk.md', '---\ntitle: A walk at low water\n---\n\nThe bar was dry.\n');
put('memory/yours/2028-03-02-ice.md', '---\ntitle: Ice in the harbour\n---\n\nIt bore a man.\n');
put('memory/yours/2028-12-30-lamps.md', '---\ntitle: Lamps on the quay\n---\n\nOne of them was out.\n');
put('memory/yours/2030-05-01-regatta.md', '---\ntitle: The regatta\n---\n\nStill to come.\n');

let srv = null,
  browser = null;
try {
  srv = await startRealServer({ archiveDir: dir });
  browser = await launchBrowser();
  const planet = {};
  let shown = null; // one graph at a time: five of them are too much for a slow computer
  const open = async name => {
    await shown?.close();
    const ctx = (shown = await browser.newContext({ viewport: { width: 900, height: 600 }, reducedMotion: 'reduce' }));
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage(),
      errors = [];
    page.setDefaultTimeout(60000);
    page.on('pageerror', e => errors.push(e.message));
    await page.clock.setFixedTime('2028-06-15T12:00:00');
    await page.addInitScript(() => addEventListener('message', e => e.data?.type === 'graph.ready' && (window.isReady = true)));
    await page.goto(`${srv.baseUrl}/ui/graphs/${name}/index.html?embed=1&hosted=1&calm=0&hour=12`, { waitUntil: 'commit' });
    await page.waitForFunction(() => window.isReady);
    must(!errors.length, errors.join(' | '));
    return page;
  };

  await runner.check('Planet: what you wrote this year is land, and is among what is marked', async () => {
    const page = (planet.page = await open('planet'));
    const { year, last, things, counted, at } = await page.evaluate(() => {
      const { W, S } = window.__planet,
        at = W.g.nodes.findIndex(n => n.label === 'Ice in the harbour');
      return { year: Math.floor(S.year), last: W.year[at], things: W.N, counted: W.yearTotals.at(-1), at };
    });
    must(at >= 0, 'the note is not in the graph');
    must(year === 2028 && last === 2028, `the land stands as in ${year}, and the note is of ${last}`);
    must(counted === things, `${counted} of ${things} things are counted`);
    // Near enough, everything there is gets its mark.
    await page.evaluate(
      id => window.postMessage({ type: 'graph.control', op: 'go', id }, '*'),
      await page.evaluate(i => (n => n.ref || n.id)(window.__planet.W.g.nodes[i]), at),
    );
    await page.waitForFunction(i => window.__planet.S.visRecs?.includes(i), at);
  });
  await runner.check('Planet: a year it does not tell apart is the nearest it does, and what is older stands', async () => {
    const { page } = planet;
    for (const [params, want] of [
      [{ to: 2010, over: 0 }, 2013],
      [{ to: 0, over: 0 }, 2013],
      [{ over: 0 }, 2028],
      [{ from: 2030, to: 2035, over: 0 }, 2028],
      [{ from: 2027, to: 2020, over: 0 }, 2020],
    ]) {
      const [year, books, at] = await page.evaluate(async params => {
        await window.graph.direct([{ agent: 'claude-code', verb: 'years', target: {}, params, reason: '' }]);
        const { W, S } = window.__planet,
          at = Math.floor(S.year) - 2013 + 1;
        return [Math.floor(S.year), W.massifYear.reduce((n, m) => n + m[at], 0), at];
      }, params);
      must(year === want && at > 0, `${JSON.stringify(params)} leads to ${year}`);
      must(books > 0, `in ${year} there is no land`);
    }
  });
  await runner.check('Cloisonné: the scale of years ends with this one', async () => {
    const page = await open('cloisonne');
    const [from, to] = await page.evaluate(() => ['.from', '.to'].map(s => document.querySelector('#scrub ' + s).textContent));
    must(from === '2013' && to === '2028', `${from} to ${to}`);
    // A pane is lit through a third of a year after its thing came.
    const lit = title =>
      page.evaluate(t => {
        const { W, view } = window.__cloisonne;
        return [W.yearF[W.g.nodes.findIndex(n => n.label === t)] + 0.35, view().year];
      }, title);
    for (const title of ['Ice in the harbour', 'Lamps on the quay', 'The regatta']) {
      const [from, year] = await lit(title);
      must(from <= year, `“${title}” would be lit through in ${from}, and it is ${year}`);
    }
    const said = await page.evaluate(async () => {
      await window.graph.direct([{ agent: 'claude-code', verb: 'time', target: null, params: { year: 2035 }, reason: '' }]);
      return window.graph.record().at(-1).said;
    });
    must(said === 'set the year scale to 2028', said);
    await page.evaluate(() =>
      window.graph.direct([{ agent: 'claude-code', verb: 'time', target: null, params: { year: 2025 }, reason: '' }]),
    );
    await page.waitForFunction(() => Math.floor(window.__cloisonne.view().year) === 2025);
    const [from25, year25] = await lit('A walk at low water');
    must(from25 <= year25, `what came in 2025 would be lit through in ${from25}, and 2025 is shown as ${year25}`);
    for (const [sweep, want] of [
      [[2020, 2026], 2026.999],
      [[2027, 2020], 2020.999],
      [[2020, 2031], 2028.999],
    ]) {
      const [target, rate] = await page.evaluate(async sweep => {
        await window.graph.direct([{ agent: 'claude-code', verb: 'time', target: null, params: { sweep, over: 4 }, reason: '' }]);
        return [window.__cloisonne.state.yearTarget, window.__cloisonne.state.yearRate];
      }, sweep);
      must(Math.abs(target - want) < 1e-6 && rate >= 0, `${sweep.join(' to ')} goes to ${target}, at ${rate}`);
    }
  });
  for (const name of ['celestial', 'murmuration', 'pixelfield']) await runner.check(`${name} is drawn`, () => open(name));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);

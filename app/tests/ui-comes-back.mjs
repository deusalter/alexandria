#!/usr/bin/env node
// UI test: going from place to place all day does not make the app grow. Every place is opened and left many times, and what
// the window then holds (elements, listeners, pages, memory) is counted after what nobody needs is thrown away. The first visits
// may fill what is kept on purpose; after that a visit leaves nothing behind.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchBrowser, createRunner, startRealServer, ALL_THEMES } from './ui-harness.mjs';
import { makeArchive, openWatched } from './helpers/still.mjs';

const runner = createRunner(), VISITS = 5;
const MAY = { nodes: 8, listeners: 0.9, documents: 0.3, kB: 60 }; // left behind by one visit, both times it is measured
let srv = null, browser = null, dir = null;

/** Goes there and back again and again; what each visit leaves behind, twice. */
async function comesBack(app, name, visit, visits = VISITS) {
  const at = [], home = async () => { await app.go('#library'); await app.quiet('Library', { rest: 120, moving: true }); };
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < visits; i++) { await visit(round * visits + i); await home(); }
    at.push(await app.held());
  }
  const each = Object.fromEntries(Object.keys(MAY).map((k) => [k, [1, 2].map((r) => Math.round(((at[r][k] - at[r - 1][k]) / visits) * 10) / 10)]));
  console.log(`  ${name}: a visit leaves ${Object.entries(each).map(([k, v]) => `${v.join(' and ')} ${k}`).join(', ')} (of ${at[2].nodes} nodes, ${at[2].listeners} listeners, ${at[2].documents} documents, ${at[2].kB} kB)`);
  const grows = Object.keys(MAY).filter((k) => Math.min(...each[k]) > MAY[k]);
  assert.deepEqual(grows, [], `every visit leaves something behind: ${grows.map((k) => `${each[k].join(' and ')} ${k}`).join(', ')}`);
}

try {
  dir = await makeArchive();
  srv = await startRealServer({ archiveDir: dir });
  browser = await launchBrowser({ args: ['--enable-precise-memory-info'] });
  const all = (folder, start) => fs.readdirSync(`${dir}/${folder}`).filter((f) => f.startsWith(start)).sort();
  const works = all('books', 'w-'), ms = all('manuscripts', 'ms-')[0];
  const there = (app, name, hash) => async (i) => { await app.go(typeof hash === 'function' ? hash(i) : hash); await app.quiet(name, { rest: 120, moving: true }); };

  const lanes = [
    [['A book’s details', `#library/${works[0]}/details`], ['The classics', '#library/classics'], ['Reader', `#reader/${works[0]}`], ['Twelve books, one after another', (i) => `#reader/${works[i % works.length]}`], ['Settings', '#settings'], ['Settings, archive', '#settings/archive'], ['Settings, keys', '#settings/keys']],
    [['Studio', `#studio/${ms}`], ['Export', `#export/${ms}`], ['Questions', `#questions/${ms}`], ['Sources', '#sources'], ['Your draft', '#bring-in'], ['Earlier days', '#days'], ['Discoveries', '#discovery']],
    [['Notes', '#human-memory'], ['A folder', '#human-memory/f/Harbours'], ['A note', '#human-memory/n/Harbours/Tides.md'], ['Templates', '#human-memory/templates'], ['Agents’ memory', '#agent-memory'], ['The morning page', '#morning'],
      ['Ask', async (app) => { await app.page.keyboard.press('@'); await app.page.locator('.dlg').first().waitFor(); await app.page.keyboard.press('Escape'); }],
      ['Search', async (app) => { await app.page.keyboard.press('/'); await app.page.waitForFunction(() => document.activeElement?.matches('input')); await app.page.keyboard.type('sea'); await app.quiet('Search', { rest: 120, moving: true }); await app.page.keyboard.press('Escape'); await app.page.keyboard.press('Escape'); }]],
  ];
  await Promise.all([
    ...lanes.map(async (places) => {
      const app = await openWatched(browser, srv);
      for (const [name, how] of places) await runner.check(`${name}: nothing is left behind`, () => comesBack(app, name, typeof how === 'function' && how.length && how.constructor.name === 'AsyncFunction' ? () => how(app) : there(app, name, how)));
      await runner.check(`${places[0][0]} … ${places.at(-1)[0]}: no errors`, async () => assert.deepEqual(app.errors, []));
      await app.context.close();
    }),
    (async () => {
      const app = await openWatched(browser, srv);
      const wear = (id) => app.page.evaluate(async (t) => { const { setTheme } = await import('/ui/js/themes.js'); setTheme(t); }, id);
      await runner.check('Every theme put on in turn: nothing is left behind', () => comesBack(app, 'All themes', async () => {
        for (const id of [...ALL_THEMES.slice(1), 'mordant']) { await wear(id); await app.quiet(id, { rest: 60, moving: true }); }
      }, 2));
      await runner.check('The Graph: nothing is left behind', () => comesBack(app, 'Graph', async () => {
        await app.go('#graph');
        await app.page.waitForFunction(() => document.getElementById('graph-host')?.dataset.state === 'ready', null, { timeout: 60000 });
      }, 3));
      await runner.check('themes and the Graph: no errors', async () => assert.deepEqual(app.errors, []));
      await app.context.close();
    })(),
  ]);
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(false);
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);

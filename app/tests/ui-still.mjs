#!/usr/bin/env node
// UI test: when you do nothing, the app does nothing. Every place is opened and left alone: soon no timer runs, no picture is
// asked for, nothing moves and nothing is sent, and nothing is set to begin again. The same for the server behind it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchBrowser, createRunner } from './ui-harness.mjs';
import { makeArchive, openWatched, startWatchedServer } from './helpers/still.mjs';

const runner = createRunner();
const report = process.env.ALEX_STILL_REPORT ? (line) => console.log(line) : () => {};
let srv = null, browser = null, dir = null;

/** Goes there and leaves it alone. */
async function still(app, name, hash) {
  await app.go(hash);
  const left = await app.quiet(name);
  const again = left.armed.filter((t) => t.what !== 'setTimeout').map((t) => `${t.what} ${t.ms} ms, ${t.at}`);
  report(`  ${name}: still to come ${left.armed.map((t) => `${t.what} ${t.ms} ${t.at}`).join('; ') || 'nothing'}`);
  assert.deepEqual(again, [], `${name} goes on: ${again.join('; ')}`);
}

try {
  dir = await makeArchive();
  srv = await startWatchedServer(dir);
  browser = await launchBrowser();
  const first = (folder, start) => fs.readdirSync(`${dir}/${folder}`).filter((f) => f.startsWith(start)).sort()[0];
  const ids = { work: first('books', 'w-'), ms: first('manuscripts', 'ms-') };

  const lanes = [
    [['Library', '#library'], ['A book’s details', `#library/${ids.work}/details`], ['The classics', '#library/classics'], ['Reader', `#reader/${ids.work}`], ['Settings', '#settings'], ['Settings, archive', '#settings/archive'], ['Settings, keys', '#settings/keys']],
    [['Studio', `#studio/${ids.ms}`], ['Export', `#export/${ids.ms}`], ['Questions', `#questions/${ids.ms}`], ['Sources', '#sources'], ['Your draft', '#bring-in'], ['Earlier days', '#days']],
    [['Notes', '#human-memory'], ['A folder', '#human-memory/f/Harbours'], ['A note', '#human-memory/n/Harbours/Tides.md'], ['Templates', '#human-memory/templates'], ['Agents’ memory', '#agent-memory'], ['Discoveries', '#discovery'], ['The morning page', '#morning']],
  ];
  await Promise.all(lanes.map(async (places) => {
    const app = await openWatched(browser, srv);
    for (const [name, hash] of places) await runner.check(`${name} is still`, () => still(app, name, hash));
    await runner.check(`${places[0][0]} … ${places.at(-1)[0]}: no errors`, async () => assert.deepEqual(app.errors, []));
    await app.context.close();
  }));

  await runner.check('the Graph is still at rest, and nothing of it goes on when you have left', async () => {
    const app = await openWatched(browser, srv, { address: '#library', viewport: { width: 420, height: 300 } });
    // The real thing rests twenty seconds after you last moved; here after a third of one.
    await app.page.evaluate(async () => {
      const { GRAPHS } = await import('/ui/js/places/graph.js'), { store } = await import('/ui/js/store.js'), { url } = GRAPHS.planet;
      GRAPHS.planet.url = () => url() + '&calm=0.3';
      store.set('graph.mordant', 'planet');
    });
    await app.go('#graph');
    await app.page.waitForFunction(() => document.getElementById('graph-host')?.dataset.state === 'ready', null, { timeout: 60000 });
    await still(app, 'Graph', '#graph');
    await still(app, 'Library after the Graph', '#library');
    await app.context.close();
  });

  await runner.check('the server is still', async () => {
    const { armed, spawned } = await srv.goesOn();
    report(`  server: ${armed.map((t) => `${t.every ? 'every' : 'in'} ${t.ms} ms ${t.at}`).join('; ')}`);
    const often = armed.filter((t) => t.every && t.ms < 15 * 60000).map((t) => `every ${t.ms / 1000} s, ${t.at}`);
    assert.deepEqual(often, [], `the server wakes ${often.join('; ')}`);
    assert.deepEqual(spawned, [], `it started ${spawned.join(', ')}`);
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);

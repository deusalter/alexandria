#!/usr/bin/env node
// UI test: when you do nothing, the app does nothing. Every place is opened and left alone: soon no timer runs, no picture is
// asked for, nothing moves and nothing is sent, and nothing is set to begin again.
// Graph at rest, external changes, Ask, and archive-check stillness are in ui-still-b.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchBrowser, createRunner, startRealServer } from './ui-harness.mjs';
import { makeArchive, openWatched, still } from './helpers/still.mjs';

const runner = createRunner();
let srv = null, browser = null, dir = null;

try {
  dir = await makeArchive();
  [srv, browser] = await Promise.all([startRealServer({ archiveDir: dir }), launchBrowser()]);
  const first = (folder, start) => fs.readdirSync(`${dir}/${folder}`).filter((f) => f.startsWith(start)).sort()[0];
  const ids = { work: first('books', 'w-'), ms: first('manuscripts', 'ms-') };

  const lanes = [
    [['Library', '#library'], ['A book’s details', `#library/${ids.work}/details`], ['The classics', '#library/classics'], ['Reader', `#reader/${ids.work}`], ['Settings', '#settings'], ['Settings, archive', '#settings/archive'], ['Settings, keys', '#settings/keys']],
    [['Studio', `#studio/${ids.ms}`], ['Export', `#export/${ids.ms}`], ['Questions', `#questions/${ids.ms}`], ['Sources', '#sources'], ['Your draft', '#bring-in'], ['Earlier days', '#days']],
    [['Notes', '#human-memory'], ['A folder', '#human-memory/f/Harbours'], ['A note', '#human-memory/n/Harbours/Tides.md'], ['Templates', '#human-memory/templates'], ['The morning page', '#morning']],
  ];
  await Promise.all(lanes.map(async (places) => {
    const app = await openWatched(browser, srv);
    for (const [name, hash] of places) await runner.check(`${name} is still`, () => still(app, name, hash));
    await runner.check(`${places[0][0]} … ${places.at(-1)[0]}: no errors`, async () => assert.deepEqual(app.errors, []));
    await app.context.close();
  }));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(false);
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);

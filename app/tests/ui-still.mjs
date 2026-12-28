#!/usr/bin/env node
// UI test: when you do nothing, the app does nothing. Every place is opened and left alone: soon no timer runs, no picture is
// asked for, nothing moves and nothing is sent, and nothing is set to begin again.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchBrowser, createRunner, startRealServer } from './ui-harness.mjs';
import { makeArchive, openWatched, still } from './helpers/still.mjs';

const runner = createRunner();
let srv = null, browser = null, dir = null;


try {
  dir = await makeArchive();
  srv = await startRealServer({ archiveDir: dir });
  browser = await launchBrowser();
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

  // Notes can open to a folder or the last note. The files written below belong to the daybook.
  const days = '#human-memory/daybook';
  // An entry written by another program: the window is told of it, and keeps it until you are done.
  const elsewhere = async (app, title) => {
    const before = await app.page.evaluate(() => window.__told || 0), slug = title.toLowerCase().replaceAll(' ', '-');
    fs.writeFileSync(path.join(dir, 'memory', 'yours', `2026-03-04-${slug}.md`), `---\ntitle: ${title}\ndate: 2026-03-04\n---\n\nThe chain lay bare.\n`);
    await app.page.waitForFunction((n) => (window.__told || 0) > n, before, { timeout: 10000 });
  };
  const shows = (app, title) => app.page.waitForFunction((t) => document.getElementById('main').textContent.toLowerCase().includes(t.toLowerCase()), title, { timeout: 10000 });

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
    await elsewhere(app, 'The buoy came back');
    await app.quiet('Graph, after something came');
    await app.go(days); await shows(app, 'The buoy came back');
    await still(app, 'Library after the Graph', '#library');
    await app.context.close();
  });

  await runner.check('what comes from elsewhere waits for you without looking again and again', async () => {
    const app = await openWatched(browser, srv, { address: days });
    await app.page.route('**/api/agents', (r) => r.fulfill({ json: { agents: [{ id: 'claude', name: 'Claude', installed: true, supported: true }] } })); // one to ask, on any computer; nothing is asked
    await app.quiet('Notes');
    await app.page.keyboard.press('Escape'); // out of today, where the caret is
    await app.page.keyboard.press('@');
    await app.page.locator('.dl-line').fill('What was the tide'); // Ask is open over your days
    await elsewhere(app, 'The harbour at low water');
    await app.quiet('Notes with Ask open, after something came');
    assert.equal(await app.page.evaluate(() => document.getElementById('main').textContent.toLowerCase().includes('the harbour at low water')), false, 'the page was drawn again under your hands');
    await app.page.keyboard.press('Escape');
    await shows(app, 'The harbour at low water');
    await app.quiet('Notes, after it was shown');
    // What you did last ends a little after you did it: a field that goes when it is saved. It is not missed.
    await app.page.evaluate(() => { document.getElementById('main').append(document.createElement('textarea')); });
    await elsewhere(app, 'The ebb began early');
    await app.quiet('Notes with a field open');
    await app.page.evaluate(() => {
      const key = () => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter' }));
      key(); window.__later(key, 900); window.__later(() => document.querySelector('#main > textarea').remove(), 1200);
    });
    await shows(app, 'The ebb began early');
    await app.context.close();
  });

  await runner.check('what came while you began something is read once when you are done', async () => {
    const app = await openWatched(browser, srv, { address: days });
    await app.page.route('**/api/agents', (r) => r.fulfill({ json: { agents: [{ id: 'claude', name: 'Claude', installed: true, supported: true }] } }));
    await app.quiet('Notes');
    let reads = 0, go;
    const held = new Promise((r) => { go = r; });
    await app.page.route('**/api/corpus.js*', async (r) => { if (++reads === 1) await held; await r.continue(); });
    const asked = app.page.waitForRequest('**/api/corpus.js*');
    await elsewhere(app, 'The first of two');
    await asked; // it is being read, and you begin a question
    await app.page.keyboard.press('Escape'); // out of today, where the caret is
    await app.page.keyboard.press('@');
    await app.page.locator('.dl-line').fill('What was the tide');
    await elsewhere(app, 'The second of two');
    await new Promise((r) => setTimeout(r, 600));
    go();
    await app.quiet('Notes with Ask open, after two things came');
    reads = 0;
    await app.page.keyboard.press('Escape');
    await shows(app, 'The second of two');
    await app.quiet('Notes, after both were shown');
    assert.equal(reads, 1, 'times it was read');
    await app.context.close();
  });

  await runner.check('a note open for reading shows an edit from another program, then rests', async () => {
    const app = await openWatched(browser, srv, { address: '#human-memory/n/Harbours/Tides.md' });
    try {
      await shows(app, 'Twice a day');
      await app.quiet('A note before the change');
      fs.writeFileSync(path.join(dir, 'memory', 'notes', 'Harbours', 'Tides.md'), '# Tides\n\nThe flood began at noon.\n');
      await shows(app, 'The flood began at noon');
      await app.quiet('A note after the change');
    } finally { await app.context.close(); }
  });

  await runner.check('a file that needs a look is not asked after while you write', async () => {
    const app = await openWatched(browser, srv, { address: `#studio/${ids.ms}` });
    await app.quiet('Studio');
    fs.writeFileSync(path.join(dir, 'memory', 'yours', '2026-03-07.json'), ''); // an entry of which nothing is left
    const asked = app.page.waitForResponse((r) => r.url().endsWith('/api/archive/check'));
    await fetch(`${srv.baseUrl}/api/archive/check`, { method: 'POST', headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: '{}' });
    await asked;
    await still(app, 'Studio, when a file needs a look', `#studio/${ids.ms}`);
    await app.go('#library');
    await app.page.waitForSelector('#toast:not([hidden]) >> text=needs a look');
    await app.context.close();
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(false);
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);

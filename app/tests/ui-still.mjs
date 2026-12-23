#!/usr/bin/env node
// UI test: when you do nothing, the app does nothing. Every place is opened and left alone: soon no timer runs, no picture is
// asked for, nothing moves and nothing is sent, and nothing is set to begin again.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ALL_THEMES, launchBrowser, createRunner, startRealServer } from './ui-harness.mjs';
import { makeArchive, openWatched } from './helpers/still.mjs';

const runner = createRunner();
let srv = null, browser = null, dir = null;

const SOON = 5000; // what comes within five seconds is waited for
const ONCE = /^setTimeout 6000 js\/main\.js/; // asks once, soon after the start, what the check of your files found
const name1 = (t) => `${t.what} ${t.ms} ${t.at}`;

/** Goes there and leaves it alone. What is still to come may come once: it is waited for, and must not be set again. */
async function still(app, name, hash) {
  await app.go(hash);
  let left = (await app.quiet(name)).armed;
  const long = left.filter((t) => (t.what !== 'setTimeout' || t.ms > SOON) && !ONCE.test(name1(t))).map(name1);
  assert.deepEqual(long, [], `${name} goes on: ${long.join('; ')}`);
  const soon = left.filter((t) => t.ms <= SOON);
  if (soon.length) {
    await new Promise((r) => setTimeout(r, Math.max(...soon.map((t) => t.ms))));
    left = (await app.quiet(name)).armed.filter((t) => !ONCE.test(name1(t)));
    assert.deepEqual(left.map(name1), [], `${name} goes on: ${left.map(name1).join('; ')}`);
  }
}

try {
  dir = await makeArchive();
  srv = await startRealServer({ archiveDir: dir });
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

  // Each theme has drawings and scripts of its own.
  await Promise.all([0, 1].map(async (half) => {
    const app = await openWatched(browser, srv);
    for (const id of ALL_THEMES.slice(1).filter((_, i) => i % 2 === half)) {
      await runner.check(`${id} is still`, async () => {
        await app.page.evaluate(async (t) => { const { setTheme } = await import('/ui/js/themes.js'); setTheme(t); }, id);
        for (const [name, hash] of [['Library', '#library'], ['Reader', `#reader/${ids.work}`], ['Studio', `#studio/${ids.ms}`]]) await still(app, `${id}, ${name}`, hash);
        assert.equal(await app.page.evaluate(() => document.documentElement.dataset.theme), id);
        assert.deepEqual(app.errors.splice(0), []);
      });
    }
    await app.context.close();
  }));

  // An entry written by another program: the window is told of it, and keeps it until you are done.
  const elsewhere = async (app, title) => {
    const before = await app.page.evaluate(() => window.__told || 0), slug = title.toLowerCase().replaceAll(' ', '-');
    fs.writeFileSync(path.join(dir, 'memory', 'yours', `2026-03-04-${slug}.md`), `---\ntitle: ${title}\ndate: 2026-03-04\n---\n\nThe chain lay bare.\n`);
    await app.page.waitForFunction((n) => (window.__told || 0) > n, before, { timeout: 10000 });
  };
  const shows = (app, title) => app.page.waitForFunction((t) => document.getElementById('main').innerText.toLowerCase().includes(t.toLowerCase()), title, { timeout: 10000 });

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
    await app.go('#human-memory'); await shows(app, 'The buoy came back');
    await still(app, 'Library after the Graph', '#library');
    await app.context.close();
  });

  await runner.check('what comes from elsewhere waits for you without looking again and again', async () => {
    const app = await openWatched(browser, srv, { address: '#human-memory' });
    await app.page.route('**/api/agents', (r) => r.fulfill({ json: { agents: [{ id: 'claude', name: 'Claude', installed: true, supported: true }] } })); // one to ask, on any computer; nothing is asked
    await app.quiet('Notes');
    await app.page.keyboard.press('@');
    await app.page.locator('.dl-line').fill('What was the tide'); // Ask is open over your days
    await elsewhere(app, 'The harbour at low water');
    await app.quiet('Notes with Ask open, after something came');
    assert.equal(await app.page.evaluate(() => document.getElementById('main').innerText.toLowerCase().includes('the harbour at low water')), false, 'the page was drawn again under your hands');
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

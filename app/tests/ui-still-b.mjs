#!/usr/bin/env node
// UI test (part B of ui-still.mjs): Graph at rest, external changes waiting while you act, live note edits, and archive-check stillness.
import { DAYBOOK } from './helpers/daybook.mjs';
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
  const ids = { ms: first('manuscripts', 'ms-') };

  const alone = async (options, work) => {
    const app = await openWatched(browser, srv, options);
    try { await work(app); } finally { await app.context.close(); }
  };

  const elsewhere = async (app, title) => {
    const before = await app.page.evaluate(() => window.__told || 0), slug = title.toLowerCase().replaceAll(' ', '-');
    fs.writeFileSync(path.join(dir, 'memory', 'yours', `2026-03-04-${slug}.md`), `---\ntitle: ${title}\ndate: 2026-03-04\n---\n\nThe chain lay bare.\n`);
    await app.page.waitForFunction((n) => (window.__told || 0) > n, before, { timeout: 10000 });
  };
  const shows = (app, title) => app.page.waitForFunction((t) => document.getElementById('main').textContent.toLowerCase().includes(t.toLowerCase()), title, { timeout: 10000 });

  await runner.check('the Graph is still at rest, and nothing of it goes on when you have left', () => alone({ address: '#library', viewport: { width: 420, height: 300 } }, async app => {
    await app.page.evaluate(async () => {
      const { GRAPHS } = await import('/ui/js/places/graph.js'), { store } = await import('/ui/js/store.js'), { url } = GRAPHS.planet;
      GRAPHS.planet.url = () => url() + '&calm=0.3';
      store.set('graph.of.mordant', 'planet');
    });
    await app.go('#graph');
    await app.page.waitForFunction(() => document.getElementById('graph-host')?.dataset.state === 'ready', null, { timeout: 60000 });
    await still(app, 'Graph', '#graph');
    await elsewhere(app, 'The buoy came back');
    await app.quiet('Graph, after something came');
    await app.go(DAYBOOK); await shows(app, 'The buoy came back');
    await still(app, 'Library after the Graph', '#library');
  }));

  await runner.check('what comes from elsewhere waits for you without looking again and again', () => alone({ address: DAYBOOK }, async app => {
    await app.page.route('**/api/agents', (r) => r.fulfill({ json: { agents: [{ id: 'claude', name: 'Claude', installed: true, supported: true }] } }));
    await app.quiet('Notes');
    await app.page.keyboard.press('Escape');
    await app.page.keyboard.press('@');
    await app.page.locator('.dl-line').fill('What was the tide');
    await elsewhere(app, 'The harbour at low water');
    await app.quiet('Notes with Ask open, after something came');
    assert.equal(await app.page.evaluate(() => document.getElementById('main').textContent.toLowerCase().includes('the harbour at low water')), false, 'the page was drawn again under your hands');
    await app.page.keyboard.press('Escape');
    await shows(app, 'The harbour at low water');
    await app.quiet('Notes, after it was shown');
    await app.page.evaluate(() => { document.getElementById('main').append(document.createElement('textarea')); });
    await elsewhere(app, 'The ebb began early');
    await app.quiet('Notes with a field open');
    await app.page.evaluate(() => {
      const key = () => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter' }));
      key(); window.__later(key, 900); window.__later(() => document.querySelector('#main > textarea').remove(), 1200);
    });
    await shows(app, 'The ebb began early');
  }));

  await runner.check('what came while you began something is read once when you are done', () => alone({ address: DAYBOOK }, async app => {
    await app.page.route('**/api/agents', (r) => r.fulfill({ json: { agents: [{ id: 'claude', name: 'Claude', installed: true, supported: true }] } }));
    await app.quiet('Notes');
    let reads = 0, go;
    const held = new Promise((r) => { go = r; });
    await app.page.route('**/api/corpus.js*', async (r) => { if (++reads === 1) await held; await r.continue(); });
    const asked = app.page.waitForRequest('**/api/corpus.js*');
    await elsewhere(app, 'The first of two');
    await asked;
    await app.page.keyboard.press('Escape');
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
  }));

  await runner.check('a note open for reading shows an edit from another program, then rests', () => alone({ address: '#human-memory/n/Harbours/Tides.md' }, async app => {
    await shows(app, 'Twice a day');
    await app.quiet('A note before the change');
    fs.writeFileSync(path.join(dir, 'memory', 'notes', 'Harbours', 'Tides.md'), '# Tides\n\nThe flood began at noon.\n');
    await shows(app, 'The flood began at noon');
    await app.quiet('A note after the change');
  }));

  await runner.check('a file that needs a look is not asked after while you write', () => alone({ address: `#studio/${ids.ms}` }, async app => {
    await app.quiet('Studio');
    fs.writeFileSync(path.join(dir, 'memory', 'yours', '2026-03-07.json'), '');
    const asked = app.page.waitForResponse((r) => r.url().endsWith('/api/archive/check'));
    await fetch(`${srv.baseUrl}/api/archive/check`, { method: 'POST', headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: '{}' });
    await asked;
    await still(app, 'Studio, when a file needs a look', `#studio/${ids.ms}`);
    await app.go('#library');
    await app.page.waitForSelector('#toast:not([hidden]) >> text=needs a look');
  }));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(false);
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);

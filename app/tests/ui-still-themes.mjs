#!/usr/bin/env node
// UI test: every theme is still when you do nothing (ui-still.mjs opens all places, in Mordant). Each has drawings and scripts of its own.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ALL_THEMES, launchBrowser, createRunner, startRealServer } from './ui-harness.mjs';
import { makeArchive, openWatched, still } from './helpers/still.mjs';

const runner = createRunner();
let srv = null, browser = null, dir = null;
try {
  dir = await makeArchive();
  srv = await startRealServer({ archiveDir: dir });
  browser = await launchBrowser();
  const first = (folder, start) => fs.readdirSync(`${dir}/${folder}`).filter((f) => f.startsWith(start)).sort()[0];
  const ids = { work: first('books', 'w-'), ms: first('manuscripts', 'ms-') };
  await Promise.all([0, 1, 2].map(async (third) => {
    const app = await openWatched(browser, srv);
    for (const id of ALL_THEMES.slice(1).filter((_, i) => i % 3 === third)) {
      await runner.check(`${id} is still`, async () => {
        await app.page.evaluate(async (t) => { const { setTheme } = await import('/ui/js/themes.js'); setTheme(t); }, id);
        for (const [name, hash] of [['Library', '#library'], ['Reader', `#reader/${ids.work}`], ['Studio', `#studio/${ids.ms}`]]) await still(app, `${id}, ${name}`, hash);
        assert.equal(await app.page.evaluate(() => document.documentElement.dataset.theme), id);
        assert.deepEqual(app.errors.splice(0), []);
      });
    }
    await app.context.close();
  }));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(false);
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);

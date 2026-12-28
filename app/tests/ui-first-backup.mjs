// An actual import in an invented archive. Only the native directory picker is a stand-in.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'first-backup-'));
const browser = await launchBrowser(), runner = createRunner();
const offer = '.lib-backup';
const add = (p, name) => p.evaluate(async title => {
  const { add } = await import('/ui/js/adding.js');
  const file = new File(['# ' + title + '\n\nThe last of the fishing boats returned at dusk, and the water was still.'], 'Soundings.md');
  add([{ file }]);
}, name);

async function open(dir, choice) {
  const server = await startRealServer({ archiveDir: dir, keepArchive: true });
  const c = await browser.newContext({ reducedMotion: 'reduce' });
  await authenticateContext(c, server);
  await c.addInitScript(folder => {
    window.alexandriaDesktop = { isDesktop: true, chooseFolder: async () => { window.chose = true; return folder; }, onMenuAction: () => () => {}, getState: async () => ({}) };
  }, choice);
  const p = await c.newPage();
  p.setDefaultTimeout(15000);
  await p.goto(server.baseUrl + '/ui/index.html?nohint#library');
  await p.waitForSelector('.page.library');
  return { p, stop: async () => { await c.close(); await server.stop(false); } };
}

try {
  for (const what of ['Close', 'Cancel', 'Choose']) {
    await runner.check('first import, ' + what + ', and a second start', async () => {
      const dir = path.join(root, what), folder = path.join(root, what + '-backups');
      await fs.mkdir(dir);
      await fs.mkdir(folder);
      const first = await open(dir, what === 'Cancel' ? null : folder);
      try {
        const { p } = first;
        await add(p, 'The harbour beyond the old road where the boats waited all winter and nobody had been seen since the first snow');
        await p.locator(offer).getByText('Choose a folder').waitFor();
        await p.evaluate(() => AX.render());
        await p.locator(offer).getByText('Choose a folder').waitFor();
        assert.ok(await p.evaluate(() => {
          const box = selector => document.querySelector(selector).getBoundingClientRect();
          return box('.shelf').bottom <= box('.lib-backup').top && box('.lib-backup').bottom <= box('.lib-hand').top;
        }), 'a line clear of both shelf and title');
        assert.equal(await p.evaluate(() => !!window.chose), false);
        await p.locator(offer).getByText(what === 'Close' ? 'Close' : 'Choose a folder').press('Enter');
        if (what === 'Choose') await p.locator('#toast').getByText('Daily backups are on.').waitFor();
        await p.evaluate(() => AX.store.settled());
        assert.equal(await p.evaluate(() => !!window.chose), what !== 'Close');
        assert.equal((await fs.readdir(folder)).filter(f => f.endsWith('.zip')).length, what === 'Choose' ? 1 : 0);
        const state = JSON.parse(await fs.readFile(path.join(dir, 'state.json'), 'utf8'));
        assert.equal(state['backup.offered'], true);
      } finally { await first.stop(); }
      const next = await open(dir, folder);
      try {
        const { p } = next;
        assert.equal(await p.evaluate(() => AX.store.get('backup.offered')), true);
        await p.evaluate(async () => { const { offerBackup } = await import('/ui/js/no-backup.js'); offerBackup(); });
        assert.equal(await p.locator(offer).getByText('Choose a folder').count(), 0);
      } finally { await next.stop(); }
    });
  }
} finally {
  await browser.close();
  await fs.rm(root, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);

#!/usr/bin/env node
// UI test: a card of a canvas from Obsidian names a note that is called something else here. It leads to that note, and what you write there is kept.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { importObsidianVault } from '../server/notes/obsidian.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), errors = [], must = (ok, what) => { if (!ok) throw new Error(what); };
const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-names-'));
let srv = null, browser = null;
try {
  if (process.platform === 'win32') console.log('SKIP: no such file can be made here');
  else {
    fs.writeFileSync(path.join(vault, 'What is time?.md'), 'It passes.\n');
    fs.writeFileSync(path.join(vault, 'Board.canvas'), JSON.stringify({ nodes: [{ id: 'a', type: 'file', file: 'What is time?.md', x: 0, y: 0, width: 300, height: 200 }], edges: [] }));
    srv = await startRealServer();
    await importObsidianVault(srv.archiveDir, { vaultPath: vault });
    browser = await launchBrowser();
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(context, srv);
    const page = await context.newPage(), here = () => page.evaluate(() => decodeURIComponent(location.hash));
    page.setDefaultTimeout(20000);
    page.on('pageerror', (e) => errors.push(e.message));
    const at = async (place) => { await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/${place}`); await page.reload(); };
    await runner.check('the card has the words of its note, and leads to it', async () => {
      await at('Board.canvas');
      await page.getByText('It passes.').waitFor();
      must((await page.locator('.cv-file-title').getAttribute('href')).endsWith('/What%20is%20time.md'), await page.locator('.cv-file-title').getAttribute('href'));
    });
    await runner.check('the old address goes to the note as it is called here, and what you write there is in its file', async () => {
      await at(encodeURIComponent('What is time?.md'));
      await page.locator('.sheet .md-block', { hasText: 'It passes.' }).click();
      must((await here()) === '#human-memory/n/What is time.md', await here());
      await page.waitForSelector('.md-edit:focus');
      await page.keyboard.press('End');
      await page.keyboard.type(' And it stays.');
      await waitForCondition(() => fs.readFileSync(path.join(srv.archiveDir, 'memory/notes/What is time.md'), 'utf8') === 'It passes. And it stays.\n', 'it was not saved');
    });
    await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
  }
} finally {
  await browser?.close();
  await srv?.stop();
  fs.rmSync(vault, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);

#!/usr/bin/env node
// UI test: Multiline %% comments stay hidden in reading, unresolved [[links]] are visually distinct, and clicking one opens the new note ready to type.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  const put = (rel, text) => {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
  };

  put('Harbour/Existing.md', '# Existing\n\nAlready written.\n');
  put('Harbour/Index.md', '# Index\n\nReal [[Existing]] and missing [[New Shoal]]. Inline %%inline secret%% stays out.\n\n%%\nMultiline Obsidian comment\nmust stay hidden in reading.\n%%\n\nVisible closing line.\n');

  must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', e => errors.push(e.message));

  await runner.check('multiline %% comments are hidden in reading while preserved on disk, and missing links look distinct and focus the body on click', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/${encodeURIComponent('Harbour/Index.md')}`);
    await page.waitForSelector('.sheet a.wl.new');

    const info = await page.evaluate(() => {
      const sheet = document.querySelector('.sheet');
      const real = [...sheet.querySelectorAll('a.wl')].find(a => a.textContent.trim() === 'Existing');
      const miss = sheet.querySelector('a.wl.new');
      return {
        visibleText: sheet.innerText,
        realColor: getComputedStyle(real).color,
        missColor: getComputedStyle(miss).color,
        missStyle: getComputedStyle(miss).textDecorationStyle,
      };
    });
    must(!info.visibleText.includes('inline secret'), 'inline comment leaked');
    must(!info.visibleText.includes('Multiline Obsidian comment'), 'multiline %% comment leaked into reading: ' + info.visibleText);
    must(info.visibleText.includes('Visible closing line.'), 'visible text missing');
    must(info.realColor !== info.missColor && info.missStyle === 'dashed', 'unresolved link not visually distinct: ' + JSON.stringify(info));

    // Clicking [[New Shoal]] creates it and puts the cursor right in the body ready to type!
    await page.locator('.sheet a.wl.new').click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).endsWith('/Harbour/New Shoal.md'));
    await page.waitForSelector('.md-edit:focus');
    await page.keyboard.type('First sounding on the new shoal.');
    await waitForCondition(
      () => fs.existsSync(path.join(root, 'Harbour/New Shoal.md')) && fs.readFileSync(path.join(root, 'Harbour/New Shoal.md'), 'utf8').includes('First sounding on the new shoal.'),
      'typing right after clicking unresolved link did not save into new note',
    );
    // Original multiline %% comment stays intact on disk
    must(fs.readFileSync(path.join(root, 'Harbour/Index.md'), 'utf8').includes('Multiline Obsidian comment'), 'multiline comment stripped from file');
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);

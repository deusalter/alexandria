#!/usr/bin/env node
// UI test: Backlinks count at the head of a note, one press turns the margin to Linked from at the top
// (and back to Links out), and backlinks appear and open in Studio Beside too.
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

  const msDir = path.join(srv.archiveDir, 'manuscripts', 'ms-harbour');
  fs.mkdirSync(msDir, { recursive: true });
  fs.writeFileSync(path.join(msDir, 'manuscript.json'), JSON.stringify({ id: 'ms-harbour', title: 'The Harbour', kind: 'novel', parts: [], chapters: [{ n: 1, title: 'First Light', file: '01.md' }] }));
  fs.writeFileSync(path.join(msDir, '01.md'), 'See [[Clara]] along the pier.\n');

  // Clara has many outgoing links (pushing backlinks below the fold) AND 3 incoming backlinks
  put('Characters/Clara.md', '# Clara\n\nWorks at [[Old Foundry]], visits [[North Quay]], repairs [[Brass Astrolabe]], reads [[Optics]], watches [[Harbour Lantern]], and writes [[Ledger]].\n');
  for (const name of ['Old Foundry', 'North Quay', 'Brass Astrolabe', 'Optics', 'Harbour Lantern', 'Ledger']) {
    put(`Places/${name}.md`, `# ${name}\n\nLong enough description for ${name} to fill a full preview card in the right margin beside the note.\n`);
  }
  put('Scenes/Scene 01.md', '# Scene 01\n\n[[Clara]] calibrates the crown glass before dawn.\n');
  put('Scenes/Scene 02.md', '# Scene 02\n\nThe guild threatens [[Clara]] over the wharf lease.\n');
  put('Scenes/Scene 03.md', '# Scene 03\n\n[[Clara]] signs the harbour ledger in frost.\n');

  srv = await srv.restart();
  must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', e => errors.push(e.message));

  await runner.check('head shows backlink count and one press turns the margin to Linked from at the top', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/Characters/Clara.md`);
    await page.waitForSelector('.ns-back-count');
    must((await page.textContent('.ns-back-count')).trim() === '3 backlinks', 'wrong count: ' + (await page.textContent('.ns-back-count')));

    // Press the backlink count: margin turns to Linked from at the top (hiding outgoing cards)
    await page.locator('.ns-back-count').click();
    await page.waitForSelector('.mg-switch');
    const turned = await page.evaluate(() => {
      const from = document.querySelector('.mg .mg-from'), side = document.querySelector('.nt-side');
      return {
        pressed: document.querySelector('.ns-back-count')?.getAttribute('aria-pressed'),
        outgoingCount: document.querySelectorAll('.mg .mg-to').length,
        incomingCount: document.querySelectorAll('.mg .mg-from').length,
        inView: from && from.getBoundingClientRect().top < side.getBoundingClientRect().bottom,
      };
    });
    must(turned.pressed === 'true', 'aria-pressed not true');
    must(turned.outgoingCount === 0, 'outgoing links still shown in incoming mode: ' + turned.outgoingCount);
    must(turned.incomingCount === 3, 'missing incoming links: ' + turned.incomingCount);
    must(turned.inView, 'Linked from did not move into sight at the top of the margin');

    // Pressing Links out flips back to outgoing links
    await page.locator('.mg-switch').click();
    await page.waitForSelector('.mg .mg-to');
    must((await page.getAttribute('.ns-back-count', 'aria-pressed')) === 'false', 'did not return to outgoing mode');
  });

  await runner.check('backlinks show and open inside Studio Beside', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=proof&light=night#studio/ms-harbour/01`);
    await page.waitForSelector('.cm-content');
    // Follow [[Clara]] in the Studio editor or open Beside
    await page.evaluate(async () => {
      const { state } = await import('/ui/js/state.js');
      state.place?.desk?.showNote?.('Characters/Clara.md');
    });
    // Fallback if showNote is on another branch: click the wikilink in the editor
    const hasBeside = await page.locator('.note-beside').count();
    if (!hasBeside) {
      await page.locator('.cm-content').getByText('Clara').first().click();
    }
    await page.waitForSelector('.note-beside .ns-back-count');
    must((await page.textContent('.note-beside .ns-back-count')).trim() === '3 backlinks', 'missing count in Beside');
    await page.waitForSelector('.note-beside .ns-backlinks .ns-bl');
    must((await page.locator('.note-beside .ns-backlinks .ns-bl').count()) === 3, 'missing backlinks in Beside');

    // Clicking a backlink in Beside opens that note inside Beside (without leaving Studio!)
    await page.locator('.note-beside .ns-backlinks .ns-bl', { hasText: 'Scene 01' }).click();
    await waitForCondition(async () => (await page.textContent('.note-beside')).includes('crown glass'), 'clicking backlink in Beside did not open Scene 01 in Beside');
    must(await page.evaluate(() => location.hash.startsWith('#studio/ms-harbour')), 'clicking backlink left Studio');
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);

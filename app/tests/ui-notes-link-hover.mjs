#!/usr/bin/env node
// UI test: Hovering a resolved [[wikilink]] in Notes shows a quiet preview slip (including #Heading and #^block targets), stays clear of clicks and editing, and dismisses cleanly.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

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

  put('Harbour/Clara Fenwick.md', '# Clara Fenwick\n\nMaster lens grinder at North Quay.\n\n## Winter Fog\n\nTested crown and flint prisms at dusk.\n\nFocal ratio kept at f/2.4. ^lens-formula\n');
  put('Harbour/Survey.md', '# Survey\n\nSee [[Clara Fenwick]], section [[Clara Fenwick#Winter Fog]], block [[Clara Fenwick#^lens-formula]], and missing [[Nowhere]].\n');

  must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', e => errors.push(e.message));

  await runner.check('hovering a resolved wikilink previews the note, heading, or block and dismisses on leave, Escape, or click', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/${encodeURIComponent('Harbour/Survey.md')}`);
    await page.waitForSelector('.sheet a.wl');

    // 1. Hover bare link -> shows title, folder, and opening text
    const bare = page.locator('.sheet a.wl', { hasText: 'Clara Fenwick' }).first();
    await bare.hover();
    await page.waitForSelector('.wl-hover');
    const bareText = await page.locator('.wl-hover').innerText();
    must(bareText.includes('Clara Fenwick') && bareText.includes('Harbour') && bareText.includes('Master lens grinder'), 'bare hover preview wrong: ' + bareText);

    // Dismiss on Escape
    await page.keyboard.press('Escape');
    await page.waitForSelector('.wl-hover', { state: 'detached' });

    // 2. Hover heading link -> shows that heading section
    const heading = page.locator('.sheet a.wl', { hasText: 'Winter Fog' }).first();
    await heading.hover();
    await page.waitForSelector('.wl-hover');
    const headingText = await page.locator('.wl-hover').innerText();
    must(headingText.includes('Tested crown and flint prisms'), 'heading hover preview wrong: ' + headingText);

    // 3. Hover block link -> shows that block
    const block = page.locator('.sheet a.wl', { hasText: 'lens-formula' }).first();
    await block.hover();
    await page.waitForFunction(() => document.querySelector('.wl-hover')?.innerText.includes('Focal ratio kept at f/2.4'));

    // 4. Hovering a missing link (.wl.new) does NOT open a hover card
    await page.keyboard.press('Escape');
    await page.locator('.sheet a.wl.new').hover();
    await page.waitForTimeout(450);
    must((await page.locator('.wl-hover').count()) === 0, 'missing link opened hover card');

    // 5. Clicking a resolved link still navigates cleanly and removes any hover card
    await bare.hover();
    await page.waitForSelector('.wl-hover');
    await bare.click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).endsWith('/Clara Fenwick.md'));
    must((await page.locator('.wl-hover').count()) === 0, 'hover card lingered after navigation');
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);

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
  const filler = tag =>
    Array.from({ length: 20 }, (_, i) => `Paragraph ${tag}-${i + 1}: soundings taken along the breakwater wall during the turn of the tide.`).join('\n\n');
  put(
    'Harbour/Long Log.md',
    [
      '# Long Log',
      '',
      'First stop: [[Clara Fenwick]].',
      '',
      filler('A'),
      '',
      'Second stop: [[Clara Fenwick#Winter Fog]].',
      '',
      filler('B'),
      '',
      'Third stop: [[Clara Fenwick#^lens-formula]].',
      '',
      filler('C'),
      '',
      'Fourth stop: [[Clara Fenwick]].',
      '',
    ].join('\n'),
  );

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

    // 5. Reaching links by keyboard (Tab) shows the preview slip, Escape dismisses while keeping focus, Tab moves to next link, and Enter follows
    await page.mouse.move(5, 5); // move pointer well away from links
    await page.keyboard.press('Tab');
    // Tab until focus lands on the first resolved link (Clara Fenwick)
    for (let i = 0; i < 40; i++) {
      const onBare = await page.evaluate(() => document.activeElement?.matches('.sheet a.wl:not(.new)') && document.activeElement.textContent.includes('Clara Fenwick'));
      if (onBare) break;
      await page.keyboard.press('Tab');
    }
    must(await page.evaluate(() => document.activeElement?.matches('.sheet a.wl:not(.new)') && document.activeElement.textContent.includes('Clara Fenwick')), 'could not reach first wikilink by Tab');
    await page.waitForSelector('.wl-hover');
    const kbText = await page.locator('.wl-hover').innerText();
    must(kbText.includes('Clara Fenwick') && kbText.includes('Master lens grinder'), 'keyboard focus preview wrong: ' + kbText);

    // Escape dismisses the preview while leaving keyboard focus on the link
    await page.keyboard.press('Escape');
    await page.waitForSelector('.wl-hover', { state: 'detached' });
    must(await page.evaluate(() => document.activeElement?.matches('.sheet a.wl:not(.new)') && document.activeElement.textContent.includes('Clara Fenwick')), 'Escape moved focus off the link');

    // Tab to next link (Winter Fog heading) opens its heading preview, and Tab to missing link closes it
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => document.querySelector('.wl-hover')?.innerText.includes('Tested crown and flint prisms'));
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => document.querySelector('.wl-hover')?.innerText.includes('Focal ratio kept at f/2.4'));
    await page.keyboard.press('Tab'); // missing link (.wl.new)
    await page.waitForSelector('.wl-hover', { state: 'detached' });
    await page.waitForTimeout(420);
    must((await page.locator('.wl-hover').count()) === 0, 'keyboard focus on missing link opened preview');

    // Shift+Tab back to resolved block link, press Enter -> navigates and clears preview
    await page.keyboard.press('Shift+Tab');
    await page.waitForSelector('.wl-hover');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('/Clara Fenwick.md'));
    must((await page.locator('.wl-hover').count()) === 0, 'hover card lingered after keyboard navigation');

    // 6. Going back and clicking a resolved link still navigates cleanly and removes any hover card
    await page.goBack();
    await page.waitForSelector('.sheet a.wl');
    await bare.hover();
    await page.waitForSelector('.wl-hover');
    await bare.click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).endsWith('/Clara Fenwick.md'));
    must((await page.locator('.wl-hover').count()) === 0, 'hover card lingered after click navigation');
  });

  await runner.check('Tab and Shift+Tab across links 20 paragraphs apart open previews at every stop, with and without reduced motion', async () => {
    const stopsDown = [
      'Master lens grinder',
      'Tested crown and flint prisms',
      'Focal ratio kept at f/2.4',
      'Master lens grinder',
    ];
    const stopsUp = [
      'Focal ratio kept at f/2.4',
      'Tested crown and flint prisms',
      'Master lens grinder',
    ];
    for (const reducedMotion of ['reduce', 'no-preference']) {
      const lCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion });
      await authenticateContext(lCtx, srv);
      const lPage = await lCtx.newPage();
      lPage.setDefaultTimeout(process.env.CI ? 20000 : 10000);
      lPage.on('pageerror', e => errors.push(e.message));
      await lPage.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/${encodeURIComponent('Harbour/Long Log.md')}`);
      await lPage.waitForSelector('.sheet a.wl');
      await lPage.mouse.move(5, 5);

      // Reach the first link by Tab.
      for (let i = 0; i < 40; i++) {
        await lPage.keyboard.press('Tab');
        const onFirst = await lPage.evaluate(() => document.activeElement?.matches('.sheet a.wl:not(.new)'));
        if (onFirst) break;
      }
      must(await lPage.evaluate(() => document.activeElement?.matches('.sheet a.wl:not(.new)')), `${reducedMotion}: could not reach first link`);

      // Check all 4 stops going down (stops 2..4 require scrolling 20 paragraphs).
      for (let i = 0; i < stopsDown.length; i++) {
        if (i > 0) await lPage.keyboard.press('Tab');
        await lPage.waitForFunction(
          want => document.querySelector('.wl-hover')?.innerText.includes(want),
          stopsDown[i],
          { timeout: 5000 },
        );
      }

      // Check all 3 stops going back up with Shift+Tab.
      for (let i = 0; i < stopsUp.length; i++) {
        await lPage.keyboard.press('Shift+Tab');
        await lPage.waitForFunction(
          want => document.querySelector('.wl-hover')?.innerText.includes(want),
          stopsUp[i],
          { timeout: 5000 },
        );
      }

      await lCtx.close();
    }
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);

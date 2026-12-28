#!/usr/bin/env node
// UI test: Moving notes & folders — drag in the tree (one or many), Shift/Ctrl multi-select,
// folder-by-name finder field, staying where you were, and one Step back for the whole move.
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
  const has = rel => fs.existsSync(path.join(root, rel));
  const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

  put('Inbox/Alpha.md', '# Alpha\n\nFirst draft.\n');
  put('Inbox/Beta.md', '# Beta\n\nSecond draft.\n');
  put('Inbox/Gamma.md', '# Gamma\n\nThird draft.\n');
  put('Inbox/Delta.md', '# Delta\n\nFourth draft.\n');
  put('Inbox/Ref.md', 'Relative [beta](./Beta.md) and [[inbox/delta]] and [[Alpha]].\n');
  put('Projects/Alpha.md', '# Alpha\n\nAnother note also called Alpha.\n');
  put('Projects/Deep/Target.md', '# Target\n\nSee [[Inbox/Alpha]] and [[Beta]].\n');
  put('Archive/Old.md', '# Old\n\nKept here.\n');

  must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', e => errors.push(e.message));

  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/f/Inbox`);
  await page.waitForSelector('.nc-branch[data-branch="Inbox"] .nc-note');

  await runner.check('Ctrl and Shift choose several notes in the tree, folder-by-name moves all of them while staying where you were, and one Step back undoes the whole move', async () => {
    // Alphabetical order in Inbox: Alpha, Beta, Delta, Gamma.
    // Ctrl-click Alpha, then Shift-click Delta to select Alpha, Beta, Delta (leaving Gamma unselected).
    const alpha = page.locator('.nc-tree a.nc-note[data-id="Inbox/Alpha.md"]');
    const delta = page.locator('.nc-tree a.nc-note[data-id="Inbox/Delta.md"]');
    await alpha.click({ modifiers: ['Control'] });
    await page.waitForSelector('.nc-picked:not([hidden])');
    must((await page.locator('.nc-picked-n').textContent()) === '1 selected', 'expected 1 selected');

    await delta.click({ modifiers: ['Shift'] });
    await waitForCondition(async () => (await page.locator('.nc-picked-n').textContent()) === '3 selected', 'Shift-click did not select 3 notes');
    must(decodeURIComponent(await page.evaluate(() => location.hash)) === '#human-memory/f/Inbox', 'multi-select navigated away from Inbox');

    // Click Move in selection bar -> focuses folder-by-name finder
    await page.locator('.nc-picked button', { hasText: 'Move' }).click();
    await page.waitForSelector('.nc-dest:focus');
    await page.keyboard.type('Deep');
    await page.waitForSelector('.nc-dest-hit[data-dest="Projects/Deep"]');
    await page.keyboard.press('Enter');

    await waitForCondition(() => has('Projects/Deep/Alpha.md') && has('Projects/Deep/Beta.md') && has('Projects/Deep/Delta.md'), 'batch move did not move all 3 notes');
    must(!has('Inbox/Alpha.md') && !has('Inbox/Beta.md') && !has('Inbox/Delta.md'), 'source files still in Inbox');
    must(has('Inbox/Gamma.md'), 'unselected Gamma should stay in Inbox');

    // Stayed on Inbox!
    must(decodeURIComponent(await page.evaluate(() => location.hash)) === '#human-memory/f/Inbox', 'moved navigated away from Inbox: ' + await page.evaluate(() => location.hash));

    const refBefore = read('Inbox/Ref.md');
    const targetBefore = read('Projects/Deep/Target.md');
    // One Step back undoes the whole batch move and restores rewritten link text verbatim
    const stepBack = page.locator('#toast button', { hasText: 'Step back' });
    await stepBack.waitFor({ state: 'visible' });
    await stepBack.click();
    await page.locator('#toast', { hasText: 'Put back.' }).waitFor({ state: 'visible' });
    await waitForCondition(() => has('Inbox/Alpha.md') && has('Inbox/Beta.md') && has('Inbox/Delta.md'), 'Step back did not restore all 3 notes');
    must(!has('Projects/Deep/Alpha.md') && !has('Projects/Deep/Beta.md') && !has('Projects/Deep/Delta.md'), 'Step back left copies in Projects/Deep');
    must(decodeURIComponent(await page.evaluate(() => location.hash)) === '#human-memory/f/Inbox', 'Step back navigated away from Inbox');
    must(read('Inbox/Ref.md') === 'Relative [beta](./Beta.md) and [[inbox/delta]] and [[Alpha]].\n', 'Step back left rewritten links in Inbox/Ref.md: ' + JSON.stringify(read('Inbox/Ref.md')) + ' (was during move: ' + JSON.stringify(refBefore) + ')');
    must(read('Projects/Deep/Target.md') === '# Target\n\nSee [[Inbox/Alpha]] and [[Beta]].\n', 'Step back left rewritten links in Target.md: ' + JSON.stringify(read('Projects/Deep/Target.md')) + ' (was during move: ' + JSON.stringify(targetBefore) + ')');
  });

  await runner.check('dragging one or many notes onto a folder in the tree moves them, stays where you were, and one Step back undoes it', async () => {
    // Select Alpha and Delta with Ctrl-click, then drag Alpha onto Archive
    const alpha = page.locator('.nc-tree a.nc-note[data-id="Inbox/Alpha.md"]');
    const delta = page.locator('.nc-tree a.nc-note[data-id="Inbox/Delta.md"]');
    await alpha.click({ modifiers: ['Control'] });
    await delta.click({ modifiers: ['Control'] });
    await waitForCondition(async () => (await page.locator('.nc-picked-n').textContent()) === '2 selected', 'Ctrl-click did not select 2 notes');

    // Drag Alpha onto Archive folder row
    await page.evaluate(() => {
      const src = document.querySelector('.nc-tree a.nc-note[data-id="Inbox/Alpha.md"]');
      const dst = document.querySelector('.nc-branch[data-branch="Archive"] > .nc-row');
      const dt = new DataTransfer();
      src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      src.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
    });

    await waitForCondition(() => has('Archive/Alpha.md') && has('Archive/Delta.md'), 'drag move did not move both selected notes');
    must(!has('Inbox/Alpha.md') && !has('Inbox/Delta.md'), 'dragged notes still in Inbox');
    must(decodeURIComponent(await page.evaluate(() => location.hash)) === '#human-memory/f/Inbox', 'drag navigated away from Inbox');

    // One Step back undoes both dragged notes
    const stepBack = page.locator('#toast button', { hasText: 'Step back' });
    await stepBack.waitFor({ state: 'visible' });
    await stepBack.click();
    await waitForCondition(() => has('Inbox/Alpha.md') && has('Inbox/Delta.md'), 'Step back after drag did not restore both notes');
    must(!has('Archive/Alpha.md') && !has('Archive/Delta.md'), 'Step back after drag left notes in Archive');
  });

  await runner.check('dragging a single note onto a folder works without prior selection and updates links', async () => {
    await page.evaluate(() => {
      const src = document.querySelector('.nc-tree a.nc-note[data-id="Inbox/Beta.md"]');
      const dst = document.querySelector('.nc-branch[data-branch="Archive"] > .nc-row');
      const dt = new DataTransfer();
      src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      src.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
    });
    await waitForCondition(() => has('Archive/Beta.md') && !has('Inbox/Beta.md'), 'single drag did not move Beta');
    must(decodeURIComponent(await page.evaluate(() => location.hash)) === '#human-memory/f/Inbox', 'single drag navigated away from Inbox');
    // Links in Target.md still resolve (wikilink [[Beta]] stays intact)
    must(read('Projects/Deep/Target.md').includes('[[Beta]]'), 'wikilink broken');
    const undo = page.locator('#toast button', { hasText: 'Step back' });
    await undo.waitFor();
    fs.appendFileSync(path.join(root, 'Inbox/Ref.md'), 'Written after moving.\n');
    await undo.click();
    await waitForCondition(() => has('Inbox/Beta.md') && !read('Inbox/Ref.md').includes('Archive/Beta.md'), 'relative link did not follow Beta back');
    must(read('Inbox/Ref.md').endsWith('Written after moving.\n'), 'Step back erased a later edit');
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);

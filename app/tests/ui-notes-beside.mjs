// UI test: A note beside a note — Ctrl+click on a link or "Open beside" from the note menu
// opens the second note in the right half with independent scrolling and editing, one-press close,
// and Back/Forward remembrance of the pair.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const srv = await startRealServer();
const notesDir = path.join(srv.archiveDir, 'memory', 'notes');
await fs.mkdir(path.join(notesDir, 'Harbour'), { recursive: true });

const alphaBody = [
  'See [[Beta]] for the tide table and [[Gamma]] for the buoy log.',
  ...Array.from({ length: 30 }, (_, i) => `Alpha paragraph ${i + 1}: bearings along the western channel.`),
].join('\n\n') + '\n';
const betaBody = [
  'Tide heights measured at the stone pier.',
  ...Array.from({ length: 30 }, (_, i) => `Beta entry ${i + 1}: sounding record at half-ebb.`),
].join('\n\n') + '\n';
const gammaBody = 'Outer buoy inspection notes.\n';

await fs.writeFile(path.join(notesDir, 'Harbour', 'Alpha.md'), alphaBody, 'utf8');
await fs.writeFile(path.join(notesDir, 'Harbour', 'Beta.md'), betaBody, 'utf8');
await fs.writeFile(path.join(notesDir, 'Harbour', 'Gamma.md'), gammaBody, 'utf8');
await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

const browser = await launchBrowser();

try {
  await runner.check('Ctrl+click opens a note in the right half with independent scroll and edit, remembers pair on Back, and closes in one press', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/#human-memory/n/Harbour/Alpha.md`, { waitUntil: 'domcontentloaded' });
    await page.locator('.nt-leaf .sheet a.wl', { hasText: 'Beta' }).waitFor({ state: 'visible', timeout: 10000 });

    // 1. Ctrl+click [[Beta]] opens Beta in the right half beside Alpha.
    await page.locator('.nt-leaf .sheet a.wl', { hasText: 'Beta' }).click({ modifiers: ['Control'] });
    await page.locator('.nt-beside:not([hidden]) .note-beside .sheet .md-block').first().waitFor({ state: 'visible', timeout: 10000 });

    const rects = await page.evaluate(() => {
      const l = document.querySelector('.nts > .nt-leaf').getBoundingClientRect();
      const r = document.querySelector('.nts > .nt-beside').getBoundingClientRect();
      const lt = document.querySelector('.nts > .nt-leaf .ns-title').getBoundingClientRect();
      const rt = document.querySelector('.nt-beside .note-beside .ns-title').getBoundingClientRect();
      return { lLeft: l.left, lRight: l.right, lW: l.width, rLeft: r.left, rRight: r.right, rW: r.width, lTitleTop: lt.top, rTitleTop: rt.top };
    });
    assert.ok(rects.lW > 300 && rects.rW > 300, `expected two side-by-side halves, got ${JSON.stringify(rects)}`);
    assert.ok(rects.rLeft >= rects.lRight - 2, `right half should sit beside left half: ${JSON.stringify(rects)}`);
    assert.ok(Math.abs(rects.lW - rects.rW) < 40, `expected roughly equal halves: ${JSON.stringify(rects)}`);
    assert.ok(Math.abs(rects.lTitleTop - rects.rTitleTop) <= 1, `both titles should share one line: ${JSON.stringify(rects)}`);

    // 2. Each half scrolls independently.
    await page.evaluate(() => {
      document.querySelector('.nts > .nt-leaf > .ns').scrollTop = 420;
      document.querySelector('.nt-beside .note-beside .ns').scrollTop = 180;
    });
    const scrolls = await page.evaluate(() => ({
      left: document.querySelector('.nts > .nt-leaf > .ns').scrollTop,
      right: document.querySelector('.nt-beside .note-beside .ns').scrollTop,
    }));
    assert.ok(scrolls.left >= 380 && scrolls.right >= 150 && Math.abs(scrolls.left - scrolls.right) > 150, `scrolls did not stay independent: ${JSON.stringify(scrolls)}`);

    // 3. Edit BOTH left note and right note independently; both save to disk.
    await page.evaluate(() => {
      document.querySelector('.nts > .nt-leaf > .ns').scrollTop = 0;
      document.querySelector('.nt-beside .note-beside .ns').scrollTop = 0;
    });
    await page.locator('.nts > .nt-leaf .sheet .md-block', { hasText: 'Alpha paragraph 1:' }).click();
    await page.locator('.nts > .nt-leaf .sheet .md-edit').waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('End');
    await page.keyboard.type(' Left edit.');
    await page.keyboard.press('Escape');

    await page.locator('.nt-beside .note-beside .sheet .md-block', { hasText: 'Beta entry 1:' }).click();
    await page.locator('.nt-beside .note-beside .sheet .md-edit').waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('End');
    await page.keyboard.type(' Right edit.');
    await page.keyboard.press('Escape');

    await waitForCondition(async () => {
      const a = await fs.readFile(path.join(notesDir, 'Harbour', 'Alpha.md'), 'utf8');
      const b = await fs.readFile(path.join(notesDir, 'Harbour', 'Beta.md'), 'utf8');
      return a.includes('Left edit.') && b.includes('Right edit.');
    }, 10000);

    // 4. Navigate away to Gamma, then go Back -> the Alpha + Beta pair returns together!
    await page.locator('.nts > .nt-leaf .sheet a.wl', { hasText: 'Gamma' }).click();
    await page.locator('.nts > .nt-leaf .sheet .md-block', { hasText: 'Outer buoy inspection notes.' }).waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await page.locator('.nt-beside').isHidden(), true, 'beside pane should close when navigating to a single note');

    await page.goBack();
    await page.locator('.nt-beside:not([hidden]) .note-beside .sheet .md-block', { hasText: 'Right edit.' }).waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('.nts > .nt-leaf .sheet .md-block', { hasText: 'Left edit.' }).waitFor({ state: 'visible', timeout: 10000 });

    // 5. One press on Close shuts the beside pane cleanly and removes ?beside= from URL.
    await page.locator('.nt-beside-shut').click();
    await page.locator('.nt-beside').waitFor({ state: 'hidden', timeout: 5000 });
    assert.ok(!(await page.evaluate(() => location.hash)).includes('beside='), 'URL should drop beside param after closing');

    // 6. Note menu "Open beside" opens the chooser and picks Gamma into the right half.
    await page.locator('.nts > .nt-leaf .ns-head .nc-more').click();
    await page.getByRole('menuitem', { name: 'Open beside' }).click();
    const chooserInput = page.locator('.nt-beside-choose .pp-find');
    await chooserInput.waitFor({ state: 'visible', timeout: 5000 });
    await chooserInput.fill('Gamma');
    await page.locator('.nt-beside-row', { hasText: 'Gamma' }).first().click();
    await page.locator('.nt-beside .note-beside .sheet .md-block', { hasText: 'Outer buoy inspection notes.' }).waitFor({ state: 'visible', timeout: 10000 });

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });
} finally {
  await browser.close().catch(() => {});
  await srv.stop().catch(() => {});
}
process.exit(runner.finish() ? 1 : 0);

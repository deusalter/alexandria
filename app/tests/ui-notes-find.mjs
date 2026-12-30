// UI test: Ctrl+F inside a note shows a quiet find line, steps with Enter / Shift+Enter,
// highlights with CSS Custom Highlight API, and leaves you where you were on Escape.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const srv = await startRealServer();
const notesDir = path.join(srv.archiveDir, 'memory', 'notes');
await fs.mkdir(path.join(notesDir, 'Harbour'), { recursive: true });

const longBody = [
  'The northern *harbour* stays quiet before dawn.',
  ...Array.from({ length: 28 }, (_, i) => `Paragraph ${i + 1}: coastal survey notes along the ridge and salt flats.`),
  'A second **harbour** lantern blinks across the shoal.',
  ...Array.from({ length: 28 }, (_, i) => `Paragraph ${i + 29}: tide soundings recorded every quarter hour.`),
  'The café near the HARBOUR wall opens at five.',
  '',
  '> [!note]- Folded harbour log',
  '> Hidden entry about the inner harbour mooring.',
  '',
].join('\n\n');

await fs.writeFile(path.join(notesDir, 'Harbour', 'Tide Log.md'), longBody, 'utf8');

const browser = await launchBrowser();

try {
  await runner.check('Ctrl+F finds across markup and accents, steps with Enter / Shift+Enter, and Esc leaves you where you were', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/#human-memory/n/Harbour/Tide%20Log.md`, { waitUntil: 'domcontentloaded' });
    await page.locator('.sheet .md-block').first().waitFor({ state: 'visible', timeout: 10000 });

    // 1. Open with Ctrl+F, type "harbour" -> quiet bar shows count and highlights all 5 hits (including folded callout title + body).
    await page.keyboard.press('Control+f');
    const findInput = page.locator('.ns-find-input');
    await findInput.waitFor({ state: 'visible', timeout: 5000 });
    await findInput.fill('harbour');

    await page.waitForFunction(
      () => /^\d+ of 5$/.test(document.querySelector('.ns-find-count')?.textContent?.trim() || ''),
      null,
      { timeout: 5000 },
    );
    const firstState = await page.evaluate(() => ({
      count: document.querySelector('.ns-find-count')?.textContent?.trim(),
      hasAll: CSS.highlights?.has('note-find') || false,
      hasHere: CSS.highlights?.has('note-find-here') || false,
      scrollTop: document.querySelector('.ns')?.scrollTop || 0,
    }));
    assert.equal(firstState.count, '1 of 5');
    assert.equal(firstState.hasHere, true, 'current match should be highlighted');
    assert.equal(firstState.hasAll, true, 'other matches should be highlighted');

    // 2. Enter steps forward down the long note; scroll moves to bring match 2 into view.
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.ns-find-count')?.textContent?.trim() === '2 of 5');
    const afterNext = await page.evaluate(() => document.querySelector('.ns')?.scrollTop || 0);
    assert.ok(afterNext > firstState.scrollTop + 200, `expected scroll down to match 2, got ${afterNext} vs ${firstState.scrollTop}`);

    // 3. Step to match 5 (inside folded callout) -> unfolds callout so it is visible.
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.ns-find-count')?.textContent?.trim() === '5 of 5');
    const unfolded = await page.evaluate(() => !document.querySelector('.md-call')?.classList.contains('is-folded'));
    assert.equal(unfolded, true, 'stepping to a match inside a folded callout should unfold it');

    // 4. Shift+Enter steps back to 4 of 5, and Enter from 5 wraps to 1 of 5.
    await page.keyboard.press('Shift+Enter');
    await page.waitForFunction(() => document.querySelector('.ns-find-count')?.textContent?.trim() === '4 of 5');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.ns-find-count')?.textContent?.trim() === '1 of 5');

    // 5. Step to 2 of 5, press Esc -> find line closes, highlights clear, and scroll stays right at match 2.
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.ns-find-count')?.textContent?.trim() === '2 of 5');
    const beforeEsc = await page.evaluate(() => document.querySelector('.ns')?.scrollTop || 0);
    await page.keyboard.press('Escape');
    await findInput.waitFor({ state: 'hidden', timeout: 5000 });
    const afterEsc = await page.evaluate(() => ({
      scrollTop: document.querySelector('.ns')?.scrollTop || 0,
      hasAll: CSS.highlights?.has('note-find') || false,
      hasHere: CSS.highlights?.has('note-find-here') || false,
      hash: location.hash,
    }));
    assert.ok(Math.abs(afterEsc.scrollTop - beforeEsc) <= 2, `Esc jumped scroll: ${beforeEsc} -> ${afterEsc.scrollTop}`);
    assert.equal(afterEsc.hasAll, false, 'highlights must clear on Esc');
    assert.equal(afterEsc.hasHere, false, 'active highlight must clear on Esc');
    assert.ok(afterEsc.hash.includes('Tide%20Log.md'), 'Esc must not leave the note');

    // 6. Accent-insensitive match ("cafe" finds "café") and "Not in it" for missing words.
    await page.keyboard.press('Control+f');
    await findInput.fill('cafe');
    await page.waitForFunction(() => document.querySelector('.ns-find-count')?.textContent?.trim() === '1 of 1');
    await findInput.fill('xyznothere');
    await page.waitForFunction(() => document.querySelector('.ns-find-count')?.textContent?.trim() === 'Not in it');
    await page.keyboard.press('Escape');
    await findInput.waitFor({ state: 'hidden', timeout: 5000 });

    // 7. While editing a paragraph, Ctrl+F then immediate Esc (no jump) restores editing caret cleanly.
    await page.locator('.sheet .md-block').first().click();
    await page.locator('.sheet .md-edit').waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('Control+f');
    await findInput.waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('Escape');
    await findInput.waitFor({ state: 'hidden', timeout: 5000 });
    await page.locator('.sheet .md-edit:focus').waitFor({ state: 'visible', timeout: 5000 });

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });
} finally {
  await browser.close().catch(() => {});
  await srv.stop().catch(() => {});
}
process.exit(runner.finish() ? 1 : 0);

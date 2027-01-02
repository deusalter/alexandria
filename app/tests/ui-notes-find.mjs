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

    // 1. Open with Ctrl+F at top of note -> note shifts down so title clears the find rule, and highlights all 5 hits.
    const titleTopClosed = await page.evaluate(() => document.querySelector('.ns-title')?.getBoundingClientRect().top || 0);
    await page.keyboard.press('Control+f');
    const findInput = page.locator('.ns-find-input');
    await findInput.waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForFunction(closed => {
      const bar = document.querySelector('.ns-find-bar')?.getBoundingClientRect();
      const title = document.querySelector('.ns-title')?.getBoundingClientRect();
      return Boolean(bar && title && title.top >= closed + bar.height - 4);
    }, titleTopClosed, { timeout: 5000 });
    const titleTopOpen = await page.evaluate(() => ({
      titleTop: document.querySelector('.ns-title')?.getBoundingClientRect().top || 0,
      barBottom: document.querySelector('.ns-find-bar')?.getBoundingClientRect().bottom || 0,
      barHeight: document.querySelector('.ns-find-bar')?.getBoundingClientRect().height || 0,
    }));
    assert.ok(
      titleTopOpen.titleTop >= titleTopClosed + titleTopOpen.barHeight - 4 && titleTopOpen.titleTop >= titleTopOpen.barBottom + 16,
      `title should move clear below the find line: closed=${titleTopClosed}, open=${titleTopOpen.titleTop}, barBottom=${titleTopOpen.barBottom}, barHeight=${titleTopOpen.barHeight}`,
    );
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

    // 5. Step to 2 of 5, press Esc -> find line closes, highlights clear, and the match stays right where it was on screen.
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.ns-find-count')?.textContent?.trim() === '2 of 5');
    const match2 = page.locator('.sheet .md-block', { hasText: 'A second harbour lantern' });
    const match2TopBeforeEsc = await match2.evaluate(el => el.getBoundingClientRect().top);
    await page.keyboard.press('Escape');
    await findInput.waitFor({ state: 'hidden', timeout: 5000 });
    const afterEsc = await page.evaluate(() => ({
      hasAll: CSS.highlights?.has('note-find') || false,
      hasHere: CSS.highlights?.has('note-find-here') || false,
      hash: location.hash,
    }));
    const match2TopAfterEsc = await match2.evaluate(el => el.getBoundingClientRect().top);
    assert.ok(
      Math.abs(match2TopAfterEsc - match2TopBeforeEsc) <= 2,
      `Esc moved the viewed paragraph on screen: ${match2TopBeforeEsc} -> ${match2TopAfterEsc}`,
    );
    assert.equal(afterEsc.hasAll, false, 'highlights must clear on Esc');
    assert.equal(afterEsc.hasHere, false, 'active highlight must clear on Esc');
    assert.ok(afterEsc.hash.includes('Tide%20Log.md'), 'Esc must not leave the note');

    // 5b. Opening Ctrl+F while scrolled further down keeps the viewed word in place too.
    await page.keyboard.press('Control+f');
    await findInput.waitFor({ state: 'visible', timeout: 5000 });
    const match2TopWhileOpen = await match2.evaluate(el => el.getBoundingClientRect().top);
    assert.ok(
      Math.abs(match2TopWhileOpen - match2TopAfterEsc) <= 2,
      `Opening Ctrl+F while scrolled down shifted the viewed paragraph: ${match2TopAfterEsc} -> ${match2TopWhileOpen}`,
    );
    await page.keyboard.press('Escape');
    await findInput.waitFor({ state: 'hidden', timeout: 5000 });

    // 5c. Returning to top and closing Find restores the title back to its resting top.
    await page.evaluate(() => { document.querySelector('.ns').scrollTop = 0; });
    await page.keyboard.press('Control+f');
    await findInput.waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('Escape');
    await findInput.waitFor({ state: 'hidden', timeout: 5000 });
    await page.waitForFunction(
      expected => Math.abs((document.querySelector('.ns-title')?.getBoundingClientRect().top || 0) - expected) <= 2,
      titleTopClosed,
      { timeout: 5000 },
    );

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

  await runner.check('Ctrl+F unfolds a folded or nested callout holding a formula with rendered math, and link peek reads it cleanly', async () => {
    await fs.mkdir(path.join(notesDir, 'Coast'), { recursive: true });
    await fs.writeFile(
      path.join(notesDir, 'Coast', 'Gate.md'),
      [
        'The sluicegate, drawn:',
        '',
        '```mermaid',
        'flowchart LR',
        '  A[Sluicegate] --> B[Basin]',
        '```',
        '',
        '> [!question]- Answer',
        '> It is ==the tide== of course.',
        '',
        '> [!note]- Weight',
        '> Here $gravitas = 9$ stands.',
        '>',
        '> > [!note]- Speed',
        '> > And $celeritas = 3$ below.',
        '',
      ].join('\n'),
      'utf8',
    );
    await fs.writeFile(path.join(notesDir, 'Coast', 'Index.md'), 'See [[Gate]] for the sluicegate.\n', 'utf8');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/#human-memory/n/Coast/Gate.md`, { waitUntil: 'domcontentloaded' });
    await page.locator('.sheet .md-call.is-folded').first().waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('.sheet .md-math math').first().waitFor({ state: 'attached', timeout: 10000 });

    await page.keyboard.press('Control+f');
    const findInput = page.locator('.ns-find-input');
    await findInput.waitFor({ state: 'visible', timeout: 5000 });
    await findInput.fill('gravitas');
    await page.waitForFunction(() => document.querySelector('.ns-find-count')?.textContent?.trim() === '1 of 1');
    await page.locator('.sheet .md-call:not(.is-folded) > .md-call-body > p .md-math math').first().waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await page.locator('.sheet .md-call .md-call.is-folded').count(), 1, 'unrelated nested callout should stay folded');

    await page.locator('.sheet .md-call:not(.is-folded) > .md-call-head > .md-call-toggle').click();
    assert.equal(await page.locator('.sheet .md-call.is-folded').count(), 3, 'all callouts should be folded again before nested search');

    await findInput.fill('celeritas');
    await page.locator('.sheet .md-call:not(.is-folded) .md-call:not(.is-folded) .md-math math').waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('Escape');

    await page.goto(`${srv.baseUrl}/#human-memory/n/Coast/Index.md`, { waitUntil: 'domcontentloaded' });
    const link = page.locator('.sheet a.wl', { hasText: 'Gate' }).first();
    await link.waitFor({ state: 'visible', timeout: 10000 });
    await link.hover();
    await page.locator('.wl-hover').waitFor({ state: 'visible', timeout: 5000 });
    const peekText = await page.locator('.wl-hover').innerText();
    assert.ok(peekText.includes('gravitas = 9'), `link peek should show readable formula text: ${peekText}`);
    assert.ok(!peekText.includes('$gravitas'), `link peek leaked raw dollar delimiter: ${peekText}`);

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });
} finally {
  await browser.close().catch(() => {});
  await srv.stop().catch(() => {});
}
process.exit(runner.finish() ? 1 : 0);

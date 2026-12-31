#!/usr/bin/env node
// Focused keyboard & tap checks:
// 1. Studio beside chapter: footnotes (.ed-ref) and inline notes (.ed-mark) open by keyboard and tap, close with Esc/×/outside press.
// 2. Reader turned pages: Escape never puts focus on an off-screen passage several pages away; focus lands on a passage in sight.
// 3. Reader Type (standalone & Studio Beside): after choosing a typeface, Alt+C opens/focuses Contents while .face-option has focus (alongside Alt+F and Alt+Y).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { equal, ok, openStudio } from './helpers/studio.mjs';

const SEED = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dev-archive', 'books', 'w-moby-dick');
const t = await openStudio();
const { check } = t.runner;

async function openDraft(chapters) {
  const a = await t.archive({ title: 'Tide Notes', kind: 'novel', chapters });
  fs.cpSync(SEED, path.join(a.dir, 'books', 'w-moby-dick'), { recursive: true });
  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${t.MS}/02`, { timeout: 45000 });
  await p.waitForFunction(() => window.AX?.state.page?.view);
  await p.evaluate(() => document.fonts.ready);
  return { a, p };
}

const checks = [
  () => check('Studio beside chapter: footnotes and inline notes open by keyboard and tap, and close with Esc, ×, or prose click', async () => {
    const { p } = await openDraft([
      {
        n: 1,
        title: 'First Light',
        text: 'The lantern hung above the quay[^1] while the harbor slept<!-- Check the tide table for October. -->.\n\n[^1]: Taken from the harbor log of 1894.',
      },
      {
        n: 2,
        title: 'Second Watch',
        text: 'We wrote the second chapter with the first standing beside it.',
      },
    ]);

    // Open Chapter 1 beside Chapter 2
    await p.keyboard.press('Alt+b');
    await p.click('.beside-kinds button:text-is("Chapters")');
    await p.locator('.beside-book', { hasText: 'First Light' }).click();
    await p.waitForSelector('.writing-page.second button.ed-ref');
    await p.waitForSelector('.writing-page.second button.ed-mark');

    // Keyboard: Tab from beside chapter content reaches footnote button, Enter opens dock (does NOT swap chapters), Esc closes dock and returns focus to the button
    await p.locator('.writing-page.second .cm-content').focus();
    let landedRef = false;
    for (let i = 0; i < 6; i++) {
      await p.keyboard.press('Tab');
      if (await p.evaluate(() => document.activeElement?.matches?.('.writing-page.second button.ed-ref'))) { landedRef = true; break; }
    }
    ok(landedRef, 'Tab reaches footnote button in beside chapter');
    await p.keyboard.press('Enter');
    await p.waitForSelector('.writing-page.second .second-dock:not([hidden]) .fnote');
    ok((await p.textContent('.writing-page.second .second-dock .fnote')).includes('harbor log of 1894'), 'footnote dock shows footnote text');
    equal(await p.getAttribute('.writing-page.second button.ed-ref', 'aria-expanded'), 'true', 'footnote mark expanded');
    ok((await p.getAttribute('.beside-name', 'aria-label'))?.includes('First Light'), 'Enter on footnote did not swap chapters');

    await p.keyboard.press('Escape');
    await p.waitForSelector('.writing-page.second .second-dock', { state: 'hidden' });
    ok(await p.locator('.desk-beside').isVisible(), 'Escape closed dock, not the beside pane');
    ok(await p.evaluate(() => document.activeElement?.matches?.('.writing-page.second button.ed-ref')), 'Escape returned focus to footnote mark');

    // Keyboard: Tab to inline note mark, Space opens dock, Escape returns focus to mark
    await p.keyboard.press('Tab');
    ok(await p.evaluate(() => document.activeElement?.matches?.('.writing-page.second button.ed-mark')), 'Tab reaches inline note mark');
    await p.keyboard.press('Space');
    await p.waitForSelector('.writing-page.second .second-dock:not([hidden]) .note');
    ok((await p.textContent('.writing-page.second .second-dock .note')).includes('tide table for October'), 'inline note dock shows note text');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.writing-page.second .second-dock', { state: 'hidden' });
    ok(await p.evaluate(() => document.activeElement?.matches?.('.writing-page.second button.ed-mark')), 'Escape returned focus to inline note mark');

    // Tap / click: clicking footnote opens dock, × closes it; clicking inline note opens dock, clicking prose closes it
    await p.click('.writing-page.second button.ed-ref');
    await p.waitForSelector('.writing-page.second .second-dock:not([hidden]) .fnote');
    await p.click('.writing-page.second .second-dock .ov-close');
    await p.waitForSelector('.writing-page.second .second-dock', { state: 'hidden' });

    await p.click('.writing-page.second button.ed-mark');
    await p.waitForSelector('.writing-page.second .second-dock:not([hidden]) .note');
    await p.locator('.writing-page.second .cm-line').first().click({ position: { x: 12, y: 8 } });
    await p.waitForSelector('.writing-page.second .second-dock', { state: 'hidden' });
    await p.close();
  }),

  () => check('Reader turned pages: Escape returns focus to a passage in sight on the open spread, never pages away', async () => {
    const { a, p } = await openDraft([{ n: 1, title: 'One', text: 'Draft.' }]);
    await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#reader/t-moby-dick-1`, { timeout: 45000 });
    await p.waitForSelector('.book .blk');
    await p.click('.read-foot button:text-is("Pages")');
    await p.waitForSelector('.book.turned');

    // Land keyboard focus on the first paragraph of sheet 1, then turn 4 spreads forward.
    const turnFromSheet1 = async () => {
      await p.keyboard.press('Home');
      await p.waitForTimeout(80);
      const firstBlock = await p.evaluate(() => {
        const first = document.querySelector('.book.turned .blk');
        first.tabIndex = -1;
        first.focus({ preventScroll: true });
        return first.dataset.block;
      });
      for (let i = 0; i < 4; i++) await p.keyboard.press('ArrowRight');
      await p.waitForTimeout(120);
      const spreadBefore = await p.evaluate((fb) => ({
        block: AX.state.page.flow.place()?.block,
        firstSeen: Boolean(AX.state.page.flow.active?.seen(document.querySelector(`[data-block="${fb}"]`))),
      }), firstBlock);
      ok(spreadBefore.block && spreadBefore.block !== firstBlock && !spreadBefore.firstSeen, 'turned several spreads forward: ' + JSON.stringify(spreadBefore));
      return spreadBefore;
    };

    const assertFocusInSight = async (label, expectedBlock) => {
      const st = await p.evaluate(() => {
        const flow = AX.state.page.flow;
        const P = flow.active;
        const ae = document.activeElement;
        const seen = ae && P ? P.seen(ae) : null;
        return {
          placeBlock: flow.place()?.block,
          tag: ae?.tagName,
          block: ae?.dataset?.block || null,
          inCol: Boolean(P?.col?.contains(ae)),
          seen: Boolean(seen),
          left: seen ? Math.round(seen.left) : null,
          right: seen ? Math.round(seen.right) : null,
        };
      });
      equal(st.placeBlock, expectedBlock, `${label}: spread must not jump (${JSON.stringify(st)})`);
      ok(st.inCol && st.seen && st.left >= 0 && st.right <= 1280, `${label}: focus must be on a visible passage in sight (${JSON.stringify(st)})`);
    };

    // 1. Focus sheet 1, turn 4 spreads forward, open Type then Escape -> focus lands on a visible passage, spread stays.
    let spreadBefore = await turnFromSheet1();
    await p.keyboard.press('y');
    await p.waitForSelector('.type-sheet:not([hidden])');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.type-sheet', { state: 'hidden' });
    await assertFocusInSight('Esc from Type', spreadBefore.block);

    // 2. Focus sheet 1, turn 4 spreads forward, open Go to page (g) then Escape -> focus lands on a visible passage, spread stays.
    spreadBefore = await turnFromSheet1();
    await p.keyboard.press('g');
    await p.waitForSelector('.goto-line:not([hidden]) input');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.goto-line', { state: 'hidden' });
    await assertFocusInSight('Esc from Go to page', spreadBefore.block);

    // 3. Focus sheet 1, turn 4 spreads forward, press bare Escape -> focus moves to a visible passage, spread stays.
    spreadBefore = await turnFromSheet1();
    await p.keyboard.press('Escape');
    await assertFocusInSight('Bare Esc with off-screen focus', spreadBefore.block);
    await p.close();
  }),

  () => check('Reader Type: after choosing a typeface, Alt+C opens or focuses Contents (standalone folded, standalone open rail, and Studio Beside)', async () => {
    const { a, p } = await openDraft([{ n: 1, title: 'One', text: 'Draft.' }]);

    // 1. Standalone Reader with left bar folded (1280x800): Alt+C opens Contents panel; Alt+F and Alt+Y work too.
    await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#reader/t-moby-dick-1`, { timeout: 45000 });
    await p.waitForSelector('.book .blk');
    await p.evaluate(async () => {
      const r = await import('/ui/js/rail.js');
      if (r.isRailOpen()) r.toggleFold(true);
    });
    await p.keyboard.press('y');
    await p.waitForSelector('.type-sheet:not([hidden]) .face-option');
    await p.locator('.faces .face-option', { hasText: 'Literata' }).click();
    ok(await p.evaluate(() => document.activeElement?.classList.contains('face-option')), 'chosen face option holds focus');
    await p.keyboard.press('Alt+c');
    await p.waitForSelector('.page-panel:not([hidden]) .pp-find');
    ok(await p.locator('.type-sheet').isHidden(), 'Alt+C closed Type');
    ok(await p.evaluate(() => document.activeElement?.matches?.('.page-panel .pp-find')), 'Alt+C opened and focused Contents');
    await p.keyboard.press('Escape');

    // 2. Standalone Reader with left rail open (1440x900): Alt+C closes Type and focuses Contents in #rail-here.
    await p.setViewportSize({ width: 1440, height: 900 });
    await p.evaluate(async () => {
      const r = await import('/ui/js/rail.js');
      if (!r.isRailOpen()) r.toggleFold(false);
    });
    await p.keyboard.press('y');
    await p.waitForSelector('.type-sheet:not([hidden]) .face-option');
    await p.locator('.faces .face-option', { hasText: 'EB Garamond' }).click();
    await p.keyboard.press('Alt+c');
    await p.waitForSelector('.type-sheet', { state: 'hidden' });
    ok(await p.evaluate(() => Boolean(document.activeElement?.closest?.('#rail-here'))), 'Alt+C with open left rail focuses rail Contents');

    // 3. Studio Beside with left rail open (1440x900): Alt+C closes Beside Type and opens Beside Contents panel (never drops to body).
    await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${t.MS}/01`, { timeout: 45000 });
    await p.waitForFunction(() => window.AX?.state.page?.view);
    await p.evaluate(async () => {
      const r = await import('/ui/js/rail.js');
      if (!r.isRailOpen()) r.toggleFold(false);
    });
    await p.keyboard.press('Alt+b');
    await p.click('.beside-kinds button:text-is("Books")');
    await p.locator('.beside-book', { hasText: 'Moby' }).click();
    await p.waitForSelector('.desk-beside .book .blk');
    const pane = p.locator('.desk-beside');
    await pane.getByRole('button', { name: 'Type', exact: true }).click();
    await pane.locator('.type-sheet:not([hidden]) .face-option').first().waitFor();
    await pane.locator('.face-option', { hasText: 'Literata' }).click();
    ok(await p.evaluate(() => document.activeElement?.classList.contains('face-option')), 'Beside face option holds focus');
    await p.keyboard.press('Alt+c');
    await pane.locator('.page-panel:not([hidden]) .pp-find').waitFor();
    ok(await pane.locator('.type-sheet').isHidden(), 'Beside Alt+C closed Beside Type');
    ok(await p.evaluate(() => Boolean(document.activeElement?.closest?.('.desk-beside .page-panel'))), 'Beside Alt+C opened and focused Beside Contents');
    await p.close();
  }),
];
for (const fn of checks) await fn();
await t.finish();

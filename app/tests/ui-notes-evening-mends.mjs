#!/usr/bin/env node
// UI test: Evening-in-Notes polish — undo after clicking away anywhere, Move -> Find folder syncing
// the left bar (with quiet Put it here and stale toast clearing on navigation), name-only [[ completion
// with "New note: ...", quiet folder indicator beside chevron, and checklist separators in hover preview.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const srv = await startRealServer();
const notesDir = path.join(srv.archiveDir, 'memory', 'notes');

async function put(rel, text, mtimeOffsetMs = 0) {
  const abs = path.join(notesDir, rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, text, 'utf8');
  if (mtimeOffsetMs) {
    const t = new Date(Date.now() + mtimeOffsetMs);
    await fs.utimes(abs, t, t);
  }
}

await put('Root Log.md', '# Root Log\n\nA loose note at the top level.\n');
await put('Fieldwork/Coastal/Harbour Dusk.md', '# Harbour Dusk\n\nOriginal paragraph one.\n\nOriginal paragraph two.\n', 2000);
await put('Fieldwork/Harbour.md', '# Harbour\n\nOlder exact-name harbour note.\n', -60000);
await put('Fieldwork/Harbour Lanterns.md', '# Harbour Lanterns\n\nBody mentions storm lantern foghorn clearly.\n', 5000);
await put('Fieldwork/Pier 4.md', '---\naliases:\n  - Old Dock\n---\n# Pier 4\n\nStone steps down to low water.\n');
await put('Fieldwork/Checklist Note.md', '# Checklist Note\n\n- [x] Check weather\n- [ ] Call harbourmaster\n- [ ] Pack oilskins\n');
await put('Fieldwork/Preview Host.md', '# Preview Host\n\nSee [[Checklist Note]] before leaving.\n');
await put('Archive/Salt Marsh.md', '# Salt Marsh\n\nReeds along the eastern creek.\n');
await put('Drafts/Existing Draft.md', '# Existing Draft\n\nKept in Drafts.\n');
await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

const browser = await launchBrowser();

try {
  await runner.check('Ctrl+Z and Ctrl+Y work after clicking away into every non-editing area of a note page', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/${encodeURIComponent('Fieldwork/Coastal/Harbour Dusk.md')}`, { waitUntil: 'domcontentloaded' });
    await page.locator('.sheet .md-block', { hasText: 'Original paragraph one.' }).waitFor({ state: 'visible', timeout: 10000 });

    const editOnce = async extra => {
      await page.locator('.sheet .md-block', { hasText: 'Original paragraph one.' }).click();
      await page.locator('.sheet .md-edit:focus').waitFor({ state: 'visible', timeout: 5000 });
      await page.keyboard.press('End');
      await page.keyboard.type(extra);
    };

    const clickPlaces = [
      ['page margin (.ns)', () => page.locator('.ns').click({ position: { x: 10, y: 120 } })],
      ['header background (.ns-head)', () => page.locator('.ns-head').click({ position: { x: 6, y: 6 } })],
      ['untouched title (.ns-title)', () => page.locator('textarea.ns-title').click()],
      ['Related margin (.nt-side)', () => page.locator('.nt-side').click({ position: { x: 30, y: 80 } })],
      ['left bar way area (#rail-here .nc-way)', () => page.locator('#rail-here .nc-way').click({ position: { x: 10, y: 4 } })],
      ['bottom write room (.sheet-end)', () => page.locator('.sheet-end').click()],
    ];

    for (const [label, clickAway] of clickPlaces) {
      const marker = ` [${label}]`;
      await editOnce(marker);
      await clickAway();
      await page.keyboard.press('Control+z');
      await waitForCondition(
        async () => {
          const text = await page.locator('.sheet').innerText();
          return !text.includes(marker) && text.includes('Original paragraph one.') && text.includes('Original paragraph two.');
        },
        `Ctrl+Z did not undo after clicking ${label}`,
        5000,
      );
      await page.keyboard.press('Control+y');
      await waitForCondition(
        async () => (await page.locator('.sheet').innerText()).includes(marker),
        `Ctrl+Y did not redo after clicking ${label}`,
        5000,
      );
      await page.keyboard.press('Control+z');
      await waitForCondition(
        async () => !(await page.locator('.sheet').innerText()).includes(marker),
        `second Ctrl+Z did not restore baseline after ${label}`,
        5000,
      );
    }

    // Editing the title itself still keeps native Ctrl+Z on the title rather than undoing body text.
    await editOnce(' Keep body.');
    await page.locator('textarea.ns-title').click();
    await page.keyboard.press('End');
    await page.keyboard.type(' Extra');
    await page.keyboard.press('Control+z');
    assert.ok(
      (await page.locator('.sheet').innerText()).includes('Keep body.'),
      'Ctrl+Z while editing title should not undo note body',
    );
    await page.keyboard.press('Escape');

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('[[ completion searches names only, puts exact names first, and offers New note: <typed> so Enter never links another note silently', async () => {
    await put('Fieldwork/Links Test.md', '# Links Test\n\nStart.\n');
    await put('Recipes/Bread.md', 'Flour, water, salt.\n');
    await put('Recipes/Lentil soup.md', 'Red lentils and thyme.\n');
    await put('Fieldwork/Trip to Łódź.md', 'Train along the canal.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/${encodeURIComponent('Fieldwork/Links Test.md')}`, { waitUntil: 'domcontentloaded' });
    await page.locator('.sheet .md-block', { hasText: 'Start.' }).click();
    await page.locator('.sheet .md-edit:focus').waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('End');

    // 1. Phrase that appears in another note's BODY ("storm lantern") but no name/alias/folder:
    //    must offer "New note: Storm Lantern" first and Enter must write [[Storm Lantern]].
    await page.keyboard.type(' See [[Storm Lantern');
    await page.waitForFunction(() => document.querySelector('.sheet-links button.on')?.textContent?.trim() === 'New note: Storm Lantern', null, { timeout: 5000 });
    const countMissing = await page.locator('.sheet-links button').count();
    assert.equal(countMissing, 1, 'body-only match must not appear in [[ popup');
    await page.keyboard.press('Enter');
    assert.ok(
      (await page.locator('.sheet .md-edit').inputValue()).includes('[[Storm Lantern]]'),
      'Enter did not insert [[Storm Lantern]]: ' + (await page.locator('.sheet .md-edit').inputValue()),
    );

    // 2. Exact name ("Harbour") always stands first, ahead of newer "Harbour Lanterns" and "Harbour Dusk".
    const harbourRes = page.waitForResponse(r => r.url().includes('/api/notes/list') && r.url().includes('q=Harbour&'));
    await page.keyboard.type(' and [[Harbour');
    await harbourRes;
    await page.waitForFunction(() => {
      const btn = document.querySelector('.sheet-links button.on');
      if (!btn) return false;
      const firstLine = btn.innerText.split('\n')[0].trim();
      return firstLine === 'Harbour';
    }, null, { timeout: 5000 });
    const firstHarbour = await page.locator('.sheet-links button.on').innerText();
    assert.ok(/^Harbour\b/.test(firstHarbour) && !firstHarbour.includes('Lanterns') && !firstHarbour.includes('Dusk'), `exact name was not first: ${JSON.stringify(firstHarbour)}`);
    await page.keyboard.press('Enter');
    assert.ok(
      (await page.locator('.sheet .md-edit').inputValue()).includes('[[Harbour]]'),
      'Enter did not insert exact match [[Harbour]]',
    );

    // 3. Alias ("Old Dock") matches Pier 4.
    await page.keyboard.type(' and [[Old Dock');
    await page.waitForFunction(() => document.querySelector('.sheet-links button.on')?.textContent?.includes('Pier 4'), null, { timeout: 5000 });
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.sheet .md-edit')?.value.includes('[[Pier 4]]'), null, { timeout: 5000 });

    // 4. Words apart, reversed, and with accents find the note by name.
    await page.keyboard.type(' and [[trip lodz');
    await page.waitForFunction(() => document.querySelector('.sheet-links button.on')?.textContent?.includes('Trip to Łódź'), null, { timeout: 5000 });
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.sheet .md-edit')?.value.includes('[[Trip to Łódź]]'), null, { timeout: 5000 });

    await page.keyboard.type(' and [[soup lentil');
    await page.waitForFunction(() => document.querySelector('.sheet-links button.on')?.textContent?.includes('Lentil soup'), null, { timeout: 5000 });
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.sheet .md-edit')?.value.includes('[[Lentil soup]]'), null, { timeout: 5000 });

    // 5. Folder name alone ("Recipes" / "Archive") puts "New note" FIRST so Enter links nothing unrelated,
    //    while notes inside that folder follow below it and can be chosen with ArrowDown.
    await page.keyboard.type(' and [[Recipes');
    await page.waitForFunction(() => {
      const btns = [...document.querySelectorAll('.sheet-links button')];
      return btns.length >= 3 && btns[0].classList.contains('on') && btns[0].textContent.trim() === 'New note: Recipes' && btns.some(b => b.textContent.includes('Bread')) && btns.some(b => b.textContent.includes('Lentil soup'));
    }, null, { timeout: 5000 });
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.sheet .md-edit')?.value.includes('[[Recipes]]'), null, { timeout: 5000 });

    await page.keyboard.type(' and [[Archive');
    await page.waitForFunction(() => {
      const btns = [...document.querySelectorAll('.sheet-links button')];
      return btns.length >= 2 && btns[0].classList.contains('on') && btns[0].textContent.trim() === 'New note: Archive' && btns[1].textContent.includes('Salt Marsh');
    }, null, { timeout: 5000 });
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.sheet .md-edit')?.value.includes('[[Salt Marsh]]'), null, { timeout: 5000 });

    // 6. Typing the name of the very note you are in ("Links Test") offers no "New note".
    await page.keyboard.type(' and [[Links Test');
    await page.waitForTimeout(250);
    assert.equal(await page.locator('.sheet-links button').count(), 0, 'self-note name must not offer New note');
    await page.keyboard.press('Escape');
    // Re-enter to test fast typing of a missing name.
    await page.locator('.sheet .md-block', { hasText: 'Start.' }).click();
    await page.locator('.sheet .md-edit:focus').waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('End');

    // 6. Typing a missing name fast and pressing Enter before the popup settles still writes the new name, never an unrelated note.
    await page.keyboard.type(' and [[');
    await page.waitForSelector('.sheet-links button', { timeout: 5000 });
    await page.keyboard.type('Uncharted Reef');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.sheet .md-edit')?.value.includes('[[Uncharted Reef]]'), null, { timeout: 5000 });

    await page.keyboard.press('Escape');
    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('open note shows its folder quietly beside chevron without filing rules, jumps bar there on press, hides at root, and Move -> Find folder syncs bar and clears stale toast', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    // 1. Open note in Fieldwork/Coastal without filing rules: folder indicator stands quietly beside chevron.
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/${encodeURIComponent('Fieldwork/Coastal/Harbour Dusk.md')}`, { waitUntil: 'domcontentloaded' });
    const folderBtn = page.locator('.ns-head .ns-folder');
    await folderBtn.waitFor({ state: 'visible', timeout: 10000 });
    assert.equal((await folderBtn.innerText()).trim(), 'Coastal');
    assert.equal(await folderBtn.getAttribute('title'), 'Fieldwork › Coastal');

    // Browse the left bar up to root while staying on the note, then press the folder word -> bar jumps to Coastal without leaving the note.
    await page.locator('#rail-here .nc-crumb[data-dest=""]').click();
    await page.waitForFunction(() => !document.querySelector('#rail-here .nc-way')?.dataset.cur, null, { timeout: 5000 });
    await folderBtn.click();
    await page.waitForFunction(() => document.querySelector('#rail-here .nc-way')?.dataset.cur === 'Fieldwork/Coastal', null, { timeout: 5000 });
    assert.ok(decodeURIComponent(await page.evaluate(() => location.hash)).endsWith('Fieldwork/Coastal/Harbour Dusk.md'), 'pressing folder word navigated away from the open note');

    // 2. Open note at root: nothing stands there.
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/${encodeURIComponent('Root Log.md')}`, { waitUntil: 'domcontentloaded' });
    await page.locator('.sheet .md-block', { hasText: 'A loose note at the top level.' }).waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await page.locator('.ns-head .ns-folder').isHidden(), true, 'root note should not show a folder indicator');

    // 3. Move via This note -> Move -> Find folder:
    //    - Put it here is quiet in the folder the note is already in, bright in another folder.
    //    - Choosing Drafts via Find folder moves the note AND updates the left bar to Drafts with note highlighted.
    //    - Navigating to another note clears the "Moved … Step back" toast.
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/${encodeURIComponent('Fieldwork/Coastal/Harbour Dusk.md')}`, { waitUntil: 'domcontentloaded' });
    await page.locator('.ns-head .nc-more').click();
    await page.locator('.mind-menu button', { hasText: 'Move' }).first().click();
    await page.waitForSelector('#rail-here .nc-dest');

    const putBtn = page.locator('#rail-here .nc-move-acts button', { hasText: 'Put it here' });
    assert.equal(await putBtn.evaluate(el => el.classList.contains('is-quiet') && !el.classList.contains('main')), true, 'Put it here should be quiet in current folder');

    await page.locator('#rail-here .nc-crumb[data-dest="Fieldwork"]').click();
    await page.waitForFunction(() => document.querySelector('#rail-here .nc-way')?.dataset.cur === 'Fieldwork', null, { timeout: 5000 });
    assert.equal(await putBtn.evaluate(el => el.classList.contains('main') && !el.classList.contains('is-quiet')), true, 'Put it here should be prominent in another folder');

    await page.locator('#rail-here .nc-dest').fill('Drafts');
    await page.locator('#rail-here .nc-dest-hit[data-dest="Drafts"]').click();

    await waitForCondition(async () => {
      try {
        await fs.access(path.join(notesDir, 'Drafts', 'Harbour Dusk.md'));
        return true;
      } catch {
        return false;
      }
    }, 'Harbour Dusk was not moved to Drafts', 10000);

    await page.waitForFunction(() => document.querySelector('#rail-here .nc-way')?.dataset.cur === 'Drafts', null, { timeout: 5000 });
    await page.waitForFunction(() => document.querySelector('#rail-here .nc-tree a.nc-note.on')?.dataset.id === 'Drafts/Harbour Dusk.md', null, { timeout: 5000 });
    assert.equal((await page.locator('.ns-head .ns-folder').innerText()).trim(), 'Drafts');
    await page.locator('#toast button', { hasText: 'Step back' }).waitFor({ state: 'visible', timeout: 5000 });

    // Step back puts the note back into Fieldwork/Coastal AND returns the left bar to Fieldwork/Coastal.
    await page.locator('#toast button', { hasText: 'Step back' }).click();
    await waitForCondition(async () => {
      try {
        await fs.access(path.join(notesDir, 'Fieldwork', 'Coastal', 'Harbour Dusk.md'));
        return true;
      } catch {
        return false;
      }
    }, 'Step back did not return Harbour Dusk to Fieldwork/Coastal', 10000);
    await page.waitForFunction(() => document.querySelector('#rail-here .nc-way')?.dataset.cur === 'Fieldwork/Coastal', null, { timeout: 5000 });
    assert.equal((await page.locator('.ns-head .ns-folder').innerText()).trim(), 'Coastal');

    // Move to Drafts again so we also verify that navigating away dismisses the older "Moved … Step back" toast.
    await page.locator('.ns-head .nc-more').click();
    await page.locator('.mind-menu button', { hasText: 'Move' }).first().click();
    await page.waitForSelector('#rail-here .nc-dest');
    await page.locator('#rail-here .nc-dest').fill('Drafts');
    await page.locator('#rail-here .nc-dest-hit[data-dest="Drafts"]').click();
    await page.waitForFunction(() => document.querySelector('#rail-here .nc-way')?.dataset.cur === 'Drafts', null, { timeout: 5000 });
    await page.locator('#toast button', { hasText: 'Step back' }).waitFor({ state: 'visible', timeout: 5000 });

    // Navigating to another note dismisses the older "Moved … Step back" toast.
    await page.locator('#rail-here .nc-tree a.nc-note[data-id="Drafts/Existing Draft.md"]').click();
    await page.locator('.sheet .md-block', { hasText: 'Kept in Drafts.' }).waitFor({ state: 'visible', timeout: 10000 });
    await page.waitForFunction(() => document.getElementById('toast')?.hidden === true, null, { timeout: 5000 });

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('checklist lines in link hover preview AND margin preview get a clean separator', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/${encodeURIComponent('Fieldwork/Preview Host.md')}`, { waitUntil: 'domcontentloaded' });
    const link = page.locator('.sheet a.wl', { hasText: 'Checklist Note' }).first();
    await link.waitFor({ state: 'visible', timeout: 10000 });
    await link.hover();
    await page.waitForSelector('.wl-hover', { timeout: 5000 });
    const text = await page.locator('.wl-hover .wl-hover-body').innerText();
    assert.ok(
      text.includes('Check weather · Call harbourmaster · Pack oilskins'),
      `checklist items were not cleanly separated in hover preview: ${JSON.stringify(text)}`,
    );
    assert.ok(!text.includes('[ ]') && !text.includes('[x]'), `raw checkbox syntax leaked into hover preview: ${JSON.stringify(text)}`);

    const marginText = await page.locator('.mg-to .mg-say').first().innerText();
    assert.ok(
      marginText.includes('Check weather · Call harbourmaster · Pack oilskins'),
      `checklist items were not cleanly separated in margin preview: ${JSON.stringify(marginText)}`,
    );
    assert.ok(!marginText.includes('[ ]') && !marginText.includes('[x]'), `raw checkbox syntax leaked into margin preview: ${JSON.stringify(marginText)}`);

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });
} finally {
  await browser.close().catch(() => {});
  await srv.stop().catch(() => {});
}
process.exit(runner.finish() ? 1 : 0);

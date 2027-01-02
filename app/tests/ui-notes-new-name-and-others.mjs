#!/usr/bin/env node
// Verifies that no inline name field takes a half-written name while you are still in it
// (autosave, slow save answering late, another window's news, or window blur / Alt+Tab):
// 1. Brand-new note (and existing note) title
// 2. Folder rename in the left bar
// 3. Project title (blank Studio sheet and Contents drawer)
// 4. Chapter title (Studio editor and Contents drawer)
// 5. Canvas card (verified move-only, no editable card name)
// 6. Shelf (book Edit details #det-collections)
// 7. Template name
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson, ensureDir } from '../server/fs-atomic.mjs';
import { createNote } from '../server/notes/store.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-new-name-'));
const archiveDir = path.join(root, 'archive');

await ensureArchiveLayout(archiveDir);
await ensureDir(path.join(archiveDir, 'memory', 'notes', 'Harbour'));
await ensureDir(path.join(archiveDir, 'templates', 'note'));
await ensureDir(path.join(archiveDir, 'books', 'w-harbour', 'text'));

await createNote(archiveDir, { path: 'Existing.md', content: 'Initial line.\n' });
await createNote(archiveDir, { path: 'Harbour/Quay.md', content: 'Lanterns along the quay.\n' });
await fs.writeFile(
  path.join(archiveDir, 'memory', 'notes', 'Board.canvas'),
  JSON.stringify({
    nodes: [{ id: 'n1', type: 'text', text: 'Card One', x: 40, y: 40, width: 220, height: 120 }],
    edges: [],
  }) + '\n',
);
await fs.writeFile(
  path.join(archiveDir, 'templates', 'note', 'Draft Note.md'),
  'Opening line.\n',
);
await atomicWriteJson(path.join(archiveDir, 'books', 'w-harbour', 'meta.json'), {
  id: 'w-harbour',
  title: 'Harbour Almanac',
  short: 'Harbour Almanac',
  author: 'M. Reed',
  language: 'en',
  kind: 'book',
  status: 'reading',
  format: 'epub',
  collections: ['Maritime'],
  textIds: ['t-harbour-1'],
});
await atomicWriteJson(path.join(archiveDir, 'books', 'w-harbour', 'text', '01.json'), {
  id: 't-harbour-1',
  workId: 'w-harbour',
  title: 'Chapter 1',
  blocks: [{ id: 't-harbour-1:1', text: 'The tide turned at dusk.' }],
});

const server = await startRealServer({ archiveDir, keepArchive: true });
const browser = await launchBrowser();
const errors = [];

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, server);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => errors.push(e.message));

  const go = (hash) => page.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#${hash}`, { timeout: 45000 });
  const listNoteFiles = async (sub = '') => {
    const dir = sub ? path.join(archiveDir, 'memory', 'notes', sub) : path.join(archiveDir, 'memory', 'notes');
    return (await fs.readdir(dir).catch(() => [])).filter((f) => f.endsWith('.md'));
  };

  await runner.check('brand-new note never saves under a half-written name while typing in title or on Alt+Tab', async () => {
    const postedTitles = [];
    let releasePost = null;
    const postHeld = new Promise((r) => { releasePost = r; });
    let sawPost = null;
    const postArrived = new Promise((r) => { sawPost = r; });

    await page.route('**/api/notes/file', async (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        postedTitles.push(body.title);
        sawPost?.();
        await postHeld;
      }
      await route.continue();
    });

    await go('human-memory/new');
    await page.waitForSelector('.ns-title');
    await page.click('.sheet');
    await page.keyboard.type('Harbour fog at dawn');

    // Move to the title right away and type half a name BEFORE the first autosave fires.
    await page.click('.ns-title');
    await page.keyboard.type('HalfNew');

    // Wait for the first autosave POST to arrive while focus is still in the title.
    await postArrived;
    assert.equal(postedTitles.length, 1);
    assert.equal(postedTitles[0], 'Harbour fog at dawn', `expected suggested first line, not half name: ${postedTitles[0]}`);

    // Simulate Alt+Tab (window blur while document.activeElement stays on .ns-title) while POST is still held.
    await page.evaluate(() => {
      const t = document.querySelector('.ns-title');
      t.dispatchEvent(new FocusEvent('blur', { bubbles: false }));
      window.dispatchEvent(new Event('blur'));
    });

    // Release the held POST while still focused in .ns-title with 'HalfNew'.
    releasePost();
    await waitForCondition(async () => (await listNoteFiles()).includes('Harbour fog at dawn.md'), 'initial file was not created', 8000);
    await page.waitForTimeout(250);

    // Must still be 'Harbour fog at dawn.md' on disk (NEVER HalfNew.md), and title box must keep 'HalfNew'.
    assert.equal((await listNoteFiles()).includes('HalfNew.md'), false, 'HalfNew.md must never be created');
    assert.equal(await page.inputValue('.ns-title'), 'HalfNew', 'in-progress title must stay intact');

    // Finish typing the full name and press Enter to leave the title.
    await page.keyboard.type(' Complete');
    await page.keyboard.press('Enter');

    await waitForCondition(async () => (await listNoteFiles()).includes('HalfNew Complete.md'), 'final note name was not saved', 8000);
    assert.equal((await listNoteFiles()).includes('HalfNew.md'), false, 'HalfNew.md never existed');
    assert.equal((await listNoteFiles()).includes('Harbour fog at dawn.md'), false, 'temporary suggested name was renamed away');

    // No "Step back" toast pointing to a half name.
    const toastText = await page.locator('#toast:not([hidden])').textContent().catch(() => '');
    assert.doesNotMatch(toastText || '', /Renamed\./i, `naming an untitled note should not offer Step back to a half name: ${toastText}`);

    await page.unroute('**/api/notes/file');
  });

  await runner.check('brand-new note given a taken title keeps that title as "Name 2" instead of its first words when the tab closes', async () => {
    await createNote(archiveDir, { path: 'Harbour Log.md', content: 'Earlier harbour log.\n' });

    // Case 1: new note given a taken title + body words, then tab closes right away.
    const p1 = await ctx.newPage();
    p1.setDefaultTimeout(20000);
    p1.on('pageerror', (e) => errors.push(e.message));
    await p1.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#human-memory/new`, { timeout: 45000 });
    await p1.waitForSelector('.ns-title');
    await p1.click('.ns-title');
    await p1.keyboard.type('Harbour Log');
    await p1.keyboard.press('Enter');
    await p1.locator('.ns-body textarea.md-edit').waitFor();
    await p1.keyboard.type('Gulls over the breakwater');
    await p1.close({ runBeforeUnload: true });

    await waitForCondition(async () => {
      const text = await fs.readFile(path.join(archiveDir, 'memory', 'notes', 'Harbour Log 2.md'), 'utf8').catch(() => '');
      return text.includes('Gulls over the breakwater');
    }, 'new note with taken title did not save as Harbour Log 2.md with its body words', 8000);
    const files1 = await listNoteFiles();
    assert.equal(files1.includes('Gulls over the breakwater.md'), false, `note was named after its first words instead of Harbour Log 2.md: ${JSON.stringify(files1)}`);
    assert.equal(files1.includes('Untitled.md'), false, `Untitled.md should not remain: ${JSON.stringify(files1)}`);

    // Case 2: untitled note autosaved with body words, then given a taken title, then tab closes right away.
    const p2 = await ctx.newPage();
    p2.setDefaultTimeout(20000);
    p2.on('pageerror', (e) => errors.push(e.message));
    await p2.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#human-memory/new`, { timeout: 45000 });
    await p2.waitForSelector('.ns-title');
    await p2.click('.sheet');
    await p2.keyboard.type('Lantern oil by the pier');
    await waitForCondition(async () => (await listNoteFiles()).some((f) => f === 'Untitled.md' || f === 'Lantern oil by the pier.md'), 'untitled draft did not autosave', 8000);
    await p2.click('.ns-title');
    await p2.keyboard.type('Harbour Log');
    await p2.close({ runBeforeUnload: true });

    await waitForCondition(async () => {
      const text = await fs.readFile(path.join(archiveDir, 'memory', 'notes', 'Harbour Log 3.md'), 'utf8').catch(() => '');
      return text.includes('Lantern oil by the pier');
    }, 'untitled note given taken title did not become Harbour Log 3.md', 8000);
    const files2 = await listNoteFiles();
    assert.equal(files2.includes('Lantern oil by the pier.md'), false, `temporary first-words file remained: ${JSON.stringify(files2)}`);
    assert.equal(await fs.readFile(path.join(archiveDir, 'memory', 'notes', 'Harbour Log.md'), 'utf8'), 'Earlier harbour log.\n');
  });

  await runner.check('Ctrl+S in the title box updates to the real saved name without false conflicts or moving the caret out of a word being typed', async () => {
    await createNote(archiveDir, { path: 'Tides.md', content: 'First tides note.\n' });
    const moves = [];
    await page.route('**/api/notes/move', async (route) => {
      if (route.request().method() === 'POST') moves.push(route.request().postDataJSON());
      await route.continue();
    });

    try {
      // 1. Brand-new note with taken title + Ctrl+S: box updates to "Tides 2", then Enter + typing saves cleanly with no 409 toast.
      await go('human-memory/new');
      await page.waitForSelector('.ns-title');
      await page.click('.ns-title');
      await page.keyboard.type('Tides');
      await page.keyboard.press('Control+s');
      await waitForCondition(async () => (await page.inputValue('.ns-title')) === 'Tides 2', 'title box did not update to Tides 2 after Ctrl+S', 8000);
      assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('ns-title')), true, 'focus stayed in title box');
      assert.equal(await page.evaluate(() => document.querySelector('.ns-title').selectionStart), 'Tides 2'.length, 'caret stayed at end');
      await page.keyboard.press('Enter');
      await page.locator('.ns-body textarea.md-edit').waitFor();
      await page.keyboard.type('Spring tide at noon.');
      await waitForCondition(async () => (await fs.readFile(path.join(archiveDir, 'memory', 'notes', 'Tides 2.md'), 'utf8').catch(() => '')).includes('Spring tide at noon.'), 'body words were not saved to Tides 2.md', 8000);
      assert.equal(moves.length, 0, `Enter after Ctrl+S should not try a second rename: ${JSON.stringify(moves)}`);
      const toastText = await page.locator('#toast:not([hidden])').textContent().catch(() => '');
      assert.doesNotMatch(toastText || '', /already a note called Tides/i, `unexpected conflict toast: ${toastText}`);

      // 2. Untitled note autosaved first, then given taken title + Ctrl+S with caret inside the word: box updates to "Tides 3" and keeps caret offset.
      await go('human-memory/new');
      await page.waitForSelector('.ns-title');
      await page.click('.sheet');
      await page.keyboard.type('Neap tide at dusk.');
      await waitForCondition(async () => (await listNoteFiles()).some((f) => f === 'Untitled.md' || f === 'Neap tide at dusk.md'), 'untitled draft did not autosave', 8000);
      await page.click('.ns-title');
      await page.keyboard.type('Tides');
      await page.evaluate(() => document.querySelector('.ns-title').setSelectionRange(2, 2));
      await page.keyboard.press('Control+s');
      await waitForCondition(async () => (await page.inputValue('.ns-title')) === 'Tides 3', 'title box did not update to Tides 3 after Ctrl+S on untitled note', 8000);
      const caret = await page.evaluate(() => {
        const el = document.querySelector('.ns-title');
        return [el.selectionStart, el.selectionEnd];
      });
      assert.deepEqual(caret, [2, 2], `caret moved away from offset 2: ${JSON.stringify(caret)}`);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(250);
      const toastText2 = await page.locator('#toast:not([hidden])').textContent().catch(() => '');
      assert.doesNotMatch(toastText2 || '', /already a note called Tides/i, `unexpected conflict toast after untitled Ctrl+S: ${toastText2}`);

      // 3. Typing more while a Ctrl+S save is in flight keeps what is being typed and does not move the caret.
      let releasePost = null;
      const postHeld = new Promise((r) => { releasePost = r; });
      let sawPost = null;
      const postArrived = new Promise((r) => { sawPost = r; });
      await page.route('**/api/notes/file', async (route) => {
        if (route.request().method() === 'POST') {
          sawPost?.();
          await postHeld;
        }
        await route.continue();
      });
      try {
        await go('human-memory/new');
        await page.waitForSelector('.ns-title');
        await page.click('.ns-title');
        await page.keyboard.type('Tides');
        await page.keyboard.press('Control+s');
        await postArrived;
        await page.keyboard.type(' of May');
        releasePost();
        await waitForCondition(async () => (await listNoteFiles()).includes('Tides 4.md'), 'held Ctrl+S did not create Tides 4.md', 8000);
        await page.waitForTimeout(200);
        assert.equal(await page.inputValue('.ns-title'), 'Tides of May', 'in-progress title after Ctrl+S must not be overwritten');
        await page.keyboard.press('Enter');
        await waitForCondition(async () => (await listNoteFiles()).includes('Tides of May.md'), 'final title after Enter did not rename note', 8000);
      } finally {
        await page.unroute('**/api/notes/file');
      }
    } finally {
      await page.unroute('**/api/notes/move');
    }
  });

  await runner.check('existing note: late body save does not take a half-written name when you return to the title', async () => {
    let releasePut = null;
    const putHeld = new Promise((r) => { releasePut = r; });
    let sawPut = null;
    const putArrived = new Promise((r) => { sawPut = r; });
    const moves = [];

    await page.route('**/api/notes/file', async (route) => {
      if (route.request().method() === 'PUT') {
        sawPut?.();
        await putHeld;
      }
      await route.continue();
    });
    await page.route('**/api/notes/move', async (route) => {
      moves.push(route.request().postDataJSON());
      await route.continue();
    });

    await go('human-memory/n/Existing.md');
    await page.waitForSelector('.ns-title');
    await page.click('.sheet');
    await page.keyboard.type(' Added words.');
    await putArrived;

    // Return to title and type half a name while PUT is in flight.
    await page.click('.ns-title');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('HalfEx');
    await page.evaluate(() => {
      document.querySelector('.ns-title').dispatchEvent(new FocusEvent('blur', { bubbles: false }));
    });
    releasePut();
    await page.waitForTimeout(350);

    assert.equal(moves.length, 0, 'no move should fire while still in the title');
    assert.equal(await page.inputValue('.ns-title'), 'HalfEx');

    await page.keyboard.type('isting');
    await page.keyboard.press('Enter');
    await waitForCondition(async () => (await listNoteFiles()).includes('HalfExisting.md'), 'final existing note rename did not complete', 8000);
    assert.equal(moves.length, 1);
    assert.equal(moves[0].to, 'HalfExisting.md');

    await page.unroute('**/api/notes/file');
    await page.unroute('**/api/notes/move');
  });

  await runner.check('folder rename in the bar survives Alt+Tab and external note news without taking a half name', async () => {
    await go('human-memory/n/Harbour/Quay.md');
    await page.waitForSelector('.nc-tree');
    // Go to root in bar and open Harbour's menu -> Rename
    const backBtn = page.locator('.nc-up');
    if (await backBtn.count()) await backBtn.click();
    const harbourRow = page.locator('.nc-row', { hasText: 'Harbour' }).first();
    await harbourRow.waitFor({ state: 'visible' });
    await harbourRow.locator('.nc-more').click();
    await page.locator('.menu-list button:has-text("Rename")').click();
    await page.waitForSelector('input.nc-name');
    await page.keyboard.type('HalfPort');

    // Simulate Alt+Tab (blur while document.activeElement stays on input.nc-name).
    await page.evaluate(() => {
      const box = document.querySelector('input.nc-name');
      box.dispatchEvent(new FocusEvent('blur', { bubbles: false }));
      window.dispatchEvent(new Event('blur'));
    });
    // Simulate another window adding a note in the background.
    await createNote(archiveDir, { path: 'Harbour/Other.md', content: 'External note.\n' });
    await page.waitForTimeout(400);

    assert.equal(await page.locator('input.nc-name').count(), 1, 'folder rename input stayed open after Alt+Tab and external news');
    assert.equal(await page.inputValue('input.nc-name'), 'HalfPort');
    await fs.access(path.join(archiveDir, 'memory', 'notes', 'Harbour'));

    await page.keyboard.type('side');
    await page.keyboard.press('Enter');
    await waitForCondition(async () => {
      try { await fs.access(path.join(archiveDir, 'memory', 'notes', 'HalfPortside')); return true; } catch { return false; }
    }, 'folder did not rename to HalfPortside', 8000);
  });

  await runner.check('project title on blank sheet and Contents drawer never takes a half name on held save or Alt+Tab', async () => {
    const createdTitles = [];
    let releaseCreate = null;
    const createHeld = new Promise((r) => { releaseCreate = r; });
    let sawCreate = null;
    const createArrived = new Promise((r) => { sawCreate = r; });

    let createdMsId = null;
    await page.route('**/api/manuscripts', async (route) => {
      if (route.request().method() === 'POST') {
        createdTitles.push(route.request().postDataJSON()?.title);
        sawCreate?.();
        await createHeld;
      }
      await route.continue();
    });

    await go('studio');
    await page.waitForSelector('.blank-sheet');
    await page.click('.blank-text');
    await page.keyboard.type('Opening line of a brand new novel.');
    await createArrived;
    // Move focus into .blank-title and type half a project title while POST is held.
    await page.click('.blank-title');
    await page.keyboard.type('HalfProj');

    // Release POST, then fire Alt+Tab blur while still focused in .blank-title.
    releaseCreate();
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const t = document.querySelector('.blank-title');
      t?.dispatchEvent(new FocusEvent('blur', { bubbles: false }));
      window.dispatchEvent(new Event('blur'));
    });
    await page.waitForTimeout(300);

    // Blank sheet must NOT have handed over with 'HalfProj' on Alt+Tab!
    assert.equal(await page.locator('.blank-title').count(), 1, 'blank sheet stayed open during Alt+Tab');
    assert.equal(await page.inputValue('.blank-title'), 'HalfProj');
    assert.equal(createdTitles[0], 'Untitled', `POST /api/manuscripts must not take half title: ${createdTitles[0]}`);

    // Finish title and press Enter -> hands over to Studio with full title.
    await page.keyboard.type('ect Full');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.cm-content');
    await waitForCondition(async () => {
      const dirs = await fs.readdir(path.join(archiveDir, 'manuscripts')).catch(() => []);
      for (const id of dirs) {
        const meta = JSON.parse(await fs.readFile(path.join(archiveDir, 'manuscripts', id, 'manuscript.json'), 'utf8'));
        if (meta.title === 'HalfProject Full') { createdMsId = id; return true; }
      }
      return false;
    }, 'new project did not receive full title HalfProject Full', 10000);
    await page.unroute('**/api/manuscripts');

    // Contents drawer project title (.pp-book): visibilitychange hidden must not commit half title.
    const patchedTitles = [];
    await page.route(`**/api/manuscripts/${createdMsId}`, async (route) => {
      if (route.request().method() === 'PATCH') {
        patchedTitles.push(route.request().postDataJSON()?.title);
      }
      await route.continue();
    });
    await go(`studio/${createdMsId}`);
    await page.waitForSelector('.cm-content');
    await page.keyboard.press('Alt+c');
    await page.waitForSelector('.pp-book-more');
    await page.click('.pp-book-more');
    await page.waitForSelector('.pp-book:visible');
    await page.click('.pp-book');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('HalfTide');
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    });
    await page.waitForTimeout(250);
    assert.equal(patchedTitles.length, 0, `visibilitychange must not commit half project title: ${patchedTitles}`);
    await page.keyboard.type(' Book');
    await page.keyboard.press('Tab');
    await waitForCondition(async () => {
      const meta = JSON.parse(await fs.readFile(path.join(archiveDir, 'manuscripts', createdMsId, 'manuscript.json'), 'utf8'));
      return meta.title === 'HalfTide Book';
    }, 'project title did not save after leaving .pp-book', 8000);
    await page.unroute(`**/api/manuscripts/${createdMsId}`);
  });

  await runner.check('chapter title in Studio is held while caret stays in the title line, and saves when leaving it', async () => {
    const dirs = await fs.readdir(path.join(archiveDir, 'manuscripts'));
    const msId = dirs[0];
    const metaBefore = JSON.parse(await fs.readFile(path.join(archiveDir, 'manuscripts', msId, 'manuscript.json'), 'utf8'));
    const origChTitle = metaBefore.chapters[0].title || '';

    const sentOrders = [];
    await page.route(`**/api/manuscripts/${msId}/draft`, async (route) => {
      if (route.request().method() === 'PUT') {
        sentOrders.push(route.request().postDataJSON()?.order || []);
      }
      await route.continue();
    });

    await go(`studio/${msId}`);
    await page.waitForSelector('.cm-content');
    // Put caret at end of chapter 1's title line.
    await page.click('.cm-line.ed-opening');
    await page.keyboard.press('End');
    await page.keyboard.type('HalfCh');

    // Wait past Studio's 800ms autosave pause AND simulate Alt+Tab blur on contentDOM.
    await page.waitForTimeout(1150);
    await page.evaluate(() => {
      const dom = document.querySelector('.cm-content');
      dom.dispatchEvent(new FocusEvent('blur', { bubbles: false }));
      window.dispatchEvent(new Event('blur'));
    });
    await page.waitForTimeout(250);

    const diskWhileTyping = JSON.parse(await fs.readFile(path.join(archiveDir, 'manuscripts', msId, 'manuscript.json'), 'utf8'));
    assert.equal(diskWhileTyping.chapters[0].title || '', origChTitle, `half chapter title must not be saved while caret is in title: ${diskWhileTyping.chapters[0].title}`);
    assert.equal(sentOrders.some((o) => o.some((e) => String(e.title || '').includes('HalfCh'))), false, 'PUT /draft must not send half chapter title');

    // Finish typing the chapter title and move caret into the body with ArrowDown.
    await page.keyboard.type('apter Tide');
    await page.keyboard.press('ArrowDown');

    await waitForCondition(async () => {
      const meta = JSON.parse(await fs.readFile(path.join(archiveDir, 'manuscripts', msId, 'manuscript.json'), 'utf8'));
      return meta.chapters[0].title === origChTitle + 'HalfChapter Tide';
    }, 'finished chapter title did not save after leaving title line', 8000);

    await page.unroute(`**/api/manuscripts/${msId}/draft`);
  });

  await runner.check('canvas card has no inline editable name input (move-only)', async () => {
    await go('human-memory/n/Board.canvas');
    await page.waitForSelector('.cv-node');
    const editableInCard = await page.locator('.cv-node input, .cv-node textarea, .cv-node [contenteditable="true"]').count();
    assert.equal(editableInCard, 0, 'canvas cards have no inline name editing');
  });

  await runner.check('shelf field (#det-collections) does not autosave a half-written shelf while focused', async () => {
    const patches = [];
    await page.route('**/api/works/w-harbour', async (route) => {
      if (route.request().method() === 'PATCH') {
        patches.push(route.request().postDataJSON());
      }
      await route.continue();
    });

    await go('library/w-harbour/details?edit=1');
    await page.waitForSelector('#det-collections');
    await page.click('#det-collections');
    await page.keyboard.press('End');
    await page.keyboard.type(', HalfSh');

    // Wait past the 900ms timer used by other fields.
    await page.waitForTimeout(1200);
    assert.equal(patches.length, 0, `half-written shelf must not autosave while focused: ${JSON.stringify(patches)}`);

    // Finish typing and press Enter -> saves complete shelf list.
    await page.keyboard.type('elf');
    await page.keyboard.press('Enter');
    await waitForCondition(() => patches.length === 1, 'shelf did not save on Enter', 8000);
    assert.deepEqual(patches[0].collections, ['Maritime', 'HalfShelf']);

    await page.unroute('**/api/works/w-harbour');
  });

  await runner.check('template name survives slow body save, Alt+Tab, and visibilitychange without taking a half name', async () => {
    let releaseBodyPut = null;
    const bodyPutHeld = new Promise((r) => { releaseBodyPut = r; });
    let sawBodyPut = null;
    const bodyPutArrived = new Promise((r) => { sawBodyPut = r; });
    const renamePuts = [];

    await page.route('**/api/templates/file*', async (route) => {
      if (route.request().method() === 'PUT') {
        const body = route.request().postDataJSON();
        if (body?.name) {
          renamePuts.push(body.name);
        } else if (body?.page !== undefined) {
          sawBodyPut?.();
          await bodyPutHeld;
        }
      }
      await route.continue();
    });

    await go('human-memory/templates/note/Draft%20Note.md');
    await page.waitForSelector('.ns-title');
    await page.click('.sheet');
    await page.keyboard.type(' Extra line.');
    await bodyPutArrived;

    // Move to template title and type half a name while body save is still in flight.
    await page.click('.ns-title');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('HalfTpl');

    // Simulate Alt+Tab and visibilitychange hidden while focused in template title.
    await page.evaluate(() => {
      const t = document.querySelector('.ns-title');
      t.dispatchEvent(new FocusEvent('blur', { bubbles: false }));
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    });

    releaseBodyPut();
    await page.waitForTimeout(350);

    assert.equal(renamePuts.length, 0, `template must not rename while still in title: ${renamePuts}`);
    assert.equal(await page.inputValue('.ns-title'), 'HalfTpl');

    // Finish template name and press Enter.
    await page.keyboard.type('ate Name');
    await page.keyboard.press('Enter');
    await waitForCondition(() => renamePuts.includes('HalfTplate Name'), 'template did not rename after Enter', 8000);
    assert.deepEqual(renamePuts, ['HalfTplate Name']);

    await page.unroute('**/api/templates/file*');
  });

  await runner.check('chapter title, project title, note title, template, and folder save on close, reload, and after Ctrl+S', async () => {
    const msDirs = await fs.readdir(path.join(archiveDir, 'manuscripts'));
    const msId = msDirs[0];
    const readMs = async () => JSON.parse(await fs.readFile(path.join(archiveDir, 'manuscripts', msId, 'manuscript.json'), 'utf8'));

    const clickChapterHeading = async (pg) => {
      await pg.waitForSelector('.cm-line.ed-opening');
      await pg.waitForFunction(() => Boolean(window.AX?.state?.page?.view));
      await pg.waitForSelector('.ch-plan-slot', { timeout: 8000 }).catch(() => {});
      const heading = pg.locator('.cm-line.ed-opening').first();
      const pos = await heading.evaluate((el) => {
        const r = document.createRange();
        r.selectNodeContents(el);
        const rects = [...r.getClientRects()];
        const o = el.getBoundingClientRect();
        if (rects.length) {
          const b = rects.at(-1);
          return { x: Math.max(4, b.x - o.x + b.width - 2), y: b.y - o.y + b.height / 2 };
        }
        const css = getComputedStyle(el);
        const pt = parseFloat(css.paddingTop) || 0;
        const pb = parseFloat(css.paddingBottom) || 0;
        return { x: 12, y: pt + Math.max(4, (o.height - pt - pb) / 2) };
      });
      await heading.click({ position: pos });
      await pg.keyboard.press('End');
    };

    // --- 1. Chapter title: close at once; wait + reload; Ctrl+S + type + close; restored draft not held again; leave place ---
    const p1 = await ctx.newPage();
    p1.setDefaultTimeout(20000);
    p1.on('pageerror', (e) => errors.push(e.message));
    await p1.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#studio/${msId}`, { timeout: 45000 });
    await clickChapterHeading(p1);
    await p1.keyboard.type(' Close1');
    const seen1 = await p1.locator('.cm-line.ed-opening').first().textContent();
    assert.ok((seen1 || '').endsWith('Close1'), `expected Close1 in heading before close, got: ${JSON.stringify(seen1)}`);
    await p1.close({ runBeforeUnload: true });
    await waitForCondition(async () => (await readMs()).chapters[0].title.endsWith('Close1'), 'chapter title not saved on immediate close', 8000).catch(async (e) => {
      throw new Error(`${e.message} (disk title: ${JSON.stringify((await readMs()).chapters[0].title)})`);
    });

    const p2 = await ctx.newPage();
    p2.setDefaultTimeout(20000);
    p2.on('pageerror', (e) => errors.push(e.message));
    await p2.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#studio/${msId}`, { timeout: 45000 });
    await clickChapterHeading(p2);
    await p2.keyboard.type(' Reload2');
    await p2.waitForTimeout(1050);
    await p2.reload();
    await p2.waitForSelector('.cm-line.ed-opening');
    await waitForCondition(async () => (await readMs()).chapters[0].title.endsWith('Reload2'), 'chapter title not saved on wait + reload', 8000);

    await clickChapterHeading(p2);
    await p2.keyboard.type(' Save3');
    await p2.keyboard.press('Control+s');
    await waitForCondition(async () => (await readMs()).chapters[0].title.endsWith('Save3'), 'chapter title not saved on Ctrl+S', 8000);
    await p2.keyboard.type(' After4');
    await p2.close({ runBeforeUnload: true });
    await waitForCondition(async () => (await readMs()).chapters[0].title.endsWith('After4'), 'chapter title typed after Ctrl+S not saved on close', 8000);

    // Restored title from localStorage with caret in heading must not be held a second time, and leaving the place saves too.
    const p3 = await ctx.newPage();
    p3.setDefaultTimeout(20000);
    p3.on('pageerror', (e) => errors.push(e.message));
    await p3.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#studio/${msId}`, { timeout: 45000 });
    await clickChapterHeading(p3);
    await p3.route(`**/api/manuscripts/${msId}/draft`, async (route) => {
      if (route.request().method() === 'PUT') return route.abort();
      await route.continue();
    });
    await p3.keyboard.type(' Restored5');
    await p3.waitForTimeout(450); // let journal write to localStorage
    await p3.unroute(`**/api/manuscripts/${msId}/draft`);
    await p3.close({ runBeforeUnload: false }); // kill tab without pagehide so only localStorage holds Restored5
    assert.equal((await readMs()).chapters[0].title.endsWith('Restored5'), false, 'aborted close left Restored5 only in browser storage');

    const p4 = await ctx.newPage();
    p4.setDefaultTimeout(20000);
    p4.on('pageerror', (e) => errors.push(e.message));
    await p4.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#studio/${msId}`, { timeout: 45000 });
    await p4.waitForSelector('.cm-line.ed-opening');
    await waitForCondition(async () => (await readMs()).chapters[0].title.endsWith('Restored5'), 'restored chapter title was held again instead of saving', 8000);

    await clickChapterHeading(p4);
    await p4.keyboard.type(' Leave6');
    await p4.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#library`, { timeout: 45000 });
    await waitForCondition(async () => (await readMs()).chapters[0].title.endsWith('Leave6'), 'chapter title not saved when leaving Studio', 8000);
    await p4.close({ runBeforeUnload: true });

    // --- 2. Project title (.pp-book): close at once; wait + reload; Ctrl+S + type + close ---
    const openBookTitle = async (pg) => {
      await pg.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#studio/${msId}`, { timeout: 45000 });
      await pg.waitForSelector('.cm-content');
      await pg.keyboard.press('Alt+c');
      await pg.waitForSelector('.pp-book-more');
      await pg.click('.pp-book-more');
      await pg.waitForSelector('.pp-book:visible');
      await pg.click('.pp-book');
      await pg.keyboard.press('End');
    };
    const pp1 = await ctx.newPage();
    pp1.setDefaultTimeout(20000);
    pp1.on('pageerror', (e) => errors.push(e.message));
    await openBookTitle(pp1);
    await pp1.keyboard.type(' P1');
    await pp1.close({ runBeforeUnload: true });
    await waitForCondition(async () => (await readMs()).title.endsWith('P1'), 'project title not saved on close', 8000);

    const pp2 = await ctx.newPage();
    pp2.setDefaultTimeout(20000);
    pp2.on('pageerror', (e) => errors.push(e.message));
    await openBookTitle(pp2);
    await pp2.keyboard.type(' P2');
    await pp2.waitForTimeout(400);
    await pp2.reload();
    await pp2.waitForSelector('.cm-content');
    await waitForCondition(async () => (await readMs()).title.endsWith('P2'), 'project title not saved on wait + reload', 8000);

    await openBookTitle(pp2);
    await pp2.keyboard.type(' P3');
    await pp2.keyboard.press('Control+s');
    await waitForCondition(async () => (await readMs()).title.endsWith('P3'), 'project title not saved on Ctrl+S', 8000);
    await pp2.keyboard.type(' P4');
    await pp2.close({ runBeforeUnload: true });
    await waitForCondition(async () => (await readMs()).title.endsWith('P4'), 'project title typed after Ctrl+S not saved on close', 8000);

    // --- 3. Note title: close at once; wait + reload; Ctrl+S + type + close ---
    await createNote(archiveDir, { path: 'CloseNote.md', content: 'Body words.\n' });
    const pn1 = await ctx.newPage();
    pn1.setDefaultTimeout(20000);
    pn1.on('pageerror', (e) => errors.push(e.message));
    await pn1.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#human-memory/n/CloseNote.md`, { timeout: 45000 });
    await pn1.waitForSelector('.ns-title');
    await pn1.click('.ns-title');
    await pn1.keyboard.press('End');
    await pn1.keyboard.type(' One');
    await pn1.close({ runBeforeUnload: true });
    await waitForCondition(async () => (await listNoteFiles()).includes('CloseNote One.md'), 'note title not saved on close', 8000);

    const pn2 = await ctx.newPage();
    pn2.setDefaultTimeout(20000);
    pn2.on('pageerror', (e) => errors.push(e.message));
    await pn2.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#human-memory/n/${encodeURIComponent('CloseNote One.md')}`, { timeout: 45000 });
    await pn2.waitForSelector('.ns-title');
    await pn2.click('.ns-title');
    await pn2.keyboard.press('End');
    await pn2.keyboard.type(' Two');
    await pn2.waitForTimeout(400);
    await pn2.reload();
    await waitForCondition(async () => (await listNoteFiles()).includes('CloseNote One Two.md'), 'note title not saved on wait + reload', 8000);

    await pn2.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#human-memory/n/${encodeURIComponent('CloseNote One Two.md')}`, { timeout: 45000 });
    await pn2.waitForSelector('.ns-title');
    await pn2.click('.ns-title');
    await pn2.keyboard.press('End');
    await pn2.keyboard.type(' Three');
    await pn2.keyboard.press('Control+s');
    await waitForCondition(async () => (await listNoteFiles()).includes('CloseNote One Two Three.md'), 'note title not saved on Ctrl+S', 8000);
    await pn2.waitForFunction(() => decodeURIComponent(location.hash).includes('CloseNote One Two Three.md'), { timeout: 8000 });
    await pn2.keyboard.type(' Four');
    await pn2.close({ runBeforeUnload: true });
    await waitForCondition(async () => (await listNoteFiles()).includes('CloseNote One Two Three Four.md'), 'note title typed after Ctrl+S not saved on close', 8000);

    // --- 4. Template name: close at once; wait + reload; Ctrl+S + type + close ---
    await fs.writeFile(path.join(archiveDir, 'templates', 'note', 'CloseTpl.md'), 'Template line.\n');
    const listTpls = async () => (await fs.readdir(path.join(archiveDir, 'templates', 'note')).catch(() => [])).filter((f) => f.endsWith('.md'));

    const pt1 = await ctx.newPage();
    pt1.setDefaultTimeout(20000);
    pt1.on('pageerror', (e) => errors.push(e.message));
    await pt1.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#human-memory/templates/note/CloseTpl.md`, { timeout: 45000 });
    await pt1.waitForSelector('.ns-title');
    await pt1.click('.ns-title');
    await pt1.keyboard.press('End');
    await pt1.keyboard.type(' One');
    await pt1.close({ runBeforeUnload: true });
    await waitForCondition(async () => (await listTpls()).includes('CloseTpl One.md'), 'template name not saved on close', 8000);

    const pt2 = await ctx.newPage();
    pt2.setDefaultTimeout(20000);
    pt2.on('pageerror', (e) => errors.push(e.message));
    await pt2.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#human-memory/templates/note/${encodeURIComponent('CloseTpl One.md')}`, { timeout: 45000 });
    await pt2.waitForSelector('.ns-title');
    await pt2.click('.ns-title');
    await pt2.keyboard.press('End');
    await pt2.keyboard.type(' Two');
    await pt2.waitForTimeout(400);
    await pt2.reload();
    await waitForCondition(async () => (await listTpls()).includes('CloseTpl One Two.md'), 'template name not saved on wait + reload', 8000);

    await pt2.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#human-memory/templates/note/${encodeURIComponent('CloseTpl One Two.md')}`, { timeout: 45000 });
    await pt2.waitForSelector('.ns-title');
    await pt2.click('.ns-title');
    await pt2.keyboard.press('End');
    await pt2.keyboard.type(' Three');
    await pt2.keyboard.press('Control+s');
    await waitForCondition(async () => (await listTpls()).includes('CloseTpl One Two Three.md'), 'template name not saved on Ctrl+S', 8000);
    await pt2.waitForFunction(() => decodeURIComponent(location.hash).includes('CloseTpl One Two Three.md'), { timeout: 8000 });
    await pt2.keyboard.type(' Four');
    const seenTpl = await pt2.inputValue('.ns-title');
    assert.equal(seenTpl, 'CloseTpl One Two Three Four', `expected Four in template title before close, got: ${seenTpl}`);
    await pt2.close({ runBeforeUnload: true });
    await waitForCondition(async () => (await listTpls()).includes('CloseTpl One Two Three Four.md'), 'template name typed after Ctrl+S not saved on close', 8000);

    // --- 5. Folder in the bar: close at once; wait + reload; Ctrl+S; externally renamed or deleted ---
    await createNote(archiveDir, { path: 'CloseDir/Item.md', content: 'In folder.\n' });
    const hasDir = async (name) => { try { return (await fs.stat(path.join(archiveDir, 'memory', 'notes', name))).isDirectory(); } catch { return false; } };
    const openFolderRename = async (pg, folderName) => {
      const targetUrl = `${server.baseUrl}/ui/index.html?theme=mordant&nohint#human-memory`;
      if (pg.url() === targetUrl) await pg.reload({ timeout: 45000 });
      else await pg.goto(targetUrl, { timeout: 45000 });
      const row = pg.locator(`.nc-row[data-branch="${folderName}"]`).first();
      await row.waitFor({ state: 'visible' });
      await row.hover();
      await row.locator('.nc-row-act').click();
      await pg.locator('.menu-list button:has-text("Rename")').click();
      await pg.waitForSelector('input.nc-name');
    };

    const pf1 = await ctx.newPage();
    pf1.setDefaultTimeout(20000);
    pf1.on('pageerror', (e) => errors.push(e.message));
    await openFolderRename(pf1, 'CloseDir');
    await pf1.keyboard.type('CloseDir1');
    await pf1.close({ runBeforeUnload: true });
    await waitForCondition(() => hasDir('CloseDir1'), 'folder rename not saved on close', 8000);

    const pf2 = await ctx.newPage();
    pf2.setDefaultTimeout(20000);
    pf2.on('pageerror', (e) => errors.push(e.message));
    await openFolderRename(pf2, 'CloseDir1');
    await pf2.keyboard.type('CloseDir2');
    await pf2.waitForTimeout(400);
    await pf2.reload();
    await waitForCondition(() => hasDir('CloseDir2'), 'folder rename not saved on wait + reload', 8000);

    await openFolderRename(pf2, 'CloseDir2');
    await pf2.keyboard.type('CloseDir3');
    await pf2.keyboard.press('Control+s');
    await waitForCondition(() => hasDir('CloseDir3'), 'folder rename not saved on Ctrl+S', 8000);

    // Later point: another program renames the folder meanwhile -> Enter still renames the folder where it is now.
    await createNote(archiveDir, { path: 'ExtDir/Note.md', content: 'External move.\n' });
    await openFolderRename(pf2, 'ExtDir');
    await pf2.keyboard.type('ExtFinal');
    await fs.rename(
      path.join(archiveDir, 'memory', 'notes', 'ExtDir'),
      path.join(archiveDir, 'memory', 'notes', 'ExtMovedOutside'),
    );
    await pf2.waitForTimeout(300);
    await pf2.keyboard.press('Enter');
    await waitForCondition(() => hasDir('ExtFinal'), 'externally renamed folder did not take typed name on Enter', 8000);
    assert.equal(await hasDir('ExtMovedOutside'), false, 'externally moved folder was renamed to ExtFinal');
    await fs.access(path.join(archiveDir, 'memory', 'notes', 'ExtFinal', 'Note.md'));

    // Another program deletes the folder meanwhile -> Enter says that it is gone (never silent).
    await createNote(archiveDir, { path: 'ExtGone/Note.md', content: 'Gone.\n' });
    await openFolderRename(pf2, 'ExtGone');
    await pf2.keyboard.type('ExtGoneNew');
    await fs.rm(path.join(archiveDir, 'memory', 'notes', 'ExtGone'), { recursive: true, force: true });
    await pf2.waitForTimeout(300);
    await pf2.keyboard.press('Enter');
    await pf2.waitForSelector('#toast:not([hidden])', { timeout: 8000 });
    const goneToast = await pf2.textContent('#toast');
    assert.match(goneToast || '', /not here any more|not found/i, `expected plain toast when folder is gone, got: ${goneToast}`);

    await pf2.close();
  });

  await runner.check('untouched notes with untidy file names are never renamed or written on leave, hide, close, or note menu', async () => {
    const untidy = [
      { file: 'Two  spaces.md', stem: 'Two  spaces', tidied: 'Two spaces.md', body: 'Notes with a double space.\n' },
      { file: 'Wait....md', stem: 'Wait...', tidied: 'Wait.md', body: 'Trailing dots in the name.\n' },
      { file: '[draft] Scene.md', stem: '[draft] Scene', tidied: 'draft Scene.md', body: 'Brackets in the name.\n' },
      { file: 'Chapter #1.md', stem: 'Chapter #1', tidied: 'Chapter 1.md', body: 'Hash in the name.\n' },
    ];
    const linksBody = 'See [[Two  spaces]], [[Wait...]], [[[draft] Scene]], and [[Chapter #1]].\n';
    const notesDir = path.join(archiveDir, 'memory', 'notes');
    for (const item of untidy) {
      await fs.writeFile(path.join(notesDir, item.file), item.body);
    }
    await fs.writeFile(path.join(notesDir, 'Untidy Links.md'), linksBody);
    await fs.writeFile(path.join(notesDir, 'StayPut.md'), 'Destination note.\n');

    await go('human-memory/n/StayPut.md');
    await waitForCondition(async () => (await page.inputValue('.ns-title')) === 'StayPut', 'did not start on StayPut', 8000);

    const writes = [];
    const moves = [];
    const watchFile = async (route) => {
      const m = route.request().method();
      if (m === 'PUT' || m === 'POST' || m === 'DELETE') {
        writes.push({ method: m, url: route.request().url(), body: route.request().postData() });
      }
      await route.continue();
    };
    const watchMove = async (route) => {
      if (route.request().method() === 'POST') {
        moves.push(route.request().postDataJSON());
      }
      await route.continue();
    };
    await ctx.route('**/api/notes/file*', watchFile);
    await ctx.route('**/api/notes/move*', watchMove);

    try {
      // 1. Leave: open each of the four untidy notes in turn and navigate to another note.
      for (const item of untidy) {
        await go(`human-memory/n/${encodeURIComponent(item.file)}`);
        await page.waitForSelector('.ns-title');
        await waitForCondition(async () => (await page.inputValue('.ns-title')) === item.stem, `expected title ${item.stem}`, 8000);
        await go('human-memory/n/StayPut.md');
        await waitForCondition(async () => (await page.inputValue('.ns-title')) === 'StayPut', 'did not reach StayPut', 8000);
      }
      await page.waitForTimeout(300);
      assert.deepEqual(moves, [], `leaving untouched notes must not move them: ${JSON.stringify(moves)}`);
      assert.deepEqual(writes, [], `leaving untouched notes must not write them: ${JSON.stringify(writes)}`);

      // 2. Hide: open Two  spaces.md and hide the document.
      await go(`human-memory/n/${encodeURIComponent('Two  spaces.md')}`);
      await waitForCondition(async () => (await page.inputValue('.ns-title')) === 'Two  spaces', 'Two  spaces did not open', 8000);
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
        Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      });
      await page.waitForTimeout(300);
      assert.deepEqual(moves, [], `hiding an untouched note must not move it: ${JSON.stringify(moves)}`);
      assert.deepEqual(writes, [], `hiding an untouched note must not write it: ${JSON.stringify(writes)}`);

      // 3. Close: open Wait....md in a tab and close it with beforeunload/pagehide.
      const pClose = await ctx.newPage();
      pClose.setDefaultTimeout(20000);
      pClose.on('pageerror', (e) => errors.push(e.message));
      await pClose.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#human-memory/n/${encodeURIComponent('Wait....md')}`, { timeout: 45000 });
      await waitForCondition(async () => (await pClose.inputValue('.ns-title')) === 'Wait...', 'Wait... did not open', 8000);
      await pClose.close({ runBeforeUnload: true });
      await page.waitForTimeout(350);
      assert.deepEqual(moves, [], `closing an untouched note must not move it: ${JSON.stringify(moves)}`);
      assert.deepEqual(writes, [], `closing an untouched note must not write it: ${JSON.stringify(writes)}`);

      // 4. The note's menu: open Chapter #1.md and [draft] Scene.md and use menu actions that call P.save().
      for (const item of [untidy[2], untidy[3]]) {
        await go(`human-memory/n/${encodeURIComponent(item.file)}`);
        await waitForCondition(async () => (await page.inputValue('.ns-title')) === item.stem, `${item.stem} did not open`, 8000);
        await page.locator('button[aria-label="This note"]').click();
        await page.locator('.menu-list button:has-text("Earlier days")').click();
        await waitForCondition(async () => !decodeURIComponent(page.url()).includes(`/n/${item.file}`), 'menu action did not leave note', 8000);
      }
      await page.waitForTimeout(300);
      assert.deepEqual(moves, [], `note menu on untouched notes must not move them: ${JSON.stringify(moves)}`);
      assert.deepEqual(writes, [], `note menu on untouched notes must not write them: ${JSON.stringify(writes)}`);

      // All four original files remain untouched on disk, none of the tidied names exist, and links are unchanged.
      const filesNow = await listNoteFiles();
      for (const item of untidy) {
        assert.ok(filesNow.includes(item.file), `expected ${item.file} to remain on disk, got: ${JSON.stringify(filesNow)}`);
        assert.equal(filesNow.includes(item.tidied), false, `${item.tidied} must not have been created`);
      }
      assert.equal(await fs.readFile(path.join(notesDir, 'Untidy Links.md'), 'utf8'), linksBody, 'links to untouched untidy notes must not be rewritten');

      // Editing only the body of an untidy note saves the body without renaming the file.
      await go(`human-memory/n/${encodeURIComponent('Two  spaces.md')}`);
      await waitForCondition(async () => (await page.inputValue('.ns-title')) === 'Two  spaces', 'Two  spaces did not reopen', 8000);
      await page.click('.sheet');
      await page.keyboard.press('End');
      await page.keyboard.type(' Kept its name.');
      await go('human-memory/n/StayPut.md');
      await waitForCondition(async () => (await page.inputValue('.ns-title')) === 'StayPut', 'did not navigate after body edit', 8000);
      await waitForCondition(async () => (await fs.readFile(path.join(notesDir, 'Two  spaces.md'), 'utf8')).includes('Kept its name.'), 'body edit was not saved', 8000);
      assert.deepEqual(moves, [], `editing only the body of an untidy note must not rename it: ${JSON.stringify(moves)}`);
      assert.equal((await listNoteFiles()).includes('Two spaces.md'), false, 'Two spaces.md must still not exist');

      // Explicitly editing the title DOES rename the note and update its link.
      await go(`human-memory/n/${encodeURIComponent('Two  spaces.md')}`);
      await waitForCondition(async () => (await page.inputValue('.ns-title')) === 'Two  spaces', 'Two  spaces did not open for rename', 8000);
      await page.click('.ns-title');
      await page.keyboard.press('End');
      await page.keyboard.type(' Renamed');
      await page.keyboard.press('Enter');
      await waitForCondition(async () => (await listNoteFiles()).includes('Two spaces Renamed.md'), 'edited title did not rename note', 8000);
      assert.equal(moves.length, 1, 'explicit title edit should send one move');
      await waitForCondition(async () => (await fs.readFile(path.join(notesDir, 'Untidy Links.md'), 'utf8')).includes('[[Two spaces Renamed]]'), 'link did not follow explicit rename', 8000);
      const updatedLinks = await fs.readFile(path.join(notesDir, 'Untidy Links.md'), 'utf8');
      assert.ok(updatedLinks.includes('[[Two spaces Renamed]]'), `expected link to follow explicit rename, got: ${updatedLinks}`);
      assert.ok(updatedLinks.includes('[[Wait...]]') && updatedLinks.includes('[[Chapter #1]]'), `other untidy links must stay untouched, got: ${updatedLinks}`);
    } finally {
      await ctx.unroute('**/api/notes/file*', watchFile);
      await ctx.unroute('**/api/notes/move*', watchMove);
    }
  });

  await runner.check('no page errors', () => {
    assert.deepEqual(errors, []);
  });

  await ctx.close();
} finally {
  await browser.close();
  await server.stop(false);
  await fs.rm(root, { recursive: true, force: true }).catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);

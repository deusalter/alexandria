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
await ensureDir(path.join(archiveDir, 'memory', 'templates', 'note'));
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
  path.join(archiveDir, 'memory', 'templates', 'note', 'Draft Note.md'),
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

// UI & durability test: Split a long note via "Make this a note of its own" on a heading or chosen passage,
// rewrite links pointing to that heading/subheading/block, undo both with one Step back, and verify zero word loss
// when the page closes or the server stops mid-split.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { finishSplit, splitNote } from '../server/notes/split.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const srv = await startRealServer();
const notesDir = path.join(srv.archiveDir, 'memory', 'notes');
await fs.mkdir(path.join(notesDir, 'Harbour'), { recursive: true });

const masterOriginal = [
  '# Master Log',
  '',
  'Overview of the northern coast. Jump to [[#Soundings]] for depths.',
  '',
  '## Soundings',
  '',
  'Depths recorded along the limestone pier. ^pier-depth',
  '',
  '### Ebb Tide',
  '',
  'Four metres at the outer post during slack water.',
  '',
  '## Lights',
  '',
  'The green beacon blinks every six seconds.',
  '',
].join('\n');

const referOriginal = [
  '# Pilot Card',
  '',
  'Check [[Master Log#Soundings]] and [[Master Log#Soundings|pier depths]].',
  'Also watch [[Master Log#Ebb Tide]] and [[Master Log#^pier-depth]].',
  '',
].join('\n');

await fs.writeFile(path.join(notesDir, 'Harbour', 'Master Log.md'), masterOriginal, 'utf8');
await fs.writeFile(path.join(notesDir, 'Harbour', 'Pilot Card.md'), referOriginal, 'utf8');
await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

const browser = await launchBrowser();

try {
  await runner.check('splitting a heading moves it beside the note, rewrites heading links, and one Step back undoes both', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/#human-memory/n/${encodeURIComponent('Harbour/Master Log.md')}`, { waitUntil: 'domcontentloaded' });
    const heading = page.locator('.sheet .md-block.md-h', { hasText: 'Soundings' });
    await heading.waitFor({ state: 'visible', timeout: 10000 });

    // Right-click heading -> "Make this a note of its own"
    await heading.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Make this a note of its own' }).click();

    await heading.waitFor({ state: 'hidden', timeout: 10000 });
    await page.locator('#toast button', { hasText: 'Step back' }).waitFor({ state: 'visible', timeout: 10000 });

    // Verify new note beside source, source shortened with [[Soundings]], and Pilot Card links rewritten!
    const newText = await fs.readFile(path.join(notesDir, 'Harbour', 'Soundings.md'), 'utf8');
    assert.ok(newText.includes('## Soundings') && newText.includes('### Ebb Tide') && newText.includes('^pier-depth'), 'new note missing moved section: ' + newText);

    const masterAfter = await fs.readFile(path.join(notesDir, 'Harbour', 'Master Log.md'), 'utf8');
    assert.ok(masterAfter.includes('[[Soundings]]'), 'source should hold link to new note');
    assert.ok(!masterAfter.includes('### Ebb Tide'), 'moved section should leave source');
    assert.ok(masterAfter.includes('## Lights'), 'following section must stay intact');
    assert.ok(!masterAfter.includes('[[#Soundings]]'), 'self-link to moved heading should point to [[Soundings]]');

    const pilotAfter = await fs.readFile(path.join(notesDir, 'Harbour', 'Pilot Card.md'), 'utf8');
    assert.ok(pilotAfter.includes('[[Soundings]]'), 'heading link should rewrite to [[Soundings]]: ' + pilotAfter);
    assert.ok(pilotAfter.includes('[[Soundings|pier depths]]'), 'aliased heading link should keep alias: ' + pilotAfter);
    assert.ok(pilotAfter.includes('[[Soundings#Ebb Tide]]'), 'subheading link should follow: ' + pilotAfter);
    assert.ok(pilotAfter.includes('[[Soundings#^pier-depth]]'), 'block-id link should follow: ' + pilotAfter);

    // One Step back restores source note, Pilot Card, and removes Soundings.md from the folder!
    await page.locator('#toast button', { hasText: 'Step back' }).click();
    await page.locator('.sheet .md-block.md-h', { hasText: 'Soundings' }).waitFor({ state: 'visible', timeout: 10000 });
    await waitForCondition(async () => {
      const exists = await fs.access(path.join(notesDir, 'Harbour', 'Soundings.md')).then(() => true, () => false);
      return !exists;
    }, 10000);

    assert.equal(await fs.readFile(path.join(notesDir, 'Harbour', 'Master Log.md'), 'utf8'), masterOriginal, 'Step back must restore source verbatim');
    assert.equal(await fs.readFile(path.join(notesDir, 'Harbour', 'Pilot Card.md'), 'utf8'), referOriginal, 'Step back must restore incoming links verbatim');

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('splitting a chosen passage moves the exact passage and Step back restores it', async () => {
    const passageOriginal = 'Opening remarks.\n\nA standalone passage about winter currents.\n\nClosing remarks.\n';
    await fs.writeFile(path.join(notesDir, 'Harbour', 'Currents.md'), passageOriginal, 'utf8');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();

    await page.goto(`${srv.baseUrl}/#human-memory/n/${encodeURIComponent('Harbour/Currents.md')}`, { waitUntil: 'domcontentloaded' });
    const mid = page.locator('.sheet .md-block', { hasText: 'A standalone passage about winter currents.' });
    await mid.waitFor({ state: 'visible', timeout: 10000 });

    // Select the middle paragraph and right-click -> "Make this a note of its own"
    await mid.evaluate(el => {
      const r = document.createRange();
      r.selectNodeContents(el);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    });
    await mid.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Make this a note of its own' }).click();

    await page.locator('.sheet a.wl', { hasText: 'A standalone passage about winter currents' }).waitFor({ state: 'visible', timeout: 10000 });
    const splitPath = path.join(notesDir, 'Harbour', 'A standalone passage about winter currents.md');
    assert.ok((await fs.readFile(splitPath, 'utf8')).includes('A standalone passage about winter currents.'), 'passage moved to new note');
    const srcNow = await fs.readFile(path.join(notesDir, 'Harbour', 'Currents.md'), 'utf8');
    assert.ok(srcNow.includes('Opening remarks.') && srcNow.includes('[[A standalone passage about winter currents]]') && srcNow.includes('Closing remarks.'));

    await page.locator('#toast button', { hasText: 'Step back' }).click();
    await waitForCondition(
      async () => (await fs.readFile(path.join(notesDir, 'Harbour', 'Currents.md'), 'utf8')) === passageOriginal,
      10000,
    );
    await ctx.close();
  });

  await runner.check('closing the page mid-split still finishes cleanly on disk with zero word loss', async () => {
    const closeOriginal = '# Close Test\n\n## Channel\n\nWords that must survive tab close.\n\n## After\n\nStays here.\n';
    await fs.writeFile(path.join(notesDir, 'Harbour', 'Close Test.md'), closeOriginal, 'utf8');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();

    let splitSent;
    const sentPromise = new Promise(resolve => {
      splitSent = resolve;
    });
    await page.route('**/api/notes/split', async route => {
      splitSent();
      await route.continue();
    });

    await page.goto(`${srv.baseUrl}/#human-memory/n/${encodeURIComponent('Harbour/Close Test.md')}`, { waitUntil: 'domcontentloaded' });
    const h2 = page.locator('.sheet .md-block.md-h', { hasText: 'Channel' });
    await h2.waitFor({ state: 'visible', timeout: 10000 });
    await h2.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Make this a note of its own' }).click();
    await sentPromise;
    await page.close();
    await ctx.close();

    await waitForCondition(async () => {
      const a = await fs.readFile(path.join(notesDir, 'Harbour', 'Channel.md'), 'utf8').catch(() => '');
      const b = await fs.readFile(path.join(notesDir, 'Harbour', 'Close Test.md'), 'utf8').catch(() => '');
      return a.includes('Words that must survive tab close.') && b.includes('[[Channel]]') && b.includes('Stays here.');
    }, 10000);
  });

  await runner.check('stopping the server mid-split (before source write and before relinks) loses zero words and finishes cleanly on restart', async () => {
    // Stage 1 crash: server stops right AFTER creating the new note, BEFORE shortening the source note.
    const src1 = '# Crash One\n\n## Reef\n\nHidden shoal notes.\n\n## Shore\n\nPebble beach.\n';
    const ref1 = 'See [[Crash One#Reef]] before sailing.\n';
    await fs.writeFile(path.join(notesDir, 'Harbour', 'Crash One.md'), src1, 'utf8');
    await fs.writeFile(path.join(notesDir, 'Harbour', 'Ref One.md'), ref1, 'utf8');

    const start1 = src1.indexOf('## Reef');
    const end1 = src1.indexOf('\n\n## Shore');
    await assert.rejects(
      splitNote(
        srv.archiveDir,
        { path: 'Harbour/Crash One.md', start: start1, end: end1, title: 'Reef', topHeading: 'Reef' },
        { _onStage: stage => { if (stage === 'source') throw new Error('simulated server stop before source write'); } },
      ),
      /simulated server stop/,
    );

    // Mid-crash invariant: BOTH the new note AND the untouched source hold the words (zero loss!).
    assert.ok((await fs.readFile(path.join(notesDir, 'Harbour', 'Reef.md'), 'utf8')).includes('Hidden shoal notes.'));
    assert.equal(await fs.readFile(path.join(notesDir, 'Harbour', 'Crash One.md'), 'utf8'), src1);

    // Server restarts and runs finishSplit(): completes source shortening and incoming link rewrite!
    await finishSplit(srv.archiveDir);
    assert.ok((await fs.readFile(path.join(notesDir, 'Harbour', 'Crash One.md'), 'utf8')).includes('[[Reef]]'));
    assert.ok((await fs.readFile(path.join(notesDir, 'Harbour', 'Ref One.md'), 'utf8')).includes('[[Reef]]'));

    // Stage 2 crash: server stops AFTER updating source, BEFORE rewriting incoming links.
    const src2 = '# Crash Two\n\n## Beacon\n\nLantern oil inventory.\n';
    const ref2 = 'Check [[Crash Two#Beacon]] each Friday.\n';
    await fs.writeFile(path.join(notesDir, 'Harbour', 'Crash Two.md'), src2, 'utf8');
    await fs.writeFile(path.join(notesDir, 'Harbour', 'Ref Two.md'), ref2, 'utf8');

    const start2 = src2.indexOf('## Beacon');
    const end2 = src2.length;
    await assert.rejects(
      splitNote(
        srv.archiveDir,
        { path: 'Harbour/Crash Two.md', start: start2, end: end2, title: 'Beacon', topHeading: 'Beacon' },
        { _onStage: stage => { if (stage === 'relinks') throw new Error('simulated server stop before relinks'); } },
      ),
      /simulated server stop/,
    );

    assert.ok((await fs.readFile(path.join(notesDir, 'Harbour', 'Beacon.md'), 'utf8')).includes('Lantern oil inventory.'));
    assert.ok((await fs.readFile(path.join(notesDir, 'Harbour', 'Crash Two.md'), 'utf8')).includes('[[Beacon]]'));
    assert.equal(await fs.readFile(path.join(notesDir, 'Harbour', 'Ref Two.md'), 'utf8'), ref2);

    await finishSplit(srv.archiveDir);
    assert.ok((await fs.readFile(path.join(notesDir, 'Harbour', 'Ref Two.md'), 'utf8')).includes('[[Beacon]]'));
  });

  await runner.check('CRLF Windows line endings cut the exact chosen words both on the shown page and inside the editing box', async () => {
    const crlfOriginal =
      'One line.\r\n\r\nTwo line.\r\n\r\nThree line.\r\n\r\nAlpha beta gamma. Keep this part whole. Delta.\r\n';
    await fs.writeFile(path.join(notesDir, 'Harbour', 'WinShown.md'), crlfOriginal, 'utf8');
    await fs.writeFile(path.join(notesDir, 'Harbour', 'WinEdit.md'), crlfOriginal, 'utf8');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();

    // (a) Shown page selection
    await page.goto(`${srv.baseUrl}/#human-memory/n/${encodeURIComponent('Harbour/WinShown.md')}`, { waitUntil: 'domcontentloaded' });
    const pShown = page.locator('.sheet .md-block', { hasText: 'Alpha beta gamma.' });
    await pShown.waitFor({ state: 'visible', timeout: 10000 });
    await pShown.evaluate(el => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const tn = walker.nextNode();
      const idx = tn.nodeValue.indexOf('Keep this part whole.');
      const r = document.createRange();
      r.setStart(tn, idx);
      r.setEnd(tn, idx + 'Keep this part whole.'.length);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    });
    await pShown.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Make this a note of its own' }).click();
    await page.locator('#toast button', { hasText: 'Step back' }).waitFor({ state: 'visible', timeout: 10000 });

    const shownAfter = await fs.readFile(path.join(notesDir, 'Harbour', 'WinShown.md'), 'utf8');
    assert.equal(
      shownAfter,
      'One line.\r\n\r\nTwo line.\r\n\r\nThree line.\r\n\r\nAlpha beta gamma. [[Keep this part whole]] Delta.\r\n',
      `CRLF shown-page split cut wrong stretch:\n${JSON.stringify(shownAfter)}`,
    );
    const shownNew = await fs.readFile(path.join(notesDir, 'Harbour', 'Keep this part whole.md'), 'utf8');
    assert.equal(shownNew, 'Keep this part whole.\r\n', `new note content mismatch: ${JSON.stringify(shownNew)}`);

    // (b) Inside open .md-edit textarea
    await page.goto(`${srv.baseUrl}/#human-memory/n/${encodeURIComponent('Harbour/WinEdit.md')}`, { waitUntil: 'domcontentloaded' });
    const pEdit = page.locator('.sheet .md-block', { hasText: 'Alpha beta gamma.' });
    await pEdit.click();
    await page.locator('.sheet .md-edit:focus').waitFor({ state: 'visible', timeout: 5000 });
    await page.evaluate(() => {
      const box = document.querySelector('.sheet .md-edit');
      const idx = box.value.indexOf('Keep this part whole.');
      box.setSelectionRange(idx, idx + 'Keep this part whole.'.length);
    });
    await page.locator('.sheet .md-edit').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Make this a note of its own' }).click();
    await waitForCondition(async () => {
      const t = await fs.readFile(path.join(notesDir, 'Harbour', 'WinEdit.md'), 'utf8');
      return t.includes('[[Keep this part whole 2]]');
    }, 10000);
    const editAfter = await fs.readFile(path.join(notesDir, 'Harbour', 'WinEdit.md'), 'utf8');
    assert.equal(
      editAfter,
      'One line.\r\n\r\nTwo line.\r\n\r\nThree line.\r\n\r\nAlpha beta gamma. [[Keep this part whole 2]] Delta.\r\n',
      `CRLF edit-box split cut wrong stretch:\n${JSON.stringify(editAfter)}`,
    );

    await ctx.close();
  });

  await runner.check('typing right before Step back and typing while a split is in flight never lose words or make (yours) copies', async () => {
    const srcText = '# Harbour Diary\n\nFirst paragraph stays.\n\n## Mooring\n\nTied at the eastern pier.\n\n## Weather\n\nSteady westerly breeze.\n';
    await fs.writeFile(path.join(notesDir, 'Harbour', 'TypingStep.md'), srcText, 'utf8');
    await fs.writeFile(path.join(notesDir, 'Harbour', 'SlowSplit.md'), srcText, 'utf8');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();

    // (a) Type immediately after split, then click Step back without waiting for debounce.
    await page.goto(`${srv.baseUrl}/#human-memory/n/${encodeURIComponent('Harbour/TypingStep.md')}`, { waitUntil: 'domcontentloaded' });
    const hMoor = page.locator('.sheet .md-block.md-h', { hasText: 'Mooring' });
    await hMoor.waitFor({ state: 'visible', timeout: 10000 });
    await hMoor.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Make this a note of its own' }).click();
    await hMoor.waitFor({ state: 'hidden', timeout: 10000 });

    await page.locator('.sheet .md-block', { hasText: 'Steady westerly breeze.' }).click();
    await page.locator('.sheet .md-edit:focus').waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('End');
    await page.keyboard.type(' Added before step back.');
    await page.locator('#toast button', { hasText: 'Step back' }).click();

    await page.locator('.sheet .md-block.md-h', { hasText: 'Mooring' }).waitFor({ state: 'visible', timeout: 10000 });
    await waitForCondition(async () => {
      const disk = await fs.readFile(path.join(notesDir, 'Harbour', 'TypingStep.md'), 'utf8');
      return disk.includes('## Mooring') && disk.includes('Added before step back.');
    }, 10000);
    const pageTextAfterBack = await page.locator('.sheet').innerText();
    assert.ok(pageTextAfterBack.includes('Added before step back.'), 'typed sentence vanished from page after Step back');

    // (b) Hold split response while user types (and saves) in another paragraph, then type again after response arrives.
    let releaseSplit;
    const heldSplit = new Promise(resolve => { releaseSplit = resolve; });
    let splitReached;
    const splitReachedPromise = new Promise(resolve => { splitReached = resolve; });

    await page.route('**/api/notes/split', async route => {
      const resp = await route.fetch();
      const body = await resp.body();
      splitReached();
      await heldSplit;
      await route.fulfill({ status: resp.status(), headers: resp.headers(), body });
    });

    await page.goto(`${srv.baseUrl}/#human-memory/n/${encodeURIComponent('Harbour/SlowSplit.md')}`, { waitUntil: 'domcontentloaded' });
    const hSlow = page.locator('.sheet .md-block.md-h', { hasText: 'Mooring' });
    await hSlow.waitFor({ state: 'visible', timeout: 10000 });
    await hSlow.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Make this a note of its own' }).click();
    await splitReachedPromise;

    await page.locator('.sheet .md-block', { hasText: 'Steady westerly breeze.' }).click();
    await page.locator('.sheet .md-edit:focus').waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('End');
    await page.keyboard.type(' Typed during slow split.');
    // Let the save fire and merge on disk while the split HTTP response is still held!
    await waitForCondition(async () => {
      const disk = await fs.readFile(path.join(notesDir, 'Harbour', 'SlowSplit.md'), 'utf8');
      return disk.includes('Typed during slow split.');
    }, 10000);

    releaseSplit();
    await page.locator('#toast button', { hasText: 'Step back' }).waitFor({ state: 'visible', timeout: 10000 });

    const inEditor = await page.locator('.sheet').innerText() + ' ' + (await page.locator('.sheet .md-edit').inputValue().catch(() => ''));
    assert.ok(inEditor.includes('Typed during slow split.'), `typed words disappeared when split answer arrived: ${inEditor}`);

    // Type again in another paragraph — must save cleanly with ZERO "(yours)" copies!
    await page.locator('.sheet .md-block', { hasText: 'First paragraph stays.' }).click();
    await page.locator('.sheet .md-edit:focus').waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('End');
    await page.keyboard.type(' And more after.');
    await waitForCondition(async () => {
      const disk = await fs.readFile(path.join(notesDir, 'Harbour', 'SlowSplit.md'), 'utf8');
      return disk.includes('Typed during slow split.') && disk.includes('And more after.');
    }, 10000);

    const filesNow = await fs.readdir(path.join(notesDir, 'Harbour'));
    assert.ok(!filesNow.some(f => f.includes('yours')), `unexpected (yours) copy created: ${filesNow.join(', ')}`);

    await page.unroute('**/api/notes/split');
    await ctx.close();
  });

  await runner.check('repeated headings keep links on the earlier heading, non-UTF-8 is refused, footnotes move or copy, and Step back merges edited linking notes', async () => {
    // (a) Repeated heading: splitting Tomas's ## Notes must NOT rewrite [[Book#Notes]] or [[#Notes]] pointing to Mira's.
    const bookText = [
      '# Mira',
      '',
      'Jump to [[#Notes]].',
      '',
      '## Notes',
      '',
      'Mira notes stay here.',
      '',
      '# Tomas',
      '',
      '## Notes',
      '',
      'Tomas notes move out.',
      '',
    ].join('\n');
    const readerText = 'Read [[Book#Notes]] for Mira.\n';
    await fs.writeFile(path.join(notesDir, 'Harbour', 'Book.md'), bookText, 'utf8');
    await fs.writeFile(path.join(notesDir, 'Harbour', 'BookRef.md'), readerText, 'utf8');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

    const secondStart = bookText.lastIndexOf('## Notes');
    await splitNote(srv.archiveDir, {
      path: 'Harbour/Book.md',
      start: secondStart,
      end: bookText.length,
      title: 'Notes',
      topHeading: 'Notes',
    });
    assert.equal(await fs.readFile(path.join(notesDir, 'Harbour', 'BookRef.md'), 'utf8'), readerText, 'link to Mira heading must not move to Tomas');
    const bookAfter = await fs.readFile(path.join(notesDir, 'Harbour', 'Book.md'), 'utf8');
    assert.ok(bookAfter.includes('Jump to [[#Notes]].'), `self-link to Mira heading must not move:\n${bookAfter}`);

    // Now split Mira's (the first) ## Notes -> [[Book#Notes]] DOES follow it!
    const miraStart = bookAfter.indexOf('## Notes');
    const miraEnd = bookAfter.indexOf('\n\n# Tomas');
    await splitNote(srv.archiveDir, {
      path: 'Harbour/Book.md',
      start: miraStart,
      end: miraEnd,
      title: 'Notes',
      topHeading: 'Notes',
    });
    const refAfterMira = await fs.readFile(path.join(notesDir, 'Harbour', 'BookRef.md'), 'utf8');
    assert.ok(refAfterMira.includes('[[Notes 2]]'), `link to Mira's heading should follow when Mira's heading moves:\n${refAfterMira}`);

    // (b) Non-UTF-8 (Latin-1) file is refused with 422 and untouched on disk.
    const latin1 = Buffer.from('Caf\xe9 by the pier.\n', 'latin1');
    await fs.writeFile(path.join(notesDir, 'Harbour', 'Latin1.md'), latin1);
    await assert.rejects(
      splitNote(srv.archiveDir, { path: 'Harbour/Latin1.md', start: 0, end: 10, title: 'Cafe' }),
      err => err.statusCode === 422,
    );
    assert.deepEqual(await fs.readFile(path.join(notesDir, 'Harbour', 'Latin1.md')), latin1, 'Latin-1 bytes must remain untouched');

    // (c) Footnotes: [^1] only in moved section -> definition moves; [^2] in both -> definition is copied.
    const fnText = [
      '# Footnotes Note',
      '',
      'Opening with shared note[^2].',
      '',
      '## Extract',
      '',
      'Moved call[^1] and shared call[^2].',
      '',
      '[^1]: Definition only for Extract.',
      '',
      '[^2]: Shared definition for both.',
      '',
    ].join('\n');
    await fs.writeFile(path.join(notesDir, 'Harbour', 'Footnotes.md'), fnText, 'utf8');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

    const fnStart = fnText.indexOf('## Extract');
    const fnEnd = fnText.indexOf('\n\n[^1]:');
    const fnRes = await splitNote(srv.archiveDir, {
      path: 'Harbour/Footnotes.md',
      start: fnStart,
      end: fnEnd,
      title: 'Extract',
      topHeading: 'Extract',
    });
    const fnNew = await fs.readFile(path.join(notesDir, 'Harbour', 'Extract.md'), 'utf8');
    const fnSrc = await fs.readFile(path.join(notesDir, 'Harbour', 'Footnotes.md'), 'utf8');
    assert.ok(fnNew.includes('[^1]: Definition only for Extract.'), `[^1] def should move to new note:\n${fnNew}`);
    assert.ok(fnNew.includes('[^2]: Shared definition for both.'), `[^2] def should copy to new note:\n${fnNew}`);
    assert.ok(!fnSrc.includes('[^1]: Definition only for Extract.'), `[^1] def should leave source when all calls moved:\n${fnSrc}`);
    assert.ok(fnSrc.includes('[^2]: Shared definition for both.'), `[^2] def should stay in source when a call remains:\n${fnSrc}`);

    // (c2) Multi-line footnote whose second line is not indented moves whole without eating the next footnote.
    const lazyFnText = [
      '# Lazy Footnotes',
      '',
      'Opening with second note[^2].',
      '',
      '## Moved',
      '',
      'Calls first note[^1].',
      '',
      '[^1]: First line of definition',
      'second line without indentation.',
      '[^2]: Stays behind.',
      '',
    ].join('\n');
    await fs.writeFile(path.join(notesDir, 'Harbour', 'LazyFootnotes.md'), lazyFnText, 'utf8');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

    const lazyRes = await splitNote(srv.archiveDir, {
      path: 'Harbour/LazyFootnotes.md',
      start: lazyFnText.indexOf('## Moved'),
      end: lazyFnText.indexOf('\n\n[^1]:'),
      title: 'Moved',
      topHeading: 'Moved',
    });
    const lazyNew = await fs.readFile(path.join(notesDir, 'Harbour', 'Moved.md'), 'utf8');
    const lazySrc = await fs.readFile(path.join(notesDir, 'Harbour', 'LazyFootnotes.md'), 'utf8');
    assert.ok(
      lazyNew.includes('[^1]: First line of definition\nsecond line without indentation.'),
      `unindented second line of footnote must move whole:\n${lazyNew}`,
    );
    assert.ok(!lazyNew.includes('[^2]: Stays behind.'), `next footnote must not be pulled along:\n${lazyNew}`);
    assert.ok(!lazySrc.includes('second line without indentation.'), `moved footnote continuation must leave source:\n${lazySrc}`);
    assert.ok(lazySrc.includes('[^2]: Stays behind.'), `remaining footnote must stay in source:\n${lazySrc}`);
    assert.ok(lazyRes.splitId);

    // (d) Step back with a linking note edited since split: its link turns back via mergeText AND keeps the edit!
    const m2Src = '# Signals\n\n## Foghorn\n\nTwo blasts every minute.\n';
    const m2Ref = 'See [[Signals#Foghorn]] in thick weather.\n\nOld footer line.\n';
    await fs.writeFile(path.join(notesDir, 'Harbour', 'Signals.md'), m2Src, 'utf8');
    await fs.writeFile(path.join(notesDir, 'Harbour', 'WatchCard.md'), m2Ref, 'utf8');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

    const m2Res = await splitNote(srv.archiveDir, {
      path: 'Harbour/Signals.md',
      start: m2Src.indexOf('## Foghorn'),
      end: m2Src.length,
      title: 'Foghorn',
      topHeading: 'Foghorn',
    });
    const watchAfterSplit = await fs.readFile(path.join(notesDir, 'Harbour', 'WatchCard.md'), 'utf8');
    assert.ok(watchAfterSplit.includes('[[Foghorn]]'));
    // Edit another paragraph of WatchCard.md after the split!
    await fs.writeFile(
      path.join(notesDir, 'Harbour', 'WatchCard.md'),
      watchAfterSplit.replace('Old footer line.', 'Edited footer line after split.'),
      'utf8',
    );
    const { undoSplitNote } = await import('../server/notes/split.mjs');
    await undoSplitNote(srv.archiveDir, m2Res.splitId);
    const watchAfterUndo = await fs.readFile(path.join(notesDir, 'Harbour', 'WatchCard.md'), 'utf8');
    assert.ok(
      watchAfterUndo.includes('[[Signals#Foghorn]]') && watchAfterUndo.includes('Edited footer line after split.'),
      `Step back should turn link back AND preserve edits in linking note:\n${watchAfterUndo}`,
    );
    // Avoid unused warning on fnRes
    assert.ok(fnRes.splitId);
  });

  await runner.check('late split request retries once with newest text instead of failing with changed-on-disk', async () => {
    const raceSrc = [
      '# Race Note',
      '',
      'Opening paragraph before typing.',
      '',
      '## Late Section',
      '',
      'Words that should move cleanly.',
      '',
    ].join('\n');
    await fs.writeFile(path.join(notesDir, 'Harbour', 'RaceNote.md'), raceSrc, 'utf8');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();

    let splitCalls = 0;
    let releaseFirstSplit = null;
    const firstSplitPaused = new Promise(r => { releaseFirstSplit = r; });
    let hitFirstSplit = null;
    const gotFirstSplit = new Promise(r => { hitFirstSplit = r; });

    await page.route('**/api/notes/split', async route => {
      splitCalls++;
      if (splitCalls === 1) {
        hitFirstSplit();
        await firstSplitPaused;
      }
      await route.continue();
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/Harbour/RaceNote.md`, {
      waitUntil: 'domcontentloaded',
    });
    const heading = page.locator('.sheet > .md-block.md-h', { hasText: 'Late Section' });
    await heading.waitFor({ state: 'visible', timeout: 10000 });

    // Trigger split on "## Late Section" -> first POST pauses while we type into opening paragraph and save.
    await heading.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Make this a note of its own' }).click();
    await gotFirstSplit;

    const firstPara = page.locator('.sheet > .md-block', { hasText: 'Opening paragraph before typing.' });
    await firstPara.click();
    const saveDone = page.waitForResponse(r => r.url().includes('/api/notes/file') && r.request().method() === 'PUT' && r.ok());
    await page.keyboard.press('End');
    await page.keyboard.type(' Added mid-flight.');
    await saveDone;

    // Release the delayed first split (now stale rev -> 409) -> client must retry once automatically and succeed.
    releaseFirstSplit();
    await page.locator('#toast', { hasText: 'Moved to' }).waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(splitCalls, 2, `expected exactly one automatic retry after 409, got ${splitCalls} calls`);

    const toastText = await page.locator('#toast').innerText();
    assert.ok(!/changed on disk/i.test(toastText), `must not show changed-on-disk message: ${toastText}`);

    const srcAfter = await fs.readFile(path.join(notesDir, 'Harbour', 'RaceNote.md'), 'utf8');
    const newAfter = await fs.readFile(path.join(notesDir, 'Harbour', 'Late Section.md'), 'utf8');
    assert.ok(srcAfter.includes('Added mid-flight.'), `mid-flight typing must be kept in source:\n${srcAfter}`);
    assert.ok(srcAfter.includes('[[Late Section]]'), `source should contain link to new note:\n${srcAfter}`);
    assert.ok(newAfter.includes('Words that should move cleanly.'), `new note should hold moved section:\n${newAfter}`);

    await ctx.close();
  });

  await runner.check('split beside a note across folders, root, crash recovery, and undo', async () => {
    const os = await import('node:os');
    const {
      isNoteAllowedForAgents,
      noteRef,
      readPrivacyDoc,
      setEntityAgentAccess,
      setFolderAgentAccess,
    } = await import('../server/notes/privacy.mjs');
    const { atomicWriteJson } = await import('../server/fs-atomic.mjs');
    const { finishSplit, splitNote, undoSplitNote } = await import('../server/notes/split.mjs');

    const tmpArchive = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-split-rules-'));
    try {
      const nRoot = path.join(tmpArchive, 'memory', 'notes');
      await fs.mkdir(path.join(nRoot, 'Open'), { recursive: true });
      await fs.mkdir(path.join(nRoot, 'ClosedDir'), { recursive: true });

      const sample = '# Top\n\nIntro.\n\n## Part One\n\nMoved text.\n';
      await fs.writeFile(path.join(nRoot, 'Open', 'Quiet.md'), sample, 'utf8');
      await fs.writeFile(path.join(nRoot, 'RootQuiet.md'), sample, 'utf8');
      await fs.writeFile(path.join(nRoot, 'ClosedDir', 'Inside.md'), sample, 'utf8');

      await setEntityAgentAccess(tmpArchive, [
        { ref: noteRef('Open/Quiet.md'), kind: 'linked-note', label: 'Open/Quiet.md', allowAgents: false },
        { ref: noteRef('RootQuiet.md'), kind: 'linked-note', label: 'RootQuiet.md', allowAgents: false },
      ]);
      await setFolderAgentAccess(tmpArchive, 'ClosedDir', false);

      // (1) Closed by name inside an open folder, with simulated mid-split stop + finishSplit + undo.
      let sawStop = false;
      try {
        await splitNote(
          tmpArchive,
          { path: 'Open/Quiet.md', start: sample.indexOf('## Part One'), end: sample.length, title: 'Part One', topHeading: 'Part One' },
          { _onStage: stage => { if (stage === 'source') { sawStop = true; throw new Error('stop'); } } },
        );
      } catch (e) {
        assert.equal(e.message, 'stop');
      }
      assert.equal(sawStop, true);
      assert.equal(await isNoteAllowedForAgents(tmpArchive, 'Open/Part One.md'), false, 'new note must already be closed before finishSplit');
      await finishSplit(tmpArchive);
      assert.equal(await isNoteAllowedForAgents(tmpArchive, 'Open/Part One.md'), false, 'new note must stay closed after finishSplit');

      // (2) Closed by name at top level + undo keeps trash closed.
      const rootRes = await splitNote(tmpArchive, {
        path: 'RootQuiet.md',
        start: sample.indexOf('## Part One'),
        end: sample.length,
        title: 'Root Part',
        topHeading: 'Part One',
      });
      assert.equal(await isNoteAllowedForAgents(tmpArchive, 'Root Part.md'), false, 'top-level split from closed note must be closed');
      await undoSplitNote(tmpArchive, rootRes.splitId);
      assert.equal(await isNoteAllowedForAgents(tmpArchive, 'Root Part.md'), false, 'name must remain closed after undo');
      const trashRaw = await fs.readFile(path.join(tmpArchive, 'trash', 'notes', 'manifest.jsonl'), 'utf8');
      const trashEntries = trashRaw.trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
      const trashedRoot = trashEntries.find(e => e.originalPath === 'Root Part.md');
      assert.equal(trashedRoot?.rules?.closed, true, 'trashed split copy must record closed rule');

      // (3) Closed by folder.
      await splitNote(tmpArchive, {
        path: 'ClosedDir/Inside.md',
        start: sample.indexOf('## Part One'),
        end: sample.length,
        title: 'Closed Child',
        topHeading: 'Part One',
      });
      assert.equal(await isNoteAllowedForAgents(tmpArchive, 'ClosedDir/Closed Child.md'), false, 'split inside closed folder must stay closed');

      // (4) Default-closed shared archive: closed arrival stays closed; open top-level note cleans up allow on undo.
      const tmpShared = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-split-shared-'));
      try {
        const sRoot = path.join(tmpShared, 'memory', 'notes');
        await fs.mkdir(sRoot, { recursive: true });
        await fs.mkdir(path.join(tmpShared, 'privacy'), { recursive: true });
        await atomicWriteJson(path.join(tmpShared, 'privacy', 'exclusions.json'), {
          version: 1,
          updated: new Date().toISOString(),
          sharedNotesClosedOnce: true,
          items: [{ ref: 'all:linked-notes', kind: 'scope', label: '', added: '2026-12-30' }],
          allow: [{ ref: 'note:OpenTop.md', kind: 'linked-note', label: 'OpenTop.md', added: '2026-12-30' }],
        });
        const openSample = '# Open Top\n\nPublic intro.\n\n## Open Part\n\nDistinct open text.\n';
        await fs.writeFile(path.join(sRoot, 'Later.md'), sample, 'utf8');
        await fs.writeFile(path.join(sRoot, 'OpenTop.md'), openSample, 'utf8');

        assert.equal(await isNoteAllowedForAgents(tmpShared, 'Later.md'), false);
        await splitNote(tmpShared, {
          path: 'Later.md',
          start: sample.indexOf('## Part One'),
          end: sample.length,
          title: 'Later Part',
          topHeading: 'Part One',
        });
        assert.equal(await isNoteAllowedForAgents(tmpShared, 'Later Part.md'), false, 'split from default-closed note must stay closed');

        const openRes = await splitNote(tmpShared, {
          path: 'OpenTop.md',
          start: openSample.indexOf('## Open Part'),
          end: openSample.length,
          title: 'Open Part',
          topHeading: 'Open Part',
        });
        assert.equal(await isNoteAllowedForAgents(tmpShared, 'Open Part.md'), true, 'split from open note stays open');
        await undoSplitNote(tmpShared, openRes.splitId);
        const docAfterUndo = await readPrivacyDoc(tmpShared);
        assert.equal(
          docAfterUndo.allow.some(x => x.ref === 'note:Open Part.md'),
          false,
          'undo should not leave a stale allow rule for the removed note',
        );
      } finally {
        await fs.rm(tmpShared, { recursive: true, force: true }).catch(() => {});
      }
    } finally {
      await fs.rm(tmpArchive, { recursive: true, force: true }).catch(() => {});
    }
  });
} finally {
  await browser.close().catch(() => {});
  await srv.stop().catch(() => {});
}
process.exit(runner.finish() ? 1 : 0);

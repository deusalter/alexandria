// Dropping or pasting a picture into a note saves it atomically beside the note and embeds it in place,
// keeps the writing field open so typing continues uninterrupted (even during slow uploads), and embeds
// or warns if you leave the note while an upload is still in flight.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();

const PNG_A = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR4nGP4z8DAwMDAxAAABQAB/3+5/wAAAABJRU5ErkJggg==',
  'base64',
);
const PNG_B = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==',
  'base64',
);

async function dispatchDrop(page, selector, files) {
  await page.evaluate(
    ({ sel, list }) => {
      const target = document.querySelector(sel);
      if (!target) throw new Error('Missing drop target: ' + sel);
      const dt = new DataTransfer();
      for (const f of list) {
        const bytes = Uint8Array.from(atob(f.b64), c => c.charCodeAt(0));
        dt.items.add(new File([bytes], f.name, { type: f.type }));
      }
      target.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
      target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    },
    { sel: selector, list: files },
  );
}

async function dispatchPaste(page, selector, files, plainText = '') {
  await page.evaluate(
    ({ sel, list, text }) => {
      const target = document.querySelector(sel);
      if (!target) throw new Error('Missing paste target: ' + sel);
      const dt = new DataTransfer();
      if (text) dt.setData('text/plain', text);
      for (const f of list) {
        const bytes = Uint8Array.from(atob(f.b64), c => c.charCodeAt(0));
        dt.items.add(new File([bytes], f.name, { type: f.type }));
      }
      const ev = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
      target.dispatchEvent(ev);
    },
    { sel: selector, list: files, text: plainText },
  );
}

const srv = await startRealServer();
const notesDir = path.join(srv.archiveDir, 'memory', 'notes');
await fs.mkdir(path.join(notesDir, 'Field', 'Drawings'), { recursive: true });
await fs.writeFile(path.join(notesDir, 'collision.png'), PNG_B);
await fs.writeFile(
  path.join(notesDir, 'Field', 'Drawings', 'Survey.md'),
  'First paragraph about the northern ridge.\n\nSecond paragraph about the lower valley.\n',
  'utf8',
);
await fs.writeFile(path.join(notesDir, 'Field', 'Drawings', 'Other.md'), 'Another note in the folder.\n', 'utf8');

const browser = await launchBrowser();

try {
  await runner.check('dropping pictures saves atomically, embeds in place, handles collisions, and refuses non-images', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/#human-memory/n/Field/Drawings/Survey.md`, { waitUntil: 'domcontentloaded' });
    await page.locator('.sheet .md-block').first().waitFor({ state: 'visible', timeout: 10000 });

    // 1. Drop a PNG onto the first paragraph: saves beside the note, inserts after block 0, renders <img>.
    await dispatchDrop(page, '.sheet .md-block[data-i="0"]', [
      { name: 'arch-sketch.png', type: 'image/png', b64: PNG_A.toString('base64') },
    ]);

    await page.waitForFunction(
      () => {
        const imgs = [...document.querySelectorAll('.sheet .md-embed[data-kind="image"] img')];
        return imgs.length === 1 && imgs[0].complete && imgs[0].naturalWidth > 0;
      },
      null,
      { timeout: 10000 },
    );

    const diskA = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'arch-sketch.png'));
    assert.deepEqual(diskA, PNG_A, 'dropped picture bytes must match on disk');

    await waitForCondition(async () => {
      const text = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'Survey.md'), 'utf8');
      return text.includes('![[arch-sketch.png]]');
    }, 10000);
    const afterDrop = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'Survey.md'), 'utf8');
    assert.ok(
      afterDrop.indexOf('First paragraph') < afterDrop.indexOf('![[arch-sketch.png]]') &&
        afterDrop.indexOf('![[arch-sketch.png]]') < afterDrop.indexOf('Second paragraph'),
      `expected embed between paragraph 1 and 2, got:\n${afterDrop}`,
    );

    // 2. Ctrl+Z removes the dropped embed in one step, and Ctrl+Y puts it back.
    await page.keyboard.press('Control+z');
    await page.waitForFunction(
      () => document.querySelectorAll('.sheet .md-embed[data-kind="image"]').length === 0,
      null,
      { timeout: 5000 },
    );
    await page.keyboard.press('Control+y');
    await page.waitForFunction(
      () => document.querySelectorAll('.sheet .md-embed[data-kind="image"] img').length === 1,
      null,
      { timeout: 5000 },
    );

    // 3. Dropping a second file with the same name creates "arch-sketch 2.png" without overwriting the first.
    await dispatchDrop(page, '.ns', [
      { name: 'arch-sketch.png', type: 'image/png', b64: PNG_B.toString('base64') },
    ]);
    await page.waitForFunction(
      () => {
        const imgs = [...document.querySelectorAll('.sheet .md-embed[data-kind="image"] img')];
        return imgs.length === 2 && imgs.every(img => img.complete && img.naturalWidth > 0);
      },
      null,
      { timeout: 10000 },
    );
    assert.deepEqual(
      await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'arch-sketch.png')),
      PNG_A,
      'first picture must never be overwritten on name collision',
    );
    assert.deepEqual(
      await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'arch-sketch 2.png')),
      PNG_B,
      'second picture must be saved as arch-sketch 2.png',
    );

    // 4. Dropping a file whose basename already exists at notes root inserts the unambiguous folder path.
    await dispatchDrop(page, '.ns', [
      { name: 'collision.png', type: 'image/png', b64: PNG_A.toString('base64') },
    ]);
    await page.waitForFunction(
      () => {
        const imgs = [...document.querySelectorAll('.sheet .md-embed[data-kind="image"] img')];
        return imgs.length === 3 && imgs.every(img => img.complete && img.naturalWidth > 0);
      },
      null,
      { timeout: 10000 },
    );
    await waitForCondition(async () => {
      const text = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'Survey.md'), 'utf8');
      return text.includes('![[Field/Drawings/collision.png]]');
    }, 10000);
    assert.deepEqual(await fs.readFile(path.join(notesDir, 'collision.png')), PNG_B, 'root collision.png must stay untouched');

    // 5. Dropping a non-image file is refused cleanly without altering the note.
    const beforeRefused = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'Survey.md'), 'utf8');
    await dispatchDrop(page, '.ns', [
      { name: 'ignored.txt', type: 'text/plain', b64: Buffer.from('hello').toString('base64') },
    ]);
    await page.locator('#toast').filter({ hasText: 'Only pictures can be dropped into a note.' }).waitFor({
      state: 'visible',
      timeout: 5000,
    });
    const afterRefused = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'Survey.md'), 'utf8');
    assert.equal(afterRefused, beforeRefused, 'refused drop must not alter the note');

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('pasting while writing keeps focus and caret after the picture so continued typing is saved', async () => {
    await fs.writeFile(
      path.join(notesDir, 'Field', 'Drawings', 'Typing.md'),
      'Opening line of the log.\n',
      'utf8',
    );
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/#human-memory/n/Field/Drawings/Typing.md`, { waitUntil: 'domcontentloaded' });
    await page.locator('.sheet .md-block').first().click();
    const edit = page.locator('.sheet .md-edit');
    await edit.waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('End');
    await page.keyboard.type(' Before paste.');

    const uploadDone = page.waitForResponse(r => r.request().method() === 'POST' && r.url().includes('/api/notes/attachment'));
    await dispatchPaste(page, '.sheet .md-edit', [
      { name: 'image.png', type: 'image/png', b64: PNG_A.toString('base64') },
    ]);
    await uploadDone;

    // Wait for the picture to render immediately under the line while the editor stays open and focused.
    await page.waitForFunction(() => {
      const box = document.querySelector('.sheet .md-edit');
      const img = document.querySelector('.sheet .md-embed[data-kind="image"] img');
      return box && document.activeElement === box && !/!\[\[/.test(box.value) && img && img.complete && img.naturalWidth > 0;
    }, null, { timeout: 10000 });

    await page.keyboard.type('Words written right after pasting.');

    await waitForCondition(async () => {
      const text = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'Typing.md'), 'utf8');
      return text.includes('Words written right after pasting.');
    }, 10000);

    const disk = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'Typing.md'), 'utf8');
    const picMatch = /!\[\[(Pasted image [^\]]+\.png)\]\]/.exec(disk);
    assert.ok(picMatch, `expected pasted image embed in file, got:\n${disk}`);
    assert.ok(
      disk.indexOf('Before paste.') < disk.indexOf(picMatch[0]) &&
        disk.indexOf(picMatch[0]) < disk.indexOf('Words written right after pasting.'),
      `expected order Before -> picture -> After, got:\n${disk}`,
    );

    // Leaving the field renders the embedded picture cleanly.
    await page.keyboard.press('Escape');
    await page.waitForFunction(
      () => {
        const img = document.querySelector('.sheet .md-embed[data-kind="image"] img');
        return img && img.complete && img.naturalWidth > 0;
      },
      null,
      { timeout: 10000 },
    );

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('slow upload mid-sentence lands where pasted without moving the caret or dropping typed letters', async () => {
    await fs.writeFile(
      path.join(notesDir, 'Field', 'Drawings', 'SlowUpload.md'),
      'Prefix ',
      'utf8',
    );
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    let releaseUpload;
    const uploadHeld = new Promise(resolve => {
      releaseUpload = resolve;
    });
    let uploadStarted;
    const startedPromise = new Promise(resolve => {
      uploadStarted = resolve;
    });

    await page.route('**/api/notes/attachment*', async route => {
      uploadStarted();
      await uploadHeld;
      await route.continue();
    });

    await page.goto(`${srv.baseUrl}/#human-memory/n/Field/Drawings/SlowUpload.md`, { waitUntil: 'domcontentloaded' });
    await page.locator('.sheet .md-block').first().click();
    await page.locator('.sheet .md-edit').waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('End');

    // Paste while upload is held, then keep typing while the upload is still in flight.
    await dispatchPaste(page, '.sheet .md-edit', [
      { name: 'slow-sketch.png', type: 'image/png', b64: PNG_A.toString('base64') },
    ]);
    await startedPromise;
    await page.keyboard.type('typed during upload');

    // Now let the upload finish while the user is still typing: picture draws immediately below while editor stays focused.
    releaseUpload();
    await page.waitForFunction(() => {
      const box = document.querySelector('.sheet .md-edit');
      const img = document.querySelector('.sheet .md-embed[data-kind="image"] img');
      return box && document.activeElement === box && !box.value.includes('![[') && img && img.complete && img.naturalWidth > 0;
    }, null, { timeout: 10000 });

    // Continue typing right after the upload landed — caret must still sit at the very end!
    await page.keyboard.type(' and kept going.');

    await waitForCondition(async () => {
      const text = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'SlowUpload.md'), 'utf8');
      return text.includes('and kept going.');
    }, 10000);

    const disk = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'SlowUpload.md'), 'utf8');
    assert.ok(
      disk.includes('Prefix typed during upload and kept going.') &&
        disk.indexOf('Prefix typed during upload and kept going.') < disk.indexOf('![[slow-sketch.png]]'),
      `late picture should land on its own line after the paragraph without splitting words, got:\n${disk}`,
    );

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('pasting into empty places (Write at the end, empty note, new note) keeps the field open for a caption', async () => {
    await fs.writeFile(path.join(notesDir, 'Field', 'Drawings', 'WithEnd.md'), 'Existing first paragraph.\n', 'utf8');
    await fs.writeFile(path.join(notesDir, 'Field', 'Drawings', 'EmptyNote.md'), '', 'utf8');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    // (a) "Write at the end" on a note with content
    await page.goto(`${srv.baseUrl}/#human-memory/n/Field/Drawings/WithEnd.md`, { waitUntil: 'domcontentloaded' });
    await page.locator('.sheet .sheet-end').click();
    await page.locator('.sheet .md-edit:focus').waitFor({ state: 'visible', timeout: 5000 });
    await dispatchPaste(page, '.sheet .md-edit', [
      { name: 'end-pic.png', type: 'image/png', b64: PNG_A.toString('base64') },
    ]);
    await page.waitForFunction(() => {
      const box = document.querySelector('.sheet .md-edit');
      const img = document.querySelector('.sheet .md-embed[data-kind="image"] img');
      return box && document.activeElement === box && !box.value.includes('![[') && img && img.complete && img.naturalWidth > 0;
    }, null, { timeout: 10000 });
    await page.keyboard.type('Caption at the end.');
    await waitForCondition(async () => {
      const text = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'WithEnd.md'), 'utf8');
      return text.includes('![[end-pic.png]]') && text.includes('Caption at the end.');
    }, 10000);

    // (b) Empty note
    await page.goto(`${srv.baseUrl}/#human-memory/n/Field/Drawings/EmptyNote.md`, { waitUntil: 'domcontentloaded' });
    await page.locator('.sheet .sheet-end').click();
    await page.locator('.sheet .md-edit:focus').waitFor({ state: 'visible', timeout: 5000 });
    await dispatchPaste(page, '.sheet .md-edit', [
      { name: 'empty-pic.png', type: 'image/png', b64: PNG_A.toString('base64') },
    ]);
    await page.waitForFunction(() => {
      const box = document.querySelector('.sheet .md-edit');
      const img = document.querySelector('.sheet .md-embed[data-kind="image"] img');
      return box && document.activeElement === box && !box.value.includes('![[') && img && img.complete && img.naturalWidth > 0;
    }, null, { timeout: 10000 });
    await page.keyboard.type('Caption in empty note.');
    await waitForCondition(async () => {
      const text = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'EmptyNote.md'), 'utf8');
      return text.includes('![[empty-pic.png]]') && text.includes('Caption in empty note.');
    }, 10000);

    // (c) Brand-new note (Enter from title -> paste -> type caption)
    await page.goto(`${srv.baseUrl}/#human-memory/new/Field/Drawings`, { waitUntil: 'domcontentloaded' });
    await page.locator('textarea.ns-title:focus').waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.type('Fresh Caption Note');
    await page.keyboard.press('Enter');
    await page.locator('.sheet .md-edit:focus').waitFor({ state: 'visible', timeout: 5000 });
    await dispatchPaste(page, '.sheet .md-edit', [
      { name: 'fresh-pic.png', type: 'image/png', b64: PNG_A.toString('base64') },
    ]);
    await page.waitForFunction(() => {
      const box = document.querySelector('.sheet .md-edit');
      const img = document.querySelector('.sheet .md-embed[data-kind="image"] img');
      return box && document.activeElement === box && !box.value.includes('![[') && img && img.complete && img.naturalWidth > 0;
    }, null, { timeout: 10000 });
    await page.keyboard.type('Caption in new note.');
    await waitForCondition(async () => {
      const text = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'Fresh Caption Note.md'), 'utf8').catch(() => '');
      return text.includes('![[fresh-pic.png]]') && text.includes('Caption in new note.');
    }, 10000);

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('two pastes keep order, drop on active paragraph never splits words, and slow late arrivals never split earlier words or make (yours) copies', async () => {
    await fs.writeFile(
      path.join(notesDir, 'Field', 'Drawings', 'EdgeCases.md'),
      'Earlier paragraph one.\n\nSecond paragraph two.\n',
      'utf8',
    );
    await fs.writeFile(
      path.join(notesDir, 'Field', 'Drawings', 'OrderTwo.md'),
      'Above the pair.\n',
      'utf8',
    );
    await fs.writeFile(
      path.join(notesDir, 'Field', 'Drawings', 'ReturnBack.md'),
      'Start of return test.\n',
      'utf8',
    );
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    // (a) Two pastes one right after the other keep their exact order (first before second).
    await page.goto(`${srv.baseUrl}/#human-memory/n/Field/Drawings/OrderTwo.md`, { waitUntil: 'domcontentloaded' });
    await page.locator('.sheet .md-block').first().click();
    await page.locator('.sheet .md-edit:focus').waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('End');
    await dispatchPaste(page, '.sheet .md-edit', [
      { name: 'first-pair.png', type: 'image/png', b64: PNG_A.toString('base64') },
    ]);
    await dispatchPaste(page, '.sheet .md-edit', [
      { name: 'second-pair.png', type: 'image/png', b64: PNG_B.toString('base64') },
    ]);
    await page.waitForFunction(() => {
      const imgs = [...document.querySelectorAll('.sheet .md-embed[data-kind="image"] img')];
      return imgs.length === 2 && imgs.every(img => img.complete && img.naturalWidth > 0);
    }, null, { timeout: 10000 });
    await waitForCondition(async () => {
      const disk = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'OrderTwo.md'), 'utf8');
      return disk.includes('![[first-pair.png]]') && disk.includes('![[second-pair.png]]');
    }, 10000);
    const pairVal = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'OrderTwo.md'), 'utf8');
    assert.ok(
      pairVal.indexOf('![[first-pair.png]]') < pairVal.indexOf('![[second-pair.png]]'),
      `two pastes came out reversed:\n${pairVal}`,
    );

    // (b) Drop onto the paragraph you are writing in with caret inside a word -> goes after the paragraph, drawn at once, never splits the word.
    await page.goto(`${srv.baseUrl}/#human-memory/n/Field/Drawings/EdgeCases.md`, { waitUntil: 'domcontentloaded' });
    await page.locator('.sheet .md-block', { hasText: 'Second paragraph two.' }).click();
    await page.locator('.sheet .md-edit:focus').waitFor({ state: 'visible', timeout: 5000 });
    await page.evaluate(() => {
      const box = document.querySelector('.sheet .md-edit');
      box.setSelectionRange(10, 10); // right in the middle of "paragraph"
    });
    await dispatchDrop(page, '.sheet .md-edit', [
      { name: 'drop-after-para.png', type: 'image/png', b64: PNG_A.toString('base64') },
    ]);
    await page.waitForFunction(() => {
      const box = document.querySelector('.sheet .md-edit');
      const img = document.querySelector('.sheet .md-embed[data-kind="image"] img');
      return box && document.activeElement === box && box.value === 'Second paragraph two.' && box.selectionStart === 10 && img && img.complete && img.naturalWidth > 0;
    }, null, { timeout: 10000 });
    await waitForCondition(async () => {
      const disk = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'EdgeCases.md'), 'utf8');
      return disk.includes('Second paragraph two.\n\n![[drop-after-para.png]]');
    }, 10000);

    // (c) Slow upload: paste in paragraph 2, click earlier paragraph 1, type words, press Esc -> picture lands after paragraph 2, never mid-word in paragraph 1.
    let releaseSlow;
    const holdSlow = new Promise(resolve => { releaseSlow = resolve; });
    let slowStarted;
    const slowStartedPromise = new Promise(resolve => { slowStarted = resolve; });
    await page.route('**/api/notes/attachment*late-para*', async route => {
      slowStarted();
      await holdSlow;
      await route.continue();
    });
    await dispatchPaste(page, '.sheet .md-edit', [
      { name: 'late-para.png', type: 'image/png', b64: PNG_A.toString('base64') },
    ]);
    await slowStartedPromise;
    await page.locator('.sheet .md-block', { hasText: 'Earlier paragraph one.' }).click();
    await page.locator('.sheet .md-edit:focus').waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('End');
    await page.keyboard.type(' Extra sentence added here.');
    await page.keyboard.press('Escape');
    releaseSlow();
    await waitForCondition(async () => {
      const text = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'EdgeCases.md'), 'utf8');
      return text.includes('![[late-para.png]]');
    }, 10000);
    const edgeDisk = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'EdgeCases.md'), 'utf8');
    assert.ok(
      edgeDisk.includes('Earlier paragraph one. Extra sentence added here.') &&
        edgeDisk.indexOf('Earlier paragraph one. Extra sentence added here.') < edgeDisk.indexOf('![[late-para.png]]'),
      `late upload landed inside earlier paragraph:\n${edgeDisk}`,
    );

    // (d) Leave the note, come back, and type before a slow upload lands -> no "(yours)" copy created; both typed words and picture are saved.
    let releaseReturn;
    const holdReturn = new Promise(resolve => { releaseReturn = resolve; });
    let returnStarted;
    const returnStartedPromise = new Promise(resolve => { returnStarted = resolve; });
    await page.route('**/api/notes/attachment*return-pic*', async route => {
      returnStarted();
      await holdReturn;
      await route.continue();
    });
    await page.goto(`${srv.baseUrl}/#human-memory/n/Field/Drawings/ReturnBack.md`, { waitUntil: 'domcontentloaded' });
    await page.locator('.sheet .md-block').first().waitFor({ state: 'visible', timeout: 10000 });
    await dispatchDrop(page, '.ns', [
      { name: 'return-pic.png', type: 'image/png', b64: PNG_B.toString('base64') },
    ]);
    await returnStartedPromise;
    await page.evaluate(() => { location.hash = '#human-memory/n/Field/Drawings/Other.md'; });
    await page.locator('.sheet .md-block', { hasText: 'Another note in the folder.' }).waitFor({ state: 'visible', timeout: 10000 });
    await page.evaluate(() => { location.hash = '#human-memory/n/Field/Drawings/ReturnBack.md'; });
    await page.locator('.sheet .md-block', { hasText: 'Start of return test.' }).click();
    await page.locator('.sheet .md-edit:focus').waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('End');
    await page.keyboard.type(' Typed after returning.');
    releaseReturn();
    await waitForCondition(async () => {
      const text = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'ReturnBack.md'), 'utf8');
      return text.includes('Typed after returning.') && text.includes('![[return-pic.png]]');
    }, 10000);
    const allFiles = await fs.readdir(path.join(notesDir, 'Field', 'Drawings'));
    assert.ok(!allFiles.some(f => f.includes('yours')), `unexpected conflict copy created: ${allFiles.join(', ')}`);

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('leaving the note while a picture is still uploading still embeds it in the note you left', async () => {
    await fs.writeFile(
      path.join(notesDir, 'Field', 'Drawings', 'Leaving.md'),
      'Notes written before stepping away.\n',
      'utf8',
    );
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    let releaseUpload;
    const uploadHeld = new Promise(resolve => {
      releaseUpload = resolve;
    });
    let uploadStarted;
    const startedPromise = new Promise(resolve => {
      uploadStarted = resolve;
    });

    await page.route('**/api/notes/attachment*', async route => {
      uploadStarted();
      await uploadHeld;
      await route.continue();
    });

    await page.goto(`${srv.baseUrl}/#human-memory/n/Field/Drawings/Leaving.md`, { waitUntil: 'domcontentloaded' });
    await page.locator('.sheet .md-block').first().waitFor({ state: 'visible', timeout: 10000 });

    await dispatchDrop(page, '.ns', [
      { name: 'late-arrival.png', type: 'image/png', b64: PNG_B.toString('base64') },
    ]);
    await startedPromise;

    // Leave the note immediately while the upload is still in flight.
    await page.evaluate(() => {
      location.hash = '#human-memory/n/Field/Drawings/Other.md';
    });
    await page.locator('.sheet .md-block', { hasText: 'Another note in the folder.' }).waitFor({
      state: 'visible',
      timeout: 10000,
    });

    // Release the upload after leaving; it must still embed into Leaving.md on disk.
    releaseUpload();
    await waitForCondition(async () => {
      const text = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'Leaving.md'), 'utf8');
      return text.includes('![[late-arrival.png]]');
    }, 10000);

    const lateImg = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'late-arrival.png'));
    assert.deepEqual(lateImg, PNG_B, 'late-arrival.png bytes should be saved on disk');
    const otherText = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'Other.md'), 'utf8');
    assert.ok(!otherText.includes('late-arrival.png'), 'picture must not land in the note you navigated to');

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('typing straight after drop or paste with no pause saves every word, also when dropping onto another paragraph while writing', async () => {
    await fs.writeFile(
      path.join(notesDir, 'Field', 'Drawings', 'StraightDrop.md'),
      'Opening note paragraph.\n',
      'utf8',
    );
    await fs.writeFile(
      path.join(notesDir, 'Field', 'Drawings', 'StraightPaste.md'),
      'Existing line before paste.\n',
      'utf8',
    );
    await fs.writeFile(
      path.join(notesDir, 'Field', 'Drawings', 'OtherPara.md'),
      'Upper harbour wall.\n\nMiddle jetty notes.\n\nLower tide mark.\n',
      'utf8',
    );
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    // (a) Drop onto .ns (no block open), type immediately with NO pause, read file on disk.
    await page.goto(`${srv.baseUrl}/#human-memory/n/Field/Drawings/StraightDrop.md`, { waitUntil: 'domcontentloaded' });
    await page.locator('.sheet .md-block').first().waitFor({ state: 'visible', timeout: 10000 });
    await dispatchDrop(page, '.ns', [
      { name: 'breakwater.png', type: 'image/png', b64: PNG_A.toString('base64') },
    ]);
    await page.keyboard.type('Dusk over the outer breakwater.');

    await waitForCondition(async () => {
      const text = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'StraightDrop.md'), 'utf8');
      return text.includes('![[breakwater.png]]') && text.includes('Dusk over the outer breakwater.');
    }, 10000);
    const dropDisk = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'StraightDrop.md'), 'utf8');
    assert.ok(
      dropDisk.indexOf('Opening note paragraph.') < dropDisk.indexOf('![[breakwater.png]]') &&
        dropDisk.indexOf('![[breakwater.png]]') < dropDisk.indexOf('Dusk over the outer breakwater.'),
      `expected Opening -> picture -> caption, got:\n${dropDisk}`,
    );

    // (b) Paste onto page with NO block open, type immediately with NO pause, read file on disk.
    await page.goto(`${srv.baseUrl}/#human-memory/n/Field/Drawings/StraightPaste.md`, { waitUntil: 'domcontentloaded' });
    await page.locator('.sheet .md-block').first().waitFor({ state: 'visible', timeout: 10000 });
    await dispatchPaste(page, '.ns', [
      { name: 'straight-paste.png', type: 'image/png', b64: PNG_B.toString('base64') },
    ]);
    await page.keyboard.type('Caption right after bare paste.');

    await waitForCondition(async () => {
      const text = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'StraightPaste.md'), 'utf8');
      return text.includes('![[straight-paste.png]]') && text.includes('Caption right after bare paste.');
    }, 10000);
    const pasteDisk = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'StraightPaste.md'), 'utf8');
    assert.ok(
      pasteDisk.includes('Existing line before paste.') &&
        pasteDisk.includes('![[straight-paste.png]]') &&
        pasteDisk.includes('Caption right after bare paste.'),
      `bare paste lost words:\n${pasteDisk}`,
    );

    // (c) While actively writing in paragraph 2, drop onto paragraph 0 (above) AND keep typing with NO pause;
    // then drop onto paragraph 2 (below) AND keep typing with NO pause. Existing words stay intact, nothing lost or moved.
    await page.goto(`${srv.baseUrl}/#human-memory/n/Field/Drawings/OtherPara.md`, { waitUntil: 'domcontentloaded' });
    await page.locator('.sheet .md-block', { hasText: 'Middle jetty notes.' }).click();
    await page.locator('.sheet .md-edit:focus').waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('End');
    await page.keyboard.type(' Wind turning west');

    await dispatchDrop(page, '.sheet .md-block[data-i="0"]', [
      { name: 'above-drop.png', type: 'image/png', b64: PNG_A.toString('base64') },
    ]);
    await page.keyboard.type(' before midnight.');

    await waitForCondition(async () => {
      const text = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'OtherPara.md'), 'utf8');
      return text.includes('![[above-drop.png]]') && text.includes('Middle jetty notes. Wind turning west before midnight.');
    }, 10000);

    // Editor must still be open and focused on Middle jetty notes, and Upper harbour wall must precede above-drop.png.
    assert.equal(
      await page.evaluate(() => document.activeElement?.matches('.sheet .md-edit') && document.activeElement.value),
      'Middle jetty notes. Wind turning west before midnight.',
      'editor lost focus or moved words after dropping on paragraph above',
    );

    // Now drop onto the paragraph BELOW while still editing Middle jetty notes, and keep typing with NO pause.
    const lowerIdx = await page.evaluate(() => {
      const el = [...document.querySelectorAll('.sheet .md-block')].find(d => d.textContent.includes('Lower tide mark.'));
      return el ? el.dataset.i : null;
    });
    assert.ok(lowerIdx != null, 'missing Lower tide mark block');
    await dispatchDrop(page, `.sheet .md-block[data-i="${lowerIdx}"]`, [
      { name: 'below-drop.png', type: 'image/png', b64: PNG_B.toString('base64') },
    ]);
    await page.keyboard.type(' Lantern lit.');

    await waitForCondition(async () => {
      const text = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'OtherPara.md'), 'utf8');
      return text.includes('![[below-drop.png]]') && text.includes('Middle jetty notes. Wind turning west before midnight. Lantern lit.');
    }, 10000);

    const otherDisk = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'OtherPara.md'), 'utf8');
    assert.ok(
      otherDisk.indexOf('Upper harbour wall.') < otherDisk.indexOf('![[above-drop.png]]') &&
        otherDisk.indexOf('![[above-drop.png]]') < otherDisk.indexOf('Middle jetty notes. Wind turning west before midnight. Lantern lit.') &&
        otherDisk.indexOf('Middle jetty notes. Wind turning west before midnight. Lantern lit.') < otherDisk.indexOf('Lower tide mark.') &&
        otherDisk.indexOf('Lower tide mark.') < otherDisk.indexOf('![[below-drop.png]]'),
      `unexpected ordering on disk after drops on other paragraphs:\n${otherDisk}`,
    );

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('dropping or pasting a picture while a table cell is open (first, middle, or last row) puts it outside the table and keeps the cell open with its typed text and caret', async () => {
    const TABLE_NOTE = [
      'Above the ledger.',
      '',
      '| Item | Count |',
      '| --- | --- |',
      '| Rope | one |',
      '| Lantern | two |',
      '| Oar | three |',
      '',
      'Below the ledger.',
      '',
    ].join('\n');

    await fs.writeFile(path.join(notesDir, 'Field', 'Drawings', 'TableRows.md'), TABLE_NOTE, 'utf8');
    await fs.writeFile(path.join(notesDir, 'Field', 'Drawings', 'TablePaste.md'), TABLE_NOTE, 'utf8');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    const validTable = md => {
      const lines = md.split(/\r?\n/);
      const tableLines = lines.filter(l => l.trim().startsWith('|'));
      return tableLines.length === 5 && tableLines.every(l => l.trim().startsWith('|') && l.trim().endsWith('|') && !l.includes('![['));
    };

    // 1. Open cell in FIRST body row ("one"), type "X", drop on paragraph ABOVE, type "Y" -> picture lands above table.
    await page.goto(`${srv.baseUrl}/#human-memory/n/Field/Drawings/TableRows.md`, { waitUntil: 'domcontentloaded' });
    await page.locator('.sheet .md-table td', { hasText: 'one' }).click();
    await page.locator('.sheet .md-edit.is-cell:focus').waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('End');
    await page.keyboard.type('X');
    await dispatchDrop(page, '.sheet .md-block[data-i="0"]', [
      { name: 'tbl-above.png', type: 'image/png', b64: PNG_A.toString('base64') },
    ]);
    await page.keyboard.type('Y');
    await waitForCondition(async () => {
      const md = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'TableRows.md'), 'utf8');
      return md.includes('![[tbl-above.png]]') && md.includes('| Rope | oneXY |');
    }, 10000);
    const afterRow1 = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'TableRows.md'), 'utf8');
    assert.ok(validTable(afterRow1), `row 1 drop broke table:\n${afterRow1}`);
    assert.ok(
      afterRow1.indexOf('Above the ledger.') < afterRow1.indexOf('![[tbl-above.png]]') &&
        afterRow1.indexOf('![[tbl-above.png]]') < afterRow1.indexOf('| Item | Count |'),
      `drop above table should land above table:\n${afterRow1}`,
    );
    assert.equal(await page.evaluate(() => document.activeElement?.matches('.md-edit.is-cell') && document.activeElement.value), 'oneXY');

    // 2. Open cell in MIDDLE row ("two"), type "M", drop on the open table cell itself, type "N" -> picture lands right below table.
    await page.locator('.sheet .md-table td', { hasText: 'two' }).click();
    await page.locator('.sheet .md-edit.is-cell:focus').waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('End');
    await page.keyboard.type('M');
    await dispatchDrop(page, '.sheet .md-table', [
      { name: 'tbl-middle.png', type: 'image/png', b64: PNG_B.toString('base64') },
    ]);
    await page.keyboard.type('N');
    await waitForCondition(async () => {
      const md = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'TableRows.md'), 'utf8');
      return md.includes('![[tbl-middle.png]]') && md.includes('| Lantern | twoMN |');
    }, 10000);
    const afterRow2 = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'TableRows.md'), 'utf8');
    assert.ok(validTable(afterRow2), `row 2 drop broke table:\n${afterRow2}`);
    assert.ok(
      afterRow2.indexOf('| Oar | three |') < afterRow2.indexOf('![[tbl-middle.png]]') &&
        afterRow2.indexOf('![[tbl-middle.png]]') < afterRow2.indexOf('Below the ledger.'),
      `drop on middle row should land right below table:\n${afterRow2}`,
    );
    assert.equal(await page.evaluate(() => document.activeElement?.matches('.md-edit.is-cell') && document.activeElement.value), 'twoMN');

    // 3. Open cell in LAST row ("three"), type "P", drop on empty page (.ns), type "Q" -> picture lands outside table at end.
    await page.locator('.sheet .md-table td', { hasText: 'three' }).click();
    await page.locator('.sheet .md-edit.is-cell:focus').waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('End');
    await page.keyboard.type('P');
    await dispatchDrop(page, '.ns', [
      { name: 'tbl-last.png', type: 'image/png', b64: PNG_A.toString('base64') },
    ]);
    await page.keyboard.type('Q');
    await waitForCondition(async () => {
      const md = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'TableRows.md'), 'utf8');
      return md.includes('![[tbl-last.png]]') && md.includes('| Oar | threePQ |');
    }, 10000);
    const afterRow3 = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'TableRows.md'), 'utf8');
    assert.ok(validTable(afterRow3), `row 3 drop broke table:\n${afterRow3}`);
    assert.ok(afterRow3.indexOf('Below the ledger.') < afterRow3.indexOf('![[tbl-last.png]]'), `drop on empty page should land below:\n${afterRow3}`);
    assert.equal(await page.evaluate(() => document.activeElement?.matches('.md-edit.is-cell') && document.activeElement.value), 'threePQ');

    // 4. Paste while table cell is open (first, middle, last row) -> lands outside table below it, cell keeps typed text & caret.
    await page.goto(`${srv.baseUrl}/#human-memory/n/Field/Drawings/TablePaste.md`, { waitUntil: 'domcontentloaded' });
    await page.locator('.sheet .md-table td', { hasText: 'two' }).click();
    await page.locator('.sheet .md-edit.is-cell:focus').waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('End');
    await page.keyboard.type('A');
    await dispatchPaste(page, '.sheet .md-edit.is-cell', [
      { name: 'tbl-paste.png', type: 'image/png', b64: PNG_B.toString('base64') },
    ]);
    await page.keyboard.type('B');
    await waitForCondition(async () => {
      const md = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'TablePaste.md'), 'utf8');
      return md.includes('![[tbl-paste.png]]') && md.includes('| Lantern | twoAB |');
    }, 10000);
    const afterPaste = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'TablePaste.md'), 'utf8');
    assert.ok(validTable(afterPaste), `paste in table cell broke table:\n${afterPaste}`);
    assert.ok(
      afterPaste.indexOf('| Oar | three |') < afterPaste.indexOf('![[tbl-paste.png]]') &&
        afterPaste.indexOf('![[tbl-paste.png]]') < afterPaste.indexOf('Below the ledger.'),
      `paste in table cell should land below table:\n${afterPaste}`,
    );
    assert.equal(await page.evaluate(() => document.activeElement?.matches('.md-edit.is-cell') && document.activeElement.value), 'twoAB');

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('dropping or pasting a picture while a list, quotation, code block, or front-matter property is open keeps the field open and places the picture outside', async () => {
    const STRUCTURED = [
      '---',
      'status: draft',
      '---',
      '',
      'Lead paragraph.',
      '',
      '- First item',
      '- Second item',
      '',
      '> A quiet quotation.',
      '',
      '```js',
      'const tide = 1;',
      '```',
      '',
      'Closing paragraph.',
      '',
    ].join('\n');
    await fs.writeFile(path.join(notesDir, 'Field', 'Drawings', 'Structured.md'), STRUCTURED, 'utf8');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/#human-memory/n/Field/Drawings/Structured.md`, { waitUntil: 'domcontentloaded' });
    await page.locator('.md-prop[data-prop-key="status"]').waitFor({ state: 'visible', timeout: 10000 });

    // 1. Property at the top open: drop a picture -> lands after frontmatter, property stays open with typed text.
    await page.locator('.md-prop[data-prop-key="status"] .md-prop-val').click();
    await page.locator('input.md-prop-edit:focus').waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('End');
    await page.keyboard.type('-v');
    await dispatchDrop(page, '.md-front', [
      { name: 'prop-drop.png', type: 'image/png', b64: PNG_A.toString('base64') },
    ]);
    await page.keyboard.type('2');
    assert.equal(await page.evaluate(() => document.activeElement?.matches('input.md-prop-edit') && document.activeElement.value), 'draft-v2');
    await page.keyboard.press('Enter');
    await waitForCondition(async () => {
      const md = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'Structured.md'), 'utf8');
      return md.includes('status: draft-v2') && md.includes('![[prop-drop.png]]');
    }, 10000);
    const afterProp = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'Structured.md'), 'utf8');
    assert.ok(afterProp.startsWith('---\nstatus: draft-v2\n---') && afterProp.indexOf('---', 4) < afterProp.indexOf('![[prop-drop.png]]'), `picture leaked into YAML frontmatter:\n${afterProp}`);

    // 2. List open: paste a picture -> lands below list, list stays open with typed text.
    await page.locator('.sheet ul.md-block li').last().click();
    await page.locator('.sheet .md-edit.is-list:focus').waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' A');
    await dispatchPaste(page, '.sheet .md-edit.is-list', [
      { name: 'list-paste.png', type: 'image/png', b64: PNG_B.toString('base64') },
    ]);
    await page.keyboard.type('B');
    await waitForCondition(async () => {
      const md = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'Structured.md'), 'utf8');
      return md.includes('- Second item AB') && md.includes('![[list-paste.png]]');
    }, 'list paste did not save - Second item AB and list-paste.png', 10000);
    assert.ok((await page.evaluate(() => document.activeElement?.matches('.md-edit.is-list') && document.activeElement.value.includes('- Second item AB'))), 'list editor lost focus or words');

    // 3. Quotation open: drop on quotation -> lands below quotation, quotation stays open.
    await page.locator('.sheet blockquote.md-block').click();
    await page.locator('.sheet .md-edit.is-quote:focus').waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('End');
    await page.keyboard.type(' Q1');
    await dispatchDrop(page, '.sheet .md-edit.is-quote', [
      { name: 'quote-drop.png', type: 'image/png', b64: PNG_A.toString('base64') },
    ]);
    await page.keyboard.type('2');
    await waitForCondition(async () => {
      const md = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'Structured.md'), 'utf8');
      return md.includes('> A quiet quotation. Q12') && md.includes('![[quote-drop.png]]');
    }, 10000);
    assert.ok((await page.evaluate(() => document.activeElement?.matches('.md-edit.is-quote') && document.activeElement.value.includes('Q12'))), 'quote editor lost focus or words');

    // 4. Code block open: paste a picture -> lands outside code fence, code block stays open and valid.
    await page.locator('.sheet pre.md-block').click();
    await page.locator('.sheet .md-edit.is-code:focus').waitFor({ state: 'visible', timeout: 5000 });
    await dispatchPaste(page, '.sheet .md-edit.is-code', [
      { name: 'code-paste.png', type: 'image/png', b64: PNG_B.toString('base64') },
    ]);
    await page.keyboard.press('Escape');
    await waitForCondition(async () => {
      const md = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'Structured.md'), 'utf8');
      return md.includes('![[code-paste.png]]');
    }, 10000);
    const afterCode = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'Structured.md'), 'utf8');
    assert.ok(afterCode.includes('```js\nconst tide = 1;\n```\n\n![[code-paste.png]]'), `picture broke code fence:\n${afterCode}`);

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('slow upload with caption typed meanwhile: Ctrl+Z takes back one thing each time and leaves no empty lines', async () => {
    const ORIG = 'Harbour wall before upload.';
    await fs.writeFile(path.join(notesDir, 'Field', 'Drawings', 'SlowUndo.md'), ORIG, 'utf8');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    let releaseUpload;
    let uploadBlocked = new Promise(r => { releaseUpload = r; });
    await page.route('**/api/notes/attachment*', async route => {
      await uploadBlocked;
      await route.continue();
    });

    await page.goto(`${srv.baseUrl}/#human-memory/n/Field/Drawings/SlowUndo.md`, { waitUntil: 'domcontentloaded' });
    await page.locator('.sheet .md-block', { hasText: ORIG }).waitFor({ state: 'visible', timeout: 10000 });

    // (a) Click-away undo after slow upload + caption
    await dispatchDrop(page, '.ns', [
      { name: 'slow-undo.png', type: 'image/png', b64: PNG_A.toString('base64') },
    ]);
    await page.keyboard.type('Caption typed while uploading.');
    releaseUpload();

    await waitForCondition(async () => {
      const md = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'SlowUndo.md'), 'utf8');
      return md.includes('![[slow-undo.png]]') && md.includes('Caption typed while uploading.');
    }, 10000);

    // Click away, then Ctrl+Z twice: 1st removes caption only (picture stays), 2nd removes picture cleanly with NO trailing empty lines.
    await page.locator('.ns-head').click({ position: { x: 4, y: 4 } });
    await page.waitForFunction(() => !document.querySelector('.sheet .md-edit'), null, { timeout: 5000 });

    await page.keyboard.press('Control+z');
    await waitForCondition(async () => {
      const md = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'SlowUndo.md'), 'utf8');
      return md.includes('![[slow-undo.png]]') && !md.includes('Caption typed while uploading.');
    }, 10000);
    const afterFirstUndo = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'SlowUndo.md'), 'utf8');
    assert.ok(afterFirstUndo.includes('![[slow-undo.png]]') && !afterFirstUndo.includes('Caption'), `1st undo wrong:\n${JSON.stringify(afterFirstUndo)}`);

    await page.keyboard.press('Control+z');
    await waitForCondition(async () => {
      const md = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'SlowUndo.md'), 'utf8');
      return !md.includes('![[slow-undo.png]]');
    }, 10000);
    const afterSecondUndo = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'SlowUndo.md'), 'utf8');
    assert.equal(afterSecondUndo, ORIG, `2nd undo left extra empty lines or wrong text: ${JSON.stringify(afterSecondUndo)}`);

    // (b) In-box undo right inside the open caption field after slow upload
    uploadBlocked = new Promise(r => { releaseUpload = r; });
    await dispatchDrop(page, '.ns', [
      { name: 'slow-undo-inbox.png', type: 'image/png', b64: PNG_B.toString('base64') },
    ]);
    await page.keyboard.insertText('Caption');
    releaseUpload();

    await waitForCondition(async () => {
      const md = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'SlowUndo.md'), 'utf8');
      return md.includes('![[slow-undo-inbox.png]]') && md.includes('Caption');
    }, 'in-box slow upload did not save', 10000);

    await page.keyboard.press('Control+z');
    await waitForCondition(async () => {
      const md = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'SlowUndo.md'), 'utf8');
      return md.includes('![[slow-undo-inbox.png]]') && !md.includes('Caption');
    }, 'in-box 1st Ctrl+Z did not remove only caption', 10000);

    await page.keyboard.press('Control+z');
    await waitForCondition(async () => {
      const md = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'SlowUndo.md'), 'utf8');
      return !md.includes('![[slow-undo-inbox.png]]');
    }, 'in-box 2nd Ctrl+Z did not remove picture', 10000);
    const afterInboxUndo = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'SlowUndo.md'), 'utf8');
    assert.equal(afterInboxUndo, ORIG, `in-box 2nd undo left extra empty lines or wrong text: ${JSON.stringify(afterInboxUndo)}`);

    await page.unroute('**/api/notes/attachment*');

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });
} finally {
  await browser.close().catch(() => {});
  await srv.stop().catch(() => {});
}
process.exit(runner.finish() ? 1 : 0);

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

    // Wait for the embed to land inside the still-open editor, then keep typing without clicking again.
    await page.waitForFunction(() => {
      const box = document.querySelector('.sheet .md-edit');
      return box && document.activeElement === box && /!\[\[Pasted image .*\.png\]\]/.test(box.value);
    }, null, { timeout: 5000 });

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

    // Now let the upload finish while the user is still typing.
    releaseUpload();
    await page.waitForFunction(() => {
      const box = document.querySelector('.sheet .md-edit');
      return box && document.activeElement === box && box.value.includes('![[slow-sketch.png]]');
    }, null, { timeout: 10000 });

    // Continue typing right after the upload landed — caret must still sit at the very end!
    await page.keyboard.type(' and kept going.');

    await waitForCondition(async () => {
      const text = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'SlowUpload.md'), 'utf8');
      return text.includes('and kept going.');
    }, 10000);

    const disk = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'SlowUpload.md'), 'utf8');
    assert.ok(
      disk.indexOf('Prefix') < disk.indexOf('![[slow-sketch.png]]') &&
        disk.indexOf('![[slow-sketch.png]]') < disk.indexOf('typed during upload and kept going.'),
      `picture should land at paste point without breaking typed words, got:\n${disk}`,
    );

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
} finally {
  await browser.close().catch(() => {});
  await srv.stop().catch(() => {});
}
process.exit(runner.finish() ? 1 : 0);

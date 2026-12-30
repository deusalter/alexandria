// Dropping or pasting a picture into a note saves it atomically beside the note and embeds it in place.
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

const browser = await launchBrowser();

try {
  await runner.check('dropping and pasting pictures saves atomically, embeds in place, and refuses non-images', async () => {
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

    const firstImg = page.locator('.sheet .md-embed[data-kind="image"] img').first();
    await firstImg.waitFor({ state: 'visible', timeout: 10000 });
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

    // 3. Dropping a second file with the same name never overwrites the first; it creates "arch-sketch 2.png".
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
    assert.deepEqual(
      await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'collision.png')),
      PNG_A,
      'folder picture must be saved beside the note',
    );
    assert.deepEqual(
      await fs.readFile(path.join(notesDir, 'collision.png')),
      PNG_B,
      'root collision.png must stay untouched',
    );

    // 5. Pasting a clipboard screenshot while editing a paragraph saves it and renders the image.
    await page.locator('.sheet .md-block', { hasText: 'Second paragraph' }).click();
    await page.locator('.sheet .md-edit').waitFor({ state: 'visible', timeout: 5000 });
    await dispatchPaste(page, '.sheet .md-edit', [
      { name: 'image.png', type: 'image/png', b64: PNG_A.toString('base64') },
    ]);
    await page.waitForFunction(
      () => {
        const imgs = [...document.querySelectorAll('.sheet .md-embed[data-kind="image"] img')];
        return imgs.length === 4 && imgs.every(img => img.complete && img.naturalWidth > 0);
      },
      null,
      { timeout: 10000 },
    );
    const filesInFolder = await fs.readdir(path.join(notesDir, 'Field', 'Drawings'));
    const pastedName = filesInFolder.find(f => /^Pasted image \d{4}-\d{2}-\d{2} \d{6}\.png$/.test(f));
    assert.ok(pastedName, `expected timestamped pasted image in folder, got: ${filesInFolder.join(', ')}`);
    await waitForCondition(async () => {
      const text = await fs.readFile(path.join(notesDir, 'Field', 'Drawings', 'Survey.md'), 'utf8');
      return text.includes(`![[${pastedName}]]`);
    }, 10000);

    // 6. Dropping a non-image file is refused cleanly without altering the note.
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

    // 7. Reloading keeps all 4 embedded pictures rendered cleanly.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => {
        const imgs = [...document.querySelectorAll('.sheet .md-embed[data-kind="image"] img')];
        return imgs.length === 4 && imgs.every(img => img.complete && img.naturalWidth > 0);
      },
      null,
      { timeout: 10000 },
    );

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });
} finally {
  await browser.close().catch(() => {});
  await srv.stop().catch(() => {});
}
process.exit(runner.finish() ? 1 : 0);

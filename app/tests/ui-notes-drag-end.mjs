// UI test: When a dragged note row is removed from the DOM mid-drag (for instance because
// hovering a folder opened it), releasing on the page (idle pointer/mouse move with no button),
// pressing Escape, or losing window focus still ends the drag cleanly so the floating bar closes
// and the bar's list redraws without leaving Notes.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const srv = await startRealServer();
const notesDir = path.join(srv.archiveDir, 'memory', 'notes');
await fs.mkdir(path.join(notesDir, 'Harbour'), { recursive: true });
await fs.writeFile(path.join(notesDir, 'Loose.md'), 'A loose note at top level.\n', 'utf8');
await fs.writeFile(path.join(notesDir, 'Harbour', 'Tide.md'), 'Inside Harbour.\n', 'utf8');
await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

const browser = await launchBrowser();

async function glide(page, [x0, y0], [x1, y1], { steps = 10, stepMs = 12 } = {}) {
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    await page.mouse.move(Math.round(x0 + (x1 - x0) * t), Math.round(y0 + (y1 - y0) * t));
    if (stepMs > 0) await page.waitForTimeout(stepMs);
  }
}

async function openPeekedNotes(page) {
  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/Loose.md`, {
    waitUntil: 'domcontentloaded',
  });
  await page.locator('.sheet .md-block').first().waitFor({ state: 'visible', timeout: 10000 });

  // Fold the left bar if not already folded, move away, then glide to the left edge so it peeks as a floating bar.
  const alreadyFolded = await page.evaluate(() => document.documentElement.dataset.railFolded === 'true');
  if (!alreadyFolded) {
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 5000 });
  }
  await glide(page, [200, 300], [640, 300]);
  await page.waitForFunction(() => document.documentElement.dataset.railPeek !== 'true', null, { timeout: 5000 });
  await glide(page, [140, 240], [2, 240]);
  await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 5000 });
  await page.locator('#rail-here .nc-tree a.nc-note', { hasText: 'Loose' }).waitFor({ state: 'visible', timeout: 5000 });
}

/** Starts dragging Loose.md and hovers Harbour until Harbour opens (removing Loose.md's row from the DOM). */
async function startDragAndOpenFolder(page) {
  await page.evaluate(() => {
    const noteRow = document.querySelector('#rail-here .nc-tree a.nc-note[data-id="Loose.md"]');
    const folderRow = document.querySelector('#rail-here .nc-tree .nc-row[data-branch="Harbour"] > a.nc-dir');
    if (!noteRow || !folderRow) throw new Error('missing note or folder row');
    const dt = new DataTransfer();
    noteRow.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
    folderRow.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  // Wait for hover-to-open (650ms) to slide into Harbour and remove Loose.md's row from DOM.
  await page.waitForFunction(
    () =>
      Boolean(document.querySelector('#rail-here .nc-here-row[data-branch="Harbour"]')) &&
      !document.querySelector('#rail-here .nc-tree a.nc-note[data-id="Loose.md"]'),
    null,
    { timeout: 5000 },
  );
  const draggingDuring = await page.evaluate(() =>
    Boolean(document.querySelector('#rail-here .nt-col.is-dragging-tree')),
  );
  assert.equal(draggingDuring, true, 'drag state should be active after hovering into Harbour');
}

try {
  await runner.check('releasing on the page after the dragged row disappears ends the drag, closes the floating bar, and resumes redraws', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await openPeekedNotes(page);
    await startDragAndOpenFolder(page);

    // Move pointer onto the page with no buttons pressed (simulating releasing on the page where dragend did not bubble).
    await glide(page, [140, 300], [760, 360]);
    await page.evaluate(() => {
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 760, clientY: 360, buttons: 0 }));
    });

    await page.waitForFunction(
      () => !document.querySelector('#rail-here .nt-col.is-dragging-tree'),
      null,
      { timeout: 5000 },
    );

    // Floating bar must close on its own without clicking the page!
    await page.waitForFunction(
      () => document.documentElement.dataset.railPeek !== 'true',
      null,
      { timeout: 5000 },
    );

    // Add a new note inside Harbour on disk, peek the bar again -> bar list redraws without leaving Notes!
    await fs.writeFile(path.join(notesDir, 'Harbour', 'Arrived.md'), 'New note after drag.\n', 'utf8');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await glide(page, [140, 240], [2, 240]);
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 5000 });
    await page.locator('#rail-here .nc-tree a.nc-note', { hasText: 'Arrived' }).waitFor({ state: 'visible', timeout: 8000 });

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('Escape and window blur both end a drag whose source row was removed from the DOM', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    // (a) Escape
    await openPeekedNotes(page);
    await startDragAndOpenFolder(page);
    await page.keyboard.press('Escape');
    await page.waitForFunction(
      () => !document.querySelector('#rail-here .nt-col.is-dragging-tree'),
      null,
      { timeout: 5000 },
    );

    // (b) Window losing focus (blur)
    await openPeekedNotes(page);
    await startDragAndOpenFolder(page);
    await page.evaluate(() => {
      window.dispatchEvent(new Event('blur'));
    });
    await page.waitForFunction(
      () => !document.querySelector('#rail-here .nt-col.is-dragging-tree'),
      null,
      { timeout: 5000 },
    );

    // (c) Document-level drop outside the bar
    await openPeekedNotes(page);
    await startDragAndOpenFolder(page);
    await page.evaluate(() => {
      const dt = new DataTransfer();
      document.body.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    });
    await page.waitForFunction(
      () => !document.querySelector('#rail-here .nt-col.is-dragging-tree'),
      null,
      { timeout: 5000 },
    );

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });
} finally {
  await browser.close().catch(() => {});
  await srv.stop().catch(() => {});
}
process.exit(runner.finish() ? 1 : 0);

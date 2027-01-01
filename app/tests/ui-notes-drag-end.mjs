// UI test: Notes left bar drag-end cleanup, hover stability (no re-wrap when "…" appears),
// and cut-only name slip placed beside the list (never over a row or its neighbours).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const srv = await startRealServer();
const notesDir = path.join(srv.archiveDir, 'memory', 'notes');
await fs.mkdir(path.join(notesDir, 'Harbour'), { recursive: true });
await fs.writeFile(path.join(notesDir, 'Loose.md'), 'A loose note at top level.\n', 'utf8');
await fs.writeFile(path.join(notesDir, 'Tide log of foggy bays.md'), 'Threshold-length note.\n', 'utf8');
await fs.writeFile(
  path.join(notesDir, 'A Very Long Note Title That Will Definitely Exceed Two Lines Inside The Narrow Left Rail Column And Get Clamped With An Ellipsis.md'),
  'Long clamped note.\n',
  'utf8',
);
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

async function openPeekedNotes(page, { reload = false } = {}) {
  const url = `${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/Loose.md`;
  if (reload) {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#library`, {
      waitUntil: 'domcontentloaded',
    });
  }
  await page.goto(url, { waitUntil: 'domcontentloaded' });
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
  // If we were inside Harbour from an earlier drag, click Notes in the way back to return to root.
  const crumb = page.locator('#rail-here .nc-crumb').first();
  if (await crumb.isVisible().catch(() => false)) {
    await crumb.click();
  }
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

function rectsOverlap(a, b) {
  return !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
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

  await runner.check('Escape, window blur, and document drop all end a drag whose source row was removed from the DOM', async () => {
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

  await runner.check('hovering a row never re-wraps its name when the row menu sign appears', async () => {
    for (const [theme, light] of [['proof', 'night'], ['mordant', 'day'], ['glossa', 'day']]) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}#human-memory/n/Loose.md`, {
        waitUntil: 'domcontentloaded',
      });
      await page.locator('#rail-here .nc-tree a.nc-note').first().waitFor({ state: 'visible', timeout: 10000 });

      const rows = page.locator('#rail-here .nc-tree :is(a.nc-note, a.nc-dir)');
      const count = await rows.count();
      assert.ok(count >= 3, `${theme}: expected rows in tree`);

      for (let i = 0; i < count; i++) {
        const row = rows.nth(i);
        // Move pointer away first so row is at rest.
        await page.mouse.move(700, 400);
        const before = await row.evaluate(el => {
          const span = el.querySelector('.nc-note-t, .nc-dir-t');
          const r = el.getBoundingClientRect();
          const sr = span ? span.getBoundingClientRect() : r;
          return { h: r.height, sh: sr.height, sw: sr.width };
        });
        await row.hover();
        const after = await row.evaluate(el => {
          const span = el.querySelector('.nc-note-t, .nc-dir-t');
          const r = el.getBoundingClientRect();
          const sr = span ? span.getBoundingClientRect() : r;
          return { h: r.height, sh: sr.height, sw: sr.width };
        });
        assert.ok(
          Math.abs(after.h - before.h) < 0.5 && Math.abs(after.sh - before.sh) < 0.5 && Math.abs(after.sw - before.sw) < 0.5,
          `${theme} row #${i} reflowed on hover: before=${JSON.stringify(before)} after=${JSON.stringify(after)}`,
        );
      }
      await ctx.close();
    }
  });

  await runner.check('name slip opens only when a row is cut, and stands beside the list without overlapping any row', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/Loose.md`, {
      waitUntil: 'domcontentloaded',
    });
    await page.locator('#rail-here .nc-tree a.nc-note').first().waitFor({ state: 'visible', timeout: 10000 });

    // Uncut note ("Loose") and uncut folder ("Harbour"): no slip after RAIL_WAIT + margin.
    for (const loc of [
      page.locator('#rail-here .nc-tree a.nc-note', { hasText: 'Loose' }),
      page.locator('#rail-here .nc-tree a.nc-dir', { hasText: 'Harbour' }),
    ]) {
      await loc.hover();
      await page.waitForTimeout(900);
      const open = await page.evaluate(() => Boolean(document.querySelector('.name-said:popover-open')));
      assert.equal(open, false, 'uncut row must not open a name slip');
    }

    // Enter Harbour -> uncut crumb ("Notes") and uncut folder title ("Harbour") must not open a slip either.
    await page.locator('#rail-here .nc-tree a.nc-dir', { hasText: 'Harbour' }).click();
    await page.locator('#rail-here .nc-here', { hasText: 'Harbour' }).waitFor({ state: 'visible', timeout: 5000 });
    for (const loc of [
      page.locator('#rail-here .nc-crumb').first(),
      page.locator('#rail-here .nc-here'),
    ]) {
      await loc.hover();
      await page.waitForTimeout(900);
      const open = await page.evaluate(() => Boolean(document.querySelector('.name-said:popover-open')));
      assert.equal(open, false, 'uncut way-back crumb or folder heading must not open a name slip');
    }

    // Return to root and hover the genuinely cut 3+-line note -> slip opens beside #head, never overlapping any row.
    await page.locator('#rail-here .nc-crumb').first().click();
    const longRow = page.locator('#rail-here .nc-tree a.nc-note', { hasText: 'A Very Long Note Title' });
    await longRow.waitFor({ state: 'visible', timeout: 5000 });
    await longRow.hover();
    await page.waitForFunction(() => Boolean(document.querySelector('.name-said:popover-open')), null, { timeout: 3000 });

    const geom = await page.evaluate(() => {
      const pop = document.querySelector('.name-said:popover-open').getBoundingClientRect().toJSON();
      const head = document.getElementById('head').getBoundingClientRect().toJSON();
      const rows = [...document.querySelectorAll('#rail-here .nc-tree a')].map(el => el.getBoundingClientRect().toJSON());
      return { pop, head, rows };
    });
    assert.ok(geom.pop.left >= geom.head.right, `slip must sit beside #head: pop.left=${geom.pop.left} head.right=${geom.head.right}`);
    for (const r of geom.rows) {
      assert.equal(rectsOverlap(geom.pop, r), false, `slip must not overlap any list row: pop=${JSON.stringify(geom.pop)} row=${JSON.stringify(r)}`);
    }

    await ctx.close();
  });
} finally {
  await browser.close().catch(() => {});
  await srv.stop().catch(() => {});
}
process.exit(runner.finish() ? 1 : 0);

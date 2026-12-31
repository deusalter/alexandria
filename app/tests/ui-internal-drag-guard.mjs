// UI test: Nothing dragged from inside the app (frame links, chapters, notes, buttons, rows, covers)
// ever inserts text into Studio, plans, notes, margin notes, questions to agents, title fields, or Search,
// while reordering chapters/notes in the bar, moving own selected text, and external drops still work.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const srv = await startRealServer();

const msDir = path.join(srv.archiveDir, 'manuscripts', 'salt-clock');
const chDir = path.join(msDir, 'chapters');
await fs.mkdir(chDir, { recursive: true });
await fs.writeFile(
  path.join(msDir, 'manuscript.json'),
  JSON.stringify({
    id: 'salt-clock',
    title: 'The Salt Clock',
    kind: 'novel',
    created: '2026-01-01T00:00:00.000Z',
    chapters: [
      { n: 1, title: 'The Harbour', file: '01-the-harbour.md', summary: 'Harbour opening plan.' },
      { n: 2, title: 'The Lighthouse', file: '02-the-lighthouse.md', summary: 'Lighthouse storm plan.' },
    ],
  }, null, 2) + '\n',
  'utf8',
);
await fs.writeFile(
  path.join(chDir, '01-the-harbour.md'),
  'A quiet harbour morning<!-- check tide --> before the boats left.\n\nThe salt wind turned at noon across the stone pier.\n',
  'utf8',
);
await fs.writeFile(
  path.join(chDir, '02-the-lighthouse.md'),
  'The lantern glass held steady through the fog.\n',
  'utf8',
);

const ms2Dir = path.join(srv.archiveDir, 'manuscripts', 'other-draft');
await fs.mkdir(path.join(ms2Dir, 'chapters'), { recursive: true });
await fs.writeFile(
  path.join(ms2Dir, 'manuscript.json'),
  JSON.stringify({
    id: 'other-draft',
    title: 'Other Draft',
    kind: 'novel',
    created: '2026-01-02T00:00:00.000Z',
    chapters: [{ n: 1, title: 'First', file: '01-first.md' }],
  }, null, 2) + '\n',
  'utf8',
);
await fs.writeFile(path.join(ms2Dir, 'chapters', '01-first.md'), 'Another draft.\n', 'utf8');

const notesDir = path.join(srv.archiveDir, 'memory', 'notes');
await fs.mkdir(path.join(notesDir, 'Harbour'), { recursive: true });
await fs.writeFile(path.join(notesDir, 'Loose.md'), 'First paragraph of the loose note.\n\nSecond paragraph stays untouched.\n', 'utf8');
await fs.writeFile(path.join(notesDir, 'Sibling.md'), 'A sibling note ready to file.\n', 'utf8');
await fs.writeFile(path.join(notesDir, 'Harbour', 'Tide.md'), 'High tide at six.\n', 'utf8');
await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

const browser = await launchBrowser();

/** Snapshot every file under a directory as exact raw byte buffers. */
async function snapshotTree(dir) {
  const out = new Map();
  async function walk(cur, rel = '') {
    const entries = await fs.readdir(cur, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      const full = path.join(cur, ent.name);
      const key = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) await walk(full, key);
      else out.set(key, await fs.readFile(full));
    }
  }
  await walk(dir);
  return out;
}

function assertTreeEqual(before, after, label) {
  assert.deepEqual([...after.keys()], [...before.keys()], `${label}: file list changed`);
  for (const [k, buf] of before) {
    assert.ok(buf.equals(after.get(k)), `${label}: file "${k}" changed on disk:\n--- before ---\n${buf.toString('utf8')}\n--- after ---\n${after.get(k).toString('utf8')}`);
  }
}

async function mouseDrag(page, from, to, { steps = 10 } = {}) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + (to.x - from.x) * 0.15, from.y + (to.y - from.y) * 0.15, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
}

async function centerOf(locator) {
  const box = await locator.boundingBox();
  assert.ok(box, 'expected visible element with bounding box');
  return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
}

try {
  await runner.check('dragging links and chapters from the left bar onto Studio paragraph or first line leaves files byte-for-byte unchanged', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#studio/salt-clock/01`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.AX?.state?.page?.view));
    await page.locator('#places a[href="#graph"]').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('#rail-here .pp-row.chapter').first().waitFor({ state: 'visible', timeout: 10000 });

    // Frame links are marked non-draggable.
    const draggables = await page.evaluate(() => ({
      wordmark: document.querySelector('#head .wordmark')?.draggable,
      graph: document.querySelector('#places a[href="#graph"]')?.draggable,
      settings: document.querySelector('#to-settings')?.draggable,
      bookHome: document.querySelector('#rail-here .pp-book-home')?.draggable,
      sources: document.querySelector('#rail-here a[href="#sources"]')?.draggable,
    }));
    assert.deepEqual(draggables, { wordmark: false, graph: false, settings: false, bookHome: false, sources: false });

    const beforeDisk = await snapshotTree(msDir);
    const beforeDoc = await page.evaluate(() => window.AX.state.page.view.state.doc.toString());

    const coordsOf = async (needle) => page.evaluate((s) => {
      const v = window.AX.state.page.view;
      const idx = v.state.doc.toString().indexOf(s);
      if (idx < 0) throw new Error('missing text: ' + s);
      const c = v.coordsAtPos(idx + Math.floor(s.length / 2));
      return { x: Math.round((c.left + c.right) / 2), y: Math.round((c.top + c.bottom) / 2) };
    }, needle);

    const midPara = await coordsOf('salt wind turned');
    const firstLine = await coordsOf('The Harbour');

    // 1. Drag "Graph" from #places to middle of paragraph and to chapter title (first line).
    await mouseDrag(page, await centerOf(page.locator('#places a[href="#graph"]')), midPara);
    await mouseDrag(page, await centerOf(page.locator('#places a[href="#graph"]')), firstLine);

    // 2. Drag "Settings", "Alexandria" wordmark, project title link, and docked chapter row onto paragraph and first line.
    await mouseDrag(page, await centerOf(page.locator('#to-settings')), firstLine);
    await mouseDrag(page, await centerOf(page.locator('#head .wordmark')), midPara);
    await mouseDrag(page, await centerOf(page.locator('#rail-here .pp-book-home')), midPara);
    await mouseDrag(page, await centerOf(page.locator('#rail-here .pp-row.chapter').nth(1)), midPara);
    await mouseDrag(page, await centerOf(page.locator('#rail-here .pp-row.chapter').nth(1)), firstLine);

    // 3. Fold the bar and peek it so #rail-here renders <a class="rh-item rh-ch"> chapter links; drag a chapter link onto text & first line.
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 5000 });
    await page.mouse.move(700, 400);
    await page.waitForFunction(() => document.documentElement.dataset.railPeek !== 'true', null, { timeout: 5000 });
    await page.mouse.move(2, 240, { steps: 6 });
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 5000 });
    const peekCh = page.locator('#rail-here a.rh-ch').nth(1);
    await peekCh.waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await peekCh.evaluate((el) => el.draggable), false, 'peeking chapter link must be non-draggable');
    await mouseDrag(page, await centerOf(peekCh), midPara);
    await mouseDrag(page, await centerOf(peekCh), firstLine);

    await page.waitForTimeout(600);
    const afterDoc = await page.evaluate(() => window.AX.state.page.view.state.doc.toString());
    assert.equal(afterDoc, beforeDoc, 'Studio document must not change after dragging links or chapters onto it');
    assertTreeEqual(beforeDisk, await snapshotTree(msDir), 'Studio manuscript after bar drags');
    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('dragging from the bar into a margin note, a question (Ask), Search, or a dashboard plan leaves all untouched', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#studio/salt-clock/01`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.AX?.state?.page?.view));
    const beforeDisk = await snapshotTree(msDir);

    // 1. Margin note in Studio (<div class="nt" contenteditable="plaintext-only">)
    const marginNote = page.locator('.note .nt[contenteditable]').first();
    await marginNote.waitFor({ state: 'visible', timeout: 10000 });
    const beforeMargin = await marginNote.textContent();
    await marginNote.click();
    await mouseDrag(page, await centerOf(page.locator('#places a[href="#graph"]')), await centerOf(marginNote));
    await mouseDrag(page, await centerOf(page.locator('#rail-here a[href="#sources"]')), await centerOf(marginNote));
    await page.waitForTimeout(400);
    assert.equal(await marginNote.textContent(), beforeMargin, 'margin note text must not change');
    assertTreeEqual(beforeDisk, await snapshotTree(msDir), 'manuscript after margin note drag');

    // 2. Question to an agent (Ask box)
    await page.locator('#ask').click();
    const askField = page.locator('textarea.note-input, textarea.qk-line, #hand textarea').first();
    await askField.waitFor({ state: 'visible', timeout: 8000 });
    await mouseDrag(page, await centerOf(page.locator('#places a[href="#graph"]')), await centerOf(askField));
    await mouseDrag(page, await centerOf(page.locator('#head .wordmark')), await centerOf(askField));
    assert.equal(await askField.inputValue(), '', 'Ask textarea must stay empty');
    await page.keyboard.press('Escape');

    // 3. Search dialog (#finder input)
    await page.locator('#to-search').click();
    const finderInput = page.locator('#finder input').first();
    await finderInput.waitFor({ state: 'visible', timeout: 8000 });
    await mouseDrag(page, await centerOf(page.locator('#places a[href="#graph"]')), await centerOf(finderInput));
    assert.equal(await finderInput.inputValue(), '', 'Search input must stay empty');
    await page.keyboard.press('Escape');

    // 4. Studio dashboard plan editor (including dragging a draggable chapter card .tb-slot onto an open plan textarea)
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#studio/salt-clock/home`, { waitUntil: 'domcontentloaded' });
    const planBtn = page.locator('.tb-plan-card .tb-card-readonly, .tb-sheet-slip, .tb-plan-add').first();
    await planBtn.waitFor({ state: 'visible', timeout: 10000 });
    await planBtn.click();
    const planTa = page.locator('textarea.tb-slip-editor').first();
    await planTa.waitFor({ state: 'visible', timeout: 8000 });
    const beforePlan = await planTa.inputValue();
    await mouseDrag(page, await centerOf(page.locator('#places a[href="#graph"]')), await centerOf(planTa));
    // Also drag chapter 2's draggable card onto chapter 1's open plan textarea.
    const slot2 = page.locator('.tb-slot[draggable="true"]').nth(1);
    if (await slot2.isVisible().catch(() => false)) {
      await mouseDrag(page, await centerOf(slot2), await centerOf(planTa));
    }
    assert.equal(await planTa.inputValue(), beforePlan, 'dashboard plan textarea must not receive dragged text');

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('dragging links or draggable note rows from the left bar into a note body or title leaves note files byte-for-byte unchanged', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#human-memory/n/Loose.md`, { waitUntil: 'domcontentloaded' });
    await page.locator('.sheet .md-block').first().waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('#rail-here .nc-tree a.nc-note[data-id="Sibling.md"]').waitFor({ state: 'visible', timeout: 10000 });

    const beforeNotes = await snapshotTree(notesDir);

    // Click first paragraph to open its <textarea class="md-edit">.
    await page.locator('.sheet .md-block').first().click();
    const editBox = page.locator('.sheet textarea.md-edit').first();
    await editBox.waitFor({ state: 'visible', timeout: 5000 });
    const titleBox = page.locator('textarea.ns-title').first();
    await titleBox.waitFor({ state: 'visible', timeout: 5000 });
    const beforeBody = await editBox.inputValue();
    const beforeTitle = await titleBox.inputValue();

    // Drag "Graph" and the draggable note row "Sibling" into the open paragraph and the title field.
    const siblingRow = page.locator('#rail-here .nc-tree a.nc-note[data-id="Sibling.md"]');
    assert.equal(await siblingRow.getAttribute('draggable'), 'true', 'note tree row stays draggable for folder filing');
    await mouseDrag(page, await centerOf(page.locator('#places a[href="#graph"]')), await centerOf(editBox));
    await mouseDrag(page, await centerOf(siblingRow), await centerOf(editBox));
    await mouseDrag(page, await centerOf(siblingRow), await centerOf(titleBox));

    // Also test synthetic dragstart (on draggable note row) + dragover + drop onto editBox to guarantee capture guard blocks direct drop events too.
    const synthResult = await page.evaluate(() => {
      const src = document.querySelector('#rail-here .nc-tree a.nc-note[data-id="Sibling.md"]');
      const dst = document.querySelector('.sheet textarea.md-edit');
      const dt = new DataTransfer();
      const ds = new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt });
      src.dispatchEvent(ds);
      const ov = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt });
      dst.dispatchEvent(ov);
      const dr = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt });
      dst.dispatchEvent(dr);
      src.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
      return { overDefaultPrevented: ov.defaultPrevented, dropEffect: dt.dropEffect, dropDefaultPrevented: dr.defaultPrevented };
    });
    assert.equal(synthResult.overDefaultPrevented, true, 'dragover of internal note row over note textarea must be prevented');
    assert.equal(synthResult.dropEffect, 'none', 'dragover dropEffect over editable must be none');
    assert.equal(synthResult.dropDefaultPrevented, true, 'drop of internal note row onto note textarea must be prevented');

    await page.waitForTimeout(500);
    assert.equal(await editBox.inputValue(), beforeBody, 'note paragraph textarea must remain unchanged');
    assert.equal(await titleBox.inputValue(), beforeTitle, 'note title textarea must remain unchanged');
    assert.equal(await page.evaluate(() => Boolean(document.querySelector('#rail-here .nt-col.is-dragging-tree'))), false, 'drag state must clean up');
    assertTreeEqual(beforeNotes, await snapshotTree(notesDir), 'notes folder after drags into note');
    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('chapter reorder, note filing, moving own selected text, and external drops still work', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    // 1. Reorder chapters in Studio left bar.
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#studio/salt-clock/01`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.AX?.state?.page?.view));
    const chRows = page.locator('#rail-here .pp-row.chapter');
    await chRows.nth(1).waitFor({ state: 'visible', timeout: 10000 });
    const row1 = await chRows.nth(0).boundingBox();
    const row2 = await chRows.nth(1).boundingBox();
    await mouseDrag(
      page,
      { x: Math.round(row2.x + 50), y: Math.round(row2.y + row2.height / 2) },
      { x: Math.round(row1.x + 50), y: Math.round(row1.y + 4) },
    );
    await page.waitForFunction(() => {
      const names = [...document.querySelectorAll('#rail-here .pp-row.chapter .pp-t')].map((x) => x.firstChild.data);
      return names[0] === 'The Lighthouse' && names[1] === 'The Harbour';
    }, null, { timeout: 6000 });

    // 2. Move own selected text inside Studio (.cm-content) via dragstart + drop on the same editor.
    const movedText = await page.evaluate(() => {
      const v = window.AX.state.page.view;
      const doc = v.state.doc.toString();
      const start = doc.indexOf('salt');
      const end = start + 'salt'.length;
      v.dispatch({ selection: { anchor: start, head: end } });
      v.focus();
      const sel = window.getSelection();
      const domPos = v.domAtPos(start);
      const domEnd = v.domAtPos(end);
      const range = document.createRange();
      range.setStart(domPos.node, domPos.offset);
      range.setEnd(domEnd.node, domEnd.offset);
      sel.removeAllRanges();
      sel.addRange(range);

      const dt = new DataTransfer();
      const ds = new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt });
      v.contentDOM.dispatchEvent(ds);
      const targetPos = doc.indexOf('pier.') + 'pier'.length;
      const coords = v.coordsAtPos(targetPos);
      const ov = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: coords.left, clientY: coords.top + 4 });
      v.contentDOM.dispatchEvent(ov);
      const dr = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: coords.left, clientY: coords.top + 4 });
      v.contentDOM.dispatchEvent(dr);
      v.contentDOM.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
      return {
        dragPrevented: ds.defaultPrevented,
        overPrevented: ov.defaultPrevented,
        afterLine: v.state.doc.toString().split('\n').find((l) => l.includes('pier')),
      };
    });
    assert.equal(movedText.dragPrevented, false, 'own selected text dragstart must not be prevented');
    assert.equal(movedText.overPrevented, false, 'own selected text dragover inside same editor must not be prevented');
    assert.ok(movedText.afterLine?.includes('piersalt'), `expected moved word "salt" at drop point near "pier": ${movedText.afterLine}`);

    // 3. External drop (URL/text from outside the app — no internal dragstart) into Studio still inserts text.
    const externalInserted = await page.evaluate(() => {
      const v = window.AX.state.page.view;
      const doc = v.state.doc.toString();
      const pos = doc.indexOf('fog.') + 'fog.'.length;
      const coords = v.coordsAtPos(pos);
      const dt = new DataTransfer();
      dt.setData('text/plain', ' https://example.org/lantern');
      dt.setData('text/uri-list', 'https://example.org/lantern');
      v.contentDOM.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: coords.left, clientY: coords.top + 4 }));
      return v.state.doc.toString().includes('https://example.org/lantern');
    });
    assert.equal(externalInserted, true, 'external URL drop into Studio must still work');

    // 4. Dragging a note into a folder in the Notes left bar still files it on disk.
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#human-memory/n/Loose.md`, { waitUntil: 'domcontentloaded' });
    await page.locator('#rail-here .nc-tree a.nc-note[data-id="Sibling.md"]').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('#rail-here .nc-tree .nc-row[data-branch="Harbour"]').waitFor({ state: 'visible', timeout: 10000 });
    await page.evaluate(() => {
      const noteRow = document.querySelector('#rail-here .nc-tree a.nc-note[data-id="Sibling.md"]');
      const folderRow = document.querySelector('#rail-here .nc-tree .nc-row[data-branch="Harbour"]');
      const dt = new DataTransfer();
      noteRow.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      folderRow.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      folderRow.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      noteRow.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
    });
    const deadline = Date.now() + 8000;
    let moved = false;
    while (Date.now() < deadline) {
      try {
        await fs.access(path.join(notesDir, 'Harbour', 'Sibling.md'));
        moved = true;
        break;
      } catch {
        await page.waitForTimeout(100);
      }
    }
    assert.equal(moved, true, 'dragging a note onto a folder in the bar must still move it on disk');
    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });
} finally {
  await browser.close().catch(() => {});
  await srv.stop().catch(() => {});
}
process.exit(runner.finish() ? 1 : 0);

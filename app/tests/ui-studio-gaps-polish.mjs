// UI tests for Studio polish gaps: Undo-in-foot focus, Contents Tab/listbox ARIA,
// Beside Notes New-note & folderless book drawer, Studio Home drag reorder,
// Folder Home wikilinks & empty Agent rules, Beside footnotes/notes keyboard & click,
// and Ctrl+O / Daybook backlinks staying beside in Studio.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const srv = await startRealServer();
const jsonHeaders = { ...srv.headers, 'Content-Type': 'application/json' };
async function api(method, url, body) {
  const res = await fetch(srv.baseUrl + url, {
    method,
    headers: jsonHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

// Seed manuscript with 3 chapters (ch 2 has a footnote and inline note) and NO connected Notes folder.
const { json: msRes } = await api('POST', '/api/manuscripts', { title: 'Salt Ledger', kind: 'novel' });
const msId = msRes.manuscript.id;
const d0 = (await api('GET', `/api/manuscripts/${msId}/draft`)).json;
const baseRevs = Object.fromEntries(Object.entries(d0.texts || {}).map(([k, v]) => [k, v.rev]));
await api('PUT', `/api/manuscripts/${msId}/draft`, {
  base: baseRevs,
  orderRev: d0.orderRev,
  order: [
    { n: 1, title: 'Harbour' },
    { n: 2, title: 'Lantern' },
    { n: 3, title: 'Pier' },
  ],
  texts: {
    '01': 'Morning mist across the quiet quay.',
    '02': 'The glass held steady[^1] through the fog<!-- check oil level -->.\n\n[^1]: Cleaned every winter.',
    '03': 'Boats came back before dark.',
  },
});

// Seed one source so Sources panel Undo can be exercised.
const srcRes = await api('POST', '/api/scholar/sources', { type: 'book', title: 'Tide Almanac', author: 'A. Holm', year: '1952' });
assert.ok(srcRes.status >= 200 && srcRes.status < 300, `seed source failed: ${srcRes.status} ${JSON.stringify(srcRes.json)}`);

// Seed Notes: Harbour folder (for folder-home wikilink & empty rules), plus an unrelated note mentioning "lantern" only in its body,
// plus a canvas file, plus a Daybook entry linking to Harbour/Tide.md.
const notesDir = path.join(srv.archiveDir, 'memory', 'notes');
await fs.mkdir(path.join(notesDir, 'Harbour'), { recursive: true });
await fs.writeFile(path.join(notesDir, 'Harbour', 'Quay.md'), 'See [[Tide]] for high water.\n', 'utf8');
await fs.writeFile(path.join(notesDir, 'Harbour', 'Tide.md'), 'High tide at six.\n', 'utf8');
await fs.writeFile(path.join(notesDir, 'Weather.md'), 'The lantern burned all night.\n', 'utf8');
await fs.writeFile(path.join(notesDir, 'Board.canvas'), JSON.stringify({ nodes: [], edges: [] }), 'utf8');
await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

// Add a daybook entry referencing [[Tide]] so Tide.md has a Daybook backlink.
const dayRes = await api('POST', '/api/memory', { date: '2026-12-20', title: '20 December 2026', body: 'Checked [[Tide]] before dusk.' });
assert.ok(dayRes.status >= 200 && dayRes.status < 300, `seed daybook failed: ${dayRes.status} ${JSON.stringify(dayRes.json)}`);

const browser = await launchBrowser();

try {
  await runner.check('Undo in foot keeps focus in the text when a panel is open, and Contents Tab + listbox stay clean', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#studio/${msId}/01`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.AX?.state?.page?.view));

    // 1. Open Sources (Alt+S), remove a source, click into .cm-content, click Undo in foot -> focus stays in .cm-content.
    await page.keyboard.press('Alt+s');
    const srcRow = page.locator('.src-panel .src').first();
    await srcRow.waitFor({ state: 'visible', timeout: 8000 });
    await srcRow.click();
    const rmBtn = page.locator('.src-panel button:has-text("Remove")').first();
    await rmBtn.waitFor({ state: 'visible', timeout: 5000 });
    await rmBtn.click();
    const undoBtn = page.locator('.read-status button:has-text("Undo")');
    await undoBtn.waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('.writing-page .cm-content').click();
    await page.waitForFunction(() => document.activeElement?.closest('.cm-content'));
    await undoBtn.click();
    await page.waitForFunction(() => !document.querySelector('.read-status button'));
    const stayedInText = await page.evaluate(() => Boolean(document.activeElement?.closest('.cm-content')));
    assert.equal(stayedInText, true, 'Undo in foot must keep focus with the text, not move it back to Sources');
    await page.keyboard.press('Escape');

    // 2. Contents: ArrowDown -> Tab reaches chosen row's Edit; #desk-list[role="grid"] holds only [role="row"] (or aria-hidden) children, and Edit buttons sit in [role="gridcell"] (never inside [role="option"]).
    const deskList = page.locator('#desk-list');
    if (!(await deskList.isVisible().catch(() => false))) await page.keyboard.press('Alt+c');
    await deskList.waitFor({ state: 'visible', timeout: 8000 });
    await deskList.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Tab');
    const onEdit = await page.evaluate(() => Boolean(document.activeElement?.matches('.pp-row[aria-selected=true] .pp-more')));
    assert.equal(onEdit, true, 'Tab from chosen row in Contents must reach its Edit button');
    await page.keyboard.press('Enter');
    await page.locator('.pp-toc .pp-card.pp-edit:not([hidden])').waitFor({ state: 'visible', timeout: 5000 });
    const ariaAudit = await page.evaluate(() => {
      const lb = document.getElementById('desk-list');
      const role = lb.getAttribute('role');
      const badChildren = [...lb.children]
        .filter((el) => el.getAttribute('role') !== 'row' && el.getAttribute('aria-hidden') !== 'true')
        .map((el) => el.className);
      const editInOption = [...lb.querySelectorAll('.pp-more')].filter((b) => b.closest('[role="option"]')).length;
      const editOutsideCell = [...lb.querySelectorAll('.pp-more')].filter((b) => !b.closest('[role="gridcell"]')).length;
      const badRowKids = [...lb.querySelectorAll('.pp-row')].flatMap((row) =>
        [...row.children]
          .filter((el) => el.getAttribute('role') !== 'gridcell' && el.getAttribute('aria-hidden') !== 'true')
          .map((el) => el.className)
      );
      return { role, badChildren, editInOption, editOutsideCell, badRowKids };
    });
    assert.equal(ariaAudit.role, 'grid', '#desk-list must use role=grid');
    assert.deepEqual(ariaAudit.badChildren, [], '#desk-list[role=grid] must contain only role=row rows');
    assert.equal(ariaAudit.editInOption, 0, 'Edit buttons must never be nested inside role=option');
    assert.equal(ariaAudit.editOutsideCell, 0, 'Edit buttons must sit inside role=gridcell');
    assert.deepEqual(ariaAudit.badRowKids, [], 'every accessible child of a Contents row must be a gridcell');
    // Verify edit card stands directly under the edited row (chapter 2) and disappears when switching to Notes tab.
    const editGeom = await page.evaluate(() => {
      const r2 = document.querySelector('#desk-list .pp-row[aria-selected=true]')?.getBoundingClientRect();
      const r3 = document.querySelector('#desk-list .pp-row[aria-selected=true]')?.nextElementSibling?.getBoundingClientRect();
      const card = document.querySelector('.pp-toc .pp-card.pp-edit')?.getBoundingClientRect();
      return { r2, r3, card };
    });
    assert.ok(editGeom.card && editGeom.r2 && Math.abs(editGeom.card.top - editGeom.r2.bottom) <= 3, `edit card should sit directly under its row: ${JSON.stringify(editGeom)}`);
    if (editGeom.r3 && editGeom.r3.height > 0) {
      assert.ok(editGeom.card.bottom <= editGeom.r3.top + 3, `edit card should not overlap the next row: ${JSON.stringify(editGeom)}`);
    }
    await page.locator('.pp-toc .pp-tab', { hasText: 'Notes' }).click();
    const cardVisibleOnNotes = await page.locator('.pp-toc .pp-card.pp-edit').isVisible();
    assert.equal(cardVisibleOnNotes, false, 'chapter edit card must hide when switching to the Notes tab');
    await page.locator('.pp-toc .pp-tab', { hasText: 'Chapters' }).click();

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('nested guessed book folder keeps existing notes on New note, and reserved/dot titles still create notes cleanly', async () => {
    const { json: longRes } = await api('POST', '/api/manuscripts', { title: 'The Long Book', kind: 'novel' });
    const longId = longRes.manuscript.id;
    const dl = (await api('GET', `/api/manuscripts/${longId}/draft`)).json;
    const lRevs = Object.fromEntries(Object.entries(dl.texts || {}).map(([k, v]) => [k, v.rev]));
    await api('PUT', `/api/manuscripts/${longId}/draft`, {
      base: lRevs,
      orderRev: dl.orderRev,
      order: [{ n: 1, title: 'Opening' }],
      texts: { '01': 'The long book begins at the quay.' },
    });
    await fs.mkdir(path.join(notesDir, 'Writing', 'The Long Book'), { recursive: true });
    for (const name of ['Characters', 'Places', 'Timeline']) {
      await fs.writeFile(path.join(notesDir, 'Writing', 'The Long Book', `${name}.md`), `${name} notes.\n`, 'utf8');
    }
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#studio/${longId}/01`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.AX?.state?.page?.view));

    // Confirm all three existing notes appear in Contents -> Notes.
    const notesTab = page.locator('.pp-toc .pp-tab', { hasText: 'Notes' });
    if (!(await notesTab.isVisible().catch(() => false))) await page.keyboard.press('Alt+c');
    await notesTab.waitFor({ state: 'visible', timeout: 8000 });
    await notesTab.click();
    for (const name of ['Characters', 'Places', 'Timeline']) {
      await page.locator('.pp-toc .pp-note-row', { hasText: name }).waitFor({ state: 'visible', timeout: 8000 });
    }

    // Open Beside -> Notes, type "Lamp keeper", choose New note.
    await page.keyboard.press('Alt+b');
    const besideFind = page.locator('.desk-beside .pp-find');
    await besideFind.waitFor({ state: 'visible', timeout: 8000 });
    await besideFind.fill('Lamp keeper');
    const newOpt = page.locator('.desk-beside .beside-book', { hasText: 'New note' });
    await newOpt.waitFor({ state: 'visible', timeout: 8000 });
    await newOpt.click();
    await page.locator('.desk-beside .sheet textarea.md-edit, .desk-beside .sheet .md-block').first().waitFor({ state: 'visible', timeout: 8000 });
    await page.keyboard.type('Keeps the outer lamp.');

    // Wait for Lamp keeper.md to land inside Writing/The Long Book/ (and NEVER a new top-level The Long Book/).
    let landed = false;
    for (let i = 0; i < 60 && !landed; i++) {
      try { await fs.access(path.join(notesDir, 'Writing', 'The Long Book', 'Lamp keeper.md')); landed = true; } catch { await page.waitForTimeout(100); }
    }
    assert.equal(landed, true, 'Lamp keeper.md must be saved inside existing nested Writing/The Long Book/');
    let topLevelExists = false;
    try { await fs.access(path.join(notesDir, 'The Long Book')); topLevelExists = true; } catch {}
    assert.equal(topLevelExists, false, 'must never create a shadowing top-level The Long Book folder');

    // Reload and confirm all four notes remain listed in Contents -> Notes.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.AX?.state?.page?.view));
    if (!(await notesTab.isVisible().catch(() => false))) await page.keyboard.press('Alt+c');
    await notesTab.waitFor({ state: 'visible', timeout: 8000 });
    await notesTab.click();
    for (const name of ['Characters', 'Places', 'Timeline', 'Lamp keeper']) {
      await page.locator('.pp-toc .pp-note-row', { hasText: name }).waitFor({ state: 'visible', timeout: 8000 });
    }

    // Reserved Windows title ("CON"), trailing-dot title ("End..."), and punctuation titles ("Dune: Messiah", "Who?").
    const { json: conRes } = await api('POST', '/api/manuscripts', { title: 'CON', kind: 'novel' });
    const conNote = await api('POST', '/api/notes/file', { title: 'Con Note', content: 'Safe.', project: conRes.manuscript.id });
    assert.equal(conNote.status, 201, `CON book should still create notes: ${JSON.stringify(conNote.json)}`);
    const { json: dotRes } = await api('POST', '/api/manuscripts', { title: 'End...', kind: 'novel' });
    const dotNote = await api('POST', '/api/notes/file', { title: 'Dot Note', content: 'Safe.', project: dotRes.manuscript.id });
    assert.equal(dotNote.status, 201, `End... book should still create notes: ${JSON.stringify(dotNote.json)}`);
    assert.equal(dotNote.json.note.path, 'End/Dot Note.md', 'trailing dots stripped from new folder name');

    for (const [bookTitle, expectedFolder, noteTitle] of [
      ['Dune: Messiah', 'Dune Messiah', 'Arrakis'],
      ['Who?', 'Who', 'Question'],
    ]) {
      const { json: bRes } = await api('POST', '/api/manuscripts', { title: bookTitle, kind: 'novel' });
      const bId = bRes.manuscript.id;
      const nRes = await api('POST', '/api/notes/file', { title: noteTitle, content: 'Notes.', project: bId });
      assert.equal(nRes.status, 201, `${bookTitle} creates note`);
      assert.equal(nRes.json.note.path, `${expectedFolder}/${noteTitle}.md`, `${bookTitle} files into cleaned folder`);
      const studioRes = await api('POST', '/api/studio/notes', { id: bId, find: true });
      assert.equal(studioRes.status, 200);
      assert.ok(
        (studioRes.json.notes || []).some((n) => n.path === `${expectedFolder}/${noteTitle}.md`),
        `${bookTitle} drawer must find notes in cleaned folder ${expectedFolder}: ${JSON.stringify(studioRes.json)}`,
      );
    }

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('chapter edit card stays in sight directly under its row across 760, 720, 700, 650, and 600 heights for first, middle, and last chapter', async () => {
    const { json: res24 } = await api('POST', '/api/manuscripts', { title: 'Twenty-Four Chapters', kind: 'novel' });
    const id24 = res24.manuscript.id;
    const d24 = (await api('GET', `/api/manuscripts/${id24}/draft`)).json;
    const revs24 = Object.fromEntries(Object.entries(d24.texts || {}).map(([k, v]) => [k, v.rev]));
    const order24 = Array.from({ length: 24 }, (_, i) => ({ n: i + 1, title: `Chapter ${i + 1}` }));
    const texts24 = Object.fromEntries(order24.map((c) => [String(c.n).padStart(2, '0'), `Body of ${c.title}.`]));
    await api('PUT', `/api/manuscripts/${id24}/draft`, { base: revs24, orderRev: d24.orderRev, order: order24, texts: texts24 });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 760 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#studio/${id24}/02`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.AX?.state?.page?.view));

    for (const h of [760, 720, 700, 650, 600]) {
      await page.setViewportSize({ width: 1280, height: h });
      await page.waitForTimeout(80);
      for (const chIdx of [0, 1, 11, 23]) {
        const list = page.locator('#desk-list');
        if (!(await list.isVisible().catch(() => false))) await page.keyboard.press('Alt+c');
        await list.waitFor({ state: 'visible', timeout: 5000 });
        const row = page.locator('#desk-list .pp-row.chapter').nth(chIdx);
        await row.scrollIntoViewIfNeeded();
        await row.click();
        await page.keyboard.press('F2');
        await page.locator('.pp-toc .pp-card.pp-edit:not([hidden]) .pp-name').waitFor({ state: 'visible', timeout: 5000 });
        const g = await page.evaluate((idx) => {
          const toc = document.querySelector('.pp-toc');
          const slot = document.querySelector('.pp-card-slot');
          const clip = (slot && !slot.classList.contains('in-scroll') ? slot : toc).getBoundingClientRect();
          const r = document.querySelectorAll('#desk-list .pp-row.chapter')[idx].getBoundingClientRect();
          const card = document.querySelector('.pp-toc .pp-card.pp-edit').getBoundingClientRect();
          const name = document.querySelector('.pp-toc .pp-card.pp-edit .pp-name').getBoundingClientRect();
          const focused = document.activeElement?.matches('.pp-toc .pp-card.pp-edit .pp-name');
          return { clip, r, card, name, focused };
        }, chIdx);
        assert.equal(g.focused, true, `h=${h} ch=${chIdx + 1}: name field should be focused`);
        assert.ok(Math.abs(g.card.top - g.r.bottom) <= 4, `h=${h} ch=${chIdx + 1}: card must sit under its row: card.top=${g.card.top} row.bottom=${g.r.bottom}`);
        assert.ok(g.name.top >= g.clip.top - 2 && g.name.bottom <= g.clip.bottom + 2, `h=${h} ch=${chIdx + 1}: name input must be visible inside clip: name=${JSON.stringify(g.name)} clip=${JSON.stringify(g.clip)}`);
        await page.keyboard.press('Escape');
      }
    }
    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('very low window opens Contents centered on the active chapter', async () => {
    const { json: manyRes } = await api('POST', '/api/manuscripts', { title: 'Twenty Chapters', kind: 'novel' });
    const manyId = manyRes.manuscript.id;
    const dm = (await api('GET', `/api/manuscripts/${manyId}/draft`)).json;
    const revs = Object.fromEntries(Object.entries(dm.texts || {}).map(([k, v]) => [k, v.rev]));
    const order = Array.from({ length: 20 }, (_, i) => ({ n: i + 1, title: `Chapter ${i + 1}` }));
    const texts = Object.fromEntries(order.map((c) => [String(c.n).padStart(2, '0'), `Text of ${c.title}.`]));
    await api('PUT', `/api/manuscripts/${manyId}/draft`, { base: revs, orderRev: dm.orderRev, order, texts });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 320 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#studio/${manyId}/15`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.AX?.state?.page?.view));
    const listVis = await page.locator('#desk-list').isVisible().catch(() => false);
    if (!listVis) await page.keyboard.press('Alt+c');
    await page.locator('#desk-list .pp-row[aria-selected=true]').waitFor({ state: 'visible', timeout: 8000 });
    await page.waitForFunction(() => {
      const toc = document.querySelector('.pp-toc');
      const row = document.querySelector('#desk-list .pp-row[aria-selected=true]');
      if (!toc || !row) return false;
      const tr = toc.getBoundingClientRect(), rr = row.getBoundingClientRect();
      return rr.height > 0 && rr.top >= tr.top - 2 && rr.bottom <= tr.bottom + 2;
    }, null, { timeout: 6000 });
    await ctx.close();
  });

  await runner.check('Beside Notes shows New note on body-only match and files new notes into the book drawer without a folder yet', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#studio/${msId}/01`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.AX?.state?.page?.view));

    // Open Beside (Alt+B), type "lantern" (present only in Weather.md body, no note titled "lantern").
    await page.keyboard.press('Alt+b');
    const besideFind = page.locator('.desk-beside .pp-find');
    await besideFind.waitFor({ state: 'visible', timeout: 8000 });
    await besideFind.fill('lantern');
    await page.locator('.desk-beside .beside-book', { hasText: 'Weather' }).waitFor({ state: 'visible', timeout: 8000 });
    const newNoteOpt = page.locator('.desk-beside .beside-book', { hasText: 'New note' });
    await newNoteOpt.waitFor({ state: 'visible', timeout: 5000 });

    // Create a new note for this folderless book ("Salt Ledger") from Beside -> must appear in the book's Notes drawer!
    await newNoteOpt.click();
    const bodyArea = page.locator('.desk-beside .sheet textarea.md-edit, .desk-beside .sheet .md-block').first();
    await bodyArea.waitFor({ state: 'visible', timeout: 8000 });
    await page.keyboard.type('First note for Salt Ledger.');
    await page.waitForTimeout(900);

    // Close Beside if rail folded, or open Contents, then switch to Notes tab -> "lantern" must appear under Salt Ledger!
    await page.keyboard.press('Alt+b');
    const notesTab = page.locator('.pp-toc .pp-tab', { hasText: 'Notes' }).first();
    if (!(await notesTab.isVisible().catch(() => false))) await page.keyboard.press('Alt+c');
    await notesTab.waitFor({ state: 'visible', timeout: 8000 });
    await notesTab.click();
    await page.locator('.pp-toc .pp-note-row', { hasText: 'lantern' }).waitFor({ state: 'visible', timeout: 10000 });

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('Studio Home drag moves chapter 1 past 2, drops on the trailing add slot, and stays quiet on no-op', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#studio/${msId}/home`, { waitUntil: 'domcontentloaded' });
    await page.locator('.tb-slot[data-n="2"]').waitFor({ state: 'visible', timeout: 10000 });

    const orderNow = async () => (await api('GET', `/api/manuscripts/${msId}/draft`)).json.manuscript.chapters.map((c) => c.n);
    assert.deepEqual(await orderNow(), [1, 2, 3]);

    // Drag chapter 1 onto chapter 2 -> shows .is-drop-after and moves 1 after 2 ([2, 1, 3]).
    const sawAfterClass = await page.evaluate(() => {
      const s1 = document.querySelector('.tb-slot[data-n="1"]') || document.querySelector('.tb-open-sheet');
      const s2 = document.querySelector('.tb-slot[data-n="2"]');
      const dt = new DataTransfer();
      s1.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      const r2 = s2.getBoundingClientRect();
      s2.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r2.left + r2.width / 2, clientY: r2.top + r2.height / 2 }));
      const hadAfter = s2.classList.contains('is-drop-after');
      s2.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r2.left + r2.width / 2, clientY: r2.top + r2.height / 2 }));
      s1.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
      return hadAfter;
    });
    assert.equal(sawAfterClass, true, 'dragging chapter 1 onto 2 should mark .is-drop-after');
    for (let i = 0; i < 60 && (await orderNow()).join(',') !== '2,1,3'; i++) await page.waitForTimeout(100);
    assert.deepEqual(await orderNow(), [2, 1, 3], 'chapter 1 moved after chapter 2');

    // Drag chapter 2 onto trailing .tb-slot.form-add -> moves 2 to the end ([1, 3, 2]).
    await page.evaluate(() => {
      const s2 = document.querySelector('.tb-slot[data-n="2"]') || document.querySelector('.tb-open-sheet');
      const add = document.querySelector('.tb-slot.form-add');
      const dt = new DataTransfer();
      s2.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      add.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      add.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      s2.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
    });
    for (let i = 0; i < 60 && (await orderNow()).join(',') !== '1,3,2'; i++) await page.waitForTimeout(100);
    assert.deepEqual(await orderNow(), [1, 3, 2], 'chapter 2 moved to the end on trailing add slot');
    // Wait for the second drag's status update to settle before clearing it for the no-op drop check.
    await page.waitForFunction(() => /moved/i.test(document.querySelector('.tb-status, .sh-status')?.textContent || ''), null, { timeout: 5000 });
    await page.waitForTimeout(150);

    // Clear status then drop chapter 2 (already last) onto trailing add slot -> must NOT say "Moved".
    await page.evaluate(() => {
      const st = document.querySelector('.tb-status, .sh-status');
      if (st) st.textContent = '';
      const s2 = document.querySelector('.tb-slot[data-n="2"]') || document.querySelector('.tb-open-sheet');
      const add = document.querySelector('.tb-slot.form-add');
      const dt = new DataTransfer();
      s2.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      add.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      add.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      s2.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
    });
    await page.waitForTimeout(300);
    const statusText = await page.evaluate(() => document.querySelector('.tb-status, .sh-status')?.textContent || '');
    assert.ok(!/moved/i.test(statusText), `no-op drop must not say Moved: "${statusText}"`);

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('Folder Home offers Agent rules with 0 rules and opens [[links]]; Beside footnotes & notes open by keyboard and click', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    // 1. Folder Home: Agent rules visible even with 0 rules; clicking [[Tide]] inside expanded Quay opens Tide.
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#studio/folder/Harbour`, { waitUntil: 'domcontentloaded' });
    const rulesBtn = page.locator('.sh-folder-pane .project-rules button', { hasText: 'Agent rules' });
    await rulesBtn.waitFor({ state: 'visible', timeout: 10000 });
    await rulesBtn.click();
    await page.waitForFunction(() => document.querySelector('.sh-folder-pane .project-rules button')?.getAttribute('aria-expanded') === 'true');

    // Open Harbour group if folded, expand Quay, click [[Tide]].
    const quayBtn = page.locator('.sh-folder-pane button', { hasText: 'Quay' }).first();
    if (!(await quayBtn.isVisible().catch(() => false))) {
      await page.locator('.sh-folder-pane .sh-folder-line').first().click();
    }
    await quayBtn.waitFor({ state: 'visible', timeout: 5000 });
    await quayBtn.click();
    const wikiLink = page.locator('.sh-note-full .sh-wikilink', { hasText: 'Tide' }).first();
    await wikiLink.waitFor({ state: 'visible', timeout: 5000 });
    await wikiLink.click();
    await page.waitForFunction(() => location.hash.includes('Harbour/Tide.md') || location.hash.includes('Harbour%2FTide.md'), null, { timeout: 8000 });

    // 2. Beside chapter footnotes & inline notes reachable by keyboard focus and click.
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#studio/${msId}/01`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.AX?.state?.page?.view));
    await page.keyboard.press('Alt+b');
    await page.locator('.desk-beside:not([hidden])').waitFor({ state: 'visible', timeout: 8000 });
    const chaptersBtn = page.locator('.desk-beside .beside-kinds button', { hasText: 'Chapters' });
    if (!(await chaptersBtn.isVisible().catch(() => false))) {
      await page.locator('.desk-beside .beside-name').click();
    }
    await chaptersBtn.waitFor({ state: 'visible', timeout: 8000 });
    await chaptersBtn.click();
    await page.locator('.desk-beside .beside-book', { hasText: 'Lantern' }).click();
    const refEl = page.locator('.writing-page.second .ed-ref').first();
    const markEl = page.locator('.writing-page.second .ed-mark').first();
    await refEl.waitFor({ state: 'visible', timeout: 8000 });
    await markEl.waitFor({ state: 'visible', timeout: 8000 });

    // Keyboard focus shows footnote tip; Escape dismisses; click shows inline note tip.
    await refEl.focus();
    const tip = page.locator('.writing-page.second .second-tip');
    await tip.waitFor({ state: 'visible', timeout: 5000 });
    assert.ok((await tip.textContent()).includes('Cleaned every winter.'), 'keyboard focus reveals footnote text');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.writing-page.second .second-tip')?.hidden === true);
    await markEl.click();
    await tip.waitFor({ state: 'visible', timeout: 5000 });
    assert.ok((await tip.textContent()).includes('check oil level'), 'click reveals inline note text');

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('Ctrl+O new note, .canvas, and Daybook backlink in Studio open beside without leaving the draft', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#studio/${msId}/01`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.AX?.state?.page?.view));

    // 1. Ctrl+O -> type new title + Shift+Enter -> opens beside, stays in Studio!
    await page.keyboard.press('Control+o');
    const finderInput = page.locator('#finder input').first();
    await finderInput.waitFor({ state: 'visible', timeout: 8000 });
    await finderInput.fill('Studio Beside Brand New');
    await page.keyboard.press('Shift+Enter');
    await page.locator('.desk-beside:not([hidden])').waitFor({ state: 'visible', timeout: 8000 });
    assert.ok(await page.evaluate(() => location.hash.startsWith('#studio/')), 'Ctrl+O Shift+Enter must stay in Studio');

    // 2. Ctrl+O -> open Board.canvas -> opens beside, stays in Studio!
    await page.keyboard.press('Control+o');
    await finderInput.waitFor({ state: 'visible', timeout: 8000 });
    await finderInput.fill('Board');
    const boardHit = page.locator('#finder .fi-hit', { hasText: 'Board' }).first();
    await boardHit.waitFor({ state: 'visible', timeout: 8000 });
    await boardHit.click();
    await page.waitForTimeout(300);
    assert.ok(await page.evaluate(() => location.hash.startsWith('#studio/')), 'Ctrl+O opening a .canvas must stay in Studio');

    // 3. Open Harbour/Tide.md beside -> click its Daybook backlink -> stays in Studio and shows day text beside!
    await page.evaluate(() => window.AX.state.place.desk.showNote('Harbour/Tide.md'));
    const dayLink = page.locator('.desk-beside .ns-backlinks a.ns-bl', { hasText: '2026' }).first();
    await dayLink.waitFor({ state: 'visible', timeout: 10000 });
    await dayLink.click();
    await page.locator('.desk-beside .sheet', { hasText: 'Checked' }).waitFor({ state: 'visible', timeout: 8000 });
    assert.ok(await page.evaluate(() => location.hash.startsWith('#studio/')), 'Daybook backlink inside Beside must stay in Studio');

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('Word comments: multi-paragraph breaks, Selvedge dock reply positioning, curly quotes, anchor cleanup, and scrolled highlight', async () => {
    const { json: wcRes } = await api('POST', '/api/manuscripts', { title: 'Word Notes Check', kind: 'novel' });
    const wcId = wcRes.manuscript.id;
    const dl = (await api('GET', `/api/manuscripts/${wcId}/draft`)).json;
    const wcRevs = Object.fromEntries(Object.entries(dl.texts || {}).map(([k, v]) => [k, v.rev]));
    const filler = Array.from({ length: 42 }, (_, i) => `Paragraph ${i + 1} of the long annotated passage along the grey winter shore with lanterns lit.`).join('\n\n');
    const ch1 = [
      'The <!-- ax-word-start 0 -->grey sea<!-- Word · An Editor · 2021-05-17 — First line. ↵ Second line. --><!-- ax-word-end 0 2021-05-17T14:39:00Z An%20Editor --><!-- Word · Another · 2021-05-17 — Reply note. --><!-- ax-word-end 1 2021-05-17T14:45:00Z Another reply=0 --> was still.',
      '<!-- ax-word-start 2 -->' + filler + '<!-- Word · Long Reader · 2021-05-17 — Long span note. --><!-- ax-word-end 2 2021-05-17T15:00:00Z Long%20Reader -->',
    ].join('\n\n');
    await api('PUT', `/api/manuscripts/${wcId}/draft`, {
      base: wcRevs,
      orderRev: dl.orderRev,
      order: [{ n: 1, title: 'Shore' }],
      texts: { '01': ch1 },
    });

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=selvedge&light=day#studio/${wcId}/01`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.AX?.state?.page?.view));
    await page.evaluate(() => document.fonts.ready);

    // 1. Multi-paragraph Word comment renders on two lines in the margin.
    await page.locator('.writing-page .note.word-note .nt').first().waitFor({ state: 'visible', timeout: 8000 });
    const multiLine = await page.evaluate(() => {
      const nt = document.querySelector('.writing-page .note.word-note .nt');
      const cs = getComputedStyle(nt);
      const lh = parseFloat(cs.lineHeight) || 18;
      return { ws: cs.whiteSpace, h: nt.getBoundingClientRect().height, lh, text: nt.textContent };
    });
    assert.equal(multiLine.ws, 'pre-wrap', 'signed Word comment must preserve paragraph breaks');
    assert.ok(multiLine.h >= multiLine.lh * 1.6, `multi-paragraph Word comment must wrap onto two lines: ${JSON.stringify(multiLine)}`);

    // 2. Long ranged Word comment keeps .ed-commented after scrolling past ax-word-start.
    await page.evaluate(() => {
      const sc = document.querySelector('.writing-page .cm-scroller');
      sc.scrollTop = sc.scrollHeight;
    });
    await page.waitForFunction(() => {
      const lines = [...document.querySelectorAll('.writing-page .cm-line')];
      return lines.some((l) => l.textContent.includes('Paragraph 42')) && !lines.some((l) => l.textContent.includes('Paragraph 1 '));
    });
    const hasLongTint = await page.evaluate(() => {
      const v = window.AX.state.page.view;
      const line = [...document.querySelectorAll('.writing-page .cm-line')].find((l) => l.textContent.includes('Paragraph 42'));
      return {
        ok: Boolean(line?.querySelector('.ed-commented')),
        vr: v.visibleRanges,
        vp: v.viewport,
        count: document.querySelectorAll('.writing-page .ed-commented').length,
        html: line?.innerHTML?.slice(0, 260) ?? null,
      };
    });
    assert.equal(hasLongTint.ok, true, `long ranged Word comment must keep .ed-commented highlight after its start scrolls above viewport: ${JSON.stringify(hasLongTint)}`);

    // Scroll back to top for curly quote + anchor cleanup + narrow dock checks.
    await page.evaluate(() => {
      const sc = document.querySelector('.writing-page .cm-scroller');
      sc.scrollTop = 0;
    });
    await page.waitForFunction(() => [...document.querySelectorAll('.writing-page .cm-line')].some((l) => l.textContent.includes('grey sea')));

    // 3. Typing " right after <!-- ax-word-start 0 --> produces opening curly quote “ (not ”),
    // and typing " or 's right after a commented passage or two notes on one line produces closing curly quotes (” and ’s).
    await page.evaluate(() => {
      const view = window.AX.state.page.view;
      const doc = view.state.doc.toString();
      const pos = doc.indexOf('grey sea');
      view.dispatch({ selection: { anchor: pos } });
      view.focus();
    });
    await page.keyboard.type('"');
    const afterQuote = await page.evaluate(() => window.AX.state.page.view.state.doc.toString());
    assert.ok(afterQuote.includes('<!-- ax-word-start 0 -->\u201Cgrey sea'), `quote after ax-word-start must be opening curly quote: ${afterQuote.slice(0, 120)}`);
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');

    await page.evaluate(() => {
      const view = window.AX.state.page.view;
      const doc = view.state.doc.toString();
      const pos = doc.indexOf(' was still.');
      view.dispatch({ selection: { anchor: pos } });
      view.focus();
    });
    await page.keyboard.type('"');
    const afterCloseQuote = await page.evaluate(() => window.AX.state.page.view.state.doc.toString());
    assert.ok(afterCloseQuote.includes('reply=0 -->\u201D was still.'), `quote after commented passage must be closing curly quote: ${afterCloseQuote.slice(0, 320)}`);
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');

    await page.keyboard.type("'s");
    const afterApos = await page.evaluate(() => window.AX.state.page.view.state.doc.toString());
    assert.ok(afterApos.includes('reply=0 -->\u2019s was still.'), `apostrophe after commented passage must be closing curly apostrophe: ${afterApos.slice(0, 320)}`);
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');

    // Note to self earlier on the line followed by another note at the caret keeps closing curly quote.
    await page.evaluate(() => {
      const view = window.AX.state.page.view;
      const end = view.state.doc.line(2).to;
      const sample = '\n\nHe said <!-- first note -->hello<!-- second note -->';
      view.dispatch({ changes: { from: end, insert: sample }, selection: { anchor: end + sample.length } });
      view.focus();
    });
    await page.keyboard.type('"');
    const afterTwoNotes = await page.evaluate(() => window.AX.state.page.view.state.doc.toString());
    assert.ok(afterTwoNotes.includes('<!-- first note -->hello<!-- second note -->\u201D'), `quote after two notes on one line must close: ${afterTwoNotes.slice(0, 420)}`);
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');

    // 4. Walking Left over the hidden end mark to right after the reply/comment mark and pressing Backspace ONCE selects instead of deleting.
    await page.evaluate(() => {
      const view = window.AX.state.page.view;
      const doc = view.state.doc.toString();
      const lineEnd = view.state.doc.lineAt(doc.indexOf(' was still.')).to;
      view.dispatch({ selection: { anchor: lineEnd } });
      view.focus();
    });
    // Step left over " was still." (11 chars) to after ax-word-end 1, then 1 more Left over hidden ax-word-end 1 to just after the reply mark.
    for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Backspace');
    const afterOneBackReply = await page.evaluate(() => {
      const st = window.AX.state.page.view.state;
      const doc = st.doc.toString();
      return {
        empty: st.selection.main.empty,
        hasParent: doc.includes('First line.'),
        hasReply: doc.includes('Reply note.'),
        hasEnd: doc.includes('ax-word-end 1'),
      };
    });
    assert.equal(afterOneBackReply.empty, false, 'first Backspace after stepping over hidden reply end mark must select, not delete');
    assert.equal(afterOneBackReply.hasParent && afterOneBackReply.hasReply && afterOneBackReply.hasEnd, true, `first Backspace must keep all comment words: ${JSON.stringify(afterOneBackReply)}`);

    // Second Backspace removes the selected comment chain and paired start anchor; Ctrl+Z restores all.
    await page.keyboard.press('Backspace');
    const afterDel = await page.evaluate(() => window.AX.state.page.view.state.doc.toString());
    assert.ok(afterDel.includes('The grey sea was still.'), `prose must stay intact after deleting Word comment: ${afterDel.slice(0, 160)}`);
    assert.ok(!afterDel.includes('ax-word-start 0') && !afterDel.includes('ax-word-end 0') && !afterDel.includes('ax-word-end 1'), `paired Word comment anchors must be removed: ${afterDel.slice(0, 160)}`);
    await page.keyboard.press('Control+z');
    const afterUndo = await page.evaluate(() => window.AX.state.page.view.state.doc.toString());
    assert.ok(afterUndo.includes('ax-word-start 0') && afterUndo.includes('ax-word-end 0') && afterUndo.includes('ax-word-end 1'), 'Ctrl+Z must restore the Word comment, reply, and start anchor');
    await page.locator('.writing-page .note.word-reply').waitFor({ state: 'attached', timeout: 8000 });
    const noteCount = await page.locator('.writing-page .note.word-note').count();
    assert.equal(noteCount, 2, 'undoing deletion of a Word comment and reply must not leave duplicate margin nodes');

    // 5. Narrow Selvedge view: dock reply has position: relative so ::before aligns with the reply, not parent top.
    await page.setViewportSize({ width: 920, height: 760 });
    await page.waitForFunction(() => document.querySelector('.writing-page')?.classList.contains('narrow'));
    await page.locator('.writing-page .ed-mark').first().click();
    await page.locator('.desk-dock .note.word-reply').waitFor({ state: 'visible', timeout: 8000 });
    const dockReply = await page.evaluate(() => {
      const reply = document.querySelector('.desk-dock .note.word-reply');
      const cs = getComputedStyle(reply);
      const nt = document.querySelector('.desk-dock .note.word-note .nt');
      return { pos: cs.position, ws: getComputedStyle(nt).whiteSpace };
    });
    assert.equal(dockReply.pos, 'relative', 'Selvedge docked reply must be position: relative so ::before stays on the reply');
    assert.equal(dockReply.ws, 'pre-wrap', 'docked multi-paragraph Word comment must keep white-space: pre-wrap');

    // 6. Two chapters that both start comment numbering at 0: deleting chapter 2's comment never strips chapter 1's start anchor,
    // and walking Left over a single comment's hidden end mark still requires two Backspaces.
    const { json: twoRes } = await api('POST', '/api/manuscripts', { title: 'Two Chapters Word IDs', kind: 'novel' });
    const twoId = twoRes.manuscript.id;
    const dl2 = (await api('GET', `/api/manuscripts/${twoId}/draft`)).json;
    const rev2 = Object.fromEntries(Object.entries(dl2.texts || {}).map(([k, v]) => [k, v.rev]));
    await api('PUT', `/api/manuscripts/${twoId}/draft`, {
      base: rev2,
      orderRev: dl2.orderRev,
      order: [{ n: 1, title: 'One' }, { n: 2, title: 'Two' }],
      texts: {
        '01': 'First <!-- ax-word-start 0 -->harbour light<!-- Word · A · 2021-05-17 — Chapter one note. --><!-- ax-word-end 0 2021-05-17T10:00:00Z A --> here.',
        '02': 'Alpha <!-- ax-word-start 0 -->commented words<!-- Word · B · 2021-05-17 — Chapter two note. --><!-- ax-word-end 0 2021-05-17T11:00:00Z B --> end.',
      },
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=selvedge&light=day&reload=2#studio/${twoId}/02`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.AX?.state?.page?.view && window.AX.state.page.view.state.doc.toString().includes('Chapter two note.')));

    // Walk Left from end of chapter 2 line (5 chars " end." + 1 Left over hidden ax-word-end 0), then Backspace once: must only select.
    await page.evaluate(() => {
      const view = window.AX.state.page.view;
      const doc = view.state.doc.toString();
      const lineEnd = view.state.doc.lineAt(doc.indexOf(' end.')).to;
      view.dispatch({ selection: { anchor: lineEnd } });
      view.focus();
    });
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Backspace');
    const afterOneSingle = await page.evaluate(() => {
      const st = window.AX.state.page.view.state;
      const doc = st.doc.toString();
      return { empty: st.selection.main.empty, hasNote: doc.includes('Chapter two note.'), hasEnd: doc.includes('Chapter two note. --><!-- ax-word-end 0') };
    });
    assert.equal(afterOneSingle.empty, false, 'single comment: first Backspace after stepping over hidden end mark must select, not delete');
    assert.equal(afterOneSingle.hasNote && afterOneSingle.hasEnd, true, `single comment: first Backspace must preserve note words: ${JSON.stringify(afterOneSingle)}`);

    // Second Backspace deletes chapter 2's comment and its start 0, while chapter 1's start 0 and end 0 stay intact.
    await page.keyboard.press('Backspace');
    const afterCh2Del = await page.evaluate(() => window.AX.state.page.view.state.doc.toString());
    assert.ok(afterCh2Del.includes('Alpha commented words end.'), `chapter 2 prose must stay intact: ${afterCh2Del}`);
    assert.ok(!afterCh2Del.includes('Chapter two note.'), 'chapter 2 comment must be removed');
    assert.ok(afterCh2Del.includes('First <!-- ax-word-start 0 -->harbour light<!-- Word · A · 2021-05-17 — Chapter one note. --><!-- ax-word-end 0 2021-05-17T10:00:00Z A --> here.'), `chapter 1 comment and its start anchor must stay untouched: ${afterCh2Del}`);

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });
} finally {
  await browser.close().catch(() => {});
  await srv.stop().catch(() => {});
}
process.exit(runner.finish() ? 1 : 0);

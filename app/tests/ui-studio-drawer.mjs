// Whole-book left drawer in Studio: title link & project switcher, Chapters | Notes tabs,
// folder lazy loading and search, tools foot with Export overlay, and embeddable placement.
import fs from 'node:fs';
import path from 'node:path';
import { equal, ok } from './helpers/studio.mjs';
import { studioSuite } from './helpers/studio-app.mjs';

await studioSuite(({ t, check, open, here, put, settle }) => [
  () => check('book head links to dashboard without cutting long titles, and chevron switches projects with Bring in once', async () => {
    const longTitle = 'The Salt We Carry Across the Northern Causeway';
    const a = await t.archive({ title: longTitle, kind: 'novel', chapters: [{ n: 1, title: 'Harbour', text: 'First words on the quay.' }] });
    const other = (await a.api('POST', '/api/manuscripts', { title: 'Winter Harbour', kind: 'novel' })).manuscript;
    const p = await open(a, `/${t.MS}/01`, await t.context({ viewport: { width: 1280, height: 800 } }));
    await here(p);
    await p.keyboard.press('Alt+c');
    await p.waitForSelector('.desk-panel[aria-label="Contents"]:not([hidden])');
    const head = await p.evaluate(() => {
      const link = document.querySelector('.pp-book-home');
      const style = getComputedStyle(link);
      const wordSplit = (() => {
        const node = link.firstChild;
        if (!node || node.nodeType !== 3) return [];
        const text = node.nodeValue || '';
        const broken = [];
        const r = document.createRange();
        for (const m of text.matchAll(/\S+/g)) {
          r.setStart(node, m.index);
          r.setEnd(node, m.index + m[0].length);
          const rects = [...r.getClientRects()].filter((x) => x.width > 0.5 && x.height > 0.5);
          const rows = [];
          for (const rect of rects) {
            if (!rows.some((y) => Math.abs(y - rect.top) < 4)) rows.push(rect.top);
          }
          if (rows.length > 1) broken.push(m[0]);
        }
        return broken;
      })();
      return {
        text: link.textContent,
        href: link.getAttribute('href'),
        wraps: style.whiteSpace !== 'nowrap' && link.scrollWidth <= link.clientWidth + 2,
        wordSplit,
      };
    });
    equal(head, { text: longTitle, href: `#studio/${t.MS}/home`, wraps: true, wordSplit: [] }, 'book head wraps at spaces without breaking inside words');

    // Also verify at 1024x677 with "Notes on Soundings" and long titles: no word splits mid-word and Edit clears the title.
    await p.setViewportSize({ width: 1024, height: 677 });
    await p.waitForTimeout(80);
    const narrowCheck = await p.evaluate(() => {
      const checkTitle = (label) => {
        const link = document.querySelector('.pp-book-home');
        const prev = link.textContent;
        link.textContent = label;
        const node = link.firstChild;
        const r = document.createRange();
        const broken = [];
        for (const m of label.matchAll(/\S+/g)) {
          r.setStart(node, m.index);
          r.setEnd(node, m.index + m[0].length);
          const rows = [];
          for (const rect of r.getClientRects()) {
            if (rect.width > 0.5 && rect.height > 0.5 && !rows.some((y) => Math.abs(y - rect.top) < 4)) rows.push(rect.top);
          }
          if (rows.length > 1) broken.push(m[0]);
        }
        const lr = link.getBoundingClientRect();
        const sr = document.querySelector('.pp-book-switch').getBoundingClientRect();
        const cr = document.querySelector('.pp-toc-head .ov-close').getBoundingClientRect();
        const er = document.querySelector('.pp-book-more').getBoundingClientRect();
        const overflow = link.scrollWidth > link.clientWidth + 2;
        link.textContent = prev;
        return {
          broken,
          overflow,
          controlsClear: lr.right <= sr.left + 1 && sr.right <= cr.left + 1,
          editBelowHead: er.top >= lr.bottom - 1,
        };
      };
      return {
        soundings: checkTitle('Notes on Soundings'),
        longTitle: checkTitle('The Salt We Carry Across the Northern Causeway'),
      };
    });
    equal(narrowCheck.soundings, { broken: [], overflow: false, controlsClear: true, editBelowHead: true }, 'Notes on Soundings does not break mid-word at 1024x677');
    equal(narrowCheck.longTitle, { broken: [], overflow: false, controlsClear: true, editBelowHead: true }, 'long title wraps cleanly at spaces at 1024x677');
    await p.setViewportSize({ width: 1280, height: 800 });

    // Chevron opens project switcher with all manuscripts, New project, and Bring in once
    await p.click('.pp-book-switch');
    await p.waitForSelector('.pp-projects:not([hidden])');
    const sw = await p.evaluate(() => ({
      names: [...document.querySelectorAll('.pp-proj-row .pp-proj-name')].map((x) => x.textContent),
      bringCount: [...document.querySelectorAll('.desk-panel[aria-label="Contents"] a, .desk-panel[aria-label="Contents"] button')].filter((x) => x.textContent.trim() === 'Bring in' && x.offsetParent !== null).length,
      hasNew: !!document.querySelector('.pp-proj-acts button'),
    }));
    ok(sw.names.includes(longTitle) && sw.names.includes('Winter Harbour'), 'both manuscripts listed: ' + JSON.stringify(sw.names));
    equal(sw.bringCount, 1, 'Bring in appears once in switcher');
    ok(sw.hasNew, 'New project action present');

    // Clicking the other project switches to it
    await p.locator('.pp-proj-row', { hasText: 'Winter Harbour' }).click();
    await p.waitForFunction((id) => location.hash.startsWith(`#studio/${id}`), other.id);
    await p.close();
  }),

  () => check('Chapters | Notes tabs load book folders lazily, paginate, filter by search, and open a note beside without losing the line', async () => {
    const a = await t.archive({
      title: 'The Salt Road',
      kind: 'novel',
      chapters: [
        { n: 1, title: 'The Weighbridge', text: 'The lorries came down before light.\n\nNobody spoke at the gate.' },
        { n: 2, title: 'Toll', text: 'Second chapter words.' },
      ],
    });
    // Create 42 notes in a living folder + 2 in an archive folder and connect them to the book
    const notesDir = path.join(a.dir, 'memory', 'notes');
    fs.mkdirSync(path.join(notesDir, 'Salt', 'World'), { recursive: true });
    fs.mkdirSync(path.join(notesDir, 'Salt', 'Archive'), { recursive: true });
    for (let i = 1; i <= 42; i++) {
      const num = String(i).padStart(2, '0');
      fs.writeFileSync(path.join(notesDir, 'Salt', 'World', `Harbour Note ${num}.md`), `# Harbour Note ${num}\n\n${i === 40 ? 'The lantern keeper remembers the winter tide.' : `Field note number ${num}.`}\n`, 'utf8');
    }
    fs.writeFileSync(path.join(notesDir, 'Salt', 'Archive', 'Old Draft Note.md'), '# Old Draft Note\n\nRetired note.\n', 'utf8');
    fs.writeFileSync(path.join(notesDir, 'Salt', 'Archive', 'Old Map.md'), '# Old Map\n\nRetired map.\n', 'utf8');
    await a.api('PUT', `/api/manuscripts/${t.MS}/belongs`, { folders: ['Salt'] });

    const p = await open(a, `/${t.MS}/01`, await t.context({ viewport: { width: 1600, height: 900 } }));
    await here(p);
    await put(p, 'Nobody spoke');
    const caretBefore = await p.evaluate(() => AX.state.page.view.state.selection.main.head);

    await p.keyboard.press('Alt+c');
    await p.waitForSelector('.desk-panel[aria-label="Contents"]:not([hidden])');
    await p.waitForFunction(() => document.querySelector('.pp-tab-n')?.textContent === '44');

    // Keyboard tab switching via ArrowRight / ArrowLeft
    await p.locator('.pp-tab', { hasText: 'Chapters' }).focus();
    await p.keyboard.press('ArrowRight');
    await p.waitForSelector('.pp-notes-pane:not([hidden])');
    equal(await p.locator('.pp-tab[aria-selected="true"]').textContent(), 'Notes44', 'ArrowRight switches to Notes tab');

    // Living folder appears before Archive; clicking World loads 36 notes + Show more
    await p.waitForSelector('.pp-folder');
    const folderLabels = await p.$$eval('.pp-folder .pp-folder-name', (l) => l.map((x) => x.textContent));
    equal(folderLabels, ['World', 'Archive'], 'living folder sorted ahead of Archive');
    // Non-empty Notes tab does not repeat Bring in
    equal(await p.locator('.pp-notes-pane a', { hasText: 'Bring in' }).count(), 0, 'no duplicate Bring in on non-empty Notes tab');

    await p.locator('.pp-folder', { hasText: 'World' }).click();
    await p.waitForFunction(() => document.querySelectorAll('.pp-note-row').length === 36);
    ok(await p.locator('.pp-notes-more', { hasText: '6 left' }).isVisible(), 'pagination shows remaining count');
    await p.locator('.pp-notes-more').click();
    await p.waitForFunction(() => document.querySelectorAll('.pp-note-row').length === 42);

    // Search filters across pool, Enter opens first match beside the draft without moving caret
    await p.fill('.pp-notes-find', 'lantern keeper');
    await p.waitForFunction(() => document.querySelectorAll('.pp-note-row').length === 1);
    equal(await p.locator('.pp-note-row .pp-note-name').textContent(), 'Harbour Note 40', 'search finds matching note');
    await p.keyboard.press('Enter');
    await p.waitForSelector('.desk-beside:not([hidden]) .note-beside');
    await p.waitForFunction(() => document.querySelector('.note-beside')?.textContent.includes('winter tide'));
    equal(await p.evaluate(() => AX.state.page.view.state.selection.main.head), caretBefore, 'draft caret preserved when opening note beside');

    // Retained query reloads after closed refresh; Escape clears search query first without closing drawer
    await p.click('.desk-host > .read-foot button:text-is("Contents")');
    await p.waitForSelector('.desk-panel[aria-label="Contents"]', { state: 'hidden' });
    await p.evaluate(() => AX.state.page.drawer.refreshNotes());
    await p.click('.desk-host > .read-foot button:text-is("Contents")');
    await p.locator('.pp-tab', { hasText: 'Notes' }).click();
    await p.waitForSelector('.pp-note-row:has-text("Harbour Note 40")');
    await p.focus('.pp-notes-find');
    await p.keyboard.press('Escape');
    equal(await p.inputValue('.pp-notes-find'), '', 'first Escape clears note search');
    ok(await p.locator('.desk-panel[aria-label="Contents"]').isVisible(), 'drawer stays open after clearing search');

    // New note button with empty search opens a blank note directly beside the draft (not a chooser)
    await p.locator('.pp-notes-end button', { hasText: 'New note' }).click();
    await p.waitForSelector('.desk-beside:not([hidden]) .note-beside');
    equal(await p.locator('.desk-beside .beside-choose').count(), 0, 'New note opens blank note directly instead of chooser');
    await p.close();
  }),

  () => check('empty Notes tab offers New note, quiet Bring in, and one-click archive folder connection', async () => {
    const a = await t.archive({ title: 'Quiet Book', kind: 'novel', chapters: [{ n: 1, title: 'One', text: 'Beginning.' }] });
    await a.api('POST', '/api/notes/file', { folder: 'Characters', title: 'Tomas', content: 'Keeper of the lock.\n' });
    const p = await open(a, `/${t.MS}/01?panel=notes`);
    await here(p);
    await p.waitForSelector('.pp-notes-pane:not([hidden]) .pp-bring-box');
    const acts = await p.$$eval('.pp-bring-box .pp-bring-act', (l) => l.map((x) => x.textContent.trim()));
    equal(acts, ['New note', 'Bring in'], 'empty Notes offers New note and Bring in');
    await p.locator('.pp-folder-pick', { hasText: 'Characters' }).click();
    await p.waitForFunction(() => document.querySelector('.pp-tab-n')?.textContent === '1');
    await p.waitForSelector('.pp-note-row:has-text("Tomas")');
    await p.close();
  }),

  () => check('drawer foot hides empty tools, shows populated tools, opens Export overlay over the page, and fixes Edit after redraw', async () => {
    // Empty book: quiet Sources, Questions, Export are present; empty Versions, People, Days stay hidden
    const emptyArchive = await t.archive({ title: 'Blank Book', kind: 'novel', chapters: [{ n: 1, title: 'One', text: '' }] });
    const p0 = await open(emptyArchive, `/${t.MS}/01`);
    await here(p0);
    await p0.keyboard.press('Alt+c');
    await p0.waitForSelector('.desk-panel[aria-label="Contents"]:not([hidden])');
    await settle(p0);
    const emptyTools = await p0.$$eval('.pp-drawer-foot :is(button, a):not([hidden])', (l) => l.map((x) => x.textContent));
    equal(emptyTools, ['Sources', 'Questions', 'Export'], 'empty book shows Sources, Questions, Export and hides Versions, People, Days');
    await p0.close();

    // Populated book: Export + Versions + Days shown; Export opens overlay and Escape returns to exact line
    const a = await t.archive({
      title: 'The Salt Road',
      kind: 'novel',
      chapters: [
        { n: 1, title: 'The Weighbridge', text: 'First line.\n\nSecond line of prose.' },
        { n: 2, title: 'Toll', text: 'Another chapter.' },
      ],
    });
    await a.api('POST', `/api/manuscripts/${t.MS}/versions`, { label: 'First cut' });
    const year = new Date().getFullYear(), nowIso = new Date().toISOString();
    fs.mkdirSync(path.join(a.dir, 'manuscripts', t.MS, 'days'), { recursive: true });
    fs.writeFileSync(path.join(a.dir, 'manuscripts', t.MS, 'days', `${year}.jsonl`), JSON.stringify({ id: `${year}-01-01-test`, from: nowIso, at: nowIso, day: `${year}-01-01`, written: 120, out: 0 }) + '\n', 'utf8');

    const p = await open(a, `/${t.MS}/01`);
    await here(p);
    await put(p, 'Second line');

    await p.keyboard.press('Alt+c');
    await p.waitForSelector('.pp-drawer-foot:not([hidden])');
    await p.waitForFunction(() => [...document.querySelectorAll('.pp-drawer-foot button:not([hidden])')].map((b) => b.textContent).includes('History'));
    const shownTools = await p.$$eval('.pp-drawer-foot :is(button, a):not([hidden])', (l) => l.map((b) => b.textContent));
    ok(shownTools.includes('Sources') && shownTools.includes('Questions') && shownTools.includes('Export') && shownTools.includes('History') && !shownTools.includes('Days') && !shownTools.includes('Versions'), 'populated tools shown: ' + JSON.stringify(shownTools));

    // Edit button after live redraw still opens the clicked chapter, not row 0
    await p.evaluate(() => {
      const v = AX.state.page.view;
      v.dispatch({ changes: { from: v.state.doc.length, insert: ' More.' }, userEvent: 'input' });
    });
    await p.waitForTimeout(220);
    await p.locator('.desk-panel .pp-row.chapter', { hasText: 'Toll' }).click();
    await p.locator('.desk-panel .pp-row.chapter', { hasText: 'Toll' }).locator('.pp-more').click();
    await p.waitForSelector('.pp-edit:not([hidden]) .pp-name');
    equal(await p.inputValue('.pp-edit .pp-name'), 'Toll', 'Edit after redraw opens clicked chapter');
    await p.keyboard.press('Escape');

    // Export opens overlay with real press controls, traps focus/typing so hidden draft cannot change, and Escape returns
    const caretBefore = await p.evaluate(() => AX.state.page.view.state.selection.main.head);
    const docBefore = await p.evaluate(() => AX.state.page.view.state.doc.toString());
    await p.locator('.pp-drawer-foot button', { hasText: 'Export' }).click();
    await p.waitForSelector('.desk-export');
    ok(await p.evaluate(() => !!document.activeElement?.closest('.desk-export')), 'focus moves into Export dialog immediately');
    await p.waitForSelector('.desk-export-body button:has-text("Save")');
    ok((await p.locator('.desk-export-body [role="radio"]').count()) >= 3, 'Export format controls mounted');
    ok((await p.evaluate(() => location.hash)) !== '#export/' + t.MS, 'Export opens as overlay without leaving the writing address');
    await p.keyboard.press('Tab');
    ok(await p.evaluate(() => !!document.activeElement?.closest('.desk-export')), 'Tab stays inside Export dialog');
    equal(await p.locator('.press-kinds button').allTextContents(), ['Book PDF', 'E-book EPUB', 'Word', 'Markdown'], 'file formats are visible before Save');
    const chapters = p.locator('.press-ask:has-text("Chapters") .menu-word > button');
    await chapters.click();
    await p.waitForSelector('.press-ask [role=menuitemradio]');
    await p.keyboard.press('ArrowDown');
    await p.keyboard.press('Escape');
    equal(await chapters.evaluate(b => [b.getAttribute('aria-expanded'), b === document.activeElement, b.textContent]), ['false', true, 'Chapters: All'], 'Escape closes just the list and returns to All');
    await p.keyboard.type('XYZ');
    equal(await p.evaluate(() => AX.state.page.view.state.doc.toString()), docBefore, 'typing while Export is open does not modify the hidden draft');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.desk-export', { state: 'detached' });
    equal(await p.evaluate(() => ({ caret: AX.state.page.view.state.selection.main.head, focused: !!document.activeElement?.closest('.cm-content'), doc: AX.state.page.view.state.doc.toString() })), { caret: caretBefore, focused: true, doc: docBefore }, 'closing Export restores draft caret, focus, and text');

    // If saving the draft fails after removing sensitive words, Export refuses to export stale text and succeeds on retry
    await p.route('**/draft', (r) => (r.request().method() === 'PUT' ? r.fulfill({ status: 500, json: { error: 'disk full' } }) : r.continue()));
    let exportCalls = 0;
    await p.route('**/api/export/manuscript/*', (r) => { exportCalls++; return r.continue(); });
    await p.evaluate(() => {
      const v = AX.state.page.view, s = v.state.doc.toString(), i = s.indexOf('Second line of prose.');
      v.dispatch({ changes: { from: i, to: i + 'Second line of prose.'.length, insert: 'Clean final line.' }, userEvent: 'delete' });
    });
    await p.keyboard.press('Alt+c');
    await p.waitForSelector('.pp-drawer-foot button:has-text("Export")');
    await p.locator('.pp-drawer-foot button', { hasText: 'Export' }).click();
    await p.waitForSelector('.desk-export-body button:has-text("Save")');
    await p.waitForFunction(() => document.querySelector('.desk-export-body')?.textContent.includes('could not be saved'));
    await p.locator('.desk-export-body [role="radio"]', { hasText: 'Markdown' }).click();
    await p.locator('.desk-export-body button', { hasText: 'Save' }).click();
    await p.waitForFunction(() => document.querySelector('.desk-export-body')?.textContent.includes('Your latest changes could not be saved.'));
    equal(exportCalls, 0, 'Export makes no download request while draft save fails');

    // Unroute failure -> retry Save exports the edited Markdown without the removed sentence
    await p.unroute('**/draft');
    const [dl] = await Promise.all([
      p.waitForEvent('download'),
      p.locator('.desk-export-body button', { hasText: 'Save' }).click(),
    ]);
    ok(exportCalls >= 1, 'retry Save hits export endpoint once draft saves');
    const exportedText = fs.readFileSync(await dl.path(), 'utf8');
    ok(!exportedText.includes('Second line of prose.') && exportedText.includes('Clean final line.'), 'exported Markdown has edited text without removed sentence');
    await p.keyboard.press('Escape');
    await p.close();
  }),

  () => check('drawer can be placed inside an external column via placeIn and restored cleanly', async () => {
    const a = await t.archive({
      title: 'Side Column',
      kind: 'novel',
      chapters: [
        { n: 1, title: 'Opening', text: 'First paragraph.\n\nExact line to return to.' },
        { n: 2, title: 'Harbour', text: 'Second chapter words.' },
      ],
    });
    await a.api('POST', '/api/notes/file', { folder: 'Side', title: 'Margin Idea', content: 'Embedded note.' });
    await a.api('PUT', `/api/manuscripts/${t.MS}/belongs`, { folders: ['Side'] });
    const p = await open(a, `/${t.MS}/01`);
    await here(p);
    await put(p, 'Exact line');
    const ch1Head = await p.evaluate(() => AX.state.page.view.state.selection.main.head);

    const mounted = await p.evaluate(() => {
      const col = document.createElement('div');
      col.id = 'ext-left-col';
      col.style.cssText = 'position:fixed;left:0;top:56px;width:280px;height:600px;z-index:20;background:var(--ground);';
      document.body.append(col);
      AX.state.page.drawer.placeIn(col);
      const el = col.querySelector('.pp-toc.embedded');
      return {
        inCol: !!el && !el.hidden,
        embedded: AX.state.page.drawer.embedded,
        noShift: !document.querySelector('.desk-host')?.classList.contains('contents-open'),
      };
    });
    equal(mounted, { inCol: true, embedded: true, noShift: true }, 'drawer mounts embedded into external column without shifting desk');

    // Jumping to chapter 2 from the embedded drawer pushes Back/Forward history back to the exact line
    await p.locator('#ext-left-col .pp-row.chapter', { hasText: 'Harbour' }).click();
    await p.waitForFunction((id) => location.hash === `#studio/${id}/02`, t.MS);
    await p.goBack();
    await p.waitForFunction((id) => location.hash === `#studio/${id}/01`, t.MS);
    equal(await p.evaluate(() => AX.state.page.view.state.selection.main.head), ch1Head, 'Back returns to exact line left in embedded drawer');
    await p.goForward();
    await p.waitForFunction((id) => location.hash === `#studio/${id}/02`, t.MS);

    // Tabs and Notes work inside the embedded container
    await p.locator('#ext-left-col .pp-tab', { hasText: 'Notes' }).click();
    await p.waitForSelector('#ext-left-col .pp-note-row:has-text("Margin Idea")');

    // Escape inside embedded drawer keeps it visible and returns focus to editor
    await p.locator('#ext-left-col .pp-notes-find').focus();
    await p.keyboard.press('Escape');
    ok(await p.locator('#ext-left-col .pp-toc.embedded').isVisible(), 'embedded drawer remains open on Escape');

    // Restoring via placeIn(null) returns drawer to desk host
    const restored = await p.evaluate(() => {
      AX.state.page.drawer.placeIn(null);
      document.getElementById('ext-left-col')?.remove();
      const el = document.querySelector('.desk-host .pp-toc');
      return { back: !!el && !el.classList.contains('embedded') && el.hidden, embedded: AX.state.page.drawer.embedded };
    });
    equal(restored, { back: true, embedded: false }, 'placeIn(null) restores overlay drawer');
    await p.close();
  }),

  () => check('Contents drawer closes with × and a press beside it, keeps focus and edits, and hides × when embedded', async () => {
    const body = Array.from({ length: 28 }, (_, i) =>
      i === 14
        ? 'Clicked prose target on the quay.'
        : i === 18
          ? 'Second line in the fog.'
          : `Paragraph ${i + 1} along the salt quay while the winter tide rose under the stone arch.`
    ).join('\n\n');
    const a = await t.archive({
      title: 'The Salt Road',
      kind: 'novel',
      chapters: [
        { n: 1, title: 'Harbour', text: body },
        { n: 2, title: 'Toll', text: 'Another chapter.' },
      ],
    });
    const p = await open(a, `/${t.MS}/01`, await t.context({ viewport: { width: 1280, height: 800 } }));
    await here(p);
    await put(p, 'Second line in the fog.');
    const caretBefore = await p.evaluate(() => AX.state.page.view.state.selection.main.head);

    // Opening from foot button -> × closes it and restores focus to Contents button
    await p.click('.desk-host > .read-foot button:text-is("Contents")');
    await p.waitForSelector('.desk-panel[aria-label="Contents"]:not([hidden])');
    const closeBtn = p.locator('.desk-panel[aria-label="Contents"] .ov-close');
    ok(await closeBtn.isVisible(), 'close button × is visible in overlay Contents');
    await closeBtn.click();
    await p.waitForSelector('.desk-panel[aria-label="Contents"]', { state: 'hidden' });
    equal(await p.evaluate(() => document.activeElement?.textContent?.trim()), 'Contents', '× restores focus to the Contents trigger');

    // Opening via Alt+C -> press directly on prose closes Contents, puts the caret where pressed, and does not scroll away
    await p.evaluate(() => AX.state.page.view.focus());
    await p.keyboard.press('Alt+c');
    await p.waitForSelector('.desk-panel[aria-label="Contents"]:not([hidden])');
    const target = await p.evaluate(() => {
      const v = AX.state.page.view;
      const doc = v.state.doc.toString();
      const from = doc.indexOf('Clicked prose target');
      const to = from + 'Clicked prose target on the quay.'.length;
      const at = from + 8;
      const c = v.coordsAtPos(at);
      return { from, to, x: c.left + 2, y: (c.top + c.bottom) / 2, scrollBefore: Math.round(v.scrollDOM.scrollTop) };
    });
    await p.mouse.click(target.x, target.y);
    await p.waitForSelector('.desk-panel[aria-label="Contents"]', { state: 'hidden' });
    const afterClick = await p.evaluate(() => {
      const v = AX.state.page.view;
      return {
        caret: v.state.selection.main.head,
        focused: !!document.activeElement?.closest('.cm-content'),
        scrollAfter: Math.round(v.scrollDOM.scrollTop),
      };
    });
    equal(afterClick.focused, true, 'press on prose restores editor focus');
    ok(afterClick.caret >= target.from && afterClick.caret <= target.to && afterClick.caret !== caretBefore, `press on prose puts caret where pressed (${afterClick.caret} in ${target.from}..${target.to}, was ${caretBefore})`);
    ok(Math.abs(afterClick.scrollAfter - target.scrollBefore) <= 2, `press on prose does not scroll away (${target.scrollBefore} -> ${afterClick.scrollAfter})`);

    // When embedded, × is hidden and pressing beside does not close Contents
    const box = await p.locator('.writing-page').boundingBox();
    await p.evaluate(() => {
      const col = document.createElement('div');
      col.id = 'ext-left-close';
      col.style.cssText = 'position:fixed;left:0;top:56px;width:280px;height:600px;z-index:20;background:var(--ground);';
      document.body.append(col);
      AX.state.page.drawer.placeIn(col);
    });
    ok(await p.locator('#ext-left-close .pp-toc.embedded .ov-close').isHidden(), '× is hidden when Contents is embedded');
    await p.mouse.click(box.x + box.width * 0.72, box.y + box.height * 0.45);
    ok(await p.locator('#ext-left-close .pp-toc.embedded').isVisible(), 'pressing beside keeps embedded Contents open');
    await p.close();
  }),
]);

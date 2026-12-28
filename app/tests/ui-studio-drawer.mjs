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
      return {
        text: link.textContent,
        href: link.getAttribute('href'),
        wraps: style.whiteSpace !== 'nowrap' && link.scrollWidth <= link.clientWidth + 2,
      };
    });
    equal(head, { text: longTitle, href: `#studio/${t.MS}/home`, wraps: true }, 'book head wraps and links to dashboard');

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
    await p.click('.pp-toc-close');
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
    await p.waitForFunction(() => [...document.querySelectorAll('.pp-drawer-foot button:not([hidden])')].map((b) => b.textContent).includes('Versions'));
    const shownTools = await p.$$eval('.pp-drawer-foot :is(button, a):not([hidden])', (l) => l.map((b) => b.textContent));
    ok(shownTools.includes('Sources') && shownTools.includes('Questions') && shownTools.includes('Export') && shownTools.includes('Versions') && shownTools.includes('Days'), 'populated tools shown: ' + JSON.stringify(shownTools));

    // Double-click after live redraw renames the clicked chapter in place, not row 0
    await p.evaluate(() => {
      const v = AX.state.page.view;
      v.dispatch({ changes: { from: v.state.doc.length, insert: ' More.' }, userEvent: 'input' });
    });
    await p.waitForTimeout(220);
    await p.locator('.desk-panel .pp-row.chapter', { hasText: 'Toll' }).dblclick();
    await p.waitForSelector('.desk-panel .pp-row.is-renaming .pp-inline-name:focus');
    equal(await p.inputValue('.desk-panel .pp-inline-name'), 'Toll', 'double-click after redraw renames clicked chapter');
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
    await p.click('#back');
    await p.waitForFunction((id) => location.hash === `#studio/${id}/01`, t.MS);
    equal(await p.evaluate(() => AX.state.page.view.state.selection.main.head), ch1Head, 'Back returns to exact line left in embedded drawer');
    await p.click('#forward');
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

  () => check('drawer aligns to head edge with hanging chapter numbers, shares one bottom row, supports inline rename and context/keyboard menus', async () => {
    const a = await t.archive({
      title: 'The Salt Road',
      kind: 'novel',
      chapters: [
        { n: 1, title: 'Harbour', text: 'First words.' },
        { n: 2, title: 'Causeway', text: 'Second words.' },
      ],
    });
    const p = await open(a, `/${t.MS}/01`, await t.context({ viewport: { width: 1280, height: 800 } }));
    await here(p);
    await p.click('.desk-host > .read-foot button:text-is("Contents")');
    await p.waitForSelector('.desk-panel[aria-label="Contents"]:not([hidden])');

    // Left-edge alignment matches #head padding-left, chapter numbers hang left of it, and one single bottom row
    const geom = await p.evaluate(() => {
      const headEdge = parseFloat(getComputedStyle(document.getElementById('head')).paddingLeft);
      const panel = document.querySelector('.desk-panel[aria-label="Contents"]');
      const pr = panel.getBoundingClientRect();
      const chText = panel.querySelector('.pp-row.chapter .pp-t').getBoundingClientRect();
      const chNum = panel.querySelector('.pp-row.chapter .pp-n').getBoundingClientRect();
      const dFoot = panel.querySelector('.pp-drawer-foot').getBoundingClientRect();
      const pFoot = document.querySelector('.desk-host > .read-foot').getBoundingClientRect();
      const footContentsHidden = getComputedStyle(document.querySelector('.desk-host > .read-foot .foot-contents')).display === 'none';
      return {
        textAtHeadEdge: Math.abs(chText.left - headEdge) <= 2,
        numHangsLeft: chNum.right < chText.left,
        sameBottomRow: Math.abs(dFoot.bottom - pFoot.bottom) <= 2 && Math.abs(pFoot.left - pr.right) <= 2,
        footContentsHidden,
        noEditButtons: panel.querySelectorAll('.pp-more, .pp-book-more').length === 0,
      };
    });
    equal(geom, { textAtHeadEdge: true, numHangsLeft: true, sameBottomRow: true, footContentsHidden: true, noEditButtons: true }, 'drawer edge, hanging numbers, single bottom row, no Edit buttons');

    // Double-click renames chapter in place; Enter commits
    await p.locator('.desk-panel .pp-row.chapter', { hasText: 'Causeway' }).dblclick();
    await p.waitForSelector('.desk-panel .pp-inline-name:focus');
    await p.fill('.desk-panel .pp-inline-name', 'Outer Causeway');
    await p.keyboard.press('Enter');
    await p.waitForSelector('.desk-panel .pp-row.chapter:has-text("Outer Causeway")');

    // Right-click opens chapter menu with Move up, Plan, Put away; Plan opens chapter Plan slip
    await p.locator('.desk-panel .pp-row.chapter', { hasText: 'Outer Causeway' }).click({ button: 'right' });
    await p.waitForSelector('.menu-list [role="menuitem"]');
    const items = await p.$$eval('.menu-list [role="menuitem"]', (l) => l.map((x) => x.textContent.trim()));
    ok(items.includes('Rename') && items.includes('Plan') && items.includes('New chapter after') && items.includes('Move up') && items.includes('Put away'), 'chapter context menu items: ' + JSON.stringify(items));
    await p.locator('.menu-list [role="menuitem"]', { hasText: 'Move up' }).click();
    await p.waitForFunction(() => document.querySelector('.desk-panel .pp-row.chapter .pp-t')?.firstChild?.data === 'Outer Causeway');

    // Shift+F10 opens menu by keyboard and Plan opens the chapter Plan slip
    await p.locator('.desk-panel .pp-list').focus();
    await p.keyboard.press('Shift+F10');
    await p.waitForSelector('.menu-list [role="menuitem"]:has-text("Plan")');
    await p.locator('.menu-list [role="menuitem"]', { hasText: 'Plan' }).click();
    await p.waitForSelector('.ch-plan-slot.is-open .ch-plan-text:focus');
    await p.close();
  }),

  () => check('new empty book keeps drawer closed with quiet Bring in below first line, and auto-opens on second chapter', async () => {
    const a = await t.archive({ title: 'Blank Novel', kind: 'novel', chapters: [{ n: 1, title: '', text: '' }] });
    const p = await open(a, `/${t.MS}/01`, await t.context({ viewport: { width: 1280, height: 800 } }));
    await here(p);
    await p.waitForSelector('.ed-bring a');
    equal(await p.locator('.desk-panel[aria-label="Contents"]:not([hidden])').count(), 0, 'drawer starts closed in new empty book');
    equal(await p.textContent('.ed-bring a'), 'Bring in', 'quiet Bring in shown below first line');

    // Creating a second chapter auto-opens the drawer without stealing focus and removes Bring in
    await p.evaluate(() => { const v = AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.length } }); v.focus(); });
    await p.keyboard.press('Control+Enter');
    await p.waitForSelector('.desk-panel[aria-label="Contents"]:not([hidden])');
    equal(await p.locator('.ed-bring').count(), 0, 'Bring in gone once second chapter exists');
    ok(await p.evaluate(() => !!document.activeElement?.closest('.cm-content')), 'editor keeps focus when drawer auto-opens');
    await p.close();
  }),

  () => check('part leaf does not push Chapter 1 title half off a 1280x800 Mordant day window', async () => {
    const chapters = Array.from({ length: 40 }, (_, i) => ({
      n: i + 1,
      part: i < 14 ? 1 : i < 27 ? 2 : 3,
      title: i === 0 ? 'The Last Ferry' : `Chapter ${i + 1}`,
      text: 'The ferry left the slip before dawn while the harbour lamps still burned on the stone wall.\n\nNobody waited on the quay.',
    }));
    const a = await t.archive({
      title: 'Forty Chapters',
      kind: 'novel',
      parts: [{ n: 1, title: 'Coast' }, { n: 2, title: 'Sound' }, { n: 3, title: 'Return' }],
      chapters,
    });
    const p = await open(a, `/${t.MS}/01`, await t.context({ viewport: { width: 1280, height: 800 } }));
    await here(p);
    await settle(p);
    const fit = await p.evaluate(() => {
      const v = AX.state.page.view;
      const scroller = v.scrollDOM.getBoundingClientRect();
      const part = v.contentDOM.querySelector('.ed-part')?.getBoundingClientRect();
      const ch = v.contentDOM.querySelector('.ed-opening')?.getBoundingClientRect();
      return {
        scrollTop: v.scrollDOM.scrollTop,
        partVisible: Boolean(part && part.top >= scroller.top - 1 && part.bottom <= scroller.bottom),
        chVisibleWhole: Boolean(ch && ch.top >= scroller.top && ch.bottom <= scroller.bottom),
        chBottom: ch ? Math.round(ch.bottom) : -1,
        viewBottom: Math.round(scroller.bottom),
      };
    });
    equal(fit.scrollTop, 0, 'opens at top of first page');
    ok(fit.partVisible, 'Part 1 visible: ' + JSON.stringify(fit));
    ok(fit.chVisibleWhole, 'Chapter 1 full title stands whole above fold: ' + JSON.stringify(fit));
    await p.close();
  }),
]);

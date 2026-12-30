#!/usr/bin/env node
// The one menu (ui/js/menu.js), by hand and by key, where the Library uses it and at the edges of the window.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, startRealServer, launchBrowser, createRunner, createSampleEpub, importEpubApi, nav } from './ui-harness.mjs';

const runner = createRunner(), errors = [];
const is = (got, want, what) => { if (got !== want) throw new Error(`${what}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`); };
let srv = null, browser = null;
try {
  srv = await startRealServer(); browser = await launchBrowser();
  await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub');
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(page.context(), srv);
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`${srv.baseUrl}/ui/index.html#library`);
  await page.evaluate(async () => (await import('/ui/js/store.js')).store.set('libSort', 'room')); await page.reload(); // the first row is the chosen one
  await page.waitForSelector('.shelf [role=option]');
  await nav.hide(page); // Library's Order dropdown stands above the shelf when the left bar is folded
  const order = page.getByRole('button', { name: /^Order/ }), menus = page.locator('[role=menu]');
  const focused = () => page.evaluate(() => document.activeElement.getAttribute('aria-label') || document.activeElement.textContent.trim());
  const rows = () => menus.locator('button').allTextContents();
  const own = (await order.textContent()).trim();

  await runner.check('arrows go round, Home and End go to the ends, and Esc gives the focus back', async () => {
    await order.focus(); await page.keyboard.press('ArrowDown');
    const all = await rows();
    is(await focused(), all[0], 'the chosen one first'); is(own, 'Order: ' + all[0], 'the button');
    await page.keyboard.press('ArrowUp'); is(await focused(), all.at(-1), 'up from the first');
    await page.keyboard.press('ArrowDown'); is(await focused(), all[0], 'down from the last');
    await page.keyboard.press('End'); is(await focused(), all.at(-1), 'End');
    await page.keyboard.press('Home'); is(await focused(), all[0], 'Home');
    await page.keyboard.press('Escape');
    is(await menus.count(), 0, 'menus open'); is(await focused(), own, 'the focus');
  });

  await runner.check('a letter goes to a row that starts with it, and is never a key of the page behind', async () => {
    const theme = () => page.evaluate(() => document.documentElement.dataset.theme + document.documentElement.dataset.light);
    const was = await theme();
    await page.keyboard.press('Enter');
    const all = await rows(), last = all.at(-1), want = all.slice(1).find(r => r[0] === last[0]);
    await page.keyboard.press(last[0].toLowerCase()); is(await focused(), want, 'the row');
    await page.keyboard.press('t'); await page.waitForTimeout(450); // T waits a moment before it changes the theme
    is(await theme(), was, 'the theme'); is(await menus.count(), 1, 'menus open');
    await page.keyboard.press('Escape');
  });

  await runner.check('Enter chooses, and the word says so', async () => {
    await order.click();
    await page.keyboard.press('ArrowDown'); const name = await focused();
    await page.keyboard.press('Enter');
    await page.waitForFunction(want => [...document.querySelectorAll('.lib-lead .menu-word button')].at(-1)?.textContent === want, 'Order: ' + name);
    is(await menus.count(), 0, 'menus open');
    await order.click(); is(await page.locator('[role=menuitemradio][aria-checked=true]').textContent(), name, 'the marked one');
    await page.keyboard.press('Escape');
  });

  await runner.check('its own button, a press outside, and Search each close it', async () => {
    await order.click(); is(await menus.count(), 1, 'after its button');
    await order.click(); is(await menus.count(), 0, 'after its button again');
    await order.click(); await page.mouse.click(1270, 790); is(await menus.count(), 0, 'after a press outside');
    await order.click(); await page.keyboard.press('Control+k'); await page.waitForSelector('#finder:not([hidden]) input');
    is(await menus.count(), 0, 'behind Search'); await page.keyboard.press('Escape');
  });

  await runner.check('closing a menu returns focus and caret to contenteditable, textarea, roving tabindex=-1 row, or shelf', async () => {
    // 1. Non-focusable book on the shelf: right-click -> Escape and chosen row both return focus to .shelf.
    await page.locator('.shelf [role=option]').first().click({ button: 'right' });
    await menus.waitFor();
    await page.keyboard.press('Escape');
    is(await menus.count(), 0, 'shelf menu open after Esc');
    is(await page.evaluate(() => Boolean(document.activeElement?.classList?.contains('shelf'))), true, 'shelf focus after Esc');

    await page.evaluate(async () => {
      const { openMenu } = await import('/ui/js/menu.js');
      const book = document.querySelector('.shelf [role=option]');
      window.__shelfActFocused = null;
      openMenu(book, [{ label: 'Keep place', act: () => { window.__shelfActFocused = document.activeElement?.className || document.activeElement?.tagName; } }], { label: 'Book' });
    });
    await menus.waitFor();
    await page.keyboard.press('Enter');
    is(await menus.count(), 0, 'shelf menu open after Enter');
    is(await page.evaluate(() => /\bshelf\b/.test(window.__shelfActFocused || '') && Boolean(document.activeElement?.classList?.contains('shelf'))), true, 'shelf focus on chosen row');

    // 2. Desktop right-click menu on contenteditable (caret + Paste on chosen row by mouse & keyboard, and Escape).
    await page.evaluate(() => {
      const ed = document.createElement('div');
      ed.id = 'test-ce';
      ed.contentEditable = 'true';
      ed.textContent = 'Hello world';
      ed.style.cssText = 'position:fixed;left:40px;top:40px;width:240px;height:40px;z-index:20';
      document.body.append(ed);
      const ta = document.createElement('textarea');
      ta.id = 'test-ta';
      ta.value = 'Alpha beta';
      ta.style.cssText = 'position:fixed;left:40px;top:90px;width:240px;height:40px;z-index:20';
      document.body.append(ta);
      const list = document.createElement('div');
      list.id = 'test-rove-host';
      list.tabIndex = 0;
      const row = document.createElement('div');
      row.id = 'test-rove-row';
      row.tabIndex = -1;
      row.textContent = 'Roving row';
      row.style.cssText = 'position:fixed;left:40px;top:140px;width:160px;height:28px;z-index:20';
      list.append(row);
      document.body.append(list);
    });

    const openRight = () => page.evaluate(async () => {
      const { rightMenu } = await import('/ui/js/right-menu.js');
      window.__rightPicked = null;
      rightMenu({ x: 80, y: 60, items: [{ at: 0, label: 'Paste here' }, { at: 1, label: 'Other' }] }, way => {
        window.__rightPicked = {
          way,
          activeId: document.activeElement?.id || document.activeElement?.tagName,
        };
        document.execCommand('insertText', false, ' [IN]');
      });
    });

    // contenteditable: Escape keeps focus and caret at offset 5
    await page.evaluate(() => {
      const ed = document.getElementById('test-ce');
      ed.focus();
      const r = document.createRange();
      r.setStart(ed.firstChild, 5);
      r.collapse(true);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    });
    await openRight();
    await menus.waitFor();
    await page.keyboard.press('Escape');
    const ceEsc = await page.evaluate(() => ({
      id: document.activeElement?.id,
      offset: getSelection()?.anchorOffset,
    }));
    is(ceEsc.id, 'test-ce', 'contenteditable focus after Esc');
    is(ceEsc.offset, 5, 'contenteditable caret after Esc');

    // contenteditable: mouse click on Paste row restores focus + caret before row runs, so Paste lands at offset 5
    await openRight();
    await menus.waitFor();
    await menus.locator('button', { hasText: 'Paste here' }).click();
    const ceClick = await page.evaluate(() => ({
      picked: window.__rightPicked?.activeId,
      id: document.activeElement?.id,
      text: document.getElementById('test-ce').textContent,
    }));
    is(ceClick.picked, 'test-ce', 'contenteditable active inside row act (mouse)');
    is(ceClick.id, 'test-ce', 'contenteditable active after row act (mouse)');
    is(ceClick.text, 'Hello [IN] world', 'contenteditable Paste landed at caret (mouse)');

    // contenteditable: keyboard Enter on Paste row also lands at caret
    await openRight();
    await menus.waitFor();
    await page.keyboard.press('Enter');
    const ceKey = await page.evaluate(() => ({
      picked: window.__rightPicked?.activeId,
      id: document.activeElement?.id,
      text: document.getElementById('test-ce').textContent,
    }));
    is(ceKey.picked, 'test-ce', 'contenteditable active inside row act (keyboard)');
    is(ceKey.id, 'test-ce', 'contenteditable active after row act (keyboard)');
    is(ceKey.text, 'Hello [IN] [IN] world', 'contenteditable Paste landed at caret (keyboard)');

    // 3. textarea: Escape and chosen row (mouse + keyboard) preserve caret and Paste lands at caret
    await page.evaluate(() => {
      const ta = document.getElementById('test-ta');
      ta.focus();
      ta.setSelectionRange(5, 5);
    });
    await openRight();
    await menus.waitFor();
    await page.keyboard.press('Escape');
    const taEsc = await page.evaluate(() => {
      const ta = document.getElementById('test-ta');
      return { id: document.activeElement?.id, start: ta.selectionStart, end: ta.selectionEnd };
    });
    is(taEsc.id, 'test-ta', 'textarea focus after Esc');
    is(taEsc.start, 5, 'textarea caret after Esc');

    await openRight();
    await menus.waitFor();
    await menus.locator('button', { hasText: 'Paste here' }).click();
    const taClick = await page.evaluate(() => ({
      picked: window.__rightPicked?.activeId,
      id: document.activeElement?.id,
      val: document.getElementById('test-ta').value,
    }));
    is(taClick.picked, 'test-ta', 'textarea active inside row act (mouse)');
    is(taClick.id, 'test-ta', 'textarea active after row act (mouse)');
    is(taClick.val, 'Alpha [IN] beta', 'textarea Paste landed at caret (mouse)');

    await openRight();
    await menus.waitFor();
    await page.keyboard.press('Enter');
    const taKey = await page.evaluate(() => ({
      picked: window.__rightPicked?.activeId,
      id: document.activeElement?.id,
      val: document.getElementById('test-ta').value,
    }));
    is(taKey.picked, 'test-ta', 'textarea active inside row act (keyboard)');
    is(taKey.val, 'Alpha [IN] [IN] beta', 'textarea Paste landed at caret (keyboard)');

    // 4. Roving tabindex="-1" row: Escape and chosen row return focus to the row itself (not its tabindex="0" host)
    await page.evaluate(async () => {
      const { openMenu } = await import('/ui/js/menu.js');
      const row = document.getElementById('test-rove-row');
      row.focus();
      openMenu(row, [{ label: 'Action', act() {} }], { label: 'Row menu' });
    });
    await menus.waitFor();
    await page.keyboard.press('Escape');
    is(await page.evaluate(() => document.activeElement?.id), 'test-rove-row', 'roving row focus after Esc');

    await page.evaluate(async () => {
      const { openMenu } = await import('/ui/js/menu.js');
      const row = document.getElementById('test-rove-row');
      row.focus();
      window.__roveActFocused = null;
      openMenu(row, [{ label: 'Action', act: () => { window.__roveActFocused = document.activeElement?.id; } }], { label: 'Row menu' });
    });
    await menus.waitFor();
    await menus.locator('button', { hasText: 'Action' }).click();
    is(await page.evaluate(() => window.__roveActFocused), 'test-rove-row', 'roving row focus inside act (mouse)');
    is(await page.evaluate(() => document.activeElement?.id), 'test-rove-row', 'roving row focus after act (mouse)');

    await page.evaluate(() => {
      document.getElementById('test-ce')?.remove();
      document.getElementById('test-ta')?.remove();
      document.getElementById('test-rove-host')?.remove();
    });
  });

  await runner.check('at any edge, and with more rows than fit, it stays whole inside the window', async () => {
    const out = await page.evaluate(async () => {
      const { openMenu, closeMenu } = await import('/ui/js/menu.js'), wrong = [];
      for (const n of [3, 60]) for (const at of ['left:0;top:0', 'right:0;top:0', 'left:0;bottom:0', 'right:0;bottom:0', 'left:50%;top:50%']) {
        const b = document.createElement('button'); b.textContent = 'Edge'; b.style.cssText = 'position:fixed;' + at; document.body.append(b);
        openMenu(b, Array.from({ length: n }, (_, i) => ({ label: 'Row ' + i, act() {} })));
        const m = document.querySelector('[role=menu]').getBoundingClientRect(), r = b.getBoundingClientRect();
        if (m.left < 0 || m.top < 0 || m.right > innerWidth || m.bottom > innerHeight) wrong.push(`${n} rows at ${at}: outside`);
        if (m.top < r.bottom && m.bottom > r.top) wrong.push(`${n} rows at ${at}: over its button`);
        closeMenu(); b.remove();
      }
      return wrong.join('; ');
    });
    is(out, '', 'wrong');
  });

  await runner.check('a press on a line or the edge leaves it open, with its keys', async () => {
    for (const where of ['#main', 'body']) {
      await page.evaluate(async within => {
        const { openMenu } = await import('/ui/js/menu.js'), b = Object.assign(document.createElement('button'), { id: 'long', textContent: 'Long' });
        b.style.cssText = 'position:fixed;left:400px;top:200px;z-index:50'; document.querySelector(within).append(b);
        openMenu(b, [{ label: 'First', act() {} }, null, ...Array.from({ length: 60 }, (_, i) => ({ label: 'Row ' + i, act() {} }))], { within: document.querySelector(within) });
      }, where);
      const line = await menus.locator('hr').boundingBox(), m = await menus.boundingBox();
      for (const [x, y, what] of [[line.x + 60, line.y, 'the line'], [m.x + 40, m.y + 2, 'the edge']]) {
        await page.mouse.click(x, y); is(await menus.count(), 1, `${where}: menus open after a press on ${what}`);
      }
      await page.keyboard.press('f'); is(await focused(), 'First', where + ': a letter after it');
      await page.mouse.click(line.x + 60, line.y);
      await page.keyboard.press('Escape'); is(await menus.count(), 0, where + ': menus open after Esc'); is(await focused(), 'Long', where + ': the focus');
      await page.evaluate(() => document.getElementById('long').remove());
    }
  });

  await runner.check('a number goes to a row that starts with it, and to its place when none does', async () => {
    const open = labels => page.evaluate(async all => {
      const { openMenu } = await import('/ui/js/menu.js'), b = Object.assign(document.createElement('button'), { id: 'sizes', textContent: 'Sizes' });
      b.style.cssText = 'position:fixed;left:400px;top:200px'; document.querySelector('#main > *').append(b); openMenu(b, all.map(label => ({ label, act() {} })));
    }, labels);
    await open(['6 × 9 in', '5 × 8 in', 'A5']); await page.keyboard.press('5');
    is(await focused(), '5 × 8 in', 'the row'); is(await page.evaluate(() => location.hash), '#library', 'the place'); await page.keyboard.press('Escape');
    await page.evaluate(() => document.getElementById('sizes').remove()); await page.waitForTimeout(750); // two keys close together are taken for typing
    await open(['Small', 'Large']); await page.keyboard.press('4');
    await page.waitForFunction(() => location.hash !== '#library'); is(await menus.count(), 0, 'menus open');
    await page.evaluate(() => { location.hash = '#library'; }); await order.waitFor();
  });

  await runner.check('a command with Alt closes it and does its work', async () => {
    const light = () => page.evaluate(() => document.documentElement.dataset.theme), was = await light();
    await order.click(); await page.keyboard.press('Alt+t');
    await page.waitForFunction(w => document.documentElement.dataset.theme !== w, was);
    is(await menus.count(), 0, 'menus open'); await order.click(); is(await menus.count(), 1, 'opened once more'); await page.keyboard.press('Escape');
  });

  await runner.check('every button with a menu says so before it is pressed, and the arrow down opens it, in each place', async () => {
    await nav.show(page);
    const put = (n, words) => { const at = path.join(srv.archiveDir, n); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, words); };
    put('memory/notes/Coast/Bay.md', 'A bay.\n'); put('memory/notes/Coast/Map.canvas', '{"nodes":[{"id":"a","type":"text","text":"Here","x":0,"y":0,"width":200,"height":100}],"edges":[]}'); put('templates/Log.md', 'Wind:\n');
    for (const [to, there, least] of [['#human-memory/f/Coast', '.nc-more', 1], ['#human-memory/n/Coast/Bay.md', '.sheet', 2], ['#human-memory/n/Coast/Map.canvas', '.cv-node', 2], ['#human-memory', '.nt-side, .leaf, .page', 0]]) {
      await page.evaluate((to) => window.AX.go(to), to); await page.waitForSelector(there); await page.waitForTimeout(250);
      const drawn = await page.evaluate(() => [...document.querySelectorAll('#main button:has(> .arrow:not(.back, .on)), #rail-here button:has(> .arrow:not(.back, .on))')].filter((b) => b.getAttribute('aria-haspopup') !== 'menu' && b.checkVisibility()).map((b) => b.className + ' ' + b.textContent)); is(drawn.join(), '', to + ': an arrow and no menu said');
      const buttons = page.locator('#main button[aria-haspopup="menu"]:visible, #rail-here button[aria-haspopup="menu"]:visible'), n = await buttons.count(); if (n < least) throw new Error(`${to}: ${n} buttons with a menu, not ${least}`);
      for (let i = 0; i < Math.min(n, 4); i++) { const b = buttons.nth(i); await b.focus(); is(await b.getAttribute('aria-expanded'), 'false', to + ': closed'); await page.keyboard.press('ArrowDown'); await menus.waitFor(); is(await b.getAttribute('aria-expanded'), 'true', to + ': open'); await page.keyboard.press('Escape'); is(await menus.count(), 0, to + ': after Esc'); is(await b.evaluate((x) => x === document.activeElement), true, to + ': the focus'); }
    }
  });

  await runner.check('in the Studio, a menu stays open when the address only follows the caret to another chapter, and closes when the page really changes', async () => {
    const openMenus = page.locator('.menu-list');
    const msId = await page.evaluate(async () => {
      const { api, refresh } = await import('/ui/js/archive.js');
      const { manuscript } = await api('POST', '/api/manuscripts', { title: 'Harbour', kind: 'book' });
      await refresh();
      return manuscript.id;
    });
    await page.evaluate((id) => window.AX.go(`#studio/${id}/01`), msId);
    await page.waitForSelector('.desk-host .cm-content');
    await page.waitForFunction((id) => location.hash === `#studio/${id}/01`, msId);
    // Open Contents, create a new chapter, name it, press Enter (caret lands in ch 2 -> hash /02),
    // then immediately move the caret back into ch 1 and open Insert before the 250ms address update fires.
    await page.click('.desk-host .read-foot button:text-is("Contents")');
    await page.waitForSelector('.desk-panel:not([hidden])');
    await page.click('.desk-panel button:text-is("New chapter")');
    await page.keyboard.type('Harbour Bell');
    await page.keyboard.press('Enter');
    await page.waitForFunction((id) => location.hash === `#studio/${id}/02`, msId);
    await page.locator('.desk-host .cm-line').first().click({ position: { x: 12, y: 8 } });
    await page.click('.desk-host .read-foot button:text-is("Insert")');
    await page.waitForSelector('.menu-list button:text-is("Margin note")');
    // Wait past the 250ms tellNow + collapseDuplicateTop window: hash follows to /01 and the menu must stay open.
    await page.waitForFunction((id) => location.hash === `#studio/${id}/01`, msId);
    await page.waitForTimeout(350);
    is(await openMenus.count(), 1, 'Insert menu stayed open while address followed caret to another chapter');
    // Same-project route event without leaving the writing screen also keeps the menu open.
    await page.evaluate(async (id) => {
      const { emit } = await import('/ui/js/bus.js');
      history.replaceState(history.state, '', `#studio/${id}/02`);
      emit('route', { keepScroll: true });
    }, msId);
    is(await openMenus.count(), 1, 'Insert menu stayed open on same-project chapter route');
    // Leaving the writing page (to the project dashboard or another surface) closes the menu at once.
    await page.evaluate((id) => window.AX.go(`#studio/${id}/home`), msId);
    await page.waitForFunction((id) => location.hash === `#studio/${id}/home`, msId);
    is(await openMenus.count(), 0, 'menu closed when moving to Studio home');
    // Return to writing, open Insert again, and verify navigating to Library closes it.
    await page.evaluate((id) => window.AX.go(`#studio/${id}/01`), msId);
    await page.waitForSelector('.desk-host .read-foot button:text-is("Insert")');
    await page.click('.desk-host .read-foot button:text-is("Insert")');
    await page.waitForSelector('.menu-list button:text-is("Margin note")');
    await page.evaluate(() => window.AX.go('#library'));
    await page.waitForFunction(() => location.hash === '#library');
    is(await openMenus.count(), 0, 'menu closed when moving to Library');
  });

  await runner.check('no page errors', async () => is(errors.join(' | '), '', 'errors'));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);

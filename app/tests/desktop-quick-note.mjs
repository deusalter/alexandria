import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

import { loadDesktopConfig } from '../desktop/config.mjs';
import {
  applyQuickNoteShortcutChange,
  computeQuickNoteBounds,
  DEFAULT_QUICK_NOTE_ACCELERATOR,
  formatAcceleratorForDisplay,
  isValidQuickNoteAccelerator,
  normalizeAccelerator,
  normalizeQuickNoteConfig,
  QUICK_NOTE_MAX_HEIGHT,
  QUICK_NOTE_MIN_HEIGHT,
  QUICK_NOTE_WIDTH,
  QuickNoteShortcutManager,
} from '../desktop/quick-note.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { createRunner } from './ui-harness.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, '..');
const MAIN_SCRIPT = path.join(APP_DIR, 'desktop', 'main.mjs');
const require = createRequire(import.meta.url);

function hasElectronBinary() {
  if (process.env.ELECTRON_SKIP_BINARY_DOWNLOAD === '1') return false;
  if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return false;
  try {
    const binPath = require('electron');
    return typeof binPath === 'string' && fs.existsSync(binPath);
  } catch {
    return false;
  }
}

const runner = createRunner();
const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'alex-quicknote-test-'));

try {
  await runner.check('quick-note: accelerator normalization, formatting, and cursor-screen placement', () => {
    assert.equal(normalizeAccelerator('ctrl+alt+n'), 'Control+Alt+N');
    assert.equal(normalizeAccelerator('CmdOrCtrl+Shift+Space'), 'CommandOrControl+Shift+Space');
    assert.equal(isValidQuickNoteAccelerator('a'), false, 'Bare letter must be rejected');
    assert.equal(isValidQuickNoteAccelerator('Shift+A'), false, 'Shift-only must be rejected');
    assert.equal(isValidQuickNoteAccelerator('CommandOrControl+C'), false, 'Bare Copy shortcut must be rejected');
    assert.equal(isValidQuickNoteAccelerator('Control+V'), false, 'Bare Paste shortcut must be rejected');
    assert.equal(isValidQuickNoteAccelerator('CommandOrControl+T'), false, 'Bare New Tab shortcut (Ctrl+T) must be rejected');
    assert.equal(isValidQuickNoteAccelerator('Control+T'), false, 'Control+T must be rejected');
    assert.equal(isValidQuickNoteAccelerator('CommandOrControl+Alt+N'), true);

    assert.equal(formatAcceleratorForDisplay('CommandOrControl+Alt+N', 'win32'), 'Ctrl Alt N');
    assert.equal(formatAcceleratorForDisplay('CommandOrControl+Alt+N', 'darwin'), '⌘ ⌥ N');
    assert.equal(formatAcceleratorForDisplay('', 'win32'), 'Off');

    assert.deepEqual(normalizeQuickNoteConfig(null), { enabled: true, accelerator: DEFAULT_QUICK_NOTE_ACCELERATOR });
    assert.deepEqual(normalizeQuickNoteConfig({ enabled: false, accelerator: '' }), { enabled: false, accelerator: '' });

    const primary = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
    const second = { bounds: { x: 1920, y: 0, width: 1280, height: 800 }, workArea: { x: 1920, y: 0, width: 1280, height: 760 } };

    // Cursor on second screen -> centred horizontally on second screen, top at ~22% of second screen height.
    const b2 = computeQuickNoteBounds({ x: 2200, y: 300 }, [primary, second], primary, { width: QUICK_NOTE_WIDTH, height: QUICK_NOTE_MIN_HEIGHT });
    assert.equal(b2.width, 560);
    assert.equal(b2.height, 200);
    assert.equal(b2.x, 1920 + Math.round((1280 - 560) / 2));
    assert.equal(b2.y, Math.round(760 * 0.22));

    // Height clamps cleanly to 480 max.
    const bTall = computeQuickNoteBounds({ x: 500, y: 200 }, [primary], primary, { width: 560, height: 900 });
    assert.equal(bTall.height, QUICK_NOTE_MAX_HEIGHT);
  });

  await runner.check('quick-note: shortcut manager never steals a key held by another program', () => {
    const takenByOther = new Set(['CommandOrControl+Alt+T']);
    const mine = new Set();
    let unregisteredAll = false;
    const fakeApi = {
      isRegistered: (acc) => takenByOther.has(acc) || mine.has(acc),
      register: (acc) => {
        if (takenByOther.has(acc) || mine.has(acc)) return false;
        mine.add(acc);
        return true;
      },
      unregister: (acc) => {
        mine.delete(acc);
      },
      unregisterAll: () => {
        unregisteredAll = true;
      },
    };

    const mgr = new QuickNoteShortcutManager(fakeApi);
    const r1 = mgr.apply({ enabled: true, accelerator: 'CommandOrControl+Alt+N' }, () => {});
    assert.equal(r1.registered, true);
    assert.equal(r1.taken, false);
    assert.equal(mine.has('CommandOrControl+Alt+N'), true);

    // Trying to claim a shortcut already held by another program fails cleanly without dropping our working one.
    const rTaken = mgr.apply({ enabled: true, accelerator: 'CommandOrControl+Alt+T' }, () => {});
    assert.equal(rTaken.registered, false);
    assert.equal(rTaken.taken, true);
    assert.equal(rTaken.error, 'Taken by another program.');
    assert.equal(takenByOther.has('CommandOrControl+Alt+T'), true);
    assert.equal(mine.has('CommandOrControl+Alt+N'), true, 'Previous working shortcut must remain registered when new key is taken');

    // Suspending during Settings capture releases the shortcut, allows re-binding the same key, and restores on failure or resume.
    mgr.suspend();
    assert.equal(mine.has('CommandOrControl+Alt+N'), false, 'suspend() must temporarily unregister our shortcut');
    const rTakenWhileSuspended = mgr.apply({ enabled: true, accelerator: 'CommandOrControl+Alt+T' }, () => {});
    assert.equal(rTakenWhileSuspended.taken, true);
    assert.equal(mine.has('CommandOrControl+Alt+N'), true, 'Failed bind after suspend must restore previous working shortcut');

    mgr.suspend();
    assert.equal(mine.has('CommandOrControl+Alt+N'), false);
    const rSameWhileSuspended = mgr.apply({ enabled: true, accelerator: 'CommandOrControl+Alt+N' }, () => {});
    assert.equal(rSameWhileSuspended.registered, true);
    assert.equal(rSameWhileSuspended.taken, false);
    assert.equal(mine.has('CommandOrControl+Alt+N'), true);

    mgr.suspend();
    assert.equal(mine.has('CommandOrControl+Alt+N'), false);
    const rResumed = mgr.resume();
    assert.equal(rResumed.registered, true);
    assert.equal(mine.has('CommandOrControl+Alt+N'), true, 'resume() must re-register the suspended shortcut');

    // Startup taken default notice must survive a subsequent rejected bind (either another taken key or reserved Ctrl+T).
    const takenDefaultSet = new Set([DEFAULT_QUICK_NOTE_ACCELERATOR, 'CommandOrControl+Alt+T']);
    const takenApi = {
      isRegistered: (acc) => takenDefaultSet.has(acc),
      register: () => false,
      unregister: () => {},
    };
    const takenMgr = new QuickNoteShortcutManager(takenApi);
    const startupStatus = takenMgr.apply({ enabled: true, accelerator: DEFAULT_QUICK_NOTE_ACCELERATOR }, () => {});
    assert.equal(startupStatus.taken, true);
    assert.equal(startupStatus.error, 'Taken by another program.');
    const afterTakenBind = applyQuickNoteShortcutChange({
      prevCfg: { enabled: true, accelerator: DEFAULT_QUICK_NOTE_ACCELERATOR },
      prevStatus: startupStatus,
      nextOpts: { enabled: true, accelerator: 'CommandOrControl+Alt+T' },
      manager: takenMgr,
      onTrigger: () => {},
    });
    assert.equal(afterTakenBind.nextCfgToSave, null);
    assert.equal(afterTakenBind.storedStatus.taken, true, 'Startup taken state must be preserved after a rejected bind');
    assert.equal(afterTakenBind.storedStatus.error, 'Taken by another program.');
    const afterReservedBind = applyQuickNoteShortcutChange({
      prevCfg: { enabled: true, accelerator: DEFAULT_QUICK_NOTE_ACCELERATOR },
      prevStatus: afterTakenBind.storedStatus,
      nextOpts: { enabled: true, accelerator: 'CommandOrControl+T' },
      manager: takenMgr,
      onTrigger: () => {},
    });
    assert.equal(afterReservedBind.nextCfgToSave, null);
    assert.equal(afterReservedBind.storedStatus.taken, true, 'Startup taken state must survive reserved Ctrl+T rejection');
    assert.equal(afterReservedBind.response.error, 'Choose another key combination.');

    // Turning off unregisters without calling unregisterAll.
    const rOff = mgr.apply({ enabled: false, accelerator: '' }, () => {});
    assert.equal(rOff.enabled, false);
    assert.equal(rOff.registered, false);
    assert.equal(mine.has('CommandOrControl+Alt+N'), false);
    assert.equal(unregisteredAll, false);
  });

  const waitFor = async (done, what, ms = 15000) => {
    const end = Date.now() + ms;
    while (!(await done())) {
      assert.ok(Date.now() < end, `timed out: ${what}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  };

  if (hasElectronBinary()) {
    await runner.check('quick-note live: Settings key change/off, save to daybook on Esc, ignore whitespace, and flush on quit', async () => {
      const archiveDir = path.join(tempRoot, 'qn-archive');
      const udDir = path.join(tempRoot, 'qn-ud');
      await ensureArchiveLayout(archiveDir);
      const ordinary = path.join(archiveDir, 'memory', 'notes', 'Harbour.md');
      await fsp.mkdir(path.dirname(ordinary), { recursive: true });
      await fsp.writeFile(ordinary, '# Harbour\n\nA boat at anchor.\n');

      const env = { ...process.env, ALEXANDRIA_HIDE_WINDOW: '1' };
      delete env.ELECTRON_RUN_AS_NODE;
      delete env.ALEXANDRIA_ARCHIVE;

      const appInst = await electron.launch({
        executablePath: require('electron'),
        args: [MAIN_SCRIPT, '--archive', archiveDir, '--user-data-dir', udDir],
        cwd: APP_DIR,
        env,
        timeout: 60000,
      });
      const proc = appInst.process();

      try {
        const mainPage = await appInst.firstWindow({ timeout: 45000 });
        await mainPage.waitForFunction(() => Boolean(window.ALEXANDRIA?.meta?.live), null, { timeout: 45000, polling: 25 });

        // 1. Settings -> Keys shows "Note from anywhere"; listening suspends global shortcut so pressing the current key
        //    captures it instead of opening the slip; Ctrl+T is rejected; startup taken notice survives rejected binds; Backspace switches Off.
        await mainPage.evaluate(() => { window.location.hash = '#settings/keys'; });
        const rowBtn = mainPage.locator('.set-keys .set-line button.word').first();
        await rowBtn.waitFor({ state: 'visible', timeout: 25000 });

        // Clicking enters capture mode ("Press keys…") and suspends the global shortcut; pressing Escape resumes it.
        const initialAcc = await mainPage.evaluate(() => window.alexandriaDesktop.getQuickNoteShortcut());
        if (initialAcc && initialAcc.registered) {
          await rowBtn.click();
          await waitFor(
            () => appInst.evaluate(({ globalShortcut }, acc) => !globalShortcut.isRegistered(acc), initialAcc.accelerator),
            'global shortcut suspended while Settings -> Keys is listening'
          );
          await mainPage.keyboard.press('Escape');
          await waitFor(
            () => appInst.evaluate(({ globalShortcut }, acc) => globalShortcut.isRegistered(acc), initialAcc.accelerator),
            'global shortcut resumed after Escape'
          );
        }

        // Pressing Ctrl+T while listening is refused without turning the shortcut off.
        await rowBtn.click();
        await mainPage.keyboard.press('Control+t');
        await waitFor(
          () => mainPage.evaluate(() => (document.querySelector('.set-keys .set-line [role="status"]')?.textContent || '').includes('Choose another')),
          'Ctrl+T rejected in Settings -> Keys'
        );

        await rowBtn.click();
        await mainPage.keyboard.press('Backspace');
        await mainPage.waitForFunction(
          () => document.querySelector('.set-keys .set-line button.word')?.textContent.trim() === 'Off',
          null,
          { timeout: 15000, polling: 25 }
        );
        const cfgOff = await loadDesktopConfig(udDir);
        assert.equal(cfgOff.quickNote.enabled, false);

        // 1b. Open Notes -> Daybook so we verify live daybook updates without reload.
        await mainPage.evaluate(() => { window.location.hash = '#human-memory/daybook'; });
        await mainPage.waitForFunction(
          () => Boolean(document.querySelector('.db')),
          null,
          { timeout: 25000, polling: 25 }
        );

        // 2. Open quick-note sheet, write a note, press Esc -> saves to memory/yours/ AND appears live in the open daybook!
        const qnWinPromise = appInst.waitForEvent('window', { timeout: 30000 });
        await mainPage.evaluate(() => window.alexandriaDesktop.openQuickNote());
        const qnPage = await qnWinPromise;
        await qnPage.locator('#qn-body').waitFor({ state: 'visible', timeout: 20000 });

        const dateText = (await qnPage.locator('#qn-date').textContent()).trim();
        assert.match(dateText, /^\d{1,2} [A-Z][a-z]+ \d{4}$/, `Expected long date at foot, got: ${dateText}`);

        // Verify textarea grows up to 480px on long notes, scrolls cleanly, and never runs behind the date footer.
        const longNote = Array.from({ length: 24 }, (_, i) => `Line ${i + 1}: soundings along the headland.`).join('\n');
        await qnPage.locator('#qn-body').fill(longNote);
        await waitFor(
          () => qnPage.evaluate((h) => Math.abs(window.innerHeight - h) <= 1, QUICK_NOTE_MAX_HEIGHT),
          'long note window grows to 480px'
        );
        const layout = await qnPage.evaluate(() => {
          const ta = document.getElementById('qn-body');
          const foot = document.querySelector('.qn-foot');
          const taRect = ta.getBoundingClientRect();
          const footRect = foot.getBoundingClientRect();
          return {
            winH: window.innerHeight,
            scrolls: ta.scrollHeight > ta.clientHeight,
            taBottom: taRect.bottom,
            footTop: footRect.top,
          };
        });
        assert.ok(Math.abs(layout.winH - QUICK_NOTE_MAX_HEIGHT) <= 1, `Long note window must cap at 480px, got ${layout.winH}`);
        assert.equal(layout.scrolls, true, 'Long note textarea must scroll at 480px');
        assert.ok(layout.taBottom <= layout.footTop + 1, 'Textarea must never overlap or run behind the date footer');

        await qnPage.locator('#qn-body').fill('First quick note captured from anywhere.');
        await qnPage.locator('#qn-body').press('Escape');

        const yoursDir = path.join(archiveDir, 'memory', 'yours');
        const deadline = Date.now() + 15000;
        let files = [];
        while (Date.now() < deadline) {
          files = (await fsp.readdir(yoursDir).catch(() => [])).filter((f) => f.endsWith('.md'));
          if (files.length >= 1) break;
          await new Promise((r) => setTimeout(r, 50));
        }
        assert.equal(files.length, 1, 'Quick note must create one daybook entry on disk');
        const savedBody = await fsp.readFile(path.join(yoursDir, files[0]), 'utf8');
        assert.ok(savedBody.includes('First quick note captured from anywhere.'));

        // Verify the open daybook updates live without reloading or navigating away!
        await mainPage.waitForFunction(
          () => (document.querySelector('.db')?.innerText || '').includes('First quick note captured from anywhere.'),
          null,
          { timeout: 15000, polling: 50 }
        );

        // 2b. Save a second slip and verify BOTH slips appear live in the open daybook.
        await mainPage.evaluate(() => window.alexandriaDesktop.openQuickNote());
        await qnPage.locator('#qn-body').fill('Second slip appears beside the first.');
        await qnPage.locator('#qn-body').press('Escape');
        await mainPage.waitForFunction(
          () => {
            const text = document.querySelector('.db')?.innerText || '';
            return text.includes('First quick note captured from anywhere.') && text.includes('Second slip appears beside the first.');
          },
          null,
          { timeout: 15000, polling: 50 }
        );

        // 3. Only spaces + Esc -> writes nothing new.
        await mainPage.evaluate(() => window.alexandriaDesktop.openQuickNote());
        await qnPage.locator('#qn-body').fill('    \n  ');
        await qnPage.locator('#qn-body').press('Escape');
        await new Promise((r) => setTimeout(r, 250));
        const afterSpaces = (await fsp.readdir(yoursDir)).filter((f) => f.endsWith('.md'));
        assert.equal(afterSpaces.length, 2, 'Whitespace-only quick note must not create a file');

        // Keep an ordinary note open while the next slip is written.
        await mainPage.evaluate(() => { window.location.hash = '#human-memory/n/Harbour.md'; });
        await mainPage.locator('#main').getByText('A boat at anchor.', { exact: true }).first().waitFor();

        // 3b. Closing a long slip with Alt+F4 and calling it back keeps its height.
        const slipHeight = () => appInst.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('quick-note')).getBounds().height);
        await mainPage.evaluate(() => window.alexandriaDesktop.openQuickNote());
        await qnPage.locator('#qn-body').fill(longNote);
        // A scaled screen rounds by a pixel.
        const tall = async () => Math.abs((await slipHeight()) - QUICK_NOTE_MAX_HEIGHT) <= 1;
        await waitFor(tall, 'long slip at full height');
        await appInst.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('quick-note')).close());
        await mainPage.evaluate(() => window.alexandriaDesktop.openQuickNote());
        assert.ok(await tall(), 'the slip comes back as tall as its words');
        assert.equal(await qnPage.locator('#qn-body').inputValue(), longNote);

        // 3b2. Editing the beginning of a quick note while POST /api/memory is in flight updates the same entry in place (1 file, not 2).
        const filesBeforePrefixEdit = (await fsp.readdir(yoursDir)).filter((f) => f.endsWith('.md')).length;
        let releasePrefix;
        const heldPrefix = new Promise((r) => { releasePrefix = r; });
        let prefixPosted;
        const prefixPostSeen = new Promise((r) => { prefixPosted = r; });
        await qnPage.route('**/api/memory', async (route) => {
          if (route.request().method() === 'POST') {
            prefixPosted();
            await heldPrefix;
          }
          await route.continue();
        });
        await qnPage.locator('#qn-body').fill('original ending.');
        await qnPage.locator('#qn-body').press('Escape');
        await prefixPostSeen;
        // Insert text at the start while POST is still pending.
        await qnPage.locator('#qn-body').fill('Inserted beginning, original ending.');
        releasePrefix();
        await waitFor(
          async () => (await qnPage.locator('#qn-body').inputValue()) === '',
          'prefix-edited quick note finishes saving and clears'
        );
        await qnPage.unroute('**/api/memory');
        const filesAfterPrefixEdit = (await fsp.readdir(yoursDir)).filter((f) => f.endsWith('.md'));
        assert.equal(
          filesAfterPrefixEdit.length,
          filesBeforePrefixEdit + 1,
          'Editing the beginning of a quick note during a slow save must update the same entry instead of creating two'
        );
        const prefixAll = (await Promise.all(filesAfterPrefixEdit.map((f) => fsp.readFile(path.join(yoursDir, f), 'utf8')))).join('\n');
        assert.ok(prefixAll.includes('Inserted beginning, original ending.'), 'Updated prefix text must be saved on disk');

        assert.ok(await mainPage.locator('#main').getByText('A boat at anchor.', { exact: true }).first().isVisible());
        assert.equal(await fsp.readFile(ordinary, 'utf8'), '# Harbour\n\nA boat at anchor.\n');
        await mainPage.evaluate(() => { window.location.hash = '#human-memory/daybook'; });
        await mainPage.waitForFunction(() => document.querySelector('.db')?.innerText.includes('Inserted beginning, original ending.'));

        // 3b3. Other words put in their place during a slow save are another note: both are kept.
        let releaseOther;
        const heldOther = new Promise((r) => { releaseOther = r; });
        let otherPosted;
        const otherPostSeen = new Promise((r) => { otherPosted = r; });
        await qnPage.route('**/api/memory', async (route) => {
          if (route.request().method() === 'POST') {
            otherPosted();
            await heldOther;
          }
          await route.continue();
        });
        await mainPage.evaluate(() => window.alexandriaDesktop.openQuickNote());
        await qnPage.locator('#qn-body').fill('Call the dentist about Thursday.');
        await qnPage.locator('#qn-body').press('Escape');
        await otherPostSeen;
        await qnPage.locator('#qn-body').fill('A line for chapter two: the tide turned.');
        releaseOther();
        await waitFor(
          async () => (await qnPage.locator('#qn-body').inputValue()) === '',
          'the second note saves after the first'
        );
        await qnPage.unroute('**/api/memory');
        const both = (await Promise.all((await fsp.readdir(yoursDir)).filter((f) => f.endsWith('.md'))
          .map((f) => fsp.readFile(path.join(yoursDir, f), 'utf8')))).join('\n');
        assert.ok(both.includes('Call the dentist about Thursday.'), 'a saved note is not written over by another');
        assert.ok(both.includes('A line for chapter two: the tide turned.'), 'the other note is saved too');

        // 3b4. Another note that begins with the same letters is saved whole, and the first stays.
        let releaseSam;
        const heldSam = new Promise((r) => { releaseSam = r; });
        let samPosted;
        const samPostSeen = new Promise((r) => { samPosted = r; });
        await qnPage.route('**/api/memory', async (route) => {
          if (route.request().method() === 'POST') {
            samPosted();
            await heldSam;
          }
          await route.continue();
        });
        await mainPage.evaluate(() => window.alexandriaDesktop.openQuickNote());
        await qnPage.locator('#qn-body').fill('Call Sam');
        await qnPage.locator('#qn-body').press('Escape');
        await samPostSeen;
        await qnPage.locator('#qn-body').fill('Call Samantha about the lease');
        releaseSam();
        await waitFor(
          async () => (await qnPage.locator('#qn-body').inputValue()) === '',
          'the longer note saves after the short one'
        );
        await qnPage.unroute('**/api/memory');
        const sams = (await Promise.all((await fsp.readdir(yoursDir)).filter((f) => f.endsWith('.md'))
          .map((f) => fsp.readFile(path.join(yoursDir, f), 'utf8')))).join('\n');
        assert.ok(sams.includes('Call Samantha about the lease'), 'the second note keeps its beginning');
        assert.ok(/Call Sam(?!antha)/.test(sams), 'the first note is still there');

        // 3b3. Choosing Stay in the main window's "Unsaved writing" dialog leaves an open slip editable (not stuck read-only).
        await mainPage.evaluate(() => window.alexandriaDesktop.openQuickNote());
        await qnPage.locator('#qn-body').fill('');
        await mainPage.evaluate(() => {
          const ta = document.createElement('textarea');
          ta.id = 'test-unsaved-composer';
          ta.style.cssText = 'position:absolute;top:10px;left:10px;width:40px;height:20px;z-index:9999;';
          document.body.appendChild(ta);
        });
        await mainPage.locator('#test-unsaved-composer').waitFor({ state: 'visible', timeout: 5000 });
        await mainPage.locator('#test-unsaved-composer').fill('unsaved words in main window');
        // The system asks, and is stubbed: as when the page cannot draw them (desktop/ask.mjs); the page's own box has its checks in desktop-questions.
        await appInst.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.webContents.emit('did-navigate'); });
        await appInst.evaluate(({ dialog }) => {
          globalThis.__origShowBoxSync = dialog.showMessageBoxSync;
          globalThis.__stayPromptCount = 0;
          dialog.showMessageBoxSync = () => {
            globalThis.__stayPromptCount++;
            return 1; // choose "Stay"
          };
        });
        await appInst.evaluate(({ BrowserWindow }) => {
          const mainWin = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('quick-note'));
          if (mainWin) mainWin.close();
        });
        await waitFor(
          () => appInst.evaluate(() => globalThis.__stayPromptCount >= 1),
          'Unsaved writing prompt shown on close'
        );
        await waitFor(
          async () => !(await qnPage.evaluate(() => document.getElementById('qn-body').readOnly)),
          'quick-note slip stays editable after choosing Stay in Unsaved writing'
        );
        await mainPage.evaluate(() => document.getElementById('test-unsaved-composer')?.remove());
        await appInst.evaluate(({ dialog }) => {
          if (globalThis.__origShowBoxSync) dialog.showMessageBoxSync = globalThis.__origShowBoxSync;
        });

        // 3c. Esc during a slow save followed by a called-off quit must clear wantHideAfterSave and leave the slip editable and open.
        let releaseEsc;
        const heldEsc = new Promise((r) => { releaseEsc = r; });
        let escPostSeenResolve;
        const escPostSeen = new Promise((r) => { escPostSeenResolve = r; });
        await qnPage.route('**/api/memory', async (route) => {
          if (route.request().method() === 'POST') {
            escPostSeenResolve();
            await heldEsc;
          }
          await route.continue();
        });
        let hideCount = 0;
        await appInst.evaluate(({ ipcMain }) => {
          globalThis.__qnHideCount = 0;
          globalThis.__qnHideListener = () => { globalThis.__qnHideCount++; };
          ipcMain.on('quick-note:hide', globalThis.__qnHideListener);
        });
        await qnPage.locator('#qn-body').fill('Escaped during slow save.');
        await qnPage.locator('#qn-body').press('Escape');
        await escPostSeen;
        await appInst.evaluate(({ app }) => { setTimeout(() => app.quit(), 20); });
        const readOnly = () => qnPage.evaluate(() => document.getElementById('qn-body').readOnly);
        await waitFor(readOnly, 'slip held while quitting (Esc + slow save)');
        await waitFor(async () => !(await readOnly()), 'slip editable once the quit is called off (Esc + slow save)');
        // Keep typing while the first slow save finishes: the slip must NOT auto-hide because onStayed cleared wantHideAfterSave.
        await qnPage.locator('#qn-body').fill('Escaped during slow save.\nStill typing after staying.');
        releaseEsc();
        await waitFor(
          async () => (await qnPage.locator('#qn-body').inputValue()) === 'Still typing after staying.',
          'first slow save settled while keeping newly typed text'
        );
        await new Promise((r) => setTimeout(r, 200));
        hideCount = await appInst.evaluate(({ ipcMain }) => {
          if (globalThis.__qnHideListener) ipcMain.removeListener('quick-note:hide', globalThis.__qnHideListener);
          return globalThis.__qnHideCount;
        });
        assert.equal(hideCount, 0, 'Slip must not hide while user is still typing after quit was called off');
        await qnPage.unroute('**/api/memory');
        await qnPage.locator('#qn-body').press('Escape');
        await waitFor(async () => (await qnPage.locator('#qn-body').inputValue()) === '', 'remaining typed note saved');

        // 3d. A save too slow for quitting calls the quit off and leaves the slip editable.
        let release;
        const held = new Promise((r) => { release = r; });
        await qnPage.route('**/api/memory', async (route) => { await held; await route.continue(); });
        await qnPage.locator('#qn-body').fill('Third note, slow to save.');
        await appInst.evaluate(({ app }) => { setTimeout(() => app.quit(), 20); });
        await waitFor(readOnly, 'slip held while quitting');
        await waitFor(async () => !(await readOnly()), 'slip editable once the quit is called off');

        // 4. Add words and quit again while that save is still out: quit holds until all of it is saved.
        await qnPage.locator('#qn-body').fill('Third note, slow to save.\nAdded after quitting was called off.');
        await appInst.evaluate(({ app }) => { setTimeout(() => app.quit(), 20); });
        await waitFor(readOnly, 'slip held while quitting again');
        release();

        const exited = await new Promise((resolve) => {
          if (proc.exitCode !== null) return resolve(true);
          const t = setTimeout(() => resolve(false), 30000);
          proc.once('exit', () => { clearTimeout(t); resolve(true); });
        });
        assert.equal(exited, true, 'App must exit cleanly without hanging on hidden quick-note window');

        const finalFiles = (await fsp.readdir(yoursDir)).filter((f) => f.endsWith('.md'));
        assert.equal(finalFiles.length, 11, 'All quick notes (including prefix-edited single entry and last quit flush) must be saved');
        const allText = (await Promise.all(finalFiles.map((f) => fsp.readFile(path.join(yoursDir, f), 'utf8')))).join('\n');
        assert.ok(allText.includes('Third note, slow to save.'));
        assert.ok(allText.includes('Added after quitting was called off.'), 'words added after a called-off quit are saved');
      } finally {
        if (proc && proc.exitCode === null) await appInst.close().catch(() => {});
      }
    });
  } else {
    console.log('SKIP quick-note live: needs Electron and a screen (windows-desktop.yml runs it)');
  }
} finally {
  await fsp.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
}

const failed = runner.finish();
process.exit(failed ? 1 : 0);

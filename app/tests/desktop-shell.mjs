import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import {
  clearRecentFiles,
  loadDesktopConfig,
  pruneMissingRecentFiles,
  recordRecentFile,
  saveDesktopConfig,
} from '../desktop/config.mjs';
import {
  extractDocumentPathsFromArgv,
  importDocumentViaServer,
  isSupportedDocumentPath,
  sanitizeHeaderFilename,
} from '../desktop/file-open.mjs';
import { buildApplicationMenuTemplate, buildContextMenuTemplate } from '../desktop/menu.mjs';
import { RecoveryStore } from '../desktop/recovery.mjs';
import {
  getSecureWebPreferences,
  hardenSession,
  hardenWebContents,
  isAllowedNetworkRequest,
  isAllowedOrigin,
  isSafeExternalUrl,
} from '../desktop/security.mjs';
import { applySpellcheckSettings, resolveSpellLanguages } from '../desktop/spelling.mjs';
import {
  loadWindowState,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  resolveWindowBounds,
  saveWindowState,
} from '../desktop/window-state.mjs';
import { startServer } from '../server/index.mjs';
import { createRunner, createSampleEpub } from './ui-harness.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, '..');
const LAUNCH_SCRIPT = path.join(APP_DIR, 'desktop', 'launch.mjs');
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

function runDesktopSmoke(args = []) {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [LAUNCH_SCRIPT, '--smoke-test', ...args], {
      cwd: APP_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (d) => { stdout += d.toString(); });
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error(`Desktop smoke test timed out. stderr: ${stderr}`));
    }, 30000);
    proc.on('close', (code) => {
      clearTimeout(timer);
      const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
      let json = null;
      for (let i = lines.length - 1; i >= 0; i--) {
        try {
          json = JSON.parse(lines[i]);
          break;
        } catch {
          // Skip non-JSON diagnostic lines.
        }
      }
      resolve({ code, json, stdout, stderr });
    });
  });
}

const runner = createRunner();
const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'alex-desktop-test-'));

try {
  await runner.check('security: strict webPreferences and URL allowlists', () => {
    const prefs = getSecureWebPreferences('/fake/preload.cjs');
    assert.equal(prefs.sandbox, true);
    assert.equal(prefs.contextIsolation, true);
    assert.equal(prefs.nodeIntegration, false);
    assert.equal(prefs.nodeIntegrationInWorker, false);
    assert.equal(prefs.nodeIntegrationInSubFrames, false);
    assert.equal(prefs.webSecurity, true);
    assert.equal(prefs.allowRunningInsecureContent, false);
    assert.equal(prefs.webviewTag, false);
    assert.equal(prefs.navigateOnDragDrop, false);
    assert.equal(prefs.spellcheck, true);

    const origins = ['http://127.0.0.1:4181'];
    assert.equal(isAllowedOrigin('http://127.0.0.1:4181/ui/index.html', origins), true);
    assert.equal(isAllowedOrigin('http://127.0.0.1:9999/', origins), false);
    assert.equal(isAllowedOrigin('https://example.com/', origins), false);
    assert.equal(isAllowedOrigin('file:///C:/Windows/win.ini', origins), false);

    assert.equal(isSafeExternalUrl('https://example.com/docs'), true);
    assert.equal(isSafeExternalUrl('http://example.com'), true);
    assert.equal(isSafeExternalUrl('mailto:reader@example.com'), true);
    assert.equal(isSafeExternalUrl('file:///etc/passwd'), false);
    assert.equal(isSafeExternalUrl('javascript:alert(1)'), false);

    assert.equal(isAllowedNetworkRequest('http://127.0.0.1:4181/api/corpus.js', { allowedOrigins: origins, resourceType: 'script' }), true);
    assert.equal(isAllowedNetworkRequest('https://evil.example/tracker.js', { allowedOrigins: origins, resourceType: 'script' }), false);
    assert.equal(isAllowedNetworkRequest('data:image/png;base64,AA==', { allowedOrigins: origins, resourceType: 'image' }), true);
    assert.equal(isAllowedNetworkRequest('data:text/html,<h1>x</h1>', { allowedOrigins: origins, resourceType: 'mainFrame' }), false);
    assert.equal(isAllowedNetworkRequest('devtools://devtools/bundled/inspector.html', { allowedOrigins: origins, allowDevTools: false }), false);
    assert.equal(isAllowedNetworkRequest('devtools://devtools/bundled/inspector.html', { allowedOrigins: origins, allowDevTools: true }), true);
  });

  await runner.check('security: hardenSession and hardenWebContents refuse permissions, remote content, webviews, and open external links', () => {
    let permReqHandler = null;
    let permCheckHandler = null;
    let reqFilter = null;
    const fakeSession = {
      setPermissionRequestHandler(fn) { permReqHandler = fn; },
      setPermissionCheckHandler(fn) { permCheckHandler = fn; },
      webRequest: { onBeforeRequest(fn) { reqFilter = fn; } },
    };
    hardenSession(fakeSession, { getAllowedOrigins: () => ['http://127.0.0.1:5000'], allowDevTools: false });

    let granted = null;
    permReqHandler({}, 'media', (v) => { granted = v; });
    assert.equal(granted, false);
    assert.equal(permCheckHandler({}, 'geolocation'), false);

    let remoteDecision = null;
    reqFilter({ url: 'https://cdn.example.com/a.js', resourceType: 'script' }, (d) => { remoteDecision = d; });
    assert.equal(remoteDecision.cancel, true);

    let localDecision = null;
    reqFilter({ url: 'http://127.0.0.1:5000/ui/index.html', resourceType: 'mainFrame' }, (d) => { localDecision = d; });
    assert.equal(localDecision.cancel, false);

    const listeners = {};
    let openHandler = null;
    const openedExternals = [];
    const fakeWc = {
      setWindowOpenHandler(fn) { openHandler = fn; },
      on(evt, fn) { listeners[evt] = fn; },
    };
    hardenWebContents(fakeWc, {
      getAllowedOrigins: () => ['http://127.0.0.1:5000'],
      openExternal: (u) => openedExternals.push(u),
    });

    const popup = openHandler({ url: 'https://example.org/book' });
    assert.deepEqual(popup, { action: 'deny' });
    assert.deepEqual(openedExternals, ['https://example.org/book']);

    let navPrevented = false;
    listeners['will-navigate']({ preventDefault() { navPrevented = true; } }, 'file:///C:/secret.txt');
    assert.equal(navPrevented, true);
    assert.equal(openedExternals.length, 1, 'file:// must not be passed to shell.openExternal');

    let wvPrevented = false;
    listeners['will-attach-webview']({ preventDefault() { wvPrevented = true; } });
    assert.equal(wvPrevented, true);
  });

  await runner.check('window-state: remembers multi-monitor placement and recovers when a monitor is disconnected', async () => {
    const primary = { workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
    const secondary = { workArea: { x: 1920, y: 0, width: 2560, height: 1400 } };

    // Valid position on secondary monitor is preserved.
    const onSecond = resolveWindowBounds(
      { x: 2100, y: 120, width: 1400, height: 900, isMaximized: false, isFullScreen: false },
      [primary, secondary],
      primary
    );
    assert.equal(onSecond.x, 2100);
    assert.equal(onSecond.y, 120);
    assert.equal(onSecond.width, 1400);
    assert.equal(onSecond.height, 900);

    // After secondary monitor is unplugged, window moves safely onto primary monitor.
    const recovered = resolveWindowBounds(
      { x: 2100, y: 120, width: 1400, height: 900 },
      [primary],
      primary
    );
    assert.ok(recovered.x >= 0 && recovered.x + recovered.width <= primary.workArea.width);
    assert.ok(recovered.y >= 0 && recovered.y + recovered.height <= primary.workArea.height);

    // Undersized bounds are clamped up to minimum.
    const clamped = resolveWindowBounds({ x: 40, y: 40, width: 200, height: 150 }, [primary], primary);
    assert.equal(clamped.width, MIN_WINDOW_WIDTH);
    assert.equal(clamped.height, MIN_WINDOW_HEIGHT);

    // Disk round-trip is atomic and reliable.
    const udDir = path.join(tempRoot, 'ud-win');
    await saveWindowState(udDir, { x: 120, y: 80, width: 1280, height: 800, isMaximized: true, isFullScreen: false });
    const loaded = await loadWindowState(udDir);
    assert.equal(loaded.x, 120);
    assert.equal(loaded.width, 1280);
    assert.equal(loaded.isMaximized, true);
  });

  await runner.check('config: atomic persistence, deduped recent files, and corrupt file resilience', async () => {
    const udDir = path.join(tempRoot, 'ud-cfg');
    const epubA = path.join(tempRoot, 'a.epub');
    const epubB = path.join(tempRoot, 'b.epub');
    await fsp.writeFile(epubA, 'stub');

    let cfg = await loadDesktopConfig(udDir);
    cfg = recordRecentFile(cfg, epubA);
    cfg = recordRecentFile(cfg, epubB);
    cfg = recordRecentFile(cfg, epubA); // moves to top, no duplicate
    assert.equal(cfg.recentFiles.length, 2);
    assert.equal(cfg.recentFiles[0], path.resolve(epubA));

    await saveDesktopConfig(udDir, cfg);
    const reloaded = await loadDesktopConfig(udDir);
    assert.deepEqual(reloaded.recentFiles, cfg.recentFiles);

    const pruned = await pruneMissingRecentFiles(reloaded);
    assert.deepEqual(pruned.recentFiles, [path.resolve(epubA)]);

    const cleared = clearRecentFiles(pruned);
    assert.deepEqual(cleared.recentFiles, []);

    // Corrupt config falls back cleanly.
    await fsp.writeFile(path.join(udDir, 'desktop-config.json'), '{not valid json', 'utf8');
    const fallback = await loadDesktopConfig(udDir);
    assert.equal(fallback.version, 1);
    assert.deepEqual(fallback.recentFiles, []);
  });

  await runner.check('spelling: matches person OS locale and honors explicit selection', () => {
    const avail = ['en-US', 'en-GB', 'fr', 'de', 'es'];
    assert.deepEqual(
      resolveSpellLanguages({ preferredLocales: ['en-GB', 'en-US'], availableLanguages: avail }),
      ['en-GB', 'en-US']
    );
    assert.deepEqual(
      resolveSpellLanguages({ preferredLocales: ['fr-CA'], availableLanguages: avail }),
      ['fr']
    );
    assert.deepEqual(
      resolveSpellLanguages({ preferredLocales: ['ja-JP'], availableLanguages: avail }),
      ['en-US']
    );
    assert.deepEqual(
      resolveSpellLanguages({ preferredLocales: ['en-US'], availableLanguages: avail, savedLanguages: ['de'] }),
      ['de']
    );

    let enabledSet = null;
    let langsSet = null;
    const fakeSession = {
      availableSpellCheckerLanguages: avail,
      setSpellCheckerEnabled(v) { enabledSet = v; },
      setSpellCheckerLanguages(v) { langsSet = v; },
    };
    const res = applySpellcheckSettings(fakeSession, { enabled: true, preferredLocales: ['en-GB'] });
    assert.equal(enabledSet, true);
    assert.deepEqual(langsSet, ['en-GB']);
    assert.deepEqual(res.languages, ['en-GB']);
  });

  await runner.check('file-open: extracts EPUB/PDF argv paths and imports EPUB via local server', async () => {
    assert.equal(isSupportedDocumentPath('Moby.EPUB'), true);
    assert.equal(isSupportedDocumentPath('paper.pdf'), true);
    assert.equal(isSupportedDocumentPath('notes.txt'), false);

    const extracted = extractDocumentPathsFromArgv(
      ['--archive', '/tmp/ignored.epub', '--smoke-test', 'books/first.epub', 'papers/study.pdf', 'readme.md'],
      tempRoot
    );
    assert.equal(extracted.length, 2);
    assert.ok(extracted[0].endsWith('first.epub'));
    assert.ok(extracted[1].endsWith('study.pdf'));
    assert.equal(sanitizeHeaderFilename('dir/café-book.epub'), 'caf_-book.epub');

    // End-to-end import against real local server.
    const archiveDir = path.join(tempRoot, 'import-archive');
    const epubPath = path.join(tempRoot, 'northern.epub');
    await fsp.writeFile(epubPath, createSampleEpub({ title: 'Northern Soundings', author: 'Clara Fenwick' }));

    const server = await startServer({ archiveDir, port: 0 });
    try {
      const origin = `http://${server.host}:${server.port}`;
      const imported = await importDocumentViaServer({ filePath: epubPath, serverOrigin: origin });
      assert.ok(imported.work && imported.work.id);
      assert.equal(imported.work.title, 'Northern Soundings');

      // Non-EPUB / corrupt PDF returns honest server error without crashing.
      const fakePdf = path.join(tempRoot, 'not-yet.pdf');
      await fsp.writeFile(fakePdf, '%PDF-1.4\nstub\n');
      await assert.rejects(
        () => importDocumentViaServer({ filePath: fakePdf, serverOrigin: origin }),
        /./
      );
    } finally {
      await server.close();
    }
  });

  await runner.check('recovery: persists drafts atomically across unclean exit and logs crashes', async () => {
    const udDir = path.join(tempRoot, 'ud-recovery');
    const archiveDir = path.join(tempRoot, 'recovery-archive');
    const store1 = new RecoveryStore(udDir);
    await store1.init();

    assert.equal(await store1.wasUncleanShutdown(), false);
    await store1.markSessionStart(archiveDir);
    await store1.saveDraft(archiveDir, 'studio:ms-test/01', {
      title: 'Chapter One',
      text: 'The tide turned before dawn.',
      route: '#studio/ms-test/01',
    });

    // Simulate process crash (no markCleanShutdown).
    const store2 = new RecoveryStore(udDir);
    await store2.init();
    assert.equal(await store2.wasUncleanShutdown(), true);
    const recovered = store2.getDraftsForArchiveSync(archiveDir);
    assert.ok(recovered['studio:ms-test/01']);
    assert.equal(recovered['studio:ms-test/01'].text, 'The tide turned before dawn.');

    await store2.recordCrash({ kind: 'render-process-gone', reason: 'crashed', exitCode: 1, route: 'studio' });
    const logText = await fsp.readFile(store2.crashLogPath, 'utf8');
    assert.ok(logText.includes('"render-process-gone"'));
    assert.ok(!logText.includes('The tide turned'), 'Crash log must never contain user prose');

    await store2.clearDraft(archiveDir, 'studio:ms-test/01');
    assert.deepEqual(await store2.getDraftsForArchive(archiveDir), {});
    await store2.markCleanShutdown();
    assert.equal(await store2.wasUncleanShutdown(), false);
  });

  await runner.check('menu: builds platform-specific menus and spelling context menu', () => {
    const winMenu = buildApplicationMenuTemplate({
      platform: 'win32',
      recentFiles: [path.join(tempRoot, 'moby.epub')],
      spellcheck: { enabled: true, languages: ['en-US'], available: ['en-US', 'en-GB', 'fr'] },
      focusMode: false,
      isPackaged: true,
    });
    assert.equal(winMenu[0].label, 'File');
    assert.ok(winMenu.some((m) => m.label === 'Go'));
    assert.ok(winMenu.some((m) => m.label === 'View'));
    const viewMenu = winMenu.find((m) => m.label === 'View');
    assert.ok(viewMenu.submenu.some((i) => i.accelerator === 'F11'));
    assert.ok(viewMenu.submenu.some((i) => i.accelerator === 'CmdOrCtrl+Shift+F'));
    assert.ok(!viewMenu.submenu.some((i) => i.role === 'toggleDevTools'), 'Packaged builds hide DevTools menu item');

    const macMenu = buildApplicationMenuTemplate({ platform: 'darwin', isPackaged: false });
    assert.equal(macMenu[0].label, 'Alexandria');
    const macView = macMenu.find((m) => m.label === 'View');
    assert.ok(macView.submenu.some((i) => i.accelerator === 'Ctrl+Command+F'));

    const replacements = [];
    const added = [];
    const ctx = buildContextMenuTemplate(
      { misspelledWord: 'teh', dictionarySuggestions: ['the', 'tea'], isEditable: true },
      { replaceMisspelling: (w) => replacements.push(w), addToDictionary: (w) => added.push(w) }
    );
    assert.equal(ctx[0].label, 'the');
    ctx[0].click();
    assert.deepEqual(replacements, ['the']);
    const addItem = ctx.find((i) => i.label && i.label.includes('Add'));
    assert.ok(addItem);
    addItem.click();
    assert.deepEqual(added, ['teh']);
  });

  if (hasElectronBinary()) {
    await runner.check('electron live: hardening, dark title bar, CLI EPUB open, and recovery hydration', async () => {
      const archiveDir = path.join(tempRoot, 'live-electron-archive');
      const udDir = path.join(tempRoot, 'live-electron-ud');
      const cliEpub = path.join(tempRoot, 'cli-open-book.epub');
      await fsp.writeFile(cliEpub, createSampleEpub({ title: 'Opened From Explorer', author: 'J. Mercer' }));

      // Pre-seed a crash recovery draft to verify preload hydrates it before AX.boot().
      const preStore = new RecoveryStore(udDir);
      await preStore.saveDraft(archiveDir, 'studio:ms-draft/01', {
        title: 'Recovered Chapter',
        text: 'Unsaved line surviving a crash.',
        route: '#studio/ms-draft/01',
      });

      const res = await runDesktopSmoke(['--archive', archiveDir, '--user-data-dir', udDir, cliEpub]);
      assert.equal(res.code, 0, `Electron smoke exited ${res.code}: ${res.stdout}\n${res.stderr}`);
      assert.ok(res.json && res.json.ok === true, `Unexpected smoke result: ${JSON.stringify(res.json)}`);
      assert.equal(res.json.hasDesktopApi, true);
      assert.equal(res.json.noNodeLeak, true);
      assert.equal(res.json.remoteBlocked, true);
      assert.equal(res.json.notificationPermission, 'denied');
      assert.equal(res.json.dayThemeSource, 'light');
      assert.equal(res.json.nightThemeSource, 'dark');
      assert.equal(res.json.works, 1, 'CLI EPUB should be imported into the archive');
      assert.ok(res.json.recentFiles.includes(path.resolve(cliEpub)), 'CLI EPUB should be recorded in recent files');
      assert.ok(
        res.json.recoveredKeys.includes('alexandria.draft.ms-draft/01'),
        'Preload should hydrate crash recovery draft into sessionStorage'
      );
    });
  } else {
    console.log('SKIP electron live test (no Electron binary or headless Linux CI)');
  }
} finally {
  await fsp.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
}

const failed = runner.finish();
process.exit(failed ? 1 : 0);

import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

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
import { buildApplicationMenuTemplate, buildContextMenuTemplate, contextMenuForPage } from '../desktop/menu.mjs';
import { hashDraftContent, RecoveryStore } from '../desktop/recovery.mjs';
import {
  getSecureWebPreferences,
  hardenSession,
  hardenWebContents,
  isAllowedNetworkRequest,
  isAllowedOrigin,
  isSafeExternalUrl,
} from '../desktop/security.mjs';
import { applySpellcheckSettings, resolveSpellLanguages } from '../desktop/spelling.mjs';
import { buttonsOf } from '../desktop/top-edge.mjs';
import {
  loadWindowState,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  rescueWindowBounds,
  resolveWindowBounds,
  restoreBoundsAfterFullScreen,
  saveWindowState,
} from '../desktop/window-state.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { createRunner, createSampleEpub } from './ui-harness.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, '..');
const LAUNCH_SCRIPT = path.join(APP_DIR, 'desktop', 'launch.mjs');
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

function runDesktopSmoke(args = []) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, ALEXANDRIA_HIDE_WINDOW: '1' };
    delete env.ELECTRON_RUN_AS_NODE;
    const proc = spawn(process.execPath, [LAUNCH_SCRIPT, '--smoke-test', ...args], {
      cwd: APP_DIR,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (d) => { stdout += d.toString(); });
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error(`Desktop smoke test timed out. stderr: ${stderr}`));
    }, 60000);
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

async function seedManuscriptArchive(archiveDir, initialText = 'Start.') {
  await ensureArchiveLayout(archiveDir);
  const { manuscript } = await createManuscript(archiveDir, { title: 'Test Novel', kind: 'novel' });
  await saveManuscriptChapter(archiveDir, manuscript.id, 1, { title: 'Chapter 1', text: initialText });
  const msDir = path.join(archiveDir, 'manuscripts', manuscript.id);
  const mdFiles = (await fsp.readdir(msDir)).filter((f) => f.endsWith('.md')).sort();
  return {
    msId: manuscript.id,
    chId: `${manuscript.id}/01`,
    chapterFile: path.join(msDir, mdFiles[0]),
  };
}

async function launchElectronApp({ archiveDir, userDataDir, extraArgs = [] }) {
  const env = { ...process.env, ALEXANDRIA_HIDE_WINDOW: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  const electronApp = await electron.launch({
    executablePath: require('electron'),
    args: [MAIN_SCRIPT, '--archive', archiveDir, '--user-data-dir', userDataDir, ...extraArgs],
    cwd: APP_DIR,
    env,
    timeout: 60000,
  });
  const proc = electronApp.process();
  // The app has ended by the time Node says this; now and then the debugger that Playwright attached never lets go.
  proc.stderr.on('data', (d) => { if (/Waiting for the debugger to disconnect/.test(String(d))) proc.kill(); });
  const page = await electronApp.firstWindow({ timeout: 45000 });
  await page.waitForFunction(() => Boolean(window.ALEXANDRIA && window.AX && window.AX.state && window.AX.state.route), null, {
    timeout: 30000,
  });
  return { electronApp, page, proc };
}

async function waitForCondition(predicate, { timeoutMs = 15000, intervalMs = 50, message = 'Condition timed out' } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await predicate();
    if (value) return value;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  const finalValue = await predicate();
  if (finalValue) return finalValue;
  throw new Error(message);
}

async function waitForDraftContaining(draftsPath, substring, timeoutMs = 15000) {
  return waitForCondition(
    async () => {
      if (!fs.existsSync(draftsPath)) return null;
      try {
        const raw = JSON.parse(await fsp.readFile(draftsPath, 'utf8'));
        const all = Object.values(raw).flatMap((bucket) => Object.values(bucket));
        return all.some((d) => d && typeof d.text === 'string' && d.text.includes(substring)) ? all : null;
      } catch {
        return null;
      }
    },
    { timeoutMs, message: `Timed out waiting for recovery draft containing "${substring}"` }
  );
}

async function waitForExit(proc, timeoutMs = 25000) {
  if (!proc || proc.exitCode !== null) return true;
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve(true);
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
    const reader = { getURL: () => 'http://127.0.0.1:5000/ui/index.html' };
    assert.equal(permCheckHandler(reader, 'local-fonts', reader.getURL()), false);
    hardenSession(fakeSession, { getAllowedOrigins: () => ['http://127.0.0.1:5000'], isReader: c => c === reader });
    assert.equal(permCheckHandler(reader, 'local-fonts', 'http://127.0.0.1:5000'), true);
    for (const [win, requestingUrl, isMainFrame, expected] of [[reader, reader.getURL(), true, true], [reader, reader.getURL(), false, false], [{}, reader.getURL(), true, false], [reader, 'https://example.com', true, false]]) {
      permReqHandler(win, 'local-fonts', v => { granted = v; }, { requestingUrl, isMainFrame });
      assert.equal(granted, expected);
    }

    reader.getURL = () => '';
    assert.equal(permCheckHandler(reader, 'local-fonts', 'http://127.0.0.1:5000'), false);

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

    const onSecond = resolveWindowBounds(
      { x: 2100, y: 120, width: 1400, height: 900, isMaximized: false, isFullScreen: false },
      [primary, secondary],
      primary
    );
    assert.equal(onSecond.x, 2100);
    assert.equal(onSecond.y, 120);
    assert.equal(onSecond.width, 1400);
    assert.equal(onSecond.height, 900);

    const recovered = resolveWindowBounds(
      { x: 2100, y: 120, width: 1400, height: 900 },
      [primary],
      primary
    );
    assert.ok(recovered.x >= 0 && recovered.x + recovered.width <= primary.workArea.width);
    assert.ok(recovered.y >= 0 && recovered.y + recovered.height <= primary.workArea.height);

    // Live display rescue leaves maximized, full-screen, minimized, snapped, and reachable windows untouched.
    assert.equal(rescueWindowBounds({ x: -8, y: -8, width: 1936, height: 1056, isMaximized: true }, [primary], primary), null);
    assert.equal(rescueWindowBounds({ x: -8, y: -8, width: 1936, height: 1056 }, [primary], primary), null);
    assert.equal(rescueWindowBounds({ x: 0, y: 0, width: 1920, height: 1080, isFullScreen: true }, [primary], primary), null);
    assert.equal(rescueWindowBounds({ x: -32000, y: -32000, width: 160, height: 28, isMinimized: true }, [primary], primary), null);
    assert.equal(rescueWindowBounds({ x: -7, y: 0, width: 974, height: 1047 }, [primary], primary), null);
    assert.equal(rescueWindowBounds({ x: 953, y: 0, width: 974, height: 1047 }, [primary], primary), null);
    assert.equal(rescueWindowBounds({ x: 1200, y: 100, width: 1400, height: 800 }, [primary, secondary], primary), null);
    assert.equal(rescueWindowBounds({ x: 1400, y: 100, width: 1000, height: 700 }, [primary], primary), null);

    // Unreachable windows (< 120x24 px of title area on any display) move to primary, keeping their size if it fits.
    const barelyPeeking = rescueWindowBounds({ x: 1840, y: 100, width: 1000, height: 700 }, [primary], primary);
    assert.ok(barelyPeeking && barelyPeeking.width === 1000 && barelyPeeking.height === 700);
    assert.ok(barelyPeeking.x >= 0 && barelyPeeking.x + barelyPeeking.width <= primary.workArea.width);

    const titleAboveTop = rescueWindowBounds({ x: 200, y: -32, width: 1000, height: 700 }, [primary], primary);
    assert.ok(titleAboveTop && titleAboveTop.width === 1000 && titleAboveTop.height === 700 && titleAboveTop.y >= 0);

    // macOS: external display left of primary (negative x, menu bar y=25) unplugged; main and Quick Note keep their sizes.
    const macPrimary = { workArea: { x: 0, y: 25, width: 1512, height: 916 } };
    const macLeft = { workArea: { x: -1920, y: 25, width: 1920, height: 1055 } };
    assert.equal(rescueWindowBounds({ x: -1600, y: 120, width: 1100, height: 740 }, [macLeft, macPrimary], macPrimary), null);
    const macRescued = rescueWindowBounds({ x: -1600, y: 120, width: 1100, height: 740 }, [macPrimary], macPrimary);
    assert.deepEqual(macRescued, { x: 206, y: 113, width: 1100, height: 740 });
    const qnRescued = rescueWindowBounds({ x: -1500, y: 140, width: 480, height: 320 }, [macPrimary], macPrimary);
    assert.deepEqual(qnRescued, { x: 516, y: 323, width: 480, height: 320 });
    const macOversized = rescueWindowBounds({ x: -1800, y: 60, width: 1800, height: 1000 }, [macPrimary], macPrimary);
    assert.deepEqual(macOversized, { x: 0, y: 25, width: 1512, height: 916 });

    // Windows 150% scaling (logical 1280x693) with a second display left of the first unplugged.
    const win150Primary = { workArea: { x: 0, y: 0, width: 1280, height: 693 } };
    const win150Left = { workArea: { x: -1280, y: 0, width: 1280, height: 693 } };
    assert.equal(rescueWindowBounds({ x: -1180, y: 40, width: 1040, height: 640 }, [win150Left, win150Primary], win150Primary), null);
    const win150Rescued = rescueWindowBounds({ x: -1180, y: 40, width: 1040, height: 640 }, [win150Primary], win150Primary);
    assert.deepEqual(win150Rescued, { x: 120, y: 27, width: 1040, height: 640 });
    const win150Clamped = rescueWindowBounds({ x: -1500, y: 20, width: 1400, height: 820 }, [win150Primary], win150Primary);
    assert.deepEqual(win150Clamped, { x: 0, y: 0, width: 1280, height: 693 });

    const desktopMainSrc = await fsp.readFile(path.join(APP_DIR, 'desktop', 'main.mjs'), 'utf8');
    assert.match(desktopMainSrc, /screen\.on\('display-removed',\s*keepWindowsOnScreen\)/, 'main.mjs rescues windows on display-removed');
    assert.match(desktopMainSrc, /screen\.on\('display-metrics-changed',\s*keepWindowsOnScreen\)/, 'main.mjs rescues windows on display-metrics-changed');
    assert.match(desktopMainSrc, /w\.isMaximized\(\)\s*\|\|\s*w\.isFullScreen\(\)\s*\|\|\s*w\.isMinimized\(\)/, 'main.mjs skips maximized, full-screen, and minimized windows');
    assert.match(desktopMainSrc, /rescueWindowBounds\(w\.getBounds\(\)/, 'main.mjs rescues only unreachable live windows');
    assert.match(desktopMainSrc, /restoreBoundsAfterFullScreen\(/, 'main.mjs restores and clamps bounds on leave-full-screen');
    assert.doesNotMatch(desktopMainSrc, /html\.desktop-mac\s+#finder\s+\.fi-field\s*\{\s*margin-left:/, 'MAC_CHROME_CSS must not override search.css narrow-only fi-field margin');

    // Leaving full screen returns to pre-fullscreen bounds and never exceeds the current screen work area.
    const macSmall = { workArea: { x: 0, y: 25, width: 1024, height: 677 } };
    assert.deepEqual(
      restoreBoundsAfterFullScreen({ x: 0, y: 25, width: 1024, height: 677 }, { x: 0, y: 25, width: 1280, height: 677 }, [macSmall], macSmall),
      { x: 0, y: 25, width: 1024, height: 677 },
      'macOS leave-full-screen restores pre-fullscreen 1024x677 when OS expands window wider than the display'
    );
    assert.deepEqual(
      restoreBoundsAfterFullScreen({ x: 120, y: 80, width: 1100, height: 740 }, { x: 0, y: 25, width: 1512, height: 916 }, [macPrimary], macPrimary),
      { x: 120, y: 80, width: 1100, height: 740 },
      'leave-full-screen restores exact pre-fullscreen size and position when it fits'
    );
    assert.equal(
      restoreBoundsAfterFullScreen({ x: 120, y: 80, width: 1100, height: 740 }, { x: 120, y: 80, width: 1100, height: 740 }, [macPrimary], macPrimary),
      null,
      'leave-full-screen returns null when OS already restored the exact bounds'
    );
    // Display shrank / scaling changed while in full screen (macOS and Windows): never wider or taller than the new screen.
    assert.deepEqual(
      restoreBoundsAfterFullScreen({ x: 100, y: 60, width: 1400, height: 900 }, { x: 100, y: 60, width: 1400, height: 900 }, [macSmall], macSmall),
      { x: 0, y: 25, width: 1024, height: 677 },
      'macOS display shrank during full screen: clamped to current workArea'
    );
    assert.deepEqual(
      restoreBoundsAfterFullScreen({ x: 140, y: 50, width: 1440, height: 860 }, { x: 140, y: 50, width: 1440, height: 860 }, [win150Primary], win150Primary),
      { x: 0, y: 0, width: 1280, height: 693 },
      'Windows display scaled/shrank during full screen: clamped to current workArea'
    );
    assert.deepEqual(
      restoreBoundsAfterFullScreen({ x: 600, y: 100, width: 900, height: 600 }, { x: 600, y: 100, width: 900, height: 600 }, [win150Primary], win150Primary),
      { x: 380, y: 93, width: 900, height: 600 },
      'Windows window stays same size and pulls inside workArea when display narrows'
    );
    // External display unplugged while in full screen: returns to live display keeping size if it fits, clamped if not.
    assert.deepEqual(
      restoreBoundsAfterFullScreen({ x: -1600, y: 120, width: 1100, height: 740 }, { x: 0, y: 25, width: 1512, height: 916 }, [macPrimary], macPrimary),
      { x: 206, y: 113, width: 1100, height: 740 },
      'unplugged external display during full screen: centers with pre-fullscreen size on remaining display'
    );
    assert.deepEqual(
      restoreBoundsAfterFullScreen({ x: -1800, y: 80, width: 1600, height: 960 }, { x: 0, y: 25, width: 1600, height: 960 }, [macSmall], macSmall),
      { x: 0, y: 25, width: 1024, height: 677 },
      'unplugged larger display during full screen: clamps oversized restore to smaller remaining display'
    );
    assert.equal(
      restoreBoundsAfterFullScreen({ x: -1800, y: 80, width: 1600, height: 960 }, { x: 0, y: 25, width: 1024, height: 677 }, [macSmall], macSmall),
      null,
      'unplugged larger display during full screen: returns null if OS already clamped to the remaining display'
    );

    const clamped = resolveWindowBounds({ x: 40, y: 40, width: 200, height: 150 }, [primary], primary);
    assert.equal(clamped.width, MIN_WINDOW_WIDTH);
    assert.equal(clamped.height, MIN_WINDOW_HEIGHT);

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
    cfg = recordRecentFile(cfg, epubA);
    assert.equal(cfg.recentFiles.length, 2);
    assert.equal(cfg.recentFiles[0], path.resolve(epubA));

    await saveDesktopConfig(udDir, cfg);
    const reloaded = await loadDesktopConfig(udDir);
    assert.deepEqual(reloaded.recentFiles, cfg.recentFiles);

    const pruned = await pruneMissingRecentFiles(reloaded);
    assert.deepEqual(pruned.recentFiles, [path.resolve(epubA)]);

    const cleared = clearRecentFiles(pruned);
    assert.deepEqual(cleared.recentFiles, []);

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

  await runner.check('file-open: extracts EPUB/PDF argv paths, imports EPUB and PDF, and reports corrupt PDF cleanly', async () => {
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

    const archiveDir = path.join(tempRoot, 'import-archive');
    const epubPath = path.join(tempRoot, 'northern.epub');
    await fsp.writeFile(epubPath, createSampleEpub({ title: 'Northern Soundings', author: 'Clara Fenwick' }));

    const pdfPath = path.join(tempRoot, 'harbour-study.pdf');
    {
      const stream = 'BT /F1 12 Tf 72 720 Td (Harbour Study) Tj 0 -24 Td (Tide gauges along the stone breakwater recorded calm seas.) Tj ET';
      const objs = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
        `<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream`,
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        '<< /Title (Harbour Study) /Author (Elena Vance) >>',
      ];
      const parts = ['%PDF-1.4\n'];
      const offsets = [0];
      for (let i = 0; i < objs.length; i++) {
        offsets.push(Buffer.byteLength(parts.join(''), 'utf8'));
        parts.push(`${i + 1} 0 obj\n${objs[i]}\nendobj\n`);
      }
      const xref = Buffer.byteLength(parts.join(''), 'utf8');
      parts.push(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`);
      for (let i = 1; i <= objs.length; i++) parts.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
      parts.push(`trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
      await fsp.writeFile(pdfPath, Buffer.from(parts.join(''), 'utf8'));
    }

    const server = await startServer({ archiveDir, port: 0 });
    try {
      const origin = `http://${server.host}:${server.port}`;
      const imported = await importDocumentViaServer({ filePath: epubPath, serverOrigin: origin, authToken: server.token });
      assert.ok(imported.work && imported.work.id);
      assert.equal(imported.work.title, 'Northern Soundings');

      const importedPdf = await importDocumentViaServer({ filePath: pdfPath, serverOrigin: origin, authToken: server.token });
      assert.ok(importedPdf.work && importedPdf.work.id);
      assert.equal(importedPdf.work.sourceFormat, 'pdf');
      assert.equal(importedPdf.work.title, 'Harbour Study');

      const fakePdf = path.join(tempRoot, 'corrupt.pdf');
      await fsp.writeFile(fakePdf, '%PDF-1.4\nstub\n');
      await assert.rejects(
        () => importDocumentViaServer({ filePath: fakePdf, serverOrigin: origin, authToken: server.token }),
        (err) => {
          assert.match(err.message, /not a valid PDF|could not|damaged/i);
          assert.ok(!/ADM-ZIP|END header/i.test(err.message), `Must not leak zip jargon: ${err.message}`);
          return true;
        }
      );
    } finally {
      await server.close();
    }
  });

  await runner.check('recovery: persists drafts atomically, reconciles external disk edits safely, and logs crashes', async () => {
    const udDir = path.join(tempRoot, 'ud-recovery');
    const archiveDir = path.join(tempRoot, 'recovery-archive');
    const { chId, chapterFile } = await seedManuscriptArchive(archiveDir, 'Start.');

    const store1 = new RecoveryStore(udDir);
    await store1.init();
    assert.equal(await store1.wasUncleanShutdown(), false);
    await store1.markSessionStart(archiveDir);

    // 1. Draft based on 'Start.' when disk is still 'Start.' -> safe to hydrate.
    await store1.saveDraft(archiveDir, `studio:${chId}`, {
      title: 'Chapter 1',
      text: 'Start. Unsaved crash words.',
      baseTitle: 'Chapter 1',
      baseText: 'Start.',
      route: `#studio/${chId}`,
    });

    const store2 = new RecoveryStore(udDir);
    await store2.init();
    assert.equal(await store2.wasUncleanShutdown(), true);
    const rec1 = store2.reconcileDraftsForArchiveSync(archiveDir);
    assert.ok(rec1.safeDrafts[`studio:${chId}`]);
    assert.equal(rec1.conflicts.length, 0);

    // 2. If disk was edited externally after crash, reconcile MUST NOT overwrite disk; saves conflict copy instead.
    await fsp.writeFile(chapterFile, 'Start. REWRITTEN OUTSIDE THE APP.\n', 'utf8');
    const rec2 = store2.reconcileDraftsForArchiveSync(archiveDir);
    assert.equal(Object.keys(rec2.safeDrafts).length, 0, 'Conflicting draft must not auto-hydrate over newer disk file');
    assert.equal(rec2.conflicts.length, 1);
    assert.ok(fs.existsSync(rec2.conflicts[0].conflictPath), 'Conflict copy must be saved safely');
    const conflictText = await fsp.readFile(rec2.conflicts[0].conflictPath, 'utf8');
    assert.ok(conflictText.includes('Unsaved crash words.'));

    // 3. Draft identical to disk is dropped automatically.
    await store2.saveDraft(archiveDir, `studio:${chId}`, {
      title: 'Chapter 1',
      text: 'Start. REWRITTEN OUTSIDE THE APP.',
    });
    const rec3 = store2.reconcileDraftsForArchiveSync(archiveDir);
    assert.equal(Object.keys(rec3.safeDrafts).length, 0);
    assert.equal(rec3.conflicts.length, 0);

    // 4. Trailing space in title still matches trimmed title on disk and recovers cleanly.
    await saveManuscriptChapter(archiveDir, chId.split('/')[0], 1, {
      title: 'Chapter 1 of the ',
      text: 'Start.',
    });
    await store2.saveDraft(archiveDir, `studio:${chId}`, {
      title: 'Chapter 1 of the ',
      text: 'Start. CRASHWORDS',
      baseTitle: 'Chapter 1 of the ',
      baseText: 'Start.',
    });
    const rec4 = store2.reconcileDraftsForArchiveSync(archiveDir);
    assert.ok(rec4.safeDrafts[`studio:${chId}`], 'Trailing space in title must not block crash recovery');
    assert.equal(rec4.conflicts.length, 0);

    // 5. Draft without baseHash must NOT auto-hydrate over a different file on disk.
    const rawMap = JSON.parse(await fsp.readFile(store2.draftsPath, 'utf8'));
    for (const bucket of Object.values(rawMap)) {
      if (bucket[`studio:${chId}`]) bucket[`studio:${chId}`].baseHash = null;
    }
    await fsp.writeFile(store2.draftsPath, JSON.stringify(rawMap), 'utf8');
    const store3 = new RecoveryStore(udDir);
    await store3.init();
    const rec5 = store3.reconcileDraftsForArchiveSync(archiveDir);
    assert.equal(Object.keys(rec5.safeDrafts).length, 0, 'Draft with null baseHash must not overwrite existing disk file');
    assert.equal(rec5.conflicts.length, 1);

    // 6. Double-recovery: saving again without renderer baseText still anchors baseHash to disk.
    await store3.saveDraft(archiveDir, `studio:${chId}`, {
      title: 'Chapter 1 of the',
      text: 'Start. one two',
    });
    const anchored = store3.getDraftsForArchiveSync(archiveDir)[`studio:${chId}`];
    assert.ok(anchored && anchored.baseHash, 'Draft saved during recovery must retain disk baseHash');
    const msJson = JSON.parse(await fsp.readFile(path.join(path.dirname(chapterFile), 'manuscript.json'), 'utf8'));
    const currentChapterFile = path.join(path.dirname(chapterFile), msJson.chapters[0].file);
    await fsp.writeFile(currentChapterFile, 'REWRITTEN OUTSIDE AGAIN.\n', 'utf8');
    const rec6 = store3.reconcileDraftsForArchiveSync(archiveDir);
    assert.equal(Object.keys(rec6.safeDrafts).length, 0, 'External edit after second crash must not be overwritten');
    assert.equal(rec6.conflicts.length, 1);

    await store3.recordCrash({ kind: 'render-process-gone', reason: 'crashed', exitCode: 1, route: 'studio' });
    const logText = await fsp.readFile(store3.crashLogPath, 'utf8');
    assert.ok(logText.includes('"render-process-gone"'));
    assert.ok(!logText.includes('CRASHWORDS'), 'Crash log must never contain user prose');

    await store3.markCleanShutdown();
    assert.equal(await store3.wasUncleanShutdown(), false);
  });

  await runner.check('state: concurrent PUT /api/state writes never overwrite each other', async () => {
    const archiveDir = path.join(tempRoot, 'concurrent-state');
    const server = await startServer({ archiveDir, port: 0 });
    try {
      const origin = `http://${server.host}:${server.port}`;
      const auth = { 'X-Alexandria-Token': server.token };
      const puts = [
        fetch(`${origin}/api/state`, { method: 'PUT', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'theme', value: 'proof' }) }),
        fetch(`${origin}/api/state`, { method: 'PUT', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'lastPlace', value: '#studio' }) }),
        fetch(`${origin}/api/state`, { method: 'PUT', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'libSel', value: 'w-moby' }) }),
      ];
      const responses = await Promise.all(puts);
      for (const r of responses) assert.equal(r.status, 200);
      const stateRes = await fetch(`${origin}/api/state`, { headers: auth });
      const data = await stateRes.json();
      assert.equal(data.state.theme, 'proof');
      assert.equal(data.state.lastPlace, '#studio');
      assert.equal(data.state.libSel, 'w-moby');
    } finally {
      await server.close();
    }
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

    const newWinCalls = [];
    const macMenu = buildApplicationMenuTemplate({ platform: 'darwin', isPackaged: false, actions: { newWindow: () => newWinCalls.push('mac') } });
    assert.equal(macMenu[0].label, 'Alexandria');
    const macFile = macMenu.find((m) => m.label === 'File');
    const macNewWin = macFile.submenu.find((i) => i.label === 'New Window');
    assert.ok(macNewWin && macNewWin.accelerator === 'CmdOrCtrl+Shift+N', 'macOS File menu must offer New Window (CmdOrCtrl+Shift+N)');
    macNewWin.click();
    assert.deepEqual(newWinCalls, ['mac']);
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

    // Where no row of menus is seen, spelling is under the right mouse button, and only where you write.
    const spelling = winMenu.find((m) => m.label === 'Edit').submenu.find((m) => m.label === 'Spelling');
    assert.equal(buildContextMenuTemplate({ isEditable: true }, { spelling }).at(-1), spelling);
    assert.ok(!buildContextMenuTemplate({ selectionText: 'a word' }, { spelling }).includes(spelling));

    // Drawn by the page it has only what can be done now, no two lines together, and each row knows its place.
    const params = { misspelledWord: 'teh', dictionarySuggestions: [], isEditable: true, editFlags: { canCut: false, canCopy: false, canPaste: true, canSelectAll: true } };
    const items = buildContextMenuTemplate(params, { spelling }), drawn = contextMenuForPage(items, params);
    assert.deepEqual(drawn.map((r) => r && r.label), ['Add “teh” to the dictionary', null, 'Paste', 'Select all', null, 'Spelling']);
    for (const row of drawn.filter(Boolean)) assert.ok(items[row.at].role || items[row.at].click || items[row.at].submenu, row.label);
    assert.deepEqual(contextMenuForPage(items, { editFlags: {} }).slice(2, 4).map((r) => r.label), ['Undo', 'Redo']);
    assert.deepEqual(drawn.at(-1).items[0], { at: 0, label: 'Check spelling as you type', on: true });
    assert.deepEqual(drawn.at(-1).items.slice(2).map((r) => r.label), ['American English', 'British English', 'French']);
    assert.deepEqual(contextMenuForPage([{ type: 'separator' }, { role: 'cut' }], { editFlags: { canCut: false } }), []);
  });

  await runner.check('top edge: the buttons of the window have the ink they are given, and one that is seen when it is none', () => {
    assert.deepEqual(buttonsOf({ ink: '#5b4a3a', height: 63 }), { color: '#00000000', symbolColor: '#5b4a3a', height: 63 });
    assert.notEqual(buttonsOf({ night: true }).symbolColor, buttonsOf({ night: false }).symbolColor);
    for (const ink of ['', 'red', undefined, null, '#12']) assert.match(buttonsOf({ ink }).symbolColor, /^#[0-9a-f]{6}$/i);
    assert.equal(buttonsOf({ height: 5000 }).height, 120);
  });

  // What the Studio shows of the chapter's words, and when its file has them.
  const written = (page) => page.evaluate(() => [...document.querySelectorAll('.writing-page .cm-line:not(.ed-opening)')].map((l) => l.textContent).filter(Boolean).join('\n\n'));
  const onDisk = async (file, words) => {
    for (let i = 0; i < 200; i++) { if ((await fsp.readFile(file, 'utf8')).includes(words)) return; await new Promise((r) => setTimeout(r, 50)); }
    throw new Error(`“${words}” did not reach ${file}`);
  };

  if (hasElectronBinary()) {
    await runner.check('electron live: hardening, dark title bar, CLI EPUB open, and recovery hydration', async () => {
      const archiveDir = path.join(tempRoot, 'live-electron-archive');
      const udDir = path.join(tempRoot, 'live-electron-ud');
      const cliEpub = path.join(tempRoot, 'cli-open-book.epub');
      await fsp.writeFile(cliEpub, createSampleEpub({ title: 'Opened From Explorer', author: 'J. Mercer' }));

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

    if (process.platform === 'win32') await runner.check('electron live: on Windows the page runs to the top edge, and nothing of it stands under the buttons', async () => {
      const { electronApp, page } = await launchElectronApp({ archiveDir: path.join(tempRoot, 'edge-archive'), userDataDir: path.join(tempRoot, 'edge-ud') });
      try {
        const seen = await electronApp.evaluate(({ BrowserWindow, Menu }) => {
          const win = BrowserWindow.getAllWindows()[0], whole = win.getBounds(), page = win.getContentBounds(), keys = [];
          const walk = (menu) => menu.items.forEach((i) => { if (i.accelerator) keys.push(i.accelerator); if (i.submenu) walk(i.submenu); });
          walk(Menu.getApplicationMenu());
          return { menus: win.isMenuBarVisible(), above: page.y - whole.y, keys };
        });
        assert.equal(seen.menus, false, 'no row of menus');
        assert.equal(seen.above, 0, 'and nothing above the page');
        for (const key of ['CmdOrCtrl+O', 'CmdOrCtrl+N', 'CmdOrCtrl+Shift+D', 'F11']) assert.ok(seen.keys.includes(key), `${key} is still heard`);
        await page.waitForFunction(() => navigator.windowControlsOverlay.visible && document.documentElement.style.getPropertyValue('--desktop-right') === '138px');
        const under = () => page.evaluate(() => {
          const at = navigator.windowControlsOverlay.getTitlebarAreaRect(), out = [];
          for (const el of document.querySelectorAll('a, button, input, select, summary, [role="button"]')) {
            const b = el.getBoundingClientRect();
            if (el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && b.width > 1 && b.right > at.right && b.left < innerWidth && b.top < at.height && b.bottom > 0) out.push(el.id || el.className || el.textContent);
          }
          return { out, bar: getComputedStyle(document.getElementById('head')).webkitAppRegion || getComputedStyle(document.getElementById('head')).appRegion };
        });
        for (const width of [1280, 960]) {
          await electronApp.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setSize(w, 720), width);
          for (const place of ['#library', '#reader', '#studio', '#human-memory', '#graph', '#settings/archive']) {
            await page.evaluate((to) => { location.hash = to; }, place);
            await page.waitForFunction((to) => location.hash.startsWith(to) && document.querySelector('#main > *'), place);
            assert.deepEqual(await under(), { out: [], bar: 'drag' }, `${place} at ${width}`);
          }
        }
        // While you read on, the bar feels the pointer that reaches for it. In the picture that fills the window it is not there.
        for (const state of ['quiet', 'graph-wide']) {
          await page.evaluate((c) => document.body.classList.add(c), state);
          assert.equal((await under()).bar, 'no-drag', state);
          await page.evaluate((c) => document.body.classList.remove(c), state);
        }
        await page.keyboard.press('Control+k');
        await page.waitForSelector('#finder:not([hidden]) input');
        assert.deepEqual((await under()).out, [], 'Search');
        // Under the right mouse button the page draws its own menu, at the pointer, and what one writes in has the focus again.
        const rows = () => page.locator('.menu-list [role^="menuitem"]').allTextContents();
        await page.keyboard.type('salt');
        await page.click('#finder input', { button: 'right' });
        await page.waitForSelector('.menu-list');
        assert.ok((await rows()).includes('Select all') && !(await rows()).includes('Copy'), String(await rows()));
        await page.locator('.menu-list button:text-is("Select all")').click();
        await page.waitForFunction(() => { const i = document.activeElement; return !document.querySelector('.menu-list') && i.matches('#finder input') && i.selectionStart === 0 && i.selectionEnd === 4; });
        await page.click('#finder input', { button: 'right' });
        await page.locator('.menu-list button:has-text("Spelling")').click();
        await page.waitForSelector('.menu-list [role="menuitemradio"]');
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('.menu-list, .menu-spot') && document.activeElement.matches('#finder input'));
        await page.keyboard.press('Escape');
        await page.evaluate(() => { location.hash = '#settings/archive'; });
        await page.waitForSelector('.set-archive .set-line button:text-is("Choose another")');
        assert.equal(await page.locator('.set-archive .set-line button:text-is("Open")').count(), 1, 'the folder is opened from Settings');
        // The logs have their place beside the version, where no row of menus is left to hold them.
        await electronApp.evaluate(({ shell }) => { globalThis.__opened = []; shell.openPath = async (p) => { globalThis.__opened.push(p); return ''; }; });
        await page.evaluate(() => { location.hash = '#settings/about'; });
        const moreSummary = page.locator('.set-about .set-more > summary');
        if (await moreSummary.count()) await moreSummary.click();
        await page.locator('.set-line:has(.set-name:text-is("Logs")) button:text-is("Open")').click();
        for (let i = 0; i < 50 && !(await electronApp.evaluate(() => globalThis.__opened.length)); i++) await page.waitForTimeout(100);
        assert.match((await electronApp.evaluate(() => globalThis.__opened))[0], /[\\/]logs$/);
      } finally {
        await electronApp.close().catch(() => {});
      }
    });
    else console.log('SKIP electron live: on Windows the page runs to the top edge, and nothing of it stands under the buttons (Windows only)');

    await runner.check('electron live: focus Escape, multi-drop, post-autosave continuous recovery, and quit-after-typing', async () => {
      const archiveDir = path.join(tempRoot, 'e2e-session');
      const udDir = path.join(tempRoot, 'e2e-session-ud');
      const { chId, chapterFile } = await seedManuscriptArchive(archiveDir, 'Start.');
      const epub1 = path.join(tempRoot, 'alpha.epub');
      const epub2 = path.join(tempRoot, 'beta.epub');
      await fsp.writeFile(epub1, createSampleEpub({ title: 'Alpha Book', author: 'A. One' }));
      await fsp.writeFile(epub2, createSampleEpub({ title: 'Beta Book', author: 'B. Two' }));

      const { electronApp, page, proc } = await launchElectronApp({ archiveDir, userDataDir: udDir });
      try {
        // 1. Focus mode + Keys (?): first Escape closes Settings only; second Escape exits focus mode.
        await page.evaluate(async () => { await window.alexandriaDesktop.toggleFocusMode(); });
        await page.waitForFunction(() => document.documentElement.classList.contains('desktop-focus-mode'), null, { timeout: 15000 });
        await page.keyboard.press('?');
        await page.waitForFunction(() => !!document.querySelector('.page.settings'), null, { timeout: 15000 });
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('.page.settings'), null, { timeout: 15000 });
        assert.equal(
          await page.evaluate(() => document.documentElement.classList.contains('desktop-focus-mode')),
          true,
          'First Escape must close Settings only and keep focus mode active'
        );
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.documentElement.classList.contains('desktop-focus-mode'), null, { timeout: 15000 });

        // 1b. File > New Window opens a second live window and closing it keeps the first alive.
        const [secondPage] = await Promise.all([
          electronApp.waitForEvent('window', { timeout: 25000 }),
          electronApp.evaluate(({ Menu }) => {
            const file = Menu.getApplicationMenu().items.find((m) => m.label === 'File');
            const nw = file && file.submenu.items.find((i) => i.label === 'New Window');
            if (!nw || typeof nw.click !== 'function') throw new Error('File > New Window missing');
            nw.click();
          }),
        ]);
        await secondPage.waitForFunction(() => Boolean(window.ALEXANDRIA && window.AX && window.AX.state && window.AX.state.route), null, { timeout: 25000 });
        assert.equal(await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 2, 'New Window must open a second BrowserWindow');
        await secondPage.close();
        await waitForCondition(
          async () => (await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 1,
          { timeoutMs: 10000, message: 'Closing the second window must leave the first window open' }
        );

        // 2. Dropping two EPUBs imports both books.
        await electronApp.evaluate(({ BrowserWindow, ipcMain }, files) => {
          const w = BrowserWindow.getAllWindows()[0];
          ipcMain.emit('desktop:open-dropped-files', { sender: w.webContents }, files);
        }, [epub1, epub2]);
        await page.waitForFunction(
          () => Array.isArray(window.ALEXANDRIA?.works) && window.ALEXANDRIA.works.length === 2,
          null,
          { timeout: 30000 }
        );
        const titles = await page.evaluate(() => window.ALEXANDRIA.works.map((w) => w.title).sort());
        assert.deepEqual(titles, ['Alpha Book', 'Beta Book']);

        // 2b. In focus mode on Library with a book flap open: first Escape closes the flap only; second Escape exits focus mode.
        await page.evaluate(async () => { await window.alexandriaDesktop.toggleFocusMode(); });
        await page.waitForFunction(() => document.documentElement.classList.contains('desktop-focus-mode'), null, { timeout: 15000 });
        await page.locator('.shelf [role=option]').first().click();
        await page.waitForSelector('.lib-flap:not([hidden])', { timeout: 10000 });
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('.lib-flap:not([hidden])'), null, { timeout: 10000 });
        assert.equal(
          await page.evaluate(() => document.documentElement.classList.contains('desktop-focus-mode')),
          true,
          'First Escape must close the Library book flap only and keep focus mode active'
        );
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.documentElement.classList.contains('desktop-focus-mode'), null, { timeout: 15000 });

        // 3. Switch theme to proof so we verify persistence across restart in the next check.
        await page.evaluate(() => { window.AX.userSetTheme('proof'); });

        // 4. Studio: autosave once, then keep typing continuously without pausing (tests post-autosave recovery + max-wait throttle).
        await page.evaluate((id) => { window.location.hash = `#studio/${id}`; }, chId);
        const editor = page.locator('.writing-page .cm-content');
        await editor.waitFor({ state: 'visible', timeout: 25000 });
        await editor.click();
        await page.keyboard.press('Control+End');
        await page.keyboard.type(' first');
        await onDisk(chapterFile, 'first');

        const stream = ' SECOND_STREAM';
        for (const ch of stream) {
          await page.keyboard.type(ch);
          await page.waitForTimeout(90);
        }
        const draftsPath = path.join(udDir, 'recovery', 'drafts.json');
        await waitForDraftContaining(draftsPath, 'SECOND', 15000);

        // 5. Type abc, wait for draft on disk, type LAST, press Library AND immediately quit:
        //    save must finish with no stray .tmp files, no stale draft, and no false conflict on restart.
        await page.keyboard.type(' abc');
        await waitForDraftContaining(draftsPath, 'abc', 15000);
        await page.keyboard.type(' LAST');
        await page.evaluate(() => { window.location.hash = '#library'; });
        await electronApp.evaluate(({ app }) => { setTimeout(() => app.quit(), 10); });
        const exited = await waitForExit(proc, 25000);
        assert.equal(exited, true, 'App must exit cleanly after leaving chapter and quitting');

        const disk = await fsp.readFile(chapterFile, 'utf8');
        assert.ok(disk.includes('LAST'), `Expected LAST on disk, got: ${disk}`);
        const msFiles = await fsp.readdir(path.dirname(chapterFile));
        assert.equal(
          msFiles.filter((f) => f.endsWith('.tmp')).length,
          0,
          `No stray .tmp files should remain in manuscript folder, found: ${msFiles.join(', ')}`
        );
      } finally {
        if (proc && proc.exitCode === null) await electronApp.close().catch(() => {});
      }

      // Edit file externally while app is closed, then restart on same archive & userDataDir.
      const externalText = 'Start. REWRITTEN OUTSIDE THE APP.';
      await fsp.writeFile(chapterFile, `${externalText}\n`, 'utf8');

      const run2 = await launchElectronApp({ archiveDir, userDataDir: udDir });
      try {
        // 6. Theme persisted across desktop restart instead of resetting to Mordant.
        assert.equal(
          await run2.page.evaluate(() => document.documentElement.dataset.theme),
          'proof',
          'Desktop restart must remember saved theme'
        );

        // 7. No stale recovery draft or false conflict overwrites external edits on disk.
        await run2.page.evaluate((id) => { window.location.hash = `#studio/${id}`; }, chId);
        const editor = run2.page.locator('.writing-page .cm-content');
        await editor.waitFor({ state: 'visible', timeout: 25000 });
        assert.equal(await written(run2.page), externalText);

        // 8. View > Reload right after typing flushes cleanly without a false "could not be saved" dialog.
        await run2.electronApp.evaluate(({ dialog }) => {
          globalThis.__dialogs = [];
          dialog.showMessageBoxSync = (_win, opts) => {
            globalThis.__dialogs.push(opts);
            return 0;
          };
        });
        await editor.click();
        await run2.page.keyboard.press('Control+End');
        await run2.page.keyboard.type(' RELOAD_OK');
        await Promise.all([
          run2.page.waitForEvent('load', { timeout: 25000 }),
          run2.electronApp.evaluate(({ Menu }) => {
            const view = Menu.getApplicationMenu().items.find((m) => m.label === 'View');
            const reloadItem = view && view.submenu.items.find((i) => i.label === 'Reload');
            if (reloadItem && typeof reloadItem.click === 'function') reloadItem.click();
          }),
        ]);
        await run2.page.locator('.writing-page .cm-content').waitFor({ state: 'visible', timeout: 25000 });
        const reloadDialogs = await run2.electronApp.evaluate(() => globalThis.__dialogs.length);
        assert.equal(reloadDialogs, 0, 'View > Reload right after typing must flush cleanly without an error dialog');
        const afterReloadDisk = await fsp.readFile(chapterFile, 'utf8');
        assert.ok(afterReloadDisk.includes('RELOAD_OK'), `Expected RELOAD_OK on disk after Reload, got: ${afterReloadDisk}`);

        const draftsPath2 = path.join(udDir, 'recovery', 'drafts.json');
        // 9. Failed save -> leave chapter -> return -> type more -> close anyway -> restart recovers BOTH additions.
        await run2.page.route('**/api/manuscripts/*/draft', (route) => {
          if (route.request().method() !== 'PUT') { route.continue(); return; }
          route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Disk full' }) });
        });
        const ed2 = run2.page.locator('.writing-page .cm-content');
        await ed2.click();
        await run2.page.keyboard.press('Control+End');
        await run2.page.keyboard.type(' FIRST_FAIL');
        await run2.page.locator('.read-status', { hasText: 'Not saved' }).waitFor({ state: 'visible', timeout: 25000 });
        await run2.page.evaluate(() => { window.location.hash = '#library'; });
        await run2.page.waitForFunction(() => document.documentElement.dataset.surface === 'library', null, { timeout: 15000 });
        await run2.page.evaluate((id) => { window.location.hash = `#studio/${id}`; }, chId);
        await ed2.waitFor({ state: 'visible', timeout: 25000 });
        await ed2.click();
        await run2.page.keyboard.press('Control+End');
        await run2.page.keyboard.type(' MORE_FAIL');
        await waitForDraftContaining(draftsPath2, 'MORE_FAIL', 15000);

        // The system asks, and is stubbed: as when the page cannot draw them (desktop/ask.mjs); the page's own box has its checks in desktop-questions.
        await run2.electronApp.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.webContents.emit('did-navigate'); });
        await run2.electronApp.evaluate(({ BrowserWindow }) => {
          const w = BrowserWindow.getAllWindows()[0];
          if (w) setTimeout(() => w.close(), 20);
        });
        if (process.platform === 'darwin') {
          await waitForCondition(
            async () => (await run2.electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 0,
            { timeoutMs: 25000, message: 'Window must close when user chooses Close Anyway after save failure' }
          );
          await run2.electronApp.evaluate(({ app }) => setTimeout(() => app.quit(), 20));
          const exitedMac = await waitForExit(run2.proc, 15000);
          assert.equal(exitedMac, true, 'App must quit cleanly after Close Anyway on macOS');
        } else {
          const exited2 = await waitForExit(run2.proc, 25000);
          assert.equal(exited2, true, 'Window must close when user chooses Close Anyway after save failure');
        }
      } finally {
        if (run2.proc && run2.proc.exitCode === null) await run2.electronApp.close().catch(() => {});
      }

      // Restart with saving working again -> BOTH FIRST_FAIL and MORE_FAIL must be restored right in the editor!
      const run3 = await launchElectronApp({ archiveDir, userDataDir: udDir });
      try {
        await run3.page.evaluate((id) => { window.location.hash = `#studio/${id}`; }, chId);
        const ed3 = run3.page.locator('.writing-page .cm-content');
        await ed3.waitFor({ state: 'visible', timeout: 25000 });
        const recoveredVal = await written(run3.page);
        assert.ok(recoveredVal.includes('FIRST_FAIL') && recoveredVal.includes('MORE_FAIL'),
          `Expected both failed-save edits recovered in editor, got: ${recoveredVal}`);
        await run3.electronApp.close();
      } finally {
        if (run3.proc && run3.proc.exitCode === null) await run3.electronApp.close().catch(() => {});
      }
    });
  } else {
    console.log('SKIP electron live tests (no Electron binary or headless Linux CI)');
  }
} finally {
  await fsp.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
}

const failed = runner.finish();
process.exit(failed ? 1 : 0);

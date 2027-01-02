import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { atomicWriteJson, ensureDir, readJsonIfExists } from '../server/fs-atomic.mjs';
import path from 'node:path';
import { savedExports } from './saved-exports.mjs';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeTheme, powerMonitor, screen, session, shell } from 'electron';
import {
  checkPortableFolderAccess,
  formatStartupError,
  formatWindowTitle,
  inspectArchiveFolder,
  isPathWritable,
  recentArchiveProblem,
  recordActiveArchive,
  resolveStarterLibraryDir,
  seedStarterBooks,
  suggestedArchiveDir,
  shouldShowFirstRun,
} from './archives.mjs';
import {
  clearRecentFiles,
  loadDesktopConfig,
  pruneMissingRecentFiles,
  recordRecentFile,
  saveDesktopConfig,
} from './config.mjs';
import { extractDocumentPathsFromArgv, importDocumentViaServer, isSupportedDocumentPath } from './file-open.mjs';
import { resolveAppIconPath } from './icons.mjs';
import { buildApplicationMenuTemplate, buildContextMenuTemplate, contextMenuForPage } from './menu.mjs';
import {
  applyQuickNoteShortcutChange,
  computeQuickNoteBounds,
  formatAcceleratorForDisplay,
  normalizeAccelerator,
  normalizeQuickNoteConfig,
  QUICK_NOTE_MAX_HEIGHT,
  QUICK_NOTE_MIN_HEIGHT,
  QUICK_NOTE_WIDTH,
  QuickNoteShortcutManager,
} from './quick-note.mjs';
import { RecoveryStore } from './recovery.mjs';
import { getSecureWebPreferences, hardenSession, hardenWebContents } from './security.mjs';
import { applySpellcheckSettings } from './spelling.mjs';
import { drawButtons, edgeOptions, OWN_EDGE, TOP_EDGE_CSS } from './top-edge.mjs';
import { createAsker } from './ask.mjs';
import { createUpdater, tidyUpdates } from './updates.mjs';
import { startWelcomeServer } from './welcome-server.mjs';
import {
  isDirEmptyOrMissing,
  listBackups,
  restoreArchiveBackup,
  suggestFreeRestoreDir,
  updateBackupSettings,
} from '../server/export/backup.mjs';
import { refreshStableMcpLauncher } from '../server/mcp/external.mjs';
import { loadLook, loadWindowState, lookSaved, saveLook, MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH, rescueWindowBounds, resolveWindowBounds, restoreBoundsAfterFullScreen, trackWindowState } from './window-state.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, '..');
const PRELOAD_PATH = path.join(__dirname, 'preload.cjs');
const WELCOME_PRELOAD_PATH = path.join(__dirname, 'welcome-preload.cjs');
const QUICK_NOTE_PRELOAD_PATH = path.join(__dirname, 'quick-note-preload.cjs');

let PACKAGE_VERSION = '0.0.0';
try {
  const pkg = JSON.parse(fsSync.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8'));
  if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) {
    PACKAGE_VERSION = pkg.version.trim();
  }
} catch {
  // Fall back to default version string.
}

function getAppVersion() {
  return app.isPackaged ? app.getVersion() : PACKAGE_VERSION;
}

const FOCUS_MODE_CSS = `
html.desktop-focus-mode :is(#head, #rail-edge, #win-drag) { display: none !important; }
html.desktop-focus-mode #main { top: 0 !important; left: 0 !important; }
html.desktop-focus-mode[data-surface="graph"] .graph-bar { display: none !important; }
`;

const MAC_CHROME_CSS = `
html.desktop-mac,
html.desktop-mac body {
  overscroll-behavior-x: none;
}
html.desktop-mac:not([data-nav="left"]) #head {
  -webkit-app-region: drag;
  padding-left: max(var(--edge), 84px);
}
html.desktop-mac[data-nav="left"] #head {
  -webkit-app-region: drag;
  padding-top: 52px;
}
html.desktop-mac[data-nav="left"] #win-drag {
  pointer-events: auto;
  -webkit-app-region: drag;
  left: calc(94px + 98 * var(--u, 1px));
  height: max(20px, calc(var(--bar-h) - 4px));
}
html.desktop-mac[data-nav="left"].desktop-fullscreen #head {
  padding-top: var(--s-4);
}
html.desktop-mac:not([data-nav="left"]) #skip {
  left: max(var(--edge), 84px);
}
html.desktop-mac[data-nav="left"]:not(.desktop-fullscreen) #skip:focus {
  top: calc(var(--s-4) + 28px);
}
html.desktop-mac #head a,
html.desktop-mac #head button,
html.desktop-mac #head input,
html.desktop-mac #head select,
html.desktop-mac #head textarea,
html.desktop-mac #head [role="button"],
html.desktop-mac #head [role="option"],
html.desktop-mac #head [role="tab"],
html.desktop-mac #head [tabindex],
html.desktop-mac[data-nav="left"] #rail-here,
html.desktop-mac[data-nav="left"] #rail-corner,
html.desktop-mac[data-nav="left"] #rail-corner *,
html.desktop-mac[data-nav="left"] #rail-edge,
html.desktop-mac #stamp.stamp-floating {
  -webkit-app-region: no-drag;
}
html.desktop-mac:not([data-nav="left"]) :is(body.quiet, body.chrome-quiet) #head:not(:hover),
html.desktop-mac body.graph-wide #head,
html.desktop-mac.desktop-focus-mode #head {
  -webkit-app-region: no-drag;
}
html.desktop-mac[data-nav="left"]:is(.desktop-fullscreen, .desktop-focus-mode) #win-drag,
html.desktop-mac[data-nav="left"] body.graph-wide #win-drag {
  pointer-events: none;
  -webkit-app-region: no-drag;
}
html.desktop-mac #finder,
html.desktop-mac #finder .fi-field,
html.desktop-mac #finder .fi-field input {
  -webkit-app-region: no-drag;
}
html.desktop-mac.desktop-fullscreen #head {
  -webkit-app-region: no-drag;
}
html.desktop-mac.desktop-fullscreen:not([data-nav="left"]) #head {
  padding-left: var(--edge);
}
html.desktop-mac.desktop-fullscreen:not([data-nav="left"]) #skip {
  left: var(--edge);
}
`;

function parseDesktopArgs(argv, env = process.env) {
  let archiveDir =
    typeof env.ALEXANDRIA_ARCHIVE === 'string' && env.ALEXANDRIA_ARCHIVE.trim()
      ? env.ALEXANDRIA_ARCHIVE.trim()
      : undefined;
  let userDataDir =
    typeof env.ALEXANDRIA_USER_DATA === 'string' && env.ALEXANDRIA_USER_DATA.trim()
      ? env.ALEXANDRIA_USER_DATA.trim()
      : undefined;
  let smokeTest =
    env.ALEXANDRIA_SMOKE_TEST === '1' ||
    String(env.ALEXANDRIA_SMOKE_TEST || '').toLowerCase() === 'true';
  const hideWindow =
    env.ALEXANDRIA_HIDE_WINDOW === '1' ||
    String(env.ALEXANDRIA_HIDE_WINDOW || '').toLowerCase() === 'true';

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--archive') {
      const value = argv[++i];
      if (!value) throw new Error('Missing value for --archive.');
      archiveDir = value;
    } else if (arg.startsWith('--archive=')) {
      const value = arg.slice('--archive='.length);
      if (!value) throw new Error('Missing value for --archive.');
      archiveDir = value;
    } else if (arg === '--user-data-dir') {
      const value = argv[++i];
      if (!value) throw new Error('Missing value for --user-data-dir.');
      userDataDir = value;
    } else if (arg.startsWith('--user-data-dir=')) {
      const value = arg.slice('--user-data-dir='.length);
      if (!value) throw new Error('Missing value for --user-data-dir.');
      userDataDir = value;
    } else if (arg === '--smoke-test') {
      smokeTest = true;
    }
  }

  const openFiles = extractDocumentPathsFromArgv(argv);
  return { archiveDir, userDataDir, smokeTest, hideWindow, openFiles };
}

function cssColorToHex(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    return (
      '#' +
      trimmed[1] + trimmed[1] +
      trimmed[2] + trimmed[2] +
      trimmed[3] + trimmed[3]
    );
  }
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/.exec(trimmed);
  if (rgb) {
    const hex = (n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0');
    return `#${hex(rgb[1])}${hex(rgb[2])}${hex(rgb[3])}`;
  }
  return null;
}

const cliArgs = process.argv.slice(process.defaultApp ? 2 : 1);
const { archiveDir, userDataDir, smokeTest, hideWindow, openFiles: initialCliFiles } = parseDesktopArgs(cliArgs, process.env);

// Keep Chromium strictly local and avoid background services that add memory or idle work.
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-sync');
app.commandLine.appendSwitch('disable-translate');

let tempSmokeUserDataDir = null;
if (userDataDir) {
  app.setPath('userData', path.resolve(userDataDir));
} else if (smokeTest) {
  tempSmokeUserDataDir = fsSync.mkdtempSync(path.join(os.tmpdir(), 'alexandria-smoke-ud-'));
  app.setPath('userData', tempSmokeUserDataDir);
}

let serverModulePromise = null;
function getStartServer() {
  if (!serverModulePromise) {
    serverModulePromise = import('../server/index.mjs').then((mod) => mod.startServer);
  }
  return serverModulePromise;
}

let started = null;
let closingPromise = null;
let serverClosedForQuit = false;
let mainWindow = null;
const mainWindows = new Set();
const winStates = new WeakMap();
let reopeningMainWindow = null;
let setupWindow = null;
let quickNoteWindow = null;
let quickNoteHeight = QUICK_NOTE_MIN_HEIGHT; // as the slip last asked
let quickNoteReady = false;
let quickNoteLoadedOrigin = null;
let quickNoteOpenedFromExternal = false;
let quickNoteShortcuts = null;
let quickNoteShortcutStatus = { enabled: false, accelerator: '', registered: false, taken: false, error: null };
let welcomeServer = null;
let switchingArchive = false;
let windowStateTracker = null;
let desktopConfig = null;
let recoveryStore = null;
let spellState = { enabled: true, languages: [], available: [] };
let focusMode = false;
let currentLight = 'day';
let currentTheme = 'mordant';
let currentGround = '#F3EDDD';
let keptLook = ''; // what was last written down of how the window looked
let currentSurface = 'library';
let pendingOpenFiles = [...initialCliFiles];
let quitRequested = false;
let crashReloadCount = 0;
let pendingRecoveryConflicts = [];
let portableAccessResult = null;
let updater = null;
let inFlightWrites = 0;
const inFlightWriteWaiters = [];

function getAllowedOrigins() {
  const origins = [];
  if (started) origins.push(`http://${started.host}:${started.port}`);
  if (welcomeServer) origins.push(welcomeServer.origin);
  return origins;
}

function getDefaultDocumentsArchive() {
  let documents;
  try {
    documents = app.getPath('documents');
  } catch {
    documents = path.join(os.homedir(), 'Documents');
  }
  return suggestedArchiveDir(documents);
}

function getUserDataDir() {
  return app.getPath('userData');
}

function liveMainWindows() {
  for (const w of mainWindows) {
    if (!w || w.isDestroyed()) mainWindows.delete(w);
  }
  return [...mainWindows];
}

function activeMainWindow() {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && !focused.isDestroyed() && mainWindows.has(focused)) return focused;
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
  const list = liveMainWindows();
  return list.length ? list[list.length - 1] : null;
}

function senderWindow(event) {
  if (!event || !event.sender) return null;
  for (const w of liveMainWindows()) {
    if (w.webContents === event.sender) return w;
  }
  return null;
}

function getWinState(win) {
  if (!win) return null;
  let st = winStates.get(win);
  if (!st) {
    st = {
      flushingClose: false,
      closeFlushed: false,
      reloadingWindow: false,
      bypassUnloadPrompt: false,
      lastCloseSaveFailed: false,
      desiredFullScreen: null,
      fullScreenTransition: false,
      preFsTimer: null,
      postFsTimer: null,
      tracker: null,
    };
    winStates.set(win, st);
  }
  return st;
}

async function reopenMainWindow() {
  const existing = activeMainWindow();
  if (existing) {
    focusMainWindow(existing);
    return existing;
  }
  if (!started) return null;
  if (!reopeningMainWindow) {
    reopeningMainWindow = createMainWindow(started).finally(() => {
      reopeningMainWindow = null;
    });
  }
  return reopeningMainWindow;
}

async function openNewWindow() {
  if (!started) {
    if (desktopConfig && (!setupWindow || setupWindow.isDestroyed())) {
      await openSetupWindow({ canCancel: false });
    }
    return null;
  }
  const base = activeMainWindow();
  return createMainWindow(started, { offsetFrom: base || undefined });
}

function whenLoaded(win, fn) {
  if (!win || win.isDestroyed()) return;
  if (!win.webContents.isLoadingMainFrame()) {
    fn(win);
  } else {
    win.webContents.once('did-finish-load', () => {
      if (!win.isDestroyed()) fn(win);
    });
  }
}

function sendMenuAction(payload, targetWin = null) {
  const win = targetWin && !targetWin.isDestroyed() ? targetWin : activeMainWindow();
  if (win) {
    win.webContents.send('desktop:menu-action', payload);
    return;
  }
  if (started && !quitRequested && !smokeTest && payload && payload.action !== 'fullscreen-changed' && payload.action !== 'focus-mode-changed') {
    void reopenMainWindow().then((w) => {
      whenLoaded(w, (ready) => ready.webContents.send('desktop:menu-action', payload));
    });
  }
}

function waitForInFlightWrites(timeoutMs = 4000) {
  if (inFlightWrites <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const idx = inFlightWriteWaiters.indexOf(done);
      if (idx >= 0) inFlightWriteWaiters.splice(idx, 1);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    inFlightWriteWaiters.push(done);
  });
}

function attachServerWriteObserver(serverInfo) {
  if (!serverInfo || !serverInfo.server) return;
  const archivePath = serverInfo.archiveDir;

  serverInfo.server.on('request', (req, res) => {
    const method = (req.method || 'GET').toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;

    const rawUrl = req.url || '/';
    const pathname = rawUrl.split('?')[0].split('#')[0];
    if (!pathname.startsWith('/api/')) return;

    const reqStartedAt = Date.now();
    inFlightWrites++;
    let settled = false;
    const onDone = (succeeded) => {
      if (settled) return;
      settled = true;
      inFlightWrites = Math.max(0, inFlightWrites - 1);

      if (succeeded && method === 'PUT' && recoveryStore) {
        const m = /^\/api\/manuscripts\/([^/]+)\/chapters\/([^/]+)$/.exec(pathname);
        if (m) {
          try {
            const msId = decodeURIComponent(m[1]);
            const rawN = decodeURIComponent(m[2]);
            const num = parseInt(rawN, 10);
            const padded = Number.isFinite(num) ? String(num).padStart(2, '0') : rawN;
            void recoveryStore.clearOrReanchorAfterSave(archivePath, `studio:${msId}/${padded}`, reqStartedAt);
            if (padded !== rawN) {
              void recoveryStore.clearOrReanchorAfterSave(archivePath, `studio:${msId}/${rawN}`, reqStartedAt);
            }
          } catch {
            // Ignore malformed URL segments.
          }
        }
      }

      if (inFlightWrites === 0 && inFlightWriteWaiters.length) {
        const waiters = inFlightWriteWaiters.splice(0, inFlightWriteWaiters.length);
        for (const fn of waiters) fn();
      }
    };

    res.once('finish', () => onDone(res.statusCode >= 200 && res.statusCode < 300));
    res.once('close', () => onDone(false));
  });
}

async function closeServer() {
  if (!started) return;
  if (!closingPromise) {
    const instance = started;
    closingPromise = (async () => {
      await waitForInFlightWrites(4000);
      started = null;
      await instance.close().catch(() => {});
    })();
  }
  await closingPromise;
  closingPromise = null;
}

const asker = createAsker();
/** A question of the main window: the page draws it, the system where it cannot (ask.mjs). Gives the place of the chosen button.
    sync: the system's box holds everything until it is answered, as it did where writing is at stake. */
function question(win, options, { sync = false } = {}) {
  const none = options.cancelId ?? 0;
  const system = async () => {
    if (!win || win.isDestroyed()) return none;
    return sync ? dialog.showMessageBoxSync(win, options) : (await dialog.showMessageBox(win, options)).response;
  };
  const bring = () => {
    if (hideWindow || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  };
  return asker.ask(OWN_EDGE && mainWindows.has(win) ? win : null, options, system, { bring });
}

function focusMainWindow(preferred = null) {
  const target = (preferred && !preferred.isDestroyed())
    ? preferred
    : (activeMainWindow() || (setupWindow && !setupWindow.isDestroyed() ? setupWindow : null));
  if (!target) return;
  if (target.isMinimized()) {
    target.restore();
  }
  if (!target.isVisible()) {
    target.show();
  }
  target.focus();
}

async function closeWelcomeServer() {
  if (!welcomeServer) return;
  const ws = welcomeServer;
  welcomeServer = null;
  await ws.close().catch(() => {});
}

async function closeSetupWindow() {
  if (setupWindow && !setupWindow.isDestroyed()) {
    setupWindow.destroy();
  }
  setupWindow = null;
  await closeWelcomeServer();
}

function destroyQuickNoteWindow() {
  if (quickNoteWindow && !quickNoteWindow.isDestroyed()) {
    quickNoteWindow.destroy();
  }
  quickNoteWindow = null;
  quickNoteReady = false;
  quickNoteLoadedOrigin = null;
}

function flushQuickNoteSaves(timeoutMs = 4000) {
  return new Promise((resolve) => {
    if (!quickNoteWindow || quickNoteWindow.isDestroyed() || quickNoteWindow.webContents.isDestroyed() || !quickNoteReady) {
      resolve({ saved: true });
      return;
    }
    let settled = false;
    const finish = (result = { saved: true }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ipcMain.removeListener('quick-note:quit-ready', onReady);
      resolve(result);
    };
    const onReady = (event, payload) => {
      if (!quickNoteWindow || quickNoteWindow.isDestroyed() || event.sender !== quickNoteWindow.webContents) return;
      finish(payload && typeof payload === 'object' ? payload : { saved: true });
    };
    const timer = setTimeout(() => finish({ saved: false }), timeoutMs);
    ipcMain.on('quick-note:quit-ready', onReady);
    try {
      quickNoteWindow.webContents.send('quick-note:flush-before-quit');
    } catch {
      finish({ saved: false });
    }
  });
}

// Quitting or switching was called off because the note is not saved yet: it can be written in again.
function returnQuickNote() {
  if (!quickNoteWindow || quickNoteWindow.isDestroyed()) return;
  quickNoteWindow.webContents.send('quick-note:stayed');
  if (!hideWindow) {
    quickNoteWindow.show();
    quickNoteWindow.focus();
  }
}

// Quitting or switching was called off in the main window: leave an already-flushed slip editable without popping it up.
function unfreezeQuickNote() {
  if (!quickNoteWindow || quickNoteWindow.isDestroyed() || quickNoteWindow.webContents.isDestroyed()) return;
  quickNoteWindow.webContents.send('quick-note:stayed');
}

async function ensureQuickNoteWindow(serverInfo) {
  if (!serverInfo) return null;
  const origin = `http://${serverInfo.host}:${serverInfo.port}`;
  if (quickNoteWindow && !quickNoteWindow.isDestroyed() && quickNoteLoadedOrigin === origin) {
    return quickNoteWindow;
  }
  destroyQuickNoteWindow();

  const bounds = computeQuickNoteBounds(
    screen.getCursorScreenPoint(),
    screen.getAllDisplays(),
    screen.getPrimaryDisplay(),
    { width: QUICK_NOTE_WIDTH, height: QUICK_NOTE_MIN_HEIGHT }
  );

  const bgHex = cssColorToHex(currentGround) || (currentLight === 'night' ? '#100C0A' : '#F3EDDD');
  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    frame: false,
    transparent: false,
    hasShadow: true,
    roundedCorners: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    maximizable: false,
    minimizable: true,
    fullscreenable: false,
    backgroundColor: bgHex,
    show: false,
    webPreferences: getSecureWebPreferences(QUICK_NOTE_PRELOAD_PATH),
  });

  quickNoteWindow = win;
  quickNoteReady = false;
  quickNoteLoadedOrigin = origin;

  win.on('close', (event) => {
    if (!quitRequested && !serverClosedForQuit && mainWindow && !mainWindow.isDestroyed()) {
      event.preventDefault();
      hideQuickNoteWindow();
    }
  });

  win.on('closed', () => {
    if (quickNoteWindow === win) {
      quickNoteWindow = null;
      quickNoteReady = false;
      quickNoteLoadedOrigin = null;
    }
  });

  const url = serverInfo.token
    ? `${origin}/ui/quick-note.html?token=${encodeURIComponent(serverInfo.token)}`
    : `${origin}/ui/quick-note.html`;

  const loaded = new Promise((resolve) => {
    win.webContents.once('did-finish-load', () => {
      quickNoteReady = true;
      resolve();
    });
    win.webContents.once('did-fail-load', () => resolve());
  });

  await win.loadURL(url).catch(() => {});
  await loaded;
  return win;
}

function hideQuickNoteWindow() {
  if (!quickNoteWindow || quickNoteWindow.isDestroyed()) return;
  if (process.platform === 'win32') {
    // Minimizing before hiding asks Win32 to restore foreground focus directly to the
    // previous window in Z-order (another app or Alexandria's main window) rather than Shell_TrayWnd.
    if (!hideWindow && quickNoteWindow.isVisible()) {
      try {
        quickNoteWindow.minimize();
      } catch {
        // Fall through to hide.
      }
    }
    quickNoteWindow.hide();
    return;
  }
  quickNoteWindow.blur();
  quickNoteWindow.hide();
  if (process.platform === 'darwin' && quickNoteOpenedFromExternal) {
    try {
      app.hide();
    } catch {
      // Ignore if macOS hide is unavailable.
    }
  }
}

async function readLiveMainTheme() {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    try {
      const live = await mainWindow.webContents.executeJavaScript(
        `(() => {
          const el = document.documentElement;
          const ground = getComputedStyle(el).getPropertyValue('--ground').trim();
          return {
            theme: el.dataset.theme || '',
            light: el.dataset.light === 'night' ? 'night' : 'day',
            ground,
          };
        })()`,
        true
      );
      if (live && typeof live === 'object') {
        if (live.theme) currentTheme = live.theme;
        if (live.light) currentLight = live.light;
        const hex = cssColorToHex(live.ground);
        if (hex) currentGround = hex;
      }
    } catch {
      // Fall back to cached theme/light/ground.
    }
  }
  const bgHex = cssColorToHex(currentGround) || (currentLight === 'night' ? '#100C0A' : '#F3EDDD');
  return { theme: currentTheme, light: currentLight, ground: bgHex };
}

async function toggleQuickNoteWindow() {
  if (!started) {
    if (setupWindow && !setupWindow.isDestroyed()) focusMainWindow();
    return { ok: false, reason: 'no-archive' };
  }
  const liveTheme = await readLiveMainTheme();
  const win = await ensureQuickNoteWindow(started);
  if (!win || win.isDestroyed()) return { ok: false };

  if (win.isVisible()) {
    win.webContents.send('quick-note:toggle');
    return { ok: true, visible: false };
  }

  quickNoteOpenedFromExternal = Boolean(
    !(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()) &&
    !(setupWindow && !setupWindow.isDestroyed() && setupWindow.isFocused())
  );

  const cursor = screen.getCursorScreenPoint();
  quickNoteHeight = QUICK_NOTE_MIN_HEIGHT;
  try {
    win.setBackgroundColor(liveTheme.ground);
  } catch {
    // Ignore invalid color strings.
  }

  // Wait until the renderer has applied the active theme before showing (zero white flash).
  const painted = new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      ipcMain.removeListener('quick-note:painted', onPainted);
      resolve();
    };
    const onPainted = (event) => {
      if (win.isDestroyed() || event.sender !== win.webContents) return;
      finish();
    };
    const timer = setTimeout(finish, 200);
    ipcMain.on('quick-note:painted', onPainted);
  });

  win.webContents.send('quick-note:show', liveTheme);
  await painted;

  // Placed after the slip has said how tall its words are.
  const bounds = computeQuickNoteBounds(
    cursor,
    screen.getAllDisplays(),
    screen.getPrimaryDisplay(),
    { width: QUICK_NOTE_WIDTH, height: quickNoteHeight }
  );
  if (!hideWindow && !win.isDestroyed()) {
    if (win.isMinimized()) {
      win.restore();
    }
    win.setBounds(bounds, false);
    win.show();
    win.focus();
  } else if (!win.isDestroyed()) {
    win.setBounds(bounds, false);
  }
  return { ok: true, visible: true };
}

function getQuickNoteShortcutPayload(overrideCfg = null) {
  const cfg = normalizeQuickNoteConfig(overrideCfg || (desktopConfig ? desktopConfig.quickNote : null));
  return {
    enabled: cfg.enabled,
    accelerator: cfg.accelerator,
    label: cfg.enabled ? formatAcceleratorForDisplay(cfg.accelerator, process.platform) : 'Off',
    registered: Boolean(quickNoteShortcutStatus.registered),
    taken: Boolean(quickNoteShortcutStatus.taken),
    error: quickNoteShortcutStatus.error || null,
  };
}

function applyQuickNoteShortcutConfig(cfg) {
  if (!quickNoteShortcuts) {
    quickNoteShortcuts = new QuickNoteShortcutManager(globalShortcut);
  }
  const norm = normalizeQuickNoteConfig(cfg);
  if (smokeTest) {
    quickNoteShortcutStatus = {
      enabled: norm.enabled,
      accelerator: norm.accelerator,
      registered: false,
      taken: false,
      error: null,
    };
    return getQuickNoteShortcutPayload(norm);
  }
  quickNoteShortcutStatus = quickNoteShortcuts.apply(norm, () => {
    void toggleQuickNoteWindow();
  });
  return getQuickNoteShortcutPayload(norm);
}

async function switchToArchive(targetDir, { includeStarterBooks = false, persistChoice = true, onSeedProgress = null } = {}) {
  if (switchingArchive) return { error: 'Already switching archive.' };
  const inspection = await inspectArchiveFolder(targetDir);
  if (!inspection.valid) {
    return { error: inspection.error || 'Choose a valid folder.' };
  }

  switchingArchive = true;
  let editorFrozen = false;
  try {
    // 1. Seed starter books into the NEW archive FIRST while the old archive stays safely untouched.
    if (includeStarterBooks && inspection.canOfferStarterBooks) {
      const starterDir = resolveStarterLibraryDir({
        appDir: APP_DIR,
        resourcesPath: process.resourcesPath,
      });
      await seedStarterBooks(inspection.path, {
        starterDir,
        onProgress: onSeedProgress,
      });
    }

    // 2. Right before swapping the window, flush quick-note and freeze the current editor so every keystroke is saved.
    if (quickNoteWindow && !quickNoteWindow.isDestroyed() && started) {
      const qnFlush = await flushQuickNoteSaves(4000);
      if (!qnFlush.saved && !smokeTest) {
        returnQuickNote();
        return { canceled: true };
      }
      if (!quickNoteWindow.isDestroyed()) quickNoteWindow.hide();
    }

    const openForSwitch = liveMainWindows();
    if (openForSwitch.length && started) {
      editorFrozen = true;
      let dirtyResult = null;
      let dirtyWin = null;
      for (const w of openForSwitch) {
        const flushResult = await flushRendererSaves(w, { freeze: true });
        if (flushResult && flushResult.saved === false && flushResult.dirty === true && !dirtyResult) {
          dirtyResult = flushResult;
          dirtyWin = w;
        }
      }
      await new Promise((r) => setTimeout(r, 30));
      await waitForInFlightWrites(4000);
      if (dirtyResult && !smokeTest) {
        const isOpenComposer = dirtyResult.reason === 'open-composer' && !dirtyResult.unsaved;
        const res = await question(dirtyWin || activeMainWindow(), {
          type: 'warning',
          title: 'Unsaved writing',
          message: isOpenComposer
            ? 'You have an unsaved note or entry open in the current archive.'
            : 'Your latest changes in the current archive could not be saved.',
          detail: isOpenComposer
            ? 'Stay to finish and save what you wrote, or switch archives anyway and discard it?'
            : 'A recovery copy has been kept safely on this computer. Switch archives anyway, or stay and retry saving?',
          buttons: [isOpenComposer ? 'Switch Anyway' : 'Switch Anyway (Keep Recovery Copy)', 'Stay'],
          defaultId: 1,
          cancelId: 1,
        }, { sync: true });
        if (res !== 0) {
          for (const w of liveMainWindows()) w.webContents.send('desktop:unfreeze-editor');
          unfreezeQuickNote();
          editorFrozen = false;
          focusMainWindow(dirtyWin);
          return { canceled: true };
        }
      }
    }

    // 3. Start the new archive server BEFORE closing the old one so a failure leaves the current archive running.
    const previousServer = started;
    const startArchiveServer = await getStartServer();
    const nextServer = await startArchiveServer({ archiveDir: inspection.path, port: 0 });
    started = nextServer;
    attachServerWriteObserver(started);
    if (previousServer && previousServer !== nextServer) {
      await waitForInFlightWrites(4000);
      await previousServer.close().catch(() => {});
    }
    if (recoveryStore) {
      await recoveryStore.markSessionStart(started.archiveDir).catch(() => {});
    }

    if (persistChoice && desktopConfig) {
      desktopConfig = recordActiveArchive(desktopConfig, started.archiveDir);
      await saveDesktopConfig(getUserDataDir(), desktopConfig).catch(() => {});
    }

    const title = formatWindowTitle(started.archiveDir);

    if (!liveMainWindows().length) {
      await createMainWindow(started);
    } else {
      const nextUrl = started.token
        ? `http://${started.host}:${started.port}/ui/index.html?nohint&token=${encodeURIComponent(started.token)}`
        : `http://${started.host}:${started.port}/ui/index.html?nohint`;
      for (const w of liveMainWindows()) {
        w.setTitle(title);
        const st = getWinState(w);
        st.bypassUnloadPrompt = true;
        try {
          await w.loadURL(nextUrl);
        } finally {
          st.bypassUnloadPrompt = false;
        }
      }
      editorFrozen = false;
      focusMainWindow();
    }

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setTitle(title);
    }

    await closeSetupWindow();
    destroyQuickNoteWindow();
    rebuildMenu();
    return { ok: true, archiveDir: started.archiveDir };
  } catch (err) {
    if (editorFrozen) {
      for (const w of liveMainWindows()) w.webContents.send('desktop:unfreeze-editor');
    }
    return { error: (err && err.message) || 'Could not open that archive.' };
  } finally {
    switchingArchive = false;
  }
}

async function openSetupWindow({ canCancel = false } = {}) {
  if (setupWindow && !setupWindow.isDestroyed()) {
    focusMainWindow();
    return setupWindow;
  }
  if (!welcomeServer) {
    welcomeServer = await startWelcomeServer();
  }

  const primary = screen.getPrimaryDisplay();
  const wa = primary.workArea || primary.bounds;
  const width = Math.min(820, Math.max(640, wa.width - 80));
  const height = Math.min(680, Math.max(540, wa.height - 80));
  const x = Math.round(wa.x + (wa.width - width) / 2);
  const y = Math.round(wa.y + (wa.height - height) / 2);

  const appIcon = resolveAppIconPath({ appDir: APP_DIR });
  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    minWidth: 600,
    minHeight: 480,
    title: canCancel ? 'Switch Archive — Alexandria' : 'Alexandria',
    ...(appIcon ? { icon: appIcon } : {}),
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 14 } } : edgeOptions({ night: currentLight === 'night' })),
    backgroundColor: currentLight === 'night' ? '#100C0A' : '#F3EDDD',
    show: false,
    webPreferences: getSecureWebPreferences(WELCOME_PRELOAD_PATH),
  });

  win._canCancelSetup = Boolean(canCancel);
  setupWindow = win;

  win.once('ready-to-show', () => {
    if (win.isDestroyed() || hideWindow) return;
    win.show();
  });

  win.on('closed', () => {
    if (setupWindow === win) {
      setupWindow = null;
      void closeWelcomeServer();
    }
  });

  await win.loadURL(`${welcomeServer.origin}/`);
  return win;
}

function syncThemeToChrome({ light, ground } = {}) {
  const nextLight = light === 'night' ? 'night' : 'day';
  currentLight = nextLight;
  nativeTheme.themeSource = nextLight === 'night' ? 'dark' : 'light';

  const bgHex = cssColorToHex(ground) || (nextLight === 'night' ? '#171614' : '#efece4');
  currentGround = bgHex;

  for (const w of liveMainWindows()) {
    try {
      w.setBackgroundColor(bgHex);
    } catch {
      // Ignore invalid color strings.
    }
  }
  if (quickNoteWindow && !quickNoteWindow.isDestroyed()) {
    try {
      quickNoteWindow.setBackgroundColor(bgHex);
    } catch {
      // Ignore invalid color strings.
    }
  }
}

function cancelPreFullScreenBoundsTimer(st) {
  if (st && st.preFsTimer) {
    clearTimeout(st.preFsTimer);
    st.preFsTimer = null;
  }
}

function cancelPostFullScreenBoundsTimer(st) {
  if (st && st.postFsTimer) {
    clearTimeout(st.postFsTimer);
    st.postFsTimer = null;
  }
}

function rememberPreFullScreenBounds(win, st) {
  cancelPreFullScreenBoundsTimer(st);
  if (!win || win.isDestroyed() || !st || st.fullScreenTransition || win.isFullScreen() || (process.platform !== 'darwin' && win.isMaximized()) || win.isMinimized()) {
    return;
  }
  const b = win.getBounds();
  if (!b || !Number.isFinite(b.width) || b.width < 320 || !Number.isFinite(b.height) || b.height < 240) return;
  if (process.platform === 'darwin') {
    const disp = screen.getDisplayMatching(b) || screen.getPrimaryDisplay();
    const db = disp && disp.bounds;
    const wa = disp && disp.workArea;
    if (db && wa && wa.height < db.height && b.y <= db.y && b.width >= db.width && b.height >= db.height) {
      return;
    }
  }
  st.preFullScreenBounds = { x: b.x, y: b.y, width: b.width, height: b.height };
}

function scheduleRememberPreFullScreenBounds(win, st) {
  if (!win || win.isDestroyed() || !st || st.fullScreenTransition || win.isFullScreen() || (process.platform !== 'darwin' && win.isMaximized()) || win.isMinimized()) {
    cancelPreFullScreenBoundsTimer(st);
    return;
  }
  cancelPreFullScreenBoundsTimer(st);
  st.preFsTimer = setTimeout(() => {
    st.preFsTimer = null;
    rememberPreFullScreenBounds(win, st);
  }, 250);
}

function setFocusMode(next, targetWin = null) {
  const active = Boolean(next);
  focusMode = active;
  const win = targetWin && !targetWin.isDestroyed() ? targetWin : activeMainWindow();
  if (win && !win.isDestroyed()) {
    const st = getWinState(win);
    st.desiredFullScreen = null;
    if (active && !win.isFullScreen()) {
      rememberPreFullScreenBounds(win, st);
      st.fullScreenTransition = true;
      win.setFullScreen(true);
    } else if (!active && win.isFullScreen()) {
      st.fullScreenTransition = true;
      win.setFullScreen(false);
    }
    sendMenuAction({ action: 'focus-mode-changed', active }, win);
  }
  rebuildMenu();
}

function runPageCommand(commandId, fallbackAction) {
  const runIn = (win) => {
    if (!win || win.isDestroyed()) return;
    void win.webContents
      .executeJavaScript(
        `((id) => {
          try {
            if (window.AX && window.AX.commands && typeof window.AX.commands.run === 'function') {
              return Boolean(window.AX.commands.run(id));
            }
            if (window.alexandriaCommands && typeof window.alexandriaCommands.run === 'function') {
              return Boolean(window.alexandriaCommands.run(id));
            }
          } catch {}
          return false;
        })(${JSON.stringify(commandId)})`,
        true
      )
      .then((handled) => {
        if (!handled && fallbackAction) {
          sendMenuAction(fallbackAction, win);
        }
      })
      .catch(() => {
        if (fallbackAction) sendMenuAction(fallbackAction, win);
      });
  };
  const win = activeMainWindow();
  if (win) {
    runIn(win);
    return;
  }
  if (started && !quitRequested && !smokeTest) {
    void reopenMainWindow().then((w) => whenLoaded(w, runIn));
  }
}

function toggleLightInRenderer() {
  const win = activeMainWindow();
  if (!win) return;
  void win.webContents
    .executeJavaScript(
      `(() => {
        if (window.AX && window.AX.commands && typeof window.AX.commands.run === 'function') {
          if (window.AX.commands.run('light')) return true;
        }
        if (window.AX && typeof window.AX.toggleLight === 'function') {
          window.AX.toggleLight();
          return true;
        }
        return false;
      })()`,
      true
    )
    .catch(() => {});
}

async function persistRecentFile(filePath) {
  if (!desktopConfig || !filePath) return;
  desktopConfig = recordRecentFile(desktopConfig, filePath);
  // Never pollute the owner's OS Recent Documents during automated or isolated test runs.
  if (!smokeTest && !hideWindow && !userDataDir) {
    try {
      app.addRecentDocument(path.resolve(filePath));
    } catch {
      // Ignore on platforms/environments without OS recent documents support.
    }
  }
  await saveDesktopConfig(getUserDataDir(), desktopConfig).catch(() => {});
  rebuildMenu();
}

async function importFilesAndReveal(filePaths) {
  if (!started || !Array.isArray(filePaths) || !filePaths.length) return;
  const origin = `http://${started.host}:${started.port}`;
  let lastWork = null;
  const importedTitles = [];

  for (const filePath of filePaths) {
    if (!isSupportedDocumentPath(filePath)) continue;
    try {
      const result = await importDocumentViaServer({
        filePath,
        serverOrigin: origin,
        authToken: started.token || null,
      });
      await persistRecentFile(filePath);
      if (result && result.work) {
        lastWork = result.work;
      }
      const title = (result && result.work && (result.work.title || result.work.short)) || path.basename(filePath);
      importedTitles.push(title);
    } catch (err) {
      const msg = err && err.message ? err.message : `Could not import ${path.basename(filePath)}.`;
      sendMenuAction({ action: 'import-status', message: msg });
      if (!smokeTest && mainWindow && !mainWindow.isDestroyed()) {
        void question(mainWindow, {
          type: 'warning',
          title: 'Could not open file',
          message: path.basename(filePath),
          detail: msg,
        });
      }
    }
  }

  if (lastWork && lastWork.id && mainWindow && !mainWindow.isDestroyed()) {
    const workId = String(lastWork.id);
    const refreshed = await mainWindow.webContents
      .executeJavaScript(
        `(async (id) => {
          try {
            if (window.AX && window.AX.live && typeof window.AX.live.refreshCorpus === 'function') {
              await window.AX.live.refreshCorpus();
              if (window.AX.store) window.AX.store.set('libSel', id);
              if (typeof window.AX.go === 'function') window.AX.go('#library/' + id);
              else window.location.hash = '#library/' + id;
              if (typeof window.AX.render === 'function') window.AX.render();
              return true;
            }
          } catch {}
          return false;
        })(${JSON.stringify(workId)})`,
        true
      )
      .catch(() => false);

    if (!refreshed && !mainWindow.isDestroyed()) {
      const targetUrl = `${origin}/ui/index.html?nohint#library/${encodeURIComponent(workId)}`;
      await mainWindow.loadURL(targetUrl).catch(() => {});
      if (!mainWindow.isDestroyed()) {
        mainWindow.webContents.reload();
      }
    }
  }

  if (importedTitles.length === 1) {
    sendMenuAction({ action: 'import-status', message: `Imported “${importedTitles[0]}”.` });
  } else if (importedTitles.length > 1) {
    sendMenuAction({ action: 'import-status', message: `Imported ${importedTitles.length} books.` });
  }
}

async function flushPendingOpenFiles() {
  if (!pendingOpenFiles.length || !started || !mainWindow || mainWindow.isDestroyed()) return;
  const queued = pendingOpenFiles.splice(0, pendingOpenFiles.length);
  await importFilesAndReveal(queued);
}

async function openBookPickerDialog() {
  let win = activeMainWindow();
  if (!win && started && !quitRequested && !smokeTest) {
    win = await reopenMainWindow();
  }
  if (!win || win.isDestroyed()) return;
  const result = await dialog.showOpenDialog(win, {
    title: 'Open Book',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Books (EPUB, PDF)', extensions: ['epub', 'pdf'] },
      { name: 'EPUB Books', extensions: ['epub'] },
      { name: 'PDF Documents', extensions: ['pdf'] },
    ],
  });
  if (!result.canceled && result.filePaths.length) {
    await importFilesAndReveal(result.filePaths);
  }
}

function getSystemLocales() {
  const locales = [];
  if (typeof app.getPreferredSystemLanguages === 'function') {
    try {
      locales.push(...app.getPreferredSystemLanguages());
    } catch {
      // Ignore.
    }
  }
  if (typeof app.getLocale === 'function') {
    try {
      const loc = app.getLocale();
      if (loc) locales.push(loc);
    } catch {
      // Ignore.
    }
  }
  return locales;
}

function applyAndRefreshSpellcheck() {
  spellState = applySpellcheckSettings(session.defaultSession, {
    enabled: desktopConfig ? desktopConfig.spellcheck.enabled : true,
    savedLanguages: desktopConfig ? desktopConfig.spellcheck.languages : null,
    preferredLocales: getSystemLocales(),
  });
}

let spellingMenu = null;
/** The menu under the right mouse button, where the page draws it (ui/js/right-menu.js). page: the page that said so. */
const rightMenu = { page: null, id: 0, items: [] };
const unlessAsked = (actions) => Object.fromEntries(Object.entries(actions).map(([name, act]) => [name, (...args) => (asker.standing ? undefined : act(...args))]));

/** The folder where a crash is written down. */
async function revealLogs() {
  const logsDir = path.join(getUserDataDir(), 'logs');
  await fs.mkdir(logsDir, { recursive: true }).catch(() => {});
  await shell.openPath(logsDir);
}

function rebuildMenu() {
  if (smokeTest) return;
  const template = buildApplicationMenuTemplate({
    platform: process.platform,
    recentFiles: desktopConfig ? desktopConfig.recentFiles : [],
    recentArchives: desktopConfig ? desktopConfig.recentArchives : [],
    activeArchive: started ? started.archiveDir : (desktopConfig ? desktopConfig.activeArchive : null),
    spellcheck: spellState,
    focusMode,
    isPackaged: app.isPackaged,
    actions: unlessAsked({
      openBookDialog: () => void openBookPickerDialog(),
      openRecentFile: (filePath) => void importFilesAndReveal([filePath]),
      openArchiveSwitcher: () => void openSetupWindow({ canCancel: Boolean(started && mainWindow && !mainWindow.isDestroyed()) }),
      switchToRecentArchive: async (archivePath) => {
        if (started && path.resolve(started.archiveDir).toLowerCase() === path.resolve(archivePath).toLowerCase()) {
          return;
        }
        const info = await inspectArchiveFolder(archivePath);
        const problem = recentArchiveProblem(info, archivePath);
        if (problem) {
          if (mainWindow && !mainWindow.isDestroyed()) {
            const choice = await question(mainWindow, {
              type: 'warning',
              ...problem,
              buttons: ['Choose Another Folder…', 'Cancel'],
              defaultId: 0,
              cancelId: 1,
            }, { sync: true });
            if (choice === 0) {
              void openSetupWindow({ canCancel: true });
            }
          }
          return;
        }
        const result = await switchToArchive(archivePath, { includeStarterBooks: false, persistChoice: true });
        if (result && result.error && mainWindow && !mainWindow.isDestroyed()) {
          void question(mainWindow, {
            type: 'warning',
            title: 'Could not switch archive',
            message: result.error,
          });
        }
      },
      clearRecentFiles: async () => {
        if (!desktopConfig) return;
        desktopConfig = clearRecentFiles(desktopConfig);
        try {
          app.clearRecentDocuments();
        } catch {
          // Ignore.
        }
        await saveDesktopConfig(getUserDataDir(), desktopConfig).catch(() => {});
        rebuildMenu();
      },
      newWindow: () => void openNewWindow(),
      newManuscript: () => sendMenuAction({ action: 'new-manuscript' }),
      revealArchiveFolder: () => {
        if (started && started.archiveDir) {
          void shell.openPath(started.archiveDir);
        }
      },
      revealLogsFolder: () => void revealLogs(),
      toggleSpellcheck: async () => {
        if (!desktopConfig) return;
        desktopConfig = {
          ...desktopConfig,
          spellcheck: {
            ...desktopConfig.spellcheck,
            enabled: !desktopConfig.spellcheck.enabled,
          },
        };
        applyAndRefreshSpellcheck();
        await saveDesktopConfig(getUserDataDir(), desktopConfig).catch(() => {});
        rebuildMenu();
      },
      toggleSpellLanguage: async (code) => {
        if (!desktopConfig) return;
        const current = new Set(spellState.languages || []);
        if (current.has(code) && current.size > 1) {
          current.delete(code);
        } else {
          current.add(code);
        }
        desktopConfig = {
          ...desktopConfig,
          spellcheck: {
            enabled: true,
            languages: [...current],
          },
        };
        applyAndRefreshSpellcheck();
        await saveDesktopConfig(getUserDataDir(), desktopConfig).catch(() => {});
        rebuildMenu();
      },
      toggleFocusMode: () => setFocusMode(!focusMode),
      toggleLight: () => toggleLightInRenderer(),
      reload: () => {
        const win = activeMainWindow();
        if (!win || win.isDestroyed()) return;
        const st = getWinState(win);
        void (async () => {
          const flushResult = await flushRendererSaves(win);
          if (flushResult && flushResult.reason === 'open-composer' && !smokeTest && !win.isDestroyed()) {
            const res = await question(win, {
              type: 'warning',
              title: 'Unsaved writing',
              message: 'You have an unsaved note or entry open.',
              detail: 'Stay to finish and save what you wrote, or reload anyway and discard it?',
              buttons: ['Reload Anyway', 'Stay'],
              defaultId: 1,
              cancelId: 1,
            }, { sync: true });
            if (res !== 0 || win.isDestroyed()) return;
            st.bypassUnloadPrompt = !flushResult.unsaved; // asked and answered; a manuscript that could not be saved has a question of its own
            win.webContents.once('did-finish-load', () => { st.bypassUnloadPrompt = false; });
          }
          st.lastCloseSaveFailed = closeSaveFailed(flushResult);
          await waitForInFlightWrites(4000);
          if (!win.isDestroyed()) {
            st.reloadingWindow = true;
            win.webContents.reload();
          }
        })();
      },
      goBack: () => runPageCommand('back', { action: 'go-back' }),
      goForward: () => runPageCommand('forward', { action: 'go-forward' }),
      openGoto: () => runPageCommand('search', { action: 'open-goto' }),
      openNote: () => runPageCommand('open-note', { action: 'open-note' }),
      openSettings: () => runPageCommand('settings', { action: 'open-settings' }),
      openHelp: () => runPageCommand('keys', { action: 'open-help' }),
      openGuide: () => runPageCommand('guide', { action: 'open-guide' }),
      navigate: (hash) => {
        const map = {
          '#library': 'go.library',
          '#reader': 'go.reader',
          '#studio': 'go.studio',
          '#human-memory': 'go.human-memory',
          '#graph': 'go.graph',
        };
        const cmdId = map[hash];
        if (cmdId) runPageCommand(cmdId, { action: 'navigate', hash });
        else sendMenuAction({ action: 'navigate', hash });
      },
      checkForUpdates: async () => {
        const parentWin = mainWindow && !mainWindow.isDestroyed() ? mainWindow : setupWindow;
        if (!parentWin || parentWin.isDestroyed()) return;
        const res = await getUpdater().check();
        if (parentWin.isDestroyed()) return;
        const offerInstaller = async ({ version, isPortable }) => {
          const buttons = isPortable ? ['Show in Folder', 'Later'] : ['Open Installer', 'Show in Folder', 'Later'];
          const choice = await question(parentWin, {
            type: 'info',
            title: 'Update Verified',
            message: `Alexandria ${version} is downloaded and verified.`,
            buttons,
            defaultId: 0,
            cancelId: buttons.length - 1,
          });
          if (choice === 0) {
            const opened = await getUpdater().open();
            if (!opened.ok && !parentWin.isDestroyed()) {
              await question(parentWin, { type: 'warning', title: 'Update', message: opened.error });
            }
          } else if (!isPortable && choice === 1) {
            getUpdater().show();
          }
        };
        const known = getUpdater().state();
        if (known.phase === 'ready') {
          await offerInstaller(known); // it is here already, also when the check could not be made now
        } else if (res.status === 'available') {
          const canDownload = known.canTake;
          const buttons = canDownload
            ? ['Download and Verify', 'Open Release Page', 'Later']
            : ['Open Release Page', 'Later'];
          const choice = await question(parentWin, {
            type: 'info',
            title: 'Update Available',
            message: `Alexandria ${res.latestVersion} is available (you have ${res.currentVersion}).`,
            detail: canDownload
              ? `${res.notes ? `${res.notes.slice(0, 500)}\n\n` : ''}Alexandria downloads ${res.asset.name} and compares it with the checksum of the release.`
              : (res.notes ? res.notes.slice(0, 600) : 'Download the new release from GitHub.'),
            buttons,
            defaultId: 0,
            cancelId: buttons.length - 1,
          });
          if (canDownload && choice === 0) {
            const dl = await getUpdater().take();
            if (parentWin.isDestroyed() || dl.stopped) return;
            if (!dl.ok) {
              await question(parentWin, {
                type: 'warning',
                title: 'Update Download Failed',
                message: dl.error || 'Could not download or verify the update.',
              });
              return;
            }
            await offerInstaller(dl);
          } else if ((canDownload && choice === 1) || (!canDownload && choice === 0)) {
            if (res.releaseUrl) void shell.openExternal(res.releaseUrl);
          }
        } else if (res.status === 'up-to-date') {
          await question(parentWin, {
            type: 'info',
            title: 'Check for Updates',
            message: res.noReleaseYet ? res.message : `Alexandria ${res.currentVersion} is up to date.`,
          });
        } else if (res.status === 'downloading') {
          await question(parentWin, {
            type: 'info',
            title: 'Check for Updates',
            message: `Alexandria ${res.latestVersion} is being downloaded.`,
          });
        } else if (res.status === 'disabled') {
          await question(parentWin, {
            type: 'info',
            title: 'Check for Updates',
            message: `Alexandria ${res.currentVersion}`,
            detail: res.message,
          });
        } else {
          await question(parentWin, {
            type: 'warning',
            title: 'Check for Updates',
            message: res.message || 'Could not check for updates.',
          });
        }
      },
      about: () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        void question(mainWindow, {
          type: 'info',
          title: 'About Alexandria',
          message: `Alexandria ${getAppVersion()}`,
          detail: 'A local-first desktop app for reading, long-form writing, research, and memory.',
        });
      },
    }),
  });

  spellingMenu = template.find((m) => m.label === 'Edit').submenu.find((m) => m.label === 'Spelling');
  Menu.setApplicationMenu(Menu.buildFromTemplate(template)); // on Windows it is not seen, and its keys are heard
}

/** What `flushRendererSaves` came to: words that could not be saved, not only a field that stands open. */
const closeSaveFailed = (r) => Boolean(r && r.saved === false && r.dirty === true && (r.reason !== 'open-composer' || r.unsaved));

function flushRendererSaves(win, opts = {}) {
  return new Promise((resolve) => {
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) {
      resolve({ saved: true, dirty: false });
      return;
    }
    let done = false;
    const finish = (result = { saved: true, dirty: false }) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      ipcMain.removeListener('desktop:close-ready', onReady);
      resolve(result);
    };
    const onReady = (event, payload) => {
      if (event.sender !== win.webContents) return;
      const res = payload && typeof payload === 'object' ? payload : { saved: true, dirty: false };
      finish(res);
    };
    const timer = setTimeout(() => finish({ saved: false, dirty: true }), 3500); // the page waits two seconds for a save, and copies what is left
    ipcMain.on('desktop:close-ready', onReady);
    try {
      win.webContents.send('desktop:prepare-close', opts);
    } catch {
      finish({ saved: false, dirty: true });
    }
  });
}

function isMainSender(event) {
  return Boolean(senderWindow(event));
}

function isSetupSender(event) {
  return Boolean(setupWindow && !setupWindow.isDestroyed() && event && event.sender === setupWindow.webContents);
}

function isQuickNoteSender(event) {
  return Boolean(quickNoteWindow && !quickNoteWindow.isDestroyed() && event && event.sender === quickNoteWindow.webContents);
}

function getUpdatesDir() {
  return path.join(getUserDataDir(), 'updates');
}

function getUpdater() {
  updater ||= createUpdater({
    version: getAppVersion(),
    dir: getUpdatesDir(),
    configure: () => ({ appDir: APP_DIR, desktopConfig }),
    openPath: (file) => shell.openPath(file),
    showItem: (file) => shell.showItemInFolder(file),
    onState: (state) => {
      for (const w of liveMainWindows()) w.webContents.send('desktop:update-state', state);
    },
  });
  return updater;
}

const exportsOnDisk = savedExports((file) => shell.showItemInFolder(file));

function registerIpcHandlers() {
  ipcMain.handle('desktop:reveal-export', (event, url) => isMainSender(event) && exportsOnDisk.reveal(event, url));
  // The archive knows only a random key. Even a chosen installed name stays on this device.
  const ownFaces = path.join(getUserDataDir(), 'typefaces');
  ipcMain.handle('desktop:keep-face', async (event, name, data) => {
    if (!isMainSender(event) || event.senderFrame !== event.sender.mainFrame ||
        typeof name !== 'string' || !name || name.length > 256 ||
        (data != null && (typeof data !== 'string' || data.length > 24000000 || !/^[\w+/]+=*$/.test(data)))) return null;
    const id = randomUUID();
    await ensureDir(ownFaces);
    await atomicWriteJson(path.join(ownFaces, id + '.json'), { name, data });
    return id;
  });
  ipcMain.handle('desktop:get-face', (event, id) => {
    if (!isMainSender(event) || event.senderFrame !== event.sender.mainFrame ||
        typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) return null;
    return readJsonIfExists(path.join(ownFaces, id + '.json'));
  });
  ipcMain.handle('desktop:get-state', (event) => {
    const win = senderWindow(event);
    if (!win) return null;
    return {
      fullScreen: Boolean(win.isFullScreen()),
      focusMode,
      light: currentLight,
      surface: currentSurface,
      archiveDir: started ? started.archiveDir : null,
      version: getAppVersion(),
    };
  });

  ipcMain.handle('desktop:toggle-focus-mode', (event) => {
    const win = senderWindow(event);
    if (!win) return { focusMode: false };
    setFocusMode(!focusMode, win);
    return { focusMode };
  });

  ipcMain.handle('desktop:set-fullscreen', (event, active) => {
    const win = senderWindow(event);
    if (!win || win.isDestroyed()) return { fullScreen: false, settled: true };
    const st = getWinState(win);
    const want = Boolean(active);
    if (win.isFullScreen() !== want) {
      if (want) rememberPreFullScreenBounds(win, st);
      st.desiredFullScreen = want;
      st.fullScreenTransition = true;
      win.setFullScreen(want);
    } else if (st.fullScreenTransition) {
      st.desiredFullScreen = want;
    } else {
      st.desiredFullScreen = null;
    }
    return { fullScreen: win.isFullScreen(), settled: !st.fullScreenTransition };
  });

  ipcMain.handle('desktop:open-book-dialog', async (event) => {
    if (!isMainSender(event)) return { ok: false };
    await openBookPickerDialog();
    return { ok: true };
  });

  ipcMain.handle('desktop:choose-folder', async (event, from) => {
    const win = senderWindow(event);
    if (!win) return null;
    const res = await dialog.showOpenDialog(win, {
      title: 'Choose a Folder',
      ...(typeof from === 'string' && path.isAbsolute(from) ? { defaultPath: from } : {}),
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled || !res.filePaths.length ? null : res.filePaths[0];
  });

  ipcMain.handle('desktop:reveal-archive', async (event) => {
    if (!isMainSender(event) || !started?.archiveDir) return { ok: false };
    await shell.openPath(started.archiveDir);
    return { ok: true };
  });

  ipcMain.handle('desktop:reveal-logs', async (event) => {
    if (!isMainSender(event)) return { ok: false };
    await revealLogs();
    return { ok: true };
  });

  ipcMain.handle('desktop:open-archive-switcher', async (event) => {
    if (!isMainSender(event)) return { ok: false };
    await openSetupWindow({ canCancel: true });
    return { ok: true };
  });

  ipcMain.handle('desktop:get-quick-note-shortcut', (event) => {
    if (!isMainSender(event)) return null;
    return getQuickNoteShortcutPayload();
  });

  ipcMain.handle('desktop:suspend-quick-note-shortcut', (event, suspend) => {
    if (!isMainSender(event)) return null;
    if (!quickNoteShortcuts || smokeTest) return { suspended: false };
    if (suspend) {
      quickNoteShortcuts.suspend();
      return { suspended: true };
    }
    const resumed = quickNoteShortcuts.resume();
    if (resumed) quickNoteShortcutStatus = resumed;
    return { suspended: false, status: getQuickNoteShortcutPayload() };
  });

  ipcMain.handle('desktop:set-quick-note-shortcut', async (event, opts) => {
    if (!isMainSender(event)) return null;
    if (!quickNoteShortcuts) {
      quickNoteShortcuts = new QuickNoteShortcutManager(globalShortcut);
    }
    const { nextCfgToSave, storedStatus, response } = applyQuickNoteShortcutChange({
      prevCfg: desktopConfig ? desktopConfig.quickNote : null,
      prevStatus: quickNoteShortcutStatus,
      nextOpts: opts,
      manager: quickNoteShortcuts,
      onTrigger: () => {
        void toggleQuickNoteWindow();
      },
      smokeTest,
      platform: process.platform,
    });
    quickNoteShortcutStatus = storedStatus;
    if (nextCfgToSave && desktopConfig) {
      desktopConfig = { ...desktopConfig, quickNote: nextCfgToSave };
      await saveDesktopConfig(getUserDataDir(), desktopConfig).catch(() => {});
    }
    return response;
  });

  ipcMain.handle('desktop:open-quick-note', async (event) => {
    if (!isMainSender(event)) return { ok: false };
    return toggleQuickNoteWindow();
  });

  ipcMain.handle('quick-note:get-state', (event) => {
    if (!isQuickNoteSender(event)) return null;
    return {
      theme: currentTheme,
      light: currentLight,
      ground: currentGround,
    };
  });

  ipcMain.on('quick-note:resize', (event, rawHeight) => {
    if (!isQuickNoteSender(event) || !quickNoteWindow || quickNoteWindow.isDestroyed()) return;
    const nextH = Math.max(QUICK_NOTE_MIN_HEIGHT, Math.min(QUICK_NOTE_MAX_HEIGHT, Math.round(Number(rawHeight) || QUICK_NOTE_MIN_HEIGHT)));
    quickNoteHeight = nextH;
    const cur = quickNoteWindow.getBounds();
    if (cur.height !== nextH || cur.width !== QUICK_NOTE_WIDTH) {
      quickNoteWindow.setBounds({ x: cur.x, y: cur.y, width: QUICK_NOTE_WIDTH, height: nextH }, false);
    }
  });

  ipcMain.on('quick-note:hide', (event) => {
    if (!isQuickNoteSender(event)) return;
    hideQuickNoteWindow();
  });

  ipcMain.on('quick-note:saved', (event, entryId) => {
    if (!isQuickNoteSender(event)) return;
    for (const w of liveMainWindows()) {
      w.webContents.send('desktop:memory-added', { id: typeof entryId === 'string' ? entryId : '' });
    }
  });

  ipcMain.handle('desktop:check-updates', async (event) => {
    if (!isMainSender(event)) return null;
    await getUpdater().check();
    return getUpdater().state();
  });

  ipcMain.handle('desktop:download-update', async (event) => {
    if (!isMainSender(event)) return null;
    await getUpdater().take();
    return getUpdater().state();
  });

  ipcMain.handle('desktop:stop-update', async (event) => {
    if (!isMainSender(event)) return null;
    await getUpdater().stop();
    return getUpdater().state();
  });

  ipcMain.handle('desktop:open-downloaded-update', async (event) => {
    if (!isMainSender(event)) return null;
    await getUpdater().open();
    return getUpdater().state();
  });

  ipcMain.handle('desktop:get-update-state', (event) => (isMainSender(event) ? getUpdater().state() : null));

  ipcMain.handle('setup:get-initial-state', (event) => {
    if (!isSetupSender(event)) return null;
    const defaultDir = getDefaultDocumentsArchive();
    const savedActive = desktopConfig && desktopConfig.activeArchive ? desktopConfig.activeArchive : null;
    const missingPreviousArchive = Boolean(!started && savedActive && !fsSync.existsSync(savedActive));
    const suggestedPath = (started && started.archiveDir) || savedActive || defaultDir;
    return {
      defaultPath: defaultDir,
      suggestedPath,
      activeArchive: started ? started.archiveDir : savedActive,
      missingPreviousArchive: missingPreviousArchive ? savedActive : null,
      recentArchives: desktopConfig ? desktopConfig.recentArchives : [],
      canCancel: Boolean(setupWindow && setupWindow._canCancelSetup),
      theme: currentTheme,
      light: currentLight,
    };
  });

  ipcMain.handle('setup:inspect-folder', async (event, folderPath) => {
    if (!isSetupSender(event)) return null;
    return inspectArchiveFolder(folderPath);
  });

  ipcMain.handle('setup:browse-folder', async (event, currentPath) => {
    if (!isSetupSender(event) || !setupWindow || setupWindow.isDestroyed()) return null;
    const res = await dialog.showOpenDialog(setupWindow, {
      title: 'Choose Archive Folder',
      defaultPath: typeof currentPath === 'string' && currentPath.trim() ? currentPath.trim() : getDefaultDocumentsArchive(),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths.length) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('setup:browse-backup-folder', async (event) => {
    if (!isSetupSender(event) || !setupWindow || setupWindow.isDestroyed()) return null;
    const res = await dialog.showOpenDialog(setupWindow, {
      title: 'Choose Backup Folder',
      defaultPath: getDefaultDocumentsArchive(),
      properties: ['openDirectory'],
    });
    if (res.canceled || !res.filePaths.length) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('setup:list-backups', async (event, folderPath) => {
    if (!isSetupSender(event)) return { error: 'Unauthorized.' };
    if (typeof folderPath !== 'string' || !folderPath.trim()) {
      return { error: 'Choose a backup folder.' };
    }
    try {
      const backups = await listBackups(folderPath.trim(), { includeOthers: true });
      return { backups };
    } catch (err) {
      return { error: (err && err.message) || 'Could not read that folder.' };
    }
  });

  ipcMain.handle('setup:restore-backup', async (event, options) => {
    if (!isSetupSender(event)) return { error: 'Unauthorized.' };
    if (!options || typeof options.archivePath !== 'string' || typeof options.backupPath !== 'string') {
      return { error: 'Choose an archive folder and a backup.' };
    }
    const inspection = await inspectArchiveFolder(options.archivePath);
    if (!inspection.valid) {
      return { error: inspection.error || 'Choose a valid folder.' };
    }
    const preferredName = typeof options.backupLibrary === 'string' ? options.backupLibrary.trim() : '';
    const emptyState = await isDirEmptyOrMissing(inspection.path).catch(() => ({ empty: false, exists: true }));
    if (!emptyState.empty) {
      const suggestedPath = await suggestFreeRestoreDir(inspection.path, preferredName);
      return {
        error: 'This folder already has files. Choose an empty or new folder.',
        code: 'RESTORE_TARGET_NOT_EMPTY',
        suggestedPath,
      };
    }
    try {
      await restoreArchiveBackup(inspection.path, options.backupPath, {
        requireEmpty: true,
        preferredName,
      });
      if (typeof options.backupFolder === 'string' && options.backupFolder.trim()) {
        await updateBackupSettings(inspection.path, { folder: options.backupFolder.trim(), enabled: true }).catch(() => {});
      }
      return switchToArchive(inspection.path, {
        includeStarterBooks: false,
        persistChoice: true,
      });
    } catch (err) {
      return {
        error: (err && err.message) || 'Could not restore that backup.',
        ...(err && err.code ? { code: err.code } : {}),
        ...(err && err.suggestedPath ? { suggestedPath: err.suggestedPath } : {}),
      };
    }
  });

  ipcMain.handle('setup:open-archive', async (event, options) => {
    if (!isSetupSender(event)) return { error: 'Unauthorized.' };
    if (!options || typeof options.path !== 'string') {
      return { error: 'Choose a folder for your archive.' };
    }
    return switchToArchive(options.path, {
      includeStarterBooks: Boolean(options.includeStarterBooks),
      persistChoice: true,
      onSeedProgress: (progress) => {
        if (setupWindow && !setupWindow.isDestroyed()) {
          setupWindow.webContents.send('setup:seed-progress', progress);
        }
      },
    });
  });

  ipcMain.handle('setup:cancel', async (event) => {
    if (!isSetupSender(event)) return { ok: false };
    if (setupWindow && setupWindow._canCancelSetup) {
      await closeSetupWindow();
    }
    return { ok: true };
  });

  ipcMain.on('setup:theme-changed', (event, payload) => {
    if (!isSetupSender(event) || !payload || typeof payload !== 'object') return;
    syncThemeToChrome({ light: payload.light });
    if (setupWindow && !setupWindow.isDestroyed()) {
      setupWindow.setBackgroundColor(payload.light === 'night' ? '#100C0A' : '#F3EDDD');
      drawButtons(setupWindow, { night: payload.light === 'night' });
      // Zwischenraum has a dark ground by day too: after that it is looked at what is under them.
      drawButtons(setupWindow, { night: payload.light === 'night', ink: '' });
    }
  });

  ipcMain.on('desktop:draws-questions', (event) => { if (isMainSender(event)) asker.draws(event.sender); });
  ipcMain.on('desktop:question-shown', (event, id) => { if (isMainSender(event)) asker.shown(event.sender, id); });
  ipcMain.on('desktop:question-answered', (event, id, response) => { if (isMainSender(event)) asker.answered(event.sender, id, response); });

  ipcMain.on('desktop:draws-right-menu', (event) => {
    if (isMainSender(event)) rightMenu.page = event.sender;
  });
  ipcMain.on('desktop:right-menu-chosen', (event, { id, way } = {}) => {
    if (!isMainSender(event) || id !== rightMenu.id || !Array.isArray(way)) return;
    let row = { submenu: rightMenu.items };
    for (const at of way) row = row?.submenu?.[at];
    if (row?.role) event.sender[row.role]?.();
    else row?.click?.();
  });

  ipcMain.on('desktop:theme-changed', (event, payload) => {
    if (!isMainSender(event)) return;
    if (!payload || typeof payload !== 'object') return;
    if (typeof payload.surface === 'string') {
      currentSurface = payload.surface;
    }
    if (typeof payload.theme === 'string' && payload.theme) {
      currentTheme = payload.theme;
    }
    syncThemeToChrome({ light: payload.light, ground: payload.ground });
    for (const w of liveMainWindows()) {
      drawButtons(w, { night: payload.light === 'night', ink: payload.barInk, height: payload.barHeight });
    }
    const look = { night: currentLight === 'night', ground: currentGround, ink: payload.barInk || '', height: Number(payload.barHeight) || 0 };
    if (!smokeTest && JSON.stringify(look) !== keptLook) {
      keptLook = JSON.stringify(look);
      void saveLook(getUserDataDir(), look).catch(() => {});
    }
  });

  ipcMain.on('desktop:has-recovery-draft-sync', (event, draftKey) => {
    if (!isMainSender(event) || !recoveryStore || !started || typeof draftKey !== 'string') {
      event.returnValue = false;
      return;
    }
    try {
      const drafts = recoveryStore.getDraftsForArchiveSync(started.archiveDir);
      event.returnValue = Boolean(drafts && Object.prototype.hasOwnProperty.call(drafts, draftKey));
    } catch {
      event.returnValue = false;
    }
  });

  ipcMain.on('desktop:get-recovery-drafts-sync', (event) => {
    if (!isMainSender(event) || !recoveryStore || !started) {
      event.returnValue = {};
      return;
    }
    try {
      const { safeDrafts, conflicts } = recoveryStore.reconcileDraftsForArchiveSync(started.archiveDir);
      if (conflicts.length) {
        pendingRecoveryConflicts.push(...conflicts);
      }
      event.returnValue = safeDrafts;
    } catch {
      event.returnValue = {};
    }
  });

  ipcMain.on('desktop:save-draft', (event, payload) => {
    if (!isMainSender(event) || !recoveryStore || !started || !payload || typeof payload !== 'object') return;
    void recoveryStore.saveDraft(started.archiveDir, payload.key, payload).catch(() => {});
  });

  ipcMain.on('desktop:save-draft-sync', (event, payload) => {
    if (!isMainSender(event) || !recoveryStore || !started || !payload || typeof payload !== 'object') {
      event.returnValue = false;
      return;
    }
    try {
      event.returnValue = recoveryStore.saveDraftSync(started.archiveDir, payload.key, payload);
    } catch {
      event.returnValue = false;
    }
  });

  // The same two, for a window that is closing and waits until it is done.
  ipcMain.handle('desktop:keep-draft', async (event, payload) => {
    if (!isMainSender(event) || !recoveryStore || !started || !payload || typeof payload !== 'object') return;
    await (typeof payload.text === 'string'
      ? recoveryStore.saveDraft(started.archiveDir, payload.key, payload)
      : recoveryStore.clearDraft(started.archiveDir, payload.key)).catch(() => {});
  });

  ipcMain.on('desktop:clear-draft', (event, payload) => {
    if (!isMainSender(event) || !recoveryStore || !started || !payload || typeof payload !== 'object') return;
    void recoveryStore.clearDraft(started.archiveDir, payload.key).catch(() => {});
  });

  ipcMain.on('desktop:open-dropped-files', (event, filePaths) => {
    if (!isMainSender(event) || !Array.isArray(filePaths)) return;
    const valid = filePaths.filter((p) => typeof p === 'string' && isSupportedDocumentPath(p));
    if (valid.length) {
      void importFilesAndReveal(valid);
    }
  });

  ipcMain.on('desktop:record-recent-files', (event, filePaths) => {
    if (!isMainSender(event) || !Array.isArray(filePaths)) return;
    for (const p of filePaths) {
      if (typeof p === 'string' && isSupportedDocumentPath(p)) {
        void persistRecentFile(p);
      }
    }
  });
}

async function createMainWindow(serverInfo, { preloadedBounds = undefined, preloadedLook = undefined, offsetFrom = undefined } = {}) {
  const allowedOrigin = `http://${serverInfo.host}:${serverInfo.port}`;
  // Load /ui/index.html?nohint directly so saved theme and light condition persist across restarts.
  const startUrl = serverInfo.token
    ? `${allowedOrigin}/ui/index.html?nohint&token=${encodeURIComponent(serverInfo.token)}`
    : `${allowedOrigin}/ui/index.html?nohint`;

  const savedBounds = smokeTest
    ? null
    : (preloadedBounds !== undefined ? preloadedBounds : await loadWindowState(getUserDataDir()));
  const resolvedBounds = resolveWindowBounds(
    savedBounds,
    screen.getAllDisplays(),
    screen.getPrimaryDisplay()
  );

  // Offset a second window cleanly from the current window so both stay visible and within the work area.
  let winX = resolvedBounds.x;
  let winY = resolvedBounds.y;
  let winW = resolvedBounds.width;
  let winH = resolvedBounds.height;
  let openMax = Boolean(resolvedBounds.isMaximized);
  let openFs = Boolean(resolvedBounds.isFullScreen);
  if (offsetFrom && !offsetFrom.isDestroyed()) {
    openMax = false;
    openFs = false;
    const src = offsetFrom.getBounds();
    const disp = screen.getDisplayMatching(src) || screen.getPrimaryDisplay();
    const wa = disp.workArea || disp.bounds;
    winW = Math.min(src.width, wa.width);
    winH = Math.min(src.height, wa.height);
    winX = src.x + 28;
    winY = src.y + 28;
    if (winX + winW > wa.x + wa.width) winX = wa.x + Math.max(0, wa.width - winW);
    if (winY + winH > wa.y + wa.height) winY = wa.y + Math.max(0, wa.height - winH);
  }

  const appIcon = resolveAppIconPath({ appDir: APP_DIR });
  const look = preloadedLook !== undefined ? preloadedLook : await loadLook(getUserDataDir());
  const win = new BrowserWindow({
    x: winX,
    y: winY,
    width: winW,
    height: winH,
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    title: formatWindowTitle(serverInfo.archiveDir),
    ...(appIcon ? { icon: appIcon } : {}),
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 20, y: 26 } } : edgeOptions(look || { night: nativeTheme.shouldUseDarkColors, height: 63 })),
    backgroundColor: look?.ground || (nativeTheme.shouldUseDarkColors ? '#171614' : '#efece4'),
    show: false,
    webPreferences: getSecureWebPreferences(PRELOAD_PATH),
  });
  const st = getWinState(win);
  st.preFullScreenBounds = { x: winX, y: winY, width: winW, height: winH };
  mainWindows.add(win);
  mainWindow = win;

  win.on('move', () => { scheduleRememberPreFullScreenBounds(win, st); });
  win.on('resize', () => { scheduleRememberPreFullScreenBounds(win, st); });
  win.once('show', () => { rememberPreFullScreenBounds(win, st); });
  win.on('closed', () => {
    cancelPreFullScreenBoundsTimer(st);
    cancelPostFullScreenBoundsTimer(st);
  });

  win.on('focus', () => {
    if (!win.isDestroyed()) mainWindow = win;
  });

  // Never allow trackpad pinch to visually magnify the Electron window (graphs, plates and canvases zoom themselves).
  // Inject focus-mode and platform chrome CSS on dom-ready so they apply before first paint without a late style recalc.
  const lockVisualZoom = () => { void win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {}); };
  win.webContents.on('dom-ready', () => {
    lockVisualZoom();
    void win.webContents.insertCSS(FOCUS_MODE_CSS).catch(() => {});
    if (process.platform === 'darwin') {
      void win.webContents.insertCSS(MAC_CHROME_CSS).catch(() => {});
    }
    if (OWN_EDGE) {
      void win.webContents.insertCSS(TOP_EDGE_CSS).catch(() => {});
    }
  });

  win.webContents.on('did-finish-load', () => {
    lockVisualZoom();
    if (process.platform === 'darwin') {
      sendMenuAction({ action: 'fullscreen-changed', active: win.isFullScreen() }, win);
    }
    if (OWN_EDGE) {
      sendMenuAction({ action: 'fullscreen-changed', active: win.isFullScreen() }, win);
    }
    if (focusMode && win === activeMainWindow()) {
      sendMenuAction({ action: 'focus-mode-changed', active: true }, win);
    }
    if (!smokeTest) {
      void flushPendingOpenFiles();
      if (pendingRecoveryConflicts.length && !win.isDestroyed()) {
        const items = pendingRecoveryConflicts.splice(0, pendingRecoveryConflicts.length);
        const paths = items.map((c) => c.conflictPath).filter(Boolean);
        void question(win, {
          type: 'info',
          title: 'Recovered copy kept aside',
          message: 'A chapter changed on disk since your last session.',
          detail: paths.length
            ? `Your newer file on disk was kept. The earlier recovery copy was saved to:\n${paths.join('\n')}`
            : 'Your newer file on disk was kept.',
        });
      }
    }
  });

  // If Studio blocks unload (save failed or unexpected reload while dirty), give the person an accurate choice.
  let askingToLeave = false;
  win.webContents.on('will-prevent-unload', (event) => {
    if (smokeTest || st.bypassUnloadPrompt) {
      event.preventDefault();
      return;
    }
    if (askingToLeave) return; // it is being asked already, and the page stays
    const saveFailed = st.lastCloseSaveFailed;
    const options = {
      type: 'warning',
      title: 'Unsaved writing',
      message: saveFailed
        ? 'Your latest changes could not be saved to the archive.'
        : 'Your latest changes are still being saved.',
      detail: saveFailed
        ? 'A recovery copy has been kept safely on this computer. You can close now and recover it next time you open Alexandria, or stay and retry saving.'
        : 'A recovery copy has been kept safely on this computer. Stay for a moment to finish saving, or leave now and recover it when you return.',
      buttons: [saveFailed ? 'Close Anyway (Keep Recovery Copy)' : 'Leave Anyway (Keep Recovery Copy)', 'Stay'],
      defaultId: 1,
      cancelId: 1,
    };
    const stay = () => {
      st.closeFlushed = false;
      st.lastCloseSaveFailed = false;
      quitRequested = false;
      unfreezeQuickNote();
    };
    // The page can ask when we know what to do again after a yes: close, or reload. Anything else is asked as before.
    const closing = st.closeFlushed;
    if (OWN_EDGE && asker.drawsFor(win.webContents) && (closing || st.reloadingWindow)) {
      askingToLeave = true; // the leaving is not allowed now: the page stays, and nothing of it is lost while you read
      st.closeFlushed = false;
      st.reloadingWindow = false;
      void question(win, options, { sync: true }).then((response) => {
        askingToLeave = false;
        if (response !== 0 || win.isDestroyed()) { stay(); return; }
        st.bypassUnloadPrompt = true;
        if (closing) {
          st.closeFlushed = true;
          if (quitRequested) app.quit();
          else win.close();
        } else {
          win.webContents.once('did-finish-load', () => { st.bypassUnloadPrompt = false; });
          win.webContents.reload();
        }
      });
      return;
    }
    if (dialog.showMessageBoxSync(win, options) === 0) event.preventDefault();
    else stay();
  });

  // Right-click spelling suggestions + edit context menu.
  const contents = win.webContents;
  contents.on('did-navigate', () => { rightMenu.page = null; asker.left(contents); });
  contents.on('render-process-gone', () => asker.left(contents));
  contents.on('destroyed', () => asker.left(contents));
  contents.on('did-finish-load', () => { st.reloadingWindow = false; });
  win.webContents.on('context-menu', (_event, params) => {
    const items = buildContextMenuTemplate(params, {
      spelling: OWN_EDGE ? spellingMenu : null, // where there is no row of menus, it is found here
      replaceMisspelling: (word) => win.webContents.replaceMisspelling(word),
      addToDictionary: (word) => win.webContents.session.addWordToSpellCheckerDictionary(word),
    });
    if (!items.length) return;
    const drawn = rightMenu.page === win.webContents ? contextMenuForPage(items, params) : [];
    if (!drawn.length) { if (rightMenu.page !== win.webContents) Menu.buildFromTemplate(items).popup({ window: win }); return; }
    rightMenu.items = items;
    win.webContents.send('desktop:right-menu', { id: ++rightMenu.id, x: params.x, y: params.y, items: drawn });
  });

  // Mouse side buttons / hardware navigation keys (Windows/Linux) and trackpad swipes (macOS).
  win.on('app-command', (_event, cmd) => {
    if (asker.standing) return;
    if (cmd === 'browser-backward') sendMenuAction({ action: 'go-back', via: 'app-command' }, win);
    else if (cmd === 'browser-forward') sendMenuAction({ action: 'go-forward', via: 'app-command' }, win);
  });
  win.on('swipe', (_event, direction) => {
    if (asker.standing) return;
    if (direction === 'left') sendMenuAction({ action: 'go-back', via: 'swipe' }, win);
    else if (direction === 'right') sendMenuAction({ action: 'go-forward', via: 'swipe' }, win);
  });

  // Resume quick-note global shortcut if window loses focus while Settings -> Keys was listening.
  win.on('blur', () => {
    if (quickNoteShortcuts && quickNoteShortcuts.suspended && !smokeTest) {
      const resumed = quickNoteShortcuts.resume();
      if (resumed) quickNoteShortcutStatus = resumed;
    }
  });

  // Keep macOS bar padding and focus chrome in sync with native full screen.
  win.on('enter-full-screen', () => {
    cancelPreFullScreenBoundsTimer(st);
    cancelPostFullScreenBoundsTimer(st);
    if (st.desiredFullScreen === false) {
      st.fullScreenTransition = true;
      win.setFullScreen(false);
      return;
    }
    st.desiredFullScreen = null;
    st.fullScreenTransition = false;
    sendMenuAction({ action: 'fullscreen-changed', active: true }, win);
  });

  win.on('leave-full-screen', () => {
    cancelPostFullScreenBoundsTimer(st);
    if (st.desiredFullScreen === true) {
      st.fullScreenTransition = true;
      win.setFullScreen(true);
      return;
    }
    st.desiredFullScreen = null;
    st.fullScreenTransition = false;
    if (!win.isDestroyed() && (process.platform === 'darwin' || !win.isMaximized()) && !win.isFullScreen() && !win.isMinimized()) {
      const savedPre = st.preFullScreenBounds ? { ...st.preFullScreenBounds } : null;
      const applyRestore = () => {
        if (win.isDestroyed() || win.isFullScreen() || win.isMinimized() || st.fullScreenTransition) return;
        if (process.platform !== 'darwin' && win.isMaximized()) return;
        const target = restoreBoundsAfterFullScreen(
          savedPre,
          win.getBounds(),
          screen.getAllDisplays(),
          screen.getPrimaryDisplay()
        );
        if (target) {
          win.setBounds(target, false);
        }
        rememberPreFullScreenBounds(win, st);
      };
      applyRestore();
      if (process.platform === 'darwin') {
        // On macOS, AppKit can apply a wider saved frame a tick after leave-full-screen fires
        // (and NSWindow.isZoomed reports isMaximized() true whenever it fills or exceeds workArea).
        st.postFsTimer = setTimeout(() => {
          st.postFsTimer = null;
          applyRestore();
        }, 140);
      }
    }
    sendMenuAction({ action: 'fullscreen-changed', active: false }, win);
    if (focusMode && win === activeMainWindow()) {
      focusMode = false;
      sendMenuAction({ action: 'focus-mode-changed', active: false }, win);
      rebuildMenu();
    }
  });

  // Crash recovery: log locally and reload while preserving recovery drafts.
  win.webContents.on('render-process-gone', (_event, details) => {
    const reason = (details && details.reason) || 'unknown';
    const exitCode = details && typeof details.exitCode === 'number' ? details.exitCode : null;
    if (recoveryStore) {
      void recoveryStore.recordCrash({
        kind: 'render-process-gone',
        reason,
        exitCode,
        route: currentSurface,
      });
    }
    if (reason === 'clean-exit' || smokeTest || win.isDestroyed()) return;
    crashReloadCount++;
    if (crashReloadCount <= 3) {
      void win.loadURL(startUrl).catch(() => {});
    } else {
      void dialog
        .showMessageBox(win, {
          type: 'error',
          title: 'Alexandria reloaded after a crash',
          message: 'The page stopped unexpectedly.',
          detail: 'Any unsaved writing has been kept for recovery. Click Reload to open Alexandria again.',
          buttons: ['Reload', 'Quit'],
          defaultId: 0,
        })
        .then(({ response }) => {
          if (response === 0 && !win.isDestroyed()) {
            crashReloadCount = 0;
            void win.loadURL(startUrl).catch(() => {});
          } else {
            app.quit();
          }
        });
    }
  });

  if (!smokeTest) {
    st.tracker = trackWindowState(win, getUserDataDir(), { x: winX, y: winY, width: winW, height: winH, isMaximized: openMax, isFullScreen: openFs });
    windowStateTracker = st.tracker;

    win.once('ready-to-show', () => {
      if (win.isDestroyed() || hideWindow) return;
      if (openMax) {
        win.maximize();
      }
      if (openFs) {
        win.setFullScreen(true);
      }
      win.show();
    });

    win.on('close', (event) => {
      if (st.closeFlushed) return;
      event.preventDefault();
      if (st.flushingClose || askingToLeave) return;
      st.flushingClose = true;
      void (async () => {
        const isLastMain = liveMainWindows().filter((w) => w !== win).length === 0;
        if (quickNoteWindow && !quickNoteWindow.isDestroyed() && (quitRequested || (isLastMain && process.platform !== 'darwin'))) {
          const qnFlush = await flushQuickNoteSaves(4000);
          if (!qnFlush.saved && !smokeTest) {
            returnQuickNote();
            st.flushingClose = false;
            quitRequested = false;
            return;
          }
        }
        const flushResult = await flushRendererSaves(win);
        if (flushResult && flushResult.reason === 'open-composer' && !smokeTest && !win.isDestroyed()) {
          const res = await question(win, {
            type: 'warning',
            title: 'Unsaved writing',
            message: 'You have an unsaved note or entry open.',
            detail: 'Stay to finish and save what you wrote, or close anyway and discard it?',
            buttons: ['Close Anyway', 'Stay'],
            defaultId: 1,
            cancelId: 1,
          }, { sync: true });
          if (res !== 0 || win.isDestroyed()) {
            st.flushingClose = false;
            quitRequested = false;
            unfreezeQuickNote();
            return;
          }
          st.bypassUnloadPrompt = !flushResult.unsaved; // asked and answered; a manuscript that could not be saved has a question of its own
        }
        st.lastCloseSaveFailed = closeSaveFailed(flushResult);
        await new Promise((r) => setTimeout(r, 30));
        await waitForInFlightWrites(4000);
        if (st.tracker) {
          await st.tracker.flush();
        }
        st.closeFlushed = true;
        st.flushingClose = false;
        if (!win.isDestroyed()) {
          win.close();
        }
      })();
    });
  }

  win.on('closed', () => {
    mainWindows.delete(win);
    const remaining = liveMainWindows();
    if (mainWindow === win) {
      mainWindow = remaining.length ? remaining[remaining.length - 1] : null;
      windowStateTracker = mainWindow ? getWinState(mainWindow).tracker : null;
    }
    if (remaining.length === 0) {
      if (focusMode) {
        focusMode = false;
        rebuildMenu();
      }
      if (quitRequested || process.platform !== 'darwin') {
        void closeSetupWindow();
        destroyQuickNoteWindow();
        if (quickNoteShortcuts) quickNoteShortcuts.unregisterOwn();
      }
    }
  });

  mainWindow = win;
  exportsOnDisk.observe(win, allowedOrigin);

  if (smokeTest) {
    runSmokeTest(win, serverInfo, startUrl);
  } else {
    void win.loadURL(startUrl);
  }

  return win;
}

function runSmokeTest(win, serverInfo, startUrl) {
  let settled = false;

  const finish = async (payload, exitCode) => {
    if (settled) return;
    settled = true;
    clearTimeout(timeoutId);
    process.stdout.write(`${JSON.stringify(payload)}\n`);
    if (!win.isDestroyed()) {
      win.destroy();
    }
    if (recoveryStore) {
      await recoveryStore.markCleanShutdown().catch(() => {});
    }
    await closeServer();
    if (tempSmokeUserDataDir) {
      try {
        fsSync.rmSync(tempSmokeUserDataDir, { recursive: true, force: true });
      } catch {
        // Ignore temp cleanup failure on Windows file locks.
      }
    }
    serverClosedForQuit = true;
    app.exit(exitCode);
  };

  const timeoutId = setTimeout(() => {
    void finish(
      {
        ok: false,
        error: 'Smoke test timed out waiting for Alexandria to load.',
        port: serverInfo.port,
        archiveDir: serverInfo.archiveDir,
      },
      1
    );
  }, 60000);

  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    void finish(
      {
        ok: false,
        error: `Failed to load (${errorCode}): ${errorDescription}`,
        url: validatedURL,
        port: serverInfo.port,
        archiveDir: serverInfo.archiveDir,
      },
      1
    );
  });

  win.webContents.once('did-finish-load', async () => {
    try {
      // Wait until the app module has finished booting (condition, not a fixed delay).
      await win.webContents.executeJavaScript(
        `new Promise((resolve) => {
          const deadline = Date.now() + 8000;
          const check = () => {
            if (
              window.AX &&
              typeof window.AX.setLight === 'function' &&
              window.ALEXANDRIA &&
              window.ALEXANDRIA.meta &&
              window.ALEXANDRIA.meta.live === true &&
              document.documentElement.getAttribute('data-surface')
            ) {
              resolve(true);
              return;
            }
            if (Date.now() >= deadline) {
              resolve(false);
              return;
            }
            setTimeout(check, 25);
          };
          check();
        })`,
        true
      );

      // If CLI documents were supplied (e.g. Explorer "Open with"), import them now.
      if (pendingOpenFiles.length) {
        await flushPendingOpenFiles();
      }

      const waitForThemeSource = async (expected, maxMs = 2000) => {
        const end = Date.now() + maxMs;
        while (nativeTheme.themeSource !== expected && Date.now() < end) {
          await new Promise((r) => setTimeout(r, 20));
        }
        return nativeTheme.themeSource;
      };

      // Explicitly switch to day first so archives saved in night mode still test both modes cleanly.
      await win.webContents.executeJavaScript(
        `(() => { if (window.AX && typeof window.AX.setLight === 'function') window.AX.setLight('day'); })()`,
        true
      );
      const dayThemeSource = await waitForThemeSource('light');

      // Switch to night mode and verify dark titlebar follows the theme.
      await win.webContents.executeJavaScript(
        `(() => { if (window.AX && typeof window.AX.setLight === 'function') window.AX.setLight('night'); })()`,
        true
      );
      const nightThemeSource = await waitForThemeSource('dark');

      // Switch back to day mode.
      await win.webContents.executeJavaScript(
        `(() => { if (window.AX && typeof window.AX.setLight === 'function') window.AX.setLight('day'); })()`,
        true
      );
      await waitForThemeSource('light');

      const check = await win.webContents.executeJavaScript(
        `(async () => {
          const A = window.ALEXANDRIA;
          const desktop = window.alexandriaDesktop;
          const state = desktop && typeof desktop.getState === 'function' ? await desktop.getState() : null;
          let remoteBlocked = false;
          try {
            await fetch('https://example.com/', { mode: 'no-cors' });
          } catch {
            remoteBlocked = true;
          }
          let notificationPermission = 'unknown';
          try {
            if (typeof Notification !== 'undefined' && typeof Notification.requestPermission === 'function') {
              notificationPermission = await Notification.requestPermission();
            }
          } catch {
            notificationPermission = 'denied';
          }
          const recoveredKeys = [];
          for (let i = 0; i < sessionStorage.length; i++) {
            const k = sessionStorage.key(i);
            if (k && k.startsWith('alexandria.draft.')) recoveredKeys.push(k);
          }
          return {
            title: document.title,
            url: window.location.href,
            hasAlexandria: Boolean(A),
            live: Boolean(A && A.meta && A.meta.live === true),
            works: Array.isArray(A?.works) ? A.works.length : -1,
            texts: Array.isArray(A?.texts) ? A.texts.length : -1,
            manuscripts: Array.isArray(A?.manuscripts) ? A.manuscripts.length : -1,
            annotations: Array.isArray(A?.annotations) ? A.annotations.length : -1,
            hasDesktopApi: Boolean(desktop && desktop.isDesktop === true),
            desktopKeys: desktop ? Object.keys(desktop).sort() : [],
            noNodeLeak: typeof window.require === 'undefined' && typeof window.process === 'undefined' && typeof window.ipcRenderer === 'undefined',
            remoteBlocked,
            notificationPermission,
            recoveredKeys,
            desktopState: state
          };
        })()`,
        true
      );

      const ok =
        check.live === true &&
        typeof check.title === 'string' &&
        check.title.includes('Alexandria') &&
        check.works >= 0 &&
        check.hasDesktopApi === true &&
        check.noNodeLeak === true &&
        check.remoteBlocked === true &&
        check.notificationPermission === 'denied' &&
        dayThemeSource === 'light' &&
        nightThemeSource === 'dark';

      await finish(
        {
          ok,
          port: serverInfo.port,
          archiveDir: serverInfo.archiveDir,
          title: check.title,
          url: check.url,
          live: check.live,
          works: check.works,
          texts: check.texts,
          manuscripts: check.manuscripts,
          annotations: check.annotations,
          hasDesktopApi: check.hasDesktopApi,
          desktopKeys: check.desktopKeys,
          noNodeLeak: check.noNodeLeak,
          remoteBlocked: check.remoteBlocked,
          notificationPermission: check.notificationPermission,
          recoveredKeys: check.recoveredKeys,
          dayThemeSource,
          nightThemeSource,
          recentFiles: desktopConfig ? desktopConfig.recentFiles : [],
          spellLanguages: spellState.languages,
          portableDir: portableAccessResult ? portableAccessResult.dir : null,
          portableDirWritable: portableAccessResult ? portableAccessResult.writable : true,
          portableNotice: portableAccessResult ? portableAccessResult.message : null,
        },
        ok ? 0 : 1
      );
    } catch (err) {
      await finish(
        {
          ok: false,
          error: err?.message || String(err),
          port: serverInfo.port,
          archiveDir: serverInfo.archiveDir,
        },
        1
      );
    }
  });

  win.loadURL(startUrl).catch((err) => {
    void finish(
      {
        ok: false,
        error: err?.message || String(err),
        port: serverInfo.port,
        archiveDir: serverInfo.archiveDir,
      },
      1
    );
  });
}

// Handle macOS open-file before ready as well as after ready.
app.on('open-file', (event, filePath) => {
  event.preventDefault();
  if (!isSupportedDocumentPath(filePath)) return;
  const win = activeMainWindow();
  if (started && win) {
    focusMainWindow(win);
    void importFilesAndReveal([filePath]);
  } else {
    pendingOpenFiles.push(path.resolve(filePath));
    if (started && !quitRequested && !smokeTest) {
      void reopenMainWindow();
    }
  }
});

const gotSingleInstanceLock = smokeTest ? true : app.requestSingleInstanceLock();
// The name Windows knows the app by is the one its shortcuts carry (appId in electron-builder.yml). Without it the window
// stands in the task bar apart from the pinned icon, and Windows calls the app "electron.app.Alexandria" in its messages.
if (process.platform === 'win32') app.setAppUserModelId('org.alexandria.desktop');

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, commandLine, workingDirectory) => {
    focusMainWindow();
    const incomingFiles = extractDocumentPathsFromArgv(commandLine.slice(1), workingDirectory || process.cwd());
    if (incomingFiles.length) {
      if (started && mainWindow && !mainWindow.isDestroyed()) {
        void importFilesAndReveal(incomingFiles);
      } else {
        pendingOpenFiles.push(...incomingFiles);
      }
    }
  });

  app.on('before-quit', (event) => {
    if (serverClosedForQuit) return;
    // Close open windows FIRST while the local server is still running so unsaved writing flushes cleanly.
    const openWins = liveMainWindows();
    if (openWins.length) {
      quitRequested = true;
      event.preventDefault();
      for (const w of openWins) w.close();
      return;
    }
    if (!started && !welcomeServer && !recoveryStore && !quickNoteWindow) return;
    event.preventDefault();
    void (async () => {
      if (quickNoteWindow && !quickNoteWindow.isDestroyed()) {
        const qnFlush = await flushQuickNoteSaves(4000);
        if (!qnFlush.saved && !smokeTest) {
          returnQuickNote();
          quitRequested = false;
          return;
        }
        destroyQuickNoteWindow();
      }
      if (quickNoteShortcuts) quickNoteShortcuts.unregisterOwn();
      await closeSetupWindow().catch(() => {});
      if (windowStateTracker) {
        await windowStateTracker.flush().catch(() => {});
      }
      if (recoveryStore) {
        await recoveryStore.markCleanShutdown().catch(() => {});
      }
      await lookSaved();
      await closeServer();
      serverClosedForQuit = true;
      app.quit();
    })();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' || quitRequested || smokeTest) {
      void (async () => {
        await closeWelcomeServer();
        if (recoveryStore) {
          await recoveryStore.markCleanShutdown().catch(() => {});
        }
        await lookSaved();
        await closeServer();
        serverClosedForQuit = true;
        app.quit();
      })();
    }
  });

  app.on('will-quit', () => {
    if (quickNoteShortcuts) quickNoteShortcuts.unregisterOwn();
  });

  app.on('activate', () => {
    if (!liveMainWindows().length && (!setupWindow || setupWindow.isDestroyed())) {
      if (started) {
        void reopenMainWindow();
      } else if (desktopConfig) {
        void openSetupWindow({ canCancel: false });
      }
    } else {
      focusMainWindow();
    }
  });

  app.on('web-contents-created', (_event, contents) => {
    hardenWebContents(contents, {
      getAllowedOrigins,
      openExternal: (url) => shell.openExternal(url),
    });
  });

  // Overlap Node-side startup (config, window bounds, recovery store, server module + SQLite warmStart)
  // with Electron/Chromium initialization before app.whenReady() resolves.
  const earlyUserDataDir = getUserDataDir();
  recoveryStore = new RecoveryStore(earlyUserDataDir);
  const earlyBootPromise = (async () => {
    const [loadedConfig, savedBounds, savedLook, portableAccess] = await Promise.all([
      loadDesktopConfig(earlyUserDataDir),
      smokeTest ? Promise.resolve(null) : loadWindowState(earlyUserDataDir),
      loadLook(earlyUserDataDir),
      checkPortableFolderAccess(process.env),
      recoveryStore.init(),
    ]);
    const needsFirstRun = !smokeTest && shouldShowFirstRun({
      cliArchiveDir: archiveDir,
      config: loadedConfig,
    });
    if (needsFirstRun) {
      return { ok: true, loadedConfig, savedBounds, savedLook, portableAccess, needsFirstRun: true, readOnlyArchive: null, serverInfo: null };
    }
    const targetArchive = archiveDir || (smokeTest ? undefined : loadedConfig.activeArchive);
    if (!smokeTest && targetArchive && !(await isPathWritable(targetArchive))) {
      return {
        ok: true,
        loadedConfig,
        savedBounds,
        savedLook,
        portableAccess,
        needsFirstRun: true,
        readOnlyArchive: path.resolve(targetArchive),
        serverInfo: null,
      };
    }
    const startArchiveServer = await getStartServer();
    const serverInfo = await startArchiveServer({ archiveDir: targetArchive, port: 0 });
    attachServerWriteObserver(serverInfo);
    await recoveryStore.markSessionStart(serverInfo.archiveDir).catch(() => {});
    return { ok: true, loadedConfig, savedBounds, savedLook, portableAccess, needsFirstRun: false, readOnlyArchive: null, serverInfo };
  })().catch((error) => ({ ok: false, error }));

let pdfExportSession = null;

function getPdfExportSession() {
  if (pdfExportSession) return pdfExportSession;
  const ses = session.fromPartition('pdf-export');
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.webRequest.onBeforeRequest((details, cb) => {
    try {
      const parsed = new URL(details.url);
      const ok = parsed.protocol === 'file:' || parsed.protocol === 'data:' || parsed.protocol === 'blob:';
      cb({ cancel: !ok });
    } catch {
      cb({ cancel: true });
    }
  });
  pdfExportSession = ses;
  return ses;
}

function registerInProcessPdfPrinter() {
  globalThis.__alexandriaPrintPdf = async (htmlPath, pdfPath, statsPath) => {
    const ses = getPdfExportSession();
    const win = new BrowserWindow({
      show: false,
      width: 1200,
      height: 1600,
      webPreferences: {
        session: ses,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    });
    try {
      await win.loadFile(htmlPath);
      const stats = await win.webContents.executeJavaScript(
        '(async () => { await document.fonts.ready; return window.__ALEX_PAGINATE__ ? window.__ALEX_PAGINATE__() : null; })()',
        true
      );
      const pdfBuf = await win.webContents.printToPDF({
        preferCSSPageSize: true,
        printBackground: true,
        margins: { top: 0, bottom: 0, left: 0, right: 0 },
      });
      await fs.writeFile(pdfPath, pdfBuf);
      if (statsPath && stats) {
        await fs.writeFile(statsPath, JSON.stringify(stats), 'utf8');
      }
    } finally {
      if (!win.isDestroyed()) win.destroy();
    }
  };
}

  app
    .whenReady()
    .then(async () => {
      const udDir = earlyUserDataDir;

      hardenSession(session.defaultSession, {
        getAllowedOrigins,
        isReader: contents => Boolean(contents && liveMainWindows().some((w) => w.webContents === contents)),
        allowDevTools: !app.isPackaged,
      });

      if (process.platform === 'darwin' && app.dock && typeof app.dock.setMenu === 'function' && !smokeTest) {
        app.dock.setMenu(Menu.buildFromTemplate([
          { label: 'New Window', click: () => void openNewWindow() },
        ]));
      }

      registerInProcessPdfPrinter();
      registerIpcHandlers();
      const { powerForReading } = await import('../server/routes/reading.mjs');
      powerForReading(powerMonitor);
      const notifyPower = (state) => {
        for (const w of liveMainWindows()) {
          try { w.webContents.send('desktop:power-state', state); } catch { /* window closing */ }
        }
      };
      powerMonitor.on('suspend', () => notifyPower('sleep'));
      powerMonitor.on('lock-screen', () => notifyPower('sleep'));
      powerMonitor.on('resume', () => notifyPower('wake'));
      powerMonitor.on('unlock-screen', () => notifyPower('wake'));

      // Keep every open window reachable when an external display is unplugged or rearranged.
      const keepWindowsOnScreen = () => {
        const displays = screen.getAllDisplays();
        const primary = screen.getPrimaryDisplay();
        for (const w of [...liveMainWindows(), setupWindow, quickNoteWindow]) {
          if (!w || w.isDestroyed() || w.isMaximized() || w.isFullScreen() || w.isMinimized()) continue;
          const fit = rescueWindowBounds(w.getBounds(), displays, primary);
          if (fit) w.setBounds(fit);
        }
      };
      screen.on('display-removed', keepWindowsOnScreen);
      screen.on('display-metrics-changed', keepWindowsOnScreen);

      const boot = await earlyBootPromise;
      if (!boot.ok) {
        throw boot.error;
      }

      desktopConfig = boot.loadedConfig;
      portableAccessResult = boot.portableAccess || null;

      if (!smokeTest && portableAccessResult && portableAccessResult.isPortable && !portableAccessResult.writable) {
        const choice = dialog.showMessageBoxSync({
          type: 'warning',
          title: portableAccessResult.title,
          message: portableAccessResult.message,
          detail: portableAccessResult.detail,
          buttons: ['Continue', 'Quit'],
          defaultId: 0,
          cancelId: 1,
        });
        if (choice !== 0) {
          if (boot.serverInfo) {
            started = boot.serverInfo;
            await closeServer();
          }
          if (recoveryStore) {
            await recoveryStore.markCleanShutdown().catch(() => {});
          }
          serverClosedForQuit = true;
          app.exit(0);
          return;
        }
      }

      if (!smokeTest && boot.readOnlyArchive) {
        dialog.showMessageBoxSync({
          type: 'warning',
          title: 'Archive folder is read-only',
          message: 'Alexandria cannot write to your archive folder.',
          detail: `Folder: ${boot.readOnlyArchive}\n\nChoose a writable folder for your archive.`,
          buttons: ['Choose Folder'],
          defaultId: 0,
        });
      }

      if (boot.needsFirstRun) {
        applyAndRefreshSpellcheck();
        rebuildMenu();
        await openSetupWindow({ canCancel: false });
      } else {
        started = boot.serverInfo;
        await createMainWindow(started, { preloadedBounds: boot.savedBounds, preloadedLook: boot.savedLook });
        applyAndRefreshSpellcheck();
        rebuildMenu();
      }

      // The person's own agents start Alexandria through a small file; after an update it points here.
      if (!smokeTest) void refreshStableMcpLauncher({ packaged: app.isPackaged }).catch(() => {});
      if (!smokeTest && app.isPackaged) void tidyUpdates(getUpdatesDir(), { upTo: getAppVersion() });

      if (!smokeTest) {
        applyQuickNoteShortcutConfig(desktopConfig ? desktopConfig.quickNote : null);
      }

      // Prune stale recent files lazily in the background after window creation.
      void pruneMissingRecentFiles(desktopConfig)
        .then(async (pruned) => {
          if (pruned.recentFiles.length !== desktopConfig.recentFiles.length) {
            desktopConfig = pruned;
            await saveDesktopConfig(udDir, desktopConfig).catch(() => {});
            rebuildMenu();
          }
        })
        .catch(() => {});
    })
    .catch(async (err) => {
      const message = formatStartupError(err);
      if (smokeTest) {
        process.stdout.write(`${JSON.stringify({ ok: false, error: message })}\n`);
      } else {
        console.error(`Failed to start Alexandria desktop app: ${message}`);
        if (app.isReady()) {
          dialog.showErrorBox('Alexandria could not start', message);
        }
      }
      await closeServer();
      serverClosedForQuit = true;
      app.exit(1);
    });
}

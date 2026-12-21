import { app, BrowserWindow, shell } from 'electron';
import { startServer } from '../server/index.mjs';

function parseDesktopArgs(argv, env = process.env) {
  let archiveDir =
    typeof env.ALEXANDRIA_ARCHIVE === 'string' && env.ALEXANDRIA_ARCHIVE.trim()
      ? env.ALEXANDRIA_ARCHIVE.trim()
      : undefined;
  let smokeTest =
    env.ALEXANDRIA_SMOKE_TEST === '1' ||
    String(env.ALEXANDRIA_SMOKE_TEST || '').toLowerCase() === 'true';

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
    } else if (arg === '--smoke-test') {
      smokeTest = true;
    }
  }

  return { archiveDir, smokeTest };
}

function isAllowedOrigin(targetUrl, allowedOrigin) {
  try {
    return new URL(targetUrl).origin === allowedOrigin;
  } catch {
    return false;
  }
}

function openExternalIfHttp(targetUrl) {
  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      void shell.openExternal(parsed.toString());
    }
  } catch {
    // Ignore malformed external URLs.
  }
}

const cliArgs = process.argv.slice(process.defaultApp ? 2 : 1);
const { archiveDir, smokeTest } = parseDesktopArgs(cliArgs, process.env);

let started = null;
let closingPromise = null;
let serverClosedForQuit = false;
let mainWindow = null;

async function closeServer() {
  if (!started) return;
  if (!closingPromise) {
    const instance = started;
    started = null;
    closingPromise = instance.close().catch(() => {});
  }
  await closingPromise;
}

function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }
  mainWindow.focus();
}

function createMainWindow(serverInfo) {
  const allowedOrigin = `http://${serverInfo.host}:${serverInfo.port}`;
  const startUrl = serverInfo.token
    ? `${allowedOrigin}/?token=${encodeURIComponent(serverInfo.token)}`
    : `${allowedOrigin}/`;

  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 640,
    title: 'Alexandria',
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  if (!smokeTest) {
    win.once('ready-to-show', () => {
      if (!win.isDestroyed()) {
        win.show();
      }
    });
  }

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!isAllowedOrigin(url, allowedOrigin)) {
      openExternalIfHttp(url);
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedOrigin(url, allowedOrigin)) {
      event.preventDefault();
      openExternalIfHttp(url);
    }
  });

  win.webContents.on('will-redirect', (event, url) => {
    if (!isAllowedOrigin(url, allowedOrigin)) {
      event.preventDefault();
      openExternalIfHttp(url);
    }
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  mainWindow = win;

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
    await closeServer();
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
  }, 15000);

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
      const check = await win.webContents.executeJavaScript(
        `(() => {
          const A = window.ALEXANDRIA;
          return {
            title: document.title,
            url: window.location.href,
            hasAlexandria: Boolean(A),
            live: Boolean(A && A.meta && A.meta.live === true),
            works: Array.isArray(A?.works) ? A.works.length : -1,
            texts: Array.isArray(A?.texts) ? A.texts.length : -1,
            manuscripts: Array.isArray(A?.manuscripts) ? A.manuscripts.length : -1,
            annotations: Array.isArray(A?.annotations) ? A.annotations.length : -1
          };
        })()`,
        true
      );

      const ok =
        check.live === true &&
        typeof check.title === 'string' &&
        check.title.includes('Alexandria') &&
        check.works >= 0;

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

const gotSingleInstanceLock = smokeTest ? true : app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    focusMainWindow();
  });

  app.on('before-quit', (event) => {
    if (serverClosedForQuit || !started) return;
    event.preventDefault();
    void closeServer().finally(() => {
      serverClosedForQuit = true;
      app.quit();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' || smokeTest) {
      void closeServer().finally(() => {
        serverClosedForQuit = true;
        app.quit();
      });
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && started) {
      createMainWindow(started);
    } else {
      focusMainWindow();
    }
  });

  app
    .whenReady()
    .then(async () => {
      started = await startServer({ archiveDir, port: 0 });
      createMainWindow(started);
    })
    .catch(async (err) => {
      const message = err?.message || String(err);
      if (smokeTest) {
        process.stdout.write(`${JSON.stringify({ ok: false, error: message })}\n`);
      } else {
        console.error(`Failed to start Alexandria desktop app: ${message}`);
      }
      await closeServer();
      serverClosedForQuit = true;
      app.exit(1);
    });
}

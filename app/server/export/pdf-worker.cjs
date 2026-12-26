// Electron worker process for print-quality PDF export.
// Launched with ELECTRON_RUN_AS_NODE unset: loads the generated print HTML file,
// runs the in-page DOM book paginator, waits for fonts, prints to PDF at exact CSS trim size,
// writes the PDF and layout stats JSON, and exits cleanly.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');

const htmlPath = process.argv[2];
const pdfPath = process.argv[3];
const statsPath = process.argv[4];
const profileDir = process.argv[5];

if (!htmlPath || !pdfPath) {
  console.error('Usage: electron pdf-worker.cjs <htmlPath> <pdfPath> [statsPath] [profileDir]');
  process.exit(2);
}

// Isolate every export worker's profile directory so parallel saves never fight over Chromium's profile lock.
if (profileDir) {
  try {
    fs.mkdirSync(profileDir, { recursive: true });
    app.setPath('userData', profileDir);
  } catch (err) {
    console.error(err && err.stack ? err.stack : String(err));
    process.exit(1);
  }
}

app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-software-rasterizer');
app.commandLine.appendSwitch('disable-dev-shm-usage');

let settled = false;
let activeWin = null;

function finish(code, err) {
  if (settled) return;
  settled = true;
  if (err) {
    console.error(err && err.stack ? err.stack : String(err));
  }
  try {
    if (activeWin && !activeWin.isDestroyed()) activeWin.destroy();
  } catch {
    // Ignore teardown errors
  }
  app.exit(code);
}

process.on('uncaughtException', (err) => finish(1, err));
process.on('unhandledRejection', (err) => finish(1, err));
app.on('window-all-closed', () => {});

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 1200,
    height: 1600,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  activeWin = win;

  win.webContents.on('render-process-gone', (_ev, details) => {
    finish(1, new Error(`PDF renderer process exited unexpectedly (${details?.reason || 'unknown'}).`));
  });
  win.on('unresponsive', () => {
    finish(1, new Error('PDF renderer became unresponsive.'));
  });

  try {
    await win.loadFile(htmlPath);
    let debuggerAttached = false;
    try {
      win.webContents.debugger.attach('1.3');
      debuggerAttached = true;
      await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { media: 'print' });
    } catch {
      // Fall back to default media if CDP emulation is unavailable
    }
    const stats = await win.webContents.executeJavaScript(
      '(async () => { await document.fonts.ready; return window.__ALEX_PAGINATE__ ? window.__ALEX_PAGINATE__() : null; })()',
      true
    );
    if (debuggerAttached) {
      try { win.webContents.debugger.detach(); } catch {}
    }
    const pdfBuf = await win.webContents.printToPDF({
      preferCSSPageSize: true,
      printBackground: true,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
    });
    fs.writeFileSync(pdfPath, pdfBuf);
    if (statsPath && stats) {
      fs.writeFileSync(statsPath, JSON.stringify(stats), 'utf8');
    }
    finish(0);
  } catch (err) {
    finish(1, err);
  }
}).catch((err) => {
  finish(1, err);
});

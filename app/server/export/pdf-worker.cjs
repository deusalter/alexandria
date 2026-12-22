// Electron worker process for print-quality PDF export.
// Launched with ELECTRON_RUN_AS_NODE unset: loads the generated print HTML file,
// runs the in-page DOM book paginator, waits for fonts, prints to PDF at exact CSS trim size,
// writes the PDF and layout stats JSON, and exits cleanly.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');

const htmlPath = process.argv[2];
const pdfPath = process.argv[3];
const statsPath = process.argv[4];

if (!htmlPath || !pdfPath) {
  console.error('Usage: electron pdf-worker.cjs <htmlPath> <pdfPath> [statsPath]');
  process.exit(2);
}

app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-software-rasterizer');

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
    fs.writeFileSync(pdfPath, pdfBuf);
    if (statsPath && stats) {
      fs.writeFileSync(statsPath, JSON.stringify(stats), 'utf8');
    }
    win.destroy();
    app.exit(0);
  } catch (err) {
    console.error(err && err.stack ? err.stack : String(err));
    if (!win.isDestroyed()) win.destroy();
    app.exit(1);
  }
}).catch((err) => {
  console.error(err && err.stack ? err.stack : String(err));
  app.exit(1);
});

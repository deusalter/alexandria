// 0.1.0 installed, used, then 0.2.0 installed over it. Everything lives in one temporary folder.
//   node upgrade.mjs <app dir> <0.1.0 setup.exe> <0.2.0 setup.exe> <0.2.0 portable.exe> <out dir>
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { appEnv } from './app-env.mjs';

const [appDir, oldSetup, newSetup, portable, out] = process.argv.slice(2).map((p) => (p === '-' ? null : path.resolve(p)));
const { _electron: electron } = createRequire(path.join(appDir, 'package.json'))('playwright-core');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alx-upgrade-'));
const install = path.join(root, 'install');
const archive = path.join(root, 'archive');
const ud = path.join(root, 'ud');
const exe = path.join(install, 'Alexandria.exe');
const uninstaller = path.join(install, 'Uninstall Alexandria.exe');
fs.mkdirSync(out, { recursive: true });

const env = appEnv(root);

const report = { root };
const note = (k, v) => { report[k] = v; console.log(k, JSON.stringify(v)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 150000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch (e) { last = e; }
    await sleep(200);
  }
  throw new Error(`Waited too long for ${what}${last ? `: ${last.message}` : ''}`);
}

const ps = (script) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' }).trim();
/** What Windows lists under Apps, and the shortcuts, for Alexandria. */
const installed = () => JSON.parse(ps(
  "$r = @(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like '*Alexandria*' } | ForEach-Object { $_.DisplayVersion });"
  + "$s = (Test-Path (Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs\\Alexandria.lnk'));"
  + "$d = (Test-Path (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Alexandria.lnk'));"
  + "@{ versions = $r; startMenu = $s; desktop = $d } | ConvertTo-Json -Compress",
));
const running = () => ps("@(Get-Process Alexandria -ErrorAction SilentlyContinue).Count");

function hashes(dir) {
  const found = new Map();
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else found.set(path.relative(dir, p).replaceAll('\\', '/'), crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'));
    }
  };
  walk(dir);
  return found;
}
const compare = (before, after) => ({
  gone: [...before.keys()].filter((k) => !after.has(k)),
  changed: [...before.keys()].filter((k) => after.has(k) && after.get(k) !== before.get(k)),
  added: [...after.keys()].filter((k) => !before.has(k)),
});
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

function setup(file, args) {
  const started = Date.now();
  const r = spawnSync(file, args, { timeout: 300000 }); // the installer as the person runs it
  assert.equal(r.status, 0, `${path.basename(file)} ended with ${r.status} ${r.error?.message || ''}`);
  return Math.round((Date.now() - started) / 1000);
}

const errors = [];
let app = null;
async function launch(args) {
  app = await electron.launch({ executablePath: exe, args, env, timeout: 120000 });
  app.on('window', (w) => {
    w.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    w.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()} ${m.location()?.url || ''}`); });
  });
  return app;
}
async function mainPage() {
  const page = await until('the main window', () => app.windows().find((w) => w.url().includes('/ui/index.html')));
  await until('the page to be ready', () => page.evaluate(() => Boolean(window.AX?.live && window.ALEXANDRIA?.works?.length)));
  return page;
}
const bounds = () => app.evaluate(({ BrowserWindow }) =>
  BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('/ui/index.html')).getBounds());
async function close() {
  await app.close();
  app = null;
  await until('the app to be gone', () => running() === '0', 60000);
}

async function quickNote(page, words) {
  const opened = app.windows().find((w) => w.url().includes('quick-note'));
  const next = opened ? null : app.waitForEvent('window', { timeout: 30000 });
  await page.evaluate(() => window.alexandriaDesktop.openQuickNote());
  const slip = opened || await next;
  await slip.locator('#qn-body').waitFor({ state: 'visible', timeout: 20000 });
  await slip.locator('#qn-body').fill(words);
  await slip.locator('#qn-body').press('Escape');
  const dir = path.join(archive, 'memory', 'yours');
  await until('the quick note on disk', () => fs.readdirSync(dir).some((f) => fs.readFileSync(path.join(dir, f), 'utf8').includes(words)), 30000);
}

const inChapter = (page, id) => until('the Studio page', () => page.evaluate((i) => window.AX.state.route?.surface === 'studio' && Boolean(window.AX.state.page?.view) && location.hash.includes(i), id));
/** The first words showing in the Reader, whatever way it lays its pages. */
const topWords = () => {
  const main = document.querySelector('#main').getBoundingClientRect();
  const seen = [...document.querySelectorAll('#main p, #main li, #main blockquote')].find((e) => {
    const r = e.getBoundingClientRect();
    return r.bottom > main.top + 80 && r.top < innerHeight && r.right > 0 && r.left < innerWidth && e.textContent.trim().length > 20;
  });
  return seen ? seen.textContent.replace(/\s+/g, ' ').trim().slice(0, 90) : null;
};
const SENTENCE = 'Written in the first version, and still here after the second.';
let manuscript = null;

try {
  assert.equal(running(), '0', 'no Alexandria may be running before this starts');
  const before = installed();
  assert.equal(before.versions.length, 0, 'no Alexandria may be installed before this starts');
  assert.ok(!before.startMenu && !before.desktop, 'no Alexandria shortcuts before this starts');

  // ---- 0.1.0, as a new person meets it ----
  note('oldInstallSeconds', setup(oldSetup, ['/S', '/NOASSOC', `/D=${install}`]));
  note('oldInstalled', installed());
  await launch(['--user-data-dir', ud]);
  const welcome = await until('the welcome window', async () => {
    for (const w of app.windows()) if (await w.evaluate(() => Boolean(window.alexandriaSetup)).catch(() => false)) return w;
    return null;
  });
  const chosen = await welcome.evaluate((p) => window.alexandriaSetup.openArchive({ path: p, includeStarterBooks: true }), archive)
    .catch((e) => ({ closed: e.message }));
  assert.ok(!chosen?.error, chosen?.error);
  let page = await mainPage();
  note('oldVersion', await app.evaluate(({ app: a }) => a.getVersion()));

  await page.evaluate(async () => {
    const themes = await import('/ui/js/themes.js');
    themes.setTheme('tacet', { chosen: true });
    themes.setLight('night');
  });
  // a place well into a book: its third part, scrolled down
  await page.evaluate(() => window.AX.go('#reader'));
  await until('the Reader', () => page.evaluate(() => window.AX.state.route?.surface === 'reader' && Boolean(window.AX.store.get('last.reader'))));
  const textId = await page.evaluate(() => window.AX.store.get('last.reader').replace(/-\d+$/, '-3'));
  await page.evaluate((id) => window.AX.go('#reader/' + id), textId);
  await until('the third part', () => page.evaluate((id) => window.AX.store.get('last.reader') === id, textId));
  await sleep(2500);
  for (let i = 0; i < 4; i++) { await page.keyboard.press('PageDown'); await sleep(900); }
  await sleep(2500);
  const placeKey = 'place.' + textId.replace(/^t-/, 'w-').replace(/-3$/, '');
  const oldPlace = await page.evaluate((k) => window.AX.store.get(k), placeKey);
  note('readingIn', textId);
  note('oldPlace', oldPlace);
  note('oldWordsAtTheTop', await page.evaluate(topWords));

  manuscript = await page.evaluate(async () => {
    const { api } = await import('/ui/js/archive.js');
    const made = await api('POST', '/api/manuscripts', { title: 'Upgrade rehearsal' });
    await window.AX.live.refreshCorpus();
    return made.id || made.manuscript?.id;
  });
  await page.evaluate((id) => window.AX.go(`#studio/${id}/01`), manuscript);
  await inChapter(page, manuscript);
  await page.evaluate(() => window.AX.state.page.view.focus());
  await page.keyboard.type(SENTENCE);
  const manuscriptDir = path.join(archive, 'manuscripts', manuscript);
  const written = () => [...hashes(manuscriptDir).keys()].some((f) => f.endsWith('.md') && fs.readFileSync(path.join(manuscriptDir, f), 'utf8').includes(SENTENCE));
  await until('the sentence on disk', written);
  await quickNote(page, 'A quick note from the first version.');

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
    .find((w) => w.webContents.getURL().includes('/ui/index.html')).setBounds({ x: 90, y: 70, width: 1180, height: 740 }));
  await sleep(2000);
  const oldBounds = await bounds();
  note('oldBounds', oldBounds);
  await close();
  const oldState = readJson(path.join(archive, 'state.json'));
  note('oldState', oldState);
  note('savedArchiveIsOurs', path.resolve(readJson(path.join(ud, 'desktop-config.json')).activeArchive) === path.resolve(archive));

  // ---- 0.2.0 over it, as a double click would: no folder named ----
  const kept = hashes(archive);
  const oldWindowFile = fs.readFileSync(path.join(ud, 'window-state.json'), 'utf8');
  note('oldWindowFile', JSON.parse(oldWindowFile));
  note('filesInArchive', kept.size);
  note('newInstallSeconds', setup(newSetup, ['/S', '/currentuser'])); // the command the lead runs
  note('newInstalled', installed());
  note('installedOverTheSameFolder', fs.existsSync(exe) && !fs.existsSync(path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Alexandria', 'Alexandria.exe')));
  note('archiveUntouchedByInstaller', compare(kept, hashes(archive)));
  note('windowFileUntouchedByInstaller', fs.readFileSync(path.join(ud, 'window-state.json'), 'utf8') === oldWindowFile);
  note('noticesInstalled', fs.statSync(path.join(install, 'resources', 'THIRD-PARTY-LICENSES.txt')).size);

  errors.length = 0;
  await launch(['--user-data-dir', ud]);
  page = await mainPage();
  note('newVersion', await app.evaluate(({ app: a }) => a.getVersion()));
  note('newArchiveIsOurs', (await page.evaluate(() => window.ALEXANDRIA_STATE_META?.archive || null)));
  note('newBounds', await bounds());
  note('topEdge', await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('/ui/index.html')); return { menuBar: w.isMenuBarVisible(), above: w.getContentBounds().y - w.getBounds().y }; }));
  note('topEdgeFiles', createRequire(path.join(appDir, 'package.json'))('@electron/asar').listPackage(path.join(install, 'resources', 'app.asar')).filter((f) => /top-edge/.test(f)));
  note('newLooks', await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, light: document.documentElement.dataset.light, hash: location.hash })));
  await page.screenshot({ path: path.join(out, 'after-first-launch.png'), timeout: 20000 }).catch((e) => note('screenshotFailed', e.message));

  await page.evaluate((id) => window.AX.go(`#studio/${id}/01`), manuscript);
  await inChapter(page, manuscript);
  await until('the sentence in the Studio', () => page.evaluate((s) => window.AX.state.page.view.state.doc.toString().includes(s), SENTENCE).then((v) => v)
    .catch(() => page.locator('#main').innerText().then((t) => t.includes(SENTENCE))), 30000);
  note('sentenceInStudio', true);

  await page.evaluate(() => window.AX.go('#reader'));
  await until('the Reader again', () => page.evaluate(() => window.AX.state.route?.surface === 'reader'));
  await sleep(4000);
  note('newPlace', await page.evaluate((k) => window.AX.store.get(k), placeKey));
  note('newReadingIn', await page.evaluate(() => window.AX.store.get('last.reader')));
  note('newWordsAtTheTop', await page.evaluate(topWords));
  await page.screenshot({ path: path.join(out, 'place-after.png'), timeout: 20000 }).catch(() => {});

  // every place opens on an archive 0.1.0 made
  const places = {};
  for (const place of ['library', 'reader', 'studio', 'human-memory', 'agent-memory', 'discovery', 'graph', 'settings']) {
    const had = errors.length;
    await page.evaluate((p) => window.AX.go('#' + p), place);
    await sleep(2500);
    places[place] = { words: (await page.locator('#main').innerText()).length, errors: errors.slice(had) };
    await page.screenshot({ path: path.join(out, `after-${place}.png`), timeout: 20000 }).catch(() => {});
  }
  note('places', places);
  await page.evaluate(() => window.AX.go('#settings/about'));
  await page.locator('.set-built summary').first().waitFor({ timeout: 20000 });
  note('builtWith', (await page.locator('.set-built summary').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ')));
  await page.screenshot({ path: path.join(out, 'after-about.png'), timeout: 20000 }).catch(() => {});
  note('aboutVersion', (await page.locator('#main').innerText()).match(/0\.\d\.\d/g));

  // ---- what is new and leans on Windows itself: reading a scanned page, and a voice of this computer ----
  try { // a runner may have no reader of pictures or voices: that is said, not failed on
  const scan = path.join(root, "harbour-scan.pdf");
  execFileSync(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), "scan-pdf.mjs"), scan]);
  await page.evaluate(() => window.AX.go("#library"));
  await sleep(1500);
  await page.locator("input.lib-picker:not([webkitdirectory])").first().setInputFiles(scan).catch(async () => {
    await page.evaluate(async (bytes) => { const { api } = await import("/ui/js/archive.js"); await api("POST", "/api/import/queue?name=harbour-scan.pdf", new Uint8Array(bytes), { raw: true, headers: { "Content-Type": "application/octet-stream" } }); }, [...fs.readFileSync(scan)]);
  });
  const scanText = await until("the scan in the Library", () => page.evaluate(async () => { await window.AX.live.refreshCorpus(); const w = window.ALEXANDRIA.works.find((x) => /harbour/i.test(x.title)); return w ? w.id.replace(/^w-/, "t-") + "-1" : null; }), 90000);
  await page.evaluate((id) => window.AX.go("#reader/" + id), scanText);
  await page.locator(".ocr-foot .ocr-start").click({ timeout: 30000 });
  note("scanRead", await until("words from the scan", () => page.evaluate(() => { const t = document.querySelector(".book")?.textContent.replaceAll("\u00AD", "") || ""; return /before noon/i.test(t) && t.replace(/\s+/g, " ").trim().slice(0, 200); }), 120000));
  await page.screenshot({ path: path.join(out, "scan-read.png"), timeout: 20000 }).catch(() => {});
  await page.evaluate((id) => window.AX.go("#reader/" + id), textId);
  await sleep(4000);
  note("listenOffered", await page.locator(".read-foot button", { hasText: /^Listen/ }).count());
  } catch (e) { note('scanOrListenNotTried', e.message.slice(0, 300)); await page.evaluate(() => window.AX.go('#library')); }
  const exported = await page.evaluate(async (id) => {
    const { api } = await import('/ui/js/archive.js');
    const made = {};
    for (const format of ['docx', 'pdf']) {
      try { const got = await api('POST', `/api/export/manuscript/${id}`, { format, preset: 'essay' });
        made[format] = typeof got === 'string' ? { starts: got.slice(0, 4), characters: got.length } : got; }
      catch (e) { made[format] = e.message; }
    }
    return made;
  }, manuscript);
  note('exported', exported);
  await quickNote(page, 'A quick note from the second version.');
  note('quickNoteWorks', true);
  await sleep(1500);
  await close();
  note('archiveAfterUse', compare(kept, hashes(archive)));
  note('newState', readJson(path.join(archive, 'state.json')));
  note('errorsInNewVersion', errors);

  // ---- the portable file, on a copy of the same archive ----
  if (portable) {
  const portableCopy = path.join(root, 'portable', path.basename(portable));
  fs.mkdirSync(path.dirname(portableCopy));
  fs.copyFileSync(portable, portableCopy);
  fs.cpSync(archive, path.join(root, 'archive-portable'), { recursive: true });
  const t0 = Date.now();
  const r = spawnSync(portableCopy, ['--archive', path.join(root, 'archive-portable'), '--user-data-dir', path.join(root, 'ud-portable'), '--smoke-test'], { env, timeout: 300000, encoding: 'utf8' });
  const bad = spawnSync(portableCopy, ['--archive', path.join(archive, 'state.json'), '--user-data-dir', path.join(root, 'ud-portable-bad'), '--smoke-test'], { env, timeout: 300000 });
  note('portableFailsOnABadArchive', bad.status);
  note('portableOpenedTheCopy', compare(hashes(archive), hashes(path.join(root, 'archive-portable'))).changed);
  note('portable', { exit: r.status, seconds: Math.round((Date.now() - t0) / 1000), says: `${r.stdout}`.trim().slice(0, 600) });
  }
} catch (err) {
  note('failed', err.stack || String(err));
  note('errorsSeen', errors);
  process.exitCode = 1;
} finally {
  // Only what this run started and installed.
  if (app) await app.close().catch(() => {});
  if (fs.existsSync(uninstaller)) {
    spawnSync(uninstaller, ['/S'], { timeout: 300000 });
    await until('the uninstall', () => !fs.existsSync(exe) && installed().versions.length === 0, 120000).catch((e) => note('uninstall', e.message));
  }
  note('afterUninstall', { ...installed(), exeThere: fs.existsSync(exe), installFolderThere: fs.existsSync(install), archiveFiles: fs.existsSync(archive) ? hashes(archive).size : 0, running: running() });
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
}

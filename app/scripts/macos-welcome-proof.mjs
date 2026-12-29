// Real macOS proof of The Pharos welcome on an unpacked Alexandria.app:
// archive chooser -> empty archive -> zero agents -> Arrival, drag by top strip,
// Stations 1–2 with native traffic lights, green-button fullscreen & back at
// Station 2 and Station 5, quit mid-Station 3 with half a sentence and reopen,
// invented Obsidian vault in ~/Documents discovered natively, and Library arrival.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(APP_DIR, 'dist');

if (process.platform !== 'darwin') {
  console.error('macos-welcome-proof.mjs must run on macOS.');
  process.exit(1);
}

let outDir = path.resolve(APP_DIR, '..', 'welcome-mac-shots');
for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i] === '--out' && process.argv[i + 1]) {
    outDir = path.resolve(process.argv[++i]);
  }
}
await fsp.mkdir(outDir, { recursive: true });

function findUnpackedApp() {
  const candidates = [
    path.join(DIST_DIR, 'mac-arm64', 'Alexandria.app'),
    path.join(DIST_DIR, 'mac', 'Alexandria.app'),
    path.join(DIST_DIR, 'mac-universal', 'Alexandria.app'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'Contents', 'MacOS', 'Alexandria'))) return c;
  }
  throw new Error('Unpacked Alexandria.app not found under ' + DIST_DIR);
}

const appBundle = findUnpackedApp();
const exePath = path.join(appBundle, 'Contents', 'MacOS', 'Alexandria');
try { execFileSync('xattr', ['-cr', appBundle], { stdio: 'ignore' }); } catch {}

const report = {
  macos: execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim(),
  arch: process.arch,
  appBundle,
  startedAt: new Date().toISOString(),
  checks: {},
  captures: [],
  pageErrors: [],
  failedHttp: [],
};

function saveReport() {
  try { fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2)); } catch {}
}

function screenShot(name) {
  const file = path.join(outDir, `${name}.png`);
  const res = spawnSync('screencapture', ['-x', file], { encoding: 'utf8', timeout: 15000 });
  const ok = res.status === 0 && fs.existsSync(file) && fs.statSync(file).size > 1000;
  report.captures.push({ name: `${name}.png`, kind: 'screencapture', ok, status: res.status, stderr: (res.stderr || '').trim() });
  console.log(`[shot] ${name}: screencapture=${ok}`);
  saveReport();
  return ok;
}

async function snap(page, name) {
  const scOk = screenShot(name);
  try {
    await page.screenshot({ path: path.join(outDir, `${name}-page.png`) });
  } catch (e) {
    report.captures.push({ name: `${name}-page.png`, kind: 'page', ok: false, err: String(e?.message || e) });
  }
  return scOk;
}

function runSwift(code, args = []) {
  const res = spawnSync('swift', ['-e', code, ...args.map(String)], { encoding: 'utf8', timeout: 25000 });
  return { status: res.status, stdout: (res.stdout || '').trim(), stderr: (res.stderr || '').trim() };
}

function checkAccessibilityAndDrag(x1, y1, x2, y2) {
  const swift = `
import CoreGraphics
import ApplicationServices
import Foundation
let trusted = AXIsProcessTrusted()
print("AX_TRUSTED=\\(trusted)")
let x1 = Double(CommandLine.arguments[1])!
let y1 = Double(CommandLine.arguments[2])!
let x2 = Double(CommandLine.arguments[3])!
let y2 = Double(CommandLine.arguments[4])!
let p1 = CGPoint(x: x1, y: y1)
let p2 = CGPoint(x: x2, y: y2)
CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: p1, mouseButton: .left)?.post(tap: .cghidEventTap)
usleep(80_000)
CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: p1, mouseButton: .left)?.post(tap: .cghidEventTap)
for i in 1...12 {
  let t = Double(i) / 12.0
  let pt = CGPoint(x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t)
  CGEvent(mouseEventSource: nil, mouseType: .leftMouseDragged, mouseCursorPosition: pt, mouseButton: .left)?.post(tap: .cghidEventTap)
  usleep(25_000)
}
CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: p2, mouseButton: .left)?.post(tap: .cghidEventTap)
print("DRAG_POSTED=true")
`;
  return runSwift(swift, [Math.round(x1), Math.round(y1), Math.round(x2), Math.round(y2)]);
}

function clickScreenPoint(x, y) {
  const swift = `
import CoreGraphics
import Foundation
let pt = CGPoint(x: Double(CommandLine.arguments[1])!, y: Double(CommandLine.arguments[2])!)
CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left)?.post(tap: .cghidEventTap)
usleep(80_000)
CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: pt, mouseButton: .left)?.post(tap: .cghidEventTap)
usleep(60_000)
CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: pt, mouseButton: .left)?.post(tap: .cghidEventTap)
usleep(60_000)
let park = CGPoint(x: 500, y: 400)
CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: park, mouseButton: .left)?.post(tap: .cghidEventTap)
print("CLICK_POSTED=true")
`;
  return runSwift(swift, [Math.round(x), Math.round(y)]);
}

function parkCursor(x = 500, y = 400) {
  const swift = `
import CoreGraphics
import Foundation
let pt = CGPoint(x: Double(CommandLine.arguments[1])!, y: Double(CommandLine.arguments[2])!)
CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left)?.post(tap: .cghidEventTap)
`;
  return runSwift(swift, [Math.round(x), Math.round(y)]);
}

// Prepare clean temp paths and an invented Obsidian vault inside ~/Documents.
const homeDir = os.homedir();
const docsDir = path.join(homeDir, 'Documents');
const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'alex-mac-welcome-'));
const udDir = path.join(tmpRoot, 'UserData');
const chosenArchive = path.join(tmpRoot, 'EmptyArchive');
const vaultDir = path.join(docsDir, 'Field Notes Vault');
const obsCfgDir = path.join(homeDir, 'Library', 'Application Support', 'obsidian');
const obsCfgPath = path.join(obsCfgDir, 'obsidian.json');
const hadObsCfg = fs.existsSync(obsCfgPath);
const prevObsCfg = hadObsCfg ? await fsp.readFile(obsCfgPath, 'utf8') : null;
const hadVault = fs.existsSync(vaultDir);

let appInst = null;

function cleanEnv() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ALEXANDRIA_HIDE_WINDOW;
  delete env.ALEXANDRIA_ARCHIVE;
  // Use a clean system PATH so no agent CLIs are discovered on the runner.
  env.PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
  return env;
}

async function launchApp(extraArgs = []) {
  return electron.launch({
    executablePath: exePath,
    args: ['--user-data-dir', udDir, ...extraArgs],
    cwd: tmpRoot,
    env: cleanEnv(),
    timeout: 90000,
  });
}

async function getWinBounds(inst) {
  return inst.evaluate(({ BrowserWindow, screen }) => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
    const disp = screen.getPrimaryDisplay();
    return {
      bounds: win ? win.getBounds() : null,
      fullScreen: win ? win.isFullScreen() : false,
      display: { size: disp.size, workArea: disp.workArea, scaleFactor: disp.scaleFactor },
    };
  });
}

async function toggleFullscreen(inst, page, want, label) {
  const info = await getWinBounds(inst);
  let method = 'electron-api';
  let cgRes = null;
  if (want && info.bounds) {
    // Try pressing the real native green button (trafficLightPosition { x: 20, y: 26 } -> green dot center at +66, +32).
    cgRes = clickScreenPoint(info.bounds.x + 66, info.bounds.y + 32);
    const entered = await page.waitForFunction(() => document.documentElement.classList.contains('desktop-fullscreen'), null, { timeout: 3000, polling: 100 }).then(() => true).catch(() => false);
    if (entered) method = 'native-green-button-cgevent';
  }
  if (method === 'electron-api') {
    await inst.evaluate(({ BrowserWindow }, flag) => {
      const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
      if (win) win.setFullScreen(flag);
    }, want);
    await page.waitForFunction((flag) => document.documentElement.classList.contains('desktop-fullscreen') === flag, want, { timeout: 20000, polling: 100 });
  }
  await page.waitForTimeout(900);
  parkCursor(500, 400);
  await page.waitForTimeout(250);
  const after = await getWinBounds(inst);
  report.checks[label] = { want, method, cgRes, after };
}

try {
  // 0. Create invented Obsidian vault in ~/Documents and register it in macOS obsidian.json.
  await fsp.mkdir(path.join(vaultDir, '.obsidian'), { recursive: true });
  await fsp.mkdir(path.join(vaultDir, 'Journal'), { recursive: true });
  await fsp.mkdir(path.join(vaultDir, 'Reading Notes'), { recursive: true });
  await fsp.writeFile(path.join(vaultDir, '.obsidian', 'app.json'), '{}');
  await fsp.writeFile(path.join(vaultDir, 'Journal', 'Harbour Log.md'), '# Harbour Log\n\nFog cleared at dawn.\n');
  await fsp.writeFile(path.join(vaultDir, 'Reading Notes', 'Melville Notes.md'), '# Melville Notes\n\nLoomings opens with salt air.\n');
  await fsp.mkdir(obsCfgDir, { recursive: true });
  await fsp.writeFile(obsCfgPath, JSON.stringify({ vaults: { v1: { path: vaultDir, open: true, ts: Date.now() } } }));

  // 1. First launch WITHOUT --archive -> real macOS Archive Chooser window.
  appInst = await launchApp();
  const chooser = await appInst.firstWindow({ timeout: 60000 });
  await chooser.waitForSelector('#path-input', { timeout: 30000 });
  await chooser.waitForFunction(() => Boolean(document.getElementById('path-input')?.value), null, { timeout: 10000 }).catch(() => {});
  await chooser.waitForTimeout(500);
  const chooserBounds = await getWinBounds(appInst);
  report.checks.display = chooserBounds.display;
  report.checks.archiveChooser = { bounds: chooserBounds.bounds };
  await snap(chooser, '01-mac-archive-chooser');

  // Choose our fresh empty archive folder (keep starter books unchecked so the archive is truly empty -> Pharos welcome!).
  await chooser.locator('#path-input').fill(chosenArchive);
  await chooser.waitForTimeout(500);
  const starterChecked = await chooser.locator('#starter-check').isChecked().catch(() => false);
  if (starterChecked) await chooser.locator('#starter-check').uncheck();
  await chooser.waitForFunction(() => !document.getElementById('open-btn')?.disabled, null, { timeout: 15000 });

  const mainWinPromise = appInst.waitForEvent('window', { timeout: 60000 });
  await chooser.locator('#open-btn').click();
  const page = await mainWinPromise;
  page.on('pageerror', (e) => report.pageErrors.push(e.message));
  page.on('response', (r) => { if (r.status() >= 400) report.failedHttp.push(`${r.status()} ${r.url()}`); });

  // Wait for The Pharos to open automatically on the empty archive.
  await page.waitForSelector('.page.pharos .ph-canvas', { timeout: 60000 });
  await appInst.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
    if (win) { win.show(); win.focus(); }
  });
  await page.waitForTimeout(1200);
  const arrivalInfo = await getWinBounds(appInst);
  const arrivalDom = await page.evaluate(() => ({
    hash: location.hash,
    desktopMac: document.documentElement.classList.contains('desktop-mac'),
    nav: document.documentElement.dataset.nav || 'top',
    vw: window.innerWidth, vh: window.innerHeight, dpr: window.devicePixelRatio,
    dragStripDrag: getComputedStyle(document.querySelector('.page.pharos'), '::before').webkitAppRegion || '',
  }));
  report.checks.arrival = { ...arrivalInfo, ...arrivalDom };
  await snap(page, '02-mac-arrival');

  // 2. Test dragging the window by the top sky strip (x: bounds.x + 260, y: bounds.y + 18).
  const beforeDrag = (await getWinBounds(appInst)).bounds;
  const dragRes = beforeDrag ? checkAccessibilityAndDrag(beforeDrag.x + 260, beforeDrag.y + 18, beforeDrag.x + 360, beforeDrag.y + 58) : null;
  await page.waitForTimeout(350);
  const afterDrag = (await getWinBounds(appInst)).bounds;
  const moved = Boolean(beforeDrag && afterDrag && (Math.abs(afterDrag.x - beforeDrag.x) > 10 || Math.abs(afterDrag.y - beforeDrag.y) > 10));
  report.checks.windowDrag = { beforeDrag, afterDrag, moved, dragRes };
  if (moved && beforeDrag) {
    // Re-center so subsequent shots are nicely framed.
    await appInst.evaluate(({ BrowserWindow }, b) => {
      const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
      if (win) win.setPosition(b.x, b.y);
    }, beforeDrag);
    await page.waitForTimeout(200);
  }

  // 3. Advance to Station 1 (open Moby-Dick spread), then mark a sentence -> Station 2 (Sky + native traffic lights).
  if (!(await page.locator('.ph-s1 .ph-spread').isVisible().catch(() => false))) {
    await page.locator('.ph-skip').click();
  }
  await page.waitForSelector('.ph-s1 .ph-spread .ph-sent', { timeout: 15000 });
  await page.waitForTimeout(450);
  await snap(page, '03-mac-s1-open');

  await page.locator('.ph-sent').nth(1).click();
  await page.waitForSelector('.ph-s2 .ph-sky .ph-stone.is-lit', { timeout: 10000 });
  await page.waitForTimeout(450);
  const s2Metrics = await page.evaluate(() => {
    const b = document.querySelector('.ph-back')?.getBoundingClientRect();
    return {
      phBack: b ? { left: Math.round(b.left), top: Math.round(b.top), right: Math.round(b.right), bottom: Math.round(b.bottom) } : null,
      clearOfTL: Boolean(b && (b.left >= 84 || b.top >= 46)),
    };
  });
  report.checks.station2 = s2Metrics;
  await snap(page, '04-mac-s2-sky');

  // 4. Full screen and back at Station 2.
  await toggleFullscreen(appInst, page, true, 'fullscreenS2Enter');
  await snap(page, '05-mac-s2-fullscreen');
  await toggleFullscreen(appInst, page, false, 'fullscreenS2Exit');
  const s2AfterFs = await page.evaluate(() => {
    const b = document.querySelector('.ph-back')?.getBoundingClientRect();
    return b ? { left: Math.round(b.left), top: Math.round(b.top) } : null;
  });
  report.checks.station2AfterFs = s2AfterFs;
  await snap(page, '06-mac-s2-after-fullscreen');

  // 5. Open Moby-Dick card -> Station 3 -> quote & type half a sentence -> QUIT mid-Station 3!
  await page.locator('.ph-stone.is-lit').click();
  await page.waitForSelector('.ph-stone-card .ph-card-next', { timeout: 10000 });
  await page.waitForTimeout(300);
  await snap(page, '07-mac-s2-card');

  await page.locator('.ph-card-next').click();
  await page.waitForSelector('.ph-s3 .ph-editor', { timeout: 10000 });
  await page.locator('.ph-quote-btn').click();
  const halfSentence = 'Ishmael goes to sea whenever November';
  await page.locator('.ph-editor').fill(halfSentence);
  await page.waitForTimeout(400);
  await snap(page, '08-mac-s3-half-written');

  // Quit Alexandria cleanly right in the middle of Station 3 (do NOT click Continue).
  saveReport();
  console.log('[step] quitting mid-Station 3...');
  await appInst.close();
  appInst = null;
  console.log('[step] quit cleanly, reopening...');
  await new Promise((r) => setTimeout(r, 800));

  // 6. Reopen Alexandria with the exact same user-data-dir (no --archive) and inspect where it lands & whether draft survived!
  appInst = await launchApp();
  const page2 = await appInst.firstWindow({ timeout: 60000 });
  page2.on('pageerror', (e) => report.pageErrors.push(e.message));
  page2.on('response', (r) => { if (r.status() >= 400) report.failedHttp.push(`${r.status()} ${r.url()}`); });
  await page2.waitForFunction(() => Boolean(window.ALEXANDRIA?.meta?.live), null, { timeout: 60000, polling: 50 });
  await page2.waitForSelector('.ph-s3 .ph-editor', { timeout: 15000 }).catch(() => {});
  await appInst.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
    if (win) { win.show(); win.focus(); }
  });
  await page2.waitForTimeout(900);
  const reopenState = await page2.evaluate(async () => {
    const ed = document.querySelector('.ph-s3 .ph-editor');
    const quote = document.querySelector('.ph-sheet-quote');
    const list = await fetch('/api/notes/list').then((r) => r.json()).catch(() => null);
    return {
      hash: location.hash,
      station: document.querySelector('.page.pharos')?.dataset?.station || null,
      hasEditor: Boolean(ed),
      editorVal: ed ? ed.value : null,
      quotedOnSheet: Boolean(quote && !quote.hidden),
      notesCount: (list?.notes || []).length,
    };
  });
  report.checks.reopenMidStation3 = { expectedDraft: halfSentence, ...reopenState };
  await snap(page2, '09-mac-reopen-mid-s3');

  // Finish Station 3 -> Sunrise -> Station 5 (Make it yours).
  if (reopenState.hasEditor) {
    if (!reopenState.editorVal) await page2.locator('.ph-editor').fill(halfSentence + ' comes to the soul.');
    else await page2.locator('.ph-editor').fill(reopenState.editorVal + ' comes to the soul.');
    await page2.locator('.ph-continue').click();
  } else {
    await page2.evaluate(() => window.AX.go('#pharos?station=4'));
  }
  await page2.waitForSelector('.ph-sunrise .ph-sunrise-next', { timeout: 15000 });
  await page2.waitForTimeout(500);
  await snap(page2, '10-mac-s4-sunrise');

  await page2.locator('.ph-sunrise-next').click();
  await page2.waitForSelector('.ph-setup .ph-looks.is-ready', { timeout: 15000 });
  await page2.waitForSelector('.ph-ag-rest', { timeout: 15000 });
  await page2.waitForFunction(() => !document.querySelector('.ph-win-view.is-painting'), null, { timeout: 8000, polling: 150 }).catch(() => {});
  await page2.waitForTimeout(500);
  const setupMetrics = await page2.evaluate(async () => {
    const agents = await fetch('/api/agents').then((r) => r.json()).catch(() => null);
    const found = await fetch('/api/import/found').then((r) => r.json()).catch(() => null);
    const h1 = document.querySelector('.ph-setup h1')?.getBoundingClientRect();
    const wm = document.querySelector('#head .wordmark')?.getBoundingClientRect();
    const open = document.querySelector('.ph-open-lib')?.getBoundingClientRect();
    const pageEl = document.querySelector('.page.pharos.is-setup');
    const ctrlLeaks = [...document.querySelectorAll('[title]')].filter((el) => /\bCtrl\b/i.test(el.getAttribute('title') || '')).map((el) => el.getAttribute('title'));
    return {
      agents,
      found,
      agentsText: document.querySelector('.ph-agents')?.textContent?.trim() || '',
      sourcesText: document.querySelector('.ph-sources')?.textContent?.trim() || '',
      h1Top: h1 ? Math.round(h1.top) : null,
      wmTop: wm ? Math.round(wm.top) : null,
      openInView: Boolean(open && open.bottom <= window.innerHeight + 1),
      scrollOver: pageEl ? Math.max(0, Math.round(pageEl.scrollHeight - pageEl.clientHeight)) : 0,
      ctrlLeaks,
    };
  });
  report.checks.station5Setup = setupMetrics;
  await snap(page2, '11-mac-s5-setup');

  // 7. Full screen and back at Station 5 (Setup).
  await toggleFullscreen(appInst, page2, true, 'fullscreenS5Enter');
  await snap(page2, '12-mac-s5-fullscreen');
  await toggleFullscreen(appInst, page2, false, 'fullscreenS5Exit');
  await snap(page2, '13-mac-s5-after-fullscreen');

  // 8. Click Bring in on the invented Obsidian vault in ~/Documents -> Move in -> Back to Setup.
  const obsRow = page2.locator('.ph-source-row', { hasText: 'Field Notes Vault' }).locator('.ph-bring');
  const obsVisible = await obsRow.isVisible().catch(() => false);
  report.checks.obsidianDiscovered = obsVisible;
  if (obsVisible) {
    await obsRow.click();
    await page2.waitForFunction(() => location.hash.startsWith('#human-memory/movein'), null, { timeout: 15000 });
    await page2.waitForSelector('.mv-table, .mv-nb, .mv-go', { timeout: 15000 }).catch(() => {});
    await page2.waitForTimeout(600);
    const mvHead = await page2.evaluate(() => {
      const h = document.querySelector('.mv h1, .mv .mv-head, .mind-head h1, .mv-name')?.getBoundingClientRect();
      return {
        railFolded: document.documentElement.dataset.railFolded || null,
        headRect: h ? { left: Math.round(h.left), top: Math.round(h.top), right: Math.round(h.right), bottom: Math.round(h.bottom) } : null,
      };
    });
    report.checks.moveinHeader = mvHead;
    await snap(page2, '14-mac-obsidian-movein');
    // Return to Setup: on narrow displays the left bar auto-folds (#head inert), so use Cmd+[ (real Mac Back) with back-command fallback.
    await page2.keyboard.press('Meta+BracketLeft');
    const backOk = await page2.waitForSelector('.ph-setup .ph-open-lib', { timeout: 3000 }).then(() => true).catch(() => false);
    if (!backOk) {
      await page2.evaluate(() => window.AX?.commands?.run?.('back') ?? window.history.back());
      await page2.waitForSelector('.ph-setup .ph-open-lib', { timeout: 15000 });
    }
    report.checks.moveinBackViaShortcut = backOk;
    await page2.waitForTimeout(450);
  }

  // 9. Open your library -> final Library arrival on macOS with left bar.
  await page2.locator('.ph-open-lib').click();
  await page2.waitForSelector('.page.library', { timeout: 15000 });
  await page2.waitForTimeout(600);
  await snap(page2, '15-mac-library');

  await appInst.close();
  appInst = null;
  report.finishedAt = new Date().toISOString();

  // Verify the core real-Mac acceptance criteria.
  assert.equal(report.pageErrors.length, 0, 'Page errors: ' + report.pageErrors.join(' | '));
  assert.equal(report.failedHttp.length, 0, 'Failed HTTP: ' + report.failedHttp.join(' | '));
  assert.equal(report.checks.arrival?.desktopMac, true, 'Expected desktop-mac class on macOS');
  assert.equal(report.checks.windowDrag?.moved, true, 'Top sky strip did not drag window');
  assert.equal(report.checks.station2?.clearOfTL, true, '.ph-back overlapped native traffic lights');
  assert.equal(report.checks.reopenMidStation3?.editorVal, halfSentence, 'Half-written draft lost across quit/reopen');
  assert.equal(report.checks.reopenMidStation3?.quotedOnSheet, true, 'Quoted passage lost across quit/reopen');
  assert.equal(report.checks.station5Setup?.ctrlLeaks?.length, 0, 'Found Ctrl shortcut hints on macOS');
  assert.equal(report.checks.obsidianDiscovered, true, 'Invented Obsidian vault in ~/Documents was not discovered');
  console.log('MACOS_WELCOME_PROOF_DONE');
} finally {
  if (appInst) await appInst.close().catch(() => {});
  await fsp.writeFile(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
  if (hadObsCfg && prevObsCfg !== null) {
    await fsp.writeFile(obsCfgPath, prevObsCfg).catch(() => {});
  } else {
    await fsp.rm(obsCfgPath, { force: true }).catch(() => {});
  }
  if (!hadVault) await fsp.rm(vaultDir, { recursive: true, force: true }).catch(() => {});
  await fsp.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
}

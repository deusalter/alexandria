import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { importEpubBuffer } from '../server/epub.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { createSampleEpub } from '../tests/ui-harness.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(APP_DIR, 'dist');

if (process.platform !== 'darwin') {
  console.error('macos-dmg-proof.mjs must run on macOS.');
  process.exit(1);
}

let outDir = path.resolve(APP_DIR, '..', 'macos-screenshots');
for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i] === '--out' && process.argv[i + 1]) {
    outDir = path.resolve(process.argv[++i]);
  }
}

await fsp.mkdir(outDir, { recursive: true });

const distFiles = await fsp.readdir(DIST_DIR);
const armDmgName = distFiles.find((f) => /^Alexandria-.*-arm64\.dmg$/i.test(f));
const x64DmgName = distFiles.find((f) => /^Alexandria-.*-x64\.dmg$/i.test(f));
assert.ok(armDmgName, `Missing arm64 DMG in ${DIST_DIR}`);
assert.ok(x64DmgName, `Missing x64 DMG in ${DIST_DIR}`);

const armStat = await fsp.stat(path.join(DIST_DIR, armDmgName));
const x64Stat = await fsp.stat(path.join(DIST_DIR, x64DmgName));
console.log(`Built DMGs: ${armDmgName} (${(armStat.size / 1048576).toFixed(1)} MB), ${x64DmgName} (${(x64Stat.size / 1048576).toFixed(1)} MB)`);
assert.ok(armStat.size > 50 * 1024 * 1024, 'arm64 DMG unexpectedly small');
assert.ok(x64Stat.size > 50 * 1024 * 1024, 'x64 DMG unexpectedly small');

// 0. Both DMGs: the seal is whole, the app is built for its chip, and what Gatekeeper says about a
// downloaded copy. The findings go to gatekeeper.txt, beside the screenshots.
const report = [];
const note = (line) => {
  report.push(line);
  console.log(line);
};
const run = (cmd, args, timeout = 60000) => {
  const res = spawnSync(cmd, args, { encoding: 'utf8', timeout });
  const out = `${res.stdout || ''}${res.stderr || ''}${res.error ? res.error.message : ''}`.trim();
  note(`$ ${cmd} ${args.join(' ')}\n${out}\n(exit ${res.status})`);
  return { status: res.status, out };
};

async function installFromDmg(dmgName, dir) {
  const mount = path.join(dir, 'mount');
  const app = path.join(dir, 'Alexandria.app');
  await fsp.mkdir(mount, { recursive: true });
  execFileSync('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mount, path.join(DIST_DIR, dmgName)], { stdio: 'inherit' });
  try {
    execFileSync('ditto', [path.join(mount, 'Alexandria.app'), app], { stdio: 'inherit' });
  } finally {
    execFileSync('hdiutil', ['detach', mount, '-force'], { stdio: 'inherit' });
  }
  return app;
}

async function proveSignatureAndGatekeeper(tmp) {
  note(`macOS ${execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim()} on ${process.arch}`);
  // Hosted runners may have Gatekeeper switched off, which would make every answer "accepted".
  if (!/assessments enabled/.test(run('spctl', ['--status']).out)) {
    run('sudo', ['-n', 'spctl', '--global-enable']);
    run('spctl', ['--status']);
  }
  const rosetta = process.arch === 'arm64' && spawnSync('arch', ['-x86_64', '/usr/bin/true']).status === 0;

  for (const [arch, dmgName, machine] of [['arm64', armDmgName, 'arm64'], ['x64', x64DmgName, 'x86_64']]) {
    note(`\n=== ${dmgName} ===`);
    const app = await installFromDmg(dmgName, path.join(tmp, arch));
    const binary = path.join(app, 'Contents', 'MacOS', 'Alexandria');

    assert.equal(run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app]).status, 0, `${dmgName}: the signature does not verify`);
    assert.match(run('codesign', ['--display', '--verbose=2', app]).out, /Signature=adhoc|Authority=Developer ID/, `${dmgName}: not signed`);
    assert.equal(run('lipo', ['-archs', binary]).out, machine, `${dmgName}: built for the wrong chip`);

    // What a browser download leaves on the app once it is dragged out of the DMG.
    const when = Math.floor(Date.now() / 1000).toString(16);
    run('xattr', ['-r', '-w', 'com.apple.quarantine', `0083;${when};Safari;${randomUUID()}`, app]);
    run('spctl', ['--assess', '--type', 'execute', '--verbose=4', app]);

    if (arch === process.arch) {
      // Open it the way a double-click would, and photograph whatever macOS puts on the screen.
      // Not waited for: `open` does not return while the warning is up.
      spawn('open', [app], { stdio: 'ignore', detached: true }).unref();
      await new Promise((r) => setTimeout(r, 10000));
      run('screencapture', ['-x', path.join(outDir, '00-gatekeeper-first-open.png')]);
      const warning = run('osascript', ['-e', 'tell application "System Events" to get {name, value of every static text of every window, name of every button of every window} of process "CoreServicesUIAgent"'], 20000);
      // Reading the dialog needs a permission the machine may not give; when it does, hold it to this.
      assert.ok(!/damaged/i.test(warning.out), `${dmgName}: macOS calls the app damaged`);
      // Dismissed, so that it is not standing in front of the screenshots that follow.
      run('osascript', ['-e', 'tell application "System Events" to click button "Done" of window 1 of process "CoreServicesUIAgent"'], 20000);
      const started = run('pgrep', ['-f', binary]).status === 0;
      note(started ? 'With quarantine on: the app STARTED.' : 'With quarantine on: the app did NOT start.');
      spawnSync('pkill', ['-f', binary]);
      spawnSync('killall', ['CoreServicesUIAgent']);
    }

    run('xattr', ['-d', '-r', 'com.apple.quarantine', app]);
    // Signed or not is one question, whether it starts is another. The other chip runs through Rosetta.
    if (arch === process.arch || rosetta) {
      const dir = path.join(tmp, arch);
      const began = Date.now();
      const smoke = run(binary, ['--smoke-test', '--archive', path.join(dir, 'Archive'), '--user-data-dir', path.join(dir, 'UserData')], 300000);
      note(`Smoke test took ${Math.round((Date.now() - began) / 1000)} s.`);
      // A killed process can still exit 0, so only the app's own answer counts.
      const ok = /"ok":true/.test(smoke.out);
      if (arch === process.arch) assert.ok(ok, `${dmgName}: the smoke test did not pass`);
      else note(ok ? `${dmgName}: starts under Rosetta.` : `${dmgName}: NOT shown to start under Rosetta.`);
    }
  }
}

const sigRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'alex-mac-sig-'));
try {
  await proveSignatureAndGatekeeper(sigRoot);
} finally {
  await fsp.writeFile(path.join(outDir, 'gatekeeper.txt'), `${report.join('\n')}\n`);
  await fsp.rm(sigRoot, { recursive: true, force: true }).catch(() => {});
}

const targetDmg = path.join(DIST_DIR, process.arch === 'arm64' ? armDmgName : x64DmgName);
const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'alex-mac-proof-'));
const mountPoint = path.join(tmpRoot, 'dmg-mount');
const appsDir = path.join(tmpRoot, 'Applications');
const installedApp = path.join(appsDir, 'Alexandria.app');
const archiveDir = path.join(tmpRoot, 'Archive');
const udDir = path.join(tmpRoot, 'UserData');

let mounted = false;
let appInst = null;

try {
  // 1. Mount DMG and install Alexandria.app into a temporary Applications folder.
  await fsp.mkdir(mountPoint, { recursive: true });
  await fsp.mkdir(appsDir, { recursive: true });
  execFileSync('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mountPoint, targetDmg], { stdio: 'inherit' });
  mounted = true;

  const dmgApp = path.join(mountPoint, 'Alexandria.app');
  assert.ok(fs.existsSync(dmgApp), 'Alexandria.app not found inside mounted DMG');
  execFileSync('ditto', [dmgApp, installedApp], { stdio: 'inherit' });

  execFileSync('hdiutil', ['detach', mountPoint, '-force'], { stdio: 'inherit' });
  mounted = false;

  // Clear quarantine, as Open Anyway would let it run, and verify Info.plist document types & icons.
  try {
    execFileSync('xattr', ['-cr', installedApp], { stdio: 'ignore' });
  } catch {
    // No quarantine attribute present.
  }

  const plistJson = execFileSync('plutil', ['-convert', 'json', '-o', '-', path.join(installedApp, 'Contents', 'Info.plist')], { encoding: 'utf8' });
  const plist = JSON.parse(plistJson);
  const docExts = (plist.CFBundleDocumentTypes || []).flatMap((t) => t.CFBundleTypeExtensions || []).map((e) => String(e).toLowerCase());
  assert.ok(docExts.includes('epub'), `Info.plist missing .epub document type: ${JSON.stringify(docExts)}`);
  assert.ok(docExts.includes('pdf'), `Info.plist missing .pdf document type: ${JSON.stringify(docExts)}`);
  assert.ok(fs.existsSync(path.join(installedApp, 'Contents', 'Resources', 'book.icns')), 'book.icns missing in bundle Resources');
  for (const name of ['THIRD-PARTY-LICENSES.txt', 'LICENSES.chromium.html', 'LICENSE.electron.txt']) {
    assert.ok(fs.existsSync(path.join(installedApp, 'Contents', 'Resources', name)), `${name} missing in bundle Resources`);
  }

  // 2. Prepare a temporary archive with a book and a manuscript so Library, Reader, Studio, and Settings have real content.
  await ensureArchiveLayout(archiveDir);
  const { work } = await importEpubBuffer(
    archiveDir,
    createSampleEpub({
      title: 'The Harbour Charts',
      author: 'Clara Lindholm',
      chapters: [
        {
          title: 'Chapter I',
          body: [
            'The soundings along the northern shoal were entered in brown ink while rain drummed against the lantern glass.',
            'Every headland kept its old seamark and its second name.',
          ],
        },
      ],
    }),
    'harbour-charts.epub'
  );
  const { manuscript } = await createManuscript(archiveDir, { title: 'Notes on Soundings', kind: 'novel' });
  await saveManuscriptChapter(archiveDir, manuscript.id, 1, {
    title: 'Chapter 1',
    text: 'Opening lines of the draft in the macOS Studio.\n\nSecond paragraph to verify typography, margins, and shortcuts.',
  });

  // 3. Launch installed Alexandria.app with a real window.
  const exePath = path.join(installedApp, 'Contents', 'MacOS', 'Alexandria');
  assert.ok(fs.existsSync(exePath), `Missing macOS binary at ${exePath}`);
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ALEXANDRIA_HIDE_WINDOW;
  delete env.ALEXANDRIA_ARCHIVE;

  appInst = await electron.launch({
    executablePath: exePath,
    args: ['--archive', archiveDir, '--user-data-dir', udDir],
    cwd: tmpRoot,
    env,
    timeout: 90000,
  });

  const page = await appInst.firstWindow({ timeout: 60000 });
  await appInst.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
      win.setSize(1280, 800);
      win.center();
      win.show();
      win.focus();
    }
  });

  const failedHttp = [];
  const pageErrors = [];
  page.on('response', (res) => {
    if (res.status() >= 400) failedHttp.push(`${res.status()} ${res.url()}`);
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.waitForFunction(() => Boolean(window.ALEXANDRIA?.meta?.live), null, { timeout: 60000, polling: 25 });

  // 4. Verify macOS native menus.
  const menuSummary = await appInst.evaluate(({ Menu }) => {
    const appMenu = Menu.getApplicationMenu();
    if (!appMenu) return null;
    return appMenu.items.map((m) => ({
      label: m.label,
      items: (m.submenu?.items || []).map((i) => ({ label: i.label, accelerator: i.accelerator || null, role: i.role || null })),
    }));
  });
  assert.ok(menuSummary && menuSummary[0]?.label === 'Alexandria', `Expected macOS Alexandria app menu, got: ${JSON.stringify(menuSummary?.map((m) => m.label))}`);
  assert.ok(menuSummary[0].items.some((i) => i.label === 'Settings…' && i.accelerator === 'CmdOrCtrl+,'), 'macOS app menu must include Settings… (Cmd+,)');
  const fileMenu = menuSummary.find((m) => m.label === 'File');
  assert.ok(fileMenu?.items.some((i) => i.label === 'Reveal Archive in Finder'), 'File menu must say Reveal Archive in Finder on macOS');
  const goMenu = menuSummary.find((m) => m.label === 'Go');
  assert.ok(goMenu?.items.some((i) => i.label === 'Back' && i.accelerator === 'Cmd+['), 'Go -> Back must use Cmd+[ on macOS');
  const viewMenu = menuSummary.find((m) => m.label === 'View');
  assert.ok(viewMenu?.items.some((i) => i.accelerator === 'Ctrl+Command+F'), 'View must include macOS full screen Ctrl+Command+F');

  // 5. Verify window buttons clearance in #head and take Library (day) screenshot.
  await page.evaluate(() => { window.location.hash = '#library'; });
  await page.waitForFunction(() => document.documentElement.getAttribute('data-surface') === 'library', null, { timeout: 25000, polling: 50 });
  await page.waitForTimeout(600);

  const barMetrics = await page.evaluate(() => {
    const root = document.documentElement;
    const head = document.getElementById('head');
    const mark = head?.querySelector('.wordmark');
    const headStyle = head ? getComputedStyle(head) : null;
    return {
      hasDesktopMac: root.classList.contains('desktop-mac'),
      paddingLeft: headStyle ? parseFloat(headStyle.paddingLeft) : 0,
      wordmarkLeft: mark ? mark.getBoundingClientRect().left : 0,
      barHeight: head ? head.getBoundingClientRect().height : 0,
    };
  });
  console.log('macOS bar metrics:', barMetrics);
  assert.equal(barMetrics.hasDesktopMac, true, 'html.desktop-mac class must be set on macOS');
  assert.ok(barMetrics.paddingLeft >= 80, `Expected #head padding-left >= 80 to clear traffic lights, got ${barMetrics.paddingLeft}`);
  assert.ok(barMetrics.wordmarkLeft >= 80, `Expected wordmark clear of traffic lights (>= 80), got ${barMetrics.wordmarkLeft}`);

  await page.screenshot({ path: path.join(outDir, '01-library-day.png') });
  try {
    execFileSync('screencapture', ['-x', path.join(outDir, '01-library-day-screen.png')], { stdio: 'ignore' });
  } catch {
    // Screen recording permission may be unavailable on headless/locked macOS CI; Playwright screenshots always succeed.
  }

  // 6. Reader (day) screenshot + verify #back clears macOS traffic lights.
  await page.evaluate((id) => { window.location.hash = `#reader/${id}`; }, work.id);
  await page.waitForFunction(
    () => document.documentElement.getAttribute('data-surface') === 'reader' && (document.getElementById('main')?.innerText.trim().length || 0) > 60,
    null,
    { timeout: 30000, polling: 50 }
  );
  await page.waitForTimeout(500);
  const backMetrics = await page.evaluate(() => {
    const back = document.getElementById('back');
    const mark = document.querySelector('#head .wordmark');
    return {
      disabled: back ? back.disabled : true,
      left: back ? back.getBoundingClientRect().left : 0,
      right: back ? back.getBoundingClientRect().right : 0,
      wordmarkLeft: mark ? mark.getBoundingClientRect().left : 0,
    };
  });
  console.log('macOS back button metrics:', backMetrics);
  assert.equal(backMetrics.disabled, false, '#back must be enabled after navigating to Reader');
  assert.ok(backMetrics.left >= 74, `Expected #back to clear macOS traffic lights (left >= 74), got ${backMetrics.left}`);
  assert.ok(backMetrics.right <= backMetrics.wordmarkLeft, `Expected #back (${backMetrics.right}) not to overlap wordmark (${backMetrics.wordmarkLeft})`);
  await page.screenshot({ path: path.join(outDir, '02-reader-day.png') });
  try {
    execFileSync('screencapture', ['-x', path.join(outDir, '02-reader-day-screen.png')], { stdio: 'ignore' });
  } catch {
    // Optional full-screen capture including native traffic lights.
  }

  // 7. Studio (day) screenshot.
  await page.evaluate((msId) => { window.location.hash = `#studio/${msId}/01`; }, manuscript.id);
  await page.waitForFunction(
    () => document.documentElement.getAttribute('data-surface') === 'studio' && (document.getElementById('main')?.innerText.trim().length || 0) > 20,
    null,
    { timeout: 30000, polling: 50 }
  );
  await page.waitForTimeout(500);
  const studioTooltips = await page.evaluate(() => [...document.querySelectorAll('.read-foot button[title]')].map((b) => b.title));
  console.log('macOS Studio tooltips:', studioTooltips);
  assert.ok(studioTooltips.some((t) => t.includes('⌘')), `Expected macOS ⌘ symbol in Studio tooltips, got: ${JSON.stringify(studioTooltips)}`);
  assert.ok(!studioTooltips.some((t) => /\bCtrl\b/.test(t)), `Studio tooltips must not show Ctrl on macOS: ${JSON.stringify(studioTooltips)}`);
  await page.screenshot({ path: path.join(outDir, '03-studio-day.png') });

  // 8. Settings -> Keys (day): verify Cmd (⌘) is shown and NOT Ctrl.
  await page.evaluate(() => { window.location.hash = '#settings/keys'; });
  await page.waitForFunction(
    () => document.documentElement.getAttribute('data-surface') === 'settings' && Boolean(document.querySelector('.set-sheet')),
    null,
    { timeout: 25000, polling: 50 }
  );
  await page.waitForTimeout(400);
  const keysText = await page.evaluate(() => document.querySelector('.set-sheet')?.innerText || '');
  assert.ok(keysText.includes('⌘'), 'Settings -> Keys must display ⌘ on macOS');
  assert.ok(!/\bCtrl\b/.test(keysText), `Settings -> Keys must not show Ctrl on macOS:\n${keysText}`);
  await page.screenshot({ path: path.join(outDir, '04-settings-keys-day.png') });

  // 9. Dark mode check + Library (night) and Settings -> About (night) screenshots.
  await page.evaluate(() => { window.location.hash = '#settings/look'; });
  await page.waitForFunction(() => Boolean(document.querySelector('[data-id="night"]')), null, { timeout: 20000, polling: 50 });
  await page.locator('[data-id="night"]').click();
  await page.waitForFunction(() => document.documentElement.dataset.light === 'night', null, { timeout: 15000, polling: 50 });

  const nightThemeSource = await appInst.evaluate(({ nativeTheme }) => nativeTheme.themeSource);
  assert.equal(nightThemeSource, 'dark', 'macOS nativeTheme.themeSource must follow night mode');

  await page.evaluate(() => { window.location.hash = '#library'; });
  await page.waitForFunction(() => document.documentElement.getAttribute('data-surface') === 'library', null, { timeout: 20000, polling: 50 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(outDir, '05-library-night.png') });

  await page.evaluate(() => { window.location.hash = '#settings/about'; });
  await page.waitForFunction(() => Boolean(document.querySelector('.set-about')), null, { timeout: 20000, polling: 50 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(outDir, '06-settings-about-night.png') });

  // Switch back to day mode and verify nativeTheme follows.
  await page.evaluate(() => { window.location.hash = '#settings/look'; });
  await page.waitForFunction(() => Boolean(document.querySelector('[data-id="day"]')), null, { timeout: 20000, polling: 50 });
  await page.locator('[data-id="day"]').click();
  await page.waitForFunction(() => document.documentElement.dataset.light === 'day', null, { timeout: 15000, polling: 50 });
  const dayThemeSource = await appInst.evaluate(({ nativeTheme }) => nativeTheme.themeSource);
  assert.equal(dayThemeSource, 'light', 'macOS nativeTheme.themeSource must follow day mode');

  // 10. Full screen check (and verify html.desktop-fullscreen toggles cleanly).
  await appInst.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) win.setFullScreen(true);
  });
  await page.waitForFunction(() => document.documentElement.classList.contains('desktop-fullscreen'), null, { timeout: 20000, polling: 50 });
  await appInst.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) win.setFullScreen(false);
  });
  await page.waitForFunction(() => !document.documentElement.classList.contains('desktop-fullscreen'), null, { timeout: 20000, polling: 50 });

  // 10b. Search overlay: verify .fi-field clears macOS traffic lights and is no-drag.
  await page.locator('#to-search').click();
  await page.waitForFunction(() => {
    const f = document.getElementById('finder');
    return Boolean(f && !f.hidden && f.querySelector('input'));
  }, null, { timeout: 15000, polling: 50 });
  await page.locator('#finder input').fill('Harbour');
  await page.waitForTimeout(300);
  const searchMetrics = await page.evaluate(() => {
    const finder = document.getElementById('finder');
    const field = finder?.querySelector('.fi-field');
    const input = field?.querySelector('input');
    return {
      fieldLeft: field ? field.getBoundingClientRect().left : 0,
      inputLeft: input ? input.getBoundingClientRect().left : 0,
      finderDrag: finder ? getComputedStyle(finder).webkitAppRegion : '',
      fieldDrag: field ? getComputedStyle(field).webkitAppRegion : '',
      inputDrag: input ? getComputedStyle(input).webkitAppRegion : '',
    };
  });
  console.log('macOS Search metrics:', searchMetrics);
  assert.ok(searchMetrics.fieldLeft >= 96, `Expected Search .fi-field left >= 96 to clear traffic lights, got ${searchMetrics.fieldLeft}`);
  assert.equal(searchMetrics.finderDrag, 'no-drag', 'Search overlay must be no-drag');
  assert.equal(searchMetrics.fieldDrag, 'no-drag', 'Search field must be no-drag');
  assert.equal(searchMetrics.inputDrag, 'no-drag', 'Search input must be no-drag');
  await page.screenshot({ path: path.join(outDir, '07-search-day.png') });
  try {
    execFileSync('screencapture', ['-x', path.join(outDir, '07-search-day-screen.png')], { stdio: 'ignore' });
  } catch {}
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => Boolean(document.getElementById('finder')?.hidden), null, { timeout: 10000, polling: 50 });

  // 10c. Whole-window graph: verify #head releases drag region when body.graph-wide is active.
  const graphWideDrag = await page.evaluate(() => {
    document.body.classList.add('graph-wide');
    const val = getComputedStyle(document.getElementById('head')).webkitAppRegion;
    document.body.classList.remove('graph-wide');
    return val;
  });
  assert.equal(graphWideDrag, 'no-drag', 'Whole-window graph must disable #head drag region');

  // 10d. Switch Archive / first-run window: verify draggable strip exists at top on macOS.
  const setupWinPromise = appInst.waitForEvent('window', { timeout: 20000 });
  await page.evaluate(() => window.alexandriaDesktop.switchArchive());
  const setupPage = await setupWinPromise;
  await setupPage.locator('.drag-strip').waitFor({ state: 'attached', timeout: 15000 });
  await setupPage.waitForFunction(() => {
    const el = document.querySelector('.drag-strip');
    return Boolean(el && el.getBoundingClientRect().height >= 36);
  }, null, { timeout: 15000, polling: 50 });
  const dragMetrics = await setupPage.evaluate(() => {
    const el = document.querySelector('.drag-strip');
    const sheet = document.querySelector('.sheet');
    return {
      height: el ? el.getBoundingClientRect().height : 0,
      drag: el ? getComputedStyle(el).webkitAppRegion : '',
      sheetPaddingTop: sheet ? parseFloat(getComputedStyle(sheet).paddingTop) : 0,
    };
  });
  console.log('macOS setup window drag metrics:', dragMetrics);
  assert.ok(dragMetrics.height >= 36, `Expected setup drag strip >= 36 px, got ${dragMetrics.height}`);
  assert.equal(dragMetrics.drag, 'drag', 'Setup drag strip must have -webkit-app-region: drag');
  assert.ok(dragMetrics.sheetPaddingTop >= 44, `Expected setup sheet padding-top >= 44 px, got ${dragMetrics.sheetPaddingTop}`);
  await setupPage.screenshot({ path: path.join(outDir, '08-switch-archive-day.png') });
  await setupPage.locator('#cancel-btn').click();
  await setupPage.waitForEvent('close', { timeout: 15000 }).catch(() => {});

  // 11. Open a file from Finder (`open -a <Alexandria.app> <sample.epub>`).
  const finderEpub = path.join(tmpRoot, 'finder-book.epub');
  await fsp.writeFile(
    finderEpub,
    createSampleEpub({
      title: 'Opened From Finder',
      author: 'Henrik Solberg',
      chapters: [{ title: 'First', body: ['Arrived through macOS open-file.'] }],
    })
  );
  execFileSync('open', ['-a', installedApp, finderEpub], { stdio: 'inherit' });
  await page.waitForFunction(
    () => Array.isArray(window.ALEXANDRIA?.works) && window.ALEXANDRIA.works.some((w) => w.title === 'Opened From Finder'),
    null,
    { timeout: 30000, polling: 100 }
  );

  assert.deepEqual(failedHttp, [], `Unexpected HTTP errors on macOS: ${failedHttp.join(', ')}`);
  assert.deepEqual(pageErrors, [], `Unexpected page errors on macOS: ${pageErrors.join('; ')}`);

  await appInst.close();
  appInst = null;
  console.log('MACOS_DMG_PROOF_PASSED');
} finally {
  if (appInst) await appInst.close().catch(() => {});
  if (mounted) {
    try {
      execFileSync('hdiutil', ['detach', mountPoint, '-force'], { stdio: 'ignore' });
    } catch {}
  }
  await fsp.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
}

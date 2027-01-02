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
  const res = spawnSync(cmd, args, { encoding: 'utf8', timeout, killSignal: 'SIGKILL' });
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
  await fsp.mkdir(path.join(archiveDir, 'memory', 'notes', 'Field Notes'), { recursive: true });
  await fsp.writeFile(
    path.join(archiveDir, 'memory', 'notes', 'Harbour Log.md'),
    '# Harbour Log\n\nWeather log from the northern quay.\n'
  );
  await fsp.writeFile(
    path.join(archiveDir, 'memory', 'notes', 'Field Notes', 'Shoal Soundings.md'),
    '# Shoal Soundings\n\nSoundings taken along the northern headland for [[The Harbour Charts]].\n'
  );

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
  assert.ok(fileMenu?.items.some((i) => i.label === 'New Window' && i.accelerator === 'CmdOrCtrl+Shift+N'), 'File menu must include New Window (Cmd+Shift+N) on macOS');
  assert.ok(fileMenu?.items.some((i) => i.label === 'Reveal Archive in Finder'), 'File menu must say Reveal Archive in Finder on macOS');
  const goMenu = menuSummary.find((m) => m.label === 'Go');
  assert.ok(goMenu?.items.some((i) => i.label === 'Back' && i.accelerator === 'Cmd+['), 'Go -> Back must use Cmd+[ on macOS');
  const viewMenu = menuSummary.find((m) => m.label === 'View');
  assert.ok(viewMenu?.items.some((i) => i.accelerator === 'Ctrl+Command+F'), 'View must include macOS full screen Ctrl+Command+F');

  const snap = async (name, withScreen = false) => {
    await page.screenshot({ path: path.join(outDir, `${name}.png`) });
    if (withScreen) {
      try {
        execFileSync('screencapture', ['-x', path.join(outDir, `${name}-screen.png`)], { stdio: 'ignore' });
      } catch {
        // Screen recording permission may be unavailable on headless/locked macOS CI; Playwright screenshots always succeed.
      }
    }
  };

  // 5. Verify window buttons clearance in #head (left bar default) and take Library (day) screenshot.
  await page.evaluate(() => { window.location.hash = '#library'; });
  await page.waitForFunction(() => document.documentElement.getAttribute('data-surface') === 'library', null, { timeout: 25000, polling: 50 });
  await page.waitForTimeout(600);

  // On narrower displays (e.g. headless 1024x768 CI VM) the left bar auto-folds: check folded Library + classics + Your reading + Notes clearance below traffic lights, then peek #head.
  const libraryInitiallyFolded = await page.evaluate(() => document.documentElement.dataset.railFolded === 'true');
  if (libraryInitiallyFolded) {
    const foldedLib = await page.evaluate(() => {
      const regionOf = (el) => el ? getComputedStyle(el).getPropertyValue('-webkit-app-region').trim() : '';
      const main = document.getElementById('main');
      const lead = document.querySelector('.lib-lead h1');
      const edge = document.getElementById('rail-edge');
      const corner = document.getElementById('rail-corner');
      const fold = document.getElementById('rail-fold');
      const back = document.getElementById('back');
      const forward = document.getElementById('forward');
      const winDrag = document.getElementById('win-drag');
      const er = edge ? edge.getBoundingClientRect() : null;
      const cr = corner ? corner.getBoundingClientRect() : null;
      return {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        mainTop: main ? main.getBoundingClientRect().top : 0,
        leadTop: lead ? lead.getBoundingClientRect().top : 0,
        edgeTop: er ? er.top : 0,
        edgeLeft: er ? er.left : 0,
        edgeBottom: er ? er.bottom : 0,
        cornerLeft: cr ? cr.left : 0,
        cornerRight: cr ? cr.right : 0,
        cornerTop: cr ? cr.top : 0,
        cornerWidth: cr ? cr.width : 0,
        foldLeft: fold ? fold.getBoundingClientRect().left : 0,
        backLeft: back ? back.getBoundingClientRect().left : 0,
        forwardLeft: forward ? forward.getBoundingClientRect().left : 0,
        cornerDrag: regionOf(corner),
        foldDrag: regionOf(fold),
        backDrag: regionOf(back),
        forwardDrag: regionOf(forward),
        winDragLeft: winDrag ? winDrag.getBoundingClientRect().left : 0,
        winDragRegion: regionOf(winDrag),
      };
    });
    console.log('macOS folded Library metrics:', foldedLib);
    assert.ok(foldedLib.mainTop >= 52, `Expected folded #main top >= 52 (>= 12px below traffic lights), got ${foldedLib.mainTop}`);
    assert.ok(foldedLib.leadTop >= 52, `Expected folded Library .lib-lead h1 top >= 52 to clear traffic lights, got ${foldedLib.leadTop}`);
    assert.ok(foldedLib.edgeTop >= 52, `Expected #rail-edge handle below traffic lights (top >= 52), got ${foldedLib.edgeTop}`);
    assert.ok(foldedLib.edgeLeft >= 4, `Expected #rail-edge inside left resize edge (left >= 4), got ${foldedLib.edgeLeft}`);
    assert.ok(foldedLib.edgeBottom <= foldedLib.innerHeight - 20, `Expected #rail-edge clear of bottom Dock corner (bottom ${foldedLib.edgeBottom} <= ${foldedLib.innerHeight - 20})`);
    assert.ok(foldedLib.cornerWidth > 0 && foldedLib.cornerLeft >= 92, `Expected #rail-corner signs right of traffic lights (left >= 92), got ${foldedLib.cornerLeft}`);
    assert.ok(foldedLib.foldLeft >= 92 && foldedLib.backLeft >= 92 && foldedLib.forwardLeft >= 92, `Expected all three corner signs right of traffic lights (>= 92), got fold=${foldedLib.foldLeft} back=${foldedLib.backLeft} forward=${foldedLib.forwardLeft}`);
    for (const k of ['cornerDrag', 'foldDrag', 'backDrag', 'forwardDrag']) {
      assert.equal(foldedLib[k], 'no-drag', `Expected ${k} to be no-drag on macOS, got ${foldedLib[k]}`);
    }
    assert.equal(foldedLib.winDragRegion, 'drag', 'Expected #win-drag to remain draggable');
    assert.ok(foldedLib.winDragLeft >= foldedLib.cornerRight, `Expected #win-drag (${foldedLib.winDragLeft}) to clear #rail-corner right (${foldedLib.cornerRight})`);
    await snap('01b-library-folded-day', true);

    await page.evaluate(() => { window.location.hash = '#library/classics'; });
    await page.waitForFunction(() => Boolean(document.querySelector('.lib-lead h1')?.textContent?.includes('Ten classics')), null, { timeout: 15000, polling: 50 });
    await page.waitForTimeout(400);
    const classicsTop = await page.evaluate(() => document.querySelector('.lib-lead h1')?.getBoundingClientRect().top || 0);
    assert.ok(classicsTop >= 52, `Expected Ten classics h1 top >= 52, got ${classicsTop}`);
    await snap('01c-classics-day', true);

    await page.evaluate(() => { window.location.hash = '#your-reading'; });
    await page.waitForFunction(() => Boolean(document.querySelector('.cd-head h1, .no-words, #main h1')), null, { timeout: 15000, polling: 50 });
    await page.waitForTimeout(400);
    const readingMainTop = await page.evaluate(() => document.getElementById('main')?.getBoundingClientRect().top || 0);
    assert.ok(readingMainTop >= 52, `Expected Your reading #main top >= 52, got ${readingMainTop}`);
    await snap('01d-your-reading-day', true);

    // Notes (one folder at a time): open Field Notes folder and Shoal Soundings note.
    await page.evaluate(() => { window.location.hash = '#human-memory'; });
    await page.waitForFunction(() => document.documentElement.getAttribute('data-surface') === 'human-memory', null, { timeout: 15000, polling: 50 });
    const folderBtn = page.locator('.nc-dir', { hasText: 'Field Notes' }).first();
    await folderBtn.waitFor({ state: 'visible', timeout: 15000 });
    await folderBtn.click();
    const noteRow = page.locator('a.nc-note', { hasText: 'Shoal Soundings' }).first();
    await noteRow.waitFor({ state: 'visible', timeout: 15000 });
    await noteRow.click();
    await page.waitForFunction(() => Boolean(document.querySelector('.nt-leaf')?.textContent?.includes('northern headland')), null, { timeout: 15000, polling: 50 });
    await page.waitForTimeout(300);
    const notesMainTop = await page.evaluate(() => document.getElementById('main')?.getBoundingClientRect().top || 0);
    assert.ok(notesMainTop >= 52, `Expected folded Notes #main top >= 52, got ${notesMainTop}`);
    await snap('01e-notes-day', true);

    await page.evaluate(() => { window.location.hash = '#library'; });
    await page.waitForFunction(() => document.documentElement.getAttribute('data-surface') === 'library' && Boolean(document.querySelector('.lib-lead')), null, { timeout: 15000, polling: 50 });
    await page.waitForTimeout(300);
    await page.locator('#rail-edge').click();
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 10000, polling: 50 });
    await page.waitForTimeout(260);
  }

  const barMetrics = await page.evaluate(() => {
    const regionOf = (el) => el ? getComputedStyle(el).getPropertyValue('-webkit-app-region').trim() : '';
    const root = document.documentElement;
    const head = document.getElementById('head');
    const winDrag = document.getElementById('win-drag');
    const corner = document.getElementById('rail-corner');
    const mark = head?.querySelector('.wordmark');
    const back = document.getElementById('back');
    const forward = document.getElementById('forward');
    const fold = document.getElementById('rail-fold');
    const headStyle = head ? getComputedStyle(head) : null;
    const textRect = (el) => {
      if (!el) return null;
      const r = document.createRange();
      r.selectNodeContents(el);
      return r.getBoundingClientRect();
    };
    const markRect = textRect(mark);
    const cr = corner ? corner.getBoundingClientRect() : null;
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      hasDesktopMac: root.classList.contains('desktop-mac'),
      nav: root.dataset.nav || 'top',
      paddingTop: headStyle ? parseFloat(headStyle.paddingTop) : 0,
      paddingLeft: headStyle ? parseFloat(headStyle.paddingLeft) : 0,
      headDrag: regionOf(head),
      winDragRegion: regionOf(winDrag),
      winDragLeft: winDrag ? winDrag.getBoundingClientRect().left : 0,
      winDragHeight: winDrag ? winDrag.getBoundingClientRect().height : 0,
      cornerLeft: cr ? cr.left : 0,
      cornerRight: cr ? cr.right : 0,
      cornerBottom: cr ? cr.bottom : 0,
      cornerDrag: regionOf(corner),
      foldLeft: fold ? fold.getBoundingClientRect().left : 0,
      foldDrag: regionOf(fold),
      backLeft: back ? back.getBoundingClientRect().left : 0,
      backDrag: regionOf(back),
      forwardLeft: forward ? forward.getBoundingClientRect().left : 0,
      forwardDrag: regionOf(forward),
      wordmarkTop: markRect ? markRect.top : 0,
      wordmarkLeft: markRect ? markRect.left : 0,
    };
  });
  console.log('macOS bar metrics:', barMetrics);
  assert.equal(barMetrics.hasDesktopMac, true, 'html.desktop-mac class must be set on macOS');
  assert.equal(barMetrics.nav, 'left', 'left navigation bar must be the default');
  assert.ok(barMetrics.paddingTop >= 42, `Expected #head padding-top >= 42 to clear traffic lights, got ${barMetrics.paddingTop}`);
  assert.equal(barMetrics.headDrag, 'drag', '#head must be draggable on macOS');
  assert.equal(barMetrics.winDragRegion, 'drag', '#win-drag must be draggable on macOS');
  assert.ok(barMetrics.winDragLeft >= barMetrics.cornerRight && barMetrics.winDragLeft >= 80, `Expected #win-drag (${barMetrics.winDragLeft}) to clear #rail-corner right (${barMetrics.cornerRight})`);
  assert.ok(barMetrics.winDragHeight >= 16, `Expected #win-drag height >= 16, got ${barMetrics.winDragHeight}`);
  assert.ok(barMetrics.cornerLeft >= 92, `Expected #rail-corner right of traffic lights (left >= 92), got ${barMetrics.cornerLeft}`);
  assert.ok(barMetrics.foldLeft >= 92 && barMetrics.backLeft >= 92 && barMetrics.forwardLeft >= 92, `Expected corner signs right of traffic lights (>= 92), got fold=${barMetrics.foldLeft} back=${barMetrics.backLeft} forward=${barMetrics.forwardLeft}`);
  for (const k of ['cornerDrag', 'foldDrag', 'backDrag', 'forwardDrag']) {
    assert.equal(barMetrics[k], 'no-drag', `Expected ${k} to be no-drag on macOS, got ${barMetrics[k]}`);
  }
  assert.ok(barMetrics.wordmarkTop >= 42, `Expected .wordmark below traffic lights (top >= 42), got ${barMetrics.wordmarkTop}`);
  assert.ok(barMetrics.wordmarkTop >= barMetrics.cornerBottom - 2 || barMetrics.wordmarkLeft >= barMetrics.cornerRight, `Expected .wordmark (top=${barMetrics.wordmarkTop}, left=${barMetrics.wordmarkLeft}) clear of #rail-corner (bottom=${barMetrics.cornerBottom}, right=${barMetrics.cornerRight})`);

  await snap('01-library-day', true);
  if (await page.evaluate(() => document.documentElement.dataset.railPeek === 'true')) {
    await page.mouse.click(640, 400);
    await page.waitForFunction(() => document.documentElement.dataset.railPeek !== 'true', null, { timeout: 10000, polling: 50 });
    await page.waitForTimeout(200);
  }

  // 5b. Library: first press shows book details flap, second press opens the book in Reader.
  const firstBook = page.locator(`#book-${work.id}`).first();
  await firstBook.waitFor({ state: 'visible', timeout: 15000 });
  await firstBook.click();
  await page.waitForSelector('.page.library .lib-flap:not([hidden]) .lib-flap-title', { timeout: 10000 });
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-surface')), 'library', 'First press on a book must stay on Library and show its flap');
  await snap('01f-library-flap-day', true);
  await page.waitForTimeout(600); // past the 500ms still-press window
  await firstBook.click();
  await page.waitForFunction(
    () => document.documentElement.getAttribute('data-surface') === 'reader' && Boolean(document.querySelector('.book .blk')) && (document.getElementById('main')?.innerText.trim().length || 0) > 60,
    null,
    { timeout: 30000, polling: 50 }
  );

  // 6. Reader (day) screenshot + verify folded left bar, panel clearance, peeked #back, and top drag strip.
  await page.waitForTimeout(500);
  const readerFolded = await page.evaluate(() => {
    const winDrag = document.getElementById('win-drag');
    const edge = document.getElementById('rail-edge');
    const corner = document.getElementById('rail-corner');
    return {
      folded: document.documentElement.dataset.railFolded === 'true',
      winDragRegion: winDrag ? getComputedStyle(winDrag).webkitAppRegion : '',
      winDragLeft: winDrag ? winDrag.getBoundingClientRect().left : 0,
      edgeTop: edge ? edge.getBoundingClientRect().top : 0,
      cornerLeft: corner ? corner.getBoundingClientRect().left : 0,
      cornerRight: corner ? corner.getBoundingClientRect().right : 0,
    };
  });
  console.log('macOS Reader folded metrics:', readerFolded);
  assert.equal(readerFolded.folded, true, 'Reader must start with left bar folded');
  assert.equal(readerFolded.winDragRegion, 'drag', 'Reader folded must keep #win-drag draggable');
  assert.ok(readerFolded.winDragLeft >= readerFolded.cornerRight && readerFolded.winDragLeft >= 80, `Expected #win-drag (${readerFolded.winDragLeft}) clear of #rail-corner (${readerFolded.cornerRight}) in Reader`);
  assert.ok(readerFolded.edgeTop >= 52, `Expected Reader #rail-edge below traffic lights (top >= 52), got ${readerFolded.edgeTop}`);
  assert.ok(readerFolded.cornerLeft >= 92, `Expected Reader #rail-corner right of traffic lights (left >= 92), got ${readerFolded.cornerLeft}`);

  // Opening Find panel while folded must stay clear below macOS traffic lights and hide #rail-corner.
  await page.locator('.read-foot button', { hasText: 'Find' }).waitFor({ state: 'visible', timeout: 10000 });
  await page.locator('.read-foot button', { hasText: 'Find' }).click();
  await page.waitForSelector('.page-panel:not([hidden]) .pp-top');
  const readerPanelTop = await page.evaluate(() => document.querySelector('.page-panel:not([hidden]) .pp-top')?.getBoundingClientRect().top || 0);
  const cornerWhilePanel = await page.evaluate(() => getComputedStyle(document.getElementById('rail-corner')).display);
  console.log('macOS Reader folded panel top:', readerPanelTop, 'corner display:', cornerWhilePanel);
  assert.ok(readerPanelTop >= 52, `Expected folded Reader .page-panel .pp-top >= 52 to clear traffic lights, got ${readerPanelTop}`);
  assert.equal(cornerWhilePanel, 'none', 'Expected #rail-corner to hide while Reader left panel is open');
  await snap('02b-reader-panel-day', true);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.page-panel:not([hidden])'), null, { timeout: 10000, polling: 50 });

  // Opening the left bar in Reader shows enabled #back clear right of traffic lights, and wordmark below.
  await page.locator('#rail-edge').click();
  await page.waitForFunction(
    () => document.documentElement.dataset.railPeek === 'true' || document.documentElement.dataset.railFolded !== 'true',
    null,
    { timeout: 10000, polling: 50 }
  );
  await page.waitForTimeout(260);
  const backMetrics = await page.evaluate(() => {
    const corner = document.getElementById('rail-corner');
    const back = document.getElementById('back');
    const forward = document.getElementById('forward');
    const mark = document.querySelector('#head .wordmark');
    const cr = corner ? corner.getBoundingClientRect() : null;
    const markRect = mark ? (() => { const r = document.createRange(); r.selectNodeContents(mark); return r.getBoundingClientRect(); })() : null;
    return {
      disabled: back ? back.disabled : true,
      backLeft: back ? back.getBoundingClientRect().left : 0,
      forwardLeft: forward ? forward.getBoundingClientRect().left : 0,
      cornerRight: cr ? cr.right : 0,
      cornerBottom: cr ? cr.bottom : 0,
      wordmarkTop: markRect ? markRect.top : 0,
      wordmarkLeft: markRect ? markRect.left : 0,
    };
  });
  console.log('macOS Reader bar back button metrics:', backMetrics);
  assert.equal(backMetrics.disabled, false, '#back must be enabled after navigating to Reader');
  assert.ok(backMetrics.backLeft >= 92 && backMetrics.forwardLeft >= 92, `Expected #back/#forward right of traffic lights (>= 92), got back=${backMetrics.backLeft} forward=${backMetrics.forwardLeft}`);
  assert.ok(backMetrics.wordmarkTop >= 42, `Expected wordmark below traffic lights (top >= 42), got ${backMetrics.wordmarkTop}`);
  assert.ok(backMetrics.wordmarkTop >= backMetrics.cornerBottom - 2 || backMetrics.wordmarkLeft >= backMetrics.cornerRight, `Expected wordmark (top=${backMetrics.wordmarkTop}, left=${backMetrics.wordmarkLeft}) clear of #rail-corner (bottom=${backMetrics.cornerBottom}, right=${backMetrics.cornerRight})`);
  if (await page.evaluate(() => document.documentElement.dataset.railPeek === 'true')) {
    await page.mouse.click(640, 400);
    await page.waitForFunction(() => document.documentElement.dataset.railPeek !== 'true', null, { timeout: 10000, polling: 50 });
  } else {
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 10000, polling: 50 });
  }
  await page.waitForTimeout(260);

  await page.screenshot({ path: path.join(outDir, '02-reader-day.png') });
  try {
    execFileSync('screencapture', ['-x', path.join(outDir, '02-reader-day-screen.png')], { stdio: 'ignore' });
  } catch {
    // Optional full-screen capture including native traffic lights.
  }

  // 7. Studio (day) screenshot + folded Contents panel traffic-light clearance.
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
  await page.locator('.read-foot button', { hasText: 'Contents' }).click();
  await page.waitForSelector('.desk-panel:not([hidden]) .pp-top');
  const studioPanelMetrics = await page.evaluate(() => {
    const panel = document.querySelector('.desk-panel:not([hidden])');
    const top = panel?.querySelector('.pp-top');
    const close = panel?.querySelector(':scope > .ov-close');
    return {
      top: top ? top.getBoundingClientRect().top : 0,
      hasClose: Boolean(close),
      closeTop: close ? close.getBoundingClientRect().top : 0,
    };
  });
  console.log('macOS Studio folded Contents metrics:', studioPanelMetrics);
  assert.ok(studioPanelMetrics.top >= 42, `Expected folded Studio .desk-panel .pp-top >= 42 to clear traffic lights, got ${studioPanelMetrics.top}`);
  if (studioPanelMetrics.hasClose) {
    assert.ok(studioPanelMetrics.closeTop >= 42, `Expected folded Studio .desk-panel > .ov-close >= 42, got ${studioPanelMetrics.closeTop}`);
  }
  await snap('03b-studio-panel-day', true);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.desk-panel:not([hidden])'), null, { timeout: 10000, polling: 50 });
  await snap('03-studio-day', true);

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
  await snap('04-settings-keys-day', true);

  // 8b. Graph (day): verify default Atlas graph loads and renders cleanly.
  await page.evaluate(() => { window.location.hash = '#graph'; });
  await page.waitForFunction(
    () => document.documentElement.getAttribute('data-surface') === 'graph' && Boolean(document.querySelector('iframe[src*="graphs/atlas"]')),
    null,
    { timeout: 25000, polling: 50 }
  );
  await page.waitForFunction(() => {
    const f = document.querySelector('iframe[src*="graphs/atlas"]');
    try { return Boolean(f?.contentDocument?.querySelector('canvas')); } catch { return false; }
  }, null, { timeout: 25000, polling: 100 });
  await page.waitForTimeout(800);
  await snap('04b-graph-atlas-day', true);

  // 9. Dark mode check + Library (night), Settings -> About (night), and Proof night real-window captures.
  await page.evaluate(() => { window.location.hash = '#settings/look'; });
  await page.waitForFunction(() => Boolean(document.querySelector('[data-id="night"]')), null, { timeout: 20000, polling: 50 });
  await page.locator('[data-id="night"]').click();
  await page.waitForFunction(() => document.documentElement.dataset.light === 'night', null, { timeout: 15000, polling: 50 });

  const nightThemeSource = await appInst.evaluate(({ nativeTheme }) => nativeTheme.themeSource);
  assert.equal(nightThemeSource, 'dark', 'macOS nativeTheme.themeSource must follow night mode');

  await page.evaluate(() => { window.location.hash = '#library'; });
  await page.waitForFunction(() => document.documentElement.getAttribute('data-surface') === 'library', null, { timeout: 20000, polling: 50 });
  await page.waitForTimeout(500);
  await snap('05-library-night', true);

  await page.evaluate(() => { window.location.hash = '#settings/about'; });
  await page.waitForFunction(() => Boolean(document.querySelector('.set-about-head, .set-about')), null, { timeout: 20000, polling: 50 });
  await page.waitForTimeout(400);
  await snap('06-settings-about-night', true);

  // Switch to Proof night and capture real macOS 1024px views with traffic lights.
  await page.evaluate(() => { window.location.hash = '#settings/look'; });
  await page.waitForFunction(() => Boolean(document.querySelector('.look[data-id="proof"]')), null, { timeout: 20000, polling: 50 });
  await page.locator('.look[data-id="proof"]').click();
  await page.waitForFunction(
    () => document.documentElement.dataset.theme === 'proof' && !document.documentElement.dataset.moves,
    null,
    { timeout: 15000, polling: 50 }
  );
  await page.waitForTimeout(150);
  await snap('09-proof-night-settings', true);

  await page.evaluate(() => { window.location.hash = '#library'; });
  await page.waitForFunction(() => document.documentElement.getAttribute('data-surface') === 'library', null, { timeout: 20000, polling: 50 });
  await page.waitForTimeout(400);
  await snap('10-proof-night-library', true);

  await page.evaluate(() => { window.location.hash = '#library/classics'; });
  await page.waitForFunction(() => Boolean(document.querySelector('.lib-lead h1')?.textContent?.includes('Ten classics')), null, { timeout: 15000, polling: 50 });
  await page.waitForTimeout(400);
  await snap('11-proof-night-classics', true);

  await page.evaluate(() => { window.location.hash = '#human-memory'; });
  await page.waitForFunction(() => document.documentElement.getAttribute('data-surface') === 'human-memory', null, { timeout: 15000, polling: 50 });
  await page.waitForTimeout(400);
  await snap('12-proof-night-notes', true);

  await page.evaluate((id) => { window.location.hash = `#reader/${id}`; }, work.id);
  await page.waitForFunction(() => document.documentElement.getAttribute('data-surface') === 'reader', null, { timeout: 20000, polling: 50 });
  await page.waitForTimeout(400);
  await snap('13-proof-night-reader', true);

  await page.evaluate((msId) => { window.location.hash = `#studio/${msId}/01`; }, manuscript.id);
  await page.waitForFunction(() => document.documentElement.getAttribute('data-surface') === 'studio', null, { timeout: 20000, polling: 50 });
  await page.waitForTimeout(400);
  await snap('14-proof-night-studio', true);

  // Switch back to Mordant day mode and verify nativeTheme follows.
  await page.evaluate(() => { window.location.hash = '#settings/look'; });
  await page.waitForFunction(() => Boolean(document.querySelector('.look[data-id="mordant"]')), null, { timeout: 20000, polling: 50 });
  await page.locator('.look[data-id="mordant"]').click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'mordant', null, { timeout: 15000, polling: 50 });
  await page.waitForFunction(() => Boolean(document.querySelector('[data-id="day"]')), null, { timeout: 20000, polling: 50 });
  await page.locator('[data-id="day"]').click();
  await page.waitForFunction(() => document.documentElement.dataset.light === 'day', null, { timeout: 15000, polling: 50 });
  const dayThemeSource = await appInst.evaluate(({ nativeTheme }) => nativeTheme.themeSource);
  assert.equal(dayThemeSource, 'light', 'macOS nativeTheme.themeSource must follow day mode');

  // 10. Full screen check (and verify html.desktop-fullscreen collapses traffic-light clearance for #head, #rail-corner, and #rail-edge,
  //     and leaving full screen restores the pre-fullscreen bounds within the current display workArea).
  const beforeFs = await appInst.evaluate(({ BrowserWindow, screen }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return null;
    const b = win.getBounds();
    const disp = screen.getDisplayMatching(b) || screen.getPrimaryDisplay();
    return { bounds: b, workArea: disp.workArea || disp.bounds };
  });
  await appInst.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) win.setFullScreen(true);
  });
  await page.waitForFunction(() => document.documentElement.classList.contains('desktop-fullscreen'), null, { timeout: 20000, polling: 50 });
  const fsMetrics = await page.evaluate(() => {
    const regionOf = (el) => el ? getComputedStyle(el).getPropertyValue('-webkit-app-region').trim() : '';
    const head = document.getElementById('head');
    const main = document.getElementById('main');
    const winDrag = document.getElementById('win-drag');
    const corner = document.getElementById('rail-corner');
    const edge = document.getElementById('rail-edge');
    const hs = head ? getComputedStyle(head) : null;
    const cr = corner ? corner.getBoundingClientRect() : null;
    const er = edge ? edge.getBoundingClientRect() : null;
    return {
      innerHeight: window.innerHeight,
      folded: document.documentElement.dataset.railFolded === 'true',
      mainTop: main ? Math.round(main.getBoundingClientRect().top) : -1,
      paddingLeft: hs ? parseFloat(hs.paddingLeft) : -1,
      paddingTop: hs ? parseFloat(hs.paddingTop) : -1,
      headDrag: regionOf(head),
      winDragRegion: regionOf(winDrag),
      cornerLeft: cr ? Math.round(cr.left) : -1,
      cornerDrag: regionOf(corner),
      edgeHidden: edge ? edge.hidden : true,
      edgeTop: er ? Math.round(er.top) : -1,
      edgeBottom: er ? Math.round(er.bottom) : -1,
    };
  });
  console.log('macOS fullscreen left-bar metrics:', fsMetrics);
  assert.equal(fsMetrics.mainTop, 0, `Fullscreen must reset #main top to 0, got ${fsMetrics.mainTop}`);
  assert.ok(fsMetrics.paddingLeft <= 24, `Fullscreen left bar must not inherit top-bar edge padding-left, got ${fsMetrics.paddingLeft}`);
  assert.ok(fsMetrics.paddingTop <= 24, `Fullscreen left bar should collapse traffic-light top padding, got ${fsMetrics.paddingTop}`);
  assert.equal(fsMetrics.headDrag, 'no-drag', 'Fullscreen must disable #head drag region');
  assert.equal(fsMetrics.winDragRegion, 'no-drag', 'Fullscreen must disable #win-drag drag region');
  assert.ok(fsMetrics.cornerLeft >= 0 && fsMetrics.cornerLeft <= 24, `Fullscreen #rail-corner should collapse traffic-light left offset, got ${fsMetrics.cornerLeft}`);
  assert.equal(fsMetrics.cornerDrag, 'no-drag', 'Fullscreen #rail-corner must remain no-drag');
  if (!fsMetrics.edgeHidden) {
    assert.ok(fsMetrics.edgeTop >= 28, `Fullscreen #rail-edge must clear top menu bar (top >= 28), got ${fsMetrics.edgeTop}`);
    assert.ok(fsMetrics.edgeBottom <= fsMetrics.innerHeight - 20, `Fullscreen #rail-edge must clear bottom Dock corner, got ${fsMetrics.edgeBottom} vs ${fsMetrics.innerHeight}`);
  }
  await snap('06b-fullscreen-day', true);
  await appInst.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) win.setFullScreen(false);
  });
  await page.waitForFunction(() => !document.documentElement.classList.contains('desktop-fullscreen'), null, { timeout: 20000, polling: 50 });
  await page.waitForTimeout(260);
  const afterFs = await appInst.evaluate(({ BrowserWindow, screen }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return null;
    const b = win.getBounds();
    const disp = screen.getDisplayMatching(b) || screen.getPrimaryDisplay();
    return { bounds: b, workArea: disp.workArea || disp.bounds };
  });
  console.log('macOS bounds before/after fullscreen:', { beforeFs, afterFs });
  assert.ok(beforeFs && afterFs, 'Expected window bounds before and after fullscreen');
  assert.ok(
    afterFs.bounds.width <= afterFs.workArea.width && afterFs.bounds.height <= afterFs.workArea.height,
    `Leaving fullscreen must never exceed display workArea: ${JSON.stringify(afterFs)}`
  );
  assert.ok(
    afterFs.bounds.x >= afterFs.workArea.x
      && afterFs.bounds.x + afterFs.bounds.width <= afterFs.workArea.x + afterFs.workArea.width
      && afterFs.bounds.y >= afterFs.workArea.y
      && afterFs.bounds.y + afterFs.bounds.height <= afterFs.workArea.y + afterFs.workArea.height,
    `Leaving fullscreen must keep the whole window inside the display workArea: ${JSON.stringify(afterFs)}`
  );
  assert.ok(
    Math.abs(afterFs.bounds.width - Math.min(beforeFs.bounds.width, afterFs.workArea.width)) <= 8
      && Math.abs(afterFs.bounds.height - Math.min(beforeFs.bounds.height, afterFs.workArea.height)) <= 8,
    `Leaving fullscreen must restore pre-fullscreen size: before=${JSON.stringify(beforeFs.bounds)} after=${JSON.stringify(afterFs.bounds)}`
  );

  // 10b. Search overlay: verify .fi-field clears macOS traffic lights and is no-drag.
  if (await page.evaluate(() => document.documentElement.dataset.railFolded === 'true' && document.documentElement.dataset.railPeek !== 'true')) {
    await page.locator('#rail-edge').click();
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 10000, polling: 50 });
    await page.waitForTimeout(260);
  }
  await page.locator('#to-search').click();
  await page.waitForFunction(() => {
    const f = document.getElementById('finder');
    return Boolean(f && !f.hidden && f.querySelector('input'));
  }, null, { timeout: 15000, polling: 50 });
  await page.locator('#finder input').fill('Harbour');
  await page.waitForTimeout(300);
  const searchMetrics = await page.evaluate(() => {
    const finder = document.getElementById('finder');
    const sheet = finder?.querySelector('.fi-sheet');
    const field = finder?.querySelector('.fi-field');
    const input = field?.querySelector('input');
    const fr = field ? field.getBoundingClientRect() : null;
    const sr = sheet ? sheet.getBoundingClientRect() : null;
    return {
      innerWidth: window.innerWidth,
      fieldLeft: fr ? Math.round(fr.left) : 0,
      fieldTop: fr ? Math.round(fr.top) : 0,
      sheetRight: sr ? Math.round(sr.right) : 0,
      inputLeft: input ? Math.round(input.getBoundingClientRect().left) : 0,
      finderDrag: finder ? getComputedStyle(finder).webkitAppRegion : '',
      fieldDrag: field ? getComputedStyle(field).webkitAppRegion : '',
      inputDrag: input ? getComputedStyle(input).webkitAppRegion : '',
    };
  });
  console.log('macOS Search metrics:', searchMetrics);
  assert.ok(
    searchMetrics.fieldLeft >= 96 || searchMetrics.fieldTop >= 44,
    `Expected Search .fi-field to clear traffic lights (left >= 96 or top >= 44), got ${JSON.stringify(searchMetrics)}`
  );
  assert.ok(
    searchMetrics.sheetRight <= searchMetrics.innerWidth + 1,
    `Expected Search .fi-sheet to fit inside window width, got ${JSON.stringify(searchMetrics)}`
  );
  assert.equal(searchMetrics.finderDrag, 'no-drag', 'Search overlay must be no-drag');
  assert.equal(searchMetrics.fieldDrag, 'no-drag', 'Search field must be no-drag');
  assert.equal(searchMetrics.inputDrag, 'no-drag', 'Search input must be no-drag');
  await page.screenshot({ path: path.join(outDir, '07-search-day.png') });
  try {
    execFileSync('screencapture', ['-x', path.join(outDir, '07-search-day-screen.png')], { stdio: 'ignore' });
  } catch {}
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => Boolean(document.getElementById('finder')?.hidden), null, { timeout: 10000, polling: 50 });

  // 10c. Whole-window graph: verify #head and #win-drag release drag regions when body.graph-wide is active.
  const graphWideDrag = await page.evaluate(() => {
    document.body.classList.add('graph-wide');
    const res = {
      head: getComputedStyle(document.getElementById('head')).webkitAppRegion,
      winDrag: getComputedStyle(document.getElementById('win-drag')).webkitAppRegion,
    };
    document.body.classList.remove('graph-wide');
    return res;
  });
  assert.equal(graphWideDrag.head, 'no-drag', 'Whole-window graph must disable #head drag region');
  assert.equal(graphWideDrag.winDrag, 'no-drag', 'Whole-window graph must disable #win-drag drag region');

  // 10c2. macOS walk checks: Info.plist TCC strings, menu bar cleanliness, Cmd+, over Search, Keys page Cmd labels,
  // two-finger swipe Back/Forward, accented NFD/NFC note search & backlinks, and Listen voice filtering.
  const plistText = await fsp.readFile(path.join(installedApp, 'Contents', 'Info.plist'), 'utf8');
  for (const key of ['NSDocumentsFolderUsageDescription', 'NSDesktopFolderUsageDescription', 'NSDownloadsFolderUsageDescription', 'NSRemovableVolumesUsageDescription']) {
    assert.ok(plistText.includes(key), `Installed Info.plist must include ${key}`);
  }

  const macMenuAudit = await appInst.evaluate(({ Menu }) => {
    const top = Menu.getApplicationMenu()?.items || [];
    return top.map((m) => ({
      label: m.label,
      items: (m.submenu?.items || []).filter((i) => i.type !== 'separator').map((i) => ({
        label: i.label,
        accelerator: i.accelerator || '',
        subCount: i.submenu ? i.submenu.items.length : null,
      })),
    }));
  });
  console.log('macOS menu bar:', JSON.stringify(macMenuAudit.map((m) => `${m.label}(${m.items.length})`).join(', ')));
  assert.ok(macMenuAudit.every((m) => m.items.length > 0), 'Every macOS menu bar menu must be non-empty');
  const goMenuAudit = macMenuAudit.find((m) => m.label === 'Go');
  assert.ok(goMenuAudit?.items.some((i) => i.label === 'Search…'), 'Go menu must label Cmd+K as Search…');
  const viewMenuAudit = macMenuAudit.find((m) => m.label === 'View');
  assert.ok(viewMenuAudit?.items.some((i) => i.label === 'Focus Mode'), 'View menu must label Cmd+Shift+F as Focus Mode');

  // Cmd+, from the menu bar while Search is open must close Search and open Settings.
  await page.evaluate(() => window.AX?.commands?.run?.('search'));
  await page.waitForFunction(() => Boolean(document.getElementById('finder') && !document.getElementById('finder').hidden), null, { timeout: 10000, polling: 50 });
  await appInst.evaluate(({ Menu }) => {
    const appM = Menu.getApplicationMenu()?.items.find((m) => m.label === 'Alexandria');
    const item = appM?.submenu?.items.find((i) => i.label === 'Settings…');
    if (item && typeof item.click === 'function') item.click();
  });
  await page.waitForFunction(() => document.documentElement.getAttribute('data-surface') === 'settings' && Boolean(document.getElementById('finder')?.hidden), null, { timeout: 15000, polling: 50 });

  // Keys page must show ⌘ and never leak Windows Ctrl / F11 labels.
  await page.evaluate(() => { window.location.hash = '#settings/keys'; });
  await page.waitForFunction(() => document.documentElement.getAttribute('data-surface') === 'settings' && Boolean(document.querySelector('.set-keys .set-shortcuts dd')), null, { timeout: 15000, polling: 50 });
  await page.waitForTimeout(250);
  const keysAudit = await page.evaluate(() => {
    const kbds = [...document.querySelectorAll('.set-keys .set-shortcuts dd')].map((el) => el.textContent.trim());
    return {
      count: kbds.length,
      hasCmd: kbds.some((k) => k.includes('⌘')),
      leakedCtrl: kbds.filter((k) => /\bCtrl\b/.test(k)),
      leakedF11: kbds.filter((k) => /\bF11\b/.test(k)),
    };
  });
  console.log('macOS Keys page audit:', keysAudit);
  assert.ok(keysAudit.hasCmd, 'Keys page must display ⌘ on macOS');
  assert.deepEqual(keysAudit.leakedCtrl, [], `Keys page leaked Ctrl on macOS: ${keysAudit.leakedCtrl.join(', ')}`);
  assert.deepEqual(keysAudit.leakedF11, [], `Keys page leaked F11 on macOS: ${keysAudit.leakedF11.join(', ')}`);
  await snap('07b-settings-keys-day', true);

  // Two-finger sideways trackpad swipe on a non-book screen navigates Back and Forward.
  const beforeSwipeHash = await page.evaluate(() => window.location.hash);
  await page.evaluate(() => {
    const send = (dx) => window.dispatchEvent(new WheelEvent('wheel', { deltaX: dx, deltaY: 0, deltaMode: 0, bubbles: true, cancelable: true }));
    for (const dx of [-35, -40, -35]) send(dx);
  });
  await page.waitForFunction((was) => window.location.hash !== was, beforeSwipeHash, { timeout: 10000, polling: 50 });
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const send = (dx) => window.dispatchEvent(new WheelEvent('wheel', { deltaX: dx, deltaY: 0, deltaMode: 0, bubbles: true, cancelable: true }));
    for (const dx of [35, 40, 35]) send(dx);
  });
  await page.waitForFunction((was) => window.location.hash === was, beforeSwipeHash, { timeout: 10000, polling: 50 });

  // Accented NFD/NFC note written on disk in the real macOS archive is searchable and backlinked under both forms.
  await fsp.writeFile(
    path.join(archiveDir, 'memory', 'notes', 'Café.md'.normalize('NFD')),
    `## ${'Épilogue'.normalize('NFD')}\n\nNotes on #${'café'.normalize('NFD')}.\n`,
    'utf8'
  );
  await fsp.writeFile(
    path.join(archiveDir, 'memory', 'notes', 'Accent Link.md'),
    `See [[${'Café'.normalize('NFC')}#${'Épilogue'.normalize('NFC')}]] here.\n`,
    'utf8'
  );
  const accentAudit = await page.evaluate(async () => {
    const nfcName = 'Café.md'.normalize('NFC');
    const listNfc = await fetch('/api/notes/list?sync=1&q=' + encodeURIComponent('Café'.normalize('NFC'))).then((r) => r.json());
    const blNfc = await fetch('/api/notes/backlinks?sync=1&path=' + encodeURIComponent(nfcName)).then((r) => r.json());
    return {
      foundInList: (listNfc.notes || []).some((n) => n.path.normalize('NFC') === nfcName),
      backlinks: (blNfc.backlinks || []).length,
    };
  });
  console.log('macOS NFD/NFC accent audit:', accentAudit);
  assert.equal(accentAudit.foundInList, true, 'Accented note must be found by NFC query on macOS');
  assert.equal(accentAudit.backlinks, 1, 'Accented note must report backlink under NFC path on macOS');

  // macOS speechSynthesis voices audit (verify novelty voices excluded from app voice list).
  const voicesAudit = await page.evaluate(async () => {
    const raw = (window.speechSynthesis?.getVoices?.() || []).filter((v) => v.localService);
    const { voicesFor } = await import('/ui/aloud/words.js');
    const picked = voicesFor(raw, 'en');
    const novelty = ['Albert', 'Bells', 'Boing', 'Bubbles', 'Zarvox'];
    return {
      rawLocalCount: raw.length,
      pickedEnCount: picked.length,
      firstEn: picked[0]?.name || null,
      leakedNovelty: picked.filter((v) => novelty.includes(v.name)).map((v) => v.name),
    };
  });
  console.log('macOS Listen voices audit:', voicesAudit);
  assert.deepEqual(voicesAudit.leakedNovelty, [], `Novelty voices leaked into Listen list: ${voicesAudit.leakedNovelty.join(', ')}`);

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

  // 10e. Second window (File -> New Window) + red-button close & Dock reopen (app activate).
  const secondWinPromise = appInst.waitForEvent('window', { timeout: 25000 });
  await appInst.evaluate(({ Menu }) => {
    const file = Menu.getApplicationMenu()?.items.find((m) => m.label === 'File');
    const item = file?.submenu?.items.find((i) => i.label === 'New Window');
    if (item && typeof item.click === 'function') item.click();
  });
  const secondPage = await secondWinPromise;
  await secondPage.waitForFunction(() => Boolean(window.ALEXANDRIA?.meta?.live), null, { timeout: 30000, polling: 50 });
  const twoCount = await appInst.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  assert.ok(twoCount >= 2, `Expected at least 2 live windows after New Window, got ${twoCount}`);
  await secondPage.close();
  await appInst.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);

  // Close the remaining main window (red button) and verify macOS stays alive in the Dock and reopens on activate.
  const closedPromise = page.waitForEvent('close', { timeout: 20000 });
  await appInst.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) win.close();
  });
  await closedPromise;
  await new Promise((r) => setTimeout(r, 300));
  const zeroCount = await appInst.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  assert.equal(zeroCount, 0, `Expected 0 windows after closing main window on macOS, got ${zeroCount}`);

  const reopenedPromise = appInst.waitForEvent('window', { timeout: 25000 });
  await appInst.evaluate(({ app }) => { app.emit('activate'); });
  const reopenedPage = await reopenedPromise;
  await reopenedPage.waitForFunction(() => Boolean(window.ALEXANDRIA?.meta?.live), null, { timeout: 30000, polling: 50 });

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
  await reopenedPage.waitForFunction(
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

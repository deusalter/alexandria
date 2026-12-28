import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

import {
  checkPortableFolderAccess,
  cloudOf,
  defaultArchiveDir,
  formatStartupError,
  formatWindowTitle,
  inspectArchiveFolder,
  isPathWritable,
  recentArchiveProblem,
  recordActiveArchive,
  resolveStarterLibraryDir,
  seedStarterBooks,
  shouldShowFirstRun,
  suggestedArchiveDir,
} from '../desktop/archives.mjs';
import { defaultDesktopConfig, loadDesktopConfig } from '../desktop/config.mjs';
import { buildApplicationMenuTemplate } from '../desktop/menu.mjs';
import { startWelcomeServer } from '../desktop/welcome-server.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { importEpubBuffer } from '../server/epub.mjs';
import { trashWork } from '../server/import/works.mjs';
import { addStarter } from '../server/starters.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { createRunner, createSampleEpub, launchBrowser } from './ui-harness.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, '..');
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

async function launchDesktopNoArchive(userDataDir, extraEnv = {}) {
  const env = { ...process.env, ALEXANDRIA_HIDE_WINDOW: '1', ...extraEnv };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ALEXANDRIA_ARCHIVE;
  const electronApp = await electron.launch({
    executablePath: require('electron'),
    args: [MAIN_SCRIPT, '--user-data-dir', userDataDir],
    cwd: APP_DIR,
    env,
    timeout: 60000,
  });
  const proc = electronApp.process();
  return { electronApp, proc };
}

async function waitForCondition(predicate, { timeoutMs = 15000, intervalMs = 50, message = 'Condition timed out' } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await predicate();
    if (val) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  const last = await predicate();
  if (last) return last;
  throw new Error(message);
}

const runner = createRunner();
const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'alex-archives-test-'));

try {
  await runner.check('archives: default path, folder inspection, and first-run decision', async () => {
    const docsDir = path.join(tempRoot, 'Documents');
    assert.equal(defaultArchiveDir(docsDir), path.join(docsDir, 'Alexandria'));

    // Non-existent folder is valid and offers starter books.
    const freshDir = path.join(tempRoot, 'FreshArchive');
    const freshInfo = await inspectArchiveFolder(freshDir);
    assert.equal(freshInfo.valid, true);
    assert.equal(freshInfo.exists, false);
    assert.equal(freshInfo.canOfferStarterBooks, true);

    // File path (not a directory) is rejected cleanly.
    const aFile = path.join(tempRoot, 'not-a-dir.txt');
    await fsp.writeFile(aFile, 'hello', 'utf8');
    const fileInfo = await inspectArchiveFolder(aFile);
    assert.equal(fileInfo.valid, false);
    assert.match(fileInfo.error, /file/i);

    // Existing archive with books is detected and does NOT offer starter books.
    const existingDir = path.join(tempRoot, 'ExistingArchive');
    await ensureArchiveLayout(existingDir);
    await importEpubBuffer(existingDir, createSampleEpub({ title: 'Existing Book' }), 'existing.epub');
    const existingInfo = await inspectArchiveFolder(existingDir);
    assert.equal(existingInfo.valid, true);
    assert.equal(existingInfo.isArchive, true);
    assert.equal(existingInfo.bookCount, 1);
    assert.equal(existingInfo.canOfferStarterBooks, false);

    // First-run logic.
    assert.equal(shouldShowFirstRun({ cliArchiveDir: existingDir, config: defaultDesktopConfig() }), false);
    assert.equal(shouldShowFirstRun({ cliArchiveDir: null, config: defaultDesktopConfig() }), true);
    assert.equal(
      shouldShowFirstRun({ cliArchiveDir: null, config: { activeArchive: path.join(tempRoot, 'MissingDir') } }),
      true
    );
    assert.equal(
      shouldShowFirstRun({ cliArchiveDir: null, config: { activeArchive: existingDir } }),
      false
    );

    // Window title formatting.
    assert.equal(formatWindowTitle(path.join(docsDir, 'Alexandria'), path.join(docsDir, 'Alexandria')), 'Alexandria');
    assert.equal(formatWindowTitle(existingDir, path.join(docsDir, 'Alexandria')), 'Alexandria — ExistingArchive');
  });

  await runner.check('archives: where Documents is copied to a cloud, the folder suggested is in the home folder', async () => {
    const home = path.join(tempRoot, 'home');
    const cloud = path.join(home, 'OneDrive');
    const inCloud = path.join(cloud, 'Documents');
    const plain = path.join(home, 'Documents');
    await fsp.mkdir(inCloud, { recursive: true });
    await fsp.mkdir(plain, { recursive: true });

    for (const name of ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial']) {
      const where = { platform: 'win32', env: { [name]: cloud }, home };
      assert.equal(cloudOf(inCloud, where), 'OneDrive', name);
      assert.equal(cloudOf(cloud, where), 'OneDrive', 'the OneDrive folder itself');
      assert.equal(suggestedArchiveDir(inCloud, where), path.join(home, 'Alexandria'), name);
      assert.equal(suggestedArchiveDir(plain, where), path.join(plain, 'Alexandria'), 'Documents on this computer');
    }
    const where = { platform: 'win32', env: { OneDrive: cloud.toUpperCase() }, home };
    assert.equal(cloudOf(inCloud, where), 'OneDrive', 'whatever the capitals');
    const sync = path.join(home, 'Sync');
    assert.equal(cloudOf(`${sync}Old`, { platform: 'win32', env: { OneDrive: sync }, home }), null, 'a name that only begins the same');
    const second = path.join(home, 'OneDrive - Second', 'Documents');
    assert.equal(cloudOf(second, where), 'OneDrive', 'a second work account, which no variable names');
    assert.equal(suggestedArchiveDir(second, where), path.join(home, 'Alexandria'));
    for (const [folder, service] of [['Dropbox', 'Dropbox'], ['iCloudDrive', 'iCloud'], ['Google Drive', 'Google Drive'], ['My Drive', 'Google Drive']]) {
      assert.equal(cloudOf(path.join(home, folder, 'Notes'), where), service, folder);
    }
    assert.equal(cloudOf(path.join(home, 'Drive'), where), null);
    assert.equal(cloudOf(plain, { platform: 'win32', env: {}, home }), null);
    assert.equal(cloudOf(plain, { platform: 'win32', env: { OneDrive: '' }, home }), null);

    // An archive that already stands in Documents is not left behind.
    await fsp.mkdir(path.join(inCloud, 'Alexandria', 'books'), { recursive: true });
    assert.equal(suggestedArchiveDir(inCloud, where), path.join(inCloud, 'Alexandria'));

    assert.equal((await inspectArchiveFolder(path.join(cloud, 'New'), where)).cloud, 'OneDrive');
    assert.equal((await inspectArchiveFolder(inCloud, where)).cloud, 'OneDrive');
    assert.equal((await inspectArchiveFolder(plain, where)).cloud, null);

    const mac = (on) => ({ platform: 'darwin', home: '/Users/someone', syncsDocuments: () => on });
    assert.equal(cloudOf('/Users/someone/Library/Mobile Documents/com~apple~CloudDocs/Notes', mac(false)), 'iCloud');
    assert.equal(cloudOf('/Users/someone/Documents', mac(true)), 'iCloud');
    assert.equal(cloudOf('/Users/someone/Desktop/Alexandria', mac(true)), 'iCloud');
    assert.equal(cloudOf('/Users/someone/Documents', mac(false)), null);
    assert.equal(cloudOf('/Users/someone/Alexandria', mac(true)), null);
    assert.equal(suggestedArchiveDir('/Users/someone/Documents', mac(true)), path.join('/Users/someone', 'Alexandria'));
    assert.equal(suggestedArchiveDir('/Users/someone/Documents', mac(false)), defaultArchiveDir('/Users/someone/Documents'));
    assert.equal(cloudOf(inCloud, { platform: 'linux', env: { OneDrive: cloud }, home }), null);
  });

  await runner.check('welcome: the status line says where a chosen folder is copied to, and nothing is blocked', async () => {
    // The Windows checks at GitHub install no browser: there this is said, and the checks on Linux run it.
    const browser = await launchBrowser().catch((e) => { if (!/Executable doesn't exist/.test(e.message)) throw e; });
    if (!browser) return console.log('SKIP welcome status line: no browser on this machine');
    const ws = await startWelcomeServer();
    try {
      const page = await browser.newPage();
      await page.addInitScript(() => {
        const look = (p) => ({
          path: p, valid: true, exists: false, isArchive: false, bookCount: 0, manuscriptCount: 0, empty: true,
          canOfferStarterBooks: true, cloud: p.includes('OneDrive') ? 'OneDrive' : p.includes('Mobile Documents') ? 'iCloud' : null,
        });
        window.alexandriaSetup = {
          getInitialState: async () => ({ suggestedPath: '/home/someone/Alexandria', recentArchives: [], missingPreviousArchive: '/home/someone/OneDrive/Gone' }),
          inspectFolder: async (p) => look(p),
          setLight() {},
          onSeedProgress() {},
        };
      });
      await page.goto(`${ws.origin}/`);
      const status = page.locator('#folder-status');
      const says = (text) => page.waitForFunction((t) => document.getElementById('folder-status').textContent === t, text);
      await says('A new archive folder will be created here.');
      await page.fill('#path-input', '/home/someone/OneDrive/Alexandria');
      await says('A new archive folder will be created here. Copied to OneDrive.');
      assert.equal(await page.locator('#open-btn').isEnabled(), true);
      await page.fill('#path-input', '/Users/someone/Library/Mobile Documents/Alexandria');
      await says('A new archive folder will be created here. Copied to iCloud.');
      await page.fill('#path-input', '/home/someone/Alexandria');
      await says('A new archive folder will be created here.');
      assert.equal(await status.evaluate((el) => el.classList.contains('is-error')), false);
      await page.fill('#path-input', '/home/someone/OneDrive/Gone');
      await says('Your previous archive folder is no longer here. Choose its new location, or create a new archive.');
    } finally {
      await browser.close();
      await ws.close();
    }
  });

  await runner.check('archives: real writability check and portable read-only folder notice', async () => {
    const writableDir = path.join(tempRoot, 'WritableCheck');
    await fsp.mkdir(writableDir, { recursive: true });
    assert.equal(await isPathWritable(writableDir), true);
    const leftover = await fsp.readdir(writableDir);
    assert.deepEqual(leftover, [], 'Write probe must leave no stray files behind');

    const nonPortable = await checkPortableFolderAccess({});
    assert.equal(nonPortable.isPortable, false);
    assert.equal(nonPortable.writable, true);

    const portableOk = await checkPortableFolderAccess({ PORTABLE_EXECUTABLE_DIR: writableDir });
    assert.equal(portableOk.isPortable, true);
    assert.equal(portableOk.writable, true);
    assert.equal(portableOk.message, null);

    // Pure check with injected non-writable predicate (works everywhere, including root containers).
    const fakeRo = path.join(tempRoot, 'LockedPortable');
    const portableBlocked = await checkPortableFolderAccess(
      { PORTABLE_EXECUTABLE_DIR: fakeRo },
      { checkWritable: async () => false }
    );
    assert.equal(portableBlocked.isPortable, true);
    assert.equal(portableBlocked.writable, false);
    assert.equal(portableBlocked.title, 'Read-only folder');
    assert.match(portableBlocked.message, /without write permission/i);
    assert.ok(portableBlocked.detail.includes(path.resolve(fakeRo)));

    const errText = formatStartupError({ code: 'EACCES', path: fakeRo, message: 'EACCES: permission denied' });
    assert.match(errText, /permission to write/i);
    assert.ok(errText.includes(fakeRo));

    // Real OS read-only directory test (Windows NTFS Deny ACE or POSIX chmod 0555 for non-root).
    const isRootPosix = process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() === 0;
    if (!isRootPosix) {
      const roDir = path.join(tempRoot, 'RealReadOnly');
      await fsp.mkdir(roDir, { recursive: true });
      try {
        if (process.platform === 'win32') {
          execFileSync('icacls', [roDir, '/deny', '*S-1-1-0:(OI)(CI)(W)'], { stdio: 'ignore' });
        } else {
          await fsp.chmod(roDir, 0o555);
        }
        assert.equal(await isPathWritable(roDir), false, 'Read-only directory must report not writable');
        assert.equal(
          await isPathWritable(path.join(roDir, 'NewArchive')),
          false,
          'Child inside read-only directory must report not writable'
        );
        const roInspect = await inspectArchiveFolder(roDir);
        assert.equal(roInspect.valid, false);
        assert.match(roInspect.error, /cannot write/i);

        const roPortable = await checkPortableFolderAccess({ PORTABLE_EXECUTABLE_DIR: roDir });
        assert.equal(roPortable.isPortable, true);
        assert.equal(roPortable.writable, false);
        assert.match(roPortable.message, /without write permission/i);
      } finally {
        if (process.platform === 'win32') {
          try {
            execFileSync('icacls', [roDir, '/remove:d', '*S-1-1-0'], { stdio: 'ignore' });
          } catch {
            // Best-effort ACL restore before temp cleanup.
          }
        } else {
          await fsp.chmod(roDir, 0o755).catch(() => {});
        }
      }
    }
  });

  await runner.check('archives: starter book seeding imports all 10 books and preserves existing inbox files', async () => {
    const starterDir = resolveStarterLibraryDir({ appDir: APP_DIR });
    assert.ok(starterDir, 'starter-library should be found');

    const archiveDir = path.join(tempRoot, 'SeededArchive');
    // Put a user's own file in inbox/ with the exact same filename as a starter book.
    await fsp.mkdir(path.join(archiveDir, 'inbox'), { recursive: true });
    const userInboxFile = path.join(archiveDir, 'inbox', 'moby-dick.epub');
    await fsp.writeFile(userInboxFile, 'MY_PERSONAL_COPY', 'utf8');

    const progressEvents = [];
    const res = await seedStarterBooks(archiveDir, {
      starterDir,
      onProgress: (p) => progressEvents.push(p),
    });
    assert.equal(res.skipped, false);
    assert.equal(res.seeded, 10);
    assert.equal(progressEvents.length, 10);
    assert.equal(await fsp.readFile(userInboxFile, 'utf8'), 'MY_PERSONAL_COPY', 'User inbox file must never be overwritten or deleted');

    // Running again on a populated archive skips without modifying existing books.
    const res2 = await seedStarterBooks(archiveDir, { starterDir });
    assert.equal(res2.skipped, true);
    assert.equal(res2.seeded, 0);
  });

  await runner.check('archives: a starter copy cut short is offered again and adds only what is missing', async () => {
    const starterDir = resolveStarterLibraryDir({ appDir: APP_DIR });
    const archiveDir = path.join(tempRoot, 'CutShortArchive');
    await assert.rejects(seedStarterBooks(archiveDir, {
      starterDir,
      onProgress: (p) => { if (p.current === 4) throw new Error('quit'); },
    }), /quit/);
    const bookDirs = () => fsp.readdir(path.join(archiveDir, 'books'));
    const first = await bookDirs();
    assert.equal(first.length, 3);
    assert.equal((await inspectArchiveFolder(archiveDir)).canOfferStarterBooks, true);
    assert.equal((await inspectArchiveFolder(archiveDir)).startersCutShort, true, 'some are there already');

    // A quit leaves our own copy behind, and may strike after a book is in but before that is noted.
    const epubs = (await fsp.readdir(starterDir)).filter((n) => n.endsWith('.epub')).sort();
    const stage = path.join(archiveDir, 'inbox', '.starter-1-1');
    await fsp.mkdir(stage, { recursive: true });
    await fsp.copyFile(path.join(starterDir, epubs[3]), path.join(stage, epubs[3]));
    const leftFile = path.join(archiveDir, '.alexandria', 'starters-left.json');
    await fsp.writeFile(leftFile, JSON.stringify({ left: epubs.slice(2) }));
    // A book you removed after the cut stays removed.
    await fsp.rename(path.join(archiveDir, 'books', first[0]), path.join(tempRoot, 'removed-by-you'));
    // One you added yourself from Ten classics, then renamed, and one you added and removed.
    const renamed = (await addStarter(archiveDir, epubs[5].replace(/\.epub$/, ''))).work;
    const renamedMeta = path.join(archiveDir, 'books', renamed.id, 'meta.json');
    await fsp.writeFile(renamedMeta, JSON.stringify({ ...renamed, title: 'My own title' }));
    const dropped = (await addStarter(archiveDir, epubs[6].replace(/\.epub$/, ''))).work;
    await trashWork(archiveDir, dropped.id);

    const res = await seedStarterBooks(archiveDir, { starterDir });
    assert.equal(res.seeded, 5);
    const after = await bookDirs();
    assert.equal(after.length, 8, `no book twice, none brought back: ${after.join(', ')}`);
    assert.equal(after.includes(dropped.id), false);
    assert.equal(JSON.parse(await fsp.readFile(renamedMeta, 'utf8')).title, 'My own title');
    assert.equal(fs.existsSync(stage), false);
    assert.equal(fs.existsSync(leftFile), false);
    assert.equal((await inspectArchiveFolder(archiveDir)).canOfferStarterBooks, false);
  });

  await runner.check('archives: a recent archive that cannot be written is not called missing', () => {
    const gone = path.join(tempRoot, 'Gone');
    assert.equal(recentArchiveProblem({ valid: true, exists: false, error: null }, gone).title, 'Archive folder not found');
    const readOnly = recentArchiveProblem({ valid: false, exists: true, error: 'Alexandria cannot write to that folder. Choose another location.' }, gone);
    assert.match(readOnly.detail, /cannot write to that folder/);
    assert.doesNotMatch(readOnly.detail, /no longer/);
    assert.equal(recentArchiveProblem({ valid: true, exists: true, error: null }, gone), null);
    const noDrive = { valid: false, exists: false, error: 'Alexandria cannot write to that folder. Choose another location.' };
    assert.equal(recentArchiveProblem(noDrive, gone).title, 'Archive folder not found');
  });

  await runner.check('archives: config tracks multiple recent archives and menu lists them', () => {
    const a1 = path.join(tempRoot, 'ArchiveOne');
    const a2 = path.join(tempRoot, 'ArchiveTwo');
    let cfg = defaultDesktopConfig();
    cfg = recordActiveArchive(cfg, a1);
    cfg = recordActiveArchive(cfg, a2);
    cfg = recordActiveArchive(cfg, a1);
    assert.equal(cfg.activeArchive, path.resolve(a1));
    assert.equal(cfg.recentArchives.length, 2);
    assert.equal(cfg.recentArchives[0].path, path.resolve(a1));
    assert.equal(cfg.recentArchives[1].path, path.resolve(a2));

    const menu = buildApplicationMenuTemplate({
      platform: 'win32',
      recentArchives: cfg.recentArchives,
      activeArchive: cfg.activeArchive,
    });
    const fileMenu = menu.find((m) => m.label === 'File');
    assert.ok(fileMenu.submenu.some((i) => i.label === 'Switch Archive…' && i.accelerator === 'CmdOrCtrl+Shift+O'));
    const recentSub = fileMenu.submenu.find((i) => i.label === 'Recent Archives');
    assert.ok(recentSub && recentSub.submenu.length === 2);
    assert.equal(recentSub.submenu[0].checked, true);
    assert.equal(recentSub.submenu[1].checked, false);
  });

  await runner.check('welcome-server: serves first-run HTML and bundled theme assets strictly on 127.0.0.1', async () => {
    const ws = await startWelcomeServer();
    try {
      const htmlRes = await fetch(`${ws.origin}/`);
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.ok(html.includes('Alexandria'));
      const cssRes = await fetch(`${ws.origin}/ui/css/scale.css`);
      assert.equal(cssRes.status, 200);
      const traversalRes = await fetch(`${ws.origin}/../../package.json`);
      assert.ok(traversalRes.status === 403 || traversalRes.status === 404);
    } finally {
      await ws.close();
    }
  });

  if (hasElectronBinary()) {
    await runner.check('electron live: first run (empty, not forced), archive switch with starter books, and restart memory', async () => {
      const udDir = path.join(tempRoot, 'live-firstrun-ud');
      const archiveEmpty = path.join(tempRoot, 'FirstEmpty');
      const archiveSeeded = path.join(tempRoot, 'SecondWithBooks');

      // 1. Launch without --archive -> First-Run screen appears.
      const ownCloud = path.join(tempRoot, 'Cloud');
      const run1 = await launchDesktopNoArchive(udDir, { OneDriveCommercial: ownCloud });
      try {
        const setupPage = await run1.electronApp.firstWindow({ timeout: 45000 });
        await setupPage.locator('#path-input').waitFor({ state: 'visible', timeout: 30000 });
        await setupPage.waitForFunction(() => document.getElementById('path-input').value !== '', null, { timeout: 25000 });
        const documents = await run1.electronApp.evaluate(({ app }) => app.getPath('documents'));
        assert.equal(await setupPage.inputValue('#path-input'), suggestedArchiveDir(documents), 'the folder suggested first');
        if (process.platform === 'win32') {
          await setupPage.fill('#path-input', path.join(ownCloud, 'Chosen'));
          await setupPage.waitForFunction(() => /Copied to OneDrive\.$/.test(document.getElementById('folder-status').textContent), null, { timeout: 20000 });
        }

        // Starter books are offered, NOT forced (wait for async initial inspection before asserting).
        await setupPage.locator('#starter-row').waitFor({ state: 'visible', timeout: 25000 });
        assert.equal(await setupPage.locator('#starter-check').isChecked(), false);

        // Choose temp empty archive path and create WITHOUT starter books.
        await setupPage.fill('#path-input', archiveEmpty);
        await setupPage.waitForFunction(
          () => document.getElementById('open-btn') && !document.getElementById('open-btn').disabled,
          null,
          { timeout: 20000 }
        );

        const mainWinPromise = run1.electronApp.waitForEvent('window', { timeout: 45000 });
        await setupPage.click('#open-btn');
        const mainPage = await mainWinPromise;
        await mainPage.waitForFunction(
          () => Boolean(window.ALEXANDRIA && window.ALEXANDRIA.meta && window.ALEXANDRIA.meta.live),
          null,
          { timeout: 45000 }
        );
        const emptyWorks = await mainPage.evaluate(() => window.ALEXANDRIA.works.length);
        assert.equal(emptyWorks, 0, 'Empty archive must start with 0 books when starter books are unchecked');

        // Seed a manuscript in archiveEmpty and open it in Studio before switching.
        const { manuscript } = await createManuscript(archiveEmpty, { title: 'Draft', kind: 'novel' });
        await saveManuscriptChapter(archiveEmpty, manuscript.id, 1, { title: 'Chapter 1', text: 'Start.' });
        const msDir = path.join(archiveEmpty, 'manuscripts', manuscript.id);
        const chFile = path.join(msDir, (await fsp.readdir(msDir)).find((f) => f.endsWith('.md')));
        await mainPage.reload({ waitUntil: 'load', timeout: 30000 });
        await mainPage.waitForFunction(() => Boolean(window.ALEXANDRIA && window.AX), null, { timeout: 30000 });
        await mainPage.evaluate((id) => { window.location.hash = `#studio/${id}/01`; }, manuscript.id);
        const editor = mainPage.locator('.writing-page .cm-content');
        await editor.waitFor({ state: 'visible', timeout: 25000 });

        // 2. Open Switch Archive -> create a second archive WITH starter books, AND type in the old Studio editor during seeding!
        const switchWinPromise = run1.electronApp.waitForEvent('window', { timeout: 30000 });
        await mainPage.evaluate(() => window.alexandriaDesktop.switchArchive());
        const switchPage = await switchWinPromise;
        await switchPage.locator('#path-input').waitFor({ state: 'visible', timeout: 25000 });
        await switchPage.locator('#cancel-btn').waitFor({ state: 'visible', timeout: 20000 });

        await switchPage.fill('#path-input', archiveSeeded);
        await switchPage.waitForFunction(
          () => document.getElementById('starter-row') && !document.getElementById('starter-row').hidden,
          null,
          { timeout: 20000 }
        );
        await switchPage.check('#starter-check');

        const loadPromise = mainPage.waitForEvent('load', { timeout: 90000 });
        await switchPage.click('#open-btn');
        // Type into the old Studio editor WHILE starter books are seeding for the new archive.
        await editor.focus();
        await mainPage.keyboard.press('Control+End');
        await mainPage.keyboard.type(' TYPED_DURING_SEED');
        await loadPromise;

        await mainPage.waitForFunction(
          () => Array.isArray(window.ALEXANDRIA?.works) && window.ALEXANDRIA.works.length === 10,
          null,
          { timeout: 30000 }
        );
        const savedOldChapter = await fsp.readFile(chFile, 'utf8');
        assert.ok(
          savedOldChapter.includes('TYPED_DURING_SEED'),
          `Words typed during archive switch seeding must be saved to disk, got: ${savedOldChapter}`
        );

        // 3. Write on today while it cannot be saved and try switching -> Stay cancels switch and preserves text!
        await mainPage.evaluate(() => { window.location.hash = '#human-memory/daybook'; });
        const memBody = mainPage.locator('.today .db-write');
        await memBody.waitFor({ state: 'visible', timeout: 20000 });
        await mainPage.route('**/api/memory', (r) => r.abort());
        await memBody.fill('Half-written note that must not vanish on archive switch.');

        // From here the system asks, and is stubbed: as when the page cannot draw them (desktop/ask.mjs); the page's own box has its checks in desktop-questions.
        await run1.electronApp.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.webContents.emit('did-navigate'); });
        await run1.electronApp.evaluate(({ dialog }) => {
          globalThis.__composerDialogs = [];
          dialog.showMessageBoxSync = (_win, opts) => {
            globalThis.__composerDialogs.push(opts);
            return 1; // Click "Stay"
          };
        });
        await run1.electronApp.evaluate(({ Menu }, targetName) => {
          const file = Menu.getApplicationMenu().items.find((m) => m.label === 'File');
          const recent = file && file.submenu.items.find((i) => i.label === 'Recent Archives');
          const item = recent && recent.submenu.items.find((i) => i.label === targetName);
          if (item && typeof item.click === 'function') item.click();
        }, 'FirstEmpty');

        const promptCount = await waitForCondition(
          async () => {
            const n = await run1.electronApp.evaluate(() => globalThis.__composerDialogs.length);
            return n > 0 ? n : 0;
          },
          { timeoutMs: 15000, message: 'Half-written note/entry must prompt before switching archives' }
        );
        assert.equal(promptCount, 1, 'Half-written note/entry must prompt before switching archives');
        assert.equal(await memBody.inputValue(), 'Half-written note that must not vanish on archive switch.');
        assert.equal(await memBody.evaluate((el) => el.readOnly), false, 'Choosing Stay must keep composer editable');

        // Reload Anyway is asked once: the page does not ask again, or promise a copy that is not there.
        await run1.electronApp.evaluate(({ dialog }) => {
          dialog.showMessageBoxSync = (_win, opts) => {
            globalThis.__composerDialogs.push(opts);
            return 0;
          };
        });
        await Promise.all([
          mainPage.waitForEvent('load', { timeout: 30000 }),
          run1.electronApp.evaluate(({ Menu }) => {
            const find = (items) => items.flatMap((i) => [i, ...(i.submenu ? find(i.submenu.items) : [])]);
            find(Menu.getApplicationMenu().items).find((i) => i.label === 'Reload').click();
          }),
        ]);
        assert.deepEqual(
          await run1.electronApp.evaluate(() => globalThis.__composerDialogs.splice(1).map((d) => d.buttons[0])),
          ['Reload Anyway'],
          'Reload must be asked about once'
        );
        await memBody.waitFor({ state: 'visible', timeout: 20000 });

        // Once it can be saved, nobody is asked: the last words are in their file before the archive is switched.
        await mainPage.unroute('**/api/memory');
        await memBody.fill('Written just before the switch.');
        await Promise.all([
          mainPage.waitForEvent('load', { timeout: 30000 }),
          run1.electronApp.evaluate(({ Menu }, targetName) => {
            const file = Menu.getApplicationMenu().items.find((m) => m.label === 'File');
            const recent = file && file.submenu.items.find((i) => i.label === 'Recent Archives');
            const item = recent && recent.submenu.items.find((i) => i.label === targetName);
            if (item && typeof item.click === 'function') item.click();
          }, 'FirstEmpty'),
        ]);
        await mainPage.waitForFunction(
          () => Array.isArray(window.ALEXANDRIA?.works) && window.ALEXANDRIA.works.length === 0,
          null,
          { timeout: 30000 }
        );

        assert.equal(await run1.electronApp.evaluate(() => globalThis.__composerDialogs.length), 1, 'Saved words must not be asked about');
        const days = path.join(archiveSeeded, 'memory', 'yours');
        const written = await Promise.all((await fsp.readdir(days)).map((n) => fsp.readFile(path.join(days, n), 'utf8')));
        assert.equal(written.filter((t) => t.includes('Written just before the switch.')).length, 1, 'The last words must be in their file');

        // 4. Open switcher and quit while switcher is open -> app must exit cleanly.
        const switchWin2Promise = run1.electronApp.waitForEvent('window', { timeout: 30000 });
        await mainPage.evaluate(() => window.alexandriaDesktop.switchArchive());
        const switchPage2 = await switchWin2Promise;
        await switchPage2.locator('#path-input').waitFor({ state: 'visible', timeout: 25000 });
        await run1.electronApp.evaluate(({ app }) => { setTimeout(() => app.quit(), 20); });
        const exited = await new Promise((resolve) => {
          if (run1.proc.exitCode !== null) return resolve(true);
          const t = setTimeout(() => resolve(false), 30000);
          run1.proc.once('exit', () => { clearTimeout(t); resolve(true); });
        });
        assert.equal(exited, true, 'App must exit cleanly when quitting while archive switcher is open');
      } finally {
        if (run1.proc && run1.proc.exitCode === null) await run1.electronApp.close().catch(() => {});
      }

      // Config persisted both archives and remembers FirstEmpty as active.
      const savedCfg = await loadDesktopConfig(udDir);
      assert.equal(savedCfg.activeArchive, path.resolve(archiveEmpty));
      assert.equal(savedCfg.recentArchives.length, 2);

      // 4. Relaunch without --archive -> skips First-Run and opens active archive directly!
      const run2 = await launchDesktopNoArchive(udDir);
      try {
        const directPage = await run2.electronApp.firstWindow({ timeout: 45000 });
        await directPage.waitForFunction(
          () => Boolean(window.ALEXANDRIA && window.ALEXANDRIA.meta && window.ALEXANDRIA.meta.live),
          null,
          { timeout: 45000 }
        );
        const state = await directPage.evaluate(() => window.alexandriaDesktop.getState());
        assert.equal(path.resolve(state.archiveDir), path.resolve(archiveEmpty));
        await run2.electronApp.close();
      } finally {
        if (run2.proc && run2.proc.exitCode === null) await run2.electronApp.close().catch(() => {});
      }
    });
  } else {
    console.log('SKIP electron live archive tests (no Electron binary or headless Linux CI)');
  }
} finally {
  await fsp.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
}

const failed = runner.finish();
process.exit(failed ? 1 : 0);

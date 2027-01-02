import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRunner } from './ui-harness.mjs';
import { cloudOf, formatStartupError, inspectArchiveFolder } from '../desktop/archives.mjs';
import { buildApplicationMenuTemplate } from '../desktop/menu.mjs';
import { isSyncedFolder, syncedPart } from '../server/check/files.mjs';
import {
  closeNoteIndex,
  ensureNoteIndexReady,
  queryBacklinks,
  queryListSearch,
  queryNamed,
  queryOutgoingLinks,
} from '../server/notes/index-db.mjs';
import { normalizeHeading } from '../server/notes/markdown.mjs';
import { isNoveltyVoice, voiceRank, voicesFor } from '../ui/aloud/words.js';
import { makeSwipeNav } from '../ui/js/wheel.js';

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runner = createRunner();

await runner.check('wheel: macOS two-finger sideways swipe navigates Back/Forward once per gesture and ignores inertia, wobble, and mouse wheels', () => {
  const nav = makeSwipeNav({ threshold: 90, cooldown: 320 });
  const pad = (dx, dy = 0) => ({ deltaMode: 0, deltaX: dx, deltaY: dy, wheelDeltaX: -3 * dx, wheelDeltaY: -3 * dy });

  // Deliberate swipe right (deltaX < 0) triggers Back once, then inertia tail stays locked.
  let t = 1000;
  const fired = [];
  for (const dx of [-25, -35, -40, -30, -20, -12, -8, -4]) {
    const out = nav.feed(pad(dx), t);
    if (out) fired.push(out);
    t += 16;
  }
  assert.deepEqual(fired, ['back'], 'one swipe right triggers back exactly once');

  // After rest, swipe left (deltaX > 0) triggers Forward once.
  t += 450;
  const fired2 = [];
  for (const dx of [30, 40, 35, 25, 10]) {
    const out = nav.feed(pad(dx), t);
    if (out) fired2.push(out);
    t += 16;
  }
  assert.deepEqual(fired2, ['forward'], 'one swipe left triggers forward exactly once');

  // Vertical scroll with slight horizontal wobble never navigates.
  t += 450;
  for (const [dx, dy] of [[-12, 40], [-30, 45], [-60, 0], [-60, 0]]) {
    assert.equal(nav.feed(pad(dx, dy), t), null, 'vertical scroll + immediate wobble stays quiet');
    t += 16;
  }

  // Discrete mouse tilt-wheel (120-unit wheelDeltaX) never triggers trackpad swipe.
  t += 600;
  for (let i = 0; i < 4; i++) {
    assert.equal(nav.feed({ deltaMode: 0, deltaX: -100, deltaY: 0, wheelDeltaX: 120, wheelDeltaY: 0 }, t), null);
    t += 120;
  }
});

await runner.check('aloud: macOS novelty voices are filtered out and natural/Enhanced voices outrank Eloquence', () => {
  const macVoices = [
    { name: 'Albert', lang: 'en-US', localService: true, default: false, voiceURI: 'albert' },
    { name: 'Bells', lang: 'en-US', localService: true, default: false, voiceURI: 'bells' },
    { name: 'Boing', lang: 'en-US', localService: true, default: false, voiceURI: 'boing' },
    { name: 'Bubbles', lang: 'en-US', localService: true, default: false, voiceURI: 'bubbles' },
    { name: 'Zarvox', lang: 'en-US', localService: true, default: false, voiceURI: 'zarvox' },
    { name: 'Eddy (English (US))', lang: 'en-US', localService: true, default: false, voiceURI: 'eddy' },
    { name: 'Samantha', lang: 'en-US', localService: true, default: false, voiceURI: 'samantha' },
    { name: 'Daniel (Enhanced)', lang: 'en-GB', localService: true, default: false, voiceURI: 'daniel-enh' },
    { name: 'Cloud Voice', lang: 'en-US', localService: false, default: false, voiceURI: 'cloud' },
  ];
  assert.equal(isNoveltyVoice(macVoices[0]), true);
  assert.equal(isNoveltyVoice(macVoices[6]), false);

  const filtered = voicesFor(macVoices, 'en');
  assert.deepEqual(filtered.map((v) => v.voiceURI), ['eddy', 'samantha', 'daniel-enh']);
  const ranked = [...filtered].sort((a, b) => voiceRank(b) - voiceRank(a));
  assert.equal(ranked[0].voiceURI, 'daniel-enh', 'Enhanced voice ranks first');
  assert.equal(ranked[1].voiceURI, 'samantha', 'Natural voice outranks Eloquence');
  assert.equal(ranked[2].voiceURI, 'eddy', 'Eloquence ranks last');

  // If a language only has novelty voices, keep them rather than leaving the user with none.
  const onlyNovelty = voicesFor([macVoices[0]], 'en');
  assert.deepEqual(onlyNovelty.map((v) => v.voiceURI), ['albert']);
});

await runner.check('macOS cloud folders, TCC Info.plist keys, and permission error messages', async () => {
  assert.equal(syncedPart('/Users/reader/Library/CloudStorage/GoogleDrive-reader@example.com/My Drive/Alexandria'), 'GoogleDrive-reader@example.com');
  assert.equal(isSyncedFolder('/Users/reader/Library/CloudStorage/OneDrive-Personal/Alexandria', { platform: 'darwin' }), true);
  assert.equal(
    cloudOf('/Users/reader/Library/CloudStorage/GoogleDrive-a/Alexandria', { platform: 'darwin', home: '/Users/reader', syncsDocuments: () => false }),
    'Google Drive',
  );
  assert.equal(
    cloudOf('/Users/reader/Library/Mobile Documents/com~apple~CloudDocs/Alexandria', { platform: 'darwin', home: '/Users/reader', syncsDocuments: () => false }),
    'iCloud',
  );
  assert.equal(
    cloudOf('/Users/reader/Documents/Alexandria', { platform: 'darwin', home: '/Users/reader', syncsDocuments: () => true }),
    'iCloud',
  );
  assert.equal(
    cloudOf('/Users/reader/Alexandria', { platform: 'darwin', home: '/Users/reader', syncsDocuments: () => true }),
    null,
  );

  const errMsg = formatStartupError({ code: 'EPERM', path: '/Users/reader/Documents/Alexandria' }, 'darwin');
  assert.match(errMsg, /System Settings.*Privacy & Security.*Files & Folders/);

  const yml = await fs.readFile(path.join(APP_DIR, 'electron-builder.yml'), 'utf8');
  for (const key of ['NSDocumentsFolderUsageDescription', 'NSDesktopFolderUsageDescription', 'NSDownloadsFolderUsageDescription', 'NSRemovableVolumesUsageDescription']) {
    assert.ok(yml.includes(key), `electron-builder.yml must declare ${key}`);
  }

  const railCss = await fs.readFile(path.join(APP_DIR, 'ui', 'css', 'rail.css'), 'utf8');
  assert.match(railCss, /html\.desktop-mac\[data-nav="left"\]:not\(\.desktop-fullscreen\):not\(\.book-pages\)\s+#rail-edge/);
  assert.match(railCss, /html\.desktop-mac\[data-nav="left"\]\.desktop-fullscreen:not\(\.book-pages\)\s+#rail-edge/);

  // Inspecting a non-existent folder under an existing directory remains valid.
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-mac-arch-'));
  try {
    const info = await inspectArchiveFolder(path.join(tmp, 'Fresh'), { platform: 'darwin' });
    assert.equal(info.valid, true);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

await runner.check('menu: macOS menu bar hides empty recent submenus and uses plain matching labels', () => {
  const emptyMac = buildApplicationMenuTemplate({ platform: 'darwin', recentFiles: [], recentArchives: [] });
  const fileEmpty = emptyMac.find((m) => m.label === 'File').submenu;
  assert.ok(!fileEmpty.some((i) => i.label === 'Open Recent'), 'macOS hides empty Open Recent');
  assert.ok(!fileEmpty.some((i) => i.label === 'Recent Archives'), 'macOS hides empty Recent Archives');

  const populatedMac = buildApplicationMenuTemplate({
    platform: 'darwin',
    recentFiles: ['/Users/reader/book.epub'],
    recentArchives: [{ name: 'Alexandria', path: '/Users/reader/Alexandria' }],
  });
  const filePop = populatedMac.find((m) => m.label === 'File').submenu;
  assert.ok(filePop.some((i) => i.label === 'Open Recent'));
  assert.ok(filePop.some((i) => i.label === 'Recent Archives'));

  const goMenu = emptyMac.find((m) => m.label === 'Go').submenu;
  assert.ok(goMenu.some((i) => i.label === 'Search…' && i.accelerator === 'CmdOrCtrl+K'));
  const viewMenu = emptyMac.find((m) => m.label === 'View').submenu;
  assert.ok(viewMenu.some((i) => i.label === 'Focus Mode' && i.accelerator === 'CmdOrCtrl+Shift+F'));
});

await runner.check('notes: NFD and NFC accented filenames, headings, tags, search, and backlinks match in both directions', async () => {
  const nfcHeading = normalizeHeading('Épilogue');
  const nfdHeading = normalizeHeading('Épilogue'.normalize('NFD'));
  assert.equal(nfcHeading, nfdHeading, 'normalizeHeading matches NFC and NFD');

  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-nfd-nfc-'));
  const notesDir = path.join(root, 'memory', 'notes');
  await fs.mkdir(notesDir, { recursive: true });
  const cafeNfc = 'Café.md'.normalize('NFC');
  const cafeNfd = 'Café.md'.normalize('NFD');
  const hub = 'Index.md';

  try {
    // Write accented note (NFD on Linux/Windows; macOS APFS accepts either and returns its own form) and link from NFC prose.
    await fs.writeFile(path.join(notesDir, cafeNfd), `## ${'Épilogue'.normalize('NFD')}\n\nNotes on #${'café'.normalize('NFD')} roasts.\n`, 'utf8');
    await fs.writeFile(path.join(notesDir, hub), `See [[${'Café'.normalize('NFC')}#${'Épilogue'.normalize('NFC')}]] today.\n`, 'utf8');

    const { db } = await ensureNoteIndexReady(root, { force: true });

    // Search with NFC query AND with NFD query must both find the note.
    const byNfc = queryListSearch(db, 'Café'.normalize('NFC'));
    const byNfd = queryListSearch(db, 'Café'.normalize('NFD'));
    assert.ok(byNfc.rows.some((r) => r.path.normalize('NFC') === cafeNfc), 'NFC query finds accented note');
    assert.ok(byNfd.rows.some((r) => r.path.normalize('NFC') === cafeNfc), 'NFD query finds accented note');

    // Tag search with NFC tag finds NFD-tagged note.
    const byTagNfc = queryListSearch(db, '', { tag: 'café'.normalize('NFC') });
    assert.ok(byTagNfc.rows.some((r) => r.path.normalize('NFC') === cafeNfc), 'NFC tag filter finds NFD tag');

    // Backlinks queried under BOTH NFC and NFD paths must return Index.md.
    const blNfc = queryBacklinks(db, cafeNfc);
    const blNfd = queryBacklinks(db, cafeNfd);
    assert.equal(blNfc.length, 1, 'queryBacklinks(NFC) finds incoming link');
    assert.equal(blNfd.length, 1, 'queryBacklinks(NFD) finds incoming link');
    assert.equal(blNfc[0].status, 'resolved', 'heading link across NFD/NFC resolves cleanly');

    // Outgoing links and queryNamed work under both NFC and NFD paths.
    const outHub = queryOutgoingLinks(db, hub);
    assert.equal(outHub.length, 1);
    assert.equal(outHub[0].status, 'resolved');
    assert.equal(queryNamed(db, [cafeNfc]).rows.length, 1, 'queryNamed(NFC) finds note');
    assert.equal(queryNamed(db, [cafeNfd]).rows.length, 1, 'queryNamed(NFD) finds note');
  } finally {
    closeNoteIndex(root);
    await fs.rm(root, { recursive: true, force: true });
  }
});

await runner.check('main.mjs: macOS leave-full-screen restores bounds even when AppKit reports isMaximized (isZoomed)', async () => {
  const src = await fs.readFile(path.join(APP_DIR, 'desktop', 'main.mjs'), 'utf8');
  assert.ok(
    src.includes("process.platform === 'darwin' || !win.isMaximized()"),
    'leave-full-screen must not skip macOS bounds clamp when AppKit isZoomed reports isMaximized() true'
  );
  assert.ok(
    src.includes('cancelPostFullScreenBoundsTimer'),
    'leave-full-screen must schedule and clean up post-animation macOS bounds settle check'
  );
});

await runner.finish();

import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getDesktopIconPaths, resolveAppIconPath } from '../desktop/icons.mjs';
import { RecoveryStore } from '../desktop/recovery.mjs';
import {
  checkForUpdates,
  compareSemver,
  isAllowedUpdateFeedUrl,
  parseReleasePayload,
} from '../desktop/updates.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { createRunner } from './ui-harness.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, '..');

const runner = createRunner();
const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'alex-updates-icons-'));

try {
  await runner.check('icons: all platform app and document icon assets exist with valid headers', async () => {
    const icons = getDesktopIconPaths(APP_DIR);
    for (const [key, filePath] of Object.entries(icons)) {
      assert.ok(fs.existsSync(filePath), `Missing icon asset ${key}: ${filePath}`);
      const stat = await fsp.stat(filePath);
      assert.ok(stat.size > 1000, `Icon ${key} unexpectedly small (${stat.size} bytes)`);
    }

    // Verify magic bytes: ICO (00 00 01 00), PNG (89 50 4E 47), ICNS ("icns").
    const appIco = await fsp.readFile(icons.appIco);
    assert.deepEqual([...appIco.subarray(0, 4)], [0x00, 0x00, 0x01, 0x00], 'app.ico header');
    const bookIco = await fsp.readFile(icons.bookIco);
    assert.deepEqual([...bookIco.subarray(0, 4)], [0x00, 0x00, 0x01, 0x00], 'book.ico header');
    const appPng = await fsp.readFile(icons.appPng);
    assert.deepEqual([...appPng.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], 'app.png header');
    const appIcns = await fsp.readFile(icons.appIcns);
    assert.equal(appIcns.subarray(0, 4).toString('ascii'), 'icns', 'app.icns header');
    const bookIcns = await fsp.readFile(icons.bookIcns);
    assert.equal(bookIcns.subarray(0, 4).toString('ascii'), 'icns', 'book.icns header');

    assert.equal(resolveAppIconPath({ appDir: APP_DIR, platform: 'win32' }), icons.appIco);
    assert.equal(resolveAppIconPath({ appDir: APP_DIR, platform: 'darwin' }), icons.appPng);
    assert.equal(resolveAppIconPath({ appDir: APP_DIR, platform: 'linux' }), icons.appPng);
  });

  await runner.check('updates: semver comparison, URL safety, and manifest parsing', () => {
    assert.equal(compareSemver('0.2.0', '0.1.0'), 1);
    assert.equal(compareSemver('v1.0.0', '1.0.0'), 0);
    assert.equal(compareSemver('0.1.0', '0.1.1'), -1);
    assert.equal(compareSemver('0.2.0', '0.2.0-beta.1'), 1);
    assert.equal(compareSemver('0.2.0-beta.2', '0.2.0-beta.1'), 1);

    assert.equal(isAllowedUpdateFeedUrl('https://api.github.com/repos/deusalter/alexandria/releases/latest'), true);
    assert.equal(isAllowedUpdateFeedUrl('http://127.0.0.1:4181/latest.json'), true);
    assert.equal(isAllowedUpdateFeedUrl('http://example.com/latest.json'), false);
    assert.equal(isAllowedUpdateFeedUrl('file:///etc/passwd'), false);

    const gh = parseReleasePayload(
      JSON.stringify({ tag_name: 'v0.3.0', html_url: 'https://github.com/deusalter/alexandria/releases/tag/v0.3.0', body: 'Notes' }),
      'application/json'
    );
    assert.equal(gh.version, '0.3.0');
    assert.equal(gh.notes, 'Notes');

    const yml = parseReleasePayload('version: 0.4.2\npath: Alexandria-Setup-0.4.2.exe\n', 'text/yaml');
    assert.equal(yml.version, '0.4.2');
  });

  await runner.check('updates: disabled by default (zero network calls) and works when pointed at a feed', async () => {
    let fetched = false;
    const disabled = await checkForUpdates({
      currentVersion: '0.1.0',
      appDir: APP_DIR,
      env: {},
      fetchImpl: () => {
        fetched = true;
        throw new Error('Should not fetch when disabled');
      },
    });
    assert.equal(disabled.status, 'disabled');
    assert.equal(fetched, false);

    // Reject insecure remote http:// feed.
    const insecure = await checkForUpdates({
      currentVersion: '0.1.0',
      appDir: APP_DIR,
      env: { ALEXANDRIA_UPDATE_URL: 'http://example.com/update.json' },
    });
    assert.equal(insecure.status, 'error');
    assert.match(insecure.message, /HTTPS/i);

    // Local feed test for available + up-to-date.
    let servedPayload = JSON.stringify({
      version: '0.2.0',
      url: 'https://github.com/deusalter/alexandria/releases/tag/v0.2.0',
      notes: 'Faster start-up.',
    });
    let servedContentType = 'application/json';
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': servedContentType });
      res.end(servedPayload);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    try {
      const avail = await checkForUpdates({
        currentVersion: '0.1.0',
        appDir: APP_DIR,
        env: { ALEXANDRIA_UPDATE_URL: `http://127.0.0.1:${port}/latest.json` },
      });
      assert.equal(avail.status, 'available');
      assert.equal(avail.latestVersion, '0.2.0');
      assert.equal(avail.notes, 'Faster start-up.');

      const current = await checkForUpdates({
        currentVersion: '0.2.0',
        appDir: APP_DIR,
        env: { ALEXANDRIA_UPDATE_URL: `http://127.0.0.1:${port}/latest.json` },
      });
      assert.equal(current.status, 'up-to-date');

      servedContentType = 'text/yaml';
      servedPayload = 'version: 0.3.1\npath: Alexandria-0.3.1.exe\n';
      const ymlCheck = await checkForUpdates({
        currentVersion: '0.2.0',
        appDir: APP_DIR,
        env: { ALEXANDRIA_UPDATE_URL: `http://127.0.0.1:${port}/latest.yml` },
      });
      assert.equal(ymlCheck.status, 'available');
      assert.equal(ymlCheck.latestVersion, '0.3.1');
    } finally {
      server.close();
    }
  });

  await runner.check('recovery: preserves original baseHash if external disk edit happens while draft is active', async () => {
    const udDir = path.join(tempRoot, 'ud-ext-open');
    const archiveDir = path.join(tempRoot, 'arch-ext-open');
    await ensureArchiveLayout(archiveDir);
    const { manuscript } = await createManuscript(archiveDir, { title: 'Novel', kind: 'novel' });
    await saveManuscriptChapter(archiveDir, manuscript.id, 1, { title: 'Chapter 1', text: 'Original.' });
    const msDir = path.join(archiveDir, 'manuscripts', manuscript.id);
    const chFile = path.join(msDir, (await fsp.readdir(msDir)).find((f) => f.endsWith('.md')));
    const key = `studio:${manuscript.id}/01`;

    const store = new RecoveryStore(udDir);
    await store.init();
    await store.saveDraft(archiveDir, key, { title: 'Chapter 1', text: 'Original. In-app edit 1.' });
    const firstHash = store.getDraftsForArchiveSync(archiveDir)[key].baseHash;

    // External tool edits the file while the app is still open with an active draft.
    await fsp.writeFile(chFile, 'EXTERNAL EDIT WHILE OPEN.\n', 'utf8');
    await store.saveDraft(archiveDir, key, { title: 'Chapter 1', text: 'Original. In-app edit 2.' });
    const secondHash = store.getDraftsForArchiveSync(archiveDir)[key].baseHash;
    assert.equal(secondHash, firstHash, 'Original baseHash must stay anchored, not shift to external edit');

    const reconciled = store.reconcileDraftsForArchiveSync(archiveDir);
    assert.equal(Object.keys(reconciled.safeDrafts).length, 0, 'Must detect conflict instead of overwriting external edit');
    assert.equal(reconciled.conflicts.length, 1);
  });

  await runner.check('recovery: words typed while an in-flight save succeeds re-anchor and recover cleanly', async () => {
    const udDir = path.join(tempRoot, 'ud-inflight');
    const archiveDir = path.join(tempRoot, 'arch-inflight');
    await ensureArchiveLayout(archiveDir);
    const { manuscript } = await createManuscript(archiveDir, { title: 'Novel', kind: 'novel' });
    await saveManuscriptChapter(archiveDir, manuscript.id, 1, { title: 'Chapter 1', text: 'Start.' });
    const key = `studio:${manuscript.id}/01`;

    const store = new RecoveryStore(udDir);
    await store.init();
    const tBeforePut = Date.now();
    await store.saveDraft(archiveDir, key, { title: 'Chapter 1', text: 'Start. first', capturedAt: tBeforePut });

    // Simulate PUT starting at tPutStart, while user types MORE WORDS at tAfterPutStart.
    const tPutStart = tBeforePut + 10;
    await store.saveDraft(archiveDir, key, {
      title: 'Chapter 1',
      text: 'Start. first MORE WORDS',
      capturedAt: tPutStart + 50,
    });

    // App's own save completes writing 'Start. first' to disk, then clearOrReanchorAfterSave runs.
    await saveManuscriptChapter(archiveDir, manuscript.id, 1, { title: 'Chapter 1', text: 'Start. first' });
    await store.clearOrReanchorAfterSave(archiveDir, key, tPutStart);

    // Crash and restart -> MORE WORDS must hydrate cleanly into safeDrafts with 0 conflicts!
    const store2 = new RecoveryStore(udDir);
    await store2.init();
    const rec = store2.reconcileDraftsForArchiveSync(archiveDir);
    assert.equal(rec.conflicts.length, 0, 'In-flight app save must not cause a false external-edit conflict');
    assert.ok(rec.safeDrafts[key], 'Newer words typed during in-flight save must recover into editor');
    assert.equal(rec.safeDrafts[key].text, 'Start. first MORE WORDS');
  });
} finally {
  await fsp.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
}

const failed = runner.finish();
process.exit(failed ? 1 : 0);

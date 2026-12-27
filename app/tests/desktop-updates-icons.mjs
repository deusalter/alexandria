import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

import { getDesktopIconPaths, resolveAppIconPath } from '../desktop/icons.mjs';
import { RecoveryStore } from '../desktop/recovery.mjs';
import {
  checkForUpdates,
  compareSemver,
  createUpdater,
  downloadAndVerifyUpdate,
  isAllowedDownloadUrl,
  isAllowedUpdateFeedUrl,
  parseReleasePayload,
  parseSha256Sums,
  sanitizeAssetFilename,
  selectReleaseAsset,
  tidyUpdates,
} from '../desktop/updates.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { createRunner } from './ui-harness.mjs';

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

  await runner.check('updates: semver comparison, URL safety, asset selection, and checksum parsing', () => {
    assert.equal(compareSemver('0.2.0', '0.1.0'), 1);
    assert.equal(compareSemver('v1.0.0', '1.0.0'), 0);
    assert.equal(compareSemver('0.1.0', '0.1.1'), -1);
    assert.equal(compareSemver('0.2.0', '0.2.0-beta.1'), 1);
    assert.equal(compareSemver('0.2.0-beta.2', '0.2.0-beta.1'), 1);

    assert.equal(isAllowedUpdateFeedUrl('https://api.github.com/repos/deusalter/alexandria/releases/latest'), true);
    assert.equal(isAllowedUpdateFeedUrl('http://127.0.0.1:4181/latest.json'), true);
    assert.equal(isAllowedUpdateFeedUrl('http://example.com/latest.json'), false);
    assert.equal(isAllowedUpdateFeedUrl('file:///etc/passwd'), false);

    assert.equal(isAllowedDownloadUrl('https://github.com/deusalter/alexandria/releases/download/v0.2.0/Alexandria-Setup-0.2.0-x64.exe'), true);
    assert.equal(isAllowedDownloadUrl('https://objects.githubusercontent.com/github-production-release-asset/foo'), true);
    assert.equal(isAllowedDownloadUrl('https://evil.example.com/Alexandria-Setup-0.2.0-x64.exe', 'https://api.github.com/repos/deusalter/alexandria/releases/latest'), false);
    assert.equal(isAllowedDownloadUrl('http://127.0.0.1:4181/file.exe', 'http://127.0.0.1:4181/latest.json'), true);
    assert.equal(isAllowedDownloadUrl('http://127.0.0.1:9999/file.exe', 'http://127.0.0.1:4181/latest.json'), false);

    assert.equal(sanitizeAssetFilename('Alexandria-Setup-0.2.0-x64.exe'), 'Alexandria-Setup-0.2.0-x64.exe');
    assert.equal(sanitizeAssetFilename('../evil.exe'), null);
    assert.equal(sanitizeAssetFilename('dir/evil.exe'), null);

    const assets = [
      { name: 'Alexandria-Setup-0.2.0-x64.exe', browser_download_url: 'https://github.com/deusalter/alexandria/releases/download/v0.2.0/Alexandria-Setup-0.2.0-x64.exe', size: 100 },
      { name: 'Alexandria-Portable-0.2.0-x64.exe', browser_download_url: 'https://github.com/deusalter/alexandria/releases/download/v0.2.0/Alexandria-Portable-0.2.0-x64.exe', size: 90 },
      { name: 'Alexandria-0.2.0-arm64.dmg', browser_download_url: 'https://github.com/deusalter/alexandria/releases/download/v0.2.0/Alexandria-0.2.0-arm64.dmg', size: 110 },
      { name: 'Alexandria-0.2.0-x64.dmg', browser_download_url: 'https://github.com/deusalter/alexandria/releases/download/v0.2.0/Alexandria-0.2.0-x64.dmg', size: 115 },
      { name: 'SHA256SUMS.txt', browser_download_url: 'https://github.com/deusalter/alexandria/releases/download/v0.2.0/SHA256SUMS.txt', size: 512 },
    ];
    assert.equal(selectReleaseAsset(assets, { platform: 'win32', arch: 'x64', isPortable: false }).asset.name, 'Alexandria-Setup-0.2.0-x64.exe');
    assert.equal(selectReleaseAsset(assets, { platform: 'win32', arch: 'x64', isPortable: true }).asset.name, 'Alexandria-Portable-0.2.0-x64.exe');
    assert.equal(selectReleaseAsset(assets, { platform: 'darwin', arch: 'arm64' }).asset.name, 'Alexandria-0.2.0-arm64.dmg');
    assert.equal(selectReleaseAsset(assets, { platform: 'darwin', arch: 'x64' }).asset.name, 'Alexandria-0.2.0-x64.dmg');
    assert.ok(selectReleaseAsset(assets, { platform: 'win32', arch: 'x64' }).checksumsUrl.endsWith('SHA256SUMS.txt'));

    const hashA = 'a'.repeat(64);
    const hashB = 'b'.repeat(64);
    const sums = parseSha256Sums(`${hashA}  Alexandria-Setup-0.2.0-x64.exe\n${hashB} *./Alexandria-0.2.0-arm64.dmg\n# comment\ninvalid line\n`);
    assert.equal(sums.get('Alexandria-Setup-0.2.0-x64.exe'), hashA);
    assert.equal(sums.get('Alexandria-0.2.0-arm64.dmg'), hashB);

    const gh = parseReleasePayload(
      JSON.stringify({ tag_name: 'v0.3.0', html_url: 'https://github.com/deusalter/alexandria/releases/tag/v0.3.0', body: 'Notes', assets }),
      'application/json',
      undefined,
      { platform: 'win32', arch: 'x64', isPortable: false }
    );
    assert.equal(gh.version, '0.3.0');
    assert.equal(gh.notes, 'Notes');
    assert.equal(gh.asset.name, 'Alexandria-Setup-0.2.0-x64.exe');

    const yml = parseReleasePayload('version: 0.4.2\npath: Alexandria-Setup-0.4.2.exe\n', 'text/yaml');
    assert.equal(yml.version, '0.4.2');
  });

  await runner.check('updates: check, download, SHA-256 verification, mismatch refusal, and 404 handling', async () => {
    let fetched = false;
    const disabled = await checkForUpdates({
      currentVersion: '0.1.0',
      appDir: APP_DIR,
      env: { ALEXANDRIA_UPDATES_DISABLED: '1' },
      fetchImpl: () => {
        fetched = true;
        throw new Error('Should not fetch when disabled');
      },
    });
    assert.equal(disabled.status, 'disabled');
    assert.doesNotMatch(JSON.stringify(disabled), /config|json/i, 'no word about a file of the program');
    assert.equal(fetched, false);

    // Reject insecure remote http:// feed.
    const insecure = await checkForUpdates({
      currentVersion: '0.1.0',
      appDir: APP_DIR,
      env: { ALEXANDRIA_UPDATE_URL: 'http://example.com/update.json' },
    });
    assert.equal(insecure.status, 'error');
    assert.match(insecure.message, /HTTPS/i);

    const goodInstallerBytes = Buffer.from('ALEXANDRIA-INSTALLER-PAYLOAD-0.2.0-VERIFIED');
    const goodSha256 = crypto.createHash('sha256').update(goodInstallerBytes).digest('hex');
    const tamperedBytes = Buffer.from('ALEXANDRIA-INSTALLER-PAYLOAD-0.2.0-TAMPERED');

    let mode = 'good'; // good | tampered | missing-sum | no-release
    const server = http.createServer((req, res) => {
      const origin = `http://127.0.0.1:${server.address().port}`;
      if (req.url === '/latest.json') {
        if (mode === 'no-release') {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ message: 'Not Found' }));
          return;
        }
        const assets = [
          {
            name: 'Alexandria-Setup-0.2.0-x64.exe',
            browser_download_url: `${origin}/downloads/Alexandria-Setup-0.2.0-x64.exe`,
            size: goodInstallerBytes.length,
          },
          {
            name: 'Alexandria-0.2.0-arm64.dmg',
            browser_download_url: `${origin}/downloads/Alexandria-0.2.0-arm64.dmg`,
            size: goodInstallerBytes.length,
          },
        ];
        if (mode !== 'missing-sum') {
          assets.push({
            name: 'SHA256SUMS.txt',
            browser_download_url: `${origin}/downloads/SHA256SUMS.txt`,
            size: 128,
          });
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          tag_name: 'v0.2.0',
          html_url: 'https://github.com/deusalter/alexandria/releases/tag/v0.2.0',
          body: 'Faster start-up.',
          assets,
        }));
        return;
      }
      if (req.url === '/downloads/SHA256SUMS.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`${goodSha256}  Alexandria-Setup-0.2.0-x64.exe\n${goodSha256}  Alexandria-0.2.0-arm64.dmg\n`);
        return;
      }
      if (req.url && req.url.startsWith('/downloads/Alexandria')) {
        const body = mode === 'tampered' ? tamperedBytes : goodInstallerBytes;
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(body.length) });
        res.end(body);
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const feedUrl = `http://127.0.0.1:${port}/latest.json`;
    const updatesDir = path.join(tempRoot, 'updates-dl');

    try {
      // 1. 404 when no release is published yet -> clean up-to-date notice, not a scary error.
      mode = 'no-release';
      const noRel = await checkForUpdates({ currentVersion: '0.1.0', appDir: APP_DIR, env: { ALEXANDRIA_UPDATE_URL: feedUrl } });
      assert.equal(noRel.status, 'up-to-date');
      assert.equal(noRel.noReleaseYet, true);

      // 2. Available release + valid SHA-256 download succeeds and verifies.
      mode = 'good';
      const avail = await checkForUpdates({
        currentVersion: '0.1.0',
        appDir: APP_DIR,
        env: { ALEXANDRIA_UPDATE_URL: feedUrl },
        platform: 'win32',
        arch: 'x64',
        isPortable: false,
      });
      assert.equal(avail.status, 'available');
      assert.equal(avail.latestVersion, '0.2.0');
      assert.equal(avail.asset.name, 'Alexandria-Setup-0.2.0-x64.exe');
      assert.ok(avail.checksumsUrl);

      const phases = [];
      const dl = await downloadAndVerifyUpdate({
        assetUrl: avail.asset.url,
        assetName: avail.asset.name,
        checksumsUrl: avail.checksumsUrl,
        feedUrl: avail.feedUrl,
        destDir: updatesDir,
        onProgress: (p) => phases.push(p.phase),
      });
      assert.equal(dl.ok, true);
      assert.equal(dl.sha256, goodSha256);
      assert.deepEqual(await fsp.readFile(dl.filePath), goodInstallerBytes);
      assert.ok(phases.includes('checksum') && phases.includes('verifying'));
      const leftoverParts = (await fsp.readdir(updatesDir)).filter((f) => f.endsWith('.part'));
      assert.deepEqual(leftoverParts, []);

      // 3. Tampered download fails checksum verification and removes .part file.
      mode = 'tampered';
      const badDir = path.join(tempRoot, 'updates-bad');
      await assert.rejects(
        () =>
          downloadAndVerifyUpdate({
            assetUrl: avail.asset.url,
            assetName: avail.asset.name,
            checksumsUrl: avail.checksumsUrl,
            feedUrl: avail.feedUrl,
            destDir: badDir,
          }),
        /did not match the release checksum/i
      );
      assert.deepEqual(await fsp.readdir(badDir), [], 'Tampered download must leave no files behind');

      // 4. Release without SHA256SUMS.txt is refused before downloading.
      mode = 'missing-sum';
      const noSumAvail = await checkForUpdates({
        currentVersion: '0.1.0',
        appDir: APP_DIR,
        env: { ALEXANDRIA_UPDATE_URL: feedUrl },
        platform: 'win32',
        arch: 'x64',
      });
      assert.equal(noSumAvail.checksumsUrl, null);
      await assert.rejects(
        () =>
          downloadAndVerifyUpdate({
            assetUrl: noSumAvail.asset.url,
            assetName: noSumAvail.asset.name,
            checksumsUrl: null,
            feedUrl: noSumAvail.feedUrl,
            destDir: path.join(tempRoot, 'updates-nosum'),
          }),
        /no SHA-256 checksum/i
      );

      // 5. Already on latest version reports up-to-date.
      mode = 'good';
      const current = await checkForUpdates({
        currentVersion: '0.2.0',
        appDir: APP_DIR,
        env: { ALEXANDRIA_UPDATE_URL: feedUrl },
      });
      assert.equal(current.status, 'up-to-date');
    } finally {
      server.close();
    }
  });

  await runner.check('updates: a download may be slow but not silent, and what stops it is said in plain words', async () => {
    const bytes = Buffer.from('ALEXANDRIA-'.repeat(20));
    const sha = crypto.createHash('sha256').update(bytes).digest('hex');
    let asked = 0;
    const server = http.createServer(async (req, res) => {
      asked++;
      res.writeHead(200, { 'Content-Length': String(bytes.length) });
      const part = bytes.length / 4;
      for (let i = 0; i < 4; i++) {
        res.write(bytes.subarray(i * part, (i + 1) * part));
        if (req.url.startsWith('/silent')) return;
        if (req.url.startsWith('/cut') && i === 1) { res.destroy(); return; }
        await new Promise((r) => setTimeout(r, 400));
      }
      res.end();
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const take = (kind, base = origin) => downloadAndVerifyUpdate({
      assetUrl: `${base}/${kind}`, assetName: 'Alexandria-Setup-0.2.0-x64.exe', expectedSha256: sha, feedUrl: base, destDir: path.join(tempRoot, `updates-${kind}`), stallMs: 1200,
    });
    try {
      const [slow, silent, cut, nobody] = await Promise.allSettled([take('slow'), take('silent'), take('cut'), take('nobody', 'http://127.0.0.1:9')]);
      assert.equal(slow.status, 'fulfilled', `longer than the wait for a silent one: ${slow.reason}`);
      assert.equal(silent.reason?.message, 'The download stopped. Check your internet connection and try again.');
      assert.equal(cut.reason?.message, silent.reason.message);
      assert.match(nobody.reason?.message, /^The new version could not be reached\. Check your internet connection/);
      for (const kind of ['silent', 'cut', 'nobody']) assert.deepEqual(await fsp.readdir(path.join(tempRoot, `updates-${kind}`)), [], kind);

      const before = asked;
      assert.equal((await take('slow')).sha256, sha);
      assert.equal(asked, before, 'what is there already is not downloaded again');
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

  await runner.check('updates: one version is known to Settings and to the menu, is opened only when asked, and only if it is still the same file', async () => {
    const dir = path.join(tempRoot, 'updates-one');
    const name = (v) => `Alexandria-Setup-${v}-x64.exe`;
    const bytes = Buffer.from('NEW-VERSION');
    const sha = crypto.createHash('sha256').update(bytes).digest('hex');
    let newest = '0.3.0';
    let go = null;
    const server = http.createServer(async (req, res) => {
      const origin = `http://127.0.0.1:${server.address().port}`;
      if (req.url === '/latest.json') {
        if (!newest) { res.writeHead(500); res.end(); return; }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ tag_name: newest, sha256: sha, assets: [{ name: name(newest), browser_download_url: `${origin}/file`, size: bytes.length }] }));
        return;
      }
      res.writeHead(200, { 'Content-Length': String(bytes.length) });
      res.write(bytes.subarray(0, 4));
      await new Promise((r) => { go = r; });
      res.end(bytes.subarray(4));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const opened = [];
    const phases = [];
    const updater = createUpdater({
      version: '0.1.0',
      dir,
      configure: () => ({ env: { ALEXANDRIA_UPDATE_URL: `http://127.0.0.1:${server.address().port}/latest.json` }, platform: 'win32', arch: 'x64', isPortable: false }),
      openPath: async (f) => { opened.push(path.basename(f)); return ''; },
      showItem: () => {},
      onState: (s) => { if (phases.at(-1) !== s.phase) phases.push(s.phase); },
    });
    const started = async () => { for (let i = 0; i < 400 && !go; i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(go, 'the download has begun'); };
    try {
      await fsp.mkdir(dir, { recursive: true });
      await fsp.writeFile(path.join(dir, name('0.2.0')), 'an older one');
      assert.equal(updater.state().phase, 'idle');
      await updater.check();
      assert.deepEqual([updater.state().phase, updater.state().version, updater.state().canTake, updater.state().size], ['available', '0.3.0', true, bytes.length]);

      const unwanted = updater.take();
      await started();
      await updater.stop();
      assert.equal((await unwanted).stopped, true);
      assert.deepEqual([updater.state().phase, updater.state().message], ['available', ''], 'stopped by you is not a fault');
      assert.deepEqual(await fsp.readdir(dir), [name('0.2.0')], 'nothing is left of it');
      go = null;
      phases.length = 2;

      const taking = updater.take();
      await started();
      newest = '';
      assert.equal((await updater.check()).status, 'downloading', 'a check in the middle of it asks nothing');
      assert.deepEqual([updater.state().phase, updater.state().version], ['downloading', '0.3.0']);
      const twice = updater.take();
      go();
      assert.equal((await taking).ok, true);
      assert.equal(await twice, await taking, 'asked twice, downloaded once');
      assert.deepEqual([updater.state().phase, updater.state().version], ['ready', '0.3.0']);
      assert.deepEqual(phases, ['checking', 'available', 'downloading', 'ready']);
      assert.deepEqual(opened, [], 'nothing opens by itself');
      assert.deepEqual(await fsp.readdir(dir), [name('0.3.0')], 'the older installer is gone');

      await updater.check(); // no connection now
      assert.equal(updater.state().phase, 'ready', 'and what you have is still yours to open');
      assert.match(updater.state().message, /Could not check/);
      assert.equal((await updater.open()).ok, true);
      assert.deepEqual(opened, [name('0.3.0')]);

      await fsp.appendFile(path.join(dir, name('0.3.0')), 'x');
      assert.equal((await updater.open()).ok, false);
      assert.equal(opened.length, 1, 'a changed file is not opened');
      assert.deepEqual([updater.state().phase, updater.state().message], ['available', 'The installer is no longer as it was downloaded. Download it again.']);
      go = null;
      const again = updater.take();
      await started();
      go();
      assert.equal((await again).ok, true);
      assert.deepEqual(await fsp.readFile(path.join(dir, name('0.3.0'))), bytes);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

  await runner.check('updates: installers you no longer need are taken away, and nothing else', async () => {
    const dir = path.join(tempRoot, 'updates-tidy');
    await fsp.mkdir(dir);
    const old = ['Alexandria-Setup-0.1.0-x64.exe', 'Alexandria-0.2.0-arm64.dmg', '.Alexandria-Setup-0.2.0-x64.exe.1.1.part'];
    const stay = ['.Alexandria-Setup-0.3.0-x64.exe.2.2.part', 'Alexandria-Portable-0.1.0-x64.exe', 'Alexandria-Setup-0.3.0-x64.exe', 'my notes 0.1.0.exe'];
    for (const f of [...old, ...stay]) await fsp.writeFile(path.join(dir, f), '');
    await fsp.utimes(path.join(dir, old[2]), new Date(0), new Date(0));
    assert.deepEqual((await tidyUpdates(dir, { upTo: '0.2.0' })).sort(), [...old].sort());
    assert.deepEqual((await fsp.readdir(dir)).sort(), [...stay].sort());
    assert.deepEqual(await tidyUpdates(path.join(tempRoot, 'no-such-folder'), { upTo: '0.2.0' }), []);
  });

  if (hasElectronBinary()) {
    await runner.check('updates live: Settings -> About never checks on its own, goes on when you leave, and opens the installer only when asked', async () => {
      const archiveDir = path.join(tempRoot, 'live-upd-arch');
      const udDir = path.join(tempRoot, 'live-upd-ud');
      await ensureArchiveLayout(archiveDir);

      const payload = Buffer.from('LIVE-VERIFIED-UPDATE-INSTALLER-BYTES');
      const sha = crypto.createHash('sha256').update(payload).digest('hex');
      const assetName = process.platform === 'darwin'
        ? `Alexandria-0.9.0-${process.arch === 'arm64' ? 'arm64' : 'x64'}.dmg`
        : 'Alexandria-Setup-0.9.0-x64.exe';

      let feedHits = 0;
      let arrive = null;
      const arrived = new Promise((r) => { arrive = r; });
      const server = http.createServer((req, res) => {
        const origin = `http://127.0.0.1:${server.address().port}`;
        if (req.url === '/latest.json') {
          feedHits++;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            tag_name: 'v0.9.0',
            html_url: 'https://github.com/deusalter/alexandria/releases/tag/v0.9.0',
            assets: [
              { name: assetName, browser_download_url: `${origin}/${assetName}`, size: payload.length },
              { name: 'SHA256SUMS.txt', browser_download_url: `${origin}/SHA256SUMS.txt`, size: 120 },
            ],
          }));
          return;
        }
        if (req.url === '/SHA256SUMS.txt') {
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end(`${sha}  ${assetName}\n`);
          return;
        }
        if (req.url === `/${assetName}`) {
          res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(payload.length) });
          res.write(payload.subarray(0, 9));
          void arrived.then(() => res.end(payload.subarray(9)));
          return;
        }
        res.writeHead(404);
        res.end();
      });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const feedUrl = `http://127.0.0.1:${server.address().port}/latest.json`;

      const env = { ...process.env, ALEXANDRIA_HIDE_WINDOW: '1', ALEXANDRIA_UPDATE_URL: feedUrl };
      delete env.ELECTRON_RUN_AS_NODE;
      delete env.ALEXANDRIA_ARCHIVE;

      let appInst = null;
      try {
        appInst = await electron.launch({
          executablePath: require('electron'),
          args: [MAIN_SCRIPT, '--archive', archiveDir, '--user-data-dir', udDir],
          cwd: APP_DIR,
          env,
          timeout: 60000,
        });
        const page = await appInst.firstWindow({ timeout: 45000 });
        await page.waitForFunction(() => Boolean(window.ALEXANDRIA?.meta?.live), null, { timeout: 45000, polling: 25 });

        // Stub shell.openPath so verifying does not execute the fake installer bytes.
        await appInst.evaluate(({ shell }) => {
          globalThis.__openedUpdatePaths = [];
          shell.openPath = async (p) => {
            globalThis.__openedUpdatePaths.push(p);
            return '';
          };
        });

        await page.evaluate(() => { window.location.hash = '#settings/about'; });
        const checkBtn = page.locator('.set-about .set-what:has([role=status]) .word');
        await checkBtn.waitFor({ state: 'visible', timeout: 25000 });
        assert.equal((await checkBtn.textContent()).trim(), 'Check for a new version');
        assert.equal(feedHits, 0, 'Alexandria must never contact the update feed before the person clicks');

        const says = (label) => page.waitForFunction((t) => document.querySelector('.set-about .set-what:has([role=status]) .word')?.textContent.trim() === t, label, { timeout: 20000, polling: 25 });
        const onButton = () => page.evaluate(() => document.activeElement === document.querySelector('.set-about .set-what:has([role=status]) .word'));

        // By keyboard: Check for a new version -> offers Update to 0.9.0.
        await checkBtn.focus();
        await page.keyboard.press('Enter');
        await page.waitForFunction(
          () => document.querySelector('.set-about .set-what:has([role=status]) .word')?.textContent.trim() === 'Update to 0.9.0',
          null,
          { timeout: 20000, polling: 25 }
        );
        assert.equal(feedHits, 1);
        const expectOpened = async () => { for (let i = 0; i < 400 && !await appInst.evaluate(() => globalThis.__openedUpdatePaths.length); i++) await new Promise((r) => setTimeout(r, 25)); };

        // Update to 0.9.0 -> it downloads; leaving Settings and coming back finds it still coming.
        assert.equal(await onButton(), true, 'the keyboard is still on the button');
        await page.keyboard.press('Enter');
        await says('Downloading 0.9.0…');
        assert.equal(await onButton(), true, 'and while it downloads');
        await page.evaluate(() => { window.location.hash = '#library'; });
        await page.waitForSelector('.set-about', { state: 'detached' });
        await page.evaluate(() => { window.location.hash = '#settings/about'; });
        await says('Downloading 0.9.0…');
        arrive();
        await says('Open installer');
        assert.deepEqual(await appInst.evaluate(() => globalThis.__openedUpdatePaths), [], 'nothing opens by itself');

        await checkBtn.click();
        await expectOpened();
        const opened = await appInst.evaluate(() => globalThis.__openedUpdatePaths);
        assert.equal(opened.length, 1);
        assert.equal(path.basename(opened[0]), assetName);
        assert.deepEqual(await fsp.readFile(opened[0]), payload);

        // The menu knows it is here, and offers to open it instead of downloading it again. The system asks, and is stubbed: as when the page cannot draw them (desktop/ask.mjs); the page's own box has its checks in desktop-questions.
        await appInst.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.webContents.emit('did-navigate'); });
        const asked = await appInst.evaluate(async ({ dialog, Menu }) => {
          const find = (items) => { for (const i of items) { const hit = i.label === 'Check for Updates…' ? i : i.submenu && find(i.submenu.items); if (hit) return hit; } };
          const got = new Promise((done) => { dialog.showMessageBox = async (_, o) => { done(o.buttons); return { response: o.buttons.length - 1 }; }; });
          find(Menu.getApplicationMenu().items).click();
          return got;
        });
        assert.deepEqual(asked, ['Open Installer', 'Show in Folder', 'Later']);
      } finally {
        if (appInst) await appInst.close().catch(() => {});
        server.close();
      }
    });
  } else {
    console.log('SKIP updates live: needs Electron and a screen (windows-desktop.yml runs it)');
  }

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

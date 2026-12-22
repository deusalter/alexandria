import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createRunner } from './ui-harness.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(APP_DIR, '..');
const require = createRequire(import.meta.url);

const runner = createRunner();

await runner.check('packaging: package.json defines desktop entry and build scripts', async () => {
  const pkg = JSON.parse(await fsp.readFile(path.join(APP_DIR, 'package.json'), 'utf8'));
  assert.equal(pkg.main, 'desktop/main.mjs');
  assert.ok(pkg.scripts['dist:win'], 'dist:win script required');
  assert.ok(pkg.scripts['dist:mac'], 'dist:mac script required');
  assert.ok(pkg.scripts['dist:dir'], 'dist:dir script required');
  assert.ok(pkg.devDependencies['electron-builder'], 'electron-builder devDependency required');
});

await runner.check('packaging: electron-builder.yml configures per-user Windows NSIS, portable, macOS DMGs, icons, and size trims', async () => {
  const yml = await fsp.readFile(path.join(APP_DIR, 'electron-builder.yml'), 'utf8');
  assert.match(yml, /asar:\s*true/);
  assert.match(yml, /compression:\s*maximum/);
  assert.match(yml, /afterPack:\s*desktop\/after-pack\.cjs/);
  assert.match(yml, /perMachine:\s*false/);
  assert.match(yml, /allowElevation:\s*false/);
  assert.match(yml, /allowToChangeInstallationDirectory:\s*true/);
  assert.match(yml, /deleteAppDataOnUninstall:\s*false/);
  assert.match(yml, /target:\s*nsis/);
  assert.match(yml, /target:\s*portable/);
  assert.match(yml, /target:\s*dmg/);
  assert.match(yml, /-\s*arm64/);
  assert.match(yml, /-\s*x64/);
  assert.match(yml, /desktop\/icons\/app\.ico/);
  assert.match(yml, /desktop\/icons\/app\.icns/);
  assert.match(yml, /desktop\/icons\/book\.ico/);
  assert.match(yml, /desktop\/icons\/book\.icns/);
  assert.match(yml, /from:\s*starter-library/);
  assert.match(yml, /node_modules\/pdfjs-dist\/build\/pdf\.min\.mjs/);
  assert.match(yml, /node_modules\/pdfjs-dist\/build\/pdf\.worker\.min\.mjs/);
  assert.ok(!/!node_modules\/pdfjs-dist\/wasm\//.test(yml), 'Must keep pdfjs-dist/wasm for the PDF page viewer');
  assert.match(yml, /!tests\/\*\*/);
  assert.match(yml, /!dev-archive\/\*\*/);
});

await runner.check('packaging: NSIS installer.nsh protects user files, refuses archive folders, and supports /NOASSOC', async () => {
  const nsh = await fsp.readFile(path.join(APP_DIR, 'desktop', 'installer.nsh'), 'utf8');
  assert.match(nsh, /\/NOASSOC/);
  assert.match(nsh, /HKCU/);
  assert.ok(!/HKLM/i.test(nsh), 'Per-user installer must never write HKLM');
  assert.match(nsh, /OpenWithProgids/);
  assert.match(nsh, /customUnInstall/);
  assert.match(nsh, /customRemoveFiles/);
  assert.ok(!/RMDir\s+\/r\s+"?\$INSTDIR"?\s*$/im.test(nsh), 'Must never run recursive RMDir /r on $INSTDIR');
  assert.match(nsh, /CheckSafeTargetDir/);
  assert.match(nsh, /\.onVerifyInstDir/);
  assert.match(nsh, /alexandria-updater/);
  assert.match(nsh, /electron_wer\.dll/);
  assert.match(nsh, /book\.ico/);

  // When Electron's dist directory is present (e.g. Windows CI / local dev), verify customRemoveFiles
  // covers every top-level runtime file so uninstalling never leaves a file behind that blocks reinstall.
  const electronDist = path.join(APP_DIR, 'node_modules', 'electron', 'dist');
  if (process.platform === 'win32' && fs.existsSync(electronDist)) {
    const entries = await fsp.readdir(electronDist, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        assert.ok(
          nsh.includes(`$INSTDIR\\${entry.name}`),
          `customRemoveFiles in installer.nsh must handle Electron directory "${entry.name}"`
        );
      } else {
        const expectedName = entry.name.toLowerCase() === 'electron.exe' ? 'Alexandria.exe' : entry.name;
        assert.ok(
          nsh.includes(`$INSTDIR\\${expectedName}`),
          `customRemoveFiles in installer.nsh must delete Electron runtime file "${expectedName}"`
        );
      }
    }
  }
});

await runner.check('packaging: after-pack.cjs strips unused Chromium locale packs while keeping en-US and en-GB', async () => {
  const afterPack = require(path.join(APP_DIR, 'desktop', 'after-pack.cjs')).default;
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'alex-afterpack-'));
  try {
    const locales = path.join(tmp, 'locales');
    await fsp.mkdir(locales, { recursive: true });
    for (const f of ['en-US.pak', 'en-GB.pak', 'fr.pak', 'de.pak', 'ja.pak']) {
      await fsp.writeFile(path.join(locales, f), 'stub-pak');
    }
    await afterPack({ appOutDir: tmp });
    const left = (await fsp.readdir(locales)).sort();
    assert.deepEqual(left, ['en-GB.pak', 'en-US.pak']);
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

await runner.check('packaging: release workflow triggers only on version tags or manual dispatch (never PR/push to master)', async () => {
  const ghDir = path.join(REPO_ROOT, '.github');
  if (!fs.existsSync(ghDir)) {
    // CI uses a sparse checkout of app/ and .githooks/ only; full checkouts always verify .github/workflows/release.yml.
    return;
  }
  const wf = await fsp.readFile(path.join(ghDir, 'workflows', 'release.yml'), 'utf8');
  assert.match(wf, /workflow_dispatch:/);
  assert.match(wf, /tags:\s*\r?\n\s*-\s*['"]v\*\.\*\.\*['"]/);
  assert.ok(!/pull_request:/m.test(wf), 'Release workflow must not run on pull requests');
  assert.ok(!/branches:\s*\[?\s*master/m.test(wf), 'Release workflow must not run on pushes to master');
  assert.match(wf, /windows-latest/);
  assert.match(wf, /macos-latest/);
  assert.match(wf, /dist:win/);
  assert.match(wf, /dist:mac/);
  assert.ok(!/^\s*CSC_LINK:\s*\$\{\{\s*secrets\./m.test(wf), 'Must not unconditionally export empty CSC_LINK from unset secrets');
  assert.match(wf, /CSC_IDENTITY_AUTO_DISCOVERY=false/);
});

await runner.check('packaging: RELEASE.md covers unsigned warnings, signing secrets, and enabling updates', async () => {
  const doc = await fsp.readFile(path.join(APP_DIR, 'docs', 'RELEASE.md'), 'utf8');
  assert.match(doc, /SmartScreen/i);
  assert.match(doc, /Gatekeeper/i);
  assert.match(doc, /WIN_CSC_LINK/);
  assert.match(doc, /MAC_CSC_LINK/);
  assert.match(doc, /APPLE_ID/);
  assert.match(doc, /Check for Updates/i);
  assert.match(doc, /update-config\.json/);
  assert.ok(!/C:\\Users\\[^\\]+/i.test(doc), 'RELEASE.md must never contain a personal home-folder path');
});

const failed = runner.finish();
process.exit(failed ? 1 : 0);

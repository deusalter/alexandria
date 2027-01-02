import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { resolveStarterLibraryPath } from '../server/starters.mjs';
import { buildApplicationMenuTemplate } from '../desktop/menu.mjs';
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

await runner.check('packaging: an update ends the agents\' helpers without a question, keeps them down while copying, verifies exe version, and lets them come back afterwards', async () => {
  const nsh = await fsp.readFile(path.join(APP_DIR, 'desktop', 'installer.nsh'), 'utf8');
  const guardPs1 = await fsp.readFile(path.join(APP_DIR, 'desktop', 'guard-helpers.ps1'), 'utf8');
  const own = /!macro customCheckAppRunning([\s\S]*?)!macroend/.exec(nsh)?.[1] || '';
  assert.match(own, /stopHelpersInInstDir[\s\S]*startHelperGuard[\s\S]*!insertmacro _CHECK_APP_RUNNING/, 'the helper guard stops existing helpers and starts watching before the usual question about a window');
  assert.match(own, /\$\{If\} \$0 == 2/, 'only skips _CHECK_APP_RUNNING when -HasWindow explicitly confirms no open GUI window');
  assert.ok(!/Delete "\$INSTDIR\\Alexandria\.exe\.old"\s*\r?\n\s*Delete "\$INSTDIR\\resources\\app\.asar\.old"/.test(own), 'keeps parked .old files intact until customInstall verifies the new version');
  assert.match(guardPs1, /Stop-Process/);
  assert.match(guardPs1, /exit 2/, '-HasWindow uses distinct exit code 2 for confirmed no-window');
  const pattern = /CommandLine -match '([^']+)'/.exec(guardPs1)[1];
  assert.match('"C:\\x\\Alexandria.exe" "C:\\x\\resources\\app.asar\\server\\mcp\\server.mjs" --external', new RegExp(pattern));
  assert.ok(!new RegExp(pattern).test('"C:\\x\\Alexandria.exe" --archive C:\\a'), 'never the app with its window');
  const verifyMacro = /!macro verifyInstalledExe([\s\S]*?)!macroend/.exec(nsh)?.[1] || '';
  assert.match(verifyMacro, /GetDllVersion "\$EXEPATH"/);
  assert.match(verifyMacro, /GetDllVersion "\$INSTDIR\\Alexandria\.exe"/);
  assert.match(verifyMacro, /CopyFiles \/SILENT "\$PLUGINSDIR\\7z-out\\\*" "\$INSTDIR"/);
  assert.match(verifyMacro, /CopyFiles \/SILENT "\$PLUGINSDIR\\7z-out\\Alexandria\.exe" "\$INSTDIR\\Alexandria\.exe"/);
  assert.ok(!/\bQuit\b/.test(verifyMacro), 'verifyInstalledExe must not Quit before the uninstaller, Installed Apps entry, and Start menu shortcuts are written');
  assert.ok(!/\$\{OrIfNot\} \$\{FileExists\} "\$PLUGINSDIR\\7z-out\\Alexandria\.exe"/.test(verifyMacro), 'must not fail when an unrelated held file triggered fallback extraction and Alexandria.exe already matches');
  assert.match(nsh, /!macro customFiles_x64[\s\S]*!insertmacro verifyInstalledExe/);
  const customInstallMacro = /!macro customInstall([\s\S]*?)!macroend/.exec(nsh)?.[1] || '';
  assert.match(customInstallMacro, /!insertmacro stopHelperGuard/);
  assert.match(customInstallMacro, /DisplayVersion.*\$R2\.\$R3\.\$R4/, 'records the actual on-disk exe version if Alexandria.exe could not be updated');
  assert.match(customInstallMacro, /SetErrorLevel 1[\s\S]*Quit/);

  const { isUpdatingProgram, replacedProgram } = await import('../server/mcp/replaced.mjs');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'alx-replaced-'));
  const resources = path.join(root, 'resources');
  await fsp.mkdir(resources, { recursive: true });
  const program = path.join(resources, 'app.asar'), entry = path.join(program, 'server', 'mcp', 'server.mjs');
  const marker = path.join(root, '.alexandria-updating');
  await fsp.writeFile(program, 'old');
  const replaced = replacedProgram(entry);
  assert.equal(replaced(), false);
  assert.equal(isUpdatingProgram(entry), false, 'no marker: helper runs normally');
  await fsp.writeFile(marker, String(process.pid));
  assert.equal(isUpdatingProgram(entry), true, 'live setup pid in fresh marker: helper exits quietly');
  assert.equal(isUpdatingProgram(entry, { isAlive: () => false }), false, 'dead setup pid in stale marker: helper runs normally');
  assert.equal(isUpdatingProgram(entry, { now: () => Date.now() + 20 * 60 * 1000 }), false, 'old marker (>15 min) with reused live pid: helper runs normally');
  await fsp.rm(marker);
  assert.equal(isUpdatingProgram(entry), false, 'marker removed after setup: helper comes back');
  assert.equal(isUpdatingProgram(path.join(APP_DIR, 'server', 'mcp', 'server.mjs')), false, 'from the source nothing is blocked');
  await fsp.rm(program);
  assert.equal(replaced(), false, 'half way through an update');
  await fsp.writeFile(program, 'the new program');
  assert.equal(replaced(), true);
  assert.equal(replacedProgram(path.join(APP_DIR, 'server', 'mcp', 'server.mjs'))(), false, 'from the source nothing is watched');
  await fsp.rm(root, { recursive: true, force: true });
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

await runner.check('packaging: one version everywhere, from package.json to what About and agents are told', async () => {
  const pkg = JSON.parse(await fsp.readFile(path.join(APP_DIR, 'package.json'), 'utf8'));
  const lock = JSON.parse(await fsp.readFile(path.join(APP_DIR, 'package-lock.json'), 'utf8'));
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  const { VERSION } = await import('../server/version.mjs');
  assert.equal(VERSION, pkg.version);
  for (const rel of ['server/corpus.mjs', 'server/mcp/server.mjs', 'ui/js/places/settings.js']) {
    const src = await fsp.readFile(path.join(APP_DIR, rel), 'utf8');
    assert.ok(!/['"]\d+\.\d+\.\d+['"]/.test(src), `${rel} must not write a version by hand`);
  }
});

await runner.check('packaging: the third-party notices name every program, vendored folder, font and book that ships', async () => {
  const { buildLicences, parts, programs, vendored, starterBooks } = await import('../scripts/licences.mjs');
  const list = parts();
  const text = buildLicences(list);
  const pkg = JSON.parse(await fsp.readFile(path.join(APP_DIR, 'package.json'), 'utf8'));
  for (const name of Object.keys(pkg.dependencies)) assert.ok(list.some((p) => p.name === name), `${name} missing`);
  for (const p of programs()) assert.ok(text.includes(p.name) && p.text.length > 200, `${p.name}: no notice`);
  for (const v of vendored()) assert.ok(text.includes(v.text), `ui/vendor/${v.name} missing`);
  const folders = (await fsp.readdir(path.join(APP_DIR, 'ui', 'fonts'), { withFileTypes: true })).filter((e) => e.isDirectory());
  const faces = list.filter((p) => p.group === 'font');
  assert.equal(faces.length, folders.length);
  for (const f of faces) assert.ok(/copyright|©/i.test(f.notice) && text.includes(`\n${f.name} (${f.licence})`), `font ${f.name} has no notice`);
  assert.equal(starterBooks().length, 10);
  assert.match(text, /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(text, /Apache License\s+Version 2\.0/);

  const yml = await fsp.readFile(path.join(APP_DIR, 'electron-builder.yml'), 'utf8');
  assert.match(yml, /^beforePack:\s*desktop\/before-pack\.cjs/m);
  assert.match(yml, /to:\s*THIRD-PARTY-LICENSES\.txt/);
  const nsh = await fsp.readFile(path.join(APP_DIR, 'desktop', 'installer.nsh'), 'utf8');
  assert.match(nsh, /resources\\THIRD-PARTY-LICENSES\.txt/);
});

await runner.check('packaging: the dictionaries are listed from their own licence file, once it ships', async () => {
  const { dictionaries } = await import('../scripts/licences.mjs');
  const list = dictionaries([
    '# The built-in dictionary', '', 'Packed by a script.', '',
    '## Open English WordNet 2025+', '', 'By the team, <https://en-word.net/>. [CC BY](https://creativecommons.org/licenses/by/4.0/), with the WordNet licence below.', '', '```', 'WordNet 3.1 Copyright 2011 by Princeton University.', '```', '',
    '## Webster’s Unabridged Dictionary, 1913', '', 'Public domain.', '',
    '## Whitaker’s Words', '', 'Permission is hereby freely given for any and all use of program', 'and data.', '',
  ].join('\n'));
  assert.deepEqual(list.map((p) => `${p.name}, ${p.licence}`), ['Open English WordNet 2025+, CC BY 4.0 and the WordNet licence', 'Webster’s Unabridged Dictionary, 1913, public domain', 'Whitaker’s Words, free for any use']);
  assert.match(list[0].notice, /https:\/\/en-word\.net\/\./);
  assert.match(list[0].notice, /CC BY \(https:\/\/creativecommons/);
  assert.match(list[0].notice, /Princeton University/);
  assert.ok(!list[0].notice.includes('`'));
});

await runner.check('packaging: what a package says of other people’s code inside it is carried, and its own code is not', async () => {
  const { programs, parts } = await import('../scripts/licences.mjs');
  const flat = (s) => s.replace(/\s+/g, ' ').trim();
  const lock = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package-lock.json'), 'utf8')).packages;
  const all = flat(programs().map((p) => p.text).join('\n'));
  let found = 0;
  for (const [key, entry] of Object.entries(lock)) {
    if (!key || entry.dev || entry.os || entry.cpu) continue;
    const file = path.join(APP_DIR, key, 'THIRD_PARTY_NOTICES');
    if (!fs.existsSync(file)) continue;
    found++;
    assert.ok(all.includes(flat(fs.readFileSync(file, 'utf8'))), `${key}: its third-party notices are left out`);
  }
  assert.ok(found > 0, 'Mermaid ships such a file');
  assert.doesNotMatch(all, /export function /, 'a script was taken for a notice');
  const rows = parts().filter((p) => /mermaid/i.test(p.name));
  assert.deepEqual(rows.map((p) => p.name), ['mermaid'], 'Mermaid is one row');
  assert.match(rows[0].notice, /Mike Bostock/);
  assert.match(rows[0].notice, /@braintree\/sanitize-url/);
});

await runner.check('packaging: a notice is set as prose without running separate things together', async () => {
  const { paragraphs } = await import('../ui/js/places/notice.js');
  const { families } = await import('../scripts/licences.mjs');
  // A sentence wrapped before a word that looks like the start of a line of its own.
  assert.deepEqual(paragraphs('The fonts may not be sold without the written permission of the corresponding\nCopyright Holder.'), ['The fonts may not be sold without the written permission of the corresponding Copyright Holder.']);
  assert.deepEqual(paragraphs('%%Redistribution and use in source and binary forms, with or\n%%without modification, are permitted.'), ['Redistribution and use in source and binary forms, with or without modification, are permitted.']);
  assert.deepEqual(paragraphs('// Redistributions must reproduce the above\n// copyright notice and this list.'), ['Redistributions must reproduce the above copyright notice and this list.']);
  assert.deepEqual(paragraphs('/*\n * A fast noise.\n *\n * Copyright (c) 2024 Somebody\n */'), ['A fast noise.', 'Copyright (c) 2024 Somebody']);
  assert.deepEqual(paragraphs('Copyright (c) Electron contributors\nCopyright (c) 2013-2020 GitHub Inc.\n====\n'), ['Copyright (c) Electron contributors\nCopyright (c) 2013-2020 GitHub Inc.']);
  assert.equal(paragraphs('* Redistributions of source code must retain the above notice, this\n  list of conditions.\n* Redistributions in binary form must reproduce it.')[0].split('\n').length, 2);
  // Packages that are one thing under many names take one row.
  const one = families([{ name: '@m/core', version: '1.0.0', licence: 'MIT', text: 'T' }, { name: 'm', version: '1.0.0', licence: 'MIT', text: 'T' }, { name: 'n', version: '2.0.0', licence: 'MIT', text: 'T' }]);
  assert.deepEqual(one.map((p) => p.name), ['m', 'n']);
  assert.match(one[0].notice, /^Also @m\/core\./);
});

await runner.check('packaging: after-pack.cjs strips unused Chromium locale packs while keeping en-US and en-GB', async () => {
  const { trimLocales } = require(path.join(APP_DIR, 'desktop', 'after-pack.cjs'));
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'alex-afterpack-'));
  try {
    const locales = path.join(tmp, 'locales');
    await fsp.mkdir(locales, { recursive: true });
    for (const f of ['en-US.pak', 'en-GB.pak', 'fr.pak', 'de.pak', 'ja.pak']) {
      await fsp.writeFile(path.join(locales, f), 'stub-pak');
    }
    trimLocales({ appOutDir: tmp });
    const left = (await fsp.readdir(locales)).sort();
    assert.deepEqual(left, ['en-GB.pak', 'en-US.pak']);
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

await runner.check('packaging: a package without the right word vectors and the right sentence model is not made', async () => {
  const { default: afterPack, hasSentenceModel, hasWordVectors } = require(path.join(APP_DIR, 'desktop', 'after-pack.cjs'));
  const { packStaticVectorTable, parseStaticVectorTable } = await import('../server/vectors.mjs');
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'alex-afterpack-'));
  const table = packStaticVectorTable({ meta: { id: 'potion-base-8M' }, vocab: ['a', 'b'], vectorsF32: new Float32Array([1, 0, 0, 1]), rows: 2, dim: 2 });
  const win = { appOutDir: tmp, electronPlatformName: 'win32' };
  const mac = { appOutDir: tmp, electronPlatformName: 'darwin', packager: { appInfo: { productFilename: 'Alexandria' } } };
  try {
    for (const [context, resources] of [[win, 'resources'], [mac, 'Alexandria.app/Contents/Resources']]) {
      const file = path.join(tmp, resources, 'models', 'potion-base-8M.alxvec');
      await assert.rejects(afterPack(context), /prepare:vectors/, 'missing');
      await fsp.mkdir(path.dirname(file), { recursive: true });
      await fsp.writeFile(file, 'half a file');
      await assert.rejects(afterPack(context), /prepare:vectors/, 'broken');
      await fsp.writeFile(file, table);
      await assert.rejects(afterPack(context), /prepare:vectors/, 'not the ones we ship');
      await hasWordVectors(context, parseStaticVectorTable(table).sha256);
      const model = path.join(path.dirname(file), 'all-MiniLM-L6-v2.alxsen');
      await assert.rejects(hasSentenceModel(context), /sentence model.*prepare:vectors/, 'no sentence model');
      await fsp.writeFile(model, 'half a file');
      await assert.rejects(hasSentenceModel(context), /sentence model.*prepare:vectors/, 'not the sentence model we ship');
      await hasSentenceModel(context, crypto.createHash('sha256').update('half a file').digest('hex'));
    }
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

await runner.check('packaging: a tag whose release exists already builds nothing', async () => {
  const dir = path.join(REPO_ROOT, '.github', 'workflows');
  if (!fs.existsSync(dir)) return;
  for (const [file, builds] of [['release.yml', ['windows', 'macos']], ['macos-desktop.yml', ['macos-dmg']]]) {
    const wf = (await fsp.readFile(path.join(dir, file), 'utf8')).replace(/\r\n/g, '\n');
    assert.match(wf, /gh release view "\$GITHUB_REF_NAME"/, `${file} asks whether the release exists`);
    for (const job of builds) assert.match(wf, new RegExp(`\n  ${job}:\n    needs: gate\n    if: needs\\.gate\\.outputs\\.build == 'true'`), `${file}: ${job} waits for that answer`);
  }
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
  assert.match(doc, /Privacy & Security/i);
  assert.match(doc, /Open Anyway/i);
  assert.match(doc, /xattr -cr/);
  assert.ok(!/C:\\Users\\[^\\]+/i.test(doc), 'RELEASE.md must never contain a personal home-folder path');
});

await runner.check('packaging: macOS menu conventions and macos-desktop.yml workflow triggers', async () => {
  const macMenu = buildApplicationMenuTemplate({ platform: 'darwin', isPackaged: true });
  assert.equal(macMenu[0].label, 'Alexandria');
  assert.ok(macMenu[0].submenu.some((i) => i.label === 'Settings…' && i.accelerator === 'CmdOrCtrl+,'));
  const fileMenu = macMenu.find((m) => m.label === 'File');
  assert.ok(fileMenu.submenu.some((i) => i.label === 'Reveal Archive in Finder'));
  const goMenu = macMenu.find((m) => m.label === 'Go');
  assert.ok(goMenu.submenu.some((i) => i.label === 'Back' && i.accelerator === 'Cmd+['));
  const viewMenu = macMenu.find((m) => m.label === 'View');
  assert.ok(viewMenu.submenu.some((i) => i.accelerator === 'Ctrl+Command+F'));

  const ghDir = path.join(REPO_ROOT, '.github');
  if (!fs.existsSync(ghDir)) return;
  const macWf = await fsp.readFile(path.join(ghDir, 'workflows', 'macos-desktop.yml'), 'utf8');
  assert.match(macWf, /workflow_dispatch:/);
  assert.match(macWf, /release\/\*\*/);
  assert.ok(!/pull_request:/m.test(macWf), 'macOS workflow must not run on every pull request');
  assert.match(macWf, /macos-latest/);
  assert.match(macWf, /macos-dmg-proof\.mjs/);
  assert.match(macWf, /macos-screenshots/);

  const mainSrc = await fsp.readFile(path.join(APP_DIR, 'desktop', 'main.mjs'), 'utf8');
  assert.ok(mainSrc.includes('html.desktop-mac #finder .fi-field'), 'macOS CSS must clear traffic lights for Search .fi-field');
  assert.ok(mainSrc.includes('html.desktop-mac body.graph-wide #head'), 'macOS CSS must disable #head drag region in whole-window graph');

  const welcomeCss = await fsp.readFile(path.join(APP_DIR, 'desktop', 'welcome', 'welcome.css'), 'utf8');
  const welcomePreload = await fsp.readFile(path.join(APP_DIR, 'desktop', 'welcome-preload.cjs'), 'utf8');
  assert.ok(welcomeCss.includes('html.desktop-mac .drag-strip') && welcomeCss.includes('-webkit-app-region: drag'), 'macOS setup window CSS must define a draggable top strip');
  assert.ok(welcomePreload.includes('desktop-mac'), 'macOS setup preload must mark html.desktop-mac');

  const besideSrc = await fsp.readFile(path.join(APP_DIR, 'ui', 'studio', 'beside.js'), 'utf8');
  const agentsSrc = (await Promise.all(['agents-see.js', 'agents-own.js'].map((f) => fsp.readFile(path.join(APP_DIR, 'ui', 'js', 'places', f), 'utf8')))).join('\n');
  assert.ok(/key(Label|ed)\('Alt B'/.test(besideSrc), 'Studio beside close tooltip must format Alt B via keyLabel or keyed');
  assert.ok(!/Press (Ctrl|Alt)/.test(agentsSrc), 'Settings, Agents must name a key via keyLabel');
  for (const file of ['suggesting.js', 'quoting.js']) {
    const src = await fsp.readFile(path.join(APP_DIR, 'ui', 'desk', file), 'utf8');
    assert.ok(!/(?<!(keyLabel|keyed)\()'Alt |\(Alt /.test(src), `Desk ${file} must write Alt keys via keyLabel`);
  }
});

await runner.check('packaging: starters.mjs resolves starter-library in packaged resources/ when excluded from app.asar', async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'alex-starters-path-'));
  try {
    const fakeResources = path.join(tmp, 'resources');
    const packagedStarter = path.join(fakeResources, 'starter-library');
    await fsp.mkdir(packagedStarter, { recursive: true });
    await fsp.writeFile(path.join(packagedStarter, 'library.json'), '{}', 'utf8');

    // Packaged layout: app.asar has NO starter-library/, resources/starter-library/ exists.
    const missingAsarDir = path.join(tmp, 'resources', 'app.asar', 'starter-library');
    const resolved = resolveStarterLibraryPath({
      envDir: '',
      resourcesPath: fakeResources,
      devDir: missingAsarDir,
    });
    assert.equal(resolved, packagedStarter);

    // Development fallback when resourcesPath has no starter-library.
    const devFallback = resolveStarterLibraryPath({
      envDir: '',
      resourcesPath: path.join(tmp, 'no-resources'),
      devDir: path.join(APP_DIR, 'starter-library'),
    });
    assert.equal(devFallback, path.join(APP_DIR, 'starter-library'));
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

function hasElectronAndAsar() {
  if (process.env.ELECTRON_SKIP_BINARY_DOWNLOAD === '1') return false;
  if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return false;
  try {
    const binPath = require('electron');
    require.resolve('@electron/asar');
    return typeof binPath === 'string' && fs.existsSync(binPath);
  } catch {
    return false;
  }
}

async function collectRuntimePackages(appDir) {
  const pkg = JSON.parse(await fsp.readFile(path.join(appDir, 'package.json'), 'utf8'));
  const queue = Object.keys(pkg.dependencies || {});
  const seen = new Set();
  while (queue.length) {
    const name = queue.shift();
    if (!name || seen.has(name)) continue;
    const modDir = path.join(appDir, 'node_modules', ...name.split('/'));
    if (!fs.existsSync(modDir)) continue;
    seen.add(name);
    const modPkgPath = path.join(modDir, 'package.json');
    if (fs.existsSync(modPkgPath)) {
      const modPkg = JSON.parse(await fsp.readFile(modPkgPath, 'utf8'));
      for (const dep of Object.keys(modPkg.dependencies || {})) {
        if (!seen.has(dep)) queue.push(dep);
      }
      for (const dep of Object.keys(modPkg.optionalDependencies || {})) {
        if (!seen.has(dep)) queue.push(dep);
      }
    }
  }
  return [...seen];
}

async function buildTempPackagedApp(stageRoot) {
  const { createPackage } = require('@electron/asar');
  const electronDist = path.dirname(require('electron'));
  const appOut = path.join(stageRoot, 'app-out');
  const resourcesDir = path.join(appOut, 'resources');
  const asarSrc = path.join(stageRoot, 'asar-src');

  await fsp.mkdir(resourcesDir, { recursive: true });
  await fsp.mkdir(asarSrc, { recursive: true });

  // Copy Electron runtime files (keep only en-US locale for speed and parity with after-pack.cjs).
  const distEntries = await fsp.readdir(electronDist, { withFileTypes: true });
  for (const entry of distEntries) {
    if (entry.name === 'resources') continue;
    if (entry.name === 'locales') {
      await fsp.mkdir(path.join(appOut, 'locales'), { recursive: true });
      const enUs = path.join(electronDist, 'locales', 'en-US.pak');
      if (fs.existsSync(enUs)) {
        await fsp.copyFile(enUs, path.join(appOut, 'locales', 'en-US.pak'));
      }
      continue;
    }
    await fsp.cp(path.join(electronDist, entry.name), path.join(appOut, entry.name), { recursive: true });
  }

  // Place starter-library in resources/ (outside app.asar), matching electron-builder extraResources.
  await fsp.cp(path.join(APP_DIR, 'starter-library'), path.join(resourcesDir, 'starter-library'), { recursive: true });

  // Stage app.asar contents without starter-library/ or devDependencies.
  await fsp.copyFile(path.join(APP_DIR, 'package.json'), path.join(asarSrc, 'package.json'));
  for (const dir of ['desktop', 'server', 'guide', 'ui']) {
    await fsp.cp(path.join(APP_DIR, dir), path.join(asarSrc, dir), { recursive: true });
  }
  const runtimePkgs = await collectRuntimePackages(APP_DIR);
  for (const name of runtimePkgs) {
    const srcMod = path.join(APP_DIR, 'node_modules', ...name.split('/'));
    const dstMod = path.join(asarSrc, 'node_modules', ...name.split('/'));
    await fsp.mkdir(path.dirname(dstMod), { recursive: true });
    await fsp.cp(srcMod, dstMod, { recursive: true });
  }

  await createPackage(asarSrc, path.join(resourcesDir, 'app.asar'));
  await fsp.rm(asarSrc, { recursive: true, force: true });

  const exeName = process.platform === 'win32' ? 'electron.exe' : path.basename(require('electron'));
  return { appOut, exePath: path.join(appOut, exeName), resourcesDir };
}

if (hasElectronAndAsar() && process.platform === 'win32') {
  await runner.check('packaging live: app.asar + resources/starter-library first start opens a classic from the shelf', async () => {
    const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'alex-pkg-live-'));
    let appInst = null;
    try {
      const { exePath, appOut } = await buildTempPackagedApp(tmpRoot);
      const udDir = path.join(tmpRoot, 'ud');
      const archiveDir = path.join(tmpRoot, 'empty-archive');
      const env = { ...process.env, ALEXANDRIA_HIDE_WINDOW: '1' };
      delete env.ELECTRON_RUN_AS_NODE;
      delete env.ALEXANDRIA_ARCHIVE;
      delete env.ALEXANDRIA_STARTER_LIBRARY;

      appInst = await electron.launch({
        executablePath: exePath,
        args: ['--user-data-dir', udDir],
        cwd: appOut,
        env,
        timeout: 60000,
      });

      const setupPage = await appInst.firstWindow({ timeout: 45000 });
      await setupPage.locator('#path-input').waitFor({ state: 'visible', timeout: 30000 });
      await setupPage.waitForFunction(
        () => Boolean(document.getElementById('path-input')?.value.trim()),
        null,
        { timeout: 20000 }
      );
      await setupPage.fill('#path-input', archiveDir);
      await setupPage.waitForFunction(
        () => {
          const btn = document.getElementById('open-btn');
          const status = document.getElementById('folder-status');
          return Boolean(btn && !btn.disabled && status && /new archive folder/i.test(status.textContent || ''));
        },
        null,
        { timeout: 20000 }
      );

      const mainWinPromise = appInst.waitForEvent('window', { timeout: 60000 });
      await setupPage.click('#open-btn');
      const mainPage = await mainWinPromise;

      const failedHttp = [];
      const pageErrors = [];
      mainPage.on('response', (res) => {
        if (res.status() >= 400) failedHttp.push(`${res.status()} ${res.url()}`);
      });
      mainPage.on('pageerror', (err) => pageErrors.push(err.message));

      await mainPage.waitForFunction(
        () => Boolean(window.ALEXANDRIA && window.ALEXANDRIA.meta && window.ALEXANDRIA.meta.live),
        null,
        { timeout: 45000, polling: 25 }
      );

      // Packaged brand-new archive opens The Pharos first; Station 1 loads the classic's own words from resources/starter-library/.
      await mainPage.locator('.page.pharos .ph-canvas').waitFor({ state: 'visible', timeout: 25000 });
      await mainPage.keyboard.press('ArrowRight');
      await mainPage.locator('.ph-s1 .ph-spread .ph-sent').first().waitFor({ state: 'visible', timeout: 20000 });
      const spreadText = await mainPage.locator('.ph-s1 .ph-spread').innerText();
      assert.match(spreadText, /Call me Ishmael/i, 'Station 1 should show Moby-Dick from resources/starter-library');
      assert.ok(spreadText.trim().length > 200, 'Station 1 should render the opening passage');

      // Press Skip welcome -> goes to the Library, persists pharos.skipped, and a second start of the still-empty archive opens the Library directly.
      await mainPage.locator('.page.pharos .ph-leave').click();
      await mainPage.locator('.lib-act').waitFor({ state: 'visible', timeout: 25000 });
      await mainPage.evaluate(() => window.AX?.store?.settled?.());
      await appInst.close();
      appInst = null;

      appInst = await electron.launch({ executablePath: exePath, args: ['--user-data-dir', udDir], cwd: appOut, env, timeout: 60000 });
      const secondPage = await appInst.firstWindow({ timeout: 45000 });
      secondPage.on('response', (res) => { if (res.status() >= 400) failedHttp.push(`${res.status()} ${res.url()}`); });
      secondPage.on('pageerror', (err) => pageErrors.push(err.message));
      await secondPage.waitForFunction(() => Boolean(window.ALEXANDRIA?.meta?.live), null, { timeout: 45000, polling: 25 });

      const actBtn = secondPage.locator('.lib-act');
      await actBtn.waitFor({ state: 'visible', timeout: 25000 });
      assert.equal(await secondPage.locator('.page.pharos').count(), 0, 'Second start after Skip must not reopen The Pharos');
      await secondPage.keyboard.press('ArrowRight'); // the guide stands before the ten
      await secondPage.waitForFunction(() => /^Add /.test(document.querySelector('.lib-act')?.ariaLabel || ''), null, { timeout: 10000 });
      assert.equal((await actBtn.textContent()).trim(), 'Add');
      await actBtn.click();

      // Wait until the chosen classic is added and the button changes to Read.
      await secondPage.waitForFunction(() => { const b = document.querySelector('.lib-act'); return b && b.textContent.trim() === 'Read' && window.ALEXANDRIA?.works?.length >= 1; }, null, { timeout: 45000, polling: 50 });

      // Click Read and confirm the book opens in the Reader with real text.
      await actBtn.click();
      await secondPage.waitForFunction(() => document.documentElement.getAttribute('data-surface') === 'reader' && (document.getElementById('main')?.innerText.trim().length || 0) > 100, null, { timeout: 30000, polling: 50 });

      // The guide lies inside app.asar: F1 puts it on the shelf and opens it, with its pictures.
      await secondPage.keyboard.press('F1');
      await secondPage.waitForFunction(() => /^#reader\/t-the-guide-/.test(location.hash) && document.querySelectorAll('.page.reader .blk').length > 2, null, { timeout: 30000, polling: 50 });
      await secondPage.evaluate(() => { location.hash = '#reader/t-the-guide-1'; });
      await secondPage.waitForFunction(() => [...document.querySelectorAll('.page.reader .plate img')].some((i) => i.complete && i.naturalWidth > 100), null, { timeout: 30000, polling: 50 });

      assert.deepEqual(failedHttp, [], `Unexpected HTTP errors in packaged app: ${failedHttp.join(', ')}`);
      assert.deepEqual(pageErrors, [], `Unexpected page errors in packaged app: ${pageErrors.join('; ')}`);
      await appInst.close();
      appInst = null;
    } finally {
      if (appInst) await appInst.close().catch(() => {});
      await fsp.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
    }
  });
} else {
  console.log('SKIP packaging live: needs Windows, Electron and the built app (windows-desktop.yml runs it)');
}

await runner.check('the app tells Windows the name its shortcuts carry, so that the window stands on the pinned icon', async () => {
  const appId = /^appId: (\S+)$/m.exec(await fsp.readFile(path.join(APP_DIR, 'electron-builder.yml'), 'utf8'))[1];
  assert.match(await fsp.readFile(path.join(APP_DIR, 'desktop/main.mjs'), 'utf8'), new RegExp(`setAppUserModelId\\('${appId.replaceAll('.', '\\.')}'\\)`));
});

await runner.check('the look the window wore is kept for the next one, and nothing else is taken for it', async () => {
  const { loadLook, lookSaved, saveLook, lookPath } = await import('../desktop/window-state.mjs');
  const at = await fsp.mkdtemp(path.join(os.tmpdir(), 'alex-look-'));
  try {
    assert.equal(await loadLook(at), null);
    await saveLook(at, { night: true, ground: '#100c0a', ink: '#d9d2c4', height: 63 });
    assert.deepEqual(await loadLook(at), { night: true, ground: '#100c0a', ink: '#d9d2c4', height: 63 });
    await fsp.writeFile(lookPath(at), '{"ground":"url(x)","night":true}');
    assert.equal(await loadLook(at), null);
    await fsp.writeFile(lookPath(at), 'half a');
    assert.equal(await loadLook(at), null);
    // Asked one after the other without waiting, the last one asked is the one kept.
    const inks = Array.from({ length: 12 }, (_, i) => `#${String(i).padStart(6, '0')}`);
    for (const ink of inks) void saveLook(at, { night: false, ground: '#f3eddd', ink, height: 40 });
    await lookSaved();
    assert.equal((await loadLook(at)).ink, inks.at(-1));
  } finally {
    await fsp.rm(at, { recursive: true, force: true });
  }
});

await runner.check('packaging: the installer wears Alexandria\'s own pictures, at every Windows scaling', async () => {
  const { bmp, draw, PAPER, SCALES, SIZES, writeInstallerArt } = await import('../scripts/installer-art.mjs');
  const [yml, nsh] = await Promise.all(['electron-builder.yml', path.join('desktop', 'installer.nsh')].map((f) => fsp.readFile(path.join(APP_DIR, f), 'utf8')));
  for (const [key, name] of [['installerHeader', 'head'], ['installerSidebar', 'side'], ['uninstallerSidebar', 'side']]) assert.match(yml, new RegExp(`^  ${key}: desktop/installer-art/${name}-100\\.bmp`, 'm'));
  assert.match(nsh, /^ManifestDPIAware true/m);
  assert.ok(nsh.includes(`!define MUI_BGCOLOR "${PAPER.slice(1)}"`), 'the wizard\'s ground is not the pictures\' paper');
  for (const percent of SCALES) assert.ok(nsh.includes(`!insertmacro alexPictureFiles ${percent}`), `installer.nsh leaves out ${percent} %`);
  const at = await fsp.mkdtemp(path.join(os.tmpdir(), 'alex-art-'));
  try {
    assert.equal(writeInstallerArt(at).length, 10);
    const paper = [1, 3, 5].map((i) => parseInt(PAPER.slice(i, i + 2), 16));
    for (const name of ['side', 'head']) for (const percent of SCALES) {
      const file = await fsp.readFile(path.join(at, `${name}-${percent}.bmp`)), [width, height] = SIZES[name][percent];
      assert.deepEqual([file.readInt32LE(18), file.readInt32LE(22), file.readUInt16LE(28)], [width, height, 24], `${name} at ${percent} %`);
    }
    // The same drawing every time, on the paper the wizard is coloured with, and much of it drawn on.
    const picture = draw('side', 150), corner = [...picture.px.slice(picture.px.length - 3)];
    assert.deepEqual(corner, paper);
    assert.ok(bmp(picture).equals(await fsp.readFile(path.join(at, 'side-150.bmp'))), 'two drawings differ');
    let drawn = 0;
    for (let i = 0; i < picture.px.length; i += 3) if (Math.abs(picture.px[i] - paper[0]) + Math.abs(picture.px[i + 1] - paper[1]) + Math.abs(picture.px[i + 2] - paper[2]) > 90) drawn++;
    assert.ok(drawn > picture.width * picture.height * 0.08, `only ${drawn} dots are drawn`);
  } finally {
    await fsp.rm(at, { recursive: true, force: true });
  }
});

const failed = runner.finish();
process.exit(failed ? 1 : 0);

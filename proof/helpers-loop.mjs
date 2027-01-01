// Proves that upgrading Alexandria on Windows while an external agent loop continuously restarts MCP helpers
// (Alexandria.exe running server/mcp/server.mjs):
//   1. FAILS on the unpatched 0.2.12 setup (exits 0 leaving old 0.2.11 Alexandria.exe beside new app.asar).
//   2. SUCCEEDS on the mended setup (exits 0, every installed file matches clean reference, exe version is new,
//      marker removed, fresh helper comes back cleanly afterwards, smoke test passes).
//   3. REFUSES to exit 0 on the mended setup when a non-helper process holds Alexandria.exe locked, and never kills it.
//
// Usage: node proof/helpers-loop.mjs <appDir> <oldSetup> <unpatchedSetup> <mendedSetup> <outDir>
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const [appDir, oldSetup, unpatchedSetup, mendedSetup, out] = process.argv.slice(2).map((p) => path.resolve(p));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alx-helpers-loop-'));
const install = path.join(process.env.LOCALAPPDATA, 'Programs', 'Alexandria');
const exe = path.join(install, 'Alexandria.exe');
const archive = path.join(root, 'archive');
fs.mkdirSync(out, { recursive: true });

const report = {};
const note = (k, v) => { report[k] = v; console.log(k, JSON.stringify(v)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ps = (script) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' }).trim();
const regVersion = () => ps("(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like '*Alexandria*' }).DisplayVersion -join ','");
const exeVersion = (file = exe) => {
  if (!fs.existsSync(file)) return '';
  return ps(`(Get-Item -LiteralPath '${file.replace(/'/g, "''")}').VersionInfo.FileVersion`);
};
const uninstallerThere = () => fs.existsSync(path.join(install, 'Uninstall Alexandria.exe'));
const startMenuThere = () => {
  const sm = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  if (!fs.existsSync(sm)) return false;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (walk(p)) return true; }
      else if (/^Alexandria\.lnk$/i.test(e.name)) return true;
    }
    return false;
  };
  return walk(sm);
};
const oldFilesThere = () => fs.existsSync(path.join(install, 'Alexandria.exe.old'))
  || fs.existsSync(path.join(install, 'resources', 'app.asar.old'));

function runSmoke(tag) {
  const smoke = spawnSync(exe, ['--archive', archive, '--user-data-dir', path.join(root, `ud-${tag}`), '--smoke-test'], {
    env: { ...process.env, ALEXANDRIA_HIDE_WINDOW: '1' },
    encoding: 'utf8',
    timeout: 120000,
  });
  return { exit: smoke.status, says: `${smoke.stdout}`.trim().slice(0, 200) };
}

async function holdFile(targetFile, tag) {
  const lockFlag = path.join(root, `lock-${tag}`);
  const holder = spawn('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    `$fs = [System.IO.File]::Open('${targetFile.replace(/'/g, "''")}', 'Open', 'Read', 'Read'); Set-Content -LiteralPath '${lockFlag.replace(/'/g, "''")}' -Value 'locked'; Start-Sleep -Seconds 180; $fs.Dispose()`,
  ], { stdio: 'ignore' });
  for (let i = 0; i < 100 && !fs.existsSync(lockFlag); i++) await sleep(100);
  assert.ok(fs.existsSync(lockFlag), `lock holder must acquire ${targetFile} before setup runs`);
  let renameBlocked = false;
  try {
    fs.renameSync(targetFile, `${targetFile}.probe`);
    fs.renameSync(`${targetFile}.probe`, targetFile);
  } catch {
    renameBlocked = true;
  }
  assert.equal(renameBlocked, true, `rename of ${targetFile} must really fail while held`);
  return holder;
}

function hashes(dir) {
  const found = new Map();
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else found.set(path.relative(dir, p).replaceAll('\\', '/'), crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'));
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return found;
}

const compare = (ref, now) => ({
  missing: [...ref.keys()].filter((k) => !now.has(k)),
  extra: [...now.keys()].filter((k) => !ref.has(k)),
  different: [...ref.keys()].filter((k) => now.has(k) && now.get(k) !== ref.get(k)),
});

function runSetupAsync(file, args, timeoutMs = 300000) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(file, args, { stdio: 'ignore' });
    let done = false;
    const finish = (res) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ...res, seconds: Math.round((Date.now() - t0) / 1000) });
    };
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      finish({ exit: -1, error: 'timeout' });
    }, timeoutMs);
    child.on('error', (err) => finish({ exit: -1, error: err.message }));
    child.on('exit', (code, signal) => finish({ exit: code, ...(signal ? { signal } : {}) }));
  });
}

function killAllAlexandria() {
  try { ps('Get-Process Alexandria -ErrorAction SilentlyContinue | Stop-Process -Force; exit 0'); } catch {}
}

async function uninstall() {
  killAllAlexandria();
  await sleep(300);
  const un = path.join(install, 'Uninstall Alexandria.exe');
  if (fs.existsSync(un)) {
    spawnSync(un, ['/S', '/currentuser'], { timeout: 300000 });
  }
  for (let i = 0; i < 200 && (fs.existsSync(exe) || regVersion()); i++) await sleep(300);
  if (fs.existsSync(install)) {
    killAllAlexandria();
    await sleep(300);
    fs.rmSync(install, { recursive: true, force: true });
  }
  return { exeThere: fs.existsSync(exe), folderThere: fs.existsSync(install), listed: regVersion() };
}

function spawnHelper() {
  const script = path.join(install, 'resources', 'app.asar', 'server', 'mcp', 'server.mjs');
  const child = spawn(exe, [script, '--archive', archive, '--agent', 'claude', '--external'], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.said = '';
  child.stdout.on('data', (d) => { child.said += d; });
  child.stderr.on('data', (d) => { child.said += d; });
  child.on('error', () => {});
  child.stdin.on('error', () => {});
  try {
    child.stdin.write(JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'proof', version: '1' } },
    }) + '\n');
  } catch {}
  return child;
}

const isUp = (c) => c && c.exitCode === null && c.signalCode === null;

function startHelperStorm(targetCount = 2, intervalMs = 100) {
  let active = [];
  let spawnedTotal = 0;
  let spawnBlocked = 0;
  let stopped = false;

  const tick = () => {
    if (stopped) return;
    active = active.filter(isUp);
    while (active.length < targetCount) {
      if (!fs.existsSync(exe)) {
        spawnBlocked++;
        break;
      }
      try {
        const child = spawnHelper();
        spawnedTotal++;
        active.push(child);
      } catch {
        spawnBlocked++;
        break;
      }
    }
  };
  tick();
  const timer = setInterval(tick, intervalMs);
  return {
    async stop() {
      stopped = true;
      clearInterval(timer);
      for (const c of active) { try { c.kill(); } catch {} }
      killAllAlexandria();
      await sleep(500);
      return { spawnedTotal, spawnBlocked };
    },
    get active() { return active; },
    get spawnedTotal() { return spawnedTotal; },
  };
}

const { seedStarterBooks } = await import(pathToFileURL(path.join(appDir, 'desktop', 'archives.mjs')).href);
await seedStarterBooks(archive, { starterDir: path.join(appDir, 'starter-library') });

try {
  if (regVersion()) throw new Error('Alexandria is installed already: this proof runs only on a throwaway machine');

  const expectedOldVer = exeVersion(oldSetup);
  const expectedUnpatchedVer = exeVersion(unpatchedSetup);
  const expectedMendedVer = exeVersion(mendedSetup);
  note('setup.versions', { old: expectedOldVer, unpatched: expectedUnpatchedVer, mended: expectedMendedVer });
  assert.notEqual(expectedOldVer, expectedMendedVer, 'old and mended setups must have distinct FileVersions');

  // 0. Reference clean install of unpatched 0.2.12 and mended 0.2.12
  note('ref.unpatched.install', await runSetupAsync(unpatchedSetup, ['/S', '/currentuser']));
  const refUnpatched = hashes(install);
  note('ref.unpatched.files', refUnpatched.size);
  note('ref.unpatched.uninstall', await uninstall());

  note('ref.mended.install', await runSetupAsync(mendedSetup, ['/S', '/currentuser']));
  const refMended = hashes(install);
  note('ref.mended.exeVersion', exeVersion());
  note('ref.mended.files', refMended.size);
  assert.equal(exeVersion(), expectedMendedVer, 'clean mended install must match setup FileVersion');
  note('ref.mended.uninstall', await uninstall());

  // 1. WITHOUT THE MEND: unpatched 0.2.12 over 0.2.11 while helpers restart continuously
  note('unpatched.oldInstall', await runSetupAsync(oldSetup, ['/S', '/currentuser']));
  note('unpatched.oldExeVersion', exeVersion());
  const storm1 = startHelperStorm(2, 100);
  for (let i = 0; i < 120 && !storm1.active.some((c) => c.said.includes('"result"')); i++) await sleep(200);
  note('unpatched.helpersAnsweredBefore', storm1.active.filter((c) => isUp(c) && c.said.includes('"result"')).length);
  const unpatchedRes = await runSetupAsync(unpatchedSetup, ['/S', '/currentuser']);
  const storm1Stats = await storm1.stop();
  const unpatchedExeVer = exeVersion();
  const unpatchedRegVer = regVersion();
  const unpatchedDiff = compare(refUnpatched, hashes(install));
  note('unpatched.result', {
    setup: unpatchedRes,
    storm: storm1Stats,
    exeVersion: unpatchedExeVer,
    registryVersion: unpatchedRegVer,
    diff: unpatchedDiff,
  });
  const unpatchedFailed = unpatchedRes.exit !== 0
    || unpatchedExeVer !== expectedUnpatchedVer
    || unpatchedDiff.different.includes('Alexandria.exe')
    || unpatchedDiff.different.length > 0;
  assert.ok(
    unpatchedFailed,
    `Expected unpatched 0.2.12 to fail while helpers restart, got exit=${unpatchedRes.exit} exe=${unpatchedExeVer} diff=${JSON.stringify(unpatchedDiff)}`,
  );
  note('unpatched.reproducedBug', { failed: true, silentBadExit0: unpatchedRes.exit === 0 });
  note('unpatched.uninstall', await uninstall());

  // 1b. NOTHING HELD: clean upgrade 0.2.11 -> mended 0.2.12
  note('clean.oldInstall', await runSetupAsync(oldSetup, ['/S', '/currentuser']));
  const cleanRes = await runSetupAsync(mendedSetup, ['/S', '/currentuser']);
  const cleanHashes = hashes(install);
  const cleanDiff = compare(refMended, cleanHashes);
  const cleanSmoke = runSmoke('clean');
  note('clean.result', {
    setup: cleanRes,
    exeVersion: exeVersion(),
    registryVersion: regVersion(),
    uninstallerThere: uninstallerThere(),
    startMenuThere: startMenuThere(),
    files: cleanHashes.size,
    markerLeft: fs.existsSync(path.join(install, '.alexandria-updating')),
    oldFilesLeft: oldFilesThere(),
    diff: cleanDiff,
    smoke: cleanSmoke,
  });
  assert.equal(cleanRes.exit, 0, `clean upgrade must exit 0, got ${JSON.stringify(cleanRes)}`);
  assert.equal(exeVersion(), expectedMendedVer);
  assert.equal(regVersion(), expectedMendedVer);
  assert.equal(uninstallerThere(), true, 'clean upgrade must write uninstaller');
  assert.equal(startMenuThere(), true, 'clean upgrade must write Start menu shortcut');
  assert.equal(oldFilesThere(), false, 'clean upgrade must not leave .old files');
  assert.deepEqual(cleanDiff, { missing: [], extra: [], different: [] });
  assert.equal(cleanSmoke.exit, 0, 'clean upgrade smoke test must pass');
  note('clean.uninstall', await uninstall());

  // 2. WITH THE MEND: mended 0.2.12 over 0.2.11 while helpers restart continuously
  note('mended.oldInstall', await runSetupAsync(oldSetup, ['/S', '/currentuser']));
  note('mended.oldExeVersion', exeVersion());
  const storm2 = startHelperStorm(2, 100);
  for (let i = 0; i < 120 && !storm2.active.some((c) => c.said.includes('"result"')); i++) await sleep(200);
  note('mended.helpersAnsweredBefore', storm2.active.filter((c) => isUp(c) && c.said.includes('"result"')).length);
  const mendedRes = await runSetupAsync(mendedSetup, ['/S', '/currentuser']);
  const storm2Stats = await storm2.stop();
  const mendedExeVer = exeVersion();
  const mendedRegVer = regVersion();
  const mendedDiff = compare(refMended, hashes(install));
  const markerLeft = fs.existsSync(path.join(install, '.alexandria-updating'));
  note('mended.result', {
    setup: mendedRes,
    storm: storm2Stats,
    exeVersion: mendedExeVer,
    registryVersion: mendedRegVer,
    uninstallerThere: uninstallerThere(),
    startMenuThere: startMenuThere(),
    markerLeft,
    oldFilesLeft: oldFilesThere(),
    diff: mendedDiff,
  });
  assert.equal(mendedRes.exit, 0, `mended setup must exit 0, got ${JSON.stringify(mendedRes)}`);
  assert.equal(mendedExeVer, expectedMendedVer, `mended Alexandria.exe version must be ${expectedMendedVer}, got ${mendedExeVer}`);
  assert.equal(mendedRegVer, expectedMendedVer);
  assert.equal(uninstallerThere(), true, 'mended upgrade must write uninstaller');
  assert.equal(startMenuThere(), true, 'mended upgrade must write Start menu shortcut');
  assert.equal(markerLeft, false, '.alexandria-updating marker must be removed when setup finishes');
  assert.equal(oldFilesThere(), false, 'mended upgrade must remove parked .old files');
  assert.deepEqual(mendedDiff, { missing: [], extra: [], different: [] }, `every file must match clean install, got ${JSON.stringify(mendedDiff)}`);

  // 2b. Helper comes back cleanly by itself afterwards and answers initialize
  const postHelper = spawnHelper();
  for (let i = 0; i < 150 && !postHelper.said.includes('"result"'); i++) await sleep(200);
  const postHelperOk = isUp(postHelper) && postHelper.said.includes('"result"');
  note('mended.postHelper', { ok: postHelperOk, said: postHelper.said.slice(0, 200) });
  try { postHelper.kill(); } catch {}
  assert.ok(postHelperOk, 'MCP helper must start and answer cleanly after setup finishes');

  // 2c. Smoke test of installed app passes
  const smoke = runSmoke('mended');
  note('mended.smoke', smoke);
  assert.equal(smoke.exit, 0, 'installed app smoke test must exit 0');
  note('mended.uninstall', await uninstall());

  // 3. HELD NON-EXE FILES: ffmpeg.dll and locales\en-US.pak held open for reading by another program.
  // Alexandria.exe is still updated, so setup must finish with exit 0, Installed Apps entry, uninstaller, and Start menu shortcut.
  for (const [label, relPath] of [['ffmpeg', 'ffmpeg.dll'], ['locale', path.join('locales', 'en-US.pak')]]) {
    note(`held.${label}.oldInstall`, await runSetupAsync(oldSetup, ['/S', '/currentuser']));
    const target = path.join(install, relPath);
    assert.ok(fs.existsSync(target), `${relPath} must exist before holding it`);
    const holder = await holdFile(target, label);
    const heldRes = await runSetupAsync(mendedSetup, ['/S', '/currentuser']);
    const holderStillAlive = isUp(holder);
    const heldHashes = hashes(install);
    const heldInfo = {
      setup: heldRes,
      holderStillAlive,
      exeVersion: exeVersion(),
      registryVersion: regVersion(),
      uninstallerThere: uninstallerThere(),
      startMenuThere: startMenuThere(),
      files: heldHashes.size,
      markerLeft: fs.existsSync(path.join(install, '.alexandria-updating')),
      oldFilesLeft: oldFilesThere(),
    };
    try { holder.kill(); } catch {}
    await sleep(300);
    heldInfo.smoke = runSmoke(`held-${label}`);
    note(`held.${label}.result`, heldInfo);
    assert.equal(holderStillAlive, true, `setup must never kill another program holding ${relPath}`);
    assert.equal(heldRes.exit, 0, `holding ${relPath} must still finish with exit 0, got ${JSON.stringify(heldRes)}`);
    assert.equal(heldInfo.exeVersion, expectedMendedVer, `Alexandria.exe must be ${expectedMendedVer} when ${relPath} is held`);
    assert.equal(heldInfo.registryVersion, expectedMendedVer, `Installed Apps entry must be ${expectedMendedVer} when ${relPath} is held`);
    assert.equal(heldInfo.uninstallerThere, true, `uninstaller must be present when ${relPath} is held`);
    assert.equal(heldInfo.startMenuThere, true, `Start menu shortcut must be present when ${relPath} is held`);
    assert.equal(heldInfo.files, refMended.size, `all ${refMended.size} files must be present when ${relPath} is held`);
    assert.equal(heldInfo.markerLeft, false, '.alexandria-updating marker must be removed');
    assert.equal(heldInfo.oldFilesLeft, false, 'parked .old files must be cleaned up');
    assert.equal(heldInfo.smoke.exit, 0, `installed app must start cleanly when ${relPath} was held`);
    note(`held.${label}.uninstall`, await uninstall());
  }

  // 4. NON-HELPER LOCK ON ALEXANDRIA.EXE: another program holds Alexandria.exe open (NOT an MCP helper).
  // Setup must NOT kill that process, must keep Installed Apps entry (at true 0.2.11 version!), uninstaller,
  // and Start menu shortcut intact, clean up its marker, and exit non-zero.
  note('locked.oldInstall', await runSetupAsync(oldSetup, ['/S', '/currentuser']));
  const lockHolder = await holdFile(exe, 'exe');

  const lockedRes = await runSetupAsync(mendedSetup, ['/S', '/currentuser']);
  const holderStillAlive = isUp(lockHolder);
  const lockedExeVer = exeVersion();
  const lockedRegVer = regVersion();
  const lockedUninstaller = uninstallerThere();
  const lockedStartMenu = startMenuThere();
  const lockedMarkerLeft = fs.existsSync(path.join(install, '.alexandria-updating'));
  const lockedOldFiles = oldFilesThere();
  try { lockHolder.kill(); } catch {}
  await sleep(300);
  const lockedSmoke = runSmoke('locked');
  note('locked.result', {
    setup: lockedRes,
    holderStillAlive,
    exeVersion: lockedExeVer,
    registryVersion: lockedRegVer,
    uninstallerThere: lockedUninstaller,
    startMenuThere: lockedStartMenu,
    markerLeft: lockedMarkerLeft,
    oldFilesLeft: lockedOldFiles,
    smoke: lockedSmoke,
  });
  assert.equal(holderStillAlive, true, 'setup helper guard must NEVER kill another program');
  assert.notEqual(lockedRes.exit, 0, 'setup MUST NOT exit 0 when Alexandria.exe still has the old version');
  assert.equal(lockedExeVer, expectedOldVer, 'old Alexandria.exe must remain intact');
  assert.equal(lockedRegVer, expectedOldVer, 'Installed Apps entry must remain present with true on-disk version (0.2.11), never 0.2.12 or missing');
  assert.equal(lockedUninstaller, true, 'uninstaller must still be present even when Alexandria.exe could not be updated');
  assert.equal(lockedStartMenu, true, 'Start menu shortcut must still be present even when Alexandria.exe could not be updated');
  assert.equal(lockedMarkerLeft, false, '.alexandria-updating marker must be removed on failure');
  assert.equal(lockedOldFiles, false, 'parked .old files must be restored/cleaned on failure');
  assert.equal(lockedSmoke.exit, 0, 'previous Alexandria.exe must still launch cleanly after refused upgrade');
  note('locked.uninstall', await uninstall());

  note('proof.passed', true);
} catch (e) {
  note('failed', e.stack || String(e));
  process.exitCode = 1;
} finally {
  killAllAlexandria();
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
}

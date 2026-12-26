// The new version installed over the old one while an agent's helper (Alexandria.exe running server/mcp/server.mjs) is up.
//   node helpers.mjs <app dir> <old setup> <new setup> <out dir>
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [appDir, oldSetup, newSetup, out] = process.argv.slice(2).map((p) => path.resolve(p));
const HERE = path.dirname(fileURLToPath(import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alx-helpers-'));
const install = path.join(process.env.LOCALAPPDATA, 'Programs', 'Alexandria');
const exe = path.join(install, 'Alexandria.exe');
const archive = path.join(root, 'archive');
fs.mkdirSync(out, { recursive: true });
const report = {};
const note = (k, v) => { report[k] = v; console.log(k, JSON.stringify(v)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ps = (script) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' }).trim();
const version = () => ps("(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like '*Alexandria*' }).DisplayVersion -join ','");
const running = () => Number(ps('@(Get-Process Alexandria -ErrorAction SilentlyContinue).Count'));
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
// app.asar is read through plain bytes: Node sees it as a file here, not as a folder.
const compare = (ref, now) => ({
  missing: [...ref.keys()].filter((k) => !now.has(k)),
  extra: [...now.keys()].filter((k) => !ref.has(k)),
  different: [...ref.keys()].filter((k) => now.has(k) && now.get(k) !== ref.get(k)),
});
const silent = (file, args) => {
  const t = Date.now(), r = spawnSync(file, args, { timeout: 300000 });
  return { exit: r.status, seconds: Math.round((Date.now() - t) / 1000), ...(r.error ? { error: r.error.message } : {}) };
};
async function uninstall() {
  const un = path.join(install, 'Uninstall Alexandria.exe');
  if (fs.existsSync(un)) spawnSync(un, ['/S', '/currentuser'], { timeout: 300000 });
  for (let i = 0; i < 300 && (fs.existsSync(exe) || version()); i++) await sleep(300);
  return { exeThere: fs.existsSync(exe), folderThere: fs.existsSync(install), listed: version() };
}
function helper() {
  const child = spawn(exe, [path.join(install, 'resources', 'app.asar', 'server', 'mcp', 'server.mjs'), '--archive', archive, '--agent', 'claude', '--external'],
    { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
  child.said = '';
  child.stdout.on('data', (d) => { child.said += d; });
  child.stderr.on('data', (d) => { child.said += d; });
  child.stdin.on('error', () => {});
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'proof', version: '1' } } }) + '\n');
  return child;
}
const up = (c) => c.exitCode === null && c.signalCode === null;

const { seedStarterBooks } = await import(pathToFileURL(path.join(appDir, 'desktop', 'archives.mjs')).href);
await seedStarterBooks(archive, { starterDir: path.join(appDir, 'starter-library') });

try {
  if (version()) throw new Error('Alexandria is installed already: this runs only on a throwaway machine');
  note('reference.install', silent(newSetup, ['/S', '/currentuser']));
  const reference = hashes(install);
  note('reference.files', reference.size);
  note('reference.uninstall', await uninstall());

  for (const [name, how, helpers] of [['silent, helpers up', 'silent', 2], ['window, helpers up', 'window', 2]]) {
    const at = (k, v) => note(`${name}: ${k}`, v);
    at('old install', silent(oldSetup, ['/S', '/currentuser']));
    at('old version', version());
    const up2 = Array.from({ length: helpers }, helper);
    if (helpers) {
      for (let i = 0; i < 200 && !up2.every((c) => c.said.includes('"result"')); i++) await sleep(300);
      at('helpers answering', up2.map((c) => up(c) && c.said.includes('"result"')));
    }
    const kept = hashes(archive);
    if (how === 'silent') at('new install', silent(newSetup, ['/S', '/currentuser']));
    else {
      const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(HERE, 'drive.ps1'), newSetup], { encoding: 'utf8', timeout: 420000 });
      at('window said', `${r.stdout}${r.stderr}`.split(/\r?\n/).filter(Boolean));
      await sleep(8000);
    }
    await sleep(1500); // the loop was blocked while the installer ran
    at('helpers still up', up2.filter(up).length);
    at('processes after', ps("@(Get-CimInstance Win32_Process -Filter \"Name='Alexandria.exe'\" | ForEach-Object { $_.CommandLine -replace '^.*?Alexandria\\.exe.', '' }) -join ' ;; '"));
    at('new version', version());
    for (const c of up2) c.kill();
    ps('Get-Process Alexandria -ErrorAction SilentlyContinue | Stop-Process -Force; exit 0'); // the window's "run it now", on a throwaway machine
    await sleep(3000);
    at('files against a clean 0.2.2', compare(reference, hashes(install)));
    at('archive', compare(kept, hashes(archive)));
    const smoke = spawnSync(exe, ['--archive', archive, '--user-data-dir', path.join(root, 'ud-' + how + helpers), '--smoke-test'], { env: { ...process.env, ALEXANDRIA_HIDE_WINDOW: '1' }, encoding: 'utf8', timeout: 120000 });
    at('starts', { exit: smoke.status, says: `${smoke.stdout}`.trim().slice(0, 200) });
    if (how === 'window') { // and taking it away again, by its window, with helpers up
      const more = Array.from({ length: 2 }, helper);
      for (let i = 0; i < 200 && !more.every((c) => c.said.includes('"result"')); i++) await sleep(300);
      const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(HERE, 'drive.ps1'), path.join(install, 'Uninstall Alexandria.exe'), `/currentuser _?=${install}`], { encoding: 'utf8', timeout: 420000 });
      await sleep(3000);
      at('uninstaller window said', `${r.stdout}${r.stderr}`.split(/\r?\n/).filter(Boolean));
      at('helpers still up after uninstall', more.filter(up).length);
      at('left behind', [...hashes(install).keys()]);
      for (const c of more) c.kill();
    }
    at('uninstall', await uninstall());
  }
} catch (e) {
  note('failed', e.stack || String(e));
  process.exitCode = 1;
} finally {
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
}

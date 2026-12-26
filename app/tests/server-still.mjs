#!/usr/bin/env node
// When you do nothing, the server does nothing: a whole day goes by (helpers/still-server.mjs) with a window open, and what
// ran, what was written, what was sent and what was kept in memory is counted.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { pass } from './helpers/still-server.mjs';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { getPowerStatus, setPowerSource } from '../server/connections/power.mjs';
import { A_LOOK } from '../server/connections/reads.mjs';
import { createDiscoveryScheduler } from '../server/connections/scheduler.mjs';
import { updateDiscoverySettings } from '../server/connections/store.mjs';
import { startSyncMonitor, stopSyncMonitor } from '../server/sync/engine.mjs';

const APP = path.resolve(import.meta.dirname, '..');
let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name} — ${e.message}`); }
}
const said = (day) => Object.entries(day.ran).map(([at, n]) => `${at} (${n} times)`).join('; ') || 'nothing';
const folder = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `alex-${name}-`));
const dirs = [folder('still-server'), folder('still-looks')];
/** Every file and when it was last written. */
const files = (dir) => Object.fromEntries(fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => {
  const file = path.join(e.parentPath, e.name);
  return [path.relative(dir, file).replaceAll('\\', '/'), fs.statSync(file).mtimeMs];
}));
const until = async (what, fn) => { for (const end = performance.now() + 30000; !(await fn());) { if (performance.now() > end) throw new Error(`waited for ${what}`); await new Promise((r) => { setImmediate(r); }); } };

let server = null;
try {
  const dir = dirs[0];
  await generateSyntheticArchive({ archiveDir: dir, books: 12, chapters: 4, notes: 30, manuscripts: 2, memories: 6, seed: 11, force: true });
  const alone = { ...process.env, ALEX_STILL: '1', PATH: path.dirname(process.execPath), Path: path.dirname(process.execPath) }; // no agent within reach
  server = fork(path.join(APP, 'server', 'index.mjs'), ['--archive', dir, '--port', '0'], {
    execArgv: ['--expose-gc', '--import', pathToFileURL(path.join(APP, 'tests', 'helpers', 'still-server.mjs')).href], env: alone, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let out = '', heard = '';
  server.stderr.on('data', (d) => { out += d; });
  const { port, token } = await new Promise((resolve, reject) => {
    server.once('exit', (code) => reject(new Error(`the server stopped (${code}): ${out}`)));
    server.stdout.on('data', (d) => { const m = (out += d).match(/127\.0\.0\.1:(\d+)\/\?token=([\w-]+)/); if (m) resolve({ port: m[1], token: m[2] }); });
  });
  const headers = { 'X-Alexandria-Token': token, 'Content-Type': 'application/json' };
  const ask = async (method, url, body) => { const r = await fetch(`http://127.0.0.1:${port}${url}`, { method, headers, body: body && JSON.stringify(body) }); assert.ok(r.ok, `${method} ${url}: ${r.status}`); return r.json(); };
  const day = (hours = 24) => new Promise((resolve) => { server.once('message', resolve); server.send({ hours }); });
  const present = () => { const at = path.join(dir, '.alexandria', 'peers'); return fs.readdirSync(at).filter((f) => /^\w.*\.json$/.test(f)).map((f) => JSON.parse(fs.readFileSync(path.join(at, f), 'utf8')).heartbeatAt).join(); };
  const listening = http.get({ port, host: '127.0.0.1', path: '/api/events', headers }, (r) => r.setEncoding('utf8').on('data', (d) => { heard += d; }));
  await until('the stream', () => heard.includes('event: ready'));
  await ask('POST', '/api/memory', { title: 'Slack water', body: 'An hour, no more.' });
  await until('the entry on the stream', () => heard.includes('event: change'));
  const first = await day(); // what belongs to the start, and to what was written
  console.log(`  the first day: ${said(first)}`);

  await check('a second day in which you do nothing: next to nothing runs, only the day itself is kept, nothing is sent', async () => {
    const before = files(dir), was = heard.length, d = await day();
    console.log(`  a day: ${said(d)}. Programs: ${d.spawned.join(', ') || 'none'}. Memory: ${Math.round((d.after - d.before) / 1024)} kB more`);
    assert.ok(d.over, `it goes on and on: ${said(d)}`);
    assert.deepEqual(Object.entries(d.ran).filter(([, n]) => n > 48), [], 'more than twice an hour');
    assert.deepEqual(d.spawned, [], 'programs');
    const after = files(dir);
    const written = Object.keys({ ...before, ...after }).filter((f) => before[f] !== after[f]);
    assert.ok(written.length <= 1 && written.every((f) => /^history\/days\/[\d-]{10}-[^/]*\.json$/.test(f)), `written: ${written.join(', ')}`); // one a day, so that you can go back to it
    assert.equal(heard.slice(was), '', 'sent');
    assert.ok(d.after - d.before < 1024 * 1024, `${d.after - d.before} bytes more in memory`);
  });

  await check('after the day the window is still told, and your other computers that you are here', async () => {
    const before = present(), was = heard.length;
    await ask('POST', '/api/memory', { title: 'Low water', body: 'The chain lay bare.' });
    await until('the entry on the stream', () => heard.slice(was).includes('event: change'));
    await until('its word', () => present() !== before);
    const { peers } = await ask('GET', '/api/sync/status');
    assert.deepEqual(peers, [], 'it counts itself');
  });
  listening.destroy();
} finally {
  if (server?.exitCode === null) { server.removeAllListeners('exit'); const gone = new Promise((r) => { server.once('exit', r); }); server.kill(); await gone; }
}

const looks = dirs[1];
let asked = 0, battery = true;
await ensureArchiveLayout(looks);
const discoveries = createDiscoveryScheduler({ archiveDir: looks, powerProbe: () => { asked++; return battery; }, runner: async () => { throw new Error('nobody is to be asked'); } });
const daily = (mode, more) => updateDiscoverySettings(looks, { mode, perDay: 1, ceiling: 5, idleSeconds: 60, ...more });

await check('discoveries sleep while they are off, and wake when you turn them on', async () => {
  discoveries.start();
  let d = await pass(24);
  assert.equal(d.times, 1, said(d));
  discoveries.recordActivity();
  d = await pass(24);
  assert.equal(d.times, 1, `after you wrote something: ${said(d)}`);
  await daily('daily');
  discoveries.settingsChanged();
  d = await pass(24);
  assert.ok(d.times <= 1 && !asked, `without your yes to what is sent: ${said(d)}`);
  await daily('daily', { yes: { agent: 'claude', ...A_LOOK } });
  discoveries.settingsChanged();
  d = await pass(1);
  assert.ok(asked > 0, 'it did not wake');
});
await check('on battery it is asked four times an hour whether you plugged in, and so is an archive with nothing to compare', async () => {
  for (battery of [true, false]) {
    asked = 0;
    const d = await pass(24);
    assert.ok(d.over && d.times <= 97 && asked <= 97, `${said(d)}, power asked ${asked} times`);
    assert.ok(asked >= 90, `it stopped looking: ${asked}`);
  }
});
await check('nothing is looked for within the time you asked it to wait', async () => {
  await updateDiscoverySettings(looks, { mode: 'daily', perDay: 1, ceiling: 5, idleSeconds: 180 });
  asked = 0;
  discoveries.recordActivity();
  discoveries.settingsChanged();
  let d = await pass(2 / 60); // it looks after a minute, and you have been still for one of three
  assert.deepEqual([d.times, asked], [1, 0]);
  d = await pass(1.5 / 60);
  assert.deepEqual([d.times, asked], [1, 1]);
  discoveries.stop();
  assert.equal((await pass(24)).times, 0, 'stopped');
});
await check('a server that stops at once leaves no word that it is there', async () => {
  startSyncMonitor(looks);
  await stopSyncMonitor(looks);
  await pass(1 / 60);
  assert.deepEqual(fs.readdirSync(path.join(looks, '.alexandria', 'peers')), []);
});
await check('in the desktop app no program is started to ask about the battery', async () => {
  let plugged = false;
  setPowerSource(() => !plugged);
  const alone = createDiscoveryScheduler({ archiveDir: looks, runner: async () => { throw new Error('nobody is to be asked'); } });
  alone.start();
  const d = await pass(6);
  alone.stop();
  assert.ok(d.times > 20, said(d));
  assert.deepEqual(d.spawned, []);
  assert.equal((await getPowerStatus()).onBattery, true);
  plugged = true;
  assert.equal((await getPowerStatus()).onBattery, false, 'it answers as of now');
  setPowerSource(null);
});

for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);

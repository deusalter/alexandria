// A day is the one on your own clock. In the evening west of Greenwich it is the next day there already, and in the morning
// east of it still the day before: a copy you keep, an earlier page, a note's date and a backup's name say your day.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(import.meta.url);
const PLACES = [
  ['an evening in Los Angeles', 'America/Los_Angeles', '2026-11-17T04:30:00Z', '2026-11-16'],
  ['a morning in Tokyo', 'Asia/Tokyo', '2026-11-16T22:30:00Z', '2026-11-17'],
];

if (!process.env.DAYS_AT) {
  // The zone is given when a process starts, as it is for the app.
  const all = PLACES.map(([, TZ], n) => spawnSync(process.execPath, ['--no-warnings', HERE], { env: { ...process.env, TZ, DAYS_AT: String(n) }, encoding: 'utf8' }));
  let failed = 0;
  for (const run of all) { process.stdout.write(run.stdout.replace(/^failed: .*\n?/m, '')); process.stderr.write(run.stderr); failed += Number(/^failed: (\d+)/m.exec(run.stdout)?.[1] ?? 1); }
  console.log('failed: ' + failed);
  process.exit(failed ? 1 : 0);
}

const [where, zone, now, today] = PLACES[Number(process.env.DAYS_AT)], T = Date.parse(now);
const Plain = Date; // the clock stands at that moment
globalThis.Date = class extends Plain { constructor(...a) { super(...(a.length ? a : [T])); } static now() { return T; } };

const { startServer } = await import('../server/index.mjs');
const { captureArchiveSnapshot, listHistoryDays, listPageHistory, restorePageVersion } = await import('../server/history/engine.mjs');
const { getActiveArchiveIndex } = await import('../server/archive.mjs');
let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log(`PASS: ${where}: ${name}`); } catch (e) { failed += 1; console.log(`FAIL: ${where}: ${name} — ${e.message.replace(/\s+/g, ' ')}`); } };
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-clock-')), at = (rel) => path.join(root, rel);
const put = async (rel, words) => { await fs.mkdir(path.dirname(at(rel)), { recursive: true }); await fs.writeFile(at(rel), words); await fs.utimes(at(rel), new Plain(T), new Plain(T)); };
let app = null;
try {
  await check('the clock is set', () => { assert.equal(Intl.DateTimeFormat().resolvedOptions().timeZone, zone); assert.notEqual(new Date().toISOString().slice(0, 10), today); });
  const page = 'memory/notes/Harbour.md';
  await put(page, 'The first lamp.\n');
  await check('a copy of the archive that you keep is of today', async () => {
    const made = await captureArchiveSnapshot(root, { name: 'Before I tidy' });
    assert.equal((made.snapshot || made).day, today); assert.equal((await listHistoryDays(root)).days?.[0]?.day ?? today, today);
  });
  await check('what stood on a page before you brought another back is of today too', async () => {
    const [first] = (await listPageHistory(root, { relPath: page })).versions; await put(page, 'The second lamp.\n');
    await restorePageVersion(root, { relPath: page, versionId: first.id });
    const { versions } = await listPageHistory(root, { relPath: page });
    assert.ok(versions.length >= 2, versions.length + ' versions'); assert.deepEqual([...new Set(versions.map((v) => v.day))], [today], JSON.stringify(versions.map((v) => [v.source, v.day])));
  });
  await put('memory/notes/Tide.md', 'High at six.\n');
  app = await startServer({ archiveDir: root, port: 0 });
  const get = (url, more) => fetch(`http://127.0.0.1:${app.port}${url}`, { headers: { 'X-Alexandria-Token': app.token, 'Content-Type': 'application/json' }, ...more });
  await check('a note without a date of its own has the day it was written on', async () => {
    const idx = getActiveArchiveIndex(root); await idx.sync({ force: true });
    const row = idx.db.prepare('SELECT created, updated FROM linked_notes WHERE rel_path = ?').get('Tide.md'); assert.deepEqual({ ...row }, { created: today, updated: today });
  });
  await check('a backup is named after today', async () => {
    const res = await get('/api/backup', { method: 'POST', body: '{}' }), named = res.headers.get('content-disposition') || ''; await res.arrayBuffer();
    assert.ok(named.includes(today), res.status + ' ' + named);
  });
} catch (e) { failed += 1; console.log('FAIL: ' + e.stack); } finally {
  await (app?.close || app?.stop)?.call(app); await fs.rm(root, { recursive: true, force: true }).catch(() => {});
}
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);

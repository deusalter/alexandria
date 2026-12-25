#!/usr/bin/env node
// A note of which two versions wait gets another name or folder: the other version goes with it and still waits beside it.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { evaluateAgentAccess, readPrivacyDoc, setEntityAgentAccess } from '../server/notes/privacy.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-versions-along-')), dir = path.join(root, 'archive'), notes = path.join(dir, 'memory', 'notes');
const put = async (rel, text) => { await fs.mkdir(path.dirname(path.join(notes, rel)), { recursive: true }); await fs.writeFile(path.join(notes, rel), text); };
const read = (rel) => fs.readFile(path.join(notes, rel), 'utf8');
const there = async (folder = '') => (await fs.readdir(path.join(notes, folder), { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name).sort();
const S = '.sync-conflict-20261219-101500-KEEPER2', D = " (Desk's conflicted copy 2026-12-19)", L = " (Laptop's conflicted copy 2026-12-20)";

await put('Fog.md', 'It lifted at nine.\n');
await put(`Fog${S}.md`, 'It came back at ten.\r\n');
await put(`Fog${D}.md`, 'It never lifted.\n');
await put(`Fog${D}${L}.md`, 'It never came.\n');
await put('Fog bell.md', 'Bronze.\n');
await put('Rope.md', 'Hemp.\n');
await put(`Rope${S}.md`, 'Sisal.\n');
await put('Oil.md', 'Colza.\n');
await put(`Oil${S}.md`, 'Paraffin.\n');
await put('Tide.md', 'High.\n');
await put(`Tide${S}.md`, 'Low.\n');
await put(`Ebb${S}.md`, 'Another one, of which the note is gone.\n');
await put('wick.md', 'Cotton.\n');
await put(`wick${S}.md`, 'Flax.\n');

const srv = await startServer({ archiveDir: dir, port: 0 }), base = `http://127.0.0.1:${srv.port}`;
const ask = async (method, url, body) => {
  const res = await fetch(base + url, { method, headers: { 'X-Alexandria-Token': srv.token, Origin: base, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  assert.ok(res.ok, `${method} ${url}: ${res.status} ${res.ok ? '' : await res.text()}`);
  return res.json();
};
const move = (from, to) => ask('POST', '/api/notes/move', { from, to });
const waiting = async (rel) => (await ask('GET', '/api/sync/conflicts')).conflicts.filter((c) => c.relPath === `memory/notes/${rel}`).map((c) => c.otherRelPath.replace('memory/notes/', '')).sort();
const shown = async () => (await ask('GET', '/api/notes/list?recursive=true&limit=100')).notes.map((n) => n.path).sort();
const forAgents = async (rel) => evaluateAgentAccess(await readPrivacyDoc(dir), rel).allowed;

try {
  await check('the other version has the new name too, and waits beside it', async () => {
    assert.deepEqual(await waiting('Rope.md'), [`Rope${S}.md`]);
    await move('Rope.md', 'Rope and twine.md');
    assert.deepEqual(await waiting('Rope and twine.md'), [`Rope and twine${S}.md`]);
    assert.equal(await read(`Rope and twine${S}.md`), 'Sisal.\n');
    assert.deepEqual((await shown()).filter((p) => p.startsWith('Rope')), ['Rope and twine.md']);
  });
  await check('all of them go into another folder, to the letter, and nothing else does', async () => {
    await move('Fog.md', 'Weather/Mist.md');
    assert.deepEqual(await there('Weather'), [`Mist${D}${L}.md`, `Mist${D}.md`, `Mist${S}.md`, 'Mist.md'].sort());
    assert.equal(await read(`Weather/Mist${S}.md`), 'It came back at ten.\r\n');
    assert.equal(await read(`Weather/Mist${D}${L}.md`), 'It never came.\n');
    assert.deepEqual((await there()).filter((n) => n.startsWith('Fog')), ['Fog bell.md']);
    assert.deepEqual((await shown()).filter((p) => p.startsWith('Weather')), ['Weather/Mist.md']);
  });
  await check('what agents may not read they may not read under the new name', async () => {
    await setEntityAgentAccess(dir, [{ ref: 'note:Oil.md', allowAgents: false }]);
    assert.equal(await forAgents(`Oil${S}.md`), false);
    await move('Oil.md', 'Lamp oil.md');
    assert.equal(await forAgents('Lamp oil.md'), false);
    assert.equal(await forAgents(`Lamp oil${S}.md`), false);
    const { items } = await readPrivacyDoc(dir);
    assert.deepEqual(items.map((x) => x.ref), ['note:Lamp oil.md']);
  });
  await check('a file that has the name already is not written over', async () => {
    await move('Tide.md', 'Ebb.md');
    assert.equal(await read(`Ebb${S}.md`), 'Another one, of which the note is gone.\n');
    assert.equal(await read(`Tide${S}.md`), 'Low.\n');
  });
  await check('only a capital letter', async () => {
    await move('wick.md', 'Wick.md');
    assert.deepEqual((await there()).filter((n) => /^wick/i.test(n)), [`Wick${S}.md`, 'Wick.md'].sort());
    assert.deepEqual(await waiting('Wick.md'), [`Wick${S}.md`]);
  });
} finally {
  await srv.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);

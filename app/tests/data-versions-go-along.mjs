#!/usr/bin/env node
// A note of which two versions wait gets another name or folder: the other version goes with it and still waits beside it.
import assert from 'node:assert/strict';
import nodeFs from 'node:fs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { evaluateAgentAccess, readPrivacyDoc, setEntityAgentAccess, setFoldersAgentAccess } from '../server/notes/privacy.mjs';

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
for (const name of ['Buoy', 'Reef', 'Sand']) {
  await put(`${name}.md`, `${name}, the first.\n`);
  await put(`${name}${S}.md`, `${name}, the second.\n`);
  await put(`${name}${D}.md`, `${name}, the third.\n`);
}
await put('Cove/Jetty.md', 'Jetty, the first.\n');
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
const rules = async () => { const { items, allow } = await readPrivacyDoc(dir); return { items, allow }; };
const close = (name) => setEntityAgentAccess(dir, [{ ref: `note:${name}.md`, allowAgents: false }]);
const its = (name) => [`${name}.md`, `${name}${D}.md`, `${name}${S}.md`].sort();
/** Where the words `what` are, and what the rules say of each place, at this very moment. */
const placesOf = (what) => {
  const doc = JSON.parse(nodeFs.readFileSync(path.join(dir, 'privacy', 'exclusions.json'), 'utf8')), out = [];
  for (const e of nodeFs.readdirSync(notes, { recursive: true, withFileTypes: true })) {
    const file = path.join(e.parentPath, e.name);
    if (e.isFile() && nodeFs.readFileSync(file, 'utf8').startsWith(what)) out.push(evaluateAgentAccess(doc, path.relative(notes, file).replaceAll('\\', '/')).allowed);
  }
  return out;
};
/** Does `work` while `turn(from, to)` is asked before a file gets another name, and `after()` when it has it, at once or not. */
const watching = async (turn, after, work) => {
  const { rename } = fs, { renameSync } = nodeFs;
  fs.rename = async (from, to) => { turn?.(String(from), String(to)); await rename(from, to); after?.(); };
  nodeFs.renameSync = (from, to) => { turn?.(String(from), String(to)); renameSync(from, to); after?.(); };
  syncBuiltinESMExports();
  try { return await work(); } finally { fs.rename = rename; nodeFs.renameSync = renameSync; syncBuiltinESMExports(); }
};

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
  await check('a name that has no room for all of them changes nothing', async () => {
    await close('Buoy');
    const before = await rules(), long = 'b'.repeat(240);
    await assert.rejects(move('Buoy.md', `${long}.md`), /400 .*too long/);
    assert.deepEqual((await there()).filter((n) => /^(?:Buoy|bbb)/.test(n)), its('Buoy'));
    assert.deepEqual(await rules(), before);
    assert.deepEqual(placesOf('Buoy, '), [false, false, false]);
    await assert.rejects(move('Buoy.md', `${long}${long}.md`), /400 .*too long/);
  });
  await check('all of them go, or none', async () => {
    await close('Reef');
    const before = await rules();
    let asked = 0;
    const stop = (from) => { if (/Reef.*\.md$/.test(from) && ++asked === 3) throw Object.assign(new Error('no'), { code: 'EIO' }); };
    await watching(stop, null, () => assert.rejects(move('Reef.md', 'Shoal.md')));
    assert.equal(asked, 3);
    assert.deepEqual((await there()).filter((n) => /^(?:Reef|Shoal)/.test(n)), its('Reef'));
    assert.deepEqual(await rules(), before);
    await move('Reef.md', 'Shoal.md');
    assert.deepEqual((await there()).filter((n) => /^(?:Reef|Shoal)/.test(n)), its('Shoal'));
  });
  await check('what another program puts at the new name of a version at the last moment stays, and all of yours is where it was', async () => {
    const before = await rules();
    const theirs = (from) => { if (/Shoal\.md$/.test(from)) nodeFs.writeFileSync(path.join(notes, `Reef${S}.md`), 'Theirs.\n'); };
    await watching(theirs, null, () => assert.rejects(move('Shoal.md', 'Reef.md'), /409/));
    assert.equal(await read(`Reef${S}.md`), 'Theirs.\n');
    assert.deepEqual((await there()).filter((n) => /^(?:Reef|Shoal)/.test(n)), [`Reef${S}.md`, ...its('Shoal')]);
    assert.deepEqual(await rules(), before);
  });
  await check('rules that can be written before the files move and not after take all of it back', async () => {
    const before = await rules();
    let moved = false, full = 0;
    const stop = (from, to) => {
      moved ||= /Shoal\.md$/.test(from);
      if (moved && full < 2 && /exclusions\.json$/.test(to)) { full += 1; throw Object.assign(new Error('no'), { code: 'ENOSPC' }); }
    };
    await watching(stop, null, () => assert.rejects(move('Shoal.md', 'Bank.md')));
    assert.equal(full, 2);
    assert.deepEqual((await there()).filter((n) => /^(?:Bank|Shoal)/.test(n)), its('Shoal'));
    assert.deepEqual(await rules(), before);
    assert.deepEqual(placesOf('Reef, '), [false, false, false]);
  });
  await check('the rules are the same at every step', async () => {
    await close('Sand');
    await close('Cove/Jetty');
    const said = [];
    await watching(null, () => said.push(...placesOf('Sand, '), ...placesOf('Jetty, ')), async () => {
      await move('Sand.md', 'Beach/Dune.md');
      await move('Cove', 'Bay');
    });
    assert.ok(said.length > 12 && !said.includes(true), said.join(' '));
    const refs = (await rules()).items.map((x) => x.ref);
    assert.ok(refs.includes('note:Beach/Dune.md') && refs.includes('note:Bay/Jetty.md'), refs.join(', '));
    assert.ok(!refs.some((ref) => /Sand|Cove/.test(ref)), refs.join(', '));
  });
  await check('rules that cannot be written keep the note where it is', async () => {
    const before = await rules();
    const stop = (from, to) => { if (/exclusions\.json$/.test(to)) throw Object.assign(new Error('no'), { code: 'ENOSPC' }); };
    await watching(stop, null, () => assert.rejects(move('Beach/Dune.md', 'Sand.md')));
    assert.deepEqual(await there('Beach'), its('Dune'));
    assert.deepEqual(await rules(), before);
  });
  await check('a name that another one had before has the rules of this one', async () => {
    for (const name of ['Rail', 'Post']) await put(`Quay/${name}.md`, `${name}, the first.\n`);
    await setFoldersAgentAccess(dir, [{ folder: 'Quay', allowAgents: false }]);
    const file = path.join(dir, 'privacy', 'exclusions.json'), doc = JSON.parse(await fs.readFile(file, 'utf8'));
    await fs.writeFile(file, JSON.stringify({ ...doc, allow: [{ ref: 'note:Quay/Rail.md', kind: 'linked-note', label: 'Quay/Rail.md', added: '2026-12-20' }] }));
    assert.deepEqual([placesOf('Rail, '), placesOf('Post, ')], [[true], [false]]);
    await ask('POST', '/api/notes/trash', { path: 'Quay/Rail.md' });
    await move('Quay/Post.md', 'Quay/Rail.md');
    assert.deepEqual(placesOf('Post, '), [false]);
    await move('Quay/Rail.md', 'Quay/Post.md');
    assert.deepEqual(placesOf('Post, '), [false]);
  });
  await check('what you opened stays open under its new name', async () => {
    const file = path.join(dir, 'privacy', 'exclusions.json'), doc = JSON.parse(await fs.readFile(file, 'utf8'));
    await fs.writeFile(file, JSON.stringify({ ...doc, allow: [{ ref: 'note:Quay/Post.md', kind: 'linked-note', label: 'Quay/Post.md', added: '2026-12-20' }] }));
    await move('Quay/Post.md', 'Quay/Bollard.md');
    await move('Quay/Bollard.md', 'Quay/bollard.md');
    assert.deepEqual(placesOf('Post, '), [true]);
    assert.deepEqual((await rules()).allow.map((x) => x.ref), ['note:Quay/bollard.md']);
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

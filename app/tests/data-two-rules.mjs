#!/usr/bin/env node
// Two computers changed what agents may read before they met: private on either is private, from the moment the other
// computer's file is here, and nobody is asked to choose between two files of settings. Made-up archives only.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { matchExclusion } from '../server/memory/index.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { evaluateAgentAccess } from '../server/notes/privacy.mjs';
import { joinRules } from '../server/sync/rules.mjs';

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 400)}`);
  }
};

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-two-rules-'));
const list = (refs) => refs.map((ref) => ({ ref, kind: 'item', label: '', added: '2026-05-01' }));
const written = (items, allow = [], more = {}) => JSON.stringify({ version: 1, updated: '2026-05-01T10:00:00.000Z', items: list(items), allow: list(allow), ...more }, null, 2);
const NOTES = ['Here/Opal', 'There/Pearl', 'Both/Onyx', 'Both/Deep/Beryl', 'Plain/Tallow'];

/** An archive as this computer has it, with the rules it wrote. `reads` asks as an agent for each note, and for the book. */
async function made(name, rules, run) {
  const dir = path.join(tmp, name);
  const at = (rel) => path.join(dir, rel);
  const put = async (rel, words) => {
    await fs.mkdir(path.dirname(at(rel)), { recursive: true });
    await fs.writeFile(at(rel), words);
  };
  for (const n of NOTES) await put(`memory/notes/${n}.md`, `# ${n}\n\nThe quince of ${n.split('/').pop()} stood by the wall for a very long time.\n`);
  await put('books/w-pilots/meta.json', JSON.stringify({ id: 'w-pilots', title: 'The Pilots', author: 'A. Pell', year: 1900, textIds: ['t-pilots-1'] }));
  await put('books/w-pilots/text/001.json', JSON.stringify({ id: 't-pilots-1', workId: 'w-pilots', title: 'One', blocks: [{ id: 't-pilots-1:1', n: 1, kind: 'p', text: 'The quince of Pilots stood in the harbour, and it was a long winter.' }] }));
  await put('privacy/exclusions.json', rules);
  let srv = null;
  const start = async () => (srv = await startServer({ archiveDir: dir, port: 0 }));
  const ask = async (method, url, body) => {
    const res = await fetch(`http://${srv.host}:${srv.port}${url}`, { method, headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    assert.ok(res.ok, `${method} ${url} answered ${res.status}`);
    return res.json();
  };
  const reads = async () => {
    const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
    const tool = async (tool, args) => JSON.stringify(await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }));
    const out = new Set([...(await tool('search_archive', { query: 'quince' })).matchAll(/quince of (\w+)/g)].map((m) => m[1]));
    for (const ref of [...NOTES.map((n) => `note:${n}.md`), 't-pilots-1:1']) for (const m of (await tool('read_passage', { ref })).matchAll(/quince of (\w+)/g)) out.add(m[1]);
    await mcp.close?.();
    return [...out].sort().join(' ');
  };
  const files = async () => (await fs.readdir(at('privacy'))).filter((n) => n.startsWith('exclusions'));
  /** The sync has made one file of all there were. */
  const settled = async () => {
    const one = async () => (await files()).length === 1 && !(await fs.readFile(at('privacy/exclusions.json'), 'utf8')).includes('<<<<');
    for (const end = Date.now() + 15000; !(await one()); await new Promise((r) => setTimeout(r, 50))) assert.ok(Date.now() < end, 'the sync did not make one file');
  };
  try {
    await run({ at, put, start, ask, reads, files, settled });
  } finally {
    await srv?.close();
    closeNoteIndex(dir);
    closeArchiveIndex(dir);
  }
}
const HERE = written(['note-folder:Here']);
const THERE = written(['note-folder:There', 'w-pilots']);

try {
  await check('the app is closed: an agent outside is told nothing of what either computer closed, whatever the sync program calls its file', async () => {
    const names = ['exclusions.sync-conflict-20260502-101010-ABCDEFG.json', "exclusions (Ann's conflicted copy 2026-05-02).json", 'exclusions-DESKTOP-AB12CDE.json', 'exclusions 2.json'];
    await Promise.all(names.map((name, i) => made(`closed-${i}`, HERE, async ({ put, reads }) => {
      assert.equal(await reads(), 'Beryl Onyx Pearl Pilots Tallow', 'before');
      await put(`privacy/${name}`, THERE);
      assert.equal(await reads(), 'Beryl Onyx Tallow', name);
    })));
  });

  await check('the app is open: one file comes of the two, Settings has both, and there are no two versions to choose from', () =>
    made('open', HERE, async ({ at, put, start, ask, reads, settled }) => {
      await start();
      await put('privacy/exclusions.sync-conflict-20260502-101010-ABCDEFG.json', THERE);
      assert.equal(await reads(), 'Beryl Onyx Tallow', 'at once');
      await settled();
      assert.equal(await reads(), 'Beryl Onyx Tallow');
      assert.deepEqual((await ask('GET', '/api/privacy/exclusions')).items.map((x) => x.ref), ['note-folder:Here', 'note-folder:There', 'w-pilots']);
      assert.deepEqual((await ask('GET', '/api/sync/conflicts')).conflicts, []);
      const trash = await fs.readdir(at('.trash'), { recursive: true });
      assert.ok(trash.some((n) => n.includes('sync-conflict')), 'the other computer\'s file is in the trash');
    }));

  await check('git wrote both into one file: the same', () =>
    made('git', `<<<<<<< HEAD\n${HERE}\n=======\n${THERE}\n>>>>>>> other\n`, async ({ start, ask, reads, settled }) => {
      assert.equal(await reads(), 'Beryl Onyx Tallow', 'the app is closed');
      await start();
      assert.deepEqual((await ask('GET', '/api/sync/conflicts')).conflicts, []); // as a window does when it opens
      await settled();
      assert.equal(await reads(), 'Beryl Onyx Tallow');
    }));

  await check('opened on one computer only: private until you open it again, and then it stays open', () =>
    made('opened', written(['note-folder:Both'], ['note-folder:Both/Deep']), async ({ put, start, ask, reads, settled }) => {
      await start();
      assert.equal(await reads(), 'Beryl Opal Pearl Pilots Tallow', 'before');
      await put('privacy/exclusions.sync-conflict-20260502-101010-ABCDEFG.json', written(['note-folder:Both', 'note-folder:There']));
      await settled();
      assert.equal(await reads(), 'Opal Pilots Tallow');
      await ask('PUT', '/api/notes/privacy', { folder: 'Both/Deep', allowAgents: true });
      assert.equal(await reads(), 'Beryl Opal Pilots Tallow', 'opened again');
    }));

  await check('a file that has not come whole takes nothing away, and holds once it has', () =>
    made('half', HERE, async ({ put, start, reads, files, settled }) => {
      await start();
      const name = 'privacy/exclusions.sync-conflict-20260502-101010-ABCDEFG.json';
      await put(name, THERE.slice(0, 90));
      assert.equal(await reads(), 'Beryl Onyx Pearl Pilots Tallow');
      assert.equal((await files()).length, 2);
      await put(name, THERE);
      assert.equal(await reads(), 'Beryl Onyx Tallow');
      await settled();
    }));

  await check('whatever the two wrote: nothing is open that is private on either, both computers write the same, and the same twice changes nothing', () => {
    let seed = 11;
    const any = (from) => from[(seed = (seed * 48271) % 2147483647) % from.length];
    const folders = ['.', 'A', 'A/B', 'a/b/C', 'D'];
    const names = ['Top.md', 'A/One.md', 'A/B/One.md', 'A/B/C/One.md', "A/B/One (Ann's conflicted copy 2026-01-01).md", 'D/One.md'];
    const others = ['w-one', 'ms-one', 'h-2026-05-01', 'h-ferry'];
    const refs = [...folders.map((f) => `note-folder:${f}`), ...names.map((n) => `note:${n}`), ...others];
    const some = (from, most) => [...new Set(Array.from({ length: any([...Array(most + 1).keys()]) }, () => any(from)))]
      .map((ref) => ({ ref, kind: 'item', label: any(['', 'One']), added: any(['2026-05-01', '2026-05-02']), ...(ref === 'h-ferry' && any([0, 1]) ? { files: [any(['ferry.md', 'boat.md'])] } : {}) }));
    const doc = () => ({ version: 1, updated: any(['2026-05-01T10:00:00.000Z', '2026-05-02T10:00:00.000Z']), items: some([...refs, 'all:linked-notes', 'all:memory'], 4), allow: some(refs, 5), allowedUnisolatedAgents: some(['claude', 'codex'], 2).map((x) => x.ref) });
    const open = (rules, ref) => !matchExclusion(rules, ref) && (!ref.startsWith('note:') || evaluateAgentAccess(rules, ref.slice(5)).allowed);
    let kept = 0;
    for (let round = 0; round < 3000; round++) {
      const [a, b] = [doc(), doc()];
      const both = joinRules(a, b);
      assert.equal(JSON.stringify(joinRules(b, a)), JSON.stringify(both), `the other way round: ${JSON.stringify([a, b])}`);
      assert.equal(JSON.stringify(joinRules(both, both)), JSON.stringify(both), `twice: ${JSON.stringify([a, b])}`);
      for (const id of both.allowedUnisolatedAgents) assert.ok(a.allowedUnisolatedAgents.includes(id) && b.allowedUnisolatedAgents.includes(id));
      const same = joinRules(a, a);
      for (const ref of [...names.map((n) => `note:${n}`), ...others]) {
        if (open(both, ref)) kept += 1;
        assert.ok(!open(both, ref) || (open(a, ref) && open(b, ref)), `${ref} is open: ${JSON.stringify([a, b])}`);
        assert.equal(open(same, ref), open(a, ref), `${ref} in one and the same: ${JSON.stringify(a)}`);
      }
      const files = [...a.items, ...b.items].filter((x) => x.files).flatMap((x) => x.files);
      for (const f of files) assert.ok(both.items.some((x) => x.files?.includes(f)), 'a rule keeps the names of its files');
    }
    assert.ok(kept > 5000, `only ${kept} were open`);
  });
} finally {
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;

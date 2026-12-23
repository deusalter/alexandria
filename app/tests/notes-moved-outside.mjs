#!/usr/bin/env node
// A private note stays private when another program gives it, or its folder, another name, and what you open stays open.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { isNoteAllowedForAgents } from '../server/notes/privacy.mjs';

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

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-moved-'));
const dir = path.join(root, 'archive');
const at = (rel) => path.join(dir, 'memory', 'notes', ...rel.split('/'));
const text = (what) => `# A page\n\nThe quince of ${what}, and enough other words that nobody takes it for an empty page.\n`;
const put = async (rel, what) => {
  await fs.mkdir(path.dirname(at(rel)), { recursive: true });
  await fs.writeFile(at(rel), text(what));
};
const move = async (from, to) => {
  await fs.mkdir(path.dirname(at(to)), { recursive: true });
  await fs.rename(at(from), at(to));
};
let srv = null;
const open = async () => { srv = await startServer({ archiveDir: dir, port: 0 }); };
const ask = async (method, url, body) => {
  const base = `http://127.0.0.1:${srv.port}`;
  const res = await fetch(base + url, {
    method,
    headers: { 'X-Alexandria-Token': srv.token, Origin: base, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  assert.ok(res.ok, `${method} ${url}: ${res.status} ${res.ok ? '' : await res.text()}`);
  return res.json();
};
const shut = (ref) => ask('POST', '/api/privacy/exclusions', { ref });
const until = async (fn, what) => {
  const end = Date.now() + 8000;
  for (;;) {
    try {
      return await fn();
    } catch (err) {
      if (Date.now() > end) throw new Error(`${what}: ${err.message}`);
      await new Promise((r) => setTimeout(r, 60));
    }
  }
};
/** What the app says of these notes: true is private. Waits until it knows where they are now. */
const are = (wanted, what) => until(async () => {
  const got = {};
  for (const rel of Object.keys(wanted)) got[rel] = !(await isNoteAllowedForAgents(dir, rel));
  assert.deepEqual(got, wanted);
}, what);
/** The app remembers what the private notes hold a moment after they are marked. */
const known = (...rels) => until(async () => {
  const { files } = JSON.parse(await fs.readFile(path.join(dir, '.alexandria', 'note-prints.json'), 'utf8'));
  for (const rel of rels) assert.equal((await fs.stat(at(rel))).size, files[rel]?.size, rel);
}, 'Remembered');

try {
  await put('V/Secret.md', 'one');
  await put('V/Shut/In.md', 'two');
  await put('V/Shut/Deep/Down.md', 'three');
  await put('V/Open.md', 'four');
  await put('Way/Inner/Shut/Low.md', 'five');
  await open();

  await check('a private note, and a private folder, keep their rules under another name', async () => {
    await shut('note:V/Secret.md');
    await shut('note-folder:V/Shut');
    await shut('note-folder:Way/Inner/Shut');
    await known('V/Secret.md', 'V/Shut/In.md', 'V/Shut/Deep/Down.md', 'Way/Inner/Shut/Low.md');
    await move('V/Secret.md', 'V/Other.md');
    await move('V/Shut', 'V/Elsewhere');
    await move('Way', 'Path');
    await are({ 'V/Other.md': true, 'V/Elsewhere/In.md': true, 'V/Elsewhere/Deep/Down.md': true, 'Path/Inner/Shut/Low.md': true, 'V/Open.md': false }, 'Renamed');
    await are({ 'V/Elsewhere/New.md': true, 'Path/Inner/Shut/New.md': true, 'Path/Inner/New.md': false, 'V/New.md': false }, 'What is written there later');
    const { items } = await ask('GET', '/api/privacy/exclusions');
    assert.deepEqual(items.map((x) => x.ref).sort(), ['note-folder:Path/Inner/Shut', 'note-folder:V/Elsewhere', 'note:V/Other.md'], 'One rule each');
  });

  await check('a note that is taken out of a private folder, written in and renamed, or copied, stays private', async () => {
    await known('V/Elsewhere/In.md', 'V/Other.md');
    await move('V/Elsewhere/In.md', 'V/Taken out.md');
    await are({ 'V/Taken out.md': true, 'V/Elsewhere/Deep/Down.md': true }, 'Taken out');
    await fs.appendFile(at('V/Taken out.md'), 'One more line.\n');
    await known('V/Taken out.md');
    await move('V/Taken out.md', 'Path/Third name.md');
    await are({ 'Path/Third name.md': true }, 'Written in, then renamed');
    await fs.copyFile(at('V/Other.md'), at('V/A copy.md'));
    await are({ 'V/A copy.md': true, 'V/Other.md': true }, 'Copied');
  });

  await check('what you open stays open, and what you move in the app is as private as its new place', async () => {
    await ask('DELETE', '/api/privacy/exclusions?ref=note:V/A copy.md');
    await are({ 'V/A copy.md': false, 'V/Other.md': true }, 'Opened');
    await put('V/Elsewhere/Going.md', 'six');
    await known('V/Elsewhere/Going.md');
    await ask('POST', '/api/notes/move', { from: 'V/Elsewhere/Going.md', to: 'V/Gone.md' });
    await put('V/Short.md', 'seven');
    await until(async () => assert.ok(JSON.parse(await fs.readFile(path.join(dir, '.alexandria', 'note-prints.json'), 'utf8')).seen.includes('V/Short.md')), 'Seen');
    await are({ 'V/Gone.md': false, 'V/A copy.md': false, 'V/Short.md': false }, 'Moved in the app');
  });

  await check('an agent outside that asks while the app is closed is told nothing of them either', async () => {
    await known('V/Other.md', 'V/Elsewhere/Deep/Down.md');
    await srv.close();
    const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
    const told = async () => {
      const said = JSON.stringify((await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_archive', arguments: { query: 'quince' } } })).result);
      return ['one', 'three', 'four'].filter((what) => said.includes(`quince of ${what},`));
    };
    try {
      await fs.rm(at('V/A copy.md'));
      await move('V/Other.md', 'Renamed.md');
      await move('V/Elsewhere', 'Moved');
      // Its index follows the files a moment later.
      await until(async () => assert.deepEqual(await told(), ['four']), 'The open one is found');
      for (let i = 0; i < 15; i += 1) {
        assert.deepEqual(await told(), ['four'], 'Renamed before it asked, or while it asks');
        if (i === 5) await move('Renamed.md', 'Again.md');
        await new Promise((r) => setTimeout(r, 60));
      }
      // What cannot be learnt keeps every note closed.
      const locks = path.join(dir, '.alexandria', 'locks');
      await fs.rm(locks, { recursive: true, force: true });
      await fs.writeFile(locks, '');
      await move('Again.md', 'Last.md');
      assert.deepEqual(await told(), [], 'Nothing can be learnt');
      await fs.rm(locks);
      await until(async () => assert.deepEqual(await told(), ['four']), 'Learnt later');
    } finally {
      await mcp.close?.();
      await open();
    }
    await are({ 'Last.md': true, 'Moved/Deep/Down.md': true, 'V/Open.md': false }, 'With the app again');
  });

  await check('renamed while nothing runs, they are known when the app starts', async () => {
    await known('Last.md', 'Moved/Deep/Down.md');
    await srv.close();
    await move('Last.md', 'Overnight.md');
    await move('Moved', 'V/Night');
    await open();
    await are({ 'Overnight.md': true, 'V/Night/Deep/Down.md': true, 'V/Open.md': false }, 'After the start');
  });
} finally {
  await srv?.close().catch(() => {});
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
if (failed) process.exitCode = 1;

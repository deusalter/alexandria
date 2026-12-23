#!/usr/bin/env node
// After a move from Obsidian with nothing opened to agents, what another program puts among the notes later is private too:
// a new file at the top, a new folder, a folder with another name. Made-up vaults only.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { setExclusion } from '../server/memory/index.mjs';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { importObsidianVault } from '../server/notes/obsidian.mjs';
import { readPrivacyDoc, setFolderAgentAccess, setFoldersAgentAccess } from '../server/notes/privacy.mjs';
import { moveNoteOrFolder } from '../server/notes/store.mjs';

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

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-to-come-'));
const put = async (root, rel, word) => {
  const file = path.join(root, rel);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `# ${path.basename(rel, '.md')}\n\nThe ${word} quince stood by the wall for a very long time.\n`);
};
/** An archive with its server, and a vault of three notes to move in: one at the top, one in a folder, one deeper. */
const made = async (name, run) => {
  const dir = path.join(tmp, name),
    vault = path.join(tmp, `${name}-vault`),
    notes = path.join(dir, 'memory', 'notes');
  await fs.mkdir(notes, { recursive: true });
  await put(vault, 'Topaz.md', 'first');
  await put(vault, 'Garnet/Opal.md', 'second');
  await put(vault, 'Garnet/Deep/Beryl.md', 'third');
  let srv = null;
  const start = async () => (srv = await startServer({ archiveDir: dir, port: 0 }));
  const move = (folders = []) => importObsidianVault(dir, { vaultPath: vault, folders: [{ path: '', action: 'notes' }, ...folders] });
  /** What an agent can search for and read, by the words of the notes; it has to be so again and again for a while. */
  const reads = async () => {
    const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
    const tool = async (tool, args) => JSON.stringify(await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }));
    const found = await tool('search_archive', { query: 'quince wall' }),
      out = new Set([...found.matchAll(/The (\w+) quince/g)].map((m) => m[1]));
    for (const rel of (await fs.readdir(notes, { recursive: true })).filter((x) => x.endsWith('.md'))) {
      const word = /The (\w+) quince/.exec(await tool('read_passage', { ref: `note:${rel.replaceAll('\\', '/')}` }));
      if (word) out.add(word[1]);
    }
    await mcp.close?.();
    return [...out].sort().join(' ');
  };
  try {
    await run({ dir, vault, notes, start, move, reads });
  } finally {
    await srv?.close();
    closeNoteIndex(dir);
    closeArchiveIndex(dir);
  }
};
const scopes = async (dir) => (await readPrivacyDoc(dir)).items.filter((x) => x.ref.startsWith('all:')).map((x) => x.ref).join(' ');

try {
  await check('all moved in private: a folder renamed, a note taken to the top, a new note and a new folder stay private', () =>
    made('all', async ({ dir, notes, start, move, reads }) => {
      await move();
      await start();
      assert.equal(await reads(), '');
      await fs.rename(path.join(notes, 'Garnet'), path.join(notes, 'Agate'));
      assert.equal(await reads(), '');
      await fs.rename(path.join(notes, 'Agate', 'Opal.md'), path.join(notes, 'Onyx.md'));
      await put(dir, 'memory/notes/Pearl.md', 'fourth');
      await put(dir, 'memory/notes/Amber/Pearl.md', 'fifth');
      assert.equal(await reads(), '');
    }));

  await check('a folder you open afterwards is open, with its folders; the rest stays private', () =>
    made('open', async ({ dir, notes, start, move, reads }) => {
      await move();
      await put(dir, 'memory/notes/Amber/Pearl.md', 'fifth');
      await start();
      await setFolderAgentAccess(dir, 'Amber', true);
      assert.equal(await reads(), 'fifth');
      await setFolderAgentAccess(dir, 'Garnet', true);
      assert.equal(await reads(), 'fifth second');
      await setFolderAgentAccess(dir, 'Garnet', false);
      assert.equal(await reads(), 'fifth');
      await put(notes, 'Amber/Coral.md', 'sixth');
      assert.equal(await reads(), 'fifth sixth');
    }));

  await check('a folder opened with all in it: closed again, or moved into a private one, what was in it is private', () =>
    made('inner', async ({ dir, start, move, reads }) => {
      await move();
      await start();
      const open = () => setFoldersAgentAccess(dir, ['Garnet/Deep', 'Garnet'].map((folder) => ({ folder, allowAgents: true })));
      await open();
      assert.equal(await reads(), 'second third');
      assert.deepEqual((await readPrivacyDoc(dir)).allow.map((x) => x.ref), ['note-folder:Garnet']);
      await setFolderAgentAccess(dir, 'Garnet', false);
      assert.equal(await reads(), '');
      await open();
      await put(dir, 'memory/notes/Secret/Key.md', 'key');
      await moveNoteOrFolder(dir, 'Garnet/Deep', 'Secret/Deep');
      assert.equal(await reads(), 'second');
      // One folder inside a private one, opened by itself, is still open by itself.
      await setFolderAgentAccess(dir, 'Secret/Deep', true);
      assert.equal(await reads(), 'second third');
    }));

  await check('a link between two open notes keeps its name, one to a private note does not', () =>
    made('links', async ({ dir, notes, start, move }) => {
      await move();
      await fs.mkdir(path.join(notes, 'Amber'));
      await fs.writeFile(path.join(notes, 'Amber', 'Pearl.md'), '# Pearl\n\nBeside [[Coral]] and [[Topaz]] and [[Garnet/Opal]].\n');
      await fs.writeFile(path.join(notes, 'Amber', 'Coral.md'), '# Coral\n\nWords.\n');
      await setFolderAgentAccess(dir, 'Amber', true);
      await start();
      const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
      let said = '';
      // While the app has not read where a link leads, its name is hidden as well.
      for (const end = Date.now() + 8000; !said.includes('[[Coral]]') && Date.now() < end; await new Promise((r) => setTimeout(r, 60))) {
        said = JSON.stringify(await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_passage', arguments: { ref: 'note:Amber/Pearl.md' } } }));
        assert.doesNotMatch(said, /topaz|opal|garnet/i);
      }
      await mcp.close?.();
      assert.match(said, /\[\[Coral\]\]/);
      assert.doesNotMatch(said, /topaz|opal|garnet/i);
    }));

  await check('everything opened before the move: what is there stays open, what comes is private', () =>
    made('every', async ({ dir, notes, start, move, reads }) => {
      await put(notes, 'Harbour/Lamp.md', 'lamp');
      await setExclusion(dir, 'all:notes');
      await setFolderAgentAccess(dir, '', true);
      await move();
      await start();
      assert.equal(await reads(), 'lamp');
      await put(notes, 'Pearl.md', 'fourth');
      assert.equal(await reads(), 'lamp');
    }));

  await check('notes that agents could read before the move can still be read, also what comes to their folder', () =>
    made('before', async ({ dir, notes, start, move, reads }) => {
      await put(notes, 'Mine.md', 'own');
      await put(notes, 'Harbour/Deep/Lamp.md', 'lamp');
      await put(notes, 'Harbour/Shut/Diary.md', 'diary');
      await setFolderAgentAccess(dir, 'Harbour/Shut', false);
      await move();
      await start();
      assert.equal(await reads(), 'lamp own');
      await put(notes, 'Harbour/Boat.md', 'boat');
      await put(notes, 'Pearl.md', 'fourth');
      assert.equal(await reads(), 'boat lamp own');
    }));

  await check('something of the move opened to agents: no rule for all', () =>
    made('some', async ({ dir, move }) => {
      await move([{ path: 'Garnet', action: 'notes', allowAgents: true }]);
      assert.equal(await scopes(dir), '');
    }));

  await check('moved in again: a rule for all that you took away does not come back, and nothing you opened is closed', () =>
    made('again', async ({ dir, notes, start, move, reads }) => {
      await move();
      assert.equal(await scopes(dir), 'all:linked-notes');
      await put(notes, 'Amber/Pearl.md', 'fifth');
      await setFolderAgentAccess(dir, 'Amber', true);
      await move();
      assert.equal(await scopes(dir), 'all:linked-notes');
      await start();
      assert.equal(await reads(), 'fifth');
      await setExclusion(dir, 'all:linked-notes', false);
      await move();
      assert.equal(await scopes(dir), '');
    }));

  await check('the app stops in the middle of a move: the rule is there, and one you took away since does not come back', () =>
    made('stopped', async ({ dir, vault, move }) => {
      const from = JSON.stringify(new URL('../server/notes/obsidian.mjs', import.meta.url).href);
      const code = `import { importObsidianVault } from ${from};
        await importObsidianVault(${JSON.stringify(dir)}, { vaultPath: ${JSON.stringify(vault)}, folders: [{ path: '', action: 'notes' }], onProgress: (p) => { if (p.done > 0) process.exit(137); } });`;
      const ended = await new Promise((done) => spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: 'ignore' }).on('close', done));
      assert.equal(ended, 137, 'the move was not stopped');
      assert.equal(await scopes(dir), 'all:linked-notes');
      await setExclusion(dir, 'all:linked-notes', false);
      await move();
      assert.equal(await scopes(dir), '');
    }));

  await check('a vault without a linked note leaves the notes as they are', () =>
    made('days', async ({ dir, vault, move }) => {
      await fs.rm(path.join(vault, 'Topaz.md'));
      await move([{ path: 'Garnet', action: 'exclude' }]);
      assert.equal(await scopes(dir), '');
    }));
} finally {
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
if (failed) process.exitCode = 1;

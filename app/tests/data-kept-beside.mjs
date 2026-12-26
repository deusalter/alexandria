#!/usr/bin/env node
// An earlier day that you keep beside a page has the rules of that page.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { captureArchiveSnapshot, restorePageVersion } from '../server/history/engine.mjs';
import { isExcluded, setExclusion } from '../server/memory/privacy.mjs';
import { idsOfEntries } from '../server/sync/pages.mjs';
import { isNoteAllowedForAgents, setEntityAgentAccess } from '../server/notes/privacy.mjs';

let failed = 0;
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-kept-beside-'));
async function check(name, fn) {
  try {
    const dir = path.join(root, String(Math.random()).slice(2));
    await ensureArchiveLayout(dir);
    await fn(dir, async (rel, words) => { await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true }); await fs.writeFile(path.join(dir, rel), words); });
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  }
}
/** The page as it was on a first day, kept beside the one of today. */
async function beside(dir, put, rel, was, is) {
  await put(rel, was);
  const { id } = await captureArchiveSnapshot(dir, { checkpoint: true, name: 'First' });
  await put(rel, is);
  return (await restorePageVersion(dir, { relPath: rel, versionId: `snap:${id}`, mode: 'keep-both' })).createdPath;
}

try {
  for (const [ref, kind, allowed] of [['note:S/Own.md', 'linked-note', false], ['note-folder:S', 'note-folder', false], ['note:S/Other.md', 'linked-note', true]]) {
    await check(`a note, with a rule for ${ref}`, async (dir, put) => {
      await setEntityAgentAccess(dir, [{ ref, kind, label: ref, allowAgents: false }]);
      const made = await beside(dir, put, 'memory/notes/S/Own.md', 'One.\n', 'Two.\n');
      assert.equal(await fs.readFile(path.join(dir, made), 'utf8'), 'One.\n');
      assert.equal(await isNoteAllowedForAgents(dir, made.slice('memory/notes/'.length)), allowed);
    });
  }
  const ids = async (dir) => new Map([...(await idsOfEntries(path.join(dir, 'memory', 'yours'))).given].map(([id, x]) => [`memory/yours/${x.file}`, id]));
  for (const closed of [true, false]) for (const says of [true, false]) {
    await check(`a day of the daybook that ${says ? 'says its id' : 'says no id'}, ${closed ? 'private' : 'open'}`, async (dir, put) => {
      const entry = (words) => `---\n${says ? 'id: h-2026-12-08\n' : ''}date: 2026-12-08\ntitle: 8 December 2026\n---\n\n${words}\n`, rel = 'memory/yours/2026-12-08.md';
      await put(rel, entry('One.'));
      const id = (await ids(dir)).get(rel);
      if (closed) await setExclusion(dir, id, true);
      const made = await beside(dir, put, rel, entry('One.'), entry('Two.')), now = await ids(dir);
      assert.ok(now.get(made) && now.get(rel) && now.get(made) !== now.get(rel), `their ids: ${now.get(made)}, ${now.get(rel)}`);
      assert.deepEqual([await isExcluded(dir, now.get(rel)), await isExcluded(dir, now.get(made))], [closed, closed]);
    });
  }
} finally {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log(`failed: ${failed}`);
if (failed) process.exit(1);

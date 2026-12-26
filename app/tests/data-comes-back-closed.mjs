#!/usr/bin/env node
// A private note that was thrown away is private again when it comes back, whichever way it comes: out of the trash, by one of
// its days, beside another, or with all of the archive. Also when another had its name meanwhile, and its rule went elsewhere.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mock } from 'node:test';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { captureArchiveSnapshot, forgetHistoryPaths, listPageHistory, restorePageVersion } from '../server/history/engine.mjs';
import { restoreArchiveToDaySafe } from '../server/history/restore.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { isNoteAllowedForAgents, setEntityAgentAccess } from '../server/notes/privacy.mjs';
import { createNote, listTrash, moveNoteOrFolder, restoreTrash, trashPath } from '../server/notes/store.mjs';
import { lookForYours } from '../server/written-over.mjs';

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
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-comes-back-closed-')), N = 'memory/notes/';
const at = (day, hour = 9) => mock.timers.setTime(Date.parse(`2026-12-0${day}T${String(hour).padStart(2, '0')}:00:00`));
mock.timers.enable({ apis: ['Date'], now: 0 });
let count = 0;
async function archive() {
  const dir = path.join(root, String(++count)), abs = (name) => path.join(dir, 'memory', 'notes', ...name.split('/'));
  await ensureArchiveLayout(dir);
  return {
    dir,
    abs,
    write: async (name, words) => { await fs.mkdir(path.dirname(abs(name)), { recursive: true }); await fs.writeFile(abs(name), words); },
    /** Every note that says this. */
    saying: async (words) => {
      const out = [];
      for (const e of await fs.readdir(abs('.'), { recursive: true, withFileTypes: true })) {
        const file = path.join(e.parentPath, e.name);
        if (e.isFile() && (await fs.readFile(file, 'utf8')) === words) out.push(path.relative(abs('.'), file).replaceAll(path.sep, '/'));
      }
      return out;
    },
  };
}
const close = (dir, ref) => setEntityAgentAccess(dir, [{ ref, kind: ref.split(':')[0] === 'note' ? 'linked-note' : 'note-folder', label: ref, allowAgents: false }]);

// How it was private, and how it went.
const WENT = {
  'by itself, with a rule of its own': async (a) => { await close(a.dir, 'note:T/Bell.md'); return 'T/Bell.md'; },
  'by itself, out of a private folder': async (a) => { await close(a.dir, 'note-folder:T'); return 'T/Bell.md'; },
  'with its folder, with a rule of its own': async (a) => { await close(a.dir, 'note:T/Bell.md'); return 'T'; },
  'with its private folder': async (a) => { await close(a.dir, 'note-folder:T'); return 'T'; },
};
// What came of its name.
const SINCE = {
  'nothing since': async () => {},
  'another has its name': async (a) => { await a.write('T/Bell.md', 'lamp\n'); await captureArchiveSnapshot(a.dir, { auto: true }); },
  'another had its name, and the folder has a new one': async (a) => { await a.write('T/Bell.md', 'lamp\n'); await captureArchiveSnapshot(a.dir, { auto: true }); at(2, 20); await moveNoteOrFolder(a.dir, 'T', 'U'); },
};
const byDay = (on, mode) => (a, id) => restorePageVersion(a.dir, { relPath: `${N}T/Bell.md`, versionId: `snap:${id}`, mode, ...(on ? { on: `snap:${id}` } : {}) });
const WAYS = {
  'out of the trash': async (a) => restoreTrash(a.dir, (await listTrash(a.dir)).items.at(-1).id),
  'by its day': byDay(true, 'replace'),
  'by its day, beside': byDay(true, 'keep-both'),
  'by its day, as its name is now': byDay(false, 'replace'),
  'by its day, beside, as its name is now': byDay(false, 'keep-both'),
  'with all of the archive': async (a, id) => restoreArchiveToDaySafe(a.dir, id),
};

try {
  for (const [went, go] of Object.entries(WENT)) for (const [since, then] of Object.entries(SINCE)) {
    await check(`a private note that went ${went}; ${since}`, async () => {
      const open = [];
      for (const [way, back] of Object.entries(WAYS)) {
        const a = await archive();
        at(1); await a.write('T/Bell.md', 'bell\n'); await a.write('T/Rope.md', 'rope\n'); await a.write('Sea.md', 'sea\n');
        const top = await go(a), { id } = await captureArchiveSnapshot(a.dir, { auto: true });
        at(1, 20); await trashPath(a.dir, top);
        at(2); await then(a);
        at(3); await back(a, id);
        const its = await a.saying('bell\n');
        assert.ok(its.length, `${way}: it is back`);
        for (const name of its) if (await isNoteAllowedForAgents(a.dir, name)) open.push(`${way}: ${name}`);
        if (!(await isNoteAllowedForAgents(a.dir, 'Sea.md'))) open.push(`${way}: Sea.md is closed too`);
      }
      assert.deepEqual(open, []);
    });
  }

  await check('forgetting a note that is gone leaves what is remembered of the one that has its name now', async () => {
    const a = await archive(), words = 'The gulls came in over the harbour wall before the rain began.\n';
    at(1); await a.write('Untitled.md', 'bell\n'); const { id } = await captureArchiveSnapshot(a.dir, { auto: true }); at(1, 20); await trashPath(a.dir, 'Untitled.md');
    at(2); await createNote(a.dir, { path: 'Untitled.md', content: words });
    at(2, 12); await forgetHistoryPaths(a.dir, { relPath: `${N}Untitled.md`, on: `snap:${id}` });
    at(2, 13); await a.write('Untitled.md', 'Another program wrote this.\n'); await lookForYours(a.dir, a.abs('.'));
    const { versions } = await listPageHistory(a.dir, { relPath: `${N}Untitled.md` });
    assert.deepEqual(versions.map((v) => v.source), ['trash'], 'what you wrote there last is kept');
  });
} finally {
  mock.timers.reset();
  await closeAllNoteIndexes?.();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log(`failed: ${failed}`);
if (failed) process.exit(1);

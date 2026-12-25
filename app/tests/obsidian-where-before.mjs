#!/usr/bin/env node
// Moving in from Obsidian again: each folder is proposed where you sent it the last time, so that nothing comes twice and what you left behind stays there.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { dryRunObsidianVault } from '../server/notes/obsidian-scan.mjs';
import { importObsidianVault } from '../server/notes/obsidian.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-where-before-')), vault = path.join(tmp, 'vault'), archive = path.join(tmp, 'archive');
const put = (f) => { fs.mkdirSync(path.dirname(path.join(vault, f)), { recursive: true }); fs.writeFileSync(path.join(vault, f), `Words of ${f}\n`); };
for (const f of ['Home.md', 'Thoughts/Rain.md', 'Thoughts/Wind.md', 'Daily/2026-11-19.md', 'Daily/2026-11-20.md', 'Tales/01 Morning.md', 'Tales/02 Noon.md', 'Tales/03 Night.md', 'Books/Dune.md', 'Secret/Mine.md', 'Secret/Deep/More.md']) put(f);
fs.mkdirSync(archive);
const look = () => dryRunObsidianVault(archive, { vaultPath: vault });
const to = (dry) => Object.fromEntries(dry.folders.map((f) => [f.path, f.suggest]));
const move = (where) => importObsidianVault(archive, { vaultPath: vault, folders: Object.entries(where).map(([p, action]) => ({ path: p, action })) });
let failed = 0;
try {
  assert.deepEqual(to(await look()), { '': 'notes', Books: 'sources', Daily: 'daybook', Secret: 'notes', 'Secret/Deep': 'notes', Tales: 'manuscript', Thoughts: 'notes' });
  await move({ '': 'notes', Books: 'notes', Daily: 'notes', Secret: 'exclude', Tales: 'notes', Thoughts: 'daybook' });
  put('Later/01 One.md'); put('Later/02 Two.md'); put('Later/03 Three.md'); put('Secret/New.md');
  const dry = await look(), now = to(dry);
  assert.deepEqual(now, { '': 'notes', Books: 'notes', Daily: 'notes', Later: 'manuscript', Secret: 'exclude', 'Secret/Deep': 'exclude', Tales: 'notes', Thoughts: 'daybook' });
  const report = await move(now);
  assert.deepEqual([report.copied, report.updated, report.unchanged, report.excluded, report.errors], [3, 0, 9, 3, []]);
  console.log('PASS each folder is proposed where it went before, and a new one by what is in it');
} catch (e) {
  failed++;
  console.log('FAIL ' + String(e.stack).slice(0, 900));
} finally {
  await closeNoteIndex(archive);
  await closeArchiveIndex(archive);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);

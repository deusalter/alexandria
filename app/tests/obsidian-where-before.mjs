#!/usr/bin/env node
// Moving in from Obsidian again: each folder is proposed where what is in it went before, so that nothing comes twice.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { dryRunObsidianVault } from '../server/notes/obsidian-scan.mjs';
import { importObsidianVault } from '../server/notes/obsidian.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-where-before-')), vault = path.join(tmp, 'vault'), archive = path.join(tmp, 'archive');
const put = (f, text = `Words of ${f}\n`) => { fs.mkdirSync(path.dirname(path.join(vault, f)), { recursive: true }); fs.writeFileSync(path.join(vault, f), text); };
for (const f of ['Home.md', 'Thoughts/Rain.md', 'Thoughts/Wind.md', 'Daily/2026-11-19.md', 'Daily/2026-11-20.md', 'Tales/Chapter 1 Morning.md', 'Tales/Chapter 2 Noon.md', 'Tales/Chapter 3 Night.md', 'Secret/Mine.md', 'Secret/Deep/More.md']) put(f);
put('Books/Dune.md', '---\nsource: https://example.org/dune\n---\nWords of Books/Dune.md\n');
fs.mkdirSync(archive);
const look = () => dryRunObsidianVault(archive, { vaultPath: vault });
const to = (dry) => Object.fromEntries(dry.folders.map((f) => [f.path, f.suggest]));
const move = (where) => importObsidianVault(archive, { vaultPath: vault, folders: Object.entries(where).map(([p, action]) => ({ path: p, action })) });
let failed = 0;
try {
  assert.deepEqual(to(await look()), { '': 'notes', Books: 'sources', Daily: 'daybook', Secret: 'notes', 'Secret/Deep': 'notes', Tales: 'manuscript', Thoughts: 'notes' });
  await move({ '': 'notes', Books: 'notes', Daily: 'notes', Secret: 'exclude', Tales: 'notes', Thoughts: 'daybook' });
  put('Later/Chapter 1 One.md'); put('Later/Chapter 2 Two.md'); put('Later/Chapter 3 Three.md'); put('Secret/New.md');
  const dry = await look(), now = to(dry);
  assert.deepEqual(now, { '': 'notes', Books: 'notes', Daily: 'notes', Later: 'manuscript', Secret: 'notes', 'Secret/Deep': 'notes', Tales: 'notes', Thoughts: 'daybook' });
  const report = await move(now);
  assert.deepEqual([report.copied, report.updated, report.unchanged, report.excluded, report.errors], [6, 0, 9, 0, []]);
  // As the page sends it: only the folders that go elsewhere than the one they are in.
  const short = async () => {
    const chosen = new Map(), at = (p) => { for (let f = p; ; f = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '') { if (chosen.has(f)) return chosen.get(f); if (!f) return 'notes'; } };
    for (const f of (await look()).folders) if (f.suggest !== at(f.path)) chosen.set(f.path, f.suggest);
    if (!chosen.has('')) chosen.set('', 'notes');
    return move(Object.fromEntries(chosen));
  };
  for (const day of ['21', '22', '23']) {
    put(`Daily/2026-11-${day}.md`);
    const again = await short();
    assert.deepEqual([again.copied, again.daybookEntries, again.conflicts, again.errors], [1, 0, [], []], day);
    assert.equal(to(await look()).Daily, 'notes', day);
  }
  // Loose notes that went to your days, a folder kept as proposed that gets numbered notes, and a novel with a picture beside its parts.
  const other = path.join(tmp, 'other');
  fs.renameSync(vault, path.join(tmp, 'first'));
  fs.mkdirSync(other);
  for (const f of ['Papers/a.pdf', 'Papers/b.pdf', 'Papers/1.png', 'Papers/2.png', 'Papers/3.png', 'Life/Daily/2026-01-01.md', 'Life/Daily/2026-01-02.md', 'Rain.md', 'Slips/Thought.md', 'Slips/Another.md', 'Novel/map.png', 'Novel/Part one/01 Bell.md', 'Novel/Part one/02 Rope.md', 'Novel/Part one/03 Tide.md']) put(f);
  const archive2 = other, look2 = () => dryRunObsidianVault(archive2, { vaultPath: vault });
  fs.mkdirSync(archive2, { recursive: true });
  await importObsidianVault(archive2, { vaultPath: vault, folders: [{ path: '', action: 'daybook' }, { path: 'Slips', action: 'notes' }, { path: 'Papers', action: 'sources' }, { path: 'Life', action: 'notes' }, { path: 'Life/Daily', action: 'daybook' }, { path: 'Novel', action: 'manuscript' }] });
  for (const n of ['01 One', '02 Two', '03 Three', '04 Four']) put(`Slips/${n}.md`);
  put('Novel/Part one/04 Lamp.md'); put('Papers/4.png'); put('Life/Idea.md');
  assert.deepEqual(to(await look2()), { '': 'daybook', Life: 'notes', 'Life/Daily': 'daybook', Papers: 'sources', Novel: 'manuscript', 'Novel/Part one': 'manuscript', Slips: 'notes' });
  await closeNoteIndex(archive2);
  await closeArchiveIndex(archive2);
  // Papers, web pages and pictures beside days, chapters and books: more of them than of the others, look after look.
  const beside = path.join(tmp, 'beside');
  fs.renameSync(vault, path.join(tmp, 'other vault'));
  fs.mkdirSync(beside);
  for (const f of ['Home.md', 'Daily/2026-01-01.md', 'Daily/2026-01-02.md', 'Daily/a.pdf', 'Daily/a.html', 'Daily/b.html', 'Daily/c.html', 'Novel/01 Bell.md', 'Novel/02 Rope.md', 'Novel/03 Tide.md', ...[1, 2, 3, 4].map((n) => `Novel/${n}.pdf`), 'Books/a.pdf', ...[1, 2, 3].map((n) => `Books/${n}.png`), 'Scans/a.pdf', 'Life/Days/2026-02-01.md', 'Life/Days/2026-02-02.md']) put(f);
  const looks = () => dryRunObsidianVault(beside, { vaultPath: vault });
  const send = async (more = {}) => {
    const where = { ...to(await looks()), ...more };
    return importObsidianVault(beside, { vaultPath: vault, folders: Object.entries(where).map(([p, action]) => ({ path: p, action })) });
  };
  await send({ Scans: 'notes', Novel: 'manuscript' });
  for (const n of [3, 4, 5]) {
    for (const f of [`Daily/2026-01-0${n}.md`, `Daily/${n}.pdf`, `Daily/${n}x.pdf`, `Novel/0${n + 1} More.md`, `Novel/${n}x.pdf`, `Books/${n}x.png`, `Scans/${n}.pdf`]) put(f);
    if (n === 3) put('Life/Idea.md');
    assert.deepEqual(to(await looks()), { '': 'notes', Books: 'sources', Daily: 'daybook', Life: 'notes', 'Life/Days': 'daybook', Novel: 'manuscript', Scans: 'notes' }, `look ${n}`);
    const got = await send();
    assert.deepEqual([got.copied, got.conflicts, got.errors], [n === 3 ? 8 : 7, [], []], `look ${n}`);
  }
  await closeNoteIndex(beside);
  await closeArchiveIndex(beside);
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

// Ordinary notes can be checked side by side without missing a damaged
// page, dropping a conflict or reading a clean body a second time.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-inspect-'));
const folder = path.join(root, 'memory', 'notes', 'Bay');
const read = fs.readFile;
const scan = () => reconcileSyncArchive(root, { autoMerge: true, cleanCache: false, force: true });
try {
  await fs.mkdir(folder, { recursive: true });
  const originals = new Map();
  for (let i = 0; i < 27; i++) originals.set('Station' + i + '.md', Buffer.from('On the shore ' + i));
  originals.set('Broken.md', Buffer.from([0xed, 0xa0]));
  originals.set('Choice.md', Buffer.from('<<<<<<< HEAD\nIsland\n=======\nChannel\n>>>>>>> Other\n'));
  for (const [name, bytes] of originals) await fs.writeFile(path.join(folder, name), bytes);
  const seen = [];
  let reading = 0, most = 0;
  fs.readFile = async (file, ...args) => {
    if (path.dirname(String(file)) !== folder) return read.call(fs, file, ...args);
    seen.push(path.basename(file));
    most = Math.max(most, ++reading);
    try {
      await new Promise(resolve => setImmediate(resolve));
      return await read.call(fs, file, ...args);
    } finally { reading--; }
  };
  const first = await scan();
  assert.ok(most > 1 && most <= 8, 'bounded overlapping reads');
  assert.deepEqual(seen.sort(), [...originals.keys()].sort());
  assert.deepEqual(first.status.incomplete.map(x => x.relPath), ['memory/notes/Bay/Broken.md']);
  assert.deepEqual(first.conflicts.map(x => x.relPath), ['memory/notes/Bay/Choice.md']);
  seen.length = 0;
  await scan();
  assert.deepEqual(seen.sort(), ['Broken.md', 'Choice.md']);
  for (const [name, bytes] of originals) assert.deepEqual(await read(path.join(folder, name)), bytes);
  console.log('failed: 0');
} finally {
  fs.readFile = read;
  await fs.rm(root, { recursive: true, force: true, maxRetries: 4 });
}

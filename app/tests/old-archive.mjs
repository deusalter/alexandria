// An archive made before the rename (memory/her) opens with every entry in place.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout, loadArchive } from '../server/archive.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-old-'));
const old = path.join(dir, 'memory', 'her'), now = path.join(dir, 'memory', 'yours');
const entry = (title, body) => `---\nid: h-2020-01-0${body.length % 9}\ndate: 2020-01-01\ntitle: ${title}\n---\n\n${body}`;
try {
  fs.mkdirSync(path.join(old, 'scans'), { recursive: true });
  fs.writeFileSync(path.join(old, '2020-01-01-first.md'), entry('First', 'Salt.'));
  fs.writeFileSync(path.join(old, '2020-01-02-second.md'), entry('Second', 'Tide tables.'));
  fs.writeFileSync(path.join(old, 'scans', 'page.txt'), 'kept');
  // A move cut short last time: one name is already taken in the new folder.
  fs.mkdirSync(now, { recursive: true });
  fs.writeFileSync(path.join(now, '2020-01-01-first.md'), entry('Written since', 'Another day entirely.'));

  await ensureArchiveLayout(dir);
  await ensureArchiveLayout(dir);
  assert.equal(fs.existsSync(old), false, 'the old folder is gone once it is empty');
  assert.deepEqual(fs.readdirSync(now).sort(), ['2020-01-01-first-2.md', '2020-01-01-first.md', '2020-01-02-second.md', 'scans']);
  assert.equal(fs.readFileSync(path.join(now, '2020-01-01-first-2.md'), 'utf8'), entry('First', 'Salt.'), 'not a byte changes');
  assert.equal(fs.readFileSync(path.join(now, 'scans', 'page.txt'), 'utf8'), 'kept');
  const { memories } = await loadArchive(dir);
  assert.deepEqual(memories.map((m) => m.title).sort(), ['First', 'Second', 'Written since']);
  console.log('PASS an old archive opens with every entry');
} catch (e) { console.log('FAIL old archive: ' + e.message); process.exitCode = 1; }
finally { fs.rmSync(dir, { recursive: true, force: true }); }
console.log(`failed: ${process.exitCode ? 1 : 0}`);

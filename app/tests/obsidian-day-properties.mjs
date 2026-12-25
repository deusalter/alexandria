#!/usr/bin/env node
// Moving in from Obsidian: the properties of a daily note come along at the head of its entry.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseFrontMatter } from '../server/front-matter.mjs';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { dryRunObsidianVault } from '../server/notes/obsidian-scan.mjs';
import { importObsidianVault } from '../server/notes/obsidian.mjs';

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log('PASS ' + name);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name} — ${String(e.stack || e).replace(/\s+/g, ' ').slice(0, 700)}`);
  }
};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-day-properties-'));
const vault = path.join(tmp, 'vault'), archive = path.join(tmp, 'archive'), days = path.join(archive, 'memory', 'yours');
const days1 = {
  '2026-11-19.md': '---\ntags: [daily, "garden"]\nmood: 4\n# how I slept\nsleep:\n  hours: 7.5\n  deep: yes\nweather: "rain, 4 degrees"\n---\n\nRain.\n',
  '2026-11-20.md': '---\nid: 20261120\ndate: 2026-11-20T08:30\ntitle: Peas\nkind: log\nvoice: hoarse\nturns:\n  - left\nsource: "[[Almanac]]"\nplace: Garden\n---\nSun.\n',
  '2026-11-21.md': '---\r\ndate: 2026-11-21\r\nmood: 5\r\n---\r\nWind.\r\n',
  '2026-11-22.md': '---\ntitle: >\n  Frost\nmood: 2\n---\nFrost.\n',
  '2026-11-23.md': '---\n---\nNothing over it.\n',
  '2026-11-24.md': 'No properties.\n',
};
for (const [name, text] of Object.entries(days1)) {
  fs.mkdirSync(path.join(vault, 'Daily'), { recursive: true });
  fs.writeFileSync(path.join(vault, 'Daily', name), text);
}
fs.mkdirSync(archive);
const move = () => importObsidianVault(archive, { vaultPath: vault, folders: [{ path: 'Daily', action: 'daybook' }] });
const fileOf = (date) => path.join(days, fs.readdirSync(days).find((n) => n.startsWith(date)));
const read = (date) => fs.readFileSync(fileOf(date), 'utf8');

try {
  await check('they stand under the lines of the app, as they were written', async () => {
    const report = await move();
    assert.deepEqual([report.daybookEntries, report.errors], [6, []]);
    assert.match(read('2026-11-19'), /\nkind: journal\ntags: \[daily, "garden"\]\nmood: 4\n# how I slept\nsleep:\n {2}hours: 7\.5\n {2}deep: yes\nweather: "rain, 4 degrees"\n---\n\n\nRain\.\n$/);
    assert.equal(read('2026-11-24'), '---\nid: h-2026-11-24\ndate: 2026-11-24\ntitle: 2026-11-24\nkind: journal\n---\n\nNo properties.\n');
    assert.match(read('2026-11-23'), /\nkind: journal\n---\n\nNothing over it\.\n$/);
  });
  await check('one that the app would take for its own has another name, and nothing is said twice', async () => {
    const text = read('2026-11-20'), { fm, body } = parseFrontMatter(text);
    assert.deepEqual(fm, { id: 'h-2026-11-20', date: '2026-11-20', title: 'Peas', kind: 'log', 'obsidian-id': '20261120', 'obsidian-date': '2026-11-20T08:30', 'obsidian-voice': 'hoarse', 'obsidian-turns': ['left'], 'obsidian-source': '[[Almanac]]', place: 'Garden' });
    assert.equal(body.trim(), 'Sun.');
    assert.equal(read('2026-11-21').match(/2026-11-21\r?\n/g).length, 3, read('2026-11-21'));
    assert.match(read('2026-11-21'), /\nmood: 5\r?\n---\n\nWind\.\r\n$/);
    assert.match(read('2026-11-22'), /\ntitle: Frost\nkind: journal\nmood: 2\n---\n/);
  });
  await check('days that came without them get them with the next move, and one you wrote in stays as it is', async () => {
    const record = path.join(archive, 'imports', 'obsidian.json'), doc = JSON.parse(fs.readFileSync(record, 'utf8'));
    const { files } = Object.values(doc.vaults)[0], { createHash } = await import('node:crypto');
    const before = {};
    for (const date of ['2026-11-19', '2026-11-20']) {
      const full = read(date), bare = full.replace(/(\nkind: \w+\n)[\s\S]*?\n---\n/, '$1---\n');
      assert.notEqual(bare, full);
      before[date] = full;
      fs.writeFileSync(fileOf(date), bare);
      const rec = files[`Daily/${date}.md`];
      delete rec.properties;
      rec.destSha256 = createHash('sha256').update(bare).digest('hex');
    }
    fs.writeFileSync(record, JSON.stringify(doc));
    fs.appendFileSync(fileOf('2026-11-20'), 'And beans.\n');
    const { totals } = await dryRunObsidianVault(archive, { vaultPath: vault });
    assert.deepEqual([totals.changed, totals.same], [1, 5], 'the page offers the copy');
    const yours = read('2026-11-20'), report = await move();
    assert.deepEqual([report.updated, report.unchanged, report.conflicts, report.errors], [1, 5, [], []]);
    assert.equal(read('2026-11-19'), before['2026-11-19']);
    assert.equal(read('2026-11-20'), yours);
    assert.equal((await move()).updated, 0);
  });
} finally {
  await closeNoteIndex(archive);
  await closeArchiveIndex(archive);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);

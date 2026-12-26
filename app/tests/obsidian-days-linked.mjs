#!/usr/bin/env node
// Moving in from Obsidian: a link to a day leads to the day, however it is written, and the report does not say that it leads nowhere.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { daysHere } from '../server/notes/days-here.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-obsidian-days-'));
const put = (dir, files) => {
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  return dir;
};
const vault = put(path.join(tmp, 'vault'), {
  'Daily/2026-11-19 Thursday.md': 'Rain.\n',
  'Daily/2026-11-20.md': 'Sun.\n',
  'Daily/2026-11-22 Garden log.md': 'Beans.\n',
  'Home.md': [
    '[[2026-11-19]], [[2026-11-19 Thursday]] and [[Daily/2026-11-19 Thursday|that day]]',
    '[[2026-11-20 Friday]] and [[2026-11-20#Evening]]',
    '[[2026-11-22 Garden log]] and [[2026-11-22]]',
    '[then](Daily/2026-11-20.md) and [there](Daily/2026-11-22%20Garden%20log.md)',
    '[[2026-11-20.markdown]] and ![put in](Daily/2026-11-22%20Garden%20log.md)',
    '![[2026-11-20]]',
    '[[2026-11-01]], [[2026-11-22 Kitchen log]], [away](Daily/2026-11-02.md) and [[Nobody]]',
  ].join('\n\n') + '\n',
});
const archive = path.join(tmp, 'archive');
fs.mkdirSync(archive);
const move = action => importObsidianVault(archive, { vaultPath: vault, folders: [{ path: '', action: 'notes' }, { path: 'Daily', action }] });
const nowhere = report => report.unresolved.map(x => x.link).sort();
const NONE = ['[[2026-11-01]]', '[[2026-11-22 Kitchen log]]', '[[Nobody]]', '[away](Daily/2026-11-02.md)'];

try {
  await check('only what has no day and no note is said to lead nowhere', async () => {
    const report = await move('daybook');
    assert.deepEqual([report.daybookEntries, report.errors], [3, []]);
    assert.deepEqual(nowhere(report), NONE);
    assert.equal(report.linksKept, 12);
  });
  await check('days that came with an earlier move count as well', async () => {
    fs.appendFileSync(path.join(vault, 'Home.md'), '\nOnce more: [[2026-11-19]].\n');
    const report = await move('exclude');
    assert.equal(report.updated, 1);
    assert.deepEqual(nowhere(report), NONE);
  });
  await check('of files made by hand those are days that the app shows as yours, by the names it gives them', async () => {
    put(path.join(archive, 'memory', 'yours'), {
      '2026-12-01.md': '---\nvoice: codex\n---\nNot yours.\n',
      '2026-12-02.md': '---\nturns:\n  - Said\n---\n',
      '2026-12-03-kitchen-log.md': 'Onions.\n',
      '2026-12-04.md': '---\nvoice: you\n---\nYours.\n',
    });
    const leads = await daysHere(archive);
    assert.deepEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-03 Kitchen log', '2026-12-03 kitchen-log', '2026-12-04'].filter(leads), ['2026-12-03', '2026-12-03 Kitchen log', '2026-12-04']);
  });
} finally {
  await closeNoteIndex(archive);
  await closeArchiveIndex(archive);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);

#!/usr/bin/env node
// What stands at the front of a chapter file's name is its number, or a day, a year or part of the title. Wherever the app
// asks for it the answer is the same.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { captureArchiveSnapshot, classifyHistoryPath, listPageHistory, restorePageVersion } from '../server/history/engine.mjs';
import { closeAllArchiveIndexes } from '../server/index-db.mjs';
import { getDraft, saveDraft } from '../server/manuscripts/draft.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { listSyncConflicts, resolveSyncConflict } from '../server/sync/engine.mjs';
import { classifyArchiveFile } from '../server/sync/names.mjs';
import { createManuscript } from '../server/writes.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.stack || err).replace(/\s+/g, ' ').trim().slice(0, 500)}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-front-'));
let made = 0;
/** A draft with these chapters, [[title, words]], numbered through, and files that you put beside them. */
async function draft(chapters, files = {}) {
  const dir = path.join(root, String((made += 1)));
  await ensureArchiveLayout(dir);
  const { manuscript: { id } } = await createManuscript(dir, { title: 'Coast' });
  const at = path.join(dir, 'manuscripts', id);
  await saveDraft(dir, id, {
    base: {},
    order: chapters.map(([title], i) => ({ n: i + 1, title })),
    texts: Object.fromEntries(chapters.map(([, words], i) => [String(i + 1).padStart(2, '0'), `${words}\n`])),
  });
  for (const [name, words] of Object.entries(files)) await fs.writeFile(path.join(at, name), `${words}\n`);
  const shown = async () => { const { manuscript, texts } = await getDraft(dir, id); return manuscript.chapters.map((c) => [c.title, Object.values(texts)[manuscript.chapters.indexOf(c)].text.trim()]); };
  return { dir, id, at, shown };
}

await check('a file that begins with a day, a year or a word leads to the draft, not to a chapter that is not there', () => {
  for (const [name, to] of [['02-rope.md', '/02'], ['2025-03-02-first.md', ''], ['0002-feb.md', ''], ['1st-march.md', ''], ['00-intro.md', ''], ['3.md', '/03'], ['epilogue.md', '']]) {
    assert.equal(classifyHistoryPath(`manuscripts/ms-coast/${name}`).openRoute, `#studio/ms-coast${to}`, name);
    assert.equal(classifyArchiveFile(`manuscripts/ms-coast/${name}`).openRoute, `#studio/ms-coast${to}`, name);
  }
});

await check('an earlier version that is kept beside a chapter is there to read, whatever number its title begins with', async () => {
  const titles = ['One', '2 ropes', '3', '10 rules'];
  const d = await draft(titles.map((title, i) => [title, `Words ${i + 1}, as they were.`]), { '2025-03-02-first.md': 'Of March, as it was.', '1st-march.md': 'Of the first, as it was.' });
  await captureArchiveSnapshot(d.dir, { auto: true, day: '2026-12-01', now: Date.parse('2026-12-01T10:00:00Z'), machineTag: 'm-one' });
  const all = (await d.shown()).length;
  const names = (await fs.readdir(d.at)).filter((f) => f.endsWith('.md'));
  assert.equal(names.length, 6);
  const kept = [];
  for (const name of names) {
    const relPath = `manuscripts/${d.id}/${name}`, words = (await fs.readFile(path.join(d.at, name), 'utf8')).trim();
    await fs.writeFile(path.join(d.at, name), 'New words.\n');
    const [version] = (await listPageHistory(d.dir, { relPath })).versions.filter((v) => v.id.startsWith('snap:'));
    const { createdPath } = await restorePageVersion(d.dir, { relPath, versionId: version.id, mode: 'keep-both' });
    kept.push(path.posix.basename(createdPath));
    assert.ok((await d.shown()).some(([, text]) => text === words), `${createdPath} is not shown`);
  }
  assert.equal((await d.shown()).length, all + names.length);
  assert.ok(kept.includes('2025-03-02-first-2026-12-01.md') && kept.includes('1st-march-2026-12-01.md') && kept.includes('one-2026-12-01.md'), kept.join());
});

await check('and so is the version of another computer, when you keep both', async () => {
  const of = (name) => name.replace(/\.md$/, " (Desk's conflicted copy 2025-03-01).md");
  const names = ['01-2-ropes.md', '02-two.md', '03-three.md', '2025-03-02-first.md'];
  const d = await draft([['2 ropes', 'First.'], ['Two', 'Second.'], ['Three', 'Third.']], { '2025-03-02-first.md': 'Of March.' });
  for (const name of names) await fs.writeFile(path.join(d.at, of(name)), `${name}, from there.\n`);
  const conflicts = await listSyncConflicts(d.dir);
  assert.equal(conflicts.length, names.length);
  for (const c of conflicts) await resolveSyncConflict(d.dir, c.id, { choice: 'keep-both' });
  const shown = await d.shown();
  for (const name of names) assert.ok(shown.some(([, text]) => text === `${name}, from there.`), `that of ${name} is not shown: ${JSON.stringify(shown)}`);
  assert.equal(shown.length, 2 * names.length);
  await fs.unlink(path.join(d.at, '03-three.md'));
  assert.equal((await d.shown())[2][1], '', 'nor is one shown for a chapter whose file is gone');
});

await check('what was kept from Obsidian beside a page of one day is no version of another day\'s page', async () => {
  const COPY = '2025-03-02-first (from Obsidian 2026-01-01).md';
  const d = await draft([['One', 'First.']], { '2025-03-05-second.md': 'Of the fifth.', [COPY]: 'Of the second.' });
  assert.deepEqual((await d.shown()).map(([, text]) => text).sort(), ['First.', 'Of the fifth.', 'Of the second.']);
});

closeAllArchiveIndexes();
closeAllNoteIndexes();
await fs.rm(root, { recursive: true, force: true }).catch(() => {});
console.log(`failed: ${failed}`);
if (failed) process.exit(1);

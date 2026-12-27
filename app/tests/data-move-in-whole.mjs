#!/usr/bin/env node
// The whole way in from Obsidian, with names that are hard to tell apart: moved in, the app closed and opened, looked
// through for two versions twice, moved in again. Every page that went in can be opened, and nothing is in the trash.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';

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

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-whole-'));
const dir = path.join(root, 'archive');
const vault = path.join(root, 'vault');

const same = 'The same words stand in two places.\n';
const own = (name) => `Only in ${[...name].map((c) => c.codePointAt(0).toString(16)).join('')}.\n`; // tells é from e + accent
const cafe = 'Caf\u00e9';
const names = [
  'Rome', 'Rome 2', 'Rome (1)', 'Rome (2)', 'Rome - Copy', 'Rome copy', 'Rome-MacBook-Pro', 'Rome.orig',
  'Part 1', 'Part 2', 'Part 10', 'Notes - Copy', 'Untitled', 'Untitled 1', 'Untitled 2',
  cafe, cafe.normalize('NFD'), 'Cafe', 'tide', 'TIDE', 'Tide', 'Twin', 'Twin 2',
  '2025-05-01', '2025-05-01 evening', '2025-05-01 evening 2',
];
const pages = new Map(); // path in the vault -> its words
await fs.mkdir(vault, { recursive: true });
for (const folder of ['Plants', 'Plants/Old', 'Daily', 'Daily/2024', 'Novel']) {
  await fs.mkdir(path.join(vault, ...folder.split('/')), { recursive: true });
  for (const name of names) {
    const rel = `${folder}/${name}.md`;
    const text = /^Twin/.test(name) ? same : own(rel);
    // Where a disk takes "tide" and "TIDE" for one name, only the first of them is there.
    const there = await fs.writeFile(path.join(vault, ...rel.split('/')), text, { flag: 'wx' }).then(() => true, () => false);
    if (there) pages.set(rel, text);
  }
}
for (const [rel, text] of [['Capitals/one/Sea.md', 'One sea.\n'], ['Capitals/two/sea.md', 'Two seas.\n'], ['Rome.md', 'At the top.\n'], ['Rome 2.md', 'At the top too.\n']]) {
  await fs.mkdir(path.dirname(path.join(vault, rel)), { recursive: true });
  await fs.writeFile(path.join(vault, rel), text);
  pages.set(rel, text);
}
const inFolder = (f) => [...pages].filter(([rel]) => rel.startsWith(`${f}/`));
const aDay = 'Novel/2025-05-01.md'; // a day's note beside the chapters is no chapter: it stays a note
const notesIn = [...pages].filter(([rel]) => rel === aDay || !/^(Daily|Novel)\//.test(rel));
const chaptersIn = inFolder('Novel').filter(([rel]) => rel !== aDay);

let srv = null;
let base = '';
const open = async () => {
  srv = await startServer({ archiveDir: dir, port: 0 });
  base = `http://127.0.0.1:${srv.port}`;
};
const ask = async (method, url, body) => {
  const res = await fetch(base + url, {
    method,
    headers: { 'X-Alexandria-Token': srv.token, Origin: base, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  assert.ok(res.ok, `${method} ${url}: ${res.status} ${res.ok ? '' : await res.text()}`);
  return res.json();
};
const moveIn = async () =>
  (await ask('POST', '/api/notes/import/obsidian/run', {
    vaultPath: vault,
    folders: [{ path: '', action: 'notes' }, { path: 'Daily', action: 'daybook' }, { path: 'Novel', action: 'manuscript' }],
  })).report;
const inTrash = async (at = path.join(dir, '.trash')) => fs.readdir(at, { recursive: true }).catch(() => []);
const sorted = (list) => [...list].sort();

/** Each page that went in is listed once, opens, and holds its own words. */
async function everyPageOpens() {
  const wrong = [];
  const list = (await ask('GET', '/api/notes/list?sync=1&recursive=1&limit=5000')).notes.map((n) => n.path);
  for (const [rel, text] of notesIn) {
    if (!list.includes(rel)) wrong.push(`not in the list: ${rel}`);
    const got = await ask('GET', `/api/notes/file?path=${encodeURIComponent(rel)}`).catch((err) => ({ err }));
    const words = got.note?.content ?? got.note?.text ?? got.content;
    if (words !== text) wrong.push(`${rel} opens as ${got.err ? got.err.message : JSON.stringify(words)}`);
  }
  if (list.length !== notesIn.length) wrong.push(`${list.length} notes for ${notesIn.length}`);

  const end = Date.now() + 8000;
  const days = sorted(inFolder('Daily').map(([, text]) => text.trim()));
  let shown = [];
  do {
    shown = (await ask('GET', '/api/corpus.json')).memories;
    if (shown.length < days.length) await new Promise((r) => setTimeout(r, 60));
  } while (shown.length < days.length && Date.now() < end);
  assert.deepEqual(sorted(shown.map((m) => m.text.join('\n'))), days, 'The entries');
  assert.equal(new Set(shown.map((m) => m.id)).size, days.length, 'Each entry has an address of its own');

  const drafts = (await fs.readdir(path.join(dir, 'manuscripts')));
  assert.equal(drafts.length, 1);
  const draft = await ask('GET', `/api/manuscripts/${drafts[0]}/draft`);
  const texts = Object.values(draft.texts).map((t) => (typeof t === 'string' ? t : t.text).trim());
  assert.deepEqual(sorted(texts), sorted(chaptersIn.map(([, text]) => text.trim())), 'The chapters');
  const parts = draft.manuscript.chapters.map((c) => c.title).filter((t) => /^Part/.test(t));
  assert.deepEqual(parts, ['Part 1', 'Part 2', 'Part 10'], 'In their order');
  assert.deepEqual(wrong, []);
  assert.deepEqual(await inTrash(), [], 'Nothing is in the trash');
}

try {
  await open();
  await check('every page is moved in, and none is left out', async () => {
    const report = await moveIn();
    assert.deepEqual([report.copied, report.errors, report.conflicts, report.syncCopies, report.skipped], [pages.size, [], [], [], []]);
  });
  await check('every page opens after the move', everyPageOpens);
  await srv.close();
  await open();
  await check('and after the app was closed and opened', everyPageOpens);
  await check('looking for two versions twice moves nothing away', async () => {
    for (let i = 0; i < 2; i++) {
      const { conflicts } = await ask('POST', '/api/sync/scan');
      assert.deepEqual(conflicts.filter((c) => c.kind !== 'name-collision').map((c) => c.otherRelPath), []);
    }
    await everyPageOpens();
  });
  await check('a second move brings nothing twice', async () => {
    const report = await moveIn();
    assert.deepEqual([report.copied, report.updated, report.unchanged, report.errors, report.conflicts], [0, 0, pages.size, [], []]);
    await everyPageOpens();
  });
  await srv.close();
  await fs.rm(path.join(dir, '.alexandria'), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  await open();
  await check('and after the index was made anew', everyPageOpens);
  console.log(`${pages.size} pages went in`);
} finally {
  if (srv) await srv.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);

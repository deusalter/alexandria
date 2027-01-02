#!/usr/bin/env node
// A page is only left out as a sync program's copy of another one when it really is one, and a move from Obsidian
// names every page it leaves out.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { setIdenticalCopyQuietMs } from '../server/sync/identical-hold.mjs';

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

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-copies-'));
const dir = path.join(root, 'archive');
const vault = path.join(root, 'vault');
const put = async (base, rel, text) => {
  const abs = path.join(base, ...rel.split('/'));
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, text);
};
const entry = (id, title, text) => `---\n${id ? `id: ${id}\n` : ''}date: 2025-04-02\ntitle: ${title}\n---\n\n${text}\n`;
const yours = (name) => `memory/yours/${name}.md`;
const note = (name) => `memory/notes/${name}.md`;

// Entries of your own, whose names only look like copies.
await put(dir, yours('Rome'), entry('h-rome', 'Rome', 'The first morning.'));
await put(dir, yours('Rome 2'), entry('h-rome-2', 'Rome again', 'The second morning.'));
await put(dir, yours('Rome (1)'), entry('', 'Rome by night', 'No id here.'));
await put(dir, yours('Rome - Copy'), entry('h-rome-copy', 'Rome', 'The first morning.'));
await put(dir, yours('Blank'), 'Nothing yet.\n');
await put(dir, yours('Blank 2'), 'Nothing yet.\n');
// A real copy of an entry, made by iCloud, with other words; and one with the same.
await put(dir, yours('2025-04-02-walk'), entry('h-walk', 'Walk', 'To the harbour.'));
await put(dir, yours('2025-04-02-walk 2'), entry('h-walk', 'Walk', 'To the harbour and back.'));
await put(dir, yours('2025-04-03-swim'), entry('"h-swim"', 'Swim', 'Cold.'));
await put(dir, yours('2025-04-03-swim 2'), entry('"h-swim"', 'Swim', 'Cold.'));
// Notes.
await put(dir, note('Setup'), 'Every computer.\n');
await put(dir, note('Setup-iMac'), 'Only this one.\n');
await put(dir, note("Alone (Work PC's conflicted copy 2024-05-01)"), 'The page it came from is gone.\n');
await put(dir, note('Tide'), 'High.\n');
await put(dir, note("Tide (Work PC's conflicted copy 2024-05-01)"), 'Low.\n');
await put(dir, note('Volume.part/Inside'), 'In a folder with an odd name.\n');
await put(dir, note('Guide'), 'For all of them.\n');
await put(dir, note('Guide-LAPTOP-GAMING'), 'For that one.\n');
await put(dir, note('Guide-LAPTOP-4F7Q2K9B'), 'For all of them, as OneDrive kept it.\n');
// A draft, with files that you put there yourself.
const draft = (name) => `manuscripts/ms-salt/${name}`;
const lists = [
  JSON.stringify({ id: 'ms-salt', title: 'Salt', kind: 'novel', parts: [], chapters: [{ id: 'ms-salt/01', n: 1, title: 'Quay', file: '01-quay.md' }] }),
  JSON.stringify({ id: 'ms-salt', title: 'Salt, older', kind: 'novel', parts: [], chapters: [] }),
];
await put(dir, draft('manuscript.json'), lists[0]);
await put(dir, draft('manuscript (1).json'), lists[1]);
await put(dir, draft('01-quay.md'), 'The quay.\n');
await put(dir, draft('01-quay 2.md'), 'The quay, as iCloud kept it.\n');
for (const [name, text] of [['Rome', 'The first time.'], ['Rome 2', 'The second time.'], ['Rome (3)', 'The third time.'], ['Rome-iMac', 'About a computer there.']]) await put(dir, draft(`${name}.md`), `${text}\n`);

let srv = null;
try {
  srv = await startServer({ archiveDir: dir, port: 0 });
  const base = `http://127.0.0.1:${srv.port}`;
  const ask = async (method, url, body) => {
    const res = await fetch(base + url, {
      method,
      headers: { 'X-Alexandria-Token': srv.token, Origin: base, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    assert.ok(res.ok, `${method} ${url}: ${res.status} ${res.ok ? '' : await res.text()}`);
    return res.json();
  };
  const entries = async () => ((await ask('GET', '/api/corpus.json')).memories || []).map((m) => m.source).sort();
  const notes = async () => (await ask('GET', '/api/notes/list?sync=1')).notes.map((n) => n.path).sort();
  const inGraph = async () => (await ask('GET', '/api/graph')).nodes.map((n) => n.label);
  const until = async (what, ok) => {
    const end = Date.now() + 6000;
    let got = await what();
    while (!ok(got) && Date.now() < end) {
      await new Promise((r) => setTimeout(r, 60));
      got = await what();
    }
    return got;
  };
  const own = ['Rome.md', 'Rome 2.md', 'Rome (1).md', 'Rome - Copy.md', 'Blank.md', 'Blank 2.md'];

  await check('entries with a number or "Copy" in their name are entries, and only a copy with the same id is left out', async () => {
    const got = await until(entries, (l) => l.length >= 8);
    assert.deepEqual(got, [...own, '2025-04-02-walk.md', '2025-04-03-swim.md'].sort());
  });

  await check('looking for two versions moves none of your entries away, and still finds the real copies', async () => {
    const { conflicts } = await ask('POST', '/api/sync/scan');
    assert.deepEqual(conflicts.map((c) => c.otherRelPath).sort(),
      [note("Tide (Work PC's conflicted copy 2024-05-01)"), note('Guide-LAPTOP-4F7Q2K9B'), yours('2025-04-02-walk 2'), draft('01-quay 2.md')].sort());
    const there = await fs.readdir(path.join(dir, 'memory', 'yours'));
    for (const name of own) assert.ok(there.includes(name), `${name} is still in its place`);
    assert.ok(there.includes('2025-04-03-swim 2.md'), 'A copy that says the same waits on disk during the quiet hold');
    setIdenticalCopyQuietMs(25);
    try {
      await new Promise((r) => setTimeout(r, 40));
      await ask('POST', '/api/sync/scan');
    } finally {
      setIdenticalCopyQuietMs(null);
    }
    const thereAfter = await fs.readdir(path.join(dir, 'memory', 'yours'));
    assert.ok(!thereAfter.includes('2025-04-03-swim 2.md'), 'A copy that says the same goes to the trash after the quiet hold, as before');
    // The second list of the draft's chapters is made one with the first: no chapter is lost by it, and both lists are in the trash as they were.
    const salt = path.join(dir, 'manuscripts', 'ms-salt'), list = JSON.parse(await fs.readFile(path.join(salt, 'manuscript.json'), 'utf8'));
    assert.deepEqual(list.chapters.map((c) => [c.id, c.n, c.title, c.file]), [['ms-salt/01', 1, 'Quay', '01-quay.md']]);
    assert.ok(!(await fs.readdir(salt)).includes('manuscript (1).json'), 'the second list is still beside the first');
    const trash = await fs.readdir(path.join(dir, '.trash'), { recursive: true, withFileTypes: true }), kept = await Promise.all(trash.filter((e) => e.isFile()).map((e) => fs.readFile(path.join(e.parentPath, e.name), 'utf8')));
    for (const was of lists) assert.ok(kept.includes(was), `not in the trash: ${was}`);
  });

  await check('a note is left out only beside the note it was copied from', async () => {
    const expected = ["Alone (Work PC's conflicted copy 2024-05-01).md", 'Guide-LAPTOP-GAMING.md', 'Guide.md', 'Setup-iMac.md', 'Setup.md', 'Tide.md', 'Volume.part/Inside.md'];
    assert.deepEqual(await notes(), expected);
    const labels = await until(inGraph, (l) => l.includes('Inside'));
    for (const label of ['Setup-iMac', 'Inside']) assert.ok(labels.includes(label), `${label} is in the graph: ${labels}`);
    assert.equal(labels.filter((l) => /^Alone/.test(l)).length, 1);
    assert.equal(labels.filter((l) => /^Tide/.test(l)).length, 1);
  });

  await check('files you put into a draft are chapters, whatever their names; a copy of a chapter the app named is not', async () => {
    const { texts } = await ask('GET', '/api/manuscripts/ms-salt/draft');
    assert.deepEqual(Object.values(texts).map((t) => t.text).sort(), ['About a computer there.\n', 'The first time.\n', 'The quay.\n', 'The second time.\n', 'The third time.\n']);
    const corpus = await ask('GET', '/api/corpus.json');
    assert.equal(corpus.manuscripts.find((m) => m.id === 'ms-salt').chapters.length, 5);
    const { conflicts } = await ask('POST', '/api/sync/scan');
    assert.deepEqual(conflicts.map((c) => c.otherRelPath).filter((p) => p.startsWith('manuscripts/')).sort(), [draft('01-quay 2.md')]);
  });

  await check('a copy is shown once the page it came from is gone', async () => {
    await fs.unlink(path.join(dir, ...note('Tide').split('/')));
    await fs.unlink(path.join(dir, ...yours('2025-04-02-walk').split('/')));
    assert.ok((await until(entries, (l) => l.includes('2025-04-02-walk 2.md'))).includes('2025-04-02-walk 2.md'));
    assert.ok((await notes()).includes("Tide (Work PC's conflicted copy 2024-05-01).md"));
    const tides = (l) => l.filter((x) => /^Tide/.test(x));
    assert.deepEqual(tides(await until(inGraph, (l) => /conflicted/.test(tides(l)))).length, 1);
  });

  const bringIn = async () =>
    (await ask('POST', '/api/notes/import/obsidian/run', {
      vaultPath: vault,
      folders: [{ path: '', action: 'notes' }, { path: 'Daily', action: 'daybook' }, { path: 'Novel', action: 'manuscript' }],
    })).report;

  await check('a move from Obsidian names each file it takes for a copy, and leaves out no other', async () => {
    const pages = ['Garden', 'Garden 2', 'Garden (1)', 'Garden - Copy', 'Garden-MacBook-Pro', 'Bees-DESKTOP-9K2AB1C', 'Pond', 'Pond-DESKTOP-9K2AB1C'];
    for (const p of pages) await put(vault, `Plants/${p}.md`, `About ${p}.\n`);
    await put(vault, 'Daily/2025-05-01 rain.md', 'Rain.\n');
    await put(vault, 'Daily/2025-05-01 rain 2.md', 'More rain.\n');
    const report = await bringIn();
    assert.deepEqual(report.syncCopies, [{ path: 'Plants/Pond-DESKTOP-9K2AB1C.md', of: 'Plants/Pond.md' }]);
    const here = (await notes()).filter((p) => p.startsWith('Plants/'));
    assert.deepEqual(here, pages.filter((p) => p !== 'Pond-DESKTOP-9K2AB1C').map((p) => `Plants/${p}.md`).sort());
    const rain = (l) => l.filter((s) => /rain/.test(s));
    assert.equal(rain(await until(entries, (l) => rain(l).length === 2)).length, 2);
    assert.deepEqual((await bringIn()).syncCopies, report.syncCopies, 'And again when nothing is new');
    assert.equal(report.notesImported, here.length, 'as many as Notes shows');
  });

  await check('every copy kept beside an entry or a note that changed in both places is shown, also the third of one day', async () => {
    const mine = (await fs.readdir(path.join(dir, 'memory', 'yours'))).find((n) => /rain\.md$/.test(n));
    await fs.appendFile(path.join(dir, 'memory', 'yours', mine), 'And I stayed in.\n');
    await fs.appendFile(path.join(dir, ...note('Plants/Garden').split('/')), 'Changed here.\n');
    const kept = [];
    for (const i of [1, 2, 3]) {
      await put(vault, 'Daily/2025-05-01 rain.md', `Rain, ${i} times.\n`);
      await put(vault, 'Plants/Garden.md', `Garden, ${i} times.\n`);
      kept.push(...(await bringIn()).conflicts.map((c) => c.kept));
    }
    assert.equal(new Set(kept).size, 6);
    const ofEntries = kept.filter((p) => p.startsWith('memory/yours/')).map((p) => path.posix.basename(p));
    const shown = await until(entries, (l) => ofEntries.every((n) => l.includes(n)));
    for (const n of ofEntries) assert.ok(shown.includes(n), `${n} is shown: ${shown}`);
    const list = await notes();
    for (const p of kept.filter((k) => k.startsWith('memory/notes/'))) assert.ok(list.includes(p.slice('memory/notes/'.length)), `${p} is shown`);
    const { conflicts } = await ask('POST', '/api/sync/scan');
    assert.deepEqual(conflicts.filter((c) => /from Obsidian/.test(c.otherRelPath)), []);
  });

  await check('a second copy from an earlier version, whose name ends in 2, is shown too', async () => {
    await put(dir, yours('2025-05-01-rain (from Obsidian 2025-06-01)'), entry('h-old-1', 'Old one', 'First.'));
    await put(dir, yours('2025-05-01-rain (from Obsidian 2025-06-01) 2'), entry('h-old-2', 'Old two', 'Second.'));
    const want = '2025-05-01-rain (from Obsidian 2025-06-01) 2.md';
    assert.ok((await until(entries, (l) => l.includes(want))).includes(want));
  });
} finally {
  if (srv) await srv.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);

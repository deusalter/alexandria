#!/usr/bin/env node
// Novels as people keep them in Obsidian: folders for the parts, scenes in folders for the chapters, and beside them ideas,
// people, old drafts, a map. What the page offers comes in as one manuscript, and the rest as notes. The vaults are made here.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { dryRunObsidianVault, importObsidianVault } from '../server/notes/obsidian.mjs';

const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-novel-folders-'));
const archives = [];
/** What goes for a folder: what was said of it, or of the nearest one it is in. */
const chosen = (map, folder, otherwise) => {
  for (let p = folder; ; p = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '') {
    if (map.has(p)) return map.get(p);
    if (!p) return otherwise;
  }
};

async function vaultOf(files) {
  const base = path.join(root, String(archives.length)), archive = path.join(base, 'archive'), vault = path.join(base, 'My Vault');
  archives.push(archive);
  await fsp.mkdir(archive, { recursive: true });
  const put = async (list) => {
    for (const one of list) {
      const [rel, text] = [one].flat();
      await fsp.mkdir(path.dirname(path.join(vault, rel)), { recursive: true });
      await fsp.writeFile(path.join(vault, rel), text ?? `The words of ${rel}.\n`);
    }
  };
  await put(files);
  /** What the page sends when you change nothing on it. */
  const offered = async () => {
    const dry = await dryRunObsidianVault(archive, { vaultPath: vault }), to = new Map();
    for (const f of dry.folders) if (f.suggest !== chosen(to, f.path, 'notes')) to.set(f.path, f.suggest);
    return { dry, folders: ['', ...[...to.keys()].filter(Boolean)].map((p) => ({ path: p, action: chosen(to, p, 'notes') })) };
  };
  /** Moves in what is offered: each book with its parts and `[part, title]` of each chapter, and the files among the notes. */
  const move = async (folders) => {
    const o = await offered(), report = await importObsidianVault(archive, { vaultPath: vault, folders: folders || o.folders });
    assert.deepEqual([report.errors, report.conflicts], [[], []]);
    assert.equal(o.dry.totals.new, report.copied, 'the page said another number');
    const books = {};
    for (const id of await fsp.readdir(path.join(archive, 'manuscripts')).catch(() => [])) {
      const m = JSON.parse(await fsp.readFile(path.join(archive, 'manuscripts', id, 'manuscript.json'), 'utf8'));
      books[m.title] = [m.parts.map((p) => p.title || p.n), ...m.chapters.map((c) => `${c.part ?? '-'} ${c.title}`)];
    }
    const all = await fsp.readdir(path.join(archive, 'memory', 'notes'), { recursive: true }).catch(() => []);
    return { books, notes: all.map((f) => f.replaceAll('\\', '/')).filter((f) => path.extname(f)).sort() };
  };
  return { put, move, offered };
}

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name} — ${e.message}`);
  }
};
/** One vault, moved in as it is offered. */
const comes = (name, files, books, notes = []) => check(name, async () => assert.deepEqual(await (await vaultOf(files)).move(), { books, notes }));

const PARTS = ['Bell/Part 1/01 Quay.md', 'Bell/Part 1/02 Boat.md', 'Bell/Part 1/03 Net.md', 'Bell/Part 2/04 Fog.md', 'Bell/Part 2/05 Rope.md', 'Bell/Part 2/06 End.md'];
const WHOLE = [[1, 2], '1 Quay', '1 Boat', '1 Net', '2 Fog', '2 Rope', '2 End'];

try {
  for (const beside of ['Bell/Ideas.md', 'Bell/map.pdf', 'Bell/cover.png', 'Bell/Plot.canvas']) {
    await comes(`parts with ${path.basename(beside)} beside them are one manuscript`, [beside, ...PARTS], { Bell: WHOLE }, [beside]);
  }
  await comes('parts without numbers, people, research and old drafts: only the parts are the novel',
    ['Bell/Part One/Boat.md', 'Bell/Part Two/Fog.md', 'Bell/Characters/01 Anna.md', 'Bell/Characters/02 Tom.md', 'Bell/Characters/03 Ben.md', 'Bell/Research/Bells.md', 'Bell/Old drafts/01 A.md', 'Bell/Old drafts/02 B.md', 'Bell/Old drafts/03 C.md'],
    { Bell: [[1, 2], '1 Boat', '2 Fog'] },
    ['Bell/Characters/01 Anna.md', 'Bell/Characters/02 Tom.md', 'Bell/Characters/03 Ben.md', 'Bell/Old drafts/01 A.md', 'Bell/Old drafts/02 B.md', 'Bell/Old drafts/03 C.md', 'Bell/Research/Bells.md']);
  await comes('a prologue and an epilogue beside the parts belong to the book, in their places',
    ['Bell/Epilogue.md', 'Bell/Prologue.md', 'Bell/Thoughts.md', 'Bell/Part 1/Boat.md', 'Bell/Part 2/Fog.md'], { Bell: [[1, 2], '- Prologue', '1 Boat', '2 Fog', '2 Epilogue'] }, ['Bell/Thoughts.md']);
  await comes('scenes in folders for the chapters: all of them come, one chapter after the other, without their numbers',
    ['Novel/01 Quay/1.1 Boat.md', 'Novel/01 Quay/1.2 Net.md', 'Novel/01 Quay/1.10 Inn.md', 'Novel/02 Fog/2.1 Rope.md'], { Novel: [['Quay', 'Fog'], '1 Boat', '1 Net', '1 Inn', '2 Rope'] });
  await comes('scenes in chapters in parts are read chapter by chapter',
    ['Bell/Part 1/Chapter 1/Scene 1.md', 'Bell/Part 1/Chapter 1/Scene 2.md', 'Bell/Part 1/Chapter 10/Scene 1.md', 'Bell/Part 1/Chapter 2/Scene 3.md', 'Bell/Part 2/Chapter 11/Scene 1.md'],
    { Bell: [[1, 2], '1 Scene 1', '1 Scene 2', '1 Scene 3', '1 Scene 1', '2 Scene 1'] });
  await comes('an outline beside numbered chapters is a note, an interlude is a chapter',
    ['Bell/01 Quay.md', 'Bell/02 Boat.md', 'Bell/03 Net.md', 'Bell/Interlude.md', 'Bell/Outline.md'], { Bell: [[], '1 Quay', '1 Boat', '1 Net', '1 Interlude'] }, ['Bell/Outline.md']);
  await comes('chapters called by the day they were begun are chapters', ['Novel/2025-01-03 Quay.md', 'Novel/2025-02-01 Boat.md'], { Novel: [[], '1 Quay', '1 Boat'] });
  await comes('two drafts are two manuscripts', ['Novel/Draft 1/Chapter 1.md', 'Novel/Draft 1/Chapter 2.md', 'Novel/Draft 1/Chapter 3.md', 'Novel/Draft 2/Chapter 1.md', 'Novel/Draft 2/Chapter 2.md', 'Novel/Draft 2/Chapter 3.md'],
    Object.fromEntries([1, 2].map((n) => [`Novel, Draft ${n}`, [[], '1 Chapter 1', '1 Chapter 2', '1 Chapter 3']])));
  await comes('the parts lie at the top: the vault is the novel', ['Ideas.md', 'Part 1/Boat.md', 'Part 2/Fog.md'], { 'My Vault': [[1, 2], '1 Boat', '2 Fog'] }, ['Ideas.md']);
  await comes('scenes with two numbers make a book of any folder', ['Bell/01 Quay/1.1 Boat.md', 'Bell/02 Fog/2.1 Rope.md'], { Bell: [['Quay', 'Fog'], '1 Boat', '2 Rope'] });
  await check('a part at the top of the vault that comes later is not mixed into the one that came before', async () => {
    const part = (n, names) => names.map((x, i) => `Part ${n}/0${i + 1} ${x}.md`), v = await vaultOf(part(1, ['Quay', 'Boat', 'Net']));
    await v.move();
    await v.put(part(2, ['Fog', 'Rope', 'End']));
    const then = { 'Part 1': [[], '1 Quay', '1 Boat', '1 Net'], 'Part 2': [[], '1 Fog', '1 Rope', '1 End'] };
    assert.deepEqual([(await v.move()).books, (await v.move()).books], [then, then]);
  });
  await comes('what is no novel stays notes', ['10 Projects/Roof.md', 'Plans/01 Alpha/01 Kickoff.md', 'Plans/02 Beta/01 Kickoff.md', '20 Areas/Money.md', 'Calculus/Chapter 1/Limits.md', 'Calculus/Chapter 2/Series.md', 'Garden/Beds/Rose.md', 'Garden/Ponds/Carp.md'], {},
    ['10 Projects/Roof.md', '20 Areas/Money.md', 'Calculus/Chapter 1/Limits.md', 'Calculus/Chapter 2/Series.md', 'Garden/Beds/Rose.md', 'Garden/Ponds/Carp.md', 'Plans/01 Alpha/01 Kickoff.md', 'Plans/02 Beta/01 Kickoff.md']);

  const index = (scenes, folder = '/') => `---\nlongform:\n  format: scenes\n  title: The Drowned Bell\n  workflow: Default Workflow\n  sceneFolder: ${folder}\n  scenes:\n${scenes.map((x) => `    - ${x}\n`).join('')}  ignoredFiles: []\n---\n`;
  await comes('the scenes of Longform come in its order, under its title, and what its list does not name is a note',
    [['Bell/Index.md', index(['Fog', 'Arrival', '- Quay', 'Boat'])], 'Bell/Arrival.md', 'Bell/Boat.md', 'Bell/Fog.md', 'Bell/Quay.md', 'Bell/Cut.md', 'Bell/Characters/Anna.md'],
    { 'The Drowned Bell': [[], '1 Fog', '1 Arrival', '1 Quay', '1 Boat'] }, ['Bell/Characters/Anna.md', 'Bell/Cut.md', 'Bell/Index.md']);
  await comes('Longform: scenes two folders down, names in quotes, accents, and an index for each part', [
    ['Bell/One.md', index(['Fog', '- "3"', 'Caf\u00e9'], 'text/draft')], ['Bell/Two.md', index(['Boat'], 'text/draft')],
    ...['Boat', 'Fog', '3', 'Cafe\u0301', 'Cut'].map((x) => `Bell/text/draft/${x}.md`)], { 'The Drowned Bell': [[], '1 Fog', '1 3', '1 Cafe\u0301', '1 Boat'] }, ['Bell/One.md', 'Bell/Two.md', 'Bell/text/draft/Cut.md']);
  await comes('Longform: two novels in one folder are not made into one', [['Bell/A.md', index(['Fog'])], ['Bell/B.md', index(['Lamp']).replace('The Drowned Bell', 'Lamps')], 'Bell/Fog.md', 'Bell/Lamp.md'],
    { 'The Drowned Bell': [[], '1 Fog'] }, ['Bell/A.md', 'Bell/B.md', 'Bell/Lamp.md']);
  await check('another order in Longform comes with the next move, with the scenes in a folder of their own', async () => {
    const v = await vaultOf([['Bell/Index.md', index(['Fog', 'Arrival'], 'scenes')], 'Bell/scenes/Arrival.md', 'Bell/scenes/Fog.md']);
    assert.deepEqual((await v.move()).books, { 'The Drowned Bell': [[], '1 Fog', '1 Arrival'] });
    await v.put([['Bell/Index.md', index(['Arrival', 'Boat', 'Fog'], 'scenes')], 'Bell/scenes/Boat.md']);
    const o = await v.offered();
    assert.deepEqual([o.dry.totals.new, o.dry.totals.changed], [1, 1]);
    assert.deepEqual((await v.move()).books, { 'The Drowned Bell': [[], '1 Arrival', '1 Boat', '1 Fog'] });
  });

  await check('a second move: a new part is a part, a new idea a note, and nothing comes twice', async () => {
    const v = await vaultOf(['Bell/Ideas.md', ...PARTS]);
    await v.move();
    await v.put(['Bell/Part 3/07 After.md', 'Bell/More ideas.md']);
    const then = { books: { Bell: [[1, 2, 3], ...WHOLE.slice(1), '3 After'] }, notes: ['Bell/Ideas.md', 'Bell/More ideas.md'] };
    assert.deepEqual([await v.move(), await v.move()], [then, then]);
  });
  await check('a second novel in Novels does not get into the first', async () => {
    const one = (name) => ['01 A.md', '02 B.md', '03 C.md'].map((f) => `Novels/${name}/${f}`), v = await vaultOf(one('Bell'));
    await v.move();
    await v.put(one('Lamp'));
    assert.deepEqual((await v.move()).books, { Bell: [[], '1 A', '1 B', '1 C'], Lamp: [[], '1 A', '1 B', '1 C'] });
  });
  await check('parts that came as a manuscript each stay so', async () => {
    const v = await vaultOf(['Bell/Ideas.md', ...PARTS]);
    const first = await v.move([{ path: '', action: 'notes' }, ...['Bell/Part 1', 'Bell/Part 2'].map((p) => ({ path: p, action: 'manuscript' }))]);
    assert.equal(Object.keys(first.books).length, 2);
    assert.deepEqual(await v.move(), first);
  });
} finally {
  for (const dir of archives) {
    await closeNoteIndex(dir);
    await closeArchiveIndex(dir);
  }
  await fsp.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log(failed ? `failed: ${failed}` : 'all passed');
process.exit(failed ? 1 : 0);

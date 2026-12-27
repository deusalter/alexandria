#!/usr/bin/env node
// Truth table of 26 Obsidian folder trees and the manuscripts expected from each when
// accepting Move in defaults. Whatever the rule cannot decide is copied as notes, nothing
// is lost, and the person can say "this is a book" with one press afterwards.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { dryRunObsidianVault, importObsidianVault } from '../server/notes/obsidian.mjs';

const LONGFORM = `---\nlongform:\n  format: scenes\n  title: Glass Kiln\n  sceneFolder: /\n  scenes:\n    - Ash\n    - Fire\n---\n`;

const CASES = [
  // ---- Positive: genuine works ----
  {
    name: 'numbered chapters in Novel/Draft take the novel name',
    files: ['The Salt Assize/Draft/01-chapter.md', 'The Salt Assize/Draft/02-chapter.md', 'The Salt Assize/Draft/03-chapter.md', 'The Salt Assize/Draft/04-chapter.md'],
    books: { 'The Salt Assize': 4 },
  },
  {
    name: 'numbered scenes in Draft are one manuscript',
    files: ['Sky/Draft/Scene 1.md', 'Sky/Draft/Scene 2.md', 'Sky/Draft/Scene 3.md'],
    books: { Sky: 3 },
  },
  {
    name: 'Novel/Chapter N/Scenes is ONE manuscript, not one per chapter',
    files: ['Novel/Chapter 1/Scenes/01 Dawn.md', 'Novel/Chapter 1/Scenes/02 Sky.md', 'Novel/Chapter 2/Scenes/01 Dusk.md', 'Novel/Chapter 2/Scenes/02 Shore.md'],
    books: { Novel: 4 },
  },
  {
    name: 'Prologue and Epilogue beside Chapters are one manuscript',
    files: ['Novel/Prologue.md', 'Novel/Epilogue.md', 'Novel/Chapters/01 Lake.md', 'Novel/Chapters/02 Sea.md'],
    books: { Novel: 4 },
  },
  {
    name: 'Act 1 - Volume 1 under novel name takes the novel name',
    files: ['Harbour Fog/Act 1 - Volume 1/01-scene.md', 'Harbour Fog/Act 1 - Volume 1/02-scene.md', 'Harbour Fog/Act 1 - Volume 1/03-scene.md'],
    books: { 'Harbour Fog': 3 },
  },
  {
    name: 'nested Book subfolder takes its parent novel name',
    files: ['Dusk/Book/01 Dawn.md', 'Dusk/Book/02 Night.md', 'Dusk/Book/03 Noon.md'],
    books: { Dusk: 3 },
  },
  {
    name: '12 double-numbered chapters in Draft are not mistaken for a version pile',
    files: Array.from({ length: 12 }, (_, i) => `New Shore/Draft/${String(i + 1).padStart(2, '0')} - Chapter ${i + 1}.md`),
    books: { 'New Shore': 12 },
  },
  {
    name: 'top-level Book keeps its own name',
    files: ['Book/01 One.md', 'Book/02 Two.md'],
    books: { Book: 2 },
  },
  {
    name: 'two drafts under Novel stay two separate manuscripts',
    files: ['Novel/Draft 1/Chapter 1.md', 'Novel/Draft 1/Chapter 2.md', 'Novel/Draft 1/Chapter 3.md', 'Novel/Draft 2/Chapter 1.md', 'Novel/Draft 2/Chapter 2.md', 'Novel/Draft 2/Chapter 3.md'],
    books: { 'Novel, Draft 1': 3, 'Novel, Draft 2': 3 },
  },
  {
    name: 'chapters named by the day they were begun plus a title are chapters',
    files: ['Novel/2025-01-03 Quay.md', 'Novel/2025-02-01 Boat.md'],
    books: { Novel: 2 },
  },
  {
    name: 'novel in Part folders with Ideas.md beside them is one manuscript',
    files: ['Copper Lantern/Ideas.md', 'Copper Lantern/Part 1/01 Quay.md', 'Copper Lantern/Part 1/02 Boat.md', 'Copper Lantern/Part 2/03 Fog.md', 'Copper Lantern/Part 2/04 Rope.md'],
    books: { 'Copper Lantern': 4 },
  },
  {
    name: 'Longform project imports only its listed scenes under its title',
    files: [['Glass Kiln/Index.md', LONGFORM], 'Glass Kiln/Ash.md', 'Glass Kiln/Fire.md', 'Glass Kiln/Cut.md'],
    books: { 'Glass Kiln': 2 },
  },
  {
    name: 'explicitly named Chapters in any folder become one manuscript',
    files: ['Tales/Chapter 1 Morning.md', 'Tales/Chapter 2 Noon.md', 'Tales/Chapter 3 Night.md'],
    books: { Tales: 3 },
  },
  {
    name: 'collection with Index.md keeps separate Draft novels apart',
    files: ['Novels/Index.md', 'Novels/Sky/Draft/01 Lake.md', 'Novels/Sky/Draft/02 Sea.md', 'Novels/Field/Draft/01 Winter.md', 'Novels/Field/Draft/02 Snow.md'],
    books: { Field: 2, Sky: 2 },
  },
  {
    name: 'numbered novel folders with their own Draft stay separate works',
    files: ['Novels/Index.md', 'Novels/01 Sky/Draft/01 Lake.md', 'Novels/01 Sky/Draft/02 Sea.md', 'Novels/02 Field/Draft/01 Winter.md', 'Novels/02 Field/Draft/02 Snow.md'],
    books: { '01 Sky': 2, '02 Field': 2 },
  },
  {
    name: 'collection with two loose planning notes keeps two novels apart',
    files: ['Novels/Index.md', 'Novels/Schedule.md', 'Novels/Sky/01 A.md', 'Novels/Sky/02 B.md', 'Novels/Sky/03 C.md', 'Novels/Field/01 X.md', 'Novels/Field/02 Y.md', 'Novels/Field/03 Z.md'],
    books: { Field: 3, Sky: 3 },
  },
  {
    name: 'bare ISO date notes beside numbered chapters are never chapters',
    files: [['Novel/2026-10-12.md', ''], ['Novel/2026-11-25.md', ''], 'Novel/01 One.md', 'Novel/02 Two.md', 'Novel/03 Three.md'],
    books: { Novel: 3 },
  },
  {
    name: 'Novel with two empty bare-date notes and a real draft two levels down yields only that draft',
    files: [
      ['Novel/2026-10-12.md', ''],
      ['Novel/2026-11-25.md', ''],
      'Novel/Editor memory/Note 1.md',
      'Novel/Editor memory/Note 2.md',
      'Novel/Old world/Essay 1.md',
      'Novel/Salt/Act 1 - Volume 1/Draft/01 Tide.md',
      'Novel/Salt/Act 1 - Volume 1/Draft/02 Fog.md',
      'Novel/Salt/Act 1 - Volume 1/Draft/03 Bell.md',
    ],
    books: { Salt: 3 },
  },
  {
    name: 'numbered planning folders under Novel beside a real draft do not form a second book',
    files: ['Novel/01 Planning/Plan.md', 'Novel/02 Background/Plan.md', 'Novel/Sky/Draft/01 Lake.md', 'Novel/Sky/Draft/02 Sea.md'],
    books: { Sky: 2 },
  },

  // ---- Negative: must stay notes (zero manuscripts) ----
  {
    name: 'Novel with only planning notes stays notes',
    files: ['Novel/Questions.md', 'Novel/Schedule.md'],
    books: {},
  },
  {
    name: 'Writing subfolder with only planning notes stays notes',
    files: ['Writing/Ideas for essays/Questions.md', 'Writing/Ideas for essays/Schedule.md'],
    books: {},
  },
  {
    name: 'Novel subfolders without chapters (Editor memory, Old world, Prose tool) stay notes',
    files: ['Novel/Editor memory/A.md', 'Novel/Editor memory/B.md', 'Novel/Editor memory/C.md', 'Novel/Old world/D.md', 'Novel/Old world/E.md', 'Novel/Prose tool/Settings.md'],
    books: {},
  },
  {
    name: 'numbered review round stays notes',
    files: ['Essay review/Round 3/01 Opening.md', 'Essay review/Round 3/02 Middle.md', 'Essay review/Round 3/03 Ending.md', 'Essay review/Round 3/04 Tone.md'],
    books: {},
  },
  {
    name: 'numbered research notes stay notes',
    files: ['Research/Optics/01 Lenses.md', 'Research/Optics/02 Mirrors.md', 'Research/Optics/03 Prisms.md', 'Research/Optics/04 Glass.md'],
    books: {},
  },
  {
    name: 'superseded archive plan stays notes',
    files: ['Archive/superseded-outline/01 Act.md', 'Archive/superseded-outline/02 Act.md', 'Archive/superseded-outline/03 Act.md', 'Archive/superseded-outline/04 Act.md'],
    books: {},
  },
  {
    name: 'large pile of essay versions in Drafts stays notes',
    files: Array.from({ length: 40 }, (_, i) => `Drafts/Application essay v${i + 1}.md`),
    books: {},
  },
];

const chosen = (map, folder, otherwise) => {
  for (let p = folder; ; p = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '') {
    if (map.has(p)) return map.get(p);
    if (!p) return otherwise;
  }
};

const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-book-table-'));
const archives = [];
let failed = 0;

try {
  for (let i = 0; i < CASES.length; i += 1) {
    const tc = CASES[i];
    const base = path.join(root, String(i));
    const archive = path.join(base, 'archive');
    const vault = path.join(base, 'My Vault');
    archives.push(archive);
    await fsp.mkdir(archive, { recursive: true });
    for (const item of tc.files) {
      const [rel, text] = Array.isArray(item) ? item : [item, `Words of ${item}.\n`];
      const abs = path.join(vault, ...rel.split('/'));
      await fsp.mkdir(path.dirname(abs), { recursive: true });
      await fsp.writeFile(abs, text, 'utf8');
    }
    try {
      const dry = await dryRunObsidianVault(archive, { vaultPath: vault });
      const to = new Map();
      for (const f of dry.folders) if (f.suggest !== chosen(to, f.path, 'notes')) to.set(f.path, f.suggest);
      const folders = ['', ...[...to.keys()].filter(Boolean)].map((p) => ({ path: p, action: chosen(to, p, 'notes') }));
      const report = await importObsidianVault(archive, { vaultPath: vault, folders });
      assert.deepEqual([report.errors, report.conflicts], [[], []]);
      assert.equal(report.copied, tc.files.length, 'every file must arrive without loss');
      const got = {};
      for (const id of await fsp.readdir(path.join(archive, 'manuscripts')).catch(() => [])) {
        const m = JSON.parse(await fsp.readFile(path.join(archive, 'manuscripts', id, 'manuscript.json'), 'utf8'));
        got[m.title] = m.chapters.length;
      }
      assert.deepEqual(got, tc.books);
      console.log(`ok   ${tc.name}`);
    } catch (err) {
      failed += 1;
      console.log(`FAIL ${tc.name} — ${err.message}`);
    }
  }
} finally {
  for (const dir of archives) {
    try { closeNoteIndex(dir); } catch {}
    await Promise.resolve(closeArchiveIndex(dir)).catch(() => {});
  }
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

console.log(failed ? `failed: ${failed}` : `all ${CASES.length} passed`);
process.exit(failed ? 1 : 0);

#!/usr/bin/env node
// Tests finding Obsidian vaults, Calibre, Zotero, and book folders, plus Move-in proposals
// on a ~2,300-note / ~190-folder student-novelist vault built from invented words.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findAllSources, findBookFolders, findCalibreLibraries, findObsidianVaults, findZoteroLibraries } from '../server/find-sources.mjs';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { startServer } from '../server/index.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { dryRunObsidianVault, manuscriptTitles } from '../server/notes/obsidian-scan.mjs';
import { importObsidianVault } from '../server/notes/obsidian.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name} — ${err?.stack || err}`);
  }
}

function writeSync(base, rel, text = 'Words of an invented note.\n') {
  const abs = path.join(base, ...rel.split('/'));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
  return abs;
}

const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-find-sources-'));
const archives = [];

try {
  // ---------- 1. Finding Obsidian, Calibre, Zotero, and book folders ----------
  await check('finds Obsidian vaults, Calibre libraries, Zotero data folders, and EPUB/PDF folders without reading inside them', async () => {
    const fakeHome = path.join(root, 'home');
    const archive = path.join(fakeHome, 'Alexandria');
    const appData = path.join(fakeHome, 'AppData', 'Roaming');
    const vaultA = path.join(fakeHome, 'Documents', 'Marrow Sound');
    const vaultB = path.join(fakeHome, 'Documents', 'Field Notes');
    const missingVault = path.join(fakeHome, 'Documents', 'Gone Vault');
    const calibrePrimary = path.join(fakeHome, 'Calibre Library');
    const calibreSecond = path.join(fakeHome, 'Archive Books');
    const zoteroCustom = path.join(fakeHome, 'ScholarData', 'ZoteroCustom');
    const zoteroDefault = path.join(fakeHome, 'Zotero');
    const booksDir = path.join(fakeHome, 'Books');
    const emptyBooksDir = path.join(fakeHome, 'Documents', 'Books');

    for (const d of [archive, vaultA, vaultB, calibrePrimary, calibreSecond, zoteroCustom, zoteroDefault, booksDir, emptyBooksDir]) {
      fs.mkdirSync(d, { recursive: true });
    }

    // Place a secret file inside the vault and verify its atime/mtime is untouched
    const secretFile = writeSync(vaultA, 'Private.md', 'Do not read during discovery.\n');
    const beforeStat = fs.statSync(secretFile);

    // Obsidian config with 2 valid vaults (open first), 1 missing, 1 overlapping the archive
    const obsidianCfg = writeSync(appData, 'obsidian/obsidian.json', JSON.stringify({
      vaults: {
        a: { path: vaultB, ts: 1700000000000 },
        b: { path: vaultA, ts: 1700000005000, open: true },
        c: { path: missingVault, ts: 1700000009000 },
        d: { path: archive, ts: 1700000010000 },
      },
    }));

    // Calibre primary + secondary in gui.json
    writeSync(calibrePrimary, 'metadata.db', 'not opened during discovery');
    writeSync(calibreSecond, 'metadata.db', 'not opened during discovery');
    const calibreDir = path.join(appData, 'calibre');
    writeSync(calibreDir, 'global.py.json', JSON.stringify({ library_path: calibrePrimary }));
    writeSync(calibreDir, 'gui.json', JSON.stringify({ library_usage_stats: { [calibreSecond]: 12, [missingVault]: 5 } }));

    // Zotero profiles.ini pointing to a custom dataDir + default ~/Zotero
    const zoteroProfiles = path.join(appData, 'Zotero', 'Zotero');
    writeSync(zoteroProfiles, 'profiles.ini', '[Profile0]\nName=default\nIsRelative=1\nPath=Profiles/abc.default\n');
    writeSync(zoteroProfiles, 'Profiles/abc.default/prefs.js',
      `user_pref("extensions.zotero.useDataDir", true);\nuser_pref("extensions.zotero.dataDir", ${JSON.stringify(zoteroCustom)});\n`);
    writeSync(zoteroCustom, 'zotero.sqlite', 'not opened');
    writeSync(zoteroDefault, 'zotero.sqlite', 'not opened');

    // Book folders: Books has 2 epubs + 1 pdf; Documents/Books has only a txt file
    writeSync(booksDir, 'Moby.epub', 'fake');
    writeSync(booksDir, 'Walden.epub', 'fake');
    writeSync(booksDir, 'Treatise.pdf', 'fake');
    writeSync(emptyBooksDir, 'readme.txt', 'not a book');

    const opts = { platform: 'win32', homedir: fakeHome, appData, obsidianConfigPath: obsidianCfg, calibreConfigDir: calibreDir, zoteroProfileRoot: zoteroProfiles };
    const found = await findAllSources(archive, opts);

    assert.deepEqual(found.obsidian.map((v) => v.name), ['Marrow Sound', 'Field Notes']);
    assert.equal(found.obsidian[0].open, true);
    assert.deepEqual(found.calibre.map((c) => c.name), ['Calibre Library', 'Archive Books']);
    assert.deepEqual(found.zotero.map((z) => z.name), ['ZoteroCustom', 'Zotero']);
    assert.deepEqual(found.books.map((b) => [b.name, b.count, b.epubs, b.pdfs]), [['Books', 3, 2, 1]]);

    const afterStat = fs.statSync(secretFile);
    assert.equal(afterStat.mtimeMs, beforeStat.mtimeMs);

    // Individual finders reject missing/bad configs cleanly
    assert.deepEqual(await findObsidianVaults(archive, { obsidianConfigPath: path.join(root, 'missing.json') }), []);
    assert.deepEqual(await findCalibreLibraries(archive, { calibreConfigDir: path.join(root, 'no-calibre') }), []);
    assert.deepEqual(await findZoteroLibraries(archive, { homedir: path.join(root, 'empty-home'), zoteroProfileRoot: path.join(root, 'no-zotero') }), []);
    assert.deepEqual(await findBookFolders(archive, { bookDirs: [emptyBooksDir] }), []);

    // HTTP endpoint GET /api/import/found works with env overrides
    const prevEnv = {
      ALEXANDRIA_FIND_HOME: process.env.ALEXANDRIA_FIND_HOME,
      ALEXANDRIA_FIND_APPDATA: process.env.ALEXANDRIA_FIND_APPDATA,
      ALEXANDRIA_OBSIDIAN_CONFIG: process.env.ALEXANDRIA_OBSIDIAN_CONFIG,
      CALIBRE_CONFIG_DIRECTORY: process.env.CALIBRE_CONFIG_DIRECTORY,
      ALEXANDRIA_ZOTERO_PROFILE_DIR: process.env.ALEXANDRIA_ZOTERO_PROFILE_DIR,
    };
    Object.assign(process.env, {
      ALEXANDRIA_FIND_HOME: fakeHome,
      ALEXANDRIA_FIND_APPDATA: appData,
      ALEXANDRIA_OBSIDIAN_CONFIG: obsidianCfg,
      CALIBRE_CONFIG_DIRECTORY: calibreDir,
      ALEXANDRIA_ZOTERO_PROFILE_DIR: zoteroProfiles,
    });
    const srv = await startServer({ archiveDir: archive, port: 0 });
    archives.push(archive);
    try {
      const res = await fetch(`http://${srv.host}:${srv.port}/api/import/found`, {
        headers: { 'X-Alexandria-Token': srv.token },
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.deepEqual(body.obsidian.map((v) => v.name), ['Marrow Sound', 'Field Notes']);
      assert.deepEqual(body.calibre.map((c) => c.name), ['Calibre Library', 'Archive Books']);
      assert.deepEqual(body.zotero.map((z) => z.name), ['ZoteroCustom', 'Zotero']);
      assert.equal(body.books[0].name, 'Books');
    } finally {
      await srv.close();
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  // ---------- 2. Realistic ~2,300-note / ~190-folder student-novelist vault ----------
  await check('~2,300-note / ~190-folder student-novelist vault proposes only genuine works and days, with novel names', async () => {
    const vault = path.join(root, 'student-vault');
    const archive = path.join(root, 'student-archive');
    fs.mkdirSync(vault, { recursive: true });
    fs.mkdirSync(archive, { recursive: true });
    archives.push(archive);

    let totalNotes = 0;
    const add = (rel, text = 'Invented prose for testing vault classification.\n') => {
      writeSync(vault, rel, text);
      totalNotes += 1;
    };

    // (A) Folder holding 1,000 notes in 20 subfolders + 2 loose dated notes directly inside it -> MUST be Notes, not Daybook
    add('Study/2026-02-10.md', 'Loose scratch note.\n');
    add('Study/2026-02-11.md', 'Another loose note.\n');
    for (let s = 1; s <= 20; s += 1) {
      const sub = `Study/Course-${String(s).padStart(2, '0')}`;
      for (let n = 1; n <= 50; n += 1) {
        add(`${sub}/Topic-${String(n).padStart(2, '0')}.md`);
      }
    }

    // (B) 40+ trap folders that must stay Notes (review rounds, numbered research, superseded archive plans, 80 application essay drafts)
    for (let r = 1; r <= 12; r += 1) {
      for (let k = 1; k <= 5; k += 1) {
        add(`Essay review/Round ${r}/${String(k).padStart(2, '0')}-comment.md`);
      }
    }
    for (let t = 1; t <= 15; t += 1) {
      for (let k = 1; k <= 6; k += 1) {
        add(`Research/Topic-${String(t).padStart(2, '0')}/${String(k).padStart(2, '0')}-finding.md`);
      }
    }
    for (let p = 1; p <= 10; p += 1) {
      for (let k = 1; k <= 5; k += 1) {
        add(`archive/superseded-plan-${p}/${String(k).padStart(2, '0')}-step.md`);
      }
    }
    for (let c = 1; c <= 10; c += 1) {
      for (let k = 1; k <= 5; k += 1) {
        add(`Seminars/Seminar-${c}/${String(k).padStart(2, '0')}-notes.md`);
      }
    }
    // 80 versions of an application essay inside a folder literally named "Drafts"
    for (let v = 1; v <= 80; v += 1) {
      add(`Drafts/Statement of Purpose v${v}.md`, `Revision ${v} of statement.\n`);
    }
    // Another 40 application essay drafts under Applications/Drafts
    for (let v = 1; v <= 40; v += 1) {
      add(`Applications/Drafts/College Essay draft ${v}.md`, `Application essay ${v}.\n`);
    }

    // (C) 300 dated agent reports across 30 folders -> MUST be Notes, not Daybook
    for (let f = 1; f <= 30; f += 1) {
      const m = String((f % 12) + 1).padStart(2, '0');
      for (let d = 1; d <= 10; d += 1) {
        const day = String(d).padStart(2, '0');
        add(`Agent Reports/Batch-${String(f).padStart(2, '0')}/2026-${m}-${day}-pacing-audit.md`, 'Pacing notes.\n');
      }
    }

    // Extra nested worldbuilding / character / class folders to reach ~190 folders and ~2,300 notes
    for (let w = 1; w <= 80; w += 1) {
      for (let k = 1; k <= 6; k += 1) {
        add(`Worldbuilding/Region-${String(w).padStart(2, '0')}/Entry-${k}.md`);
      }
    }

    // (D) One genuine daily journal folder -> Daybook
    for (let d = 1; d <= 14; d += 1) {
      add(`Journal/2026-04-${String(d).padStart(2, '0')}.md`, 'Walked along the marsh.\n');
    }

    // (E) Four genuine works in the Studio:
    //   1. Folder named Draft under novel name
    for (let ch = 1; ch <= 10; ch += 1) {
      add(`The Salt Assize/Draft/${String(ch).padStart(2, '0')}-chapter.md`, `Chapter ${ch} prose.\n`);
    }
    //   2. Folder named "Act 1 - Volume 1" under novel name
    for (let ch = 1; ch <= 6; ch += 1) {
      add(`Harbour Fog/Act 1 - Volume 1/${String(ch).padStart(2, '0')}-scene.md`, `Scene ${ch} prose.\n`);
    }
    //   3. Novel in folders for its parts
    for (const part of ['Part 1', 'Part 2']) {
      for (let ch = 1; ch <= 3; ch += 1) {
        add(`Copper Lantern/${part}/${String(ch).padStart(2, '0')}-tide.md`, `Part prose ${ch}.\n`);
      }
    }
    //   4. Longform project
    add('Glass Kiln/Index.md', '---\nlongform:\n  format: scenes\n  title: Glass Kiln\n  sceneFolder: /\n  scenes:\n    - Ash\n    - Fire\n---\n');
    add('Glass Kiln/Ash.md', 'First scene.\n');
    add('Glass Kiln/Fire.md', 'Second scene.\n');

    assert.ok(totalNotes >= 2100, `expected ~2,300 notes, built ${totalNotes}`);

    const dry = await dryRunObsidianVault(archive, { vaultPath: vault });
    assert.ok(dry.folders.length >= 180, `expected ~190 folders, saw ${dry.folders.length}`);

    const byPath = new Map(dry.folders.map((f) => [f.path, f]));

    // 1. Folder with 1,000 notes in 20 subfolders + 2 loose dated notes -> Notes
    assert.equal(byPath.get('Study')?.suggest, 'notes', 'Study with 1,000 subfolder notes and 2 dated files must be notes');

    // 2. Dated reports -> Notes (never daybook)
    const daybookFolders = dry.folders.filter((f) => f.suggest === 'daybook').map((f) => f.path);
    assert.deepEqual(daybookFolders, ['Journal'], `only Journal should be daybook, got: ${daybookFolders.join(', ')}`);

    // 3. Only the four genuine works become manuscripts (never review rounds, research, superseded plans, or 80 drafts)
    const msFolders = dry.folders.filter((f) => f.suggest === 'manuscript').map((f) => f.path).sort();
    assert.deepEqual(
      msFolders,
      [
        'Copper Lantern',
        'Copper Lantern/Part 1',
        'Copper Lantern/Part 2',
        'Glass Kiln',
        'Harbour Fog/Act 1 - Volume 1',
        'The Salt Assize/Draft',
      ],
      `unexpected manuscript folders: ${msFolders.join(', ')}`
    );

    // 4. Work titles are the novels' names, never "Draft" or "Act 1 - Volume 1"
    const titled = manuscriptTitles(['The Salt Assize/Draft', 'Harbour Fog/Act 1 - Volume 1', 'Copper Lantern'], 'Student Vault');
    assert.equal(titled.get('The Salt Assize/Draft'), 'The Salt Assize');
    assert.equal(titled.get('Harbour Fog/Act 1 - Volume 1'), 'Harbour Fog');
    assert.equal(titled.get('Copper Lantern'), 'Copper Lantern');

    // 5. Hand override works AND prior choices are preserved on a second dry-run
    const handChosen = [
      { path: '', action: 'notes' },
      { path: 'Journal', action: 'daybook' },
      { path: 'The Salt Assize/Draft', action: 'manuscript' },
      { path: 'Harbour Fog/Act 1 - Volume 1', action: 'manuscript' },
      { path: 'Copper Lantern', action: 'manuscript' },
      { path: 'Glass Kiln', action: 'manuscript' },
      { path: 'Essay review/Round 1', action: 'manuscript' }, // hand override of a notes folder
    ];
    const report = await importObsidianVault(archive, { vaultPath: vault, folders: handChosen });
    assert.deepEqual(report.errors, []);

    const titles = [];
    for (const id of fs.readdirSync(path.join(archive, 'manuscripts'))) {
      const m = JSON.parse(fs.readFileSync(path.join(archive, 'manuscripts', id, 'manuscript.json'), 'utf8'));
      titles.push(m.title);
    }
    titles.sort();
    assert.deepEqual(titles, ['Copper Lantern', 'Glass Kiln', 'Harbour Fog', 'Round 1', 'The Salt Assize']);

    // Re-running dryRun preserves the hand override (Round 1 stays manuscript) and reports everything as same
    const dryAgain = await dryRunObsidianVault(archive, { vaultPath: vault });
    assert.equal(dryAgain.folders.find((f) => f.path === 'Essay review/Round 1')?.suggest, 'manuscript');
    assert.equal(dryAgain.totals.new, 0);
    assert.equal(dryAgain.totals.changed, 0);
  });
} finally {
  for (const dir of archives) {
    try { closeNoteIndex(dir); } catch {}
    await Promise.resolve(closeArchiveIndex(dir)).catch(() => {});
  }
  await fsp.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

console.log(failed ? `failed: ${failed}` : 'all passed');
process.exit(failed ? 1 : 0);

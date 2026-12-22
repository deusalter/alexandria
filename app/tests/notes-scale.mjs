import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { generateSyntheticVault } from '../scripts/generate-vault.mjs';
import { dryRunObsidianVault, importObsidianVault } from '../server/notes/obsidian.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { getNotesTree, listNotes, getNote } from '../server/notes/store.mjs';
import { closeArchiveIndex } from '../server/index-db.mjs';

const FULL_MODE = process.argv.includes('--full');

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${err?.stack || err}`);
  }
}

async function run() {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-scale-'));
  const vaultDir = path.join(tmpRoot, 'vault');
  const archiveDir = path.join(tmpRoot, 'archive');
  await fsp.mkdir(archiveDir, { recursive: true });
  let srv = null;

  try {
    const genOpts = FULL_MODE
      ? { seed: 42 } // Full target scale: 1,750 notes, 135 >10k words, 8.8M words, 620 .txt, depth 6
      : { notes: 140, longNotes: 4, longNoteMinWords: 1500, targetWords: 110000, txtFiles: 40, seed: 42 };

    let dry = null;
    let report = null;

    await check(
      FULL_MODE
        ? 'generates full-scale made-up vault (1,750 notes, 8M+ words, 130+ >10k words, 600+ txt, depth 6)'
        : 'generates made-up nested vault (6 folders deep, long notes, txt files, manuscript chapters, noise)',
      async () => {
        const gen = await generateSyntheticVault(vaultDir, genOpts);
        assert.equal(gen.maxDepth, 6, 'Expected folders 6 deep');
        if (FULL_MODE) {
          assert.ok(gen.notes >= 1700, `Expected >= 1700 notes, got ${gen.notes}`);
          assert.ok(gen.totalWords >= 8_000_000, `Expected >= 8M words, got ${gen.totalWords}`);
          assert.ok(gen.longNotesOver10k >= 130, `Expected >= 130 notes >10k words, got ${gen.longNotesOver10k}`);
          assert.ok(gen.txtFiles >= 600, `Expected >= 600 txt files, got ${gen.txtFiles}`);
        } else {
          assert.equal(gen.notes, 140);
          assert.equal(gen.txtFiles, 40);
        }
      }
    );

    await check('dry run and full import finish well inside target time with exact accounting and zero errors', async () => {
      const tDry = performance.now();
      dry = await dryRunObsidianVault(archiveDir, { vaultPath: vaultDir });
      const dryMs = Math.round(performance.now() - tDry);

      assert.equal(dry.totals.totalDiscovered, dry.totals.files + dry.totals.skipped);
      assert.ok(dry.skipped.length >= 10, 'Expected default skipped noise entries');

      const msFolder = dry.folders.find((f) => f.path === 'Manuscript/The Salt Meridian');
      assert.equal(msFolder?.suggest, 'manuscript', 'Manuscript/The Salt Meridian must suggest manuscript');
      assert.equal(msFolder?.chapters?.length, 12, 'Expected 12 ordered chapters');

      const tImp = performance.now();
      report = await importObsidianVault(archiveDir, {
        vaultPath: vaultDir,
        folders: dry.folders.map((f) => ({ path: f.path, action: f.suggest, allowAgents: false })),
      });
      const impMs = Math.round(performance.now() - tImp);

      const accounted =
        report.copied +
        report.updated +
        report.unchanged +
        report.conflicts.length +
        report.skipped.length +
        report.excluded +
        report.errors.length;
      assert.equal(report.totalDiscovered, accounted, 'Import report counts must add up');
      assert.equal(report.errors.length, 0, `Unexpected import errors: ${JSON.stringify(report.errors.slice(0, 3))}`);
      assert.equal(report.manuscripts.length, 1, 'Expected 1 imported manuscript');
      assert.equal(report.manuscripts[0].chapters, 12);
      assert.ok(report.linksKept > 0, 'Expected resolved internal links');
      assert.ok(report.unresolved.length > 0, 'Expected intentionally broken links reported');

      const maxImportMs = FULL_MODE ? 60_000 : 30_000;
      assert.ok(impMs < maxImportMs, `Import took ${impMs}ms (limit ${maxImportMs}ms, dry run ${dryMs}ms)`);

      if (FULL_MODE) {
        console.log(
          `  metrics: dryRun=${dryMs}ms import=${impMs}ms notes=${report.notesImported} sources=${report.sources.length} linksKept=${report.linksKept}`
        );
      }
    });

    await check('incremental re-import adds zero duplicates and skips unchanged files quickly', async () => {
      const t = performance.now();
      const rep2 = await importObsidianVault(archiveDir, {
        vaultPath: vaultDir,
        folders: dry.folders.map((f) => ({ path: f.path, action: f.suggest, allowAgents: false })),
      });
      const ms = Math.round(performance.now() - t);
      assert.equal(rep2.copied, 0);
      assert.equal(rep2.updated, 0);
      assert.equal(rep2.conflicts.length, 0);
      assert.equal(rep2.unchanged, report.copied);
      if (FULL_MODE) {
        assert.ok(ms < 30_000, `Incremental re-import took ${ms}ms`);
        console.log(`  metrics: reimport=${ms}ms unchanged=${rep2.unchanged}`);
      }
    });

    await check('warm tree, notes search, and opening a long note answer instantly', async () => {
      // Warm one query to prime SQLite page cache
      await getNotesTree(archiveDir, { folder: '' });

      const tTree = performance.now();
      const rootTree = await getNotesTree(archiveDir, { folder: '' });
      const deepTree = await getNotesTree(archiveDir, { folder: 'Research/Optics/Catadioptric/Fresnel' });
      const treeMs = Math.round(performance.now() - tTree);

      assert.ok(rootTree.folders.length >= 4);
      assert.equal(deepTree.trail.length, 4);

      const tSearch = performance.now();
      const searchRes = await listNotes(archiveDir, { q: 'barometer', limit: 25 });
      const searchMs = Math.round(performance.now() - tSearch);
      assert.ok(searchRes.total > 0, 'Expected search matches for barometer');
      assert.ok(searchRes.notes.length <= 25);

      const allNotes = await listNotes(archiveDir, { limit: 500 });
      const longCandidate = allNotes.notes.find((n) => n.words >= (FULL_MODE ? 10000 : 1200));
      assert.ok(longCandidate, 'Expected at least one long note in notes store');

      const tOpen = performance.now();
      const opened = await getNote(archiveDir, longCandidate.path);
      const openMs = Math.round(performance.now() - tOpen);
      assert.ok(opened.content.length > 5000);
      assert.equal(opened.allowAgents, false, 'Imported notes must default to allowAgents: false');

      const queryLimit = 10_000;
      assert.ok(treeMs < queryLimit, `Warm tree took ${treeMs}ms (limit ${queryLimit}ms)`);
      assert.ok(searchMs < queryLimit, `Warm search took ${searchMs}ms (limit ${queryLimit}ms)`);
      assert.ok(openMs < queryLimit, `Opening long note took ${openMs}ms (limit ${queryLimit}ms)`);

      if (FULL_MODE) {
        console.log(`  metrics: tree=${treeMs}ms search=${searchMs}ms openLong(${opened.words}w)=${openMs}ms`);
      }
    });

    await check('unified GET /api/search covers imported linked notes, manuscripts, and sources without manual index sync', async () => {
      srv = await startServer({ port: 0, archiveDir, host: '127.0.0.1' });
      const base = `http://127.0.0.1:${srv.port}`;

      // Do NOT call idx.sync({ force: true }) manually — verify live server search picks up imported content on its own
      const tUni = performance.now();
      let uni = null;
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        const uniRes = await fetch(`${base}/api/search?q=${encodeURIComponent('meridian')}&kind=note-doc&limit=20`, {
          headers: { 'X-Alexandria-Token': srv.token },
        });
        assert.equal(uniRes.status, 200);
        uni = await uniRes.json();
        if (uni.total > 0) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      const uniMs = Math.round(performance.now() - tUni);

      assert.ok(uni && uni.total > 0, `Expected unified /api/search note-doc hits, got ${uni?.total}`);
      assert.ok(Array.isArray(uni.hits) && uni.hits.length > 0);
      assert.ok(
        uni.hits.every((h) => h.kind === 'memory' && h.subkind === 'note-doc'),
        'Expected every filtered hit to be kind=memory, subkind=note-doc'
      );
      assert.ok(uni.counts && typeof uni.counts === 'object');
      assert.ok(uni.counts.memory > 0, 'Expected archive-wide memory counts > 0');
      assert.ok(uni.counts.manuscript > 0, 'Expected imported manuscript chapters in unified search counts');
      assert.ok(uni.counts.passage > 0, 'Expected imported sources in unified search counts');

      if (FULL_MODE) {
        console.log(`  metrics: unifiedSearch=${uniMs}ms noteDocTotal=${uni.total}`);
      }
    });
  } finally {
    if (srv) await srv.close().catch(() => {});
    closeNoteIndex(archiveDir);
    closeArchiveIndex(archiveDir);
    await fsp.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  }

  if (failed > 0) {
    console.error(`\n${failed} check(s) failed.`);
    process.exit(1);
  }
  console.log(`\nAll notes-scale checks passed (${FULL_MODE ? 'full' : 'ci'} mode).`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

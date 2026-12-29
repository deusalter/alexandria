import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { importObsidianVault } from '../server/notes/obsidian.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { closeArchiveIndex } from '../server/index-db.mjs';
import {
  dryRunObsidianVault,
  listObsidianReports,
  manuscriptTitles,
  validateFolderChoices,
} from '../server/notes/obsidian-scan.mjs';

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

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function writeFixture(baseDir, relPath, content) {
  const abs = path.join(baseDir, ...relPath.split('/'));
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  await fsp.writeFile(abs, content);
  return abs;
}

async function snapshotTree(rootDir) {
  const snap = new Map();
  async function walk(absDir, relPrefix) {
    const entries = await fsp.readdir(absDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const abs = path.join(absDir, e.name);
      const rel = relPrefix ? `${relPrefix}/${e.name}` : e.name;
      const st = await fsp.lstat(abs);
      if (st.isSymbolicLink()) {
        snap.set(rel, { type: 'symlink', mtimeMs: Math.round(st.mtimeMs) });
      } else if (st.isDirectory()) {
        snap.set(rel, { type: 'dir', mtimeMs: Math.round(st.mtimeMs) });
        await walk(abs, rel);
      } else if (st.isFile()) {
        const buf = await fsp.readFile(abs);
        snap.set(rel, { type: 'file', size: st.size, mtimeMs: Math.round(st.mtimeMs), sha256: sha256(buf) });
      }
    }
  }
  await walk(rootDir, '');
  return snap;
}

async function run() {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-obs-dryrun-'));
  const vaultDir = path.join(tmpRoot, 'vault');
  const outsideDir = path.join(tmpRoot, 'outside');
  const archiveDir = path.join(tmpRoot, 'archive');
  let srv = null;

  try {
    await fsp.mkdir(vaultDir, { recursive: true });
    await fsp.mkdir(outsideDir, { recursive: true });
    await fsp.mkdir(archiveDir, { recursive: true });
    await writeFixture(outsideDir, 'secret.md', '# Outside symlink target\n');

    // Regular notes (including created: front matter that must NOT trigger daybook)
    await writeFixture(vaultDir, 'Home.md', '# Vault Home\n\nRoot note.\n');
    await writeFixture(vaultDir, 'Research/Optics.md', '---\ncreated: 2025-03-14\n---\n# Optics\n\nRefraction notes.\n');
    await writeFixture(vaultDir, 'Research/Tides.md', '---\ncreated: 2025-03-15\n---\n# Tides\n\nHarmonic tables.\n');
    await writeFixture(vaultDir, 'Research/diagram.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    // Daybook folder (dated filenames + explicit front-matter date)
    await writeFixture(vaultDir, 'Journal/2026-03-01.md', '# March First\n\nCold rain over the harbor.\n');
    await writeFixture(vaultDir, 'Journal/2026-03-02 Morning.md', '# Morning\n\nWalked past the lighthouse.\n');
    await writeFixture(vaultDir, 'Journal/note-with-date.md', '---\ndate: 2026-03-05\n---\nExplicit date.\n');

    // Manuscript folder with numbered chapters AND created: front matter
    await writeFixture(vaultDir, 'Novel/02-harbor.md', '---\ncreated: 2025-04-02\n---\n# The Harbor\n\nSecond chapter.\n');
    await writeFixture(vaultDir, 'Novel/01-arrival.md', '---\ncreated: 2025-04-01\norder: 1\n---\n# The Arrival\n\nFirst chapter.\n');
    await writeFixture(vaultDir, 'Novel/03-storm.md', '---\ncreated: 2025-04-03\n---\n# The Storm\n\nThird chapter.\n');

    // Sources folder (PDF + reading notes)
    await writeFixture(vaultDir, 'Sources/chart.pdf', Buffer.from('%PDF-1.4\n%%EOF\n', 'utf8'));
    await writeFixture(vaultDir, 'Sources/reading.md', '# Coast Pilot\n\nReference extract.\n');

    // Default skipped noise: dot folders, dotfiles, scripts, executables, archives, locks, system files, symlink/junction
    await writeFixture(vaultDir, '.obsidian/app.json', '{"vimMode":true}');
    await writeFixture(vaultDir, '.git/HEAD', 'ref: refs/heads/main\n');
    await writeFixture(vaultDir, '.trash/old.md', 'Old note\n');
    await writeFixture(vaultDir, '.DS_Store', 'junk');
    await writeFixture(vaultDir, 'Research/tool.exe', Buffer.from([0x4d, 0x5a, 0x90, 0x00]));
    await writeFixture(vaultDir, 'Research/helper.ps1', 'Write-Host skip');
    await writeFixture(vaultDir, 'Research/archive.zip', Buffer.from('PK\x03\x04'));
    await writeFixture(vaultDir, 'Research/~$Draft.docx', 'lock');
    await writeFixture(vaultDir, 'Research/scratch.tmp', 'tmp');
    await writeFixture(vaultDir, 'Research/Thumbs.db', 'thumbs');
    await fsp.symlink(outsideDir, path.join(vaultDir, 'LinkedOutside'), process.platform === 'win32' ? 'junction' : 'dir');

    // Pre-existing files in archive to test `same` and `conflict` classification
    await writeFixture(archiveDir, 'memory/notes/Home.md', '# Vault Home\n\nRoot note.\n');
    await writeFixture(archiveDir, 'memory/notes/Research/Optics.md', '# Optics\n\nEdited in Alexandria.\n');

    await check('rejects missing, non-directory, archive-overlapping vault paths, and bad folder choices', async () => {
      for (const badPath of [
        '',
        path.join(tmpRoot, 'missing-vault'),
        path.join(vaultDir, 'Home.md'),
        archiveDir,
        tmpRoot,
      ]) {
        const err = await dryRunObsidianVault(archiveDir, { vaultPath: badPath }).then(() => null, (e) => e);
        assert.equal(err?.statusCode, 400, `Expected 400 for ${badPath}`);
      }
      assert.throws(() => validateFolderChoices('not-an-array'), (e) => e?.statusCode === 400);
      assert.throws(() => validateFolderChoices([{ path: 'Research', action: 'bogus' }]), (e) => e?.statusCode === 400);
      assert.throws(() => validateFolderChoices([{ path: 'Research', allowAgents: 'yes' }]), (e) => e?.statusCode === 400);
      assert.throws(() => validateFolderChoices([{ path: '../escape', action: 'notes' }]), (e) => e?.statusCode === 400);
    });

    await check('a manuscript is called after the novel, not after the folder its chapters are in', async () => {
      const called = (folders, vault) => [...manuscriptTitles(folders, vault).values()];
      assert.deepEqual(called(['The Drowned Bell/Chapters', 'Salt/02 Manuscript/Draft 3', 'Essays on Fog'], 'Undercroft'), ['The Drowned Bell', 'Salt', 'Essays on Fog']);
      assert.deepEqual(called(['Bell/Draft 1', 'Bell/Draft 2'], 'Undercroft'), ['Bell, Draft 1', 'Bell, Draft 2'], 'two out of one folder');
      assert.deepEqual(called(['Bell/Draft 1/Chapters', 'Bell/Draft 2/Chapters', 'Salt/Chapters'], 'Undercroft'), ['Bell, Draft 1', 'Bell, Draft 2', 'Salt'], 'the folder in which they differ');
      assert.deepEqual(called(['Bell/Draft 1/Chapters', 'Bell/Draft 1/Scenes', 'Bell/Draft 2/Chapters'], 'Undercroft'), ['Bell, Draft 1, Chapters', 'Bell, Draft 1, Scenes', 'Bell, Draft 2'], 'no more folders than it takes');
      assert.deepEqual(called(['Old/Bell/Chapters', 'New/Bell/Chapters', 'Chapters', 'Drafts'], 'Undercroft'), ['Bell, Old', 'Bell, New', 'Undercroft, Chapters', 'Undercroft, Drafts'], 'or the one round it');
      assert.deepEqual([called(['Chapters'], 'The Drowned Bell'), called(['Chapters'], 'Obsidian Vault'), called([''], 'The Drowned Bell')].flat(), ['The Drowned Bell', 'Chapters', 'The Drowned Bell'], 'the vault itself');
      const vault = path.join(tmpRoot, 'novel-vault'), archive = path.join(tmpRoot, 'novel-archive'), was = '# Low Water\n\nThe tide went out.\n'; await fsp.mkdir(archive, { recursive: true });
      for (const n of ['01 Low Water', '02 Slack', '03 Flood']) await writeFixture(vault, `The Drowned Bell/Chapters/${n}.md`, n.startsWith('01') ? was : 'Words.\n');
      await importObsidianVault(archive, { vaultPath: vault, folders: [{ path: 'The Drowned Bell/Chapters', action: 'manuscript' }] });
      const [id] = await fsp.readdir(path.join(archive, 'manuscripts')), dir = path.join(archive, 'manuscripts', id), meta = JSON.parse(await fsp.readFile(path.join(dir, 'manuscript.json'), 'utf8'));
      assert.deepEqual([meta.title, meta.chapters.map((c) => c.title)], ['The Drowned Bell', ['Low Water', 'Slack', 'Flood']]);
      assert.equal(await fsp.readFile(path.join(dir, meta.chapters[0].file), 'utf8'), was, 'the file is as it was');
    });

    await check('dryRunObsidianVault suggests actions, orders chapters, classifies same/conflict/new, and skips noise', async () => {
      const before = await snapshotTree(vaultDir);
      const openFd = await fsp.open(path.join(vaultDir, 'Research', 'Optics.md'), 'r+');
      let dry;
      try {
        dry = await dryRunObsidianVault(archiveDir, { vaultPath: vaultDir });
      } finally {
        await openFd.close();
      }
      const after = await snapshotTree(vaultDir);

      // Vault is 100% untouched (not even a timestamp change)
      assert.equal(after.size, before.size);
      for (const [k, v] of before.entries()) {
        assert.deepEqual(after.get(k), v, `Vault entry changed during dry run: ${k}`);
      }

      const byPath = new Map(dry.folders.map((f) => [f.path, f]));
      assert.equal(byPath.get('')?.suggest, 'notes');
      assert.equal(byPath.get('')?.same, 1, 'Identical Home.md classified as same');
      assert.equal(byPath.get('Research')?.suggest, 'notes', 'created: front matter must not trigger daybook');
      assert.equal(byPath.get('Research')?.conflict, 1, 'Divergent Optics.md classified as conflict');
      assert.equal(byPath.get('Research')?.new, 2, 'Tides.md + diagram.png classified as new');
      assert.equal(byPath.get('Journal')?.suggest, 'daybook');
      assert.equal(byPath.get('Novel')?.suggest, 'manuscript');
      assert.deepEqual(
        byPath.get('Novel')?.chapters?.map((c) => c.name),
        ['01-arrival.md', '02-harbor.md', '03-storm.md'],
        'Manuscript chapters ordered naturally / by order field'
      );
      assert.equal(byPath.get('Sources')?.suggest, 'sources');

      // Every folder defaults to allowAgents: false
      for (const f of dry.folders) {
        assert.equal(f.allowAgents, false);
      }

      // Skipped list contains dot folders, dotfiles, binaries/scripts/archives/locks, and symlink
      const skippedPaths = new Set(dry.skipped.map((s) => s.path));
      for (const expected of [
        '.obsidian', '.git', '.trash', '.DS_Store', 'LinkedOutside',
        'Research/tool.exe', 'Research/helper.ps1', 'Research/archive.zip',
        'Research/~$Draft.docx', 'Research/scratch.tmp', 'Research/Thumbs.db',
      ]) {
        assert.ok(skippedPaths.has(expected), `Expected skipped entry: ${expected}`);
      }
      assert.equal(
        dry.totals.totalDiscovered,
        dry.totals.files + dry.totals.skipped,
        'totalDiscovered equals files + skipped'
      );
      assert.equal(
        dry.totals.files,
        dry.totals.new + dry.totals.changed + dry.totals.same + dry.totals.conflict,
        'status buckets sum to total files'
      );
    });

    await check('HTTP dry-run and reports endpoints validate input and return preview JSON', async () => {
      srv = await startServer({ port: 0, archiveDir, host: '127.0.0.1' });
      const base = `http://127.0.0.1:${srv.port}`;

      const bad = await fetch(`${base}/api/notes/import/obsidian/dry-run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': srv.token },
        body: JSON.stringify({ vaultPath: '' }),
      });
      assert.equal(bad.status, 400);

      const ok = await fetch(`${base}/api/notes/import/obsidian/dry-run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': srv.token },
        body: JSON.stringify({ vaultPath: vaultDir }),
      });
      assert.equal(ok.status, 200);
      const dry = await ok.json();
      assert.equal(dry.totals.files, 12);
      assert.equal(dry.totals.skipped, 11);

      const repRes = await fetch(`${base}/api/notes/import/obsidian/reports`, {
        headers: { 'X-Alexandria-Token': srv.token },
      });
      assert.equal(repRes.status, 200);
      const repJson = await repRes.json();
      assert.deepEqual(repJson.reports, []);
      assert.deepEqual(await listObsidianReports(archiveDir), []);
    });

    await check('short Markdown folders stay notes whatever their name; only EPUB/PDF/DOCX or long texts suggest Library', async () => {
      const mdVault = path.join(tmpRoot, 'md-folder-vault');
      await fsp.mkdir(mdVault, { recursive: true });
      await writeFixture(mdVault, 'Reading/moby-notes.md', '# Moby Notes\n\nShort thoughts on chapter one.\n');
      await writeFixture(mdVault, 'Reading/sea-imagery.md', '# Sea Imagery\n\nWater as mirror and boundary.\n');
      await writeFixture(mdVault, 'Sources/quick-ref.md', '# Quick Ref\n\nThree lines of notes.\n');
      await writeFixture(mdVault, 'Books/short-list.md', '# Short List\n\nTwo titles to look up.\n');
      await writeFixture(mdVault, 'Papers/article.pdf', Buffer.from('%PDF-1.4\n%%EOF\n', 'utf8'));
      const longText = Array.from({ length: 3200 }, (_, i) => `word${i}`).join(' ');
      await writeFixture(mdVault, 'Library/full-book.md', `# Full Book\n\n${longText}\n`);
      await writeFixture(mdVault, 'Clippings/web-piece.md', '---\nsource: https://example.com/piece\n---\n\nSaved excerpt.\n');
      await writeFixture(mdVault, 'Clippings/first-line.md', '[Article](https://example.com/art)\n\nAnother excerpt.\n');
      await writeFixture(mdVault, 'Scrap/Clippings/plain-a.md', 'Short note with no link.\n');
      await writeFixture(mdVault, 'Scrap/Clippings/plain-b.md', 'Another short note.\n');

      const dry = await dryRunObsidianVault(archiveDir, { vaultPath: mdVault });
      const byPath = new Map(dry.folders.map((f) => [f.path, f]));
      assert.equal(byPath.get('Reading')?.suggest, 'notes', 'Reading with short plain Markdown files suggests notes');
      assert.equal(byPath.get('Sources')?.suggest, 'notes', 'Sources with short plain Markdown files suggests notes');
      assert.equal(byPath.get('Books')?.suggest, 'notes', 'Books with short plain Markdown files suggests notes');
      assert.equal(byPath.get('Papers')?.suggest, 'sources', 'Papers with a PDF suggests Library (sources)');
      assert.equal(byPath.get('Library')?.suggest, 'sources', 'Library with a long text (>= 3000 words) suggests Library (sources)');
      assert.equal(byPath.get('Clippings')?.suggest, 'sources', 'Clippings with source:/url: or first-line links suggests Library (sources)');
      assert.equal(byPath.get('Scrap/Clippings')?.suggest, 'notes', 'Clippings with short plain notes without sources suggests notes');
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
  console.log('\nAll obsidian-dry-run checks passed.');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

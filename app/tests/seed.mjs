// Tests for app/scripts/seed.mjs and app/scripts/seed-generator.mjs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { loadArchive, getArchiveHealth } from '../server/archive.mjs';
import { buildCorpusScript } from '../server/corpus.mjs';
import { parseSeedArgs } from '../scripts/seed.mjs';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dir, '..');
const SEED_SCRIPT = path.join(APP_DIR, 'scripts', 'seed.mjs');

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FAIL: ${name} — ${msg}`);
  }
}

function runSeedCli(args) {
  return spawnSync(process.execPath, [SEED_SCRIPT, ...args], {
    cwd: APP_DIR,
    encoding: 'utf8',
    timeout: 120000,
  });
}

async function snapshotDir(rootDir) {
  const out = new Map();
  async function walk(cur) {
    const entries = await fs.readdir(cur, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const full = path.join(cur, e.name);
      const rel = path.relative(rootDir, full).replaceAll('\\', '/');
      if (e.isDirectory()) {
        await walk(full);
      } else if (e.isFile()) {
        const buf = await fs.readFile(full);
        const hash = crypto.createHash('sha256').update(buf).digest('hex');
        out.set(rel, { size: buf.length, hash });
      }
    }
  }
  await walk(rootDir);
  return out;
}

function evalCorpus(code) {
  const sandbox = { window: {} };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.runInNewContext(code, sandbox, { filename: 'corpus.js' });
  return sandbox.window.ALEXANDRIA;
}

async function run() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-seed-test-'));

  try {
    // 1. Default seed idempotency on a temp archive (starter library)
    await check('default seed imports starter library and is idempotent on second run', async () => {
      const dir = path.join(tmpRoot, 'starter');
      const r1 = runSeedCli(['--archive', dir]);
      assert.equal(r1.status, 0, `First seed failed: ${r1.stderr || r1.stdout}`);
      const h1 = await getArchiveHealth(dir);
      assert.equal(h1.ok, true);
      assert.equal(h1.counts.works, 10, `Expected 10 starter works, got ${h1.counts.works}`);
      assert.ok(h1.counts.texts > 50, `Expected starter texts > 50, got ${h1.counts.texts}`);

      const snap1 = await snapshotDir(dir);
      const r2 = runSeedCli(['--archive', dir]);
      assert.equal(r2.status, 0, `Second seed failed: ${r2.stderr || r2.stdout}`);
      assert.match(r2.stdout, /already has 10 books; nothing to do/i);

      const snap2 = await snapshotDir(dir);
      assert.equal(snap2.size, snap1.size, 'Idempotent run changed file count');
      for (const [rel, meta] of snap1) {
        assert.deepEqual(snap2.get(rel), meta, `Idempotent run modified ${rel}`);
      }
    });

    // 2. Deterministic --books 25 --seed 42 across two runs + deep archive & graph validation
    await check('--books 25 --seed 42 is byte-for-byte deterministic and loads cleanly', async () => {
      const dirA = path.join(tmpRoot, 'det-a');
      const dirB = path.join(tmpRoot, 'det-b');

      const rA = runSeedCli(['--archive', dirA, '--books', '25', '--seed', '42']);
      assert.equal(rA.status, 0, `Run A failed: ${rA.stderr || rA.stdout}`);
      const rB = runSeedCli(['--archive', dirB, '--books', '25', '--seed', '42']);
      assert.equal(rB.status, 0, `Run B failed: ${rB.stderr || rB.stdout}`);

      const snapA = await snapshotDir(dirA);
      const snapB = await snapshotDir(dirB);
      assert.equal(snapA.size, snapB.size, `File count mismatch: ${snapA.size} vs ${snapB.size}`);
      for (const [rel, meta] of snapA) {
        assert.deepEqual(snapB.get(rel), meta, `Non-deterministic file: ${rel}`);
      }

      const health = await getArchiveHealth(dirA);
      assert.equal(health.ok, true);
      assert.equal(health.counts.works, 25);
      assert.ok(health.counts.texts >= 75, `Expected >= 75 texts, got ${health.counts.texts}`);
      assert.ok(health.counts.annotations >= 6, `Expected >= 6 annotations, got ${health.counts.annotations}`);
      assert.ok(health.counts.manuscripts >= 2, `Expected >= 2 manuscripts, got ${health.counts.manuscripts}`);
      assert.ok(health.counts.memory >= 5, `Expected >= 5 memories, got ${health.counts.memory}`);

      const archive = await loadArchive(dirA);
      const kinds = new Set(archive.works.map((w) => w.kind));
      for (const requiredKind of ['novel', 'essays', 'philosophy', 'poetry', 'natural history']) {
        assert.ok(kinds.has(requiredKind), `Missing work kind: ${requiredKind}`);
      }

      assert.ok(archive.works.some((w) => w.year === null && w.yearLabel === ''), 'Expected at least one work with null year');
      assert.ok(archive.works.some((w) => typeof w.year === 'number' && w.year < 0), 'Expected at least one ancient BC work');
      assert.ok(archive.works.some((w) => typeof w.year === 'number' && w.year >= 1900), 'Expected at least one modern work');
      assert.ok(new Set(archive.works.map((w) => w.language)).size >= 2, 'Expected multiple languages');
      assert.ok(new Set(archive.works.map((w) => w.spineColor)).size >= 5, 'Expected varied spine colors');
      assert.ok(new Set(archive.works.map((w) => w.heightMm)).size >= 5, 'Expected varied spine heights');

      // Validate blocks, verse, blockquotes, and footnotes
      let totalBlocks = 0;
      let totalFootnotes = 0;
      let verseCount = 0;
      let quoteCount = 0;
      for (const t of archive.texts) {
        assert.ok(t.blocks.length > 0, `Empty blocks in ${t.id}`);
        totalBlocks += t.blocks.length;
        totalFootnotes += t.footnotes.length;
        for (const b of t.blocks) {
          assert.ok(b.id && b.text && b.text.trim().length > 0, `Empty block ${b.id}`);
          assert.ok(!/\bundefined\b|\bnull\b/i.test(b.text), `Invalid token in block ${b.id}`);
          if (b.kind === 'verse') verseCount++;
          if (b.kind === 'quote') quoteCount++;
        }
        for (const fn of t.footnotes) {
          assert.ok(fn.id && fn.block && fn.paragraphs.length > 0, `Invalid footnote ${fn.id}`);
          assert.ok(t.blocks.some((b) => b.id === fn.block), `Footnote ${fn.id} references missing block ${fn.block}`);
        }
      }
      assert.ok(totalBlocks >= 300, `Expected >= 300 blocks, got ${totalBlocks}`);
      assert.ok(totalFootnotes >= 10, `Expected >= 10 footnotes, got ${totalFootnotes}`);
      assert.ok(verseCount > 0, 'Expected verse blocks');
      assert.ok(quoteCount > 0, 'Expected blockquote blocks');

      // Validate corpus runtime helpers, labels, annotation offsets, and real TF-IDF graph
      const script = await buildCorpusScript(dirA);
      const A = evalCorpus(script);

      const allIds = [
        ...A.works.map((w) => w.id),
        ...A.texts.map((t) => t.id),
        ...A.annotations.map((a) => a.id),
        ...A.manuscripts.map((m) => m.id),
        ...A.manuscripts.flatMap((m) => m.chapters.map((c) => c.id)),
        ...A.manuscripts.flatMap((m) => m.characters.map((c) => c.id)),
        ...A.memories.map((h) => h.id),
      ];
      for (const id of allIds) {
        assert.ok(A.get(id) !== null, `A.get(${id}) returned null`);
        const lbl = A.label(id);
        assert.ok(typeof lbl === 'string' && lbl.trim().length > 0, `Empty label for ${id}`);
        assert.ok(!/\bundefined\b|\bnull\b|\bNaN\b/i.test(lbl), `Bad label for ${id}: ${lbl}`);
      }

      for (const a of A.annotations) {
        assert.ok(a.quote.length > 0, `Empty quote on ${a.id}`);
        const targetText = A.textOf(a.target);
        assert.equal(targetText.slice(a.start, a.end), a.quote, `Offset mismatch on ${a.id} (${a.target})`);
        for (const linkId of a.links) {
          assert.ok(A.get(linkId) !== null, `Dangling link ${linkId} on annotation ${a.id}`);
        }
      }

      for (const h of A.memories) {
        assert.ok(h.text.length > 0, `Empty memory body on ${h.id}`);
        for (const linkId of h.links) {
          assert.ok(A.get(linkId) !== null, `Dangling link ${linkId} on memory ${h.id}`);
        }
      }

      const g = A.makeGraph({ seed: 1 });
      assert.equal(g.stats.synthetic, 0, 'Graph must contain zero synthetic nodes');
      const crossWorkEdges = g.edges.filter((e) => e.why && e.why.startsWith('Shared distinctive vocabulary'));
      assert.ok(crossWorkEdges.length > 0, 'Expected genuine cross-work TF-IDF edges across topical clusters');
      for (const nd of g.nodes) {
        assert.ok(!/\bundefined\b|\bnull\b/i.test(nd.label), `Bad graph node label: ${nd.label}`);
      }
    });

    // 3. Explicit count overrides, --books 0, and --force top-up/overwrite
    await check('supports --chapters, --notes, --manuscripts, --memories, --books 0, and --force', async () => {
      const dirZero = path.join(tmpRoot, 'zero');
      const rZero = runSeedCli(['--archive', dirZero, '--books', '0']);
      assert.equal(rZero.status, 0, `Zero seed failed: ${rZero.stderr || rZero.stdout}`);
      const hZero = await getArchiveHealth(dirZero);
      assert.deepEqual(hZero.counts, {
        works: 0,
        texts: 0,
        annotations: 0,
        manuscripts: 0,
        memory: 0,
        summons: 0,
      });

      const dirCustom = path.join(tmpRoot, 'custom');
      const r1 = runSeedCli([
        '--archive', dirCustom,
        '--books', '8',
        '--seed', '7',
        '--chapters', '4',
        '--notes', '12',
        '--manuscripts', '2',
        '--memories', '4',
      ]);
      assert.equal(r1.status, 0, `Custom seed failed: ${r1.stderr || r1.stdout}`);
      const h1 = await getArchiveHealth(dirCustom);
      assert.equal(h1.counts.works, 8);
      assert.equal(h1.counts.texts, 32);
      assert.equal(h1.counts.annotations, 12);
      assert.equal(h1.counts.manuscripts, 2);
      assert.equal(h1.counts.memory, 4);

      // Without --force, existing books are untouched
      const rSkip = runSeedCli(['--archive', dirCustom, '--books', '12', '--seed', '7']);
      assert.equal(rSkip.status, 0);
      assert.match(rSkip.stdout, /already has 8 books/i);
      const hSkip = await getArchiveHealth(dirCustom);
      assert.equal(hSkip.counts.works, 8);

      // With --force, regenerates and tops up cleanly (including trimming stale 4th chapters)
      const rForce = runSeedCli([
        '--archive', dirCustom,
        '--books', '12',
        '--seed', '7',
        '--chapters', '3',
        '--notes', '15',
        '--manuscripts', '3',
        '--memories', '5',
        '--force',
      ]);
      assert.equal(rForce.status, 0, `Force seed failed: ${rForce.stderr || rForce.stdout}`);
      const hForce = await getArchiveHealth(dirCustom);
      assert.equal(hForce.counts.works, 12);
      assert.equal(hForce.counts.texts, 36);
      assert.equal(hForce.counts.annotations, 15);
      assert.equal(hForce.counts.manuscripts, 3);
      assert.equal(hForce.counts.memory, 5);
    });

    // 4. --books 100 speed and valid archive layout
    await check('--books 100 generates fast with valid archive layout', async () => {
      const dir100 = path.join(tmpRoot, 'hundred');
      const t0 = Date.now();
      const res = runSeedCli(['--archive', dir100, '--books', '100', '--seed', '9']);
      const elapsed = Date.now() - t0;
      assert.equal(res.status, 0, `--books 100 failed: ${res.stderr || res.stdout}`);
      assert.ok(elapsed < 10000, `--books 100 took too long: ${elapsed}ms`);

      for (const rel of [
        'books',
        'notes',
        'manuscripts',
        'memory/yours',
        'memory/agents/claude',
        'memory/agents/codex',
        'memory/agents/antigravity',
        'summons',
      ]) {
        const st = await fs.stat(path.join(dir100, rel));
        assert.ok(st.isDirectory(), `Missing archive directory: ${rel}`);
      }

      const health = await getArchiveHealth(dir100);
      assert.equal(health.ok, true);
      assert.equal(health.counts.works, 100);
      assert.ok(health.counts.texts >= 300, `Expected >= 300 chapters, got ${health.counts.texts}`);
      assert.ok(health.counts.annotations >= 40, `Expected >= 40 notes, got ${health.counts.annotations}`);
      assert.ok(health.counts.manuscripts >= 4, `Expected >= 4 manuscripts, got ${health.counts.manuscripts}`);
      assert.ok(health.counts.memory >= 15, `Expected >= 15 memories, got ${health.counts.memory}`);
    });

    // 5. Invalid flags exit non-zero with plain error message
    await check('invalid flags exit non-zero with plain error messages', async () => {
      // Invalid flags exit non-zero with plain error message
      const badCases = [
        ['--books', '-1'],
        ['--books', 'abc'],
        ['--books', '3.5'],
        ['--books'],
        ['--books', '--force'],
        ['--chapters', '0'],
        ['--chapters', '3'],
        ['--notes', '-2'],
        ['--manuscripts', 'many'],
        ['--memories', '-1'],
        ['--seed', 'nope'],
        ['--archive'],
        ['--archive', ''],
        ['--bogus-flag'],
      ];

      for (const args of badCases) {
        assert.throws(() => parseSeedArgs(args), (err) => {
          assert.ok(err instanceof Error && err.message.trim().length > 0);
          return true;
        }, `Expected parseSeedArgs to reject: ${args.join(' ')}`);
      }

      // Verify CLI exits non-zero with plain error messages and no stack trace
      for (const args of [['--books', '-1'], ['--chapters', '3'], ['--bogus-flag']]) {
        const r = runSeedCli(args);
        assert.notEqual(r.status, 0, `Expected non-zero exit for: ${args.join(' ')}`);
        const combined = (r.stderr + '\n' + r.stdout).trim();
        assert.ok(combined.length > 0, `Expected error message for: ${args.join(' ')}`);
        assert.ok(!/at\s+\S+\s+\(file:\/\//.test(combined), `Expected plain error without stack trace for ${args.join(' ')}: ${combined}`);
      }
    });

    // 6. Without --force, refuse when ANY collection has content (manuscripts, notes, memory/yours, memory/her, summons)
    await check('without --force, refuses when manuscripts, notes, memory, legacy memory/her, or summons have content', async () => {
      // Manuscript-only archive (exact reproduction of Salt and Timber / Granite Lichens)
      const msOnly = path.join(tmpRoot, 'ms-only');
      const msDir = path.join(msOnly, 'manuscripts', 'ms-salt-and-timber');
      await fs.mkdir(msDir, { recursive: true });
      const userChapter = 'My own opening paragraph that must never be overwritten.\n';
      const userMeta = JSON.stringify({ id: 'ms-salt-and-timber', title: 'Salt and Timber', kind: 'novel' }, null, 2);
      await fs.writeFile(path.join(msDir, '01-granite-lichens.md'), userChapter, 'utf8');
      await fs.writeFile(path.join(msDir, 'manuscript.json'), userMeta, 'utf8');

      const snapBefore = await snapshotDir(msOnly);
      const rMs = runSeedCli(['--archive', msOnly, '--books', '5']);
      assert.equal(rMs.status, 0, `Expected exit 0 refusing manuscript-only archive: ${rMs.stderr}`);
      assert.match(rMs.stdout, /already has 1 manuscript; nothing to do/i);
      const snapAfter = await snapshotDir(msOnly);
      assert.equal(snapAfter.size, snapBefore.size, 'Refused run must not create or remove any files');
      assert.equal(await fs.readFile(path.join(msDir, '01-granite-lichens.md'), 'utf8'), userChapter);
      assert.equal(await fs.readFile(path.join(msDir, 'manuscript.json'), 'utf8'), userMeta);

      // Starter mode also refuses a manuscript-only archive
      const rMsStarter = runSeedCli(['--archive', msOnly]);
      assert.equal(rMsStarter.status, 0);
      assert.match(rMsStarter.stdout, /already has 1 manuscript; nothing to do/i);
      assert.equal((await snapshotDir(msOnly)).size, snapBefore.size);

      // Notes-only, memory/yours-only, legacy memory/her-only, and summons-only archives
      const singleCollections = [
        { name: 'notes-only', rel: path.join('notes', 'w-custom.jsonl'), content: '{"id":"a-user","quote":"keep"}\n', match: /note file/i },
        { name: 'mem-yours-only', rel: path.join('memory', 'yours', '2025-01-02-mine.md'), content: 'My memory.\n', match: /memory/i },
        { name: 'mem-her-only', rel: path.join('memory', 'her', '2024-03-04-legacy.md'), content: 'Legacy memory.\n', match: /memory/i },
        { name: 'summons-only', rel: path.join('summons', 's-01.json'), content: '{"id":"s-01","prompt":"hi"}\n', match: /summon/i },
      ];
      for (const sc of singleCollections) {
        const dir = path.join(tmpRoot, sc.name);
        const filePath = path.join(dir, sc.rel);
        await fs.mkdir(path.dirname(filePath), { recursive: true });
        await fs.writeFile(filePath, sc.content, 'utf8');
        const before = await snapshotDir(dir);
        const res = runSeedCli(['--archive', dir, '--books', '3']);
        assert.equal(res.status, 0, `Refusal failed for ${sc.name}: ${res.stderr}`);
        assert.match(res.stdout, sc.match, `Expected collection mention for ${sc.name}: ${res.stdout}`);
        const after = await snapshotDir(dir);
        assert.equal(after.size, before.size, `${sc.name}: refused run modified files`);
        assert.equal(await fs.readFile(filePath, 'utf8'), sc.content);
      }
    });

    // 7. --force preserves user notes, edited chapters, user manuscripts, and memories in .trash/ and never unlinks
    await check('--force moves user notes, edited chapters, manuscripts, and memories to .trash intact', async () => {
      const dir = path.join(tmpRoot, 'force-trash');
      const r1 = runSeedCli(['--archive', dir, '--books', '5', '--notes', '0', '--seed', '1']);
      assert.equal(r1.status, 0, `Initial seed failed: ${r1.stderr || r1.stdout}`);

      const arch1 = await loadArchive(dir);
      assert.equal(arch1.works.length, 5);
      const firstWorkId = arch1.works[0].id;

      // Add a user annotation, edit a chapter, add a user manuscript, add a user memory
      const userNoteLine = JSON.stringify({
        id: 'a-user-01',
        workId: firstWorkId,
        textId: arch1.texts[0].id,
        target: arch1.texts[0].blocks[0].id,
        quote: 'user quote',
        start: 0,
        end: 10,
        kind: 'note',
        note: 'Never delete this personal note.',
      }) + '\n';
      await fs.writeFile(path.join(dir, 'notes', `${firstWorkId}.jsonl`), userNoteLine, 'utf8');

      const editedChapterPath = path.join(dir, 'books', firstWorkId, 'text', '001.json');
      const editedChapterContent = JSON.stringify({ id: arch1.texts[0].id, title: 'My Edited Chapter', blocks: [{ id: 'b1', kind: 'p', text: 'Custom personal edit.' }] }, null, 2);
      await fs.writeFile(editedChapterPath, editedChapterContent, 'utf8');

      const userMsDir = path.join(dir, 'manuscripts', 'ms-personal-draft');
      await fs.mkdir(userMsDir, { recursive: true });
      const userMsChapter = 'Handwritten manuscript chapter that must survive --force.\n';
      await fs.writeFile(path.join(userMsDir, '01-opening.md'), userMsChapter, 'utf8');

      const userMemContent = '---\ntitle: Personal Journal\n---\n\nKept safely in trash.\n';
      await fs.writeFile(path.join(dir, 'memory', 'yours', '2026-04-10-personal.md'), userMemContent, 'utf8');

      const r2 = runSeedCli(['--archive', dir, '--books', '5', '--notes', '0', '--seed', '1', '--force']);
      assert.equal(r2.status, 0, `--force failed: ${r2.stderr || r2.stdout}`);

      const trashEntries = await fs.readdir(path.join(dir, '.trash'));
      assert.equal(trashEntries.length, 1, `Expected 1 trash backup folder, got ${trashEntries.length}`);
      const backup = path.join(dir, '.trash', trashEntries[0]);

      assert.equal(
        await fs.readFile(path.join(backup, 'notes', `${firstWorkId}.jsonl`), 'utf8'),
        userNoteLine,
        'User note must be preserved intact in .trash'
      );
      assert.equal(
        await fs.readFile(path.join(backup, 'books', firstWorkId, 'text', '001.json'), 'utf8'),
        editedChapterContent,
        'Edited chapter must be preserved intact in .trash'
      );
      assert.equal(
        await fs.readFile(path.join(backup, 'manuscripts', 'ms-personal-draft', '01-opening.md'), 'utf8'),
        userMsChapter,
        'User manuscript chapter must be preserved intact in .trash'
      );
      assert.equal(
        await fs.readFile(path.join(backup, 'memory', 'yours', '2026-04-10-personal.md'), 'utf8'),
        userMemContent,
        'User memory must be preserved intact in .trash'
      );

      // Verify seed-generator.mjs contains no fs.unlink or fs.rm calls
      const genSrc = await fs.readFile(path.join(APP_DIR, 'scripts', 'seed-generator.mjs'), 'utf8');
      assert.ok(!/\bfs\.(unlink|rm)\b/.test(genSrc), 'seed-generator.mjs must never call fs.unlink or fs.rm');
    });

    // 8. --force with different seed leaves exact counts and zero duplicate annotation ids, and --books 0 --force clears via .trash
    await check('--force with another seed leaves exact counts, zero duplicate annotation ids, and --books 0 --force empties to .trash', async () => {
      const dir = path.join(tmpRoot, 'force-reseed');
      assert.equal(runSeedCli(['--archive', dir, '--books', '5']).status, 0);
      assert.equal(runSeedCli(['--archive', dir, '--books', '30', '--force']).status, 0);
      const r3 = runSeedCli(['--archive', dir, '--books', '30', '--seed', '2', '--force']);
      assert.equal(r3.status, 0, `Seed 2 --force failed: ${r3.stderr || r3.stdout}`);

      const arch = await loadArchive(dir);
      assert.equal(arch.works.length, 30, `Expected exactly 30 books, got ${arch.works.length}`);
      const annIds = arch.annotations.map((a) => a.id);
      assert.equal(new Set(annIds).size, annIds.length, 'Found duplicate annotation IDs after --force with new seed');
      assert.equal(arch.memories.length, 6, `Expected 6 memories for 30 books, got ${arch.memories.length}`);

      // --books 0 --force moves all existing collections into .trash and leaves 0 books
      const rZero = runSeedCli(['--archive', dir, '--books', '0', '--force']);
      assert.equal(rZero.status, 0, `--books 0 --force failed: ${rZero.stderr || rZero.stdout}`);
      const hZero = await getArchiveHealth(dir);
      assert.deepEqual(hZero.counts, {
        works: 0,
        texts: 0,
        annotations: 0,
        manuscripts: 0,
        memory: 0,
        summons: 0,
      });

      const trashDirs = await fs.readdir(path.join(dir, '.trash'));
      assert.equal(trashDirs.length, 3, `Expected 3 distinct .trash backups across 3 --force runs, got ${trashDirs.length}`);
    });

    // 9. Invoking seed.mjs through a symlink / junction runs normally
    await check('invoking seed.mjs through a junction or symlink executes seeding', async () => {
      const linkDir = path.join(tmpRoot, 'app-link');
      const outDir = path.join(tmpRoot, 'via-link-archive');
      await fs.symlink(APP_DIR, linkDir, process.platform === 'win32' ? 'junction' : 'dir');
      try {
        const linkedScript = path.join(linkDir, 'scripts', 'seed.mjs');
        const res = spawnSync(process.execPath, [linkedScript, '--archive', outDir, '--books', '4', '--seed', '3'], {
          cwd: APP_DIR,
          encoding: 'utf8',
          timeout: 60000,
        });
        assert.equal(res.status, 0, `Linked invocation failed: ${res.stderr || res.stdout}`);
        assert.match(res.stdout, /Seeded 4 books/i, `Expected seeding output via link, got: ${res.stdout}`);
        const health = await getArchiveHealth(outDir);
        assert.equal(health.counts.works, 4);
      } finally {
        await fs.unlink(linkDir).catch(() => {});
      }
    });

    // 10. --archive pointing to an existing regular file prints plain error and exits non-zero
    await check('--archive pointing to an existing regular file exits non-zero with plain error', async () => {
      const regularFile = path.join(tmpRoot, 'not-a-directory.txt');
      await fs.writeFile(regularFile, 'plain file\n', 'utf8');

      for (const extraArgs of [['--books', '5'], []]) {
        const r = runSeedCli(['--archive', regularFile, ...extraArgs]);
        assert.notEqual(r.status, 0, 'Expected non-zero exit when --archive is a regular file');
        const combined = (r.stderr + '\n' + r.stdout).trim();
        assert.match(combined, /Archive path exists and is not a directory\./);
        assert.ok(!/EEXIST/i.test(combined), `Should not expose raw EEXIST error: ${combined}`);
        assert.ok(!/at\s+\S+\s+\(file:\/\//.test(combined), `Should not expose stack trace: ${combined}`);
      }
    });

    // 11. 500 books have 100% unique short titles and varied, non-repeating paragraph frames
    await check('--books 500 produces unique short titles and non-repeating paragraph sentence frames', async () => {
      const dir500 = path.join(tmpRoot, 'five-hundred');
      const r = runSeedCli(['--archive', dir500, '--books', '500', '--seed', '1', '--chapters', '1', '--notes', '0', '--manuscripts', '0', '--memories', '0']);
      assert.equal(r.status, 0, `--books 500 failed: ${r.stderr || r.stdout}`);

      const arch = await loadArchive(dir500);
      assert.equal(arch.works.length, 500);

      const shortTitles = arch.works.map((w) => w.short.toLowerCase());
      assert.equal(
        new Set(shortTitles).size,
        500,
        `Expected 500 unique short titles, got ${new Set(shortTitles).size}`
      );

      // Verify no paragraph repeats the same sentence frame (checked by normalized 4-word opening)
      let paragraphsChecked = 0;
      for (const t of arch.texts) {
        for (const b of t.blocks) {
          if (b.kind !== 'p' || b.type !== 'para') continue;
          const sentences = b.text.split(/(?<=[.!?])\s+/).filter(Boolean);
          if (sentences.length < 2) continue;
          paragraphsChecked += 1;
          const openings = sentences.map((s) => s.split(/\s+/).slice(0, 4).join(' ').toLowerCase());
          assert.equal(
            new Set(openings).size,
            openings.length,
            `Repeated sentence frame in ${t.id} ${b.id}: ${b.text}`
          );
        }
      }
      assert.ok(paragraphsChecked > 500, `Expected > 500 paragraphs checked, got ${paragraphsChecked}`);
    });
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`\nseed suite finished, failed: ${failed}`);
  process.exit(failed ? 1 : 0);
}

await run();

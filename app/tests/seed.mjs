// Tests for app/scripts/seed.mjs and app/scripts/seed-generator.mjs.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

import { loadArchive, getArchiveHealth } from '../server/archive.mjs';
import { buildCorpusScript } from '../server/corpus.mjs';
import { parseSeedArgs } from '../scripts/seed.mjs';
import {
  inspectExistingArchive,
  moveExistingCollectionsToTrash,
  planSyntheticArchive,
} from '../scripts/seed-generator.mjs';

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

async function runSeedCli(args, scriptPath = SEED_SCRIPT) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [scriptPath, ...args], {
      cwd: APP_DIR,
      encoding: 'utf8',
      timeout: 120000,
      maxBuffer: 10 * 1024 * 1024,
    });
    return { status: 0, stdout, stderr };
  } catch (err) {
    return {
      status: typeof err.code === 'number' ? err.code : 1,
      stdout: err.stdout || '',
      stderr: err.stderr || '',
    };
  }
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

async function statSnapshotDir(rootDir) {
  const out = new Map();
  async function walk(cur) {
    const entries = await fs.readdir(cur, { withFileTypes: true });
    for (const e of entries) {
      const full = path.join(cur, e.name);
      if (e.isDirectory()) {
        await walk(full);
      } else if (e.isFile()) {
        const rel = path.relative(rootDir, full).replaceAll('\\', '/');
        const st = await fs.stat(full);
        out.set(rel, { size: st.size, mtimeMs: st.mtimeMs });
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

async function runTasks(tasks, concurrency = 4) {
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
    while (next < tasks.length) {
      const idx = next++;
      await tasks[idx]();
    }
  });
  await Promise.all(workers);
}

async function run() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-seed-test-'));

  try {
    await runTasks([
      // 1. Plain starter seed on a manuscript-only archive imports all 10 starter books,
      // leaves the manuscript untouched, and is idempotent on a second run.
      () => check('plain starter seed imports 10 books without touching manuscripts and is idempotent on second run', async () => {
        const dir = path.join(tmpRoot, 'starter');
        const msDir = path.join(dir, 'manuscripts', 'ms-salt-and-timber');
        await fs.mkdir(msDir, { recursive: true });
        const userChapter = 'My own opening paragraph that must never be overwritten.\n';
        const userMeta = JSON.stringify({ id: 'ms-salt-and-timber', title: 'Salt and Timber', kind: 'novel' }, null, 2);
        await fs.writeFile(path.join(msDir, '01-granite-lichens.md'), userChapter, 'utf8');
        await fs.writeFile(path.join(msDir, 'manuscript.json'), userMeta, 'utf8');

        const r1 = await runSeedCli(['--archive', dir]);
        assert.equal(r1.status, 0, `First seed failed: ${r1.stderr || r1.stdout}`);
        assert.equal(await fs.readFile(path.join(msDir, '01-granite-lichens.md'), 'utf8'), userChapter);
        assert.equal(await fs.readFile(path.join(msDir, 'manuscript.json'), 'utf8'), userMeta);

        const bookIds = (await fs.readdir(path.join(dir, 'books'))).sort();
        assert.equal(bookIds.length, 10, `Expected 10 starter works, got ${bookIds.length}`);
        let totalTexts = 0;
        for (const id of bookIds) {
          const meta = JSON.parse(await fs.readFile(path.join(dir, 'books', id, 'meta.json'), 'utf8'));
          assert.equal(meta.id, id);
          assert.ok(Array.isArray(meta.textIds) && meta.textIds.length > 0, `Missing chapters for ${id}`);
          totalTexts += meta.textIds.length;
        }
        assert.ok(totalTexts > 50, `Expected starter texts > 50, got ${totalTexts}`);

        const snap1 = await statSnapshotDir(dir);
        const r2 = await runSeedCli(['--archive', dir]);
        assert.equal(r2.status, 0, `Second seed failed: ${r2.stderr || r2.stdout}`);
        assert.match(r2.stdout, /already has 10 books; nothing to do/i);

        const snap2 = await statSnapshotDir(dir);
        assert.equal(snap2.size, snap1.size, 'Idempotent run changed file count');
        for (const [rel, meta] of snap1) {
          assert.deepEqual(snap2.get(rel), meta, `Idempotent run modified ${rel}`);
        }
      }),

      // 8. --force with different seed leaves exact counts and zero duplicate annotation ids, and --books 0 --force clears via .trash
      () => check('--force with another seed leaves exact counts, zero duplicate annotation ids, and --books 0 --force empties to .trash', async () => {
        const dir = path.join(tmpRoot, 'force-reseed');
        assert.equal((await runSeedCli(['--archive', dir, '--books', '5'])).status, 0);
        assert.equal((await runSeedCli(['--archive', dir, '--books', '12', '--force'])).status, 0);
        const r3 = await runSeedCli(['--archive', dir, '--books', '12', '--seed', '2', '--force']);
        assert.equal(r3.status, 0, `Seed 2 --force failed: ${r3.stderr || r3.stdout}`);

        const arch = await loadArchive(dir);
        assert.equal(arch.works.length, 12, `Expected exactly 12 books, got ${arch.works.length}`);
        const annIds = arch.annotations.map((a) => a.id);
        assert.equal(new Set(annIds).size, annIds.length, 'Found duplicate annotation IDs after --force with new seed');
        assert.equal(arch.memories.length, 5, `Expected 5 memories for 12 books, got ${arch.memories.length}`);

        // --books 0 --force moves all existing collections into .trash and leaves 0 books
        const rZero = await runSeedCli(['--archive', dir, '--books', '0', '--force']);
        assert.equal(rZero.status, 0, `--books 0 --force failed: ${rZero.stderr || rZero.stdout}`);
        const hZero = await getArchiveHealth(dir);
        assert.deepEqual(hZero.counts, {
          works: 0,
          texts: 0,
          annotations: 0,
          manuscripts: 0,
          memory: 0,
          notes: 0,
          summons: 0,
        });

        const trashDirs = await fs.readdir(path.join(dir, '.trash'));
        assert.equal(trashDirs.length, 3, `Expected 3 distinct .trash backups across 3 --force runs, got ${trashDirs.length}`);
      }),

      // 2. Deterministic --books 25 --seed 42 across two runs + deep archive & graph validation
      () => check('--books 25 --seed 42 is byte-for-byte deterministic and loads cleanly', async () => {
        const dirA = path.join(tmpRoot, 'det-a');
        const dirB = path.join(tmpRoot, 'det-b');

        const [rA, rB] = await Promise.all([
          runSeedCli(['--archive', dirA, '--books', '25', '--seed', '42']),
          runSeedCli(['--archive', dirB, '--books', '25', '--seed', '42']),
        ]);
        assert.equal(rA.status, 0, `Run A failed: ${rA.stderr || rA.stdout}`);
        assert.equal(rB.status, 0, `Run B failed: ${rB.stderr || rB.stdout}`);

        const [snapA, snapB] = await Promise.all([snapshotDir(dirA), snapshotDir(dirB)]);
        assert.equal(snapA.size, snapB.size, `File count mismatch: ${snapA.size} vs ${snapB.size}`);
        for (const [rel, meta] of snapA) {
          assert.deepEqual(snapB.get(rel), meta, `Non-deterministic file: ${rel}`);
          if (rel.startsWith('manuscripts/')) {
            const [stA, stB] = await Promise.all([
              fs.stat(path.join(dirA, rel)),
              fs.stat(path.join(dirB, rel)),
            ]);
            assert.equal(Math.round(stA.mtimeMs), Math.round(stB.mtimeMs), `Non-deterministic manuscript mtime: ${rel}`);
            assert.ok(stA.mtimeMs <= Date.UTC(2026, 11, 16), `Manuscript mtime should come from seeded dates, not wall clock: ${rel}`);
          }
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
        const crossWorkEdges = g.edges.filter((e) => e.why && e.why.startsWith('Both use '));
        assert.ok(crossWorkEdges.length > 0, 'Expected genuine cross-work TF-IDF edges across topical clusters');
        for (const nd of g.nodes) {
          assert.ok(!/\bundefined\b|\bnull\b/i.test(nd.label), `Bad graph node label: ${nd.label}`);
        }
      }),

      // 3. Explicit count overrides, --books 0, and --force top-up/overwrite
      () => check('supports --chapters, --notes, --manuscripts, --memories, --books 0, and --force', async () => {
        const dirZero = path.join(tmpRoot, 'zero');
        const rZero = await runSeedCli(['--archive', dirZero, '--books', '0']);
        assert.equal(rZero.status, 0, `Zero seed failed: ${rZero.stderr || rZero.stdout}`);
        const hZero = await getArchiveHealth(dirZero);
        assert.deepEqual(hZero.counts, {
          works: 0,
          texts: 0,
          annotations: 0,
          manuscripts: 0,
          memory: 0,
          notes: 0,
          summons: 0,
        });

        const dirCustom = path.join(tmpRoot, 'custom');
        const r1 = await runSeedCli([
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
        const rSkip = await runSeedCli(['--archive', dirCustom, '--books', '12', '--seed', '7']);
        assert.equal(rSkip.status, 0);
        assert.match(rSkip.stdout, /already has 8 books/i);
        const hSkip = await getArchiveHealth(dirCustom);
        assert.equal(hSkip.counts.works, 8);

        // With --force, regenerates and tops up cleanly (including trimming stale 4th chapters)
        const rForce = await runSeedCli([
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
      }),

      // 4. --books 60 speed and valid archive layout
      () => check('--books 60 generates fast with valid archive layout', async () => {
        const dir60 = path.join(tmpRoot, 'sixty');
        const t0 = Date.now();
        const res = await runSeedCli(['--archive', dir60, '--books', '60', '--seed', '9']);
        const elapsed = Date.now() - t0;
        assert.equal(res.status, 0, `--books 60 failed: ${res.stderr || res.stdout}`);
        assert.ok(elapsed < 30_000, `--books 60 took too long: ${elapsed}ms`);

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
          const st = await fs.stat(path.join(dir60, rel));
          assert.ok(st.isDirectory(), `Missing archive directory: ${rel}`);
        }

        const health = await getArchiveHealth(dir60);
        assert.equal(health.ok, true);
        assert.equal(health.counts.works, 60);
        assert.ok(health.counts.texts >= 180, `Expected >= 180 chapters, got ${health.counts.texts}`);
        assert.ok(health.counts.annotations >= 24, `Expected >= 24 notes, got ${health.counts.annotations}`);
        assert.ok(health.counts.manuscripts >= 4, `Expected >= 4 manuscripts, got ${health.counts.manuscripts}`);
        assert.ok(health.counts.memory >= 10, `Expected >= 10 memories, got ${health.counts.memory}`);
      }),

      // 5. Invalid flags exit non-zero with plain error message
      () => check('invalid flags exit non-zero with plain error messages', async () => {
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
        await Promise.all([['--books', '-1'], ['--chapters', '3'], ['--bogus-flag']].map(async (args) => {
          const r = await runSeedCli(args);
          assert.notEqual(r.status, 0, `Expected non-zero exit for: ${args.join(' ')}`);
          const combined = (r.stderr + '\n' + r.stdout).trim();
          assert.ok(combined.length > 0, `Expected error message for: ${args.join(' ')}`);
          assert.ok(!/at\s+\S+\s+\(file:\/\//.test(combined), `Expected plain error without stack trace for ${args.join(' ')}: ${combined}`);
        }));
      }),

      // 6a. --books guards books/notes/manuscripts/memory (and ignores summons/)
      () => check('--books refuses non-empty manuscripts/notes/memory and leaves summons/ untouched', async () => {
        const singleCollections = [
          {
            name: 'ms-refuse',
            rel: path.join('manuscripts', 'ms-salt-and-timber', '01-granite-lichens.md'),
            content: 'My own opening paragraph that must never be overwritten.\n',
            match: /1 manuscript; nothing to do/i,
          },
          {
            name: 'notes-only',
            rel: path.join('notes', 'w-custom.jsonl'),
            content: '{"id":"a-user","quote":"keep"}\n',
            match: /note file/i,
          },
          {
            name: 'mem-yours-only',
            rel: path.join('memory', 'yours', '2025-01-02-mine.md'),
            content: 'My memory.\n',
            match: /memory/i,
          },
          {
            name: 'mem-her-only',
            rel: path.join('memory', 'her', '2024-03-04-legacy.md'),
            content: 'Legacy memory.\n',
            match: /memory/i,
          },
        ];

        await Promise.all([
          ...singleCollections.map(async (sc) => {
            const dir = path.join(tmpRoot, sc.name);
            const filePath = path.join(dir, sc.rel);
            await fs.mkdir(path.dirname(filePath), { recursive: true });
            await fs.writeFile(filePath, sc.content, 'utf8');
            const before = await snapshotDir(dir);
            const res = await runSeedCli(['--archive', dir, '--books', '3']);
            assert.equal(res.status, 0, `Refusal failed for ${sc.name}: ${res.stderr}`);
            assert.match(res.stdout, sc.match, `Expected collection mention for ${sc.name}: ${res.stdout}`);
            const after = await snapshotDir(dir);
            assert.equal(after.size, before.size, `${sc.name}: refused run modified files`);
            assert.equal(await fs.readFile(filePath, 'utf8'), sc.content);
          }),
          // summons/-only archive is NOT blocked by --books and summons/ is never moved or modified
          (async () => {
            const summonsOnly = path.join(tmpRoot, 'summons-only');
            const summonFile = path.join(summonsOnly, 'summons', 's-01.json');
            const summonContent = '{"id":"s-01","prompt":"hi"}\n';
            await fs.mkdir(path.dirname(summonFile), { recursive: true });
            await fs.writeFile(summonFile, summonContent, 'utf8');

            const rSum = await runSeedCli(['--archive', summonsOnly, '--books', '3', '--seed', '5']);
            assert.equal(rSum.status, 0, `--books on summons-only archive failed: ${rSum.stderr || rSum.stdout}`);
            assert.match(rSum.stdout, /Seeded 3 books/i);
            assert.equal(await fs.readFile(summonFile, 'utf8'), summonContent, 'summons/ file must remain untouched');
            const hSum = await getArchiveHealth(summonsOnly);
            assert.equal(hSum.counts.works, 3);
            assert.equal(hSum.counts.summons, 1);

            // Even with --force, summons/ stays in place and is not moved to .trash
            const rSumForce = await runSeedCli(['--archive', summonsOnly, '--books', '2', '--seed', '5', '--force']);
            assert.equal(rSumForce.status, 0, `--books --force on summons archive failed: ${rSumForce.stderr || rSumForce.stdout}`);
            assert.equal(await fs.readFile(summonFile, 'utf8'), summonContent, 'summons/ file must stay untouched on --force');
          })(),
        ]);
      }),

      // 6b. Starter booksOnly inspection & trash scope moves ONLY books/, leaving manuscripts/notes/memory/summons intact
      () => check('starter booksOnly scope inspects and trashes only books/ while leaving other collections intact', async () => {
        const dir = path.join(tmpRoot, 'starter-force-only-books');
        const existingBookDir = path.join(dir, 'books', 'w-old-book');
        const msDir = path.join(dir, 'manuscripts', 'ms-personal');
        const notePath = path.join(dir, 'notes', 'w-user.jsonl');
        const memPath = path.join(dir, 'memory', 'yours', '2026-04-12-keep.md');
        const summonPath = path.join(dir, 'summons', 's-keep.json');
        await Promise.all([
          fs.mkdir(existingBookDir, { recursive: true }),
          fs.mkdir(msDir, { recursive: true }),
          fs.mkdir(path.dirname(notePath), { recursive: true }),
          fs.mkdir(path.dirname(memPath), { recursive: true }),
          fs.mkdir(path.dirname(summonPath), { recursive: true }),
        ]);
        const oldBookMeta = '{"id":"w-old-book","title":"Old Book"}\n';
        const userChapter = 'Personal draft chapter.\n';
        const userNote = '{"id":"a-user","quote":"keep"}\n';
        const userMem = 'Keep this memory.\n';
        const userSummon = '{"id":"s-keep","prompt":"hi"}\n';
        await Promise.all([
          fs.writeFile(path.join(existingBookDir, 'meta.json'), oldBookMeta, 'utf8'),
          fs.writeFile(path.join(msDir, '01-draft.md'), userChapter, 'utf8'),
          fs.writeFile(notePath, userNote, 'utf8'),
          fs.writeFile(memPath, userMem, 'utf8'),
          fs.writeFile(summonPath, userSummon, 'utf8'),
        ]);

        const insp = await inspectExistingArchive(dir, { booksOnly: true });
        assert.equal(insp.hasContent, true);
        assert.equal(insp.summary, '1 book');

        const moved = await moveExistingCollectionsToTrash(dir, { booksOnly: true });
        assert.equal(moved.moved, 1);
        assert.ok(moved.trashDir);
        assert.deepEqual(await fs.readdir(path.join(dir, 'books')), []);
        assert.equal(await fs.readFile(path.join(msDir, '01-draft.md'), 'utf8'), userChapter);
        assert.equal(await fs.readFile(notePath, 'utf8'), userNote);
        assert.equal(await fs.readFile(memPath, 'utf8'), userMem);
        assert.equal(await fs.readFile(summonPath, 'utf8'), userSummon);
        assert.deepEqual(await fs.readdir(moved.trashDir), ['books'], 'Starter --force must move ONLY books/ to .trash');
        assert.equal(await fs.readFile(path.join(moved.trashDir, 'books', 'w-old-book', 'meta.json'), 'utf8'), oldBookMeta);

        // After books/ is empty, booksOnly inspection reports no content even though other collections remain
        const inspAfter = await inspectExistingArchive(dir, { booksOnly: true });
        assert.equal(inspAfter.hasContent, false);
      }),

      // 7. --force preserves user notes, edited chapters, user manuscripts, and memories in .trash/ and never unlinks
      () => check('--force moves user notes, edited chapters, manuscripts, and memories to .trash intact', async () => {
        const dir = path.join(tmpRoot, 'force-trash');
        const r1 = await runSeedCli(['--archive', dir, '--books', '5', '--notes', '0', '--seed', '1']);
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

        const r2 = await runSeedCli(['--archive', dir, '--books', '5', '--notes', '0', '--seed', '1', '--force']);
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
      }),

      // 9. Invoking seed.mjs through a symlink / junction runs normally
      () => check('invoking seed.mjs through a junction or symlink executes seeding', async () => {
        const linkDir = path.join(tmpRoot, 'app-link');
        const outDir = path.join(tmpRoot, 'via-link-archive');
        await fs.symlink(APP_DIR, linkDir, process.platform === 'win32' ? 'junction' : 'dir');
        try {
          const linkedScript = path.join(linkDir, 'scripts', 'seed.mjs');
          const res = await runSeedCli(['--archive', outDir, '--books', '4', '--seed', '3'], linkedScript);
          assert.equal(res.status, 0, `Linked invocation failed: ${res.stderr || res.stdout}`);
          assert.match(res.stdout, /Seeded 4 books/i, `Expected seeding output via link, got: ${res.stdout}`);
          const health = await getArchiveHealth(outDir);
          assert.equal(health.counts.works, 4);
        } finally {
          await fs.unlink(linkDir).catch(() => {});
        }
      }),

      // 10. --archive pointing to an existing regular file or beneath a file prints plain error and exits non-zero
      () => check('--archive pointing to a regular file or beneath one exits non-zero with plain error', async () => {
        const regularFile = path.join(tmpRoot, 'not-a-directory.txt');
        await fs.writeFile(regularFile, 'plain file\n', 'utf8');

        await Promise.all([
          ...[['--books', '5'], []].map(async (extraArgs) => {
            const r = await runSeedCli(['--archive', regularFile, ...extraArgs]);
            assert.notEqual(r.status, 0, 'Expected non-zero exit when --archive is a regular file');
            const combined = (r.stderr + '\n' + r.stdout).trim();
            assert.match(combined, /Archive path exists and is not a directory\./);
            assert.ok(!/EEXIST/i.test(combined), `Should not expose raw EEXIST error: ${combined}`);
            assert.ok(!/at\s+\S+\s+\(file:\/\//.test(combined), `Should not expose stack trace: ${combined}`);
          }),
          ...[path.join(regularFile, 'sub'), path.join(regularFile, 'sub', 'deep')].flatMap((nested) =>
            [['--books', '5'], []].map(async (extraArgs) => {
              const r = await runSeedCli(['--archive', nested, ...extraArgs]);
              assert.notEqual(r.status, 0, `Expected non-zero exit for ${nested}`);
              const combined = (r.stderr + '\n' + r.stdout).trim();
              assert.match(combined, /Archive path cannot be created because a parent is not a directory\./);
              assert.ok(!/ENOTDIR/i.test(combined), `Should not expose raw ENOTDIR error: ${combined}`);
              assert.ok(!/at\s+\S+\s+\(file:\/\//.test(combined), `Should not expose stack trace: ${combined}`);
            })
          ),
        ]);
      }),

      // 11. 500 books have 100% unique short titles and varied, non-repeating paragraph frames (fast in-memory plan check)
      () => check('500-book plan produces unique short titles and non-repeating paragraph sentence frames', async () => {
        const plan = planSyntheticArchive({
          books: 500,
          seed: 1,
          chapters: 1,
          notes: 0,
          manuscripts: 0,
          memories: 0,
        });
        assert.equal(plan.bookPlans.length, 500);

        const shortTitles = plan.bookPlans.map((bp) => bp.meta.short.toLowerCase());
        assert.equal(
          new Set(shortTitles).size,
          500,
          `Expected 500 unique short titles, got ${new Set(shortTitles).size}`
        );

        // Verify no paragraph repeats the same sentence frame (checked by normalized 4-word opening)
        let paragraphsChecked = 0;
        for (const bp of plan.bookPlans) {
          for (const ch of bp.chapters) {
            for (const b of ch.data.blocks) {
              if (b.kind !== 'p' || b.type !== 'para') continue;
              const sentences = b.text.split(/(?<=[.!?])\s+/).filter(Boolean);
              if (sentences.length < 2) continue;
              paragraphsChecked += 1;
              const openings = sentences.map((s) => s.split(/\s+/).slice(0, 4).join(' ').toLowerCase());
              assert.equal(
                new Set(openings).size,
                openings.length,
                `Repeated sentence frame in ${ch.data.id} ${b.id}: ${b.text}`
              );
            }
          }
        }
        assert.ok(paragraphsChecked > 500, `Expected > 500 paragraphs checked, got ${paragraphsChecked}`);
      }),
    ], 4);
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`\nseed suite finished, failed: ${failed}`);
  process.exit(failed ? 1 : 0);
}

await run();

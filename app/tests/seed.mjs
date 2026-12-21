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
        const r = runSeedCli(args);
        assert.notEqual(r.status, 0, `Expected non-zero exit for: ${args.join(' ')}`);
        const combined = (r.stderr + '\n' + r.stdout).trim();
        assert.ok(combined.length > 0, `Expected error message for: ${args.join(' ')}`);
        assert.ok(!/at\s+\S+\s+\(file:\/\//.test(combined), `Expected plain error without stack trace for ${args.join(' ')}: ${combined}`);
      }
    });
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`\nseed suite finished, failed: ${failed}`);
  process.exit(failed ? 1 : 0);
}

await run();

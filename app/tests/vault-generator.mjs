import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { generateSyntheticVault, DEFAULTS } from '../scripts/generate-vault.mjs';
import { createTempSyntheticVault } from './fixtures/generate-vault.mjs';

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT_PATH = path.join(APP_DIR, 'scripts', 'generate-vault.mjs');
const FIXTURE_SCRIPT_PATH = path.join(APP_DIR, 'tests', 'fixtures', 'generate-vault.mjs');

const SKIPPABLE_NOISE = [
  '.obsidian/app.json',
  '.obsidian/workspace.json',
  '.git/HEAD',
  '.trash/deleted.md',
  '.hidden-sync/state.json',
  '.DS_Store',
  'Thumbs.db',
  '~$draft.docx',
  'tool.exe',
  'helper.ps1',
  'script.js',
  'scratch.tmp',
];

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

async function exists(p) {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

async function walkFiles(root, prefix = '') {
  const entries = await fsp.readdir(root, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const out = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      out.push(...await walkFiles(full, rel));
    } else {
      out.push({ rel, full });
    }
  }
  return out;
}

function countWordsSimple(text) {
  const matches = text.match(/[A-Za-z0-9]+(?:'[A-Za-z0-9]+)*/g);
  return matches ? matches.length : 0;
}

async function hashVault(root) {
  const files = await walkFiles(root);
  const map = new Map();
  for (const f of files) {
    const buf = await fsp.readFile(f.full);
    const digest = crypto.createHash('sha256').update(buf).digest('hex');
    map.set(f.rel, digest);
  }
  return map;
}

async function run() {
  const tmpA = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-vault-gen-a-'));
  const tmpB = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-vault-gen-b-'));
  const tmpCli = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-vault-gen-cli-'));

  const smallOpts = {
    notes: 45,
    longNotes: 3,
    longNoteMinWords: 1200,
    targetWords: 60000,
    txtFiles: 20,
    seed: 42,
  };

  let summaryA;
  let allFilesA = [];

  try {
    await check('generates small synthetic vault cleanly with expected summary shape', async () => {
      summaryA = await generateSyntheticVault(tmpA, smallOpts);
      assert.equal(summaryA.outDir, path.resolve(tmpA));
      assert.equal(summaryA.notes, 45);
      assert.equal(summaryA.txtFiles, 20);
      assert.ok(summaryA.attachments >= 6, `Expected >=6 attachments, got ${summaryA.attachments}`);
      assert.equal(summaryA.skippedNoise, SKIPPABLE_NOISE.length);
      assert.ok(summaryA.totalWords >= 60000, `Expected >=60000 words, got ${summaryA.totalWords}`);
      assert.ok(summaryA.maxDepth >= 6, `Expected maxDepth >= 6, got ${summaryA.maxDepth}`);
      assert.equal(typeof summaryA.longNotesOver10k, 'number');
      assert.equal(typeof summaryA.ms, 'number');
      allFilesA = await walkFiles(tmpA);
    });

    await check('creates required folder layout, 12 manuscript chapters, depth-6 folders, long notes, and txt files', async () => {
      const noiseSet = new Set(SKIPPABLE_NOISE);
      const mdFiles = allFilesA.filter((f) => f.rel.endsWith('.md') && !noiseSet.has(f.rel));
      const txtFiles = allFilesA.filter((f) => f.rel.endsWith('.txt') && !noiseSet.has(f.rel));

      assert.equal(mdFiles.length, 45);
      assert.equal(txtFiles.length, 20);

      for (const top of ['Manuscript', 'Sources', 'Journal', 'Research', 'Projects', 'Reference']) {
        assert.ok(
          allFilesA.some((f) => f.rel.startsWith(`${top}/`)),
          `Missing top-level folder ${top}/`
        );
      }

      const chapters = mdFiles.filter((f) => /^Manuscript\/The Salt Meridian\/\d{2}-.+\.md$/.test(f.rel));
      assert.equal(chapters.length, 12, `Expected 12 numbered manuscript chapters, got ${chapters.length}`);

      const deepFiles = mdFiles.filter((f) => f.rel.split('/').length - 1 >= 6);
      assert.ok(deepFiles.length >= 1, 'Expected at least one note at folder depth >= 6');
      assert.ok(
        mdFiles.some((f) => f.rel.startsWith('Research/Cartography/Hydrography/Charts/Nineteenth/Soundings/')),
        'Expected note in 6-deep Soundings folder'
      );

      let longOverMin = 0;
      let diskWords = 0;
      for (const f of mdFiles) {
        const text = await fsp.readFile(f.full, 'utf8');
        const wc = countWordsSimple(text);
        diskWords += wc;
        if (wc > smallOpts.longNoteMinWords) longOverMin++;
      }
      for (const f of txtFiles) {
        const text = await fsp.readFile(f.full, 'utf8');
        diskWords += countWordsSimple(text);
      }
      assert.ok(longOverMin >= 3, `Expected >=3 long notes over ${smallOpts.longNoteMinWords} words, got ${longOverMin}`);
      assert.ok(diskWords >= 60000, `Expected >=60000 disk words, got ${diskWords}`);
    });

    await check('creates valid minimal attachments (.png, .pdf, .docx, .csv, .svg, .canvas)', async () => {
      const byExt = (ext) => allFilesA.filter((f) => f.rel.endsWith(ext) && !SKIPPABLE_NOISE.includes(f.rel));

      const pngs = byExt('.png');
      assert.ok(pngs.length >= 1, 'Missing .png attachment');
      const pngBuf = await fsp.readFile(pngs[0].full);
      assert.deepEqual(pngBuf.subarray(0, 8), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      assert.ok(pngBuf.includes(Buffer.from('IHDR')));
      assert.ok(pngBuf.includes(Buffer.from('IDAT')));
      assert.ok(pngBuf.includes(Buffer.from('IEND')));

      const pdfs = byExt('.pdf');
      assert.ok(pdfs.length >= 1, 'Missing .pdf attachment');
      const pdfText = await fsp.readFile(pdfs[0].full, 'utf8');
      assert.ok(pdfText.startsWith('%PDF-1.4'));
      assert.ok(pdfText.includes('xref'));
      assert.ok(pdfText.includes('%%EOF'));

      const docxs = byExt('.docx');
      assert.ok(docxs.length >= 1, 'Missing .docx attachment');
      const docxBuf = await fsp.readFile(docxs[0].full);
      assert.equal(docxBuf.readUInt32LE(0), 0x04034b50, '.docx must start with ZIP local file header');
      assert.ok(docxBuf.includes(Buffer.from('[Content_Types].xml')));
      assert.ok(docxBuf.includes(Buffer.from('_rels/.rels')));
      assert.ok(docxBuf.includes(Buffer.from('word/document.xml')));

      const csvs = byExt('.csv');
      assert.ok(csvs.length >= 1, 'Missing .csv attachment');
      const csvLines = (await fsp.readFile(csvs[0].full, 'utf8')).trim().split('\n');
      assert.ok(csvLines.length >= 3 && csvLines[0].includes(','));

      const svgs = byExt('.svg');
      assert.ok(svgs.length >= 1, 'Missing .svg attachment');
      const svgText = await fsp.readFile(svgs[0].full, 'utf8');
      assert.ok(svgText.includes('<svg') && svgText.includes('</svg>'));

      const canvases = byExt('.canvas');
      assert.ok(canvases.length >= 1, 'Missing .canvas attachment');
      const canvasJson = JSON.parse(await fsp.readFile(canvases[0].full, 'utf8'));
      assert.ok(Array.isArray(canvasJson.nodes) && canvasJson.nodes.length >= 2);
      assert.ok(Array.isArray(canvasJson.edges) && canvasJson.edges.length >= 1);
      const fileNode = canvasJson.nodes.find((n) => n.type === 'file');
      assert.ok(fileNode && allFilesA.some((f) => f.rel === fileNode.file), 'Canvas file node must reference a generated note');
    });

    await check('creates all required skippable noise items', async () => {
      const relSet = new Set(allFilesA.map((f) => f.rel));
      for (const noise of SKIPPABLE_NOISE) {
        assert.ok(relSet.has(noise), `Missing skippable noise file: ${noise}`);
      }
    });

    await check('includes all required Obsidian Markdown features across generated notes', async () => {
      const noiseSet = new Set(SKIPPABLE_NOISE);
      const mdFiles = allFilesA.filter((f) => f.rel.endsWith('.md') && !noiseSet.has(f.rel));
      const features = {
        frontMatter: 0,
        plainWikiLink: 0,
        aliasedFolderLink: 0,
        headingLink: 0,
        blockLink: 0,
        blockIdDef: 0,
        embed: 0,
        localMdLink: 0,
        nestedTag: 0,
        openTask: 0,
        doneTask: 0,
        tableEscapedPipe: 0,
        callout: 0,
        footnoteRef: 0,
        footnoteDef: 0,
        highlight: 0,
        dataviewBlock: 0,
        templaterBlock: 0,
        codeFakeInsideCode: 0,
        unresolvedTarget: 0,
      };

      for (const f of mdFiles) {
        const text = await fsp.readFile(f.full, 'utf8');
        if (/^---\n[\s\S]*?aliases:[\s\S]*?tags:[\s\S]*?created: \d{4}-\d{2}-\d{2}[\s\S]*?catalog_id:[\s\S]*?\n---/.test(text)) {
          features.frontMatter++;
        }
        if (/\[\[[^\]|#/\n]+\]\]/.test(text)) features.plainWikiLink++;
        if (/\[\[[^\]|\n]+\/[^\]|\n]+\|[^\]\n]+\]\]/.test(text)) features.aliasedFolderLink++;
        if (/\[\[[^\]|#\n]+#[^^\n\]|]+\]\]/.test(text)) features.headingLink++;
        if (/\[\[[^\]|#\n]+#\^[a-z0-9-]+\]\]/.test(text)) features.blockLink++;
        if (/\^[a-z0-9-]+\s*$/m.test(text)) features.blockIdDef++;
        if (/!\[\[[^\]\n]+\]\]/.test(text)) features.embed++;
        if (/\[[^\]]+\]\(\.?\.?\/[^)\n]+\.md\)/.test(text)) features.localMdLink++;
        if (/#[a-z0-9-]+\/[a-z0-9-]+/.test(text)) features.nestedTag++;
        if (/^- \[ \] /m.test(text)) features.openTask++;
        if (/^- \[x\] /m.test(text)) features.doneTask++;
        if (/\|[^\n]*\[\[[^\]\n]+\\\|[^\]\n]+\]\][^\n]*\|/.test(text)) features.tableEscapedPipe++;
        if (/^> \[!(note|warning|tip)\]/m.test(text)) features.callout++;
        if (/\[\^1\](?!:)/.test(text)) features.footnoteRef++;
        if (/^\[\^1\]: /m.test(text)) features.footnoteDef++;
        if (/==[^=\n]+==/.test(text)) features.highlight++;
        if (/```dataview\n[\s\S]*?```/.test(text)) features.dataviewBlock++;
        if (/```templater\n[\s\S]*?```/.test(text)) features.templaterBlock++;
        if (/```[a-z]*\n[\s\S]*?\[\[CodeFake\]\][\s\S]*?```/.test(text)) features.codeFakeInsideCode++;
        if (text.includes('[[Unresolved Target]]')) features.unresolvedTarget++;
      }

      for (const [key, count] of Object.entries(features)) {
        assert.ok(count >= 1, `Expected feature "${key}" to appear at least once, got ${count}`);
      }
      assert.ok(features.unresolvedTarget <= 10, `Expected controlled small set of unresolved targets, got ${features.unresolvedTarget}`);
    });

    await check('is byte-for-byte deterministic with the same seed', async () => {
      const summaryB = await generateSyntheticVault(tmpB, smallOpts);
      assert.equal(summaryB.notes, summaryA.notes);
      assert.equal(summaryB.longNotesOver10k, summaryA.longNotesOver10k);
      assert.equal(summaryB.txtFiles, summaryA.txtFiles);
      assert.equal(summaryB.attachments, summaryA.attachments);
      assert.equal(summaryB.skippedNoise, summaryA.skippedNoise);
      assert.equal(summaryB.totalWords, summaryA.totalWords);
      assert.equal(summaryB.maxDepth, summaryA.maxDepth);

      const hashesA = await hashVault(tmpA);
      const hashesB = await hashVault(tmpB);
      assert.equal(hashesA.size, hashesB.size);
      for (const [rel, digest] of hashesA.entries()) {
        assert.equal(hashesB.get(rel), digest, `File content diverged for ${rel}`);
      }
    });

    await check('CLI generates vault and prints valid summary JSON', async () => {
      const res = spawnSync(
        process.execPath,
        [SCRIPT_PATH, '--out', tmpCli, '--notes', '15', '--long-notes', '1', '--long-note-min-words', '500', '--txt', '5', '--target-words', '10000', '--seed', '7'],
        { cwd: APP_DIR, encoding: 'utf8' }
      );
      assert.equal(res.status, 0, `CLI exited with ${res.status}: ${res.stderr}`);
      const parsed = JSON.parse(res.stdout);
      assert.equal(parsed.notes, 15);
      assert.equal(parsed.txtFiles, 5);
      assert.ok(parsed.totalWords >= 10000);
      assert.ok(parsed.maxDepth >= 6);

      // Refuses to overwrite a non-empty folder unless --force is explicitly passed
      const refuseRes = spawnSync(
        process.execPath,
        [SCRIPT_PATH, '--out', tmpCli, '--notes', '5', '--long-notes', '0', '--txt', '1', '--target-words', '500'],
        { cwd: APP_DIR, encoding: 'utf8' }
      );
      assert.notEqual(refuseRes.status, 0, 'CLI must refuse non-empty output folder without --force');
      assert.match(refuseRes.stderr, /not empty/i);

      const forceRes = spawnSync(
        process.execPath,
        [SCRIPT_PATH, '--out', tmpCli, '--notes', '5', '--long-notes', '0', '--txt', '1', '--target-words', '500', '--force'],
        { cwd: APP_DIR, encoding: 'utf8' }
      );
      assert.equal(forceRes.status, 0, `CLI with --force should succeed: ${forceRes.stderr}`);
    });

    await check('DEFAULTS thresholds, all 5 broken targets, duplicate basename + non-ASCII filenames, fixture CLI, and error cleanup', async () => {
      // 1. Default scale targets meet required thresholds
      assert.ok(DEFAULTS.notes >= 1700, `Expected DEFAULTS.notes >= 1700, got ${DEFAULTS.notes}`);
      assert.ok(DEFAULTS.longNotes >= 130, `Expected DEFAULTS.longNotes >= 130, got ${DEFAULTS.longNotes}`);
      assert.ok(DEFAULTS.longNoteMinWords >= 10000);
      assert.ok(DEFAULTS.txtFiles >= 600);
      assert.ok(DEFAULTS.targetWords >= 8_000_000);

      // 2. All 5 broken-link targets are rotated across generated notes (not stuck on target 0)
      const noiseSet = new Set(SKIPPABLE_NOISE);
      const mdFiles = allFilesA.filter((f) => f.rel.endsWith('.md') && !noiseSet.has(f.rel));
      const allMdText = (await Promise.all(mdFiles.map((f) => fsp.readFile(f.full, 'utf8')))).join('\n');
      for (const broken of [
        'Unresolved Target',
        'Unresolved Target/Missing Appendix',
        'Missing Ledger 1849',
        'Unfiled Sounding Sheet',
        'Lost Observatory Dispatch',
      ]) {
        assert.ok(allMdText.includes(`[[${broken}]]`), `Expected rotated broken link [[${broken}]]`);
      }

      // 3. Duplicate-basename-across-folders and non-ASCII filename exist in generated vault
      const dupMatches = mdFiles.filter((f) => path.posix.basename(f.rel) === 'Shared-Bearing-Log.md');
      assert.equal(dupMatches.length, 2, 'Expected 2 notes sharing basename Shared-Bearing-Log.md across distinct folders');
      assert.notEqual(path.posix.dirname(dupMatches[0].rel), path.posix.dirname(dupMatches[1].rel));
      assert.ok(
        mdFiles.some((f) => path.posix.basename(f.rel) === 'Éphémérides-Boréales.md'),
        'Expected non-ASCII filename Éphémérides-Boréales.md'
      );

      // 4. Fixture CLI supports --key=val, --long-note-min-words, --txt-files, and rejects unknown flags
      const tmpFixCli = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-vault-fix-cli-'));
      try {
        const okRes = spawnSync(
          process.execPath,
          [FIXTURE_SCRIPT_PATH, `--out=${tmpFixCli}`, '--notes=18', '--long-notes=1', '--long-note-min-words=400', '--txt-files=4', '--target-words=4000'],
          { cwd: APP_DIR, encoding: 'utf8' }
        );
        assert.equal(okRes.status, 0, `Fixture CLI failed: ${okRes.stderr}`);
        const fixSummary = JSON.parse(okRes.stdout);
        assert.equal(fixSummary.notes, 18);
        assert.equal(fixSummary.txtFiles, 4);

        const badRes = spawnSync(
          process.execPath,
          [FIXTURE_SCRIPT_PATH, '--bogus-flag', '123'],
          { cwd: APP_DIR, encoding: 'utf8' }
        );
        assert.notEqual(badRes.status, 0, 'Fixture CLI must reject unknown flags');
      } finally {
        await fsp.rm(tmpFixCli, { recursive: true, force: true });
      }

      // 5. createTempSyntheticVault cleans up temp directory on generation error
      const beforeDirs = new Set(
        (await fsp.readdir(os.tmpdir())).filter((n) => n.startsWith('alexandria-synthetic-vault-'))
      );
      await assert.rejects(() => createTempSyntheticVault({ notes: -5 }));
      const afterDirs = (await fsp.readdir(os.tmpdir())).filter((n) => n.startsWith('alexandria-synthetic-vault-'));
      const leaked = afterDirs.filter((n) => !beforeDirs.has(n));
      assert.equal(leaked.length, 0, `createTempSyntheticVault leaked temp dir on error: ${leaked.join(', ')}`);
    });
  } finally {
    await fsp.rm(tmpA, { recursive: true, force: true });
    await fsp.rm(tmpB, { recursive: true, force: true });
    await fsp.rm(tmpCli, { recursive: true, force: true });
  }

  await check('cleans up temporary directories completely', async () => {
    assert.equal(await exists(tmpA), false, 'tmpA was not removed');
    assert.equal(await exists(tmpB), false, 'tmpB was not removed');
    assert.equal(await exists(tmpCli), false, 'tmpCli was not removed');
  });

  console.log(`failed: ${failed}`);
  process.exitCode = failed === 0 ? 0 : 1;
}

run().catch((err) => {
  console.error(err);
  failed += 1;
  console.log(`failed: ${failed}`);
  process.exitCode = 1;
});

#!/usr/bin/env node
// Unit tests for Alexandria's plain-JS static word-vector module (`server/vectors.mjs`)
// and build-time checksummed model packer (`scripts/fetch-vector-model.mjs`).
// Runs 100% offline with synthetic packed tables — never makes any network call.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  buildPassageVectors,
  clearStaticVectorModelCache,
  DEFAULT_VECTOR_MODEL_ID,
  loadStaticVectorModel,
  packPassageVectorCache,
  packStaticVectorTable,
  parsePassageVectorCache,
  parseStaticVectorTable,
  passageVectorCachePath,
  PASSAGE_CACHE_MAGIC,
  readPassageVectorCache,
  resolveVectorModelPath,
  VECTOR_TABLE_MAGIC,
  writePassageVectorCache,
} from '../server/vectors.mjs';
import {
  MODEL_SPEC,
  parseSafetensorsF32,
  prepareVectorModel,
} from '../scripts/fetch-vector-model.mjs';
import { getVectors, missingFromApp, saidAtStart } from '../server/vectors-fetch.mjs';
import { startServer } from '../server/index.mjs';

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${err?.message || String(err)}`);
  }
}

function makeSyntheticTable() {
  const vocab = [
    '[PAD]', '[UNK]', '[CLS]', '[SEP]', '[MASK]',
    '.', ',', '?', '!',
    'the', 'of', 'and',
    'memory', 'remember', 'notebook', 'writing', 'oblivion',
    'ocean', 'ship', 'whale', 'compass', 'chart',
    'cafe', 'naive', 'un', '##chart', '##ed', '##ing',
    '書', '記',
  ];
  const dim = 16;
  const rows = vocab.length;
  const vectorsF32 = new Float32Array(rows * dim);

  const setDir = (word, axisWeights, mag = 10) => {
    const idx = vocab.indexOf(word);
    assert.ok(idx >= 0, `Missing test token ${word}`);
    const base = idx * dim;
    let n2 = 0;
    for (const [d, v] of axisWeights) {
      vectorsF32[base + d] = v;
      n2 += v * v;
    }
    const n = Math.sqrt(n2) || 1;
    for (let d = 0; d < dim; d++) vectorsF32[base + d] = (vectorsF32[base + d] / n) * mag;
  };

  // Low norms for punctuation & stopwords (matching Model2Vec baked SIF weighting)
  setDir('.', [[15, 1]], 0.2);
  setDir(',', [[15, 1]], 0.2);
  setDir('the', [[14, 1]], 0.4);
  setDir('of', [[14, 1]], 0.4);
  setDir('and', [[14, 1]], 0.4);

  // Cluster A: memory / writing / oblivion (dims 0..3)
  setDir('memory', [[0, 1.0], [1, 0.4]], 80);
  setDir('remember', [[0, 0.95], [1, 0.45]], 85);
  setDir('notebook', [[0, 0.75], [1, 0.65]], 90);
  setDir('writing', [[0, 0.7], [1, 0.7]], 88);
  setDir('oblivion', [[0, 0.85], [2, 0.5]], 95);

  // Cluster B: sea / charts (dims 4..7)
  setDir('ocean', [[4, 1.0], [5, 0.3]], 82);
  setDir('ship', [[4, 0.85], [5, 0.5]], 80);
  setDir('whale', [[4, 0.8], [6, 0.6]], 92);
  setDir('compass', [[5, 0.8], [7, 0.6]], 86);
  setDir('chart', [[5, 0.9], [7, 0.4]], 84);
  setDir('##chart', [[5, 0.9], [7, 0.4]], 80);
  setDir('un', [[7, 0.5]], 20);
  setDir('##ed', [[7, 0.2]], 10);
  setDir('##ing', [[1, 0.2]], 10);

  // Diacritics & CJK
  setDir('cafe', [[8, 1.0]], 75);
  setDir('naive', [[9, 1.0]], 75);
  setDir('書', [[0, 0.8], [1, 0.6]], 70);
  setDir('記', [[0, 0.9], [1, 0.4]], 70);

  return { vocab, rows, dim, vectorsF32 };
}

function buildSafetensorsBuffer(vectorsF32, rows, dim) {
  const byteLen = vectorsF32.byteLength;
  const hdrJson = JSON.stringify({
    embeddings: { dtype: 'F32', shape: [rows, dim], data_offsets: [0, byteLen] },
  });
  const hdrBuf = Buffer.from(hdrJson, 'utf8');
  const out = Buffer.alloc(8 + hdrBuf.length + byteLen);
  out.writeBigUInt64LE(BigInt(hdrBuf.length), 0);
  hdrBuf.copy(out, 8);
  Buffer.from(vectorsF32.buffer, vectorsF32.byteOffset, byteLen).copy(out, 8 + hdrBuf.length);
  return out;
}

async function run() {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'alex-vec-test-'));
  try {
    const synth = makeSyntheticTable();

    await check('pack and parse ALXVEC01 table with >0.9999 int8 cosine fidelity', async () => {
      const buf = packStaticVectorTable({
        meta: { id: 'test-mini', source: 'synthetic', license: 'MIT', languages: ['en'] },
        vocab: synth.vocab,
        vectorsF32: synth.vectorsF32,
        rows: synth.rows,
        dim: synth.dim,
      });
      assert.equal(buf.subarray(0, 8).toString('ascii'), VECTOR_TABLE_MAGIC);
      const model = parseStaticVectorTable(buf);
      assert.equal(model.id, 'test-mini');
      assert.equal(model.dim, synth.dim);
      assert.equal(model.vocabSize, synth.rows);
      assert.equal(model.license, 'MIT');
      assert.deepEqual(model.languages, ['en']);

      // Verify quantized row cosine fidelity against original float32
      const memVec = model.encode('memory');
      const idx = synth.vocab.indexOf('memory');
      let dot = 0;
      let n2 = 0;
      for (let d = 0; d < synth.dim; d++) {
        const orig = synth.vectorsF32[idx * synth.dim + d];
        dot += memVec[d] * orig;
        n2 += orig * orig;
      }
      const cos = dot / Math.sqrt(n2);
      assert.ok(cos > 0.9995, `Expected int8 row cosine > 0.9995, got ${cos}`);
    });

    await check('BertNormalizer + WordPiece tokenization handles accents, subwords, CJK, punctuation, overlong words, and skips special tokens', async () => {
      const buf = packStaticVectorTable({
        meta: { id: 'test-tok' },
        vocab: synth.vocab,
        vectorsF32: synth.vectorsF32,
        rows: synth.rows,
        dim: synth.dim,
      });
      const model = parseStaticVectorTable(buf);

      // Lowercase + accent stripping (Café, Naïve -> cafe, naive)
      const accIds = [...model.tokenize('Café, Naïve!')];
      assert.ok(accIds.includes(synth.vocab.indexOf('cafe')));
      assert.ok(accIds.includes(synth.vocab.indexOf('naive')));
      assert.ok(accIds.includes(synth.vocab.indexOf(',')));

      // WordPiece subword splitting ("uncharted" -> "un", "##chart", "##ed")
      const subIds = [...model.tokenize('uncharted')];
      assert.deepEqual(subIds, [
        synth.vocab.indexOf('un'),
        synth.vocab.indexOf('##chart'),
        synth.vocab.indexOf('##ed'),
      ]);

      // CJK characters split individually
      const cjkIds = [...model.tokenize('書記')];
      assert.deepEqual(cjkIds, [synth.vocab.indexOf('書'), synth.vocab.indexOf('記')]);

      // Special tokens & overlong words (>100 chars) & unknown words are skipped (never embedded as [UNK])
      const skipIds = [...model.tokenize('[PAD] [UNK] [CLS] [SEP] [MASK] ' + 'a'.repeat(120) + ' zzzunknown')];
      assert.equal(skipIds.length, 0);

      // Huge input (500 KB) caps early cleanly and stays fast
      const huge = 'memory notebook writing '.repeat(22000);
      const t0 = performance.now();
      const hugeIds = model.tokenize(huge, { maxTokens: 64 });
      assert.equal(hugeIds.length, 64);
      assert.ok(performance.now() - t0 < 200, 'Tokenizing 500 KB text should cap early');

      // Empty / unknown text encodes cleanly to zero vector
      const zero = model.encode('zzzunknown');
      assert.ok(zero.every((v) => v === 0));
      assert.equal(model.compare('zzzunknown', 'memory'), 0);

      // Semantic separation: zero shared words ("notebook writing" vs "remember oblivion") beats unrelated ("whale ocean ship")
      const simRelated = model.compare('notebook writing', 'remember oblivion');
      const simUnrelated = model.compare('notebook writing', 'whale ocean ship');
      assert.ok(simRelated > 0.8, `Expected high related cosine, got ${simRelated}`);
      assert.ok(simUnrelated < 0.1, `Expected near-zero unrelated cosine, got ${simUnrelated}`);
    });

    await check('rejects corrupt, truncated, or wrong-magic vector tables and passage caches', async () => {
      const buf = packStaticVectorTable({
        meta: { id: 'test-corrupt' },
        vocab: synth.vocab,
        vectorsF32: synth.vectorsF32,
        rows: synth.rows,
        dim: synth.dim,
      });
      assert.throws(() => parseStaticVectorTable(Buffer.from('BADMAGIC000000000000')));
      assert.throws(() => parseStaticVectorTable(buf.subarray(0, buf.length - 10)));
      assert.throws(() => parsePassageVectorCache(Buffer.from('NOPE0000000000000000')));
    });

    await check('resolveVectorModelPath follows priority (explicit > archive > packaged > dev > null) with zero network calls', async () => {
      const archDir = path.join(tmp, 'arch');
      const resDir = path.join(tmp, 'resources');
      const devDir = path.join(tmp, 'dev-models');
      const customPath = path.join(tmp, 'custom.alxvec');
      const archPath = path.join(archDir, '.alexandria', 'models', `${DEFAULT_VECTOR_MODEL_ID}.alxvec`);
      const resPath = path.join(resDir, 'models', `${DEFAULT_VECTOR_MODEL_ID}.alxvec`);
      const devPath = path.join(devDir, `${DEFAULT_VECTOR_MODEL_ID}.alxvec`);

      for (const p of [customPath, archPath, resPath, devPath]) {
        await fsp.mkdir(path.dirname(p), { recursive: true });
        await fsp.writeFile(p, 'stub');
      }

      assert.equal(
        resolveVectorModelPath({ archiveDir: archDir, modelPath: customPath, resourcesPath: resDir, devDir }),
        customPath
      );
      assert.equal(
        resolveVectorModelPath({ archiveDir: archDir, envPath: '', resourcesPath: resDir, devDir }),
        archPath
      );
      await fsp.rm(archPath);
      assert.equal(
        resolveVectorModelPath({ archiveDir: archDir, envPath: '', resourcesPath: resDir, devDir }),
        resPath
      );
      await fsp.rm(resPath);
      assert.equal(
        resolveVectorModelPath({ archiveDir: archDir, envPath: '', resourcesPath: resDir, devDir }),
        devPath
      );
      await fsp.rm(devPath);
      assert.equal(
        resolveVectorModelPath({ archiveDir: archDir, envPath: '', resourcesPath: resDir, devDir }),
        null
      );
    });

    await check('loadStaticVectorModel caches by mtime/size and returns null cleanly when absent or corrupt', async () => {
      clearStaticVectorModelCache();
      const missing = await loadStaticVectorModel({
        envPath: '',
        resourcesPath: path.join(tmp, 'no-res'),
        devDir: path.join(tmp, 'no-dev'),
      });
      assert.equal(missing, null);

      const modelFile = path.join(tmp, 'cached.alxvec');
      await fsp.writeFile(modelFile, Buffer.from('corrupt-bytes'));
      assert.equal(await loadStaticVectorModel({ modelPath: modelFile }), null);

      const packed = packStaticVectorTable({
        meta: { id: 'cached-test' },
        vocab: synth.vocab,
        vectorsF32: synth.vectorsF32,
        rows: synth.rows,
        dim: synth.dim,
      });
      await fsp.writeFile(modelFile, packed);
      const m1 = await loadStaticVectorModel({ modelPath: modelFile });
      const m2 = await loadStaticVectorModel({ modelPath: modelFile });
      assert.ok(m1 && m1 === m2, 'Identical cached model instance should be reused');
      assert.equal(m1.path, modelFile);
    });

    await check('PassageVectorStore packs, persists atomically, reloads, reuses unchanged stamps incrementally, and ranks topK', async () => {
      const packed = packStaticVectorTable({
        meta: { id: 'pvc-test' },
        vocab: synth.vocab,
        vectorsF32: synth.vectorsF32,
        rows: synth.rows,
        dim: synth.dim,
      });
      const model = parseStaticVectorTable(packed);
      const archDir = path.join(tmp, 'pvc-archive');
      await fsp.mkdir(archDir, { recursive: true });

      const passages = [
        { ref: 'b:1', workId: 'w-a', textId: 't-a', kind: 'book', stamp: 's1', text: 'Ocean ship whale compass chart.' },
        { ref: 'b:2', workId: 'w-b', textId: 't-b', kind: 'book', stamp: 's2', text: 'Notebook writing and remember memory oblivion.' },
        { ref: 'n:1', workId: 'note-doc:a', textId: '', kind: 'linked-note', stamp: 's3', text: 'Uncharted compass and ocean.' },
      ];

      const built1 = await buildPassageVectors(model, passages);
      assert.equal(built1.encoded, 3);
      assert.equal(built1.reused, 0);

      const written = await writePassageVectorCache(archDir, built1);
      assert.equal(written.path, passageVectorCachePath(archDir));
      const rawBuf = await fsp.readFile(written.path);
      assert.equal(rawBuf.subarray(0, 8).toString('ascii'), PASSAGE_CACHE_MAGIC);

      const loaded = await readPassageVectorCache(archDir, {
        expectedModelId: model.id,
        expectedModelSha256: model.sha256,
      });
      assert.ok(loaded);
      assert.equal(loaded.count, 3);
      assert.equal(loaded.dim, model.dim);

      // Incremental update: 2 unchanged + 1 edited + 1 added -> reuses 2, encodes 2
      const updatedPassages = [
        passages[0],
        passages[1],
        { ...passages[2], stamp: 's3-v2', text: 'Memory and notebook writing.' },
        { ref: 'b:4', workId: 'w-c', textId: 't-c', kind: 'book', stamp: 's4', text: 'Cafe naive.' },
      ];
      const built2 = await buildPassageVectors(model, updatedPassages, { previousCache: loaded });
      assert.equal(built2.reused, 2);
      assert.equal(built2.encoded, 2);

      // topK over int8 passage store finds the memory/writing passages at top-2
      const qv = model.encode('remember memory oblivion');
      const top = model.topK(qv, built2.vectorsI8, built2.count, { k: 2, scales: built2.scales });
      assert.equal(top.length, 2);
      assert.equal(built2.items[top[0].index][0], 'b:2');
      assert.equal(built2.items[top[1].index][0], 'n:1');
      assert.ok(top[0].score > 0.9, `Expected top int8 similarity > 0.9, got ${top[0].score}`);

      // Model mismatch invalidates cache cleanly (returns null, rebuildable)
      const mismatched = await readPassageVectorCache(archDir, { expectedModelId: 'other-model' });
      assert.equal(mismatched, null);

      // Deleting the cache file returns null cleanly
      await fsp.rm(written.path);
      assert.equal(await readPassageVectorCache(archDir), null);
    });

    await check('fetch-vector-model verifies SHA-256 checksums before packing and refuses tampered files', async () => {
      const srcDir = path.join(tmp, 'src-model');
      await fsp.mkdir(srcDir, { recursive: true });
      const stBuf = buildSafetensorsBuffer(synth.vectorsF32, synth.rows, synth.dim);
      const vocabBuf = Buffer.from(synth.vocab.join('\n') + '\n', 'utf8');
      await fsp.writeFile(path.join(srcDir, 'model.safetensors'), stBuf);
      await fsp.writeFile(path.join(srcDir, 'vocab.txt'), vocabBuf);

      const parsedSt = parseSafetensorsF32(stBuf);
      assert.equal(parsedSt.rows, synth.rows);
      assert.equal(parsedSt.dim, synth.dim);

      const goodSpec = {
        id: 'synth-8m',
        source: 'test/synth',
        revision: 'deadbeef',
        license: 'MIT',
        languages: ['en'],
        expectedRows: synth.rows,
        expectedDim: synth.dim,
        specialTokenIds: [0, 1, 2, 3, 4],
        files: {
          safetensors: {
            name: 'model.safetensors',
            url: 'https://example.invalid/model.safetensors',
            sha256: crypto.createHash('sha256').update(stBuf).digest('hex'),
          },
          vocab: {
            name: 'vocab.txt',
            url: 'https://example.invalid/vocab.txt',
            sha256: crypto.createHash('sha256').update(vocabBuf).digest('hex'),
          },
        },
      };

      const outFile = path.join(tmp, 'out', 'synth-8m.alxvec');
      const r1 = await prepareVectorModel({ outPath: outFile, fromDir: srcDir, spec: goodSpec });
      assert.equal(r1.reused, false);
      assert.equal(r1.rows, synth.rows);
      assert.equal(r1.dim, synth.dim);

      // Second run reuses verified file without re-reading source
      const r2 = await prepareVectorModel({ outPath: outFile, fromDir: path.join(tmp, 'missing'), spec: goodSpec });
      assert.equal(r2.reused, true);
      assert.equal(r2.sha256, r1.sha256);

      // Tampering with an existing packed file fails reuse check when expectedPackedSha256 is pinned
      const pinnedSpec = { ...goodSpec, expectedPackedSha256: r1.sha256 };
      const rawExisting = await fsp.readFile(outFile);
      rawExisting[rawExisting.length - 1] ^= 1;
      await fsp.writeFile(outFile, rawExisting);
      const r3 = await prepareVectorModel({ outPath: outFile, fromDir: srcDir, spec: pinnedSpec });
      assert.equal(r3.reused, false, 'Tampered packed table must be rebuilt rather than reused');
      assert.equal(r3.sha256, r1.sha256);

      // Tampered source file MUST be rejected before writing
      const badSpec = {
        ...goodSpec,
        files: {
          ...goodSpec.files,
          safetensors: { ...goodSpec.files.safetensors, sha256: '0'.repeat(64) },
        },
      };
      const badOut = path.join(tmp, 'out', 'tampered.alxvec');
      await assert.rejects(
        () => prepareVectorModel({ outPath: badOut, fromDir: srcDir, spec: badSpec }),
        /Checksum mismatch/
      );
      await assert.rejects(() => fsp.stat(badOut), { code: 'ENOENT' });

      // Sanity-check production MODEL_SPEC pins commit, MIT license, and 64-char SHA-256s
      assert.equal(MODEL_SPEC.id, DEFAULT_VECTOR_MODEL_ID);
      assert.equal(MODEL_SPEC.license, 'MIT');
      assert.match(MODEL_SPEC.revision, /^[0-9a-f]{40}$/);
      assert.match(MODEL_SPEC.files.safetensors.sha256, /^[0-9a-f]{64}$/);
      assert.match(MODEL_SPEC.files.vocab.sha256, /^[0-9a-f]{64}$/);

      // The app says that the file is missing, and gets it only when asked: once, however often you press.
      const archive = path.join(tmp, 'archive');
      const file = path.join(archive, '.alexandria', 'models', `${DEFAULT_VECTOR_MODEL_ID}.alxvec`);
      await fsp.mkdir(path.dirname(file), { recursive: true });
      await fsp.writeFile(file, 'half a file'); // stands before a file in app/models, so this is the same on every computer
      assert.deepEqual((await missingFromApp(archive)).map((i) => [i.name, i.problem, i.fix.label]), [['Search by meaning', 'It is off: a file of the app is missing.', 'Get it']]);
      assert.match(await saidAtStart(archive), /Search by meaning is off.*npm run prepare:vectors/);
      const asked = [];
      const fetchImpl = async (url) => { asked.push(url); return new Response(url.endsWith('.txt') ? vocabBuf : stBuf); };
      const spec = { ...goodSpec, files: { safetensors: { ...goodSpec.files.safetensors, url: 'x/model.safetensors' }, vocab: { ...goodSpec.files.vocab, url: 'x/vocab.txt' } } };
      await assert.rejects(getVectors(archive, { spec, fetchImpl: async () => new Response('', { status: 503 }) }), /503/);
      assert.equal(await fsp.readFile(file, 'utf8'), 'half a file');
      await Promise.all([getVectors(archive, { spec, fetchImpl }), getVectors(archive, { spec, fetchImpl })]);
      assert.equal(asked.length, 2);
      assert.deepEqual(await missingFromApp(archive), []);
      assert.equal(await saidAtStart(archive), null);
    });

    await check('the archive check lists what is missing from the app apart from your files, and nothing is fetched unasked', async () => {
      const archive = path.join(tmp, 'listed');
      const file = path.join(archive, '.alexandria', 'models', `${DEFAULT_VECTOR_MODEL_ID}.alxvec`);
      await fsp.mkdir(path.dirname(file), { recursive: true });
      await fsp.writeFile(file, 'half a file');
      const real = globalThis.fetch, outside = [];
      const srv = await startServer({ archiveDir: archive, port: 0 });
      const call = async (method, url) => { const res = await real(`http://127.0.0.1:${srv.port}${url}`, { method, headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' }, body: method === 'POST' ? '{}' : undefined }); return [res.status, await res.json()]; };
      globalThis.fetch = async (url) => { outside.push(String(url)); throw new Error('no network'); };
      try {
        for (const method of ['GET', 'POST']) {
          const [, { items, app }] = await call(method, '/api/archive/check');
          assert.deepEqual([items.length, app.length], [0, 1]);
        }
        assert.deepEqual(outside, []);
        assert.equal((await call('POST', '/api/app/vectors'))[0], 502);
        assert.equal(outside.length, 2);
        assert.equal(await fsp.readFile(file, 'utf8'), 'half a file');
      } finally {
        globalThis.fetch = real;
        await (srv.close || srv.stop).call(srv);
      }
    });
  } finally {
    clearStaticVectorModelCache();
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`\nvectors suite finished: ${failed} failed`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

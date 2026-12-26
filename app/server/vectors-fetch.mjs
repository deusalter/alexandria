// The word vectors that searching by meaning needs: fetched from a pinned commit, checked against their SHA-256,
// packed to 8-bit rows. A build does this (scripts/fetch-vector-model.mjs) and ships the file. The app itself
// fetches it only when the file is missing and you press "Get it" in Settings.
//
// Model: minishlab/potion-base-8M (MIT licence, English, 29,528 WordPiece tokens x 256 dimensions).

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, ensureDir, safeResolve } from './fs-atomic.mjs';
import {
  DEFAULT_VECTOR_MODEL_ID,
  clearStaticVectorModelCache,
  loadStaticVectorModel,
  packStaticVectorTable,
  parseStaticVectorTable,
} from './vectors.mjs';

export const MODEL_SPEC = Object.freeze({
  id: DEFAULT_VECTOR_MODEL_ID,
  source: 'minishlab/potion-base-8M',
  revision: 'bf8b056651a2c21b8d2565580b8569da283cab23',
  license: 'MIT',
  languages: ['en'],
  expectedRows: 29528,
  expectedDim: 256,
  expectedPackedSha256: '3fcf6da71ff50269e1191dfef5b562ae5be41c6893c24c019ab3e6bf7eff3ba6',
  files: {
    safetensors: {
      name: 'model.safetensors',
      url: 'https://huggingface.co/minishlab/potion-base-8M/resolve/bf8b056651a2c21b8d2565580b8569da283cab23/model.safetensors',
      sha256: 'f65d0f325faadc1e121c319e2faa41170d3fa07d8c89abd48ca5358d9a223de2',
    },
    vocab: {
      name: 'vocab.txt',
      url: 'https://huggingface.co/minishlab/potion-base-8M/resolve/bf8b056651a2c21b8d2565580b8569da283cab23/vocab.txt',
      sha256: '1394523a67ddd404a825428018c0582a6998bcfa044ecbcbf1f4d71adb94c61c',
    },
  },
  specialTokenIds: [0, 1, 2, 3, 4],
});

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function parseSafetensorsF32(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) {
    throw new Error('Invalid safetensors file: too small.');
  }
  const hdrLen = Number(buf.readBigUInt64LE(0));
  if (!Number.isSafeInteger(hdrLen) || hdrLen <= 0 || 8 + hdrLen > buf.length) {
    throw new Error('Invalid safetensors header length.');
  }
  const hdr = JSON.parse(buf.subarray(8, 8 + hdrLen).toString('utf8'));
  const tensorName = hdr.embeddings ? 'embeddings' : Object.keys(hdr).find((k) => k !== '__metadata__');
  const meta = tensorName ? hdr[tensorName] : null;
  if (!meta || meta.dtype !== 'F32' || !Array.isArray(meta.shape) || meta.shape.length !== 2) {
    throw new Error(`Unexpected safetensors tensor metadata: ${JSON.stringify(meta)}`);
  }
  const [rows, dim] = meta.shape;
  const [offStart, offEnd] = meta.data_offsets;
  const byteLen = offEnd - offStart;
  if (byteLen !== rows * dim * 4) {
    throw new Error(`Safetensors byte size mismatch: expected ${rows * dim * 4}, got ${byteLen}.`);
  }
  const absStart = 8 + hdrLen + offStart;
  if (absStart + byteLen > buf.length) {
    throw new Error('Safetensors payload truncated.');
  }
  const slice = buf.subarray(absStart, absStart + byteLen);
  const aligned = (slice.byteOffset & 3) === 0 ? slice : Buffer.from(slice);
  const vectorsF32 = new Float32Array(aligned.buffer, aligned.byteOffset, rows * dim);
  return { rows, dim, vectorsF32 };
}

export async function readAndVerifyFile(specFile, { fromDir = null, fetchImpl = fetch } = {}) {
  let buf;
  if (fromDir) {
    buf = await fs.readFile(path.join(fromDir, specFile.name));
  } else {
    const res = await fetchImpl(specFile.url);
    if (!res || !res.ok) {
      throw new Error(`Failed to fetch ${specFile.name} (HTTP ${res?.status || 'error'}).`);
    }
    buf = Buffer.from(await res.arrayBuffer());
  }
  const actual = sha256Hex(buf);
  if (specFile.sha256 && actual !== specFile.sha256) {
    throw new Error(
      `Checksum mismatch for ${specFile.name}: expected ${specFile.sha256}, got ${actual}.`
    );
  }
  return { buf, sha256: actual };
}

/**
 * Fetch (or read from `--from-dir`), verify SHA-256 checksums, quantize to per-row int8,
 * and write the packed `.alxvec` table atomically.
 */
export async function prepareVectorModel({
  outPath,
  fromDir = null,
  force = false,
  spec = MODEL_SPEC,
  fetchImpl = fetch,
} = {}) {
  if (!force) {
    try {
      const existing = await fs.readFile(outPath);
      const parsed = parseStaticVectorTable(existing);
      const srcSha = parsed.meta?.sourceSha256 || {};
      if (
        parsed.id === spec.id &&
        parsed.vocabSize === spec.expectedRows &&
        parsed.dim === spec.expectedDim &&
        srcSha.safetensors === spec.files.safetensors.sha256 &&
        srcSha.vocab === spec.files.vocab.sha256 &&
        (!spec.expectedPackedSha256 || parsed.sha256 === spec.expectedPackedSha256)
      ) {
        return {
          outPath,
          reused: true,
          bytes: existing.length,
          sha256: parsed.sha256,
          rows: parsed.vocabSize,
          dim: parsed.dim,
          license: parsed.license,
          languages: parsed.languages,
        };
      }
    } catch {
      // Missing or stale/corrupt file — rebuild cleanly below.
    }
  }

  const [stFile, vocabFile] = await Promise.all([
    readAndVerifyFile(spec.files.safetensors, { fromDir, fetchImpl }),
    readAndVerifyFile(spec.files.vocab, { fromDir, fetchImpl }),
  ]);

  const { rows, dim, vectorsF32 } = parseSafetensorsF32(stFile.buf);
  if (spec.expectedRows && rows !== spec.expectedRows) {
    throw new Error(`Unexpected row count: expected ${spec.expectedRows}, got ${rows}.`);
  }
  if (spec.expectedDim && dim !== spec.expectedDim) {
    throw new Error(`Unexpected dim: expected ${spec.expectedDim}, got ${dim}.`);
  }

  const vocab = vocabFile.buf.toString('utf8').replace(/\r\n/g, '\n').split('\n');
  if (vocab[vocab.length - 1] === '') vocab.pop();
  if (vocab.length !== rows) {
    throw new Error(`Vocab length (${vocab.length}) does not match safetensors rows (${rows}).`);
  }

  const packed = packStaticVectorTable({
    meta: {
      id: spec.id,
      source: spec.source,
      revision: spec.revision,
      license: spec.license,
      languages: spec.languages,
      specialTokenIds: spec.specialTokenIds,
      sourceSha256: {
        safetensors: stFile.sha256,
        vocab: vocabFile.sha256,
      },
    },
    vocab,
    vectorsF32,
    rows,
    dim,
  });

  // Self-verify round-trip before writing
  const verified = parseStaticVectorTable(packed);
  if (spec.expectedPackedSha256 && verified.sha256 !== spec.expectedPackedSha256) {
    throw new Error(
      `Packed table checksum mismatch: expected ${spec.expectedPackedSha256}, got ${verified.sha256}.`
    );
  }
  await ensureDir(path.dirname(outPath));
  await atomicWriteFile(outPath, packed);

  return {
    outPath,
    reused: false,
    bytes: packed.length,
    sha256: verified.sha256,
    rows: verified.vocabSize,
    dim: verified.dim,
    license: verified.license,
    languages: verified.languages,
  };
}

// ---------- When the file is missing ----------

const MISSING = Object.freeze({
  id: 'app-vectors', code: 'app', file: '', name: 'Search by meaning', href: null, since: null,
  problem: 'It is off: a file of the app is missing.', fix: Object.freeze({ kind: 'fetch', label: 'Get it' }),
});

/** What is missing from the app itself, in the shape of the archive check's items (check/index.mjs). None when all is there. */
export const missingFromApp = async (archiveDir) => ((await loadStaticVectorModel({ archiveDir })) ? [] : [MISSING]);

/** One line for whoever started the server, or null. */
export const saidAtStart = async (archiveDir) => ((await missingFromApp(archiveDir)).length
  ? 'Search by meaning is off: models/potion-base-8M.alxvec is missing. Get it in Settings, Archive, or with: npm run prepare:vectors' : null);

const underWay = new Map();
const PATIENCE = 10 * 60 * 1000; // about 30 MB

/** Gets the file into the archive's caches, where the app looks first and may always write. Only when you ask for it. */
export function getVectors(archiveDir, options = {}) {
  const key = path.resolve(archiveDir);
  if (!underWay.has(key)) {
    underWay.set(key, (async () => {
      const fetchImpl = (url) => fetch(url, { signal: AbortSignal.timeout(PATIENCE) });
      await prepareVectorModel({ fetchImpl, ...options, outPath: safeResolve(archiveDir, '.alexandria', 'models', `${DEFAULT_VECTOR_MODEL_ID}.alxvec`) });
      clearStaticVectorModelCache();
      if ((await missingFromApp(archiveDir)).length) throw new Error('Another file stands before it: see ALEXANDRIA_VECTOR_MODEL.');
    })().finally(() => underWay.delete(key)));
  }
  return underWay.get(key);
}

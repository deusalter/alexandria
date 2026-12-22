#!/usr/bin/env node
// Build-time fetcher and per-row int8 packer for Alexandria's bundled static word-vector table.
// Keeps binary model weights strictly out of git history while shipping them inside release
// installers so Alexandria never makes a network call while you read, search, or write.
//
// Model: minishlab/potion-base-8M (MIT license, English, 29,528 WordPiece tokens x 256 dims)
// Output: app/models/potion-base-8M.alxvec (~7.9 MB uncompressed, per-row int8 quantized)
//
// Usage:
//   node scripts/fetch-vector-model.mjs [--out <path>] [--from-dir <localDir>] [--force]

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWriteFile, ensureDir } from '../server/fs-atomic.mjs';
import {
  DEFAULT_VECTOR_MODEL_ID,
  packStaticVectorTable,
  parseStaticVectorTable,
} from '../server/vectors.mjs';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dir, '..');
const DEFAULT_OUT = path.join(APP_DIR, 'models', `${DEFAULT_VECTOR_MODEL_ID}.alxvec`);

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

async function readAndVerifyFile(specFile, { fromDir = null, fetchImpl = fetch } = {}) {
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
  outPath = DEFAULT_OUT,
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

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  let outPath = DEFAULT_OUT;
  let fromDir = null;
  let force = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out' && args[i + 1]) outPath = path.resolve(args[++i]);
    else if (args[i] === '--from-dir' && args[i + 1]) fromDir = path.resolve(args[++i]);
    else if (args[i] === '--force') force = true;
  }
  const info = await prepareVectorModel({ outPath, fromDir, force });
  const mb = (info.bytes / (1024 * 1024)).toFixed(2);
  console.log(
    `${info.reused ? 'Verified existing' : 'Built'} ${path.basename(info.outPath)} ` +
    `(${info.rows} x ${info.dim}, ${mb} MiB, license=${info.license}, languages=${info.languages.join(',')}, sha256=${info.sha256})`
  );
}

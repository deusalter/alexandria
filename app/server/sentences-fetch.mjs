// The file of sentences.mjs: fetched from a pinned commit, checked against its SHA-256, and packed to a byte for each
// number. A build does this (npm run prepare:vectors) and ships the file, as it does with the word vectors
// (vectors-fetch.mjs). Without it, what stands near your words is found by the words alone.
//
// Model: sentence-transformers/all-MiniLM-L6-v2 (Apache 2.0, English, six layers, 384 numbers).

import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, ensureDir } from './fs-atomic.mjs';
import { readAndVerifyFile } from './vectors-fetch.mjs';

const FROM = 'https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/1110a243fdf4706b3f48f1d95db1a4f5529b4d41/';
export const SENTENCE_SPEC = Object.freeze({
  id: 'all-MiniLM-L6-v2',
  source: 'sentence-transformers/all-MiniLM-L6-v2',
  revision: '1110a243fdf4706b3f48f1d95db1a4f5529b4d41',
  license: 'Apache-2.0',
  languages: ['en'],
  expectedSha256: '10cfaefab8cf45646130c1423e34e1e3d9d02f41f26f76ff158a17a7cb972dd5',
  files: {
    safetensors: { name: 'model.safetensors', url: FROM + 'model.safetensors', sha256: '53aa51172d142c89d9012cce15ae4d6cc0ca6895895114379cacb4fab128d9db' },
    vocab: { name: 'vocab.txt', url: FROM + 'vocab.txt', sha256: '07eced375cec144d27c900241f3e339478dec958f92fddbc551f295c992038a3' },
  },
  specialTokenIds: [0, 100, 101, 102, 103],
});
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/** The numbers of a safetensors file by their name. */
function tensors(buf) {
  const n = Number(buf.readBigUInt64LE(0)), head = JSON.parse(buf.subarray(8, 8 + n).toString('utf8'));
  return (name) => {
    const t = head[name];
    if (t?.dtype !== 'F32') throw new Error(`The model has no ${name}.`);
    const part = Buffer.from(buf.subarray(8 + n + t.data_offsets[0], 8 + n + t.data_offsets[1]));
    return new Float32Array(part.buffer, part.byteOffset, part.length / 4);
  };
}

/** Writes the file, unless the right one is there. fromDir: read the two files there instead of fetching them. */
export async function prepareSentenceModel({ outPath, fromDir = null, force = false, spec = SENTENCE_SPEC, fetchImpl = fetch } = {}) {
  const said = (bytes, reused) => ({ outPath, reused, bytes: bytes.length, sha256: sha(bytes), license: spec.license });
  const there = force ? null : await fsp.readFile(outPath).catch(() => null);
  if (there && sha(there) === spec.expectedSha256) return said(there, true);
  const { packSentenceModel, readSentenceModel } = await import('./sentences.mjs');
  const [weights, vocabFile] = await Promise.all([spec.files.safetensors, spec.files.vocab].map((f) => readAndVerifyFile(f, { fromDir, fetchImpl })));
  const vocab = vocabFile.buf.toString('utf8').replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  const { id, source, revision, license, languages, specialTokenIds } = spec;
  const packed = packSentenceModel({ meta: { id, source, revision, license, languages, specialTokenIds }, vocab, tensor: tensors(weights.buf) });
  readSentenceModel(packed); // it can be read
  if (spec.expectedSha256 && sha(packed) !== spec.expectedSha256) throw new Error(`The packed sentence model is not the one expected: ${sha(packed)}.`);
  await ensureDir(path.dirname(outPath));
  await atomicWriteFile(outPath, packed);
  return said(packed, false);
}

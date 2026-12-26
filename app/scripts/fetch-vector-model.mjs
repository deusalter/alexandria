#!/usr/bin/env node
// Build-time fetcher and per-row int8 packer for Alexandria's bundled static word-vector table.
// Keeps binary model weights strictly out of git history while shipping them inside release
// installers so Alexandria never makes a network call while you read, search, or write.
//
// Model: minishlab/potion-base-8M (MIT license, English, 29,528 WordPiece tokens x 256 dims)
// Output: app/models/potion-base-8M.alxvec (~7.9 MB uncompressed, per-row int8 quantized)
//
// Usage:
//   node scripts/fetch-vector-model.mjs            this one and the sentence model (server/sentences-fetch.mjs)
//   node scripts/fetch-vector-model.mjs [--out <path>] [--from-dir <localDir>] [--force]

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_VECTOR_MODEL_ID } from '../server/vectors.mjs';
import { SENTENCE_SPEC, prepareSentenceModel } from '../server/sentences-fetch.mjs';
import { prepareVectorModel } from '../server/vectors-fetch.mjs';

export { MODEL_SPEC, parseSafetensorsF32, prepareVectorModel } from '../server/vectors-fetch.mjs';

const DEFAULT_OUT = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'models', `${DEFAULT_VECTOR_MODEL_ID}.alxvec`);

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
  if (outPath === DEFAULT_OUT && !fromDir) {
    const said = await prepareSentenceModel({ outPath: path.join(path.dirname(DEFAULT_OUT), `${SENTENCE_SPEC.id}.alxsen`), force });
    console.log(`${said.reused ? 'Verified existing' : 'Built'} ${path.basename(said.outPath)} (${(said.bytes / (1024 * 1024)).toFixed(2)} MiB, license=${said.license}, sha256=${said.sha256})`);
  }
}

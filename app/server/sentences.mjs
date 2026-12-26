// What a sentence says, as a list of numbers: two sentences that say the same lie near each other, though they share no
// word. Worked out on this computer by a small model that has read a great deal of English (all-MiniLM-L6-v2, Apache 2.0),
// whose file is shipped with the app beside the word vectors (vectors.mjs) and fetched and checked in the same way
// (sentences-fetch.mjs). Without the file there is nothing here, and whoever asks does without.
//
// The model is a BERT of six layers. It is written out below: a passage in, 384 numbers out. One loop takes nearly all the
// time, and that one is WebAssembly (sentences-loop.wat). A passage of forty words takes some 30 ms, so they are read in a
// process of their own (sentences-reader.mjs), which gives way to everything else on the computer.

import { fork } from 'node:child_process';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { LOOP } from './sentences-loop.mjs';
import { SENTENCE_SPEC } from './sentences-fetch.mjs';
import { packStaticVectorTable, parseStaticVectorTable, resolveVectorModelPath } from './vectors.mjs';

export const SENTENCE_MODEL_ID = 'all-MiniLM-L6-v2';
export const MAGIC = 'ALXSEN01';
const DIM = 384, WIDE = 1536, LAYERS = 6, HEADS = 12, HEAD = DIM / HEADS, LONGEST = 128, CLS = 101, SEP = 102, TINY = 1e-12;

// ---------- the file ----------
// magic, the length of the table, the table of the words (as in vectors.mjs), then for each part below its rows: for a
// matrix a scale for each row and a byte for each number, for a list its numbers.

const layer = (i) => ['attention.self.query', 'attention.self.key', 'attention.self.value', 'attention.output.dense', 'intermediate.dense', 'output.dense']
  .flatMap((n) => { const out = n === 'intermediate.dense' ? WIDE : DIM; return [[`encoder.layer.${i}.${n}.weight`, out, n === 'output.dense' ? WIDE : DIM], [`encoder.layer.${i}.${n}.bias`, out]]; })
  .concat(['attention.output.LayerNorm', 'output.LayerNorm'].flatMap((n) => [[`encoder.layer.${i}.${n}.weight`, DIM], [`encoder.layer.${i}.${n}.bias`, DIM]]));
export const PARTS = [['embeddings.position_embeddings.weight', LONGEST, DIM], ['embeddings.token_type_embeddings.weight', 1, DIM], ['embeddings.LayerNorm.weight', DIM], ['embeddings.LayerNorm.bias', DIM], ...Array.from({ length: LAYERS }, (_, i) => layer(i)).flat()];

/** tensor(name): its numbers, row by row. meta: as for packStaticVectorTable. */
export function packSentenceModel({ meta, vocab, tensor }) {
  const words = tensor('embeddings.word_embeddings.weight'), table = packStaticVectorTable({ meta, vocab, vectorsF32: words, rows: vocab.length, dim: DIM });
  const head = Buffer.alloc(12), parts = [];
  head.write(MAGIC, 0, 'ascii');
  head.writeUInt32LE(table.length, 8);
  for (const [name, rows, cols] of PARTS) {
    const x = tensor(name);
    if (!cols) { parts.push(Buffer.from(Float32Array.from(x.subarray(0, rows)).buffer)); continue; }
    const scales = new Float32Array(rows), bytes = new Int8Array(rows * cols);
    for (let r = 0; r < rows; r += 1) {
      const row = x.subarray(r * cols, (r + 1) * cols), most = row.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      scales[r] = most / 127;
      for (let c = 0; c < cols; c += 1) bytes[r * cols + c] = most ? Math.round(row[c] / scales[r]) : 0;
    }
    parts.push(Buffer.from(scales.buffer), Buffer.from(bytes.buffer));
  }
  return Buffer.concat([head, table, Buffer.alloc(-table.length & 3), ...parts]);
}

// ---------- the model ----------
// x * (the share of a bell curve that lies below x), read off a table.
const STEP = 512, REACH = 8, bend = new Float32Array(2 * REACH * STEP + 2);
{
  const erf = (z) => { const t = 1 / (1 + 0.5 * Math.abs(z)), r = 1 - t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277))))))))); return z < 0 ? -r : r; };
  for (let i = 0; i < bend.length; i += 1) { const x = i / STEP - REACH; bend[i] = (x / 2) * (1 + erf(x / Math.SQRT2)); }
}

/** The bytes of the file as a model: { id, dim, encode(text) }. */
export function readSentenceModel(file) {
  const buf = Buffer.from(file.buffer, file.byteOffset, file.length);
  if (buf.subarray(0, 8).toString('ascii') !== MAGIC) throw new Error('This is not a sentence model.');
  const size = buf.readUInt32LE(8), table = parseStaticVectorTable(buf.subarray(12, 12 + size));
  const room = PARTS.reduce((n, [, rows, cols]) => n + rows * (cols || 1), 0) * 4 + (LONGEST * (DIM * 6 + WIDE)) * 4;
  const memory = new WebAssembly.Memory({ initial: Math.ceil((room + 4096) / 65536) }), all = new Float32Array(memory.buffer);
  const { times } = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(LOOP, 'base64')), { m: { memory } }).exports;
  let from = 12 + size + (-size & 3), top = 4; // in bytes of the file, in numbers of the memory
  const take = (n) => { const at = top; top += n; return at; }, w = {};
  for (const [name, rows, cols] of PARTS) {
    const at = w[name] = take(rows * (cols || 1)), scales = Float32Array.from({ length: rows }, (_, i) => buf.readFloatLE(from + i * 4));
    from += rows * 4;
    if (!cols) { all.set(scales, at); continue; }
    const strips = name.endsWith('dense.weight') || /\.(?:query|key|value)\.weight$/.test(name);
    for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) all[at + (strips ? ((r >> 5) * cols + c) * 32 + (r & 31) : r * cols + c)] = scales[r] * buf.readInt8(from + r * cols + c);
    from += rows * cols;
  }
  if (from !== buf.length) throw new Error('The sentence model is not whole.');
  const [X, Q, K, V, C, O] = Array.from({ length: 6 }, () => take(LONGEST * DIM)), W = take(LONGEST * WIDE);
  const through = (dst, x, name, n, k, out) => times(dst * 4, x * 4, w[name + '.weight'] * 4, w[name + '.bias'] * 4, n, k, out >> 5);
  /** Adds what a layer has found, and evens it out: mean 0, spread 1, then the layer's own measure. */
  const settle = (n, add, name) => {
    const g = w[name + '.weight'], b = w[name + '.bias'];
    for (let r = 0; r < n; r += 1) {
      const o = X + r * DIM, a = add == null ? -1 : add + r * DIM;
      let mean = 0, spread = 0;
      for (let d = 0; d < DIM; d += 1) { if (a >= 0) all[o + d] += all[a + d]; mean += all[o + d]; }
      mean /= DIM;
      for (let d = 0; d < DIM; d += 1) spread += (all[o + d] - mean) ** 2;
      const s = 1 / Math.sqrt(spread / DIM + TINY);
      for (let d = 0; d < DIM; d += 1) all[o + d] = (all[o + d] - mean) * s * all[g + d] + all[b + d];
    }
  };
  /** Every word looks at every other, in twelve ways. */
  const attend = (n) => {
    all.fill(0, C, C + n * DIM);
    const share = new Float32Array(n), by = 1 / Math.sqrt(HEAD);
    for (let h = 0; h < DIM; h += HEAD) for (let r = 0; r < n; r += 1) {
      const q = Q + r * DIM + h, c = C + r * DIM + h;
      let most = -Infinity, sum = 0;
      for (let t = 0; t < n; t += 1) { const k = K + t * DIM + h; let s = 0; for (let d = 0; d < HEAD; d += 1) s += all[q + d] * all[k + d]; share[t] = s * by; if (share[t] > most) most = share[t]; }
      for (let t = 0; t < n; t += 1) sum += share[t] = Math.exp(share[t] - most);
      for (let t = 0; t < n; t += 1) { const v = V + t * DIM + h, s = share[t] / sum; for (let d = 0; d < HEAD; d += 1) all[c + d] += s * all[v + d]; }
    }
  };
  function encode(text) {
    const ids = [CLS, ...table.tokenize(text, { maxTokens: LONGEST - 2 }), SEP], n = ids.length, P = w['embeddings.position_embeddings.weight'], E = w['embeddings.token_type_embeddings.weight'];
    ids.forEach((id, r) => { const row = table.row(id); for (let d = 0; d < DIM; d += 1) all[X + r * DIM + d] = row[d] + all[P + r * DIM + d] + all[E + d]; });
    settle(n, null, 'embeddings.LayerNorm');
    for (let i = 0; i < LAYERS; i += 1) {
      const of = `encoder.layer.${i}.`;
      through(Q, X, of + 'attention.self.query', n, DIM, DIM);
      through(K, X, of + 'attention.self.key', n, DIM, DIM);
      through(V, X, of + 'attention.self.value', n, DIM, DIM);
      attend(n);
      through(O, C, of + 'attention.output.dense', n, DIM, DIM);
      settle(n, O, of + 'attention.output.LayerNorm');
      through(W, X, of + 'intermediate.dense', n, DIM, WIDE);
      for (let k = W, end = W + n * WIDE; k < end; k += 1) { const x = all[k]; if (x <= -REACH) all[k] = 0; else if (x < REACH) { const at = (x + REACH) * STEP, j = at | 0; all[k] = bend[j] + (bend[j + 1] - bend[j]) * (at - j); } }
      through(O, W, of + 'output.dense', n, WIDE, DIM);
      settle(n, O, of + 'output.LayerNorm');
    }
    const out = new Float32Array(DIM);
    let long = 0;
    for (let r = 0; r < n; r += 1) for (let d = 0; d < DIM; d += 1) out[d] += all[X + r * DIM + d];
    for (const x of out) long += x * x;
    long = Math.sqrt(long) || 1;
    return out.map((x) => x / long);
  }
  return { id: SENTENCE_MODEL_ID, dim: DIM, encode, loop: { times, memory } };
}

// ---------- reading in the background ----------
const READER = fileURLToPath(new URL('./sentences-reader.mjs', import.meta.url));
export const sentenceModelPath = (archiveDir) => resolveVectorModelPath({ archiveDir, modelId: SENTENCE_MODEL_ID, ending: '.alxsen', envPath: process.env.ALEXANDRIA_SENTENCE_MODEL });

/** A reader: { encode(text), close() }, or null when the file is missing or is not the one it should be. It works on one
    passage at a time and ends at once when it is closed, or when the app is gone. */
export async function openSentences(archiveDir, { file = sentenceModelPath(archiveDir), sha256 = SENTENCE_SPEC.expectedSha256 } = {}) {
  if (!file) return null;
  const child = fork(READER, [file, sha256], { execArgv: [], serialization: 'advanced', windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  try { os.setPriority(child.pid, os.constants.priority.PRIORITY_LOW); } catch { /* it reads all the same */ }
  let answer = null;
  const done = (x) => { const a = answer; answer = null; a?.(x); }, next = () => new Promise((resolve) => { answer = resolve; });
  child.on('message', done);
  child.on('error', () => done(null));
  child.on('exit', () => done(null));
  if ((await next())?.ready !== true) { child.kill(); return null; }
  return {
    /** The numbers, or null when the reader has ended. */
    async encode(text) { if (!child.connected) return null; const said = next(); child.send(text, () => {}); return (await said)?.said || null; },
    close() { child.kill(); },
  };
}

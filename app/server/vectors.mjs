// Plain-JavaScript static word-vector engine (Model2Vec / WordPiece) and rebuildable
// passage vector cache shared by While-You-Write, Discoveries, and Search.
//
// Invariants:
// - Zero runtime dependencies and zero network calls: reads only local `.alxvec` tables.
// - Per-row symmetric int8 quantization preserves Model2Vec's baked SIF token norms
//   at ~7.9 MB on disk for potion-base-8M (29,528 x 256) with >0.9999 cosine fidelity.
// - Passage vectors live in `<archive>/.alexandria/passage-vectors.bin` as quantized
//   int8 unit vectors (~260 bytes/passage) and can be deleted and rebuilt at any time.

import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWriteFile, ensureDir, safeResolve } from './fs-atomic.mjs';

export const DEFAULT_VECTOR_MODEL_ID = 'potion-base-8M';
export const VECTOR_TABLE_MAGIC = 'ALXVEC01';
export const PASSAGE_CACHE_MAGIC = 'ALXPVC01';
export const PASSAGE_CACHE_FILENAME = 'passage-vectors.bin';

const DEV_MODELS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'models');
const MAX_MODEL_BYTES = 128 * 1024 * 1024;
const MAX_CACHE_BYTES = 256 * 1024 * 1024;

const modelCache = new Map(); // resolvedPath -> { stamp, model, promise }

function align4(n) {
  return (n + 3) & ~3;
}

function sanitizeModelId(modelId) {
  const s = String(modelId || DEFAULT_VECTOR_MODEL_ID).trim();
  const clean = s.replace(/[^a-zA-Z0-9._-]/g, '');
  if (!clean || clean === '.' || clean === '..') return DEFAULT_VECTOR_MODEL_ID;
  return clean.replace(/\.alxvec$/i, '');
}

function isFileSync(p, existsSync = fsSync.existsSync) {
  try {
    if (!existsSync(p)) return false;
    if (existsSync === fsSync.existsSync) {
      return fsSync.statSync(p).isFile();
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolve the local `.alxvec` static vector table path without ever touching the network.
 * Priority:
 *   1. Explicit `modelPath` option or `ALEXANDRIA_VECTOR_MODEL` env var (file or directory)
 *   2. Archive-local `<archiveDir>/.alexandria/models/<modelId>.alxvec`
 *   3. Packaged app resources `<resourcesPath>/models/<modelId>.alxvec`
 *   4. Development folder `app/models/<modelId>.alxvec` (gitignored, built by `prepare:vectors`)
 */
export function resolveVectorModelPath({
  archiveDir = null,
  modelId = DEFAULT_VECTOR_MODEL_ID,
  ending = '.alxvec',
  modelPath = null,
  envPath = process.env.ALEXANDRIA_VECTOR_MODEL,
  resourcesPath = process.resourcesPath,
  devDir = DEV_MODELS_DIR,
  existsSync = fsSync.existsSync,
} = {}) {
  const safeId = sanitizeModelId(modelId);
  const fileName = safeId + ending;

  const tryExplicit = (candidate) => {
    if (typeof candidate !== 'string' || !candidate.trim()) return null;
    const resolved = path.resolve(candidate.trim());
    if (resolved.toLowerCase().endsWith(ending)) {
      return isFileSync(resolved, existsSync) ? resolved : null;
    }
    const nested = path.join(resolved, fileName);
    if (isFileSync(nested, existsSync)) return nested;
    return isFileSync(resolved, existsSync) ? resolved : null;
  };

  const explicitHit = tryExplicit(modelPath) || tryExplicit(envPath);
  if (explicitHit) return explicitHit;

  if (typeof archiveDir === 'string' && archiveDir.trim()) {
    try {
      const archModel = safeResolve(archiveDir, '.alexandria', 'models', fileName);
      if (isFileSync(archModel, existsSync)) return archModel;
    } catch {
      // Ignore invalid archive path
    }
  }

  if (typeof resourcesPath === 'string' && resourcesPath.trim()) {
    const packaged = path.join(path.resolve(resourcesPath.trim()), 'models', fileName);
    if (isFileSync(packaged, existsSync)) return packaged;
  }

  if (typeof devDir === 'string' && devDir.trim()) {
    const devFile = path.join(path.resolve(devDir.trim()), fileName);
    if (isFileSync(devFile, existsSync)) return devFile;
  }

  return null;
}

/**
 * Pack a float32 static word embedding table into the compact `ALXVEC01` binary format
 * using symmetric per-row int8 quantization (preserving each token's exact norm magnitude).
 */
export function packStaticVectorTable({ meta = {}, vocab, vectorsF32, rows, dim }) {
  if (!Array.isArray(vocab) || vocab.length === 0) {
    throw new Error('vocab must be a non-empty array of token strings.');
  }
  const numRows = Number.isInteger(rows) ? rows : vocab.length;
  if (!Number.isInteger(numRows) || numRows <= 0 || vocab.length !== numRows) {
    throw new Error(`vocab length (${vocab.length}) must match rows (${numRows}).`);
  }
  if (!Number.isInteger(dim) || dim <= 0 || dim > 4096) {
    throw new Error(`Invalid vector dimension: ${dim}.`);
  }
  if (!(vectorsF32 instanceof Float32Array) || vectorsF32.length !== numRows * dim) {
    throw new Error(`vectorsF32 must be a Float32Array of length ${numRows * dim}.`);
  }

  const vocabClean = vocab.map((t) => String(t ?? '').replace(/[\r\n]/g, ''));
  const vocabBuf = Buffer.from(vocabClean.join('\n'), 'utf8');
  const vocabPaddedLen = align4(vocabBuf.length);

  const scales = new Float32Array(numRows);
  const weights = new Int8Array(numRows * dim);
  for (let r = 0; r < numRows; r++) {
    const base = r * dim;
    let mx = 0;
    for (let d = 0; d < dim; d++) {
      const a = Math.abs(vectorsF32[base + d]);
      if (a > mx) mx = a;
    }
    const scale = mx > 0 && Number.isFinite(mx) ? mx / 127 : 0;
    scales[r] = scale;
    if (scale > 0) {
      const inv = 1 / scale;
      for (let d = 0; d < dim; d++) {
        const q = Math.round(vectorsF32[base + d] * inv);
        weights[base + d] = q > 127 ? 127 : q < -127 ? -127 : q;
      }
    }
  }

  const headerObj = {
    version: 1,
    id: sanitizeModelId(meta.id || DEFAULT_VECTOR_MODEL_ID),
    source: typeof meta.source === 'string' ? meta.source : '',
    revision: typeof meta.revision === 'string' ? meta.revision : '',
    license: typeof meta.license === 'string' ? meta.license : 'MIT',
    languages: Array.isArray(meta.languages) ? meta.languages.map(String) : ['en'],
    tokenizer: 'wordpiece',
    lowercase: meta.lowercase !== false,
    stripAccents: meta.stripAccents !== false,
    continuingSubwordPrefix: typeof meta.continuingSubwordPrefix === 'string' ? meta.continuingSubwordPrefix : '##',
    unkToken: typeof meta.unkToken === 'string' ? meta.unkToken : '[UNK]',
    maxInputCharsPerWord: Number.isInteger(meta.maxInputCharsPerWord) ? meta.maxInputCharsPerWord : 100,
    specialTokenIds: Array.isArray(meta.specialTokenIds) ? meta.specialTokenIds.filter((x) => Number.isInteger(x) && x >= 0) : [0, 1, 2, 3, 4],
    rows: numRows,
    dim,
    quant: 'int8-row',
    vocabBytes: vocabBuf.length,
    ...(meta.sourceSha256 ? { sourceSha256: meta.sourceSha256 } : {}),
  };

  const rawHeader = Buffer.from(JSON.stringify(headerObj), 'utf8');
  const headerPaddedLen = align4(rawHeader.length);
  const scalesBytes = numRows * 4;
  const weightsBytes = numRows * dim;
  const totalBytes = 12 + headerPaddedLen + vocabPaddedLen + scalesBytes + weightsBytes;

  const out = Buffer.allocUnsafe(totalBytes);
  out.write(VECTOR_TABLE_MAGIC, 0, 8, 'ascii');
  out.writeUInt32LE(headerPaddedLen, 8);
  rawHeader.copy(out, 12);
  if (headerPaddedLen > rawHeader.length) {
    out.fill(0x20, 12 + rawHeader.length, 12 + headerPaddedLen);
  }

  let off = 12 + headerPaddedLen;
  vocabBuf.copy(out, off);
  if (vocabPaddedLen > vocabBuf.length) {
    out.fill(0, off + vocabBuf.length, off + vocabPaddedLen);
  }
  off += vocabPaddedLen;

  Buffer.from(scales.buffer, scales.byteOffset, scales.byteLength).copy(out, off);
  off += scalesBytes;

  Buffer.from(weights.buffer, weights.byteOffset, weights.byteLength).copy(out, off);
  return out;
}

function isCjkCodePoint(cp) {
  return (
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x20000 && cp <= 0x2a6df) ||
    (cp >= 0x2a700 && cp <= 0x2b73f) ||
    (cp >= 0x2b740 && cp <= 0x2b81f) ||
    (cp >= 0x2b820 && cp <= 0x2ceaf) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0x2f800 && cp <= 0x2fa1f)
  );
}

function isBertPunctuation(cp, ch) {
  if (
    (cp >= 33 && cp <= 47) ||
    (cp >= 58 && cp <= 64) ||
    (cp >= 91 && cp <= 96) ||
    (cp >= 123 && cp <= 126)
  ) {
    return true;
  }
  return cp > 127 && /\p{P}/u.test(ch);
}

function isControlChar(cp) {
  if (cp === 0 || cp === 0xfffd) return true;
  if (cp === 9 || cp === 10 || cp === 13) return false;
  return (cp >= 0x00 && cp <= 0x1f) || (cp >= 0x7f && cp <= 0x9f);
}

/**
 * Parse and validate an `ALXVEC01` binary buffer into a ready-to-use StaticVectorModel.
 * Uses zero-copy typed-array views over an aligned copy of the buffer.
 */
export function parseStaticVectorTable(buf, { fileSha256 = null } = {}) {
  if (!Buffer.isBuffer(buf) && !(buf instanceof Uint8Array)) {
    throw new Error('Static vector table must be a Buffer or Uint8Array.');
  }
  // Ensure 4-byte aligned backing ArrayBuffer for Float32Array views
  const data = Buffer.isBuffer(buf) && (buf.byteOffset & 3) === 0
    ? buf
    : Buffer.from(buf);

  if (data.length < 16 || data.length > MAX_MODEL_BYTES) {
    throw new Error(`Invalid static vector table size (${data.length} bytes).`);
  }
  const magic = data.subarray(0, 8).toString('ascii');
  if (magic !== VECTOR_TABLE_MAGIC) {
    throw new Error(`Invalid static vector table magic: "${magic}".`);
  }
  const headerLen = data.readUInt32LE(8);
  if (headerLen === 0 || (headerLen & 3) !== 0 || 12 + headerLen > data.length) {
    throw new Error('Corrupt static vector table header length.');
  }

  let meta;
  try {
    meta = JSON.parse(data.subarray(12, 12 + headerLen).toString('utf8'));
  } catch {
    throw new Error('Corrupt static vector table header JSON.');
  }
  if (!meta || meta.version !== 1 || meta.quant !== 'int8-row') {
    throw new Error(`Unsupported static vector table format (version=${meta?.version}, quant=${meta?.quant}).`);
  }
  const rows = meta.rows;
  const dim = meta.dim;
  const vocabBytes = meta.vocabBytes;
  if (
    !Number.isInteger(rows) || rows <= 0 || rows > 2_000_000 ||
    !Number.isInteger(dim) || dim <= 0 || dim > 4096 ||
    !Number.isInteger(vocabBytes) || vocabBytes <= 0 || vocabBytes > 64 * 1024 * 1024
  ) {
    throw new Error('Invalid static vector table dimensions.');
  }

  const vocabOff = 12 + headerLen;
  const vocabPaddedLen = align4(vocabBytes);
  const scalesOff = vocabOff + vocabPaddedLen;
  const scalesBytes = rows * 4;
  const weightsOff = scalesOff + scalesBytes;
  const weightsBytes = rows * dim;
  if (weightsOff + weightsBytes !== data.length) {
    throw new Error(`Static vector table length mismatch (expected ${weightsOff + weightsBytes}, got ${data.length}).`);
  }

  const vocabText = data.subarray(vocabOff, vocabOff + vocabBytes).toString('utf8');
  const vocabList = vocabText.split('\n');
  if (vocabList.length !== rows) {
    throw new Error(`Static vector vocabulary count mismatch (expected ${rows}, got ${vocabList.length}).`);
  }

  const vocabMap = new Map();
  for (let i = 0; i < rows; i++) {
    vocabMap.set(vocabList[i], i);
  }

  const specialIds = new Set(Array.isArray(meta.specialTokenIds) ? meta.specialTokenIds : [0, 1, 2, 3, 4]);
  const unkId = vocabMap.get(meta.unkToken || '[UNK]');
  if (unkId !== undefined) specialIds.add(unkId);

  const scales = new Float32Array(data.buffer, data.byteOffset + scalesOff, rows);
  const weights = new Int8Array(data.buffer, data.byteOffset + weightsOff, rows * dim);
  const prefix = typeof meta.continuingSubwordPrefix === 'string' ? meta.continuingSubwordPrefix : '##';
  const maxWordChars = Number.isInteger(meta.maxInputCharsPerWord) ? meta.maxInputCharsPerWord : 100;
  const doLower = meta.lowercase !== false;
  const doStripAccents = meta.stripAccents !== false;
  const sha256 = fileSha256 || crypto.createHash('sha256').update(data).digest('hex');

  function tokenize(text, { maxTokens = 512 } = {}) {
    if (typeof text !== 'string' || !text) return new Int32Array(0);
    const limit = Number.isInteger(maxTokens) && maxTokens > 0 ? maxTokens : 512;
    const maxChars = Math.max(4096, limit * 24);
    let s = text.length > maxChars ? text.slice(0, maxChars) : text;
    if (doLower) s = s.toLowerCase();
    if (doStripAccents) s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

    const words = [];
    const maxWords = limit * 2;
    let cur = '';
    for (const ch of s) {
      if (words.length >= maxWords) break;
      const cp = ch.codePointAt(0);
      if (isControlChar(cp)) continue;
      if (cp <= 32 || /\s/.test(ch)) {
        if (cur) {
          words.push(cur);
          cur = '';
        }
      } else if (isCjkCodePoint(cp)) {
        if (cur) {
          words.push(cur);
          cur = '';
        }
        words.push(ch);
      } else if (isBertPunctuation(cp, ch)) {
        if (cur) {
          words.push(cur);
          cur = '';
        }
        words.push(ch);
      } else {
        cur += ch;
      }
    }
    if (cur && words.length < maxWords) words.push(cur);

    const ids = [];
    for (let wi = 0; wi < words.length && ids.length < limit; wi++) {
      const w = words[wi];
      if (w.length > maxWordChars) continue; // BERT WordPiece maps overlong words to [UNK], which Model2Vec skips
      const exact = vocabMap.get(w);
      if (exact !== undefined) {
        if (!specialIds.has(exact)) ids.push(exact);
        continue;
      }
      let start = 0;
      const subIds = [];
      let bad = false;
      while (start < w.length) {
        let end = w.length;
        let found = -1;
        while (start < end) {
          const piece = start > 0 ? prefix + w.slice(start, end) : w.slice(start, end);
          const id = vocabMap.get(piece);
          if (id !== undefined) {
            found = id;
            break;
          }
          end--;
        }
        if (found < 0) {
          bad = true;
          break;
        }
        subIds.push(found);
        start = end;
      }
      if (!bad) {
        for (let si = 0; si < subIds.length && ids.length < limit; si++) {
          const sid = subIds[si];
          if (!specialIds.has(sid)) ids.push(sid);
        }
      }
    }
    return Int32Array.from(ids);
  }

  function encode(text, { maxTokens = 512, normalize = true, out = null } = {}) {
    const vec = out instanceof Float32Array && out.length === dim ? out : new Float32Array(dim);
    if (out) vec.fill(0);
    const ids = tokenize(text, { maxTokens });
    const count = ids.length;
    if (count === 0) return vec;
    for (let k = 0; k < count; k++) {
      const id = ids[k];
      const sc = scales[id];
      if (sc === 0) continue;
      const base = id * dim;
      for (let d = 0; d < dim; d++) {
        vec[d] += weights[base + d] * sc;
      }
    }
    if (normalize) {
      let n2 = 0;
      for (let d = 0; d < dim; d++) n2 += vec[d] * vec[d];
      const norm = Math.sqrt(n2);
      if (norm > 1e-8) {
        const inv = 1 / norm;
        for (let d = 0; d < dim; d++) vec[d] *= inv;
      } else {
        vec.fill(0);
      }
    } else {
      const invCount = 1 / count;
      for (let d = 0; d < dim; d++) vec[d] *= invCount;
    }
    return vec;
  }

  function encodeInt8(text, { maxTokens = 512 } = {}) {
    const unit = encode(text, { maxTokens, normalize: true });
    let mx = 0;
    for (let d = 0; d < dim; d++) {
      const a = Math.abs(unit[d]);
      if (a > mx) mx = a;
    }
    const vec = new Int8Array(dim);
    if (mx <= 1e-8) return { vec, scale: 0, ok: false };
    const scale = mx / 127;
    const inv = 1 / scale;
    for (let d = 0; d < dim; d++) {
      const q = Math.round(unit[d] * inv);
      vec[d] = q > 127 ? 127 : q < -127 ? -127 : q;
    }
    return { vec, scale, ok: true };
  }

  function compare(textA, textB, opts = {}) {
    const a = encode(textA, { ...opts, normalize: true });
    const b = encode(textB, { ...opts, normalize: true });
    let s = 0;
    for (let d = 0; d < dim; d++) s += a[d] * b[d];
    return s;
  }

  function topK(queryVec, flatMatrix, count, { k = 10, minSim = -1, scales: rowScales = null } = {}) {
    if (!queryVec || queryVec.length !== dim || !flatMatrix || count <= 0 || k <= 0) return [];
    const maxK = Math.min(k, count);
    const isInt8 = flatMatrix instanceof Int8Array;
    if (flatMatrix.length < count * dim) {
      throw new Error(`Matrix length (${flatMatrix.length}) is smaller than count * dim (${count * dim}).`);
    }

    const bestIdx = new Int32Array(maxK);
    const bestScore = new Float32Array(maxK);
    let size = 0;
    let worstPos = 0;
    let worstVal = Infinity;

    for (let i = 0; i < count; i++) {
      const base = i * dim;
      let s = 0;
      if (isInt8) {
        const sc = rowScales ? rowScales[i] : (1 / 127);
        if (sc === 0) continue;
        for (let d = 0; d < dim; d++) s += queryVec[d] * flatMatrix[base + d];
        s *= sc;
      } else {
        for (let d = 0; d < dim; d++) s += queryVec[d] * flatMatrix[base + d];
      }
      if (s < minSim) continue;

      if (size < maxK) {
        bestIdx[size] = i;
        bestScore[size] = s;
        if (s < worstVal) {
          worstVal = s;
          worstPos = size;
        }
        size++;
      } else if (s > worstVal) {
        bestIdx[worstPos] = i;
        bestScore[worstPos] = s;
        // Recompute worst slot
        worstPos = 0;
        worstVal = bestScore[0];
        for (let j = 1; j < maxK; j++) {
          if (bestScore[j] < worstVal) {
            worstVal = bestScore[j];
            worstPos = j;
          }
        }
      }
    }

    const out = new Array(size);
    for (let j = 0; j < size; j++) {
      out[j] = { index: bestIdx[j], score: bestScore[j] };
    }
    out.sort((a, b) => b.score - a.score || a.index - b.index);
    return out;
  }

  return {
    id: meta.id,
    meta,
    sha256,
    dim,
    vocabSize: rows,
    license: meta.license,
    languages: meta.languages,
    tokenize,
    row: (id) => Float32Array.from(weights.subarray(id * dim, (id + 1) * dim), (x) => x * scales[id]),
    encode,
    encodeInt8,
    compare,
    topK,
  };
}

/**
 * Load the local static vector model into memory (cached by file path + mtime/size).
 * Returns `null` cleanly when no local model file is installed; never touches the network.
 */
export async function loadStaticVectorModel(opts = {}) {
  const resolved = resolveVectorModelPath(opts);
  if (!resolved) return null;

  let st;
  try {
    st = await fsp.stat(resolved);
    if (!st.isFile() || st.size === 0 || st.size > MAX_MODEL_BYTES) return null;
  } catch {
    return null;
  }

  const stamp = `${st.mtimeMs}:${st.size}`;
  const cached = modelCache.get(resolved);
  if (cached && cached.stamp === stamp) {
    if (cached.model) return cached.model;
    if (cached.promise) return cached.promise;
  }

  const promise = (async () => {
    try {
      const buf = await fsp.readFile(resolved);
      const model = parseStaticVectorTable(buf);
      model.path = resolved;
      modelCache.set(resolved, { stamp, model, promise: null });
      return model;
    } catch {
      modelCache.delete(resolved);
      return null;
    }
  })();

  modelCache.set(resolved, { stamp, model: null, promise });
  return promise;
}

export function clearStaticVectorModelCache() {
  modelCache.clear();
}

// ---------- Rebuildable Per-Archive Int8 Passage Vector Cache (`ALXPVC01`) ----------

/**
 * Pack a collection of passage metadata tuples + quantized int8 unit vectors into
 * `<archive>/.alexandria/passage-vectors.bin` (~260 bytes/passage + ~45 bytes metadata).
 */
export function packPassageVectorCache({ modelId, modelSha256, dim, items, scales, vectorsI8 }) {
  if (!Array.isArray(items)) throw new Error('items must be an array.');
  const count = items.length;
  if (!Number.isInteger(dim) || dim <= 0 || dim > 4096) throw new Error(`Invalid cache dim: ${dim}.`);
  if (!(scales instanceof Float32Array) || scales.length !== count) {
    throw new Error(`scales must be Float32Array(${count}).`);
  }
  if (!(vectorsI8 instanceof Int8Array) || vectorsI8.length !== count * dim) {
    throw new Error(`vectorsI8 must be Int8Array(${count * dim}).`);
  }

  const itemsBuf = Buffer.from(JSON.stringify(items), 'utf8');
  const itemsPaddedLen = align4(itemsBuf.length);
  const headerObj = {
    version: 1,
    modelId: String(modelId || DEFAULT_VECTOR_MODEL_ID),
    modelSha256: String(modelSha256 || ''),
    dim,
    count,
    itemsBytes: itemsBuf.length,
  };
  const rawHeader = Buffer.from(JSON.stringify(headerObj), 'utf8');
  const headerPaddedLen = align4(rawHeader.length);
  const scalesBytes = count * 4;
  const vecBytes = count * dim;
  const totalBytes = 12 + headerPaddedLen + itemsPaddedLen + scalesBytes + vecBytes;

  const out = Buffer.allocUnsafe(totalBytes);
  out.write(PASSAGE_CACHE_MAGIC, 0, 8, 'ascii');
  out.writeUInt32LE(headerPaddedLen, 8);
  rawHeader.copy(out, 12);
  if (headerPaddedLen > rawHeader.length) {
    out.fill(0x20, 12 + rawHeader.length, 12 + headerPaddedLen);
  }

  let off = 12 + headerPaddedLen;
  itemsBuf.copy(out, off);
  if (itemsPaddedLen > itemsBuf.length) {
    out.fill(0, off + itemsBuf.length, off + itemsPaddedLen);
  }
  off += itemsPaddedLen;

  Buffer.from(scales.buffer, scales.byteOffset, scales.byteLength).copy(out, off);
  off += scalesBytes;

  Buffer.from(vectorsI8.buffer, vectorsI8.byteOffset, vectorsI8.byteLength).copy(out, off);
  return out;
}

/**
 * Parse and validate an `ALXPVC01` passage vector cache buffer.
 */
export function parsePassageVectorCache(buf) {
  if (!Buffer.isBuffer(buf) && !(buf instanceof Uint8Array)) {
    throw new Error('Passage vector cache must be a Buffer or Uint8Array.');
  }
  const data = Buffer.isBuffer(buf) && (buf.byteOffset & 3) === 0 ? buf : Buffer.from(buf);
  if (data.length < 16 || data.length > MAX_CACHE_BYTES) {
    throw new Error(`Invalid passage vector cache size (${data.length} bytes).`);
  }
  const magic = data.subarray(0, 8).toString('ascii');
  if (magic !== PASSAGE_CACHE_MAGIC) {
    throw new Error(`Invalid passage vector cache magic: "${magic}".`);
  }
  const headerLen = data.readUInt32LE(8);
  if (headerLen === 0 || (headerLen & 3) !== 0 || 12 + headerLen > data.length) {
    throw new Error('Corrupt passage vector cache header length.');
  }
  let hdr;
  try {
    hdr = JSON.parse(data.subarray(12, 12 + headerLen).toString('utf8'));
  } catch {
    throw new Error('Corrupt passage vector cache header JSON.');
  }
  if (!hdr || hdr.version !== 1) {
    throw new Error(`Unsupported passage vector cache version: ${hdr?.version}.`);
  }
  const { dim, count, itemsBytes } = hdr;
  if (
    !Number.isInteger(dim) || dim <= 0 || dim > 4096 ||
    !Number.isInteger(count) || count < 0 || count > 2_000_000 ||
    !Number.isInteger(itemsBytes) || itemsBytes < 2 || itemsBytes > 128 * 1024 * 1024
  ) {
    throw new Error('Invalid passage vector cache header bounds.');
  }
  const itemsOff = 12 + headerLen;
  const itemsPaddedLen = align4(itemsBytes);
  const scalesOff = itemsOff + itemsPaddedLen;
  const scalesBytes = count * 4;
  const vecOff = scalesOff + scalesBytes;
  const vecBytes = count * dim;
  if (vecOff + vecBytes !== data.length) {
    throw new Error(`Passage vector cache length mismatch (expected ${vecOff + vecBytes}, got ${data.length}).`);
  }

  let items;
  try {
    items = JSON.parse(data.subarray(itemsOff, itemsOff + itemsBytes).toString('utf8'));
  } catch {
    throw new Error('Corrupt passage vector cache items JSON.');
  }
  if (!Array.isArray(items) || items.length !== count) {
    throw new Error('Passage vector cache items length mismatch.');
  }

  const scales = new Float32Array(data.buffer, data.byteOffset + scalesOff, count);
  const vectorsI8 = new Int8Array(data.buffer, data.byteOffset + vecOff, count * dim);
  return {
    modelId: String(hdr.modelId || DEFAULT_VECTOR_MODEL_ID),
    modelSha256: String(hdr.modelSha256 || ''),
    dim,
    count,
    items,
    scales,
    vectorsI8,
  };
}

export function passageVectorCachePath(archiveDir) {
  return safeResolve(archiveDir, '.alexandria', PASSAGE_CACHE_FILENAME);
}

/**
 * Read `<archive>/.alexandria/passage-vectors.bin` if present and matching the active model.
 * Returns `null` cleanly if missing, corrupt, or built by a different model (it is always rebuildable).
 */
export async function readPassageVectorCache(archiveDir, { expectedModelId = null, expectedModelSha256 = null } = {}) {
  try {
    const p = passageVectorCachePath(archiveDir);
    const st = await fsp.stat(p);
    if (!st.isFile() || st.size < 16 || st.size > MAX_CACHE_BYTES) return null;
    const buf = await fsp.readFile(p);
    const parsed = parsePassageVectorCache(buf);
    if (expectedModelId && parsed.modelId !== expectedModelId) return null;
    if (expectedModelSha256 && parsed.modelSha256 && parsed.modelSha256 !== expectedModelSha256) return null;
    parsed.mtimeMs = st.mtimeMs;
    parsed.bytes = st.size;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Write `<archive>/.alexandria/passage-vectors.bin` atomically.
 */
export async function writePassageVectorCache(archiveDir, cacheData) {
  const p = passageVectorCachePath(archiveDir);
  await ensureDir(path.dirname(p));
  const buf = packPassageVectorCache(cacheData);
  await atomicWriteFile(p, buf);
  return { path: p, bytes: buf.length };
}

/**
 * Build or incrementally update quantized int8 passage vectors for an archive.
 * Each passage entry: `{ ref, workId, textId, kind, stamp, text }`.
 * Any entry whose `(ref, stamp)` matches `previousCache` (for the same model) reuses its
 * existing 256-byte vector without re-tokenizing or re-encoding.
 */
export async function buildPassageVectors(model, passages, { previousCache = null, maybeYield = null } = {}) {
  if (!model || typeof model.encodeInt8 !== 'function') {
    throw new Error('A loaded StaticVectorModel is required.');
  }
  const dim = model.dim;
  const count = passages.length;
  const items = new Array(count);
  const scales = new Float32Array(count);
  const vectorsI8 = new Int8Array(count * dim);

  const prevLookup = new Map();
  if (
    previousCache &&
    previousCache.dim === dim &&
    previousCache.modelId === model.id &&
    (!previousCache.modelSha256 || !model.sha256 || previousCache.modelSha256 === model.sha256) &&
    Array.isArray(previousCache.items)
  ) {
    for (let i = 0; i < previousCache.count; i++) {
      const tuple = previousCache.items[i];
      if (Array.isArray(tuple) && tuple.length >= 5 && tuple[0] && tuple[4]) {
        prevLookup.set(tuple[0], { index: i, stamp: tuple[4] });
      }
    }
  }

  let reused = 0;
  let encoded = 0;
  for (let i = 0; i < count; i++) {
    if (maybeYield && (i & 127) === 127) await maybeYield();
    const p = passages[i];
    const ref = String(p.ref || '');
    const workId = String(p.workId || '');
    const textId = String(p.textId || '');
    const kind = String(p.kind || '');
    const stamp = String(p.stamp || '');
    items[i] = [ref, workId, textId, kind, stamp];

    const hit = stamp ? prevLookup.get(ref) : null;
    if (hit && hit.stamp === stamp) {
      scales[i] = previousCache.scales[hit.index];
      const srcBase = hit.index * dim;
      vectorsI8.set(previousCache.vectorsI8.subarray(srcBase, srcBase + dim), i * dim);
      reused++;
    } else {
      const enc = model.encodeInt8(p.text || '');
      scales[i] = enc.scale;
      vectorsI8.set(enc.vec, i * dim);
      encoded++;
    }
  }

  return {
    modelId: model.id,
    modelSha256: model.sha256 || '',
    dim,
    count,
    items,
    scales,
    vectorsI8,
    reused,
    encoded,
  };
}

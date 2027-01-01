import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { getActiveArchiveIndex, withArchiveIndex } from './archive.mjs';
import { ranges } from '../ui/reader/annotation-ranges.js';
import { readJob } from './read-jobs.mjs';
import { exclusionsForAgents } from './memory/privacy.mjs';
import { httpError } from './http.mjs';
import { todayIso } from './fs-atomic.mjs';
import { cachedManuscript, cachedQuestion, naturalSort, splitParagraphs } from './index-db.mjs';
import { buildSiblingLookup, detectCloudPlaceholder, isSyncTempFile } from './sync/names.mjs';
import { copyOfNote } from './sync/pages.mjs';
import { loadAllDiscoveries } from './connections/store.mjs';
import { getCachedSourcesMap } from './scholar/sources.mjs';
import { parseCitations } from './scholar/citations.mjs';
import { computeNoteMentionLinks } from './graph-mentions.mjs';
import {
  GRAPH_CACHE_VERSION,
  STOP_WORDS,
  BOILERPLATE_RE,
  buildRealGraph,
  extractChapterTerms,
  applySeedRotation,
  formatSharedWordsWhy,
} from './graph-real.mjs';

const TERMS_BATCH_SIZE = 8;
const WORKER_TERMS_BATCH_SIZE = 128;
const SQLITE_WRITE_SLICE = 64;
const LARGE_ARCHIVE_THRESHOLD = 2000;
const LARGE_SAMPLE_PER_WORK = 5;
const LARGE_MAX_TERMS_PER_CHAPTER = 50;
const MAX_NOTE_TERM_DOCS = 800;
const MAX_LINKS_PER_NOTE_TERM = 3;
export { GRAPH_CACHE_VERSION };
const COLD_SKELETON_NOTE_THRESHOLD = 150;
const COLD_SKELETON_BOOK_THRESHOLD = 5;
const MAX_LINKS_LIMIT = 100;
const DEFAULT_LINKS_LIMIT = 50;
const GRAPH_OPENING_CHARS = 400;
const NOTE_OPENING_CHARS = 300;

function yieldEventLoop() {
  return new Promise((resolve) => setImmediate(resolve));
}

function extractTermsFromPlainText(content, maxTerms = LARGE_MAX_TERMS_PER_CHAPTER) {
  const tf = new Map();
  const paras = String(content || '').split(/\n\n+/);
  for (let pi = 0; pi < paras.length; pi++) {
    const raw = paras[pi];
    if (!raw || BOILERPLATE_RE.test(raw)) continue;
    const cleaned = raw.toLowerCase().replace(/['’][a-z]+/g, ' ');
    const matches = cleaned.match(/[a-z]{5,}/g);
    if (!matches) continue;
    for (let mi = 0; mi < matches.length; mi++) {
      const w = matches[mi];
      if (STOP_WORDS.has(w)) continue;
      tf.set(w, (tf.get(w) || 0) + 1);
    }
  }
  if (tf.size === 0) return [];
  const entries = [];
  for (const [w, count] of tf) entries.push([w, count, '']);
  entries.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return maxTerms > 0 && entries.length > maxTerms ? entries.slice(0, maxTerms) : entries;
}

function ensureGraphTables(idx) {
  if (idx._graphTablesEnsured) return;
  if (!idx.readOnly) {
    try {
      idx.db.exec(`
        CREATE TABLE IF NOT EXISTS graph_terms (
          text_id TEXT PRIMARY KEY,
          work_id TEXT NOT NULL,
          dir_name TEXT NOT NULL,
          file_name TEXT NOT NULL,
          mtime_ms REAL NOT NULL,
          size INTEGER NOT NULL,
          terms_json TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_graph_terms_work ON graph_terms(work_id);
      `);
      const ver = Number(idx.getMeta('graph_cache_version') || 0);
      if (ver !== GRAPH_CACHE_VERSION) {
        idx.db.exec('DELETE FROM graph_terms; DELETE FROM graph_cache;');
        idx.setMeta('graph_cache_version', String(GRAPH_CACHE_VERSION));
      }
    } catch {
      // ignore if read-only
    }
  }
  idx._graphTablesEnsured = true;
}

function hasGraphTermsTable(idx) {
  const row = idx.db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'graph_terms'")
    .get();
  return Boolean(row);
}

/**
 * Extract chapter term vectors from disk JSON files. Runs either in `read-worker.mjs`
 * (off the server event loop) or in small sliced batches locally when no worker is active.
 */
export async function extractTermsBatch(archiveDir, items, isLarge, stopped = null) {
  const out = [];
  for (let i = 0; i < items.length; i += TERMS_BATCH_SIZE) {
    if (stopped && stopped()) return out;
    const slice = items.slice(i, i + TERMS_BATCH_SIZE);
    const computed = await Promise.all(
      slice.map(async (t) => {
        const filePath = path.join(archiveDir, 'books', t.dir_name, 'text', t.file_name);
        let terms = [];
        try {
          const raw = JSON.parse(await fsp.readFile(filePath, 'utf8'));
          if (isLarge) {
            const parts = [];
            if (Array.isArray(raw && raw.blocks)) {
              for (const b of raw.blocks) {
                if (!b || typeof b !== 'object') continue;
                if (typeof b.text === 'string' && b.text) parts.push(b.text);
                else if (Array.isArray(b.lines)) {
                  for (const l of b.lines) {
                    if (typeof l === 'string') parts.push(l);
                    else if (l && typeof l.text === 'string') parts.push(l.text);
                  }
                }
              }
            }
            terms = extractTermsFromPlainText(parts.join('\n'), LARGE_MAX_TERMS_PER_CHAPTER);
          } else {
            const blocks = Array.isArray(raw && raw.blocks)
              ? raw.blocks.map((b, bi) => {
                  const bn = typeof b?.n === 'number' && Number.isFinite(b.n) ? b.n : bi + 1;
                  return { ...b, n: bn, id: (b && typeof b.id === 'string' && b.id) || `${t.text_id}:${bn}` };
                })
              : [];
            terms = extractChapterTerms(blocks, t.text_id, 0);
          }
        } catch {
          terms = [];
        }
        return {
          text_id: t.text_id,
          work_id: t.work_id,
          dir_name: t.dir_name,
          file_name: t.file_name,
          mtime_ms: t.mtime_ms,
          size: t.size,
          terms,
          termsJson: JSON.stringify(terms),
        };
      })
    );
    for (const r of computed) out.push(r);
    if (!stopped) await yieldEventLoop();
  }
  return out;
}

/**
 * Incrementally keep `graph_terms` in sync with `texts` + `files`.
 * On small archives (<= 2,000 chapters), parses chapter JSONs for exact block-level term positions.
 * On large archives (> 2,000 chapters), samples chapters per book and extracts plain text terms.
 * Offloads CPU parsing/extraction to `read-worker.mjs` when shared, and slices SQLite writes with
 * event-loop yields so concurrent server requests are never stalled during cold builds.
 */
async function syncGraphTerms(idx, { useWorker = false } = {}) {
  ensureGraphTables(idx);
  const canPersist = !idx.readOnly && hasGraphTermsTable(idx);

  const textRows = idx.db
    .prepare(
      `SELECT t.id AS text_id, t.work_id, t.dir_name, t.file_name,
              COALESCE(f.mtime_ms, 0) AS mtime_ms, COALESCE(f.size, 0) AS size
       FROM texts t
       LEFT JOIN files f ON f.rel_path = ('books/' || t.dir_name || '/text/' || t.file_name)
       ORDER BY t.dir_name ASC, t.seq ASC`
    )
    .all();

  const uniqueTexts = [];
  const seenTextIds = new Set();
  for (const r of textRows) {
    if (seenTextIds.has(r.text_id)) continue;
    seenTextIds.add(r.text_id);
    uniqueTexts.push(r);
  }

  const isLarge = uniqueTexts.length > LARGE_ARCHIVE_THRESHOLD;

  // On very large archives (> 2,000 chapters), sample up to LARGE_SAMPLE_PER_WORK evenly spaced
  // chapters per book for vocabulary relation extraction so cold graph builds finish in a few
  // seconds and never stall other requests. Small archives extract every chapter verbatim.
  let targetTexts = uniqueTexts;
  if (isLarge) {
    const byWork = new Map();
    for (const t of uniqueTexts) {
      let arr = byWork.get(t.work_id);
      if (!arr) { arr = []; byWork.set(t.work_id, arr); }
      arr.push(t);
    }
    const sampled = [];
    for (const list of byWork.values()) {
      if (list.length <= LARGE_SAMPLE_PER_WORK) {
        sampled.push(...list);
      } else {
        const step = (list.length - 1) / (LARGE_SAMPLE_PER_WORK - 1);
        const picked = new Set();
        for (let k = 0; k < LARGE_SAMPLE_PER_WORK; k++) {
          const idxPick = Math.min(list.length - 1, Math.round(k * step));
          if (!picked.has(idxPick)) {
            picked.add(idxPick);
            sampled.push(list[idxPick]);
          }
        }
      }
    }
    targetTexts = sampled;
  }

  const targetIdSet = new Set(targetTexts.map((t) => t.text_id));
  const existingMeta = new Map();
  let persistActive = canPersist;
  if (persistActive) {
    for (const r of idx.db.prepare('SELECT text_id, dir_name, file_name, mtime_ms, size FROM graph_terms').all()) {
      existingMeta.set(r.text_id, r);
    }
  }

  const toDelete = [];
  for (const textId of existingMeta.keys()) {
    if (!targetIdSet.has(textId)) toDelete.push(textId);
  }

  const toExtract = [];
  for (const t of targetTexts) {
    const prev = existingMeta.get(t.text_id);
    if (
      prev &&
      prev.dir_name === t.dir_name &&
      prev.file_name === t.file_name &&
      prev.mtime_ms === t.mtime_ms &&
      prev.size === t.size
    ) {
      continue;
    }
    toExtract.push(t);
  }

  let inMemTerms = persistActive ? null : new Map();

  if (persistActive && toDelete.length > 0) {
    try {
      const delStmt = idx.db.prepare('DELETE FROM graph_terms WHERE text_id = ?');
      idx.db.exec('BEGIN IMMEDIATE');
      try {
        for (const id of toDelete) delStmt.run(id);
        idx.db.exec('COMMIT');
      } catch (err) {
        try { idx.db.exec('ROLLBACK'); } catch {}
        throw err;
      }
    } catch {
      persistActive = false;
      inMemTerms = new Map();
    }
  }

  if (toExtract.length > 0) {
    const upStmt = persistActive
      ? idx.db.prepare(
          `INSERT OR REPLACE INTO graph_terms (text_id, work_id, dir_name, file_name, mtime_ms, size, terms_json)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
      : null;

    const persistBatch = async (batch) => {
      for (let j = 0; j < batch.length; j += SQLITE_WRITE_SLICE) {
        const chunk = batch.slice(j, j + SQLITE_WRITE_SLICE);
        if (persistActive) {
          try {
            idx.db.exec('BEGIN IMMEDIATE');
            try {
              for (const r of chunk) {
                upStmt.run(r.text_id, r.work_id, r.dir_name, r.file_name, r.mtime_ms, r.size, r.termsJson);
              }
              idx.db.exec('COMMIT');
            } catch (err) {
              try { idx.db.exec('ROLLBACK'); } catch {}
              throw err;
            }
          } catch {
            persistActive = false;
            if (!inMemTerms) inMemTerms = new Map();
            for (const r of chunk) inMemTerms.set(r.text_id, r.terms);
          }
        } else {
          for (const r of chunk) inMemTerms.set(r.text_id, r.terms);
        }
        await yieldEventLoop();
      }
    };

    const stepSize = useWorker ? WORKER_TERMS_BATCH_SIZE : TERMS_BATCH_SIZE;
    for (let i = 0; i < toExtract.length; i += stepSize) {
      const slice = toExtract.slice(i, i + stepSize);
      let batch = null;
      if (useWorker) {
        try {
          batch = await readJob(
            idx.archiveDir,
            { kind: 'extractTerms', archiveDir: idx.archiveDir, items: slice, isLarge },
            { background: true }
          );
        } catch {
          batch = null;
        }
      }
      if (!Array.isArray(batch)) {
        batch = await extractTermsBatch(idx.archiveDir, slice, isLarge);
      }
      await persistBatch(batch);
    }
  }

  return {
    updated: toExtract.length,
    removed: toDelete.length,
    total: targetTexts.length,
    isLarge,
    canPersist: persistActive,
    inMemTerms,
  };
}

/**
 * Compute cross-work distinctive vocabulary links and per-work keywords from cached `graph_terms`.
 * Streams rows from SQLite in two lightweight passes on large archives to keep RSS well under 400 MB.
 */
function computeRelationsFromDb(idx, works, texts, syncInfo) {
  const W = works.length;
  const T = texts.length;
  const workKeywords = new Map();
  if (W === 0 || T === 0) return { links: [], workKeywords };

  const workIdxById = new Map();
  for (let i = 0; i < W; i++) workIdxById.set(works[i].id, i);

  const textIdxById = new Map();
  const textWorkIdx = new Int32Array(T).fill(-1);
  for (let ti = 0; ti < T; ti++) {
    textIdxById.set(texts[ti].id, ti);
    const wi = workIdxById.get(texts[ti].workId);
    if (wi !== undefined) textWorkIdx[ti] = wi;
  }

  const chapDf = new Map();
  const workTf = Array.from({ length: W }, () => new Map());
  const workSeen = Array.from({ length: W }, () => new Set());
  const workDf = new Map();

  const forEachChapterTerms = (cb) => {
    if (syncInfo.canPersist) {
      const stmt = idx.db.prepare('SELECT text_id, terms_json FROM graph_terms');
      for (const row of stmt.iterate()) {
        const ti = textIdxById.get(row.text_id);
        if (ti === undefined) continue;
        let list;
        try { list = JSON.parse(row.terms_json); } catch { continue; }
        cb(ti, list);
      }
    } else if (syncInfo.inMemTerms) {
      for (const [textId, list] of syncInfo.inMemTerms) {
        const ti = textIdxById.get(textId);
        if (ti !== undefined) cb(ti, list);
      }
    }
  };

  // Pass 1: document frequencies and per-work term frequencies
  forEachChapterTerms((ti, list) => {
    const wi = textWorkIdx[ti];
    for (let k = 0; k < list.length; k++) {
      const w = list[k][0];
      const count = list[k][1];
      chapDf.set(w, (chapDf.get(w) || 0) + 1);
      if (wi >= 0) {
        workSeen[wi].add(w);
        workTf[wi].set(w, (workTf[wi].get(w) || 0) + count);
      }
    }
  });

  for (let wi = 0; wi < W; wi++) {
    for (const w of workSeen[wi]) {
      workDf.set(w, (workDf.get(w) || 0) + 1);
    }
    workSeen[wi].clear();
  }

  for (let wi = 0; wi < W; wi++) {
    const scored = [];
    for (const [w, count] of workTf[wi]) {
      const wdf = workDf.get(w) || 1;
      const cdf = chapDf.get(w) || 1;
      const idf = W > 1
        ? Math.log(1 + W / wdf) * Math.log(1 + T / Math.max(1, cdf))
        : Math.log(1 + T / Math.max(1, cdf));
      scored.push([w, (1 + Math.log(count)) * idf]);
    }
    scored.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    workKeywords.set(works[wi].id, scored.slice(0, 8).map((x) => x[0]));
    workTf[wi].clear();
  }

  if (W < 2) return { links: [], workKeywords };

  const maxWorkDf = W <= 2 ? 2 : Math.max(2, Math.floor(W * 0.6));
  const maxChapDf = Math.max(12, Math.floor(T * 0.08));
  const maxPosting = W > 80 ? 28 : 48;
  const inv = new Map();

  // Pass 2: build pruned inverted index
  forEachChapterTerms((ti, list) => {
    const wi = textWorkIdx[ti];
    if (wi < 0 || list.length === 0) return;
    const scored = [];
    for (let k = 0; k < list.length; k++) {
      const [w, count, blockId] = list[k];
      const wdf = workDf.get(w) || 0;
      const cdf = chapDf.get(w) || 0;
      if (wdf < 2 || wdf > maxWorkDf || cdf > maxChapDf) continue;
      const idf = Math.log(1 + T / cdf) * Math.log(1 + W / wdf);
      const val = (1 + Math.log(count)) * idf;
      scored.push([w, val, idf, blockId || '']);
    }
    scored.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    const cap = syncInfo.isLarge
      ? Math.min(36, scored.length)
      : Math.min(140, Math.max(40, Math.round(Math.sqrt(list.length) * 2.8)));
    const top = scored.slice(0, cap);
    let norm2 = 0;
    for (let k = 0; k < top.length; k++) norm2 += top[k][1] * top[k][1];
    const norm = Math.sqrt(norm2) || 1;
    for (let k = 0; k < top.length; k++) {
      const [w, val, idf, blockId] = top[k];
      let arr = inv.get(w);
      if (!arr) {
        arr = [];
        inv.set(w, arr);
      }
      if (arr.length <= maxPosting) {
        arr.push([ti, val / norm, idf, blockId]);
      }
    }
  });

  // Two-pass pair accumulation: count co-occurring terms with primitive SMIs first,
  // and allocate full accumulator objects ONLY for pairs sharing >= 3 distinctive words
  // (avoids hundreds of thousands of short-lived objects/arrays/Maps and cuts peak RAM by ~80 MB).
  const pairCounts = new Map();
  for (const list of inv.values()) {
    if (list.length > maxPosting) continue;
    for (let i = 0; i < list.length; i++) {
      const aIdx = list[i][0];
      const aWi = textWorkIdx[aIdx];
      for (let j = i + 1; j < list.length; j++) {
        const bIdx = list[j][0];
        if (aWi === textWorkIdx[bIdx]) continue;
        const lo = aIdx < bIdx ? aIdx : bIdx;
        const hi = aIdx < bIdx ? bIdx : aIdx;
        const key = lo * T + hi;
        pairCounts.set(key, (pairCounts.get(key) || 0) + 1);
      }
    }
  }

  const pairAcc = new Map();
  for (const [key, cnt] of pairCounts) {
    if (cnt >= 3) {
      const hi = key % T;
      const lo = (key - hi) / T;
      pairAcc.set(key, { lo, hi, dot: 0, idfSum: 0, words: [], loBlocks: null, hiBlocks: null });
    }
  }
  pairCounts.clear();

  if (pairAcc.size > 0) {
    for (const [w, list] of inv) {
      if (list.length > maxPosting) continue;
      for (let i = 0; i < list.length; i++) {
        const [aIdx, aVal, idf, aBlk] = list[i];
        const aWi = textWorkIdx[aIdx];
        for (let j = i + 1; j < list.length; j++) {
          const [bIdx, bVal, , bBlk] = list[j];
          if (aWi === textWorkIdx[bIdx]) continue;
          const lo = aIdx < bIdx ? aIdx : bIdx;
          const hi = aIdx < bIdx ? bIdx : aIdx;
          const key = lo * T + hi;
          const acc = pairAcc.get(key);
          if (!acc) continue;
          const contrib = aVal * bVal;
          acc.dot += contrib;
          acc.idfSum += idf;
          acc.words.push([w, contrib]);
          const loBlk = aIdx < bIdx ? aBlk : bBlk;
          const hiBlk = aIdx < bIdx ? bBlk : aBlk;
          if (loBlk) {
            if (!acc.loBlocks) acc.loBlocks = new Map();
            acc.loBlocks.set(loBlk, (acc.loBlocks.get(loBlk) || 0) + contrib);
          }
          if (hiBlk) {
            if (!acc.hiBlocks) acc.hiBlocks = new Map();
            acc.hiBlocks.set(hiBlk, (acc.hiBlocks.get(hiBlk) || 0) + contrib);
          }
        }
      }
    }
  }
  inv.clear();

  const minDot = W === 2 ? 0.045 : 0.055;
  const candidates = [];
  for (const acc of pairAcc.values()) {
    if (acc.words.length < 3) continue;
    if (acc.dot < minDot) continue;
    acc.words.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    candidates.push(acc);
  }
  candidates.sort((a, b) => b.dot - a.dot || a.lo - b.lo || a.hi - b.hi);

  const pickBestBlock = (scoreMap) => {
    if (!scoreMap) return '';
    let bestId = '';
    let bestVal = -1;
    for (const [id, val] of scoreMap) {
      if (val > bestVal || (val === bestVal && id < bestId)) {
        bestVal = val;
        bestId = id;
      }
    }
    return bestId;
  };

  const byWorkPair = new Map();
  const byChap = new Map();
  const links = [];
  const maxTotalLinks = 12000;

  for (let i = 0; i < candidates.length && links.length < maxTotalLinks; i++) {
    const c = candidates[i];
    const wa = textWorkIdx[c.lo];
    const wb = textWorkIdx[c.hi];
    const wpKey = wa < wb ? wa * W + wb : wb * W + wa;
    const wpCount = byWorkPair.get(wpKey) || 0;
    if (wpCount >= 5) continue;
    const caCount = byChap.get(c.lo) || 0;
    const cbCount = byChap.get(c.hi) || 0;
    if (caCount >= 4 || cbCount >= 4) continue;
    byWorkPair.set(wpKey, wpCount + 1);
    byChap.set(c.lo, caCount + 1);
    byChap.set(c.hi, cbCount + 1);

    const shownWords = c.words.slice(0, 5).map((x) => x[0]);
    const kind = wpCount === 0 ? 'bridges' : 'echoes';
    const weight = wpCount === 0
      ? Math.min(0.95, Math.max(0.55, 0.48 + c.dot * 2.2))
      : Math.min(0.75, Math.max(0.38, 0.32 + c.dot * 2.0));
    const why = formatSharedWordsWhy(shownWords);
    links.push({
      fromId: texts[c.lo].id,
      toId: texts[c.hi].id,
      fromBlockId: pickBestBlock(c.loBlocks) || '',
      toBlockId: pickBestBlock(c.hiBlocks) || '',
      kind,
      weight: Math.round(weight * 1000) / 1000,
      score: Math.round(c.dot * 10000) / 10000,
      terms: shownWords,
      why,
    });
  }

  return { links, workKeywords };
}

function extractPrevPositions(prevGraph) {
  if (!prevGraph || !Array.isArray(prevGraph.clusters) || !Array.isArray(prevGraph.nodes)) {
    return null;
  }
  const clusters = new Map();
  for (const c of prevGraph.clusters) {
    if (c && c.id && Number.isFinite(c.x) && Number.isFinite(c.y)) {
      clusters.set(c.id, { x: c.x, y: c.y, r: c.r });
    }
  }
  const clusterIdByIdx = prevGraph.clusters.map((c) => (c && c.id) || '');
  const nodes = new Map();
  for (const n of prevGraph.nodes) {
    if (n && n.id && Number.isFinite(n.x) && Number.isFinite(n.y)) {
      nodes.set(n.id, { x: n.x, y: n.y, clusterId: clusterIdByIdx[n.cluster] || '' });
    }
  }
  const regions = prevGraph.clusters
    .filter((c) => c && c.kind === 'folder')
    .map((c) => ({
      path: c.folder != null ? c.folder : '',
      name: c.name,
      quiet: Boolean(c.quiet),
      ...(Array.isArray(c.folders) ? { folders: c.folders.slice() } : {}),
    }));
  return { clusters, nodes, ...(regions.length ? { regions } : {}) };
}

function readCachedJson(idx, cacheKey, revision = null) {
  const row = revision !== null
    ? idx.db.prepare('SELECT value_json FROM graph_cache WHERE cache_key = ? AND revision = ?').get(cacheKey, revision)
    : idx.db.prepare('SELECT value_json FROM graph_cache WHERE cache_key = ?').get(cacheKey);
  if (!row || !row.value_json) return null;
  try {
    return JSON.parse(row.value_json);
  } catch {
    return null;
  }
}

function validCachedGraphJson(raw) {
  if (typeof raw !== 'string' || !raw) return false;
  try {
    const parsed = JSON.parse(raw);
    return Boolean(parsed && typeof parsed === 'object' && Array.isArray(parsed.nodes));
  } catch {
    return false;
  }
}

function readCachedBytes(idx, cacheKey, revision = null) {
  const row = revision !== null
    ? idx.db.prepare('SELECT value_json, revision FROM graph_cache WHERE cache_key = ? AND revision = ?').get(cacheKey, revision)
    : idx.db.prepare('SELECT value_json, revision FROM graph_cache WHERE cache_key = ?').get(cacheKey);
  if (!row || typeof row.value_json !== 'string' || !row.value_json) return null;
  if (!validCachedGraphJson(row.value_json)) {
    if (!idx.readOnly) {
      try { idx.db.prepare('DELETE FROM graph_cache WHERE cache_key = ?').run(cacheKey); } catch {}
    }
    return null;
  }
  return { bytes: Buffer.from(row.value_json, 'utf8'), revision: Number(row.revision) || 0 };
}

function readLatestCachedAtlas(idx) {
  const latestKey = idx.getMeta('graph_atlas_latest_key');
  const keys = latestKey ? [latestKey, 'shape:atlas'] : ['shape:atlas'];
  for (const key of keys) {
    const hit = readCachedBytes(idx, key, null);
    if (hit) return { key, ...hit };
  }
  const row = idx.db
    .prepare("SELECT cache_key, value_json, revision FROM graph_cache WHERE cache_key LIKE 'shape:atlas%' ORDER BY revision DESC LIMIT 1")
    .get();
  if (!row || typeof row.value_json !== 'string' || !row.value_json) return null;
  if (!validCachedGraphJson(row.value_json)) {
    if (!idx.readOnly) {
      try { idx.db.prepare('DELETE FROM graph_cache WHERE cache_key = ?').run(row.cache_key); } catch {}
    }
    return null;
  }
  return { key: row.cache_key, bytes: Buffer.from(row.value_json, 'utf8'), revision: Number(row.revision) || 0 };
}

function writeCachedJson(idx, key, rev, value) {
  saveGraphPart(idx, { rev }, key, JSON.stringify(value));
}

async function privacyVersion(dir) {
  const rules = await exclusionsForAgents(dir);
  return JSON.stringify([rules.items, rules.allow]);
}

function saveGraphPart(idx, { rev, defaultKey, privacy }, key, value) {
  if (idx.readOnly) return;
  try {
    if (key === defaultKey) {
      idx.db.prepare("DELETE FROM graph_cache WHERE (cache_key LIKE 'group:%' OR cache_key LIKE 'notes:%') AND revision != ?").run(rev);
      idx.db.prepare("DELETE FROM graph_cache WHERE cache_key LIKE 'default:d:%' AND cache_key != ?").run(defaultKey);
    }
    if (key === 'shape:atlas' || key.startsWith('shape:atlas:')) {
      idx.db.prepare("DELETE FROM graph_cache WHERE cache_key LIKE 'shape:atlas:d:%' AND cache_key != ?").run(key);
      idx.setMeta('graph_atlas_latest_key', key);
      if (typeof privacy === 'string') idx.setMeta('graph_atlas_privacy', privacy);
    }
    idx.db.prepare('INSERT OR REPLACE INTO graph_cache (cache_key, revision, value_json) VALUES (?, ?, CAST(? AS TEXT))')
      .run(key, rev, value);
  } catch {
    // ignore read-only or transient cache write errors
  }
}

function loadLinkedNotesForGraph(idx) {
  let noteRows = [];
  let links = { sources: '[]', targets: '[]' };
  try {
    noteRows = idx.db
      .prepare('SELECT id, rel_path, folder, title, created, updated, mtime_ms, size FROM linked_notes ORDER BY rel_path ASC')
      .all();
    // As two lists in one row: a row for every link takes twice as long to read.
    // Order deterministically so reciprocal links always produce the same edge direction as a fresh build.
    links = idx.db
      .prepare("SELECT json_group_array(src_id) AS sources, json_group_array(target_id) AS targets FROM (SELECT src_id, target_id FROM note_links WHERE status = 'resolved' AND target_id IS NOT NULL ORDER BY src_id ASC, target_id ASC)")
      .get();
  } catch {
    return { linkedNotes: [], noteLinks: [] };
  }
  const linkedNotes = noteRows.map((r) => ({
    id: r.id,
    relPath: r.rel_path,
    folder: r.folder || '',
    title: r.title || r.rel_path,
    created: r.created || '',
    updated: r.updated || '',
    mtimeMs: Number(r.mtime_ms) || 0,
    size: Number(r.size) || 0,
  }));
  const targets = JSON.parse(links.targets);
  const noteLinks = JSON.parse(links.sources).map((srcId, i) => ({ srcId, targetId: targets[i] }));
  return { linkedNotes, noteLinks };
}

const keyOf = (parts) => {
  const hash = crypto.createHash('sha1');
  for (const part of parts) hash.update(`${String(part).length} ${part}\n`);
  return hash.digest('hex');
};

/** What the ties between books are worked out from, in a word: the books, their chapters, and the words kept of these. */
function keyOfBooks(idx, works, texts, termSync) {
  if (!termSync.canPersist) return null; // then the words are in no table, and nobody can say whether they are the same
  const terms = idx.db.prepare("SELECT json_group_array(text_id || ' ' || mtime_ms || ' ' || size) AS list FROM (SELECT * FROM graph_terms ORDER BY rowid)").get().list;
  return keyOf([works.map((w) => w.id).join('\n'), texts.map((t) => `${t.id} ${t.workId}`).join('\n'), terms]);
}

function rankLinkedNotesForGraph(linkedNotes, noteLinks) {
  const deg = new Map();
  for (let i = 0; i < noteLinks.length; i++) {
    const l = noteLinks[i];
    if (!l || !l.srcId || !l.targetId || l.srcId === l.targetId) continue;
    deg.set(l.srcId, (deg.get(l.srcId) || 0) + 1);
    deg.set(l.targetId, (deg.get(l.targetId) || 0) + 1);
  }
  const recency = (n) => {
    if (n.mtimeMs > 0) return n.mtimeMs;
    if (n.updated) {
      const t = Date.parse(n.updated);
      if (Number.isFinite(t)) return t;
    }
    return 0;
  };
  return linkedNotes.slice().sort(
    (a, b) =>
      (deg.get(b.id) || 0) - (deg.get(a.id) || 0) ||
      recency(b) - recency(a) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/**
 * Compute shared distinctive rare-term ties between linked notes and book chapters / manuscript drafts.
 * Reads at most `MAX_NOTE_TERM_DOCS` top notes (most-linked, most-recent) via the unique `ref_key` index
 * so even 500 books + 5,000 notes stays well under 2 seconds on a cold first build.
 */
async function computeNoteTermLinks(idx, linkedNotes, noteLinks, texts, manuscripts, termSync, booksKey, was, sharedBodies = null) {
  const drafts = [];
  for (const ms of manuscripts || []) {
    for (const ch of ms.chapters || []) {
      if (!ch || !ch.id) continue;
      const body = typeof ch.rawText === 'string'
        ? ch.rawText
        : (Array.isArray(ch.text) ? ch.text.join('\n\n') : (Array.isArray(ch.opening) ? ch.opening.join('\n\n') : ''));
      if (body) drafts.push([ch.id, body]);
    }
  }
  const tiesKey = booksKey && keyOf([booksKey, ...drafts.flat()]);
  if (!linkedNotes.length) return { noteTermLinks: [], tiesKey, noteStates: {} };
  const rankedNotes = rankLinkedNotesForGraph(linkedNotes, noteLinks);
  const sampleNotes = rankedNotes.slice(0, MAX_NOTE_TERM_DOCS);

  // A note that is as it was is tied to the same chapters as before, as long as they are as they were. One you have
  // just written in is the only one looked at again.
  const same = tiesKey && was?.tiesKey === tiesKey && was.noteStates ? was : null;
  const stateOfNote = (n) => `${n.mtimeMs} ${n.size}`;
  const noteStates = Object.fromEntries(sampleNotes.map((n) => [n.id, stateOfNote(n)]));
  const before = new Map();
  if (same) {
    for (const l of same.noteTermLinks || []) {
      const list = before.get(l.noteId);
      if (list) list.push(l);
      else before.set(l.noteId, [l]);
    }
  }
  const tied = new Map(); // note -> its ties
  const toRead = [];
  for (const n of sampleNotes) {
    if (same && Object.hasOwn(same.noteStates, n.id) && same.noteStates[n.id] === stateOfNote(n)) tied.set(n.id, before.get(n.id) || []);
    else toRead.push(n);
  }
  const all = () => ({ noteTermLinks: sampleNotes.flatMap((n) => tied.get(n.id) || []), tiesKey, noteStates });
  if (toRead.length === 0) return all();

  // 1. Build target rare-term inverted index over sampled book chapters + manuscript chapters
  const targetIds = [];
  const targetTerms = []; // parallel array of [word, count] lists

  const textIdSet = new Set(texts.map((t) => t.id));
  if (termSync && termSync.canPersist) {
    const stmt = idx.db.prepare('SELECT text_id, terms_json FROM graph_terms');
    for (const row of stmt.iterate()) {
      if (!textIdSet.has(row.text_id)) continue;
      let list;
      try { list = JSON.parse(row.terms_json); } catch { continue; }
      if (list && list.length > 0) {
        targetIds.push(row.text_id);
        targetTerms.push(list);
      }
    }
  } else if (termSync && termSync.inMemTerms) {
    for (const [textId, list] of termSync.inMemTerms) {
      if (!textIdSet.has(textId) || !list || list.length === 0) continue;
      targetIds.push(textId);
      targetTerms.push(list);
    }
  }

  for (const [id, body] of drafts) {
    const terms = extractTermsFromPlainText(body, 40);
    if (terms.length > 0) {
      targetIds.push(id);
      targetTerms.push(terms);
    }
  }

  if (targetIds.length === 0) return all();

  const T = targetIds.length;
  const df = new Map();
  for (let i = 0; i < T; i++) {
    const list = targetTerms[i];
    for (let k = 0; k < list.length; k++) {
      const w = list[k][0];
      df.set(w, (df.get(w) || 0) + 1);
    }
  }

  const maxDf = Math.max(8, Math.floor(T * 0.08));
  const maxPosting = 24;
  const inv = new Map();
  for (let i = 0; i < T; i++) {
    const list = targetTerms[i];
    const scored = [];
    for (let k = 0; k < list.length; k++) {
      const w = list[k][0];
      const count = list[k][1];
      const d = df.get(w) || 0;
      if (d === 0 || d > maxDf) continue;
      const idf = Math.log(1 + T / d);
      scored.push([w, (1 + Math.log(count)) * idf, idf]);
    }
    scored.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    const top = scored.slice(0, 24);
    let norm2 = 0;
    for (let k = 0; k < top.length; k++) norm2 += top[k][1] * top[k][1];
    const norm = Math.sqrt(norm2) || 1;
    for (let k = 0; k < top.length; k++) {
      const [w, val, idf] = top[k];
      let arr = inv.get(w);
      if (!arr) {
        arr = [];
        inv.set(w, arr);
      }
      if (arr.length < maxPosting) {
        arr.push([i, val / norm, idf]);
      }
    }
  }

  // 2. Fetch note bodies in chunks via unique `ref_key` index and match against rare target terms
  const CHUNK = 200;
  for (let i = 0; i < toRead.length; i += CHUNK) {
    const slice = toRead.slice(i, i + CHUNK);
    const missing = sharedBodies ? slice.filter((n) => !sharedBodies.has(n.id)) : slice;
    const contentById = sharedBodies || new Map();
    if (missing.length > 0) {
      const refKeys = missing.map((n) => `note-doc:${n.relPath}`);
      const ph = refKeys.map(() => '?').join(',');
      const rows = idx.db
        .prepare(`SELECT entity_id, content FROM search_docs WHERE ref_key IN (${ph})`)
        .all(...refKeys);
      const found = new Map(rows.map((r) => [r.entity_id, r.content || '']));
      for (const n of missing) contentById.set(n.id, found.get(n.id) || '');
    }

    for (const n of slice) {
      const body = contentById.get(n.id);
      if (!body) continue;
      const nTerms = extractTermsFromPlainText(body, 36);
      if (nTerms.length < 3) continue;

      const scored = [];
      for (let k = 0; k < nTerms.length; k++) {
        const w = nTerms[k][0];
        const postings = inv.get(w);
        if (!postings) continue;
        const d = df.get(w) || 1;
        const idf = Math.log(1 + T / d);
        scored.push([w, (1 + Math.log(nTerms[k][1])) * idf, postings]);
      }
      if (scored.length < 3) continue;

      let norm2 = 0;
      for (let k = 0; k < scored.length; k++) norm2 += scored[k][1] * scored[k][1];
      const norm = Math.sqrt(norm2) || 1;

      const accMap = new Map();
      for (let k = 0; k < scored.length; k++) {
        const [w, val, postings] = scored[k];
        const nv = val / norm;
        for (let pi = 0; pi < postings.length; pi++) {
          const [ti, tv] = postings[pi];
          let acc = accMap.get(ti);
          if (!acc) {
            acc = { ti, dot: 0, words: [] };
            accMap.set(ti, acc);
          }
          const contrib = nv * tv;
          acc.dot += contrib;
          acc.words.push([w, contrib]);
        }
      }

      const cands = [];
      for (const acc of accMap.values()) {
        if (acc.words.length < 3 || acc.dot < 0.06) continue;
        acc.words.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
        cands.push(acc);
      }
      cands.sort((a, b) => b.dot - a.dot || a.ti - b.ti);
      const out = [];
      tied.set(n.id, out);
      for (let ci = 0; ci < cands.length && ci < MAX_LINKS_PER_NOTE_TERM; ci++) {
        const c = cands[ci];
        const shown = c.words.slice(0, 5).map((x) => x[0]);
        const weight = Math.min(0.88, Math.max(0.42, 0.36 + c.dot * 2.0));
        out.push({
          noteId: n.id,
          targetId: targetIds[c.ti],
          weight: Math.round(weight * 1000) / 1000,
          terms: shown,
          why: formatSharedWordsWhy(shown),
        });
      }
    }
    await yieldEventLoop();
  }

  return all();
}

function loadGraphArchiveInputs(idx, discoveries, sourceMap = null) {
  const db = idx.db;
  const works = [];
  const aside = new Set(); // the guide is about the app: it is one of your books once you have marked something in it
  const marked = db.prepare('SELECT 1 FROM annotations WHERE work_id = ? LIMIT 1');
  const st = typeof idx.getState === 'function' ? (idx.getState() || {}) : {};
  const openedWorkIds = new Set();
  const openedTextIds = new Set();
  if (typeof st.lastWork === 'string' && st.lastWork) openedWorkIds.add(st.lastWork);
  if (typeof st.lastText === 'string' && st.lastText) openedTextIds.add(st.lastText);
  if (typeof st['last.reader'] === 'string' && st['last.reader']) openedTextIds.add(st['last.reader']);
  if (st.defaults && typeof st.defaults === 'object' && typeof st.defaults.text === 'string' && st.defaults.text) {
    openedTextIds.add(st.defaults.text);
  }
  if (st.readingProgress && typeof st.readingProgress === 'object') {
    for (const [k, v] of Object.entries(st.readingProgress)) if (v) openedWorkIds.add(k);
  }
  for (const [k, v] of Object.entries(st)) {
    if (!v) continue;
    if (k.startsWith('last.') || k.startsWith('place.') || k.startsWith('leaf.')) {
      const wid = k.slice(k.indexOf('.') + 1);
      if (wid && wid !== 'reader' && wid !== 'studio' && wid !== 'note') openedWorkIds.add(wid);
    } else if (k.startsWith('bookmarks.') && Array.isArray(v) && v.length > 0) {
      openedWorkIds.add(k.slice(10));
    }
  }
  if (openedTextIds.size > 0) {
    const stmtW = db.prepare('SELECT work_id FROM texts WHERE id = ? LIMIT 1');
    for (const tid of openedTextIds) {
      const hit = stmtW.get(tid);
      if (hit && hit.work_id) openedWorkIds.add(hit.work_id);
    }
  }
  for (const r of db.prepare('SELECT id, title, short, author, year, year_label, acquired, meta_json FROM works ORDER BY dir_name ASC').all()) {
    let subjects = [];
    let motifs = [];
    let status = '';
    let progress = 0;
    let opened = openedWorkIds.has(r.id);
    if (r.meta_json) {
      try {
        const m = JSON.parse(r.meta_json);
        if (m.guide && !marked.get(r.id)) { aside.add(r.id); continue; }
        if (Array.isArray(m.subjects)) subjects = m.subjects;
        if (Array.isArray(m.motifs)) motifs = m.motifs;
        if (typeof m.status === 'string') status = m.status;
        if (typeof m.progress === 'number' && Number.isFinite(m.progress)) progress = m.progress;
        if (m.lastRead || m.lastOpened || m.opened) opened = true;
      } catch {}
    }
    works.push({
      id: r.id,
      title: r.title,
      short: r.short,
      author: r.author,
      year: r.year,
      yearLabel: r.year_label,
      acquired: r.acquired,
      status,
      progress,
      ...(opened ? { opened: true } : {}),
      subjects,
      motifs,
    });
  }

  const texts = db
    .prepare('SELECT id, work_id AS workId, title, short, n FROM texts ORDER BY dir_name ASC, seq ASC')
    .all()
    .filter((t) => !aside.has(t.workId));

  const annotations = [];
  const annRows = db
    .prepare('SELECT file_name, seq, id, has_explicit_id, work_id, text_id, target, kind, date, quote, note, data_json FROM annotations')
    .all();
  annRows.sort((a, b) => naturalSort(a.file_name, b.file_name) || a.seq - b.seq);
  for (let i = 0; i < annRows.length; i++) {
    const r = annRows[i];
    let links;
    let motifs;
    if (typeof r.data_json === 'string' && (r.data_json.includes('"links"') || r.data_json.includes('"motifs"'))) {
      try {
        const parsed = JSON.parse(r.data_json);
        if (Array.isArray(parsed.links) && parsed.links.length) links = parsed.links;
        if (Array.isArray(parsed.motifs) && parsed.motifs.length) motifs = parsed.motifs;
      } catch {}
    }
    annotations.push({
      id: r.has_explicit_id && r.id ? r.id : `a-${String(i + 1).padStart(3, '0')}`,
      workId: r.work_id,
      textId: r.text_id,
      target: r.target,
      kind: r.kind,
      date: r.date,
      quote: r.quote,
      note: r.note,
      ...(links ? { links } : {}),
      ...(motifs ? { motifs } : {}),
    });
  }

  const msRows = db.prepare('SELECT dir_name, data_json FROM manuscripts ORDER BY dir_name ASC').all();
  const msFileMtimeByDir = new Map();
  const chFileMtime = new Map();
  for (const f of db.prepare("SELECT rel_path, mtime_ms FROM files WHERE rel_path LIKE 'manuscripts/%'").all()) {
    const parts = String(f.rel_path || '').split('/');
    if (parts.length >= 2) {
      const dir = parts[1];
      const mt = Number(f.mtime_ms) || 0;
      if (mt > (msFileMtimeByDir.get(dir) || 0)) msFileMtimeByDir.set(dir, mt);
      chFileMtime.set(f.rel_path, mt);
    }
  }
  const lastStudio = typeof st['last.studio'] === 'string' ? st['last.studio'] : (typeof st.lastChapter === 'string' ? st.lastChapter : '');
  const chByDir = new Map();
  const chRawText = new Map();
  for (const r of db.prepare('SELECT dir_name, data_json, raw_text FROM manuscript_chapters ORDER BY dir_name ASC, seq ASC').all()) {
    try {
      const ch = JSON.parse(r.data_json);
      if (ch && ch.file) {
        const mt = chFileMtime.get(`manuscripts/${r.dir_name}/${ch.file}`);
        if (mt) ch.lastEditedMs = mt;
      }
      if (typeof r.raw_text === 'string' && r.raw_text) chRawText.set(ch.id, r.raw_text);
      let arr = chByDir.get(r.dir_name);
      if (!arr) { arr = []; chByDir.set(r.dir_name, arr); }
      arr.push(ch);
    } catch {}
  }
  const manuscripts = [];
  for (const r of msRows) {
    try {
      const m = cachedManuscript(r.data_json);
      m.chapters = chByDir.get(r.dir_name) || [];
      const dirMtime = msFileMtimeByDir.get(r.dir_name) || 0;
      if (dirMtime) m.lastEditedMs = dirMtime;
      if (lastStudio && (lastStudio === m.id || lastStudio.startsWith(m.id + '/') || m.chapters.some((ch) => ch.id === lastStudio))) {
        m.lastActive = true;
      }
      manuscripts.push(m);
    } catch {}
  }

  const memories = [];
  for (const r of db.prepare('SELECT rel_path, id, raw_id, slug, date, data_json FROM memories ORDER BY date ASC, id ASC').all()) {
    try {
      const m = JSON.parse(r.data_json);
      if (!m.id) m.id = r.id;
      memories.push(m);
    } catch {}
  }

  const summons = [];
  for (const r of db.prepare('SELECT data_json FROM summons ORDER BY date ASC, id ASC').all()) {
    try { summons.push(cachedQuestion(r.data_json)); } catch {}
  }

  // Extract citations from manuscript chapters to books via real Scholar CSL sources (`x-alexandria.workId`) and `parseCitations`.
  const sourceWorkByKey = new Map();
  if (sourceMap && typeof sourceMap.entries === 'function') {
    for (const [k, src] of sourceMap.entries()) {
      if (!src || typeof src !== 'object') continue;
      const wid = (src['x-alexandria'] && src['x-alexandria'].workId) || src.workId || null;
      if (!wid) continue;
      for (const alias of [k, src.id, src['citation-key'], src.citationKey, src.key]) {
        if (typeof alias === 'string' && alias.trim()) {
          const clean = alias.trim();
          sourceWorkByKey.set(clean, wid);
          sourceWorkByKey.set(clean.toLowerCase(), wid);
        }
      }
    }
  }
  const manuscriptCitations = [];
  if (manuscripts.length > 0 && sourceWorkByKey.size > 0) {
    const knownKeys = new Set(sourceWorkByKey.keys());
    const seenCite = new Set();
    for (const ms of manuscripts) {
      for (const ch of ms.chapters || []) {
        const body = chRawText.get(ch.id)
          || (typeof ch.rawText === 'string' ? ch.rawText : '')
          || (Array.isArray(ch.text) ? ch.text.join('\n') : (Array.isArray(ch.opening) ? ch.opening.join('\n') : ''));
        if (!body || !body.includes('@')) continue;
        const clusters = parseCitations(body, { knownKeys });
        for (const cl of clusters) {
          for (const item of cl.items || []) {
            const rawKey = typeof item?.key === 'string' ? item.key.trim() : '';
            if (!rawKey) continue;
            const wid = sourceWorkByKey.get(rawKey) || sourceWorkByKey.get(rawKey.toLowerCase());
            if (!wid) continue;
            const k = `${ch.id}:${wid}`;
            if (seenCite.has(k)) continue;
            seenCite.add(k);
            manuscriptCitations.push({ msId: ms.id, chapterId: ch.id, workId: wid, sourceId: rawKey });
          }
        }
      }
    }
  }

  return {
    works,
    texts,
    annotations,
    manuscripts,
    manuscriptCitations,
    memories,
    summons,
    discoveries: discoveries || [],
  };
}

function buildMinimalCorpusForGraph(archiveData, linkedNotes = [], noteLinks = []) {
  return {
    meta: { today: todayIso() },
    motifs: [],
    works: archiveData.works || [],
    texts: archiveData.texts || [],
    linkedNotes,
    noteLinks,
    manuscripts: archiveData.manuscripts || [],
    manuscriptCitations: archiveData.manuscriptCitations || [],
    annotations: archiveData.annotations || [],
    memories: archiveData.memories || [],
    summons: archiveData.summons || [],
    discoveries: archiveData.discoveries || [],
  };
}

const _inflightGraphBuilds = new Map();

/**
 * Return the cached, grouped & thinned graph for an archive (or full contents for one group, or
 * a paged linked-note slice via `notesOffset` / `notesLimit`).
 * Rebuilds incrementally when the archive revision changes, keeping existing node positions put.
 */
export async function getCachedGraph(archiveDir, { encoded = false, seed = 1, group = null, notesOffset = null, notesLimit = null, shape = null, skipSync = false, allowStale = false, allowSkeleton = false, withMeta = false } = {}) {
  const normSeed = (seed != null ? Number(seed) : 1) | 0;
  const normShape = shape === 'atlas' ? 'atlas' : null;
  const groupKey = !normShape && typeof group === 'string' && group.trim() ? group.trim() : null;
  const hasNotesPaging =
    !normShape && (
      (notesOffset !== null && notesOffset !== undefined && Number.isFinite(Number(notesOffset))) ||
      (notesLimit !== null && notesLimit !== undefined && Number.isFinite(Number(notesLimit)))
    );
  const normOffset = hasNotesPaging ? Math.max(0, Math.floor(Number(notesOffset) || 0)) : null;
  const normLimit = hasNotesPaging ? Math.max(1, Math.min(2000, Math.floor(Number(notesLimit) || 500))) : null;
  const sliceKey = hasNotesPaging ? `notes:${normOffset}:${normLimit}` : null;
  const inflightKey = `${path.resolve(archiveDir)}::${normShape || 'classic'}::${sliceKey || groupKey || 'default'}`;

  const deliver = (built, meta = null) => {
    if (!built) return withMeta ? null : null;
    const out = (encoded && normSeed === 1 && Buffer.isBuffer(built))
      ? built
      : applySeedRotation(Buffer.isBuffer(built) ? JSON.parse(built.toString()) : built, normSeed);
    return withMeta ? { graph: out, stale: Boolean(meta?.stale), skeleton: Boolean(meta?.skeleton), revision: meta?.revision ?? 0 } : out;
  };

  // Fast stale-while-revalidate path for the Atlas UI: returns the last start's disk cache from
  // `<archive>/.alexandria/index.db` immediately (only when privacy/exclusion rules match) and
  // triggers a non-blocking fresh build in the background when the archive may have changed.
  // When no cached Atlas exists yet on a cold or large archive (e.g. right after an app update
  // while indexing is running), return a zero-file-read folder/lands skeleton in ~15 ms so the
  // true lands stand on screen at once and full notes + ties flow into the same places afterwards.
  if (allowStale && normShape === 'atlas' && normSeed === 1) {
    const fast = await withArchiveIndex(archiveDir, async (idx) => {
      ensureGraphTables(idx);
      const rules = await privacyVersion(archiveDir);
      const savedPrivacy = idx.getMeta('graph_atlas_privacy');
      const privacyInvalidated = Boolean(savedPrivacy && savedPrivacy !== rules);
      if (savedPrivacy && savedPrivacy === rules) {
        const indexFresh = !idx.isColdIndexing()
          && !idx._warmBgTimer
          && !idx._warmReconciling
          && Boolean(idx._hasSyncedOnce)
          && !idx._watchNeedsFullScan
          && (!idx._watchDirtyPaths || idx._watchDirtyPaths.size === 0);
        if (indexFresh) {
          const [discoveries, { version: sourcesVersion }] = await Promise.all([
            loadAllDiscoveries(archiveDir),
            getCachedSourcesMap(archiveDir).catch(() => ({ sourceMap: null, version: '' })),
          ]);
          const activeDiscSig = discoveries
            .filter((d) => d && d.status !== 'dismissed')
            .map((d) => `${d.id}:${d.status}:${d.title || ''}:${d.thesis || ''}:${(d.nodes || []).map((n) => n.ref).join(',')}`)
            .join('|');
          const sigSource = `${activeDiscSig}::src:${sourcesVersion || ''}`;
          const discHash = (activeDiscSig || sourcesVersion)
            ? crypto.createHash('sha1').update(sigSource).digest('hex').slice(0, 12)
            : '';
          const exactKey = discHash ? `shape:atlas:d:${discHash}` : 'shape:atlas';
          const exact = readCachedBytes(idx, exactKey, idx.getRevision());
          if (exact) return { bytes: exact.bytes, stale: false, skeleton: false, revision: exact.revision };
        }
        const latest = readLatestCachedAtlas(idx);
        if (latest) return { bytes: latest.bytes, stale: true, skeleton: false, revision: latest.revision };
      }
      if (allowSkeleton && !privacyInvalidated) {
        const coldOrBusy = idx.isColdIndexing() || _inflightGraphBuilds.has(inflightKey);
        const skel = await buildColdAtlasSkeleton(archiveDir, idx, { force: coldOrBusy });
        if (skel) {
          return {
            bytes: Buffer.from(JSON.stringify(skel), 'utf8'),
            stale: true,
            skeleton: true,
            revision: 0,
          };
        }
      }
      return null;
    }).catch(() => null);

    if (fast) {
      if (fast.stale) {
        void getCachedGraph(archiveDir, { encoded: true, seed: 1, shape: 'atlas', allowStale: false }).catch(() => {});
      }
      return deliver(fast.bytes, fast);
    }
  }

  if (_inflightGraphBuilds.has(inflightKey)) {
    const built = await _inflightGraphBuilds.get(inflightKey);
    return deliver(built);
  }

  const build = retry => withArchiveIndex(archiveDir, async (idx) => {
    if (idx.isColdIndexing()) {
      await idx.waitForColdIndex();
    }
    if (!skipSync) {
      if (idx._warmBgTimer || idx._warmReconciling) {
        await idx.sync({ dirtyPaths: new Set(['memory/notes']) });
      } else {
        await idx.sync();
      }
    }
    ensureGraphTables(idx);
    const rev = idx.getRevision();
    const [discoveries, { sourceMap, version: sourcesVersion }, rules] = await Promise.all([
      loadAllDiscoveries(archiveDir),
      getCachedSourcesMap(archiveDir).catch(() => ({ sourceMap: null, version: '' })),
      privacyVersion(archiveDir),
    ]);
    const activeDiscSig = discoveries
      .filter((d) => d && d.status !== 'dismissed')
      .map((d) => `${d.id}:${d.status}:${d.title || ''}:${d.thesis || ''}:${(d.nodes || []).map((n) => n.ref).join(',')}`)
      .join('|');
    const sigSource = `${activeDiscSig}::src:${sourcesVersion || ''}`;
    const discHash = (activeDiscSig || sourcesVersion)
      ? crypto.createHash('sha1').update(sigSource).digest('hex').slice(0, 12)
      : '';
    const defaultKey = discHash ? `default:d:${discHash}` : 'default';
    const baseKey = normShape ? `shape:${normShape}` : (sliceKey || (groupKey ? `group:${groupKey}` : ''));
    const cacheKey = baseKey
      ? (discHash ? `${baseKey}:d:${discHash}` : baseKey)
      : defaultKey;

    // 1. Warm cache hit (return raw UTF-8 bytes directly when encoded so large graphs skip parse+stringify)
    if (encoded && normSeed === 1) {
      const cachedBytes = readCachedBytes(idx, cacheKey, rev);
      if (cachedBytes) {
        if (normShape === 'atlas' && !idx.readOnly && idx.getMeta('graph_atlas_privacy') !== rules) {
          try {
            idx.setMeta('graph_atlas_latest_key', cacheKey);
            idx.setMeta('graph_atlas_privacy', rules);
          } catch {}
        }
        return cachedBytes.bytes;
      }
    } else {
      const cached = readCachedJson(idx, cacheKey, rev);
      if (cached) return cached;
    }

    const plan = { rev, defaultKey, cacheKey, privacy: rules, shape: normShape, groupKey, hasNotesPaging, normOffset, normLimit, discoveries, sourceMap };
    // Only the server maintains the term index. In-memory archives and
    // short-lived command-line readers have no shared worker or database.
    const shared = !idx.inMemory && !idx.readOnly && getActiveArchiveIndex(archiveDir) === idx;
    const needTerms = shared && !idx.db.prepare(
      "SELECT 1 FROM graph_cache WHERE cache_key = 'relations' AND revision = ? AND json_valid(value_json)"
    ).get(rev);
    // Let the reader load its graph code while the server fills graph_terms.
    // A failed preload must not prevent a later attempt at the actual read.
    if (needTerms) readJob(archiveDir, { kind: 'prepareGraph' }, { background: true }).catch(() => {});
    const prepared = needTerms ? await syncGraphTerms(idx, { useWorker: shared }) : null;
    if (!shared || (prepared && !prepared.canPersist)) {
      return assembleGraph(idx, plan, prepared, (key, value) => saveGraphPart(idx, plan, key, JSON.stringify(value)));
    }

    const result = await readJob(archiveDir, { kind: 'graph', file: idx.dbPath, plan, prepared }, { background: true });
    // This is the writer's whole graph. Agents still pass through
    // privateGroups on the server. Never publish a build across a change
    // of archive, rules or revision, even into the derived cache.
    if (!result || rules !== await privacyVersion(archiveDir) || idx.closed ||
        getActiveArchiveIndex(archiveDir) !== idx || rev !== idx.getRevision()) {
      if (retry && !idx.closed && getActiveArchiveIndex(archiveDir) === idx) return build(false);
      const error = httpError(503, 'The archive changed while the graph was being made.');
      error.code = 'GRAPH_SNAPSHOT_CHANGED';
      throw error;
    }
    let partIdx = 0;
    for (const [key, bytes] of result.parts) {
      if (partIdx++ > 0) await yieldEventLoop();
      if (idx.closed || getActiveArchiveIndex(archiveDir) !== idx) break;
      saveGraphPart(idx, plan, key, bytes);
    }
    const outBytes = result.parts.get(plan.cacheKey) || result.graph;
    return outBytes && Buffer.from(outBytes.buffer, outBytes.byteOffset, outBytes.byteLength);
  });

  const runPromise = build(true);
  _inflightGraphBuilds.set(inflightKey, runPromise);
  try {
    const built = await runPromise;
    return deliver(built);
  } finally {
    if (_inflightGraphBuilds.get(inflightKey) === runPromise) {
      _inflightGraphBuilds.delete(inflightKey);
    }
  }
}

// The reader holds a single snapshot. Return only serialized graph pieces,
// with one buffer shared by the response and its cache entry.
export async function graphFromSnapshot(db, { plan, prepared }) {
  const revision = db.prepare("SELECT value FROM meta WHERE key = 'revision'").get();
  if ((Number(revision?.value) || 0) !== plan.rev) return null;
  const idx = {
    db, readOnly: true,
    getState() {
      const row = db.prepare('SELECT data_json FROM state_cache WHERE id = 1').get();
      try { return row && JSON.parse(row.data_json); } catch { return {}; }
    },
  };
  const parts = new Map();
  const keep = (key, value) => parts.set(key, new TextEncoder().encode(JSON.stringify(value)));
  const graph = await assembleGraph(idx, plan, prepared, keep);
  if (graph && !parts.has(plan.cacheKey)) keep(plan.cacheKey, graph);
  return { parts };
}

/**
 * Fast, zero-file-read folder & filename skeleton for cold Atlas opening (e.g. right after an update
 * while `index.db` or `graph_cache` is still building). Walks `memory/notes` directory entries only
 * (no `readFile`) and combines with already-seeded `works` / `manuscripts` / `memories` rows so the
 * exact Atlas lands, hierarchy, and sizes appear in tens of milliseconds and never jump when full
 * notes and ties arrive.
 */
async function buildColdAtlasSkeleton(archiveDir, idx, { force = false } = {}) {
  const notesRoot = path.join(archiveDir, 'memory', 'notes');
  const noteEntries = [];
  async function walk(absDir, relPrefix) {
    let entries;
    try {
      entries = await fsp.readdir(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    const fileNames = [];
    for (let i = 0; i < entries.length; i++) {
      if (entries[i].isFile()) fileNames.push(entries[i].name);
    }
    const siblingLookup = fileNames.length > 1 ? buildSiblingLookup(fileNames) : fileNames;
    for (let i = 0; i < entries.length; i++) {
      const ent = entries[i];
      const name = ent.name;
      if (!name || name.startsWith('.')) continue;
      if (ent.isDirectory()) {
        await walk(path.join(absDir, name), relPrefix ? `${relPrefix}/${name}` : name);
      } else if (ent.isFile()) {
        const ext = path.extname(name).toLowerCase();
        if (ext !== '.md' && ext !== '.txt') continue;
        if (isSyncTempFile(name) || detectCloudPlaceholder(name) || copyOfNote(name, siblingLookup)) continue;
        const rel = relPrefix ? `${relPrefix}/${name}` : name;
        const stem = name.slice(0, -ext.length);
        noteEntries.push({ rel, folder: relPrefix, stem });
      }
    }
  }
  await walk(notesRoot, '');

  const works = [];
  const asideWorks = new Set();
  const workPassages = [];
  const activeTextIdToWork = new Map();
  const manuscripts = [];
  const msChapterById = new Map();
  const msIdSet = new Set();
  const memories = [];
  const annotations = [];
  const extraRefs = [];
  if (idx && !idx.closed && idx.db) {
    try {
      const marked = idx.db.prepare('SELECT 1 FROM annotations WHERE work_id = ? LIMIT 1');
      for (const r of idx.db.prepare('SELECT id, title, short, meta_json FROM works ORDER BY dir_name ASC').all()) {
        let meta = null;
        if (r.meta_json) {
          try { meta = JSON.parse(r.meta_json); } catch {}
        }
        if (meta?.guide && !marked.get(r.id)) {
          asideWorks.add(r.id);
          continue;
        }
        works.push({ id: r.id, title: r.title, short: r.short });
        if (Array.isArray(meta?.passages)) {
          for (const p of meta.passages) {
            if (p && p.id) workPassages.push({ id: p.id, label: `${r.short || r.title || r.id} · ${p.loc || 'p. ' + p.n}` });
          }
        }
      }
    } catch {}
    try {
      for (const r of idx.db.prepare('SELECT id, work_id FROM texts ORDER BY dir_name ASC, seq ASC').all()) {
        if (!r?.id || (r.work_id && asideWorks.has(r.work_id))) continue;
        activeTextIdToWork.set(r.id, r.work_id || '');
      }
    } catch {}
    try {
      for (const r of idx.db.prepare('SELECT dir_name, data_json FROM manuscript_chapters ORDER BY dir_name ASC, seq ASC').all()) {
        try {
          const ch = JSON.parse(r.data_json);
          if (ch && ch.id) msChapterById.set(ch.id, { id: ch.id, title: ch.title || ch.id });
        } catch {}
      }
      for (const r of idx.db.prepare('SELECT dir_name, data_json FROM manuscripts ORDER BY dir_name ASC').all()) {
        try {
          const m = cachedManuscript(r.data_json);
          if (m && m.id) {
            msIdSet.add(m.id);
            manuscripts.push({
              id: m.id,
              title: m.title || m.id,
              characters: Array.isArray(m.characters) ? m.characters : [],
            });
          }
        } catch {}
      }
    } catch {}
    try {
      for (const r of idx.db.prepare('SELECT id, title, data_json FROM memories ORDER BY date ASC, id ASC').all()) {
        if (!r || !r.id) continue;
        memories.push({ id: r.id, title: r.title || r.id });
        if (r.data_json) {
          try {
            const m = JSON.parse(r.data_json);
            if (Array.isArray(m?.links)) for (const l of m.links) if (typeof l === 'string' && l) extraRefs.push(l);
          } catch {}
        }
      }
    } catch {}
    try {
      for (const r of idx.db.prepare('SELECT anchor_ref, data_json FROM summons').all()) {
        if (r?.anchor_ref) extraRefs.push(r.anchor_ref);
        if (r?.data_json) {
          try {
            const s = JSON.parse(r.data_json);
            for (const c of s?.residue?.crossrefs || []) {
              if (c?.from) extraRefs.push(c.from);
              if (c?.to) extraRefs.push(c.to);
            }
          } catch {}
        }
      }
    } catch {}
    try {
      for (const r of idx.db.prepare('SELECT src_id, target_id FROM note_links WHERE target_id IS NOT NULL').all()) {
        if (r?.src_id) extraRefs.push(r.src_id);
        if (r?.target_id) extraRefs.push(r.target_id);
      }
    } catch {}
    try {
      const annRows = idx.db
        .prepare('SELECT file_name, seq, id, has_explicit_id, work_id, text_id, target, quote, note, data_json FROM annotations')
        .all();
      annRows.sort((a, b) => naturalSort(a.file_name, b.file_name) || a.seq - b.seq);
      for (let i = 0; i < annRows.length; i++) {
        const r = annRows[i];
        if (r.work_id && asideWorks.has(r.work_id)) continue;
        let links = [];
        if (r.data_json) {
          try {
            const d = JSON.parse(r.data_json);
            if (Array.isArray(d?.links)) links = d.links;
          } catch {}
        }
        annotations.push({
          id: r.has_explicit_id && r.id ? r.id : `a-${String(i + 1).padStart(3, '0')}`,
          workId: r.work_id || '',
          textId: r.text_id || '',
          target: r.target || '',
          links,
          label: r.note ? String(r.note).slice(0, 64) : (r.quote ? `“${String(r.quote).slice(0, 52)}”` : (r.id || `a-${String(i + 1).padStart(3, '0')}`)),
        });
      }
    } catch {}
  }

  const totalItems = noteEntries.length + works.length + manuscripts.length + memories.length + annotations.length;
  if (totalItems === 0) return null;
  if (!force && noteEntries.length <= COLD_SKELETON_NOTE_THRESHOLD && works.length <= COLD_SKELETON_BOOK_THRESHOLD) {
    return null;
  }

  noteEntries.sort((a, b) => naturalSort(a.rel, b.rel));

  // Match buildRealGraph's Atlas rules: only tied book chapters and tied draft chapters stand on the map,
  // and manuscript characters that uniquely match a note stem merge into that note rather than duplicating.
  const noteStemCounts = new Map();
  for (let i = 0; i < noteEntries.length; i++) {
    const key = String(noteEntries[i].stem || '').trim().toLowerCase();
    if (key) noteStemCounts.set(key, (noteStemCounts.get(key) || 0) + 1);
  }
  const userTiedTextIds = new Set();
  const userTiedDraftChapterIds = new Set();
  const markedBlocks = new Set();
  const markRef = (ref, fromAnnotation = false) => {
    if (typeof ref !== 'string' || !ref) return;
    if (activeTextIdToWork.has(ref)) { userTiedTextIds.add(ref); return; }
    if (msChapterById.has(ref)) { userTiedDraftChapterIds.add(ref); return; }
    const colon = ref.lastIndexOf(':');
    if (colon > 0 && !ref.startsWith('note:')) {
      const base = ref.slice(0, colon);
      if (activeTextIdToWork.has(base)) {
        userTiedTextIds.add(base);
        if (fromAnnotation) markedBlocks.add(ref);
      } else if (msChapterById.has(base)) {
        userTiedDraftChapterIds.add(base);
      }
    }
  };
  for (let i = 0; i < extraRefs.length; i++) markRef(extraRefs[i], false);
  for (let i = 0; i < annotations.length; i++) {
    const a = annotations[i];
    if (a.textId) markRef(a.textId, false);
    if (a.target) markRef(a.target, true);
    for (let j = 0; j < a.links.length; j++) markRef(a.links[j], false);
  }

  const cleanFolder = (raw) =>
    typeof raw === 'string'
      ? raw.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/+/g, '/')
      : '';

  const landById = new Map();
  const realTops = new Set();
  for (let i = 0; i < noteEntries.length; i++) {
    const fp = cleanFolder(noteEntries[i].folder);
    if (fp) {
      const top = fp.split('/')[0];
      if (top) realTops.add(top);
    }
  }
  const ensureLand = (id, name, parent, depth) => {
    let rec = landById.get(id);
    if (!rec) {
      rec = { id, name, parent, notes: 0, depth };
      landById.set(id, rec);
    }
    return rec;
  };
  const ensureFolderTree = (fp) => {
    if (!fp) {
      ensureLand('.', 'Notes', null, 0);
      return '.';
    }
    const segs = fp.split('/').filter(Boolean);
    let acc = '';
    let parent = null;
    for (let i = 0; i < segs.length; i++) {
      acc = acc ? `${acc}/${segs[i]}` : segs[i];
      ensureLand(acc, segs[i], parent, i);
      parent = acc;
    }
    return acc;
  };
  const countLand = (landId, fallbackName = null) => {
    const id = landId || '.';
    if (!landById.has(id)) ensureLand(id, fallbackName || (id === '.' ? 'Notes' : id), null, 0);
    let cur = id;
    while (cur !== null && cur !== undefined) {
      const rec = landById.get(cur);
      if (!rec) break;
      rec.notes += 1;
      cur = rec.parent;
    }
    return id;
  };

  const atlasBooksLandId = realTops.has('Books') ? '::books' : 'Books';
  const atlasDraftsLandId = realTops.has('Drafts') ? '::drafts' : 'Drafts';
  const atlasDaybookLandId = realTops.has('Daybook') ? '::daybook' : 'Daybook';

  const nodes = [];
  const seenNodeIds = new Set();
  const nodeLandById = new Map();
  const pushNode = (node) => {
    if (!node || !node.id || seenNodeIds.has(node.id)) return;
    seenNodeIds.add(node.id);
    nodeLandById.set(node.id, node.land);
    nodes.push(node);
  };

  // Emit Books, Notes, Drafts, Daybook, Annotations in the same order as buildRealGraph.
  for (let i = 0; i < works.length; i++) {
    const w = works[i];
    const landId = countLand(atlasBooksLandId, 'Books');
    pushNode({
      id: w.id,
      label: w.short || w.title || w.id,
      type: 'work',
      land: landId,
      cluster: 0,
      x: 0,
      y: 0,
      val: 2,
      degree: 0,
      provenance: 'book',
    });
  }
  for (let i = 0; i < workPassages.length; i++) {
    const p = workPassages[i];
    if (seenNodeIds.has(p.id)) continue;
    const landId = countLand(atlasBooksLandId, 'Books');
    pushNode({
      id: p.id,
      label: p.label,
      type: 'passage',
      land: landId,
      cluster: 0,
      x: 0,
      y: 0,
      val: 1,
      degree: 0,
      provenance: 'book',
    });
  }
  for (const tid of userTiedTextIds) {
    if (seenNodeIds.has(tid)) continue;
    const landId = countLand(atlasBooksLandId, 'Books');
    pushNode({
      id: tid,
      label: tid,
      type: 'passage',
      land: landId,
      cluster: 0,
      x: 0,
      y: 0,
      val: 1,
      degree: 0,
      provenance: 'book',
    });
  }
  for (const bid of markedBlocks) {
    if (seenNodeIds.has(bid)) continue;
    const landId = countLand(atlasBooksLandId, 'Books');
    pushNode({
      id: bid,
      label: bid,
      type: 'passage',
      land: landId,
      cluster: 0,
      x: 0,
      y: 0,
      val: 1,
      degree: 0,
      provenance: 'book',
    });
  }
  for (let i = 0; i < noteEntries.length; i++) {
    const n = noteEntries[i];
    const landId = countLand(ensureFolderTree(cleanFolder(n.folder)));
    pushNode({
      id: `note:${n.rel}`,
      label: n.stem || n.rel,
      type: 'note',
      land: landId,
      cluster: 0,
      x: 0,
      y: 0,
      val: 1,
      degree: 0,
      provenance: 'human',
    });
  }
  for (let i = 0; i < manuscripts.length; i++) {
    const m = manuscripts[i];
    const landId = countLand(atlasDraftsLandId, 'Drafts');
    pushNode({
      id: m.id,
      label: m.title || m.id,
      type: 'work',
      land: landId,
      cluster: 0,
      x: 0,
      y: 0,
      val: 2,
      degree: 0,
      provenance: 'human',
    });
    for (const c of m.characters) {
      if (!c || !c.id || seenNodeIds.has(c.id)) continue;
      const cname = String(c.name || '').trim().toLowerCase();
      if (cname && noteStemCounts.get(cname) === 1) continue;
      const clId = countLand(atlasDraftsLandId, 'Drafts');
      pushNode({
        id: c.id,
        label: c.name || c.id,
        type: 'character',
        land: clId,
        cluster: 0,
        x: 0,
        y: 0,
        val: 1,
        degree: 0,
        provenance: 'human',
      });
    }
  }
  for (const chId of userTiedDraftChapterIds) {
    if (seenNodeIds.has(chId)) continue;
    const ch = msChapterById.get(chId);
    if (!ch) continue;
    const landId = countLand(atlasDraftsLandId, 'Drafts');
    pushNode({
      id: ch.id,
      label: ch.title || ch.id,
      type: 'scene',
      land: landId,
      cluster: 0,
      x: 0,
      y: 0,
      val: 1,
      degree: 0,
      provenance: 'human',
    });
  }
  for (let i = 0; i < memories.length; i++) {
    const mem = memories[i];
    const landId = countLand(atlasDaybookLandId, 'Daybook');
    pushNode({
      id: mem.id,
      label: mem.title || mem.id,
      type: 'memory',
      land: landId,
      cluster: 0,
      x: 0,
      y: 0,
      val: 1,
      degree: 0,
      provenance: 'human',
    });
  }
  for (let i = 0; i < annotations.length; i++) {
    const a = annotations[i];
    if (seenNodeIds.has(a.id)) continue;
    let targetLand = null;
    if (a.target && nodeLandById.has(a.target)) {
      targetLand = nodeLandById.get(a.target);
    } else if (a.textId && nodeLandById.has(a.textId)) {
      targetLand = nodeLandById.get(a.textId);
    } else if (a.workId && nodeLandById.has(a.workId)) {
      targetLand = nodeLandById.get(a.workId);
    } else if (a.workId && msIdSet.has(a.workId)) {
      targetLand = atlasDraftsLandId;
    } else if (a.workId) {
      targetLand = atlasBooksLandId;
    } else {
      targetLand = '.';
    }
    const landId = countLand(
      targetLand,
      targetLand === atlasBooksLandId ? 'Books' : targetLand === atlasDraftsLandId ? 'Drafts' : 'Notes',
    );
    pushNode({
      id: a.id,
      label: a.label,
      type: 'note',
      land: landId,
      cluster: 0,
      x: 0,
      y: 0,
      val: 1,
      degree: 0,
      provenance: 'human',
    });
  }

  const lands = [...landById.values()].sort((a, b) => a.depth - b.depth || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    shape: 'atlas',
    skeleton: true,
    nodes,
    edges: [],
    clusters: [],
    lands,
    meta: {
      today: todayIso(),
      skeleton: true,
      totalLinkedNotes: noteEntries.length,
    },
  };
}

/**
 * Quietly prepare the Atlas graph cache in the background worker after startup / update once
 * cold indexing finishes and the server is at rest, so opening Graph later is immediate.
 */
export async function warmAtlasGraphInBackground(archiveDir, { shouldPause = null } = {}) {
  if (typeof shouldPause === 'function' && shouldPause()) return false;
  const idx = getActiveArchiveIndex(archiveDir);
  if (!idx || idx.closed || idx.inMemory || idx.readOnly || idx.isColdIndexing()) return false;
  ensureGraphTables(idx);
  // Only warm up after an update or fresh start when no cached Atlas exists on disk yet;
  // when a previous session's Atlas is already cached, opening Graph is already instant.
  if (readLatestCachedAtlas(idx)) return false;
  try {
    const hasAny = idx.db.prepare(
      'SELECT 1 FROM linked_notes UNION ALL SELECT 1 FROM works UNION ALL SELECT 1 FROM manuscripts UNION ALL SELECT 1 FROM memories LIMIT 1'
    ).get();
    if (!hasAny) return false;
  } catch {
    return false;
  }
  if (typeof shouldPause === 'function' && shouldPause()) return false;
  await getCachedGraph(archiveDir, { encoded: true, seed: 1, shape: 'atlas', skipSync: true });
  return true;
}

async function assembleGraph(idx, plan, prepared, keep) {
    const { rev, defaultKey, cacheKey, shape, groupKey, hasNotesPaging, normOffset, normLimit, discoveries, sourceMap } = plan;
    // 2. Ensure relations (shared by classic and atlas) and requested graph shape are built
    let cachedRelations = readCachedJson(idx, 'relations', rev);
    let archiveData = null;
    let noteData = null;

    const ensureRelationsAndCorpus = async () => {
      if (!archiveData) archiveData = loadGraphArchiveInputs(idx, discoveries, sourceMap);
      if (!noteData) noteData = loadLinkedNotesForGraph(idx);
      const corpus = buildMinimalCorpusForGraph(archiveData, noteData.linkedNotes, noteData.noteLinks);
      let rel;
      let noteTermLinks;
      let noteMentionLinks;
      let isLarge = false;
      if (cachedRelations) {
        rel = {
          links: cachedRelations.links || [],
          workKeywords: new Map(Object.entries(cachedRelations.workKeywords || {})),
        };
        noteTermLinks = Array.isArray(cachedRelations.noteTermLinks) ? cachedRelations.noteTermLinks : [];
        noteMentionLinks = Array.isArray(cachedRelations.noteMentionLinks) ? cachedRelations.noteMentionLinks : [];
        isLarge = Boolean(cachedRelations.isLarge);
      } else {
        const termSync = prepared || await syncGraphTerms(idx);
        isLarge = Boolean(termSync.isLarge);
        // Most changes are in a note or in a draft: what the books have in common is as it was then.
        const booksKey = keyOfBooks(idx, corpus.works, corpus.texts, termSync);
        const was = readCachedJson(idx, 'relations');
        rel = booksKey && was && was.booksKey === booksKey
          ? { links: was.links, workKeywords: new Map(Object.entries(was.workKeywords)) }
          : computeRelationsFromDb(idx, corpus.works, corpus.texts, termSync);
        const sharedBodies = new Map();
        const ties = await computeNoteTermLinks(
          idx,
          noteData.linkedNotes,
          noteData.noteLinks,
          corpus.texts,
          corpus.manuscripts,
          termSync,
          booksKey,
          was,
          sharedBodies
        );
        const mentions = await computeNoteMentionLinks(
          idx,
          noteData.linkedNotes,
          noteData.noteLinks,
          corpus.works,
          corpus.texts,
          corpus.manuscripts,
          was,
          sharedBodies
        );
        noteTermLinks = ties.noteTermLinks;
        noteMentionLinks = mentions.noteMentionLinks;
        cachedRelations = {
          links: rel.links,
          workKeywords: Object.fromEntries(rel.workKeywords),
          ...ties,
          noteMentionLinks: mentions.noteMentionLinks,
          mentionsNamesKey: mentions.mentionsNamesKey,
          mentionsNoteStates: mentions.mentionsNoteStates,
          mentionsPhraseMap: mentions.mentionsPhraseMap,
          mentionsLinkedOut: mentions.mentionsLinkedOut,
          isLarge,
          booksKey,
        };
        keep('relations', cachedRelations);
      }
      return { corpus, rel, noteTermLinks, noteMentionLinks, isLarge };
    };

    if (shape === 'atlas') {
      const prevAtlas = readCachedJson(idx, cacheKey, null) || readCachedJson(idx, 'shape:atlas', null);
      const prevPositions = extractPrevPositions(prevAtlas);
      const { corpus, rel, noteTermLinks, noteMentionLinks, isLarge } = await ensureRelationsAndCorpus();
      const atlasGraph = buildRealGraph(corpus, {
        shape: 'atlas',
        seed: 1,
        precomputedRelations: rel,
        noteTermLinks,
        noteMentionLinks,
        totalLinkedNotes: noteData.linkedNotes.length,
        prevPositions,
        maxNodes: Math.max(25000, noteData.linkedNotes.length + corpus.works.length + corpus.texts.length + corpus.manuscripts.length * 10 + corpus.annotations.length + 1000),
        maxEdges: Math.max(100000, noteData.noteLinks.length + noteTermLinks.length + noteMentionLinks.length + rel.links.length + corpus.texts.length * 4 + 10000),
        sampledPerWork: isLarge ? LARGE_SAMPLE_PER_WORK : null,
      });
      keep(cacheKey, atlasGraph);
      return atlasGraph;
    }

    let defaultGraph = readCachedJson(idx, defaultKey, rev);

    if (!defaultGraph || !cachedRelations) {
      const prevDefault = readCachedJson(idx, defaultKey, null) || readCachedJson(idx, 'default', null);
      const prevPositions = extractPrevPositions(prevDefault);
      const { corpus, rel, noteTermLinks, noteMentionLinks, isLarge } = await ensureRelationsAndCorpus();
      defaultGraph = buildRealGraph(corpus, {
        seed: 1,
        precomputedRelations: rel,
        noteTermLinks,
        noteMentionLinks,
        totalLinkedNotes: noteData.linkedNotes.length,
        prevPositions,
        maxClusters: 36,
        maxNodes: 6000,
        maxEdges: 20000,
        sampledPerWork: isLarge ? LARGE_SAMPLE_PER_WORK : null,
      });

      keep(defaultKey, defaultGraph);
      keep('relations', cachedRelations);
    }

    if (!groupKey && !hasNotesPaging) {
      return defaultGraph;
    }

    if (!archiveData) {
      archiveData = loadGraphArchiveInputs(idx, discoveries, sourceMap);
    }
    if (!noteData) {
      noteData = loadLinkedNotesForGraph(idx);
    }

    // 2b. Paged linked-notes slice (`?notesOffset=&notesLimit=`) so the graph can request the rest of thousands of notes
    if (hasNotesPaging) {
      const ranked = rankLinkedNotesForGraph(noteData.linkedNotes, noteData.noteLinks);
      const slicedNotes = ranked.slice(normOffset, normOffset + normLimit);
      const sliceIds = new Set(slicedNotes.map((n) => n.id));
      const sliceNoteLinks = noteData.noteLinks.filter((l) => sliceIds.has(l.srcId) && sliceIds.has(l.targetId));
      const sliceTermLinks = (cachedRelations.noteTermLinks || []).filter((l) => sliceIds.has(l.noteId));
      const sliceMentionLinks = (cachedRelations.noteMentionLinks || []).filter((l) => sliceIds.has(l.noteId) && (sliceIds.has(l.targetId) || !l.targetId.startsWith('note:')));
      const touchedTextIds = new Set([...sliceTermLinks, ...sliceMentionLinks].map((l) => l.targetId).filter((id) => id.startsWith('t-')));
      const fullCorpus = buildMinimalCorpusForGraph(archiveData, slicedNotes, sliceNoteLinks);
      const subTexts = fullCorpus.texts.filter((t) => touchedTextIds.has(t.id));
      const subWorkIds = new Set(subTexts.map((t) => t.workId));
      const subWorks = fullCorpus.works.filter((w) => subWorkIds.has(w.id));
      const subCorpus = {
        ...fullCorpus,
        works: subWorks,
        texts: subTexts,
        manuscripts: [],
        memories: [],
        annotations: [],
        summons: [],
        discoveries: [],
        agents: [],
      };
      const kwMap = new Map(Object.entries(cachedRelations.workKeywords || {}));
      const sliceGraph = buildRealGraph(subCorpus, {
        seed: 1,
        precomputedRelations: { links: [], workKeywords: kwMap },
        noteTermLinks: sliceTermLinks,
        noteMentionLinks: sliceMentionLinks,
        totalLinkedNotes: slicedNotes.length,
        maxClusters: 36,
        maxNodes: Math.max(4000, slicedNotes.length + subTexts.length + subWorks.length + 200),
        maxEdges: Math.max(15000, sliceNoteLinks.length + sliceTermLinks.length + sliceMentionLinks.length + 1000),
      });
      sliceGraph.slice = { offset: normOffset, limit: normLimit, total: ranked.length };
      keep(cacheKey, sliceGraph);
      return sliceGraph;
    }

    // 3. Group drill-down: resolve cluster by id, numeric index, folder name, or member workId
    const targetCluster = defaultGraph.clusters.find(
      (c) =>
        c.id === groupKey ||
        String(c.index) === groupKey ||
        (c.kind === 'folder' && (c.folder === groupKey || (Array.isArray(c.folders) && c.folders.includes(groupKey)))) ||
        (Array.isArray(c.workIds) && c.workIds.includes(groupKey))
    );
    if (!targetCluster) return null;

    const fullCorpus = buildMinimalCorpusForGraph(archiveData, noteData.linkedNotes, noteData.noteLinks);
    const groupWorkIds = Array.isArray(targetCluster.workIds) ? new Set(targetCluster.workIds) : null;
    const groupFolders = targetCluster.kind === 'folder' && Array.isArray(targetCluster.folders)
      ? new Set(targetCluster.folders)
      : null;

    let subCorpus;
    let subNoteTermLinks = [];
    let subNoteMentionLinks = [];
    if (groupFolders) {
      // `targetCluster.folders` retains the exact pre-thinning folder-to-region assignment made by
      // `partitionFolderRegions` (including any direct parent notes folded into a descendant region).
      const cleanFolder = (raw) => String(raw || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      const exactFolderSet = new Set([...groupFolders].map(cleanFolder));
      const subNotes = noteData.linkedNotes.filter((n) => exactFolderSet.has(cleanFolder(n.folder)));
      const subNoteIds = new Set(subNotes.map((n) => n.id));
      const subNoteLinks = noteData.noteLinks.filter((l) => subNoteIds.has(l.srcId) && subNoteIds.has(l.targetId));
      subNoteTermLinks = (cachedRelations.noteTermLinks || []).filter((l) => subNoteIds.has(l.noteId));
      subNoteMentionLinks = (cachedRelations.noteMentionLinks || []).filter((l) => subNoteIds.has(l.noteId) && (subNoteIds.has(l.targetId) || !l.targetId.startsWith('note:')));
      const touchedTextIds = new Set([...subNoteTermLinks, ...subNoteMentionLinks].map((l) => l.targetId).filter((id) => id.startsWith('t-')));
      const subTexts = fullCorpus.texts.filter((t) => touchedTextIds.has(t.id));
      const subWorkIds = new Set(subTexts.map((t) => t.workId));
      const subWorks = fullCorpus.works.filter((w) => subWorkIds.has(w.id));
      subCorpus = {
        ...fullCorpus,
        works: subWorks,
        texts: subTexts,
        linkedNotes: subNotes,
        noteLinks: subNoteLinks,
        manuscripts: [],
        memories: [],
        annotations: [],
        summons: [],
        discoveries: [],
        agents: [],
      };
    } else if (targetCluster.id === 'c-manuscripts' || targetCluster.id.startsWith('c-ms-') || targetCluster.ownWork) {
      const wantIds = new Set(targetCluster.workIds || []);
      const subMs = wantIds.size ? fullCorpus.manuscripts.filter((m) => wantIds.has(m.id)) : fullCorpus.manuscripts;
      subCorpus = { ...fullCorpus, works: [], texts: [], linkedNotes: [], noteLinks: [], manuscripts: subMs, memories: [], annotations: [], summons: [], discoveries: [], agents: [] };
    } else if (groupWorkIds && groupWorkIds.size > 0) {
      const subWorks = fullCorpus.works.filter((w) => groupWorkIds.has(w.id));
      const subTexts = fullCorpus.texts.filter((t) => groupWorkIds.has(t.workId));
      const subTextIds = new Set(subTexts.map((t) => t.id));
      const subAnnotations = fullCorpus.annotations.filter(
        (a) => groupWorkIds.has(a.workId) || (a.textId && subTextIds.has(a.textId))
      );
      const subSummons = fullCorpus.summons.filter((s) => {
        const r = s.anchor && s.anchor.ref;
        if (!r) return false;
        const tid = r.includes(':') ? r.split(':')[0] : r;
        return groupWorkIds.has(tid) || subTextIds.has(tid);
      });
      const subDiscoveries = fullCorpus.discoveries.filter((d) =>
        (d.nodes || []).some((dn) => {
          const r = dn.ref || '';
          const tid = r.includes(':') ? r.split(':')[0] : r;
          return groupWorkIds.has(tid) || subTextIds.has(tid);
        })
      );
      subCorpus = {
        ...fullCorpus,
        works: subWorks,
        texts: subTexts,
        linkedNotes: [],
        noteLinks: [],
        manuscripts: [],
        memories: [],
        annotations: subAnnotations,
        summons: subSummons,
        discoveries: subDiscoveries,
        agents: [],
      };
    } else if (targetCluster.id === 'c-memory') {
      subCorpus = { ...fullCorpus, works: [], texts: [], linkedNotes: [], noteLinks: [], manuscripts: [], annotations: [], summons: [], discoveries: [], agents: [] };
    } else {
      subCorpus = { ...fullCorpus, works: [], texts: [], linkedNotes: [], noteLinks: [], manuscripts: [], memories: [] };
    }

    const subTextIdSet = new Set(subCorpus.texts.map((t) => t.id));
    const subLinks = (cachedRelations.links || []).filter(
      (l) => subTextIdSet.has(l.fromId) && subTextIdSet.has(l.toId)
    );
    const kwMap = new Map(Object.entries(cachedRelations.workKeywords || {}));

    const groupGraph = buildRealGraph(subCorpus, {
      seed: 1,
      expandChapters: true,
      precomputedRelations: { links: subLinks, workKeywords: kwMap },
      noteTermLinks: subNoteTermLinks,
      noteMentionLinks: subNoteMentionLinks,
      totalLinkedNotes: subCorpus.linkedNotes.length,
      maxClusters: Math.max(36, subCorpus.works.length + (groupFolders ? groupFolders.size : 0) + 4),
      maxFolderClusters: groupFolders ? Math.max(12, groupFolders.size + 1) : 12,
      maxNodes: Math.max(10000, subCorpus.texts.length + subCorpus.linkedNotes.length + subCorpus.works.length + subCorpus.annotations.length + 500),
      maxEdges: Math.max(30000, (subCorpus.texts.length + subCorpus.linkedNotes.length) * 4),
    });
    groupGraph.group = {
      id: targetCluster.id,
      name: targetCluster.name,
      ...(targetCluster.kind ? { kind: targetCluster.kind } : {}),
      ...(targetCluster.folders ? { folders: targetCluster.folders } : {}),
      workIds: targetCluster.workIds || [],
    };

    keep(cacheKey, groupGraph);
    return groupGraph;
}

/**
 * Hydrate compact linked-note records (with ~300-char opening) for every linked-note node (`note:*`)
 * present in `graph`, so `/api/corpus.js?mode=graph` answers `A.get`, `A.label`, and `A.textOf` synchronously.
 */
export async function loadGraphLinkedNotes(archiveDir, graph) {
  if (!graph) return [];

  return withArchiveIndex(archiveDir, async (idx) => {
    ensureGraphTables(idx);
    const rev = idx.getRevision();
    const cached = readCachedJson(idx, 'graph_node_notes', rev);
    if (Array.isArray(cached)) return cached;

    const resolved = typeof graph === 'function' ? graph() : graph;
    if (!resolved || !Array.isArray(resolved.nodes) || resolved.nodes.length === 0) return [];
    const noteIds = [];
    for (const nd of resolved.nodes) {
      if (nd && typeof nd.id === 'string' && nd.id.startsWith('note:')) {
        noteIds.push(nd.id);
      }
    }
    if (noteIds.length === 0) return [];

    const metaById = new Map();
    const openingById = new Map();
    const CHUNK = 400;
    for (let i = 0; i < noteIds.length; i += CHUNK) {
      const slice = noteIds.slice(i, i + CHUNK);
      const ph = slice.map(() => '?').join(',');
      const rows = idx.db
        .prepare(`SELECT id, rel_path, folder, title, created, updated, mtime_ms FROM linked_notes WHERE id IN (${ph})`)
        .all(...slice);
      const refKeys = [];
      for (const r of rows) {
        if (!metaById.has(r.id)) {
          metaById.set(r.id, r);
          refKeys.push(`note-doc:${r.rel_path}`);
        }
      }
      if (refKeys.length > 0) {
        const rph = refKeys.map(() => '?').join(',');
        const oRows = idx.db
          .prepare(
            `SELECT entity_id, substr(content, 1, ${NOTE_OPENING_CHARS + 60}) AS opening
             FROM search_docs WHERE ref_key IN (${rph})`
          )
          .all(...refKeys);
        for (const r of oRows) {
          if (!openingById.has(r.entity_id)) openingById.set(r.entity_id, r.opening || '');
        }
      }
      await yieldEventLoop();
    }

    const out = [];
    for (const id of noteIds) {
      const r = metaById.get(id);
      if (!r) continue;
      const raw = String(openingById.get(id) || '').trim();
      const opening = raw.length > NOTE_OPENING_CHARS
        ? raw.slice(0, NOTE_OPENING_CHARS).replace(/\s+\S*$/, '') + '…'
        : raw;
      out.push({
        id: r.id,
        relPath: r.rel_path,
        folder: r.folder || '',
        title: r.title || r.rel_path,
        created: r.created || '',
        updated: r.updated || '',
        mtimeMs: Number(r.mtime_ms) || 0,
        opening,
      });
    }

    writeCachedJson(idx, 'graph_node_notes', rev, out);
    return out;
  });
}

/**
 * Hydrate compact text records for every chapter, marked block, and footnote node present in `graph`
 * so `/api/corpus.js?mode=graph` answers `A.get(ref)`, `A.label(ref)`, and `A.textOf(ref)` synchronously.
 * Unmarked chapters carry a ~400-char opening; marked blocks/footnotes carry their full text.
 */
export async function loadGraphNodeTexts(archiveDir, graph) {
  if (!graph) return [];

  return withArchiveIndex(archiveDir, async (idx) => {
    ensureGraphTables(idx);
    const rev = idx.getRevision();
    const cached = readCachedJson(idx, 'graph_node_texts', rev);
    if (Array.isArray(cached)) return cached;

    const resolved = typeof graph === 'function' ? graph() : graph;
    if (!resolved || !Array.isArray(resolved.nodes) || resolved.nodes.length === 0) return [];

    const chapterIds = new Set();
    const blockNodesByText = new Map(); // textId -> Set<blockOrFnId>

    for (const nd of resolved.nodes) {
      if (!nd || nd.type !== 'passage' || !nd.id) continue;
      const colon = nd.id.lastIndexOf(':');
      if (colon > 0) {
        const tid = nd.id.slice(0, colon);
        chapterIds.add(tid);
        let set = blockNodesByText.get(tid);
        if (!set) {
          set = new Set();
          blockNodesByText.set(tid, set);
        }
        set.add(nd.id);
      } else {
        chapterIds.add(nd.id);
      }
    }

    if (chapterIds.size === 0) return [];

    const ids = [...chapterIds];
    const metaById = new Map();
    const openingById = new Map();

    const CHUNK = 400;
    for (let i = 0; i < ids.length; i += CHUNK) {
      const slice = ids.slice(i, i + CHUNK);
      const ph = slice.map(() => '?').join(',');
      const tRows = idx.db
        .prepare(
          `SELECT id, work_id, dir_name, file_name, title, label, short, form, author, translator,
                  words, chars, block_count
           FROM texts WHERE id IN (${ph}) ORDER BY dir_name ASC`
        )
        .all(...slice);
      const refKeys = [];
      for (const r of tRows) {
        if (!metaById.has(r.id)) {
          metaById.set(r.id, r);
          refKeys.push(`text-file:${r.dir_name}/${r.file_name}`);
        }
      }
      if (refKeys.length > 0) {
        const rph = refKeys.map(() => '?').join(',');
        const oRows = idx.db
          .prepare(
            `SELECT text_id, substr(content, 1, ${GRAPH_OPENING_CHARS + 60}) AS opening
             FROM search_docs WHERE ref_key IN (${rph})`
          )
          .all(...refKeys);
        for (const r of oRows) {
          if (!openingById.has(r.text_id)) openingById.set(r.text_id, r.opening || '');
        }
      }
      await yieldEventLoop();
    }

    // Read marked chapters asynchronously in bounded batches and retain ONLY the marked
    // blocks/footnotes so peak memory never holds thousands of full chapter JSONs at once.
    // A chapter whose file is as it was, with the same marks, is not read again.
    const pickedByText = new Map();
    const stateOfFile = idx.db.prepare("SELECT mtime_ms || ' ' || size AS state FROM files WHERE rel_path = ?");
    const wantedOf = (tid) => {
      const r = metaById.get(tid), file = r && stateOfFile.get(`books/${r.dir_name}/text/${r.file_name}`);
      return file ? `${r.dir_name}/${r.file_name} ${file.state} ${[...blockNodesByText.get(tid)].sort().join(' ')}` : null;
    };
    const before = readCachedJson(idx, 'graph_node_marked') || {};
    const wantedNow = new Map();
    const markedTextIds = [];
    for (const tid of blockNodesByText.keys()) {
      if (!metaById.has(tid)) continue;
      const wanted = wantedOf(tid);
      wantedNow.set(tid, wanted);
      if (wanted && Object.hasOwn(before, tid) && before[tid].wanted === wanted) pickedByText.set(tid, before[tid].item);
      else markedTextIds.push(tid);
    }
    const MARKED_BATCH = 32;
    for (let i = 0; i < markedTextIds.length; i += MARKED_BATCH) {
      const slice = markedTextIds.slice(i, i + MARKED_BATCH);
      const loaded = await Promise.all(
        slice.map(async (tid) => {
          const r = metaById.get(tid);
          const wanted = blockNodesByText.get(tid);
          if (!r || !wanted) return null;
          const filePath = path.join(idx.archiveDir, 'books', r.dir_name, 'text', r.file_name);
          try {
            const raw = JSON.parse(await fsp.readFile(filePath, 'utf8'));
            const pickedBlocks = [];
            let firstFallback = null;
            if (Array.isArray(raw && raw.blocks)) {
              for (let bi = 0; bi < raw.blocks.length; bi++) {
                const b = raw.blocks[bi];
                if (!b || typeof b !== 'object') continue;
                const bn = typeof b.n === 'number' && Number.isFinite(b.n) ? b.n : bi + 1;
                const bid = typeof b.id === 'string' && b.id ? b.id : `${tid}:${bn}`;
                if (!firstFallback) {
                  firstFallback = { id: bid, n: bn, type: 'p', kind: 'p', text: blockPlainText(b).slice(0, GRAPH_OPENING_CHARS) };
                }
                if (wanted.has(bid)) {
                  pickedBlocks.push({ ...b, id: bid, n: bn });
                }
              }
            }
            const pickedFns = [];
            if (Array.isArray(raw && raw.footnotes)) {
              for (let fi = 0; fi < raw.footnotes.length; fi++) {
                const f = raw.footnotes[fi];
                if (!f || typeof f !== 'object') continue;
                const fid = typeof f.id === 'string' && f.id ? f.id : `${tid}:fn${fi + 1}`;
                if (wanted.has(fid)) {
                  const paragraphs = Array.isArray(f.paragraphs)
                    ? f.paragraphs.map((p) => String(p ?? ''))
                    : (typeof f.text === 'string' ? splitParagraphs(f.text) : []);
                  pickedFns.push({ ...f, id: fid, paragraphs });
                }
              }
            }
            return {
              tid,
              blocks: pickedBlocks.length > 0 ? pickedBlocks : (firstFallback ? [firstFallback] : []),
              footnotes: pickedFns,
            };
          } catch {
            return null;
          }
        })
      );
      for (const item of loaded) {
        if (item) pickedByText.set(item.tid, item);
      }
      await yieldEventLoop();
    }
    if (markedTextIds.length > 0) {
      const marked = [...pickedByText].filter(([tid]) => wantedNow.get(tid)).map(([tid, item]) => [tid, { wanted: wantedNow.get(tid), item }]);
      writeCachedJson(idx, 'graph_node_marked', rev, Object.fromEntries(marked));
    }

    const out = [];
    for (const tid of ids) {
      const r = metaById.get(tid);
      if (!r) continue;
      const picked = pickedByText.get(tid);

      let blocks = [];
      let footnotes = [];

      if (picked) {
        blocks = picked.blocks;
        footnotes = picked.footnotes;
      } else {
        const rawOpening = String(openingById.get(tid) || '').trim();
        const clipped = rawOpening.length > GRAPH_OPENING_CHARS
          ? rawOpening.slice(0, GRAPH_OPENING_CHARS).replace(/\s+\S*$/, '') + '…'
          : rawOpening;
        if (clipped) {
          blocks = [{ id: `${tid}:1`, n: 1, type: 'p', kind: 'p', text: clipped }];
        }
      }

      out.push({
        id: r.id,
        workId: r.work_id,
        title: r.title,
        label: r.label,
        short: r.short,
        form: r.form,
        author: r.author,
        translator: r.translator,
        words: r.words,
        chars: r.chars,
        blockCount: r.block_count,
        blocks,
        footnotes,
        _blocksLoaded: false,
      });
    }

    writeCachedJson(idx, 'graph_node_texts', rev, out);
    return out;
  });
}

function blockPlainText(b) {
  if (!b) return '';
  if (Array.isArray(b.lines)) return b.lines.map((l) => (typeof l === 'string' ? l : (l && l.text) || '')).join('\n');
  return typeof b.text === 'string' ? b.text : '';
}

function pickDensestBlockInChapter(ch, terms) {
  const blocks = (ch && ch.blocks) || [];
  if (blocks.length === 0) return null;
  if (!Array.isArray(terms) || terms.length === 0) return blocks[0];
  const lowerTerms = terms.map((w) => String(w).toLowerCase());
  let best = blocks[0];
  let bestScore = -1;
  for (let i = 0; i < blocks.length; i++) {
    const txt = blockPlainText(blocks[i]).toLowerCase();
    if (!txt) continue;
    let score = 0;
    for (let k = 0; k < lowerTerms.length; k++) {
      let pos = 0;
      while ((pos = txt.indexOf(lowerTerms[k], pos)) !== -1) {
        score += 1;
        pos += lowerTerms[k].length;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = blocks[i];
    }
  }
  return best;
}

function locateTermSpan(text, terms) {
  const raw = String(text || '');
  if (!raw) return { start: 0, end: 0, quote: '' };
  for (const w of terms || []) {
    const word = String(w || '').trim();
    if (!word) continue;
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<![\\p{L}\\p{N}])(${escaped})(?![\\p{L}\\p{N}])`, 'iu');
    const m = re.exec(raw);
    if (m) {
      const pos = m.index;
      const end = pos + m[0].length;
      const qStart = Math.max(0, pos - 40);
      const qEnd = Math.min(raw.length, end + 60);
      return {
        start: pos,
        end,
        quote: raw.slice(qStart, qEnd).replace(/\s+/g, ' ').trim(),
      };
    }
  }
  return {
    start: 0,
    end: Math.min(raw.length, 80),
    quote: raw.slice(0, 120).replace(/\s+/g, ' ').trim(),
  };
}

/**
 * Return up to 50 non-"chapter of" links touching `ref`, best first, each with exact `here` and `there`
 * reading endpoints `{ ref, start, end, quote }`.
 */
export async function getLinksForRef(archiveDir, ref, { limit = DEFAULT_LINKS_LIMIT } = {}) {
  const targetRef = String(ref || '').trim();
  if (!targetRef) return [];
  const cap = Math.max(1, Math.min(MAX_LINKS_LIMIT, Number(limit) || DEFAULT_LINKS_LIMIT));

  await getCachedGraph(archiveDir, { seed: 1 });

  return withArchiveIndex(archiveDir, async (idx) => {
    await idx.sync();
    ensureGraphTables(idx);
    const rev = idx.getRevision();
    const rel = readCachedJson(idx, 'relations', rev) || { links: [] };
    const archiveData = idx.loadArchiveData({ includeBlocks: false, includeTexts: false });
    archiveData.discoveries = await loadAllDiscoveries(archiveDir);

    const targetTextId = targetRef.includes(':') ? targetRef.split(':')[0] : targetRef;
    const workTextRows = idx.db.prepare('SELECT id FROM texts WHERE work_id = ?').all(targetRef);
    const workTextIds = new Set(workTextRows.map((r) => r.id));

    const matchesRef = (candidate) => {
      if (!candidate || typeof candidate !== 'string') return false;
      if (candidate === targetRef) return true;
      const cText = candidate.includes(':') ? candidate.split(':')[0] : candidate;
      if (cText === targetRef || candidate === targetTextId) return true;
      if (workTextIds.size > 0 && workTextIds.has(cText)) return true;
      return false;
    };

    const rawLinks = [];

    // 1. Cross-work shared vocabulary links (with densest block on each side)
    for (let i = 0; i < (rel.links || []).length; i++) {
      const lnk = rel.links[i];
      const matchFrom = matchesRef(lnk.fromId) || matchesRef(lnk.fromBlockId);
      const matchTo = matchesRef(lnk.toId) || matchesRef(lnk.toBlockId);
      if (!matchFrom && !matchTo) continue;
      const flipped = !matchFrom && matchTo;
      rawLinks.push({
        id: `rel:${lnk.fromId}:${lnk.toId}`,
        kind: lnk.kind || 'echoes',
        why: lnk.why || 'Both use similar words.',
        provenance: 'book',
        discovery: false,
        priority: 1,
        weight: lnk.weight || 0.5,
        terms: lnk.terms || [],
        hereRef: flipped ? (lnk.toBlockId || lnk.toId) : (lnk.fromBlockId || lnk.fromId),
        thereRef: flipped ? (lnk.fromBlockId || lnk.fromId) : (lnk.toBlockId || lnk.toId),
      });
    }

    // 2. Human annotations (notes & marks + explicit links)
    for (const a of archiveData.annotations || []) {
      const parts = a.further ? ranges(a) : null;
      const part = parts?.find(p => p.block === targetRef) || parts?.[0] || a;
      const aTarget = part.block || a.target || a.textId || a.workId || '';
      if (a.id === targetRef || matchesRef(aTarget)) {
        const isNoteSide = a.id === targetRef;
        rawLinks.push({
          id: `ann:${a.id}`,
          kind: 'annotates',
          why: a.note ? a.note : `Your mark on ${aTarget}`,
          provenance: 'human',
          discovery: false,
          priority: 3,
          weight: 0.95,
          hereRef: isNoteSide ? a.id : aTarget,
          thereRef: isNoteSide ? aTarget : a.id,
          herePreset: isNoteSide
            ? { ref: a.id, start: 0, end: (a.note || a.quote || '').length, quote: a.note || a.quote || '' }
            : { ref: aTarget, start: part.start || 0, end: part.end || 0, quote: part.quote || '' },
          therePreset: isNoteSide
            ? { ref: aTarget, start: part.start || 0, end: part.end || 0, quote: part.quote || '' }
            : { ref: a.id, start: 0, end: (a.note || a.quote || '').length, quote: a.note || a.quote || '' },
        });
      }
      for (const lid of a.links || []) {
        if (a.id === targetRef || matchesRef(lid)) {
          const isSrc = a.id === targetRef;
          rawLinks.push({
            id: `ann-link:${a.id}:${lid}`,
            kind: 'cites',
            why: a.note || `Linked in your note ${a.id}`,
            provenance: 'human',
            discovery: false,
            priority: 3,
            weight: 0.9,
            hereRef: isSrc ? a.id : lid,
            thereRef: isSrc ? lid : a.id,
          });
        }
      }
    }

    // 3. Discoveries (skip dismissed; carry discovery id on out.discovery)
    for (const d of archiveData.discoveries || []) {
      if (!d || d.status === 'dismissed') continue;
      const dNodes = Array.isArray(d.nodes) ? d.nodes : [];
      const matching = dNodes.filter((dn) => matchesRef(dn.ref));
      if (d.id === targetRef || matching.length > 0) {
        const hereNode = matching[0] || dNodes[0];
        for (const other of dNodes) {
          if (!other || !other.ref || (hereNode && other.ref === hereNode.ref && d.id !== targetRef)) continue;
          rawLinks.push({
            id: `disc:${d.id}:${hereNode ? hereNode.ref : d.id}:${other.ref}`,
            kind: 'bridges',
            why: d.thesis || d.title || 'Discovery link',
            provenance: d.agent || 'claude',
            discovery: d.id,
            priority: 4,
            weight: d.strength != null ? d.strength : 0.85,
            hereRef: hereNode ? hereNode.ref : d.id,
            thereRef: other.ref,
            herePreset: hereNode && hereNode.quote
              ? { ref: hereNode.ref, start: hereNode.start || 0, end: hereNode.end || hereNode.quote.length, quote: hereNode.quote }
              : null,
            therePreset: other.quote
              ? { ref: other.ref, start: other.start || 0, end: other.end || other.quote.length, quote: other.quote }
              : null,
          });
        }
      }
    }

    // 4. Summons anchors & crossrefs
    for (const s of archiveData.summons || []) {
      const anchorRef = s.anchor && s.anchor.ref;
      if (s.id === targetRef || matchesRef(anchorRef)) {
        const isSum = s.id === targetRef;
        rawLinks.push({
          id: `sum:${s.id}`,
          kind: 'inferred',
          why: (s.residue && s.residue.gloss) || s.prompt || 'Agent reply',
          provenance: s.agent || 'claude',
          discovery: false,
          priority: 2,
          weight: 0.8,
          hereRef: isSum ? s.id : anchorRef,
          thereRef: isSum ? anchorRef : s.id,
          herePreset: !isSum && s.anchor && s.anchor.quote
            ? { ref: anchorRef, start: 0, end: s.anchor.quote.length, quote: s.anchor.quote }
            : null,
          therePreset: isSum && s.anchor && s.anchor.quote
            ? { ref: anchorRef, start: 0, end: s.anchor.quote.length, quote: s.anchor.quote }
            : null,
        });
      }
      if (s.residue && Array.isArray(s.residue.crossrefs)) {
        for (const cr of s.residue.crossrefs) {
          if (matchesRef(cr.from) || matchesRef(cr.to)) {
            const flipped = !matchesRef(cr.from) && matchesRef(cr.to);
            rawLinks.push({
              id: `sum-cr:${s.id}:${cr.from}:${cr.to}`,
              kind: 'bridges',
              why: cr.label || 'Cross-reference from agent reply',
              provenance: s.agent || 'claude',
              discovery: false,
              priority: 2,
              weight: 0.75,
              hereRef: flipped ? cr.to : cr.from,
              thereRef: flipped ? cr.from : cr.to,
            });
          }
        }
      }
    }

    // 5. Memories explicit links
    for (const h of archiveData.memories || []) {
      for (const lid of h.links || []) {
        if (h.id === targetRef || matchesRef(lid)) {
          const isSrc = h.id === targetRef;
          rawLinks.push({
            id: `mem:${h.id}:${lid}`,
            kind: 'recalls',
            why: `Linked from memory ${h.title || h.id}`,
            provenance: 'human',
            discovery: false,
            priority: 3,
            weight: 0.85,
            hereRef: isSrc ? h.id : lid,
            thereRef: isSrc ? lid : h.id,
          });
        }
      }
    }

    // 6. Linked notes explicit [[links]] & backlinks + shared rare-term ties to books/drafts
    try {
      const nlRows = idx.db
        .prepare(
          `SELECT l.src_id, l.target_id, l.alias, l.line,
                  sn.title AS src_title, tn.title AS target_title
           FROM note_links l
           LEFT JOIN linked_notes sn ON sn.id = l.src_id
           LEFT JOIN linked_notes tn ON tn.id = l.target_id
           WHERE l.status = 'resolved' AND l.target_id IS NOT NULL AND (l.src_id = ? OR l.target_id = ?)`
        )
        .all(targetRef, targetRef);
      for (const r of nlRows) {
        if (!r.src_id || !r.target_id || r.src_id === r.target_id) continue;
        const isOut = r.src_id === targetRef;
        const srcLabel = r.src_title || r.src_id;
        const tgtLabel = r.alias || r.target_title || r.target_id;
        rawLinks.push({
          id: `nlink:${r.src_id}:${r.target_id}`,
          kind: 'links',
          why: isOut ? `Links to ${tgtLabel}` : `Linked from ${srcLabel}`,
          provenance: 'human',
          discovery: false,
          priority: 3,
          weight: 0.9,
          hereRef: isOut ? r.src_id : r.target_id,
          thereRef: isOut ? r.target_id : r.src_id,
        });
      }
    } catch {
      // ignore if linked_notes/note_links tables are absent
    }

    for (const ntl of rel.noteTermLinks || []) {
      const matchNote = ntl.noteId === targetRef;
      const matchTgt = matchesRef(ntl.targetId);
      if (!matchNote && !matchTgt) continue;
      rawLinks.push({
        id: `nterm:${ntl.noteId}:${ntl.targetId}`,
        kind: 'echoes',
        why: ntl.why || 'Both use similar words.',
        provenance: 'human',
        discovery: false,
        priority: 2,
        weight: ntl.weight || 0.65,
        terms: ntl.terms || [],
        hereRef: matchNote ? ntl.noteId : ntl.targetId,
        thereRef: matchNote ? ntl.targetId : ntl.noteId,
      });
    }

    const seen = new Set();
    const deduped = [];
    for (const item of rawLinks) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      deduped.push(item);
    }
    deduped.sort((a, b) => b.priority - a.priority || b.weight - a.weight || (a.id < b.id ? -1 : 1));
    const top = deduped.slice(0, cap);

    const neededTextIds = new Set();
    const neededNoteIds = new Set();
    for (const item of top) {
      for (const r of [item.hereRef, item.thereRef]) {
        if (!r) continue;
        if (r.startsWith('note:')) {
          neededNoteIds.add(r);
          continue;
        }
        const tid = r.includes(':') ? r.split(':')[0] : r;
        if (tid.startsWith('t-')) neededTextIds.add(tid);
      }
    }
    const textMap = new Map();
    if (neededTextIds.size > 0) {
      for (const ch of idx.getTextsByIds([...neededTextIds])) {
        if (ch && ch.id) textMap.set(ch.id, ch);
      }
    }
    const noteContentMap = new Map();
    if (neededNoteIds.size > 0) {
      const nRefKeys = [...neededNoteIds].map((id) => `note-doc:${id.slice(5)}`);
      const ph = nRefKeys.map(() => '?').join(',');
      try {
        for (const r of idx.db
          .prepare(`SELECT entity_id, content FROM search_docs WHERE ref_key IN (${ph})`)
          .all(...nRefKeys)) {
          noteContentMap.set(r.entity_id, r.content || '');
        }
      } catch {}
    }

    const resolveEndpoint = (refStr, preset, terms) => {
      if (preset && preset.quote) return preset;
      const r = String(refStr || '');
      if (!r) return { ref: '', start: 0, end: 0, quote: '' };
      if (r.startsWith('note:')) {
        const body = noteContentMap.get(r) || '';
        const span = locateTermSpan(body, terms);
        return { ref: r, start: span.start, end: span.end, quote: span.quote };
      }
      const tid = r.includes(':') ? r.split(':')[0] : r;
      const ch = textMap.get(tid);
      if (ch) {
        const blk = (r.includes(':') ? (ch.blocks || []).find((b) => b.id === r) : null) ||
          pickDensestBlockInChapter(ch, terms);
        if (blk) {
          const span = locateTermSpan(blockPlainText(blk), terms);
          return { ref: blk.id, start: span.start, end: span.end, quote: span.quote };
        }
      }
      return { ref: r, start: 0, end: 0, quote: '' };
    };

    return top.map((item) => {
      const out = {
        id: item.id,
        kind: item.kind,
        why: item.why,
        provenance: item.provenance,
        here: resolveEndpoint(item.hereRef, item.herePreset, item.terms),
        there: resolveEndpoint(item.thereRef, item.therePreset, item.terms),
      };
      if (item.discovery) out.discovery = item.discovery;
      return out;
    });
  });
}

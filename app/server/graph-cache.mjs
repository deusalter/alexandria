import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { withArchiveIndex } from './archive.mjs';
import { loadAllDiscoveries } from './connections/store.mjs';
import {
  STOP_WORDS,
  BOILERPLATE_RE,
  buildRealGraph,
  extractChapterTerms,
  applySeedRotation,
} from './graph-real.mjs';

const TERMS_BATCH_SIZE = 48;
const LARGE_ARCHIVE_THRESHOLD = 2000;
const LARGE_SAMPLE_PER_WORK = 12;
const LARGE_MAX_TERMS_PER_CHAPTER = 60;
const GRAPH_CACHE_VERSION = 6;
const MAX_LINKS_LIMIT = 100;
const DEFAULT_LINKS_LIMIT = 50;
const GRAPH_OPENING_CHARS = 400;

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
 * Incrementally keep `graph_terms` in sync with `texts` + `files`.
 * On small archives (<= 2,000 chapters), parses chapter JSONs for exact block-level term positions.
 * On large archives (> 2,000 chapters), reads plain text directly from SQLite `search_docs` in
 * batches (avoiding 36,000+ disk opens and keeping RSS well under 400 MB).
 */
async function syncGraphTerms(idx) {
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

    if (isLarge) {
      // Async disk batch extraction for sampled chapters with event-loop yields between chunks
      // (book chapter full text lives on disk rather than duplicated in search_docs.content).
      const CHUNK = 48;
      for (let i = 0; i < toExtract.length; i += CHUNK) {
        const slice = toExtract.slice(i, i + CHUNK);
        const computed = await Promise.all(
          slice.map(async (t) => {
            const filePath = path.join(idx.archiveDir, 'books', t.dir_name, 'text', t.file_name);
            let content = '';
            try {
              const raw = JSON.parse(await fsp.readFile(filePath, 'utf8'));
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
              content = parts.join('\n');
            } catch {
              content = '';
            }
            return [t, extractTermsFromPlainText(content, LARGE_MAX_TERMS_PER_CHAPTER)];
          })
        );

        if (persistActive) {
          try {
            idx.db.exec('BEGIN IMMEDIATE');
            try {
              for (const [t, terms] of computed) {
                upStmt.run(t.text_id, t.work_id, t.dir_name, t.file_name, t.mtime_ms, t.size, JSON.stringify(terms));
              }
              idx.db.exec('COMMIT');
            } catch (err) {
              try { idx.db.exec('ROLLBACK'); } catch {}
              throw err;
            }
          } catch {
            persistActive = false;
            if (!inMemTerms) inMemTerms = new Map();
            for (const [t, terms] of computed) inMemTerms.set(t.text_id, terms);
          }
        } else {
          for (const [t, terms] of computed) inMemTerms.set(t.text_id, terms);
        }
        await yieldEventLoop();
      }
    } else {
      // Small archive: exact JSON block extraction so densest block ids and small-archive parity are exact
      for (let i = 0; i < toExtract.length; i += TERMS_BATCH_SIZE) {
        const slice = toExtract.slice(i, i + TERMS_BATCH_SIZE);
        const batch = await Promise.all(
          slice.map(async (t) => {
            const filePath = path.join(idx.archiveDir, 'books', t.dir_name, 'text', t.file_name);
            let terms = [];
            try {
              const raw = JSON.parse(await fsp.readFile(filePath, 'utf8'));
              const blocks = Array.isArray(raw && raw.blocks)
                ? raw.blocks.map((b, bi) => {
                    const bn = typeof b?.n === 'number' && Number.isFinite(b.n) ? b.n : bi + 1;
                    return { ...b, n: bn, id: (b && typeof b.id === 'string' && b.id) || `${t.text_id}:${bn}` };
                  })
                : [];
              terms = extractChapterTerms(blocks, t.text_id, 0);
            } catch {
              terms = [];
            }
            return { ...t, terms };
          })
        );
        if (persistActive) {
          try {
            idx.db.exec('BEGIN IMMEDIATE');
            try {
              for (const r of batch) {
                upStmt.run(r.text_id, r.work_id, r.dir_name, r.file_name, r.mtime_ms, r.size, JSON.stringify(r.terms));
              }
              idx.db.exec('COMMIT');
            } catch (err) {
              try { idx.db.exec('ROLLBACK'); } catch {}
              throw err;
            }
          } catch {
            persistActive = false;
            if (!inMemTerms) inMemTerms = new Map();
            for (const r of batch) inMemTerms.set(r.text_id, r.terms);
          }
        } else {
          for (const r of batch) inMemTerms.set(r.text_id, r.terms);
        }
      }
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

  const pairAcc = new Map();
  for (const [w, list] of inv) {
    if (list.length > maxPosting) continue;
    for (let i = 0; i < list.length; i++) {
      const [aIdx, aVal, idf, aBlk] = list[i];
      const aWi = textWorkIdx[aIdx];
      for (let j = i + 1; j < list.length; j++) {
        const [bIdx, bVal, , bBlk] = list[j];
        const bWi = textWorkIdx[bIdx];
        if (aWi === bWi) continue;
        const lo = aIdx < bIdx ? aIdx : bIdx;
        const hi = aIdx < bIdx ? bIdx : aIdx;
        const loBlk = aIdx < bIdx ? aBlk : bBlk;
        const hiBlk = aIdx < bIdx ? bBlk : aBlk;
        const key = lo * T + hi;
        let acc = pairAcc.get(key);
        if (!acc) {
          acc = { lo, hi, dot: 0, idfSum: 0, words: [], loBlocks: new Map(), hiBlocks: new Map() };
          pairAcc.set(key, acc);
        }
        const contrib = aVal * bVal;
        acc.dot += contrib;
        acc.idfSum += idf;
        acc.words.push([w, contrib]);
        if (loBlk) acc.loBlocks.set(loBlk, (acc.loBlocks.get(loBlk) || 0) + contrib);
        if (hiBlk) acc.hiBlocks.set(hiBlk, (acc.hiBlocks.get(hiBlk) || 0) + contrib);
      }
    }
  }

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
    const totalWords = c.words.length;
    const kind = wpCount === 0 ? 'bridges' : 'echoes';
    const weight = wpCount === 0
      ? Math.min(0.95, Math.max(0.55, 0.48 + c.dot * 2.2))
      : Math.min(0.75, Math.max(0.38, 0.32 + c.dot * 2.0));
    const why = `Shared distinctive vocabulary (${totalWords} terms): ${shownWords.join(', ')}`;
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
  return { clusters, nodes };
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

function writeCachedJson(idx, cacheKey, revision, value) {
  if (idx.readOnly) return;
  try {
    idx.db
      .prepare('INSERT OR REPLACE INTO graph_cache (cache_key, revision, value_json) VALUES (?, ?, ?)')
      .run(cacheKey, revision, JSON.stringify(value));
  } catch {
    // ignore read-only or transient cache write errors
  }
}

function buildMinimalCorpusForGraph(archiveData) {
  const agents = ['claude', 'codex', 'antigravity'].map((id) => ({
    id,
    name: id === 'claude' ? 'Claude Code' : id === 'codex' ? 'Codex' : 'Antigravity',
    memory: (archiveData.agentMemory && archiveData.agentMemory[id]) || {},
  }));
  return {
    meta: { today: new Date().toISOString().slice(0, 10) },
    motifs: [],
    works: archiveData.works || [],
    texts: archiveData.texts || [],
    manuscripts: archiveData.manuscripts || [],
    annotations: archiveData.annotations || [],
    memories: archiveData.memories || [],
    agents,
    summons: archiveData.summons || [],
    discoveries: archiveData.discoveries || [],
  };
}

const _inflightGraphBuilds = new Map();

/**
 * Return the cached, grouped & thinned graph for an archive (or full contents for one group).
 * Rebuilds incrementally when the archive revision changes, keeping existing node positions put.
 */
export async function getCachedGraph(archiveDir, { seed = 1, group = null } = {}) {
  const normSeed = (seed != null ? Number(seed) : 1) | 0;
  const groupKey = typeof group === 'string' && group.trim() ? group.trim() : null;
  const inflightKey = `${path.resolve(archiveDir)}::${groupKey || 'default'}`;

  if (_inflightGraphBuilds.has(inflightKey)) {
    const built = await _inflightGraphBuilds.get(inflightKey);
    return built ? applySeedRotation(built, normSeed) : null;
  }

  const runPromise = withArchiveIndex(archiveDir, async (idx) => {
    if (idx.isColdIndexing()) {
      await idx.waitForColdIndex();
    }
    await idx.sync();
    ensureGraphTables(idx);
    const rev = idx.getRevision();
    const discoveries = await loadAllDiscoveries(archiveDir);
    const activeDiscSig = discoveries
      .filter((d) => d && d.status !== 'dismissed')
      .map((d) => `${d.id}:${d.status}:${d.title || ''}:${d.thesis || ''}:${(d.nodes || []).map((n) => n.ref).join(',')}`)
      .join('|');
    const discHash = activeDiscSig
      ? crypto.createHash('sha1').update(activeDiscSig).digest('hex').slice(0, 12)
      : '';
    const defaultKey = discHash ? `default:d:${discHash}` : 'default';
    const cacheKey = groupKey
      ? (discHash ? `group:${groupKey}:d:${discHash}` : `group:${groupKey}`)
      : defaultKey;

    // 1. Warm cache hit
    const cached = readCachedJson(idx, cacheKey, rev);
    if (cached) {
      return cached;
    }

    // 2. Ensure default graph is built
    let defaultGraph = readCachedJson(idx, defaultKey, rev);
    let cachedRelations = readCachedJson(idx, 'relations', rev);
    let archiveData = null;

    if (!defaultGraph || !cachedRelations) {
      const prevDefault = readCachedJson(idx, defaultKey, null) || readCachedJson(idx, 'default', null);
      const prevPositions = extractPrevPositions(prevDefault);
      archiveData = idx.loadArchiveData({ includeBlocks: false, includeTexts: true });
      archiveData.discoveries = discoveries;
      const corpus = buildMinimalCorpusForGraph(archiveData);
      let rel;
      let isLarge = false;
      if (cachedRelations) {
        rel = {
          links: cachedRelations.links || [],
          workKeywords: new Map(Object.entries(cachedRelations.workKeywords || {})),
        };
        isLarge = Boolean(cachedRelations.isLarge);
      } else {
        const termSync = await syncGraphTerms(idx);
        isLarge = Boolean(termSync.isLarge);
        rel = computeRelationsFromDb(idx, corpus.works, corpus.texts, termSync);
        cachedRelations = {
          links: rel.links,
          workKeywords: Object.fromEntries(rel.workKeywords),
          isLarge,
        };
      }
      defaultGraph = buildRealGraph(corpus, {
        seed: 1,
        precomputedRelations: rel,
        prevPositions,
        maxClusters: 36,
        maxNodes: 6000,
        maxEdges: 20000,
        sampledPerWork: isLarge ? LARGE_SAMPLE_PER_WORK : null,
      });

      if (!idx.readOnly) {
        try {
          idx.db.prepare("DELETE FROM graph_cache WHERE cache_key LIKE 'group:%' AND revision != ?").run(rev);
          idx.db.prepare("DELETE FROM graph_cache WHERE cache_key LIKE 'default:d:%' AND cache_key != ?").run(defaultKey);
        } catch {}
        writeCachedJson(idx, defaultKey, rev, defaultGraph);
        writeCachedJson(idx, 'relations', rev, cachedRelations);
      }
    }

    if (!groupKey) {
      return defaultGraph;
    }

    // 3. Group drill-down: resolve cluster by id, numeric index, or member workId
    const targetCluster = defaultGraph.clusters.find(
      (c) =>
        c.id === groupKey ||
        String(c.index) === groupKey ||
        (Array.isArray(c.workIds) && c.workIds.includes(groupKey))
    );
    if (!targetCluster) return null;

    if (!archiveData) {
      archiveData = idx.loadArchiveData({ includeBlocks: false, includeTexts: true });
      archiveData.discoveries = discoveries;
    }
    const fullCorpus = buildMinimalCorpusForGraph(archiveData);
    const groupWorkIds = Array.isArray(targetCluster.workIds) ? new Set(targetCluster.workIds) : null;

    let subCorpus;
    if (groupWorkIds && groupWorkIds.size > 0) {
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
        manuscripts: [],
        memories: [],
        annotations: subAnnotations,
        summons: subSummons,
        discoveries: subDiscoveries,
        agents: [],
      };
    } else if (targetCluster.id === 'c-manuscripts') {
      subCorpus = { ...fullCorpus, works: [], texts: [], memories: [], annotations: [], summons: [], discoveries: [], agents: [] };
    } else if (targetCluster.id === 'c-memory') {
      subCorpus = { ...fullCorpus, works: [], texts: [], manuscripts: [], annotations: [], summons: [], discoveries: [], agents: [] };
    } else {
      subCorpus = { ...fullCorpus, works: [], texts: [], manuscripts: [], memories: [] };
    }

    const subTextIdSet = new Set(subCorpus.texts.map((t) => t.id));
    const subLinks = (cachedRelations.links || []).filter(
      (l) => subTextIdSet.has(l.fromId) && subTextIdSet.has(l.toId)
    );
    const kwMap = new Map(Object.entries(cachedRelations.workKeywords || {}));

    const groupGraph = buildRealGraph(subCorpus, {
      seed: 1,
      precomputedRelations: { links: subLinks, workKeywords: kwMap },
      maxClusters: Math.max(36, subCorpus.works.length + 4),
      maxNodes: Math.max(10000, subCorpus.texts.length + subCorpus.works.length + subCorpus.annotations.length + 500),
      maxEdges: Math.max(30000, subCorpus.texts.length * 4),
    });
    groupGraph.group = { id: targetCluster.id, name: targetCluster.name, workIds: targetCluster.workIds || [] };

    writeCachedJson(idx, cacheKey, rev, groupGraph);
    return groupGraph;
  });

  _inflightGraphBuilds.set(inflightKey, runPromise);
  try {
    const built = await runPromise;
    return built ? applySeedRotation(built, normSeed) : null;
  } finally {
    if (_inflightGraphBuilds.get(inflightKey) === runPromise) {
      _inflightGraphBuilds.delete(inflightKey);
    }
  }
}

/**
 * Hydrate compact text records for every chapter, marked block, and footnote node present in `graph`
 * so `/api/corpus.js?mode=graph` answers `A.get(ref)`, `A.label(ref)`, and `A.textOf(ref)` synchronously.
 * Unmarked chapters carry a ~400-char opening; marked blocks/footnotes carry their full text.
 */
export async function loadGraphNodeTexts(archiveDir, graph) {
  if (!graph || !Array.isArray(graph.nodes) || graph.nodes.length === 0) return [];

  return withArchiveIndex(archiveDir, async (idx) => {
    ensureGraphTables(idx);
    const rev = idx.getRevision();
    const cached = readCachedJson(idx, 'graph_node_texts', rev);
    if (Array.isArray(cached)) return cached;

    const chapterIds = new Set();
    const blockNodesByText = new Map(); // textId -> Set<blockOrFnId>

    for (const nd of graph.nodes) {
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

    // Read full JSON only for chapters that have marked block/footnote nodes in the graph
    const fullByText = new Map();
    const markedTextIds = [...blockNodesByText.keys()].filter((tid) => metaById.has(tid));
    if (markedTextIds.length > 0) {
      for (const ch of idx.getTextsByIds(markedTextIds)) {
        if (ch && ch.id) fullByText.set(ch.id, ch);
      }
    }

    const out = [];
    for (const tid of ids) {
      const r = metaById.get(tid);
      if (!r) continue;
      const wantedRefs = blockNodesByText.get(tid);
      const fullCh = wantedRefs ? fullByText.get(tid) : null;

      let blocks = [];
      let footnotes = [];

      if (fullCh && wantedRefs) {
        const pickedBlocks = (fullCh.blocks || []).filter((b) => wantedRefs.has(b.id));
        const pickedFns = (fullCh.footnotes || []).filter((f) => wantedRefs.has(f.id));
        if (pickedBlocks.length === 0 && fullCh.blocks && fullCh.blocks.length > 0) {
          const b0 = fullCh.blocks[0];
          const raw = blockPlainText(b0).slice(0, GRAPH_OPENING_CHARS);
          blocks = [{ id: b0.id, n: b0.n || 1, type: 'p', kind: 'p', text: raw }];
        } else {
          blocks = pickedBlocks;
        }
        footnotes = pickedFns;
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
      if (!candidate) return false;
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
        why: lnk.why || 'Shared distinctive vocabulary',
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
      const aTarget = a.target || a.textId || a.workId || '';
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
            : { ref: aTarget, start: a.start || 0, end: a.end || 0, quote: a.quote || '' },
          therePreset: isNoteSide
            ? { ref: aTarget, start: a.start || 0, end: a.end || 0, quote: a.quote || '' }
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
    for (const item of top) {
      for (const r of [item.hereRef, item.thereRef]) {
        if (!r) continue;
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

    const resolveEndpoint = (refStr, preset, terms) => {
      if (preset && preset.quote) return preset;
      const r = String(refStr || '');
      if (!r) return { ref: '', start: 0, end: 0, quote: '' };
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

import fsp from 'node:fs/promises';
import path from 'node:path';
import { withArchiveIndex } from './archive.mjs';
import {
  buildRealGraph,
  extractChapterTerms,
  applySeedRotation,
} from './graph-real.mjs';

const TERMS_BATCH_SIZE = 48;
const MAX_TERMS_PER_CHAPTER = 80;
const MAX_LINKS_LIMIT = 100;
const DEFAULT_LINKS_LIMIT = 50;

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
 * Only reads chapter JSON files whose `(mtime_ms, size)` changed (or that are newly added).
 * Returns `{ updated, removed, total }`.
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

  // Deduplicate logical text_id deterministically (same first dir_name rule as getTextById)
  const uniqueTexts = [];
  const seenTextIds = new Set();
  for (const r of textRows) {
    if (seenTextIds.has(r.text_id)) continue;
    seenTextIds.add(r.text_id);
    uniqueTexts.push(r);
  }

  const existing = new Map();
  if (canPersist) {
    for (const r of idx.db.prepare('SELECT text_id, dir_name, file_name, mtime_ms, size, terms_json FROM graph_terms').all()) {
      existing.set(r.text_id, r);
    }
  }

  const toDelete = [];
  for (const textId of existing.keys()) {
    if (!seenTextIds.has(textId)) toDelete.push(textId);
  }

  const toExtract = [];
  for (const t of uniqueTexts) {
    const prev = existing.get(t.text_id);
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

  const extractedRows = [];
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
          terms = extractChapterTerms(blocks, t.text_id, MAX_TERMS_PER_CHAPTER);
        } catch {
          terms = [];
        }
        return { ...t, termsJson: JSON.stringify(terms) };
      })
    );
    extractedRows.push(...batch);
  }

  if (canPersist && (toDelete.length > 0 || extractedRows.length > 0)) {
    const delStmt = idx.db.prepare('DELETE FROM graph_terms WHERE text_id = ?');
    const upStmt = idx.db.prepare(
      `INSERT OR REPLACE INTO graph_terms (text_id, work_id, dir_name, file_name, mtime_ms, size, terms_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    idx.db.exec('BEGIN IMMEDIATE');
    try {
      for (const id of toDelete) delStmt.run(id);
      for (const r of extractedRows) {
        upStmt.run(r.text_id, r.work_id, r.dir_name, r.file_name, r.mtime_ms, r.size, r.termsJson);
      }
      idx.db.exec('COMMIT');
    } catch (err) {
      try { idx.db.exec('ROLLBACK'); } catch {}
      throw err;
    }
  }

  const termsByTextId = new Map();
  for (const t of uniqueTexts) {
    const prev = existing.get(t.text_id);
    if (prev && !toExtract.includes(t)) {
      try {
        termsByTextId.set(t.text_id, JSON.parse(prev.terms_json));
      } catch {
        termsByTextId.set(t.text_id, []);
      }
    }
  }
  for (const r of extractedRows) {
    try {
      termsByTextId.set(r.text_id, JSON.parse(r.termsJson));
    } catch {
      termsByTextId.set(r.text_id, []);
    }
  }

  return {
    updated: extractedRows.length,
    removed: toDelete.length,
    total: uniqueTexts.length,
    termsByTextId,
  };
}

/**
 * Compute cross-work distinctive vocabulary links and per-work keywords from cached per-chapter terms.
 * Records densest-match block ids (`fromBlockId`, `toBlockId`) on every cross-work link.
 */
function computeRelationsFromCachedTerms(works, texts, termsByTextId) {
  const W = works.length;
  const T = texts.length;
  const workKeywords = new Map();
  if (W === 0 || T === 0) return { links: [], workKeywords };

  const workIdxById = new Map();
  for (let i = 0; i < W; i++) workIdxById.set(works[i].id, i);

  const chapEntries = new Array(T);
  const chapDf = new Map();
  const workTf = Array.from({ length: W }, () => new Map());
  const workSeen = Array.from({ length: W }, () => new Set());
  const workDf = new Map();

  for (let ti = 0; ti < T; ti++) {
    const txt = texts[ti];
    const wi = workIdxById.get(txt.workId);
    const list = termsByTextId.get(txt.id) || [];
    chapEntries[ti] = { list, wi };
    for (let k = 0; k < list.length; k++) {
      const w = list[k][0];
      const count = list[k][1];
      chapDf.set(w, (chapDf.get(w) || 0) + 1);
      if (wi !== undefined) {
        workSeen[wi].add(w);
        workTf[wi].set(w, (workTf[wi].get(w) || 0) + count);
      }
    }
  }

  for (let wi = 0; wi < W; wi++) {
    for (const w of workSeen[wi]) {
      workDf.set(w, (workDf.get(w) || 0) + 1);
    }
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
  }

  if (W < 2) return { links: [], workKeywords };

  const maxWorkDf = W <= 2 ? 2 : Math.max(2, Math.floor(W * 0.6));
  const maxChapDf = Math.max(12, Math.floor(T * 0.08));
  const inv = new Map();
  const chapMeta = new Array(T);

  for (let ti = 0; ti < T; ti++) {
    const { list, wi } = chapEntries[ti];
    if (wi === undefined || list.length === 0) {
      chapMeta[ti] = { wi: -1 };
      continue;
    }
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
    const cap = Math.min(80, Math.max(30, scored.length));
    const top = scored.slice(0, cap);
    let norm2 = 0;
    for (let k = 0; k < top.length; k++) norm2 += top[k][1] * top[k][1];
    const norm = Math.sqrt(norm2) || 1;
    chapMeta[ti] = { wi };
    for (let k = 0; k < top.length; k++) {
      const [w, val, idf, blockId] = top[k];
      let arr = inv.get(w);
      if (!arr) {
        arr = [];
        inv.set(w, arr);
      }
      arr.push([ti, val / norm, idf, blockId]);
    }
  }

  const pairAcc = new Map();
  const maxPosting = W > 80 ? 32 : 48;
  for (const [w, list] of inv) {
    if (list.length > maxPosting) continue;
    for (let i = 0; i < list.length; i++) {
      const [aIdx, aVal, idf, aBlk] = list[i];
      const aWi = chapMeta[aIdx].wi;
      for (let j = i + 1; j < list.length; j++) {
        const [bIdx, bVal, , bBlk] = list[j];
        const bWi = chapMeta[bIdx].wi;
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
    const wa = chapMeta[c.lo].wi;
    const wb = chapMeta[c.hi].wi;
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
      fromBlockId: pickBestBlock(c.loBlocks) || `${texts[c.lo].id}:1`,
      toBlockId: pickBestBlock(c.hiBlocks) || `${texts[c.hi].id}:1`,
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

/**
 * Return the cached, grouped & thinned graph for an archive (or full contents for one group).
 * Rebuilds incrementally when the archive revision changes, keeping existing node positions put.
 */
export async function getCachedGraph(archiveDir, { seed = 1, group = null } = {}) {
  const normSeed = (seed != null ? Number(seed) : 1) | 0;
  const groupKey = typeof group === 'string' && group.trim() ? group.trim() : null;

  return withArchiveIndex(archiveDir, async (idx) => {
    await idx.sync();
    const rev = idx.getRevision();
    const cacheKey = groupKey ? `group:${groupKey}` : 'default';

    // 1. Warm cache hit
    const cached = readCachedJson(idx, cacheKey, rev);
    if (cached) {
      return applySeedRotation(cached, normSeed);
    }

    // 2. Ensure default graph is built (needed both for default response and group lookup)
    let defaultGraph = readCachedJson(idx, 'default', rev);
    let cachedRelations = readCachedJson(idx, 'relations', rev);
    let archiveData = null;

    if (!defaultGraph || !cachedRelations) {
      const prevDefault = readCachedJson(idx, 'default', null);
      const prevPositions = extractPrevPositions(prevDefault);
      const termSync = await syncGraphTerms(idx);
      archiveData = idx.loadArchiveData({ includeBlocks: false });
      const corpus = buildMinimalCorpusForGraph(archiveData);
      const rel = computeRelationsFromCachedTerms(corpus.works, corpus.texts, termSync.termsByTextId);
      cachedRelations = {
        links: rel.links,
        workKeywords: Object.fromEntries(rel.workKeywords),
      };
      defaultGraph = buildRealGraph(corpus, {
        seed: 1,
        precomputedRelations: rel,
        prevPositions,
        maxClusters: 36,
        maxNodes: 6000,
        maxEdges: 20000,
      });

      if (!idx.readOnly) {
        try {
          idx.db.prepare("DELETE FROM graph_cache WHERE cache_key LIKE 'group:%' AND revision != ?").run(rev);
        } catch {}
        writeCachedJson(idx, 'default', rev, defaultGraph);
        writeCachedJson(idx, 'relations', rev, cachedRelations);
      }
    }

    if (!groupKey) {
      return applySeedRotation(defaultGraph, normSeed);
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
      archiveData = idx.loadArchiveData({ includeBlocks: false });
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
    return applySeedRotation(groupGraph, normSeed);
  });
}

function blockPlainText(b) {
  if (!b) return '';
  if (Array.isArray(b.lines)) return b.lines.map((l) => (l && l.text) || '').join('\n');
  return typeof b.text === 'string' ? b.text : '';
}

function locateTermSpan(text, terms) {
  const raw = String(text || '');
  if (!raw) return { start: 0, end: 0, quote: '' };
  const lower = raw.toLowerCase();
  for (const w of terms || []) {
    const pos = lower.indexOf(String(w).toLowerCase());
    if (pos !== -1) {
      const end = pos + String(w).length;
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

  // Ensure relations cache is warm
  await getCachedGraph(archiveDir, { seed: 1 });

  return withArchiveIndex(archiveDir, async (idx) => {
    await idx.sync();
    const rev = idx.getRevision();
    const rel = readCachedJson(idx, 'relations', rev) || { links: [] };
    const archiveData = idx.loadArchiveData({ includeBlocks: false });

    const targetTextId = targetRef.includes(':') ? targetRef.split(':')[0] : targetRef;
    const workTextIds = new Set(
      (archiveData.texts || []).filter((t) => t.workId === targetRef).map((t) => t.id)
    );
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

    // 3. Discoveries
    for (const d of archiveData.discoveries || []) {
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
            discovery: true,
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

    // Deduplicate and sort best-first
    const seen = new Set();
    const deduped = [];
    for (const item of rawLinks) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      deduped.push(item);
    }
    deduped.sort((a, b) => b.priority - a.priority || b.weight - a.weight || (a.id < b.id ? -1 : 1));
    const top = deduped.slice(0, cap);

    // Resolve needed chapters in one pass to hydrate exact block spans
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
        const blk = (ch.blocks || []).find((b) => b.id === r) || (ch.blocks || [])[0];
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
      if (item.discovery) out.discovery = true;
      return out;
    });
  });
}

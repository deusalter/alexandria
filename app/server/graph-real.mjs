// Real-archive knowledge graph builder for Alexandria.
// Builds a deterministic graph strictly from real archive items (zero invented nodes or dates)
// in the exact shape documented in app/docs/CORPUS.md section 8.
import { partitionFolderRegions, subFolderNameFor } from './graph-regions.mjs';

export const GRAPH_CACHE_VERSION = 23;

export const GRAPH_TYPES = [
  'work',
  'author',
  'passage',
  'note',
  'memory',
  'scene',
  'character',
  'motif',
  'hypothesis',
  'discovery',
];

export const GRAPH_EDGE_KINDS = [
  'contains',
  'wrote',
  'annotates',
  'echoes',
  'cites',
  'recalls',
  'drafts',
  'inferred',
  'bridges',
  'links',
  'mentions',
];

export const GRAPH_PROVENANCES = [
  'book',
  'human',
  'claude',
  'codex',
  'antigravity',
];

const TYPE_SET = new Set(GRAPH_TYPES);
const KIND_SET = new Set(GRAPH_EDGE_KINDS);
const PROV_SET = new Set(GRAPH_PROVENANCES);

// Common English words, archaic function words, contraction stems, and EPUB / Project Gutenberg boilerplate.
export const STOP_WORDS = new Set(
  (
    'about above across after again against almost alone along already also although always among amongst another ' +
    'anyone anything anywhere around became because become becomes been before began begin behind being below ' +
    'beneath beside besides between beyond both bring brought build built cannot could course cried doing done ' +
    'down during each early either else enough even ever every everyone everything eyes face fact family feel felt ' +
    'field figure filled final find first five floor followed following force form former forth found four friend ' +
    'from front full further gave general give given goes going good great green ground group hand hands happen ' +
    'happened hard having head hear heard heart help here herself high himself hold home hope hour hours house ' +
    'however human hundred idea immediately important indeed inside instead into itself keep kept kind knew know ' +
    'known land large last late later least leave left less letter life light like likely line little live lived ' +
    'living long look looked looking lose lost love made make makes making manner many matter mean means meant ' +
    'might mind mine minute moment money month months more morning most mother move moved much must name near ' +
    'nearly need never next night none normal north nothing notice number often once only open opened order other ' +
    'others ought ours ourselves outside over paper part particular passed past people perhaps period person ' +
    'picture place plain plan play point possible power present probably problem produce public pull pulled quite ' +
    'rather reach reached read ready real really reason receive received recent record remain remained remember ' +
    'report represent right river road room round said same save saying says scene school second section seem ' +
    'seemed seems seen sense sent several shall shape share short should show showed shown side sight sign simple ' +
    'simply since single sitting six small smile social some someone something sometimes soon sort sound south ' +
    'space speak special spoke stand standing start started state stay step still stood stop stopped story strange ' +
    'street strong study subject such suddenly summer sure surface system table take taken talk tell ten terms ' +
    'than that their them themselves then there these they thing things think third this those though thought ' +
    'thousand three through throughout thus time times today together told tonight took total touch toward ' +
    'towards town trade tried true truly turn turned twelve twenty twice under understand unit united until upon ' +
    'used using usual value various very view visit voice wait walked wall want wanted warm watch water ways week ' +
    'weeks well went were what whatever when where whether which while white whole whom whose wide wife will wind ' +
    'window winter wish with within without woman women wonder word words work worked working world worse worst ' +
    'would write writing written wrong wrote year years young your yours yourself ' +
    // Contraction stems
    'wouldn couldn shouldn didn wasn weren doesn haven hasn aren isn hadn mustn needn shan won ' +
    // Archaic function words
    'shalt thyself thine thee thou hath doth wilt dost wouldst shouldst couldst mightst wherefore thereof herein ' +
    'thereon whereby wherein unto whilst betwixt hither thither whence thence whither whereon whereof whereupon ' +
    'hereof hereto heretofore hereafter nay yea alas behold methinks prithee ' +
    // Edition & Project Gutenberg boilerplate
    'gutenberg project ebook ebooks trademark license copyright copyrighted donations foundation distributed ' +
    'literary electronic edition editions etext proofreaders proofreading transcriber online archive gutenbergorg ' +
    'pglaf permission distribute copying refund replacement compliance paragraph paragraphs royalty royalties ' +
    'volunteer volunteers chapter chapters section sections volume volumes pages appendix preface introduction ' +
    'contents index footnote footnotes illustration illustrations translated translation translator note notes title ' +
    'author printed published publisher release language updated encoding unicode ascii license'
  ).split(/\s+/)
);

export const BOILERPLATE_RE = /project gutenberg|gutenberg\.org|gutenberg-tm|pglaf|distributed proofreading/i;

function fnv1aHash(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Extract distinctive word counts and the densest block id for each word in a chapter's blocks.
 * Returns top `maxTerms` entries as `[word, count, bestBlockId]`.
 */
export function extractChapterTerms(blocks, textId = '', maxTerms = 0) {
  const tf = new Map();
  const bestBlock = new Map(); // word -> [maxBlockCount, blockId]
  const list = Array.isArray(blocks) ? blocks : [];

  for (let bi = 0; bi < list.length; bi++) {
    const b = list[bi];
    const raw = b && b.lines
      ? b.lines.map((l) => (typeof l === 'string' ? l : (l && l.text) || '')).join(' ')
      : ((b && b.text) || '');
    if (!raw || BOILERPLATE_RE.test(raw)) continue;
    const cleaned = raw.toLowerCase().replace(/['’][a-z]+/g, ' ');
    const matches = cleaned.match(/[a-z]{5,}/g);
    if (!matches) continue;
    const blockId = (b && b.id) || (textId ? `${textId}:${(b && b.n) || bi + 1}` : String(bi + 1));
    const local = new Map();
    for (let mi = 0; mi < matches.length; mi++) {
      const w = matches[mi];
      if (STOP_WORDS.has(w)) continue;
      local.set(w, (local.get(w) || 0) + 1);
    }
    for (const [w, c] of local) {
      tf.set(w, (tf.get(w) || 0) + c);
      const prev = bestBlock.get(w);
      if (!prev || c > prev[0]) {
        bestBlock.set(w, [c, blockId]);
      }
    }
  }

  if (tf.size === 0) return [];
  const entries = [];
  for (const [w, count] of tf) {
    const bb = bestBlock.get(w);
    entries.push([w, count, bb ? bb[1] : '']);
  }
  entries.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return maxTerms > 0 && entries.length > maxTerms ? entries.slice(0, maxTerms) : entries;
}

/**
 * Deterministically rotate a graph's cluster and node coordinates for seed !== 1.
 */
export function applySeedRotation(graph, seed) {
  if (!graph || seed === 1 || !Array.isArray(graph.clusters) || graph.clusters.length === 0) {
    return graph;
  }
  const ang = (((seed * 2654435761) >>> 0) / 4294967296) * Math.PI * 2;
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  return {
    ...graph,
    clusters: graph.clusters.map((c) => ({
      ...c,
      x: Math.round((c.x * ca - c.y * sa) * 1000) / 1000,
      y: Math.round((c.x * sa + c.y * ca) * 1000) / 1000,
    })),
    nodes: graph.nodes.map((n) => ({
      ...n,
      x: Math.round((n.x * ca - n.y * sa) * 10000) / 10000,
      y: Math.round((n.x * sa + n.y * ca) * 10000) / 10000,
    })),
    stats: { ...graph.stats, seed },
  };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normProv(p) {
  return PROV_SET.has(p) ? p : 'human';
}

function yearFrom(val, fallbackYear) {
  if (typeof val === 'number' && Number.isFinite(val) && val > -5000 && val < 10000) {
    return Math.round(val);
  }
  if (typeof val === 'string') {
    const m = /^(-?\d{1,4})/.exec(val.trim());
    if (m) {
      const y = parseInt(m[1], 10);
      if (Number.isFinite(y) && y > -5000 && y < 10000) return y;
    }
  }
  return fallbackYear;
}

function cleanShortTitle(title) {
  const s = String(title || '').trim();
  if (!s) return 'Untitled';
  const base = s.split(/[;:(]/)[0].replace(/,\s*$/, '').trim() || s;
  if (base.length <= 36) return base;
  return base.slice(0, 34).replace(/\s+\S*$/, '') + '…';
}

function clipLabel(s, max = 64) {
  const str = String(s || '').trim();
  if (str.length <= max) return str;
  return str.slice(0, max - 1).replace(/[\s,;:.]+\S*$/, '') + '…';
}

function workYear(w, todayYear) {
  if (w && typeof w.year === 'number' && Number.isFinite(w.year)) return Math.round(w.year);
  return yearFrom(w && w.acquired, todayYear);
}

export function formatSharedWordsWhy(words) {
  const list = Array.isArray(words) ? words.filter(Boolean) : [];
  if (list.length === 0) return 'Both use similar words.';
  if (list.length === 1) return `Both use ${list[0]}.`;
  if (list.length === 2) return `Both use ${list[0]} and ${list[1]}.`;
  return `Both use ${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}.`;
}

/**
 * Compute distinctive cross-work textual relations and per-work keywords.
 * Explains every cross-work edge in one sentence naming the shared distinctive words.
 * Pure, deterministic, fast (< 300 ms for 10 books / 725 chapters).
 */
function computeTextualRelations(works, texts) {
  const W = works.length;
  const T = texts.length;
  const workKeywords = new Map();
  if (W === 0 || T === 0) return { links: [], workKeywords };

  const workIdxById = new Map();
  for (let i = 0; i < W; i++) workIdxById.set(works[i].id, i);

  const chapTf = new Array(T);
  const chapDf = new Map();
  const workTf = Array.from({ length: W }, () => new Map());
  const workSeen = Array.from({ length: W }, () => new Set());
  const workDf = new Map();

  for (let ti = 0; ti < T; ti++) {
    const txt = texts[ti];
    const wi = workIdxById.get(txt.workId);
    const tf = new Map();
    const blocks = txt.blocks || [];
    for (let bi = 0; bi < blocks.length; bi++) {
      const b = blocks[bi];
      const raw = b.lines ? b.lines.map((l) => l.text).join(' ') : (b.text || '');
      if (!raw || BOILERPLATE_RE.test(raw)) continue;
      // Match whole ASCII/Latin words of length >= 5 (strip apostrophe suffixes so contractions don't fragment).
      const cleaned = raw.toLowerCase().replace(/['’][a-z]+/g, ' ');
      const matches = cleaned.match(/[a-z]{5,}/g);
      if (!matches) continue;
      for (let mi = 0; mi < matches.length; mi++) {
        const w = matches[mi];
        if (STOP_WORDS.has(w)) continue;
        tf.set(w, (tf.get(w) || 0) + 1);
      }
    }
    chapTf[ti] = { tf, wi };
    for (const [w, count] of tf) {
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

  // Per-work distinctive keywords (top 8 TF-IDF terms for each work)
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

  // Distinctive words shared across a subset of works (2..60% of works, <= 8% of chapters)
  const maxWorkDf = W <= 2 ? 2 : Math.max(2, Math.floor(W * 0.6));
  const maxChapDf = Math.max(12, Math.floor(T * 0.08));
  const inv = new Map();
  const chapMeta = new Array(T);

  for (let ti = 0; ti < T; ti++) {
    const { tf, wi } = chapTf[ti];
    if (wi === undefined) {
      chapMeta[ti] = { wi: -1 };
      continue;
    }
    const scored = [];
    for (const [w, count] of tf) {
      const wdf = workDf.get(w) || 0;
      const cdf = chapDf.get(w) || 0;
      if (wdf < 2 || wdf > maxWorkDf || cdf > maxChapDf) continue;
      const idf = Math.log(1 + T / cdf) * Math.log(1 + W / wdf);
      const val = (1 + Math.log(count)) * idf;
      scored.push([w, val, idf]);
    }
    scored.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    const cap = Math.min(140, Math.max(40, Math.round(Math.sqrt(tf.size) * 2.8)));
    const top = scored.slice(0, cap);
    let norm2 = 0;
    for (let k = 0; k < top.length; k++) norm2 += top[k][1] * top[k][1];
    const norm = Math.sqrt(norm2) || 1;
    chapMeta[ti] = { wi };
    for (let k = 0; k < top.length; k++) {
      const [w, val, idf] = top[k];
      let list = inv.get(w);
      if (!list) {
        list = [];
        inv.set(w, list);
      }
      list.push([ti, val / norm, idf]);
    }
  }

  const pairAcc = new Map();
  for (const [w, list] of inv) {
    if (list.length > 48) continue;
    for (let i = 0; i < list.length; i++) {
      const [aIdx, aVal, idf] = list[i];
      const aWi = chapMeta[aIdx].wi;
      for (let j = i + 1; j < list.length; j++) {
        const [bIdx, bVal] = list[j];
        const bWi = chapMeta[bIdx].wi;
        if (aWi === bWi) continue;
        const lo = aIdx < bIdx ? aIdx : bIdx;
        const hi = aIdx < bIdx ? bIdx : aIdx;
        const key = lo * T + hi;
        let acc = pairAcc.get(key);
        if (!acc) {
          acc = { lo, hi, dot: 0, idfSum: 0, words: [] };
          pairAcc.set(key, acc);
        }
        const contrib = aVal * bVal;
        acc.dot += contrib;
        acc.idfSum += idf;
        acc.words.push([w, contrib]);
      }
    }
  }

  // Strict, justifiable threshold: at least 3 shared distinctive words and cosine >= 0.055
  const minDot = W === 2 ? 0.045 : 0.055;
  const candidates = [];
  for (const acc of pairAcc.values()) {
    if (acc.words.length < 3) continue;
    if (acc.dot < minDot) continue;
    acc.words.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    candidates.push(acc);
  }
  candidates.sort((a, b) => b.dot - a.dot || a.lo - b.lo || a.hi - b.hi);

  const byWorkPair = new Map();
  const byChap = new Map();
  const links = [];
  for (let i = 0; i < candidates.length; i++) {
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
    const kind = wpCount === 0 ? 'bridges' : 'echoes';
    const weight = wpCount === 0
      ? Math.min(0.95, Math.max(0.55, 0.48 + c.dot * 2.2))
      : Math.min(0.75, Math.max(0.38, 0.32 + c.dot * 2.0));
    const why = formatSharedWordsWhy(shownWords);
    links.push({
      fromId: texts[c.lo].id,
      toId: texts[c.hi].id,
      kind,
      weight: Math.round(weight * 1000) / 1000,
      score: Math.round(c.dot * 10000) / 10000,
      terms: shownWords,
      why,
    });
  }

  return { links, workKeywords };
}

/**
 * Group works into at most `maxBookClusters` groups when an archive has more books than the
 * graph drawing palette supports (<= 36 total clusters).
 * Rule: group by cross-work links first, falling back to shared author, then shared subject;
 * name each multi-work group after its shared author or best-connected book (never invented themes).
 */
function groupLargeWorks(works, texts, textualLinks, maxBookClusters) {
  const W = works.length;
  const workIdxById = new Map();
  for (let i = 0; i < W; i++) workIdxById.set(works[i].id, i);

  const textWorkIdx = new Map();
  for (let i = 0; i < texts.length; i++) {
    const wi = workIdxById.get(texts[i].workId);
    if (wi !== undefined) textWorkIdx.set(texts[i].id, wi);
  }

  // Compute work-level link strengths and per-work connection degree
  const pairWeight = new Map();
  const workDegree = new Float64Array(W);
  for (let i = 0; i < textualLinks.length; i++) {
    const lnk = textualLinks[i];
    const a = textWorkIdx.get(lnk.fromId);
    const b = textWorkIdx.get(lnk.toId);
    if (a === undefined || b === undefined || a === b) continue;
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    const k = lo * W + hi;
    const w = lnk.weight || 0.5;
    pairWeight.set(k, (pairWeight.get(k) || 0) + w);
    workDegree[a] += w;
    workDegree[b] += w;
  }

  // Union-Find with size cap so groups stay legible
  const parent = Array.from({ length: W }, (_, i) => i);
  const compSize = new Int32Array(W).fill(1);
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  let numGroups = W;
  const softCap = Math.max(4, Math.ceil(W / maxBookClusters) + 2);
  const tryUnion = (a, b, cap) => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return false;
    if (compSize[ra] + compSize[rb] > cap) return false;
    if (compSize[ra] < compSize[rb]) {
      parent[ra] = rb;
      compSize[rb] += compSize[ra];
    } else {
      parent[rb] = ra;
      compSize[ra] += compSize[rb];
    }
    numGroups -= 1;
    return true;
  };

  // Pass 1: merge by strongest cross-work vocabulary links
  const linkPairs = [];
  for (const [k, score] of pairWeight) {
    const lo = Math.floor(k / W);
    const hi = k - lo * W;
    linkPairs.push([lo, hi, score]);
  }
  linkPairs.sort((a, b) => b[2] - a[2] || a[0] - b[0] || a[1] - b[1]);
  for (let i = 0; i < linkPairs.length && numGroups > maxBookClusters; i++) {
    tryUnion(linkPairs[i][0], linkPairs[i][1], softCap);
  }

  // Pass 2: fallback to shared author
  if (numGroups > maxBookClusters) {
    const byAuthor = new Map();
    for (let i = 0; i < W; i++) {
      const a = String(works[i].author || '').trim().toLowerCase();
      if (!a || a === 'unknown' || a === 'anonymous') continue;
      if (!byAuthor.has(a)) byAuthor.set(a, []);
      byAuthor.get(a).push(i);
    }
    for (const list of byAuthor.values()) {
      for (let i = 1; i < list.length && numGroups > maxBookClusters; i++) {
        tryUnion(list[0], list[i], softCap);
      }
    }
  }

  // Pass 3: fallback to shared subject
  if (numGroups > maxBookClusters) {
    const bySubject = new Map();
    for (let i = 0; i < W; i++) {
      const subs = Array.isArray(works[i].subjects) ? works[i].subjects : [];
      for (const s of subs) {
        const key = String(s || '').trim().toLowerCase();
        if (!key) continue;
        if (!bySubject.has(key)) bySubject.set(key, []);
        bySubject.get(key).push(i);
      }
    }
    for (const list of bySubject.values()) {
      for (let i = 1; i < list.length && numGroups > maxBookClusters; i++) {
        tryUnion(list[0], list[i], softCap);
      }
    }
  }

  // Pass 4: merge smallest remaining groups until <= maxBookClusters
  let hardCap = softCap;
  while (numGroups > maxBookClusters) {
    const roots = [];
    for (let i = 0; i < W; i++) if (find(i) === i) roots.push(i);
    roots.sort((a, b) => compSize[a] - compSize[b] || a - b);
    let mergedAny = false;
    for (let i = 0; i + 1 < roots.length && numGroups > maxBookClusters; i += 2) {
      if (tryUnion(roots[i], roots[i + 1], hardCap)) mergedAny = true;
    }
    if (!mergedAny) hardCap = Math.ceil(hardCap * 1.5) + 2;
  }

  // Collect final groups deterministically
  const groupMembers = new Map();
  for (let i = 0; i < W; i++) {
    const r = find(i);
    if (!groupMembers.has(r)) groupMembers.set(r, []);
    groupMembers.get(r).push(i);
  }

  const groups = [];
  const usedNames = new Set();
  for (const idxs of groupMembers.values()) {
    // Pick best-connected book as anchor (deterministic tie-break by id)
    idxs.sort((a, b) => workDegree[b] - workDegree[a] || (works[a].id < works[b].id ? -1 : 1));
    const anchor = works[idxs[0]];
    const anchorShort = anchor.short || cleanShortTitle(anchor.title);

    // Name after shared author if every book in the group has the same real author, else best-connected book
    const authors = new Set(
      idxs.map((i) => String(works[i].author || '').trim()).filter((a) => a && a.toLowerCase() !== 'unknown')
    );
    let name = idxs.length === 1
      ? anchorShort
      : (authors.size === 1 ? [...authors][0] : anchorShort);
    if (usedNames.has(name)) {
      name = anchorShort;
      let suffix = 2;
      while (usedNames.has(name)) {
        name = `${anchorShort} (${suffix++})`;
      }
    }
    usedNames.add(name);

    groups.push({
      id: idxs.length === 1 ? `c-${anchor.id}` : `c-grp-${anchor.id}`,
      name,
      anchorWorkId: anchor.id,
      workIds: idxs.map((i) => works[i].id),
    });
  }

  groups.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return groups;
}

/**
 * Deterministic cluster disc-packing and node layout in roughly [-1, 1].
 * Notes pull the passages they touch closer together.
 * When `prevPositions` is supplied, existing clusters and nodes keep their positions so adding
 * a book leaves things where you remember them.
 */
function layoutRealGraph(clusters, nodes, edges, members, degree, seed, prevPositions = null) {
  const N = nodes.length;
  const K = clusters.length;
  if (K === 0) return;

  for (let ci = 0; ci < K; ci++) clusters[ci].size = members[ci].length;

  const prevClusters = prevPositions && prevPositions.clusters ? prevPositions.clusters : null;
  const prevNodes = prevPositions && prevPositions.nodes ? prevPositions.nodes : null;
  let reusedClusterCount = 0;
  if (prevClusters) {
    for (let ci = 0; ci < K; ci++) {
      if (prevClusters.has(clusters[ci].id)) reusedClusterCount++;
    }
  }

  // Compute tie strength to the person's own work(s) so what a work touches orbits closest to the centre.
  const ownTie = new Float64Array(K);
  const primaryOwn = clusters.findIndex((c) => c.ownWork === 1);
  if (primaryOwn >= 0) {
    for (let ei = 0; ei < edges.length; ei++) {
      const e = edges[ei];
      const ca = nodes[e.source].cluster;
      const cb = nodes[e.target].cluster;
      if (ca === cb) continue;
      if (clusters[ca].ownWork && !clusters[cb].ownWork) ownTie[cb] += (e.weight || 0.6) * (e.kind === 'cites' ? 2.2 : 1.4);
      else if (clusters[cb].ownWork && !clusters[ca].ownWork) ownTie[ca] += (e.weight || 0.6) * (e.kind === 'cites' ? 2.2 : 1.4);
    }
  }

  // Lay out the person's own work FIRST (at the exact centre, ordered by recency), then what it is tied to,
  // then folder regions (heart of the archive), then books/others around them.
  const order = Array.from({ length: K }, (_, i) => i).sort((a, b) => {
    const ao = clusters[a].ownWork || 0;
    const bo = clusters[b].ownWork || 0;
    if (ao !== bo) {
      if (ao > 0 && bo > 0) return ao - bo;
      return ao > 0 ? -1 : 1;
    }
    if (primaryOwn >= 0 && ownTie[a] !== ownTie[b]) return ownTie[b] - ownTie[a];
    const af = clusters[a].kind === 'folder' ? (clusters[a].quiet ? 0.5 : 1) : 0;
    const bf = clusters[b].kind === 'folder' ? (clusters[b].quiet ? 0.5 : 1) : 0;
    if (af !== bf) return bf - af;
    return clusters[b].size - clusters[a].size || a - b;
  });

  // Soften radius ratio so a 377-chapter work doesn't dwarf a 2-chapter novel; the person's own work always stands proud.
  const radii = new Float64Array(K);
  if (K === 1) {
    radii[0] = 0.72;
  } else {
    let r2sum = 0;
    for (let ci = 0; ci < K; ci++) {
      const frac = Math.max(1, clusters[ci].size) / Math.max(1, N);
      let r = 0.48 * Math.pow(frac, 0.38) + 0.085;
      if (clusters[ci].ownWork === 1) r = Math.max(r, 0.25);
      else if (clusters[ci].ownWork > 1) r = Math.max(r, 0.19);
      radii[ci] = r;
      r2sum += r * r;
    }
    const normR = Math.sqrt(0.65 / Math.max(1e-6, r2sum));
    for (let ci = 0; ci < K; ci++) radii[ci] *= normR;
  }

  const GOLD = Math.PI * (3 - Math.sqrt(5));
  const placed = [];

  // Re-anchor cleanly around own work whenever:
  // 1) An own-work cluster (`ownWork === 1`) is not yet at `(0,0)` in `prevClusters` (e.g. first manuscript created after viewing a book), or
  // 2) A cluster with a direct own-work tie (such as a newly cited book) still sits farther from `(0,0)` than the average untied cluster.
  const primaryOwnCi = clusters.findIndex((c) => c.ownWork === 1);
  const prevPrimaryOwn = primaryOwnCi >= 0 && prevClusters ? prevClusters.get(clusters[primaryOwnCi].id) : null;
  let ownNeedsCenter = primaryOwnCi >= 0 && (!prevPrimaryOwn || Math.hypot(prevPrimaryOwn.x, prevPrimaryOwn.y) > 0.02);
  if (!ownNeedsCenter && primaryOwnCi >= 0 && prevClusters) {
    let untiedDistSum = 0;
    let untiedCount = 0;
    for (let ci = 0; ci < K; ci++) {
      if (clusters[ci].ownWork || ownTie[ci] > 0) continue;
      const p = prevClusters.get(clusters[ci].id);
      if (p) {
        untiedDistSum += Math.hypot(p.x, p.y);
        untiedCount += 1;
      }
    }
    if (untiedCount > 0) {
      const meanUntied = untiedDistSum / untiedCount;
      for (let ci = 0; ci < K; ci++) {
        if (clusters[ci].ownWork || ownTie[ci] <= 0) continue;
        const p = prevClusters.get(clusters[ci].id);
        if (p && Math.hypot(p.x, p.y) > meanUntied + 0.04) {
          ownNeedsCenter = true;
          break;
        }
      }
    }
  }

  if (reusedClusterCount > 0 && !ownNeedsCenter) {
    // Keep existing cluster centres right where they were; place only new clusters around them.
    for (let ci = 0; ci < K; ci++) {
      const prev = prevClusters.get(clusters[ci].id);
      if (prev) {
        clusters[ci].x = prev.x;
        clusters[ci].y = prev.y;
        clusters[ci].r = prev.r > 0 ? prev.r : Math.max(0.06, Math.min(0.45, radii[ci]));
        placed.push(ci);
      }
    }
    for (let oi = 0; oi < K; oi++) {
      const ci = order[oi];
      if (prevClusters.has(clusters[ci].id)) continue;
      const r = Math.max(0.05, Math.min(0.32, radii[ci] * 0.85));
      const baseAng = (fnv1aHash(clusters[ci].id) / 4294967296) * Math.PI * 2;
      let cx = 0;
      let cy = 0;
      for (let t = 0; t < 24000; t++) {
        const rad = 0.015 * Math.sqrt(t);
        const ang = baseAng + t * GOLD;
        cx = rad * Math.cos(ang);
        cy = rad * Math.sin(ang);
        let fits = true;
        for (let pj = 0; pj < placed.length; pj++) {
          const other = clusters[placed[pj]];
          const dx = cx - other.x;
          const dy = cy - other.y;
          const need = r + other.r + 0.035;
          if (dx * dx + dy * dy < need * need) {
            fits = false;
            break;
          }
        }
        if (fits) break;
      }
      clusters[ci].x = Math.round(cx * 1000) / 1000;
      clusters[ci].y = Math.round(cy * 1000) / 1000;
      clusters[ci].r = Math.round(r * 1000) / 1000;
      placed.push(ci);
    }
  } else {
    if (K === 1) {
      clusters[0].x = 0;
      clusters[0].y = 0;
      clusters[0].r = radii[0];
    } else if (K === 2) {
      const a = order[0];
      const b = order[1];
      const sep = (radii[a] + radii[b]) * 0.62 + 0.06;
      clusters[a].x = -sep * 0.5;
      clusters[a].y = 0;
      clusters[a].r = radii[a];
      clusters[b].x = sep * 0.5;
      clusters[b].y = 0;
      clusters[b].r = radii[b];
    } else {
      for (let oi = 0; oi < K; oi++) {
        const ci = order[oi];
        const r = radii[ci];
        let cx = 0;
        let cy = 0;
        const maxSpiral = K > 80 ? 4000 : 24000;
        for (let t = oi === 0 ? 0 : 1; t < maxSpiral; t++) {
          const rad = 0.014 * Math.sqrt(t);
          const ang = t * GOLD + seed * 1.13;
          cx = rad * Math.cos(ang);
          cy = rad * Math.sin(ang);
          let fits = true;
          for (let pj = 0; pj < placed.length; pj++) {
            const other = clusters[placed[pj]];
            const dx = cx - other.x;
            const dy = cy - other.y;
            const need = r + other.r + 0.045;
            if (dx * dx + dy * dy < need * need) {
              fits = false;
              break;
            }
          }
          if (fits) break;
        }
        clusters[ci].x = cx;
        clusters[ci].y = cy;
        clusters[ci].r = r;
        placed.push(ci);
      }
    }

    // Gently nudge clusters connected by own work, human notes or cross-work bridges closer, keeping separation.
    if (K > 2 && K <= 120) {
      const clusterAffinity = new Float64Array(K * K);
      for (let ei = 0; ei < edges.length; ei++) {
        const e = edges[ei];
        const ca = nodes[e.source].cluster;
        const cb = nodes[e.target].cluster;
        if (ca === cb) continue;
        const touchesOwn = clusters[ca].ownWork || clusters[cb].ownWork;
        const boost = touchesOwn ? 4.2 : e.provenance === 'human' ? 2.5 : e.kind === 'bridges' ? 1.5 : 0.6;
        clusterAffinity[ca * K + cb] += boost;
        clusterAffinity[cb * K + ca] += boost;
      }
      for (let it = 0; it < 30; it++) {
        const alpha = (1 - it / 30) * 0.03;
        for (let a = 0; a < K; a++) {
          for (let b = a + 1; b < K; b++) {
            const dx = clusters[b].x - clusters[a].x;
            const dy = clusters[b].y - clusters[a].y;
            const d = Math.hypot(dx, dy) || 1e-6;
            const min = clusters[a].r + clusters[b].r + 0.045;
            let f = 0;
            if (d < min) {
              f = -(min - d) * 0.45;
            } else {
              const aff = clusterAffinity[a * K + b];
              if (aff > 0) f = Math.min(0.24, aff * 0.025) * alpha * (d - min);
            }
            if (f !== 0) {
              const ux = dx / d;
              const uy = dy / d;
              const aPin = a === primaryOwn ? 0 : (b === primaryOwn ? 1 : 0.5);
              const bPin = b === primaryOwn ? 0 : (a === primaryOwn ? 1 : 0.5);
              clusters[a].x += ux * f * aPin;
              clusters[a].y += uy * f * aPin;
              clusters[b].x -= ux * f * bPin;
              clusters[b].y -= uy * f * bPin;
            }
          }
        }
      }
    }

    // Center (around the person's primary work when one exists, else mean) and normalise into [-0.95, 0.95]
    let cxMean = 0;
    let cyMean = 0;
    if (primaryOwn >= 0) {
      cxMean = clusters[primaryOwn].x;
      cyMean = clusters[primaryOwn].y;
    } else {
      for (let ci = 0; ci < K; ci++) {
        cxMean += clusters[ci].x;
        cyMean += clusters[ci].y;
      }
      cxMean /= K;
      cyMean /= K;
    }
    let extent = 0;
    for (let ci = 0; ci < K; ci++) {
      clusters[ci].x -= cxMean;
      clusters[ci].y -= cyMean;
      const ed = Math.hypot(clusters[ci].x, clusters[ci].y) + clusters[ci].r;
      if (ed > extent) extent = ed;
    }
    if (extent <= 0 || !Number.isFinite(extent)) extent = 1;
    const scale = 0.95 / extent;
    for (let ci = 0; ci < K; ci++) {
      clusters[ci].x = Math.round(clusters[ci].x * scale * 1000) / 1000;
      clusters[ci].y = Math.round(clusters[ci].y * scale * 1000) / 1000;
      clusters[ci].r = Math.round(clusters[ci].r * scale * 1000) / 1000;
    }
  }

  // Weights and initial node positions inside each cluster (phyllotaxis spiral, hubs near centre).
  let maxDeg = 0;
  for (let i = 0; i < N; i++) if (degree[i] > maxDeg) maxDeg = degree[i];
  const denom = Math.log(1 + Math.max(1, maxDeg));
  const pinnedNodes = new Uint8Array(N);

  for (let ci = 0; ci < K; ci++) {
    const cl = clusters[ci];
    const mem = members[ci].slice().sort((a, b) => degree[b] - degree[a] || a - b);
    const M = mem.length;
    const rot = ((fnv1aHash(cl.id) ^ (seed * 2654435761)) >>> 0) / 4294967296 * Math.PI * 2;
    const prevCl = prevClusters && prevClusters.get(cl.id);
    const clMoved = Boolean(
      ownNeedsCenter ||
      (prevCl && (Math.hypot(cl.x - prevCl.x, cl.y - prevCl.y) > 0.005 || Math.abs(cl.r - (prevCl.r || cl.r)) > 0.02))
    );
    for (let k = 0; k < M; k++) {
      const ni = mem[k];
      const nd = nodes[ni];
      nd.degree = degree[ni];
      nd.weight = Math.round((0.12 + 0.88 * (Math.log(1 + degree[ni]) / denom)) * 1000) / 1000;
      const prevNd = prevNodes && prevNodes.get(nd.id);
      if (prevNd && prevNd.clusterId === cl.id && !clMoved) {
        nd.x = prevNd.x;
        nd.y = prevNd.y;
        pinnedNodes[ni] = 1;
      } else if (prevNd && prevNd.clusterId === cl.id && prevCl) {
        // Cluster moved (e.g. re-anchored around own work): preserve local arrangement translated & scaled into the new disc.
        const rScale = prevCl.r > 1e-4 ? cl.r / prevCl.r : 1;
        nd.x = cl.x + (prevNd.x - prevCl.x) * rScale;
        nd.y = cl.y + (prevNd.y - prevCl.y) * rScale;
        const dx = nd.x - cl.x;
        const dy = nd.y - cl.y;
        const d = Math.hypot(dx, dy);
        const lim = cl.r * 0.92;
        if (d > lim && d > 1e-6) {
          nd.x = cl.x + (dx / d) * lim;
          nd.y = cl.y + (dy / d) * lim;
        }
      } else if (k === 0) {
        nd.x = cl.x;
        nd.y = cl.y;
      } else {
        const frac = Math.sqrt((k + 0.5) / M);
        const rr = cl.r * 0.88 * frac;
        const th = rot + k * GOLD;
        nd.x = cl.x + rr * Math.cos(th);
        nd.y = cl.y + rr * Math.sin(th);
      }
    }
  }

  // Notes pull the passages they touch toward each other (pinned nodes stay put).
  const notePullEdges = [];
  for (let ei = 0; ei < edges.length; ei++) {
    const e = edges[ei];
    if (
      e.kind === 'annotates' ||
      e.provenance === 'human' ||
      nodes[e.source].type === 'note' ||
      nodes[e.target].type === 'note'
    ) {
      notePullEdges.push(e);
    }
  }
  if (notePullEdges.length > 0) {
    for (let it = 0; it < 12; it++) {
      const kPull = 0.16 * (1 - it / 14);
      for (let i = 0; i < notePullEdges.length; i++) {
        const e = notePullEdges[i];
        const aPinned = pinnedNodes[e.source] === 1;
        const bPinned = pinnedNodes[e.target] === 1;
        if (aPinned && bPinned) continue;
        const a = nodes[e.source];
        const b = nodes[e.target];
        const same = a.cluster === b.cluster;
        const pull = same ? kPull : kPull * 0.35;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        if (!aPinned) {
          a.x += dx * pull;
          a.y += dy * pull;
        }
        if (!bPinned) {
          b.x -= dx * pull;
          b.y -= dy * pull;
        }
      }
      for (let i = 0; i < N; i++) {
        if (pinnedNodes[i] === 1) continue;
        const nd = nodes[i];
        const cl = clusters[nd.cluster];
        const dx = nd.x - cl.x;
        const dy = nd.y - cl.y;
        const d = Math.hypot(dx, dy);
        const lim = cl.r * 0.96;
        if (d > lim && d > 1e-6) {
          nd.x = cl.x + (dx / d) * lim;
          nd.y = cl.y + (dy / d) * lim;
        }
      }
    }
  }

  for (let i = 0; i < N; i++) {
    nodes[i].x = Math.round(nodes[i].x * 10000) / 10000;
    nodes[i].y = Math.round(nodes[i].y * 10000) / 10000;
  }
}

/**
 * Build the complete real-archive graph in CORPUS.md section 8 shape.
 * @param {object} corpusData - Output of buildCorpusData (or window.ALEXANDRIA)
 * @param {object} [opts] - { seed?: number }
 */
export function buildRealGraph(corpusData, opts = {}) {
  const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  const A = corpusData || {};
  const isAtlas = opts.shape === 'atlas';
  const seed = (opts.seed != null ? opts.seed : 1) | 0;
  const maxClusters = isAtlas
    ? Number.MAX_SAFE_INTEGER
    : (opts.maxClusters != null ? Math.max(4, Math.min(255, opts.maxClusters)) : 36);
  const maxNodes = isAtlas
    ? Math.max(25000, opts.maxNodes != null ? Math.max(200, opts.maxNodes) : 25000)
    : (opts.maxNodes != null ? Math.max(200, opts.maxNodes) : 6000);
  const maxEdges = isAtlas
    ? Math.max(100000, opts.maxEdges != null ? Math.max(500, opts.maxEdges) : 100000)
    : (opts.maxEdges != null ? Math.max(500, opts.maxEdges) : 20000);
  const prevPositions = opts.prevPositions || null;
  const sampledPerWork = Number.isInteger(opts.sampledPerWork) && opts.sampledPerWork > 0 ? opts.sampledPerWork : null;
  const todayYear = yearFrom(A.meta && A.meta.today, new Date().getFullYear());

  const works = Array.isArray(A.works) ? A.works : [];
  const texts = Array.isArray(A.texts) ? A.texts : [];
  const linkedNotes = Array.isArray(A.linkedNotes) ? A.linkedNotes : [];
  const noteLinks = Array.isArray(A.noteLinks) ? A.noteLinks : [];
  const noteTermLinks = Array.isArray(opts.noteTermLinks) ? opts.noteTermLinks : [];
  const noteMentionLinks = Array.isArray(opts.noteMentionLinks) ? opts.noteMentionLinks : [];
  const totalLinkedNotes = Number.isFinite(Number(opts.totalLinkedNotes))
    ? Math.max(linkedNotes.length, Math.trunc(Number(opts.totalLinkedNotes)))
    : linkedNotes.length;
  const manuscripts = Array.isArray(A.manuscripts) ? A.manuscripts : [];
  const manuscriptCitations = Array.isArray(A.manuscriptCitations) ? A.manuscriptCitations : [];
  const annotations = Array.isArray(A.annotations) ? A.annotations : [];
  const memories = Array.isArray(A.memories) ? A.memories : [];
  const summons = Array.isArray(A.summons) ? A.summons : [];
  const discoveries = Array.isArray(A.discoveries) ? A.discoveries : [];
  const motifs = Array.isArray(A.motifs) ? A.motifs : [];

  const workById = new Map();
  for (let i = 0; i < works.length; i++) workById.set(works[i].id, works[i]);

  // Compute cross-work distinctive vocabulary relations and per-work keywords (or reuse precomputed).
  const { links: textualLinks, workKeywords } = opts.precomputedRelations
    ? opts.precomputedRelations
    : computeTextualRelations(works, texts);

  const clusters = [];
  const clusterById = Object.create(null);
  const members = [];

  function ensureCluster(id, name, motif, keywords, workIds = null, extra = null) {
    if (clusterById[id] !== undefined) return clusterById[id];
    const idx = clusters.length;
    const cl = {
      id,
      index: idx,
      name: name || id,
      motif: motif || null,
      size: 0,
      keywords: Array.isArray(keywords) ? keywords.slice(0, 8) : [],
      x: 0,
      y: 0,
      r: 0.2,
    };
    if (Array.isArray(workIds) && workIds.length > 0) cl.workIds = workIds.slice();
    if (extra && typeof extra === 'object') {
      if (extra.kind) cl.kind = extra.kind;
      if (extra.folder !== undefined) cl.folder = extra.folder;
      if (Array.isArray(extra.folders) && extra.folders.length > 0) cl.folders = extra.folders.slice();
      if (extra.ownWork) cl.ownWork = extra.ownWork;
      if (extra.parentName) cl.parentName = extra.parentName;
      if (extra.quiet) cl.quiet = true;
      if (extra.unnamed) cl.unnamed = true;
    }
    clusters.push(cl);
    members.push([]);
    clusterById[id] = idx;
    return idx;
  }

  const nodes = [];
  const edges = [];
  const degree = [];
  const byId = Object.create(null);
  const edgeSeen = Object.create(null);

  function addNode(id, labelStr, type, clusterIdx, year, prov) {
    if (!id) return null;
    if (byId[id] !== undefined) return byId[id];
    const idx = nodes.length;
    const yr = yearFrom(year, todayYear);
    const p = normProv(prov);
    const nd = {
      id,
      index: idx,
      label: String(labelStr || id),
      type: TYPE_SET.has(type) ? type : 'note',
      cluster: clusterIdx,
      weight: 0.5,
      year: yr,
      provenance: p,
      ref: id, // Every real node's id resolves directly via A.get(id)
      degree: 0,
      x: 0,
      y: 0,
    };
    nodes.push(nd);
    degree.push(0);
    members[clusterIdx].push(idx);
    byId[id] = idx;
    return idx;
  }

  const edgeByKey = Object.create(null);

  function addEdge(srcIdx, tgtIdx, kind, weight, prov, conf, why, discoveryId = null, noteEdge = false) {
    if (srcIdx == null || tgtIdx == null || srcIdx === tgtIdx) return;
    if (srcIdx < 0 || tgtIdx < 0 || srcIdx >= nodes.length || tgtIdx >= nodes.length) return;
    const lo = srcIdx < tgtIdx ? srcIdx : tgtIdx;
    const hi = srcIdx < tgtIdx ? tgtIdx : srcIdx;
    const k = KIND_SET.has(kind) ? kind : 'echoes';
    const ek = `${lo}:${hi}:${k}`;
    if (edgeSeen[ek]) {
      if (!noteEdge && edgeByKey[ek]?.noteEdge) delete edgeByKey[ek].noteEdge;
      return;
    }
    edgeSeen[ek] = 1;
    const p = normProv(prov);
    const c = conf != null ? conf : (k === 'inferred' ? 0.65 : 1);
    const edge = {
      source: srcIdx,
      target: tgtIdx,
      kind: k,
      weight: Math.round((weight != null ? weight : 0.6) * 1000) / 1000,
      provenance: p,
      confidence: Math.round(Math.max(0, Math.min(1, c)) * 1000) / 1000,
    };
    if (why) edge.why = String(why);
    if (discoveryId) edge.discovery = String(discoveryId);
    if (noteEdge) edge.noteEdge = true;
    edgeByKey[ek] = edge;
    edges.push(edge);
    degree[srcIdx]++;
    degree[tgtIdx]++;
  }

  const cleanAtlasFolder = (raw) =>
    typeof raw === 'string'
      ? raw.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/+/g, '/')
      : '';

  const landById = isAtlas ? new Map() : null;
  const realNoteLandIds = isAtlas ? new Set() : null;
  const ensureAtlasLand = (id, name, parent, depth) => {
    let rec = landById.get(id);
    if (!rec) {
      rec = { id, name, parent, notes: 0, depth };
      landById.set(id, rec);
    }
    return rec;
  };
  const ensureAtlasFolderTree = (fp) => {
    if (!fp) {
      ensureAtlasLand('.', 'Notes', null, 0);
      return '.';
    }
    const segs = fp.split('/').filter(Boolean);
    let acc = '';
    let parent = null;
    for (let i = 0; i < segs.length; i++) {
      acc = acc ? `${acc}/${segs[i]}` : segs[i];
      ensureAtlasLand(acc, segs[i], parent, i);
      realNoteLandIds.add(acc);
      parent = acc;
    }
    return acc;
  };
  const assignAtlasLand = (nodeIdx, landId, fallbackName = null) => {
    if (!isAtlas || nodeIdx == null) return;
    const nd = nodes[nodeIdx];
    if (!nd || nd.land !== undefined) return;
    const id = landId || '.';
    if (!landById.has(id)) {
      ensureAtlasLand(id, fallbackName || (id === '.' ? 'Notes' : id), null, 0);
    }
    nd.land = id;
    let cur = id;
    while (cur !== null && cur !== undefined) {
      const rec = landById.get(cur);
      if (!rec) break;
      rec.notes += 1;
      cur = rec.parent;
    }
  };

  // Pre-scan real note folder names in atlas mode so special lands ("Books", "Drafts", "Daybook", "Motifs")
  // never collide with a user note folder of the same exact name.
  if (isAtlas) {
    for (let i = 0; i < linkedNotes.length; i++) {
      const fp = cleanAtlasFolder(linkedNotes[i] && linkedNotes[i].folder);
      if (fp) {
        const top = fp.split('/')[0];
        if (top) realNoteLandIds.add(top);
      }
    }
  }
  const atlasBooksLandId = isAtlas ? (realNoteLandIds.has('Books') ? '::books' : 'Books') : null;
  const atlasDraftsLandId = isAtlas ? (realNoteLandIds.has('Drafts') ? '::drafts' : 'Drafts') : null;
  const atlasDaybookLandId = isAtlas ? (realNoteLandIds.has('Daybook') ? '::daybook' : 'Daybook') : null;
  const atlasMotifsLandId = isAtlas ? (realNoteLandIds.has('Motifs') ? '::motifs' : 'Motifs') : null;

  // 1. Real motifs (if any exist in the archive)
  const hasMotifs = motifs.length > 0;
  if (hasMotifs) {
    for (const m of motifs) {
      const ci = isAtlas
        ? ensureCluster('c-atlas-motifs', 'Motifs', null, [])
        : ensureCluster('c-' + m.id, m.name, m.id, []);
      const mi = addNode(m.id, m.name, 'motif', ci, m.since || todayYear, 'human');
      if (isAtlas) assignAtlasLand(mi, atlasMotifsLandId, 'Motifs');
    }
  }
  function clusterForMotifs(ms) {
    if (!isAtlas && hasMotifs && Array.isArray(ms)) {
      for (let i = 0; i < ms.length; i++) {
        const k = 'c-' + ms[i];
        if (clusterById[k] !== undefined) return clusterById[k];
      }
    }
    return null;
  }

  // 1b. Linked notes folder regions (pure `kind: 'folder'` clusters, NEVER mixed with books).
  // In classic mode, adaptively splits uneven trees down into 7–12 comparable regions.
  // In atlas mode, preserves the true folder tree with no folding and no 12-cluster cap.
  const folderSlug = (f) => {
    const raw = String(f || '').trim();
    if (!raw) return 'notes';
    const clean = raw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (clean && !/[^\x00-\x7F]/.test(raw)) return clean;
    let h = 2166136261;
    for (let i = 0; i < raw.length; i++) {
      h ^= raw.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const tag = 'f-' + (h >>> 0).toString(36);
    return clean ? `${clean}-${tag}` : tag;
  };

  const noteRegionMap = new Map(); // note.id -> { ci, path, quiet }
  const folderClusterList = []; // [{ ci, folders, notes, path, quiet }]
  let foldedFoldersCount = 0;
  let folderClusterCount = 0;

  if (linkedNotes.length > 0 && isAtlas) {
    const byTop = new Map(); // topKey ('' for root, or top segment) -> { name, folders: Set, notes: [] }
    for (let i = 0; i < linkedNotes.length; i++) {
      const n = linkedNotes[i];
      if (!n || !n.id) continue;
      const fp = cleanAtlasFolder(n.folder);
      const top = fp ? fp.split('/')[0] : '';
      let rec = byTop.get(top);
      if (!rec) {
        rec = { top, name: top || 'Notes', folders: new Set(), notes: [] };
        byTop.set(top, rec);
      }
      rec.folders.add(fp);
      rec.notes.push(n);
    }
    const sortedTops = [...byTop.values()].sort((a, b) => (a.top < b.top ? -1 : a.top > b.top ? 1 : 0));
    const usedFolderIds = new Set();
    const makeFolderCid = (label) => {
      const base = 'c-folder-' + folderSlug(label);
      let cid = base;
      let k = 2;
      while (usedFolderIds.has(cid) || clusterById[cid] !== undefined) {
        cid = `${base}-${k++}`;
      }
      usedFolderIds.add(cid);
      return cid;
    };
    for (const grp of sortedTops) {
      const cid = makeFolderCid(grp.top || 'notes');
      const folders = [...grp.folders].sort();
      const ci = ensureCluster(cid, grp.name, null, [], null, {
        kind: 'folder',
        folder: grp.top,
        folders,
      });
      folderClusterList.push({ ci, folders, notes: grp.notes, path: grp.top, quiet: false });
      for (let i = 0; i < grp.notes.length; i++) {
        noteRegionMap.set(grp.notes[i].id, { ci, path: grp.top, quiet: false });
      }
    }
    folderClusterCount = folderClusterList.length;
  } else if (linkedNotes.length > 0) {
    const maxFolderCap = opts.maxFolderClusters != null
      ? Math.max(1, Math.min(maxClusters, opts.maxFolderClusters))
      : Math.min(12, Math.max(7, Math.floor(maxClusters / 3)));
    const partitioned = partitionFolderRegions(linkedNotes, {
      minRegions: Math.min(7, maxFolderCap),
      maxRegions: maxFolderCap,
      prevRegions: prevPositions && Array.isArray(prevPositions.regions) ? prevPositions.regions : null,
    });
    foldedFoldersCount = partitioned.foldedCount;
    const usedFolderIds = new Set();
    const makeFolderCid = (label) => {
      const base = 'c-folder-' + folderSlug(label);
      let cid = base;
      let k = 2;
      while (usedFolderIds.has(cid) || clusterById[cid] !== undefined) {
        cid = `${base}-${k++}`;
      }
      usedFolderIds.add(cid);
      return cid;
    };
    for (const reg of partitioned.regions) {
      const cid = makeFolderCid(reg.path || reg.name || 'notes');
      const ci = ensureCluster(cid, reg.name || 'Notes', null, [], null, {
        kind: 'folder',
        folder: reg.path,
        folders: reg.folders,
        ...(reg.parentName ? { parentName: reg.parentName } : {}),
        ...(reg.quiet ? { quiet: true } : {}),
        ...(reg.unnamed ? { unnamed: true } : {}),
      });
      folderClusterList.push({ ci, folders: reg.folders, notes: reg.notes, path: reg.path, quiet: reg.quiet });
      for (let i = 0; i < reg.notes.length; i++) {
        noteRegionMap.set(reg.notes[i].id, { ci, path: reg.path, quiet: reg.quiet });
      }
    }
    folderClusterCount = folderClusterList.length;
  }

  // 2. Works & their passages (pure book clusters, NEVER mixed with folder clusters).
  // In a scaled archive (> 12 books or > 60 notes), only books with a tie (read, marked, noted, cited,
  // linked, or discovered) stand directly on the graph; unopened books form quiet ground, counted once.
  const textWorkById = new Map();
  const chCountByWork = new Map();
  for (const t of texts) {
    textWorkById.set(t.id, t.workId);
    chCountByWork.set(t.workId, (chCountByWork.get(t.workId) || 0) + 1);
  }
  const tiedWorkIds = new Set();
  const markWorkForRef = (ref) => {
    if (typeof ref !== 'string' || !ref) return;
    if (workById.has(ref)) { tiedWorkIds.add(ref); return; }
    const tid = ref.includes(':') ? ref.split(':')[0] : ref;
    const wid = textWorkById.get(tid);
    if (wid) tiedWorkIds.add(wid);
  };
  for (const w of works) {
    if (w.opened || (typeof w.progress === 'number' && w.progress > 0) || /^(reading|rereading|finished)$/i.test(String(w.status || ''))) {
      tiedWorkIds.add(w.id);
    }
  }
  for (const a of annotations) {
    if (a.workId) tiedWorkIds.add(a.workId);
    markWorkForRef(a.textId);
    markWorkForRef(a.target);
    for (const l of a.links || []) markWorkForRef(l);
  }
  for (const s of summons) {
    markWorkForRef(s.anchor && s.anchor.ref);
    for (const cr of (s.residue && s.residue.crossrefs) || []) {
      markWorkForRef(cr.from);
      markWorkForRef(cr.to);
    }
  }
  for (const d of discoveries) {
    if (d.status === 'dismissed') continue;
    for (const dn of d.nodes || []) markWorkForRef(dn.ref);
  }
  for (const h of memories) {
    for (const l of h.links || []) markWorkForRef(l);
  }
  for (const c of manuscriptCitations) {
    if (c && c.workId) tiedWorkIds.add(c.workId);
  }
  for (const l of noteTermLinks) {
    if (l && l.targetId) markWorkForRef(l.targetId);
  }
  for (const l of noteMentionLinks) {
    if (l && l.targetId) markWorkForRef(l.targetId);
  }

  // "Ground" is only for what would crowd the map: beyond 40 books, or beyond 12 books once a substantial
  // body of notes (> 60) or manuscripts is present. A new user with 10 unopened books, or 30 books and 1 note,
  // sees every book on the map by name. In atlas mode all books sit together in one "Books" land, so none go to ground.
  const scaleBooks =
    !isAtlas &&
    !hasMotifs &&
    (works.length > 40 || (works.length > 12 && (linkedNotes.length > 60 || manuscripts.length > 0)));
  let activeWorks = scaleBooks ? works.filter((w) => tiedWorkIds.has(w.id)) : works;
  // On a huge freshly-imported library (> 40 books, nothing opened/tied/written yet), keep a front shelf of 12
  // books active so the map is never blank, while placing the rest into quiet ground.
  if (scaleBooks && activeWorks.length === 0 && linkedNotes.length === 0 && manuscripts.length === 0) {
    activeWorks = works.slice(0, 12);
  }
  const activeWorkIdSet = new Set(activeWorks.map((w) => w.id));
  const unopenedWorks = scaleBooks ? works.filter((w) => !activeWorkIdSet.has(w.id)) : [];
  const activeTexts = scaleBooks ? texts.filter((t) => activeWorkIdSet.has(t.workId)) : texts;
  let unopenedChapters = 0;
  for (const w of unopenedWorks) unopenedChapters += chCountByWork.get(w.id) || 0;
  const ground = {
    unopenedBooks: unopenedWorks.length,
    unopenedChapters,
    books: unopenedWorks.map((w) => ({
      id: w.id,
      title: w.short || cleanShortTitle(w.title),
      year: workYear(w, todayYear),
      chapters: chCountByWork.get(w.id) || 0,
    })),
  };

  const ownWorkClusterSlots = Math.min(manuscripts.length, 6) + (manuscripts.length > 6 ? 1 : 0);
  const specialSlots =
    folderClusterCount +
    ownWorkClusterSlots +
    (memories.length > 0 ? 1 : 0) +
    (annotations.some((a) => !a.workId) ? 1 : 0);
  const maxBookClusters = Math.max(1, Math.min(scaleBooks ? 12 : 30, maxClusters - specialSlots));
  const workCluster = Object.create(null);
  let groupedBooksCount = 0;
  let bookClusterCount = 0;

  if (isAtlas && activeWorks.length > 0) {
    const bookKws = [];
    for (const w of activeWorks) {
      for (const kw of workKeywords.get(w.id) || []) {
        if (!bookKws.includes(kw) && bookKws.length < 8) bookKws.push(kw);
      }
    }
    const booksCi = ensureCluster('c-atlas-books', 'Books', null, bookKws, activeWorks.map((w) => w.id));
    for (const w of activeWorks) workCluster[w.id] = booksCi;
  } else if (!hasMotifs && activeWorks.length > maxBookClusters) {
    const groups = groupLargeWorks(activeWorks, activeTexts, textualLinks, maxBookClusters);
    groupedBooksCount = activeWorks.length;
    bookClusterCount = groups.length;
    for (const grp of groups) {
      const kwSet = [];
      for (const wid of grp.workIds) {
        for (const kw of workKeywords.get(wid) || []) {
          if (!kwSet.includes(kw) && kwSet.length < 8) kwSet.push(kw);
        }
      }
      const ci = ensureCluster(grp.id, grp.name, null, kwSet, grp.workIds);
      for (const wid of grp.workIds) {
        workCluster[wid] = ci;
      }
    }
  }

  for (const w of activeWorks) {
    const shortName = w.short || cleanShortTitle(w.title);
    const kws = (workKeywords.get(w.id) && workKeywords.get(w.id).length)
      ? workKeywords.get(w.id)
      : (Array.isArray(w.subjects) ? w.subjects.slice(0, 8) : []);
    let ci = workCluster[w.id] !== undefined ? workCluster[w.id] : clusterForMotifs(w.motifs);
    if (ci === null) ci = ensureCluster('c-' + w.id, shortName, null, kws, [w.id]);
    workCluster[w.id] = ci;
    const yr = workYear(w, todayYear);
    const wi = addNode(w.id, shortName, 'work', ci, yr, 'book');
    if (isAtlas) assignAtlasLand(wi, atlasBooksLandId, 'Books');
    for (const p of w.passages || []) {
      const pi = addNode(p.id, `${shortName} · ${p.loc || 'p. ' + p.n}`, 'passage', ci, yr, 'book');
      if (isAtlas) assignAtlasLand(pi, atlasBooksLandId, 'Books');
      addEdge(wi, pi, 'contains', 0.85, 'book', 1, `Passage in ${shortName}`);
    }
  }

  // Collect blocks/footnotes referenced by annotations, summons, or discoveries.
  // Keep annotation-only block refs separate so very large annotation counts can collapse onto
  // their chapter node without blowing past `maxNodes`.
  const nonAnnotationBlocks = new Set();
  const addNonAnnRef = (ref) => {
    if (typeof ref === 'string' && ref.includes(':')) nonAnnotationBlocks.add(ref);
  };
  const allReferencedBlocks = new Set();
  const addRef = (ref) => {
    if (typeof ref === 'string' && ref.includes(':')) allReferencedBlocks.add(ref);
  };
  for (const a of annotations) {
    if (a.target) addRef(a.target);
    for (const l of a.links || []) addRef(l);
  }
  for (const h of memories) {
    for (const l of h.links || []) { addRef(l); addNonAnnRef(l); }
  }
  for (const s of summons) {
    if (s.anchor && s.anchor.ref) { addRef(s.anchor.ref); addNonAnnRef(s.anchor.ref); }
    if (s.residue && Array.isArray(s.residue.crossrefs)) {
      for (const c of s.residue.crossrefs) {
        if (c.from) { addRef(c.from); addNonAnnRef(c.from); }
        if (c.to) { addRef(c.to); addNonAnnRef(c.to); }
      }
    }
  }
  for (const d of discoveries) {
    if (d.status === 'dismissed') continue;
    for (const dn of d.nodes || []) if (dn.ref) { addRef(dn.ref); addNonAnnRef(dn.ref); }
  }

  // Match manuscript characters to linked notes of the same person ONLY when certain:
  // either an explicit c.noteId / c.note reference, or a strict 1-to-1 normalized name match
  // (1 character with that name across all manuscripts <-> 1 linked note with that name).
  // Anything ambiguous (two manuscripts with a same-named character, or two notes matching one character)
  // stays separate so no tie moves to the wrong person.
  const normPersonName = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const linkedNoteById = new Map();
  const linkedNotesByName = new Map();
  const addNoteName = (key, note) => {
    if (!key) return;
    let list = linkedNotesByName.get(key);
    if (!list) { list = []; linkedNotesByName.set(key, list); }
    if (!list.includes(note)) list.push(note);
  };
  for (let i = 0; i < linkedNotes.length; i++) {
    const n = linkedNotes[i];
    if (!n || !n.id) continue;
    linkedNoteById.set(n.id, n);
    if (n.title) addNoteName(normPersonName(n.title), n);
    if (n.relPath) {
      const base = String(n.relPath).split('/').pop().replace(/\.md$/i, '');
      if (base) addNoteName(normPersonName(base), n);
    }
  }
  const charCountByName = new Map();
  for (const ms of manuscripts) {
    for (const c of ms.characters || []) {
      if (!c || !c.id) continue;
      const key = normPersonName(c.name);
      if (key) charCountByName.set(key, (charCountByName.get(key) || 0) + 1);
    }
  }
  const charToNote = new Map();
  const characterMatchedNoteIds = new Set();
  const pickCertainNoteForChar = (c) => {
    const explicit = c.noteId || c.note;
    if (explicit && linkedNoteById.has(explicit)) return linkedNoteById.get(explicit);
    const key = normPersonName(c.name);
    if (!key) return null;
    if (charCountByName.get(key) !== 1) return null;
    const cands = linkedNotesByName.get(key);
    if (!cands || cands.length !== 1) return null;
    return cands[0];
  };
  for (const ms of manuscripts) {
    for (const c of ms.characters || []) {
      if (!c || !c.id) continue;
      const match = pickCertainNoteForChar(c);
      if (match) {
        charToNote.set(c.id, match);
        characterMatchedNoteIds.add(match.id);
      }
    }
  }

  // In atlas mode, draft chapters (like book chapters) only stand on the graph when something is tied to them.
  const msChapterIds = new Set();
  for (const ms of manuscripts) {
    for (const ch of ms.chapters || []) {
      if (ch && ch.id) msChapterIds.add(ch.id);
    }
  }
  const userTiedDraftChapterIds = new Set();
  const markDraftCh = (ref) => {
    if (typeof ref !== 'string' || !ref) return;
    if (msChapterIds.has(ref)) { userTiedDraftChapterIds.add(ref); return; }
    const colon = ref.lastIndexOf(':');
    if (colon > 0) {
      const base = ref.slice(0, colon);
      if (msChapterIds.has(base)) userTiedDraftChapterIds.add(base);
    }
  };
  if (isAtlas && msChapterIds.size > 0) {
    for (const a of annotations) {
      markDraftCh(a.textId);
      markDraftCh(a.target);
      for (const l of a.links || []) markDraftCh(l);
    }
    for (const h of memories) {
      for (const l of h.links || []) markDraftCh(l);
    }
    for (const s of summons) {
      markDraftCh(s.anchor && s.anchor.ref);
      for (const c of (s.residue && s.residue.crossrefs) || []) {
        markDraftCh(c.from);
        markDraftCh(c.to);
      }
    }
    for (const d of discoveries) {
      if (d.status === 'dismissed') continue;
      for (const dn of d.nodes || []) markDraftCh(dn.ref);
    }
    for (const l of noteLinks) {
      if (l) { markDraftCh(l.srcId); markDraftCh(l.targetId); }
    }
    for (const l of noteTermLinks) {
      if (l) markDraftCh(l.targetId);
    }
    for (const c of manuscriptCitations) {
      if (c && c.chapterId) markDraftCh(c.chapterId);
    }
  }

  let baseFixedCount = activeWorks.length + memories.length + summons.length + discoveries.filter((d) => d.status !== 'dismissed').length;
  for (const ms of manuscripts) {
    const unmatchedChars = (ms.characters || []).filter((c) => c && !charToNote.has(c.id)).length;
    const chCount = isAtlas
      ? (ms.chapters || []).filter((ch) => ch && userTiedDraftChapterIds.has(ch.id)).length
      : (ms.chapters ? ms.chapters.length : 0);
    baseFixedCount += 1 + chCount + unmatchedChars;
  }

  // Collapse annotation-only block nodes onto their chapters when materializing every block
  // would push the graph over `maxNodes`.
  const collapseAnnotationBlocks =
    baseFixedCount + annotations.length + allReferencedBlocks.size + Math.min(activeTexts.length, activeWorks.length) > maxNodes;
  const activeBlockRefs = collapseAnnotationBlocks ? nonAnnotationBlocks : allReferencedBlocks;
  const referencedBlocks = Object.create(null);
  const referencedBlocksByText = new Map();
  for (const refId of activeBlockRefs) {
    referencedBlocks[refId] = 1;
    const colon = refId.lastIndexOf(':');
    if (colon > 0) {
      const tid = refId.slice(0, colon);
      let set = referencedBlocksByText.get(tid);
      if (!set) {
        set = new Set();
        referencedBlocksByText.set(tid, set);
      }
      set.add(refId);
    }
  }

  // If thousands of book annotations alone would still exceed `maxNodes`, keep written notes
  // and cross-references first (newest first) and thin bare highlights/marks last.
  const remainingAfterBase = Math.max(0, maxNodes - baseFixedCount - activeBlockRefs.size);
  const minChaptersReserved = activeTexts.length > 0
    ? Math.min(activeTexts.length, Math.max(Math.min(activeWorks.length, remainingAfterBase), Math.floor(remainingAfterBase * 0.35)))
    : 0;
  const minLinkedNotesReserved = linkedNotes.length > 0
    ? Math.min(linkedNotes.length, Math.max(folderClusterCount * 2, Math.floor(remainingAfterBase * 0.25)))
    : 0;
  const maxAnnotationsAllowed = Math.max(0, remainingAfterBase - minChaptersReserved - minLinkedNotesReserved);
  let keptAnnotations = annotations;
  let omittedAnnotations = 0;
  let omittedWrittenNotes = 0;
  if (annotations.length > remainingAfterBase || (annotations.length > maxAnnotationsAllowed && annotations.length + activeTexts.length + linkedNotes.length > remainingAfterBase)) {
    const annBudget = Math.min(annotations.length, Math.max(maxAnnotationsAllowed, remainingAfterBase - Math.min(activeTexts.length, minChaptersReserved) - Math.min(linkedNotes.length, minLinkedNotesReserved)));
    if (annotations.length > annBudget) {
      const annPriority = (a) => {
        const hasNote = typeof a.note === 'string' && a.note.trim().length > 0;
        const isRelational = a.kind === 'crossref' || a.kind === 'objection' || a.kind === 'question' || (Array.isArray(a.links) && a.links.length > 0);
        return (hasNote ? 4 : 0) + (isRelational ? 2 : 0) + (a.quote ? 1 : 0);
      };
      const rankedAnn = annotations.slice().sort((a, b) =>
        annPriority(b) - annPriority(a) ||
        String(b.date || '').localeCompare(String(a.date || '')) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
      );
      keptAnnotations = rankedAnn.slice(0, annBudget);
      omittedAnnotations = annotations.length - keptAnnotations.length;
      for (let i = annBudget; i < rankedAnn.length; i++) {
        if (typeof rankedAnn[i].note === 'string' && rankedAnn[i].note.trim().length > 0) {
          omittedWrittenNotes += 1;
        }
      }
    }
  }

  // Determine which chapters of borrowed books carry marks or links of the person's own (or active agent findings).
  // A borrowed book stays one thing until the person goes near or opens it; only chapters with marks or links of theirs stand out.
  const textById = new Map();
  for (const t of texts) textById.set(t.id, t);
  const userTiedTextIds = new Set();
  const annCountByText = new Map();
  for (const a of keptAnnotations) {
    const tid = a.textId || (a.target ? (a.target.includes(':') ? a.target.split(':')[0] : (textById.has(a.target) ? a.target : null)) : null);
    if (tid) {
      userTiedTextIds.add(tid);
      annCountByText.set(tid, (annCountByText.get(tid) || 0) + 1);
    }
    for (const l of a.links || []) {
      if (typeof l === 'string' && l) {
        const ltid = l.includes(':') ? l.slice(0, l.lastIndexOf(':')) : l;
        userTiedTextIds.add(ltid);
      }
    }
  }
  for (const h of memories) {
    for (const l of h.links || []) {
      if (typeof l === 'string' && l) userTiedTextIds.add(l.includes(':') ? l.slice(0, l.lastIndexOf(':')) : l);
    }
  }
  for (const s of summons) {
    const r = s.anchor && s.anchor.ref;
    if (r) userTiedTextIds.add(r.includes(':') ? r.split(':')[0] : r);
    if (s.residue && Array.isArray(s.residue.crossrefs)) {
      for (const c of s.residue.crossrefs) {
        if (c.from) userTiedTextIds.add(c.from.includes(':') ? c.from.split(':')[0] : c.from);
        if (c.to) userTiedTextIds.add(c.to.includes(':') ? c.to.split(':')[0] : c.to);
      }
    }
  }
  for (const d of discoveries) {
    if (d.status === 'dismissed') continue;
    for (const dn of d.nodes || []) {
      if (dn.ref) userTiedTextIds.add(dn.ref.includes(':') ? dn.ref.split(':')[0] : dn.ref);
    }
  }
  for (const l of noteLinks) {
    if (l && l.targetId && textById.has(l.targetId)) userTiedTextIds.add(l.targetId);
    if (l && l.srcId && textById.has(l.srcId)) userTiedTextIds.add(l.srcId);
  }
  for (const l of noteTermLinks) {
    if (l && l.targetId && textById.has(l.targetId)) userTiedTextIds.add(l.targetId);
  }
  for (const l of noteMentionLinks) {
    if (l && l.targetId && textById.has(l.targetId)) userTiedTextIds.add(l.targetId);
  }
  for (const c of manuscriptCitations) {
    if (c && c.textId && textById.has(c.textId)) userTiedTextIds.add(c.textId);
  }
  const priorityTextIds = new Set(userTiedTextIds);
  for (const lnk of textualLinks) {
    priorityTextIds.add(lnk.fromId);
    priorityTextIds.add(lnk.toId);
  }

  const fixedNonChapterCount = baseFixedCount + keptAnnotations.length + activeBlockRefs.size;

  // Compute link degree for linked notes (explicit [[links]] + rare-term ties) so thinning keeps
  // most-linked first, then most-recent, with a per-folder floor so no folder disappears.
  const noteDegree = new Map();
  const bumpNoteDeg = (id) => {
    if (!id) return;
    noteDegree.set(id, (noteDegree.get(id) || 0) + 1);
  };
  for (let i = 0; i < noteLinks.length; i++) {
    const l = noteLinks[i];
    if (!l || !l.srcId || !l.targetId || l.srcId === l.targetId) continue;
    bumpNoteDeg(l.srcId);
    bumpNoteDeg(l.targetId);
  }
  for (let i = 0; i < noteTermLinks.length; i++) {
    const l = noteTermLinks[i];
    if (l && l.noteId) bumpNoteDeg(l.noteId);
    if (l && l.targetId && l.targetId.startsWith('t-')) priorityTextIds.add(l.targetId);
  }
  for (let i = 0; i < noteMentionLinks.length; i++) {
    const l = noteMentionLinks[i];
    if (l && l.noteId) bumpNoteDeg(l.noteId);
    if (l && l.targetId && l.targetId.startsWith('note:')) bumpNoteDeg(l.targetId);
    if (l && l.targetId && l.targetId.startsWith('t-')) priorityTextIds.add(l.targetId);
  }

  const noteRecency = (n) => {
    if (typeof n.mtimeMs === 'number' && Number.isFinite(n.mtimeMs) && n.mtimeMs > 0) return n.mtimeMs;
    if (typeof n.updated === 'string' && n.updated) {
      const t = Date.parse(n.updated);
      if (Number.isFinite(t)) return t;
    }
    return 0;
  };
  const compareLinkedNotes = (a, b) =>
    (noteDegree.get(b.id) || 0) - (noteDegree.get(a.id) || 0) ||
    noteRecency(b) - noteRecency(a) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

  const flexibleBudget = Math.max(0, maxNodes - fixedNonChapterCount);
  let noteBudget = linkedNotes.length;
  let chapterBudget = activeTexts.length;
  if (isAtlas) {
    // Atlas imposes no note cap below 20,000 notes; all notes up to 20,000 stay intact.
    const atlasNoteLimit = Math.max(20000, flexibleBudget);
    noteBudget = Math.min(linkedNotes.length, atlasNoteLimit);
    chapterBudget = Math.min(activeTexts.length, Math.max(userTiedTextIds.size, flexibleBudget - noteBudget));
  } else if (linkedNotes.length + activeTexts.length > flexibleBudget) {
    if (linkedNotes.length > 0 && activeTexts.length > 0) {
      // Share node budget fairly between linked notes and book chapters, keeping both well represented
      const desiredNotes = Math.min(linkedNotes.length, Math.max(folderClusterCount * 2, Math.floor(flexibleBudget * 0.52)));
      noteBudget = Math.min(linkedNotes.length, desiredNotes);
      chapterBudget = Math.max(0, flexibleBudget - noteBudget);
      if (chapterBudget > activeTexts.length) {
        noteBudget = Math.min(linkedNotes.length, flexibleBudget - activeTexts.length);
        chapterBudget = activeTexts.length;
      }
    } else if (linkedNotes.length > 0) {
      noteBudget = Math.min(linkedNotes.length, flexibleBudget);
      chapterBudget = 0;
    } else {
      noteBudget = 0;
      chapterBudget = Math.min(activeTexts.length, flexibleBudget);
    }
  }

  let keptLinkedNotes = linkedNotes;
  if (linkedNotes.length > noteBudget) {
    const keptSet = new Set();
    const keptList = [];
    // Phase 0: always keep notes matched to manuscript characters so merged person points are never dropped
    if (characterMatchedNoteIds.size > 0) {
      for (const nid of characterMatchedNoteIds) {
        const n = linkedNoteById.get(nid);
        if (n && !keptSet.has(n.id) && keptList.length < noteBudget) {
          keptSet.add(n.id);
          keptList.push(n);
        }
      }
    }
    // Phase 1: keep at least the most-linked/recent notes in EVERY folder cluster so no folder disappears
    const minPerFolder = folderClusterList.length > 0
      ? Math.max(1, Math.min(6, Math.floor(noteBudget / folderClusterList.length)))
      : 0;
    for (const fc of folderClusterList) {
      const sorted = fc.notes.slice().sort(compareLinkedNotes);
      for (let i = 0; i < sorted.length && i < minPerFolder && keptList.length < noteBudget; i++) {
        if (!keptSet.has(sorted[i].id)) {
          keptSet.add(sorted[i].id);
          keptList.push(sorted[i]);
        }
      }
    }
    // Phase 2: fill remaining note slots globally by most-linked first, then most-recent
    if (keptList.length < noteBudget) {
      const allSorted = linkedNotes.slice().sort(compareLinkedNotes);
      for (let i = 0; i < allSorted.length && keptList.length < noteBudget; i++) {
        if (!keptSet.has(allSorted[i].id)) {
          keptSet.add(allSorted[i].id);
          keptList.push(allSorted[i]);
        }
      }
    }
    keptLinkedNotes = keptList;
  }
  const omittedNotes = Math.max(0, totalLinkedNotes - keptLinkedNotes.length);

  // Record full chapter lists for active works so standing at one book can unfold all its chapters.
  // When multiple chapters in a work share the same title (e.g. a polyphonic novel named after recurring speakers),
  // prefix each repeated chapter with its chapter number (matching manuscript chapters) so Graph labels stay distinct.
  const chapterTitleCounts = new Map();
  const chapterPosById = new Map();
  const workPosSeen = new Map();
  const cleanChapterTitle = (t, shortName) => {
    const rawChTitle = (t.title && t.title.trim()) || '';
    return rawChTitle && shortName && rawChTitle.startsWith(`${shortName} — `)
      ? rawChTitle.slice(shortName.length + 3).trim()
      : rawChTitle;
  };
  for (const t of activeTexts) {
    const w = workById.get(t.workId);
    const shortName = w ? (w.short || cleanShortTitle(w.title)) : cleanShortTitle(t.short || t.title);
    const pos = t.n || (workPosSeen.get(t.workId) || 0) + 1;
    workPosSeen.set(t.workId, Math.max(workPosSeen.get(t.workId) || 0, pos));
    chapterPosById.set(t.id, pos);
    const cleaned = cleanChapterTitle(t, shortName);
    if (cleaned) {
      const k = `${t.workId}\0${cleaned.toLowerCase()}`;
      chapterTitleCounts.set(k, (chapterTitleCounts.get(k) || 0) + 1);
    }
  }
  const chapterDisplayTitle = (t, shortName) => {
    const cleaned = cleanChapterTitle(t, shortName);
    if (!cleaned) return t.short || t.id;
    const count = chapterTitleCounts.get(`${t.workId}\0${cleaned.toLowerCase()}`) || 0;
    if (count > 1) return `${chapterPosById.get(t.id) || 1} · ${cleaned}`;
    return cleaned;
  };

  const workChapters = Object.create(null);
  for (const t of activeTexts) {
    const w = workById.get(t.workId);
    const shortName = w ? (w.short || cleanShortTitle(w.title)) : cleanShortTitle(t.short || t.title);
    if (!workChapters[t.workId]) workChapters[t.workId] = [];
    workChapters[t.workId].push({
      id: t.id,
      n: chapterPosById.get(t.id) || workChapters[t.workId].length + 1,
      label: chapterDisplayTitle(t, shortName),
      tied: priorityTextIds.has(t.id) || annCountByText.has(t.id),
    });
  }

  // When the person has their own writing, a borrowed book stays one thing until opened; only chapters with marks or links stand out.
  // In atlas mode, books ALWAYS keep chapters inside "Books" only when something is tied to them.
  // Without own writing (or during group drill-down) in classic mode, chapters populate up to chapterBudget as before.
  const hasOwnWriting = linkedNotes.length > 0 || manuscripts.length > 0;
  const collapseBorrowedChapters = isAtlas || (hasOwnWriting && !opts.expandChapters);
  const keptTextIds = new Set();
  if (collapseBorrowedChapters) {
    const tiedTexts = activeTexts.filter((t) => userTiedTextIds.has(t.id));
    tiedTexts.sort((a, b) => (annCountByText.get(b.id) || 0) - (annCountByText.get(a.id) || 0) || (a.id < b.id ? -1 : 1));
    for (const t of tiedTexts) {
      if (keptTextIds.size >= chapterBudget) break;
      keptTextIds.add(t.id);
    }
  } else if (activeTexts.length <= chapterBudget) {
    for (const t of activeTexts) keptTextIds.add(t.id);
  } else {
    const rankedTexts = activeTexts.slice().sort(
      (a, b) =>
        (priorityTextIds.has(b.id) ? 1 : 0) - (priorityTextIds.has(a.id) ? 1 : 0) ||
        (annCountByText.get(b.id) || 0) - (annCountByText.get(a.id) || 0) ||
        (a.id < b.id ? -1 : 1),
    );
    for (const t of rankedTexts) {
      if (keptTextIds.size >= chapterBudget) break;
      keptTextIds.add(t.id);
    }
  }
  const omittedChapters = Math.max(0, activeTexts.length - keptTextIds.size);

  // 3. Chapters (texts) + marked/referenced blocks & footnotes + sequential chapter edges
  const textsByWork = new Map();
  for (const t of activeTexts) {
    if (keptTextIds && !keptTextIds.has(t.id)) continue;
    const w = workById.get(t.workId);
    const shortName = w ? (w.short || cleanShortTitle(w.title)) : cleanShortTitle(t.short || t.title);
    const ci = workCluster[t.workId] !== undefined
      ? workCluster[t.workId]
      : ensureCluster('c-' + t.workId, shortName, null, [], [t.workId]);
    const yr = workYear(w, todayYear);
    const chTitle = chapterDisplayTitle(t, shortName);
    const tLabel = `${shortName} · ${chTitle}`;
    const ti = addNode(t.id, tLabel, 'passage', ci, yr, 'book');
    if (isAtlas) assignAtlasLand(ti, atlasBooksLandId, 'Books');
    if (byId[t.workId] !== undefined) {
      addEdge(byId[t.workId], ti, 'contains', 0.9, 'book', 1, `Chapter of ${shortName}`);
    }
    if (!textsByWork.has(t.workId)) textsByWork.set(t.workId, []);
    textsByWork.get(t.workId).push({ idx: ti, text: t, shortName, chTitle });

    for (const b of t.blocks || []) {
      if (referencedBlocks[b.id]) {
        const bi = addNode(b.id, `${tLabel} · ¶${b.n}`, 'passage', ci, yr, 'book');
        if (isAtlas) assignAtlasLand(bi, atlasBooksLandId, 'Books');
        addEdge(ti, bi, 'contains', 0.75, 'book', 1, `Marked passage in ${tLabel}`);
      }
    }
    for (const fn of t.footnotes || []) {
      if (referencedBlocks[fn.id]) {
        const fi = addNode(fn.id, `${tLabel} · note ${fn.mark}`, 'passage', ci, yr, 'book');
        if (isAtlas) assignAtlasLand(fi, atlasBooksLandId, 'Books');
        addEdge(ti, fi, 'contains', 0.65, 'book', 1, `Footnote in ${tLabel}`);
      }
    }
    // When texts are lean (blocks: []), still create marked block nodes for active referenced block ids of this chapter
    if ((!t.blocks || t.blocks.length === 0) && referencedBlocksByText.has(t.id)) {
      const prefix = `${t.id}:`;
      for (const refId of referencedBlocksByText.get(t.id)) {
        if (byId[refId] !== undefined) continue;
        const suffix = refId.slice(prefix.length);
        const bi = addNode(refId, `${tLabel} · ${suffix.startsWith('fn') ? 'note ' + suffix.slice(2) : '¶' + suffix}`, 'passage', ci, yr, 'book');
        if (isAtlas) assignAtlasLand(bi, atlasBooksLandId, 'Books');
        addEdge(ti, bi, 'contains', 0.75, 'book', 1, `Marked passage in ${tLabel}`);
      }
    }
  }

  // Sequential chapter-to-chapter edges within each work
  for (const list of textsByWork.values()) {
    for (let i = 0; i + 1 < list.length; i++) {
      const a = list[i];
      const b = list[i + 1];
      addEdge(
        a.idx,
        b.idx,
        'echoes',
        0.45,
        'book',
        1,
        `Sequential chapters in ${a.shortName}: ${a.chTitle || a.text.short || a.text.title} → ${b.chTitle || b.text.short || b.text.title}`
      );
    }
  }

  const keptLinkedNoteIds = new Set(keptLinkedNotes.map((n) => n && n.id).filter(Boolean));
  const subCountByCluster = new Map(); // ci -> Map(subName -> { name, path, count })
  const addLinkedNoteNode = (n) => {
    if (!n || !n.id) return null;
    if (byId[n.id] !== undefined) return byId[n.id];
    const reg = noteRegionMap.get(n.id);
    const nci = reg
      ? reg.ci
      : ensureCluster('c-folder-notes', 'Notes', null, [], null, { kind: 'folder', folder: '', folders: [''] });
    const fullFolder = isAtlas
      ? cleanAtlasFolder(n.folder)
      : (typeof n.folder === 'string' ? n.folder.trim().replace(/^\/+|\/+$/g, '') : '');
    const subName = subFolderNameFor(fullFolder, reg ? reg.path : '', Boolean(reg && reg.quiet));
    const nLabel = clipLabel(n.title || n.relPath || n.id, 72);
    const nYear = yearFrom(n.updated || n.created, todayYear);
    const ni = addNode(n.id, nLabel, 'note', nci, nYear, 'human');
    if (ni !== null) {
      if (isAtlas) {
        const landId = ensureAtlasFolderTree(fullFolder);
        assignAtlasLand(ni, landId, landId === '.' ? 'Notes' : undefined);
      }
      if (fullFolder) {
        nodes[ni].folder = fullFolder;
        if (subName) {
          nodes[ni].subName = subName;
          let sm = subCountByCluster.get(nci);
          if (!sm) { sm = new Map(); subCountByCluster.set(nci, sm); }
          let rec = sm.get(subName);
          if (!rec) { rec = { name: subName, path: fullFolder, count: 0 }; sm.set(subName, rec); }
          rec.count += 1;
        }
      }
    }
    return ni;
  };

  // 4. Manuscripts, chapters, and characters — the person's own work stands at the centre, ordered by recency.
  // Use active Studio state, exact file mtimes (`lastEditedMs`), and parsed dates so same-day edits sort faithfully.
  // Cap individual own-work clusters at 6 (older works beyond 6 share one bounded cluster so cluster count stays bounded).
  const MAX_INDIVIDUAL_OWN_WORK_CLUSTERS = 6;
  const msRecency = (ms) => {
    let best = Number(ms.lastEditedMs) || Date.parse(ms.started || '') || 0;
    for (const ch of ms.chapters || []) {
      const t = Number(ch.lastEditedMs) || Date.parse(ch.lastEdited || '') || 0;
      if (t > best) best = t;
    }
    return best;
  };
  const sortedManuscripts = manuscripts
    .slice()
    .sort((a, b) => (b.lastActive ? 1 : 0) - (a.lastActive ? 1 : 0) || msRecency(b) - msRecency(a) || (a.id < b.id ? -1 : 1));
  const olderOwnIds = sortedManuscripts.slice(MAX_INDIVIDUAL_OWN_WORK_CLUSTERS).map((m) => m.id);
  const atlasDraftsCi = isAtlas && sortedManuscripts.length > 0
    ? ensureCluster('c-atlas-drafts', 'Drafts', null, sortedManuscripts.map((m) => m.title).slice(0, 8), sortedManuscripts.map((m) => m.id), { kind: 'work', ownWork: 1 })
    : null;
  for (let msRank = 0; msRank < sortedManuscripts.length; msRank++) {
    const ms = sortedManuscripts[msRank];
    let ci = isAtlas ? atlasDraftsCi : clusterForMotifs(ms.motifs);
    if (ci === null) {
      if (msRank < MAX_INDIVIDUAL_OWN_WORK_CLUSTERS) {
        const cid = msRank === 0 ? 'c-manuscripts' : `c-ms-${folderSlug(ms.id || ms.title)}`;
        const msName = cleanShortTitle(ms.title) || 'Manuscripts';
        ci = ensureCluster(cid, msName, null, [ms.title].slice(0, 8), [ms.id], { kind: 'work', ownWork: msRank + 1 });
      } else {
        ci = ensureCluster('c-ms-older', 'Earlier drafts', null, [], olderOwnIds, { kind: 'work', ownWork: MAX_INDIVIDUAL_OWN_WORK_CLUSTERS + 1 });
      }
    }
    const msYr = yearFrom(ms.started, todayYear);
    const mi = addNode(ms.id, ms.title, 'work', ci, msYr, 'human');
    if (isAtlas) assignAtlasLand(mi, atlasDraftsLandId, 'Drafts');
    let prevChIdx = null;
    let prevChTitle = null;
    for (const ch of ms.chapters || []) {
      if (isAtlas && !userTiedDraftChapterIds.has(ch.id)) {
        prevChIdx = null;
        prevChTitle = null;
        continue;
      }
      const chYr = yearFrom(ch.lastEdited || ms.started, todayYear);
      const chi = addNode(ch.id, `${ms.title} · ${ch.n} · ${ch.title}`, 'scene', ci, chYr, 'human');
      if (isAtlas) assignAtlasLand(chi, atlasDraftsLandId, 'Drafts');
      addEdge(mi, chi, 'contains', 0.9, 'human', 1, `Chapter of ${ms.title}`);
      if (prevChIdx !== null) {
        addEdge(prevChIdx, chi, 'echoes', 0.45, 'human', 1, `Follows ${prevChTitle} in ${ms.title}`);
      }
      prevChIdx = chi;
      prevChTitle = ch.title;
    }
    for (const c of ms.characters || []) {
      const matched = c && c.id ? charToNote.get(c.id) : null;
      let chri;
      if (matched && keptLinkedNoteIds.has(matched.id)) {
        chri = addLinkedNoteNode(matched);
        if (chri !== null) {
          byId[c.id] = chri;
          // Preserve open character provenance so agent-facing graph views can restore the character
          // cleanly as if the note did not exist whenever the note is closed to agents.
          if (!nodes[chri].character) {
            nodes[chri].character = {
              id: c.id,
              name: String(c.name || c.id),
              cluster: ci,
              ...(isAtlas ? { land: atlasDraftsLandId } : {}),
              year: msYr,
              msId: ms.id,
            };
          }
        }
      } else {
        chri = addNode(c.id, c.name, 'character', ci, msYr, 'human');
        if (isAtlas) assignAtlasLand(chri, atlasDraftsLandId, 'Drafts');
      }
      if (chri !== null) addEdge(mi, chri, 'contains', 0.75, 'human', 1, `Character in ${ms.title}`);
    }
  }
  for (const cite of manuscriptCitations) {
    const srcIdx = byId[cite.chapterId] !== undefined ? byId[cite.chapterId] : byId[cite.msId];
    const tgtIdx = byId[cite.workId];
    if (srcIdx !== undefined && tgtIdx !== undefined) {
      addEdge(srcIdx, tgtIdx, 'cites', 0.88, 'human', 1, `Cited in ${nodes[srcIdx].label}`);
    }
  }

  // 5. Your days (one cluster, called as in Notes; "Your notes" is the group of the marks below)
  for (const h of memories) {
    let ci = clusterForMotifs(h.motifs);
    if (ci === null) {
      const memKws = memories.slice(-8).map((m) => m.title).filter(Boolean);
      ci = ensureCluster('c-memory', 'Daybook', null, memKws);
    }
    const hi = addNode(h.id, h.title || h.id, 'memory', ci, yearFrom(h.date, todayYear), 'human');
    if (isAtlas) assignAtlasLand(hi, atlasDaybookLandId, 'Daybook');
  }

  // 6. Annotations (your marks & notes) — live in the cluster of the passage/work they touch
  for (const a of keptAnnotations) {
    const tgt = byId[a.target] !== undefined
      ? byId[a.target]
      : (a.textId && byId[a.textId] !== undefined
        ? byId[a.textId]
        : (a.workId && byId[a.workId] !== undefined ? byId[a.workId] : null));
    let ci = clusterForMotifs(a.motifs);
    if (ci === null && isAtlas && tgt !== null) ci = nodes[tgt].cluster;
    if (ci === null && a.workId && workCluster[a.workId] !== undefined) ci = workCluster[a.workId];
    if (ci === null) ci = ensureCluster('c-notes', 'Your notes', null, []);
    const lbl = a.note
      ? clipLabel(a.note, 64)
      : (a.quote ? `“${clipLabel(a.quote, 52)}”` : a.id);
    const ai = addNode(a.id, lbl, 'note', ci, yearFrom(a.date, todayYear), 'human');
    if (isAtlas) {
      const annLand = (tgt !== null && nodes[tgt].land)
        ? nodes[tgt].land
        : (a.workId ? atlasBooksLandId : '.');
      assignAtlasLand(ai, annLand, annLand === atlasBooksLandId ? 'Books' : 'Notes');
    }
    if (tgt !== null) {
      const viaNote = typeof a.target === 'string' && a.target.startsWith('note:');
      addEdge(ai, tgt, 'annotates', 0.85, 'human', 1, `Your ${a.kind || 'note'} on ${nodes[tgt].label}`, null, viaNote);
    }
  }

  // 7. Conversations. One that is about nothing in the archive has no place on the map.
  for (const s of summons) {
    const agProv = normProv(s.agent);
    const anchorRef = s.anchor && s.anchor.ref;
    const anchorIdx = anchorRef && byId[anchorRef] !== undefined ? byId[anchorRef] : null;
    if (anchorIdx !== null) {
      const sLabel = clipLabel((s.residue && s.residue.gloss) || s.prompt || s.id, 64);
      const si = addNode(s.id, sLabel, 'note', nodes[anchorIdx].cluster, yearFrom(s.date, todayYear), agProv);
      if (isAtlas) assignAtlasLand(si, nodes[anchorIdx].land);
      addEdge(si, anchorIdx, 'inferred', 0.8, agProv, 0.85, `Summon anchored on ${nodes[anchorIdx].label}`, null, String(anchorRef).startsWith('note:'));
    }
    if (s.residue && Array.isArray(s.residue.crossrefs)) {
      for (const cr of s.residue.crossrefs) {
        if (cr.from && cr.to && byId[cr.from] !== undefined && byId[cr.to] !== undefined) {
          const fromIdx = byId[cr.from];
          const toIdx = byId[cr.to];
          const kind = nodes[fromIdx].cluster !== nodes[toIdx].cluster ? 'bridges' : 'inferred';
          const viaNote = String(cr.from).startsWith('note:') || String(cr.to).startsWith('note:');
          addEdge(fromIdx, toIdx, kind, 0.65, agProv, 0.75, cr.label || 'Cross-reference from summon', null, viaNote);
        }
      }
    }
  }

  // 8. Discoveries (dismissed discoveries do not draw links; every discovery edge carries edge.discovery)
  for (const d of discoveries) {
    if (d.status === 'dismissed') continue;
    const agProv = normProv(d.agent);
    let ci = clusterForMotifs(d.motifs);
    let anchorNode = null;
    if (ci === null) {
      const firstNode = (d.nodes || []).find((dn) => dn.ref && byId[dn.ref] !== undefined);
      if (!firstNode) continue; // what it is about has gone
      anchorNode = nodes[byId[firstNode.ref]];
      ci = anchorNode.cluster;
    }
    const di = addNode(d.id, d.title || d.id, 'discovery', ci, yearFrom(d.date, todayYear), agProv);
    if (isAtlas) assignAtlasLand(di, (anchorNode && anchorNode.land) || '.');
    for (const dn of d.nodes || []) {
      if (dn.ref && byId[dn.ref] !== undefined) {
        addEdge(
          di,
          byId[dn.ref],
          'inferred',
          0.7,
          agProv,
          d.strength != null ? d.strength : 0.7,
          dn.role || d.thesis || 'Discovery link',
          d.id,
          String(dn.ref).startsWith('note:')
        );
      }
    }
    const dNodes = (d.nodes || [])
      .map((dn) => (dn.ref && byId[dn.ref] !== undefined ? { idx: byId[dn.ref], viaNote: String(dn.ref).startsWith('note:') } : null))
      .filter((x) => x !== null);
    for (let i = 0; i + 1 < dNodes.length; i++) {
      const crossCluster = nodes[dNodes[i].idx].cluster !== nodes[dNodes[i + 1].idx].cluster;
      addEdge(
        dNodes[i].idx,
        dNodes[i + 1].idx,
        crossCluster ? 'bridges' : 'echoes',
        0.65,
        agProv,
        d.strength != null ? d.strength : 0.7,
        d.thesis || d.title || 'Discovery link',
        d.id,
        dNodes[i].viaNote || dNodes[i + 1].viaNote
      );
    }
  }

  // 9. Explicit human cross-links from annotations and memories
  function humanLinkKind(srcIdx, tgtIdx) {
    if (nodes[srcIdx].cluster !== nodes[tgtIdx].cluster) return 'bridges';
    const nt = nodes[tgtIdx].type;
    if (nt === 'memory') return 'recalls';
    if (nt === 'scene' || (nt === 'work' && nodes[tgtIdx].provenance === 'human')) return 'drafts';
    if (nt === 'work' || nt === 'passage') return 'cites';
    return 'echoes';
  }
  for (const a of keptAnnotations) {
    const src = byId[a.id];
    if (src === undefined) continue;
    for (const lid of a.links || []) {
      let tgt = byId[lid];
      if (tgt === undefined && typeof lid === 'string' && lid.includes(':')) {
        const chId = lid.slice(0, lid.lastIndexOf(':'));
        tgt = byId[chId];
        if (tgt === undefined) {
          const tObj = textById.get(chId);
          if (tObj && byId[tObj.workId] !== undefined) tgt = byId[tObj.workId];
        }
      }
      if (tgt !== undefined && tgt !== src) {
        addEdge(src, tgt, humanLinkKind(src, tgt), 0.75, 'human', 1, `Linked in your note ${a.id}`, null, typeof lid === 'string' && lid.startsWith('note:'));
      }
    }
    for (const mid of a.motifs || []) {
      if (byId[mid] !== undefined) addEdge(src, byId[mid], 'echoes', 0.5, 'human', 1, 'Shared motif');
    }
  }
  for (const h of memories) {
    const src = byId[h.id];
    if (src === undefined) continue;
    for (const lid of h.links || []) {
      if (byId[lid] !== undefined) {
        const tgt = byId[lid];
        addEdge(src, tgt, humanLinkKind(src, tgt), 0.75, 'human', 1, `Linked from memory entry ${h.title || h.id}`, null, typeof lid === 'string' && lid.startsWith('note:'));
      }
    }
    for (const mid of h.motifs || []) {
      if (byId[mid] !== undefined) addEdge(src, byId[mid], 'echoes', 0.5, 'human', 1, 'Shared motif');
    }
  }

  // 11. Computed cross-work textual relations (distinctive shared vocabulary; roll collapsed chapters up to their work node)
  const resolveEnd = (id) => {
    if (byId[id] !== undefined) return byId[id];
    const wid = textWorkById.get(id);
    return wid && byId[wid] !== undefined ? byId[wid] : undefined;
  };
  for (let i = 0; i < textualLinks.length; i++) {
    const lnk = textualLinks[i];
    const aIdx = resolveEnd(lnk.fromId);
    const bIdx = resolveEnd(lnk.toId);
    if (aIdx === undefined || bIdx === undefined || aIdx === bIdx) continue;
    addEdge(aIdx, bIdx, lnk.kind, lnk.weight, 'book', 1, lnk.why);
  }

  // 12. Linked notes (`memory/notes/**`, ids `note:<relPath>`) in pure `kind: 'folder'` regions
  // Preserve full subfolder paths so zoomed-in views open each region into its real folders.
  for (let i = 0; i < keptLinkedNotes.length; i++) {
    addLinkedNoteNode(keptLinkedNotes[i]);
  }
  for (const [ci, sm] of subCountByCluster) {
    clusters[ci].subfolders = [...sm.values()].sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1));
  }

  // Explicit `[[link]]` / markdown links between kept linked notes (`kind: 'links'`)
  for (let i = 0; i < noteLinks.length; i++) {
    const l = noteLinks[i];
    if (!l || !l.srcId || !l.targetId || l.srcId === l.targetId) continue;
    const srcIdx = byId[l.srcId];
    const tgtIdx = byId[l.targetId];
    if (srcIdx === undefined || tgtIdx === undefined) continue;
    const tgtLabel = nodes[tgtIdx].label || l.targetId;
    addEdge(srcIdx, tgtIdx, 'links', 0.85, 'human', 1, `Links to ${tgtLabel}`, null, true);
  }

  // Unlinked prose mentions of notes, books, and chapters (`kind: 'mentions'`, `provenance: 'human'`, `noteEdge: true`)
  for (let i = 0; i < noteMentionLinks.length; i++) {
    const l = noteMentionLinks[i];
    if (!l || !l.noteId || !l.targetId || l.noteId === l.targetId) continue;
    const srcIdx = byId[l.noteId];
    const tgtIdx = resolveEnd(l.targetId);
    if (srcIdx === undefined || tgtIdx === undefined || srcIdx === tgtIdx) continue;
    addEdge(srcIdx, tgtIdx, 'mentions', 0.65, 'human', 1, l.why || '', null, true);
  }

  // Shared distinctive rare-term ties between linked notes and books or manuscript drafts (roll collapsed chapters up to their book)
  for (let i = 0; i < noteTermLinks.length; i++) {
    const l = noteTermLinks[i];
    if (!l || !l.noteId || !l.targetId) continue;
    const srcIdx = byId[l.noteId];
    const tgtIdx = resolveEnd(l.targetId);
    if (srcIdx === undefined || tgtIdx === undefined || srcIdx === tgtIdx) continue;
    addEdge(srcIdx, tgtIdx, 'echoes', l.weight || 0.65, 'human', 1, l.why || 'Both use similar words.', null, true);
  }

  // Cap total edges when large (keep human, wikilink, discovery, and cross-work links first; thin sequential/contains last)
  if (edges.length > maxEdges) {
    const priorityScore = (e) => {
      if (e.provenance === 'human' || e.kind === 'annotates' || e.kind === 'links' || e.discovery) return 4;
      if (e.kind === 'bridges' || e.kind === 'inferred' || e.kind === 'cites' || e.kind === 'recalls' || e.kind === 'drafts') return 3;
      if (e.kind === 'echoes' && (!e.why || !e.why.startsWith('Sequential chapters'))) return 2;
      if (e.kind === 'contains') return 1;
      return 0;
    };
    edges.sort((a, b) => priorityScore(b) - priorityScore(a) || b.weight - a.weight);
    edges.length = maxEdges;
    degree.fill(0);
    for (let i = 0; i < edges.length; i++) {
      degree[edges[i].source]++;
      degree[edges[i].target]++;
    }
  }

  // Layout clusters and nodes (notes pull touched passages together; existing positions stay put)
  layoutRealGraph(clusters, nodes, edges, members, degree, seed, prevPositions);

  // Stats (strictly finite, no NaN/Infinity even when N === 0 or E === 0)
  const N = nodes.length;
  const E = edges.length;
  const K = clusters.length;

  const byType = {};
  const byKind = {};
  const byProv = {};
  for (const x of GRAPH_TYPES) byType[x] = 0;
  for (const x of GRAPH_EDGE_KINDS) byKind[x] = 0;
  for (const x of GRAPH_PROVENANCES) byProv[x] = 0;

  let yMin = N > 0 ? Infinity : todayYear;
  let yMax = N > 0 ? -Infinity : todayYear;
  let maxDeg = 0;
  for (let i = 0; i < N; i++) {
    const nd = nodes[i];
    byType[nd.type] = (byType[nd.type] || 0) + 1;
    byProv[nd.provenance] = (byProv[nd.provenance] || 0) + 1;
    if (nd.year < yMin) yMin = nd.year;
    if (nd.year > yMax) yMax = nd.year;
    if (degree[i] > maxDeg) maxDeg = degree[i];
  }
  if (!Number.isFinite(yMin)) yMin = todayYear;
  if (!Number.isFinite(yMax)) yMax = todayYear;

  let inter = 0;
  for (let i = 0; i < E; i++) {
    const ed = edges[i];
    byKind[ed.kind] = (byKind[ed.kind] || 0) + 1;
    if (nodes[ed.source].cluster !== nodes[ed.target].cluster) inter++;
  }

  const sortedDeg = degree.slice().sort((a, b) => a - b);
  let isolated = 0;
  for (let i = 0; i < N && sortedDeg[i] === 0; i++) isolated++;

  let largestCluster = 0;
  let smallestCluster = K > 0 ? clusters[0].size : 0;
  for (let ci = 0; ci < K; ci++) {
    if (clusters[ci].size > largestCluster) largestCluster = clusters[ci].size;
    if (clusters[ci].size < smallestCluster) smallestCluster = clusters[ci].size;
  }

  const nowMs = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  const stats = {
    nodes: N,
    edges: E,
    real: N,
    synthetic: 0,
    clusters: K,
    edgesPerNode: N > 0 ? Math.round((E / N) * 100) / 100 : 0,
    avgDegree: N > 0 ? Math.round(((2 * E) / N) * 100) / 100 : 0,
    medianDegree: N > 0 ? sortedDeg[N >> 1] : 0,
    p90Degree: N > 0 ? sortedDeg[Math.min(N - 1, Math.floor(N * 0.9))] : 0,
    p99Degree: N > 0 ? sortedDeg[Math.min(N - 1, Math.floor(N * 0.99))] : 0,
    maxDegree: maxDeg,
    isolated,
    interClusterRatio: E > 0 ? Math.round((inter / E) * 1000) / 1000 : 0,
    largestCluster,
    smallestCluster,
    yearRange: [yMin, yMax],
    byType,
    byKind,
    byProvenance: byProv,
    seed,
    ms: Math.round((nowMs - t0) * 10) / 10,
  };

  let rule = null;
  const linkBasis = sampledPerWork
    ? `shared links (sampled up to ${sampledPerWork} chapters per book), author, and subject`
    : 'shared links, author, and subject';
  const ruleParts = [];
  if (foldedFoldersCount > 0) {
    ruleParts.push(`note folders folded into ${folderClusterCount} groups`);
  }
  if (groupedBooksCount > 0) {
    ruleParts.push(`${groupedBooksCount} books grouped into ${bookClusterCount} groups by ${linkBasis}, named after each group's shared author or best-connected book`);
  }
  if (omittedChapters > 0 && omittedNotes > 0) {
    ruleParts.push(`${omittedChapters} unannotated chapters and ${omittedNotes} lower-link older notes thinned to stay under ${maxNodes.toLocaleString()} nodes`);
  } else if (omittedChapters > 0) {
    ruleParts.push(
      sampledPerWork && groupedBooksCount === 0
        ? `${omittedChapters} unannotated chapters thinned to keep the graph under ${maxNodes.toLocaleString()} nodes (links sampled up to ${sampledPerWork} chapters per book); all notes, drafts, memories, and discoveries are kept`
        : `${omittedChapters} unannotated chapters thinned to stay under ${maxNodes.toLocaleString()} nodes`
    );
  } else if (omittedNotes > 0) {
    ruleParts.push(`${omittedNotes} lower-link older notes thinned to stay under ${maxNodes.toLocaleString()} nodes (every folder keeps its most-linked notes)`);
  }
  if (omittedAnnotations > 0) {
    const label = omittedWrittenNotes > 0 ? 'lower-priority annotations' : 'lower-priority highlights/marks';
    ruleParts.push(`${omittedAnnotations} ${label} thinned to stay under ${maxNodes.toLocaleString()} nodes`);
  }
  if (ruleParts.length > 0) {
    const joined = ruleParts.join('; ');
    rule = joined.charAt(0).toUpperCase() + joined.slice(1) + '.';
  }

  const lands = isAtlas
    ? [...landById.values()]
        .filter((l) => l.notes > 0)
        .sort((a, b) => a.depth - b.depth || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .map(({ id, name, parent, notes }) => ({ id, name, parent, notes }))
    : null;

  return {
    nodes,
    edges,
    clusters,
    ...(isAtlas ? { lands } : {}),
    types: GRAPH_TYPES.slice(),
    edgeKinds: GRAPH_EDGE_KINDS.slice(),
    provenances: GRAPH_PROVENANCES.slice(),
    ground,
    workChapters,
    rule,
    left: {
      chapters: omittedChapters,
      notes: omittedNotes,
      unopenedBooks: ground.unopenedBooks,
      ...(omittedAnnotations > 0 ? { annotations: omittedAnnotations } : {}),
    },
    stats,
  };
}

/**
 * Convert a graph object into flat typed arrays matching CORPUS.md section 8.
 * Safe for empty graphs (N === 0, E === 0).
 */
export function graphToTyped(g) {
  const nodes = (g && g.nodes) || [];
  const edges = (g && g.edges) || [];
  const clusters = (g && g.clusters) || [];
  const types = (g && g.types ? g.types : GRAPH_TYPES).slice();
  const edgeKinds = (g && g.edgeKinds ? g.edgeKinds : GRAPH_EDGE_KINDS).slice();
  const provenances = (g && g.provenances ? g.provenances : GRAPH_PROVENANCES).slice();
  const N = nodes.length;
  const E = edges.length;

  const t = {
    nodeCount: N,
    edgeCount: E,
    clusterCount: clusters.length,
    types,
    edgeKinds,
    provenances,
    edges: new Uint32Array(E * 2),
    edgeKind: new Uint8Array(E),
    edgeProvenance: new Uint8Array(E),
    edgeWeight: new Float32Array(E),
    edgeConfidence: new Float32Array(E),
    nodeType: new Uint8Array(N),
    nodeCluster: new Uint8Array(N),
    nodeProvenance: new Uint8Array(N),
    nodeWeight: new Float32Array(N),
    nodeYear: new Uint16Array(N),
    nodeDegree: new Uint16Array(N),
    positions: new Float32Array(N * 2),
    adjOffsets: new Uint32Array(N + 1),
    adjNeighbors: new Uint32Array(E * 2),
    adjEdges: new Uint32Array(E * 2),
  };

  const ti = Object.create(null);
  const ki = Object.create(null);
  const pi = Object.create(null);
  types.forEach((x, j) => { ti[x] = j; });
  edgeKinds.forEach((x, j) => { ki[x] = j; });
  provenances.forEach((x, j) => { pi[x] = j; });

  for (let i = 0; i < N; i++) {
    const n = nodes[i];
    t.nodeType[i] = ti[n.type] || 0;
    t.nodeCluster[i] = n.cluster || 0;
    t.nodeProvenance[i] = pi[n.provenance] || 0;
    t.nodeWeight[i] = Number.isFinite(n.weight) ? n.weight : 0.5;
    // Clamp BC (negative) years to 0 in Uint16Array so they never wrap past 2026 in time scrubbers.
    t.nodeYear[i] = Number.isFinite(n.year) && n.year > 0 ? Math.min(65535, Math.round(n.year)) : 0;
    t.positions[2 * i] = Number.isFinite(n.x) ? n.x : 0;
    t.positions[2 * i + 1] = Number.isFinite(n.y) ? n.y : 0;
  }

  for (let i = 0; i < E; i++) {
    const e = edges[i];
    t.edges[2 * i] = e.source;
    t.edges[2 * i + 1] = e.target;
    t.edgeKind[i] = ki[e.kind] || 0;
    t.edgeProvenance[i] = pi[e.provenance] || 0;
    t.edgeWeight[i] = Number.isFinite(e.weight) ? e.weight : 0.5;
    t.edgeConfidence[i] = Number.isFinite(e.confidence) ? e.confidence : 1;
    t.nodeDegree[e.source]++;
    t.nodeDegree[e.target]++;
  }

  for (let i = 0; i < N; i++) {
    t.adjOffsets[i + 1] = t.adjOffsets[i] + t.nodeDegree[i];
  }

  const fill = new Uint32Array(N);
  for (let i = 0; i < E; i++) {
    const e = edges[i];
    const a = t.adjOffsets[e.source] + fill[e.source]++;
    const b = t.adjOffsets[e.target] + fill[e.target]++;
    t.adjNeighbors[a] = e.target;
    t.adjEdges[a] = i;
    t.adjNeighbors[b] = e.source;
    t.adjEdges[b] = i;
  }

  return t;
}

function serializeJsonLiteral(rawJson) {
  return JSON.stringify(rawJson)
    .replace(/<\//g, '<\\/')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Emit browser-side ALEXANDRIA.makeGraph and ALEXANDRIA.graphToTyped backed by the
 * server-computed real graph (instant in the browser and in Web Workers, deterministic per seed).
 */
export function buildClientGraphSource(corpusData, opts = {}) {
  const lazy = Boolean(opts && opts.lazy);
  let graphExpr = 'null';
  if (!lazy) {
    const rawJson = typeof opts?.precomputedJson === 'string'
      ? opts.precomputedJson
      : JSON.stringify(opts && opts.precomputed ? opts.precomputed : buildRealGraph(corpusData, { seed: 1 }));
    graphExpr = `JSON.parse(${serializeJsonLiteral(rawJson)})`;
  }
  const todayYr = yearFrom(corpusData && corpusData.meta && corpusData.meta.today, new Date().getFullYear());
  return `
  // ---------------------------------------------------------------------------------------------
  // Real-archive graph builder: makeGraph(opts), loadGraph(opts), loadLinks(ref), and graphToTyped(g).
  // Built strictly from real archive items. Deterministic and empty-archive safe.
  // ---------------------------------------------------------------------------------------------
  var GRAPH_TYPES = ${JSON.stringify(GRAPH_TYPES)};
  var GRAPH_EDGE_KINDS = ${JSON.stringify(GRAPH_EDGE_KINDS)};
  var GRAPH_PROVENANCES = ${JSON.stringify(GRAPH_PROVENANCES)};
  var PRECOMPUTED_GRAPH = ${graphExpr};
  var GRAPH_INFLIGHT = Object.create(null);

  function emptyGraph(seed) {
    var byType = {}, byKind = {}, byProv = {};
    GRAPH_TYPES.forEach(function (x) { byType[x] = 0; });
    GRAPH_EDGE_KINDS.forEach(function (x) { byKind[x] = 0; });
    GRAPH_PROVENANCES.forEach(function (x) { byProv[x] = 0; });
    return {
      nodes: [],
      edges: [],
      clusters: [],
      types: GRAPH_TYPES.slice(),
      edgeKinds: GRAPH_EDGE_KINDS.slice(),
      provenances: GRAPH_PROVENANCES.slice(),
      rule: null,
      left: { chapters: 0, notes: 0 },
      stats: {
        nodes: 0, edges: 0, real: 0, synthetic: 0, clusters: 0,
        edgesPerNode: 0, avgDegree: 0, medianDegree: 0, p90Degree: 0, p99Degree: 0,
        maxDegree: 0, isolated: 0, interClusterRatio: 0, largestCluster: 0, smallestCluster: 0,
        yearRange: [${todayYr}, ${todayYr}], byType: byType, byKind: byKind, byProvenance: byProv,
        seed: seed, ms: 0,
      },
    };
  }

  function cloneRealGraph(src, seed) {
    var nodes = src.nodes.map(function (n) {
      var o = {
        id: n.id, index: n.index, label: n.label, type: n.type, cluster: n.cluster,
        weight: n.weight, year: n.year, provenance: n.provenance, ref: n.ref,
        degree: n.degree, x: n.x, y: n.y,
      };
      if (n.folder) o.folder = n.folder;
      if (n.subName) o.subName = n.subName;
      if (n.land !== undefined) o.land = n.land;
      return o;
    });
    var edges = src.edges.map(function (e) {
      var o = {
        source: e.source, target: e.target, kind: e.kind, weight: e.weight,
        provenance: e.provenance, confidence: e.confidence,
      };
      if (e.why) o.why = e.why;
      if (e.discovery) o.discovery = e.discovery;
      return o;
    });
    var clusters = src.clusters.map(function (c) {
      var o = {
        id: c.id, index: c.index, name: c.name, motif: c.motif, size: c.size,
        keywords: c.keywords.slice(), x: c.x, y: c.y, r: c.r,
      };
      if (Array.isArray(c.workIds)) o.workIds = c.workIds.slice();
      if (c.kind) o.kind = c.kind;
      if (c.folder !== undefined) o.folder = c.folder;
      if (Array.isArray(c.folders)) o.folders = c.folders.slice();
      if (c.ownWork) o.ownWork = c.ownWork;
      if (c.parentName) o.parentName = c.parentName;
      if (c.quiet) o.quiet = true;
      if (c.unnamed) o.unnamed = true;
      if (Array.isArray(c.subfolders)) o.subfolders = c.subfolders.map(function (sf) { return { name: sf.name, path: sf.path, count: sf.count }; });
      return o;
    });
    // Deterministic rotation when a caller asks for a seed other than 1.
    if (seed !== 1 && clusters.length > 0) {
      var ang = ((seed * 2654435761) >>> 0) / 4294967296 * Math.PI * 2;
      var ca = Math.cos(ang), sa = Math.sin(ang);
      for (var ci = 0; ci < clusters.length; ci++) {
        var cx = clusters[ci].x, cy = clusters[ci].y;
        clusters[ci].x = Math.round((cx * ca - cy * sa) * 1000) / 1000;
        clusters[ci].y = Math.round((cx * sa + cy * ca) * 1000) / 1000;
      }
      for (var ni = 0; ni < nodes.length; ni++) {
        var nx = nodes[ni].x, ny = nodes[ni].y;
        nodes[ni].x = Math.round((nx * ca - ny * sa) * 10000) / 10000;
        nodes[ni].y = Math.round((nx * sa + ny * ca) * 10000) / 10000;
      }
    }
    var stats = Object.assign({}, src.stats, {
      seed: seed,
      yearRange: src.stats.yearRange.slice(),
      byType: Object.assign({}, src.stats.byType),
      byKind: Object.assign({}, src.stats.byKind),
      byProvenance: Object.assign({}, src.stats.byProvenance),
    });
    var ground = src.ground
      ? {
          unopenedBooks: src.ground.unopenedBooks || 0,
          unopenedChapters: src.ground.unopenedChapters || 0,
          books: Array.isArray(src.ground.books) ? src.ground.books.map(function (b) { return { id: b.id, title: b.title, year: b.year, chapters: b.chapters }; }) : [],
        }
      : { unopenedBooks: 0, unopenedChapters: 0, books: [] };
    var out = {
      nodes: nodes,
      edges: edges,
      clusters: clusters,
      types: GRAPH_TYPES.slice(),
      edgeKinds: GRAPH_EDGE_KINDS.slice(),
      provenances: GRAPH_PROVENANCES.slice(),
      ground: ground,
      workChapters: src.workChapters || {},
      rule: src.rule || null,
      left: src.left ? { chapters: src.left.chapters || 0, notes: src.left.notes || 0, unopenedBooks: src.left.unopenedBooks || 0 } : { chapters: 0, notes: 0, unopenedBooks: 0 },
      stats: stats,
    };
    if (Array.isArray(src.lands)) {
      out.lands = src.lands.map(function (l) { return { id: l.id, name: l.name, parent: l.parent, notes: l.notes }; });
    }
    return out;
  }

  function makeGraph(opts) {
    opts = opts || {};
    var seed = (opts.seed != null ? opts.seed : 1) | 0;
    if (!PRECOMPUTED_GRAPH) return emptyGraph(seed);
    return cloneRealGraph(PRECOMPUTED_GRAPH, seed);
  }

  function loadGraph(opts) {
    opts = opts || {};
    var seed = (opts.seed != null ? opts.seed : 1) | 0;
    var group = opts.group ? String(opts.group) : '';
    var shape = opts.shape === 'atlas' ? 'atlas' : '';
    var notesOffset = opts.notesOffset != null ? Number(opts.notesOffset) : null;
    var notesLimit = opts.notesLimit != null ? Number(opts.notesLimit) : null;
    var isPagedNotes = notesOffset != null || notesLimit != null;
    if (!group && !shape && !isPagedNotes && PRECOMPUTED_GRAPH && !opts.force) {
      return Promise.resolve(cloneRealGraph(PRECOMPUTED_GRAPH, seed));
    }
    if (typeof fetch !== 'function') {
      return Promise.reject(new Error('Graph cannot be fetched in this environment.'));
    }
    var key = shape + '|' + group + '|' + seed + '|' + (notesOffset != null ? notesOffset : '') + '|' + (notesLimit != null ? notesLimit : '');
    if (GRAPH_INFLIGHT[key] && !opts.force) return GRAPH_INFLIGHT[key];
    var qs = [];
    if (shape) qs.push('shape=' + encodeURIComponent(shape));
    if (group) qs.push('group=' + encodeURIComponent(group));
    if (seed !== 1) qs.push('seed=' + encodeURIComponent(String(seed)));
    if (notesOffset != null && isFinite(notesOffset)) qs.push('notesOffset=' + encodeURIComponent(String(Math.max(0, Math.floor(notesOffset)))));
    if (notesLimit != null && isFinite(notesLimit)) qs.push('notesLimit=' + encodeURIComponent(String(Math.max(1, Math.floor(notesLimit)))));
    var url = '/api/graph' + (qs.length ? '?' + qs.join('&') : '');
    var req = fetch(url, { cache: 'no-store' })
      .then(function (res) {
        if (res.status === 404) throw new Error('Graph group not found.');
        if (!res.ok) throw new Error('Could not load graph.');
        return res.json();
      }, function () {
        throw new Error('Could not reach the local server.');
      })
      .then(function (g) {
        delete GRAPH_INFLIGHT[key];
        if (!group && !shape && seed === 1) PRECOMPUTED_GRAPH = g;
        return g;
      }, function (err) {
        delete GRAPH_INFLIGHT[key];
        throw err instanceof Error ? err : new Error('Could not load graph.');
      });
    GRAPH_INFLIGHT[key] = req;
    return req;
  }

  function loadLinks(ref, opts) {
    opts = opts || {};
    if (!ref) return Promise.resolve([]);
    if (typeof fetch !== 'function') {
      return Promise.reject(new Error('Links cannot be fetched in this environment.'));
    }
    var qs = 'ref=' + encodeURIComponent(String(ref));
    if (opts.limit != null) qs += '&limit=' + encodeURIComponent(String(opts.limit));
    return fetch('/api/links?' + qs, { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('Could not load links.');
        return res.json();
      }, function () {
        throw new Error('Could not reach the local server.');
      });
  }

  function graphToTyped(g) {
    var nodes = (g && g.nodes) || [];
    var edges = (g && g.edges) || [];
    var clusters = (g && g.clusters) || [];
    var types = (g && g.types ? g.types : GRAPH_TYPES).slice();
    var edgeKinds = (g && g.edgeKinds ? g.edgeKinds : GRAPH_EDGE_KINDS).slice();
    var provenances = (g && g.provenances ? g.provenances : GRAPH_PROVENANCES).slice();
    var N = nodes.length;
    var E = edges.length;

    var t = {
      nodeCount: N,
      edgeCount: E,
      clusterCount: clusters.length,
      types: types,
      edgeKinds: edgeKinds,
      provenances: provenances,
      edges: new Uint32Array(E * 2),
      edgeKind: new Uint8Array(E),
      edgeProvenance: new Uint8Array(E),
      edgeWeight: new Float32Array(E),
      edgeConfidence: new Float32Array(E),
      nodeType: new Uint8Array(N),
      nodeCluster: new Uint8Array(N),
      nodeProvenance: new Uint8Array(N),
      nodeWeight: new Float32Array(N),
      nodeYear: new Uint16Array(N),
      nodeDegree: new Uint16Array(N),
      positions: new Float32Array(N * 2),
      adjOffsets: new Uint32Array(N + 1),
      adjNeighbors: new Uint32Array(E * 2),
      adjEdges: new Uint32Array(E * 2),
    };

    var ti = Object.create(null);
    var ki = Object.create(null);
    var pi = Object.create(null);
    types.forEach(function (x, j) { ti[x] = j; });
    edgeKinds.forEach(function (x, j) { ki[x] = j; });
    provenances.forEach(function (x, j) { pi[x] = j; });

    var i, e;
    for (i = 0; i < N; i++) {
      var n = nodes[i];
      t.nodeType[i] = ti[n.type] || 0;
      t.nodeCluster[i] = n.cluster || 0;
      t.nodeProvenance[i] = pi[n.provenance] || 0;
      t.nodeWeight[i] = isFinite(n.weight) ? n.weight : 0.5;
      t.nodeYear[i] = isFinite(n.year) && n.year > 0 ? Math.min(65535, Math.round(n.year)) : 0;
      t.positions[2 * i] = isFinite(n.x) ? n.x : 0;
      t.positions[2 * i + 1] = isFinite(n.y) ? n.y : 0;
    }

    for (i = 0; i < E; i++) {
      e = edges[i];
      t.edges[2 * i] = e.source;
      t.edges[2 * i + 1] = e.target;
      t.edgeKind[i] = ki[e.kind] || 0;
      t.edgeProvenance[i] = pi[e.provenance] || 0;
      t.edgeWeight[i] = isFinite(e.weight) ? e.weight : 0.5;
      t.edgeConfidence[i] = isFinite(e.confidence) ? e.confidence : 1;
      t.nodeDegree[e.source]++;
      t.nodeDegree[e.target]++;
    }

    for (i = 0; i < N; i++) {
      t.adjOffsets[i + 1] = t.adjOffsets[i] + t.nodeDegree[i];
    }

    var fill = new Uint32Array(N);
    for (i = 0; i < E; i++) {
      e = edges[i];
      var a = t.adjOffsets[e.source] + fill[e.source]++;
      var b = t.adjOffsets[e.target] + fill[e.target]++;
      t.adjNeighbors[a] = e.target;
      t.adjEdges[a] = i;
      t.adjNeighbors[b] = e.source;
      t.adjEdges[b] = i;
    }

    return t;
  }

  Object.defineProperty(A, 'makeGraph', { value: makeGraph, enumerable: false, writable: true, configurable: true });
  Object.defineProperty(A, 'loadGraph', { value: loadGraph, enumerable: false, writable: true, configurable: true });
  Object.defineProperty(A, 'loadLinks', { value: loadLinks, enumerable: false, writable: true, configurable: true });
  Object.defineProperty(A, 'graphToTyped', { value: graphToTyped, enumerable: false, writable: true, configurable: true });
`;
}

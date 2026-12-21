// Real-archive knowledge graph builder for Alexandria.
// Builds a deterministic graph strictly from real archive items (zero invented nodes or dates)
// in the exact shape documented in app/docs/CORPUS.md section 8.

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
const STOP_WORDS = new Set(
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

const BOILERPLATE_RE = /project gutenberg|gutenberg\.org|gutenberg-tm|pglaf|distributed proofreading/i;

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
    const totalWords = c.words.length;
    const kind = wpCount === 0 ? 'bridges' : 'echoes';
    const weight = wpCount === 0
      ? Math.min(0.95, Math.max(0.55, 0.48 + c.dot * 2.2))
      : Math.min(0.75, Math.max(0.38, 0.32 + c.dot * 2.0));
    const why = `Shared distinctive vocabulary (${totalWords} terms): ${shownWords.join(', ')}`;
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
 * Deterministic cluster disc-packing and node layout in roughly [-1, 1].
 * Notes pull the passages they touch closer together.
 */
function layoutRealGraph(clusters, nodes, edges, members, degree, seed) {
  const N = nodes.length;
  const K = clusters.length;
  if (K === 0) return;

  for (let ci = 0; ci < K; ci++) clusters[ci].size = members[ci].length;

  // Order clusters largest-first for packing while preserving cluster index ids.
  const order = Array.from({ length: K }, (_, i) => i).sort(
    (a, b) => clusters[b].size - clusters[a].size || a - b
  );

  // Soften radius ratio so a 377-chapter work doesn't dwarf a 4-chapter work to invisibility.
  const radii = new Float64Array(K);
  if (K === 1) {
    radii[0] = 0.72;
  } else {
    let r2sum = 0;
    for (let ci = 0; ci < K; ci++) {
      const frac = Math.max(1, clusters[ci].size) / Math.max(1, N);
      radii[ci] = 0.48 * Math.pow(frac, 0.38) + 0.085;
      r2sum += radii[ci] * radii[ci];
    }
    const normR = Math.sqrt(0.65 / Math.max(1e-6, r2sum));
    for (let ci = 0; ci < K; ci++) radii[ci] *= normR;
  }

  const GOLD = Math.PI * (3 - Math.sqrt(5));
  const placed = [];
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
      for (let t = oi === 0 ? 0 : 1; t < 24000; t++) {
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

  // Gently nudge clusters connected by human notes or cross-work bridges slightly closer, keeping separation.
  const clusterAffinity = new Float64Array(K * K);
  for (let ei = 0; ei < edges.length; ei++) {
    const e = edges[ei];
    const ca = nodes[e.source].cluster;
    const cb = nodes[e.target].cluster;
    if (ca === cb) continue;
    const boost = e.provenance === 'human' ? 2.5 : e.kind === 'bridges' ? 1.5 : 0.6;
    clusterAffinity[ca * K + cb] += boost;
    clusterAffinity[cb * K + ca] += boost;
  }
  if (K > 2) {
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
            if (aff > 0) f = Math.min(0.18, aff * 0.025) * alpha * (d - min);
          }
          if (f !== 0) {
            const ux = dx / d;
            const uy = dy / d;
            clusters[a].x += ux * f * 0.5;
            clusters[a].y += uy * f * 0.5;
            clusters[b].x -= ux * f * 0.5;
            clusters[b].y -= uy * f * 0.5;
          }
        }
      }
    }
  }

  // Center and normalise cluster coordinates into [-0.95, 0.95]
  let cxMean = 0;
  let cyMean = 0;
  for (let ci = 0; ci < K; ci++) {
    cxMean += clusters[ci].x;
    cyMean += clusters[ci].y;
  }
  cxMean /= K;
  cyMean /= K;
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

  // Weights and initial node positions inside each cluster (phyllotaxis spiral, hubs near centre).
  let maxDeg = 0;
  for (let i = 0; i < N; i++) if (degree[i] > maxDeg) maxDeg = degree[i];
  const denom = Math.log(1 + Math.max(1, maxDeg));
  const lay = mulberry32(seed ^ 0x9e3779b9);

  for (let ci = 0; ci < K; ci++) {
    const cl = clusters[ci];
    const mem = members[ci].slice().sort((a, b) => degree[b] - degree[a] || a - b);
    const M = mem.length;
    const rot = lay() * Math.PI * 2;
    for (let k = 0; k < M; k++) {
      const ni = mem[k];
      const nd = nodes[ni];
      nd.degree = degree[ni];
      nd.weight = Math.round((0.12 + 0.88 * (Math.log(1 + degree[ni]) / denom)) * 1000) / 1000;
      if (k === 0) {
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

  // Notes pull the passages they touch toward each other (and cross-work edges gently tug endpoints toward each other).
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
        const a = nodes[e.source];
        const b = nodes[e.target];
        const same = a.cluster === b.cluster;
        const pull = same ? kPull : kPull * 0.35;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        a.x += dx * pull;
        a.y += dy * pull;
        b.x -= dx * pull;
        b.y -= dy * pull;
      }
      // Keep each node within its cluster radius (+ small slack for cross-work notes)
      for (let i = 0; i < N; i++) {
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
  const seed = (opts.seed != null ? opts.seed : 1) | 0;
  const todayYear = yearFrom(A.meta && A.meta.today, new Date().getFullYear());

  const works = Array.isArray(A.works) ? A.works : [];
  const texts = Array.isArray(A.texts) ? A.texts : [];
  const manuscripts = Array.isArray(A.manuscripts) ? A.manuscripts : [];
  const annotations = Array.isArray(A.annotations) ? A.annotations : [];
  const memories = Array.isArray(A.memories) ? A.memories : [];
  const agents = Array.isArray(A.agents) ? A.agents : [];
  const summons = Array.isArray(A.summons) ? A.summons : [];
  const discoveries = Array.isArray(A.discoveries) ? A.discoveries : [];
  const motifs = Array.isArray(A.motifs) ? A.motifs : [];

  const workById = new Map();
  for (let i = 0; i < works.length; i++) workById.set(works[i].id, works[i]);

  // Compute cross-work distinctive vocabulary relations and per-work keywords.
  const { links: textualLinks, workKeywords } = computeTextualRelations(works, texts);

  const clusters = [];
  const clusterById = Object.create(null);
  const members = [];

  function ensureCluster(id, name, motif, keywords) {
    if (clusterById[id] !== undefined) return clusterById[id];
    const idx = clusters.length;
    clusters.push({
      id,
      index: idx,
      name: name || id,
      motif: motif || null,
      size: 0,
      keywords: Array.isArray(keywords) ? keywords.slice(0, 8) : [],
      x: 0,
      y: 0,
      r: 0.2,
    });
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

  function addEdge(srcIdx, tgtIdx, kind, weight, prov, conf, why) {
    if (srcIdx == null || tgtIdx == null || srcIdx === tgtIdx) return;
    if (srcIdx < 0 || tgtIdx < 0 || srcIdx >= nodes.length || tgtIdx >= nodes.length) return;
    const lo = srcIdx < tgtIdx ? srcIdx : tgtIdx;
    const hi = srcIdx < tgtIdx ? tgtIdx : srcIdx;
    const k = KIND_SET.has(kind) ? kind : 'echoes';
    const ek = `${lo}:${hi}:${k}`;
    if (edgeSeen[ek]) return;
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
    edges.push(edge);
    degree[srcIdx]++;
    degree[tgtIdx]++;
  }

  // 1. Real motifs (if any exist in the archive)
  const hasMotifs = motifs.length > 0;
  if (hasMotifs) {
    for (const m of motifs) {
      const ci = ensureCluster('c-' + m.id, m.name, m.id, []);
      addNode(m.id, m.name, 'motif', ci, m.since || todayYear, 'human');
    }
  }
  function clusterForMotifs(ms) {
    if (hasMotifs && Array.isArray(ms)) {
      for (let i = 0; i < ms.length; i++) {
        const k = 'c-' + ms[i];
        if (clusterById[k] !== undefined) return clusterById[k];
      }
    }
    return null;
  }

  // 2. Works & their passages (one cluster per work)
  const workCluster = Object.create(null);
  for (const w of works) {
    const shortName = w.short || cleanShortTitle(w.title);
    const kws = (workKeywords.get(w.id) && workKeywords.get(w.id).length)
      ? workKeywords.get(w.id)
      : (Array.isArray(w.subjects) ? w.subjects.slice(0, 8) : []);
    let ci = clusterForMotifs(w.motifs);
    if (ci === null) ci = ensureCluster('c-' + w.id, shortName, null, kws);
    workCluster[w.id] = ci;
    const yr = workYear(w, todayYear);
    const wi = addNode(w.id, shortName, 'work', ci, yr, 'book');
    for (const p of w.passages || []) {
      const pi = addNode(p.id, `${shortName} · ${p.loc || 'p. ' + p.n}`, 'passage', ci, yr, 'book');
      addEdge(wi, pi, 'contains', 0.85, 'book', 1, `Passage in ${shortName}`);
    }
  }

  // Collect blocks/footnotes referenced by annotations, summons, agent memory, or discoveries
  const referencedBlocks = Object.create(null);
  for (const a of annotations) {
    if (a.target) referencedBlocks[a.target] = 1;
    for (const l of a.links || []) referencedBlocks[l] = 1;
  }
  for (const h of memories) {
    for (const l of h.links || []) referencedBlocks[l] = 1;
  }
  for (const s of summons) {
    if (s.anchor && s.anchor.ref) referencedBlocks[s.anchor.ref] = 1;
    if (s.residue && Array.isArray(s.residue.crossrefs)) {
      for (const c of s.residue.crossrefs) {
        if (c.from) referencedBlocks[c.from] = 1;
        if (c.to) referencedBlocks[c.to] = 1;
      }
    }
  }
  for (const ag of agents) {
    const mem = ag.memory || {};
    for (const x of mem.interpretations || []) if (x.target) referencedBlocks[x.target] = 1;
    for (const x of mem.hypotheses || []) {
      for (const ev of x.evidence || []) if (ev.ref) referencedBlocks[ev.ref] = 1;
    }
    for (const x of mem.research || []) {
      for (const sr of x.sources || []) if (sr.ref) referencedBlocks[sr.ref] = 1;
    }
  }
  for (const d of discoveries) {
    for (const dn of d.nodes || []) if (dn.ref) referencedBlocks[dn.ref] = 1;
  }

  // 3. Chapters (texts) + marked/referenced blocks & footnotes + sequential chapter edges
  const textsByWork = new Map();
  for (const t of texts) {
    const w = workById.get(t.workId);
    const shortName = w ? (w.short || cleanShortTitle(w.title)) : cleanShortTitle(t.short || t.title);
    const ci = workCluster[t.workId] !== undefined
      ? workCluster[t.workId]
      : ensureCluster('c-' + t.workId, shortName, null, []);
    const yr = workYear(w, todayYear);
    const tLabel = `${shortName} · ${t.short || t.title}`;
    const ti = addNode(t.id, tLabel, 'passage', ci, yr, 'book');
    if (byId[t.workId] !== undefined) {
      addEdge(byId[t.workId], ti, 'contains', 0.9, 'book', 1, `Chapter of ${shortName}`);
    }
    if (!textsByWork.has(t.workId)) textsByWork.set(t.workId, []);
    textsByWork.get(t.workId).push({ idx: ti, text: t, shortName });

    for (const b of t.blocks || []) {
      if (referencedBlocks[b.id]) {
        const bi = addNode(b.id, `${tLabel} · ¶${b.n}`, 'passage', ci, yr, 'book');
        addEdge(ti, bi, 'contains', 0.75, 'book', 1, `Marked passage in ${tLabel}`);
      }
    }
    for (const fn of t.footnotes || []) {
      if (referencedBlocks[fn.id]) {
        const fi = addNode(fn.id, `${tLabel} · note ${fn.mark}`, 'passage', ci, yr, 'book');
        addEdge(ti, fi, 'contains', 0.65, 'book', 1, `Footnote in ${tLabel}`);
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
        `Sequential chapters in ${a.shortName}: ${a.text.short || a.text.title} → ${b.text.short || b.text.title}`
      );
    }
  }

  // 4. Manuscripts, chapters, and characters (one cluster "Her manuscripts" when present)
  for (const ms of manuscripts) {
    let ci = clusterForMotifs(ms.motifs);
    if (ci === null) {
      const msKws = manuscripts.map((m) => m.title).slice(0, 8);
      ci = ensureCluster('c-manuscripts', 'Her manuscripts', null, msKws);
    }
    const msYr = yearFrom(ms.started, todayYear);
    const mi = addNode(ms.id, ms.title, 'work', ci, msYr, 'human');
    let prevChIdx = null;
    let prevChTitle = null;
    for (const ch of ms.chapters || []) {
      const chYr = yearFrom(ch.lastEdited || ms.started, todayYear);
      const chi = addNode(ch.id, `${ms.title} · ${ch.n} · ${ch.title}`, 'scene', ci, chYr, 'human');
      addEdge(mi, chi, 'contains', 0.9, 'human', 1, `Chapter of ${ms.title}`);
      if (prevChIdx !== null) {
        addEdge(prevChIdx, chi, 'echoes', 0.45, 'human', 1, `Follows ${prevChTitle} in ${ms.title}`);
      }
      prevChIdx = chi;
      prevChTitle = ch.title;
    }
    for (const c of ms.characters || []) {
      const chri = addNode(c.id, c.name, 'character', ci, msYr, 'human');
      addEdge(mi, chri, 'contains', 0.75, 'human', 1, `Character in ${ms.title}`);
    }
  }

  // 5. Human memories (one cluster "Her memory" when present)
  for (const h of memories) {
    let ci = clusterForMotifs(h.motifs);
    if (ci === null) {
      const memKws = memories.slice(-8).map((m) => m.title).filter(Boolean);
      ci = ensureCluster('c-memory', 'Her memory', null, memKws);
    }
    addNode(h.id, h.title || h.id, 'memory', ci, yearFrom(h.date, todayYear), 'human');
  }

  // 6. Annotations (her marks & notes) — live in the cluster of the passage/work they touch
  for (const a of annotations) {
    let ci = clusterForMotifs(a.motifs);
    if (ci === null && a.workId && workCluster[a.workId] !== undefined) ci = workCluster[a.workId];
    if (ci === null) ci = ensureCluster('c-notes', 'Her notes', null, []);
    const lbl = a.note
      ? clipLabel(a.note, 64)
      : (a.quote ? `“${clipLabel(a.quote, 52)}”` : a.id);
    const ai = addNode(a.id, lbl, 'note', ci, yearFrom(a.date, todayYear), 'human');
    const tgt = byId[a.target] !== undefined
      ? byId[a.target]
      : (a.textId && byId[a.textId] !== undefined
        ? byId[a.textId]
        : (a.workId && byId[a.workId] !== undefined ? byId[a.workId] : null));
    if (tgt !== null) {
      addEdge(ai, tgt, 'annotates', 0.85, 'human', 1, `Her ${a.kind || 'note'} on ${nodes[tgt].label}`);
    }
  }

  // 7. Agent memory items
  for (const ag of agents) {
    const mem = ag.memory || {};
    const agProv = normProv(ag.id);
    for (const u of mem.understanding || []) {
      const ci = ensureCluster('c-agents', 'Agents', null, []);
      addNode(u.id, u.title || u.id, 'note', ci, yearFrom(u.updated, todayYear), agProv);
    }
    for (const x of mem.interpretations || []) {
      const tIdx = x.target && byId[x.target] !== undefined ? byId[x.target] : null;
      const ci = tIdx !== null ? nodes[tIdx].cluster : ensureCluster('c-agents', 'Agents', null, []);
      const ii = addNode(x.id, x.title || x.id, 'note', ci, yearFrom(x.date, todayYear), agProv);
      if (tIdx !== null) {
        addEdge(
          ii,
          tIdx,
          'annotates',
          0.7,
          agProv,
          x.confidence != null ? x.confidence : 0.65,
          `${ag.name} interpretation of ${nodes[tIdx].label}`
        );
      }
    }
    for (const h of mem.hypotheses || []) {
      const firstEv = (h.evidence || []).find((ev) => ev.ref && byId[ev.ref] !== undefined);
      const ci = firstEv ? nodes[byId[firstEv.ref]].cluster : ensureCluster('c-agents', 'Agents', null, []);
      const hi = addNode(h.id, clipLabel(h.claim || h.id, 72), 'hypothesis', ci, yearFrom(h.created, todayYear), agProv);
      for (const ev of h.evidence || []) {
        if (ev.ref && byId[ev.ref] !== undefined) {
          addEdge(
            hi,
            byId[ev.ref],
            'inferred',
            0.65,
            agProv,
            h.confidence != null ? h.confidence : 0.6,
            ev.note || `${ag.name} hypothesis evidence`
          );
        }
      }
    }
    for (const r of mem.research || []) {
      const firstSrc = (r.sources || []).find((sr) => sr.ref && byId[sr.ref] !== undefined);
      const ci = firstSrc ? nodes[byId[firstSrc.ref]].cluster : ensureCluster('c-agents', 'Agents', null, []);
      const ri = addNode(r.id, clipLabel(r.question || r.id, 72), 'note', ci, yearFrom(r.date, todayYear), agProv);
      for (const sr of r.sources || []) {
        if (sr.ref && byId[sr.ref] !== undefined) {
          addEdge(ri, byId[sr.ref], 'inferred', 0.6, agProv, 0.75, `${ag.name} research source`);
        }
      }
    }
  }

  // 8. Summons
  for (const s of summons) {
    const agProv = normProv(s.agent);
    const anchorRef = s.anchor && s.anchor.ref;
    const anchorIdx = anchorRef && byId[anchorRef] !== undefined ? byId[anchorRef] : null;
    const ci = anchorIdx !== null ? nodes[anchorIdx].cluster : ensureCluster('c-agents', 'Agents', null, []);
    const sLabel = clipLabel((s.residue && s.residue.gloss) || s.prompt || s.id, 64);
    const si = addNode(s.id, sLabel, 'note', ci, yearFrom(s.date, todayYear), agProv);
    if (anchorIdx !== null) {
      addEdge(si, anchorIdx, 'inferred', 0.8, agProv, 0.85, `Summon anchored on ${nodes[anchorIdx].label}`);
    }
    if (s.residue && Array.isArray(s.residue.crossrefs)) {
      for (const cr of s.residue.crossrefs) {
        if (cr.from && cr.to && byId[cr.from] !== undefined && byId[cr.to] !== undefined) {
          const fromIdx = byId[cr.from];
          const toIdx = byId[cr.to];
          const kind = nodes[fromIdx].cluster !== nodes[toIdx].cluster ? 'bridges' : 'inferred';
          addEdge(fromIdx, toIdx, kind, 0.65, agProv, 0.75, cr.label || 'Cross-reference from summon');
        }
      }
    }
  }

  // 9. Discoveries
  for (const d of discoveries) {
    const agProv = normProv(d.agent);
    let ci = clusterForMotifs(d.motifs);
    if (ci === null) {
      const firstNode = (d.nodes || []).find((dn) => dn.ref && byId[dn.ref] !== undefined);
      ci = firstNode ? nodes[byId[firstNode.ref]].cluster : ensureCluster('c-agents', 'Agents', null, []);
    }
    const di = addNode(d.id, d.title || d.id, 'discovery', ci, yearFrom(d.date, todayYear), agProv);
    for (const dn of d.nodes || []) {
      if (dn.ref && byId[dn.ref] !== undefined) {
        addEdge(
          di,
          byId[dn.ref],
          'inferred',
          0.7,
          agProv,
          d.strength != null ? d.strength : 0.7,
          dn.role || d.thesis || 'Discovery link'
        );
      }
    }
    const dNodes = (d.nodes || []).map((dn) => (dn.ref && byId[dn.ref] !== undefined ? byId[dn.ref] : null)).filter((x) => x !== null);
    for (let i = 0; i + 1 < dNodes.length; i++) {
      if (nodes[dNodes[i]].cluster !== nodes[dNodes[i + 1]].cluster) {
        addEdge(
          dNodes[i],
          dNodes[i + 1],
          'bridges',
          0.6,
          agProv,
          d.strength != null ? d.strength : 0.7,
          d.thesis || d.title || 'Discovery bridge'
        );
      }
    }
  }

  // 10. Explicit human cross-links from annotations and memories
  function humanLinkKind(srcIdx, tgtIdx) {
    if (nodes[srcIdx].cluster !== nodes[tgtIdx].cluster) return 'bridges';
    const nt = nodes[tgtIdx].type;
    if (nt === 'memory') return 'recalls';
    if (nt === 'scene' || (nt === 'work' && nodes[tgtIdx].provenance === 'human')) return 'drafts';
    if (nt === 'work' || nt === 'passage') return 'cites';
    return 'echoes';
  }
  for (const a of annotations) {
    const src = byId[a.id];
    if (src === undefined) continue;
    for (const lid of a.links || []) {
      if (byId[lid] !== undefined) {
        const tgt = byId[lid];
        addEdge(src, tgt, humanLinkKind(src, tgt), 0.75, 'human', 1, `Linked in her note ${a.id}`);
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
        addEdge(src, tgt, humanLinkKind(src, tgt), 0.75, 'human', 1, `Linked from memory entry ${h.title || h.id}`);
      }
    }
    for (const mid of h.motifs || []) {
      if (byId[mid] !== undefined) addEdge(src, byId[mid], 'echoes', 0.5, 'human', 1, 'Shared motif');
    }
  }

  // 11. Computed cross-work textual relations (distinctive shared vocabulary)
  for (let i = 0; i < textualLinks.length; i++) {
    const lnk = textualLinks[i];
    const aIdx = byId[lnk.fromId];
    const bIdx = byId[lnk.toId];
    if (aIdx === undefined || bIdx === undefined) continue;
    addEdge(aIdx, bIdx, lnk.kind, lnk.weight, 'book', 1, lnk.why);
  }

  // Layout clusters and nodes (notes pull touched passages together)
  layoutRealGraph(clusters, nodes, edges, members, degree, seed);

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

  return {
    nodes,
    edges,
    clusters,
    types: GRAPH_TYPES.slice(),
    edgeKinds: GRAPH_EDGE_KINDS.slice(),
    provenances: GRAPH_PROVENANCES.slice(),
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

function serializeSafeJson(data) {
  return JSON.stringify(data)
    .replace(/<\//g, '<\\/')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Emit browser-side ALEXANDRIA.makeGraph and ALEXANDRIA.graphToTyped backed by the
 * server-computed real graph (instant in the browser and in Web Workers, deterministic per seed).
 */
export function buildClientGraphSource(corpusData) {
  const precomputed = buildRealGraph(corpusData, { seed: 1 });
  const graphJson = serializeSafeJson(precomputed);
  return `
  // ---------------------------------------------------------------------------------------------
  // Real-archive graph builder: makeGraph(opts) and graphToTyped(g), backed by app/server/graph-real.mjs.
  // Built strictly from real archive items. Deterministic and empty-archive safe.
  // ---------------------------------------------------------------------------------------------
  var GRAPH_TYPES = ${JSON.stringify(GRAPH_TYPES)};
  var GRAPH_EDGE_KINDS = ${JSON.stringify(GRAPH_EDGE_KINDS)};
  var GRAPH_PROVENANCES = ${JSON.stringify(GRAPH_PROVENANCES)};
  var PRECOMPUTED_GRAPH = ${graphJson};

  function cloneRealGraph(src, seed) {
    var nodes = src.nodes.map(function (n) {
      return {
        id: n.id, index: n.index, label: n.label, type: n.type, cluster: n.cluster,
        weight: n.weight, year: n.year, provenance: n.provenance, ref: n.ref,
        degree: n.degree, x: n.x, y: n.y,
      };
    });
    var edges = src.edges.map(function (e) {
      var o = {
        source: e.source, target: e.target, kind: e.kind, weight: e.weight,
        provenance: e.provenance, confidence: e.confidence,
      };
      if (e.why) o.why = e.why;
      return o;
    });
    var clusters = src.clusters.map(function (c) {
      return {
        id: c.id, index: c.index, name: c.name, motif: c.motif, size: c.size,
        keywords: c.keywords.slice(), x: c.x, y: c.y, r: c.r,
      };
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
    return {
      nodes: nodes,
      edges: edges,
      clusters: clusters,
      types: GRAPH_TYPES.slice(),
      edgeKinds: GRAPH_EDGE_KINDS.slice(),
      provenances: GRAPH_PROVENANCES.slice(),
      stats: stats,
    };
  }

  function makeGraph(opts) {
    opts = opts || {};
    var seed = (opts.seed != null ? opts.seed : 1) | 0;
    return cloneRealGraph(PRECOMPUTED_GRAPH, seed);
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
  Object.defineProperty(A, 'graphToTyped', { value: graphToTyped, enumerable: false, writable: true, configurable: true });
`;
}

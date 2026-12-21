// agents.js — the surveyors' hands on the planet. Three agents (Claude, Codex, Antigravity) are surveyors and cartographers:
// they may choose the projection and the hemisphere shown, set the sun and the season, name ranges and seas, ink an
// expedition along real routes, annotate, tour, and publish a sheet. They may not move land or change its height: heights
// are counts, positions are relations. Everything they do is a directive (shaped like a tool call), run by one executor,
// logged as errata in plain words, and reversible. window.graph.direct(list) runs a list pasted into the console.
import { KIND_NAMES, KIND } from './layout.js';
import { dot, cross, norm, add, scl, angle, basis, eFast } from './sphere.js';

export const AGENTS = {
  'claude-code': { key: 'claude-code', name: 'Claude', sig: 'Cl', prov: 2, col: '#a87805', rgb: [0.66, 0.47, 0.02], inkRgb: [0.76, 0.54, 0.04], temper: 'interprets' },
  codex: { key: 'codex', name: 'Codex', sig: 'Cx', prov: 3, col: '#264fad', rgb: [0.15, 0.31, 0.68], inkRgb: [0.15, 0.44, 0.90], temper: 'measures' },
  antigravity: { key: 'antigravity', name: 'Antigravity', sig: 'Ag', prov: 4, col: '#753399', rgb: [0.46, 0.20, 0.60], inkRgb: [0.58, 0.28, 0.78], temper: 'turns it sideways' },
};
const AGENT_ALIAS = { claude: 'claude-code', 'claude-code': 'claude-code', codex: 'codex', antigravity: 'antigravity' };
export const agentOf = (k) => AGENTS[AGENT_ALIAS[String(k || '').toLowerCase()]] || null;

// the vocabulary: what an agent may do to this graph, and what it does
export const VERBS = {
  orient: 'camera: bring a place to the centre at a distance (orbit, region or ground) with a heading; chooses the hemisphere presented',
  frame: 'camera: frame a massif or record whole with a margin',
  tour: 'camera and time: a sequence of orient stops, each held for a dwell',
  wait: 'tempo: hold for a number of seconds',
  years: 'time: show the world as it stood in a year, or let the years rise from one to another',
  light: 'appearance: set the sun (azimuth and altitude over the place in view), its warmth, and the season (which pole it favours)',
  atmosphere: 'appearance: shift the sky, air and water (alpenglow, nocturne, frost, eclipse, or clear)',
  plate: 'appearance: render the world as an illuminated globe in space (cosmos), an engraved Swiss vellum atlas plate (vellum), a Florentine verdigris portolan folio (portolan), or a smoked copperplate mezzotint orrery (copperplate)',
  project: 'appearance: show the world as a globe, or unrolled onto Lambert’s equal-area sheet about the place in view',
  exaggerate: 'appearance (encoding): stand the land up by a factor; the legend and the margin say which agent changed the vertical scale',
  graticule: 'appearance: engrave or lift the 15° graticule',
  fold: 'composition: set massifs aside as unsurveyed ground (pale, unlettered); they keep their place, height and relations',
  promote: 'composition: letter one massif larger, draw its routes stronger, recede the rest',
  name: 'figures: name a sea, a range or a pass, in the agent’s ink with its siglum',
  ink: 'figures: ink an expedition along real routes (every leg must be a route that exists), in the agent’s own line',
  annotate: 'figures: a marginal note pinned to a record or place',
  publish: 'keeping: save the view as a sheet with its own title block, named, which the owner can open again',
};
// verbs an agent may ask for and will be refused, with the reason the errata gives
export const REFUSED = {
  raise: 'Heights are counts of records; no agent may raise or lower land.',
  lower: 'Heights are counts of records; no agent may raise or lower land.',
  move: 'A massif’s place is set by its relations; no agent may move land.',
  recolour: 'The colours of the rock are the years it was laid down; they cannot be repainted.',
  delete: 'Nothing on the record may be removed; fold sets a massif aside without removing it.',
  connect: 'An agent’s proposed relation belongs to its reading, not to the map’s routes.',
};

const clone = (o) => JSON.parse(JSON.stringify(o));
export const ARR0 = () => ({ light: { az: 140, alt: 16, warmth: 0.25, season: 0 }, atmo: 'clear', atmoBy: null, plate: 'cosmos', plateBy: null, projection: 'globe', exag: 1, exagBy: null, grat: false, gratBy: null, fold: {}, foldBy: null, promote: -1, promoteBy: null, names: [], inks: [], notes: [], lightBy: null, projBy: null, by: null, n: 0 });

const STOP = new Set('the a an of and in on to at by for with from into its his her their is was be as or that this what which who when where how all one two three not no'.split(' '));
const CLAUSE_HEAD = /^(what|how|that|which|who|when|where|see|a day|a room|a second|an island|the word|the grades|the silence|the written|thirty-eight|elephants)/i;
const cap = (s) => s.replace(/(^|[\s-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
const MINOR = new Set(['and', 'of', 'the', 'in', 'on', 'at', 'for', 'to', 'by', 'or', 'a', 'an']);
const titleCap = (s) => cap(s).replace(/\s+(\S+)/g, (m, w) => ' ' + (MINOR.has(w.toLowerCase()) ? w.toLowerCase() : w));
const ofPhrase = (s) => { const m = /^(the|a|an)\s+(.*)$/i.exec(s); return m ? 'the ' + titleCap(m[2]) : titleCap(s); };
const bare = (s) => s.replace(/^(the|a|an)\s+/i, '');
const deg = (r) => Math.round(r * 180 / Math.PI);
function pickCleanKeyword(kws, startIdx = 0, { allowHyphen = false, maxWords = 3, maxLen = 24 } = {}) {
  for (let off = 0; off < kws.length; off++) {
    const raw = String(kws[(startIdx + off) % kws.length] || '').trim();
    if (!raw || raw.length > maxLen) continue;
    if (!allowHyphen && /[-–—]/.test(raw)) continue;
    if (/[.,;:!?0-9]/.test(raw)) continue;
    if (CLAUSE_HEAD.test(raw)) continue;
    const words = bare(raw).split(/\s+/).filter(Boolean);
    if (words.length < 1 || words.length > maxWords) continue;
    return raw;
  }
  return null;
}
function guardPlaceName(name, fallback) {
  const s = String(name || '').replace(/\s+/g, ' ').trim();
  if (!s || /-facing\b/i.test(s) || /\s+\S+-\S+/.test(s) || s.length > 44) return fallback;
  return s;
}

export function createAgents(ctx) {
  const { W, S, A, REDUCED } = ctx;
  const G = { arr: ARR0(), log: [], batches: [], batchSeq: 0, views: loadViews(), sheets: [], running: null, queue: [], proposal: null, baseCam: null, listeners: new Set() };
  const changed = () => { for (const f of G.listeners) f(); };

  // ---------------------------------------------------------------- targets
  function massifIndex(v) {
    if (typeof v === 'number') return v >= 0 && v < W.C ? v : -1;
    const s = String(v || '').toLowerCase(); if (!s) return -1;
    let c = W.massifs.findIndex((m) => m.name.toLowerCase() === s || W.g.clusters[m.c].motif === v || W.g.clusters[m.c].id === v || W.g.clusters[m.c].motif === 'm-' + s);
    if (c < 0) c = W.massifs.findIndex((m) => m.name.toLowerCase().includes(s));
    return c;
  }
  function recordIndex(v) { if (typeof v === 'number') return v >= 0 && v < W.N ? v : -1; return W.g.nodes.findIndex((n) => n.id === v || n.ref === v); }
  function resolve(t) {
    t = t || {};
    if (t.record !== undefined) { const i = recordIndex(t.record); if (i >= 0) return { i, c: W.cl[i], d: W.dir(i), what: `the record “${W.g.nodes[i].label}”` }; }
    if (t.massif !== undefined) { const c = massifIndex(t.massif); if (c >= 0) return { c, i: -1, d: W.massifs[c].top.top, what: W.massifs[c].name }; }
    if (t.sea !== undefined && W.seas[t.sea]) { const s = W.seas[t.sea]; return { c: s.between[0], i: -1, d: s.d, sea: t.sea, what: 'open water' }; }
    if (t.dir) return { c: nearestMassif(norm(t.dir)), i: -1, d: norm(t.dir), what: 'a place' };
    const h = ctx.here(); return { c: h.c, i: h.i, d: h.d, what: h.i >= 0 ? `the record “${W.g.nodes[h.i].label}”` : (h.c >= 0 && W.massifs[h.c] ? W.massifs[h.c].name : 'open water') };
  }
  function nearestMassif(d) { if (!W.massifs.length) return -1; let b = 0, bd = Infinity; for (const m of W.massifs) { const a = angle(d, m.dir) - m.rho; if (a < bd) { bd = a; b = m.c; } } return b; }

  // ---------------------------------------------------------------- reading the data (for names and expeditions)
  const words = new Map();
  function wordsOf(c) {
    if (words.has(c)) return words.get(c);
    const cl = W.g.clusters[c]; const kws = (cl.keywords || []).slice();
    const freq = new Map();
    for (let i = 0; i < W.N; i++) { if (W.cl[i] !== c || !W.real[i]) continue; for (const w of W.g.nodes[i].label.toLowerCase().split(/[^\p{L}’'-]+/u)) { if (w.length < 5 || STOP.has(w)) continue; freq.set(w, (freq.get(w) || 0) + 1); } }
    const top = [...freq.entries()].sort((a, b) => b[1] - a[1]).map(([w]) => w);
    const out = { kws, top }; words.set(c, out); return out;
  }
  const routeBetween = (a, b) => W.routes.findIndex((r) => (r.a === a && r.b === b) || (r.a === b && r.b === a));
  const routeLen = (r) => { let s = 0; for (let q = 1; q < r.pts.length; q++) s += angle(r.pts[q - 1], r.pts[q]); return s; };
  function kindsBetween(a, b) { const k = routeBetween(a, b); if (k < 0) return null; const r = W.routes[k]; let best = 0; for (let q = 1; q < 9; q++) if (r.kinds[q] > r.kinds[best]) best = q; return { k, kind: best, count: r.count }; }
  // expeditions: three hands, three ways across
  function expedition(agentKey, c) {
    const R = W.routesOfMassif;
    if (c < 0 || !R || !R[c]) return [];
    if (agentKey === 'claude-code') {        // the most-related chain: from here along the heaviest road, then the next heaviest onward
      const legs = []; let at = c; const seen = new Set([c]);
      for (let s = 0; s < 3; s++) { let best = -1; for (const k of R[at]) { const r = W.routes[k]; const o = r.a === at ? r.b : r.a; if (seen.has(o)) continue; if (best < 0 || r.count > W.routes[best].count) best = k; } if (best < 0) break; legs.push(best); const r = W.routes[best]; at = r.a === at ? r.b : r.a; seen.add(at); }
      return legs;
    }
    if (agentKey === 'codex') {              // the shortest roads out (measured in degrees of arc), two of them, nearest first
      return R[c].filter((k) => W.routes[k].count >= 2).sort((p, q) => routeLen(W.routes[p]) - routeLen(W.routes[q])).slice(0, 2);
    }
    // antigravity: the long way round — the chain of up to four roads (none walked twice) that covers the most arc
    let best = [], bestLen = 0; const LC = new Map(), OC = new Map();
    const lenOf = (k) => { if (!LC.has(k)) LC.set(k, routeLen(W.routes[k])); return LC.get(k); };
    const outs = (at) => { if (!OC.has(at)) OC.set(at, R[at].filter((k) => W.routes[k].count >= 2).sort((p, q) => lenOf(q) - lenOf(p)).slice(0, 6)); return OC.get(at); };
    const walk = (at, seen, legs, len) => {
      if (len > bestLen) { bestLen = len; best = legs.slice(); }
      if (legs.length >= 4) return;
      // only the six longest usable roads out of each massif are tried: bounded at 6^4 chains, whatever the corpus size
      for (const k of outs(at)) { const r = W.routes[k]; const o = r.a === at ? r.b : r.a; if (seen.has(o)) continue; seen.add(o); legs.push(k); walk(o, seen, legs, len + lenOf(k)); legs.pop(); seen.delete(o); }
    };
    walk(c, new Set([c]), [], 0);
    return best;
  }
  function seaNear(d, skip = new Set()) {
    let b = -1, bd = Infinity;
    W.seas.forEach((s, k) => { if (skip.has(k) || s.far < 0.055 || s.span < 0.14) return; const a = angle(d, s.d); if (a < bd) { bd = a; b = k; } });
    if (b >= 0) return b;
    W.seas.forEach((s, k) => { if (skip.has(k)) return; const a = angle(d, s.d); if (a < bd) { bd = a; b = k; } });
    return b;
  }
  function seaName(agentKey, k, used = new Set()) {
    const s = W.seas[k]; const [n1, n2] = s.between; let out;
    const m1 = W.massifs[n1], m2 = W.massifs[n2];
    if (agentKey === 'codex') out = `Basin ${k + 1} · ${deg(s.far * 2)}° across`;
    else if (agentKey === 'antigravity') {
      // named for what crosses it: the kinds of relation between the two shores, most common first, never the same name twice
      const KW = ['Holding', 'Writing', 'Margins', 'Echoes', 'Citations', 'Recollection', 'Drafts', 'Guesses', 'Crossings'];
      const kb = routeBetween(n1, n2); const r = kb >= 0 ? W.routes[kb] : null; const order = r ? [...r.kinds].map((c, q) => [c, q]).filter(([c]) => c > 0).sort((p, q) => q[0] - p[0]).map(([, q]) => q) : [];
      out = null; for (const q of order) { const t = `the Strait of ${KW[q]}`; if (!used.has(t)) { out = t; break; } }
      if (!out) out = m1 && m2 && n1 !== n2 ? `the Silence between ${m1.name} and ${m2.name}` : (m1 ? `the Waters off ${m1.name}` : `the Open Sea`);
    } else {
      const w = m1 ? wordsOf(n1).kws : []; let q = (k * 3 + 1) % Math.max(1, w.length); out = `the Sea of ${ofPhrase(w[q] || (m1 ? m1.name : 'Quiet'))}`;
      for (let t = 0; used.has(out) && t < w.length; t++) out = `the Sea of ${ofPhrase(w[(q + t + 1) % w.length])}`;
    }
    used.add(out); return out;
  }
  const AG_FORMS = ['Escarpment', 'Headland', 'Bastion', 'Ridge', 'Promontory', 'Shelf', 'Divide', 'Spur'];
  function rangeName(agentKey, c) {
    const m = W.massifs[c];
    if (agentKey === 'codex') return `Survey Range ${roman(c + 1)}`;
    if (agentKey === 'antigravity') {
      const form = AG_FORMS[c % AG_FORMS.length];
      const w = wordsOf(c);
      const kw = pickCleanKeyword(w.kws, 1, { allowHyphen: false, maxWords: 3, maxLen: 22 });
      const raw = kw ? `the ${form} of ${ofPhrase(kw)}` : (w.top[0] ? `the ${form} of ${cap(w.top[0])}` : `the Seaward ${form}`);
      return guardPlaceName(raw, `the Seaward ${form}`);
    }
    const w = wordsOf(c).kws; return `the Heights of ${ofPhrase(w[0] || m.name)}`;
  }
  function noteFor(agentKey, i) {
    const n = W.g.nodes[i];
    if (agentKey === 'codex') return `${W.deg[i]} relations · entered ${n.year} · e ${W.er[i].toFixed(2)}`;
    if (agentKey === 'antigravity') { let far = -1, fa = 0; for (let q = W.off[i]; q < W.off[i + 1]; q++) { const j = W.adj[q]; const a = angle(W.dir(i), W.dir(j)); if (a > fa) { fa = a; far = j; } } return far >= 0 ? `its farthest echo is ${deg(fa)}° away, in ${W.massifs[W.cl[far]].name}` : 'it answers nothing far away'; }
    const s = ctx.sentenceOf(i); return s || `on the slopes of ${W.massifs[W.cl[i]].name}`;
  }

  // ---------------------------------------------------------------- requests (commissions): each composed from the data, in each agent's hand
  const REQUESTS = {
    present: { label: 'Present this subject', any: true },
    expedition: { label: 'Chart an expedition from here', any: true },
    strata: { label: 'Show how it was laid down', any: true },
    waters: { label: 'Name the waters around it', any: true },
    farside: { label: 'Survey the far side', any: false },
    sheet: { label: 'Publish a sheet of it', any: true },
  };
  function compose(ask, agentKey, target) {
    const ag = agentOf(agentKey); if (!ag) return [];
    const k = ag.key; const t = resolve(target); const c = t.c; const m = c >= 0 ? W.massifs[c] : null;
    if (!m) return [];
    const tgt = t.i >= 0 ? { record: W.g.nodes[t.i].id } : { massif: m.name };
    const D = (x) => ({ agent: k, ...x });
    const out = [];
    const used = new Set(G.arr.names.map((n) => n.text));
    const heading = (k === 'codex') ? 'north' : 'route';
    const look = (k === 'claude-code') ? { az: 218, alt: 11, warmth: 0.96, season: -0.15 } : (k === 'codex') ? { az: 135, alt: 42, warmth: 0.0, season: 0 } : { az: 310, alt: 34, warmth: 0.45, season: 0.1 };
    const lightReason = { 'claude-code': `Low south-west sunset rakes ${m.name} into warm relief.`, codex: 'Crisp Alpine north-west daylight across the hemisphere.', antigravity: `Warm Florentine afternoon light across the unrolled portolan sheet of ${m.name}.` }[k];
    if (ask === 'present' || ask === 'sheet') {
      const dist = k === 'codex' ? 'plate' : k === 'claude-code' ? 1.32 : 'sheet';
      if (k === 'antigravity') {
        out.push(D({ verb: 'project', params: { as: 'sheet', over: 2.2 }, reason: 'Unrolled onto Lambert’s equal-area sheet.' }));
      }
      out.push(D({ verb: 'orient', target: tgt, params: { distance: dist, heading, over: 2.8 }, reason: { 'claude-code': `Golden-hour view of ${m.name} and its sunlit straits.`, codex: `${m.name}, north up, set as a full hemisphere plate.`, antigravity: `Equal-area portolan folio centred on ${m.name}.` }[k] }));
      out.push(D({ verb: 'light', params: { ...look, over: 2 }, reason: lightReason }));
      if (k === 'claude-code') {
        out.push(D({ verb: 'atmosphere', params: { kind: 'alpenglow', over: 2.0 }, reason: `Alpenglow rim and golden sun-path across the straits around ${m.name}.` }));
      }
      if (k === 'codex') {
        out.push(D({ verb: 'plate', params: { as: 'vellum', over: 2.0 }, reason: 'Rendered as an illuminated Swiss vellum atlas plate with cerulean bathymetry.' }));
        out.push(D({ verb: 'graticule', params: { show: true }, reason: '15° graticule engraved for reading bearings.' }));
      }
      if (k === 'antigravity') {
        out.push(D({ verb: 'plate', params: { as: 'portolan', over: 2.0 }, reason: 'Full-sheet Florentine parchment portolan chart with verdigris sea, 16-wind rhumb rose and engraved degree-scale border.' }));
        out.push(D({ verb: 'raise', target: tgt, params: { by: 1.6 }, reason: `${m.name} should stand taller than its neighbours.` }));
        out.push(D({ verb: 'exaggerate', params: { factor: 1.6, over: 1.5 }, reason: 'Stood vertical relief up ×1.6 so lower terraces read clearly on the flat folio.' }));
      }
      // the neighbours that matter, by relations
      const nb = W.routesOfMassif[c].map((q) => W.routes[q]).sort((p, q) => q.count - p.count).slice(0, k === 'codex' ? 0 : 2);
      if (k === 'claude-code' && nb.length) {
        const folds = W.massifs.filter((o) => o.c !== c && !nb.some((r) => r.a === o.c || r.b === o.c) && angle(o.dir, m.dir) < 1.0).map((o) => o.c).slice(0, 6);
        if (folds.length) out.push(D({ verb: 'fold', target: { massifs: folds.map((q) => W.massifs[q].name) }, params: { over: 1.2 }, reason: `Unconnected neighbours veiled in twilight mist.` }));
      }
      out.push(D({ verb: 'promote', target: { massif: m.name }, params: {}, reason: { 'claude-code': `${m.name} foregrounded; the rest recedes.`, codex: `${m.name} lettered one size larger.`, antigravity: `${m.name} and its roads foregrounded.` }[k] }));
      out.push(D({ verb: 'name', target: { massif: m.name }, params: { kind: 'range', text: rangeName(k, c) }, reason: { 'claude-code': 'Named from her recurring words here.', codex: 'Named by its survey rank.', antigravity: 'Named from its own literary seam.' }[k] }));
      const sk = seaNear(m.dir); if (sk >= 0) out.push(D({ verb: 'name', target: { sea: sk }, params: { kind: 'sea', text: seaName(k, sk, used) }, reason: 'Nearest unnamed open water.' }));
      if (t.i >= 0) out.push(D({ verb: 'annotate', target: tgt, params: { text: noteFor(k, t.i) }, reason: 'Marginal note on this record.' }));
      if (ask === 'sheet') out.push(D({ verb: 'publish', params: { title: sheetTitle(k, c) }, reason: 'Saved as a titled sheet.' }));
    } else if (ask === 'expedition') {
      const legs = expedition(k, c);
      out.push(D({ verb: 'orient', target: { massif: m.name }, params: { distance: k === 'antigravity' ? 'orbit' : 1.22, heading: k === 'codex' ? 'north' : 'route', over: 2.8 }, reason: 'Start of the expedition.' }));
      if (k === 'claude-code') {
        out.push(D({ verb: 'atmosphere', params: { kind: 'nocturne', over: 2.0 }, reason: 'Lantern-lit nocturne: 2025–26 writing lights guide the crossing.' }));
        out.push(D({ verb: 'light', params: { az: 195, alt: 4, warmth: 0.85, season: -0.1, over: 1.8 }, reason: 'Low twilight rim across the expedition route.' }));
      }
      if (k === 'codex') {
        out.push(D({ verb: 'atmosphere', params: { kind: 'frost', over: 2.0 }, reason: 'Arctic hydrographic survey light with glacial bathymetry.' }));
        out.push(D({ verb: 'light', params: { az: 135, alt: 38, warmth: 0.0, season: 0.2, over: 1.8 }, reason: 'Crisp polar daylight over the survey legs.' }));
        out.push(D({ verb: 'graticule', params: { show: true }, reason: 'Graticule for measuring legs.' }));
      }
      if (k === 'antigravity') {
        out.push(D({ verb: 'plate', params: { as: 'copperplate', over: 2.0 }, reason: 'Smoked copperplate mezzotint with burin-hatched pewter sea and brass astrolabe bezel.' }));
        out.push(D({ verb: 'light', params: { az: 245, alt: 20, warmth: 0.22, season: -0.1, over: 1.8 }, reason: 'Raking chiaroscuro side-light sculpting the crossing.' }));
        out.push(D({ verb: 'graticule', params: { show: true }, reason: 'Antique-brass 15° graticule engraved across the copperplate.' }));
        out.push(D({ verb: 'exaggerate', params: { factor: 1.5, over: 1.4 }, reason: 'Stood relief up ×1.5 for mezzotint depth.' }));
      }
      if (legs.length) {
        const ends = [c]; let at = c; for (const q of legs) { const r = W.routes[q]; const from = k === 'codex' ? c : at; at = r.a === from ? r.b : r.a; ends.push(at); }
        const title = k === 'codex' ? `Survey from Range ${roman(c + 1)}: ${legs.map((q, j) => `${deg(routeLen(W.routes[q]))}° to ${W.massifs[ends[j + 1]].name}`).join(', ')}` : k === 'antigravity' ? `The long way round: ${m.name} to ${W.massifs[at].name}` : `The Road of ${ofPhrase(pickCleanKeyword(wordsOf(c).kws, 2, { allowHyphen: true, maxWords: 3 }) || m.name)}`;
        out.push(D({ verb: 'ink', target: { massif: m.name }, params: { legs, title, over: 4 }, reason: { 'claude-code': `Heaviest road at each fork.`, codex: `Two shortest roads out of ${m.name}.`, antigravity: `Longest road chain to ${W.massifs[at].name}.` }[k] }));
        const stops = (k === 'antigravity' ? ends.filter((_, q) => q === 0 || q === ends.length - 1) : ends).slice(0, 4).map((q) => ({ massif: W.massifs[q].name }));
        out.push(D({ verb: 'tour', params: { stops, distance: k === 'antigravity' ? 'orbit' : 1.18, dwell: 2.2 }, reason: 'Walked stop by stop.' }));
        // the pass on the first leg, named
        const r0 = W.routes[legs[0]];
        if (r0.pass) {
          const pk = pickCleanKeyword(wordsOf(r0.b).kws, 1, { allowHyphen: false, maxWords: 2, maxLen: 18 });
          out.push(D({ verb: 'name', target: { dir: r0.pass.d }, params: { kind: 'pass', text: k === 'codex' ? `Pass · e ${r0.pass.e.toFixed(2)}` : k === 'antigravity' ? 'the Low Door' : `the ${cap(bare(pk || 'High'))} Pass` }, reason: `Lowest pass between ${W.massifs[r0.a].name} and ${W.massifs[r0.b].name}.` }));
        }
      }
    } else if (ask === 'strata') {
      out.push(D({ verb: 'orient', target: tgt, params: { distance: k === 'codex' ? 'region' : 'ground', heading: k === 'antigravity' ? 'sun' : heading, over: 3.5 }, reason: { 'claude-code': 'Ground view showing the strata cliffs.', codex: 'Region view of every layer.', antigravity: 'Looking into the sun to silhouette layers.' }[k] }));
      out.push(D({ verb: 'light', params: { ...(k === 'codex' ? { az: 135, alt: 40, warmth: 0.0, season: 0.15 } : look), over: 1.5 }, reason: lightReason }));
      if (k === 'claude-code') out.push(D({ verb: 'atmosphere', params: { kind: 'alpenglow', over: 1.6 }, reason: 'Warm sunset light along the cliff strata.' }));
      if (k === 'codex') out.push(D({ verb: 'atmosphere', params: { kind: 'frost', over: 1.6 }, reason: 'Crisp polar clarity across every annual band.' }));
      if (k === 'antigravity') {
        out.push(D({ verb: 'plate', params: { as: 'copperplate', over: 1.8 }, reason: 'Smoked copperplate chiaroscuro engraving across the rising strata.' }));
        out.push(D({ verb: 'exaggerate', params: { factor: 1.8, over: 1.5 }, reason: 'Stood up to separate thin years.' }));
      }
      out.push(D({ verb: 'years', params: { from: 2011, to: 2026, over: k === 'codex' ? 8 : 12 }, reason: W.isLive ? { 'claude-code': `${m.name} rising through the archive.`, codex: 'Steady sweep across the archive.', antigravity: 'The archive in one sweep.' }[k] : { 'claude-code': `${m.name} rising from 2011 to 2026.`, codex: '2011 to 2026 at a steady rate.', antigravity: 'Sixteen years in one sweep.' }[k] }));
      if (t.i >= 0) out.push(D({ verb: 'annotate', target: tgt, params: { text: `laid down in ${W.g.nodes[t.i].year}` }, reason: 'The year this record was laid down.' }));
    } else if (ask === 'waters') {
      out.push(D({ verb: 'orient', target: tgt, params: { distance: 'orbit', heading, over: 3 }, reason: 'Far enough to frame the surrounding water.' }));
      const skip = new Set(); let d = m.dir;
      for (let s = 0; s < (k === 'codex' ? 4 : 3); s++) { const sk = seaNear(d, skip); if (sk < 0) break; skip.add(sk); out.push(D({ verb: 'name', target: { sea: sk }, params: { kind: 'sea', text: seaName(k, sk, used) }, reason: 'Unnamed open water.' })); }
      if (k === 'claude-code') {
        out.push(D({ verb: 'atmosphere', params: { kind: 'alpenglow', over: 2 }, reason: 'Golden sunset shimmer across the surrounding straits.' }));
        out.push(D({ verb: 'light', params: { az: 210, alt: 12, warmth: 0.95, season: -0.1, over: 2 }, reason: 'Late sunset on the water.' }));
      }
      if (k === 'codex') {
        out.push(D({ verb: 'plate', params: { as: 'vellum', over: 2 }, reason: 'Admiralty bathymetric chart of the basins.' }));
        out.push(D({ verb: 'graticule', params: { show: true }, reason: '15° graticule across the basins.' }));
      }
      if (k === 'antigravity') {
        out.push(D({ verb: 'project', params: { as: 'sheet', over: 2.0 }, reason: 'Unrolled onto a portolan sea-chart.' }));
        out.push(D({ verb: 'plate', params: { as: 'portolan', over: 2.0 }, reason: 'Florentine verdigris portolan chart framing the surrounding straits.' }));
      }
    } else if (ask === 'farside') {
      const anti = scl(m.dir, -1);
      out.push(D({ verb: 'orient', target: { dir: anti }, params: { distance: 'orbit', heading: k === 'codex' ? 'north' : 'keep', over: 4 }, reason: `Hemisphere opposite ${m.name}.` }));
      const skip = new Set(); for (let s = 0; s < 2; s++) { const sk = seaNear(anti, skip); if (sk < 0) break; skip.add(sk); out.push(D({ verb: 'name', target: { sea: sk }, params: { kind: 'sea', text: seaName(k, sk, used) }, reason: 'Open water on the far side.' })); }
      const fm = nearestMassif(anti); out.push(D({ verb: 'name', target: { massif: W.massifs[fm].name }, params: { kind: 'range', text: rangeName(k, fm) }, reason: `Land antipodal to ${m.name}.` }));
      if (k === 'claude-code') out.push(D({ verb: 'atmosphere', params: { kind: 'nocturne', over: 2 }, reason: 'Far hemisphere by lantern-lit nocturne.' }));
      if (k === 'codex') {
        out.push(D({ verb: 'plate', params: { as: 'vellum', over: 2 }, reason: 'Antipodal hemisphere engraved as a matching vellum plate.' }));
        out.push(D({ verb: 'graticule', params: { show: true }, reason: '15° graticule on the antipodal plate.' }));
      }
      if (k === 'antigravity') {
        out.push(D({ verb: 'plate', params: { as: 'copperplate', over: 2.0 }, reason: 'Antipodal hemisphere engraved as a smoked copperplate orrery.' }));
        out.push(D({ verb: 'graticule', params: { show: true }, reason: 'Antique-brass 15° graticule on the antipodal plate.' }));
        out.push(D({ verb: 'exaggerate', params: { factor: 1.5, over: 1.4 }, reason: 'Stood antipodal relief up ×1.5.' }));
      }
      out.push(D({ verb: 'light', params: { ...(k === 'antigravity' ? { az: 245, alt: 20, warmth: 0.22, season: -0.1 } : k === 'claude-code' ? { az: 200, alt: 4, warmth: 0.85, season: 0 } : look), over: 2 }, reason: k === 'antigravity' ? 'Raking chiaroscuro side-light across the antipodal copperplate.' : lightReason }));
    }
    return out;
  }
  function sheetTitle(k, c) { const m = W.massifs[c]; return k === 'codex' ? `Sheet ${c + 1}: ${m.name} and environs, north up` : k === 'antigravity' ? `${m.name}, unrolled` : `${m.name} in a low sun`; }

  // ---------------------------------------------------------------- the executor
  // runs a list of directives in order as one undoable batch; returns a promise.
  function startBatch(items) {
    return { id: ++G.batchSeq, before: clone(G.arr), cam: ctx.camState(), logLen: G.log.length, sheetsLen: G.sheets.length, agent: null, firstSay: '', applied: 0, movedCam: false, changedYear: false, changedProj: false, pushed: false };
  }
  function cancelJobs() {
    if (G.running) { const j = G.running; G.running = null; j.done && j.done(j.results || []); }
    while (G.queue.length) { const j = G.queue.shift(); j.done && j.done(j.results || []); }
    ctx.cancel();
  }
  function direct(list, opts = {}) {
    if (!Array.isArray(list)) list = [list];
    const items = list.map(normalise);
    if (opts.instant) {
      cancelJobs();
      const batch = startBatch(items);
      const results = [];
      for (const d of items) results.push(apply(d, opts, batch));
      ctx.fadeAll(0);
      changed();
      return Promise.resolve(results);
    }
    const job = { list: items, opts, k: 0, batch: null };
    return new Promise((resolveJob) => { job.done = resolveJob; G.queue.push(job); if (!G.running) next(); });
  }
  function normalise(x) { const d = { agent: x.agent || 'claude-code', verb: String(x.verb || '').toLowerCase(), target: x.target || {}, params: x.params || {}, reason: x.reason || '' }; return d; }
  function next() {
    if (G.running && G.running.k < G.running.list.length) return runOne(G.running);
    if (G.running) { const j = G.running; G.running = null; changed(); j.done(j.results || []); }
    if (G.queue.length) { G.running = G.queue.shift(); G.running.results = []; G.running.batch = startBatch(G.running.list); runOne(G.running); }
  }
  function runOne(job) {
    if (!job.batch) job.batch = startBatch(job.list);
    const d = job.list[job.k++];
    const res = apply(d, job.opts, job.batch);
    job.results.push(res);
    changed();
    const hold = res.wait || 0;
    ctx.after(hold, next, 'agent');
  }
  function describeTarget(t) { const r = resolve(t); return r.what; }
  function apply(d, opts, batch) {
    const ag = agentOf(d.agent);
    const camBefore = ctx.camState();
    const entry = { d, agent: ag ? ag.key : d.agent, at: Date.now(), before: clone(G.arr), cam: camBefore, proposal: !!opts.proposal, batchId: batch ? batch.id : 0 };
    const instant = !!opts.instant;
    const fast = instant || REDUCED;   // under reduced motion or instant replay, a performance is a cut or a short fade
    const over = (s) => (instant ? 0 : fast ? 0.25 : Math.max(0, +s || 0));
    let wait = 0, ok = true, why = '';
    if (!ag) { ok = false; why = `No such agent “${d.agent}”.`; }
    else if (REFUSED[d.verb]) { ok = false; why = REFUSED[d.verb]; }
    else if (!VERBS[d.verb]) { ok = false; why = `“${d.verb}” is not in the vocabulary.`; }
    const p = d.params, a = G.arr;
    if (ok && !G.baseCam && !G.batches.length) G.baseCam = clone(batch ? batch.cam : camBefore);
    if (ok) switch (d.verb) {
      case 'frame':
      case 'orient': { const t = resolve(d.target); const dist = p.distance ?? 'region'; wait = ctx.orient(t, dist, p.heading || 'keep', over(p.over ?? 2.5), ag.key); entry.say = `${d.verb === 'frame' ? 'framed' : 'turned the world to'} ${t.what}, at ${typeof dist === 'number' ? 'distance ' + dist : dist}${p.heading && p.heading !== 'keep' ? ', heading ' + p.heading : ''}`; break; }
      case 'tour': { const stops = (p.stops || []).map((s) => resolve(s)).filter((s) => s); wait = ctx.tour(stops, p.distance || 'region', instant ? 0 : fast ? 0.6 : (p.dwell ?? 2.5), fast, instant); entry.say = `toured ${stops.map((s) => s.what).join(', then ')}`; break; }
      case 'wait': wait = instant ? 0 : fast ? Math.min(0.5, +p.s || 0) : (+p.s || 0); entry.say = `waited ${wait.toFixed(1)} s`; entry.quiet = true; break;
      case 'years': { const from = +p.from || 2011, to = +p.to || 2026; wait = ctx.years(from, to, fast ? 0 : (p.over ?? 10)); entry.say = fast ? `showed the land as it stood in ${to} (the years cut, motion reduced)` : `let the years rise from ${from} to ${to}`; break; }
      case 'light': { a.light = { az: num(p.az, a.light.az), alt: Math.max(-12, Math.min(88, num(p.alt, a.light.alt))), warmth: Math.max(0, Math.min(1, num(p.warmth, a.light.warmth))), season: Math.max(-1, Math.min(1, num(p.season, a.light.season))) }; a.lightBy = ag.key; ctx.fade('light', over(p.over ?? 1.5)); entry.say = `set the sun ${a.light.alt.toFixed(0)}° ${a.light.alt < 0 ? 'below' : 'above'} the horizon from the ${compass(a.light.az)}${a.light.warmth > 0.6 ? ', warm' : a.light.warmth < 0.1 ? ', white' : ''}${Math.abs(a.light.season) > 0.1 ? `, season toward the ${a.light.season > 0 ? 'north' : 'south'}` : ''}`; break; }
      case 'atmosphere': {
        const VALID = ['clear', 'alpenglow', 'nocturne', 'frost', 'eclipse'];
        const kind = String(p.kind || 'clear').toLowerCase();
        if (!VALID.includes(kind)) { ok = false; why = `Unknown atmosphere “${kind}”.`; break; }
        a.atmo = kind; a.atmoBy = kind === 'clear' ? null : ag.key;
        if (kind !== 'clear') { a.plate = 'cosmos'; a.plateBy = null; }
        ctx.fade('mood', over(p.over ?? 1.8));
        const desc = { clear: 'returned the sky and air to clear daylight', alpenglow: 'shifted the whole world into golden-hour alpenglow with a sunlit amber sea-path', nocturne: 'shifted the whole world into a lantern-lit nocturne', frost: 'shifted the whole world into Arctic polar survey light', eclipse: 'shifted the whole world into amethyst eclipse twilight' }[kind];
        entry.say = desc; break;
      }
      case 'plate': {
        const VALID_PLATES = ['cosmos', 'vellum', 'portolan', 'copperplate'];
        const as = String(p.as || 'cosmos').toLowerCase();
        if (!VALID_PLATES.includes(as)) { ok = false; why = `Unknown plate “${as}”.`; break; }
        a.plate = as; a.plateBy = as === 'cosmos' ? null : ag.key;
        if (as !== 'cosmos') { a.atmo = 'clear'; a.atmoBy = null; }
        ctx.fade('mood', over(p.over ?? 1.8));
        const pDesc = {
          cosmos: 'returned the world to starlit space',
          vellum: 'set the hemisphere as an illuminated Swiss vellum atlas plate with cerulean bathymetry',
          portolan: 'set the world as a full-sheet Florentine portolan chart with verdigris sea, 16-wind rhumb rose and engraved degree-scale border',
          copperplate: 'set the hemisphere as a smoked copperplate mezzotint with burin-hatched pewter sea and brass astrolabe bezel',
        }[as];
        entry.say = pDesc; break;
      }
      case 'project': { const as = p.as === 'sheet' ? 'sheet' : 'globe'; a.projection = as; a.projBy = ag.key; ctx.clearOwnerProjection && ctx.clearOwnerProjection(); ctx.setWantSheet && ctx.setWantSheet(as === 'sheet'); ctx.fade('morph', over(p.over ?? 2)); entry.say = as === 'sheet' ? 'unrolled the world onto Lambert’s equal-area sheet about the place in view' : 'rolled the sheet back into a globe'; break; }
      case 'exaggerate': { const f = Math.max(0.5, Math.min(3, num(p.factor, 1))); a.exag = f; a.exagBy = f === 1 ? null : ag.key; ctx.fade('exag', over(p.over ?? 1.2)); entry.say = f === 1 ? 'returned the land to its true vertical scale' : `stood the land up ×${f} (the legend says so)`; entry.encoding = true; break; }
      case 'graticule': { a.grat = p.show !== false; a.gratBy = a.grat ? ag.key : null; entry.say = a.grat ? 'engraved the 15° graticule' : 'lifted the graticule'; break; }
      case 'fold': { const list = (d.target.massifs || [d.target.massif]).map(massifIndex).filter((c) => c >= 0); for (const c of list) a.fold[c] = ag.key; a.foldBy = ag.key; ctx.fade('fold', over(p.over ?? 1)); entry.say = `set aside ${list.map((c) => W.massifs[c].name).join(', ')} as unsurveyed ground`; if (!list.length) { ok = false; why = 'no such massif'; } break; }
      case 'unfold': { a.fold = {}; ctx.fade('fold', over(p.over ?? 1)); entry.say = 'brought every massif back into the survey'; break; }
      case 'promote': { const c = massifIndex(d.target.massif); if (c < 0) { ok = false; why = 'no such massif'; break; } a.promote = c; a.promoteBy = ag.key; entry.say = `lettered ${W.massifs[c].name} as the subject`; break; }
      case 'name': {
        const kind = p.kind || (d.target.sea !== undefined ? 'sea' : 'range'); const t = resolve(d.target); const text = String(p.text || '').slice(0, 60);
        if (!text) { ok = false; why = 'a name needs text'; break; }
        if (kind === 'sea' && eFast(W, t.d) >= W.seaLevel * 0.9) { ok = false; why = 'that place is land; a sea can only be named where nothing has been written'; break; }
        let seaObj = t.sea !== undefined ? W.seas[t.sea] : null;
        if (kind === 'sea' && !seaObj) {
          let best = null, bd = 0.25;
          for (const s of W.seas) { const a0 = angle(s.d, t.d); if (a0 < bd) { bd = a0; best = s; } }
          seaObj = best;
        }
        a.names = a.names.filter((n) => !(n.kind === kind && angle(n.d, t.d) < 0.02));
        a.names.push({ kind, d: t.d, text, agent: ag.key, c: t.c, axis: seaObj ? seaObj.axis : null, elong: seaObj ? seaObj.elong : 1, span: seaObj ? seaObj.span : 0 });
        entry.say = `named ${kind === 'sea' ? 'the open water' : kind === 'pass' ? 'the pass' : t.what} “${text}”`; break;
      }
      case 'ink': {
        const legs = (p.legs || []).map(Number);
        const bad = legs.filter((k) => !W.routes[k]);
        if (!legs.length || bad.length) { ok = false; why = 'an expedition may only follow routes that exist on the record'; break; }
        a.inks.push({ legs, title: String(p.title || 'An expedition').slice(0, 80), agent: ag.key, t0: ctx.now(), over: over(p.over ?? 3) });
        wait = over(p.over ?? 3) * 0.6;
        entry.say = `inked an expedition, “${p.title || 'untitled'}”, over ${legs.length} real ${legs.length === 1 ? 'road' : 'roads'} (${legs.reduce((s, k) => s + W.routes[k].count, 0)} relations)`; break;
      }
      case 'annotate': { const t = resolve(d.target); a.notes.push({ d: t.d, i: t.i, text: String(p.text || '').slice(0, 140), agent: ag.key }); entry.say = `noted at ${t.what}: “${String(p.text || '').slice(0, 60)}${String(p.text || '').length > 60 ? '…' : ''}”`; break; }
      case 'publish': { const title = String(p.title || 'Untitled sheet').slice(0, 80); const dt = W.isLive ? ((window.ALEXANDRIA && window.ALEXANDRIA.meta && window.ALEXANDRIA.meta.today) || new Date().toISOString().slice(0, 10)) : '19 Dec 2026'; const sh = { title, agent: ag.key, arr: clone(a), cam: ctx.camState(), date: dt, n: G.log.filter((e) => e.ok && !e.d.verb.match(/^(wait|publish)$/)).length + 1 }; G.sheets.push(sh); a.sheet = { title, agent: ag.key, n: G.sheets.length, date: dt }; saveViews(); entry.say = `published Sheet ${roman(G.sheets.length)}: “${title}”`; break; }
    }
    if (ok && !entry.quiet) {
      a.n = (a.n || 0) + 1; a.by = ag.key;
      if (batch) {
        batch.applied++;
        if (!batch.agent) batch.agent = ag.key;
        if (!batch.firstSay) batch.firstSay = entry.say || d.verb;
        if (d.verb === 'orient' || d.verb === 'frame' || d.verb === 'tour') batch.movedCam = true;
        if (d.verb === 'years') batch.changedYear = true;
        if (d.verb === 'project') batch.changedProj = true;
        if (!batch.pushed) { batch.pushed = true; G.batches.push(batch); }
      }
    }
    entry.ok = ok; entry.why = why;
    if (!ok) entry.say = `asked to ${d.verb} ${d.target && Object.keys(d.target).length ? describeTarget(d.target) : ''} — refused: ${why}`;
    G.log.push(entry);
    if (!ok) ctx.refused(entry);
    return { ok, why, wait: instant ? 0 : (ok ? wait : (fast ? 0.2 : 0.8)) };
  }
  const num = (v, dflt) => (v === undefined || v === null || isNaN(+v) ? dflt : +v);
  const compass = (az) => ['east', 'north-east', 'north', 'north-west', 'west', 'south-west', 'south', 'south-east'][Math.round((((az % 360) + 360) % 360) / 45) % 8];
  const roman = (n) => {
    if (n <= 0 || n > 50) return String(n);
    const tbl = [[50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
    let r = '', x = n;
    for (const [v, s] of tbl) while (x >= v) { r += s; x -= v; }
    return r;
  };

  // ---------------------------------------------------------------- the errata: step back (one whole request batch), keep, revert, JSON
  function stepBack(opts = {}) {
    if (G.running || G.queue.length) cancelJobs();
    const b = G.batches.pop();
    if (!b) return null;
    G.log.length = Math.min(G.log.length, b.logLen);
    G.sheets.length = Math.min(G.sheets.length, b.sheetsLen);
    if (G.proposal && G.log.length <= G.proposal.logLen) G.proposal = null;
    ctx.clearFlash && ctx.clearFlash();
    if (!G.batches.length) {
      const restore = G.baseCam || b.cam;
      G.arr = ARR0(); G.log = []; G.sheets = []; G.proposal = null; G.baseCam = null;
      ctx.clearUntouched && ctx.clearUntouched();
      ctx.cancel();
      ctx.fadeAll(opts.instant ? 0 : REDUCED ? 0.15 : 0.55);
      if (restore) ctx.restoreCam(restore, !!opts.instant);
    } else {
      G.arr = clone(b.before);
      ctx.cancel();
      ctx.fadeAll(opts.instant ? 0 : REDUCED ? 0.15 : 0.55);
      ctx.restoreCam(b.cam, !!opts.instant);
    }
    const ag = agentOf(b.agent);
    const say = b.applied > 1 ? `${ag ? ag.name + '’s ' : ''}request (${b.applied} directives)` : (b.firstSay || 'last request');
    changed();
    return { agent: b.agent, say, applied: b.applied };
  }
  function revertAll(opts = {}) {
    const first = G.batches[0] || G.log.find((e) => !e.quiet);
    const restore = G.baseCam || (first && first.cam) || null;
    cancelJobs();
    G.arr = ARR0(); G.log = []; G.batches = []; G.sheets = []; G.proposal = null; G.baseCam = null;
    ctx.clearUntouched && ctx.clearUntouched();
    ctx.clearFlash && ctx.clearFlash();
    ctx.fadeAll(opts.instant ? 0 : REDUCED ? 0.15 : 0.6);
    if (restore) ctx.restoreCam(restore, !!opts.instant);
    else ctx.clearOwnerProjection && ctx.clearOwnerProjection();
    changed();
  }
  function keep(name) { const dt = W.isLive ? ((window.ALEXANDRIA && window.ALEXANDRIA.meta && window.ALEXANDRIA.meta.today) || new Date().toISOString().slice(0, 10)) : '19 Dec 2026'; const v = { name: String(name || `View ${G.views.length + 1}`).slice(0, 60), arr: clone(G.arr), cam: ctx.camState(), agent: G.arr.by, at: dt }; G.views.push(v); saveViews(); changed(); return v; }
  function openView(v) { G.arr = clone(v.arr); ctx.fadeAll(REDUCED ? 0.2 : 1); ctx.restoreCam(v.cam); changed(); }
  function json() { return JSON.stringify(G.log.map((e) => e.d), null, 2); }
  function loadViews() { try { return JSON.parse(localStorage.getItem('planet.views') || '[]'); } catch (e) { return []; } }
  function saveViews() { try { localStorage.setItem('planet.views', JSON.stringify(G.views.slice(-20))); } catch (e) { /* storage unavailable: views last for the visit */ } }

  // ---------------------------------------------------------------- proposals (ambient initiative): previewed, marked, kept or dismissed — never silent
  function propose(agentKey, ask, target, why) {
    if (G.proposal) dismiss();
    const list = compose(ask, agentKey, target).filter((d) => d.verb !== 'publish' && d.verb !== 'years');
    const p = { agent: agentKey, ask, list, why, before: clone(G.arr), cam: ctx.camState(), logLen: G.log.length, batchesLen: G.batches.length };
    G.proposal = p; changed();
    return direct(list, { proposal: true });
  }
  function keepProposal() { const p = G.proposal; if (!p) return; G.proposal = null; for (const e of G.log.slice(p.logLen)) e.proposal = false; changed(); }
  function dismiss() { const p = G.proposal; if (!p) return; G.proposal = null; cancelJobs(); G.arr = p.before; G.log.length = p.logLen; G.batches.length = Math.min(G.batches.length, p.batchesLen ?? G.batches.length); if (!G.batches.length) G.baseCam = null; ctx.fadeAll(REDUCED ? 0.2 : 0.8); ctx.restoreCam(p.cam); changed(); }

  // ---------------------------------------------------------------- the brief: what the model is given (live)
  function brief() {
    const yk = ctx.yearIndex(); const h = ctx.here(); const L = [];
    const pct = Math.round(W.landShare * 100);
    const fmtYr = (y) => (typeof y === 'number' && y < 0 ? `${Math.abs(y)} BC` : String(y));
    const yrSpan = W.isLive
      ? (W.N > 0 && W.g.stats && W.g.stats.yearRange ? ` · ${fmtYr(W.g.stats.yearRange[0])}${W.g.stats.yearRange[0] !== W.g.stats.yearRange[1] ? '–' + fmtYr(W.g.stats.yearRange[1]) : ''}` : '')
      : ` · 2011–${Math.min(2026, Math.floor(S.year))} shown`;
    L.push(`WORLD   ${W.N} records · ${W.E} relations · ${W.C} massifs${yrSpan}`);
    L.push(`LAND    ${pct}% of the globe · sea where nothing is written (e < ${W.seaLevel.toFixed(2)}) · height = √(records/ref)`);
    L.push(`VIEW    ${ctx.band()} · over ${h.c >= 0 && W.massifs[h.c] ? W.massifs[h.c].name : 'open water'} · ${S.morph > 0.5 ? 'unrolled sheet' : 'globe'} · D ${ctx.cam().D.toFixed(3)} · ${ctx.latlon(h.d)}`);
    const vis = ctx.visibleMassifs();
    L.push(`IN VIEW ${vis.length} massifs: ${vis.slice(0, 8).map((c) => `${W.massifs[c].name} ${W.massifYear[c][yk]}`).join(', ')}${vis.length > 8 ? ', …' : ''}`);
    if (S.selected >= 0) { const i = S.selected, n = W.g.nodes[i]; L.push(`HELD    “${n.label}” · ${n.type} · ${n.year} · ${W.deg[i]} relations · ${W.real[i] ? 'real' : 'generated'} · in ${W.massifs[W.cl[i]].name}`); }
    L.push('MASSIFS (records · roads · crest · facing the eye)');
    const ms = W.massifs.slice().sort((p, q) => q.count - p.count).slice(0, 10);
    for (const m of ms) L.push(`  ${m.name.padEnd(22).slice(0, 22)} ${String(W.massifYear[m.c][yk]).padStart(5)} · ${String(W.routesOfMassif[m.c].length).padStart(2)} · ${m.top.e.toFixed(2)} · ${vis.includes(m.c) ? 'yes' : 'no'}`);
    L.push(`ROADS   ${W.routes.length}; heaviest: ${W.routes.slice(0, 3).map((r) => `${W.massifs[r.a].name}–${W.massifs[r.b].name} ${r.count}`).join(', ')}`);
    L.push(`SEAS    ${W.seas.length} open waters, ${G.arr.names.filter((n) => n.kind === 'sea').length} named`);
    const a = G.arr;
    L.push(`ARRANGED ${a.by ? 'by ' + agentOf(a.by).name + ', ' + a.n + ' directives' : 'by no one (as the record stands)'} · sun ${a.light.alt.toFixed(0)}°/${compass(a.light.az)} · ×${a.exag} · ${a.projection}${a.plate && a.plate !== 'cosmos' ? ' · ' + a.plate + ' plate' : ''}${a.atmo && a.atmo !== 'clear' ? ' · ' + a.atmo : ''}${a.grat ? ' · graticule' : ''}`);
    L.push(`         names ${a.names.length} · inks ${a.inks.length} · notes ${a.notes.length} · folded ${Object.keys(a.fold).length}${a.promote >= 0 ? ' · subject ' + W.massifs[a.promote].name : ''}`);
    L.push(`VERBS   ${Object.keys(VERBS).join(' ')}`);
    L.push(`REFUSED ${Object.keys(REFUSED).join(' ')} (heights are counts, places are relations)`);
    return L.join('\n');
  }

  return {
    G, get arr() { return G.arr; }, set arr(v) { G.arr = v; }, direct, compose, REQUESTS, stepBack, revertAll, keep, openView, json, propose, keepProposal, dismiss, brief, resolve,
    on(f) { G.listeners.add(f); }, roman, compass,
  };
}

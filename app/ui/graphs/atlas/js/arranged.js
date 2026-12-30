/* Agent arrangements for the Atlas: all ten vocabulary verbs (`gather`, `colour`, `light`, `point`,
   `shut`, `open`, `go`, `only`, `ring`, `untouched`), signed by agent, with one Step back per batch. */

const mix = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t);

export const ATLAS_VERBS = new Set([
  'gather', 'colour', 'light', 'point', 'shut', 'open', 'go', 'only', 'ring', 'untouched',
]);

// Reference hue targets used to pick the nearest hue from each theme's own 7 `look.hues` (dress.js).
const PIGMENT_TARGETS = {
  ochre: [0.78, 0.58, 0.22],
  verdigris: [0.18, 0.62, 0.56],
  cobalt: [0.22, 0.42, 0.80],
  carmine: [0.78, 0.22, 0.30],
  slate: [0.46, 0.54, 0.64],
  plum: [0.56, 0.32, 0.64],
  olive: [0.46, 0.58, 0.24],
};
const PIGMENT_NAMES = Object.keys(PIGMENT_TARGETS);
export const PIGMENTS = new Set(['agent', ...PIGMENT_NAMES, 'none']);

const AGENT_RGB_DAY = {
  claude: [0.66, 0.27, 0.17],
  codex: [0.18, 0.44, 0.38],
  antigravity: [0.28, 0.34, 0.68],
};
const AGENT_RGB_NIGHT = {
  claude: [0.93, 0.58, 0.44],
  codex: [0.47, 0.83, 0.74],
  antigravity: [0.64, 0.71, 0.98],
};

const normAgent = raw => {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'claude' || s === 'claude-code') return 'claude';
  if (s === 'codex') return 'codex';
  if (s === 'antigravity') return 'antigravity';
  return 'claude';
};

function rgbToHueSat([r, g, b]) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const s = max > 1e-5 ? d / max : 0;
  let h = 0;
  if (d > 1e-5) {
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  return [h, s, (max + min) / 2];
}

function pigmentDistance(a, b) {
  const [ha, sa] = rgbToHueSat(a), [hb, sb] = rgbToHueSat(b);
  const dh = Math.min(Math.abs(ha - hb), 1 - Math.abs(ha - hb));
  const dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];
  return dh * 2.4 + Math.abs(sa - sb) * 0.6 + Math.hypot(dr, dg, db) * 0.5;
}

const themePigmentCache = new WeakMap();
function themePigmentMap(hues) {
  if (themePigmentCache.has(hues)) return themePigmentCache.get(hues);
  // Assign each of the 7 named pigments to its nearest distinct hue from the theme's own `look.hues`.
  const pairs = [];
  for (const name of PIGMENT_NAMES) {
    const ref = PIGMENT_TARGETS[name];
    for (let i = 0; i < hues.length; i++) {
      pairs.push({ name, idx: i, dist: pigmentDistance(ref, hues[i]) });
    }
  }
  pairs.sort((a, b) => a.dist - b.dist);
  const out = Object.create(null);
  const usedIdx = new Set();
  for (const p of pairs) {
    if (out[p.name] || usedIdx.has(p.idx)) continue;
    out[p.name] = hues[p.idx];
    usedIdx.add(p.idx);
  }
  // Fallback if a theme ever defines fewer than 7 hues: pick nearest without uniqueness constraint.
  for (const name of PIGMENT_NAMES) {
    if (out[name]) continue;
    let best = hues[0], bestD = Infinity;
    for (const h of hues) {
      const d = pigmentDistance(PIGMENT_TARGETS[name], h);
      if (d < bestD) { bestD = d; best = h; }
    }
    out[name] = best;
  }
  themePigmentCache.set(hues, out);
  return out;
}

export function pigmentRgb(name, agent, look) {
  const night = Boolean(look && look.night);
  if (name === 'agent') {
    const a = normAgent(agent);
    return (night ? AGENT_RGB_NIGHT[a] : AGENT_RGB_DAY[a]) || (look && look.accent) || [0.66, 0.27, 0.17];
  }
  if (!PIGMENT_TARGETS[name]) return null;
  if (look && Array.isArray(look.hues) && look.hues.length > 0) {
    return themePigmentMap(look.hues)[name];
  }
  return PIGMENT_TARGETS[name];
}

function emptyState() {
  return {
    landColours: new Map(), // landIdx -> { colour, by }
    nodeColours: new Map(), // nodeIdx -> { colour, by }
    lit: null, // Set<nodeIdx> | null
    only: null, // Set<nodeIdx> | null
    shut: new Set(), // Set<landIdx>
    gathers: [], // [{ name, nodes: number[], by }]
    points: [], // [{ node?, land?, text, by }]
    rings: [], // [{ nodes?, land?, lands?, text, by }]
  };
}

function cloneState(s) {
  return {
    landColours: new Map([...s.landColours].map(([k, v]) => [k, { ...v }])),
    nodeColours: new Map([...s.nodeColours].map(([k, v]) => [k, { ...v }])),
    lit: s.lit ? new Set(s.lit) : null,
    only: s.only ? new Set(s.only) : null,
    shut: new Set(s.shut),
    gathers: s.gathers.map(g => ({ name: g.name, nodes: g.nodes.slice(), by: g.by })),
    points: s.points.map(p => ({ ...p })),
    rings: s.rings.map(r => ({
      ...r,
      ...(r.nodes ? { nodes: r.nodes.slice() } : {}),
      ...(r.lands ? { lands: r.lands.slice() } : {}),
    })),
  };
}

/**
 * Create the Atlas arrangement controller.
 * Keeps all visual state in plain JS structures so it works both inside the browser canvas
 * and in headless unit tests.
 */
export function createArranged({
  nodes,
  edges,
  lands,
  landOf,
  tied,
  membersOf,
  getAt,
  getLook,
  getView,
  setView,
  frameLand,
  frameNodes,
  frameWhole,
  holdNode,
  dropNode,
  onVisualChange,
}) {
  const nodeIndex = new Map();
  nodes.forEach((n, i) => {
    if (n && n.id) nodeIndex.set(n.id, i);
    if (n && n.ref) nodeIndex.set(n.ref, i);
  });

  const landById = new Map();
  const landByLower = new Map();
  lands.forEach((l, k) => {
    landById.set(l.id, k);
    landByLower.set(String(l.id).toLowerCase(), k);
    if (l.name && !landByLower.has(String(l.name).toLowerCase())) {
      landByLower.set(String(l.name).toLowerCase(), k);
    }
  });

  let state = emptyState();
  const history = []; // [{ prev, prevCam, heldBefore: Map<i,[x,y]>, heldAfter: Set<i>, entry }]
  const heldByGather = new Map(); // nodeIdx -> [x, y]

  const resolveNode = id => {
    if (typeof id !== 'string' || !id.trim()) return -1;
    const hit = nodeIndex.get(id.trim());
    return hit == null ? -1 : hit;
  };

  const resolveLand = id => {
    if (typeof id !== 'string' || !id.trim()) return -1;
    const t = id.trim();
    if (landById.has(t)) return landById.get(t);
    const lo = t.toLowerCase();
    if (landByLower.has(lo)) return landByLower.get(lo);
    return -1;
  };

  // Fallback for small folders (< FEWEST) folded into a parent land by lands.js: match nodes by their `n.land` / `n.folder`.
  const nodesOfLandPath = id => {
    const k = resolveLand(id);
    if (k >= 0) return membersOf(k);
    if (typeof id !== 'string' || !id.trim()) return [];
    const norm = id.trim().replace(/^\/+|\/+$/g, '');
    const pref = `${norm}/`;
    const out = [];
    for (let i = 0; i < nodes.length; i++) {
      const f = nodes[i]?.land || nodes[i]?.folder || '';
      if (f === norm || f.startsWith(pref)) out.push(i);
    }
    return out;
  };

  const landSubtree = k => {
    const out = [];
    const walk = x => {
      out.push(x);
      for (const c of lands[x].kids || []) walk(c);
    };
    if (k >= 0 && k < lands.length) walk(k);
    return out;
  };

  const withNeighbours = indices => {
    const set = new Set(indices);
    for (const i of indices) {
      for (const ei of tied[i] || []) {
        const e = edges[ei];
        if (!e) continue;
        set.add(e.source);
        set.add(e.target);
      }
    }
    return [...set];
  };

  const resolveTarget = (target, { allowLands = false, allowNode = false, allowNodes = false, allowLand = false, minNodes = 1, maxNodes = 200, maxLands = 12 } = {}) => {
    if (!target || typeof target !== 'object' || Array.isArray(target)) return { ok: false, reason: 'Target is required.' };
    if (allowLand && typeof target.land === 'string' && target.land.trim()) {
      const k = resolveLand(target.land);
      const ns = nodesOfLandPath(target.land);
      if (k < 0 && ns.length === 0) return { ok: false, reason: `Land "${target.land}" was not found.` };
      return { ok: true, kind: 'land', land: k, nodes: ns };
    }
    if (allowLands && Array.isArray(target.lands)) {
      if (target.lands.length < 1 || target.lands.length > maxLands) {
        return { ok: false, reason: `lands must contain 1..${maxLands} items.` };
      }
      const ks = [];
      const seenK = new Set();
      const ns = new Set();
      for (const raw of target.lands) {
        const k = resolveLand(raw);
        const list = nodesOfLandPath(raw);
        if (k < 0 && list.length === 0) return { ok: false, reason: `Land "${raw}" was not found.` };
        if (k >= 0 && !seenK.has(k)) { seenK.add(k); ks.push(k); }
        for (const i of list) ns.add(i);
      }
      return { ok: true, kind: 'lands', lands: ks, nodes: [...ns] };
    }
    if (allowNode && typeof target.node === 'string' && target.node.trim()) {
      const i = resolveNode(target.node);
      if (i < 0) return { ok: false, reason: `Node "${target.node}" was not found.` };
      return { ok: true, kind: 'node', node: i, nodes: [i] };
    }
    if (allowNodes && Array.isArray(target.nodes)) {
      if (target.nodes.length < minNodes || target.nodes.length > maxNodes) {
        return { ok: false, reason: `nodes must contain ${minNodes}..${maxNodes} items.` };
      }
      const out = [];
      const seen = new Set();
      for (const raw of target.nodes) {
        const i = resolveNode(raw);
        if (i >= 0 && !seen.has(i)) { seen.add(i); out.push(i); }
      }
      if (out.length < minNodes) return { ok: false, reason: `Need at least ${minNodes} existing node(s).` };
      return { ok: true, kind: 'nodes', nodes: out };
    }
    return { ok: false, reason: 'Invalid target shape.' };
  };

  function applyGatherHolds(gathers, prevHeld) {
    const nextHeld = new Map();
    const at = getAt();
    const turn = Math.PI * (3 - Math.sqrt(5));
    for (const g of gathers) {
      if (!g.nodes.length) continue;
      let cx = 0, cy = 0;
      for (const i of g.nodes) {
        const saved = prevHeld?.get(i);
        cx += saved ? saved[0] : at[2 * i];
        cy += saved ? saved[1] : at[2 * i + 1];
      }
      cx /= g.nodes.length;
      cy /= g.nodes.length;
      g.nodes.forEach((i, n) => {
        // Normal note spacing so gathered notes and their titles stay readable and never stack.
        const r = n ? 68 * Math.sqrt(n) : 0;
        const x = cx + Math.cos(n * turn) * r * 1.18;
        const y = cy + Math.sin(n * turn) * r * 0.88;
        nextHeld.set(i, [x, y]);
      });
    }
    // Release nodes no longer gathered
    for (const i of heldByGather.keys()) {
      if (!nextHeld.has(i)) dropNode?.(i);
    }
    heldByGather.clear();
    for (const [i, [x, y]] of nextHeld) {
      heldByGather.set(i, [x, y]);
      holdNode?.(i, x, y);
    }
  }

  function releaseAllHolds() {
    for (const i of heldByGather.keys()) dropNode?.(i);
    heldByGather.clear();
  }

  function applyOne(d, batchAgent) {
    const verb = typeof d?.verb === 'string' ? d.verb.trim() : '';
    const agent = normAgent(d?.agent || batchAgent);
    const t = d?.target;
    const p = d?.params && typeof d.params === 'object' && !Array.isArray(d.params) ? d.params : {};

    if (!ATLAS_VERBS.has(verb)) return { ok: false, reason: `Unknown verb "${verb}".` };

    switch (verb) {
      case 'gather': {
        const name = typeof p.name === 'string' ? p.name.trim() : '';
        if (!name || name.length > 60) return { ok: false, reason: 'gather requires params.name (1..60 chars).' };
        const res = resolveTarget(t, { allowNodes: true, minNodes: 2, maxNodes: 400 });
        if (!res.ok) return res;
        state.gathers.push({ name, nodes: res.nodes, by: agent });
        return { ok: true, gathersChanged: true };
      }
      case 'colour': {
        const colour = typeof p.colour === 'string' ? p.colour.trim() : '';
        if (!PIGMENTS.has(colour)) {
          return { ok: false, reason: `colour "${colour}" is not an allowed pigment.` };
        }
        const res = resolveTarget(t, { allowLand: true, allowNodes: true, minNodes: 1, maxNodes: 200 });
        if (!res.ok) return res;
        if (res.kind === 'land' && res.land >= 0) {
          for (const k of landSubtree(res.land)) {
            if (colour === 'none') state.landColours.delete(k);
            else state.landColours.set(k, { colour, by: agent });
          }
        } else {
          for (const i of res.nodes) {
            if (colour === 'none') state.nodeColours.delete(i);
            else state.nodeColours.set(i, { colour, by: agent });
          }
        }
        return { ok: true, colourChanged: true };
      }
      case 'light': {
        const res = resolveTarget(t, { allowLand: true, allowLands: true, allowNode: true, allowNodes: true, minNodes: 1, maxNodes: 200, maxLands: 12 });
        if (!res.ok) return res;
        const inc = p.neighbours !== false;
        const ids = inc ? withNeighbours(res.nodes) : res.nodes;
        state.lit = new Set(ids);
        return { ok: true, lightChanged: true };
      }
      case 'point': {
        const text = typeof p.text === 'string' ? p.text.trim() : '';
        if (!text || text.length > 90) return { ok: false, reason: 'point requires params.text (1..90 chars).' };
        const res = resolveTarget(t, { allowNode: true, allowLand: true });
        if (!res.ok) return res;
        if (res.kind === 'node') state.points.push({ node: res.node, text, by: agent });
        else if (res.land >= 0) state.points.push({ land: res.land, text, by: agent });
        else state.points.push({ node: res.nodes[0], text, by: agent });
        return { ok: true };
      }
      case 'shut': {
        const res = resolveTarget(t, { allowLand: true, allowLands: true, maxLands: 12 });
        if (!res.ok) return res;
        const ks = res.kind === 'land' ? (res.land >= 0 ? [res.land] : []) : res.lands;
        if (!ks.length) return { ok: false, reason: 'No matching land to shut.' };
        for (const k of ks) state.shut.add(k);
        return { ok: true };
      }
      case 'open': {
        const res = resolveTarget(t, { allowLand: true, allowLands: true, maxLands: 12 });
        if (!res.ok) return res;
        const ks = res.kind === 'land' ? (res.land >= 0 ? [res.land] : []) : res.lands;
        if (!ks.length) return { ok: false, reason: 'No matching land to open.' };
        for (const k of ks) {
          state.shut.delete(k);
          for (const sub of landSubtree(k)) state.shut.delete(sub);
        }
        return { ok: true };
      }
      case 'go': {
        const zoom = typeof p.zoom === 'number' && Number.isFinite(p.zoom) ? p.zoom : null;
        if (t == null || (typeof t === 'object' && !Array.isArray(t) && Object.keys(t).length === 0)) {
          return { ok: true, camera: { kind: 'whole', zoom } };
        }
        const res = resolveTarget(t, { allowLand: true, allowNode: true, allowNodes: true, minNodes: 1, maxNodes: 200 });
        if (!res.ok) return res;
        if (res.kind === 'land' && res.land >= 0) return { ok: true, camera: { kind: 'land', land: res.land, zoom } };
        return { ok: true, camera: { kind: 'nodes', nodes: res.nodes, zoom } };
      }
      case 'only': {
        const res = resolveTarget(t, { allowLand: true, allowLands: true, allowNode: true, allowNodes: true, minNodes: 1, maxNodes: 200, maxLands: 12 });
        if (!res.ok) return res;
        const inc = p.neighbours === true;
        const ids = inc ? withNeighbours(res.nodes) : res.nodes;
        state.only = new Set(ids);
        return { ok: true, lightChanged: true };
      }
      case 'ring': {
        const label = typeof p.label === 'string' ? p.label.trim() : '';
        if (label.length > 60) return { ok: false, reason: 'ring params.label must be <= 60 chars.' };
        const res = resolveTarget(t, { allowLand: true, allowLands: true, allowNode: true, allowNodes: true, minNodes: 1, maxNodes: 200, maxLands: 12 });
        if (!res.ok) return res;
        if (res.kind === 'land' && res.land >= 0) state.rings.push({ land: res.land, text: label, by: agent });
        else if (res.kind === 'lands' && res.lands.length) state.rings.push({ lands: res.lands, text: label, by: agent });
        else state.rings.push({ nodes: res.nodes, text: label, by: agent });
        return { ok: true };
      }
      case 'untouched': {
        if (t != null && (typeof t !== 'object' || Array.isArray(t) || Object.keys(t).length > 0)) {
          return { ok: false, reason: 'untouched does not accept a target.' };
        }
        state = emptyState();
        return { ok: true, colourChanged: true, lightChanged: true, gathersChanged: true, camera: { kind: 'whole', zoom: null } };
      }
      default:
        return { ok: false, reason: `Unknown verb "${verb}".` };
    }
  }

  /** Apply one batch of directives as a single signed, undoable step. */
  async function direct(list) {
    if (!Array.isArray(list) || list.length === 0) {
      return { ok: false, applied: 0, refused: [{ index: 0, verb: '', reason: 'Directive list must be non-empty.' }] };
    }
    const prev = cloneState(state);
    const prevCam = getView ? getView() : null;
    const prevHeld = new Map(heldByGather);
    const refused = [];
    const appliedVerbs = [];
    let batchAgent = null;
    let why = '';
    let colourChanged = false;
    let lightChanged = false;
    let gathersChanged = false;
    let cameraOp = null;

    for (let index = 0; index < list.length; index++) {
      const d = list[index];
      if (!d || typeof d !== 'object') {
        refused.push({ index, verb: '', reason: 'Directive must be an object.' });
        continue;
      }
      if (!batchAgent && d.agent) batchAgent = normAgent(d.agent);
      if (!why && typeof (d.why || d.reason) === 'string' && (d.why || d.reason).trim()) {
        why = (d.why || d.reason).trim().slice(0, 240);
      }
      const res = applyOne(d, batchAgent || 'claude');
      if (!res.ok) {
        refused.push({ index, verb: String(d.verb || ''), reason: res.reason });
        continue;
      }
      appliedVerbs.push(String(d.verb).trim());
      if (res.colourChanged) colourChanged = true;
      if (res.lightChanged) lightChanged = true;
      if (res.gathersChanged) gathersChanged = true;
      if (res.camera) cameraOp = res.camera;
    }

    if (appliedVerbs.length === 0) {
      state = prev;
      return { ok: false, applied: 0, refused };
    }

    const entry = {
      agent: batchAgent || 'claude',
      verbs: appliedVerbs,
      why,
      at: new Date().toISOString(),
    };
    history.push({ prev, prevCam: cameraOp ? prevCam : null, prevHeld, entry });

    if (gathersChanged) applyGatherHolds(state.gathers, prevHeld);
    if (cameraOp) {
      if (cameraOp.kind === 'whole') frameWhole?.();
      else if (cameraOp.kind === 'land') frameLand?.(cameraOp.land, cameraOp.zoom);
      else if (cameraOp.kind === 'nodes') frameNodes?.(cameraOp.nodes, cameraOp.zoom);
    }
    onVisualChange?.({ colourChanged, lightChanged });

    return { ok: refused.length === 0, applied: appliedVerbs.length, refused };
  }

  function stepBack() {
    if (history.length === 0) return false;
    const last = history.pop();
    const hadColour = state.landColours.size > 0 || state.nodeColours.size > 0 || last.prev.landColours.size > 0 || last.prev.nodeColours.size > 0;
    const hadGathers = state.gathers.length > 0 || last.prev.gathers.length > 0;
    state = last.prev;
    if (hadGathers) {
      if (state.gathers.length === 0) releaseAllHolds();
      else applyGatherHolds(state.gathers, last.prevHeld);
    }
    if (last.prevCam) setView?.(last.prevCam);
    onVisualChange?.({ colourChanged: hadColour, lightChanged: true });
    return true;
  }

  function untouched() {
    const hadAnything =
      history.length > 0 ||
      state.landColours.size > 0 ||
      state.nodeColours.size > 0 ||
      state.lit !== null ||
      state.only !== null ||
      state.shut.size > 0 ||
      state.gathers.length > 0 ||
      state.points.length > 0 ||
      state.rings.length > 0;
    history.length = 0;
    state = emptyState();
    releaseAllHolds();
    if (hadAnything) {
      frameWhole?.();
      onVisualChange?.({ colourChanged: true, lightChanged: true });
    }
    return hadAnything;
  }

  /** Outermost shut ancestor land index for node `i`, or -1 if open. */
  function shutLandOfNode(i) {
    if (state.shut.size === 0) return -1;
    let found = -1;
    for (let k = landOf[i]; k >= 0; k = lands[k].parent) {
      if (state.shut.has(k)) found = k;
    }
    return found;
  }

  /** Outermost shut ancestor land index for land `k` (including `k` itself), or -1 if open. */
  function shutAncestorOfLand(k) {
    if (state.shut.size === 0) return -1;
    let found = -1;
    for (let a = k; a >= 0; a = lands[a].parent) {
      if (state.shut.has(a)) found = a;
    }
    return found;
  }

  /** Annotations passed to `names.frame({ ..., notes })`. */
  function notesForFrame(tint, shutProg = null) {
    const out = [];
    if (shutProg) {
      for (let k = 0; k < lands.length; k++) {
        const p = shutProg[k];
        if (p <= 0.01) continue;
        if (lands[k].parent >= 0 && shutAncestorOfLand(lands[k].parent) >= 0) continue;
        const u = p * p * (3 - 2 * p);
        out.push({
          kind: 'island',
          land: k,
          text: lands[k].name || 'Notes',
          count: lands[k].all,
          color: tint?.[k] || null,
          alpha: u,
        });
      }
    } else {
      for (const k of state.shut) {
        // Only draw outermost shut lands (a shut subland inside a shut parent is already collapsed into the parent)
        if (lands[k].parent >= 0 && shutAncestorOfLand(lands[k].parent) >= 0) continue;
        out.push({
          kind: 'island',
          land: k,
          text: lands[k].name || 'Notes',
          count: lands[k].all,
          color: tint?.[k] || null,
          alpha: 1,
        });
      }
    }
    for (const g of state.gathers) {
      out.push({ kind: 'name', nodes: g.nodes, text: g.name, by: g.by });
    }
    for (const r of state.rings) {
      out.push({
        kind: 'ring',
        ...(r.nodes ? { nodes: r.nodes } : {}),
        ...(r.land != null ? { land: r.land } : {}),
        ...(r.lands ? { lands: r.lands } : {}),
        text: r.text,
        by: r.by,
      });
    }
    for (const pt of state.points) {
      out.push({
        kind: 'arrow',
        ...(pt.node != null ? { node: pt.node } : {}),
        ...(pt.land != null ? { land: pt.land } : {}),
        text: pt.text,
        by: pt.by,
      });
    }
    return out;
  }

  return {
    direct,
    stepBack,
    revert: untouched,
    untouched,
    log: () => history.map(h => ({ ...h.entry, verbs: h.entry.verbs.slice() })),
    litSet: () => state.lit,
    onlySet: () => state.only,
    shutSet: () => state.shut,
    shutLandOfNode,
    shutAncestorOfLand,
    colorOfLand: k => {
      const rec = state.landColours.get(k);
      return rec ? pigmentRgb(rec.colour, rec.by, getLook?.()) : null;
    },
    colorOfNode: i => {
      const rec = state.nodeColours.get(i);
      return rec ? pigmentRgb(rec.colour, rec.by, getLook?.()) : null;
    },
    notesForFrame,
    state: () => cloneState(state),
  };
}

/* Unified signed change timeline for the Atlas: every change by you or an agent lives in one
   chronological list, replayed from the start so the later change always wins per land/note/property.
   - Ctrl+Z (`undoLast`) takes back the last change whoever made it; Ctrl+Shift+Z (`redoLast`) redoes it.
   - Agent Step back (`stepBackAgent`) takes back only that agent's change, never yours.
   - `clearUserOnly` (Escape out of "Only this") is looking, not changing: never added to the list.
   - `exportUserState` persists only your own changes (last 50 + redo) to `state.json`, never an agent's. */

import { FAMILIES, legacyIndexFor, resolveLegacySwatch, rgb, stepContrast } from './dress.js';

const MAX_USER_HISTORY = 50;
const FAMILY_SET = new Set(FAMILIES);
const normFamily = raw => (typeof raw === 'string' && FAMILY_SET.has(raw.trim().toLowerCase()) ? raw.trim().toLowerCase() : null);
const normExactHex = raw => (typeof raw === 'string' && /^#[0-9a-f]{6}$/i.test(raw.trim()) ? raw.trim().toLowerCase() : null);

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
    landColours: new Map(), // landIdx -> { colour?, userHue?, by }
    nodeColours: new Map(), // nodeIdx -> { colour, by }
    lit: null, // Set<nodeIdx> | null
    only: null, // Set<nodeIdx> | null
    userOnlyLand: -1, // landIdx when user "Only this" is active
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
    userOnlyLand: s.userOnlyLand,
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
 * Create the Atlas arrangement & unified change-timeline controller.
 * Works both inside the browser canvas and in headless Node unit tests.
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
  onLandMoveRestore,
  onHistoryBranch,
}) {
  const nodeIndex = new Map();
  const landById = new Map();
  const landByLower = new Map();
  function rebuildIndices() {
    nodeIndex.clear();
    nodes.forEach((n, i) => {
      if (n && n.id) nodeIndex.set(n.id, i);
      if (n && n.ref) nodeIndex.set(n.ref, i);
    });
    landById.clear();
    landByLower.clear();
    lands.forEach((l, k) => {
      landById.set(l.id, k);
      landByLower.set(String(l.id).toLowerCase(), k);
      if (l.name && !landByLower.has(String(l.name).toLowerCase())) {
        landByLower.set(String(l.name).toLowerCase(), k);
      }
    });
  }
  rebuildIndices();

  let state = emptyState();
  let entries = []; // unified chronological list of user + agent entries
  let redoStack = []; // entries undone via Ctrl+Z (in undo order; pop() to redo)
  let seqId = 1;
  let lastTs = 0;
  const nextTs = () => (lastTs = Math.max(Date.now(), lastTs + 1));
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
        const r = n ? 68 * Math.sqrt(n) : 0;
        const x = cx + Math.cos(n * turn) * r * 1.18;
        const y = cy + Math.sin(n * turn) * r * 0.88;
        nextHeld.set(i, [x, y]);
      });
    }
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

  function applyAgentDirectiveTo(targetState, d, batchAgent) {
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
        targetState.gathers.push({ name, nodes: res.nodes, by: agent });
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
            if (colour === 'none') targetState.landColours.delete(k);
            else targetState.landColours.set(k, { colour, by: agent });
          }
        } else {
          for (const i of res.nodes) {
            if (colour === 'none') targetState.nodeColours.delete(i);
            else targetState.nodeColours.set(i, { colour, by: agent });
          }
        }
        return { ok: true, colourChanged: true };
      }
      case 'light': {
        const res = resolveTarget(t, { allowLand: true, allowLands: true, allowNode: true, allowNodes: true, minNodes: 1, maxNodes: 200, maxLands: 12 });
        if (!res.ok) return res;
        const inc = p.neighbours !== false;
        const ids = inc ? withNeighbours(res.nodes) : res.nodes;
        targetState.lit = new Set(ids);
        return { ok: true, lightChanged: true };
      }
      case 'point': {
        const text = typeof p.text === 'string' ? p.text.trim() : '';
        if (!text || text.length > 90) return { ok: false, reason: 'point requires params.text (1..90 chars).' };
        const res = resolveTarget(t, { allowNode: true, allowLand: true });
        if (!res.ok) return res;
        if (res.kind === 'node') targetState.points.push({ node: res.node, text, by: agent });
        else if (res.land >= 0) targetState.points.push({ land: res.land, text, by: agent });
        else targetState.points.push({ node: res.nodes[0], text, by: agent });
        return { ok: true };
      }
      case 'shut': {
        const res = resolveTarget(t, { allowLand: true, allowLands: true, maxLands: 12 });
        if (!res.ok) return res;
        const ks = res.kind === 'land' ? (res.land >= 0 ? [res.land] : []) : res.lands;
        if (!ks.length) return { ok: false, reason: 'No matching land to shut.' };
        for (const k of ks) targetState.shut.add(k);
        return { ok: true };
      }
      case 'open': {
        const res = resolveTarget(t, { allowLand: true, allowLands: true, maxLands: 12 });
        if (!res.ok) return res;
        const ks = res.kind === 'land' ? (res.land >= 0 ? [res.land] : []) : res.lands;
        if (!ks.length) return { ok: false, reason: 'No matching land to open.' };
        for (const k of ks) {
          targetState.shut.delete(k);
          for (const sub of landSubtree(k)) targetState.shut.delete(sub);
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
        targetState.only = new Set(ids);
        targetState.userOnlyLand = -1;
        return { ok: true, lightChanged: true };
      }
      case 'ring': {
        const label = typeof p.label === 'string' ? p.label.trim() : '';
        if (label.length > 60) return { ok: false, reason: 'ring params.label must be <= 60 chars.' };
        const res = resolveTarget(t, { allowLand: true, allowLands: true, allowNode: true, allowNodes: true, minNodes: 1, maxNodes: 200, maxLands: 12 });
        if (!res.ok) return res;
        if (res.kind === 'land' && res.land >= 0) targetState.rings.push({ land: res.land, text: label, by: agent });
        else if (res.kind === 'lands' && res.lands.length) targetState.rings.push({ lands: res.lands, text: label, by: agent });
        else targetState.rings.push({ nodes: res.nodes, text: label, by: agent });
        return { ok: true };
      }
      case 'untouched': {
        if (t != null && (typeof t !== 'object' || Array.isArray(t) || Object.keys(t).length > 0)) {
          return { ok: false, reason: 'untouched does not accept a target.' };
        }
        // Clear all visual overlays applied before this point (never touches user's persisted state.json).
        targetState.landColours.clear();
        targetState.nodeColours.clear();
        targetState.lit = null;
        targetState.only = null;
        targetState.userOnlyLand = -1;
        targetState.shut.clear();
        targetState.gathers = [];
        targetState.points = [];
        targetState.rings = [];
        return { ok: true, colourChanged: true, lightChanged: true, gathersChanged: true, camera: { kind: 'whole', zoom: null } };
      }
      default:
        return { ok: false, reason: `Unknown verb "${verb}".` };
    }
  }

  function applyUserEntryTo(targetState, e) {
    const k = resolveLand(e.land);
    if (e.kind === 'shut') {
      if (k >= 0) targetState.shut.add(k);
    } else if (e.kind === 'open') {
      if (k >= 0) {
        targetState.shut.delete(k);
        for (const sub of landSubtree(k)) targetState.shut.delete(sub);
      }
    } else if (e.kind === 'colour') {
      if (k >= 0) {
        const fam = normFamily(e.family);
        const exactHex = normExactHex(e.colour);
        const hasChoice = fam != null || exactHex != null || e.hue != null;
        for (const c of landSubtree(k)) {
          if (!hasChoice) targetState.landColours.delete(c);
          else {
            targetState.landColours.set(c, {
              ...(fam ? { family: fam } : {}),
              ...(exactHex ? { exactHex } : {}),
              ...(e.hue != null ? { userHue: e.hue } : {}),
              by: 'you',
            });
          }
        }
      }
    } else if (e.kind === 'only') {
      if (k >= 0) {
        targetState.userOnlyLand = k;
        targetState.only = new Set(membersOf(k));
      } else {
        targetState.userOnlyLand = -1;
        targetState.only = null;
      }
    }
  }

  function coloursEqual(a, b) {
    if (a.size !== b.size) return false;
    for (const [k, v] of a) {
      const o = b.get(k);
      if (!o || o.colour !== v.colour || o.family !== v.family || o.exactHex !== v.exactHex || o.userHue !== v.userHue || o.by !== v.by) return false;
    }
    return true;
  }

  /** Replay the entire unified chronological list from the start so the later change always wins. */
  function replay({ emit = true, prevHeld = null } = {}) {
    const prev = state;
    const next = emptyState();
    for (const e of entries) {
      if (e.undone) continue;
      if (e.by === 'you') {
        applyUserEntryTo(next, e);
      } else if (e.kind === 'agent') {
        for (const d of e.list) applyAgentDirectiveTo(next, d, e.by);
      }
    }
    const colourChanged = !coloursEqual(prev.landColours, next.landColours) || !coloursEqual(prev.nodeColours, next.nodeColours);
    const gathersChanged = prev.gathers.length !== next.gathers.length ||
      prev.gathers.some((g, i) => {
        const ng = next.gathers[i];
        return !ng || g.name !== ng.name || g.nodes.length !== ng.nodes.length || g.nodes.some((idx, j) => idx !== ng.nodes[j]);
      });
    state = next;
    if (gathersChanged) {
      if (state.gathers.length === 0) releaseAllHolds();
      else applyGatherHolds(state.gathers, prevHeld || new Map(heldByGather));
    }
    if (emit) onVisualChange?.({ colourChanged, lightChanged: true });
    return { colourChanged, gathersChanged };
  }

  /** Hydrate user-owned history from `state.json` key `atlas` (`{ moved, colours, shut, changes, redo }`). */
  function hydrateUser(rawAtlas = {}) {
    entries = entries.filter(e => e.by !== 'you');
    redoStack = redoStack.filter(e => e.by !== 'you');
    const now = Date.now();

    const rawChanges = Array.isArray(rawAtlas.changes) ? rawAtlas.changes : null;
    const rawRedo = Array.isArray(rawAtlas.redo) ? rawAtlas.redo : null;

    const lookNow = getLook?.();
    const themeNow = lookNow?.theme || 'mordant';
    const nightNow = Boolean(lookNow?.night);
    const savedFamilies = rawAtlas.colourFamilies && typeof rawAtlas.colourFamilies === 'object' && !Array.isArray(rawAtlas.colourFamilies)
      ? rawAtlas.colourFamilies : {};
    let migrated = false;
    const translateColour = (c) => {
      if (c.kind !== 'colour') return {};
      const savedVal = savedFamilies[c.land];
      const existingFam = normFamily(c.family) || normFamily(savedVal);
      const existingHex = normExactHex(c.colour) || normExactHex(savedVal);
      if (existingFam || existingHex) {
        return {
          ...(existingFam ? { family: existingFam } : {}),
          ...(existingHex ? { colour: existingHex } : {}),
          ...(c.hue !== undefined ? { hue: c.hue } : {}),
        };
      }
      if (typeof c.hue === 'number') {
        const res = resolveLegacySwatch(themeNow, nightNow, c.hue, lookNow);
        if (res.family || res.colour) migrated = true;
        return {
          ...(res.family ? { family: res.family } : {}),
          ...(res.colour ? { colour: res.colour } : {}),
          hue: c.hue,
        };
      }
      return { ...(c.hue !== undefined ? { hue: c.hue } : {}) };
    };

    if (rawChanges) {
      const baseTs = now - (rawChanges.length + 10) * 10;
      for (let i = 0; i < rawChanges.length; i++) {
        const c = rawChanges[i];
        if (!c || typeof c !== 'object' || !c.kind || !c.land) continue;
        const ts = typeof c.ts === 'number' && Number.isFinite(c.ts) ? c.ts : baseTs + i * 10;
        if (ts > lastTs) lastTs = ts;
        entries.push({
          id: c.id || `u-${seqId++}`,
          by: 'you',
          ts,
          kind: c.kind,
          land: String(c.land),
          ...translateColour(c),
          ...(Array.isArray(c.to) ? { to: c.to.slice(0, 2) } : {}),
          ...(c.prevLands && typeof c.prevLands === 'object' ? { prevLands: c.prevLands } : {}),
          ...(c.afterLands && typeof c.afterLands === 'object' ? { afterLands: c.afterLands } : {}),
          undone: false,
        });
      }
      if (rawRedo) {
        for (let i = 0; i < rawRedo.length; i++) {
          const c = rawRedo[i];
          if (!c || typeof c !== 'object' || !c.kind || !c.land) continue;
          const ts = typeof c.ts === 'number' && Number.isFinite(c.ts) ? c.ts : now + i;
          const redoAt = typeof c.redoAt === 'number' && Number.isFinite(c.redoAt) ? c.redoAt : ts;
          if (ts > lastTs) lastTs = ts;
          if (redoAt > lastTs) lastTs = redoAt;
          const item = {
            id: c.id || `u-${seqId++}`,
            by: 'you',
            ts,
            redoAt,
            kind: c.kind,
            land: String(c.land),
            ...translateColour(c),
            ...(Array.isArray(c.to) ? { to: c.to.slice(0, 2) } : {}),
            ...(c.prevLands && typeof c.prevLands === 'object' ? { prevLands: c.prevLands } : {}),
            ...(c.afterLands && typeof c.afterLands === 'object' ? { afterLands: c.afterLands } : {}),
            undone: true,
          };
          entries.push(item);
          redoStack.push(item);
        }
        redoStack.sort((a, b) => (a.redoAt ?? a.ts) - (b.redoAt ?? b.ts));
      }
    } else {
      // Back-compat: synthesize user entries from plain `{ moved, colours, colourFamilies, shut }` maps.
      let ts = now - 5000;
      const moved = rawAtlas.moved && typeof rawAtlas.moved === 'object' && !Array.isArray(rawAtlas.moved) ? rawAtlas.moved : {};
      for (const [land, pos] of Object.entries(moved)) {
        if (Array.isArray(pos) && pos.length >= 2 && Number.isFinite(pos[0]) && Number.isFinite(pos[1])) {
          entries.push({ id: `u-${seqId++}`, by: 'you', ts: ts++, kind: 'move', land, to: [pos[0], pos[1]], undone: false });
        }
      }
      const colours = rawAtlas.colours && typeof rawAtlas.colours === 'object' && !Array.isArray(rawAtlas.colours) ? rawAtlas.colours : {};
      const seenCol = new Set();
      for (const [land, famRaw] of Object.entries(savedFamilies)) {
        const fam = normFamily(famRaw);
        const exactHex = normExactHex(famRaw);
        if (!fam && !exactHex) continue;
        seenCol.add(land);
        const oldNum = typeof colours[land] === 'number' && Number.isInteger(colours[land])
          ? colours[land]
          : (fam ? legacyIndexFor(themeNow, nightNow, fam, lookNow) : undefined);
        entries.push({
          id: `u-${seqId++}`,
          by: 'you',
          ts: ts++,
          kind: 'colour',
          land,
          ...(fam ? { family: fam } : {}),
          ...(exactHex ? { colour: exactHex } : {}),
          ...(oldNum !== undefined ? { hue: oldNum } : {}),
          undone: false,
        });
      }
      for (const [land, hue] of Object.entries(colours)) {
        if (seenCol.has(land)) continue;
        if (typeof hue === 'number' && Number.isInteger(hue)) {
          const res = resolveLegacySwatch(themeNow, nightNow, hue, lookNow);
          if (res.family || res.colour) migrated = true;
          entries.push({
            id: `u-${seqId++}`,
            by: 'you',
            ts: ts++,
            kind: 'colour',
            land,
            ...(res.family ? { family: res.family } : {}),
            ...(res.colour ? { colour: res.colour } : {}),
            hue,
            undone: false,
          });
        }
      }
      const shutRaw = rawAtlas.shut;
      const shutIds = Array.isArray(shutRaw)
        ? shutRaw.filter(s => typeof s === 'string')
        : shutRaw && typeof shutRaw === 'object'
          ? Object.entries(shutRaw).filter(([, v]) => Boolean(v)).map(([k]) => k)
          : [];
      for (const land of shutIds) {
        entries.push({ id: `u-${seqId++}`, by: 'you', ts: ts++, kind: 'shut', land, undone: false });
      }
    }

    entries.sort((a, b) => a.ts - b.ts);
    replay({ emit: false });
    return migrated;
  }

  /** Export strictly user-owned state for `state.json` key `atlas` (never any agent side effects).
      Saves colour family names in `colourFamilies` while keeping legacy numeric indices in `colours` for downgrade safety. */
  function exportUserState() {
    const moved = {};
    const colours = {};
    const colourFamilies = {};
    const shut = {};
    const lookNow = getLook?.();
    const themeNow = lookNow?.theme || 'mordant';
    const nightNow = Boolean(lookNow?.night);
    const persistKinds = new Set(['shut', 'open', 'colour', 'move']);
    const serialize = e => ({
      id: e.id,
      ts: e.ts,
      ...(typeof e.redoAt === 'number' && Number.isFinite(e.redoAt) ? { redoAt: e.redoAt } : {}),
      kind: e.kind,
      land: e.land,
      ...(e.family !== undefined ? { family: e.family } : {}),
      ...(e.colour !== undefined ? { colour: e.colour } : {}),
      ...(e.hue !== undefined ? { hue: e.hue } : {}),
      ...(e.to ? { to: e.to.slice(0, 2) } : {}),
      ...(e.prevLands ? { prevLands: e.prevLands } : {}),
      ...(e.afterLands ? { afterLands: e.afterLands } : {}),
    });

    const activeUser = [];
    for (const e of entries) {
      if (e.by !== 'you' || e.undone || !persistKinds.has(e.kind)) continue;
      activeUser.push(e);
      if (e.kind === 'move' && e.to) moved[e.land] = e.to.slice(0, 2);
      else if (e.kind === 'colour') {
        if (e.family == null && e.colour == null && e.hue == null) {
          delete colours[e.land];
          delete colourFamilies[e.land];
        } else {
          const fam = normFamily(e.family);
          const exactHex = normExactHex(e.colour);
          if (fam) {
            colourFamilies[e.land] = fam;
          } else if (exactHex) {
            colourFamilies[e.land] = exactHex;
          } else if (typeof e.hue === 'number') {
            const res = resolveLegacySwatch(themeNow, nightNow, e.hue, lookNow);
            if (res.family) colourFamilies[e.land] = res.family;
            else if (res.colour) colourFamilies[e.land] = res.colour;
          }
          const legacyNum = typeof e.hue === 'number' && Number.isInteger(e.hue)
            ? e.hue
            : (fam ? legacyIndexFor(themeNow, nightNow, fam, lookNow) : null);
          if (legacyNum != null) colours[e.land] = legacyNum;
        }
      } else if (e.kind === 'shut') shut[e.land] = true;
      else if (e.kind === 'open') delete shut[e.land];
    }

    const userRedo = redoStack.filter(e => e.by === 'you' && e.undone && persistKinds.has(e.kind));
    return {
      moved,
      colours,
      colourFamilies,
      shut,
      changes: activeUser.slice(-MAX_USER_HISTORY).map(serialize),
      redo: userRedo.slice(-MAX_USER_HISTORY).map(serialize),
    };
  }

  /** Record one signed change by you (`by: 'you'`), clear redo stack, and replay. */
  function recordUser(op) {
    // Drop any undone redo entries on a new branch of history.
    if (redoStack.length > 0) {
      const hadAgentRedo = redoStack.some(e => e.by !== 'you');
      const drop = new Set(redoStack);
      entries = entries.filter(e => !drop.has(e));
      redoStack.length = 0;
      if (hadAgentRedo) onHistoryBranch?.();
    }
    const entry = {
      id: `u-${seqId++}`,
      by: 'you',
      ts: nextTs(),
      undone: false,
      ...op,
    };
    entries.push(entry);
    entries.sort((a, b) => a.ts - b.ts);
    // Trim persisted user history beyond 50 while keeping current state intact via replay?
    // Keep all active entries in memory; exportUserState caps persisted changes at 50.
    replay({ emit: true });
    return entry;
  }

  /** Escape out of "Only this": looking, not changing — never recorded as a step or added to redo. */
  function clearUserOnly() {
    const had = state.userOnlyLand >= 0 || entries.some(e => e.by === 'you' && e.kind === 'only');
    if (!had) return false;
    entries = entries.filter(e => !(e.by === 'you' && e.kind === 'only'));
    redoStack = redoStack.filter(e => !(e.by === 'you' && e.kind === 'only'));
    replay({ emit: true });
    return true;
  }

  /** Apply one batch of agent directives as a single signed entry in the unified timeline. */
  async function direct(list, meta = {}) {
    if (!Array.isArray(list) || list.length === 0) {
      return { ok: false, applied: 0, refused: [{ index: 0, verb: '', reason: 'Directive list must be non-empty.' }] };
    }
    const prevCam = getView ? getView() : null;
    const prevHeld = new Map(heldByGather);
    const scratch = cloneState(state);
    const refused = [];
    const accepted = [];
    let batchAgent = null;
    let why = '';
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
      const res = applyAgentDirectiveTo(scratch, d, batchAgent || 'claude');
      if (!res.ok) {
        refused.push({ index, verb: String(d.verb || ''), reason: res.reason });
        continue;
      }
      accepted.push(d);
      if (res.camera) cameraOp = res.camera;
    }

    if (accepted.length === 0) {
      return { ok: false, applied: 0, refused };
    }

    const isReplay = Boolean(meta?.replay);
    const replayUndone = Boolean(isReplay && meta?.undone);
    if (!isReplay && redoStack.length > 0) {
      const drop = new Set(redoStack);
      entries = entries.filter(e => !drop.has(e));
      redoStack.length = 0;
    }

    const entryId = meta?.entryId != null ? meta.entryId : `a-${seqId++}`;
    const hasAt = typeof meta?.at === 'number' && Number.isFinite(meta.at);
    const ts = hasAt ? meta.at : (isReplay ? 0 : nextTs());
    if (hasAt && !isReplay && ts > lastTs) lastTs = ts;
    const redoAt = replayUndone
      ? (typeof meta?.redoAt === 'number' && Number.isFinite(meta.redoAt) ? meta.redoAt : ts)
      : undefined;
    if (redoAt != null && redoAt > lastTs) lastTs = redoAt;
    const entry = {
      id: entryId,
      by: batchAgent || 'claude',
      ts,
      ...(redoAt != null ? { redoAt } : {}),
      kind: 'agent',
      list: accepted.map(d => ({ ...d })),
      verbs: accepted.map(d => String(d.verb).trim()),
      why,
      atIso: new Date(ts).toISOString(),
      prevCam: !isReplay && cameraOp ? prevCam : null,
      prevHeld,
      undone: replayUndone,
    };

    // Deduplicate if the same entryId is replayed twice on a frame
    entries = entries.filter(e => !(e.by !== 'you' && e.id === entryId));
    redoStack = redoStack.filter(e => !(e.by !== 'you' && e.id === entryId));
    entries.push(entry);
    entries.sort((a, b) => a.ts - b.ts);
    if (replayUndone) {
      redoStack.push(entry);
      redoStack.sort((a, b) => (a.redoAt ?? a.ts) - (b.redoAt ?? b.ts));
    }

    replay({ emit: !replayUndone, prevHeld });

    if (!isReplay && cameraOp) {
      if (cameraOp.kind === 'whole') frameWhole?.();
      else if (cameraOp.kind === 'land') frameLand?.(cameraOp.land, cameraOp.zoom);
      else if (cameraOp.kind === 'nodes') frameNodes?.(cameraOp.nodes, cameraOp.zoom);
    }

    return { ok: refused.length === 0, applied: accepted.length, refused };
  }

  /** Ctrl+Z: take back the latest active change, whoever made it (you or an agent). */
  function undoLast() {
    let target = null;
    for (let i = entries.length - 1; i >= 0; i--) {
      if (!entries[i].undone) { target = entries[i]; break; }
    }
    if (!target) return { ok: false, entry: null };
    target.undone = true;
    target.redoAt = nextTs();
    redoStack.push(target);
    replay({ emit: true, prevHeld: target.prevHeld });
    if (target.kind === 'move' && target.prevLands) {
      onLandMoveRestore?.(target.prevLands);
    }
    if (target.prevCam) setView?.(target.prevCam);
    if (target.kind === 'only' && state.userOnlyLand < 0) frameWhole?.();
    return { ok: true, entry: target };
  }

  /** Ctrl+Shift+Z: redo the most recently undone change, whoever made it. */
  function redoLast() {
    if (redoStack.length === 0) return { ok: false, entry: null };
    const target = redoStack.pop();
    target.undone = false;
    delete target.redoAt;
    replay({ emit: true });
    if (target.kind === 'move' && target.afterLands) {
      onLandMoveRestore?.(target.afterLands);
    } else if (target.kind === 'only' && state.userOnlyLand >= 0) {
      frameLand?.(state.userOnlyLand, null);
    }
    return { ok: true, entry: target };
  }

  /** App's signed agent Step back: undoes ONLY that agent's change, never any change made by you. */
  function stepBackAgent(entryId = null) {
    let target = null;
    if (entryId != null) {
      target = entries.find(e => e.by !== 'you' && !e.undone && e.id === entryId) || null;
    }
    if (!target) {
      for (let i = entries.length - 1; i >= 0; i--) {
        if (entries[i].by !== 'you' && !entries[i].undone) { target = entries[i]; break; }
      }
    }
    if (!target) return false;
    target.undone = true;
    redoStack = redoStack.filter(e => e !== target);
    replay({ emit: true, prevHeld: target.prevHeld });
    if (target.prevCam) setView?.(target.prevCam);
    return true;
  }

  /** Clear all active agent entries (never touches your own changes). */
  function revertAgents() {
    const had = entries.some(e => e.by !== 'you' && !e.undone);
    entries = entries.filter(e => e.by === 'you');
    redoStack = redoStack.filter(e => e.by === 'you');
    if (had) {
      replay({ emit: true });
      frameWhole?.();
    }
    return had;
  }

  /** Restore untouched state (clears agent entries; used by explicit untouched verb / tests). */
  function untouched() {
    const had = entries.some(e => !e.undone) ||
      state.landColours.size > 0 ||
      state.nodeColours.size > 0 ||
      state.lit !== null ||
      state.only !== null ||
      state.shut.size > 0 ||
      state.gathers.length > 0 ||
      state.points.length > 0 ||
      state.rings.length > 0;
    // Only clear agent entries (never destroy user's persisted choices unless none exist)
    entries = entries.filter(e => e.by === 'you' && e.kind !== 'only');
    redoStack = redoStack.filter(e => e.by === 'you' && e.kind !== 'only');
    if (had) {
      replay({ emit: true });
      frameWhole?.();
    }
    return had;
  }

  function shutLandOfNode(i) {
    if (state.shut.size === 0) return -1;
    let found = -1;
    for (let k = landOf[i]; k >= 0; k = lands[k].parent) {
      if (state.shut.has(k)) found = k;
    }
    return found;
  }

  function shutAncestorOfLand(k) {
    if (state.shut.size === 0) return -1;
    let found = -1;
    for (let a = k; a >= 0; a = lands[a].parent) {
      if (state.shut.has(a)) found = a;
    }
    return found;
  }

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
    update(next) {
      const oldNodeIds = nodes.map(n => n?.id || null);
      const renamedTo = next.renamedTo instanceof Map ? next.renamedTo : null;
      const landRenamedTo = next.landRenamedTo instanceof Map && next.landRenamedTo.size ? next.landRenamedTo : null;
      const remapId = id => (typeof id === 'string' && renamedTo && renamedTo.has(id) ? renamedTo.get(id) : id);
      const remapLand = id => {
        if (typeof id !== 'string' || !landRenamedTo) return id;
        if (landRenamedTo.has(id)) return landRenamedTo.get(id);
        for (const [oldP, newP] of landRenamedTo) {
          if (id.startsWith(oldP + '/')) return newP + id.slice(oldP.length);
        }
        return id;
      };
      const remapLandMap = obj => {
        if (!obj || typeof obj !== 'object' || !landRenamedTo) return obj;
        const out = {};
        let changed = false;
        for (const [k, v] of Object.entries(obj)) {
          const nk = remapLand(k);
          if (nk !== k) changed = true;
          out[nk] = v;
        }
        return changed ? out : obj;
      };
      nodes = next.nodes;
      edges = next.edges;
      lands = next.lands;
      landOf = next.landOf;
      tied = next.tied;
      membersOf = next.membersOf;
      rebuildIndices();
      // Rewrite renamed note & land targets inside timeline entries and remap stored prevHeld maps to new indices.
      let userChanged = false;
      for (const e of entries) {
        if (landRenamedTo && e.by === 'you') {
          if (typeof e.land === 'string') {
            const nl = remapLand(e.land);
            if (nl !== e.land) { e.land = nl; userChanged = true; }
          }
          if (e.prevLands) {
            const np = remapLandMap(e.prevLands);
            if (np !== e.prevLands) { e.prevLands = np; userChanged = true; }
          }
          if (e.afterLands) {
            const na = remapLandMap(e.afterLands);
            if (na !== e.afterLands) { e.afterLands = na; userChanged = true; }
          }
        }
        if ((renamedTo || landRenamedTo) && e.kind === 'agent' && Array.isArray(e.list)) {
          for (const d of e.list) {
            if (!d || !d.target || typeof d.target !== 'object') continue;
            const nt = { ...d.target };
            if (typeof nt.node === 'string') nt.node = remapId(nt.node);
            else if (Array.isArray(nt.nodes)) nt.nodes = nt.nodes.map(remapId);
            if (typeof nt.land === 'string') nt.land = remapLand(nt.land);
            else if (Array.isArray(nt.lands)) nt.lands = nt.lands.map(remapLand);
            d.target = nt;
          }
        }
        if (e.prevHeld instanceof Map && e.prevHeld.size > 0) {
          const remapped = new Map();
          for (const [oldIdx, pos] of e.prevHeld) {
            const oldId = oldNodeIds[oldIdx];
            if (!oldId) continue;
            const ni = resolveNode(remapId(oldId));
            if (ni >= 0) remapped.set(ni, pos);
          }
          e.prevHeld = remapped;
        }
      }
      heldByGather.clear();
      replay({ emit: false });
      // Always refill heldByGather from the remapped gathers so a subsequent Step back releases every pinned node.
      heldByGather.clear();
      const curAt = getAt?.();
      for (const g of state.gathers) {
        for (const i of g.nodes) {
          if (i >= 0) {
            const x = curAt && 2 * i + 1 < curAt.length ? curAt[2 * i] : 0;
            const y = curAt && 2 * i + 1 < curAt.length ? curAt[2 * i + 1] : 0;
            heldByGather.set(i, [x, y]);
          }
        }
      }
      return { userChanged };
    },
    pinnedNodes: () => state.gathers.flatMap(g => g.nodes),
    direct,
    recordUser,
    clearUserOnly,
    hydrateUser,
    exportUserState,
    undoLast,
    redoLast,
    stepBack: () => undoLast().ok,
    stepBackAgent,
    revert: revertAgents,
    untouched,
    log: () => entries.filter(e => e.by !== 'you' && !e.undone).map(e => ({ agent: e.by, verbs: e.verbs.slice(), why: e.why, at: e.atIso })),
    timeline: () => entries.filter(e => !e.undone).map(e => ({ id: e.id, by: e.by, kind: e.kind, land: e.land || null, ts: e.ts })),
    litSet: () => state.lit,
    onlySet: () => state.only,
    userOnlyLand: () => state.userOnlyLand,
    shutSet: () => state.shut,
    isLandShut: k => state.shut.has(k),
    shutLandOfNode,
    shutAncestorOfLand,
    colorOfLand: k => {
      const rec = state.landColours.get(k);
      if (!rec) return null;
      const look = getLook?.();
      if (rec.by === 'you') {
        if (rec.family && look?.byFamily?.[rec.family]) return look.byFamily[rec.family];
        if (rec.exactHex) {
          const raw = rgb(rec.exactHex);
          return look?.ground && look?.ink ? stepContrast(raw, look.ground, look.ink, 3.0) : raw;
        }
        if (rec.userHue != null) {
          const res = resolveLegacySwatch(look?.theme || 'mordant', Boolean(look?.night), rec.userHue, look);
          if (res.family && look?.byFamily?.[res.family]) return look.byFamily[res.family];
          if (res.colour) {
            const raw = rgb(res.colour);
            return look?.ground && look?.ink ? stepContrast(raw, look.ground, look.ink, 3.0) : raw;
          }
          return (look && Array.isArray(look.hues) && look.hues[rec.userHue]) || null;
        }
        return null;
      }
      return pigmentRgb(rec.colour, rec.by, look);
    },
    chosenFamilyOfLand: k => {
      const rec = state.landColours.get(k);
      if (!rec || rec.by !== 'you') return null;
      if (rec.family) return rec.family;
      if (rec.exactHex) return null;
      if (rec.userHue != null) {
        const look = getLook?.();
        return resolveLegacySwatch(look?.theme || 'mordant', Boolean(look?.night), rec.userHue, look).family;
      }
      return null;
    },
    chosenExactColourOfLand: k => {
      const rec = state.landColours.get(k);
      if (!rec || rec.by !== 'you') return null;
      if (rec.exactHex) return rec.exactHex;
      if (!rec.family && rec.userHue != null) {
        const look = getLook?.();
        return resolveLegacySwatch(look?.theme || 'mordant', Boolean(look?.night), rec.userHue, look).colour;
      }
      return null;
    },
    chosenHueOfLand: k => {
      const rec = state.landColours.get(k);
      if (!rec || rec.by !== 'you') return null;
      if (rec.exactHex && !rec.family) return null;
      const look = getLook?.();
      const fam = rec.family || (rec.userHue != null ? resolveLegacySwatch(look?.theme || 'mordant', Boolean(look?.night), rec.userHue, look).family : null);
      if (fam && Array.isArray(look?.families)) {
        const idx = look.families.indexOf(fam);
        if (idx >= 0) return idx;
      }
      return null;
    },
    colorOfNode: i => {
      const rec = state.nodeColours.get(i);
      return rec ? pigmentRgb(rec.colour, rec.by, getLook?.()) : null;
    },
    notesForFrame,
    state: () => cloneState(state),
  };
}

/* What you see of a graph while it is being drawn: its picture as it was the last time in this theme and light,
   or that graph's own pencil sketch when there is none yet (or when the window shape differs too much).
   For the Atlas, the pencil sketch shows its lands and their names at their real places (the last kept layout,
   or the one the server has); if no layout is known yet, only the empty ground. */
import { A, api } from '../archive.js';
import { STEP, pack, readLands } from '../../graphs/atlas/js/lands.js';
import { booksOf, sketch, sketchAtlas } from './graph-sketch.js';

export const SIGHT_VERSION = 2;
const SHAPE_TOLERANCE = 1.18; // reject cached pictures whose aspect ratio differs by more than 18% from the live stage
const ATLAS_PRELOAD_WAIT = 420; // enough for cold small/medium archives to paint the sketch before the iframe starts, never stalling large ones
const theme = () => document.documentElement.dataset.theme || 'mordant';
const light = () => (document.documentElement.dataset.light === 'night' ? 'night' : 'day');
export const addressOf = graph =>
  `/api/graph/sight?graph=${encodeURIComponent(graph)}&theme=${encodeURIComponent(theme())}&light=${light()}&v=${SIGHT_VERSION}`;
const wait = ms => new Promise(done => setTimeout(done, ms));
const REST = 60; // seconds a slow computer may take until everything has its place

const archiveKey = () => {
  const meta = typeof window !== 'undefined' && window.ALEXANDRIA_STATE_META;
  const id = typeof meta?.archive === 'string' && meta.archive ? meta.archive : 'default';
  return `alexandria:atlas-layout:${id}`;
};
let atlasMem = null;

/** Keep the Atlas's top-level land boxes in client cache so theme switches and reloads sketch the real places at once. */
export function saveAtlasLayout(lands) {
  if (!Array.isArray(lands) || !lands.length) {
    atlasMem = null;
    try { localStorage.removeItem(archiveKey()); } catch {}
    return;
  }
  const clean = lands
    .filter(l => l && typeof l.id === 'string' && Number.isFinite(l.x) && Number.isFinite(l.y))
    .slice(0, 120)
    .map(l => ({
      id: l.id,
      name: String(l.name || ''),
      depth: Number(l.depth) || 0,
      ...(l.parentId ? { parentId: String(l.parentId) } : {}),
      settled: l.settled !== false,
      x: Math.round(l.x * 10) / 10,
      y: Math.round(l.y * 10) / 10,
      r: Math.round((Number(l.r) || 40) * 10) / 10,
      inner: Math.round((Number(l.inner) || Number(l.r) * 0.72 || 30) * 10) / 10,
      em: Math.round((Number(l.em) || 18) * 10) / 10,
      minX: Math.round((Number.isFinite(l.minX) ? l.minX : l.x - (Number(l.r) || 40)) * 10) / 10,
      maxX: Math.round((Number.isFinite(l.maxX) ? l.maxX : l.x + (Number(l.r) || 40)) * 10) / 10,
      minY: Math.round((Number.isFinite(l.minY) ? l.minY : l.y - (Number(l.r) || 40)) * 10) / 10,
      maxY: Math.round((Number.isFinite(l.maxY) ? l.maxY : l.y + (Number(l.r) || 40)) * 10) / 10,
      count: Math.max(1, Number(l.count) || 1),
      ...(Number.isFinite(l.wide) && l.wide > 0 ? { wide: Math.round(l.wide * 100) / 100 } : {}),
      ...(l.side ? { side: String(l.side) } : {}),
    }));
  if (!clean.length) return;
  atlasMem = clean;
  try { localStorage.setItem(archiveKey(), JSON.stringify(clean)); } catch {}
}

function readAtlasLayout() {
  if (atlasMem && atlasMem.length) return atlasMem;
  try {
    const raw = localStorage.getItem(archiveKey());
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length) {
      atlasMem = parsed;
      return parsed;
    }
  } catch {}
  return null;
}

const GAP = [230, 24, 14, 10];
const LARGEST = 0.21;
const wideOf = name => 0.56 * Math.max(3, String(name || '').length);

/** Fast land-only geometry (same disc radii, nesting, and top-level pack as layLands without sorting/placing thousands of nodes). */
function layLandGeometry(lands, weight) {
  for (let k = lands.length - 1; k >= 0; k--) {
    const l = lands[k];
    const discs = l.kids.map(c => ({ r: lands[c].r, kid: c }));
    let room = 0;
    for (const i of l.own) room += (1 + 0.9 * weight[i]) ** 2;
    l.ownR = l.own.length ? STEP * 0.54 * Math.sqrt(room) + STEP * 0.45 : 0;
    if (l.own.length && discs.length) discs.push({ r: l.ownR, kid: -1 });
    let inner = l.ownR;
    l.ox = l.oy = 0;
    if (discs.length) {
      inner = pack(discs, GAP[Math.min(3, l.depth + 1)]);
      for (const d of discs) {
        if (d.kid < 0) { l.ox = d.x; l.oy = d.y; }
        else { lands[d.kid].hx = d.x; lands[d.kid].hy = d.y; }
      }
    }
    l.em = Math.min(LARGEST * inner, (1.5 * inner) / wideOf(l.name));
    l.em = l.name ? Math.max(l.em, 7) : 0;
    if (l.parent >= 0 && l.all > 0.8 * lands[l.parent].all) l.em *= 0.6;
    const lift = l.parent < 0 && l.name ? Math.max(l.em * 0.85, 44) : l.em * 0.85;
    l.r = inner + lift;
    l.inner = inner;
    l.oy += lift * 0.5;
    for (const d of discs) if (d.kid >= 0) lands[d.kid].hy += lift * 0.5;
  }
  const top = lands.map((_, k) => k).filter(k => lands[k].parent < 0);
  const discs = top.map(k => ({ r: lands[k].r, k }));
  if (discs.length) pack(discs, GAP[0], 1.5);
  for (const d of discs) { lands[d.k].hx = d.x; lands[d.k].hy = d.y; }
  for (const l of lands) {
    const p = l.parent < 0 ? null : lands[l.parent];
    l.x = l.hx + (p ? p.x : 0);
    l.y = l.hy + (p ? p.y : 0);
  }
}

/** Derive Atlas lands at their exact starting places from server graph + kept places + saved moves. */
export function atlasLandsFromData(graph, kept, savedState) {
  const g = graph?.data || graph;
  if (g && Array.isArray(g.nodes) && g.nodes.length) {
    const nodes = g.nodes, edges = g.edges || [], N = nodes.length;
    const before = kept?.nodes || {};
    let keptCount = 0;
    const was = nodes.map(n => {
      const p = before[n.id] || null;
      if (p) keptCount++;
      return p;
    });
    const settled = keptCount / Math.max(1, N) >= 0.5;
    const weight = new Float32Array(N);
    if (settled || N <= 600) {
      const deg = new Float32Array(N);
      for (const e of edges) {
        if (e.source === e.target) continue;
        const w = e.kind === 'mentions' ? 0.35 : 1;
        deg[e.source] += w; deg[e.target] += w;
      }
      for (let i = 0; i < N; i++) {
        const sq = Math.sqrt(deg[i]);
        weight[i] = nodes[i].type === 'work' ? 2.2 : Math.min(3.4, sq * 0.42);
      }
    } else {
      for (let i = 0; i < N; i++) weight[i] = nodes[i].type === 'work' ? 2.2 : 0.6;
    }
    const { lands } = readLands(nodes, g.lands || []);
    if (!lands.length) return null;
    layLandGeometry(lands, weight);
    const place = settled ? new Float32Array(N * 2) : null;
    if (settled) {
      lands.forEach(l => {
        const p = l.parent < 0 ? null : lands[l.parent];
        const [x, y] = kept.lands?.[l.id] || [l.hx + (p ? p.x : 0), l.hy + (p ? p.y : 0)];
        const known = l.own.filter(i => was[i]);
        const mx = known.reduce((s, i) => s + was[i][0], 0) / (known.length || 1);
        const my = known.reduce((s, i) => s + was[i][1], 0) / (known.length || 1);
        l.x = x; l.y = y; l.hx = x - (p ? p.x : 0); l.hy = y - (p ? p.y : 0);
        if (known.length) { l.ox = mx - x; l.oy = my - y; }
        l.own.forEach((i, nth) => {
          const [a, b] = was[i] || [x + l.ox + Math.cos(nth * 2.4) * (6 + (nth % 9)), y + l.oy + Math.sin(nth * 2.4) * (6 + (nth % 9))];
          place[2 * i] = a; place[2 * i + 1] = b;
        });
      });
    }
    const rawAtlas = savedState?.state?.atlas || {};
    const savedMoved = rawAtlas.moved && typeof rawAtlas.moved === 'object' && !Array.isArray(rawAtlas.moved) ? rawAtlas.moved : {};
    const shift = (k, dx, dy) => {
      const l = lands[k];
      l.x += dx; l.y += dy;
      if (place) for (const i of l.own) { place[2 * i] += dx; place[2 * i + 1] += dy; }
      for (const c of l.kids) shift(c, dx, dy);
    };
    lands.forEach((l, idx) => {
      const mv = savedMoved[l.id];
      if (!Array.isArray(mv) || mv.length < 2 || !Number.isFinite(mv[0]) || !Number.isFinite(mv[1])) return;
      shift(idx, mv[0] - l.x, mv[1] - l.y);
    });
    const out = [];
    const boundsOf = (k, acc) => {
      const l = lands[k];
      for (const i of l.own) {
        const x = place[2 * i], y = place[2 * i + 1];
        if (x < acc.minX) acc.minX = x; if (x > acc.maxX) acc.maxX = x;
        if (y < acc.minY) acc.minY = y; if (y > acc.maxY) acc.maxY = y;
      }
      for (const c of l.kids) boundsOf(c, acc);
    };
    for (let k = 0; k < lands.length; k++) {
      const l = lands[k];
      if (l.depth > 1 || (l.depth > 0 && !l.name)) continue;
      const parentId = l.parent >= 0 ? lands[l.parent]?.id || null : null;
      if (settled) {
        const acc = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
        boundsOf(k, acc);
        if (acc.minX > acc.maxX) { acc.minX = l.x - l.r; acc.maxX = l.x + l.r; acc.minY = l.y - l.r; acc.maxY = l.y + l.r; }
        out.push({
          id: l.id, name: l.name, depth: l.depth, parentId, settled: true,
          x: l.x, y: l.y, r: l.r, inner: l.inner, em: l.em,
          minX: acc.minX, maxX: acc.maxX, minY: acc.minY, maxY: acc.maxY, count: l.all,
        });
      } else {
        // No settled places kept yet: sketch the lands alone in their exact hierarchy/nesting.
        out.push({
          id: l.id, name: l.name, depth: l.depth, parentId, settled: false,
          x: l.x, y: l.y, r: l.r, inner: l.inner, em: l.em,
          minX: l.x - l.r, maxX: l.x + l.r, minY: l.y - l.r, maxY: l.y + l.r, count: l.all,
        });
      }
    }
    return out.length ? out : null;
  }
  // Fallback when server has atlas-places.json ready even before graph JSON finishes:
  // only use it when kept.nodes is populated (places were actually settled and saved).
  if (kept?.lands && typeof kept.lands === 'object' && kept?.nodes && Object.keys(kept.nodes).length > 0) {
    const entries = Object.entries(kept.lands).filter(([id, v]) => id && id !== '.' && !id.includes('/') && Array.isArray(v) && v.length >= 2 && Number.isFinite(v[0]) && Number.isFinite(v[1]));
    if (!entries.length) return null;
    const out = entries.map(([id, [x, y]]) => ({
      id,
      name: id === '::books' ? 'Books' : id,
      x, y,
      minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity,
      count: 0,
    }));
    const nodeVals = kept.nodes && typeof kept.nodes === 'object' ? Object.values(kept.nodes) : [];
    const stride = Math.max(1, Math.floor(nodeVals.length / 900));
    for (let idx = 0; idx < nodeVals.length; idx += stride) {
      const pt = nodeVals[idx];
      if (!Array.isArray(pt) || pt.length < 2 || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
      let best = 0, bestD = Infinity;
      for (let k = 0; k < out.length; k++) {
        const d = (pt[0] - out[k].x) ** 2 + (pt[1] - out[k].y) ** 2;
        if (d < bestD) { bestD = d; best = k; }
      }
      const l = out[best];
      if (pt[0] < l.minX) l.minX = pt[0];
      if (pt[0] > l.maxX) l.maxX = pt[0];
      if (pt[1] < l.minY) l.minY = pt[1];
      if (pt[1] > l.maxY) l.maxY = pt[1];
      l.count += stride;
    }
    for (const l of out) {
      if (l.minX > l.maxX) {
        l.minX = l.x - 45; l.maxX = l.x + 45; l.minY = l.y - 45; l.maxY = l.y + 45;
      }
      const rx = Math.max(24, (l.maxX - l.minX) / 2);
      const ry = Math.max(24, (l.maxY - l.minY) / 2);
      l.r = Math.max(rx, ry);
      l.inner = l.r * 0.78;
      l.em = Math.max(14, Math.min(0.21 * l.inner, (1.5 * l.inner) / (0.56 * Math.max(3, l.name.length))));
      l.count = Math.max(1, l.count);
    }
    return out;
  }
  return null;
}

function landKeyList(lands) {
  if (!Array.isArray(lands) || !lands.length) return '';
  return lands
    .map(l => `${l.id}|${l.name || ''}|${l.depth || 0}|${l.settled === false ? 0 : 1}`)
    .sort()
    .join('\n');
}

function sameLandLayout(a, b) {
  if (!a?.length && !b?.length) return true;
  if (!a?.length || !b?.length || a.length !== b.length) return false;
  if (landKeyList(a) !== landKeyList(b)) return false;
  const byId = new Map(b.map(l => [l.id, l]));
  for (const x of a) {
    const y = byId.get(x.id);
    if (!y) return false;
    if (Math.hypot((x.x || 0) - (y.x || 0), (x.y || 0) - (y.y || 0)) > 12) return false;
    if (Math.abs((x.r || 0) - (y.r || 0)) > 12) return false;
  }
  return true;
}

const footBottom = veil => {
  const stage = document.querySelector('.graph-stage')?.getBoundingClientRect() || veil.getBoundingClientRect();
  const foot = document.querySelector('.gfoot')?.getBoundingClientRect();
  return foot?.height ? Math.ceil(stage.bottom - foot.top) + 4 : 64;
};

function folderNamesKey(lands) {
  if (!Array.isArray(lands) || !lands.length) return '';
  return lands
    .map(l => `${l.id}|${l.name || ''}|${l.depth || 0}`)
    .sort()
    .join('\n');
}

function enrichFromCached(computed, cached) {
  if (!Array.isArray(computed) || !Array.isArray(cached) || !cached.length) return computed;
  const byId = new Map(cached.map(l => [l.id, l]));
  return computed.map(l => {
    const old = byId.get(l.id);
    if (!old || old.name !== l.name) return l;
    return {
      ...l,
      ...(l.wide == null && Number.isFinite(old.wide) ? { wide: old.wide } : {}),
      ...(l.side == null && old.side ? { side: old.side } : {}),
    };
  });
}

async function resolveAtlasLands(preload, startedAt = Date.now()) {
  const cached = readAtlasLayout();
  const freshP = preload
    ? Promise.all([
        preload.graphP?.catch?.(() => null) ?? null,
        preload.placesP?.catch?.(() => null) ?? null,
        preload.stateP?.catch?.(() => null) ?? null,
      ])
    : null;
  if (freshP) {
    const budget = cached ? 30 : Math.max(40, ATLAS_PRELOAD_WAIT - (Date.now() - startedAt));
    const fast = await Promise.race([
      freshP,
      wait(budget).then(() => null),
    ]);
    if (fast) {
      const computed = enrichFromCached(atlasLandsFromData(fast[0], fast[1], fast[2]), cached);
      const foldersChanged = folderNamesKey(cached) !== folderNamesKey(computed);
      if (computed) {
        // Keep a valid settled client cache when the server hasn't persisted places yet and folders are unchanged.
        if (computed[0]?.settled === false && cached?.[0]?.settled !== false && !foldersChanged) {
          return { lands: cached, freshP: null, fromCache: true };
        }
        // Persist settled layouts or invalidate stale cached folder names when folders changed.
        if (computed[0]?.settled !== false) saveAtlasLayout(computed);
        else if (foldersChanged) saveAtlasLayout([]);
        return { lands: computed, freshP: null, fromCache: false };
      }
      if (fast[0]?.data?.nodes?.length === 0 || fast[0]?.nodes?.length === 0) {
        saveAtlasLayout([]);
        return { lands: null, freshP: null, fromCache: false };
      }
    }
    if (!cached && preload.placesP) {
      const placesOnly = await Promise.race([preload.placesP.catch(() => null), wait(40).then(() => null)]);
      if (placesOnly) {
        const fromPlaces = atlasLandsFromData(null, placesOnly, null);
        if (fromPlaces) return { lands: fromPlaces, freshP, fromCache: false };
      }
    }
  }
  return { lands: cached, freshP, fromCache: Boolean(cached) };
}

/** Shows it on the veil while waits(). hang(src) hangs a picture there. False: there is nothing of it to show yet, and no book. */
export async function show(veil, graph, waits, hang, preload = null) {
  const startedAt = Date.now();
  const want = addressOf(graph);
  let paintedAtlasEarly = null;
  // For Atlas, paint the last kept land layout from localStorage synchronously before any network round-trip
  // so the lands stand in their exact last places immediately (upgrading seamlessly if a saved sight JPEG arrives).
  if (graph === 'atlas' && waits()) {
    const cached = readAtlasLayout();
    if (cached && cached.length && !veil.querySelector('.gv-pic') && !veil.querySelector('.gv-sketch')) {
      const { width, height } = veil.getBoundingClientRect();
      const svg = width && height ? sketchAtlas(cached, Math.round(width), Math.round(height), { bottom: footBottom(veil) }) : null;
      if (svg) {
        veil.append(svg);
        paintedAtlasEarly = cached;
      }
    }
  }
  const res = await fetch(want, { cache: 'no-store' }).catch(() => null),
    last = res?.status === 200 ? await res.blob() : null;
  if (!waits() || addressOf(graph) !== want) return true;
  if (last) {
    const src = URL.createObjectURL(last);
    const probe = new Image();
    probe.src = src;
    const decoded = await probe.decode().then(() => true, () => false);
    if (!waits() || addressOf(graph) !== want) {
      URL.revokeObjectURL(src);
      return true;
    }
    const { width, height } = veil.getBoundingClientRect();
    const rImg = probe.naturalWidth / Math.max(1, probe.naturalHeight);
    const rVeil = width / Math.max(1, height);
    const fits = decoded && probe.naturalWidth > 0 && probe.naturalHeight > 0 &&
      (!(width > 0 && height > 0) || Math.max(rImg / rVeil, rVeil / rImg) <= SHAPE_TOLERANCE);
    if (fits) {
      const pic = hang(src);
      if (pic) {
        pic.addEventListener('load', () => URL.revokeObjectURL(src), { once: true });
        await pic.decode().catch(() => {});
      } else {
        URL.revokeObjectURL(src);
      }
      return true;
    }
    URL.revokeObjectURL(src);
  }
  if (graph === 'atlas') {
    let paintedLands = paintedAtlasEarly;
    const paintAtlas = (lands, { replace = false } = {}) => {
      if (!waits() || addressOf(graph) !== want || veil.querySelector('.gv-pic')) return;
      const existing = veil.querySelector('.gv-sketch');
      if (existing && !replace) return;
      if (!lands || !lands.length) {
        if (replace && existing) existing.remove();
        paintedLands = null;
        return;
      }
      const { width, height } = veil.getBoundingClientRect();
      const svg = width && height ? sketchAtlas(lands, Math.round(width), Math.round(height), { bottom: footBottom(veil) }) : null;
      if (svg) {
        if (existing) existing.replaceWith(svg);
        else veil.append(svg);
        paintedLands = lands;
      }
    };
    const applyFresh = (g, p, s) => {
      if (!g) return;
      const base = paintedLands || readAtlasLayout();
      const computed = enrichFromCached(atlasLandsFromData(g, p, s), base);
      const foldersChanged = folderNamesKey(base) !== folderNamesKey(computed);
      if (computed) {
        if (computed[0]?.settled === false && base?.[0]?.settled !== false && !foldersChanged) return;
        if (computed[0]?.settled !== false) saveAtlasLayout(computed);
        else if (foldersChanged) saveAtlasLayout([]);
        if (!sameLandLayout(paintedLands, computed)) paintAtlas(computed, { replace: true });
      } else if ((g.data?.nodes?.length === 0) || (g.nodes?.length === 0)) {
        saveAtlasLayout([]);
        paintAtlas(null, { replace: true });
      }
    };
    const { lands, freshP } = await resolveAtlasLands(preload, startedAt);
    if (lands) paintAtlas(lands);
    if (freshP) {
      // Never block iframe startup, and when the fresh server answer arrives (e.g. after a folder
      // rename or removal), update the displayed sketch in place so old names never linger.
      freshP.then(([g, p, s]) => applyFresh(g, p, s)).catch(() => {});
    }
    if (preload?.freshP) {
      Promise.all([
        preload.freshP.catch(() => null),
        preload.placesP?.catch?.(() => null) ?? null,
        preload.stateP?.catch?.(() => null) ?? null,
      ]).then(([g, p, s]) => applyFresh(g, p, s)).catch(() => {});
    }
    // For Atlas, when no layout is known yet, show only the empty ground (no globe, no placeholder title).
    return true;
  }
  const books = booksOf(A);
  if (books.length) {
    const { width, height } = veil.getBoundingClientRect();
    const svg = width && height ? sketch(graph, books, Math.round(width), Math.round(height)) : null;
    if (svg) veil.append(svg);
    return Boolean(svg);
  }
  return false;
}

/** Takes its picture once it rests, if you have touched nothing by then: the next time it opens, it looks like that. */
export async function keep(graph, page, plain) {
  if (!page || !page.graph?.resting) return;
  let touched = false;
  const touch = () => (touched = true);
  for (const what of ['pointerdown', 'wheel', 'keydown']) page.addEventListener(what, touch, { once: true, capture: true, passive: true });
  const as = addressOf(graph),
    good = () => !touched && plain() && as === addressOf(graph);
  for (let i = 0; i < REST && good(); i++) {
    await wait(1000);
    if (good() && page.graph?.resting?.()) break;
  }
  if (!good() || !page.graph?.resting?.()) return;
  const picture = await page.graph.picture({ width: Math.min(1600, page.innerWidth), quality: 0.8 });
  if (good()) await api('POST', as, picture, { raw: true, headers: { 'Content-Type': 'image/jpeg' } });
}

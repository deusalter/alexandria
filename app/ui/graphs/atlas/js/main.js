/* The Atlas: everything you have, as one living map. Every folder is a land, a folder in it a land within that land, and every note
   a point that you can take hold of; what is linked hangs together and follows. It draws (draw.js), writes (names.js) and is moved
   (sim.js, in a worker of its own); what the app shows around it goes through ../../hosted.js, as for every graph. */
import { createRest } from '../../rest.js';
import { hosted } from '../../hosted.js';
import { createCame } from '../../came.js';
import { onGone } from '../../live.js';
import { makeWheelKind } from '../../../js/wheel.js';
import { readDress, mix, hex, assignLandHues, stepContrast, legacyIndexFor, oklabDistance } from './dress.js';
import { createDraw } from './draw.js';
import { createNames } from './names.js';
import { closer, layLands, readLands } from './lands.js';
import { createArranged } from './arranged.js';
import { createLandMenu } from './land-menu.js';
import { createLegend } from './legend.js';

const Q = new URLSearchParams(location.search),
  still = matchMedia('(prefers-reduced-motion: reduce)');
const canvas = document.getElementById('gl');
const PLACES = '/api/graph/places?graph=atlas';
const NEAREST = 14, // the largest zoom
  WIDE = 128; // as in draw.js
const KIND = { work: 1, manuscript: 2, scene: 2, passage: 3 };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const step = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

function claimPreload() {
  try {
    if (window.parent !== window && typeof window.parent.__axTakeAtlasPreload === 'function') {
      const p = window.parent.__axTakeAtlasPreload();
      if (p) return p;
    }
  } catch {}
  const graphP = fetch('/api/graph?shape=atlas&stale=1&skeleton=1', { cache: 'no-store' }).then(async r => {
    if (!r.ok) throw new Error('The graph could not be read.');
    return {
      data: await r.json(),
      stale: r.headers.get('x-graph-stale') === '1',
      skeleton: r.headers.get('x-graph-skeleton') === '1',
    };
  });
  const placesP = fetch(PLACES, { cache: 'no-store' }).then(r => (r.status === 200 ? r.json() : null)).catch(() => null);
  const stateP = fetch('/api/state', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
  const freshP = graphP.then(
    res => (res.stale
      ? fetch('/api/graph?shape=atlas', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null)
      : null),
    () => null,
  );
  return { graphP, placesP, stateP, freshP };
}

function atlasSig(g) {
  if (!g || !Array.isArray(g.nodes)) return '';
  const n = g.nodes
    .map(x => `${x.id}\x1f${x.label || ''}\x1f${x.land ?? ''}\x1f${x.type || ''}\x1f${x.year ?? ''}\x1f${x.provenance || ''}\x1f${x.folder || ''}`)
    .join('\x1e');
  const l = (g.lands || []).map(x => `${x.id}\x1f${x.parent ?? ''}\x1f${x.name || ''}`).join('\x1e');
  const e = (g.edges || [])
    .map(x => `${x.source}:${x.target}:${x.kind || ''}:${x.provenance || ''}:${x.weight ?? ''}:${x.discovery || ''}:${x.why || ''}`)
    .join('\x1e');
  return `${g.nodes.length}|${(g.edges || []).length}|${n}|${l}|${e}`;
}

function hasUnseenInFresh(freshG, curG) {
  if (!freshG || !Array.isArray(freshG.nodes) || !curG || !Array.isArray(curG.nodes)) return false;
  const curNodes = new Map(curG.nodes.map(n => [n.id, n]));
  for (const n of freshG.nodes) {
    const cur = curNodes.get(n.id);
    if (!cur || cur.label !== n.label || (cur.land ?? '') !== (n.land ?? '')) return true;
  }
  const curLands = new Map((curG.lands || []).map(l => [l.id, l]));
  for (const l of (freshG.lands || [])) {
    const cur = curLands.get(l.id);
    if (!cur || cur.name !== l.name || (cur.parent ?? '') !== (l.parent ?? '')) return true;
  }
  return false;
}

function primaryFamily(stack) {
  const first = String(stack || '').split(',')[0].trim();
  if (!first || /^(serif|sans-serif|monospace|system-ui|ui-serif|ui-sans-serif|ui-monospace)$/i.test(first)) return '';
  return first;
}

// Start/claim data fetches BEFORE WebGL2 init so server work and GPU init run in parallel,
// and pre-size the canvas backing store once to avoid discarding a 300x150 default buffer.
const preload = claimPreload();
const initW = Math.max(1, innerWidth), initH = Math.max(1, innerHeight);
const initDpr = Math.min(devicePixelRatio || 1, 2);
canvas.width = Math.round(initW * initDpr);
canvas.height = Math.round(initH * initDpr);

const draw = createDraw(canvas);
if (!draw) document.getElementById('nogl').hidden = false;
else begin().catch(e => { console.error(e); });

async function begin() {
  const [graphRes, kept, savedState] = await Promise.all([
    preload.graphP,
    preload.placesP,
    preload.stateP,
  ]);
  let graph = graphRes?.data || graphRes;
  let isSkeleton = Boolean(graphRes?.skeleton || graph?.skeleton);
  let nodes = graph.nodes, edges = graph.edges, N = nodes.length;
  // User's hand-made overrides stored in state.json key `atlas` (`{ moved, colours, shut, changes, redo }`).
  const rawAtlas = savedState?.state?.atlas || {};
  const savedMoved = rawAtlas.moved && typeof rawAtlas.moved === 'object' && !Array.isArray(rawAtlas.moved) ? rawAtlas.moved : {};
  function saveUserAtlas() {
    if (!arranged) return;
    const value = arranged.exportUserState();
    const body = JSON.stringify({ key: 'atlas', value });
    const bytes = new TextEncoder().encode(body).length;
    fetch('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body,
      ...(bytes <= 60000 ? { keepalive: true } : {}),
    }).catch(() => {});
  }
  // ---------- what there is ----------
  function measureGraph(gNodes, gEdges, skeleton = false) {
    const count = gNodes.length;
    const d = new Float32Array(count), t = gNodes.map(() => []);
    // A tie nobody made (a note says another's name) counts for less than a link: in how large a note is, and in how it pulls.
    gEdges.forEach((e, k) => {
      if (e.source === e.target) return;
      const w = e.kind === 'mentions' ? 0.35 : 1;
      d[e.source] += w; d[e.target] += w;
      t[e.source].push(k); t[e.target].push(k);
    });
    const s = new Float32Array(count), w = new Float32Array(count), r = new Float32Array(count);
    const defaultWeight = skeleton && gEdges.length === 0 ? 0.85 : 0;
    gNodes.forEach((n, i) => {
      const sq = Math.sqrt(d[i]);
      s[i] = n.type === 'work' ? Math.min(15, 9 + sq * 0.5) : KIND[n.type] === 2 ? 7.5 : n.type === 'passage' ? 2.6 : Math.min(12, 2.35 + 0.72 * sq);
      w[i] = n.type === 'work' ? 2.2 : (defaultWeight || Math.min(3.4, sq * 0.42));
      r[i] = (n.type === 'work' ? 9 : KIND[n.type] === 2 ? 5 : 0) + sq;
    });
    return { deg: d, tied: t, size: s, weight: w, rank: r };
  }
  let { deg, tied, size, weight, rank } = measureGraph(nodes, edges, isSkeleton);
  let { lands, landOf } = readLands(nodes, graph.lands || []);
  // Detect folders renamed on disk while the graph was closed so places, pins, colours and shut state survive.
  let keptData = kept;
  let offlineRenamedAtlas = false;
  if (kept?.lands && kept?.nodes) {
    const curLandIds = new Set(lands.map(l => l.id));
    const missingOldIds = Object.keys(kept.lands).filter(id => !curLandIds.has(id));
    const missingNewLands = lands.filter(l => !kept.lands[l.id]);
    if (missingOldIds.length && missingNewLands.length) {
      const oldRelsById = new Map();
      for (const oldId of missingOldIds) {
        const prefix = `note:${oldId}/`;
        const set = new Set();
        for (const nid of Object.keys(kept.nodes)) {
          if (nid.startsWith(prefix)) set.add(nid.slice(prefix.length));
        }
        if (set.size) oldRelsById.set(oldId, set);
      }
      const newRelsById = new Map();
      for (const nl of missingNewLands) {
        const prefix = `note:${nl.id}/`;
        const set = new Set();
        for (const n of nodes) {
          if (n?.id?.startsWith(prefix)) set.add(n.id.slice(prefix.length));
        }
        if (set.size) newRelsById.set(nl.id, set);
      }
      const depthOfId = id => (String(id || '').match(/\//g) || []).length;
      const cands = [];
      for (const [oldId, oSet] of oldRelsById) {
        const od = depthOfId(oldId);
        for (const [newId, nSet] of newRelsById) {
          if (depthOfId(newId) !== od) continue;
          let shared = 0;
          for (const rel of oSet) if (nSet.has(rel)) shared++;
          const ratio = shared / Math.max(oSet.size, nSet.size);
          if (shared >= 1 && ratio >= 0.6) cands.push({ oldId, newId, ratio, shared });
        }
      }
      cands.sort((a, b) => b.ratio - a.ratio || b.shared - a.shared);
      const offTo = new Map();
      const usedNew = new Set();
      for (const c of cands) {
        if (offTo.has(c.oldId) || usedNew.has(c.newId)) continue;
        offTo.set(c.oldId, c.newId);
        usedNew.add(c.newId);
      }
      if (offTo.size) {
        const remapLandKey = id => {
          if (offTo.has(id)) return offTo.get(id);
          for (const [o, n] of offTo) if (id.startsWith(o + '/')) return n + id.slice(o.length);
          return id;
        };
        const remapObjKeys = obj => {
          if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
          const out = {};
          let ch = false;
          for (const [k, v] of Object.entries(obj)) {
            const nk = remapLandKey(k);
            if (nk !== k) ch = true;
            out[nk] = v;
          }
          if (ch) offlineRenamedAtlas = true;
          return out;
        };
        const nextKeptLands = {};
        for (const [k, v] of Object.entries(kept.lands)) nextKeptLands[remapLandKey(k)] = v;
        const nextKeptNodes = {};
        for (const [nid, pt] of Object.entries(kept.nodes)) {
          let mapped = nid;
          if (nid.startsWith('note:')) {
            for (const [o, n] of offTo) {
              const pfx = `note:${o}/`;
              if (nid.startsWith(pfx)) { mapped = `note:${n}/${nid.slice(pfx.length)}`; break; }
            }
          }
          nextKeptNodes[mapped] = pt;
        }
        const nextKeptHues = {};
        if (kept.hues && typeof kept.hues === 'object') {
          for (const [th, hmap] of Object.entries(kept.hues)) {
            nextKeptHues[th] = hmap && typeof hmap === 'object' ? Object.fromEntries(Object.entries(hmap).map(([k, v]) => [remapLandKey(k), v])) : hmap;
          }
        }
        keptData = { ...kept, lands: nextKeptLands, nodes: nextKeptNodes, ...(kept.hues ? { hues: nextKeptHues } : {}) };
        if (rawAtlas && typeof rawAtlas === 'object') {
          if (rawAtlas.moved) rawAtlas.moved = remapObjKeys(rawAtlas.moved);
          if (rawAtlas.colours) rawAtlas.colours = remapObjKeys(rawAtlas.colours);
          if (rawAtlas.colourFamilies) rawAtlas.colourFamilies = remapObjKeys(rawAtlas.colourFamilies);
          if (rawAtlas.colourExact) rawAtlas.colourExact = remapObjKeys(rawAtlas.colourExact);
          if (rawAtlas.shut) rawAtlas.shut = remapObjKeys(rawAtlas.shut);
          for (const listKey of ['changes', 'redo']) {
            if (!Array.isArray(rawAtlas[listKey])) continue;
            for (const e of rawAtlas[listKey]) {
              if (!e || typeof e !== 'object') continue;
              if (typeof e.land === 'string') {
                const nl = remapLandKey(e.land);
                if (nl !== e.land) { e.land = nl; offlineRenamedAtlas = true; }
              }
              if (e.prevLands) e.prevLands = remapObjKeys(e.prevLands);
              if (e.afterLands) e.afterLands = remapObjKeys(e.afterLands);
            }
          }
        }
      }
    }
  }
  // Apply any server-detected offline folder renames to rawAtlas too (in case stateP raced with placesP).
  if (kept?.renamed && typeof kept.renamed === 'object' && rawAtlas && typeof rawAtlas === 'object') {
    const srvMap = new Map(Object.entries(kept.renamed));
    if (srvMap.size) {
      const remapSrv = id => {
        if (srvMap.has(id)) return srvMap.get(id);
        for (const [o, n] of srvMap) if (id.startsWith(o + '/')) return n + id.slice(o.length);
        return id;
      };
      const remapSrvObj = obj => {
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
        const out = {};
        for (const [k, v] of Object.entries(obj)) out[remapSrv(k)] = v;
        return out;
      };
      if (rawAtlas.moved) rawAtlas.moved = remapSrvObj(rawAtlas.moved);
      if (rawAtlas.colours) rawAtlas.colours = remapSrvObj(rawAtlas.colours);
      if (rawAtlas.colourFamilies) rawAtlas.colourFamilies = remapSrvObj(rawAtlas.colourFamilies);
      if (rawAtlas.colourExact) rawAtlas.colourExact = remapSrvObj(rawAtlas.colourExact);
      if (rawAtlas.shut) rawAtlas.shut = Array.isArray(rawAtlas.shut) ? rawAtlas.shut.map(remapSrv) : remapSrvObj(rawAtlas.shut);
      for (const listKey of ['changes', 'redo']) {
        if (!Array.isArray(rawAtlas[listKey])) continue;
        for (const e of rawAtlas[listKey]) {
          if (!e || typeof e !== 'object') continue;
          if (typeof e.land === 'string') e.land = remapSrv(e.land);
          if (e.prevLands) e.prevLands = remapSrvObj(e.prevLands);
          if (e.afterLands) e.afterLands = remapSrvObj(e.afterLands);
        }
      }
    }
  }
  const activeSavedMoved = rawAtlas.moved && typeof rawAtlas.moved === 'object' && !Array.isArray(rawAtlas.moved) ? rawAtlas.moved : savedMoved;
  const first = layLands(nodes, lands, landOf, weight);
  const stays = asItWas(keptData, first); // how much of it lay somewhere before, 0 to 1
  // Apply hand-moved land positions from state.json (`atlas.moved`) so manual placements persist even without cache.
  const shiftLandInFirst = (k, dx, dy) => {
    const x = lands[k];
    x.x += dx; x.y += dy;
    for (const i of x.own) { first[2 * i] += dx; first[2 * i + 1] += dy; }
    for (const c of x.kids) shiftLandInFirst(c, dx, dy);
  };
  let anyPinned = false;
  let userMovedAny = Object.keys(activeSavedMoved).length > 0;
  if (keptData?.lands && typeof keptData.lands === 'object') {
    for (const v of Object.values(keptData.lands)) {
      if (Array.isArray(v) && v[2]) { anyPinned = true; userMovedAny = true; break; }
    }
  }
  lands.forEach((l, idx) => {
    const mv = activeSavedMoved[l.id];
    if (!Array.isArray(mv) || mv.length < 2 || !Number.isFinite(mv[0]) || !Number.isFinite(mv[1])) return;
    shiftLandInFirst(idx, mv[0] - l.x, mv[1] - l.y);
    const p = l.parent < 0 ? null : lands[l.parent];
    l.hx = l.x - (p ? p.x : 0);
    l.hy = l.y - (p ? p.y : 0);
    l.pinned = true;
    anyPinned = true;
    userMovedAny = true;
  });
  let didTidy = Boolean(stays >= 0.5 && keptData?.tidied === true);
  let needsUntidiedUpgrade = Boolean(stays >= 0.5 && keptData && keptData.tidied !== true && !userMovedAny);
  // When places cache is gone and a hand-placed land overlaps another, push unpinned lands apart once; pinned lands stay.
  if (!stays && anyPinned) {
    for (let pass = 0; pass < 24; pass++) {
      let pushed = false;
      for (let a = 0; a < lands.length; a++) {
        for (let b = a + 1; b < lands.length; b++) {
          const A = lands[a], B = lands[b];
          if (A.parent !== B.parent) continue;
          const gap = A.parent < 0 ? 60 : 12;
          let dx = B.x - A.x, dy = B.y - A.y, d = Math.hypot(dx, dy);
          if (d < 0.01) { dx = (b - a) * 1.3; dy = 1; d = Math.hypot(dx, dy); }
          const need = A.r + B.r + gap;
          if (d >= need - 0.5) continue;
          if (A.pinned && B.pinned) continue;
          pushed = true;
          const over = need - d;
          const ux = dx / d, uy = dy / d;
          if (A.pinned && !B.pinned) shiftLandInFirst(b, ux * over, uy * over);
          else if (B.pinned && !A.pinned) shiftLandInFirst(a, -ux * over, -uy * over);
          else {
            shiftLandInFirst(a, -ux * over * 0.5, -uy * over * 0.5);
            shiftLandInFirst(b, ux * over * 0.5, uy * over * 0.5);
          }
        }
      }
      if (!pushed) break;
    }
    lands.forEach(l => {
      const p = l.parent < 0 ? null : lands[l.parent];
      l.hx = l.x - (p ? p.x : 0);
      l.hy = l.y - (p ? p.y : 0);
    });
  }
  for (const l of lands) (l.there = 1), (l.lit = false);
  /** Puts everything back where it lay the last time. What is new begins in the middle of its land. */
  function asItWas(kept, place) {
    const before = kept?.nodes || {}, was = nodes.map(n => before[n.id] || null), share = was.filter(Boolean).length / Math.max(1, N);
    if (share < 0.5) return 0;
    lands.forEach((l, k) => {
      const p = l.parent < 0 ? null : lands[l.parent], [x, y, pinned] = kept.lands?.[l.id] || [l.hx + (p ? p.x : 0), l.hy + (p ? p.y : 0), false], known = l.own.filter(i => was[i]);
      const mx = known.reduce((s, i) => s + was[i][0], 0) / (known.length || 1), my = known.reduce((s, i) => s + was[i][1], 0) / (known.length || 1);
      l.x = x; l.y = y; l.hx = x - (p ? p.x : 0); l.hy = y - (p ? p.y : 0);
      if (pinned) l.pinned = true;
      if (known.length) (l.ox = mx - x), (l.oy = my - y);
      l.own.forEach((i, nth) => {
        const [a, b] = was[i] || [x + l.ox + Math.cos(nth * 2.4) * (6 + nth % 9), y + l.oy + Math.sin(nth * 2.4) * (6 + nth % 9)];
        place[2 * i] = a; place[2 * i + 1] = b;
      });
    });
    return share;
  }
  const topOf = k => { while (k >= 0 && lands[k].parent >= 0) k = lands[k].parent; return k; };
  const sortTops = ls => ls.map((l, k) => k).filter(k => ls[k].parent < 0).sort((a, b) => ls[b].all - ls[a].all || (ls[a].id < ls[b].id ? -1 : ls[a].id > ls[b].id ? 1 : a - b));
  let tops = sortTops(lands);
  const membersOf = k => { const all = [], go = x => { for (const i of lands[x].own) all.push(i); lands[x].kids.forEach(go); }; go(k); return all; };

  let hover = -1, hoverLand = -1, hoverStrait = null, chosen = -1, chosenLink = -1, chosenStrait = null, chosenStraitMembers = null, litSet = null, dimNow = 0, dimGoal = 0, drag = null, app = null, arranged = null;
  let localGraph = null, localClosing = null, localProg = 0, localEasing = false, orphanList = null;
  let shutEasing = false, onlyEasing = false, colourT = 1, growing = false, fading = [];
  let stalePending = Boolean(graphRes?.stale);
  let staleRetryTimer = 0, staleRetryAttempts = 0, staleFetchInFlight = Boolean(graphRes?.stale && preload.freshP), staleHidden = false, staleDisposed = false, staleReaskAfterLive = false, deferredFresh = null;
  let liveGen = 0;

  // ---------- the scheduler, the view ----------
  const cam = { x: 0, y: 0, k: 0.5 }, to = { x: 0, y: 0, k: 0.5 };
  const BORN_SPAN = 0.26;
  let slow = 0, // 1: the view goes along with the lands, not with you
    anchor = null, // the place in the world that stays under the pointer while you go nearer
    W = innerWidth, H = innerHeight, dpr = 1, grain = 1, grown = null, travels = false, titlesMove = true, born = still.matches ? -1e9 : 0, clock = 0;
  const sched = createRest({
    busy: () => travels || titlesMove || moving || goal != null || drag != null || dimNow !== dimGoal || litDirty || shutEasing || onlyEasing || localEasing || growing || fading.length > 0 || colourT < 1 || clock - born < BORN_SPAN || (hover >= 0 && !still.matches && dimNow > 0),
    hasDecor: () => false,
    onResize: () => resize(),
    onShow: () => {
      staleHidden = false;
      worker.postMessage({ op: 'sleep', on: false });
      retryStaleNow();
    },
    onHide: () => {
      staleHidden = true;
      clearStaleTimer();
      worker.postMessage({ op: 'sleep', on: true });
      keepPlaces(true);
    },
    travels: () => travels && !drag,
    onGrain: k => { grain = k; resize(true); },
  });
  const came = createCame(graph, sched);
  const names = createNames(document.getElementById('names'), { nodes, lands, size, rank, edges, landOf });
  let sizedOnce = false, resizeCount = 0, bufferResizeCount = 0;
  function resize(onlyGrain = false) {
    const nw = Math.max(1, innerWidth), nh = Math.max(1, innerHeight);
    const ndpr = draw.software ? 1 : Math.min(devicePixelRatio || 1, 2);
    const tw = Math.round(nw * ndpr * grain), th = Math.round(nh * ndpr * grain);
    const sizeChanged = !sizedOnce || nw !== W || nh !== H || ndpr !== dpr;
    const bufChanged = canvas.width !== tw || canvas.height !== th;
    W = nw; H = nh; dpr = ndpr;
    if (bufChanged) {
      bufferResizeCount++;
      canvas.width = tw; canvas.height = th;
    }
    if (!onlyGrain && sizeChanged) {
      sizedOnce = true;
      resizeCount++;
      names.size(W, H, dpr); // what is written stays sharp, however fast you go
      if (chosen < 0 && chosenLink < 0 && !chosenStrait && !localGraph && !drag) {
        if (follows || (lastWholeK > 0 && cam.k <= lastWholeK * 1.15)) {
          follows = true;
          goTo(whole_());
        } else {
          const [nx, ny] = keepIn(cam.x, cam.y);
          cam.x = to.x = nx; cam.y = to.y = ny;
        }
      } else if (localGraph && !drag) {
        const f = room();
        const pts = [...localGraph.pos.entries()].map(([i, [x, y]]) => [x, y, size[i] + 24]);
        goTo(around(pts, f, 2.4, 1.32));
      } else if (!drag) {
        const [nx, ny] = keepIn(cam.x, cam.y);
        cam.x = to.x = nx; cam.y = to.y = ny;
      }
    }
    if (bufChanged || sizeChanged) sched.nudge();
  }
  const near = () => 0.98 * cam.k ** 0.62;
  const limit = () => clamp((lastWholeK || whole_()[2]) * 0.6, 0.02, 1);
  /** The view that holds these points: x, y and zoom. */
  function around(points, free, most = 3.2, air = 1.12) {
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const [x, y, d = 0] of points) { l = Math.min(l, x - d); r = Math.max(r, x + d); t = Math.min(t, y - d); b = Math.max(b, y + d); }
    if (l > r) return [0, 0, 0.5];
    const k = clamp(Math.min(free.w / ((r - l) * air + 1), free.h / ((b - t) * air + 1)), 0.02, most);
    return [(l + r) / 2 + (W / 2 - free.x - free.w / 2) / k, (t + b) / 2 + (H / 2 - free.y - free.h / 2) / k, k];
  }
  /** The part of the window that nothing of the app covers now. Its card is there only while something is chosen. */
  const room = () => { const f = app?.free() || { x: 0, y: 0, w: W, h: H - 64 }; return chosen < 0 && chosenLink < 0 && !chosenStrait && orphanList == null ? { ...f, x: 0, w: W } : f; };
  /** Where a land lies now, with its name as it is at this zoom: [left, top, right, bottom]. */
  function boxOf(k, zoom, laid = names.lay(at, zoom, N, posGen)) {
    const s = laid[k];
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const i of membersOf(k)) { const x = at[2 * i], y = at[2 * i + 1]; if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y; }
    return [
      Math.min(l - 55, s.x - s.w / 2),
      Math.min(t - 55, lands[k].name ? s.y - (s.px * 0.6) / zoom : Infinity),
      Math.max(r + 55, s.x + s.w / 2),
      Math.max(b + 55, lands[k].name ? s.y + (s.px * 0.6) / zoom : -Infinity),
    ];
  }
  /** The view that holds these lands. Their names are larger in the world the further away you are, so it is looked for three times. */
  function holdingLands(list, free, most, air) {
    let v = null;
    for (let turn = 0, zoom = 0.6; turn < 3; turn++, zoom = v[2]) { const laid = names.lay(at, zoom, N, posGen); v = holding(list.map(k => boxOf(k, zoom, laid)), free, most, air); }
    return v;
  }
  const holding = (boxes, free, most, air) => around(boxes.flatMap(([l, t, r, b]) => [[l, t], [r, b]]), free, most, air);
  let lastWholeK = 0, wholeCache = null, wholeCacheKey = '';
  const whole_ = () => {
    const f = room();
    const key = `${posGen}|${f.x}|${f.y}|${f.w}|${f.h}|${tops.length}`;
    if (wholeCache && wholeCacheKey === key) return wholeCache;
    const v = holdingLands(tops, { x: f.x + 28, y: f.y + 26, w: f.w - 56, h: f.h - 52 }, 3.2, 1);
    lastWholeK = v[2];
    wholeCache = v;
    wholeCacheKey = key;
    return v;
  };
  let follows = true; // the view holds everything until you go somewhere yourself
  const goTo = ([x, y, k]) => { anchor = null; to.x = x; to.y = y; to.k = clamp(k, 0.015, NEAREST); travels = true; sched.wake(); };
  const jump = v => { goTo(v); Object.assign(cam, to); travels = false; };

  // ---------- where everything is ----------
  let rows = Math.max(1, Math.ceil((N + lands.length) / WIDE));
  let at = new Float32Array(rows * WIDE * 2), goal = null, moving = true;
  at.set(first);
  lands.forEach((l, k) => { at[2 * (N + k)] = l.x; at[2 * (N + k) + 1] = l.y; });
  // Reusable draw buffer & precomputed shut-land tables so 60 fps holds even with thousands of shut notes.
  let drawAt = new Float32Array(at.length);
  drawAt.set(at);
  let drawAtDirty = true, anyShut = false, posGen = 1, gpuAtGen = 0;
  let worldBounds = null, worldBoundsGen = -1;
  let marksDirty = true, litDirty = true, lastMarksChosen = -2, lastMarksLink = -2, lastMarksOnly = null, lastMarksBack = false, lastBornDone = false;
  let shutNodeLand = new Int32Array(N).fill(-1);
  let shutNodeHasOut = new Uint8Array(N);
  let shutLandAnc = new Int32Array(lands.length).fill(-1);
  let shutProg = new Float32Array(lands.length);
  let shutGoal = new Float32Array(lands.length);
  let shutActiveNodes = [];
  function syncShutCache(instant = still.matches) {
    const shutSet = arranged?.shutSet();
    const hasAny = Boolean(shutSet && shutSet.size > 0);
    let changed = false;
    for (let k = 0; k < lands.length; k++) {
      let anc = -1;
      if (hasAny) {
        for (let a = k; a >= 0; a = lands[a].parent) {
          if (shutSet.has(a)) anc = a;
        }
      }
      shutLandAnc[k] = anc;
      const g = anc === k ? 1 : 0;
      if (shutGoal[k] !== g) { shutGoal[k] = g; changed = true; }
      if (instant) shutProg[k] = g;
    }
    let active = false;
    for (let k = 0; k < lands.length; k++) {
      if (shutGoal[k] > 0 || shutProg[k] > 0) { active = true; break; }
    }
    anyShut = active;
    if (!active) {
      shutNodeLand.fill(-1);
      shutNodeHasOut.fill(0);
      shutActiveNodes = [];
      drawAtDirty = true;
      marksDirty = true;
      posGen++;
      if (changed) sched.wake();
      return;
    }
    const act = [];
    for (let i = 0; i < N; i++) {
      let sk = -1;
      for (let a = landOf[i]; a >= 0; a = lands[a].parent) {
        if (shutGoal[a] > 0 || shutProg[a] > 0) sk = a;
      }
      shutNodeLand[i] = sk;
      if (sk >= 0) act.push(i);
    }
    shutActiveNodes = act;
    shutNodeHasOut.fill(0);
    for (let p = 0; p < act.length; p++) {
      const i = act[p], sk = shutNodeLand[i], list = tied[i];
      for (let t = 0; t < list.length; t++) {
        const e = edges[list[t]];
        const other = e.source === i ? e.target : e.source;
        if (shutNodeLand[other] !== sk) { shutNodeHasOut[i] = 1; break; }
      }
    }
    drawAtDirty = true;
    marksDirty = true;
    posGen++;
    if (changed) sched.wake();
  }
  function buildSimLinks() {
    const out = [];
    edges.forEach(e => {
      const { source: a, target: b } = e;
      if (a === b) return;
      const same = landOf[a] === landOf[b], home = same || topOf(landOf[a]) === topOf(landOf[b]);
      // What a note only says does not move it out of its land: that would be the end of the lands.
      if (e.kind === 'mentions' && !same) return;
      const pull = (e.kind === 'mentions' ? 0.3 : 1) / Math.max(1, Math.min(deg[a], deg[b]));
      out.push(a, b, same ? 0.34 * pull : home ? 0.045 * pull : 0.012 * pull, (same ? 26 : home ? 60 : 110) + size[a] + size[b]);
    });
    return out;
  }
  let links = buildSimLinks();
  const worker = new Worker(new URL('./sim.js', import.meta.url));
  function clearStaleTimer() {
    if (staleRetryTimer) {
      clearTimeout(staleRetryTimer);
      staleRetryTimer = 0;
    }
  }
  function scheduleStaleRetry() {
    if (!stalePending || staleDisposed || staleHidden || staleRetryTimer || staleFetchInFlight) return;
    const delays = [400, 1000, 2500, 5000];
    const wait = delays[Math.min(staleRetryAttempts, delays.length - 1)];
    staleRetryAttempts++;
    staleRetryTimer = setTimeout(() => {
      staleRetryTimer = 0;
      if (stalePending && !staleDisposed && !staleHidden) void fetchFreshStale();
    }, wait);
  }
  async function settleFresh(freshGraph, startedGen) {
    if (staleDisposed) return;
    if (!freshGraph || !Array.isArray(freshGraph.nodes)) {
      if (stalePending) scheduleStaleRetry();
      return;
    }
    if (liveUpdating) {
      deferredFresh = { freshGraph, startedGen };
      return;
    }
    if (liveGen > startedGen) {
      if (hasUnseenInFresh(freshGraph, graph)) {
        void fetchFreshStale();
        return;
      }
      stalePending = false;
      staleRetryAttempts = 0;
      clearStaleTimer();
      return;
    }
    stalePending = false;
    staleRetryAttempts = 0;
    clearStaleTimer();
    if (atlasSig(freshGraph) === atlasSig(graph)) return;
    await applyLiveUpdate(null, freshGraph, { fromStale: true });
  }
  async function fetchFreshStale() {
    if (!stalePending || staleDisposed || staleFetchInFlight) return;
    clearStaleTimer();
    staleFetchInFlight = true;
    const startedGen = liveGen;
    let freshGraph = null;
    try {
      freshGraph = await fetch('/api/graph?shape=atlas', { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .catch(() => null);
    } finally {
      staleFetchInFlight = false;
    }
    await settleFresh(freshGraph, startedGen);
  }
  function retryStaleNow() {
    if (!stalePending || staleDisposed || staleFetchInFlight) return;
    staleRetryAttempts = 0;
    clearStaleTimer();
    void fetchFreshStale();
  }
  onGone(() => { staleDisposed = true; clearStaleTimer(); keepPlaces(true); worker.terminate(); });
  const landsFor = () => lands.map(l => { const [nw, nh] = names.ofLand(l); return { x: l.x, y: l.y, hx: l.hx, hy: l.hy, ox: l.ox, oy: l.oy, r: l.r, ownR: l.ownR, parent: l.parent, gap: l.parent < 0 ? 60 : 12, ny: l.ny, nw: nw / 2 + 4, nh: nh / 2 + 3 }; });
  const start = alpha => worker.postMessage({ op: 'start', places: at.slice(0, 2 * N), size: size, weight, land: landOf, lands: landsFor(), links: Float32Array.from(links), alpha });
  worker.onmessage = ({ data }) => {
    if (data.op === 'still') {
      moving = false;
      if (followLand >= 0 && chosen < 0 && !drag) {
        const target = followLand;
        followLand = -1;
        const f = room();
        const v = holdingLands([target], { x: f.x + 24, y: f.y + 24, w: f.w - 48, h: f.h - 48 }, 6, 1.04);
        enteredLand = target;
        enteredZoom = v[2];
        goTo(v);
      } else if (follows && chosen < 0 && !drag) {
        goTo(whole_()), (slow = 1);
      }
      if (look && recomputeStraitBends()) refreshStraitBends();
      keepPlaces();
      sched.nudge();
      return;
    }
    moving = true;
    if (goal) worker.postMessage({ op: 'back', places: goal }, [goal.buffer]);
    goal = data.places;
    if (tidy.length && data.alpha < tidy[0]) {
      if (userMovedAny || (!follows && followLand < 0)) {
        tidy.length = 0;
      } else {
        tidy.shift();
        together(goal);
        if (tidy.length === 0) didTidy = true;
      }
    }
    if (follows && !drag && chosen < 0 && !still.matches) slow = 1;
    sched.nudge();
  };
  /** Once the notes have found each other their lands are smaller than at first, and not round: the lands move together, so that
      there is no more water between them than they need. Only the first time: after that everything stays where it is. */
  const tidy = isSkeleton ? [] : (!stays ? [0.42, 0.16] : needsUntidiedUpgrade ? [0.16] : []);
  function together(now) {
    const discs = lands.map(() => []), far = lands.map(() => 0);
    lands.forEach((l, k) => {
      if (!l.own.length) return;
      let x = 0, y = 0;
      for (const i of l.own) (x += now[2 * i] / l.own.length), (y += now[2 * i + 1] / l.own.length);
      const off = l.own.map(i => Math.hypot(now[2 * i] - x, now[2 * i + 1] - y) + size[i]).sort((a, b) => a - b);
      discs[k].push([x, y, off[Math.floor((off.length - 1) * 0.96)] + 14]);
    });
    const zoom = Math.max(0.3, cam.k), laid = names.lay(now, zoom, N), home = lands.map((l, k) => [now[2 * (N + k)], now[2 * (N + k) + 1]]), moved = lands.map(() => [0, 0]);
    // From the innermost lands outwards: what belongs to a land is moved together, then the land is one shape for the one around it.
    const groups = new Map();
    lands.forEach((l, k) => { const g = groups.get(l.parent) || []; g.push(k); groups.set(l.parent, g); });
    const shape = k => [...discs[k], ...lands[k].kids.flatMap(c => shape(c).map(([x, y, r]) => [x + moved[c][0], y + moved[c][1], r])), ...nameDiscs(k)];
    const nameDiscs = k => {
      const s = laid[k], r = (s.px * 0.55) / zoom, out = [];
      if (!s.shown) return out;
      for (let x = -s.w / 2 + r; x <= s.w / 2 - r + 0.1; x += Math.max(r * 1.6, 4)) out.push([s.x + x, s.y, r]);
      return out;
    };
    for (let depth = Math.max(...lands.map(l => l.depth)); depth >= 0; depth--)
      for (const [parent, kids] of groups) {
        if (lands[kids[0]].depth !== depth) continue;
        const f = room(), each = kids.map(k => ({ k, x: 0, y: 0, discs: shape(k) })).filter(o => o.discs.length);
        // measured from the middle of all of them
        for (const o of each) { const m = middle(o.discs); o.x = m[0]; o.y = m[1]; o.x0 = o.x; o.y0 = o.y; o.discs = o.discs.map(([x, y, r]) => [x - m[0], y - m[1], r]); }
        if (parent >= 0 && discs[parent].length) { const [x, y, r] = discs[parent][0]; each.push({ k: -1, x, y, x0: x, y0: y, discs: [[0, 0, r]] }); }
        closer(each, depth ? [0, 26, 12, 8][Math.min(3, depth)] : 160, depth ? 1 : clamp(f.h / f.w, 0.5, 1));
        const still_ = each.find(o => o.k < 0), dx = still_ ? still_.x - still_.x0 : 0, dy = still_ ? still_.y - still_.y0 : 0;
        for (const o of each) if (o.k >= 0) moved[o.k] = lands[o.k].pinned ? [0, 0] : [o.x - o.x0 - dx, o.y - o.y0 - dy];
      }
    worker.postMessage({ op: 'homes', homes: lands.map((l, k) => (l.parent < 0 ? [home[k][0] + moved[k][0], home[k][1] + moved[k][1]] : [home[k][0] - home[l.parent][0] + moved[k][0], home[k][1] - home[l.parent][1] + moved[k][1]])) });
  }
  const middle = discs => { let x = 0, y = 0, w = 0; for (const [a, b, r] of discs) (x += a * r * r), (y += b * r * r), (w += r * r); return [x / w, y / w]; };
  function publishLayout(from = goal || at) {
    if (window.parent === window || isSkeleton) return;
    if (!lands.length) {
      window.parent.postMessage({ type: 'atlas.layout', lands: [] }, location.origin);
      return;
    }
    const r = v => Math.round(v * 10) / 10;
    const boundsOf = (k, acc) => {
      const l = lands[k];
      for (const i of l.own) {
        const x = from[2 * i], y = from[2 * i + 1];
        if (x < acc.minX) acc.minX = x; if (x > acc.maxX) acc.maxX = x;
        if (y < acc.minY) acc.minY = y; if (y > acc.maxY) acc.maxY = y;
      }
      for (const c of l.kids) boundsOf(c, acc);
    };
    const wholeZoom = Math.max(0.05, whole_()[2] || cam.k || 0.5);
    const laid = names.lay(from, wholeZoom, N, from === at ? posGen : null);
    const summary = [];
    for (let k = 0; k < lands.length; k++) {
      const l = lands[k];
      if (l.depth > 1 || (l.depth > 0 && !l.name)) continue;
      const acc = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
      boundsOf(k, acc);
      const lx = from[2 * (N + k)], ly = from[2 * (N + k) + 1];
      if (acc.minX > acc.maxX) { acc.minX = lx - l.r; acc.maxX = lx + l.r; acc.minY = ly - l.r; acc.maxY = ly + l.r; }
      const s = laid[k];
      const wide = s && s.px > 0 && s.w > 0 ? Math.round(((s.w * wholeZoom) / s.px) * 100) / 100 : null;
      summary.push({
        id: l.id, name: l.name, depth: l.depth, parentId: l.parent >= 0 ? lands[l.parent]?.id || null : null,
        settled: true,
        x: r(lx), y: r(ly), r: r(l.r), inner: r(l.inner), em: r(l.em),
        minX: r(acc.minX), maxX: r(acc.maxX), minY: r(acc.minY), maxY: r(acc.maxY), count: l.all,
        ...(wide ? { wide } : {}),
        ...(s?.side ? { side: s.side } : {}),
      });
    }
    if (summary.length) window.parent.postMessage({ type: 'atlas.layout', lands: summary }, location.origin);
  }
  let keptAt = stays && !offlineRenamedAtlas ? at.slice(0, 2 * N) : null, keeping = 0;
  /** What lies where is kept once it is still, so that you find everything again where it was. */
  function keepPlaces(now = false) {
    clearTimeout(keeping);
    if (moving || drag || !N || isSkeleton || tidy.length > 0) return;
    let far = keptAt ? 0 : 9;
    if (keptAt) for (let i = 0; i < 2 * N && far < 1; i++) far = Math.max(far, Math.abs(at[i] - keptAt[i]));
    const huesMissing = Boolean(look?.theme && !keptHues[look.theme] && stableFamilyByLandId.size > 0);
    if (far < 1 && !(needsUntidiedUpgrade && didTidy) && !huesMissing) return;
    const keep = () => {
      const from = goal || at, r = v => Math.round(v * 10) / 10;
      keptAt = from.slice(0, 2 * N);
      if (didTidy) needsUntidiedUpgrade = false;
      publishLayout(from);
      const themeMap = Object.fromEntries(stableFamilyByLandId);
      if (look?.theme && Object.keys(themeMap).length) keptHues[look.theme] = themeMap;
      const body = JSON.stringify({
        nodes: Object.fromEntries(nodes.map((n, i) => [n.id, [r(from[2 * i]), r(from[2 * i + 1])]])),
        lands: Object.fromEntries(lands.map((l, k) => [l.id, [r(from[2 * (N + k)]), r(from[2 * (N + k) + 1]), !!l.pinned]])),
        ...(didTidy ? { tidied: true } : {}),
        ...(Object.keys(keptHues).length ? { hues: keptHues } : {}),
      });
      // Browsers reject keepalive bodies over 64 KiB; omit keepalive for large libraries so places are always saved.
      const bytes = new TextEncoder().encode(body).length;
      fetch(PLACES, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body, ...(bytes <= 60000 ? { keepalive: true } : {}) }).catch(() => {}); // a place that is not kept is no loss
    };
    now ? keep() : (keeping = setTimeout(keep, 900));
  }

  // ---------- what it looks like ----------
  let look = null, tint = [], baseHues = [], colourEase = null, colourStepAt = 0;
  let straitBends = new Map(), straitBendsGen = 0, straitCheckedGen = -1;
  const straitPairKey = (ta, tb) => (ta < tb ? `${ta} ${tb}` : `${tb} ${ta}`);
  const straitBendFor = (ta, tb) => {
    const base = straitBends.get(straitPairKey(ta, tb)) ?? 0.10;
    return ta < tb ? base : -base;
  };
  /** Picks a gentle signed bend for each cross-land bundle so long bands curve around large land names. */
  function recomputeStraitBends() {
    const next = new Map();
    const zoom = Math.max(0.18, lastWholeK || cam.k || 0.5);
    const labelBoxes = [];
    const haveBox = new Set();
    if (names.boxes.length && cam.k > 0.01) {
      const inv = 1 / cam.k;
      for (let bi = 0; bi < names.boxes.length; bi++) {
        const [k, l, t, r, b] = names.boxes[bi];
        if (k < 0 || k >= lands.length || lands[k].depth !== 0) continue;
        haveBox.add(k);
        const wl = (l - W / 2) * inv + cam.x - 20 * inv, wr = (r - W / 2) * inv + cam.x + 20 * inv;
        const wt = (t - H / 2) * inv + cam.y - 16 * inv, wb = (b - H / 2) * inv + cam.y + 16 * inv;
        labelBoxes.push([k, wl, wt, wr, wb]);
      }
    }
    const laid = look ? names.lay(at, zoom, N, posGen) : null;
    if (laid) {
      for (const k of tops) {
        if (haveBox.has(k)) continue;
        const l = lands[k], s = laid[k];
        if (!l?.name || !s?.shown) continue;
        const padX = Math.max(24, (s.px * 0.45) / zoom), padY = Math.max(18, (s.px * 0.75) / zoom);
        labelBoxes.push([k, s.x - s.w / 2 - padX, s.y - padY, s.x + s.w / 2 + padX, s.y + padY]);
      }
    }
    const pairs = new Set();
    for (const e of edges) {
      if (e.source === e.target) continue;
      const ta = topOf(landOf[e.source]), tb = topOf(landOf[e.target]);
      if (ta < 0 || tb < 0 || ta === tb) continue;
      pairs.add(straitPairKey(ta, tb));
    }
    const cands = [0.10, -0.10, 0.18, -0.18, 0.26, -0.26, 0.04, -0.04];
    let changed = next.size !== straitBends.size;
    for (const key of pairs) {
      const [a, b] = key.split(' ').map(Number);
      const ax = at[2 * (N + a)], ay = at[2 * (N + a) + 1];
      const bx = at[2 * (N + b)], by = at[2 * (N + b) + 1];
      const gx = bx - ax, gy = by - ay, gl = Math.max(Math.hypot(gx, gy), 0.001);
      let bestBend = 0.10, bestScore = Infinity;
      for (const bend of cands) {
        const sx = (ax + bx) * 0.5 + (-gy / gl) * bend * Math.min(gl, 900) * 1.6;
        const sy = (ay + by) * 0.5 + (gx / gl) * bend * Math.min(gl, 900) * 1.6;
        let hits = 0, landCross = 0;
        for (let st = 1; st <= 15; st++) {
          const t = st / 16, u = 1 - t;
          const px = u * u * ax + 2 * u * t * sx + t * t * bx;
          const py = u * u * ay + 2 * u * t * sy + t * t * by;
          for (let bi = 0; bi < labelBoxes.length; bi++) {
            const [, bl, bt, br, bb] = labelBoxes[bi];
            if (px >= bl && px <= br && py >= bt && py <= bb) hits++;
          }
          for (let ti = 0; ti < tops.length; ti++) {
            const tk = tops[ti];
            if (tk === a || tk === b || !lands[tk]?.name) continue;
            const d2 = (px - at[2 * (N + tk)]) ** 2 + (py - at[2 * (N + tk) + 1]) ** 2;
            const rad = (lands[tk].r || 60) * 0.92;
            if (d2 < rad * rad) landCross++;
          }
        }
        const score = hits * 12 + landCross * 2.5 + Math.abs(bend - 0.10) * 1.2 + Math.abs(bend) * 1.5;
        if (score < bestScore) { bestScore = score; bestBend = bend; }
      }
      next.set(key, bestBend);
      if (straitBends.get(key) !== bestBend) changed = true;
    }
    if (next.size !== straitBends.size) changed = true;
    straitBends = next;
    if (changed) straitBendsGen++;
    return changed;
  }
  function refreshStraitBends() {
    if (!dressState || !look) return;
    const real = edges.filter(e => e.source !== e.target);
    const way = dressState.way;
    for (let k = 0; k < real.length; k++) {
      const e = real[k], ta = topOf(landOf[e.source]), tb = topOf(landOf[e.target]);
      if (ta >= 0 && tb >= 0 && ta !== tb) way[4 * k] = straitBendFor(ta, tb);
    }
    if (colourEase && colourT < 1) {
      colourEase.goal.way = way;
      colourEase.prev.way = way;
    } else {
      draw.set({ how: dressState.how, tint: dressState.col, top: dressState.top, ends: dressState.ends, way, from: dressState.from, to: dressState.into });
    }
  }
  function buildDressBuffers(of) {
    recomputeStraitBends();
    const how = new Float32Array(N * 4), col = new Float32Array(N * 3), top = new Float32Array(N * 3);
    const colour = i => arranged?.colorOfNode(i) || (landOf[i] < 0 ? look.soft : of[landOf[i]]);
    const topCol = i => (landOf[i] < 0 ? look.soft : arranged?.colorOfLand(landOf[i]) || of[topOf(landOf[i])]);
    for (let i = 0; i < N; i++) {
      how[4 * i] = size[i]; how[4 * i + 1] = KIND[nodes[i].type] || 0;
      col.set(mix(colour(i), look.ink, look.night ? 0.12 : 0.06), 3 * i);
      top.set(topCol(i), 3 * i);
    }
    const many = new Map();
    const pairOf = e => { const a = topOf(landOf[e.source]), b = topOf(landOf[e.target]); return a === b ? a : Math.min(a, b) + ' ' + Math.max(a, b); };
    for (const e of edges) many.set(pairOf(e), (many.get(pairOf(e)) || 0) + 1);
    const real = edges.filter(e => e.source !== e.target), E = real.length, ends = new Int32Array(E * 4), way = new Float32Array(E * 4), from = new Float32Array(E * 3), into = new Float32Array(E * 3);
    real.forEach((e, k) => {
      const a = e.source, b = e.target, ta = topOf(landOf[a]), tb = topOf(landOf[b]), far = ta !== tb, guessed = e.kind === 'mentions' || e.kind === 'echoes' || e.kind === 'inferred' || e.kind === 'bridges';
      // Dashed lines from an unnamed ring (e.g. loose notes with no folder) rest until you point at it.
      const unnamedEnd = ta < 0 || tb < 0 || !lands[ta]?.name || !lands[tb]?.name;
      const baseSoft = guessed && far && unnamedEnd
        ? 0
        : (1 / Math.sqrt(1 + Math.max(deg[a], deg[b]) / 45)) * (far ? Math.min(1, (2.4 / many.get(pairOf(e))) ** 0.38) : Math.min(1, (320 / many.get(pairOf(e))) ** 0.45));
      // a way from one land to another goes by the strait between the two, together with all the others
      ends.set(far && ta >= 0 && tb >= 0 ? [a, b, N + ta, N + tb] : [a, b, -1, -1], 4 * k);
      // all ways between two lands share one calm curved band
      way.set([far && ta >= 0 && tb >= 0 ? straitBendFor(ta, tb) : 0.035 * (k % 2 ? 1 : -1), far ? 1.25 : 0.95, guessed ? 2 : far ? 1 : 0, baseSoft], 4 * k);
      from.set(mix(colour(a), look.ink, 0.2), 3 * k); into.set(mix(colour(b), look.ink, 0.2), 3 * k);
    });
    return { how, col, top, ends, way, from, into };
  }
  let dressState = null; // { how, col, top, ends, way, from, into, landRgb, hueByTop, effectiveHues }
  const keptHues = keptData?.hues && typeof keptData.hues === 'object' ? { ...keptData.hues } : {};
  let stableTheme = null;
  let stableFamilyByLandId = new Map(); // landId -> family name kept stable across live additions, day/night, and reopens
  function dress(easeColour = false) {
    look = readDress();
    if (stableTheme !== look.theme) {
      stableTheme = look.theme;
      stableFamilyByLandId = new Map();
      const savedForTheme = keptHues[look.theme];
      if (savedForTheme && typeof savedForTheme === 'object') {
        for (const [id, fam] of Object.entries(savedForTheme)) {
          if (typeof fam === 'string' && fam) stableFamilyByLandId.set(id, fam);
        }
      }
    }
    document.documentElement.style.background = hex(look.ground);
    for (const [name, value] of Object.entries({ '--ground': hex(look.ground), '--ink': hex(look.ink), '--soft': hex(look.soft), '--accent': hex(look.accent), '--label': look.faces.label })) document.documentElement.style.setProperty(name, value);
    const of = lands.map(() => null);
    const namedTops = tops.filter(k => lands[k].name);
    // Respect explicit user-chosen colours first so neighbours never share a chosen land's colour.
    // Temporary agent colour overrides are applied afterwards without repainting neighbouring lands.
    const fixed = new Map();
    if (arranged) {
      for (const k of namedTops) {
        const chosenIdx = arranged.chosenHueOfLand(k);
        if (chosenIdx != null && chosenIdx >= 0 && chosenIdx < look.hues.length) {
          fixed.set(k, chosenIdx);
        } else {
          const exact = arranged.chosenExactColourOfLand(k);
          if (exact) {
            let best = 0, bestD = Infinity;
            for (let h = 0; h < look.hues.length; h++) {
              const d = oklabDistance(exact, look.hues[h]);
              if (d < bestD) { bestD = d; best = h; }
            }
            fixed.set(k, best);
          }
        }
      }
    }
    // Preserve existing lands' families within the same theme (and across day/night) so adding a note/folder or stepping back never shifts other lands.
    const prev = new Map();
    for (const [id, fam] of stableFamilyByLandId) {
      const idx = look.families.indexOf(fam);
      if (idx >= 0) prev.set(id, idx);
    }
    const hueByTop = assignLandHues(namedTops, lands, look.hues, { fixed, prev });
    for (const k of namedTops) {
      const h = hueByTop.get(k);
      if (h != null && !fixed.has(k) && look.families[h] && !stableFamilyByLandId.has(lands[k].id)) {
        stableFamilyByLandId.set(lands[k].id, look.families[h]);
      }
    }
    tops.forEach(k => (of[k] = lands[k].name ? look.hues[hueByTop.get(k) ?? 0] : look.soft));
    lands.forEach((l, k) => {
      if (l.parent < 0) return;
      const topHueIdx = hueByTop.get(topOf(k)) ?? 0;
      const nth = lands[l.parent].kids.indexOf(k), swing = ((nth * 0.618034) % 1) - 0.5, hue = look.hues[(topHueIdx + 1 + (nth % 3)) % look.hues.length];
      const c = mix(of[l.parent], hue, l.depth === 1 ? 0.10 + 0.10 * (nth % 3) : 0.05);
      of[k] = stepContrast(mix(c, swing > 0 ? look.ink : look.ground, Math.abs(swing) * 0.22), look.ground, look.ink, 3.0);
    });
    // Keep natural (unchosen) hues separately so "Land's own" in the menu shows the colour a land reverts to.
    const ownHues = of.slice();
    for (const k of fixed.keys()) {
      const withoutK = new Map(fixed);
      withoutK.delete(k);
      const natMap = assignLandHues(namedTops, lands, look.hues, { fixed: withoutK, prev });
      ownHues[k] = look.hues[natMap.get(k) ?? 0];
    }
    baseHues = ownHues;
    if (arranged) {
      for (let k = 0; k < lands.length; k++) {
        const ov = arranged.colorOfLand(k);
        if (ov) of[k] = ov;
      }
    }
    const landRgb = of.map(c => stepContrast(mix(c, look.ink, 0.22), look.ground, look.ink, 4.5));
    draw.dress(look);
    names.dress(look);
    const next = buildDressBuffers(of);
    const nextState = { ...next, landRgb, hueByTop, effectiveHues: of };
    if (easeColour && dressState && !still.matches) {
      let prev = dressState;
      if (colourEase && colourT < 1) {
        const u = colourT * colourT * (3 - 2 * colourT);
        const snap = (a, b) => a.map((v, i) => v + (b[i] - v) * u);
        prev = {
          ...colourEase.goal,
          col: snap(colourEase.prev.col, colourEase.goal.col),
          top: snap(colourEase.prev.top, colourEase.goal.top),
          from: snap(colourEase.prev.from, colourEase.goal.from),
          into: snap(colourEase.prev.into, colourEase.goal.into),
          landRgb: colourEase.goal.landRgb.map((c, k) => mix(colourEase.prev.landRgb[k], c, u)),
        };
      }
      colourEase = {
        prev,
        goal: nextState,
        col: new Float32Array(next.col.length),
        top: new Float32Array(next.top.length),
        from: new Float32Array(next.from.length),
        into: new Float32Array(next.into.length),
      };
      colourT = 0;
      colourStepAt = 0;
    } else {
      colourEase = null;
      colourT = 1;
      dressState = nextState;
      tint = landRgb.map(c => hex(c));
      draw.set({ how: next.how, tint: next.col, top: next.top, ends: next.ends, way: next.way, from: next.from, to: next.into });
    }
    sched.wake();
  }
  function stepColourEase(dt) {
    if (!colourEase || colourT >= 1) return;
    colourT = Math.min(1, colourT + dt / 0.34);
    const u = colourT * colourT * (3 - 2 * colourT);
    const { prev, goal: g, col, top, from, into } = colourEase;
    tint = g.landRgb.map((c, k) => hex(mix(prev.landRgb[k], c, u)));
    colourStepAt += dt;
    if (colourT >= 1 || colourStepAt >= 0.045) {
      colourStepAt = 0;
      const lerpArr = (dst, a, b) => { for (let i = 0; i < dst.length; i++) dst[i] = a[i] + (b[i] - a[i]) * u; };
      lerpArr(col, prev.col, g.col);
      lerpArr(top, prev.top, g.top);
      lerpArr(from, prev.from, g.from);
      lerpArr(into, prev.into, g.into);
      draw.set({ how: g.how, tint: col, top, ends: g.ends, way: g.way, from, to: into });
    }
    if (colourT >= 1) {
      dressState = g;
      tint = g.landRgb.map(c => hex(c));
      colourEase = null;
    }
  }
  dress();
  resize();
  document.fonts?.addEventListener?.('loadingdone', () => { names.fontsCame(); sched.wake(); });
  // Load only the active theme's primary font families rather than every fallback font in fonts.css.
  const wantFaces = [...new Set(Object.values(look.faces).map(primaryFamily).filter(Boolean))];
  for (const fam of wantFaces) {
    if (document.fonts && !document.fonts.check(`20px ${fam}`)) {
      document.fonts.load(`20px ${fam}`).catch(() => {});
    }
  }
  const syncDress = () => {
    const now = readDress();
    if (!look || now.key !== look.key || hex(now.ground) !== hex(look.ground) || hex(now.accent) !== hex(look.accent)) dress();
  };
  try {
    const page = window.parent !== window && window.parent.document.documentElement;
    if (page) {
      const watch = new MutationObserver(() => {
        syncDress();
        requestAnimationFrame(syncDress);
      });
      watch.observe(page, { attributes: true, attributeFilter: ['data-theme', 'data-light', 'class', 'style'] });
      onGone(() => watch.disconnect());
    }
  } catch { /* it stands alone */ }

  // ---------- what stands out ----------
  let lit = new Float32Array(N), litGoal = new Float32Array(N).fill(1), seen = new Float32Array(N).fill(1), onlyVis = new Float32Array(N).fill(1), grow = new Float32Array(N).fill(1), marks = new Uint8Array(rows * WIDE * 4);
  const focus = () => (hover >= 0 ? hover : chosenLink >= 0 ? -1 : chosen);
  let waysLit = edges.length; // how many ways stand out at once: the more, the quieter is each
  function outstanding() {
    const f = focus();
    for (const l of lands) l.lit = false;
    litGoal.fill(0);
    if (localGraph && hover < 0) {
      for (const i of localGraph.nodes) litGoal[i] = 1;
      dimGoal = 0.85;
    } else if (f >= 0) {
      litGoal[f] = 1;
      for (const k of tied[f]) (litGoal[edges[k].source] = 1), (litGoal[edges[k].target] = 1);
      // What is tied to nothing is seen among what lies beside it.
      if (!tied[f].length && landOf[f] >= 0) for (const i of lands[landOf[f]].own) litGoal[i] = 1;
      dimGoal = tied[f].length ? 1 : 0.6;
    } else if (chosenLink >= 0) (litGoal[edges[chosenLink].source] = litGoal[edges[chosenLink].target] = 1), (dimGoal = 1);
    else if (chosenStrait) {
      for (const i of chosenStrait.nodeSet) litGoal[i] = 1;
      lands[chosenStrait.a].lit = true;
      lands[chosenStrait.b].lit = true;
      dimGoal = 1;
    } else if (hoverLand >= 0 && lands.length > 1) { for (const i of membersOf(hoverLand)) litGoal[i] = 1; for (let k = 0; k < lands.length; k++) for (let a = k; a >= 0; a = lands[a].parent) if (a === hoverLand) lands[k].lit = true; dimGoal = 0.72; }
    else if (hoverStrait) {
      for (const i of hoverStrait.nodeSet) litGoal[i] = 1;
      lands[hoverStrait.a].lit = true;
      lands[hoverStrait.b].lit = true;
      dimGoal = 0.72;
    } else if (litSet) { for (const i of litSet) litGoal[i] = 1; dimGoal = 1; }
    else if (arranged?.litSet()) { for (const i of arranged.litSet()) litGoal[i] = 1; dimGoal = 1; }
    else (dimGoal = 0), litGoal.fill(1);
    waysLit = f >= 0 && tied[f].length
      ? tied[f].length
      : chosenStrait && f < 0
        ? chosenStrait.edges.length
        : hoverStrait && f < 0 && hoverLand < 0
          ? hoverStrait.edges.length
          : edges.reduce((sum, e) => sum + (litGoal[e.source] && litGoal[e.target] ? 1 : 0), 0);
    litDirty = true;
    marksDirty = true;
    sched.wake();
  }

  // ---------- the hand ----------
  let pointer = [-1, -1];
  const hasDrawAt = () => anyShut || Boolean((localGraph || localClosing) && localProg > 0);
  const X = i => (at[2 * i] - cam.x) * cam.k + W / 2, Y = i => (at[2 * i + 1] - cam.y) * cam.k + H / 2;
  const SX = i => ((hasDrawAt() ? drawAt : at)[2 * i] - cam.x) * cam.k + W / 2;
  const SY = i => ((hasDrawAt() ? drawAt : at)[2 * i + 1] - cam.y) * cam.k + H / 2;
  const inWorld = (x, y) => [(x - W / 2) / cam.k + cam.x, (y - H / 2) / cam.k + cam.y];
  // Precompute cross-land straits so hovering or pressing the bundle between two lands can ask what ties them.
  function buildStraits() {
    const map = new Map();
    for (let k = 0; k < edges.length; k++) {
      const e = edges[k];
      if (e.source === e.target) continue;
      const ta = topOf(landOf[e.source]), tb = topOf(landOf[e.target]);
      if (ta < 0 || tb < 0 || ta === tb) continue;
      if (!lands[ta]?.name || !lands[tb]?.name) continue;
      const a = Math.min(ta, tb), b = Math.max(ta, tb);
      const key = `${a} ${b}`;
      let st = map.get(key);
      if (!st) {
        st = {
          id: `${lands[a].id}::${lands[b].id}`,
          landIdA: lands[a].id,
          landIdB: lands[b].id,
          key,
          a,
          b,
          edges: [],
          nodeSet: new Set(),
          crossCount: new Map(),
        };
        map.set(key, st);
      }
      st.edges.push(k);
      st.nodeSet.add(e.source);
      st.nodeSet.add(e.target);
      st.crossCount.set(e.source, (st.crossCount.get(e.source) || 0) + 1);
      st.crossCount.set(e.target, (st.crossCount.get(e.target) || 0) + 1);
    }
    for (const st of map.values()) {
      st.topNodes = [...st.nodeSet].sort((u, v) => (st.crossCount.get(v) || 0) - (st.crossCount.get(u) || 0) || (rank[v] || 0) - (rank[u] || 0) || u - v);
    }
    return [...map.values()];
  }
  let straits = buildStraits();
  function edgeBezierScreen(e, idx = 0) {
    const ax = SX(e.source), ay = SY(e.source), bx = SX(e.target), by = SY(e.target);
    const dx = bx - ax, dy = by - ay, len = Math.max(Math.hypot(dx, dy), 0.001);
    const ta = topOf(landOf[e.source]), tb = topOf(landOf[e.target]);
    const far = ta >= 0 && tb >= 0 && ta !== tb;
    if (far) {
      const howX = straitBendFor(ta, tb);
      const laX = SX(N + ta), laY = SY(N + ta), lbX = SX(N + tb), lbY = SY(N + tb);
      const gx = lbX - laX, gy = lbY - laY, gl = Math.max(Math.hypot(gx, gy), 0.001);
      const sx = (laX + lbX) * 0.5 + (-gy / gl) * howX * Math.min(gl, 900) * 1.6;
      const sy = (laY + lbY) * 0.5 + (gx / gl) * howX * Math.min(gl, 900) * 1.6;
      return [ax, ay, laX, laY, sx, sy, lbX, lbY, bx, by];
    }
    const howX = 0.035 * (idx % 2 ? 1 : -1);
    const bend = howX * Math.min(len, 900);
    const mx = (ax + bx) * 0.5 + (-dy / len) * bend * 2;
    const my = (ay + by) * 0.5 + (dx / len) * bend * 2;
    return [ax, ay, mx, my, bx, by];
  }
  function evalEdgeCurve(c, t) {
    const u = 1 - t;
    if (c.length === 10) {
      const spx = u * u * c[2] + 2 * u * t * c[4] + t * t * c[6];
      const spy = u * u * c[3] + 2 * u * t * c[5] + t * t * c[7];
      const wA = 1 - step(0, 0.42, t);
      const wB = step(0.58, 1, t);
      return [spx + (c[0] - c[2]) * wA + (c[8] - c[6]) * wB, spy + (c[1] - c[3]) * wA + (c[9] - c[7]) * wB];
    }
    return [u * u * c[0] + 2 * u * t * c[2] + t * t * c[4], u * u * c[1] + 2 * u * t * c[3] + t * t * c[5]];
  }
  function distToCurve(x, y, c, t0 = 0.08, t1 = 0.92, steps = 7) {
    let best = Infinity;
    let [px, py] = evalEdgeCurve(c, t0);
    for (let s = 1; s <= steps; s++) {
      const t = t0 + ((t1 - t0) * s) / steps;
      const [qx, qy] = evalEdgeCurve(c, t);
      const sx = qx - px, sy = qy - py, l2 = sx * sx + sy * sy;
      const h = l2 > 1e-6 ? clamp(((x - px) * sx + (y - py) * sy) / l2, 0, 1) : 0;
      const d = Math.hypot(px + sx * h - x, py + sy * h - y);
      if (d < best) best = d;
      px = qx; py = qy;
    }
    return best;
  }
  function straitMidpoint(st) {
    if (!st || !st.edges.length) return null;
    const stride = Math.max(1, Math.floor(st.edges.length / 24));
    const sampleT = [0.5, 0.42, 0.58, 0.34, 0.66];
    let fallback = null;
    for (const t of sampleT) {
      for (let idx = 0; idx < st.edges.length; idx += stride) {
        const e = edges[st.edges[idx]];
        if (!e || seen[e.source] < 0.4 || seen[e.target] < 0.4) continue;
        const curve = edgeBezierScreen(e, st.edges[idx]);
        const [px, py] = evalEdgeCurve(curve, t);
        if (!fallback) fallback = [px, py];
        if (px > 12 && px < W - 12 && py > 12 && py < H - 12 && noteAt(px, py) < 0 && landAt(px, py) < 0 && straitAt(px, py) === st) {
          return [px, py];
        }
      }
    }
    return fallback;
  }
  function straitAt(x, y) {
    if (!straits.length) return null;
    let best = null, least = 12;
    for (let si = 0; si < straits.length; si++) {
      const st = straits[si];
      const laX = SX(N + st.a), laY = SY(N + st.a), lbX = SX(N + st.b), lbY = SY(N + st.b);
      const gx = lbX - laX, gy = lbY - laY, gl = Math.hypot(gx, gy);
      if (gl < 18) continue;
      const howX = straitBendFor(st.a, st.b);
      const smx = (laX + lbX) * 0.5 + (-gy / gl) * howX * Math.min(gl, 900) * 1.6;
      const smy = (laY + lbY) * 0.5 + (gx / gl) * howX * Math.min(gl, 900) * 1.6;
      const pad = Math.max(lands[st.a].r, lands[st.b].r) * cam.k + 28;
      if (x < Math.min(laX, lbX, smx) - pad || x > Math.max(laX, lbX, smx) + pad
          || y < Math.min(laY, lbY, smy) - pad || y > Math.max(laY, lbY, smy) + pad) continue;
      let anyVisible = false;
      const stride = Math.max(1, Math.floor(st.edges.length / 32));
      for (let idx = 0; idx < st.edges.length; idx += stride) {
        const k = st.edges[idx], e = edges[k];
        if (!e || seen[e.source] < 0.4 || seen[e.target] < 0.4) continue;
        anyVisible = true;
        const curve = edgeBezierScreen(e, k);
        const ax = curve[0], ay = curve[1], bx = curve[curve.length - 2], by = curve[curve.length - 1];
        if (Math.hypot(bx - ax, by - ay) < 16) continue;
        const d = distToCurve(x, y, curve, 0.12, 0.88, 7);
        if (d < least) { least = d; best = st; }
      }
      if (anyVisible && st.edges.length >= 2) {
        const spine = [laX, laY, smx, smy, lbX, lbY];
        const ds = distToCurve(x, y, spine, 0.2, 0.8, 7);
        if (ds < least) { least = ds; best = st; }
      }
    }
    return best;
  }
  function setChosenStrait(st, freeBox = null) {
    chosenStrait = st || null;
    chosenStraitMembers = st ? new Set([...membersOf(st.a), ...membersOf(st.b)]) : null;
    cachedOnlyBase = undefined;
    cachedOnlyStrait = undefined;
    cachedOnlyCombined = null;
    if (st) {
      hover = -1;
      hoverLand = -1;
      hoverStrait = null;
      const f = freeBox || room();
      mine();
      const v = holdingLands([st.a, st.b], { x: f.x + 24, y: f.y + 24, w: f.w - 48, h: f.h - 48 }, 3.2, 1.08);
      goTo(v);
    }
    outstanding();
    sched.wake();
  }
  function straitPayload(st, { about, aboutLink }) {
    const landA = lands[st.a], landB = lands[st.b];
    const nodeRows = st.topNodes.slice(0, 200).map(i => {
      const top = topOf(landOf[i]);
      const ln = top >= 0 && lands[top]?.name ? lands[top].name : '';
      return { ...about(i), cross: st.crossCount.get(i) || 1, landId: top >= 0 ? lands[top].id : '', landName: ln };
    });
    const sortedEdges = st.edges.slice().sort((ka, kb) => {
      const ea = edges[ka], eb = edges[kb];
      const ga = ea.kind === 'mentions' ? 1 : 0, gb = eb.kind === 'mentions' ? 1 : 0;
      return ga - gb || (eb.weight || 0) - (ea.weight || 0) || ka - kb;
    });
    const tieRows = sortedEdges.slice(0, 200).map(k => ({
      ...aboutLink(k),
      source: about(edges[k].source),
      target: about(edges[k].target),
    }));
    return {
      id: st.id,
      a: { id: landA.id, name: landA.name },
      b: { id: landB.id, name: landB.name },
      edgeCount: st.edges.length,
      nodeCount: st.nodeSet.size,
      nodes: nodeRows,
      ties: tieRows,
    };
  }
  // Local radial graph around a chosen note (1 or 2 steps), purely a lens on drawAt without mutating real places or history.
  function buildLocalLayout(centerIdx, depth) {
    const cx = at[2 * centerIdx], cy = at[2 * centerIdx + 1];
    const hop1Set = new Set();
    for (const k of tied[centerIdx]) {
      const e = edges[k];
      const other = e.source === centerIdx ? e.target : e.source;
      if (other !== centerIdx && other >= 0 && other < N) hop1Set.add(other);
    }
    const hop1 = [...hop1Set]
      .sort((a, b) => topOf(landOf[a]) - topOf(landOf[b]) || (rank[b] || 0) - (rank[a] || 0) || a - b)
      .slice(0, 140);
    const hop1Kept = new Set(hop1);
    const hop2Parent = new Map();
    if (depth >= 2) {
      for (const h1 of hop1) {
        for (const k of tied[h1]) {
          const e = edges[k];
          const other = e.source === h1 ? e.target : e.source;
          if (other === centerIdx || hop1Kept.has(other) || other < 0 || other >= N) continue;
          if (!hop2Parent.has(other)) hop2Parent.set(other, h1);
        }
      }
    }
    const pos = new Map();
    pos.set(centerIdx, [cx, cy]);
    const m1 = hop1.length;
    const r1 = clamp(82 + m1 * 7.2, 96, 260);
    const ang1 = new Map();
    for (let idx = 0; idx < m1; idx++) {
      const i = hop1[idx];
      const a = -Math.PI / 2 + (idx / Math.max(1, m1)) * Math.PI * 2;
      ang1.set(i, a);
      const rad = m1 > 28 && idx % 2 === 1 ? r1 * 1.24 : r1;
      pos.set(i, [cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]);
    }
    const hop2 = [...hop2Parent.keys()]
      .sort((a, b) => (ang1.get(hop2Parent.get(a)) ?? 0) - (ang1.get(hop2Parent.get(b)) ?? 0) || (rank[b] || 0) - (rank[a] || 0) || a - b)
      .slice(0, 180);
    const m2 = hop2.length;
    if (m2) {
      const r2 = (m1 > 28 ? r1 * 1.24 : r1) + clamp(92 + m2 * 3.2, 100, 220);
      for (let idx = 0; idx < m2; idx++) {
        const i = hop2[idx];
        const a = -Math.PI / 2 + ((idx + 0.5) / m2) * Math.PI * 2;
        const rad = m2 > 40 && idx % 2 === 1 ? r2 * 1.18 : r2;
        pos.set(i, [cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]);
      }
    }
    const nodeSet = new Set([centerIdx, ...hop1, ...hop2]);
    const close = [
      centerIdx,
      ...hop1.slice().sort((a, b) => (rank[b] || 0) - (rank[a] || 0)).slice(0, 24),
      ...hop2.slice().sort((a, b) => (rank[b] || 0) - (rank[a] || 0)).slice(0, 12),
    ];
    return { center: centerIdx, depth, nodes: nodeSet, hop1: hop1Kept, pos, close, cx, cy };
  }
  function setLocalGraph(idx, depth, freeBox = null) {
    if (idx < 0 || !depth) {
      if (localGraph) {
        if (still.matches) {
          localGraph = null;
          localClosing = null;
          localProg = 0;
          localEasing = false;
        } else {
          localClosing = localGraph;
          localGraph = null;
          localEasing = true;
        }
        cachedOnlyBase = undefined;
        cachedOnlyCombined = null;
        drawAtDirty = true;
        marksDirty = true;
        posGen++;
        outstanding();
        sched.wake();
      }
      return;
    }
    localClosing = null;
    localGraph = buildLocalLayout(idx, depth);
    if (still.matches) {
      localProg = 1;
      localEasing = false;
    } else {
      if (localProg >= 0.99) localProg = 0.2;
      localEasing = true;
    }
    hover = -1;
    hoverLand = -1;
    hoverStrait = null;
    cachedOnlyBase = undefined;
    cachedOnlyCombined = null;
    drawAtDirty = true;
    marksDirty = true;
    posGen++;
    const f = freeBox || room();
    mine();
    enteredLand = -1;
    const pts = [...localGraph.pos.entries()].map(([i, [x, y]]) => [x, y, size[i] + 24]);
    goTo(around(pts, f, 2.4, 1.32));
    outstanding();
    sched.wake();
  }
  // Unified shut/only helpers sourced directly from the chronological timeline in `arranged`.
  const isLandDirectlyShut = k => Boolean(k >= 0 && arranged?.isLandShut(k));
  let cachedOnlyBase = undefined, cachedOnlyStrait = undefined, cachedOnlyLocal = undefined, cachedOnlyCombined = null;
  const activeOnlySet = () => {
    const base = arranged?.onlySet() || null;
    const loc = localGraph?.nodes || null;
    if (base === cachedOnlyBase && chosenStraitMembers === cachedOnlyStrait && loc === cachedOnlyLocal) return cachedOnlyCombined;
    cachedOnlyBase = base;
    cachedOnlyStrait = chosenStraitMembers;
    cachedOnlyLocal = loc;
    if (loc) {
      cachedOnlyCombined = loc;
    } else if (!chosenStraitMembers) {
      cachedOnlyCombined = base;
    } else if (!base) {
      cachedOnlyCombined = chosenStraitMembers;
    } else {
      const both = new Set();
      for (const i of chosenStraitMembers) if (base.has(i)) both.add(i);
      cachedOnlyCombined = both;
    }
    return cachedOnlyCombined;
  };

  function applyLandPositionsToSim(posByLandId) {
    if (!posByLandId || typeof posByLandId !== 'object') return;
    const worldPos = lands.map((l, k) => {
      const pt = posByLandId[l.id];
      if (Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) return [pt[0], pt[1]];
      return [at[2 * (N + k)], at[2 * (N + k) + 1]];
    });
    const homes = lands.map((l, k) => (l.parent < 0 ? worldPos[k] : [worldPos[k][0] - worldPos[l.parent][0], worldPos[k][1] - worldPos[l.parent][1]]));
    moving = true;
    worker.postMessage({ op: 'homes', homes });
  }

  function doUndo() {
    const res = arranged.undoLast();
    if (!res.ok) return false;
    if (res.entry.by === 'you') {
      if (res.entry.kind !== 'only') saveUserAtlas();
    } else {
      window.parent.postMessage({ type: 'graph.undid', entryId: res.entry.id, redoAt: res.entry.redoAt }, location.origin);
    }
    return true;
  }

  function doRedo() {
    const res = arranged.redoLast();
    if (!res.ok) return false;
    if (res.entry.by === 'you') {
      if (res.entry.kind !== 'only') saveUserAtlas();
    } else {
      window.parent.postMessage({ type: 'graph.redid', entryId: res.entry.id }, location.origin);
    }
    return true;
  }

  const landMenu = createLandMenu({
    getLook: () => look,
    getDefaultHue: k => baseHues[k],
    onOnly: k => {
      const id = lands[k]?.id;
      if (!id) return;
      if (arranged.userOnlyLand() === k) {
        arranged.clearUserOnly();
        follows = true;
        goTo(whole_());
      } else {
        arranged.recordUser({ kind: 'only', land: id });
        goLand(k);
      }
    },
    onColour: (k, picked) => {
      const id = lands[k]?.id;
      if (!id) return;
      if (picked == null) {
        arranged.recordUser({ kind: 'colour', land: id, family: null, colour: null, hue: null });
      } else if (typeof picked === 'object') {
        const fam = picked.family || (look?.families?.[picked.hue] ?? null);
        const legacyNum = legacyIndexFor(look?.theme || 'mordant', Boolean(look?.night), fam, look);
        arranged.recordUser({ kind: 'colour', land: id, family: fam, colour: null, hue: legacyNum });
      } else {
        const fam = look?.families?.[picked] ?? null;
        const legacyNum = legacyIndexFor(look?.theme || 'mordant', Boolean(look?.night), fam, look);
        arranged.recordUser({ kind: 'colour', land: id, family: fam, colour: null, hue: legacyNum });
      }
      saveUserAtlas();
    },
    onToggleShut: k => {
      const id = lands[k]?.id;
      if (!id) return;
      arranged.recordUser({ kind: isLandDirectlyShut(k) ? 'open' : 'shut', land: id });
      saveUserAtlas();
    },
  });

  function openLandMenuAt(k, x, y, returnFocus = canvas) {
    if (k < 0 || k >= lands.length) return;
    landMenu.open({
      landIdx: k,
      x,
      y,
      isOnly: arranged.userOnlyLand() === k,
      isShut: isLandDirectlyShut(k),
      chosenHue: arranged.chosenHueOfLand(k),
      chosenFamily: arranged.chosenFamilyOfLand(k),
      chosenColour: arranged.chosenExactColourOfLand(k),
      returnFocus,
    });
  }

  function noteAt(x, y) {
    let best = -1, least = Infinity;
    const n = near(), k = cam.k, cx = cam.x, cy = cam.y, hw = W / 2, hh = H / 2;
    const src = hasDrawAt() ? drawAt : at;
    for (let i = 0; i < N; i++) {
      if (seen[i] < 0.5 || (shutNodeLand[i] >= 0 && shutGoal[shutNodeLand[i]] > 0)) continue;
      const sx = (src[2 * i] - cx) * k + hw, sy = (src[2 * i + 1] - cy) * k + hh;
      const reach = size[i] * n + 7;
      if (Math.abs(sx - x) > reach || Math.abs(sy - y) > reach) continue;
      const d = Math.hypot(sx - x, sy - y) - size[i] * n;
      if (d < least) (least = d), (best = i);
    }
    return least < 7 ? best : -1;
  }
  const landAt = (x, y) => { for (const [k, l, t, r, b] of names.boxes) if (x > l && x < r && y > t && y < b) return k; return -1; };
  function linkAt(x, y) {
    let best = -1, least = 7;
    edges.forEach((e, k) => {
      if (seen[e.source] < 0.4 || seen[e.target] < 0.4) return;
      const curve = edgeBezierScreen(e, k);
      const ax = curve[0], ay = curve[1], bx = curve[curve.length - 2], by = curve[curve.length - 1];
      if ((bx - ax) * (bx - ax) + (by - ay) * (by - ay) < 100) return;
      const d = distToCurve(x, y, curve, 0.05, 0.95, 7);
      if (d < least) (least = d), (best = k);
    });
    return best;
  }
  // Sticky click target: pressing a note slides the map (via aside()), so a second press without moving the mouse
  // stays with that note and opens it instead of hitting whatever slid under the stationary pointer.
  let lastPicked = null; // { i, x, y }
  let justOpened = null; // { i, x, y, at }
  const stickyPicked = (x, y) => (
    lastPicked && chosen === lastPicked.i && chosen >= 0 && Math.hypot(x - lastPicked.x, y - lastPicked.y) <= 6
      ? lastPicked.i
      : -1
  );
  function under(x, y) {
    const sticky = stickyPicked(x, y);
    const i = sticky >= 0 ? sticky : noteAt(x, y), k = i >= 0 ? -1 : landAt(x, y);
    const st = i < 0 && k < 0 ? straitAt(x, y) : null;
    if (i !== hover || k !== hoverLand || st !== hoverStrait) { hover = i; hoverLand = k; hoverStrait = st; outstanding(); }
    canvas.style.cursor = drag ? 'grabbing' : i >= 0 || k >= 0 || st ? 'pointer' : 'default';
  }
  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault(); // nothing is ever marked while you pull
    canvas.focus?.({ preventScroll: true });
    canvas.setPointerCapture(e.pointerId);
    const sticky = stickyPicked(e.clientX, e.clientY);
    const i = sticky >= 0 ? sticky : noteAt(e.clientX, e.clientY), k = (i >= 0 || localGraph) ? -1 : landAt(e.clientX, e.clientY);
    const inLocal = Boolean(localGraph);
    const landStart = k >= 0 ? lands.map((_, idx) => [at[2 * (N + idx)], at[2 * (N + idx) + 1]]) : null;
    drag = { i, k, inLocal, sticky: sticky >= 0, x: e.clientX, y: e.clientY, cx: to.x, cy: to.y, went: false, off: k >= 0 ? inWorld(e.clientX, e.clientY).map((v, a) => v - at[2 * (N + k) + a]) : null, landStart, landAt: null, v: [0, 0], last: performance.now() };
  });
  canvas.addEventListener('pointermove', e => {
    pointer = [e.clientX, e.clientY];
    if (lastPicked && Math.hypot(e.clientX - lastPicked.x, e.clientY - lastPicked.y) > 6) lastPicked = null;
    if (!drag) return under(e.clientX, e.clientY);
    if (drag.dropped) return;
    if (!drag.went && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;
    drag.went = true;
    lastPicked = null;
    if (drag.sticky && noteAt(drag.x, drag.y) !== drag.i) drag.i = -1;
    mine();
    canvas.style.cursor = 'grabbing';
    const [wx, wy] = inWorld(e.clientX, e.clientY);
    if (drag.i >= 0) {
      if (drag.inLocal || localGraph) {
        if (localGraph?.pos?.has(drag.i)) {
          localGraph.pos.set(drag.i, [wx, wy]);
          drawAtDirty = true;
          posGen++;
        }
      } else {
        userMovedAny = true;
        needsUntidiedUpgrade = false;
        tidy.length = 0;
        worker.postMessage({ op: 'hold', i: drag.i, x: wx, y: wy });
      }
    }
    else if (drag.k >= 0) {
      userMovedAny = true;
      needsUntidiedUpgrade = false;
      tidy.length = 0;
      if (lands[drag.k]) lands[drag.k].pinned = true;
      drag.landAt = [wx - drag.off[0], wy - drag.off[1]];
      worker.postMessage({ op: 'land', k: drag.k, x: drag.landAt[0], y: drag.landAt[1] });
    }
    else {
      anchor = null;
      const [nx, ny] = keepIn(drag.cx - (e.clientX - drag.x) / cam.k, drag.cy - (e.clientY - drag.y) / cam.k), now = performance.now(), dt = Math.max(1, now - drag.last);
      drag.v = [((nx - to.x) / dt) * 0.6 + drag.v[0] * 0.4, ((ny - to.y) / dt) * 0.6 + drag.v[1] * 0.4]; drag.last = now;
      to.x = cam.x = nx; to.y = cam.y = ny; to.k = cam.k;
      app?.went();
    }
    sched.wake();
  });
  const up = e => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.dropped) {
      under(e.clientX, e.clientY);
      sched.wake();
      return;
    }
    if (d.went) {
      if (d.i >= 0) {
        if (!d.inLocal && !localGraph) {
          userMovedAny = true;
          worker.postMessage({ op: 'drop', i: d.i });
        }
      }
      else if (d.k >= 0) {
        userMovedAny = true;
        worker.postMessage({ op: 'landDrop', k: d.k });
        const l = lands[d.k];
        if (l) {
          const r = v => Math.round(v * 10) / 10;
          const [x, y] = d.landAt || [at[2 * (N + d.k)], at[2 * (N + d.k) + 1]];
          l.pinned = true;
          const prevLands = {};
          const afterLands = {};
          if (d.landStart) {
            for (let k = 0; k < lands.length; k++) {
              if (lands[k].parent === l.parent) {
                prevLands[lands[k].id] = [r(d.landStart[k][0]), r(d.landStart[k][1])];
                afterLands[lands[k].id] = k === d.k ? [r(x), r(y)] : [r(at[2 * (N + k)]), r(at[2 * (N + k) + 1])];
              }
            }
          }
          arranged.recordUser({ kind: 'move', land: l.id, to: [r(x), r(y)], prevLands, afterLands });
          saveUserAtlas();
        }
      }
      else if (performance.now() - d.last < 60 && !still.matches) { const [nx, ny] = keepIn(to.x + d.v[0] * 170, to.y + d.v[1] * 170); to.x = nx; to.y = ny; travels = true; } // it goes on a little
    } else if (e.type === 'pointerup') {
      if (d.k >= 0) {
        lastPicked = null;
        if (isLandDirectlyShut(d.k)) openLandMenuAt(d.k, e.clientX, e.clientY, canvas);
        else goLand(d.k);
      } else if (app) {
        if (d.i >= 0 && d.i === chosen) {
          lastPicked = null;
          justOpened = { i: d.i, x: e.clientX, y: e.clientY, at: performance.now() };
          app.opened(d.i, e.clientX, e.clientY);
        } else if (d.i < 0) {
          const st = straitAt(e.clientX, e.clientY);
          if (st) {
            lastPicked = null;
            app.chooseStrait(st);
          } else {
            lastPicked = null;
            app.choose(-1, e.clientX, e.clientY);
          }
        } else {
          lastPicked = { i: d.i, x: e.clientX, y: e.clientY };
          app.choose(d.i, e.clientX, e.clientY);
        }
      }
    }
    under(e.clientX, e.clientY);
    sched.wake();
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('pointerleave', () => { lastPicked = null; if (!drag && (hover >= 0 || hoverLand >= 0 || hoverStrait)) { hover = hoverLand = -1; hoverStrait = null; outstanding(); } });
  canvas.addEventListener('contextmenu', e => {
    e.preventDefault();
    lastPicked = null;
    const i = noteAt(e.clientX, e.clientY);
    if (i >= 0) { landMenu.close(); return void app?.inspect(i, e.clientX, e.clientY); }
    const k = landAt(e.clientX, e.clientY);
    if (k >= 0) return void openLandMenuAt(k, e.clientX, e.clientY, canvas);
    landMenu.close();
    app?.inspect(-1, e.clientX, e.clientY);
  });
  canvas.addEventListener('dblclick', e => {
    if (justOpened && performance.now() - justOpened.at < 500 && Math.hypot(e.clientX - justOpened.x, e.clientY - justOpened.y) <= 6) {
      justOpened = null;
      return;
    }
    const sticky = stickyPicked(e.clientX, e.clientY);
    const i = sticky >= 0 ? sticky : noteAt(e.clientX, e.clientY);
    if (i >= 0) { lastPicked = null; return app?.opened(i, e.clientX, e.clientY); }
    const k = landAt(e.clientX, e.clientY);
    if (k >= 0 && isLandDirectlyShut(k)) {
      landMenu.close();
      arranged.recordUser({ kind: 'open', land: lands[k].id });
      saveUserAtlas();
      return;
    }
    if (k < 0) zoomAt(1.9, e.clientX, e.clientY);
  });
  function keepIn(x, y) {
    if (!worldBounds || worldBoundsGen !== posGen) {
      let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
      for (let i = 0; i < N; i++) {
        const px = at[2 * i], py = at[2 * i + 1];
        if (px < l) l = px; if (px > r) r = px; if (py < t) t = py; if (py > b) b = py;
      }
      worldBounds = [l, t, r, b];
      worldBoundsGen = posGen;
    }
    const [l, t, r, b] = worldBounds;
    if (l > r) return [clamp(x, -200, 200), clamp(y, -200, 200)];
    // Include viewport room so even in a small window with the left bar open, every edge of the map stays reachable.
    const kSafe = Math.max(0.05, cam.k);
    const padX = Math.max(240, (r - l) * 0.25, (W / kSafe) * 0.6);
    const padY = Math.max(200, (b - t) * 0.25, (H / kSafe) * 0.6);
    return [clamp(x, l - padX, r + padX), clamp(y, t - padY, b + padY)];
  }
  const wheelKind = makeWheelKind();
  const pinchBy = e => {
    const dy = e.deltaY * ([1, 32, H][e.deltaMode] || 1);
    if (!dy) return;
    zoomAt(Math.exp(clamp(-dy * 0.009, -0.12, 0.12)), e.clientX, e.clientY, true);
    app?.went();
  };
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    lastPicked = null;
    const kind = wheelKind(e);
    if (kind === 'pinch') return pinchBy(e);
    const unit = [1, 32, H][e.deltaMode] || 1;
    const dx = e.deltaX * unit, dy = e.deltaY * unit;
    if (kind === 'wheel') {
      if (dy) zoomAt(Math.exp(clamp(-dy * 0.0016, -0.6, 0.6)), e.clientX, e.clientY, false);
      return;
    }
    if (!dx && !dy) return;
    mine();
    wheeledOut = false;
    anchor = null;
    travels = false;
    const [nx, ny] = keepIn(cam.x + dx / cam.k, cam.y + dy / cam.k);
    cam.x = to.x = nx; cam.y = to.y = ny; to.k = cam.k;
    app?.went();
    sched.wake();
  }, { passive: false });
  addEventListener('wheel', e => {
    if (!e.ctrlKey || e.defaultPrevented) return;
    e.preventDefault();
    pinchBy(e);
  }, { passive: false });
  const mine = () => { lastPicked = null; follows = false; followLand = -1; enteredTravel = false; slow = 0; };
  let wheeledOut = false;
  function zoomAt(times, x, y, direct = false) {
    mine();
    wheeledOut = times < 1;
    const k = clamp((direct ? cam.k : to.k) * times, limit(), NEAREST);
    const w = inWorld(x, y);
    if (direct) {
      anchor = null;
      const [nx, ny] = keepIn(w[0] - (x - W / 2) / k, w[1] - (y - H / 2) / k);
      cam.k = to.k = k; cam.x = to.x = nx; cam.y = to.y = ny;
      travels = false;
    } else {
      anchor = { x, y, w };
      to.k = k; to.x = w[0] - (x - W / 2) / k; to.y = w[1] - (y - H / 2) / k;
      travels = true;
    }
    sched.wake();
  }
  let enteredLand = -1, enteredZoom = 0, enteredTravel = false, followLand = -1;
  const inLandTree = (k, ancestor) => {
    for (let a = k; a >= 0; a = lands[a].parent) if (a === ancestor) return true;
    return false;
  };
  function goLand(k, { follow = false } = {}) {
    lastPicked = null;
    if (arranged && arranged.userOnlyLand() >= 0 && !inLandTree(k, arranged.userOnlyLand())) {
      arranged.clearUserOnly();
    }
    const f = room();
    mine();
    app?.went();
    const v = holdingLands([k], { x: f.x + 24, y: f.y + 24, w: f.w - 48, h: f.h - 48 }, 6, 1.04);
    enteredLand = k;
    enteredZoom = v[2];
    enteredTravel = true;
    followLand = follow && (moving || goal != null) ? k : -1;
    goTo(v);
  }

  // ---------- the way back ----------
  const wayBack = document.getElementById('way');
  let wayNow = -2, wayBox = null; // where it stands: nothing else is written there
  /** The land you are in: the smallest that holds the middle of what you see, and most of it. */
  function crumbs() {
    if (travels && !slow && clock % 0.12 > 0.03) return;
    const f = room(), mx = f.x + f.w / 2, my = f.y + f.h / 2;
    const minDim = Math.min(f.w, f.h);
    const descendFrom = start => {
      let cur = start;
      for (;;) {
        const list = cur < 0 ? tops : lands[cur].kids;
        let best = -1, bestD = Infinity;
        for (let idx = 0; idx < list.length; idx++) {
          const i = list[idx], l = lands[i];
          if (!l?.name) continue;
          const half = l.inner * cam.k;
          if (half <= minDim * 0.36) continue;
          const d = Math.hypot(X(N + i) - mx, Y(N + i) - my);
          if (d < half && d < bestD) { best = i; bestD = d; }
        }
        if (best < 0) break;
        cur = best;
      }
      return cur;
    };
    if (!travels) enteredTravel = false;
    let k = -1;
    const onlyLand = arranged ? arranged.userOnlyLand() : -1;
    if (chosenStrait) {
      k = -1;
      enteredLand = -1;
    } else if (onlyLand >= 0 && lands[onlyLand]?.name) {
      k = descendFrom(onlyLand);
      if (k === onlyLand && enteredLand >= 0 && lands[enteredLand]?.name && inLandTree(enteredLand, onlyLand)) {
        const dEntered = Math.hypot(X(N + enteredLand) - mx, Y(N + enteredLand) - my);
        const reach = Math.max(lands[enteredLand].r * cam.k, 120);
        if (enteredTravel || (cam.k >= enteredZoom * 0.7 && dEntered < reach)) k = enteredLand;
        else enteredLand = -1;
      }
    } else {
      if (follows) enteredLand = -1;
      if (!follows) {
        if (enteredTravel && enteredLand >= 0 && lands[enteredLand]?.name) {
          k = enteredLand;
        } else {
          k = descendFrom(-1);
          if (k >= 0 && enteredLand >= 0 && !inLandTree(k, enteredLand) && !inLandTree(enteredLand, k)) {
            enteredLand = -1;
          }
          if ((k < 0 || (enteredLand >= 0 && k !== enteredLand && inLandTree(enteredLand, k))) && enteredLand >= 0 && lands[enteredLand]?.name) {
            const dEntered = Math.hypot(X(N + enteredLand) - mx, Y(N + enteredLand) - my);
            const reach = Math.max(lands[enteredLand].r * cam.k, 120);
            const enteredTop = topOf(enteredLand);
            let overOtherTop = false;
            if (k < 0) {
              for (let ti = 0; ti < tops.length; ti++) {
                const t = tops[ti];
                if (t === enteredTop || !lands[t]?.name) continue;
                const dt = Math.hypot(X(N + t) - mx, Y(N + t) - my);
                if (dt < lands[t].r * cam.k || dt < dEntered) {
                  overOtherTop = true;
                  break;
                }
              }
            }
            if (!overOtherTop && cam.k >= enteredZoom * 0.7 && dEntered < reach) {
              k = enteredLand;
            } else {
              enteredLand = -1;
            }
          }
        }
      }
    }
    if (k === wayNow) return;
    wayNow = k;
    const way = [];
    for (let a = k; a >= 0; a = lands[a].parent) if (lands[a].name) way.unshift(a);
    wayBack.replaceChildren(...(way.length ? [-1, ...way] : []).map((a, n, all) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = a < 0 ? 'All' : lands[a].name;
      if (n === all.length - 1) b.setAttribute('aria-current', 'location');
      b.addEventListener('click', () => {
        if (a < 0) {
          if (arranged.userOnlyLand() >= 0) arranged.clearUserOnly();
          h.home(); follows = true; goTo(whole_());
        } else goLand(a);
        canvas.focus({ preventScroll: true });
      });
      if (a >= 0) {
        b.addEventListener('contextmenu', e => {
          e.preventDefault();
          const r = b.getBoundingClientRect();
          openLandMenuAt(a, r.left, r.bottom + 4, b);
        });
        b.addEventListener('keydown', e => {
          if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
            e.preventDefault();
            e.stopPropagation();
            const r = b.getBoundingClientRect();
            openLandMenuAt(a, r.left, r.bottom + 4, b);
          }
        });
      }
      return b;
    }));
    wayBack.classList.toggle('on', way.length > 0);
    placeWay();
    wayBox = way.length ? [wayBack.offsetLeft, wayBack.offsetTop, wayBack.offsetLeft + wayBack.offsetWidth, wayBack.offsetTop + wayBack.offsetHeight] : null;
  }
  let lastWayLeft = NaN, lastWayTop = NaN;
  const placeWay = () => {
    const f = app?.free();
    if (!f) return;
    const cardOnLeft = (chosen >= 0 || chosenLink >= 0 || Boolean(chosenStrait) || orphanList != null) && f.x > 0;
    const top = f.y + 26;
    const wBox = wayBack.offsetWidth || 0;
    let left;
    if (cardOnLeft) {
      // Card stands on the left: place the way at the top-right corner so the card's side stays free and nothing collides with the folder's name.
      let rightEdge = W - 28;
      for (const b of app?.keep?.() || []) {
        if (b[2] > W - 260 && b[1] < 90 && b[3] > top - 6 && b[0] - 12 < rightEdge) rightEdge = b[0] - 12;
      }
      left = Math.max(f.x + 16, rightEdge - wBox);
    } else {
      left = 28;
      for (const b of app?.keep?.() || []) {
        if (b[0] < 220 && b[1] < 90 && b[3] > top - 6 && b[2] + 12 > left) left = b[2] + 12;
      }
    }
    if (left !== lastWayLeft) { wayBack.style.left = left + 'px'; lastWayLeft = left; }
    if (top !== lastWayTop) { wayBack.style.top = top + 'px'; lastWayTop = top; }
    wayBox = wayBack.classList.contains('on') && wBox > 0
      ? [left - 4, top - 4, left + wBox + 4, top + (wayBack.offsetHeight || 28) + 4]
      : null;
  };

  // Keyboard shortcut to open the land menu when a land is hovered or reached (`ContextMenu` / `Shift+F10`),
  // and `Escape` to leave `Only this` cleanly.
  document.addEventListener('keydown', e => {
    if (landMenu.isOpen()) return;
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      const k = hoverLand >= 0 ? hoverLand : wayNow;
      if (k >= 0) {
        e.preventDefault();
        e.stopPropagation();
        const box = names.boxes.find(b => b[0] === k);
        const x = box ? (box[1] + box[3]) / 2 : X(N + k);
        const y = box ? box[4] + 4 : Y(N + k);
        openLandMenuAt(k, x, y, canvas);
      }
    } else if (e.key === 'Escape' && arranged.userOnlyLand() >= 0 && chosen < 0 && chosenLink < 0) {
      e.preventDefault();
      e.stopPropagation();
      // Escape out of "Only this" is looking, not changing: never enters the change list.
      arranged.clearUserOnly();
      follows = true;
      goTo(whole_());
    } else if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) doRedo();
      else doUndo();
    }
  }, true);

  // ---------- a picture ----------
  function renderFrame(now, dt) {
    clock += dt;
    if (!born) born = clock;
    if (goal) {
      const M = N + lands.length, calm = still.matches ? 1 : 1 - Math.exp(-dt / 0.03);
      let far = 0;
      for (let i = 0; i < 2 * M; i++) { const d = goal[i] - at[i]; at[i] += d * calm; if (Math.abs(d) > far) far = Math.abs(d); }
      drawAtDirty = true;
      posGen++;
      if ((calm === 1 || far < 0.02) && !moving) { at.set(goal); goal = null; } else if (!moving) sched.nudge();
    }
    stepColourEase(dt);
    if (followLand >= 0 && (moving || goal != null) && !drag && chosen < 0) {
      const f = room();
      const v = holdingLands([followLand], { x: f.x + 24, y: f.y + 24, w: f.w - 48, h: f.h - 48 }, 6, 1.04);
      enteredZoom = v[2];
      goTo(v);
    } else if (slow && follows && moving && !drag && chosen < 0) goTo(whole_());
    if (travels) {
      const f = still.matches ? 1 : 1 - Math.exp(-dt / (slow ? 0.45 : 0.085)), k0 = cam.k;
      cam.k = k0 * (to.k / k0) ** f;
      if (anchor) { cam.x = anchor.w[0] - (anchor.x - W / 2) / cam.k; cam.y = anchor.w[1] - (anchor.y - H / 2) / cam.k; }
      else {
        // going far while going nearer: the way is measured on the screen, so that it neither rushes nor swings
        const g = Math.abs(to.k - k0) > 1e-6 ? clamp((1 / k0 - 1 / cam.k) / (1 / k0 - 1 / to.k), 0, 1) : f;
        cam.x += (to.x - cam.x) * g; cam.y += (to.y - cam.y) * g;
      }
      if (Math.abs(Math.log(to.k / cam.k)) < 0.0008 && Math.hypot(to.x - cam.x, to.y - cam.y) * cam.k < 0.15) { cam.k = to.k; if (!anchor) { cam.x = to.x; cam.y = to.y; } else { to.x = cam.x; to.y = cam.y; } travels = false; anchor = null; slow = 0; }
    }
    const e = 1 - Math.exp(-dt / (dimGoal > dimNow ? 0.07 : 0.13));
    dimNow = Math.abs(dimGoal - dimNow) < 0.01 ? dimGoal : dimNow + (dimGoal - dimNow) * e;
    const age = clock - born, back = came.on, over = chosenLink >= 0 ? new Set([edges[chosenLink].source, edges[chosenLink].target]) : null;
    const onlySet = activeOnlySet();
    // Ease shut/open progress (~0.4 s, instant under reduced motion) and update reusable drawAt only when needed.
    shutEasing = false;
    let shutFinishedOpen = false;
    if (anyShut) {
      const stepShut = still.matches ? 1 : dt / 0.4;
      for (let k = 0; k < lands.length; k++) {
        const g = shutGoal[k], p = shutProg[k];
        if (p !== g) {
          const np = g > p ? Math.min(1, p + stepShut) : Math.max(0, p - stepShut);
          shutProg[k] = np;
          if (np !== g) shutEasing = true;
          else if (np === 0) shutFinishedOpen = true;
          drawAtDirty = true;
        }
      }
      if (shutFinishedOpen && !shutEasing) syncShutCache(false);
    }
    // Ease local radial graph progress (~0.32 s, instant under reduced motion).
    const localGoal = localGraph ? 1 : 0;
    if (localProg !== localGoal) {
      const stepLoc = still.matches ? 1 : dt / 0.32;
      localProg = localGoal > localProg ? Math.min(1, localProg + stepLoc) : Math.max(0, localProg - stepLoc);
      drawAtDirty = true;
      marksDirty = true;
      localEasing = localProg !== localGoal;
      if (localProg === 0 && !localGraph) localClosing = null;
    } else {
      localEasing = false;
      if (localProg === 0 && !localGraph) localClosing = null;
    }
    const activeLocal = localGraph || localClosing;
    const hasLocalPos = Boolean(activeLocal && localProg > 0);
    const useDrawAt = anyShut || hasLocalPos;
    const activeAt = useDrawAt ? drawAt : at;
    if (useDrawAt && (drawAtDirty || moving || shutEasing || localEasing)) {
      drawAt.set(at);
      if (anyShut) {
        for (let p = 0; p < shutActiveNodes.length; p++) {
          const i = shutActiveNodes[p], sk = shutNodeLand[i], pr = shutProg[sk];
          if (pr <= 0) continue;
          const u = pr * pr * (3 - 2 * pr);
          const cx = at[2 * (N + sk)], cy = at[2 * (N + sk) + 1];
          drawAt[2 * i] = at[2 * i] + (cx - at[2 * i]) * u;
          drawAt[2 * i + 1] = at[2 * i + 1] + (cy - at[2 * i + 1]) * u;
        }
      }
      if (hasLocalPos) {
        const u = localProg * localProg * (3 - 2 * localProg);
        for (const [i, [tx, ty]] of activeLocal.pos) {
          if (i < 0 || i >= N) continue;
          drawAt[2 * i] = drawAt[2 * i] + (tx - drawAt[2 * i]) * u;
          drawAt[2 * i + 1] = drawAt[2 * i + 1] + (ty - drawAt[2 * i + 1]) * u;
        }
        // Pull land strait anchors toward the local center so cross-land edges form clean radial spokes instead of bending toward hidden lands.
        for (let k = 0; k < lands.length; k++) {
          const idx = 2 * (N + k);
          drawAt[idx] = drawAt[idx] + (activeLocal.cx - drawAt[idx]) * u;
          drawAt[idx + 1] = drawAt[idx + 1] + (activeLocal.cy - drawAt[idx + 1]) * u;
        }
      }
      drawAtDirty = false;
      posGen++;
    }
    const bornActive = age < BORN_SPAN;
    const needMarks = marksDirty || litDirty || onlyEasing || growing || anyShut || shutEasing || back || bornActive
      || !lastBornDone || chosen !== lastMarksChosen || chosenLink !== lastMarksLink || onlySet !== lastMarksOnly || back !== lastMarksBack;
    let uploadMarks = false;
    if (needMarks) {
      const onlyRate = still.matches ? 1 : 1 - Math.exp(-dt / 0.14);
      const growStep = still.matches ? 1 : dt / 0.36;
      onlyEasing = false;
      growing = false;
      let stillLit = false;
      for (let i = 0; i < N; i++) {
        const ld = litGoal[i] - lit[i];
        if (Math.abs(ld) < 0.004) lit[i] = litGoal[i];
        else { lit[i] += ld * e; stillLit = true; }
        const og = !onlySet || onlySet.has(i) ? 1 : 0;
        if (onlyVis[i] !== og) {
          const nv = onlyVis[i] + (og - onlyVis[i]) * onlyRate;
          onlyVis[i] = Math.abs(nv - og) < 0.01 ? og : nv;
          if (onlyVis[i] !== og) onlyEasing = true;
        }
        if (grow[i] < 1) {
          grow[i] = Math.min(1, grow[i] + growStep);
          if (grow[i] < 1) growing = true;
        }
        let s = (back ? came.there(i) : 1) * onlyVis[i] * grow[i];
        if (s > 0 && anyShut) {
          const sk = shutNodeLand[i];
          if (sk >= 0) {
            const pr = shutProg[sk];
            if (pr > 0) {
              const u = pr * pr * (3 - 2 * pr);
              // Nodes with links crossing out of the shut island stay anchored at its centre so edges end at the island.
              s *= shutNodeHasOut[i] ? 1 - 0.15 * u : 1 - u;
            }
          }
        }
        if (bornActive && s > 0) {
          const l = landOf[i], cx = l < 0 ? 0 : at[2 * (N + l)], cy = l < 0 ? 0 : at[2 * (N + l) + 1];
          const delay = Math.min(0.06, Math.hypot(at[2 * i] - cx, at[2 * i + 1] - cy) / 2400);
          s *= 0.65 + 0.35 * step(0, 0.20, age - delay);
        }
        seen[i] = s;
        marks[4 * i] = lit[i] * 255; marks[4 * i + 1] = s * 255; marks[4 * i + 2] = i === chosen || over?.has(i) ? 255 : 0;
      }
      litDirty = stillLit;
      marksDirty = false;
      lastMarksChosen = chosen;
      lastMarksLink = chosenLink;
      lastMarksOnly = onlySet;
      lastMarksBack = back;
      lastBornDone = !bornActive;
      uploadMarks = true;
    }
    if (fading.length) {
      const fadeStep = still.matches ? 1 : dt / 0.36;
      for (let k = fading.length - 1; k >= 0; k--) {
        fading[k].t -= fadeStep;
        if (fading[k].t <= 0) fading.splice(k, 1);
      }
    }
    const checkThere = back || Boolean(onlySet) || onlyEasing || growing;
    for (let k = 0; k < lands.length; k++) {
      const l = lands[k];
      let baseThere = 1;
      if (checkThere) {
        baseThere = 0;
        if (l.own.length) {
          for (let oi = 0; oi < l.own.length; oi++) {
            const v = seen[l.own[oi]];
            if (v > baseThere) {
              baseThere = v;
              if (baseThere >= 1) break;
            }
          }
        } else {
          for (let ci = 0; ci < l.kids.length; ci++) {
            const v = lands[l.kids[ci]].there;
            if (v > baseThere) baseThere = v;
          }
        }
      }
      if (anyShut) {
        let anc = -1;
        for (let a = k; a >= 0; a = lands[a].parent) if (shutGoal[a] > 0 || shutProg[a] > 0) anc = a;
        if (anc >= 0) {
          const pr = shutProg[anc], u = pr * pr * (3 - 2 * pr);
          baseThere *= 1 - u;
        }
      }
      if (hasLocalPos) {
        const u = localProg * localProg * (3 - 2 * localProg);
        baseThere *= 1 - u;
      }
      l.there = baseThere;
    }
    if (checkThere && !hasLocalPos) for (let k = lands.length - 1; k >= 0; k--) {
      if (anyShut && shutLandAnc[k] >= 0) continue;
      for (const c of lands[k].kids) lands[k].there = Math.max(lands[k].there, lands[c].there);
    }
    const n = near(), f = focus();
    let frameNotes = arranged ? arranged.notesForFrame(tint, anyShut ? shutProg : null) : [];
    if (onlySet && frameNotes.length) {
      frameNotes = frameNotes.filter(x => x.kind !== 'island' || membersOf(x.land).some(i => onlySet.has(i)));
    }
    const gatheredClose = f < 0 && frameNotes.length ? frameNotes.filter(x => x.kind === 'name' && Array.isArray(x.nodes)).flatMap(x => x.nodes) : [];
    const straitClose = f < 0 && (chosenStrait || hoverStrait) ? (chosenStrait || hoverStrait).topNodes.slice(0, 14) : [];
    const orphanClose = f < 0 && orphanList?.length ? orphanList.slice(0, 24) : [];
    const closeNotes = localGraph && hover < 0
      ? localGraph.close
      : f >= 0 && tied[f].length <= 14
        ? tied[f].map(k => (edges[k].source === f ? edges[k].target : edges[k].source))
        : straitClose.length
          ? straitClose
          : orphanClose.length
            ? orphanClose
            : gatheredClose.length <= 14
              ? gatheredClose
              : [];
    const uploadAt = gpuAtGen !== posGen;
    const drawFocus = localGraph && hover < 0 && localGraph.depth >= 2 ? -1 : f;
    draw.frame({ at: activeAt, seen: marks, cam, w: W, h: H, dpr, dim: dimNow, time: clock, focus: drawFocus, near: n, any: drawFocus >= 0 && !still.matches ? dimNow : 0, many: waysLit * (look.night ? 1 : 2.5), thin: clamp(0.55 + cam.k * 0.5, 0.6, 1.25), atDirty: uploadAt, marksDirty: uploadMarks });
    gpuAtGen = posGen;
    crumbs();
    placeWay();
    const hostKeep = app?.keep?.() || [];
    const fNow = room();
    const cardOpen = chosen >= 0 || chosenLink >= 0 || Boolean(chosenStrait) || orphanList != null;
    const cardKeep = cardOpen && fNow.x > 0 ? [[0, 0, fNow.x, H]] : [];
    const keepBoxes = [...(wayBox ? [wayBox] : []), ...cardKeep, ...hostKeep];
    titlesMove = names.frame({ at: activeAt, cam, near: n, lit, seen, dim: dimNow, focus: f, hoverLand, dt, tint, n0: N, keep: keepBoxes, right: cardOpen ? fNow.x + fNow.w : W, close: closeNotes, notes: frameNotes, fading, reduced: still.matches, posGen, zooming: Boolean(travels || drag), hereLand: wayNow >= 0 ? wayNow : -1, wholeK: lastWholeK, straitBends, straitBendsGen });
    if (!moving && !travels && !drag && look && names.boxes.length && straitCheckedGen !== posGen) {
      straitCheckedGen = posGen;
      if (recomputeStraitBends()) { refreshStraitBends(); sched.nudge(); }
    }
    app?.frame?.();
  }
  sched.loop(renderFrame);
  jump(whole_());
  if (stays >= 0.5 && !needsUntidiedUpgrade) publishLayout(at);
  start(isSkeleton ? 0 : needsUntidiedUpgrade ? (still.matches ? 0.14 : 0.26) : stays > 0.98 ? 0 : stays ? 0.18 : still.matches ? 0.4 : 0.9);

  // ---------- the app around it ----------
  const view = () => ({ x: to.x, y: to.y, k: to.k });
  /** The card comes: the whole of it moves over, or, when you are near, only what you chose, if the card would cover it. */
  const aside = () => {
    if (follows) return (slow = 0), goTo(whole_());
    if (chosen < 0) return;
    const f = room(), x = (at[2 * chosen] - to.x) * to.k + W / 2;
    const overR = x - (f.x + f.w - 90);
    const overL = f.x + 90 - x;
    if (overR > 0 && f.x + f.w < W - 4) (anchor = null), goTo([to.x + overR / to.k, to.y, to.k]);
    else if (overL > 0 && f.x > 4) (anchor = null), goTo([to.x - overL / to.k, to.y, to.k]);
  };
  arranged = createArranged({
    nodes, edges, lands, landOf, tied, membersOf,
    getAt: () => at,
    getLook: () => look,
    getView: view,
    setView: v => {
      if (!v) return;
      mine();
      enteredLand = -1;
      const [nx, ny] = keepIn(v.x, v.y);
      goTo([nx, ny, v.k]);
    },
    frameLand: (k, zoom) => {
      const f = room();
      mine();
      // Place the land in the middle of the free space (between bar and card), filling ~60% of its height.
      const v = holdingLands([k], { x: f.x + 24, y: f.y + 24, w: f.w - 48, h: f.h - 48 }, 6, 1.65);
      if (zoom != null) {
        const nz = clamp(zoom, limit(), NEAREST);
        const cx = v[0] - (W / 2 - f.x - f.w / 2) / v[2];
        const cy = v[1] - (H / 2 - f.y - f.h / 2) / v[2];
        v[0] = cx + (W / 2 - f.x - f.w / 2) / nz;
        v[1] = cy + (H / 2 - f.y - f.h / 2) / nz;
        v[2] = nz;
      }
      const [nx, ny] = keepIn(v[0], v[1]);
      enteredLand = lands[k]?.name ? k : -1;
      enteredZoom = v[2];
      enteredTravel = enteredLand >= 0;
      goTo([nx, ny, v[2]]);
    },
    frameNodes: (list, zoom) => {
      if (!list.length) return;
      const f = room();
      mine();
      enteredLand = -1;
      const v = around(list.map(i => [at[2 * i], at[2 * i + 1], 14]), f, 4, 1.65);
      if (zoom != null) {
        const nz = clamp(zoom, limit(), NEAREST);
        const cx = v[0] - (W / 2 - f.x - f.w / 2) / v[2];
        const cy = v[1] - (H / 2 - f.y - f.h / 2) / v[2];
        v[0] = cx + (W / 2 - f.x - f.w / 2) / nz;
        v[1] = cy + (H / 2 - f.y - f.h / 2) / nz;
        v[2] = nz;
      }
      const [nx, ny] = keepIn(v[0], v[1]);
      goTo([nx, ny, v[2]]);
    },
    frameWhole: () => { follows = true; enteredLand = -1; slow = 0; goTo(whole_()); },
    holdNode: (i, x, y) => worker.postMessage({ op: 'hold', i, x, y, pin: true }),
    dropNode: i => worker.postMessage({ op: 'drop', i, pin: true }),
    onVisualChange: ({ colourChanged, lightChanged }) => {
      syncShutCache(still.matches);
      if (colourChanged) dress(true);
      if (lightChanged) outstanding();
      sched.wake();
    },
    onLandMoveRestore: posMap => applyLandPositionsToSim(posMap),
    onHistoryBranch: () => window.parent.postMessage({ type: 'graph.branched' }, location.origin),
  });
  const migratedColours = arranged.hydrateUser(rawAtlas);
  if (migratedColours || offlineRenamedAtlas) saveUserAtlas();
  dress();
  syncShutCache(true);
  // Paint the opening frame synchronously before graph.ready so lands and names are readable the instant the veil lifts.
  renderFrame(performance.now(), 0.016);
  let leaves = null, lastLandRenamedTo = null;
  const legend = createLegend();
  const h = hosted({
    graph, sched,
    choose: i => { if (lastPicked && i !== lastPicked.i) lastPicked = null; chosen = i; hover = -1; outstanding(); aside(); },
    chooseLink: k => { lastPicked = null; chosenLink = k; hover = -1; outstanding(); aside(); },
    chooseStrait: (st, freeBox) => setChosenStrait(st, freeBox),
    local: (idx, depth, freeBox) => setLocalGraph(idx, depth, freeBox),
    orphans: list => { orphanList = list; placeWay(); sched.wake(); },
    straitPayload,
    remapStrait: oldSt => {
      if (!oldSt) return null;
      const a = lastLandRenamedTo?.get(oldSt.landIdA) || oldSt.landIdA;
      const b = lastLandRenamedTo?.get(oldSt.landIdB) || oldSt.landIdB;
      const found = straits.find(s => (s.landIdA === a && s.landIdB === b) || (s.landIdA === b && s.landIdB === a)) || null;
      chosenStrait = found;
      chosenStraitMembers = found ? new Set([...membersOf(found.a), ...membersOf(found.b)]) : null;
      cachedOnlyBase = undefined;
      cachedOnlyStrait = undefined;
      cachedOnlyCombined = null;
      return found;
    },
    light: set => { litSet = set && set.size ? set : set ? new Set() : null; outstanding(); },
    bring: (list, free) => {
      mine();
      enteredLand = -1;
      const one = list.length === 1;
      const pts = (one ? [list[0], ...tied[list[0]].slice(0, 60).map(k => (edges[k].source === list[0] ? edges[k].target : edges[k].source))] : list).map(i => [at[2 * i], at[2 * i + 1], 14]);
      let v = around(pts, free, 3.4, 1.25);
      if (one) { const k = Math.max(v[2], Math.min(1.5, Math.max(cam.k, 1.1))); v = [at[2 * list[0]] + (W / 2 - free.x - free.w / 2) / k, at[2 * list[0] + 1] + (H / 2 - free.y - free.h / 2) / k, k]; }
      goTo(v);
    },
    at: i => { const x = SX(i), y = SY(i); return x < 0 || y < 0 || x > W || y > H ? null : [x, y]; },
    freed: () => { placeWay(); sched.wake(); },
    view,
    giveBack: (v, o) => { if (!v) return; if (o?.away === false) { lastPicked = null; follows = true; slow = 0; } else mine(); enteredLand = -1; goTo([v.x, v.y, v.k]); },
    restore: (v, o) => { if (!v) return; if (o?.away === false) { lastPicked = null; follows = true; slow = 0; } else mine(); enteredLand = -1; jump([v.x, v.y, v.k]); },
    move: (dx, dy) => { mine(); anchor = null; to.x += (dx * W) / to.k; to.y += (dy * H) / to.k; travels = true; },
    zoom: times => { const f = room(); zoomAt(times, f.x + f.w / 2, f.y + f.h / 2); },
    zoomAt,
    atMaxZoom: () => to.k >= NEAREST * 0.99,
    atWhole: () => {
      if (!wheeledOut || arranged?.userOnlyLand?.() >= 0) return false;
      const [, , wk] = whole_();
      if (to.k > wk * 1.04) return false;
      const f = room(), laid = names.lay(at, to.k, N, posGen);
      return tops.every(k => {
        const [l, t, r, b] = boxOf(k, to.k, laid);
        const sx0 = W / 2 + (l - to.x) * to.k, sx1 = W / 2 + (r - to.x) * to.k;
        const sy0 = H / 2 + (t - to.y) * to.k, sy1 = H / 2 + (b - to.y) * to.k;
        return sx0 >= f.x - 24 && sx1 <= f.x + f.w + 24 && sy0 >= f.y - 24 && sy1 <= f.y + f.h + 24;
      });
    },
    whole: () => { lastPicked = null; if (arranged.userOnlyLand() >= 0) arranged.clearUserOnly(); follows = true; enteredLand = -1; slow = 0; goTo(whole_()); },
    pickLink: linkAt,
    hovered: () => hover,
    ink: () => null,
  });
  app = {
    free: h.free, keep: h.keep, went: h.went, frame: h.frame,
    choose: (i, x, y) => h.inspect(i, x, y),
    chooseStrait: st => h.chooseStrait(st),
    inspect: h.inspect,
    opened: (i, x, y) => h.opened(i, x, y),
  };

  // ---------- live archive updates flowing into the living map ----------
  let liveUpdates = 0, liveUpdating = false, queuedLiveChanges = null, maxUpdateMs = 0;
  function placeNewTopLand(l, placedDiscs, gap = 180) {
    if (!placedDiscs.length) return [l.x, l.y];
    const free = (x, y, r) => placedDiscs.every(o => (o.x - x) ** 2 + (o.y - y) ** 2 >= (o.r + r + gap - 0.1) ** 2);
    let best = null, least = Infinity;
    const might = (x, y) => {
      const far = Math.hypot(x / 1.4, y) + l.r * 0.5;
      if (far < least && free(x, y, l.r)) { least = far; best = [x, y]; }
    };
    const many = placedDiscs.slice(0, 48);
    if (many.length === 1) {
      const o = many[0], reach = o.r + l.r + gap;
      for (const a of [0, 0.4, -0.4, Math.PI, Math.PI / 2, -Math.PI / 2]) might(o.x + Math.cos(a) * reach, o.y + Math.sin(a) * reach);
    } else {
      for (let p = 0; p < many.length; p++) {
        for (let q = p + 1; q < many.length; q++) {
          const A = many[p], B = many[q], ra = A.r + l.r + gap, rb = B.r + l.r + gap;
          const dx = B.x - A.x, dy = B.y - A.y, c = Math.hypot(dx, dy);
          if (c > ra + rb || c < 1e-6) continue;
          const u = (c * c + ra * ra - rb * rb) / (2 * c), h2 = Math.max(0, ra * ra - u * u), hh = Math.sqrt(h2);
          const mx = A.x + (dx * u) / c, my = A.y + (dy * u) / c;
          might(mx - (dy * hh) / c, my + (dx * hh) / c);
          might(mx + (dy * hh) / c, my - (dx * hh) / c);
        }
      }
    }
    if (!best) best = [Math.max(...placedDiscs.map(o => o.x + o.r)) + gap + l.r, 0];
    return best;
  }

  async function applyLiveUpdate(changesHint = null, prefetchedGraph = null, opts = null) {
    const fromStale = Boolean(opts?.fromStale);
    if (isSkeleton && !prefetchedGraph && staleFetchInFlight) {
      staleReaskAfterLive = true;
      return true;
    }
    if (liveUpdating) {
      queuedLiveChanges = Array.isArray(queuedLiveChanges)
        ? queuedLiveChanges.concat(changesHint || []).slice(-100)
        : (Array.isArray(changesHint) ? changesHint.slice(-100) : []);
      return true;
    }
    liveUpdating = true;
    try {
      const nextGraph = (prefetchedGraph && Array.isArray(prefetchedGraph.nodes))
        ? prefetchedGraph
        : await fetch('/api/graph?shape=atlas', { cache: 'no-store' })
            .then(r => (r.ok ? r.json() : null))
            .catch(() => null);
      if (!nextGraph || !Array.isArray(nextGraph.nodes)) return false;
      if (!fromStale && !isSkeleton && !nextGraph.skeleton && atlasSig(nextGraph) === atlasSig(graph)) {
        return true;
      }
      const tStart = performance.now();

      const cur = goal || at;
      const prevN = N;
      const oldPosById = new Map();
      for (let i = 0; i < N; i++) {
        const id = nodes[i]?.id;
        if (!id) continue;
        const lk = landOf[i];
        oldPosById.set(id, {
          x: cur[2 * i],
          y: cur[2 * i + 1],
          land: nodes[i].land || '',
          r: size[i],
          col: lk >= 0 && tint[lk] ? tint[lk] : hex(look.soft),
          lit: lit[i],
          onlyVis: onlyVis[i],
          grow: grow[i],
          created: nodes[i].created || nodes[i].date || null,
        });
      }
      const oldLandById = new Map();
      lands.forEach((l, k) => {
        oldLandById.set(l.id, {
          x: cur[2 * (N + k)],
          y: cur[2 * (N + k) + 1],
          hx: l.hx,
          hy: l.hy,
          ox: l.ox,
          oy: l.oy,
          r: l.r,
          pinned: Boolean(l.pinned),
          shutProg: shutProg[k] || 0,
          parentId: l.parent >= 0 ? lands[l.parent].id : null,
        });
      });

      const oldDragNodeId = drag && drag.i >= 0 ? nodes[drag.i]?.id || null : null;
      const oldDragLandId = drag && drag.k >= 0 ? lands[drag.k]?.id || null : null;
      const oldDragLandStartById = drag?.landStart ? new Map(lands.map((l, k) => [l.id, drag.landStart[k]])) : null;
      const oldChosenId = chosen >= 0 ? nodes[chosen]?.id || null : null;
      const oldHoverId = hover >= 0 ? nodes[hover]?.id || null : null;
      const oldHoverLandId = hoverLand >= 0 ? lands[hoverLand]?.id || null : null;
      const oldHoverStraitIds = hoverStrait ? [hoverStrait.landIdA, hoverStrait.landIdB] : null;
      const oldFollowLandId = followLand >= 0 ? lands[followLand]?.id || null : null;
      const oldEnteredLandId = enteredLand >= 0 ? lands[enteredLand]?.id || null : null;
      const oldLitIds = litSet ? new Set([...litSet].map(i => nodes[i]?.id).filter(Boolean)) : null;

      const nextNodes = nextGraph.nodes;
      const nextEdges = nextGraph.edges || [];
      const nextN = nextNodes.length;
      const wasSkeleton = isSkeleton;
      const nextSkeleton = Boolean(nextGraph.skeleton);
      const measured = measureGraph(nextNodes, nextEdges, nextSkeleton);
      const { lands: nextLands, landOf: nextLandOf } = readLands(nextNodes, nextGraph.lands || []);
      const laidPlace = layLands(nextNodes, nextLands, nextLandOf, measured.weight);

      // Detect renamed folders (live) by >= 60% relative note path/label overlap at the same depth so renamed lands keep their place, pin, colour, and shut state.
      const nextLandIdSet = new Set(nextLands.map(l => l.id));
      const landRenamedTo = new Map();
      const landRenamedFrom = new Map();
      const relKeysForLand = (landArr, nodeArr, k) => {
        const l = landArr[k];
        const pfx = `note:${l.id}/`;
        const paths = new Set(), labels = new Set(), indices = [];
        const walk = idx => {
          for (const i of landArr[idx].own) {
            indices.push(i);
            const n = nodeArr[i];
            if (!n) continue;
            if (n.id?.startsWith(pfx)) paths.add(n.id.slice(pfx.length));
            if (n.label) labels.add(String(n.label).toLowerCase());
          }
          for (const c of landArr[idx].kids) walk(c);
        };
        walk(k);
        return { paths, labels, indices };
      };
      const maxLandDepth = Math.max(0, ...lands.map(l => l.depth), ...nextLands.map(l => l.depth));
      for (let d = 0; d <= maxLandDepth; d++) {
        const remL = [];
        lands.forEach((l, k) => { if (l.depth === d && !nextLandIdSet.has(l.id)) remL.push({ k, l, info: relKeysForLand(lands, nodes, k) }); });
        const addL = [];
        nextLands.forEach((l, k) => { if (l.depth === d && !oldLandById.has(l.id)) addL.push({ k, l, info: relKeysForLand(nextLands, nextNodes, k) }); });
        if (!remL.length || !addL.length) continue;
        const pairs = [];
        for (const r of remL) {
          const rParent = r.l.parent >= 0 ? lands[r.l.parent].id : null;
          for (const a of addL) {
            const aParent = a.l.parent >= 0 ? nextLands[a.l.parent].id : null;
            if (d > 0 && rParent !== aParent && landRenamedTo.get(rParent) !== aParent) continue;
            let shared = 0, denom = 0;
            if (r.info.paths.size && a.info.paths.size) {
              for (const p of r.info.paths) if (a.info.paths.has(p)) shared++;
              denom = Math.max(r.info.paths.size, a.info.paths.size);
            } else if (r.info.labels.size && a.info.labels.size) {
              for (const lb of r.info.labels) if (a.info.labels.has(lb)) shared++;
              denom = Math.max(r.info.labels.size, a.info.labels.size);
            }
            const ratio = denom > 0 ? shared / denom : 0;
            if (shared >= 1 && ratio >= 0.6) pairs.push({ oldId: r.l.id, newId: a.l.id, oldInfo: r.info, newInfo: a.info, ratio, shared });
          }
        }
        pairs.sort((x, y) => y.ratio - x.ratio || y.shared - x.shared);
        for (const p of pairs) {
          if (landRenamedTo.has(p.oldId) || landRenamedFrom.has(p.newId)) continue;
          landRenamedTo.set(p.oldId, p.newId);
          landRenamedFrom.set(p.newId, p.oldId);
        }
      }
      if (landRenamedTo.size) {
        for (const [oldId, newId] of landRenamedTo) {
          if (stableFamilyByLandId.has(oldId)) {
            stableFamilyByLandId.set(newId, stableFamilyByLandId.get(oldId));
            stableFamilyByLandId.delete(oldId);
          }
          for (const hmap of Object.values(keptHues)) {
            if (hmap && typeof hmap === 'object' && hmap[oldId]) {
              hmap[newId] = hmap[oldId];
              delete hmap[oldId];
            }
          }
        }
      }
      const prevLandFor = id => oldLandById.get(id) || (landRenamedFrom.has(id) ? oldLandById.get(landRenamedFrom.get(id)) : null);

      // Keep every existing (or renamed) land right where it stands; place only genuinely new lands in free space.
      const placedTopDiscs = [];
      for (const l of nextLands) {
        l.there = 1;
        l.lit = false;
        if (l.parent >= 0) continue;
        const prev = prevLandFor(l.id);
        if (prev) {
          l.x = prev.x; l.y = prev.y;
          l.hx = prev.x; l.hy = prev.y;
          l.ox = prev.ox; l.oy = prev.oy;
          l.pinned = prev.pinned;
          placedTopDiscs.push({ x: l.x, y: l.y, r: Math.max(l.r, prev.r) });
        }
      }
      for (const l of nextLands) {
        if (l.parent >= 0 || prevLandFor(l.id)) continue;
        if (placedTopDiscs.length) {
          const [bx, by] = placeNewTopLand(l, placedTopDiscs);
          l.x = bx; l.y = by; l.hx = bx; l.hy = by;
        }
        placedTopDiscs.push({ x: l.x, y: l.y, r: l.r });
      }
      for (const l of nextLands) {
        if (l.parent < 0) continue;
        const p = nextLands[l.parent];
        const prev = prevLandFor(l.id);
        if (prev && (prev.parentId === p.id || landRenamedTo.get(prev.parentId) === p.id)) {
          l.x = prev.x; l.y = prev.y;
          l.hx = prev.x - p.x; l.hy = prev.y - p.y;
          l.ox = prev.ox; l.oy = prev.oy;
          l.pinned = prev.pinned;
        } else {
          l.x = p.x + l.hx;
          l.y = p.y + l.hy;
        }
      }

      // Pair renamed notes (from changesHint, renamed folders, or same-folder removed <-> added) so they keep their exact place.
      const nextIdSet = new Set(nextNodes.map(n => n.id));
      const removedOld = nodes.filter(n => n && !nextIdSet.has(n.id));
      const addedNew = nextNodes.filter(n => n && !oldPosById.has(n.id));
      const renameNewToOld = new Map();
      const renameOldToNew = new Map();
      const usedOld = new Set();
      if (landRenamedTo.size) {
        const oldByIdMap = new Map(removedOld.map(n => [n.id, n]));
        for (const n of addedNew) {
          if (!n.id?.startsWith('note:')) continue;
          for (const [oldId, newId] of landRenamedTo) {
            const pfx = `note:${newId}/`;
            if (!n.id.startsWith(pfx)) continue;
            const candOldId = `note:${oldId}/${n.id.slice(pfx.length)}`;
            if (oldByIdMap.has(candOldId) && !usedOld.has(candOldId)) {
              renameNewToOld.set(n.id, candOldId);
              renameOldToNew.set(candOldId, n.id);
              usedOld.add(candOldId);
            }
            break;
          }
        }
      }
      if (Array.isArray(changesHint)) {
        for (const c of changesHint) {
          if (!c || c.action !== 'renamed' || !c.from || !c.to) continue;
          const oldId = String(c.from).startsWith('note:') ? c.from : `note:${c.from}`;
          const newId = String(c.to).startsWith('note:') ? c.to : `note:${c.to}`;
          if (oldPosById.has(oldId) && nextIdSet.has(newId) && !usedOld.has(oldId)) {
            renameNewToOld.set(newId, oldId);
            renameOldToNew.set(oldId, newId);
            usedOld.add(oldId);
          }
        }
      }
      const remByLand = new Map();
      for (const n of removedOld) {
        if (usedOld.has(n.id)) continue;
        const k = n.land || '';
        const list = remByLand.get(k) || [];
        list.push(n);
        remByLand.set(k, list);
      }
      const addByLand = new Map();
      for (const n of addedNew) {
        if (renameNewToOld.has(n.id)) continue;
        const k = n.land || '';
        const list = addByLand.get(k) || [];
        list.push(n);
        addByLand.set(k, list);
      }
      const tokensOf = s => new Set(String(s || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length >= 3));
      let needsRenameScore = false;
      for (const [landKey, adds] of addByLand) {
        const rems = remByLand.get(landKey);
        if (rems && rems.length && (adds.length > 1 || rems.length > 1)) { needsRenameScore = true; break; }
      }
      const oldNeighborsById = new Map();
      const nextNeighborsById = new Map();
      if (needsRenameScore) {
        for (const e of edges) {
          const a = nodes[e.source]?.id, b = nodes[e.target]?.id;
          if (!a || !b || a === b) continue;
          (oldNeighborsById.get(a) || (oldNeighborsById.set(a, new Set()), oldNeighborsById.get(a))).add(b);
          (oldNeighborsById.get(b) || (oldNeighborsById.set(b, new Set()), oldNeighborsById.get(b))).add(a);
        }
        for (const e of nextEdges) {
          const a = nextNodes[e.source]?.id, b = nextNodes[e.target]?.id;
          if (!a || !b || a === b) continue;
          (nextNeighborsById.get(a) || (nextNeighborsById.set(a, new Set()), nextNeighborsById.get(a))).add(b);
          (nextNeighborsById.get(b) || (nextNeighborsById.set(b, new Set()), nextNeighborsById.get(b))).add(a);
        }
      }
      for (const [landKey, adds] of addByLand) {
        const rems = remByLand.get(landKey);
        if (!rems || !rems.length) continue;
        if (adds.length === 1 && rems.length === 1) {
          renameNewToOld.set(adds[0].id, rems[0].id);
          renameOldToNew.set(rems[0].id, adds[0].id);
          usedOld.add(rems[0].id);
        } else {
          // Score candidate pairs in the same folder by title token overlap, shared neighbors, prefix, and date.
          const pairs = [];
          for (const a of adds) {
            const aTok = tokensOf(a.label), aLbl = String(a.label || '').toLowerCase(), aNb = nextNeighborsById.get(a.id);
            for (const r of rems) {
              if (usedOld.has(r.id)) continue;
              let score = 0;
              const rTok = tokensOf(r.label), rLbl = String(r.label || '').toLowerCase(), rNb = oldNeighborsById.get(r.id);
              for (const w of aTok) if (rTok.has(w)) score += 4;
              if (aNb && rNb) for (const nb of aNb) if (rNb.has(nb)) score += 3;
              if (r.created && a.created && r.created === a.created) score += 2;
              if (aLbl.length >= 4 && rLbl.length >= 4 && aLbl.slice(0, 4) === rLbl.slice(0, 4)) score += 2;
              if (score > 0) pairs.push({ a, r, score });
            }
          }
          pairs.sort((x, y) => y.score - x.score);
          const usedAdd = new Set();
          for (const { a, r } of pairs) {
            if (usedAdd.has(a.id) || usedOld.has(r.id)) continue;
            renameNewToOld.set(a.id, r.id);
            renameOldToNew.set(r.id, a.id);
            usedAdd.add(a.id);
            usedOld.add(r.id);
          }
        }
      }

      // Compute existing-note centroids per land so new notes bloom beside their folder's others.
      const landAnchor = nextLands.map(l => ({ sx: 0, sy: 0, count: 0, added: 0, cx: l.x + l.ox, cy: l.y + l.oy }));
      for (let i = 0; i < nextN; i++) {
        const n = nextNodes[i];
        const lk = nextLandOf[i];
        if (lk < 0) continue;
        const old = oldPosById.get(n.id) || (renameNewToOld.has(n.id) ? oldPosById.get(renameNewToOld.get(n.id)) : null);
        if (old && old.land === (n.land || '')) {
          landAnchor[lk].sx += old.x;
          landAnchor[lk].sy += old.y;
          landAnchor[lk].count++;
        }
      }
      for (let k = 0; k < nextLands.length; k++) {
        const a = landAnchor[k];
        if (a.count > 0) { a.cx = a.sx / a.count; a.cy = a.sy / a.count; }
      }

      const nextRows = Math.max(1, Math.ceil((nextN + nextLands.length) / WIDE));
      const nextAt = new Float32Array(nextRows * WIDE * 2);
      const nextLit = new Float32Array(nextN);
      const nextLitGoal = new Float32Array(nextN).fill(1);
      const nextSeen = new Float32Array(nextN).fill(1);
      const nextOnlyVis = new Float32Array(nextN).fill(1);
      const nextGrow = new Float32Array(nextN).fill(1);
      const nextMarks = new Uint8Array(nextRows * WIDE * 4);
      let structuralChange = nextEdges.length !== edges.length || nextLands.length !== lands.length;

      for (let i = 0; i < nextN; i++) {
        const n = nextNodes[i];
        const lk = nextLandOf[i];
        const old = oldPosById.get(n.id);
        const renamedFrom = renameNewToOld.has(n.id) ? oldPosById.get(renameNewToOld.get(n.id)) : null;
        if (old && (old.land === (n.land || '') || n.id === oldDragNodeId)) {
          nextAt[2 * i] = old.x;
          nextAt[2 * i + 1] = old.y;
          nextLit[i] = old.lit;
          nextOnlyVis[i] = old.onlyVis;
          nextGrow[i] = old.grow;
        } else if (renamedFrom) {
          nextAt[2 * i] = renamedFrom.x;
          nextAt[2 * i + 1] = renamedFrom.y;
          nextLit[i] = renamedFrom.lit;
          nextOnlyVis[i] = renamedFrom.onlyVis;
          nextGrow[i] = 1;
        } else {
          structuralChange = true;
          if (lk >= 0) {
            const anc = landAnchor[lk], nth = anc.added++;
            const ang = (anc.count + nth) * 2.399963;
            const prevL = oldLandById.get(nextLands[lk].id);
            const isShutLand = Boolean(prevL && prevL.shutProg > 0.01);
            const spread = isShutLand
              ? Math.min(14, nextLands[lk].ownR * 0.35, 4 + nth * 2)
              : anc.count > 0
                ? Math.max(18, Math.min(nextLands[lk].ownR * 0.9, 18 + Math.sqrt(anc.count + nth) * 10))
                : Math.min(nextLands[lk].ownR * 0.7, 10 + nth * 8);
            nextAt[2 * i] = anc.cx + Math.cos(ang) * spread;
            nextAt[2 * i + 1] = anc.cy + Math.sin(ang) * spread;
          } else {
            nextAt[2 * i] = laidPlace[2 * i];
            nextAt[2 * i + 1] = laidPlace[2 * i + 1];
          }
          nextGrow[i] = still.matches ? 1 : 0.05;
        }
      }
      nextLands.forEach((l, k) => {
        nextAt[2 * (nextN + k)] = l.x;
        nextAt[2 * (nextN + k) + 1] = l.y;
      });

      // Fade truly removed notes softly on the overlay canvas.
      if (!still.matches && removedOld.length) {
        let addedGhosts = 0;
        for (const r of removedOld) {
          if (usedOld.has(r.id)) continue;
          structuralChange = true;
          if (addedGhosts >= 120) break;
          const old = oldPosById.get(r.id);
          if (old) {
            fading.push({ x: old.x, y: old.y, r: old.r, col: old.col, t: 1 });
            addedGhosts++;
          }
        }
        if (fading.length > 160) fading.splice(0, fading.length - 160);
      } else if (removedOld.some(r => !usedOld.has(r.id))) {
        structuralChange = true;
      }

      // Swap live graph structures in place.
      graph = nextGraph;
      isSkeleton = nextSkeleton;
      nodes = nextNodes;
      edges = nextEdges;
      N = nextN;
      deg = measured.deg;
      tied = measured.tied;
      size = measured.size;
      weight = measured.weight;
      rank = measured.rank;
      lands = nextLands;
      landOf = nextLandOf;
      tops = sortTops(lands);
      straits = buildStraits();

      rows = nextRows;
      at = nextAt;
      goal = null;
      drawAt = new Float32Array(nextAt.length);
      drawAt.set(nextAt);
      drawAtDirty = true;
      lastPicked = null;
      justOpened = null;
      posGen++;
      marksDirty = true;
      litDirty = true;
      shutNodeLand = new Int32Array(N).fill(-1);
      shutNodeHasOut = new Uint8Array(N);
      shutLandAnc = new Int32Array(lands.length).fill(-1);
      shutProg = new Float32Array(lands.length);
      shutGoal = new Float32Array(lands.length);
      lands.forEach((l, k) => {
        const prev = prevLandFor(l.id);
        if (prev) shutProg[k] = prev.shutProg;
      });
      lit = nextLit;
      litGoal = nextLitGoal;
      seen = nextSeen;
      onlyVis = nextOnlyVis;
      grow = nextGrow;
      marks = nextMarks;
      links = buildSimLinks();

      // Remap live interaction indices (chosen, hover, litSet, active drag) by id.
      const newNodeById = new Map(nodes.map((n, i) => [n.id, i]));
      const newLandById = new Map(lands.map((l, k) => [l.id, k]));
      const mapNodeId = id => {
        if (!id) return -1;
        const mapped = renameOldToNew.get(id) || id;
        return newNodeById.has(mapped) ? newNodeById.get(mapped) : -1;
      };
      const mapLandId = id => {
        if (!id) return -1;
        const mapped = landRenamedTo.get(id) || id;
        return newLandById.has(mapped) ? newLandById.get(mapped) : -1;
      };
      chosen = mapNodeId(oldChosenId);
      hover = mapNodeId(oldHoverId);
      hoverLand = mapLandId(oldHoverLandId);
      hoverStrait = oldHoverStraitIds
        ? (() => {
            const a = landRenamedTo.get(oldHoverStraitIds[0]) || oldHoverStraitIds[0];
            const b = landRenamedTo.get(oldHoverStraitIds[1]) || oldHoverStraitIds[1];
            return straits.find(s => (s.landIdA === a && s.landIdB === b) || (s.landIdA === b && s.landIdB === a)) || null;
          })()
        : null;
      followLand = mapLandId(oldFollowLandId);
      enteredLand = mapLandId(oldEnteredLandId);
      if (enteredLand < 0) enteredZoom = 0;
      if (chosenLink >= edges.length) chosenLink = -1;
      if (oldLitIds) {
        const nextSet = new Set();
        for (const id of oldLitIds) {
          const idx = mapNodeId(id);
          if (idx >= 0) nextSet.add(idx);
        }
        litSet = nextSet;
      }
      if (drag) {
        drag.i = mapNodeId(oldDragNodeId);
        drag.k = mapLandId(oldDragLandId);
        if ((oldDragNodeId && drag.i < 0) || (oldDragLandId && drag.k < 0)) {
          drag.dropped = true;
          canvas.style.cursor = 'default';
        }
        if (oldDragLandStartById) {
          drag.landStart = lands.map((l, k) => oldDragLandStartById.get(l.id) || oldDragLandStartById.get(landRenamedFrom.get(l.id)) || [at[2 * (N + k)], at[2 * (N + k) + 1]]);
        }
      }

      const arrangedRes = arranged.update({ nodes, edges, lands, landOf, tied, membersOf, renamedTo: renameOldToNew, landRenamedTo });
      if (arrangedRes?.userChanged) saveUserAtlas();
      const activeOnly = arranged.onlySet();
      if (activeOnly) {
        for (let i = 0; i < N; i++) {
          if (!oldPosById.has(nodes[i].id) && !renameNewToOld.has(nodes[i].id) && !activeOnly.has(i)) onlyVis[i] = 0;
        }
      }
      lastLandRenamedTo = landRenamedTo.size ? landRenamedTo : null;
      wayNow = -2;
      names.update({ nodes, lands, size, rank, edges, landOf });
      h.update(nextGraph, { renamedTo: renameOldToNew });
      lastLandRenamedTo = null;
      syncShutCache(false);
      dress(false);
      outstanding();

      const pinnedNodes = arranged.pinnedNodes();
      const shouldTidyNow = wasSkeleton && !nextSkeleton && (!stays || needsUntidiedUpgrade) && !userMovedAny && (follows || followLand >= 0);
      if (shouldTidyNow) {
        tidy.length = 0;
        tidy.push(...(stays ? [0.16] : [0.42, 0.16]));
      }
      const gentleAlpha = prevN === 0 && N > 0
        ? (still.matches ? 0.35 : 0.65)
        : shouldTidyNow
          ? (stays ? (still.matches ? 0.18 : 0.3) : (still.matches ? 0.4 : 0.9))
          : wasSkeleton && !nextSkeleton
            ? (still.matches ? 0.02 : 0.035)
            : structuralChange ? 0.035 : 0;
      moving = gentleAlpha > 0 || (drag && (drag.i >= 0 || drag.k >= 0));
      if (wasSkeleton && !nextSkeleton && follows && !drag && chosen < 0 && !still.matches) slow = 1;
      worker.postMessage({
        op: 'update',
        places: at.slice(0, 2 * N),
        size,
        weight,
        land: landOf,
        lands: landsFor(),
        links: Float32Array.from(links),
        alpha: gentleAlpha,
        dragNote: drag && drag.i >= 0 ? drag.i : -1,
        dragLand: drag && drag.k >= 0 ? drag.k : -1,
        pinnedNodes,
      });
      if (prevN === 0 && N > 0 && follows && !drag) jump(whole_());
      keptAt = null;
      if (!moving && (landRenamedTo.size > 0 || renameOldToNew.size > 0)) keepPlaces(true);
      liveUpdates++;
      if (!fromStale) liveGen++;
      if (wasSkeleton && !nextSkeleton && window.parent !== window) {
        window.parent.postMessage({ type: 'atlas.reconciled' }, location.origin);
      }
      const elapsed = performance.now() - tStart;
      if (elapsed > maxUpdateMs) maxUpdateMs = elapsed;
      sched.wake();
      return true;
    } finally {
      liveUpdating = false;
      if (queuedLiveChanges !== null) {
        const nextHint = queuedLiveChanges;
        queuedLiveChanges = null;
        void applyLiveUpdate(nextHint);
      } else if (deferredFresh) {
        const df = deferredFresh;
        deferredFresh = null;
        void settleFresh(df.freshGraph, df.startedGen);
      } else if (staleReaskAfterLive && stalePending) {
        staleReaskAfterLive = false;
        retryStaleNow();
      }
    }
  }

  Object.assign((window.graph ??= {}), came.door, {
    wear: async () => {},
    direct: (list, meta) => arranged.direct(list, meta),
    log: () => arranged.log(),
    stepBack: doUndo,
    redo: doRedo,
    revert: () => arranged.revert(),
    untouched: () => arranged.untouched(),
    atlas: {
      get nodes() { return nodes; },
      get edges() { return edges; },
      get lands() { return lands; },
      get landOf() { return landOf; },
      get lit() { return lit; },
      get litGoal() { return litGoal; },
      get size() { return size; },
      get updates() { return liveUpdates; },
      get maxUpdateMs() { return maxUpdateMs; },
      get skeleton() { return isSkeleton; },
      get tidied() { return didTidy && !isSkeleton; },
      update: applyLiveUpdate,
      cam, to, names, arranged, landMenu,
      openLandMenu: (k, x, y) => openLandMenuAt(k, x, y, canvas),
      userAtlas: () => ({ ...arranged.exportUserState(), onlyLand: arranged.userOnlyLand() }),
      get at() { return at; }, get drawAt() { return drawAt; }, get chosen() { return chosen; }, get chosenStrait() { return chosenStrait; }, get straits() { return straits; }, get localGraph() { return localGraph; }, get localProg() { return localProg; }, get orphanList() { return orphanList; }, get moving() { return moving || goal != null || isSkeleton; }, get travels() { return travels; },
      get resizeCount() { return resizeCount; }, get bufferResizeCount() { return bufferResizeCount; },
      edgeWay: () => dressState?.way || null,
      edgePoint: (idx, t) => (edges[idx] ? evalEdgeCurve(edgeBezierScreen(edges[idx], idx), t) : null),
      X, Y, SX, SY, near, noteAt, landAt, straitAt, straitMidpoint,
      look: () => look && { theme: look.theme, night: look.night, ground: look.ground, ink: look.ink, hues: look.hues.slice(), families: look.families?.slice() },
      landColors: () => tops.filter(k => lands[k].name).map(k => ({
        id: lands[k].id, name: lands[k].name, x: lands[k].x, y: lands[k].y, r: lands[k].r,
        hueIdx: dressState?.hueByTop?.get(k) ?? null,
        family: arranged?.chosenFamilyOfLand(k) || look?.families?.[dressState?.hueByTop?.get(k) ?? 0] || null,
        shore: dressState?.effectiveHues?.[k] || baseHues[k],
        label: dressState?.landRgb?.[k] || null,
      })),
    },
  });
  addEventListener('message', async ev => {
    const m = ev.data;
    if (ev.source !== window.parent || !m) return;
    if (m.type === 'graph.direct') {
      const res = await arranged.direct(m.list || [], { entryId: m.entryId, at: m.at, replay: m.replay, undone: Boolean(m.undone), redoAt: m.redoAt });
      window.parent.postMessage({ type: 'graph.directed', ok: res.ok, applied: res.applied, refused: res.refused }, location.origin);
    }
    if (m.type === 'graph.control' && ['legend', 'revert', 'untouched', 'stepBack', 'undo', 'redo', 'late', 'update', 'goLand', 'shown'].includes(m.op)) {
      let ok = true;
      if (m.op === 'late') { dress(); requestAnimationFrame(syncDress); }
      else if (m.op === 'shown') {
        staleHidden = false;
        retryStaleNow();
      }
      else if (m.op === 'goLand') {
        const k = lands.findIndex(l => l.id === m.land);
        ok = k >= 0;
        if (ok) {
          if (isLandDirectlyShut(k)) {
            const box = names.boxes.find(b => b[0] === k);
            openLandMenuAt(k, box ? (box[1] + box[3]) / 2 : X(N + k), box ? box[4] + 4 : Y(N + k), canvas);
          } else {
            goLand(k, { follow: true });
          }
        }
      }
      else if (m.op === 'legend') { legend.toggle(m.on); sched.wake(); }
      else if (m.op === 'update') {
        ok = await applyLiveUpdate(m.changes || null);
        window.parent.postMessage({ type: 'graph.controlled', op: m.op, ok, count: N }, location.origin);
        return;
      }
      else if (m.op === 'stepBack') ok = arranged.stepBackAgent(m.entryId ?? null);
      else if (m.op === 'undo') ok = doUndo();
      else if (m.op === 'redo') ok = doRedo();
      else if (m.op === 'revert') arranged.revert();
      else if (m.op === 'untouched') arranged.untouched();
      window.parent.postMessage({ type: 'graph.controlled', op: m.op, ok }, location.origin);
    }
  });

  // If the first open used the disk cache from the last start, reconcile any background diff
  // in place via applyLiveUpdate so the frame, camera view, active drags, and any user
  // arrangements made while the cached picture stood are preserved without reloading.
  if (stalePending && preload.freshP) {
    const startedGen = liveGen;
    preload.freshP.then(
      freshGraph => {
        staleFetchInFlight = false;
        return settleFresh(freshGraph, startedGen);
      },
      () => {
        staleFetchInFlight = false;
        if (stalePending) scheduleStaleRetry();
      },
    );
  } else if (stalePending) {
    void fetchFreshStale();
  }
}

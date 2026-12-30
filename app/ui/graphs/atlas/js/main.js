/* The Atlas: everything you have, as one living map. Every folder is a land, a folder in it a land within that land, and every note
   a point that you can take hold of; what is linked hangs together and follows. It draws (draw.js), writes (names.js) and is moved
   (sim.js, in a worker of its own); what the app shows around it goes through ../../hosted.js, as for every graph. */
import { createRest } from '../../rest.js';
import { hosted } from '../../hosted.js';
import { createCame } from '../../came.js';
import { onGone } from '../../live.js';
import { makeWheelKind } from '../../../js/wheel.js';
import { readDress, mix, hex } from './dress.js';
import { createDraw } from './draw.js';
import { createNames } from './names.js';
import { closer, layLands, readLands } from './lands.js';
import { createArranged } from './arranged.js';
import { createLandMenu } from './land-menu.js';

const Q = new URLSearchParams(location.search),
  still = matchMedia('(prefers-reduced-motion: reduce)');
const canvas = document.getElementById('gl');
const PLACES = '/api/graph/places?graph=atlas';
const NEAREST = 14, // the largest zoom
  WIDE = 128; // as in draw.js
const KIND = { work: 1, manuscript: 2, scene: 2, passage: 3 };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const step = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

const draw = createDraw(canvas);
if (!draw) document.getElementById('nogl').hidden = false;
else begin().catch(e => { console.error(e); });

async function begin() {
  const [graph, kept, savedState] = await Promise.all([
    fetch('/api/graph?shape=atlas', { cache: 'no-store' }).then(r => (r.ok ? r.json() : Promise.reject(new Error('The graph could not be read.')))),
    fetch(PLACES, { cache: 'no-store' }).then(r => (r.status === 200 ? r.json() : null)).catch(() => null),
    fetch('/api/state', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  const { nodes, edges } = graph, N = nodes.length;
  // User's hand-made overrides stored in state.json key `atlas` (`{ moved, colours, shut }`).
  const rawAtlas = savedState?.state?.atlas || {};
  const normalizeShutMap = raw => {
    if (Array.isArray(raw)) return Object.fromEntries(raw.filter(s => typeof s === 'string').map(s => [s, true]));
    if (raw && typeof raw === 'object') return Object.fromEntries(Object.entries(raw).filter(([, v]) => Boolean(v)).map(([k]) => [k, true]));
    return {};
  };
  let userAtlas = {
    moved: rawAtlas.moved && typeof rawAtlas.moved === 'object' && !Array.isArray(rawAtlas.moved) ? { ...rawAtlas.moved } : {},
    colours: rawAtlas.colours && typeof rawAtlas.colours === 'object' && !Array.isArray(rawAtlas.colours) ? { ...rawAtlas.colours } : {},
    shut: normalizeShutMap(rawAtlas.shut),
  };
  let userOnlyLand = -1;
  const userHistory = []; // snapshots of { moved, colours, shut, onlyLand }
  const undoOrder = []; // 'user' | 'agent'
  const cloneUser = () => ({
    moved: Object.fromEntries(Object.entries(userAtlas.moved).map(([k, v]) => [k, Array.isArray(v) ? v.slice() : v])),
    colours: { ...userAtlas.colours },
    shut: { ...userAtlas.shut },
    onlyLand: userOnlyLand,
  });
  function saveUserAtlas() {
    const value = { moved: userAtlas.moved, colours: userAtlas.colours, shut: userAtlas.shut };
    fetch('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'atlas', value }),
      keepalive: true,
    }).catch(() => {});
  }
  // ---------- what there is ----------
  const deg = new Float32Array(N), tied = nodes.map(() => []);
  // A tie nobody made (a note says another's name) counts for less than a link: in how large a note is, and in how it pulls.
  edges.forEach((e, k) => { if (e.source === e.target) return; const w = e.kind === 'mentions' ? 0.35 : 1; deg[e.source] += w; deg[e.target] += w; tied[e.source].push(k); tied[e.target].push(k); });
  const { lands, landOf } = readLands(nodes, graph.lands || []);
  const size = new Float32Array(N), weight = new Float32Array(N), rank = new Float32Array(N);
  nodes.forEach((n, i) => {
    const d = Math.sqrt(deg[i]);
    size[i] = n.type === 'work' ? Math.min(15, 9 + d * 0.5) : KIND[n.type] === 2 ? 7.5 : n.type === 'passage' ? 2.6 : Math.min(12, 2.35 + 0.72 * d);
    weight[i] = n.type === 'work' ? 2.2 : Math.min(3.4, d * 0.42);
    rank[i] = (n.type === 'work' ? 9 : KIND[n.type] === 2 ? 5 : 0) + d;
  });
  const first = layLands(nodes, lands, landOf, weight);
  const stays = asItWas(kept, first); // how much of it lay somewhere before, 0 to 1
  // Apply hand-moved land positions from state.json (`atlas.moved`) so manual placements persist even without cache.
  lands.forEach(l => {
    const mv = userAtlas.moved[l.id];
    if (!Array.isArray(mv) || mv.length < 2 || !Number.isFinite(mv[0]) || !Number.isFinite(mv[1])) return;
    const dx = mv[0] - l.x, dy = mv[1] - l.y;
    const shift = k => {
      const x = lands[k];
      x.x += dx; x.y += dy;
      for (const i of x.own) { first[2 * i] += dx; first[2 * i + 1] += dy; }
      for (const c of x.kids) shift(c);
    };
    const idx = lands.indexOf(l);
    if (idx >= 0) shift(idx);
    const p = l.parent < 0 ? null : lands[l.parent];
    l.hx = l.x - (p ? p.x : 0);
    l.hy = l.y - (p ? p.y : 0);
    l.pinned = true;
  });
  for (const l of lands) (l.there = 1), (l.lit = false);
  /** Puts everything back where it lay the last time. What is new begins in the middle of its land. */
  function asItWas(kept, place) {
    const before = kept?.nodes || {}, was = nodes.map(n => before[n.id] || null), share = was.filter(Boolean).length / Math.max(1, N);
    if (share < 0.5) return 0;
    lands.forEach((l, k) => {
      const p = l.parent < 0 ? null : lands[l.parent], [x, y] = kept.lands?.[l.id] || [l.hx + (p ? p.x : 0), l.hy + (p ? p.y : 0)], known = l.own.filter(i => was[i]);
      const mx = known.reduce((s, i) => s + was[i][0], 0) / (known.length || 1), my = known.reduce((s, i) => s + was[i][1], 0) / (known.length || 1);
      l.x = x; l.y = y; l.hx = x - (p ? p.x : 0); l.hy = y - (p ? p.y : 0);
      if (known.length) (l.ox = mx - x), (l.oy = my - y);
      l.own.forEach((i, nth) => {
        const [a, b] = was[i] || [x + l.ox + Math.cos(nth * 2.4) * (6 + nth % 9), y + l.oy + Math.sin(nth * 2.4) * (6 + nth % 9)];
        place[2 * i] = a; place[2 * i + 1] = b;
      });
    });
    return share;
  }
  const topOf = k => { while (k >= 0 && lands[k].parent >= 0) k = lands[k].parent; return k; };
  const tops = lands.map((l, k) => k).filter(k => lands[k].parent < 0).sort((a, b) => lands[b].all - lands[a].all);
  const membersOf = k => { const all = [], go = x => { for (const i of lands[x].own) all.push(i); lands[x].kids.forEach(go); }; go(k); return all; };

  let hover = -1, hoverLand = -1, chosen = -1, chosenLink = -1, litSet = null, dimNow = 0, dimGoal = 0, drag = null, app = null, arranged = null;
  let shutEasing = false, onlyEasing = false, colourT = 1;

  // ---------- the scheduler, the view ----------
  const cam = { x: 0, y: 0, k: 0.5 }, to = { x: 0, y: 0, k: 0.5 };
  let slow = 0, // 1: the view goes along with the lands, not with you
    anchor = null, // the place in the world that stays under the pointer while you go nearer
    W = innerWidth, H = innerHeight, dpr = 1, grain = 1, grown = null, travels = false, titlesMove = true, born = still.matches ? -1e9 : 0, clock = 0;
  const sched = createRest({
    busy: () => travels || titlesMove || moving || drag != null || dimNow !== dimGoal || shutEasing || onlyEasing || colourT < 1 || clock - born < 3 || (hover >= 0 && !still.matches && dimNow > 0),
    hasDecor: () => false,
    onResize: () => resize(),
    onShow: () => { worker.postMessage({ op: 'sleep', on: false }); },
    onHide: () => { worker.postMessage({ op: 'sleep', on: true }); keepPlaces(true); },
    travels: () => travels && !drag,
    onGrain: k => { grain = k; resize(true); },
  });
  const came = createCame(graph, sched);
  const names = createNames(document.getElementById('names'), { nodes, lands, size, rank, edges, landOf });
  function resize(onlyGrain = false) {
    W = Math.max(1, innerWidth); H = Math.max(1, innerHeight);
    dpr = draw.software ? 1 : Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr * grain); canvas.height = Math.round(H * dpr * grain);
    if (!onlyGrain) names.size(W, H, dpr); // what is written stays sharp, however fast you go
    sched.nudge();
  }
  const near = () => 0.98 * cam.k ** 0.62;
  const limit = () => clamp(whole_()[2] * 0.6, 0.02, 1);
  /** The view that holds these points: x, y and zoom. */
  function around(points, free, most = 3.2, air = 1.12) {
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const [x, y, d = 0] of points) { l = Math.min(l, x - d); r = Math.max(r, x + d); t = Math.min(t, y - d); b = Math.max(b, y + d); }
    if (l > r) return [0, 0, 0.5];
    const k = clamp(Math.min(free.w / ((r - l) * air + 1), free.h / ((b - t) * air + 1)), 0.02, most);
    return [(l + r) / 2 + (W / 2 - free.x - free.w / 2) / k, (t + b) / 2 + (H / 2 - free.y - free.h / 2) / k, k];
  }
  /** The part of the window that nothing of the app covers now. Its card is there only while something is chosen. */
  const room = () => { const f = app?.free() || { x: 0, y: 0, w: W, h: H - 64 }; return chosen < 0 && chosenLink < 0 ? { ...f, w: W - f.x } : f; };
  /** Where a land lies now, with its name as it is at this zoom: [left, top, right, bottom]. */
  function boxOf(k, zoom, laid = names.lay(at, zoom, N)) {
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
    for (let turn = 0, zoom = 0.6; turn < 3; turn++, zoom = v[2]) { const laid = names.lay(at, zoom, N); v = holding(list.map(k => boxOf(k, zoom, laid)), free, most, air); }
    return v;
  }
  const holding = (boxes, free, most, air) => around(boxes.flatMap(([l, t, r, b]) => [[l, t], [r, b]]), free, most, air);
  const whole_ = () => { const f = room(); return holdingLands(tops, { x: f.x + 28, y: f.y + 26, w: f.w - 56, h: f.h - 52 }, 3.2, 1); };
  let follows = true; // the view holds everything until you go somewhere yourself
  const goTo = ([x, y, k]) => { anchor = null; to.x = x; to.y = y; to.k = clamp(k, 0.015, NEAREST); travels = true; sched.wake(); };
  const jump = v => { goTo(v); Object.assign(cam, to); travels = false; };

  // ---------- where everything is ----------
  const rows = Math.max(1, Math.ceil((N + lands.length) / WIDE));
  let at = new Float32Array(rows * WIDE * 2), goal = null, moving = true;
  at.set(first);
  lands.forEach((l, k) => { at[2 * (N + k)] = l.x; at[2 * (N + k) + 1] = l.y; });
  // Reusable draw buffer & precomputed shut-land tables so 60 fps holds even with thousands of shut notes.
  const drawAt = new Float32Array(at.length);
  drawAt.set(at);
  let drawAtDirty = true, anyShut = false;
  const shutNodeLand = new Int32Array(N).fill(-1);
  const shutNodeHasOut = new Uint8Array(N);
  const shutLandAnc = new Int32Array(lands.length).fill(-1);
  const shutProg = new Float32Array(lands.length);
  const shutGoal = new Float32Array(lands.length);
  let shutActiveNodes = [];
  function syncShutCache(instant = still.matches) {
    const shutSet = arranged?.shutSet();
    const hasUserShut = Object.keys(userAtlas.shut).length > 0;
    const hasAny = hasUserShut || Boolean(shutSet && shutSet.size > 0);
    let changed = false;
    for (let k = 0; k < lands.length; k++) {
      let anc = -1;
      if (hasAny) {
        for (let a = k; a >= 0; a = lands[a].parent) {
          if ((hasUserShut && userAtlas.shut[lands[a].id]) || (shutSet && shutSet.has(a))) anc = a;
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
    if (changed) sched.wake();
  }
  const links = [];
  edges.forEach(e => {
    const { source: a, target: b } = e;
    if (a === b) return;
    const same = landOf[a] === landOf[b], home = same || topOf(landOf[a]) === topOf(landOf[b]);
    // What a note only says does not move it out of its land: that would be the end of the lands.
    if (e.kind === 'mentions' && !same) return;
    const pull = (e.kind === 'mentions' ? 0.3 : 1) / Math.max(1, Math.min(deg[a], deg[b]));
    links.push(a, b, same ? 0.34 * pull : home ? 0.045 * pull : 0.012 * pull, (same ? 26 : home ? 60 : 110) + size[a] + size[b]);
  });
  const worker = new Worker(new URL('./sim.js', import.meta.url));
  onGone(() => { keepPlaces(true); worker.terminate(); });
  const landsFor = () => lands.map(l => { const [nw, nh] = names.ofLand(l); return { x: l.x, y: l.y, hx: l.hx, hy: l.hy, ox: l.ox, oy: l.oy, r: l.r, ownR: l.ownR, parent: l.parent, gap: l.parent < 0 ? 60 : 12, ny: l.ny, nw: nw / 2 + 4, nh: nh / 2 + 3 }; });
  const start = alpha => worker.postMessage({ op: 'start', places: at.slice(0, 2 * N), size: size, weight, land: landOf, lands: landsFor(), links: Float32Array.from(links), alpha });
  worker.onmessage = ({ data }) => {
    if (data.op === 'still') { moving = false; if (follows && chosen < 0) goTo(whole_()), (slow = 1); keepPlaces(); sched.nudge(); return; }
    moving = true;
    if (goal) worker.postMessage({ op: 'back', places: goal }, [goal.buffer]);
    goal = data.places;
    if (tidy.length && data.alpha < tidy[0]) { tidy.shift(); together(goal); }
    if (follows && !drag && chosen < 0 && !still.matches) slow = 1;
    sched.nudge();
  };
  /** Once the notes have found each other their lands are smaller than at first, and not round: the lands move together, so that
      there is no more water between them than they need. Only the first time: after that everything stays where it is. */
  const tidy = stays ? [] : [0.42, 0.16];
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
        for (const o of each) if (o.k >= 0) moved[o.k] = [o.x - o.x0 - dx, o.y - o.y0 - dy];
      }
    worker.postMessage({ op: 'homes', homes: lands.map((l, k) => (l.parent < 0 ? [home[k][0] + moved[k][0], home[k][1] + moved[k][1]] : [home[k][0] - home[l.parent][0] + moved[k][0], home[k][1] - home[l.parent][1] + moved[k][1]])) });
  }
  const middle = discs => { let x = 0, y = 0, w = 0; for (const [a, b, r] of discs) (x += a * r * r), (y += b * r * r), (w += r * r); return [x / w, y / w]; };
  let keptAt = stays ? at.slice(0, 2 * N) : null, keeping = 0;
  /** What lies where is kept once it is still, so that you find everything again where it was. */
  function keepPlaces(now = false) {
    clearTimeout(keeping);
    if (moving || drag || !N) return;
    let far = keptAt ? 0 : 9;
    if (keptAt) for (let i = 0; i < 2 * N && far < 1; i++) far = Math.max(far, Math.abs(at[i] - keptAt[i]));
    if (far < 1) return;
    const keep = () => {
      const from = goal || at, r = v => Math.round(v * 10) / 10;
      keptAt = from.slice(0, 2 * N);
      const body = JSON.stringify({ nodes: Object.fromEntries(nodes.map((n, i) => [n.id, [r(from[2 * i]), r(from[2 * i + 1])]])), lands: Object.fromEntries(lands.map((l, k) => [l.id, [r(from[2 * (N + k)]), r(from[2 * (N + k) + 1]), !!l.pinned]])) });
      fetch(PLACES, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body }).catch(() => {}); // a place that is not kept is no loss
    };
    now ? keep() : (keeping = setTimeout(keep, 900));
  }

  // ---------- what it looks like ----------
  let look = null, tint = [], baseHues = [], colourEase = null, colourStepAt = 0;
  function userHueOfLand(k) {
    for (let a = k; a >= 0; a = lands[a].parent) {
      const v = userAtlas.colours[lands[a].id];
      if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < look.hues.length) return look.hues[v];
    }
    return null;
  }
  function buildDressBuffers(of) {
    const how = new Float32Array(N * 4), col = new Float32Array(N * 3), top = new Float32Array(N * 3);
    const colour = i => arranged?.colorOfNode(i) || (landOf[i] < 0 ? look.soft : of[landOf[i]]);
    const topCol = i => (landOf[i] < 0 ? look.soft : arranged?.colorOfLand(landOf[i]) || userHueOfLand(landOf[i]) || of[topOf(landOf[i])]);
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
      const a = e.source, b = e.target, far = topOf(landOf[a]) !== topOf(landOf[b]), guessed = e.kind === 'mentions' || e.kind === 'echoes' || e.kind === 'inferred' || e.kind === 'bridges';
      // a way from one land to another goes by the strait between the two, together with all the others
      ends.set(far ? [a, b, N + topOf(landOf[a]), N + topOf(landOf[b])] : [a, b, -1, -1], 4 * k);
      // all ways between two lands bend to the same side
      way.set([far ? 0.10 * (topOf(landOf[a]) < topOf(landOf[b]) ? 1 : -1) : 0.035 * (k % 2 ? 1 : -1), far ? 1.25 : 0.95, guessed ? 2 : far ? 1 : 0, (1 / Math.sqrt(1 + Math.max(deg[a], deg[b]) / 45)) * Math.min(1, ((far ? 40 : 320) / many.get(pairOf(e))) ** 0.45)], 4 * k);
      from.set(mix(colour(a), look.ink, 0.2), 3 * k); into.set(mix(colour(b), look.ink, 0.2), 3 * k);
    });
    return { how, col, top, ends, way, from, into };
  }
  let dressState = null; // { how, col, top, ends, way, from, into, landRgb }
  function dress(easeColour = false) {
    look = readDress();
    document.documentElement.style.background = hex(look.ground);
    for (const [name, value] of Object.entries({ '--ground': hex(look.ground), '--ink': hex(look.ink), '--soft': hex(look.soft), '--accent': hex(look.accent), '--label': look.faces.label })) document.documentElement.style.setProperty(name, value);
    const of = lands.map(() => null);
    let r = 0;
    tops.forEach(k => (of[k] = lands[k].name ? look.hues[r++ % look.hues.length] : look.soft));
    lands.forEach((l, k) => {
      if (l.parent < 0) return;
      const nth = lands[l.parent].kids.indexOf(k), swing = ((nth * 0.618034) % 1) - 0.5, hue = look.hues[(tops.indexOf(topOf(k)) + 1 + (nth % 3)) % look.hues.length];
      const c = mix(of[l.parent], hue, l.depth === 1 ? 0.10 + 0.10 * (nth % 3) : 0.05);
      of[k] = mix(c, swing > 0 ? look.ink : look.ground, Math.abs(swing) * 0.22);
    });
    baseHues = of.slice();
    for (let k = 0; k < lands.length; k++) {
      const u = userHueOfLand(k);
      if (u) of[k] = u;
    }
    if (arranged) {
      for (let k = 0; k < lands.length; k++) {
        const ov = arranged.colorOfLand(k);
        if (ov) of[k] = ov;
      }
    }
    const landRgb = of.map(c => mix(c, look.ink, 0.22));
    const next = buildDressBuffers(of);
    const nextState = { ...next, landRgb };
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
    draw.dress(look);
    names.dress(look);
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
  for (const face of Object.values(look.faces)) document.fonts?.load(`20px ${face}`).catch(() => {});
  try {
    const page = window.parent !== window && window.parent.document.documentElement;
    if (page) {
      const watch = new MutationObserver(() => { const before = look.key; const now = readDress(); if (now.key !== before || hex(now.ground) !== hex(look.ground)) dress(); });
      watch.observe(page, { attributes: true, attributeFilter: ['data-theme', 'data-light', 'class', 'style'] });
      onGone(() => watch.disconnect());
    }
  } catch { /* it stands alone */ }

  // ---------- what stands out ----------
  const lit = new Float32Array(N), litGoal = new Float32Array(N).fill(1), seen = new Float32Array(N).fill(1), onlyVis = new Float32Array(N).fill(1), marks = new Uint8Array(rows * WIDE * 4);
  const focus = () => (hover >= 0 ? hover : chosenLink >= 0 ? -1 : chosen);
  let waysLit = edges.length; // how many ways stand out at once: the more, the quieter is each
  function outstanding() {
    const f = focus();
    for (const l of lands) l.lit = false;
    litGoal.fill(0);
    if (f >= 0) {
      litGoal[f] = 1;
      for (const k of tied[f]) (litGoal[edges[k].source] = 1), (litGoal[edges[k].target] = 1);
      // What is tied to nothing is seen among what lies beside it.
      if (!tied[f].length && landOf[f] >= 0) for (const i of lands[landOf[f]].own) litGoal[i] = 1;
      dimGoal = tied[f].length ? 1 : 0.6;
    } else if (chosenLink >= 0) (litGoal[edges[chosenLink].source] = litGoal[edges[chosenLink].target] = 1), (dimGoal = 1);
    else if (hoverLand >= 0 && lands.length > 1) { for (const i of membersOf(hoverLand)) litGoal[i] = 1; for (let k = 0; k < lands.length; k++) for (let a = k; a >= 0; a = lands[a].parent) if (a === hoverLand) lands[k].lit = true; dimGoal = 0.72; }
    else if (litSet) { for (const i of litSet) litGoal[i] = 1; dimGoal = 1; }
    else if (arranged?.litSet()) { for (const i of arranged.litSet()) litGoal[i] = 1; dimGoal = 1; }
    else (dimGoal = 0), litGoal.fill(1);
    waysLit = f >= 0 && tied[f].length ? tied[f].length : edges.reduce((sum, e) => sum + (litGoal[e.source] && litGoal[e.target] ? 1 : 0), 0);
    sched.wake();
  }

  // ---------- the hand ----------
  let pointer = [-1, -1];
  const X = i => (at[2 * i] - cam.x) * cam.k + W / 2, Y = i => (at[2 * i + 1] - cam.y) * cam.k + H / 2;
  const inWorld = (x, y) => [(x - W / 2) / cam.k + cam.x, (y - H / 2) / cam.k + cam.y];
  // Combined shut-land helpers (manual `state.json` `atlas.shut` + agent `arranged.shutSet()`).
  const isLandDirectlyShut = k => Boolean((k >= 0 && lands[k] && userAtlas.shut[lands[k].id]) || arranged?.shutSet().has(k));
  const shutAncestorOfLand = k => {
    let found = -1;
    for (let a = k; a >= 0; a = lands[a].parent) if (isLandDirectlyShut(a)) found = a;
    return found;
  };
  const shutLandOfNode = i => shutAncestorOfLand(landOf[i]);
  const activeOnlySet = () => {
    if (arranged?.onlySet()) return arranged.onlySet();
    if (userOnlyLand >= 0 && userOnlyLand < lands.length) return new Set(membersOf(userOnlyLand));
    return null;
  };

  function pushUserStep(landPos = null) {
    const snap = cloneUser();
    if (landPos) snap.landPos = landPos;
    userHistory.push(snap);
    undoOrder.push('user');
  }

  function applyUserMovedToSim(landPos = null) {
    const homes = lands.map((l, k) => {
      if (landPos && landPos[k]) {
        return l.parent < 0 ? [landPos[k][0], landPos[k][1]] : [landPos[k][0] - landPos[l.parent][0], landPos[k][1] - landPos[l.parent][1]];
      }
      const mv = userAtlas.moved[l.id];
      if (Array.isArray(mv) && mv.length >= 2 && Number.isFinite(mv[0]) && Number.isFinite(mv[1])) {
        l.pinned = true;
        return l.parent < 0 ? [mv[0], mv[1]] : [mv[0] - at[2 * (N + l.parent)], mv[1] - at[2 * (N + l.parent) + 1]];
      }
      return [l.hx, l.hy];
    });
    moving = true;
    worker.postMessage({ op: 'homes', homes });
  }

  const landMenu = createLandMenu({
    getLook: () => look,
    getDefaultHue: k => baseHues[k],
    onOnly: k => {
      pushUserStep();
      userOnlyLand = userOnlyLand === k ? -1 : k;
      if (userOnlyLand >= 0) goLand(userOnlyLand);
      else { follows = true; goTo(whole_()); }
      outstanding();
      sched.wake();
    },
    onColour: (k, hueIdx) => {
      const id = lands[k]?.id;
      if (!id) return;
      pushUserStep();
      if (hueIdx == null) delete userAtlas.colours[id];
      else userAtlas.colours[id] = hueIdx;
      dress(true);
      saveUserAtlas();
    },
    onToggleShut: k => {
      const id = lands[k]?.id;
      if (!id) return;
      pushUserStep();
      if (userAtlas.shut[id]) delete userAtlas.shut[id];
      else userAtlas.shut[id] = true;
      syncShutCache(still.matches);
      outstanding();
      sched.wake();
      saveUserAtlas();
    },
  });

  function openLandMenuAt(k, x, y, returnFocus = canvas) {
    if (k < 0 || k >= lands.length) return;
    const id = lands[k].id;
    const rawHue = userAtlas.colours[id];
    landMenu.open({
      landIdx: k,
      x,
      y,
      isOnly: userOnlyLand === k,
      isShut: isLandDirectlyShut(k),
      chosenHue: typeof rawHue === 'number' ? rawHue : null,
      returnFocus,
    });
  }

  function noteAt(x, y) {
    let best = -1, least = Infinity;
    const n = near();
    for (let i = 0; i < N; i++) {
      if (seen[i] < 0.5 || (shutNodeLand[i] >= 0 && shutGoal[shutNodeLand[i]] > 0)) continue;
      const d = Math.hypot(X(i) - x, Y(i) - y) - size[i] * n;
      if (d < least) (least = d), (best = i);
    }
    return least < 7 ? best : -1;
  }
  const landAt = (x, y) => { for (const [k, l, t, r, b] of names.boxes) if (x > l && x < r && y > t && y < b) return k; return -1; };
  function linkAt(x, y) {
    let best = -1, least = 6;
    edges.forEach((e, k) => {
      const ax = X(e.source), ay = Y(e.source), bx = X(e.target), by = Y(e.target), dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
      if (l2 < 100) return;
      const t = clamp(((x - ax) * dx + (y - ay) * dy) / l2, 0.05, 0.95), d = Math.hypot(ax + dx * t - x, ay + dy * t - y);
      if (d < least) (least = d), (best = k);
    });
    return best;
  }
  function under(x, y) {
    const i = noteAt(x, y), k = i >= 0 ? -1 : landAt(x, y);
    if (i !== hover || k !== hoverLand) { hover = i; hoverLand = k; outstanding(); }
    canvas.style.cursor = drag ? 'grabbing' : i >= 0 || k >= 0 ? 'pointer' : 'default';
  }
  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault(); // nothing is ever marked while you pull
    canvas.focus?.({ preventScroll: true });
    canvas.setPointerCapture(e.pointerId);
    const i = noteAt(e.clientX, e.clientY), k = i >= 0 ? -1 : landAt(e.clientX, e.clientY);
    const landStart = k >= 0 ? lands.map((_, idx) => [at[2 * (N + idx)], at[2 * (N + idx) + 1]]) : null;
    drag = { i, k, x: e.clientX, y: e.clientY, cx: to.x, cy: to.y, went: false, off: k >= 0 ? inWorld(e.clientX, e.clientY).map((v, a) => v - at[2 * (N + k) + a]) : null, landStart, landAt: null, v: [0, 0], last: performance.now() };
  });
  canvas.addEventListener('pointermove', e => {
    pointer = [e.clientX, e.clientY];
    if (!drag) return under(e.clientX, e.clientY);
    if (!drag.went && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;
    drag.went = true;
    mine();
    canvas.style.cursor = 'grabbing';
    const [wx, wy] = inWorld(e.clientX, e.clientY);
    if (drag.i >= 0) worker.postMessage({ op: 'hold', i: drag.i, x: wx, y: wy });
    else if (drag.k >= 0) {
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
    if (d.went) {
      if (d.i >= 0) worker.postMessage({ op: 'drop', i: d.i });
      else if (d.k >= 0) {
        worker.postMessage({ op: 'landDrop', k: d.k });
        const l = lands[d.k];
        if (l) {
          pushUserStep(d.landStart);
          const r = v => Math.round(v * 10) / 10;
          const [x, y] = d.landAt || [at[2 * (N + d.k)], at[2 * (N + d.k) + 1]];
          l.pinned = true;
          userAtlas.moved[l.id] = [r(x), r(y)];
          saveUserAtlas();
        }
      }
      else if (performance.now() - d.last < 60 && !still.matches) { const [nx, ny] = keepIn(to.x + d.v[0] * 170, to.y + d.v[1] * 170); to.x = nx; to.y = ny; travels = true; } // it goes on a little
    } else if (e.type === 'pointerup') {
      if (d.k >= 0) {
        if (isLandDirectlyShut(d.k)) openLandMenuAt(d.k, e.clientX, e.clientY, canvas);
        else goLand(d.k);
      }
      else app ? (d.i >= 0 && d.i === chosen ? app.opened(d.i, e.clientX, e.clientY) : app.choose(d.i, e.clientX, e.clientY)) : null;
    }
    under(e.clientX, e.clientY);
    sched.wake();
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('pointerleave', () => { if (!drag && (hover >= 0 || hoverLand >= 0)) { hover = hoverLand = -1; outstanding(); } });
  canvas.addEventListener('contextmenu', e => {
    e.preventDefault();
    const i = noteAt(e.clientX, e.clientY);
    if (i >= 0) { landMenu.close(); return void app?.inspect(i, e.clientX, e.clientY); }
    const k = landAt(e.clientX, e.clientY);
    if (k >= 0) return void openLandMenuAt(k, e.clientX, e.clientY, canvas);
    landMenu.close();
    app?.inspect(-1, e.clientX, e.clientY);
  });
  canvas.addEventListener('dblclick', e => {
    const i = noteAt(e.clientX, e.clientY);
    if (i >= 0) return app?.opened(i, e.clientX, e.clientY);
    const k = landAt(e.clientX, e.clientY);
    if (k >= 0 && isLandDirectlyShut(k)) {
      pushUserStep();
      delete userAtlas.shut[lands[k].id];
      landMenu.close();
      syncShutCache(still.matches);
      outstanding();
      sched.wake();
      saveUserAtlas();
      return;
    }
    if (k < 0) zoomAt(1.9, e.clientX, e.clientY);
  });
  function keepIn(x, y) {
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (let i = 0; i < N; i++) {
      const px = at[2 * i], py = at[2 * i + 1];
      if (px < l) l = px; if (px > r) r = px; if (py < t) t = py; if (py > b) b = py;
    }
    if (l > r) return [clamp(x, -200, 200), clamp(y, -200, 200)];
    const padX = Math.max(240, (r - l) * 0.25), padY = Math.max(200, (b - t) * 0.25);
    return [clamp(x, l - padX, r + padX), clamp(y, t - padY, b + padY)];
  }
  const wheelKind = makeWheelKind();
  const pinchBy = e => {
    const dy = e.deltaY * ([1, 32, H][e.deltaMode] || 1);
    if (!dy) return;
    zoomAt(Math.exp(clamp(-dy * 0.009, -0.35, 0.35)), e.clientX, e.clientY, true);
    app?.went();
  };
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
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
  const mine = () => { follows = false; slow = 0; };
  function zoomAt(times, x, y, direct = false) {
    mine();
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
  let enteredLand = -1, enteredZoom = 0;
  function goLand(k) {
    const f = room();
    mine();
    app?.went();
    const v = holdingLands([k], { x: f.x + 24, y: f.y + 24, w: f.w - 48, h: f.h - 48 }, 6, 1.04);
    enteredLand = k;
    enteredZoom = v[2];
    goTo(v);
  }

  // ---------- the way back ----------
  const wayBack = document.getElementById('way');
  let wayNow = -2, wayBox = null; // where it stands: nothing else is written there
  /** The land you are in: the smallest that holds the middle of what you see, and most of it. */
  function crumbs() {
    if (travels && !slow && clock % 0.12 > 0.03) return;
    const f = room(), mx = f.x + f.w / 2, my = f.y + f.h / 2;
    let k = -1;
    if (follows) enteredLand = -1;
    if (!follows) {
      for (let i = 0; i < lands.length; i++) {
        const l = lands[i], half = l.inner * cam.k;
        if (l.name && l.parent === (k < 0 ? -1 : k) && half > Math.min(f.w, f.h) * 0.36 && Math.hypot(X(N + i) - mx, Y(N + i) - my) < half) (k = i), (i = -1);
        if (i < 0) i = k;
      }
      if (k < 0 && enteredLand >= 0 && lands[enteredLand]?.name) {
        const reach = Math.max(lands[enteredLand].inner * cam.k * 1.4, 200);
        if ((travels || cam.k >= enteredZoom * 0.7) && Math.hypot(X(N + enteredLand) - mx, Y(N + enteredLand) - my) < reach) {
          k = enteredLand;
        } else if (!travels) {
          enteredLand = -1;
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
          if (userOnlyLand >= 0) { pushUserStep(); userOnlyLand = -1; outstanding(); }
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
  const placeWay = () => { const f = app?.free(); if (f) (wayBack.style.left = f.x + 28 + 'px'), (wayBack.style.top = f.y + 26 + 'px'); };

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
    } else if (e.key === 'Escape' && userOnlyLand >= 0 && chosen < 0 && chosenLink < 0) {
      e.preventDefault();
      e.stopPropagation();
      pushUserStep();
      userOnlyLand = -1;
      follows = true;
      goTo(whole_());
      outstanding();
      sched.wake();
    } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && undoOrder.length) {
      e.preventDefault();
      e.stopPropagation();
      unifiedStepBack();
    }
  }, true);

  // ---------- a picture ----------
  sched.loop((now, dt) => {
    clock += dt;
    if (!born) born = clock;
    if (goal) {
      const M = N + lands.length, calm = still.matches ? 1 : 1 - Math.exp(-dt / 0.03);
      let far = 0;
      for (let i = 0; i < 2 * M; i++) { const d = goal[i] - at[i]; at[i] += d * calm; if (Math.abs(d) > far) far = Math.abs(d); }
      drawAtDirty = true;
      if (far < 0.02 && !moving) { at.set(goal); goal = null; } else if (!moving) sched.nudge();
    }
    stepColourEase(dt);
    if (slow && follows && moving && !drag && chosen < 0) goTo(whole_());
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
    const activeAt = anyShut ? drawAt : at;
    if (anyShut && (drawAtDirty || moving || shutEasing)) {
      drawAt.set(at);
      for (let p = 0; p < shutActiveNodes.length; p++) {
        const i = shutActiveNodes[p], sk = shutNodeLand[i], pr = shutProg[sk];
        if (pr <= 0) continue;
        const u = pr * pr * (3 - 2 * pr);
        const cx = at[2 * (N + sk)], cy = at[2 * (N + sk) + 1];
        drawAt[2 * i] = at[2 * i] + (cx - at[2 * i]) * u;
        drawAt[2 * i + 1] = at[2 * i + 1] + (cy - at[2 * i + 1]) * u;
      }
      drawAtDirty = false;
    }
    const onlyRate = still.matches ? 1 : 1 - Math.exp(-dt / 0.14);
    onlyEasing = false;
    for (let i = 0; i < N; i++) {
      lit[i] += (litGoal[i] - lit[i]) * e;
      const og = !onlySet || onlySet.has(i) ? 1 : 0;
      if (onlyVis[i] !== og) {
        const nv = onlyVis[i] + (og - onlyVis[i]) * onlyRate;
        onlyVis[i] = Math.abs(nv - og) < 0.01 ? og : nv;
        if (onlyVis[i] !== og) onlyEasing = true;
      }
      let s = (back ? came.there(i) : 1) * onlyVis[i];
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
      if (age < 3 && s > 0) { const l = landOf[i], cx = l < 0 ? 0 : at[2 * (N + l)], cy = l < 0 ? 0 : at[2 * (N + l) + 1]; s *= step(0, 0.55, age - 0.12 - Math.min(1.1, Math.hypot(at[2 * i] - cx, at[2 * i + 1] - cy) / 420) - (((i * 37) % 17) / 17) * 0.25); }
      seen[i] = s;
      marks[4 * i] = lit[i] * 255; marks[4 * i + 1] = s * 255; marks[4 * i + 2] = i === chosen || over?.has(i) ? 255 : 0;
    }
    const checkThere = back || Boolean(onlySet) || onlyEasing || age < 3;
    for (let k = 0; k < lands.length; k++) {
      const l = lands[k];
      let baseThere = checkThere ? (l.own.length ? Math.max(...l.own.slice(0, 40).map(i => seen[i])) : Math.max(0, ...l.kids.map(c => lands[c].there))) : 1;
      if (anyShut) {
        let anc = -1;
        for (let a = k; a >= 0; a = lands[a].parent) if (shutGoal[a] > 0 || shutProg[a] > 0) anc = a;
        if (anc >= 0) {
          const pr = shutProg[anc], u = pr * pr * (3 - 2 * pr);
          baseThere *= 1 - u;
        }
      }
      l.there = baseThere;
    }
    if (checkThere) for (let k = lands.length - 1; k >= 0; k--) {
      if (anyShut && shutLandAnc[k] >= 0) continue;
      for (const c of lands[k].kids) lands[k].there = Math.max(lands[k].there, lands[c].there);
    }
    const n = near(), f = focus();
    let frameNotes = arranged ? arranged.notesForFrame(tint, anyShut ? shutProg : null) : [];
    if (onlySet && frameNotes.length) {
      frameNotes = frameNotes.filter(x => x.kind !== 'island' || membersOf(x.land).some(i => onlySet.has(i)));
    }
    const gatheredClose = f < 0 && frameNotes.length ? frameNotes.filter(x => x.kind === 'name' && Array.isArray(x.nodes)).flatMap(x => x.nodes) : [];
    const closeNotes = f >= 0 && tied[f].length <= 14 ? tied[f].map(k => (edges[k].source === f ? edges[k].target : edges[k].source)) : gatheredClose.length <= 14 ? gatheredClose : [];
    draw.frame({ at: activeAt, seen: marks, cam, w: W, h: H, dpr, dim: dimNow, time: clock, focus: f, near: n, any: f >= 0 && !still.matches ? dimNow : 0, many: waysLit * (look.night ? 1 : 2.5), thin: clamp(0.55 + cam.k * 0.5, 0.6, 1.25) });
    titlesMove = names.frame({ at: activeAt, cam, near: n, lit, seen, dim: dimNow, focus: f, hoverLand, dt, tint, n0: N, keep: wayBox ? [wayBox] : [], right: chosen >= 0 || chosenLink >= 0 ? room().x + room().w : W, close: closeNotes, notes: frameNotes });
    crumbs();
    app?.frame?.();
    placeWay();
  });
  jump(whole_());
  start(stays > 0.98 ? 0 : stays ? 0.18 : still.matches ? 0.4 : 0.9);

  // ---------- the app around it ----------
  const view = () => ({ x: to.x, y: to.y, k: to.k });
  /** The card comes: the whole of it moves over, or, when you are near, only what you chose, if the card would cover it. */
  const aside = () => {
    if (follows) return (slow = 0), goTo(whole_());
    if (chosen < 0) return;
    const f = room(), x = (at[2 * chosen] - to.x) * to.k + W / 2, over = x - (f.x + f.w - 90);
    if (over > 0) (anchor = null), goTo([to.x + over / to.k, to.y, to.k]);
  };
  let leaves = null;
  const h = hosted({
    graph, sched,
    choose: i => { chosen = i; hover = -1; outstanding(); aside(); },
    chooseLink: k => { chosenLink = k; hover = -1; outstanding(); aside(); },
    light: set => { litSet = set && set.size ? set : set ? new Set() : null; outstanding(); },
    bring: (list, free) => {
      mine();
      const one = list.length === 1;
      const pts = (one ? [list[0], ...tied[list[0]].slice(0, 60).map(k => (edges[k].source === list[0] ? edges[k].target : edges[k].source))] : list).map(i => [at[2 * i], at[2 * i + 1], 14]);
      let v = around(pts, free, 3.4, 1.25);
      if (one) { const k = Math.max(v[2], Math.min(1.5, Math.max(cam.k, 1.1))); v = [at[2 * list[0]] + (W / 2 - free.x - free.w / 2) / k, at[2 * list[0] + 1] + (H / 2 - free.y - free.h / 2) / k, k]; }
      goTo(v);
    },
    at: i => { const x = X(i), y = Y(i); return x < 0 || y < 0 || x > W || y > H ? null : [x, y]; },
    view,
    giveBack: v => v && (mine(), goTo([v.x, v.y, v.k])),
    restore: v => v && (mine(), jump([v.x, v.y, v.k])),
    move: (dx, dy) => { mine(); anchor = null; to.x += (dx * W) / to.k; to.y += (dy * H) / to.k; travels = true; },
    zoom: times => { const f = room(); zoomAt(times, f.x + f.w / 2, f.y + f.h / 2); },
    zoomAt,
    atMaxZoom: () => to.k >= NEAREST * 0.99,
    whole: () => { follows = true; slow = 0; goTo(whole_()); },
    pickLink: linkAt,
    hovered: () => hover,
    ink: () => null,
  });
  app = {
    free: h.free, went: h.went, frame: h.frame,
    choose: (i, x, y) => h.inspect(i, x, y),
    inspect: h.inspect,
    opened: (i, x, y) => h.opened(i, x, y),
  };
  arranged = createArranged({
    nodes, edges, lands, landOf, tied, membersOf,
    getAt: () => at,
    getLook: () => look,
    getView: view,
    setView: v => {
      if (!v) return;
      mine();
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
      goTo([nx, ny, v[2]]);
    },
    frameNodes: (list, zoom) => {
      if (!list.length) return;
      const f = room();
      mine();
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
    frameWhole: () => { follows = true; slow = 0; goTo(whole_()); },
    holdNode: (i, x, y) => worker.postMessage({ op: 'hold', i, x, y }),
    dropNode: i => worker.postMessage({ op: 'drop', i }),
    onVisualChange: ({ colourChanged, lightChanged }) => {
      syncShutCache(still.matches);
      if (colourChanged) dress(true);
      if (lightChanged) outstanding();
      sched.wake();
    },
  });
  function unifiedStepBack() {
    if (!undoOrder.length) return arranged.stepBack();
    const kind = undoOrder.pop();
    if (kind === 'agent') return arranged.stepBack();
    const prev = userHistory.pop();
    if (!prev) return false;
    const movedChanged = JSON.stringify(prev.moved) !== JSON.stringify(userAtlas.moved);
    const stateChanged = movedChanged ||
      JSON.stringify(prev.colours) !== JSON.stringify(userAtlas.colours) ||
      JSON.stringify(prev.shut) !== JSON.stringify(userAtlas.shut);
    userAtlas = { moved: prev.moved, colours: prev.colours, shut: prev.shut };
    userOnlyLand = prev.onlyLand;
    if (movedChanged || prev.landPos) applyUserMovedToSim(prev.landPos);
    syncShutCache(still.matches);
    dress(true);
    outstanding();
    if (userOnlyLand < 0) { follows = true; goTo(whole_()); }
    if (stateChanged) saveUserAtlas();
    sched.wake();
    return true;
  }
  syncShutCache(true);

  const runDirect = async list => {
    const res = await arranged.direct(list);
    if (res.applied > 0) undoOrder.push('agent');
    return res;
  };

  Object.assign((window.graph ??= {}), came.door, {
    wear: async () => {},
    direct: runDirect,
    log: () => arranged.log(),
    stepBack: unifiedStepBack,
    revert: () => { undoOrder.length = 0; userHistory.length = 0; return arranged.revert(); },
    untouched: () => arranged.untouched(),
    atlas: {
      nodes, edges, lands, landOf, lit, litGoal, cam, to, names, size, arranged, landMenu,
      openLandMenu: (k, x, y) => openLandMenuAt(k, x, y, canvas),
      userAtlas: () => cloneUser(),
      get at() { return at; }, get moving() { return moving || goal != null; }, get travels() { return travels; }, X, Y, noteAt, landAt,
    },
  });
  addEventListener('message', async ev => {
    const m = ev.data;
    if (ev.source !== window.parent || !m) return;
    if (m.type === 'graph.direct') {
      const res = await runDirect(m.list || []);
      window.parent.postMessage({ type: 'graph.directed', ok: res.ok, applied: res.applied, refused: res.refused }, location.origin);
    }
    if (m.type === 'graph.control' && ['legend', 'revert', 'untouched', 'stepBack', 'late'].includes(m.op)) {
      let ok = true;
      if (m.op === 'late') dress();
      else if (m.op === 'stepBack') ok = unifiedStepBack();
      else if (m.op === 'revert') arranged.revert();
      else if (m.op === 'untouched') arranged.untouched();
      window.parent.postMessage({ type: 'graph.controlled', op: m.op, ok }, location.origin);
    }
  });
}

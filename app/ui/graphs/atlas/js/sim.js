/* The movement of the Atlas, away from the page so that nothing you do ever waits for it. Notes push each other apart, links pull,
   and every land holds its own. Lands are bodies too: drag one and what lies on it comes along, and the others make room.
   In:  { op: 'start', … }  { op: 'hold', i, x, y }  { op: 'drop', i }  { op: 'land', k, x, y }  { op: 'landDrop', k }  { op: 'heat', to }
        { op: 'shut', k, on }  { op: 'back', buffer }  { op: 'sleep', on }
   Out: { op: 'moved', places: Float32Array [x, y, … notes, then x, y, … lands], alpha } */
const REACH = 96, // further away than this two notes do not feel each other
  CELL = REACH,
  SLOWS = 0.62, // what is left of a speed after one step
  COOLS = 0.021,
  STILL = 0.004;
let n = 0,
  X, Y, VX, VY, R, Q, HELD, // of a note: place, speed, size, how much it pushes, whether you hold it
  LAND, // the smallest land it lies in
  lands = [],
  links = [],
  alpha = 0,
  goal = 0,
  timer = 0,
  asleep = false,
  spare = [];

function start(m) {
  n = m.places.length / 2;
  X = new Float32Array(n); Y = new Float32Array(n); VX = new Float32Array(n); VY = new Float32Array(n);
  HELD = new Uint8Array(n);
  R = m.size; Q = new Float32Array(n); LAND = m.land;
  for (let i = 0; i < n; i++) (X[i] = m.places[2 * i]), (Y[i] = m.places[2 * i + 1]), (Q[i] = 1 + Math.min(6, m.weight[i] * 1.5));
  lands = m.lands.map(l => ({ ...l, vx: 0, vy: 0, held: false, kids: [], notes: [] }));
  lands.forEach((l, k) => l.parent >= 0 && lands[l.parent].kids.push(k));
  for (let i = 0; i < n; i++) if (LAND[i] >= 0) lands[LAND[i]].notes.push(i);
  links = m.links; // [a, b, pull, length, …]
  alpha = m.alpha;
  run();
}

// ---------- one step ----------
let head, next, cx0 = 0, cy0 = 0, cw = 0, ch = 0;
function apart() {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    if (X[i] < x0) x0 = X[i]; if (X[i] > x1) x1 = X[i];
    if (Y[i] < y0) y0 = Y[i]; if (Y[i] > y1) y1 = Y[i];
  }
  // very wide open (somebody has pulled a land far away) the cells grow rather than become millions
  const cell = Math.max(CELL, Math.sqrt(((x1 - x0) * (y1 - y0)) / 200000) || CELL);
  cx0 = x0; cy0 = y0; cw = Math.floor((x1 - x0) / cell) + 1; ch = Math.floor((y1 - y0) / cell) + 1;
  if (!head || head.length < cw * ch) head = new Int32Array(Math.ceil(cw * ch * 1.3));
  head.fill(-1, 0, cw * ch);
  if (!next || next.length < n) next = new Int32Array(n);
  const cellOf = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const c = Math.floor((X[i] - x0) / cell) + cw * Math.floor((Y[i] - y0) / cell);
    cellOf[i] = c; next[i] = head[c]; head[c] = i;
  }
  const reach2 = REACH * REACH, push = 60 * alpha;
  const pair = (i, j) => {
    let dx = X[j] - X[i], dy = Y[j] - Y[i], d2 = dx * dx + dy * dy;
    if (d2 >= reach2) return;
    if (d2 < 0.01) { dx = ((i * 7) % 5) * 0.1 - 0.2 || 0.1; dy = ((j * 3) % 5) * 0.1 - 0.2 || 0.1; d2 = dx * dx + dy * dy; }
    const d = Math.sqrt(d2), fade = 1 - d2 / reach2;
    let f = (push * Q[i] * Q[j] * fade * fade) / (d2 + 60);
    const least = R[i] + R[j] + 7;
    if (d < least) f += ((least - d) / d) * 0.32; // never one on the other, however cool it is
    const wi = Q[j] / (Q[i] + Q[j]), fx = dx * f, fy = dy * f;
    VX[i] -= fx * wi; VY[i] -= fy * wi; VX[j] += fx * (1 - wi); VY[j] += fy * (1 - wi);
  };
  for (let i = 0; i < n; i++) {
    for (let j = next[i]; j >= 0; j = next[j]) pair(i, j);
    const c = cellOf[i], cx = c % cw, last = cx === cw - 1;
    if (!last) for (let j = head[c + 1]; j >= 0; j = next[j]) pair(i, j);
    if (c + cw < cw * ch) {
      for (let j = head[c + cw]; j >= 0; j = next[j]) pair(i, j);
      if (!last) for (let j = head[c + cw + 1]; j >= 0; j = next[j]) pair(i, j);
      if (cx) for (let j = head[c + cw - 1]; j >= 0; j = next[j]) pair(i, j);
    }
  }
}
function pull() {
  for (let e = 0; e < links.length; e += 4) {
    const a = links[e], b = links[e + 1];
    const dx = X[b] + VX[b] - X[a] - VX[a], dy = Y[b] + VY[b] - Y[a] - VY[a], d = Math.sqrt(dx * dx + dy * dy) || 1;
    if (d <= links[e + 3]) continue; // a link is a thread, not a rod: it pulls and never pushes
    const f = Math.min(9, (d - links[e + 3]) * links[e + 2] * alpha) / d, w = Q[a] / (Q[a] + Q[b]);
    VX[a] += dx * f * (1 - w); VY[a] += dy * f * (1 - w); VX[b] -= dx * f * w; VY[b] -= dy * f * w;
  }
}
const carry = (l, dx, dy) => {
  l.x += dx; l.y += dy;
  for (const i of l.notes) if (!HELD[i]) (X[i] += dx), (Y[i] += dy);
  for (const k of l.kids) if (!lands[k].held) carry(lands[k], dx, dy);
};
function hold() {
  const some = Math.max(alpha, 0.03);
  for (const l of lands) {
    if (!l.notes.length || l.shut) continue;
    const mx = l.x + l.ox, my = l.y + l.oy, r = l.ownR;
    // the place of its name: nothing lies there
    const nw = l.nw, nh = l.nh, ny = l.y + l.ny;
    for (const i of l.notes) {
      if (HELD[i]) continue;
      let dx = mx - X[i], dy = my - Y[i];
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      let f = 0.012 * alpha;
      if (d > r) f += (Math.min(1.6, (d - r) / 40) * 0.16 * Math.min(1, some * 3) * Math.min(60, d - r)) / d;
      VX[i] += dx * f; VY[i] += dy * f;
      if (nw) {
        const ax = X[i] - l.x, ay = Y[i] - ny;
        if (Math.abs(ax) < nw + R[i] && Math.abs(ay) < nh + R[i]) VY[i] += (nh + R[i] - ay) * 0.12;
      }
    }
  }
  for (let i = 0; i < n; i++) if (LAND[i] < 0 && !HELD[i]) (VX[i] -= X[i] * 0.0012 * alpha), (VY[i] -= Y[i] * 0.0012 * alpha);
}
/** Lands never lie over each other: the one you do not hold makes room, and goes home when there is room again.
    Once you have let go, the one you put down stays, and where the others have made room is their home. */
function settle() {
  let moved = false;
  const holding = lands.some(l => l.held),
    push = (l, dx, dy) => { carry(l, dx, dy); if (!holding) (l.hx += dx), (l.hy += dy); };
  for (const l of lands) {
    if (l.held) continue;
    const p = l.parent < 0 ? null : lands[l.parent],
      dx = l.hx + (p ? p.x : 0) - l.x, dy = l.hy + (p ? p.y : 0) - l.y, d = Math.hypot(dx, dy);
    if (d < 0.05) continue;
    moved = true;
    carry(l, dx * 0.09, dy * 0.09);
  }
  for (let a = 0; a < lands.length; a++)
    for (let b = a + 1; b < lands.length; b++) {
      const A = lands[a], B = lands[b], aStays = A.held || a === put, bStays = B.held || b === put;
      if (A.parent !== B.parent || (!aStays && !bStays && !busyLands)) continue;
      let dx = B.x - A.x, dy = B.y - A.y, d = Math.hypot(dx, dy);
      if (d < 0.01) { const ang = a * 1.7 + b * 2.3; dx = Math.cos(ang); dy = Math.sin(ang); d = 1; }
      const over = (between ? between[a * lands.length + b] : A.r + B.r + A.gap) - d;
      if (over < 0.05) continue;
      moved = true;
      const w = aStays ? 1 : bStays ? 0 : A.r / (A.r + B.r);
      const s = (over * 0.35) / d;
      if (!aStays) push(A, -dx * s * (1 - w), -dy * s * (1 - w));
      if (!bStays) push(B, dx * s * w, dy * s * w);
    }
  return moved;
}
let busyLands = false, between = null,
  put = -1; // the land you have just put down
/** While you hold a land the others make room for it, but nobody is moved further apart than they lay before. */
function asTheyLie() {
  const L = lands.length;
  between = new Float32Array(L * L);
  for (let a = 0; a < L; a++) for (let b = a + 1; b < L; b++) {
    const A = lands[a], B = lands[b];
    if (A.parent === B.parent) between[a * L + b] = Math.min(A.r + B.r + A.gap, Math.hypot(B.x - A.x, B.y - A.y));
  }
}
function step() {
  alpha += (goal - alpha) * COOLS;
  apart(); pull(); hold();
  for (let i = 0; i < n; i++) {
    if (HELD[i]) { VX[i] = VY[i] = 0; continue; }
    VX[i] *= SLOWS; VY[i] *= SLOWS;
    const v = Math.hypot(VX[i], VY[i]);
    if (v > 40) (VX[i] *= 40 / v), (VY[i] *= 40 / v);
    X[i] += VX[i]; Y[i] += VY[i];
  }
  return settle();
}
function tell() {
  const all = spare.pop() || new Float32Array((n + lands.length) * 2);
  for (let i = 0; i < n; i++) (all[2 * i] = X[i]), (all[2 * i + 1] = Y[i]);
  for (let k = 0; k < lands.length; k++) (all[2 * (n + k)] = lands[k].x), (all[2 * (n + k) + 1] = lands[k].y);
  postMessage({ op: 'moved', places: all, alpha }, [all.buffer]);
}
function run() {
  if (timer || asleep) return;
  const beat = () => {
    timer = 0;
    const from = performance.now();
    const more = step();
    tell();
    if (!asleep && (alpha > STILL || goal > 0 || more)) timer = setTimeout(beat, Math.max(0, 15 - (performance.now() - from)));
    else postMessage({ op: 'still' });
  };
  timer = setTimeout(beat, 0);
}
const warm = to => { alpha = Math.max(alpha, to); run(); };
const does = {
  start,
  update(m) {
    n = m.places.length / 2;
    X = new Float32Array(n); Y = new Float32Array(n); VX = new Float32Array(n); VY = new Float32Array(n);
    HELD = new Uint8Array(n);
    R = m.size; Q = new Float32Array(n); LAND = m.land;
    for (let i = 0; i < n; i++) (X[i] = m.places[2 * i]), (Y[i] = m.places[2 * i + 1]), (Q[i] = 1 + Math.min(6, m.weight[i] * 1.5));
    lands = m.lands.map(l => ({ ...l, vx: 0, vy: 0, held: false, kids: [], notes: [] }));
    lands.forEach((l, k) => l.parent >= 0 && lands[l.parent].kids.push(k));
    for (let i = 0; i < n; i++) if (LAND[i] >= 0) lands[LAND[i]].notes.push(i);
    links = m.links;
    spare.length = 0;
    busyLands = false;
    between = null;
    put = -1;
    goal = 0;
    if (Array.isArray(m.pinnedNodes)) {
      for (const i of m.pinnedNodes) if (i >= 0 && i < n) HELD[i] = 1;
    }
    if (m.dragNote != null && m.dragNote >= 0 && m.dragNote < n) {
      HELD[m.dragNote] = 1;
      goal = 0.22;
    }
    if (m.dragLand != null && m.dragLand >= 0 && m.dragLand < lands.length) {
      asTheyLie();
      lands[m.dragLand].held = true;
      busyLands = true;
      goal = Math.max(goal, 0.03);
    }
    alpha = Math.max(m.alpha || 0, goal > 0 ? 0.03 : 0);
    if (alpha > STILL || goal > 0) run();
    else { tell(); postMessage({ op: 'still' }); }
  },
  hold(m) { HELD[m.i] = 1; X[m.i] = m.x; Y[m.i] = m.y; if (m.pin) { warm(0.14); } else { goal = 0.22; warm(0.12); } },
  drop(m) { HELD[m.i] = 0; goal = 0; if (m.pin) warm(0.24); else run(); },
  land(m) { const l = lands[m.k]; if (!l.held) asTheyLie(); l.held = true; busyLands = true; put = -1; carry(l, m.x - l.x, m.y - l.y); goal = 0.03; warm(0.03); },
  landDrop(m) {
    const l = lands[m.k];
    l.held = false; goal = 0; put = m.k;
    // It stays where you put it, and the others where they made room.
    for (const o of lands) if (o.parent === l.parent) { const p = o.parent < 0 ? null : lands[o.parent]; o.hx = o.x - (p ? p.x : 0); o.hy = o.y - (p ? p.y : 0); }
    run();
  },
  homes(m) { busyLands = false; put = -1; lands.forEach((l, k) => { [l.hx, l.hy] = m.homes[k]; }); run(); },
  heat: m => warm(m.to),
  back: m => void (m.places.length === (n + lands.length) * 2 && spare.length < 3 && spare.push(m.places)),
  sleep(m) { asleep = m.on; if (!asleep) run(); },
};
self.onmessage = ({ data }) => does[data.op]?.(data);

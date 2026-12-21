// camera.js — the surveyor's eye. Straight down over the whole sheet; leaning toward the horizon as it comes closer,
// so mid and near become a landscape. Zoom keeps its meaning: css px per world unit at the point you look at.
import { sampleE } from './layout.js';

export const FOV = 40 * Math.PI / 180;
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// how far the eye leans (radians from straight down) and how much of the land's height is stood up, by zoom
export const pitchOf = (rel) => 0.98 * ss(0.5, 2.2, rel) + 0.20 * ss(2.8, 4.6, rel);
export const liftOf = (rel) => ss(0.5, 1.8, rel);

export function createCamera(S, W) {
  const C = { E: [0, 0, 0], F: [0, 0, -1], U: [0, -1, 0], R: [1, 0, 0], fpx: 1, D: 1, zT: 0, zs: 1, near: 1, far: 1e6, VP: new Float32Array(16), ok: false };
  const ZS = W.ZS;
  // ground height (world units) at a point, as the oblique view stands it up
  C.ground = (x, y) => Math.max(sampleE(W, x, y), W.seaLevel) * ZS * C.lift;
  C.update = function (dt) {
    const rel = Math.log2(S.zoom / S.z0);
    C.pitch = S.flat ? 0 : pitchOf(rel); C.lift = S.flat ? 0 : liftOf(rel);
    const ih = S.vh;                          // the inner (map) height
    C.fpx = (ih / 2) / Math.tan(FOV / 2);
    C.D = C.fpx / S.zoom;
    // the point looked at sits on the ground (smoothed, so the eye does not bob over every hill)
    const zt = C.ground(S.cx, S.cy);
    C.zT = C.ok && dt ? C.zT + (zt - C.zT) * (1 - Math.exp(-dt / 0.35)) : zt;
    const sp = Math.sin(C.pitch), cp = Math.cos(C.pitch);
    let E = [S.cx, S.cy + C.D * sp, C.zT + C.D * cp];
    // never inside a hill: the eye rises over high ground in front of it
    const clear = C.D * 0.18;
    for (const f of [1, 0.8, 0.6, 0.4]) { const gy = S.cy + (E[1] - S.cy) * f; const g = C.ground(S.cx, gy) + clear; const ez = C.zT + (g - C.zT) / f; if (ez > E[2]) E[2] = ez; }
    C.E = E;
    const T = [S.cx, S.cy, C.zT];
    let F = [T[0] - E[0], T[1] - E[1], T[2] - E[2]]; const fl = Math.hypot(F[0], F[1], F[2]); F = F.map((v) => v / fl);
    C.F = F; C.R = [1, 0, 0]; C.U = [0, F[2], -F[1]];   // U = F × R
    C.dist = fl;
    C.near = Math.max(0.5, fl * 0.02); C.far = fl * 400 + 1e4;
    // clip = VP · world (column-major), with the screen centre at the centre of the inner sheet
    const kx = C.fpx / (S.W / 2), ky = C.fpx / (S.H / 2);
    const ox = (S.vcx - S.W / 2) / (S.W / 2), oy = -(S.vcy - S.H / 2) / (S.H / 2);
    const A = (C.far + C.near) / (C.far - C.near), B = -2 * C.far * C.near / (C.far - C.near);
    const R = C.R, U = C.U;
    const dE = (v) => v[0] * E[0] + v[1] * E[1] + v[2] * E[2];
    // rows: x' = kx R·(p-E) + ox w ; y' = ky U·(p-E) + oy w ; z' = A F·(p-E) + B ; w = F·(p-E)
    const rows = [
      [kx * R[0] + ox * F[0], kx * R[1] + ox * F[1], kx * R[2] + ox * F[2], -kx * dE(R) - ox * dE(F)],
      [ky * U[0] + oy * F[0], ky * U[1] + oy * F[1], ky * U[2] + oy * F[2], -ky * dE(U) - oy * dE(F)],
      [A * F[0], A * F[1], A * F[2], -A * dE(F) + B],
      [F[0], F[1], F[2], -dE(F)],
    ];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) C.VP[c * 4 + r] = rows[r][c];
    C.A = A; C.B = B; C.ok = true;
  };
  // world → screen (css px) with depth; null-safe: zc <= near means behind the eye
  C.project = function (x, y, z) {
    const E = C.E, dx = x - E[0], dy = y - E[1], dz = z - E[2];
    const zc = C.F[0] * dx + C.F[1] * dy + C.F[2] * dz;
    const xc = dx, yc = C.U[1] * dy + C.U[2] * dz;
    const k = C.fpx / Math.max(zc, 1e-6);
    return [S.vcx + xc * k, S.vcy - yc * k, zc, (C.A * zc + C.B) / Math.max(zc, 1e-6)];
  };
  // a ray through a screen point
  C.ray = function (sx, sy) {
    const a = (sx - S.vcx) / C.fpx, b = -(sy - S.vcy) / C.fpx;
    const d = [C.F[0] + a, C.F[1] + C.U[1] * b, C.F[2] + C.U[2] * b];
    const l = Math.hypot(d[0], d[1], d[2]); return [d[0] / l, d[1] / l, d[2] / l];
  };
  // screen → the plane z = h (the floor the eye pivots on)
  C.toPlane = function (sx, sy, h = C.zT) {
    const d = C.ray(sx, sy), E = C.E;
    let t = d[2] < -1e-6 ? (h - E[2]) / d[2] : C.D * 8;
    t = Math.min(t, C.D * 8);
    return [E[0] + d[0] * t, E[1] + d[1] * t];
  };
  // screen → the ground (marching the ray over the land)
  C.toGround = function (sx, sy) {
    if (C.lift < 0.01) return C.toPlane(sx, sy, 0);
    const d = C.ray(sx, sy), E = C.E; const tMax = C.D * 8;
    let t0 = 0, prevAbove = true, t = 0; const n = 72; const dt = tMax / n;
    for (let k = 1; k <= n; k++) {
      t = k * dt; const px = E[0] + d[0] * t, py = E[1] + d[1] * t, pz = E[2] + d[2] * t;
      if (pz <= C.ground(px, py)) { prevAbove = false; break; }
      t0 = t;
    }
    if (prevAbove) return C.toPlane(sx, sy, C.zT);
    let lo = t0, hi = t;
    for (let k = 0; k < 10; k++) { const m = (lo + hi) / 2; const px = E[0] + d[0] * m, py = E[1] + d[1] * m, pz = E[2] + d[2] * m; if (pz <= C.ground(px, py)) hi = m; else lo = m; }
    return [E[0] + d[0] * hi, E[1] + d[1] * hi];
  };
  // is the ground point visible from the eye (not behind a hill)?
  C.visible = function (x, y, z) {
    if (C.lift < 0.05) return true;
    const E = C.E; const n = 14;
    for (let k = 1; k < n; k++) { const f = k / n; const px = x + (E[0] - x) * f, py = y + (E[1] - y) * f, pz = z + (E[2] - z) * f; if (C.ground(px, py) > pz + C.dist * 0.004) return false; }
    return true;
  };
  // css px per world unit at a ground point (for sizes that should shrink with distance)
  C.scaleAt = (zc) => C.fpx / Math.max(zc, 1e-6);
  // the world rectangle that could be on screen (the ground footprint of the view)
  C.footprint = function () {
    const pts = [];
    for (const [fx, fy] of [[0, 0], [0.5, 0], [1, 0], [0, 0.5], [1, 0.5], [0, 1], [0.5, 1], [1, 1]]) {
      const sx = S.vl + fx * (S.vr - S.vl), sy = S.vt + fy * (S.vb - S.vt);
      pts.push(C.toPlane(sx, sy, 0), C.toPlane(sx, sy, W.ZS * C.lift * 1.05));
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [px, py] of pts) { x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py); }
    return [x0, y0, x1, y1];
  };
  return C;
}

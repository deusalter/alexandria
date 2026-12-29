// camera.js — the surveyor's eye over a globe. Three numbers say where it is: T (the ground point looked at, a direction),
// N (the heading: which way is "up the screen" along the ground) and D (the distance to the ground). The descent is one
// continuous change of D: far off the whole globe hangs in the dark with its lit limb; nearer, the eye tips forward until
// the ground is a landscape with a horizon. Everything is computed relative to the ground point (precision at the ground).
import { dot, cross, norm, add, scl, rot, angle, basis, eFast } from './sphere.js';

export const FOV = 40 * Math.PI / 180;
export const D_ORBIT = 2.6;
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// zoom (rel = log2(D_ORBIT / D)) → how far the eye leans and how much the land's height is stood up
export const pitchOf = (rel) => 0.20 * ss(1.4, 3.4, rel) + 0.72 * ss(3.4, 5.4, rel);

export function createCamera(S, W) {
  const C = {
    T: [1, 0, 0], N: [0, 0, 1], D: D_ORBIT, rT: 1, ok: false,
    F: [0, 0, -1], U: [0, 1, 0], R: [1, 0, 0], Ew: [0, 0, 5], Erel: [0, 0, 1], O: [1, 0, 0], E1: [0, 1, 0], E2: [0, 0, 1],
    VP: new Float32Array(16), fpx: 1, near: 0.01, far: 10, ZS: 0.012, lift: 0, dist: 1, patchR: 0, pitch: 0, rel: 0,
  };
  C.Dmin = Math.max(W.sig[2] * 4.4, 0.088);  // the ceiling stays a rich leaning landscape with named summits/records, never a bare wall
  // viewport-aware orbit distance: fills large 2560 displays heroically while keeping limb margins at smaller sizes
  C.orbitD = () => {
    const hScale = Math.max(0, Math.min(1, ((S.vh || 930) - 700) / 700));
    const base = 2.48 - 0.30 * hScale; // ~2.48 at 1280x800, ~2.38 at 1600x1000, ~2.19 at 2560x1440
    const aspect = (S.vw || 1500) / Math.max(1, S.vh || 930);
    let d = aspect < 1.12 ? base * (1.12 / Math.max(0.65, aspect)) : base;
    if (S.hasRing) {
      // Frame the full orbital ring (OUTER=1.66 plus outer folder labels) inside narrower left-bar viewports too.
      const ringD = 5.42 / Math.max(0.65, aspect) - 1;
      d = Math.max(d, Math.min(3.65, ringD));
    }
    return d;
  };
  // viewport-aware full-hemisphere plate distance: frames the globe + engraved bezel with margin at every viewport size
  C.plateD = () => {
    const hScale = Math.max(0, Math.min(1, ((S.vh || 930) - 600) / 800));
    const base = 2.34 - 0.14 * hScale; // ~2.34 at 640p, ~2.28 at 1000p, ~2.20 at 1440p
    const aspect = (S.vw || 1500) / Math.max(1, S.vh || 930);
    return aspect < 1.12 ? base * (1.12 / Math.max(0.65, aspect)) : base;
  };
  // viewport-aware unrolled Lambert equal-area sheet distance: fills the full chart plate edge-to-edge (corner rho ≈ 1.60 < 1.96)
  C.sheetD = () => {
    const aspect = (S.vw || 1500) / Math.max(1, S.vh || 930);
    return 1.60 / (Math.tan(FOV / 2) * Math.hypot(aspect, 1));
  };
  C.maxD = () => {
    const baseMax = Math.max(3.2, C.orbitD() * 1.24);
    const sheetMax = Math.max(5.2, C.sheetD() * 2.2);
    return S.wantSheet || S.morph > 0.01 ? sheetMax : baseMax;
  };
  C.Dmax = 3.15;
  C.relOf = (D) => Math.log2(D_ORBIT / D);
  // how tall the land is stood up at this zoom: a globe at orbit, a landscape at the ground (the agent may exaggerate; the legend says so)
  C.zsOf = (rel) => (0.010 + (W.sig[0] * 2.6 - 0.010) * ss(1.4, 5.6, rel)) * (S.exag || 1);
  // where a direction is drawn: on the globe, or unrolled onto Lambert's equal-area sheet tangent at T (the same as the shader)
  C.place = function (d, r) {
    if (S.morph <= 0) return [d[0] * r, d[1] * r, d[2] * r];
    const T = C.T, cd = Math.max(-1, Math.min(1, dot(d, T)));
    let v = add(d, T, -cd); const lv = Math.hypot(v[0], v[1], v[2]); v = lv > 1e-9 ? scl(v, 1 / lv) : C.E1;
    const rho = 2 * Math.sin(Math.acos(cd) / 2), m = S.morph;
    return [d[0] * r * (1 - m) + (T[0] * r + v[0] * rho) * m, d[1] * r * (1 - m) + (T[1] * r + v[1] * rho) * m, d[2] * r * (1 - m) + (T[2] * r + v[2] * rho) * m];
  };
  C.radius = (e) => 1 + Math.max(e, W.seaLevel) * C.ZS;
  C.groundR = (d) => C.radius(eFast(W, d));
  C.groundP = (d, e) => C.place(d, C.radius(e ?? eFast(W, d)));

  C.update = function (dt) {
    // keep the frame orthonormal
    C.T = norm(C.T); C.N = norm(add(C.N, C.T, -dot(C.N, C.T)));
    if (!isFinite(C.N[0]) || Math.hypot(...C.N) < 0.5) C.N = basis(C.T)[1];
    C.Dmax = C.maxD();
    C.D = Math.max(C.Dmin, Math.min(C.Dmax, C.D));
    const rel = C.rel = C.relOf(C.D);
    C.pitch = S.flatEye ? 0 : pitchOf(rel) * (1 - S.morph * 0.7);
    C.lift = ss(3.4, 5.0, rel);
    C.ZS = C.zsOf(rel);
    C.fpx = (S.vh / 2) / Math.tan(FOV / 2);
    const rT = C.groundR(C.T);
    if (!C.ok || !dt || S.reduced || Math.abs(rT - C.rT) < 1e-4) C.rT = rT;
    else C.rT += (rT - C.rT) * (1 - Math.exp(-dt / 0.3));
    const O = C.place(C.T, C.rT); C.O = O;
    // the sheet's own basis at T (for the projection morph and the shader's local plane)
    C.E2 = C.N; C.E1 = cross(C.N, C.T);
    const cp = Math.cos(C.pitch), sp = Math.sin(C.pitch);
    const up = S.morph > 0.5 ? C.T : C.T;                     // the local vertical
    let Erel = add(scl(up, C.D * cp), C.N, -C.D * sp);
    // never inside a hill: the eye rises over high ground between it and the point it looks at
    if (C.lift > 0.01 && S.morph < 0.5) {
      const clear = C.D * 0.14;
      for (const f of [1, 0.75, 0.5, 0.3]) {
        const Pw = add(O, Erel, f); const d = norm(Pw); const g = C.groundR(d) + clear;
        const h = Math.hypot(Pw[0], Pw[1], Pw[2]);
        if (h < g) Erel = add(Erel, up, (g - h) / f);
      }
    }
    C.Erel = Erel; C.Ew = add(O, Erel);
    const dist = Math.hypot(Erel[0], Erel[1], Erel[2]); C.dist = dist;
    const F = scl(Erel, -1 / dist);
    let U = add(C.N, F, -dot(C.N, F)); U = norm(U);
    if (dot(U, U) < 0.5) U = basis(F)[1];
    const R = cross(F, U);
    C.F = F; C.U = U; C.R = R;
    // the near and far planes: from just in front of the eye to past the far limb of the globe
    const eyeH = Math.hypot(C.Ew[0], C.Ew[1], C.Ew[2]);
    C.near = Math.max(dist * 0.04, 2e-5);
    C.far = Math.max(dist * 4, Math.sqrt(Math.max(0, eyeH * eyeH - 1)) + 1.2) + 0.2;
    if (S.morph > 0) C.far = Math.max(C.far, dist + 4.5);
    // the fine patch under the eye once the ground leans
    C.patchR = rel > 2.6 && S.morph < 0.01 ? Math.min(0.7, Math.max(C.D * 8, Math.sqrt(2 * (C.D + C.ZS * 0.6)) * 1.25)) : 0;
    const kx = C.fpx / (S.W / 2), ky = C.fpx / (S.H / 2);
    const ox = (S.vcx - S.W / 2) / (S.W / 2), oy = -(S.vcy - S.H / 2) / (S.H / 2);
    const nr = C.near, fr = C.far;
    const A = (fr + nr) / (fr - nr), B = -2 * fr * nr / (fr - nr);
    const E = Erel; const dE = (v) => v[0] * E[0] + v[1] * E[1] + v[2] * E[2];
    const rows = [
      [kx * R[0] + ox * F[0], kx * R[1] + ox * F[1], kx * R[2] + ox * F[2], -kx * dE(R) - ox * dE(F)],
      [ky * U[0] + oy * F[0], ky * U[1] + oy * F[1], ky * U[2] + oy * F[2], -ky * dE(U) - oy * dE(F)],
      [A * F[0], A * F[1], A * F[2], -A * dE(F) + B],
      [F[0], F[1], F[2], -dE(F)],
    ];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) C.VP[c * 4 + r] = rows[r][c];
    C.A = A; C.B = B; C.ok = true;
  };
  // world (absolute) → screen css px, depth along the view, ndc depth
  C.project = function (P) {
    const dx = P[0] - C.Ew[0], dy = P[1] - C.Ew[1], dz = P[2] - C.Ew[2];
    const zc = C.F[0] * dx + C.F[1] * dy + C.F[2] * dz;
    const xc = C.R[0] * dx + C.R[1] * dy + C.R[2] * dz, yc = C.U[0] * dx + C.U[1] * dy + C.U[2] * dz;
    const k = C.fpx / Math.max(zc, 1e-9);
    return [S.vcx + xc * k, S.vcy - yc * k, zc, (C.A * zc + C.B) / Math.max(zc, 1e-9)];
  };
  C.ray = function (sx, sy) { const a = (sx - S.vcx) / C.fpx, b = -(sy - S.vcy) / C.fpx; return norm([C.F[0] + C.R[0] * a + C.U[0] * b, C.F[1] + C.R[1] * a + C.U[1] * b, C.F[2] + C.R[2] * a + C.U[2] * b]); };
  // a ray against a sphere of radius r about the centre: the nearer hit, or null
  function hitSphere(o, d, r) { const b = dot(o, d), c = dot(o, o) - r * r, disc = b * b - c; if (disc < 0) return null; const t = -b - Math.sqrt(disc); return t > 0 ? t : (-b + Math.sqrt(disc) > 0 ? -b + Math.sqrt(disc) : null); }
  // screen → the ground direction under it (null if the pointer is off the world). On the sheet, Lambert inverted.
  C.toGround = function (sx, sy, rough) {
    const d = C.ray(sx, sy), E = C.Ew;
    if (S.morph > 0.5) {
      const T = C.T, P0 = scl(T, C.rT); const den = dot(d, T); if (Math.abs(den) < 1e-6) return null;
      const t = dot(add(P0, E, -1), T) / den; if (t < 0) return null;
      const P = add(E, d, t); const v = add(P, P0, -1); const rho = Math.hypot(v[0], v[1], v[2]);
      if (rho > (S.plateClip ? 1.90 : 1.999)) return null;
      if (rho < 1e-9) return T.slice();
      const c = 2 * Math.asin(rho / 2), vn = scl(v, 1 / rho);
      return norm(add(scl(T, Math.cos(c)), vn, Math.sin(c)));
    }
    const top = 1 + C.ZS * 1.25, sea = C.radius(0);
    const t0 = hitSphere(E, d, top); if (t0 === null) return null;
    const tSea = hitSphere(E, d, sea);
    if (rough || C.lift < 0.02) { const t = tSea ?? t0; return norm(add(E, d, t)); }
    // march over the land from where the ray enters the highest ground to where it meets the sea
    const tEnd = tSea ?? (t0 + C.dist * 6); const n = 64; let lo = t0, hi = null;
    for (let k = 1; k <= n; k++) { const t = t0 + (tEnd - t0) * k / n; const P = add(E, d, t); const h = Math.hypot(P[0], P[1], P[2]); if (h <= C.groundR(scl(P, 1 / h))) { hi = t; break; } lo = t; }
    if (hi === null) return tSea !== null ? norm(add(E, d, tSea)) : null;
    for (let k = 0; k < 10; k++) { const m = (lo + hi) / 2; const P = add(E, d, m); const h = Math.hypot(P[0], P[1], P[2]); if (h <= C.groundR(scl(P, 1 / h))) hi = m; else lo = m; }
    return norm(add(E, d, hi));
  };
  // is the ground point P (absolute) seen: on the near side of the globe, and not behind a hill?
  C.visible = function (P, d) {
    const v = add(P, C.Ew, -1);
    if (S.morph < 0.5) { if (dot(v, d) > 0.02 * Math.hypot(v[0], v[1], v[2])) return false; }
    else if (dot(d, C.T) < (S.plateClip ? -0.80 : -0.5)) return false;
    if (C.lift < 0.05 || S.morph > 0.5) return true;
    for (let k = 1; k < 12; k++) { const f = k / 12; const Q = add(P, v, -f); const h = Math.hypot(Q[0], Q[1], Q[2]); if (C.groundR(scl(Q, 1 / h)) > h + C.dist * 0.004) return false; }
    return true;
  };
  // turn the whole eye (T and N) by a rotation about the centre
  C.turn = function (axis, a) { if (!a || !isFinite(a)) return; C.T = rot(C.T, axis, a); C.N = rot(C.N, axis, a); };
  C.turnTo = function (from, to) { const ax = cross(from, to), l = Math.hypot(ax[0], ax[1], ax[2]); if (l < 1e-12) return; C.turn(scl(ax, 1 / l), Math.atan2(l, dot(from, to))); };
  C.angleTo = (d) => angle(C.T, d);
  return C;
}

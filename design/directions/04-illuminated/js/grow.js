/* Mordant — grow.js
   One stroke model for everything linear: vines, boughs, roots, runners, bite-lines, the sprig.
   A stroke is a centre-line with a width at every point, filled as a ribbon (relief line) or
   dropped as a row of pits (bitten line). Generators return { strokes:[…], blobs:[…] } where blobs
   are wash deposits ([cx,cy,hx,hy,r,rot,a, pigmentKey]) that belong to the line-work but are
   deliberately a little out of register with it, like colour put on by hand afterwards.
*/
(function () {
  const MX = (window.MX = window.MX || {});

  function rng(seed) {
    let a = (typeof seed === 'string' ? hashStr(seed) : seed) >>> 0 || 1;
    return function () { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  const n1 = (x, s) => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); const h = (k) => { const v = Math.sin((k + s * 0.731) * 127.1) * 43758.5453; return v - Math.floor(v); }; return h(i) * (1 - u) + h(i + 1) * u; };

  // ---- stroke -------------------------------------------------------------------------------
  function S(pts, ink, o) { return Object.assign({ p: pts, ink: ink || 'earth', dot: false, a: 1 }, o || {}); }

  function drawStroke(ctx, s, prog) {
    const p = s.p, n = p.length / 3; if (n < 2) return;
    const m = prog === undefined || prog >= 1 ? n : Math.max(2, Math.ceil(n * prog));
    if (s.dot) {                                   // bitten line: pits
      const gap = s.gap || 5; let acc = gap, px = p[0], py = p[1];
      ctx.beginPath();
      for (let i = 0; i < m; i++) {
        const x = p[i * 3], y = p[i * 3 + 1], w = p[i * 3 + 2];
        acc += Math.hypot(x - px, y - py); px = x; py = y;
        if (acc >= gap) { acc = 0; ctx.moveTo(x + w * 0.5, y); ctx.arc(x, y, Math.max(0.5, w * 0.5), 0, 6.2832); }
      }
      ctx.fill(); return;
    }
    const L = new Float32Array(m * 2), R = new Float32Array(m * 2);
    for (let i = 0; i < m; i++) {
      const i0 = Math.max(0, i - 1), i1 = Math.min(m - 1, i + 1);
      let dx = p[i1 * 3] - p[i0 * 3], dy = p[i1 * 3 + 1] - p[i0 * 3 + 1]; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
      const w = p[i * 3 + 2] * 0.5;
      L[i * 2] = p[i * 3] - dy * w; L[i * 2 + 1] = p[i * 3 + 1] + dx * w; R[i * 2] = p[i * 3] + dy * w; R[i * 2 + 1] = p[i * 3 + 1] - dx * w;
    }
    ctx.beginPath(); ctx.moveTo(L[0], L[1]);
    for (let i = 1; i < m; i++) ctx.lineTo(L[i * 2], L[i * 2 + 1]);
    const e = m - 1; ctx.arc(p[e * 3], p[e * 3 + 1], Math.max(0.01, p[e * 3 + 2] * 0.5), Math.atan2(L[e * 2 + 1] - p[e * 3 + 1], L[e * 2] - p[e * 3]), Math.atan2(R[e * 2 + 1] - p[e * 3 + 1], R[e * 2] - p[e * 3]), true);
    for (let i = m - 1; i >= 0; i--) ctx.lineTo(R[i * 2], R[i * 2 + 1]);
    ctx.arc(p[0], p[1], Math.max(0.01, p[2] * 0.5), Math.atan2(R[1] - p[1], R[0] - p[0]), Math.atan2(L[1] - p[1], L[0] - p[0]), true);
    ctx.closePath(); ctx.fill();
  }

  /* draw(ctx, strokes, {ox, oy, prog, inks}) — ox/oy: sheet coords of the canvas origin */
  function draw(ctx, strokes, o) {
    o = o || {}; const inks = o.inks || MX.inks();
    const ox = o.ox || 0, oy = o.oy || 0, y0 = oy - 60, y1 = oy + (o.h || 1e9) + 60;
    ctx.save(); ctx.translate(-ox, -oy);
    let last = null;
    for (const s of strokes) {
      if (s.y1 !== undefined && (s.y1 < y0 || s.y0 > y1)) continue;
      const col = inks[s.ink] || s.ink;
      if (col !== last || s.a !== 1) { ctx.fillStyle = col; last = col; }
      ctx.globalAlpha = (s.a ?? 1) * (o.alpha ?? 1);
      drawStroke(ctx, s, o.prog);
    }
    ctx.restore(); ctx.globalAlpha = 1;
  }
  function bounds(strokes) { for (const s of strokes) { let a = 1e9, b = -1e9; for (let i = 1; i < s.p.length; i += 3) { if (s.p[i] < a) a = s.p[i]; if (s.p[i] > b) b = s.p[i]; } s.y0 = a; s.y1 = b; } return strokes; }

  // ---- primitives ---------------------------------------------------------------------------
  /* a free tendril that wanders then winds itself up */
  function tendril(r, x, y, ang, len, o) {
    o = Object.assign({ w0: 2.2, w1: 0.5, wander: 0.02, curl: 0.16, curlAt: 0.55, dir: r() < 0.5 ? -1 : 1, ink: 'earth', step: 2.5 }, o || {});
    const n = Math.max(4, Math.round(len / o.step)), pts = [], sd = r() * 100;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const wd = (n1(i * 0.06, sd) - 0.5) * o.wander;
      const sp = t > o.curlAt ? Math.pow((t - o.curlAt) / (1 - o.curlAt), 2.4) * o.curl * o.dir : 0;
      ang += (wd + sp) * o.step;
      x += Math.cos(ang) * o.step; y += Math.sin(ang) * o.step;
      const w = (o.w0 * Math.pow(1 - t, 0.85) + o.w1) * (0.9 + 0.2 * n1(i * 0.3, sd + 7));
      pts.push(x, y, w);
    }
    return { stroke: S(new Float32Array(pts), o.ink), x, y, ang };
  }

  /* cubic bezier ribbon */
  function bez(x0, y0, x1, y1, x2, y2, x3, y3, w0, w1, ink, o) {
    const len = Math.hypot(x1 - x0, y1 - y0) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(x3 - x2, y3 - y2);
    const n = Math.max(6, Math.round(len / 3)), pts = new Float32Array((n + 1) * 3), sd = x0 * 0.37 + y0 * 0.11;
    for (let i = 0; i <= n; i++) {
      const t = i / n, u = 1 - t;
      pts[i * 3] = u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3;
      pts[i * 3 + 1] = u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3;
      const belly = o && o.belly ? Math.sin(t * Math.PI) * o.belly : 0;
      pts[i * 3 + 2] = (w0 + (w1 - w0) * t + belly) * (0.9 + 0.2 * n1(i * 0.25, sd));
    }
    return S(pts, ink, o);
  }
  function at(stroke, t) {
    const n = stroke.p.length / 3, f = Math.max(0, Math.min(n - 1.001, t * (n - 1))), i = Math.floor(f), u = f - i, p = stroke.p;
    const x = p[i * 3] * (1 - u) + p[i * 3 + 3] * u, y = p[i * 3 + 1] * (1 - u) + p[i * 3 + 4] * u;
    return { x, y, ang: Math.atan2(p[i * 3 + 4] - p[i * 3 + 1], p[i * 3 + 3] - p[i * 3]) };
  }

  /* a leaf: two edges and a midrib from one hand, and a deposit of colour that misses it slightly */
  function leaf(r, x, y, ang, len, o) {
    o = Object.assign({ fat: 0.34, ink: 'earth', pig: 'a', w: 1.1, mis: 3, a: 1, rib: true }, o || {});
    const c = Math.cos(ang), s = Math.sin(ang), tx = x + c * len, ty = y + s * len, f = len * o.fat * (0.85 + r() * 0.3), bend = (r() - 0.5) * len * 0.25;
    const nx = -s, ny = c, strokes = [];
    const e = (sg) => bez(x, y, x + c * len * 0.3 + nx * (f * sg + bend), y + s * len * 0.3 + ny * (f * sg + bend), x + c * len * 0.72 + nx * (f * 0.8 * sg + bend), y + s * len * 0.72 + ny * (f * 0.8 * sg + bend), tx + nx * bend * 0.4, ty + ny * bend * 0.4, o.w, 0.35, o.ink);
    strokes.push(e(1), e(-1));
    if (o.rib) strokes.push(bez(x, y, x + c * len * 0.3 + nx * bend, y + s * len * 0.3 + ny * bend, x + c * len * 0.6 + nx * bend, y + s * len * 0.6 + ny * bend, x + c * len * 0.86 + nx * bend * 0.5, y + s * len * 0.86 + ny * bend * 0.5, o.w * 0.7, 0.25, o.ink));
    const mx = (r() - 0.5) * o.mis * 2, my = (r() - 0.5) * o.mis * 2;
    const blobs = [[x + c * len * 0.5 + nx * bend * 0.7 + mx, y + s * len * 0.5 + ny * bend * 0.7 + my, len * 0.2, 0.5, f * 0.95 + 2, ang, o.a, o.pig]];
    return { strokes, blobs, tx, ty };
  }

  function spiral(r, x, y, ang, rad, o) {
    o = Object.assign({ turns: 1.6, dir: 1, w0: 1.8, w1: 0.5, ink: 'earth' }, o || {});
    const n = Math.round(22 * o.turns), pts = [];
    // start tangent to ang, wind inward
    const cx = x + Math.cos(ang + o.dir * Math.PI / 2) * rad, cy = y + Math.sin(ang + o.dir * Math.PI / 2) * rad;
    let th = ang - o.dir * Math.PI / 2;
    for (let i = 0; i <= n; i++) {
      const t = i / n, rr = rad * Math.pow(1 - t, 1.15) + 0.6;
      pts.push(cx + Math.cos(th) * rr, cy + Math.sin(th) * rr, o.w0 * (1 - t) + o.w1 * (1 + t * 1.6));
      th += o.dir * (Math.PI * 2 * o.turns) / n;
    }
    return { stroke: S(new Float32Array(pts), o.ink), cx, cy };
  }

  function ring(x, y, rad, w, ink, o) {
    const n = Math.max(10, Math.round(rad * 2.2)), pts = new Float32Array((n + 1) * 3);
    for (let i = 0; i <= n; i++) { const a = (i / n) * 6.2832 + 0.4; pts[i * 3] = x + Math.cos(a) * rad; pts[i * 3 + 1] = y + Math.sin(a) * rad * (o && o.sq || 1); pts[i * 3 + 2] = w * (0.75 + 0.5 * Math.sin(a * 1.0 + 1)); }
    return S(pts, ink, o);
  }
  function line(x0, y0, x1, y1, w0, w1, ink, o) {
    const len = Math.hypot(x1 - x0, y1 - y0), n = Math.max(2, Math.round(len / 3)), pts = new Float32Array((n + 1) * 3);
    for (let i = 0; i <= n; i++) { const t = i / n; pts[i * 3] = x0 + (x1 - x0) * t; pts[i * 3 + 1] = y0 + (y1 - y0) * t; pts[i * 3 + 2] = w0 + (w1 - w0) * t; }
    return S(pts, ink, o);
  }

  /* a closed bud on a short stalk */
  function bud(r, x, y, ang, size, o) {
    o = Object.assign({ ink: 'earth', pig: 'a', open: 0 }, o || {});
    const lf = leaf(r, x, y, ang, size, { fat: 0.42 + o.open * 0.25, ink: o.ink, pig: o.pig, w: 1.2, mis: 2, rib: false, dot: o.dot });
    if (o.dot) lf.strokes.forEach((s) => { s.dot = true; s.gap = 3.2; });
    return lf;
  }

  /* roots: jagged, thin, forking, never leafed */
  function root(r, x, y, ang, len, w, depth, ink, out) {
    out = out || []; const pts = []; const step = 3, n = Math.max(3, Math.round(len / step)), sd = r() * 100;
    let forks = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      ang += (n1(i * 0.21, sd) - 0.5) * 0.34;
      x += Math.cos(ang) * step; y += Math.sin(ang) * step;
      pts.push(x, y, w * (1 - t * 0.8) + 0.3);
      if (depth > 0 && i > 3 && i < n - 2 && r() < 0.045 * depth + 0.02) forks.push([x, y, ang + (r() < 0.5 ? -1 : 1) * (0.45 + r() * 0.5), len * (0.25 + r() * 0.35) * (1 - t * 0.5), w * (1 - t * 0.7) * 0.7]);
    }
    out.push(S(new Float32Array(pts), ink || 'earth'));
    for (const f of forks) root(r, f[0], f[1], f[2], f[3], f[4], depth - 1, ink, out);
    return out;
  }

  /* effervescence: where the acid worked */
  function fizz(r, x, y, n, spread, ink) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const t = i / n, rad = 1.6 + r() * 3.6 * (1 - t * 0.5);
      out.push(ring(x + (r() - 0.5) * spread * (0.4 + t), y - t * spread * 1.6 - r() * 6, rad, 0.8, ink));
    }
    return out;
  }

  /* a flame-tongue: one loaded brush-stroke, fat at the root, an S in its body, a hair at the tip */
  function flame(r, x, y, ang, len, o) {
    o = Object.assign({ w: 5, ink: 'earth', lean: (r() - 0.5) * 1.4 }, o || {});
    const c = Math.cos(ang), s = Math.sin(ang), nx = -s, ny = c, L = o.lean * len;
    const n = Math.max(8, Math.round(len / 2.5)), pts = new Float32Array((n + 1) * 3), sd = r() * 50;
    for (let i = 0; i <= n; i++) {
      const t = i / n, sway = Math.sin(t * Math.PI * 1.5) * L * 0.32 * t + (n1(t * 3, sd) - 0.5) * len * 0.06;
      pts[i * 3] = x + c * len * t + nx * sway; pts[i * 3 + 1] = y + s * len * t + ny * sway;
      pts[i * 3 + 2] = Math.max(0.35, o.w * Math.pow(1 - t, 0.8) * (0.55 + 0.45 * Math.sin(Math.min(1, t * 4) * Math.PI / 2)));
    }
    const st = S(pts, o.ink, o.a !== undefined ? { a: o.a } : undefined);
    const e = at(st, 1);
    return { stroke: st, tx: e.x, ty: e.y };
  }

  MX.Grow = { rng, hashStr, n1, S, draw, drawStroke, bounds, tendril, bez, at, leaf, spiral, ring, line, bud, root, fizz, flame };
})();

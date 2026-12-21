// fleuron.js — printers' flowers: one seeded arabesque unit, composed by mirror into flowers, bands,
// borders, headpieces and tailpieces; swelled rules; and initials grown from a letter's skeleton.
// draw(target, { kind, seed, … }, options)
import { pen, opts, rng, hash, TAU, lerp, clamp, dCircle, dLine, dPoly, dCurve, dSwell, dRect, leaf as leafW, taper, polar, spline, spiral, Mask } from '../lib/core.js';
import { sign } from '../lib/signs.js';

// ── the unit: a quadrant in [0,1]², origin at the flower's centre. Mirrors make everything meet.
function unit(seed) {
  const r = rng(hash('fleuron|' + seed)), prims = [];
  const sw = (pts, w) => prims.push({ t: 'sw', pts: spline(pts, 6), w });
  const style = r.i(0, 3), dir = r.sign();
  const flip = p => (dir > 0 ? p : [p[1], p[0]]);                       // the scroll may run along either axis
  // main scroll: out from the centre along a C, curling home into a volute
  const cx = r.f(0.56, 0.68), cy = r.f(0.42, 0.56), rr = r.f(0.2, 0.27);
  const a0 = Math.PI * r.f(0.95, 1.2), turns = r.f(1.15, 1.6);
  const sp = spiral(cx, cy, rr, 0.025, a0, turns, 26, 0.85);
  const main = [[0.03, 0.05], [0.14, 0.12], [0.28, 0.3]].concat(sp).map(flip);
  sw(main, t => 0.012 + 0.085 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.15)), 1.5) * (1 - t * 0.6));
  prims.push({ t: 'dot', p: main[main.length - 1], r: r.f(0.04, 0.06) });
  const tang = i => { const a = main[Math.max(0, i - 1)], b = main[Math.min(main.length - 1, i + 1)]; return Math.atan2(b[1] - a[1], b[0] - a[0]); };
  const ctr = flip([cx, cy]);
  // acanthus: lobed leaves sheathing the stem, springing outward (away from the volute's eye)
  const leafAt = (i, len, side) => {
    const b = main[i], ta = tang(i), out = Math.atan2(b[1] - ctr[1], b[0] - ctr[0]);
    const s = Math.cos(out - (ta + Math.PI / 2)) > 0 ? 1 : -1, ang = ta + s * side * r.f(0.45, 0.75), bend = -s * r.f(0.3, 0.7), pts = [];
    for (let k = 0; k <= 8; k++) { const t = k / 8, a = ang + bend * t * t; pts.push(k ? [pts[k - 1][0] + Math.cos(a) * len / 8, pts[k - 1][1] + Math.sin(a) * len / 8] : b.slice()); }
    if (!pts.every(p => p[0] > -0.01 && p[1] > -0.01 && p[0] < 1.02 && p[1] < 1.02)) return;
    const lobes = 2 + (style % 2);
    prims.push({ t: 'sw', pts, w: t => 0.36 * len * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.7)), 0.8) * (0.72 + 0.28 * Math.abs(Math.cos(t * Math.PI * lobes))) });
    prims.push({ t: 'vein', pts: pts.slice(1, 7) });
  };
  const nL = style === 0 ? 3 : 2;
  for (let i = 0; i < nL; i++) leafAt(Math.round(lerp(3, 11, i / Math.max(1, nL - 1))), r.f(0.26, 0.38) * (1 - i * 0.15), 1);
  // the counter-scroll: a smaller volute turning the other way, toward the free edge, so mirrors make an S
  const bi = Math.round(main.length * r.f(0.32, 0.42)), bp = main[bi], ta = tang(bi);
  const ex = flip([r.f(0.82, 0.9), r.f(0.12, 0.24)]), er = r.f(0.07, 0.1);
  const ca = Math.atan2(bp[1] - ex[1], bp[0] - ex[0]);
  const cs = spiral(ex[0], ex[1], er, 0.012, ca, (dir > 0 ? -1 : 1) * r.f(1, 1.4), 16, 0.9);
  const cpath = [bp, [lerp(bp[0], cs[0][0], 0.5) + Math.cos(ta) * 0.05, lerp(bp[1], cs[0][1], 0.5) + Math.sin(ta) * 0.05]].concat(cs);
  if (cpath.every(p => p[0] > -0.01 && p[1] > -0.01 && p[0] < 1.02 && p[1] < 1.02)) { sw(cpath, t => 0.008 + 0.05 * Math.sin(Math.PI * Math.min(1, t * 1.3 + 0.1)) * (1 - t * 0.4)); prims.push({ t: 'dot', p: cs[cs.length - 1], r: 0.028 }); }
  // berries: a trefoil of dots in the bight between scrolls
  if (style !== 1) { const bc = flip([r.f(0.38, 0.46), r.f(0.76, 0.86)]); for (let k = 0; k < 3; k++) prims.push({ t: 'dot', p: [bc[0] + 0.05 * Math.cos(k * TAU / 3 + 0.5), bc[1] + 0.05 * Math.sin(k * TAU / 3 + 0.5)], r: 0.026 }); }
  // corner: a lozenge that completes itself across the mirrors; centre: a boss
  if (r.bool(0.65)) prims.push({ t: 'sw', pts: [[1, 0.84], [0.92, 0.92], [0.84, 1]], w: t => 0.05 * Math.sin(Math.PI * t) + 0.012 });
  if (style === 2) prims.push({ t: 'ring', p: [1, 1], r: 0.1 });
  prims.push({ t: 'dot', p: [0, 0], r: r.f(0.05, 0.08) });
  return prims;
}
// put a unit on the page: tf maps unit coords → page coords, s is the page length of 1 unit
function put(P, prims, tf, s, st = {}) {
  const fills = [], rings = [], veins = [];
  for (const q of prims) {
    if (q.t === 'sw') fills.push(dSwell(q.pts.map(tf), typeof q.w === 'function' ? (t, i) => q.w(t, i) * s : q.w * s));
    else if (q.t === 'dot') { const p = tf(q.p); fills.push(dCircle(p[0], p[1], q.r * s)); }
    else if (q.t === 'ring') { const p = tf(q.p); rings.push(dCircle(p[0], p[1], q.r * s)); }
    else if (q.t === 'vein' && s > 26) veins.push(dCurve(q.pts.map(tf)));
  }
  if (st.outline) P.stroke(fills.join(''), 0.5, st); else P.fill(fills.join(''), st);
  if (P.lod < 1 && !st.outline) P.stroke(fills.join(''), s * 0.08, st);                      // at icon size the sort thickens, as a small punch would
  P.stroke(rings.join(''), Math.max(0.4, s * 0.02), st); if (!st.outline) P.stroke(veins.join(''), Math.max(0.3, s * 0.012), { color: 'paper' });
}
// a full flower: four mirrored quadrants about (x,y), each of side s
function flower(P, prims, x, y, s, st) { for (const [mx, my] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) put(P, prims, p => [x + mx * p[0] * s, y + my * p[1] * s], s, st); }

// swelled and compound rules
function rule(P, x0, x1, y, kind, wgt = 1) {
  const mid = (x0 + x1) / 2, L = x1 - x0;
  if (kind === 'swelled') P.fill(dSwell([[x0, y], [mid, y], [x1, y]], t => 0.25 + 3.4 * wgt * Math.pow(Math.sin(Math.PI * t), 2.2), false));
  else if (kind === 'double') { P.stroke(dLine(x0, y - 1.6, x1, y - 1.6), 1.5 * wgt, { cap: 'butt' }); P.stroke(dLine(x0, y + 1.4, x1, y + 1.4), 0.35, { cap: 'butt' }); }
  else if (kind === 'diamond') { for (const s of [-1, 1]) P.fill(dSwell([[mid + s * 7, y], [mid + s * L * 0.3, y], [mid + s * L / 2, y]], t => 0.2 + 2.4 * wgt * Math.pow(1 - t, 1.6) * Math.min(1, t * 9 + 0.5), false)); P.fill(dPoly([[mid - 4.2, y], [mid, y - 4.2], [mid + 4.2, y], [mid, y + 4.2]], true)); }
  else if (kind === 'wave') { const p = []; for (let i = 0; i <= 80; i++) { const t = i / 80; p.push([lerp(x0, x1, t), y + 2.4 * Math.sin(t * L / 5) * Math.sin(Math.PI * t)]); } P.fill(dSwell(p, (t, i) => 0.3 + 1.5 * wgt * Math.abs(Math.cos(t * L / 5)) * Math.sin(Math.PI * t))); }
  else { const d = []; for (let x = x0; x <= x1 + 0.01; x += 4.5) d.push([x, y]); P.dots(d, 1.5 * wgt); }
}

// ── capitals: skeleton strokes in a unit box. S = stem (thick), h = hairline, c = curve (swelling)
const CAPS = {
  A: 'h .5,0 .08,1|S .5,0 .92,1|h .24,.62 .76,.62', B: 'S .2,0 .2,1|c .2,0 .7,.02 .82,.25 .66,.47 .2,.48|c .2,.48 .74,.5 .9,.75 .7,.98 .2,1', C: 'c .86,.2 .6,0 .25,.12 .1,.5 .25,.88 .6,1 .88,.8',
  D: 'S .2,0 .2,1|c .2,0 .65,.03 .9,.5 .65,.97 .2,1', E: 'S .22,0 .22,1|h .22,0 .8,0|h .22,.5 .66,.5|h .22,1 .82,1', F: 'S .22,0 .22,1|h .22,0 .8,0|h .22,.5 .66,.5',
  G: 'c .86,.2 .6,0 .25,.12 .1,.5 .25,.88 .6,1 .88,.8|S .88,.8 .88,.55|h .62,.55 .92,.55', H: 'S .2,0 .2,1|S .8,0 .8,1|h .2,.5 .8,.5', I: 'S .5,0 .5,1', J: 'S .62,0 .62,.75|c .62,.75 .55,.96 .34,1 .16,.84',
  K: 'S .22,0 .22,1|h .82,0 .22,.56|S .4,.42 .86,1', L: 'S .22,0 .22,1|h .22,1 .82,1', M: 'h .14,1 .2,0|S .2,0 .5,.8|h .5,.8 .8,0|S .8,0 .86,1', N: 'h .2,1 .2,0|S .2,0 .8,1|h .8,1 .8,0',
  O: 'c .5,0 .2,.14 .1,.5 .2,.86 .5,1 .8,.86 .9,.5 .8,.14 .5,0', P: 'S .2,0 .2,1|c .2,0 .72,.02 .86,.28 .7,.52 .2,.54', Q: 'c .5,0 .2,.14 .1,.5 .2,.86 .5,1 .8,.86 .9,.5 .8,.14 .5,0|S .55,.8 .92,1.06',
  R: 'S .2,0 .2,1|c .2,0 .72,.02 .86,.28 .7,.52 .2,.54|S .45,.54 .88,1', S: 'c .82,.18 .6,0 .3,.06 .2,.28 .5,.5 .8,.72 .7,.95 .4,1 .16,.82', T: 'S .5,0 .5,1|h .1,0 .9,0',
  U: 'S .2,0 .2,.7|c .2,.7 .3,.96 .5,1 .7,.96 .8,.7|h .8,.7 .8,0', V: 'S .1,0 .5,1|h .5,1 .9,0', W: 'S .04,0 .3,1|h .3,1 .5,.25|S .5,.25 .72,1|h .72,1 .96,0',
  X: 'S .14,0 .86,1|h .86,0 .14,1', Y: 'S .12,0 .5,.5|h .88,0 .5,.5|S .5,.5 .5,1', Z: 'h .14,0 .86,0|S .86,0 .14,1|h .14,1 .88,1',
};
const capStrokes = ch => (CAPS[ch] || CAPS.O).split('|').map(s => { const [t, ...p] = s.split(' '); return { t, pts: p.map(q => q.split(',').map(Number)) }; });

function initial(P, d, o, x0, y0, S) {
  const r = rng(hash('initial|' + d.seed + d.letter) + (o.seed | 0)), line = o.style === 'line';
  const pad = S * 0.2, bx = x0 + pad, by = y0 + pad * 0.9, bw = S - pad * 2, bh = S - pad * 1.8;
  const T = p => [bx + p[0] * bw, by + p[1] * bh];
  const strokes = capStrokes(d.letter).map(s => ({ t: s.t, pts: (s.t === 'c' ? spline(s.pts.map(T), 8) : s.pts.map(T)) }));
  const thick = S * 0.105, hairW = S * 0.022;
  const wOf = s => (s.t === 'S' ? (Math.abs(s.pts[0][0] - s.pts[s.pts.length - 1][0]) > bw * 0.04 ? t => thick * (0.94 - 0.2 * Math.pow(Math.abs(2 * t - 1), 5)) : t => thick * (0.88 + 0.3 * Math.pow(Math.abs(2 * t - 1), 4))) : s.t === 'h' ? t => hairW * (1 + 2.6 * Math.pow(Math.abs(2 * t - 1), 5)) : t => hairW + (thick - hairW) * Math.pow(Math.sin(Math.PI * t), 1.5));
  const res = S / 150, mask = new Mask(S, S, res), M = p => [p[0] - x0, p[1] - y0];
  const margin = S * 0.045;
  for (const s of strokes) mask.stroke((s.pts.length < 3 ? spline([s.pts[0], [(s.pts[0][0] + s.pts[1][0]) / 2, (s.pts[0][1] + s.pts[1][1]) / 2], s.pts[1]], 8) : s.pts).map(M), (s.t === 'h' ? hairW * 1.3 : thick * 0.52) + S * 0.014, 1);
  // free radius at a point: distance to the letter, the frame, and every scroll so far
  const segs = []; for (const s of strokes) for (let i = 1; i < s.pts.length; i++) segs.push([s.pts[i - 1], s.pts[i], s.t === 'h' ? hairW : thick * 0.6]);
  const circles = [];
  const free = (x, y) => {
    let d2 = Math.min(x - x0 - margin, y - y0 - margin, x0 + S - margin - x, y0 + S - margin - y);
    for (const [a, b, w] of segs) { const dx = b[0] - a[0], dy = b[1] - a[1], t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)); d2 = Math.min(d2, Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t) - w); if (d2 < 0) return d2; }
    for (const c of circles) d2 = Math.min(d2, Math.hypot(x - c[0], y - c[1]) - c[2]);
    return d2;
  };
  const want = clamp(d.scrolls || 9, 3, 16), band = S * (line ? 0.03 : 0.024), vines = [], buds = [], leaves = [];
  for (let k = 0; k < want; k++) {
    let best = null;
    for (let i = 0; i < 260; i++) { const x = x0 + r() * S, y = y0 + r() * S, f = free(x, y); if (!best || f > best[2]) best = [x, y, f]; }
    if (!best || best[2] < S * (line ? 0.055 : 0.075)) break;
    const rad = Math.min(best[2] - band * 0.9, S * 0.2); circles.push([best[0], best[1], rad + band * 1.1]);
    // spring from the nearest point of the letter (or an earlier scroll) and wind in
    let from = null; for (const sg of segs) for (const p of [sg[0], sg[1]]) { const dd = Math.hypot(p[0] - best[0], p[1] - best[1]); if (!from || dd < from[2]) from = [p[0], p[1], dd]; }
    const a0 = Math.atan2(from[1] - best[1], from[0] - best[0]), dir = r.sign();
    const sp = spiral(best[0], best[1], rad, rad * (line ? 0.12 : 0.3), a0, dir * (line ? 1.25 + rad / S * 3 : 1.02 + rad / S * 1.4), 30, 0.9);
    const start = from[2] < rad * 2.6 ? [[from[0], from[1]], [lerp(from[0], sp[0][0], 0.55) + (sp[1][0] - sp[0][0]) * -1.2, lerp(from[1], sp[0][1], 0.55) + (sp[1][1] - sp[0][1]) * -1.2]] : [];
    const path = spline(start.concat(sp), 3);
    vines.push(path); buds.push([sp[sp.length - 1][0], sp[sp.length - 1][1], rad * 0.16]);
    for (let q = 0; q < 2 && rad > S * 0.06; q++) {                                 // leaflets off the outer turn
      const i = Math.round(path.length * (0.12 + q * 0.16)), b = path[i], a = Math.atan2(b[1] - best[1], b[0] - best[0]) + dir * 0.6, len = rad * 0.5;
      const tip = [b[0] + Math.cos(a) * len, b[1] + Math.sin(a) * len];
      if (free(tip[0], tip[1]) > -band) leaves.push([b, [lerp(b[0], tip[0], 0.5) - Math.sin(a) * len * 0.15, lerp(b[1], tip[1], 0.5) + Math.cos(a) * len * 0.15], tip]);
    }
  }
  if (line) {                                                                       // pen-flourished: ink vines, no ground
    P.fill(vines.map(v => dSwell(v, t => band * (0.25 + 0.9 * Math.sin(Math.PI * Math.min(1, t * 1.6)) * (1 - t * 0.6)))).join(''), { color: 'accent' });
    P.fill(buds.map(b => dCircle(b[0], b[1], b[2] * 0.9)).join(''), { color: 'accent' });
    P.fill(leaves.map(l => dSwell(spline(l, 5), leafW(band * 1.5))).join(''), { color: 'accent' });
  } else {                                                                          // white vine on an engraved ground
    for (const v of vines) mask.stroke(v.map(M), t => band * (0.6 + 0.7 * (1 - t)), 2);
    for (const b of buds) mask.disc(b[0] - x0, b[1] - y0, b[2] + band * 0.5, 2);
    for (const l of leaves) mask.stroke(spline(l, 5).map(M), t => band * 1.5 * Math.sin(Math.PI * (0.15 + 0.85 * t)) + band * 0.2, 2);
    const hs = [], gap = o.style === 'criblé' ? S / 46 : S / 78, dots = [];
    for (let y = margin * 0.6; y < S - margin * 0.6; y += gap) {
      let run = null;
      for (let x = margin * 0.6; x <= S - margin * 0.6 + 0.01; x += res) {
        const on = !mask.get(x, y) && x < S - margin * 0.6 - res;
        if (o.style === 'criblé') { if (on && Math.round(x / res) % Math.round(gap / res) === (Math.round(y / gap) % 2 ? 0 : Math.round(gap / res / 2))) dots.push([x0 + x, y0 + y]); continue; }
        if (on && run == null) run = x; else if (!on && run != null) { if (x - run > res * 1.5) hs.push(dLine(x0 + run, y0 + y, x0 + x - res, y0 + y)); run = null; }
      }
    }
    P.stroke(hs.join(''), Math.max(0.3, S / 520), { cap: 'butt' }); P.dots(dots, S / 120);
    // contour the vine by walking the mask's edge would be costly: outline the bands instead
    P.stroke(vines.map(v => dSwell(v, t => 2 * band * (0.6 + 0.7 * (1 - t)))).join('') + buds.map(b => dCircle(b[0], b[1], b[2] + band * 0.5)).join(''), Math.max(0.35, S / 420));
    P.stroke(buds.map(b => dCircle(b[0], b[1], b[2] * 0.4)).join(''), Math.max(0.3, S / 500));
  }
  // the letter itself
  P.flush();
  const body = strokes.map(s => dSwell(s.pts.length < 3 ? [s.pts[0], [(s.pts[0][0] + s.pts[1][0]) / 2, (s.pts[0][1] + s.pts[1][1]) / 2], s.pts[1]] : s.pts, wOf(s), s.t === 'c')).join('');
  if (!line) P.stroke(body, S * 0.03, { color: 'paper' });
  P.fill(body);
  if (P.lod > 1 && !line) P.stroke(strokes.filter(s => s.t === 'S').map(s => dLine(...s.pts[0].map((v, i) => lerp(v, s.pts[1][i], 0.12)), ...s.pts[1].map((v, i) => lerp(v, s.pts[0][i], 0.12)))).join(''), S * 0.012, { color: 'paper' });
  P.stroke(dRect(x0 + margin * 0.3, y0 + margin * 0.3, S - margin * 0.6, S - margin * 0.6), Math.max(0.6, S / 160));
  if (P.lod > 0) P.stroke(dRect(x0, y0, S, S), Math.max(0.3, S / 520));
}

export function draw(target, d, options) {
  const o = opts(options, { style: 'whitevine' });
  const kind = d.kind || 'flower', W = kind === 'initial' || kind === 'flower' ? 200 : 600, H = kind === 'initial' || kind === 'flower' ? 200 : kind === 'tailpiece' ? 230 : kind === 'border' ? 400 : kind === 'rules' ? 150 : 110;
  const P = pen(target, { ...o, width: W, height: H });
  const seed = d.seed + '|' + (o.seed | 0), U = unit(seed), r = rng(hash(seed));
  if (kind === 'initial') { if (P.lod < 1) { P.fill(capStrokes(d.letter).map(s => dSwell((s.t === 'c' ? spline(s.pts, 6) : [s.pts[0], s.pts[0].map((v, i) => (v + s.pts[1][i]) / 2), s.pts[1]]).map(p => [30 + p[0] * 140, 26 + p[1] * 148]), s.t === 'h' ? 12 : s.t === 'S' ? 34 : t => 10 + 26 * Math.sin(Math.PI * t), s.t === 'c')).join('')); } else initial(P, d, o, 4, 4, 192); }
  else if (kind === 'flower') { flower(P, U, 100, 100, 92); }
  else if (kind === 'band') {
    const s = 22, n = Math.floor((W - 20) / (s * 2)), x0 = (W - n * s * 2) / 2 + s, y = H / 2;
    for (let i = 0; i < n; i++) flower(P, U, x0 + i * s * 2, y, s);
    rule(P, x0 - s, x0 + (n * 2 - 1) * s, y - s - 7, 'double'); rule(P, x0 - s, x0 + (n * 2 - 1) * s, y + s + 7, 'double');
  }
  else if (kind === 'headpiece') {
    // a medallion carrying the first motif's sign, flanked by units that diminish outward; one flank left in outline if the chapter is stalled
    const y = H / 2 + 2, cs = 34, n = clamp(d.units || 5, 2, 7);
    rule(P, 16, W - 16, y - cs - 12, 'double'); rule(P, 16, W - 16, y + cs + 12, 'dots', 0.8);
    for (const side of [-1, 1]) { let x = W / 2 + side * (cs * 1.7); for (let i = 0; i < n; i++) { const s = cs * 0.92 * Math.pow(0.93, i); x += side * s; if (Math.abs(x - W / 2) + s > W / 2 - 18) break; flower(P, U, x, y, s, d.stalled && side > 0 ? { outline: true } : {}); x += side * s; } }
    const lz = [[W / 2 - cs * 1.5, y], [W / 2, y - cs * 1.1], [W / 2 + cs * 1.5, y], [W / 2, y + cs * 1.1]];
    P.flush(); P.fill(dPoly(lz, true), { color: 'paper' }); P.stroke(dPoly(lz, true), 1.6); P.stroke(dPoly(lz.map(p => [W / 2 + (p[0] - W / 2) * 0.84, y + (p[1] - y) * 0.84]), true), 0.4);
    if (d.motif) { const sg = sign(d.motif, W / 2, y, 11); P.stroke(sg.d, 1.8); P.dots(sg.dots, 3.6); } else flower(P, U, W / 2, y, cs * 0.5);
  }
  else if (kind === 'tailpiece') {
    // cul-de-lampe: rows of the unit, one fewer each time, and a pendant
    const rows = clamp(d.rows || 4, 2, 5), s = Math.min(30, 96 / rows); let y = 20 + s;
    rule(P, W / 2 - rows * s * 2 - 10, W / 2 + rows * s * 2 + 10, 10, 'diamond', 0.8);
    for (let k = rows; k >= 1; k--) { for (let i = 0; i < k; i++) flower(P, U, W / 2 + (i - (k - 1) / 2) * s * 2, y, s); y += s * 2; }
    P.fill(dSwell([[W / 2, y - s], [W / 2, y - s + 10], [W / 2, y - s + 24]], leafW(7, 0.6), false)); P.fill(dCircle(W / 2, y - s + 29, 2));
  }
  else if (kind === 'border') {
    const s = 17, nx = Math.floor((W - 16) / (2 * s)), ny = Math.floor((H - 16) / (2 * s)), x0 = (W - nx * 2 * s) / 2 + s, y0 = (H - ny * 2 * s) / 2 + s;
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) if (i === 0 || j === 0 || i === nx - 1 || j === ny - 1) flower(P, U, x0 + i * 2 * s, y0 + j * 2 * s, s);
    P.stroke(dRect(x0 + s + 5, y0 + s + 5, (nx - 2) * 2 * s - 10, (ny - 2) * 2 * s - 10), 1.4); P.stroke(dRect(x0 + s + 9, y0 + s + 9, (nx - 2) * 2 * s - 18, (ny - 2) * 2 * s - 18), 0.35);
    P.stroke(dRect(x0 - s - 4, y0 - s - 4, nx * 2 * s + 8, ny * 2 * s + 8), 0.35);
    if (d.title && P.lod > 1) { P.text(d.title, W / 2, H / 2 - 6, { size: 24, font: 'fell', italic: true }); rule(P, W / 2 - 60, W / 2 + 60, H / 2 + 14, 'swelled', 0.7); if (d.sub) P.text(d.sub, W / 2, H / 2 + 40, { size: 9, font: 'sc', ls: 3 }); }
  }
  else { ['swelled', 'double', 'diamond', 'wave', 'dots'].forEach((k, i) => rule(P, 40, W - 40, 22 + i * 26, k)); }
  return P.end();
}

const BOX = { initial: [200, 200], flower: [200, 200], tailpiece: [600, 230], border: [600, 400], rules: [600, 150], band: [600, 110], headpiece: [600, 110] };
export function ornamentOf(A, id) {
  const [kind, ref] = String(id).split(':'), x = ref ? A.get(ref) : null;
  if (kind === 'initial') {
    const src = x && (x.text || x.opening) ? (x.text || x.opening)[0] : x ? (x.title || x.name || ref) : ref;
    const letter = (String(src).match(/[A-Za-z]/) || ['A'])[0].toUpperCase();
    return { kind, seed: ref, letter, scrolls: x && x.motifs ? 4 + x.motifs.length : 9 };
  }
  if (kind === 'headpiece') return { kind, seed: ref, motif: x && x.motifs ? x.motifs[0] : null, units: x && x.words ? Math.round(2 + x.words / 1300) : 5, stalled: x && x.status === 'stalled' };
  if (kind === 'tailpiece') return { kind, seed: ref, rows: x && x.words ? Math.round(1.5 + x.words / 1500) : 4 };
  if (kind === 'border') return { kind, seed: ref, title: x ? x.title || x.short : '', sub: x && x.kind ? String(x.kind).toUpperCase() : '' };
  return { kind, seed: ref || kind };
}

export const meta = {
  id: 'fleuron', n: 'VIII', title: 'Fleurons & initials', kicker: 'One unit, mirrored into everything',
  blurb: 'A printer’s flower is a sort: one small piece of metal that makes a border by being set again and again. Here the sort is grown from a seed — a scroll, some leaves, the furniture at its corners — and every composition is that one quadrant under mirror. The initials are constructed capitals; the vine springs from the ends of their strokes and fills what room the letter leaves.',
  legend: [
    ['the unit', 'seed ← the id of the thing it ornaments; so a chapter keeps its flower'],
    ['headpiece', 'units each side ← words in the chapter · medallion ← the sign of its first motif · right flank in outline ← the chapter is stalled'],
    ['tailpiece', 'rows ← words (one row per 1,500)'],
    ['initial', 'letter ← the first letter of the chapter · scrolls ← motifs it carries, plus four · each scroll fills the largest free disc left'],
    ['ground', 'white vine: hatching stopped out round vine and letter · criblé: dots · line: a pen flourish in red'],
    ['rules', 'swelled, double, diamond, wave, dotted'],
  ],
  box: [200, 200],
  fullBox: (o, d) => BOX[d && d.kind] || [200, 200],
  styles: ['whitevine', 'criblé', 'line'],
  items: A => {
    const ch = [].concat(...A.manuscripts.map(m => m.chapters)).filter(c => c.hasFullText || c.opening);
    return ch.map(c => ({ id: 'initial:' + c.id, label: `initial — ${c.title}` })).concat(ch.map(c => ({ id: 'headpiece:' + c.id, label: `headpiece — ${c.title}` })), ch.map(c => ({ id: 'tailpiece:' + c.id, label: `tailpiece — ${c.title}` })),
      A.manuscripts.map(m => ({ id: 'border:' + m.id, label: `title border — ${m.title}` })), A.works.slice(0, 12).map(w => ({ id: 'flower:' + w.id, label: `flower — ${w.short}` })), [{ id: 'rules:all', label: 'rules' }, { id: 'band:ms-unlit', label: 'band' }]);
  },
  data: (A, id) => ornamentOf(A, id),
  plate: A => {
    const all = [].concat(...A.manuscripts.map(m => m.chapters)).filter(c => c.hasFullText || c.opening), cells = [], seen = new Set(), ch = [];
    for (const c of all) { const L = ornamentOf(A, 'initial:' + c.id).letter; if (!seen.has(L)) { seen.add(L); ch.push(c); } }
    for (const c of all) if (ch.length < 12 && !ch.includes(c)) ch.push(c);
    const styles = ['whitevine', 'line', 'criblé', 'whitevine', 'line', 'whitevine', 'criblé', 'line'];
    ch.slice(0, 8).forEach((c, i) => cells.push({ item: 'initial:' + c.id, span: [2, 2], box: BOX.initial, options: { style: styles[i] }, caption: c.title }));
    for (const id of ['ms-unlit/07', 'ms-unlit/21', 'ms-datum/03']) cells.push({ item: 'headpiece:' + id, span: [5, 1], box: BOX.headpiece, caption: 'headpiece · ' + A.get(id).title });
    cells.push({ item: 'flower:ms-unlit', box: BOX.flower, caption: 'sort' });
    cells.push({ item: 'border:ms-doubtful', span: [6, 4], box: BOX.border, caption: 'title border · Existence Doubtful' });
    for (const id of ['ms-unlit/07', 'ms-doubtful/01']) cells.push({ item: 'tailpiece:' + id, span: [3, 2], box: BOX.tailpiece, caption: 'tailpiece · ' + A.get(id).title });
    A.works.slice(0, 8).forEach(w => cells.push({ item: 'flower:' + w.id, span: [1, 1], box: BOX.flower, caption: w.short }));
    cells.push({ item: 'band:ms-datum', span: [5, 1], box: BOX.band, caption: 'band' }, { item: 'band:w-moby-dick', span: [5, 1], box: BOX.band, caption: 'band' });
    cells.push({ item: 'rules:all', span: [5, 1], box: BOX.rules, caption: 'rules' }, { item: 'band:w-urn-burial', span: [5, 1], box: BOX.band, caption: 'band' });
    return { cols: 16, rows: 7, capH: 16, gap: 8, box: [100, 100], cells };
  },
  icon: A => ({ item: 'flower:w-moby-dick' }),
};

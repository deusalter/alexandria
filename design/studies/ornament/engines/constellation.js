// constellation.js — a motif's cluster drawn as a figure in a star atlas.
// draw(target, sky | motif, options)
import { pen, opts, rng, hash, TAU, lerp, clamp, smooth, map, f2, dCircle, dEllipse, dLine, dPoly, dCurve, curveSegs, dSwell, dArc, spline, pathLen, polar, resample } from '../lib/core.js';

const S = 600;
const GREEK = 'αβγδεζηθικλμνξοπρστυφχψω';

export function skyOf(A, m) {
  if (m.stars) return m;
  const by = A.byMotif(m.id), stars = [];
  const yr = iso => { const d = new Date(iso || '2011-01-09'); return d.getUTCFullYear() + d.getUTCMonth() / 12; };
  for (const w of by.works) stars.push({ id: w.id, label: w.short, kind: 'work', own: false, mag: clamp(Math.sqrt(w.annotationCount) / 14.6, 0.08, 1), t: yr(w.acquired) });
  for (const c of by.chapters) stars.push({ id: c.id, label: c.title, kind: 'chapter', own: true, mag: clamp(c.words / 6100, 0.1, 0.9), t: yr(c.lastEdited) });
  for (const e of by.memories) stars.push({ id: e.id, label: e.title, kind: 'memory', own: true, mag: clamp(e.words / 300, 0.12, 0.7), t: yr(e.date) });
  for (const d of by.discoveries) stars.push({ id: d.id, label: d.title, kind: 'discovery', own: false, agent: d.agent, mag: d.strength * 0.8, t: yr(d.date), doubtful: d.status === 'dismissed' });
  const field = by.annotations.map(a => ({ id: a.id, t: yr(a.date) })).concat(by.passages.map(p => ({ id: p.id, t: 2011 + (hash(p.id) % 150) / 10 })));
  // the time axis is a cartogram: a year is as wide as what entered the archive in it (half that, half the calendar)
  if (!A._ornWarp) { const n = {}; let tot = 0; for (const e of A.timeline()) { const y = Math.max(2011, +e.date.slice(0, 4)); n[y] = (n[y] || 0) + 1; tot++; } let acc = 0; A._ornWarp = [[2011, 0]]; for (let y = 2011; y <= 2026; y++) { acc += 0.5 * (n[y] || 0) / tot + 0.5 / 16; A._ornWarp.push([y + 1, acc]); } }
  return { id: m.id, name: m.name, gloss: m.gloss, since: m.since, stars, field, warp: A._ornWarp, neighbours: m.related.map(id => (A.get(id) || {}).name).filter(Boolean) };
}

export function draw(target, data, options) {
  const o = opts(options, { style: 'atlas', figure: true, grid: true, labels: true });
  const sky = data.stars ? data : skyOf(globalThis.ALEXANDRIA, data);
  const P = pen(target, { ...o, width: S, height: S });
  const lod = P.lod, hair = 0.3, mid = 0.55;
  const cx = S / 2, cy0 = -760, r0 = 800, r1 = 1320, span = 0.232;
  const T0 = 2010.4, T1 = 2027.2;
  const proj = (u, v) => { const th = lerp(-span, span, u), rr = lerp(r0, r1, v); return [cx + rr * Math.sin(th), cy0 + rr * Math.cos(th)]; };
  const warp = sky.warp || [[2011, 0], [2027, 1]];
  const uOf = t => { t = clamp(t, 2011, 2026.999); let k = 0; while (k < warp.length - 2 && warp[k + 1][0] <= t) k++; return 0.045 + 0.91 * lerp(warp[k][1], warp[k + 1][1], (t - warp[k][0]) / (warp[k + 1][0] - warp[k][0])); };
  const uY = y => uOf(y - 1e-6 + (y >= 2027 ? -0.001 : 0));
  const band = { memory: [0.1, 0.46], chapter: [0.34, 0.72], work: [0.44, 0.9], discovery: [0.18, 0.82] };

  // place the stars: time across, provenance down, then ease them apart
  const stars = sky.stars.map(s => {
    const hv = hash(s.id + '|' + (o.seed | 0)), b = band[s.kind] || [0.1, 0.9];
    const u = uOf(s.t < 2011 ? 2011 + (hv % 97) / 110 : s.t), v = lerp(b[0], b[1], ((hv >>> 8) % 1000) / 1000);
    const p = proj(u, v); return { ...s, x: p[0], y: p[1] };
  }).sort((a, b) => b.mag - a.mag);
  for (let it = 0; it < 24; it++) for (let i = 0; i < stars.length; i++) for (let j = i + 1; j < stars.length; j++) {
    const a = stars[i], b = stars[j], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, min = 30;
    if (d < min) { const k = (min - d) / d * 0.5; b.x += dx * k * 0.8; b.y += dy * k * 0.8; a.x -= dx * k * 0.2; a.y -= dy * k * 0.2; }
  }
  for (const s of stars) { s.x = clamp(s.x, 74, S - 74); s.y = clamp(s.y, 78, S - 74); }

  // the figure's skeleton: a minimum spanning tree over the brighter stars
  const N = Math.min(stars.length, lod < 1 ? 6 : 13), edges = [];
  if (N > 1) {
    const inT = new Uint8Array(N); inT[0] = 1;
    for (let k = 1; k < N; k++) {
      let best = null;
      for (let i = 0; i < N; i++) if (inT[i]) for (let j = 0; j < N; j++) if (!inT[j]) { const d = Math.hypot(stars[i].x - stars[j].x, stars[i].y - stars[j].y) * (1 + 0.5 * i / N); if (!best || d < best[0]) best = [d, i, j]; }
      inT[best[2]] = 1; edges.push([best[1], best[2]]);
    }
  }

  // frame
  const m0 = 30, m1 = S - 30;
  if (lod > 0) {
    if (o.grid) {
      const g = [];
      for (let y = 2011; y <= 2027; y++) { const u = y === 2011 ? 0.045 : uY(y), a = proj(u, 0), b = proj(u, 1); g.push(dLine(a[0], a[1], b[0], b[1])); }
      for (let k = 0; k <= 6; k++) { const v = k / 6, a = proj(0.03, v), b = proj(0.97, v), rr = lerp(r0, r1, v); g.push(`M${a[0].toFixed(1)} ${a[1].toFixed(1)}A${rr} ${rr} 0 0 0 ${b[0].toFixed(1)} ${b[1].toFixed(1)}`); }
      P.stroke(g.join(''), hair, { o: 0.3 });
      const us = uOf(sky.since + 0.5), a = proj(us, 0), b = proj(us, 1);
      P.stroke(dLine(a[0], a[1], b[0], b[1]), 0.5, { dash: '5 2.5 1 2.5', o: 0.8 });
      if (lod > 1) P.text('first noted ' + sky.since, lerp(a[0], b[0], 0.985) + 4, lerp(a[1], b[1], 0.985) - 26, { size: 7.5, font: 'fell', italic: true, anchor: 'start', rot: Math.atan2(b[1] - a[1], b[0] - a[0]) - Math.PI, o: 0.8 });
    }
  }
  const frame = () => {
    P.flush();
    // a mask of paper outside the neatline, then the graduated border
    P.fill(`M0 0H${S}V${S}H0ZM${m0} ${m0}V${m1}H${m1}V${m0}Z`, { color: 'paper', rule: 'evenodd' });
    P.stroke(`M${m0} ${m0}H${m1}V${m1}H${m0}Z`, 0.9); P.stroke(`M${m0 - 6} ${m0 - 6}H${m1 + 6}V${m1 + 6}H${m0 - 6}Z`, hair);
    P.stroke(`M${m0 - 13} ${m0 - 13}H${m1 + 13}V${m1 + 13}H${m0 - 13}Z`, 1.6);
    if (lod > 1) {
      const seg = []; const n = 68, st = (m1 - m0 + 12) / n;
      for (let i = 0; i < n; i += 2) { const a = m0 - 6 + i * st; seg.push(`M${a} ${m0 - 6}h${st}`, `M${a + st} ${m1 + 6}h${st}`, `M${m0 - 6} ${a + st}v${st}`, `M${m1 + 6} ${a}v${st}`); }
      P.stroke(seg.join(''), 2.2, { cap: 'butt', o: 0.9 });
      for (let y = 2011; y <= 2026; y++) { const p = proj((uOf(y) + uOf(y + 0.999)) / 2, 1); if (p[0] > m0 + 10 && p[0] < m1 - 10) P.text("’" + String(y).slice(2), p[0], m1 - 5, { size: 6.5, font: 'fell', o: 0.7, feat: "'onum'" }); }
    }
  };

  // the engraved figure: a serpent (Draco, Hydra, the monster in the empty quarter of a chart) laid along the
  // longest path through the spanning tree, head at its brighter end; the tree's other branches become fins.
  if (o.figure && lod > 0 && edges.length > 1) {
    const adj = Array.from({ length: N }, () => []);
    for (const [a, b] of edges) { const d = Math.hypot(stars[a].x - stars[b].x, stars[a].y - stars[b].y); adj[a].push([b, d]); adj[b].push([a, d]); }
    const far = s0 => { const dist = new Array(N).fill(-1), prev = new Array(N).fill(-1); dist[s0] = 0; const st = [s0]; while (st.length) { const u = st.pop(); for (const [v, d] of adj[u]) if (dist[v] < 0) { dist[v] = dist[u] + d; prev[v] = u; st.push(v); } } let m = s0; for (let i = 0; i < N; i++) if (dist[i] > dist[m]) m = i; return { m, prev }; };
    const { m: e2, prev } = far(0); let path = []; for (let u = e2; u >= 0; u = prev[u]) path.push(u);
    path.reverse();                                                                         // path[0] is the lucida: the head
    const onPath = new Set(path), rs = rng(hash(sky.id) + 11);
    // the spine: through the stars, with a slow undulation of its own
    let spine = spline(path.map(i => [stars[i].x, stars[i].y]), 14);
    const head0 = spine[0], hd = [spine[0][0] - spine[3][0], spine[0][1] - spine[3][1]], hl = Math.hypot(...hd) || 1;
    spine.unshift([head0[0] + hd[0] / hl * 26, head0[1] + hd[1] / hl * 26]);                // the snout runs on past the lucida
    const tl = spine[spine.length - 1], tp = spine[spine.length - 4], td = [tl[0] - tp[0], tl[1] - tp[1]], tdl = Math.hypot(...td) || 1;
    spine.push([tl[0] + td[0] / tdl * 30 + 10, tl[1] + td[1] / tdl * 30 - 6]);
    spine = resample(spine, Math.max(60, Math.round(pathLen(spine) / 3.2)));
    for (let pass = 0; pass < 14; pass++) spine = spine.map((p, i, a) => (i < 2 || i > a.length - 3 ? p : [(a[i - 1][0] + p[0] * 2 + a[i + 1][0]) / 4, (a[i - 1][1] + p[1] * 2 + a[i + 1][1]) / 4]));
    const n = spine.length, ph = rs() * TAU, amp = 4 + 3 * rs();
    const nrm = i => { const a = spine[Math.max(0, i - 1)], b = spine[Math.min(n - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]; };
    spine = spine.map((p, i) => { const t = i / (n - 1), q = nrm(i), w = Math.sin(t * 13 + ph) * amp * smooth(clamp(t * 5)) * (1 - t * 0.4); return [p[0] + q[0] * w, p[1] + q[1] * w]; });
    const W0 = 10 + 6 * stars[path[0]].mag, HL = 30 / pathLen(spine);
    // a skull wider than the neck, the neck swelling into the body, the body tapering to a whip of a tail
    const bodyW = t => W0 * 0.7 * Math.pow(1 - t, 0.75) * (0.93 + 0.07 * Math.sin(t * 40)) + 0.35;
    const wid = t => t < HL ? W0 * (0.32 + 0.68 * Math.sin(Math.min(1, t / (HL * 0.55)) * Math.PI / 2)) : t < HL * 1.4 ? lerp(W0, W0 * 0.42, smooth((t - HL) / (HL * 0.4))) : t < HL * 2.4 ? lerp(W0 * 0.42, bodyW(t), smooth((t - HL * 1.4) / HL)) : bodyW(t);
    const L = [], R = [], NN = [];
    for (let i = 0; i < n; i++) { const q = nrm(i), w = wid(i / (n - 1)); NN.push(q); L.push([spine[i][0] + q[0] * w, spine[i][1] + q[1] * w]); R.push([spine[i][0] - q[0] * w, spine[i][1] - q[1] * w]); }
    // fins: the branches of the tree that leave the spine
    const fin = [];
    for (const [a, b] of edges) {
      if (onPath.has(a) === onPath.has(b)) continue;
      const base = onPath.has(a) ? stars[a] : stars[b], tip = onPath.has(a) ? stars[b] : stars[a];
      let k = 0, bd = 1e9; spine.forEach((p, i) => { const d = (p[0] - base.x) ** 2 + (p[1] - base.y) ** 2; if (d < bd) { bd = d; k = i; } });
      const ang = Math.atan2(tip.y - spine[k][1], tip.x - spine[k][0]), len = Math.min(70, Math.hypot(tip.x - spine[k][0], tip.y - spine[k][1]) * 0.8);
      const rays = 6; for (let j = 0; j < rays; j++) { const s = j / (rays - 1), a2 = ang + (s - 0.5) * 0.9, i0 = Math.min(n - 1, k + Math.round((s - 0.5) * 8)); fin.push(dCurve([spine[i0], polar(spine[i0][0], spine[i0][1], len * (0.5 + 0.1 * Math.sin(s * 3)), a2 + 0.12), polar(spine[i0][0], spine[i0][1], len * (0.75 + 0.25 * Math.sin(s * Math.PI)), a2)])); }
      const edge = []; for (let j = 0; j <= 12; j++) { const s = j / 12, a2 = ang + (s - 0.5) * 0.9; edge.push(polar(spine[Math.min(n - 1, k + Math.round((s - 0.5) * 8))][0], spine[Math.min(n - 1, k + Math.round((s - 0.5) * 8))][1], len * (0.75 + 0.25 * Math.sin(s * Math.PI)) * (1 - 0.08 * (j % 2)), a2)); }
      fin.push(dCurve(edge));
    }
    P.stroke(fin.join(''), hair * 1.1, { o: 0.85 });
    const body = dCurve(L, false, 0.5) + 'L' + R[n - 1].map(f2).join(' ') + curveSegs(R.slice().reverse()) + 'Z';
    P.flush(); P.fill(body, { color: 'paper' });
    // cross-contours: arcs across the body, bowed toward the tail; full on the shaded flank, broken on the lit one
    const hx = [], hx2 = [], hx3 = [], belly = [];
    for (let i = 3; i < n - 2; i += 1) {
      const t = i / (n - 1), q = NN[i], w = wid(t), lit = clamp(0.5 + 0.5 * (q[0] * -0.6 + q[1] * -0.8));          // left flank (+q) faces the light by this much
      const back = [spine[i][0] - (spine[i + 1][0] - spine[i - 1][0]) * 0.9, spine[i][1] - (spine[i + 1][1] - spine[i - 1][1]) * 0.9];
      const arc = s => [lerp(spine[i][0], back[0], 1 - s * s) + q[0] * w * s, lerp(spine[i][1], back[1], 1 - s * s) + q[1] * w * s];
      if (lod > 1 || i % 2 === 0) {
        const from = -0.96, to = 0.96 - 1.4 * lit * (i % 3 ? 1 : 0.4);                                              // the lit flank stays white
        if (to > from + 0.1) { const seg = []; for (let k = 0; k <= 6; k++) seg.push(arc(lerp(from, to, k / 6))); (i % 4 === 0 ? hx2 : hx).push(dCurve(seg)); }
        if (to < 0.75 && i % 2 === 0) { const seg = []; for (let k = 0; k <= 3; k++) seg.push(arc(lerp(0.74, 0.96, k / 3))); hx3.push(dCurve(seg)); }   // flicks at the lit edge
      }
      if (lod > 1 && i % 2 === 0) belly.push(arc(-0.55));
    }
    P.stroke(hx.join(''), hair * 0.8, { o: 0.95 }); P.stroke(hx2.join(''), hair * 1.5); P.stroke(hx3.join(''), hair * 0.6, { o: 0.75 });
    if (belly.length > 2) P.stroke(dCurve(belly), hair, { o: 0.8 });
    P.fill(dSwell(L, t => 0.25 + 1.1 * clamp(-(NN[Math.round(t * (n - 1))][0] * -0.6 + NN[Math.round(t * (n - 1))][1] * -0.8) + 0.25)));
    P.fill(dSwell(R, t => 0.25 + 1.1 * clamp((NN[Math.round(t * (n - 1))][0] * -0.6 + NN[Math.round(t * (n - 1))][1] * -0.8) + 0.25)));
    // the head: eye, jaw line, and a tongue that tastes the next star
    const hi = Math.max(2, Math.round(HL * 0.62 * (n - 1))), h1 = spine[hi], hq = NN[hi], hdir = Math.atan2(spine[0][1] - spine[4][1], spine[0][0] - spine[4][0]);
    const eye = [h1[0] + hq[0] * W0 * 0.35, h1[1] + hq[1] * W0 * 0.35];
    P.fill(dCircle(eye[0], eye[1], 2.2), { color: 'paper' }); P.stroke(dCircle(eye[0], eye[1], 2.2), hair * 1.4); P.fill(dCircle(eye[0] + 0.4, eye[1], 1));
    const jaw = []; for (let k = 0; k <= 8; k++) { const t = k / 8; jaw.push(polar(lerp(spine[0][0], h1[0], t), lerp(spine[0][1], h1[1], t), W0 * 0.15 * Math.sin(t * Math.PI) - W0 * 0.1 * t, hdir - Math.PI / 2)); }
    P.stroke(dCurve(jaw), hair * 1.6);
    const tg = polar(spine[0][0], spine[0][1], 12, hdir);
    P.stroke(dCurve([spine[0], polar(spine[0][0], spine[0][1], 7, hdir + 0.15), tg]) + dLine(tg[0], tg[1], ...polar(tg[0], tg[1], 5, hdir + 0.5)) + dLine(tg[0], tg[1], ...polar(tg[0], tg[1], 5, hdir - 0.5)), hair * 1.4, { color: 'accent' });
    // its shadow on the sky: a few long strokes of horizontal ruling under the coils
    if (lod > 1) { const sh = []; for (let i = 6; i < n - 4; i += 3) { const p = R[i]; if (NN[i][1] < -0.2) sh.push(dLine(p[0] - 3, p[1] + 3, p[0] + 6, p[1] + 3)); } P.stroke(sh.join(''), hair * 0.7, { o: 0.6 }); }
  }

  if (lod > 0) frame();
  // the name, lettered on an arc across the top
  if (lod > 1 && o.labels) {
    P.textArc(sky.name.toUpperCase(), cx, cy0, r0 + 56, Math.PI / 2, { size: 19, font: 'caps', ls: 9, o: 0.5, inside: true });
    sky.neighbours.slice(0, 4).forEach((nm, i) => {
      const side = i % 2 ? 1 : -1, y = 150 + Math.floor(i / 2) * 250 + (hash(nm) % 60);
      P.text(nm.toUpperCase(), side < 0 ? m0 + 12 : m1 - 12, y, { size: 7, font: 'sc', ls: 2.5, o: 0.55, rot: side * Math.PI / 2, anchor: 'middle' });
    });
  }
  P.flush();

  // field stars
  const fld = sky.field.map(s => { const hv = hash(s.id); return proj(uOf(s.t), 0.06 + ((hv >>> 6) % 880) / 1000); }).filter(p => p[0] > m0 + 6 && p[0] < m1 - 6 && p[1] > m0 + 6 && p[1] < m1 - 6);
  if (lod > 0) P.dots(fld, 1.5, { o: 0.75 });

  // constellation lines, stopping short of the stars
  const ln = [];
  for (const [a, b] of edges) { const A1 = stars[a], B1 = stars[b], d = Math.hypot(B1.x - A1.x, B1.y - A1.y), g1 = 5 + 7 * A1.mag, g2 = 5 + 7 * B1.mag; if (d > g1 + g2 + 2) ln.push(dLine(lerp(A1.x, B1.x, g1 / d), lerp(A1.y, B1.y, g1 / d), lerp(A1.x, B1.x, 1 - g2 / d), lerp(A1.y, B1.y, 1 - g2 / d))); }
  P.stroke(ln.join(''), lod < 1 ? 1.2 : 0.5, { color: lod < 1 ? 'ink' : 'accent' });

  // the stars themselves
  stars.forEach((s, i) => {
    const R = 2.2 + 8.5 * s.mag, cls = s.mag > 0.72 ? 1 : s.mag > 0.5 ? 2 : s.mag > 0.32 ? 3 : s.mag > 0.18 ? 4 : 5;
    if (lod < 1) { if (i < N) P.fill(dCircle(s.x, s.y, 9 + 20 * s.mag)); return; }
    if (s.kind === 'discovery') {                                                // a nebula
      const rr = rng(hash(s.id)), st = []; for (let k = 0; k < 16 + 50 * s.mag; k++) { const a = rr() * TAU, d = Math.pow(rr(), 0.7) * R * 1.5; st.push([s.x + Math.cos(a) * d * 1.3, s.y + Math.sin(a) * d * 0.8]); }
      P.dots(st, 0.8); P.stroke(dEllipse(s.x, s.y, R * 2.1, R * 1.35, 0), hair, { dash: s.doubtful ? '0.2 2' : '2 1.5', o: 0.8 });
      if (s.doubtful && lod > 1) P.text('E.D.', s.x + R * 2.1 + 3, s.y + 2, { size: 6, font: 'fell', italic: true, anchor: 'start', o: 0.8 });
      return;
    }
    const rays = cls === 1 ? 8 : cls === 2 ? 6 : cls === 3 ? 5 : 0;
    if (rays) {
      const pts = []; for (let k = 0; k < rays * 2; k++) pts.push(polar(s.x, s.y, k % 2 ? R * (cls === 3 ? 0.42 : 0.3) : R, -Math.PI / 2 + k * Math.PI / rays));
      P.fill(dPoly(pts, true), { color: 'paper' });
      if (s.own) { P.stroke(dPoly(pts, true), mid); P.fill(dCircle(s.x, s.y, R * 0.14)); } else { P.fill(dPoly(pts, true)); if (cls < 3) P.fill(dCircle(s.x, s.y, R * 0.16), { color: 'paper' }); }
    } else if (cls === 4) { P.fill(dCircle(s.x, s.y, R), { color: 'paper' }); P.stroke(dCircle(s.x, s.y, R * 0.8), mid); if (!s.own) P.fill(dCircle(s.x, s.y, R * 0.34)); }
    else { if (s.own) { P.fill(dCircle(s.x, s.y, 2), { color: 'paper' }); P.stroke(dCircle(s.x, s.y, 1.6), hair); } else P.fill(dCircle(s.x, s.y, 1.7)); }
    if (lod > 1 && o.labels && i < 16) {
      const left = s.x > S * 0.68, dx = (R + 3.5) * (left ? -1 : 1);
      if (i < GREEK.length && i < N) P.text(GREEK[i], s.x - dx * 0.95, s.y - R * 0.5 - 1, { size: 9.5, font: 'serif', italic: true, anchor: left ? 'start' : 'end' });
      if (i < 9) P.text(s.label.length > 26 ? s.label.slice(0, 25) + '…' : s.label, s.x + dx, s.y + 2.6, { size: 7.6, font: 'fell', italic: true, anchor: left ? 'end' : 'start', halo: 2.2 });
    }
  });
  return P.end();
}

const SHOW = ['m-whiteness', 'm-blank', 'm-doubt', 'm-salt', 'm-memory-art', 'm-theuth', 'm-lighthouse', 'm-fathers'];
export const meta = {
  id: 'constellation', n: 'III', title: 'Constellations', kicker: 'A motif as a figure in the atlas',
  blurb: 'Each of the thirty-eight motifs is a constellation: every book, chapter, memory and discovery that carries it is a star, placed by when it entered the archive and by whose it is. The figure engraved over them is a sea-serpent — the monster of the empty quarter of the chart — laid along the longest path of their spanning tree, its head at the lucida. It asserts no more than the tree does.',
  legend: [
    ['across', 'the year the thing entered the archive, 2011 → 2026'],
    ['down', 'whose it is: her memories high, her chapters across the middle, books low'],
    ['magnitude', 'work: her annotations in it · chapter: words · memory: length · discovery: the agent’s own strength'],
    ['solid star', 'a book'], ['open star', 'her own hand'], ['stippled nebula', 'a discovery; dotted and marked E.D. if she dismissed it'],
    ['red lines', 'minimum spanning tree of the thirteen brightest — a mnemonic, not a claim'],
    ['serpent', 'laid along the longest path through that tree from the lucida: its head is the brightest star, its length the reach of the motif; cross-contours thicken on the flank away from the light'],
    ['fins', 'the tree’s other branches, where they leave the spine'],
    ['dash-dot meridian', 'the year the motif first appears in her notes'],
    ['names in the border', 'neighbouring motifs'],
    ['small dots', 'single annotations and quoted passages'],
  ],
  box: [S, S],
  styles: ['atlas'],
  controls: [{ key: 'figure', label: 'figure', type: 'check', value: true }, { key: 'grid', label: 'grid', type: 'check', value: true }, { key: 'labels', label: 'lettering', type: 'check', value: true }],
  items: A => A.motifs.map(m => ({ id: m.id, label: m.name })),
  data: (A, id) => skyOf(A, A.get(id) || A.motifs[0]),
  plate: A => ({ cols: 4, capH: 22, gap: 10, cells: SHOW.map(id => ({ item: id, caption: A.get(id).name })) }),
};

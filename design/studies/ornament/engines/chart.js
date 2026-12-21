// chart.js — the hydrographer's language: coast, hachures, isobaths, soundings, a rose with its rhumbs,
// and a tidal curve, all drawn from a field of points and a series of dates.
// draw(target, { title, points:[{x,y,w}], features, doubtful, series }, options)
import { pen, opts, rng, hash, TAU, lerp, clamp, dCircle, dLine, dPoly, dCurve, dArc, dRect, dSwell, contours, polar, resample, noise, f2 } from '../lib/core.js';

const W = 900, H = 600;

export function chartOf(A, id) {
  const g = A._ornGraph || (A._ornGraph = A.makeGraph({ nodes: 1500, seed: 1 }));
  const ci = id === 'archive' ? -1 : g.clusters.findIndex(c => c.motif === id || c.id === id);
  const nodes = ci < 0 ? g.nodes : g.nodes.filter(n => n.cluster === ci);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const n of nodes) { x0 = Math.min(x0, n.x); x1 = Math.max(x1, n.x); y0 = Math.min(y0, n.y); y1 = Math.max(y1, n.y); }
  const nx = n => (n.x - x0) / (x1 - x0 || 1), ny = n => (n.y - y0) / (y1 - y0 || 1);
  const points = nodes.map(n => ({ x: nx(n), y: ny(n), w: 0.35 + n.weight }));
  let features, doubtful, series, title, sub;
  if (ci < 0) {
    features = g.clusters.map(c => ({ x: (c.x - x0) / (x1 - x0), y: (c.y - y0) / (y1 - y0), name: c.name, size: c.size })).sort((a, b) => b.size - a.size);
    doubtful = A.discoveries.filter(d => d.status === 'dismissed').map(d => { const n = g.nodes.find(q => q.id === d.id); return n ? { x: nx(n), y: ny(n), label: 'E.D.' } : null; }).filter(Boolean);
    const m = new Map(); for (const e of A.timeline()) { if (e.date < '2011-01') continue; const k = e.date.slice(0, 7); m.set(k, (m.get(k) || 0) + 1); }
    series = []; for (let y = 2011; y <= 2026; y++) for (let q = 1; q <= 12; q++) series.push({ t: y + (q - 1) / 12, n: m.get(y + '-' + String(q).padStart(2, '0')) || 0 });
    title = 'The Archive'; sub = `${nodes.length} positions · ${g.clusters.length} grounds`;
  } else {
    const top = nodes.slice().sort((a, b) => b.degree - a.degree);
    features = top.filter(n => n.type === 'work' || n.type === 'motif' || n.type === 'scene').slice(0, 9).map(n => ({ x: nx(n), y: ny(n), name: n.label.length > 26 ? n.label.slice(0, 25) + '…' : n.label, size: n.degree }));
    doubtful = nodes.filter(n => n.type === 'hypothesis' || n.type === 'discovery').slice(0, 5).map((n, i) => ({ x: nx(n), y: ny(n), label: n.ref && (A.get(n.ref) || {}).status === 'dismissed' ? 'E.D.' : i % 2 ? 'P.D.' : 'Rep. ' + n.year }));
    const by = {}; for (const n of nodes) by[n.year] = (by[n.year] || 0) + 1;
    series = []; for (let y = 2011; y <= 2026; y++) series.push({ t: y + 0.5, n: by[y] || 0 });
    title = g.clusters[ci].name; sub = `${nodes.length} positions`;
  }
  return { id, title, sub, points, features, doubtful, series };
}

export function draw(target, d, options) {
  const o = opts(options, { style: 'admiralty', rhumbs: true, tide: true });
  const P = pen(target, { ...o, width: W, height: H });
  const lod = P.lod, hair = 0.3, r = rng(hash(d.id) + (o.seed | 0)), nz = noise(hash(d.id));
  const fr = { x: 26, y: 26, w: W - 52, h: H - 52 }, tideH = o.tide && lod > 0 ? 92 : 0;
  const mx = fr.x + 40, my = fr.y + 36, mw = fr.w - 80, mh = fr.h - 72 - tideH;
  // the field: a sum of small hills, one per point
  const cs = lod < 1 ? 16 : 6, cols = Math.ceil(fr.w / cs) + 1, rows = Math.ceil((fr.h - tideH) / cs) + 1, f = new Float32Array(cols * rows), sig = 20, R = Math.ceil(sig * 3 / cs);
  for (const p of d.points) {
    const px = mx + p.x * mw - fr.x, py = my + p.y * mh - fr.y, ci = Math.round(px / cs), cj = Math.round(py / cs);
    for (let j = Math.max(0, cj - R); j <= Math.min(rows - 1, cj + R); j++) for (let i = Math.max(0, ci - R); i <= Math.min(cols - 1, ci + R); i++) { const dx = i * cs - px, dy = j * cs - py; f[j * cols + i] += p.w * Math.exp(-(dx * dx + dy * dy) / (2 * sig * sig)); }
  }
  const srt = Float32Array.from(f).sort(), ref = srt[Math.floor(srt.length * 0.985)] || 1;
  for (let i = 0; i < f.length; i++) f[i] = f[i] / ref + 0.012 * nz(i % cols * 0.2, Math.floor(i / cols) * 0.2);
  const at = (x, y) => { const gx = clamp((x - fr.x) / cs, 0, cols - 1.001), gy = clamp((y - fr.y) / cs, 0, rows - 1.001), i = Math.floor(gx), j = Math.floor(gy), u = gx - i, v = gy - j; return lerp(lerp(f[j * cols + i], f[j * cols + i + 1], u), lerp(f[(j + 1) * cols + i], f[(j + 1) * cols + i + 1], u), v); };
  const LAND = 0.34, line = lv => contours(f, cols, rows, lv).filter(l => l.length > 5).map(l => l.map(p => [fr.x + p[0] * cs, fr.y + p[1] * cs]));
  const coast = line(LAND);
  if (lod < 1) { for (const c of coast) P.stroke(dCurve(c), 26); return P.end(); }

  // rose: set in the emptiest water
  let rose = null;
  for (let j = 14; j < rows - 14; j += 3) for (let i = 16; i < cols - 16; i += 3) { let m = 0; for (let q = 0; q < 8; q++) m = Math.max(m, f[(j + Math.round(11 * Math.sin(q * TAU / 8))) * cols + i + Math.round(11 * Math.cos(q * TAU / 8))]); m = Math.max(m, f[j * cols + i]); if (!rose || m < rose[2]) rose = [fr.x + i * cs, fr.y + j * cs, m]; }
  rose = rose || [W * 0.7, H * 0.3, 0];
  if (o.rhumbs) { const rh = []; for (let k = 0; k < 32; k++) { const a = k * TAU / 32, cx = Math.cos(a), sy = Math.sin(a); let t = 1e9; if (cx > 1e-6) t = Math.min(t, (fr.x + fr.w - rose[0]) / cx); if (cx < -1e-6) t = Math.min(t, (fr.x - rose[0]) / cx); if (sy > 1e-6) t = Math.min(t, (fr.y + fr.h - rose[1]) / sy); if (sy < -1e-6) t = Math.min(t, (fr.y - rose[1]) / sy); rh.push(dLine(rose[0], rose[1], rose[0] + cx * t, rose[1] + sy * t)); } P.stroke(rh.join(''), 0.25, { o: 0.32 }); }

  // isobaths, each depth with its own line symbol
  const depths = [[0.2, '0.3 2.1', 0.6], [0.11, '4 1.6 0.3 1.6', 0.45], [0.055, '7 2.4', 0.4], [0.022, null, 0.28]];
  for (const [lv, dash, w] of depths) P.stroke(line(lv).map(l => dCurve(l)).join(''), w, dash ? { dash, o: 0.9 } : { o: 0.6 });
  // sand: stipple between the coast and the first line
  const sand = []; for (let k = 0; k < 2600; k++) { const x = fr.x + 8 + r() * (fr.w - 16), y = fr.y + 8 + r() * (fr.h - tideH - 16), v = at(x, y); if (v < LAND && v > 0.2 + r() * 0.1) sand.push([x, y]); }
  P.dots(sand, 0.7, { o: 0.8 });
  // land: coast line, shore hachures, form lines with hill hachures
  P.flush();
  for (const c of coast) P.fill(dCurve(c, true), { color: 'paper' });
  const hach = [], grad = (x, y) => { const e = 2.5, gx = at(x + e, y) - at(x - e, y), gy = at(x, y + e) - at(x, y - e), l = Math.hypot(gx, gy) || 1; return [gx / l, gy / l, l]; };
  for (const c of coast) {
    P.stroke(dCurve(c, true), 0.95);
    const pts = resample(c, Math.max(8, Math.round(c.length * cs / 2.2)));
    for (let i = 0; i < pts.length; i++) { const [gx, gy] = grad(pts[i][0], pts[i][1]), len = 2.2 + 2.6 * Math.abs(Math.sin(i * 0.37)) + (i % 5 === 0 ? 2 : 0); hach.push(dLine(pts[i][0] + gx * 0.8, pts[i][1] + gy * 0.8, pts[i][0] + gx * len, pts[i][1] + gy * len)); }
  }
  for (const lv of [0.6, 0.9, 1.3]) for (const c of line(lv)) {
    const pts = resample(c, Math.max(8, Math.round(c.length * cs / 3)));
    for (let i = 0; i < pts.length; i++) { const [gx, gy, gl] = grad(pts[i][0], pts[i][1]), len = clamp(0.05 / (gl + 0.004), 2.5, 9); hach.push(dLine(pts[i][0] - gx * 0.5, pts[i][1] - gy * 0.5, pts[i][0] - gx * len, pts[i][1] - gy * len)); }
  }
  P.stroke(hach.join(''), hair, { o: 0.9 });

  // soundings: the less there is, the deeper
  if (lod > 1) {
    const step = 30;
    for (let y = fr.y + 20; y < fr.y + fr.h - tideH - 12; y += step) for (let x = fr.x + 22; x < fr.x + fr.w - 16; x += step) {
      const sx = x + (r() - 0.5) * step * 0.7, sy = y + (r() - 0.5) * step * 0.7, v = at(sx, sy);
      if (v >= LAND * 0.92 || Math.hypot(sx - rose[0], sy - rose[1]) < 52) continue;
      const fath = Math.round(-10 * Math.log(Math.max(v, 0.0008) / LAND));
      if (fath > 45 && r() < 0.55) continue;
      P.text(String(fath), sx, sy + 2, { size: fath > 30 ? 5.6 : 6.4, font: 'fell', italic: true, o: fath > 30 ? 0.6 : 0.85 });
    }
  }
  // names
  if (lod > 1) {
    (d.features || []).slice(0, 14).forEach((ft, i) => {
      const x = mx + ft.x * mw, y = my + ft.y * mh, land = at(x, y) > LAND;
      if (y > fr.y + fr.h - tideH - 14) return;
      P.text(land ? ft.name.toUpperCase() : ft.name, x, y - (land ? 9 : 0), { size: land ? (i < 4 ? 8.4 : 6.8) : 8, font: land ? 'sc' : 'fell', italic: !land, ls: land ? 1.6 : 0, color: 'ink', halo: 2.6 });
    });
    for (const q of d.doubtful || []) {
      const x = mx + q.x * mw, y = my + q.y * mh; if (y > fr.y + fr.h - tideH - 16) continue;
      P.stroke(dCircle(x, y, 7), 0.5, { dash: '0.3 1.9', color: 'accent' }); P.dots([[x, y]], 1.3, { color: 'accent' });
      P.text(q.label, x + 10, y + 2.4, { size: 6.6, font: 'fell', italic: true, anchor: 'start', color: 'accent' });
    }
  }
  // the rose
  P.flush();
  { const [cx, cy] = rose, R0 = 40; P.fill(dCircle(cx, cy, R0 + 5), { color: 'paper', o: 0.86 });
    P.stroke(dCircle(cx, cy, R0), 0.5); P.stroke(dCircle(cx, cy, R0 + 4), 0.8); P.stroke(dCircle(cx, cy, R0 * 0.5), hair);
    const tk = []; for (let k = 0; k < 72; k++) { const a = k * TAU / 72; tk.push(dLine(...polar(cx, cy, R0, a), ...polar(cx, cy, R0 + (k % 9 === 0 ? 4 : 2.2), a))); } P.stroke(tk.join(''), hair);
    for (const [n, len, wd] of [[16, R0 * 0.52, 0.1], [8, R0 * 0.74, 0.16], [4, R0 * 0.98, 0.2]]) for (let k = 0; k < n; k++) {
      if (n > 4 && k % 2 === 0 && n !== 4) { if (n === 8 && k % 2 === 0) continue; if (n === 16 && k % 2 === 0) continue; }
      const a = -Math.PI / 2 + k * TAU / n, tip = polar(cx, cy, len, a), l = polar(cx, cy, len * wd * 1.6, a - Math.PI / 2 * 0.9 - 0.4), rt = polar(cx, cy, len * wd * 1.6, a + Math.PI / 2 * 0.9 + 0.4);
      P.fill(dPoly([[cx, cy], l, tip], true), { color: 'paper' }); P.fill(dPoly([[cx, cy], rt, tip], true)); P.stroke(dPoly([[cx, cy], l, tip, rt], true), hair);
    }
    const nt = polar(cx, cy, R0 + 13, -Math.PI / 2); P.fill(dSwell([[nt[0], nt[1] + 7], [nt[0], nt[1]], [nt[0], nt[1] - 7]], t => 4.4 * Math.sin(Math.PI * Math.pow(t, 0.7)), true));
    P.stroke(`M${f2(nt[0] - 5)} ${f2(nt[1] + 5)}q5 -6 0 -9M${f2(nt[0] + 5)} ${f2(nt[1] + 5)}q-5 -6 0 -9M${f2(nt[0] - 5)} ${f2(nt[1] + 6)}h10`, 0.6);
  }
  // tidal curve
  if (tideH) {
    const ty = fr.y + fr.h - tideH, tx0 = fr.x + 46, tx1 = fr.x + fr.w - 20, base = ty + tideH - 20, top = ty + 22, S = d.series, mxn = Math.max(1, ...S.map(s => s.n));
    P.flush(); P.fill(dRect(fr.x, ty, fr.w, tideH), { color: 'paper' }); P.stroke(dLine(fr.x, ty, fr.x + fr.w, ty), 0.8); P.stroke(dLine(fr.x, ty + 2.4, fr.x + fr.w, ty + 2.4), hair);
    const sm = S.map((s, i) => { let a = 0, wt = 0; for (let q = -2; q <= 2; q++) if (S[i + q]) { const k = 3 - Math.abs(q); a += S[i + q].n * k; wt += k; } return a / wt; });
    const X = t => lerp(tx0, tx1, (t - 2011) / 16), Y = n => lerp(base, top, n / (mxn * 0.72));
    const pts = S.map((s, i) => [X(s.t), Math.max(top - 6, Y(sm[i]))]), mean = sm.reduce((a, b) => a + b, 0) / sm.length;
    const hat = []; for (let x = tx0; x <= tx1; x += 2.2) { const u = (x - tx0) / (tx1 - tx0) * (pts.length - 1), i = Math.min(pts.length - 2, Math.floor(u)), y = lerp(pts[i][1], pts[i + 1][1], u - i); if (y < Y(mean) - 0.6) hat.push(dLine(x, y + 0.8, x, Y(mean))); }
    P.stroke(hat.join(''), hair, { o: 0.75 }); P.stroke(dCurve(pts), 0.9);
    P.stroke(dLine(tx0, Y(mean), tx1, Y(mean)), 0.4, { dash: '5 2' }); P.stroke(dLine(tx0, base, tx1, base) + dLine(tx0, base, tx0, top - 4), 0.5);
    const yt = []; for (let y = 2011; y <= 2027; y++) yt.push(dLine(X(y), base, X(y), base + 3.5)); P.stroke(yt.join(''), 0.5);
    if (lod > 1) {
      for (let y = 2011; y <= 2026; y++) P.text(String(y), X(y + 0.5), base + 11, { size: 6.4, font: 'fell', o: 0.85 });
      P.text('M.S.L.', tx0 - 5, Y(mean) + 2.2, { size: 6, font: 'fell', italic: true, anchor: 'end' });
      P.text('TIDAL CURVE', tx0 + 4, ty + 14, { size: 6.6, font: 'sc', ls: 2.2, anchor: 'start' }); P.text(S.length > 20 ? 'things entered in the archive, month by month' : 'positions entered, year by year', tx0 + 78, ty + 14, { size: 7.4, font: 'fell', italic: true, anchor: 'start' });
      let hi = 0; sm.forEach((v, i) => { if (v > sm[hi]) hi = i; }); P.text('H.W. ' + Math.floor(S[hi].t), pts[hi][0], pts[hi][1] - 4, { size: 6.2, font: 'fell', italic: true });
    }
  }
  // neatline and graduated border
  P.flush();
  P.fill(`M0 0H${W}V${H}H0ZM${fr.x} ${fr.y}V${fr.y + fr.h}H${fr.x + fr.w}V${fr.y}Z`, { color: 'paper', rule: 'evenodd' });
  P.stroke(dRect(fr.x, fr.y, fr.w, fr.h), 0.9); P.stroke(dRect(fr.x - 7, fr.y - 7, fr.w + 14, fr.h + 14), hair); P.stroke(dRect(fr.x - 11, fr.y - 11, fr.w + 22, fr.h + 22), 1.5);
  const seg = [], n = 60; for (let i = 0; i < n; i += 2) { const a = fr.x + i * fr.w / n, b = fr.y + i * fr.h / n; seg.push(`M${f2(a)} ${fr.y - 3.5}h${f2(fr.w / n)}M${f2(a + fr.w / n)} ${fr.y + fr.h + 3.5}h${f2(fr.w / n)}M${fr.x - 3.5} ${f2(b + fr.h / n)}v${f2(fr.h / n)}M${fr.x + fr.w + 3.5} ${f2(b)}v${f2(fr.h / n)}`); }
  P.stroke(seg.join(''), 2.4, { cap: 'butt' });
  // title, in the emptiest corner of the sheet
  if (lod > 1) {
    let best = null; for (const [cx, cy] of [[fr.x + 130, fr.y + 46], [fr.x + fr.w - 130, fr.y + 46], [fr.x + 130, fr.y + fr.h - tideH - 44], [fr.x + fr.w - 130, fr.y + fr.h - tideH - 44]]) { let m = 0; for (let q = -3; q <= 3; q++) m = Math.max(m, at(cx + q * 30, cy), at(cx + q * 30, cy + 16)); m += Math.hypot(cx - rose[0], cy - rose[1]) < 150 ? 1 : 0; if (!best || m < best[2]) best = [cx, cy, m]; }
    const [cx, cy] = best; P.fill(dRect(cx - 118, cy - 24, 236, 52), { color: 'paper', o: 0.88 });
    P.text(d.title.toUpperCase(), cx, cy - 4, { size: 15, font: 'caps', ls: 4 });
    P.fill(dSwell([[cx - 70, cy + 4], [cx, cy + 4], [cx + 70, cy + 4]], t => 0.2 + 1.8 * Math.pow(Math.sin(Math.PI * t), 2), false));
    P.text((d.sub ? d.sub + ' · ' : '') + 'soundings in fathoms', cx, cy + 18, { size: 7.6, font: 'fell', italic: true });
  }
  return P.end();
}

export const meta = {
  id: 'chart', n: 'IX', title: 'Chart language', kicker: 'Soundings of the archive',
  blurb: 'She was a map cataloguer and her correspondent compiled Admiralty charts, so the archive is entitled to be sounded. A point for everything in a cluster of the graph; a hill of density on each; then the hydrographer’s whole vocabulary applied without metaphor — including the abbreviations for what is reported but not confirmed.',
  legend: [
    ['land', 'where the density of things passes a threshold; the coast is that contour'],
    ['shore & hill hachures', 'run down the gradient; longer where the ground is flatter'],
    ['dotted, dash-dot, dashed, fine lines', 'isobaths at four falling densities'],
    ['stipple', 'the shallows between coast and first line'],
    ['soundings', 'fathoms = 10 × −ln(density ÷ coast density), on a jittered grid'],
    ['capitals / italics', 'names on land / names lying in water (the heaviest nodes)'],
    ['red, dotted ring', 'E.D. a dismissed discovery · P.D. a hypothesis · Rep. year: reported by an agent, unconfirmed'],
    ['rose and rhumbs', 'set in the emptiest water; thirty-two lines'],
    ['tidal curve', 'things entered per month (the archive) or per year (a ground); M.S.L. = the mean; hatched above it'],
  ],
  box: [W, H],
  styles: ['admiralty'],
  controls: [{ key: 'rhumbs', label: 'rhumbs', type: 'check', value: true }, { key: 'tide', label: 'tide', type: 'check', value: true }],
  items: A => { const g = A._ornGraph || (A._ornGraph = A.makeGraph({ nodes: 1500, seed: 1 })); return [{ id: 'archive', label: 'the whole archive' }].concat(g.clusters.map(c => ({ id: c.motif || c.id, label: c.name }))); },
  data: (A, id) => chartOf(A, id),
  plate: A => { const g = A._ornGraph || (A._ornGraph = A.makeGraph({ nodes: 1500, seed: 1 })); const cl = g.clusters.slice().sort((a, b) => b.size - a.size);
    return { cols: 3, rows: 3, capH: 0, gap: 12, cells: [{ item: 'archive', span: [2, 2] }, ...cl.slice(0, 5).map(c => ({ item: c.motif || c.id }))] }; },
  icon: A => ({ item: 'archive' }),
};

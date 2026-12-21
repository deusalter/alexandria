// radiolaria.js — a skeleton computed from a work. Five body plans, one grammar.
// draw(target, body | work, options)
import { pen, opts, rng, hash, TAU, lerp, clamp, map, dCircle, dEllipse, dArc, dLine, dPoly, dCurve, dSwell, dRect, taper, belly, polar, rot } from '../lib/core.js';

const PLAN = {
  novel: 'sphere', drama: 'sphere', travel: 'sphere',
  poetry: 'bell', scripture: 'bell', art: 'bell',
  essays: 'disc', criticism: 'disc', 'natural history': 'disc', 'history of science': 'disc', reference: 'disc',
  philosophy: 'star', theology: 'star', 'memory arts': 'star',
  letters: 'navicula', journal: 'navicula', cartography: 'navicula', archive: 'navicula',
};

// Corpus work (or manuscript) → the abstract body the engine draws.
export function bodyOf(w) {
  if (w.plan) return w;
  if (w.chapters) {                                   // a manuscript: parts are the symmetry
    const done = w.chapters.filter(c => c.status === 'revised' || c.status === 'drafted').length;
    return { id: w.id, label: w.title, plan: w.kind === 'essays' ? 'disc' : 'sphere', order: clamp(w.parts.length || w.chapters.length, 2, 12),
      shells: clamp(Math.round(w.chapters.length / 6), 1, 5), size: map(Math.log(w.words), 9, 12, 0.3, 1), pores: clamp(w.repo.commits / 600), spine: 0.35,
      fork: false, barbs: w.characters.length % 5, extra: 1, complete: done / w.chapters.length, broken: false, open: false, nucleus: true };
  }
  const age = 2026 - w.year;
  return {
    id: w.id, label: w.short,
    plan: PLAN[w.kind] || 'sphere',
    order: clamp(w.motifs.length, 2, 9),
    shells: clamp(1 + w.timesRead, 1, 5),
    size: map(Math.log(w.pages), Math.log(48), Math.log(1700), 0.12, 1),
    pores: map(Math.sqrt(w.annotationCount), 1.7, 14.6, 0, 1),
    spine: map(Math.log(age + 6), Math.log(10), Math.log(2740), 0.12, 1),
    fork: !!w.translator,
    barbs: Math.min(5, w.passages ? w.passages.length : 0),
    extra: clamp(w.subjects.length - 2, 0, 2),
    complete: w.status === 'reference' ? 1 : w.progress,
    broken: w.status === 'abandoned',
    open: w.status === 'reference',
    nucleus: !!(w.anchorTexts && w.anchorTexts.length),
  };
}

// The unread remainder of a book is drawn as a pale, complete underdrawing clipped to the part not
// yet built — so every specimen is a whole body, and an unfinished one is visibly unfinished.
export function draw(target, data, options) {
  const o = opts(options, { style: 'tone' });
  const b = bodyOf(data);
  const P = pen(target, { ...o, width: 200, height: 200 });
  const ghost = b.complete < 0.995 && !b.broken && P.lod > 0;
  const clip = body(P, { ...b, ghosted: ghost }, o);
  if (ghost && clip) P.group({ o: P.dark ? 0.34 : 0.3, clip }, () => body(P, { ...b, complete: 1, ghosted: false }, { ...o, style: 'line' }));
  return P.end();
}

function body(P, b, o) {
  const r = rng(hash(b.id) + (o.seed | 0));
  let unbuilt = null;
  const C = 100, lod = P.lod;
  const tone = o.style !== 'line';
  const R = lerp(38, 60, b.size) * (b.plan === 'star' ? 0.66 : b.plan === 'bell' ? 0.9 : b.plan === 'navicula' ? 1.15 : 1);
  const SL = lerp(8, 98 - R, b.spine * (b.plan === 'star' ? 1 : 0.9));          // spine length
  const hair = 0.28, mid = 0.5, heavy = 0.8;
  const a0 = -Math.PI / 2 + (b.plan === 'sphere' || b.plan === 'star' ? 0 : 0);
  const built = b.complete >= 0.995 ? TAU : TAU * Math.max(0.04, b.complete);
  const inBuilt = ang => { const d = ((ang - a0) % TAU + TAU) % TAU; return d <= built + 1e-6; };
  const promise = !b.broken && !b.ghosted;
  if (built < TAU) unbuilt = 'M100 100' + dArc(C, C, 160, a0 + built, a0 + TAU, false) + 'Z';                           // unbuilt part is drawn dotted (still to be read) unless abandoned
  const dash = '0.2 1.7';

  // a spine: tapering three-bladed needle, optionally forked, barbed
  const spine = (x0, y0, ang, len, w = 2.1, major = true) => {
    const tip = [x0 + len * Math.cos(ang), y0 + len * Math.sin(ang)];
    const nx = -Math.sin(ang), ny = Math.cos(ang);
    if (b.fork && major && lod > 0) {
      const sp = polar(x0, y0, len * 0.62, ang);
      P.fill(dSwell([[x0, y0], sp], taper(w, w * 0.45), false));
      for (const s of [-1, 1]) {
        const t2 = polar(sp[0], sp[1], len * 0.42, ang + s * 0.3);
        P.fill(dSwell([sp, polar(sp[0], sp[1], len * 0.2, ang + s * 0.42), t2], taper(w * 0.5, 0.05)));
      }
    } else {
      P.fill(dSwell([[x0, y0], tip], taper(w, 0.05), false));
    }
    if (lod > 1 && major) P.stroke(dLine(x0 - nx * w * 0.9, y0 - ny * w * 0.9, x0 + nx * w * 0.9, y0 + ny * w * 0.9), hair);
    if (lod > 0 && major) for (let i = 0; i < b.barbs; i++) {
      const t = 0.22 + i * 0.11, p = polar(x0, y0, len * t, ang), bl = (1 - t) * 3.6 + 0.8;
      for (const s of [-1, 1]) P.stroke(dLine(p[0], p[1], p[0] + (Math.cos(ang) * 0.55 + nx * s) * bl, p[1] + (Math.sin(ang) * 0.55 + ny * s) * bl), hair);
    }
  };
  // a ring of foreshortened pores on a sphere of radius rs seen pole-on
  const lattice = (rs, rings, alpha, wgt) => {
    const pitch = rs * (Math.PI / 2) / rings, dLit = [], dMid = [], dDeep = [];
    for (let j = 0; j <= rings; j++) {
      const th = (j / rings) * (Math.PI / 2) * 0.955, rho = rs * Math.sin(th), cf = Math.cos(th);
      const m = j === 0 ? 1 : b.order * Math.max(1, Math.round(4 * rings * Math.sin(th) / b.order));
      const rr = 0.43 * pitch * cf, rt = j === 0 ? 0.43 * pitch : Math.min(0.43 * pitch, 0.43 * TAU * rho / m);
      if (rr < P.px * 0.35) continue;
      for (let q = 0; q < m; q++) {
        const ph = a0 + (q + (j % 2) * 0.5) * TAU / m + (r() - 0.5) * 0.02;
        if (j > 0 && !inBuilt(ph)) continue;
        const x = C + rho * Math.cos(ph), y = C + rho * Math.sin(ph);
        const el = dEllipse(x, y, rr, rt, ph);
        const sh = (Math.cos(ph - 0.9) * Math.sin(th) + 1) / 2;       // light from upper left
        (sh > 0.72 ? dDeep : sh > 0.42 ? dMid : dLit).push(el);
      }
    }
    const all = dLit.join('') + dMid.join('') + dDeep.join('');
    if (tone) { P.fill(dLit.join(''), { o: 0.05 * alpha }); P.fill(dMid.join(''), { o: 0.14 * alpha }); P.fill(dDeep.join(''), { o: 0.3 * alpha }); }
    P.stroke(all, wgt, { o: alpha });
  };
  const rim = (rs, w, o2 = 1) => {
    if (built >= TAU) { P.stroke(dCircle(C, C, rs), w, { o: o2 }); return; }
    P.stroke(dArc(C, C, rs, a0, a0 + built), w, { o: o2 });
    if (promise) P.stroke(dArc(C, C, rs, a0 + built, a0 + TAU), 0.5, { dash, o: 0.8 });
    else if (b.broken && lod > 0) for (const e of [a0, a0 + built]) for (let i = 0; i < 3; i++) { const p = polar(C, C, rs, e); P.stroke(dLine(p[0], p[1], p[0] + r.f(-3, 3), p[1] + r.f(-3, 3)), hair); }
  };

  if (b.plan === 'sphere') {
    const rings = lod < 1 ? 0 : Math.round(lerp(3, lod > 1 ? 8 : 5, b.pores));
    const radii = [1, 0.6, 0.38, 0.23, 0.13].slice(0, b.open ? 1 : b.shells);
    const core = R * radii[radii.length - 1];
    for (let i = 0; i < b.order; i++) {                                           // beams and spines
      const ang = a0 + i * TAU / b.order;
      if (!inBuilt(ang) && !promise) continue;
      const ghost = !inBuilt(ang);
      if (ghost) { P.stroke(dLine(...polar(C, C, R, ang), ...polar(C, C, R + SL, ang)), 0.5, { dash }); continue; }
      if (radii.length > 1 && lod > 0) P.stroke(dLine(...polar(C, C, core, ang), ...polar(C, C, R, ang)), mid, { o: 0.75 });
      spine(...polar(C, C, R * 0.99, ang), ang, SL, lerp(1.6, 3, b.size));
      for (let e = 1; e <= b.extra; e++) {
        const a2 = ang + e * TAU / b.order / (b.extra + 1);
        if (inBuilt(a2)) spine(...polar(C, C, R, a2), a2, SL * (b.extra === 2 ? 0.34 : 0.46), 1.1, false);
      }
    }
    for (let s = radii.length - 1; s >= 1; s--) {                                 // medullary shells, inside out
      const rs = R * radii[s];
      if (lod > 1 && rings) lattice(rs, Math.max(1, Math.round(rings * radii[s] * 1.15)), 0.6, hair);
      P.stroke(dCircle(C, C, rs), s === 1 ? mid : hair, { o: 0.9 });
    }
    if (rings) lattice(R, rings, 1, hair);
    rim(R, heavy); if (lod > 1) rim(R * 0.955, hair, 0.8);
    if (b.nucleus) P.fill(dCircle(C, C, Math.max(1.6, core * 0.45))); else if (lod > 0) P.stroke(dCircle(C, C, Math.max(1.2, core * 0.4)), mid);
  }

  else if (b.plan === 'bell') {
    const segs = b.shells, Hh = R * 2.05, top = C - Hh * 0.56, maxW = R * 0.9;
    // half-width profile: cephalis, then swelling segments with strictures between
    const bounds = [0]; for (let s = 1; s <= segs; s++) bounds.push(Math.pow(s / segs, 0.8));
    const wAt = t => {
      let s = 0; while (s < segs - 1 && t > bounds[s + 1]) s++;
      const u = clamp((t - bounds[s]) / (bounds[s + 1] - bounds[s]));
      const wide = maxW * (0.3 + 0.7 * Math.pow((s + 1) / segs, 0.75)), prev = s === 0 ? 0 : maxW * (0.3 + 0.7 * Math.pow(s / segs, 0.75));
      const base = lerp(prev * 0.92, wide, Math.sin(u * Math.PI / 2));
      return s === 0 ? wide * Math.sqrt(clamp(1 - (1 - u) * (1 - u))) * (segs === 1 ? 1 : 1) : base * (1 - 0.08 * Math.pow(1 - Math.sin(u * Math.PI), 6));
    };
    const tEnd = b.complete >= 0.995 ? 1 : Math.max(0.08, b.complete);
    unbuilt = tEnd < 1 ? dRect(0, top + tEnd * Hh, 200, 200) : null;
    const prof = (s, t0, t1) => { const p = []; for (let i = 0; i <= 40; i++) { const t = lerp(t0, t1, i / 40); p.push([C + s * wAt(t), top + t * Hh]); } return p; };
    // apical horn and feet
    spine(C, top + 1, -Math.PI / 2 + (r() - 0.5) * 0.12, SL * 0.8, lerp(1.6, 2.8, b.size));
    if (b.extra && lod > 0) spine(C + 3, top + 3, -Math.PI / 2 + 0.55, SL * 0.3, 1.1, false);
    if (tEnd >= 1 || promise) for (let i = 0; i < b.order; i++) {
      const al = (i + 0.5) / b.order * TAU, fx = C + wAt(1) * Math.cos(al), fy = top + Hh + wAt(1) * 0.16 * Math.sin(al);
      const out = Math.cos(al) * 0.6, len = SL * (0.75 + 0.2 * Math.sin(al));
      const pts = [[fx, fy], [fx + out * len * 0.35, fy + len * 0.5], [fx + out * len * 0.5, fy + len]];
      if (tEnd < 1) P.stroke(dCurve(pts), 0.5, { dash });
      else { P.fill(dSwell(pts, taper(Math.sin(al) > 0 ? 2 : 1.3, 0.05))); if (b.fork && lod > 0) P.stroke(dLine(pts[1][0], pts[1][1], pts[1][0] + out * len * 0.5, pts[1][1] + len * 0.2), hair); }
    }
    // pores, row by row round the visible half
    const rows = lod < 1 ? 0 : Math.round(lerp(7, lod > 1 ? 22 : 11, b.pores));
    const lit = [], dk = [], md = [];
    for (let j = 1; j < rows; j++) {
      const t = (j + 0.5) / rows; if (t > tEnd) break;
      const w = wAt(t), a = Hh / rows * 0.36, m = Math.max(1, Math.round(w * Math.PI / (Hh / rows) * 0.9));
      for (let q = 0; q < m; q++) {
        const ps = -Math.PI / 2 + (q + 0.5 + (j % 2) * 0.5) * Math.PI / m; if (ps > Math.PI / 2 - 0.08) continue;
        const cx = Math.cos(ps); if (a * cx < P.px * 0.35) continue;
        const el = dEllipse(C + w * Math.sin(ps), top + t * Hh, a * cx, a, 0);
        (Math.sin(ps) > 0.45 ? dk : Math.sin(ps) > -0.2 ? md : lit).push(el);
      }
    }
    if (tone) { P.fill(lit.join(''), { o: 0.05 }); P.fill(md.join(''), { o: 0.13 }); P.fill(dk.join(''), { o: 0.3 }); }
    P.stroke(lit.join('') + md.join('') + dk.join(''), hair);
    for (const s of [-1, 1]) {
      P.stroke(dCurve(prof(s, 0, tEnd)), heavy);
      if (tEnd < 1 && promise) P.stroke(dCurve(prof(s, tEnd, 1)), 0.5, { dash });
    }
    if (lod > 0) for (let s = 1; s < segs; s++) if (bounds[s] < tEnd) {            // strictures
      const y = top + bounds[s] * Hh, w = wAt(bounds[s]);
      P.stroke(`M${C - w} ${y}Q${C} ${y + w * 0.3} ${C + w} ${y}`, mid);
    }
    if (tEnd >= 1) { P.stroke(dEllipse(C, top + Hh, wAt(1), wAt(1) * 0.16, 0), mid); }
    if (b.nucleus) P.fill(dCircle(C, top + Hh * bounds[1] * 0.5, 1.8));
  }

  else if (b.plan === 'disc') {
    // a polygonal valve (Triceratium and kin): as many corners as the order
    const zones = b.open ? 1 : b.shells, kk = Math.min(0.42, (1 - Math.cos(Math.PI / b.order)) * 0.7);
    const rad = ph => R * 1.08 * (1 - kk * (1 - Math.cos(b.order * (ph - a0))) / 2);
    const ring = (s, f0 = 0, f1 = 1) => { const p = [], n = 96; for (let i = Math.ceil(f0 * n); i <= Math.floor(f1 * n); i++) { const ph = a0 + i / n * TAU; p.push(polar(C, C, rad(ph) * s, ph)); } return p; };
    const bf = built / TAU;
    // areolae in concentric rows that follow the outline, growing toward the margin
    const ringsN = lod < 1 ? 0 : Math.round(lerp(5, lod > 1 ? 15 : 7, b.pores)), sizes = [[], [], [], []];
    for (let j = 2; j < ringsN; j++) {
      const s = 0.93 * j / ringsN, m = Math.round(j * lerp(5.2, 6.4, b.pores)) ;
      for (let q2 = 0; q2 < m; q2++) {
        const ph = a0 + (q2 + (j % 2) * 0.5) / m * TAU; if (!inBuilt(ph)) continue;
        const lit = (Math.cos(ph - 0.9) + 1) / 2;
        sizes[Math.min(3, Math.floor(j / ringsN * 3 + lit * 1.3))].push(polar(C, C, rad(ph) * s, ph));
      }
    }
    const ds = Math.min(4.2, R * 0.93 / Math.max(5, ringsN));
    sizes.forEach((pts, i) => P.dots(pts, ds * (0.3 + i * 0.13), { floor: true }));
    if (lod > 1) for (let i = 0; i < b.order * 2; i++) {                             // fine radial ribs
      const ang = a0 + i * TAU / b.order / 2; if (inBuilt(ang)) P.stroke(dLine(...polar(C, C, R * 0.2, ang), ...polar(C, C, rad(ang) * 0.93, ang)), hair, { o: i % 2 ? 0.45 : 0.9 });
    }
    for (let z = 1; z < zones; z++) { const s = 1 - z * 0.7 / zones; P.stroke(dCurve(ring(s, 0, bf), bf >= 1), z % 2 ? hair : mid); }
    for (let i = 0; i < b.order; i++) {                                           // corner processes
      const ang = a0 + i * TAU / b.order;
      if (!inBuilt(ang)) continue;
      const pc = polar(C, C, rad(ang) * 0.84, ang);
      if (lod > 0) { P.flush(); P.fill(dCircle(pc[0], pc[1], R * 0.075), { color: 'paper' }); P.stroke(dCircle(pc[0], pc[1], R * 0.075), mid); if (lod > 1) P.fill(dCircle(pc[0], pc[1], R * 0.028)); }
      spine(...polar(C, C, rad(ang), ang), ang, Math.min(SL * 0.5, 26), 1.9);
      for (let e = 1; e <= b.extra; e++) { const a2 = ang + e * TAU / b.order / (b.extra + 1); if (inBuilt(a2)) spine(...polar(C, C, rad(a2), a2), a2, Math.min(SL * 0.16, 8), 0.9, false); }
    }
    if (lod > 1) { const fr = [], n = Math.round(R * 3.4); for (let i = 0; i < n; i++) { const ang = a0 + i * TAU / n; if (inBuilt(ang)) fr.push(dLine(...polar(C, C, rad(ang) * 0.94, ang), ...polar(C, C, rad(ang), ang))); } P.stroke(fr.join(''), hair, { o: 0.85 }); }
    P.stroke(dCurve(ring(1, 0, bf), bf >= 1), heavy);
    if (bf < 1 && promise) P.stroke(dCurve(ring(1, bf, 1)), 0.5, { dash });
    if (lod > 0) P.stroke(dCurve(ring(0.94, 0, bf), bf >= 1), hair);
    // central rosette
    const cr = R * 0.17;
    if (lod > 0) for (let i = 0; i < b.order; i++) { const ang = a0 + (i + 0.5) * TAU / b.order; P.stroke(dEllipse(...polar(C, C, cr * 0.55, ang), cr * 0.45, cr * 0.22, ang), hair); }
    if (b.nucleus) P.fill(dCircle(C, C, cr * 0.28)); else P.stroke(dCircle(C, C, cr * 0.2), hair);
  }

  else if (b.plan === 'star') {
    const n = b.order, hv = hash(b.id + "*"), tilt = a0 + (n % 2 ? 0 : TAU / n / 2) + (hv % 2 ? Math.PI : 0), sagV = 0.6 + (hv % 7) * 0.05;
    const shells = b.open ? 1 : b.shells;
    // foreshortened spines behind
    if (lod > 0) for (let i = 0; i < n; i++) {
      const ang = tilt + (i + 0.5) * TAU / n; if (!inBuilt(ang)) continue;
      P.fill(dSwell([polar(C, C, R * 0.2, ang), polar(C, C, R + SL * 0.25, ang), polar(C, C, R + SL * 0.5, ang)], belly(1.7, 0.2)), { o: 0.55 });
    }
    // lattice shells: concave polygons hung between the spines
    for (let s = 0; s < shells; s++) {
      const rs = R * (1 - s * 0.74 / shells), sag = sagV - 0.05 * s, pts = [];
      for (let i = 0; i < n; i++) {
        const a1 = tilt + i * TAU / n, a2 = a1 + TAU / n;
        if (!inBuilt(a1) || !inBuilt(a2 - 0.001)) { if (promise && s === 0) P.stroke(dCurve([polar(C, C, rs, a1), polar(C, C, rs * sag, (a1 + a2) / 2), polar(C, C, rs, a2)]), 0.5, { dash }); continue; }
        const seg = [polar(C, C, rs, a1), polar(C, C, rs * sag, (a1 + a2) / 2), polar(C, C, rs, a2)];
        P.stroke(dCurve(seg), s === 0 ? heavy : mid);
        if (lod > 1 && s === 0) {                                                   // pores along the outer plate
          P.stroke(dCurve([polar(C, C, rs * 0.86, a1), polar(C, C, rs * sag * 0.84, (a1 + a2) / 2), polar(C, C, rs * 0.86, a2)]), hair);
          const m = Math.round(lerp(3, 9, b.pores));
          for (let q = 1; q < m; q++) { const u = q / m, aa = lerp(a1, a2, u), rr = rs * (1 - (1 - sag) * Math.sin(u * Math.PI)) * 0.93; P.stroke(dEllipse(...polar(C, C, rr, aa), rs * 0.045, rs * 0.3 / m, aa), hair); if (tone) P.fill(dEllipse(...polar(C, C, rr, aa), rs * 0.045, rs * 0.3 / m, aa), { o: 0.18 }); }
        }
      }
    }
    for (let i = 0; i < n; i++) {                                                 // the great spines: four-bladed, leaf-swelled
      const ang = tilt + i * TAU / n;
      if (!inBuilt(ang)) { if (promise) P.stroke(dLine(...polar(C, C, R * 0.2, ang), ...polar(C, C, R + SL, ang)), 0.5, { dash }); continue; }
      const pts = [polar(C, C, 1, ang), polar(C, C, R * 0.6, ang), polar(C, C, R + SL * 0.5, ang), polar(C, C, R + SL, ang)];
      P.fill(dSwell(pts, t => 0.6 + 4.4 * lerp(0.6, 1, b.size) * Math.sin(Math.PI * Math.pow(t, 0.7)) * (1 - t * 0.55)));
      if (lod > 1) P.stroke(dLine(...pts[0], ...pts[3]), hair, { color: 'paper' });
      if (b.fork && lod > 0) for (const sg of [-1, 1]) P.stroke(dLine(...polar(C, C, R + SL * 0.72, ang), ...polar(C, C, R + SL * 0.95, ang + sg * 0.09)), mid);
      if (lod > 0) for (let q = 0; q < b.barbs; q++) { const rr = R + SL * (0.15 + q * 0.12), p = polar(C, C, rr, ang), l = 2.6; P.stroke(dLine(p[0] - Math.sin(ang) * l, p[1] + Math.cos(ang) * l, p[0] + Math.sin(ang) * l, p[1] - Math.cos(ang) * l), hair); }
    }
    const cr = R * 0.2; P.flush();
    P.fill(dCircle(C, C, cr), { color: 'paper' }); P.stroke(dCircle(C, C, cr), mid);
    if (b.nucleus) P.fill(dCircle(C, C, cr * 0.45)); else if (lod > 0) { const st = []; for (let i = 0; i < 14; i++) st.push(polar(C, C, cr * 0.7 * Math.sqrt(r()), r() * TAU)); P.dots(st, 0.6); }
  }

  else {                                                                         // navicula: a pennate valve
    const Lh = Math.min(92, R * 1.5), Wd = lerp(9, 22, b.size) * (1 + 0.06 * b.order), ang = (hash(b.id) % 5 - 2) * 0.16 - Math.PI / 2;
    const und = b.order > 2 ? b.order : 0;                                         // undulations of the margin
    const half = u => Wd * Math.pow(Math.sin(Math.PI * clamp(u, 0, 1)), 0.62) * (1 + (und ? 0.11 * Math.cos(u * Math.PI * und * 2 / 2) * Math.sin(Math.PI * u) : 0));
    const T = p => rot([C + p[0], C + p[1]], ang, C, C);
    const uEnd = b.complete >= 0.995 ? 1 : Math.max(0.06, b.complete);
    unbuilt = uEnd < 1 ? dPoly([T([(uEnd * 2 - 1) * Lh, -120]), T([140, -120]), T([140, 120]), T([(uEnd * 2 - 1) * Lh, 120])], true) : null;
    const edge = (s, u0, u1, k = 1) => { const p = []; for (let i = 0; i <= 48; i++) { const u = lerp(u0, u1, i / 48); p.push(T([(u * 2 - 1) * Lh, s * half(u) * k])); } return p; };
    // striae
    const nS = lod < 1 ? 0 : Math.round(lerp(18, lod > 1 ? 86 : 30, b.pores)), st = [];
    for (let i = 1; i < nS; i++) {
      const u = i / nS; if (u > uEnd) break; const x = (u * 2 - 1) * Lh, h = half(u), lean = (u - 0.5) * 3.2;
      if (h < 2) continue;
      const gap = Math.abs(u - 0.5) < 0.035 ? 0.55 : 0.13;
      for (const s of [-1, 1]) st.push(dLine(...T([x + lean * gap * h * 0.3, s * gap * h]), ...T([x + lean * h * 0.3, s * h * 0.97])));
    }
    P.stroke(st.join(''), hair);
    for (const s of [-1, 1]) {
      P.stroke(dCurve(edge(s, 0, uEnd)), heavy);
      if (uEnd < 1 && promise) P.stroke(dCurve(edge(s, uEnd, 1)), 0.5, { dash });
      if (lod > 0) for (let z = 1; z < b.shells; z++) P.stroke(dCurve(edge(s, 0.04 * z, Math.min(uEnd, 1 - 0.04 * z), 1 - z * 0.2)), hair);
    }
    // raphe with central nodule and hooked ends
    const e1 = Math.min(uEnd, 0.94) * 2 - 1;
    P.stroke(dCurve([T([-Lh * 0.9, -2]), T([-Lh * 0.94, 0]), T([-Lh * 0.5, 0.4]), T([-3.2, 0])]), mid);
    if (e1 > 0.06) P.stroke(dCurve([T([3.2, 0]), T([Lh * e1 * 0.5, -0.4]), T([Lh * e1, 0]), ...(uEnd >= 1 ? [T([Lh * 0.9, 2])] : [])]), mid);
    const c0 = T([0, 0]); if (b.nucleus) P.fill(dCircle(c0[0], c0[1], 2)); else P.stroke(dCircle(c0[0], c0[1], 1.7), mid);
    // terminal setae
    const sl = SL * 0.45; spine(...T([-Lh, 0]), ang + Math.PI, sl, 1.4); if (uEnd >= 1) spine(...T([Lh, 0]), ang, sl, 1.4);
  }
  return unbuilt;
}

export const meta = {
  id: 'radiolaria', n: 'I', title: 'Radiolaria', kicker: 'A skeleton for every book',
  blurb: 'Each of the eighty-nine works in the library grows one siliceous test. Nothing in it is chosen: the plan, the symmetry, the shells, the lattice and the spines are read off the catalogue record, so a book can be recognised by its body, and an unread book is visibly unfinished.',
  legend: [
    ['body plan', 'kind — novel: lattice sphere · poetry, scripture: bell · essays, natural history, reference: disc · philosophy, memory arts: star · letters, journals, charts: pennate valve'],
    ['symmetry order', 'motifs the work carries (2–9)'],
    ['shells', 'times read, plus one (to five)'],
    ['diameter', 'pages, on a log scale'],
    ['fineness of lattice', 'her annotations in it (square root)'],
    ['length of spines', 'age of the work'],
    ['forked spines', 'read in translation'],
    ['barbs', 'passages quoted in the archive'],
    ['by-spines', 'subjects beyond two'],
    ['solid nucleus', 'a full text is held'],
    ['dotted remainder', 'the part not yet read; absent if abandoned'],
  ],
  box: [200, 200],
  styles: ['tone', 'line'],
  items: A => A.works.map(w => ({ id: w.id, label: w.short })).concat(A.manuscripts.map(m => ({ id: m.id, label: m.title + ' (ms)' }))),
  data: (A, id) => A.get(id) || A.works[0],
  plate: A => ({ cols: 13, capH: 15, cells: A.works.map((w, i) => ({ item: w.id, caption: w.short, n: i + 1 })) }),
};

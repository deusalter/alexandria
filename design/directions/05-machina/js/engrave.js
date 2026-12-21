/* engrave.js — the engraving kit.
   Everything on a plate is generated here as vector line: hatching that follows form,
   tone built from line, swelling burin strokes, lettering fitted to arcs, section cuts.
   Angles are degrees, 0 = east, clockwise (screen y is down); "up" is -90. */
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const D = Math.PI / 180;
  const E = {};
  let uid = 0;

  E.el = function (tag, attrs, kids) {
    const n = document.createElementNS(NS, tag);
    if (attrs) for (const k in attrs) { if (attrs[k] != null) n.setAttribute(k, attrs[k]); }
    if (kids != null) (Array.isArray(kids) ? kids : [kids]).forEach((c) => { if (c != null) n.append(c); });
    return n;
  };
  E.h = function (tag, attrs, html) {
    const n = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      if (attrs[k] == null) continue;
      if (k === 'class') n.className = attrs[k]; else if (k === 'text') n.textContent = attrs[k]; else n.setAttribute(k, attrs[k]);
    }
    if (html != null) { if (typeof html === 'string') n.innerHTML = html; else (Array.isArray(html) ? html : [html]).forEach((c) => c != null && n.append(c)); }
    return n;
  };
  E.id = (p) => (p || 'e') + '-' + (++uid);
  const f = (x) => (Math.round(x * 100) / 100);
  E.f = f;
  E.pt = (cx, cy, r, a) => [cx + r * Math.cos(a * D), cy + r * Math.sin(a * D)];

  E.arc = function (cx, cy, r, a0, a1) {
    const [x0, y0] = E.pt(cx, cy, r, a0), [x1, y1] = E.pt(cx, cy, r, a1);
    const large = Math.abs(a1 - a0) > 180 ? 1 : 0, sweep = a1 > a0 ? 1 : 0;
    return `M${f(x0)} ${f(y0)}A${f(r)} ${f(r)} 0 ${large} ${sweep} ${f(x1)} ${f(y1)}`;
  };
  E.sector = function (cx, cy, r0, r1, a0, a1) {
    const [x0, y0] = E.pt(cx, cy, r1, a0), [x1, y1] = E.pt(cx, cy, r1, a1);
    const [x2, y2] = E.pt(cx, cy, r0, a1), [x3, y3] = E.pt(cx, cy, r0, a0);
    const large = Math.abs(a1 - a0) > 180 ? 1 : 0;
    return `M${f(x0)} ${f(y0)}A${f(r1)} ${f(r1)} 0 ${large} 1 ${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}A${f(r0)} ${f(r0)} 0 ${large} 0 ${f(x3)} ${f(y3)}Z`;
  };
  /* radial ticks along an arc */
  E.ticks = function (cx, cy, r, a0, a1, step, len, major, majorLen) {
    let d = ''; let i = 0;
    for (let a = a0; a <= a1 + 1e-6; a += step, i++) {
      const L = (major && i % major === 0) ? (majorLen || len * 2) : len;
      const [x0, y0] = E.pt(cx, cy, r, a), [x1, y1] = E.pt(cx, cy, r + L, a);
      d += `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`;
    }
    return d;
  };
  /* hatching that follows a ring: radial strokes */
  E.radialHatch = function (cx, cy, r0, r1, a0, a1, step) {
    let d = '';
    for (let a = a0 + step / 2; a < a1; a += step) {
      const [x0, y0] = E.pt(cx, cy, r0, a), [x1, y1] = E.pt(cx, cy, r1, a);
      d += `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`;
    }
    return d;
  };
  /* hatching that follows a ring: concentric strokes */
  E.arcHatch = function (cx, cy, r0, r1, a0, a1, step) {
    let d = '';
    for (let r = r0 + step / 2; r < r1; r += step) d += E.arc(cx, cy, r, a0, a1);
    return d;
  };
  /* straight parallel lines covering a rect at an angle (clip it yourself) */
  E.lineHatch = function (x, y, w, h, angle, gap, phase) {
    const cx = x + w / 2, cy = y + h / 2, R = Math.hypot(w, h) / 2 + gap;
    const ca = Math.cos(angle * D), sa = Math.sin(angle * D);
    let d = '';
    for (let t = -R + (phase || 0); t <= R; t += gap) {
      const px = cx - sa * t, py = cy + ca * t;
      d += `M${f(px - ca * R)} ${f(py - sa * R)}L${f(px + ca * R)} ${f(py + sa * R)}`;
    }
    return d;
  };
  /* lines of a hatch clipped to a rectangle analytically (no clipPath needed) */
  E.rectHatch = function (x, y, w, h, angle, gap) {
    const a = ((angle % 180) + 180) % 180;
    let d = '';
    if (a === 0) { for (let yy = y + gap / 2; yy < y + h; yy += gap) d += `M${f(x)} ${f(yy)}H${f(x + w)}`; return d; }
    if (a === 90) { for (let xx = x + gap / 2; xx < x + w; xx += gap) d += `M${f(xx)} ${f(y)}V${f(y + h)}`; return d; }
    const t = Math.tan(a * D); // dy/dx
    const step = gap / Math.abs(Math.cos(a * D));
    // lines y = t (x - x0) + y ; parametrise by the intercept on the top edge extended
    const span = h / Math.abs(t);
    for (let x0 = x - span + (step / 2); x0 < x + w + span; x0 += step) {
      // intersect with rect
      let xa = x0, ya = y, xb = x0 + h / t, yb = y + h;
      if (xa > xb) { const tx = xa, ty = ya; xa = xb; ya = yb; xb = tx; yb = ty; }
      if (xb < x || xa > x + w) continue;
      if (xa < x) { ya = ya + (x - xa) * t; xa = x; }
      if (xb > x + w) { yb = yb - (xb - (x + w)) * t; xb = x + w; }
      d += `M${f(xa)} ${f(ya)}L${f(xb)} ${f(yb)}`;
    }
    return d;
  };
  /* a burin stroke: filled outline of a polyline that swells through its middle */
  E.swell = function (pts, wMax, wMin) {
    wMin = wMin == null ? 0.15 : wMin;
    const n = pts.length; if (n < 2) return '';
    const L = [], R = [];
    let total = 0; const acc = [0];
    for (let i = 1; i < n; i++) { total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); acc.push(total); }
    for (let i = 0; i < n; i++) {
      const p = pts[i], a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      let dx = b[0] - a[0], dy = b[1] - a[1]; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
      const t = acc[i] / (total || 1);
      const w = (wMin + (wMax - wMin) * Math.sin(Math.PI * t)) / 2;
      L.push([p[0] - dy * w, p[1] + dx * w]); R.push([p[0] + dy * w, p[1] - dx * w]);
    }
    return 'M' + L.map((p) => f(p[0]) + ' ' + f(p[1])).join('L') + 'L' + R.reverse().map((p) => f(p[0]) + ' ' + f(p[1])).join('L') + 'Z';
  };
  E.swellLine = function (x0, y0, x1, y1, wMax, wMin) {
    const pts = []; for (let i = 0; i <= 12; i++) pts.push([x0 + (x1 - x0) * i / 12, y0 + (y1 - y0) * i / 12]);
    return E.swell(pts, wMax, wMin);
  };
  E.swellArc = function (cx, cy, r, a0, a1, wMax, wMin) {
    const pts = []; const n = Math.max(8, Math.ceil(Math.abs(a1 - a0) / 3));
    for (let i = 0; i <= n; i++) pts.push(E.pt(cx, cy, r, a0 + (a1 - a0) * i / n));
    return E.swell(pts, wMax, wMin);
  };

  /* Lettering on an arc. The text reads left-to-right; `inward` puts the feet of the letters toward the
     centre (text along the top of a circle), outward for the bottom. `fit` stretches the Junicode width
     axis and the tracking so the word fills its arc, as an engraver lays letters out to a span. */
  E.textArc = function (parent, o) {
    const id = E.id('arc');
    const top = o.side !== 'bottom';
    const a0 = Math.min(o.a0, o.a1), a1 = Math.max(o.a0, o.a1);
    const d = top ? E.arc(o.cx, o.cy, o.r, a0, a1) : E.arc(o.cx, o.cy, o.r, a1, a0);
    const path = E.el('path', { id, d, fill: 'none', stroke: 'none' });
    const tp = E.el('textPath', { href: '#' + id, startOffset: o.anchor === 'start' ? '0%' : o.anchor === 'end' ? '100%' : '50%' });
    tp.textContent = o.text;
    const t = E.el('text', { class: o.cls || 'lt', 'text-anchor': o.anchor === 'start' ? 'start' : o.anchor === 'end' ? 'end' : 'middle' }, tp);
    if (o.style) t.setAttribute('style', o.style);
    if (o.fit) {
      const len = Math.abs(a1 - a0) * D * o.r;
      t.setAttribute('textLength', f(len * (o.fit === true ? 0.92 : o.fit)));
      tp.setAttribute('textLength', f(len * (o.fit === true ? 0.92 : o.fit)));
      tp.setAttribute('lengthAdjust', 'spacing');
    }
    parent.append(path, t);
    return t;
  };
  /* radial lettering: text written along a radius, reading outward (or inward on the left half) */
  E.textRadial = function (parent, o) {
    const [x, y] = E.pt(o.cx, o.cy, o.r, o.a);
    let rot = o.a; let anchor = o.anchor || 'start';
    const flip = o.flip != null ? o.flip : (Math.cos(o.a * D) < -1e-6);
    if (flip) { rot += 180; anchor = anchor === 'start' ? 'end' : anchor === 'end' ? 'start' : anchor; }
    const t = E.el('text', { class: o.cls || 'lt', x: f(x), y: f(y), transform: `rotate(${f(rot)} ${f(x)} ${f(y)})`, 'text-anchor': anchor, 'dominant-baseline': 'central' });
    t.textContent = o.text;
    if (o.style) t.setAttribute('style', o.style);
    parent.append(t);
    return t;
  };

  /* A banderole: a ribbon with forked ends, lettered along its curve. */
  E.banderole = function (parent, x, y, w, h, text, cls) {
    const g = E.el('g', { class: 'banderole' });
    const sag = h * 0.35;
    const top = `M${x} ${y}Q${x + w / 2} ${y - sag} ${x + w} ${y}`;
    const bot = `M${x} ${y + h}Q${x + w / 2} ${y + h - sag} ${x + w} ${y + h}`;
    const forkL = `M${x} ${y}l${-h * 0.7} ${h * 0.15}l${h * 0.4} ${h * 0.35}l${-h * 0.4} ${h * 0.5}L${x} ${y + h}`;
    const forkR = `M${x + w} ${y}l${h * 0.7} ${h * 0.15}l${-h * 0.4} ${h * 0.35}l${h * 0.4} ${h * 0.5}L${x + w} ${y + h}`;
    g.append(E.el('path', { d: top + bot + forkL + forkR, class: 'ln' }));
    const id = E.id('bd');
    g.append(E.el('path', { id, d: `M${x + 6} ${y + h * 0.68}Q${x + w / 2} ${y + h * 0.68 - sag} ${x + w - 6} ${y + h * 0.68}`, fill: 'none' }));
    const tp = E.el('textPath', { href: '#' + id, startOffset: '50%' }); tp.textContent = text;
    g.append(E.el('text', { class: cls || 'lt', 'text-anchor': 'middle' }, tp));
    parent.append(g);
    return g;
  };

  /* A section cut: the 45-degree hatch a draughtsman lays on a cut face, as a band along a line. */
  E.cutBand = function (x, y, w, h, gap) { return E.rectHatch(x, y, w, h, -45, gap || 4); };

  /* --- Tinctures (Petra Sancta, 1638): colour said in line. Returns a <g> filling a rect. --- */
  E.TINCT = { ines: 'gules', human: 'gules', claude: 'azure', codex: 'or', antigravity: 'vert', book: 'argent', correspondent: 'sable' };
  E.tinctFill = function (who, x, y, w, h, gap) {
    gap = gap || 4;
    const t = E.TINCT[who] || who;
    const g = E.el('g', { class: 'tinct t-' + t });
    if (t === 'gules' || t === 'sable') g.append(E.el('path', { d: E.rectHatch(x, y, w, h, 90, gap), class: 'hx' }));
    else if (t === 'azure') g.append(E.el('path', { d: E.rectHatch(x, y, w, h, 0, gap), class: 'hx' }));
    else if (t === 'vert') g.append(E.el('path', { d: E.rectHatch(x, y, w, h, 45, gap), class: 'hx' }));
    else if (t === 'or') {
      let d = ''; let row = 0;
      for (let yy = y + gap / 2; yy < y + h; yy += gap * 0.9, row++)
        for (let xx = x + gap / 2 + (row % 2 ? gap / 2 : 0); xx < x + w; xx += gap) d += `M${f(xx)} ${f(yy)}h0.01`;
      g.append(E.el('path', { d, class: 'hd' }));
    }
    return g;
  };

  /* --- The three emblems, round two: three engraved mechanisms with weight, after the mockups.
     Claude, the Prism: one ray in, a fan out; it refracts what it is given.
     Codex, the Linkage: a four-bar pantograph on a bed; it copies, and it steps on an escapement.
     Antigravity, the Orrery: a globe on a stand with an eccentric body; fast at perigee, slow at apogee.
     Every one stands on a ground with an engraved cast shadow (light from the upper left), its volumes modelled in
     its own tincture's hatch (azure level lines, or dots, vert diagonals), outlines cut with a swelling burin.
     Small sizes drop the fine hatch and thicken what is left. Returns { node, tick(t, active) }. viewBox -50..50. --- */
  E.emblem = function (agent, size) {
    const svg = E.el('svg', { viewBox: '-50 -50 100 100', width: size, height: size, class: 'emblem em-' + agent, 'aria-label': agent });
    let tick = () => {};
    const k = Math.max(1, Math.min(3.6, 64 / (size || 64)));   // px-per-unit compensation: small emblems get fewer, heavier lines
    const big = size >= 90, mid = size >= 40;
    svg.style.setProperty('--k', k.toFixed(2));
    const sw = (pts, w, w0) => E.el('path', { d: E.swell(pts, w * k, (w0 == null ? 0.35 : w0) * k), class: 'body' });
    const ground = (x0, x1, y, sh) => { // a ground line and a cast shadow to the lower right
      const g = E.el('g');
      g.append(E.el('path', { d: E.swellLine(x0, y, x1, y, 2.2 * k, 0.4 * k), class: 'body' }));
      const n = big ? 4 : mid ? 3 : 1; let d = '';
      for (let i = 0; i < n; i++) { const yy = y + (2.6 + i * 2.4) * Math.min(k, 1.8); d += `M${f(sh[0] + i * 3)} ${f(yy)}H${f(sh[1] - i * 5)}`; }
      g.append(E.el('path', { d, class: 'hx', style: 'stroke-width:' + f(0.7 * k) }));
      return g;
    };
    if (agent === 'claude') {
      const A = [0, -34], B = [-31, 22], C = [31, 22];
      const body = E.el('g');
      /* the dark face (left of the edge to the eye) in dense level lines; the lit face in sparse ones */
      const gap = big ? 2.2 : mid ? 3.6 : 6.5; let dD = '', dL = '';
      for (let y = A[1] + 3; y < B[1] - 1; y += gap) {
        const hw = 31 * (y - A[1]) / (B[1] - A[1]), xe = -hw * 0.12;
        dD += `M${f(-hw + 1)} ${f(y)}H${f(xe)}`;
        if (big && Math.round((y - A[1]) / gap) % 2 === 0) dL += `M${f(xe + 3)} ${f(y)}H${f(hw - 2)}`;
      }
      body.append(E.el('path', { d: dD, class: 'hx', style: 'stroke-width:' + f(0.75 * k) }), E.el('path', { d: dL, class: 'hx', style: 'stroke-width:' + f(0.5 * k) }));
      /* the near edge of the prism, where the faces meet */
      body.append(sw([A, [-31 * 0.12, 22]], 1.6, 0.6));
      body.append(sw([A, B], 2.6), sw([A, C], 2.2), sw([B, C], 2.4));
      /* the ray in, the fan out */
      const rin = E.el('path', { d: 'M-50 -2L-15 -4', class: 'ln ray', style: 'stroke-width:' + f(0.9 * k) });
      const fan = [[-14, 'M15 -6L50 -22'], [-6, 'M15 -5L50 -10'], [2, 'M15 -4L50 2']].map(([, d], i) => E.el('path', { d, class: 'ln ray', style: 'stroke-width:' + f((1 - i * 0.18) * k) }));
      svg.append(ground(-40, 44, 28, [-34, 46]), body, rin, ...fan);
      const segs = [rin, ...fan]; segs.forEach((p) => p.setAttribute('stroke-dasharray', '60 60'));
      tick = (t, on) => { const ph = on ? (t * 0.06) % 120 : 0; rin.setAttribute('stroke-dashoffset', f(on ? 60 - (ph % 60) : 0)); fan.forEach((p, i) => p.setAttribute('stroke-dashoffset', f(on ? 60 - ((ph + i * 9) % 60) : 0))); };
    } else if (agent === 'codex') {
      /* a four-bar linkage on a bed: crank A-B, coupler B-C extended to a tracing point P, rocker D-C */
      const A = [-20, 20], D = [22, 20], LAB = 17, LBC = 36, LDC = 24;
      const g = E.el('g'); svg.append(ground(-42, 42, 28, [-36, 46]));
      /* the bed: a stippled block */
      const bed = E.el('g'); let dots = '';
      const st = big ? 3.2 : mid ? 4.6 : 7;
      for (let y = 22.5; y < 27; y += st * 0.85) for (let x = -38 + ((y * 7) % st); x < 38; x += st) dots += `M${f(x)} ${f(y)}h0.01`;
      bed.append(E.el('path', { d: dots, class: 'hd', style: 'stroke-width:' + f(1.3 * Math.min(k, 2.4)) }));
      bed.append(E.el('path', { d: `M-38 21.5H38`, class: 'ln', style: 'stroke-width:' + f(0.9 * k) }));
      svg.append(bed, g);
      const bar = (p, q, w) => { const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L * w, ny = dx / L * w; return `M${f(p[0] + nx)} ${f(p[1] + ny)}L${f(q[0] + nx)} ${f(q[1] + ny)}M${f(p[0] - nx)} ${f(p[1] - ny)}L${f(q[0] - nx)} ${f(q[1] - ny)}`; };
      const pivot = (p, r) => `M${f(p[0] + r)} ${f(p[1])}a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0Z`;
      const bars = E.el('path', { class: 'ln', style: 'stroke-width:' + f((mid ? 1.1 : 2.6) * k) }), halo = E.el('path', { class: 'halo-f' }), piv = E.el('path', { class: 'ln', style: 'stroke-width:' + f(1 * k) }), pins = E.el('path', { class: 'body' }), trace = E.el('path', { class: 'ln', 'stroke-dasharray': `${f(1.2 * k)} ${f(2 * k)}`, style: 'stroke-width:' + f(0.8 * k) });
      g.append(trace, halo, bars, piv, pins);
      /* stands for the two ground pivots */
      svg.insertBefore(E.el('path', { d: `M${A[0]} ${A[1]}l-5 4h10ZM${D[0]} ${D[1]}l-5 4h10Z`, class: 'body' }), g);
      const W = mid ? 2.3 : 1.6, R = mid ? 3.4 : 4.6;
      const pose = (th) => {
        const B = [A[0] + LAB * Math.cos(th), A[1] + LAB * Math.sin(th)];
        const dx = D[0] - B[0], dy = D[1] - B[1], d = Math.hypot(dx, dy);
        const a = (LBC * LBC - LDC * LDC + d * d) / (2 * d), hh = Math.sqrt(Math.max(0, LBC * LBC - a * a));
        const C = [B[0] + a * dx / d + hh * dy / d, B[1] + a * dy / d - hh * dx / d];
        const P = [B[0] + (C[0] - B[0]) * 1.5, B[1] + (C[1] - B[1]) * 1.5 - 6];
        const bd = (mid ? bar(A, B, W) + bar(B, P, W) + bar(D, C, W) : `M${f(A[0])} ${f(A[1])}L${f(B[0])} ${f(B[1])}L${f(P[0])} ${f(P[1])}M${f(D[0])} ${f(D[1])}L${f(C[0])} ${f(C[1])}`);
        bars.setAttribute('d', bd);
        halo.setAttribute('d', [A, B, C, D, P].map((p) => pivot(p, R + 1.2)).join(''));
        piv.setAttribute('d', [A, B, C, D].map((p) => pivot(p, R)).join(''));
        pins.setAttribute('d', [A, B, C, D, P].map((p) => pivot(p, p === P ? 2.2 : 1.1 * Math.min(k, 2))).join(''));
        return P;
      };
      /* the path the tracing point has drawn: a coupler curve, sampled once */
      let tp = ''; for (let i = 0; i <= 48; i++) { const P = pose(-Math.PI / 2 - 1.2 + i / 48 * 2.1); tp += (i ? 'L' : 'M') + f(P[0]) + ' ' + f(P[1]); }
      trace.setAttribute('d', big || mid ? tp : '');
      const REST = -Math.PI / 2 - 0.35; pose(REST);
      let last = -1;
      tick = (t, on) => {
        if (!on) { if (last !== -1) { pose(REST); last = -1; } return; }
        const kk = Math.floor(t / (big ? 90 : 160)) % 24; if (kk === last) return; last = kk;   // discrete: it steps, it never glides
        pose(-Math.PI / 2 - 1.2 + (kk < 12 ? kk : 24 - kk) / 12 * 2.1);
      };
    } else if (agent === 'antigravity') {
      const G = [0, -6], RG = 15;
      const cid = E.id('og');
      svg.append(E.el('defs', null, E.el('clipPath', { id: cid }, E.el('circle', { cx: G[0], cy: G[1], r: RG }))));
      svg.append(ground(-26, 26, 34, [-20, 34]));
      /* the stand: stem and foot */
      svg.append(E.el('path', { d: E.swellLine(0, G[1] + RG, 0, 31, 3 * k, 1.6 * k), class: 'body' }), E.el('path', { d: 'M-12 33Q0 27 12 33Z', class: 'body' }));
      /* the far halves of the orbits pass behind the globe */
      const o1 = E.el('g', { transform: 'rotate(-16)' }), o2 = E.el('g', { transform: 'rotate(22)' });
      const back1 = E.el('path', { d: E.arc(0, 0, 1, 0, 0), class: 'ln' });
      o1.append(E.el('path', { d: 'M-42 0A42 12 0 0 1 42 0', class: 'ln', style: 'stroke-width:' + f(0.9 * k) }));
      o2.append(E.el('path', { d: 'M-27 0A27 7.5 0 0 1 27 0', class: 'ln', style: 'stroke-width:' + f(0.7 * k), 'stroke-dasharray': `${f(2 * k)} ${f(1.6 * k)}` }));
      void back1;
      const globe = E.el('g');
      const gap = big ? 2.4 : mid ? 3.8 : 6.5;
      globe.append(E.el('circle', { cx: G[0], cy: G[1], r: RG + 1.4, class: 'halo-f' }));
      /* modelled in diagonals: denser away from the light; the lit cap upper left is left bare */
      const gh = E.el('g', { 'clip-path': `url(#${cid})` });
      let dh = ''; const ca = Math.cos(Math.PI / 4), sa = Math.sin(Math.PI / 4);
      for (let t2 = -RG - 2; t2 <= RG + 2; t2 += gap) {
        for (let s2 = -RG - 2; s2 <= RG + 2; s2 += 1.2) {
          const x = G[0] + ca * s2 - sa * t2, y = G[1] + sa * s2 + ca * t2;
          const lit = Math.hypot(x - (G[0] - 6), y - (G[1] - 6)) < 7.5; if (lit) continue;
          dh += `M${f(x)} ${f(y)}l${f(ca * 1.25)} ${f(sa * 1.25)}`;
        }
      }
      gh.append(E.el('path', { d: dh, class: 'hx', style: 'stroke-width:' + f(0.7 * k) }));
      if (mid) gh.append(E.el('path', { d: E.arcHatch(G[0], G[1], RG - 3.5, RG, 20, 160, 1.4), class: 'hx', style: 'stroke-width:' + f(0.6 * k) }));
      globe.append(gh, E.el('path', { d: E.swellArc(G[0], G[1], RG, -200, 70, 2.6 * k, 0.5 * k), class: 'body' }), E.el('circle', { cx: G[0], cy: G[1], r: RG, class: 'ln', style: 'stroke-width:' + f(0.6 * k) }));
      if (mid) globe.append(E.el('path', { d: `M${G[0] - RG} ${G[1]}A${RG} ${RG * 0.3} 0 0 0 ${G[0] + RG} ${G[1]}`, class: 'ln', style: 'stroke-width:' + f(0.5 * k) }));
      svg.append(o1, o2, globe);
      /* near halves and the bodies */
      const n1 = E.el('g', { transform: 'rotate(-16)' }), n2 = E.el('g', { transform: 'rotate(22)' });
      n1.append(E.el('path', { d: 'M-42 0A42 12 0 0 0 42 0', class: 'halo', style: 'stroke-width:' + f(3 * k) }), E.el('path', { d: 'M-42 0A42 12 0 0 0 42 0', class: 'ln', style: 'stroke-width:' + f(1 * k) }));
      n2.append(E.el('path', { d: 'M-27 0A27 7.5 0 0 0 27 0', class: 'ln', style: 'stroke-width:' + f(0.7 * k), 'stroke-dasharray': `${f(2 * k)} ${f(1.6 * k)}` }));
      const moon = E.el('circle', { r: f(Math.max(3.6, 2.2 * k)), class: 'body' }), mh = E.el('circle', { r: f(Math.max(3.6, 2.2 * k) + 1.8), class: 'halo-f' });
      const m2 = E.el('circle', { r: f(Math.max(2, 1.4 * k)), class: 'body' });
      n1.append(mh, moon); n2.append(m2);
      svg.append(n1, n2);
      const place = (M) => {
        const e = 0.55; const th = M + 2 * e * Math.sin(M) + 1.25 * e * e * Math.sin(2 * M);
        const x = 42 * Math.cos(th), y = 12 * Math.sin(th);
        moon.setAttribute('cx', f(x)); moon.setAttribute('cy', f(y)); mh.setAttribute('cx', f(x)); mh.setAttribute('cy', f(y));
        const front = y >= 0; (front ? n1 : o1).append(mh, moon);
        const th2 = -M * 1.6 + 1; m2.setAttribute('cx', f(27 * Math.cos(th2))); m2.setAttribute('cy', f(7.5 * Math.sin(th2))); (Math.sin(th2) >= 0 ? n2 : o2).append(m2);
      };
      place(1.1);
      tick = (t, on) => { if (on) place(1.1 + t * 0.0021); };
    } else if (agent === 'ines') {
      // The lead-line: one pale of gules with a lead on the end.
      svg.append(E.el('path', { d: 'M0 -44V22', class: 'ln g' }), E.el('path', { d: 'M0 22c-5 6 -7 12 -7 16a7 7 0 0 0 14 0c0 -4 -2 -10 -7 -16Z', class: 'lead' }));
      svg.append(E.el('path', { d: 'M-12 -44H12', class: 'ln g' }));
    } else if (agent === 'book') {
      svg.append(E.el('rect', { x: -22, y: -32, width: 44, height: 64, class: 'ln' }), E.el('path', { d: 'M-14 -20H14M-14 -12H14M-14 -4H14M-14 4H14M-14 12H6', class: 'hx', 'stroke-width': 1 }));
    }
    return { node: svg, tick, agent };
  };

  /* --- motion: a rotor with inertia that settles against detents with one small overshoot --- */
  E.Rotor = function (o) {
    const r = { pos: o.pos || 0, vel: 0, target: null, steps: o.steps, onStep: o.onStep, onMove: o.onMove, wrap: o.wrap !== false, style: o.style || 'smooth', min: o.min, max: o.max };
    let last = Math.round(r.pos), raf = 0, lastT = 0, wheelAcc = 0;
    const clampT = (t) => (r.wrap ? t : Math.max(r.min != null ? r.min : 0, Math.min(r.max != null ? r.max : r.steps - 1, t)));
    r.index = () => { const i = Math.round(r.pos); return r.wrap ? ((i % r.steps) + r.steps) % r.steps : i; };
    function frame(t) {
      const dt = Math.min(40, t - (lastT || t)) / 1000; lastT = t;
      let moving = false;
      if (r.target == null) {           // free spin with friction, then pick a detent
        r.pos += r.vel * dt; r.vel *= Math.pow(0.02, dt);
        if (Math.abs(r.vel) < 1.4) r.target = clampT(Math.round(r.pos + r.vel * 0.12));
        moving = true;
      }
      if (r.target != null) {           // spring to detent: slightly under-damped = the click
        const k = r.style === 'eccentric' ? 90 : 210, c = r.style === 'eccentric' ? 9 : 21;
        if (r.style === 'stepped') { // an escapement: whole steps only
          const d = r.target - r.pos; if (Math.abs(d) < 0.02) { r.pos = r.target; r.vel = 0; } else { r.stepClock = (r.stepClock || 0) + dt; if (r.stepClock > 0.055) { r.stepClock = 0; r.pos += Math.sign(d) * Math.min(1, Math.abs(d)); } moving = true; }
        } else {
          const a = -k * (r.pos - r.target) - c * r.vel; r.vel += a * dt; r.pos += r.vel * dt;
          if (Math.abs(r.pos - r.target) < 0.0015 && Math.abs(r.vel) < 0.02) { r.pos = r.target; r.vel = 0; } else moving = true;
        }
      }
      const i = Math.round(r.pos);
      if (i !== last) { last = i; r.onStep && r.onStep(r.index(), r); }
      r.onMove && r.onMove(r.pos, r);
      if (moving) raf = requestAnimationFrame(frame); else { raf = 0; lastT = 0; r.onRest && r.onRest(r.index(), r); }
    }
    const kick = () => { if (!raf) { lastT = 0; raf = requestAnimationFrame(frame); } };
    r.spin = (v) => { r.target = null; r.vel += v; kick(); };
    r.step = (n) => { const base = r.target != null ? r.target : Math.round(r.pos); r.target = clampT(base + n); kick(); };
    r.to = (i, shortest) => {
      let t = i;
      if (r.wrap && shortest !== false) { const cur = r.pos; t = i + Math.round((cur - i) / r.steps) * r.steps; }
      r.target = clampT(t); kick();
    };
    r.drag = (pos) => { r.target = null; r.vel = 0; r.pos = pos; const i = Math.round(r.pos); if (i !== last) { last = i; r.onStep && r.onStep(r.index(), r); } r.onMove && r.onMove(r.pos, r); };
    r.release = (v) => { r.target = null; r.vel = v; if (Math.abs(v) < 1.4) r.target = clampT(Math.round(r.pos)); kick(); };
    r.jump = (i) => { r.pos = i; r.target = i; r.vel = 0; last = i; r.onMove && r.onMove(r.pos, r); };
    r.wheel = (dy) => { wheelAcc += dy; const n = Math.trunc(wheelAcc / 60); if (n) { wheelAcc -= n * 60; r.step(n); } };
    return r;
  };

  window.PE = window.PE || {};
  window.PE.E = E;
})();

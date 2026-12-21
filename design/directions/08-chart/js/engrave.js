/* engrave.js — the procedural engraving kit.
   Nothing here is ornament for its own sake: every function turns data into line.
   isobaths (marching squares) · hachures · stipple · soundings · bearings · tidal curves · light characters */
(function () {
  'use strict';
  const E = {};
  const NS = 'http://www.w3.org/2000/svg';

  // ── dom ───────────────────────────────────────────────────────────────────
  E.h = function (tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else el.setAttribute(k, v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(c));
    return el;
  };
  E.s = function (tag, attrs, ...kids) {
    const el = document.createElementNS(NS, tag);
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(c));
    return el;
  };
  E.esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // the corpus's light markdown: *italic* and nothing else
  E.md = s => E.esc(s).replace(/\*([^*]+)\*/g, '<em>$1</em>');

  // ── numbers ───────────────────────────────────────────────────────────────
  E.rng = function (seed) {
    let a = (seed >>> 0) || 1;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  };
  E.hash = function (str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  };
  E.clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  E.lerp = (a, b, t) => a + (b - a) * t;
  const f1 = n => (Math.round(n * 10) / 10).toString();
  E.f1 = f1;

  // ── bearings: north up, clockwise, as on a compass ─────────────────────────
  E.bearing = (dx, dy) => { let d = Math.atan2(dx, -dy) * 180 / Math.PI; if (d < 0) d += 360; return d; };
  E.fmtBearing = d => String(Math.round(d) % 360).padStart(3, '0') + '°';
  E.polar = (cx, cy, r, deg) => { const a = deg * Math.PI / 180; return [cx + r * Math.sin(a), cy - r * Math.cos(a)]; };
  E.points32 = ['N', 'N by E', 'NNE', 'NE by N', 'NE', 'NE by E', 'ENE', 'E by N', 'E', 'E by S', 'ESE', 'SE by E', 'SE', 'SE by S', 'SSE', 'S by E',
    'S', 'S by W', 'SSW', 'SW by S', 'SW', 'SW by W', 'WSW', 'W by S', 'W', 'W by N', 'WNW', 'NW by W', 'NW', 'NW by N', 'NNW', 'N by W'];

  // ── paths ─────────────────────────────────────────────────────────────────
  E.pathD = function (pts, closed) {
    if (!pts.length) return '';
    let d = 'M' + f1(pts[0][0]) + ' ' + f1(pts[0][1]);
    for (let i = 1; i < pts.length; i++) d += 'L' + f1(pts[i][0]) + ' ' + f1(pts[i][1]);
    return d + (closed ? 'Z' : '');
  };
  // Chaikin corner-cutting: turns a marching-squares polyline into an engraver's curve
  E.chaikin = function (pts, closed, n) {
    for (let k = 0; k < (n || 2); k++) {
      const out = [];
      const L = pts.length;
      if (!closed) out.push(pts[0]);
      for (let i = 0; i < (closed ? L : L - 1); i++) {
        const p = pts[i], q = pts[(i + 1) % L];
        out.push([p[0] * .75 + q[0] * .25, p[1] * .75 + q[1] * .25], [p[0] * .25 + q[0] * .75, p[1] * .25 + q[1] * .75]);
      }
      if (!closed) out.push(pts[L - 1]);
      pts = out;
    }
    return pts;
  };
  // Catmull-Rom through points → cubic bezier path
  E.curveD = function (pts, tension) {
    if (pts.length < 2) return '';
    const t = tension == null ? 0.5 : tension;
    let d = 'M' + f1(pts[0][0]) + ' ' + f1(pts[0][1]);
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
      const c1 = [p1[0] + (p2[0] - p0[0]) * t / 3, p1[1] + (p2[1] - p0[1]) * t / 3];
      const c2 = [p2[0] - (p3[0] - p1[0]) * t / 3, p2[1] - (p3[1] - p1[1]) * t / 3];
      d += 'C' + f1(c1[0]) + ' ' + f1(c1[1]) + ' ' + f1(c2[0]) + ' ' + f1(c2[1]) + ' ' + f1(p2[0]) + ' ' + f1(p2[1]);
    }
    return d;
  };
  E.polyLength = pts => { let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return L; };

  // ── fields ────────────────────────────────────────────────────────────────
  // A scalar field on a w×h grid, built by summing gaussians: the density of things.
  E.densityField = function (points, w, h, sigma, weightFn) {
    const f = new Float32Array(w * h);
    const r = Math.ceil(sigma * 3), s2 = 2 * sigma * sigma;
    for (let k = 0; k < points.length; k++) {
      const p = points[k], wt = weightFn ? weightFn(p, k) : 1;
      const x0 = Math.max(0, Math.floor(p[0] - r)), x1 = Math.min(w - 1, Math.ceil(p[0] + r));
      const y0 = Math.max(0, Math.floor(p[1] - r)), y1 = Math.min(h - 1, Math.ceil(p[1] + r));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const dx = x - p[0], dy = y - p[1];
        f[y * w + x] += wt * Math.exp(-(dx * dx + dy * dy) / s2);
      }
    }
    return f;
  };

  // Marching squares with segment stitching → array of {pts, closed}. Grid coordinates.
  E.isolines = function (f, w, h, level) {
    const segs = [];
    const key = (x, y) => Math.round(x * 16) + ',' + Math.round(y * 16);
    const interp = (a, b) => (level - a) / ((b - a) || 1e-9);
    for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
      const a = f[y * w + x], b = f[y * w + x + 1], c = f[(y + 1) * w + x + 1], d = f[(y + 1) * w + x];
      let idx = (a > level ? 8 : 0) | (b > level ? 4 : 0) | (c > level ? 2 : 0) | (d > level ? 1 : 0);
      if (idx === 0 || idx === 15) continue;
      const T = [x + interp(a, b), y], R = [x + 1, y + interp(b, c)], B = [x + interp(d, c), y + 1], Lf = [x, y + interp(a, d)];
      const push = (p, q) => segs.push([p, q]);
      switch (idx) {
        case 1: case 14: push(Lf, B); break;
        case 2: case 13: push(B, R); break;
        case 3: case 12: push(Lf, R); break;
        case 4: case 11: push(T, R); break;
        case 6: case 9: push(T, B); break;
        case 7: case 8: push(Lf, T); break;
        case 5: push(Lf, T); push(B, R); break;
        case 10: push(Lf, B); push(T, R); break;
      }
    }
    // stitch
    const ends = new Map();
    const add = (k, i) => { const a = ends.get(k); if (a) a.push(i); else ends.set(k, [i]); };
    segs.forEach((s, i) => { add(key(s[0][0], s[0][1]), i); add(key(s[1][0], s[1][1]), i); });
    const used = new Uint8Array(segs.length), out = [];
    for (let i = 0; i < segs.length; i++) {
      if (used[i]) continue;
      used[i] = 1;
      const line = [segs[i][0], segs[i][1]];
      let closed = false;
      for (let dir = 0; dir < 2; dir++) {
        for (;;) {
          const tip = dir ? line[0] : line[line.length - 1];
          const cand = ends.get(key(tip[0], tip[1])) || [];
          let nx = -1;
          for (const j of cand) if (!used[j]) { nx = j; break; }
          if (nx < 0) break;
          used[nx] = 1;
          const s = segs[nx];
          const other = key(s[0][0], s[0][1]) === key(tip[0], tip[1]) ? s[1] : s[0];
          if (dir) line.unshift(other); else line.push(other);
        }
      }
      const a = line[0], z = line[line.length - 1];
      if (line.length > 3 && key(a[0], a[1]) === key(z[0], z[1])) { closed = true; line.pop(); }
      out.push({ pts: line, closed });
    }
    return out;
  };

  // short strokes normal to a polyline, on its downhill side: hachures
  E.hachures = function (pts, closed, spacing, len, side, jitterRng) {
    const out = [];
    let acc = spacing * .5;
    const L = pts.length;
    for (let i = 0; i < (closed ? L : L - 1); i++) {
      const p = pts[i], q = pts[(i + 1) % L];
      const dx = q[0] - p[0], dy = q[1] - p[1], d = Math.hypot(dx, dy);
      if (d < 1e-6) continue;
      const nx = -dy / d * side, ny = dx / d * side;
      while (acc < d) {
        const t = acc / d, x = p[0] + dx * t, y = p[1] + dy * t;
        const l = len * (jitterRng ? .65 + jitterRng() * .6 : 1);
        out.push([x, y, x + nx * l, y + ny * l]);
        acc += spacing;
      }
      acc -= d;
    }
    return out;
  };

  // ── time as depth ─────────────────────────────────────────────────────────
  E.DATUM = '2026-12-14';
  E.months = function (iso) {
    if (!iso) return null;
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
    const [Y, M, D] = E.DATUM.split('-').map(Number);
    let mo = (Y - y) * 12 + (M - m);
    if (D < (d || 1)) mo--;
    return mo;
  };
  E.years = iso => E.months(iso) / 12;
  // a sounding, written as fathoms-and-feet are written: years, with the months inferior
  E.snd = function (iso, cls) {
    const mo = E.months(iso);
    if (mo == null) return '';
    const title = (window.ALEXANDRIA ? window.ALEXANDRIA.formatDate(iso.slice(0, 10)) : iso);
    if (iso.slice(0, 10) === E.DATUM) return `<span class="snd dry ${cls || ''}" title="${title} — today; dries"><u>0</u></span>`;
    if (mo < 0) return `<span class="snd dry ${cls || ''}" title="${title} — above datum"><u>${-mo}</u></span>`;
    const y = Math.floor(mo / 12), m = mo % 12;
    return `<span class="snd ${cls || ''}" title="${title} — ${y} y ${m} m below datum">${y}<sub>${m || ''}</sub></span>`;
  };
  E.sndText = function (iso) {
    const mo = E.months(iso); if (mo == null) return '';
    const sub = '₀₁₂₃₄₅₆₇₈₉';
    const y = Math.floor(mo / 12), m = mo % 12;
    return y + (m ? String(m).split('').map(c => sub[+c]).join('') : '');
  };

  // ── lights ────────────────────────────────────────────────────────────────
  // Each agent is a light. Its character is a list of [lit, units]; one unit ≈ 110 ms when it speaks.
  E.lights = {
    claude:      { name: 'Claude Code', handle: '@claude',      code: 'Oc. 12s',     gloss: 'occulting: steadily lit, briefly eclipsed', pat: [[1, 9], [0, 3]] },
    codex:       { name: 'Codex',       handle: '@codex',       code: 'Iso. 4s',     gloss: 'isophase: light and dark equal',           pat: [[1, 2], [0, 2], [1, 2], [0, 2], [1, 2], [0, 2]] },
    antigravity: { name: 'Antigravity', handle: '@antigravity', code: 'Fl(2+1) 15s', gloss: 'two flashes and a third, apart',            pat: [[1, 1], [0, 1], [1, 1], [0, 3], [1, 1], [0, 5]] },
  };
  E.agentIds = ['claude', 'codex', 'antigravity'];

  // the chart symbol for a light: a small star with a magenta flare
  E.flare = function (cls, rot) {
    return `<svg class="flare ${cls || ''}" viewBox="-7.5 -7.5 15 15"><path class="fl" transform="rotate(${rot == null ? 38 : rot})" d="M0 -1.2 C1.9 -3.4 1.7 -6.4 0 -7.4 C-1.7 -6.4 -1.9 -3.4 0 -1.2Z"/><circle class="st" r="1.25"/></svg>`;
  };
  // the character drawn as a strip: lit units are bars
  E.charStrip = function (agent, unit, height) {
    const L = E.lights[agent]; if (!L) return '';
    unit = unit || 3; height = height || 5;
    let x = 0, out = '';
    for (const [lit, n] of L.pat) { if (lit) out += `<rect x="${x}" y="0" width="${n * unit - .8}" height="${height}"/>`; x += n * unit; }
    return `<svg class="cstrip" data-agent="${agent}" width="${x}" height="${height}" viewBox="0 0 ${x} ${height}">${out}<rect class="run" x="-2" y="${height + 1.5}" width="2" height="1" style="visibility:hidden"/></svg>`;
  };
  E.lightTotal = agent => E.lights[agent].pat.reduce((s, p) => s + p[1], 0);
  // is the light lit at unit t?
  E.lit = function (agent, t) {
    const pat = E.lights[agent].pat, total = E.lightTotal(agent);
    let u = t % total;
    for (const [lit, n] of pat) { if (u < n) return !!lit; u -= n; }
    return true;
  };

  // ── small chart symbols (svg strings, 9×9, stroke = currentColor) ─────────
  E.sym = {
    fix:    '<svg class="sym" viewBox="-4.5 -4.5 9 9"><circle r="3.4"/><circle r=".6"/></svg>',
    station:'<svg class="sym" viewBox="-4.5 -4.5 9 9"><path d="M0 -3.8L3.6 2.6H-3.6Z"/><circle r=".5"/></svg>',
    wreck:  '<svg class="sym" viewBox="-4.5 -4.5 9 9"><path d="M-4 0H4M-2.2 -2.2V2.2M0 -2.8V2.8M2.2 -2.2V2.2"/></svg>',
    rock:   '<svg class="sym" viewBox="-4.5 -4.5 9 9"><path d="M-3 0H3M0 -3V3"/></svg>',
    bearing:'<svg class="sym" viewBox="-4.5 -4.5 9 9"><circle r="2.6"/><path d="M0 -4.4V-1.2M0 1.2V4.4M-4.4 0H-1.2M1.2 0H4.4"/></svg>',
  };

  // ── tides: a smooth curve through monthly figures (the marigram) ──────────
  E.smoothSeries = function (v, passes) {
    let a = Array.from(v);
    for (let k = 0; k < (passes || 2); k++) {
      const b = a.slice();
      for (let i = 0; i < a.length; i++) b[i] = ((a[i - 1] ?? a[i]) + 2 * a[i] + (a[i + 1] ?? a[i])) / 4;
      a = b;
    }
    return a;
  };

  // ── coasts: buff land, an inked coastline, water-lining, a fringe of drying stipple ──
  // Value noise, fractal: the shape of a shore that nobody surveyed, fixed by a seed.
  E.noise = function (seed) {
    const r = E.rng(seed), P = new Float32Array(512); for (let i = 0; i < 512; i++) P[i] = r();
    const v = (x, y) => P[((x * 73856093) ^ (y * 19349663)) >>> 0 & 511];
    const sm = t => t * t * (3 - 2 * t);
    const n1 = (x, y) => { const xi = Math.floor(x), yi = Math.floor(y), xf = sm(x - xi), yf = sm(y - yi);
      return E.lerp(E.lerp(v(xi, yi), v(xi + 1, yi), xf), E.lerp(v(xi, yi + 1), v(xi + 1, yi + 1), xf), yf); };
    return (x, y, oct) => { let a = 0, amp = .5, fr = 1; for (let o = 0; o < (oct || 4); o++) { a += amp * n1(x * fr, y * fr); amp *= .5; fr *= 2.03; } return a; };
  };
  // land(x, y) > 0 is land (x, y in px). Returns SVG: land tint, water-lines offshore, the coast, stipple and islets.
  E.coast = function (W, H, land, opts) {
    const o = Object.assign({ cell: 6, lines: 3, step: .055, seed: 7, smooth: 2 }, opts || {});
    const c = o.cell, gw = Math.ceil(W / c) + 3, gh = Math.ceil(H / c) + 3, f = new Float32Array(gw * gh);
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      const edge = i === 0 || j === 0 || i === gw - 1 || j === gh - 1;
      f[j * gw + i] = edge ? -9 : land((i - 1) * c, (j - 1) * c);
    }
    const toPx = l => E.chaikin(l.pts.map(p => [(p[0] - 1) * c, (p[1] - 1) * c]), l.closed, o.smooth);
    let out = '';
    // flat shoal tints offshore (the twenty, then the five), if asked
    (o.tints || []).forEach((lv, k) => { const d = E.isolines(f, gw, gh, lv).map(l => E.pathD(toPx(l), l.closed)).join('');
      out += `<path class="tint${k + 1}" d="${d}" fill-rule="evenodd"/><path class="iso${k ? '' : ' dot'}" d="${d}"/>`; });
    // water-lining: the shore repeated offshore, fainter each time
    for (let k = o.lines; k >= 1; k--) {
      const d = E.isolines(f, gw, gh, -k * o.step).map(l => E.pathD(toPx(l), l.closed)).join('');
      out += `<path class="wl" d="${d}" style="opacity:${(.75 - k * .17).toFixed(2)}"/>`;
    }
    const shore = E.isolines(f, gw, gh, 0);
    const d = shore.map(l => E.pathD(toPx(l), l.closed)).join('');
    out += `<path class="land" d="${d}" fill-rule="evenodd"/>`;
    // hachured relief: short strokes inland from the shore, denser where the land is high
    const r = E.rng(o.seed); let hd = '', st = '';
    shore.forEach(l => { const p = toPx(l); for (let i = 1; i < p.length - 1; i += 2) {
      const [x, y] = p[i], dx = p[i + 1][0] - p[i - 1][0], dy = p[i + 1][1] - p[i - 1][1], L = Math.hypot(dx, dy) || 1;
      let nx = -dy / L, ny = dx / L; if (land(x + nx * 4, y + ny * 4) < land(x - nx * 4, y - ny * 4)) { nx = -nx; ny = -ny; }
      const len = 3 + r() * 6;
      hd += `M${E.f1(x + nx * 1.5)} ${E.f1(y + ny * 1.5)}l${E.f1(nx * len)} ${E.f1(ny * len)}`;
      if (r() < .5) { const q = 3 + r() * 9; st += `M${E.f1(x - nx * q + (r() - .5) * 4)} ${E.f1(y - ny * q + (r() - .5) * 4)}h.01`; }
    } });
    out += `<path class="hach" d="${hd}"/><path class="coast" d="${d}"/><path class="stip" d="${st}"/>`;
    return out;
  };

  window.E = E;
})();

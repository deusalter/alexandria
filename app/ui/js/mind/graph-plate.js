/* Full-bleed high-DPI specimen plates of each graph style for Settings → Look.
   Rendered once on demand from a small deterministic invented graph (20 notes in 3 folders + 4 books)
   in the page's live theme and light, cached per (style, theme, light, size) — zero WebGL, zero loop. */

// Deterministic invented specimen graph: 20 notes across 3 folders + 4 books + cross-links.
const SPECIMEN = (() => {
  const books = [
    { id: 'b0', title: 'The Divine Comedy', x: 0.24, y: 0.28, r: 0.16, notes: 6 },
    { id: 'b1', title: 'Moby-Dick', x: 0.77, y: 0.26, r: 0.15, notes: 5 },
    { id: 'b2', title: 'Walden', x: 0.75, y: 0.76, r: 0.14, notes: 5 },
    { id: 'b3', title: 'Essays', x: 0.23, y: 0.75, r: 0.13, notes: 4 },
  ];
  const folders = [
    { name: 'Notes', count: 8 },
    { name: 'Letters', count: 7 },
    { name: 'Maps', count: 5 },
  ];
  const notes = [];
  let idx = 0;
  for (let f = 0; f < folders.length; f++) {
    for (let k = 0; k < folders[f].count; k++) {
      const seed = (idx + 1) * 1.6180339;
      notes.push({
        id: idx,
        folder: f,
        len: 0.42 + ((idx * 37) % 10) * 0.058,
        book: idx % books.length,
        jitter: Math.sin(seed * 9.3),
        weight: 0.45 + ((idx * 17) % 7) * 0.08,
      });
      idx++;
    }
  }
  const links = [[0, 1], [1, 2], [2, 3], [3, 0], [0, 2]];
  return { books, folders, notes, links };
})();

const B8 = [
  0, 32, 8, 40, 2, 34, 10, 42,
  48, 16, 56, 24, 50, 18, 58, 26,
  12, 44, 4, 36, 14, 46, 6, 38,
  60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41,
  51, 19, 59, 27, 49, 17, 57, 25,
  15, 47, 7, 39, 13, 45, 5, 37,
  63, 31, 55, 23, 61, 29, 53, 21,
].map(v => (v + 0.5) / 64);

const cache = new Map();
const MAX_CACHE = 40;

function parseRgb(str, fallback = [20, 20, 24]) {
  const s = (str || '').trim();
  if (!s) return fallback;
  if (s.startsWith('#')) {
    const h = s.slice(1);
    if (h.length === 3) return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
    if (h.length >= 6) return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const m = s.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
  if (m) return [+m[1], +m[2], +m[3]];
  // Fallback: resolve via canvas fillStyle
  const c = document.createElement('canvas').getContext('2d');
  c.fillStyle = s;
  const norm = c.fillStyle;
  if (norm && norm !== s) return parseRgb(norm, fallback);
  return fallback;
}

const mix = (a, b, t) => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];
const rgba = (rgb, a = 1) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;

function palette() {
  const cs = getComputedStyle(document.documentElement);
  const dark = document.documentElement.dataset.light === 'night';
  const ground = parseRgb(cs.getPropertyValue('--ground'), dark ? [12, 12, 16] : [244, 240, 231]);
  const leaf = parseRgb(cs.getPropertyValue('--leaf'), dark ? [18, 19, 25] : [249, 246, 238]);
  const ink = parseRgb(cs.getPropertyValue('--ink') || cs.getPropertyValue('--ground-ink'), dark ? [232, 228, 218] : [24, 22, 20]);
  const accent = parseRgb(cs.getPropertyValue('--accent'), dark ? [132, 146, 255] : [168, 66, 38]);
  const soft = parseRgb(cs.getPropertyValue('--ground-soft'), mix(ink, ground, 0.45));
  const display = cs.getPropertyValue('--f-display').trim() || 'Georgia, serif';
  const label = cs.getPropertyValue('--f-label').trim() || 'sans-serif';
  return { dark, ground, leaf, ink, accent, soft, display, label };
}

function drawCelestial(ctx, W, H, P) {
  const cx = W * 0.5, cy = H * 0.52;
  const R = Math.min(W, H) * 0.62;
  // Deep celestial dome / antique chart sky edge-to-edge
  const skyEdge = P.dark ? mix(P.ground, [6, 10, 24], 0.65) : mix(P.leaf, [232, 224, 206], 0.45);
  const skyMid = P.dark ? mix(P.leaf, [15, 22, 48], 0.68) : mix(P.leaf, [246, 241, 230], 0.6);
  const grad = ctx.createRadialGradient(cx, cy, R * 0.08, cx, cy, Math.max(W, H) * 0.72);
  grad.addColorStop(0, rgba(skyMid, 1));
  grad.addColorStop(1, rgba(skyEdge, 1));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  const gold = P.dark ? mix(P.accent, [224, 198, 132], 0.58) : mix(P.accent, [142, 92, 42], 0.48);
  const gridCol = P.dark ? mix(P.ink, [110, 140, 210], 0.55) : mix(P.ink, P.accent, 0.25);

  // Declination rings & radial hour spokes spanning edge to edge
  ctx.strokeStyle = rgba(gridCol, P.dark ? 0.18 : 0.16);
  ctx.lineWidth = 0.8;
  for (const frac of [0.22, 0.44, 0.68, 0.94, 1.22]) {
    ctx.beginPath();
    ctx.arc(cx, cy, R * frac, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * R * 0.22, cy + Math.sin(a) * R * 0.22);
    ctx.lineTo(cx + Math.cos(a) * R * 1.45, cy + Math.sin(a) * R * 1.45);
    ctx.stroke();
  }

  // Outer brass bezel arc sweeping through the corners + ecliptic ring
  ctx.strokeStyle = rgba(gold, P.dark ? 0.65 : 0.58);
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.94, 0, Math.PI * 2);
  ctx.stroke();
  ctx.save();
  ctx.translate(cx + W * 0.04, cy - H * 0.04);
  ctx.rotate(-0.24);
  ctx.strokeStyle = rgba(gold, P.dark ? 0.82 : 0.72);
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.ellipse(0, 0, R * 0.84, R * 0.66, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Soft Milky Way glow band around the centre for the 3 note folders (20 notes)
  const mwR = R * 0.46;
  ctx.save();
  ctx.strokeStyle = rgba(P.dark ? [216, 224, 255] : P.accent, P.dark ? 0.11 : 0.08);
  ctx.lineWidth = R * 0.2;
  ctx.beginPath();
  ctx.arc(cx, cy, mwR, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // 20 note stars distributed cleanly in 3 folder arcs along the Milky Way
  const starInk = P.dark ? [255, 245, 224] : P.ink;
  const folderAngles = [-2.2, -0.05, 2.05];
  const folderSpans = [1.95, 1.85, 1.75];
  SPECIMEN.notes.forEach((n, idx) => {
    const f = n.folder;
    const inFolder = SPECIMEN.notes.filter(x => x.folder === f);
    const pos = inFolder.indexOf(n);
    const t = (pos + 0.5) / inFolder.length;
    const a = folderAngles[f] + t * folderSpans[f];
    const rad = mwR + n.jitter * R * 0.065;
    const x = cx + Math.cos(a) * rad, y = cy + Math.sin(a) * rad;
    const sr = 1.3 + n.weight * 1.4;
    if (P.dark) {
      const g = ctx.createRadialGradient(x, y, 0, x, y, sr * 4.5);
      g.addColorStop(0, rgba(starInk, 0.55));
      g.addColorStop(1, rgba(starInk, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, sr * 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = rgba(idx % 4 === 0 ? gold : starInk, 0.92);
    ctx.beginPath();
    ctx.arc(x, y, sr, 0, Math.PI * 2);
    ctx.fill();
  });

  // 3 cursive folder names nestled along their Milky Way arcs
  ctx.font = `italic ${Math.max(11, Math.round(H * 0.072))}px "La Belle Aurore", ${P.display}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  SPECIMEN.folders.forEach((f, fi) => {
    const mid = folderAngles[fi] + folderSpans[fi] * 0.5;
    const tx = cx + Math.cos(mid) * (mwR + (fi === 1 ? 3 : -2));
    const ty = cy + Math.sin(mid) * (mwR + (fi === 1 ? 3 : -2));
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = rgba(skyMid, 0.85);
    ctx.strokeText(f.name, tx, ty);
    ctx.fillStyle = rgba(P.dark ? [255, 243, 214] : P.ink, 0.92);
    ctx.fillText(f.name, tx, ty);
  });

  // 4 outer book constellations with luminous stars & delicate connecting lines
  const consts = [
    { pts: [[0.14, 0.24], [0.21, 0.18], [0.29, 0.24], [0.25, 0.34], [0.16, 0.33]], name: 'THE DIVINE COMEDY', lx: 0.22, ly: 0.12 },
    { pts: [[0.73, 0.19], [0.82, 0.16], [0.88, 0.26], [0.80, 0.33]], name: 'MOBY-DICK', lx: 0.81, ly: 0.11 },
    { pts: [[0.74, 0.72], [0.83, 0.68], [0.89, 0.78], [0.79, 0.84]], name: 'WALDEN', lx: 0.81, ly: 0.91 },
    { pts: [[0.13, 0.72], [0.22, 0.67], [0.27, 0.79], [0.17, 0.84]], name: 'ESSAYS', lx: 0.20, ly: 0.91 },
  ];
  for (const c of consts) {
    ctx.strokeStyle = rgba(gold, P.dark ? 0.55 : 0.48);
    ctx.lineWidth = 0.95;
    ctx.beginPath();
    c.pts.forEach(([px, py], i) => {
      if (i === 0) ctx.moveTo(px * W, py * H);
      else ctx.lineTo(px * W, py * H);
    });
    ctx.closePath();
    ctx.stroke();
    ctx.fillStyle = rgba(gold, P.dark ? 0.08 : 0.07);
    ctx.fill();
    for (const [px, py] of c.pts) {
      const x = px * W, y = py * H;
      ctx.fillStyle = rgba(starInk, 0.95);
      ctx.beginPath();
      ctx.arc(x, y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.font = `400 ${Math.max(8.5, Math.round(H * 0.048))}px ${P.display}`;
    ctx.fillStyle = rgba(gold, P.dark ? 0.78 : 0.72);
    ctx.fillText(c.name, c.lx * W, c.ly * H);
  }
}

function prng(seed) {
  let s = seed | 0;
  return () => { s = (s * 1664525 + 1013904223) | 0; return ((s >>> 0) / 4294967296); };
}

function clipPoly(poly, ax, ay, nx, ny) {
  // Clip convex polygon against half-plane (p - a)·n <= 0
  const out = [];
  const n = poly.length;
  if (!n) return out;
  for (let i = 0; i < n; i++) {
    const p = poly[i], q = poly[(i + 1) % n];
    const dp = (p[0] - ax) * nx + (p[1] - ay) * ny;
    const dq = (q[0] - ax) * nx + (q[1] - ay) * ny;
    if (dp <= 0) {
      out.push(p);
      if (dq > 0) {
        const t = dp / (dp - dq);
        out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    } else if (dq <= 0) {
      const t = dp / (dp - dq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out;
}

function voronoiCells(sites, bounds) {
  return sites.map((s, i) => {
    let poly = bounds;
    for (let j = 0; j < sites.length && poly.length; j++) {
      if (i === j) continue;
      const o = sites[j];
      const mx = (s.x + o.x) * 0.5, my = (s.y + o.y) * 0.5;
      poly = clipPoly(poly, mx, my, o.x - s.x, o.y - s.y);
    }
    return { s, poly };
  });
}

function drawCloisonne(ctx, W, H, P) {
  // Full-bleed cloisonné enamel ground with vector Voronoi medallions & fine metallic wirework
  const bg = P.dark ? mix(P.ground, [14, 17, 26], 0.55) : mix(P.ground, [238, 232, 220], 0.5);
  ctx.fillStyle = rgba(bg, 1);
  ctx.fillRect(0, 0, W, H);

  // Subtle background enamel mosaic tiles (smooth vector Voronoi across the full plate)
  const bgSites = [];
  const rng = prng(8821);
  for (let gy = 0; gy < 4; gy++) {
    for (let gx = 0; gx < 7; gx++) {
      bgSites.push({
        x: ((gx + 0.18 + rng() * 0.64) / 7) * W,
        y: ((gy + 0.18 + rng() * 0.64) / 4) * H,
        tint: rng(),
      });
    }
  }
  const fullBox = [[0, 0], [W, 0], [W, H], [0, H]];
  const bgCells = voronoiCells(bgSites, fullBox);
  for (const { s, poly } of bgCells) {
    if (poly.length < 3) continue;
    ctx.beginPath();
    poly.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    const shade = P.dark ? mix(bg, P.leaf, 0.16 + s.tint * 0.22) : mix(bg, P.leaf, 0.25 + s.tint * 0.35);
    ctx.fillStyle = rgba(shade, 1);
    ctx.fill();
    ctx.strokeStyle = rgba(P.ink, P.dark ? 0.14 : 0.12);
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }

  // Enamel jewel palettes harmonised with the active theme's accent & light
  const accentJewel = P.dark ? mix(P.accent, [110, 148, 236], 0.25) : mix(P.accent, [186, 86, 52], 0.22);
  const jewels = P.dark
    ? [
        accentJewel,
        mix(P.leaf, [52, 88, 142], 0.68),
        mix(P.leaf, [92, 64, 124], 0.65),
        mix(P.leaf, [44, 108, 104], 0.68),
        mix(P.leaf, [126, 86, 54], 0.65),
      ]
    : [
        accentJewel,
        mix(P.leaf, [126, 152, 178], 0.62),
        mix(P.leaf, [178, 134, 122], 0.62),
        mix(P.leaf, [116, 158, 142], 0.62),
        mix(P.leaf, [178, 154, 106], 0.62),
      ];
  const wire = P.dark ? mix(P.ink, [224, 214, 196], 0.45) : mix(P.ink, [54, 46, 40], 0.72);
  const lead = P.dark ? [10, 12, 18] : mix(P.ink, [38, 32, 28], 0.8);

  // 5 cloisonné medallions: central note cluster + 4 surrounding book medallions
  const R0 = Math.min(W, H) * 0.36;
  const R1 = Math.min(W, H) * 0.24;
  const medallions = [
    { cx: W * 0.50, cy: H * 0.50, r: R0, jewel: 0, petals: 9, label: 'Notes', central: true },
    { cx: W * 0.20, cy: H * 0.32, r: R1, jewel: 1, petals: 7, label: 'The Divine Comedy' },
    { cx: W * 0.80, cy: H * 0.31, r: R1, jewel: 2, petals: 7, label: 'Moby-Dick' },
    { cx: W * 0.22, cy: H * 0.75, r: R1 * 0.92, jewel: 3, petals: 6, label: 'Essays' },
    { cx: W * 0.78, cy: H * 0.75, r: R1 * 0.92, jewel: 4, petals: 6, label: 'Walden' },
  ];

  // Curved gilded bridges behind medallions
  ctx.lineCap = 'round';
  const bridges = [[0, 1], [0, 2], [0, 3], [0, 4], [1, 2]];
  for (const [a, b] of bridges) {
    const ma = medallions[a], mb = medallions[b];
    const mx = (ma.cx + mb.cx) * 0.5;
    const my = (ma.cy + mb.cy) * 0.5 - (a === 1 && b === 2 ? H * 0.14 : H * 0.04);
    ctx.strokeStyle = rgba(P.accent, P.dark ? 0.65 : 0.72);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(ma.cx, ma.cy);
    ctx.quadraticCurveTo(mx, my, mb.cx, mb.cy);
    ctx.stroke();
  }

  // Draw each medallion as a clipped Voronoi rose of smooth vector enamel cells
  for (let mi = 0; mi < medallions.length; mi++) {
    const m = medallions[mi];
    const sites = [{ x: m.cx, y: m.cy, ring: 0 }];
    for (let k = 0; k < m.petals; k++) {
      const a = (k / m.petals) * Math.PI * 2 + mi * 0.35;
      const dist = m.r * (0.52 + ((k * 37) % 10) * 0.018);
      sites.push({ x: m.cx + Math.cos(a) * dist, y: m.cy + Math.sin(a) * dist, ring: 1, k });
    }
    if (m.central) {
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2 + 0.18;
        sites.push({ x: m.cx + Math.cos(a) * m.r * 0.86, y: m.cy + Math.sin(a) * m.r * 0.86, ring: 2, k });
      }
    }
    const box = [[m.cx - m.r - 4, m.cy - m.r - 4], [m.cx + m.r + 4, m.cy - m.r - 4], [m.cx + m.r + 4, m.cy + m.r + 4], [m.cx - m.r - 4, m.cy + m.r + 4]];
    const cells = voronoiCells(sites, box);
    const base = jewels[m.jewel];

    ctx.save();
    // Outer scalloped/organic rosette silhouette
    ctx.beginPath();
    const steps = 48;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const rr = m.r * (1 + 0.045 * Math.cos(a * m.petals + mi));
      const x = m.cx + Math.cos(a) * rr, y = m.cy + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = rgba(lead, 0.92);
    ctx.fill();
    ctx.clip();

    for (let ci = 0; ci < cells.length; ci++) {
      const { s, poly } = cells[ci];
      if (poly.length < 3) continue;
      ctx.beginPath();
      poly.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      const mixTarget = s.ring === 0 ? P.accent : (ci % 2 ? P.ink : P.leaf);
      const amt = s.ring === 0 ? (P.dark ? 0.35 : 0.25) : (0.06 + ((ci * 19) % 7) * 0.032);
      const fill = mix(base, mixTarget, amt);
      ctx.fillStyle = rgba(fill, 0.96);
      ctx.fill();
      // Crisp cloisonné wire border
      ctx.strokeStyle = rgba(lead, P.dark ? 0.92 : 0.72);
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.strokeStyle = rgba(wire, P.dark ? 0.32 : 0.25);
      ctx.lineWidth = 0.6;
      ctx.stroke();
    }

    // Subtle radial enamel glaze sheen
    const glaze = ctx.createRadialGradient(m.cx - m.r * 0.22, m.cy - m.r * 0.22, 2, m.cx, m.cy, m.r);
    glaze.addColorStop(0, rgba(P.dark ? [255, 250, 240] : [255, 255, 255], P.dark ? 0.16 : 0.24));
    glaze.addColorStop(0.7, 'rgba(255,255,255,0)');
    glaze.addColorStop(1, rgba(lead, P.dark ? 0.28 : 0.12));
    ctx.fillStyle = glaze;
    ctx.fillRect(m.cx - m.r - 4, m.cy - m.r - 4, m.r * 2 + 8, m.r * 2 + 8);
    ctx.restore();

    // Crisp outer rim wire
    ctx.beginPath();
    for (let i = 0; i <= 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const rr = m.r * (1 + 0.045 * Math.cos(a * m.petals + mi));
      const x = m.cx + Math.cos(a) * rr, y = m.cy + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.strokeStyle = rgba(wire, P.dark ? 0.65 : 0.68);
    ctx.lineWidth = 1.3;
    ctx.stroke();
  }

  // Luminous enamel pins at each medallion centre
  for (const m of medallions) {
    ctx.fillStyle = rgba(m.central ? P.accent : wire, 0.95);
    ctx.beginPath();
    ctx.arc(m.cx, m.cy, m.central ? 3.8 : 2.6, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawMurmuration(ctx, W, H, P) {
  const hor = Math.round(H * 0.67);
  // Full-bleed atmospheric twilight/daylight sky gradient
  const skyTop = P.dark ? mix(P.ground, [10, 14, 28], 0.6) : mix(P.leaf, [236, 232, 222], 0.5);
  const skyLow = P.dark ? mix(P.leaf, P.accent, 0.14) : mix(P.leaf, P.accent, 0.1);
  const sg = ctx.createLinearGradient(0, 0, 0, hor);
  sg.addColorStop(0, rgba(skyTop, 1));
  sg.addColorStop(1, rgba(skyLow, 1));
  ctx.fillStyle = sg;
  ctx.fillRect(0, 0, W, hor);

  // Serene water below the horizon
  const waterTop = P.dark ? mix(P.ground, [8, 11, 22], 0.75) : mix(P.ground, [222, 218, 210], 0.45);
  const waterBot = P.dark ? mix(P.ground, [5, 7, 14], 0.85) : mix(P.ground, [212, 206, 196], 0.55);
  const wg = ctx.createLinearGradient(0, hor, 0, H);
  wg.addColorStop(0, rgba(waterTop, 1));
  wg.addColorStop(1, rgba(waterBot, 1));
  ctx.fillStyle = wg;
  ctx.fillRect(0, hor, W, H - hor);

  // Soft distant layered hills along the horizon
  const hill = (pts, alpha) => {
    ctx.fillStyle = rgba(P.ink, alpha);
    ctx.beginPath();
    ctx.moveTo(0, hor);
    for (const [x, y] of pts) ctx.lineTo(x * W, hor - y * H);
    ctx.lineTo(W, hor);
    ctx.closePath();
    ctx.fill();
  };
  hill([[0, 0.04], [0.16, 0.09], [0.34, 0.05], [0.56, 0.10], [0.78, 0.06], [1, 0.08]], P.dark ? 0.14 : 0.09);
  hill([[0, 0.02], [0.22, 0.05], [0.46, 0.025], [0.70, 0.055], [0.90, 0.03], [1, 0.04]], P.dark ? 0.22 : 0.14);

  // Horizon hairline + subtle water ripples
  ctx.strokeStyle = rgba(P.ink, P.dark ? 0.35 : 0.3);
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(0, hor);
  ctx.lineTo(W, hor);
  ctx.stroke();
  for (let r = 0; r < 5; r++) {
    const ry = hor + (H - hor) * (0.18 + r * 0.18);
    ctx.strokeStyle = rgba(P.ink, P.dark ? 0.14 - r * 0.02 : 0.13 - r * 0.018);
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(W * (0.04 + (r % 2) * 0.05), ry);
    ctx.lineTo(W * (0.94 - (r % 2) * 0.04), ry);
    ctx.stroke();
  }

  // Sweeping dense starling flocks banking across the sky
  const drawFlock = (pts, count, spread, accent) => {
    ctx.strokeStyle = rgba(accent ? P.accent : P.ink, accent ? 0.88 : 0.76);
    ctx.lineCap = 'round';
    for (let i = 0; i < count; i++) {
      const t = i / Math.max(1, count - 1);
      const u = 1 - t;
      const [p0, p1, p2] = pts;
      const bx = (u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0]) * W;
      const by = (u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]) * H;
      const env = Math.sin(t * Math.PI);
      const x = bx + Math.cos(i * 11.3) * spread * W * 0.55 * (0.3 + env);
      const y = by + Math.sin(i * 17.7) * spread * H * 0.85 * (0.25 + env);
      const sz = 2.0 + (i % 3) * 0.7;
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.moveTo(x - sz, y - sz * 0.35);
      ctx.quadraticCurveTo(x, y + sz * 0.25, x + sz, y - sz * 0.28);
      ctx.stroke();
    }
  };
  drawFlock([[0.06, 0.50], [0.34, 0.10], [0.68, 0.38]], 92, 0.075, false);
  drawFlock([[0.46, 0.44], [0.72, 0.12], [0.95, 0.28]], 78, 0.068, true);
  drawFlock([[0.12, 0.22], [0.28, 0.34], [0.46, 0.25]], 42, 0.042, false);

  // 20 warm glowing floating paper lanterns on the water in 3 quiet folder drifts
  const lanternCol = P.dark ? mix(P.accent, [255, 198, 118], 0.45) : P.accent;
  const centres = [0.20, 0.50, 0.80];
  SPECIMEN.notes.forEach((n) => {
    const f = n.folder;
    const inF = SPECIMEN.notes.filter(x => x.folder === f);
    const pos = inF.indexOf(n);
    const t = (pos + 0.5) / inF.length - 0.5;
    const lx = (centres[f] + t * 0.22 + n.jitter * 0.015) * W;
    const ly = hor + (H - hor) * (0.26 + ((n.id * 29) % 10) * 0.058);
    const rad = 2.0 + n.weight * 1.4;
    const glow = ctx.createRadialGradient(lx, ly, 0, lx, ly, rad * 4.2);
    glow.addColorStop(0, rgba(lanternCol, P.dark ? 0.42 : 0.28));
    glow.addColorStop(1, rgba(lanternCol, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(lx, ly, rad * 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = rgba(lanternCol, 0.94);
    ctx.beginPath();
    ctx.arc(lx, ly, rad, 0, Math.PI * 2);
    ctx.fill();
  });
}

function drawPixelfield(ctx, W, H, P) {
  // Full-bleed ordered Bayer 8x8 halftone terrain + orthogonal bus routes + printed note sheet
  const paper = P.dark ? mix(P.ground, [8, 8, 12], 0.6) : mix(P.leaf, [244, 240, 229], 0.5);
  const field = P.dark ? mix(P.accent, [58, 76, 255], 0.55) : mix(P.accent, [28, 56, 158], 0.55);
  const routeCol = P.dark ? mix(P.accent, [255, 68, 38], 0.62) : mix(P.accent, [212, 52, 30], 0.55);
  ctx.fillStyle = rgba(paper, 1);
  ctx.fillRect(0, 0, W, H);

  const hills = [
    { x: 0.72 * W, y: 0.34 * H, r: Math.min(W, H) * 0.20 },
    { x: 0.87 * W, y: 0.20 * H, r: Math.min(W, H) * 0.12 },
    { x: 0.84 * W, y: 0.74 * H, r: Math.min(W, H) * 0.15 },
    { x: 0.56 * W, y: 0.76 * H, r: Math.min(W, H) * 0.14 },
    { x: 0.16 * W, y: 0.72 * H, r: Math.min(W, H) * 0.12 },
    { x: 0.56 * W, y: 0.20 * H, r: Math.min(W, H) * 0.11 },
  ];

  // Crisp Bayer-dithered contour pixel hills & subtle sea dust
  const px = 3;
  const cols = Math.ceil(W / px), rows = Math.ceil(H / px);
  ctx.fillStyle = rgba(field, P.dark ? 0.9 : 0.84);
  for (let ry = 0; ry < rows; ry++) {
    const cy = (ry + 0.5) * px;
    for (let rx = 0; rx < cols; rx++) {
      const cx = (rx + 0.5) * px;
      let d = 0;
      for (const h of hills) {
        const dist = Math.hypot(cx - h.x, cy - h.y);
        if (dist < h.r * 1.9) d += Math.exp(-(dist * dist) / (2 * (h.r * 0.52) ** 2));
      }
      const tone = 1 - Math.exp(-d * 1.45);
      const b = B8[(ry & 7) * 8 + (rx & 7)];
      if (tone > 0.07 && tone > b * 0.92) {
        ctx.fillRect(rx * px, ry * px, px - 0.5, px - 0.5);
      } else if (((rx * 73856093) ^ (ry * 19349663)) % 197 === 0) {
        ctx.fillRect(rx * px, ry * px, 2, 2);
      }
    }
  }

  // Stepped orthogonal vermilion/accent bus routes & square stations
  const snap = v => Math.round(v / px) * px;
  const bus = (pts) => {
    ctx.strokeStyle = rgba(routeCol, 0.92);
    ctx.lineWidth = px;
    ctx.setLineDash([px * 2, px]);
    ctx.beginPath();
    pts.forEach(([x, y], i) => {
      const sx = snap(x * W), sy = snap(y * H);
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    });
    ctx.stroke();
    ctx.setLineDash([]);
  };
  bus([[0.56, 0.20], [0.56, 0.34], [0.72, 0.34]]);
  bus([[0.72, 0.34], [0.87, 0.34], [0.87, 0.20]]);
  bus([[0.72, 0.34], [0.72, 0.74], [0.84, 0.74]]);
  bus([[0.56, 0.76], [0.56, 0.54], [0.72, 0.54], [0.72, 0.34]]);
  bus([[0.16, 0.72], [0.16, 0.86], [0.56, 0.86], [0.56, 0.76]]);

  for (const h of hills) {
    const sx = snap(h.x), sy = snap(h.y);
    ctx.fillStyle = rgba(routeCol, 1);
    ctx.fillRect(sx - px * 1.5, sy - px * 1.5, px * 3, px * 3);
  }

  // Printed note sheet in the open sea (3 folders, 20 note dashes)
  const sx0 = snap(W * 0.08), sy0 = snap(H * 0.14), sw = snap(W * 0.35), sh = snap(H * 0.44);
  ctx.fillStyle = rgba(paper, 0.96);
  ctx.fillRect(sx0 - 6, sy0 - 6, sw + 12, sh + 12);
  ctx.fillStyle = rgba(P.ink, 0.92);
  ctx.font = `400 ${Math.max(9, Math.round(H * 0.056))}px "Departure Mono", monospace`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const colW = Math.floor((sw - 10) / 2);
  const blocks = [
    { name: 'NOTES', x: sx0, y: sy0, n: 8 },
    { name: 'LETTERS', x: sx0 + colW + 10, y: sy0, n: 7 },
    { name: 'MAPS', x: sx0, y: sy0 + Math.round(sh * 0.56), n: 5 },
  ];
  for (const b of blocks) {
    ctx.fillStyle = rgba(P.ink, 0.92);
    ctx.fillText(b.name, b.x, b.y);
    ctx.fillStyle = rgba(P.ink, 0.55);
    let rx = b.x, ry = b.y + Math.max(13, Math.round(H * 0.085));
    for (let k = 0; k < b.n; k++) {
      const dw = Math.round(14 + ((k * 19 + b.n * 7) % 18));
      if (rx + dw > b.x + colW) { rx = b.x; ry += 5; }
      ctx.fillRect(rx, ry, dw, 2);
      rx += dw + 4;
    }
  }
}

function drawPlanet(ctx, W, H, P) {
  const cx = W * 0.5, cy = H * 0.51;
  const R = Math.min(W * 0.34, H * 0.42);
  // Full-bleed quiet chart/space backdrop with subtle star specks
  const bg = P.dark ? mix(P.ground, [9, 11, 18], 0.55) : mix(P.leaf, [238, 234, 224], 0.45);
  ctx.fillStyle = rgba(bg, 1);
  ctx.fillRect(0, 0, W, H);

  for (let i = 0; i < 36; i++) {
    const x = (((i * 97 + 13) % 100) / 100) * W;
    const y = (((i * 53 + 29) % 100) / 100) * H;
    ctx.fillStyle = rgba(P.ink, P.dark ? 0.25 : 0.14);
    ctx.fillRect(x, y, 1.4, 1.4);
  }

  const ringRx = Math.min(W * 0.47, R * 2.18), ringRy = R * 0.54, tilt = -0.22;
  const drawRings = (front) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(tilt);
    for (const [mul, op] of [[1.06, 0.45], [0.95, 0.26], [0.84, 0.45]]) {
      ctx.strokeStyle = rgba(P.ink, front ? op * 1.35 : op * 0.8);
      ctx.lineWidth = front ? 1.05 : 0.75;
      ctx.beginPath();
      ctx.ellipse(0, 0, ringRx * mul, ringRy * mul, 0, front ? 0.04 : Math.PI + 0.04, front ? Math.PI - 0.04 : Math.PI * 2 - 0.04);
      ctx.stroke();
    }
    // 20 note beads orbiting along the ring
    SPECIMEN.notes.forEach((n, idx) => {
      const a = (idx / SPECIMEN.notes.length) * Math.PI * 2;
      const isFront = a >= 0 && a <= Math.PI;
      if (isFront !== front) return;
      const mul = 0.85 + (n.folder * 0.09) + n.jitter * 0.025;
      const bx = Math.cos(a) * ringRx * mul, by = Math.sin(a) * ringRy * mul;
      ctx.fillStyle = rgba(idx % 3 === 0 ? P.accent : P.ink, front ? 0.92 : 0.42);
      ctx.beginPath();
      ctx.arc(bx, by, idx % 3 === 0 ? 2.4 : 1.65, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.restore();
  };

  // Back half of the orbital ring
  drawRings(false);

  // Shaded sculptural planet disc masking the back ring
  const globeGrad = ctx.createRadialGradient(cx - R * 0.28, cy - R * 0.28, R * 0.1, cx, cy, R);
  globeGrad.addColorStop(0, rgba(P.dark ? mix(P.leaf, [36, 44, 66], 0.55) : mix(P.leaf, [252, 249, 242], 0.6), 1));
  globeGrad.addColorStop(1, rgba(P.dark ? mix(P.ground, [10, 14, 24], 0.75) : mix(P.ground, [218, 212, 198], 0.6), 1));
  ctx.fillStyle = globeGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fill();

  // Clip to globe interior for meridians, topographic continents & survey routes
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.clip();

  ctx.strokeStyle = rgba(P.ink, P.dark ? 0.14 : 0.12);
  ctx.lineWidth = 0.7;
  for (const m of [-0.55, 0, 0.55]) {
    ctx.beginPath();
    ctx.ellipse(cx, cy, Math.abs(R * (0.28 + Math.abs(m) * 0.65)), R, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (const p of [-0.45, 0, 0.45]) {
    ctx.beginPath();
    ctx.ellipse(cx, cy + R * p, R * Math.cos(p * 1.2), R * 0.2, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Hypsometric contour islands for the 4 books
  const island = (ix, iy, rx, ry, rot, acc) => {
    ctx.save();
    ctx.translate(cx + ix * R, cy + iy * R);
    ctx.rotate(rot);
    for (const [k, fo] of [[1.0, 0.14], [0.68, 0.18], [0.38, 0.24]]) {
      ctx.fillStyle = rgba(acc ? P.accent : P.ink, fo);
      ctx.strokeStyle = rgba(acc ? P.accent : P.ink, acc ? 0.78 : 0.46);
      ctx.lineWidth = k === 1 ? 1.15 : 0.75;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx * R * k, ry * R * k, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  };
  island(0.08, -0.18, 0.44, 0.34, -0.3, true);
  island(-0.48, 0.18, 0.28, 0.22, 0.4, false);
  island(0.32, 0.44, 0.26, 0.18, -0.2, false);
  island(-0.34, -0.46, 0.20, 0.15, 0.2, false);

  // Survey routes connecting summits
  const pts = [[0.08, -0.18], [-0.48, 0.18], [0.32, 0.44], [-0.34, -0.46]].map(([x, y]) => [cx + x * R, cy + y * R]);
  ctx.strokeStyle = rgba(P.ink, 0.72);
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(...pts[0]); ctx.lineTo(...pts[1]);
  ctx.moveTo(...pts[0]); ctx.lineTo(...pts[2]);
  ctx.moveTo(...pts[0]); ctx.lineTo(...pts[3]);
  ctx.moveTo(...pts[1]); ctx.lineTo(...pts[2]);
  ctx.stroke();
  pts.forEach(([x, y], i) => {
    ctx.fillStyle = rgba(i === 0 ? P.accent : P.ink, 0.95);
    ctx.beginPath();
    ctx.arc(x, y, i === 0 ? 3.2 : 2.3, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();

  // Crisp globe limb rim
  ctx.strokeStyle = rgba(P.ink, P.dark ? 0.65 : 0.58);
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.stroke();

  // Front half of the orbital ring + beads sweeping in front of the planet
  drawRings(true);
}

const ATLAS_LAND_HUES = {
  mordant:      { day: ['#8C3A1E', '#245275', '#7A5B0A'], night: ['#E9A36B', '#8FB0D0', '#E2C96B'] },
  zwischenraum: { day: ['#E8D5A8', '#74BCE0', '#EB785E'], night: ['#E8D5A8', '#74BCE0', '#EB785E'] },
  proof:        { day: ['#2B3BD9', '#C2410C', '#0B7A68'], night: ['#8C9AFF', '#F2C94C', '#5FD0E6'] },
  habitus:      { day: ['#A8102F', '#184A94', '#855208'], night: ['#FF6A84', '#7CA6FF', '#F2B857'] },
  engine:       { day: ['#B0361E', '#265894', '#855C08'], night: ['#EB7B64', '#7AA6EB', '#E6BF4E'] },
  legenda:      { day: ['#2438C8', '#B3245F', '#077052'], night: ['#8A9BFF', '#FF7CAE', '#52D9A8'] },
  glossa:       { day: ['#A5321B', '#1D4B8F', '#7A5908'], night: ['#F27C64', '#86AEFA', '#EBC44F'] },
  fairsheet:    { day: ['#1B4D91', '#A3471A', '#3B6E24'], night: ['#64BBE0', '#EB9654', '#8ED172'] },
  selvedge:     { day: ['#AD174E', '#214AC1', '#096554'], night: ['#FF82AB', '#96B2FF', '#5EDBB4'] },
  tacet:        { day: ['#AD2710', '#2040C7', '#006E58'], night: ['#FF7A59', '#88A4FF', '#4AD49C'] },
  lucubration:  { day: ['#8C3B0C', '#1D4B82', '#705808'], night: ['#F2AE5C', '#90B6FA', '#EBD96E'] },
};

function drawAtlas(ctx, W, H, P) {
  // Full-bleed living cartographic map: three organic tinted lands, bundled strait streams, notes & books.
  ctx.fillStyle = rgba(P.ground, 1);
  ctx.fillRect(0, 0, W, H);

  const theme = document.documentElement.dataset.theme || 'mordant';
  const darkGround = (P.ground[0] * 0.2126 + P.ground[1] * 0.7152 + P.ground[2] * 0.0722) < 95;
  const spec = ATLAS_LAND_HUES[theme] || ATLAS_LAND_HUES.mordant;
  const landCols = spec[darkGround ? 'night' : 'day'].map(h => parseRgb(h, P.accent));

  // Organic land definitions (2 top lands + 1 lower-right land with a nested sub-land)
  const lands = [
    { name: 'Notes', cx: W * 0.27, cy: H * 0.44, rx: W * 0.18, ry: H * 0.30, rot: -0.18, seed: 11, col: landCols[0], count: 9 },
    { name: 'Letters', cx: W * 0.72, cy: H * 0.36, rx: W * 0.17, ry: H * 0.25, rot: 0.22, seed: 29, col: landCols[1], count: 8 },
    { name: 'Maps', cx: W * 0.60, cy: H * 0.75, rx: W * 0.16, ry: H * 0.21, rot: -0.12, seed: 47, col: landCols[2], count: 6 },
  ];

  const blobPoints = (cx, cy, rx, ry, rot, seed, scale = 1) => {
    const pts = [];
    const steps = 28;
    const ca = Math.cos(rot), sa = Math.sin(rot);
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const wobble = 1 + 0.11 * Math.sin(a * 3 + seed) + 0.065 * Math.cos(a * 5 - seed * 0.7);
      const lx = Math.cos(a) * rx * scale * wobble;
      const ly = Math.sin(a) * ry * scale * wobble;
      pts.push([cx + lx * ca - ly * sa, cy + lx * sa + ly * ca]);
    }
    return pts;
  };
  const traceClosed = pts => {
    ctx.beginPath();
    const n = pts.length;
    const sx = (pts[n - 1][0] + pts[0][0]) * 0.5, sy = (pts[n - 1][1] + pts[0][1]) * 0.5;
    ctx.moveTo(sx, sy);
    for (let i = 0; i < n; i++) {
      const p = pts[i], q = pts[(i + 1) % n];
      ctx.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) * 0.5, (p[1] + q[1]) * 0.5);
    }
    ctx.closePath();
  };

  // Water lines echoing outside each coast, then layered topographic height tiers + crisp shore
  for (const l of lands) {
    for (const [sc, alpha] of [[1.26, P.dark ? 0.11 : 0.09], [1.13, P.dark ? 0.18 : 0.14]]) {
      traceClosed(blobPoints(l.cx, l.cy, l.rx, l.ry, l.rot, l.seed, sc));
      ctx.strokeStyle = rgba(l.col, alpha);
      ctx.lineWidth = 0.85;
      ctx.stroke();
    }
    for (const [sc, fillA] of [[1.0, P.dark ? 0.17 : 0.14], [0.74, P.dark ? 0.13 : 0.11], [0.46, P.dark ? 0.11 : 0.09]]) {
      traceClosed(blobPoints(l.cx, l.cy, l.rx, l.ry, l.rot, l.seed, sc));
      ctx.fillStyle = rgba(l.col, fillA);
      ctx.fill();
      if (sc < 1.0) {
        ctx.strokeStyle = rgba(l.col, P.dark ? 0.24 : 0.20);
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }
    }
    // Crisp shore contour
    traceClosed(blobPoints(l.cx, l.cy, l.rx, l.ry, l.rot, l.seed, 1.0));
    ctx.strokeStyle = rgba(l.col, P.dark ? 0.62 : 0.52);
    ctx.lineWidth = 1.15;
    ctx.stroke();
  }

  // Deterministic note positions within each land
  const landNotes = lands.map((l, li) => {
    const pts = [];
    for (let k = 0; k < l.count; k++) {
      const ang = k * 2.399963 + l.seed * 0.3;
      const rad = k === 0 ? 0.12 : 0.22 + Math.sqrt((k + 0.5) / l.count) * 0.56;
      const lx = Math.cos(ang) * l.rx * rad;
      const ly = Math.sin(ang) * l.ry * rad;
      const ca = Math.cos(l.rot), sa = Math.sin(l.rot);
      pts.push({
        x: l.cx + lx * ca - ly * sa,
        y: l.cy + lx * sa + ly * ca,
        r: k === 0 ? 3.8 : 2.1 + ((k * 13 + li * 7) % 5) * 0.32,
        kind: k === 0 && li < 2 ? 'book' : k === 2 && li === 0 ? 'sheet' : 'note',
        col: l.col,
      });
    }
    return pts;
  });

  // Internal land links
  ctx.lineCap = 'round';
  for (let li = 0; li < landNotes.length; li++) {
    const pts = landNotes[li];
    ctx.strokeStyle = rgba(mix(lands[li].col, P.ink, 0.2), P.dark ? 0.34 : 0.28);
    ctx.lineWidth = 0.9;
    for (let k = 1; k < pts.length; k++) {
      const prev = pts[k % 3 === 0 ? 0 : k - 1];
      const cur = pts[k];
      const mx = (prev.x + cur.x) * 0.5 + (cur.y - prev.y) * 0.08;
      const my = (prev.y + cur.y) * 0.5 - (cur.x - prev.x) * 0.08;
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.quadraticCurveTo(mx, my, cur.x, cur.y);
      ctx.stroke();
    }
  }

  // Bundled inter-land strait streams (solid links + subtle dotted mentions)
  const straits = [
    [0, 1, [[0, 0], [1, 2], [3, 1], [5, 4]], 0.12, false],
    [0, 2, [[2, 0], [4, 2], [6, 3]], -0.14, false],
    [1, 2, [[1, 1], [3, 4], [5, 2]], 0.11, false],
    [0, 1, [[4, 5], [7, 3]], 0.16, true],
    [0, 2, [[7, 4]], -0.18, true],
  ];
  for (const [la, lb, pairs, bend, dashed] of straits) {
    const A = lands[la], B = lands[lb];
    const gx = B.cx - A.cx, gy = B.cy - A.cy, gl = Math.hypot(gx, gy) || 1;
    const nx = -gy / gl, ny = gx / gl;
    const sx = (A.cx + B.cx) * 0.5 + nx * bend * gl;
    const sy = (A.cy + B.cy) * 0.5 + ny * bend * gl;
    ctx.save();
    if (dashed) ctx.setLineDash([3, 3.5]);
    for (const [ia, ib] of pairs) {
      const a = landNotes[la][ia % landNotes[la].length];
      const b = landNotes[lb][ib % landNotes[lb].length];
      const grad = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
      grad.addColorStop(0, rgba(mix(A.col, P.ink, 0.2), dashed ? (P.dark ? 0.34 : 0.28) : (P.dark ? 0.54 : 0.44)));
      grad.addColorStop(1, rgba(mix(B.col, P.ink, 0.2), dashed ? (P.dark ? 0.34 : 0.28) : (P.dark ? 0.54 : 0.44)));
      ctx.strokeStyle = grad;
      ctx.lineWidth = dashed ? 0.85 : 1.15;
      const mx = (a.x + b.x) * 0.5 * 0.22 + sx * 0.78;
      const my = (a.y + b.y) * 0.5 * 0.22 + sy * 0.78;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(mx, my, b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Notes, book spines, and turned-corner sheets with crisp ground halos
  for (const pts of landNotes) {
    for (const p of pts) {
      const fill = mix(p.col, P.ink, P.dark ? 0.14 : 0.08);
      if (p.kind === 'book') {
        const bw = p.r * 1.45, bh = p.r * 1.95;
        ctx.fillStyle = rgba(P.ground, 0.85);
        ctx.fillRect(p.x - bw * 0.5 - 1.2, p.y - bh * 0.5 - 1.2, bw + 2.4, bh + 2.4);
        ctx.fillStyle = rgba(fill, 0.96);
        ctx.fillRect(p.x - bw * 0.5, p.y - bh * 0.5, bw, bh);
        ctx.fillStyle = rgba(mix(fill, P.ground, 0.35), 0.9);
        ctx.fillRect(p.x - bw * 0.5, p.y - bh * 0.5, bw * 0.28, bh);
      } else if (p.kind === 'sheet') {
        const sw = p.r * 1.5, sh = p.r * 1.9;
        ctx.fillStyle = rgba(P.ground, 0.9);
        ctx.strokeStyle = rgba(fill, 0.92);
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.moveTo(p.x - sw * 0.5, p.y - sh * 0.5);
        ctx.lineTo(p.x + sw * 0.15, p.y - sh * 0.5);
        ctx.lineTo(p.x + sw * 0.5, p.y - sh * 0.15);
        ctx.lineTo(p.x + sw * 0.5, p.y + sh * 0.5);
        ctx.lineTo(p.x - sw * 0.5, p.y + sh * 0.5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillStyle = rgba(P.ground, 0.8);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r + 1.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = rgba(fill, 0.95);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Land names set cleanly just outside each land's shore with a crisp paper halo
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const namePx = Math.max(11, Math.round(H * 0.072));
  ctx.font = `500 ${namePx}px ${P.display}`;
  const labelPos = [
    [lands[0].cx - W * 0.01, lands[0].cy - lands[0].ry - namePx * 0.65],
    [lands[1].cx + W * 0.01, lands[1].cy - lands[1].ry - namePx * 0.55],
    [lands[2].cx - lands[2].rx - W * 0.05, lands[2].cy + H * 0.03],
  ];
  lands.forEach((l, i) => {
    const [lx, ly] = labelPos[i];
    const cx = Math.max(28, Math.min(W - 28, lx));
    const cy = Math.max(12, Math.min(H - 12, ly));
    ctx.strokeStyle = rgba(P.ground, 0.92);
    ctx.lineWidth = 4;
    ctx.strokeText(l.name, cx, cy);
    ctx.fillStyle = rgba(mix(l.col, P.ink, 0.24), 0.95);
    ctx.fillText(l.name, cx, cy);
  });
}

const PAINTERS = {
  atlas: drawAtlas,
  celestial: drawCelestial,
  cloisonne: drawCloisonne,
  murmuration: drawMurmuration,
  pixelfield: drawPixelfield,
  planet: drawPlanet,
};

/** Draws a full-bleed high-DPI specimen plate for `gid` into `host`, cached by (gid, theme, light, size). */
export function drawGraphPlate(host, gid) {
  const rect = host.getBoundingClientRect();
  const W = Math.max(240, Math.round(rect.width || 440));
  const H = Math.max(120, Math.round(rect.height || 180));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const theme = document.documentElement.dataset.theme || 'mordant';
  const light = document.documentElement.dataset.light || 'day';
  const painter = PAINTERS[gid] || drawAtlas;
  const key = `${PAINTERS[gid] ? gid : 'atlas'}|${theme}|${light}|${W}x${H}|${dpr}`;

  let cached = cache.get(key);
  if (!cached) {
    cached = document.createElement('canvas');
    cached.width = Math.round(W * dpr);
    cached.height = Math.round(H * dpr);
    const ctx = cached.getContext('2d');
    ctx.scale(dpr, dpr);
    painter(ctx, W, H, palette());
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
    cache.set(key, cached);
  }

  let out = host.querySelector('canvas.sgp-canvas');
  if (!out) {
    out = document.createElement('canvas');
    out.className = 'sgp-canvas';
    out.setAttribute('aria-hidden', 'true');
    host.replaceChildren(out);
  }
  if (out.width !== cached.width || out.height !== cached.height) {
    out.width = cached.width;
    out.height = cached.height;
  }
  const octx = out.getContext('2d');
  octx.clearRect(0, 0, out.width, out.height);
  octx.drawImage(cached, 0, 0);
}

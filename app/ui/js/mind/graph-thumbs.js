/* Small still pictures of the six graph styles for Settings → Look.
   Drawn in the theme and light you have using live CSS tokens — zero WebGL, zero work for the page. */

const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}, ...kids) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, String(v));
  e.append(...kids);
  return e;
};
const path = (d, attrs = {}) => svgEl('path', { d, ...attrs });
const circle = (cx, cy, r, attrs = {}) => svgEl('circle', { cx, cy, r, ...attrs });
const rect = (x, y, width, height, attrs = {}) => svgEl('rect', { x, y, width, height, ...attrs });

const r1 = n => Math.round(n * 10) / 10;

function celestial() {
  const cx = 100, cy = 62, R = 52;
  const g = svgEl('g', { fill: 'none', stroke: 'currentColor', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  // Astrolabe outer bezel & declination circles
  g.append(
    circle(cx, cy, R, { 'stroke-width': 1.5, 'stroke-opacity': 0.8 }),
    circle(cx, cy, R - 3.5, { 'stroke-width': 0.6, 'stroke-opacity': 0.45 }),
    circle(cx, cy, 36, { 'stroke-width': 0.5, 'stroke-opacity': 0.25 }),
    circle(cx, cy, 20, { 'stroke-width': 0.5, 'stroke-opacity': 0.25 }),
    svgEl('ellipse', { cx: cx + 4, cy: cy - 3, rx: 43, ry: 34, transform: `rotate(-18 ${cx} ${cy})`, 'stroke-width': 0.9, stroke: 'var(--accent)', 'stroke-opacity': 0.72 }),
  );
  // Radial hour ticks around bezel
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const inner = i % 6 === 0 ? 20 : R - 6.5;
    g.append(path(`M${r1(cx + Math.cos(a) * inner)},${r1(cy + Math.sin(a) * inner)}L${r1(cx + Math.cos(a) * (R - 3.5))},${r1(cy + Math.sin(a) * (R - 3.5))}`, {
      'stroke-width': i % 6 === 0 ? 0.45 : 0.6,
      'stroke-opacity': i % 6 === 0 ? 0.22 : 0.55,
    }));
  }
  // Milky Way band of small note stars around the centre
  for (let i = 0; i < 54; i++) {
    const a = (i / 54) * Math.PI * 2;
    const rad = 25 + Math.sin(i * 5.7) * 4.2;
    g.append(circle(r1(cx + Math.cos(a) * rad), r1(cy + Math.sin(a) * rad), i % 3 === 0 ? 1.05 : 0.7, {
      fill: 'currentColor',
      stroke: 'none',
      'fill-opacity': 0.35 + (i % 4) * 0.14,
    }));
  }
  // Central constellation & 4 outer book constellations
  const figs = [
    [[93, 52], [104, 48], [109, 60], [102, 72], [91, 67], [93, 52]],
    [[64, 34], [73, 29], [78, 37]],
    [[128, 33], [138, 41], [132, 48]],
    [[130, 84], [122, 92], [113, 88]],
    [[66, 84], [75, 91], [82, 83]],
  ];
  figs.forEach((pts, idx) => {
    const d = 'M' + pts.map(([x, y]) => `${x},${y}`).join('L');
    if (idx === 0) {
      g.append(path(d + 'Z', { fill: 'var(--accent)', 'fill-opacity': 0.14, stroke: 'var(--accent)', 'stroke-width': 1.1, 'stroke-opacity': 0.85 }));
    } else {
      g.append(path(d, { 'stroke-width': 0.85, 'stroke-opacity': 0.68 }));
    }
    for (const [x, y] of pts) {
      g.append(circle(x, y, idx === 0 ? 1.8 : 1.45, { fill: idx === 0 ? 'var(--accent)' : 'currentColor', stroke: 'none', 'fill-opacity': idx === 0 ? 0.95 : 0.85 }));
    }
  });
  return g;
}

function cloisonne() {
  const g = svgEl('g', { fill: 'none', stroke: 'currentColor', 'stroke-linejoin': 'round' });
  g.append(rect(8, 8, 184, 108, { 'stroke-width': 1.5, 'stroke-opacity': 0.7 }));
  // Tiled stained-glass blooms: central emerald/accent cluster + flanking note mosaics
  const poly = (pts, fill, fo, sw = 1.1) =>
    path('M' + pts.map(([x, y]) => `${r1(x)},${r1(y)}`).join('L') + 'Z', { fill, 'fill-opacity': fo, 'stroke-width': sw, 'stroke-opacity': 0.72 });

  const makeBloom = (bx, by, r, spokes, accentFill) => {
    const inner = Array.from({ length: spokes }, (_, i) => {
      const a = (i / spokes) * Math.PI * 2 + 0.2;
      return [bx + Math.cos(a) * r * 0.46, by + Math.sin(a) * r * 0.46];
    });
    const outer = Array.from({ length: spokes }, (_, i) => {
      const a = (i / spokes) * Math.PI * 2 + 0.2;
      const w = 0.9 + ((i * 37) % 10) * 0.018;
      return [bx + Math.cos(a) * r * w, by + Math.sin(a) * r * w];
    });
    g.append(poly(inner, accentFill ? 'var(--accent)' : 'currentColor', accentFill ? 0.28 : 0.14, 1.3));
    for (let i = 0; i < spokes; i++) {
      const j = (i + 1) % spokes;
      const tint = (i % 3 === 0 ? 0.16 : i % 3 === 1 ? 0.08 : 0.22);
      g.append(poly([inner[i], outer[i], outer[j], inner[j]], accentFill ? 'var(--accent)' : 'currentColor', accentFill ? tint + 0.06 : tint, 1.05));
    }
    g.append(circle(bx, by, 2.2, { fill: accentFill ? 'var(--accent)' : 'currentColor', stroke: 'none', 'fill-opacity': 0.85 }));
  };

  makeBloom(46, 40, 26, 7, false);
  makeBloom(152, 42, 27, 7, false);
  makeBloom(54, 88, 23, 6, false);
  makeBloom(146, 86, 25, 7, false);
  makeBloom(100, 62, 29, 8, true);

  // Luminous leading seams bridging the blooms
  for (const d of [
    'M68,46 Q82,52 87,56',
    'M128,48 Q116,54 113,58',
    'M72,82 Q84,74 88,70',
    'M124,80 Q114,72 112,69',
    'M68,36 Q100,20 130,36',
  ]) {
    g.append(path(d, { stroke: 'var(--accent)', 'stroke-width': 1.5, 'stroke-opacity': 0.88, 'stroke-linecap': 'round' }));
  }
  return g;
}

function murmuration() {
  const g = svgEl('g', { fill: 'none', stroke: 'currentColor', 'stroke-linecap': 'round' });
  const hor = 84;
  // Distant low hills & horizon
  g.append(
    path(`M6,${hor} Q44,${hor - 7} 82,${hor - 2} T156,${hor - 6} T194,${hor - 1} L194,${hor} Z`, { fill: 'currentColor', 'fill-opacity': 0.14, stroke: 'none' }),
    path(`M6,${hor} L194,${hor}`, { 'stroke-width': 1.0, 'stroke-opacity': 0.55 }),
  );
  // Sweeping starling flocks in the sky
  const ribbon = (pts, count, spread, accent) => {
    const bits = [];
    for (let i = 0; i < count; i++) {
      const t = i / Math.max(1, count - 1);
      const u = 1 - t;
      const [p0, p1, p2] = pts;
      const bx = u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0];
      const by = u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1];
      const jitter = Math.sin(i * 12.7) * spread * Math.sin(t * Math.PI);
      const x = r1(bx + Math.cos(i * 7.3) * spread * 0.45);
      const y = r1(by + jitter);
      bits.push(`M${x},${y}l${i % 3 === 0 ? 2.4 : 1.7},${i % 2 === 0 ? -0.6 : 0.7}`);
    }
    g.append(path(bits.join(''), { stroke: accent ? 'var(--accent)' : 'currentColor', 'stroke-width': 1.15, 'stroke-opacity': accent ? 0.85 : 0.72 }));
  };
  ribbon([[22, 62], [74, 18], [136, 48]], 44, 9, false);
  ribbon([[96, 56], [142, 18], [184, 34]], 36, 8, true);
  ribbon([[30, 32], [58, 44], [86, 36]], 20, 5, false);

  // Subtle water ripples & floating lantern lights
  for (const [x1, x2, y, op] of [[18, 178, 92, 0.22], [12, 186, 100, 0.18], [24, 172, 109, 0.14], [36, 160, 117, 0.12]]) {
    g.append(path(`M${x1},${y}L${x2},${y}`, { 'stroke-width': 0.7, 'stroke-opacity': op }));
  }
  const lanterns = [
    [28, 96, 2.2], [44, 104, 1.8], [58, 94, 2.4], [74, 108, 2.0], [92, 96, 2.5],
    [110, 105, 1.9], [126, 95, 2.2], [144, 107, 2.0], [160, 96, 2.3], [174, 104, 1.7],
    [40, 114, 1.5], [84, 115, 1.6], [134, 114, 1.6],
  ];
  for (const [x, y, r] of lanterns) {
    g.append(
      circle(x, y, r * 2.1, { fill: 'var(--accent)', stroke: 'none', 'fill-opacity': 0.16 }),
      circle(x, y, r, { fill: 'var(--accent)', stroke: 'none', 'fill-opacity': 0.9 }),
    );
  }
  return g;
}

function pixelfield() {
  const g = svgEl('g', { fill: 'currentColor', stroke: 'none', 'shape-rendering': 'crispEdges' });
  // Ordered halftone clusters (concentric stepped pixel rings)
  const cluster = (cx, cy, rad) => {
    for (let dy = -rad; dy <= rad; dy += 4) {
      for (let dx = -rad; dx <= rad; dx += 4) {
        const d = Math.hypot(dx, dy);
        if (d > rad) continue;
        const on = d < rad * 0.48 || ((dx + dy) & 4) === 0;
        if (!on) continue;
        const sz = d < rad * 0.45 ? 2.6 : 1.8;
        g.append(rect(cx + dx - sz / 2, cy + dy - sz / 2, sz, sz, { 'fill-opacity': d < rad * 0.45 ? 0.72 : 0.42 }));
      }
    }
    g.append(rect(cx - 2.5, cy - 2.5, 5, 5, { fill: 'var(--accent)' }));
  };
  cluster(138, 54, 18);
  cluster(166, 26, 10);
  cluster(168, 92, 11);
  cluster(104, 24, 10);
  cluster(32, 86, 11);
  cluster(108, 98, 12);

  // Orthogonal stepped accent bridge routes
  const stair = d => path(d, { fill: 'none', stroke: 'var(--accent)', 'stroke-width': 1.8, 'stroke-dasharray': '4 2' });
  g.append(
    stair('M104,24 L104,40 L122,40 L122,54 L138,54'),
    stair('M138,54 L166,54 L166,26'),
    stair('M138,54 L152,54 L152,92 L168,92'),
    stair('M32,86 L32,106 L108,106 L108,98'),
    stair('M108,98 L108,74 L138,74 L138,54'),
  );

  // Neat two-column note block of crisp horizontal pixel dashes
  const block = (x, y) => {
    g.append(rect(x, y, 16, 3.2, { 'fill-opacity': 0.9 }));
    for (let r = 0; r < 4; r++) {
      g.append(rect(x, y + 6 + r * 3.5, 22 - (r % 2) * 4, 1.5, { 'fill-opacity': 0.48 }));
    }
  };
  block(26, 24);
  block(56, 24);
  block(26, 48);
  block(56, 48);
  return g;
}

function planet() {
  const cx = 100, cy = 62, R = 36;
  const g = svgEl('g', { fill: 'none', stroke: 'currentColor', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  // Back half of the tilted orbital ring (behind the globe)
  for (const [rx, ry, op] of [[78, 22, 0.45], [70, 19.5, 0.28], [62, 17, 0.45]]) {
    g.append(svgEl('ellipse', { cx, cy, rx, ry, transform: `rotate(-13 ${cx} ${cy})`, 'stroke-width': 0.8, 'stroke-opacity': op }));
  }
  // Planet disc masking the back ring
  g.append(
    circle(cx, cy, R, { fill: 'var(--ground)', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-opacity': 0.8 }),
    circle(cx, cy, R - 1, { fill: 'currentColor', 'fill-opacity': 0.08, stroke: 'none' }),
  );
  // Topographic continent contour rings on the globe
  const contour = (d, accent = false) => path(d, {
    fill: accent ? 'var(--accent)' : 'currentColor',
    'fill-opacity': accent ? 0.22 : 0.12,
    stroke: accent ? 'var(--accent)' : 'currentColor',
    'stroke-width': accent ? 1.1 : 0.75,
    'stroke-opacity': accent ? 0.8 : 0.45,
  });
  g.append(
    contour('M92,42 C106,38 118,48 116,60 C114,72 98,74 90,64 C84,56 84,45 92,42 Z', true),
    contour('M96,48 C105,46 111,52 109,59 C108,65 99,66 94,60 C91,56 91,50 96,48 Z', true),
    contour('M72,58 C78,54 84,60 82,68 C80,74 72,74 70,66 Z', false),
    contour('M102,78 C110,76 116,80 114,86 C110,90 100,88 100,82 Z', false),
  );
  // Survey routes between summits
  g.append(
    path('M102,55 L76,64 M102,55 L108,82 M76,64 L108,82', { stroke: 'currentColor', 'stroke-width': 1.0, 'stroke-opacity': 0.75 }),
    circle(102, 55, 2.0, { fill: 'var(--accent)', stroke: 'none' }),
    circle(76, 64, 1.6, { fill: 'currentColor', stroke: 'none' }),
    circle(108, 82, 1.6, { fill: 'currentColor', stroke: 'none' }),
  );
  // Front half of the orbital ring + note beads sweeping in front of the globe
  for (const [rx, ry, op] of [[78, 22, 0.72], [70, 19.5, 0.42], [62, 17, 0.72]]) {
    const a0 = 0.08, a1 = Math.PI - 0.08;
    const pts = [];
    for (let i = 0; i <= 28; i++) {
      const t = a0 + (a1 - a0) * (i / 28);
      const px = Math.cos(t) * rx, py = Math.sin(t) * ry;
      const ca = Math.cos(-13 * Math.PI / 180), sa = Math.sin(-13 * Math.PI / 180);
      pts.push([r1(cx + px * ca - py * sa), r1(cy + px * sa + py * ca)]);
    }
    g.append(path('M' + pts.map(([x, y]) => `${x},${y}`).join('L'), { 'stroke-width': 0.95, 'stroke-opacity': op }));
  }
  for (let i = 1; i < 16; i++) {
    const t = 0.14 + (Math.PI - 0.28) * (i / 16);
    const rx = 64 + (i % 3) * 6, ry = 17.6 + (i % 3) * 1.9;
    const px = Math.cos(t) * rx, py = Math.sin(t) * ry;
    const ca = Math.cos(-13 * Math.PI / 180), sa = Math.sin(-13 * Math.PI / 180);
    g.append(circle(r1(cx + px * ca - py * sa), r1(cy + px * sa + py * ca), i % 4 === 0 ? 1.55 : 1.05, {
      fill: i % 4 === 0 ? 'var(--accent)' : 'currentColor',
      stroke: 'none',
      'fill-opacity': 0.9,
    }));
  }
  return g;
}

function atlas() {
  const g = svgEl('g', { fill: 'none', stroke: 'currentColor', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  // Three organic lands with topographic shores and water echo lines
  const land = (outer, inner, echo, accent) => {
    const col = accent ? 'var(--accent)' : 'currentColor';
    g.append(
      path(echo, { stroke: col, 'stroke-width': 0.65, 'stroke-opacity': 0.22 }),
      path(outer, { fill: col, 'fill-opacity': accent ? 0.16 : 0.10, stroke: col, 'stroke-width': 1.15, 'stroke-opacity': accent ? 0.78 : 0.58 }),
      path(inner, { fill: col, 'fill-opacity': accent ? 0.12 : 0.08, stroke: col, 'stroke-width': 0.65, 'stroke-opacity': accent ? 0.38 : 0.28 }),
    );
  };
  land(
    'M22,52 C20,28 42,16 68,22 C88,26 94,48 84,68 C74,84 44,86 30,74 C22,67 23,60 22,52 Z',
    'M34,52 C33,38 48,30 64,34 C76,37 79,50 72,62 C65,71 46,72 38,64 C34,60 34,56 34,52 Z',
    'M16,52 C14,22 40,10 70,16 C95,21 101,49 89,73 C77,91 42,93 25,79 C16,71 17,61 16,52 Z',
    true,
  );
  land(
    'M118,36 C120,18 144,12 166,18 C184,23 188,42 178,56 C168,68 140,68 126,58 C118,52 117,44 118,36 Z',
    'M132,37 C134,27 148,23 161,27 C171,30 173,41 167,49 C160,55 144,55 136,49 C132,46 131,41 132,37 Z',
    'M112,35 C115,13 143,6 169,13 C190,19 195,43 183,61 C171,74 138,74 121,62 C112,55 111,45 112,35 Z',
    false,
  );
  land(
    'M98,94 C98,80 116,72 138,76 C156,79 162,92 154,104 C146,115 120,116 106,108 C99,104 98,99 98,94 Z',
    'M111,94 C112,86 123,82 135,84 C145,86 148,93 143,100 C138,106 123,106 115,101 C111,99 111,96 111,94 Z',
    'M92,94 C92,75 114,66 140,70 C162,74 169,92 159,109 C149,121 118,122 101,113 C93,108 92,101 92,94 Z',
    false,
  );
  // Bundled curved inter-land streams (solid links + dotted mentions)
  for (const [d, dashed] of [
    ['M72,44 Q102,32 138,38', false],
    ['M70,52 Q103,40 144,46', false],
    ['M62,64 Q94,70 118,88', false],
    ['M52,66 Q88,82 114,96', false],
    ['M152,54 Q152,70 138,84', false],
    ['M66,38 Q106,22 150,32', true],
    ['M144,54 Q142,72 128,90', true],
  ]) {
    g.append(path(d, {
      stroke: dashed ? 'currentColor' : 'var(--accent)',
      'stroke-width': dashed ? 0.85 : 1.05,
      'stroke-opacity': dashed ? 0.45 : 0.72,
      ...(dashed ? { 'stroke-dasharray': '2.4 2.8' } : {}),
    }));
  }
  // Notes & book spines inside each land
  const dots = [
    [44, 42, 1.8, true], [58, 38, 2.2, true], [68, 48, 1.7, true], [54, 56, 2.0, true], [40, 60, 1.5, true], [64, 64, 1.6, true], [48, 48, 1.4, true],
    [138, 36, 1.9, false], [152, 32, 2.1, false], [164, 40, 1.6, false], [146, 48, 1.8, false], [158, 50, 1.5, false],
    [118, 88, 1.7, false], [132, 86, 2.0, false], [142, 96, 1.6, false], [124, 100, 1.5, false], [112, 96, 1.4, false],
  ];
  for (const [x, y, r, acc] of dots) {
    g.append(circle(x, y, r, { fill: acc ? 'var(--accent)' : 'currentColor', stroke: 'none', 'fill-opacity': 0.9 }));
  }
  // Tiny book spine marks
  g.append(
    rect(50, 44, 4.2, 5.8, { rx: 0.5, fill: 'var(--accent)', stroke: 'var(--ground)', 'stroke-width': 0.6 }),
    rect(147, 36, 4.0, 5.4, { rx: 0.5, fill: 'currentColor', stroke: 'var(--ground)', 'stroke-width': 0.6 }),
  );
  return g;
}

const DRAW = { atlas, celestial, cloisonne, murmuration, pixelfield, planet };

export function graphThumb(id) {
  const svg = svgEl('svg', { viewBox: '0 0 200 124', 'aria-hidden': 'true', focusable: 'false' });
  svg.append((DRAW[id] || atlas)());
  return svg;
}

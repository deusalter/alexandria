/* Selvedge — theme manifest, slots (hanging silk hanks, warp ornament, shuttle furniture)
   and presentation decorator. Ported from design/directions/09-wildcard. */
(function () {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const GID = 'selvedge-room';

  // Registered with the skeleton before the shell builds the Graph place.
  const GRAPH_NIGHT_COLORS = {
    'rgba(243,244,241,.94)': 'rgba(30,29,43,.94)',
    'rgba(243,244,241,0.94)': 'rgba(30,29,43,.94)',
    '#1c2030': '#d8d6d2',
    '#555a68': '#a9a7b8',
    'rgba(28,32,48,.45)': 'rgba(216,214,210,.45)',
    'rgba(28,32,48,0.45)': 'rgba(216,214,210,.45)',
    '#ad174e': '#ff85aa',
    '#096554': '#69dab8',
    '#214ac1': '#a1bbff',
    '#7737a7': '#dcabff',
  };

  function patchGraphCanvasLight(win) {
    const letters = win && win.document && win.document.getElementById('letters');
    const ctx = letters && letters.getContext('2d');
    if (!ctx || ctx.__svLightPatched) return;
    const proto = win.CanvasRenderingContext2D && win.CanvasRenderingContext2D.prototype;
    if (!proto) return;
    const mapColor = v => {
      if (!win.__svNight || typeof v !== 'string') return v;
      const key = v.trim().toLowerCase().replace(/\s+/g, '');
      return GRAPH_NIGHT_COLORS[key] || v;
    };
    ['fillStyle', 'strokeStyle'].forEach(prop => {
      const desc = Object.getOwnPropertyDescriptor(proto, prop);
      if (!desc || !desc.get || !desc.set) return;
      Object.defineProperty(ctx, prop, {
        configurable: true,
        get() { return desc.get.call(this); },
        set(v) { desc.set.call(this, mapColor(v)); },
      });
    });
    ctx.__svLightPatched = true;
  }

  AX.registerGraph(GID, {
    name: 'Silk room',
    url: '../directions/09-wildcard/index.html?hud=0#graph',
    hide: '.selvedge, .loose, #controls, .band',
    css: [
      'html.sv-night, body.night, body.night[data-route=graph] {',
      '  --ground: #1e1d2b !important;',
      '  --ink: #d8d6d2 !important;',
      '  --muted: #a9a7b8 !important;',
      '  --human: #ff85aa !important;',
      '  --claude: #69dab8 !important;',
      '  --codex: #a1bbff !important;',
      '  --antigravity: #dcabff !important;',
      '  --correspondent: #f0c26a !important;',
      '  --book: #d8d6d2 !important;',
      '  --soft: #47445b !important;',
      '  --sun: #f2a429 !important;',
      '  background: #1e1d2b !important;',
      '  color: #d8d6d2 !important;',
      '}',
      'body.night main {',
      '  background: #1e1d2b !important;',
      '}',
      'body.night #weave {',
      '  background: #1e1d2b !important;',
      '}',
      'body.night[data-level=near] #weave, body.night.undressed #weave {',
      '  background:',
      '    repeating-linear-gradient(0deg, rgba(216,214,210,.05) 0 1px, transparent 1px 4px),',
      '    repeating-linear-gradient(90deg, rgba(216,214,210,.04) 0 1px, transparent 1px 5px),',
      '    #232132 !important;',
      '}',
      'body.night .inspect {',
      '  background: rgba(30, 29, 43, .95) !important;',
      '  color: #d8d6d2 !important;',
      '  box-shadow: 0 0 0 1px #4b4666, 0 10px 28px rgba(0, 0, 0, .48) !important;',
      '}',
      'body.night .inspect h3, body.night .inspect .group .k, body.night .inspect .group button, body.night .inspect .grown, body.night .inspect .act {',
      '  color: #d8d6d2 !important;',
      '}',
      'body.night .inspect .kindline, body.night .inspect .count, body.night .inspect .group button.grown {',
      '  color: #a9a7b8 !important;',
      '}',
      'body.night .inspect kbd { color: #f2a429 !important; }',
      'body.night .caption { background: rgba(30, 29, 43, .92) !important; }',
    ].join('\n'),
    syncLight(win, night) {
      try {
        if (!win || !win.document) return;
        const on = !!night;
        win.__svNight = on;
        win.document.documentElement.classList.toggle('sv-night', on);
        if (win.document.body) win.document.body.classList.toggle('night', on);
        patchGraphCanvasLight(win);
      } catch (e) {}
    },
  });

  const svgEl = (tag, attrs) => {
    const e = document.createElementNS(NS, tag);
    if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  };

  // Deterministic PRNG for silk strand organic twist and flyaways
  const mkRnd = s => () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };

  // Authentic 5-stop natural-dyed silk ramps (ported from 09-wildcard/silk.js)
  const DYES = {
    lapis:   ['#10174d', '#1023a9', '#2d4fe6', '#7d93fd', '#d4e2ff'],
    violet:  ['#2b0c43', '#5f1893', '#9a4dea', '#c395fc', '#efd6ff'],
    ink:     ['#0a0a21', '#1a1940', '#282865', '#7473a7', '#bdcaff'],
    sun:     ['#984114', '#e88800', '#ffbe0a', '#ffdf5a', '#fff5c1'],
    leaf:    ['#002728', '#00664e', '#00a46c', '#70d6a7', '#d6ffce'],
    azur:    ['#00254b', '#0066c2', '#249df3', '#69e2f5', '#e5ffff'],
    scarlet: ['#6c100b', '#d92116', '#fc4d23', '#ff9153', '#ffd59b'],
    rose:    ['#530d34', '#ae064b', '#ea1c62', '#ff6290', '#ffbed0'],
    lime:    ['#474508', '#969e06', '#d1da0a', '#edfa6a', '#f5ffbe'],
  };

  // Pre-parsed RGB tuples for fast tint interpolation along silk filaments
  const DYE_RGB = {};
  for (const k in DYES) {
    DYE_RGB[k] = DYES[k].map(hex => {
      const n = parseInt(hex.slice(1), 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    });
  }

  function tintRgb(col, l) {
    const stops = DYE_RGB[col] || DYE_RGB.lapis;
    const v = Math.max(0, Math.min(l * 4, 3.999));
    const i = v | 0;
    const f = v - i;
    const a = stops[i], b = stops[i + 1];
    return `rgb(${(a[0] + (b[0] - a[0]) * f) | 0},${(a[1] + (b[1] - a[1]) * f) | 0},${(a[2] + (b[2] - a[2]) * f) | 0})`;
  }

  // Eight dye families: what kind of work each skein is (consistent with 09-wildcard)
  const KIND_DYE = {
    novel: 'lapis', drama: 'lapis',
    poetry: 'violet', scripture: 'violet',
    philosophy: 'ink', theology: 'ink',
    essays: 'sun', letters: 'sun', journal: 'sun', criticism: 'sun',
    'natural history': 'leaf', 'history of science': 'leaf',
    travel: 'azur', cartography: 'azur',
    'memory arts': 'scarlet', archive: 'scarlet', reference: 'scarlet', art: 'scarlet',
  };
  const kindDye = w => w.mine ? 'rose' : (KIND_DYE[w.kind] || 'lime');

  // Consistent hank facts derived directly from corpus fields
  function hankFacts(w, refTime) {
    const pages = w.mine ? (w.words || 18000) / 300 : (w.pages || 240);
    const notes = w.mine ? (w.chapters ? w.chapters.length * 7 : 36) : (w.annotationCount || 0);
    const lastIso = w.mine ? (w.repo && w.repo.lastCommit) : w.lastOpened;
    const months = lastIso ? Math.max(0, (refTime - Date.parse(lastIso)) / 2.63e9) : 6;
    const wraps = w.mine ? 0 : Math.min(6, w.timesRead || 0);
    const tie = w.mine
      ? Math.max(0.08, Math.min(0.95, (w.words || 0) / Math.max(1, w.targetWords || 60000)))
      : (w.status === 'reading' ? Math.max(0.06, Math.min(0.94, w.progress || 0.35)) : null);
    return {
      col: kindDye(w),
      pages,
      notes,
      months,
      wraps,
      tie,
      cut: !w.mine && w.status === 'abandoned',
      twist: !w.mine && w.status === 'reference',
    };
  }

  // Paint one multi-filament dyed-silk skein onto a Canvas 2D context.
  // Returns the normalized bottom Y (0..1 of canvas height) so the title plumb-thread meets the hem.
  function paintHankCanvas(canvas, w, idx, cssW, cssH, rodPx, refTime, isNight) {
    const dpr = Math.min(2.5, Math.max(2, window.devicePixelRatio || 1));
    canvas.width = Math.max(1, Math.round(cssW * dpr));
    canvas.height = Math.max(1, Math.round(cssH * dpr));

    const c = canvas.getContext('2d');
    const CW = 150;
    const CH = CW * (cssH / cssW);
    const sx = canvas.width / CW;
    const sy = canvas.height / CH;
    c.setTransform(sx, 0, 0, sy, 0, 0);
    c.lineCap = 'round';
    c.lineJoin = 'round';

    const f = hankFacts(w, refTime);
    const r = mkRnd(idx * 97 + 613 + (w.id ? w.id.charCodeAt(w.id.length - 1) * 19 : 0));
    const cx = CW * 0.5;
    const rodY = rodPx * (CH / cssH);

    // Slip down from the iron rod: longer unopened -> longer dark suspension cord
    const drop = f.months < 1.8 ? 0 : Math.min(26, 5 + f.months * 0.36);
    const top = rodY + drop;

    // Length encodes pages (sqrt compressed so short poems and long novels both read well)
    const lenNorm = Math.sqrt(Math.max(0, Math.min(1, (f.pages - 48) / 1650)));
    const maxLen = Math.max(110, CH - 12 - rodY);
    const minLen = maxLen * 0.46;
    const d = Math.min(CH - 11 - top, minLen + (maxLen - minLen) * lenNorm);
    const bot = top + d;

    // Fullness (width + filament count) encodes her notes in the work
    const fullNorm = Math.sqrt(Math.min(1, f.notes / 212));
    const half = 13 + 17.5 * fullNorm;
    const nBase = Math.round(135 + 195 * fullNorm);

    // Night lift keeps deep indigo/lapis skeins luminous on loom dusk ground
    const nightLift = isNight ? (f.col === 'ink' ? 0.21 : f.col === 'lapis' || f.col === 'violet' ? 0.09 : 0.04) : 0;

    // Build a pooled bank of 8 multi-stop silk luster gradients for a given colour & light shift
    function makeBank(col, y0, y1, lightShift, horiz) {
      const bank = new Array(8);
      const phase0 = r() * 6.28;
      for (let g = 0; g < 8; g++) {
        const grad = horiz
          ? c.createLinearGradient(cx - half - 8, y0, cx + half + 8, y1)
          : c.createLinearGradient(cx - 8 + g * 2.3, y0, cx + 8 - g * 2.3, y1);
        const base = 0.21 + (g / 7) * 0.54 + lightShift;
        for (let s = 0; s <= 6; s++) {
          const sheen = 0.14 * Math.sin(s * 1.66 + phase0 + g * 0.58) - 0.05;
          grad.addColorStop(s / 6, tintRgb(col, base + sheen));
        }
        bank[g] = grad;
      }
      return bank;
    }

    // Draw n individual cubic-bezier filaments along a control rail [x, y, spreadX, spreadY]
    function yarn(rail, col, n, lo, hi, lightShift, fuzz, alpha, horiz) {
      const yMin = Math.min(...rail.map(p => p[1])) - 8;
      const yMax = Math.max(...rail.map(p => p[1])) + 8;
      const bank = makeBank(col, yMin, yMax, lightShift, horiz);
      const phase = r() * 5;
      const count = Math.max(4, Math.round(n));
      for (let j = 0; j < count; j++) {
        const u = r();
        const t = lo + (hi - lo) * u;
        const fly = r() < 0.11;
        const stray = (fly ? 24 : 2.3) * fuzz;
        const face = 0.42 + 0.30 * Math.sin(u * Math.PI) - 0.07 * u
          + (r() - 0.5) * 0.34
          + Math.sin(phase + u * 35) * 0.075;
        const gi = Math.max(0, Math.min(7, Math.floor(face * 8)));

        c.beginPath();
        const p0 = rail[0];
        c.moveTo(
          p0[0] + (p0[2] || 0) * t + (r() - 0.5) * stray,
          p0[1] + (p0[3] || 0) * t + (r() - 0.5) * stray
        );
        for (let k = 1; k < rail.length; k += 3) {
          const p1 = rail[k], p2 = rail[k + 1], p3 = rail[k + 2];
          c.bezierCurveTo(
            p1[0] + (p1[2] || 0) * t + (r() - 0.5) * stray,
            p1[1] + (p1[3] || 0) * t + (r() - 0.5) * stray,
            p2[0] + (p2[2] || 0) * t + (r() - 0.5) * stray,
            p2[1] + (p2[3] || 0) * t + (r() - 0.5) * stray,
            p3[0] + (p3[2] || 0) * t + (r() - 0.5) * stray,
            p3[1] + (p3[3] || 0) * t + (r() - 0.5) * stray
          );
        }
        c.lineWidth = fly ? 0.38 : (j < count * 0.44 ? 1.48 : 0.34 + r() * 0.82);
        c.strokeStyle = bank[gi];
        c.globalAlpha = (fly ? 0.55 : 0.94) * alpha;
        c.stroke();
      }
      c.globalAlpha = 1;
    }

    const left = cx - half;
    const right = cx + half;

    // 1. Suspension cord over the rod when the hank has slipped down
    if (drop > 0) {
      const cordLift = isNight ? 0.30 : -0.14;
      yarn(
        [
          [cx - 1.4, rodY - 4, 2.8, 0],
          [cx - 1.4, rodY + drop * 0.36, 2.8, 0],
          [cx - 1.4, rodY + drop * 0.72, 2.8, 0],
          [cx - 1.4, top + 6, 2.8, 0],
        ],
        'ink', 12, 0, 1, cordLift, 0.22, 0.95, false
      );
      // Cord loop visibly wrapping over the iron rod
      yarn(
        [
          [cx - 4.2, rodY - 2, 0, 3],
          [cx - 2, rodY - 6, 0, 3],
          [cx + 2, rodY - 6, 0, 3],
          [cx + 4.2, rodY - 2, 0, 3],
        ],
        'ink', 10, 0, 1, cordLift + 0.08, 0.18, 0.96, true
      );
    }

    // 2. Main silk skein body: cut & frayed hanging legs if abandoned, else twisted multi-ply silk hank
    const shoulderL = drop > 0 ? cx - half * 0.44 : left + 1;
    const shoulderR = drop > 0 ? cx + half * 0.44 : right - 1;
    const crownY = drop > 0 ? top + 3 : rodY + 1;

    if (f.cut) {
      // Abandoned: cut through at the bottom; two gravity-weighted silk legs hang straight down and fray
      for (const [sx0, dir] of [[left + 3, -1], [right - 3, 1]]) {
        const startX = drop > 0 ? cx + dir * (half * 0.42) : sx0;
        const leg = [
          [startX, crownY, -dir * 9, 2],
          [sx0 + dir * 1.5, top + d * 0.24, -dir * 9, 3],
          [sx0 - dir * 1.0, top + d * 0.66, -dir * 10, 6],
          [sx0 + dir * 1.5, bot - 14, dir * 10, 26],
        ];
        yarn(leg, f.col, nBase * 0.56, 0, 1, -0.07 + nightLift, 0.92, 1, false);
        yarn(leg, f.col, nBase * 0.24, 0.18, 0.68, 0.14 + nightLift, 2.2, 0.9, false);
        // Soft uneven frayed silk filaments hanging at varied cut lengths
        const fray = [
          [sx0, top + d * 0.66, -dir * 8, 4],
          [sx0 + dir * 1.0, top + d * 0.80, dir * 10, 10],
          [sx0 + dir * 2.0, bot - 9, dir * 14, 18],
          [sx0 + dir * 2.5, bot + 2, dir * 18, 20],
        ];
        yarn(fray, f.col, Math.max(16, nBase * 0.16), 0, 1, 0.08 + nightLift, 1.8, 0.76, false);
      }
      // Smooth silk loop at top (over rod or cord)
      const capY = drop > 0 ? top - 5.5 : rodY - 6.0;
      yarn(
        [
          [shoulderL - 1, crownY + 5, 7, 0],
          [shoulderL + 1, capY, 6, 0],
          [shoulderR - 1, capY, -6, 0],
          [shoulderR + 1, crownY + 5, -7, 0],
        ],
        f.col, Math.max(24, nBase * 0.22), 0, 1, 0.07 + nightLift, 0.22, 0.98, true
      );
    } else {
      // Authentic figure-eight twisted silk skein (adapted directly from 09-wildcard/silk.js geometry)
      const a = f.twist ? half * 1.22 : (r() - 0.5) * 9;
      const bw = Math.max(11, half * 0.74);

      // Back ply (deeper dyed shadow, outer silhouette & soft feathered bottom bight)
      const rail = [
        [shoulderL, crownY, -bw * 0.72, 2],
        [left + a, top + d * 0.35, bw * 0.48, 0],
        [left - a, top + d * 0.48, -bw * 1.05, 0],
        [left, bot - d * 0.18, -bw * 0.65, 2],
        [left + 3, bot + 2, -bw * 0.6, 10],
        [right - 3, bot + 2, bw * 0.72, 10],
        [right, bot - d * 0.17, bw * 0.68, 2],
        [right + a, top + d * 0.49, bw * 1.0, 0],
        [right - a, top + d * 0.33, -bw * 0.42, 0],
        [shoulderR, crownY, bw * 0.72, 2],
      ];
      yarn(rail, f.col, nBase * 0.58, 0, 1, -0.12 + nightLift, 0.92, 1, false);
      yarn(rail, f.col, nBase * 0.18, 0.24, 0.52, 0.14 + nightLift, 1.35, 0.94, false);

      // Front crossing fold (true silk X-twist across the center waist + soft staggered lower hem)
      const fold = [
        [shoulderR + 6, crownY - 1, -bw * 0.95, 2],
        [right + bw * 0.95, top + d * 0.26, -bw * 1.45, 0],
        [left - bw * 0.75, top + d * 0.52, bw * 0.85, 0],
        [left, bot - d * 0.16, bw * 0.78, 2],
        [left + 4, bot + 7, bw * 0.65, -11],
        [right + 6, bot + 6, -bw * 0.65, -8],
        [right + 6, bot - d * 0.16, -bw * 0.88, 2],
        [right + bw * 0.62, top + d * 0.60, -bw * 0.55, 0],
        [left - bw * 1.65, top + d * 0.28, bw * 1.78, 0],
        [shoulderL - 6, crownY - 1, bw * 0.88, 2],
      ];
      yarn(fold, f.col, nBase * 0.72, 0, 1, 0.03 + nightLift, 0.96, 1, false);
      yarn(fold, f.col, nBase * 0.16, 0.52, 0.80, 0.15 + nightLift, 1.45, 0.92, false);

      // Loop over the iron rod (or gathered silk crown hooked onto the suspension cord)
      if (drop === 0) {
        // Subtle underside contact shadow where silk bends directly over the iron bar
        c.save();
        c.strokeStyle = isNight ? 'rgba(8,8,18,0.45)' : 'rgba(18,20,34,0.24)';
        c.lineWidth = 3.8;
        c.beginPath();
        c.moveTo(left - 2, rodY + 2.8);
        c.lineTo(right + 2, rodY + 2.8);
        c.stroke();
        c.restore();

        // Smooth glossy silk collar arching cleanly OVER the iron bar
        const bW = Math.max(8, half * 0.52);
        for (const [bx, sgn] of [[left, 1], [right, -1]]) {
          yarn(
            [
              [bx, rodY + 7, sgn * bW, 0],
              [bx + sgn * 1, rodY - 4.8, sgn * bW, 0],
              [bx + sgn * 6, rodY - 5.2, sgn * (bW * 0.82), 0],
              [bx + sgn * 7, rodY + 6, sgn * (bW * 0.8), 0],
            ],
            f.col, Math.max(22, nBase * 0.16), 0, 1, 0.10 + nightLift, 0.14, 0.98, false
          );
        }
      } else {
        // Slipped hank: continuous soft silk bight gathered cleanly through the cord loop
        yarn(
          [
            [shoulderL - 4, top + 9, 9, 0],
            [shoulderL + 1, top - 5.5, 7, 0],
            [shoulderR - 1, top - 5.5, -7, 0],
            [shoulderR + 4, top + 9, -9, 0],
          ],
          f.col, Math.max(28, nBase * 0.24), 0, 1, 0.08 + nightLift, 0.34, 0.98, true
        );
      }
    }

    // 3. Head wraps: dark ink thread wound snugly round the upper neck (one band per complete reading)
    if (f.wraps > 0) {
      const wrapCount = Math.min(6, f.wraps);
      const wrapGap = Math.min(11.5, Math.max(7.8, (d * 0.28) / wrapCount));
      const wrapStart = top + (drop === 0 ? 15 : 14);
      const wrapLift = isNight ? 0.30 : 0.02;
      for (let k = 0; k < wrapCount; k++) {
        const wy = wrapStart + k * wrapGap;
        const fracY = Math.max(0, Math.min(0.45, (wy - top) / d));
        const localW = half * (1.02 - fracY * 0.30) + 5.5;
        // Soft seated shadow underneath the wound dark thread
        c.save();
        c.strokeStyle = isNight ? 'rgba(6,6,14,0.52)' : 'rgba(14,16,30,0.24)';
        c.lineWidth = 3.8;
        c.beginPath();
        c.moveTo(cx - localW, wy + 2.2);
        c.quadraticCurveTo(cx, wy + 5.6, cx + localW, wy + 2.2);
        c.stroke();
        c.restore();

        yarn(
          [
            [cx - localW, wy, 1, 3.6],
            [cx - localW * 0.36, wy + 3.2, 1, 3.6],
            [cx + localW * 0.36, wy + 3.2, 0, 3.6],
            [cx + localW, wy, 1, 3.6],
          ],
          'ink', 24, 0, 1, wrapLift, 0.24, 0.98, true
        );
      }
    }

    // 4. Gold (marigold) tie wound round the skein where she stopped (reading / drafting)
    if (f.tie != null && !f.cut) {
      const tieMinY = top + (f.wraps > 0 ? 18 + f.wraps * 10 : 22);
      const tieMaxY = Math.max(tieMinY + 18, bot - 26);
      const ty = tieMinY + (tieMaxY - tieMinY) * f.tie;
      const waistPinch = 1 - 0.18 * Math.sin(f.tie * Math.PI);
      const tl = half * waistPinch * 1.04 + 6.5;

      // Dark underside/edge seam so the marigold tie reads unmistakably even on saffron-dyed silk
      c.save();
      c.strokeStyle = f.col === 'sun'
        ? (isNight ? 'rgba(18,16,34,0.78)' : 'rgba(28,22,42,0.68)')
        : (isNight ? 'rgba(10,8,18,0.56)' : 'rgba(68,28,8,0.38)');
      c.lineWidth = f.col === 'sun' ? 8.6 : 7.0;
      c.beginPath();
      c.moveTo(cx - tl, ty + 2.4);
      c.quadraticCurveTo(cx, ty + 6.8, cx + tl, ty + 2.4);
      c.stroke();
      c.restore();

      // Wound golden marigold silk strands
      yarn(
        [
          [cx - tl, ty, 1, 7.2],
          [cx - tl * 0.36, ty + 4.2, 1, 7.2],
          [cx + tl * 0.36, ty + 4.2, 0, 7.2],
          [cx + tl, ty, 1, 7.2],
        ],
        'sun', 46, 0, 1, 0.05, 0.32, 0.99, true
      );
      // Bright crest sheen along the wound gold wrap
      yarn(
        [
          [cx - tl + 3, ty + 1.1, 0, 2.0],
          [cx - tl * 0.3, ty + 4.4, 0, 2.0],
          [cx + tl * 0.3, ty + 4.4, 0, 2.0],
          [cx + tl - 3, ty + 1.1, 0, 2.0],
        ],
        'sun', 12, 0.45, 0.92, 0.28, 0.16, 0.88, true
      );
    }

    return Math.min(0.98, (bot + 7) / CH);
  }

  // Build SVG catenary confidence curve (slack dashed + kink when low, taut continuous when high)
  function buildCatenarySVG(c, agent, wide, isNight) {
    const W = wide ? 260 : 136;
    const H = wide ? 60 : 28;
    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' });
    const palette = isNight ? {
      claude: ['#194D40', '#38A889', '#69DAB8', '#B8F6E2'],
      codex: ['#22387A', '#6288F0', '#A1BBFF', '#DCE6FF'],
      antigravity: ['#49226B', '#A86BE0', '#DCABFF', '#F2DEFF'],
    } : {
      claude: ['#002728', '#00664E', '#00A46C', '#70D6A7'],
      codex: ['#10174D', '#1023A9', '#2D4FE6', '#7D93FD'],
      antigravity: ['#2B0C43', '#5F1893', '#9A4DEA', '#C395FC'],
    };
    const cols = palette[agent] || palette.claude;
    const pinCol = isNight ? '#D8D6D2' : '#1C2030';
    const kinkCol = isNight ? '#FF85AA' : '#AD174E';
    const goldCol = isNight ? '#F2A429' : '#E88800';

    const clamped = Math.max(0, Math.min(1, Number.isFinite(c) ? c : 0.5));
    const slack = clamped < 0.6;
    const yPin = wide ? 12 : 9;
    const maxSag = wide ? 80 : 30;
    const sag = (wide ? 3 : 1.5) + (1 - clamped) * maxSag;
    const dash = slack ? (wide ? '10 5' : '6 4') : null;
    const x1 = 6, x2 = W - 6, xm = W / 2;

    const layers = wide
      ? [
          [cols[0], 7.5, 0.22, sag + 4],
          [cols[1], 4.2, 0.58, sag + 1],
          [cols[2], 2.2, 0.95, sag - 1],
          [goldCol, 1.35, 0.88, sag + 0.5],
          [cols[3], 1.0, 0.8, sag - 2.5],
        ]
      : [
          [cols[0], 4.5, 0.24, sag + 2],
          [cols[1], 2.4, 0.72, sag],
          [cols[2], 1.4, 0.96, sag - 0.8],
          [goldCol, 0.9, 0.85, sag + 0.4],
        ];

    layers.forEach(([stroke, sw, op, s]) => {
      const attrs = {
        d: `M${x1},${yPin} Q${xm},${yPin + s} ${x2},${yPin}`,
        fill: 'none',
        stroke,
        'stroke-width': String(sw),
        opacity: String(op),
        'stroke-linecap': 'round',
      };
      if (dash) attrs['stroke-dasharray'] = dash;
      svg.append(svgEl('path', attrs));
    });

    // Midpoint settlement mark: raspberry kink on slack inference, subtle marigold tie on taut
    const midY = yPin + sag * 0.5;
    if (slack) {
      const kw = wide ? 14 : 9, kh = wide ? 8 : 5;
      svg.append(svgEl('path', {
        d: `M${xm - kw},${midY} L${xm - kw / 2},${midY - kh} L${xm},${midY + kh} L${xm + kw / 2},${midY - kh} L${xm + kw},${midY}`,
        fill: 'none', stroke: kinkCol, 'stroke-width': wide ? '2.4' : '1.8',
        'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      }));
    } else if (clamped >= 0.82) {
      const r = wide ? 4.5 : 3;
      svg.append(svgEl('path', {
        d: `M${xm - r * 2.2},${midY} C${xm - r},${midY - r * 2} ${xm + r},${midY - r * 2} ${xm + r * 0.4},${midY} S${xm - r},${midY + r * 1.6} ${xm + r * 2.2},${midY}`,
        fill: 'none', stroke: kinkCol, 'stroke-width': wide ? '2.2' : '1.6', 'stroke-linecap': 'round',
      }));
    }

    svg.append(
      svgEl('circle', { cx: x1, cy: yPin, r: wide ? '3.8' : '2.6', fill: pinCol }),
      svgEl('circle', { cx: x2, cy: yPin, r: wide ? '3.8' : '2.6', fill: pinCol })
    );
    return svg;
  }

  // Build knot status glyph for Discoveries (kept = tight knot, contested = kink, dismissed = slack, new = dashed loop)
  function buildKnotGlyph(status, hero) {
    const svg = svgEl('svg', {
      class: hero ? 'sv-knot-hero' : 'sv-knot-ico',
      viewBox: '0 0 36 28',
      'aria-hidden': 'true',
    });
    const st = status || 'new';
    const g = svgEl('g', { fill: 'none', 'stroke-width': hero ? '2.2' : '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    if (st === 'dismissed') {
      g.append(svgEl('path', { d: 'M2,8 Q18,26 34,8', stroke: 'var(--ink-soft)' }));
    } else if (st === 'contested') {
      g.append(
        svgEl('path', { d: 'M2,14 H10 L13,7 L18,21 L23,7 L26,14 H34', stroke: 'var(--p-her)' }),
        svgEl('circle', { cx: '18', cy: '14', r: '5', stroke: 'var(--accent)' })
      );
    } else if (st === 'kept') {
      g.append(
        svgEl('path', { d: 'M2,14 H13 M23,14 H34', stroke: 'var(--ink)' }),
        svgEl('circle', { cx: '18', cy: '14', r: '5', stroke: 'var(--p-her)' }),
        svgEl('path', { d: 'M15,14 Q18,10 21,14 Q18,18 15,14', stroke: 'var(--accent)', 'stroke-width': '1.8' })
      );
    } else {
      g.append(
        svgEl('path', { d: 'M2,14 H11 M25,14 H34', stroke: 'var(--p-her)' }),
        svgEl('circle', { cx: '18', cy: '14', r: '7', stroke: 'var(--p-her)', 'stroke-dasharray': '3.5 3' })
      );
    }
    svg.append(g);
    return svg;
  }

  // Remember active bay across light switches (D) on paged viewports
  let savedBay = null;
  let savedBaySel = null;
  let savedBaySort = null;

  AX.theme({
    id: 'selvedge',
    name: 'Selvedge',
    short: 'Selvedge',
    origin: '09-wildcard',
    tagline: 'Dyed-silk hanks, stitched threads and tension lines.',
    conditions: ['day', 'night'],
    conditionNames: { day: 'daylight', night: 'loom dusk' },
    epithets: {
      library: 'Hanks',
      reader: 'Cloth',
      studio: 'Drafting cloth',
      'human-memory': 'Selvedge',
      'agent-memory': 'Tension bay',
      discovery: 'Knots',
      graph: 'Silk room',
    },
    swatch: { ground: '#F3F4F1', leaf: '#F3F4F1', ink: '#1C2030', accent: '#E88800', chips: ['#F3F4F1', '#AD174E', '#E88800'] },
    manuscriptsOnShelf: true,
    graph: GID,
    reading: 'The book is set in Crimson Pro on calm cloth. Her words stand on the right in Vollkorn with a raspberry crossing stitch. Agents speak on the left, each with its own typeface and stitched edge: IBM Plex Sans with a green loop for Claude Code, IBM Plex Mono with a blue step for Codex, and Archivo with a lilac zig-zag for Antigravity. A slack dashed catenary marks weak inference; a taut continuous thread marks strong confidence. On the shelf, dye colour names the kind of work: lapis blue for novels and plays, violet for poetry and scripture, indigo ink for philosophy and theology, saffron gold for essays, letters, journals and criticism, leaf green for natural history and science, azure for travel and charts, scarlet for memory arts, archives and reference, and rose crimson for her three manuscripts. Length is pages; fullness is how many notes she has made in it. Each dark ink tie at the head is one complete reading; a gold marigold tie sits where she stopped in a book she is reading or a manuscript she is drafting. A hank slips lower on its cord the longer it has gone unopened; a tightly twisted hank is kept for reference; a cut, frayed bottom was abandoned.',
    slots: {
      // ── Shelf: Multi-rod room of dyed-silk Canvas 2D hanks (all 92 in view at 1280×800 and 1600×1000; 2 clean bays at 1024×720)
      shelf(el, ctx, AX) {
        const isNight = AX.state.light === 'night';
        const refTime = Date.parse((AX.A.meta && AX.A.meta.today) || '2026-12-14');

        const manuscripts = AX.A.manuscripts.map(m => ({
          id: m.id,
          title: m.title,
          short: m.title,
          author: 'Ines Varley',
          authorSort: 'Varley, Ines',
          words: m.words,
          targetWords: m.targetWords,
          chapters: m.chapters,
          repo: m.repo,
          acquired: m.started,
          status: 'reading',
          mine: true,
        }));
        // Manuscripts first, matching surfaces.js arrow-key stepping order
        const items = manuscripts.concat(ctx.works);

        const room = document.createElement('div');
        room.className = 'sv-room';
        el.append(room);

        let curState = ctx;
        let prevSelected = ctx.selected;
        let activePage = 0;
        let hanks = {};
        let itemPage = {};
        let pageEls = [];
        let bayBtns = [];
        let lastKey = '';

        function tickLabel(w) {
          if (w.mine) return 'Hers';
          if (ctx.sort === 'acquired') return (w.acquired || '').slice(0, 4);
          if (ctx.sort === 'author') return (w.authorSort || w.title).slice(0, 1).toUpperCase();
          const n = w.annotationCount || 0;
          if (n >= 100) return '100+';
          if (n >= 50) return '50+';
          if (n >= 25) return '25+';
          if (n >= 10) return '10+';
          return '<10';
        }

        function bayRange(slice) {
          const hasMine = slice.some(w => w.mine);
          const worksOnly = slice.filter(w => !w.mine);
          const first = worksOnly[0] || slice[0];
          const last = worksOnly[worksOnly.length - 1] || slice[slice.length - 1];
          let rng = '';
          if (ctx.sort === 'acquired') {
            const a = (first.acquired || '').slice(0, 4);
            const b = (last.acquired || '').slice(0, 4);
            rng = a === b ? a : `${a}–${b}`;
          } else if (ctx.sort === 'author') {
            const a = (first.authorSort || first.title).slice(0, 1).toUpperCase();
            const b = (last.authorSort || last.title).slice(0, 1).toUpperCase();
            rng = `${a}–${b}`;
          } else {
            rng = `${first.annotationCount || 0}–${last.annotationCount || 0}`;
          }
          return hasMine ? `Hers · ${rng}` : rng;
        }

        function setBay(pIdx) {
          if (pageEls.length <= 1) return;
          activePage = Math.max(0, Math.min(pageEls.length - 1, pIdx));
          savedBay = activePage;
          savedBaySel = curState.selected;
          savedBaySort = ctx.sort;
          syncBay();
        }

        function buildLayout() {
          const W = el.clientWidth || window.innerWidth;
          const H = el.clientHeight || 560;
          const S = AX.scale || 1;
          // 1280×800 and 1600×1000+: all 92 in view on 3 rods; narrower/shorter (e.g. 1024×720): 2 bays of 2 rods
          const paged = W < 1200 || H < 480;
          const compact = !paged && (W < 1420 || H < 590);
          const layoutKey = `${paged ? 'P' : compact ? 'C' : 'F'}:${Math.round(W / 20)}:${Math.round(H / 16)}:${Math.round(S * 100)}`;
          if (layoutKey === lastKey) return;
          lastKey = layoutKey;

          room.innerHTML = '';
          room.classList.toggle('is-compact', compact);
          room.classList.toggle('is-paged', paged);
          hanks = {};
          itemPage = {};
          pageEls = [];
          bayBtns = [];

          // Partition items cleanly with zero sliced edges:
          // Full / Compact (1280×800, 1600×1000+): 1 page of 3 rods [31, 31, 30] = all 92 in view
          // Paged (1024×720): 2 bays of 2 rods [23, 23] and [23, 23] = 46 per bay
          const rodSlices = paged
            ? [items.slice(0, 23), items.slice(23, 46), items.slice(46, 69), items.slice(69)]
            : [items.slice(0, 31), items.slice(31, 62), items.slice(62)];
          const pages = paged
            ? [[rodSlices[0], rodSlices[1]], [rodSlices[2], rodSlices[3]]]
            : [[rodSlices[0], rodSlices[1], rodSlices[2]]];

          const padL = Math.round((paged ? 20 : (compact ? 20 : 42)) * S);
          const padR = Math.round((paged ? 20 : (compact ? 20 : 42)) * S);
          const selvedgeW = Math.round(10 * S);
          const edgeRail = paged ? Math.round(62 * S) : 0;
          const usableW = Math.max(540, W - padL - padR - selvedgeW - edgeRail);
          const barH = paged ? Math.round(34 * S) : 0;
          const rodsPerPage = pages[0].length;
          const rodBlockH = Math.max(166, Math.floor((H - barH - 4) / rodsPerPage));
          const ticksH = Math.round((compact ? 15 : 16) * S);
          const trackBase = Math.round((compact ? 2 : 3) * S);
          const trackStep = Math.round((compact || paged ? 28 : 30) * S);
          const titleBandH = trackBase + trackStep * 3;
          const hankZoneH = Math.max(Math.round(74 * S), rodBlockH - ticksH - titleBandH - Math.round(2 * S));
          const rodPx = Math.round((compact ? 9 : 10) * S);

          const colsMax = Math.max(...rodSlices.map(s => s.length));
          const pitch = usableW / colsMax;
          const canvasCssW = Math.min(Math.round(78 * S), Math.max(Math.round(48 * S), Math.round(pitch * 1.34)));
          const titleW = Math.max(Math.round(98 * S), Math.floor(pitch * 3 - Math.round(7 * S)));
          const edgeTitleW = Math.max(Math.round(90 * S), Math.floor(pitch * 2.5));

          room.style.setProperty('--sv-pad-l', padL + 'px');
          room.style.setProperty('--sv-pad-r', padR + 'px');
          room.style.setProperty('--sv-hank-h', hankZoneH + 'px');
          room.style.setProperty('--sv-rod-y', rodPx + 'px');
          room.style.setProperty('--sv-title-w', titleW + 'px');
          room.style.setProperty('--sv-edge-title-w', edgeTitleW + 'px');

          const rodRows = [];
          let globalIdx = 0;
          pages.forEach((rods, pIdx) => {
            const pageEl = document.createElement('div');
            pageEl.className = 'sv-bay' + (paged ? ' is-paged bay-' + pIdx : '');
            pageEl.dataset.bay = String(pIdx);

            const rodsWrap = document.createElement('div');
            rodsWrap.className = 'sv-bay-rods';

            rods.forEach(slice => {
              const rodBlock = document.createElement('div');
              rodBlock.className = 'sv-rod-block';
              rodBlock.style.height = rodBlockH + 'px';

              const ticksRow = document.createElement('div');
              ticksRow.className = 'sv-rod-ticks';

              const stage = document.createElement('div');
              stage.className = 'sv-rod-stage';

              const iron = document.createElement('div');
              iron.className = 'sv-iron-rod';
              stage.append(iron);

              const row = document.createElement('div');
              row.className = 'sv-rod-row';
              row.style.gridTemplateColumns = `repeat(${slice.length}, minmax(0, 1fr))`;

              const hasMine = slice.some(w => w.mine);
              const firstWorkAfterMine = hasMine ? slice.findIndex(w => !w.mine) : -1;
              let lastTick = null;
              let lastTickCol = -99;
              const rowTracks = [[], [], []];

              slice.forEach((w, colIdx) => {
                const idx = globalIdx++;
                itemPage[w.id] = pIdx;
                const track = colIdx % 3;

                // Clean, collision-free rod tick above the iron bar
                const tk = tickLabel(w);
                const minColGap = ctx.sort === 'author' ? 1 : 2;
                const forceTick = colIdx === 0 || colIdx === firstWorkAfterMine;
                if (tk && (forceTick || (tk !== lastTick && colIdx - lastTickCol >= minColGap))) {
                  if (forceTick || colIdx - lastTickCol >= minColGap) {
                    lastTick = tk;
                    lastTickCol = colIdx;
                    const tick = document.createElement('span');
                    tick.className = 'sv-rod-tick' + (w.mine ? ' mine' : '');
                    tick.style.left = ((colIdx / slice.length) * 100).toFixed(3) + '%';
                    tick.textContent = tk;
                    ticksRow.append(tick);
                  }
                }

                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'sv-hank'
                  + (w.mine ? ' mine' : '')
                  + (track === 0 ? ' row-a' : track === 1 ? ' row-b' : ' row-c')
                  + (colIdx === 0 ? ' edge-l' : '')
                  + (colIdx === slice.length - 1 ? ' edge-r' : '')
                  + (colIdx === firstWorkAfterMine ? ' works-start' : '');
                btn.dataset.id = w.id;
                btn.title = w.title + (w.author && !w.mine ? ' — ' + w.author : w.mine ? ' — Her manuscript' : '');

                const skeinBox = document.createElement('span');
                skeinBox.className = 'sv-skein-box';

                const canvas = document.createElement('canvas');
                canvas.className = 'sv-hank-canvas';
                canvas.style.width = canvasCssW + 'px';
                canvas.style.height = hankZoneH + 'px';
                canvas.setAttribute('aria-hidden', 'true');
                const botFrac = paintHankCanvas(canvas, w, idx, canvasCssW, hankZoneH, rodPx, refTime, isNight);
                skeinBox.append(canvas);
                btn.append(skeinBox);

                // Delicate plumb thread from this hank's hem down to its regular title track
                const trackTop = hankZoneH + trackBase + track * trackStep;
                const hemY = Math.round(botFrac * hankZoneH) - 1;
                const plumbH = Math.max(3, trackTop - hemY - 2);
                const plumb = document.createElement('i');
                plumb.className = 'sv-plumb';
                plumb.style.top = hemY + 'px';
                plumb.style.height = plumbH + 'px';
                plumb.setAttribute('aria-hidden', 'true');
                btn.append(plumb);

                const lbl = document.createElement('span');
                lbl.className = 'sv-hank-title';
                lbl.style.top = trackTop + 'px';
                lbl.textContent = w.short || w.title;
                btn.append(lbl);

                btn.onclick = () => ctx.select(w.id);
                btn.ondblclick = () => ctx.open(w.id);

                row.append(btn);
                hanks[w.id] = btn;
                rowTracks[track].push({ btn, lbl, plumb, hemY });
              });

              stage.append(row);
              rodBlock.append(ticksRow, stage);
              rodsWrap.append(rodBlock);
              rodRows.push({ row, rowTracks });
            });

            if (paged && pIdx > 0) {
              const prevCount = pages.slice(0, pIdx).reduce((t, r) => t + r.flat().length, 0);
              const prevBtn = document.createElement('button');
              prevBtn.type = 'button';
              prevBtn.className = 'sv-edge-turn sv-edge-prev';
              prevBtn.setAttribute('aria-label', `Previous rods: ${prevCount} earlier works`);
              prevBtn.innerHTML = `<span class="sv-edge-arr">‹</span><span class="sv-edge-txt">${prevCount} earlier</span>`;
              prevBtn.onclick = () => setBay(pIdx - 1);
              pageEl.append(prevBtn);
            }

            pageEl.append(rodsWrap);

            if (paged && pIdx < pages.length - 1) {
              const nextCount = pages.slice(pIdx + 1).reduce((t, r) => t + r.flat().length, 0);
              const nextBtn = document.createElement('button');
              nextBtn.type = 'button';
              nextBtn.className = 'sv-edge-turn sv-edge-next';
              nextBtn.setAttribute('aria-label', `Next rods: ${nextCount} more works`);
              nextBtn.innerHTML = `<span class="sv-edge-arr">›</span><span class="sv-edge-txt">${nextCount} more</span>`;
              nextBtn.onclick = () => setBay(pIdx + 1);
              pageEl.append(nextBtn);
            }

            room.append(pageEl);
            pageEls.push(pageEl);
          });

          if (paged) {
            const nav = document.createElement('div');
            nav.className = 'sv-bay-bar';
            nav.setAttribute('role', 'tablist');
            nav.setAttribute('aria-label', 'Library rods');
            const numerals = ['I', 'II', 'III', 'IV'];
            pages.forEach((rods, pIdx) => {
              const flat = rods.flat();
              const b = document.createElement('button');
              b.type = 'button';
              b.className = 'sv-bay-btn';
              b.setAttribute('role', 'tab');
              b.innerHTML = `<span class="sv-bay-num">${numerals[pIdx] || pIdx + 1}</span><span class="sv-bay-rng">${AX.esc(bayRange(flat))}</span><i class="sv-bay-dot" aria-hidden="true"></i>`;
              b.onclick = () => setBay(pIdx);
              nav.append(b);
              bayBtns.push({ btn: b, ids: flat.map(w => w.id) });
            });
            room.append(nav);
          }

          // Preserve browsed bay across D (light toggle); otherwise show selected work's bay
          if (paged && savedBay != null && savedBaySort === ctx.sort && savedBaySel === curState.selected && savedBay < pageEls.length) {
            activePage = savedBay;
          } else if (itemPage[curState.selected] != null) {
            activePage = itemPage[curState.selected];
          } else {
            activePage = 0;
          }
          applyState(curState, false);

          // Settle label positions after paint/fonts: ensure zero overlaps vertically or horizontally
          const settleLabels = () => {
            if (!room.isConnected) return;
            const gapX = Math.round(4 * S);
            const gapY = Math.round(2 * S);
            rodRows.forEach(({ row, rowTracks }) => {
              const bay = row.closest('.sv-bay');
              if (bay && bay.hidden) return;
              const rr = row.getBoundingClientRect();
              if (!rr.width) return;
              // 1. Keep every label inside the rod's horizontal bounds
              rowTracks.forEach(itemsInTrack => {
                itemsInTrack.forEach(({ lbl }) => {
                  lbl.style.removeProperty('--sv-dx');
                  const r = lbl.getBoundingClientRect();
                  let dx = 0;
                  if (r.left < rr.left - 4) dx = (rr.left - 4) - r.left;
                  else if (r.right > rr.right + 4) dx = (rr.right + 4) - r.right;
                  if (dx) lbl.style.setProperty('--sv-dx', Math.round(dx) + 'px');
                });
                // Resolve any horizontal collision between adjacent labels on the same track
                for (let i = 1; i < itemsInTrack.length; i++) {
                  const prev = itemsInTrack[i - 1].lbl;
                  const cur = itemsInTrack[i].lbl;
                  const pr = prev.getBoundingClientRect();
                  const cr = cur.getBoundingClientRect();
                  const ov = pr.right + gapX - cr.left;
                  if (ov > 0) {
                    const curDx = parseFloat(cur.style.getPropertyValue('--sv-dx')) || 0;
                    cur.style.setProperty('--sv-dx', Math.round(curDx + ov) + 'px');
                  }
                }
                // Right-to-left clamp so nudged labels stay inside the rod's right bound without colliding leftward
                for (let i = itemsInTrack.length - 1; i >= 0; i--) {
                  const cur = itemsInTrack[i].lbl;
                  const cr = cur.getBoundingClientRect();
                  const limitR = i === itemsInTrack.length - 1
                    ? rr.right + 4
                    : itemsInTrack[i + 1].lbl.getBoundingClientRect().left - gapX;
                  const ovR = cr.right - limitR;
                  if (ovR > 0) {
                    const curDx = parseFloat(cur.style.getPropertyValue('--sv-dx')) || 0;
                    cur.style.setProperty('--sv-dx', Math.round(curDx - ovR) + 'px');
                  }
                }
              });
              // 2. Pack vertical tracks cleanly using actual rendered line heights so Track C never clips rod bottom
              const maxH = rowTracks.map(tr => tr.reduce((m, x) => Math.max(m, x.lbl.offsetHeight || 0), 0));
              const minStep = Math.round((compact || paged ? 16 : 19) * S);
              let t0 = hankZoneH + trackBase;
              let t1 = t0 + Math.max(minStep, maxH[0] + gapY);
              let t2 = t1 + Math.max(minStep, maxH[1] + gapY);
              const stageH = row.clientHeight || (rodBlockH - ticksH);
              const overflowY = (t2 + maxH[2]) - (stageH - Math.round(2 * S));
              if (overflowY > 0) {
                // First tighten any extra gap between 1-line tracks, then gently lift t0 if still needed
                const slack1 = Math.max(0, (t1 - t0) - (maxH[0] + gapY));
                const cut1 = Math.min(overflowY, slack1);
                t1 -= cut1; t2 -= cut1;
                let rem = overflowY - cut1;
                const slack2 = Math.max(0, (t2 - t1) - (maxH[1] + gapY));
                const cut2 = Math.min(rem, slack2);
                t2 -= cut2;
                rem -= cut2;
                if (rem > 0) {
                  const lift = Math.min(rem, Math.round(18 * S));
                  t0 -= lift; t1 -= lift; t2 -= lift;
                }
              }
              const tops = [t0, t1, t2];
              rowTracks.forEach((tr, ti) => {
                const top = tops[ti];
                tr.forEach(({ lbl, plumb, hemY }) => {
                  lbl.style.top = top + 'px';
                  plumb.style.height = Math.max(3, top - hemY - 2) + 'px';
                });
              });
            });
          };
          requestAnimationFrame(settleLabels);
          if (document.fonts && document.fonts.status !== 'loaded') {
            document.fonts.ready.then(() => requestAnimationFrame(settleLabels));
          }
          room._settleLabels = settleLabels;
        }

        function syncBay() {
          pageEls.forEach((pe, i) => { pe.hidden = pageEls.length > 1 && i !== activePage; });
          bayBtns.forEach(({ btn }, i) => {
            btn.classList.toggle('on', i === activePage);
            btn.setAttribute('aria-selected', String(i === activePage));
          });
          if (room._settleLabels) requestAnimationFrame(room._settleLabels);
        }

        function applyState(c, fromUpdate) {
          const selChanged = c.selected !== prevSelected;
          prevSelected = c.selected;
          curState = c;
          for (const id in hanks) {
            const b = hanks[id];
            b.classList.toggle('on', id === c.selected);
            b.classList.toggle('dim', !!(c.matches && !c.matches.has(id) && id !== c.selected));
          }
          if (pageEls.length > 1) {
            if (selChanged && itemPage[c.selected] != null) {
              activePage = itemPage[c.selected];
              savedBay = activePage;
              savedBaySel = c.selected;
              savedBaySort = ctx.sort;
            } else if (fromUpdate && c.matches && c.matches.size > 0) {
              const curHas = bayBtns[activePage] && bayBtns[activePage].ids.some(id => c.matches.has(id));
              if (!curHas) {
                const hitBay = bayBtns.findIndex(({ ids }) => ids.some(id => c.matches.has(id)));
                if (hitBay >= 0) {
                  activePage = hitBay;
                  savedBay = activePage;
                  savedBaySel = c.selected;
                  savedBaySort = ctx.sort;
                }
              }
            }
            bayBtns.forEach(({ btn, ids }) => {
              const hasHit = !!(c.matches && c.matches.size > 0 && ids.some(id => c.matches.has(id)));
              btn.classList.toggle('has-hit', hasHit);
            });
          }
          syncBay();
        }

        // PageDown / PageUp turns paged bays when focused on the shelf
        el.addEventListener('keydown', e => {
          if (pageEls.length <= 1) return;
          if (e.key === 'PageDown') { e.preventDefault(); setBay(activePage + 1); }
          else if (e.key === 'PageUp') { e.preventDefault(); setBay(activePage - 1); }
        });

        el._update = c => applyState(c, true);
        buildLayout();

        let resizeTimer = null;
        if (typeof ResizeObserver !== 'undefined') {
          const ro = new ResizeObserver(() => {
            if (!el.isConnected) { ro.disconnect(); return; }
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(buildLayout, 90);
          });
          ro.observe(el);
        }
      },

      // ── Ornament: silent thin right-edge selvedge strip + left chapter warp strip on reading pages
      ornament(el, ctx) {
        if (ctx.surface === 'graph') return;
        const selvedge = document.createElement('div');
        selvedge.className = 'sv-orn-selvedge';
        el.append(selvedge);

        if (ctx.surface === 'reader' || ctx.surface === 'studio') {
          const warp = document.createElement('div');
          warp.className = 'sv-orn-warp ' + (ctx.surface === 'studio' ? 'warp-studio' : 'warp-reader');
          el.append(warp);
        }
      },

      // ── Furniture: weft picks opposite each note + sliding marigold shuttle tracking scroll progress
      furniture(el, ctx) {
        const P = ctx.page;
        if (!P || !P.body) return;
        const rail = document.createElement('div');
        rail.className = 'sv-loom-rail';
        const bodyH = Math.max(1, P.body.offsetHeight);

        // Her picks stand on the right selvedge, agents' on the left warp: her words right, agents left.
        const railHer = document.createElement('div');
        railHer.className = 'sv-loom-rail sv-rail-her';
        const addPick = (y, cls) => {
          const pct = Math.max(2, Math.min(96, (y / bodyH) * 100));
          const pick = document.createElement('i');
          pick.className = 'sv-weft-pick ' + cls;
          pick.style.top = pct.toFixed(2) + '%';
          (cls === 'pick-her' ? railHer : rail).append(pick);
        };

        // Weft picks for her notes (right margin or inline)
        if (P.items && P.items.right && P.items.right.length) {
          P.items.right.forEach(it => {
            if (it._y != null) addPick(it._y, 'pick-her');
          });
        } else if (P.col) {
          const z = parseFloat(getComputedStyle(P.body).zoom) || 1;
          const bodyTop = P.body.getBoundingClientRect().top / z;
          P.col.querySelectorAll('.inline-notes').forEach(n => {
            addPick(n.getBoundingClientRect().top / z - bodyTop, 'pick-her');
          });
        }

        // Weft picks for agent glosses (left margin)
        if (P.items && P.items.left) {
          P.items.left.forEach(it => {
            if (it._y != null) addPick(it._y, 'pick-' + (it.agent || 'claude'));
          });
        }

        // Sliding marigold shuttle wrap tracking reading progress
        const shuttle = svgEl('svg', {
          class: 'sv-shuttle',
          viewBox: '0 0 60 22',
          preserveAspectRatio: 'none',
          'aria-hidden': 'true',
        });
        shuttle.append(
          svgEl('rect', { x: '0', y: '1', width: '60', height: '2', fill: '#1C2030' }),
          svgEl('rect', { x: '0', y: '3', width: '60', height: '3', fill: '#984114' }),
          svgEl('rect', { x: '0', y: '6', width: '60', height: '5', fill: '#E88800' }),
          svgEl('rect', { x: '0', y: '11', width: '60', height: '4', fill: '#FFDF5A' }),
          svgEl('rect', { x: '0', y: '15', width: '60', height: '3', fill: '#984114' }),
          svgEl('rect', { x: '0', y: '18', width: '60', height: '2', fill: '#1C2030' })
        );
        rail.append(shuttle);
        el.append(rail, railHer);

        const placeShuttle = p => {
          const clamped = Math.max(0, Math.min(1, p || 0));
          const travel = Math.max(40, (rail.clientHeight || (window.innerHeight - 52)) - 42);
          shuttle.style.transform = `translateY(${Math.round(clamped * travel)}px)`;
        };
        placeShuttle(P.progress || 0);
        P.onProgress = p => placeShuttle(p);
      },
    },

    // Presentation-only pass over drawn surfaces
    decorate(main, ctx) {
      const isNight = ctx.light === 'night';

      // 1. Replace flat confidence bars with multi-filament SVG catenary curves (number stays intact)
      main.querySelectorAll('.conf').forEach(conf => {
        const bar = conf.querySelector('.bar');
        if (!bar || bar.dataset.svCat) return;
        bar.dataset.svCat = '1';
        let c = parseFloat(conf.style.getPropertyValue('--c'));
        if (!Number.isFinite(c)) {
          const m = (conf.textContent || '').match(/(\d+(?:\.\d+)?)/);
          c = m ? parseFloat(m[1]) : 0.5;
        }
        const agentHost = conf.closest('[data-agent]');
        const agent = (agentHost && agentHost.dataset.agent) || 'claude';
        const wide = ctx.surface === 'agent-memory';
        if (wide) bar.classList.add('sv-cat-wide');
        bar.innerHTML = '';
        bar.append(buildCatenarySVG(c, agent, wide, isNight));
      });

      // 2. Her memory: continuous raspberry/marigold silk fringe along the top seam
      if (ctx.surface === 'human-memory') {
        const split = main.querySelector('.mem-split');
        if (split && !split.querySelector('.sv-fringe-bar')) {
          const fringe = document.createElement('div');
          fringe.className = 'sv-fringe-bar';
          fringe.setAttribute('aria-hidden', 'true');
          split.prepend(fringe);
        }
      }

      // 3. Discoveries: greyscale-safe knot status glyphs on list rows & title
      if (ctx.surface === 'discovery') {
        main.querySelectorAll('.disc-list .dl').forEach(dl => {
          if (dl.querySelector('.sv-knot-ico')) return;
          const st = (dl.className.match(/st-(\w+)/) || [])[1] || 'new';
          dl.prepend(buildKnotGlyph(st, false));
        });
        const art = main.querySelector('.disc');
        const title = main.querySelector('.disc-title');
        if (art && title && !title.querySelector('.sv-knot-hero')) {
          const st = (art.className.match(/st-(\w+)/) || [])[1] || 'new';
          title.prepend(buildKnotGlyph(st, true));
        }
      }
    },
  });
})();

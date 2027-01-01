// Mordant's left bar face: a hand-inked copperplate vine along the right seam with a blossom
// that glides softly to the active place, fixed-position veined leaves, and rootlets clear of Settings.
const NS = 'http://www.w3.org/2000/svg';

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, String(v));
  n.append(...kids);
  return n;
};

const n1 = (v) => v.toFixed(1);

function palette(night) {
  return night
    ? {
        stem: '#9E7D5E',
        stemDark: '#C9A27B',
        petalA: '#D97343',
        petalB: '#E9A36B',
        petalLine: '#2B1B12',
        center: '#F2C97D',
        rowA: '#E9A36B',
        rowB: '#C25D34',
        leaves: ['#5D8F63', '#CFA049', '#5A84B8', '#B86A54'],
        vein: '#D8C8AC',
        divider: '#9A8A74',
        bud: '#E9A36B',
      }
    : {
        stem: '#5E4B38',
        stemDark: '#3B2416',
        petalA: '#A93E19',
        petalB: '#C2491F',
        petalLine: '#3B2416',
        center: '#E0A92E',
        rowA: '#B83D18',
        rowB: '#D48C34',
        leaves: ['#4F8052', '#E0A92E', '#4F8052', '#2D5FA8'],
        vein: '#3B2416',
        divider: '#6E5E4C',
        bud: '#A93E19',
      };
}

function vineX(w, u, y) {
  const xStem = w - Math.round(10 * u);
  return xStem + Math.sin(y * 0.011 + 0.7) * 1.8 * u + Math.sin(y * 0.027) * 0.6 * u;
}

function drawLeaf(x, y, angDeg, sc, dye, alpha, pal) {
  const g = el('g', { transform: `translate(${n1(x)} ${n1(y)}) rotate(${angDeg}) scale(${sc})` });
  const outline = 'M 0 0 C -7 -5 -19 -6 -29 -1 C -19 5 -8 6 0 0 Z';
  g.append(
    el('path', { d: outline, fill: dye, opacity: alpha }),
    el('path', { d: outline, fill: 'none', stroke: pal.vein, 'stroke-width': '0.9', 'stroke-linejoin': 'round', opacity: '0.82' }),
    el('path', { d: 'M 0 0 Q -13 -1 -26 -1', fill: 'none', stroke: pal.vein, 'stroke-width': '0.7', opacity: '0.8' }),
    el('path', { d: 'M -7 -0.4 L -12 -3.4 M -13 -0.5 L -19 -3.4 M -10 0.2 L -16 3.1 M -17 -0.2 L -22 2.4', fill: 'none', stroke: pal.vein, 'stroke-width': '0.45', opacity: '0.62' }),
  );
  return g;
}

function buildBlossom(pal, u) {
  const g = el('g', { class: 'm-bar-bloom-shape', transform: `scale(${n1(Math.min(1.15, Math.max(0.85, u)))})` });
  g.append(
    el('circle', { cx: 0, cy: 0, r: 19, fill: 'url(#m-bar-bloom-wash)' }),
    el('path', { d: 'M 11 9 Q 5 3 0 0', fill: 'none', stroke: pal.stem, 'stroke-width': '1.05', 'stroke-linecap': 'round' }),
  );
  for (let i = 0; i < 5; i++) {
    const a = i * 72 - 18;
    g.append(
      el('path', {
        d: 'M 0 0 C -3.4 -2.8 -4.5 -8.8 0 -11.4 C 4.5 -8.8 3.4 -2.8 0 0 Z',
        transform: `rotate(${a})`,
        fill: i % 2 ? pal.petalB : pal.petalA,
        opacity: '0.78',
      }),
      el('path', {
        d: 'M 0 0 C -3.2 -2.8 -4.3 -8.6 0 -11.2 C 4.3 -8.6 3.2 -2.8 0 0 Z',
        transform: `rotate(${a})`,
        fill: 'none',
        stroke: pal.petalLine,
        'stroke-width': '0.75',
      }),
    );
  }
  g.append(el('circle', { cx: 0, cy: 0, r: 2.3, fill: pal.center, stroke: pal.petalLine, 'stroke-width': '0.65' }));
  // Tiny companion leaf under the blossom
  g.append(drawLeaf(10, 14, -26, 0.62, pal.leaves[0], 0.45, pal));
  return g;
}

function positionActive(svg, ctx) {
  const { w, u, active, reducedMotion } = ctx;
  const washG = svg.querySelector('.m-bar-wash');
  const bloomG = svg.querySelector('.m-bar-bloom');
  const budG = svg.querySelector('.m-bar-bud');
  if (!washG || !bloomG || !budG) return;
  if (!active) {
    washG.style.opacity = '0';
    bloomG.style.opacity = '0';
    budG.style.opacity = '0';
    return;
  }
  const y = active.mid;
  let bx = vineX(w, u, y) - Math.round(12 * u);
  let showBloom = true;
  if (active.resumeLeft != null) {
    const clearBx = active.resumeLeft - Math.round(18 * u);
    if (clearBx > active.textRight + Math.round(16 * u)) {
      bx = Math.min(bx, clearBx);
    } else {
      showBloom = false;
    }
  }
  for (const node of [washG, bloomG, budG]) {
    node.classList.toggle('m-bar-glide', !reducedMotion);
  }
  washG.style.opacity = '1';
  budG.style.opacity = '1';
  bloomG.style.opacity = showBloom ? '1' : '0';
  washG.style.transform = `translate3d(0, ${y}px, 0)`;
  bloomG.style.transform = `translate3d(${n1(bx)}px, ${y}px, 0)`;
  budG.style.transform = `translate3d(0, ${y}px, 0)`;
}

export function bar(host, ctx) {
  const { w, h, u, night, places, tools, sameTheme } = ctx;
  const staticKey = `${w}|${h}|${u.toFixed(2)}|${night ? 1 : 0}|${places.bottom}|${tools.top}`;
  const existing = sameTheme ? host.querySelector('svg.m-bar-svg') : null;
  if (existing && existing.dataset.key === staticKey) {
    positionActive(existing, ctx);
    return;
  }

  const pal = palette(night);
  const yTop = Math.max(48, places.top - 2);
  // Rootlets must stay strictly above #tools ("Settings") with breathing room
  const yRootBase = Math.max(places.bottom + 40, tools.top - Math.round(18 * u));
  const yRootLimit = tools.top - Math.round(4 * u);
  const sway = (y) => vineX(w, u, y);

  const svg = el('svg', {
    class: 'm-bar-svg',
    width: w,
    height: h,
    viewBox: `0 0 ${w} ${h}`,
    'aria-hidden': 'true',
  });
  svg.dataset.key = staticKey;

  svg.append(el('defs', {},
    el('radialGradient', { id: 'm-bar-bloom-wash', cx: '50%', cy: '50%', r: '50%' },
      el('stop', { offset: '0%', 'stop-color': pal.rowA, 'stop-opacity': night ? '0.24' : '0.16' }),
      el('stop', { offset: '65%', 'stop-color': pal.rowB, 'stop-opacity': night ? '0.09' : '0.06' }),
      el('stop', { offset: '100%', 'stop-color': pal.rowB, 'stop-opacity': '0' }),
    ),
    el('linearGradient', { id: 'm-bar-row-wash', x1: '0%', y1: '0%', x2: '100%', y2: '0%' },
      el('stop', { offset: '0%', 'stop-color': pal.rowA, 'stop-opacity': night ? '0.16' : '0.12' }),
      el('stop', { offset: '55%', 'stop-color': pal.rowB, 'stop-opacity': night ? '0.08' : '0.05' }),
      el('stop', { offset: '100%', 'stop-color': pal.rowA, 'stop-opacity': night ? '0.14' : '0.10' }),
    ),
  ));

  // 1. Active row watercolour wash (glides smoothly on place change)
  const washG = el('g', { class: 'm-bar-wash' },
    el('path', {
      d: `M 0 -16 Q ${n1(w * 0.35)} -18 ${n1(w * 0.72)} -15 T ${w} -16 L ${w} 16 Q ${n1(w * 0.6)} 18 ${n1(w * 0.28)} 15 T 0 16 Z`,
      fill: 'url(#m-bar-row-wash)',
    }),
  );
  svg.append(washG);

  // 2. Main copperplate ink vine starting in a curled tendril below the header
  let stemD = `M ${n1(sway(yTop) - 6 * u)} ${n1(yTop + 4)} C ${n1(sway(yTop) - 9 * u)} ${n1(yTop - 2)} ${n1(sway(yTop) - 2 * u)} ${n1(yTop - 4)} ${n1(sway(yTop))} ${n1(yTop + 2)}`;
  for (let y = yTop + 16; y <= yRootBase; y += 22) {
    stemD += ` Q ${n1(sway(y - 11))} ${y - 11} ${n1(sway(y))} ${y}`;
  }
  svg.append(el('path', {
    d: stemD,
    fill: 'none',
    stroke: pal.stem,
    'stroke-width': n1(1.2 * Math.min(1.2, u)),
    'stroke-linecap': 'round',
    opacity: night ? '0.62' : '0.68',
  }));

  let lowerD = `M ${n1(sway(places.bottom))} ${places.bottom}`;
  for (let y = places.bottom + 24; y <= yRootBase; y += 24) {
    lowerD += ` Q ${n1(sway(y - 12) + 0.8)} ${y - 12} ${n1(sway(y) + 0.8)} ${y}`;
  }
  svg.append(el('path', {
    d: lowerD,
    fill: 'none',
    stroke: pal.stemDark,
    'stroke-width': '0.6',
    opacity: night ? '0.32' : '0.35',
  }));

  // 3. Fixed-position botanical leaves tucked gracefully along the right vine channel (clear of page numbers & marked rows)
  const spanTop = places.bottom + Math.round(40 * u);
  const spanBot = yRootBase - Math.round(34 * u);
  if (spanBot - spanTop > 80) {
    const specs = [
      [0.14, 60, 0.58, pal.leaves[0], night ? 0.36 : 0.42],
      [0.42, -58, 0.56, pal.leaves[1], night ? 0.30 : 0.36],
      [0.70, 62, 0.60, pal.leaves[2], night ? 0.36 : 0.42],
      [0.92, -60, 0.54, pal.leaves[3], night ? 0.30 : 0.34],
    ];
    for (const [frac, ang, sc, dye, op] of specs) {
      const ly = Math.round(spanTop + (spanBot - spanTop) * frac);
      if (w >= 235) svg.append(drawLeaf(sway(ly), ly, ang, sc * Math.min(1.05, u), dye, op, pal));
    }
  }

  // 4. Delicate rootlets strictly inside the right vine channel and above #tools (never touching Settings or page numbers)
  const rx = sway(yRootBase);
  const dy = Math.max(6, yRootLimit - yRootBase);
  svg.append(
    el('path', { d: `M ${n1(rx)} ${yRootBase} C ${n1(rx - 2 * u)} ${n1(yRootBase + dy * 0.55)} ${n1(rx - 8 * u)} ${n1(yRootBase + dy * 0.82)} ${n1(rx - 14 * u)} ${yRootLimit}`, fill: 'none', stroke: pal.stem, 'stroke-width': '0.9', opacity: '0.55', 'stroke-linecap': 'round' }),
    el('path', { d: `M ${n1(rx)} ${yRootBase} C ${n1(rx + 2 * u)} ${n1(yRootBase + dy * 0.45)} ${n1(rx + 4 * u)} ${n1(yRootBase + dy * 0.78)} ${n1(rx + 3 * u)} ${yRootLimit}`, fill: 'none', stroke: pal.stem, 'stroke-width': '0.75', opacity: '0.48', 'stroke-linecap': 'round' }),
    el('path', { d: `M ${n1(rx - 4 * u)} ${n1(yRootBase + dy * 0.55)} C ${n1(rx - 6 * u)} ${n1(yRootBase + dy * 0.8)} ${n1(rx - 8 * u)} ${n1(yRootLimit - 1)} ${n1(rx - 10 * u)} ${yRootLimit}`, fill: 'none', stroke: pal.stem, 'stroke-width': '0.55', opacity: '0.4', 'stroke-linecap': 'round' }),
  );

  // 5. Organic hand-inked section dividers with tiny bud node
  const drawDivider = (y) => {
    const xEnd = Math.round(sway(y) - 6 * u);
    svg.append(
      el('path', {
        d: `M ${Math.round(18 * u)} ${y} Q ${n1(w * 0.34)} ${n1(y - 1.1)} ${n1(w * 0.58)} ${n1(y + 0.5)} T ${xEnd} ${n1(y - 0.4)}`,
        fill: 'none', stroke: pal.divider, 'stroke-width': '0.8', opacity: night ? '0.38' : '0.44',
      }),
      el('circle', { cx: xEnd, cy: n1(y - 0.4), r: 1.5, fill: pal.bud, opacity: '0.65' }),
    );
  };
  drawDivider(places.bottom);
  drawDivider(tools.top);

  // 6. Active place blossom & left bud (both glide smoothly along the stem!)
  const bloomG = el('g', { class: 'm-bar-bloom' }, buildBlossom(pal, u));
  const budG = el('g', { class: 'm-bar-bud' },
    el('path', {
      d: 'M 7 0 C 10 -2.8 13.5 -2 15.5 0 C 13.5 2 10 2.8 7 0 Z',
      fill: pal.bud,
      opacity: '0.88',
    }),
  );
  svg.append(bloomG, budG);

  // Set initial position without transition on fresh mount
  positionActive(svg, { ...ctx, reducedMotion: true });
  host.replaceChildren(svg);
  if (!ctx.reducedMotion) {
    requestAnimationFrame(() => {
      for (const node of svg.querySelectorAll('.m-bar-wash, .m-bar-bloom, .m-bar-bud')) {
        node.classList.add('m-bar-glide');
      }
    });
  }
}

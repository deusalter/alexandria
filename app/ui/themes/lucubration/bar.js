// Lucubration's left bar face: mezzotint / limewash study ledger with gilt brass framing,
// north-light / lantern chiaroscuro, and gliding radiant lamplight rays & flame-wick focus
// kept strictly clear of the active word so text contrast stays well above 4.5:1.
const NS = 'http://www.w3.org/2000/svg';

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, String(v));
  n.append(...kids);
  return n;
};

const tok = (cs, name, fb) => cs.getPropertyValue(name).trim() || fb;

function buildActive(w, u, night, active, pal) {
  const g = el('g', { class: 'lu-bar-active' });
  if (!active) return g;
  const hh = Math.max(7, Math.round(active.height / 2 - 6));
  const lx0 = Math.max(active.textRight + Math.round(14 * u), Math.round(112 * u));
  const seamX = w - Math.round(7 * u);
  // Keep lamp ellipse left edge strictly >= active.textRight so text contrast is untouched (>= 10:1)
  const maxGlowR = Math.max(24, w - active.textRight - 2);
  const glowR = Math.min(maxGlowR, Math.round(156 * u));

  g.append(
    el('ellipse', { cx: w, cy: 0, rx: glowR, ry: Math.round(92 * u), fill: 'url(#lu-bar-lamp)' }),
    // Lucubration flame-drop wick seal in the left gutter
    el('path', {
      d: `M 9.5 ${-hh - 1} C 10.6 ${-hh * 0.25} 12.6 ${hh * 0.25} 12 ${hh * 0.72} C 11.4 ${hh + 1} 7.6 ${hh + 1} 7 ${hh * 0.72} C 6.4 ${hh * 0.25} 8.4 ${-hh * 0.25} 9.5 ${-hh - 1} Z`,
      fill: pal.accent,
      opacity: night ? '0.96' : '0.92',
    }),
    el('path', {
      d: `M 9.5 ${-hh * 0.3} C 10.2 ${hh * 0.15} 10.5 ${hh * 0.5} 9.5 ${hh * 0.7} C 8.5 ${hh * 0.5} 8.8 ${hh * 0.15} 9.5 ${-hh * 0.3} Z`,
      fill: pal.emberCore,
      opacity: night ? '0.88' : '0.55',
    }),
    // Glowing brass lamp focus bezel on the right ledger seam
    el('rect', { x: seamX - 1.2, y: -hh - 2, width: 2.4, height: (hh + 2) * 2, rx: 1, fill: pal.emberHi }),
  );

  if (active.resumeLeft == null && seamX > lx0 + 14) {
    // Radiant study-lamp rays fanning strictly inside the active row's own horizontal corridor [lx0, seamX]
    const span = seamX - lx0;
    const halfBand = Math.max(7, Math.round(active.height / 2 - 4));
    const rays = el('g', { opacity: night ? '0.68' : '0.54' });
    const angles = [-18, -10, -4, 4, 10, 18];
    for (const deg of angles) {
      const rad = (deg * Math.PI) / 180;
      const len = Math.min(span * (Math.abs(deg) > 14 ? 0.56 : Math.abs(deg) > 7 ? 0.78 : 0.94), 116 * u);
      const x2 = Math.max(lx0, seamX - Math.cos(rad) * len);
      const y2 = Math.max(-halfBand, Math.min(halfBand, Math.sin(rad) * len * 0.36));
      rays.append(el('line', {
        x1: seamX - 1, y1: 0, x2: x2.toFixed(1), y2: y2.toFixed(1),
        stroke: 'url(#lu-bar-ray)',
        'stroke-width': Math.abs(deg) < 8 ? '1.05' : '0.75',
        'stroke-linecap': 'round',
      }));
    }
    g.append(
      rays,
      // Tapered gilt reading rule from after the word into the glowing brass wick
      el('line', { x1: lx0, y1: 0, x2: seamX - 2, y2: 0, stroke: 'url(#lu-bar-ember)', 'stroke-width': '1.6', 'stroke-linecap': 'round' }),
      el('circle', { cx: lx0, cy: 0, r: 1.5, fill: pal.accent, opacity: '0.75' }),
      el('circle', { cx: seamX - 0.5, cy: 0, r: 2.5, fill: pal.emberCore }),
    );
  } else if (active.resumeLeft != null && active.resumeLeft - 8 > lx0 + 12) {
    const endX = active.resumeLeft - 8;
    g.append(
      el('line', { x1: lx0, y1: 0, x2: endX, y2: 0, stroke: 'url(#lu-bar-ember)', 'stroke-width': '1.4', 'stroke-linecap': 'round' }),
      el('circle', { cx: endX, cy: 0, r: 1.8, fill: pal.emberHi }),
    );
  }
  return g;
}

function positionActive(svg, ctx, pal) {
  const { w, u, night, active, reducedMotion } = ctx;
  const g = svg.querySelector('.lu-bar-active');
  if (!g) return;
  if (!active) { g.style.opacity = '0'; return; }
  const next = buildActive(w, u, night, active, pal);
  g.replaceChildren(...next.childNodes);
  g.classList.toggle('lu-bar-glide', !reducedMotion);
  g.style.opacity = '1';
  g.style.transform = `translate3d(0, ${active.mid}px, 0)`;
}

export function bar(host, ctx) {
  const { w, h, u, night, places, tools, sameTheme } = ctx;
  const cs = getComputedStyle(document.documentElement);
  const pal = {
    accent: tok(cs, '--accent', night ? '#E9A95B' : '#7C3D10'),
    emberHi: night ? '#F6CB84' : '#A65B1A',
    emberCore: night ? '#FFE8BE' : '#6A320C',
    brass: night ? '#C9A26B' : '#8A6B45',
  };
  const staticKey = `${w}|${h}|${u.toFixed(2)}|${night ? 1 : 0}|${places.bottom}|${tools.top}`;
  const existing = sameTheme ? host.querySelector('svg.lu-bar-svg') : null;
  if (existing && existing.dataset.key === staticKey) {
    positionActive(existing, ctx, pal);
    return;
  }

  const svg = el('svg', { class: 'lu-bar-svg', width: w, height: h, viewBox: `0 0 ${w} ${h}`, 'aria-hidden': 'true' });
  svg.dataset.key = staticKey;
  const seamX = w - Math.round(7 * u);
  const innerSeamX = w - Math.round(11 * u);

  svg.append(el('defs', {},
    el('radialGradient', { id: 'lu-bar-lamp', cx: '50%', cy: '50%', r: '50%' },
      el('stop', { offset: '0%', 'stop-color': pal.emberHi, 'stop-opacity': night ? '0.36' : '0.24' }),
      el('stop', { offset: '42%', 'stop-color': pal.accent, 'stop-opacity': night ? '0.14' : '0.09' }),
      el('stop', { offset: '100%', 'stop-color': pal.accent, 'stop-opacity': '0' }),
    ),
    el('linearGradient', { id: 'lu-bar-ember', gradientUnits: 'userSpaceOnUse', x1: Math.round(w * 0.32), y1: 0, x2: seamX, y2: 0 },
      el('stop', { offset: '0%', 'stop-color': pal.accent, 'stop-opacity': night ? '0.32' : '0.40' }),
      el('stop', { offset: '68%', 'stop-color': pal.emberHi, 'stop-opacity': '0.92' }),
      el('stop', { offset: '100%', 'stop-color': pal.emberCore, 'stop-opacity': '1' }),
    ),
    el('linearGradient', { id: 'lu-bar-ray', gradientUnits: 'userSpaceOnUse', x1: Math.round(w * 0.42), y1: 0, x2: seamX, y2: 0 },
      el('stop', { offset: '0%', 'stop-color': pal.accent, 'stop-opacity': '0' }),
      el('stop', { offset: '55%', 'stop-color': pal.emberHi, 'stop-opacity': night ? '0.48' : '0.36' }),
      el('stop', { offset: '100%', 'stop-color': pal.emberCore, 'stop-opacity': night ? '0.88' : '0.68' }),
    ),
    el('linearGradient', { id: 'lu-bar-rule', gradientUnits: 'userSpaceOnUse', x1: Math.round(16 * u), y1: 0, x2: innerSeamX - Math.round(4 * u), y2: 0 },
      el('stop', { offset: '0%', 'stop-color': pal.brass, 'stop-opacity': '0.06' }),
      el('stop', { offset: '22%', 'stop-color': pal.brass, 'stop-opacity': night ? '0.46' : '0.42' }),
      el('stop', { offset: '78%', 'stop-color': pal.brass, 'stop-opacity': night ? '0.46' : '0.42' }),
      el('stop', { offset: '100%', 'stop-color': pal.brass, 'stop-opacity': '0.06' }),
    ),
    el('linearGradient', { id: 'lu-bar-day-shaft', x1: '0%', y1: '0%', x2: '100%', y2: '65%' },
      el('stop', { offset: '0%', 'stop-color': '#FFFDF7', 'stop-opacity': '0.42' }),
      el('stop', { offset: '44%', 'stop-color': '#FFFDF6', 'stop-opacity': '0.12' }),
      el('stop', { offset: '52%', 'stop-color': '#847C6C', 'stop-opacity': '0.13' }),
      el('stop', { offset: '58%', 'stop-color': '#847C6C', 'stop-opacity': '0.03' }),
      el('stop', { offset: '100%', 'stop-color': '#B6AA92', 'stop-opacity': '0.14' }),
    ),
    el('radialGradient', { id: 'lu-bar-night-wash', cx: '100%', cy: '14%', r: '78%' },
      el('stop', { offset: '0%', 'stop-color': '#E2A466', 'stop-opacity': '0.16' }),
      el('stop', { offset: '42%', 'stop-color': '#8C5E3C', 'stop-opacity': '0.05' }),
      el('stop', { offset: '100%', 'stop-color': '#0C0F24', 'stop-opacity': '0' }),
    ),
    el('filter', { id: 'lu-bar-mezz' },
      el('feTurbulence', { type: 'fractalNoise', baseFrequency: '1.05', numOctaves: '2', seed: '11' }),
      el('feColorMatrix', {
        type: 'matrix',
        values: night
          ? '0 0 0 0 0.85  0 0 0 0 0.78  0 0 0 0 0.65  0 0 0 0.048 0'
          : '0 0 0 0 0.35  0 0 0 0 0.28  0 0 0 0 0.20  0 0 0 0.042 0',
      }),
    ),
  ));

  // 1. Atmospheric ground: indigo lantern-wash (night) or north-light window glazing shaft (day) + fine mezzotint burr
  svg.append(
    el('rect', { x: 0, y: 0, width: w, height: h, fill: night ? 'url(#lu-bar-night-wash)' : 'url(#lu-bar-day-shaft)' }),
    el('rect', { x: 0, y: 0, width: w, height: h, filter: 'url(#lu-bar-mezz)' }),
  );

  // 2. Gilt brass double ledger seam along the right edge (ending cleanly above #tools so nothing crowds Settings)
  const railTop = Math.round(14 * u);
  const railBot = Math.max(places.bottom + 12, tools.top - Math.round(8 * u));
  svg.append(
    el('line', { x1: seamX, y1: railTop, x2: seamX, y2: railBot, stroke: pal.brass, 'stroke-width': '1', opacity: night ? '0.46' : '0.42' }),
    el('line', { x1: innerSeamX, y1: railTop + 4, x2: innerSeamX, y2: railBot - 4, stroke: pal.brass, 'stroke-width': '0.65', opacity: night ? '0.24' : '0.24' }),
    // Fine brass ledger corner brackets at top-right and above tools
    el('path', {
      d: `M ${innerSeamX - 4} ${railTop} L ${seamX} ${railTop} L ${seamX} ${railTop + 8}`,
      fill: 'none', stroke: pal.brass, 'stroke-width': '1', opacity: night ? '0.58' : '0.52',
    }),
    el('path', {
      d: `M ${innerSeamX - 4} ${railBot} L ${seamX} ${railBot} L ${seamX} ${railBot - 8}`,
      fill: 'none', stroke: pal.brass, 'stroke-width': '1', opacity: night ? '0.52' : '0.48',
    }),
  );

  // 3. Gilt study-desk section dividers (centered lozenge on Places rule; quiet unadorned rule above Tools)
  const x0 = Math.round(16 * u), x1 = innerSeamX - Math.round(4 * u), xm = (x0 + x1) / 2;
  svg.append(
    el('line', { x1: x0, y1: places.bottom, x2: xm - 8, y2: places.bottom, stroke: 'url(#lu-bar-rule)', 'stroke-width': '1' }),
    el('line', { x1: xm + 8, y1: places.bottom, x2: x1, y2: places.bottom, stroke: 'url(#lu-bar-rule)', 'stroke-width': '1' }),
    el('path', {
      d: `M ${xm} ${places.bottom - 3.2} L ${xm + 3.2} ${places.bottom} L ${xm} ${places.bottom + 3.2} L ${xm - 3.2} ${places.bottom} Z`,
      fill: 'none', stroke: pal.accent, 'stroke-width': '0.9', opacity: night ? '0.72' : '0.62',
    }),
    el('line', { x1: x0, y1: tools.top, x2: x1, y2: tools.top, stroke: 'url(#lu-bar-rule)', 'stroke-width': '0.9' }),
  );

  const activeG = el('g', { class: 'lu-bar-active' });
  svg.append(activeG);
  positionActive(svg, { ...ctx, reducedMotion: true }, pal);
  host.replaceChildren(svg);
  if (!ctx.reducedMotion) {
    requestAnimationFrame(() => activeG.classList.add('lu-bar-glide'));
  }
}

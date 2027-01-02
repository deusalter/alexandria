// Lucubration's left bar face: subtle mezzotint grain with a warm study-lamp glow pooling from the
// right brass seam onto the active place (kept clear of the word so contrast stays well above 4.5:1),
// gliding softly with the active place.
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
  const hh = Math.max(6, Math.round(active.height / 2 - 7));
  const lx0 = Math.max(active.textRight + Math.round(16 * u), Math.round(118 * u));
  const lx1 = w - Math.round(7 * u);
  // Warm study-lamp cone tightly scoped to the RIGHT side after the word so text contrast stays untouched (>= 10:1)
  const glowR = Math.max(36, Math.min(Math.round((w - active.textRight) * 0.92), Math.round(160 * u)));
  g.append(
    el('ellipse', { cx: w, cy: 0, rx: glowR, ry: Math.round(88 * u), fill: 'url(#lu-bar-lamp)' }),
    // Quiet flame-slit wick at the left gutter
    el('path', { d: `M 9.5 ${-hh} Q 11 0 9.5 ${hh} Q 8 0 9.5 ${-hh} Z`, fill: pal.accent }),
    // Bright brass-lamp focus notch on the right ledger seam
    el('rect', { x: w - Math.round(7.5 * u), y: -hh - 1, width: 1.8, height: (hh + 1) * 2, fill: pal.emberHi }),
  );
  if (lx1 > lx0 + 12) {
    g.append(
      el('line', { x1: lx0, y1: 0, x2: lx1, y2: 0, stroke: 'url(#lu-bar-ember)', 'stroke-width': '1.3', 'stroke-linecap': 'round' }),
      el('circle', { cx: lx1 - 1, cy: 0, r: 2, fill: pal.emberCore }),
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
    accent: tok(cs, '--accent', night ? '#E9A95B' : '#9B5B14'),
    emberHi: night ? '#F4C67E' : '#B56E1D',
    emberCore: night ? '#FFE3B0' : '#8A4D0D',
  };
  const staticKey = `${w}|${h}|${u.toFixed(2)}|${night ? 1 : 0}|${places.bottom}|${tools.top}`;
  const existing = sameTheme ? host.querySelector('svg.lu-bar-svg') : null;
  if (existing && existing.dataset.key === staticKey) {
    positionActive(existing, ctx, pal);
    return;
  }

  const svg = el('svg', { class: 'lu-bar-svg', width: w, height: h, viewBox: `0 0 ${w} ${h}`, 'aria-hidden': 'true' });
  svg.dataset.key = staticKey;

  svg.append(el('defs', {},
    el('radialGradient', { id: 'lu-bar-lamp', cx: '50%', cy: '50%', r: '50%' },
      el('stop', { offset: '0%', 'stop-color': pal.emberHi, 'stop-opacity': night ? '0.28' : '0.18' }),
      el('stop', { offset: '45%', 'stop-color': pal.accent, 'stop-opacity': night ? '0.10' : '0.07' }),
      el('stop', { offset: '100%', 'stop-color': pal.accent, 'stop-opacity': '0' }),
    ),
    el('linearGradient', { id: 'lu-bar-ember', x1: '0%', y1: '0%', x2: '100%', y2: '0%' },
      el('stop', { offset: '0%', 'stop-color': pal.accent, 'stop-opacity': '0.18' }),
      el('stop', { offset: '70%', 'stop-color': pal.emberHi, 'stop-opacity': '0.82' }),
      el('stop', { offset: '100%', 'stop-color': pal.emberCore, 'stop-opacity': '0.96' }),
    ),
    el('filter', { id: 'lu-bar-mezz' },
      el('feTurbulence', { type: 'fractalNoise', baseFrequency: '1.1', numOctaves: '2', seed: '11' }),
      el('feColorMatrix', {
        type: 'matrix',
        values: night
          ? '0 0 0 0 0.85  0 0 0 0 0.78  0 0 0 0 0.65  0 0 0 0.04 0'
          : '0 0 0 0 0.35  0 0 0 0 0.28  0 0 0 0 0.20  0 0 0 0.035 0',
      }),
    ),
  ));

  // Subtle mezzotint plate texture (no stray marks above Settings)
  svg.append(el('rect', { x: 0, y: 0, width: w, height: h, filter: 'url(#lu-bar-mezz)' }));

  const activeG = el('g', { class: 'lu-bar-active' });
  svg.append(activeG);
  positionActive(svg, { ...ctx, reducedMotion: true }, pal);
  host.replaceChildren(svg);
  if (!ctx.reducedMotion) {
    requestAnimationFrame(() => activeG.classList.add('lu-bar-glide'));
  }
}

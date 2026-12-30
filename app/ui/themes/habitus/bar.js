// Habitus's left bar face: lithographic stone double margin with millimeter specimen ticks,
// corner registration crosses, and a low cut-paper determination slip pinned strictly after the active word.
const NS = 'http://www.w3.org/2000/svg';

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, String(v));
  n.append(...kids);
  return n;
};

const tok = (cs, name, fb) => cs.getPropertyValue(name).trim() || fb;

function buildActive(w, u, night, active, pal) {
  const g = el('g', { class: 'hb-bar-active' });
  if (!active) return g;
  const hh = Math.max(6, Math.round(active.height / 2 - 8));
  // Left carmine registration bar (clear of text)
  g.append(el('rect', { x: 8, y: -hh, width: 2.5, height: hh * 2, fill: pal.accent }));

  // Low cut-paper determination slip (~14-16px tall, height of the word) with one hatch edge & steel pin
  const slipX0 = Math.max(active.textRight + Math.round(16 * u), Math.round(116 * u));
  const slipX1 = Math.min(w - Math.round(9 * u), active.resumeLeft != null ? active.resumeLeft - 8 : w);
  if (slipX1 > slipX0 + 28) {
    const sh = Math.round(7.5 * Math.min(1.15, u)); // total ~15px tall (word height)
    g.append(
      // Subtle cast paper shadow
      el('polygon', {
        points: `${slipX0 + 2},${-sh + 1.5} ${slipX1},${-sh + 1} ${slipX1},${sh + 1.8} ${slipX0 + 4},${sh + 1.8}`,
        fill: night ? 'rgba(0, 0, 0, 0.36)' : 'rgba(29, 28, 25, 0.08)',
      }),
      // Low scissor-cut determination slip
      el('polygon', {
        points: `${slipX0 + 3},${-sh} ${slipX1},${-sh} ${slipX1},${sh} ${slipX0},${sh}`,
        fill: pal.slip,
        stroke: pal.slipEdge,
        'stroke-width': '0.75',
      }),
    );
    // Single hatched edge along the bottom of the slip
    for (let x = slipX0 + 7; x < slipX1 - 20; x += 5.5) {
      g.append(el('line', {
        x1: x, y1: sh - 3.6, x2: x + 1.8, y2: sh - 0.6,
        stroke: pal.accent, 'stroke-width': '0.75', opacity: night ? '0.62' : '0.52',
      }));
    }
    // Steel specimen pin with carmine glass head
    const pinX = slipX1 - 9.5;
    g.append(
      el('line', { x1: pinX, y1: 0, x2: pinX - 5.5, y2: 3.8, stroke: night ? 'rgba(0,0,0,0.45)' : 'rgba(29,28,25,0.2)', 'stroke-width': '1.1', 'stroke-linecap': 'round' }),
      el('line', { x1: pinX, y1: 0, x2: pinX - 4.2, y2: 2.5, stroke: pal.needle, 'stroke-width': '0.85', 'stroke-linecap': 'round' }),
      el('circle', { cx: pinX, cy: 0, r: 3.1, fill: pal.accent, stroke: pal.pinRim, 'stroke-width': '0.65' }),
      el('circle', { cx: pinX - 0.9, cy: -0.9, r: 0.85, fill: '#FFD8DE', opacity: '0.85' }),
    );
  }
  return g;
}

function positionActive(svg, ctx, pal) {
  const { w, u, night, active, reducedMotion } = ctx;
  const g = svg.querySelector('.hb-bar-active');
  if (!g) return;
  if (!active) { g.style.opacity = '0'; return; }
  const next = buildActive(w, u, night, active, pal);
  g.replaceChildren(...next.childNodes);
  g.classList.toggle('hb-bar-glide', !reducedMotion);
  g.style.opacity = '1';
  g.style.transform = `translate3d(0, ${active.mid}px, 0)`;
}

export function bar(host, ctx) {
  const { w, h, u, night, places, tools, sameTheme } = ctx;
  const cs = getComputedStyle(document.documentElement);
  const pal = {
    ink: tok(cs, '--ink', night ? '#D2CEC0' : '#1D1C19'),
    accent: tok(cs, '--accent', night ? '#E84A66' : '#BC0E32'),
    slip: night ? '#181B20' : '#EFEEE8',
    slipEdge: night ? 'rgba(210, 206, 192, 0.24)' : 'rgba(29, 28, 25, 0.24)',
    needle: night ? '#9B988E' : '#4A4944',
    pinRim: night ? '#590818' : '#6E071C',
  };
  const staticKey = `${w}|${h}|${u.toFixed(2)}|${night ? 1 : 0}|${places.bottom}|${tools.top}`;
  const existing = sameTheme ? host.querySelector('svg.hb-bar-svg') : null;
  if (existing && existing.dataset.key === staticKey) {
    positionActive(existing, ctx, pal);
    return;
  }

  const svg = el('svg', { class: 'hb-bar-svg', width: w, height: h, viewBox: `0 0 ${w} ${h}`, 'aria-hidden': 'true' });
  svg.dataset.key = staticKey;

  // 1. Millimeter lithographic specimen ticks in the 5px right stone channel
  for (let y = 24; y < h - 24; y += 12) {
    const major = (y - 24) % 48 === 0;
    svg.append(el('line', {
      x1: major ? w - 5.5 : w - 3.5, y1: y, x2: w - 1, y2: y,
      stroke: pal.ink, 'stroke-width': major ? '0.9' : '0.6', opacity: major ? '0.42' : '0.24',
    }));
  }

  // 2. Corner stone-plate registration crosses at left seams
  const cross = (x, y) => {
    svg.append(
      el('line', { x1: x - 3.2, y1: y, x2: x + 3.2, y2: y, stroke: pal.ink, 'stroke-width': '0.75', opacity: '0.34' }),
      el('line', { x1: x, y1: y - 3.2, x2: x, y2: y + 3.2, stroke: pal.ink, 'stroke-width': '0.75', opacity: '0.34' }),
    );
  };
  cross(10, 18);
  cross(10, places.bottom);
  cross(10, tools.top);
  cross(10, h - 18);

  const activeG = el('g', { class: 'hb-bar-active' });
  svg.append(activeG);
  positionActive(svg, { ...ctx, reducedMotion: true }, pal);
  host.replaceChildren(svg);
  if (!ctx.reducedMotion) {
    requestAnimationFrame(() => activeG.classList.add('hb-bar-glide'));
  }
}

// Fair Sheet's left bar face: Admiralty latitude neat-line on the outer left edge, quiet shoal contour
// along the foot, chart dividers with compass ticks, and a gliding Admiralty magenta beacon after the active word.
const NS = 'http://www.w3.org/2000/svg';

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, String(v));
  n.append(...kids);
  return n;
};

const tok = (cs, name, fb) => cs.getPropertyValue(name).trim() || fb;

function buildActive(w, u, active, pal) {
  const g = el('g', { class: 'fs-bar-active' });
  if (!active) return g;
  const hh = Math.max(6, Math.round(active.height / 2 - 4));
  g.append(el('rect', { x: 2, y: -hh, width: 4, height: hh * 2, fill: pal.magenta }));
  const bx0 = Math.max(active.textRight + Math.round(14 * u), Math.round(114 * u));
  const bx1 = Math.min(w - Math.round(16 * u), active.resumeLeft != null ? active.resumeLeft - 8 : w);
  if (bx1 > bx0 + 18) {
    g.append(
      el('line', { x1: bx0, y1: 0, x2: bx1 - 10, y2: 0, stroke: pal.magenta, 'stroke-width': '1', 'stroke-dasharray': '5 3', opacity: '0.84' }),
      el('path', { d: `M ${bx1 - 5} -4.8 L ${bx1} 0 L ${bx1 - 5} 4.8 L ${bx1 - 10} 0 Z`, fill: 'none', stroke: pal.magenta, 'stroke-width': '1.2' }),
      el('circle', { cx: bx1 - 5, cy: 0, r: 1.5, fill: pal.magenta }),
      el('circle', { cx: bx0 - 3, cy: 0, r: 1.3, fill: pal.accent, opacity: '0.75' }),
    );
  }
  return g;
}

function positionActive(svg, ctx, pal) {
  const { w, u, active, reducedMotion } = ctx;
  const g = svg.querySelector('.fs-bar-active');
  if (!g) return;
  if (!active) { g.style.opacity = '0'; return; }
  const next = buildActive(w, u, active, pal);
  g.replaceChildren(...next.childNodes);
  g.classList.toggle('fs-bar-glide', !reducedMotion);
  g.style.opacity = '1';
  g.style.transform = `translate3d(0, ${active.mid}px, 0)`;
}

export function bar(host, ctx) {
  const { w, h, u, night, places, tools, sameTheme } = ctx;
  const cs = getComputedStyle(document.documentElement);
  const pal = {
    ink: tok(cs, '--ink', night ? '#D4CEBC' : '#17212B'),
    accent: tok(cs, '--accent', night ? '#69B6CC' : '#256278'),
    shoal: night ? '#3A8AA3' : '#A9D5E2',
    magenta: night ? '#E56BB0' : '#A62F6E',
  };
  const staticKey = `${w}|${h}|${u.toFixed(2)}|${night ? 1 : 0}|${places.bottom}|${tools.top}`;
  const existing = sameTheme ? host.querySelector('svg.fs-bar-svg') : null;
  if (existing && existing.dataset.key === staticKey) {
    positionActive(existing, ctx, pal);
    return;
  }

  const svg = el('svg', { class: 'fs-bar-svg', width: w, height: h, viewBox: `0 0 ${w} ${h}`, 'aria-hidden': 'true' });
  svg.dataset.key = staticKey;

  svg.append(el('defs', {},
    el('linearGradient', { id: 'fs-bar-shoal', x1: '0%', y1: '100%', x2: '0%', y2: '0%' },
      el('stop', { offset: '0%', 'stop-color': pal.shoal, 'stop-opacity': night ? '0.20' : '0.30' }),
      el('stop', { offset: '55%', 'stop-color': pal.shoal, 'stop-opacity': night ? '0.07' : '0.10' }),
      el('stop', { offset: '100%', 'stop-color': pal.shoal, 'stop-opacity': '0' }),
    ),
  ));

  // 1. Quiet pale Admiralty shoal-water wash rising softly at the foot, with its dashed contour along the tools seam
  const yShore = Math.max(places.bottom + 24, tools.top - Math.round(32 * u));
  const ySeam = tools.top;
  svg.append(
    el('path', {
      d: `M 7 ${h} L 7 ${yShore} Q ${w * 0.35} ${yShore - 12} ${w * 0.68} ${yShore + 8} T ${w} ${yShore - 2} L ${w} ${h} Z`,
      fill: 'url(#fs-bar-shoal)',
    }),
    el('path', {
      d: `M 14 ${ySeam} Q ${w * 0.34} ${ySeam - 3} ${w * 0.66} ${ySeam + 2.5} T ${w - 10} ${ySeam - 1}`,
      fill: 'none', stroke: pal.accent, 'stroke-width': '0.75', 'stroke-dasharray': '3 3', opacity: '0.42',
    }),
  );

  // 2. Left Admiralty hydrographic latitude neat-line (completes chart border without doubling page seam)
  svg.append(
    el('line', { x1: 1.5, y1: 0, x2: 1.5, y2: h, stroke: pal.ink, 'stroke-width': '1' }),
    el('line', { x1: 6.5, y1: 0, x2: 6.5, y2: h, stroke: pal.ink, 'stroke-width': '0.9' }),
  );
  for (let y = 0; y < h; y += 44) {
    svg.append(el('rect', { x: 2, y, width: 4, height: 22, fill: pal.ink, opacity: night ? '0.58' : '0.72' }));
    svg.append(el('line', { x1: 2, y1: y + 33, x2: 6, y2: y + 33, stroke: pal.ink, 'stroke-width': '0.6', opacity: '0.42' }));
  }

  // 3. Admiralty chart section dividers with sounding ticks
  const chartRule = (y) => {
    svg.append(el('line', { x1: 18, y1: y, x2: w - 14, y2: y, stroke: pal.ink, 'stroke-width': '0.75', opacity: '0.3' }));
    for (let x = 28; x < w - 18; x += 28) {
      svg.append(el('line', { x1: x, y1: y - 2, x2: x, y2: y + 2, stroke: pal.accent, 'stroke-width': '0.65', opacity: '0.34' }));
    }
  };
  chartRule(places.bottom);
  chartRule(tools.top);

  const activeG = el('g', { class: 'fs-bar-active' });
  svg.append(activeG);
  positionActive(svg, { ...ctx, reducedMotion: true }, pal);
  host.replaceChildren(svg);
  if (!ctx.reducedMotion) {
    requestAnimationFrame(() => activeG.classList.add('fs-bar-glide'));
  }
}

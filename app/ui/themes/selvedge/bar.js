// Selvedge's left bar face: woven cloth selvedge warp-and-weft stripe at the left edge,
// running-stitch basting dividers with tiny marigold knots, and a gliding raspberry cross-stitch
// + taut marigold silk thread ending in a looped knot strictly after the active word.
const NS = 'http://www.w3.org/2000/svg';

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, String(v));
  n.append(...kids);
  return n;
};

const tok = (cs, name, fb) => cs.getPropertyValue(name).trim() || fb;

function buildActive(w, u, active, pal) {
  const g = el('g', { class: 'sv-bar-active' });
  if (!active) return g;
  g.append(
    el('path', {
      d: 'M 13 -3.2 L 17.2 3.2 M 17.2 -3.2 L 13 3.2',
      fill: 'none', stroke: pal.raspberry, 'stroke-width': '1.3', 'stroke-linecap': 'round',
    }),
  );
  const tx0 = Math.max(active.textRight + Math.round(14 * u), Math.round(112 * u));
  const tx1 = Math.min(w - Math.round(15 * u), active.resumeLeft != null ? active.resumeLeft - 8 : w);
  if (tx1 > tx0 + 16) {
    g.append(
      el('line', { x1: tx0, y1: 0, x2: tx1 - 6, y2: 0, stroke: pal.marigold, 'stroke-width': '1.35', 'stroke-linecap': 'round' }),
      el('path', {
        d: `M ${tx1 - 6} 0 C ${tx1 - 3} -4.2 ${tx1 + 1} -4.2 ${tx1 + 1} 0 C ${tx1 + 1} 4.2 ${tx1 - 3} 4.2 ${tx1 - 6} 0 M ${tx1 - 5} 0 L ${tx1 + 2.5} -2.8 M ${tx1 - 5} 0 L ${tx1 + 2.5} 2.8`,
        fill: 'none', stroke: pal.raspberry, 'stroke-width': '1.05', 'stroke-linecap': 'round',
      }),
    );
  }
  return g;
}

function positionActive(svg, ctx, pal) {
  const { w, u, active, reducedMotion } = ctx;
  const g = svg.querySelector('.sv-bar-active');
  if (!g) return;
  if (!active) { g.style.opacity = '0'; return; }
  const next = buildActive(w, u, active, pal);
  g.replaceChildren(...next.childNodes);
  g.classList.toggle('sv-bar-glide', !reducedMotion);
  g.style.opacity = '1';
  g.style.transform = `translate3d(0, ${active.mid}px, 0)`;
}

export function bar(host, ctx) {
  const { w, h, u, night, places, tools, sameTheme } = ctx;
  const cs = getComputedStyle(document.documentElement);
  const pal = {
    ground: tok(cs, '--ground', night ? '#1E1D2B' : '#F3F4F1'),
    ink: tok(cs, '--ink', night ? '#D8D6D2' : '#1C2030'),
    lapis: night ? '#6A8ED4' : '#2B4C7E',
    raspberry: tok(cs, '--p-you', night ? '#E86A92' : '#AD174E'),
    marigold: tok(cs, '--accent', night ? '#F2A93B' : '#E88800'),
  };
  const staticKey = `${w}|${h}|${u.toFixed(2)}|${night ? 1 : 0}|${places.bottom}|${tools.top}`;
  const existing = sameTheme ? host.querySelector('svg.sv-bar-svg') : null;
  if (existing && existing.dataset.key === staticKey) {
    positionActive(existing, ctx, pal);
    return;
  }

  const svg = el('svg', { class: 'sv-bar-svg', width: w, height: h, viewBox: `0 0 ${w} ${h}`, 'aria-hidden': 'true' });
  svg.dataset.key = staticKey;

  // 1. Woven cloth selvedge warp-and-weft stripe along the outer left edge (strictly inside 7.5px, clear of marked rows)
  const warps = [
    [0.5, 1.6, pal.lapis, night ? 0.68 : 0.72],
    [2.6, 1.1, pal.raspberry, night ? 0.74 : 0.76],
    [4.2, 1.6, pal.marigold, night ? 0.74 : 0.78],
    [6.3, 0.9, pal.lapis, night ? 0.48 : 0.52],
  ];
  for (const [x, ww, col, op] of warps) {
    svg.append(el('rect', { x, y: 0, width: ww, height: h, fill: col, opacity: op }));
  }
  for (let y = 2; y < h; y += 4) {
    svg.append(el('line', {
      x1: 0, y1: y, x2: 7.5, y2: y,
      stroke: pal.ground, 'stroke-width': '1.05', opacity: (y % 8 === 0) ? '0.68' : '0.34',
    }));
  }

  // 2. Running-stitch basting dividers with tiny marigold knots
  const stitchDiv = (y) => {
    svg.append(
      el('line', { x1: 20, y1: y, x2: w - 16, y2: y, stroke: pal.ink, 'stroke-width': '0.95', 'stroke-dasharray': '5 4', 'stroke-linecap': 'round', opacity: '0.32' }),
      el('path', { d: `M ${w - 14} ${y - 2.3} L ${w - 10} ${y + 2.3} M ${w - 10} ${y - 2.3} L ${w - 14} ${y + 2.3}`, fill: 'none', stroke: pal.marigold, 'stroke-width': '0.9', opacity: '0.75' }),
    );
  };
  stitchDiv(places.bottom);
  stitchDiv(tools.top);

  const activeG = el('g', { class: 'sv-bar-active' });
  svg.append(activeG);
  positionActive(svg, { ...ctx, reducedMotion: true }, pal);
  host.replaceChildren(svg);
  if (!ctx.reducedMotion) {
    requestAnimationFrame(() => activeG.classList.add('sv-bar-glide'));
  }
}

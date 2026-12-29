// Paper Engine's left bar face: engraved copperplate vernier graduation scale, a compact toothed wheel arc
// ending strictly above Settings, compass-pivot double dividers, and a gliding gules pointer needle after the active word.
const NS = 'http://www.w3.org/2000/svg';

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, String(v));
  n.append(...kids);
  return n;
};

const tok = (cs, name, fb) => cs.getPropertyValue(name).trim() || fb;

function buildActive(w, u, active, pal) {
  const g = el('g', { class: 'en-bar-active' });
  if (!active) return g;
  const rx = w - 4;
  const hh = Math.max(6, Math.round(active.height / 2 - 6));
  g.append(
    el('line', { x1: 8, y1: -hh, x2: 8, y2: hh, stroke: pal.accent, 'stroke-width': '1.5' }),
    el('line', { x1: 11, y1: -hh + 2, x2: 11, y2: hh - 2, stroke: pal.accent, 'stroke-width': '0.8', opacity: '0.7' }),
  );
  const nx0 = Math.max(active.textRight + Math.round(14 * u), Math.round(114 * u));
  const nx1 = rx - Math.round(11 * u);
  if (nx1 > nx0 + 10) {
    g.append(
      el('line', { x1: nx0, y1: 0, x2: nx1 - 6, y2: 0, stroke: pal.accent, 'stroke-width': '0.9', opacity: '0.78' }),
      el('polygon', { points: `${rx - 1},0 ${nx1 - 7},-3.4 ${nx1 - 4.5},0 ${nx1 - 7},3.4`, fill: pal.accent }),
      el('circle', { cx: nx0, cy: 0, r: 1.9, fill: pal.ground, stroke: pal.accent, 'stroke-width': '0.95' }),
    );
  }
  return g;
}

function positionActive(svg, ctx, pal) {
  const { w, u, active, reducedMotion } = ctx;
  const g = svg.querySelector('.en-bar-active');
  if (!g) return;
  if (!active) { g.style.opacity = '0'; return; }
  const next = buildActive(w, u, active, pal);
  g.replaceChildren(...next.childNodes);
  g.classList.toggle('en-bar-glide', !reducedMotion);
  g.style.opacity = '1';
  g.style.transform = `translate3d(0, ${active.mid}px, 0)`;
}

export function bar(host, ctx) {
  const { w, h, u, night, places, tools, sameTheme } = ctx;
  const cs = getComputedStyle(document.documentElement);
  const pal = {
    ground: tok(cs, '--ground', night ? '#0F0E0D' : '#EFECE3'),
    ink: tok(cs, '--ink', night ? '#D8D1C0' : '#1A1916'),
    accent: tok(cs, '--accent', night ? '#E55C4B' : '#B32A1C'),
  };
  const staticKey = `${w}|${h}|${u.toFixed(2)}|${night ? 1 : 0}|${places.bottom}|${tools.top}`;
  const existing = sameTheme ? host.querySelector('svg.en-bar-svg') : null;
  if (existing && existing.dataset.key === staticKey) {
    positionActive(existing, ctx, pal);
    return;
  }

  const svg = el('svg', { class: 'en-bar-svg', width: w, height: h, viewBox: `0 0 ${w} ${h}`, 'aria-hidden': 'true' });
  svg.dataset.key = staticKey;

  // Clip the toothed wheel strictly above #tools so it never touches or underlies Settings
  const wheelFloor = Math.max(places.bottom + 20, tools.top - Math.round(6 * u));
  const clipId = 'en-wheel-clip';
  svg.append(el('defs', {},
    el('clipPath', { id: clipId },
      el('rect', { x: 0, y: 0, width: w, height: wheelFloor }),
    ),
  ));

  // 1. Engraved vernier graduation scale along the right seam
  const rx = w - 4;
  for (let y = 20; y < h - 20; y += 6) {
    const idx = Math.round((y - 20) / 6);
    const len = idx % 10 === 0 ? 8 : idx % 5 === 0 ? 5.5 : 3;
    svg.append(el('line', {
      x1: rx - len, y1: y, x2: rx, y2: y,
      stroke: pal.ink, 'stroke-width': idx % 10 === 0 ? '0.9' : '0.6', opacity: idx % 10 === 0 ? '0.52' : '0.28',
    }));
  }

  // 2. Compact engraved toothed wheel arc peeking cleanly ABOVE #tools (never touching Settings)
  const R = Math.round(36 * Math.min(1.15, u));
  const cx = w + Math.round(14 * u);
  const cy = wheelFloor;
  const wheelG = el('g', { 'clip-path': `url(#${clipId})` },
    el('circle', { cx, cy, r: R, fill: 'none', stroke: pal.ink, 'stroke-width': '0.8', opacity: '0.24' }),
    el('circle', { cx, cy, r: Math.max(8, R - 6), fill: 'none', stroke: pal.ink, 'stroke-width': '0.6', opacity: '0.18' }),
    el('circle', { cx, cy, r: Math.max(4, R - 14), fill: 'none', stroke: pal.accent, 'stroke-width': '0.6', 'stroke-dasharray': '2 3', opacity: '0.28' }),
  );
  for (let deg = 186; deg <= 258; deg += 7.5) {
    const rad = (deg * Math.PI) / 180;
    const x1 = cx + Math.cos(rad) * R, y1 = cy + Math.sin(rad) * R;
    const x2 = cx + Math.cos(rad) * (R + 3.8), y2 = cy + Math.sin(rad) * (R + 3.8);
    wheelG.append(el('line', { x1: x1.toFixed(1), y1: y1.toFixed(1), x2: x2.toFixed(1), y2: y2.toFixed(1), stroke: pal.ink, 'stroke-width': '1.1', opacity: '0.26' }));
  }
  svg.append(wheelG);

  // 3. Double engraved instrument dividers with centered compass pivot ring
  const engDiv = (y) => {
    const x0 = Math.round(18 * u), x1 = w - Math.round(18 * u), xm = (x0 + x1) / 2;
    svg.append(
      el('line', { x1: x0, y1: y - 1, x2: xm - 6.5, y2: y - 1, stroke: pal.ink, 'stroke-width': '0.7', opacity: '0.32' }),
      el('line', { x1: xm + 6.5, y1: y - 1, x2: x1, y2: y - 1, stroke: pal.ink, 'stroke-width': '0.7', opacity: '0.32' }),
      el('line', { x1: x0, y1: y + 1.5, x2: x1, y2: y + 1.5, stroke: pal.ink, 'stroke-width': '0.5', opacity: '0.18' }),
      el('circle', { cx: xm, cy: y, r: 3, fill: pal.ground, stroke: pal.ink, 'stroke-width': '0.8', opacity: '0.52' }),
      el('circle', { cx: xm, cy: y, r: 1, fill: pal.accent, opacity: '0.82' }),
    );
  };
  engDiv(places.bottom);
  engDiv(tools.top);

  const activeG = el('g', { class: 'en-bar-active' });
  svg.append(activeG);
  positionActive(svg, { ...ctx, reducedMotion: true }, pal);
  host.replaceChildren(svg);
  if (!ctx.reducedMotion) {
    requestAnimationFrame(() => activeG.classList.add('en-bar-glide'));
  }
}

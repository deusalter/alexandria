// Zwischenraum's left bar face: 35mm contact-sheet film rebate with sprocket holes along the left edge,
// double film-frame dividers, and a waxy chinagraph red mark that glides softly to the active place.
const NS = 'http://www.w3.org/2000/svg';

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, String(v));
  n.append(...kids);
  return n;
};

const tok = (cs, name, fb) => cs.getPropertyValue(name).trim() || fb;

function buildActive(w, u, active, red, redHi) {
  const g = el('g', { class: 'zw-bar-active' });
  if (!active) return g;
  const cx0 = Math.max(active.textRight + Math.round(14 * u), Math.round(112 * u));
  const cx1 = w - Math.round(16 * u);
  const hh = Math.max(6, Math.round(active.height / 2 - 7));
  g.append(
    el('rect', { x: 3.5, y: -5.5, width: 5.5, height: 11, rx: 1.4, fill: red, opacity: '0.52' }),
    el('path', { d: `M 15 ${-hh} Q 14.3 0 15.5 ${hh}`, fill: 'none', stroke: redHi, 'stroke-width': '2.2', 'stroke-linecap': 'round' }),
  );
  if (cx1 > cx0 + 14) {
    const xm = (cx0 + cx1) / 2;
    g.append(
      el('path', { d: `M ${cx0} 0.5 Q ${xm} -1.1 ${cx1} 0.5`, fill: 'none', stroke: red, 'stroke-width': '1.7', 'stroke-linecap': 'round', opacity: '0.86' }),
      el('path', { d: `M ${cx0 + 4} 2.1 Q ${xm} 1.1 ${cx1 - 3} 2`, fill: 'none', stroke: redHi, 'stroke-width': '0.7', 'stroke-linecap': 'round', opacity: '0.42' }),
      el('path', { d: `M ${cx1 - 4} -5 L ${cx1 + 1.5} -5 L ${cx1 + 1.5} 5 L ${cx1 - 4} 5`, fill: 'none', stroke: redHi, 'stroke-width': '1.4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
    );
  }
  return g;
}

function positionActive(svg, ctx, red, redHi) {
  const { w, u, active, reducedMotion } = ctx;
  const old = svg.querySelector('.zw-bar-active');
  if (!old) return;
  if (!active) {
    old.style.opacity = '0';
    return;
  }
  // Keep outer group mounted so transform glides smoothly when active place changes
  const nextInner = buildActive(w, u, active, red, redHi);
  old.replaceChildren(...nextInner.childNodes);
  old.classList.toggle('zw-bar-glide', !reducedMotion);
  old.style.opacity = '1';
  old.style.transform = `translate3d(0, ${active.mid}px, 0)`;
}

export function bar(host, ctx) {
  const { w, h, u, night, places, tools, sameTheme } = ctx;
  const cs = getComputedStyle(document.documentElement);
  const red = tok(cs, '--accent', '#c9432a');
  const redHi = night ? '#e5684d' : '#d44b32';
  const staticKey = `${w}|${h}|${u.toFixed(2)}|${night ? 1 : 0}|${places.bottom}|${tools.top}`;
  const existing = sameTheme ? host.querySelector('svg.zw-bar-svg') : null;
  if (existing && existing.dataset.key === staticKey) {
    positionActive(existing, ctx, red, redHi);
    return;
  }

  const svg = el('svg', { class: 'zw-bar-svg', width: w, height: h, viewBox: `0 0 ${w} ${h}`, 'aria-hidden': 'true' });
  svg.dataset.key = staticKey;

  // 1. Left 35mm contact-sheet film rebate & sprocket perforations
  svg.append(el('line', { x1: 12.5, y1: 14, x2: 12.5, y2: h - 14, stroke: 'rgba(216,213,203,0.14)', 'stroke-width': '0.8' }));
  for (let y = 20; y < h - 22; y += 26) {
    svg.append(el('rect', {
      x: 3.5, y, width: 5.5, height: 11, rx: 1.4,
      fill: 'rgba(216, 213, 203, 0.11)',
      stroke: 'rgba(216, 213, 203, 0.18)',
      'stroke-width': '0.7',
    }));
  }

  // 2. Right film rebate hairline & frame ticks (no stray marks near Settings)
  svg.append(el('line', { x1: w - 9.5, y1: 14, x2: w - 9.5, y2: h - 14, stroke: 'rgba(216,213,203,0.12)', 'stroke-width': '0.8' }));
  for (let y = 64; y < tools.top - 16; y += 72) {
    svg.append(el('line', { x1: w - 9, y1: y, x2: w - 3, y2: y, stroke: 'rgba(216,213,203,0.22)', 'stroke-width': '0.8' }));
  }

  // 3. Double film-frame dividers between sections
  const frameRule = (y) => {
    svg.append(
      el('line', { x1: 16, y1: y - 1, x2: w - 13, y2: y - 1, stroke: 'rgba(216,213,203,0.16)', 'stroke-width': '0.8' }),
      el('line', { x1: 16, y1: y + 2, x2: w - 13, y2: y + 2, stroke: 'rgba(216,213,203,0.08)', 'stroke-width': '0.8' }),
    );
  };
  frameRule(places.bottom);
  frameRule(tools.top);

  // 4. Gliding active chinagraph mark
  const activeG = el('g', { class: 'zw-bar-active' });
  svg.append(activeG);
  positionActive(svg, { ...ctx, reducedMotion: true }, red, redHi);
  host.replaceChildren(svg);
  if (!ctx.reducedMotion) {
    requestAnimationFrame(() => activeG.classList.add('zw-bar-glide'));
  }
}

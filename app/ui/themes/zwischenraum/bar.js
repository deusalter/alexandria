// Zwischenraum's left bar face: 35mm contact-sheet film rebate with punched sprocket perforations,
// double negative-strip dividers, and a waxy chinagraph red crop-mark proof that glides softly to the active place.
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
  const cx1 = Math.min(w - Math.round(15 * u), active.resumeLeft != null ? active.resumeLeft - 8 : w);
  const hh = Math.max(6, Math.round(active.height / 2 - 6));
  // Left rebate highlight + waxy hand-drawn chinagraph vertical tick
  g.append(
    el('rect', { x: 4, y: -6.5, width: 6.5, height: 13, rx: 1.8, fill: red, opacity: '0.78' }),
    el('rect', { x: 5.2, y: -4.8, width: 4.1, height: 9.6, rx: 1, fill: '#060505', opacity: '0.68' }),
    el('path', { d: `M 12.6 ${-hh} Q 12.0 0 13.1 ${hh}`, fill: 'none', stroke: redHi, 'stroke-width': '2.1', 'stroke-linecap': 'round' }),
  );
  if (cx1 > cx0 + 18) {
    const xm = (cx0 + cx1) / 2;
    const bandH = Math.min(18, Math.max(12, Math.round(active.height * 0.44)));
    const bh = bandH / 2;
    g.append(
      // Translucent darkroom safelight contact-frame strip strictly after the word
      el('rect', { x: cx0, y: -bh, width: cx1 - cx0, height: bandH, rx: 1, fill: red, opacity: '0.13' }),
      // Left & right chinagraph crop brackets framing the proof strip
      el('path', {
        d: `M ${cx0 + 5} ${-bh} L ${cx0} ${-bh} L ${cx0} ${bh} L ${cx0 + 5} ${bh}`,
        fill: 'none', stroke: redHi, 'stroke-width': '1.35', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: '0.88',
      }),
      el('path', {
        d: `M ${cx1 - 5.5} ${-bh} L ${cx1 + 0.5} ${-bh} L ${cx1 + 0.5} ${bh} L ${cx1 - 5.5} ${bh}`,
        fill: 'none', stroke: redHi, 'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      }),
      // Layered waxy grease-pencil proof stroke across the contact frame
      el('path', {
        d: `M ${cx0 + 4} 0.6 Q ${xm - 6} -1.4 ${xm + 4} 0.2 T ${cx1 - 3} -0.2`,
        fill: 'none', stroke: redHi, 'stroke-width': '1.9', 'stroke-linecap': 'round', opacity: '0.94',
      }),
      el('path', {
        d: `M ${cx0 + 7} 2.4 Q ${xm} 1.2 ${cx1 - 5} 2.1`,
        fill: 'none', stroke: red, 'stroke-width': '0.9', 'stroke-linecap': 'round', 'stroke-dasharray': '6 2 3 2', opacity: '0.58',
      }),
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
  const redHi = night ? '#eb6d52' : '#dc5136';
  const staticKey = `${w}|${h}|${u.toFixed(2)}|${night ? 1 : 0}|${places.bottom}|${tools.top}`;
  const existing = sameTheme ? host.querySelector('svg.zw-bar-svg') : null;
  if (existing && existing.dataset.key === staticKey) {
    positionActive(existing, ctx, red, redHi);
    return;
  }

  const svg = el('svg', { class: 'zw-bar-svg', width: w, height: h, viewBox: `0 0 ${w} ${h}`, 'aria-hidden': 'true' });
  svg.dataset.key = staticKey;

  // 1. Subtle 35mm film-base acetate strip on the left edge with crisp punched sprocket perforations
  svg.append(
    el('rect', { x: 0, y: 0, width: 14, height: h, fill: night ? 'rgba(232,224,208,0.038)' : 'rgba(232,226,214,0.048)' }),
    el('line', { x1: 14, y1: 0, x2: 14, y2: h, stroke: 'rgba(224,219,208,0.22)', 'stroke-width': '0.85' }),
  );
  const step = 24;
  for (let y = 16; y < h - 18; y += step) {
    svg.append(
      el('rect', {
        x: 3.8, y, width: 6.4, height: 11.5, rx: 1.7,
        fill: '#020202',
        stroke: night ? 'rgba(226,218,202,0.34)' : 'rgba(232,228,218,0.40)',
        'stroke-width': '0.9',
      }),
      el('line', {
        x1: 4.8, y1: y + 1.2, x2: 9.2, y2: y + 1.2,
        stroke: 'rgba(242,236,224,0.22)', 'stroke-width': '0.7',
      }),
    );
  }

  // 2. Right film-edge rebate track & frame-boundary index notches (kept strictly above #tools)
  svg.append(
    el('rect', { x: w - 10, y: 0, width: 10, height: h, fill: 'rgba(224,219,208,0.025)' }),
    el('line', { x1: w - 10, y1: 0, x2: w - 10, y2: h, stroke: 'rgba(224,219,208,0.18)', 'stroke-width': '0.8' }),
  );
  for (let y = 56; y < tools.top - 18; y += 64) {
    svg.append(
      el('line', { x1: w - 10, y1: y, x2: w - 2.5, y2: y, stroke: 'rgba(232,226,214,0.34)', 'stroke-width': '0.9' }),
      el('line', { x1: w - 10, y1: y + 32, x2: w - 5.5, y2: y + 32, stroke: 'rgba(232,226,214,0.18)', 'stroke-width': '0.7' }),
    );
  }

  // 3. Crisp double negative-strip frame dividers between sections
  const frameRule = (y) => {
    svg.append(
      el('line', { x1: 14, y1: y - 1.5, x2: w - 10, y2: y - 1.5, stroke: 'rgba(232,226,214,0.28)', 'stroke-width': '0.9' }),
      el('line', { x1: 14, y1: y + 2, x2: w - 10, y2: y + 2, stroke: 'rgba(232,226,214,0.13)', 'stroke-width': '0.8' }),
      // Small registration frame-cut ticks at the rebate seams (none above Search/Ask/Settings text)
      el('line', { x1: 14, y1: y - 4, x2: 19, y2: y - 4, stroke: 'rgba(232,226,214,0.22)', 'stroke-width': '0.7' }),
      el('line', { x1: w - 15, y1: y - 4, x2: w - 10, y2: y - 4, stroke: 'rgba(232,226,214,0.22)', 'stroke-width': '0.7' }),
    );
  };
  frameRule(places.bottom);
  frameRule(tools.top);

  // 4. Gliding active chinagraph proof mark
  const activeG = el('g', { class: 'zw-bar-active' });
  svg.append(activeG);
  positionActive(svg, { ...ctx, reducedMotion: true }, red, redHi);
  host.replaceChildren(svg);
  if (!ctx.reducedMotion) {
    requestAnimationFrame(() => activeG.classList.add('zw-bar-glide'));
  }
}

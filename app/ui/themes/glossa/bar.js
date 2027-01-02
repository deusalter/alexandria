// Glossa's left bar face: nested double Talmudic hairline with mitered end-caps,
// printer's swelled rules between sections, and a vermilion bracket + diamond leader on the active place.
const NS = 'http://www.w3.org/2000/svg';

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, String(v));
  n.append(...kids);
  return n;
};

const tok = (cs, name, fb) => cs.getPropertyValue(name).trim() || fb;

export function bar(host, ctx) {
  const { w, h, u, night, active, places, tools } = ctx;
  const cs = getComputedStyle(document.documentElement);
  const ink = tok(cs, '--ink', night ? '#CFC8B8' : '#1B1A17');
  const rule = tok(cs, '--rule', night ? '#3F3B32' : '#BFB8A6');
  const red = tok(cs, '--p-you', night ? '#E8735A' : '#B8321A');

  const svg = el('svg', {
    class: 'gl-bar-svg',
    width: w,
    height: h,
    viewBox: `0 0 ${w} ${h}`,
    'aria-hidden': 'true',
  });

  // 1. Nested double Talmudic right hairline with crisp mitered caps (fits inside padding-right 6*u -> 0px text shift)
  const xOuter = w - 1.5;
  const xInner = w - Math.max(5.5, Math.round(5.5 * u));
  const capY = Math.round(16 * u);
  svg.append(
    el('line', { x1: xOuter, y1: capY, x2: xOuter, y2: h - capY, stroke: ink, 'stroke-width': '0.95' }),
    el('line', { x1: xInner, y1: capY + 6, x2: xInner, y2: h - capY - 6, stroke: rule, 'stroke-width': '0.9' }),
    el('line', { x1: xOuter - 10, y1: capY, x2: xOuter, y2: capY, stroke: ink, 'stroke-width': '1' }),
    el('line', { x1: xOuter - 10, y1: h - capY, x2: xOuter, y2: h - capY, stroke: ink, 'stroke-width': '1' }),
  );

  // 2. Printer's swelled rules between sections (echoing glossa/contents.js)
  const swelledRule = (y, redMid) => {
    const x0 = Math.round(18 * u);
    const x1 = Math.max(x0 + 40, xInner - Math.round(12 * u));
    const xm = (x0 + x1) / 2;
    svg.append(
      el('path', {
        d: `M ${x0} ${y} Q ${(x0 + xm) / 2} ${y - 0.3} ${xm} ${y - 1.5} Q ${(xm + x1) / 2} ${y - 0.3} ${x1} ${y} Q ${(xm + x1) / 2} ${y + 0.3} ${xm} ${y + 1.5} Q ${(x0 + xm) / 2} ${y + 0.3} ${x0} ${y} Z`,
        fill: rule,
      }),
      redMid
        ? el('path', {
            d: `M ${xm - 16} ${y} L ${xm} ${y - 1.55} L ${xm + 16} ${y} L ${xm} ${y + 1.55} Z`,
            fill: red,
            opacity: night ? '0.88' : '0.82',
          })
        : null,
    );
  };
  swelledRule(places.bottom, true);
  swelledRule(tools.top, false);

  // 3. Active place: vermilion Talmudic vertical hairline bracket at left,
  // vermilion diamond + leader strictly after the word, and outer vermilion accent segment.
  if (active) {
    const ym = active.mid;
    const leaderEnd = Math.min(xInner - 7, active.resumeLeft != null ? active.resumeLeft - 8 : xInner - 7);
    const leaderStart = Math.max(active.textRight + 14, leaderEnd - Math.round(18 * u));
    svg.append(
      el('line', { x1: 8, y1: active.top + 6, x2: 8, y2: active.bottom - 6, stroke: red, 'stroke-width': '1.4' }),
      el('line', { x1: 8, y1: active.top + 6, x2: 12, y2: active.top + 6, stroke: red, 'stroke-width': '1' }),
      el('line', { x1: 8, y1: active.bottom - 6, x2: 12, y2: active.bottom - 6, stroke: red, 'stroke-width': '1' }),
      el('path', {
        d: `M ${xInner - 5.5} ${ym} L ${xInner - 2} ${ym - 3.5} L ${xInner + 1.5} ${ym} L ${xInner - 2} ${ym + 3.5} Z`,
        fill: red,
      }),
      leaderEnd > leaderStart + 4
        ? el('line', { x1: leaderStart, y1: ym, x2: leaderEnd, y2: ym, stroke: red, 'stroke-width': '0.85', opacity: '0.65' })
        : null,
      el('line', { x1: xOuter, y1: active.top + 3, x2: xOuter, y2: active.bottom - 3, stroke: red, 'stroke-width': '2' }),
    );
  }

  host.replaceChildren(svg);
}

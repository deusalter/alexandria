// A claim is weighed on a balance, drawn as an instrument maker drew it: a beam cut out to be light, turning on an edge, and under
// it a long red hand that shows on a graduated arc how far it leans. Where words need the middle of the page there is only the beam.
import * as kit from '../../js/theme-kit.js';

const f = (n) => +n.toFixed(1), put = (g, d, more) => g.append(kit.shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-linejoin': 'round', 'stroke-linecap': 'round', ...more }));
export function balance(g, { left, right, middle: { x: cx, y: cy }, turned, unit: u, free, foot, under }) {
  const long = Math.hypot(right.x - left.x, right.y - left.y) / 2, ring = (x, y, r) => `M${f(x + r)} ${f(y)}a${f(r)} ${f(r)} 0 1 1 ${f(-2 * r)} 0a${f(r)} ${f(r)} 0 1 1 ${f(2 * r)} 0Z`, leaf = 'var(--ground)', thin = { 'stroke-width': .8 * u }, line = { 'stroke-width': 1.5 * u };
  // The beam lies level here and is turned as a whole, so that everything on it turns with it.
  const beam = kit.shape('g', { transform: `translate(${f(cx)} ${f(cy)}) rotate(${(turned * 180 / Math.PI).toFixed(3)})` }), hub = Math.min(22 * u, long * .12), high = Math.min(17 * u, hub * .8), top = (t) => -(3 + (high / u - 3) * (1 - t) ** 1.25) * u; let web = '', body = '';
  for (const s of [-1, 1]) {
    const at = Array.from({ length: 25 }, (_, i) => i / 24); body += `M${f(s * hub * .8)} ${f(top(.06))}` + at.slice(2).map((t) => `L${f(s * t * long)} ${f(top(t))}`).join('') + `L${f(s * long)} ${f(3 * u)}L${f(s * hub * .8)} ${f(4.4 * u)}Z`;
    const cells = Math.max(3, Math.round(long / (46 * u))); for (let i = 0; i < cells; i++) { const a = (i + .16) / cells, b = (i + .94) / cells, x0 = s * (hub + a * (long - hub - 12 * u)), x1 = s * (hub + b * (long - hub - 12 * u)), y0 = top(Math.abs(x0) / long) + 3 * u, y1 = top(Math.abs(x1) / long) + 3 * u; if (y1 < -2 * u) web += `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}L${f(x1 - s * 3 * u)} ${f(1.2 * u)}L${f(x0)} ${f(1.2 * u)}Z`; }
  }
  put(beam, body, { ...line, fill: leaf }); put(beam, web, thin);
  const arcs = under.isConnected && foot - cy > 190 * u && Math.min(cx - free[0], free[1] - cx) > 44 * u, reach = Math.min(foot - cy - 62 * u, 430 * u), wide = Math.min(cx - free[0], free[1] - cx, 170 * u) - 14 * u;
  if (arcs) { // The hand, from the edge down to the arc.
    const t = 4 * u, tip = reach - 5 * u; beam.append(kit.shape('path', { class: 'pe-hand', fill: 'var(--accent)', d: `M${f(-t)} 0L${f(-t * .42)} ${f(tip - 44 * u)}L${f(-t * 1.7)} ${f(tip - 40 * u)}Q${f(-t * .5)} ${f(tip - 18 * u)} 0 ${f(tip)}Q${f(t * .5)} ${f(tip - 18 * u)} ${f(t * 1.7)} ${f(tip - 40 * u)}L${f(t * .42)} ${f(tip - 44 * u)}L${f(t)} 0Z` }));
  }
  let teeth = ''; const n = 28; for (let i = 0; i < n; i++) for (const [k, r] of [[0, hub * .9], [.18, hub], [.46, hub], [.64, hub * .9]]) { const a = (i + k) / n * Math.PI * 2; teeth += (teeth ? 'L' : 'M') + f(Math.cos(a) * r) + ' ' + f(Math.sin(a) * r); }
  put(beam, teeth + 'Z', { ...line, fill: leaf }); put(beam, ring(0, 0, hub * .74) + ring(0, 0, hub * .66), thin); beam.append(kit.shape('path', { d: ring(0, 0, hub * .34), fill: 'var(--accent)' }), kit.shape('path', { d: ring(0, 0, hub * .13), fill: leaf }));
  for (const s of [-1, 1]) { put(beam, ring(s * long, 0, 6.5 * u), { ...line, fill: leaf }); put(beam, ring(s * long, 0, 2 * u), { fill: 'currentColor', stroke: 'none' }); }
  g.append(beam); if (!arcs) return;
  // What stands still: a pillar with its foot, and the arc.
  const w = Math.max(10 * u, hub * .62), end = foot - 6 * u, back = kit.shape('svg', { class: 'pe-balance', width: 1, height: 1, 'data-long': f(reach), 'aria-hidden': 'true' }), base = Math.min(wide * .62, 92 * u); let shade = '', ticks = '', bold = '';
  put(back, `M${f(cx - w * .62)} ${f(cy + hub * .7)}L${f(cx - w)} ${f(end - 34 * u)}h${f(2 * w)}L${f(cx + w * .62)} ${f(cy + hub * .7)}Z`, { ...line, fill: leaf }); for (let y = cy + hub + 6 * u; y < end - 36 * u; y += 4 * u) { const q = w * (.62 + .38 * (y - cy) / (end - cy)); shade += `M${f(cx + q)} ${f(y)}h${f(-q * .5)}`; } put(back, shade, thin);
  for (const [i, k] of [[0, .5], [1, .78], [2, 1]].entries()) put(back, `M${f(cx - base * k[1])} ${f(end - (34 - 12 * i) * u)}h${f(2 * base * k[1])}v${f(12 * u)}h${f(-2 * base * k[1])}Z`, { ...line, fill: leaf }); let under3 = ''; for (let x = cx - base; x < cx + base - 5 * u; x += 5 * u) under3 += `M${f(x)} ${f(end + 6 * u)}l${f(5 * u)} ${f(-4 * u)}`; put(back, under3, thin);
  const most = Math.min(.42, Math.asin(Math.min(.95, wide / reach))), P = (r, a) => f(cx + r * Math.sin(a)) + ' ' + f(cy + r * Math.cos(a)), band = (r0, r1) => `M${P(r0, -most)}A${f(r0)} ${f(r0)} 0 0 0 ${P(r0, most)}L${P(r1, most)}A${f(r1)} ${f(r1)} 0 0 1 ${P(r1, -most)}Z`;
  put(back, band(reach, reach + 22 * u), { ...line, fill: leaf }); const step = Math.PI / 360; for (let i = -Math.floor(most / step); i <= most / step; i++) { const t = `M${P(reach, i * step)}L${P(reach + (i % 10 ? i % 5 ? 6 : 10 : 16) * u, i * step)}`; if (i % 10) ticks += t; else bold += t; } put(back, ticks, thin); put(back, bold, line);
  under.append(back);
}

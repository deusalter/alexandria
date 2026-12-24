/* Progressive Proof, the agents' memory: three pulls. What an agent is sure of is printed solid in its own ink, the letters left out;
   the ink runs out through its own screen towards what it is less sure of, dots for Claude Code, lines for Codex, crosses for
   Antigravity; what it only supposes stands on the bare sheet. The key plate lies a hair beside the ink, as on any first pull. */
export function minds(ground, { minds, add, defs, u }) {
  add(add(defs, 'filter', { id: 'pm-soft', x: '-20%', y: '-60%', width: '140%', height: '220%' }), 'feGaussianBlur', { stdDeviation: 6 * u });
  for (const m of minds) {
    const g = add(ground, 'g', { class: 'pm', 'data-agent': m.agent }), { sure, fair } = m.parts, x0 = sure[0], x1 = sure[2] - 10 * u, y0 = m.box[1] - 2 * u, y1 = m.box[3] + 2 * u, end = (fair ? fair[2] : x1 + 30 * u) - 6 * u;
    const mask = add(defs, 'mask', { id: 'pm-' + m.agent, maskUnits: 'userSpaceOnUse', x: x0, y: y0, width: end - x0, height: y1 - y0 }); add(mask, 'rect', { x: x0, y: y0, width: end - x0, height: y1 - y0, fill: '#fff' });
    for (const c of m.claims) if (c.part === 'fair') for (const l of c.lines) add(mask, 'rect', { x: l[0] - 12 * u, y: l[1] - 3 * u, width: l[2] - l[0] + 24 * u, height: l[3] - l[1] + 6 * u, fill: '#000', opacity: .98, filter: 'url(#pm-soft)' });
    const pitch = 9 * u; let d = '';
    for (let x = x1 - pitch, i = 0; x < end; x += pitch / 2, i++) for (let y = m.reach[0] + (i % 2 ? pitch / 2 : 0) + u; y < m.reach[1]; y += pitch) {
      const t = Math.max(0, (x - x1) / (end - x1)), s = pitch * .5 * (1 - t) ** .7; if (s < .5 * u) continue; const X = x.toFixed(1), Y = y.toFixed(1), f = (n) => n.toFixed(1);
      if (m.agent === 'claude') d += `M${f(x - s)} ${Y}a${f(s)} ${f(s)} 0 1 0 ${f(2 * s)} 0a${f(s)} ${f(s)} 0 1 0 ${f(-2 * s)} 0Z`;
      else if (m.agent === 'codex') d += `M${f(x - pitch / 2)} ${f(y + pitch / 2 + s * .5)}V${f(y + pitch / 2 - s * .5)}L${f(x + pitch / 2)} ${f(y - pitch / 2 - s * .5)}V${f(y - pitch / 2 + s * .5)}Z`;
      else { const k = s * .36; d += `M${f(x - s)} ${f(y - k)}h${f(s - k)}v${f(k - s)}h${f(2 * k)}v${f(s - k)}h${f(s - k)}v${f(2 * k)}h${f(k - s)}v${f(s - k)}h${f(-2 * k)}v${f(k - s)}h${f(k - s)}Z`; }
    }
    const clip = add(defs, 'clipPath', { id: 'pm-c-' + m.agent }); add(clip, 'rect', { x: x0, y: y0, width: end - x0, height: y1 - y0 });
    add(add(g, 'g', { 'clip-path': `url(#pm-c-${m.agent})` }), 'path', { d, class: 'pm-screen', mask: `url(#pm-${m.agent})` });
    add(g, 'rect', { x: x0, y: y0, width: x1 - x0, height: y1 - y0, class: 'pm-solid' });
    add(g, 'path', { d: `M${x0 + 4 * u} ${y0 - 3.5 * u}H${x1 + 4 * u}V${y1 - 3.5 * u}`, class: 'pm-key', 'stroke-width': 1.2 * u });
    for (const [x, y, a, b] of [[x0, y0, -1, -1], [x0, y1, -1, 1]]) add(g, 'path', { d: `M${x + a * 5 * u} ${y}h${a * 13 * u}M${x} ${y + b * 3 * u}v${b * 7 * u}`, class: 'pm-key', 'stroke-width': u });
    for (const c of m.claims) if (c.contested) add(g, 'rect', { x: c.words[0] - 14 * u, y: c.words[1] - 7 * u, width: c.words[2] - c.words[0] + 32 * u, height: c.words[3] - c.words[1] + 15 * u, class: 'pm-yours', 'stroke-width': 1.6 * u });
  }
}

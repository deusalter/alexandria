/* Lucubration, the agents' memory: light through three windows. What an agent is sure of stands where the light falls whole; what it is
   fairly sure of in the half-light beside it; what it only supposes in the dark. Claude Code's comes from the moon through panes, Codex's
   through a shutter, Antigravity's is the glow of phosphor. By day the same three fall as coloured shade. */
export function minds(ground, { minds, add, defs, wander, u }) {
  add(add(defs, 'filter', { id: 'um-half', x: '-20%', y: '-20%', width: '140%', height: '140%' }), 'feGaussianBlur', { stdDeviation: 11 * u }); add(add(defs, 'filter', { id: 'um-edge', x: '-5%', y: '-5%', width: '110%', height: '110%' }), 'feGaussianBlur', { stdDeviation: 1.3 * u });
  for (const m of minds) {
    const g = add(ground, 'g', { class: 'um', 'data-agent': m.agent }), { sure, fair } = m.parts, y0 = m.box[1] - 1 * u, y1 = m.box[3] + 1 * u, r = wander(m.seed * 23), slant = 26 * u;
    const cast = (a, b, c, d) => `M${a + slant} ${b}H${c + slant * .4}L${c - slant * .6} ${d}H${a}Z`, x0 = sure[0] - 6 * u, x1 = sure[2] - 8 * u;
    if (fair) add(g, 'path', { d: cast(x1 - 60 * u, fair[1] + (fair[3] - fair[1]) * .06, fair[2] - 6 * u, fair[3] - (fair[3] - fair[1]) * .06), class: 'um-half', filter: 'url(#um-half)' });
    const lit = add(defs, 'linearGradient', { id: 'um-' + m.agent, x1: 0, y1: 0, x2: 1, y2: .25 }); add(lit, 'stop', { offset: 0, class: 'um-near', 'data-agent': m.agent }); add(lit, 'stop', { offset: 1, class: 'um-far', 'data-agent': m.agent });
    add(g, 'path', { d: cast(x0 - 6 * u, y0 - 6 * u, x1 + 6 * u, y1 + 6 * u), class: 'um-halo', filter: 'url(#um-half)' });
    add(g, 'path', { d: cast(x0, y0, x1, y1), fill: `url(#um-${m.agent})`, filter: 'url(#um-edge)' });
    const clip = add(defs, 'clipPath', { id: 'um-c-' + m.agent }); add(clip, 'path', { d: cast(x0, y0, x1, y1) }); const inside = add(g, 'g', { 'clip-path': `url(#um-c-${m.agent})` }), high = y1 - y0;
    let d = '';
    if (m.agent === 'claude') { // the glazing bars
      for (const k of [.36, .7]) { const x = x0 + (x1 - x0) * k; d += `M${x + slant * .8} ${y0}L${x - slant * .2} ${y1}`; } for (const k of [.5]) d += `M${x0} ${y0 + high * k + 5 * u}L${x1 + slant} ${y0 + high * k - 9 * u}`;
      add(inside, 'path', { d, class: 'um-bar', 'stroke-width': 9 * u, filter: 'url(#um-edge)' });
    } else if (m.agent === 'codex') { for (let y = y0 + 6 * u; y < y1; y += 15 * u) d += `M${x0} ${y + 3 * u}L${x1 + slant} ${y - 6 * u}`; add(inside, 'path', { d, class: 'um-bar', 'stroke-width': 4 * u, filter: 'url(#um-edge)' }); }
    else { for (let i = 0; i < (x1 - x0) * high / (190 * u * u); i++) { const x = x0 + (x1 - x0 + slant) * (r(i * 1.37) * .5 + .5), y = y0 + high * (r(i * 2.91 + 7) * .5 + .5), s = (.6 + .9 * Math.abs(r(i * .7))) * u; d += `M${x.toFixed(1)} ${y.toFixed(1)}h${s.toFixed(1)}v${s.toFixed(1)}h${(-s).toFixed(1)}Z`; } add(inside, 'path', { d, class: 'um-grain' }); }
    for (const c of m.claims) if (c.contested) add(g, 'rect', { x: c.words[0] - 14 * u, y: c.words[1] - 7 * u, width: c.words[2] - c.words[0] + 32 * u, height: c.words[3] - c.words[1] + 15 * u, class: 'um-yours' });
  }
}

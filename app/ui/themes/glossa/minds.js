/* Glossa, the agents' memory: a disputation of three. What an agent is sure of is a rubric, a solid panel of its ink with its own sign cut
   large into it, ÷ for Claude Code, § for Codex, ‖ for Antigravity; what it is fairly sure of stands in a double frame; what it only
   supposes has a bracket in points. As on every page here, the heavier the line the surer the word. */
const SIGN = { claude: '÷', codex: '§' };

export function minds(ground, { minds, add, defs, u }) {
  for (const m of minds) {
    const g = add(ground, 'g', { class: 'gm', 'data-agent': m.agent }), { sure, fair } = m.parts, x0 = sure[0], x1 = sure[2] - 10 * u, y0 = m.box[1], y1 = m.box[3], high = y1 - y0;
    const box = (a, b, c, d, cls, wide) => add(g, 'rect', { x: a, y: b, width: c - a, height: d - b, class: cls, 'stroke-width': wide * u });
    box(x0, y0, x1, y1, 'gm-panel', 0); add(add(defs, 'clipPath', { id: 'gm-' + m.agent }), 'rect', { x: x0, y: y0, width: x1 - x0, height: high });
    const size = Math.min(high * 1.5, (x1 - x0) * 1.3), cutIn = add(g, 'g', { 'clip-path': `url(#gm-${m.agent})`, class: 'gm-sign' });
    if (m.agent === 'antigravity') for (const k of [.3, .17]) add(cutIn, 'rect', { x: x1 - size * k, y: y0, width: size * .05, height: high }); // two bars from edge to edge
    else add(cutIn, 'text', { x: x1 + size * .02, y: y0 + Math.min(high * .5, size * .4) + size * .33, 'font-size': size, 'text-anchor': 'end' }).textContent = SIGN[m.agent];
    box(x0 + 6 * u, y0 + 6 * u, x1 - 6 * u, y1 - 6 * u, 'gm-fine', 1.6); box(x0 + 10 * u, y0 + 10 * u, x1 - 10 * u, y1 - 10 * u, 'gm-fine', .7);
    const said = m.claims.filter((c) => c.part === 'fair');
    if (fair) { const a = Math.max(fair[1], Math.min(said[0].box[1] - 22 * u, y0 + high * .1)), b = Math.min(fair[3], Math.max(said.at(-1).box[3] + 22 * u, y1 - high * .1)); box(x1, a, fair[2] - 12 * u, b, 'gm-frame', 1.8); box(x1, a + 5 * u, fair[2] - 17 * u, b - 5 * u, 'gm-frame', .7); }
    for (const c of m.claims) {
      const [a, b, x, y] = c.words;
      if (c.contested) box(a - 14 * u, b - 7 * u, x + 18 * u, y + 8 * u, 'gm-yours', 1);
      else if (c.part === 'guess') add(g, 'path', { d: `M${a - 7 * u} ${b - 2 * u}H${a - 15 * u}V${y + 6 * u}H${a - 7 * u}`, class: 'gm-point', 'stroke-width': 1.6 * u, 'stroke-dasharray': `0 ${4.4 * u}` });
    }
  }
}

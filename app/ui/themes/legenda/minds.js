/* Legenda, the agents' memory: three fields of coloured pencil. What an agent is sure of has been gone over until the paper is full, and
   the letters are the paper left white; what it is fairly sure of has had one light pass; what it only supposes has a pencil's dots under
   it and nothing more. Rose madder leans one way, viridian the other, cadmium orange goes round in loops, as their strokes do elsewhere. */
export function minds(ground, { minds, add, defs, edge, wander, u }) {
  for (const m of minds) {
    const g = add(ground, 'g', { class: 'lm', 'data-agent': m.agent }), { sure, fair } = m.parts, y0 = m.box[1] - 1 * u, y1 = m.box[3] + 1 * u, r = wander(m.seed * 17), n = (v) => v.toFixed(1);
    /** Strokes laid side by side over a field, none of them quite as long as the last. */
    const pencil = (x0, x1, a, b, gap, lean, out, seed) => { let d = ''; const high = b - a; for (let x = x0 - Math.max(0, lean) * high, i = 0; x < x1 - Math.min(0, lean) * high; x += gap, i++) { const p = r(i * .71 + seed) * out, q = r(i * .93 + seed + 40) * out, t = r(i * .37 + seed) * gap * .7; d += `M${n(x + t - lean * p)} ${n(b + p)}L${n(x + lean * high + t + lean * q)} ${n(a - q)}`; } return d; };
    const x1 = sure[2] - 12 * u, solid = edge([sure[0] + 5 * u, y0 + 6 * u, x1, y1 - 6 * u], m.seed, { amp: 3.5 * u, step: 4 * u, skew: 4 * u });
    const lean = { claude: .34, codex: -.3, antigravity: .12 }[m.agent];
    if (fair) { const said = m.claims.filter((c) => c.part === 'fair'), a = Math.max(y0 + 8 * u, said[0].box[1] - 34 * u), b = Math.min(y1 - 8 * u, said.at(-1).box[3] + 34 * u); const id = `lm-f-${m.agent}`; add(add(defs, 'clipPath', { id }), 'path', { d: edge([x1 - 10 * u, a, fair[2] - 6 * u, b], m.seed + 5, { amp: 9 * u, step: 7 * u, skew: 9 * u }) }); add(add(g, 'g', { 'clip-path': `url(#${id})` }), 'path', { d: pencil(x1 - 40 * u, fair[2] + 40 * u, a, b, 5.4 * u, lean, 12 * u, 3), class: 'lm-light', 'stroke-width': 3 * u }); }
    add(g, 'path', { d: solid, class: 'lm-full' });
    const id = `lm-s-${m.agent}`; add(add(defs, 'clipPath', { id }), 'path', { d: edge([sure[0] - 3 * u, y0 - 2 * u, x1 + 8 * u, y1 + 2 * u], m.seed + 9, { amp: 8 * u, step: 5 * u, skew: 6 * u }) });
    const field = add(g, 'g', { 'clip-path': `url(#${id})` });
    add(field, 'path', { d: pencil(sure[0] - 60 * u, x1 + 60 * u, y0, y1, 4.6 * u, lean, 9 * u, 1), class: 'lm-over', 'stroke-width': 3.4 * u }); add(field, 'path', { d: pencil(sure[0] - 60 * u, x1 + 60 * u, y0, y1, 13 * u, lean * 1.25, 9 * u, 8), class: 'lm-bare', 'stroke-width': 1.1 * u });
    for (const c of m.claims) if (c.contested) add(g, 'path', { d: edge([c.words[0] - 14 * u, c.words[1] - 7 * u, c.words[2] + 20 * u, c.words[3] + 8 * u], m.seed * 13, { amp: 1.4 * u, step: 12 * u, skew: 4 * u }), class: 'lm-yours', 'stroke-width': 1.3 * u });
  }
}

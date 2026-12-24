/* Habitus, the agents' memory: three preparations under the lens. What an agent is sure of lies on the plate itself, beside its
   specimen: a radiolarian for Claude Code, a long diatom for Codex, a round one for Antigravity. What it is fairly sure of is a
   determination slip, cut as that agent cuts paper; what it only supposes is pencilled on the stone. */
const P = (n) => n.toFixed(1), ring = (x, y, r) => `M${P(x - r)} ${P(y)}a${P(r)} ${P(r)} 0 1 0 ${P(2 * r)} 0a${P(r)} ${P(r)} 0 1 0 ${P(-2 * r)} 0Z`;
const SPECIMEN = {
  claude(x, y, R, r) { // shells one in another, a lattice of pores, long spines
    let d = [1, .66, .3].map((k) => ring(x, y, R * k)).join('');
    for (let i = 0; i < 28; i++) { const a = i * Math.PI / 14, long = (i % 2 ? 1.12 : 1.42 + .12 * r(i)) * R; d += `M${P(x + Math.cos(a) * R * (i % 2 ? 1 : .3))} ${P(y + Math.sin(a) * R * (i % 2 ? 1 : .3))}L${P(x + Math.cos(a) * long)} ${P(y + Math.sin(a) * long)}`; for (const k of [.83, .74, .92]) d += ring(x + Math.cos(a + k) * R * k, y + Math.sin(a + k) * R * k, R * .036); }
    return d;
  },
  codex(x, y, R) { // a boat of glass, its ribs and its seam
    let d = `M${P(x - R * 1.7)} ${P(y)}C${P(x - R)} ${P(y - R * .95)} ${P(x + R)} ${P(y - R * .95)} ${P(x + R * 1.7)} ${P(y)}C${P(x + R)} ${P(y + R * .95)} ${P(x - R)} ${P(y + R * .95)} ${P(x - R * 1.7)} ${P(y)}ZM${P(x - R * 1.6)} ${P(y)}H${P(x - R * .16)}M${P(x + R * .16)} ${P(y)}H${P(x + R * 1.6)}${ring(x, y, R * .09)}`;
    for (let i = -22; i <= 22; i++) { const t = i / 23, h = R * .69 * (1 - Math.abs(t) ** 2.2), at = x + t * R * 1.62; if (h > R * .1) for (const s of [1, -1]) d += `M${P(at)} ${P(y + s * R * .12)}l${P(t * R * .1)} ${P(s * (h - R * .12))}`; }
    return d;
  },
  antigravity(x, y, R) { // a wheel of rows of points
    let d = [1, .94, .2].map((k) => ring(x, y, R * k)).join('');
    for (let i = 0; i < 40; i++) { const a = i * Math.PI / 20; for (let k = i % 2 ? .52 : .28; k < .9; k += .1) d += ring(x + Math.cos(a) * R * k, y + Math.sin(a) * R * k, R * .022); if (i % 5 === 0) d += `M${P(x + Math.cos(a) * R)} ${P(y + Math.sin(a) * R)}L${P(x + Math.cos(a) * R * 1.14)} ${P(y + Math.sin(a) * R * 1.14)}`; }
    return d;
  },
};
/** The shape an agent cuts: by scissors, torn along a perforation, or with one corner off. */
function cut(agent, [x0, y0, x1, y1], r, u) {
  if (agent === 'codex') { let d = `M${P(x0)} ${P(y0)}`; for (let x = x0; x < x1 - 9 * u; x += 9 * u) d += `h${4.5 * u}a${2.2 * u} ${2.2 * u} 0 0 0 ${4.5 * u} 0`; return `${d}L${P(x1)} ${P(y0)}L${P(x1 - 2 * u)} ${P(y1)}L${P(x0 + 1.5 * u)} ${P(y1 - 2 * u)}Z`; }
  if (agent === 'antigravity') return `M${P(x0)} ${P(y0)}H${P(x1 - 24 * u)}L${P(x1)} ${P(y0 + 24 * u)}V${P(y1)}H${P(x0)}Z`;
  const m = x0 + (x1 - x0) * (.55 + .1 * r(3)); return `M${P(x0 + 2 * u)} ${P(y0 + 3 * u)}L${P(m)} ${P(y0 - 2 * u)}L${P(x1)} ${P(y0 + 4 * u)}L${P(x1 - 5 * u)} ${P(y1 - 2 * u)}L${P(m - 60 * u)} ${P(y1 + 2 * u)}L${P(x0)} ${P(y1 - 4 * u)}Z`;
}

export function minds(ground, { minds, add, defs, wander, u }) {
  for (const m of minds) {
    const g = add(ground, 'g', { class: 'hm', 'data-agent': m.agent }), { sure } = m.parts, r = wander(m.seed * 5), y0 = m.box[1] - 1 * u, y1 = m.box[3] + 1 * u, high = y1 - y0, x1 = sure[2] - 10 * u;
    const lay = (d, cls) => { add(g, 'path', { d, class: 'hm-edge', transform: `translate(${1.4 * u} ${2.4 * u})` }); add(g, 'path', { d, class: cls }); }, plate = cut(m.agent, [sure[0], y0, x1, y1], r, u);
    lay(plate, 'hm-plate'); add(add(defs, 'clipPath', { id: 'hm-' + m.agent }), 'path', { d: plate });
    const said = m.claims.filter((c) => c.part === 'sure'), R0 = Math.min(high * .46, 150 * u), beside = said.length > 0 || x1 - sure[0] > R0 * 4, R = R0 * (beside ? .92 : .8), at = beside ? x1 - R * .5 : (sure[0] + x1) / 2, clear = beside && said.length < 2 && said.every((c) => c.words[2] < at - R * .4), inside = add(g, 'g', { 'clip-path': `url(#hm-${m.agent})` });
    add(inside, 'path', { d: SPECIMEN[m.agent](at, beside ? y0 + Math.min(high * .5, R * 1.35) : (y0 + y1) / 2, R, r), class: 'hm-form' + (clear ? '' : ' hm-behind'), 'stroke-width': 1.15 * u });
    for (const c of m.claims) {
      const [a, b, x, y] = c.words;
      if (c.contested) { add(g, 'rect', { x: a - 14 * u, y: b - 7 * u, width: x - a + 32 * u, height: y - b + 15 * u, class: 'hm-yours' }); }
      else if (c.part === 'fair') { lay(cut(m.agent, [a - 18 * u, b - 15 * u, c.box[2] + 16 * u, y + 15 * u], r, u), 'hm-slip'); add(g, 'circle', { cx: a - 8 * u, cy: b - 6 * u, r: 3.6 * u, class: 'hm-pin' }); }
    }
  }
}

/* Fair Sheet, the agents' memory: three islands. What an agent is sure of is surveyed land; what it is fairly sure of stands in the
   shallows that dry before it; what it only supposes is out in open water, in the dotted ring of a danger nobody has seen. The coast is
   pecked, dotted or dash-dotted as that agent's lines are everywhere in this theme. */
const LINE = { claude: [7, 4], codex: [1.4, 4], antigravity: [8, 3.4, 1.4, 3.4] };

export function minds(ground, { minds, add, defs, edge, wander, u }) {
  const sea = [add(ground, 'g', {}), add(ground, 'g', {})]; // one water round all three
  for (const m of minds) {
    const g = add(ground, 'g', { class: 'fm', 'data-agent': m.agent }), { sure, fair } = m.parts, y0 = m.box[1] + 5 * u, y1 = m.box[3] - 5 * u, r = wander(m.seed * 7);
    const land = edge([sure[0] + 2 * u, y0, sure[2] - 16 * u, y1], m.seed * 3 + 1, { amp: 12 * u, step: 3 * u, skew: 12 * u });
    const flat = fair && edge([sure[2] - 90 * u, Math.max(y0 + 6 * u, fair[1]), fair[2] - 14 * u, Math.min(y1 - 6 * u, fair[3])], m.seed * 5 + 2, { amp: 15 * u, step: 6 * u, skew: 14 * u });
    [[40, 'fm-deep'], [20, 'fm-shoal']].forEach(([wide, cls], i) => { for (const d of [flat, land]) if (d) add(sea[i], 'path', { d, class: cls, 'stroke-width': wide * u }); });
    if (flat) add(g, 'path', { d: flat, class: 'fm-flat', 'stroke-width': 1.2 * u, 'stroke-dasharray': `${1.2 * u} ${4 * u}` });
    add(g, 'path', { d: land, class: 'fm-land' });
    const clip = add(defs, 'clipPath', { id: 'fm-' + m.agent }); add(clip, 'path', { d: land });
    // the height of the land, in hachures along its far side
    let d = ''; const x1 = sure[2] - 40 * u, hy = y0 + (y1 - y0) * .5; const bare = (x, y) => !m.claims.some((c) => c.part === 'sure' && x > c.words[0] - 14 * u && x < c.words[2] + 14 * u && y > c.words[1] - 40 * u && y < c.words[3] + 12 * u);
    if (m.claims.filter((c) => c.part === 'sure').length === 1) for (let a = -1.35; a < 1.35; a += .11) { const R = (y1 - y0) * (.36 + .05 * r(a * 5)), X = x1 - R * 1.02, c = Math.cos(a), s = Math.sin(a); if (bare(X + c * R, hy + s * R)) d += `M${X + c * R} ${hy + s * R}l${c * (9 + 5 * r(a * 9)) * u} ${s * (9 + 5 * r(a * 9)) * u}`; }
    add(add(g, 'g', { 'clip-path': `url(#fm-${m.agent})` }), 'path', { d, class: 'fm-hach', 'stroke-width': 1.1 * u });
    add(g, 'path', { d: land, class: 'fm-coast', 'stroke-width': 1.7 * u, 'stroke-dasharray': LINE[m.agent].map((n) => n * u).join(' ') });
    const said = m.claims.filter((c) => c.part === 'guess'), many = said.length > 3; // many dangers lie inside one line
    if (many) add(g, 'path', { d: edge([Math.min(...said.map((c) => c.words[0])) - 14 * u, Math.min(...said.map((c) => c.words[1])) - 10 * u, Math.max(...said.map((c) => c.words[2])) + 14 * u, (m.parts.guess[1] + m.parts.guess[3] + m.el.querySelector('[data-part=guess] > .vz-in').offsetHeight) / 2 + 10 * u], m.seed * 19, { amp: 5 * u, step: 14 * u, skew: 4 * u }), class: 'fm-danger', 'stroke-width': 1.5 * u, 'stroke-dasharray': `0 ${5 * u}` });
    for (const c of m.claims) {
      const [a, b, x, y] = c.words;
      if (c.contested) add(g, 'path', { d: edge([a - 14 * u, b - 8 * u, x + 22 * u, y + 8 * u], m.seed * 11, { amp: u, step: 20 * u }), class: 'fm-yours', 'stroke-width': u });
      else if (c.part === 'guess' && !many) { const cx = (a + x) / 2, cy = (b + y) / 2, rx = (x - a) / 2 + 20 * u, ry = (y - b) / 2 + 13 * u; add(g, 'path', { d: `M${cx - rx} ${cy}C${cx - rx} ${cy - ry * 1.25} ${cx - rx * .4} ${cy - ry} ${cx} ${cy - ry}S${cx + rx} ${cy - ry * 1.25} ${cx + rx} ${cy}S${cx + rx * .4} ${cy + ry} ${cx} ${cy + ry}S${cx - rx} ${cy + ry * 1.25} ${cx - rx} ${cy}Z`, class: 'fm-danger', 'stroke-width': 1.5 * u, 'stroke-dasharray': `0 ${5 * u}` }); }
    }
  }
}

/* Paper Engine, the agents' memory: three dials. What an agent is sure of lies inside the limb, on its own tincture, hatched as an
   engraver writes colour: lines for azure, points for gold, slanting lines for green. What it is fairly sure of lies on the next ring;
   what it only supposes is beyond the last one, which is pecked, for nothing has been measured there. */
export function minds(ground, { minds, add, defs, u }) {
  const hatch = { claude: [3.4, 'M0 .6H3.4'], codex: [6, 'M1.5 1.5h.01M4.5 4.5h.01'], antigravity: [4.6, 'M0 4.6L4.6 0M-1 1L1 -1M3.6 5.6L5.6 3.6'] };
  for (const [name, [size, d]] of Object.entries(hatch)) for (const kind of ['dense', 'open']) { const k = (kind === 'dense' ? 1 : 1.9) * u, p = add(defs, 'pattern', { id: `em-${name}-${kind}`, width: size, height: size, patternUnits: 'userSpaceOnUse', patternTransform: `scale(${k})` }); add(p, 'path', { d, class: `em-h em-${kind}`, 'data-agent': name, 'stroke-width': (name === 'codex' ? 1.5 : .8), 'stroke-linecap': 'round' }); }
  for (const m of minds) {
    const g = add(ground, 'g', { class: 'em', 'data-agent': m.agent }), { sure, fair } = m.parts, x0 = sure[0], y0 = m.box[1] + 1 * u, y1 = m.box[3] - 1 * u, mid = (y0 + y1) / 2, high = y1 - y0;
    // rings about one middle, far to the left, so that every edge on the right is an arc of the same dial
    const rim = sure[2] - 2 * u, R = Math.max(high * 1.9, (rim - x0) * .82), cx = rim - R, arc = (r, a = y0, b = y1) => { const X = (y) => cx + Math.sqrt(Math.max(0, r * r - (y - mid) ** 2)); return { d: `M${X(a)} ${a}A${r} ${r} 0 0 1 ${X(b)} ${b}`, X }; };
    const field = (r) => { const { d, X } = arc(r); return `M${x0} ${y0}H${X(y0)}${d.slice(d.indexOf('A'))}H${x0}Z`; };
    const past = add(add(defs, 'clipPath', { id: 'em-past-' + m.agent }), 'rect', { x: x0, y: Math.max(y0, m.reach[0]), width: 9999, height: Math.min(y1, m.reach[1]) - Math.max(y0, m.reach[0]) }) && add(g, 'g', { 'clip-path': `url(#em-past-${m.agent})` });
    if (fair) { const g = past, r = fair[2] - 12 * u - cx; add(g, 'path', { d: field(r), class: 'em-paper' }); add(g, 'path', { d: field(r), fill: `url(#em-${m.agent}-open)`, opacity: .5 }); add(g, 'path', { d: arc(r).d, class: 'em-line', 'stroke-width': 1.6 * u }); add(g, 'path', { d: arc(r - 5 * u).d, class: 'em-line', 'stroke-width': .7 * u }); for (const c of m.claims) if (c.part === 'fair') add(g, 'rect', { x: c.words[0] - 12 * u, y: c.words[1] - 5 * u, width: c.words[2] - c.words[0] + 22 * u, height: c.words[3] - c.words[1] + 11 * u, class: 'em-paper' }); }
    add(g, 'path', { d: field(R), class: 'em-field' }); add(g, 'path', { d: field(R), fill: `url(#em-${m.agent}-dense)` });
    add(g, 'path', { d: arc(R - 15 * u).d, class: 'em-inner', 'stroke-width': .9 * u });
    let ticks = ''; const most = Math.asin(Math.min(.999, high / 2 / R)); for (let i = 0, a = -most; a < most; a += 5.2 * u / R, i++) { const long = (i % 10 ? i % 5 ? 5 : 8 : 14) * u, c = Math.cos(a), s = Math.sin(a); if (Math.abs(R * s) > high / 2 - u) continue; ticks += `M${cx + (R - long) * c} ${mid + (R - long) * s}L${cx + R * c} ${mid + R * s}`; }
    add(g, 'path', { d: ticks, class: 'em-inner', 'stroke-width': .9 * u });
    const far = (fair ? fair[2] : sure[2]) + 8 * u - cx; add(past, 'path', { d: arc(far).d, class: 'em-line', 'stroke-width': 1.1 * u, 'stroke-dasharray': `${5 * u} ${4 * u}` });
    for (const c of m.claims) if (c.contested) add(g, 'rect', { x: c.words[0] - 14 * u, y: c.words[1] - 7 * u, width: c.words[2] - c.words[0] + 32 * u, height: c.words[3] - c.words[1] + 15 * u, class: 'em-yours', 'stroke-width': u });
  }
}

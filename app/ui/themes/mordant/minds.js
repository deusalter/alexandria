/* Mordant, the agents' memory: the baths. Each mind is a sheet torn from a dyed one. What an agent is sure of lies where the dye took
   whole, in letters the dye never reached; what it is fairly sure of on a sheet from the second bath, pale; what it only supposes
   on the bare paper beside them. Stippled for Claude Code, ruled for Codex, blotted for Antigravity, as everywhere in this theme. */
const TEAR = { claude: { amp: 7, step: 5, skew: 7 }, codex: { amp: 3.4, step: 3, skew: 5 }, antigravity: { amp: 8, step: 8, skew: 8 } };

export function minds(ground, { minds, shape, edge, u, light }) {
  const night = light === 'night', defs = shape('defs'), add = (to, tag, attrs) => { const e = shape(tag, attrs); to.append(e); return e; };
  ground.append(defs);
  const grain = add(defs, 'filter', { id: 'mm-dye', x: '-2%', y: '-2%', width: '104%', height: '104%' });
  add(grain, 'feTurbulence', { type: 'fractalNoise', baseFrequency: `${.006 / u} ${.011 / u}`, numOctaves: 5, seed: 7, result: 'n' });
  add(grain, 'feColorMatrix', { in: 'n', values: '0 0 0 0 0  0 0 0 0 0  0 0 0 0 .04  1.1 0 0 0 -.42', result: 'm' });
  add(grain, 'feComposite', { in: 'm', in2: 'SourceAlpha', operator: 'in', result: 'c' });
  const merge = add(grain, 'feMerge', {}); add(merge, 'feMergeNode', { in: 'SourceGraphic' }); add(merge, 'feMergeNode', { in: 'c' });
  const pool = add(defs, 'filter', { id: 'mm-pool', x: '-5%', y: '-20%', width: '110%', height: '140%' }); add(pool, 'feGaussianBlur', { stdDeviation: 9 * u });
  const lift = add(defs, 'filter', { id: 'mm-lift', x: '-5%', y: '-20%', width: '110%', height: '140%' }); add(lift, 'feDropShadow', { dx: 0, dy: 1.5 * u, stdDeviation: 2.2 * u, 'flood-color': night ? '#000' : '#3b2416', 'flood-opacity': night ? .7 : .3 });
  const weave = { claude: [4, (p) => add(p, 'circle', { cx: 1, cy: 1, r: .75 })], codex: [4, (p) => add(p, 'rect', { width: 4, height: 1 })], antigravity: [9, (p) => { add(p, 'circle', { cx: 2, cy: 3, r: 1.2 }); add(p, 'circle', { cx: 6.5, cy: 7, r: .8 }); }] };
  for (const [name, [size, dot]] of Object.entries(weave)) { const p = add(defs, 'pattern', { id: 'mm-' + name, width: size, height: size, patternUnits: 'userSpaceOnUse', patternTransform: `scale(${u})`, fill: '#fff' }); dot(p); }

  for (const m of minds) {
    const t = TEAR[m.agent], tear = { amp: t.amp * u, step: t.step * u, skew: t.skew * u }, g = add(ground, 'g', { class: 'mm', 'data-agent': m.agent }), [, top, , foot] = m.box;
    const sheet = (box, seed, cls) => {
      const d = edge(box, seed, tear), s = add(g, 'g', { filter: 'url(#mm-lift)' }), clip = `mm-c-${m.agent}-${cls}`; // the white of the paper shows where it was torn
      add(s, 'path', { d: edge(box.map((v, i) => v + (i < 2 ? -2.6 : 2.6) * u), seed + .02, { ...tear, amp: tear.amp * .9 }), class: 'mm-lip' });
      add(s, 'path', { d, class: cls, ...(cls === 'mm-deep' && { filter: 'url(#mm-dye)' }) });
      add(add(defs, 'clipPath', { id: clip }), 'path', { d });
      add(g, 'path', { d, class: 'mm-pool ' + cls, filter: 'url(#mm-pool)', 'clip-path': `url(#${clip})`, 'stroke-width': 16 * u });
      if (cls === 'mm-deep') add(g, 'path', { d, fill: `url(#mm-${m.agent})`, opacity: night ? .06 : .1 });
    };
    const { sure, fair } = m.parts, high = foot - top;
    if (fair) { // no higher than its words want: the second sheet is tucked under the first
      const said = m.claims.filter((c) => c.part === 'fair'), over = 46 * u + high * .03;
      sheet([fair[0] - 26 * u, Math.max(fair[1] + high * .045, said[0].box[1] - over), fair[2] - 2 * u, Math.min(fair[3] - high * .06, said.at(-1).box[3] + over)], m.seed + 11, 'mm-pale');
    }
    sheet([sure[0], top - 5 * u, sure[2] - 6 * u, foot + 5 * u], m.seed + 3, 'mm-deep');
    m.claims.forEach((c, i) => { if (c.contested) add(add(g, 'g', { filter: 'url(#mm-lift)' }), 'path', { d: edge([c.words[0] - 15 * u, c.words[1] - 8 * u, c.words[2] + 26 * u, c.words[3] + 8 * u], m.seed * 9 + i, { amp: 4 * u, step: 5 * u, skew: 5 * u }), class: 'mm-yours' }); });
  }
}

/* Zwischenraum, the agents' memory: the negative file. What an agent is sure of is a large glass plate, lit from behind; what it is fairly
   sure of are smaller sheets of film beside it; what it only supposes is marked on the cloth where a print might come. The code cut in the
   top edge says whose it is: one V for Claude Code, two squares for Codex, three rounds for Antigravity. */
const NOTCH = {
  claude: (x, y, s) => `M${x} ${y}h${2 * s}l${-s} ${1.15 * s}Z`,
  codex: (x, y, s) => [0, 1.5].map((k) => `M${x + k * s} ${y}h${.9 * s}v${.95 * s}h${-.9 * s}Z`).join(''),
  antigravity: (x, y, s) => [0, 1.35, 2.7].map((k) => `M${x + k * s} ${y}h${s}a${s / 2} ${s / 2} 0 0 1 ${-s} 0Z`).join(''),
};

export function minds(ground, { minds, shape, u }) {
  const defs = shape('defs'), add = (to, tag, attrs) => { const e = shape(tag, attrs); to.append(e); return e; }; ground.append(defs);
  const grain = add(defs, 'filter', { id: 'zm-grain', x: 0, y: 0, width: '100%', height: '100%' });
  add(grain, 'feTurbulence', { type: 'fractalNoise', baseFrequency: .8 / u, numOctaves: 2, seed: 3 }); add(grain, 'feColorMatrix', { values: '0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 .22 -.05' }); add(grain, 'feComposite', { in2: 'SourceAlpha', operator: 'in' });
  for (const m of minds) {
    const g = add(ground, 'g', { class: 'zm', 'data-agent': m.agent }), [, top, , foot] = m.box, { sure } = m.parts, light = add(defs, 'radialGradient', { id: 'zm-' + m.agent, cx: '34%', cy: '42%', r: '85%' });
    add(light, 'stop', { offset: 0, class: 'zm-lit', 'data-agent': m.agent }); add(light, 'stop', { offset: 1, class: 'zm-dim', 'data-agent': m.agent });
    const film = ([x0, y0, x1, y1], size, cls) => { // a sheet: the clear rebate round it, the picture in it, the code in its edge
      const rim = size * .42, w = x1 - x0, h = y1 - y0;
      add(g, 'rect', { x: x0, y: y0, width: w, height: h, class: 'zm-rebate ' + cls });
      const pic = { x: x0 + rim, y: y0 + size, width: w - 2 * rim, height: h - size - rim };
      add(g, 'rect', { ...pic, fill: `url(#zm-${m.agent})`, class: 'zm-pic ' + cls }); if (cls === 'large') add(g, 'rect', { ...pic, filter: 'url(#zm-grain)', opacity: .5 });
      add(g, 'path', { d: NOTCH[m.agent](x0 + size * 1.1, y0 - .5, size * .72), class: 'zm-cut' });
    };
    film([sure[0], top - 2 * u, sure[2] - 8 * u, foot + 2 * u], 18 * u, 'large');
    for (const c of m.claims) {
      const [a, b, x, y] = c.words;
      if (c.contested) { add(g, 'rect', { x: a - 14 * u, y: b - 8 * u, width: x - a + 34 * u, height: y - b + 16 * u, class: 'zm-yours' }); add(g, 'circle', { cx: x + 8 * u, cy: b + 3 * u, r: 3.4 * u, class: 'zm-pin' }); }
      else if (c.part === 'fair') film([c.box[0] - 16 * u, b - 24 * u, c.box[2] + 14 * u, y + 13 * u], 11 * u, 'small');
      else if (c.part === 'guess') { const l = 9 * u, [p, q, s, t] = [a - 11 * u, b - 7 * u, x + 11 * u, y + 9 * u]; add(g, 'path', { d: `M${p} ${q + l}V${q}H${p + l}M${s} ${t - l}V${t}H${s - l}`, class: 'zm-place', 'stroke-width': 1.3 * u }); }
    }
  }
}

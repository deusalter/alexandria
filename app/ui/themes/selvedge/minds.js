/* Selvedge, the agents' memory: three lengths of cloth on the loom. What an agent is sure of is woven close, in letters left undyed;
   what it is fairly sure of stands where the weft is still open; what it only supposes hangs by one loose thread each. Claude Code
   weaves a basket, Codex a twill in steps, Antigravity a herringbone: the stitches it has everywhere in this theme. */
const WEAVE = {
  claude: [16, 'M0 2.5H8M0 5.5H8M8 10.5H16M8 13.5H16', 'M10.5 0V8M13.5 0V8M2.5 8V16M5.5 8V16'],
  codex: [12, 'M0 1.5H6M3 4.5H9M6 7.5H12M9 10.5H12M0 10.5H3', 'M7.5 0V3M10.5 3V6M1.5 6V9M4.5 9V12'],
  antigravity: [24, 'M0 12L6 0M4 12L10 0M8 12L12 4M16 12L12 4M20 12L14 0M24 12L18 0', 'M0 4L2 0M22 0L24 4'],
};

export function minds(ground, { minds, add, defs, wander, u }) {
  for (const [name, [size, weft, warp]] of Object.entries(WEAVE)) {
    const p = add(defs, 'pattern', { id: 'sm-' + name, width: size, height: name === 'antigravity' ? size / 2 : size, patternUnits: 'userSpaceOnUse', patternTransform: `scale(${(name === 'antigravity' ? .7 : .62) * u})` });
    add(p, 'path', { d: weft, class: 'sm-weft' }); add(p, 'path', { d: warp, class: 'sm-warp' });
  }
  add(add(defs, 'filter', { id: 'sm-soft', x: '-20%', y: '-60%', width: '140%', height: '220%' }), 'feGaussianBlur', { stdDeviation: 7 * u });
  for (const m of minds) {
    const g = add(ground, 'g', { class: 'sm', 'data-agent': m.agent }), r = wander(m.seed * 13), [, top, , foot] = m.box, { sure, fair, guess } = m.parts;
    const x0 = sure[0], y0 = top - 3 * u, y1 = foot + 3 * u, close = sure[2] - 4 * u, open = fair ? fair[2] - 14 * u : close;
    // the threads are thin where words stand on them
    const thin = add(defs, 'mask', { id: 'sm-thin-' + m.agent, maskUnits: 'userSpaceOnUse', x: 0, y: y0 - 20 * u, width: open + 200 * u, height: y1 - y0 + 40 * u }); add(thin, 'rect', { x: 0, y: y0 - 20 * u, width: open + 200 * u, height: y1 - y0 + 40 * u, fill: '#fff' });
    for (const c of m.claims) if (c.part === 'fair') for (const l of c.lines) add(thin, 'rect', { x: l[0] - 12 * u, y: l[1], width: l[2] - l[0] + 24 * u, height: l[3] - l[1], fill: '#000', opacity: .74, filter: 'url(#sm-soft)' });
    const threads = add(g, 'g', { mask: `url(#sm-thin-${m.agent})` });
    /* the warp runs on past the cloth: drawn first, so that it comes out from under it */
    const gap = 5 * u, ends = []; let d = '';
    for (let y = y0 + 5 * u, i = 0; y < y1 - 3 * u; y += gap, i++) {
      if (y < m.reach[0] - 3 * u || y > m.reach[1]) { const far = close + (5 + 9 * Math.abs(r(i * .83))) * u; ends.push([far, y, close]); d += `M${close - 4 * u} ${y.toFixed(1)}H${far.toFixed(1)}`; continue; }
      const far = open + (8 + 26 * Math.abs(r(i * .83)) + 12 * Math.abs(r(i * 3.1))) * u, sag = r(i * .37 + 5) * 7 * u; ends.push([far, y + sag, open - 20 * u]);
      d += `M${close - 4 * u} ${y.toFixed(1)}H${(open - 26 * u).toFixed(1)}Q${open} ${y.toFixed(1)} ${far.toFixed(1)} ${(y + sag).toFixed(1)}`;
    }
    add(threads, 'path', { d, class: 'sm-ends', 'stroke-width': 1.5 * u });
    if (fair) { // a pick of weft here and there, further and further apart
      let w = ''; for (let x = close + 6 * u, n = 0; x < open - 20 * u; x += (5 + n++ * 1.15) * u) w += `M${x.toFixed(1)} ${(m.reach[0] + (3 * Math.abs(r(n)) - 1) * u).toFixed(1)}Q${(x + r(n * 1.7) * 5 * u).toFixed(1)} ${(m.reach[0] + m.reach[1]) / 2} ${(x + r(n * .9) * 2 * u).toFixed(1)} ${(m.reach[1] + (1 - 3 * Math.abs(r(n + 9))) * u).toFixed(1)}`;
      add(threads, 'path', { d: w, class: 'sm-picks', 'stroke-width': 1.3 * u });
    }
    // a guess hangs by one thread
    for (const c of m.claims) if (c.part === 'guess' && c.box[0] < guess[0] + (guess[2] - guess[0]) * .4) {
      const y = c.lines[0][3] + 2 * u, from = ends.reduce((a, b) => (Math.abs(b[1] - y) < Math.abs(a[1] - y) ? b : a), ends[0]);
      add(g, 'path', { d: `M${from[2]} ${from[1]}C${from[0] + 10 * u} ${from[1] - 4 * u} ${(from[0] + c.lines[0][0]) / 2} ${y + 26 * u} ${c.lines[0][0]} ${y}`, class: 'sm-thread', 'stroke-width': 1.5 * u });
    }
    // the cloth itself, between its two selvedges
    const cloth = { x: x0, y: y0, width: close - x0, height: y1 - y0 };
    add(g, 'rect', { ...cloth, class: 'sm-cloth' }); add(g, 'rect', { ...cloth, fill: `url(#sm-${m.agent})` });
    for (const [y, on] of [[y0, 1], [y1, -1]]) for (const [at, wide, cls] of [[0, 5, 'sm-band'], [6.5, 2.5, 'sm-gold'], [10.5, 1.5, 'sm-band']]) add(g, 'rect', { x: x0, y: on > 0 ? y + at * u : y - (at + wide) * u, width: close - x0, height: wide * u, class: cls });
    add(g, 'path', { d: `M${close} ${y0}V${y1}`, class: 'sm-last', 'stroke-width': 2.4 * u });
    for (const c of m.claims) if (c.contested) { // your patch, sewn on
      const [a, b, x, y] = c.words, p = { x: a - 14 * u, y: b - 7 * u, width: x - a + 34 * u, height: y - b + 15 * u };
      add(g, 'rect', { ...p, class: 'sm-patch' }); add(g, 'rect', { x: p.x + 4 * u, y: p.y + 4 * u, width: p.width - 8 * u, height: p.height - 8 * u, class: 'sm-sewn', 'stroke-width': 1.5 * u, 'stroke-dasharray': `${6 * u} ${4 * u}` });
    }
  }
}

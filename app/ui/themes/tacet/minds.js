/* Tacet, the agents' memory: a score for three. Each part begins as one full field of its colour, loud, with what the agent is sure of;
   its five lines draw together from there as a hairpin does, softer and softer, over what it is fairly sure of and to what it only
   supposes. The mark over each part is how it is played: a slur, dots, a glissando. */
export function minds(ground, { minds, add, u }) {
  for (const m of minds) {
    const g = add(ground, 'g', { class: 'tm', 'data-agent': m.agent }), { sure, fair, guess } = m.parts, x0 = sure[0], x1 = sure[2] - 8 * u, y0 = m.box[1] + 2 * u, y1 = m.box[3] - 2 * u, mid = (y0 + y1) / 2;
    const end = guess[0] - 22 * u, last = fair ? Math.max(.5, ...m.claims.filter((c) => c.part === 'fair').map((c) => 1.08 * Math.max(mid - c.box[1], c.box[3] - mid) / ((y1 - y0) / 2))) : .4, at = (x) => 1 - (1 - Math.min(.96, last)) * (x - x1) / (end - x1); // how wide the hairpin still is
    const half = (y1 - y0) / 2, line = (k) => `M${x1} ${mid + k * half}L${end} ${mid + k * half * at(end)}`;
    add(g, 'path', { d: `M${x1} ${y0}L${end} ${mid - half * at(end)}V${mid + half * at(end)}L${x1} ${y1}Z`, class: 'tm-pin' });
    add(g, 'path', { d: [-.5, 0, .5].map(line).join(''), class: 'tm-inner', 'stroke-width': u });
    add(g, 'path', { d: line(-1) + line(1), class: 'tm-line', 'stroke-width': 2 * u });
    add(g, 'rect', { x: x0, y: y0, width: x1 - x0, height: y1 - y0, class: 'tm-loud' });
    add(g, 'rect', { x: x0, y: y0, width: 5 * u, height: y1 - y0, class: 'tm-bar' }); add(g, 'rect', { x: x0 + 9 * u, y: y0, width: 1.4 * u, height: y1 - y0, class: 'tm-bar' });
    const a = x1 - Math.min(190 * u, (x1 - x0) * .4), b = x1 - 16 * u, y = y0 + 20 * u;
    if (m.agent === 'claude') add(g, 'path', { d: `M${a} ${y + 5 * u}Q${(a + b) / 2} ${y - 15 * u} ${b} ${y + 5 * u}Q${(a + b) / 2} ${y - 9 * u} ${a} ${y + 5 * u}Z`, class: 'tm-play' });
    else if (m.agent === 'codex') for (let x = b; x > a; x -= 17 * u) add(g, 'circle', { cx: x, cy: y, r: 2.8 * u, class: 'tm-play' });
    else { let d = `M${a} ${y}`; for (let x = a, i = 0; x < b - 4 * u; x += 10 * u, i++) d += `q${5 * u} ${(i % 2 ? 9 : -9) * u} ${10 * u} 0`; add(g, 'path', { d, class: 'tm-wave', 'stroke-width': 2.4 * u }); }
    for (const c of m.claims) if (c.contested) add(g, 'rect', { x: c.words[0] - 14 * u, y: c.words[1] - 7 * u, width: c.words[2] - c.words[0] + 32 * u, height: c.words[3] - c.words[1] + 15 * u, class: 'tm-yours' });
    if (fair) for (const c of m.claims) if (c.part === 'fair' && !c.contested) add(g, 'ellipse', { cx: c.lines[0][0] - 15 * u, cy: (c.lines[0][1] + c.lines[0][3]) / 2 + 2 * u, rx: 7 * u, ry: 5 * u, transform: `rotate(-20 ${c.lines[0][0] - 15 * u} ${(c.lines[0][1] + c.lines[0][3]) / 2 + 2 * u})`, class: 'tm-note' });
  }
}

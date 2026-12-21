import fs from 'fs';
let f = 'js/app.js', s = fs.readFileSync(f, 'utf8');
const rep = (a, b) => { if (!s.includes(a)) throw new Error(a); s = s.split(a).join(b); };
rep(`    for (const r of el.getClientRects()) {
      if (r.width < 2 || r.height < 2 || r.bottom < -40 || r.top > H + 40 || r.right < -40 || r.left > W + 40) continue;
      const big = r.height > 60;   // whole paragraphs: a little more air
      rs.push([r.left - (big ? 14 : 9), r.top - (big ? 8 : 5), r.width + (big ? 28 : 18), r.height + (big ? 16 : 10)]);
    }`,
`    // the burnish follows the lines themselves (ragged right, a gap between paragraphs), not the box they sit in
    const box = el.getBoundingClientRect();
    if (box.bottom < -40 || box.top > H + 40 || box.right < -40 || box.left > W + 40) continue;
    let lines;
    if (box.height > 40 && !el.matches('button, canvas, svg, #chart')) { wellRange.selectNodeContents(el); lines = wellRange.getClientRects(); } else lines = [box];
    for (const r of lines) {
      if (r.width < 2 || r.height < 2 || r.bottom < -40 || r.top > H + 40) continue;
      rs.push([r.left - 8, r.top - 3, r.width + 16, r.height + 6]);
    }`);
rep(`let wellEls = null,`, `const wellRange = document.createRange();\nlet wellEls = null,`);
rep(`[[-1, 9], [0, 4], [1, 14]].forEach(([k, w], j) => out.push({ x: cx + k * 64 * Math.sin(-a) + 40, y: cy + k * 64 * Math.cos(a) - 20, rx: L, ry: w, i: (j === 1 ? 1.4 : 1.1) * live, kind: 'slit', a }));`,
`// three slits, as in its seal: blades crossing the open plate just above and below what it says
      [[r.top - 34, 5], [r.bottom + 30, 9], [r.bottom + 58, 3]].forEach(([y, w], j) => out.push({ x: r.left + r.width * .5, y, rx: Math.max(W * .55, r.width * 1.6), ry: w, i: 2.0 * live, kind: 'slit', a: -0.07 + j * 0.02 }));`);
fs.writeFileSync(f, s);

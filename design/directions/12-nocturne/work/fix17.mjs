import fs from 'fs';
let f = 'js/agents.js', s = fs.readFileSync(f, 'utf8');
const rep = (a, b) => { if (!s.includes(a)) throw new Error(a.slice(0, 80)); s = s.split(a).join(b); };
rep(`  const w = Math.min(420, g.W * .5), x = clamp(e[0] - w - 30, g.x0, g.x1 - w), above = e[1] > g.H * .45;
  Object.assign(S.cap.style, { left: x + 'px', width: w + 'px', top: above ? '' : (e[1] + 18) + 'px', bottom: above ? (g.H - e[1] + 18) + 'px' : '' });`,
`  // the caption goes in the widest dark band of the exposure across its span, never over another trail
  const w = Math.min(420, g.W * .5), x = clamp(e[0] - w - 30, g.x0 + 20, g.x1 - w);
  S.cap.style.width = w + 'px'; S.cap.style.left = x + 'px';
  const capH = S.cap.offsetHeight || 70, ys = [g.y0 - 10, g.y1 + 4];
  for (const o of A.agent(S.agent).memory.hypotheses) for (const p of samples(o, g).out) if (p.x >= x - 10 && p.x <= x + w + 10) ys.push(p.y);
  ys.sort((a, b) => a - b);
  let best = null, bg = 0; for (let k = 1; k < ys.length; k++) { const gap = ys[k] - ys[k - 1]; if (gap > bg) { bg = gap; best = (ys[k] + ys[k - 1]) / 2; } }
  S.cap.style.top = (bg > capH + 16 ? best - capH / 2 : g.y1 + 34) + 'px'; S.cap.style.bottom = '';`);
rep(`out.push({ x: cx, y: cy + k * r.height, rx: r.width * .8, ry: w, i: 1.7, kind: 'slit', a: -.04 })`, `out.push({ x: cx, y: cy + k * r.height, rx: r.width * .8, ry: w, i: 1.3, kind: 'slit', a: -.04 })`);
fs.writeFileSync(f, s);

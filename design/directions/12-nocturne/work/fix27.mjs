import fs from 'fs';
let f = 'js/agents.js', s = fs.readFileSync(f, 'utf8');
const rep = (a, b) => { if (!s.includes(a)) throw new Error(f + ': ' + a.slice(0, 80)); s = s.split(a).join(b); };
rep(`  const log = $('.am-log', R), W = log.clientWidth || 900, top = log.getBoundingClientRect().top;
  const H = Math.round(clamp(innerHeight - top - 250, 240, 640));`,
`  const log = $('.am-log', R), W = log.clientWidth || 900, z = parseFloat(getComputedStyle(R).zoom) || 1, top = log.getBoundingClientRect().top;
  const H = Math.round(clamp((innerHeight - top) / z - 250, 240, 640));`);
rep(`return [[r.left - 10, r.top - 34, (S.g ? S.g.x1 + 20 : r.width), r.height + 60, 50]]; },`,
`const z = parseFloat(getComputedStyle(R).zoom) || 1; return [[r.left - 10, r.top - 34, (S.g ? (S.g.x1 + 20) * z : r.width), r.height + 60, 50]]; },`);
fs.writeFileSync(f, s);

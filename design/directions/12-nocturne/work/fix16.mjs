import fs from 'fs';
let f = 'js/agents.js', s = fs.readFileSync(f, 'utf8');
const rep = (a, b) => { if (!s.includes(a)) throw new Error(a.slice(0, 80)); s = s.split(a).join(b); };
rep(`  resize() { renderLog(); },`, `  resize() { renderLog(); },
  // the exposure is a dark slide: the plate is held down behind it so its light reads as light
  umbra() { const c = $('.am-photo', R); if (!c) return []; const r = c.getBoundingClientRect(); return [[r.left - 10, r.top - 34, (S.g ? S.g.x1 + 20 : r.width), r.height + 60, 50]]; },`);
rep(`if (S.agent === 'claude') out.push({ x: r.left + r.width * .85, y: r.top - 40, rx: r.width * .85, ry: r.height * 1.3, i: 1.35, kind: 'moon' });`,
    `if (S.agent === 'claude') out.push({ x: r.left + r.width * .8, y: r.top - 120, rx: r.width * .9, ry: r.height * 1.2, i: 1.0, kind: 'moon' });`);
rep(`        ctx.fillStyle = rgba(col, .035 * a); ctx.fillRect(p.x, p.y - 9, 1.2, 18);
        ctx.fillStyle = rgba(col, .09 * a); ctx.fillRect(p.x, p.y - 3.5, 1.2, 7);
        ctx.fillStyle = rgba(col, .55 * a); ctx.fillRect(p.x, p.y - .8 - p.c * .7, 1.2, 1.6 + p.c * 1.4);`,
`        const fl = .75 + .5 * (Math.sin(p.x * .21 + hy.id.length) * .5 + Math.sin(p.x * .057 + 2) * .5) ** 2;
        ctx.fillStyle = rgba(col, .03 * a * fl); ctx.fillRect(p.x, p.y - 14, 1.2, 28);
        ctx.fillStyle = rgba(col, .08 * a * fl); ctx.fillRect(p.x, p.y - 6, 1.2, 12);
        ctx.fillStyle = rgba(col, .22 * a * fl); ctx.fillRect(p.x, p.y - 2.5, 1.2, 5);
        ctx.fillStyle = rgba(day ? col : [235, 240, 250], .7 * a); ctx.fillRect(p.x, p.y - .6 - p.c * .6, 1.2, 1.2 + p.c * 1.2);`);
fs.writeFileSync(f, s);

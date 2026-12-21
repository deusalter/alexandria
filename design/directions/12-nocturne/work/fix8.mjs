import fs from 'fs';
let f = 'js/ground.js', s = fs.readFileSync(f, 'utf8');
const rep = (a, b) => { if (!s.includes(a)) throw new Error(a); s = s.split(a).join(b); };
rep(`night += mc * I * pool * (0.20 + 1.1 * dif) * 0.11;
      night += mc * I * 0.012 * exp(-sq((r - 1.05) * 6.0));`,
`night += mc * I * pool * (0.10 + 1.6 * pow(dif, 1.6)) * 0.30;      // parallel light: relief reads as silver
      night += mc * I * 0.020 * exp(-sq((r - 1.05) * 5.0));             // the corona at the pool's rim`);
fs.writeFileSync(f, s);
f = 'js/app.js'; s = fs.readFileSync(f, 'utf8');
rep(`out.push({ x: r.right + 40, y: r.top - 60, rx: Math.max(420, r.width * 1.7), ry: Math.max(360, r.height * 1.25), i: 1.7 * live, kind: 'moon' });`,
`out.push({ x: Math.min(W, r.right + 60), y: Math.max(0, r.top - 40), rx: Math.max(520, r.width * 1.5), ry: Math.max(520, r.height * 1.4), i: 1.6 * live, kind: 'moon' });`);
rep(`const lightsOf = (rg, W, H) => { const a = agentLights(W, H); return [...rg.lights(W, H).slice(0, 8 - Math.min(a.length, 5)), ...a].slice(0, 8); };`,
`// while an agent's light is in the room, the book's lamp is turned down so the other light can be seen
const lightsOf = (rg, W, H) => { const a = agentLights(W, H), dim = a.length ? .5 : 1; return [...rg.lights(W, H).slice(0, 8 - Math.min(a.length, 5)).map(l => ({ ...l, i: (l.i ?? 1) * dim })), ...a].slice(0, 8); };`);
fs.writeFileSync(f, s);

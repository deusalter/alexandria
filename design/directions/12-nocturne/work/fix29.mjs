import fs from 'fs';
let f, s;
const rep = (a, b) => { if (!s.includes(a)) throw new Error(f + ': ' + a.slice(0, 80)); s = s.split(a).join(b); };
f = 'index.html'; s = fs.readFileSync(f, 'utf8');
rep(`<canvas id="ground"></canvas>`, `<canvas id="ground"></canvas>\n<canvas id="dust" aria-hidden="true"></canvas>`);
fs.writeFileSync(f, s);
f = 'css/base.css'; s = fs.readFileSync(f, 'utf8');
rep(`#world { position: fixed; inset: 0; z-index: 1; }`, `#world { position: fixed; inset: 0; z-index: 1; }\n#dust { position: fixed; inset: 0; width: 100vw; height: 100vh; z-index: 0; pointer-events: none; }`);
fs.writeFileSync(f, s);
f = 'js/app.js'; s = fs.readFileSync(f, 'utf8');
rep(`const REGIONS = [library, reader, studio, memory, agents, discovery, graph];`, `/* ---------- dust ----------
   Motes drifting in the air, seen only where a lamp or flame (or by day the window) actually falls, and never over the
   words: each mote is as bright as the light at its place, times what the wells leave. Still under reduced motion. */
(function dust() {
  const cv = $('#dust'), ctx = cv.getContext('2d'), N = 150, reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const P = Array.from({ length: N }, () => ({ x: Math.random(), y: Math.random(), z: .4 + Math.random() * .6, ph: Math.random() * 6.28 }));
  let mask = null, maskW = 0, maskH = 0, last = performance.now();
  bus.on('wells', m => { try { mask = m.getContext('2d').getImageData(0, 0, m.width, m.height).data; maskW = m.width; maskH = m.height; } catch (e) { mask = null; } });
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(50, now - last); last = now;
    if (document.hidden) return;
    const W = innerWidth, H = innerHeight;
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    ctx.clearRect(0, 0, W, H);
    if (busy || !current) return;
    const ls = ground.lights().filter(l => l.i > 0 && (l.kind === 0 || l.kind === 1 || l.kind === 5));
    const isDay = document.body.classList.contains('day');
    ctx.globalCompositeOperation = isDay ? 'source-over' : 'lighter';
    for (const p of P) {
      if (!reduce) { p.ph += dt * .0004; p.x += (Math.sin(p.ph * 1.3) * .000012 + .000004) * dt / p.z; p.y += (Math.cos(p.ph) * .000010 + .000006) * dt / p.z; if (p.y > 1.02) p.y = -.02; if (p.x > 1.02) p.x = -.02; if (p.x < -.02) p.x = 1.02; }
      const x = p.x * W, y = p.y * H;
      let E = 0;
      if (isDay) { const sx = p.x + p.y * .32, sy = p.y; E = (sx > .02 && sx < .8 && sy > .02 && sy < .95) ? .55 : 0; }
      else for (const l of ls) { const r = Math.hypot((x - l.x) / l.rx, (y - l.y) / l.ry); if (r < 1) E += l.i * (1 - r) * (1 - r) / (1 + r * r * 2.9); }
      if (E < .02) continue;
      if (mask) { const k = ((Math.min(maskH - 1, y / WQ | 0)) * maskW + Math.min(maskW - 1, x / WQ | 0)) * 4; E *= 1 - Math.min(1, mask[k] / 110); }
      if (E < .02) continue;
      const tw = .65 + .35 * Math.sin(p.ph * 7 + p.z * 9), a = Math.min(.85, E * .9 * tw * p.z), rad = .5 + p.z * 1.1;
      ctx.fillStyle = isDay ? \`rgba(120,110,90,\${a * .35})\` : \`rgba(255,214,160,\${a})\`;
      ctx.beginPath(); ctx.arc(x, y, rad, 0, 6.283); ctx.fill();
    }
  }
  requestAnimationFrame(frame);
})();

const REGIONS = [library, reader, studio, memory, agents, discovery, graph];`);
fs.writeFileSync(f, s);

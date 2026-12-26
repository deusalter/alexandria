// Tacet's morning: the day is set as a time signature, on a staff that runs through it and is bare where the number stands.
import { figure, written } from '../../js/figure.js';
import { h } from '../../js/theme-kit.js';

export function day(el, { number, tall, unit: u }) {
  const f = figure(number, (px) => `800 ${px}px "Bodoni Moda"`, tall, tall * .96, 2.6 * u), from = -18 * u, to = f.w + 16 * u, step = f.h / 6;
  const c = h('canvas'), g = c.getContext('2d'), dpr = Math.min(2, devicePixelRatio || 1), ink = getComputedStyle(el).color, pad = 60 * u;
  Object.assign(c, { width: Math.round((f.w + 2 * pad) * dpr), height: Math.round((f.h + 20 * u) * dpr) }); Object.assign(c.style, { left: -pad + 'px', top: -10 * u + 'px', width: f.w + 2 * pad + 'px', height: f.h + 20 * u + 'px' });
  g.scale(dpr, dpr); g.translate(pad, 10 * u); g.fillStyle = ink; written(g, f);
  // the staff: ink on the paper, paper on the ink
  g.globalCompositeOperation = 'xor'; for (let i = 1; i <= 5; i++) g.fillRect(from, i * step - .6 * u, to - from, 1.2 * u);
  g.globalCompositeOperation = 'source-over'; g.fillRect(from, step - .6 * u, 1.6 * u, 4 * step + 1.2 * u); g.fillRect(to - 5 * u, step - .6 * u, 5 * u, 4 * step + 1.2 * u); g.fillRect(to - 9.5 * u, step - .6 * u, 1.4 * u, 4 * step + 1.2 * u);
  Object.assign(el.style, { width: f.w + 16 * u + 'px', height: f.h + 'px' }); el.append(c);
}

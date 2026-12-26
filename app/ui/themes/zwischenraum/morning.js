// Zwischenraum's morning: the day is a photograph of its number, pinned to the cloth under the lamp.
import { figure } from '../../js/figure.js';
import { h, state } from '../../js/theme-kit.js';

export function day(el, { number, seed, tall, unit: u }) {
  const night = state.light === 'night', rim = 7 * u, f = figure(number, (px) => `${px}px "Instrument Serif"`, tall - 2 * rim - 34 * u, tall), W = f.w + 2 * rim + 52 * u, H = tall, dpr = Math.min(2, devicePixelRatio || 1);
  const c = h('canvas', { width: Math.round(W * dpr), height: Math.round(H * dpr), style: { width: W + 'px', height: H + 'px' } }), g = c.getContext('2d');
  el.style.width = W + 'px'; el.append(h('div', { class: 'z-day' }, c, h('i', { class: 'z-pin' })));
  g.scale(dpr, dpr); g.fillStyle = night ? '#8f8977' : '#e9e2d0'; g.fillRect(0, 0, W, H);
  g.save(); g.beginPath(); g.rect(rim, rim, W - 2 * rim, H - 2 * rim); g.clip();
  const lamp = g.createRadialGradient(W * .34, H * .2, 0, W * .4, H * .3, H * 1.05); lamp.addColorStop(0, night ? '#a09a8b' : '#dcd6c8'); lamp.addColorStop(.45, night ? '#6f6a5f' : '#a9a498'); lamp.addColorStop(1, night ? '#282622' : '#4a4843'); g.fillStyle = lamp; g.fillRect(0, 0, W, H);
  // The number stands before the wall: a long soft shadow, a short one, and the light on its edge.
  const x = (W - f.w) / 2 + f.x, y = (H - f.h) / 2 + f.y; g.font = f.font;
  for (const [far, soft, dark] of [[16, 12, .5], [6, 4, .5]]) { g.save(); g.filter = `blur(${soft * u}px)`; g.fillStyle = `rgba(0,0,0,${dark})`; g.fillText(f.text, x + far * u, y + far * .8 * u); g.restore(); }
  g.fillStyle = night ? '#a9a390' : '#f3eee2'; g.fillText(f.text, x - .8 * u, y - .8 * u); g.fillStyle = '#141311'; g.fillText(f.text, x, y);
  g.restore();
  const px = g.getImageData(0, 0, c.width, c.height); let q = seed * 7919 + 13; for (let i = 0; i < px.data.length; i += 4) { q = (Math.imul(1664525, q) + 1013904223) >>> 0; const n = (q / 4294967296 - .5) * 26; px.data[i] += n; px.data[i + 1] += n; px.data[i + 2] += n; } g.putImageData(px, 0, 0);
}

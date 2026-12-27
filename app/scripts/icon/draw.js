// The icon: two books leaning on each other, with a shelf between them. An A, and what it stands for.
// Painted in Mordant's cloth and ink. Below 128 pixels it is another drawing: larger, no pools, heavier lines.
import { Grow as G } from '/ui/themes/mordant/grow.js';
import { Wash } from '/ui/themes/mordant/wash.js';

const N = 1024, PAPER = '#F1E9D6', INK = { type: '#1f1b17', earth: '#3a1c0e' };
const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
const blank = (s = N) => { const c = document.createElement('canvas'); c.width = c.height = s; return c; };
const paint = async (layers) => {
  const image = await Wash.picture({ x: 0, y: 0, w: N, h: N, dpr: 1, seed: 5, sheet: [1, 1, 1], layers });
  if (!image) throw new Error('no WebGL2');
  const c = blank(); c.getContext('bitmaprenderer').transferFromImageBitmap(image); return c;
};
const cut = (g, pts) => { g.beginPath(); pts.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](...p)); g.closePath(); };

// detail: 2 from 128 pixels up, 1 from 32 to 64, 0 below. scale and cy: how large, and where, the A stands on the sheet.
async function books(g, { detail, scale: k, cx = N / 2, cy }) {
  const line = [26, 17, 11][detail] * k;
  const book = async (x, y, hw, hh, deg, cloth, bands, seed) => {
    const a = deg * Math.PI / 180, X = cx + (x - 512) * k, Y = cy + (y - 512) * k; hw *= k; hh *= k;
    const at = (u, v) => [X + u * Math.cos(a) - v * Math.sin(a), Y + u * Math.sin(a) + v * Math.cos(a)];
    const cover = await paint([{ color: rgb(cloth), blobs: [[X, Y, hw + 60, hh + 60, 10, a, 1]], dens: 1, edge: 0, gran: .55, bloom: .14, wob: 1, soft: .03, seed }]);
    g.save(); cut(g, [at(-hw, -hh), at(hw, -hh), at(hw, hh), at(-hw, hh)]); g.fillStyle = PAPER; g.fill(); g.clip(); g.drawImage(cover, 0, 0);
    const round = g.createLinearGradient(...at(-hw, 0), ...at(hw, 0)); [[0, 'rgba(0,0,0,.22)'], [.3, 'rgba(255,255,255,.08)'], [.7, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,.25)']].forEach((s) => round.addColorStop(...s));
    g.fillStyle = round; g.fillRect(0, 0, N, N);
    G.draw(g, bands.filter(([, w]) => detail === 2 || (detail === 1 && w > 10)).map(([v, w]) => G.line(...at(-hw + 2, -hh + v * k), ...at(hw - 2, -hh + v * k), w * k * (detail === 1 ? 1.7 : 1), w * k * (detail === 1 ? 1.6 : .95), '#EBCB82')), { inks: INK }); g.restore(); // the bands are cut off with the cloth
    G.draw(g, [G.line(...at(-hw, -hh - 3), ...at(-hw, hh + 3), line, line * .8, 'type'), G.line(...at(hw, -hh - 3), ...at(hw, hh + 3), line * .85, line, 'type'),
      G.line(...at(-hw - 4, -hh), ...at(hw + 4, -hh), line, line * .8, 'type'), G.line(...at(-hw - 4, hh), ...at(hw + 4, hh), line * .8, line, 'type')], { inks: INK });
  };
  await book(480, detail === 2 ? 640 : 650, 210, [58, 46, 36][detail], 0, '#C9952F', [], 3);
  await book(336, 540, 62, 392, 20.5, '#A3262F', [[70, 20], [102, 7], [712, 20], [680, 7]], 6);
  await book(676, 530, 108, 400, -19, '#1F3F5F', [[74, 24], [112, 8], [724, 24], [686, 8]], 8);
}
async function pools(g) {
  const pool = (color, blob, seed) => ({ color, blobs: [blob], dens: .5, edge: .22, gran: .5, bloom: .3, wob: 40, soft: .03, seed });
  g.globalCompositeOperation = 'multiply'; g.drawImage(await paint([pool([.95, .72, .3], [60, 40, 210, 150, 200, .4, 1], 2), pool([.62, .75, .68], [990, 960, 190, 160, 200, .9, 1], 9)]), 0, 0); g.globalCompositeOperation = 'source-over';
}
// A sheet of paper with the A on it. inset and radius: the platform's own shape.
async function app({ detail, scale, cy, inset = 0, radius = 130, shadow }) {
  const c = blank(), g = c.getContext('2d'), side = N - 2 * inset, sheet = () => { g.beginPath(); g.roundRect(inset, inset, side, side, radius); };
  if (shadow) { g.save(); g.shadowColor = 'rgba(0,0,0,.3)'; g.shadowBlur = 20; g.shadowOffsetY = 10; g.fillStyle = PAPER; sheet(); g.fill(); g.restore(); }
  sheet(); g.clip(); g.translate(inset, inset); g.scale(side / N, side / N);
  const s = blank(), q = s.getContext('2d'); q.fillStyle = PAPER; q.fillRect(0, 0, N, N); if (detail === 2) await pools(q); await books(q, { detail, scale, cy }); g.imageSmoothingQuality = 'high'; g.drawImage(s, 0, 0); return c;
}
// A book file: a tall sheet with its corner turned down.
async function file({ detail, scale }) {
  const c = blank(), g = c.getContext('2d'), L = 132, R = 892, T = 40, B = 984, F = 210, w = [30, 18, 11][detail];
  g.save(); cut(g, [[L, T], [R - F, T], [R, T + F], [R, B], [L, B]]); g.clip(); g.fillStyle = PAPER; g.fillRect(0, 0, N, N); if (detail === 2) await pools(g); await books(g, { detail, scale, cy: 590 }); g.restore();
  cut(g, [[R - F, T], [R, T + F], [R - F, T + F]]); g.fillStyle = '#E4D7B8'; g.fill();
  const l = (...p) => G.line(...p, w, w * .85, 'type');
  G.draw(g, [l(L, T, R - F, T), l(R - F, T, R, T + F), l(R, T + F, R, B), l(R, B, L, B), l(L, B, L, T), l(R - F, T, R - F, T + F), l(R - F, T + F, R, T + F)], { inks: INK }); return c;
}
function down(c, size) { // halved again and again, so that nothing is skipped
  for (let n = N; ;) { const s = n / 2 >= size ? n / 2 : size, t = blank(s), g = t.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, s, s); if (s === size) return { png: t.toDataURL('image/png').split(',')[1], rgba: size < 256 ? btoa(Array.from(g.getImageData(0, 0, s, s).data, (v) => String.fromCharCode(v)).join('')) : null }; c = t; n = s; }
}
const set = (sheets, sizes) => Object.fromEntries(sizes.map((s) => [s, down(sheets[s < 32 ? 0 : s < 128 ? 1 : 2], s)]));
const all = async (f) => [await f(0), await f(1), await f(2)];
const small = [16, 20, 24, 32, 40, 48, 64], large = [128, 256, 512, 1024];
window.ICONS = {
  windows: set(await all((d) => app({ detail: d, scale: [1.12, 1.1, .96][d], cy: [512, 520, 522][d] })), [...small, ...large]),
  mac: set(await all((d) => app({ detail: d, scale: [1.1, 1.08, .93][d], cy: [512, 520, 522][d], inset: d === 2 ? 100 : 64, radius: d === 2 ? 186 : 200, shadow: d === 2 })), [16, 32, 64, ...large]),
  file: set(await all((d) => file({ detail: d, scale: [.76, .74, .7][d] })), [...small, ...large]),
};

// Nothing here yet: a loom that is strung and not woven. The threads part where the shuttle waits, and the shuttle is what you press.
import { sheet } from '../../js/nothing.js';

export const nothing = (tint) => (el, { w, h, u, night, seed, words, act }) => {
  let s = seed; const r = () => { s = (Math.imul(1664525, s) + 1013904223) >>> 0; return s / 4294967296; };
  const pen = sheet(el, { w, h }); pen.lineCap = pen.lineJoin = 'round';
  // How the warp is dyed: broad bands and narrow ones, never twice the same.
  const plan = ['lapis', 'lapis', 'azur', 'ink', 'leaf', 'lime', 'sun', 'scarlet', 'rose', 'violet'], gap = 4.6 * u;
  const cx = words.x + words.w / 2, half = words.w && words.w / 2 + 46 * u, fell = h - 66 * u, top = -h * .16, mid = Math.min(fell - 60 * u, words.y + words.h / 2 + 10 * u);
  const reach = (y) => { const q = y < mid ? (y - mid) / (mid - top) : (y - mid) / (fell - mid); return Math.max(0, 1 - q * q) ** .9; };
  const need = Math.min(reach(words.y - 26 * u), reach(words.y + words.h + 26 * u)), most = half / Math.max(.3, need), R = most * 2.35;
  const place = (x0, y) => { const d = x0 - cx, W = most * reach(y), near = Math.abs(d); return near >= R ? x0 : cx + Math.sign(d || 1) * (W + near * (R - W) / R); };
  const from = -40 * u, threads = []; let x = from, dye = 'lapis', left = 0;
  while (x < w + 40 * u) { if (!left) { let next; do next = plan[Math.floor(r() * plan.length)]; while (next === dye); dye = next; left = r() < .34 ? 2 + Math.floor(r() * 3) : 7 + Math.floor(r() * 17); } threads.push({ x, dye, tone: .36 + r() * .16, at: r() }); left--; x += gap; }
  const STEP = 14 * u;
  for (const t of threads) {
    // Silk: a band of light lies across the warp, higher here and lower there.
    const shine = h * (.3 + .1 * Math.sin(t.x / (190 * u)) + .03 * t.at);
    let px = place(t.x, -4), py = -4;
    for (let y = STEP - 4; y < h + STEP; y += STEP) {
      const nx = place(t.x, y), bent = Math.min(1, Math.abs(nx - px) / STEP), light = Math.exp(-(((y - shine) / (h * .13)) ** 2));
      pen.strokeStyle = tint(t.dye, Math.min(.96, t.tone + .3 * light + .24 * bent + (night ? .06 : 0))); pen.lineWidth = 3.1 * u;
      pen.beginPath(); pen.moveTo(px, py); pen.lineTo(nx, y); pen.stroke(); px = nx; py = y;
    }
  }
  // What is woven: the first rows, over one and under the next.
  const weft = night ? ['ink', .74] : ['sun', .86], row = 6.4 * u;
  for (let y = fell + 6 * u, k = 0; y < h + row; y += row, k++) for (let i = k % 2; i < threads.length; i += 2) { pen.strokeStyle = tint(weft[0], weft[1] - .12 * r()); pen.lineWidth = 4.6 * u; pen.beginPath(); pen.moveTo(threads[i].x - gap * .55, y); pen.lineTo(threads[i].x + gap * .55, y); pen.stroke(); }
  // Under other lines, where no words part it, the warp hangs from its beam.
  if (!words.w) { pen.fillStyle = getComputedStyle(el).getPropertyValue('--ground-ink').trim(); pen.fillRect(0, 0, w, 11 * u); }
  if (!act) return;
  // The shuttle: the points at both ends of the button, and the thread that runs from it to the cloth.
  const ink = getComputedStyle(el).getPropertyValue('--act').trim() || getComputedStyle(el).getPropertyValue('--ground-ink').trim(), point = 38 * u, cy = act.y + act.h / 2;
  const yarn = new Path2D(); yarn.moveTo(act.x + act.w + point - 4 * u, cy);
  const foot = words.y + words.h, wide = words.x + words.w;
  if (foot < act.y + act.h + 9 * u) yarn.bezierCurveTo(act.x + act.w + point + 90 * u, cy + 4 * u, cx + 96 * u, fell - 120 * u, cx + 4 * u, fell - 26 * u); // round what else you can do, where there is more
  else { yarn.bezierCurveTo(wide + 50 * u, cy + 2 * u, wide + 46 * u, cy + 40 * u, wide + 20 * u, foot + 14 * u); yarn.bezierCurveTo(wide - 10 * u, foot + 60 * u, cx + 60 * u, fell - 90 * u, cx + 4 * u, fell - 26 * u); } yarn.bezierCurveTo(cx - 24 * u, fell, cx - 80 * u, fell + 5 * u, cx - 160 * u, fell + 5 * u); yarn.lineTo(-20, fell + 5 * u);
  for (const [wide, tone] of [[5.4, .3], [3.6, .52], [1.4, .82]]) { pen.strokeStyle = tint('sun', tone); pen.lineWidth = wide * u; pen.stroke(yarn); }
  pen.fillStyle = ink;
  for (const [x0, way] of [[act.x + 1, -1], [act.x + act.w - 1, 1]]) { pen.beginPath(); pen.moveTo(x0, act.y); pen.bezierCurveTo(x0 + way * point * .5, act.y, x0 + way * point * .8, cy - act.h * .2, x0 + way * point, cy); pen.bezierCurveTo(x0 + way * point * .8, cy + act.h * .2, x0 + way * point * .5, act.y + act.h, x0, act.y + act.h); pen.fill(); }
};

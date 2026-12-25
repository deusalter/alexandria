// Nothing here yet: five lines as wide as the window, and one rest. The rest is what you press; it hangs from its line as a rest does.
import { colours, dice, sheet } from '../../js/nothing.js';

export function nothing(el, { w, h, u, night, seed, title, act, ways }) {
  const pen = sheet(el, { w, h }), c = colours(el), r = dice(seed), ink = c('--ground-ink'), red = c('--p-you');
  const hang = act ? act.y : title.h ? title.y + title.h + 22 * u : h * .42, gap = Math.max(96 * u, hang - (title.y - 20 * u)), right = w - 70 * u; pen.lineCap = 'butt';
  // The five lines, as an engraver cuts them: not one of them quite the same all the way.
  pen.fillStyle = ink; const lines = [0, 1, 2, 3, 4].map((i) => hang + (i - 1) * gap);
  for (const y of lines) { const a = r() * 9, b = r() * 9; pen.beginPath(); pen.moveTo(0, y - 1 * u); for (let x = 0; x <= w; x += 20 * u) pen.lineTo(x, y - (1 + .45 * Math.sin(x / (170 * u) + a)) * u); for (let x = w; x >= 0; x -= 20 * u) pen.lineTo(x, y + (1 + .45 * Math.sin(x / (210 * u) + b)) * u); pen.fill(); }
  // The end of the part: a thin bar and a thick one.
  const foot = Math.min(h + 10, lines[4]); pen.fillRect(right - 27 * u, lines[0], 3 * u, foot - lines[0]); pen.fillRect(right - 12 * u, lines[0], 15 * u, foot - lines[0]);
  // Held as long as you like.
  const from = (ways || title).x + Math.max((ways || title).w, title.w) + 60 * u, room = right - 60 * u - from, R = Math.min(gap * 2.1, room / 2); if (R < 60 * u) return;
  const x = Math.min(from + room * .56, right - 60 * u - R), y = Math.min(h - 40 * u, hang + gap * .42 + R * .86); pen.fillStyle = red;
  pen.beginPath(); pen.moveTo(x - R, y + 6 * u); pen.bezierCurveTo(x - R * .98, y - R * 1.36, x + R * .98, y - R * 1.36, x + R, y + 6 * u); pen.lineTo(x + R - 5 * u, y + 6 * u); pen.bezierCurveTo(x + R * .84, y - R * .98, x - R * .84, y - R * .98, x - R + 5 * u, y + 6 * u); pen.fill();
  pen.beginPath(); pen.arc(x, y - R * .13, R * .155, 0, 7); pen.fill();
}

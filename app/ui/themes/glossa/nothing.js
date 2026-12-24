// Nothing here yet: a page ruled for its text and its commentary, and so far one word on it, "and". The lines keep their distance from it, and from you.
import { colours, sheet } from '../../js/nothing.js';

export function nothing(el, { w, h, u, words, night }) {
  const c = colours(el), red = c('--p-you'), pitch = 13 * u, rules = sheet(el, { w, h }), pen = sheet(el, { w, h });
  // The mark, from the theme's own letters and larger than the page.
  const from = words.x + words.w, big = 1000, font = (size) => `italic 400 ${size}px ${c('--f-display')}`; pen.font = font(big);
  const mark = '&', m = pen.measureText(mark), gw = m.actualBoundingBoxLeft + m.actualBoundingBoxRight, gh = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent, room = Math.max(w * .42, w - from - 60 * u), size = big * Math.min(room * 1.06 / gw, h * (words.w ? 1.12 : 1.24) / gh);
  const k = size / big, x = w - gw * k * .9 + m.actualBoundingBoxLeft * k, y = (words.w ? h * .47 - gh * k / 2 : 34 * u) + m.actualBoundingBoxAscent * k;
  // Ruled from edge to edge, in the columns of a page with its text in the middle and its commentary around it.
  rules.strokeStyle = c('--ground-ink'); rules.globalAlpha = night ? .34 : .3; rules.lineWidth = 1 * u; rules.beginPath();
  for (let yy = pitch * .5; yy < h; yy += pitch) { rules.moveTo(0, yy); rules.lineTo(w, yy); } rules.stroke();
  // The empty places: round the mark, and the place of the text, where you are.
  rules.globalAlpha = 1; rules.globalCompositeOperation = 'destination-out'; rules.font = pen.font = font(size); rules.lineJoin = 'round'; rules.lineWidth = 58 * u; rules.strokeText(mark, x, y);
  if (!words.w) { pen.fillStyle = red; pen.fillText(mark, x, y); return; }
  const a = words.x - 34 * u, b = words.x + words.w + 40 * u, top = Math.floor((words.y - 26 * u) / pitch) * pitch, foot = Math.ceil((words.y + words.h + 30 * u) / pitch) * pitch; rules.fillRect(a, top, b - a, foot - top);
  rules.globalCompositeOperation = 'source-over'; rules.fillStyle = rules.strokeStyle = red; rules.lineWidth = 1.2 * u;
  for (const xx of [a, a + 6 * u, b, b - 6 * u]) { rules.beginPath(); rules.moveTo(xx, 0); rules.lineTo(xx, h); rules.stroke(); }
  pen.fillStyle = red; pen.fillText(mark, x, y);
}

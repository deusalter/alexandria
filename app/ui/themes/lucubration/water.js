// The days beside your daybook: the light of tonight's moon on water, going away from you to where you began. Every line of a day is a
// gleam on it, as wide as you wrote, broken at its ends as light on water is; those in sight have the colour of your lamp. Where you
// wrote nothing the water is dark.
import * as kit from '../../js/theme-kit.js';

const n = (v) => +v.toFixed(2);
/** One gleam around its own middle, from -long / 2 to long / 2: a broad one there, and small ones that have come loose. high: how thick it is. */
export function gleam(long, high, seed, u) {
  const hand = kit.wander(seed), loose = Math.max(0, Math.min(4, Math.round((long - 30 * u) / (34 * u)))), parts = []; let a = -long / 2, b = long / 2;
  for (let i = 0; i < loose; i++) { // from the ends inwards, on either side in turn, each longer than the one outside it
    const wide = (5 + 6 * (i >> 1) + 3 * hand(i * 3.7)) * u, gap = (2.5 + 1.2 * hand(i * 2.3 + 9)) * u, thick = high * (.42 + .16 * (i >> 1));
    if (i % 2 === (seed & 1)) { parts.push([a, a + wide, thick]); a += wide + gap; } else { parts.push([b - wide, b, thick]); b -= wide + gap; }
  }
  parts.push([a, b, high]);
  return parts.map(([a, b, high]) => { // two edges that are not quite the same, pointed at both ends
    const steps = Math.max(4, Math.round((b - a) / (6 * u))), up = [], down = [];
    for (let i = 0; i <= steps; i++) { const t = i / steps, x = a + (b - a) * t, w = high / 2 * Math.sin(Math.PI * t) ** .55, y = .55 * u * hand(x / (13 * u) + 30); up.push(`${n(x)} ${n(y - w * (1 + .3 * hand(x / (7 * u))))}`); if (i && i < steps) down.unshift(`${n(x)} ${n(y + w * (1 + .3 * hand(x / (6 * u) + 60)))}`); }
    return `M${up.join('L')}L${down.join('L')}Z`;
  }).join('');
}

function draw(edge) {
  const u = kit.scale, W = edge.clientWidth, all = [...edge.children].map((c) => ({ c, line: c.tagName === 'I', y: c.offsetTop, long: c.offsetWidth })); // first all is measured, then drawn
  if (!W) return; // in a narrow window there is no room beside the page
  edge.classList.toggle('luc-water', all.some((o) => o.line)); let k = 0;
  all.forEach((o, i) => {
    if (!o.line) return; const air = Math.min(o.y - (all[i - 1]?.line ? all[i - 1].y : -99), (all[i + 1]?.line ? all[i + 1].y : 9999) - o.y), seed = k++ * 7 + 3, high = Math.min(4.6 * u, Math.max(2.5, air * .84)) * (.72 + .28 * o.long / W);
    const aside = kit.wander(5)(k * .37) * Math.min(7 * u, (W - o.long) / 2), d = gleam(o.long, high, seed, u), s = kit.shape('svg', { class: 'luc-gleam', 'aria-hidden': 'true', focusable: 'false' }); s.append(kit.shape('path', { class: 'under', d }), kit.shape('path', { d }));
    o.c.replaceChildren(s); o.c.style.setProperty('--at', n(W / 2 + aside) + 'px');
  });
}

/** Beside these days, whenever the page has drawn their lines: they come after it, and again when a day has more words. */
export function water(main) {
  const side = main.querySelector('.nts.days > .nt-side'); if (!side || 'water' in side.dataset) return; side.dataset.water = ''; let edge = null;
  const find = () => { const it = side.querySelector(':scope > .fe'); if (!it || it === edge) return; edge = it; if (!('water' in it.dataset)) { it.dataset.water = ''; new MutationObserver(() => draw(it)).observe(it, { childList: true }); draw(it); } }; // a page drawn afresh brings its own
  new MutationObserver(find).observe(side, { childList: true }); find();
}

// The days beside your daybook: what is under the plant. The page has its stem and its blossoms, and here is its root, seen in the
// ground: one for each day the page has a line for, on either side in turn, as long as what you wrote; the newest are just under
// the grass and the oldest deep down. Above stands today: a bud, and once you have written an open flower.
import * as kit from '../../js/theme-kit.js';
import { Grow as G } from './grow.js';
import { numberOf } from './leaf.js';
import { painted, piece } from './vine.js';

const n = (v) => +v.toFixed(1), YOURS = 4, GREEN = 3; // dyes of vine.js
const svg = (name, ...parts) => { const s = kit.shape('svg', { class: name, 'aria-hidden': 'true', focusable: 'false' }); s.append(...parts); return s; };
const pen = (d, w, more) => kit.shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': n(w), 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...more });

/** One root, from the middle to where it ends, long units of the page to one side: thick where it leaves, and with hairs. free: how far it may sink. */
export function root(long, side, { u, y, seed, free, thick }) {
  const steps = Math.max(5, Math.round(long / (7 * u))), hand = kit.wander(seed), sink = Math.min(free, long * .05), at = (t) => [side * long * t, sink * t ** 1.6 + (1.5 * hand((y * .16 + long * t) / (15 * u)) + .5 * hand(long * t / (5 * u) + 40)) * u * Math.min(1, t * 5)];
  const up = [], down = []; for (let i = 0; i <= steps; i++) { const t = i / steps, [x, y] = at(t), w = thick * ((1 - t) ** 1.3 + .22) * (i === steps ? .3 : 1) / 2; up.push(`${n(x)} ${(y - w).toFixed(2)}`); down.unshift(`${n(x)} ${(y + w).toFixed(2)}`); }
  let hairs = ''; for (let i = 0, x = (14 + 9 * hand(3)) * u; x < long * .95; i++, x += (15 + 10 * hand(i * 3.1)) * u) { const [a, b] = at(x / long), way = i % 2 ? 1 : -1, far = (4 + 2.5 * hand(i * 1.7 + 9)) * u; hairs += `M${n(a)} ${n(b)}q${n(side * far * .5)} ${n(way * .5 * u)} ${n(side * far * 1.3)} ${n(way * Math.min(2.6 * u, far * .5))}`; }
  return { body: `M${up.join('L')}L${down.join('L')}Z`, hairs };
}

function draw(edge, back, today, night) {
  const u = kit.scale, W = edge.clientWidth, all = [...edge.children].map((c) => ({ c, line: c.tagName === 'I', y: c.offsetTop, h: c.offsetHeight, long: c.offsetWidth })), lines = W ? all.filter((o) => o.line) : []; // in a narrow window there is no room beside the page
  back.replaceChildren(); edge.classList.toggle('m-rooted', !!lines.length); if (!lines.length) return;
  const mid = Math.round(W / 2), soil = all[0].line ? 0 : all[0].h + 3 * u, last = lines.at(-1).y, stout = Math.min(8, 3 + lines.length / 40) * u, end = Math.min(edge.clientHeight - 4 * u, last + (26 + Math.min(40, lines.length * .4)) * u), seed = numberOf(kit.state.route.arg || 'daybook');
  const sway = kit.wander(seed + 2), X = (y) => mid + 3.5 * u * sway(y / (70 * u)) * Math.min(1, (y - soil) / (40 * u)), wide = (y) => Math.max(.5 * u, stout * (1 - (y - soil) / (end - soil)) ** .7);
  lines.forEach((o, i) => { // every line holds its own root, so that what the page says of a line, its root shows
    const next = all[all.indexOf(o) + 1], x = X(o.y), side = i % 2 ? 1 : -1, r = root((mid - 2 * u) * o.long / W, side, { u, y: o.y, seed: seed + side, free: next?.line ? 9 * u : 3 * u, thick: (1 + 1.3 * o.long / W) * u });
    o.c.replaceChildren(svg('m-rootlet', kit.shape('path', { d: r.body, fill: 'currentColor' }), pen(r.hairs, .5 * u, { opacity: .75 }))); o.c.style.setProperty('--at', n(x) + 'px');
  });
  // The root they come from: two edges from one hand, the one away from the light heavier, and short strokes for its roundness.
  const left = [], right = []; let strokes = ''; for (let y = soil; y <= end; y += 5 * u) { const x = X(y), w = wide(y) / 2; left.push(`${n(x - w)} ${n(y)}`); right.push(`${n(x + w + .5 * u * sway(y / (6 * u) + 60))} ${n(y)}`); if (w > 1.2 * u) strokes += `M${n(x + w)} ${n(y)}q${n(-w * .6)} ${n(1.6 * u)} ${n(-w * (1 + .5 * sway(y + 5)))} ${n(1.2 * u)}`; }
  const r = G.rng(seed + 31), deep = [[1.5, 46], [1.05, 34], [2.1, 30], [.7, 20]].flatMap(([turn, long]) => G.root(r, X(end), end - 1.5 * u, turn, long * u, 1.1 * u, 2, '')).map(({ p }) => { let d = `M${n(X(end))} ${n(end - 3 * u)}`; for (let i = 0; i < p.length && p[i + 1] < edge.clientHeight - 2; i += 3) d += 'L' + n(p[i]) + ' ' + n(p[i + 1]); return d; }).join('');
  let grass = ''; for (let x = 0; x <= W; x += 6 * u) grass += (x ? 'L' : 'M') + n(x) + ' ' + n(soil + (1.1 * sway(x / (23 * u) + 9) + .4 * sway(x / (5 * u))) * u);
  // Today, over the ground.
  const look = { z: u, ink: 'currentColor', cells: painted(u, night) }, rows = today ? [...today.parentNode.querySelectorAll(`.db-day[data-date="${today.dataset.date}"]`)] : [], wrote = rows.some((r) => [...r.querySelectorAll('.db-text .sheet, .db-text textarea, textarea.db-write')].some((e) => (e.value ?? e.textContent).trim())) /* what came from another window stands in a row of its own */, x = mid, y = soil, head = [mid + 5 * u, soil - 31 * u];
  back.append(kit.shape('path', { d: `M${left.join('L')}L${right.toReversed().join('L')}Z`, fill: 'var(--ground)' }), pen('M' + left.join('L'), .8 * u), pen('M' + right.join('L'), 1.4 * u), pen(strokes + deep, .6 * u), pen(grass, 1.1 * u),
    pen(`M${n(x)} ${n(y)}C${n(x - 3 * u)} ${n(y - 11 * u)} ${n(x + 6 * u)} ${n(y - 15 * u)} ${n(head[0])} ${n(head[1] + 8 * u)}`, 1.3 * u), piece('leaf', GREEN, x - 12 * u, y - 10 * u, 204, .92, look), piece('leaf', GREEN, x + 14 * u, y - 11 * u, -24, .86, look), ...(today ? [piece(wrote ? 'open' : 'bud', YOURS, ...head, wrote ? 14 : 8, wrote ? 1 : .95, look)] : []));
}

/** Beside these days, whenever the page has drawn their lines: they come after it, and again when a day has more words. */
export function roots(page, night) {
  const side = page.querySelector('.nts.days > .nt-side'); if (!side || 'roots' in side.dataset) return; side.dataset.roots = '';
  const back = svg('m-taproot'); let edge = null;
  const now = () => draw(edge, back, page.querySelector('.db-day.today'), night);
  const find = () => {
    const it = side.querySelector(':scope > .fe'); if (!it || it === edge) return; edge = it;
    if (it.previousElementSibling?.matches('.m-taproot')) return; // a page drawn afresh brings its own
    edge.before(back); new MutationObserver(now).observe(edge, { childList: true }); now();
  };
  new MutationObserver(find).observe(side, { childList: true }); find();
}

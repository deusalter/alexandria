// Under your sources: the tree they grow on, as Haeckel drew descent. Its root is your oldest source and its tip is this year. Each
// source leaves the stem at its own year and ends in what stands for it in your Library; one you do not have is only dotted.
import { between, cited } from '../../js/cited.js';
import * as kit from '../../js/theme-kit.js';
import { rounds } from '../fairsheet/years.js';
import { dice, mix, specimen } from './specimens.js';
import { drawing } from './drawing.js';

const f = (n) => +n.toFixed(1), along = (n, at) => Array.from({ length: n + 1 }, (_, i) => at(i / n));
/** A piece of wood: pts its middle, wide(t) how thick. Paper within, an edge that is heavy in the shade, and strokes across it that make it round. */
function wood(g, pts, wide, u, rnd) {
  const n = pts.length - 1, side = pts.map(([x, y], i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(a[1] - b[1]) / l, (b[0] - a[0]) / l, x, y, wide(i / n) / 2]; });
  const at = (k, s) => side.map(([p, q, x, y, w]) => f(x + p * w * s * k) + ' ' + f(y + q * w * s * k)), left = at(1, 1), right = at(1, -1);
  g.append(kit.shape('path', { class: 'hb-p', d: 'M' + left.join('L') + 'L' + right.toReversed().join('L') + 'Z' }));
  let ink = ''; for (const [s, thin] of [[1, .9], [-1, .9]]) { const out = at(1, s), into = side.map(([p, q, x, y, w]) => { const shade = Math.max(0, (p * s * -.4 + q * s * .9)), k = Math.max(0, w - (thin + 1.1 * shade) * u); return f(x + p * k * s) + ' ' + f(y + q * k * s); }); ink += 'M' + out.join('L') + 'L' + into.toReversed().join('L') + 'Z'; }
  let bark = ''; for (let i = 1; i < n; i++) { const [p, q, x, y, w] = side[i]; if (w < 1.7 * u) continue; const s = q > 0 || (q === 0 && p < 0) ? 1 : -1, long = w * (.7 + .5 * rnd()), t = [q, -p]; bark += `M${f(x + p * w * s)} ${f(y + q * w * s)}q${f(-p * s * long * .5 + t[0] * 2 * u)} ${f(-q * s * long * .5 + t[1] * 2 * u)} ${f(-p * s * long + t[0] * 1.2 * u)} ${f(-q * s * long + t[1] * 1.2 * u)}`; }
  g.append(kit.shape('path', { class: 'hb-k', d: ink }), kit.shape('path', { class: 'hb-bark', d: bark }));
}

function draw(el, all, { w, h, u, under }) {
  const rnd = dice('stem' + all.length), now = new Date().getFullYear(), n = all.length, first = all[0].year, last = Math.max(now, all.at(-1).year), whole = Math.max(40, between(first, last)), svg = kit.shape('svg', { class: 'hb-stem', width: w, height: h });
  // Lying, time runs to the right; standing, it runs up. A place on the stem is [how far along, how far beside it].
  const long = under ? w : h, from = (under ? 118 : 26) * u, to = long - (under ? 96 : 30) * u, at = new Map(all.map((s, i) => [s.year, i])), X = (year) => from + (to - from) * (under ? Math.min(1, between(first, year) / whole) : .2 * between(first, year) / whole + .72 * at.get(year) / n), // where there are many they are told apart by their order
     base = under ? h - 62 * u : w / 2, sway = kit.wander(4), P = under ? (a, b) => [a, base - b] : (a, b) => [base + b, h - a], lean = (a) => sway(a / (150 * u)) * 7 * u;
  const g = kit.shape('g'), stalks = kit.shape('g'), tips = kit.shape('g'), thick = (a) => mix(under ? 21 : 13, 3.4, a / long) * u;
  // The years are measured beside it.
  const years = kit.shape('g', { class: 'years' }); if (under) for (const y of rounds(first, last)) { if (X(y) > w - 40 * u) continue; const label = kit.shape('text', { x: f(X(y)), y: f(h - 12 * u), 'text-anchor': 'middle' }); label.textContent = y < 0 ? -y + ' BC' : y; years.append(kit.shape('path', { d: `M${f(X(y))} ${f(h - 38 * u)}v${f(9 * u)}` }), label); }
  const cell = under ? (w - 60 * u) / n : (h - 60 * u) / Math.ceil(n / 2), size = Math.min(cell * (under ? .92 : 1.02), under ? h * .45 : w * .33), tiny = size < 15 * u;
  // Under the list a twig ends as near above its year as its neighbours let it.
  const ends = all.map((s, i) => mix(30 * u + cell * (i + .5), X(s.year), .75)), gap = Math.min(size * 1.04, cell); if (under) { for (let i = 1; i < n; i++) ends[i] = Math.max(ends[i], ends[i - 1] + gap); let edge = w - 34 * u - size / 2; for (let i = n - 1; i >= 0; i--) { ends[i] = Math.min(ends[i], edge); edge = ends[i] - gap; } }
  all.forEach((s, i) => {
    const a = X(s.year), way = under ? 1 : i % 2 ? 1 : -1, tip = under ? ends[i] : Math.max(a + 14 * u, 34 * u + cell * (Math.floor(i / 2) + .5 + (i % 2) * .4)), high = under ? h - 62 * u - size - 14 * u - (i % 2) * Math.min(26 * u, h * .05) : w * .13, room = under ? high - 10 * u : high;
    // It leaves the stem forwards, as a twig does, and turns to where there is light.
    const p0 = [a, lean(a)], p1 = under ? [a + 26 * u + (tip - a) * .08, room * .62] : [a + 10 * u, way * high * .7], p2 = under ? [tip, room * .38] : [tip - 12 * u, way * high * .7], p3 = under ? [tip, room] : [tip, way * high];
    const at = (t) => { const q = 1 - t; return [0, 1].map((k) => q ** 3 * p0[k] + 3 * q * q * t * p1[k] + 3 * q * t * t * p2[k] + t ** 3 * p3[k]); }, stalk = kit.shape('g', { class: s.on ? 'is-at' : '' }), start = Math.min(thick(a) * .8, 13 * u);
    wood(stalk, along(Math.max(10, Math.round((Math.abs(tip - a) + room) / (9 * u))), (t) => P(...at(t))), (t) => start * (1 - t) ** 1.4 + (tiny ? 1.4 : 2.2) * u, u, rnd); stalks.append(stalk);
    const [x, y] = P(...p3), head = kit.shape('g', { class: s.on ? 'is-at' : '', 'data-year': s.year, 'data-have': !!s.work, 'data-x': f(P(a, 0)[under ? 0 : 1]) });
    if (tiny) head.append(kit.shape('circle', { class: s.work ? 'hb-k' : 'hb-open', cx: f(x), cy: f(y), r: f(Math.max(2 * u, size * .3)) }));
    else {
      const kind = /^(article|chapter|paper)/.test(s.type || '') ? 'article' : undefined, box = new DOMParser().parseFromString(s.work ? drawing(s.work, null, Math.round(size)) : specimen({ id: s.id, offered: true, year: s.year, kind }, { high: size }), 'image/svg+xml').documentElement; box.style.removeProperty('--px');
      const middle = under ? [x, y - size * .5] : [x + way * size * .5, y]; box.setAttribute('style', `--px:${(100 / size).toFixed(3)}px`); for (const [k, v] of Object.entries({ x: middle[0] - size / 2, y: middle[1] - size / 2, width: size, height: size })) box.setAttribute(k, f(v)); head.append(document.importNode(box, true));
    }
    tips.append(head);
  });
  const root = along(70, (t) => { const a = mix(under ? -20 * u : -12 * u, to + (under ? 40 : 14) * u, t); return P(a, lean(a)); }); wood(g, root, (t) => mix(under ? 21 : 13, 3, t) * u, u, rnd);
  svg.append(years, stalks, g, tips); el.append(svg);
}
export const stem = (page) => cited(page, 'habitus', draw);

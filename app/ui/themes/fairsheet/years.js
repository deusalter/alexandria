/* Fair Sheet — what you cite as a coast of years. Beside the list runs a coast from your oldest source to the newest, north
   to south, and the land comes out where many of them lie. At its own year each has a light: its ring is closed when nothing
   is missing in the entry, and open by one bearing for each thing that is. The one you chose is lit. */
import * as kit from '../../js/theme-kit.js';

const NS = 'http://www.w3.org/2000/svg', f = (n) => +n.toFixed(1);
const make = (tag, attrs, ...kids) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); e.append(...kids); return e; };

/** The first year in what the list says of when: "1658", "370 BC", "c. 1321". One without a year has no place on the coast. */
export function yearOf(words) { // a day may stand before it, and a century is no year
  const y = /century|cent\.|\d{5}/i.test(words) ? null : /(?<!\d)\d{4}(?!\d)/.exec(words)?.[0] || words.match(/\d{1,4}/g)?.at(-1); return y ? (/\bB\.?C/.test(words) ? -y : +y) : null;
}
/** The round years between two, five or six at most. There was no year 0. */
export function rounds(from, to) {
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000].find((s) => (to - from) / s <= 6) || 5000, out = [];
  for (let y = Math.ceil(from / step) * step; y <= to; y += step) if (y) out.push(y); return out;
}

/** What you cite: the books of your Library under it are no sources yet. */
function sources(list) {
  return [...list.querySelectorAll('.src.one:not(.shelf, .src-shelf ~ .src)')].map((row) => ({ row, year: yearOf(row.querySelector('.src-when')?.textContent || ''), gaps: row.querySelectorAll('.src-lack > span').length })).filter((s) => s.year !== null);
}

function draw(page, all, W, H, u) {
  const years = all.map((s) => s.year), low = Math.min(...years), high = Math.max(...years), over = Math.max(0, 40 - (high - low)) / 2, a = low - over, b = high + over, top = 26 * u, foot = H - 34 * u, at = (y) => top + (foot - top) * (y - a) / (b - a);
  // How far the land comes out at each height: the sources of the years about it, together.
  const wide = 13 * u, thick = (y) => all.reduce((n, s) => n + Math.exp(-(((y - at(s.year)) / wide) ** 2) / 2), 0), ys = Array.from({ length: Math.ceil(H / 4) + 1 }, (_, i) => Math.min(H, i * 4)), many = ys.map(thick), most = Math.max(4, ...many), reach = (n, y) => W * (.07 + .48 * n / most) * Math.min(1, (y + 2) / (18 * u)) ** .5;   // the land begins under the names
  const coast = 'M' + ys.map((y, i) => f(reach(many[i], y)) + ' ' + y).join('L'), svg = make('svg', { class: all.length > 60 ? 'fs-years many' : 'fs-years', width: W, height: H, 'aria-hidden': 'true' });
  svg.append(...['sh1', 'sh2'].map((c) => make('path', { class: c, d: coast })));
  for (const y of rounds(a, Math.min(b, Math.max(high, new Date().getFullYear())))) { const label = make('text', { x: f(W - 2 * u), y: f(at(y) - 4 * u) }); label.textContent = y < 0 ? -y + ' BC' : y; svg.append(make('path', { class: 'round', d: `M0 ${f(at(y))}H${f(W)}` }), label); }
  svg.append(make('path', { class: 'land', d: `${coast}V${H}H0V0Z` }), make('path', { class: 'coast', d: coast }));
  const same = new Map(); for (const s of [...all].sort((p, q) => p.gaps - q.gaps)) {
    const nth = same.get(s.year) || 0; same.set(s.year, nth + 1); const x = reach(thick(at(s.year)), at(s.year)), y = at(s.year), r = (10 + 4.5 * Math.min(nth, 4)) * u, open = Math.min(6, s.gaps);
    // Out to sea, and to either side of it, a bearing for each thing that is missing.
    const arcs = []; let from = open ? 25 : 0; if (!open) arcs.push(`M${f(x + r)} ${f(y)}a${f(r)} ${f(r)} 0 1 1 ${f(-2 * r)} 0a${f(r)} ${f(r)} 0 1 1 ${f(2 * r)} 0`);
    for (let i = 0; i < open; i++) { const to = from + 360 / open - 50, p = (d) => { const t = d * Math.PI / 180; return f(x + r * Math.cos(t)) + ' ' + f(y + r * Math.sin(t)); }; arcs.push(`M${p(from)}A${f(r)} ${f(r)} 0 ${to - from > 180 ? 1 : 0} 1 ${p(to)}`); from = to + 50; }
    const g = make('g', { class: 'light', 'data-year': s.year, 'data-gaps': s.gaps, 'data-y': f(y) }, make('circle', { class: 'glow', cx: f(x), cy: f(y), r: f(r) }), make('path', { class: 'ring', d: arcs.join('') }), make('circle', { class: 'lamp', cx: f(x), cy: f(y), r: f(2.6 * u) })); s.light = g; svg.append(g);
  }
  page.querySelector(':scope > .fs-years')?.remove(); page.append(svg); return svg;
}

const begun = new WeakSet();
/** Keeps the coast beside the list of this page. */
export function begin(page) {
  const list = page?.querySelector('.pp-list'), side = page?.querySelector('.src-side'); if (!list || !side || begun.has(page)) return; begun.add(page);
  let was = '', all = [], soon = 0;
  const again = () => {
    soon = 0; if (!page.isConnected || kit.state.theme !== 'fairsheet') { was = ''; return; }
    const now = sources(list), box = page.getBoundingClientRect(), u = kit.scale, last = Math.max(...[...side.children].map((c) => c.getBoundingClientRect().bottom)), frame = document.querySelector('.fs-neatline')?.getBoundingClientRect(), left = Math.max(0, (frame?.left || 0) - box.left + 10), under = Math.max(0, box.bottom - (frame?.bottom ?? box.bottom) + 10), top = last - box.top + 22 * u, W = side.offsetWidth - left, H = page.clientHeight - top - under;
    const key = JSON.stringify([now.map((s) => [s.year, s.gaps]), f(W), f(H), f(top), u]);
    if (key === was && page.querySelector(':scope > .fs-years')) now.forEach((s, i) => { s.light = all[i]?.light; });
    else { was = key; if (!now.length || H < 190 * u) page.querySelector(':scope > .fs-years')?.remove(); else Object.assign(draw(page, now, W, H, u).style, { left: left + 'px', top: top + 'px' }); }
    all = now; for (const s of all) { const lit = s.row.getAttribute('aria-selected') === 'true'; s.light?.classList.toggle('lit', lit); if (lit && s.light?.nextSibling) s.light.parentNode.append(s.light); }   // before its neighbours
  }, later = () => { soon ||= requestAnimationFrame(again); };
  new MutationObserver(later).observe(list, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-selected', 'class'] });
  const size = new ResizeObserver(later); size.observe(page); for (const c of side.children) size.observe(c); later();
}

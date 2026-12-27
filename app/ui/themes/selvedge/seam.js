/* In the list of your discoveries two books are sewn together: at the words of each stands a cord in the dye that book has
   in your Library, and under the title the two run towards each other. Kept, they are knotted. Contested, they are only
   crossed and pull apart; dismissed, they never meet. The surer the agent was, the tauter they hang. */
import * as kit from '../../js/theme-kit.js';

/** The book or draft these words are in; none for a note of yours. */
function wholeOf(ref) {
  const id = String(ref || '').split(/[:#]/)[0], text = kit.A.get(id); if (text) return kit.A.get(text.workId || text.manuscriptId);
  return kit.A.works.filter((w) => id.startsWith('t-' + w.id.slice(2) + '-')).sort((a, b) => b.id.length - a.id.length)[0];
}
/** The dye of a side: raspberry for your own words, none for a book that is no longer in your Library. */
function dyeOfSide(ref, dyeOf) { const w = wholeOf(ref); return w ? w.id.startsWith('ms-') ? 'rose' : dyeOf(w) : /^t-/.test(ref) ? 'raw' : 'rose'; }
const RAW = ['#7A6642', '#C6AE7C', '#F4E8CC']; // silk as it is before the dye
const n = (x) => Math.round(x * 10) / 10;

/** One cord along a path: its shadow, its body, and the turns of its thread. */
function cord(path, dye, tint, night, u) {
  const lift = night ? dye === 'ink' ? .34 : .1 : 0, line = (tone, wide, more) => kit.shape('path', { d: path, stroke: dye === 'raw' ? RAW[Math.round(tone * 2.7)] : tint(dye, Math.min(.95, tone + lift)), 'stroke-width': n(wide * u), ...more });
  const g = kit.shape('g', { 'data-dye': dye }); g.append(line(.14, 5), line(.44, 3.6), line(.74, 1.5, { 'stroke-dasharray': `${n(1.8 * u)} ${n(3.4 * u)}` })); return g;
}

/** The words of a book, held at their side by a running stitch. */
function stitch(x, top, foot, dye, tint, night, u) {
  const many = Math.max(2, Math.round((foot - top) / (11 * u))), long = (foot - top) / many;
  return cord(Array.from({ length: many }, (_, i) => `M${n(x + .9 * u)} ${n(top + long * (i + .12))}L${n(x - .9 * u)} ${n(top + long * (i + .76))}`).join(''), dye, tint, night, u);
}

function seam({ W, H, left, right, top, foot, mid }, dyes, status, slack, tint, night, u) {
  const svg = kit.shape('svg', { class: 'sv-seam', width: W, height: H, 'aria-hidden': 'true', 'data-dyes': dyes.join(' '), 'data-status': status }); svg.append(...[left, right].map((x, i) => stitch(x, top, mid ? foot - 3 * u : foot, dyes[i], tint, night, u))); if (!mid) return svg;
  // From the last stitch it hangs under the title to the middle.
  const near = foot + 8 * u, y = near + Math.max(0, H - u - near) * [0, .5, 1][slack], x = (left + right) / 2, reach = right - x; svg.dataset.sag = slack;
  const half = (from, way) => {
    const far = { dismissed: .46, contested: .1 }[status] || 0, to = x - way * reach * far, down = foot - 2 * u, run = Math.abs(to - from);
    const end = status === 'dismissed' ? `c${n(way * 6 * u)} 0 ${n(way * 11 * u)} ${n(-3 * u)} ${n(way * 9 * u)} ${n(-8 * u)}` : status === 'contested' ? `l${n(way * 6 * u)} ${n(-6 * u)}l${n(way * 5 * u)} ${n(10 * u)}l${n(way * 6 * u)} ${n(-7 * u)}` : '';
    return `M${n(from)} ${n(down)}C${n(from + way * 3 * u)} ${n((down + y) / 2 + 3 * u)} ${n(from + way * run * .22)} ${n(y - u)} ${n(from + way * run * .45)} ${n(y)}S${n(to - way * run * .2)} ${n(y)} ${n(to)} ${n(y)}${end}`;
  };
  svg.append(cord(half(left, 1), dyes[0], tint, night, u), cord(half(right, -1), dyes[1], tint, night, u));
  if (status === 'kept') { // a reef knot, and the two ends of it
    const s = 8 * u, loop = (k) => `M${n(x - k * s)} ${n(y - 3 * u)}C${n(x + k * s * .2)} ${n(y - 6 * u)} ${n(x + k * s * .9)} ${n(y - 4 * u)} ${n(x + k * s * .8)} ${n(y + u)}S${n(x - k * s * .3)} ${n(y + 4 * u)} ${n(x - k * s * .5)} ${n(y + 9 * u)}`;
    svg.append(cord(loop(1), dyes[0], tint, night, u), cord(loop(-1), dyes[1], tint, night, u));
  }
  return svg;
}

/** Sews the rows of a list, and those that come when it is scrolled. */
export function sew(list, tint, dyeOf) {
  if (list._sewn) return; list._sewn = true; // another light draws the whole list again
  const view = list.querySelector('.ix-view'), body = list.querySelector('.ix-body'), night = kit.state.light === 'night', items = new Map((kit.A.discoveries || []).map((d) => [d.id, d])), made = new Map(), cloth = kit.h('div', { class: 'sv-seams', 'aria-hidden': 'true' }); let shape = '', plain = null, size = 0; view.append(cloth); // a layer of its own: the list is made anew with every step of a scroll, and what is sewn stays
  function draw() {
    if (kit.state.theme !== 'selvedge') return; const rows = [...body.children], few = list.classList.contains('few'), now = [size, list.className, rows[0]?.style.height, few && rows.length].join(); if (now !== shape) { shape = now; made.clear(); cloth.replaceChildren(); plain = null; cloth.style.top = body.offsetTop + 'px'; }
    const here = new Set();
    for (const row of rows) {
      const d = items.get(row.dataset.id); if (!d) continue; let svg = made.get(d.id);
      if (!svg) {
        const box = row.getBoundingClientRect(), of = (e) => { const b = e.getBoundingClientRect(); return { left: b.left - box.left, right: b.right - box.left, top: b.top - box.top, bottom: b.bottom - box.top }; }, u = kit.scale;
        if (few || !plain) {
          const [a, b] = [...row.querySelectorAll('.ix-words')].map(of), t = of(row.querySelector('.ix-title')), gap = t.left - a.right; plain = { W: box.width, H: box.height, left: a.right + gap * .45, right: b.left - gap * .45 };
          Object.assign(plain, few ? { top: Math.min(a.top, b.top, t.top), foot: Math.max(a.bottom, b.bottom, t.bottom) - 2 * u, mid: true } : { top: 5 * u, foot: box.height - 5 * u });
        }
        svg = seam(plain, d.nodes.slice(0, 2).map((x) => dyeOfSide(x.ref, dyeOf)), d.status, d.strength >= .85 ? 0 : d.strength >= .68 ? 1 : 2, tint, night, u); svg.dataset.of = d.id; made.set(d.id, svg);
      }
      here.add(svg); if (svg.style.top !== row.style.top) svg.style.top = row.style.top; if (svg.parentNode !== cloth) cloth.append(svg);
    }
    for (const svg of [...cloth.children]) if (!here.has(svg)) svg.remove();
  }
  new MutationObserver(draw).observe(body, { childList: true }); new ResizeObserver(() => { size++; draw(); }).observe(view); draw();
}

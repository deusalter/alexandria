/* On the page of your sources a thread runs from every year towards the name: the longer, the older the work is. It has the
   dye of its hank when the book is in your Library, and is undyed when it is not. An entry with all it needs is tied off;
   one that is unfinished frays, into one strand more for each thing it lacks. */
import * as kit from '../../js/theme-kit.js';

const n = (x) => Math.round(x * 10) / 10, OLDEST = 4000, RAW = [['#7A6642', '#C6AE7C', '#F4E8CC'], ['#6E5F45', '#BFA97C', '#F1E4C6']]; // silk as it is before the dye
/** How old: 0 for this year, 1 for four thousand years; null when no year is said. A day may stand before the year. */
export function ageOf(said, now = new Date().getFullYear()) {
  const year = /(?<!\d)\d{4}(?!\d)/.exec(said)?.[0] || said.match(/\d{1,4}/g)?.at(-1); if (!year || /\d{5}|century|cent\./i.test(said)) return null;
  const ago = now - (/\bB\.?C/i.test(said) ? 1 - Number(year) : Number(year)); return ago < 0 ? null : Math.min(1, Math.log1p(ago) / Math.log1p(OLDEST));
}

/** Where the last letter of these stands. */
function endOf(el) { // only of letters: a box may be wider than its words
  const r = document.createRange(), all = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let end = el.getBoundingClientRect().left; for (let t; (t = all.nextNode());) { if (t.parentNode.closest('.sr-only')) continue; r.selectNodeContents(t); for (const b of r.getClientRects()) end = Math.max(end, b.right); } return end;
}

export function hang(list, tint) {
  if (list._aged) return list._aged(); const svg = kit.shape('svg', { class: 'sv-ages', 'aria-hidden': 'true' }); let frame = 0, was = '';
  function draw() {
    frame = 0; if (!list.isConnected || kit.state.theme !== 'selvedge') return; const u = kit.scale, top = list.getBoundingClientRect(), night = kit.state.light === 'night', all = [];
    for (const row of list.querySelectorAll('.src.one:not(.open)')) {
      const when = row.querySelector('.src-when'), who = row.querySelector('.src-who'), age = when && ageOf(when.textContent); if (age == null) continue;
      const r = document.createRange(); r.selectNodeContents(when); const y = r.getBoundingClientRect(), w = who.getBoundingClientRect(), beside = w.top < y.bottom && w.bottom > y.top && w.right <= y.left, name = !beside ? row.getBoundingClientRect().left : row.classList.contains('again') ? w.left + parseFloat(getComputedStyle(who).fontSize) * 1.9 : endOf(who);
      all.push({ row, age, right: y.left - top.left - 10 * u, y: y.top + y.height / 2 - top.top + list.scrollTop, free: y.left - name - 44 * u, dye: row.querySelector('[data-sv-dye]')?.dataset.svDye || 'raw', shelf: row.previousElementSibling?.matches('.src-shelf') || (all.at(-1)?.shelf && row.previousElementSibling === all.at(-1).row), lacks: row.querySelectorAll('.src-lack > span').length });
    }
    // One measure for the whole list, so that they can be compared: as long as fits beside every name that leaves room at all. What is of this year has no age, and no thread.
    const roomy = all.filter((x) => x.free / x.age >= 130 * u), whole = Math.min(230 * u, ...roomy.map((x) => x.free / x.age)), rooms = roomy.filter((x) => x.age * whole >= 12 * u), key = JSON.stringify([whole, night, rooms.map(({ row, ...x }) => x)]); if (key === was && svg.isConnected) return; was = key;
    const by = new Map(), put = (dye, d) => by.set(dye, (by.get(dye) || '') + d);
    rooms.forEach(({ row, age, right, y, dye, shelf, lacks }, i) => {
      const long = age * whole, left = right - long, rough = kit.wander(i + 3), at = (x) => y + (rough((right - x) / (46 * u)) * 2.2 + Math.sin(Math.PI * (right - x) / long) * 3) * u * Math.min(1, (right - x) / (30 * u)); let d = `M${n(right)} ${n(at(right))}`; for (let x = right - 9 * u; x > left + 5 * u; x -= 9 * u) d += `L${n(x)} ${n(at(x))}`; const e = at(left); d += `L${n(left)} ${n(e)}`;
      if (lacks) for (let k = 0; k <= lacks; k++) { const w = -1 + 2 * k / lacks; d += `M${n(left)} ${n(e)}c${n(-6 * u)} 0 ${n(-9 * u)} ${n(w * 8 * u)} ${n(-19 * u)} ${n(w * 7 * u + (k % 2) * 1.5 * u)}`; }
      else if (!shelf) d += `M${n(left + 5 * u)} ${n(e - 4.5 * u)}C${n(left - 6 * u)} ${n(e - 6 * u)} ${n(left - 6 * u)} ${n(e + 6 * u)} ${n(left + 1.5 * u)} ${n(e + 4.5 * u)}S${n(left + 5 * u)} ${n(e - 5 * u)} ${n(left - 9 * u)} ${n(e + 1 * u)}`;
      put(dye, d);
    });
    const line = (dye, d, tone, wide, more) => kit.shape('path', { d, 'data-dye': dye, stroke: dye === 'raw' ? RAW[night ? 1 : 0][tone < .3 ? 0 : tone < .7 ? 1 : 2] : tint(dye, Math.min(.95, tone + (night ? dye === 'ink' ? .34 : .1 : 0))), 'stroke-width': n(wide * u), ...more });
    svg.replaceChildren(...[...by].flatMap(([dye, d]) => [line(dye, d, .14, 5), line(dye, d, .46, 3.7), line(dye, d, .78, 1.5, { 'stroke-dasharray': `${n(1.8 * u)} ${n(3.2 * u)}` })]));
    svg.dataset.long = rooms.map((x) => n(x.age * whole)).join(' '); svg.dataset.loose = rooms.map((x) => x.shelf ? '-' : x.lacks).join(' '); svg.dataset.dyes = rooms.map((x) => x.dye).join(' '); if (svg.parentNode !== list) list.append(svg);
  }
  const soon = () => { frame ||= requestAnimationFrame(draw); }; list._aged = () => { was = ''; soon(); };
  new MutationObserver(soon).observe(list, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-sv-dye', 'class'] }); new ResizeObserver(soon).observe(list); soon();
}

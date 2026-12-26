// What grows in the margin of a list of notes. A folder is a plant: it is rooted at the oldest note and has put out a leaf for
// every one since, up to the newest at its tip. A leaf has much colour while its note was written on lately and little when that is
// long ago; notes of one folder inside share a dye of their own, and a note of which the list has no words to show is a bud. In the trash the leaves have
// fallen: each is still green on its first days, then yellow, then red, and after three months only its veins are left.
import * as kit from '../../js/theme-kit.js';
import { Grow as G } from './grow.js';
import { days } from './days.js';
import { daysAgo, leaf, net, numberOf } from './leaf.js';

const X = 6.5, IN = ['ochre', 'slate', 'rose', 'russet'], n = (v) => +v.toFixed(1); // where the stem is, in units
const sheet = (name, box, ...parts) => { const s = kit.shape('svg', { class: 'm-grown ' + name, viewBox: box, 'aria-hidden': 'true', focusable: 'false' }); s.append(...parts); return s; };
const pen = (d, w, more) => kit.shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': n(w), 'stroke-linecap': 'round', ...more });
/** How much colour is left after so many days: all of it for a week, a sixth after a year. */
export const left = (days) => (days == null ? .5 : Math.max(.16, 1 - .84 * Math.min(1, Math.log(Math.max(1, days / 7)) / Math.log(52))));

function folder(list, night) {
  const rows = [...list.querySelectorAll(':scope > a.fp-row')]; list.querySelectorAll('.m-grown, .m-foot').forEach((e) => e.remove()); if (!rows.length) return;
  const seed = numberOf(kit.state.route.arg || ''), sway = kit.wander(seed), at = (y) => X + 2.6 * sway(y * .8), thick = (i) => 1.2 + Math.min(1, i / 24) * 1.8;
  const insides = [...new Set(rows.map((r) => r.querySelector('.fp-in')?.textContent).filter(Boolean))].sort();
  let days = null;
  rows.forEach((row, i) => {
    const said = row.querySelector('.fp-when')?.textContent; if (said) days = daysAgo(said);
    const inside = row.querySelector('.fp-in')?.textContent, me = numberOf(decodeURIComponent(row.getAttribute('href'))), a = i ? at(i) : X + 5, m = at(i + .5), b = at(i + 1), w = thick(i), words = row.querySelector('.fp-opening'), knee = words ? 53 : 42; // how far down the row its leaf leaves the stem
    const top = i ? `M${n(a)} 0C${n(a)} 18 ${n(m)} 30 ${n(m)} ${knee}` : `M${n(X + 9)} 15C${n(X + 13)} 13 ${n(X + 14)} 7 ${n(X + 9)} 6C${n(X + 2)} 5 ${n(m - 1)} 22 ${n(m)} ${knee}`; // the tip is still rolled up
    const grown = kit.shape('g', {}); grown.dataset.days = days ?? '';
    if (words) { const l = leaf(me, { dye: inside ? IN[insides.indexOf(inside) % IN.length] : 'green', much: left(days), night }), size = .9 + .16 * sway(i * 1.7 + 80); l.setAttribute('transform', `translate(${n(m)} ${knee}) rotate(${n(5 + 5 * sway(i * 2.3 + 40))}) scale(${n(size * 100) / 100})`); grown.append(l); }
    else { const x = m + 8, d = `M${n(x)} ${knee + 1}C${n(x + 6)} ${knee - 6} ${n(x + 17)} ${knee - 4} ${n(x + 24)} ${knee + 2}C${n(x + 16)} ${knee + 7} ${n(x + 6)} ${knee + 7} ${n(x)} ${knee + 1}`; grown.append(kit.shape('path', { d, fill: '#4F8052', opacity: .5 }), pen(`M${n(m)} ${knee}L${n(x)} ${knee + 1}`, 1), kit.shape('path', { class: 'm-unopened', d: d + `M${n(x)} ${knee + 1}Q${n(x + 12)} ${knee - 1} ${n(x + 24)} ${knee + 2}`, fill: 'none', stroke: 'currentColor', 'stroke-width': .9 })); }
    row.style.setProperty('--knee', knee);
    row.append(sheet('m-up', '0 0 116 84', pen(top, w), grown),
      sheet('m-on', '0 0 24 100', pen(`M${n(m)} 0C${n(m)} 45 ${n(b)} 55 ${n(b)} 100`, w * kit.scale, { 'vector-effect': 'non-scaling-stroke' })));
    row.querySelector('.m-on').setAttribute('preserveAspectRatio', 'none');
  });
  // Where the first note is, it stands in the ground; while there are more to come, it goes on.
  if (list.querySelector(':scope > .fp-row ~ button.mbt')) return;
  const x = at(rows.length), r = G.rng(seed + 31), roots = [[1.5, 50, 2.2], [1.05, 58, 1.7], [.6, 62, 1.5], [2, 22, 1.2], [.28, 50, 1.1]].flatMap(([turn, long, w]) => G.root(r, x, 0, turn, long, w, 2, 'earth')).filter(({ p }) => p.every((v, i) => (i % 3 !== 1 || v > -1) && (i % 3 || v < 106))).map(({ p }) => { let d = ''; for (let i = 0; i < p.length; i += 3) d += (i ? 'L' : 'M') + n(p[i]) + ' ' + n(p[i + 1]); return pen(d, Math.max(.45, p[5] * .8)); });
  rows.at(-1).after(kit.h('div', { class: 'm-foot', 'aria-hidden': 'true' }, sheet('m-roots', '0 0 116 56', ...roots)));
}

/** The colour of a leaf so many days after it fell, and how much of it there is. */
export const dried = (days) => (days == null ? ['russet', .5] : days < 4 ? ['green', 1] : days < 22 ? ['ochre', 1] : days < 92 ? ['russet', Math.max(.35, 1 - (days - 22) / 110)] : [null, 0]);
function trash(list, night) {
  const rows = [...list.querySelectorAll(':scope > .tr-row')]; list.querySelectorAll('.m-grown').forEach((e) => e.remove()); let days = null;
  for (const row of rows) {
    const said = row.querySelector('.fp-when')?.textContent; if (said) days = daysAgo(said);
    const me = numberOf(row.querySelector('b').textContent), r = G.rng(me + 1), [dye, much] = dried(days), l = leaf(me, { dye, much, night }), turn = (r() < .5 ? 180 : 0) + (r() - .5) * 44, fallen = kit.shape('g', { transform: `translate(55 27) rotate(${n(turn)}) scale(.92) translate(-41 0)` });
    if (!dye) l.append(net(me)); l.append(pen(`M0 0q-4 ${n((r() - .5) * 5)} -8 ${n((r() - .5) * 9)}`, 1.1)); l.dataset.days = days ?? ''; fallen.append(l);
    const s = sheet('m-fallen', '0 0 104 54', fallen); s.setAttribute('preserveAspectRatio', 'xMidYMin meet'); row.lastElementChild.before(s); // “Put back” stays the last in its row
  }
}

/** The rows come after the page and may come again, so it is drawn whenever they have changed. */
export function margin(main, night) {
  const page = main.querySelector('.nts > .nt-leaf'), what = (kit.state.route.arg || '').split('/')[0]; if (!page || page.dataset.grows) return; page.dataset.grows = what;
  if (!['f', 'trash'].includes(what)) return days(page, night);
  const grow = () => { // nothing is done where every row has its piece, and no more of them came or went
    const list = page.querySelector('.fp:not(.cs)'); if (!list) return; const rows = [...list.querySelectorAll(what === 'f' ? ':scope > a.fp-row' : ':scope > .tr-row')], more = list.querySelector(':scope > button.mbt');
    if (rows.length && (!rows.every((r) => r.querySelector('.m-grown')) || (what === 'f' && !more === !list.querySelector('.m-foot')))) (what === 'f' ? folder : trash)(list, night);
  };
  grow(); new MutationObserver(grow).observe(page, { childList: true, subtree: true });
}

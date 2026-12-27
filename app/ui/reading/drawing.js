import { shape, wander } from '../js/dom.js';
import { shift } from './days.js';

const dyes = ['green', 'russet', 'slate', 'ochre', 'rose'];
export const pigment = (i, orbit) => orbit
  ? ['#66b7e7', '#ed8d83', '#88bd72', '#f1cb51', '#b19eee'][i % 5]
  : ['#4F8052', '#C2491F', '#2D5FA8', '#E0A92E', '#B8324A'][i % 5];
export const turn = i => 'hue-rotate(' + (Math.floor(i / 5) * 41) + 'deg)';
const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
export function draw(svg, { days, books, orbit, mordant, night, select, describe, active, leaf }) {
  const single = days.length === 1, first = days[0].date, last = days.at(-1).date;
  const short = last <= shift(first, 6), year = +first.slice(0, 4);
  const key = new Map(days.map(day => [day.date, day]));
  const dates = short ? Array.from({ length: single ? 1 : 7 }, (_, i) => shift(first, i)) : [];
  const rnd = wander(614);
  svg.setAttribute('viewBox', orbit ? '-450 -450 900 900' : '0 0 1700 520');
  function add(type, attrs, parent = svg) { const el = shape(type, attrs); parent.append(el); return el; }
  function label(x, y, s, size = 23) { add('text', { x, y, 'text-anchor': 'middle', 'font-size': size }).textContent = s; }
  const line = (d, stroke = 'var(--ground-soft)', w = 1.5, parent, opacity = 1) => add('path', { d, fill: 'none', stroke, 'stroke-width': w, opacity, 'stroke-linecap': 'round' }, parent);
  function mark(x, y, angle, length, day, n) {
    const i = books.get(day.main).colour, ink = pigment(i, orbit);
    const g = add('g', { transform: `translate(${x} ${y}) rotate(${angle})`, role: 'button', tabindex: day === active ? 0 : -1,
      'aria-label': describe(day), 'aria-pressed': String(day === active), 'data-date': day.date, class: 'yr-mark' });
    add('title', {}, g).textContent = describe(day);
    add('rect', { x: 0, y: -10, width: length, height: 20, fill: 'transparent' }, g);
    const body = add('g', { style: 'filter:' + turn(i) }, g);
    if (orbit) {
      const count = short ? 18 : 5;
      for (let j = 0; j < count; j++) {
        const t = (j / count - .5) * length * (short ? .19 : .08);
        line(`M${length * .05 * (1 + rnd(n + j))} ${t} q ${length * .38} ${t * .65 - 5} ${length * (.93 + .07 * rnd(j + n))} ${-t * .65 + 3}`, ink, 1.9 + rnd(j), body, .73 + .24 * rnd(n + j));
      }
      line(`M-1 1 Q${length * .65} -3 ${length + 4} 3`, 'var(--ink)', 1, body, .65);
    } else if (mordant) {
      const el = leaf(13 + n, { dye: dyes[i % 5], much: .95, night });
      el.setAttribute('transform', 'scale(' + length / 84 + ')'); body.append(el);
    } else {
      const l = length;
      add('path', { d: `M0 0 Q${l * .43} ${-l * .28} ${l} 0 Q${l * .56} ${l * .3} 0 0`, fill: ink, stroke: 'currentColor' }, body);
      line('M0 0L' + l + ' 0', 'currentColor', 1, body);
    }
    const tip = add('g', { class: 'yr-tip', transform: 'translate(' + (length + 9) + ' 0)' }, g);
    for (let j = 0; j < 5; j++) add('path', { d: 'M0 0Q-5 -9 0 -10Q5 -9 0 0', fill: 'var(--accent)', transform: 'rotate(' + j * 72 + ')' }, tip);
    g.addEventListener('click', () => select(day));
    g.addEventListener('keydown', e => {
      const a = days.indexOf(day), k = e.key;
      const to = { Home: 0, End: days.length - 1, ArrowRight: a + 1, ArrowDown: a - 1, ArrowLeft: a - 1, ArrowUp: a + 1, Enter: a, ' ': a }[k];
      if (to == null) return;
      e.preventDefault(); e.stopPropagation();
      select(days[Math.max(0, Math.min(days.length - 1, to))], true);
    });
  }
  if (orbit) {
    const pos = (t, r) => [Math.sin(t * 2 * Math.PI) * r, -Math.cos(t * 2 * Math.PI) * r];
    const total = new Date(year, 1, 29).getMonth() === 1 ? 366 : 365;
    for (const [i, day] of days.entries()) {
      const a = single ? .12 : short ? dates.indexOf(day.date) / 7 : (Date.parse(day.date) - Date.UTC(year, 0, 1)) / 86400000 / total;
      const l = short ? 90 + Math.min(130, day.seconds / 30) : 22 + Math.min(109, day.seconds / 35);
      mark(...pos(a, short ? 160 : 247), a * 360 - 90 + (short ? 13 : 5 * rnd(i)), l, day, i);
    }
    if (!single) (short ? dates.map(d => new Date(d + 'T12:00').toLocaleDateString('en', { weekday: 'short' })) : months)
      .forEach((s, i, list) => label(...pos(i / list.length, 413), s));
    label(0, 8, String(days.length), 114);
    label(0, 59, single ? 'evening' : short ? 'days this week' : 'days this year', 29);
  } else if (short) {
    const p = line(single ? 'M525 387 Q780 335 852 303 T1155 249' : 'M20 278 C390 165 540 398 875 270 S1360 229 1680 271', 'var(--ground-ink)', 2);
    for (const [i, date] of dates.entries()) {
      const { x, y } = p.getPointAtLength(p.getTotalLength() * (single ? .4 : .06 + i * .14)), day = key.get(date);
      if (day) {
        mark(x, y, i % 2 ? 44 : -51, single ? 295 : 78 + Math.min(109, day.seconds / 32), day, i);
        if (!single) label(x, y + (i % 2 ? -24 : 42), Math.round(day.seconds / 60) + ' min');
      }
      if (!single) label(x, 485, new Date(date + 'T12:00').toLocaleDateString('en', { weekday: 'short', day: 'numeric' }));
    }
  } else {
    months.forEach((name, j) => {
      const x = 70 + j * 141.5, b = 14 * Math.sin(j * 9), date = year + '-' + String(j + 1).padStart(2, '0') + '-01';
      const n = new Date(year, j + 1, 0).getDate();
      label(x, 484, name);
      const p = line(`M${x} 450 c${b * 3} -126 ${-b * 3} -233 ${b} ${-n * 11.8 - 19}`);
      for (let d = 0; d < n; d++) {
        const pt = p.getPointAtLength(13 + 11.8 * d), day = key.get(shift(date, d));
        if (day) mark(pt.x, pt.y, (d % 2 ? -151 : -29) + 6 * rnd(d + j), 17 + Math.min(48, day.seconds / 80), day, d + j * 31);
        else add('circle', { cx: pt.x, cy: pt.y, r: 2.3, stroke: 'var(--ground-soft)', fill: 'var(--ground)' });
      }
    });
  }
}

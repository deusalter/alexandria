// Over each month of your days lies its table of the moon: every evening's moon as it stood, and under each day on which you wrote a
// red cut, as long as what you wrote. Pressing a day goes to it. The heading of the month makes the room (theme.css), so nothing moves.
import { on } from '../../js/bus.js';
import * as kit from '../../js/theme-kit.js';

const NS = 'http://www.w3.org/2000/svg', RAD = Math.PI / 180, f = (x) => Math.round(x * 100) / 100, two = (n) => String(n).padStart(2, '0');

/** How far the moon is on its way from one new moon to the next, 0 to 1, .5 when it is full (Meeus, Astronomical Algorithms, 48). */
export function moon(date) {
  const T = (date / 864e5 + 2440587.5 - 2451545) / 36525, D = 297.8501921 + 445267.1114034 * T - .0018819 * T * T, M = 357.5291092 + 35999.0502909 * T, N = 134.9633964 + 477198.8675055 * T + .0087414 * T * T, s = (x) => Math.sin(x * RAD);
  const angle = D + 6.289 * s(N) - 2.1 * s(M) + 1.274 * s(2 * D - N) + .658 * s(2 * D) + .214 * s(2 * N) + .11 * s(D);
  return ((angle / 360) % 1 + 1) % 1;
}
/** The dark of a moon of this age, about x, y: the old side of the new moon, the new side of the old one, as from the north of the earth. */
function dark(age, x, y, r) {
  const wide = f(Math.abs(Math.cos(age * 2 * Math.PI)) * r), up = `M${f(x)} ${f(y - r)}`, down = `${f(x)} ${f(y + r)}`, back = `${f(x)} ${f(y - r)}`, waxing = age < .5, more = age < .25 || age > .75; // more than half of it is dark
  return `${up}A${f(r)} ${f(r)} 0 0 ${waxing ? 0 : 1} ${down}A${wide} ${f(r)} 0 0 ${waxing === more ? 0 : 1} ${back}Z`;
}

function table({ w, u, year, month, wrote, there, most, today }) { // there: the days that have a place in the list
  const days = new Date(year, month + 1, 0).getDate(), pad = 11 * u, each = (w - 2 * pad) / 31, r = Math.min(10 * u, each * .44), y = 17 * u, foot = 34 * u, at = (d) => pad + (d - .5) * each, paths = { round: '', dark: '', ticks: '', long: '', cut: '', now: '', go: '' };
  for (let d = 1; d <= days; d++) {
    const x = at(d), age = moon(new Date(year, month, d, 21)), size = wrote.get(d) || 0;
    paths.round += `M${f(x - r)} ${f(y)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`; paths.dark += dark(age, x, y, r);
    if (size) paths.cut += `M${f(x)} ${f(foot)}v${f((4 + 18 * Math.sqrt(size / most)) * u)}`;
  }
  for (const d of there) paths.go += `M${f(pad + (d - 1) * each)} 0h${f(each)}V${f(58 * u)}h${f(-each)}Z`;
  // The scale: a cut between two days, a long one where a week begins.
  for (let d = 1; d <= days + 1; d++) paths[new Date(year, month, d).getDay() === 1 || d === 1 || d > days ? 'long' : 'ticks'] += `M${f(pad + (d - 1) * each)} ${f(foot)}v${f((new Date(year, month, d).getDay() === 1 || d === 1 || d > days ? -6 : -3) * u)}`;
  if (today) paths.now = `M${f(at(today))} ${f(1 * u)}l${f(-3 * u)} ${f(-5 * u)}h${f(6 * u)}Z`;
  const el = document.createElementNS(NS, 'svg'); for (const [k, v] of Object.entries({ class: 'pe-moons', width: f(w), height: f(58 * u), 'aria-hidden': 'true', 'data-month': `${year}-${two(month + 1)}`, 'data-days': days, 'data-wrote': [...wrote.keys()].sort((a, b) => a - b).join(' ') })) el.setAttribute(k, v);
  el.innerHTML = `<path class="m-ln" d="M0 ${f(foot)}H${f(w)}"/>` + Object.entries(paths).filter(([, d]) => d).map(([k, d]) => `<path class="m-${k}" d="${d}"/>`).join('');
  el.addEventListener('click', (e) => { const d = Math.floor((e.clientX - el.getBoundingClientRect().left - pad) / each) + 1; el.dispatchEvent(new CustomEvent('moon', { bubbles: true, detail: `${year}-${two(month + 1)}-${two(d)}` })); });
  return el;
}

const YOU = ['human', 'you', 'owner'], long = (x) => [].concat(x.text || []).join('\n').trim().length, mine = (x) => !x.turns && (!x.voice || YOU.includes(x.voice));
/** How much of yours stands in a row of the list, in letters. The field of a day that has words already holds one paragraph of it:
    such a day is as long as the archive has it, which knows what you write a moment after you wrote it. */
function lengthOf(row, rows) {
  const x = kit.A.get(row.dataset.id), first = row.querySelector('textarea.db-write');
  if (first) return first.value.trim().length; // a day without words yet: this field is all of it
  if (x && 'quote' in x) return (x.note || x.quote || '').length;
  if (x) return mine(x) ? long(x) : 0; // somebody else wrote it, or an agent
  if (row.dataset.id !== 'today') return 0;
  const others = new Set(rows.map((r) => r.dataset.id)); return kit.A.memories.reduce((sum, m) => sum + (m.date === row.dataset.date && mine(m) && !others.has(m.id) ? long(m) : 0), 0);
}
/** The longest day in steps, so that all the other cuts do not change with every word of it. */
const step = (most) => 2 ** (Math.ceil(Math.log2(Math.max(1, most)) * 2) / 2);

let going = null; // the one that looks after the page
export function moons(main) {
  let timer = 0, writing = 0, at = null; // at: the day you write on
  const here = () => main.isConnected && document.documentElement.dataset.theme === 'engine' && kit.state.route.surface === 'human-memory';
  function look(afresh = false) {
    if (!here()) return stop();
    const list = main.querySelector('.nts.days .db:not(.is-first)'); if (!list) return;
    const heads = [...list.querySelectorAll(':scope > .db-month')]; if (!afresh && heads.every((h) => h.dataset.moons !== undefined)) return;
    if (heads.length) draw(heads);
  }
  let scale = 1; const wrote = new WeakMap(), root = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16; // wrote: heading → its days
  function read(head) {
    const rows = [], days = new Map(); for (let at = head.nextElementSibling; at && !at.matches('.db-month'); at = at.nextElementSibling) if (at.matches('.db-day')) rows.push(at);
    for (const row of rows) { const size = lengthOf(row, rows), d = +row.dataset.date.slice(8, 10); if (size) days.set(d, (days.get(d) || 0) + size); }
    const is = rows[0]?.dataset.date.slice(0, 7); wrote.set(head, { days, there: new Set(rows.map((r) => +r.dataset.date.slice(8, 10))), is: rows.every((r) => r.dataset.date.slice(0, 7) === is) ? is : null }); // null: put in another order, by an agent
    return Math.max(1, ...days.values());
  }
  /** Draws these months, or all of them when one has a day longer than any before. */
  function draw(heads, all = heads) {
    const longest = step(Math.max(...heads.map(read))); if (heads === all) scale = longest; else if (longest > scale) { scale = longest; heads = all; }
    const u = kit.scale * root, w = all[0].parentElement.clientWidth, now = new Date();
    const drawn = heads.map((head) => { const { is, days, there } = wrote.get(head) || {}; if (!is) return null; const year = +is.slice(0, 4), month = +is.slice(5, 7) - 1; return table({ w, u, year, month, wrote: days, there, most: scale, today: now.getFullYear() === year && now.getMonth() === month ? now.getDate() : 0 }); });
    heads.forEach((head, i) => { head.dataset.moons = drawn[i] ? 'yes' : 'no'; head.querySelector('.pe-moons')?.remove(); if (drawn[i]) head.append(drawn[i]); });
  }
  const soon = () => { clearTimeout(timer); timer = setTimeout(look, 400, true); };
  const again = () => { if (!here() || !at?.isConnected) return; let head = at; while (head && !head.matches('.db-month')) head = head.previousElementSibling; if (head?.dataset.moons === 'yes') draw([head], [...head.parentElement.querySelectorAll(':scope > .db-month')]); };
  const typed = (e) => { at = e.target.closest?.('.db-day') || at; if (e.target.matches?.('textarea.db-write')) { clearTimeout(writing); writing = setTimeout(again, 400); } };
  const saved = on('notes:changed', again); // the archive has what you wrote
  // The days on the way are measured only once they are in sight: it looks again until the day stands still.
  const goTo = (e) => {
    const list = e.target.closest('.db'), row = list?.querySelector(`.db-day[data-date="${e.detail}"]`); if (!row) return; let left = 6;
    const step = () => { const to = row === list.querySelector('.db-day') ? 0 : row.offsetTop - 60, was = list.scrollTop; list.scrollTop = to; if (left-- && (left > 3 || Math.abs(list.scrollTop - was) > 1)) requestAnimationFrame(step); }; step();
  };
  const watch = new MutationObserver(() => look()); let first = true;
  const wide = new ResizeObserver(() => { if (first) first = false; else soon(); });
  const stop = () => { watch.disconnect(); wide.disconnect(); clearTimeout(timer); main.removeEventListener('moon', goTo); main.removeEventListener('input', typed); clearTimeout(writing); saved(); if (going === stop) going = null; };
  going?.(); going = stop; watch.observe(main, { childList: true, subtree: true }); wide.observe(main); main.addEventListener('moon', goTo); main.addEventListener('input', typed); look(true);
}

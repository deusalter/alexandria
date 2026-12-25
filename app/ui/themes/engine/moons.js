// Over each month of your days lies its table of the moon: every evening's moon as it stood, and under each day on which you wrote a
// red cut, as long as what you wrote. Pressing a day goes to it. The heading of the month makes the room (theme.css), so nothing moves.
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

function table({ w, u, year, month, wrote, most, today }) {
  const days = new Date(year, month + 1, 0).getDate(), pad = 11 * u, each = (w - 2 * pad) / 31, r = Math.min(10 * u, each * .44), y = 17 * u, foot = 34 * u, at = (d) => pad + (d - .5) * each, paths = { round: '', dark: '', ticks: '', long: '', cut: '', now: '' };
  for (let d = 1; d <= days; d++) {
    const x = at(d), age = moon(new Date(year, month, d, 21)), size = wrote.get(d) || 0;
    paths.round += `M${f(x - r)} ${f(y)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`; paths.dark += dark(age, x, y, r);
    if (size) paths.cut += `M${f(x)} ${f(foot)}v${f((4 + 18 * Math.sqrt(size / most)) * u)}`;
  }
  // The scale: a cut between two days, a long one where a week begins.
  for (let d = 1; d <= days + 1; d++) paths[new Date(year, month, d).getDay() === 1 || d === 1 || d > days ? 'long' : 'ticks'] += `M${f(pad + (d - 1) * each)} ${f(foot)}v${f((new Date(year, month, d).getDay() === 1 || d === 1 || d > days ? -6 : -3) * u)}`;
  if (today) paths.now = `M${f(at(today))} ${f(1 * u)}l${f(-3 * u)} ${f(-5 * u)}h${f(6 * u)}Z`;
  const el = document.createElementNS(NS, 'svg'); for (const [k, v] of Object.entries({ class: 'pe-moons', width: f(w), height: f(58 * u), 'aria-hidden': 'true', 'data-month': `${year}-${two(month + 1)}`, 'data-days': days, 'data-wrote': [...wrote.keys()].sort((a, b) => a - b).join(' ') })) el.setAttribute(k, v);
  el.innerHTML = `<path class="m-ln" d="M0 ${f(foot)}H${f(w)}"/>` + Object.entries(paths).filter(([, d]) => d).map(([k, d]) => `<path class="m-${k}" d="${d}"/>`).join('');
  el.addEventListener('click', (e) => { const d = Math.floor((e.clientX - el.getBoundingClientRect().left - pad) / each) + 1; el.dispatchEvent(new CustomEvent('moon', { bubbles: true, detail: `${year}-${two(month + 1)}-${two(d)}` })); });
  return el;
}

/** How much stands on a day of the list, in letters. */
function lengthOf(row) {
  const x = kit.A.get(row.dataset.id), field = row.querySelector('textarea.db-write');
  if (field) return field.value.trim().length;
  if (x?.turns || x?.voice && !['human', 'you', 'owner'].includes(x.voice)) return 0; // somebody else wrote it, or an agent
  if (x && 'quote' in x) return (x.note || x.quote || '').length;
  return [].concat(x?.text || []).join('\n').trim().length || (row.dataset.id === 'today' ? (row.querySelector('.db-text')?.textContent.trim().length || 0) : 0);
}

let going = null; // the one that looks after the page
export function moons(main) {
  const root = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16; let timer = 0;
  const here = () => main.isConnected && document.documentElement.dataset.theme === 'engine' && kit.state.route.surface === 'human-memory';
  function look(afresh = false) {
    if (!here()) return stop();
    const list = main.querySelector('.nts.days .db:not(.is-first)'); if (!list) return;
    const heads = [...list.querySelectorAll(':scope > .db-month')]; if (!afresh && heads.every((h) => h.dataset.moons !== undefined)) return;
    const months = heads.map((head) => { const rows = []; for (let at = head.nextElementSibling; at && !at.matches('.db-month'); at = at.nextElementSibling) if (at.matches('.db-day')) rows.push(at); return { head, rows, is: rows[0]?.dataset.date.slice(0, 7) }; });
    let most = 1; for (const m of months) { m.wrote = new Map(); for (const row of m.rows) { const size = lengthOf(row), d = +row.dataset.date.slice(8, 10); if (size) m.wrote.set(d, (m.wrote.get(d) || 0) + size); } most = Math.max(most, ...m.wrote.values()); }
    const u = kit.scale * root, w = list.clientWidth, now = new Date(), all = months.map(({ head, rows, is, wrote }) => {
      if (!is || rows.some((r) => r.dataset.date.slice(0, 7) !== is)) return [head, null]; // put in another order, by an agent
      const year = +is.slice(0, 4), month = +is.slice(5, 7) - 1; return [head, table({ w, u, year, month, wrote, most, today: now.getFullYear() === year && now.getMonth() === month ? now.getDate() : 0 })];
    });
    for (const [head, svg] of all) { head.dataset.moons = svg ? 'yes' : 'no'; head.querySelector('.pe-moons')?.remove(); if (svg) head.append(svg); }
  }
  const soon = () => { clearTimeout(timer); timer = setTimeout(look, 400, true); };
  // The days on the way are measured only once they are in sight: it looks again until the day stands still.
  const goTo = (e) => {
    const list = e.target.closest('.db'), row = list?.querySelector(`.db-day[data-date="${e.detail}"]`); if (!row) return; let left = 6;
    const step = () => { const to = row === list.querySelector('.db-day') ? 0 : row.offsetTop - 60, was = list.scrollTop; list.scrollTop = to; if (left-- && (left > 3 || Math.abs(list.scrollTop - was) > 1)) requestAnimationFrame(step); }; step();
  };
  const watch = new MutationObserver(() => look()); let first = true;
  const wide = new ResizeObserver(() => { if (first) first = false; else soon(); });
  const stop = () => { watch.disconnect(); wide.disconnect(); clearTimeout(timer); main.removeEventListener('moon', goTo); main.removeEventListener('input', soon); if (going === stop) going = null; };
  going?.(); going = stop; watch.observe(main, { childList: true, subtree: true }); wide.observe(main); main.addEventListener('moon', goTo); main.addEventListener('input', soon); look(true);
}

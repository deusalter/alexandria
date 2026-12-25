/* Fair Sheet — your days as a coast. Beside your days the app draws a line for each, as long as what you wrote. Here those
   lines are the land: every month an island (every year, where the names of the months have no room) that reaches out as far as each day does, with a bay between two days the deeper
   the more days without a word lie between them. The days you are looking at keep their line. */
import * as kit from '../../js/theme-kit.js';

const NS = 'http://www.w3.org/2000/svg', make = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const f = (n) => +n.toFixed(1), dayNo = (d) => Date.parse(d) / 864e5;

/** Whether a day has words: one that was emptied keeps its row, and has no line. */
const said = (row) => { const el = row.lastElementChild, box = el.matches('textarea') ? el : el.querySelector('textarea'); return !!(box ? box.value : el.textContent).trim(); };
/** The days behind the lines, in their order. A line that stands for several days has no day of its own: then null. */
function daysOf(main, n) {
  let days = [...main.querySelectorAll('.db-day[data-date]')]; if (days.length > n) days = days.filter((r, i) => (!i && r.dataset.id === 'today' && days.length === n + 1) || said(r));
  const rows = days.map((r) => [r.dataset.id, dayNo(r.dataset.date)]);
  if (rows.length === n + 1 && rows[0][0] === 'today') rows.shift();   // today has no line before its first word
  return rows.length === n && rows.every((r) => r[1] >= 0) ? rows.map((r) => r[1]) : null;
}

/** The coast of one island: from the shore at the left out to the end of every line and back, always through that very end. */
export function coast(ends, top, foot) {
  let d = `M0 ${f(top)}`, x = 0, y = top;
  const on = (to, at) => { const m = f((y + at) / 2); d += `C${f(x)} ${m} ${f(to)} ${m} ${f(to)} ${f(at)}`; x = to; y = at; };
  ends.forEach((e, i) => {
    const last = ends[i - 1], apart = last && e.day != null && last.day != null ? Math.abs(e.day - last.day) : 0;
    if (apart > 1) on(Math.min(last.x, e.x) * (1 - .8 * Math.min(1, (apart - 1) / 6)), (last.y + e.y) / 2);
    on(e.x, e.y);
  });
  on(0, foot); return d;
}

function draw(edge, main) {
  const side = edge.parentNode; if (!side) return; side.querySelector(':scope > .fs-days')?.remove();
  const kids = [...edge.children], lines = kids.filter((k) => k.tagName === 'I'); if (kit.state.theme !== 'fairsheet' || !lines.length || !edge.clientHeight) return;
  const days = daysOf(main, lines.length), H = edge.clientHeight, W = edge.clientWidth, u = kit.scale, islands = []; let free = 0, at = 0, now = null;
  for (const k of kids) {
    const top = k.offsetTop, high = k.offsetHeight;
    if (k.tagName !== 'I') { if (now) now.to = top; now = null; free = top + high; continue; }   // a name: the sea ends above it and begins again under it
    (now ||= islands[islands.push({ from: free, to: H, ends: [] }) - 1]).ends.push({ x: k.offsetWidth, y: top + high / 2, day: days?.[at] }); at++;
  }
  const svg = make('svg', { class: 'fs-days', width: W + 8 * u, height: H, 'aria-hidden': 'true' });
  for (const { from, to, ends } of islands) {
    const half = (ends.length > 1 ? 2.4 : 3.2) * u, d = coast(ends, Math.max(from, ends[0].y - half), Math.min(to, ends.at(-1).y + half)), bit = make('svg', { y: from, width: '100%', height: Math.max(0, to - from) }), sheet = make('g', { transform: `translate(0 ${-from})` });
    for (const c of ['sh1', 'sh2', 'land', 'line']) sheet.append(make('path', { class: c, d: c === 'land' ? d + 'Z' : d }));
    bit.append(sheet); svg.append(bit);
  }
  edge.before(svg);
}

const watched = new WeakSet();
/** Draws the coast wherever the lines of your days stand in this place, now and whenever they are drawn again. */
export function watch(main) {
  const begin = (edge) => { if (!watched.has(edge)) { watched.add(edge); new MutationObserver(() => draw(edge, main)).observe(edge, { childList: true }); } draw(edge, main); };
  const side = main.querySelector('.nt-side'), edge = side?.querySelector(':scope > .fe'); if (edge) begin(edge);
  if (side && !watched.has(side)) { watched.add(side); new MutationObserver((l) => { for (const { addedNodes } of l) for (const n of addedNodes) if (n.classList?.contains('fe')) begin(n); }).observe(side, { childList: true }); }
}

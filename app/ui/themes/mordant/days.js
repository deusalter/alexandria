// The Daybook grows: a day on which you wrote has a blossom in your colour at its date, the wider the more you wrote, and from it
// a stem goes down past every passage you marked or wrote beside that day, with a leaf at each, in the colour the flower of that
// book has in the Reader. Today is in bud until you write. Each row holds its own piece, since only rows in sight are drawn.
import * as kit from '../../js/theme-kit.js';
import { leaf, numberOf } from './leaf.js';
import { dyeOf, painted, piece } from './vine.js';

const X = 9, YOURS = 4, DYES = { 0: 'ochre', 1: 'rose', 2: 'slate', 4: 'russet' }, n = (v) => +v.toFixed(1); // where the stem is, in units; the numbers are the dyes of vine.js
/** How many letters of yours stand in a row: also those in a field you are writing in. */
const letters = (row) => [...row.querySelectorAll('.db-text .sheet, .db-write')].reduce((sum, e) => sum + (e.matches('textarea') ? e.value : e.textContent).trim().length + [...e.querySelectorAll('textarea')].reduce((more, t) => more + t.value.length - t.textContent.length, 0), 0);
/** How wide a blossom is, in units from its middle: a line is a small one, some five hundred words a full one. */
export const width = (many) => 11 + 9 * Math.min(1, Math.sqrt(many / 2800));

const dated = (row) => row.querySelector(':scope > .db-date'), next = (row) => { const r = row.nextElementSibling; return r?.matches('.db-day') && !dated(r) ? r : null; };
const first = (row) => { while (row && !dated(row)) row = row.previousElementSibling; return row; };
const pen = (d, w, more) => kit.shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': n(w), 'stroke-linecap': 'round', ...more });
const sheet = (name, box, ...parts) => { const s = kit.shape('svg', { class: 'm-grown ' + name, viewBox: box, 'aria-hidden': 'true', focusable: 'false' }); s.append(...parts); return s; };

function draw(row, night) {
  const head = first(row); if (!head) return; const at = row === head, note = !!row.querySelector('.db-note'), all = [head]; for (let r = next(head); r; r = next(r)) all.push(r);
  const many = at ? all.reduce((sum, r) => sum + letters(r), 0) : 0, on = all.slice(all.indexOf(row) + 1).some((r) => r.querySelector('.db-note')), key = [many && n(width(many)), note, on, night].join();
  if (row.dataset.grown === key) return; row.dataset.grown = key; row.querySelectorAll(':scope > .m-grown').forEach((e) => e.remove());
  const sway = kit.wander(numberOf(row.dataset.date)), i = all.indexOf(row), x = (k) => X + 3 * sway(k * .8), a = x(i), b = x(i + 1), parts = [], w = 1.2 + Math.min(1, i / 12) * .9, today = at && row.matches('.today'); let from = 0;
  if (at && !note && (many || today)) { // the day itself
    const look = { z: 1, ink: 'currentColor', cells: painted(kit.scale, night) }, r = many ? width(many) : 0, y = !many ? 16 : today ? 15 : 10; from = 48; // beside the number, clear of the longest name of a day under it
    parts.push(pen(`M22 ${y}C${n(22 + 3 * sway(4))} ${y + 14} ${n(a)} ${on ? 34 : 38} ${n(a)} 48`, w), ...(on ? [] : [pen(`M${n(a)} 48c0 7 9 7 9 1c0 -4 -6 -4 -5 0`, w * .8)]), many ? piece('open', YOURS, 22, y, 36 * sway(1), r / 12.6, look) : piece('bud', YOURS, 22, y, 8 + 10 * sway(1), 1.1, look));
  } else if (note) { // a place in a book: its leaf, a small one where the date stands beside it
    const y = at ? 20 : 18, size = at ? .42 : .84 + .1 * sway(i * 1.7 + 30), book = kit.A.get(row.dataset.id)?.workId || '', l = leaf(numberOf(row.dataset.id), { dye: DYES[dyeOf(book)], night }); from = y;
    l.setAttribute('transform', `translate(${n(a)} ${y}) rotate(${n(3 + 5 * sway(i * 2.3 + 40))}) scale(${n(size * 100) / 100})`); l.dataset.book = book;
    parts.push(at ? pen(`M${n(a)} ${y}C${n(a - 1)} 12 ${n(a + 3)} 5 ${n(a + 7)} 6c4 1 2 6 -1 4`, w) : pen(`M${n(a)} 0L${n(a)} ${y}`, w), l);
  } else if (!on) return;
  const put = (s) => row.lastElementChild.before(s); // the words stay the last in their row
  if (parts.length) put(sheet('m-day', '0 0 116 60', ...parts));
  if (on) { const s = sheet('m-on', '0 0 24 100', pen(`M${n(a)} 0C${n(a)} 45 ${n(b)} 55 ${n(b)} 100`, w * kit.scale, { 'vector-effect': 'non-scaling-stroke' })); s.setAttribute('preserveAspectRatio', 'none'); row.style.setProperty('--knee', from); put(s); }
}

export function days(page, night) {
  const list = page.querySelector('.db'); if (!list) return;
  const near = new IntersectionObserver((seen) => { for (const e of seen) if (e.isIntersecting) draw(e.target, night); }, { root: list, rootMargin: '800px 0px' }), watched = new WeakSet();
  const watch = () => { for (const row of list.querySelectorAll(':scope > .db-day')) if (!watched.has(row)) { watched.add(row); near.observe(row); } };
  watch(); for (const row of [...list.querySelectorAll(':scope > .db-day')].slice(0, 12)) draw(row, night); // those you see first are there at once
  new MutationObserver(watch).observe(list, { childList: true });
  let soon = 0; // it opens under your hands
  list.addEventListener('input', (e) => { const row = first(e.target.closest?.('.db-day')); if (row && !soon) soon = requestAnimationFrame(() => { soon = 0; draw(row, night); }); });
}

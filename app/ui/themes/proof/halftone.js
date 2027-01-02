// Your days, seen as a printer sees a picture through a glass: every day of a month is a dot of the screen, and the more you wrote on it
// the larger it is. Blue is for your days, vermilion for what you wrote beside your books, and where a day has both the two lie over
// each other. A day without a word has the finest dot there is. The month you wrote in last is the largest.
import * as kit from '../../js/theme-kit.js';
import { DAYS, dayOf, iso, longDate, MONTHS } from '../../js/mind/dates.js';
import { colours } from '../../js/nothing.js';

/** How large a dot is, in parts of the largest: its area is what was written. */
export const large = (size, most) => size ? Math.max(.24, Math.sqrt(size / Math.max(1, most))) : 0;
const long = (words) => (Array.isArray(words) ? words.join('\n') : words || '').trim().length;

/** All that a day has on the page: what is drawn, and what stands in the field of the paragraph you are in. */
const onPage = (row) => { const day = row.querySelector('.sheet') || row; let n = day.matches('.sheet') ? long(day.textContent) : 0; for (const f of day.querySelectorAll('textarea')) n += long(f.value) - long(f.textContent); return n; };

/** The days on the page, by months as they stand there: [{ month: '2026-12', days: Map(date → { row, you, book }) }]. */
export function written(rows, touched = new Set()) {
  const months = [];
  for (const row of rows) {
    const { id, date } = row.dataset, a = kit.A.get(id), book = !!a && 'quote' in a;
    const size = book ? long(a.note || a.quote) : touched.has(row) || !a && row.querySelector('.db-write') ? onPage(row) : long((a || kit.A.get('h-' + date))?.text) || long(row.querySelector('.db-text')?.textContent);
    if (!size) continue;
    const month = date.slice(0, 7); if (months.at(-1)?.month !== month) months.push({ month, days: new Map() });
    const { days } = months.at(-1), day = days.get(date) || { row, rows: [], you: 0, book: 0 }; day[book ? 'book' : 'you'] += size; day.rows.push(row); days.set(date, day);
  }
  return months;
}
const shape = (month) => { const [y, m] = month.split('-').map(Number), first = (new Date(y, m - 1, 1, 12).getDay() + 6) % 7, days = new Date(y, m, 0, 12).getDate(); return { first, last: days, weeks: Math.ceil((first + days) / 7) }; };

const snug = (cell) => {
  const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
  const dotPx = Math.max(1, Math.round(cell * dpr / 14)), dot = dotPx / dpr, n = Math.max(1, Math.floor(cell * dpr / dotPx));
  return { dot, cell: n * dot };
};

/** Where each month stands: the first as wide as the strip, the others in as many columns as it takes. Months there is no room for
    are gathered under their year, at the foot: { months, years: [{ year, day, x, y }] }. */
export function places(months, w, h, u) {
  const all = months.map((m, i) => ({ ...m, ...shape(m.month), year: !i || months[i - 1].month.slice(0, 4) !== m.month.slice(0, 4) }));
  const name = 25 * u, year = 25 * u, under = 14 * u, gap = 18 * u;
  const footH = (from) => { const ys = new Set(); for (let i = from; i < all.length; i++) ys.add(all[i].month.slice(0, 4)); return Math.ceil(ys.size / 5) * name; };
  for (let k = 2; ; k++) {
    let y = 0, done = 0;
    const put = (row, cell) => { const top = y + (row.some((b) => b.year) ? year : 0) + name, end = top + Math.max(...row.map((b) => b.weeks)) * cell + under; if (done && k === 5 && end > h - footH(done + row.length)) return false; row.forEach((b, i) => Object.assign(b, { ...snug(cell), x: i * (cell * 7 + gap), y: top })); y = end; done += row.length; return true; };
    put(all.slice(0, 1), w / 7); while (done < all.length && put(all.slice(done, done + k), (w - gap * (k - 1)) / 7 / k));
    if (k < 5 && y > h) continue;
    const years = new Map(); for (const m of all.slice(done)) { const n = m.month.slice(0, 4); if (!years.has(n)) years.set(n, m.days.values().next().value); }
    return { months: all.slice(0, done), years: [...years].map(([n, day], i) => ({ year: n, day, x: (i % 5) * w / 5, y: y + Math.floor(i / 5) * name })) };
  }
}

const WROTE = ['input', 'keydown', 'paste', 'cut', 'drop'];
const has = new WeakSet(); // a place that is drawn twice before this file is here asks twice for the same strip
export function halftone(main) {
  const side = main.querySelector('.nts.days > .nt-side'), scroll = main.querySelector('.nts.days > .nt-leaf > .db'); if (!side || !scroll || has.has(side)) return; has.add(side);
  const root = document.documentElement, here = () => side.isConnected && root.dataset.theme === 'proof';
  let sheet = null, dots = [], soon = 0, frame = 0; const prints = new Map(), touched = new Set(); // days you have written on since they were drawn: the archive hears of it later

  function draw() {
    if (!here()) return stop();
    const held = sheet?.contains(document.activeElement) && document.activeElement.dataset.month;
    const gone = sheet; sheet = null; dots = []; const bare = () => { gone?.remove(); side.classList.remove('in-dots'); };
    // Where the app has no strip there is nothing to go along, and an agent may have put the days in another order.
    if (!side.querySelector('.fe > i') || !side.clientWidth) return bare();
    const u = kit.scale, rows = [...scroll.querySelectorAll('.db-day')], now = new Set(rows.filter(seen())), months = written(rows, touched), top = 28 * u; if (!months.length) return bare();
    const all = places(months, side.clientWidth, side.clientHeight - top, u);
    const look = colours(root), hex = (v) => [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)), blue = hex(look('--p-you')), red = hex(look('--s-claude')), fine = months.some((m) => [...m.days.values()].some((d) => d.you)) ? blue : red;
    const most = Math.max(...months.flatMap((m) => [...m.days.values()].map((d) => Math.max(d.you, d.book)))), night = root.dataset.light === 'night', first = rows.find((r) => r.dataset.date === months[0].days.keys().next().value), today = iso();
    const to = (row) => { scroll.scrollTop = row === first ? 0 : row.offsetTop - 60; }, tip = kit.h('span', { class: 'fe-tip', hidden: true });
    const jump = (cls, words, row, label) => kit.h('button', { type: 'button', class: cls, 'aria-label': label, 'data-month': row.dataset.date.slice(0, 7) + cls, onclick(e) {
      to(row); if (e.detail) return; // by keyboard you go to the day itself, as along the strip
      (row.querySelector('a[href], button, textarea, [tabindex="0"]') || Object.assign(row, { tabIndex: -1, role: 'group', ariaLabel: longDate(row.dataset.date) })).focus({ preventScroll: true });
    } }, words);
    // While you write only the month you write in is another one: the others are not printed again.
    const printed = (month, marks, b) => { const as = [blue, fine, b.cell, b.dot, ...marks.map((d) => d.day ? `${d.you.toFixed(1)}+${d.book.toFixed(1)}` : 0)].join(), was = prints.get(month); if (was?.as === as) return was.canvas; const canvas = print(marks, { ...b, night, blue, red, fine }); prints.set(month, { as, canvas }); return canvas; };
    sheet = kit.h('div', { class: 'p-days', style: { top: top + 'px' } }); 
    for (const y of all.years) { const b = jump('p-year', y.year, y.day.row); Object.assign(b.style, { left: y.x + 'px', top: y.y + 'px' }); sheet.append(b); }
    for (const b of all.months) {
      const { cell, first: from, month, days } = b, at = (d) => ({ x: ((from + d - 1) % 7 + .5) * cell, y: (Math.floor((from + d - 1) / 7) + .5) * cell }), row = days.values().next().value.row, name = MONTHS[+month.slice(5) - 1], put = (el, y) => { Object.assign(el.style, { left: b.x + 'px', top: y + 'px' }); sheet.append(el); };
      if (b.year) put(jump('p-year', month.slice(0, 4), row), b.y - 50 * u);
      put(jump('p-month', cell * 7 < 84 * u ? name.slice(0, 3) : name, row, name + ' ' + month.slice(0, 4)), b.y - 25 * u);
      const box = kit.h('div', { class: 'p-screen', 'aria-hidden': 'true', style: { width: cell * 7 + 'px', height: b.weeks * cell + 'px' } }); put(box, b.y);
      const marks = Array.from({ length: b.last }, (_, i) => { const date = `${month}-${String(i + 1).padStart(2, '0')}`, day = days.get(date), r = cell * .56; return { ...at(i + 1), date, day, you: day ? large(day.you, most) * r : 0, book: day ? large(day.book, most) * r : 0 }; }).filter((d) => d.day || d.date <= today);
      box.dots = marks; box.append(printed(month, marks, b));
      for (const d of marks) if (d.day) { const line = kit.h('i', { style: { left: d.x - cell * .3 + 'px', top: d.y + cell * .5 - 1 + 'px', width: cell * .6 + 'px' } }); box.append(line); dots.push({ ...d, line, box }); }
    }
    gone?.remove(); side.append(sheet, tip); side.classList.add('in-dots');
    const near = (e) => { let best = null, far = 1e9; for (const d of dots) { const r = d.box.getBoundingClientRect(), q = Math.hypot(e.clientX - r.left - d.x, e.clientY - r.top - d.y); if (q < far) { far = q; best = { ...d, r }; } } return far < Math.max(24 * u, best?.r.width / 7) ? best : null; };
    sheet.addEventListener('pointermove', (e) => { const d = !e.target.closest('button') && near(e); tip.hidden = !d; if (!d) return; const on = dayOf(d.date); tip.textContent = `${DAYS[on.getDay()]} ${on.getDate()} ${MONTHS[on.getMonth()]}`; tip.style.top = d.r.top + d.y - side.getBoundingClientRect().top + 'px'; if (e.buttons) to(d.day.row); });
    sheet.addEventListener('pointerleave', () => { tip.hidden = true; });
    sheet.addEventListener('pointerdown', (e) => { const d = !e.target.closest('button') && near(e); if (d) to(d.day.row); });
    const own = sheet, old = sheet.remove; own.remove = () => { tip.remove(); old.call(own); };
    before(now); if (held) sheet.querySelector(`[data-month="${held}"]`)?.focus({ preventScroll: true });
  }
  /** The days before you have a line under their dot. */
  const seen = () => { const a = scroll.scrollTop + 40, z = a + scroll.clientHeight - 80; return (r) => { const top = r.offsetTop; return top < z && top + r.offsetHeight > a; }; };
  function before(now) {
    frame = 0; if (!sheet) return;
    const is = now?.has ? (r) => now.has(r) : seen(), on = dots.map((d) => d.day.rows.some(is)); dots.forEach((d, i) => d.line.classList.toggle('on', on[i]));
  }
  const touch = (e) => { const row = e.target.closest?.('.db-day'); if (row && e.target.matches('textarea')) touched.add(row); };
  const later = () => { clearTimeout(soon); soon = setTimeout(draw, 40); }, moved = () => { frame ||= requestAnimationFrame(before); };
  // The app draws its strip afresh when a day has more words or fewer, and when the window changes: then the dots are printed again.
  const watch = new MutationObserver((all) => { if (!here()) stop(); else if (all.some((m) => m.target.matches?.('.fe'))) later(); }), light = new MutationObserver(() => here() ? draw() : stop()), size = new ResizeObserver(later);
  function stop() { has.delete(side); watch.disconnect(); light.disconnect(); size.disconnect(); clearTimeout(soon); cancelAnimationFrame(frame); scroll.removeEventListener('scroll', moved); for (const e of WROTE) scroll.removeEventListener(e, touch, true); sheet?.remove(); sheet = null; side.classList.remove('in-dots'); }
  watch.observe(side, { childList: true, subtree: true }); watch.observe(main, { childList: true }); size.observe(side);
  light.observe(root, { attributeFilter: ['data-light', 'data-theme'] }); scroll.addEventListener('scroll', moved, { passive: true }); for (const e of WROTE) scroll.addEventListener(e, touch, true);
  draw(); document.fonts.ready.then(later);
}

/** The dots of the screen, themselves made of small squares: cell is a whole number of them, so that all dots of one size are alike. */
function print(marks, { cell, dot, weeks, night, blue, red, fine }) {
  const n = Math.max(1, Math.round(cell / dot)), W = n * 7, H = n * weeks, both = blue.map((v, i) => Math.round(v * red[i] / 255 * .7 + 14));
  const canvas = kit.h('canvas', { width: W, height: H, style: { width: +(W * dot).toFixed(4) + 'px', height: +(H * dot).toFixed(4) + 'px' } }), g = canvas.getContext('2d'), img = g.createImageData(W, H), lay = (d, r, ink) => {
    const x0 = d.x / dot, y0 = d.y / dot, R = r / dot; for (let y = Math.max(0, Math.floor(y0 - R)); y < Math.min(H, y0 + R); y++) for (let x = Math.max(0, Math.floor(x0 - R)); x < Math.min(W, x0 + R); x++) {
      if (Math.hypot(x + .5 - x0, y + .5 - y0) >= R) continue; const i = (y * W + x) * 4, p = !night && img.data[i + 3] && img.data[i] !== ink[0] ? both : ink; img.data.set([...p, 255], i);
    }
  };
  for (const d of marks) for (const [r, ink] of [[d.you, blue], [d.book, red]].sort((a, b) => b[0] - a[0])) if (r) lay(d, r, ink); // the smaller lies on the larger: by day it shines through, by night it covers
  for (const d of marks) if (!d.day) lay(d, Math.max(dot, cell * .06), fine);
  g.putImageData(img, 0, 0); return canvas;
}

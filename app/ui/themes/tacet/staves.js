// The days beside your daybook, as a part in a score: a staff for every month, and on it a note for each day you wrote, at its place
// in the month and the higher the more you wrote. Days that follow one another in a week share a beam, weeks end in a bar, and the
// red line is the end of today. Months in which you wrote nothing are rests: one hangs from its line, several are one long bar. Where there are
// more months than staves have room, a staff is a quarter, a year or ten years.
import * as kit from '../../js/theme-kit.js';
import { DAYS, dayOf, iso, longDate, MONTHS } from '../../js/mind/dates.js';

const LOW = -1, HIGH = 10, EACH = [1, 3, 12, 120]; // the lowest and the highest place of a note, counted from the lowest line in halves of a gap; and how many months a staff may have
const CLEF = 'M0 .1C.05-1.2 2.45-1.55 2.45.35C2.45 1.8 1.2 2.6-.05 3.05C1.05 2.25 1.68 1.5 1.68.3C1.68-.8.95-1.02.5-.66C1.05-.56 1.06.5.44.5C.12.5 0 .34 0 .1ZM2.7-.5a.22.22 0 1 0 .44 0a.22.22 0 1 0-.44 0M2.7.5a.22.22 0 1 0 .44 0a.22.22 0 1 0-.44 0';
const n = (v) => +v.toFixed(2), long = (words) => (Array.isArray(words) ? words.join('\n') : words || '').trim().length, monthNo = (date) => +date.slice(0, 4) * 12 + +date.slice(5, 7) - 1;
/** Which place a day has on its staff, from what was written on it and the most that was written on any. */
export const place = (size, most) => LOW + Math.round((HIGH - LOW) * Math.sqrt(size / most));

/** What stands in a row now: also what you are writing. The archive hears of that later, so a row you have written in is read from the page. */
function sizeOf(row, touched) {
  const a = kit.A.get(row.dataset.id) || (row.dataset.id === 'today' ? kit.A.get('h-' + row.dataset.date) : null); if (a && 'quote' in a) return long(a.note || a.quote);
  if (a && !touched.has(row)) return long(a.text);
  const sheet = row.querySelector('.db-text .sheet'); let sum = sheet ? long(sheet.textContent) : 0; for (const f of row.querySelectorAll('textarea')) sum += long(f.value) - (sheet?.contains(f) ? long(f.textContent) : 0); return sum || (sheet || row.querySelector('textarea') ? 0 : long(row.querySelector('.db-text')?.textContent));
}

/** The staves, the newest first: { from, months, days } each, months counted from the year 0; one without days is a rest, and as long as the silence. */
export function staves(days, room) {
  let all = [];
  for (const each of EACH) {
    all = []; for (const d of days) { const m = monthNo(d.date), from = m - m % each, was = all.at(-1); if (was?.from === from) { was.days.push(d); continue; } if (was && was.from - from > each) all.push({ from: from + each, months: was.from - from - each, days: [] }); all.push({ from, months: each, days: [d] }); }
    if (all.length <= room || each === EACH.at(-1)) return { each, all };
  }
}
const named = (m) => MONTHS[m % 12], called = ({ from, months }, each) => { const to = from + months - 1, a = Math.floor(from / 12), b = Math.floor(to / 12); return each > 3 ? (a === b ? `${a}` : `${a} to ${b}`) : months === 1 ? named(from) : `${named(from)}${a === b ? '' : ' ' + a} to ${named(to)}`; };

const dayNo = (y, m, d) => Date.UTC(y, m, d) / 864e5, ofDate = (date) => dayNo(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)), ofMonth = (m) => dayNo(Math.floor(m / 12), m % 12, 1), week = (no) => Math.floor((no + 3) / 7);
/** Engraves one staff into g, between x0 and x1 and with its lowest line at y; a day keeps where its note stands, and its note. */
function engrave(into, { from, months, days }, { x0, x1, y, gap, u, most, today }) {
  const put = (cls, d, more) => { const e = kit.shape('path', { class: cls, d, ...more }); into.append(e); return e; }, box = (x, y, w, h) => `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}z`, Y = (s) => y - s * gap / 2, thin = Math.max(1, .8 * u);
  put('line', [0, 2, 4, 6, 8].map((s) => box(0, Y(s) - thin / 2, x1, thin)).join('') + box(x1 - thin, Y(8), thin, 4 * gap));
  put('clef', CLEF, { transform: `translate(${n(.7 * gap)} ${n(Y(6))}) scale(${n(gap)})` });
  if (!days.length) {
    const mid = (x0 + x1) / 2, a = x0 + 2 * gap, b = x1 - 3 * gap; // the silence of a month, or of more than one
    return void put('rest', months === 1 ? box(mid - gap, Y(6), 2 * gap, gap * .55) : box(a, Y(4) - gap / 2, b - a, gap) + box(a, Y(6), 1.4 * u, 2 * gap) + box(b - 1.4 * u, Y(6), 1.4 * u, 2 * gap));
  }
  const start = ofMonth(from), end = ofMonth(from + months), step = (x1 - gap - x0) / (end - start), X = (no) => x0 + (no - start + .5) * step, close = step < 4 * u, fine = step < 1.6 * u, rx = Math.min(gap * .68, Math.max(step * .56, 1.5 * u)), stem = Math.max(.6, Math.min(1.1 * u, close ? step * .3 : step));
  let bars = ''; if (months === 1) { for (let no = start; no < end - 1; no++) if (week(no) !== week(no + 1)) bars += box(X(no) + step / 2 - thin / 2, Y(8), thin, 4 * gap); } else for (let m = months > 12 ? 12 : 1; m < months; m += months > 12 ? 12 : 1) bars += box(X(ofMonth(from + m)) - step / 2 - thin / 2, Y(8), thin, 4 * gap); put('bar', bars);
  const no = ofDate(today); if (no >= start && no < end) put('now', box(X(no) + step / 2 - .8 * u, Y(8) - 1.7 * gap, 1.6 * u, 6.8 * gap));
  const all = days.map((d) => ({ d, no: ofDate(d.date), s: place(d.size, most) })).sort((a, b) => a.no - b.no), groups = [];
  for (const a of all) { const was = groups.at(-1), b = was?.at(-1); if (!close && b && b.no === a.no - 1 && week(b.no) === week(a.no)) was.push(a); else groups.push([a]); }
  let beams = '', ledgers = '';
  for (const group of groups) {
    const up = 4 - Math.min(...group.map((a) => a.s)) > Math.max(...group.map((a) => a.s)) - 4, way = up ? -1 : 1, at = (a) => X(a.no) - way * (rx * .92 - stem / 2), a = group[0], b = group.at(-1), lean = Math.max(-.8, Math.min(.8, (a.s - b.s) * .2)) * gap, over = (q) => (group.length > 1 ? lean * (at(q) - at(a)) / (at(b) - at(a)) : 0);
    const ends = group.map((q) => Y(q.s) - over(q)), far = up ? Math.min(...ends) : Math.max(...ends), edge = up ? Y(8) - 1.4 * gap : Y(0) + 1.7 * gap; // clear of the names above and below
    const reach = group.length < 2 ? far + way * (close ? 2 : 3) * gap : way * Math.max(way * far + 1.5 * gap, Math.min(way * far + 2.8 * gap, way * edge));
    for (const q of group) {
      const x = X(q.no), h = Y(q.s), to = fine ? Y(LOW) : reach + over(q), ry = rx * .7, c = Math.cos(-.36), z = Math.sin(-.36);
      Object.assign(q.d, { x, y: h, note: put('note', (fine ? box(x - stem / 2, h, stem, Math.max(gap / 2, to - h)) : `M${n(x - rx * c)} ${n(h - rx * z)}A${n(rx)} ${n(ry)} -20.6 1 1 ${n(x + rx * c)} ${n(h + rx * z)}A${n(rx)} ${n(ry)} -20.6 1 1 ${n(x - rx * c)} ${n(h - rx * z)}Z` + box(at(q) - stem / 2, Math.min(h, to), stem, Math.abs(to - h)))) });
      if (!fine && q.s >= 10) ledgers += box(x - rx * 1.6, Y(10) - thin / 2, rx * 3.2, thin);
    }
    if (group.length > 1) { const t = -way * Math.min(.55 * gap, step * .5), l = at(a) - stem / 2, r = at(b) + stem / 2; beams += `M${n(l)} ${n(reach)}L${n(r)} ${n(reach + lean)}v${n(t)}L${n(l)} ${n(reach + t)}Z`; }
  }
  put('beam', beams + ledgers);
}

const WROTE = ['input', 'keydown', 'paste', 'cut', 'drop'];
function begin(edge) {
  const page = edge.closest('.nts'), scroll = page.querySelector('.nt-leaf > .db'), touched = new Set(); if (!scroll) return; let score = null, days = [], soon = 0, frame = 0;
  const mine = () => edge.isConnected && kit.state.theme === 'tacet', to = (row) => { scroll.scrollTop = row === days[0]?.rows[0] ? 0 : row.offsetTop - 60; };
  /** The days you see are in red. */
  const seen = () => { frame = 0; const a = scroll.scrollTop + 40, z = scroll.scrollTop + scroll.clientHeight - 40, on = days.map((d) => d.rows.some((r) => { const y = r.offsetTop; return y < z && y + r.offsetHeight > a; })); days.forEach((d, i) => d.note.classList.toggle('on', on[i])); };
  function draw() {
    if (!mine()) return; const held = score?.contains(document.activeElement) && document.activeElement.ariaLabel, old = score, u = kit.scale, W = edge.clientWidth, H = edge.clientHeight - 4 * u, by = new Map(); score = null; days = [];
    // Where the page has no lines there is nothing to go along: an agent may have put the days in another order.
    if (edge.querySelector('i') && W) for (const row of scroll.querySelectorAll('.db-day')) { const size = sizeOf(row, touched), { date } = row.dataset; if (!size) continue; const day = by.get(date) || { date, size: 0, rows: [] }; day.size += size; day.rows.push(row); by.set(date, day); }
    days = [...by.values()]; edge.classList.toggle('t-scored', !!days.length); if (!days.length) return void old?.remove();
    const newest = days.toSorted((a, b) => (a.date < b.date ? 1 : -1)), { each, all } = staves(newest, Math.floor(H / (41 * u))), tall = Math.min(60 * u, H / all.length), name = Math.min(17 * u, tall * .4), gap = Math.min(4.4 * u, (tall - name) / 7.6), most = Math.max(...days.map((d) => d.size)), today = iso();
    const past = days.filter((d) => !d.rows.some((r) => r.dataset.id === 'today')); if (past.length > 1 && past.at(-1).date > past[0].date) all.reverse(); // the page begins with your first day; today stands at its head in any order
    const svg = kit.shape('svg', { width: W, height: edge.clientHeight, 'aria-hidden': 'true', focusable: 'false' }), tip = kit.h('span', { class: 'fe-tip', hidden: true }); score = kit.h('div', { class: 't-days' }, svg);
    const jump = (cls, words, row, label) => kit.h('button', { type: 'button', class: cls, 'aria-label': label, onclick(e) {
      to(row); if (e.detail) return; // by keyboard you go to the day itself, as along the lines
      (row.querySelector('a[href], button, textarea, [tabindex="0"]') || Object.assign(row, { tabIndex: -1, role: 'group', ariaLabel: longDate(row.dataset.date) })).focus({ preventScroll: true });
    } }, words);
    let year = ''; all.forEach((staff, i) => {
      const top = i * tall, y = top + name + 5.7 * gap, own = String(Math.floor((staff.days.length ? monthNo(staff.days[0].date) : staff.from) / 12)), words = called(staff, each), row = days.find((d) => staff.days.includes(d))?.rows[0], put = (el) => { el.style.top = top + 'px'; score.append(el); };
      staff.top = top; engrave(svg, staff, { x0: 4.2 * gap, x1: W, y, gap, u, most, today });
      put(row ? jump('t-name', words, row, each > 3 ? words : `${words} ${own}`) : kit.h('span', { class: 't-name' }, words)); if (row && own !== year && each <= 3) { year = own; put(jump('t-name year', own, row, own)); }
    });
    const near = (e) => { const b = score.getBoundingClientRect(), staff = all.findLast((s) => s.top <= e.clientY - b.top) || all[0], x = e.clientX - b.left; let best = null; for (const d of staff.days) if (!best || Math.abs(d.x - x) < Math.abs(best.d.x - x)) best = { d, top: b.top }; return best; };
    score.addEventListener('pointermove', (e) => { const it = !e.target.closest('button') && near(e); tip.hidden = !it; if (!it) return; const on = dayOf(it.d.date); tip.textContent = `${DAYS[on.getDay()]} ${on.getDate()} ${named(on.getMonth())}${each > 12 ? ' ' + on.getFullYear() : ''}`; tip.style.top = it.top + it.d.y - edge.parentNode.getBoundingClientRect().top + 'px'; if (e.buttons) to(it.d.rows[0]); });
    score.addEventListener('pointerleave', () => { tip.hidden = true; }); score.addEventListener('pointerdown', (e) => { const it = !e.target.closest('button') && near(e); if (it) to(it.d.rows[0]); });
    score.append(tip); if (old) old.replaceWith(score); else edge.after(score); seen(); if (held) [...score.querySelectorAll('button')].find((b) => b.ariaLabel === held)?.focus({ preventScroll: true });
  }
  const later = () => { clearTimeout(soon); soon = setTimeout(draw, 40); };
  // The page draws its lines afresh when a day has more words or fewer, and when the window changes: then the staves are engraved again.
  new MutationObserver(later).observe(edge, { childList: true }); scroll.addEventListener('scroll', () => { frame ||= requestAnimationFrame(seen); }, { passive: true });
  for (const e of WROTE) scroll.addEventListener(e, (e) => { const row = e.target.closest?.('.db-day'); if (row && e.target.matches('textarea')) touched.add(row); }, true);
  draw();
}

/** Beside the daybook, whenever it has drawn its lines: they come after the page. Beside your marks and your notes in books, many to a day, every one keeps its line. */
export function score(main) {
  const side = /^(h-|$)/.test(kit.state.route?.arg || '') && main.querySelector('.nts.days > .nt-side'); if (!side || 'score' in side.dataset) return; side.dataset.score = '';
  const find = () => { const edge = side.querySelector(':scope > .fe'); if (edge && !('score' in edge.dataset)) { edge.dataset.score = ''; begin(edge); } }; new MutationObserver(find).observe(side, { childList: true }); find();
}

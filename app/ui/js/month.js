/* The month on the morning page: one large drawing in the theme's own hand (its slot `month`) that gains a piece every
   day, so that no morning looks like the one before. It is the calendar and nothing else, and says no word. The words of
   the page stand in one half, the drawing has the other, from the bar to the foot; what it draws past that goes round them. */
import { A, api } from './archive.js';
import { on } from './bus.js';
import { h } from './dom.js';
import { scale } from './scale.js';
import { state } from './state.js';
import { store } from './store.js';
import { coming, currentTheme, slot } from './themes.js';

// The drawing as it was last laid, for the way back: it is the same all day.
let kept = null;

const two = n => String(n).padStart(2, '0');
/** The days of a month on which you wrote in a manuscript, in a note or in Your memory, as numbers. Said at once as it was last known, and again when it is another. */
function wrote(now, say) {
  const stem = now.getFullYear() + '-' + two(now.getMonth() + 1), had = store.get('month.wrote', null), known = had?.month === stem ? had.days : null, days = new Set(), of = at => { const d = new Date(String(at).length === 10 ? at + 'T12:00' : at); /* a day alone is a day where you are */ return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() ? d.getDate() : 0; };
  for (const m of A.memories) if (m.voice !== 'correspondent' && m.kind !== 'letter') days.add(of(m.date));
  const noted = store.get('notes.days', null); if (noted?.month === stem) noted.days.forEach(d => days.add(d));
  const touched = A.manuscripts.filter(m => !m.updatedAt || new Date(m.updatedAt) >= new Date(now.getFullYear(), now.getMonth(), 1));
  if (known) say(known);
  Promise.all(touched.map(m => api('GET', `/api/manuscripts/${encodeURIComponent(m.id)}/days?from=${stem}-01`).then(got => got.days.forEach(d => { if (d.written || d.untold?.added) days.add(+d.day.slice(8)); }), () => {}))).then(() => {
    const list = [...days].filter(d => d > 0 && d <= now.getDate()).sort((a, b) => a - b); store.set('month.wrote', { month: stem, days: list }); if (list.join() !== known?.join()) say(list);
  });
}

/** What draws each again when the theme or the light is another. A page you left is not held by it. */
const again = new WeakMap();
on('theme', () => requestAnimationFrame(() => document.fonts.ready.then(() => { for (const el of document.querySelectorAll('.mn-month')) again.get(el)?.(); })));

/** Lays it into the sheet. now: the day. Returns what draws it, and what takes its height away while the words are laid out. */
export function month(page, sheet, now, side) {
  const el = h('div', { class: 'mn-month', 'aria-hidden': 'true', 'data-kept': '' }), day = now.getDate(), days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate(); let drawn = '', written = null, told; const there = new Promise(r => { told = r; }); // when it stands there, or nothing will
  page.style.setProperty('--grown', (day - 1) / (days - 1)); sheet.prepend(el);
  // The page is as tall as its words; the drawing is measured by them and never holds it open.
  const flatten = () => { el.style.height = 0; };
  const draw = () => {
    if (!written) return;
    flatten(); const w = sheet.clientWidth, height = Math.max(sheet.clientHeight, sheet.scrollHeight); el.style.height = height + 'px'; if (!w || !el.isConnected || !currentTheme().slots?.month || !el.checkVisibility()) return told();
    if (height < 340 * scale) { el.replaceChildren(); el.classList.remove('is-drawn'); drawn = ''; return told(); } // too low for a drawing that stands clear of the words
    const late = coming('month'); if (late) { late.then(draw, e => console.error('month', e)); return; }
    const from = sheet.getBoundingClientRect(), box = x => { const r = x?.getBoundingClientRect(); return r && r.width ? { x: r.left - from.left, y: r.top - from.top + sheet.scrollTop, w: r.width, h: r.height } : null; };
    const head = box(sheet.querySelector('.mn-head') || sheet.querySelector('.mn-day')), lead = box(sheet.querySelector('.mn-lead')), rest = box(sheet.querySelector('.mn-rest')); if (!lead) return;
    const letters = (all) => { const r = document.createRange(), b = all.flatMap(x => { r.selectNodeContents(x); return [...r.getClientRects()]; }).filter(q => q.width); if (!b.length) return null; const x = Math.min(...b.map(q => q.left)) - from.left, y = Math.min(...b.map(q => q.top)) - from.top + sheet.scrollTop; return { x, y, w: Math.max(...b.map(q => q.right)) - from.left - x, h: Math.max(...b.map(q => q.bottom)) - from.top + sheet.scrollTop - y }; };
    const left = side === 'l', free = left ? { x: head.x + head.w, y: 0, w: w - head.x - head.w, h: height } : { x: 0, y: 0, w: head.x, h: height };
    const ctx = { w, h: height, u: scale, night: state.light === 'night', seed: now.getFullYear() * 12 + now.getMonth(), day, days, month: now.getMonth(), year: now.getFullYear(), left, free, head, lead: letters([sheet.querySelector('.mn-lead')]) || lead, rule: rest ? rest.y : null, wrote: written };
    const worn = getComputedStyle(el), key = state.theme + ['--ground', '--ink', '--accent'].map(c => worn.getPropertyValue(c)) + JSON.stringify(ctx); if (key === drawn) return;
    drawn = key; if (kept?.key === key) el.replaceChildren(...kept.parts); else { el.replaceChildren(); slot('month', el, ctx); kept = { key, parts: [...el.childNodes] }; } el.classList.add('is-drawn'); told();
    if (store.get('month.seen', '') !== now.toDateString()) { store.set('month.seen', now.toDateString()); el.classList.add('is-new'); } // today's piece comes to it before your eyes, once
  };
  again.set(el, draw);
  document.fonts.ready.then(() => wrote(now, days => { written = days; draw(); }));
  return { draw, flatten, there };
}

/** In how many lines so many pieces stand largest in a box. of: how large a piece may be with so many lines and so many in each. */
export const lined = (count, of) => { let best = null; for (let lines = 1; lines <= count; lines++) { const per = Math.ceil(count / lines), size = of(lines, per); if (!best || size > best.size) best = { lines, per, size }; } return best; };

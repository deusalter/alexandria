// The contents of a book, as a line of notes: each chapter is as long as its note. The one of middling length
// is a quarter; twice as long is a half, half as long an eighth, and so on, from a double whole note to a thirty-second. Under the note of a chapter you marked stands a dot, in your colour.
import * as kit from '../../js/theme-kit.js';

const NS = 'http://www.w3.org/2000/svg', SHORTEST = 5; // a thirty-second
const put = (parent, tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent.append(e); return e; };
const long = (id) => { const t = kit.A.get(id); return t ? t.words || (t.chars || 0) / 6 : 0; };

/** 2 for a quarter, 1 for a half, 0 for a whole note, -1 for a double one; 3 for an eighth, and so on. */
export const valueOf = (words, middling) => Math.min(SHORTEST, Math.max(-1, 2 + Math.round(Math.log2(middling / Math.max(1, words)))));
export const middle = (all) => all.filter(Boolean).sort((a, b) => a - b)[Math.floor(all.filter(Boolean).length / 2)] || 1;

function note(value, yours) {
  const el = document.createElementNS(NS, 'svg'), y = 23; for (const [k, v] of Object.entries({ class: 't-value', viewBox: '-1 0 22 34', 'aria-hidden': 'true', 'data-value': value })) el.setAttribute(k, v);
  const head = (a, b, turn, x = 7) => { const s = Math.sin(turn), c = Math.cos(turn), p = (d) => `${(x + d * a * c).toFixed(2)} ${(y + d * a * s).toFixed(2)}`; return `M${p(-1)}A${a} ${b} ${(turn * 57.3).toFixed(1)} 1 1 ${p(1)}A${a} ${b} ${(turn * 57.3).toFixed(1)} 1 1 ${p(-1)}Z`; };
  const open = value < 1 ? head(6.8, 4.3, 0) + head(3, 3, .9) : value === 1 ? head(5.6, 4, -.38) + head(4.6, 1.7, -.6) : head(5.6, 4, -.38);
  put(el, 'path', { d: open, 'fill-rule': 'evenodd' });
  if (value < 0) for (const x of [-.4, 13.4]) put(el, 'rect', { x, y: y - 6, width: 1.2, height: 12 });
  if (value > 0) put(el, 'rect', { x: 11.2, y: 2, width: 1.2, height: 20 });
  for (let k = 0; k < value - 2; k++) put(el, 'path', { d: `M12.2 ${2 + k * 5}c.3 3.6 6.6 4.4 4.4 10.4c.5-4-2.6-5.4-4.4-6z` });
  if (yours) put(el, 'circle', { class: 'yours', cx: 7, cy: 31.4, r: 1.9 });
  return el;
}

const seen = new WeakSet();
export function values(list) {
  if (seen.has(list)) return; seen.add(list);
  const draw = () => {
    const rows = [...list.querySelectorAll(':scope > .pp-row.chapter')].filter((r) => r._place?.textId && !r.querySelector('.t-value')); if (!rows.length) return;
    const work = kit.A.get(rows[0]._place.textId)?.workId, middling = middle(kit.A.texts.filter((t) => t.workId === work).map((t) => long(t.id))), marked = new Set(kit.A.annotations.filter((a) => a.workId === work).map((a) => a.textId));
    for (const r of rows) { const id = r._place.textId, words = long(id); if (words) r.append(note(valueOf(words, middling), marked.has(id))); }
  };
  new MutationObserver(draw).observe(list, { childList: true }); draw();
}

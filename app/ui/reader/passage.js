// A sentence chosen by the keyboard. It is an ordinary selection, so whatever can be done with words can be done with it;
// it is washed as the pointer washes the line it is on, and a line stands beside it, as one draws with a pencil in the margin.
import { h } from './set.js';
import { rangeOf, sentences } from './offsets.js';

// o: { root, scroller, foot, flow(), notes(), go(place), announce(words) }
export function makePassage(o) {
  let last = null, busy = false, on = false, dead = false;   // last: the one the next is counted from when its selection has gone
  const drawn = [], flow = () => o.flow(), notes = () => o.notes();
  const pageAt = (el) => flow().pageOf(el.closest('.book').dataset.text), worded = (P) => [...P.blocks.values()].map((x) => x.el).filter((el) => el._text?.trim());

  function inView(range) {
    const rects = range ? [...range.getClientRects()].filter((q) => q.width) : [], a = rects[0], z = rects.at(-1); if (!a) return false;
    const s = o.scroller.getBoundingClientRect(), c = flow().active.col.getBoundingClientRect(), soft = flow().geo.line, floor = o.foot.getBoundingClientRect().top - soft;   // where the words end softly they are hard to read
    return flow().type.turned ? a.left >= c.left - 9 && a.left < c.right : a.top >= s.top + soft && a.bottom < floor && (z.bottom <= floor || a.top < s.top + s.height / 3);
  }
  function was(d) {
    const sel = notes().current(); if (sel) return d < 0 ? sel.parts[0] : sel.parts.at(-1);
    const el = last && flow().pageOf(last.textId)?.blocks.get(last.block)?.el; return el && inView(rangeOf(el, last.start, last.end)) ? { ...last, el } : null;
  }
  // d: 1 the next, -1 the one before. With nothing chosen, the first that begins on the page.
  async function choose(d) {
    if (busy || !flow().active) return; busy = true;
    try {
      const from = was(d), step = from ? d : 1; let P = from ? pageAt(from.el) : flow().active, all = worded(P), el, hit;
      if (from) { el = from.el; hit = d > 0 ? sentences(el._text).find((s) => s.start >= from.end) : sentences(el._text).findLast((s) => s.end <= from.start); }
      else {
        const p = flow().place(), ids = [...P.blocks.keys()], n = ids.indexOf(p.block); el = all.find((x) => ids.indexOf(x.dataset.block) >= n) || all.at(-1);
        if (el) hit = sentences(el._text).find((s) => s.start >= (el.dataset.block === p.block ? p.at - 2 : 0));
      }
      for (let i = all.indexOf(el); !hit;) {
        el = all[i += step];
        if (!el) {                                     // on into the next chapter, or back into the one before
          const id = flow().near(P.id, step); if (!id || !await o.go({ textId: id }) || dead) return;
          P = flow().active; if (P.id !== id) return; all = worded(P); i = step > 0 ? 0 : all.length - 1; el = all[i]; if (!el) return;
        }
        hit = sentences(el._text).at(step > 0 ? 0 : -1);
      }
      if (!inView(rangeOf(el, hit.start, hit.end)) && (!await o.go({ textId: P.id, block: el.dataset.block, start: hit.start, end: hit.end }) || dead)) return;
      take(P, el, hit); const m = notes().marked(notes().current());
      o.announce?.(el._text.slice(hit.start, hit.end) + (m ? (m.note ? ' (your note)' : ' (marked)') : ''));
    } finally { busy = false; }
  }
  function take(P, el, { start, end }) {
    last = { textId: P.id, block: el.dataset.block, start, end }; on = true; o.root.classList.add('passage');
    const s = getSelection(); s.removeAllRanges(); s.addRange(rangeOf(el, start, end)); draw();
  }
  // Marks what is chosen, and takes that mark away again. With nothing chosen it chooses, and the next time it marks.
  function mark() {
    const s = notes().current(); if (!s) return void choose(1);
    const part = s.parts[0], P = pageAt(part.el), old = notes().marked(s), again = on && s.parts.length === 1;
    if (old?.note) return o.announce?.('There is a note on it.');
    if (old) notes().unmark(P, old); else { notes().mark(s); o.announce?.('Marked.'); }
    if (again) take(P, P.blocks.get(part.block).el, part);   // the paragraph has been set again
  }

  // One line beside the passage on each page it stands on, from its first line to its last.
  function draw() {
    drawn.splice(0).forEach((x) => x.remove()); if (!on) return;
    const sel = notes().current(); if (!sel) return; const by = new Map(), g = flow().geo;
    for (const part of sel.parts) {
      const P = pageAt(part.el), c = P.col.getBoundingClientRect(), middle = c.left + g.measure + g.fold / 2, side = (q) => (g.spread && q.left > middle ? 1 : 0), here = (q) => !flow().type.turned || (q.left >= c.left - 9 && q.left < c.right - 1);
      const boxes = [...part.el.getClientRects()].filter(here);
      for (const q of rangeOf(part.el, part.start, part.end)?.getClientRects() || []) {
        if (!q.width || !here(q)) continue; const key = P.id + side(q), x = by.get(key) || { P, top: Infinity, bottom: -Infinity, left: Infinity, right: -Infinity };
        x.top = Math.min(x.top, q.top); x.bottom = Math.max(x.bottom, q.bottom); for (const b of boxes) if (side(b) === side(q)) { x.left = Math.min(x.left, b.left); x.right = Math.max(x.right, b.right); } by.set(key, x);
      }
    }
    for (const { P, top, bottom, left, right } of by.values()) {
      const b = P.body.getBoundingClientRect(), x = getComputedStyle(P.col).direction === 'rtl' ? right - b.left + 8 * g.scale : left - b.left - 10 * g.scale;
      const el = h('i', { class: 'passage-line', 'aria-hidden': 'true', style: `left:${x.toFixed(1)}px;top:${(top - b.top).toFixed(1)}px;height:${(bottom - top).toFixed(1)}px;border-left-width:${(2 * g.scale).toFixed(1)}px` }); P.body.append(el); drawn.push(el);
    }
  }
  function end() { if (!on) return; on = false; o.root.classList.remove('passage'); draw(); }
  // Shift with the arrows makes it longer or shorter; anything that lets go of the words ends it.
  const changed = () => { if (on) notes().current() ? draw() : end(); }, pointed = () => end();
  document.addEventListener('selectionchange', changed); o.root.addEventListener('pointerdown', pointed, true);

  // Taken off the page and put on it again, as when the theme changes, the browser has let go of the words.
  function again() { const P = on && flow().pageOf(last.textId), el = P && P.blocks.get(last.block)?.el; if (el) take(P, el, last); else end(); }

  return { choose, mark, draw, again, get on() { return on; }, letGo() { if (!on) return false; getSelection().removeAllRanges(); end(); return true; },
    destroy() { dead = true; end(); document.removeEventListener('selectionchange', changed); o.root.removeEventListener('pointerdown', pointed, true); } };
}

// Where a chapter begins in the manuscript, the theme draws behind its name, as in a book. What it draws runs with the text and lies
// under it: the name, the caret and every letter stay the editor's own.
import { h } from '../reader/set.js';
import { bodyOf, indexAt, places, section } from './text.js';

const scaleOf = (css) => parseFloat(css.getPropertyValue('--u')) || 1;
// o: { view, page, id, opens({ el, title, at, label, words, seed, part, text }) }
export function makeOpenings(o) {
  const { view } = o, layer = h('div', { class: 'ed-opens' }), drawn = new Map(); let timer = 0;
  function place() {
    clearTimeout(timer); if (!o.opens) return; const st = view.state, here = new Set(), from = layer.getBoundingClientRect(), css = getComputedStyle(o.page), row = parseFloat(css.getPropertyValue('--line')) || 0;
    for (const line of view.contentDOM.querySelectorAll('.cm-line.ed-opening:not(.unnamed)')) {
      const pos = view.posAtDOM(line), i = st.field(places)[indexAt(st, pos)]?.n, box = line.getBoundingClientRect(), pad = parseFloat(getComputedStyle(line).paddingLeft) || 0; if (i == null || here.has(i) || !box.height) continue; here.add(i);
      // The first one has the empty head of the page over it too; of the others a theme may leave the uppermost lines to the words above (--below).
      const over = line.previousElementSibling ? -(parseFloat(getComputedStyle(line).getPropertyValue('--below')) || 0) * row : row * 3, at = new DOMRect(box.left + pad, box.top - over, box.width - 2 * pad, box.height + over); let next = line.nextElementSibling; while (next?.matches('.ed-hidden')) next = next.nextElementSibling;
      let el = drawn.get(i); if (!el) drawn.set(i, el = h('div', { class: 'opens' })); if (!el.isConnected) layer.append(el); Object.assign(el.style, { left: at.left - from.left + 'px', top: at.top - from.top + 'px', width: at.width + 'px' });
      const ask = () => { if (!line.isConnected) return; const words = next?.isConnected ? next.getBoundingClientRect() : null, top = words ? words.top + (parseFloat(getComputedStyle(next).paddingTop) || 0) : 0; const all = st.field(places).filter((e) => e.kind !== 'part'); const s = section(st, indexAt(st, pos)), name = line.dataset.label, u = scaleOf(css); o.opens({ el, title: line, at, label: name ? new DOMRect(at.left, box.top + (parseFloat(getComputedStyle(line).paddingTop) || 0), name.length * 9.4 * u, 20 * u) : null, words: () => bodyOf(st, s).replace(/<!--[^]*?-->|\[\^[^\]]*\]:?|[*_#>]/g, ''), part: { n: all.findIndex((e) => e.n === i), of: all.length }, seed: o.id + '/' + String(i).padStart(2, '0'), text: words && new DOMRect(words.left + pad, top, words.width - 2 * pad, words.bottom - top) }); };
      // While you write the name, what is behind it waits until you pause.
      if (el.firstChild && view.hasFocus && st.selection.main.head >= pos && st.selection.main.head <= st.doc.lineAt(pos).to) timer = setTimeout(ask, 260); else ask();
    }
    const seen = view.scrollDOM.getBoundingClientRect(), over = (from, to) => [...view.contentDOM.querySelectorAll('.cm-line:is(.ed-opening, .ed-part)')].some((l) => { const b = l.getBoundingClientRect(); return b.top - (l.previousElementSibling ? 0 : row * 3) < to && b.bottom > from; });
    o.page.classList.toggle('name-at-head', over(seen.top, seen.top + 38)); o.page.classList.toggle('name-at-foot', over(seen.bottom - 38, seen.bottom));
    for (const [i, el] of drawn) if (!here.has(i)) { el.remove(); if (!st.field(places).some((e) => e.n === i)) { el._off?.(); drawn.delete(i); } }
  }
  /** Where something stands in the margin across it, what is drawn keeps to the column of the text; it comes back when that has gone. els: what stands there. */
  let there = []; const late = new MutationObserver(() => { if (there.length) beside(there); }); late.observe(layer, { childList: true, subtree: true });       // a theme may lay its colour on later
  function beside(els) {
    there = els;
    const boxes = els.map((e) => e.getBoundingClientRect()).filter((b) => b.height), all = [...drawn.values()].filter((el) => el.isConnected).map((el) => { const l = [...el.children].map((c) => [c, c.getBoundingClientRect()]); return [el, boxes.some((b) => l.some(([, c]) => b.right > c.left && b.top < c.bottom && b.bottom > c.top)), l, el.getBoundingClientRect().left]; });
    for (const [el, is, l, left] of all) { if (is) { el.classList.add('gives'); for (const [c, b] of l) c.style.setProperty('--text-at', (left - b.left) / (el.currentCSSZoom || 1) + 'px'); } el.classList.toggle('beside', is); }
  }
  return { layer, place, beside, clear() { clearTimeout(timer); late.disconnect(); for (const el of drawn.values()) { el._off?.(); el.remove(); } drawn.clear(); } };
}

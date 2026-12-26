// A drawing in the empty room to the right of a page among your notes. It is drawn once, and again only when the room, the light or
// what stands on the page is another. Where there is no room there is none.
import * as kit from '../../js/theme-kit.js';

/** How many days ago a moment was, by your calendar: 0 is today. */
export function daysAgo(ms, now = new Date()) {
  const at = new Date(ms), day = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5; return Math.max(0, day(now) - day(at));
}

/** which: the rows that are meant. times(rows): the moment of each in ms, from the archive, since a row says less than that; or null when they are not to be had.
    draw(el, { w, h, u, night, rows, say }) draws them, { what, days } each, in turns: it yields wherever it may rest. say: what it tells of itself, once it is done. It may
    give a function that is told the number of the row you point at, or null. */
export function beside(main, which, times, draw) {
  const page = main.querySelector('.nts'), leaf = page?.querySelector('.nt-leaf'), side = page?.querySelector('.nt-side'); if (!side || side.querySelector('.luc-beside')) return;
  const art = kit.h('div', { class: 'luc-beside', 'aria-hidden': 'true', style: { position: 'absolute', pointerEvents: 'none', overflow: 'clip' } }); let drawn = '', point = null, asked = null, moments = null, turn = 0;
  const none = () => { turn++; drawn = ''; point = null; delete art.dataset.at; art.hidden = true; delete art.dataset.stand; art.replaceChildren(); };
  const now = async () => {
    if (!page.isConnected || !leaf.firstElementChild) return;
    const all = [...leaf.querySelectorAll(which)], names = all.map((r) => r.getAttribute('href') || r.querySelector('b').textContent), what = names.join('\n'); if (!all.length) return none();
    if (what !== asked) { asked = what; moments = null; const got = await times(all).catch(() => null); if (asked !== what || !page.isConnected) return; if (!got) return none(); moments = got; }
    if (!moments) return; // still on their way
    const u = kit.scale, a = leaf.getBoundingClientRect(), s = side.getBoundingClientRect(), p = page.getBoundingClientRect(), left = a.right + 1, w = Math.round(p.right - left), h = Math.round(p.bottom - a.top + 28 * u), night = kit.state.light === 'night';
    if (!s.width || w < 170 * u || h < 340 * u) return none();
    Object.assign(art.style, { left: left - s.left + 'px', top: p.bottom - h - s.top + 'px', width: w + 'px', height: h + 'px' });
    const rows = names.map((what, i) => ({ what, days: daysAgo(moments[i]) })), key = [w, h, u, night, what, ...rows.map((r) => r.days)].join(); if (key === drawn) return;
    drawn = key; art.hidden = false; const mine = ++turn, el = kit.h('div', { style: { position: 'absolute', inset: 0 } }), say = {}, work = draw(el, { w, h, u, night, rows, say });
    for (;;) { // a few milliseconds at a time, so that what you type or press meanwhile does not wait
      const from = performance.now(); let step; do step = work.next(); while (!step.done && performance.now() - from < 8);
      if (step.done) { point = step.value || null; art.replaceChildren(el); delete art.dataset.at; Object.assign(art.dataset, say); show(); return; }
      await new Promise((go) => setTimeout(go, 0)); if (mine !== turn || !page.isConnected) return;
    }
  };
  let soon = 0; const again = () => { if (!soon) soon = requestAnimationFrame(() => { soon = 0; now(); }); };
  // The row that counts is the one the mouse went to last; without one it is the one with the keyboard. A row that slides under a mouse at rest does not count,
  // and moving on by keyboard takes the mouse out of it. Kept by its name, so that it is the same when the page is drawn again.
  let over = null, last = '';
  const name = (row) => row && (row.getAttribute('href') || row.querySelector('b').textContent), rowAt = (el) => (leaf.contains(el) ? el.closest(which) : null);
  const show = () => { if (!point) return; const all = [...leaf.querySelectorAll(which)], held = rowAt(document.activeElement); let i = over ? all.findIndex((r) => name(r) === over) : -1; if (i < 0) i = all.indexOf(held); if (String(i) === (art.dataset.at ?? '-1')) return; if (i < 0) delete art.dataset.at; else art.dataset.at = i; point(i < 0 ? null : i); };
  leaf.addEventListener('pointermove', (e) => { const now = e.clientX + ' ' + e.clientY; if (now === last) return; last = now; const to = name(rowAt(e.target)); if (to !== over) { over = to; show(); } }, { passive: true });
  leaf.addEventListener('pointerleave', () => { over = null; last = ''; show(); });
  leaf.addEventListener('focusin', () => { over = null; show(); }); leaf.addEventListener('focusout', () => queueMicrotask(show));
  // They end with the page, which is all they hold.
  const size = new ResizeObserver(again); size.observe(page); size.observe(leaf); new MutationObserver(() => { asked = null; again(); }).observe(leaf, { childList: true, subtree: true });
  side.append(art); now();
}

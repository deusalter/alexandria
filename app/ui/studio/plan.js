// The plan of a manuscript: what happens in every chapter, side by side, by part, in the order of the book. Every chapter
// is a sheaf of leaves, as thick as it is long, and one with nothing in it yet is only its outline. What happens in it is
// written on the top leaf, where it lies; a sheaf that is moved takes its words along, and one undo brings it back.
import { h } from '../reader/set.js';
import { EditorSelection } from '../vendor/codemirror/state.js';
import { bodyOf, move, places, section, sections } from './text.js';

const LEAF = 700, MOST = 7;   // words to a leaf, and the thickest sheaf

// o: { host, view, draft, essay, words(s), generic(i, state), num(n), go(pos), back(spot), spot(), undo(), redo(), announce(words), say(text), onClose(from) }
export function makePlan(o) {
  const { view, draft } = o, st = () => view.state; let open = false, from = null, was = null, slips = [], on = null, drag = null, waits = new Map(), next = 0;
  const table = h('div', { class: 'plan-table' }), gap = h('div', { class: 'plan-gap', hidden: true }), el = h('div', { class: 'desk-plan', role: 'region', 'aria-label': 'What happens in every chapter', hidden: true }, table); o.host.append(el);

  // ---- what you write on them ----
  // Kept a moment after the last letter, and at once when you leave it.
  function keep(n) { const x = waits.get(n); if (!x) return; clearTimeout(x.timer); waits.delete(n); draft.tell(n, { summary: x.words.trim() }); }
  function wrote(n, words) { clearTimeout(waits.get(n)?.timer); waits.set(n, { words, timer: setTimeout(() => keep(n), 700) }); }
  const commit = () => { for (const n of [...waits.keys()]) keep(n); };

  // ---- the table ----
  const labelled = (x) => { const words = x.what.value.trim(); x.el.setAttribute('aria-label', [x.title, words || 'nothing written', x.long ? `${o.num(x.long)} ${x.long === 1 ? 'word' : 'words'}` : 'empty'].join(', ')); };
  function slip(n) {
    const x = { n, no: h('span', { class: 'plan-n', 'aria-hidden': 'true' }), name: h('button', { type: 'button', class: 'plan-name', tabindex: '-1', onclick: () => leave(x) }), size: h('span', { class: 'plan-w', 'aria-hidden': 'true' }) };
    x.what = h('textarea', { class: 'plan-what', rows: '3', tabindex: '-1', 'data-kept': 'yes', 'aria-label': 'What happens in it', oninput: () => { wrote(n, x.what.value); labelled(x); }, onblur: () => keep(n) });
    x.el = h('div', { class: 'plan-slip', role: 'listitem', tabindex: '-1', onfocus: () => choose(x) }, h('div', { class: 'plan-head' }, x.no, x.name, x.size), x.what); x.el._x = x; x.what.addEventListener('focus', () => choose(x)); return x;
  }
  function choose(x) { if (on && on !== x) on.el.tabIndex = -1; on = x; x.el.tabIndex = 0; }
  function draw() {
    if (!open) return; const state = st(), at = document.activeElement, all = sections(state), old = new Map(slips.map((x) => [x.n, x])), cur = state.selection.main.head, out = []; slips = []; let row = null, no = 0;
    const begin = (s) => { row = h('div', { class: 'plan-row', role: 'list', 'aria-label': s ? s.title.trim() || o.generic(s.i, state) : 'Chapters' }); row._i = s ? s.i + 1 : 0; out.push(h('section', { class: 'plan-part' }, s && h('h2', { class: 'plan-part-name' }, s.title.trim() || o.generic(s.i, state)), row)); };
    for (const s of all) {
      if (s.kind === 'part') { begin(s); continue; } if (!row) begin(null); no++;
      const x = old.get(s.n) || slip(s.n), bare = !s.title.trim(); x.i = s.i; x.title = s.title.trim() || o.generic(s.i, state); x.long = o.words(s); x.no.textContent = o.essay || bare ? '' : no; x.name.textContent = x.title; x.size.textContent = x.long ? o.num(x.long) : '';
      if (x.what !== at && !waits.has(s.n)) x.what.value = draft.more.get(s.n)?.summary || '';
      const thick = x.long ? Math.min(MOST, Math.ceil(x.long / LEAF)) - 1 : 0, edges = ['0 0 0 1px var(--slip-rule)']; for (let k = 1; k <= thick; k++) edges.push(`${k * 3}px ${k * 3}px 0 0 var(--slip)`, `${k * 3}px ${k * 3}px 0 1px var(--slip-rule)`);
      x.el.style.setProperty('--sheaf', edges.join(', ')); x.el.style.setProperty('--thick', thick); x.el.classList.toggle('empty', !bodyOf(state, s).trim()); x.el.classList.toggle('here', cur >= s.pos && cur <= s.end); labelled(x); row.append(x.el); slips.push(x);
    }
    table.replaceChildren(...out, gap); if (at && el.contains(at)) at.focus({ preventScroll: true }); if (!slips.includes(on)) on = null; choose(on || slips.find((x) => x.el.classList.contains('here')) || slips[0]);
  }
  const later = () => { cancelAnimationFrame(next); next = requestAnimationFrame(draw); };

  // ---- moving them ----
  // What you move takes the place along that Esc goes back to, when that is in it.
  function put(x, to) {
    const state = st(), s = section(state, x.i), t = move(state, x.i, to), head = was?.sel.main.head ?? -1; if (!t) return false;
    view.dispatch({ ...t, scrollIntoView: false }); if (head >= s.pos && head <= s.end) { was.sel = EditorSelection.single(Math.min(st().selection.main.head + head - s.name, st().doc.length)); was.top = null; }
    draw(); choose(x); x.el.focus({ preventScroll: true }); x.el.scrollIntoView({ block: 'nearest' }); const row = x.el.parentNode; o.announce?.(`${row.ariaLabel}, ${[...row.children].indexOf(x.el) + 1} of ${row.children.length}`); return true;
  }
  const mid = (x) => { const r = x.el.getBoundingClientRect(); return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2, r }; };
  // The one above or below: in the nearest row that way, the one that lies closest.
  function across(x, d) {
    const a = mid(x), there = slips.map((s) => [s, mid(s)]).filter(([, m]) => d > 0 ? m.r.top >= a.r.bottom - 1 : m.r.bottom <= a.r.top + 1); if (!there.length) return null;
    const edge = d > 0 ? Math.min(...there.map(([, m]) => m.r.top)) : Math.max(...there.map(([, m]) => m.r.top)); return there.filter(([, m]) => Math.abs(m.r.top - edge) < 4).sort((p, q) => Math.abs(p[1].x - a.x) - Math.abs(q[1].x - a.x))[0][0];
  }
  function leave(x) { const s = section(st(), x.i); was = null; close(true); o.go(s.body); }

  el.addEventListener('keydown', (e) => {
    const k = e.key, x = on, writing = e.target.matches('textarea'), done = () => { e.preventDefault(); e.stopPropagation(); };
    if (k === 'Escape') { done(); if (drag) return drop(false); if (writing) { x.el.focus({ preventScroll: true }); return; } if (was) o.back(was); was = null; return close(); }
    if (writing || !x || e.target !== x.el) return;
    if ((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(k)) { done(); const again = k.toLowerCase() === 'y' || e.shiftKey; if ((again ? o.redo : o.undo)()) o.announce?.(again ? 'Done again.' : 'Undone.'); draw(); on?.el.focus({ preventScroll: true }); return; }
    if (e.ctrlKey || e.metaKey) return;
    if (k === 'Enter' || k === 'F2') { done(); x.what.focus(); x.what.setSelectionRange(x.what.value.length, x.what.value.length); return; }
    const side = { ArrowLeft: -1, ArrowRight: 1 }[k], line = { ArrowUp: -1, ArrowDown: 1 }[k]; if (!side && !line && k !== 'Home' && k !== 'End') return; done();
    if (e.altKey) { if (side) put(x, side < 0 ? x.i - 1 : x.i + 2); else if (line) { const y = across(x, line); if (y) put(x, line < 0 ? y.i : y.i + 1); } return; }
    const y = side ? slips[slips.indexOf(x) + side] : line ? across(x, line) : slips.at(k === 'Home' ? 0 : -1); if (y) { y.el.focus({ preventScroll: true }); y.el.scrollIntoView({ block: 'nearest' }); }
  });

  // By hand: it lifts off the table, and a line shows where it would lie.
  el.addEventListener('pointerdown', (e) => { const x = e.target.closest('.plan-slip')?._x; if (!x || e.button || e.target.matches('textarea')) return; drag = { x, id: e.pointerId, from: [e.clientX, e.clientY], on: false, to: null }; });
  el.addEventListener('pointermove', (e) => {
    if (!drag) return; const dx = e.clientX - drag.from[0], dy = e.clientY - drag.from[1]; if (!drag.on) { if (Math.hypot(dx, dy) < 6) return; drag.on = true; drag.top = el.scrollTop; el.setPointerCapture(drag.id); drag.x.el.classList.add('lifted'); }
    const box = el.getBoundingClientRect(); if (e.clientY < box.top + 40) el.scrollTop -= 14; else if (e.clientY > box.bottom - 40) el.scrollTop += 14; drag.x.el.style.translate = `${dx}px ${dy + el.scrollTop - drag.top}px`;
    let best = null; for (const y of slips) if (y !== drag.x) { const m = mid(y), d = Math.hypot(Math.max(0, m.r.left - e.clientX, e.clientX - m.r.right), 3 * Math.max(0, m.r.top - e.clientY, e.clientY - m.r.bottom)); if (!best || d < best.d) best = { d, y, after: e.clientX > m.x, r: m.r }; }
    const bare = [...table.querySelectorAll('.plan-row')].find((r) => ![...r.children].some((c) => c._x && c._x !== drag.x) && !r.contains(drag.x.el) && e.clientY >= r.getBoundingClientRect().top && e.clientY <= r.getBoundingClientRect().bottom), t = table.getBoundingClientRect(), r = bare?.getBoundingClientRect() || best?.r; if (!r) return;
    drag.to = bare ? bare._i : best.y.i + (best.after ? 1 : 0); gap.hidden = false; gap.style.cssText = `left:${(bare ? r.left : best.after ? r.right + 13 : r.left - 13) - t.left}px;top:${r.top - t.top}px;height:${r.height}px`;
  });
  function drop(yes) { const g = drag; drag = null; if (!g) return; gap.hidden = true; g.x.el.classList.remove('lifted'); g.x.el.style.translate = ''; if (!g.on) return; stop = yes; if (yes && g.to != null) put(g.x, g.to); }
  let stop = false; el.addEventListener('click', (e) => { if (stop) { e.preventDefault(); e.stopPropagation(); } stop = false; }, true);   // the name you moved it by is not pressed
  el.addEventListener('pointerup', () => drop(true)); el.addEventListener('pointercancel', () => drop(false));

  function show(by) { from = by || null; was = o.spot(); open = true; el.hidden = false; on = null; draw(); on?.el.scrollIntoView({ block: 'center' }); on?.el.focus({ preventScroll: true }); }
  function close(quiet) { if (!open) return; commit(); open = false; drag = null; el.hidden = true; o.onClose(quiet ? null : from); }
  return { el, show, close, commit, later, draw, get open() { return open; }, destroy() { commit(); cancelAnimationFrame(next); el.remove(); } };
}

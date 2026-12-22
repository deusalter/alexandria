// A book beside the manuscript: the one being written about, open where you left it, with all that the Reader can do.
// Words chosen in it go into the manuscript as a quotation.
import { h } from '../reader/set.js';
import { mount as openReader } from '../reader/index.js';
import { pattern } from '../reader/book.js';

// o: { host, root, ctx (the Reader's), store, get() -> { work } or null, set(value), quote({ text, work, textId, block, where: a page or a chapter }), scale(), onClose(from) }
export function makeBeside(o) {
  let open = false, reader = null, from = null, on = 0, rows = [], asked = 0;
  const name = h('button', { type: 'button', class: 'beside-name', title: 'Another book', onclick: () => choose() }), shut = h('button', { type: 'button', class: 'beside-shut', 'aria-label': 'Close', title: 'Close (Alt B)', onclick: () => close() }, '×');
  const place = h('div', { class: 'beside-place' }), el = h('aside', { class: 'desk-beside even', 'aria-label': 'Beside the manuscript', hidden: true }, h('div', { class: 'beside-head' }, name, shut), place); o.host.append(el);

  // In the pane the book has type and a place of its own; its marks and bookmarks are the book's.
  const own = { type: 'type.beside', 'last.reader': 'last.beside' }, store = { get: (k, d) => k === 'type' ? { ...o.store.get('type', {}), size: 18, chars: 60, turned: false, ...o.store.get(own.type, {}) } : o.store.get(own[k] || k, d), set: (k, v) => o.store.set(own[k] || k, v) };
  async function read(id) {
    leave(); const work = o.ctx.A.get(id); if (!work) return choose(); name.textContent = work.title; const mine = ++asked;
    if (!o.ctx.A.isWorkTextsLoaded(work.id)) try { await o.ctx.A.loadWorkTexts(work.id); } catch (e) { if (mine === asked && open) place.replaceChildren(o.ctx.stuck(e.message, () => read(id))); return; }
    if (mine !== asked || !open) return;   // another book, or none, in the meantime
    const kept = o.store.get('place.' + work.id, null); reader = openReader(place, { arg: kept?.textId || work.id, query: new URLSearchParams(), state: null }, { ...o.ctx, store, ask: null, opened() {}, replace() {}, quiet() {}, furniture() {}, glosses: () => [], tuned: () => ({}), notesUnder: () => true, quote: (q) => o.quote({ ...q, work, where: where(q) }) });
  }
  // Where it is in the book: the printed page, or the chapter.
  function where(q) { const b = reader?.flow?.active?.blocks.get(q.block)?.b, page = (b?.pageBreaks || []).findLast((x) => x.offset <= (q.at || 0))?.page || b?.page; return page ? String(page) : (/^chapter\s+(\d+|[ivxlc]+)$/i.exec(o.ctx.A.get(q.textId)?.label || '')?.[1] || '').replace(/^/, 'ch. ').replace(/^ch\. $/, ''); }
  function leave() { asked++; reader?.destroy(); reader = null; place.replaceChildren(); }

  // ---- choosing it ----
  function choose() {
    leave(); name.textContent = 'Books'; const books = (o.ctx.A.works || []).filter((w) => (w.chapterCount ?? (w.anchorTexts || []).length) > 0);
    const field = h('input', { type: 'text', class: 'pp-find', 'aria-label': 'Title or author', placeholder: 'Title or author', autocomplete: 'off', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'beside-list' }), list = h('div', { class: 'begin-list', id: 'beside-list', role: 'listbox' });
    const draw = () => { const re = pattern(field.value); rows = books.filter((w) => !re || (re.lastIndex = 0, re.test(`${w.title} ${w.author || ''}`))); list.replaceChildren(...rows.map((w, i) => h('div', { role: 'option', id: 'bs-' + i, class: 'beside-book', 'aria-selected': String(i === on), onclick: () => take(w) }, h('span', { class: 'begin-name' }, w.title), h('span', { class: 'begin-n' }, w.author || '')))); field.setAttribute('aria-activedescendant', rows.length ? 'bs-' + on : ''); list.children[on]?.scrollIntoView({ block: 'nearest' }); };
    field.addEventListener('input', () => { on = 0; draw(); }); field.addEventListener('keydown', (e) => { const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (d) { e.preventDefault(); on = Math.max(0, Math.min(rows.length - 1, on + d)); draw(); } else if (e.key === 'Enter' && rows[on]) { e.preventDefault(); take(rows[on]); } });
    on = 0; place.replaceChildren(h('div', { class: 'beside-choose' }, field, list)); draw(); field.focus({ preventScroll: true });
  }
  function take(w) { o.set({ work: w.id }); read(w.id).then(focus); }

  // ---- the room it takes ----
  function resize() { const W = o.host.clientWidth, whole = W < 1000 * o.scale(), w = !open ? 0 : whole ? W : Math.round(W * .44); el.style.width = w + 'px'; el.classList.toggle('whole', whole); o.root.style.marginInlineEnd = whole ? '' : w + 'px'; }
  function show(by) { from = by || null; open = true; el.hidden = false; resize(); const it = o.get(); if (it?.work && o.ctx.A.get(it.work)) read(it.work).then(focus); else choose(); }
  function close() { if (!open) return; open = false; leave(); el.hidden = true; resize(); o.onClose(from); }
  function focus() { reader ? reader.ready.then(() => reader?.focus()) : place.querySelector('input')?.focus(); }
  // A key pressed in the pane is the book's first. Esc goes back to the writing.
  function key(e) { if (!open || !el.contains(e.target)) return false; if (reader?.key(e)) return true; if (e.key === 'Escape') { if (el.classList.contains('whole')) close(); else o.onClose(null); return true; } return false; }
  return { el, show, close, resize, key, get open() { return open; }, get reader() { return reader; }, again() { if (reader?.flow) reader.again(); }, destroy() { leave(); el.remove(); o.root.style.marginInlineEnd = ''; } };
}

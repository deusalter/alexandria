// The contents of the book, your marks, notes and bookmarks in it, and finding words in it: one list with one line to type in.
// It stands over the left margin and covers none of the text. Moving through it moves the page behind.
import { capitals, h, printed } from './set.js';
import { runs } from '../js/script.js';
import { pattern } from './book.js';

/** Where a paragraph stands in its chapter: its number. The chapter itself is before all of them, a note at its foot after them. */
export const numberOf = (block) => (block && block.includes(':') ? Number(/:(\d+)$/.exec(block)?.[1] ?? Infinity) : -1);

// o: { host, book, store, here(), width(), go(place), back(), stay(), bookmarks(), notes(), earlier: where your notes are as they were, or null, page: where they stand on a page of their own, or null, highlight(q), onClose() }
export function makePanel(o) {
  const lastTab = 'reader.tab.' + o.book.work.id;
  let tab = o.store.get(lastTab, 'contents'), rows = [], on = -1, open = false, moved = false, wait = 0, drawn = null, coming = '';   // drawn: the words the list was made for; coming: what still waits for the book's, 'words' or a 'place'
  const field = h('input', { type: 'text', class: 'pp-find', 'aria-label': 'Find in this book', placeholder: 'Find', autocomplete: 'off', spellcheck: 'false', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'pp-list' });
  const tabs = h('div', { class: 'pp-tabs', role: 'tablist' }), foot = o.earlier ? h('div', { class: 'pp-foot', hidden: true }, o.page ? h('a', { href: o.page }, 'As a page') : null, h('a', { href: o.earlier }, 'Earlier days')) : null, list = h('div', { class: 'pp-list', id: 'pp-list', role: 'listbox', tabindex: '-1' }), count = h('span', { class: 'pp-count', role: 'status' });
  const el = h('aside', { class: 'page-panel even', 'aria-label': 'Contents', hidden: true }, h('div', { class: 'pp-top' }, field, count), tabs, list, ...(foot ? [foot] : [])); o.host.append(el);
  const NAMES = { contents: 'Contents', marks: 'Marks', notes: 'Notes', bookmarks: 'Bookmarks' };

  const row = (place, cls, ...kids) => {
    const r = h('div', { class: 'pp-row ' + cls, role: 'option', id: 'pp-' + rows.length, 'aria-selected': 'false' }, ...kids);
    const pg = kids.find((k) => k?.dataset?.page)?.dataset.page;
    if (pg) r.setAttribute('aria-description', 'page ' + pg);
    r._place = place;
    r.addEventListener('click', () => choose(rows.indexOf(r)).then(arrived));
    rows.push(r);
    return r;
  };
  const pageBadge = (label) => (label ? h('span', { class: 'pp-p', 'data-page': label, 'aria-hidden': 'true' }) : null);
  const chapterRow = c => {
    const part = c.partHeading || /^part\s/i.test(c.label || '') || /^part\s+(?:\d+|[ivxlcdm]+)\b/i.test(c.title || '');
    const text = part ? [c.label, c.title].filter(Boolean).join(' · ') : c.title || c.label || '';
    return row({ textId: c.id }, part ? 'chapter pp-part' : 'chapter',
      c.label && !part ? h('span', { class: 'pp-n' }, short(c.label)) : null,
      h('span', { class: 'pp-t' + (capitals(text) ? ' capitals' : ''), ...runs(text), style: c.depth ? 'padding-left:' + c.depth + 'em' : null }, printed(text, o.book.lang)),
      pageBadge(o.chapterPage?.(c.id)));
  };
  const short = (l) => l.replace(/^(chapter|canto|letter|part|book|scene|act)\s+/i, '');

  function draw() {
    rows = []; on = -1; coming = ''; const q = drawn = field.value.trim(), here = o.here(); list.replaceChildren(); count.textContent = '';
    const all = o.notes(), groups = { marks: all.filter(x => !x.note?.trim() && x.quote?.trim()), notes: all.filter(x => x.note?.trim()), bookmarks: o.bookmarks() };
    const kinds = ['contents', ...Object.keys(groups).filter(k => groups[k].length)]; if (!kinds.includes(tab)) tab = 'contents';
    list.setAttribute('aria-label', q ? 'Found' : tab === 'contents' ? 'Chapters' : NAMES[tab]);
    tabs.hidden = !!q || kinds.length < 2; if (foot) foot.hidden = !!q || (tab !== 'notes' && tab !== 'marks');
    tabs.replaceChildren(...kinds.map((k) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(k === tab), tabindex: k === tab ? '0' : '-1', onclick: () => { tab = k; o.store.set(lastTab, k); draw(); field.focus(); } }, NAMES[k])));
    if (q) find(q);
    else if (tab === 'contents') {
      list.append(...o.book.chapters.map(chapterRow));
      const i = o.book.chapters.findIndex((c) => c.id === here?.textId);
      if (i >= 0) { rows[i].classList.add('here'); rows[i].setAttribute('aria-current', 'location'); select(i, false); }
    }
    else {
      const cls = tab === 'marks' ? 'words pp-mark' : 'words';
      for (const g of grouped(groups[tab])) list.append(...g.map((x, i) => i ? row(x, cls, h('div', { class: 'pp-body' }, ...noted(x)), pageBadge(o.placePage?.(x))) : head(x)));
      if (here) nearest(here);
    }
    o.highlight(q);
  }
  const noted = (x, painted = [x.note]) => [x.note ? h('span', { class: 'pp-note', ...runs(x.note) }, painted) : null, x.quote || !x.note ? h('span', { class: 'pp-q', ...runs(x.quote) }, printed(x.quote || '', o.book.lang)) : null];
  // The list opens at where you are: at the last of them you have come to, or at the first.
  function nearest(here) {
    const nth = (p) => o.book.chapters.findIndex((c) => c.id === p.textId), at = [nth(here), numberOf(here.block), here.at || 0];
    const far = rows.findLastIndex(({ _place: p }) => { const x = [nth(p), numberOf(p.block), p.start ?? p.at ?? 0], i = x.findIndex((n, i) => n !== at[i]); return i < 0 || x[i] < at[i]; }); select(Math.max(0, far), false);
  }
  // Your own words are found too: they stand first, with those of the book they are about.
  function inNotes(q) {
    const re = pattern(q, { parted: true }); if (!re) return [];
    return o.notes().flatMap((x) => { const m = x.note && [...x.note.matchAll(re)].filter((m) => m[0]); if (!m?.length) return []; let at = 0; const parts = m.flatMap((m) => { const out = [x.note.slice(at, m.index), h('b', null, m[0])]; at = m.index + m[0].length; return out; }); return [{ ...x, painted: [...parts, x.note.slice(at)] }]; });
  }
  const head = (id) => { const c = o.book.chapter(id); return h('div', { class: 'pp-head', role: 'presentation' }, printed([c?.label, c?.title].filter(Boolean).join('  '), o.book.lang)); };
  function grouped(xs) { const m = Map.groupBy(xs, (x) => x.textId); return o.book.chapters.filter((c) => m.has(c.id)).map((c) => [c.id, ...m.get(c.id)]); }

  // "37%" and "page 214" / "214" are places. In print-page mode, only printed pages match; otherwise whole-book digital pages match (never mixed).
  function places(q) {
    const share = /^(\d{1,3}(?:[.,]\d+)?)\s*%$/.exec(q), n = share && parseFloat(share[1].replace(',', '.')), page = /^(?:(?:pages?|pp?)(?:\s+|\.\s*|(?=[\d[])))?(\[?(?:\d{1,3}(?:,\d{3})+|\d{1,5}|[ivxlc]+)\]?)$/i.exec(q);
    if (share) { if (n > 100) return []; const p = o.book.share(n / 100); return p && [p]; }
    if (!page) return [];
    if (o.printMode?.()) return o.book.page(page[1]);
    const clean = page[1].replace(/,/g, '');
    if (!/^\d{1,5}$/.test(clean)) return [];
    const hit = o.digitalPage?.(Number(clean));
    return hit ? [hit] : [];
  }
  const foundLine = (x) => { const own = x.before + x.hit + x.after, line = printed(own, o.book.lang), at = x.before.length, to = at + x.hit.length; return h('span', { class: 'pp-line', ...runs(own) }, line.slice(0, at), h('b', null, line.slice(at, to)), line.slice(to)); };
  function find(q) {
    const names = o.book.named(q).slice(0, 8), enough = q.length > 1 || /[^\x00-\x7f]/.test(q), hits = enough ? o.book.find(q) : [], named = places(q);
    coming = !named ? 'place' : !hits ? 'words' : ''; if (coming) o.book.words().then(() => { if (open && field.value.trim() === q) draw(); }, (e) => { if (open && field.value.trim() === q) count.textContent = e.message; });
    for (const x of named || []) list.append(head(x.textId), row(x, 'words', h('div', { class: 'pp-body' }, h('span', { class: 'pp-q', ...runs(x.quote || q) }, printed(x.quote || q, o.book.lang))), pageBadge(x.pageLabel || (x.page ? String(x.page) : '') || o.placePage?.(x))));
    list.append(...names.map(chapterRow)); const own = enough ? inNotes(q) : [];
    for (const g of grouped(own)) list.append(...g.map((x, i) => i ? row(x, 'words', h('div', { class: 'pp-body' }, ...noted(x, x.painted)), pageBadge(o.placePage?.(x))) : head(x)));
    for (const g of grouped(hits || [])) list.append(...g.map((x, i) => i ? row(x, 'words', h('div', { class: 'pp-body' }, foundLine(x)), pageBadge(o.placePage?.(x))) : head(x)));
    const many = (hits?.length || 0) + own.length; count.textContent = !hits || !enough ? '' : many ? String(many) + (hits.length >= 400 ? '+' : '') : names.length || !named || named.length ? '' : 'Not in this book';
  }

  function select(i, move = true) {
    if (!rows.length) return; i = Math.max(0, Math.min(rows.length - 1, i)); rows[on]?.setAttribute('aria-selected', 'false'); on = i;
    rows[on].setAttribute('aria-selected', 'true'); field.setAttribute('aria-activedescendant', rows[on].id); rows[on].scrollIntoView({ block: move ? 'nearest' : 'center' });
  }
  let going = null, shown = null;   // the row whose place the page behind is at, or on its way to
  function choose(i) { clearTimeout(wait); select(i); moved = true; shown = rows[on]; return going = Promise.resolve(o.go(shown._place)); }
  const later = (i) => { select(i); clearTimeout(wait); wait = setTimeout(() => choose(on), 90); };
  const arrived = (yes) => { if (yes !== false) stay(); };   // the place could be brought
  function stay() { clearTimeout(wait); const to = moved ? shown._place : null; if (moved) o.stay(); moved = false; close(to); }

  // Enter means what you typed, also when the list has not caught up with it. A place stands before the chapters whose
  // name has the same number, so it is waited for.
  async function enter() {
    const q = field.value.trim(); if (q !== drawn) { clearTimeout(wait); draw(); }
    if (coming === 'place' || (coming && !rows.length)) { await o.book.words().catch(() => {}); if (!open || field.value.trim() !== q) return; }
    if (on < 0 && rows.length) select(0); if (on >= 0) (moved && shown === rows[on] ? going : choose(on)).then(arrived);
  }
  field.addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(draw, 60); });
  el.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[e.key];
    if (step) { e.preventDefault(); later(on + step); }
    else if (e.key === 'Enter' && !e.target.closest('button, a')) { e.preventDefault(); enter(); }
    else if (e.key === 'Escape') { e.preventDefault(); clearTimeout(wait); if (moved) o.back(); moved = false; close(); }
    else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && e.target.closest('.pp-tabs')) { const b = [...tabs.children], i = b.indexOf(e.target) + (e.key === 'ArrowRight' ? 1 : -1); if (b[i]) { b[i].click(); tabs.querySelector('[aria-selected=true]')?.focus(); } }
    else return;
    e.stopPropagation();
  });

  let from = null;
  function show(what, focus) { from = focus || document.activeElement; const w = o.width(); el.style.width = w + 'px'; el.hidden = false; open = true; moved = false; if (what === 'search') { field.select(); } else field.value = ''; draw(); field.focus({ preventScroll: true }); }
  function close(to = moved ? shown._place : null) { if (!open) return; open = false; el.hidden = true; o.highlight(''); o.onClose(from, to); }   // to: the place chosen in it
  return { el, show, close, draw, get open() { return open; }, get moved() { return moved; }, resize() { if (open) el.style.width = o.width() + 'px'; },
    again() { if (!open) return; el.style.width = o.width() + 'px'; rows[on]?.scrollIntoView({ block: 'center' }); },   // drawn again: a list that was taken off the page stands at its top
    destroy() { clearTimeout(wait); el.remove(); } };
}

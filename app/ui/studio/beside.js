// A book beside the manuscript: the one being written about, open where you left it, with all that the Reader can do.
// Words chosen in it go into the manuscript as a quotation. Or the manuscript itself, open at another chapter (second.js).
import { h } from '../reader/set.js';
import { mount as openReader } from '../reader/index.js';
import { pattern } from '../reader/book.js';
import { rangeOf } from '../reader/offsets.js';
import { altKey, keyed } from '../js/commands.js';
import { indexAt, section, sectionOf, sections } from './text.js';

// o: { host, root, ctx (the Reader's), store, get() -> { work } or { chapter } or null, set(value), quote({ text, work, textId, block }), scale(), onClose(from),
// page: { of() its state, geo() its sizes, at() where you write, go(pos), name(section), over(section), set, lang, kept: a key for the store, essay: its title } }
export function makeBeside(o) {
  let makeSecond = null, open = false, reader = null, second = null, from = null, on = 0, rows = [], asked = 0;
  const name = h('button', { type: 'button', class: 'beside-name', title: 'Choose another', onclick: () => choose() }), kinds = h('div', { class: 'beside-kinds', hidden: true }), here = h('button', { type: 'button', class: 'beside-here', hidden: true, ...keyed('Enter', 'Write here'), onclick: () => change() }, 'Write here'), shut = h('button', { type: 'button', class: 'beside-shut', 'aria-label': 'Close', ...keyed('Alt B', 'Close'), onclick: () => close() }, '×');
  const place = h('div', { class: 'beside-place' }), el = h('aside', { class: 'desk-beside even', 'aria-label': 'Beside the manuscript', hidden: true }, h('div', { class: 'beside-head' }, name, kinds, here, shut), place); o.host.append(el);

  // In the pane the book has type and a place of its own; its marks and bookmarks are the book's.
  const own = { type: 'type.beside', 'last.reader': 'last.beside' }, store = { get: (k, d) => k === 'type' ? { ...o.store.get('type', {}), size: 18, chars: 60, turned: false, ...o.store.get(own.type, {}) } : o.store.get(own[k] || k, d), set: (k, v) => o.store.set(own[k] || k, v) };
  async function read(id, to) {
    leave(); const work = o.ctx.A.get(id); if (!work) return choose(); name.textContent = work.title; const mine = ++asked;
    for (let i = 0; i < 2 && !o.ctx.A.isWorkTextsLoaded(work.id); i++) try { await o.ctx.A.loadWorkTexts(work.id); }   // twice: the archive may have been read again meanwhile
     catch (e) { if (mine === asked && open) place.replaceChildren(o.ctx.stuck(e.message, () => read(id))); return; }
    if (mine !== asked || !open) return;   // another book, or none, in the meantime
    const kept = o.store.get('place.' + work.id, null); reader = openReader(place, { arg: to?.text || kept?.textId || work.id, query: new URLSearchParams(), state: to ? { block: to.block, at: to.start } : null }, { ...o.ctx, store, ask: null, opened() {}, replace() {}, quiet() {}, furniture() {}, glosses: () => [], tuned: () => ({}), notesUnder: () => true, quote: (q) => o.quote({ ...q, work }) });
  }
  function leave() { asked++; CSS.highlights?.delete('quoted'); reader?.destroy(); reader = null; if (second) { keep(); second.destroy(); second = null; } name.hidden = false; name.removeAttribute('aria-label'); kinds.hidden = here.hidden = true; place.replaceChildren(); }

  // ---- another chapter of the same text, or another place in this one ----
  const P = o.page, chapters = () => sections(P.of()).filter((s) => s.kind === 'chapter'), called = (s) => (chapters().length < 2 && P.essay) || P.name(s), chapterAt = (pos) => { const s = section(P.of(), indexAt(P.of(), pos)); return s?.kind === 'chapter' ? s : sections(P.of()).find((x) => x.kind === 'chapter' && x.pos >= pos) || null; };
  const keep = () => { const pos = second.at(), s = chapterAt(pos); if (s) o.store.set(P.kept, { n: s.n, at: Math.max(0, pos - s.pos) }); };
  const prepare = () => makeSecond ? Promise.resolve() : import('./second.js').then((m) => { makeSecond = m.makeSecond; });   // the first time you open one
  async function chapter(n, pos) {
    leave(); let s = sectionOf(P.of(), 'chapter', n); const was = o.store.get(P.kept, null), mine = asked; if (!s) return choose(); if (!makeSecond) {
      name.textContent = called(s); try { await prepare(); } catch { if (mine === asked && open) place.replaceChildren(o.ctx.stuck('The chapter could not be opened.', () => chapter(n, pos).then(focus))); return; }
      if (mine !== asked || !open) return; s = sectionOf(P.of(), 'chapter', n); if (!s) return choose();
    }
    second = makeSecond({ place, of: P.of, geo: P.geo, set: P.set, lang: P.lang, onPlace: (x, titled) => { name.textContent = titled ? P.within(x) : called(x); name.setAttribute('aria-label', called(x)); }, onRest: keep }); here.hidden = false; second.go(pos ?? (was?.n === n ? Math.min(s.end, s.pos + was.at) : s.body));
  }
  // While you see the title of the chapter, the line above says what it stands in; then its name.
  // The two change about: you write at the place you were reading, and the one you wrote at stands beside it.
  function change() { const to = second.at(), was = P.at(), s = chapterAt(was); if (el.classList.contains('whole')) close(); else { if (s) o.set({ chapter: s.n }); second.go(was); } P.go(to); }

  // ---- choosing it ----
  function choose(to = true) {
    leave(); const it = o.get(), all = { books: (o.ctx.A.works || []).filter((w) => (w.chapterCount ?? (w.anchorTexts || []).length) > 0).map((w) => ({ name: w.title, by: w.author || '', find: `${w.title} ${w.author || ''}`, work: w.id })), chapters: chapters().map((s) => ({ name: called(s), by: P.over(s), find: `${P.name(s)} ${P.over(s)}`, chapter: s.n })) };
    let kind = it?.chapter != null || !all.books.length ? 'chapters' : 'books', shown = kind; const WORD = { books: 'Books', chapters: P.essay ? 'Essay' : 'Chapters' }, ways = Object.keys(all).filter((k) => all[k].length);
    const press = ways.map((k) => h('button', { type: 'button', onclick: () => { kind = k; start(); field.focus({ preventScroll: true }); } }, WORD[k])); name.hidden = true; kinds.hidden = false; kinds.replaceChildren(...press);
    const field = h('input', { type: 'text', class: 'pp-find', autocomplete: 'off', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'beside-list' }), list = h('div', { class: 'begin-list', id: 'beside-list', role: 'listbox' });
    // What is not among the ones you look through may be among the others.
    const draw = () => { const re = pattern(field.value), of = (k) => all[k].filter((x) => !re || (re.lastIndex = 0, re.test(x.find))); shown = of(kind).length ? kind : ways.find((k) => of(k).length) || kind; rows = of(shown); press.forEach((b, i) => b.setAttribute('aria-pressed', String(ways[i] === shown))); field.placeholder = shown === 'books' ? 'Title or author' : 'Title'; field.setAttribute('aria-label', field.placeholder);
      list.replaceChildren(...rows.map((x, i) => h('div', { role: 'option', id: 'bs-' + i, class: 'beside-book', 'aria-selected': String(i === on), onclick: () => take(x) }, h('span', { class: 'begin-name' }, x.name), h('span', { class: 'begin-n' }, x.by)))); field.setAttribute('aria-activedescendant', rows.length ? 'bs-' + on : ''); list.children[on]?.scrollIntoView({ block: 'nearest' }); };
    field.addEventListener('input', () => { on = 0; draw(); }); field.addEventListener('keydown', (e) => { const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; const side = { ArrowRight: 1, ArrowLeft: -1 }[e.key], next = side && !field.value && ways[ways.indexOf(kind) + side]; if (d) { e.preventDefault(); on = Math.max(0, Math.min(rows.length - 1, on + d)); draw(); } else if (next) { e.preventDefault(); kind = next; start(); } else if (e.key === 'Enter' && rows[on]) { e.preventDefault(); take(rows[on]); } });
    // Of the chapters, first the one before the one you are in.
    function start() { on = 0; if (kind === 'chapters' && !field.value) { const i = all.chapters.findIndex((x) => x.chapter === chapterAt(P.at())?.n); on = i > 0 ? i - 1 : Math.min(1, all.chapters.length - 1); } draw(); const row = list.children[on]; if (row) list.scrollTop = row.offsetTop - list.offsetTop - list.clientHeight / 2; }
    place.replaceChildren(h('div', { class: 'beside-choose' }, field, list)); start(); if (to) field.focus({ preventScroll: true });
  }
  function take(x) { if (x.chapter != null) { o.set({ chapter: x.chapter }); chapter(x.chapter).then(focus); } else { o.set({ work: x.work }); read(x.work).then(focus); } }

  // ---- the room it takes ----
  function resize() { const W = o.host.clientWidth, whole = W < 1000 * o.scale(), w = !open ? 0 : whole ? W : Math.round(W * .44); el.style.width = w + 'px'; el.classList.toggle('whole', whole); o.root.style.marginInlineEnd = whole ? '' : w + 'px'; second?.dress(); }
  // It takes the keyboard when you open it, not when it opens with the manuscript.
  function show(by, to = true) { from = by || null; open = true; el.hidden = false; resize(); const it = o.get(); const n = it?.chapter != null && [o.store.get(P.kept, null)?.n, it.chapter].find((k) => k != null && sectionOf(P.of(), 'chapter', k)); const then = () => { if (to) focus(); }; if (n || n === 0) { chapter(n).then(then); } else if (it?.work && o.ctx.A.get(it.work)) read(it.work).then(then); else choose(to); }
  // At one line of one book, whatever stood here before.
  async function at(id, to) {
    open = true; el.hidden = false; resize(); if (o.get()?.work !== id) o.set({ work: id }); await read(id, to); focus(); if (!to?.end) return;
    const it = reader; await it?.ready; const b = it === reader && place.querySelector(`[data-block="${CSS.escape(to.block)}"]`), r = b && rangeOf(b, to.start, to.end); if (r) CSS.highlights?.set('quoted', new Highlight(r));
  }
  function close() { if (!open) return; open = false; leave(); el.hidden = true; resize(); o.onClose(from); }
  function focus() { if (second) return second.focus(); reader ? Promise.resolve(reader.ready).then(() => reader?.focus()) : place.querySelector('input')?.focus(); }
  // A key pressed in the pane is the book's first. Esc goes back to the writing.
  function key(e) { if (!open || !el.contains(e.target)) return false; if (altKey(e) === 'b') return false; if (reader?.key(e)) return true; if (second && e.key === 'Enter' && e.target === second.view.contentDOM) { change(); return true; } if (second && e.altKey && /^Page(Up|Down)$/.test(e.key)) return second.step(e.key === 'PageUp' ? -1 : 1); if (e.key === 'Escape') { if (el.classList.contains('whole')) close(); else o.onClose(null); return true; } return false; }
  return { el, show, at, close, prepare, resize, key, get open() { return open; }, get reader() { return reader; }, again() { if (reader?.flow) reader.again(); second?.dress(); }, dress() { second?.dress(); }, follow(u) { second?.follow(u); }, destroy() { leave(); el.remove(); o.root.style.marginInlineEnd = ''; } };
}

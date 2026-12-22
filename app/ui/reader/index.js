// The Reader: one book, open where you left it. mount(host, route, ctx) puts it in a place and returns
// { destroy, focus, show(route) }. Everything it needs from the app comes in ctx; it knows no theme and no server.
import { makeFlow } from './flow.js';
import { h } from './set.js';
import { rangeOf, sentences } from './offsets.js';
import { openBook, nameOf, pattern } from './book.js';
import { makeNotes } from './notes.js';
import { makePanel } from './panel.js';
import { makeTypeLine, fit } from './type.js';
import { makeOriginal } from './original.js';

// What stands on the paper while the words are on their way: seen only when that takes a while.
export const waiting = (name, whose) => h('div', { class: 'reader-wait', role: 'status' }, h('span', { class: 'wait-name' }, name || ''), h('span', { class: 'wait-whose' }, whose || ''));

const REST = 2400, EDITING = 'input, textarea, select, [contenteditable]';

// ctx: { A, api, chapter(id), stuck(message, again), store, go(address), replace(address, {state}), furniture(P), glosses(P), ask(sel), local, session, scale(), tuned(), empty(host), remember, source, opened(P), quiet(yes), over(), original(work) }
export function mount(host, route, ctx) {
  const { store } = ctx, last = store.get('last.reader', null);
  const book = openBook(ctx, route.arg) || openBook(ctx, last) || openBook(ctx, ctx.A.works?.[0]?.id);
  if (!book) { ctx.empty(host); return { destroy() { host.replaceChildren(); }, focus() { host.querySelector('a, button')?.focus(); }, show: () => false }; }
  const KEY = { place: 'place.' + book.work.id, last: 'last.' + book.work.id, marks: 'bookmarks.' + book.work.id, leaf: 'leaf.' + book.work.id, original: 'original.' + book.work.id };
  let type = fit(store.get('type', {})), at = null, trail = [], dead = false, sheetKept = 0, named = null, asked = null;

  // ---- the parts ----
  const scroller = h('div', { class: 'page-run', tabindex: '-1' }), place = h('div', { class: 'read-place' }), status = h('div', { class: 'read-status', role: 'status' });
  const word = (name, key, fn) => h('button', { type: 'button', title: `${name} (${key})`, onclick: (e) => fn(e.currentTarget) }, name);
  const buttons = { contents: word('Contents', 'C', (b) => togglePanel('contents', b)), search: word('Search', 'F', (b) => togglePanel('search', b)), mark: word('Bookmark', 'B', () => bookmark()), type: word('Type', 'Y', (b) => toggleType(b)) };
  const file = ctx.original?.(book.work) || null, scan = !!file?.scan; if (file && !scan) buttons.original = word('Original', 'O', (b) => original.toggle(b, leafOf(at)));
  const foot = h('div', { class: 'read-foot even' }, h('div', { class: 'acts' }, buttons.contents, buttons.search), h('div', { class: 'middle' }, place, status), h('div', { class: 'acts far' }, buttons.mark, buttons.original || '', buttons.type));
  const label = h('div', { class: 'thread-label', hidden: true }), thread = h('div', { class: 'read-thread', 'aria-hidden': 'true' }), ribbon = h('div', { class: 'ribbon', 'aria-hidden': 'true', hidden: true });
  const turns = [-1, 1].map((d) => h('button', { type: 'button', class: 'turner ' + (d < 0 ? 'prev' : 'next'), tabindex: '-1', 'aria-label': d < 0 ? 'Page back' : 'Page on', onclick: () => flow.turn(flow.rtl ? -d : d) }, d < 0 ? '‹' : '›'));
  const root = h('div', { class: 'reading-host' }, scroller, ...turns, ribbon, foot, thread, label); host.append(root);

  // ---- the page as it was printed: beside its words, or in place of them when it was only scanned ----
  const leaves = new Map();   // what a printed page calls itself
  const original = file && makeOriginal({ host: root, file, scale: ctx.scale, page: scan ? store.get(KEY.leaf, 1) : 1, open: scan || !!store.get(KEY.original, false), label: (n) => leaves.get(n),
    onPage(n) { if (scan) { store.set(KEY.leaf, n); tellPlace(); } }, onOpen(yes) { store.set(KEY.original, yes); pressed(); }, onClose: (from) => refocus(from) });
  function pressed() { buttons.original?.setAttribute('aria-pressed', String(original.open)); }
  const leafOf = (p) => { const P = flow.active; if (!P || !p) return 0; const b = p.block ? P.blocks.get(p.block)?.b : P.chapter.blocks[0]; return (b?.pageBreaks || []).findLast((x) => x.offset <= (p.at || 0))?.page || b?.page || 0; };

  // ---- the page ----
  const tuned = () => { const t = ctx.tuned?.() || {}; return fit({ ...type, ...Object.fromEntries(Object.entries(t).filter(([, v]) => v != null)), ...(scan && { turned: false }) }); };
  const flow = makeFlow(scroller, {
    chapters: book.chapters, load: book.load, type: tuned(), scale: ctx.scale, asset: ctx.asset && ((src) => ctx.asset(book.work.id, src)),
    notesUnder: () => ctx.notesUnder?.(), foldLeft: () => ctx.foldLeft?.(),
    items(P) { notes.items(P); for (const g of ctx.glosses?.(P) || []) { const b = P.blocks.get(g.target); if (b) flow.add(P, 'left', { el: g.el, anchor: b.el, block: g.target, agent: g.agent, kind: 'agent', summons: g.summons }); } },
    furniture: (P) => ctx.furniture?.(P), onProgress() {},
    onChapter(P) { P.flow = flow; for (const b of file ? P.chapter.blocks : []) for (const x of [b, ...(b.pageBreaks || [])]) if (x.page && x.pageLabel) leaves.set(x.page, x.pageLabel); ctx.opened?.(P); store.set('last.reader', P.id); store.set(KEY.last, P.id); if (trail.length && trail.at(-1).to !== P.id) trail = []; paint(); },
    // Reading on puts the app's bar out of the way; turning back brings it. Being put somewhere is neither.
    onPlace(p) { if (p.read && at && p.book !== at.book) ctx.quiet?.(p.block != null && p.book > at.book); at = p; tellPlace(); }, onTrouble: (e, again) => trouble(e, again),
  });
  const notes = makeNotes({ host: root, scroller, flow: () => flow, ctx, say, hush });

  // ---- where you are ----
  function tellPlace() {
    if (!at) return; const c = book.chapter(at.textId), top = at.block == null; original?.follow(leafOf(at));
    if (scan) { at.book = original.page / original.count; for (const b of flow.active?.col.querySelectorAll('.scanned button') || []) { const yes = +b.dataset.leaf === original.page; if (yes !== b.hasAttribute('aria-current')) { b.toggleAttribute('aria-current', yes); if (yes) b.scrollIntoView({ block: 'nearest' }); } } }
    thread.style.setProperty('--at', at.book.toFixed(4));
    const where = flow.type.turned ? `${at.sheet} of ${at.sheets}` : Math.round(at.book * 100) + '%';
    const name = top ? '' : c.title || c.label;
    if (trail.length) place.replaceChildren(h('button', { type: 'button', class: 'way-back', title: 'Alt with the left arrow', onclick: back }, 'Back to ' + (trail.at(-1).textId === trail.at(-1).to ? 'where you were' : book.chapter(trail.at(-1).textId).label || book.chapter(trail.at(-1).textId).title)));
    else place.replaceChildren(...(name ? [h('span', { class: 'read-name' }, name)] : []), h('span', { class: 'read-n' }, where));
    const m = here(); buttons.mark.textContent = m ? 'Bookmarked' : 'Bookmark'; buttons.mark.setAttribute('aria-pressed', String(!!m)); ribbon.hidden = !m;
    keep(); clearTimeout(sheetKept);
    // The address you came by stays while its chapter is on its way; one that names a passage, until you read on.
    if (asked && (asked.coming || (asked.passage === at.textId && !at.read))) return; asked = null;
    const address = () => { if (!dead) ctx.replace?.('#reader/' + (named = at.textId), { state: { block: at.block, at: at.at } }); };
    if (named !== at.textId) address(); else sheetKept = setTimeout(address, 250);   // the chapter at once, the words when you rest
  }
  const keep = () => store.set(KEY.place, { textId: at.textId, block: at.block, at: at.at, book: Math.round(at.book * 1e4) / 1e4 });   // at once: the window may close
  let sayTimer = 0;
  function say(text, act) {
    clearTimeout(sayTimer); status.replaceChildren(text, act ? h('button', { type: 'button', onclick: () => { hush(); act.fn(); } }, act.word) : ''); foot.classList.add('saying'); wake();
    sayTimer = setTimeout(hush, act ? 9000 : 2200);
  }
  function hush() { clearTimeout(sayTimer); foot.classList.remove('saying'); status.replaceChildren(); }

  // ---- going somewhere, and back again ----
  const spot = () => { const p = flow.place(); return p && { textId: p.textId, block: p.block, at: p.at }; };
  function leave(to) { const p = spot(); if (p) trail.push({ ...p, to }); if (trail.length > 20) trail.shift(); }
  // False when the chapter could not be brought: you stay where you are, and can try again.
  async function go(p, again = () => go(p)) { try { await flow.go(p.textId, { block: p.block, at: p.at ?? p.start ?? 0, end: p.end, top: p.at != null ? .02 : .3 }); return true; } catch (e) { if (!dead) trouble(e, again); return false; } }
  let stuck = null; function trouble(e, again) { if (flow.active) say(e.message, { word: 'Try again', fn: again }); else { stuck?.remove(); stuck = ctx.stuck(e.message, () => { stuck.remove(); stuck = null; again(); }); scroller.append(stuck); } }
  async function jump(p) { leave(p.textId); if (await go(p, () => jump(p))) tellPlace(); else trail.pop(); }
  async function back() { const p = trail.pop(); if (!p) return; const rest = trail; if (!await go(p, back)) { trail = [...rest, p]; return; } trail = rest; tellPlace(); scroller.querySelector('.column')?.focus({ preventScroll: true }); }

  // ---- the line of the book ----
  const chars = book.chapters.map((c) => c.chars || 1), all = chars.reduce((a, b) => a + b, 0), starts = []; { let n = 0; for (const c of chars) { starts.push(n / all); n += c; } }
  const upTo = (textId, frac = 0) => { const i = book.chapters.findIndex((c) => c.id === textId); return i < 0 ? 0 : starts[i] + frac * chars[i] / all; };
  function paint() {
    const W = root.clientWidth || 1280, gaps = W / chars.length > 14;
    const seg = starts.map((s, i) => { const a = s * W + (i && gaps ? .75 : 0), b = (s + chars[i] / all) * W - (gaps ? .75 : 0); return `M${a.toFixed(1)},0h${Math.max(.5, b - a).toFixed(1)}`; }).join('');
    const line = (cls) => `<svg class="${cls}" width="${W}" height="3" viewBox="0 0 ${W} 3" preserveAspectRatio="none"><path d="${seg}" stroke="currentColor" stroke-width="6" fill="none"/></svg>`;
    thread.innerHTML = line('all') + line('read');
    for (const m of bookmarks()) thread.append(h('i', { style: `left:${(upTo(m.textId, m.frac || 0) * 100).toFixed(2)}%` }));
  }
  const chapterAt = (x) => { const f = x / root.clientWidth; let i = starts.findLastIndex((s) => s <= f); return book.chapters[Math.max(0, i)]; };
  thread.addEventListener('pointermove', (e) => { const r = root.getBoundingClientRect(), x = e.clientX - r.left, c = chapterAt(x); label.textContent = nameOf(c); label.hidden = false; const w = label.offsetWidth; label.style.left = Math.max(8, Math.min(r.width - w - 8, x - w / 2)) + 'px'; });
  thread.addEventListener('pointerleave', () => { label.hidden = true; });
  thread.addEventListener('click', (e) => { if (scan) original.go(Math.ceil((e.clientX - root.getBoundingClientRect().left) / root.clientWidth * original.count)); else jump({ textId: chapterAt(e.clientX - root.getBoundingClientRect().left).id }); });

  // ---- bookmarks ----
  const bookmarks = () => { const b = store.get(KEY.marks, []); return Array.isArray(b) ? b.filter((m) => book.chapter(m.textId)) : []; };
  function here() {                                   // a bookmark whose words are on the open page or screen
    const P = flow.active; if (!P) return null; const s = scroller.getBoundingClientRect();
    return bookmarks().find((m) => { if (m.textId !== P.id) return false; if (!m.block) return at?.block == null; const el = P.blocks.get(m.block)?.el; if (!el) return false;
      const r = (el._text && rangeOf(el, m.at, m.at + 1) || el).getClientRects()[0]; return r && r.bottom > s.top + 2 && r.top < s.bottom - 20 && r.left >= s.left && r.left < s.right; });
  }
  function bookmark() {
    if (!flow.active) return;
    const old = here(); let list = bookmarks();
    if (old) { list = list.filter((m) => m !== old && !(m.textId === old.textId && m.block === old.block && m.at === old.at)); say('Bookmark removed.', { word: 'Undo', fn: () => { store.set(KEY.marks, [...bookmarks(), old]); paint(); tellPlace(); } }); }
    else {
      const p = flow.place(), P = flow.active, el = p.block && P.blocks.get(p.block)?.el, text = el?._text || P.title || '', from = el ? Math.max(0, p.at) : 0;
      const quote = text.slice(from, from + 90).replace(/\s+\S*$/, '').trim(); list.push({ textId: p.textId, block: p.block, at: p.at, quote, frac: Math.max(0, (p.book - upTo(p.textId)) * all / chars[book.chapters.findIndex((c) => c.id === p.textId)]), date: new Date().toISOString().slice(0, 10) });
    }
    store.set(KEY.marks, list); paint(); tellPlace(); if (panel.open) panel.draw();
  }

  // ---- contents, search, type ----
  const press = (b, yes) => b.setAttribute('aria-expanded', String(yes)), words = typeof Highlight === 'function' ? new Highlight() : null; if (words) CSS.highlights.set('page-find', words);
  function highlight(q) { if (!words) return; words.clear(); const re = q && q.length > 1 && pattern(q); if (!re) return; for (const b of flow.active?.blocks.values() || []) { const t = b.el._text; if (!t) continue; re.lastIndex = 0; for (let m; (m = re.exec(t));) { const r = rangeOf(b.el, m.index, m.index + m[0].length); if (r) words.add(r); if (!m[0].length) re.lastIndex++; } } }
  let looking = '';
  const panel = makePanel({ host: root, book, here: () => at,
    width: () => { const g = flow.geo, col = flow.active ? flow.active.col.getBoundingClientRect().left - root.getBoundingClientRect().left : 0; return Math.round(col > 228 * g.scale ? Math.min(360 * g.scale, col - 18 * g.scale) : 320 * g.scale); },
    go: async (p) => { if (!panel.from) panel.from = spot(); const there = await go(p); highlight(looking); return there; }, back: async () => { const p = panel.from; panel.from = null; if (p && await go(p)) tellPlace(); },
    stay: () => { const p = panel.from; panel.from = null; if (p) { trail.push({ ...p, to: flow.active.id }); tellPlace(); } },
    bookmarks: () => bookmarks().sort((a, b) => upTo(a.textId, a.frac) - upTo(b.textId, b.frac)),
    notes: () => book.chapters.flatMap((c) => ctx.A.annotationsOn(c.id).filter((a) => a.quote).map((a) => ({ textId: c.id, block: a.target, start: a.start, end: a.end, quote: a.quote, note: a.note }))),
    highlight: (q) => { looking = q; highlight(q); }, onClose: (from) => { press(buttons.contents, false); press(buttons.search, false); refocus(from); } });
  const refocus = (from) => (from?.isConnected && root.contains(from) ? from : flow.active?.col)?.focus({ preventScroll: true });
  function togglePanel(what, by) { if (panel.open) return panel.close(); line.close(); notes.hide(); panel.from = null; panel.show(what, by); press(buttons[what], true); }
  const line = makeTypeLine({ host: root, get: () => type, set: (t) => { type = t; store.set('type', t); flow.setType(tuned()); panel.resize(); tellPlace(); }, onClose: (from) => { press(buttons.type, false); refocus(from); } });
  function toggleType(by) { if (line.open) return line.close(); panel.close(); notes.hide(); line.show(by); press(buttons.type, true); }

  // ---- the number of a printed page brings that page ----
  root.addEventListener('click', (e) => { const b = e.target.closest?.('[data-leaf]'); if (!b || !original) return; if (scan) original.go(+b.dataset.leaf); else original.show(+b.dataset.leaf, flow.active?.col); });

  // ---- a printed note: beside its line already; following it lights it, and unfolds it ----
  root.addEventListener('click', (e) => {
    const a = e.target.closest?.('.fnref'); if (!a) return; e.preventDefault();
    const P = flow.active, it = P?.items.right.find((x) => x.kind === 'book' && x.id === a.dataset.note), el = it?.el || P?.notes.get(a.dataset.note); if (!el) return;
    if (it) { it.open = true; flow.settle(P); } else el.scrollIntoView({ block: 'nearest' }); el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  });

  // ---- what stays while you read ----
  let resting = 0; const away = (yes) => root.classList.toggle('away', yes);
  function wake() { away(false); clearTimeout(resting); resting = setTimeout(() => { if (!dead && !panel.open && !line.open && !foot.matches(':hover') && !foot.contains(document.activeElement)) away(true); }, REST); }
  let px = 0, py = 0; const onMove = (e) => { if (Math.abs(e.clientX - px) + Math.abs(e.clientY - py) > 3) { px = e.clientX; py = e.clientY; wake(); } };
  document.addEventListener('pointermove', onMove, { passive: true });

  // ---- keys ----
  const letters = { c: () => togglePanel('contents'), f: () => togglePanel('search'), b: bookmark, y: () => toggleType(), j: () => choose(1), k: () => choose(-1), m: markChosen, n: () => notes.note(notes.current() || sentence()), [ctx.quote ? 'q' : 'a']: () => notes[ctx.quote ? 'quote' : 'ask'](notes.current() || sentence()), '[': () => step(-1), ']': () => step(1), ...(buttons.original && { o: () => original.toggle(buttons.original, leafOf(at)) }) };
  const step = (d) => { const id = flow.active && flow.near(flow.active.id, d); if (id) go({ textId: id }); };
  function sentence() { const p = flow.place(), P = flow.active, el = P && (P.blocks.get(p.block) || [...P.blocks.values()].find((x) => x.el._text))?.el; if (!el) return null; const end = Math.min(el._text.length, Math.max(1, el._text.indexOf('. ', p.at || 0) + 1 || el._text.length)); return { parts: [{ block: el.dataset.block, el, start: p.block ? p.at : 0, end, quote: el._text.slice(p.block ? p.at : 0, end) }], range: rangeOf(el, p.block ? p.at : 0, end), quote: el._text.slice(p.block ? p.at : 0, end) }; }
  // ---- a sentence chosen by the keyboard: selected as with the mouse, so whatever can be done with words can be done with it ----
  let lately = null, choosing = false;                  // the last one, which the next is counted from when its selection has gone
  const worded = (P) => [...P.blocks.values()].map((x) => x.el).filter((el) => el._text?.trim());
  function inView(range) {
    const rects = range ? [...range.getClientRects()].filter((q) => q.width) : [], a = rects[0], z = rects.at(-1); if (!a) return false;
    const s = scroller.getBoundingClientRect(), c = flow.active.col.getBoundingClientRect();
    return flow.type.turned ? a.left >= c.left - 9 && a.left < c.right : a.top >= s.top && a.bottom < foot.getBoundingClientRect().top && (z.bottom <= foot.getBoundingClientRect().top || a.top < s.top + s.height / 3);
  }
  async function choose(d) {
    if (choosing || !flow.active) return; choosing = true;
    try {
      const sel = notes.current(), gone = !sel && lately && flow.pageOf(lately.textId)?.blocks.get(lately.block)?.el, was = sel ? (d < 0 ? sel.parts[0] : sel.parts.at(-1)) : gone && inView(rangeOf(gone, lately.start, lately.end)) ? { ...lately, el: gone } : null;
      let P = was ? pageAt(was.el) : flow.active, el = was?.el, hit = null; if (!P) return;
      let all = worded(P);
      if (was) hit = d > 0 ? sentences(el._text).find((s) => s.start >= was.end) : sentences(el._text).findLast((s) => s.end <= was.start);
      else {                                         // the first that begins on the page
        const p = flow.place(), ids = [...P.blocks.keys()], from = ids.indexOf(p.block); el = all.find((x) => ids.indexOf(x.dataset.block) >= from) || all.at(-1);
        if (el) hit = sentences(el._text).find((s) => s.start >= (el.dataset.block === p.block ? p.at - 2 : 0));
      }
      const step = was ? d : 1;
      for (let i = all.indexOf(el); !hit;) {
        el = all[i += step];
        if (!el) { const id = flow.near(P.id, step); if (!id || !await go({ textId: id }) || dead) return; P = flow.active; if (P.id !== id) return; all = worded(P); el = step > 0 ? all[0] : all.at(-1); i = all.indexOf(el); if (!el) return; }
        hit = step > 0 ? sentences(el._text)[0] : sentences(el._text).at(-1);
      }
      if (!inView(rangeOf(el, hit.start, hit.end)) && (!await go({ textId: P.id, block: el.dataset.block, start: hit.start, end: hit.end }) || dead)) return;
      take(el, hit); const m = notes.marked(notes.current());
      ctx.announce?.(el._text.slice(hit.start, hit.end) + (m ? (m.note ? ' (your note)' : ' (marked)') : ''));
    } finally { choosing = false; }
  }
  const pageAt = (el) => flow.pageOf(el.closest('.book').dataset.text);
  function take(el, { start, end }) { lately = { textId: pageAt(el).id, block: el.dataset.block, start, end }; const r = rangeOf(el, start, end), s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  // M marks what is chosen, and takes that mark away again. With nothing chosen it chooses, and the next M marks.
  function markChosen() {
    if (notes.held) return; const s = notes.current(); if (!s) return choose(1);
    const part = s.parts[0], P = pageAt(part.el), old = notes.marked(s), mine = lately && lately.textId === P.id && lately.block === part.block && lately.start === part.start && lately.end === part.end;
    if (old?.note) return ctx.announce?.('There is a note on it.');
    if (old) notes.unmark(P, old); else { notes.mark(s); ctx.announce?.('Marked.'); }
    if (mine) take(P.blocks.get(part.block).el, part);   // the paragraph has been set again
  }

  // True when the key was the Reader's.
  function key(e) { let mine = false; keys(e, () => { mine = true; e.preventDefault(); }); return mine; }
  function keys(e, done) {
    if (dead || e.defaultPrevented) return;
    const k = e.key, low = k.length === 1 ? k.toLowerCase() : k, typing = e.target.closest?.(EDITING);
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      if (!typing && (low === 'z' || low === 'y')) { done(); if (!ctx.over?.(e) && low === 'z' && !e.shiftKey) notes.undo(); return; }
      if (ctx.over?.(e)) return;
      if (low === 'f' && !scan) { done(); panel.open ? panel.el.querySelector('input').focus() : togglePanel('search'); }
      return;
    }
    if (ctx.over?.(e)) return;
    if (!flow.active && !/^([cfy]|escape)$/i.test(k)) return;   // no chapter is here yet
    if (e.altKey && k === 'ArrowLeft' && trail.length) { done(); back(); return; }
    if (typing && !(e.altKey && letters[low])) return;
    if (k === 'Escape') { if (notes.showing) { done(); notes.hide(); getSelection().removeAllRanges(); } else if (line.open) { done(); line.close(); } else if (panel.open) { done(); panel.close(); } else if (original?.key(e)) done(); return; }
    if (root.contains(e.target) && e.target.closest('.page-panel, .type-line') && !e.altKey) return;
    if (e.target.closest?.('button, a, summary') && (k === ' ' || k === 'Enter')) return;
    if (original?.key(e)) { done(); return; }
    if (scan) return;                                // there are no words to mark, find or set
    const mv = flow.type.turned ? { ' ': e.shiftKey ? -1 : 1, PageDown: 1, PageUp: -1, ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[k] : { ' ': e.shiftKey ? -1 : 1, PageDown: 1, PageUp: -1 }[k];
    if (mv && !e.altKey) { if (e.shiftKey && k !== ' ') return; done(); away(true); return flow.turn(flow.rtl && /^Arrow(Left|Right)$/.test(k) ? -mv : mv); }
    if (!flow.type.turned && !e.shiftKey && !e.altKey && (k === 'ArrowDown' || k === 'ArrowUp')) { done(); away(true); scroller.scrollBy({ top: (k === 'ArrowDown' ? 2 : -2) * flow.geo.line }); return; }
    if ((k === 'Home' || k === 'End') && !e.shiftKey) { done(); flow.edge(k === 'End'); return; }
    if (letters[low] && !e.shiftKey) { done(); letters[low](); }
  }
  let rolled = 0, rolledAt = 0;
  scroller.addEventListener('wheel', (e) => {
    if (!flow.type.turned || e.ctrlKey || e.target.closest?.('.brim')) return; e.preventDefault(); const t = performance.now(); if (t - rolledAt > 400) rolled = 0;
    rolled += Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX; if (Math.abs(rolled) >= 60 && t - rolledAt > 260) { flow.turn(rolled > 0 ? 1 : -1); rolled = 0; rolledAt = t; away(true); } else if (!rolledAt) rolledAt = t - 300;
  }, { passive: false });
  const ro = new ResizeObserver(() => { paint(); panel.resize(); original?.resize(); }); ro.observe(root);

  // ---- opening it ----
  async function show(r, again = () => show(r)) {
    named = r.arg; const mine = asked = { coming: true, passage: null };   // the address you came by says it already
    const q = r.query?.get?.('at'), st = r.state, kept = store.get(KEY.place, null) || { textId: store.get(KEY.last, null) }; let id = r.arg && book.chapter(r.arg) ? r.arg : null, p = null;
    if (id && q) { mine.passage = id; const a = ctx.A.annotations?.find((x) => x.id === q) || ctx.A.get(q), s = Number(r.query.get('start')) || 0, e = Number(r.query.get('end')) || 0;   // a mark made just now is not in the index yet
       p = a?.quote && a.target ? { textId: id, block: a.target, start: a.start, end: a.end, flash: a.id } : { textId: id, block: q, start: s, ...(e > s ? { end: e } : {}), flash: q }; }
    else if (id && st?.block) p = { textId: id, block: st.block, at: st.at || 0 };
    else if (kept && book.chapter(kept.textId) && (!id || (id === kept.textId && id === last && !r.fresh))) p = kept;
    p ||= { textId: id || book.chapters[0].id };
    let coming = null; if (!flow.active) { const c = book.chapter(p.textId); scroller.append(coming = waiting(c.title || c.label, book.work.title)); }
    const there = await go(p, again); coming?.remove(); if (dead) return false;
    mine.coming = false; if (!there && asked === mine) asked = null; const now = flow.place(); if (now) { at = now; tellPlace(); } if (!there) return false;
    if (scan) { const b = flow.active.blocks.get(p.block)?.b; if (b?.kind === 'pdf-page') original.go(b.page); }
    if (p.flash) { const x = flow.active.items.right.find((i) => i.id === p.flash)?.el || flow.active.col.querySelector(`mark[data-a~="${CSS.escape(p.flash)}"]`) || flow.active.blocks.get(p.flash)?.el; x?.classList.add('flash'); }
    wake(); return true;
  }
  const ready = show(route); paint(); pressed(); if (original?.open) original.draw(); notes.recover();   // words that a closed window left behind

  return {
    ready, flow, notes, key, work: book.work.id,
    show(r) { const other = openBook(ctx, r.arg); if (!other || other.work.id !== book.work.id) return false; if (r.arg !== flow.active?.id || r.query?.get?.('at')) { clearTimeout(sheetKept); flow.rejoin(); const hop = () => { leave(r.arg); show(r, hop).then((there) => { if (!there && !dead) trail.pop(); }); }; hop(); } return true; },
    // Drawn again in the same place (another theme, a window opened over it): the same words stay under the eye.
    again() { const p = at; flow.setType(tuned(), p); if (p && p.block == null && !flow.type.turned) flow.edge(false); tellPlace(); paint(); if (flow.active) ctx.opened?.(flow.active); },
    // The archive was read again: marks made, changed or taken away elsewhere are followed on the pages that are here.
    follow() { flow.stay(() => { for (const c of book.chapters) { const P = flow.pageOf(c.id); if (P) notes.follow(P, book.marks(P.id, P.chapter.blocks)); } }); },
    retune() { flow.setType(tuned()); }, relayout() { flow.reflow(); },
    focus() { (flow.active?.col || scroller).focus({ preventScroll: true }); },
    destroy() { dead = true; clearTimeout(resting); clearTimeout(sheetKept); clearTimeout(sayTimer); if (at) keep(); document.removeEventListener('pointermove', onMove); ro.disconnect(); if (words) CSS.highlights.delete('page-find'); notes.destroy(); panel.destroy(); line.destroy(); original?.destroy(); flow.destroy(); ctx.quiet?.(false); root.remove(); },
  };
}

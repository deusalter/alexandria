// A book beside the manuscript: the one being written about, open where you left it, with all that the Reader can do.
// Words chosen in it go into the manuscript as a quotation. Or the manuscript itself, open at another chapter (second.js),
// or one of your notes, to read and to write in (js/mind/note-beside.js), or one of your questions, with the passages
// under it (desk/asked.js).
import { h } from '../reader/set.js';
import { pattern } from '../reader/book.js';
import { rangeOf } from '../reader/offsets.js';
import { altKey, keyed } from '../js/commands.js';
import { partSheet } from '../js/loader.js';
import { indexAt, section, sectionOf, sections } from './text.js';

// o: { host, root, ctx (the Reader's), store, get() -> { work } or { chapter } or { note } or { question } or null, set(value), quote({ text, work, textId, block }), scale(), onClose(from),
// page: { of() its state, geo() its sizes, at() where you write, go(pos), name(section), over(section), set, lang, kept: a key for the store, essay: its title } }
export function makeBeside(o) {
  let makeSecond = null, open = false, reader = null, second = null, leaf = null, from = null, on = 0, rows = [], asked = 0, last = 0;
  const name = h('button', { type: 'button', class: 'beside-name', title: 'Choose another', onclick: () => choose() }), kinds = h('div', { class: 'beside-kinds', hidden: true }), here = h('button', { type: 'button', class: 'beside-here', hidden: true, ...keyed('Enter', 'Write here'), onclick: () => change() }, 'Write here'), shut = h('button', { type: 'button', class: 'beside-shut', 'aria-label': 'Close', ...keyed('Alt B', 'Close'), onclick: () => close() }, '×');
  const place = h('div', { class: 'beside-place' }), el = h('aside', { class: 'desk-beside even', 'aria-label': 'Beside the manuscript', tabindex: '-1', hidden: true }, h('div', { class: 'beside-head' }, name, kinds, here, shut), place); o.host.append(el);
  // Hold keys pressed while a new note finishes mounting so nothing leaks to the manuscript or is lost.
  let pendingKeys = null;
  function clearPending() { pendingKeys = null; }
  function startPending() { pendingKeys = []; }
  function flushPending() {
    const queued = pendingKeys;
    pendingKeys = null;
    if (!queued?.length) return;
    const at = document.activeElement;
    if (!at || !el.contains(at)) return;
    if (at.matches?.('textarea, input')) {
      let v = at.value;
      for (const k of queued) v = k === 'Backspace' ? v.slice(0, -1) : v + k;
      at.value = v;
      at.setSelectionRange(v.length, v.length);
      at.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (at.isContentEditable) {
      let text = '';
      for (const k of queued) text = k === 'Backspace' ? text.slice(0, -1) : text + k;
      if (text) document.execCommand('insertText', false, text);
    }
  }
  el.addEventListener('keydown', (e) => {
    if (!pendingKeys || e.target !== el) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); pendingKeys.push('Backspace'); }
    else if (e.key.length === 1) { e.preventDefault(); e.stopPropagation(); pendingKeys.push(e.key); }
  });

  // In the pane the book has type and a place of its own; its marks and bookmarks are the book's.
  const own = { type: 'type.beside', 'last.reader': 'last.beside', visiting: 'visiting.beside' }, store = { get: (k, d) => k === 'type' ? { ...o.store.get('type', {}), size: 18, chars: 60, turned: false, ...o.store.get(own.type, {}) } : o.store.get(own[k] || k, d), set: (k, v) => o.store.set(own[k] || k, v), change: (k, to) => o.store.change(own[k] || k, to) };
  let readerModule = null;
  async function read(id, to, focusChoose = true) {
    leave(); const work = o.ctx.A.get(id); if (!work) { choose(typeof focusChoose === 'function' ? focusChoose() : focusChoose); return false; } name.textContent = work.title; const mine = last = ++asked;
    const mod = (readerModule ??= import('../reader/index.js'));
    for (let i = 0; i < 2 && !o.ctx.A.isWorkTextsLoaded(work.id); i++) try { await o.ctx.A.loadWorkTexts(work.id); }   // twice: the archive may have been read again meanwhile
     catch (e) { if (mine === asked && open) place.replaceChildren(o.ctx.stuck(e.message, () => read(id))); return false; }
    const { mount: openReader } = await mod;
    if (mine !== asked || !open) return false;   // another book, or none, in the meantime
    const kept = o.store.get('place.' + work.id, null); reader = openReader(place, { arg: to?.text || kept?.textId || work.id, query: new URLSearchParams(), state: to ? { block: to.block, at: to.start } : kept?.block ? { block: kept.block, at: kept.at } : null, visit: !!to }, { ...o.ctx, store, ask: null, opened: (P) => P.col.setAttribute('aria-label', [work.title, P.title].filter(Boolean).join(', ')), replace() {}, quiet() {}, furniture() {}, glosses: () => [], tuned: () => ({}), notesUnder: () => true, quote: (q) => { aside(); o.quote({ ...q, work }); } });
    return true;
  }
  function leave() { clearPending(); asked++; CSS.highlights?.delete('quoted'); reader?.destroy(); reader = null; if (second) { keep(); second.destroy(); second = null; } if (leaf) { turned(); leaf.destroy(); leaf = null; } name.hidden = false; name.removeAttribute('aria-label'); kinds.hidden = here.hidden = true; place.replaceChildren(); }

  // ---- another chapter of the same text, or another place in this one ----
  const P = o.page, chapters = () => sections(P.of()).filter((s) => s.kind === 'chapter'), called = (s) => (chapters().length < 2 && P.essay) || P.name(s), chapterAt = (pos) => { const s = section(P.of(), indexAt(P.of(), pos)); return s?.kind === 'chapter' ? s : sections(P.of()).find((x) => x.kind === 'chapter' && x.pos >= pos) || null; };
  const keep = () => { const pos = second.at(), s = chapterAt(pos); if (s) o.store.set(P.kept, { n: s.n, at: Math.max(0, pos - s.pos) }); };
  const prepare = () => makeSecond ? Promise.resolve() : import('./second.js').then((m) => { makeSecond = m.makeSecond; });   // the first time you open one
  async function chapter(n, pos) {
    leave(); let s = sectionOf(P.of(), 'chapter', n); if (!s) return choose(); const was = o.store.get(P.kept, null), mine = last = asked; if (!makeSecond) {
      name.textContent = called(s); try { await prepare(); } catch { if (mine === asked && open) place.replaceChildren(o.ctx.stuck('The chapter could not be opened.', () => chapter(n, pos).then(focus))); return; }
      if (mine !== asked || !open) return; s = sectionOf(P.of(), 'chapter', n); if (!s) return choose();
    }
    const to = pos ?? (was?.n === n ? Math.min(s.end, s.pos + was.at) : s.body); o.store.set(P.kept, { n: s.n, at: Math.max(0, to - s.pos) });
    second = makeSecond({ place, of: P.of, geo: P.geo, set: P.set, lang: P.lang, onPlace: (x, titled) => { name.textContent = titled ? P.within(x) : called(x); name.setAttribute('aria-label', called(x)); }, onRest: keep }); here.hidden = false; second.go(to);
  }
  // While you see the title of the chapter, the line above says what it stands in; then its name.
  // The two change about: you write at the place you were reading, and the one you wrote at stands beside it.
  function change() { const to = second.at(), was = P.at(), s = chapterAt(was); if (el.classList.contains('whole')) close(); else { if (s) o.set({ chapter: s.n }); second.go(was); } P.go(to); }

  // ---- one of your notes ----
  const notes = () => import('../js/mind/note-beside.js'), turned = () => { if (leaf?.path && leaf.top != null) o.store.set(P.kept + '.note', { path: leaf.path, top: leaf.top }); };
  async function note(path, more = {}) {
    leave(); const mine = last = ++asked, m = await notes(); if (mine !== asked || !open) return; const was = o.store.get(P.kept + '.note', null);
    const named = (p) => { if (mine === last && o.get()?.note !== p) o.set({ note: p }); if (!path && p) o.onNoteCreated?.(p); }; if (path) named(path);   // a new one may have its name only when you have taken something else
    const project = o.project, folder = !path && project ? (await o.ctx.api('GET', '/api/notes/filing?project=' + encodeURIComponent(project)).catch(() => ({}))).root : '';
    if (mine !== asked || !open) return;
    leaf = m.open(place, { path, project, folder, top: was?.path === path ? was.top : 0, ...more, named, rests: turned, says: (line, called) => { name.textContent = line; name.setAttribute('aria-label', called); }, to: (p, at) => note(p, { at }).then(focus), day: (d) => day(d).then(focus), none: () => choose(!more.quiet), seek: (words) => choose(true, { kind: 'notes', words }) }); await leaf.ready;
  }
  async function day(d) {
    leave(); const mine = last = ++asked;
    const [{ longDate }, { blocksOf, draw }] = await Promise.all([import('../js/mind/dates.js'), import('../js/mind/markdown.js')]);
    if (mine !== asked || !open) return;
    const label = d.date ? longDate(d.date) : 'Day';
    name.textContent = label; name.setAttribute('aria-label', label);
    let body = d.text || '';
    try { const r = await o.ctx.api('GET', '/api/memory/' + encodeURIComponent(d.id)); if (r && typeof r.body === 'string') body = r.body; } catch { /* show backlink excerpt */ }
    if (mine !== asked || !open) return;
    const content = h('div', { class: 'sheet' });
    const dayCtx = {
      link: (target, shown) => h('a', {
        class: 'md-link',
        href: '#',
        onclick: async (e) => {
          e.preventDefault();
          const r = await o.ctx.api('GET', '/api/notes/resolve?' + new URLSearchParams({ target })).catch(() => null);
          if (r?.resolvedPath) note(r.resolvedPath).then(focus);
        },
      }, shown),
      embed: (target, alt) => h('span', { class: 'md-embed' }, alt || target),
      address: (to, nodes) => h('a', { href: to, target: '_blank', rel: 'noopener' }, ...nodes),
      tag: (t) => h('button', { type: 'button', class: 'md-tag', onclick: () => choose(true, { kind: 'notes', words: '#' + t }) }, '#' + t),
      tick: () => {},
    };
    for (const blk of blocksOf(body)) content.append(draw(blk, body, dayCtx));
    const scroller = h('div', { class: 'ns', tabindex: '0' }, h('h2', { class: 'ns-title' }, label), content);
    place.replaceChildren(h('div', { class: 'mind note-beside' }, h('article', { class: 'nt-leaf' }, scroller)));
    scroller.focus({ preventScroll: true });
  }

  // ---- one of your questions ----
  const same = (a, b) => Boolean(a && b) && a.id === b.id && a.project === b.project, aside = () => { if (el.classList.contains('whole')) close(); }; // in a small window it covers the page you write
  const questions = () => import('../desk/asked.js'); let prior = null; // the last one that stood here: a passage was looked up in its book since
  async function question(it, to = true) {
    leave(); const mine = last = ++asked;
    let m;
    try { [m] = await Promise.all([questions(), partSheet('questions')]); }
    catch (e) { if (mine === asked && open) place.replaceChildren(o.ctx.stuck(e.message, () => question(it, to))); return; }
    if (mine !== asked || !open) return; const key = P.kept + '.question', was = o.store.get(key, null), work = (w, t) => o.ctx.A.get(w || o.ctx.A.get(t)?.workId); prior = it;
    leaf = m.open(place, { api: o.ctx.api, slot: o.ctx.slot, coming: o.ctx.coming, question: it, top: same(was, it) ? was.top : 0, bookOf: (id) => { const w = work(id, id); return w?.short || w?.title || ''; }, work, text: () => P.of().doc.toString(), quote: (x) => { aside(); o.quote(x); }, read: at, go: (pos) => { aside(); P.go(pos); }, rests: (top) => o.store.set(key, { ...it, top }), says: (line, called) => { name.textContent = line; name.setAttribute('aria-label', called); }, none: () => choose(to) });
    try { await leaf.ready; } catch (e) { if (mine === asked && open) { leave(); place.replaceChildren(o.ctx.stuck(e.message, () => question(it))); } }
  }

  // ---- choosing it ----
  function choose(to = true, first = null) {
    leave(); const it = o.get(), all = { notes: [], books: (o.ctx.A.works || []).filter((w) => (w.chapterCount ?? (w.anchorTexts || []).length) > 0).map((w) => ({ name: w.title, by: w.author || '', find: `${w.title} ${w.author || ''}`, work: w.id })), chapters: chapters().map((s) => ({ name: called(s), by: P.over(s), find: `${P.name(s)} ${P.over(s)}`, chapter: s.n })), questions: [] };
    let heard = null, asking = null, awaited = true, kind = first?.kind ? first.kind : it?.question || prior ? 'questions' : it?.chapter != null ? 'chapters' : it?.work ? 'books' : 'notes', shown = kind; const WORD = { notes: 'Notes', books: 'Books', chapters: P.essay ? 'Essay' : 'Chapters', questions: 'Questions' }, ways = Object.keys(all).filter((k) => k === 'notes' || all[k].length || k === kind);
    const word = (k) => h('button', { type: 'button', onclick: () => { kind = k; start(); field.focus({ preventScroll: true }); } }, WORD[k]), press = ways.map(word); name.hidden = true; kinds.hidden = false; kinds.replaceChildren(...press);
    // Your questions are asked for each time: with none, there is no word for them.
    questions().then((m) => m.asked(o.ctx.api, P.ms, (id) => o.ctx.A.get(id)?.title)).catch(() => []).then((l) => { if (!list.isConnected) return; awaited = false; all.questions = l; const i = ways.indexOf('questions'); if (l.length && i < 0) { ways.push('questions'); press.push(word('questions')); kinds.append(press.at(-1)); } else if (!l.length && i >= 0) { ways.splice(i, 1); press.splice(i, 1)[0].remove(); if (kind === 'questions') kind = ways[0]; } if (shown === 'questions' || kind === 'questions' || field.value) { const n = l.findIndex((x) => same(x.question, prior)); if (n > 0 && !field.value) on = n; draw(); } });
    const field = h('input', { type: 'text', class: 'pp-find', autocomplete: 'off', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'beside-list' }), list = h('div', { class: 'begin-list', id: 'beside-list', role: 'listbox' }); field.value = first?.words || '';
    // Your notes are looked through where they lie: this chapter and the book's own folders (same as Contents -> Notes) first, everything else after.
    let bookPromise = null;
    const loadBook = () => bookPromise ||= (o.bookNotes?.() || Promise.resolve({ folders: [], notes: [] }));
    const inRoots = (path, roots) => {
      if (!roots?.length) return false;
      const low = String(path || '').replace(/\\/g, '/').toLowerCase();
      return roots.some((r) => { const rl = String(r || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase(); return rl && (low === rl || low.startsWith(rl + '/')); });
    };
    const typed = () => field.value.trim(), seek = () => asking ||= (async () => {
      const m = await notes();
      while (list.isConnected && heard !== typed()) {
        const q = typed(), ql = q.toLowerCase();
        const [forChap, book, rest] = await Promise.all([
          q ? Promise.resolve([]) : (o.chapterNotes?.() || Promise.resolve([])),
          loadBook(),
          m.found(q).catch(() => []),
        ]);
        const seen = new Set(), firstList = [], otherList = [];
        const bookByPath = new Map(book.notes.map((x) => [String(x.note || '').toLowerCase(), x]));
        const addTo = (arr, item, own) => {
          const k = String(item.note || '').toLowerCase();
          if (!k || seen.has(k)) return;
          seen.add(k);
          const merged = own && bookByPath.has(k) ? bookByPath.get(k) : item;
          arr.push(own ? { ...merged, own: true } : merged);
        };
        for (const x of forChap) addTo(firstList, x, true);
        if (!q) {
          for (const x of rest) if (inRoots(x.note, book.folders)) addTo(firstList, x, true);
          for (const x of book.notes) addTo(firstList, x, true);
          for (const x of rest) if (!inRoots(x.note, book.folders)) addTo(otherList, x, false);
        } else if (q.startsWith('#')) {
          for (const x of rest) { const own = inRoots(x.note, book.folders); addTo(own ? firstList : otherList, x, own); }
        } else {
          const terms = ql.split(/\s+/).filter(Boolean);
          const rank = (x) => {
            const nl = String(x.name || '').toLowerCase();
            if (nl === ql) return 0;
            if (nl.startsWith(ql)) return 1;
            if (nl.includes(ql)) return 2;
            if (terms.length > 1 && terms.every((t) => nl.includes(t))) return 3;
            const loc = `${x.by || ''} ${x.folder || ''}`.toLowerCase();
            if (loc.includes(ql) || (terms.length > 1 && terms.every((t) => `${nl} ${loc}`.includes(t)))) return 4;
            const allText = `${nl} ${loc} ${String(x.opening || '').toLowerCase()}`;
            if (allText.includes(ql) || (terms.length > 1 && terms.every((t) => allText.includes(t)))) return 5;
            return 6;
          };
          const ownHits = [];
          for (const x of book.notes) {
            const r = rank(x);
            if (r < 6) ownHits.push([r, x]);
          }
          ownHits.sort((a, b) => a[0] - b[0]);
          for (const [r, x] of ownHits) if (r <= 3) addTo(firstList, x, true);
          for (const x of rest) {
            const own = inRoots(x.note, book.folders);
            const nl = String(x.name || '').toLowerCase();
            if (own && (nl.includes(ql) || (terms.length > 1 && terms.every((t) => nl.includes(t))))) addTo(firstList, x, true);
          }
          for (const [r, x] of ownHits) if (r > 3) addTo(firstList, x, true);
          for (const x of rest) { const own = inRoots(x.note, book.folders); addTo(own ? firstList : otherList, x, own); }
        }
        if (firstList.length && otherList.length) otherList[0] = { ...otherList[0], split: true };
        all.notes = [...firstList, ...otherList];
        heard = q;
        if (list.isConnected) draw();
      }
    })().finally(() => { asking = null; });
    const news = () => typed().startsWith('#') || all.notes.some((x) => x.name.toLowerCase() === typed().toLowerCase()) ? [] : [{ name: typed() || 'New note', by: typed() && 'New note', called: typed() }];
    // The row you are on stays the row it was while you type: drawn again, a screen reader would say it at every letter.
    const put = (els) => { const was = list.querySelector('[aria-selected=true]'), now = els[on]; if (!was || !now || was.id !== now.id || was.textContent !== now.textContent) { list.replaceChildren(...els); return false; } while (was.previousSibling) was.previousSibling.remove(); while (was.nextSibling) was.nextSibling.remove(); was.onclick = now.onclick; was.before(...els.slice(0, on)); was.after(...els.slice(on + 1)); return true; };
    // What is not among the ones you look through may be among the others.
    const draw = () => { const re = pattern(field.value), of = (k) => k === 'notes' ? (kind === k || heard === typed() ? all.notes : []) : all[k].filter((x) => !re || (re.lastIndex = 0, re.test(x.find))); shown = of(kind).length ? kind : ways.find((k) => of(k).length) || kind; if ((kind === 'notes' && (!typed() || heard !== typed())) || (kind === 'questions' && awaited)) shown = kind; rows = [...of(shown), ...(shown === 'notes' ? news() : [])]; on = Math.min(on, Math.max(0, rows.length - 1)); press.forEach((b, i) => b.setAttribute('aria-pressed', String(ways[i] === shown))); field.placeholder = { books: 'Title or author', chapters: 'Title', questions: 'Question or claim', notes: 'Title or words' }[shown]; list.setAttribute('aria-label', WORD[shown]);
      const kept = put(rows.map((x, i) => h('div', { role: 'option', id: 'bs-' + i, class: 'beside-book' + (x.split ? ' is-other-first' : ''), 'aria-selected': String(i === on), onclick: () => take(x) }, h('span', { class: 'begin-name' }, x.name), h('span', { class: 'begin-n' }, x.by)))); if (!kept) field.setAttribute('aria-activedescendant', rows.length ? 'bs-' + on : ''); list.children[on]?.scrollIntoView({ block: 'nearest' }); };
    field.addEventListener('input', () => { on = 0; draw(); seek(); }); field.addEventListener('keydown', (e) => { if (e.ctrlKey || e.metaKey || e.altKey) return; const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; const side = { ArrowRight: 1, ArrowLeft: -1 }[e.key], next = side && !field.value && ways[ways.indexOf(kind) + side]; if (d) { e.preventDefault(); on = Math.max(0, Math.min(rows.length - 1, on + d)); draw(); } else if (next) { e.preventDefault(); kind = next; start(); } else if (e.key === 'Enter') { e.preventDefault(); const go = () => { if (list.isConnected && rows[on]) take(rows[on]); }; if (asking && (shown === 'notes' || !rows.length)) asking.then(go); else go(); } });
    // Of the chapters, first the one before the one you are in.
    function start() { on = 0; if (kind === 'chapters' && !field.value) { const i = all.chapters.findIndex((x) => x.chapter === chapterAt(P.at())?.n); on = i > 0 ? i - 1 : Math.min(1, all.chapters.length - 1); } draw(); const row = list.children[on]; if (row) list.scrollTop = row.offsetTop - list.offsetTop - list.clientHeight / 2; }
    place.replaceChildren(h('div', { class: 'beside-choose' }, field, list)); start(); seek(); if (to) field.focus({ preventScroll: true });
  }
  function take(x) { prior = null; el.focus({ preventScroll: true }); const still = watch(); if (x.question) { o.set({ question: x.question }); question(x.question).then(() => focus(still)); } else if (x.chapter != null) { o.set({ chapter: x.chapter }); chapter(x.chapter).then(() => focus(still)); } else if (x.note || x.called != null) { const freshNote = !x.note; note(x.note || null, { called: x.called }).then(() => focus(still)); if (freshNote) startPending(); } else { o.set({ work: x.work }); read(x.work, null, still).then((ok) => ok && focus(still)); } }

  // ---- the room it takes ----
  let lastMain = null;
  const syncOpen = () => {
    const wholeOn = open && el.classList.contains('whole');
    o.host.classList.toggle('has-beside', open);
    const main = document.getElementById('main');
    if (lastMain && lastMain !== main) lastMain.classList.remove('has-desk-beside');
    lastMain = open ? main : null;
    main?.classList.toggle('has-desk-beside', open);
    document.body.classList.toggle('has-desk-beside', open);
    document.body.classList.toggle('has-desk-beside-whole', wholeOn);
  };
  function resize() { const W = o.host.clientWidth, whole = W < 1000 * o.scale(), w = !open ? 0 : whole ? W : Math.round(W * .44), nextMargin = whole ? '' : w + 'px'; if (o.root.style.marginInlineEnd !== nextMargin) o.onBeforeResize?.(); el.style.width = w + 'px'; el.classList.toggle('whole', whole); el.classList.toggle('tight', w < 480 * o.scale()); o.root.style.marginInlineEnd = nextMargin; syncOpen(); second?.dress(); }
  const editable = (n) => !!n && (n.isContentEditable || n.matches?.('input, textarea, select'));
  const editing = () => open && el.contains(document.activeElement) && editable(document.activeElement);
  const whole = () => o.host.clientWidth < 1000 * o.scale();
  // Whether you have not gone on to write or moved elsewhere while the pane was still loading.
  function watch(was = document.activeElement) {
    const state = P.of(), doc = state.doc, sel = state.selection.main;
    return () => {
      if (!open) return false;
      const now = P.of();
      if (now.doc !== doc || now.selection.main.head !== sel.head || now.selection.main.anchor !== sel.anchor) return false;
      const on = document.activeElement;
      if (!on || on === document.body || on === was) return true;
      if (!el.contains(on)) return false;
      return !editable(on) || (!!leaf && !leaf.path && on.matches?.('.note-beside .ns-title'));
    };
  }
  // It takes the keyboard when you open it, not when it opens with the manuscript.
  function show(by, to = true, { fresh = false } = {}) { from = by || null; open = true; syncOpen(); resize(); el.hidden = false; if (fresh) { choose(to, { kind: 'notes' }); return; } if (to) el.focus({ preventScroll: true }); const still = to ? watch() : () => false; const it = o.get(); const n = it?.chapter != null && [o.store.get(P.kept, null)?.n, it.chapter].find((k) => k != null && sectionOf(P.of(), 'chapter', k)); const then = () => { if (to) focus(still); }; if (n || n === 0) { chapter(n).then(then); } else if (it?.note) note(it.note, { quiet: !to }).then(then); else if (it?.question) question(it.question, to).then(then); else if (it?.work && o.ctx.A.get(it.work)) read(it.work, null, still).then((ok) => ok && then()); else choose(to); }
  // At one line of one book, whatever stood here before.
  async function at(id, to, { focus: takeFocus = true } = {}) {
    if (editing() || (takeFocus === false && whole())) return false;
    const still = takeFocus ? watch() : () => false;
    open = true; syncOpen(); el.hidden = false; resize(); if (o.get()?.work !== id) o.set({ work: id });
    if (!await read(id, to, still)) return;
    const it = reader; if (takeFocus) focus(still); if (!to?.end) return;
    await it?.ready;
    if (it !== reader) return;
    const b = place.querySelector(`[data-block="${CSS.escape(to.block)}"]`);
    if (!b) return;
    if (!to.through) {
      const r = rangeOf(b, to.start, Math.min(to.end, b._text?.length ?? to.end));
      if (r) CSS.highlights?.set('quoted', new Highlight(r));
      return;
    }
    const all = [...b.closest('.column').querySelectorAll('[data-block]')], lit = [];
    let left = to.end - to.start;
    for (const el of all.slice(all.indexOf(b))) {
      const text = el._text || '';
      if (!text.trim()) continue;
      const start = el === b ? to.start : text.length - text.trimStart().length;
      const end = Math.min(start + left, text.trimEnd().length);
      if (end <= start) break;
      lit.push(rangeOf(el, start, end));
      left -= end - start;
      if (el.dataset.block === to.through) {
        if (left === 0 && lit.every(Boolean)) CSS.highlights?.set('quoted', new Highlight(...lit));
        break;
      }
      left -= 2;
    }
  }
  // One of your notes, or a chapter, whatever stood here before.
  function bring(what, quote) { open = true; syncOpen(); el.hidden = false; resize(); el.focus({ preventScroll: true }); const still = watch(); if (what.called != null) { note(null, what).then(() => focus(still)); startPending(); return; } o.set(what); (what.note ? note(what.note, { quote }) : chapter(what.chapter)).then(() => focus(still)); }
  function close() { if (!open) return; open = false; syncOpen(); leave(); el.hidden = true; resize(); o.onClose(from); }
  function focus(may = () => open) { if (!may()) { clearPending(); return; } if (second) { clearPending(); return second.focus(); } if (leaf) return Promise.resolve(leaf.focus()).then(() => { if (may()) flushPending(); else clearPending(); }); clearPending(); const it = reader; if (it) Promise.resolve(it.ready).then(() => { if (it === reader && may()) it.focus(); }); else place.querySelector('input')?.focus({ preventScroll: true }); }
  // A key pressed in the pane is the book's first. Esc goes back to the writing.
  const enter = (e) => e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
  const inReaderNote = (e) => !!reader && e.key === 'Escape' && !!e.target.closest?.('.at-leaf, .note .nt');
  function key(e) { if (!open || !el.contains(e.target)) return false; if (altKey(e) === 'b') return false; if (reader?.key(e)) return true; if (inReaderNote(e)) return false; if (leaf && place.contains(e.target)) { if (enter(e) && leaf.reads(e.target)) { leaf.write(); return true; } if (e.key !== 'Escape' || leaf.busy()) return false; leaf.close(); } if (second?.key(e)) return true; if (second && enter(e) && e.target === second.view.contentDOM) { change(); return true; } if (second && e.altKey && /^Page(Up|Down)$/.test(e.key)) return second.step(e.key === 'PageUp' ? -1 : 1); if (e.key === 'Escape') { if (el.classList.contains('whole')) close(); else o.onClose(null); return true; } return false; }
  /** A note has keys of its own, as in Notes. */
  const holds = (e) => (!!leaf && !leaf.asked && place.contains(e.target) || inReaderNote(e)) && altKey(e) !== 'b';
  return { el, show, at, bring, close, prepare, resize, key, holds, editing, whole, get open() { return open; }, get reader() { return reader; }, again() { if (reader?.flow) reader.again(); second?.dress(); leaf?.look?.(); }, dress() { second?.dress(); }, follow(u) { second?.follow(u); leaf?.follow?.(u); }, destroy() { open = false; syncOpen(); leave(); el.remove(); o.root.style.marginInlineEnd = ''; } };
}

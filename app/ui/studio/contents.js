// The structure of a manuscript: its parts, its chapters and the scenes of the open one, each with a line as long as it
// is. Going through it moves the page behind; moving something in it moves the words. Below it, the one chosen.
import { offer, OPEN } from '../js/mind/templates.js';
import { EditorSelection } from '../vendor/codemirror/state.js';
import { EditorView } from '../vendor/codemirror/view.js';
import { h } from '../reader/set.js';
import { inSight, putBack } from '../js/in-sight.js';
import { lay, mark as only } from './rows.js';
import { beginIn, closeChapterForTemplate, writeIn } from './blank.js';
import { add, bodyOf, headings, indexAt, joinUp, kin, move, moveHeading, moveScene, places, propsEnd, reach, remove, rename, scenes, section, sectionOf, sections, UNTITLED } from './text.js';
import { carryScene } from './carry.js';
import { moveAway } from './move-away.js';
import { dayField } from '../js/day.js';
import { chevron, makeDrawerNotes } from './drawer-notes.js';
import { shownName, spoken, unnoted } from './setting.js';
import { calm, closeButton, registerOverlay } from '../js/overlay.js';

// o: { host, view, draft, msId, api, essay, home, embedded, embedHost, width(), go(pos), back(spot), spot(), generic(i, state), words(s), total(), today(), goals(), want({ targetWords, targetDate, dayTarget }), share(), noteDay(), num(n), say(text, act), meta(), announce(words), undo(), redo(), onLayout(), onClose(from), projects(), openProject(id), newProject(), openNote(path), newNote(called), openTool(kind), bringDraft, bringNotes }
export function makeContents(o) {
  const { view, draft } = o, st = () => view.state; let open = false, embedded = false, dead = false, rows = [], on = 0, from = null, was = null, wait = 0, drag = null, trail = [], editingKey = null, editingBook = false, switching = false, tab = 'chapters', toolsGen = 0;
  const hasTool = { versions: false, people: false, days: false };
  const field = (cls, name, more = {}) => h('input', { type: 'text', class: 'pp-field ' + cls, placeholder: name, autocomplete: 'off', ...more });
  const titled = () => o.meta().title === UNTITLED ? '' : o.meta().title;
  const titleLink = h('a', { class: 'pp-book-home', href: o.home || '#studio' }, o.meta().title || UNTITLED);
  const switchBtn = h('button', { type: 'button', class: 'pp-book-switch', 'aria-label': 'Switch project', 'aria-expanded': 'false', 'aria-haspopup': 'listbox', onclick: () => setSwitching(!switching) }, chevron(true));
  const title = field('pp-book', 'Title of the manuscript', { placeholder: UNTITLED, 'aria-label': 'Title of the manuscript', onchange: () => { const t = title.value.trim(), now = () => { title.value = titled(); }; if (!t) now(); else if (t !== o.meta().title) draft.patch({ title: t }).catch(() => { if (title.value.trim() === t) now(); o.say('The title could not be saved.'); }); } });
  const unkept = () => { later(); o.say('The number could not be saved.'); };
  const goal = (label, get, set) => { const el = h('input', { type: 'text', inputmode: 'numeric', class: 'pp-goal', 'aria-label': label, title: label, 'aria-description': '', placeholder: '–', onchange: () => { const n = parseInt(el.value.replace(/[^\d]/g, ''), 10); set(n > 0 ? n : null); el.value = n > 0 ? o.num(n) : ''; }, onfocus: () => el.select() }); el.sync = () => { if (document.activeElement !== el) el.value = get() ? o.num(get()) : ''; }; return el; };
  const count = h('span'), day = h('span'), bookGoal = goal('Words you want in the whole', () => o.goals().words, (n) => o.want(n ? { targetWords: n } : { targetWords: null, targetDate: null }).then(later, unkept)), dayGoal = goal('Words you want in a day', () => o.goals().day, (n) => o.want({ dayTarget: n }).then(later, unkept));
  const by = dayField({ label: 'The day you want it by', className: 'pp-goal pp-date', onPick: (day) => o.want({ targetDate: day }).then(later, () => { by.set(o.goals().until); o.say('The day could not be saved.'); }) }), until = h('span', { class: 'pp-until' }, ' by ', by.el);
  const today = h('span', null, day, ' today of ', dayGoal);
  const bookEditBtn = h('button', { type: 'button', class: 'pp-more pp-book-more', 'aria-expanded': 'false', 'aria-label': 'Edit book', onclick: () => { setSwitching(false); setBookEdit(!editingBook, true); } }, 'Edit');
  const goalLine = h('div', { class: 'pp-sums pp-goal-line', hidden: true });
  const bookEdit = h('div', { class: 'pp-book-edit', hidden: true }, title, h('div', { class: 'pp-sums' }, h('span', null, count, ' of ', bookGoal, until), today));
  const switcher = h('div', { class: 'pp-projects', hidden: true, role: 'listbox', 'aria-label': 'Projects' });
  const chaptersTabBtn = h('button', { type: 'button', role: 'tab', class: 'pp-tab', 'aria-selected': 'true', onclick: () => setTab('chapters', true) }, o.essay ? 'Sections' : 'Chapters');
  const notesTabCount = h('span', { class: 'pp-tab-n', hidden: true });
  const notesTabBtn = h('button', { type: 'button', role: 'tab', class: 'pp-tab', 'aria-selected': 'false', onclick: () => setTab('notes', true) }, 'Notes', notesTabCount);
  const tabsBar = h('div', { class: 'pp-tabs', role: 'tablist', 'aria-label': 'Book drawer', onkeydown: (e) => { if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; e.preventDefault(); const next = tab === 'chapters' ? 'notes' : 'chapters'; setTab(next, false); (next === 'notes' ? notesTabBtn : chaptersTabBtn).focus({ preventScroll: true }); } }, chaptersTabBtn, notesTabBtn);
  const closeBtn = closeButton(() => close(false, { reason: 'close-button', restoreFocus: true }), { label: 'Close' });
  const tabsRow = h('div', { class: 'pp-tabs-row' }, tabsBar, bookEditBtn);
  const top = h('div', { class: 'pp-top pp-toc-top' }, h('div', { class: 'pp-toc-head' }, titleLink, switchBtn, closeBtn), goalLine, switcher, bookEdit, tabsRow);
  const list = h('div', { class: 'pp-list', id: 'desk-list', role: 'grid', 'aria-readonly': 'true', tabindex: '0', 'aria-label': 'Parts, chapters and scenes' }), gap = h('div', { class: 'pp-gap', hidden: true, 'aria-hidden': 'true' });
  const editingRow = () => (editingKey ? rows.find((x) => x.key === editingKey) || null : null);
  const name = field('pp-name', 'Name', { 'aria-label': 'Name', onchange: () => { const r = editingRow(); if (r && !r.inner) view.dispatch(rename(st(), r.i, name.value)); } }), about = h('textarea', { class: 'pp-about', rows: '2', 'data-kept': 'yes', placeholder: 'What happens in it', onchange: () => { const r = editingRow(); if (r?.s.kind === 'chapter') { draft.tell(r.s.n, { summary: about.value.trim() }); later(); } } });
  const long = h('span'), chapterGoal = goal('Words you want in this chapter', () => draft.more.get((editingRow() || rows[on])?.s.n)?.target, (n) => { const r = editingRow(); if (r?.s.kind === 'chapter') { draft.tell(r.s.n, { target: n }); later(); } });
  const button = (word, fn, key) => h('button', { type: 'button', title: key || null, onclick: fn }, word), off = button('Remove', () => take(), 'Delete'), runOn = button('Join', () => { const r = rows[on], t = r && joinUp(st(), r.i); if (!t) return; const before = 'c' + section(st(), r.i - 1).n; clearCardWritten(); editingKey = null; view.dispatch({ ...t, scrollIntoView: false }); draw(before); list.focus({ preventScroll: true }); o.say('Joined to the one before.', { word: 'Undo', fn: () => undone(r.key) }); }, 'Join to the chapter before');
  const card = h('div', { class: 'pp-card pp-edit', hidden: true }, name, about, h('div', { class: 'pp-acts' }, h('span', { class: 'pp-long' }, long, ' of ', chapterGoal), runOn, off));
  // Another book takes the chapter with all that belongs to it.
  let leaving = null;
  const others = () => (o.projects?.() || []).filter((m) => m.id !== o.msId);
  const stay = () => { leaving?.close(); leaving = null; };
  const away = button('Move to another book', () => { const r = editingRow(); if (r?.s.kind !== 'chapter') return; commit(); stay(); leaving = moveAway({ card, books: others(), api: o.api, from: o.msId, n: r.s.n, back: () => { stay(); away.focus({ preventScroll: true }); }, move: (book, part) => { stay(); closeEdit(true); o.moveOut(r.s.n, book, part); } }); cardInSight(); });
  const awayRow = h('div', { class: 'pp-acts pp-away-row' }, away);
  card.append(awayRow);
  function setBookEdit(yes, focusTitle = false) {
    if (editingBook === yes && !focusTitle) return;
    if (!yes && editingBook) commit();
    editingBook = yes;
    bookEdit.hidden = !yes;
    bookEditBtn.setAttribute('aria-expanded', String(yes));
    if (yes) { sums(); if (focusTitle) title.focus({ preventScroll: true }); }
  }
  // An empty chapter has your chapter templates lying in its card. Lazy so a warm parked editor never fetches templates until needed.
  const chapter = (n) => { if (n) return sectionOf(st(), 'chapter', n); const r = rows[on]; return r && !r.inner && r.s.kind === 'chapter' ? section(st(), r.i) : null; };
  let names = null;
  const getNames = () => {
    if (!names) {
      names = offer('chapter', {
        empty: (n) => { const s = chapter(n); return !!s && !bodyOf(st(), s).trim(); },
        vars: () => ({ chapter: OPEN.chapter, manuscript: o.meta().title }),
        give: async (text, at, own, n, template, startClosed = false) => {
          let s = chapter(n); if (!s) return;
          if (startClosed) {
            const msId = o.msId || o.meta?.()?.id;
            if (!msId) return;
            try {
              await closeChapterForTemplate(o.api, msId, s);
            } catch {
              o.say?.('That chapter could not be kept private.');
              return;
            }
            s = chapter(n);
            if (!s || bodyOf(st(), s).trim() || !view.dom.isConnected) return;
          }
          const { head } = st().selection.main; writeIn(view, s, text, at, { here: !own || (head >= s.body && head <= s.end) }); // at its name you stay there, and Enter goes on
          draw(rows[on]?.key); if (!own) list.focus({ preventScroll: true });
        },
        back: () => list.focus({ preventScroll: true }),
      });
      card.append(names);
    }
    return names;
  };
  const notes = makeDrawerNotes({ api: o.api, msId: o.msId, num: o.num, say: o.say, openNote: o.openNote, newNote: o.newNote, bringNotes: o.bringNotes, isOpen: () => open, onCount: (n) => { notesTabCount.textContent = n > 0 ? o.num(n) : ''; notesTabCount.hidden = n <= 0; } });
  const footBtns = {
    sources: h('button', { type: 'button', onclick: () => o.openTool?.('sources') }, 'Sources'),
    questions: h('a', { href: '#questions/' + encodeURIComponent(o.msId || '') }, 'Questions'),
    export: h('button', { type: 'button', onclick: () => o.openTool?.('export') }, 'Export'),
    versions: h('button', { type: 'button', hidden: true, onclick: () => o.openTool?.('versions') }, 'Versions'),
    people: h('button', { type: 'button', hidden: true, onclick: () => o.openTool?.('people') }, 'People'),
    days: h('button', { type: 'button', hidden: true, onclick: () => o.openTool?.('days') }, 'Days'),
  };
  const drawerFoot = h('div', { class: 'pp-foot pp-drawer-foot' }, footBtns.sources, footBtns.questions, footBtns.export, footBtns.versions, footBtns.people, footBtns.days);
  const endBar = h('div', { class: 'pp-end' }, button(o.essay ? 'New section' : 'New chapter', () => fresh('chapter'), 'Insert'), button('New part', () => fresh('part')));
  const cardSlot = h('div', { class: 'pp-card-slot', hidden: true }, card);
  const el = calm(h('aside', { class: 'page-panel even desk-panel pp-toc', 'aria-label': 'Contents', tabindex: '-1', hidden: true }, top, list, endBar, notes.el, drawerFoot, cardSlot), { from: 'left' }); o.host.append(el); list.append(gap);
  card.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeEdit(true); } });
  let endInList = false;
  const scroller = () => (endInList ? el : list);
  function placeEndBar() {
    if (dead || !open || tab === 'notes' || !el.isConnected) return;
    // What the list may have of the drawer, told in the same way whether the list turns in itself or the whole drawer does.
    const er = el.getBoundingClientRect(), footH = drawerFoot.offsetHeight || 0, endH = endBar.offsetHeight || 42;
    if (!er.height) return;
    const room = el.clientHeight - Math.round(list.getBoundingClientRect().top - er.top + el.scrollTop) - endH - footH;
    const mainRows = rows.filter((r) => !r.inner);
    const minRows = Math.min(3, Math.max(1, mainRows.length || 3));
    const minList = (mainRows.length
      ? mainRows.slice(0, minRows).reduce((sum, r) => sum + (r.el?.offsetHeight || 28), 0)
      : minRows * 28) + 12;
    const cardNeed = editingKey ? (card.offsetHeight || 130) + 34 : 0;
    const needH = Math.max(minList, cardNeed);
    const wantInList = room < needH + (endInList ? 4 : 0);
    if (wantInList === endInList) return;
    endInList = wantInList;
    el.classList.toggle('scroll-end', endInList);
    if (!endInList) el.scrollTop = 0;
    placeCard();
    if (editingKey) cardInSight();
    syncFade();
  }
  const endRo = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { placeEndBar(); if (editingKey) syncCardPos(); }) : null;
  endRo?.observe(el);
  endRo?.observe(card);
  endRo?.observe(drawerFoot);   // it takes a second row where its words do not fit in one
  // What you wrote in a field counts when you leave the field, and also when the window closes or the page goes while you are in it.
  const written = new Set(); el.addEventListener('input', (e) => { if (e.target !== notes.search) written.add(e.target); }); el.addEventListener('change', (e) => written.delete(e.target), true);
  const clearCardWritten = () => { for (const x of [...written]) if (card.contains(x)) written.delete(x); };
  const commit = (idle = false) => { for (const x of [...written]) { if (idle && x === document.activeElement) continue; written.delete(x); x.dispatchEvent(new Event('change')); } };
  const onPageHide = () => commit();
  const onVis = () => { if (document.visibilityState === 'hidden') commit(); };
  addEventListener('pagehide', onPageHide);
  document.addEventListener('visibilitychange', onVis);

  function renderSwitcher() {
    const all = o.projects?.() || [], curId = o.msId;
    const items = all.map((m) => {
      const current = m.id === curId, w = current ? o.total() : Number(m.words || 0);
      return h('button', { type: 'button', role: 'option', class: 'pp-proj-row' + (current ? ' here' : ''), 'aria-selected': String(current), onclick: () => { setSwitching(false); if (!current) o.openProject?.(m.id); } }, h('span', { class: 'pp-proj-name' }, m.title || UNTITLED), h('span', { class: 'pp-w' }, w ? o.num(w) : ''));
    });
    switcher.replaceChildren(...items, h('div', { class: 'pp-proj-acts' }, h('button', { type: 'button', onclick: () => { setSwitching(false); o.newProject?.(); } }, 'New project'), o.bringDraft ? h('a', { href: o.bringDraft, onclick: () => setSwitching(false) }, 'Bring in') : null));
  }
  function setSwitching(yes) { switching = yes; switcher.hidden = !yes; switchBtn.setAttribute('aria-expanded', String(yes)); switchBtn.classList.toggle('is-open', yes); if (yes) { setBookEdit(false); renderSwitcher(); } }
  function setTab(next, focus = false) {
    tab = next === 'notes' ? 'notes' : 'chapters'; const isNotes = tab === 'notes';
    if (isNotes && editingKey) closeEdit(false);
    chaptersTabBtn.setAttribute('aria-selected', String(!isNotes)); notesTabBtn.setAttribute('aria-selected', String(isNotes));
    list.hidden = endBar.hidden = isNotes;
    if (isNotes) { card.hidden = cardSlot.hidden = true; notes.show(focus); } else { notes.hide(); placeCard(); if (focus) list.focus({ preventScroll: true }); }
  }
  function syncDrawerFoot() {
    for (const k of ['versions', 'people', 'days']) footBtns[k].hidden = !hasTool[k];
    const shown = Object.values(footBtns).filter((b) => !b.hidden).length;
    drawerFoot.classList.toggle('two-rows', shown > 4);
  }
  async function probeTools() {
    syncDrawerFoot(); if (!o.api || !o.msId) return; const gen = ++toolsGen;
    const [vers, ppl, dys] = await Promise.all([draft.versions().catch(() => []), o.total() > 0 ? o.api('GET', `/api/manuscripts/${encodeURIComponent(o.msId)}/people?now=1`).catch(() => null) : Promise.resolve(null), draft.days().catch(() => null)]);
    if (dead || gen !== toolsGen) return;
    hasTool.versions = Array.isArray(vers) && vers.length > 0; hasTool.people = Boolean(ppl && Array.isArray(ppl.lines) && ppl.lines.length > 0); hasTool.days = Boolean(dys && Array.isArray(dys.days) && dys.days.length > 0);
    syncDrawerFoot();
  }

  function syncCardTop() {
    if (cardSlot.hidden) return;
    const r = rows[on];
    if (!r?.el) return;
    if (endInList) {
      const er = el.getBoundingClientRect(), rr = r.el.getBoundingClientRect();
      cardSlot.style.top = Math.round(rr.bottom - er.top + el.scrollTop) + 'px';
      card.style.top = '0px';
      return;
    }
    const lr = list.getBoundingClientRect(), rr = r.el.getBoundingClientRect();
    card.style.top = Math.round(rr.bottom - lr.top) + 'px';
  }
  function syncCardPos() {
    const r = rows[on];
    const showCard = !!(tab !== 'notes' && r && !r.inner && editingKey === r.key);
    for (const row of rows) if (row.el && row.el.style.marginBottom) row.el.style.marginBottom = '';
    card.hidden = !showCard;
    cardSlot.hidden = !showCard;
    if (!showCard) return;
    if (cardSlot.parentNode !== el) el.append(cardSlot);
    const er = el.getBoundingClientRect();
    const cardH = Math.ceil(card.getBoundingClientRect().height || card.offsetHeight || 0);
    if (cardH > 0) r.el.style.marginBottom = cardH + 'px';
    if (endInList) {
      cardSlot.classList.add('in-scroll');
      cardSlot.style.height = 'auto';
      const rr = r.el.getBoundingClientRect();
      cardSlot.style.top = Math.round(rr.bottom - er.top + el.scrollTop) + 'px';
      card.style.top = '0px';
      return;
    }
    cardSlot.classList.remove('in-scroll');
    const lr = list.getBoundingClientRect();
    cardSlot.style.top = Math.round(lr.top - er.top) + 'px';
    cardSlot.style.height = Math.round(lr.height) + 'px';
    const rr = r.el.getBoundingClientRect();
    card.style.top = Math.round(rr.bottom - lr.top) + 'px';
  }
  function placeCard() {
    const r = rows[on];
    const showCard = !!(tab !== 'notes' && r && !r.inner && editingKey === r.key);
    syncCardPos();
    for (const row of rows) {
      const b = row.el?.querySelector('.pp-more') || row.editBtn;
      if (!b) continue;
      row.editBtn = b;
      const isChosen = row === r;
      b.tabIndex = isChosen ? 0 : -1;
      b.setAttribute('aria-expanded', String(isChosen && showCard));
    }
  }
  function openEdit(r, focusField = true) {
    if (!r || r.inner) return;
    stay();
    if (rows[on] !== r) choose(rows.indexOf(r), null);
    editingKey = r.key;
    placeCard();
    placeEndBar();
    cardInSight();
    if (focusField) { name.focus({ preventScroll: true }); name.select?.(); }
  }
  function cardInSight() {
    const r = rows[on];
    if (!r?.el || editingKey !== r.key) return;
    syncCardPos();
    const sc = scroller(), box = sc.getBoundingClientRect(), rr = r.el.getBoundingClientRect();
    const low = box.bottom - (endInList ? drawerFoot.offsetHeight || 0 : 0), sr = { top: box.top, bottom: low, height: low - box.top };
    const cardH = Math.ceil(card.getBoundingClientRect().height || card.offsetHeight || 0);
    if (rr.height + cardH <= sr.height) {
      if (rr.top < sr.top) sc.scrollTop += Math.round(rr.top - sr.top);
      else if (rr.bottom + cardH > sr.bottom) sc.scrollTop += Math.round(rr.bottom + cardH - sr.bottom);
    } else {
      const padTop = Math.max(0, sr.height - cardH);
      sc.scrollTop += Math.round(rr.bottom - (sr.top + padTop));
    }
    syncCardPos();
  }
  function closeEdit(focusList = false) {
    if (!editingKey) return;
    stay();
    commit();
    editingKey = null;
    placeCard();
    placeEndBar();
    if (focusList) list.focus({ preventScroll: true });
  }

  // ---- the list ----
  // A heading is called by its words; a scene by its own first ones, not those of the headings, which have rows themselves.
  const called = (x) => spoken(x.text.replace(/\s+#+\s*$/, '')) || x.text;
  // What does not end in a sign, like a caption, a date or a table, stands alone.
  const opening = (t) => { let out = ''; for (const x of t.replace(/<!--[\s\S]*?(?:-->|$)/g, '').split(/\n[ \t]*\n/)) { const w = spoken(x); if (w) out += (out && ' ') + w; if (w && !/[.!?…,;:–—。！？-]["'”’»)」』]*$/.test(w)) break; } return out; };
  const first = (sc) => { const t = unnoted(st().sliceDoc(sc.from, Math.min(sc.to, sc.from + 4000))).slice(0, 400); return (opening(t.replace(/^(?:(?:#{1,3}[ \t].*|>[ \t]?\[![\w-]+\].*(?:\n>.*)*)(?:\n+|$))+/, '').split(/\n#{1,3}[ \t]/)[0]) || spoken(t)).split(' ').slice(0, 8).join(' '); };
  const rule = (n, most, goal) => h('i', { class: 'pp-rule', style: `--long:${(n / most * 100).toFixed(2)}%${goal ? `;--goal:${(Math.min(goal, most) / most * 100).toFixed(2)}%` : ''}`, 'data-goal': goal ? '' : null });
  // calm: something changed while you may be looking at another row than the one that is chosen, and you stay there.
  function draw(keep, calm = false) {
    const sc = scroller(), at_ = calm && inSight(sc, '.pp-row', (x) => x.id); const state = st(), all = sections(state), cur = indexAt(state, state.selection.main.head), key = keep || (rows[on] && rows[on].key), most = Math.max(1, ...all.map((s) => s.kind === 'chapter' ? Math.max(o.words(s), draft.more.get(s.n)?.target || 0) : 0)); rows = []; let no = 0; const out = [];
    const editBtn = (rowKey, label) => h('button', { type: 'button', class: 'pp-more', tabindex: '-1', 'aria-expanded': 'false', 'aria-label': label, onclick: (e) => { e.stopPropagation(); const curRow = rows.find((x) => x.key === rowKey); if (!curRow) return; if (editingKey === curRow.key) closeEdit(true); else openEdit(curRow); } }, 'Edit');
    const put = (r, cls, said, title, ...kids) => { r.el = h('div', { class: 'pp-row ' + cls, role: 'row', id: 'dk-' + r.key, 'aria-label': said, 'aria-description': '', title: title || null, 'aria-selected': 'false' }, ...kids); r.el._r = r; rows.push(r); out.push(r.el); };
    for (const s of all) {
      const bare = !s.title.trim(), words = bare && s.kind === 'chapter' ? first({ from: propsEnd(st(), s) || s.body, to: s.end }) : '', text = shownName(s.title) || o.generic(s.i, state);   // one without a name is known by its first words
      if (s.kind === 'part') { const r = { key: 'p' + s.n, s, i: s.i }; r.editBtn = editBtn(r.key, 'Edit part'); put(r, 'part' + (bare ? ' bare' : '') + (s.i === cur ? ' here' : ''), /^part\b/i.test(text) ? text : 'Part: ' + text, text, h('span', { class: 'pp-t', role: 'gridcell' }, text), h('span', { class: 'pp-cell', role: 'gridcell' }, r.editBtn)); continue; }
      no++; const n = o.words(s), more = draft.more.get(s.n) || {}, r = { key: 'c' + s.n, s, i: s.i }; r.editBtn = editBtn(r.key, 'Edit chapter');
      put(r, 'chapter' + (bare ? ' bare' : '') + (s.i === cur ? ' here' : ''), [(o.essay || (bare && !words) ? '' : no + ' ') + (words || text), more.summary, n ? `${o.num(n)} ${n === 1 ? 'word' : 'words'}` : 'empty'].filter(Boolean).join(', '), words || text, o.essay || (bare && !words) ? null : h('span', { class: 'pp-n', 'aria-hidden': 'true' }, String(no)), h('span', { class: 'pp-t', role: 'gridcell' }, words ? h('span', { class: 'pp-first' }, words) : text, more.summary ? h('span', { class: 'pp-what' }, more.summary) : null, rule(n, most, more.target)), h('span', { class: 'pp-w', 'aria-hidden': 'true' }, n ? o.num(n) : ''), h('span', { class: 'pp-cell', role: 'gridcell' }, r.editBtn));
      if (s.i === cur) {
        const l = scenes(state, s), apart = l.length > 1 || key === `s${s.n}.0`, heads = headings(state, s), high = Math.min(...heads.map((x) => x.level)), low = high + (heads.length > 12 ? 0 : 1);
        l.forEach((sc, k) => {
          const tops = heads.filter((x) => x.at === k && !x.up), named = tops.length === 1 && tops[0].from === sc.from && tops[0]; // one heading over the whole scene is its name here
          if (apart) { const words = named ? called(named) : first(sc); put({ key: 's' + s.n + '.' + k, s, i: s.i, inner: true, scene: k, pos: sc.from }, 'scene' + (named ? ' head' : ''), `Scene ${k + 1}${words && ': ' + words}`, words || 'Scene ' + (k + 1), h('span', { class: 'pp-t', role: 'gridcell' }, words || 'Scene ' + (k + 1))); }
          heads.forEach((x, j) => { if (x.at === k && x.level <= low && !(apart && x === named)) put({ key: 'h' + s.n + '.' + j, s, i: s.i, inner: true, heading: j, pos: x.from }, 'scene head' + (apart ? ' under' : '') + (x.level > high ? ' deep' : ''), 'Heading: ' + called(x), called(x), h('span', { class: 'pp-t', role: 'gridcell' }, called(x))); });
        });
      }
    }
    lay(list, [...out, gap]); let at = rows.findIndex((r) => r.key === key); if (at < 0) at = rows.findIndex((r) => r.i === cur && !r.inner); choose(Math.max(0, at), keep && !calm ? 'nearest' : null); if (calm) putBack(scroller(), at_, '.pp-row', (x) => x.id); placeEndBar(); sums();
  }
  function sums() {
    const bookTitle = o.meta().title || UNTITLED;
    titleLink.textContent = bookTitle;
    titleLink.title = bookTitle;
    count.textContent = o.num(o.total()) + ' words';
    day.textContent = o.today() === null ? '–' : o.num(o.today());
    for (const g of [bookGoal, dayGoal, chapterGoal]) g.sync();
    const { words, until: d, day: own } = o.goals(), due = o.share(), dGoal = own || due;
    until.hidden = !words;
    by.set(d);
    by.button.classList.toggle('none', !d);
    dayGoal.placeholder = !own && due ? o.num(due) : '–';
    if (document.activeElement !== title) title.value = titled();
    syncDrawerFoot();
    if (!words && !own) { goalLine.hidden = true; goalLine.textContent = ''; return; }
    const bits = [];
    if (words) bits.push(`${o.num(o.total())} of ${o.num(words)} words`);
    const t = o.today();
    if (dGoal && t !== null) bits.push(`${o.num(t)} of ${o.num(dGoal)} today`);
    else if (t !== null) bits.push(`${o.num(t)} today`);
    else if (dGoal) bits.push(`${o.num(dGoal)} a day`);
    goalLine.textContent = bits.join('  ·  ');
    goalLine.hidden = false;
  }
  function choose(i, into = 'nearest') {
    if (!rows.length) return; i = Math.max(0, Math.min(rows.length - 1, i)); const prevKey = rows[on]?.key, nextKey = rows[i]?.key;
    if (editingKey && editingKey !== nextKey) { commit(); editingKey = null; }
    on = i; only(rows, on); const r = rows[on], last = trail.at(-1); if (last?.doc === st().doc) last.key = r.key; list.setAttribute('aria-activedescendant', r.el.id); if (into) r.el.scrollIntoView({ block: into });
    if (!r.inner) {
      const ch = r.s.kind === 'chapter', m = draft.more.get(r.s.n);
      if (document.activeElement !== name) name.value = r.s.title;
      name.placeholder = o.generic(r.i, st());
      about.hidden = long.parentNode.hidden = !ch;
      if (document.activeElement !== about) about.value = (ch && m?.summary) || '';
      if (ch) long.textContent = o.num(o.words(r.s)) + ' words';
      chapterGoal.sync();
      if (ch && !bodyOf(st(), ch).trim()) getNames().sync();
      else if (names) names.sync();
      runOn.hidden = !ch || section(st(), r.i - 1)?.kind !== 'chapter';
      awayRow.hidden = !ch || !o.moveOut || !others().length;
      off.hidden = ch && st().field(places).filter((e) => e.kind === 'chapter').length < 2;
    }
    if (prevKey !== r.key || editingKey === r.key || !card.hidden) placeCard();
  }
  // Where it begins now: a name just written has moved what follows it.
  const head = (r) => { if (r.inner) return r.pos; const s = section(st(), r.i) || r.s; return s.kind === 'chapter' ? s.body : s.name; };
  // Into a chapter a template has just written you go to the place it left for you.
  const into = (r) => (!r.inner ? beginIn(st(), section(st(), r.i)) : null) ?? head(r);
  let stepOn = -1;
  const see = (r) => o.go(head(r), { focus: false, y: r.inner ? 60 : undefined }), later = (now = false) => { clearTimeout(wait); wait = 0; stepOn = -1; if (now && open && !drag) { draw(rows[on]?.key, true); return; } wait = setTimeout(() => { wait = 0; if (open) drag ? later() : draw(rows[on]?.key, true); }, 140); };   // never under a row you carry
  const step = (i) => { const to = Math.max(0, Math.min(rows.length - 1, i)); if (to === on && stepOn === to) return; choose(to); clearTimeout(wait); stepOn = to; wait = setTimeout(() => { wait = 0; stepOn = -1; if (open) { see(rows[on]); draw(rows[on].key); } }, 90); };

  // ---- changing it ----
  // A scene at the edge of its chapter goes on into the next one, however long you hold the key; leap: a chapter at a time.
  function next(r, d) { let i = r.i + d; const l = st().field(places); while (l[i] && l[i].kind !== 'chapter') i += d; return l[i] ? section(st(), i) : null; }
  // What you move takes the place along that Esc goes back to, when that is in it, and one undo gives it back too. After an
  // undo what you had moved is chosen again, where it stands now: wound() -> its row.
  const copyWas = (w) => w && { sel: w.sel, selRef: w.selRef && { ...w.selRef }, place: w.place && { ...w.place } };
  const mark = (key) => trail.push({ doc: st().doc, key, was: copyWas(was) });
  function wound() { const t = trail.findLast((x) => x.doc.eq(st().doc)); if (was && t?.was) Object.assign(was, copyWas(t.was)); return t?.key; }
  // The rows of a chapter's scenes are there while you are in it.
  function beIn(key) { const [, kind, n, k] = /^([sh])(\d+)\.(\d+)$/.exec(key) || [], s = kind && sectionOf(st(), 'chapter', Number(n)); if (s && indexAt(st(), st().selection.main.head) !== s.i) o.go((kind === 's' ? scenes : headings)(st(), s)[k]?.from ?? s.body, { focus: false, y: 60 }); }
  function send(t, r) {
    const oldState = st(), at = was ? was.sel.main.head : -1;
    const oldPlacePos = was?.place ? (() => { const ps = sectionOf(oldState, was.place.kind, was.place.n); return ps ? Math.min(ps.end, ps.pos + was.place.at) : -1; })() : -1;
    // A scene or a heading takes along what stands in it, into another chapter too; what stands elsewhere keeps its words. A chapter keeps its number, and so its places.
    const one = r.heading != null ? headings(oldState, section(oldState, r.i))[r.heading] : r.scene != null ? scenes(oldState, section(oldState, r.i))[r.scene] : null;
    mark(r.key);
    const tr = oldState.update({ ...t, scrollIntoView: false });
    view.dispatch(tr);
    if (was && (one || t.goes)) {
      const stays = (pos) => {   // what comes in after the last words of the chapter comes after you, also when its footnotes stand below them
        const s = section(oldState, indexAt(oldState, pos)), last = scenes(oldState, s).at(-1)?.to ?? s?.end;
        if (last == null || pos < last || oldState.sliceDoc(last, pos).trim()) return tr.changes.mapPos(pos, 1);
        const words = tr.changes.mapPos(last, -1), now = tr.changes.mapPos(pos, -1); return now - words === pos - last ? now : words;
      };
      const goes = (pos) => t.goes?.(pos) ?? (one && !t.goes && pos >= one.from && pos <= one.to ? st().selection.main.head + pos - one.from : stays(pos));
      const spot = (pos) => { const at = Math.min(pos, st().doc.length), s = section(st(), indexAt(st(), at)); return s && { kind: s.kind, n: s.n, at: Math.max(0, at - s.pos) }; };
      const now = at < 0 ? null : goes(at), nextPlace = oldPlacePos < 0 ? null : goes(oldPlacePos);
      if (now != null) { was.sel = EditorSelection.single(Math.min(now, st().doc.length)); was.selRef = spot(now) || was.selRef; }
      // Where the caret and the lines that stood round it are no longer together, Esc leads to the caret.
      if (nextPlace != null) was.place = now != null && nextPlace - now !== oldPlacePos - at ? null : { ...was.place, ...spot(nextPlace) };
    }
    mark();
  }
  // A heading is known again by the place it came to.
  function settle(t, r) { if (!t) return false; send(t, r); const at = st().selection.main.head; draw('c' + r.s.n); choose(Math.max(0, rows.findIndex((x) => x.heading != null && x.pos === at))); see(rows[on]); return true; }
  function shift(d, leap) {
    const r = rows[on]; if (!r) return; const state = st(), was = r.el.ariaLabel; let t = null, key = r.key;
    if (r.heading != null) { const s = section(state, r.i); if (settle(moveHeading(state, s, r.heading, d), r)) { const s = section(st(), r.i), l = headings(st(), s), at = l.findIndex((x) => x.from === rows[on].pos), near = kin(l, at); o.announce?.(`${near.indexOf(at) + 1} of ${near.length}`); } return; }
    if (r.scene != null) {
      const s = section(state, r.i), to = r.scene + d; if (!leap && to >= 0 && to < scenes(state, s).length) { t = moveScene(state, s, r.scene, to); key = `s${s.n}.${to}`; }
      else { const c = next(r, d), at = c && d < 0 ? scenes(state, c).length : 0; t = c && carryScene(state, s, r.scene, c, at); key = c && `s${c.n}.${at}`; }
    } else { const l = state.field(places), k = reach(state, r.i); let to = d < 0 ? r.i - 1 : r.i + k + 1; if (r.s.kind === 'part') { if (d < 0) while (to > 0 && l[to].kind !== 'part') to--; else { while (to < l.length && l[to].kind !== 'part') to++; } } if (to >= 0 && to <= l.length) t = move(state, r.i, to); }
    if (!t) return; send(t, r); draw(key); const at = rows[on]; see(at);
    if (at.s.n !== r.s.n) o.announce?.(o.nameOf(at.s)); // a scene in another chapter: which one
    else if (at.el.ariaLabel === was) { const like = rows.filter((x) => (r.scene != null ? x.scene != null : x.s.kind === r.s.kind && !x.inner)); o.announce?.(`${like.indexOf(at) + 1} of ${like.length}`); }
  }
  function leap(d) { if (!open || document.activeElement !== list || rows[on]?.scene == null) return false; was ||= o.spot(); shift(d, true); return true; }
  function fresh(kind) {
    const r = rows[on], state = st(), l = state.field(places); let after = r ? r.i : l.length - 1; if (kind === 'chapter' && r?.s.kind === 'part') after += reach(state, r.i) - 1; if (kind === 'part') while (after + 1 < l.length && l[after + 1].kind === 'chapter') after++;
    const n = kind === 'part' ? draft.newPart() : draft.newN(); view.dispatch(add(state, after, kind, n)); draw((kind === 'part' ? 'p' : 'c') + n); see(rows[on]); openEdit(rows[on]); if (kind === 'chapter') getNames().fill(n);
  }
  // The word that was pressed goes away with its message: the list has the keys again.
  const undone = (key) => { o.undo(); wound(); if (open) { draw(key); list.focus({ preventScroll: true }); } };
  function take() {
    const r = rows[on]; if (!r || r.inner) return; const t = remove(st(), r.i), what = shownName(r.s.title) || o.generic(r.i, st()); if (!t) return; clearCardWritten(); editingKey = null; view.dispatch(t); rows.splice(on, 1); draw(rows[Math.min(on, rows.length - 1)]?.key); list.focus({ preventScroll: true });
    o.say(r.s.kind === 'part' ? 'Removed. Its chapters stay.' : `Removed ${what}.`, { word: 'Undo', fn: () => undone(r.key) });
  }

  // ---- by keyboard, by mouse ----
  // Its number, or the letters its name begins with, or a word in it. The same letter again: the next one.
  let typed = '', since = 0; const plain = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  // A chapter without a name is known by its first words, as its row shows them.
  const known = (r) => plain(r.s.title.trim() || r.el.querySelector('.pp-first')?.textContent || o.generic(r.i, st()));
  function seek(letter) {
    typed = Date.now() - since > 1000 ? letter : typed + letter; since = Date.now(); const q = plain(typed), main = rows.filter((r) => !r.inner);
    if (/^\d+$/.test(q)) { const r = main.filter((x) => x.s.kind === 'chapter')[q - 1] || main.find((x) => known(x).startsWith(q)); if (r) step(rows.indexOf(r)); return; }   // a number no chapter has may be a name: 1986
    const once = [...q].every((c) => c === q[0]) ? q[0] : q, here = main.findIndex((r) => r.i === rows[on]?.i) + (once.length === 1 ? 1 : 0), round = [...main.slice(here), ...main.slice(0, here)];
    const r = round.find((x) => known(x).startsWith(q)) || round.find((x) => known(x).startsWith(once)) || round.find((x) => known(x).split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(once)) || known(x).includes(' ' + once)); if (r) step(rows.indexOf(r));
  }
  el.addEventListener('keydown', (e) => {
    const k = e.key, inList = e.target === list, done = () => { e.preventDefault(); e.stopPropagation(); };
    if (k === 'Escape') { done(); if (drag) return drop(false); if (switching) { setSwitching(false); switchBtn.focus({ preventScroll: true }); return; } if (editingBook && bookEdit.contains(e.target)) { setBookEdit(false); list.focus({ preventScroll: true }); return; } if (editingKey && card.contains(e.target)) { closeEdit(true); return; } if (tab === 'notes' && notes.clearQuery()) return; if (embedded) { view.focus(); return; } if (was) o.back(was); was = null; return close(false, { reason: 'escape', restoreFocus: true }); }
    if ((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(k) && inList) { done(); const on2 = k.toLowerCase() === 'y' || e.shiftKey; if ((on2 ? o.redo : o.undo)()) o.announce?.(on2 ? 'Done again.' : 'Undone.'); const key = wound(); if (key) beIn(key); draw(key || rows[on]?.key); return; }
    if (k === 'Enter' && e.target.matches('input') && e.target !== notes.search) { done(); e.target.blur(); if (e.target === name) { was = null; editingKey = null; const r = rows[on], f = origin(); if (!embedded) close(true); else { placeCard(); openedAt = null; } o.go(into(r), { jumpFrom: f }); } else if (bookEdit.contains(e.target)) { list.focus({ preventScroll: true }); } else closeEdit(true); return; }
    if (!inList) return; const d = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[k]; if (d || k === 'Home' || k === 'End') { if (embedded && openedAt == null) openedAt = st().selection.main.head; was ||= o.spot(); }
    if (d && e.altKey) { done(); if (Math.abs(d) === 1) shift(d); } else if (d) { done(); step(on + d); } else if (k === 'Home' || k === 'End') { done(); step(k === 'Home' ? 0 : rows.length - 1); }
    else if (k === 'Enter') { done(); const r = rows[on], f = origin(); was = null; if (!embedded) close(true); else openedAt = null; o.go(into(r), { jumpFrom: f }); } else if (k === 'Delete') { done(); take(); } else if (k === 'Insert') { done(); fresh('chapter'); } else if (k === 'F2') { done(); openEdit(rows[on]); }
    else if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing && (/^[\p{L}\p{N}]$/u.test(k) || (k === ' ' && typed && Date.now() - since < 1000))) { done(); if (embedded && openedAt == null) openedAt = st().selection.main.head; was ||= o.spot(); seek(k); }
  });
  // Pressed twice, it goes there and closes. The first press draws the list anew, so what was pressed is known by its name.
  let pressed = null, twice = null; list.addEventListener('mousedown', (e) => { if (e.target.closest('.pp-more, .pp-edit, .pp-end')) return; twice = e.detail === 2 ? pressed : null; if (e.detail === 1) pressed = null; });
  // Where the chapter above has folded in between, the second press meets no row, or the wrong one.
  list.addEventListener('dblclick', (e) => { if (e.target.closest('.pp-more, .pp-edit, .pp-end')) return; const r = open && twice && rows.find((x) => x.key === twice); if (r) { const f = origin(); if (!embedded) close(true); else openedAt = null; o.go(into(r), { jumpFrom: f }); } });
  list.addEventListener('pointerdown', (e) => { if (e.target.closest('.pp-more, .pp-edit, .pp-end')) return; const r = e.target.closest('.pp-row')?._r; if (!r || e.button) return; const wasFocused = document.activeElement; list.focus({ preventScroll: true }); drag = { r, y: e.clientY, id: e.pointerId, on: false, to: null, wasFocused }; addEventListener('pointerup', () => { if (drag && !drag.on) drop(false); }, { once: true }); });   // let go beside the list: nothing was pressed
  list.addEventListener('pointermove', (e) => {
    if (!drag) return; if (!e.buttons) return drop(false); if (!drag.on) { if (Math.abs(e.clientY - drag.y) < 5) return; drag.on = true; list.setPointerCapture(drag.id); drag.r.el.classList.add('dragged'); }
    drag.x = e.clientX; drag.y1 = e.clientY; over(); drag.roll ||= requestAnimationFrame((t) => roll(t, t));
  });
  // Held at the top or the bottom for a moment, the list goes on by itself, slowly at first, and the faster the nearer to the edge: from the last of sixty chapters to the first is one pull.
  function roll(t, before) {
    if (!drag?.on) return; drag.roll = requestAnimationFrame((next) => roll(next, t)); const sc = scroller(), box = sc.getBoundingClientRect(), edge = Math.min(36 * (o.scale?.() || 1), box.height / 5); if (drag.at === false) return;
    const deep = drag.y1 < box.top + edge ? drag.y1 - box.top - edge : drag.y1 > box.bottom - edge ? drag.y1 - box.bottom + edge : 0; if (!deep) { drag.left = 0; drag.held = null; return; }
    drag.held ??= t; const sure = Math.min(1, (t - drag.held - 350) / 700); if (sure <= 0) return;   // to put it one place on is no reason to go
    const by = (drag.left || 0) + sure * Math.max(-1.2, Math.min(1.2, deep / edge)) * Math.min(50, t - before) * 1.4, whole = Math.trunc(by), was = sc.scrollTop; drag.left = by - whole; sc.scrollTop += whole; if (sc.scrollTop !== was) over();
  }
  function over() {
    const box = scroller().getBoundingClientRect(), e = { clientX: drag.x, clientY: drag.y1 }, y0 = e.clientY; let into = null; if (e.clientX < box.left - 40 || e.clientX > box.right + 40) { drag.into?.el.classList.remove('into'); drag.into = null; drag.at = false; gap.hidden = true; return; }   // carried out at the side, it is let go
    if (drag.r.scene != null && y0 >= box.top && y0 < box.bottom) into = rows.find((x) => { const r = x.el.getBoundingClientRect(); return x.s.kind === 'chapter' && !x.inner && x.i !== drag.r.i && y0 >= r.top && y0 < r.bottom; }) || null;
    if (drag.into !== into) { drag.into?.el.classList.remove('into'); into?.el.classList.add('into'); drag.into = into; }
    const heads = drag.r.heading != null && headings(st(), section(st(), drag.r.i)), near = heads && kin(heads, drag.r.heading), may = rows.filter((x) => heads ? near.includes(x.heading) : drag.r.scene != null ? x.scene != null : drag.r.s.kind === 'part' ? x.s.kind === 'part' : !x.inner);
    const next = may.find((x) => { const r = x.el.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; }); drag.to = next || null; drag.at = true;
    const end = (heads ? rows.findLast((x) => x.inner && x.pos <= heads[near.at(-1)].to) : drag.r.inner ? rows.findLast((x) => x.inner) : rows.at(-1)).el, y = next ? next.el.offsetTop : end.offsetTop + end.offsetHeight; gap.hidden = !!into; gap.style.top = y + 'px';
  }
  function restoreFocus(g) {
    if (!embedded) return;
    const prev = g?.wasFocused;
    if (!prev || prev === document.body || el.contains(prev)) return;
    if (view.dom.contains(prev)) view.focus();
    else if (prev.isConnected) prev.focus({ preventScroll: true });
  }
  function drop(yes) {
    const g = drag; drag = null; gap.hidden = true; cancelAnimationFrame(g?.roll); if (!g) return; g.r.el.classList.remove('dragged'); g.into?.el.classList.remove('into'); if (!g.on) { if (yes) { const same = twice && rows.find((x) => x.key === twice), r = same || g.r; pressed = r.key; was = null; choose(rows.indexOf(r)); if (same) { const f = origin(); if (!embedded) close(true); else openedAt = null; o.go(into(r), { jumpFrom: f }); } else if (embedded) { const f = origin(); openedAt = null; o.go(head(r), { focus: false, y: r.inner ? 60 : undefined, jumpFrom: f }); draw(r.key); } else { see(r); draw(r.key); } } return; }   // a click goes there; looking around with the arrows can be taken back with Escape
    if (!yes || !g.at) { restoreFocus(g); return; }
    const state = st(), l = state.field(places);
    if (g.into) { const c = section(state, g.into.i), at = scenes(state, c).length, t = carryScene(state, section(state, g.r.i), g.r.scene, c, at); if (t) { send(t, g.r); draw(`s${c.n}.${at}`); see(rows[on]); } restoreFocus(g); return; }
    if (g.r.heading != null) { const s = section(state, g.r.i), l = kin(headings(state, s), g.r.heading), i = l.indexOf(g.r.heading), to = g.to ? l.indexOf(g.to.heading) : l.length; settle(moveHeading(state, s, g.r.heading, (to > i ? to - 1 : to) - i), g.r); restoreFocus(g); return; }
    if (g.r.scene != null) { const n = scenes(state, g.r.s).length, to = g.to ? (g.to.scene > g.r.scene ? g.to.scene - 1 : g.to.scene) : n - 1, t = moveScene(state, g.r.s, g.r.scene, to); if (t) { send(t, g.r); draw(`s${g.r.s.n}.${to}`); } restoreFocus(g); return; }
    const t = move(state, g.r.i, g.to ? g.to.i : l.length);
    if (t) {
      const { anchor: curAnchor, head: curHead } = state.selection.main;
      const preview = state.update(t);
      const mapEndpoint = (pos) => {
        const ch = section(state, indexAt(state, pos));
        const nextCh = ch && sectionOf(preview.state, ch.kind, ch.n);
        if (nextCh) return Math.min(nextCh.end, Math.max(nextCh.pos, nextCh.pos + (pos - ch.pos)));
        return preview.changes.mapPos(pos, 1);
      };
      const nextAnchor = mapEndpoint(curAnchor), nextHead = mapEndpoint(curHead);
      const keepRange = curAnchor !== curHead
        && Math.abs(nextHead - nextAnchor) === Math.abs(curHead - curAnchor)
        && preview.state.sliceDoc(Math.min(nextAnchor, nextHead), Math.max(nextAnchor, nextHead))
          === state.sliceDoc(Math.min(curAnchor, curHead), Math.max(curAnchor, curHead));
      const nextSel = keepRange ? { anchor: nextAnchor, head: nextHead } : { anchor: nextHead };
      if (embedded) {
        const scRect = view.scrollDOM.getBoundingClientRect(), curCoords = view.coordsAtPos(curHead);
        const anchorRel = curCoords && curCoords.top >= scRect.top && curCoords.bottom <= scRect.bottom
          ? Math.max(0, Math.round(curCoords.top - scRect.top))
          : Math.round(scRect.height * 0.42);
        send({ ...t, selection: nextSel, effects: [].concat(t.effects || [], EditorView.scrollIntoView(nextHead, { y: 'start', yMargin: anchorRel })), scrollIntoView: false }, g.r);
        draw(g.r.key, true);
        restoreFocus(g);
        return;
      }
      send(keepRange ? { ...t, selection: nextSel } : t, g.r); draw(g.r.key); see(rows[on]);
    } else {
      restoreFocus(g);
    }
  }
  list.addEventListener('pointerup', () => drop(true)); list.addEventListener('pointercancel', () => drop(false));
  list.addEventListener('focus', () => { gap.hidden = true; });
  list.addEventListener('blur', () => { if (embedded) openedAt = null; });
  const syncFade = () => {
    const scrollable = !endInList && list.scrollHeight > list.clientHeight + 2;
    list.classList.toggle('fade-top', scrollable && list.scrollTop > 2);
    list.classList.toggle('fade-end', scrollable && list.scrollTop + list.clientHeight < list.scrollHeight - 2);
  };
  list.addEventListener('scroll', () => { syncFade(); syncCardTop(); }, { passive: true });
  const centerChosen = () => {
    if (tab === 'notes') return;
    const sc = scroller(), rowEl = rows[on]?.el;
    if (!rowEl || sc.scrollHeight <= sc.clientHeight + 2) return;
    const lr = sc.getBoundingClientRect(), rr = rowEl.getBoundingClientRect();
    if (rr.top < lr.top + 4 || rr.bottom > lr.bottom - 4) {
      const to = sc.scrollTop + (rr.top - lr.top) - Math.max(0, (lr.height - rr.height) / 2);
      sc.scrollTop = Math.max(0, Math.min(sc.scrollHeight - sc.clientHeight, Math.round(to)));
    }
  };

  let openedAt = null, pendingQuiet = false;
  const origin = () => (openedAt ?? st().selection.main.head);
  function shut({ reason = 'program', restoreFocus = true, event = null } = {}) {
    const quiet = pendingQuiet;
    pendingQuiet = false;
    if (!open) return;
    if (el.contains(document.activeElement) && document.activeElement.matches('input, textarea')) document.activeElement.blur();
    commit(); editingKey = null; setSwitching(false); setBookEdit(false); placeCard();
    if (embedded) return;
    // Measure the character under a direct click on manuscript prose BEFORE closing shifts the page back.
    let clickedPos = null;
    if (reason === 'outside-page' && event?.button === 0 && event.target?.closest?.('.writing-page .cm-content')) {
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (pos != null) clickedPos = pos;
    }
    open = false; clearTimeout(wait); wait = 0; stepOn = -1; el.hidden = true; o.onLayout?.();
    const target = quiet || reason === 'outside-page' ? null : from;
    o.onClose(target, { reason, restoreFocus: clickedPos != null ? false : restoreFocus });
    if (clickedPos != null) {
      view.dispatch({ selection: { anchor: clickedPos } });
      view.focus();
    }
  }
  const reg = registerOverlay({
    el,
    group: 'panel',
    dismissOutside: true,
    ignoreOutside: (t) => Boolean(t?.closest?.('.day-leaf, .menu-list') || o.triggers?.().some((b) => b?.contains?.(t))),
    handleFocus: false,
    isOpen: () => open && !embedded,
    onClose: (info) => shut(info),
  });
  function resize() { if (open && !embedded) el.style.width = o.width() + 'px'; placeEndBar(); syncFade(); }
  function placeIn(target) {
    if (dead) return;
    if (target) {
      embedded = true; reg.close({ reason: 'program', restoreFocus: false }); closeBtn.hidden = true; el.classList.remove('ov');
      openedAt = null; el.classList.add('embedded'); el.style.width = ''; target.append(el); open = true; el.hidden = false; o.onLayout?.();
      rows = []; draw();
      placeEndBar(); centerChosen(); syncFade();
      cancelAnimationFrame(postShowFrame);
      postShowFrame = requestAnimationFrame(() => {
        postShowFrame = 0;
        if (dead || !open) return;
        placeEndBar(); centerChosen(); syncFade();
        o.noteDay(); probeTools(); notes.ensure();
      });
    } else if (embedded) {
      cancelAnimationFrame(postShowFrame); postShowFrame = 0;
      embedded = false; closeBtn.hidden = false; calm(el, { from: 'left' });
      openedAt = null; el.classList.remove('embedded'); o.host.append(el); open = false; el.hidden = true; o.onLayout?.();
    }
  }
  let postShowFrame = 0;
  function show(by, at) {
    from = by || null; was = o.spot(); openedAt = st().selection.main.head; trail = []; editingKey = null; setSwitching(at === 'projects'); setBookEdit(at === 'title');
    open = true; resize(); rows = []; draw();
    if (at === 'notes') { notes.ensure(); setTab('notes', false); } else setTab('chapters', false);
    el.hidden = false; if (!embedded) reg.open({ from, trigger: o.triggers?.()?.[0] || by || null }); o.onLayout?.();
    placeEndBar(); centerChosen(); syncFade();
    (at === 'title' ? title : at === 'notes' ? notes.search : at === 'projects' ? switcher.querySelector('button') || list : list).focus({ preventScroll: true });
    cancelAnimationFrame(postShowFrame);
    postShowFrame = requestAnimationFrame(() => {
      postShowFrame = 0;
      if (dead || !open) return;
      placeEndBar(); centerChosen(); syncFade();
      o.noteDay(); probeTools(); if (at !== 'notes') notes.ensure();
    });
  }
  function close(quiet, { reason = 'program', restoreFocus } = {}) {
    if (!open) return;
    cancelAnimationFrame(postShowFrame); postShowFrame = 0;
    if (embedded) {
      if (el.contains(document.activeElement) && document.activeElement.matches('input, textarea')) document.activeElement.blur();
      commit(); editingKey = null; setSwitching(false); setBookEdit(false); placeCard();
      return;
    }
    pendingQuiet = Boolean(quiet);
    if (!reg.close({ reason, restoreFocus })) shut({ reason, restoreFocus: restoreFocus ?? true });
  }
  function syncHere() {
    if (!open || !embedded || drag || editingKey || switching || editingBook || tab !== 'chapters') return;
    if (el.contains(document.activeElement)) return;
    const state = st(), cur = indexAt(state, state.selection.main.head), s = section(state, cur);
    if (!s) return;
    const wantKey = (s.kind === 'part' ? 'p' : 'c') + s.n;
    const hereRow = rows.find((r) => r.el?.classList.contains('here'));
    if (hereRow?.key === wantKey && rows[on]?.key === wantKey) return;
    draw(wantKey, false);
  }
  // A chapter begun where you were writing starts with your template too.
  const started = (n) => { draw('c' + n); getNames().fill(n); };
  if (o.embedded && (o.embedHost || o.host)) placeIn(o.embedHost || o.host);
  return { el, show, close, draw, syncHere, leap, sums, later, resize, commit, started, setTab, placeIn, refreshNotes: () => notes.refresh(), focus: () => (tab === 'notes' ? notes.search : list).focus({ preventScroll: true }), get open() { return open; }, get embedded() { return embedded; }, get tab() { return tab; }, destroy() { dead = true; endRo?.disconnect(); cancelAnimationFrame(postShowFrame); reg.destroy(); clearTimeout(wait); removeEventListener('pagehide', onPageHide); document.removeEventListener('visibilitychange', onVis); notes.destroy(); el.remove(); } };
}

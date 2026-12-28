// The whole book in one drawer at the left: title & project switcher, chapters with their first words,
// the book's notes by folder with one search field, and at its foot only the tools (Versions, Export,
// People, Days) that have something in them.
import { offer, OPEN } from '../js/mind/templates.js';
import { EditorSelection } from '../vendor/codemirror/state.js';
import { h } from '../reader/set.js';
import { shape } from '../js/dom.js';
import { inSight, putBack } from '../js/in-sight.js';
import { lay, mark as only } from './rows.js';
import { beginIn, writeIn } from './blank.js';
import { add, bodyOf, headings, indexAt, joinUp, kin, move, moveHeading, moveScene, places, propsEnd, reach, remove, rename, scenes, section, sectionOf, sections, UNTITLED } from './text.js';
import { carryScene } from './carry.js';
import { dayField } from '../js/day.js';
import { folderTier, isOldPaper } from './living.js';
import { shownName, spoken, unnoted } from './setting.js';

const PAGE_NOTES = 36;

function chevron(down = false) {
  const s = shape('svg', { class: 'pp-chev', viewBox: '0 0 12 12', width: '11', height: '11', 'aria-hidden': 'true' });
  s.append(shape('path', {
    d: down ? 'M2.5 4.2L6 7.8L9.5 4.2' : 'M4.2 2.5L7.8 6L4.2 9.5',
    stroke: 'currentColor',
    'stroke-width': '1.35',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    fill: 'none',
  }));
  return s;
}

// o: { host, view, draft, msId, api, essay, width(), go(pos), back(spot), spot(), generic(i, state),
//      words(s), total(), today(), goals(), want({ targetWords, targetDate, dayTarget }), share(),
//      noteDay(), num(n), say(text, act), meta(), announce(words), undo(), redo(), onLayout(), onClose(from),
//      projects(), openProject(id), newProject(), openNote(path), newNote(), openTool(kind), planSnippet(n),
//      bringDraft, bringNotes }
export function makeContents(o) {
  const { view, draft } = o, st = () => view.state;
  let open = false, rows = [], on = 0, from = null, was = null, wait = 0, drag = null, trail = [];
  let editingKey = null, editingBook = false, switching = false, tab = 'chapters';

  // Notes state (book notes by folder + 1 search field)
  let notesLoaded = false, notesLoading = false, belongs = { folders: [] }, folders = [], totalNotes = 0;
  let allPoolNotes = null, allPoolLoading = false, noteQuery = '';
  const openFolders = new Set(), folderNotes = new Map(), folderLoading = new Set(), folderLimit = new Map();

  // Drawer foot presence (only show tools that have something in them)
  const hasTool = { versions: false, export: false, people: false, days: false };
  let toolsChecked = false;

  const field = (cls, name, more = {}) => h('input', { type: 'text', class: 'pp-field ' + cls, placeholder: name, autocomplete: 'off', ...more });
  const titled = () => o.meta().title === UNTITLED ? '' : o.meta().title;

  const titleText = h('span', { class: 'pp-book-title' }, o.meta().title || UNTITLED);
  const titleBtn = h('button', {
    type: 'button',
    class: 'pp-book-switch',
    'aria-expanded': 'false',
    'aria-haspopup': 'listbox',
    onclick: () => setSwitching(!switching),
  }, titleText, chevron(true));

  const title = field('pp-book', 'Title of the manuscript', {
    placeholder: UNTITLED,
    'aria-label': 'Title of the manuscript',
    onchange: () => {
      const t = title.value.trim(), now = () => { title.value = titled(); };
      if (!t) now();
      else if (t !== o.meta().title) draft.patch({ title: t }).catch(() => { if (title.value.trim() === t) now(); o.say('The title could not be saved.'); });
    },
  });
  const unkept = () => { later(); o.say('The number could not be saved.'); };
  const goal = (label, get, set) => {
    const el = h('input', {
      type: 'text', inputmode: 'numeric', class: 'pp-goal', 'aria-label': label, title: label, 'aria-description': '', placeholder: '–',
      onchange: () => { const n = parseInt(el.value.replace(/[^\d]/g, ''), 10); set(n > 0 ? n : null); el.value = n > 0 ? o.num(n) : ''; },
      onfocus: () => el.select(),
    });
    el.sync = () => { if (document.activeElement !== el) el.value = get() ? o.num(get()) : ''; };
    return el;
  };
  const count = h('span'), day = h('span');
  const bookGoal = goal('Words you want in the whole', () => o.goals().words, (n) => o.want(n ? { targetWords: n } : { targetWords: null, targetDate: null }).then(later, unkept));
  const dayGoal = goal('Words you want in a day', () => o.goals().day, (n) => o.want({ dayTarget: n }).then(later, unkept));
  const by = dayField({ label: 'The day you want it by', className: 'pp-goal pp-date', onPick: (d) => o.want({ targetDate: d }).then(later, () => { by.set(o.goals().until); o.say('The day could not be saved.'); }) });
  const until = h('span', { class: 'pp-until' }, ' by ', by.el);
  const today = h('span', null, day, ' today of ', dayGoal);
  const bookEditBtn = h('button', { type: 'button', class: 'pp-more pp-book-more', 'aria-expanded': 'false', 'aria-label': 'Edit book', onclick: () => { setSwitching(false); setBookEdit(!editingBook, true); } }, 'Edit');
  const goalLine = h('div', { class: 'pp-sums pp-goal-line', hidden: true });
  const bookEdit = h('div', { class: 'pp-book-edit', hidden: true }, title, h('div', { class: 'pp-sums' }, h('span', null, count, ' of ', bookGoal, until), today));
  const switcher = h('div', { class: 'pp-projects', hidden: true, role: 'listbox', 'aria-label': 'Projects' });

  // Calm two-tab bar: Chapters | Notes
  const chaptersTabBtn = h('button', { type: 'button', role: 'tab', class: 'pp-tab', 'aria-selected': 'true', onclick: () => setTab('chapters', true) }, o.essay ? 'Sections' : 'Chapters');
  const notesTabCount = h('span', { class: 'pp-tab-n', hidden: true });
  const notesTabBtn = h('button', { type: 'button', role: 'tab', class: 'pp-tab', 'aria-selected': 'false', onclick: () => setTab('notes', true) }, 'Notes', notesTabCount);
  const tabsBar = h('div', { class: 'pp-tabs', role: 'tablist', 'aria-label': 'Book drawer' }, chaptersTabBtn, notesTabBtn);

  const top = h('div', { class: 'pp-top pp-toc-top' }, h('div', { class: 'pp-toc-head' }, titleBtn, bookEditBtn), goalLine, switcher, bookEdit, tabsBar);

  // Chapters pane
  const list = h('div', { class: 'pp-list', id: 'desk-list', role: 'listbox', tabindex: '0', 'aria-label': 'Parts, chapters and scenes' });
  const gap = h('div', { class: 'pp-gap', hidden: true });
  const editingRow = () => (editingKey ? rows.find((x) => x.key === editingKey) || null : null);
  const name = field('pp-name', 'Name', { 'aria-label': 'Name', onchange: () => { const r = editingRow(); if (r && !r.inner) view.dispatch(rename(st(), r.i, name.value)); } });
  const about = h('textarea', { class: 'pp-about', rows: '2', 'data-kept': 'yes', placeholder: 'What happens in it', onchange: () => { const r = editingRow(); if (r?.s.kind === 'chapter') { draft.tell(r.s.n, { summary: about.value.trim() }); later(); } } });
  const long = h('span'), chapterGoal = goal('Words you want in this chapter', () => draft.more.get((editingRow() || rows[on])?.s.n)?.target, (n) => { const r = editingRow(); if (r?.s.kind === 'chapter') { draft.tell(r.s.n, { target: n }); later(); } });
  const button = (word, fn, key) => h('button', { type: 'button', title: key || null, onclick: fn }, word);
  const off = button('Remove', () => take(), 'Delete');
  const runOn = button('Join', () => {
    const r = rows[on], t = r && joinUp(st(), r.i); if (!t) return;
    const before = 'c' + section(st(), r.i - 1).n; clearCardWritten(); editingKey = null;
    view.dispatch({ ...t, scrollIntoView: false }); draw(before); list.focus({ preventScroll: true });
    o.say('Joined to the one before.', { word: 'Undo', fn: () => undone(r.key) });
  }, 'Join to the chapter before');
  const card = h('div', { class: 'pp-card pp-edit', hidden: true }, name, about, h('div', { class: 'pp-acts' }, h('span', { class: 'pp-long' }, long, ' of ', chapterGoal), runOn, off));

  const chapter = (n) => { if (n) return sectionOf(st(), 'chapter', n); const r = rows[on]; return r && !r.inner && r.s.kind === 'chapter' ? section(st(), r.i) : null; };
  const names = offer('chapter', {
    empty: (n) => { const s = chapter(n); return !!s && !bodyOf(st(), s).trim(); },
    vars: () => ({ chapter: OPEN.chapter, manuscript: o.meta().title }),
    give: (text, at, own, n) => {
      const s = chapter(n); if (!s) return;
      const { head } = st().selection.main; writeIn(view, s, text, at, { here: !own || (head >= s.body && head <= s.end) });
      draw(rows[on]?.key); if (!own) list.focus({ preventScroll: true });
    },
    back: () => list.focus({ preventScroll: true }),
  });
  card.append(names);
  const endBar = h('div', { class: 'pp-end' }, button(o.essay ? 'New section' : 'New chapter', () => fresh('chapter'), 'Insert'), button('New part', () => fresh('part')));

  // Notes pane (book notes by folder + 1 search field)
  const noteSearch = h('input', {
    type: 'text',
    class: 'pp-find pp-notes-find',
    placeholder: 'Find a note',
    'aria-label': 'Find a note',
    autocomplete: 'off',
    oninput: () => {
      noteQuery = noteSearch.value;
      if (noteQuery.trim() && !allPoolNotes && !allPoolLoading) loadAllPoolNotes();
      renderNotes();
    },
    onkeydown: (e) => {
      if (e.key === 'Enter') {
        const first = notesBody.querySelector('.pp-note-row');
        if (first) { e.preventDefault(); first.click(); }
      }
    },
  });
  const notesBody = h('div', { class: 'pp-notes-body' });
  const notesPane = h('div', { class: 'pp-notes-pane', hidden: true }, h('div', { class: 'pp-notes-search' }, noteSearch), notesBody);

  // Drawer foot: ONLY the tools that actually have something in them
  const footBtns = {
    versions: h('button', { type: 'button', hidden: true, onclick: () => o.openTool?.('versions') }, 'Versions'),
    export: h('button', { type: 'button', hidden: true, onclick: () => o.openTool?.('export') }, 'Export'),
    people: h('button', { type: 'button', hidden: true, onclick: () => o.openTool?.('people') }, 'People'),
    days: h('button', { type: 'button', hidden: true, onclick: () => o.openTool?.('days') }, 'Days'),
  };
  const drawerFoot = h('div', { class: 'pp-foot pp-drawer-foot', hidden: true }, footBtns.versions, footBtns.export, footBtns.people, footBtns.days);

  const el = h('aside', { class: 'page-panel even desk-panel pp-toc', 'aria-label': 'Contents', tabindex: '-1', hidden: true }, top, list, notesPane, drawerFoot, card);
  o.host.append(el);
  list.append(endBar, gap);

  const written = new Set();
  el.addEventListener('input', (e) => { if (e.target !== noteSearch) written.add(e.target); });
  el.addEventListener('change', (e) => written.delete(e.target), true);
  const clearCardWritten = () => { for (const x of [...written]) if (card.contains(x)) written.delete(x); };
  const commit = () => { const all = [...written]; written.clear(); for (const x of all) x.dispatchEvent(new Event('change')); };

  // ---- Project switcher ----
  function renderSwitcher() {
    const all = o.projects?.() || [];
    const curId = o.msId;
    const items = all.map((m) => {
      const current = m.id === curId;
      const w = current ? o.total() : Number(m.words || 0);
      return h('button', {
        type: 'button',
        role: 'option',
        class: 'pp-proj-row' + (current ? ' here' : ''),
        'aria-selected': String(current),
        onclick: () => {
          setSwitching(false);
          if (!current) o.openProject?.(m.id);
        },
      }, h('span', { class: 'pp-proj-name' }, m.title || UNTITLED), h('span', { class: 'pp-w' }, w ? o.num(w) : ''));
    });
    const acts = h('div', { class: 'pp-proj-acts' },
      h('button', { type: 'button', onclick: () => { setSwitching(false); o.newProject?.(); } }, 'New project'),
      o.bringDraft ? h('a', { href: o.bringDraft, onclick: () => setSwitching(false) }, 'Bring in') : null
    );
    switcher.replaceChildren(...items, acts);
  }

  function setSwitching(yes) {
    switching = yes;
    switcher.hidden = !yes;
    titleBtn.setAttribute('aria-expanded', String(yes));
    titleBtn.classList.toggle('is-open', yes);
    if (yes) {
      setBookEdit(false);
      renderSwitcher();
    }
  }

  function setBookEdit(yes, focusTitle = false) {
    if (editingBook === yes && !focusTitle) return;
    if (!yes && editingBook) commit();
    editingBook = yes;
    bookEdit.hidden = !yes;
    bookEditBtn.setAttribute('aria-expanded', String(yes));
    if (yes) { sums(); if (focusTitle) title.focus({ preventScroll: true }); }
  }

  // ---- Tabs: Chapters | Notes ----
  function setTab(next, focus = false) {
    tab = next === 'notes' ? 'notes' : 'chapters';
    const isNotes = tab === 'notes';
    chaptersTabBtn.setAttribute('aria-selected', String(!isNotes));
    notesTabBtn.setAttribute('aria-selected', String(isNotes));
    list.hidden = isNotes;
    notesPane.hidden = !isNotes;
    if (isNotes) {
      if (!notesLoaded && !notesLoading) loadNotesSummary();
      renderNotes();
      if (focus) noteSearch.focus({ preventScroll: true });
    } else if (focus) {
      list.focus({ preventScroll: true });
    }
  }

  // ---- Book notes by folder ----
  async function loadNotesSummary() {
    if (!o.api || !o.msId || notesLoading) return;
    notesLoading = true;
    try {
      const res = await o.api('POST', '/api/studio/notes', { id: o.msId });
      if (!res) return;
      belongs = res.belongs || { folders: [] };
      folders = Array.isArray(res.folders) ? res.folders : [];
      totalNotes = Number(res.total || 0);
      notesLoaded = true;
      updateNotesBadge();
      // Auto-expand the first small living folder when a book has few folders so notes are immediately inviting
      if (totalNotes > 0 && openFolders.size === 0 && folders.length > 0 && folders.length <= 4) {
        const firstLiving = sortedFolders().find((f) => f.tier < 2);
        if (firstLiving && firstLiving.count <= 40) {
          openFolders.add(firstLiving.key);
          loadFolderNotes(firstLiving.key);
        }
      }
      renderNotes();
    } catch {
      /* notes stay quiet if unreachable */
    } finally {
      notesLoading = false;
    }
  }

  async function loadFolderNotes(folderKey) {
    if (!o.api || !o.msId || folderLoading.has(folderKey)) return;
    folderLoading.add(folderKey);
    try {
      const res = await o.api('POST', '/api/studio/notes', { id: o.msId, folder: folderKey });
      if (res?.notes) folderNotes.set(folderKey, res.notes);
    } catch {
      /* keep empty on failure */
    } finally {
      folderLoading.delete(folderKey);
      renderNotes();
    }
  }

  async function loadAllPoolNotes() {
    if (!o.api || !o.msId || allPoolLoading) return;
    allPoolLoading = true;
    try {
      const res = await o.api('POST', '/api/studio/notes', { id: o.msId, find: true });
      allPoolNotes = Array.isArray(res?.notes) ? res.notes : [];
    } catch {
      allPoolNotes = [];
    } finally {
      allPoolLoading = false;
      renderNotes();
    }
  }

  function updateNotesBadge() {
    notesTabCount.textContent = totalNotes > 0 ? o.num(totalNotes) : '';
    notesTabCount.hidden = totalNotes <= 0;
  }

  function relativeLabel(folderKey) {
    if (folderKey === '__old_paper__') return 'Archive';
    let label = folderKey;
    for (const root of belongs.folders || []) {
      const prefix = root.replace(/\/+$/, '') + '/';
      if (label.toLowerCase() === root.toLowerCase()) { label = root.split('/').pop() || root; break; }
      if (label.toLowerCase().startsWith(prefix.toLowerCase())) { label = label.slice(prefix.length); break; }
    }
    return label || folderKey;
  }

  function sortedFolders() {
    return folders
      .map(({ folder, count: c }) => {
        const old = folder === '__old_paper__' || isOldPaper(folder);
        const tier = old ? 2 : folderTier(folder, belongs.folders || []);
        return { key: folder, label: relativeLabel(folder), count: Number(c || 0), tier };
      })
      .sort((a, b) => a.tier - b.tier || a.label.localeCompare(b.label, undefined, { numeric: true }));
  }

  async function connectFolder(folderName) {
    if (!o.api || !o.msId) return;
    const next = [...new Set([...(belongs.folders || []), folderName])];
    try {
      await o.api('PUT', `/api/manuscripts/${encodeURIComponent(o.msId)}/belongs`, { folders: next });
      notesLoaded = false;
      allPoolNotes = null;
      openFolders.clear();
      folderNotes.clear();
      await loadNotesSummary();
    } catch {
      o.say('That folder could not be connected.');
    }
  }

  function renderNotes() {
    if (tab !== 'notes') return;
    const q = noteQuery.trim().toLowerCase();

    // Search results mode
    if (q) {
      if (allPoolLoading && !allPoolNotes) {
        notesBody.replaceChildren(h('p', { class: 'pp-notes-empty' }, 'Looking…'));
        return;
      }
      const pool = allPoolNotes || [];
      const hits = pool.filter((n) => {
        const hay = `${n.title || ''} ${n.folder || ''} ${n.opening || ''}`.toLowerCase();
        return hay.includes(q);
      });
      if (!hits.length) {
        notesBody.replaceChildren(
          h('p', { class: 'pp-notes-empty' }, 'No matching notes.'),
          h('div', { class: 'pp-end' }, h('button', { type: 'button', onclick: () => o.newNote?.(noteQuery.trim()) }, `New note “${noteQuery.trim()}”`))
        );
        return;
      }
      const shown = hits.slice(0, 60).map((n) =>
        h('button', {
          type: 'button',
          class: 'pp-note-row',
          onclick: () => o.openNote?.(n.path),
        },
        h('span', { class: 'pp-note-name' }, n.title || n.path.split('/').pop().replace(/\.md$/i, '')),
        h('span', { class: 'pp-note-folder' }, relativeLabel(n.folder || '')))
      );
      if (hits.length > 60) shown.push(h('p', { class: 'pp-notes-more-hint' }, `${o.num(hits.length)} matches`));
      notesBody.replaceChildren(...shown);
      return;
    }

    // Empty book notes state (0 notes in this book)
    if (notesLoaded && totalNotes === 0) {
      const blocks = [];
      blocks.push(
        h('div', { class: 'pp-bring-box' },
          h('button', { type: 'button', class: 'pp-bring-act', onclick: () => o.newNote?.() }, 'New note'),
          o.bringNotes ? h('a', { class: 'pp-bring-act', href: o.bringNotes }, 'Bring in notes') : null,
          o.bringDraft ? h('a', { class: 'pp-bring-act', href: o.bringDraft }, 'Bring in a draft') : null
        )
      );
      if (folders.length > 0) {
        blocks.push(h('div', { class: 'pp-notes-sec' }, 'Folders in your archive'));
        for (const f of folders.slice(0, 24)) {
          blocks.push(
            h('button', {
              type: 'button',
              class: 'pp-folder pp-folder-pick',
              onclick: () => connectFolder(f.folder),
            },
            h('span', { class: 'pp-folder-name' }, f.folder),
            h('span', { class: 'pp-w' }, o.num(f.count)))
          );
        }
      }
      notesBody.replaceChildren(...blocks);
      return;
    }

    // Folder tree for the book's notes
    const listEls = [];
    for (const f of sortedFolders()) {
      const isOpen = openFolders.has(f.key);
      const row = h('button', {
        type: 'button',
        class: 'pp-folder' + (isOpen ? ' is-open' : '') + (f.tier === 2 ? ' is-archive' : ''),
        'aria-expanded': String(isOpen),
        onclick: () => {
          if (openFolders.has(f.key)) openFolders.delete(f.key);
          else {
            openFolders.add(f.key);
            if (!folderNotes.has(f.key)) loadFolderNotes(f.key);
          }
          renderNotes();
        },
      }, chevron(isOpen), h('span', { class: 'pp-folder-name' }, f.label), h('span', { class: 'pp-w' }, o.num(f.count)));
      listEls.push(row);

      if (isOpen) {
        const items = folderNotes.get(f.key);
        if (!items) {
          listEls.push(h('div', { class: 'pp-folder-notes' }, h('span', { class: 'pp-notes-loading' }, 'Opening…')));
        } else {
          const lim = folderLimit.get(f.key) || PAGE_NOTES;
          const visible = items.slice(0, lim);
          const wrap = h('div', { class: 'pp-folder-notes' }, ...visible.map((n) =>
            h('button', {
              type: 'button',
              class: 'pp-note-row',
              onclick: () => o.openNote?.(n.path),
            }, h('span', { class: 'pp-note-name' }, n.title || n.path.split('/').pop().replace(/\.md$/i, '')))
          ));
          if (items.length > lim) {
            wrap.append(h('button', {
              type: 'button',
              class: 'pp-notes-more',
              onclick: () => { folderLimit.set(f.key, lim + PAGE_NOTES); renderNotes(); },
            }, `Show more (${o.num(items.length - lim)} left)`));
          }
          listEls.push(wrap);
        }
      }
    }

    listEls.push(
      h('div', { class: 'pp-end' },
        h('button', { type: 'button', onclick: () => o.newNote?.() }, 'New note'),
        o.bringNotes ? h('a', { class: 'pp-end-link', href: o.bringNotes }, 'Bring in') : null
      )
    );
    notesBody.replaceChildren(...listEls);
  }

  // ---- Drawer foot: only tools that have content ----
  function syncDrawerFoot() {
    hasTool.export = o.total() > 0;
    let any = false;
    for (const [k, btn] of Object.entries(footBtns)) {
      btn.hidden = !hasTool[k];
      if (hasTool[k]) any = true;
    }
    drawerFoot.hidden = !any;
  }

  async function probeTools() {
    syncDrawerFoot();
    if (toolsChecked || !o.api || !o.msId) return;
    toolsChecked = true;
    const [vers, ppl, dys] = await Promise.all([
      draft.versions().catch(() => []),
      o.total() > 0 ? o.api('GET', `/api/manuscripts/${encodeURIComponent(o.msId)}/people?now=1`).catch(() => null) : Promise.resolve(null),
      draft.days().catch(() => null),
    ]);
    hasTool.versions = Array.isArray(vers) && vers.length > 0;
    hasTool.people = Boolean(ppl && Array.isArray(ppl.lines) && ppl.lines.length > 0);
    hasTool.days = Boolean(dys && Array.isArray(dys.days) && dys.days.length > 0);
    syncDrawerFoot();
  }

  // ---- Chapter edit card ----
  function placeCard() {
    const r = rows[on];
    const showCard = !!(r && !r.inner && editingKey === r.key);
    card.hidden = !showCard;
    if (showCard && r.el.nextSibling !== card) r.el.after(card);
    else if (!showCard && card.parentNode !== el) el.append(card);
    for (const row of rows) {
      const b = row.editBtn;
      if (!b) continue;
      const isChosen = row === r;
      b.tabIndex = isChosen ? 0 : -1;
      b.setAttribute('aria-expanded', String(isChosen && showCard));
    }
  }
  function openEdit(r, focusField = true) {
    if (!r || r.inner) return;
    if (rows[on] !== r) choose(rows.indexOf(r), null);
    editingKey = r.key;
    placeCard();
    card.scrollIntoView({ block: 'nearest' });
    if (focusField) { name.focus({ preventScroll: true }); name.select?.(); }
  }
  function closeEdit(focusList = false) {
    if (!editingKey) return;
    commit();
    editingKey = null;
    placeCard();
    if (focusList) list.focus({ preventScroll: true });
  }

  // ---- Chapters list ----
  const called = (x) => spoken(x.text.replace(/\s+#+\s*$/, '')) || x.text;
  const opening = (t) => { let out = ''; for (const x of t.replace(/<!--[\s\S]*?(?:-->|$)/g, '').split(/\n[ \t]*\n/)) { const w = spoken(x); if (w) out += (out && ' ') + w; if (w && !/[.!?…,;:–—。！？-]["'”’»)」』]*$/.test(w)) break; } return out; };
  const first = (sc, maxWords = 11) => {
    const t = unnoted(st().sliceDoc(sc.from, Math.min(sc.to, sc.from + 4000))).slice(0, 400);
    return (opening(t.replace(/^(?:(?:#{1,3}[ \t].*|>[ \t]?\[![\w-]+\].*(?:\n>.*)*)(?:\n+|$))+/, '').split(/\n#{1,3}[ \t]/)[0]) || spoken(t)).split(' ').slice(0, maxWords).join(' ');
  };
  const rule = (n, most, goal) => h('i', { class: 'pp-rule', style: `--long:${(n / most * 100).toFixed(2)}%${goal ? `;--goal:${(Math.min(goal, most) / most * 100).toFixed(2)}%` : ''}`, 'data-goal': goal ? '' : null });

  function draw(keep, calm = false) {
    const at_ = calm && inSight(list, '.pp-row', (x) => x.id);
    const state = st(), all = sections(state), cur = indexAt(state, state.selection.main.head);
    const key = keep || (rows[on] && rows[on].key);
    const most = Math.max(1, ...all.map((s) => s.kind === 'chapter' ? Math.max(o.words(s), draft.more.get(s.n)?.target || 0) : 0));
    rows = []; let no = 0; const out = [];
    const editBtn = (r, label) => {
      const key = r.key;
      return h('button', { type: 'button', class: 'pp-more', tabindex: '-1', 'aria-expanded': 'false', 'aria-label': label, onclick: (e) => { e.stopPropagation(); const live = rows.find((x) => x.key === key); if (!live) return; if (editingKey === key) closeEdit(true); else openEdit(live); } }, 'Edit');
    };
    const put = (r, cls, said, ...kids) => { r.el = h('div', { class: 'pp-row ' + cls, role: 'option', id: 'dk-' + r.key, 'aria-label': said, 'aria-selected': 'false' }, ...kids); r.el._r = r; rows.push(r); out.push(r.el); };
    for (const s of all) {
      const bare = !s.title.trim();
      const firstWords = s.kind === 'chapter' ? first({ from: propsEnd(state, s) || s.body, to: s.end }, 12) : '';
      const words = bare && s.kind === 'chapter' ? firstWords : '';
      const text = shownName(s.title) || o.generic(s.i, state);
      if (s.kind === 'part') {
        const r = { key: 'p' + s.n, s, i: s.i }; r.editBtn = editBtn(r, 'Edit part');
        put(r, 'part' + (bare ? ' bare' : '') + (s.i === cur ? ' here' : ''), /^part\b/i.test(text) ? text : 'Part: ' + text, h('span', { class: 'pp-t' }, text), r.editBtn);
        continue;
      }
      no++; const n = o.words(s), more = draft.more.get(s.n) || {}, r = { key: 'c' + s.n, s, i: s.i }; r.editBtn = editBtn(r, 'Edit chapter');
      const excerptText = !bare ? (firstWords || o.planSnippet?.(s.n) || more.summary || '') : (o.planSnippet?.(s.n) || more.summary || '');
      put(
        r,
        'chapter' + (bare ? ' bare' : '') + (s.i === cur ? ' here' : ''),
        [(o.essay || (bare && !words) ? '' : no + ' ') + (words || text), excerptText, n ? `${o.num(n)} ${n === 1 ? 'word' : 'words'}` : 'empty'].filter(Boolean).join(', '),
        o.essay || (bare && !words) ? null : h('span', { class: 'pp-n' }, String(no)),
        h('span', { class: 'pp-t' },
          words ? h('span', { class: 'pp-first' }, words) : h('span', { class: 'pp-ch-name' }, text),
          excerptText ? h('span', { class: 'pp-excerpt' }, excerptText) : null,
          rule(n, most, more.target)
        ),
        h('span', { class: 'pp-w' }, n ? o.num(n) : ''),
        r.editBtn
      );
      if (s.i === cur) {
        const l = scenes(state, s), apart = l.length > 1 || key === `s${s.n}.0`, heads = headings(state, s), high = Math.min(...heads.map((x) => x.level)), low = high + (heads.length > 12 ? 0 : 1);
        l.forEach((sc, k) => {
          const tops = heads.filter((x) => x.at === k && !x.up), named = tops.length === 1 && tops[0].from === sc.from && tops[0];
          if (apart) { const w = named ? called(named) : first(sc, 8); put({ key: 's' + s.n + '.' + k, s, i: s.i, inner: true, scene: k, pos: sc.from }, 'scene' + (named ? ' head' : ''), `Scene ${k + 1}${w && ': ' + w}`, h('span', { class: 'pp-t' }, w || 'Scene ' + (k + 1))); }
          heads.forEach((x, j) => { if (x.at === k && x.level <= low && !(apart && x === named)) put({ key: 'h' + s.n + '.' + j, s, i: s.i, inner: true, heading: j, pos: x.from }, 'scene head' + (apart ? ' under' : '') + (x.level > high ? ' deep' : ''), 'Heading: ' + called(x), h('span', { class: 'pp-t' }, called(x))); });
        });
      }
    }
    const kids = [];
    for (const elRow of out) { kids.push(elRow); if (editingKey && elRow._r?.key === editingKey && !card.hidden) kids.push(card); }
    lay(list, [...kids, endBar, gap]);
    let at = rows.findIndex((r) => r.key === key);
    if (at < 0) at = rows.findIndex((r) => r.i === cur && !r.inner);
    choose(Math.max(0, at), keep && !calm ? 'nearest' : null);
    if (calm) putBack(list, at_, '.pp-row', (x) => x.id);
    sums();
    syncDrawerFoot();
  }

  function sums() {
    titleText.textContent = o.meta().title || UNTITLED;
    count.textContent = o.num(o.total()) + ' words';
    day.textContent = o.today() === null ? '–' : o.num(o.today());
    for (const g of [bookGoal, dayGoal, chapterGoal]) g.sync();
    const { words, until: d, day: own } = o.goals(), due = o.share(), dGoal = own || due;
    until.hidden = !words;
    by.set(d);
    by.button.classList.toggle('none', !d);
    dayGoal.placeholder = !own && due ? o.num(due) : '–';
    if (document.activeElement !== title) title.value = titled();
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
    on = i; only(rows, on);
    const r = rows[on], last = trail.at(-1); if (last?.doc === st().doc) last.key = r.key;
    list.setAttribute('aria-activedescendant', r.el.id); if (into) r.el.scrollIntoView({ block: into });
    if (!r.inner) {
      const ch = r.s.kind === 'chapter', m = draft.more.get(r.s.n);
      if (document.activeElement !== name) name.value = r.s.title;
      name.placeholder = o.generic(r.i, st());
      about.hidden = long.parentNode.hidden = !ch;
      if (document.activeElement !== about) about.value = (ch && m?.summary) || '';
      if (ch) long.textContent = o.num(o.words(r.s)) + ' words';
      chapterGoal.sync();
      names.sync();
      runOn.hidden = !ch || section(st(), r.i - 1)?.kind !== 'chapter';
      off.hidden = ch && st().field(places).filter((e) => e.kind === 'chapter').length < 2;
    }
    if (prevKey !== r.key || editingKey === r.key || !card.hidden) placeCard();
  }

  const head = (r) => { if (r.inner) return r.pos; const s = section(st(), r.i) || r.s; return s.kind === 'chapter' ? s.body : s.name; };
  const into = (r) => (!r.inner ? beginIn(st(), section(st(), r.i)) : null) ?? head(r);
  const see = (r) => o.go(head(r), { focus: false, y: r.inner ? 60 : undefined });
  const later = () => { clearTimeout(wait); wait = setTimeout(() => { if (open) drag ? later() : draw(rows[on]?.key, true); }, 140); };
  const step = (i) => { choose(i); clearTimeout(wait); wait = setTimeout(() => { if (open) { see(rows[on]); draw(rows[on].key); } }, 90); };

  // ---- changing structure ----
  function next(r, d) { let i = r.i + d; const l = st().field(places); while (l[i] && l[i].kind !== 'chapter') i += d; return l[i] ? section(st(), i) : null; }
  const mark = (key) => trail.push({ doc: st().doc, key, was: was && { sel: was.sel, top: was.top } });
  function wound() { const t = trail.findLast((x) => x.doc.eq(st().doc)); if (was && t?.was) Object.assign(was, t.was); return t?.key; }
  function beIn(key) { const [, kind, n, k] = /^([sh])(\d+)\.(\d+)$/.exec(key) || [], s = kind && sectionOf(st(), 'chapter', Number(n)); if (s && indexAt(st(), st().selection.main.head) !== s.i) o.go((kind === 's' ? scenes : headings)(st(), s)[k]?.from ?? s.body, { focus: false, y: 60 }); }
  function send(t, r) {
    const s = section(st(), r.i), { from, to } = r.heading != null ? headings(st(), s)[r.heading] : r.scene != null ? scenes(st(), s)[r.scene] : { from: s.name, to: section(st(), r.i + reach(st(), r.i) - 1).end }, at = was ? was.sel.main.head : -1; mark(r.key);
    view.dispatch({ ...t, scrollIntoView: false }); const now = at < 0 ? null : t.goes ? t.goes(at) : at >= from && at <= to ? st().selection.main.head + at - from : null; if (now != null) { was.sel = EditorSelection.single(Math.min(now, st().doc.length)); was.top = null; } mark();
  }
  function settle(t, r) { if (!t) return false; send(t, r); const at = st().selection.main.head; draw('c' + r.s.n); choose(Math.max(0, rows.findIndex((x) => x.heading != null && x.pos === at))); see(rows[on]); return true; }
  function shift(d, leap) {
    const r = rows[on]; if (!r) return; const state = st(), was = r.el.ariaLabel; let t = null, key = r.key;
    if (r.heading != null) { const s = section(state, r.i); if (settle(moveHeading(state, s, r.heading, d), r)) { const s = section(st(), r.i), l = headings(st(), s), at = l.findIndex((x) => x.from === rows[on].pos), near = kin(l, at); o.announce?.(`${near.indexOf(at) + 1} of ${near.length}`); } return; }
    if (r.scene != null) {
      const s = section(state, r.i), to = r.scene + d; if (!leap && to >= 0 && to < scenes(state, s).length) { t = moveScene(state, s, r.scene, to); key = `s${s.n}.${to}`; }
      else { const c = next(r, d), at = c && d < 0 ? scenes(state, c).length : 0; t = c && carryScene(state, s, r.scene, c, at); key = c && `s${c.n}.${at}`; }
    } else { const l = state.field(places), k = reach(state, r.i); let to = d < 0 ? r.i - 1 : r.i + k + 1; if (r.s.kind === 'part') { if (d < 0) while (to > 0 && l[to].kind !== 'part') to--; else { while (to < l.length && l[to].kind !== 'part') to++; } } if (to >= 0 && to <= l.length) t = move(state, r.i, to); }
    if (!t) return; send(t, r); draw(key); const at = rows[on]; see(at);
    if (at.s.n !== r.s.n) o.announce?.(o.nameOf(at.s));
    else if (at.el.ariaLabel === was) { const like = rows.filter((x) => (r.scene != null ? x.scene != null : x.s.kind === r.s.kind && !x.inner)); o.announce?.(`${like.indexOf(at) + 1} of ${like.length}`); }
  }
  function leap(d) { if (!open || document.activeElement !== list || rows[on]?.scene == null) return false; was ||= o.spot(); shift(d, true); return true; }
  function fresh(kind) {
    const r = rows[on], state = st(), l = state.field(places); let after = r ? r.i : l.length - 1; if (kind === 'chapter' && r?.s.kind === 'part') after += reach(state, r.i) - 1; if (kind === 'part') while (after + 1 < l.length && l[after + 1].kind === 'chapter') after++;
    const n = kind === 'part' ? draft.newPart() : draft.newN(); view.dispatch(add(state, after, kind, n)); draw((kind === 'part' ? 'p' : 'c') + n); see(rows[on]); openEdit(rows[on]); if (kind === 'chapter') names.fill(n);
  }
  const undone = (key) => { o.undo(); wound(); if (open) { draw(key); list.focus({ preventScroll: true }); } };
  function take() {
    const r = rows[on]; if (!r || r.inner) return; const t = remove(st(), r.i), what = shownName(r.s.title) || o.generic(r.i, st()); if (!t) return; clearCardWritten(); editingKey = null; view.dispatch(t); rows.splice(on, 1); draw(rows[Math.min(on, rows.length - 1)]?.key); list.focus({ preventScroll: true });
    o.say(r.s.kind === 'part' ? 'Removed. Its chapters stay.' : `Removed ${what}.`, { word: 'Undo', fn: () => undone(r.key) });
  }

  // ---- keyboard & pointer ----
  let typed = '', since = 0; const plain = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const known = (r) => plain(r.s.title.trim() || r.el.querySelector('.pp-first')?.textContent || o.generic(r.i, st()));
  function seek(letter) {
    typed = Date.now() - since > 1000 ? letter : typed + letter; since = Date.now(); const q = plain(typed), main = rows.filter((r) => !r.inner);
    if (/^\d+$/.test(q)) { const r = main.filter((x) => x.s.kind === 'chapter')[q - 1] || main.find((x) => known(x).startsWith(q)); if (r) step(rows.indexOf(r)); return; }
    const once = [...q].every((c) => c === q[0]) ? q[0] : q, here = main.findIndex((r) => r.i === rows[on]?.i) + (once.length === 1 ? 1 : 0), round = [...main.slice(here), ...main.slice(0, here)];
    const r = round.find((x) => known(x).startsWith(q)) || round.find((x) => known(x).startsWith(once)) || round.find((x) => known(x).split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(once)) || known(x).includes(' ' + once)); if (r) step(rows.indexOf(r));
  }
  el.addEventListener('keydown', (e) => {
    const k = e.key, inList = e.target === list, done = () => { e.preventDefault(); e.stopPropagation(); };
    if (k === 'Escape') {
      done();
      if (drag) return drop(false);
      if (switching) { setSwitching(false); titleBtn.focus({ preventScroll: true }); return; }
      if (editingBook && bookEdit.contains(e.target)) { setBookEdit(false); list.focus({ preventScroll: true }); return; }
      if (editingKey && card.contains(e.target)) { closeEdit(true); return; }
      if (e.target === noteSearch && noteSearch.value) { noteSearch.value = noteQuery = ''; renderNotes(); return; }
      if (was) o.back(was); was = null; return close();
    }
    if ((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(k) && inList) { done(); const on2 = k.toLowerCase() === 'y' || e.shiftKey; if ((on2 ? o.redo : o.undo)()) o.announce?.(on2 ? 'Done again.' : 'Undone.'); const key = wound(); if (key) beIn(key); draw(key || rows[on]?.key); return; }
    if (k === 'Enter' && e.target.matches('input') && e.target !== noteSearch) { done(); e.target.blur(); if (e.target === name) { was = null; editingKey = null; const r = rows[on]; close(true); o.go(into(r)); } else if (bookEdit.contains(e.target)) { list.focus({ preventScroll: true }); } else closeEdit(true); return; }
    if (!inList) return; const d = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[k]; if (d || k === 'Home' || k === 'End') was ||= o.spot();
    if (d && e.altKey) { done(); if (Math.abs(d) === 1) shift(d); } else if (d) { done(); step(on + d); } else if (k === 'Home' || k === 'End') { done(); step(k === 'Home' ? 0 : rows.length - 1); }
    else if (k === 'Enter') { done(); const r = rows[on]; was = null; close(true); o.go(into(r)); } else if (k === 'Delete') { done(); take(); } else if (k === 'Insert') { done(); fresh('chapter'); } else if (k === 'F2') { done(); openEdit(rows[on]); }
    else if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing && (/^[\p{L}\p{N}]$/u.test(k) || (k === ' ' && typed && Date.now() - since < 1000))) { done(); was ||= o.spot(); seek(k); }
  });

  let pressed = null, twice = null;
  list.addEventListener('mousedown', (e) => { if (e.target.closest('.pp-more, .pp-edit, .pp-end')) return; twice = e.detail === 2 ? pressed : null; if (e.detail === 1) pressed = null; });
  list.addEventListener('dblclick', (e) => { if (e.target.closest('.pp-more, .pp-edit, .pp-end')) return; const r = open && twice && rows.find((x) => x.key === twice); if (r) { close(true); o.go(into(r)); } });
  list.addEventListener('pointerdown', (e) => { if (e.target.closest('.pp-more, .pp-edit, .pp-end')) return; const r = e.target.closest('.pp-row')?._r; if (!r || e.button) return; list.focus({ preventScroll: true }); drag = { r, y: e.clientY, id: e.pointerId, on: false, to: null }; addEventListener('pointerup', () => { if (drag && !drag.on) drop(false); }, { once: true }); });
  list.addEventListener('pointermove', (e) => {
    if (!drag) return; if (!e.buttons) return drop(false); if (!drag.on) { if (Math.abs(e.clientY - drag.y) < 5) return; drag.on = true; list.setPointerCapture(drag.id); drag.r.el.classList.add('dragged'); }
    drag.x = e.clientX; drag.y1 = e.clientY; over(); drag.roll ||= requestAnimationFrame((t) => roll(t, t));
  });
  function roll(t, before) {
    if (!drag?.on) return; drag.roll = requestAnimationFrame((next) => roll(next, t)); const box = list.getBoundingClientRect(), edge = Math.min(36 * (o.scale?.() || 1), box.height / 5); if (drag.at === false) return;
    const deep = drag.y1 < box.top + edge ? drag.y1 - box.top - edge : drag.y1 > box.bottom - edge ? drag.y1 - box.bottom + edge : 0; if (!deep) { drag.left = 0; drag.held = null; return; }
    drag.held ??= t; const sure = Math.min(1, (t - drag.held - 350) / 700); if (sure <= 0) return;
    const by = (drag.left || 0) + sure * Math.max(-1.2, Math.min(1.2, deep / edge)) * Math.min(50, t - before) * 1.4, whole = Math.trunc(by), was = list.scrollTop; drag.left = by - whole; list.scrollTop += whole; if (list.scrollTop !== was) over();
  }
  function over() {
    const box = list.getBoundingClientRect(), e = { clientX: drag.x, clientY: drag.y1 }, y0 = e.clientY; let into = null; if (e.clientX < box.left - 40 || e.clientX > box.right + 40) { drag.into?.el.classList.remove('into'); drag.into = null; drag.at = false; gap.hidden = true; return; }
    if (drag.r.scene != null && y0 >= box.top && y0 < box.bottom) into = rows.find((x) => { const r = x.el.getBoundingClientRect(); return x.s.kind === 'chapter' && !x.inner && x.i !== drag.r.i && y0 >= r.top && y0 < r.bottom; }) || null;
    if (drag.into !== into) { drag.into?.el.classList.remove('into'); into?.el.classList.add('into'); drag.into = into; }
    const heads = drag.r.heading != null && headings(st(), section(st(), drag.r.i)), near = heads && kin(heads, drag.r.heading), may = rows.filter((x) => heads ? near.includes(x.heading) : drag.r.scene != null ? x.scene != null : drag.r.s.kind === 'part' ? x.s.kind === 'part' : !x.inner);
    const next = may.find((x) => { const r = x.el.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; }); drag.to = next || null; drag.at = true;
    const end = (heads ? rows.findLast((x) => x.inner && x.pos <= heads[near.at(-1)].to) : drag.r.inner ? rows.findLast((x) => x.inner) : rows.at(-1)).el, y = next ? next.el.offsetTop : end.offsetTop + end.offsetHeight; gap.hidden = !!into; gap.style.top = y + 'px';
  }
  function drop(yes) {
    const g = drag; drag = null; gap.hidden = true; cancelAnimationFrame(g?.roll); if (!g) return; g.r.el.classList.remove('dragged'); g.into?.el.classList.remove('into'); if (!g.on) { if (yes) { const same = twice && rows.find((x) => x.key === twice), r = same || g.r; pressed = r.key; was = null; choose(rows.indexOf(r)); if (same) { close(true); o.go(into(r)); } else { see(r); draw(r.key); } } return; }
    if (!yes || !g.at) return;
    const state = st(), l = state.field(places);
    if (g.into) { const c = section(state, g.into.i), at = scenes(state, c).length, t = carryScene(state, section(state, g.r.i), g.r.scene, c, at); if (t) { send(t, g.r); draw(`s${c.n}.${at}`); see(rows[on]); } return; }
    if (g.r.heading != null) { const s = section(state, g.r.i), l = kin(headings(state, s), g.r.heading), i = l.indexOf(g.r.heading), to = g.to ? l.indexOf(g.to.heading) : l.length; return settle(moveHeading(state, s, g.r.heading, (to > i ? to - 1 : to) - i), g.r); }
    if (g.r.scene != null) { const n = scenes(state, g.r.s).length, to = g.to ? (g.to.scene > g.r.scene ? g.to.scene - 1 : g.to.scene) : n - 1, t = moveScene(state, g.r.s, g.r.scene, to); if (t) { send(t, g.r); draw(`s${g.r.s.n}.${to}`); } return; }
    const t = move(state, g.r.i, g.to ? g.to.i : l.length); if (t) { send(t, g.r); draw(g.r.key); see(rows[on]); }
  }
  list.addEventListener('pointerup', () => drop(true)); list.addEventListener('pointercancel', () => drop(false));
  list.addEventListener('focus', () => { gap.hidden = true; });

  function resize() { if (open) el.style.width = o.width() + 'px'; }
  function show(by, at) {
    from = by || null;
    was = o.spot();
    trail = [];
    editingKey = null;
    setSwitching(at === 'projects');
    setBookEdit(at === 'title');
    open = true;
    el.hidden = false;
    resize();
    o.onLayout?.();
    rows = [];
    draw();
    o.noteDay();
    probeTools();
    if (!notesLoaded && !notesLoading) loadNotesSummary();
    if (at === 'notes') {
      setTab('notes', false);
    } else {
      setTab('chapters', false);
      rows[on]?.el.scrollIntoView({ block: 'center' });
    }
    if (at === 'title') title.focus({ preventScroll: true });
    else if (at === 'notes') noteSearch.focus({ preventScroll: true });
    else if (at === 'projects') switcher.querySelector('button')?.focus({ preventScroll: true });
    else if (by !== null) list.focus({ preventScroll: true });
  }
  function close(quiet) {
    if (!open) return;
    if (el.contains(document.activeElement) && document.activeElement.matches('input, textarea')) document.activeElement.blur();
    commit();
    editingKey = null;
    setSwitching(false);
    setBookEdit(false);
    placeCard();
    open = false;
    clearTimeout(wait);
    el.hidden = true;
    o.onLayout?.();
    if (!quiet) o.onClose(from);
    else o.onClose(null);
  }
  const started = (n) => { draw('c' + n); names.fill(n); };
  return {
    el, show, close, draw, leap, sums, later, resize, commit, started, setTab,
    get open() { return open; },
    get tab() { return tab; },
    destroy() { clearTimeout(wait); el.remove(); },
  };
}

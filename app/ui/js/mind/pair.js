/* A second note beside the open note: reuses mind/note-beside.js (Studio's Beside) in the right half,
   with its own scrolling and editing, one-press close, and URL remembrance for Back/Forward. */
import { h } from '../dom.js';
import { replace } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { found, open as openBesideNote } from './note-beside.js';
import { enc, HOME, stem, toNote } from './folders.js';

const SCROLL_KEY = 'notes.beside.scroll';

function loadScrollMap() {
  const raw = store.get(SCROLL_KEY, null);
  return raw && typeof raw === 'object' ? raw : {};
}

function savedScroll(leftPath, rightPath) {
  if (!rightPath) return 0;
  const map = loadScrollMap();
  return Number(map[`${leftPath || ''}\0${rightPath}`]) || 0;
}

function saveScroll(leftPath, rightPath, top) {
  if (!rightPath || top == null) return;
  const map = loadScrollMap();
  const key = `${leftPath || ''}\0${rightPath}`;
  map[key] = Math.round(top);
  const keys = Object.keys(map);
  if (keys.length > 40) {
    for (const k of keys.slice(0, keys.length - 40)) delete map[k];
  }
  store.set(SCROLL_KEY, map);
}

/** Attaches a Beside right-half pane to a Notes page `P`, restoring `initialPath` if present. */
export function attachPair(P, initialPath = null) {
  let shown = false;
  let leaf = null;
  let besidePath = null;
  let choosing = false;
  let seq = 0;

  const nameBtn = h('button', {
    type: 'button',
    class: 'nt-beside-name',
    title: 'Choose another',
    onclick: () => openChooser(),
  });
  const shutBtn = h(
    'button',
    {
      type: 'button',
      class: 'nt-beside-shut',
      'aria-label': 'Close',
      onclick: () => close({ restoreFocus: true }),
    },
    '×',
  );
  const head = h('div', { class: 'nt-beside-head' }, nameBtn, shutBtn);
  const place = h('div', { class: 'nt-beside-place' });
  const pane = h('aside', { class: 'nt-beside even', 'aria-label': 'Note beside', hidden: true }, head, place);
  P.page.append(pane);

  function noteUrl(path, at = null) {
    const base = path ? toNote(path) : [HOME + '/new', enc(P.folder)].filter(Boolean).join('/');
    const params = new URLSearchParams();
    const keepAt = at != null ? at : state.route?.query?.get('at');
    if (keepAt) params.set('at', keepAt);
    if (shown && besidePath) params.set('beside', besidePath);
    const q = params.toString();
    return q ? `${base}?${q}` : base;
  }

  function syncUrl() {
    if (!P.page.isConnected) return;
    const next = noteUrl(P.path);
    if (location.hash !== next) replace(next);
  }

  function rememberTop() {
    if (leaf?.path && leaf.top != null) saveScroll(P.path, leaf.path, leaf.top);
  }

  function unmountLeaf() {
    seq++;
    if (leaf) {
      rememberTop();
      leaf.destroy();
      leaf = null;
    }
    choosing = false;
    place.replaceChildren();
  }

  function openNote(path, { at = null, focus = true, remember = true } = {}) {
    unmountLeaf();
    shown = true;
    besidePath = path;
    pane.hidden = false;
    P.page.classList.add('has-beside');
    nameBtn.hidden = false;
    const mine = seq;
    const top = at ? 0 : savedScroll(P.path, path);
    leaf = openBesideNote(place, {
      path,
      at,
      top,
      named(newPath) {
        if (mine !== seq) return;
        besidePath = newPath;
        if (remember) syncUrl();
      },
      rests: rememberTop,
      says(line, full) {
        if (mine !== seq) return;
        nameBtn.textContent = line;
        nameBtn.setAttribute('aria-label', full ? `${full}. Choose another` : 'Choose another');
      },
      to(nextPath, nextAt) {
        if (mine !== seq || !P.page.isConnected) return;
        openNote(nextPath, { at: nextAt || null, focus: true, remember: true });
      },
      none() {
        if (mine !== seq || !P.page.isConnected) return;
        besidePath = null;
        if (remember) syncUrl();
        openChooser();
      },
      seek(words) {
        if (mine !== seq || !P.page.isConnected) return;
        openChooser(words);
      },
    });
    if (remember) syncUrl();
    if (focus) leaf.focus();
  }

  function openChooser(initialQuery = '') {
    unmountLeaf();
    shown = true;
    choosing = true;
    pane.hidden = false;
    P.page.classList.add('has-beside');
    nameBtn.hidden = true;
    const mine = seq;
    let items = [];
    let active = 0;

    const input = h('input', {
      type: 'text',
      class: 'pp-find',
      placeholder: 'Open a note beside',
      'aria-label': 'Find a note to open beside',
      autocomplete: 'off',
      spellcheck: 'false',
      role: 'combobox',
      'aria-expanded': 'true',
      'aria-controls': 'nt-beside-list',
      value: initialQuery,
    });
    const list = h('div', { class: 'nt-beside-list', id: 'nt-beside-list', role: 'listbox', 'aria-label': 'Notes' });
    const wrap = h('div', { class: 'nt-beside-choose' }, input, list);
    place.replaceChildren(wrap);

    function paint() {
      active = Math.max(0, Math.min(items.length - 1, active));
      list.replaceChildren(
        ...items.map((it, idx) =>
          h(
            'div',
            {
              role: 'option',
              id: `ntb-${idx}`,
              class: 'nt-beside-row',
              'aria-selected': String(idx === active),
              onclick: () => openNote(it.note, { focus: true, remember: true }),
            },
            h('span', { class: 'nt-beside-row-name' }, it.name || stem(it.note)),
            it.by ? h('span', { class: 'nt-beside-row-by' }, it.by) : null,
          ),
        ),
      );
      input.setAttribute('aria-activedescendant', items.length ? `ntb-${active}` : '');
      list.children[active]?.scrollIntoView({ block: 'nearest' });
    }

    let loadSeq = 0;
    async function refreshList() {
      const myLoad = ++loadSeq;
      const q = input.value.trim();
      const got = await found(q).catch(() => []);
      if (mine !== seq || myLoad !== loadSeq || !list.isConnected) return;
      items = got.filter(it => it.note !== P.path);
      if (!items.length && got.length) items = got;
      active = 0;
      paint();
    }

    input.addEventListener('input', () => { void refreshList(); });
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' && items.length) {
        e.preventDefault();
        active = (active + 1) % items.length;
        paint();
      } else if (e.key === 'ArrowUp' && items.length) {
        e.preventDefault();
        active = (active - 1 + items.length) % items.length;
        paint();
      } else if (e.key === 'Enter' && items[active]) {
        e.preventDefault();
        openNote(items[active].note, { focus: true, remember: true });
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close({ restoreFocus: true });
      }
    });

    void refreshList();
    input.focus({ preventScroll: true });
  }

  function close({ restoreFocus = true } = {}) {
    if (!shown) return;
    unmountLeaf();
    shown = false;
    besidePath = null;
    pane.hidden = true;
    P.page.classList.remove('has-beside');
    syncUrl();
    if (restoreFocus && P.page.isConnected) {
      (P.leaf.querySelector('.sheet') || P.leaf).focus({ preventScroll: true });
    }
  }

  P.openBeside = (path = null, opts = {}) => {
    if (path) openNote(path, opts);
    else openChooser();
  };
  P.closeBeside = close;
  P.noteUrl = noteUrl;
  Object.defineProperty(P, 'besidePath', { get: () => besidePath, configurable: true });

  P.stop.push(() => {
    unmountLeaf();
    pane.remove();
  });

  if (initialPath) {
    openNote(initialPath, { focus: false, remember: false });
  }

  return {
    closeOne() {
      if (shown && choosing) {
        close({ restoreFocus: true });
        return true;
      }
      return false;
    },
  };
}

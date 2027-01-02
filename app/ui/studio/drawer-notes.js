// Book notes pane for the Studio left drawer: folder tree with lazy loading, pagination,
// single search field, and one-click folder connection when a book has no notes yet.
import { h } from '../reader/set.js';
import { on } from '../js/bus.js';
import { shape } from '../js/dom.js';
import { folderTier, isOldPaper } from './living.js';
import { parseLooseKey } from './loose-groups.js';

const PAGE_NOTES = 36;

export function chevron(down = false) {
  const s = shape('svg', { class: 'pp-chev', viewBox: '0 0 12 12', width: '11', height: '11', 'aria-hidden': 'true' });
  s.append(shape('path', {
    d: down ? 'M2.5 4.2L6 7.8L9.5 4.2' : 'M4.2 2.5L7.8 6L4.2 9.5',
    stroke: 'currentColor', 'stroke-width': '1.35', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', fill: 'none',
  }));
  return s;
}

// o: { api, msId, num(n), say(text), openNote(path), newNote(called), bringNotes, onCount(n), isOpen() }
export function makeDrawerNotes(o) {
  let gen = 0, dead = false, active = false;
  let loaded = false, loading = false, belongs = { folders: [] }, folders = [], total = 0;
  let allPool = null, poolLoading = false, query = '', searchLimit = 60, foldersLimit = 24;
  const openFolders = new Set(), folderNotes = new Map(), folderLoading = new Set(), folderLimit = new Map();

  const search = h('input', {
    type: 'search', class: 'pp-notes-find', placeholder: 'Find a note', 'aria-label': 'Find a note', autocomplete: 'off',
    oninput: () => {
      query = search.value;
      searchLimit = 60;
      if (query.trim() && !allPool && !poolLoading) loadPool();
      render();
    },
    onkeydown: (e) => {
      if (e.key === 'Enter') {
        const first = body.querySelector('.pp-note-row');
        if (first) { e.preventDefault(); first.click(); }
      }
    },
  });
  const body = h('div', { class: 'pp-notes-body' });
  const el = h('div', { class: 'pp-notes-pane', hidden: true }, h('div', { class: 'pp-notes-search' }, search), body);

  function relativeLabel(folderKey) {
    if (folderKey === '__old_paper__') return 'Archive';
    const loose = parseLooseKey(folderKey);
    if (loose) return loose.label;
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
        const loose = parseLooseKey(folder);
        const old = !loose && (folder === '__old_paper__' || isOldPaper(folder));
        return { key: folder, label: relativeLabel(folder), count: Number(c || 0), tier: loose ? 0 : old ? 2 : folderTier(folder, belongs.folders || []) };
      })
      .sort((a, b) => a.tier - b.tier || a.label.localeCompare(b.label, undefined, { numeric: true }));
  }

  async function loadSummary() {
    if (!o.api || !o.msId || loading) return;
    const cur = gen;
    loading = true;
    try {
      const res = await o.api('POST', '/api/studio/notes', { id: o.msId });
      if (dead || cur !== gen || !res) return;
      belongs = res.belongs || { folders: [] };
      folders = Array.isArray(res.folders) ? res.folders : [];
      total = Number(res.total || 0);
      loaded = true;
      o.onCount?.(total);
      if (total > 0 && openFolders.size === 0 && folders.length > 0) {
        const living = sortedFolders().filter((f) => f.tier < 2);
        if (total <= 20 && living.length <= 5 && living.some((f) => parseLooseKey(f.key))) {
          for (const f of living) { openFolders.add(f.key); loadFolder(f.key); }
        } else if (folders.length <= 4) {
          const firstLiving = living[0];
          if (firstLiving && firstLiving.count <= 40) { openFolders.add(firstLiving.key); loadFolder(firstLiving.key); }
        }
      } else {
        for (const k of [...openFolders]) if (!folderNotes.has(k)) loadFolder(k);
      }
      render();
    } catch { /* stay quiet if unreachable */ } finally {
      if (cur === gen) loading = false;
    }
  }

  async function loadFolder(key) {
    if (!o.api || !o.msId || folderLoading.has(key)) return;
    const cur = gen;
    folderLoading.add(key);
    try {
      const res = await o.api('POST', '/api/studio/notes', { id: o.msId, folder: key });
      if (dead || cur !== gen) return;
      if (res?.notes) folderNotes.set(key, res.notes);
    } catch { /* keep empty */ } finally {
      folderLoading.delete(key);
      if (!dead && cur === gen) render();
    }
  }

  async function loadPool() {
    if (!o.api || !o.msId || poolLoading) return;
    const cur = gen;
    poolLoading = true;
    try {
      const res = await o.api('POST', '/api/studio/notes', { id: o.msId, find: true });
      if (dead || cur !== gen) return;
      allPool = Array.isArray(res?.notes) ? res.notes : [];
    } catch {
      if (cur === gen) allPool = [];
    } finally {
      if (cur === gen) { poolLoading = false; if (!dead) render(); }
    }
  }

  async function connectFolder(folderName) {
    if (!o.api || !o.msId) return;
    const next = [...new Set([...(belongs.folders || []), folderName])];
    try {
      await o.api('PUT', `/api/manuscripts/${encodeURIComponent(o.msId)}/belongs`, { folders: next });
      if (dead) return;
      openFolders.clear();
      refresh();
    } catch {
      if (!dead) o.say('That folder could not be connected.');
    }
  }

  function render() {
    if (!active) return;
    const q = query.trim().toLowerCase();
    if (q) {
      if (poolLoading && !allPool) { body.replaceChildren(h('p', { class: 'pp-notes-empty' }, 'Looking…')); return; }
      const hits = (allPool || []).filter((n) => `${n.title || ''} ${n.folder || ''} ${n.opening || ''}`.toLowerCase().includes(q));
      if (!hits.length) {
        body.replaceChildren(
          h('p', { class: 'pp-notes-empty' }, 'No matching notes.'),
          h('div', { class: 'pp-notes-end' }, h('button', { type: 'button', onclick: () => o.newNote?.(query.trim()) }, `New note “${query.trim()}”`))
        );
        return;
      }
      const shown = hits.slice(0, searchLimit).map((n) => h('button', { type: 'button', class: 'pp-note-row', onclick: () => o.openNote?.(n.path) },
        h('span', { class: 'pp-note-name' }, n.title || n.path.split('/').pop().replace(/\.md$/i, '')),
        h('span', { class: 'pp-note-folder' }, relativeLabel(n.folder || ''))));
      if (hits.length > searchLimit) {
        shown.push(h('button', { type: 'button', class: 'pp-notes-more', onclick: () => { searchLimit += 60; render(); } }, `Show more (${o.num(hits.length - searchLimit)} left)`));
      }
      body.replaceChildren(...shown);
      return;
    }

    if (loaded && total === 0) {
      const blocks = [h('div', { class: 'pp-bring-box' },
        h('button', { type: 'button', class: 'pp-bring-act', onclick: () => o.newNote?.() }, 'New note'),
        o.bringNotes ? h('a', { class: 'pp-bring-act', href: o.bringNotes }, 'Bring in') : null)];
      if (folders.length > 0) {
        blocks.push(h('div', { class: 'pp-notes-sec' }, 'Folders in your archive'));
        for (const f of folders.slice(0, foldersLimit)) {
          blocks.push(h('button', { type: 'button', class: 'pp-folder pp-folder-pick', onclick: () => connectFolder(f.folder) },
            h('span', { class: 'pp-folder-name' }, f.folder), h('span', { class: 'pp-w' }, o.num(f.count))));
        }
        if (folders.length > foldersLimit) {
          blocks.push(h('button', { type: 'button', class: 'pp-notes-more', onclick: () => { foldersLimit += 24; render(); } }, `Show more (${o.num(folders.length - foldersLimit)} left)`));
        }
      }
      body.replaceChildren(...blocks);
      return;
    }

    const listEls = [];
    for (const f of sortedFolders()) {
      const isOpen = openFolders.has(f.key);
      listEls.push(h('button', {
        type: 'button', class: 'pp-folder' + (isOpen ? ' is-open' : '') + (f.tier === 2 ? ' is-archive' : ''), 'aria-expanded': String(isOpen),
        onclick: () => { if (openFolders.has(f.key)) openFolders.delete(f.key); else { openFolders.add(f.key); if (!folderNotes.has(f.key)) loadFolder(f.key); } render(); },
      }, chevron(isOpen), h('span', { class: 'pp-folder-name' }, f.label), h('span', { class: 'pp-w' }, o.num(f.count))));
      if (isOpen) {
        const items = folderNotes.get(f.key);
        if (!items) {
          listEls.push(h('div', { class: 'pp-folder-notes' }, h('span', { class: 'pp-notes-loading' }, 'Opening…')));
        } else {
          const lim = folderLimit.get(f.key) || PAGE_NOTES;
          const wrap = h('div', { class: 'pp-folder-notes' }, ...items.slice(0, lim).map((n) =>
            h('button', { type: 'button', class: 'pp-note-row', onclick: () => o.openNote?.(n.path) },
              h('span', { class: 'pp-note-name' }, n.title || n.path.split('/').pop().replace(/\.md$/i, '')))
          ));
          if (items.length > lim) {
            wrap.append(h('button', { type: 'button', class: 'pp-notes-more', onclick: () => { folderLimit.set(f.key, lim + PAGE_NOTES); render(); } }, `Show more (${o.num(items.length - lim)} left)`));
          }
          listEls.push(wrap);
        }
      }
    }
    listEls.push(h('div', { class: 'pp-notes-end' }, h('button', { type: 'button', onclick: () => o.newNote?.() }, 'New note')));
    body.replaceChildren(...listEls);
  }

  function refresh() {
    gen++; loaded = false; loading = false; allPool = null; poolLoading = false;
    folderNotes.clear(); folderLoading.clear();
    if (o.isOpen?.() && !dead) { loadSummary(); if (query.trim()) loadPool(); }
  }

  const stopNotes = on('notes:changed', () => refresh());

  return {
    el, search,
    ensure() { if (!loaded && !loading) loadSummary(); },
    show(focus = false) { active = true; el.hidden = false; if (!loaded && !loading) loadSummary(); if (query.trim() && !allPool && !poolLoading) loadPool(); render(); if (focus) search.focus({ preventScroll: true }); },
    hide() { active = false; el.hidden = true; },
    clearQuery() { if (!query) return false; query = ''; search.value = ''; render(); search.focus({ preventScroll: true }); return true; },
    refresh,
    destroy() { dead = true; stopNotes(); },
  };
}

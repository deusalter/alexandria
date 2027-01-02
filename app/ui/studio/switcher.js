// Shared Alt+P project switcher menu and Alt+T quick cross-project thought controller
// used by both Studio Home (home.js) and the Studio Dashboard (table.js).
import { enc } from '../js/address.js';
import { altKey } from '../js/commands.js';
import { h } from '../js/dom.js';
import { makeQuickThoughtBar } from './thought.js';
import { UNTITLED } from './basics.js';
import { lastWords } from './last-words.js';

export function projectHref(p, surface = 'home') {
  if (!p) return '#studio/projects';
  if (p.notesOnly && p.folder) return `#studio/folder/${enc(p.folder)}`;
  const id = p.chosenWorkId || p.id;
  return id ? `#studio/${id}/${surface}` : '#studio/projects';
}

export function makeStudioSwitcher({
  api,
  msId,
  getProjects,
  surface = 'table',
  onGo,
  onStatus,
  onThoughtKept,
  getTrigger, // the word or sign that opens the menu: it says whether the menu is open, and has the keyboard back after Esc
}) {
  let switcherOpen = false;
  let thoughtOpen = false;
  let quickBar = null;

  const menuEl = h('div', { class: 'tb-switcher-menu', hidden: true, role: 'menu', 'aria-label': 'Switch project' });
  const thoughtHost = h('div', { class: 'sh-quick-thought tb-quick-thought', hidden: true, 'aria-label': 'Note a thought' });

  function renderMenu() {
    const all = getProjects() || [];
    const cur = all.find((p) => p.works?.some((w) => w.id === msId)) || null;
    const siblings = (cur?.works || []).filter((w) => w.id !== msId);
    const others = all.filter((p) => p !== cur);
    const targets = [
      ...siblings.map((w) => ({ label: w.title || UNTITLED, words: lastWords(w, 46), href: `#studio/${w.id}/${surface}` })),
      ...others.map((p) => ({ label: p.title || UNTITLED, words: lastWords(p.leadWork, 46), href: projectHref(p, surface) })),
    ];
    // The projects scroll, and the words under them stay in reach however many there are.
    const list = targets.length ? h('div', { class: 'sh-works-list', role: 'none' },
      ...targets.map((t) => h('a', { class: 'sh-works-item', role: 'menuitem', href: t.href, onclick: () => closeSwitcher() }, h('span', { class: 'sh-works-name' }, t.label), t.words ? h('span', { class: 'sh-works-words' }, t.words) : null))) : null;
    const acts = h('div', { class: 'sh-works-acts', role: 'none' },
      others.length ? h('a', { class: 'sh-works-item sh-works-all', role: 'menuitem', href: '#studio/projects', onclick: () => closeSwitcher() }, 'All projects') : null,
      h('button', { type: 'button', class: 'sh-works-item sh-works-thought', role: 'menuitem', onclick: () => toggleThought(true) }, 'Note a thought'),
      h('a', { class: 'sh-works-item sh-works-new', role: 'menuitem', href: '#studio/new', onclick: () => closeSwitcher() }, 'New'),
      h('a', { class: 'sh-works-item sh-works-bring', role: 'menuitem', href: '#bring-in', onclick: () => closeSwitcher() }, 'Bring in')
    );
    menuEl.replaceChildren(...[list, acts].filter(Boolean)); // the element itself would write a null out as a word
    return targets.length > 0 || all.length > 0;
  }

  // The menu ends inside the window, also when the window gets shorter under it.
  function fit() {
    menuEl.style.maxHeight = Math.max(160, window.innerHeight - menuEl.getBoundingClientRect().top - 12) + 'px';
  }

  function closeSwitcher() {
    window.removeEventListener('resize', fit);
    switcherOpen = false;
    menuEl.hidden = true;
    getTrigger?.()?.setAttribute('aria-expanded', 'false');
  }

  function openSwitcher({ focusFirst = false } = {}) {
    renderMenu();
    switcherOpen = true;
    menuEl.hidden = false;
    getTrigger?.()?.setAttribute('aria-expanded', 'true');
    fit();
    window.addEventListener('resize', fit);
    if (focusFirst) menuEl.querySelector('.sh-works-item')?.focus();
    return true;
  }

  function toggleThought(open = !thoughtOpen) {
    const want = Boolean(open);
    if (want && thoughtOpen && quickBar) {
      closeSwitcher();
      quickBar.input.focus();
      return;
    }
    thoughtOpen = want;
    if (!thoughtOpen) {
      quickBar = null;
      thoughtHost.hidden = true;
      thoughtHost.replaceChildren();
      return;
    }
    closeSwitcher();
    const list = getProjects() || [];
    const other = list.find((p) => !p.works?.some((w) => w.id === msId));
    const bar = makeQuickThoughtBar({
      api,
      projects: list,
      defaultKey: other?.key || list[0]?.key || '',
      onClose: () => { if (quickBar === bar) toggleThought(false); },
      onKept: (res, target) => {
        if (res?.error) { if (quickBar === bar) onStatus?.(res.error); return; }
        if (quickBar === bar) toggleThought(false);
        onStatus?.(`Kept for ${target.title || UNTITLED}.`);
        onThoughtKept?.(res, target);
      },
    });
    quickBar = bar;
    thoughtHost.replaceChildren(bar.form);
    thoughtHost.hidden = false;
    bar.input.focus();
  }

  function syncProjects() {
    if (switcherOpen) renderMenu();
    quickBar?.setProjects(getProjects() || []);
  }

  function handleKey(e) {
    const k = altKey(e);
    if (k && !e.shiftKey) {
      if (k === 'p') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (switcherOpen) closeSwitcher();
        else if (!openSwitcher({ focusFirst: true })) onGo?.('#studio/projects');
        return true;
      }
      if (k === 't') {
        e.preventDefault();
        e.stopImmediatePropagation();
        toggleThought(!thoughtOpen);
        return true;
      }
    }
    if (!switcherOpen && e.key === 'ArrowDown' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.target === getTrigger?.()) {
      e.preventDefault();
      e.stopImmediatePropagation();
      openSwitcher({ focusFirst: true });
      return true;
    }
    if (switcherOpen && !e.ctrlKey && !e.metaKey && !e.altKey && /^(ArrowDown|ArrowUp|Home|End)$/.test(e.key) && (menuEl.contains(e.target) || e.target === getTrigger?.())) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const items = [...menuEl.querySelectorAll('[role="menuitem"]')], at = items.indexOf(e.target), last = items.length - 1;
      const to = e.key === 'Home' ? 0 : e.key === 'End' ? last : e.key === 'ArrowDown' ? (at < last ? at + 1 : 0) : at > 0 ? at - 1 : last;
      items[to]?.focus();
      return true;
    }
    if (e.key === 'Escape') {
      if (thoughtOpen) { e.preventDefault(); e.stopImmediatePropagation(); toggleThought(false); return true; }
      if (switcherOpen) { e.preventDefault(); e.stopImmediatePropagation(); closeSwitcher(); getTrigger?.()?.focus(); return true; }
    }
    return false;
  }

  function handleDocClick(e) {
    if (switcherOpen && !e.target?.closest?.('.tb-switcher-menu, .tb-switcher-wrap, .sh-works')) closeSwitcher();
  }

  return {
    menuEl,
    thoughtHost,
    isSwitcherOpen: () => switcherOpen,
    isThoughtOpen: () => thoughtOpen,
    openSwitcher,
    closeSwitcher,
    toggleThought,
    syncProjects,
    handleKey,
    handleDocClick,
  };
}

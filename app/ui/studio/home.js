// Notes-only projects retain their folder view until a manuscript is started.
import { dec, enc } from '../js/address.js';
import { altKey } from '../js/commands.js';
import { h, shape } from '../js/dom.js';
import { folderTier, isOldPaper } from './living.js';
import { classifyLooseNote, LOOSE_GROUP_LABELS } from './loose-groups.js';
import { planKeeper } from './plan-keeper.js';
import { projectHref } from './switcher.js';
import { makeQuickThoughtBar } from './thought.js';
import { UNTITLED } from './basics.js';
import { formatCitationText, getCachedSourcesIndex, loadSourcesIndex, replaceCitationsInText } from './cite-plain.js';
import { pieces, spoken } from './inline.js';

const num = (n) => Number(n || 0).toLocaleString('en');
const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;

function foldIcon(folded) {
  const s = shape('svg', { class: 'sh-fold-ic', viewBox: '0 0 12 12', width: '12', height: '12', 'aria-hidden': 'true' });
  s.append(
    shape('path', {
      d: folded ? 'M4 2.5L8 6L4 9.5' : 'M2.5 4L6 8L9.5 4',
      stroke: 'currentColor',
      'stroke-width': '1.3',
      fill: 'none',
    })
  );
  return s;
}

/** Strip light Markdown syntax for sheet excerpts without inventing words, keeping readable citations. */
function stripMarkdownInline(text) {
  return spoken(replaceCitationsInText(String(text || '')))
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Shorten text strictly on a word boundary so a word is never cut in the middle. */
function truncateOnWordBoundary(s, maxChars, { allowEmpty = false } = {}) {
  if (!s || maxChars <= 0) return '';
  if (s.length <= maxChars) return s;
  if (/\s/.test(s[maxChars])) return s.slice(0, maxChars).trim();
  const sp = s.lastIndexOf(' ', maxChars);
  if (sp > 0) return s.slice(0, sp).trim();
  return allowEmpty ? '' : s.split(/\s/, 1)[0];
}

function cleanExcerpt(text, maxChars = 220) {
  return truncateOnWordBoundary(stripMarkdownInline(text), maxChars);
}

function renderNoteInline(text, onWikiLink, open = false) {
  const frag = document.createDocumentFragment();
  const pushPlain = (s) => {
    const parts = s.split('\n');
    parts.forEach((part, idx) => {
      if (idx > 0) frag.append(h('br'));
      if (part) frag.append(document.createTextNode(part));
    });
  };
  let i = 0;
  for (const p of pieces(text, 0, [], { open })) {
    if (p.from < i) continue;
    if (p.from > i) pushPlain(text.slice(i, p.from));
    i = p.to;
    if (p.kind === 'esc') { pushPlain(text.slice(p.from + 1, p.to)); continue; }
    if (p.kind === 'note' || p.kind === 'ref') continue;
    if (p.kind === 'cite') { pushPlain(formatCitationText(p.text)); continue; }
    if (p.kind === 'link') {
      const inner = text.slice(p.from + p.a, p.to - p.b);
      if (text.startsWith('[[', p.from)) {
        frag.append(
          h('button', { type: 'button', class: 'sh-wikilink', onclick: () => onWikiLink(p.target.trim()) }, renderNoteInline(inner, onWikiLink, false))
        );
      } else {
        frag.append(renderNoteInline(inner, onWikiLink, false));
      }
      continue;
    }
    const inner = renderNoteInline(text.slice(p.from + p.a, p.to - p.b), onWikiLink, false);
    if (p.kind === 'both') frag.append(h('strong', null, h('em', null, inner)));
    else if (p.kind === 'sc') frag.append(h('span', { class: 'sc' }, inner));
    else {
      const tag = { em: 'em', strong: 'strong', u: 'u', mark: 'mark', strike: 's' }[p.kind];
      frag.append(tag ? h(tag, null, inner) : inner);
    }
  }
  if (i < text.length) pushPlain(text.slice(i));
  return frag;
}

/** Render light Markdown note body with clickable [[wikilinks]] and zero raw file paths. */
function renderNoteMarkdown(raw, onWikiLink) {
  const cleaned = String(raw || '')
    .replace(/\r\n?/g, '\n')
    .replace(/^---[ \t]*\n[\s\S]*?\n---[ \t]*(?:\n|$)/, '')
    .trim();
  if (!cleaned) return h('p', { class: 'sh-note-empty-body' }, '');
  const blocks = cleaned.split(/\n{2,}/).slice(0, 12);
  const frag = document.createDocumentFragment();
  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    if (/^#{1,4}[ \t]+/.test(trimmed)) {
      frag.append(h('h4', { class: 'sh-note-h' }, renderNoteInline(trimmed.replace(/^#{1,4}[ \t]+/, ''), onWikiLink, false)));
      continue;
    }
    const body = trimmed.split('\n').map((l) => l.replace(/^(?:>\s?)+/, '')).join('\n');
    frag.append(h('p', { class: 'sh-note-p' }, renderNoteInline(body, onWikiLink, true)));
  }
  return frag;
}

function drawWaitingCords() {
  const svg = shape('svg', {
    class: 'sh-waiting-cords',
    viewBox: '0 0 1200 180',
    preserveAspectRatio: 'none',
    'aria-hidden': 'true',
  });
  for (const y of [34, 62, 90, 118, 146]) {
    svg.append(
      shape('path', { class: 'sh-waiting-cord', d: `M24,${y} Q600,${y + 4} 1176,${y}` }),
      shape('circle', { class: 'sh-waiting-peg', cx: '24', cy: String(y), r: '2.2' }),
      shape('circle', { class: 'sh-waiting-peg', cx: '1176', cy: String(y), r: '2.2' })
    );
  }
  return svg;
}

export const hasUnsavedPlans = () => planKeeper.hasUnsaved();
export const settleUnsavedPlans = () => planKeeper.settle();

export function mountFolderHome(host, route, ctx) {
  const folder = dec(String(route.arg || '').replace(/^folder\//, '')).replace(/^\/+|\/+$/g, '');
  let dead = false, allArchiveNotes = [], studioProjects = [], expandedNotePath = null, noteQuery = '', findShown = 24, switcherOpen = false, creating = false;
  const noteBodyCache = new Map(), openFolders = new Set(), folderShown = new Map(), reads = new AbortController();
  const read = (url) => ctx.api('GET', url, null, { signal: reads.signal });
  const root = h('div', { class: 'page studio studio-home is-solo is-notes-only even', 'data-folder': folder });
  const headerEl = h('header', { class: 'sh-head' }), quickThoughtHost = h('div', { class: 'sh-quick-host', hidden: true });
  const undoBar = h('div', { class: 'sh-undo', role: 'status', 'aria-live': 'polite', hidden: true });
  const panoramaEl = h('section', { class: 'sh-panorama', 'aria-label': 'Thought' }), deskEl = h('section', { class: 'sh-desk sh-desk-folder', 'aria-label': 'Project notes' });
  root.append(headerEl, quickThoughtHost, undoBar, panoramaEl, deskEl);
  host.append(root);

  const folderNotes = () => allArchiveNotes.filter((n) => String(n.path || '').toLowerCase().startsWith(folder.toLowerCase() + '/'));
  const setStatus = (msg) => { undoBar.hidden = !msg; undoBar.replaceChildren(msg ? h('span', { class: 'sh-undo-msg' }, msg) : ''); if (msg) ctx.announce?.(msg); };

  async function beginWriting() {
    if (creating || !folder) return;
    creating = true;
    try {
      const created = await ctx.api('POST', '/api/manuscripts', { title: folder.split('/').pop() || UNTITLED, kind: 'novel' });
      const id = created?.manuscript?.id;
      if (!id) throw new Error('Could not start a work.');
      await ctx.api('PUT', `/api/manuscripts/${encodeURIComponent(id)}/belongs`, { folders: [folder], showFirst: false });
      await ctx.made?.();
      ctx.go(`#studio/${id}/01`);
    } catch (err) { creating = false; setStatus(err?.message || 'Could not start writing.'); }
  }

  function renderAll({ keepFindFocus = false } = {}) {
    const pool = folderNotes(), living = pool.filter((n) => !isOldPaper(n.path, [folder]));
    const newestLeaves = [...(living.length ? living : pool)]
      .sort((a, b) => Number(b.mtime_ms || 0) - Number(a.mtime_ms || 0))
      .slice(0, 3);
    const otherProj = studioProjects.filter((p) => !(p.notesOnly && p.folder?.toLowerCase() === folder.toLowerCase()));
    const menu = h('div', { class: 'sh-works-menu', hidden: !switcherOpen, role: 'menu' },
      ...otherProj.map((p) => h('a', { class: 'sh-works-item', role: 'menuitem', href: projectHref(p) }, p.title || UNTITLED)),
      h('a', { class: 'sh-works-item sh-works-all', role: 'menuitem', href: '#studio/projects' }, 'All projects'),
      h('button', { type: 'button', class: 'sh-works-item sh-works-thought', role: 'menuitem', onclick: () => openQuick(true) }, 'Note a thought'),
      h('a', { class: 'sh-works-item sh-works-new', role: 'menuitem', href: '#studio/new' }, 'New project'));
    const toggleBtn = h('button', {
      type: 'button', class: 'sh-works-btn sh-works-toggle', 'aria-expanded': String(switcherOpen), 'aria-haspopup': 'menu',
      onclick: (e) => { e.stopPropagation(); switcherOpen = !switcherOpen; menu.hidden = !switcherOpen; toggleBtn.setAttribute('aria-expanded', String(switcherOpen)); },
    }, otherProj.length > 2 ? 'All projects' : 'More');
    const worksEl = h('div', { class: 'sh-works' }, ...otherProj.slice(0, 1).map((p) => h('a', { class: 'sh-works-btn sh-proj-direct', href: projectHref(p) }, p.title || UNTITLED)), toggleBtn, menu);
    headerEl.replaceChildren(
      h('div', { class: 'sh-head-left' }, h('h1', { class: 'sh-work-title sh-folder-heading' }, folder.split('/').pop() || folder), worksEl),
      h('div', { class: 'sh-head-right' }, h('button', { type: 'button', class: 'sh-write-btn sh-continue-btn', onclick: beginWriting }, h('span', { class: 'sh-write-label' }, 'Begin a draft')))
    );
    panoramaEl.replaceChildren(h('div', { class: 'sh-solo-stage sh-leaves-stage' }, drawWaitingCords(),
      ...(newestLeaves.length
        ? newestLeaves.map((note, idx) => h('a', {
            class: `sh-col sh-chapter sh-solo-col form-thought${idx === 0 ? ' is-selected' : ''}`,
            href: '#human-memory/n/' + enc(note.path),
          },
            h('div', { class: 'sh-sheet form-thought sh-solo-sheet' },
              h('span', { class: 'sh-solo-pin', 'aria-hidden': 'true' }),
              h('div', { class: 'sh-sheet-title' }, note.title || UNTITLED),
              cleanExcerpt(note.opening || '', 190) ? h('div', { class: 'sh-sheet-body is-thought' }, cleanExcerpt(note.opening || '', 190)) : null)))
        : [h('div', { class: 'sh-col sh-chapter sh-solo-col is-selected form-thought', tabindex: '0' },
            h('div', { class: 'sh-sheet form-thought sh-solo-sheet' }, h('span', { class: 'sh-solo-pin', 'aria-hidden': 'true' })))])));

    const rulesMount = h('div', { class: 'sh-project-rules', 'data-project-rules': folder });
    const head = h('div', { class: 'sh-notes-head' }, h('h2', { class: 'sh-notes-head-title' }, `The notes of this project · ${num(pool.length)}`), h('a', { class: 'sh-notes-open', href: '#human-memory/f/' + enc(folder) }, 'In Notes'));
    const findInput = h('input', { type: 'search', class: 'sh-note-find', value: noteQuery, placeholder: 'Find a note', 'aria-label': 'Find a note', oninput: () => { noteQuery = findInput.value; findShown = 24; renderAll({ keepFindFocus: true }); } });
    const renderRow = (note) => {
      const isOpen = expandedNotePath === note.path, body = isOpen ? noteBodyCache.get(note.path) : null, ex = cleanExcerpt(note.opening || '', 150);
      return h('article', { class: 'sh-note-card' + (isOpen ? ' is-open' : '') },
        h('button', {
          type: 'button', class: 'sh-note-title', 'aria-expanded': String(isOpen),
          onclick: async () => {
            expandedNotePath = isOpen ? null : note.path; renderAll();
            if (!isOpen && !noteBodyCache.has(note.path)) {
              const r = await ctx.api('GET', '/api/notes/file?' + new URLSearchParams({ path: note.path })).catch(() => null);
              if (!dead && r?.note) {
                const bodyText = r.note.content || '';
                noteBodyCache.set(note.path, bodyText);
                if (bodyText.includes('@') && !getCachedSourcesIndex()?.size) {
                  loadSourcesIndex(ctx.api).then((idx) => { if (idx?.size && !dead && expandedNotePath === note.path) renderAll(); });
                }
                if (expandedNotePath === note.path) renderAll();
              }
            }
          },
        }, note.title || UNTITLED),
        isOpen
          ? h('div', { class: 'sh-note-full' }, body != null ? renderNoteMarkdown(body, async (target) => {
              const r = await ctx.api('GET', '/api/notes/resolve?' + new URLSearchParams({ target })).catch(() => null);
              if (dead) return;
              if (r?.resolvedPath) {
                const hash = target.includes('#') ? '?at=' + encodeURIComponent(target.slice(target.indexOf('#') + 1)) : '';
                ctx.go('#human-memory/n/' + enc(r.resolvedPath) + hash);
              } else if (r?.chapter?.id) {
                ctx.go('#studio/' + r.chapter.id);
              } else {
                setStatus(`No note is called ${target.split('#')[0].split('/').pop() || target}.`);
              }
            }) : h('p', { class: 'sh-note-p' }, ex), h('a', { class: 'sh-note-edit-link', href: '#human-memory/n/' + enc(note.path) }, 'Open in Notes'))
          : ex ? h('p', { class: 'sh-note-excerpt' }, ex) : null);
    };

    const q = noteQuery.trim().toLowerCase();
    let bodyNode = null;
    if (q) {
      const found = pool.filter((n) => String(n.title || '').toLowerCase().includes(q) || String(n.opening || '').toLowerCase().includes(q)).sort((a, b) => folderTier(a.path, [folder]) - folderTier(b.path, [folder]));
      bodyNode = found.length
        ? h(
            'div',
            { class: 'sh-notes-list' },
            ...found.slice(0, findShown).map(renderRow),
            found.length > findShown
              ? h('button', { type: 'button', class: 'sh-more-notes', onclick: () => { findShown += 48; renderAll(); } }, `${num(found.length - findShown)} more`)
              : null
          )
        : h('p', { class: 'sh-notes-none' }, 'Nothing matches.');
    } else {
      const groups = new Map(), oldNotes = [];
      const subNames = new Set();
      for (const note of pool) {
        if (isOldPaper(note.path, [folder])) continue;
        const relSub = String(note.folder || '').slice(folder.length + 1);
        if (relSub) subNames.add(relSub.toLowerCase());
      }
      for (const note of pool) {
        if (isOldPaper(note.path, [folder])) { oldNotes.push(note); continue; }
        const relSub = String(note.folder || '').slice(folder.length + 1);
        let key, label, tier;
        if (relSub) {
          key = relSub; label = relSub; tier = folderTier(note.folder, [folder]);
        } else {
          const kind = classifyLooseNote(note);
          if (kind) {
            const lbl = LOOSE_GROUP_LABELS[kind];
            key = subNames.has(lbl.toLowerCase()) ? lbl : `__loose__:${kind}`;
            label = lbl;
            tier = 0;
          } else {
            key = folder.split('/').pop();
            label = key;
            tier = 1;
          }
        }
        if (!groups.has(key)) groups.set(key, { key, label, tier, notes: [] });
        groups.get(key).notes.push(note);
      }
      const list = [...groups.values()].sort((a, b) => a.tier - b.tier || b.notes.length - a.notes.length || a.label.localeCompare(b.label));
      if (oldNotes.length) list.push({ key: '__old_paper__', label: 'Old paper', tier: 2, oldPaper: true, notes: oldNotes });
      bodyNode = h('ul', { class: 'sh-folder-lines' }, ...list.map((fg) => {
        const isOpen = openFolders.has(fg.key), lim = folderShown.get(fg.key) || 30;
        return h('li', { class: 'sh-folder-line-item' + (isOpen ? ' is-open' : '') + (fg.oldPaper ? ' is-old' : '') },
          h('button', { type: 'button', class: 'sh-folder-line', 'aria-expanded': String(isOpen), onclick: () => { if (isOpen) openFolders.delete(fg.key); else openFolders.add(fg.key); renderAll(); } },
            h('span', { class: 'sh-folder-left' }, foldIcon(!isOpen), h('span', { class: 'sh-folder-name' }, fg.label)), h('span', { class: 'sh-folder-count' }, num(fg.notes.length))),
          isOpen ? h('div', { class: 'sh-folder-contents' }, ...fg.notes.slice(0, lim).map(renderRow), fg.notes.length > lim ? h('button', { type: 'button', class: 'sh-more-notes', onclick: () => { folderShown.set(fg.key, lim + 60); renderAll(); } }, `${num(fg.notes.length - lim)} more`) : null) : null);
      }));
    }
    deskEl.replaceChildren(h('div', { class: 'sh-pane sh-pane-notes sh-folder-pane' }, h('div', { class: 'sh-notes-sticky' }, rulesMount, head, findInput), bodyNode));
    window.renderProjectRules?.(rulesMount, null, { folder, showEmpty: true });
    if (keepFindFocus) deskEl.querySelector('.sh-note-find')?.focus();
  }

  let activeQuickBar = null;
  function openQuick(open) {
    switcherOpen = false;
    const menu = headerEl.querySelector('.sh-works-menu');
    if (menu) menu.hidden = true;
    headerEl.querySelector('.sh-works-toggle')?.setAttribute('aria-expanded', 'false');
    if (!open) { activeQuickBar = null; quickThoughtHost.hidden = true; quickThoughtHost.replaceChildren(); return; }
    const bar = makeQuickThoughtBar({
      api: ctx.api, projects: studioProjects, defaultKey: studioProjects.find((p) => !p.notesOnly)?.key || studioProjects[0]?.key || '',
      onClose: () => { if (activeQuickBar === bar) openQuick(false); },
      onKept: (res, target) => {
        if (res?.error) { if (activeQuickBar === bar) setStatus(res.error); return; }
        if (activeQuickBar === bar) openQuick(false);
        setStatus(`Kept for ${target.title || UNTITLED}.`);
        load().catch(() => {});
      },
    });
    activeQuickBar = bar;
    quickThoughtHost.replaceChildren(bar.form); quickThoughtHost.hidden = false; bar.input.focus();
  }

  const onDocClick = (e) => { if (switcherOpen && !e.target?.closest?.('.sh-works')) { switcherOpen = false; renderAll(); } };
  const onKey = (e) => {
    if (dead || ctx.over?.(e)) return;
    if (altKey(e) === 'p' && !e.shiftKey) { e.preventDefault(); switcherOpen = !switcherOpen; renderAll(); if (switcherOpen) headerEl.querySelector('.sh-works-item')?.focus(); }
    else if (e.key === 'Escape' && switcherOpen) { e.preventDefault(); switcherOpen = false; renderAll(); headerEl.querySelector('.sh-works-toggle')?.focus(); }
  };
  document.addEventListener('click', onDocClick); document.addEventListener('keydown', onKey);

  async function load() {
    const [notesRes, projRes] = await Promise.all([read('/api/notes/list?limit=5000').catch(() => ({ notes: [] })), read('/api/studio/projects').catch(() => ({ projects: [] }))]);
    if (dead) return;
    allArchiveNotes = (notesRes?.notes || []).filter((n) => n.kind === 'markdown');
    studioProjects = projRes?.projects || [];
    renderAll();
    if (!getCachedSourcesIndex()?.size && folderNotes().some((n) => String(n.opening || '').includes('@'))) {
      loadSourcesIndex(ctx.api).then((idx) => { if (idx?.size && !dead) renderAll(); });
    }
  }

  const ready = load().catch(() => { if (!dead) root.replaceChildren(h('p', { class: 'desk-gone' }, 'This project folder could not be opened.')); });
  return {
    home: true, folder: true, id: null, ready,
    again() { if (!dead) renderAll(); },
    follow() { if (!dead) load().catch(() => {}); },
    focus() { headerEl.querySelector('.sh-write-btn')?.focus({ preventScroll: true }); },
    destroy() { dead = true; reads.abort(); document.removeEventListener('click', onDocClick); document.removeEventListener('keydown', onKey); root.remove(); },
  };
}

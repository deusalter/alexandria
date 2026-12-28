// A new, empty project: the blank page on the paper of the theme, with the left drawer open on
// Notes and Bring in (many people plan first). The first word on the sheet begins the piece.
import { runScopeHandlers, EditorView } from '../vendor/codemirror/view.js';
import { h } from '../reader/set.js';
import { shape } from '../js/dom.js';
import { fit } from '../reader/type.js';
import { kinds } from './begin.js';
import { letters, TYPE } from './letters.js';
import { nn } from './text.js';
import { capitals, fitOf } from '../js/script.js';

function chevron() {
  const s = shape('svg', { class: 'pp-chev', viewBox: '0 0 12 12', width: '11', height: '11', 'aria-hidden': 'true' });
  s.append(shape('path', {
    d: 'M2.5 4.2L6 7.8L9.5 4.2',
    stroke: 'currentColor',
    'stroke-width': '1.35',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    fill: 'none',
  }));
  return s;
}

function write(view, what) {
  if (typeof what !== 'string') { view.contentDOM.dispatchEvent(new ClipboardEvent('paste', { clipboardData: what, bubbles: true, cancelable: true })); return; }
  for (const c of what) {
    if (c === '\n' && runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'Enter' }), 'editor')) continue;
    const { from, to } = view.state.selection.main, typed = () => view.state.update({ changes: { from, to, insert: c }, selection: { anchor: from + c.length }, userEvent: 'input.type', scrollIntoView: true });
    if (!view.state.facet(EditorView.inputHandler).some((f) => f(view, from, to, c, typed))) view.dispatch(typed());
  }
}

const inText = (view) => view.dispatch({ selection: { anchor: view.state.doc.length } });
const WORDS = 'first.words', NONE = 'Untitled'; let handing = false;
const begins = (kept, ms) => !!kept && !handing && (kept.id ? kept.id === ms.id : ms.title === (kept.sent || kept.title.trim() || NONE)) && !(ms.chapters || []).some((c) => (c.rawText || '').trim());
export const awaited = (all, store) => { const kept = store.get(WORDS, null); return kept ? (all || []).find((ms) => begins(kept, ms)) : undefined; };
export function firstWords(view, ms, store, entitle) {
  const kept = store.get(WORDS, null), title = kept?.title.trim(); if (!view || !begins(kept, ms)) return;
  store.set(WORDS, null); if (title && title !== ms.title) entitle(title); inText(view); write(view, kept.text);
}

// o: { ctx, all, open(id) }
export function blankSheet(host, { ctx, all = [], open }) {
  let kind = 'novel', making = null, made = null, sent = null, going = null, under = null, dead = false, composing = false, hurry = null, at_once = false, before = [], shown = '';
  let drawerOpen = true, switching = false, tab = 'notes', noteQuery = '', archiveNotes = [], archiveFolders = [];

  const title = h('textarea', { rows: '1', class: 'blank-title', placeholder: 'Title', 'aria-label': 'Title', autocomplete: 'off', maxlength: '300' });
  const text = h('textarea', { class: 'blank-text', placeholder: 'Begin here', 'aria-label': 'Text', autocomplete: 'off', rows: '3' });
  const said = h('p', { class: 'begin-said', role: 'status' });
  const pick = kinds((id) => { kind = id; sized(); });

  // Quiet Plan card tucked above the title on the blank page too
  const planArea = h('textarea', { class: 'ch-plan-text', rows: '3', 'aria-label': 'Plan for chapter 1', placeholder: 'Notes for this chapter', autocomplete: 'off' });
  const planSheet = h('div', { class: 'ch-plan-sheet', hidden: true },
    h('div', { class: 'ch-plan-head' }, h('span', { class: 'ch-plan-title' }, 'Plan'), h('button', { type: 'button', class: 'ch-plan-fold', onclick: () => setPlanOpen(false) }, 'Fold')),
    planArea
  );
  const planTab = h('button', { type: 'button', class: 'ch-plan-tab', 'aria-expanded': 'false', onclick: () => setPlanOpen(planSheet.hidden) }, h('span', { class: 'ch-plan-label' }, 'Plan'));
  const planSlot = h('div', { class: 'ch-plan-slot' }, planTab, planSheet);
  function setPlanOpen(yes) {
    planSlot.classList.toggle('is-open', yes);
    planSheet.hidden = !yes;
    planTab.setAttribute('aria-expanded', String(yes));
    if (yes) planArea.focus({ preventScroll: true });
    else text.focus({ preventScroll: true });
  }

  const name = h('div', { class: 'cm-line ed-opening' }, title);
  const furniture = h('div', { class: 'furniture', 'aria-hidden': 'true' }), layer = h('div', { class: 'note-layer', 'aria-hidden': 'true' }), left = h('div', { class: 'margin left' }), col = h('div', { class: 'column', 'aria-hidden': 'true' }), right = h('div', { class: 'margin right' }), body = h('div', { class: 'reading-body desk-sides' }, layer, left, col, right);
  const page = h('div', { class: 'page reading studio writing-page even narrow blank-sheet' },
    h('div', { class: 'blank-paper', 'aria-hidden': 'true' }),
    furniture,
    h('div', { class: 'desk-run' },
      h('div', { class: 'cm-scroller' },
        h('div', { class: 'cm-content ed' }, planSlot, name, h('div', { class: 'cm-line' }, text), h('div', { class: 'blank-kind-row' }, pick, said)),
        body
      )
    )
  );

  // Left drawer: open on Notes and Bring in (with project switcher at the title)
  const bookTitleText = h('span', { class: 'pp-book-title' }, NONE);
  const titleBtn = h('button', {
    type: 'button',
    class: 'pp-book-switch',
    'aria-expanded': 'false',
    'aria-haspopup': 'listbox',
    onclick: () => setSwitching(!switching),
  }, bookTitleText, all.length ? chevron() : null);

  const switcher = h('div', { class: 'pp-projects', hidden: true, role: 'listbox', 'aria-label': 'Projects' });
  function renderSwitcher() {
    const items = all.map((m) =>
      h('button', {
        type: 'button',
        role: 'option',
        class: 'pp-proj-row',
        'aria-selected': 'false',
        onclick: () => ctx.go('#studio/' + m.id),
      }, h('span', { class: 'pp-proj-name' }, m.title || NONE), h('span', { class: 'pp-w' }, m.words ? Number(m.words).toLocaleString('en') : ''))
    );
    switcher.replaceChildren(...items);
  }
  function setSwitching(yes) {
    if (!all.length) return;
    switching = yes;
    switcher.hidden = !yes;
    titleBtn.setAttribute('aria-expanded', String(yes));
    titleBtn.classList.toggle('is-open', yes);
    if (yes) renderSwitcher();
  }

  const chaptersTab = h('button', { type: 'button', role: 'tab', class: 'pp-tab', 'aria-selected': 'false', onclick: () => setTab('chapters') }, 'Chapters');
  const notesTab = h('button', { type: 'button', role: 'tab', class: 'pp-tab', 'aria-selected': 'true', onclick: () => setTab('notes') }, 'Notes');
  const tabsBar = h('div', { class: 'pp-tabs', role: 'tablist' }, chaptersTab, notesTab);

  const chapPane = h('div', { class: 'pp-list', hidden: true },
    h('div', { class: 'pp-row chapter here', role: 'option', 'aria-selected': 'true' },
      h('span', { class: 'pp-n' }, '1'),
      h('span', { class: 'pp-t' }, h('span', { class: 'pp-ch-name' }, 'Chapter 1'))
    )
  );

  const noteSearch = h('input', {
    type: 'text',
    class: 'pp-find pp-notes-find',
    placeholder: 'Find a note',
    'aria-label': 'Find a note',
    autocomplete: 'off',
    oninput: () => { noteQuery = noteSearch.value; renderNotesPane(); },
  });
  const notesBody = h('div', { class: 'pp-notes-body' });
  const notesPane = h('div', { class: 'pp-notes-pane' }, h('div', { class: 'pp-notes-search' }, noteSearch), notesBody);

  const drawer = h('aside', { class: 'page-panel even desk-panel pp-toc', 'aria-label': 'Contents' },
    h('div', { class: 'pp-top pp-toc-top' }, h('div', { class: 'pp-toc-head' }, titleBtn), switcher, tabsBar),
    chapPane,
    notesPane
  );

  function setTab(next) {
    tab = next === 'chapters' ? 'chapters' : 'notes';
    chaptersTab.setAttribute('aria-selected', String(tab === 'chapters'));
    notesTab.setAttribute('aria-selected', String(tab === 'notes'));
    chapPane.hidden = tab !== 'chapters';
    notesPane.hidden = tab !== 'notes';
  }

  function renderNotesPane() {
    const q = noteQuery.trim().toLowerCase();
    if (q) {
      const hits = archiveNotes.filter((n) => `${n.title || ''} ${n.path || ''}`.toLowerCase().includes(q)).slice(0, 40);
      if (!hits.length) {
        notesBody.replaceChildren(h('p', { class: 'pp-notes-empty' }, 'No matching notes.'));
        return;
      }
      notesBody.replaceChildren(...hits.map((n) =>
        h('a', { class: 'pp-note-row', href: '#human-memory/n/' + n.path.split('/').map(encodeURIComponent).join('/') },
          h('span', { class: 'pp-note-name' }, n.title || n.path.split('/').pop().replace(/\.md$/i, '')),
          h('span', { class: 'pp-note-folder' }, n.folder || '')
        )
      ));
      return;
    }

    const blocks = [
      h('div', { class: 'pp-bring-box' },
        h('a', { class: 'pp-bring-act', href: '#human-memory/new' }, 'New note'),
        h('a', { class: 'pp-bring-act', href: '#human-memory/movein' }, 'Bring in notes'),
        ctx.bring ? h('a', { class: 'pp-bring-act', href: ctx.bring }, 'Bring in a draft') : null
      ),
    ];

    if (archiveFolders.length > 0) {
      blocks.push(h('div', { class: 'pp-notes-sec' }, 'In your archive'));
      for (const f of archiveFolders.slice(0, 16)) {
        blocks.push(
          h('a', { class: 'pp-folder pp-folder-pick', href: '#human-memory/f/' + encodeURIComponent(f.path || f.name) },
            h('span', { class: 'pp-folder-name' }, f.name || f.path),
            h('span', { class: 'pp-w' }, Number(f.notes || 0).toLocaleString('en'))
          )
        );
      }
    }
    notesBody.replaceChildren(...blocks);
  }

  renderNotesPane();
  ctx.api?.('GET', '/api/notes/tree').then((r) => {
    if (dead) return;
    archiveFolders = (Array.isArray(r?.children) ? r.children : [])
      .filter((c) => Number(c.notes || 0) > 0)
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    renderNotesPane();
  }).catch(() => {});
  ctx.api?.('GET', '/api/notes/list?limit=500').then((r) => {
    if (dead) return;
    archiveNotes = Array.isArray(r?.notes) ? r.notes : [];
    if (noteQuery.trim()) renderNotesPane();
  }).catch(() => {});

  const contentsBtn = h('button', {
    type: 'button',
    'aria-expanded': 'true',
    onclick: () => {
      drawerOpen = !drawerOpen;
      drawer.hidden = !drawerOpen;
      contentsBtn.setAttribute('aria-expanded', String(drawerOpen));
      dress();
    },
  }, 'Contents');
  const foot = h('div', { class: 'read-foot even' },
    h('div', { class: 'acts' }, contentsBtn),
    h('div', { class: 'middle' }, h('div', { class: 'read-place' }, h('bdi', { class: 'read-name' }, 'Chapter 1'))),
    h('div', { class: 'acts far' })
  );

  const root = h('div', { class: 'reading-host desk-host blank-table contents-open' }, h('h1', { class: 'sr-only' }, 'Studio'), drawer, page, foot);
  host.append(root);
  const kept = ctx.store.get(WORDS, null); if (kept) { title.value = kept.title || ''; text.value = kept.text || ''; }

  function dress() {
    if (!root.clientWidth) return;
    const { scale, write, line, wide } = letters(page, { ...TYPE, ...fit({ ...TYPE, ...ctx.store.get('type.studio', {}) }) }, ctx);
    const W = root.clientWidth;
    const panelW = Math.round(Math.min(340 * scale, Math.max(260 * scale, W * 0.24)));
    root.style.setProperty('--panel', panelW + 'px');
    drawer.style.width = panelW + 'px';
    const shift = drawerOpen && W >= 900 * scale;
    root.classList.toggle('contents-open', shift);
    const roomW = shift ? W - panelW : W;
    const edge = Math.round(24 * scale);
    const measure = Math.max(120, Math.min(wide, roomW - 2 * edge - 24));
    for (const [k, v] of Object.entries({ write, line, measure, gutter: Math.round(30 * scale), 'margin-w': 0 })) {
      for (const el of [root, page]) el.style.setProperty('--' + k, v + 'px');
    }
    if (document.activeElement !== title || !title.value) sized();
    tall();
    high();
    furniture.replaceChildren(); layer.replaceChildren();
    ctx.furniture?.({ page, furniture, body, col, left, right, layer, items: { left: [], right: [] }, notes: () => [], progress: 0, title: '', onProgress: null, onNotes: null });
  }

  const tall = () => { title.style.height = 'auto'; const one = parseFloat(getComputedStyle(title).lineHeight) || 1; title.style.height = Math.max(1, Math.floor(title.scrollHeight / one)) * one + 8 + 'px'; };
  function sized() { const t = title.value.trim() || (kind === 'essay' ? NONE : 'Chapter 1'); name.style.setProperty('--fit', fitOf(t)); name.toggleAttribute('data-capitals', capitals(t)['data-capitals'] !== null); tall(); }
  const high = () => { text.style.height = 'auto'; const allH = text.scrollHeight, room = root.getBoundingClientRect().bottom - text.getBoundingClientRect().top - 120; text.style.height = Math.min(allH, Math.max(room, 72)) + 'px'; text.style.overflowY = allH > room ? 'auto' : ''; };

  const keep = () => ctx.store.set(WORDS, title.value || text.value ? { title: title.value, text: text.value, ...(sent !== null && { sent: sent || NONE }), ...(made && { id: made.id }) } : null);
  const allParts = () => (text.value.startsWith(shown) ? [...before, text.value.slice(shown.length)] : [text.value, ...before.filter((x) => typeof x !== 'string' && !x.getData('text/plain'))]);
  const until = (el, what) => new Promise((done) => { hurry = () => { at_once = true; done(); }; el.addEventListener(what, () => setTimeout(done), { once: true }); });
  async function rested() { while (!dead && (composing || (!at_once && document.activeElement === title))) await (composing ? until(text, 'compositionend') : until(title, 'blur')); hurry = null; }
  const late = () => { const t = title.value.trim(); return t && t !== sent ? t : ''; };
  async function start() {
    said.textContent = ''; return going ||= (async () => {
      try {
        if (!made) { sent = title.value.trim(); keep(); made = (await (making = ctx.api('POST', '/api/manuscripts', { title: sent || NONE, kind }))).manuscript; if (!dead) keep(); }
        if (planArea.value.trim()) {
          await ctx.api('PUT', `/api/manuscripts/${encodeURIComponent(made.id)}/plans/1`, { plan: planArea.value.trim() }).catch(() => {});
        }
        await ctx.made?.(made); if (dead) return;
        root.classList.add('blank-over'); handing = true; under = open(made.id); await under.ready; if (dead) return;
        await rested(); if (!dead) handed();
      } catch (e) { handing = false; under?.destroy(); under = null; root.classList.remove('blank-over'); going = null; said.textContent = 'It could not be begun. ' + e.message; }
    })();
  }

  function handed() {
    const { view } = under, at = made.id + '/' + nn(1); if (!view) throw new Error('');
    dead = true; handing = false; off(); ctx.store.set(WORDS, null); root.classList.remove('blank-over'); root.classList.add('blank-gone'); root.setAttribute('inert', ''); ctx.became?.(under); inText(view); view.focus(); if (late()) under.entitle(late());
    const parts = allParts(), last = parts.at(-1), to = text.value.startsWith(shown) ? text.selectionStart - shown.length : -1;
    if (to < 0 || to >= last.length) for (const x of parts) write(view, x);
    else { for (const x of [...parts.slice(0, -1), last.slice(0, to)]) write(view, x); const { head } = view.state.selection.main; write(view, last.slice(to)); view.dispatch({ selection: { anchor: head } }); }
    ctx.store.set('last.studio', at); ctx.replace?.('#studio/' + at); setTimeout(() => root.remove(), 260);
  }

  text.addEventListener('compositionstart', () => { composing = true; }); text.addEventListener('compositionend', () => { composing = false; });
  text.addEventListener('input', () => { high(); keep(); if (text.value.trim()) start(); });
  title.addEventListener('input', () => {
    if (/[\r\n]/.test(title.value)) { const at = title.selectionStart; title.value = title.value.replace(/[\r\n]+/g, ' '); title.setSelectionRange(at, at); }
    bookTitleText.textContent = title.value.trim() || NONE;
    tall(); high(); keep();
  });
  title.addEventListener('blur', () => { sized(); high(); });
  text.addEventListener('paste', (e) => {
    const from = e.clipboardData, d = new DataTransfer(), was = text.value; if (!from || text.selectionStart < was.length || !was.startsWith(shown)) return;
    for (const t of from.types) if (t !== 'Files') d.setData(t, from.getData(t));
    for (const f of from.files) d.items.add(f);
    if (!d.items.length) return;
    e.preventDefault(); before.push(was.slice(shown.length), d); shown = text.value = was + from.getData('text/plain').replace(/[\r\n]+/g, '\n'); high(); keep(); start();
  });
  title.addEventListener('keydown', (e) => { if (e.isComposing) return; if (e.key === 'ArrowDown' || (e.key === 'Enter' && !e.ctrlKey && !e.metaKey)) { e.preventDefault(); e.stopPropagation(); text.focus(); if (e.key === 'Enter' && title.value.trim()) start(); } });
  text.addEventListener('keydown', (e) => { if (e.key === 'ArrowUp' && !text.value.slice(0, text.selectionStart).includes('\n') && !e.shiftKey) { e.preventDefault(); title.focus(); } });
  page.addEventListener('mousedown', (e) => { if (e.target.closest('input, textarea, button, a')) return; e.preventDefault(); text.focus(); });

  let was = ''; const ro = new ResizeObserver(() => { const now = root.clientWidth + ' ' + root.clientHeight; if (now !== was && root.clientWidth) { was = now; dress(); } }); ro.observe(root);
  const faces = () => { if (!dead) dress(); }, off = () => { ro.disconnect(); document.fonts?.removeEventListener('loadingdone', faces); }; document.fonts?.addEventListener('loadingdone', faces);

  return {
    beginning: true, ready: Promise.resolve(), key: () => false, id: null, show: () => false,
    again: () => requestAnimationFrame(() => { if (!dead) dress(); }), retune: dress, focus: () => text.focus(),
    save: () => { hurry?.(); return going ? going.then(() => under?.save?.()) : null; },
    follow() {},
    destroy() {
      if (dead) return under ? under.destroy() : null;
      dead = true; handing = false; off(); root.remove(); hurry?.();
      const last = text.value, t = late(); if (!going) return null;
      return making.then(async (r) => {
        made ||= r.manuscript;
        const closed = await under?.destroy(), its = '/api/manuscripts/' + encodeURIComponent(made.id), url = its + '/draft';
        if (t) await ctx.api('PATCH', its, { title: t });
        if (!last.trim()) return closed;
        const got = await ctx.api('GET', url), k = nn(got.manuscript.chapters[0]?.n ?? 1), rev = got.texts[k]?.rev;
        await ctx.api('PUT', url, { base: rev ? { [k]: rev } : {}, order: [{ n: Number(k), title: '' }], texts: { [k]: last.trim().replace(/\r\n?/g, '\n').replace(/\n+/g, '\n\n') + '\n' } });
        ctx.store.set(WORDS, null); await ctx.made?.(made); return true;
      }).catch(() => false);
    },
  };
}

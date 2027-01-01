// "Make it yours" — the one setup page after the Pharos sunrise:
//   - On this computer: real found Obsidian vaults, Calibre, Zotero, or book folders (never made-up names);
//     Obsidian opens the existing Move in page with its full folder & privacy choices. When nothing is found,
//     offers "Begin with ten books" beside "Another folder".
//   - Who may help: installed agents only, unticked by default (not installed agents do not appear).
//   - The look: six real live windows into the person's own shelf (or the ten free classics), 3 across x 2 rows;
//     clicking one changes the whole page immediately, and at night both the page and all six windows are night.
//   - One door: "Open your library", always visible at 1280x800 and 1920x1080.
import { goOnAdding } from '../adding.js';
import { A, AGENTS, agentName, api, refresh } from '../archive.js';
import { emit, on } from '../bus.js';
import { h } from '../dom.js';
import { comingBack } from '../no-agent.js';
import { toast } from '../pieces.js';
import { go } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { themes, turn, userSetTheme } from '../themes.js';
import { commitDefaultTaken, fetchAgents, setAgentTaken, takenIds } from '../yours.js';
import { bringTheTen, getTenProgress, onTenProgress } from '../places/classics.js';

const SIX_LOOKS = [
  { id: 'mordant', dayLight: 'day' },
  { id: 'legenda', dayLight: 'day' },
  { id: 'tacet', dayLight: 'day' },
  { id: 'zwischenraum', dayLight: 'night' },
  { id: 'proof', dayLight: 'day' },
  { id: 'lucubration', dayLight: 'night' },
];

const KIND_LABELS = { obsidian: 'Obsidian', calibre: 'Calibre', zotero: 'Zotero', books: 'Books' };

function previewUrl(look, isNight, hasBooks) {
  const light = isNight ? 'night' : look.dayLight;
  const route = hasBooks ? '#library' : '#library/classics';
  return `index.html?preview=1&nohint&nav=top&theme=${encodeURIComponent(look.id)}&light=${encodeURIComponent(light)}${route}`;
}

let stopPendingBring = null;

function distinctLabels(list) {
  const byKey = new Map();
  list.forEach((s, idx) => { const k = `${s.kind || ''}:${s.name}`; (byKey.get(k) || byKey.set(k, []).get(k)).push(idx); });
  const out = list.map((s) => s.name);
  for (const idxs of byKey.values()) {
    if (idxs.length < 2) continue;
    const segs = idxs.map((i) => String(list[i].path || '').replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean));
    const maxD = Math.max(...segs.map((a) => a.length));
    for (let d = 2; d <= maxD; d++) {
      const cand = segs.map((a) => a.slice(-d).join(' / '));
      if (new Set(cand).size === cand.length || d === maxD) { idxs.forEach((i, n) => { out[i] = cand[n] || list[i].name; }); break; }
    }
  }
  return out;
}

export function mountPharosSetup(host, { warm = false, onBack, onOpenLibrary, onBringIn } = {}) {
  const hasBooks = () => (A.works || []).some((w) => !w.guide) || (A.manuscripts || []).length > 0;
  const sourcesBox = h('div', { class: 'ph-sources' });
  const agentsBox = h('div', { class: 'ph-agents' });
  const agentsBand = h('div', { class: 'ph-band', hidden: true },
    h('div', { class: 'ph-band-label' }, 'Who may help'),
    agentsBox,
  );
  const looksGrid = h('div', { class: 'ph-looks', role: 'radiogroup', 'aria-label': 'The look' });

  let agentList = null;
  let leavingForImport = false;
  const openBtn = h('button', {
    type: 'button', class: 'primary ph-open-lib',
    onclick: () => { commitDefaultTaken(agentList); if (onOpenLibrary) onOpenLibrary(); else go('#library', { replace: true }); },
  }, 'Open your library');

  const head = h('div', { class: 'ph-setup-head' },
    h('h1', null, 'Make it yours'),
  );
  const foot = h('div', { class: 'ph-setup-foot' },
    onBack ? h('button', { type: 'button', class: 'ph-back-setup', 'aria-label': 'Back to sunrise', onclick: onBack }, '← Sunrise') : null,
    openBtn,
  );
  const page = h('section', { class: 'ph-setup', 'aria-label': 'Make it yours' },
    head,
    h('div', { class: 'ph-band' }, h('div', { class: 'ph-band-label' }, 'On this computer'), sourcesBox),
    agentsBand,
    h('div', { class: 'ph-band ph-band-looks' },
      h('div', { class: 'ph-band-label ph-looks-label' },
        h('span', null, 'The look'),
        h('a', { class: 'ph-looks-more', href: '#settings/look', onclick: () => { leavingForImport = true; } }, 'More'),
      ),
      looksGrid,
    ),
    foot,
  );
  if (warm) {
    page.inert = true;
    page.setAttribute('aria-hidden', 'true');
  }
  host.append(page);

  // ---- Band 1: On this computer (real discovered sources + always-offered ten starter books) ----
  let discovered = [];
  let showAllSources = false;
  const initTen = getTenProgress();
  let broughtTen = null;
  let bringingTen = initTen.running;
  let allStartersHere = false;
  let tenBtnEl = null;
  let tenProgress = initTen.running ? (initTen.done ? `${initTen.done} of ${initTen.total}\u2026` : 'Bringing them in\u2026') : '';

  const offTen = onTenProgress((st) => {
    bringingTen = st.running;
    tenProgress = st.running ? (st.done ? `${st.done} of ${st.total}\u2026` : 'Bringing them in\u2026') : '';
    if (!page.isConnected) return;
    if (st.running) {
      if (tenBtnEl) { tenBtnEl.disabled = true; tenBtnEl.textContent = tenProgress; }
      return;
    }
    if (st.total > 0 && st.done >= st.total && !st.missed) {
      allStartersHere = true;
      broughtTen = st.titles.length ? st.titles : null;
      renderSources(discovered);
      syncWindows();
      const active = document.activeElement;
      if (!active || active === document.body || active.tagName === 'IFRAME' || !page.contains(active)) {
        const next = page.querySelector('.ph-ag-toggle, .ph-win[tabindex="0"], .ph-open-lib') || openBtn;
        next.focus({ preventScroll: true });
      }
    } else if (tenBtnEl) {
      tenBtnEl.disabled = false;
      tenBtnEl.textContent = 'Bring them in';
    }
  });

  const bringTenBooks = async (btn) => {
    if (bringingTen || !btn || btn.disabled) return;
    bringingTen = true;
    tenProgress = 'Bringing them in\u2026';
    if (tenBtnEl) { tenBtnEl.disabled = true; tenBtnEl.textContent = tenProgress; }
    try {
      await bringTheTen({ onComplete: () => { if (onBringIn) onBringIn(); } });
    } catch (e) {
      bringingTen = false;
      tenProgress = '';
      if (page.isConnected && tenBtnEl) {
        tenBtnEl.disabled = false;
        tenBtnEl.textContent = 'Bring them in';
      }
      toast(e?.message || 'Could not bring in the ten books.', 6000);
    }
  };
  const bringSource = async (src, btn) => {
    if (src.kind === 'obsidian') {
      leavingForImport = true;
      store.set('movein.path', src.path);
      try { sessionStorage.setItem('movein.auto', src.path); } catch {}
      go('#human-memory/movein');
      return;
    }
    if (src.kind === 'calibre') {
      leavingForImport = true;
      store.set('calibre.folder', src.path);
      go('#library/calibre');
      return;
    }
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    const prev = btn.textContent;
    btn.textContent = 'Bringing in…';
    try {
      const res = await api('POST', '/api/import/found/bring', { kind: src.kind, path: src.path });
      const syncDone = (res?.sources?.imported?.length || 0) + (res?.sources?.completed?.length || 0) > 0;
      const queuedIds = new Set((res?.items || []).map((x) => x.id).filter(Boolean));
      if (syncDone) {
        emit('import:kept');
        if (onBringIn) onBringIn();
      } else if (queuedIds.size && onBringIn) {
        stopPendingBring?.();
        const offDone = on('import:done', (item) => {
          if (!queuedIds.has(item?.id)) return;
          offDone(); stopPendingBring = null; onBringIn();
        });
        stopPendingBring = offDone;
      }
      if (queuedIds.size) goOnAdding();
      if (!page.isConnected) return;
      leavingForImport = true;
      go(queuedIds.size ? '#library' : '#sources', { replace: true });
    } catch (e) {
      if (page.isConnected) {
        btn.disabled = false;
        btn.textContent = prev;
        toast(e?.message || 'Could not bring in this folder.', 6000);
      }
    }
  };

  const renderSources = (list) => {
    discovered = Array.isArray(list) ? list.filter((s) => s && s.name && s.path) : [];
    const labels = distinctLabels(discovered);
    sourcesBox.replaceChildren();
    tenBtnEl = null;
    const visible = showAllSources ? discovered : discovered.slice(0, 3);
    if (visible.length) {
      const listEl = h('div', { class: showAllSources ? 'ph-sources-list is-open' : 'ph-sources-list' });
      visible.forEach((src, i) => {
        const bringBtn = h('button', { type: 'button', class: 'ph-bring' }, 'Bring in');
        bringBtn.onclick = () => bringSource(src, bringBtn);
        listEl.append(h('div', { class: 'ph-source-row' },
          h('div', { class: 'ph-source-meta' },
            h('span', { class: 'ph-source-name' }, labels[i]),
            h('span', { class: 'ph-source-kind' }, KIND_LABELS[src.kind] || src.kind || ''),
          ),
          bringBtn,
        ));
      });
      sourcesBox.append(listEl);
    }
    if (broughtTen?.length) {
      sourcesBox.append(h('div', { class: 'ph-source-row ph-ten-done' },
        h('div', { class: 'ph-source-meta' },
          h('span', { class: 'ph-source-name' }, `${broughtTen.length} books in your library`),
          h('span', { class: 'ph-ten-shown' }, broughtTen.join(' \u00b7 ')),
        ),
      ));
    } else if (!allStartersHere) {
      const tenBtn = h('button', { type: 'button', class: 'ph-bring', disabled: bringingTen }, bringingTen ? (tenProgress || 'Bringing them in\u2026') : 'Bring them in');
      tenBtn.onclick = () => bringTenBooks(tenBtn);
      tenBtnEl = tenBtn;
      sourcesBox.append(h('div', { class: 'ph-source-row ph-ten-row' },
        h('div', { class: 'ph-source-meta' }, h('span', { class: 'ph-source-name' }, 'Begin with ten books')),
        tenBtn,
      ));
    }
    const extra = discovered.length - 3;
    sourcesBox.append(h('div', { class: 'ph-source-row ph-source-other' },
      extra > 0 ? h('button', {
        type: 'button', class: 'ph-other ph-more-sources',
        onclick: () => { showAllSources = !showAllSources; renderSources(discovered); },
      }, showAllSources ? 'Show fewer' : `Show ${extra} more`) : null,
      h('button', { type: 'button', class: 'ph-other', onclick: () => { leavingForImport = true; go('#human-memory/movein'); } }, 'Another folder'),
      h('button', { type: 'button', class: 'ph-other', onclick: () => { leavingForImport = true; go('#settings/backup'); } }, 'You have a backup'),
    ));
  };

  renderSources([]);
  api('GET', '/api/starters').then((res) => {
    if (!page.isConnected) return;
    const books = Array.isArray(res?.books) ? res.books : [];
    if (books.length && books.every((b) => b.workId)) {
      allStartersHere = true;
      renderSources(discovered);
    }
  }).catch(() => {});
  const flattenFound = (res) => {
    if (!res) return [];
    if (Array.isArray(res)) return res;
    if (Array.isArray(res.sources)) return res.sources;
    const out = [];
    for (const kind of ['obsidian', 'calibre', 'zotero', 'books']) {
      for (const item of Array.isArray(res[kind]) ? res[kind] : []) {
        out.push({ ...item, kind: item.kind || kind });
      }
    }
    return out;
  };
  api('GET', '/api/import/found').then((res) => {
    if (!page.isConnected) return;
    const found = flattenFound(res);
    if (found.length) renderSources(found);
  }).catch(() => {
    // Fallback to existing Calibre discovery endpoint when /api/import/found (#1358) is not yet mounted.
    api('GET', '/api/import/calibre/where').then((cal) => {
      const folder = cal?.folder || cal?.path;
      if (!page.isConnected || !folder) return;
      renderSources([{ kind: 'calibre', name: 'Calibre Library', path: folder }]);
    }).catch(() => {});
  });

  // ---- Band 2: Who may help (installed agents only, taken by default; one quiet line for the rest) ----
  const drawAgents = (list) => {
    agentList = list;
    agentsBand.hidden = false;
    const taken = new Set(takenIds(list));
    const installed = [];
    const missing = [];
    for (const id of AGENTS) {
      const a = list.find((x) => x.id === id) || { id, installed: false, signedIn: false };
      if (a.installed) installed.push(a);
      else missing.push(id);
    }
    const items = installed.map((a) => {
      const id = a.id;
      const onNow = taken.has(id);
      const btn = h('button', {
        type: 'button',
        class: 'ph-ag-toggle',
        'data-agent': id,
        'aria-pressed': String(onNow),
        onclick: () => {
          setAgentTaken(id, btn.getAttribute('aria-pressed') !== 'true', list);
          drawAgents(list);
          agentsBox.querySelector(`.ph-ag-toggle[data-agent="${id}"]`)?.focus({ preventScroll: true });
        },
      }, h('span', { class: 'ph-ag-mark', 'aria-hidden': 'true' }), agentName(id));
      return h('span', { class: 'ph-agent ph-ag-item', 'data-agent': id },
        btn,
        a.signedIn === false ? h('span', { class: 'ph-ag-state' }, 'Not signed in') : null,
      );
    });
    if (missing.length) {
      const names = missing.map(agentName).join(', ');
      const restText = installed.length
        ? `${names} not installed \u00b7 `
        : 'No agents installed yet \u00b7 ';
      items.push(h('span', { class: 'ph-ag-rest' },
        restText,
        h('a', { href: '#settings/agents', onclick: () => { leavingForImport = true; } }, 'Settings'),
      ));
    }
    agentsBox.replaceChildren(...items);
  };
  const loadAgents = (force = false) => fetchAgents({ force }).then((list) => {
    if (page.isConnected) drawAgents(list);
  }).catch(() => { agentsBand.hidden = true; });
  loadAgents(false);
  const offBack = comingBack(() => {
    if (page.isConnected && agentList?.some((a) => !a.installed)) loadAgents(true);
  });

  // ---- Band 3: Six real live windows into the person's shelf or the ten classics ----
  const frames = [];
  let paintGen = 0;
  let revealTimer = 0;
  const syncWindowScale = () => {
    const fw = 1280, fh = 740;
    for (const { view, frame } of frames) {
      const w = view.clientWidth;
      const h = view.clientHeight;
      if (w > 0 && h > 0) {
        const s = Math.min(w / fw, h / fh);
        const ox = Math.max(0, (w - fw * s) / 2);
        const oy = Math.max(0, (h - fh * s) / 2);
        frame.style.width = `${fw}px`;
        frame.style.height = `${fh}px`;
        frame.style.transform = `translate(${ox.toFixed(1)}px, ${oy.toFixed(1)}px) scale(${s.toFixed(4)})`;
      } else if (w > 0) {
        frame.style.transform = `scale(${(w / fw).toFixed(4)})`;
      }
    }
  };
  const checkAllPainted = (gen) => {
    if (gen !== paintGen || !page.isConnected) return;
    if (frames.every((f) => f.painted)) {
      clearTimeout(revealTimer);
      looksGrid.classList.add('is-ready');
    }
  };
  const watchTilePaint = (item, url, gen) => {
    const finish = () => {
      if (gen !== paintGen || item.frame.dataset.src !== url || !page.isConnected) return;
      item.painted = true;
      item.view.classList.remove('is-painting');
      checkAllPainted(gen);
    };
    const inspect = () => {
      if (gen !== paintGen || item.frame.dataset.src !== url || !page.isConnected) return;
      try {
        const doc = item.frame.contentDocument;
        const win = item.frame.contentWindow;
        if (!doc || doc.readyState !== 'complete') { requestAnimationFrame(inspect); return; }
        const themeReady = doc.documentElement?.dataset?.theme === item.look.id;
        const shelf = doc.querySelector('.page.library .shelf');
        const books = shelf ? [...shelf.querySelectorAll('[role="option"], [id^="book-"], .ten > *')] : [];
        const hasVisibleBook = books.some((el) => el.getBoundingClientRect().width > 0);
        const canvases = shelf ? [...shelf.querySelectorAll('canvas')] : [];
        const canvasesReady = canvases.every((c) => c.width > 0 && c.height > 0);
        if (themeReady && hasVisibleBook && canvasesReady) {
          Promise.resolve(doc.fonts?.ready).catch(() => {}).then(() => {
            if (!win || gen !== paintGen) return;
            win.requestAnimationFrame(() => win.requestAnimationFrame(finish));
          });
          return;
        }
      } catch {
        finish();
        return;
      }
      requestAnimationFrame(inspect);
    };
    item.frame.onload = () => inspect();
    inspect();
  };
  const syncWindows = () => {
    const isNight = state.light === 'night';
    const own = hasBooks();
    let changed = false;
    let anySelected = false;
    for (const item of frames) {
      const onNow = state.theme === item.look.id;
      if (onNow) anySelected = true;
      item.btn.setAttribute('aria-checked', String(onNow));
      item.btn.classList.toggle('is-on', onNow);
      item.btn.tabIndex = onNow ? 0 : -1;
      item.view.dataset.light = isNight ? 'night' : item.look.dayLight;
      const url = previewUrl(item.look, isNight, own);
      if (item.frame.dataset.src !== url) changed = true;
    }
    if (!anySelected && frames[0]) frames[0].btn.tabIndex = 0;
    if (changed) {
      const gen = ++paintGen;
      clearTimeout(revealTimer);
      looksGrid.classList.remove('is-ready');
      for (const item of frames) {
        const url = previewUrl(item.look, isNight, own);
        if (item.frame.dataset.src !== url) {
          item.painted = false;
          item.view.classList.add('is-painting');
          item.frame.dataset.src = url;
          item.frame.src = url;
          watchTilePaint(item, url, gen);
        }
      }
      revealTimer = setTimeout(() => {
        if (gen !== paintGen || !page.isConnected) return;
        for (const item of frames) { item.painted = true; item.view.classList.remove('is-painting'); }
        looksGrid.classList.add('is-ready');
      }, 4000);
    }
    syncWindowScale();
  };

  SIX_LOOKS.forEach((look, idx) => {
    const name = themes[look.id]?.name || look.id;
    const frame = h('iframe', {
      class: 'ph-win-frame', title: name, tabindex: '-1', 'aria-hidden': 'true', loading: 'eager',
    });
    const view = h('div', { class: 'ph-win-view is-painting', 'data-look': look.id, 'data-light': look.dayLight }, frame);
    const btn = h('button', {
      type: 'button', class: 'ph-win', role: 'radio', 'aria-checked': 'false', tabindex: idx === 0 ? '0' : '-1', 'data-theme-id': look.id,
      onclick: () => userSetTheme(look.id, { quiet: true, show: turn }),
    }, view, h('span', { class: 'ph-win-name' }, name));
    looksGrid.append(btn);
    frames.push({ look, btn, view, frame, painted: false });
  });

  looksGrid.addEventListener('keydown', (e) => {
    const cur = frames.findIndex((f) => f.btn === e.target);
    if (cur < 0) return;
    const cols = window.innerWidth <= 760 ? 2 : 3;
    let next = -1;
    if (e.key === 'ArrowRight') next = (cur + 1) % frames.length;
    else if (e.key === 'ArrowLeft') next = (cur - 1 + frames.length) % frames.length;
    else if (e.key === 'ArrowDown') next = (cur + cols) % frames.length;
    else if (e.key === 'ArrowUp') next = (cur - cols + frames.length) % frames.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = frames.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const picked = frames[next];
    userSetTheme(picked.look.id, { quiet: true, show: turn });
    picked.btn.focus({ preventScroll: true });
  });

  syncWindows();
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(syncWindowScale) : null;
  ro?.observe(looksGrid);
  const offTheme = on('theme', syncWindows);

  const initialFocus = () => page.querySelector('.ph-bring, .ph-other, .ph-ag-toggle, .ph-win[tabindex="0"], .ph-open-lib') || openBtn;

  return {
    focus: initialFocus,
    activate() {
      page.inert = false;
      page.removeAttribute('aria-hidden');
      syncWindows();
      requestAnimationFrame(() => syncWindowScale());
    },
    commitDefaults: () => commitDefaultTaken(agentList),
    get leavingForImport() { return leavingForImport; },
    destroy() {
      paintGen++;
      clearTimeout(revealTimer);
      offTen();
      offBack();
      offTheme();
      ro?.disconnect();
      page.remove();
    },
  };
}

// "Make it yours" — the one setup page after the Pharos sunrise:
//   - On this computer: real found Obsidian vaults, Calibre, Zotero, or book folders (never made-up names);
//     Obsidian opens the existing Move in page with its full folder & privacy choices. When nothing is found,
//     offers "Begin with ten books" beside "Another folder".
//   - Who may help: installed agents only, unticked by default (not installed agents do not appear).
//   - The look: six real live windows into the person's own shelf (or the ten free classics), 3 across x 2 rows;
//     clicking one changes the whole page immediately, and at night both the page and all six windows are night.
//   - One door: "Open your library", always visible at 1280x800 and 1920x1080.
import { goOnAdding } from '../adding.js';
import { A, AGENTS, agentName, api } from '../archive.js';
import { emit, on } from '../bus.js';
import { h } from '../dom.js';
import { comingBack, getIt } from '../no-agent.js';
import { toast } from '../pieces.js';
import { go } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { themes, turn, userSetTheme } from '../themes.js';
import { commitDefaultTaken, fetchAgents, setAgentTaken, takenIds } from '../yours.js';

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
  return `index.html?preview=1&nohint&theme=${encodeURIComponent(look.id)}&light=${encodeURIComponent(light)}${route}`;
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

export function mountPharosSetup(host, { onOpenLibrary, onBringIn } = {}) {
  const hasBooks = () => (A.works || []).some((w) => !w.guide) || (A.manuscripts || []).length > 0;
  const sourcesBox = h('div', { class: 'ph-sources' });
  const agentsBox = h('div', { class: 'ph-agents' });
  const agentsBand = h('div', { class: 'ph-band', hidden: true },
    h('div', { class: 'ph-band-label' }, 'Who may help'),
    agentsBox,
  );
  const looksGrid = h('div', { class: 'ph-looks', role: 'radiogroup', 'aria-label': 'The look' });

  let agentList = null;
  const openBtn = h('button', {
    type: 'button', class: 'primary ph-open-lib',
    onclick: () => { commitDefaultTaken(agentList); if (onOpenLibrary) onOpenLibrary(); else go('#library', { replace: true }); },
  }, 'Open your library');

  const page = h('section', { class: 'ph-setup', 'aria-label': 'Make it yours' },
    h('h1', null, 'Make it yours'),
    h('div', { class: 'ph-band' }, h('div', { class: 'ph-band-label' }, 'On this computer'), sourcesBox),
    agentsBand,
    h('div', { class: 'ph-band ph-band-looks' }, h('div', { class: 'ph-band-label' }, 'The look'), looksGrid),
    h('div', { class: 'ph-setup-foot' }, openBtn),
  );
  host.append(page);

  // ---- Band 1: On this computer (real discovered sources only) ----
  let discovered = [];
  let showAllSources = false;
  const bringSource = async (src, btn) => {
    if (src.kind === 'obsidian') {
      store.set('movein.path', src.path);
      try { sessionStorage.setItem('movein.auto', src.path); } catch {}
      go('#human-memory/movein');
      return;
    }
    if (src.kind === 'calibre') {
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
    } else {
      sourcesBox.append(h('div', { class: 'ph-source-row' },
        h('div', { class: 'ph-source-meta' }, h('span', { class: 'ph-source-name' }, 'Begin with ten books')),
        h('button', { type: 'button', class: 'ph-bring', onclick: () => go('#library/classics') }, 'Bring them in'),
      ));
    }
    const extra = discovered.length - 3;
    sourcesBox.append(h('div', { class: 'ph-source-row ph-source-other' },
      extra > 0 ? h('button', {
        type: 'button', class: 'ph-other ph-more-sources',
        onclick: () => { showAllSources = !showAllSources; renderSources(discovered); },
      }, showAllSources ? 'Show fewer' : `Show ${extra} more`) : null,
      h('button', { type: 'button', class: 'ph-other', onclick: () => go('#human-memory/movein') }, 'Another folder'),
    ));
  };

  renderSources([]);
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

  // ---- Band 2: Who may help (found & signed-in taken already; one press to take or leave; missing says so with Get it) ----
  const drawAgents = (list) => {
    agentList = list;
    agentsBand.hidden = false;
    const taken = new Set(takenIds(list));
    agentsBox.replaceChildren(...AGENTS.map((id) => {
      const a = list.find((x) => x.id === id) || { id, installed: false, signedIn: false };
      if (!a.installed) {
        return h('span', { class: 'ph-agent ph-ag-missing', 'data-agent': id },
          h('span', { class: 'ph-ag-name', 'data-agent': id }, agentName(id)),
          h('span', { class: 'ph-ag-state' }, '· Not installed'),
          getIt(id),
        );
      }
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
    }));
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
  const syncWindowScale = () => {
    for (const { view, frame } of frames) {
      const w = view.clientWidth;
      if (w > 0) frame.style.transform = `scale(${(w / 1280).toFixed(4)})`;
    }
  };
  const syncWindows = () => {
    const isNight = state.light === 'night';
    const own = hasBooks();
    for (const item of frames) {
      const onNow = state.theme === item.look.id;
      item.btn.setAttribute('aria-checked', String(onNow));
      item.btn.classList.toggle('is-on', onNow);
      const url = previewUrl(item.look, isNight, own);
      if (item.frame.dataset.src !== url) {
        item.frame.dataset.src = url;
        item.frame.src = url;
      }
    }
    syncWindowScale();
  };

  SIX_LOOKS.forEach((look) => {
    const name = themes[look.id]?.name || look.id;
    const frame = h('iframe', {
      class: 'ph-win-frame', title: name, tabindex: '-1', 'aria-hidden': 'true', loading: 'eager',
    });
    const view = h('div', { class: 'ph-win-view' }, frame);
    const btn = h('button', {
      type: 'button', class: 'ph-win', role: 'radio', 'aria-checked': 'false', 'data-theme-id': look.id,
      onclick: () => userSetTheme(look.id, { quiet: true, show: turn }),
    }, view, h('span', { class: 'ph-win-name' }, name));
    looksGrid.append(btn);
    frames.push({ look, btn, view, frame });
  });

  syncWindows();
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(syncWindowScale) : null;
  ro?.observe(looksGrid);
  const offTheme = on('theme', syncWindows);

  return {
    focus: () => openBtn,
    destroy() {
      offBack();
      offTheme();
      ro?.disconnect();
      page.remove();
    },
  };
}

/* Alexandria live library & EPUB import. */
(function () {
  'use strict';
  if (!window.AX || !window.AX.live || !window.AX.live.active) return;

  const AX = window.AX;
  const A = AX.A || window.ALEXANDRIA;
  const live = AX.live;
  const { h, md, agentName } = AX;
  const handLayout = () => (AX.hand && !AX.hand.holding && AX.hand.layout) || {};

  const str = v => (v == null ? '' : String(v));
  const authorKey = w => str((w && (w.authorSort || w.author || w.title)) || '');

  const workOrder = {
    acquired: (a, b) => str(a && a.acquired).localeCompare(str(b && b.acquired)) || str(a && a.title).localeCompare(str(b && b.title)),
    author: (a, b) => authorKey(a).localeCompare(authorKey(b)) || str(a && a.title).localeCompare(str(b && b.title)),
    marked: (a, b) => (Number(b && b.annotationCount) || 0) - (Number(a && a.annotationCount) || 0) || str(a && a.title).localeCompare(str(b && b.title)),
  };

  // ---------- EPUB import ----------
  let importing = false;
  let activeFileInput = null;
  let fallbackFileInput = null;

  function syncImportButtons() {
    document.querySelectorAll('.live-import-btn').forEach(btn => {
      btn.disabled = importing;
      btn.textContent = importing ? 'Importing…' : 'Import EPUB';
      btn.setAttribute('aria-busy', importing ? 'true' : 'false');
    });
  }

  function handleFileInputChange(e) {
    const input = e.currentTarget;
    const file = input.files && input.files[0];
    input.value = '';
    if (file) live.importEpub(file);
  }

  function createFileInput() {
    const input = h('input', {
      type: 'file',
      accept: '.epub,application/epub+zip',
      class: 'live-import-input',
      tabindex: '-1',
      'aria-hidden': 'true',
    });
    input.addEventListener('change', handleFileInputChange);
    return input;
  }

  function makeImportButton(extraClass) {
    return h('button', {
      type: 'button',
      class: 'live-import-btn' + (extraClass ? ' ' + extraClass : ''),
      disabled: importing,
      'aria-busy': importing ? 'true' : 'false',
      onclick: () => live.triggerImport(),
    }, importing ? 'Importing…' : 'Import EPUB');
  }

  live.triggerImport = function () {
    if (importing) return;
    let input = activeFileInput && activeFileInput.isConnected ? activeFileInput : null;
    if (!input) {
      if (!fallbackFileInput || !fallbackFileInput.isConnected) {
        fallbackFileInput = createFileInput();
        document.body.append(fallbackFileInput);
      }
      input = fallbackFileInput;
    }
    input.value = '';
    input.click();
  };

  live.importEpub = async function (file) {
    if (!file || importing) return null;
    importing = true;
    syncImportButtons();
    try {
      const buf = await file.arrayBuffer();
      const safeName = String(file.name || 'book.epub').replace(/[^\x20-\x7e]/g, '_');
      let res;
      try {
        res = await fetch('/api/import', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/epub+zip',
            'x-filename': safeName,
          },
          body: buf,
        });
      } catch (netErr) {
        throw new Error(navigator.onLine === false ? 'You are offline.' : 'Could not reach the local server.');
      }
      const ct = res.headers.get('content-type') || '';
      const data = ct.includes('application/json')
        ? await res.json().catch(() => ({}))
        : await res.text().catch(() => '');
      if (!res.ok) {
        const msg = (data && typeof data === 'object' && data.error)
          ? data.error
          : (typeof data === 'string' && data.trim() ? data.trim() : `Import failed (${res.status}).`);
        throw new Error(msg);
      }
      await live.refreshCorpus();
      const work = data && data.work;
      if (work && work.id) {
        AX.store.set('libSel', work.id);
        const r = AX.state && AX.state.route;
        if (r && r.surface === 'library' && r.arg) {
          const nextHash = '#library/' + work.id;
          r.arg = work.id;
          r.hash = nextHash;
          if (AX.hist && AX.hist[AX.pos]) AX.hist[AX.pos].hash = nextHash;
          try { history.replaceState(history.state, '', nextHash); } catch (e) {}
        }
      }
      importing = false;
      syncImportButtons();
      AX.render({ keepScroll: true });
      const title = (work && (work.title || work.short)) || file.name || 'book';
      AX.toast('Imported “' + title + '”.');
      return data;
    } catch (err) {
      AX.toast((err && err.message) ? err.message : 'Could not import EPUB.');
      return null;
    } finally {
      if (importing) {
        importing = false;
        syncImportButtons();
      }
    }
  };

  // ---------- Safe fallback shelf ----------
  AX.fallbackSlots.shelf = function (el, ctx) {
    const list = h('div', { class: 'catalogue' });
    const draw = () => {
      list.innerHTML = '';
      (ctx.works || []).forEach(w => {
        list.append(h('button', {
          type: 'button',
          class: 'cat-row' + (w.id === ctx.selected ? ' on' : '') + (ctx.matches && !ctx.matches.has(w.id) ? ' dim' : ''),
          onclick: () => ctx.select(w.id),
          ondblclick: () => ctx.open(w.id),
        }, w.title || w.id, w.author ? h('span', { class: 'label' }, ' ' + w.author) : null));
      });
    };
    el._update = draw;
    draw();
    el.append(list);
  };

  function renderManuscriptShelf(shelf, manuscripts, ctx) {
    const wrap = h('div', { class: 'live-ms-shelf' });
    const list = h('div', { class: 'live-ms-list' });
    const draw = () => {
      list.innerHTML = '';
      manuscripts.forEach(m => {
        const meta = [m.kind || 'manuscript', Array.isArray(m.chapters) && m.chapters.length ? `${m.chapters.length} ${m.chapters.length === 1 ? 'chapter' : 'chapters'}` : ''].filter(Boolean).join(' · ');
        list.append(h('button', {
          type: 'button',
          class: 'live-ms-row' + (m.id === ctx.selected ? ' on' : '') + (ctx.matches && !ctx.matches.has(m.id) ? ' dim' : ''),
          onclick: () => ctx.select(m.id),
          ondblclick: () => ctx.open(m.id),
        }, h('span', { class: 'live-ms-title' }, m.title || m.id), meta ? h('span', { class: 'label' }, meta) : null));
      });
    };
    shelf._update = draw;
    draw();
    wrap.append(
      h('div', { class: 'label live-ms-head' }, 'Her manuscripts'),
      list,
      h('div', { class: 'live-ms-shelf-foot' },
        h('span', { class: 'label' }, 'No books on the shelf yet.'),
        makeImportButton('live-import-quiet'))
    );
    shelf.append(wrap);
  }

  // ---------- Helpers for detail formatting ----------
  function formatManuscriptMeta(w) {
    const parts = [];
    const hasWords = typeof w.words === 'number' && isFinite(w.words);
    const hasTarget = typeof w.targetWords === 'number' && isFinite(w.targetWords) && w.targetWords > 0;
    if (hasWords && hasTarget) {
      parts.push(`${w.words.toLocaleString()} of ${w.targetWords.toLocaleString()} words`);
    } else if (hasWords) {
      parts.push(`${w.words.toLocaleString()} ${w.words === 1 ? 'word' : 'words'}`);
    }
    if (Array.isArray(w.chapters)) {
      const n = w.chapters.length;
      parts.push(`${n} ${n === 1 ? 'chapter' : 'chapters'}`);
    }
    if (w.status) parts.push(w.status);
    return parts.join(' · ');
  }

  function formatBookMeta(w) {
    const yr = str(w.yearLabel != null ? w.yearLabel : (w.year != null && w.year !== 0 ? w.year : '')).trim();
    return [yr, w.kind, w.edition].map(v => str(v).trim()).filter(Boolean).join(' · ');
  }

  function hasTransferFiles(e) {
    const dt = e && e.dataTransfer;
    if (!dt || !dt.types) return false;
    return Array.from(dt.types).includes('Files');
  }

  // ---------- Live Library surface ----------
  AX.surfaces.library = function (main, r) {
    const hl = handLayout();
    const rawSort = hl.libraryOrder || AX.store.get('libSort', 'acquired');
    const sort = workOrder[rawSort] ? rawSort : 'acquired';
    const works = (A.works || []).slice().sort(workOrder[sort]);
    const manuscripts = A.manuscripts || [];
    const pull = hl.libraryPull && Array.isArray(hl.libraryPull.ids) && hl.libraryPull.ids.length ? hl.libraryPull : null;
    const pullMatches = pull ? new Set(pull.ids) : null;

    const explicitArg = !!(r.arg && A.get(r.arg));
    const storedSel = AX.store.get('libSel', null);
    const defWork = live.defaultWork ? live.defaultWork() : null;
    let sel = null;
    if (explicitArg) sel = r.arg;
    else if (storedSel && A.get(storedSel)) sel = storedSel;
    else if (defWork && A.get(defWork)) sel = defWork;
    else if (works.length) sel = works[0].id;
    else if (manuscripts.length) sel = manuscripts[0].id;

    if (pullMatches && !explicitArg && (!sel || !pullMatches.has(sel))) {
      const firstHit = pull.ids.find(id => A.get(id));
      if (firstHit) sel = firstHit;
    }

    const page = h('div', { class: 'page library' });
    const find = h('input', { class: 'find', type: 'search', placeholder: 'Find', 'aria-label': 'Find in the library' });
    const results = h('div', { class: 'find-results', hidden: true });
    const sorts = h('div', { class: 'sorts', role: 'group', 'aria-label': 'Sort' },
      ...Object.keys(workOrder).map(k => h('button', {
        type: 'button',
        class: 'sort' + (k === sort ? ' on' : ''),
        onclick: () => {
          AX.store.set('libSort', k);
          if (AX.hand && AX.hand.userSuperseded) AX.hand.userSuperseded('library.order');
          AX.render();
        },
      }, { acquired: 'when acquired', author: 'author', marked: 'most marked' }[k])));

    const fileInput = createFileInput();
    activeFileInput = fileInput;
    const importBtn = makeImportButton();

    page.append(h('div', { class: 'lib-top' },
      AX.where('library'),
      h('div', { class: 'lib-tools' },
        h('div', { class: 'find-wrap' }, find, results),
        sorts,
        importBtn,
        fileInput)));

    if (pull) {
      page.append(h('div', { class: 'lib-pull', 'data-agent': pull.by || null },
        h('span', { class: 'lp-name' }, pull.label || `${pull.ids.length} pulled forward`),
        pull.by ? h('span', { class: 'lp-by' }, 'by ' + agentName(pull.by)) : null,
        h('div', { class: 'lp-act' },
          h('button', { type: 'button', onclick: () => AX.hand && AX.hand.stepBack && AX.hand.stepBack() }, 'Step back'),
          h('button', { type: 'button', onclick: () => {
            if (AX.hand && AX.hand.userSuperseded) AX.hand.userSuperseded('library.pull');
            if (AX.hand && AX.hand.layout) AX.hand.layout.libraryPull = null;
            AX.render();
          } }, 'Clear'))));
    }

    const shelf = h('div', { class: 'shelf' });
    const detail = h('div', { class: 'lib-detail' });
    const dropOverlay = h('div', { class: 'live-drop-overlay', 'aria-hidden': 'true' },
      h('span', { class: 'live-drop-msg' }, 'Drop EPUB to add to the shelf'));
    page.append(shelf, detail, dropOverlay);
    main.append(h('div', { class: 'scroller' }, page));

    // Drag-and-drop EPUB anywhere on .page.library
    let dragDepth = 0;
    page.addEventListener('dragenter', e => {
      if (!hasTransferFiles(e)) return;
      e.preventDefault();
      dragDepth++;
      page.classList.add('is-drop-target');
    });
    page.addEventListener('dragover', e => {
      if (!hasTransferFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      if (!page.classList.contains('is-drop-target')) page.classList.add('is-drop-target');
    });
    page.addEventListener('dragleave', e => {
      if (!hasTransferFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) page.classList.remove('is-drop-target');
    });
    page.addEventListener('drop', e => {
      if (!hasTransferFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      page.classList.remove('is-drop-target');
      const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
      if (!files.length) return;
      const epub = files.find(f => /\.epub$/i.test(f.name) || f.type === 'application/epub+zip') || files[0];
      live.importEpub(epub);
    });

    const ctx = {
      works,
      sort,
      selected: sel,
      matches: pullMatches ? new Set(pullMatches) : null,
      select(id) {
        if (!id || !A.get(id)) return;
        ctx.selected = id;
        AX.store.set('libSel', id);
        drawDetail();
        if (shelf._update) shelf._update(ctx);
      },
      open(id) {
        if (!id) return;
        const t = AX.openTarget(id);
        if (t) AX.go(t);
      },
    };

    const curTheme = AX.currentTheme ? AX.currentTheme() : null;
    const ownShelf = !!(curTheme && curTheme.manuscriptsOnShelf);

    function drawDetail() {
      const w = ctx.selected ? A.get(ctx.selected) : null;
      detail.innerHTML = '';
      if (!w) {
        detail.hidden = true;
        return;
      }
      detail.hidden = false;
      const isMs = str(w.id).startsWith('ms-');
      const byline = isMs
        ? ['Her manuscript', w.kind].filter(Boolean).join(' · ')
        : [w.author, w.translator ? 'tr. ' + w.translator : ''].filter(Boolean).join(' · ');
      const metaLine = isMs ? formatManuscriptMeta(w) : formatBookMeta(w);

      const left = h('div', { class: 'ld-book' },
        byline ? h('div', { class: 'ld-by label' }, byline) : null,
        h('h2', { class: 'ld-title' }, w.title || w.id || 'Untitled'),
        metaLine ? h('div', { class: 'ld-meta label' }, metaLine) : null);

      const rawNote = isMs ? (w.premise || w.synopsis || '') : (w.note || '');
      const hasNote = Boolean(str(rawNote).trim());
      const note = h('div', { class: 'ld-note' },
        hasNote ? h('div', { class: 'label' }, isMs ? 'What it is' : 'Her note on the book') : null,
        hasNote ? h('p', { class: 'mk-her', html: md(rawNote) }) : null,
        !isMs && w.status ? h('div', { class: 'ld-stats label' }, w.status) : null);

      const msItems = ownShelf
        ? []
        : (manuscripts.length
          ? manuscripts.map(m => h('button', {
              type: 'button',
              class: 'ms-link' + (m.id === w.id ? ' on' : ''),
              onclick: () => ctx.select(m.id),
              ondblclick: () => ctx.open(m.id),
            }, h('span', { class: 'mt' }, m.title || m.id)))
          : [h('a', { class: 'ms-link live-ms-new', href: '#studio' }, '+ New manuscript')]);

      const open = h('div', { class: 'ld-open' },
        h('button', { type: 'button', class: 'open-btn', onclick: () => ctx.open(w.id) },
          AX.openLabel(w)),
        ownShelf ? null : h('div', { class: 'label' }, 'Her manuscripts'),
        ...msItems);

      detail.append(left, note, open);
    }

    // Shelf population by archive state
    if (!works.length && !manuscripts.length) {
      page.classList.add('is-empty');
      detail.hidden = true;
      shelf.append(h('div', { class: 'live-empty live-lib-empty' },
        h('p', { class: 'live-lib-empty-line' }, 'No books on the shelf yet.'),
        h('div', { class: 'live-empty-actions' },
          makeImportButton(),
          h('a', { class: 'live-empty-link', href: '#studio' }, 'Start a manuscript'))));
    } else if (!works.length && manuscripts.length) {
      drawDetail();
      renderManuscriptShelf(shelf, manuscripts, ctx);
    } else {
      drawDetail();
      let ok = false;
      try {
        ok = AX.slot('shelf', shelf, ctx);
      } catch (err) {
        console.error('[live] shelf slot failed', err);
        ok = false;
      }
      if (!ok) {
        shelf.innerHTML = '';
        if (AX.fallbackSlots && AX.fallbackSlots.shelf) {
          AX.fallbackSlots.shelf(shelf, ctx, AX);
        }
      }
    }

    // One Tab stop for the shelf, however many spines a theme draws: arrows choose, Enter opens.
    shelf.tabIndex = 0;
    shelf.setAttribute('role', 'group');
    shelf.setAttribute('aria-label', 'Shelf: arrows choose a book, Enter opens it');
    const tame = () => shelf.querySelectorAll('button, a[href], input, [tabindex]:not([tabindex="-1"])').forEach(el => {
      if (el !== shelf && !el.closest('.live-lib-empty') && !el.closest('.live-ms-shelf-foot')) {
        el.tabIndex = -1;
      }
    });
    tame();
    const mo = new MutationObserver(tame);
    mo.observe(shelf, { childList: true, subtree: true });
    AX._activePage = { cleanup() { mo.disconnect(); } };
    AX.focusTarget = () => detail.querySelector('.open-btn') || shelf.querySelector('.live-import-btn');

    function doFind() {
      const q = find.value.trim().toLowerCase();
      if (!q) {
        ctx.matches = pullMatches ? new Set(pullMatches) : null;
        results.hidden = true;
        if (shelf._update) shelf._update(ctx);
        return;
      }
      const motifHit = (A.motifs || [])
        .filter(m => str(m && m.name).toLowerCase().includes(q))
        .map(m => m.id);
      const hits = (A.works || []).filter(w => {
        const subjects = Array.isArray(w.subjects) ? w.subjects.join(' ') : '';
        const text = (str(w.title) + ' ' + str(w.author) + ' ' + subjects).toLowerCase();
        const motifMatch = Array.isArray(w.motifs) && w.motifs.some(m => motifHit.includes(m));
        return text.includes(q) || motifMatch;
      });
      const ms = (A.manuscripts || []).filter(m => str(m.title).toLowerCase().includes(q));
      ctx.matches = new Set([...hits, ...ms].map(w => w.id));
      results.innerHTML = '';
      results.hidden = false;
      const all = [...ms, ...hits];
      if (!all.length) results.append(h('div', { class: 'fr none' }, 'Nothing on the shelf matches “' + find.value + '”.'));
      all.slice(0, 9).forEach(w => {
        const sub = w.author || (str(w.id).startsWith('ms-') ? 'hers' : '');
        results.append(h('button', {
          type: 'button',
          class: 'fr',
          onclick: () => { ctx.select(w.id); results.hidden = true; },
        }, h('span', { class: 'frt' }, w.title || w.id), sub ? h('span', { class: 'label' }, ' ' + sub) : null));
      });
      if (all.length > 9) results.append(h('div', { class: 'fr none' }, `and ${all.length - 9} more, lit on the shelf`));
      if (shelf._update) shelf._update(ctx);
    }

    find.addEventListener('input', doFind);
    find.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        const first = results.querySelector('.fr:not(.none)');
        if (first) first.click();
        find.blur();
      }
    });

    const step = d => {
      let list = (ownShelf || !works.length ? manuscripts.map(m => m.id) : []).concat(works.map(w => w.id));
      if (ctx.matches && ctx.matches.size) {
        const lit = list.filter(id => ctx.matches.has(id));
        if (lit.length) list = lit;
      }
      if (!list.length) return;
      const i = list.indexOf(ctx.selected);
      ctx.select(i < 0 ? list[d > 0 ? 0 : list.length - 1] : list[(i + d + list.length) % list.length]);
    };

    AX.onKey(['ArrowRight', ']'], () => step(1));
    AX.onKey(['ArrowLeft', '['], () => step(-1));
    AX.onKey(['Enter'], e => {
      const target = e && e.target && e.target.closest ? e.target.closest('button, a[href]') : null;
      if (target && (target.closest('.live-lib-empty, .live-ms-shelf-foot') || (!target.closest('.shelf') && !target.classList.contains('open-btn')))) {
        target.click();
        return;
      }
      if (ctx.selected) ctx.open(ctx.selected);
    });
    AX.onKey(['/'], () => find.focus());
  };
})();

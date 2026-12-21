/* Alexandria shell — Reader and Studio. One column; her notes on the right; agents on the left.
   Position is identity: no agent word on the right, no word of hers on the left. */
(function () {
  'use strict';
  const { h, A, md, date, agentName } = AX;

  // Reader and Studio remember the last text and where she was in it (the Reader tab opens it again).
  AX.lastText = s => AX.store.get('last.' + s, s === 'studio' ? 'ms-unlit/07' : 't-moby-dick-42');
  const keepPlace = (surface, id, sc) => {
    AX.store.set('last.' + surface, id);
    let t = null; sc.addEventListener('scroll', () => { clearTimeout(t); t = setTimeout(() => AX.store.set('scroll.' + id, Math.round(sc.scrollTop)), 250); }, { passive: true });
  };
  AX.textScroll = function (r) {
    if (!['reader', 'studio'].includes(r.surface) || r.place === 'summon' || r.query.get('at')) return null;
    return AX.store.get('scroll.' + (r.arg || AX.lastText(r.surface)), null);
  };
  AX.readerTitle = function (r) {
    const id = r.arg || AX.lastText('reader');
    const t = A.get(id.split('?')[0]);
    if (!t) return '';
    return (t.short || t.title || '').replace(/^.*?·\s*/, s => s) ;
  };

  // ---------- markup of a block with italics and her highlights ----------
  function markup(text, em, anns) {
    const n = text.length; if (!n) return '';
    const cuts = new Set([0, n]);
    (em || []).forEach(([s, e]) => { cuts.add(s); cuts.add(e); });
    anns.forEach(a => { cuts.add(a.s); cuts.add(a.e); });
    const pts = [...cuts].filter(x => x >= 0 && x <= n).sort((a, b) => a - b);
    let out = '';
    for (let i = 0; i < pts.length - 1; i++) {
      const s = pts[i], e = pts[i + 1]; if (s === e) continue;
      let seg = AX.esc(text.slice(s, e)).replace(/\n/g, '<br>');
      if ((em || []).some(([a, b]) => a <= s && e <= b)) seg = '<em>' + seg + '</em>';
      const on = anns.filter(a => a.s <= s && e <= a.e);
      if (on.length) seg = `<mark class="hl k-${on[0].kind}" data-a="${on.map(a => a.id).join(' ')}">${seg}</mark>`;
      out += seg;
    }
    return out;
  }
  function annsFor(id) {
    const full = A.textOf(id);
    return A.annotationsOn(id).filter(a => a.target === id).map(a => {
      let s = a.start, e = a.end;
      if (full.slice(s, e) !== a.quote) { const l = A.locate(id, a.quote); if (l) { s = l.start; e = l.end; } }
      return { id: a.id, s, e, kind: a.kind, a };
    });
  }
  function renderBlock(b) {
    const anns = annsFor(b.id);
    let el;
    if (b.type === 'stanza') {
      el = h('div', { class: 'blk stanza', 'data-block': b.id, html: markup(b.lines.map(l => l.text).join('\n'), b.em, anns) });
    } else if (b.type === 'speech') {
      el = h('p', { class: 'blk speech', 'data-block': b.id, html: `<span class="speaker">${AX.esc(b.speaker)}</span> ` + markup(b.text, b.em, anns) });
    } else el = h('p', { class: 'blk', 'data-block': b.id, html: markup(b.text, b.em, anns) + (b.fn && b.fn.length ? '<sup class="fnref">*</sup>' : '') });
    el.prepend(h('span', { class: 'pn', 'aria-hidden': 'true' }, b.n));
    return el;
  }

  // ---------- the reading page shell (shared by reader and studio) ----------
  function readingPage(kind) {
    const page = h('div', { class: 'page reading ' + kind });
    const furniture = h('div', { class: 'furniture', 'aria-hidden': 'true' });
    const left = h('div', { class: 'margin left', 'aria-label': 'The agents' });
    const col = h('div', { class: 'column' });
    const right = h('div', { class: 'margin right', 'aria-label': 'Her notes' });
    const tethers = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); tethers.setAttribute('class', 'tethers');
    const body = h('div', { class: 'reading-body' }, tethers, left, col, right);
    page.append(furniture, body);
    return { page, furniture, left, col, right, body, tethers };
  }

  // Place margin items at the height of their anchors, without overlap; draw tethers.
  // The page must fit the window: nothing in the reader is ever cut at an edge. A theme sets --margin-w,
  // --measure and --gutter for its own widths; when the three columns are wider than the page, the margins
  // narrow first (to 150 px), then the gutters (to 20 px), then the measure. Set on the page, so the
  // theme's own rules (which use the same variables) follow.
  const zoomOf = el => parseFloat(getComputedStyle(el).zoom) || 1;
  function fitReading(P) {
    const b = P.body; if (!b.isConnected) return;
    ['--margin-w', '--measure', '--gutter'].forEach(v => b.style.removeProperty(v));
    const avail = (b.parentElement ? b.parentElement.clientWidth : innerWidth) / zoomOf(b) - 32;
    const cols = getComputedStyle(b).gridTemplateColumns.split(' ').map(parseFloat).filter(x => !isNaN(x));
    if (cols.length !== 3) return;
    let [m, c] = [Math.max(cols[0], cols[2]), cols[1]], g = parseFloat(getComputedStyle(b).columnGap) || 0;
    if (2 * m + c + 2 * g <= avail) return;
    m = Math.max(150, (avail - c - 2 * g) / 2);
    if (2 * m + c + 2 * g > avail) g = Math.max(20, (avail - c - 2 * m) / 2);
    if (2 * m + c + 2 * g > avail) c = Math.max(360, avail - 2 * m - 2 * g);
    b.style.setProperty('--margin-w', Math.floor(m) + 'px'); b.style.setProperty('--measure', Math.floor(c) + 'px'); b.style.setProperty('--gutter', Math.floor(g) + 'px');
  }
  AX.layoutMargins = function (P) {
    fitReading(P);
    // On a large monitor the page is drawn at --ax-scale (CSS zoom on .reading-body); rects come back scaled,
    // so every measure here is divided by it to work in the page's own units.
    const z = zoomOf(P.body);
    const rt = el => { const r = el.getBoundingClientRect(); return { top: r.top / z, left: r.left / z, right: r.right / z, bottom: r.bottom / z, width: r.width / z, height: r.height / z }; };
    const bodyTop = rt(P.body).top;
    const colR = rt(P.col);
    // _top is in reading-body coordinates; the element's own top is relative to its margin.
    const place = (items, side) => {
      const off = rt(side === 'left' ? P.left : P.right).top - bodyTop;
      let floor = -1e9;
      items.map(it => {
        const a = it.anchor && it.anchor.isConnected ? it.anchor : null;
        const ar = a ? rt(a) : null;
        return { it, y: ar ? ar.top - bodyTop - 4 : off, ar };
      }).sort((x, y) => x.y - y.y).forEach(({ it, y, ar }) => {
        const top = Math.max(y, floor);
        it.el.style.top = (top - off) + 'px';
        floor = top + rt(it.el).height + 14;
        it._y = y; it._top = top; it._ar = ar;
      });
    };
    P.items = P.items || { left: [], right: [] };
    place(P.items.left, 'left'); place(P.items.right, 'right');
    P.body.style.minHeight = Math.max(rt(P.col).height, ...[...P.items.left, ...P.items.right].map(i => (i._top || 0) + rt(i.el).height)) + 40 + 'px';
    // tethers
    const svg = P.tethers; svg.innerHTML = '';
    const bR = rt(P.body);
    svg.setAttribute('width', bR.width); svg.setAttribute('height', bR.height);
    const NS = 'http://www.w3.org/2000/svg';
    const line = (x1, y1, x2, y2, cls) => { const p = document.createElementNS(NS, 'path'); const mx = (x1 + x2) / 2; p.setAttribute('d', `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`); p.setAttribute('class', 'tether ' + cls); svg.append(p); };
    for (const it of P.items.right) if (it._ar && !it.el.hidden && !it.noTether) {
      const lineY = it._ar.top - bR.top + 12;
      const x1 = Math.min(it._ar.right, colR.right) - bR.left + 3, x2 = rt(it.el).left - bR.left - 6;
      if (x2 > x1) line(colR.right - bR.left + 6, lineY, x2, it._top + 10, 'her');
    }
    for (const it of P.items.left) if (it._ar && !it.el.hidden) {
      let y1 = it._top + 12, y2 = it._ar.top - bR.top + 12;
      const x1 = rt(it.el).right - bR.left + 6;
      let x2 = colR.left - bR.left - 6;
      const blk = it.anchor && it.anchor.closest ? it.anchor.closest('[data-block]') : null;
      const pnEl = blk && blk.querySelector('.pn');
      let routedAroundPn = false;
      if (pnEl) {
        const pcs = getComputedStyle(pnEl);
        const pnR = rt(pnEl);
        if (pcs.display !== 'none' && pcs.visibility !== 'hidden' && pnR.width > 0) {
          const pnL = pnR.left - bR.left, pnT = pnR.top - bR.top, pnB = pnR.bottom - bR.top;
          if (pnL - 5 >= x1 + 8) {
            // Room to the left of the paragraph-number band: stop short of the number.
            x2 = pnL - 5;
          } else {
            // Narrow gutter (e.g. 1024 px): route cleanly below (or above) the paragraph number.
            const elBot = rt(it.el).bottom - bR.top - 8;
            const blkBot = it._ar.bottom - bR.top - 4;
            const below = pnB + 6, above = pnT - 5;
            if (blkBot >= below) {
              y2 = below;
              if (y1 >= pnT - 3 && y1 <= pnB + 4) y1 = elBot >= below ? below : above;
            } else {
              y2 = above;
              if (y1 >= pnT - 3 && y1 <= pnB + 4) y1 = above;
            }
            routedAroundPn = true;
          }
        }
      }
      if (x2 > x1) {
        if (routedAroundPn && Math.abs(y2 - y1) > 16) {
          // Travel vertically along the gloss edge (left of right-aligned digits), then turn into the paragraph below the number.
          const p = document.createElementNS(NS, 'path');
          p.setAttribute('d', `M${x1},${y1} C${x1},${y2} ${x1},${y2} ${x2},${y2}`);
          p.setAttribute('class', 'tether agent a-' + (it.agent || ''));
          svg.append(p);
        } else {
          line(x1, y1, x2, y2, 'agent a-' + (it.agent || ''));
        }
      }
    }
    const t = AX.currentTheme();
    P.furniture.innerHTML = '';
    AX.slot('furniture', P.furniture, { surface: AX.state.route.surface, page: P, items: P.items, progress: P.progress || 0, title: P.title, light: AX.state.light });
  };
  function settle(P) {
    const go = () => { AX.layoutMargins(P); };
    requestAnimationFrame(go);
    document.fonts && document.fonts.ready.then(() => requestAnimationFrame(go));
    setTimeout(go, 350);
    const ro = new ResizeObserver(() => requestAnimationFrame(go)); ro.observe(P.col);
    const onResize = () => { if (!P.body.isConnected) { removeEventListener('resize', onResize); return; } requestAnimationFrame(go); };
    addEventListener('resize', onResize);
    AX._activePage = P;
  }

  // ---------- margin items ----------
  function herNote(a, anchor) {
    const links = (a.links || []).map(l => AX.linkTo(l));
    const el = h('div', { class: 'note mk-her k-' + a.kind, 'data-a': a.id },
      h('div', { class: 'nd label' }, date(a.date) + ' · ' + (a.kind === 'highlight' ? 'marked' : a.kind)),
      h('div', { class: 'nt', html: md(a.note) }), links.length ? h('div', { class: 'nl' }, links) : null);
    el.addEventListener('mouseenter', () => document.querySelectorAll(`mark[data-a~="${a.id}"]`).forEach(m => m.classList.add('lit')));
    el.addEventListener('mouseleave', () => document.querySelectorAll('mark.lit').forEach(m => m.classList.remove('lit')));
    return { el, anchor, kind: 'her', id: a.id };
  }
  AX.agentGloss = function (agent, opts) {
    const gx = h('div', { class: 'gx', html: md(opts.text) });
    let toggle = null;
    if (opts.fullText && opts.fullText !== opts.text) {
      let open = false;
      toggle = h('button', {
        type: 'button',
        class: 'gloss-toggle',
        'aria-expanded': 'false',
        onclick: () => {
          open = !open;
          gx.innerHTML = md(open ? opts.fullText : opts.text);
          toggle.textContent = open ? 'Show less' : 'Read the rest';
          toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
          if (AX._activePage && AX._activePage.body && AX._activePage.body.isConnected) AX.layoutMargins(AX._activePage);
        },
      }, 'Read the rest');
    }
    const el = h('div', { class: 'gloss mk-agent' + (opts.inferred !== false ? ' mk-inferred' : ''), 'data-agent': agent },
      h('div', { class: 'who label' }, h('b', { class: 'mk-name' }, agentName(agent)), ' · ' + (opts.kind || 'reading')), // its confidence is shown with a meter in its memory, not as a bare number here
      opts.title ? h('div', { class: 'gt' }, opts.title) : null,
      gx,
      toggle,
      opts.foot ? h('div', { class: 'gf label' }, opts.foot) : null);
    return el;
  };
  function agentGlossesFor(blockIds) {
    const out = [];
    for (const aid of AX.AGENTS) for (const x of A.agent(aid).memory.interpretations) if (blockIds.has(x.target)) {
      const sp = AX.lead(x.text, 34);
      out.push({ agent: aid, target: x.target, el: AX.agentGloss(aid, { kind: 'reading', conf: x.confidence, title: x.title, text: sp.lead, fullText: sp.rest ? x.text : null, foot: h('a', { href: '#agent-memory/' + aid + '/' + x.id }, 'in ' + agentName(aid) + '’s memory →') }) });
    }
    for (const s of A.summons) if (blockIds.has(s.anchor.ref)) {
      out.push({ agent: s.agent, target: s.anchor.ref, quote: s.anchor.quote, summons: s.id, el: AX.agentGloss(s.agent, { kind: 'kept gloss, ' + date(s.date), conf: null, text: s.residue.gloss, inferred: true, foot: h('span', null, 'asked: ', h('i', null, s.prompt.replace(/^@\w+\s*/, ''))) }) });
    }
    for (const k of AX.store.get('kept', [])) if (blockIds.has(k.target)) {
      out.push({ agent: k.agent, target: k.target, el: AX.agentGloss(k.agent, { kind: 'kept today', text: k.gloss, foot: 'her question: ' + k.prompt.replace(/^@\w+\s*/, '') }) });
    }
    return out;
  }

  // ================= READER =================
  AX.surfaces.reader = function (main, r) {
    const id = (r.arg || AX.lastText('reader'));
    const at = r.query.get('at');
    const isSummon = r.place === 'summon';
    let text = A.get(id), work, blocks, footnotes = [], kind = 'text';
    if (!text) text = A.get('t-moby-dick-42');
    if (A.typeOf(text.id) === 'work') { work = text; kind = 'work'; blocks = work.passages.map(p => ({ id: p.id, n: p.n, type: p.form === 'verse' ? 'stanza' : 'para', text: p.text, lines: p.form === 'verse' ? p.text.split('\n').map((t, i) => ({ n: i + 1, text: t })) : null, loc: p.loc })); }
    else { work = A.get(text.workId); blocks = text.blocks; footnotes = text.footnotes || []; }
    const P = readingPage('reader');
    P.title = kind === 'text' ? text.title : work.title;
    const otherTexts = h('div', { class: 'desk label' }, 
      ...A.texts.filter(t => t.id !== text.id).map(t => h('a', { href: '#reader/' + t.id }, A.get(t.workId).short)));
    const head = h('header', { class: 'text-head' },
      h('div', { class: 'running label' }, `${work.author} · ${work.title} · ${work.yearLabel}`),
      kind === 'text' ? h('div', { class: 'chap label' }, text.label || '') : h('div', { class: 'chap label' }, work.passages.length ? 'Her passages from this book' : ''),
      h('h1', { class: 'text-title' }, kind === 'text' ? text.title : work.title),
      otherTexts);
    P.col.append(head);
    // A book with no text on file (Austerlitz): a page in its own right. A plain line where the text would be,
    // her note on the book in the margin like any note, and onward by the book's own motifs: books she can read,
    // her memories, discoveries. Nothing is invented; everything listed is in the archive.
    let bookNote = null;
    if (kind === 'work' && !blocks.length) {
      P.col.append(h('p', { class: 'no-text label' }, 'No text on file.'));
      if (work.note) bookNote = h('div', { class: 'note mk-her k-note book-note' }, h('div', { class: 'nd label' }, 'Her note on the book'), h('div', { class: 'nt', html: md(work.note) }));
      const has = x => (x.motifs || []).some(m => (work.motifs || []).includes(m));
      const near = h('div', { class: 'near' });
      const used = new Set(); const fresh = x => !used.has(x.id) && used.add(x.id);
      (work.motifs || []).forEach(mid => {
        const mo = A.motifs.find(m => m.id === mid); if (!mo) return;
        const on = x => (x.motifs || []).includes(mid);
        const books = A.works.filter(w => w.id !== work.id && on(w) && (w.passages.length || w.anchorTexts.length) && !used.has(w.id)).slice(0, 3).filter(fresh);
        const mems = A.memories.filter(x => on(x) && !used.has(x.id)).slice(0, 2).filter(fresh), discs = A.discoveries.filter(x => on(x) && !used.has(x.id)).slice(0, 1).filter(fresh);
        if (!books.length && !mems.length && !discs.length) return;
        near.append(h('section', { class: 'near-m' }, h('h3', { class: 'near-h label' }, mo.name),
          h('ul', null,
            ...books.map(w => h('li', null, h('a', { href: AX.openTarget(w.id) }, w.title), h('span', { class: 'label' }, ' · ' + w.author))),
            ...mems.map(m => h('li', { class: 'mk-her' }, h('a', { href: '#human-memory/' + m.id }, m.title || AX.lead((m.text || [])[0], 24).lead), h('span', { class: 'label' }, ' · ' + AX.date(m.date)))),
            ...discs.map(d => h('li', null, h('a', { href: '#discovery/' + d.id }, d.title), h('span', { class: 'label' }, ' · ' + AX.agentName(d.agent)))))));
      });
      if (has(work) && near.children.length) P.col.append(near);
    }
    blocks.forEach(b => { if (b.loc) P.col.append(h('div', { class: 'loc label' }, b.loc)); P.col.append(renderBlock(b)); });
    if (footnotes.length) {
      P.col.append(h('div', { class: 'fn-head label' }, 'Notes'));
      footnotes.forEach(f => {
        const anns = annsFor(f.id);
        const el = h('div', { class: 'blk footnote', 'data-block': f.id, html: '<span class="fnmark">' + AX.esc(f.mark) + '</span> ' + f.paragraphs.map((p, i) => markup(p, f.em && f.em[i], i === 0 ? anns : [])).join('<br><br>') });
        P.col.append(el);
      });
    }
    P.col.append(h('div', { class: 'end label' }, kind === 'text' ? `End of ${text.label || text.title}. ` : '', h('a', { href: '#library/' + work.id }, 'Back to the shelf')));
    P.progress = 0;
    // her notes, right
    const hl = (AX.hand && !AX.hand.holding && AX.hand.layout) || {};
    const notesMode = hl.notes || 'margin';
    const items = { left: [], right: [] };
    const allAnn = A.annotationsOn(text.id).concat(kind === 'work' ? work.passages.flatMap(p => A.annotationsOn(p.id)) : []);
    allAnn.forEach(a => {
      if (!a.note) return;
      const anchor = P.col.querySelector(`mark[data-a~="${a.id}"]`) || P.col.querySelector(`[data-block="${a.target}"]`);
      if (!anchor) return;
      const it = herNote(a, anchor);
      if (notesMode === 'inline') { it.el.classList.add('inline'); const blk = anchor.closest('[data-block]'); (blk._notes = blk._notes || []).push(it.el); }
      else { P.right.append(it.el); items.right.push(it); }
    });
    if (notesMode === 'inline') P.col.querySelectorAll('[data-block]').forEach(b => { if (b._notes) b.after(h('div', { class: 'inline-notes' }, b._notes)); });
    if (bookNote) { if (notesMode === 'inline') P.col.querySelector('.no-text').after(bookNote); else { P.right.append(bookNote); items.right.push({ el: bookNote, anchor: P.col.querySelector('.no-text'), kind: 'her', id: work.id }); } }
    // agents, left
    const ids = new Set(blocks.map(b => b.id).concat(footnotes.map(f => f.id)));
    agentGlossesFor(ids).forEach(g => {
      const blk = P.col.querySelector(`[data-block="${g.target}"]`);
      if (!blk) return;
      P.left.append(g.el); items.left.push({ el: g.el, anchor: blk, agent: g.agent, summons: g.summons });
    });
    P.items = items;
    if (hl.glosses === 'folded') P.page.classList.add('glosses-folded');
    main.append(h('div', { class: 'scroller' }, P.page));
    settle(P);
    const sc = main.querySelector('.scroller');
    sc.addEventListener('scroll', () => { const p = sc.scrollTop / Math.max(1, sc.scrollHeight - sc.clientHeight); P.progress = p; if (P.onProgress) P.onProgress(p); }, { passive: true });
    if (!isSummon) keepPlace('reader', text.id, sc);
    AX.focusTarget = () => { P.col.tabIndex = -1; return P.col; };
    if (at) setTimeout(() => {
      const el = P.col.querySelector(`mark[data-a~="${at}"]`) || P.col.querySelector(`[data-block="${at}"]`);
      if (el) { sc.scrollTop = el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - 220; el.classList.add('flash'); const n = P.right.querySelector(`[data-a="${at}"]`); if (n) n.classList.add('flash'); }
    }, 420);
    AX.onKey([']'], () => { const ids = A.texts.map(t => t.id); if (!ids.length) return; const i = ids.indexOf(text.id); AX.go('#reader/' + ids[(i + 1) % ids.length]); });
    AX.onKey(['['], () => { const ids = A.texts.map(t => t.id); if (!ids.length) return; const i = ids.indexOf(text.id); AX.go('#reader/' + ids[(i - 1 + ids.length) % ids.length]); });
    AX.onKey(['j', 'ArrowDown'], () => sc.scrollBy({ top: 120 }));
    AX.onKey(['k', 'ArrowUp'], () => sc.scrollBy({ top: -120 }));
    AX.onKey([' '], e => sc.scrollBy({ top: (e.shiftKey ? -1 : 1) * (sc.clientHeight - 120) }));
    AX.onKey(['n', 'N'], () => AX.writeNote(P));
    AX.onKey(['K', 'C', 'X'], e => AX.verdictOnSummon && AX.verdictOnSummon(e.key.toUpperCase()));
    AX.selectionBar(P);
    if (isSummon) setTimeout(() => AX.replaySummon('s-01', P), 700);
  };

  // Selection toolbar: what you can do with selected words.
  AX.selectionBar = function (P) {
    const bar = h('div', { class: 'selbar', hidden: true },
      h('button', { onmousedown: e => { e.preventDefault(); AX.writeNote(P); } }, h('span', { class: 'k' }, 'N'), ' Note'),
      h('button', { onmousedown: e => { e.preventDefault(); AX.summon(); } }, h('span', { class: 'k' }, '@'), ' Ask an agent'));
    P.page.append(bar);
    const upd = () => {
      const s = getSelection();
      if (!s.rangeCount || s.isCollapsed || !P.col.contains(s.anchorNode) || P.col.isContentEditable && document.activeElement === P.col && !s.toString().trim()) { bar.hidden = true; return; }
      const rr = s.getRangeAt(0).getBoundingClientRect(), pr = P.page.getBoundingClientRect();
      bar.hidden = false; bar.style.left = (rr.left - pr.left + rr.width / 2) + 'px'; bar.style.top = (rr.top - pr.top - 44) + 'px';
    };
    document.addEventListener('selectionchange', upd);
    P.cleanup = () => document.removeEventListener('selectionchange', upd);
  };

  // Writing a note on a selection: her hand, right margin.
  AX.writeNote = function (P) {
    const s = getSelection();
    if (!s.rangeCount || s.isCollapsed || !P.col.contains(s.anchorNode)) { AX.toast('Select some words first, then N.'); return; }
    const range = s.getRangeAt(0); const quote = s.toString().trim();
    const blk = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement).closest('[data-block]');
    const ta = h('textarea', { class: 'note-input', rows: 3, placeholder: 'Your note…' });
    const el = h('div', { class: 'note mk-her writing' }, h('div', { class: 'nd label' }, 'today · note on “' + (quote.split(/\s+/).length > 16 ? AX.lead(quote, 12).lead : quote) + '”'), ta, );
    P.right.append(el); const it = { el, anchor: blk, kind: 'her' }; P.items.right.push(it); AX.layoutMargins(P); ta.focus();
    ta.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const v = ta.value.trim(); if (!v) { el.remove(); P.items.right.splice(P.items.right.indexOf(it), 1); AX.layoutMargins(P); return; }
        el.classList.remove('writing'); el.innerHTML = ''; el.append(h('div', { class: 'nd label' }, 'today · note'), h('div', { class: 'nt' }, v)); AX.layoutMargins(P); AX.toast('Kept in her notes (Her memory → Her notes in books).'); }
      if (e.key === 'Escape') { el.remove(); P.items.right.splice(P.items.right.indexOf(it), 1); AX.layoutMargins(P); }
    });
  };

  // ================= STUDIO =================
  AX.surfaces.studio = function (main, r) {
    const want = r.arg || AX.lastText('studio');
    let ch = A.get(want) && A.typeOf(want) === 'chapter' ? A.get(want) : A.get('ms-unlit/07');
    const ms = A.get(ch.manuscriptId);
    const P = readingPage('studio');
    P.title = ch.title;
    const paras = ch.text || ch.opening || [];
    const msLinks = h('div', { class: 'desk label' }, ...A.manuscripts.map(m => h('a', { href: '#studio/' + (m.chapters.find(c => c.hasFullText) || m.chapters[0]).id, class: m.id === ms.id ? 'on' : '' }, m.title)));
    const words = h('span', { class: 'wc' });
    P.col.append(h('header', { class: 'text-head' },
      h('div', { class: 'running label' }, `${ms.title} · ${ms.kind}`),
      h('div', { class: 'chap label' }, `${ms.kind === 'essays' ? 'Essay' : 'Chapter'} ${ch.n} · ${ch.status}`),
      h('h1', { class: 'text-title' }, ch.title),
      msLinks));
    const ed = h('div', { class: 'manuscript mk-her', contenteditable: 'true', spellcheck: 'false' });
    paras.forEach((p, i) => ed.append(h('p', { class: 'blk', 'data-block': ch.id + '#' + (i + 1), html: md(p) })));
    if (!ch.text) ed.append(h('p', { class: 'blk unwritten', 'data-block': ch.id + '#more' }, ch.opening ? '[the chapter continues in her drafts; only its opening is in Alexandria]' : ''), h('p', { class: 'label' }, 'Summary: ' + ch.summary));
    P.col.append(ed);
    // the word count at the foot of the page, not under the title
    P.col.append(h('div', { class: 'end label studio-foot' }, words));
    const count = () => { const n = A.wordCount(ed.innerText); words.textContent = n.toLocaleString() + ' words'; };
    count(); ed.addEventListener('input', () => { count(); document.body.classList.add('quiet'); clearTimeout(P._q); P._q = setTimeout(() => document.body.classList.remove('quiet'), 2400); });
    // Smart typography while she types.
    ed.addEventListener('beforeinput', e => {
      if (e.inputType !== 'insertText') return;
      const s = getSelection(); if (!s.rangeCount) return; const n = s.anchorNode; const before = n.nodeType === 3 ? n.data.slice(0, s.anchorOffset) : '';
      const open = !before || /[\s(\[—–-]$/.test(before);
      const map = { '"': open ? '“' : '”', "'": open ? '‘' : '’' };
      if (map[e.data]) { e.preventDefault(); document.execCommand('insertText', false, map[e.data]); }
      else if (e.data === '-' && before.endsWith('-')) { e.preventDefault(); document.execCommand('delete'); document.execCommand('insertText', false, '—'); }
    });
    ed.addEventListener('keydown', e => { if (e.key === '@') { e.preventDefault(); AX.summon(); } });
    // right: her chapter list (hers, so it stands on her side)
    const hl = (AX.hand && !AX.hand.holding && AX.hand.layout) || {};
    const list = h('div', { class: 'chapters' }, h('div', { class: 'label' }, ms.title),
      ...ms.chapters.map(c => h('a', { href: '#studio/' + c.id, class: 'chl st-' + c.status + (c.id === ch.id ? ' on' : '') }, h('span', { class: 'cn' }, c.n), ' ', c.title, ' ', h('span', { class: 'label' }, c.status))));
    if (hl.chapters === 'folded') {
      P.page.classList.add('chapters-folded');
      const foldBtn = h('button', {
        type: 'button',
        class: 'ch-fold-btn',
        'aria-expanded': 'false',
        onclick: () => {
          const open = list.classList.toggle('expanded');
          foldBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
          foldBtn.textContent = open ? 'Chapters · fold' : 'Chapters · folded — open';
          AX.layoutMargins(P);
        },
      }, 'Chapters · folded — open');
      list.prepend(foldBtn);
    }
    P.right.append(list);
    const items = { left: [], right: [{ el: list, anchor: P.col.querySelector('.text-head'), noTether: true }] };
    const blockIds = new Set([ch.id]);
    A.summons.filter(s => s.anchor.ref === ch.id).forEach(s => {
      const target = [...ed.querySelectorAll('[data-block]')].find(p => p.textContent.includes(s.anchor.quote.slice(0, 40))) || ed.firstChild;
      const el = AX.agentGloss(s.agent, { kind: 'kept gloss, ' + date(s.date), text: s.residue.gloss, foot: 'asked: ' + s.prompt.replace(/^@\w+\s*/, '') });
      P.left.append(el); items.left.push({ el, anchor: target, agent: s.agent, summons: s.id });
      if (target && target.nodeType === 1) target.classList.add('was-asked');
    });
    AX.store.get('kept', []).filter(k => k.target && k.target.startsWith(ch.id)).forEach(k => {
      const target = ed.querySelector(`[data-block="${k.target}"]`) || ed.firstChild;
      const el = AX.agentGloss(k.agent, { kind: 'kept today', text: k.gloss }); P.left.append(el); items.left.push({ el, anchor: target, agent: k.agent });
    });
    P.items = items;
    if (hl.glosses === 'folded') P.page.classList.add('glosses-folded');
    main.append(h('div', { class: 'scroller' }, P.page));
    settle(P);
    { const sc = main.querySelector('.scroller');
      sc.addEventListener('scroll', () => { const p = sc.scrollTop / Math.max(1, sc.scrollHeight - sc.clientHeight); P.progress = p; if (P.onProgress) P.onProgress(p); }, { passive: true });
      keepPlace('studio', ch.id, sc); }
    const all = ms.chapters.filter(c => c.text || c.opening).map(c => c.id), i = all.indexOf(ch.id);
    AX.onKey([']'], () => AX.go('#studio/' + all[(i + 1) % all.length]));
    AX.onKey(['['], () => AX.go('#studio/' + all[(i - 1 + all.length) % all.length]));
    AX.onKey(['Enter'], () => { ed.focus(); });
    AX.onKey(['K', 'C', 'X'], e => AX.verdictOnSummon && AX.verdictOnSummon(e.key.toUpperCase()));
    AX.selectionBar(P);
    if (r.query.get('summon')) setTimeout(() => AX.replaySummon(r.query.get('summon'), P), 700);
  };
})();

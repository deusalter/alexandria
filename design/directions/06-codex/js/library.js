/* Legenda — library.js : Book I, Of Books. Plate I: the library, standing.
 * Every book is drawn to scale (0.46 px to the millimetre) and coloured in as far as she has read it.
 * Colour is genus. From a distance the lettering on the spines is in the archive's hand:
 * it resolves where the eye (the cursor, the selection, a search) comes near.
 */
(function () {
  'use strict';
  const LG = window.LG, A = LG.A, el = LG.el, M = LG.Margin;
  const K = 0.46;
  const GENERA = [
    { id: 'novel', name: 'Novels', color: 'tomato', kinds: ['novel'] },
    { id: 'verse', name: 'Verse, drama, scripture', color: 'cerulean', kinds: ['poetry', 'drama', 'scripture'] },
    { id: 'essay', name: 'Essays, letters, journals', color: 'yolk', kinds: ['essays', 'criticism', 'letters', 'journal'] },
    { id: 'phil', name: 'Philosophy', color: 'lilac', kinds: ['philosophy', 'theology'] },
    { id: 'nat', name: 'Natural history & travel', color: 'leaf', kinds: ['natural history', 'travel'] },
    { id: 'chart', name: 'Charts & the record', color: 'sepia', kinds: ['history of science', 'cartography', 'reference', 'archive'] },
    { id: 'mem', name: 'Arts of memory', color: 'pink', kinds: ['memory arts', 'art'] },
  ];
  const genusOf = (w) => GENERA.find((g) => g.kinds.includes(w.kind)) || GENERA[0];

  LG.surfaces.library = {
    mount(root, args) {
      const surface = el('div', { class: 'surface plate lib' });
      root.append(surface);
      let selId = args[0] && A.typeOf(args[0]) === 'work' ? args[0] : 'w-moby-dick';
      const C = LG.Pencil.pig();

      /* ---- title */
      const title = el('header', { class: 'ptitle' });
      const tl = el('div');
      const cap = el('div', { class: 'over' }); cap.append(LG.Asemic.numeral(1, 13), el('span', { class: 'caps', text: 'Plate I · the library of I. V., Leith' }));
      tl.append(cap, el('h2', { text: 'The library, standing' }));
      tl.append(el('p', { class: 'lede', html: '<b>' + A.works.length + '</b> books, drawn to scale and coloured in as far as she has read them. Colour is genus. A blue tab is forty of her notes; a yellow ribbon is a chapter that can be opened here. Lettering resolves where you come near.' }));
      const find = el('input', { class: 'find', type: 'text', placeholder: 'find a book, an author, a subject   /', spellcheck: 'false', 'aria-label': 'Find in the library' });
      title.append(tl, find);
      surface.append(title);

      /* ---- shelves */
      const shelves = el('div', { class: 'shelves' });
      const entry = el('aside', { class: 'entry' });
      const body = el('div', { class: 'libbody' }); body.append(shelves, entry); surface.append(body);
      const tip = el('div', { class: 'tip' }); surface.append(tip);

      const W = 724, GAP = 3, GGAP = 34;
      const groups = GENERA.map((g) => {
        const ws = A.works.filter((w) => genusOf(w) === g).sort((a, b) => a.authorSort.localeCompare(b.authorSort) || a.year - b.year);
        let x = 0;
        const sp = ws.map((w) => { const sw = Math.max(6, Math.round(w.spineMm * K)), sh = Math.round(w.heightMm * K); const o = { w, x, sw, sh }; x += sw + GAP; return o; });
        return { g, sp, width: x - GAP, lay: Math.max(x - GAP, g.name.length * 7.4 + 48) };
      });
      // flow the genera along shelves
      const rows = []; let row = null;
      groups.forEach((gr) => {
        if (!row || row.x + gr.lay > W) { row = { x: 0, groups: [] }; rows.push(row); }
        gr.x0 = row.x; row.groups.push(gr); row.x += gr.lay + GGAP;
      });
      const spines = []; // { w, node, row, cx }
      rows.forEach((rw, ri) => {
        const H = Math.max(...rw.groups.flatMap((g) => g.sp.map((s) => s.sh))) + 16, FOOT = 44;
        const shelf = el('div', { class: 'shelf', style: { height: H + FOOT + 'px' } });
        const cv = el('canvas');
        const sh = LG.Pencil.sheet(cv, W + 20, H + 24);
        const parts = [], tabs = [];
        rw.groups.forEach((gr) => {
          const col = C[gr.g.color];
          gr.sp.forEach((s, si) => {
            const x = 10 + gr.x0 + s.x, y1 = H, y0 = H - s.sh, w = s.w;
            const seed = LG.hash(w.id);
            const lean = 0; // books stand straight; the hand wobbles
            const thin = w.spineMm < 4;
            const fills = thin ? [] : w.status === 'reference'
              ? [{ color: col, angle: -0.95, gap: 3.4, w: 1.5, alpha: 0.8 }]
              : [{ color: col, angle: -0.95 + ((seed % 7) - 3) * 0.05, gap: 1.75, w: 1.9, alpha: 0.95 }, { color: col, angle: 0.5 + ((seed % 5) - 2) * 0.06, gap: 3.1, w: 1.5, alpha: 0.42 }];
            const prog = w.status === 'reference' ? 1 : w.progress;
            parts.push({ pts: [[x + lean, y0], [x + s.sw + lean, y0], [x + s.sw, y1], [x, y1]], smooth: false, fills, upto: prog < 1 ? { y: y1 - s.sh * prog } : null, line: { w: 1.05, wob: 0.5, dash: thin ? [3, 2.5] : null } });
            if (!thin && s.sw > 12) { // bands, as on a bound spine
              const by = y0 + 10 + (seed % 9);
              parts.push({ pts: [[x + 1.5, by], [x + s.sw - 1.5, by]], closed: false, smooth: false, line: { w: 0.7, alpha: 0.6 } });
              parts.push({ pts: [[x + 1.5, y1 - 9], [x + s.sw - 1.5, y1 - 9]], closed: false, smooth: false, line: { w: 0.7, alpha: 0.6 } });
            }
            const nt = Math.min(5, Math.round(w.annotationCount / 40));
            for (let t = 0; t < nt; t++) tabs.push([x + 1.5 + ((seed >> t) % Math.max(1, s.sw - 5)), y0 - 5 - (t % 2) * 2, 3.2, 6 + (t % 2) * 2]);
            if (w.anchorTexts && w.anchorTexts.length) parts.push({ pts: [[x + s.sw * 0.5 - 3, y1 + 1], [x + s.sw * 0.5 + 3, y1 + 1], [x + s.sw * 0.5 + 3.4, y1 + 17], [x + s.sw * 0.5, y1 + 12.5], [x + s.sw * 0.5 - 3.4, y1 + 17]], smooth: false, erase: false, fills: [{ color: C.yolk, angle: 1.4, gap: 1.2, w: 1.6, alpha: 1 }], line: { w: 0.8 } });
            // the dom twin
            const node = el('button', { class: 'sp' + (s.sw < 12 ? ' slim' : ''), 'data-w': w.id, style: { left: x + 'px', top: y0 + 'px', width: s.sw + 'px', height: s.sh + 'px' }, 'aria-label': w.short + ', ' + w.author });
            if (s.sw >= 12) {
              const ttl = el('span', { class: 'ttl', style: { width: s.sh - 22 + 'px', height: s.sw + 'px', top: s.sh - 11 + 'px' } });
              const size = Math.min(9, s.sw * 0.42);
              const as = LG.Asemic.svgLine('archive', w.short, size, { maxWidth: s.sh - 26 }); as.classList.add('as');
              ttl.append(as, el('span', { class: 'lt', text: w.short, style: { fontSize: Math.min(9.5, Math.max(7.5, s.sw * 0.4)) + 'px' } }));
              node.append(ttl);
            }
            shelf.append(node);
            spines.push({ w, node, row: ri, cx: x + s.sw / 2, top: y0, g: gr.g });
          });
          // the board they stand on
          parts.push({ pts: [[10 + gr.x0 - 6, H + 1.2], [10 + gr.x0 + gr.width + 6, H + 1.2]], closed: false, smooth: false, line: { w: 1.5, alpha: 0.9, wob: 0.4, passes: 3 } });
          const lab = el('div', { class: 'genus', style: { left: 10 + gr.x0 + 'px', top: H + 22 + 'px', width: Math.max(150, gr.width) + 'px' } });
          lab.append(LG.Asemic.numeral(GENERA.indexOf(gr.g) + 1, 11), el('span', { class: 'caps', text: gr.g.name }), el('i', { text: gr.sp.length }));
          shelf.append(lab);
        });
        sh.render(parts, { seed: 40 + ri * 9, tooth: 0.6 });
        sh.ctx.setTransform(sh.dpr, 0, 0, sh.dpr, 0, 0); sh.ctx.fillStyle = C.blue; tabs.forEach((t) => sh.ctx.fillRect(t[0], t[1], t[2], t[3]));
        shelf.prepend(cv);
        shelves.append(shelf);
      });
      const order = spines.slice();
      const byId = {}; spines.forEach((s) => { byId[s.w.id] = s; });

      /* ---- corpus libri: every book has its own body; the tray shows them all, in shelf order, small */
      const tray = el('div', { class: 'tray' });
      const tcap = el('div', { class: 'tcap' });
      tcap.append(LG.Asemic.numeral(8, 11), el('span', { class: 'caps', text: 'Corpus libri · each book, its body' }), el('i', { text: 'in shelf order, two columns to a genus: a fish for a novel, a worm for verse, a shell for letters, a nut for philosophy, a beetle for natural history, a ray for a chart, a nautilus for memory; coloured as far as she has read' }));
      const tgrid = el('div', { class: 'tgrid' });
      // two columns for each genus, so that the first row already holds every kind of body
      const kth = {};
      order.forEach((s) => { const gi = GENERA.indexOf(s.g), k = (kth[gi] = (kth[gi] || 0) + 1) - 1; s.tb = el('button', { class: 'tb', 'data-w': s.w.id, 'aria-label': s.w.short + ', its body', style: { gridColumn: String(gi * 2 + (k % 2) + 1), gridRow: String(Math.floor(k / 2) + 1) } }); tgrid.append(s.tb); });
      tray.append(tcap, tgrid);
      shelves.append(tray);
      let alive = true, qi = 0, raf = 0;
      const drawOrder = order.slice().sort((a, b) => (parseInt(a.tb.style.gridRow, 10) - parseInt(b.tb.style.gridRow, 10)) || (parseInt(a.tb.style.gridColumn, 10) - parseInt(b.tb.style.gridColumn, 10)));
      function pump() { // drawn a few at a time, so that the page is never held
        const t0 = performance.now();
        while (qi < drawOrder.length && performance.now() - t0 < 12) { const s = drawOrder[qi++]; s.tb.append(LG.Bodies.draw(s.w, 52, 36, { labels: false })); }
        if (qi < drawOrder.length && alive) raf = requestAnimationFrame(pump);
      }
      raf = requestAnimationFrame(pump);
      tgrid.addEventListener('mouseover', (e) => {
        const b = e.target.closest('.tb'); if (!b) return;
        const me = byId[b.dataset.w], r = b.getBoundingClientRect(), sb = surface.getBoundingClientRect();
        tip.innerHTML = '<b>' + LG.esc(me.w.title) + '</b><span>' + LG.esc(me.w.author) + ' · <i>' + LG.Bodies.LATIN[LG.Bodies.GEN[me.g.id]][0] + '</i></span>';
        tip.style.display = 'block';
        tip.style.left = Math.min(sb.width - 300, Math.max(8, r.left - sb.left)) + 'px';
        tip.style.top = r.top - sb.top - tip.offsetHeight - 8 + 'px';
        setNear(nearSel([me]));
      });
      tgrid.addEventListener('mouseleave', () => { tip.style.display = 'none'; setNear(nearSel()); });
      tgrid.addEventListener('click', (e) => { const b = e.target.closest('.tb'); if (b) select(b.dataset.w); });

      /* ---- nearness: the lettering reads where she is */
      let near = new Set();
      function setNear(set) {
        near.forEach((s) => { if (!set.has(s)) s.node.classList.remove('near'); });
        set.forEach((s) => s.node.classList.add('near'));
        near = set;
      }
      function nearSel(extra) {
        const s = new Set(extra || []); const cur = byId[selId];
        if (cur) { s.add(cur); const i = order.indexOf(cur); [i - 1, i + 1].forEach((k) => { if (order[k] && order[k].row === cur.row) s.add(order[k]); }); }
        if (query) order.forEach((o) => { if (o.hit) s.add(o); });
        return s;
      }
      shelves.addEventListener('mousemove', (e) => {
        const sp = e.target.closest('.sp'); const set = [];
        if (sp) {
          const me = byId[sp.dataset.w];
          order.forEach((o) => { if (o.row === me.row && Math.abs(o.cx - me.cx) < 74) set.push(o); });
          const r = sp.getBoundingClientRect(), b = surface.getBoundingClientRect();
          tip.innerHTML = '<b>' + LG.esc(me.w.title) + '</b><span>' + LG.esc(me.w.author) + ' · ' + LG.esc(me.w.yearLabel) + '</span>';
          tip.style.display = 'block';
          tip.style.left = Math.min(b.width - 300, Math.max(8, r.left - b.left + r.width / 2 - 20)) + 'px';
          tip.style.top = r.top - b.top - tip.offsetHeight - 12 + 'px';
        } else tip.style.display = 'none';
        setNear(nearSel(set));
      });
      shelves.addEventListener('mouseleave', () => { tip.style.display = 'none'; setNear(nearSel()); });
      shelves.addEventListener('click', (e) => { const sp = e.target.closest('.sp'); if (sp) select(sp.dataset.w); });
      shelves.addEventListener('dblclick', (e) => { const sp = e.target.closest('.sp'); if (sp) openText(A.get(sp.dataset.w)); });

      /* ---- find */
      let query = '';
      find.addEventListener('input', () => {
        query = find.value.trim().toLowerCase();
        let first = null;
        order.forEach((o) => {
          const w = o.w;
          o.hit = !!query && (w.title + ' ' + w.author + ' ' + w.kind + ' ' + (w.subjects || []).join(' ') + ' ' + (w.translator || '')).toLowerCase().includes(query);
          o.node.classList.toggle('off', !!query && !o.hit);
          if (o.hit && !first) first = o;
        });
        if (first && !(byId[selId] && byId[selId].hit)) select(first.w.id, true);
        setNear(nearSel());
      });
      find.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') { find.value = ''; find.dispatchEvent(new Event('input')); find.blur(); } else if (e.key === 'Enter') { find.blur(); } });

      /* ---- the entry for one book */
      function openText(w) {
        if (!w.anchorTexts || !w.anchorTexts.length) return;
        const s = byId[w.id]; if (s) s.node.classList.add('pulled');
        LG.state.fromLibrary = true;
        LG.go('reader/' + w.anchorTexts[0], { carry: true });
      }
      function select(id, quiet) {
        if (byId[selId]) { byId[selId].node.classList.remove('sel'); byId[selId].tb.classList.remove('sel'); }
        selId = id; const s = byId[id]; if (!s) return;
        s.node.classList.add('sel'); s.tb.classList.add('sel');
        setNear(nearSel());
        renderEntry(s.w, s.g);
        if (!quiet) history.replaceState(null, '', '#library/' + id), LG.route.hash = 'library/' + id;
        LG.setHead({ book: 'library', guide: [s.w.authorSort.split(',')[0].toLowerCase(), s.w.short.toLowerCase()], where: A.works.length + ' books · ' + A.texts.length + ' open', folio: order.indexOf(s) + 1 });
      }
      function renderEntry(w, g) {
        entry.innerHTML = '';
        const head = el('div', { class: 'ehead' });
        head.append(el('div', { class: 'caps', text: g.name + ' · ' + w.kind + ' · ' + w.status }));
        head.append(el('h3', { text: w.title }));
        head.append(el('div', { class: 'by', html: LG.esc(w.author) + ' · ' + LG.esc(w.yearLabel) + (w.translator ? ' · tr. ' + LG.esc(w.translator) + (w.translationYear ? ', ' + w.translationYear : '') : '') }));
        entry.append(head);
        const fig = el('div', { class: 'efig' });
        const ew = Math.max(360, Math.min(980, entry.clientWidth - 40));
        const bp = LG.Bodies.plate(w, ew, Math.round(ew * 0.56), {});
        const bcv = bp.querySelector('canvas'); bcv.style.viewTransitionName = 'plate'; head.querySelector('h3').style.viewTransitionName = 'headword';
        if (w.anchorTexts && w.anchorTexts.length) { bcv.style.cursor = 'pointer'; bcv.title = 'Open it'; bcv.addEventListener('click', () => openText(w)); }
        entry.insertBefore(bp, head.nextSibling);
        const side = el('div');
        if (w.note) side.append(el('div', { class: 'hand', html: LG.md(w.note) }));
        fig.append(side);
        entry.append(fig);
        const pct = Math.round(w.progress * 100);
        const meter = el('div', { class: 'meter' });
        meter.innerHTML = '<span class="bar"><i style="width:' + pct + '%"></i></span><span>' + (w.status === 'reference' ? 'consulted, not read through' : 'read to ' + pct + '%') + (w.timesRead ? ' · ' + w.timesRead + ' time' + (w.timesRead > 1 ? 's' : '') + ' through' : '') + ' · last opened ' + LG.fmtDate(w.lastOpened) + '</span>';
        entry.append(meter);
        entry.append(el('div', { class: 'ed', html: LG.esc(w.edition) + ' · ' + w.pages + ' pp., ' + LG.esc(w.format) + ', ' + w.heightMm + ' mm · acquired ' + LG.fmtDate(w.acquired) + ' · <b>' + w.annotationCount + '</b> notes in her copy, <b>' + w.annotationsInCorpus + '</b> carried into this book' }));
        (w.anchorTexts || []).forEach((tid) => { const T = A.get(tid); const b = el('button', { class: 'open', onclick: () => openText(w) }); b.append(el('span', { class: 'rb' }), 'Open ' + T.label + ', “' + T.title + '”', el('kbd', { text: '⏎' })); entry.append(b); });
        if (w.motifs && w.motifs.length) { const ms = el('div', { class: 'motifs' }); ms.append(el('span', { class: 'caps', text: 'figures' })); w.motifs.forEach((m) => ms.append(el('a', { text: A.get(m).name.toLowerCase(), onclick: () => LG.go('graph/' + m) }))); entry.append(ms); }
        // what of its text is held
        const anns = A.annotations.filter((a) => a.workId === w.id && !a.textId);
        let key = 0;
        if (w.passages && w.passages.length) {
          w.passages.forEach((p) => {
            const mine = anns.filter((a) => a.target === p.id);
            const rs = mine.map((a) => ({ start: a.start, end: a.end, id: a.id, cls: 'an-' + a.kind, key: a.note ? ++key : null, k: key }));
            const blk = el('div', { class: 'passage' + (p.form === 'verse' ? ' verse' : '') });
            blk.append(el('div', { class: 'caps loc', text: p.loc }));
            blk.append(el('div', { class: 'ptext', html: M.ranges(p.text, rs, p.em || []) }));
            mine.filter((a) => a.note).forEach((a) => { const r = rs.find((x) => x.id === a.id); const n = el('div', { class: 'pnote' }); n.append(el('span', { class: 'kn', text: r.key }), el('span', { class: 'd', text: LG.fmtDate(a.date) }), el('div', { class: 'hand', html: LG.md(a.note) })); blk.append(n); });
            entry.append(blk);
          });
        } else {
          const blk = el('div', { class: 'passage unheld' });
          blk.append(el('div', { class: 'caps loc', text: 'not taken in' }));
          const seedText = (w.title + ' ' + (w.subjects || []).join(' ') + ' ' + w.author + ' ').repeat(6).split(' ').slice(0, 58).join(' ');
          blk.append(LG.Asemic.svgBlock('archive', seedText, 13, 400, {}));
          blk.append(el('div', { class: 'why', text: 'No word of this book’s text is in the archive (' + w.rights + '). It is held by its spine, its edition and her notes. The lines above stand where its text would be; they are not its text.' }));
          anns.filter((a) => a.note).slice(0, 4).forEach((a) => { const n = el('div', { class: 'pnote' }); n.append(el('span', { class: 'kn', text: ++key }), el('span', { class: 'd', text: LG.fmtDate(a.date) }), el('div', { class: 'hand', html: LG.md(a.note) })); blk.append(n); });
          entry.append(blk);
        }
      }

      /* ---- keys */
      const onKey = (e) => {
        const t = e.target; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName))) return;
        if (e.metaKey || e.ctrlKey || e.altKey || LG.over.classList.contains('open')) return;
        const i = order.indexOf(byId[selId]);
        if (e.key === 'ArrowRight' || e.key === 'l') { select(order[Math.min(order.length - 1, i + 1)].w.id); e.preventDefault(); }
        else if (e.key === 'ArrowLeft' || e.key === 'h') { select(order[Math.max(0, i - 1)].w.id); e.preventDefault(); }
        else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          const cur = order[i], rowN = cur.row + (e.key === 'ArrowDown' ? 1 : -1);
          const cands = order.filter((o) => o.row === rowN); if (!cands.length) return;
          cands.sort((a, b) => Math.abs(a.cx - cur.cx) - Math.abs(b.cx - cur.cx)); select(cands[0].w.id); e.preventDefault();
        } else if (e.key === 'Enter') { openText(byId[selId].w); e.preventDefault(); }
        else if (e.key === '/') { find.focus(); e.preventDefault(); }
      };
      document.addEventListener('keydown', onKey);
      select(selId, true);
      return () => { alive = false; cancelAnimationFrame(raf); document.removeEventListener('keydown', onKey); };
    },
  };
  LG.GENERA = GENERA; LG.genusOf = genusOf;
})();

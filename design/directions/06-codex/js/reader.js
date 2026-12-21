/* Legenda — reader.js : Book II, Of Reading. The serene leaf. */
(function () {
  'use strict';
  const LG = window.LG, A = LG.A, el = LG.el, M = LG.Margin;
  const STOP = new Set('the a an of and or to in on at by for with that this it is was as be are but not i he she they we his her its my me from which who whom what when where there then than so if nor yet all any no'.split(' '));

  LG.surfaces.reader = {
    mount(root, args) {
      const textId = args[0] && A.typeOf(args[0]) === 'text' ? args[0] : 't-moby-dick-42';
      const focus = args[1] || null;
      const T = A.get(textId), work = A.get(T.workId);
      const ti = A.texts.findIndex((t) => t.id === textId);
      const st = { T, marks: {}, keys: {}, letters: 0 };

      const surface = el('div', { class: 'surface' });
      const leaf = el('div', { class: 'textleaf reader' });
      const col = el('div', { class: 'col' });
      const hers = el('div', { class: 'margin hers' }), theirs = el('div', { class: 'margin theirs' });
      const label = el('div', { id: 'label' });
      leaf.append(col, hers, theirs, label);
      surface.append(leaf); root.append(surface);

      /* ---- opener */
      const opener = el('header', { class: 'opener' });
      const over = el('div', { class: 'over' });
      over.append(LG.Asemic.numeral(ti + 1, 13), el('span', { class: 'caps', text: (work.author + ' · ' + work.short + ' · ' + T.label) }));
      opener.append(over);
      const m = null;
      const h1 = el('h1', { text: T.title });
      opener.append(h1);
      const anns = allAnns();
      const yrs = anns.map((a) => LG.year(a.date));
      const hands = new Set();
      A.summons.forEach((s) => { if (inText(s.anchor.ref)) hands.add(s.agent); });
      A.agents.forEach((ag) => ag.memory.interpretations.forEach((i) => { if (inText(i.target)) hands.add(ag.id); }));
      const under = el('div', { class: 'under' });
      under.innerHTML = (m ? LG.esc(m[1]) + ' · ' : '') + '<b>' + T.words.toLocaleString() + '</b> words · <b>' + anns.length + '</b> of her notes' + (yrs.length ? ', ' + Math.min(...yrs) + '–' + Math.max(...yrs) : '') + (hands.size ? ' · ' + ['no', 'one', 'two', 'three'][hands.size] + ' other hand' + (hands.size > 1 ? 's have' : ' has') + ' written here' : '') + (T.translator ? ' · tr. ' + LG.esc(T.translator) : '') + ' · ' + LG.esc(work.yearLabel);
      opener.append(under);
      col.append(opener);
      /* the chapter's plate: its leading motif, as it stands in her notes */
      const lead = (work.motifs || [])[0];
      { const fig = LG.Bodies.plate(work, 336, 236, { brief: true, labels: true }); fig.classList.add('chapter-plate'); const cv = fig.querySelector('canvas'); cv.style.viewTransitionName = 'plate'; cv.title = 'Back to its shelf'; cv.style.cursor = 'pointer'; cv.addEventListener('click', () => LG.go('library/' + work.id, { carry: true })); leaf.append(fig); }
      h1.style.viewTransitionName = 'headword';
      /* the article's number, hung in the inner margin as an encyclopedia hangs its headwords */
      const art = el('div', { class: 'artno' });
      art.append(LG.Asemic.numeral(ti + 1, 58), el('div', { class: 'caps', text: 'Article ' + (ti + 1) + ' of ' + A.texts.length }),
        el('div', { class: 'cap', text: work.progress >= 1 ? 'read ' + (work.timesRead > 1 ? work.timesRead + ' times through' : 'through') : 'read to ' + Math.round(work.progress * 100) + '%; the rest is still in the archive’s hand' }));
      leaf.append(art);

      /* ---- the text */
      const reading = el('div', { class: 'reading' });
      col.append(reading);
      numberKeys();
      T.blocks.forEach((b) => { reading.append(blockEl(b)); (b.fn || []).forEach((fid) => reading.append(cellarEl(A.get(fid)))); });
      const end = el('div', { class: 'endmark' });
      const prev = A.texts[(ti + A.texts.length - 1) % A.texts.length], next = A.texts[(ti + 1) % A.texts.length];
      end.append(el('div', { class: 'cap', html: 'Here the leaf ends. &nbsp; <a href="#reader/' + prev.id + '">← ' + LG.esc(prev.short) + '</a> &nbsp;·&nbsp; <a href="#reader/' + next.id + '">' + LG.esc(next.short) + ' →</a> &nbsp;·&nbsp; <a href="#library/' + work.id + '">its place in the library</a>' }));
      col.append(end);

      /* ---- margins */
      buildMargins();
      M.wire(leaf);

      function inText(ref) { return ref === textId || (ref && ref.indexOf(textId + ':') === 0); }
      function allAnns() { return A.annotationsOn(textId).concat(LG.state.notes.filter((n) => n.textId === textId)); }
      function annsOf(target) { return allAnns().filter((a) => a.target === target); }
      function numberKeys() {
        const order = {}; let i = 0;
        T.blocks.forEach((b) => { order[b.id] = i++; (b.fn || []).forEach((f) => { order[f] = i++; }); });
        const list = allAnns().slice().sort((a, b) => order[a.target] - order[b.target] || a.start - b.start || a.date.localeCompare(b.date));
        st.keys = {}; list.forEach((a, k) => { st.keys[a.id] = k + 1; });
        st.order = order;
      }
      function rangesFor(target) {
        const rs = annsOf(target).map((a) => ({ start: a.start, end: a.end, id: a.id, cls: 'an-' + a.kind, key: st.keys[a.id] }));
        (st.marks[target] || []).forEach((mk) => rs.push({ start: mk.start, end: mk.end, id: mk.id, cls: 'an-agent', key: mk.key, keyCls: 'ag' }));
        return rs;
      }
      function blockHTML(b) {
        if (b.type === 'stanza') {
          const text = b.lines.map((l) => l.text).join('\n');
          return M.ranges(text, rangesFor(b.id), b.em, { sep: '\\n', open: (i) => '<span class="ln">' + (b.lines[i] && (b.lines[i].n % 5 === 0 || b.lines[i].n === 1) && T.form === 'verse' ? '<span class="lno">' + b.lines[i].n + '</span>' : ''), close: '</span>' });
        }
        const pn = '<span class="pn">' + (T.form === 'verse' ? '' : '¶ ' + b.n) + '</span>';
        const who = b.type === 'speech' ? '<span class="who">' + LG.esc(b.speaker) + '.</span>' : '';
        return pn + who + M.ranges(b.text, rangesFor(b.id), b.em);
      }
      function blockEl(b) {
        const p = el(b.type === 'stanza' ? 'div' : 'p', { class: 'blk ' + (b.type === 'speech' ? 'sp' : b.type === 'stanza' ? 'st' : ''), 'data-blk': b.id, html: blockHTML(b) });
        return p;
      }
      function cellarEl(f) {
        const text = f.paragraphs.join('\n\n');
        const ems = []; let off = 0;
        f.paragraphs.forEach((p, i) => { ((f.em && f.em[i]) || []).forEach((r) => ems.push([r[0] + off, r[1] + off])); off += p.length + 2; });
        const d = el('div', { class: 'cellar blk', 'data-blk': f.id });
        d.innerHTML = '<span class="fm">' + LG.esc(f.mark || '*') + '</span>' + M.ranges(text, rangesFor(f.id), ems, { sep: '\\n\\n', open: () => '<p>', close: '</p>' });
        return d;
      }
      function refreshBlock(id) {
        const node = LG.$('[data-blk="' + id + '"]', reading); if (!node) return;
        const item = A.get(id);
        if (A.typeOf(id) === 'footnote') node.replaceWith(cellarEl(item)); else node.innerHTML = blockHTML(item);
      }
      function anchorOf(sel) { return () => LG.$(sel, reading); }

      function buildMargins() {
        hers.innerHTML = ''; theirs.innerHTML = '';
        allAnns().forEach((a) => hers.append(M.human(a, st.keys[a.id], anchorOf('.an[data-a~="' + a.id + '"]'))));
        // what the three hands have left here
        const shown = new Set();
        let letter = 0;
        const nextKey = () => String.fromCharCode(97 + letter++);
        const items = [];
        A.summons.forEach((s) => {
          if (!inText(s.anchor.ref) || LG.state.residues[s.id] === 'rubbed') return;
          items.push({ ord: st.order[s.anchor.ref] != null ? st.order[s.anchor.ref] : -1, s });
        });
        A.agents.forEach((ag) => ag.memory.interpretations.forEach((i) => { if (inText(i.target)) items.push({ ord: st.order[i.target] != null ? st.order[i.target] : -1, i }); }));
        A.discoveries.forEach((d) => { const n = d.nodes.find((x) => inText(x.ref)); if (n && (LG.discoveryStatus(d) === 'new' || d.id === 'd-01')) items.push({ ord: st.order[n.ref] != null ? st.order[n.ref] + 0.5 : -1, d, n }); });
        items.sort((a, b) => a.ord - b.ord);
        st.marks = {};
        items.forEach((it) => {
          if (it.s) {
            const s = it.s, key = nextKey();
            s.residue.memory.forEach((id) => shown.add(id));
            const loc = A.locate(s.anchor.ref, s.anchor.quote);
            if (loc) (st.marks[s.anchor.ref] = st.marks[s.anchor.ref] || []).push({ start: loc.start, end: loc.end, id: s.id, key });
            const res = LG.state.residues[s.id];
            theirs.append(M.slip({
              agent: s.agent, id: s.id, key, kind: 'gloss', meta: 'gloss · summoned ' + LG.fmtDate(s.date), paras: [s.residue.gloss.replace(/\s*—\s*\w+$/, '')],
              sees: s.residue.crossrefs.map((c) => ({ label: c.label, to: c.to })), mem: s.residue.memory, anchor: anchorOf('.an[data-a~="' + s.id + '"]'),
              hers: res && res.hers, more: { label: 'the whole exchange, replayed', to: null },
            }));
            const sl = theirs.lastChild; sl._summons = s;
            const more = sl.querySelector('.see:last-child'); if (more) more.onclick = (e) => { e.stopPropagation(); replay(s, sl); };
          } else if (it.i) {
            const i = it.i; if (shown.has(i.id)) return;
            const key = nextKey(), sealed = !LG.isRead(i.id);
            const words = i.text.split(' '), cut = words.length > 34;
            const tgt = i.target;
            theirs.append(M.slip({
              agent: i.agent, id: i.id, key, kind: 'interpretation', meta: 'a reading · ' + i.confidence.toFixed(2), date: i.date, sealed,
              paras: ['*' + i.title + '.* ' + (cut ? words.slice(0, 34).join(' ') + '…' : i.text)],
              anchor: tgt === textId ? () => opener : anchorOf('[data-blk="' + tgt + '"]'),
              more: cut ? { label: 'the whole reading, in Book V', to: i.id } : null,
            }));
          } else if (it.d) {
            const d = it.d, isNew = LG.discoveryStatus(d) === 'new' && !LG.isRead(d.id);
            const sl = M.slip({
              agent: d.agent, id: d.id, key: nextKey(), kind: 'discovery', meta: isNew ? 'an undeciphered leaf' : 'a graft · ' + LG.discoveryStatus(d), date: d.date, sealed: isNew,
              paras: ['*' + d.title + '.* ' + d.thesis], anchor: anchorOf('[data-blk="' + it.n.ref + '"]'), more: { label: 'the plate, in Book VI', to: d.id },
            });
            if (isNew) { sl.addEventListener('click', (e) => { e.stopImmediatePropagation(); LG.go('discovery/' + d.id); }, true); }
            theirs.append(sl);
          }
        });
        Object.keys(st.marks).forEach(refreshBlock);
      }
      function relayout() { const fg = LG.$('.chapter-plate', leaf); leaf._floor = fg ? fg.offsetTop + fg.offsetHeight + 30 : 0; M.layout(leaf); }

      function replay(s, oldSlip) {
        if (oldSlip) oldSlip.remove();
        LG.Summon.run({ leaf, margin: theirs, surface: 'reader', summons: s, anchor: anchorOf('.an[data-a~="' + s.id + '"]'), relayout, done: () => { buildMargins(); relayout(); } });
      }

      /* ---- selection: the label, notes, summoning */
      label.innerHTML = '<button data-act="highlight">band<kbd>u</kbd></button><button data-act="note">note<kbd>n</kbd></button><button data-act="objection">object<kbd>o</kbd></button><button data-act="ask" class="at">ask @<kbd>@</kbd></button>';
      let sel = null;
      function readSelection() {
        const s = window.getSelection();
        if (!s || s.isCollapsed || !s.rangeCount) return null;
        const r = s.getRangeAt(0);
        const b1 = r.startContainer.parentElement && r.startContainer.parentElement.closest('.blk'), b2 = r.endContainer.parentElement && r.endContainer.parentElement.closest('.blk');
        if (!b1 || b1 !== b2 || !reading.contains(b1)) return null;
        const id = b1.dataset.blk;
        let start = M.offsetIn(b1, r.startContainer, r.startOffset), end = M.offsetIn(b1, r.endContainer, r.endOffset);
        const full = A.textOf(id);
        while (start < end && /\s/.test(full[start])) start++;
        while (end > start && /\s/.test(full[end - 1])) end--;
        if (end - start < 2) return null;
        return { id, start, end, quote: full.slice(start, end), rect: r.getBoundingClientRect() };
      }
      function showLabel() {
        sel = readSelection();
        if (!sel) { label.style.display = 'none'; return; }
        const base = leaf.getBoundingClientRect();
        label.style.display = 'block';
        label.style.left = Math.max(0, sel.rect.left - base.left) + 'px';
        label.style.top = sel.rect.bottom - base.top + 10 + 'px'; // below the words, so the line above stays readable
      }
      const onUp = () => setTimeout(showLabel, 10);
      reading.addEventListener('mouseup', onUp);
      const onSelKey = (e) => { if (e.shiftKey && e.key.startsWith('Arrow')) setTimeout(showLabel, 10); };
      document.addEventListener('keyup', onSelKey);
      label.addEventListener('mousedown', (e) => e.preventDefault());
      label.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) act(b.dataset.act); });
      function act(kind) {
        if (!sel) return;
        const s0 = sel;
        label.style.display = 'none'; window.getSelection().removeAllRanges(); sel = null;
        if (kind === 'ask') {
          const mk = { start: s0.start, end: s0.end, id: 'sum-live', key: '·' };
          (st.marks[s0.id] = (st.marks[s0.id] || []).filter((x) => x.id !== 'sum-live')).push(mk);
          refreshBlock(s0.id);
          LG.Summon.compose({ leaf, margin: theirs, surface: 'reader', ref: s0.id, quote: s0.quote, anchor: anchorOf('.an[data-a~="sum-live"]'), relayout, cancel: () => { st.marks[s0.id] = st.marks[s0.id].filter((x) => x.id !== 'sum-live'); refreshBlock(s0.id); relayout(); } });
          return;
        }
        const a = { id: 'a-n' + (LG.state.notes.length + 1), date: A.meta.today, kind, workId: T.workId, textId, target: s0.id, targetType: 'block', quote: s0.quote, start: s0.start, end: s0.end, note: '', motifs: [], links: [] };
        LG.state.notes.push(a);
        numberKeys();
        const touched = new Set(allAnns().map((x) => x.target)); touched.forEach(refreshBlock);
        buildMargins(); relayout();
        if (kind !== 'highlight') {
          const n = LG.$('[data-for="' + a.id + '"]', hers);
          const t = el('div', { class: 't', contenteditable: 'plaintext-only', 'data-ph': kind === 'objection' ? 'what is wrong with it…' : 'a note, in your hand…' });
          n.append(t); t.focus();
          t.addEventListener('input', () => { a.note = t.textContent; });
          t.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey || e.key === 'Escape') { e.preventDefault(); t.blur(); } e.stopPropagation(); });
          t.addEventListener('blur', () => { a.note = t.textContent.trim(); relayout(); });
          relayout();
        }
      }

      /* ---- keys */
      let cur = -1;
      const blocks = () => LG.$$('.blk', reading);
      function setCur(i) {
        const bs = blocks(); if (!bs.length) return;
        cur = LG.clamp(i, 0, bs.length - 1);
        bs.forEach((b, k) => b.classList.toggle('cur', k === cur));
        const r = bs[cur].getBoundingClientRect();
        root.scrollTo({ top: root.scrollTop + r.top - window.innerHeight * 0.3, behavior: LG.reduced() ? 'auto' : 'smooth' });
      }
      const onKey = (e) => {
        const t = e.target; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName))) return;
        if (e.metaKey || e.ctrlKey || e.altKey || LG.over.classList.contains('open')) return;
        if (e.key === '@' && sel) { e.preventDefault(); act('ask'); }
        else if (e.key === 'n' && sel) { e.preventDefault(); act('note'); }
        else if (e.key === 'u' && sel) { e.preventDefault(); act('highlight'); }
        else if (e.key === 'o' && sel) { e.preventDefault(); act('objection'); }
        else if (e.key === 'j') setCur(cur < 0 ? topBlock() + 1 : cur + 1);
        else if (e.key === 'k') setCur(cur < 0 ? topBlock() - 1 : cur - 1);
        else if (e.key === ']') LG.go('reader/' + next.id);
        else if (e.key === '[') LG.go('reader/' + prev.id);
        else if (e.key === 'g') { const bs = blocks(), b = bs[cur < 0 ? topBlock() : cur]; if (b && LG.toGraph) LG.toGraph(b.dataset.blk, b); }
        else if (e.key === 'Escape') { label.style.display = 'none'; }
      };
      document.addEventListener('keydown', onKey);
      function topBlock() { const bs = blocks(); for (let i = 0; i < bs.length; i++) if (bs[i].getBoundingClientRect().bottom > 120) return i; return 0; }

      /* ---- running head: guide words, as in a dictionary */
      function guideWord(text, last) {
        const ws = text.replace(/[^\p{L}\s’'-]/gu, ' ').split(/\s+/).filter((w) => w.length > 3 && !STOP.has(w.toLowerCase()));
        const pick = last ? ws.slice(-5) : ws.slice(0, 5);
        return (pick.sort((a, b) => b.length - a.length)[0] || '').toLowerCase();
      }
      let lastHead = '';
      function updateHead() {
        const bs = LG.$$('.blk:not(.cellar)', reading); let a = null, b = null;
        for (const x of bs) { const r = x.getBoundingClientRect(); if (r.bottom > 70 && !a) a = x; if (r.top < window.innerHeight - 40) b = x; }
        a = a || bs[0]; b = b || a;
        const ga = guideWord(A.textOf(a.dataset.blk), false), gb = guideWord(A.textOf(b.dataset.blk), true);
        const n = A.get(a.dataset.blk).n;
        const k = ga + gb + n;
        if (k === lastHead) return; lastHead = k;
        LG.setHead({ book: 'reader', sub: work.short, guide: [ga, gb], where: T.label, folio: n });
      }
      let tick = 0;
      const onScroll = () => { label.style.display = 'none'; if (!tick) { tick = requestAnimationFrame(() => { tick = 0; updateHead(); }); } if (root.scrollTop > 40) LG.quiet(true); };
      root.addEventListener('scroll', onScroll, { passive: true });
      updateHead();

      /* ---- what she has read is type, for good. Only what lies past her reading stays in the
       * archive's hand, and it is read into type once, when she reaches it. */
      relayout();
      LG.state.fromLibrary = false;
      if (focus) {
        const f = LG.$('[data-blk="' + focus + '"]', reading);
        if (f) { root.scrollTop = f.getBoundingClientRect().top + root.scrollTop - 200; f.classList.add('cur'); }
      }
      const readTo = Math.floor((work.progress || 0) * T.blocks.length);
      const unread = T.blocks.filter((b, i) => i >= readTo && !LG.state.seen.has(b.id)).map((b) => LG.$('[data-blk="' + b.id + '"]', reading)).filter(Boolean);
      let io = null;
      if (unread.length) {
        const mark = el('div', { class: 'readto' });
        mark.append(el('span', { class: 'caps', text: 'Here her reading stops' }), el('span', { class: 'cap', text: ' — what follows is still in the archive’s hand, and becomes type as she reaches it.' }));
        unread[0].before(mark);
        unread.forEach((b) => { LG.Asemic.veil(b, 'archive'); b.classList.add('unread'); });
        io = new IntersectionObserver((es) => es.forEach((e) => {
          if (!e.isIntersecting) return;
          const b = e.target; io.unobserve(b);
          LG.state.seen.add(b.dataset.blk); b.classList.remove('unread');
          LG.Asemic.resolve(b, { rate: 34 }).then(() => LG.Asemic.unveilNow(b));
        }), { root, rootMargin: '0px 0px -38% 0px' });
        requestAnimationFrame(() => unread.forEach((b) => io.observe(b)));
      }
      const onResize = () => relayout();
      window.addEventListener('resize', onResize);
      // the text settles (fonts arrive, script becomes type): the margins follow it, once per frame
      let roT = 0, lastH = 0;
      const ro = new ResizeObserver(() => { const h = reading.offsetHeight; if (h === lastH) return; lastH = h; cancelAnimationFrame(roT); roT = requestAnimationFrame(relayout); });
      ro.observe(reading);

      return () => { ro.disconnect(); if (io) io.disconnect(); document.removeEventListener('keydown', onKey); document.removeEventListener('keyup', onSelKey); window.removeEventListener('resize', onResize); root.removeEventListener('scroll', onScroll); if (LG.Summon) LG.Summon.abort(); };
    },
  };
})();

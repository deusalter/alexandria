/* Legenda — studio.js : Book III, Of Writing. Her manuscripts, in her typescript face, in ink.
 * Nothing on this leaf is ever asemic except what an agent has left unread in the outer margin:
 * she has read every word of her own chapter.
 * The #summon route mounts this same leaf with a summons already under way.
 */
(function () {
  'use strict';
  const LG = window.LG, A = LG.A, el = LG.el, M = LG.Margin;
  const ORD = ['', 'One', 'Two', 'Three', 'Four', 'Five'];
  /* where, in chapter 7, each thing in the margins belongs (paragraph index, or the title) */
  const PLACE = { 'ms-unlit/07': { '7c3b5de': 3, e41c9d2: 't', '0d8f6b4': 0, 'h-2021-02-14': 18, 'h-2021-02-15': 22, 'h-2022-11-03': 't', 'h-2026-06-02': 16, 'cl-i-06': 25, 'cx-i-03': 't', 'ag-i-03': 18 } };
  const HERS = { 'ms-unlit/07': ['h-2022-11-03', 'h-2026-06-02', 'h-2021-02-14', 'h-2021-02-15'] };

  function plain(md) {
    const ems = []; let out = '', last = 0, m; const re = /\*([^*]+)\*/g;
    while ((m = re.exec(md))) { out += md.slice(last, m.index); ems.push([out.length, out.length + m[1].length]); out += m[1]; last = m.index + m[0].length; }
    return { text: out + md.slice(last), ems };
  }
  const words = (s) => (s.trim().match(/\S+/g) || []).length;
  const cut = (s, n) => { const w = s.split(' '); return w.length > n ? w.slice(0, n).join(' ').replace(/[,;:]$/, '') + '…' : s; };

  LG.state.drafts = LG.state.drafts || {};

  LG.surfaces.studio = {
    mount(root, args, route) {
      let id = args.join('/');
      if (A.typeOf(id) === 'manuscript') { const m0 = A.get(id); id = (m0.chapters.find((c) => c.text) || m0.chapters[0]).id; }
      if (A.typeOf(id) !== 'chapter') id = 'ms-unlit/07';
      const summoning = route && route.name === 'summon';
      const ch = A.get(id), ms = A.get(ch.manuscriptId);
      const ci = ms.chapters.indexOf(ch);
      const part = ms.parts.find((p) => p.n === ch.part);
      const src = (LG.state.drafts[id] && LG.state.drafts[id].paras) || (ch.text || ch.opening || []).map((p) => ({ md: p }));
      const full = !!ch.text;
      const place = PLACE[id] || {};

      const surface = el('div', { class: 'surface' });
      const leaf = el('div', { class: 'textleaf studio' });
      const col = el('div', { class: 'col' });
      const hers = el('div', { class: 'margin hers' }), theirs = el('div', { class: 'margin theirs' });
      leaf.append(col, hers, theirs);
      surface.append(leaf); root.append(surface);

      /* ---- opener */
      const opener = el('header', { class: 'opener' });
      const over = el('div', { class: 'over' });
      over.append(LG.Asemic.numeral(ch.n, 13), el('span', { class: 'caps', text: ms.title + (part ? ' · Part ' + ORD[part.n] + ', ' + part.title : '') + (part && part.span ? ' · ' + part.span : '') }));
      const h1 = el('h1', { text: ch.title });
      const under = el('div', { class: 'under' });
      const count = el('b', { text: ch.words.toLocaleString() });
      under.append(count, ' words · ' + ch.status + (ch.lastEdited ? ' · last touched ' + LG.fmtDate(ch.lastEdited) : '') + (ch.formerTitle ? ' · formerly “' + ch.formerTitle + '”' : ''));
      opener.append(over, h1, under);
      if (ch.summary) opener.append(el('div', { class: 'summary', text: ch.summary }));
      col.append(opener);

      /* ---- what the hands have left here: decide keys before the text is set */
      const marks = {}; // para index -> [{start,end,id,key}]
      const paraOf = (quote) => src.findIndex((p) => plain(p.md != null ? p.md : p.text).text.includes(quote));
      const items = [];
      let letter = 0; const nextKey = () => String.fromCharCode(97 + letter++);
      A.summons.forEach((s) => {
        if (s.anchor.ref !== id) return;
        if (LG.state.residues[s.id] === 'rubbed') return;
        items.push({ s, at: Math.max(0, paraOf(s.anchor.quote)) });
      });
      A.agents.forEach((ag) => ag.memory.interpretations.forEach((i) => { if (i.target === id) items.push({ i, at: place[i.id] != null ? place[i.id] : 't' }); }));
      A.discoveries.forEach((d) => {
        const n = d.nodes.find((x) => x.ref === id); if (!n) return;
        const st = LG.discoveryStatus(d); if (st === 'dismissed') return;
        items.push({ d, n, at: Math.max(0, paraOf(n.quote)) });
      });
      const ordOf = (at) => (at === 't' ? -1 : at);
      items.sort((a, b) => ordOf(a.at) - ordOf(b.at));
      items.forEach((it) => {
        it.key = nextKey();
        const q = it.s ? it.s.anchor.quote : it.d ? it.n.quote : null;
        if (q && it.at !== 't') {
          const t = plain(src[it.at].md != null ? src[it.at].md : src[it.at].text).text, k = t.indexOf(q);
          if (k >= 0) (marks[it.at] = marks[it.at] || []).push({ start: k, end: k + q.length, id: it.s ? it.s.id : it.d.id, cls: 'an-agent', key: it.key, keyCls: 'ag' });
        }
      });

      /* ---- the chapter */
      const writing = el('div', { class: 'writing', contenteditable: 'true', spellcheck: 'false' });
      src.forEach((p, i) => {
        const pl = p.md != null ? plain(p.md) : { text: p.text, ems: [] };
        const node = el('p', { 'data-i': i, html: M.ranges(pl.text, marks[i] || [], pl.ems) });
        if (p.touched) node.classList.add('touched');
        writing.append(node);
      });
      LG.$$('sup.k', writing).forEach((k) => k.setAttribute('contenteditable', 'false'));
      col.append(writing);
      if (!full) {
        const stub = el('div', { class: 'stub' });
        stub.textContent = ch.words === 0 ? 'Not written. The file exists in the repository and is empty.'
          : src.length ? 'Here this book’s copy of the chapter breaks off. It runs to ' + ch.words.toLocaleString() + ' words in ' + ms.repo.name + '; only its opening was carried over.'
            : 'This chapter is in the repository (' + ch.words.toLocaleString() + ' words) and has not been carried into this book. Its place is kept.';
        col.append(stub);
      }
      /* colophon: the repository, stated plainly */
      const file = (ms.repo.tree || []).find((f) => new RegExp('/' + String(ch.n).padStart(2, '0') + '-').test(f)) || '';
      const colo = el('div', { class: 'colophon' });
      const dirty = el('span', { text: 'no paragraph touched since head' });
      colo.append(el('div', { html: '<b>' + LG.esc(ms.repo.name) + '</b> · ' + LG.esc(ms.repo.branch) + ' @ <b>' + LG.esc(ms.repo.head) + '</b> · ' + ms.repo.commits + ' commits since ' + LG.fmtDate(ms.repo.firstCommit) + ' · last sync ' + LG.fmtDate(ms.repo.lastSync.slice(0, 10)) + ', ' + ms.repo.lastSync.slice(11, 16) }));
      const l2 = el('div'); l2.append(file ? file + ' · ' : '', dirty); colo.append(l2);
      col.append(colo);
      const prev = ms.chapters[ci - 1], next = ms.chapters[ci + 1];
      const end = el('div', { class: 'endmark' });
      end.append(el('div', { class: 'cap', html: (prev ? '<a href="#studio/' + prev.id + '">← ' + prev.n + '. ' + LG.esc(prev.title) + '</a>' : '') + (prev && next ? ' &nbsp;·&nbsp; ' : '') + (next ? '<a href="#studio/' + next.id + '">' + next.n + '. ' + LG.esc(next.title) + ' →</a>' : '') }));
      col.append(end);

      const paraEl = (i) => LG.$('p[data-i="' + i + '"]', writing) || writing.firstElementChild || opener;
      const anchorAt = (at, markId) => () => (markId && LG.$('.an[data-a~="' + markId + '"]', writing)) || (at === 't' || at == null ? h1 : paraEl(at));

      /* ---- inner margin: her own notes on this chapter. Commits and journal, both in ink. */
      function buildHers() {
        hers.innerHTML = '';
        ms.repo.recentCommits.filter((c) => new RegExp('^ch' + ch.n + '\\b').test(c.message)).forEach((c) => {
          const n = el('div', { class: 'mn mn-human mn-commit', 'data-for': c.hash });
          const kd = el('div', { class: 'kd' });
          kd.append(el('span', { class: 'hash', text: c.hash }), el('span', { text: LG.fmtDate(c.date) }), el('span', { class: 'kind', text: 'commit' }));
          n.append(kd, el('div', { class: 't', text: c.message.replace(/^ch\d+:?\s*/, '') }));
          n._anchor = anchorAt(place[c.hash] != null ? place[c.hash] : 't');
          hers.append(n);
        });
        const list = HERS[id] ? HERS[id].map((x) => A.get(x)) : A.memories.filter((m) => m.voice === 'human' && (m.links || []).includes(id)).slice(-3);
        list.forEach((m) => {
          const y = LG.year(m.date);
          const n = el('div', { class: 'mn mn-human' + (y <= 2014 ? ' older' : y <= 2019 ? ' old' : ''), 'data-for': m.id });
          const kd = el('div', { class: 'kd' });
          kd.append(el('span', { text: LG.fmtDate(m.date) }), el('span', { class: 'kind', text: m.kind.replace('-', ' ') }));
          n.append(kd, M.lead(el('div', { class: 't', html: LG.md(cut(m.text[0], 34)) })));
          n.append(el('a', { class: 'see', text: '“' + m.title + '”, in Book IV', onclick: () => LG.follow(m.id) }));
          n._anchor = anchorAt(place[m.id] != null ? place[m.id] : 't');
          hers.append(n);
        });
      }

      /* ---- outer margin: the agents' slips */
      function buildTheirs() {
        theirs.innerHTML = '';
        items.forEach((it) => {
          if (it.s) {
            const s = it.s; if (LG.state.residues[s.id] === 'rubbed') return;
            if (summoning && s.id === 's-07' && !it.done) return; // it is about to be written
            const res = LG.state.residues[s.id];
            const sl = M.slip({
              agent: s.agent, id: s.id, key: it.key, kind: 'gloss', meta: 'gloss · summoned ' + LG.fmtDate(s.date), paras: [s.residue.gloss.replace(/\s*—\s*\w+$/, '')],
              sees: s.residue.crossrefs.map((c) => ({ label: c.label, to: c.to })), mem: s.residue.memory, anchor: anchorAt(it.at, s.id), hers: res && res.hers,
              more: { label: 'the whole exchange, replayed', to: null },
            });
            theirs.append(sl);
            const more = sl.querySelector('.see:last-child'); if (more) more.onclick = (e) => { e.stopPropagation(); sl.remove(); summon(it); };
          } else if (it.i) {
            const i = it.i, sealed = !LG.isRead(i.id);
            const cutIt = i.text.split(' ').length > 34;
            theirs.append(M.slip({
              agent: i.agent, id: i.id, key: it.key, kind: 'interpretation', meta: 'a reading · ' + i.confidence.toFixed(2), date: i.date, sealed,
              paras: ['*' + i.title + '.* ' + cut(i.text, 34)], anchor: anchorAt(it.at), more: cutIt ? { label: 'the whole reading, in Book V', to: i.id } : null, onOpen: relayout,
            }));
          } else {
            const d = it.d, st = LG.discoveryStatus(d), isNew = st === 'new' && !LG.isRead(d.id);
            const sl = M.slip({
              agent: d.agent, id: d.id, key: it.key, kind: 'discovery', meta: isNew ? 'an undeciphered leaf' : 'a graft · ' + st, date: d.date, sealed: isNew,
              paras: ['*' + d.title + '.* ' + cut(d.thesis, 26)], anchor: anchorAt(it.at, d.id), more: { label: 'the plate, in Book VI', to: d.id },
            });
            if (isNew) sl.addEventListener('click', (e) => { e.stopImmediatePropagation(); LG.go('discovery/' + d.id); }, true);
            theirs.append(sl);
          }
        });
      }
      function relayout() { M.layout(leaf); }
      function summon(it, auto) {
        const p = LG.Summon.run({
          leaf, margin: theirs, surface: 'studio', summons: it.s, auto: !!auto, key: it.key, anchor: anchorAt(it.at, it.s.id), relayout,
          done: () => { it.done = true; buildTheirs(); relayout(); }, cancel: () => { relayout(); },
        });
        relayout();
        return p;
      }
      buildHers(); buildTheirs(); M.wire(leaf);

      /* ---- the stem: the manuscript's chapters, by length and state */
      const stem = el('nav', { class: 'stem', 'aria-label': 'Chapters' });
      stem.append(el('div', { class: 'ttl', text: ms.title }));
      const maxW = Math.max(...ms.chapters.map((c) => c.words));
      let lastPart = null;
      ms.chapters.forEach((c) => {
        if (lastPart != null && c.part !== lastPart) stem.append(el('div', { class: 'part' }));
        lastPart = c.part;
        const b = el('button', { class: c.status + (c.id === id ? ' on' : '') + (c.text || c.opening ? '' : ' none'), title: c.n + '. ' + c.title + ' — ' + c.words.toLocaleString() + ' words, ' + c.status, onclick: () => LG.go('studio/' + c.id) });
        b.append(el('span', { class: 'n', text: c.n }), el('span', { class: 'bar', style: { width: Math.max(4, Math.round((c.words / maxW) * 58)) + 'px' } }));
        stem.append(b);
      });
      const others = el('div', { class: 'others' });
      A.manuscripts.forEach((m) => others.append(el('button', { class: m.id === ms.id ? 'on' : '', text: m.title, onclick: () => LG.go('studio/' + m.id) })));
      stem.append(others);
      surface.append(stem);

      /* ---- writing */
      let touched = src.filter((p) => p.touched).length;
      function save() {
        const paras = LG.$$('p', writing).map((p) => {
          const i = p.dataset.i, was = i != null ? src[+i] : null;
          if (was && !p.classList.contains('touched')) return was;
          const c = p.cloneNode(true); LG.$$('sup, svg', c).forEach((x) => x.remove());
          return { text: c.textContent, touched: true };
        });
        LG.state.drafts[id] = { paras };
        touched = paras.filter((p) => p.touched).length;
        const w = paras.reduce((n, p) => n + words(p.md != null ? plain(p.md).text : p.text), 0);
        if (full) count.textContent = w.toLocaleString();
        dirty.textContent = touched ? touched + ' paragraph' + (touched > 1 ? 's' : '') + ' touched since head, held on this leaf only' : 'no paragraph touched since head';
        head(full ? w : ch.words);
      }
      let saveT = 0;
      writing.addEventListener('input', () => {
        const s = window.getSelection(); const n = s && s.anchorNode; const p = n && (n.nodeType === 1 ? n : n.parentElement).closest('.writing > *');
        if (p) { p.classList.add('touched'); if (p.tagName !== 'P') { /* chrome may leave a div */ } }
        // the margins hold still while the caret is in the leaf; they settle when she lifts the pen
        clearTimeout(saveT); saveT = setTimeout(() => { save(); if (document.activeElement !== writing) relayout(); }, 350);
        LG.quiet(true);
      });
      writing.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== writing) relayout(); }, 60));
      /* @ : call a hand to the sentence under the pen */
      function rangeIn(p, s, e) {
        const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement.closest('sup, svg') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
        const r = document.createRange(); let t = 0, set = false;
        while (w.nextNode()) {
          const n = w.currentNode, L = n.nodeValue.length;
          if (!set && s <= t + L) { r.setStart(n, s - t); set = true; }
          if (set && e <= t + L) { r.setEnd(n, e - t); return r; }
          t += L;
        }
        return null;
      }
      function askHere() {
        const s = window.getSelection(); if (!s.rangeCount) return false;
        const r0 = s.getRangeAt(0);
        const p = (r0.startContainer.nodeType === 1 ? r0.startContainer : r0.startContainer.parentElement).closest('.writing > p');
        if (!p) return false;
        let a = M.offsetIn(p, r0.startContainer, r0.startOffset), b = M.offsetIn(p, r0.endContainer, r0.endOffset);
        const c = p.cloneNode(true); LG.$$('sup, svg', c).forEach((x) => x.remove());
        const text = c.textContent;
        if (b - a < 2) { // the sentence the caret is in
          const re = /[^.?!]+[.?!]+["”’)]*\s*/g; let m; a = 0; b = text.length;
          while ((m = re.exec(text))) { if (r0.startOffset != null && M.offsetIn(p, r0.startContainer, r0.startOffset) <= m.index + m[0].length) { a = m.index; b = m.index + m[0].trimEnd().length; break; } }
        }
        const quote = text.slice(a, b).trim(); if (!quote) return false;
        LG.$$('.an[data-a~="sum-live"]', writing).forEach(unwrap);
        const r = rangeIn(p, a, b); let span = null;
        if (r) { try { span = el('span', { class: 'an an-agent', 'data-a': 'sum-live' }); r.surroundContents(span); } catch (e) { span = null; } }
        const anchor = () => LG.$('.an[data-a~="sum-live"]', writing) || p;
        const back = () => { LG.$$('.an[data-a~="sum-live"]', writing).forEach(unwrap); relayout(); };
        LG.Summon.compose({
          leaf, margin: theirs, surface: 'studio', ref: id, quote, fullText: LG.$$('p', writing).map((x) => x.textContent).join('\n\n'), anchor, relayout,
          cancel: () => { back(); writing.focus(); },
          matchRecord: (agent) => A.summons.find((x) => x.agent === agent && x.anchor.ref === id && (x.anchor.quote.includes(quote.slice(0, 30)) || quote.includes(x.anchor.quote.slice(0, 30)))) || null,
        });
        return true;
      }
      function unwrap(span) { const par = span.parentNode; while (span.firstChild) par.insertBefore(span.firstChild, span); span.remove(); par.normalize(); }
      writing.addEventListener('keydown', (e) => {
        if (e.key === '@' && !e.ctrlKey && !e.metaKey) { if (askHere()) e.preventDefault(); }
        else if (e.key === 'Escape') writing.blur();
      });

      /* ---- running head */
      function head(w) {
        LG.setHead({ book: 'studio', sub: ms.title, guide: [ch.title], where: 'ch. ' + ch.n + ' · ' + w.toLocaleString() + ' words', folio: ch.n });
      }
      head(ch.words);
      const onKey = (e) => {
        const t = e.target; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName))) return;
        if (e.metaKey || e.ctrlKey || e.altKey || LG.over.classList.contains('open')) return;
        if (e.key === ']' && next) LG.go('studio/' + next.id);
        else if (e.key === '[' && prev) LG.go('studio/' + prev.id);
        else if (e.key === 'Enter' || e.key === 'i') { e.preventDefault(); writing.focus(); }
      };
      document.addEventListener('keydown', onKey);
      const onScroll = () => { if (root.scrollTop > 40) LG.quiet(true); };
      root.addEventListener('scroll', onScroll, { passive: true });
      const onResize = () => relayout();
      window.addEventListener('resize', onResize);
      relayout();

      /* ---- #summon : she asked this on 30 May; it is being answered now */
      let timer = 0;
      if (summoning) {
        const it = items.find((x) => x.s && x.s.id === 's-07');
        if (it) {
          const a = anchorAt(it.at, 's-07')();
          root.scrollTop = Math.max(0, a.getBoundingClientRect().top + root.scrollTop - window.innerHeight * 0.3);
          timer = setTimeout(() => summon(it, true), 450);
        }
      }
      // the draft settles (fonts arrive): the margins follow, but never while she is writing
      let roT = 0, lastH = 0;
      const ro = new ResizeObserver(() => { const h = writing.offsetHeight; if (h === lastH || document.activeElement === writing) return; lastH = h; cancelAnimationFrame(roT); roT = requestAnimationFrame(relayout); });
      ro.observe(writing);
      return () => { ro.disconnect(); clearTimeout(timer); clearTimeout(saveT); document.removeEventListener('keydown', onKey); window.removeEventListener('resize', onResize); root.removeEventListener('scroll', onScroll); LG.Summon.abort(); };
    },
  };
})();

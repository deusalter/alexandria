// library.js — ring IV. The page seen from far enough off that it is one title among the
// others: a short-title catalogue of everything she owns and everything written here, set as one
// continuous text in six columns that flows round the title page of whichever entry is in hand.
(function () {
  'use strict';
  const { A, el } = App;
  let stage = null, S = { sort: 'author', id: null, order: [] };

  const workOf = (ref) => {
    if (!ref || typeof ref !== 'string') return null;
    if (ref.startsWith('w-')) return ref;
    if (ref.startsWith('p-')) { const p = A.get(ref); return p && p.workId; }
    if (ref.startsWith('t-')) { const t = A.get(ref.split(':')[0]); return t && t.workId; }
    return null;
  };
  // who has written about which book
  let seen = null;
  function glossators() {
    if (seen) return seen;
    seen = {};
    const put = (ref, ag) => { const w = workOf(ref); if (w) (seen[w] = seen[w] || new Set()).add(ag); };
    for (const ag of A.agents) for (const k in ag.memory) for (const it of ag.memory[k]) {
      put(it.target, ag.id);
      (it.evidence || []).forEach(e => put(e.ref, ag.id));
      (it.sources || []).forEach(e => put(e.ref || e, ag.id));
    }
    for (const d of A.discoveries) d.nodes.forEach(n => put(n.ref, d.agent));
    return seen;
  }

  const yearOf = (w) => (w.yearLabel && w.yearLabel.length <= 9 ? w.yearLabel : String(w.year < 0 ? -w.year + ' BC' : w.year));

  function entries() {
    const out = [];
    const U = App.U;
    const P = (id, runs, o) => out.push(Object.assign({ id, runs, rest: U(11), align: 'left' }, o || {}));
    const head = (t, gap) => out.push({ id: '', runs: [{ t, c: 'cat-h', nohy: true }], align: 'left', gap: gap == null ? 1 : gap, head: true });

    // the title of the catalogue itself
    out.push({ id: '', runs: [{ t: 'A catalogue', c: 'cat-t' }], align: 'left', head: true });
    out.push({ id: '', runs: [{ t: 'of the books, the manuscripts, the hand and the glossators of ' }, { t: 'Ines Varley', c: 'q-h' }, { t: ', at Leith; ' + (S.sort === 'author' ? 'in order of author' : S.sort === 'accession' ? 'in the order they came' : 'most written-in first') + '.' }], align: 'left', head: true, cls: 'cat-sub' });

    head('The hand');
    for (const m of A.manuscripts) {
      const n = m.chapters.length;
      P(m.id, [{ t: m.title, c: 'q-h rm' }, { t: m.subtitle ? '. ' + m.subtitle : '', c: 'q-h' }, { t: '. ' + (m.kind === 'essays' ? 'Essays' : 'A novel') + ', begun ' + m.started.slice(0, 4) + '; ' + n + ' ' + (m.kind === 'essays' ? 'essays' : 'chapters') + ', ' + m.words.toLocaleString('en') + ' words. ', c: 'q-h' }, { t: m.status.split(' — ').pop(), c: 'q-h' }]);
    }
    P('hand', [{ t: 'Memory', c: 'q-h rm' }, { t: '. Journals, letters, lists, reading-logs, voice notes; ' + A.memories.length + ' leaves, ' + A.meta.earliest.slice(0, 4) + '–' + A.meta.today.slice(0, 4) + '.', c: 'q-h' }]);
    P('canons', [{ t: 'Parallels', c: 'b' }, { t: '. ' + A.discoveries.length + ' canons proposed by the glossators: ' }, { t: A.discoveries.filter(d => Discovery.statusOf(d) === 'kept').length + ' kept', c: 'c-h' }, { t: ', ' + A.discoveries.filter(d => Discovery.statusOf(d) === 'contested').length + ' contested, ' + A.discoveries.filter(d => Discovery.statusOf(d) === 'dismissed').length + ' struck, ' + A.discoveries.filter(d => Discovery.statusOf(d) === 'new').length + ' unread.' }]);

    head('The glossators');
    for (const ag of A.agents) {
      const v = App.V[ag.id], m = ag.memory;
      P(ag.id, [{ t: v.sig + ' ', c: v.q + ' b' }, { t: ag.name + ', ' + ag.temperament.toLowerCase() + '. ' + m.understanding.length + ' understandings, ' + m.interpretations.length + ' readings, ' + m.hypotheses.length + ' hypotheses; since ' + App.date(ag.since) + '.', c: v.q }]);
    }

    head('The books');
    const g = glossators();
    let ws = [...A.works];
    if (S.sort === 'author') ws.sort((a, b) => a.authorSort.localeCompare(b.authorSort) || a.year - b.year);
    else if (S.sort === 'accession') ws.sort((a, b) => a.acquired.localeCompare(b.acquired));
    else ws.sort((a, b) => b.annotationCount - a.annotationCount);
    let lastKey = '';
    ws.forEach(w => {
      const own = w.author === 'Ines Varley';
      const [sur, given] = w.authorSort.split(', ');
      const key = S.sort === 'author' ? sur[0].toUpperCase() : S.sort === 'accession' ? w.acquired.slice(0, 4) : '';
      const q = own ? 'q-h ' : '';
      const runs = [{ t: sur, c: q + 'sc au' }, { t: (given ? ', ' + given.replace(/\.$/, '') : '') + '. ', c: q || undefined },
        { t: w.title, c: (own ? 'q-h rm' : 'i') + (w.status === 'abandoned' ? ' struck' : '') },
        { t: (w.translator ? ', tr. ' + w.translator.split(' ').pop() : '') + ', ' + yearOf(w) + '.', c: q || undefined, nohy: true }];
      const st = w.status === 'reading' ? 'rdg' : w.status === 'reference' ? 'ref.' : w.status === 'abandoned' ? 'left off' : w.timesRead > 1 ? '×' + w.timesRead : '';
      if (st) runs.push({ t: ' ' + st, c: 'sc pale', nohy: true });
      if (w.annotationCount) runs.push({ t: ' ' + w.annotationCount, c: 'cnt c-h', nohy: true });
      if (g[w.id]) App.agents.forEach(a => { if (g[w.id].has(a)) runs.push({ t: ' ' + App.V[a].sig, c: 'cnt-ag ' + App.V[a].q, nohy: true }); });
      if (key !== lastKey && S.sort === 'author') out.push({ id: '', runs: [{ t: key, c: 'cat-init', nohy: true }], align: 'left', gap: 1, head: true });
      P(w.id, runs, key !== lastKey && S.sort !== 'author' ? { hang: { t: key, c: 'cat-key' } } : null);
      lastKey = key;
    });
    out.push({ id: '', runs: [{ t: A.works.length + ' works; ' + A.works.reduce((s, w) => s + w.annotationCount, 0).toLocaleString('en') + ' notes in her hand. A red figure counts her notes in a book; a siglum, a glossator who has written on it. ' + App.date(A.meta.today) + '.', c: 'pale' }], align: 'left', gap: 1, head: true });
    return out;
  }

  function geo() {
    const U = App.U, W = App.W, H = App.H;
    const g = { m: U(36), gut: U(30), lead: U(18), top: U(76), bot: H - U(58) };
    // an even number of columns, each about a catalogue measure wide; the window takes the middle two
    const nc = Math.max(6, 2 * Math.round((W - 2 * g.m + g.gut) / (U(262) + g.gut) / 2));
    g.cw = (W - 2 * g.m - (nc - 1) * g.gut) / nc;
    g.n = Math.floor((g.bot - g.top) / g.lead);
    const c0 = nc / 2 - 1;
    g.tpX = g.m + c0 * (g.cw + g.gut); g.tpW = 2 * g.cw + g.gut;
    const tpLines = Math.min(g.n - 9, Math.round(U(690) / g.lead));
    const above = Math.max(5, Math.floor((g.n - tpLines) / 2) - 1);
    g.tpY = g.top + above * g.lead + U(26);
    g.tpB = g.top + (above + tpLines) * g.lead - U(26);
    g.initX = g.m + (c0 - 1) * (g.cw + g.gut); g.initW = g.cw + g.gut * 0.6;
    g.initY = g.tpY - U(22); g.initH = Math.round((g.tpB - g.tpY) * 0.56);
    g.slots = [];
    for (let c = 0; c < nc; c++) for (let i = 0; i < g.n; i++) {
      const y = g.top + i * g.lead;
      if ((c === c0 || c === c0 + 1) && y + g.lead > g.tpY - U(22) && y < g.tpB + U(22)) continue;
      if (c === c0 - 1 && y + g.lead > g.initY - U(4) && y < g.initY + g.initH + U(10)) continue;
      g.slots.push({ x: g.m + c * (g.cw + g.gut), y, w: g.cw, col: c });
    }
    return g;
  }

  // ── the title page of the entry in hand ──────────────────────────────────────────
  function titlePage(id) {
    const tp = stage.querySelector('.tpage');
    const U = App.U, g = S.g;
    tp.innerHTML = '';
    tp.dataset.id = id;
    initial(id);
    const add = (cls, html) => { const d = el('div', cls, html); tp.appendChild(d); return d; };
    const e = App.esc;
    const t = A.typeOf(id);
    let open = null, openLabel = '';
    if (t === 'work') {
      const w = A.get(id);
      const own = w.author === 'Ines Varley';
      tp.className = 'tpage' + (own ? ' own' : '');
      add('tp-au', e(w.author));
      const [main, sub] = w.title.split(/;\s*|:\s+/);
      add('tp-t' + (main.length > 26 ? ' long' : ''), e(main));
      if (sub) add('tp-sub', e(sub));
      add('tp-meta', [w.translator ? 'translated by ' + e(w.translator) : '', e(w.yearLabel)].filter(Boolean).join(' &nbsp;·&nbsp; '));
      add('tp-rule', '');
      add('tp-note f-handsm', '<span class="i">' + e(w.note) + '</span>');
      // a passage she kept, or the way in
      const px = (w.passages || []).slice().sort((a, b) => a.text.length - b.text.length)[0];
      if (w.anchorTexts.length) {
        const tx = A.get(w.anchorTexts[0]);
        open = '#reader/' + tx.id; openLabel = 'open at ' + tx.label.replace('Chapter', 'ch.') + ', ' + tx.title;
      }
      if (px && !own) {
        let txt = px.text.split('\n').join(' ');
        if (txt.length > 380) { const cut = txt.slice(0, 380); txt = cut.slice(0, Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '), 200) + 1) + ' …'; }
        const box = add('tp-px', '');
        const w0 = g.tpW - U(110);
        const lines = Typeset.flow([{ runs: [{ t: txt }] }], (k) => ({ x: 0, y: k * U(20), w: w0 }), { base: 'f-bookfn', tol: 3 });
        box.style.width = w0 + 'px'; box.style.height = (lines.length * U(20)) + 'px';
        Typeset.paint(box, lines, { fontSize: App.fs('f-bookfn') });
        add('tp-loc', e(px.loc) + (w.passages.length > 1 ? ' &nbsp;·&nbsp; ' + w.passages.length + ' passages kept' : ''));
      }
      const who = glossators()[w.id];
      const bits = [e(w.edition), 'acquired ' + App.date(w.acquired) + (w.timesRead ? ' &nbsp;·&nbsp; read ' + (w.timesRead === 1 ? 'once' : w.timesRead + ' times') : ''),
        (w.annotationCount ? '<span class="c-h">' + w.annotationCount + ' notes in her hand</span>' : 'unmarked') + (who ? ' &nbsp;·&nbsp; ' + App.agents.filter(a => who.has(a)).map(a => '<span class="' + App.V[a].q + '">' + App.V[a].sig + '</span>').join(' ') : '')];
      add('tp-foot', bits.map(b => '<div>' + b + '</div>').join(''));
    } else if (t === 'manuscript') {
      const m = A.get(id);
      tp.className = 'tpage own';
      add('tp-au', 'Ines Varley');
      add('tp-t', e(m.title));
      if (m.subtitle) add('tp-sub', e(m.subtitle));
      add('tp-meta', e(m.status));
      add('tp-rule', '');
      add('tp-note f-handsm', e(m.premise));
      add('tp-epi', '<span class="q-book">' + e(m.epigraph.text) + '</span><br><span class="sc">' + e(m.epigraph.source) + '</span>');
      add('tp-foot', '<div>' + m.chapters.length + ' ' + (m.kind === 'essays' ? 'essays' : 'chapters') + ' &nbsp;·&nbsp; ' + m.words.toLocaleString('en') + ' of ' + m.targetWords.toLocaleString('en') + ' words</div><div class="f-cx" style="font-size:.8125rem">' + e(m.repo.name) + ' @ ' + m.repo.head + ' · ' + m.repo.commits + ' commits since ' + App.date(m.repo.firstCommit) + '</div>');
      const ch = id === 'ms-unlit' ? 'ms-unlit/07' : m.chapters[0].id;
      open = '#studio/' + ch; openLabel = 'open at ' + App.roman(A.get(ch).n) + ', ' + A.get(ch).title;
    } else if (id === 'hand') {
      tp.className = 'tpage own';
      const o = A.meta.owner;
      add('tp-au', e(o.fullName));
      add('tp-t', 'Memory');
      add('tp-meta', A.meta.earliest.slice(0, 4) + '–' + A.meta.today.slice(0, 4));
      add('tp-rule', '');
      add('tp-note f-handsm', e(o.oneLine));
      const k = {}; A.memories.forEach(m => { const q = m.kind.replace('-received', ''); k[q] = (k[q] || 0) + 1; });
      add('tp-foot', '<div>' + Object.keys(k).map(q => k[q] + ' ' + q + (k[q] > 1 && !/s$/.test(q) ? 's' : '')).join(' &nbsp;·&nbsp; ') + '</div>');
      open = '#human-memory/h-2019-03-17'; openLabel = 'open at 17 iii 2019, Snow-blind';
    } else if (id === 'canons') {
      tp.className = 'tpage';
      add('tp-au', 'the glossators propose; she disposes');
      add('tp-t', 'Parallels');
      add('tp-meta', 'canons i–' + App.roman(A.discoveries.length));
      add('tp-rule', '');
      add('tp-list', A.discoveries.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 9).map(d => '<div data-ref="' + d.id + '">' + Discovery.sign(d) + ' <span class="' + App.V[d.agent].q + '">' + e(d.title) + '</span></div>').join(''));
      open = '#discovery/d-01'; openLabel = 'open at canon i, The white on the sheet';
    } else if (t === 'memory') {
      const m = A.get(id), corr = m.voice === 'correspondent';
      tp.className = 'tpage own';
      add('tp-au', e(m.kind.replace('-received', ', received').replace('-', ' ')) + ' &nbsp;·&nbsp; ' + App.date(m.date));
      add('tp-t' + (m.title.length > 26 ? ' long' : ''), e(m.title));
      if (m.place) add('tp-meta', e(m.place));
      add('tp-rule', '');
      const first = (m.text && m.text.length ? m.text : (m.turns || []).map(x => x.text)).join(' ');
      add('tp-epi ' + (corr ? 'f-co' : 'f-handsm'), e(first.length > 260 ? first.slice(0, 258).replace(/\s\S*$/, '') + ' …' : first));
      add('tp-foot', '<div>' + e(m.source) + ' &nbsp;·&nbsp; ' + m.words + ' words</div>');
      open = '#human-memory/' + id; openLabel = 'open the leaf';
    } else if (A.agent(id)) {
      const ag = A.agent(id), v = App.V[id];
      tp.className = 'tpage ag ' + v.tx;
      add('tp-au', e(ag.temperament));
      add('tp-t', e(ag.name));
      add('tp-meta', 'here since ' + App.date(ag.since));
      add('tp-rule', '');
      add('tp-note ' + v.ring, e(ag.self));
      add('tp-foot', '<div>' + ag.memory.understanding.length + ' understandings &nbsp;·&nbsp; ' + ag.memory.interpretations.length + ' readings &nbsp;·&nbsp; ' + ag.memory.hypotheses.length + ' hypotheses &nbsp;·&nbsp; ' + ag.memory.research.length + ' researches</div>');
      open = '#agent-memory/' + id; openLabel = 'open the memory of ' + ag.short;
    }
    S.open = open;
    if (open) { const o = add('tp-open', '<kbd>Enter</kbd> ' + e(openLabel)); o.addEventListener('click', (ev) => { ev.stopPropagation(); App.go(open, tp); }); }
    else add('tp-open none', 'not in the reader: the title page is all there is');
    Typeset.justify(tp);
  }

  // the initial of whatever is in hand, as large as the well beside the title page allows
  const meas = document.createElement('canvas').getContext('2d');
  function initial(id) {
    const g = S.g, box = stage.querySelector('.cat-well');
    if (!box) return;
    const t = A.typeOf(id), it = A.get(id) || A.agent(id);
    const name = id === 'hand' ? 'Memory' : id === 'canons' ? 'Parallels' : t === 'work' ? it.title : t === 'manuscript' ? it.title : t === 'memory' ? it.title : it && it.name ? it.name : '·';
    const ch = (name.replace(/^(The|A|An)\s+/, '').match(/[A-Za-zÀ-ÿ]/) || ['·'])[0].toUpperCase();
    const own = t === 'manuscript' || t === 'memory' || id === 'hand';
    const ag = A.agent(id) ? id : null;
    const fam = own ? 'italic 400 100px Alegreya' : ag === 'claude' ? '300 100px "IBM Plex Sans"' : ag === 'codex' ? '400 100px "IBM Plex Mono"' : ag ? '400 100px "Bricolage Grotesque"' : 'italic 300 100px Newsreader';
    meas.font = fam;
    // the letter's own ink, not its em: it fills the well's height or its width, whichever is less,
    // standing on the well's floor (an SVG baseline, so nothing is guessed)
    const m = meas.measureText(ch);
    const asc = (m.actualBoundingBoxAscent || 70) / 100, desc = Math.max(0, (m.actualBoundingBoxDescent || 0) / 100);
    const inkW = Math.max(0.3, ((m.actualBoundingBoxRight || m.width) + (m.actualBoundingBoxLeft || 0)) / 100);
    const fs = Math.min(g.initH / (asc + desc), g.initW * 0.98 / inkW);
    box.className = 'cat-well' + (own ? ' own' : '') + (ag ? ' ' + App.V[id].c : '');
    Object.assign(box.style, { left: g.initX + 'px', top: g.initY + 'px', width: g.initW + 'px', height: g.initH + 'px', fontSize: fs.toFixed(1) + 'px' });
    const rx = g.initW - Math.max(0, ((m.actualBoundingBoxRight || m.width) - m.width) / 100 * fs) - 2;
    box.innerHTML = '<svg width="' + g.initW + '" height="' + g.initH + '" style="overflow:visible;display:block"><text x="' + rx.toFixed(1) + '" y="' + (g.initH - desc * fs).toFixed(1) + '" text-anchor="end" fill="currentColor" font-size="' + fs.toFixed(1) + '">' + App.esc(ch) + '</text></svg>';
  }
  function mark(id) {
    stage.querySelectorAll('.cat .ln.cur').forEach(l => l.classList.remove('cur'));
    stage.querySelectorAll('.cat .ln[data-b="' + id + '"]').forEach(l => l.classList.add('cur'));
  }
  function hold(id, quiet) {
    S.id = id;
    titlePage(id); mark(id);
    if (!quiet) history.replaceState(null, '', '#library/' + id);
  }

  function enter(args, st) {
    stage = st;
    const g = S.g = geo();
    if (args[0] && (A.get(args[0]) || A.agent(args[0]) || args[0] === 'hand' || args[0] === 'canons')) S.id = args[0];
    if (!S.id) { const m = /^#reader\/(t-[\w-]+)/.exec(App.lastPage || ''); S.id = m && A.get(m[1]) ? A.get(m[1]).workId : 'w-moby-dick'; }
    const paras = entries();
    S.order = paras.filter(p => p.id).map(p => p.id);
    let lines = Typeset.flow(paras, g.slots, { base: 'f-cat', mode: 'greedy', align: 'left', hyphenate: true });
    // a large sheet has room left over: the catalogue goes on into her leaves, latest first, as far as it can
    if (!lines.overflow && g.slots.length - lines.used > 12) {
      const leaves = A.memories.slice().reverse().map(m => ({ id: m.id, runs: [{ t: App.date(m.date) + '  ', c: 'num pale', nohy: true }, { t: m.title, c: m.voice === 'correspondent' ? 'q-co' : 'q-h' }, { t: ' ' + m.kind.replace('-received', ', received').replace('-', ' '), c: 'sc pale', nohy: true }], rest: App.U(11), align: 'left' }));
      const head = [{ id: '', runs: [{ t: 'The leaves', c: 'cat-h', nohy: true }], align: 'left', gap: 1, head: true }];
      let n = leaves.length, best = null;
      while (n > 0) {
        const tryP = paras.concat(head, leaves.slice(0, n));
        const l2 = Typeset.flow(tryP, g.slots, { base: 'f-cat', mode: 'greedy', align: 'left', hyphenate: true });
        if (!l2.overflow) { best = l2; break; }
        n -= Math.max(1, Math.ceil((l2.used - g.slots.length) / 2));
      }
      if (best) lines = best;
    }
    const cat = el('div', 'cat ringIV');
    Typeset.paint(cat, lines, { protrude: false });
    stage.appendChild(cat);
    stage.appendChild(el('div', 'cat-well'));
    const tp = el('div', 'tpage');
    Object.assign(tp.style, { left: g.tpX + 'px', top: g.tpY + 'px', width: g.tpW + 'px', height: (g.tpB - g.tpY) + 'px' });
    stage.appendChild(tp);
    tp.addEventListener('click', () => { if (S.open) App.go(S.open, tp); });
    cat.addEventListener('mouseover', (e) => { const l = e.target.closest('.ln[data-b]'); if (l && l.dataset.b && l.dataset.b !== tp.dataset.id) { titlePage(l.dataset.b); mark(l.dataset.b); } });
    cat.addEventListener('mouseleave', () => { if (tp.dataset.id !== S.id) { titlePage(S.id); mark(S.id); } });
    cat.addEventListener('click', (e) => { const l = e.target.closest('.ln[data-b]'); if (l && l.dataset.b) hold(l.dataset.b); });
    hold(S.id, true);
    App.head('<b>Alexandria</b> &nbsp;·&nbsp; the library of Ines Varley', '<span class="sc">catalogue</span> &nbsp; ' + (S.sort === 'author' ? 'by author' : S.sort === 'accession' ? 'by accession' : 'by her hand'));
    App.foot('ring iv · ' + A.works.length + ' works · ' + A.manuscripts.length + ' manuscripts · ' + A.memories.length + ' leaves', '');
    App.direct([{ k: '↑ ↓', t: 'entry' }, { k: 'Enter', t: 'open' }, { k: 'S', t: 'order: ' + (S.sort === 'author' ? 'author' : S.sort === 'accession' ? 'accession' : 'her hand'), fn: resort }, { k: '/', t: 'leap' }, { k: ']', t: 'the plain' }]);
    // arriving from a page: the page shrinks to its title
    if (App.prevIsland && !App.pendingFrom) App.pendingFrom = App.prevIsland;
    App.arrive(tp);
  }
  function resort() { S.sort = S.sort === 'author' ? 'accession' : S.sort === 'accession' ? 'hand' : 'author'; App.route(); }

  function key(e, typing) {
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return false;
    const i = S.order.indexOf(S.id);
    if (e.key === 'ArrowDown' || e.key === 'j' || e.key === 'ArrowRight') { hold(S.order[Math.min(S.order.length - 1, i + 1)]); return true; }
    if (e.key === 'ArrowUp' || e.key === 'k' || e.key === 'ArrowLeft') { hold(S.order[Math.max(0, i - 1)]); return true; }
    if (e.key === 'Enter') { if (S.open) App.go(S.open, stage.querySelector('.tpage')); return true; }
    if (e.key === 's' || e.key === 'S') { resort(); return true; }
    return false;
  }

  App.surfaces.library = { enter, key, remake: () => App.route() };
})();

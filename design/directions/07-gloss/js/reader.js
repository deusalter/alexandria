// reader.js — a book at the centre. The chapter is broken once into lines at the island's
// measure, made up into leaves, and each leaf is composed with the rings its own text has drawn.
(function () {
  'use strict';
  const { A, el } = App;
  const store = {};            // per text: what she has added this session
  let S = null;                // the open text
  let stage = null;

  const blockText = (b) => b.type === 'stanza' ? b.lines.map(l => l.text).join('\n') : b.text;

  // source text → runs, cut at italics, at every marked range, and at every reference mark
  function sourceRuns(text, base, em, ranges, marks) {
    const len = text.length;
    const cuts = new Set([0, len]);
    const clip = (v) => Math.max(0, Math.min(len, v - base));
    (em || []).forEach(([s, e]) => { cuts.add(clip(s)); cuts.add(clip(e)); });
    (ranges || []).forEach(r => { cuts.add(clip(r.start)); cuts.add(clip(r.end)); });
    (marks || []).forEach(m => { if (m.at >= base && m.at <= base + len) cuts.add(m.at - base); });
    const pts = [...cuts].sort((a, b) => a - b);
    const runs = [];
    const emitMarks = (pos) => (marks || []).forEach(m => { if (m.at - base === pos && !m.done) { m.done = true; runs.push({ t: m.t, c: m.c, a: m.a, atom: true }); } });
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      if (a === b) continue;
      const mid = base + (a + b) / 2;
      const it = (em || []).some(([s, e]) => mid >= s && mid < e);
      const cov = (ranges || []).filter(r => mid >= r.start && mid < r.end);
      const cls = [];
      if (it) cls.push('i');
      if (cov.some(r => r.human)) cls.push('an');
      const run = { t: text.slice(a, b), c: cls.join(' ') || undefined, o: base + a };
      if (cov.length) run.a = { ann: cov.map(r => r.id).join(' ') };
      runs.push(run);
      emitMarks(b);
    }
    return runs;
  }

  // ── what the rings hold for this text ────────────────────────────────────────────
  function collect(text, st) {
    const ids = new Set([text.id]);
    text.blocks.forEach(b => ids.add(b.id));
    text.footnotes.forEach(f => ids.add(f.id));
    const textOf = (id) => A.textOf(id);
    const anns = A.annotationsOn(text.id).concat(st.user).filter(a => !st.gone.has(a.id));
    const glosses = [];
    const covered = new Set();
    for (const s of A.summons) {
      if (!ids.has(s.anchor.ref)) continue;
      if (st.gone.has(s.id) || (st.replay && st.replay === s.id)) { s.residue.memory.forEach(m => covered.add(m)); continue; }
      const bid = s.anchor.ref === text.id ? text.blocks[0].id : s.anchor.ref;
      const loc = A.locate(bid, s.anchor.quote) || { start: 0, end: textOf(bid).length };
      glosses.push({ id: s.id, agent: s.agent, bid, start: loc.start, at: loc.end, lemma: App.lemma(s.anchor.quote), text: s.residue.gloss.replace(/\s+—\s+[\w ]+$/, ''), date: s.date, mem: s.residue.memory[0], kind: 'residue' });
      s.residue.memory.forEach(m => covered.add(m));
    }
    for (const ag of A.agents) for (const it of ag.memory.interpretations) {
      if (!ids.has(it.target) || covered.has(it.id)) continue;
      const bid = it.target === text.id ? text.blocks[0].id : it.target;
      const bt = textOf(bid);
      const m = /“([^”]+)”/.exec(it.title);
      let at = bt.length, start = null;
      if (m) { const ix = bt.toLowerCase().indexOf(m[1].toLowerCase()); if (ix >= 0) { start = ix; at = ix + m[1].length; } }
      if (start == null && /\*\s*$/.test(bt)) at = bt.replace(/\*\s*$/, '').length;
      glosses.push({ id: it.id, agent: ag.id, bid, start, at, title: it.title, text: it.text, date: it.date, conf: it.confidence, mem: it.id, kind: 'interp' });
    }
    for (const g of st.glosses) if (!st.gone.has(g.id)) glosses.push(g);
    return { anns, glosses };
  }

  // ── break the whole text into lines, once ────────────────────────────────────────
  function build() {
    const g = S.g = Page.geo();
    const text = S.text, st = S.st;
    const { anns, glosses } = collect(text, st);
    S.anns = anns; S.glosses = glosses;
    const byBlock = (id) => {
      const ranges = [], marks = [];
      anns.filter(a => a.target === id).forEach(a => {
        ranges.push({ id: a.id, start: a.start, end: a.end, human: true });
        if (a.note || a.editing) marks.push({ at: a.end, t: 'a', c: 'mk mk-h', a: { mk: a.id } });
      });
      glosses.filter(x => x.bid === id).forEach(x => {
        if (x.start != null) ranges.push({ id: x.id, start: x.start, end: x.at });
        marks.push({ at: x.at, t: '1', c: 'mk mk-' + App.V[x.agent].k, a: { mk: x.id } });
      });
      marks.sort((a, b) => a.at - b.at);
      return { ranges, marks };
    };
    const paras = [];
    const indent = App.U(30);
    text.blocks.forEach((b, bi) => {
      const { ranges, marks } = byBlock(b.id);
      if (b.type === 'stanza') {
        let off = 0;
        b.lines.forEach((ln, li) => {
          const runs = sourceRuns(ln.text, off, b.em, ranges, marks);
          const verseQuote = text.form !== 'verse';
          paras.push({ id: b.id, bid: b.id, runs, align: 'left', verse: true, indent: verseQuote ? indent * 1.5 : 0, n: b.n, gapBefore: li === 0 && bi > 0 ? 1 : 0, gapAfter: verseQuote && li === b.lines.length - 1 ? 1 : 0,
            hang: text.form === 'verse' && ln.n % 3 === 0 ? { t: String(ln.n), c: 'vn' } : null, noSec: true });
          off += ln.text.length + 1;
        });
        return;
      }
      const runs = sourceRuns(b.text, 0, b.em, ranges, marks);
      if (b.type === 'speech') runs.unshift({ t: b.speaker + '.  ', c: 'sc spk', nohy: true });
      const prev = text.blocks[bi - 1];
      paras.push({ id: b.id, bid: b.id, runs, indent: bi === 0 || (prev && prev.type === 'stanza') ? 0 : indent, n: b.n, first: bi === 0, calls: b.fn || [] });
    });
    const lines = Typeset.flow(paras, () => ({ x: 0, y: 0, w: g.islW }), { base: 'f-book', strict: true, hyphenPenalty: 60 });
    // the main galley, with blank lines where the text asks for them
    const main = [];
    lines.forEach((ln) => {
      if (ln.first && ln.p.gapBefore && main.length && !main[main.length - 1].blank) main.push({ blank: true });
      main.push(ln);
      if (ln.last && ln.p.gapAfter) main.push({ blank: true });
    });
    // footnotes, in two columns under a waterline
    const fnW = (g.islW - App.U(24)) / 2;
    const fns = {};
    text.footnotes.forEach(f => {
      const { ranges, marks } = byBlock(f.id);
      let off = 0;
      const fp = f.paragraphs.map((p, pi) => {
        const runs = sourceRuns(p, off, (f.em && f.em[pi] || []).map(([s, e]) => [s + off, e + off]), ranges, marks);
        if (pi === 0) runs.unshift({ t: f.mark + ' ', c: 'fnm', atom: true });
        off += p.length + 2;
        return { id: f.id, bid: f.id, runs, indent: pi === 0 ? 0 : App.U(14) };
      });
      fns[f.id] = Typeset.flow(fp, () => ({ x: 0, y: 0, w: fnW }), { base: 'f-bookfn', tol: 2.5, hyphenPenalty: 40 });
    });
    // make up the leaves
    const leaves = [];
    const fl = App.U(20), lead = g.lead;
    const fnH = (n) => n ? App.U(22) + Math.ceil(n / 2) * fl : 0;
    let i = 0, carry = [];
    const titleLines = 4;
    while (i < main.length || carry.length) {
      const leaf = { main: [], fn: [], title: leaves.length === 0, cont: carry.length > 0 };
      const cap = g.islH - (leaf.title ? titleLines * lead : 0);
      let fnl = carry; carry = [];
      // carried-over note first
      if (fnH(fnl.length) > cap - 3 * lead) {
        const rows = Math.floor((cap - App.U(22) - 0) / fl);
        carry = fnl.slice(rows * 2); fnl = fnl.slice(0, rows * 2);
      }
      while (i < main.length && !carry.length) {
        const ln = main[i];
        if (ln.blank) { if (leaf.main.length && (leaf.main.length + 1) * lead + fnH(fnl.length) <= cap) leaf.main.push(ln); i++; continue; }
        const calls = ln.last && ln.p.calls ? ln.p.calls : [];
        let add = [];
        calls.forEach(id => { add = add.concat(fns[id]); });
        const h = (leaf.main.length + 1) * lead;
        if (h + fnH(fnl.length + add.length) <= cap) { leaf.main.push(ln); fnl = fnl.concat(add); i++; continue; }
        if (add.length && h + fnH(fnl.length + 6) <= cap) {
          const rows = Math.floor((cap - h - App.U(22)) / fl);
          const all = fnl.concat(add);
          fnl = all.slice(0, rows * 2); carry = all.slice(rows * 2);
          leaf.main.push(ln); i++;
          break;
        }
        break;
      }
      while (leaf.main.length && leaf.main[leaf.main.length - 1].blank) leaf.main.pop();
      leaf.fn = fnl;
      leaves.push(leaf);
      if (leaves.length > 400) break;
    }
    S.leaves = leaves;
  }

  function leafOf(bid, off) {
    for (let i = 0; i < S.leaves.length; i++) {
      const lf = S.leaves[i];
      for (const ln of lf.main.concat(lf.fn)) {
        if (ln.blank || ln.p.bid !== bid) continue;
        if (off == null || (ln.o0 <= off && off <= ln.o1)) return i;
      }
    }
    return 0;
  }

  // ── compose one leaf ─────────────────────────────────────────────────────────────
  function show(n, quiet) {
    const g = S.g;
    n = Math.max(0, Math.min(S.leaves.length - 1, n));
    const turned = S.leaf !== n && S.shown;
    S.shown = true;
    S.leaf = n;
    if (App.curName === 'reader') App.mark('#reader/' + S.text.id + '/' + (n + 1));
    const leaf = S.leaves[n];
    stage.innerHTML = '';
    const text = S.text, work = A.get(text.workId);
    const U = App.U, lead = g.lead;

    // the island
    const isl = el('div', 'island');
    isl.style.left = g.islX + 'px'; isl.style.top = g.islY + 'px'; isl.style.width = g.islW + 'px'; isl.style.height = g.islH + 'px';
    let y = 0;
    if (leaf.title) {
      const t = el('div', 'chaptitle', '<div class="n">' + App.esc(text.label) + '</div><div class="t">' + App.esc(text.title) + '</div>');
      t.style.left = '0'; t.style.width = g.islW + 'px'; t.style.top = U(4) + 'px';
      isl.appendChild(t);
      y = 4 * lead;
    }
    const mainLines = [];
    leaf.main.forEach((ln) => { if (!ln.blank) { ln.x = (ln.first ? (ln.p.indent || 0) : 0); ln.y = y; mainLines.push(ln); } y += lead; });
    Typeset.paint(isl, mainLines, { fontSize: App.fs('f-book') });
    const textBottom = y;
    // the book's own notes, below the waterline
    let fnTop = null;
    if (leaf.fn.length) {
      const fl = U(20), rows = Math.ceil(leaf.fn.length / 2), fnW = (g.islW - U(24)) / 2;
      const short = n === S.leaves.length - 1 || textBottom + U(22) + rows * fl < g.islH - 4 * lead;
      fnTop = short && !leaf.cont ? textBottom + U(22) : g.islH - rows * fl;
      if (leaf.cont && !leaf.main.length) fnTop = U(22);
      const wl = el('div', 'waterline'); wl.style.left = '0'; wl.style.width = (leaf.cont ? g.islW : U(120)) + 'px'; wl.style.top = (fnTop - U(11)) + 'px';
      isl.appendChild(wl);
      leaf.fn.forEach((ln, i) => { const c = i < rows ? 0 : 1; ln.x = c * (fnW + U(24)) + (ln.first ? (ln.p.indent || 0) : 0); ln.y = fnTop + (c ? i - rows : i) * fl; });
      Typeset.paint(isl, leaf.fn, { fontSize: App.fs('f-bookfn') });
    }
    stage.appendChild(isl);

    // re-key: letters for her notes, numerals for the agents', in reading order on this leaf
    let li = 0, ni = 0;
    const keyOf = {};
    isl.querySelectorAll('.mk').forEach(m => {
      const id = m.dataset.mk;
      if (keyOf[id] == null) keyOf[id] = m.classList.contains('mk-h') ? String.fromCharCode(97 + (li++ % 26)) : String(++ni);
      m.textContent = keyOf[id];
    });
    Typeset.justify(isl);

    const lineTop = (mk) => { const ln = mk.closest('.ln'); return g.islY + parseFloat(ln.style.top); };
    const isFn = (mk) => mk.closest('.ln').classList.contains('f-bookfn');
    const blBook = App.baseline('f-book'), blFn = App.baseline('f-bookfn');
    const anchorFor = (mk, cls) => lineTop(mk) + (isFn(mk) ? blFn : blBook) - App.baseline(cls);
    const blocksHere = [];
    mainLines.concat(leaf.fn).forEach(ln => { if (!blocksHere.includes(ln.p.bid)) blocksHere.push(ln.p.bid); });
    S.blocksHere = blocksHere;

    S.ctx = { isl, keyOf, anchorFor, blocksHere, mid: g.islX + g.islW / 2 };
    stage.appendChild(el('div', 'ringI r1host'));
    stage.appendChild(el('div', 'ringII r2host'));
    paintNotes();
    paintGlosses();
    const pars = parallels();

    // ring III — apparatus: section numbers in the gutter, sources along the foot
    const r3 = el('div', 'ringIII');
    mainLines.forEach(ln => {
      if (!ln.first || ln.p.noSec || !ln.p.n) return;
      const s = el('div', 'secno', String(ln.p.n));
      s.style.left = (g.islX - U(44)) + 'px'; s.style.top = (g.islY + ln.y + U(1)) + 'px';
      r3.appendChild(s);
    });
    const appParas = [];
    blocksHere.forEach(bid => {
      const refs = [];
      const add = (id, why) => { if (id && !refs.some(r => r.id === id) && A.get(id) && A.typeOf(id) !== 'motif') refs.push({ id, why }); };
      S.anns.filter(a => a.target === bid && leafHasAnn(a)).forEach(a => (a.links || []).forEach(l => add(l)));
      A.backlinks(bid).forEach(b => { if (!/^a-/.test(b.from) && !['text', 'host', 'footnote', 'work'].includes(b.rel) && !A.typeOf(b.from).match(/block|footnote/)) add(b.from, b.rel); });
      if (!refs.length) return;
      const runs = [];
      refs.forEach((r, i) => {
        const v = App.voice(r.id);
        if (i) runs.push({ t: ' · ', c: 'pale' });
        runs.push({ t: App.cite(r.id), c: 'ref ' + v.c, a: { ref: r.id }, nohy: true });
      });
      const n = bid.split(':')[1];
      appParas.push({ id: bid, runs, hang: { t: n.startsWith('fn') ? '*' : n, c: 'app-key' }, align: 'left' });
    });
    if (appParas.length) {
      const top = g.appY + (pars.length > 1 ? g.rl : 0);
      const slots = Page.bandSlots(g.islX, top, g.islW, 2, g.appLines - (pars.length > 1 ? 1 : 0), g.rl, U(40));
      const lines = Typeset.flow(appParas, slots, { base: 'f-app', mode: 'greedy', align: 'left', hyphenate: false });
      const box = el('div', 'app');
      Typeset.paint(box, lines, { protrude: false });
      r3.appendChild(box);
    }
    stage.appendChild(r3);

    // catchword: the first word of the next leaf, where a printer puts it
    const next = S.leaves[n + 1];
    if (next) {
      const first = next.main.find(l => !l.blank) || next.fn[0];
      if (first) {
        const pt = first.parts.find(p => !first.p.runs[p.r].atom);
        const w = pt ? first.p.runs[pt.r].t.slice(pt.s, pt.e).split(/\s+/)[0] : '';
        const c = el('div', 'catch ringI', App.esc(w));
        c.style.left = (g.islX + g.islW - U(200)) + 'px'; c.style.width = U(200) + 'px'; c.style.top = (g.islB + U(4)) + 'px';
        stage.appendChild(c);
      }
    }
    Typeset.justify(stage);

    // furniture
    App.head('<b data-ref="' + work.id + '" data-href="#library/' + work.id + '">' + App.esc(work.title.split(';')[0]) + '</b> &nbsp;·&nbsp; ' + App.esc(work.author),
      '<span class="sc">' + App.esc(text.label.replace('Chapter ', 'ch. ')) + '</span> &nbsp; ' + App.esc(text.title));
    const gath = String.fromCharCode(65 + Math.floor(n / 8)) + ((n % 8) + 1);
    App.foot('sig. ' + gath + ' · ' + App.esc(text.source.name) + ' ' + text.source.ebook, (n + 1) + ' / ' + S.leaves.length);
    // scale as an event: the folio, turned, fills the window for a moment and goes back to its corner
    if (turned && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const f = el('div', 'folio-big', String(n + 1));
      document.body.appendChild(f);
      f.addEventListener('animationend', () => f.remove());
    }
    // the chapter's own number, at the size of the leaf, in the white of the left margin: at every
    // ring, as large as the margin allows above the first note or gloss that stands there
    if (leaf.title) {
      const num = (text.label.match(/\d+/) || [App.roman(n + 1)])[0];
      const b = el('div', 'chap-big gone', num);
      const avail = g.r1LX - U(56);
      const top = g.islY - U(6);
      b.style.right = (App.W - g.r1LX + U(20)) + 'px'; b.style.top = top + 'px';
      stage.insertBefore(b, stage.firstChild);
      requestAnimationFrame(() => {
        const lim = [...stage.querySelectorAll('.gl .ln, .nt .ln')].map(l => l.getBoundingClientRect()).filter(r => r.width > 0 && r.left < g.r1LX + U(8) && r.bottom > top).reduce((m, r) => Math.min(m, r.top), App.H - U(60));
        let fs = Math.min(App.H * 0.6, avail / (0.5 * num.length));
        if (fs * 0.74 > lim - top - U(18)) fs = (lim - top - U(18)) / 0.74;
        if (fs < U(110)) return;
        b.style.fontSize = fs.toFixed(1) + 'px';
        b.classList.remove('gone');
      });
    }
    if (!quiet) direct();
    App.arrive(isl);
    if (S.onShow) S.onShow();
  }
  // ring I — her hand, beside the lines it speaks to
  function paintNotes() {
    const g = S.g, U = App.U, { isl, keyOf, anchorFor, mid } = S.ctx;
    const r1 = stage.querySelector('.r1host');
    r1.querySelectorAll('.nt').forEach(e => e.remove());
    const sides = { L: [], R: [] };
    isl.querySelectorAll('.mk-h').forEach(m => {
      const a = S.anns.find(x => x.id === m.dataset.mk);
      if (!a) return;
      const r = m.getBoundingClientRect();
      const item = {
        id: a.id, cls: 'nt' + (a.editing ? ' editing' : ''), anchorY: anchorFor(m, 'f-hand'), ann: a,
        paras: Page.noteParas({ id: a.id, letter: keyOf[a.id], lemma: App.lemma(a.quote, 4), text: a.note, date: a.date, more: a.more })
      };
      sides[r.left < mid ? 'L' : 'R'].push(item);
    });
    // if one side is crowded and the other empty, share
    const bal = (from, to) => { while (sides[from].length - sides[to].length > 2) { const it = sides[from].splice(1, 1)[0]; sides[to].push(it); sides[to].sort((a, b) => a.anchorY - b.anchorY); } };
    bal('L', 'R'); bal('R', 'L');
    const hcol = (x) => ({ x: x + U(14), w: g.r1W - U(14), top: g.top, bottom: g.colBot, lead: g.hl, base: 'f-hand', mode: 'greedy', align: 'left', hyphenate: false, gap: U(10) });
    S.ctx.endL = Page.stack(r1, sides.L, hcol(g.r1LX));
    S.ctx.endR = Page.stack(r1, sides.R, hcol(g.r1RX));
    S.ctx.hasL = sides.L.length > 0; S.ctx.hasR = sides.R.length > 0;
    S.noteItems = sides.L.concat(sides.R);
    if (S.openSide) { const q = S.noteItems.find(n => S.live && n.id === S.live.gl.ann); if (q && q.box) q.box.classList.add('asking'); Page.waiting(r1, S.openSide); }
  }

  // ring II — the agents, each in its own place
  function paintGlosses() {
    const g = S.g, U = App.U, { isl, keyOf, anchorFor } = S.ctx;
    const r2 = stage.querySelector('.r2host');
    r2.querySelectorAll('.gl').forEach(e => e.remove());
    const here = { claude: [], codex: [], antigravity: [] };
    isl.querySelectorAll('.mk-cl, .mk-cx, .mk-ag').forEach(m => {
      const x = S.glosses.find(q => q.id === m.dataset.mk);
      if (!x || here[x.agent].some(i => i.id === x.id)) return;
      const v = App.V[x.agent];
      const paras = Page.glossParas({ id: x.id, agent: x.agent, num: keyOf[x.id], lemma: x.lemma, title: x.title, text: x.text, contested: x.contested,
        tail: x.live ? null : Page.glossTail({ date: x.date, conf: x.conf, mem: x.kind === 'residue' ? x.mem : null }) });
      if (x.cursor) paras[paras.length - 1].runs.push({ t: ' ', c: 'cursor', atom: true });
      here[x.agent].push({ id: x.id, cls: 'gl gl-' + v.k + (x.live ? ' live' : ''), anchorY: anchorFor(m, v.ring), gloss: x, live: !!x.live, data: { agent: x.agent }, paras,
        reserve: x.reserve && x.kind === 'session' ? Page.glossParas({ id: x.id, agent: x.agent, num: keyOf[x.id], lemma: x.lemma, text: x.reserve }) : null });
    });
    // an answer still open (being written, or read before her verdict) takes both rings on its side
    const open = S.live && S.live.gl && (S.live.gl.agent === 'claude' || S.live.gl.agent === 'codex') ? S.live.gl : null;
    stage.querySelectorAll('.nt.waiting, .nt.asking').forEach(n => n.classList.remove('waiting', 'asking'));
    S.openSide = open ? (open.agent === 'claude' ? 'L' : 'R') : null;
    if (open) {
      const side = open.agent === 'claude' ? 'L' : 'R';
      const it = here[open.agent].find(i => i.id === open.id);
      here[open.agent] = [];
      if (it) {
        const q = (S.noteItems || []).find(n => n.id === open.ann);
        if (q && q.box) q.box.classList.add('asking');
        const top = q && q.y1 ? Math.max(g.top, q.y1 + U(14)) : it.anchorY;
        Page.openAnswer(r2, it, side, g, Math.min(top, g.colBot - U(24) * 8), stage.querySelector('.r1host') || stage);
      }
    }
    const wrapL = S.ctx.hasL ? S.ctx.endL : Infinity, wrapR = S.ctx.hasR ? S.ctx.endR : Infinity;
    Page.stack(r2, here.claude, {
      x: g.r2LX + U(14), w: g.r2LW - U(14), top: g.top, bottom: g.colBot, lead: g.rl, base: 'f-cl', gap: U(12),
      widthAt: (yy) => yy > wrapL ? g.r1LX + g.r1W - g.r2LX - U(14) : g.r2LW - U(14)
    });
    Page.stack(r2, here.codex, {
      x: g.r2RX + U(14), w: g.r2RW - U(14), top: g.top, bottom: g.colBot, lead: g.rl, base: 'f-cx', gap: U(12), mode: 'greedy', align: 'left', hyphenate: false,
      xAt: (yy) => yy > wrapR ? g.r1RX + U(14) : g.r2RX + U(14),
      widthAt: (yy) => yy > wrapR ? g.r2RX + g.r2RW - g.r1RX - U(14) : g.r2RW - U(14)
    });
    // Antigravity floats above: the eyebrow, in three columns
    if (here.antigravity.length) {
      const paras = [];
      let live = false;
      here.antigravity.forEach(it => { it.paras.forEach(p => paras.push(p)); if (it.live) live = true; });
      const slots = Page.bandSlots(g.browX + U(14), g.top, g.browW - U(14), 3, Math.round(g.browH / g.rl), g.rl, U(40));
      // a long answer turns the corner and runs down whichever outer column is empty on this leaf,
      // as the outer commentary wraps the page
      const side = !here.codex.length ? 'R' : !here.claude.length ? 'L' : null;
      if (side) {
        const x = side === 'R' ? g.r2RX + U(14) : g.r2LX + U(14), w = (side === 'R' ? g.r2RW : g.r2LW) - U(14);
        for (let y = g.top + g.browH + U(24); y + g.rl <= g.colBot; y += g.rl) slots.push({ x, y, w });
      }
      const lines = Typeset.flow(paras, slots, live ? { base: 'f-ag', mode: 'greedy', align: 'left', hyphenate: false } : { base: 'f-ag', tol: 3, hyphenPenalty: 30 });
      const box = el('div', 'gl gl-ag' + (live ? ' live' : ''));
      box.dataset.id = here.antigravity[0].id; box.dataset.agent = 'antigravity';
      Typeset.paint(box, lines, { fontSize: App.fs('f-ag'), protrude: !live });
      r2.appendChild(box);
    }
    Typeset.justify(r2);
  }

  // parallels: a discovery announces itself where the catchword goes
  function parallels() {
    const g = S.g, U = App.U, blocksHere = S.ctx.blocksHere;
    const r2 = stage.querySelector('.r2host');
    const pars = A.discoveries.filter(d => d.nodes.some(nd => blocksHere.includes(nd.ref)) && Discovery.statusOf(d) !== 'dismissed');
    pars.slice(0, 2).forEach((d, i) => {
      const v = App.V[d.agent];
      const p = el('div', 'parallel ' + v.ring, Discovery.lineHTML(d, blocksHere));
      p.dataset.ref = d.id;
      p.style.left = g.islX + 'px'; p.style.top = (g.islB + U(8) + i * g.rl) + 'px'; p.style.maxWidth = (g.islW - U(110)) + 'px';
      r2.appendChild(p);
    });
    return pars;
  }

  function leafHasAnn(a) { return !!stage.querySelector('.island [data-ann~="' + a.id + '"]'); }

  function direct() {
    if (S.sel) {
      App.direct([
        { t: '‹' + App.esc(App.lemma(S.sel.quote, 4)) + '›', cls: 'dv' },
        { k: 'N', t: 'note', fn: () => act('note') }, { k: 'U', t: 'underline', fn: () => act('under') },
        { k: '@', t: 'summon', fn: () => act('summon') }, { k: 'Esc', t: 'let go', fn: () => { clearSel(); } }
      ]);
    } else if (S.live) {
      Summon.direct(S.live);
    } else {
      App.direct([
        { k: '← →', t: 'leaf' }, { t: 'select words to mark or to summon' },
        { k: '0–5', t: 'rings' }, { k: '/', t: 'leap' }, { k: 'N', t: App.night ? 'day' : 'night', fn: () => App.setNight(!App.night) }
      ]);
    }
  }

  // ── selection → lemma ────────────────────────────────────────────────────────────
  function readSelection() {
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const r = sel.getRangeAt(0);
    const at = (node, off) => {
      let n = node.nodeType === 3 ? node.parentElement : node;
      const sp = n.closest && n.closest('[data-o]');
      const ln = n.closest && n.closest('.island .ln');
      if (!sp || !ln) return null;
      return { bid: ln.dataset.b, o: +sp.dataset.o + (node.nodeType === 3 ? off : 0) };
    };
    const a = at(r.startContainer, r.startOffset), b = at(r.endContainer, r.endOffset);
    if (!a || !b || a.bid !== b.bid || b.o <= a.o) return null;
    const full = A.textOf(a.bid);
    let s = a.o, e = b.o;
    while (s < e && /\s/.test(full[s])) s++;
    while (e > s && /\s/.test(full[e - 1])) e--;
    // a lemma is made of whole words: a selection that starts or ends inside one takes all of it
    const W = /[\p{L}\p{N}’'-]/u;
    while (s > 0 && W.test(full[s - 1]) && W.test(full[s])) s--;
    while (e < full.length && W.test(full[e - 1]) && W.test(full[e])) e++;
    if (e - s < 2) return null;
    return { bid: a.bid, start: s, end: e, quote: full.slice(s, e) };
  }
  function clearSel() { S.sel = null; const s = getSelection(); if (s) s.removeAllRanges(); direct(); }

  let uid = 0;
  function act(kind) {
    const sel = S.sel;
    if (!sel) return;
    const a = { id: 'u-' + (++uid), date: A.meta.today, kind: kind === 'under' ? 'highlight' : 'note', target: sel.bid, textId: S.text.id, quote: sel.quote, start: sel.start, end: sel.end, note: '', links: [], motifs: [] };
    S.st.user.push(a);
    getSelection().removeAllRanges();
    S.sel = null;
    if (kind === 'under') { remake(); return; }
    a.editing = true;
    remake();
    compose(a, kind === 'summon' ? '@' : '');
  }
  // the composer: she writes in ring I, in her own hand, where the note will stand
  function compose(a, seed) {
    const it = S.noteItems.find(i => i.id === a.id);
    if (!it) return;
    const g = S.g;
    const firstLn = it.box.querySelector('.ln');
    const ed = el('div', 'composer f-hand');
    ed.contentEditable = 'true'; ed.spellcheck = false;
    const lns = it.box.querySelectorAll('.ln'), lastLn = lns[lns.length - 1] || firstLn;
    ed.style.left = firstLn.style.left; ed.style.top = (parseFloat(lastLn.style.top) + g.hl) + 'px'; ed.style.width = (g.r1W - App.U(14)) + 'px';
    ed.textContent = seed;
    stage.querySelector('.ringI').appendChild(ed);
    App.sheetCls = 'composing'; document.getElementById('sheet').classList.add('composing');
    Page.focus(stage, '[data-id="' + a.id + '"]');
    ed.focus();
    const r = document.createRange(); r.selectNodeContents(ed); r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    const paintHandle = () => {
      const m = /^@(\w+)/.exec(ed.textContent);
      const ag = m && App.agents.find(x => x.startsWith(m[1].toLowerCase()) || A.agent(x).handle.slice(1).startsWith(m[1].toLowerCase()));
      ed.dataset.agent = ag || '';
      App.direct(ag ? [{ t: 'to ' + App.V[ag].name + ', ' + (ag === 'claude' ? 'on the left' : ag === 'codex' ? 'on the right' : 'above'), cls: App.V[ag].c }, { k: 'Enter', t: 'summon' }, { k: 'Esc', t: 'cancel' }]
        : [{ t: ed.textContent.startsWith('@') ? '@claude · @codex · @antigravity' : 'a note in your hand' }, { k: 'Enter', t: 'set it' }, { k: 'Esc', t: 'cancel' }]);
    };
    paintHandle();
    ed.addEventListener('input', paintHandle);
    const done = (keep) => {
      App.sheetCls = ''; document.getElementById('sheet').classList.remove('composing');
      Page.focus(stage, null);
      const txt = ed.textContent.trim();
      a.editing = false;
      if (!keep || !txt) { S.st.user = S.st.user.filter(x => x !== a); remake(); return; }
      a.note = txt;
      const ag = ed.dataset.agent;
      if (ag && txt.startsWith('@')) {
        a.kind = 'question';
        Summon.begin(api, { agent: ag, bid: a.target, start: a.start, end: a.end, quote: a.quote, prompt: txt, ann: a });
      } else remake();
    };
    ed.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); done(true); }
      else if (e.key === 'Escape') { e.preventDefault(); done(false); }
    });
  }

  function remake(keepLeaf) {
    const n = S.leaf || 0;
    const anchor = S.anchor;
    build();
    show(anchor ? leafOf(anchor.bid, anchor.off) : n);
  }

  // what summon.js needs from a page
  const api = {
    get S() { return S; },
    remake, remakeKeep: () => { const n = S.leaf; build(); show(n); }, show: () => show(S.leaf, true), direct,
    repaintGlosses: () => paintGlosses(), repaintNotes: () => { paintNotes(); paintGlosses(); },
    addGloss: (gl) => { S.st.glosses.push(gl); },
    removeGloss: (id) => { S.st.glosses = S.st.glosses.filter(x => x.id !== id); },
    leafOf, goLeaf: (n) => show(n),
    stage: () => stage
  };

  // ── the surface ──────────────────────────────────────────────────────────────────
  function enter(args, st, opts) {
    stage = st;
    const id = args[0] && A.get(args[0]) && A.typeOf(args[0]) === 'text' ? args[0] : 't-moby-dick-42';
    if (!store[id]) store[id] = { user: [], glosses: [], gone: new Set(), dstate: {}, replay: null };
    S = { text: A.get(id), st: store[id], leaf: 0, sel: null, live: null };
    if (opts && opts.replay) S.st.replay = opts.replay; else if (!opts || !opts.keepReplay) { /* keep whatever the session did */ }
    build();
    let n = 0;
    const a = args[1];
    if (App.placeHint && App.placeHint.text === id) n = leafOf(App.placeHint.bid, App.placeHint.off);
    else if (a && a[0] === '@') n = leafOf(id + ':' + a.slice(1));
    else if (a && !isNaN(+a)) n = +a - 1;
    show(n);
    bind();
    return api;
  }
  let wheelAcc = 0, wheelT = 0;
  function bind() {
    stage.onmouseup = () => { setTimeout(() => { if (!S || App.curName === 'studio') return; const s = readSelection(); if (s) { S.sel = s; direct(); } else if (S.sel) { S.sel = null; direct(); } }, 0); };
    stage.onmouseover = (e) => {
      const mk = e.target.closest('.mk'), box = e.target.closest('.nt, .gl');
      const id = mk ? mk.dataset.mk : box ? box.dataset.id : null;
      hover(id, box && box.dataset.agent === 'antigravity' ? box : null);
    };
    stage.onclick = (e) => {
      if (e.target.closest('[data-ref]')) return;
      const box = e.target.closest('.gl, .nt');
      if (!box || getSelection().toString()) return;
      const id = box.dataset.id;
      const gl = S.glosses.find(x => x.id === id);
      if (gl && gl.mem && !gl.live) { App.evert(box, App.hrefOf(gl.mem)); return; }
      const an = S.anns.find(x => x.id === id);
      if (an && an.links && an.links.length) App.go(App.hrefOf(an.links[0]), box.querySelector('.ln'));
    };
    stage.onwheel = (e) => {
      if (e.target.closest('.composer')) return;
      wheelAcc += e.deltaY;
      clearTimeout(wheelT); wheelT = setTimeout(() => { wheelAcc = 0; }, 180);
      if (Math.abs(wheelAcc) > 60) { show(S.leaf + (wheelAcc > 0 ? 1 : -1)); wheelAcc = 0; }
    };
  }
  let hovered = null;
  function hover(id) {
    if (id === hovered || (App.sheetCls === 'composing')) return;
    hovered = id;
    stage.querySelectorAll('.lem-h, .lem-cl, .lem-cx, .lem-ag').forEach(e => e.classList.remove('lem-h', 'lem-cl', 'lem-cx', 'lem-ag'));
    if (!id) { Page.focus(stage, null); return; }
    // a question brings its answer forward with it
    const answers = S.glosses.filter(x => x.ann === id).map(x => ', [data-id="' + x.id + '"]').join('');
    Page.focus(stage, '[data-id="' + id + '"]' + answers);
    const gl = S.glosses.find(x => x.id === id);
    const k = gl ? App.V[gl.agent].k : 'h';
    stage.querySelectorAll('.island [data-ann~="' + id + '"]').forEach(e => e.classList.add('lem-' + k));
  }
  function key(e, typing) {
    if (typing) return false;
    const k = e.key;
    if (S.live && Summon.key(S.live, e)) return true;
    if (S.sel) {
      if (k === 'n' || k === 'N') { act('note'); return true; }
      if (k === 'u' || k === 'U') { act('under'); return true; }
      if (k === '@' || k === '2' && e.shiftKey) { act('summon'); return true; }
      if (k === 'Escape') { clearSel(); return true; }
    }
    if (k === 'ArrowRight' || k === 'PageDown' || k === ' ') { show(S.leaf + 1); return true; }
    if (k === 'ArrowLeft' || k === 'PageUp') { show(S.leaf - 1); return true; }
    if (k === 'Home') { show(0); return true; }
    if (k === 'End') { show(S.leaves.length - 1); return true; }
    return false;
  }

  function leave() { if (S && S.live) Summon.finish(S.live); Summon.stop(); S = null; }
  // where the reader is, in terms that survive a re-make at another size: the first words of the leaf
  function place() {
    if (!S) return null;
    const lf = S.leaves[S.leaf]; const ln = lf && lf.main.find(l => l.p && l.o0 >= 0);
    return ln ? { text: S.text.id, bid: ln.p.bid, off: ln.o0 } : null;
  }
  function escape() { if (S && S.sel) clearSel(); else hover(null); }
  App.surfaces.reader = { enter, key, remake: () => remake(), leave, place, escape };
  // #summon — the Reader with a summons in progress: s-01, Claude on the polar-bear footnote
  App.surfaces.summon = {
    key, leave, remake: () => remake(), place, escape,
    enter(args, st) {
      const s = A.get(args[0] && A.typeOf(args[0]) === 'summons' ? args[0] : 's-01');
      const root = s.anchor.ref.split(':')[0];
      if (!store[root]) store[root] = { user: [], glosses: [], gone: new Set(), dstate: {}, replay: null };
      const stt = store[root];
      stt.replay = s.id; stt.user = stt.user.filter(a => !a.replay); stt.glosses = stt.glosses.filter(g => !g.replay);
      const loc = A.locate(s.anchor.ref, s.anchor.quote);
      const ann = { id: 'u-replay', replay: true, date: s.date, kind: 'question', target: s.anchor.ref, textId: root, quote: s.anchor.quote, start: loc.start, end: loc.end, note: s.prompt, links: [], motifs: [] };
      stt.user.push(ann);
      enter([root, '@' + s.anchor.ref.split(':')[1]], st);
      Summon.begin(api, { agent: s.agent, bid: s.anchor.ref, start: loc.start, end: loc.end, quote: s.anchor.quote, prompt: s.prompt, ann, auto: true, speed: args[1] === 'fast' ? 12 : 1.5, replay: true, date: s.date });
    }
  };
  window.Reader = { enter, api, leafOf: (b, o) => leafOf(b, o), state: () => S, show: (n) => show(n) };
})();

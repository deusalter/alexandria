/* studio.js — Plate C, the Fair Sheet. The same leaf, hers, editable.
   Right margin: the chapter's states (commits, numbered as an engraver numbers pulls of a plate)
   and the arca — a box of slats cut only from her own past sentences. It proposes; it writes nothing. */
(function () {
  'use strict';
  const PE = window.PE, E = PE.E, A = PE.A, h = E.h;
  const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

  function parseMd(p) { // "*x*" -> plain text + em ranges
    let text = '', em = [], open = -1;
    for (const ch of p) { if (ch === '*') { if (open < 0) open = text.length; else { em.push([open, text.length]); open = -1; } } else text += ch; }
    return { text, em };
  }

  function buildDoc(ch) {
    const ms = A.get(ch.manuscriptId);
    const paras = ch.text || ch.opening || [ch.summary];
    const blocks = paras.map((p, i) => { const { text, em } = parseMd(p); return { id: ch.id + '#' + (i + 1), ref: ch.id, chapter: ch.id, n: i + 1, type: 'para', first: i === 0, text, em, parts: [{ text, off: 0 }], addr: `¶${i + 1}`, keys: [] }; });
    const byId = new Map(blocks.map((b) => [b.id, b]));
    const find = (q) => { q = PE.plain(q); for (const b of blocks) { const at = b.text.indexOf(q); if (at >= 0) return { block: b, start: at, end: at + q.length }; } return null; };
    const glosses = [], filed = new Set(), notes = [], leaders = [];
    A.summons.forEach((s) => {
      if (s.anchor.ref !== ch.id) return; const loc = find(s.anchor.quote); if (!loc) return;
      glosses.push({ id: s.id, agent: s.agent, block: loc.block.id, start: loc.start, end: loc.end, ask: s.prompt, text: s.residue.gloss.replace(/\s+—\s+\w+$/, ''), date: s.date, kept: s.date, cf: s.residue.crossrefs.map((c) => ({ to: c.to, label: c.label })), memory: s.residue.memory });
      s.residue.memory.forEach((m) => filed.add(m));
    });
    A.agents.forEach((ag) => ag.memory.interpretations.forEach((it) => {
      if (it.target !== ch.id || filed.has(it.id)) return;
      let loc = null; const re = /“([^”]{10,})”/g; let m;
      while (!loc && (m = re.exec(it.text))) loc = find(m[1].split('…')[0].replace(/[.,;:]+$/, '').trim());
      glosses.push({ id: it.id, agent: ag.id, block: loc ? loc.block.id : blocks[0].id, start: loc ? loc.start : null, end: loc ? loc.end : null, title: it.title, text: it.text, date: it.date, conf: it.confidence, memory: [it.id] });
    }));
    /* her own back-references: places in her reading and her journals that she tied to this chapter,
       anchored wherever they quote it */
    A.backlinks(ch.id).forEach((bl) => {
      const type = A.typeOf(bl.from); if (type !== 'annotation' && type !== 'memory') return;
      const it = A.get(bl.from); if (type === 'memory' && it.voice !== 'human') return;
      const txt = type === 'annotation' ? it.note : it.text.join(' ');
      let loc = null; const re = /[“‘]([^”’]{8,})[”’]/g; let m;
      while (!loc && (m = re.exec(txt))) loc = find(m[1].replace(/[.,;:]+$/, '').trim());
      if (!loc) return;
      notes.push({ id: it.id, date: it.date, kind: 'crossref', block: loc.block.id, start: loc.start, end: loc.end, note: type === 'annotation' ? it.note : PE.firstSentences(txt, 30), links: [type === 'annotation' ? it.target : it.id] });
    });
    A.discoveries.forEach((d) => { if (d.status !== 'new') return; d.nodes.forEach((n) => { if (n.ref !== ch.id) return; const loc = find(n.quote); if (loc) leaders.push({ id: 'ld-' + d.id, discovery: d.id, agent: d.agent, block: loc.block.id, start: loc.start, end: loc.end, date: d.date, title: d.title, quote: n.quote, ref: n.ref }); }); });
    glosses.forEach((g) => PE.cutCf({ notes }, byId, g));
    const commits = ms.repo.recentCommits.filter((c) => new RegExp('^ch' + ch.n + '\\b').test(c.message));
    const head = commits[0] || ms.repo.recentCommits[0];
    const part = ms.parts && ms.parts.find((p) => p.n === ch.part);
    return {
      id: ch.id, form: 'prose', motifs: ch.motifs, blocks, notes, glosses, leaders, commits, ms, ch,
      head: {
        over: `<b>Ines Varley</b> · ${PE.esc(ms.title)}${part ? ' · Part ' + ['', 'One', 'Two', 'Three', 'Four'][part.n] : ''}`,
        label: ms.kind === 'essays' ? 'Essay ' + ch.n : 'Chapter ' + ch.n, title: PE.esc(ch.title), run: `${PE.esc(ms.title)} · ${ch.n}`,
        colophon: `${ch.status.toUpperCase()} · LAST PULLED ${PE.date(ch.lastEdited).toUpperCase()} · <span class="mono">${head.hash}</span> · ${PE.words(ch.words)} WORDS${ch.formerTitle ? '<br>FORMERLY “' + PE.esc(ch.formerTitle).toUpperCase() + '”' : ''}${ch.hasFullText ? '' : '<br><b>ONLY THE OPENING IS ON THE SHEET</b>'}`,
      },
    };
  }

  /* ---------- the arca ---------- */
  const STOP = new Set('that this with from have been were they them their there what when which would could should about into than then some more most only over such very also just like will your yours mine hers said says does done make made much many each every where while after before because through under again still even ever never always here upon onto back down came come goes going went know knew thing things something nothing anything little other another first second third'.split(' '));
  const stem = (w) => w.replace(/(ing|ed|es|s)$/, '');
  const toks = (t) => (PE.plain(t).toLowerCase().match(/[a-zà-ÿ]{4,}/g) || []).filter((w) => !STOP.has(w)).map(stem);
  let SENT = null, DF = null;
  function index() {
    SENT = []; DF = new Map();
    A.memories.forEach((m) => {
      if (m.voice !== 'human') return;
      const texts = m.turns ? m.turns.filter((t) => t.who === 'ines').map((t) => t.text) : m.text;
      texts.forEach((p) => (PE.plain(p).match(/[^.!?]+[.!?]+["”’)]*/g) || [p]).forEach((s) => {
        s = s.trim(); const n = s.split(/\s+/).length; if (n < 7 || n > 34) return;
        const tk = new Set(toks(s)); if (!tk.size) return;
        SENT.push({ s, m, tk }); tk.forEach((t) => DF.set(t, (DF.get(t) || 0) + 1));
      }));
    });
  }
  function arcaFor(text, motifs) {
    if (!SENT) index();
    const q = new Set(toks(text));
    const scored = SENT.map((x) => { let sc = 0, nsh = 0; x.tk.forEach((t) => { if (q.has(t)) { sc += Math.log(SENT.length / DF.get(t)); nsh++; } }); sc *= 1 + 0.6 * (nsh - 1); if (sc > 0) sc += 0.6 * x.m.motifs.filter((mm) => motifs.includes(mm)).length; return { x, sc: sc / Math.sqrt(4 + x.tk.size) }; }).filter((y) => y.sc > 0).sort((a, b) => b.sc - a.sc);
    const out = [], seen = new Set();
    for (const y of scored) { if (seen.has(y.x.m.id)) continue; seen.add(y.x.m.id); out.push(Object.assign({ sc: y.sc }, y.x)); if (out.length === 7) break; }
    const best = out[0];
    out.sort((a, b) => a.m.date.localeCompare(b.m.date));
    return { slats: out, best: out.indexOf(best) };
  }

  const S = PE.plates.studio = {
    mount(el) {
      el.classList.add('studio'); this.el = el;
      this.leaf = new PE.Leaf(el, { editable: true, replayDates: true, onInput: () => this.onInput(), onLayout: () => this.place() });
      this.wc = h('div', { class: 'wc' }); el.append(this.wc);
      document.addEventListener('selectionchange', () => { if (PE.state.plate === 'studio') this.onCaret(); });
    },
    async enter(args, opts) {
      let id = args.length >= 2 ? args[0] + '/' + args[1] : 'ms-unlit/07';
      if (!A.get(id) || A.typeOf(id) !== 'chapter') id = 'ms-unlit/07';
      const summon = opts.mode === 'summon';
      if (this.chId !== id || summon || this.dirty) {
        this.chId = id; this.doc = buildDoc(A.get(id)); this.leaf.load(this.doc); this.dirty = false;
        this.base = this.count(); this.el.classList.remove('typed');
        this.states = this.renderStates(); this.leaf.mgR.append(this.states);
        this.arca = h('div', { class: 'arca' }); this.leaf.mgR.append(this.arca);
        this.arcaBlock = null; this.setArca(this.doc.blocks[0]);
        this.onInput(true);
      }
      PE.legend.local('<b>type</b>: it is a real sheet · <b>@</b> in a sentence summons onto it · <b>Alt+← →</b> draw another slat of the arca');
      await PE.raf(); this.leaf.layout(); this.place(); this.leaf.snapBands();
      if (summon) return this.play('s-07');
      if (args[2]) { /* a paragraph address */ }
    },
    async play(sid) {
      const s = A.get(sid), leaf = this.leaf, doc = leaf.doc; this.dirty = true;
      const g = doc.glosses.find((x) => x.id === sid); if (!g) return;
      doc.glosses.splice(doc.glosses.indexOf(g), 1); doc.blocks.forEach((b) => { b.keys = b.keys.filter((k) => k.g !== sid); });
      leaf.mgL.querySelector(`[data-id="${sid}"]`).remove(); doc.blocks.forEach((b) => leaf.refreshBlock(b.id)); leaf.layout();
      const el = leaf.blockEl(g.block);
      leaf.scroll.scrollTop = el.getBoundingClientRect().top - leaf.sheet.getBoundingClientRect().top - Math.min(260, innerHeight * 0.26);
      this.setArca(leaf.byId.get(g.block)); this.place();
      const gen = leaf.gen; await PE.sleep(500); if (gen !== leaf.gen) return;
      leaf.beginSummon({ block: g.block, start: g.start, end: g.end, agent: s.agent, quote: s.anchor.quote, silent: true, prefill: '@' });
      const line = leaf.slip.querySelector('.ask-line');
      for (const chr of s.prompt.slice(1)) { if (gen !== leaf.gen) return; line.textContent += chr; line.dispatchEvent(new Event('input')); await PE.sleep(22); }
      await PE.sleep(350); if (gen !== leaf.gen) return;
      await leaf.submitSummon(s.prompt, { response: s.response, followups: s.followups, gloss: g.text, cf: s.residue.crossrefs.map((c) => ({ to: c.to, label: c.label })), memory: s.residue.memory, date: s.date });
      if (gen !== leaf.gen || !leaf.live) return;
      const hers = s.followups.find((f) => f.who === 'ines'); if (hers) { await leaf.wait(900); if (gen === leaf.gen && leaf.live) await leaf.verb('reply', hers.text); }
    },
    renderStates() {
      const d = this.doc, el = h('div', { class: 'states' });
      const nine = d.ch.id === 'ms-unlit/07';
      const cs = d.commits.length ? d.commits : d.ms.repo.recentCommits.slice(0, 3);
      let html = `<h4>States of this sheet <span class="mono">${PE.esc(d.ms.repo.name)} · ${PE.esc(d.ms.repo.branch)}</span></h4><ol>`;
      cs.forEach((c, i) => {
        const n = nine ? (i === 0 ? 'IX' : i === cs.length - 1 ? 'I' : '·') : (i === 0 ? 'now' : '·');
        html += `<li class="${i === 0 ? 'now' : ''}"><span class="st-n">${n}</span><span class="st-m">${PE.esc(c.message.replace(/^ch\d+:?\s*/, ''))}</span><span class="st-h">${c.hash} · ${PE.date(c.date)}</span></li>`;
      });
      html += `</ol>` + (nine ? `<p class="arca-foot">NINE PULLS IN ALL; THREE SHOWN. THE LAST PARAGRAPH HAS NOT ALTERED IN FIVE YEARS <a data-open="cx-i-03" style="cursor:pointer;color:var(--or)">(cx-i-03)</a></p>` : '');
      el.innerHTML = html; el.setAttribute('contenteditable', 'false');
      return el;
    },
    setArca(block, force) {
      if (!block || (block === this.arcaBlock && !force)) return;
      this.arcaBlock = block;
      const txt = block.text; const r = arcaFor(txt, this.doc.motifs || []);
      this.arcaData = r; this.arcaUp = r.best;
      const a = this.arca; a.setAttribute('contenteditable', 'false');
      a.innerHTML = `<div class="arca-head"><span class="sc">Arca</span><span class="mono">HER OWN SENTENCES, FOR ${block.addr} · ${r.slats.length} SLATS</span></div><div class="arca-slats"></div><p class="arca-foot">CUT FROM HER MEMORY BY SHARED WORDS. IT RECOMBINES; IT WRITES NOTHING.</p>`;
      const box = a.querySelector('.arca-slats');
      r.slats.forEach((sl, i) => {
        const n = h('div', { class: 'slat' + (i === r.best ? ' up' : ''), 'data-i': i }, `<span class="sl-yr">${sl.m.date.slice(0, 4)}</span><i class="sl-v"></i><span class="sl-t">${PE.esc(sl.s)}</span><a class="sl-s" data-open="${sl.m.id}">${PE.esc(sl.m.kind)}, ${PE.date(sl.m.date)} →</a>`);
        n.addEventListener('mouseenter', () => this.draw(i)); box.append(n);
      });
      if (!r.slats.length) box.innerHTML = '<p class="arca-foot" style="padding:12px">NOTHING OF HERS SHARES A WORD WITH THIS PARAGRAPH.</p>';
      this.place();
    },
    draw(i) { if (!this.arcaData || !this.arcaData.slats.length) return; const n = this.arcaData.slats.length; this.arcaUp = ((i % n) + n) % n; this.arca.querySelectorAll('.slat').forEach((s, k) => s.classList.toggle('up', k === this.arcaUp)); },
    place() {
      if (!this.states) return;
      const leaf = this.leaf; const top = leaf.sheet.getBoundingClientRect().top;
      const hd = leaf.col.querySelector('.lf-head').getBoundingClientRect().top - top;
      this.states.style.top = hd + 'px';
      const sb = hd + this.states.offsetHeight + 34;
      const be = this.arcaBlock && leaf.blockEl(this.arcaBlock.id);
      let y = be ? be.getBoundingClientRect().top - top + 6 : sb;
      y = Math.max(y, sb);
      // keep clear of her notes in the same margin
      const notes = [...leaf.mgR.querySelectorAll('.note')].map((n) => [parseFloat(n.style.top), parseFloat(n.style.top) + n.offsetHeight]).sort((a, b) => a[0] - b[0]);
      const ah = this.arca.offsetHeight;
      notes.forEach(([a, b]) => { if (y < b + 18 && y + ah > a - 18) y = b + 18; });
      this.arca.style.top = y + 'px';
    },
    /* Enter ends a paragraph and begins the next, indented; Shift+Enter is a line break inside one */
    splitPara() {
      const leaf = this.leaf, info = leaf.selectionInfo(); if (!info) return;
      const b = info.block, el = leaf.blockEl(b.id); if (!el || b.parts.length !== 1) return;
      const pt = el.querySelector('.pt'); b.text = pt.textContent; b.parts[0].text = b.text;
      const sel = getSelection(); if (!sel.rangeCount) return;
      const r = sel.getRangeAt(0); if (!r.collapsed) r.deleteContents();
      /* caret offset in the paragraph's own text */
      const pre = document.createRange(); pre.selectNodeContents(pt); pre.setEnd(r.startContainer, r.startOffset);
      const at = pre.toString().length;
      b.text = pt.textContent; b.parts[0].text = b.text;
      const doc = leaf.doc, i = doc.blocks.indexOf(b);
      const nb = { id: b.id + '.' + Date.now().toString(36), ref: b.ref, chapter: b.chapter, n: null, type: 'para', first: false, text: b.text.slice(at).replace(/^\s+/, ''), em: [], keys: [], addr: b.addr + ' (new)' };
      const cut = b.text.length - b.text.slice(at).length + (b.text.slice(at).length - nb.text.length);
      nb.parts = [{ text: nb.text, off: 0 }];
      nb.em = (b.em || []).filter(([x]) => x >= cut).map(([x, y]) => [x - cut, y - cut]);
      b.em = (b.em || []).filter(([x]) => x < cut).map(([x, y]) => [x, Math.min(y, at)]);
      const moveA = (o) => { if (o.block === b.id && o.start != null && o.start >= at) { o.block = nb.id; o.start -= cut; o.end -= cut; } };
      doc.notes.forEach(moveA); doc.glosses.forEach(moveA); (doc.leaders || []).forEach(moveA);
      nb.keys = b.keys.filter((k) => k.at > at).map((k) => Object.assign({}, k, { at: k.at - cut })); b.keys = b.keys.filter((k) => k.at <= at);
      b.text = b.text.slice(0, at).replace(/\s+$/, ''); b.parts[0].text = b.text;
      doc.blocks.splice(i + 1, 0, nb); leaf.byId.set(nb.id, nb);
      const nel = leaf.renderBlock(nb); el.after(nel); leaf.refreshBlock(b.id);
      const npt = nel.querySelector('.pt'); const rr = document.createRange();
      if (!nb.text) npt.innerHTML = '<br>';
      if (npt.firstChild) rr.setStart(npt.firstChild.nodeType === 3 ? npt.firstChild : npt, 0); else rr.setStart(npt, 0);
      rr.collapse(true); sel.removeAllRanges(); sel.addRange(rr);
      this.onInput(); leaf.layout(); leaf.buildWheel(); leaf.snapBands();
    },
    count() { return A.wordCount(this.leaf.body.innerText); },
    onInput(first) {
      const n = this.count(), d = n - this.base;
      if (!first) { this.el.classList.add('typed', 'hyper'); clearTimeout(this._hy); this._hy = setTimeout(() => this.el.classList.remove('hyper'), 1200); this.leaf.doc.blocks.forEach((b) => { const el = this.leaf.blockEl(b.id); if (el) { const pt = el.querySelector('.pt'); if (pt && b.parts.length === 1) { b.text = pt.textContent; b.parts[0].text = b.text; } } }); }
      const hd = this.doc.commits[0] || this.doc.ms.repo.recentCommits[0];
      this.wc.innerHTML = `<span>${PE.words(n)} WORDS${d ? ` · <b>${d > 0 ? '+' : '−'}${Math.abs(d)} SINCE ${hd.hash}, NOT YET PULLED</b>` : ' · AS PULLED'}</span><span>${PE.esc(this.doc.ms.repo.name)} / ${PE.esc(this.doc.ms.repo.branch)} · ${this.doc.ms.repo.commits} PULLS SINCE ${this.doc.ms.repo.firstCommit.slice(0, 4)}</span>`;
      requestAnimationFrame(() => this.place());
    },
    onCaret() {
      const info = this.leaf.selectionInfo(); if (!info) return;
      clearTimeout(this._ct); this._ct = setTimeout(() => this.setArca(info.block), 350);
    },
    key(e) {
      if (this.leaf.key(e)) return true;
      if (e.key === 'Enter' && !e.shiftKey && e.target === this.leaf.body) { this.splitPara(); return true; }
      if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { this.draw(this.arcaUp + (e.key === 'ArrowRight' ? 1 : -1)); return true; }
      return false;
    },
    leave() { this.leaf.gen++; if (this.leaf.live) this.dirty = true; this.leaf.hideIndex(); },
    resize() { this.leaf.queueLayout(); requestAnimationFrame(() => this.place()); },
  };
})();

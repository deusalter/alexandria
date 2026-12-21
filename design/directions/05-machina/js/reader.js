/* reader.js — Plate B, the Leaf. Builds a reading document from an anchor text:
   the book's blocks, her annotations (right), the engine's residue (left), and any reported discovery. */
(function () {
  'use strict';
  const PE = window.PE, E = PE.E, A = PE.A;
  const LET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

  /* the first phrase a gloss quotes from its own block: that is where it is anchored */
  function quoteSpan(text, blockText) {
    const re = /“([^”]{12,})”/g; let m; const plain = PE.plain(text);
    while ((m = re.exec(plain))) { const q = m[1].split('…')[0].replace(/[.,;:]+$/, '').trim(); if (q.length < 12) continue; const at = blockText.indexOf(q); if (at >= 0) return [at, at + q.length]; }
    return null;
  }
  PE.quoteSpan = quoteSpan;

  /* letter a gloss's cross-references and cut the letters into the page where the reference lands on it */
  PE.cutCf = function (doc, byId, g) {
    (g.cf || []).forEach((c, i) => {
      c.letter = LET[i];
      const n = doc.notes.find((x) => x.id === c.to);
      let blk = null, at = 0;
      if (n) { blk = byId.get(n.block); at = n.end; } else if (byId.has(c.to)) { blk = byId.get(c.to); const q = c.quote && blk.text.indexOf(c.quote); at = q > 0 ? q + c.quote.length : Math.min(blk.text.length, (blk.text.indexOf(',') + 1) || 0); }
      if (blk && !blk.keys.some((k) => k.g === g.id && k.letter === c.letter)) blk.keys.push({ at, letter: c.letter, agent: g.agent, g: g.id });
    });
  };

  function buildDoc(t) {
    const w = A.get(t.workId);
    const blocks = [];
    const fnBy = new Map((t.footnotes || []).map((f) => [f.block, f]));
    t.blocks.forEach((b, i) => {
      const blk = { id: b.id, ref: b.id, n: b.n, type: b.type, first: i === 0, keys: [] };
      if (b.type === 'stanza') {
        let off = 0; blk.parts = b.lines.map((l) => { const p = { text: l.text, off, ln: t.form === 'verse' ? l.n : null }; off += l.text.length + 1; return p; });
        blk.text = b.lines.map((l) => l.text).join('\n'); blk.em = b.em;
        blk.addr = t.form === 'verse' ? `ll. ${b.lines[0].n}–${b.lines[b.lines.length - 1].n}` : `¶${b.n}`;
      } else {
        blk.text = b.text; blk.em = b.em;
        blk.parts = [{ text: b.text, off: 0, speaker: b.speaker }];
        blk.addr = b.type === 'speech' ? `speech ${b.n}` : `¶${b.n}`;
      }
      blocks.push(blk);
      const fn = fnBy.get(b.id);
      if (fn) {
        let off = 0; const em = [];
        const parts = fn.paragraphs.map((p, k) => { const part = { text: p, off }; ((fn.em && fn.em[k]) || []).forEach(([s, e]) => em.push([s + off, e + off])); off += p.length + 2; return part; });
        blocks.push({ id: fn.id, ref: fn.id, type: 'fn', mark: fn.mark, parts, text: fn.paragraphs.join('\n\n'), em, addr: `¶${b.n}, note ${fn.mark}`, keys: [] });
      }
    });
    const byId = new Map(blocks.map((b) => [b.id, b]));
    const notes = A.annotationsOn(t.id).filter((a) => byId.has(a.target)).map((a) => ({ id: a.id, date: a.date, kind: a.kind, block: a.target, start: a.start, end: a.end, note: a.note, links: a.links }));
    const glosses = []; const filed = new Set();
    A.summons.forEach((s) => {
      if (!byId.has(s.anchor.ref)) return;
      const loc = A.locate(s.anchor.ref, s.anchor.quote) || {};
      glosses.push({ id: s.id, agent: s.agent, block: s.anchor.ref, start: loc.start, end: loc.end, ask: s.prompt, text: s.residue.gloss.replace(/\s+—\s+\w+$/, ''), date: s.date, kept: s.date, cf: s.residue.crossrefs.map((c) => ({ to: c.to, label: c.label })), memory: s.residue.memory });
      s.residue.memory.forEach((m) => filed.add(m));
    });
    A.agents.forEach((ag) => ag.memory.interpretations.forEach((it) => {
      if (filed.has(it.id)) return;
      let blk = byId.get(it.target); const whole = it.target === t.id;
      if (!blk && !whole) return;
      if (whole) blk = blocks[0];
      const sp = whole ? null : quoteSpan(it.text, blk.text);
      glosses.push({ id: it.id, agent: ag.id, block: blk.id, start: sp ? sp[0] : null, end: sp ? sp[1] : null, title: it.title, text: it.text, date: it.date, conf: it.confidence, memory: [it.id] });
    }));
    glosses.forEach((g) => PE.cutCf({ notes }, byId, g));
    const leaders = [];
    A.discoveries.forEach((d) => { if (d.status !== 'new') return; d.nodes.forEach((n) => { if (!byId.has(n.ref)) return; const loc = A.locate(n.ref, n.quote) || {}; leaders.push({ id: 'ld-' + d.id, discovery: d.id, agent: d.agent, block: n.ref, start: loc.start, end: loc.end, date: d.date, title: d.title, quote: n.quote, ref: n.ref }); }); });
    const yrs = notes.map((n) => PE.year(n.date));
    const nk = glosses.length;
    return {
      id: t.id, workId: w.id, form: t.form, motifs: w.motifs, blocks, notes, glosses, leaders,
      head: {
        over: `${PE.esc(t.author)} · ${PE.esc(w.title.split(';')[0])} · ${PE.esc(w.yearLabel)}`,
        label: PE.esc(t.label), title: PE.esc(t.title), run: `${PE.esc(w.short)} · ${PE.esc(t.short)}`,
        colophon: `${t.translator ? 'TR. ' + PE.esc(t.translator).toUpperCase() + ' · ' : ''}${PE.esc(t.source.name).toUpperCase()} #${t.source.ebook} · ${PE.words(t.words)} WORDS<br><b>${notes.length} NOTES OF HERS${yrs.length ? ', ' + Math.min(...yrs) + '–' + Math.max(...yrs) : ''}</b> · ${nk} ${nk === 1 ? 'KEY' : 'KEYS'} CUT BY THE ENGINE${leaders.length ? ' · 1 REPORT UNREAD' : ''}`,
      },
      foot: `<svg width="560" height="8" viewBox="0 0 560 8"><path class="sw" d="${E.swellLine(180, 4, 380, 4, 2.4, 0.2)}"/></svg>HERE THE TEXT ENDS · ${PE.esc(t.source.name).toUpperCase()} EBOOK #${t.source.ebook}<br>HER COPY: ${PE.esc(w.edition).toUpperCase()}`,
    };
  }

  const R = PE.plates.reader = {
    mount(el) {
      el.classList.add('reader');
      this.el = el;
      this.leaf = new PE.Leaf(el, { replayDates: true });
    },
    async enter(args, opts) {
      const id = (args[0] && A.get(args[0]) && A.typeOf(args[0]) === 'text') ? args[0] : 't-moby-dick-42';
      const summon = opts.mode === 'summon';
      if (this.textId !== id || summon || this.dirty) { this.textId = id; this.leaf.load(buildDoc(A.get(id))); this.dirty = false; }
      PE.legend.local('<b>select</b> to mark, note or summon · <b>@</b> on a selection opens a key-line · <b>[ ]</b> other texts · <b>Shift+G</b> this passage on the planisphere');
      await PE.raf();
      this.leaf.layout(); this.leaf.buildWheel(); this.leaf.snapBands();
      if (summon) return this.play('s-01', opts.token);
      if (args[1]) { this.leaf.scrollToBlock(args[1], 180); this.leaf.onScroll(); const b = this.leaf.blockEl(args[1]); if (b) { b.classList.add('arrived'); setTimeout(() => b.classList.remove('arrived'), 1600); } }
    },
    /* replay a recorded summons on the page: the key-line is typed, the answer streams and keys itself in */
    async play(sid) {
      const s = A.get(sid), leaf = this.leaf, doc = leaf.doc;
      this.dirty = true;
      const gi = doc.glosses.findIndex((g) => g.id === sid);
      if (gi >= 0) { doc.glosses.splice(gi, 1); doc.blocks.forEach((b) => { b.keys = b.keys.filter((k) => k.g !== sid); }); leaf.mgL.querySelector(`[data-id="${sid}"]`).remove(); doc.blocks.forEach((b) => leaf.refreshBlock(b.id)); }
      leaf.layout();
      const loc = A.locate(s.anchor.ref, s.anchor.quote);
      const fnEl = leaf.blockEl(s.anchor.ref);
      const y = fnEl.getBoundingClientRect().top - leaf.sheet.getBoundingClientRect().top;
      leaf.scroll.scrollTop = y - Math.min(420, innerHeight * 0.36);
      leaf.onScroll();
      const gen = leaf.gen;
      await PE.sleep(500); if (gen !== leaf.gen) return;
      leaf.beginSummon({ block: s.anchor.ref, start: loc.start, end: loc.end, agent: s.agent, quote: s.anchor.quote, silent: true, prefill: '@' });
      const line = leaf.slip.querySelector('.ask-line');
      for (const ch of s.prompt.slice(1)) { if (gen !== leaf.gen) return; line.textContent += ch; line.dispatchEvent(new Event('input')); await PE.sleep(leaf.fast ? 0 : 24); }
      await PE.sleep(350); if (gen !== leaf.gen) return;
      const script = { response: s.response, followups: s.followups, gloss: s.residue.gloss.replace(/\s+—\s+\w+$/, ''), cf: s.residue.crossrefs.map((c) => ({ to: c.to, label: c.label })), memory: s.residue.memory, date: s.date };
      await leaf.submitSummon(s.prompt, script);
      if (gen !== leaf.gen || !leaf.live) return;
      const hers = s.followups.find((f) => f.who === 'ines');
      if (hers) { await leaf.wait(900); if (gen !== leaf.gen || !leaf.live) return; await leaf.verb('reply', hers.text); }
    },
    key(e) {
      if (this.leaf.key(e)) return true;
      if (e.target && e.target.isContentEditable) return false;
      if (e.key === '[' || e.key === ']') { const i = A.texts.findIndex((t) => t.id === this.textId); const n = A.texts[(i + (e.key === ']' ? 1 : A.texts.length - 1)) % A.texts.length]; PE.go('reader/' + n.id); return true; }
      return false;
    },
    toGraph() {
      /* the passage she means: the selection if there is one, else the paragraph under the key-line */
      const L = this.leaf, info = L.selectionInfo();
      let b = info && info.block;
      if (!b) { const y = L.scroll.getBoundingClientRect().top + L.scroll.clientHeight * 0.35; for (const el of L.body.children) { if (el.getBoundingClientRect().top > y) break; b = L.byId.get(el.dataset.id); } }
      b = b || L.curBlock || L.doc.blocks[0];
      if (b.type === 'fn') b = L.doc.blocks[Math.max(0, L.doc.blocks.indexOf(b) - 1)];
      const el = this.leaf.blockEl(b.id); const r = el.getBoundingClientRect();
      PE.go('graph/' + b.id, { iris: [r.left + 40, Math.max(120, Math.min(innerHeight - 120, r.top + 20))] });
    },
    leave() { this.leaf.gen++; if (this.leaf.live) { this.dirty = true; } this.leaf.hideIndex(); },
    resize() { this.leaf.queueLayout(); },
  };
})();

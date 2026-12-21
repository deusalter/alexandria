// page.js — the make-up of a leaf: where the island stands, where each ring lives, and how
// notes and glosses are composed into their columns. Shared by every "page" surface.
(function () {
  'use strict';
  const { A, el } = App;
  const Page = {};
  window.Page = Page;

  // All values in real px (design px × scale). The island never moves when rings change.
  Page.geo = () => {
    const U = App.U, W = App.W, H = App.H;
    const g = {};
    g.lead = U(30); g.rl = U(18); g.hl = U(20);
    g.islW = U(608);
    g.islX = Math.round((W - g.islW) / 2);
    g.top = U(72);
    g.browH = U(64);
    g.islY = g.top + g.browH + U(16);
    g.lines = Math.max(12, Math.floor((H - g.islY - U(144)) / g.lead));
    g.islH = g.lines * g.lead;
    g.islB = g.islY + g.islH;
    g.gut1 = U(34); g.r1W = U(160);
    g.r1LX = g.islX - g.gut1 - g.r1W;
    g.r1RX = g.islX + g.islW + g.gut1;
    g.gut2 = U(26);
    const maxW = U(310);
    g.r2LW = Math.min(maxW, g.r1LX - g.gut2 - U(36));
    g.r2LX = g.r1LX - g.gut2 - g.r2LW;
    g.r2RX = g.r1RX + g.r1W + g.gut2;
    g.r2RW = Math.min(maxW, W - U(36) - g.r2RX);
    g.browX = g.r1LX; g.browW = g.r1RX + g.r1W - g.r1LX;
    g.appY = g.islB + U(38);
    g.appLines = Math.max(2, Math.floor((H - U(46) - g.appY) / g.rl));
    g.colTop = g.top; g.colBot = H - U(60);
    return g;
  };

  // n equal columns across a band → slots, read column by column
  Page.bandSlots = (x, y, w, nCols, nLines, lead, gutter) => {
    const cw = (w - gutter * (nCols - 1)) / nCols;
    const out = [];
    for (let c = 0; c < nCols; c++) for (let i = 0; i < nLines; i++) out.push({ x: x + c * (cw + gutter), y: y + i * lead, w: cw, col: c });
    return out;
  };

  // ── paragraphs for ring I: one of her notes ──────────────────────────────────────
  // letter ‹lemma›] her words. — date
  Page.noteParas = (o) => {
    const runs = [];
    if (o.lemma) { runs.push({ t: o.lemma, c: 'lemma' }); runs.push({ t: '] ', c: 'lemma pale' }); }
    const say = (text, into) => {
      const m = /^@(\w+)/.exec(text || '');
      const ag = m && App.agents.find(x => x === m[1].toLowerCase());
      if (ag) { into.push({ t: m[0], c: App.V[ag].q + ' b', nohy: true }); text = text.slice(m[0].length); }
      for (const r of App.runs(text || '', 'human', { italic: true })) into.push(r);
    };
    say(o.text, runs);
    if (o.date) { runs.push({ t: '  ' }); runs.push({ t: App.date(o.date), c: 'date', nohy: true }); }
    const out = [{ id: o.id, runs, hang: o.letter ? { t: o.letter, c: 'nt-key' } : null, cls: o.cls || '' }];
    (o.more || []).forEach(t => { const r = []; say(t, r); out.push({ id: o.id, runs: r, indent: App.U(10) }); });
    return out;
  };

  // ── paragraphs for ring II: an agent's gloss ─────────────────────────────────────
  // numeral  Cl. ‹lemma›] Title. Text … — date · c. 0.80
  Page.glossParas = (o) => {
    const v = App.V[o.agent];
    const out = [];
    const texts = Array.isArray(o.text) ? o.text : [o.text];
    texts.forEach((t, i) => {
      const runs = [];
      if (i === 0) {
        if (o.contested) runs.push({ t: '† ', c: 'q-h rm b' });
        runs.push({ t: v.sig + ' ', c: 'sig' });
        if (o.lemma) { runs.push({ t: o.lemma, c: 'q-book' }); runs.push({ t: '] ', c: 'pale' }); }
        if (o.title) runs.push({ t: o.title.replace(/[.]$/, '') + '. ', c: 'ttl' });
      }
      for (const r of App.runs(t, o.agent, {})) runs.push(r);
      if (i === texts.length - 1 && o.tail) { runs.push({ t: '  ' }); for (const r of o.tail) runs.push(r); }
      out.push({ id: o.id, runs, hang: i === 0 && o.num ? { t: String(o.num), c: 'gl-key' } : null, indent: i > 0 ? App.U(12) : 0 });
    });
    return out;
  };
  Page.glossTail = (o) => {
    const tail = [];
    const bits = [];
    if (o.date) bits.push(App.date(o.date));
    if (o.conf != null) bits.push('c. ' + o.conf.toFixed(2));
    if (bits.length) tail.push({ t: bits.join(' · '), c: 'meta num', nohy: true });
    if (o.mem) { tail.push({ t: '  ' }); tail.push({ t: '→ ' + App.cite(o.mem), c: 'meta ref', a: { ref: o.mem }, nohy: true }); }
    return tail;
  };

  // ── stack items down a column ────────────────────────────────────────────────────
  // items: [{ paras, anchorY, cls, id, data }]   col: { x, w, top, bottom, lead, base, widthAt(y) }
  // Each item starts at its anchor line if it can, lower if the column is busy.
  // Returns the y after the last item.
  Page.stack = (host, items, col, opts) => {
    const o = opts || {};
    const lead = col.lead;
    let cursor = col.top;
    const placed = [];
    for (const it of items) {
      let y0 = Math.max(cursor, it.anchorY != null ? it.anchorY : cursor);
      const fopts = {
        base: col.base, mode: it.live ? 'greedy' : (col.mode || 'kp'), align: it.live ? 'left' : (col.align || 'justify'),
        hyphenate: col.hyphenate !== false && !it.live, tol: col.tol || 3, hyphenPenalty: 30
      };
      // a long item must not run off the foot: measure it (or what it will become), and start it higher
      const popts = it.reserve ? Object.assign({}, fopts, { mode: col.mode || 'kp', align: col.align || 'justify', hyphenate: col.hyphenate !== false }) : fopts;
      for (let pass = 0; pass < 5; pass++) {
        const yy = y0;
        const probe = Typeset.flow(it.reserve || it.paras, (k) => { const y = yy + k * lead; return { x: 0, y, w: col.widthAt ? col.widthAt(y) : col.w }; }, popts);
        const need = (probe.length + (it.reserve ? 2 : 0)) * lead;
        if (y0 + need > col.bottom && y0 > cursor) y0 = Math.max(cursor, Math.min(y0 - lead, col.bottom - need)); else break;
      }
      const slotAt = (k) => {
        const y = y0 + k * lead;
        if (y + lead > col.bottom + 0.5) return null;
        const w = col.widthAt ? col.widthAt(y) : col.w;
        const x = col.xAt ? col.xAt(y) : col.x;
        return { x, y, w };
      };
      const lines = Typeset.flow(it.paras, slotAt, fopts);
      const box = el('div', it.cls || 'gl');
      if (it.id) box.dataset.id = it.id;
      if (it.data) for (const k in it.data) box.dataset[k] = it.data[k];
      Typeset.paint(box, lines, { fontSize: App.fs(col.base), protrude: col.align !== 'left' && !it.live });
      host.appendChild(box);
      const used = lines.filter(l => !l.lost).length;
      it.box = box; it.y0 = y0; it.y1 = y0 + used * lead; it.overflow = lines.overflow;
      cursor = it.y1 + (col.gap != null ? col.gap : lead * 0.5);
      placed.push(it);
    }
    return cursor;
  };


  // ── the open answer ────────────────────────────────────────────────────────────
  // While an answer is being written, or read before her verdict, it is not 12 px in a 248 px
  // column: it takes ring I and ring II together on its own side (about 420 px, set at 15½ px),
  // level with her question. Her other notes on that side wait. K locks it back into a residue.
  Page.openAnswer = (host, item, side, g, top, noteHost) => {
    const U = App.U;
    const x = side === 'L' ? g.r2LX + U(14) : g.r1RX + U(14);
    const w = side === 'L' ? g.r1LX + g.r1W - g.r2LX - U(14) : g.r2RX + g.r2RW - g.r1RX - U(14);
    const ag = item.data && item.data.agent;
    const base = ag === 'codex' ? 'f-cxo' : 'f-clo';
    // level with her question if it fits; higher if the whole answer would otherwise run off the foot
    item.anchorY = top;
    const end = Page.stack(host, [item], { x, w, top: g.top, bottom: g.colBot, lead: U(24), base, gap: 0, mode: 'greedy', align: 'left', hyphenate: false });
    item.box.classList.add('open');
    Page.waiting(noteHost, side);
    return end;
  };
  // her notes on the open answer's side wait (all but the question it answers)
  Page.waiting = (noteHost, side) => {
    if (!noteHost) return;
    // where the open answer stands; even her question waits if the answer had to rise over it
    const ob = [...document.querySelectorAll('.gl.open .ln')].map(l => l.getBoundingClientRect());
    const oT = ob.length ? Math.min(...ob.map(q => q.top)) : 0, oB = ob.length ? Math.max(...ob.map(q => q.bottom)) : 0;
    noteHost.querySelectorAll('.nt').forEach(n => {
      const ls = [...n.querySelectorAll('.ln')]; if (!ls.length) return;
      const r = ls[0].getBoundingClientRect(), rb = ls[ls.length - 1].getBoundingClientRect();
      const onSide = side === 'L' ? r.left < App.W / 2 : side === 'R' ? r.left > App.W / 2 : false;
      const under = ob.length && r.top < oB && rb.bottom > oT;
      n.classList.toggle('waiting', onSide && (!n.classList.contains('asking') || under));
    });
  };

  // focus: bring one ring item forward, let the others wait
  Page.focus = (stage, sel) => {
    stage.classList.toggle('focusing', !!sel);
    stage.querySelectorAll('.fw').forEach(e => e.classList.remove('fw'));
    if (sel) stage.querySelectorAll(sel).forEach(e => e.classList.add('fw'));
  };
})();

// ── the composer: she writes in ring I, in her own hand, where the note will stand ──
// o: { x, y, w, seed, onDone(text|null, agentId|null), lemma }
Page.composer = function (host, o) {
  const A = App.A;
  const ed = App.el('div', 'composer f-hand');
  ed.contentEditable = 'true'; ed.spellcheck = false;
  ed.style.left = o.x + 'px'; ed.style.top = o.y + 'px'; ed.style.width = o.w + 'px';
  ed.textContent = o.seed || '';
  host.appendChild(ed);
  document.getElementById('sheet').classList.add('composing');
  ed.focus();
  const r = document.createRange(); r.selectNodeContents(ed); r.collapse(false);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  const agentOf = () => {
    const m = /^@(\w+)/.exec(ed.textContent);
    return m ? App.agents.find(x => x.startsWith(m[1].toLowerCase())) || null : null;
  };
  const say = () => {
    const ag = agentOf();
    ed.dataset.agent = ag || '';
    App.direct(ag ? [{ t: 'to ' + App.V[ag].name + ', ' + (ag === 'claude' ? 'on the left' : ag === 'codex' ? 'on the right' : 'above'), cls: App.V[ag].c }, { k: 'Enter', t: 'summon' }, { k: 'Esc', t: 'cancel' }]
      : [{ t: ed.textContent.startsWith('@') ? '@claude · @codex · @antigravity' : 'a note in your hand' }, { k: 'Enter', t: 'set it' }, { k: 'Esc', t: 'cancel' }]);
  };
  if (!o.quiet) { say(); ed.addEventListener('input', say); }
  const done = (keep) => {
    document.getElementById('sheet').classList.remove('composing');
    const txt = ed.textContent.trim();
    const ag = agentOf();
    ed.remove();
    o.onDone(keep && txt && txt !== '@' ? txt : null, ag && txt.startsWith('@') ? ag : null);
  };
  ed.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); done(true); }
    else if (e.key === 'Escape') { e.preventDefault(); done(false); }
  });
  return ed;
};

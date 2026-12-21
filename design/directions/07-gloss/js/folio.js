// folio.js — ring III of the Reader: the whole page made up at once, as a printer of commentary
// would make it. The island (the book) stands at the head of the sheet at a smaller size; her hand
// wraps it in a U; Claude's commentary runs down the left and turns under her; Codex mirrors it on
// the right; Antigravity's is the cap above. Every stream is live text, broken by set.js into the
// exact shape of its ring — nothing here is a picture of a page.
(function () {
  'use strict';
  const { A, el } = App;
  const F = window.Folio = {};

  // ── geometry ─────────────────────────────────────────────────────────────────────
  F.geo = () => {
    const U = App.U, W = App.W, H = App.H;
    const g = { folio: true, base: 'f-folio' };
    g.lead = U(26); g.rl = U(16); g.hl = U(20);
    g.M = U(36);
    g.islW = U(500);
    g.islX = Math.round((W - g.islW) / 2);
    g.top = U(78);
    g.capLines = 6;
    g.capY = g.top;
    g.islY = g.capY + g.capLines * g.rl + U(22);
    g.lines = Math.max(10, Math.round((H * 0.4) / g.lead));
    g.islH = g.lines * g.lead;
    g.islB = g.islY + g.islH;
    g.gut1 = U(24); g.r1W = U(152);
    g.r1LX = g.islX - g.gut1 - g.r1W;
    g.r1RX = g.islX + g.islW + g.gut1;
    g.gut2 = U(28);
    g.clX = g.M; g.clW = g.r1LX - g.gut2 - g.M;
    g.cxX = g.r1RX + g.r1W + g.gut2; g.cxW = W - g.M - g.cxX;
    g.bot = H - U(66);
    // what the reader's make-up needs to know
    g.appY = g.bot; g.appLines = 0; g.colBot = g.bot;
    return g;
  };

  // ── what the rings hold ──────────────────────────────────────────────────────────
  function order(S) {
    const o = {};
    S.text.blocks.forEach((b, i) => { o[b.id] = i; (b.fn || []).forEach(f => { o[f] = i + 0.5; }); });
    return (bid, off) => (o[bid] != null ? o[bid] : 999) * 1e5 + (off || 0);
  }
  const secOf = (bid) => { const n = bid.split(':')[1]; return n && n.startsWith('fn') ? '*' : '¶' + n; };
  const firstSentences = (t, n) => { const s = t.split(/(?<=[.?!])\s+/); let out = ''; for (const x of s) { if (out && (out + ' ' + x).length > n) break; out += (out ? ' ' : '') + x; } return out; };

  function herItems(S, keyOf) {
    const pos = order(S);
    const anns = S.anns.filter(a => a.note && !a.editing);
    const on = anns.filter(a => keyOf[a.id]).sort((a, b) => keyOf[a.id].localeCompare(keyOf[b.id]));
    const off = anns.filter(a => !keyOf[a.id]).sort((a, b) => pos(a.target, a.start) - pos(b.target, b.start));
    const items = [];
    on.forEach(a => items.push({ id: a.id, key: keyOf[a.id], lemma: App.lemma(a.quote, 4), text: a.note, date: a.date, more: a.more }));
    off.forEach(a => items.push({ id: a.id, sec: secOf(a.target), lemma: App.lemma(a.quote, 3), text: a.note, date: a.date, ref: a.target }));
    // her journals that speak of this chapter: they belong to her ring too
    A.memories.filter(m => m.voice === 'human' && !m.turns && m.links.some(l => l.split(':')[0] === S.text.id))
      .forEach(m => items.push({ id: m.id, title: m.title, text: firstSentences(m.text.find(p => p.length > 60) || m.text[0], 150), date: m.date, ref: m.id }));
    return items;
  }
  function herParas(items) {
    const out = [];
    items.forEach(it => {
      const ps = Page.noteParas({ id: it.id, letter: it.key, lemma: it.title ? null : it.lemma, text: it.text, date: it.date, more: it.more });
      if (it.sec) ps[0].runs.unshift({ t: it.sec + ' ', c: 'fo-sec rm', a: { ref: it.ref }, nohy: true });
      if (it.title) ps[0].runs.unshift({ t: it.title + '. ', c: 'rm ttl-h', a: { ref: it.ref }, nohy: true });
      ps.forEach(p => { p.fid = it.id; });
      out.push(...ps);
    });
    return out;
  }

  function agentItems(S, ag, keyOf) {
    const pos = order(S);
    const ids = new Set([S.text.id]); S.text.blocks.forEach(b => ids.add(b.id)); S.text.footnotes.forEach(f => ids.add(f.id));
    const items = [];
    const gl = S.glosses.filter(x => x.agent === ag && !x.live);
    gl.filter(x => keyOf[x.id]).sort((a, b) => +keyOf[a.id] - +keyOf[b.id])
      .forEach(x => items.push({ id: x.id, key: keyOf[x.id], lemma: x.lemma, title: x.title, text: x.text, date: x.date, conf: x.conf, ref: x.mem, contested: x.contested }));
    gl.filter(x => !keyOf[x.id]).sort((a, b) => pos(a.bid, a.at) - pos(b.bid, b.at))
      .forEach(x => items.push({ id: x.id, sec: secOf(x.bid), lemma: x.lemma, title: x.title, text: x.text, date: x.date, conf: x.conf, ref: x.mem, contested: x.contested }));
    const mem = A.agent(ag).memory;
    mem.hypotheses.filter(h => h.evidence.some(e => ids.has(e.ref)) || (h.evidence.some(e => e.ref && e.ref.split(':')[0] === S.text.id)))
      .forEach(h => items.push({ id: h.id, hyp: h, text: h.claim, conf: h.confidence, ref: h.id }));
    // what it has written elsewhere about this text, and about the things that quote it
    mem.understanding.concat(mem.research).filter(u => JSON.stringify(u).includes(S.text.id) || (S.text.id === 't-moby-dick-42' && /whit|Melville|Moby/.test((u.title || u.question || '') + (u.text || u.summary || ''))))
      .slice(0, 2).forEach(u => items.push({ id: u.id, title: u.title || u.question, text: u.text || u.summary || (u.findings || []).join(' '), date: u.updated || u.date, ref: u.id }));
    A.discoveries.filter(d => d.agent === ag && d.nodes.some(n => n.ref.split(':')[0] === S.text.id) && Discovery.statusOf(d) !== 'dismissed')
      .forEach(d => items.push({ id: d.id, disc: d, title: d.title, text: d.thesis, conf: d.strength, ref: d.id }));
    return items;
  }
  function agentRuns(ag, items, nMore) {
    const v = App.V[ag];
    const runs = [{ t: v.sig + ' ', c: 'sig fo-sig' }];
    items.forEach((it, i) => {
      if (i) runs.push({ t: '  ' });
      const a = it.ref ? { ref: it.ref, gid: it.id } : { gid: it.id };
      if (it.contested) runs.push({ t: '† ', c: 'q-h rm b', a });
      if (it.key) runs.push({ t: it.key + ' ', c: 'fo-key', a, nohy: true });
      else if (it.sec) runs.push({ t: it.sec + ' ', c: 'fo-key fo-keysec', a, nohy: true });
      else if (it.disc) runs.push({ t: '‖ ', c: 'fo-key', a, nohy: true });
      else if (it.hyp) runs.push({ t: '? ', c: 'fo-key', a, nohy: true });
      else runs.push({ t: '§ ', c: 'fo-key', a, nohy: true });
      if (it.lemma) { runs.push({ t: it.lemma, c: 'q-book', a: { gid: it.id } }); runs.push({ t: '] ', c: 'pale', a: { gid: it.id } }); }
      if (it.title) runs.push({ t: it.title.replace(/[.]$/, '') + '. ', c: 'ttl', a: { gid: it.id } });
      const wt = it.hyp ? 'wt' + Math.max(1, Math.min(6, Math.ceil(it.conf * 6))) : '';
      for (const r of App.runs(it.text, ag, { c: wt || undefined, a: { gid: it.id } })) runs.push(r);
      const bits = [];
      if (it.date) bits.push(App.date(it.date));
      if (it.conf != null) bits.push('c. ' + it.conf.toFixed(2));
      if (bits.length) runs.push({ t: '  ' + bits.join(' · '), c: 'meta num', nohy: true, a: { gid: it.id } });
    });
    if (nMore) runs.push({ t: '  ☞ ' + nMore + ' more in the memory of ' + A.agent(ag).short + '.', c: 'meta', a: { ref: ag }, nohy: true });
    return [{ id: ag, runs }];
  }

  // ── slots ────────────────────────────────────────────────────────────────────────
  // a region is a list of columns {x, y0, w, rows, lead}; slots run down each column in turn
  function slotsOf(cols) {
    const out = [];
    cols.forEach((c, ci) => { for (let i = 0; i < c.rows; i++) out.push({ x: c.x, y: c.y0 + i * c.lead, w: c.w, col: ci }); });
    return out;
  }
  // flow, dropping items from the end until it fits; returns { lines, kept }
  function fit(make, items, slots, opts) {
    let n = items.length;
    for (;;) {
      const paras = make(items.slice(0, n), items.length - n);
      const lines = Typeset.flow(paras, slots, opts);
      if (!lines.overflow || n === 0) return { lines, kept: n };
      n--;
    }
  }
  // how many lines a stream needs if it had all the room in the world, column by column
  function need(paras, cols, tailW, opts) {
    const slots = slotsOf(cols);
    const lines = Typeset.flow(paras, (k) => slots[k] || { x: 0, y: 0, w: tailW }, opts);
    return Math.max(0, lines.used - slots.length);
  }

  // ── paint ────────────────────────────────────────────────────────────────────────
  F.paint = (S, stage, ctx) => {
    const g = S.g, U = App.U, { keyOf } = ctx;
    const optsH = { base: 'f-hand', mode: 'greedy', align: 'left', hyphenate: false };

    // ring I — her hand, a U round the island
    const her = herItems(S, keyOf);
    const side = Math.floor(g.islH / g.hl);
    const sideCols = [{ x: g.r1LX, y0: g.islY, w: g.r1W, rows: side, lead: g.hl }, { x: g.r1RX, y0: g.islY, w: g.r1W, rows: side, lead: g.hl }];
    const bandY = g.islB + U(20), bandW = (g.r1RX + g.r1W - g.r1LX - U(32)) / 2;
    const maxBand = Math.max(3, Math.floor((g.bot - bandY - U(150)) / g.hl));
    const herNeed = need(herParas(her), sideCols, bandW, optsH);
    const bandRows = Math.min(maxBand, Math.max(2, Math.ceil(herNeed / 2)));
    const herCols = sideCols.concat([{ x: g.r1LX, y0: bandY, w: bandW, rows: bandRows, lead: g.hl }, { x: g.r1LX + bandW + U(32), y0: bandY, w: bandW, rows: bandRows, lead: g.hl }]);
    const herFit = fit((its, more) => {
      const ps = herParas(its);
      if (more) ps.push({ runs: [{ t: '☞ ' + more + ' more in her hand on this chapter', c: 'date rm' }], align: 'left' });
      return ps;
    }, her, slotsOf(herCols), optsH);
    const r1 = el('div', 'ringI fo-her');
    const herBox = el('div', 'nt');
    Typeset.paint(herBox, herFit.lines, { protrude: false });
    r1.appendChild(herBox);
    const herUsedBand = herFit.lines.filter(l => l.col >= 2);
    const uBot = herUsedBand.length ? Math.max.apply(null, herUsedBand.map(l => l.y)) + g.hl : g.islB;
    stage.appendChild(r1);

    // ring II — the agents: two Ls and a cap
    const r2 = el('div', 'ringII fo-gl');
    const zoneY = Math.max(uBot, g.islB) + U(26);
    const zoneRows = Math.max(0, Math.floor((g.bot - zoneY) / g.rl));
    const colTop = g.capY;
    const sideRows = (yBottom) => Math.floor((yBottom - colTop) / g.rl);
    const zW = (App.W - 2 * g.M - 3 * U(28)) / 4;
    const zx = (i) => g.M + i * (zW + U(28));
    const optsA = (ag) => ({ base: App.V[ag].ring, tol: 3.5, hyphenPenalty: 30 });
    const clItems = agentItems(S, 'claude', keyOf), cxItems = agentItems(S, 'codex', keyOf);
    const clCol = { x: g.clX, y0: colTop, w: g.clW, rows: sideRows(zoneY - U(10)), lead: g.rl };
    const cxCol = { x: g.cxX, y0: colTop, w: g.cxW, rows: sideRows(zoneY - U(10)), lead: g.rl };
    const clNeed = need(agentRuns('claude', clItems), [clCol], zW, optsA('claude'));
    const cxNeed = need(agentRuns('codex', cxItems), [cxCol], zW, optsA('codex'));
    // the four columns under the U are shared out by how much each has to say
    let nCl = clNeed + cxNeed ? Math.round(4 * clNeed / (clNeed + cxNeed)) : 2;
    nCl = Math.max(clNeed ? 1 : 0, Math.min(cxNeed ? 3 : 4, nCl));
    const under = (from, n, needed) => {
      const rows = Math.min(zoneRows, Math.max(1, Math.ceil(needed / Math.max(1, n))));
      const cols = [];
      for (let i = 0; i < n; i++) cols.push({ x: zx(from + i), y0: zoneY, w: zW, rows, lead: g.rl });
      return cols;
    };
    const streams = [
      { ag: 'claude', items: clItems, cols: [clCol].concat(under(0, nCl, clNeed)) },
      { ag: 'codex', items: cxItems, cols: [cxCol].concat(under(nCl, 4 - nCl, cxNeed)) }
    ];
    // the cap: Antigravity, three columns over her U and the island
    const capW = g.r1RX + g.r1W - g.r1LX, capGut = U(26), capCw = (capW - 2 * capGut) / 3;
    const capCols = [0, 1, 2].map(i => ({ x: g.r1LX + i * (capCw + capGut), y0: g.capY, w: capCw, rows: g.capLines, lead: g.rl }));
    streams.push({ ag: 'antigravity', items: agentItems(S, 'antigravity', keyOf), cols: capCols });
    streams.forEach(st => {
      if (!st.items.length) return;
      const r = fit((its, more) => agentRuns(st.ag, its, more), st.items, slotsOf(st.cols), optsA(st.ag));
      const box = el('div', 'gl fo-stream gl-' + App.V[st.ag].k);
      box.dataset.agent = st.ag;
      Typeset.paint(box, r.lines, { fontSize: App.fs(App.V[st.ag].ring) });
      r2.appendChild(box);
    });
    stage.appendChild(r2);

    // ring III — the section numbers, and a hairline under the cap: the waterline of the commentary
    const r3 = el('div', 'ringIII');
    ctx.mainLines.forEach(ln => {
      if (!ln.first || ln.p.noSec || !ln.p.n) return;
      const s = el('div', 'secno fo-secno', String(ln.p.n));
      s.style.left = (g.islX - U(23)) + 'px'; s.style.top = (g.islY + ln.y) + 'px';
      r3.appendChild(s);
    });
    stage.appendChild(r3);
    Typeset.justify(stage);
    S.noteItems = [];
  };

  // hovering a mark or a gloss lights both ends
  F.hover = (stage, id) => {
    stage.querySelectorAll('.fo-lit').forEach(e => e.classList.remove('fo-lit'));
    stage.classList.toggle('fo-focus', !!id);
    if (!id) return;
    stage.querySelectorAll('[data-gid="' + id + '"], .nt .ln[data-b="' + id + '"]').forEach(e => e.classList.add('fo-lit'));
  };
})();

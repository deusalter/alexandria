// memory.js — her memory: ring I unwound through time.
// One of her entries is the island, in her own face, ragged (nobody has ever set her words but her).
// Ring I is only ever her own words: what she wrote before that this entry reaches back to, on the
// left; what she wrote later that points back at it, on the right. The glossators may cite her, but
// only from the outer ring, with ring I standing between. Along the foot runs the chronicle: sixteen
// years as one rule, one hairline per entry, her marginal notes as a fine rain beneath it.
(function () {
  'use strict';
  const { A, el } = App;
  let stage = null, S = null;

  const KIND = {
    journal: 'journal', 'reading-log': 'reading log', 'letter-received': 'letter received', list: 'list',
    conversation: 'preserved conversation', letter: 'letter', email: 'email', 'email-received': 'email received',
    fragment: 'fragment', photo: 'photograph, by its caption', 'voice-note': 'voice note', dream: 'dream',
    postcard: 'postcard', messages: 'messages'
  };
  const MEMS = A.memories.slice().sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  const person = (id) => (A.meta.correspondents || []).find(p => p.id === id);
  const short = (s, n) => s.length <= n ? s : s.slice(0, n).replace(/\s\S*$/, '') + ' …';
  const plain = (m) => (m.text && m.text.length ? m.text : (m.turns || []).filter(t => t.who === 'ines').map(t => t.text)).join(' ');

  // ── who in her archive belongs beside this entry ─────────────────────────────────
  function related(m) {
    const out = [];
    for (const o of MEMS) {
      if (o.id === m.id || o.voice !== 'human') continue;
      let s = 0;
      if (o.links.includes(m.id)) s += 4;           // she later pointed back at it
      if (m.links.includes(o.id)) s += 4;           // it reaches back to her
      const shared = o.motifs.filter(x => m.motifs.includes(x)).length;
      s += shared;
      if (s >= 2) out.push({ o, s, back: o.links.includes(m.id) || m.links.includes(o.id) });
    }
    const pick = (arr) => arr.sort((a, b) => b.s - a.s || (a.o.date < b.o.date ? 1 : -1)).slice(0, 4).sort((a, b) => a.o.date < b.o.date ? -1 : 1);
    return { before: pick(out.filter(x => x.o.date < m.date)), after: pick(out.filter(x => x.o.date >= m.date)) };
  }
  // the glossators who have cited her here — never nearer than ring II
  function citations(m) {
    const out = [];
    for (const ag of A.agents) {
      for (const k in ag.memory) for (const it of ag.memory[k]) {
        let note = null;
        if (it.evidence) { const ev = it.evidence.find(e => e.ref === m.id); if (ev) note = ev.note; }
        if (!note && it.target === m.id) note = it.text;
        if (!note && it.sources && it.sources.some(s => s.ref === m.id)) note = it.summary;
        if (note) out.push({ agent: ag.id, id: it.id, title: it.claim || it.title || it.question, note, conf: it.confidence, date: it.created || it.date || it.updated });
      }
    }
    for (const d of A.discoveries) {
      const nd = d.nodes.find(n => n.ref === m.id);
      if (!nd) continue;
      const others = d.nodes.filter(n => n.ref !== m.id).map(n => App.cite(n.ref)).slice(0, 3);
      out.push({ agent: d.agent, id: d.id, disc: d, title: '‖ ' + d.title, note: nd.role.replace(/^\w/, c => c.toUpperCase()) + '. = ' + others.join(' = '), conf: d.strength, date: d.date });
    }
    return out;
  }

  // ── the island ───────────────────────────────────────────────────────────────────
  function island(m, g) {
    const U = App.U, e = App.esc;
    const isl = el('div', 'island mem-isl');
    const top = g.top + U(16);
    const bottom = S.chronY - U(80);
    Object.assign(isl.style, { left: g.islX + 'px', top: top + 'px', width: g.islW + 'px', height: (bottom - top) + 'px' });
    const who = m.with ? (A.agent(m.with) ? A.agent(m.with).name : (person(m.with) || {}).name) : null;
    const kick = el('div', 'mem-kick', e(KIND[m.kind] || m.kind) + ' &nbsp;·&nbsp; <span class="num">' + App.date(m.date) + '</span>' + (m.place ? ' &nbsp;·&nbsp; ' + e(m.place) : '') + (who ? ' &nbsp;·&nbsp; ' + (m.voice === 'correspondent' ? 'from ' : 'with ') + e(who) : '') + (m.turns && m.turns[0].at ? ' &nbsp;·&nbsp; <span class="num">' + m.turns[0].at.slice(11) + '–' + m.turns[m.turns.length - 1].at.slice(11) + '</span>' : ''));
    isl.appendChild(kick);
    const t = el('div', 'mem-title', e(m.title));
    isl.appendChild(t);
    // the galley: her words; a long entry scrolls inside the island, nothing else moves
    const gal = el('div', 'galley mem-gal');
    const GX = U(64), galH = bottom - top - U(96);
    Object.assign(gal.style, { left: -GX + 'px', top: U(96) + 'px', width: (g.islW + GX + U(24)) + 'px', height: galH + 'px' });
    const inner = el('div', 'galley-in'); inner.style.paddingBottom = U(48) + 'px';
    gal.appendChild(inner);
    isl.appendChild(gal);
    let y = U(4);
    const W = g.islW;
    const set = (paras, base, lead, o) => {
      const lines = Typeset.flow(paras, (k) => ({ x: GX + ((o && o.x) || 0), y: y + k * lead, w: W - ((o && o.x) || 0) }), Object.assign({ base, mode: 'greedy', align: 'left', hyphenate: false }, o || {}));
      Typeset.paint(inner, lines, { fontSize: App.fs(base), protrude: false });
      y += lines.used * lead;
    };
    const L = U(32);
    if (m.turns) {
      // a preserved exchange: her turns in her face; the other voice quoted inside her page, in its own
      // face, indented, ragged — never re-set — with its siglum hanging in the margin
      m.turns.forEach((tn, i) => {
        const ag = A.agent(tn.who);
        const mine = tn.who === 'ines';
        const sig = mine ? 'I.V.' : ag ? App.V[ag.id].sig : (person(tn.who) || { name: tn.who }).name.split(' ')[0];
        const base = mine ? 'f-handtx' : ag ? App.V[ag.id].tx : 'f-cotx';
        const lead = mine ? L : ag ? U(28) : L;
        if (i) y += U(10);
        const runs = [{ t: sig + '  ', c: 'turn-sig ' + (mine ? 'c-h' : ag ? App.V[ag.id].c : 'c-co'), nohy: true }].concat(App.runs(tn.text, mine ? 'human' : ag ? ag.id : 'correspondent', {}));
        set([{ runs }], base, lead, { x: mine ? 0 : U(28) });
      });
    } else {
      const corr = m.voice === 'correspondent';
      const base = corr ? 'f-cotx' : 'f-handtx';
      const paras = m.text.map((p, i) => ({ runs: App.runs(p, corr ? 'correspondent' : 'human', {}), indent: i && !corr ? App.fs(base) * 1.5 : 0, gap: corr && i ? 0.35 : 0 }));
      set(paras, base, L);
    }
    inner.style.height = (y + U(48)) + 'px';
    S.gal = gal;
    if (y > galH) {
      const more = el('div', 'mem-more', '↓');
      more.style.left = (W + U(8)) + 'px'; more.style.top = (bottom - top - U(22)) + 'px';
      isl.appendChild(more);
      gal.addEventListener('scroll', () => { more.style.opacity = gal.scrollTop + gal.clientHeight >= gal.scrollHeight - U(52) ? 0 : 1; });
    }
    return isl;
  }

  // ── ring I: her own words, before and after ─────────────────────────────────────
  function ringI(m, g, rel) {
    const U = App.U;
    const r1 = el('div', 'ringI');
    const top = g.top + U(16) + U(100);
    const col = (x) => ({ x, w: g.r1W, top, bottom: S.chronY - U(64), lead: g.hl, base: 'f-hand', mode: 'greedy', align: 'left', hyphenate: false, gap: U(14) });
    let li = 0;
    const note = (r) => {
      const o = r.o;
      const letter = String.fromCharCode(97 + li++);
      S.letters[o.id] = letter;
      const paras = Page.noteParas({ id: o.id, letter, lemma: short(o.title, 34), text: short(plain(o), r.back ? 150 : 110), date: o.date });
      return { id: o.id, cls: 'nt' + (r.back ? ' back' : ''), data: { ref: o.id, mid: o.id }, paras };
    };
    const head = (t) => ({ cls: 'mem-h', paras: [{ runs: [{ t, c: 'reg-h', nohy: true }], align: 'left' }] });
    const L = rel.before.map(note), R = rel.after.map(note);
    if (L.length) Page.stack(r1, [head('earlier, hers')].concat(L), col(g.r1LX));
    if (R.length) Page.stack(r1, [head('later, hers')].concat(R), col(g.r1RX));
    return r1;
  }

  // ── ring II: the glossators, at arm's length ────────────────────────────────────
  function ringII(m, g, cites) {
    const U = App.U;
    const r2 = el('div', 'ringII');
    const left = [], right = [];
    let nl = 0, nr = 0;
    cites.forEach((c, i) => {
      const side = c.agent === 'claude' ? 'L' : c.agent === 'codex' ? 'R' : (nl <= nr ? 'L' : 'R');
      const tail = Page.glossTail({ date: c.date, conf: c.conf });
      const paras = Page.glossParas({ agent: c.agent, id: c.id, title: short(c.title, 120), text: short(c.note, 240), num: i + 1, tail });
      const it = { id: c.id, cls: 'gl ' + App.V[c.agent].ring, data: { ref: c.id, agent: c.agent }, paras };
      if (side === 'L') { left.push(it); nl += c.note.length; } else { right.push(it); nr += c.note.length; }
    });
    const top = g.top + U(16) + U(100);
    const col = (x, w, base) => ({ x, w, top, bottom: x < g.islX ? S.appTop - U(20) : S.chronY - U(64), lead: g.rl, base, gap: U(12), tol: 3.5 });
    // each gloss is set in its own face; stack them one by one, so each column may hold several voices
    const stackMixed = (items, x, w) => {
      let y = top;
      for (const it of items) y = Page.stack(r2, [it], Object.assign(col(x, w, App.V[it.data.agent].ring), { top: y })) + U(4);
    };
    left.concat(right).forEach((it, i) => { const h = it.paras[0].hang; if (h) h.t = String(i + 1); });
    stackMixed(left, g.r2LX, g.r2LW);
    stackMixed(right, g.r2RX, g.r2RW);
    return r2;
  }

  // ── ring III: the apparatus, and the chronicle ──────────────────────────────────
  function apparatus(m, g, cites) {
    const U = App.U, e = App.esc;
    const r3 = el('div', 'ringIII');
    const paras = [];
    const P = (label, runs) => paras.push({ runs: [{ t: label + '] ', c: 'sc ink', nohy: true }].concat(runs), align: 'left', rest: U(10) });
    P('source', [{ t: m.source + '.' }]);
    if (m.with) { const p = person(m.with), ag = A.agent(m.with); P(m.voice === 'correspondent' ? 'from' : 'with', [{ t: ag ? ag.name : p.name, c: ag ? App.V[ag.id].q : '' }, { t: p ? '. ' + short(p.note, 90) : '' }]); }
    const pts = m.links.filter(l => A.get(l));
    if (pts.length) {
      const runs = [];
      pts.forEach((l, i) => { const v = App.voice(l); runs.push({ t: App.cite(l), c: 'ref ' + v.c, a: { ref: l }, nohy: true }); if (i < pts.length - 1) runs.push({ t: ' · ' }); });
      P('points to', runs);
    }
    if (m.motifs.length) P('motifs', [{ t: m.motifs.map(x => (A.get(x) || { name: x }).name.toLowerCase()).join(', ') + '.' }]);
    P('words', [{ t: String(m.words) + (cites.length ? '; cited ' + cites.length + '× by the glossators' : '; no glossator has cited it') + '.', c: 'num' }]);
    const lines = Typeset.flow(paras, (k) => ({ x: g.r2LX, y: k * g.rl, w: g.r2LW }), { base: 'f-app', mode: 'greedy', align: 'left', hyphenate: false });
    // the apparatus stands on the chronicle: set it from the bottom up
    const n = lines.used;
    S.appTop = S.chronY - U(64) - n * g.rl;
    lines.forEach(l => { l.y += S.appTop; });
    const box = el('div', 'app');
    Typeset.paint(box, lines, { fontSize: App.fs('f-app'), protrude: false });
    r3.appendChild(box);
    r3.appendChild(chronicle(m, g));
    return r3;
  }

  function chronicle(m, g) {
    const U = App.U;
    const x0 = U(36), x1 = App.W - U(36), y = S.chronY;
    const t0 = Date.UTC(2011, 0, 1), t1 = Date.UTC(2027, 0, 1);
    const X = (iso) => { const [yy, mm, dd] = iso.slice(0, 10).split('-').map(Number); return x0 + (Date.UTC(yy, mm - 1, dd) - t0) / (t1 - t0) * (x1 - x0); };
    const c = el('div', 'chron');
    const axis = el('div', 'ch-axis'); Object.assign(axis.style, { left: x0 + 'px', width: (x1 - x0) + 'px', top: y + 'px' }); c.appendChild(axis);
    for (let yr = 2011; yr <= 2026; yr++) {
      const x = X(yr + '-01-01');
      const t = el('div', 'ch-yr', String(yr)); t.style.left = x + 'px'; t.style.top = (y + U(13)) + 'px'; c.appendChild(t);
      const k = el('div', 'ch-yk'); k.style.left = x + 'px'; k.style.top = y + 'px'; c.appendChild(k);
    }
    // her marginal notes in books, as a fine rain under the rule
    for (const a of A.annotations) {
      const r = el('div', 'ch-ann'); r.style.left = X(a.date) + 'px'; r.style.top = (y + U(3)) + 'px'; c.appendChild(r);
    }
    // the glossators arrive
    const imp = X('2025-03-02');
    const ar = el('div', 'ch-arrive', '<span class="q-cl">Cl.</span> <span class="q-cx">Cx.</span> <span class="q-ag">Ag.</span>');
    ar.style.left = imp + 'px'; ar.style.top = (y + U(13)) + 'px'; c.appendChild(ar);
    // one hairline per entry; its height is its length
    for (const o of MEMS) {
      const h = U(9) + Math.sqrt(o.words) * U(1.9);
      const k = el('div', 'ch-t' + (o.voice === 'correspondent' ? ' co' : '') + (o.id === m.id ? ' cur' : ''));
      k.dataset.mid = o.id;
      Object.assign(k.style, { left: X(o.date) + 'px', top: (y - h) + 'px', height: h + 'px' });
      const ag = A.agent(o.with);
      if (ag && o.turns) { const cap = el('i'); cap.style.background = 'var(--' + App.V[ag.id].k + ')'; k.appendChild(cap); }
      const lt = S.letters[o.id];
      if (lt) { const l = el('b', 'ch-l', lt); k.appendChild(l); }
      c.appendChild(k);
    }
    const lab = el('div', 'ch-lab'); lab.style.top = (y - U(82)) + 'px';
    c.appendChild(lab);
    S.lab = lab; S.X = X;
    const show = (id) => {
      c.querySelectorAll('.ch-t.hot').forEach(x => x.classList.remove('hot'));
      stage.querySelectorAll('.nt.fw').forEach(x => x.classList.remove('fw'));
      stage.classList.toggle('focusing', !!id && !!S.letters[id]);
      if (!id) { lab.style.opacity = 0; return; }
      const o = A.get(id);
      const k = c.querySelector('.ch-t[data-mid="' + id + '"]');
      if (k) k.classList.add('hot');
      const n = stage.querySelector('.nt[data-mid="' + id + '"]'); if (n) n.classList.add('fw');
      lab.innerHTML = '<span class="' + (o.voice === 'correspondent' ? 'c-co' : 'c-h') + '">' + App.esc(o.title) + '</span> <span class="num">' + App.date(o.date) + '</span> <em>' + (KIND[o.kind] || o.kind) + '</em>';
      const x = X(o.date);
      lab.style.opacity = 1;
      const w = lab.offsetWidth;
      lab.style.left = Math.max(x0, Math.min(x1 - w, x - w / 2)) + 'px';
    };
    S.showTick = show;
    c.addEventListener('mouseover', (ev) => { const k = ev.target.closest('.ch-t'); if (k) show(k.dataset.mid); });
    c.addEventListener('mouseleave', () => show(null));
    c.addEventListener('click', (ev) => { const k = ev.target.closest('.ch-t'); if (k) App.go('#human-memory/' + k.dataset.mid, k); });
    return c;
  }

  function build() {
    const m = S.m, g = S.g, U = App.U;
    stage.innerHTML = '';
    S.chronY = App.H - U(104);
    S.letters = {};
    const rel = related(m), cites = citations(m);
    const r1 = ringI(m, g, rel);          // first, so the letters are known to the chronicle
    const r3 = apparatus(m, g, cites);    // then the apparatus, so ring II knows where it stops
    const isl = island(m, g);
    stage.appendChild(isl);
    stage.appendChild(r1);
    stage.appendChild(ringII(m, g, cites));
    stage.appendChild(r3);
    Typeset.justify(stage);
    stage.onmouseover = (ev) => { const n = ev.target.closest('.nt[data-mid]'); if (n) S.showTick(n.dataset.mid); else if (!ev.target.closest('.chron')) S.showTick(null); };

    const i = MEMS.indexOf(m);
    App.head('<span class="c-h">Ines Varley</span> &nbsp;·&nbsp; memory', '<span class="sc">' + App.esc(KIND[m.kind] || m.kind) + '</span> &nbsp; ' + App.esc(m.title));
    App.foot('ring I unwound · ' + MEMS.length + ' entries · ' + A.annotations.length + ' notes in books · 2011–2026', (i + 1) + ' / ' + MEMS.length);
    App.direct([
      { k: '← →', t: 'through time', fn: () => step(1) }, { k: '⇧ ← →', t: 'a year' },
      { t: 'her words are never re-set' }, { k: '0–5', t: 'rings' }, { k: 'N', t: App.night ? 'day' : 'night', fn: () => App.setNight(!App.night) }
    ]);
    App.arrive(isl.querySelector('.mem-title') || isl);
  }

  function step(d, year) {
    const i = MEMS.indexOf(S.m);
    let j = i + d;
    if (year) {
      const y = +S.m.date.slice(0, 4) + d;
      j = d > 0 ? MEMS.findIndex(o => +o.date.slice(0, 4) >= y) : MEMS.map(o => +o.date.slice(0, 4) <= y).lastIndexOf(true);
      if (j < 0) j = d > 0 ? MEMS.length - 1 : 0;
    }
    j = (j + MEMS.length) % MEMS.length;
    const k = stage.querySelector('.ch-t[data-mid="' + MEMS[j].id + '"]');
    App.go('#human-memory/' + MEMS[j].id, k);
  }

  function enter(args, st) {
    stage = st;
    const m = args[0] && A.typeOf(args[0]) === 'memory' ? A.get(args[0]) : A.get('h-2019-03-17');
    S = { m, g: Page.geo() };
    build();
  }
  function key(e, typing) {
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return false;
    const k = e.key;
    if (k === 'ArrowRight') { step(1, e.shiftKey); return true; }
    if (k === 'ArrowLeft') { step(-1, e.shiftKey); return true; }
    if (k === 'ArrowDown' || k === ' ' || k === 'PageDown') { S.gal.scrollBy({ top: App.U(k === 'ArrowDown' ? 64 : 320), behavior: 'smooth' }); return true; }
    if (k === 'ArrowUp' || k === 'PageUp') { S.gal.scrollBy({ top: -App.U(k === 'ArrowUp' ? 64 : 320), behavior: 'smooth' }); return true; }
    return false;
  }
  App.surfaces['human-memory'] = { enter, key, remake: () => App.route(), leave: () => { S = null; } };
})();

// discovery.js — a parallel is a synopsis: the sources set side by side under an arcade of
// rules, each in its own face, and slid until the rows the glossator says are one thought stand
// on one line. The glossator's claim is the "=" in the gutters, in its ink. Her verdict is hers.
(function () {
  'use strict';
  const { A, el } = App;
  const D = window.Discovery = { state: {}, said: {} };
  D.statusOf = (d) => D.state[d.id] || d.status;
  D.sign = (d) => { const s = D.statusOf(d); return s === 'new' ? '<span class="sym">☞</span> ' : s === 'contested' ? '<span class="c-h">†</span> ' : s === 'kept' ? '<span class="q-h cs">I.V.</span> ' : ''; };
  D.lineHTML = (d, here) => {
    const others = d.nodes.filter(nd => !here.includes(nd.ref)).map(nd => App.esc(App.cite(nd.ref)));
    return D.sign(d) + '<span class="sig">‖ ' + App.esc(d.title) + '</span> <span class="meta">= ' + others.slice(0, 3).join(' = ') + '</span>';
  };

  let stage = null, S = null;
  const norm = (s) => s.replace(/\*/g, '');
  const FACE = { book: 'f-syn', human: 'f-synh', correspondent: 'f-synco', claude: 'f-cl', codex: 'f-cx', antigravity: 'f-ag' };

  // the paragraphs round a quotation, cut to a window
  function context(nd) {
    const t = A.typeOf(nd.ref);
    const host = t === 'block' ? nd.ref.split(':')[0] : nd.ref;
    let raw = '';
    try { raw = A.textOf(host) || ''; } catch (e) { raw = ''; }
    const ps = norm(raw).split(/\n\s*\n/).map(p => p.replace(/\n/g, ' / ').trim()).filter(Boolean);
    const q = norm(nd.quote).split(/\s*…\s*/).sort((a, b) => b.length - a.length)[0];
    let pi = ps.findIndex(p => p.includes(q));
    if (pi < 0) return [[{ t: '“' + norm(nd.quote) + '”', c: 'sq' }]];
    const out = [];
    const p = ps[pi], at = p.indexOf(q);
    let pre = p.slice(0, at), post = p.slice(at + q.length);
    const cutL = (s, n) => { if (s.length <= n) return s; const c = s.slice(s.length - n); const i = c.search(/[.!?]”?\s+\S/); return '… ' + (i >= 0 && i < n - 40 ? c.slice(i).replace(/^[.!?]”?\s+/, '') : c.replace(/^\S*\s/, '')); };
    const cutR = (s, n) => { if (s.length <= n) return s; const c = s.slice(0, n); const i = Math.max(c.lastIndexOf('. '), c.lastIndexOf('? '), c.lastIndexOf('; ')); return (i > 60 ? c.slice(0, i + 1) : c.replace(/\s\S*$/, '')) + ' …'; };
    let before = 0, after = 0;
    pre = cutL(pre, 330); post = cutR(post, 520);
    before = pre.length; after = post.length;
    const head = [], tail = [];
    for (let i = pi - 1; i >= 0 && before < 200; i--) { const s = cutL(ps[i], 240 - before > 80 ? 240 - before : 80); head.unshift(s); before += s.length; if (s.startsWith('…')) break; }
    for (let i = pi + 1; i < ps.length && after < 380; i++) { const s = cutR(ps[i], 420 - after > 90 ? 420 - after : 90); tail.push(s); after += s.length; if (s.endsWith('…')) break; }
    head.forEach(s => out.push([{ t: s, c: 'ctx' }]));
    out.push([{ t: pre, c: 'ctx' }, { t: q, c: 'sq' }, { t: post, c: 'ctx' }].filter(r => r.t));
    tail.forEach(s => out.push([{ t: s, c: 'ctx' }]));
    return out;
  }

  function wghtFor(agent, s) {
    if (agent === 'codex') return s > 0.85 ? 700 : s > 0.6 ? 500 : s > 0.3 ? 400 : 300;
    return Math.round(220 + s * 420);
  }
  D.wght = wghtFor;

  function draw(animate) {
    const d = S.d, U = App.U, W = App.W, H = App.H;
    const v = App.V[d.agent], st = D.statusOf(d);
    const aligned = st !== 'dismissed';
    stage.innerHTML = '';
    const e = App.esc;
    const m = U(36), top = U(76);
    const listW = U(196);
    const arcX = m + listW + U(44), arcW = W - m - arcX;

    // ── ring III, left: the canon table ──
    const list = el('div', 'canons ringIII');
    Object.assign(list.style, { left: m + 'px', top: top + 'px', width: listW + 'px' });
    list.appendChild(el('div', 'cat-h f-cat', 'Canons'));
    A.discoveries.forEach((x, i) => {
      const s = D.statusOf(x);
      const row = el('div', 'canon f-cat' + (x.id === d.id ? ' cur' : '') + (s === 'dismissed' ? ' gone' : ''),
        '<span class="cn">' + App.roman(i + 1) + '</span><span class="cs2">' + (s === 'new' ? '<span class="sym">☞</span>' : s === 'contested' ? '<span class="c-h">†</span>' : s === 'kept' ? '<span class="c-h">·</span>' : '') + '</span><span class="ct ' + App.V[x.agent].q + (s === 'dismissed' ? ' struck-h' : '') + '">' + e(x.title) + '</span>');
      row.dataset.ref = x.id;
      list.appendChild(row);
    });
    list.appendChild(el('div', 'canon-key f-app', '<span class="sym">☞</span> unread &nbsp; <span class="c-h">·</span> kept by her &nbsp; <span class="c-h">†</span> contested<br><span class="struck-h">struck</span>: dismissed, in her ink<br>the face of a title is its proposer’s'));
    stage.appendChild(list);

    // ── ring II: the argument, in the proposer's face ──
    const arg = el('div', 'ringII');
    const n = A.discoveries.indexOf(d) + 1;
    const ttl = el('div', 'syn-title ' + v.tx + ' ' + v.c + (st === 'dismissed' ? ' struck-h' : ''), e(d.title));
    ttl.style.fontWeight = wghtFor(d.agent, d.strength); ttl.style.left = arcX + 'px'; ttl.style.top = (top - U(8)) + 'px';
    arg.appendChild(ttl);
    const meta = el('div', 'syn-meta ' + v.ring, '<span class="sig">' + v.sig + '</span> &nbsp;canon ' + App.roman(n) + ' &nbsp;·&nbsp; ' + d.kind + ' &nbsp;·&nbsp; ' + App.date(d.date) + ' &nbsp;·&nbsp; <span class="num">c. ' + d.strength.toFixed(2) + '</span>');
    meta.style.left = arcX + 'px'; meta.style.top = (top + U(40)) + 'px';
    arg.appendChild(meta);
    const thW = Math.min(U(800), arcW - U(330));
    const th = el('div', 'gl');
    const thLines = Typeset.flow([{ runs: App.runs(d.thesis, d.agent, {}) }], (k) => ({ x: arcX, y: top + U(66) + k * U(28), w: thW }), { base: v.tx, tol: 3 });
    Typeset.paint(th, thLines, { fontSize: App.fs(v.tx) });
    arg.appendChild(th);
    stage.appendChild(arg);
    const thB = top + U(66) + thLines.length * U(28);

    // ── ring I: her verdict, in her hand, at the head ──
    const r1 = el('div', 'ringI');
    const resp = D.said[d.id] || (D.state[d.id] ? null : d.response);
    const hx = arcX + arcW - U(290) + U(14);
    S.hx = hx; S.hy = top;
    if (resp) {
      const paras = Page.noteParas({ id: d.id, lemma: resp.stance, text: resp.text, date: resp.date, more: resp.reason ? [resp.reason] : null });
      Page.stack(r1, [{ paras, cls: 'nt', anchorY: top }], { x: hx, w: U(276), top, bottom: top + U(180), lead: U(20), base: 'f-hand', mode: 'greedy', align: 'left', hyphenate: false });
    } else if (st === 'new') {
      const nn = el('div', 'syn-new f-hand', '<span class="sym">☞</span> <span class="rm">unread.</span> She has not answered this.');
      nn.style.left = hx + 'px'; nn.style.top = top + 'px';
      r1.appendChild(nn);
    }
    stage.appendChild(r1);

    // ── the arcade ──
    const lead = U(22);
    const nc = d.nodes.length;
    const gut = U(34);
    const cw = Math.min(U(320), (arcW - gut * (nc - 1)) / nc);
    const used = cw * nc + gut * (nc - 1);
    const ax = arcX + (arcW - used) / 2 * 0;      // ranged left under the argument
    const headY = Math.max(thB + U(26), top + U(160));
    const headH = U(68);
    const bodyY = headY + headH + U(12);
    const expLines = 7;
    const footY = H - U(72) - expLines * U(16);
    const rows = Math.floor((footY - U(24) - bodyY) / lead);
    const bodyH = rows * lead;
    const arc = el('div', 'arcade island');
    Object.assign(arc.style, { left: ax + 'px', top: headY + 'px', width: used + 'px', height: (bodyY + bodyH - headY) + 'px' });
    arc.appendChild(el('div', 'arc-top'));
    const cols = [];
    d.nodes.forEach((nd, i) => {
      const sv = App.voice(nd.ref);
      const prov = A.provenanceOf(nd.ref);
      const base = FACE[prov] || 'f-syn';
      const x = i * (cw + gut);
      const hd = el('div', 'arc-head', '<div class="ah-c ' + sv.c + '">' + e(App.cite(nd.ref)) + '</div><div class="ah-r ' + v.ring + '">' + e(nd.role) + '</div>');
      Object.assign(hd.style, { left: x + 'px', width: cw + 'px', height: headH + 'px' });
      hd.dataset.ref = nd.ref;
      arc.appendChild(hd);
      if (i) { const r = el('div', 'arc-rule'); r.style.left = (x - gut / 2) + 'px'; r.style.top = U(8) + 'px'; r.style.height = (headH - U(8)) + 'px'; arc.appendChild(r); }
      const ctx = context(nd);
      const paras = ctx.map((runs, k) => ({ id: nd.ref, runs: runs.map(r => ({ t: r.t, c: r.c === 'sq' ? 'sq lem-' + v.k : r.c })), indent: k ? U(14) : 0 }));
      const human = prov === 'human';
      const lines = Typeset.flow(paras, (k) => ({ x: 0, y: k * lead, w: cw }), human ? { base, mode: 'greedy', align: 'left', hyphenate: false } : { base, tol: 3.5, hyphenPenalty: 30 });
      let q = lines.findIndex(ln => ln.parts.some(pt => (ln.p.runs[pt.r].c || '').startsWith('sq')));
      if (q < 0) q = 0;
      const inner = el('div', 'arc-in');
      const col = el('div', 'arc-col');
      Object.assign(col.style, { left: (x - U(10)) + 'px', top: (bodyY - headY) + 'px', width: (cw + U(20)) + 'px', height: bodyH + 'px' });
      inner.style.left = U(10) + 'px';
      col.dataset.ref = nd.ref;
      Typeset.paint(inner, lines, { fontSize: App.fs(base), protrude: !human });
      col.appendChild(inner);
      arc.appendChild(col);
      cols.push({ q, inner, n: lines.length, x });
    });
    stage.appendChild(arc);
    Typeset.justify(arc);
    const R = Math.min(Math.max.apply(null, cols.map(c => c.q)), Math.max(3, rows - 8));
    const place = (on) => cols.forEach((c, i) => { c.inner.style.transitionDelay = (i * 70) + 'ms'; c.inner.style.transform = 'translateY(' + ((on ? R - c.q : 0) * lead) + 'px)'; });
    // the claim itself: an equals sign in each gutter, in the proposer's ink
    const eqs = [];
    cols.forEach((c, i) => {
      if (!i) return;
      const q = el('div', 'syn-eq ' + v.ring, '=');
      q.style.left = (c.x - gut) + 'px'; q.style.width = gut + 'px'; q.style.top = (bodyY - headY + R * lead) + 'px'; q.style.lineHeight = lead + 'px';
      q.style.fontWeight = wghtFor(d.agent, d.strength);
      arc.appendChild(q); eqs.push(q);
    });
    const rowRule = el('div', 'syn-row');
    rowRule.style.top = (bodyY - headY + R * lead - U(3)) + 'px';
    arc.appendChild(rowRule);
    const settle = (on) => { place(on); eqs.forEach(q => q.classList.toggle('on', on)); rowRule.classList.toggle('on', on); arc.classList.toggle('apart', !on); };
    if (animate && aligned) { settle(false); arc.classList.remove('apart'); setTimeout(() => { if (S && S.d === d) settle(true); }, 420); }
    else settle(aligned);
    S.settle = settle;

    // ── ring II, foot: the explanation, three columns in the proposer's face ──
    const ex = el('div', 'gl ringII');
    const exW = Math.min(arcW, U(1120));
    const slots = Page.bandSlots(arcX, footY, exW, 3, expLines, U(16), U(34));
    const exLines = Typeset.flow(Page.glossParas({ id: d.id, agent: d.agent, text: d.explanation }), slots, { base: v.ring, tol: 3.5, hyphenPenalty: 30 });
    Typeset.paint(ex, exLines, { fontSize: App.fs(v.ring) });
    stage.appendChild(ex);
    Typeset.justify(ex);

    App.head('<b data-href="#library/canons" data-ref="canons">Parallels</b> &nbsp;·&nbsp; canon ' + App.roman(n) + ' of ' + App.roman(A.discoveries.length), '<span class="sc">' + (st === 'new' ? 'unread' : st) + '</span> &nbsp; ' + e(d.title));
    App.foot('proposed by ' + e(A.agent(d.agent).short) + ' · ' + nc + ' witnesses', n + ' / ' + A.discoveries.length);
    direct();
    App.arrive(arc);
  }

  function direct() {
    const d = S.d, st = D.statusOf(d);
    App.direct([
      { k: '← →', t: 'canon' },
      { k: 'K', t: st === 'kept' ? 'kept' : 'keep', fn: () => verdict('kept'), cls: st === 'kept' ? 'dv' : '' },
      { k: 'C', t: st === 'contested' ? 'contested' : 'contest', fn: () => verdict('contested'), cls: st === 'contested' ? 'dv' : '' },
      { k: 'D', t: st === 'dismissed' ? 'struck' : 'strike it', fn: () => verdict('dismissed'), cls: st === 'dismissed' ? 'dv' : '' },
      { k: 'Enter', t: 'go to the first witness' }
    ].concat(d.id === 'd-05' ? [{ k: '=', t: 'Codex and Claude disputing it', fn: () => App.go('#dispute/s-10') }] : [{ k: 'N', t: App.night ? 'day' : 'night', fn: () => App.setNight(!App.night) }]));
  }

  function verdict(stance) {
    const d = S.d;
    const was = D.statusOf(d);
    if (was === stance) return;
    const today = A.meta.today;
    const finish = (text) => {
      D.state[d.id] = stance;
      D.said[d.id] = { date: today, stance, text: text || (stance === 'kept' ? 'Kept.' : stance === 'dismissed' ? 'No.' : 'Not sure.') };
      draw(false);
      if (stance === 'dismissed') { S.settle(true); requestAnimationFrame(() => requestAnimationFrame(() => S.settle(false))); }
      else if (was === 'dismissed') { S.settle(false); requestAnimationFrame(() => requestAnimationFrame(() => S.settle(true))); }
    };
    if (stance === 'kept') return finish('');
    // contesting or striking: she says why, in her hand, where the verdict stands
    stage.querySelectorAll('.ringI .nt, .syn-new').forEach(x => x.remove());
    Page.composer(stage, { x: S.hx, y: S.hy, w: App.U(276), seed: '', onDone: (text) => { if (text == null && stance !== 'dismissed') { draw(false); return; } finish(text); } });
    App.direct([{ t: stance === 'dismissed' ? 'strike it: say why, or just Enter' : 'contest it: say why', cls: 'dv' }, { k: 'Enter', t: 'set it' }, { k: 'Esc', t: 'cancel' }]);
  }

  function enter(args, st) {
    stage = st;
    const d = A.get(args[0]) && A.typeOf(args[0]) === 'discovery' ? A.get(args[0]) : A.get('d-01');
    S = { d };
    draw(true);
  }
  function step(n) {
    const i = A.discoveries.indexOf(S.d) + n;
    if (i < 0 || i >= A.discoveries.length) return;
    App.go('#discovery/' + A.discoveries[i].id);
  }
  function key(e, typing) {
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return false;
    const k = e.key.toLowerCase();
    if (k === 'arrowright' || k === 'arrowdown' || k === 'j') { step(1); return true; }
    if (k === 'arrowleft' || k === 'arrowup') { step(-1); return true; }
    if (k === 'k') { verdict('kept'); return true; }
    if (k === 'c') { verdict('contested'); return true; }
    if (k === 'd') { verdict('dismissed'); return true; }
    if (k === '=' && S.d.id === 'd-05') { App.go('#dispute/s-10'); return true; }
    if (k === 'enter') { App.go(App.hrefOf(S.d.nodes[0].ref), stage.querySelector('.arc-col')); return true; }
    return false;
  }
  App.surfaces.discovery = { enter, key, leave: () => { S = null; }, remake: () => App.route() };
})();

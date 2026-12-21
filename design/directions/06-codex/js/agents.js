/* Legenda — agents.js : Book V, Of the Three Hands. What each agent thinks it knows.
 * Three chapters, each in its author's face and colour, in pencil. A hypothesis is a specimen:
 * one leaf per piece of evidence (for, to the right, coloured; against, to the left, dashed),
 * one joint per revision, and a head coloured in as far as the agent's confidence goes.
 * Her verdicts are the only ink on these leaves. What she has not opened is still in its author's hand.
 */
(function () {
  'use strict';
  const LG = window.LG, A = LG.A, el = LG.el, P = LG.Pencil;
  const COL = { claude: 'rose', codex: 'viridian', antigravity: 'orange' };
  const STATUS = { open: 'open', supported: 'supported', weakened: 'weakened', 'confirmed-by-human': 'confirmed by her', 'rejected-by-human': 'rejected by her', abandoned: 'abandoned by its author' };

  function hypCanvas(h, w, hgt) {
    const c = document.createElement('canvas');
    const sh = P.sheet(c, w, hgt);
    const C = P.pig(), col = C[COL[h.agent]];
    const s = hgt * 0.43, K = LG.Spec.Kit(w * 0.46, hgt * 0.52, s, LG.hash(h.id));
    const st = h.status, fallen = st === 'rejected-by-human' || st === 'abandoned', weak = st === 'weakened', ghost = st === 'abandoned';
    const jit = ((LG.hash(h.id) % 7) - 3) * 0.035;
    const top = fallen ? [0.56, -0.12] : weak ? [0.34 + jit, 0.3] : [jit, 0.44];
    const ctl = fallen ? [-0.02, 0.7] : weak ? [-0.04, 0.5] : [-jit, -0.1];
    const stem = [];
    for (let i = 0; i <= 12; i++) { const t = i / 12, u = 1 - t; stem.push([2 * u * t * ctl[0] + t * t * top[0], u * u * -0.95 + 2 * u * t * ctl[1] + t * t * top[1]]); }
    const dash = ghost ? [3.2, 2.6] : null;
    K.l([[-0.55, -0.95], [-0.2, -0.96], [0.3, -0.94], [0.6, -0.95]], { w: 1.2 });
    K.l(stem, { w: 1.5, dash });
    // the evidence: for, a leaf on the right, coloured; against, a thorn on the left, graphite
    const n = h.evidence.length;
    h.evidence.forEach((e, i) => {
      const p = stem[Math.max(2, Math.round(((i + 1) / (n + 1.6)) * 11))];
      if (e.weight === 0) { K.e(p[0] - 0.07, p[1] + 0.02, 0.04, 0.04, { fills: null, line: { w: 0.8 } }); return; }
      if (e.weight > 0) {
        const L = 0.36 + (i % 2) * 0.05, tip = [p[0] + L, p[1] + 0.16];
        K.p([p, [p[0] + L * 0.45, p[1] + 0.17], tip, [p[0] + L * 0.6, p[1] - 0.02]], { erase: false, fills: ghost ? null : [K.f(col, 0.6, 0.6), K.f(C.leaf, -0.6, 0.28)], line: { w: 0.9, dash } });
        K.l([p, tip], { w: 0.5, alpha: 0.6 });
      } else {
        K.p([[p[0], p[1] + 0.035], [p[0] - 0.2, p[1] + 0.07], [p[0], p[1] - 0.03]], { smooth: false, erase: false, fills: [K.f(C.graphite, 1.2, 0.55)], line: { w: 0.85 } });
      }
    });
    // joints: one for each revision, a sheath at the node
    h.history.forEach((x, k) => { const p = stem[Math.min(11, 1 + Math.round(((k + 0.5) / h.history.length) * 9))]; K.p([[p[0] - 0.05, p[1] - 0.012], [p[0] + 0.05, p[1] - 0.012], [p[0] + 0.045, p[1] + 0.03], [p[0] - 0.045, p[1] + 0.03]], { smooth: false, fills: [K.f(C.yolk, 0.2, 0.9)], line: { w: 0.7 } }); });
    // the head: a capsule cut lengthways, coloured in to the agent's confidence
    const hx = top[0], hy = top[1] + 0.3, R = 0.27;
    const upto = { y: K.t([0, hy - R])[1] - h.confidence * 2 * R * s };
    const fill = ghost ? null : [K.f(col, -0.9, 0.85), K.f(col, 0.5, 0.4)];
    if (h.agent === 'claude') { // an ovoid berry: seeds in two files either side of a placenta
      const body = LG.Spec.ell(hx, hy, R * 0.72, R, 30);
      K.p(LG.Spec.ell(hx, hy, R * 0.8, R * 1.08, 30), { fills: [K.F(C.graphite, { a: 0.785, al: 0.35, gap: 1.2, wm: 0.4 })], line: { w: 1.1, dash } });
      K.p(body, { fills: fill, upto, line: { w: 0.8, dash } });
      K.l([[hx, hy - R * 0.85], [hx, hy + R * 0.85]], { w: 0.6, alpha: 0.7 });
      for (let k = 0; k < 6; k++) { const y = hy - R * 0.62 + k * R * 0.25; [-1, 1].forEach((sd) => K.e(hx + sd * R * 0.3, y, 0.028, 0.04, { rot: sd * 0.4, fills: null, line: { w: 0.6 } })); }
      K.l([[hx - 0.04, hy + R * 1.08], [hx, hy + R * 1.26], [hx + 0.04, hy + R * 1.08]], { w: 0.7, smooth: false });
    } else if (h.agent === 'codex') { // a square pod, ruled in cells, as if for counting
      K.p([[hx - R * 0.8, hy - R], [hx + R * 0.8, hy - R], [hx + R * 0.8, hy + R], [hx - R * 0.8, hy + R]], { smooth: false, fills: fill, upto, line: { w: 1.15, dash } });
      for (let k = 1; k < 5; k++) K.l([[hx - R * 0.8, hy - R + (k * 2 * R) / 5], [hx + R * 0.8, hy - R + (k * 2 * R) / 5]], { w: 0.5, alpha: 0.7, smooth: false });
      K.l([[hx, hy - R], [hx, hy + R]], { w: 0.5, alpha: 0.7, smooth: false });
      K.l([[hx - R * 0.8, hy + R], [hx - R * 0.5, hy + R * 1.3], [hx + R * 0.5, hy + R * 1.3], [hx + R * 0.8, hy + R]], { w: 0.8, smooth: false });
    } else { // an inflated bladder, ribbed, with two floats tethered above it
      K.p([[hx, hy - R], [hx - R * 0.95, hy - R * 0.1], [hx - R * 0.5, hy + R * 0.9], [hx, hy + R * 1.05], [hx + R * 0.5, hy + R * 0.9], [hx + R * 0.95, hy - R * 0.1]], { fills: fill, upto, line: { w: 1.15, dash } });
      [-0.5, 0, 0.5].forEach((f) => K.l([[hx, hy - R], [hx + f * R * 1.1, hy + R * 0.1], [hx + f * R * 0.5, hy + R * 0.98]], { w: 0.5, alpha: 0.6 }));
      [[-0.32, 0.62, C.yolk], [0.28, 0.74, C.cerulean]].forEach((b) => { K.l([[hx, hy + R * 1.05], [hx + b[0], hy + b[1]]], { w: 0.45, alpha: 0.7, smooth: false }); K.e(hx + b[0], hy + b[1] + 0.05, 0.05, 0.05, { fills: ghost ? null : [K.f(b[2], 0.3, 0.8)], line: { w: 0.7, dash } }); });
    }
    // the scale: graduated 0 to 1 beside the head, and where the confidence stands on it
    const sx = hx - R - 0.2;
    K.l([[sx, hy - R], [sx, hy + R]], { w: 0.7, smooth: false });
    for (let k = 0; k <= 10; k++) K.l([[sx, hy - R + (k * 2 * R) / 10], [sx - (k % 5 ? 0.025 : 0.055), hy - R + (k * 2 * R) / 10]], { w: 0.5, smooth: false });
    const cyy = hy - R + h.confidence * 2 * R;
    K.p([[sx + 0.01, cyy], [sx + 0.07, cyy + 0.03], [sx + 0.07, cyy - 0.03]], { smooth: false, fills: [K.f(col, 0, 1, null, 1)], line: { w: 0.6 } });
    K.parts.forEach((p) => { if (p.line !== false) { p.line = Object.assign({ passes: 3 }, p.line || {}); p.line.w = (p.line.w || 1.1) * K.lw; } });
    sh.render(K.parts, { seed: LG.hash(h.id) });
    // her verdict: the only ink
    if (st === 'confirmed-by-human' || st === 'rejected-by-human') {
      sh.layer((cx) => {
        const a = K.t([hx, hy]);
        if (st === 'confirmed-by-human') P.contour(cx, [[a[0] + R * s * 1.15, a[1] - R * s * 0.5], [a[0] + R * s * 1.42, a[1] - R * s * 0.05], [a[0] + R * s * 2.1, a[1] - R * s * 1.5]], false, false, { color: C.blue, w: 2.3, alpha: 1, wob: 0.4, passes: 2 }, 5);
        else { P.contour(cx, [[a[0] - R * s * 1.5, a[1] - R * s * 1.2], [a[0] + R * s * 1.5, a[1] + R * s * 1.25]], false, false, { color: C.blue, w: 2.3, alpha: 1, wob: 0.6, passes: 2 }, 6); P.contour(cx, [[a[0] + R * s * 1.4, a[1] - R * s * 1.25], [a[0] - R * s * 1.4, a[1] + R * s * 1.2]], false, false, { color: C.blue, w: 2.1, alpha: 1, wob: 0.6, passes: 2 }, 7); }
      }, { tooth: 0.12, mode: 'source-over' });
    }
    c.className = 'specimen';
    return c;
  }
  LG.Spec.hypCanvas = hypCanvas;

  function spark(h, agent) {
    const W = 300, H = 78, pad = 16;
    const t0 = +new Date(h.created), t1 = +new Date(A.meta.today);
    const X = (d) => pad + ((+new Date(d) - t0) / Math.max(1, t1 - t0)) * (W - pad * 2 - 30), Y = (c) => H - 16 - c * (H - 34);
    let d = '', dots = '', px = null;
    h.history.forEach((p, i) => { const x = X(p.date) + (i && X(p.date) - px < 16 ? 16 - (X(p.date) - px) : 0), y = Y(p.confidence); d += (i ? 'H' + x + 'V' + y : 'M' + x + ' ' + y); dots += '<circle cx="' + x + '" cy="' + y + '" r="2.6"/><text x="' + x + '" y="' + (y - 8) + '">' + p.confidence.toFixed(2).replace(/^0/, '') + '</text>'; px = x; });
    d += 'H' + (W - pad - 6);
    return '<svg class="spark" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '"><path class="ax" d="M' + pad + ' ' + Y(0) + 'H' + (W - pad) + 'M' + pad + ' ' + Y(1) + 'H' + (W - pad) + '"/><path class="ln" d="' + d + '"/>' + dots + '<text class="lab" x="' + pad + '" y="' + (H - 2) + '">' + LG.year(h.created) + '</text><text class="lab" x="' + (W - pad) + '" y="' + (H - 2) + '" text-anchor="end">today</text></svg>';
  }

  LG.surfaces['agent-memory'] = {
    mount(root, args) {
      let agentId = LG.agentIds.includes(args[0]) ? args[0] : 'claude';
      let want = args[1] || null;
      if (want && A.get(want) && A.get(want).agent) agentId = A.get(want).agent;
      const ag = A.agent ? A.agent(agentId) : A.agents.find((x) => x.id === agentId);
      const mem = ag.memory;
      const surface = el('div', { class: 'surface plate chapter ' + agentId });
      root.append(surface);
      const pending = [];
      const all = [...mem.understanding, ...mem.interpretations, ...mem.hypotheses, ...mem.research];
      const unread = () => all.filter((x) => !LG.isRead(x.id)).length;

      /* sealable text: asemic in the author's hand until she opens it */
      function seal(node, item, when) {
        if (LG.isRead(item.id)) { if (LG.state.firstRead[item.id]) node.append(el('div', { class: 'first', text: 'first read ' + LG.fmtDate(LG.state.firstRead[item.id]) })); return; }
        node.classList.add('sealed');
        const note = el('div', { class: 'sealnote', text: 'unread · written ' + LG.fmtDate(when) + ' · click to read' });
        node.append(note);
        const parts = LG.$$('.tx', node);
        pending.push(() => parts.forEach((p) => LG.Asemic.veil(p, agentId)));
        const open = (e) => {
          if (!node.classList.contains('sealed')) return;
          if (e) e.stopPropagation();
          node.classList.remove('sealed');
          (async () => { for (const p of parts) await LG.Asemic.resolve(p, { rate: 60 }); })();
          LG.markRead(item.id);
          note.className = 'first'; note.textContent = 'first read ' + LG.fmtDate(A.meta.today);
          count.textContent = stat();
          const card = LG.$('.hy[data-id="' + item.id + '"]', surface); if (card) card.classList.remove('sealed');
        };
        node.addEventListener('click', open);
        node._open = open;
      }

      /* ---- the three chapters */
      const tabs = el('nav', { class: 'chtabs' });
      LG.agentIds.forEach((id, i) => {
        const a2 = A.agents.find((x) => x.id === id);
        const b = el('a', { class: 'cht ' + id + (id === agentId ? ' on' : ''), href: '#agent-memory/' + id });
        b.append(LG.Margin.siglum(id, id === agentId ? 44 : 30), el('span', { class: 'caps', html: 'chapter ' + ['one', 'two', 'three'][i] + ' · ' + LG.esc(a2.short) }), el('span', { class: 'tm', text: a2.temperament }));
        tabs.append(b);
      });
      surface.append(tabs);

      const stat = () => { const u = unread(); return mem.understanding.length + ' understandings · ' + mem.interpretations.length + ' readings · ' + mem.hypotheses.length + ' hypotheses · ' + mem.research.length + ' researches' + (u ? ' · ' + u + ' she has not opened' : ' · all opened'); };
      const intro = el('header', { class: 'chintro' });
      const count = el('div', { class: 'caps', text: stat() });
      intro.append(el('p', { class: 'self tx', text: ag.self }), el('div', { class: 'manner', html: ag.manner.map((m) => '<span>' + LG.esc(m) + '</span>').join('') }), count);
      surface.append(intro);

      /* ---- plate: nine hypotheses */
      const sec = (n, name, note) => { const h = el('div', { class: 'sech' }); h.append(LG.Asemic.numeral(n, 13), el('span', { class: 'caps', text: name }), el('span', { class: 'cap', text: note })); return h; };
      surface.append(sec(1, 'Hypotheses', 'a leaf for each piece of evidence · a joint for each revision · the head coloured as far as the confidence goes · ink is hers'));
      const hyp = el('section', { class: 'hyps' });
      const grid = el('div', { class: 'hygrid' }), detail = el('div', { class: 'hydetail' });
      hyp.append(grid, detail); surface.append(hyp);
      let selH = mem.hypotheses.find((h) => h.id === want) || mem.hypotheses[0];
      mem.hypotheses.forEach((h, i) => {
        const card = el('button', { class: 'hy st-' + h.status + (LG.isRead(h.id) ? '' : ' sealed'), 'data-id': h.id, onclick: () => pick(h) });
        card.append(hypCanvas(h, 168, 176));
        const cap = el('div', { class: 'hc' });
        cap.append(el('span', { class: 'fig', text: 'fig. ' + (i + 1) }), el('span', { class: 'cf', text: h.confidence.toFixed(2) }), el('span', { class: 'stt', text: STATUS[h.status] }));
        card.append(cap);
        grid.append(card);
      });
      function pick(h, quiet) {
        selH = h;
        LG.$$('.hy', grid).forEach((c) => c.classList.toggle('on', c.dataset.id === h.id));
        detail.innerHTML = '';
        const i = mem.hypotheses.indexOf(h);
        const top = el('div', { class: 'caps', text: 'fig. ' + (i + 1) + ' · ' + h.id + ' · ' + STATUS[h.status] + ' · first stated ' + LG.fmtDate(h.created) });
        const claim = el('p', { class: 'claim tx', text: h.claim });
        const conf = el('div', { class: 'conf' });
        conf.innerHTML = '<div class="big">' + h.confidence.toFixed(2) + '<i>confidence, by its own account</i></div>' + spark(h, agentId);
        const hist = el('ol', { class: 'hist' });
        h.history.forEach((x) => { const li = el('li'); li.append(el('span', { class: 'd', text: LG.fmtDate(x.date) }), el('span', { class: 'c', text: x.confidence.toFixed(2) }), el('span', { class: 'tx', text: x.note })); hist.append(li); });
        const ev = el('div', { class: 'evid' });
        ev.append(el('div', { class: 'caps', text: 'evidence · ' + h.evidence.filter((e) => e.weight > 0).length + ' for, ' + h.evidence.filter((e) => e.weight < 0).length + ' against' }));
        h.evidence.forEach((e) => {
          const r = el('div', { class: 'ev ' + (e.weight > 0 ? 'for' : e.weight < 0 ? 'against' : 'null') });
          r.append(el('span', { class: 'sg', text: e.weight > 0 ? '+' : e.weight < 0 ? '−' : '○' }));
          const b = el('div');
          b.append(el('a', { class: 'ref', text: A.get(e.ref) ? A.label(e.ref) : e.ref, onclick: (x) => { x.stopPropagation(); LG.follow(e.ref); } }), el('span', { class: 'tx', text: e.note }));
          r.append(b); ev.append(r);
        });
        const inner = el('div', { class: 'hyd' }); inner.append(top, claim, conf, hist, ev); detail.append(inner);
        if (h.human) { const v = el('div', { class: 'verdict' }); v.append(el('div', { class: 'caps', text: h.human.stance + ' · ' + LG.fmtDate(h.human.date) + ' · in her hand' }), el('div', { class: 'hand', text: h.human.text })); inner.append(v); }
        seal(inner, h, h.history[h.history.length - 1].date); detail._open = inner._open || null;
        if (!LG.isRead(h.id)) { const run = pending.splice(0); if (surface.isConnected) run.forEach((f) => f()); else pending.push(...run); }
        if (!quiet) { history.replaceState(null, '', '#agent-memory/' + agentId + '/' + h.id); LG.route.hash = 'agent-memory/' + agentId + '/' + h.id; }
        head();
      }

      /* ---- understanding */
      surface.append(sec(2, 'Understanding', 'what it takes her and the work to be, and each time it changed its mind'));
      const und = el('section', { class: 'unds' });
      mem.understanding.forEach((u) => {
        const it = el('article', { class: 'und', 'data-id': u.id });
        it.append(el('h4', { class: 'tx', text: u.title }), el('p', { class: 'tx', html: LG.md(u.text) }));
        const rv = el('ol', { class: 'revs' });
        u.revisions.forEach((r) => { const li = el('li'); li.append(el('span', { class: 'd', text: LG.fmtDate(r.date) }), el('span', { class: 'tx', text: r.note })); rv.append(li); });
        it.append(rv);
        seal(it, u, u.updated);
        und.append(it);
      });
      surface.append(und);

      /* ---- readings */
      surface.append(sec(3, 'Readings', 'interpretations, each pinned to the place it reads'));
      const rd = el('section', { class: 'reads' });
      mem.interpretations.forEach((i) => {
        const it = el('article', { class: 'read', 'data-id': i.id });
        const hd = el('div', { class: 'rh' });
        hd.append(el('a', { class: 'ref', text: A.label(i.target), onclick: (e) => { e.stopPropagation(); LG.follow(i.target); } }), el('span', { class: 'cf', text: i.confidence.toFixed(2) }), el('span', { class: 'd', text: LG.fmtDate(i.date) }));
        it.append(hd, el('h4', { class: 'tx', text: i.title }), el('p', { class: 'tx', html: LG.md(i.text) }));
        seal(it, i, i.date);
        rd.append(it);
      });
      surface.append(rd);

      /* ---- research */
      surface.append(sec(4, 'Research', 'questions it went away with, and what it brought back'));
      const rs = el('section', { class: 'reads res' });
      mem.research.forEach((r) => {
        const it = el('article', { class: 'read', 'data-id': r.id });
        const hd = el('div', { class: 'rh' }); hd.append(el('span', { class: 'd', text: LG.fmtDate(r.date) }));
        it.append(hd, el('h4', { class: 'tx', text: r.question }), el('p', { class: 'tx', html: LG.md(r.summary) }));
        const ol = el('ol', { class: 'finds' }); (r.findings || []).forEach((f) => ol.append(el('li', { class: 'tx', html: LG.md(f) }))); it.append(ol);
        const src = el('div', { class: 'srcs' });
        (r.sources || []).forEach((s) => { const a = el(s.ref && A.get(s.ref) ? 'a' : 'span', { text: (s.author ? s.author + ', ' : '') + s.title + (s.year ? ' (' + s.year + ')' : '') }); if (s.ref && A.get(s.ref)) a.onclick = (e) => { e.stopPropagation(); LG.follow(s.ref); }; src.append(a); });
        it.append(src);
        seal(it, r, r.date);
        rs.append(it);
      });
      surface.append(rs);
      surface.append(el('div', { class: 'fin cap', html: 'End of the chapter. &nbsp; ' + LG.agentIds.filter((x) => x !== agentId).map((x) => '<a href="#agent-memory/' + x + '">' + LG.Margin.NAMES[x] + '’s chapter →</a>').join(' &nbsp;·&nbsp; ') }));

      function head() { LG.setHead({ book: 'agent-memory', sub: ag.name + ', ' + ag.temperament.toLowerCase(), guide: [selH.id, STATUS[selH.status]], where: 'since ' + LG.fmtDate(ag.since), folio: LG.agentIds.indexOf(agentId) + 1 }); }
      pick(selH, true);
      pending.splice(0).forEach((f) => f());
      if (want && !mem.hypotheses.includes(A.get(want))) { const n = LG.$('[data-id="' + want + '"]', surface); if (n) { root.scrollTop = n.getBoundingClientRect().top + root.scrollTop - 160; n.classList.add('cur'); } }

      const onKey = (e) => {
        const t = e.target; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName))) return;
        if (e.metaKey || e.ctrlKey || e.altKey || LG.over.classList.contains('open')) return;
        const ai = LG.agentIds.indexOf(agentId), hi = mem.hypotheses.indexOf(selH);
        if (e.key === 'ArrowRight' || e.key === ']') LG.go('agent-memory/' + LG.agentIds[(ai + 1) % 3]);
        else if (e.key === 'ArrowLeft' || e.key === '[') LG.go('agent-memory/' + LG.agentIds[(ai + 2) % 3]);
        else if (e.key === 'j') pick(mem.hypotheses[(hi + 1) % mem.hypotheses.length]);
        else if (e.key === 'k') pick(mem.hypotheses[(hi + mem.hypotheses.length - 1) % mem.hypotheses.length]);
        else if (e.key === 'Enter' || e.key === ' ') { if (detail._open) detail._open(); e.preventDefault(); }
        else if (e.key === 'c') LG.go('agent-memory/claude'); else if (e.key === 'x') LG.go('agent-memory/codex'); else if (e.key === 'a') LG.go('agent-memory/antigravity');
      };
      document.addEventListener('keydown', onKey);
      return () => { document.removeEventListener('keydown', onKey); };
    },
  };
})();

/* agents.js — Plate E, the Intelligences: what the three agents hold.
   Her memory is a sounded chart: dated, verbatim, flat. Theirs is a wheel: typed, numbered, revisable, and every claim
   carries its gauge. Each agent's wheel is laid in its own tincture and turns in its own manner:
   the Prism refracts smoothly, the Linkage steps on an escapement, the Orrery runs on an eccentric. */
(function () {
  'use strict';
  const PE = window.PE, E = PE.E, A = PE.A, f = E.f, D = Math.PI / 180;
  const CX = 716, CY = 556, R0 = 88, R1 = 270, R2 = 320, GAP = 3.6;
  const SECT = ['understanding', 'interpretations', 'hypotheses', 'research'];
  const SNAME = { understanding: 'Understanding', interpretations: 'Interpretations', hypotheses: 'Hypotheses', research: 'Research' };
  const SONE = { understanding: 'Understanding', interpretation: 'Interpretation', hypothesis: 'Hypothesis', research: 'Research' };
  const STYLE = { claude: 'smooth', codex: 'stepped', antigravity: 'eccentric' };
  const S = { agent: 'claude', at: { claude: 0, codex: 0, antigravity: 0 } };
  let host, field, svg, col, leaf, wheels = {}, win;
  const titleOf = (o) => o.title || o.claim || o.question;
  const clip = (s, n) => { s = PE.plain(s); if (s.length <= n) return s; const c = s.slice(0, n); return c.slice(0, Math.max(8, c.lastIndexOf(' '))).replace(/[,;:—-]+$/, '') + '…'; };

  /* tone laid into a sector, each agent in its own line */
  function tinct(agent, r0, r1, a0, a1) {
    if (r1 - r0 < 0.8) return null;
    if (agent === 'claude') return E.el('path', { class: 'hx', d: E.arcHatch(CX, CY, r0, r1, a0, a1, 2.5) });
    if (agent === 'codex') {
      let d = ''; let row = 0;
      for (let r = r0 + 2; r < r1; r += 3.6, row++) { const st = 3.9 / r / D; for (let a = a0 + st / 2 + (row % 2 ? st / 2 : 0); a < a1; a += st) { const [x, y] = E.pt(CX, CY, r, a); d += `M${f(x)} ${f(y)}h0.01`; } }
      return E.el('path', { class: 'hd', d });
    }
    let d = ''; const span = a1 - a0;
    for (let r = r0 - 14; r < r1; r += 4.2) {
      const ra = Math.max(r0, r), rb = Math.min(r1, r + 14); if (rb <= ra) continue;
      const ta = (ra - r) / 14, tb = (rb - r) / 14;
      const [x0, y0] = E.pt(CX, CY, ra, a0 + span * ta), [x1, y1] = E.pt(CX, CY, rb, a0 + span * tb);
      d += `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`;
    }
    return E.el('path', { class: 'hx', d });
  }

  function buildWheel(agent) {
    const g0 = A.get(agent), mem = g0.memory;
    const W = { agent, slots: [], sect: [] };
    const N = SECT.reduce((s, k) => s + mem[k].length, 0), pitch = (360 - GAP * 4) / N;
    W.pitch = pitch; W.N = N;
    const ecc = agent === 'antigravity' ? 30 : 0, ea = 205;
    const rin = (a) => (ecc ? ecc * Math.cos((a - ea - 180) * D) + Math.sqrt(R0 * R0 - Math.pow(ecc * Math.sin((a - ea - 180) * D), 2)) : R0);
    W.ecc = ecc; W.ea = ea;
    const g = E.el('g', { class: 'wheel w-' + agent + ' t-' + PE.TINCT[agent] });
    const face = 'wl v-' + agent;
    let a = GAP / 2, div = '';
    SECT.forEach((k) => {
      const first = W.slots.length, aStart = a;
      mem[k].forEach((o) => {
        const am = a + pitch / 2, ri = rin(am);
        const slot = { o, kind: o.kind, a: am, i: W.slots.length, ri };
        const sg = E.el('g', { class: 'slot k-' + o.kind + (o.status ? ' s-' + o.status : ''), 'data-i': slot.i });
        sg.append(E.el('path', { class: 'hit', d: E.sector(CX, CY, ri, R2 + 26, a, a + pitch) }));
        const t = E.el('text', { class: face, 'dominant-baseline': 'central' });
        const maxc = Math.floor((R1 - ri - 20) / (agent === 'codex' ? 6.05 : 5.5));
        t.textContent = clip(titleOf(o), maxc);
        slot.t = t; slot.tr = ri + 10; sg.append(t);
        const b0 = R1 + 3, bl = R2 - R1 - 6, w0 = a + 1.1, w1 = a + pitch - 1.1;
        if (o.confidence != null) {
          const fill = tinct(agent, b0, b0 + bl * o.confidence, w0, w1); if (fill) sg.append(fill);
          sg.append(E.el('path', { class: 'bar', d: E.sector(CX, CY, b0, b0 + Math.max(1.2, bl * o.confidence), w0, w1) }));
          (o.history || []).slice(0, -1).forEach((h) => sg.append(E.el('path', { class: 'was', d: E.arc(CX, CY, b0 + bl * h.confidence, w0, w1) })));
          if (o.status) { const st = E.el('text', { class: 'st' + (o.status === 'confirmed-by-human' ? ' ok' : ''), 'dominant-baseline': 'central' }); st.textContent = PE.STATUS[o.status][0]; slot.st = st; sg.append(st); }
        } else if (o.kind === 'understanding') {
          let d = ''; o.revisions.forEach((r, q) => { d += E.arc(CX, CY, b0 + 5 + q * 6, w0, w1); }); sg.append(E.el('path', { class: 'rev', d }));
        } else if (o.kind === 'research') {
          let d = ''; (o.sources || []).forEach((s, q) => { const [x, y] = E.pt(CX, CY, b0 + 6 + q * 8.5, am); d += `M${f(x - 2.6)} ${f(y)}a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0`; }); sg.append(E.el('path', { class: 'src', d }));
        }
        slot.g = sg; W.slots.push(slot); g.append(sg);
        const [x0, y0] = E.pt(CX, CY, rin(a), a), [x1, y1] = E.pt(CX, CY, R2, a); div += `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`;
        a += pitch;
      });
      const [x0, y0] = E.pt(CX, CY, rin(a), a), [x1, y1] = E.pt(CX, CY, R2, a); div += `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`;
      /* the sector's name, on the limb */
      const idT = E.id('st'), idB = E.id('sb'), mid = (aStart + a) / 2, half = Math.min(40, (a - aStart) / 2);
      g.append(E.el('path', { id: idT, d: E.arc(CX, CY, R2 + 40, mid - half, mid + half), fill: 'none' }), E.el('path', { id: idB, d: E.arc(CX, CY, R2 + 48, mid + half, mid - half), fill: 'none' }));
      const tp = E.el('textPath', { href: '#' + idT, startOffset: '50%' }); tp.textContent = `${SNAME[k]} · ${mem[k].length}`;
      g.append(E.el('text', { class: 'lt sect', 'text-anchor': 'middle' }, tp));
      g.append(E.el('path', { class: 'ln', d: E.arc(CX, CY, R2 + 30, aStart + 0.6, a - 0.6) }), E.el('path', { class: 'hair', d: E.ticks(CX, CY, R2 + 26, aStart + 0.6, a - 0.6, pitch, 4) }));
      W.sect.push({ k, first, n: mem[k].length, mid, tp, idT, idB, top: true });
      a += GAP;
    });
    g.prepend(E.el('path', { class: 'hair', d: div }));
    g.prepend(E.el('circle', { class: 'ln', cx: CX, cy: CY, r: R2 }), E.el('circle', { class: 'ln', cx: CX, cy: CY, r: R1 }), E.el('circle', { class: 'hair faint', cx: CX, cy: CY, r: R1 + 3 + (R2 - R1 - 6) / 2 }));
    /* the hub */
    const [hx, hy] = E.pt(CX, CY, ecc, ea + 180);
    W.hubC = [ecc, ea + 180];
    g.append(E.el('circle', { class: 'ln', cx: f(hx), cy: f(hy), r: R0 }), E.el('circle', { class: 'hair', cx: f(hx), cy: f(hy), r: R0 - 5 }));
    if (ecc) g.append(E.el('circle', { class: 'ln', cx: CX, cy: CY, r: 3 }), E.el('path', { class: 'hair', d: `M${CX} ${CY}L${f(hx)} ${f(hy)}` }));
    const em = PE.makeEmblem(agent, 118); em.node.style.setProperty('--bg', 'var(--paper)');
    W.em = em; W.g = g;
    const layer = E.el('g', { class: 'wheel-layer', 'data-agent': agent }); layer.append(g, em.node);
    W.layer = layer;
    const angOf = (i) => { const k = ((i % N) + N) % N; return W.slots[k].a + 360 * Math.floor(i / N); };
    W.rot = 0;
    W.turn = (pos) => {
      const i0 = Math.floor(pos), t = pos - i0; const ang = angOf(i0) + (angOf(i0 + 1) - angOf(i0)) * t;
      W.rot = -ang; g.setAttribute('transform', `rotate(${f(-ang)} ${CX} ${CY})`);
      const [ex, ey] = E.pt(CX, CY, W.hubC[0], W.hubC[1] - ang);
      em.node.setAttribute('x', f(ex - 59)); em.node.setAttribute('y', f(ey - 59));
      W.slots.forEach((s) => {
        const abs = (((s.a - ang) % 360) + 540) % 360 - 180; const flip = Math.abs(abs) > 90;
        if (flip !== s.flip || !s.placed) {
          s.flip = flip; s.placed = true;
          const [x, y] = E.pt(CX, CY, s.tr, s.a);
          s.t.setAttribute('x', f(x)); s.t.setAttribute('y', f(y)); s.t.setAttribute('transform', `rotate(${f(s.a + (flip ? 180 : 0))} ${f(x)} ${f(y)})`); s.t.setAttribute('text-anchor', flip ? 'end' : 'start');
          if (s.st) { const [p, q] = E.pt(CX, CY, R2 + 6, s.a); s.st.setAttribute('x', f(p)); s.st.setAttribute('y', f(q)); s.st.setAttribute('transform', `rotate(${f(s.a + (flip ? 180 : 0))} ${f(p)} ${f(q)})`); s.st.setAttribute('text-anchor', flip ? 'end' : 'start'); }
        }
      });
      W.sect.forEach((s) => { const abs = (((s.mid - ang) % 360) + 360) % 360; const top = abs > 180; if (top !== s.top) { s.top = top; s.tp.setAttribute('href', '#' + (top ? s.idT : s.idB)); } });
    };
    W.rotor = E.Rotor({ steps: N, pos: 0, style: STYLE[agent], onMove: (p) => W.turn(p), onStep: (i) => { S.at[agent] = i; if (S.agent === agent) show(); } });
    W.sect.forEach((s) => { s.top = null; });
    W.turn(0);
    g.addEventListener('click', (e) => { const sg = e.target.closest('.slot'); if (sg) W.rotor.to(+sg.dataset.i); });
    return W;
  }

  function build(el) {
    host = el;
    field = E.h('div', { class: 'field agm' });
    svg = E.el('svg', { viewBox: '0 0 1600 1000' });
    PE.AGENTS.forEach((ag) => { wheels[ag] = buildWheel(ag); svg.append(wheels[ag].layer); });
    win = E.el('g', { class: 'window' }); svg.append(win);
    field.append(svg);
    field.append(E.h('header', { class: 'ag-head' }, `<p class="plate-no">Plate E · what the three agents hold</p><h1 class="plate-title">The Intelligences</h1>`));
    col = E.h('div', { class: 'ag-col' }); leaf = E.h('article', { class: 'ag-leaf' });
    field.append(col, leaf);
    field.append(E.h('p', { class: 'ag-note' }, `Her memory is a chart: dated, in her words, never redrawn. <span class="soft">Theirs is a wheel: numbered, typed, and revisable. Every claim shows its gauge, the places the gauge used to stand, and what she said.</span>`));
    host.append(field);
    PE.AGENTS.forEach((ag) => {
      const g = A.get(ag), m = g.memory;
      const b = E.h('button', { class: 'ag-who', 'data-agent': ag });
      const em = PE.makeEmblem(ag, 64); b._em = em;
      const hs = {}; m.hypotheses.forEach((h) => { const k = PE.STATUS[h.status][0]; hs[k] = (hs[k] || 0) + 1; });
      b.append(em.node, E.h('div', null, `<p class="nm v-${ag} c-${ag}">${PE.NAME[ag]}</p><p class="tp sc">${PE.esc(g.temperament)} · ${PE.EMBLEM[ag]}</p>
        <p class="ct mono">${m.understanding.length} U · ${m.interpretations.length} I · ${m.hypotheses.length} H · ${m.research.length} R</p>
        <p class="hs mono">${Object.keys(hs).map((k) => `${hs[k]} <b class="${k === '✓' ? 'c-ines' : ''}">${k}</b>`).join(' · ')}</p>
        <p class="self v-${ag}">${PE.esc(g.self)}</p>`));
      b.addEventListener('click', () => setAgent(ag));
      col.append(b);
    });
    svg.addEventListener('wheel', (e) => { e.preventDefault(); wheels[S.agent].rotor.wheel(e.deltaY); }, { passive: false });
    leaf.addEventListener('click', (e) => { const o = e.target.closest('[data-open]'); if (o) PE.open(o.dataset.open); });
  }

  function setAgent(ag, quiet) {
    S.agent = ag;
    host.dataset.agent = ag;
    PE.AGENTS.forEach((k) => { wheels[k].layer.classList.toggle('on', k === ag); wheels[k].em.active = k === ag; });
    col.querySelectorAll('.ag-who').forEach((b) => { const on = b.dataset.agent === ag; b.classList.toggle('on', on); b._em.active = on; });
    const W = wheels[ag], h = W.pitch / 2;
    win.replaceChildren(E.el('path', { class: 'win', d: `M${E.pt(CX, CY, R0 + 34, -h).map(f).join(' ')}L${E.pt(CX, CY, R2 + 26, -h).map(f).join(' ')}A${R2 + 26} ${R2 + 26} 0 0 1 ${E.pt(CX, CY, R2 + 26, h).map(f).join(' ')}L${E.pt(CX, CY, R0 + 34, h).map(f).join(' ')}` }),
      E.el('path', { class: 'win', d: `M${CX + R2 + 26} ${CY}H1072` }), E.el('path', { class: 'win-lead', d: `M1072 ${CY}c4 -3.2 7.4 -4.6 9.8 -4.6a4.6 4.6 0 0 1 0 9.2c-2.4 0 -5.8 -1.4 -9.8 -4.6Z` }));
    if (!quiet) show();
  }

  const provOf = (id) => { const t = A.typeOf(id), ag = PE.agentOf(id); if (ag) return ag; if (t === 'discovery') return A.get(id).agent; if (t === 'memory') return A.get(id).voice === 'correspondent' ? 'book' : 'ines'; if (['annotation', 'chapter', 'manuscript', 'character'].includes(t)) return 'ines'; return 'book'; };
  const refHtml = (id) => { if (!A.get(id)) return PE.esc(id); const p = provOf(id); return `<span class="ref ${p === 'ines' ? 'r-ines' : p === 'book' ? 'r-book' : 'r-agent v-' + p + ' c-' + p}" data-open="${id}">${PE.md(A.label(id))}</span>`; };

  function histChart(o, ag) {
    const W = 458, H = 96, x0 = 30, x1 = W - 8, y0 = 12, y1 = H - 20;
    const t0 = Date.parse(o.created || o.history[0].date), t1 = Date.parse('2026-12-14');
    const X = (iso) => x0 + (Date.parse(iso) - t0) / Math.max(1, t1 - t0) * (x1 - x0), Y = (c) => y1 - c * (y1 - y0);
    const s = E.el('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'hist t-' + PE.TINCT[ag] });
    [0, 0.5, 1].forEach((c) => { s.append(E.el('path', { class: 'hair faint', d: `M${x0} ${Y(c)}H${x1}` })); const t = E.el('text', { class: 'rd', x: x0 - 6, y: Y(c) + 3, 'text-anchor': 'end' }); t.textContent = c === 0 ? '0' : c === 1 ? '1' : '.5'; s.append(t); });
    let d = '', px = null, py = null;
    o.history.forEach((h) => { const x = X(h.date), y = Y(h.confidence); d += px == null ? `M${f(x)} ${f(y)}` : `H${f(x)}V${f(y)}`; px = x; py = y; });
    d += `H${x1}`;
    s.append(E.el('path', { class: 'pk step', d }));
    o.history.forEach((h, i) => { s.append(E.el('circle', { class: 'pt', cx: f(X(h.date)), cy: f(Y(h.confidence)), r: 3 })); const t = E.el('text', { class: 'rd', x: f(Math.min(x1 - 30, X(h.date))), y: H - 4, 'text-anchor': i === 0 ? 'start' : 'middle' }); t.textContent = PE.date(h.date).replace(/ 20/, ' ’'); if (i === 0 || X(h.date) - X(o.history[i - 1].date) > 62) s.append(t); });
    if (o.human) { const x = X(o.human.date); s.append(E.el('path', { class: 'ln g', d: `M${f(x)} ${y0 - 8}V${y1 + 4}` })); const t = E.el('text', { class: 'lt it g', x: f(x + 5), y: y0 - 1 }); t.textContent = 'she answers'; s.append(t); }
    const e = E.el('text', { class: 'rd', x: x1, y: f(py - 6), 'text-anchor': 'end' }); e.textContent = 'now ' + o.confidence.toFixed(2); s.append(e);
    return s.outerHTML;
  }
  function balance(o, ag) {
    const wf = o.evidence.filter((e) => e.weight > 0).reduce((s, e) => s + e.weight, 0), wa = o.evidence.filter((e) => e.weight < 0).reduce((s, e) => s - e.weight, 0);
    const W = 458, H = 58, cx = W / 2, cy = 16, L = 140, th = Math.max(-9, Math.min(9, (wa - wf) * 3.2));
    const s = E.el('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'bal t-' + PE.TINCT[ag] });
    const [lx, ly] = [cx - L * Math.cos(th * D), cy - L * Math.sin(th * D)], [rx, ry] = [cx + L * Math.cos(th * D), cy + L * Math.sin(th * D)];
    s.append(E.el('path', { class: 'sw', d: E.swellLine(lx, ly, rx, ry, 2.4, 0.8) }), E.el('path', { class: 'ln', d: `M${cx} ${cy}l-7 13h14Z` }), E.el('path', { class: 'hx', d: E.rectHatch(cx - 16, cy + 13, 32, 4, -45, 2.4) }));
    const pan = (x, y, w, lab, n) => {
      const pw = Math.max(1, w) * 17;
      s.append(E.el('path', { class: 'hair', d: `M${f(x)} ${f(y)}V${f(y + 12)}` }));
      if (w > 0) { s.append(E.tinctFill(ag, f(x - pw / 2), f(y + 12), pw, 12, ag === 'codex' ? 3.6 : 2.8)); s.append(E.el('rect', { class: 'bar', x: f(x - pw / 2), y: f(y + 12), width: pw, height: 12 })); } else s.append(E.el('path', { class: 'hair', d: `M${f(x - 9)} ${f(y + 12)}h18` }));
      const t = E.el('text', { class: 'lt', x: f(x + (lab === 'for' ? -pw / 2 - 8 : pw / 2 + 8)), y: f(y + 22), 'text-anchor': lab === 'for' ? 'end' : 'start' }); t.textContent = `${lab} · ${n}`; s.append(t);
    };
    pan(lx, ly, wf, 'for', wf); pan(rx, ry, wa, 'against', wa);
    return s.outerHTML;
  }

  function show() {
    const ag = S.agent, W = wheels[ag], slot = W.slots[S.at[ag]], o = slot.o;
    W.g.querySelectorAll('.slot.on').forEach((n) => n.classList.remove('on')); slot.g.classList.add('on');
    const face = 'v-' + ag;
    let h = '';
    if (o.kind === 'hypothesis') {
      const st = PE.STATUS[o.status], exp = o.status === 'rejected-by-human', wd = o.status === 'abandoned';
      const fo = o.evidence.filter((e) => e.weight > 0), ag2 = o.evidence.filter((e) => e.weight < 0);
      const ev = (e) => `<li>${refHtml(e.ref)}<span class="n ${face}">${PE.md(e.note)}</span></li>`;
      h = `<p class="over sc">Hypothesis <span class="mono">${o.id}</span> · proposed ${PE.date(o.created)}</p>
        <h2 class="${face} ${exp ? 'struck' : wd ? 'withdrawn' : ''}"><span>${PE.md(o.claim)}</span></h2>
        <p class="status"><b class="${o.status === 'confirmed-by-human' ? 'c-ines' : ''}">${st[0]}</b> ${st[1]} <span class="mono">· CONFIDENCE ${o.confidence.toFixed(2)}</span></p>
        ${o.human ? `<blockquote class="her"><p>${PE.md(o.human.text)}</p><footer class="sc">Ines · ${PE.esc(o.human.stance)} · ${PE.date(o.human.date)}</footer></blockquote>` : ''}
        <p class="fh sc">The gauge, and where it stood</p>${histChart(o, ag)}
        <ol class="hnotes">${o.history.map((x) => `<li><span class="mono">${PE.date(x.date)} · ${x.confidence.toFixed(2)}</span><span class="${face}">${PE.md(x.note)}</span></li>`).join('')}</ol>
        <p class="fh sc">Evidence, weighed</p>${balance(o, ag)}
        <div class="ev"><ol class="for">${fo.map(ev).join('') || '<li class="none">nothing</li>'}</ol><ol class="against">${ag2.map(ev).join('') || '<li class="none">nothing yet</li>'}</ol></div>`;
      if (exp) h += `<p class="errata"><b>Erratum.</b> Kept on the wheel, struck through, because a refuted idea is a finding. It is not used as evidence for anything else.</p>`;
      if (wd) h += `<p class="errata"><b>Withdrawn by ${PE.NAME[ag]}</b> before she used it. The line through it is pecked: it is the agent’s own.</p>`;
    } else if (o.kind === 'interpretation') {
      h = `<p class="over sc">Interpretation <span class="mono">${o.id}</span> · ${PE.date(o.date)}</p><h2 class="${face}"><span>${PE.md(o.title)}</span></h2>
        <p class="status">of ${refHtml(o.target)} <span class="mono">· CONFIDENCE ${o.confidence.toFixed(2)}</span></p>
        <div class="txt ${face}"><p>${PE.md(o.text)}</p></div>
        <p class="errata">An interpretation is an inference. Wherever it touches her page it is drawn pecked.</p>`;
    } else if (o.kind === 'understanding') {
      h = `<p class="over sc">Understanding <span class="mono">${o.id}</span> · as revised ${PE.date(o.updated)}</p><h2 class="${face}"><span>${PE.md(o.title)}</span></h2>
        <div class="txt ${face}"><p>${PE.md(o.text)}</p></div>
        <p class="fh sc">What it said before · ${o.revisions.length} ${o.revisions.length === 1 ? 'revision' : 'revisions'}</p>
        <ol class="hnotes">${o.revisions.map((x) => `<li><span class="mono">${PE.date(x.date)}</span><span class="${face}">${PE.md(x.note)}</span></li>`).join('')}</ol>`;
    } else {
      h = `<p class="over sc">Research <span class="mono">${o.id}</span> · ${PE.date(o.date)}</p><h2 class="${face}"><span>${PE.md(o.question)}</span></h2>
        <div class="txt ${face}"><p>${PE.md(o.summary)}</p></div>
        <p class="fh sc">Findings</p><ol class="hnotes find">${o.findings.map((x, i) => `<li><span class="mono">${String.fromCharCode(97 + i)}</span><span class="${face}">${PE.md(x)}</span></li>`).join('')}</ol>
        <p class="fh sc">Sources</p><ol class="hnotes find">${(o.sources || []).map((x) => `<li><span class="mono">${x.year}</span><span>${x.ref ? refHtml(x.ref) : `<i>${PE.esc(x.title)}</i>`} <span class="soft">· ${PE.esc(x.author)}</span></span></li>`).join('')}</ol>`;
    }
    leaf.className = 'ag-leaf t-' + PE.TINCT[ag];
    leaf.innerHTML = `<div class="band b-${ag}"></div>` + h;
    leaf.scrollTop = 0;
    leaf._first = o.target || (o.evidence && o.evidence[0] && o.evidence[0].ref) || (o.sources && (o.sources.find((x) => x.ref) || {}).ref);
    if (PE.state.plate === 'agent-memory') { const want = `#agent-memory/${ag}/${o.id}`; if (location.hash !== want) history.replaceState(null, '', want); }
  }

  PE.plates['agent-memory'] = {
    mount(el) { build(el); },
    enter(args) {
      let ag = (args && PE.AGENTS.includes(args[0])) ? args[0] : (args && args[0] && PE.agentOf(args[0])) || 'claude';
      let id = args && (args[1] || (PE.agentOf(args[0] || '') ? args[0] : null));
      if (!id && !(args && args[0])) id = 'cl-h-03';
      const W = wheels[ag];
      if (id) { const s = W.slots.find((x) => x.o.id === id); if (s) { S.at[ag] = s.i; W.rotor.jump(s.i); } }
      else { const s = W.slots.find((x) => x.kind === 'hypothesis'); if (s && S.at[ag] === 0) { S.at[ag] = s.i; W.rotor.jump(s.i); } }
      setAgent(ag);
      PE.legend.local('<b>↑ ↓</b> turn the wheel one place · <b>1 2 3</b> or <b>Tab</b> change intelligence · <b>U I H R</b> leap to a sector · <b>↵</b> open what it rests on');
    },
    key(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key, W = wheels[S.agent];
      if (k === 'ArrowDown' || k === 'ArrowRight') { W.rotor.step(1); return true; }
      if (k === 'ArrowUp' || k === 'ArrowLeft') { W.rotor.step(-1); return true; }
      if (k === '1' || k === '2' || k === '3') { setAgent(PE.AGENTS[+k - 1]); return true; }
      if (k === 'Tab') { setAgent(PE.AGENTS[(PE.AGENTS.indexOf(S.agent) + (e.shiftKey ? 2 : 1)) % 3]); return true; }
      if (!e.shiftKey && 'uihr'.includes(k) && k.length === 1) { const s = W.sect['uihr'.indexOf(k)]; W.rotor.to(s.first); return true; }
      if (k === 'Enter' && leaf._first) { PE.open(leaf._first); return true; }
    },
    leave() { PE.AGENTS.forEach((k) => { wheels[k].em.active = false; }); },
    resize() {},
  };
})();

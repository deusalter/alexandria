/* Mordant — discovery.js
   Grafts. A discovery is a join an agent proposes between things that never stood side by side.
   On the bench the stocks stand along the foot, each in its own process (a book in type, her
   chapter and her journal in relief, a letter as counterproof). Their stems rise and are bound;
   above the union the agent's thesis is bitten into its ground. Her verdict is relief.
   new: a closed bud.  kept: it has fruited and been varnished.  contested: thorns, and her contrary
   facing it.  dismissed: pruned, the cuts left showing.
*/
(function () {
  const MX = window.MX, A = MX.A, G = MX.Grow, el = MX.el, esc = MX.esc, $ = MX.$, $$ = MX.$$;
  const D = (MX.Discovery = { id: 'd-01', local: {} });
  const GROUPS = [['new', 'in bud, unopened'], ['kept', 'kept: fruited'], ['contested', 'contested'], ['dismissed', 'pruned']];
  const statusOf = (d) => (D.local[d.id] ? D.local[d.id].stance : d.status);
  const order = () => GROUPS.flatMap(([s]) => A.discoveries.filter((d) => statusOf(d) === s).sort((a, b) => b.date.localeCompare(a.date)));

  function voice(ref) {
    const t = A.typeOf(ref), o = A.get(ref) || {};
    if (t === 'memory') return o.voice === 'correspondent' ? 'counter' : 'relief';
    if (t === 'chapter' || t === 'manuscript' || t === 'character' || t === 'annotation') return 'relief';
    return 'book';
  }
  function render() {
    const d = D.d, st = statusOf(d), loc = D.local[d.id], rs = loc || d.response, b = d.strength < 0.16 ? 3 : d.strength < 0.34 ? 2 : d.strength < 0.5 ? 1 : 0;
    const stocks = d.nodes.map((n, i) => { const v = voice(n.ref); return `<a class="stock ${v}" data-follow="${n.ref}" data-v="${v}"><span class="sk">${esc(A.label(n.ref) || n.ref)} <kbd>${i + 1}</kbd></span><q>${MX.md(n.quote)}</q><span class="sr ag-${d.agent}">${MX.md(n.role)}</span></a>`; }).join('');
    let verdict;
    if (st === 'new') verdict = `<div class="vs">in bud · she has not opened it</div><div class="vact"><button data-act="kept">keep it <kbd>K</kbd></button><button data-act="contested">contest it <kbd>C</kbd></button><button data-act="dismissed">prune it <kbd>X</kbd></button></div>`;
    else verdict = `<div class="vs">${esc(rs.stance)} · ${MX.date(rs.date)}</div>${loc && !loc.done && st !== 'kept' ? `<p class="ed" contenteditable="true" spellcheck="false" data-ph="${st === 'contested' ? 'Her contrary.' : 'One line of reason.'}"></p><div class="vh">↵ to set it down · esc to take it back</div>` : `<p>${MX.md(rs.text || (st === 'kept' ? 'Kept.' : ''))}</p>`}${rs.reason ? `<div class="vr ag-${d.agent}">${MX.md(rs.reason)}</div>` : ''}${loc && (loc.done || st === 'kept') ? `<div class="vh"><a data-act="undo">take it back</a></div>` : ''}`;
    D.main.innerHTML = `
      <div class="scion bitten ag-${d.agent} st-${st}"><div class="gh">${esc(d.title)}</div><p class="th"${b ? ` style="filter:url(#bite${b})"` : ''}>${MX.md(d.thesis)}</p><p class="ex">${MX.md(d.explanation)}</p>
        <div class="sg">${MX.agentName[d.agent]} · a ${esc(d.kind)} graft · ${MX.date(d.date)} · takes at ${d.strength.toFixed(2).replace(/^0/, '')}${(d.motifs || []).length ? ' · threads ' + d.motifs.map((m) => `<a data-graph="${m}">${esc(((A.get(m) || {}).name || m).toLowerCase())}</a>`).join(', ') : ''}</div></div>
      <div class="union"><div class="verdict relief st-${st}">${verdict}</div></div>
      <div class="stocks n${d.nodes.length}">${stocks}</div>`;
    const ord = order();
    D.list.innerHTML = GROUPS.map(([s, lab]) => { const ds = ord.filter((x) => statusOf(x) === s); return ds.length ? `<div class="dg"><h5>${lab} <span>${ds.length}</span></h5>${ds.map((x) => `<a class="di ag-${x.agent} s-${s}${x.id === d.id ? ' on' : ''}" data-d="${x.id}"><i></i><span>${esc(x.title)}</span></a>`).join('')}</div>` : ''; }).join('');
  }

  function layout(o) {
    o = o || {};
    const W = D.el.clientWidth, VH = D.el.clientHeight, sr = D.sheet.getBoundingClientRect(), rel = (r) => ({ x0: r.left - sr.left, y0: r.top - sr.top, x1: r.right - sr.left, y1: r.bottom - sr.top });
    const d = D.d, st = statusOf(d), ag = d.agent, rnd = G.rng(d.id), blobs = [], strokes = [], grow = [];
    const sc = rel($('.scion', D.main).getBoundingClientRect()), un = rel($('.union', D.main).getBoundingClientRect()), stocks = $$('.stock', D.main);
    const ux = (sc.x0 + sc.x1) / 2 - 40, uy = un.y0 + (un.y1 - un.y0) * 0.3, dead = st === 'dismissed';
    // the scion: the agent's thesis in its ground
    blobs.push([(sc.x0 + sc.x1) / 2, (sc.y0 + sc.y1) / 2, (sc.x1 - sc.x0) / 2 + 6, (sc.y1 - sc.y0) / 2 + 5, 14, 0, 1, ag + (dead ? '~' : '#')]);
    if (dead) for (let k = 0; k < 7; k++) { const x = sc.x0 + 30 + k * ((sc.x1 - sc.x0 - 120) / 6) + rnd() * 20; strokes.push(G.line(x, sc.y1 - 8 - rnd() * 10, x + 70 + rnd() * 30, sc.y0 + 10 + rnd() * 12, 1.2, 0.3, ag, { a: 0.4 })); }
    D.ruled = ag === 'codex' && !dead ? [[sc.x0 - 8, sc.y0 - 6, sc.x1 - sc.x0 + 16, sc.y1 - sc.y0 + 12]] : [];
    // stocks and stems, each in the ink of what it is
    stocks.forEach((s, i) => {
      const r = rel(s.getBoundingClientRect()), v = s.dataset.v, ink = v === 'book' ? 'type' : v === 'counter' ? 'slate' : 'earth';
      const sx = r.x0 + 16 + rnd() * 10, sy = r.y0 - 9, off = (i - (stocks.length - 1) / 2) * 5.5;
      const stem = G.bez(sx, sy, sx + (rnd() - 0.5) * 14, sy - 86 - rnd() * 26, ux + off + (sx - ux) * 0.42, uy + 54 + Math.abs(sx - ux) * 0.05, ux + off, uy + 16, v === 'book' ? 2.6 : 3.6, v === 'book' ? 2.1 : 2.3, ink, v === 'book' ? undefined : { belly: 0.5 });
      if (dead) {
        // pruned: the stem stops short and the cut shows
        const n = Math.floor((stem.p.length / 3) * (0.42 + rnd() * 0.14)); stem.p = stem.p.slice(0, n * 3); const e = G.at(stem, 1);
        grow.push(stem); strokes.push(G.line(e.x - 7, e.y - 1, e.x + 7, e.y - 5, 1.6, 1.6, ink));
      } else grow.push(stem);
      // root: every stock stands in its own ground
      strokes.push(G.line(r.x0 - 2, r.y0 - 9, Math.min(r.x1, r.x0 + 150), r.y0 - 9 + (rnd() - 0.5) * 2, 1.6, 0.4, ink));
      if (v === 'relief' && !dead) for (const t of [0.3 + rnd() * 0.1, 0.56 + rnd() * 0.1]) { const p = G.at(stem, t), lf = G.leaf(rnd, p.x, p.y, p.ang + (rnd() < 0.5 ? -1 : 1) * (0.8 + rnd() * 0.4), 15 + rnd() * 8, { pig: 'abcd'[i % 4], w: 1.15 }); strokes.push(...lf.strokes); blobs.push(...lf.blobs); }
      if (v === 'book' && !dead) { const p = G.at(stem, 0.4 + rnd() * 0.2); strokes.push(G.line(p.x, p.y, p.x + Math.cos(p.ang - 1.2) * 12, p.y + Math.sin(p.ang - 1.2) * 12, 1.4, 0.3, 'type')); }
      if (v === 'counter') blobs.push([sx, sy - 30, 2, 10, 9, 0, 0.7, 'slate-']);
    });
    if (!dead) {
      // the union: bound by the agent, in its own bitten line
      // a callus where the stocks fuse, then the agent's binding wound tight round it in bitten line
      blobs.push([ux, uy + 2, 9, 20, 12, 0, 1, ag + '#']);
      for (let k = 0; k < 9; k++) { const y = uy + 24 - k * 6, sw = 19 - Math.abs(k - 4) * 1.3; strokes.push(G.bez(ux - sw, y + 4, ux - sw * 0.35, y + 6.5, ux + sw * 0.4, y - 1, ux + sw, y - 4, 2.4, 2.4, ag, { dot: true, gap: 3.6 })); }
      strokes.push(G.bez(ux - 19, uy + 30, ux - 24, uy + 38, ux - 30, uy + 36, ux - 36, uy + 44, 1.6, 0.5, ag, { dot: true, gap: 3.4 }));   // the loose end of the tie
      grow.push(G.bez(ux, uy - 18, ux - 6, uy - 44, ux + 8, sc.y1 + 30, ux + 2, sc.y1 + 2, 4.2, 3.4, ag, { dot: true, gap: 5 }));
    } else {
      strokes.push(G.bez(ux, sc.y1 + 60, ux - 4, sc.y1 + 40, ux + 5, sc.y1 + 22, ux + 2, sc.y1 + 2, 3.4, 3, ag, { dot: true, gap: 5 }), G.line(ux - 9, sc.y1 + 63, ux + 9, sc.y1 + 58, 1.6, 1.6, ag));
    }
    // what became of it
    if (st === 'kept') {
      for (const [dx, dy, pig, r0] of [[-86, -22, 'a+', 23], [-140, 14, 'b+', 17], [-50, 28, 'e+', 14], [-112, -52, 'a', 11]]) { const td = G.bez(ux - 4, uy - 12, ux - 24, uy - 40, ux + dx * 0.8, uy + dy - 44, ux + dx, uy + dy - r0 * 0.7, 2, 0.8, 'earth'); strokes.push(td, G.ring(ux + dx, uy + dy, r0 * 0.66, 1.3, 'earth'), G.line(ux + dx, uy + dy + r0 * 0.66, ux + dx + 1, uy + dy + r0 * 0.66 + 4, 1.2, 0.4, 'earth')); blobs.push([ux + dx + 2, uy + dy + 1.5, 1, 1, r0, 0, 1, pig]); }
      blobs.push([ux - 86, uy + 2, 2, 2, 46, 0, 0.75, 'varnish=']);
    } else if (st === 'new') {
      const bd = G.bud(rnd, ux - 4, uy - 14, -Math.PI / 2 - 0.7, 38, { ink: ag, pig: ag, dot: true }); strokes.push(...bd.strokes); blobs.push([ux - 20, uy - 22, 2, 2, 11, 0, 0.9, ag + '-']);
    } else if (st === 'contested') {
      strokes.push(G.bez(ux, uy - 20, ux - 3, uy - 40, ux + 4, uy - 56, ux - 1, uy - 74, 3, 1.2, 'earth'));
      for (let k = 0; k < 7; k++) { const y = uy - 26 - k * 8, s = k % 2 ? 1 : -1; strokes.push(G.line(ux + 1, y, ux + s * (17 - k), y - 10, 2.6, 0.2, 'earth')); }
    }
    const H = Math.max(VH, rel(D.main.getBoundingClientRect()).y1 + 60); D.sheet.style.height = H + 'px';
    if (!o.grow) strokes.push(...grow);
    D.model = { width: W, height: H, seed: 31, plates: [], calm: [], blobs, strokes, under: ruled };
    D.paper.set(D.model);
    if (o.grow) MX.anim(760, (t) => D.paper.ink(grow, MX.ease(t))).then(() => { if (D.model.strokes === strokes) { strokes.push(...grow); G.bounds(strokes); } });
  }
  function ruled(ctx, t) {
    if (!D.ruled || !D.ruled.length) return; ctx.save(); ctx.translate(0, -t.y); ctx.strokeStyle = MX.night ? 'rgba(20,14,10,.2)' : 'rgba(240,236,220,.13)'; ctx.lineWidth = 1;
    for (const [x, y, w, h] of D.ruled) { ctx.beginPath(); for (let yy = y + 4.5; yy < y + h - 2; yy += 3) { ctx.moveTo(x + 5, yy); ctx.lineTo(x + w - 5, yy); } ctx.stroke(); }
    ctx.restore();
  }

  function open(id, o) {
    const d = A.get(id); if (!d || A.typeOf(id) !== 'discovery') return;
    const same = D.d === d; D.id = id; D.d = d; render(); layout({ grow: !same && !(o && o.still) });
    if (!same) D.scroller.scrollTop = 0;
    const on = $('.di.on', D.list); if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest' });
    if (MX.cur === 'discovery' && location.hash !== '#discovery/' + id) history.replaceState(null, '', '#discovery/' + id);
  }
  D.open = open;
  function act(a) {
    const d = D.d; if (!d) return false;
    if (a === 'undo') delete D.local[d.id];
    else if (statusOf(d) !== 'new') return false;
    else D.local[d.id] = { stance: a, date: A.meta.today, text: '', done: a === 'kept' };
    D.d = null; open(d.id, { still: true });
    const e = $('.verdict .ed', D.main); if (e) e.focus();
    return true;
  }

  D.init = function (root) {
    D.el = root;
    root.innerHTML = `<div class="d-scroller" tabindex="-1"><div class="d-sheet">
      <header class="d-head"><h1>Grafts</h1><p>Thirty joins the agents have proposed between things that never stood side by side. Nothing announces one: a bud appears on the page it touches. A graft takes or it does not, and she says which.</p></header>
      <main class="d-main"></main><nav class="d-list"></nav></div></div>`;
    D.scroller = $('.d-scroller', root); D.sheet = $('.d-sheet', root); D.main = $('.d-main', root); D.list = $('.d-list', root);
    D.paper = new MX.Paper(D.sheet, { root: D.scroller, tile: 1100 });
    root.addEventListener('click', (e) => {
      const a = e.target.closest('[data-act]'); if (a) return act(a.dataset.act);
      const g = e.target.closest('[data-graph]'); if (g) return MX.go('graph', g.dataset.graph);
      const f = e.target.closest('[data-follow]'); if (f) return MX.follow(f.dataset.follow, { from: D.id });
      const i = e.target.closest('[data-d]'); if (i) return open(i.dataset.d);
    });
    root.addEventListener('keydown', (e) => {
      const ed = e.target.closest && e.target.closest('.verdict .ed'); if (!ed) return; const L = D.local[D.id];
      if (e.key === 'Enter') { e.preventDefault(); if (L) { L.text = ed.textContent.trim() || (L.stance === 'dismissed' ? 'No.' : 'Not convinced.'); L.done = true; } const d = D.d; D.d = null; open(d.id, { still: true }); }
      if (e.key === 'Escape') { act('undo'); }
    });
  };
  D.enter = function (param, ctx) {
    const id = param && A.typeOf(param) === 'discovery' ? param : D.id;
    if (!D.model || !D.d || D.d.id !== id) { D.d = null; open(id, { still: ctx && ctx.first }); }
    setTimeout(() => D.scroller.focus({ preventScroll: true }), 50);
  };
  D.retheme = function () { if (D.model) D.paper.repaint(); };
  D.resize = function () { if (D.model) layout(); };
  D.key = function (e, typing) {
    if (typing || e.altKey || e.ctrlKey || e.metaKey) return false;
    const ord = order(), i = ord.indexOf(D.d);
    if (e.key === 'ArrowDown') { e.preventDefault(); open(ord[MX.clamp(i + 1, 0, ord.length - 1)].id); return true; }
    if (e.key === 'ArrowUp') { e.preventDefault(); open(ord[MX.clamp(i - 1, 0, ord.length - 1)].id); return true; }
    if (/^[kcx]$/i.test(e.key)) { const r = act({ k: 'kept', c: 'contested', x: 'dismissed' }[e.key.toLowerCase()]); if (r) e.preventDefault(); return r; }
    if (e.key === 'g' || e.key === 'G') { e.preventDefault(); MX.go('graph', D.id); return true; }   // the graft, seen in the plant
    if (/^[1-6]$/.test(e.key)) { const n = D.d.nodes[+e.key - 1]; if (n) { MX.follow(n.ref, { from: D.id }); return true; } }
    return false;
  };
  MX.register('discovery', D);
})();

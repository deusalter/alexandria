/* Mordant — memory.js
   The roots. Her own memory, 2011–2026: a rhizome under the ground line, one dated node for every
   entry, in order of time and no other. A node's rootlets are as long as the entry and as forked as
   the number of things that lead back to it. One entry is open as a small plate in relief, under
   stop-out: nothing here can be bitten. What agents have made of the page is kept in their own
   baths; the left margin only says where.
*/
(function () {
  const MX = window.MX, A = MX.A, G = MX.Grow, el = MX.el, esc = MX.esc, $ = MX.$, $$ = MX.$$;
  const M = (MX.Memory = { id: 'h-2019-03-17' });
  const KIND = { journal: 'journal', 'reading-log': 'reading log', 'letter-received': 'letter received', list: 'list', letter: 'letter sent', photo: 'photograph', email: 'email sent', fragment: 'fragment', 'voice-note': 'voice note', 'email-received': 'email received', dream: 'dream', postcard: 'postcard sent', messages: 'messages', conversation: 'conversation, preserved' };
  const WHO = { ines: 'Ines', claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };
  for (const c of A.meta.correspondents || []) WHO[c.id] = c.name;
  const REL = { evidence: 'taken as evidence', node: 'a stock in a graft', reads: 'read', source: 'a source', link: 'cited' };
  const ents = A.memories.slice().sort((a, b) => a.date.localeCompare(b.date));
  const AG = ['claude', 'codex', 'antigravity'];

  function render() {
    const e = M.e, corr = e.voice === 'correspondent';
    let body = '';
    if (e.turns && e.turns.length) {
      body = e.turns.map((t) => {
        const ag = AG.includes(t.who), me = t.who === 'ines';
        return `<div class="turn ${ag ? 'bitten ag-' + t.who : me ? 't-ines' : 't-other'}"${ag ? ` data-ag="${t.who}"` : ''}><div class="tw">${esc(WHO[t.who] || t.who)}${t.at ? ' · ' + t.at.slice(11) : ''}</div><p>${MX.md(t.text)}</p></div>`;
      }).join('');
    } else body = e.text.map((p) => `<p>${MX.md(p).replace(/\n/g, '<br>')}</p>`).join('');
    const i = ents.indexOf(e), pv = ents[i - 1], nx = ents[i + 1];
    const threads = (e.motifs || []).map((m) => `<a data-graph="${m}">${esc((A.get(m) || {}).name || A.label(m))}</a>`).join('');
    M.plate.innerHTML = `
      <div class="m-date">${MX.date(e.date)} · ${KIND[e.kind] || e.kind}${e.place ? ' · ' + esc(e.place) : ''}<span class="so">stopped out</span></div>
      <h1>${esc(e.title)}</h1>
      <div class="m-src">${esc(e.source || '')}${e.with && WHO[e.with] ? ' · with ' + esc(WHO[e.with]) : ''}</div>
      <div class="m-body ${corr ? 'counter' : 'relief'} k-${e.kind}">${body}</div>
      <footer class="m-foot">${threads ? `<div class="th"><span>threads</span>${threads}</div>` : ''}
        <nav>${pv ? `<a data-m="${pv.id}"><kbd>←</kbd> ${MX.date(pv.date)} · <i>${esc(pv.title)}</i></a>` : '<span></span>'}${nx ? `<a data-m="${nx.id}"><i>${esc(nx.title)}</i> · ${MX.date(nx.date)} <kbd>→</kbd></a>` : '<span class="today">today</span>'}</nav></footer>`;
    // right: her roots out and in.  left: where agents have used the page.
    const item = (id, dirn) => {
      const t = A.typeOf(id), o = A.get(id) || {}, lab = A.label(id) || id, cut = lab.indexOf(' — ');
      let k = '', title = lab, cls = 'relief';
      if (['block', 'footnote', 'text', 'work', 'passage'].includes(t)) { cls = 'book'; k = t === 'work' ? 'a book on the bed' : 'a book'; }
      else if (t === 'chapter' || t === 'manuscript') k = 'her manuscript';
      else if (t === 'character') k = 'her character';
      else if (o.agent) { k = MX.agentName[o.agent] + ' · ' + (t === 'interpretation' ? 'a reading' : t === 'discovery' ? 'a graft' : t); title = o.title || o.claim || o.question || lab; cls = 'agl ag-' + o.agent; }
      else if (cut > 0) { k = lab.slice(0, cut); title = lab.slice(cut + 3); if (o.voice === 'correspondent') cls = 'counter'; }
      return `<a class="rt ${cls} ${dirn}" data-follow="${id}"><span class="rk">${esc(k)}</span>${esc(title)}</a>`;
    };
    const back = A.backlinks(e.id).map((b) => ({ b, o: A.get(b.from), t: A.typeOf(b.from) })).filter((x) => x.o);
    const hers = back.filter((x) => !x.o.agent && x.t !== 'summons'), theirs = back.filter((x) => x.o.agent);
    M.right.innerHTML = ((e.links || []).length ? `<div class="rh">leads to</div>` + e.links.map((l) => item(l, 'out')).join('') : '') + (hers.length ? `<div class="rh">led here from</div>` + hers.map((x) => item(x.b.from, 'in')).join('') : '');
    M.left.innerHTML = theirs.length ? theirs.map((x) => {
      const o = x.o, t = x.t; let head = '', txt = '', q = '';
      if (t === 'discovery') { head = 'graft · ' + o.status; txt = o.title; q = (o.nodes.find((n) => n.ref === e.id) || {}).quote || ''; }
      else if (t === 'hypothesis') { head = 'hypothesis · ' + o.confidence.toFixed(2) + ' · ' + o.status.replace(/-/g, ' '); txt = o.claim; }
      else if (t === 'interpretation') { head = 'reading · ' + o.confidence.toFixed(2); txt = o.title; }
      else if (t === 'research') { head = 'research'; txt = o.question; }
      else { head = t; txt = o.title || A.label(x.b.from); }
      return `<a class="cite bitten ag-${o.agent}" data-follow="${x.b.from}" data-ag="${o.agent}" data-q="${esc(q).replace(/"/g, '&quot;')}"><span class="ch">${esc(head)}</span>${esc(txt.length > 150 ? txt.slice(0, 146) + '…' : txt)}<span class="cs">${MX.agentName[o.agent]} · ${REL[x.b.rel] || x.b.rel}</span></a>`;
    }).join('') : `<div class="none">No agent has made anything of this page.</div>`;
  }

  function nodeXs(X0, X1) {
    const t0 = Date.parse('2011-01-01'), t1 = Date.parse('2027-01-01'), n = ents.length;
    const f = (date, i) => X0 + (0.5 * (Date.parse(date) - t0) / (t1 - t0) + 0.5 * i / (n - 1)) * (X1 - X0);
    const xs = ents.map((e, i) => f(e.date, i));
    for (let i = 1; i < n; i++) if (xs[i] - xs[i - 1] < 9.5) xs[i] = xs[i - 1] + 9.5;
    const over = xs[n - 1] - X1; if (over > 0) for (let i = 0; i < n; i++) xs[i] = X0 + (xs[i] - X0) * (X1 - X0) / (xs[n - 1] - X0);
    const years = []; for (let y = 2011; y <= 2026; y++) { const i = ents.findIndex((e) => +e.date.slice(0, 4) >= y); years.push([y, i <= 0 ? X0 - 8 : (xs[i] + xs[i - 1]) / 2]); }
    return { xs, years };
  }

  function layout(o) {
    o = o || {};
    const W = M.el.clientWidth, VH = M.el.clientHeight, sr = M.sheet.getBoundingClientRect(), rel = (r) => ({ x0: r.left - sr.left, y0: r.top - sr.top, x1: r.right - sr.left, y1: r.bottom - sr.top });
    const col = rel(M.plate.getBoundingClientRect()); col.y1 = rel($('.m-foot', M.plate).getBoundingClientRect()).y1; col.y0 = rel($('.m-date', M.plate).getBoundingClientRect()).y0; const bodyR = rel($('.m-body', M.plate).getBoundingClientRect());
    const blobs = [], strokes = [], grow = [], rnd = G.rng('roots'), GY = 146, X0 = 150, X1 = W - 96;
    const ry = (x) => GY + 44 + 9 * Math.sin(x / 83) + 6 * Math.sin(x / 31 + 1.3) + (G.n1(x * 0.02, 4) - 0.5) * 8;
    // the ground, and the years above it
    const gp = []; for (let x = 36; x < W - 24; x += 7) gp.push(x, GY + Math.sin(x / 61) * 1.4 + G.n1(x * 0.05, 3) * 1.8, 1.3 + G.n1(x * 0.03, 9) * 1.7);
    strokes.push(G.S(new Float32Array(gp), 'earth'));
    const { xs, years } = nodeXs(X0, X1); M.xs = xs;
    M.yearsEl.innerHTML = '';
    for (const [y, x] of years) { strokes.push(G.line(x, GY - 3, x, GY - 30, 1.3, 0.4, 'earth')); const d = el('button', 'yr', String(y)); d.style.left = x + 5 + 'px'; d.style.top = GY - 43 + 'px'; d.dataset.year = y; M.yearsEl.append(d); }
    // the rhizome
    const rp = []; for (let x = X0 - 46; x <= X1 + 40; x += 5) { const t = (x - X0) / (X1 - X0); rp.push(x, ry(x), (3.4 + 2.4 * G.n1(x * 0.021, 2)) * (0.55 + 0.45 * Math.min(1, Math.max(0.1, t * 6 + 0.4))) * (x > X1 ? 0.5 : 1)); }
    strokes.push(G.S(new Float32Array(rp), 'earth'));
    $$('.nd', M.nodesEl).forEach((n) => n.remove());
    ents.forEach((e, i) => {
      const x = xs[i], y = ry(x), back = A.backlinks(e.id).length, open = e.id === M.id, corr = e.voice === 'correspondent', r2 = G.rng(e.id);
      const len = 12 + e.words * 0.25 + back * 2.2;
      if (corr) { strokes.push(G.ring(x, y - 8, 4.2, 1.5, 'slate'), G.line(x, y - 3.5, x, y, 1.3, 1.3, 'slate')); blobs.push([x, y - 8, 1, 1, 6, 0, 0.8, 'slate-']); }
      else {
        if (!open) G.root(r2, x, y + 1, Math.PI / 2 + (r2() - 0.5) * 0.7, len, 1.15 + Math.min(1.7, back * 0.2), back > 4 ? 2 : back > 0 ? 1 : 0, 'earth', strokes);
        strokes.push(G.ring(x, y, 2.2 + Math.min(2.2, e.words / 90), 2.6, 'earth'));
        if (e.kind === 'reading-log') { const lf = G.leaf(r2, x, GY - 2, -Math.PI / 2 + (r2() - 0.5) * 0.8, 13 + r2() * 5, { pig: 'abcd'[i % 4], w: 0.9 }); strokes.push(G.line(x, y - 3, x, GY - 2, 1.1, 0.8, 'earth'), ...lf.strokes); blobs.push(...lf.blobs); }
        else if (e.kind === 'letter' || e.kind === 'email' || e.kind === 'postcard') strokes.push(G.tendril(r2, x, y - 2, -0.5 - r2() * 0.4, 18 + r2() * 8, { w0: 1.3, w1: 0.4, curl: 0.34, curlAt: 0.3, dir: 1 }).stroke);
        else if (e.kind === 'list') for (let q = -1; q <= 1; q++) strokes.push(G.line(x + q * 3.2, y + 3, x + q * 4.6, y + 13 + Math.abs(q) * -2, 1, 0.4, 'earth'));
        else if (e.kind === 'dream') strokes.push(G.ring(x, y - 11, 4.5, 1.2, 'earth', { dot: true, gap: 2.6 }));
        else if (e.kind === 'photo') strokes.push(G.line(x - 4, y - 14, x + 4, y - 14, 1.1, 1.1, 'earth'), G.line(x + 4, y - 14, x + 4, y - 7, 1.1, 1.1, 'earth'), G.line(x + 4, y - 7, x - 4, y - 7, 1.1, 1.1, 'earth'), G.line(x - 4, y - 7, x - 4, y - 14, 1.1, 1.1, 'earth'));
        else if (e.kind === 'fragment') strokes.push(G.line(x, y - 2, x + 3, y - 13, 2, 1.6, 'earth'), G.line(x - 2, y - 14, x + 8, y - 11, 1.1, 1.1, 'earth'));
        else if (e.kind === 'voice-note') strokes.push(G.spiral(r2, x, y - 3, -Math.PI / 2, 5, { turns: 1.2, w0: 1.2, w1: 0.4 }).stroke);
        if (e.turns && AG.includes(e.with)) blobs.push([x, y - 9, 1.5, 1.5, 6.5, 0, 1, e.with + '#']);
      }
      const b = el('button', 'nd' + (open ? ' on' : '')); b.style.left = x - 5 + 'px'; b.style.top = y - 18 + 'px'; b.dataset.m = e.id; b.setAttribute('aria-label', MX.date(e.date) + ', ' + e.title); M.nodesEl.append(b);
      if (open) M.nodeAt = { x, y };
    });
    // the open entry: a pool at its node, a taproot down to the plate, a trunk down her margin
    const n0 = M.nodeAt, tx = col.x1 + 58, ty = col.y0 + 6;
    blobs.push([n0.x, n0.y, 2, 2, 17, 0, 1, 'a+'], [n0.x + 3, n0.y + 16, 2, 8, 12, 0, 0.8, 'a']);
    const sg = n0.x < tx ? 1 : -1, tap = G.bez(n0.x, n0.y + 2, n0.x - sg * 10, n0.y + 96, tx - sg * 120, ty - 86, tx, ty, 4.6, 3.2, 'earth', { belly: 0.6 });
    grow.push(tap);
    const items = $$('.rt', M.right), heads = $$('.rh', M.right);
    let yb = ty;
    if (items.length) {
      const last = rel(items[items.length - 1].getBoundingClientRect()); yb = last.y0 + 14;
      const tp = []; for (let y = ty; y <= yb; y += 5) { const t = (y - ty) / Math.max(1, yb - ty); tp.push(tx + 7 * Math.sin(y / 47) + 3 * Math.sin(y / 17), y, 3.2 * (1 - 0.6 * t) * (0.85 + 0.3 * G.n1(y * 0.06, 5))); }
      if (tp.length >= 6) grow.push(G.S(new Float32Array(tp), 'earth'));
      for (const it of items) {
        const r = rel(it.getBoundingClientRect()), y = r.y0 + 13, x0 = tx + 7 * Math.sin((y - 16) / 47) + 3 * Math.sin((y - 16) / 17), inn = it.classList.contains('in');
        grow.push(G.bez(x0, y - 16, x0 + 4, y - 4, r.x0 - 22, y + 3, r.x0 - 7, y, inn ? 1.5 : 2.3, inn ? 0.9 : 0.7, it.classList.contains('counter') ? 'slate' : 'earth', inn ? { dot: false } : undefined));
        if (inn) grow.push(G.ring(r.x0 - 7, y, 2.2, 1.2, 'earth'));
      }
      G.root(rnd, tx + 2, yb, Math.PI / 2 + 0.2, 60 + rnd() * 40, 1.8, 2, 'earth', grow);
    } else G.root(rnd, tx, ty, Math.PI / 2, 70, 2.4, 2, 'earth', grow);
    // stop-out: a stroke of varnish down the left edge of the plate
    blobs.push([col.x0 - 30, (bodyR.y0 + bodyR.y1) / 2, 2, (bodyR.y1 - bodyR.y0) / 2 + 4, 4.5, 0, 0.8, 'varnish=']);
    // agent turns inside a preserved conversation still print bitten
    M.ruled = [];
    for (const t of $$('.turn.bitten', M.plate)) { const r = rel(t.getBoundingClientRect()); blobs.push([(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2, (r.x1 - r.x0) / 2 + 4, (r.y1 - r.y0) / 2 + 1, 13, 0, 1, t.dataset.ag + '#']); if (t.dataset.ag === 'codex') M.ruled.push([r.x0 - 8, r.y0 - 6, r.x1 - r.x0 + 16, r.y1 - r.y0 + 12]); }
    // the bitten margin: where agents have used this page
    for (const c of $$('.cite', M.left)) {
      const r = rel(c.getBoundingClientRect()), ag = c.dataset.ag, q = c.dataset.q; let ay = r.y0 + 18;
      if (q) for (const p of $$('.m-body p', M.plate)) { const i = p.textContent.indexOf(q); if (i >= 0) { const pr = rel(p.getBoundingClientRect()); ay = pr.y0 + (pr.y1 - pr.y0) * (i / Math.max(1, p.textContent.length)) + 14; break; } }
      blobs.push([(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2, (r.x1 - r.x0) / 2 + 8, (r.y1 - r.y0) / 2 + 6, 13, 0, 1, ag + '#']);
      if (ag === 'codex') M.ruled.push([r.x0 - 10, r.y0 - 8, r.x1 - r.x0 + 20, r.y1 - r.y0 + 16]);
      const my = (r.y0 + r.y1) / 2; if (q) strokes.push(G.bez(r.x1 + 13, my, r.x1 + 40, my, col.x0 - 74, ay, col.x0 - 42, ay, 2.6, 2, ag, { dot: true, gap: 6.5 })); else strokes.push(G.line(r.x1 + 13, my, r.x1 + 44, my, 2.6, 1.6, ag, { dot: true, gap: 6.5 }));
    }
    const H = Math.max(VH, col.y1 + 130); M.sheet.style.height = H + 'px';
    if (!o.grow) strokes.push(...grow);
    M.model = { width: W, height: H, seed: 9, plates: [{ x0: col.x0 - 62, y0: col.y0 - 40, x1: col.x1 + 30, y1: col.y1 + 44 }], calm: [{ x0: col.x0 - 12, y0: col.y0 - 14, x1: col.x1 + 8, y1: col.y1 + 16 }], blobs, strokes, under: ruled };
    M.paper.set(M.model);
    if (o.grow) { MX.anim(820, (t) => M.paper.ink(grow, MX.ease(t))).then(() => { M.model.strokes.push(...grow); G.bounds(M.model.strokes); }); }
  }
  function ruled(ctx, t) {
    if (!M.ruled || !M.ruled.length) return; ctx.save(); ctx.translate(0, -t.y); ctx.strokeStyle = MX.night ? 'rgba(20,14,10,.2)' : 'rgba(240,236,220,.13)'; ctx.lineWidth = 1;
    for (const [x, y, w, h] of M.ruled) { ctx.beginPath(); for (let yy = y + 4.5; yy < y + h - 2; yy += 3) { ctx.moveTo(x + 5, yy); ctx.lineTo(x + w - 5, yy); } ctx.stroke(); }
    ctx.restore();
  }

  function open(id, o) {
    const e = A.get(id); if (!e || A.typeOf(id) !== 'memory') return;
    const same = M.e === e; M.id = id; M.e = e; render(); M.scroller.scrollTop = 0; layout({ grow: !same && !(o && o.still) });
    if (MX.cur === 'memory' && location.hash !== '#human-memory/' + id) history.replaceState(null, '', '#human-memory/' + id);
  }
  M.open = open;
  function tag(b) {
    const t = M.tag; if (!b) { t.classList.remove('show'); return; }
    const e = A.get(b.dataset.m), i = ents.indexOf(e), x = M.xs[i];
    t.innerHTML = `<b>${MX.date(e.date)}</b> ${esc(e.title)}<span>${KIND[e.kind] || e.kind}${e.voice === 'correspondent' && WHO[e.with] ? ' from ' + esc(WHO[e.with].split(' ')[0]) : ''}</span>`;
    t.classList.add('show'); const w = t.offsetWidth; t.style.left = MX.clamp(x - w / 2, 20, M.el.clientWidth - w - 20) + 'px';
  }

  M.init = function (root) {
    M.el = root;
    root.innerHTML = `<div class="m-scroller" tabindex="-1"><div class="m-sheet">
        <header class="m-head"><h1>The roots</h1><p>Ninety-three pages in her own hand, in the order she wrote them and no other. Agents may read down here. They may not write.</p></header>
        <div class="m-years"></div><div class="m-nodes"></div><div class="m-tag"></div>
        <div class="m-left"></div><article class="m-plate"></article><div class="m-right"></div>
        <div class="m-key"><span><i class="k1"></i>an entry; its roots are its length and what leads back to it</span><span><i class="k2"></i>received from someone else</span><span><i class="k3"></i>stopped out: hers alone</span></div>
      </div></div>`;
    M.scroller = $('.m-scroller', root); M.sheet = $('.m-sheet', root); M.plate = $('.m-plate', root); M.right = $('.m-right', root); M.left = $('.m-left', root); M.nodesEl = $('.m-nodes', root); M.yearsEl = $('.m-years', root); M.tag = $('.m-tag', root);
    M.paper = new MX.Paper(M.sheet, { root: M.scroller, tile: 900 });
    root.addEventListener('click', (e) => {
      const n = e.target.closest('[data-m]'); if (n) return open(n.dataset.m);
      const f = e.target.closest('[data-follow]'); if (f) return MX.follow(f.dataset.follow, { from: M.id });
      const g = e.target.closest('[data-graph]'); if (g) return MX.go('graph', g.dataset.graph);
      const y = e.target.closest('[data-year]'); if (y) { const t = ents.find((q) => q.date.startsWith(y.dataset.year)); if (t) open(t.id); }
    });
    root.addEventListener('mouseover', (e) => { const n = e.target.closest('.nd'); tag(n); });
  };
  M.enter = function (param, ctx) {
    const id = param && A.typeOf(param) === 'memory' ? param : M.id;
    if (!M.model || id !== M.id || !M.e) { M.e = null; M.id = id; open(id, { still: ctx && ctx.first }); }
    setTimeout(() => M.scroller.focus({ preventScroll: true }), 50);
  };
  M.retheme = function () { if (M.model) M.paper.repaint(); };
  M.resize = function () { if (M.model) layout(); };
  M.key = function (e, typing) {
    if (typing || e.altKey || e.ctrlKey || e.metaKey) return false; const i = ents.indexOf(M.e);
    const stepTo = (j) => { const t = ents[MX.clamp(j, 0, ents.length - 1)]; if (t !== M.e) open(t.id); return true; };
    if (e.key === 'ArrowRight' || e.key === 'j') { e.preventDefault(); return stepTo(i + 1); }
    if (e.key === 'ArrowLeft' || e.key === 'k') { e.preventDefault(); return stepTo(i - 1); }
    if (e.key === ']' || e.key === '[') { const y = +M.e.date.slice(0, 4) + (e.key === ']' ? 1 : -1); const t = ents.find((q) => +q.date.slice(0, 4) >= y) || ents[ents.length - 1]; return stepTo(ents.indexOf(e.key === '[' && y < 2011 ? ents[0] : t)); }
    if (e.key === 'Home') return stepTo(0);
    if (e.key === 'End' || e.key === 't') return stepTo(ents.length - 1);
    return false;
  };
  MX.register('memory', M);
})();

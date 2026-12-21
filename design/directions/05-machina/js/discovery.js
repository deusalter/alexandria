/* discovery.js — Plate F, the Table.
   Her thirty-eight motifs set against themselves, as in Kircher's combinatory tables. Below the diagonal, in black
   tallies, how many books hold both words; above it, in red, how many of her own pages do. A blank cell is a pairing
   nobody has put a question to. A discovery is an agent's claim that a handful of cells belong together: it arrives
   pecked, and only her keeping it inks it in. */
(function () {
  'use strict';
  const PE = window.PE, E = PE.E, A = PE.A, f = E.f;
  const X0 = 196, Y0 = 228, C = 14.1, N = A.motifs.length, M = A.motifs;
  const S = { id: 'd-01', status: {}, reply: {}, cell: null };
  let host, field, svg, gSel, gCur, list, fig, cellOut, tab = { read: [], writ: [] }, order = [];
  const mi = {}; M.forEach((m, i) => { mi[m.id] = i; });
  const statusOf = (d) => S.status[d.id] || d.status;

  function count() {
    for (let i = 0; i < N; i++) { tab.read.push(new Array(N).fill(0)); tab.writ.push(new Array(N).fill(0)); }
    const add = (T, ms) => { const idx = ms.map((m) => mi[m]).filter((x) => x != null); idx.forEach((a) => idx.forEach((b) => { if (a !== b) T[a][b]++; })); };
    A.works.forEach((w) => { add(tab.read, w.motifs); w.passages.forEach((p) => p.motifs && add(tab.read, p.motifs)); });
    A.manuscripts.forEach((ms) => ms.chapters.forEach((c) => c.motifs && add(tab.writ, c.motifs)));
    A.memories.forEach((m) => m.voice !== 'correspondent' && m.motifs && add(tab.writ, m.motifs));
    A.annotations.forEach((a) => a.motifs && add(tab.writ, a.motifs));
  }
  const tally = (x, y, n, max) => {
    if (!n) return '';
    const k = Math.min(n, 7), pad = 2.4, w = C - pad * 2; let d = '';
    for (let q = 0; q < k; q++) { const xx = x + pad + (k === 1 ? w / 2 : w * q / (k - 1)); d += `M${f(xx)} ${f(y + 2.6)}V${f(y + C - 2.6)}`; }
    if (n > 7) d += `M${f(x + 1.6)} ${f(y + C - 3.4)}L${f(x + C - 1.6)} ${f(y + 3.4)}`;
    if (n > 12) d += `M${f(x + 1.6)} ${f(y + 3.4)}L${f(x + C - 1.6)} ${f(y + C - 3.4)}`;
    void max; return d;
  };

  function build(el) {
    host = el; count();
    field = E.h('div', { class: 'field dsc' });
    svg = E.el('svg', { viewBox: '0 0 1600 1000' });
    const T = X0 + N * C, B = Y0 + N * C;
    let grid = '', dr = '', dw = '', dia = '';
    for (let i = 0; i <= N; i++) { grid += `M${f(X0 + i * C)} ${Y0}V${f(B)}M${X0} ${f(Y0 + i * C)}H${f(T)}`; }
    let empty = 0, emptyBoth = 0;
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const x = X0 + c * C, y = Y0 + r * C;
      if (r === c) { dia += `M${f(x + 3)} ${f(y + 3)}L${f(x + C - 3)} ${f(y + C - 3)}`; continue; }
      if (r > c) { dr += tally(x, y, tab.read[r][c]); if (!tab.read[r][c]) empty++; if (!tab.read[r][c] && !tab.writ[r][c]) emptyBoth++; } else dw += tally(x, y, tab.writ[r][c]);
    }
    S.emptyBoth = emptyBoth;
    svg.append(E.el('path', { class: 'grid', d: grid }), E.el('rect', { class: 'ln', x: X0, y: Y0, width: f(N * C), height: f(N * C) }), E.el('rect', { class: 'hair', x: X0 - 3, y: Y0 - 3, width: f(N * C + 6), height: f(N * C + 6) }));
    svg.append(E.el('path', { class: 'tl-r', d: dr }), E.el('path', { class: 'tl-w', d: dw }), E.el('path', { class: 'hair', d: dia }));
    M.forEach((m, i) => {
      const l = E.el('text', { class: 'ml', x: X0 - 9, y: f(Y0 + i * C + C / 2 + 3.2), 'text-anchor': 'end', 'data-m': i }); l.textContent = m.name; svg.append(l);
      const tx = X0 + i * C + C / 2 + 2, ty = Y0 - 8;
      const t = E.el('text', { class: 'ml', x: f(tx), y: ty, transform: `rotate(-56 ${f(tx)} ${ty})`, 'data-m': i }); t.textContent = m.name; svg.append(t);
    });
    /* the two halves named along the outer edges */
    const a1 = E.el('text', { class: 'lt', x: f(T + 14), y: f(Y0 + 4), transform: `rotate(90 ${f(T + 14)} ${f(Y0 + 4)})` }); a1.textContent = 'above the diagonal · in red · her own pages that hold both words'; a1.setAttribute('style', 'fill:var(--gules)'); svg.append(a1);
    const a2 = E.el('text', { class: 'lt', x: X0, y: f(B + 17) }); a2.textContent = 'below the diagonal · in black · books and passages that hold both'; svg.append(a2);
    gSel = E.el('g', { class: 'sel' }); gCur = E.el('g', { class: 'cur' }); svg.append(gSel, gCur);
    const hit = E.el('rect', { class: 'hit', x: X0, y: Y0, width: f(N * C), height: f(N * C) }); svg.append(hit);
    field.append(svg);
    field.append(E.h('header', { class: 'ds-head' }, `<p class="plate-no">Plate F · discoveries</p><h1 class="plate-title">The Table</h1>`));
    field.append(E.h('p', { class: 'ds-note' }, `Thirty-eight of her words, each set against every other. <span class="soft">A tally is a thing that holds both. A blank cell is not missing data: it is a pairing nobody has put a question to. ${emptyBoth} of 703 are blank on both sides.</span>`));
    cellOut = E.h('p', { class: 'ds-cell readout' }); field.append(cellOut);
    list = E.h('div', { class: 'ds-list' }); fig = E.h('article', { class: 'ds-fig' });
    field.append(list, fig);
    host.append(field);

    const cellAt = (e) => { const [x, y] = PE.toField(field, e.clientX, e.clientY); const c = Math.floor((x - X0) / C), r = Math.floor((y - Y0) / C); return (r >= 0 && c >= 0 && r < N && c < N) ? [r, c] : null; };
    hit.addEventListener('pointermove', (e) => { const rc = cellAt(e); if (rc) setCell(rc[0], rc[1]); });
    hit.addEventListener('pointerleave', () => { if (!S.pinCell) setCell(null); });
    hit.addEventListener('click', (e) => { const rc = cellAt(e); if (rc && rc[0] !== rc[1]) PE.go(`library/${M[rc[1]].id}/${M[rc[0]].id}`); });
    list.addEventListener('click', (e) => { const li = e.target.closest('[data-id]'); if (li) select(li.dataset.id); });
    fig.addEventListener('click', (e) => {
      const v = e.target.closest('[data-verb]'); if (v) { verb(v.dataset.verb); return; }
      const o = e.target.closest('[data-open]'); if (o) PE.open(o.dataset.open);
    });
    fig.addEventListener('input', (e) => { if (e.target.classList.contains('reply')) S.reply[S.id] = e.target.textContent; });
  }

  function setCell(r, c, pin) {
    gCur.replaceChildren();
    if (r == null) { S.cell = null; cellOut.innerHTML = ''; return; }
    S.cell = [r, c]; if (pin) S.pinCell = true;
    const x = X0 + c * C, y = Y0 + r * C;
    gCur.append(E.el('path', { class: 'cross', d: `M${X0 - 6} ${f(y + C / 2)}H${f(x)}M${f(x + C / 2)} ${Y0 - 6}V${f(y)}` }), E.el('rect', { class: 'box', x: f(x - 1.5), y: f(y - 1.5), width: f(C + 3), height: f(C + 3) }));
    svg.querySelectorAll('.ml.cur').forEach((n) => n.classList.remove('cur'));
    svg.querySelectorAll(`.ml[data-m="${r}"], .ml[data-m="${c}"]`).forEach((n) => n.classList.add('cur'));
    if (r === c) { cellOut.innerHTML = `<span class="t">${PE.esc(M[r].name)}</span> · ${PE.esc(M[r].gloss)}`; return; }
    const a = Math.max(r, c), b = Math.min(r, c), nr = tab.read[a][b], nw = tab.writ[a][b];
    const rep = A.discoveries.filter((d) => d.motifs.includes(M[r].id) && d.motifs.includes(M[c].id)).length;
    cellOut.innerHTML = `<span class="t">${PE.esc(M[b].name)} × ${PE.esc(M[a].name)}</span> · ${nr ? nr + (nr === 1 ? ' BOOK OR PASSAGE' : ' BOOKS AND PASSAGES') : 'NO BOOK'} · <span class="c-ines">${nw ? nw + ' OF HER PAGES' : 'NOTHING OF HERS'}</span> · ${rep ? rep + (rep === 1 ? ' REPORT' : ' REPORTS') : 'NO REPORT'}${!nr && !nw ? ' · <span class="c-ines"><i class="q">a question nobody has asked</i></span>' : ''} · <span class="soft">CLICK: ALIGN THE THEATRE TO IT</span>`;
  }

  /* her own cross-references among the parties to a discovery: these were there before the agent spoke */
  function herLinks(nodes) {
    const L = [], base = (id) => id;
    const linked = (a, b) => {
      if (A.refsFrom(a).some((r) => r.rel === 'link' && (r.to === b))) return true;
      const an = (A.annotationsOn(a) || []); if (an.some((x) => (x.links || []).includes(b))) return true;
      return false;
    };
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) { const a = base(nodes[i].ref), b = base(nodes[j].ref); let ok = false; try { ok = linked(a, b) || linked(b, a); } catch (e) { ok = false; } if (ok) L.push([i, j]); }
    return L;
  }
  const isHers = (id) => { const t = A.typeOf(id); if (t === 'memory') return A.get(id).voice !== 'correspondent'; return ['chapter', 'manuscript', 'annotation', 'character'].includes(t); };

  function drawList() {
    const G = { new: [], kept: [], contested: [], dismissed: [] };
    A.discoveries.forEach((d) => G[statusOf(d)].push(d));
    Object.values(G).forEach((L) => L.sort((a, b) => b.date.localeCompare(a.date)));
    const H = { new: 'Reported · unread', kept: 'Kept by her', contested: 'Contested', dismissed: 'Errata · struck, and kept' };
    order = [];
    let h = '';
    ['new', 'kept', 'contested', 'dismissed'].forEach((k) => {
      if (!G[k].length) return;
      h += `<p class="gh sc">${H[k]} <span class="mono">${G[k].length}</span></p>`;
      G[k].forEach((d) => { order.push(d.id); h += `<p class="it s-${k} ${d.id === S.id ? 'on' : ''}" data-id="${d.id}"><b class="${k === 'kept' ? 'c-ines' : ''}">${PE.STATUS[k][0]}</b><span class="v-${d.agent} c-${d.agent}">${PE.esc(d.title)}</span></p>`; });
    });
    list.innerHTML = h;
  }

  function drawSel(d) {
    gSel.replaceChildren();
    const st = statusOf(d), idx = d.motifs.map((m) => mi[m]).filter((x) => x != null), col = PE.COLOR[d.agent];
    svg.querySelectorAll('.ml.in').forEach((n) => { n.classList.remove('in'); n.style.fill = ''; });
    idx.forEach((i) => svg.querySelectorAll(`.ml[data-m="${i}"]`).forEach((n) => { n.classList.add('in'); n.style.fill = col; }));
    let d1 = '', guide = '';
    idx.forEach((r) => { guide += `M${X0} ${f(Y0 + r * C + C / 2)}H${f(X0 + N * C)}M${f(X0 + r * C + C / 2)} ${Y0}V${f(Y0 + N * C)}`; idx.forEach((c) => { if (r !== c) d1 += `M${f(X0 + c * C - 1)} ${f(Y0 + r * C - 1)}h${f(C + 2)}v${f(C + 2)}h${f(-C - 2)}z`; }); });
    gSel.append(E.el('path', { class: 'guide', d: guide, style: `stroke:${col}` }));
    gSel.append(E.el('path', { class: 'clq ' + (st === 'kept' ? 'solid' : st === 'dismissed' ? 'gone' : 'pecked'), d: d1, style: `stroke:${col}` }));
  }

  function drawFig(d) {
    const st = statusOf(d), ag = d.agent, col = PE.COLOR[ag], kept = st === 'kept', gone = st === 'dismissed';
    const hers = [], books = [], corr = [];
    const isCorr = (id) => A.typeOf(id) === 'memory' && A.get(id).voice === 'correspondent';
    d.nodes.forEach((n, i) => (isHers(n.ref) ? hers : isCorr(n.ref) ? corr : books).push(Object.assign({ i }, n)));
    corr.forEach((n) => { n.corr = true; }); books.push(...corr);
    const FH = 372, colW = 276, W = 742, cx = W / 2, cy = FH / 2 + 8;
    const place = (L, x) => L.map((n, k) => { const slot = Math.min(118, (FH - 22) / L.length); const y = 22 + (FH - 22 - slot * L.length) / 2 + k * slot; return Object.assign(n, { x, y, h: slot - 10 }); });
    place(hers, 0); place(books, W - colW);
    const all = hers.concat(books), byI = {}; all.forEach((n) => { byI[n.i] = n; });
    const s = E.el('svg', { width: W, height: FH, viewBox: `0 0 ${W} ${FH}`, class: 'joins' });
    all.forEach((n) => {
      const left = n.x === 0, x0 = left ? colW + 6 : W - colW - 6, y0 = n.y + n.h / 2, x1 = cx + (left ? -40 : 40);
      s.append(E.el('path', { class: (kept ? 'ln' : 'pk') + (gone ? ' gone' : ''), style: `stroke:${col}`, d: `M${x0} ${f(y0)}C${f((x0 + x1) / 2)} ${f(y0)} ${f((x0 + x1) / 2)} ${f(cy)} ${f(x1)} ${f(cy)}` }));
    });
    const HL = herLinks(d.nodes);
    HL.forEach(([a, b]) => {
      const p = byI[a], q = byI[b]; if (!p || !q) return;
      const same = p.x === q.x;
      if (same) { const left = p.x === 0, x = left ? colW + 6 : W - colW - 6, bow = left ? 30 : -30; s.append(E.el('path', { class: 'ln g her', d: `M${x} ${f(p.y + p.h / 2 - 9)}C${x + bow} ${f(p.y + p.h / 2)} ${x + bow} ${f(q.y + q.h / 2)} ${x} ${f(q.y + q.h / 2 + 9)}` })); }
      else { const l = p.x === 0 ? p : q, r = p.x === 0 ? q : p; const up = (l.y + r.y) / 2 < cy - 20 ? -1 : 1; s.append(E.el('path', { class: 'ln g her', d: `M${colW + 6} ${f(l.y + l.h / 2 + 9 * up)}C${f(cx - 60)} ${f(l.y + l.h / 2 + 9 * up)} ${f(cx - 70)} ${f(cy + 64 * up)} ${f(cx)} ${f(cy + 64 * up)}S${f(cx + 60)} ${f(r.y + r.h / 2 + 9 * up)} ${W - colW - 6} ${f(r.y + r.h / 2 + 9 * up)}` })); }
    });
    const tablet = (n) => {
      const hersN = n.x === 0, t = A.typeOf(n.ref);
      return `<div class="tb ${hersN ? 'hers' : n.corr ? 'book corr' : 'book'}" data-open="${n.ref}" data-ref="${n.ref}" style="left:${n.x}px;top:${n.y}px;width:${colW}px;height:${n.h}px"><p class="q">${hersN ? '' : '“'}${PE.md(n.quote)}${hersN ? '' : '”'}</p><p class="rf mono">${n.corr ? '<b class="sable">WRITTEN TO HER</b> · ' : ''}${PE.esc(PE.plain(A.label(n.ref)))}${t === 'memory' ? '' : ''}</p><p class="rl v-${ag}">${PE.md(n.role)}</p></div>`;
    };
    const r = S.status[d.id] ? { stance: statusOf(d), date: '2026-12-14', text: S.reply[d.id] || '' } : d.response;
    const stn = PE.STATUS[st];
    fig.className = 'ds-fig t-' + PE.TINCT[ag] + ' st-' + st;
    fig.innerHTML = `<div class="band b-${ag}"></div>
      <p class="over sc"><span class="c-${ag}">${PE.NAME[ag]}</span> reports · <span class="mono">${d.id}</span> · ${PE.esc(d.kind)} · ${PE.date(d.date)} <span class="mono">· STRENGTH ${d.strength.toFixed(2)}</span></p>
      <h2 class="v-${ag} ${gone ? 'struck' : ''}"><span>${PE.esc(d.title)}</span> <b class="stt ${kept ? 'c-ines' : ''}" title="${stn[1]}">${stn[0]}</b></h2>
      <p class="thesis v-${ag}">${PE.md(d.thesis)}</p>
      <div class="figure" style="height:${FH}px"><p class="ch hers sc" style="left:0">Hers${hers.length ? '' : ' · nothing of hers is party to this'}</p><p class="ch sc" style="right:0">The books${books.length - corr.length ? '' : ' · no book is party to this'}</p>
        ${s.outerHTML}<div class="knot" style="left:${cx - 32}px;top:${cy - 32}px"></div>${all.map(tablet).join('')}
        <p class="lg mono" style="left:${cx - 110}px;top:${FH - 24}px;width:220px">${kept ? `<svg width="26" height="6"><path d="M0 3H26" class="ln" style="stroke:${col}"/></svg> INKED IN: SHE KEPT IT` : `<svg width="26" height="6"><path d="M0 3H26" class="pk" style="stroke:${col}"/></svg> ${PE.NAME[ag].toUpperCase()}’S JOIN, INFERRED`}${HL.length ? `<br><svg width="26" height="6"><path d="M0 3H26" class="ln g"/></svg> <span class="c-ines">HER OWN CROSS-REFERENCE</span>` : ''}</p></div>
      <div class="expl v-${ag}"><p>${PE.md(d.explanation)}</p></div>
      <div class="resp">${r ? `<blockquote class="her"><p class="reply" ${S.status[d.id] ? 'contenteditable="true" data-ph="say why, or say nothing"' : ''}>${PE.md(r.text || '')}</p><footer class="sc">Ines · ${PE.esc(r.stance)} · ${PE.date(r.date)}</footer>${r.reason ? `<p class="reason mono">${PE.esc(r.reason)}</p>` : ''}</blockquote>` : `<p class="unread sc">Reported ${PE.date(d.date)}. ${({ kept: 'Probatum: she kept it and wrote nothing beside it.', contested: 'Disputatum: she disputed it and wrote nothing beside it.', dismissed: 'Refutatum: she struck it and wrote nothing beside it.' })[st] || 'She has not answered.'}</p>`}
        <p class="verbs"><button data-verb="kept" class="${kept ? 'on' : ''}"><kbd>K</kbd> keep · ink it in</button><button data-verb="contested" class="${st === 'contested' ? 'on' : ''}"><kbd>÷</kbd> contest</button><button data-verb="dismissed" class="${gone ? 'on' : ''}"><kbd>X</kbd> strike · to the errata</button></p></div>`;
    const em = PE.makeEmblem(ag, 64); em.active = st === 'new'; em.node.style.setProperty('--bg', 'var(--paper)'); fig.querySelector('.knot').append(em.node);
  }

  function select(id, quiet) {
    const d = A.get(id); if (!d || A.typeOf(id) !== 'discovery') return;
    S.id = id; drawList(); drawSel(d); drawFig(d);
    if (!quiet && PE.state.plate === 'discovery') { const want = '#discovery/' + id; if (location.hash !== want) history.replaceState(null, '', want); }
  }
  function verb(v) {
    const d = A.get(S.id); if (statusOf(d) === v && !S.status[d.id]) return;
    S.status[d.id] = v; select(S.id);
    const r = fig.querySelector('.reply[contenteditable]'); if (r && !S.reply[d.id]) r.focus();
  }

  PE.plates.discovery = {
    mount(el) { build(el); },
    async enter(args) {
      let id = 'd-01'; S.pinCell = false; setCell(null);
      if (args && args[0] === 'cell') { const r = mi[args[1]], c = mi[args[2]]; if (r != null && c != null) { setCell(Math.max(r, c), Math.min(r, c), true); const hit = A.discoveries.find((d) => d.motifs.includes(args[1]) && d.motifs.includes(args[2])); if (hit) id = hit.id; else id = S.id; } }
      else if (args && args[0] && A.typeOf(args[0]) === 'discovery') id = args[0];
      select(id, args && args[0] === 'cell');
      PE.legend.local('<b>↑ ↓</b> the next report · <b>K</b> keep (inks the line in) · <b>÷</b> or <b>/</b> contest · <b>X</b> strike to the errata · <b>↵</b> open the first party · <b>Shift+arrows</b> walk the table');
      /* the third transition: a passage carried here from the leaf lands on its own tablet */
      const cq = PE.carryQuote; PE.carryQuote = null;
      if (cq) {
        const tb = fig.querySelector(`.tb[data-ref="${cq.ref}"]`) || fig.querySelector('.tb');
        if (tb) { tb.classList.add('landing'); await PE.fly({ from: cq.from, html: PE.esc(cq.text), cls: 'fly-quote', ms: 820, fade: true, to: () => { const q = tb.querySelector('.q').getBoundingClientRect(); return { left: q.left, top: q.top, width: Math.max(cq.from.width, 200) * 0.82, height: cq.from.height * 0.82 }; } }); tb.classList.remove('landing'); tb.classList.add('landed'); setTimeout(() => tb.classList.remove('landed'), 1400); }
      }
    },
    key(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target && e.target.isContentEditable) { if (e.key === 'Enter') { e.target.blur(); return true; } return; }
      const k = e.key;
      if (e.shiftKey && k.startsWith('Arrow')) {
        let [r, c] = S.cell || [mi[A.get(S.id).motifs[1]] || 1, mi[A.get(S.id).motifs[0]] || 0];
        if (k === 'ArrowUp') r--; if (k === 'ArrowDown') r++; if (k === 'ArrowLeft') c--; if (k === 'ArrowRight') c++;
        r = Math.max(0, Math.min(N - 1, r)); c = Math.max(0, Math.min(N - 1, c)); setCell(r, c, true); return true;
      }
      if (k === 'ArrowDown' || k === 'ArrowRight' || k === 'j') { const i = order.indexOf(S.id); select(order[Math.min(order.length - 1, i + 1)]); return true; }
      if (k === 'ArrowUp' || k === 'ArrowLeft') { const i = order.indexOf(S.id); select(order[Math.max(0, i - 1)]); return true; }
      if (k === 'k' || k === 'K' && !e.shiftKey) { verb('kept'); return true; }
      if (k === '÷' || k === '/') { verb('contested'); return true; }
      if (k === 'x') { verb('dismissed'); return true; }
      if (k === 'Enter') { if (S.pinCell && S.cell && S.cell[0] !== S.cell[1]) { PE.go(`library/${M[S.cell[1]].id}/${M[S.cell[0]].id}`); return true; } const d = A.get(S.id); PE.open(d.nodes[0].ref); return true; }
    },
    leave() {},
    resize() {},
  };
})();

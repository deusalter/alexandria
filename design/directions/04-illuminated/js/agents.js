/* Mordant — agents.js
   The baths. Each agent's memory is a plate lying in its own tray: toned ground, white-line. Nothing
   here is in time order; a thing is placed by how deeply it is bitten, which is how sure the agent
   is. Hypotheses hang off a step-wedge from 1 to 0: a confident claim prints clean, a weak one
   under-bites and breaks up. Her replies are slips of paper laid on the plate, in relief.
*/
(function () {
  const MX = window.MX, A = MX.A, G = MX.Grow, el = MX.el, esc = MX.esc, $ = MX.$, $$ = MX.$$;
  const Ag = (MX.Agents = { agent: 'claude', open: 'cl-h-01', local: {} });
  const ORDER = ['claude', 'codex', 'antigravity'], ROM = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii'];
  const STATUS = { open: 'open', supported: 'supported', weakened: 'weakened', 'confirmed-by-human': 'confirmed by her', 'rejected-by-human': 'rejected by her', abandoned: 'abandoned, by its own hand' };
  const DEF = { claude: 'cl-h-01', codex: 'cx-h-02', antigravity: 'ag-h-04' };
  const c2 = (c) => (c >= 1 ? '1.0' : c.toFixed(2).replace(/^0/, ''));
  const bite = (c) => (c < 0.16 ? 3 : c < 0.34 ? 2 : c < 0.5 ? 1 : 0);
  const fl = (id) => `<a data-follow="${id}">${esc(A.label(id) || id)}</a>`;

  function render() {
    const ag = A.agent(Ag.agent), m = ag.memory, op = Ag.open;
    const hyps = m.hypotheses.slice().sort((a, b) => b.confidence - a.confidence);
    const hy = hyps.map((h) => {
      const loc = Ag.local[h.id], hu = h.human, isOpen = op === h.id, b = bite(h.confidence);
      const dead = h.status === 'rejected-by-human' || h.status === 'abandoned' || (loc && loc.stance === 'burnished');
      let x = '';
      if (isOpen) {
        x = `<div class="hx"><div class="hl">evidence</div><ul class="ev">${h.evidence.map((e) => `<li class="${e.weight > 0 ? 'pos' : 'neg'}"><i>${e.weight > 0 ? '+' : '−'}</i><div>${fl(e.ref)}<span>${MX.md(e.note)}</span></div></li>`).join('')}</ul>
          <div class="hl">states of the plate</div><ol class="hist">${h.history.map((s, i) => `<li><i style="opacity:${0.12 + 0.88 * s.confidence}"></i><b>${ROM[i]} · ${c2(s.confidence)}</b><time>${MX.date(s.date)}</time><span>${MX.md(s.note)}</span></li>`).join('')}</ol>
          ${!hu && !loc ? `<div class="hact"><button data-act="contest">lay a contrary on it <kbd>C</kbd></button><button data-act="burnish">burnish it out <kbd>X</kbd></button></div>` : ''}</div>`;
      }
      const slip = hu ? `<div class="hslip relief ${hu.stance}">${MX.md(hu.text)}<span>${hu.stance} · ${MX.date(hu.date)}</span></div>` : loc && loc.stance === 'contested' ? `<div class="hslip relief contested"><div class="ed" contenteditable="${loc.done ? 'false' : 'true'}" spellcheck="false" data-ph="Her contrary, in her own words.">${esc(loc.text || '')}</div><span>contested · ${MX.date(A.meta.today)}${loc.done ? '' : ' · ↵ to lay it down'}</span></div>` : loc && loc.stance === 'burnished' ? `<div class="hslip relief rejected">Burnished out.<span>${MX.date(A.meta.today)} · <a data-act="undo">undo</a></span></div>` : '';
      return `<div class="hy it${isOpen ? ' open' : ''}${dead ? ' dead' : ''}${h.confidence >= 0.8 || isOpen ? ' wide' : ''} st-${h.status}" data-id="${h.id}" data-c="${h.confidence}" style="--c:${h.confidence}"><div class="hb"><span class="hc" title="bitten to ${c2(h.confidence)}">${c2(h.confidence)}</span><p class="hcl"${b ? ` style="filter:url(#bite${b})"` : ''}>${MX.md(h.claim)}</p><div class="hs">${STATUS[h.status]} · first stated ${MX.date(h.created)} · ${h.evidence.filter((e) => e.weight > 0).length} for, ${h.evidence.filter((e) => e.weight < 0).length} against</div>${x}${slip}</div></div>`;
    }).join('');
    const un = m.understanding.map((u) => {
      const o = op === u.id;
      const first = (u.text.match(/^.*?[.!?](\s|$)/) || [u.text])[0];
      return `<span class="un it${o ? ' open' : ''}" data-id="${u.id}"><b>${esc(u.title)}.</b> ${MX.md(o ? u.text : first)} <i class="us">${ROM[Math.max(0, (u.revisions || []).length - 1)]}, ${MX.date(u.updated)}</i>${o ? ` <span class="rev">${(u.revisions || []).map((s, i) => `<i>${ROM[i]}, ${MX.date(s.date)}:</i> ${MX.md(s.note)}`).join(' ')}</span>` : ''}</span> `;
    }).join('');
    const rd = m.interpretations.slice().sort((a, b) => b.confidence - a.confidence).map((r) => {
      const o = op === r.id, b = bite(r.confidence);
      return `<span class="rd it${o ? ' open' : ''}" data-id="${r.id}" style="--c:${r.confidence}"><b${b ? ` style="filter:url(#bite${b})"` : ''}>${esc(r.title)}</b> <i class="us">${c2(r.confidence)}, on ${fl(r.target)}</i>${o ? ` <span class="rdt">${MX.md(r.text)}</span>` : ''}</span> `;
    }).join('');
    const rs = m.research.map((r) => {
      const o = op === r.id;
      return `<div class="rs it${o ? ' open' : ''}" data-id="${r.id}"><h4>${esc(r.question)}</h4><p>${MX.md(r.summary)}</p>${o ? `<ul class="fd">${r.findings.map((f) => `<li>${MX.md(f)}</li>`).join('')}</ul><div class="src">${r.sources.map((s) => `${s.ref ? `<a data-follow="${s.ref}">` : '<span>'}${esc(s.author || '')}${s.author ? ', ' : ''}<i>${esc(s.title)}</i>${s.year ? ' (' + s.year + ')' : ''}${s.ref ? '</a>' : '</span>'}`).join('')}</div>` : ''}<div class="us">${MX.date(r.date)} · ${r.findings.length} findings · ${r.sources.length} sources</div></div>`;
    }).join('');
    Ag.plate.className = 'ag-plate bitten ag-' + ag.id;
    Ag.plate.innerHTML = `
      <section class="ag-id"><div class="an">${esc(ag.short)}</div><div class="at">${esc(ag.temperament)}</div>
        <p class="aself">${MX.md(ag.self)}</p><ul class="am">${ag.manner.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
        <div class="as">${esc(ag.name)} · ${esc(ag.handle)}<br>in her archive since ${MX.date(ag.since)}<br>${m.understanding.length} understandings · ${m.interpretations.length} readings<br>${m.hypotheses.length} suppositions · ${m.research.length} errands</div><h3>Errands <span>what it went to find out</span></h3>${rs}</section>
      <section class="ag-hy"><h3>What it supposes <span>the surer it is, the deeper it bit; a weak supposition under-bites and breaks up</span></h3><div class="hys">${hy}</div>
        <h3>What it understands of her <span>re-bitten as it learns</span></h3><p class="uns">${un}</p>
        <h3>What it has read <span>and how sure</span></h3><p class="rds">${rd}</p></section>`;
    $$('.ag-tab', Ag.el).forEach((t) => t.classList.toggle('on', t.dataset.agent === ag.id));
  }

  function layout() {
    const W = Ag.el.clientWidth, VH = Ag.el.clientHeight, sr = Ag.sheet.getBoundingClientRect(), rel = (r) => ({ x0: r.left - sr.left, y0: r.top - sr.top, x1: r.right - sr.left, y1: r.bottom - sr.top });
    const p = rel(Ag.plate.getBoundingClientRect()), blobs = [], strokes = [], id = Ag.agent, rnd = G.rng('bath-' + id);
    const H = Math.max(VH, p.y1 + 90); Ag.sheet.style.height = H + 'px';
    // the plate in its tray
    blobs.push([(p.x0 + p.x1) / 2, (p.y0 + p.y1) / 2, (p.x1 - p.x0) / 2 - 8, (p.y1 - p.y0) / 2 - 8, 14, 0, 1, id + '%']);
    Ag.ruled = id === 'codex' ? [[p.x0, p.y0, p.x1 - p.x0, p.y1 - p.y0]] : [];
    // the other two trays, in the rack
    for (const t of $$('.ag-tab', Ag.el)) { const r = rel(t.getBoundingClientRect()), a = t.dataset.agent, on = a === id; blobs.push([(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2 + (on ? 9 : 0), (r.x1 - r.x0) / 2 + 3, (r.y1 - r.y0) / 2 + (on ? 12 : 2), 7, 0, 1, a + '#']); }
    // the wedge and its leaders: every supposition hangs at its own depth
    const hys = [];
    if (hys.length && false) {
      const first = rel(hys[0].getBoundingClientRect()), last = rel(hys[hys.length - 1].getBoundingClientRect());
      wd.style.height = Math.max(200, last.y0 + 30 - first.y0) + 'px';
      const w2 = rel(wd.getBoundingClientRect()), hgt = w2.y1 - w2.y0;
      for (const h of hys) { const r = rel(h.getBoundingClientRect()), c = +h.dataset.c, y = w2.y0 + (1 - c) * hgt; strokes.push(G.bez(w2.x1 + 3, y, w2.x1 + 22, y, r.x0 - 22, r.y0 + 15, r.x0 - 5, r.y0 + 15, 2.2, 1.6, 'knock', { dot: true, gap: 4.6, a: 0.8 })); }
    }
    // fizz at the head of the plate: the acid is still working
    strokes.push(...G.fizz(rnd, p.x0 + 60 + rnd() * 80, p.y0 - 4, 7, 22, id), ...G.fizz(rnd, p.x1 - 180 + rnd() * 80, p.y0 - 2, 5, 18, id));
    Ag.model = { width: W, height: H, seed: 21 + ORDER.indexOf(id), plates: [], calm: [{ x0: p.x0 + 26, y0: p.y0 + 26, x1: p.x1 - 26, y1: p.y1 - 26 }], burn: [[p.x0 + 24, p.y0 + 22, p.x1 - 24, p.y1 - 22]], blobs, strokes, under: ruled };
    Ag.paper.set(Ag.model);
  }
  function ruled(ctx, t) {
    if (!Ag.ruled || !Ag.ruled.length) return; ctx.save(); ctx.translate(0, -t.y); ctx.strokeStyle = MX.night ? 'rgba(20,14,10,.16)' : 'rgba(240,236,220,.1)'; ctx.lineWidth = 1;
    for (const [x, y, w, h] of Ag.ruled) { ctx.beginPath(); for (let yy = Math.max(y + 8.5, Math.floor(t.y / 3) * 3 + 0.5); yy < Math.min(y + h - 8, t.y + t.h + 3); yy += 3) { if (yy < y + 30 || yy > y + h - 30) { ctx.moveTo(x + 12, yy); ctx.lineTo(x + w - 12, yy); } else { ctx.moveTo(x + 12, yy); ctx.lineTo(x + 32, yy); ctx.moveTo(x + w - 32, yy); ctx.lineTo(x + w - 12, yy); } } ctx.stroke(); }   // ruled only in the border band: the words lie on a burnished ground
    ctx.restore();
  }

  function show(agent, item, o) {
    o = o || {}; const changed = agent !== Ag.agent || !Ag.model;
    Ag.agent = agent; if (item !== undefined) Ag.open = item;
    const st = Ag.scroller.scrollTop; render(); layout();
    if (changed) { Ag.plate.classList.remove('swap'); void Ag.plate.offsetWidth; Ag.plate.classList.add('swap'); Ag.scroller.scrollTop = 0; } else Ag.scroller.scrollTop = st;
    if (o.reveal && Ag.open) { const e = $(`.it[data-id="${Ag.open}"]`, Ag.plate); if (e) { const r = e.getBoundingClientRect(); if (r.top < 90 || r.bottom > window.innerHeight - 40) Ag.scroller.scrollTop += r.top - window.innerHeight * 0.3; } }
    const h = '#agent-memory/' + agent + (Ag.open ? '/' + Ag.open : '');
    if (MX.cur === 'agents' && location.hash !== h) history.replaceState(null, '', h);
  }
  Ag.show = show;
  function act(a) {
    const id = Ag.open, h = id && A.get(id); if (!h || A.typeOf(id) !== 'hypothesis') return false;
    if (a === 'undo') delete Ag.local[id];
    else if (h.human || Ag.local[id]) return false;
    else Ag.local[id] = a === 'contest' ? { stance: 'contested', text: '' } : { stance: 'burnished' };
    show(Ag.agent, id);
    if (a === 'contest') { const e = $('.hslip .ed', Ag.plate); if (e) e.focus(); }
    return true;
  }

  Ag.init = function (root) {
    Ag.el = root;
    root.innerHTML = `<div class="ag-scroller" tabindex="-1"><div class="ag-sheet">
      <header class="ag-head"><h1>The baths</h1><p>Three agents, three trays of acid. What each has worked out about her and her books, and how deeply each thing is bitten. She can lay a contrary on any of it.</p></header>
      <nav class="ag-tabs">${ORDER.map((a, i) => `<button class="ag-tab bitten ag-${a}" data-agent="${a}">${MX.agentName[a]} <kbd>${i + 1}</kbd></button>`).join('')}</nav>
      <article class="ag-plate"></article></div></div>`;
    Ag.scroller = $('.ag-scroller', root); Ag.sheet = $('.ag-sheet', root); Ag.plate = $('.ag-plate', root);
    Ag.paper = new MX.Paper(Ag.sheet, { root: Ag.scroller, tile: 900 });
    root.addEventListener('click', (e) => {
      const f = e.target.closest('[data-follow]'); if (f) { e.stopPropagation(); return MX.follow(f.dataset.follow, { from: Ag.agent }); }
      const a = e.target.closest('[data-act]'); if (a) return act(a.dataset.act);
      const t = e.target.closest('.ag-tab'); if (t) return show(t.dataset.agent, DEF[t.dataset.agent]);
      if (e.target.closest('.hslip')) return;
      const it = e.target.closest('.it'); if (it) return show(Ag.agent, Ag.open === it.dataset.id ? null : it.dataset.id);
    });
    root.addEventListener('keydown', (e) => {
      const ed = e.target.closest && e.target.closest('.hslip .ed'); if (!ed) return;
      if (e.key === 'Enter') { e.preventDefault(); const L = Ag.local[Ag.open]; if (L) { L.text = ed.textContent.trim(); if (!L.text) delete Ag.local[Ag.open]; else L.done = true; } show(Ag.agent, Ag.open); }
      if (e.key === 'Escape') { delete Ag.local[Ag.open]; show(Ag.agent, Ag.open); }
    });
  };
  Ag.enter = function (param) {
    const [a, item] = (param || '').split('/');
    if (ORDER.includes(a)) show(a, item && A.get(item) ? item : DEF[a], { reveal: !!(item && A.get(item)) });
    else if (!Ag.model) show(Ag.agent, Ag.open);
    setTimeout(() => Ag.scroller.focus({ preventScroll: true }), 50);
  };
  Ag.retheme = function () { if (Ag.model) Ag.paper.repaint(); };
  Ag.resize = function () { if (Ag.model) layout(); };
  Ag.key = function (e, typing) {
    if (typing || e.altKey || e.ctrlKey || e.metaKey) return false;
    if ('123'.includes(e.key)) { const a = ORDER[+e.key - 1]; show(a, DEF[a]); return true; }
    const its = $$('.it', Ag.plate), i = its.findIndex((x) => x.dataset.id === Ag.open);
    if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); show(Ag.agent, its[MX.clamp(i + 1, 0, its.length - 1)].dataset.id, { reveal: true }); return true; }
    if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); show(Ag.agent, its[MX.clamp(i - 1, 0, its.length - 1)].dataset.id, { reveal: true }); return true; }
    if (e.key === 'c') return act('contest');
    if (e.key === 'x') return act('burnish');
    if (e.key === 'Enter' && Ag.open) { const ev = $('.it.open [data-follow]', Ag.plate); if (ev) { MX.follow(ev.dataset.follow); return true; } }
    return false;
  };
  MX.register('agents', Ag);
})();

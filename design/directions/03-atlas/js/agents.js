/* Zwischenraum — N, the negative file. What the agents hold is kept as film, never as paper.
   A hypothesis lies on the board where its density puts it: sure at the top, thin at the bottom, by the date
   it was proposed. Her marks are in chinagraph. A hypothesis the agent has killed is hole-punched. */
(function () {
  'use strict';
  const Z = window.Z, A = Z.A, h = Z.h, esc = Z.esc;
  const ORDER = ['claude', 'codex', 'antigravity'];
  const STATUS = { open: 'open', weakened: 'weakened', supported: 'supported', abandoned: 'abandoned by it', 'rejected-by-human': 'rejected by her', 'confirmed-by-human': 'confirmed by her' };
  const KINDS = { hypothesis: 'hypothesis', interpretation: 'reading', understanding: 'understanding', research: 'research' };
  const t = (d) => Date.parse(d);
  function openRef(ref) {
    const ty = A.typeOf(ref), e = A.entry(ref); if (!e) return;
    if (ty === 'block' || ty === 'footnote') Z.go(`reader/${e.parent}?at=${ref}`); else if (ty === 'text') Z.go('reader/' + ref);
    else if (ty === 'chapter') Z.go('studio/' + ref); else if (ty === 'memory') Z.go('human-memory/' + ref);
    else if (ty === 'discovery') Z.go('discovery/' + ref); else if (ty === 'work') Z.go('reader/' + ((A.get(ref).anchorTexts || [])[0] || ref));
    else if (ty === 'passage') Z.go('reader/' + ref); else if (ty === 'manuscript') Z.go('studio/' + A.get(ref).chapters[0].id);
    else { const ag = ORDER.find((a) => ref.startsWith(Z.AGENTS[a] && A.agent(a).memory.hypotheses[0].id.slice(0, 2))); if (ag) Z.go(`agent-memory/${ag}/${ref}`); }
  }

  Z.views.agents = (view, r) => {
    const args = r.args || [];
    let agent = ORDER.includes(args[0]) ? args[0] : 'claude', sel = args[1] && A.get(args[1]) ? args[1] : (args[0] ? null : 'cl-h-03');
    if (sel) { const it = A.get(sel); if (it && it.agent) agent = it.agent; }
    const root = h('.neg'), wrap = h('.boardwrap'), board = h('.board.cloth-bg'), nb = h('.notebook.wide'), foot = h('.states.negfoot');
    wrap.append(board, h('.batten.t'), h('.batten.b')); root.append(wrap, foot, nb); view.append(root);
    let G = null;

    function build() {
      const ag = A.agent(agent), mem = ag.memory, bw = board.clientWidth, bh = board.clientHeight;
      board.innerHTML = ''; board.dataset.agent = agent; root.dataset.agent = agent;
      const x0 = 92, x1 = bw - 30, y0 = 54, y1 = bh * 0.69, fw = Math.min(168, (x1 - x0) / 5.6), fh = Math.round(fw * 0.66);
      const T0 = t(ag.since) - 20 * 864e5, T1 = t(A.meta.today) + 10 * 864e5, X = (d) => x0 + (t(d) - T0) / (T1 - T0) * (x1 - x0 - fw), Y = (c) => y0 + (1 - c) * (y1 - y0 - fh);
      G = { X, Y, fw, fh };
      /* the step wedge: what each height on the board means */
      const wedge = h('.wedge', { style: { top: y0 + 'px', height: (y1 - y0) + 'px' } });
      for (let i = 10; i >= 0; i--) wedge.append(h('i', { style: { background: `rgba(8,9,10,${(0.2 + (i / 10) * 0.8).toFixed(2)})` } }, h('span', i === 10 ? '1.0' : i === 0 ? '0' : '.' + i)));
      board.append(wedge, h('span.furn.wl.top', { style: { top: (y0 - 22) + 'px' } }, 'dense: sure'), h('span.furn.wl.bot', { style: { top: (y1 + 8) + 'px' } }, 'thin: doubtful'));
      /* months along the top: when it was proposed */
      const ax = h('.tax'); for (let d = new Date(ag.since.slice(0, 7) + '-01'); d <= new Date(A.meta.today); d.setMonth(d.getMonth() + 3)) { const iso = d.toISOString().slice(0, 10); ax.append(h('span.furn', { style: { left: (X(iso) + 2) + 'px' } }, Z.rdate(iso).split(' ').slice(1).join(' '))); } board.append(ax);
      const ghosts = h('.ghosts'); board.append(ghosts);
      /* hypotheses: sheet film, each lying at its density */
      const placed = [];
      mem.hypotheses.slice().sort((a, b) => a.created.localeCompare(b.created)).forEach((hy) => {
        /* nearest free place to where its date and density put it: sideways is cheap (dates are loose), up/down costs more (height is the claim) */
        const ox = Z.clamp(X(hy.created), x0, x1 - fw), oy = Y(hy.confidence), hit = (x, y) => placed.some((p) => Math.abs(p.x - x) < fw + 8 && Math.abs(p.y - y) < fh + 8);
        let x = ox, y = oy, best = Infinity;
        for (let j = -30; j <= 30; j++) for (let i = -60; i <= 60; i++) {
          const cx = ox + i * 14, cy = oy + j * 10, cost = Math.abs(i * 14) + Math.abs(j * 10) * 4;
          if (cost >= best || cx < x0 || cx > x1 - fw || cy < y0 - 10 || cy > y1 - fh + 10 || hit(cx, cy)) continue;
          best = cost; x = cx; y = cy;
        }
        placed.push({ x, y });
        const el = h('a.film.hneg.st-' + hy.status, { data: { agent, id: hy.id }, style: { left: x + 'px', top: y + 'px', width: fw + 'px', height: fh + 'px', '--d': 0.2 + hy.confidence * 0.8 } });
        el.innerHTML = `<div class="frebate">${Z.notch(agent, 9)}<b>${hy.id.split('-').slice(1).join(' ')}</b><span class="sp"></span><span class="dn">${hy.confidence.toFixed(2)}</span></div><p>${esc(hy.claim)}</p>` +
          (hy.status === 'abandoned' ? '<i class="punch"></i>' : '') + (hy.status === 'rejected-by-human' ? '<svg class="cross" viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M6 9 C30 30 62 66 95 93"/><path d="M93 6 C70 34 40 60 8 95"/></svg>' : '') + (hy.status === 'confirmed-by-human' ? '<i class="ring"></i>' : '');
        board.append(el);
      });
      /* readings: a strip of small frames along the foot of the board */
      const sy = y1 + 54, n = mem.interpretations.length, gap = 8, iw = Math.min(96, (x1 - 40 - gap * (n - 1)) / n), ih = Math.round(iw * 0.72);
      board.append(h('span.furn.rl', { style: { top: (sy - 20) + 'px', left: '40px' } }, `Readings · ${n} · each lies beside its passage; here they are filed`));
      mem.interpretations.forEach((it, i) => {
        const el = h('a.film.ineg', { data: { agent, id: it.id }, title: Z.label(it.target), style: { left: (40 + i * (iw + gap)) + 'px', top: sy + 'px', width: iw + 'px', height: ih + 'px', '--d': 0.2 + it.confidence * 0.8 } });
        el.innerHTML = `<p>${esc(it.title)}</p>${Z.density(it.confidence)}`; board.append(el);
      });
      board.append(h('span.furn.rl', { style: { top: (sy + ih + 26) + 'px', left: '40px' } }, `Understanding · ${mem.understanding.length} · Research · ${mem.research.length} · in the notebook`));
      const row2 = h('.urow', { style: { top: (sy + ih + 46) + 'px', left: '40px', width: (x1 - 40) + 'px' } });
      mem.understanding.concat(mem.research).forEach((u) => { const e = h('a.film.uneg', { data: { agent, id: u.id } }, h('span', u.title || u.question)); row2.append(e); });
      board.append(row2);
      /* on a short light box the chips are cut narrower rather than cut off */
      requestAnimationFrame(() => { for (let k = 0; k < 4 && row2.offsetTop + row2.offsetHeight > bh - 8; k++) row2.dataset.tight = k + 1; });
      mark();
    }
    function mark() {
      Z.$$('[data-id]', board).forEach((e) => e.classList.toggle('sel', e.dataset.id === sel));
      const gh = Z.$('.ghosts', board); gh.innerHTML = ''; const it = sel && A.get(sel);
      if (it && it.kind === 'hypothesis' && it.agent === agent) {
        const cur = Z.$(`.hneg[data-id="${sel}"]`, board), cx = parseFloat(cur.style.left);
        it.history.slice(0, -1).forEach((hs, i) => { gh.append(h('.ghost', { style: { left: (cx + (i - (it.history.length - 1)) * 0) + 'px', top: G.Y(hs.confidence) + 'px', width: G.fw + 'px', height: G.fh + 'px' } }, h('span.furn', `${Z.rdateShort(hs.date)} · ${hs.confidence.toFixed(2)}`))); });
      }
    }

    /* --- the notebook --- */
    function tabs() {
      const el = h('.atabs');
      ORDER.forEach((id, i) => { const a = h('a.film.atab' + (id === agent ? '.on' : ''), { data: { agent: id }, html: `<div class="frebate">${Z.notch(id)}<b>${Z.AGENTS[id].name}</b><span class="sp"></span>${i + 1}</div>` }); a.addEventListener('click', () => setAgent(id)); el.append(a); });
      return el;
    }
    const evid = (e) => { const el = h('a.ev', { title: 'open the source' }, h('span.furn', Z.label(e.ref)), h('span.n', e.note)); el.addEventListener('click', () => openRef(e.ref)); return el; };
    function drawNotebook() {
      const ag = A.agent(agent), mem = ag.memory, it = sel && A.get(sel);
      nb.innerHTML = '';
      nb.append(h('.tnum.tletter', h('span.furn', 'File'), h('span.num', 'N'), h('span.furn.sub', { html: `the negative file<br>what the agents hold, on film<br>nothing here is on paper` })));
      nb.append(tabs());
      const f = h('.film.page.npage', { data: { agent } });
      if (!it) {
        f.innerHTML = `<div class="frebate">${Z.notch(agent)}<b>${esc(ag.name)}</b>${esc(ag.temperament)}<span class="sp"></span>since ${Z.rdateShort(ag.since)}</div><p class="thesis">${esc(ag.self)}</p><p class="bingf">${ag.manner.map(esc).join(' · ')}</p>` +
          `<h3>Understanding</h3><ol class="ulist">${mem.understanding.map((u) => `<li data-id="${u.id}"><span class="k">${Z.rdateShort(u.updated)}</span><span class="l">${esc(u.title)}</span></li>`).join('')}</ol>` +
          `<h3>Research</h3><ol class="ulist">${mem.research.map((u) => `<li data-id="${u.id}"><span class="k">${Z.rdateShort(u.date)}</span><span class="l">${esc(u.question)}</span></li>`).join('')}</ol>`;
      } else if (it.kind === 'hypothesis') {
        f.innerHTML = `<div class="frebate">${Z.notch(agent)}<b>${it.id}</b>hypothesis · ${Z.rdateShort(it.created)}<span class="sp"></span>${STATUS[it.status]}${Z.density(it.confidence)}</div><h2>${esc(it.claim)}</h2>` +
          `<ol class="hist">${it.history.map((x) => `<li><span class="k">${Z.rdateShort(x.date)}</span><span class="c">${x.confidence.toFixed(2)}</span><span class="l">${esc(x.note)}</span></li>`).join('')}</ol>`;
        const pro = it.evidence.filter((e) => e.weight > 0), con = it.evidence.filter((e) => e.weight < 0), ev = h('.evid', h('.col.for', h('span.furn.hd', `for · ${pro.length}`), pro.map(evid)), h('.col.against', h('span.furn.hd', `against · ${con.length}`), con.map(evid)));
        f.append(ev);
      } else if (it.kind === 'interpretation') {
        f.innerHTML = `<div class="frebate">${Z.notch(agent)}<b>${it.id}</b>reading · ${Z.rdateShort(it.date)}<span class="sp"></span>${Z.density(it.confidence)}</div><h2>${esc(it.title)}</h2><p class="thesis">${Z.md(it.text)}</p>`;
        const m = Z.mini(it.target); m.addEventListener('click', () => openRef(it.target)); f.append(h('.evid.one', h('.col', h('span.furn.hd', 'it lies beside'), m)));
      } else if (it.kind === 'understanding') {
        f.innerHTML = `<div class="frebate">${Z.notch(agent)}<b>${it.id}</b>understanding<span class="sp"></span>rev. ${Z.rdateShort(it.updated)}</div><h2>${esc(it.title)}</h2><p class="thesis">${Z.md(it.text)}</p><ol class="hist rev">${it.revisions.map((x) => `<li><span class="k">${Z.rdateShort(x.date)}</span><span class="l">${esc(x.note)}</span></li>`).join('')}</ol>`;
      } else if (it.kind === 'research') {
        f.innerHTML = `<div class="frebate">${Z.notch(agent)}<b>${it.id}</b>research · ${Z.rdateShort(it.date)}<span class="sp"></span></div><h2>${esc(it.question)}</h2><p class="thesis">${Z.md(it.summary)}</p><ol class="finds">${it.findings.map((x) => `<li>${Z.md(x)}</li>`).join('')}</ol><p class="bingf">${it.sources.map((s) => esc(typeof s === 'string' ? s : s.title || s.name || s.ref || '')).join(' · ')}</p>`;
      }
      nb.append(f);
      Z.$$('.ulist li', f).forEach((li) => li.addEventListener('click', () => select(li.dataset.id)));
      /* her verdict: paper, and red */
      if (it && it.human) nb.append(h('.verdict.s-' + (it.human.stance.startsWith('rej') ? 'dismissed' : 'kept'), h('.pinhead'), h('span.d', `${Z.rdate(it.human.date)} · I.V. · ${it.human.stance}`), h('p', it.human.text)));
      const keys = h('.fkeys'); keys.innerHTML = '<button data-k="1"><kbd>1</kbd><kbd>2</kbd><kbd>3</kbd>whose file</button><button data-k="s"><kbd>←</kbd><kbd>→</kbd>through the file</button>' + (it ? '<button data-k="e"><kbd>Esc</kbd>the whole file</button>' : '');
      keys.addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (!b) return; if (b.dataset.k === 'e') select(null); if (b.dataset.k === 's') step(1); if (b.dataset.k === '1') setAgent(ORDER[(ORDER.indexOf(agent) + 1) % 3]); });
      nb.append(keys); nb.scrollTop = 0;
    }
    function drawFoot() {
      const mem = A.agent(agent).memory, c = {}; mem.hypotheses.forEach((x) => (c[x.status] = (c[x.status] || 0) + 1));
      foot.innerHTML = '';
      foot.append(h('.furn.lab', { html: `Hypotheses<br><b>${mem.hypotheses.length}</b> on file` }));
      foot.append(h('.legend', h('span.lg', h('i.film.k'), 'dense: held firmly'), h('span.lg', h('i.film.k.thin'), 'thin: held loosely'), h('span.lg', h('i.film.k.x'), 'red cross: rejected by her'), h('span.lg', h('i.film.k.o'), 'red ring: confirmed by her'), h('span.lg', h('i.film.k.p'), 'punched: killed by the agent')));
      foot.append(h('.furn.hint', { html: `${Object.entries(c).map(([k, v]) => `${v} ${STATUS[k]}`).join(' · ')}<br>choose one: where it stood before is left on the cloth` }));
    }
    function select(id, quiet) {
      sel = id; const it = id && A.get(id); if (it && it.agent && it.agent !== agent) { agent = it.agent; build(); }
      mark(); drawNotebook(); drawFoot();
      if (!quiet) history.replaceState(null, '', '#agent-memory/' + agent + (id ? '/' + id : ''));
      Z.setRebate(`File <b>N</b> · ${esc(A.agent(agent).name)} · ${it ? `${KINDS[it.kind]} <b>${it.id}</b>${it.status ? ' · <i>' + STATUS[it.status] + '</i>' : ''}` : 'the whole file'}`);
    }
    function setAgent(id) { if (id === agent && !sel) return; agent = id; sel = null; build(); Z.$$('.hneg, .ineg, .uneg', board).forEach((e, i) => { e.classList.add('developing'); e.style.animationDelay = (i * 22) + 'ms'; }); select(null); }
    function step(d) { const mem = A.agent(agent).memory, all = mem.hypotheses.slice().sort((a, b) => a.created.localeCompare(b.created)).concat(mem.interpretations, mem.understanding, mem.research), i = all.findIndex((x) => x.id === sel); select(all[(i + d + all.length) % all.length].id); }

    board.addEventListener('click', (ev) => { const e = ev.target.closest('[data-id]'); select(e ? e.dataset.id : null); });
    board.addEventListener('dblclick', (ev) => { const e = ev.target.closest('.ineg'); if (e) openRef(A.get(e.dataset.id).target); });
    const keys = (ev) => {
      if (Z.typing(ev) || ev.ctrlKey || ev.metaKey || ev.altKey) return false;
      const k = ev.key;
      if (k === '1' || k === '2' || k === '3') { setAgent(ORDER[+k - 1]); return true; }
      if (k === 'ArrowRight' || k === 'ArrowDown') { step(1); return true; } if (k === 'ArrowLeft' || k === 'ArrowUp') { step(-1); return true; }
      if (k === 'Enter' && sel) { const it = A.get(sel); if (it.target) openRef(it.target); else if (it.evidence && it.evidence[0]) openRef(it.evidence[0].ref); return true; }
      if (k === 'Escape' && sel) { select(null); return true; }
      return false;
    };
    Z.keys.push(keys);
    function lay() {
      const W = view.clientWidth, H = view.clientHeight, nbw = Z.clamp(W * 0.3, 430, 500), left = 34, top = 30, stripH = 92;
      const bw = Math.min(W - nbw - left - 56, (H - top - stripH - 14) * 4 / 3), bh = Math.min(bw * 0.75, H - top - stripH - 14);
      wrap.style.cssText = `left:${left}px;top:${top}px;width:${bw}px;height:${bh}px`;
      foot.style.cssText = `left:${left}px;top:${top + bh + 16}px;width:${bw}px`;
      nb.style.cssText = `left:${left + bw + 40}px;top:${top - 6}px;width:${W - left - bw - 40 - 26}px;height:${H - top}px`;
      build();
    }
    lay(); select(sel, true);
    /* a gloss fixed on the table arrives here and becomes the thing it moved */
    if (Z.carry && Z.carry.mem && performance.now() - Z.carry.t < 4000) {
      const c = Z.carry; Z.carry = null; const target = Z.$(`[data-id="${c.mem}"]`, board);
      if (target) { target.style.visibility = 'hidden'; requestAnimationFrame(() => requestAnimationFrame(() => Z.fly(c.rect, target, c.html, { ms: 780, fade: 0.2 }).then(() => { target.style.visibility = ''; target.classList.add('developing'); }))); }
    } else { Z.carry = null; Z.$$('.hneg, .ineg, .uneg', board).forEach((e, i) => { e.classList.add('developing'); e.style.animationDelay = (i * 22) + 'ms'; }); }
    const onR = () => { lay(); }; window.addEventListener('resize', onR);
    return { unmount() { Z.keys = Z.keys.filter((x) => x !== keys); window.removeEventListener('resize', onR); } };
  };
})();

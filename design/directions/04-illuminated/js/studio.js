/* Mordant — studio.js
   The working proof. Her manuscript in relief down the centre; to the right the plate's states
   (commits) hang on one vine; to the left, past a gutter where stop-out varnish is brushed on,
   the bitten margin. Typing @ in a line opens the wax wall. Agents corrode before they add.
*/
(function () {
  const MX = window.MX, A = MX.A, G = MX.Grow, el = MX.el, esc = MX.esc, $ = MX.$, $$ = MX.$$;
  const St = (MX.Studio = { chapterId: null, varn: {}, kept: [], html: {}, wounds: 0 });
  const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
  const DEFAULT_VARNISH = { 'ms-unlit/07': [4, 13, 17, 19, 25], 'ms-datum/03': [0] };
  const BITES = { 's-07': { quote: 'It had a frame around it and it was plainly part of the picture', why: 'the meaning of the paragraph, stated in the middle of it' } };
  const FIRST = { 'ms-unlit': 'ms-unlit/07', 'ms-datum': 'ms-datum/03', 'ms-doubtful': 'ms-doubtful/01' };

  function statesFor(ms, ch) {
    const re = new RegExp('\\bch\\s?0?' + ch.n + '\\b', 'i');
    return ms.repo.recentCommits.filter((c) => re.test(c.message)).slice().reverse().map((c, i) => Object.assign({ n: i + 1, root: A.get('h-' + c.date) ? 'h-' + c.date : null }, c));
  }

  function render() {
    const ch = St.ch, ms = St.ms, part = ms.parts.find((p) => p.n === ch.part) || {};
    St.states = statesFor(ms, ch);
    const others = A.manuscripts.filter((m) => m.id !== ms.id).map((m) => `<a data-open="${FIRST[m.id]}">${esc(m.title)}</a>`).join('');
    const unit = ms.kind === 'essays' ? 'Essay' : 'Chapter';
    St.plate.innerHTML = `
      <header class="s-head">
        <div class="s-ms"><span class="mt">${esc(ms.title)}</span><span class="pt">Part ${ROMAN[ch.part] || ch.part}${part.title ? ' · ' + esc(part.title) : ''}${part.span ? '<br>' + esc(part.span) : ''}</span><span class="sw">${others}</span></div>
        <div class="lab">${unit} ${ch.n}${St.states.length ? ' · state ' + ROMAN[St.states.length] : ''} · ${ch.status}</div>
        <h1>${esc(ch.title)}</h1>
        <div class="sum">${MX.md(ch.summary)}</div>
      </header>
      <div class="s-col relief" contenteditable="true" spellcheck="false"></div>
      <footer class="s-foot"></footer>`;
    St.col = $('.s-col', St.plate);
    if (St.html[ch.id]) St.col.innerHTML = St.html[ch.id];
    else {
      const paras = ch.text || ch.opening || [];
      let h = paras.map((p, i) => `<p${/^[—–-]/.test(p) ? ' class="dlg"' : /^\[/.test(p) ? ' class="flush"' : ''}${(St.varn[ch.id] || DEFAULT_VARNISH[ch.id] || []).includes(i) ? ' data-v="1"' : ''}>${MX.md(p)}</p>`).join('');
      if (!ch.text) h += `<p class="brk" contenteditable="false">${ch.opening ? `— the proof on the bench ends here. ${Math.max(0, ch.words - A.wordCount(paras.join(' '))).toLocaleString()} more words are on <span style="font-style:normal">${esc(ms.repo.branch)}</span> at ${esc(ms.repo.head)}.` : ch.words ? `— this plate is not on the bench: ${ch.words.toLocaleString()} words on ${esc(ms.repo.branch)}.` : '— nothing has been written on this plate.'}</p>`;
      St.col.innerHTML = h;
    }
    St.col.addEventListener('input', onInput); St.col.addEventListener('keydown', onKey);
    chapsStrip();
  }
  function foot() {
    const words = A.wordCount(St.col.innerText || ''), v = $$('p[data-v]', St.col).reduce((s, p) => s + A.wordCount(p.innerText), 0), st = St.states[St.states.length - 1];
    $('.s-foot', St.plate).innerHTML = `${words.toLocaleString()} words on this proof · ${v.toLocaleString()} under stop-out${St.wounds ? ' · ' + St.wounds + (St.wounds === 1 ? ' wound' : ' wounds') : ''}${st ? ` · last state ${MX.date(st.date)}, <span style="font:400 12.5px 'Commit Mono',monospace;font-style:normal">${st.hash}</span>` : ''} · ${esc(St.ms.repo.name)}@${esc(St.ms.repo.branch)}`;
  }
  function chapsStrip() {
    const ms = St.ms, max = Math.max(...ms.chapters.map((c) => c.words), 1); let y = 0, h = '', lastPart = 0;
    for (const c of ms.chapters) {
      if (c.part !== lastPart) { if (lastPart) y += 12; lastPart = c.part; }
      h += `<a class="st-${c.status}${c.id === St.ch.id ? ' on' : ''}" data-open="${c.id}" style="top:${y}px;width:${Math.max(8, Math.round((c.words / max) * 58))}px"><i></i><span>${c.n}. ${esc(c.title)}${c.status !== 'revised' ? ' — ' + c.status : ''}</span></a>`; y += 12;
    }
    St.chaps.innerHTML = h; St.chaps.style.height = y + 'px'; St.chaps.style.marginTop = -y / 2 + 'px';
  }

  function glossesFor(ch) {
    const out = [];
    for (const s of A.summons) if (s.anchor.ref === ch.id && s.surface === 'studio' && MX.Summon.replaying !== s.id && !St.kept.find((k) => k.src === s.id)) out.push({ id: s.id, agent: s.agent, quote: s.anchor.quote, text: s.residue.gloss.replace(/\s*—\s*\w+\s*$/, ''), date: s.date, crossrefs: s.residue.crossrefs.map((x) => Object.assign({}, x, { to: x.to === ch.id ? x.from : x.to })), memory: s.residue.memory });
    for (const k of St.kept) if (k.ref === ch.id) out.push(k);
    return out;
  }
  function paraOf(quote) { const q = quote.slice(0, 40); return $$('p', St.col).find((p) => p.textContent.includes(q)) || null; }

  function layout() {
    const ch = St.ch, sr = St.sheet.getBoundingClientRect(), rel = (r) => ({ x0: r.left - sr.left, y0: r.top - sr.top, x1: r.right - sr.left, y1: r.bottom - sr.top });
    const col = rel(St.col.getBoundingClientRect()), plate = rel(St.plate.getBoundingClientRect()), W = sr.width, H = plate.y1 + 150;
    St.sheet.style.height = H + 'px'; St.geo = { col, plate, W, H };
    const blobs = [], strokes = [], rnd = G.rng(ch.id), M = St.marg; St.sheen = []; St.ruled = [];
    $$('.state,.vgut,.gloss,.dbud,.bitebar', M).forEach((e) => e.remove());

    // varnish gutter: the wall between the bitten margin and her text
    for (const p of $$('p', St.col)) {
      if (p.classList.contains('brk')) continue; const r = rel(p.getBoundingClientRect()), g = el('button', 'vgut'); g._p = p;
      Object.assign(g.style, { left: col.x0 - 40 + 'px', top: r.y0 + 'px', height: r.y1 - r.y0 + 'px' }); g.dataset.tip = p.dataset.v ? 'lift the varnish' : 'stop out'; g.setAttribute('aria-label', g.dataset.tip); M.append(g);
      if (p.dataset.v) { const h = r.y1 - r.y0; blobs.push([col.x0 - 27, r.y0 + h / 2, 3.5, Math.max(2, h / 2 - 7), 9, 0, 1, 'varnish=']); St.sheen.push([col.x0 - 29.5, r.y0 + 5, h - 10]); }
    }

    // the vine of states
    const noteX = col.x1 + 60, zoneR = plate.x1 - 20, noteW = Math.min(240, zoneR - noteX - 84), stemX = noteX + noteW + 46;
    const sx = (y) => stemX + 15 * Math.sin(y / 96 + 1.2) + 6 * Math.sin(y / 37), sw = (y, b) => b * (0.62 + 0.62 * Math.abs(Math.sin(y / 96 + 1.2)));
    const yTop = plate.y0 + 96, yBot = plate.y1 - 24, pts = [];
    for (let y = yTop; y <= yBot; y += 5) pts.push(sx(y), y, sw(y, 3.4 * (1 - 0.45 * (y - yTop) / (yBot - yTop))));
    strokes.push(G.S(new Float32Array(pts), 'earth'));
    const sp = G.spiral(rnd, sx(yTop), yTop, -Math.PI / 2 + 0.4, 17, { dir: 1, turns: 1.7, w0: 2.3, w1: 0.6 }); strokes.push(sp.stroke); blobs.push([sp.cx, sp.cy, 3, 3, 24, 0, 1, 'e+']);
    G.root(rnd, sx(yBot), yBot, Math.PI / 2, 150, 2.4, 2, 'earth', strokes);
    let cur = col.y0 - 6; const items = [];
    St.states.slice().reverse().forEach((s) => items.push({ html: `<div class="sd"><b>${ROMAN[s.n]}</b>${MX.date(s.date)}</div>${esc(s.message)}<div class="sh">${s.hash}${s.root ? ` · <a data-follow="${s.root}" style="font:italic 400 13.5px Alegreya,serif;color:var(--earth);letter-spacing:0">the day, in the roots</a>` : ''}</div>`, pig: 'abcd'[(s.n - 1) % 4] }));
    for (const b of A.backlinks(ch.id).filter((b) => /^a-/.test(b.from)).slice(0, 2)) { const a = A.get(b.from); if (a.note) items.push({ html: `<div class="sd">${MX.date(a.date)} · from ${esc(A.get(a.workId).short)}</div>${MX.md(a.note)}`, pig: 'c', follow: a.target, quote: a.quote }); }
    for (const it of items) {
      const d = el('div', 'state' + (it.follow ? ' xr' : ''), it.html); if (it.follow) { d.dataset.follow = it.follow; d.dataset.quote = it.quote; } d.style.left = noteX + 'px'; d.style.width = noteW + 'px'; M.append(d);
      const h = d.offsetHeight, top = cur + 14; d.style.top = top + 'px'; cur = top + h + 22;
      const ys = top + h - 10, x0 = sx(ys), b = G.bez(x0, ys, x0 - 26, ys + 34, noteX + 40, top + h + 22, noteX - 6, top + h + 2, 2.8, 0.8, 'earth', { belly: 0.4 });
      strokes.push(b); blobs.push([x0 - 4, ys + 8, 4, 6, 26, 0, 1, it.pig]);
      const lf = G.leaf(rnd, noteX - 5, top + h + 2, Math.PI + 0.5, 15, { pig: it.pig, w: 1.2 }); strokes.push(...lf.strokes); blobs.push(...lf.blobs);
      const p = G.at(b, 0.4), l2 = G.leaf(rnd, p.x, p.y, p.ang - 1, 20, { pig: it.pig, w: 1.2 }); strokes.push(...l2.strokes); blobs.push(...l2.blobs);
      strokes.push(G.ring(x0, ys, 4.2, 1.5, 'earth'));
    }

    // the bitten margin
    const gW = Math.min(252, col.x0 - plate.x0 - 118), gx1 = col.x0 - 76; let gcur = -1e9;
    const burn = [];
    const gl = glossesFor(ch).map((g) => { const p = paraOf(g.quote || ''); g._y = p ? rel(p.getBoundingClientRect()).y0 : col.y0; return g; }).sort((p, q) => p._y - q._y);
    for (const g of gl) {
      const y = g._y, mem = (g.memory || []).map((m) => `<a data-follow="${m}">${m}</a>`).join(' ');
      const xr = (g.crossrefs || []).map((x) => `<a class="gx" data-follow="${x.to}">${esc(x.label)}</a>`).join('');
      const d = el('div', 'gloss bitten ag-' + g.agent + (g.state ? ' st-' + g.state : ''), `<div class="gt">${MX.md(g.text)}</div>${xr ? `<div class="gxs">${xr}</div>` : ''}<div class="gs">${MX.agentName[g.agent]} · ${MX.date(g.date)}${mem ? ' · kept as ' + mem : ''}</div>${g.contra ? `<div class="contra relief">${esc(g.contra)}</div>` : ''}`);
      d.style.width = gW + 'px'; d.style.left = gx1 - gW + 'px'; M.append(d);
      const h = d.offsetHeight, top = Math.max(y - 8, gcur + 30); d.style.top = top + 'px'; gcur = top + h;
      if (g.state === 'burnished') { for (let i = 0; i < 3; i++) strokes.push(G.line(gx1 - gW + 10 + i * 16, top + h - 6, gx1 - gW + 60 + i * 16, top + 8, 1.1, 0.3, g.agent, { a: 0.5 })); blobs.push([gx1 - gW / 2, top + h / 2, gW / 2 + 6, h / 2 + 6, 14, 0, 0.62, g.agent + '-']); }
      else { blobs.push([gx1 - gW / 2, top + h / 2, gW / 2 + 9, h / 2 + 8, 15, 0, 1, g.agent + '#']); burn.push([gx1 - gW + 6, top + 5, gx1 - 6, top + h - 5]); if (g.agent === 'codex') St.ruled.push([gx1 - gW - 12, top - 11, gW + 24, h + 22]); }
      strokes.push(G.bez(gx1 + 13, top + 20, gx1 + 26, top + 22, col.x0 - 60, y + 18, col.x0 - 46, y + 15, 3, 2.2, g.agent, { dot: true, gap: 6.5 }), ...G.fizz(rnd, gx1 + 20, top - 2, 5, 16, g.agent));
    }
    for (const d of A.discoveries) if (d.status === 'new') for (const n of d.nodes) if (n.ref === ch.id) {
      const p = paraOf(n.quote); if (!p) continue; const r = rel(p.getBoundingClientRect()), x = col.x0 - 60, y = r.y0 + 6;
      const bd = G.bud(rnd, x, y + 12, -Math.PI / 2 + 0.25, 17, { ink: d.agent, pig: d.agent, dot: true }); strokes.push(...bd.strokes, G.bez(x - 2, y + 40, x - 6, y + 30, x + 3, y + 20, x, y + 12, 1.8, 1.6, d.agent, { dot: true, gap: 4 })); blobs.push([x + 4, y + 2, 1, 1, 11, 0, 0.9, d.agent + '-']);
      const b = el('button', 'dbud', `<span>${MX.agentName[d.agent]} has grafted something here: <i>${esc(d.title)}</i></span>`); b.dataset.follow = d.id; b.style.left = x - 14 + 'px'; b.style.top = y - 10 + 'px'; M.append(b);
    }
    // a bite awaiting her decision
    const gh = $('.ghost', St.col);
    if (gh) { const rs = gh.getClientRects(), r = rel(rs[rs.length - 1]), n = A.wordCount(gh.textContent), ag = gh.dataset.ag;
      const bb = el('div', 'bitebar', `<b class="ag-${ag}" style="color:var(--${ag});font-size:14px">${MX.agentName[ag]} would bite ${n} words away</b>${esc(gh.dataset.why || '')}<br><button class="vn" data-bite="stop">stop it out</button><button data-bite="let">let it bite</button>`);
      bb.style.left = noteX + 'px'; bb.style.width = noteW + 'px'; bb.style.textAlign = 'left'; bb.style.top = Math.max(r.y0 - 20, cur + 20) + 'px'; M.append(bb); }

    St.model = { width: W, height: H, seed: 11, burn, plates: [Object.assign({}, plate, { tone: MX.night ? null : [0.956, 0.948, 0.92] })], calm: [{ x0: col.x0 - 6, y0: col.y0 - 20, x1: col.x1 + 4, y1: col.y1 + 20 }], blobs, strokes,
      under(ctx, t) { ctx.save(); ctx.translate(0, -t.y); ctx.strokeStyle = MX.night ? 'rgba(20,14,10,.2)' : 'rgba(240,236,220,.13)'; ctx.lineWidth = 1; for (const [x, y, w, h] of St.ruled) { ctx.beginPath(); for (let yy = y + 4.5; yy < y + h - 2; yy += 3) { if (yy < y + 22 || yy > y + h - 22) { ctx.moveTo(x + 5, yy); ctx.lineTo(x + w - 5, yy); } else { ctx.moveTo(x + 5, yy); ctx.lineTo(x + 22, yy); ctx.moveTo(x + w - 22, yy); ctx.lineTo(x + w - 5, yy); } } ctx.stroke(); } ctx.restore(); },
      over(ctx, t) { ctx.save(); ctx.translate(0, -t.y); ctx.strokeStyle = MX.night ? 'rgba(255,236,190,.5)' : 'rgba(255,252,240,.75)'; ctx.lineWidth = 1.4; ctx.lineCap = 'round'; for (const [x, y, h] of St.sheen) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + h * 0.62); ctx.stroke(); } ctx.restore(); } };
    if (!St.model.plates[0].tone) delete St.model.plates[0].tone;
    St.paper.set(St.model); foot();
  }

  // ---- writing --------------------------------------------------------------------------------
  function onInput() { clearTimeout(St.it); St.it = setTimeout(() => { St.html[St.ch.id] = St.col.innerHTML; layout(); }, 520); }
  function curPara() { const s = getSelection(); if (!s.rangeCount) return null; const n = s.anchorNode; return n ? (n.nodeType === 3 ? n.parentElement : n).closest('.s-col p') : null; }
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); St.col.blur(); St.scroller.focus({ preventScroll: true }); return; }
    if (e.altKey && e.key.toLowerCase() === 'v') { e.preventDefault(); const p = curPara(); if (p) toggleVarnish(p); return; }
    if (e.key === '@' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); summonHere(); }
  }
  function toggleVarnish(p) { if (p.dataset.v) delete p.dataset.v; else p.dataset.v = '1'; St.html[St.ch.id] = St.col.innerHTML; layout(); }
  function sentenceAt() {
    const s = getSelection(), p = curPara(); if (!p) return null;
    if (!s.isCollapsed && s.toString().trim().length > 1) return { p, quote: s.toString().trim() };
    const rg = s.getRangeAt(0).cloneRange(), pre = document.createRange(); pre.selectNodeContents(p); pre.setEnd(rg.startContainer, rg.startOffset);
    const off = pre.toString().length, t = p.textContent; let a = 0, m; const re = /[.!?]["”’]?\s+/g;
    let b = t.length; while ((m = re.exec(t))) { const end = m.index + m[0].length; if (end <= off) a = end; else { b = m.index + 1; break; } }
    return { p, quote: t.slice(a, b).trim() || t.trim() };
  }
  function summonHere(preset) {
    const at = preset || sentenceAt(); if (!at) return; const g = St.geo, sr = St.sheet.getBoundingClientRect(), r = at.p.getBoundingClientRect(), y = r.top - sr.top;
    St.col.blur();
    MX.Summon.open(Object.assign({ host: St.marg, scroller: St.scroller, surface: 'studio', x1: g.col.x0 - 64, x0: g.plate.x0 + 30, y, ref: St.ch.id, quote: at.quote, plates: St.model.plates, lineTo: { x: g.col.x0 - 46, y: y + 15 }, varnished: !!at.p.dataset.v, biteFor: (sc) => BITES[sc.id],
      onBusy: (b) => { St.busy = b; St.marg.classList.toggle('summoning', b); },
      onBite: (bite) => { const p = paraOf(bite.quote); if (!p || p.dataset.v) return; const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); let nd; while ((nd = w.nextNode())) { const i = nd.nodeValue.indexOf(bite.quote); if (i >= 0) { const rg = document.createRange(); rg.setStart(nd, i); rg.setEnd(nd, i + bite.quote.length); const sp = el('span', 'ghost'); sp.dataset.ag = MX.Summon.cur.agent; sp.dataset.why = bite.why || ''; sp.style.setProperty('--g', `var(--${MX.Summon.cur.agent})`); rg.surroundContents(sp); break; } } layoutKeepSummon(); },
      onResolve: (res) => { if (res.state !== 'left') St.kept.push(res); layout(); } }, preset ? preset.o : {}));
  }
  function layoutKeepSummon() { const keep = $('.summon', St.marg); layout(); if (keep && !keep.isConnected) St.marg.append(keep); }
  St.demoSummon = function (id, auto) {
    const s = A.get(id || 's-07'); if (St.ch.id !== s.anchor.ref) open(s.anchor.ref);
    St.kept = St.kept.filter((k) => k.src !== s.id); const p = paraOf(s.anchor.quote); if (!p) return;
    St.scroller.scrollTop = Math.max(0, p.offsetTop + St.col.offsetTop - 120);
    MX.Summon.replaying = s.id; if (MX.Summon.cur) MX.Summon.cur.close('left'); MX.Summon.replaying = s.id; layout();
    summonHere({ p, quote: s.anchor.quote, o: { script: s, auto: auto !== false, noScroll: true } });
  };

  function open(id) {
    let e = A.entry(id); if (!e) e = A.entry('ms-unlit/07');
    if (e.type === 'manuscript') e = A.entry(FIRST[e.id]);
    if (St.ch && St.col) St.html[St.ch.id] = St.col.innerHTML;
    St.ch = e.item; St.ms = A.get(e.item.manuscriptId); St.chapterId = e.id; render(); St.scroller.scrollTop = 0; layout();
  }
  St.open = open;

  St.init = function (root) {
    root.innerHTML = `<div class="s-scroller" tabindex="-1"><div class="s-sheet"><div class="s-plate"></div><div class="s-marg"></div></div></div><nav class="chaps" aria-label="chapters"></nav>`;
    St.scroller = $('.s-scroller', root); St.sheet = $('.s-sheet', root); St.plate = $('.s-plate', root); St.marg = $('.s-marg', root); St.chaps = $('.chaps', root);
    St.paper = new MX.Paper(St.sheet, { root: St.scroller });
    try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch (e) { /* fine */ }
    root.addEventListener('click', (e) => {
      const f = e.target.closest('[data-follow]'); if (f) { e.preventDefault(); return MX.follow(f.dataset.follow, f.dataset.quote ? { quote: f.dataset.quote } : null); }
      const op = e.target.closest('[data-open]'); if (op) return MX.go('studio', op.dataset.open);
      const vg = e.target.closest('.vgut'); if (vg) return toggleVarnish(vg._p);
      const bt = e.target.closest('[data-bite]'); if (bt) {
        const gh = $('.ghost', St.col); if (!gh) return; const p = gh.closest('p');
        if (bt.dataset.bite === 'stop') { gh.replaceWith(document.createTextNode(gh.textContent)); p.normalize(); p.dataset.v = '1'; }
        else { const w = el('span', 'wound'); w.contentEditable = 'false'; w.dataset.t = gh.textContent; w.title = `${A.wordCount(gh.textContent)} words bitten away, ${MX.date(A.meta.today)} — click to restore`; gh.replaceWith(w); St.wounds++; }
        St.html[St.ch.id] = St.col.innerHTML; return layoutKeepSummon();
      }
      const wd = e.target.closest('.wound'); if (wd) { wd.replaceWith(document.createTextNode(wd.dataset.t)); St.wounds = Math.max(0, St.wounds - 1); St.html[St.ch.id] = St.col.innerHTML; layout(); }
    });
  };
  St.enter = function (param, info) { if (!St.ch || (param && param !== St.chapterId)) open(param || 'ms-unlit/07'); else if (!St.geo) layout(); setTimeout(() => { if (!MX.Summon.cur) St.scroller.focus({ preventScroll: true }); }, 50); };
  St.retheme = function () { if (St.ch) { layoutKeepSummon(); MX.Summon.retheme(); } };
  St.resize = function () { if (St.ch) layout(); };
  St.key = function (e, typing) {
    if (MX.Summon.key(e, typing)) return true; if (typing) return false;
    if (e.key === 'Enter' || e.key === 'i') { e.preventDefault(); const p = $('p', St.col); St.col.focus(); return true; }
    if (e.key === ']' || e.key === '[') { const cs = St.ms.chapters, i = cs.indexOf(St.ch), n = cs[(i + (e.key === ']' ? 1 : cs.length - 1)) % cs.length]; MX.go('studio', n.id); return true; }
    if (e.key === 'ArrowDown' || e.key === 'j') { St.scroller.scrollBy({ top: 90 }); return true; }
    if (e.key === 'ArrowUp' || e.key === 'k') { St.scroller.scrollBy({ top: -90 }); return true; }
    return false;
  };

  // ---- the plate: two sheets on one bench -------------------------------------------------------
  MX.register('plate', {
    init(root) { root.innerHTML = '<div class="face face-studio"></div><div class="face face-reader"></div>'; MX.Reader.init($('.face-reader', root)); St.init($('.face-studio', root)); },
    enter(p, info) { if (info.face === 'studio') { if (!MX.Reader.text) MX.Reader.open('t-moby-dick-42'); St.enter(p, info); } else { if (!St.ch) setTimeout(() => St.enter('', info), 1200); MX.Reader.enter(p, info); } },
    retheme() { MX.Reader.retheme(); St.retheme(); }, resize() { MX.Reader.resize(); St.resize(); },
    key(e, t) { return document.body.dataset.face === 'studio' ? St.key(e, t) : MX.Reader.key(e, t); },
  });
})();

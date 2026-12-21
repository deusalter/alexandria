/* discovery.js — Sheet 3, Cross-bearings.
   A discovery is a fix: several places in the archive each give a line of position, and where the lines cross is the thought.
   The lines never quite meet. The triangle they leave (the cocked hat) is drawn at its true size: 1 − strength.
   Around the fix the swells from each station are drawn crossing, as on a stick chart. */
(function () {
  'use strict';
  const A = FS.A, { h, s } = E;
  let root, listEl, diaEl, svg, blocksEl, repEl, cur = 'd-01', filter = 'all', geo = null, live = null, stay = null;
  const verd = {};     // verdicts given this session: id → { status, text }
  const status = d => (verd[d.id] || {}).status || d.status;
  const response = d => verd[d.id] ? { date: E.DATUM, stance: verd[d.id].status, text: verd[d.id].text || '' } : d.response;
  const sorted = () => A.discoveries.slice().sort((a, b) => a.date < b.date ? 1 : -1);
  const cf = c => c >= .995 ? '1·0' : '·' + String(Math.round(c * 100)).padStart(2, '0');
  const dash = { claude: '6 4', codex: '1.5 3.2', antigravity: '7 3 1.5 3' };
  const sector = ref => { const t = A.typeOf(ref); return t === 'chapter' || t === 'manuscript' ? 2 : t === 'memory' ? 1 : 0; };  // 0 E books · 1 S memory · 2 W manuscripts
  const ST = { new: ['Rep.', 'reported; not yet examined'], kept: ['Fix', 'charted by I.V.'], contested: ['P.D.', 'position doubtful; contested by I.V.'], dismissed: ['struck', 'struck off by I.V.; kept in the notices'] };

  // ── the list of notices ───────────────────────────────────────────────────
  function sym(st, ag) {
    if (st === 'new') return E.flare();
    if (st === 'kept') return '<svg class="dsym" viewBox="-6 -6 12 12"><circle r="3.6"/><circle class="d" r="1"/></svg>';
    if (st === 'contested') return '<svg class="dsym pd" viewBox="-6 -6 12 12"><circle r="3.8" stroke-dasharray="1.4 1.6"/><circle class="d" r="1"/></svg>';
    return '<svg class="dsym xx" viewBox="-6 -6 12 12"><path d="M-3.4 -3.4L3.4 3.4M3.4 -3.4L-3.4 3.4"/></svg>';
  }
  function drawList() {
    listEl.innerHTML = '';
    const all = sorted(), cnt = k => all.filter(d => status(d) === k).length;
    const fl = h('div', { class: 'xb-filter ital' });
    [['all', `all ${all.length}`], ['new', `reported ${cnt('new')}`], ['kept', `charted ${cnt('kept')}`], ['contested', `P.D. ${cnt('contested')}`], ['dismissed', `struck ${cnt('dismissed')}`]].forEach(([k, t], i) => fl.append(h('button', { class: 'lnk' + (filter === k ? ' on' : ''), text: t, onclick: () => { filter = k; drawList(); } }), i < 4 ? ' · ' : ''));
    const body = h('div', { class: 'xb-items' });
    all.filter(d => filter === 'all' || status(d) === filter).forEach(d => {
      const st = status(d);
      body.append(h('button', { class: `xb-it st-${st}` + (d.id === cur ? ' on' : ''), 'data-id': d.id, 'data-agent': d.agent, onclick: () => go(d.id) },
        h('span', { class: 'sd', html: E.snd(d.date) }), h('span', { class: 'sy', html: sym(st, d.agent) }), h('span', { class: 't', text: d.title }), h('span', { class: 'cf', text: cf(d.strength) })));
    });
    listEl.append(fl, body);
    const on = body.querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest' });
  }

  // ── the fix ───────────────────────────────────────────────────────────────
  function lineX(p1, d1, p2, d2) { const den = d1[0] * d2[1] - d1[1] * d2[0]; if (Math.abs(den) < 1e-6) return null; const t = ((p2[0] - p1[0]) * d2[1] - (p2[1] - p1[1]) * d2[0]) / den; return [p1[0] + d1[0] * t, p1[1] + d1[1] * t]; }
  function hull(pts) {
    if (pts.length < 3) return pts;
    const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]), cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    return lo.slice(0, -1).concat(up.slice(0, -1));
  }
  // each witness is an island: buff, inked, water-lined, with a fringe of stipple; its size is the weight of the record
  function island(q, d) {
    const nz = E.noise(E.hash(q.nd.ref)), rg = E.rng(E.hash(q.nd.ref + 'i')), prov = A.provenanceOf(q.nd.ref);
    const R0 = prov === 'book' ? 19 : prov === 'human' ? 16 : 13, pts = [], [px, py] = q.p, rot = rg() * 6.28, el = .65 + rg() * .5;
    for (let k = 0; k < 40; k++) { const t = k / 40 * Math.PI * 2, r = R0 * (.72 + nz(Math.cos(t) * 1.6 + 3, Math.sin(t) * 1.6 + 3, 3) * .75);
      const x = Math.cos(t) * r, y = Math.sin(t) * r * el; pts.push([px + x * Math.cos(rot) - y * Math.sin(rot), py + x * Math.sin(rot) + y * Math.cos(rot)]); }
    const sm = E.chaikin(pts, true, 2), dd = E.pathD(sm, true);
    const off = k => E.pathD(sm.map(([x, y]) => { const dx = x - px, dy = y - py, L = Math.hypot(dx, dy) || 1; return [x + dx / L * k, y + dy / L * k]; }), true);
    let st = ''; for (let k = 0; k < 26; k++) { const p = sm[Math.floor(rg() * sm.length)], dx = p[0] - px, dy = p[1] - py, L = Math.hypot(dx, dy) || 1, o = 3 + rg() * 7; st += `M${E.f1(p[0] + dx / L * o)} ${E.f1(p[1] + dy / L * o)}h.01`; }
    return `<path class="iwl" d="${off(9)}"/><path class="iwl i2" d="${off(5)}"/><path class="istip" d="${st}"/><path class="iland" d="${dd}"/>`;
  }
  function drawFix() {
    // below about 760 px of sheet the witnesses' words leave the diagram and are listed under it, keyed by number
    const d = A.get(cur), st = status(d), W = diaEl.clientWidth, H0 = diaEl.clientHeight, listed = W < 760, H = listed ? H0 - 292 : H0, cx = W / 2, cy = H * .5 + (listed ? 22 : 6);
    const R = listed ? Math.min(W / 2 - 60, H / 2 - 72) : Math.min(W / 2 - 150, H / 2 - 168), RC = Math.min(150, R * .56), n = d.nodes.length, miss = 1 - d.strength;
    blocksEl.classList.toggle('listed', listed);
    svg.setAttribute('viewBox', `0 0 ${W} ${H0}`);
    // stations: books to the east, her memory south, her manuscripts west; north is left to the light that reports
    const nodes = d.nodes.map((nd, i) => ({ nd, i, sec: sector(nd.ref) })).sort((a, b) => a.sec - b.sec || a.i - b.i);
    const arc = n <= 3 ? 200 : 264, a0 = 180 - arc / 2;
    nodes.forEach((o, k) => {
      o.key = k + 1;
      o.deg = a0 + (k + .5) * arc / n;
      const date = A.dateOf(o.nd.ref), yrs = date ? E.clamp(E.years(date), 0, 16) : 8;
      o.r = R * (.8 + .2 * yrs / 16);
      o.p = E.polar(cx, cy, o.r, o.deg);
      // the line of position misses the centre by its share of the doubt
      const rg = E.rng(E.hash(d.id + o.nd.ref)), sign = k % 2 ? -1 : 1;
      o.off = sign * miss * (26 + 60 * rg()) + (rg() - .5) * 3;
      const dx = cx - o.p[0], dy = cy - o.p[1], L = Math.hypot(dx, dy), nx = -dy / L, ny = dx / L;
      o.aim = [cx + nx * o.off, cy + ny * o.off];
      const ex = o.aim[0] - o.p[0], ey = o.aim[1] - o.p[1], EL = Math.hypot(ex, ey);
      o.dir = [ex / EL, ey / EL]; o.len = EL;
      o.brg = E.bearing(ex, ey);
    });
    // the cocked hat: hull of the pairwise crossings
    const xs = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const x = lineX(nodes[i].p, nodes[i].dir, nodes[j].p, nodes[j].dir); if (x && Math.hypot(x[0] - cx, x[1] - cy) < Math.max(18, miss * 300)) xs.push(x); }
    const hat = hull(xs), cen = hat.length ? hat.reduce((a, p) => [a[0] + p[0] / hat.length, a[1] + p[1] / hat.length], [0, 0]) : [cx, cy];
    const hatR = hat.length ? Math.max(...hat.map(p => Math.hypot(p[0] - cen[0], p[1] - cen[1]))) : 0;

    let o = `<defs><clipPath id="xb-clip"><circle cx="${cx}" cy="${cy}" r="${RC}"/></clipPath></defs>`;
    // where the swells are in step: marching squares on the summed wave field
    const lam = 15, G = 110, cell = 2 * RC / (G - 1), f = new Float32Array(G * G);
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      const px = cx - RC + x * cell, py = cy - RC + y * cell; let v = 0;
      for (const q of nodes) v += Math.cos(2 * Math.PI * (Math.hypot(px - q.p[0], py - q.p[1]) - q.len) / lam);
      f[y * G + x] = Math.hypot(px - cx, py - cy) > RC ? -9 : v / n;
    }
    const mapP = p => [cx - RC + p[0] * cell, cy - RC + p[1] * cell];
    E.isolines(f, G, G, .5).forEach(l => { if (l.pts.length > 5) o += `<path class="step s1" d="${E.pathD(E.chaikin(l.pts.map(mapP), l.closed, 2), l.closed)}"/>`; });
    E.isolines(f, G, G, .8).forEach(l => { if (l.pts.length > 5) o += `<path class="step s2" d="${E.pathD(E.chaikin(l.pts.map(mapP), l.closed, 2), l.closed)}"/>`; });
    // the swells themselves: wavefronts from each station, clipped to the ring
    o += '<g clip-path="url(#xb-clip)">';
    nodes.forEach(q => { for (let k = -10; k <= 10; k++) { const r = q.len + k * lam; if (r > 4) o += `<circle class="swl${k === 0 ? ' crest' : ''}" cx="${E.f1(q.p[0])}" cy="${E.f1(q.p[1])}" r="${E.f1(r)}"/>`; } });
    o += '</g>';
    // the ring, graduated in degrees
    o += `<circle class="ring" cx="${cx}" cy="${cy}" r="${RC}"/><circle class="ring2" cx="${cx}" cy="${cy}" r="${RC + 9}"/>`;
    for (let g = 0; g < 360; g += 2) { const l = g % 30 === 0 ? 9 : g % 10 === 0 ? 6 : 3, a = E.polar(cx, cy, RC, g), b = E.polar(cx, cy, RC + l, g); o += `<line class="tk" x1="${E.f1(a[0])}" y1="${E.f1(a[1])}" x2="${E.f1(b[0])}" y2="${E.f1(b[1])}"/>`; if (g % 30 === 0) { const t = E.polar(cx, cy, RC + 19, g); o += `<text class="dg" x="${E.f1(t[0])}" y="${E.f1(t[1] + 3)}" text-anchor="middle">${String(g).padStart(3, '0')}</text>`; } }
    // lines of position
    nodes.forEach(q => {
      const far = [q.aim[0] + q.dir[0] * (RC * .55), q.aim[1] + q.dir[1] * (RC * .55)];
      o += `<line class="lop${st === 'dismissed' ? ' gone' : ''}" x1="${E.f1(q.p[0])}" y1="${E.f1(q.p[1])}" x2="${E.f1(far[0])}" y2="${E.f1(far[1])}"/>`;
      const m = [q.p[0] + q.dir[0] * Math.max(30, (q.len - RC) * .45), q.p[1] + q.dir[1] * Math.max(30, (q.len - RC) * .45)];
      let rot = Math.atan2(q.dir[1], q.dir[0]) * 180 / Math.PI; if (rot > 90 || rot < -90) rot += 180;
      o += `<text class="lb" transform="translate(${E.f1(m[0])} ${E.f1(m[1])}) rotate(${E.f1(rot)})" text-anchor="middle" dy="-4">${E.fmtBearing(q.brg)}</text>`;
      o += `<g class="stn" data-ref="${q.nd.ref}"><circle class="hit" cx="${E.f1(q.p[0])}" cy="${E.f1(q.p[1])}" r="16"/>${island(q, d)}${listed ? `<text class="ikey" x="${E.f1(q.p[0] + (q.p[0] < cx ? -24 : 24))}" y="${E.f1(q.p[1] + 5)}" text-anchor="middle">${q.key}</text>` : ''}<path class="tri" d="M${E.f1(q.p[0])} ${E.f1(q.p[1] - 6)}l5.4 9.4h-10.8z"/><circle class="dot" cx="${E.f1(q.p[0])}" cy="${E.f1(q.p[1])}" r="1"/></g>`;
    });
    // the hat, drawn as it stands
    if (hat.length >= 3) {
      const dd = E.pathD(hat, true);
      if (st === 'kept') o += `<path class="hat kept" d="${dd}"/>`;
      else if (st === 'contested') o += `<path class="hat pd" d="${dd}"/>`;
      else if (st === 'dismissed') o += `<path class="hat gone" d="${dd}"/>`;
      else o += `<path class="hat rep" stroke-dasharray="${dash[d.agent]}" d="${dd}"/>`;
    }
    if (st === 'kept') o += `<circle class="fix" cx="${E.f1(cen[0])}" cy="${E.f1(cen[1])}" r="${E.f1(Math.max(5, hatR + 3.5))}"/><circle class="fixd" cx="${E.f1(cen[0])}" cy="${E.f1(cen[1])}" r="1.2"/>`;
    if (st === 'dismissed') o += `<path class="strike" d="M${cx - RC - 30} ${cy + RC * .55}L${cx + RC + 30} ${cy - RC * .55}"/>`;
    // the light that reports stands to the north
    const L = E.lights[d.agent], np = [cx, cy - RC - 64];
    o += `<line class="nline" stroke-dasharray="${dash[d.agent]}" x1="${cx}" y1="${np[1] + 10}" x2="${cx}" y2="${cy - RC - 28}"/><g transform="translate(${cx} ${np[1]})"><path class="nfl" transform="rotate(38)" d="M0 -2 C3 -5.4 2.7 -10.2 0 -11.8 C-2.7 -10.2 -3 -5.4 0 -2Z"/><circle class="nst" r="2"/></g>`;
    o += `<text class="nname" data-agent="${d.agent}" x="${cx}" y="${np[1] - 30}" text-anchor="middle">${L.name}</text><text class="ncode" x="${cx}" y="${np[1] - 16}" text-anchor="middle">${L.code} · reported ${A.formatDate(d.date)}</text>`;
    // the legend of this fix
    const word = miss < .15 ? 'a close fix' : miss < .32 ? 'a fair fix' : miss < .55 ? 'a wide cocked hat' : 'no fix: the lines do not meet';
    const capY = listed ? Math.min(H - 14, cy + R + 40) : H - 34;
    o += `<text class="cap" x="${cx}" y="${capY}" text-anchor="middle">${['', '', '', 'Three', 'Four', 'Five', 'Six', 'Seven'][n] || n} lines of position · strength ${cf(d.strength)} · ${word}</text>` +
      `<text class="capi" x="${cx}" y="${capY + 16}" text-anchor="middle">Triangles are places in the archive. The ruled lines are the light’s. The hat is drawn at its true size.</text>`;
    svg.innerHTML = o; svg.dataset.st = st;

    // the stations’ own words, in their own hands
    blocksEl.innerHTML = '';
    nodes.forEach(q => {
      const prov = A.provenanceOf(q.nd.ref), up = q.p[1] < cy - 20; const side = q.p[0] < cx - 40 ? 'l' : q.p[0] > cx + 40 ? 'r' : 'c';
      const bw = side === 'c' ? 230 : Math.min(214, W * .28);
      const b = h('div', { class: `stn-b ${listed ? 'li' : (up ? 'up' : 'dn') + ' ' + side} v-${prov}`, 'data-ref': q.nd.ref },
        listed ? h('span', { class: 'ikey-b', text: q.key }) : '', FS.brg(q.nd.ref),
        h('p', { class: 'quote ' + (prov === 'human' ? 'hand' : prov === 'correspondent' ? 'crs' : 'plate'), html: '“' + E.md(q.nd.quote) + '”' }),
        h('p', { class: 'role agent-voice', 'data-agent': d.agent, text: q.nd.role }));
      if (listed) { blocksEl.append(b); return; }
      b.style.width = bw + 'px';
      const left = side === 'l' ? q.p[0] - bw + 26 : side === 'r' ? q.p[0] - 26 : q.p[0] - bw / 2;
      b.style.left = E.clamp(left, 4, W - bw - 4) + 'px';
      if (up) b.style.bottom = (H - q.p[1] + 14) + 'px'; else b.style.top = (q.p[1] + 14) + 'px';
      blocksEl.append(b);
    });
    geo = { nodes, cx, cy };
  }

  // ── the report, and her answer ────────────────────────────────────────────
  function drawReport() {
    const d = A.get(cur), st = status(d), L = E.lights[d.agent], rsp = response(d);
    repEl.innerHTML = ''; repEl.scrollTop = 0; repEl.dataset.agent = d.agent; repEl.dataset.st = st;
    repEl.append(
      h('div', { class: 'xr-head' }, h('span', { html: E.flare(st === 'dismissed' ? 'struck' : '') }), h('span', { class: 'light-name', html: `<b>${L.name}</b> · ${L.code}` }), h('span', { class: 'ital', html: `${d.kind} · ${A.formatDate(d.date)} ${E.snd(d.date)}` })),
      h('h1', { class: 'xr-title agent-voice', text: d.title }),
      h('div', { class: 'xr-grade' }, h('span', { class: 'grade' + (st === 'kept' ? ' firm' : ''), text: ST[st][0] }), h('span', { class: 'ital', text: `${ST[st][1].replace(/\.$/, '')}. Strength ${cf(d.strength)}, as the light states it.` })),
      h('div', { class: 'xr-body' }, h('span', { class: 'rule-v' }), h('p', { class: 'agent-voice thesis', html: E.md(d.thesis) }), h('p', { class: 'agent-voice', html: E.md(d.explanation) })));
    if (rsp) {
      const bq = h('blockquote', { class: 'xr-hers' });
      if (verd[d.id] && !verd[d.id].done && st !== 'kept') {
        const inp = h('p', { class: 'hers reply-in', contenteditable: 'plaintext-only', spellcheck: 'false', 'data-ph': st === 'contested' ? 'your objection, in pencil' : 'your reason, in pencil' });
        inp.textContent = verd[d.id].text || '';
        inp.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter' || ev.key === 'Escape') { ev.preventDefault(); verd[d.id].text = inp.textContent.trim(); verd[d.id].done = true; inp.blur(); drawReport(); } });
        inp.addEventListener('input', () => { verd[d.id].text = inp.textContent.trim(); });
        bq.append(inp); setTimeout(() => inp.focus(), 40);
      } else if (rsp.text) bq.append(h('p', { class: 'hers', html: E.md(rsp.text) }));
      bq.append(h('div', { class: 'ital', html: `I.V., ${A.formatDate(rsp.date)} ${E.snd(rsp.date)} · ${E.esc(rsp.stance)}` }));
      repEl.append(bq);
    }
    if (st === 'new') {
      const vb = h('div', { class: 'verbs' });
      [['chart it', 'enter', 'kept'], ['contest', 'c', 'contested'], ['strike off', 'x', 'dismissed']].forEach(([t, k, v]) => vb.append(h('button', { class: 'verb', html: `${t}<kbd>${k}</kbd>`, onclick: () => verdict(v) })));
      repEl.append(h('div', { class: 'ital unex', text: 'Reported. She has not answered.' }), vb);
    }
    // summonses made on this fix: the lights questioned, and answering each other
    const past = A.summons.filter(x => x.anchor.ref === d.id);
    const box = h('div', { class: 'xr-summons' });
    past.forEach(x => { const c = new FS.Summons({ anchor: x.anchor, agent: x.agent, script: FS.scriptFor(x.anchor.ref, x.anchor.quote, x.agent), date: x.date, state: 'charted', surface: 'discovery' }); c.el.classList.add('open'); box.append(h('div', { class: 'caps sec', text: 'A light shown on this fix' }), c.el); });
    repEl.append(box);
    const ask = h('button', { class: 'verb ask-light', html: 'show a light on it<kbd>@</kbd>', onclick: () => showLight() });
    repEl.append(ask);
    if (d.motifs && d.motifs.length) repEl.append(h('div', { class: 'caps sec', text: 'Swells crossing here' }), h('div', { class: 'xrefs' }, d.motifs.map(m => FS.brg(m, A.get(m).name.toLowerCase(), { noDepth: true }))));
    const hy = E.agentIds.flatMap(a => A.agent(a).memory.hypotheses).filter(x => x.evidence.some(ev => ev.ref === d.id) || (past[0] && past[0].residue && past[0].residue.hypothesis && past[0].residue.hypothesis.id === x.id));
    if (hy.length) repEl.append(h('div', { class: 'caps sec', text: 'In the reports' }), h('div', { class: 'xrefs' }, hy.map(x => FS.brg(x.id, x.claim.slice(0, 70) + '…'))));
  }
  function showLight(preset) {
    const d = A.get(cur); if (live && live.state !== 'charted' && live.state !== 'contested' && live.state !== 'struck' && live.state !== 'cancelled') return live;
    live = new FS.Summons({ anchor: { ref: d.id, quote: d.title }, surface: 'discovery', onLayout: () => {} });
    const box = repEl.querySelector('.xr-summons'); box.append(h('div', { class: 'caps sec', text: 'A light shown on this fix' }), live.el);
    live.openAsk(preset || '@');
    live.el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return live;
  }
  function verdict(v) {
    const d = A.get(cur); if (status(d) !== 'new') return;
    verd[d.id] = { status: v, text: v === 'kept' ? 'Kept.' : '', done: v === 'kept' };
    FS.notice && FS.notice(`${d.title}: ${ST[v][1]}`);
    if (v === 'kept') { const r = diaEl.getBoundingClientRect(); FS.fly.mote([r.left + geo.cx, r.top + geo.cy], [70, 14], E.flare(), 1100); }
    render();
  }

  function render() { drawList(); drawFix(); drawReport(); FS.margins(); FS.relabelRoute(); }
  function go(id) { cur = id; live = null; if (location.hash !== '#discovery/' + id) history.replaceState(null, '', '#discovery/' + id); render(); }

  // the match cut: the words she was reading stay where they are while the sheet changes, then go to their station
  let landT = 0;
  function land() {
    if (!stay) return; const el = stay; stay = null;
    const ref = FS.matchCut && FS.matchCut.ref; FS.matchCut = null;
    const tgt = [...blocksEl.querySelectorAll('.stn-b')].find(b => b.dataset.ref === ref || (ref && (ref.startsWith(b.dataset.ref) || b.dataset.ref.startsWith(ref.split(':')[0]))));
    const q = tgt && tgt.querySelector('.quote');
    if (!q) { el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400, fill: 'forwards' }).onfinish = () => el.remove(); return; }
    const a = el.getBoundingClientRect(), b = q.getBoundingClientRect();
    q.style.visibility = 'hidden';
    const sc = E.clamp(b.width / a.width, .35, 1.4); el.style.transformOrigin = '0 0';
    const ms = FS.reduced() ? 1 : 640;
    el.animate([{ transform: 'translate(0,0) scale(1)' }, { transform: `translate(${b.left - a.left}px, ${b.top - a.top}px) scale(${sc})` }], { duration: ms, easing: 'cubic-bezier(.6,0,.2,1)', fill: 'forwards' }).onfinish = () => { q.style.visibility = ''; el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' }).onfinish = () => el.remove(); };
  }

  const view = {
    init(el) {
      root = el; el.classList.add('xb');
      const cart = h('div', { class: 'xb-cart' }, h('div', { class: 'caps big', text: 'Cross-bearings' }),
        h('div', { class: 'ct-sub', html: 'Fixes reported by the three lights, with her verdict on each. <b>A fix is only as good as its cocked hat is small.</b>' }));
      listEl = h('div', { class: 'xb-list' });
      diaEl = h('div', { class: 'xb-dia' }); svg = s('svg', {}); blocksEl = h('div', { class: 'xb-blocks' }); diaEl.append(svg, blocksEl);
      repEl = h('div', { class: 'xb-rep scroll' });
      el.append(h('div', { class: 'xb-left' }, cart, listEl), diaEl, repEl);
      svg.addEventListener('click', e => { const g = e.target.closest('.stn'); if (g) FS.course(g.dataset.ref); });
    },
    show(arg, prev) {
      if (arg && A.get(arg) && A.typeOf(arg) === 'discovery') cur = arg;
      live = null;
      render();
      if (FS.matchCut && prev === 'reader') {
        const m = FS.matchCut;
        stay = FS.fly.stay(m.rect, E.md(m.quote), 'stay-plate');
        const tgt = [...blocksEl.querySelectorAll('.stn-b')].find(b => b.dataset.ref === m.ref || m.ref.startsWith(b.dataset.ref));
        if (tgt) tgt.querySelector('.quote').style.visibility = 'hidden';
        clearTimeout(landT); landT = setTimeout(land, FS.reduced() ? 0 : 240);   // the words set off while the sheet is still sliding
      } else FS.matchCut = null;
    },
    settled() { land(); },
    hide() { clearTimeout(landT); if (stay) { stay.remove(); stay = null; } },
    resize() { drawFix(); },
    title() { const d = A.get(cur); return `${d.title} — ${E.lights[d.agent].name}`; },
    short() { return A.get(cur).title; },
    pos() { const d = A.get(cur); return `fix ${d.id.slice(2)} of ${A.discoveries.length} · ${ST[status(d)][0]} ${cf(d.strength)}`; },
    key(e) {
      if (live && live.key(e)) return true;
      if (e.target && (e.target.isContentEditable || e.target.tagName === 'INPUT') || e.ctrlKey || e.metaKey || e.altKey) return false;
      const items = sorted().filter(d => filter === 'all' || status(d) === filter), i = items.findIndex(d => d.id === cur);
      if (e.key === 'ArrowDown' || e.key === 'j') { go(items[Math.min(items.length - 1, i + 1)].id); return true; }
      if (e.key === 'ArrowUp' || e.key === 'k') { go(items[Math.max(0, i - 1)].id); return true; }
      if (e.key === '@') { showLight(); return true; }
      if (status(A.get(cur)) === 'new') { if (e.key === 'Enter') { verdict('kept'); return true; } if (e.key === 'c') { verdict('contested'); return true; } if (e.key === 'x') { verdict('dismissed'); return true; } }
      return false;
    },
  };
  FS.view('discovery', view);
  FS.discovery = { showLight, get live() { return live; } };
})();

/* library.js — Sheet 5, The Index.
   Nothing is filed. Every work lies at a bearing and a distance from the work she is at:
   bearing = direction in the plane of her motifs; distance = unlikeness; sounding = years since it was last opened.
   Isobaths are drawn from the density of the field (marching squares). Beside it, the List. */
(function () {
  'use strict';
  const A = FS.A, { h, s } = E;
  let root, svg, listEl, cart, keyEl, R = 400, CX = 470, CY = 462;
  let coastSvg = '', center = 'w-moby-dick', selected = null, sort = 'near', P = {}, motifDeg = {}, U = {}, Pabs = {}, anim = 0;
  const works = A.works;

  // ── the rose of her motifs: related motifs lie on neighbouring points ─────
  function orderMotifs() {
    const ms = A.motifs, n = ms.length, ix = {}; ms.forEach((m, i) => ix[m.id] = i);
    const sim = ms.map(() => new Float32Array(n));
    ms.forEach((m, i) => m.related.forEach(r => { if (ix[r] != null) { sim[i][ix[r]] += 3; sim[ix[r]][i] += 3; } }));
    works.forEach(w => { for (let a = 0; a < w.motifs.length; a++) for (let b = a + 1; b < w.motifs.length; b++) { const i = ix[w.motifs[a]], j = ix[w.motifs[b]]; if (i != null && j != null) { sim[i][j] += .5; sim[j][i] += .5; } } });
    const used = new Uint8Array(n), path = [0]; used[0] = 1;
    while (path.length < n) { const last = path[path.length - 1]; let best = -1, bv = -1; for (let j = 0; j < n; j++) if (!used[j] && sim[last][j] > bv) { bv = sim[last][j]; best = j; } used[best] = 1; path.push(best); }
    path.forEach((mi, k) => { const d = k / n * 360; motifDeg[ms[mi].id] = d; const a = d * Math.PI / 180; U[ms[mi].id] = [Math.sin(a), -Math.cos(a)]; });
    FS.motifDeg = motifDeg;
    works.forEach(w => { let x = 0, y = 0; w.motifs.forEach(m => { if (U[m]) { x += U[m][0]; y += U[m][1]; } }); const k = Math.max(1, w.motifs.length); Pabs[w.id] = [x / k, y / k]; });
  }
  const related = {}; A.motifs.forEach(m => related[m.id] = new Set(m.related));

  // ── bearings and distances from the centre ────────────────────────────────
  function compute(cid) {
    const C = A.get(cid), cm = new Set(C.motifs), pc = Pabs[cid], out = {};
    works.forEach(w => {
      if (w.id === cid) { out[w.id] = { x: CX, y: CY, deg: 0, d: 0 }; return; }
      let inter = 0; w.motifs.forEach(m => { if (cm.has(m)) inter++; });
      const J = inter / (cm.size + w.motifs.length - inter || 1);
      let j2 = 0; w.motifs.forEach(m => { if (cm.has(m)) j2 += 1; else if ([...cm].some(c => related[c] && related[c].has(m))) j2 += .5; }); j2 /= (w.motifs.length || 1);
      let d = 1 - (.62 * J + .38 * j2);
      if (w.author === C.author) d *= .55;
      d = E.clamp(d, .08, 1);
      // it bears toward the motifs it has and the position lacks
      let dx = 0, dy = 0; w.motifs.forEach(m => { if (!cm.has(m) && U[m]) { dx += U[m][0]; dy += U[m][1]; } });
      if (Math.hypot(dx, dy) < .25) { dx = Pabs[w.id][0] - pc[0]; dy = Pabs[w.id][1] - pc[1]; }
      if (Math.hypot(dx, dy) < .02) { const a = (E.hash(w.id) % 360) * Math.PI / 180; dx = Math.sin(a); dy = -Math.cos(a); }
      out[w.id] = { d, deg: E.bearing(dx, dy) };
    });
    // distance: unlikeness, eased by its rank so that the far field does not pile against the circle
    const ranked = works.filter(w => w.id !== cid).sort((a, b) => out[a.id].d - out[b.id].d);
    ranked.forEach((w, i) => { const p = out[w.id], q = (i + 1) / ranked.length, dd = .5 * Math.pow(p.d, 1.25) + .5 * Math.pow(q, .62);
      const [x, y] = E.polar(CX, CY, 48 + dd * (R - 66), p.deg); p.x = p.tx = x; p.y = p.ty = y; });
    // ease overlapping stations apart; then read bearing and distance back off the drawing
    const ids = works.map(w => w.id).filter(i => i !== cid);
    for (let it = 0; it < 90; it++) {
      for (let a = 0; a < ids.length; a++) for (let b = a + 1; b < ids.length; b++) {
        const p = out[ids[a]], q = out[ids[b]]; let dx = q.x - p.x, dy = q.y - p.y, dd = Math.hypot(dx, dy) || .01;
        if (dd < 27) { const f = (27 - dd) / dd * .5; p.x -= dx * f; p.y -= dy * f; q.x += dx * f; q.y += dy * f; }
      }
      ids.forEach(i => { const p = out[i]; p.x += (p.tx - p.x) * .06; p.y += (p.ty - p.y) * .06;
        const rr = Math.hypot(p.x - CX, p.y - CY); if (rr > R - 12) { p.x = CX + (p.x - CX) * (R - 12) / rr; p.y = CY + (p.y - CY) * (R - 12) / rr; } if (rr < 40) { p.x = CX + (p.x - CX) * 40 / (rr || 1); p.y = CY + (p.y - CY) * 40 / (rr || 1); } });
    }
    ids.forEach(i => { const p = out[i]; p.deg = E.bearing(p.x - CX, p.y - CY); p.dist = Math.hypot(p.x - CX, p.y - CY) / R * 10; });
    out[cid].dist = 0;
    return out;
  }
  const yearsSince = iso => Math.floor(E.months(iso) / 12);
  const symOf = w => w.status === 'abandoned' ? 'wreck' : w.status === 'reference' ? 'station' : (w.status === 'reading' || w.status === 'rereading') ? 'fix' : 'dot';

  // ── the chart ─────────────────────────────────────────────────────────────
  function draw() {
    const W = 960, H = 918;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    let o = '';
    // the coast she has not read: buff land beyond the compass, water-lined, with a few islets
    if (!coastSvg) { const nz = E.noise(11);
      coastSvg = E.coast(W, H, (x, y) => { const dd = Math.hypot(x - CX, y - CY) - (R + 64);
        const keep = (x < 290 && y < 185) || (x < 190 && y > 830) ? 1.6 : 0;   // the title and the key lie on open water
        return dd / 70 - .9 - keep + (nz(x / 120, y / 120) - .5) * 2.4 + (nz(x / 22, y / 22, 2) - .5) * .5 + Math.max(0, nz(x / 40 + 9, y / 40) - .74) * 7 * (dd > 0); }, { cell: 4, seed: 3 }); }
    o += '<g class="coastg">' + coastSvg + '</g>';
    // isobaths from the density of the field
    const cell = 8, gw = Math.ceil(W / cell) + 1, gh = Math.ceil(H / cell) + 1;
    const pts = works.map(w => [P[w.id].x / cell, P[w.id].y / cell, .45 + Math.log(1 + w.annotationCount) / 4.2]);
    const f = E.densityField(pts, gw, gh, 4.6, p => p[2]);
    let max = 0; for (let i = 0; i < f.length; i++) if (f[i] > max) max = f[i];
    const levels = [.1, .2, .34, .52, .74];
    levels.forEach((lv, li) => {
      const lines = E.isolines(f, gw, gh, lv * max);
      const d = lines.map(l => E.pathD(E.chaikin(l.pts.map(p => [p[0] * cell, p[1] * cell]), l.closed, 2), l.closed)).join('');
      if (li === 2) o += `<path class="tint t1" d="${d}" fill-rule="evenodd"/>`;
      if (li === 3) o += `<path class="tint t2" d="${d}" fill-rule="evenodd"/>`;
      o += `<path class="iso${li === 2 ? ' idx' : ''}" d="${d}"/>`;
    });
    // rhumb lines from where she is, on thirty-two points
    for (let k = 0; k < 32; k++) { const d = k * 11.25, [x1, y1] = E.polar(CX, CY, k % 8 === 0 ? 30 : k % 4 === 0 ? 30 : k % 2 === 0 ? 120 : 220, d), [x2, y2] = E.polar(CX, CY, R, d); o += `<line class="rh" x1="${E.f1(x1)}" y1="${E.f1(y1)}" x2="${E.f1(x2)}" y2="${E.f1(y2)}"/>`; }
    // range rings
    [2.5, 5, 7.5].forEach(k => { o += `<circle class="ring" cx="${CX}" cy="${CY}" r="${k / 10 * R}"/><text class="rl" x="${CX + 3}" y="${CY - k / 10 * R - 3}">${k}</text>`; });
    // the graduated circle
    o += `<circle class="rim" cx="${CX}" cy="${CY}" r="${R}"/><circle class="rim2" cx="${CX}" cy="${CY}" r="${R + 7}"/>`;
    for (let d = 0; d < 360; d += 2) { const l = d % 10 === 0 ? 7 : 3.5, [x1, y1] = E.polar(CX, CY, R, d), [x2, y2] = E.polar(CX, CY, R + l, d); o += `<line class="tk" x1="${E.f1(x1)}" y1="${E.f1(y1)}" x2="${E.f1(x2)}" y2="${E.f1(y2)}"/>`; }
    for (let d = 0; d < 360; d += 30) { const [x, y] = E.polar(CX, CY, R - 9, d); o += `<text class="dg" x="${E.f1(x)}" y="${E.f1(y + 3)}" text-anchor="middle">${String(d).padStart(3, '0')}</text>`; }
    // the names of the swells, lettered round the rim where they bear from here (water slopes)
    const pc = Pabs[center];
    const cmot = new Set(A.get(center).motifs);
    const ms = A.motifs.map(m => ({ m, deg: motifDeg[m.id] })).sort((a, b) => a.deg - b.deg);
    let defs = '', lastEnd = [-99, -99];
    ms.forEach((x, i) => {
      const len = x.m.name.length * 6.7 + 10, ring = (x.deg * (R + 20) * Math.PI / 180 - len / 2 < lastEnd[0] + 4) ? 1 : 0, rr = R + 19 + ring * 13;
      const arc = len / rr * 180 / Math.PI, a0 = x.deg - arc / 2, a1 = x.deg + arc / 2, flip = x.deg > 100 && x.deg < 260;
      const [sx, sy] = E.polar(CX, CY, rr + (flip ? 7 : 0), flip ? a1 : a0), [ex, ey] = E.polar(CX, CY, rr + (flip ? 7 : 0), flip ? a0 : a1);
      defs += `<path id="mp-${i}" d="M${E.f1(sx)} ${E.f1(sy)}A${rr + (flip ? 7 : 0)} ${rr + (flip ? 7 : 0)} 0 0 ${flip ? 0 : 1} ${E.f1(ex)} ${E.f1(ey)}"/>`;
      { const [t1x, t1y] = E.polar(CX, CY, R + 7, x.deg), [t2x, t2y] = E.polar(CX, CY, R + 12 + ring * 13, x.deg); o += `<line class="tk" x1="${E.f1(t1x)}" y1="${E.f1(t1y)}" x2="${E.f1(t2x)}" y2="${E.f1(t2y)}"/>`; }
      o += `<text class="swn${cmot.has(x.m.id) ? ' here' : ''}" data-m="${x.m.id}"><textPath href="#mp-${i}" startOffset="50%" text-anchor="middle">${E.esc(x.m.name)}</textPath></text>`;
      if (!ring) lastEnd[0] = x.deg * (R + 20) * Math.PI / 180 + len / 2;
    });
    // stations
    const boxes = [];
    const hit = (b) => boxes.some(q => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1]);
    works.forEach(w => { const p = P[w.id]; boxes.push([p.x - 6, p.y - 6, p.x + 6, p.y + 6]); });
    const byWeight = works.slice().sort((a, b) => (b.id === center) - (a.id === center) || b.annotationCount - a.annotationCount);
    const lab = {};
    byWeight.forEach(w => {
      if (w.id === center) return;
      const p = P[w.id], name = w.short, tw = name.length * 6.5 + 18, th = 13;
      const tries = [[7, 3.5, 'start'], [-7, 3.5, 'end'], [0, -8, 'middle'], [0, 15, 'middle']];
      for (const [dx, dy, anc] of tries) {
        const x0 = anc === 'start' ? p.x + dx : anc === 'end' ? p.x + dx - tw : p.x - tw / 2, b = [x0 - 1, p.y + dy - th + 1, x0 + tw + 1, p.y + dy + 2];
        if (!hit(b) && Math.hypot(b[0] - CX, b[1] - CY) < R - 4 && Math.hypot(b[2] - CX, b[1] - CY) < R - 4) { boxes.push(b); lab[w.id] = [dx, dy, anc]; break; }
      }
    });
    works.forEach(w => {
      const p = P[w.id], sy = symOf(w), own = w.id === 'w-tide-machine', l = lab[w.id];
      let g = `<g class="stn${w.id === center ? ' ctr' : ''}${w.id === selected ? ' sel' : ''}${own ? ' own' : ''}${l || w.id === center ? '' : ' nolab'}" data-id="${w.id}" transform="translate(${E.f1(p.x)} ${E.f1(p.y)})">`;
      if (own) g += '<circle class="land" r="10"/>';
      g += '<circle class="hitc" r="9"/>';
      if (w.id === center) g += '<circle class="c1" r="6.5"/><circle class="c2" r="1.3"/>';
      else if (sy === 'fix') g += '<circle class="s" r="3"/><circle class="d" r=".7"/>';
      else if (sy === 'dot') g += '<circle class="d" r="1.5"/>';
      else if (sy === 'station') g += '<path class="s" d="M0 -3.6L3.3 2.2H-3.3Z"/><circle class="d" r=".5"/>';
      else g += '<path class="s" d="M-4 0H4M-2.2 -2.2V2.2M0 -2.7V2.7M2.2 -2.2V2.2"/>';
      if (w.id === center) g += `<text class="nm c" x="0" y="-13" text-anchor="middle">${E.esc(w.short)}</text>`;
      else { const [dx, dy, anc] = l || [7, 3.5, 'start']; g += `<text class="nm" x="${dx}" y="${dy}" text-anchor="${anc}">${E.esc(w.short)}<tspan class="sv" dx="4">${yearsSince(w.lastOpened)}</tspan></text>`; }
      o += g + '</g>';
    });
    o += '<g id="lib-brg"></g>';
    svg.innerHTML = `<defs>${defs}</defs>` + o;
  }
  function bearingLine(id) {
    const g = svg.querySelector('#lib-brg'); if (!g) return;
    if (!id || id === center) { g.innerHTML = ''; return; }
    const p = P[id], [ex, ey] = E.polar(CX, CY, R, p.deg), mx = (CX + p.x) / 2, my = (CY + p.y) / 2;
    g.innerHTML = `<line class="pb" x1="${CX}" y1="${CY}" x2="${E.f1(ex)}" y2="${E.f1(ey)}"/><circle class="pf" cx="${E.f1(p.x)}" cy="${E.f1(p.y)}" r="8"/>` +
      `<text class="pt" x="${E.f1(mx + 8)}" y="${E.f1(my - 5)}">${E.fmtBearing(p.deg)} · ${p.dist.toFixed(1)}</text>`;
  }

  // ── the List ──────────────────────────────────────────────────────────────
  function drawList() {
    const C = A.get(center);
    let rows = works.slice();
    if (sort === 'near') rows.sort((a, b) => P[a.id].dist - P[b.id].dist);
    else if (sort === 'acquired') rows.sort((a, b) => a.acquired < b.acquired ? -1 : 1);
    else rows.sort((a, b) => a.authorSort.localeCompare(b.authorSort));
    listEl.innerHTML = '';
    const head = h('div', { class: 'ls-head' },
      h('div', { class: 'caps', text: 'List of the library' }),
      h('p', { class: 'notes', html: `<b>Bearings</b>in the plane of her thirty-eight motifs, whose names stand round the circle where they bear from here. <b>Distance</b>unlikeness to the position, in tenths. <b>Soundings</b>years since a work was last opened. <b>Isobaths</b>from the density of the field, weighted by her marks.` }));
    const sorts = h('div', { class: 'ls-sort ital' }, 'in order: ');
    [['near', 'nearest first'], ['acquired', 'as acquired'], ['author', 'by author']].forEach(([k, t], i) => { sorts.append(h('button', { class: 'lnk' + (sort === k ? ' on' : ''), text: t, onclick: () => { sort = k; drawList(); } }), i < 2 ? ' · ' : ''); });
    head.append(sorts, h('div', { class: 'ls-cols' }, h('span', { text: 'No.' }), h('span', { text: 'Name' }), h('span', { text: 'Brg.' }), h('span', { text: 'Dist.' }), h('span', { text: 'Sdg.' })));
    listEl.append(head);
    const body = h('div', { class: 'ls-body scroll' });
    rows.forEach((w, i) => {
      const p = P[w.id], sel = w.id === selected;
      const row = h('div', { class: 'ls-row' + (sel ? ' sel' : '') + (w.id === center ? ' ctr' : ''), 'data-id': w.id });
      row.append(
        h('span', { class: 'no', text: i + 1 }),
        h('span', { class: 'nm', html: `<b>${E.esc(w.short)}</b><i>${E.esc(w.author)}${w.yearLabel ? ', ' + E.esc(w.yearLabel) : ''}</i>` }),
        h('span', { class: 'bg', text: w.id === center ? '—' : E.fmtBearing(p.deg) }),
        h('span', { class: 'ds', text: w.id === center ? 'here' : p.dist.toFixed(1) }),
        h('span', { class: 'sg', html: E.months(w.acquired) > 190 && false ? '' : `<span class="snd">${yearsSince(w.lastOpened)}</span><span class="q">${({ reading: 'rdg.', rereading: 're.', finished: '', abandoned: 'ab.', reference: 'ref.' })[w.status]}</span>` }),
        h('p', { class: 'hers', html: E.md(w.note) }));
      if (sel) row.append(detail(w));
      listEl.append ? body.append(row) : 0;
    });
    listEl.append(body);
    const selRow = body.querySelector('.sel'); if (selRow) body.scrollTop = Math.max(0, selRow.offsetTop - body.offsetTop - 60);
  }
  function detail(w) {
    const d = h('div', { class: 'ls-detail' });
    d.append(h('div', { class: 'ital', html: `${E.esc(w.edition)}. ${w.pages} pp., ${w.format}. Acquired ${A.formatDate(w.acquired)} ${E.months(w.acquired) > 12 * 16 ? '<span class="snd nb">' + Math.floor(E.months(w.acquired) / 12) + '</span> <span class="q">no bottom: before the archive</span>' : E.snd(w.acquired)}; read ${w.timesRead === 1 ? 'once' : w.timesRead === 0 ? 'never through' : w.timesRead + ' times'}; ${w.annotationCount} of her marks.` }));
    w.passages.slice(0, 2).forEach(p => {
      d.append(h('div', { class: 'ps-loc ital', text: p.loc }), h('p', { class: 'ps plate' + (p.form === 'verse' ? ' verse' : ''), text: p.text.length > 520 ? p.text.slice(0, 500).replace(/\s\S*$/, '') + ' …' : p.text }));
      A.annotationsOn(p.id).filter(a => a.note).slice(0, 2).forEach(a => d.append(h('p', { class: 'hers ann', html: `${E.snd(a.date)} ${E.md(a.note)}` })));
    });
    const verbs = h('div', { class: 'verbs' });
    if (w.anchorTexts.length) verbs.append(h('button', { class: 'verb', html: 'open the plan<kbd>enter</kbd>', onclick: e => { e.stopPropagation(); open(w); } }));
    if (w.id !== center) verbs.append(h('button', { class: 'verb', html: 'take position here<kbd>p</kbd>', onclick: e => { e.stopPropagation(); recentre(w.id); } }));
    d.append(verbs);
    return d;
  }
  function open(w) { FS.go('#reader/' + w.anchorTexts[0]); }

  function select(id, fromList) {
    selected = id;
    svg.querySelectorAll('.stn.sel').forEach(n => n.classList.remove('sel'));
    const g = svg.querySelector(`.stn[data-id="${id}"]`); g && g.classList.add('sel');
    bearingLine(id); drawList(); FS.margins();
  }
  // taking a new position: the whole field swings to lie as it bears from there
  function recentre(id) {
    if (id === center) return;
    const from = P, to = compute(id), t0 = performance.now(), dur = 900;
    center = id; cancelAnimationFrame(anim);
    const tick = now => {
      const t = E.clamp((now - t0) / dur, 0, 1), e = t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      svg.querySelectorAll('.stn').forEach(g => { const a = from[g.dataset.id], b = to[g.dataset.id]; g.setAttribute('transform', `translate(${E.f1(E.lerp(a.x, b.x, e))} ${E.f1(E.lerp(a.y, b.y, e))})`); });
      if (t < 1) anim = requestAnimationFrame(tick); else { P = to; draw(); select(id); cartouche(); FS.relabelRoute(); }
    };
    svg.querySelectorAll('.iso, .tint, #lib-brg > *').forEach(n => n.style.opacity = .15);
    anim = requestAnimationFrame(tick);
  }
  function cartouche() {
    const C = A.get(center);
    cart.innerHTML = '';
    cart.append(
      h('div', { class: 'caps big', text: 'The Index' }),
      h('div', { class: 'ct-sub', html: `of the library of <span class="hand">Ines Varley</span>` }),
      h('div', { class: 'tb-rule' }),
      h('div', { class: 'ital', html: `eighty-nine works, as they bear<br>from <b>${E.esc(C.short)}</b>` }));
    const key = h('div', { class: 'ct-key' });
    [['fix', 'being read'], ['dot', 'read'], ['station', 'reference'], ['wreck', 'abandoned']].forEach(([k, t]) => {
      const sv = k === 'fix' ? '<circle class="s" r="3"/><circle class="d" r=".7"/>' : k === 'dot' ? '<circle class="d" r="1.5"/>' : k === 'station' ? '<path class="s" d="M0 -3.6L3.3 2.2H-3.3Z"/>' : '<path class="s" d="M-4 0H4M-2.2 -2.2V2.2M0 -2.7V2.7M2.2 -2.2V2.2"/>';
      key.append(h('span', { class: 'k', html: `<svg viewBox="-5 -5 10 10" width="11" height="11">${sv}</svg>${t}` }));
    });
    keyEl.innerHTML = ''; keyEl.append(key);
  }
  function fit() {
    const w = root.clientWidth, hgt = root.clientHeight;
    const chartW = Math.min(w - 520, hgt * 1.06);
    root.style.setProperty('--chartw', chartW + 'px');
  }

  const view = {
    init(el) {
      root = el; el.classList.add('lib');
      orderMotifs(); P = compute(center);
      svg = s('svg', { class: 'lib-chart', preserveAspectRatio: 'xMidYMid meet' });
      cart = h('div', { class: 'cartouche' });
      listEl = h('div', { class: 'lib-list' });
      keyEl = h('div', { class: 'cartouche key' });
      el.append(svg, cart, keyEl, listEl);
      svg.addEventListener('mouseover', e => { const g = e.target.closest('.stn'); if (g) { bearingLine(g.dataset.id); const r = listEl.querySelector(`[data-id="${g.dataset.id}"]`); listEl.querySelectorAll('.hot').forEach(n => n.classList.remove('hot')); r && r.classList.add('hot'); g.classList.add('hov'); } });
      svg.addEventListener('mouseout', e => { const g = e.target.closest('.stn'); if (g) { g.classList.remove('hov'); bearingLine(selected); listEl.querySelectorAll('.hot').forEach(n => n.classList.remove('hot')); } });
      svg.addEventListener('click', e => { const g = e.target.closest('.stn'); if (g) select(g.dataset.id); });
      svg.addEventListener('dblclick', e => { const g = e.target.closest('.stn'); if (g) recentre(g.dataset.id); });
      listEl.addEventListener('click', e => { if (e.target.closest('.ls-detail, .ls-head')) return; const r = e.target.closest('.ls-row'); if (r) select(r.dataset.id === selected ? null : r.dataset.id, true); });
      listEl.addEventListener('mouseover', e => { const r = e.target.closest('.ls-row'); if (r) bearingLine(r.dataset.id); });
      listEl.addEventListener('mouseleave', () => bearingLine(selected));
      fit(); draw(); cartouche(); drawList();
    },
    show(arg) {
      fit();
      if (arg && A.get(arg) && A.typeOf(arg) === 'work') { select(arg); }
    },
    resize() { fit(); },
    title() { return `89 works, as they lie from ${A.get(center).short}`; },
    short() { return 'Index · ' + A.get(center).short; },
    pos() { const w = selected && A.get(selected); return w && selected !== center ? `${E.esc(w.short)} bears ${E.fmtBearing(P[selected].deg)}, ${P[selected].dist.toFixed(1)}` : `at ${E.esc(A.get(center).short)}`; },
    key(e) {
      if (e.target && (e.target.isContentEditable || e.target.tagName === 'INPUT') || e.ctrlKey || e.metaKey || e.altKey) return false;
      const rows = [...listEl.querySelectorAll('.ls-row')], i = rows.findIndex(r => r.dataset.id === selected);
      if (e.key === 'ArrowDown' || e.key === 'j') { const r = rows[Math.min(rows.length - 1, i + 1)]; r && select(r.dataset.id); return true; }
      if (e.key === 'ArrowUp' || e.key === 'k') { const r = rows[Math.max(0, i - 1)]; r && select(r.dataset.id); return true; }
      if (e.key === 'Enter' && selected) { const w = A.get(selected); if (w.anchorTexts.length) open(w); else recentre(selected); return true; }
      if (e.key === 'p' && selected) { recentre(selected); return true; }
      if (e.key === 'Escape' && selected) { select(null); return true; }
      return false;
    },
    recentre,
  };
  FS.view('library', view);
  FS.library = view;
})();

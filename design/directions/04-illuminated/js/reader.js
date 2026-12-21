/* Mordant — reader.js
   The impression. A book set in type down the centre line; her readings hang down the right
   margin as vines (one per copy) and carry her notes on boughs; the agents' kept glosses lie
   bitten into the left margin. Nothing is drawn inside the measure but a highlight's wash.
*/
(function () {
  const MX = window.MX, A = MX.A, G = MX.Grow, el = MX.el, esc = MX.esc, $ = MX.$, $$ = MX.$$;
  const R = (MX.Reader = { extra: [], kept: [], only: null, textId: null, maxRead: 0, shootEnd: 0 });
  const ORDER = ['t-moby-dick-42', 't-phaedrus-274', 't-confessions-10', 't-urn-burial-5', 't-inferno-1', 't-circles'];
  const NUM = ['', 'once', 'twice', 'three times', 'four times', 'five times', 'six times'];

  // ---- copies: each reading of a book is a lettered copy with its own pigment -----------------
  function copiesFor(work, annos) {
    const n = Math.max(1, Math.min(work.timesRead || 1, 4)), ds = annos.filter((a) => !a.fresh).map((a) => a.date).sort();
    const cuts = [];
    for (let i = 1; i < ds.length; i++) cuts.push([new Date(ds[i]) - new Date(ds[i - 1]), ds[i]]);
    const splits = cuts.sort((a, b) => b[0] - a[0]).slice(0, n - 1).map((c) => c[1]).sort();
    const copies = [];
    for (let i = 0; i < Math.max(1, Math.min(n, splits.length + 1)); i++) copies.push({ letter: 'ABCD'[i], pig: 'abcd'[i], from: i ? splits[i - 1] : '0', to: splits[i] || '9', years: [] });
    while (copies.length < n) copies.push({ letter: 'ABCD'[copies.length], pig: 'abcd'[copies.length], from: 'x', to: 'x', years: [] });
    if (work.status === 'reading' || work.status === 'rereading') copies.push({ letter: 'ABCDE'[copies.length], pig: 'e', now: true, from: A.meta.today.slice(0, 4), to: '9', years: [+A.meta.today.slice(0, 4)] });
    for (const a of annos) {
      const c = a.fresh ? copies[copies.length - 1] : copies.find((c) => !c.now && a.date >= c.from && a.date < c.to) || copies[0];
      a._copy = c; const y = +a.date.slice(0, 4); if (!c.years.includes(y)) c.years.push(y);
    }
    for (const c of copies) { c.years.sort(); c.span = c.now ? 'now' : !c.years.length ? '' : c.years.length === 1 ? '' + c.years[0] : c.years[0] + '–' + String(c.years[c.years.length - 1]).slice(2); }
    return copies;
  }

  // ---- text → html, with annotation segments ------------------------------------------------
  function unitHTML(text, base, ems, annos) {
    const len = text.length, cut = new Set([0, len]);
    const E = (ems || []).map(([s, e]) => [s - base, e - base]).filter(([s, e]) => e > 0 && s < len);
    const N = annos.map((a) => [a.start - base, a.end - base, a.id]).filter(([s, e]) => e > 0 && s < len);
    for (const [s, e] of E.concat(N)) { cut.add(MX.clamp(s, 0, len)); cut.add(MX.clamp(e, 0, len)); }
    const c = [...cut].sort((x, y) => x - y); let h = '';
    for (let i = 0; i < c.length - 1; i++) {
      const s = c[i], e = c[i + 1], ids = N.filter((n) => n[0] <= s && n[1] >= e).map((n) => n[2]), em = E.some((x) => x[0] <= s && x[1] >= e);
      let t = esc(text.slice(s, e)); if (em) t = '<i>' + t + '</i>';
      h += ids.length ? `<span class="q" data-a="${ids.join(' ')}">${t}</span>` : t;
    }
    return h;
  }
  function blockHTML(b, annos) {
    const mine = annos.filter((a) => a.target === b.id);
    if (b.type === 'stanza') {
      let base = 0, h = '';
      for (const l of b.lines) { h += `<span class="vl" data-u="${b.id}" data-base="${base}"${l.n % 3 === 0 ? ` data-n="${l.n}"` : ''}>${unitHTML(l.text, base, b.em, mine)}</span>`; base += l.text.length + 1; }
      return `<div class="stanza" data-id="${b.id}">${h}</div>`;
    }
    const inner = unitHTML(b.text, 0, b.em, mine);
    if (b.type === 'speech') return `<p class="speech" data-id="${b.id}" data-n="${b.n}"><span class="spk">${esc(b.speaker)}.</span> <span data-u="${b.id}" data-base="0">${inner}</span></p>`;
    return `<p data-id="${b.id}" data-u="${b.id}" data-base="0" data-n="${b.n}">${inner}</p>`;
  }
  function fnHTML(f, annos) {
    const mine = annos.filter((a) => a.target === f.id); let base = 0, h = '';
    f.paragraphs.forEach((p, i) => { h += `<p data-u="${f.id}" data-base="${base}"${i ? '' : ` data-mk="${esc(f.mark)}"`}>${unitHTML(p, base, (f.em && f.em[i] || []).map(([s, e]) => [s + base, e + base]), mine)}</p>`; base += p.length + 2; });
    return `<aside class="fn" data-id="${f.id}">${h}</aside>`;
  }

  /* a DOM Range for [start,end) of a target's text */
  function rangeFor(target, start, end) {
    const units = $$(`[data-u="${target}"]`, R.col); if (!units.length) return null;
    const rg = document.createRange(); let set = 0;
    for (const u of units) {
      const base = +u.dataset.base, w = document.createTreeWalker(u, NodeFilter.SHOW_TEXT); let off = base, nd;
      while ((nd = w.nextNode())) {
        const L = nd.nodeValue.length;
        if (!set && start >= off && start <= off + L) { rg.setStart(nd, start - off); set = 1; }
        if (set === 1 && end >= off && end <= off + L) { rg.setEnd(nd, end - off); return rg; }
        off += L;
      }
    }
    return set ? rg : null;
  }
  function offsetIn(node, off) {
    const u = (node.nodeType === 3 ? node.parentElement : node).closest('[data-u]'); if (!u) return null;
    const w = document.createTreeWalker(u, NodeFilter.SHOW_TEXT); let o = +u.dataset.base, nd;
    while ((nd = w.nextNode())) { if (nd === node) return { target: u.dataset.u, off: o + off }; o += nd.nodeValue.length; }
    return { target: u.dataset.u, off: o };
  }

  // ---- what the agents have left on this text ------------------------------------------------
  function glossesFor(text) {
    const out = [], seen = new Set();
    const short = (s, n) => { const w = s.split(/\s+/); if (w.length <= n) return s; const cut = w.slice(0, n).join(' '); const m = cut.lastIndexOf('. '); return m > cut.length * 0.5 ? cut.slice(0, m + 1) : cut.replace(/[,;:]$/, '') + '…'; };
    for (const s of A.summons) if (s.anchor.ref.startsWith(text.id) && s.surface === 'reader') {
      if (R.kept.find((k) => k.src === s.id)) continue;
      if (MX.Summon && MX.Summon.replaying === s.id) { s.residue.memory.forEach((m) => seen.add(m)); continue; }
      out.push({ id: s.id, agent: s.agent, ref: s.anchor.ref, quote: s.anchor.quote, text: s.residue.gloss.replace(/\s*—\s*\w+\s*$/, ''), date: s.date, crossrefs: s.residue.crossrefs, memory: s.residue.memory });
      s.residue.memory.forEach((m) => seen.add(m));
    }
    for (const ag of A.agents) for (const it of ag.memory.interpretations) if (it.target && it.target.startsWith(text.id + ':') && !seen.has(it.id))
      out.push({ id: it.id, agent: ag.id, ref: it.target, text: short(it.text, 34), title: it.title, date: it.date, conf: it.confidence, memory: [it.id], crossrefs: [] });
    for (const k of R.kept) if (k.textId === text.id) out.push(k);
    return out;
  }

  // ---- render --------------------------------------------------------------------------------
  function render() {
    const t = R.text, w = R.work, annos = R.annos;
    const fnBy = {}; for (const f of t.footnotes || []) fnBy[f.block] = (fnBy[f.block] || []).concat(f);
    let body = '';
    for (const b of t.blocks) { body += blockHTML(b, annos); for (const f of fnBy[b.id] || []) body += fnHTML(f, annos); }
    const others = ORDER.filter((id) => id !== t.id).map((id) => { const o = A.get(id); return `<a data-open="${id}">${esc(o.author.split(' ').pop())}, <i>${esc(o.short || o.title)}</i></a>`; }).join('');
    R.plate.innerHTML = `
      <header class="r-head">
        <a class="r-work" data-go="library"><span class="au">${esc(t.author)}</span><span class="wt">${esc(w.title)}</span><span class="ed">${esc(w.yearLabel)}${t.translator ? ' · tr. ' + esc(t.translator) : ''}<br>read ${NUM[w.timesRead] || w.timesRead + ' times'}${w.status === 'rereading' ? ', and again now' : ''}</span></a>
        <div class="r-title"><div class="lab">${esc(t.label || '')}</div><h1>${esc(t.title)}</h1></div>
      </header>
      <div class="r-col book form-${t.form}">${body}</div>
      <footer class="r-foot"><div class="src">${esc(t.source.name)}${t.source.ebook ? ' ' + t.source.ebook : ''} · ${t.words.toLocaleString()} words · ${annos.length} of her marks here, in ${R.copies.filter((c) => !c.now).length} ${R.copies.filter((c) => !c.now).length === 1 ? 'copy' : 'copies'}</div><nav class="r-others"><span>also on the bench</span>${others}</nav></footer>`;
    R.col = $('.r-col', R.plate);
    // notes (hers) and glosses (theirs) as DOM, placed by layout()
    R.notesEl.innerHTML = ''; R.glossEl.innerHTML = '';
    for (const a of annos) {
      a._el = null; if (!a.note && !(a.links && a.links.length)) continue;
      const links = (a.links || []).map((id) => `<a class="nl" data-follow="${id}">${esc(A.label(id) || id)}</a>`).join('');
      const n = el('div', 'note k-' + a.kind, `<div class="nd"><b style="color:var(--p${a._copy.pig})">${a._copy.letter}</b> ${MX.date(a.date)}${a.kind !== 'note' ? ' · ' + (a.kind === 'crossref' ? 'see' : a.kind) : ''}</div>${a.note ? `<div class="nt">${MX.md(a.note)}</div>` : ''}${links}`);
      n.dataset.a = a.id; a._el = n; R.notesEl.append(n);
    }
    R.glosses = glossesFor(t);
    for (const g of R.glosses) {
      const mem = (g.memory || []).map((m) => `<a data-follow="${m}">${m}</a>`).join(' ');
      const xr = (g.crossrefs || []).map((x) => `<a class="gx" data-follow="${x.to}">${esc(x.label)}</a>`).join('');
      const d = el('div', 'gloss bitten ag-' + g.agent + (g.state ? ' st-' + g.state : ''), `${g.title ? `<div class="gh">${esc(g.title)}</div>` : ''}<div class="gt">${MX.md(g.text)}</div>${xr ? `<div class="gxs">${xr}</div>` : ''}<div class="gs">${MX.agentName[g.agent]} · ${MX.date(g.date)}${g.conf ? ' · ' + g.conf.toFixed(2) : ''}${mem ? ' · kept as ' + mem : ''}</div>${g.contra ? `<div class="contra relief">${esc(g.contra)}</div>` : ''}`);
      d.dataset.g = g.id; g._el = d; R.glossEl.append(d);
    }
    // new discoveries that touch this text: a bud, nothing else
    R.buds = [];
    for (const d of A.discoveries) if (d.status === 'new') for (const n of d.nodes) if (n.ref.startsWith(t.id + ':')) {
      const b = el('button', 'dbud', `<span>${MX.agentName[d.agent]} has grafted something here: <i>${esc(d.title)}</i></span>`); b.dataset.follow = d.id; R.glossEl.append(b); R.buds.push({ d, n, el: b });
    }
  }

  // ---- layout: measure the text, then grow the margins -----------------------------------------
  function layout(o) {
    o = o || {};
    /* never measure a sheet that is still being lifted or laid down: rotated rects would put every
       highlight out of register. Wait for the face to come to rest. */
    const tf = getComputedStyle(R.root).transform;
    if (tf && tf !== 'none' && !/^matrix\(1, 0, 0, 1, 0, 0\)$/.test(tf)) {
      clearTimeout(R.waitT); R.waitT = setTimeout(() => layout(o), 120); return;
    }
    const sr = R.sheet.getBoundingClientRect(), rel = (r) => ({ x0: r.left - sr.left, y0: r.top - sr.top, x1: r.right - sr.left, y1: r.bottom - sr.top });
    const col = rel(R.col.getBoundingClientRect()), plate = rel(R.plate.getBoundingClientRect()), head = rel($('.r-title', R.plate).getBoundingClientRect());
    const W = sr.width, H = plate.y1 + 150; R.sheet.style.height = H + 'px';
    R.geo = { col, plate, W, H };
    const blobs = [], strokes = [], rnd = G.rng(R.text.id), copies = R.copies;
    const noteX = col.x1 + 60, zoneR = plate.x1 - 20, noteW = Math.min(240, zoneR - noteX - 84), stemX = noteX + noteW + 46;
    const ph = (k, y) => y / (78 + k * 11) + k * 1.9;
    const sx = (k, y) => stemX + (k - 2) * 5 + 17 * Math.sin(ph(k, y)) + 7 * Math.sin(y / (33 + k * 4) + k * 0.7);
    const sw = (k, y, base) => base * (0.62 + 0.62 * Math.abs(Math.sin(ph(k, y)))) * (0.9 + 0.2 * G.n1(y * 0.05, k));   // thick on the swing, thin at the crossing
    R.sx = sx; R.sw = sw;

    // where each mark is
    for (const a of R.annos) {
      const lines = [];
      for (const sp of $$(`.q[data-a~="${a.id}"]`, R.col)) for (const cr of sp.getClientRects()) { const r = rel(cr); if (r.x1 - r.x0 < 1) continue; const L = lines.find((l) => Math.abs(l.y0 - r.y0) < 6); if (L) { L.x0 = Math.min(L.x0, r.x0); L.x1 = Math.max(L.x1, r.x1); } else lines.push(r); }
      lines.sort((p, q) => p.y0 - q.y0); a._lines = lines;
      const last = lines[lines.length - 1]; a._y = last ? last.y0 + (last.y1 - last.y0) * 0.6 : 0;
      a._hide = !!(R.only && a._copy.letter !== R.only);
      if (a._el) a._el.classList.toggle('off', a._hide);
      if (a._hide || !last) continue;
      for (const l of lines) blobs.push([(l.x0 + l.x1) / 2, (l.y0 + l.y1) / 2 + 1, Math.max(1, (l.x1 - l.x0) / 2 - 4), 3, 13, 0, 1, a._copy.pig + '~']);
    }
    const shown = R.annos.filter((a) => !a._hide && a._lines.length).sort((p, q) => p._y - q._y);

    // the key to the readings, set in the margin's own column just under the vines' join, never across a stem
    $$('.cp, .cps', R.notesEl).forEach((e) => e.remove());
    const cps = el('div', 'cps'); cps.style.left = noteX + 'px'; cps.style.top = col.y0 - 30 + 'px'; cps.style.width = noteW + 'px'; R.notesEl.append(cps);
    for (const c of copies) { const b = el('button', 'cp' + (R.only === c.letter ? ' on' : ''), `<b style="color:var(--p${c.pig})">${c.letter}</b> ${c.span}`); b.dataset.copy = c.letter; b.title = 'show only copy ' + c.letter; cps.append(b); }
    const cpsB = col.y0 - 30 + cps.offsetHeight;
    // her notes, stacked so they never collide (nor with the key above them)
    let cur = cpsB - 4;
    for (const a of shown) {
      if (a._el) { a._el.style.width = noteW + 'px'; a._el.style.left = noteX + 'px'; const h = a._el.offsetHeight; const top = Math.max(a._y - 4 - h, cur + 24); a._el.style.top = top + 'px'; a._n0 = top; a._n1 = top + h; cur = top + h + 8; }
      else { const top = Math.max(a._y - 2, cur + 8); a._n0 = a._n1 = top; cur = top + 8; }
    }

    // the vines: one per copy, hanging from the head toward the roots
    const yJoin = col.y0 - 34, yBot = plate.y1 - 24, crowns = [];
    R.maxRead = Math.max(R.maxRead, R.scroller.scrollTop + R.scroller.clientHeight * 0.62, col.y0 + 120);
    copies.forEach((c, k) => {
      if (R.only && c.letter !== R.only) return;
      const y1 = c.now ? Math.min(yBot - 60, R.maxRead) : yBot; c.k = k;
      const nC = copies.length, CY = [64, 4, 78, 14, 58, 30][k] || 40;
      const cx = noteX + 8 + (zoneR - 48 - noteX) * (k + 0.5) / nC + (rnd() - 0.5) * 10, cy = head.y0 + 12 + CY + rnd() * 8, dir = cx < stemX ? -1 : 1;
      const jx = sx(k, yJoin), base = c.now ? 2.1 : 3.6;
      // a crozier: every reading begins wound up at the head of the chapter
      strokes.push(G.bez(jx, yJoin, jx + (rnd() - 0.5) * 20, yJoin - 60, cx - dir * 30, cy + 90, cx, cy + 8, sw(k, yJoin, base), base * 0.7, 'earth'));
      const sp = G.spiral(rnd, cx, cy, -Math.PI / 2 + dir * 0.5, 11 + rnd() * 6 + (c.now ? -4 : 0), { dir, turns: 1.7, w0: base * 0.7, w1: 0.6 });
      strokes.push(sp.stroke);
      crowns.push({ c, x: sp.cx, y: sp.cy, dir });
      // the head of each reading burns as hot as it was busy: one tongue per mark made in that copy
      const marks = R.annos.filter((a) => a._copy === c).length, tongues = Math.min(12, 2 + marks), heat = Math.min(1, marks / 7);
      for (let i = 0; i < tongues; i++) {
        const f = i / (tongues - 1), ang = -Math.PI / 2 + (f - 0.5) * 2 * (0.5 + heat * 0.55) + (rnd() - 0.5) * 0.18;
        const len = (c.now ? 26 : 34) + rnd() * 22 + heat * 46 * (1 - Math.abs(f - 0.5)), w = (c.now ? 3 : 4.2) + heat * 2.4;
        const fl = G.flame(rnd, sp.cx + Math.cos(ang) * 13, sp.cy + Math.sin(ang) * 13, ang, len, { w, ink: c.pig, lean: (f - 0.5) * 1.6 + (rnd() - 0.5) * 0.6 });
        strokes.push(fl.stroke);
        const mx = sp.cx + Math.cos(ang) * (13 + len * 0.45), my = sp.cy + Math.sin(ang) * (13 + len * 0.45);
        for (const t of [0.22, 0.5, 0.78]) { const p = G.at(fl.stroke, t); blobs.push([p.x, p.y, 1, 1, (5 + w * 1.25) * (1.15 - t * 0.6), 0, 1, c.pig + (heat > 0.4 ? '+' : '')]); }
        if (rnd() < 0.35 + heat * 0.4) strokes.push(G.ring(fl.tx + Math.cos(ang) * 6, fl.ty + Math.sin(ang) * 6, 1.3 + rnd(), 1, 'earth'));
      }
      for (let i = 0; i < 3 + Math.round(heat * 4); i++) { const a2 = -Math.PI / 2 + (rnd() - 0.5) * 2.4, d2 = 14 + rnd() * (30 + heat * 40); blobs.push([sp.cx + Math.cos(a2) * d2, sp.cy + Math.sin(a2) * d2 * 0.8, 1, 1, 16 + rnd() * 18 + heat * 10, 0, 0.55 + heat * 0.35, c.pig + '-']); }
      blobs.push([sp.cx, sp.cy, 2, 2, 15, 0, 1, c.pig + '+']);
      for (let y = yJoin; y < y1; y += 420) {
        const e = Math.min(y1, y + 420), pts = [];
        for (let yy = y; yy <= e + 0.1; yy += 5) { const t = (yy - yJoin) / (yBot - yJoin); pts.push(sx(k, yy), yy, sw(k, yy, base * (1 - 0.42 * t))); }
        if (pts.length >= 6) strokes.push(G.S(new Float32Array(pts), 'earth'));
      }
      if (c.now) { R.shootEnd = y1; R.shootK = k; return; }
      // sparse leaves down the stem, in the copy's pigment
      for (let y = yJoin + 60 + rnd() * 200; y < yBot - 60; y += 210 + rnd() * 320) {
        const side = rnd() < 0.5 ? -1 : 1, lf = G.leaf(rnd, sx(k, y), y, Math.PI / 2 + side * (0.8 + rnd() * 0.5), 16 + rnd() * 10, { pig: c.pig, w: 1.2 });
        strokes.push(...lf.strokes); blobs.push(...lf.blobs);
      }
      // a finished reading takes root
      const rx = sx(k, yBot);
      G.root(rnd, rx, yBot, Math.PI / 2 + (k - 1.5) * 0.16, 130 + rnd() * 50, 2.2, 2, 'earth', strokes);
      blobs.push([rx + (k - 1.5) * 9, yBot + 54, 3, 16, 20, 0, 0.9, c.pig + '-']);
    });
    R.crowns = crowns;

    // boughs: each mark of hers leaves its vine beside the note, sags under it, and touches the line-end
    for (const a of shown) {
      const c = a._copy, k = c.k, st = [], bl = []; a._strokes = st; a._blobs = bl;
      const ys = a._n1 - (a._el ? 12 : 26), x0 = sx(k, ys), tipX = col.x1 + 14, tipY = a._y + 1, thin = a._el ? 1 : 0.72, sag = 12 + rnd() * 10;
      const over = a._el && tipY < a._n1 + 3;
      const b = over ? G.bez(x0, ys, x0 - 26, ys + 30 + sag, tipX + 8, a._n1 + 22 + sag, tipX, tipY, 3.1 * thin, 0.9, 'earth', { belly: 0.5 })
        : G.bez(x0, ys, x0 - 26, ys + 30 + sag, col.x1 + 96, a._n1 + 12 + sag, tipX, tipY, 3.1 * thin, 0.9, 'earth', { belly: 0.5 });
      st.push(b); bl.push([x0 - 4, ys + 8, 4, 6, 26 + rnd() * 12, 0, 1, c.pig]);                  // colour gathers where a reading marked
      if (a.kind === 'question') { const p = G.at(b, 0.97); const sp = G.spiral(rnd, p.x, p.y, p.ang, 9, { dir: 1, turns: 1.4, w0: 1.3, w1: 0.5 }); st.push(sp.stroke); bl.push([sp.cx, sp.cy, 1, 1, 13, 0, 1, c.pig]); }
      else { const lf = G.leaf(rnd, tipX + 2, tipY, Math.PI + (rnd() - 0.5) * 0.3, 15, { pig: c.pig, w: 1.2, fat: 0.4 }); st.push(...lf.strokes); bl.push(...lf.blobs); }
      if (a._el && !over) for (const t of [0.26 + rnd() * 0.08, 0.5 + rnd() * 0.1]) { const p = G.at(b, t), lf = G.leaf(rnd, p.x, p.y, p.ang - (0.75 + rnd() * 0.5), 17 + rnd() * 9, { pig: c.pig, w: 1.25 }); st.push(...lf.strokes); bl.push(...lf.blobs); }
      if (a.kind === 'objection') for (const t of [0.7, 0.79, 0.88]) { const p = G.at(b, t); st.push(G.line(p.x, p.y, p.x + Math.cos(p.ang + 1.9) * 10, p.y + Math.sin(p.ang + 1.9) * 10, 2, 0.2, 'earth'), G.line(p.x, p.y, p.x + Math.cos(p.ang - 1.9) * 8, p.y + Math.sin(p.ang - 1.9) * 8, 1.8, 0.2, 'earth')); }
      if (a.links && a.links.length) { const p = G.at(b, 0.12), bd = G.bud(rnd, p.x, p.y, p.ang + 1.9, 18, { pig: c.pig + '+' }); st.push(...bd.strokes); bl.push(...bd.blobs); }
      blobs.push(...bl);
      if (!(o.grow && o.grow === a.id)) strokes.push(...st);
    }

    // the bitten margin
    const gW = Math.min(252, col.x0 - plate.x0 - 96), gx1 = col.x0 - 62; let gcur = -1e9; R.ruled = []; R.burn = [];
    const placed = R.glosses.map((g) => { const m = /^(.*?):?(fn\d+|\d+)?$/.exec(g.ref); let y = null; if (g.quote) { const lc = A.locate(g.ref, g.quote), rg = lc && rangeFor(g.ref, lc.start, lc.end); if (rg) { const cr = rg.getClientRects()[0]; if (cr) y = rel(cr).y0; } } if (y === null) { const be = $(`[data-id="${g.ref}"]`, R.col); y = be ? rel(be.getBoundingClientRect()).y0 : col.y0; } g._ay = y + 12; return g; }).sort((p, q) => p._ay - q._ay);
    for (const g of placed) {
      if (R.hideGloss) break;
      const e = g._el; e.style.width = gW + 'px'; e.style.left = gx1 - gW + 'px';
      const h = e.offsetHeight, top = Math.max(g._ay - 22, gcur + 30); e.style.top = top + 'px'; gcur = top + h;
      if (g.state === 'burnished') { for (let i = 0; i < 3; i++) strokes.push(G.line(gx1 - gW + 10 + i * 16, top + h - 6, gx1 - gW + 60 + i * 16, top + 8, 1.1, 0.3, g.agent, { a: 0.5 })); blobs.push([gx1 - gW / 2, top + h / 2, gW / 2 + 6, h / 2 + 6, 14, 0, 0.62, g.agent + '-']); }
      else { blobs.push([gx1 - gW / 2, top + h / 2, gW / 2 + 9, h / 2 + 8, 15, 0, 1, g.agent + '#']); R.burn.push([gx1 - gW + 6, top + 5, gx1 - 6, top + h - 5]); if (g.agent === 'codex') R.ruled.push([gx1 - gW - 12, top - 11, gW + 24, h + 22]); }
      strokes.push(G.bez(gx1 + 13, top + 20, gx1 + 30, top + 22, col.x0 - 34, g._ay + 6, col.x0 - 12, g._ay + 2, 3, 2.2, g.agent, { dot: true, gap: 6.5 }));
      strokes.push(...G.fizz(rnd, gx1 + 20, top - 2, 5, 16, g.agent));
    }
    for (const b of R.buds) {
      const be = $(`[data-id="${b.n.ref}"]`, R.col); if (!be) continue; const br = rel(be.getBoundingClientRect());
      const x = col.x0 - 30, y = br.y0 + 44, bd = G.bud(rnd, x, y + 12, -Math.PI / 2 + 0.25, 17, { ink: b.d.agent, pig: b.d.agent, dot: true });
      strokes.push(...bd.strokes, G.bez(x - 2, y + 40, x - 6, y + 30, x + 3, y + 20, x, y + 12, 1.8, 1.6, b.d.agent, { dot: true, gap: 4 }));
      blobs.push([x + 4, y + 2, 1, 1, 11, 0, 0.9, b.d.agent + '-']);
      b.el.style.left = x - 14 + 'px'; b.el.style.top = y - 10 + 'px';
    }

    // thresholds: the rule over a footnote is grown, not ruled
    for (const fn of $$('.fn', R.col)) { const r = rel(fn.getBoundingClientRect()), fr = G.rng(fn.dataset.id); const td = G.tendril(fr, r.x0 - 2, r.y0 + 1, -0.02, 62, { w0: 1.3, w1: 0.45, wander: 0.012, curl: 0.42, curlAt: 0.7, dir: -1, step: 2 }); strokes.push(td.stroke); const lf = G.leaf(fr, r.x0 + 30, r.y0 + 1, -0.9, 10, { pig: copies[0].pig, w: 0.9 }); strokes.push(...lf.strokes); blobs.push(...lf.blobs); }
    // the interline, when invited: tendrils in the ragged line-ends, thickest where she has been
    R.interStrokes = [];
    if (R.inter) { const it = interline(rel, col, rnd); R.interStrokes = it.strokes; blobs.push(...it.blobs); if (!o.inviting) strokes.push(...it.strokes); }

    R.model = { width: W, height: H, seed: G.hashStr(R.text.id) % 50, burn: R.burn, plates: [plate], calm: [{ x0: col.x0 - 6, y0: col.y0 - 20, x1: col.x1 + 4, y1: col.y1 + 20 }], blobs, strokes, under: ruledUnder };
    R.paper.set(R.model);
    const ov = R.over; ov.style.display = 'none';
  }
  function ruledUnder(ctx, t) {
    if (!R.ruled || !R.ruled.length) return; ctx.save(); ctx.translate(0, -t.y); ctx.strokeStyle = MX.night ? 'rgba(20,14,10,.2)' : 'rgba(240,236,220,.13)'; ctx.lineWidth = 1;
    for (const [x, y, w, h] of R.ruled) { ctx.beginPath(); for (let yy = y + 4.5; yy < y + h - 2; yy += 3) { if (yy < y + 22 || yy > y + h - 22) { ctx.moveTo(x + 5, yy); ctx.lineTo(x + w - 5, yy); } else { ctx.moveTo(x + 5, yy); ctx.lineTo(x + 22, yy); ctx.moveTo(x + w - 22, yy); ctx.lineTo(x + w - 5, yy); } } ctx.stroke(); }
    ctx.restore();
  }

  /* every line of the column as a box: where its words stop is where growth may start */
  function lineBoxes(rel) {
    const out = [];
    for (const e of $$('p, .vl', R.col)) {
      if (e.classList.contains('stanza')) continue; const rg = document.createRange(); rg.selectNodeContents(e);
      const ls = [];
      for (const cr of rg.getClientRects()) { if (cr.width < 1) continue; const r = rel(cr); const L = ls.find((l) => Math.abs(l.y0 - r.y0) < 6); if (L) { L.x0 = Math.min(L.x0, r.x0); L.x1 = Math.max(L.x1, r.x1); } else ls.push(Object.assign(r, { el: e })); }
      ls.sort((a, b) => a.y0 - b.y0); ls.forEach((l, i) => { l.first = i === 0; l.last = i === ls.length - 1; }); out.push(...ls);
    }
    return out;
  }
  function interline(rel, col, rnd0) {
    const rnd = G.rng(R.text.id + '/inter'), strokes = [], blobs = [], lines = lineBoxes(rel);
    const marks = R.annos.filter((a) => !a._hide && a._lines && a._lines.length);
    for (const l of lines) {
      const my = (l.y0 + l.y1) / 2; let heat = 0, own = null;
      for (const a of marks) for (const al of a._lines) { const d = Math.abs((al.y0 + al.y1) / 2 - my); heat += Math.exp(-d / 70); if (d < 6) own = a; }
      const g = (R.glosses || []).find((q) => q._ay !== undefined && Math.abs(q._ay - 12 - l.y0) < 16);
      const room = col.x1 + 26 - l.x1;
      // a tendril in the ragged end of the line
      if (room > 30 && (own || g || rnd() < 0.18 + Math.min(0.7, heat * 0.32))) {
        const len = Math.min(room - 10, 16 + rnd() * 26 + Math.min(34, heat * 16)), y = l.y0 + (l.y1 - l.y0) * 0.58;   // short: a tendril never reaches into the next line's words
        const td = G.tendril(rnd, l.x1 + 7, y, (rnd() - 0.5) * 0.14, len, { w0: own ? 1.9 : 1.4, w1: 0.4, wander: 0.035, curl: 0.3 + rnd() * 0.16, curlAt: 0.66, dir: rnd() < 0.5 ? -1 : 1, ink: g ? g.agent : 'earth', step: 2 });
        if (g) { td.stroke.dot = true; td.stroke.gap = 3.6; }
        strokes.push(td.stroke);
        if (own) { for (const t of [0.3, 0.62]) { const p = G.at(td.stroke, t), lf = G.leaf(rnd, p.x, p.y, (t < 0.5 ? -1 : 1) * (0.6 + rnd() * 0.5), 10 + rnd() * 5, { pig: own._copy.pig, w: 1 }); strokes.push(...lf.strokes); blobs.push(...lf.blobs); } }
        else if (heat > 0.5 && rnd() < 0.45) { const p = G.at(td.stroke, 0.5), lf = G.leaf(rnd, p.x, p.y, -0.7, 9, { pig: marks[Math.floor(rnd() * marks.length)]._copy.pig, w: 0.9 }); strokes.push(...lf.strokes); blobs.push(...lf.blobs); }
        else if (heat > 0.9 && rnd() < 0.5) blobs.push([td.x, td.y, 1, 1, 5 + rnd() * 3, 0, 0.8, marks.length ? marks[Math.floor(rnd() * marks.length)]._copy.pig : 'a']);
        else if (g) blobs.push([td.x, td.y, 1, 1, 6, 0, 0.9, g.agent + '-']);
      }
      // a curl in the indent of a paragraph she has worked in
      if (l.first && heat > 0.6 && l.x0 - col.x0 > 18 && !l.el.closest('.fn')) { const sp = G.spiral(rnd, col.x0 + 4, l.y0 + (l.y1 - l.y0) * 0.6, 0, 5 + rnd() * 2, { dir: -1, turns: 1.3, w0: 1, w1: 0.4 }); strokes.push(sp.stroke); }
    }
    return { strokes: G.bounds(strokes), blobs };
  }
  function invite(on) {
    R.inter = on; document.body.classList.toggle('inter', on);
    if (!on) return layout();
    layout({ inviting: true });
    const st = R.interStrokes;
    MX.anim(1400, (t) => { const { ctx, top, h } = overlay(); G.draw(ctx, st, { ox: 0, oy: top, h, prog: MX.ease(t) }); }).then(() => { if (!R.inter) return; R.model.strokes.push(...st); R.paper.ink(st); R.over.style.display = 'none'; });
  }
  R.invite = invite;

  // ---- the overlay: runners that enter the interline only when invited -------------------------
  function overlay() {
    const ov = R.over, dpr = window.devicePixelRatio || 1, w = R.geo.W, h = R.scroller.clientHeight, top = R.scroller.scrollTop;
    ov.style.display = 'block'; ov.style.top = top + 'px'; ov.style.width = w + 'px'; ov.style.height = h + 'px';
    if (ov.width !== Math.round(w * dpr) || ov.height !== Math.round(h * dpr)) { ov.width = Math.round(w * dpr); ov.height = Math.round(h * dpr); }
    const ctx = ov.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h); return { ctx, top, h };
  }
  function runner(a, prog) {
    if (!a || !a._lines || !a._lines.length) { R.over.style.display = 'none'; return; }
    const { ctx, top, h } = overlay(), st = [], col = R.geo.col, L = a._lines;
    for (let i = L.length - 1; i >= 0; i--) { const l = L[i], y = l.y1 - 1.5, xr = i === L.length - 1 ? col.x1 + 10 : l.x1; st.push(G.bez(xr, y + (i === L.length - 1 ? -3 : 0), xr - 12, y + 2, l.x0 + 20, y + 1.5, l.x0, y, 1.5, 0.7, 'earth')); }
    G.draw(ctx, st, { ox: 0, oy: top, h, prog });
  }
  function setActive(id) {
    if (R.active === id) return; R.active = id;
    $$('.note.on', R.notesEl).forEach((n) => n.classList.remove('on'));
    const a = id && R.annos.find((x) => x.id === id);
    if (a && a._el) a._el.classList.add('on');
    if (a) MX.anim(220, (t) => { if (R.active === id) runner(a, t); }); else R.over.style.display = 'none';
  }

  // ---- selection → a note of hers, or a summons ------------------------------------------------
  function readSelection() {
    const s = window.getSelection(); if (!s || s.isCollapsed || !s.rangeCount) return null;
    const rg = s.getRangeAt(0); if (!R.col.contains(rg.commonAncestorContainer)) return null;
    const a = offsetIn(rg.startContainer, rg.startOffset), b = offsetIn(rg.endContainer, rg.endOffset); if (!a || !b || a.target !== b.target || b.off <= a.off) return null;
    const full = A.textOf(a.target), quote = full.slice(a.off, b.off); if (quote.trim().length < 2) return null;
    const sr = R.sheet.getBoundingClientRect(), rs = Array.from(rg.getClientRects()).filter((r) => r.width > 1), last = rs[rs.length - 1], firstR = rs[0];
    return { target: a.target, start: a.off, end: b.off, quote, y: last.top - sr.top + last.height * 0.6, y0: firstR.top - sr.top };
  }
  function selMarks() {
    const s = readSelection(); R.sel = s; R.selEl.classList.toggle('show', !!s && !R.busy);
    if (!s) return; const c = R.geo.col;
    R.selEl.style.top = s.y - 13 + 'px'; $('.sm-note', R.selEl).style.left = c.x1 + 16 + 'px'; $('.sm-sum', R.selEl).style.left = c.x0 - 16 + 'px';
  }
  function beginNote() {
    const s = R.sel; if (!s) return; R.busy = true; R.selEl.classList.remove('show');
    const c = R.geo.col, n = el('div', 'note editing', `<div class="nd"><b style="color:var(--pe)">${R.copies[R.copies.length - 1].letter}</b> ${MX.date(A.meta.today)}</div><div class="nt" contenteditable="plaintext-only" spellcheck="false"></div><div class="hint">↵ to set it · esc to leave it</div>`);
    n.style.left = c.x1 + 60 + 'px'; n.style.width = Math.min(240, R.geo.plate.x1 - 20 - c.x1 - 144) + 'px'; n.style.top = s.y - 30 + 'px'; R.notesEl.append(n);
    const ed = $('.nt', n); ed.focus();
    const done = (keep) => {
      const text = ed.textContent.trim(); n.remove(); R.busy = false;
      if (!keep || !text) return;
      const a = { id: 'a-x' + (R.extra.length + 1), date: A.meta.today, kind: /\?$/.test(text) ? 'question' : 'note', workId: R.work.id, textId: R.text.id, target: s.target, start: s.start, end: s.end, quote: s.quote, note: text, motifs: [], links: [], fresh: true };
      R.extra.push(a); window.getSelection().removeAllRanges(); reopen({ grow: a.id });
    };
    ed.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); done(true); } else if (e.key === 'Escape') { e.preventDefault(); done(false); } e.stopPropagation(); });
    ed.addEventListener('blur', () => setTimeout(() => n.isConnected && done(true), 80));
  }
  function beginSummon(preset) {
    const s = preset || R.sel; if (!s || !MX.Summon) return; R.selEl.classList.remove('show');
    const c = R.geo.col, p = R.geo.plate;
    MX.Summon.open(Object.assign({ host: R.glossEl, scroller: R.scroller, surface: 'reader', x1: c.x0 - 52, x0: p.x0 + 30, y: s.y0 !== undefined ? s.y0 : s.y, ref: s.target, quote: s.quote, plates: [p], lineTo: { x: c.x0 - 12, y: s.y }, sheetW: R.geo.W,
      onBusy: (b) => { R.busy = b; R.glossEl.classList.toggle('summoning', b); if (b) { R.hideGloss = true; layout({ keepSummon: true }); } else R.hideGloss = false; },
      onResolve: (res) => { if (res.state !== 'left') R.kept.push(Object.assign(res, { textId: R.text.id })); reopen({}); } }, preset || {}));
  }

  // ---- open / reopen ---------------------------------------------------------------------------
  function open(textId, o) {
    o = o || {}; const t = A.get(textId) || A.get(ORDER[0]);
    const fresh = R.textId !== t.id; R.textId = t.id; R.text = t; R.work = A.get(t.workId);
    R.annos = A.annotationsOn(t.id).concat(R.extra.filter((a) => a.textId === t.id));
    R.copies = copiesFor(R.work, R.annos);
    if (fresh) { R.maxRead = 0; R.only = null; }
    render(); if (fresh) R.scroller.scrollTop = 0; layout(o);
  }
  function reopen(o) {
    const st = R.scroller.scrollTop; R.annos = A.annotationsOn(R.text.id).concat(R.extra.filter((a) => a.textId === R.text.id)); R.copies = copiesFor(R.work, R.annos);
    render(); layout(o); R.scroller.scrollTop = st;
    if (o && o.grow) { const a = R.annos.find((x) => x.id === o.grow); if (a && a._strokes) MX.anim(1100, (t) => { const { ctx, top, h } = overlay(); G.draw(ctx, a._strokes, { ox: 0, oy: top, h, prog: MX.ease(t) }); }).then(() => { R.model.strokes.push(...a._strokes); R.paper.ink(a._strokes); R.over.style.display = 'none'; }); }
  }
  function scrollToRef(id, quote, frac) {
    let y = null; const sr = R.sheet.getBoundingClientRect();
    if (quote) { const lc = A.locate(id, quote), rg = lc && rangeFor(id, lc.start, lc.end); if (rg && rg.getClientRects()[0]) y = rg.getClientRects()[0].top - sr.top; }
    if (y === null) { const e = $(`[data-id="${id}"]`, R.col); if (e) y = e.getBoundingClientRect().top - sr.top; }
    if (y !== null) R.scroller.scrollTop = Math.max(0, y - R.scroller.clientHeight * (frac || 0.3));
    return y;
  }
  R.scrollToRef = scrollToRef; R.rangeFor = rangeFor; R.open = open;

  /* the shoot of the present reading lengthens as she reads on */
  function onScroll() {
    if (R.raf) return; R.raf = requestAnimationFrame(() => {
      R.raf = 0; if (R.active) setActive(null);
      if (R.shootK === undefined || !R.geo) return;
      const lim = R.geo.plate.y1 - 84, y = Math.min(lim, R.scroller.scrollTop + R.scroller.clientHeight * 0.62);
      R.maxRead = Math.max(R.maxRead, y);
      if (y > R.shootEnd + 18 && !(R.only && R.only !== R.copies[R.copies.length - 1].letter)) {
        const pts = [], k = R.shootK, y0 = R.shootEnd - 6, span = R.geo.plate.y1 - R.geo.col.y0;
        for (let yy = y0; yy <= y; yy += 5) pts.push(R.sx(k, yy), yy, R.sw(k, yy, 2.1 * (1 - 0.42 * ((yy - R.geo.col.y0) / span))));
        if (pts.length >= 6) { const s = G.S(new Float32Array(pts), 'earth'); R.model.strokes.push(s); R.paper.ink([s]); R.shootEnd = y; }
      }
    });
  }

  // ---- surface -------------------------------------------------------------------------------
  R.init = function (root) {
    R.root = root;
    root.innerHTML = `<div class="r-scroller" tabindex="-1"><div class="r-sheet"><div class="r-plate"></div><div class="r-notes"></div><div class="r-glosses"></div><canvas class="r-over"></canvas>
      <div class="r-sel"><button class="sm-note">note <kbd>↵</kbd></button><button class="sm-sum"><i class="ag-claude"></i><i class="ag-codex"></i><i class="ag-antigravity"></i> summon <kbd>@</kbd></button></div></div></div>`;
    R.scroller = $('.r-scroller', root); R.sheet = $('.r-sheet', root); R.plate = $('.r-plate', root); R.notesEl = $('.r-notes', root); R.glossEl = $('.r-glosses', root); R.over = $('.r-over', root); R.selEl = $('.r-sel', root);
    R.paper = new MX.Paper(R.sheet, { root: R.scroller });
    R.scroller.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('selectionchange', () => { if (MX.cur === 'plate' && document.body.dataset.face === 'reader' && R.geo) { clearTimeout(R.selT); R.selT = setTimeout(selMarks, 120); } });
    root.addEventListener('mouseover', (e) => { const n = e.target.closest('.note[data-a]'), q = e.target.closest('.q'); if (n) setActive(n.dataset.a); else if (q) setActive(q.dataset.a.split(' ').pop()); else if (R.active && !R.pinned) setActive(null); });
    root.addEventListener('click', (e) => {
      const f = e.target.closest('[data-follow]'); if (f) { e.preventDefault(); return MX.follow(f.dataset.follow, { from: R.text.id }); }
      const op = e.target.closest('[data-open]'); if (op) return MX.go('reader', op.dataset.open);
      if (e.target.closest('[data-go]')) return MX.go('library', R.work.id);
      const cp = e.target.closest('.cp'); if (cp) { R.only = R.only === cp.dataset.copy ? null : cp.dataset.copy; return layout(); }
      if (e.target.closest('.sm-note')) return beginNote();
      if (e.target.closest('.sm-sum')) return beginSummon();
    });
    R.selEl.addEventListener('mousedown', (e) => e.preventDefault());
  };
  R.enter = function (param, info) {
    let textId = ORDER[0], ref = null;
    if (param) { const t = A.typeOf(param); if (t === 'text') textId = param; else if (t === 'block' || t === 'footnote') { ref = param; textId = MX.parentOf(param); } }
    else if (R.textId && !info.summon) textId = R.textId;
    const same = R.textId === textId;
    if (info.summon) { textId = 't-moby-dick-42'; if (MX.Summon) MX.Summon.replaying = 's-01'; R.kept = R.kept.filter((k) => k.src !== 's-01'); R.textId = null; }
    if (!same || info.summon || !R.geo) open(textId);
    if (ref) { const y = scrollToRef(ref, info.carry && info.carry.quote); if (info.carry && info.carry.quote) flash(ref, info.carry.quote); }
    if (info.summon) {
      const s = A.get('s-01'), lc = A.locate(s.anchor.ref, s.anchor.quote);
      const go = () => {
        if (!R.geo || getComputedStyle(R.root).transform.replace(/matrix\(1, 0, 0, 1, 0, 0\)/, 'none') !== 'none') return setTimeout(go, 120);
        scrollToRef(s.anchor.ref, s.anchor.quote, 0.2);
        const rg = rangeFor(s.anchor.ref, lc.start, lc.end), sr = R.sheet.getBoundingClientRect(), rs = Array.from(rg.getClientRects()), y0 = rs[0].top - sr.top, y1 = rs[rs.length - 1].top - sr.top + 14;
        beginSummon({ target: s.anchor.ref, start: lc.start, end: lc.end, quote: s.anchor.quote, y: y1, y0, script: s, auto: true });
      };
      setTimeout(go, info.first ? 500 : 950);
    }
    setTimeout(() => R.scroller.focus({ preventScroll: true }), 50);
  };
  /* a passage arrived at from elsewhere is shown once, by a runner under it */
  function flash(ref, quote) {
    const lc = A.locate(ref, quote), rg = lc && rangeFor(ref, lc.start, lc.end); if (!rg) return;
    const sr = R.sheet.getBoundingClientRect(), lines = Array.from(rg.getClientRects()).filter((r) => r.width > 1).map((r) => ({ x0: r.left - sr.left, x1: r.right - sr.left, y0: r.top - sr.top, y1: r.bottom - sr.top }));
    setTimeout(() => MX.anim(700, (t) => runner({ _lines: lines }, MX.ease(t))), 900);
  }
  R.retheme = function () { if (R.model) { R.paper.repaint(); MX.Summon.retheme(); } };
  R.resize = function () { if (R.text) layout(); };
  /* the block being read: the paragraph crossing a line a third of the way down the window */
  R.currentBlock = function () {
    if (!R.scroller || !R.col) return R.textId;
    const sr = R.scroller.getBoundingClientRect(), y = sr.top + sr.height * 0.35;
    let best = null, bd = 1e9;
    for (const b of R.col.querySelectorAll('[data-id]')) { const r = b.getBoundingClientRect(); const d = r.top <= y && r.bottom >= y ? 0 : Math.min(Math.abs(r.top - y), Math.abs(r.bottom - y)); if (d < bd) { bd = d; best = b; } if (d === 0) break; }
    return best ? best.dataset.id : R.textId;
  };
  R.key = function (e, typing) {
    if (MX.Summon.key(e, typing)) return true;
    if (typing) return false;
    if (e.key === 'Enter' && R.sel) { e.preventDefault(); beginNote(); return true; }
    if (e.key === '@' && R.sel) { e.preventDefault(); beginSummon(); return true; }
    if (e.key === 'i' || e.key === 'I') { invite(!R.inter); return true; }
    if ((e.key === 'g' || e.key === 'G') && (R.sel || R.active)) {
      // a passage becomes a node: the marked words lift off the page and go up into the plant
      const s = R.sel, a = !s && R.annos.find((x) => x.id === R.active), target = s ? s.target : a.target;
      const q = $(s ? '.r-col' : `.q[data-a~="${a.id}"]`, R.plate)[0], rg = s ? window.getSelection().getRangeAt(0) : null;
      const box = rg ? (() => { const b = rg.getBoundingClientRect(), d = el('div'); Object.assign(d.style, { position: 'fixed', left: b.left + 'px', top: b.top + 'px', width: b.width + 'px', height: b.height + 'px' }); document.body.append(d); setTimeout(() => d.remove(), 50); return d; })() : q;
      MX.travel(box, 'graph', 'var(--type)'); window.getSelection().removeAllRanges();
      MX.go('graph', target); return true;
    }
    if (e.key === ']' || e.key === '[') { const i = ORDER.indexOf(R.text.id), n = ORDER[(i + (e.key === ']' ? 1 : ORDER.length - 1)) % ORDER.length]; MX.go('reader', n); return true; }
    if (e.key === 'ArrowDown' || e.key === 'j') { R.scroller.scrollBy({ top: 90 }); return true; }
    if (e.key === 'ArrowUp' || e.key === 'k') { R.scroller.scrollBy({ top: -90 }); return true; }
    if (e.key === ' ' ) { e.preventDefault(); R.scroller.scrollBy({ top: (e.shiftKey ? -1 : 1) * R.scroller.clientHeight * 0.82, behavior: 'smooth' }); return true; }
    return false;
  };
})();

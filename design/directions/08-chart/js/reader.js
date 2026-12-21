/* reader.js — Sheet 6, The Plan.
   The plate (the book's words) in the measure; her soundings in the left gutter; her pencil in the right margin;
   reports behind broken rules; discoveries as a knot of swells in the outer margin. */
(function () {
  'use strict';
  const A = FS.A, { h, s } = E;
  const TODAY = A.meta.today;
  let root, scroll, plan, sea, titleEl, textEl, gutter, margin, outer, lines, lead;
  let T = null;              // the text
  let items = [];            // margin items
  let mine = [];             // annotations made in this session
  let live = [];             // summonses made in this session (components)
  let hidden = new Set();    // record summonses replaced by a live demo
  let fracs = [], curPara = 1, pendingScroll = null, raf = 0, selInfo = null;
  const Q = { note: 'n.', crossref: 'x.', objection: 'obj.', question: 'qu.', highlight: '' };

  // ── the text → html, cut at every mark that crosses it ────────────────────
  function renderUnits(units, sep, ranges) {
    const out = []; let off = 0;
    units.forEach(u => {
      const a = off, z = off + u.length;
      const loc = ranges.filter(r => r.end > a && r.start < z).map(r => ({ s: Math.max(r.start, a) - a, e: Math.min(r.end, z) - a, r }));
      const cuts = new Set([0, u.length]); loc.forEach(l => { cuts.add(l.s); cuts.add(l.e); });
      const cs = [...cuts].sort((x, y) => x - y); let html = '';
      for (let i = 0; i < cs.length - 1; i++) {
        const s0 = cs[i], e0 = cs[i + 1], cover = loc.filter(l => l.s <= s0 && l.e >= e0), txt = E.esc(u.slice(s0, e0));
        if (!cover.length) { html += txt; continue; }
        const ids = cover.filter(c => c.r.id).map(c => c.r.id), cls = [...new Set(cover.map(c => c.r.cls).filter(Boolean))].join(' ');
        html += `<span class="${cls}"${ids.length ? ` data-ids="${ids.join(' ')}"` : ''}>${txt}</span>`;
      }
      out.push(html); off = z + sep;
    });
    return out;
  }
  function marksOn(target) {
    const r = [];
    A.annotationsOn(target).concat(mine.filter(m => m.target === target)).forEach(a => r.push({ start: a.start, end: a.end, id: a.id, cls: 'mk mk-' + a.kind }));
    A.summons.filter(x => x.anchor.ref === target && !hidden.has(x.id)).forEach(x => { const l = A.locate(target, x.anchor.quote); if (l) r.push({ start: l.start, end: l.end, id: x.id, cls: 'ul-' + x.agent }); });
    live.filter(c => c.opts.anchor.ref === target && c.state !== 'cancelled' && c.state !== 'struck').forEach(c => r.push({ start: c.opts.anchor.start, end: c.opts.anchor.end, id: c.id, cls: c.agent ? 'ul-' + c.agent : 'ul-pending' }));
    return r;
  }
  function blockHTML(b) {
    const ranges = marksOn(b.id);
    if (b.type === 'stanza') {
      (b.em || []).forEach(e => ranges.push({ start: e[0], end: e[1], cls: 'i' }));
      const rows = renderUnits(b.lines.map(l => l.text), 1, ranges);
      return `<div class="b stanza" data-id="${b.id}" data-n="${b.n}">` + b.lines.map((l, i) => `<div class="vl"${T.form === 'verse' && l.n % 3 === 0 ? ` data-ln="${l.n}"` : ''}>${rows[i]}</div>`).join('') + '</div>';
    }
    (b.em || []).forEach(e => ranges.push({ start: e[0], end: e[1], cls: 'i' }));
    let html = renderUnits([b.text], 0, ranges)[0];
    if (b.fn) html = html.replace(/\*(<\/span>)?$/, '<sup class="fnm">*</sup>$1');
    if (b.type === 'speech') html = `<span class="spk">${b.speaker}.</span> ` + html;
    let out = `<p class="b ${b.type}${/^[“‘"]/.test(b.text) ? ' hang' : ''}" data-id="${b.id}" data-n="${b.n}">${html}</p>`;
    (b.fn || []).forEach(fid => {
      const f = A.get(fid), fr = marksOn(fid); let off = 0;
      f.paragraphs.forEach((p, i) => { ((f.em && f.em[i]) || []).forEach(e => fr.push({ start: off + e[0], end: off + e[1], cls: 'i' })); off += p.length + 2; });
      const ps = renderUnits(f.paragraphs, 2, fr);
      out += `<aside class="b fn" data-id="${fid}">` + ps.map((p, i) => `<p>${i === 0 ? '<sup class="fnm">*</sup>' : ''}${p}</p>`).join('') + '</aside>';
    });
    return out;
  }
  function renderText() { textEl.innerHTML = T.blocks.map(blockHTML).join(''); textEl.dataset.form = T.form; }

  // ── the title block ───────────────────────────────────────────────────────
  function renderTitle() {
    const w = A.get(T.workId), anns = A.annotationsOn(T.id);
    const years = anns.map(a => +a.date.slice(0, 4)), mins = Math.round(T.words / 235);
    const unit = T.form === 'verse' ? `${T.lines} lines in ${T.stanzas} tercets` : T.form === 'dialogue' ? `${T.speeches} speeches` : `${T.paragraphs} paragraphs`;
    titleEl.innerHTML = '';
    titleEl.append(
      h('div', { class: 'tb-work caps', text: w.title }),
      h('div', { class: 'tb-auth ital', html: `${T.author}, ${w.yearLabel}${T.translator ? ' — translated by ' + T.translator : ''}` }),
      h('div', { class: 'tb-rule' }),
      h('div', { class: 'tb-label', text: T.label }),
      h('h1', { class: 'tb-title', text: T.title }),
      h('p', { class: 'notes', html:
        `<b>Plate</b>${T.source.name} no. ${T.source.ebook}. ${unit}${T.footnotes.length ? ', ' + T.footnotes.length + ' notes' : ''}, ${T.words.toLocaleString()} words; about ${mins} minutes.<br>` +
        `<b>Soundings</b>${anns.length} taken, ${Math.min(...years)}–${Math.max(...years)}, in years and months below datum (14 Dec 2026). <i>n.</i> note · <i>x.</i> cross-bearing · <i>obj.</i> objection · <i>qu.</i> question.<br>` +
        `<b>Lights</b>shown in magenta; reports behind a broken rule, unexamined unless stated.` }));
    const others = h('p', { class: 'notes tb-plans', html: '<b>Other plans</b>' });
    A.texts.filter(t => t.id !== T.id).forEach((t, i) => { others.append(h('button', { class: 'lnk', text: `${({ 'Augustine of Hippo': 'Augustine', 'Dante Alighieri': 'Dante', 'Sir Thomas Browne': 'Browne' })[t.author] || t.author.split(' ').pop()}, ${t.short}`, onclick: () => FS.go('#reader/' + t.id) }), i < 4 ? ' · ' : ''); });
    titleEl.append(others);
  }

  // the section along the chapter: each of her marks is a cast of the lead, let down to its depth in years
  function renderSection() {
    const Wd = margin.clientWidth, Hd = 150, padL = 26, padT = 22, w = Wd - padL - 6, depth = 16, hgt = Hd - padT - 26;
    const svg = s('svg', { class: 'section', width: Wd, height: Hd, viewBox: `0 0 ${Wd} ${Hd}` });
    let lens = [], total = 0; const pos = {};
    T.blocks.forEach(b => { const L = A.textOf(b.id).length; pos[b.id] = [total, L]; total += L; (b.fn || []).forEach(f => { const l2 = A.textOf(f).length; pos[f] = [total, l2]; total += l2; }); lens.push(total); });
    const X = c => padL + c / total * w, Y = yrs => padT + yrs / depth * hgt;
    let o = `<line class="surf" x1="${padL}" y1="${padT}" x2="${padL + w}" y2="${padT}"/>`;
    T.blocks.forEach((b, i) => { const x = X(pos[b.id][0]); o += `<line class="tk" x1="${x}" y1="${padT - (b.n % 5 === 0 || b.n === 1 ? 5 : 2.5)}" x2="${x}" y2="${padT}"/>`; if (b.n % 5 === 0 || b.n === 1) o += `<text class="ax" x="${x}" y="${padT - 8}" text-anchor="middle">${T.form === 'verse' ? b.lines[0].n : b.n}</text>`; });
    [5, 10, 15].forEach(y => { o += `<line class="iso" x1="${padL}" y1="${Y(y)}" x2="${padL + w}" y2="${Y(y)}"/><text class="ax" x="${padL - 6}" y="${Y(y) + 3}" text-anchor="end">${y}</text>`; });
    // the bed: the deepest cast in each sounded paragraph; where she has never let down a line there is no bed drawn
    const anns = A.annotationsOn(T.id).concat(mine.filter(m => pos[m.target]));
    const casts = anns.map(a => { const p = pos[a.target]; return { a, x: X(p[0] + (a.start + a.end) / 2), y: Y(E.years(a.date)), blk: a.target }; }).sort((u, v) => u.x - v.x);
    const order = Object.keys(pos), deep = {};
    casts.forEach(c => { if (!deep[c.blk] || c.y > deep[c.blk].y) deep[c.blk] = c; });
    let run = [], last = -9; const beds = [];
    order.forEach((id, i) => { if (deep[id]) { if (i - last > 3 && run.length) { beds.push(run); run = []; } run.push([deep[id].x, deep[id].y]); last = i; } });
    if (run.length) beds.push(run);
    beds.forEach(r => { if (r.length > 1) { o += `<path class="bed" d="${E.curveD(r, .4)}"/>`; E.hachures(E.chaikin(r, false, 2), false, 5, 5, 1).forEach(q => { o += `<line class="hch" x1="${E.f1(q[0])}" y1="${E.f1(q[1])}" x2="${E.f1(q[0] + (q[2] - q[0]) * .35 - 1.6)}" y2="${E.f1(q[1] + 4.5)}"/>`; }); } });
    casts.forEach(c => { o += `<g class="cast" data-id="${c.a.id}"><line x1="${E.f1(c.x)}" y1="${padT}" x2="${E.f1(c.x)}" y2="${E.f1(c.y)}"/><circle cx="${E.f1(c.x)}" cy="${E.f1(c.y)}" r="1.6"/><rect x="${E.f1(c.x - 4)}" y="${padT}" width="8" height="${E.f1(c.y - padT + 4)}" fill="transparent"/></g>`; });
    reportsHere().forEach(r => { const p = pos[r.target]; if (p) o += `<g transform="translate(${E.f1(X(p[0] + p[1] * .5))} ${padT - 1})"><path class="flr" d="M0 -1 C1.5 -2.8 1.4 -5.2 0 -6 C-1.4 -5.2 -1.5 -2.8 0 -1Z" transform="rotate(20)"/></g>`; });
        svg.innerHTML = o;
    svg.addEventListener('click', e => { const g = e.target.closest('.cast'); if (g) jumpTo(g.dataset.id); });
    return svg;
  }
  function reportsHere() {
    const out = [], ids = new Set(T.blocks.map(b => b.id).concat(T.footnotes.map(f => f.id), [T.id]));
    A.agents.forEach(ag => ag.memory.interpretations.forEach(it => { if (ids.has(it.target)) out.push(it); }));
    return out;
  }

  // ── the margin: her pencil, the reports, the residue of past summonses ────
  function buildMargin() {
    margin.innerHTML = ''; outer.innerHTML = ''; items = [];
    const sec = h('figure', { class: 'section-fig', style: { top: (titleEl.offsetTop + 2) + 'px' } }, renderSection(), h('figcaption', { class: 'ital', text: `Section along the ${T.form === 'verse' ? 'canto' : T.form === 'dialogue' ? 'dialogue' : 'chapter'}. Each cast is one of her marks, let down to its depth in years. No bed is drawn where she has not sounded.` })); margin.append(sec);
    const anns = A.annotationsOn(T.id).concat(mine.filter(m => m.textId === T.id));
    anns.forEach(a => {
      if (!a.note && !(a.links && a.links.length) && !a.draft) return;
      const el = h('div', { class: 'note', 'data-id': a.id, 'data-kind': a.kind });
      el.append(h('div', { class: 'note-h', html: `${E.snd(a.date)}${Q[a.kind] ? '<span class="q">' + Q[a.kind] + '</span>' : ''}<span class="dt">${A.formatDate(a.date)}</span>` }));
      if (a.draft) {
        const inp = h('span', { class: 'reply-in hers', contenteditable: 'plaintext-only', spellcheck: 'false', 'data-ph': 'a note, in pencil' });
        inp.addEventListener('keydown', ev => { ev.stopPropagation();
          if (ev.key === 'Enter') { ev.preventDefault(); a.note = inp.textContent.trim(); a.draft = false; if (!a.note) a.kind = 'highlight'; rebuild(); }
          else if (ev.key === 'Escape') { mine = mine.filter(m => m !== a); rebuild(); } });
        el.append(inp); setTimeout(() => inp.focus(), 20);
      } else if (a.note) el.append(h('p', { class: 'hers', html: E.md(a.note) }));
      if (a.links && a.links.length) { const x = h('div', { class: 'xrefs' }); a.links.forEach(id => x.append(FS.brg(id, null, { onGo: travel }))); el.append(x); }
      el.addEventListener('mouseenter', () => hot(a.id, true)); el.addEventListener('mouseleave', () => hot(a.id, false));
      margin.append(el); items.push({ kind: 'note', id: a.id, anchor: a.id, el, date: a.date });
    });
    // past summonses anchored here: their residue stays on the page
    A.summons.filter(x => !hidden.has(x.id) && FS.parentId(x.anchor.ref) === T.id).forEach(x => {
      const c = new FS.Summons({ anchor: x.anchor, agent: x.agent, script: FS.scriptFor(x.anchor.ref, x.anchor.quote, x.agent), date: x.date, state: 'charted', onLayout: askLayout });
      c.id = x.id; margin.append(c.el); items.push({ kind: 'summons', id: x.id, anchor: x.id, el: c.el, date: x.date, agent: x.agent });
    });
    live.forEach(c => { if (c.state === 'cancelled') return; margin.append(c.el); items.push({ kind: 'summons', id: c.id, anchor: c.id, el: c.el, date: TODAY, agent: c.agent, comp: c, live: true }); });
    // standing reports on a block: one collapsed line each
    reportsHere().forEach(it => {
      const L = E.lights[it.agent];
      const el = h('div', { class: 'rep', 'data-agent': it.agent, 'data-id': it.id });
      const head = h('button', { class: 'rep-h', html: `${E.flare()}<span class="grade">Rep. ${it.date.slice(0, 4)}</span><span class="rep-t agent-voice">${E.esc(it.title)}</span><span class="conf">${it.confidence.toFixed(2)}</span>` });
      head.addEventListener('click', () => { el.classList.toggle('open'); layout(); });
      const body = h('div', { class: 'rep-b' }, h('span', { class: 'rule-v' }), h('div', { class: 'light-name', html: `<b>${L.name}</b> · ${L.code} · reported ${A.formatDate(it.date)}` }), h('p', { class: 'agent-voice', html: E.md(it.text) }));
      body.append(h('div', { class: 'xrefs' }, FS.brg(it.id, 'on its own sheet')));
      el.append(head, body); margin.append(el);
      items.push({ kind: 'report', id: it.id, block: it.target, el, date: it.date, agent: it.agent });
    });
    // discoveries with a station in this text: reported ones are a knot of swells; charted ones a fix
    A.discoveries.forEach(d => {
      const nd = d.nodes.find(n => FS.parentId(n.ref) === T.id); if (!nd || d.status === 'dismissed') return;
      const el = h('button', { class: 'swell st-' + d.status, 'data-id': d.id, title: d.thesis });
      if (d.status === 'new') el.innerHTML = knot(d) + `<span class="grade">Rep. ${A.formatDate(d.date).replace(/ \d{4}$/, '')}</span><span class="sw-t">${E.esc(d.title)}</span>`;
      else el.innerHTML = E.sym.fix + `<span class="sw-t">${E.esc(d.title)}</span>` + (d.status === 'contested' ? '<span class="grade firm">P.D.</span>' : '');
      el.addEventListener('click', () => toDiscovery(d, nd));
      outer.append(el); items.push({ kind: 'swell', id: d.id, block: nd.ref, quote: nd.quote, el, outer: true });
    });
  }
  // two families of wavefronts crossing: the only place on the plan where curves cross
  function knot(d) {
    const r0 = E.rng(E.hash(d.id)); let o = '';
    const a = [-14 - r0() * 8, 44 + r0() * 6], b = [74 + r0() * 8, 50 - r0() * 10];
    for (let k = 0; k < 9; k++) { o += `<circle cx="${a[0]}" cy="${a[1]}" r="${22 + k * 6.2}"/><circle cx="${b[0]}" cy="${b[1]}" r="${20 + k * 6.6}"/>`; }
    return `<svg class="knot" width="60" height="60" viewBox="0 0 60 60"><defs><clipPath id="kc-${d.id}"><circle cx="30" cy="30" r="29"/></clipPath></defs><g clip-path="url(#kc-${d.id})">${o}</g></svg>`;
  }

  // ── layout: everything in the margins hangs at the latitude of its words ──
  function anchorY(it) {
    const pr = plan.getBoundingClientRect();
    let node = it.anchor ? textEl.querySelector(`[data-ids~="${it.anchor}"]`) : null, r;
    if (node) r = node.getClientRects()[0];
    else { const b = textEl.querySelector(`[data-id="${it.block || (it.comp && it.comp.opts.anchor.ref)}"]`); if (!b) return null; const rg = document.createRange(); rg.selectNodeContents(b); r = rg.getClientRects()[0] || b.getBoundingClientRect(); }
    return r ? { y: r.top - pr.top, h: r.height, right: r.right - pr.left } : null;
  }
  function layout() {
    if (!T || !root.classList.contains('on')) return;
    const lh = parseFloat(getComputedStyle(textEl).lineHeight) || 32;
    const tr = textEl.getBoundingClientRect(), pr = plan.getBoundingClientRect(), textRight = tr.right - pr.left, mLeft = margin.offsetLeft;
    items.forEach(it => { const a = anchorY(it); it.y = a ? a.y : 0; it.ah = a ? a.h : lh; });
    const order = { summons: 0, note: 1, report: 2 };
    const col = items.filter(i => !i.outer).sort((a, b) => a.y - b.y || (a.live ? -1 : b.live ? 1 : 0) || order[a.kind] - order[b.kind] || (a.date < b.date ? -1 : 1));
    let floor = titleEl.offsetTop + 170, leaders = '';
    col.forEach(it => {
      const want = it.y + (it.kind === 'note' ? -13 : 3);
      const top = Math.max(want, floor);
      it.el.style.top = top + 'px'; it.top = top;
      floor = top + it.el.offsetHeight + (it.kind === 'report' && !it.el.classList.contains('open') ? 5 : 14);
      if (top - want > 10 && top - want < 96) { const y0 = it.y + it.ah * .55, y1 = top + (it.kind === 'note' ? 26 : 12); leaders += `<path class="${it.agent ? 'ld-a' : 'ld'}" d="M${textRight + 10} ${E.f1(y0)}H${textRight + 26}L${mLeft - 16} ${E.f1(y1)}H${mLeft - 5}"/>`; }
    });
    let of = 0;
    items.filter(i => i.outer).sort((a, b) => a.y - b.y).forEach(it => { const top = Math.max(it.y - 4, of); it.el.style.top = top + 'px'; of = top + it.el.offsetHeight + 16; });
    lines.setAttribute('width', plan.scrollWidth); lines.setAttribute('height', plan.scrollHeight);
    lines.innerHTML = leaders;
    drawGutter(lh);
    drawSea();
    measure();
  }
  // ── the sea the plan is printed on ────────────────────────────────────────
  // Left: her soundings ground. Where her marks crowd, the water shoals: two flat tints and dotted isobaths,
  // computed from the latitudes of her marks, lettered with their depth (marks within the fathom). Never under a word:
  // the field is zero from the gutter's numerals to the far side of the margin.
  // The coasts: the chapter departs from one (top left) and arrives at another (bottom right); a ragged shore runs
  // down the outside of the sheet. Land is buff, water-lined, and only ever in the outer edges.
  let seaKey = '';
  function drawSea() {
    const W = plan.clientWidth, H = plan.scrollHeight;
    const anns = A.annotationsOn(T.id).concat(mine.filter(m => m.textId === T.id));
    const key = [T.id, W, H, anns.length, document.documentElement.dataset.cond].join('|'); if (key === seaKey) return; seaKey = key;
    const tl = textEl.offsetLeft, gutR = tl - 64, outerR = outer.offsetLeft + outer.offsetWidth;
    // where she marked, the land comes out to meet the text: a headland at the latitude of each crowd of marks
    const ys = [];
    anns.forEach(a => { const p = anchorY({ anchor: a.id }); if (p) ys.push([p.y + 14, a.kind === 'highlight' ? .6 : 1]); });
    items.filter(i => i.agent).forEach(it => ys.push([it.y + 14, .45]));
    const promo = y => { let v = 0; for (const [yy, w] of ys) { const d = (y - yy) / 80; if (d > -4 && d < 4) v += w * Math.exp(-d * d / 2); } return Math.min(1.25, v); };
    const reach = Math.max(60, Math.min(gutR - 80, 440));
    let o = '';
    const nz = E.noise(E.hash(T.id)), Hh = H;
    const tb = titleEl.offsetTop + titleEl.offsetHeight, tlx = Math.min(gutR - 40, tl - 90);
    const land = (x, y) => {
      const lx = Math.max(28 + (nz(3.1, y / 300) - .56) * 190, 20 + promo(y) * (reach - 20));
      const left = (lx - x) / 42, right = (x - (W - 20 - (nz(7.7, y / 260) - .6) * 170)) / 42;
      const top = 1 - Math.hypot(x / tlx, y / Math.max(160, tb * .55)), bot = 1.1 - Math.hypot((W - x) / 280, (Hh - y) / 200);
      const clear = 3 * E.clamp((x - tlx + 40) / 50, 0, 1) * E.clamp((W - 190 - x) / 50, 0, 1);                // the words lie on open water
      return Math.max(left, right, top, bot) - clear + (nz(x / 80, y / 80) - .5) * 1.1 + (nz(x / 22 + 5, y / 22, 2) - .5) * .4;
    };
    o += '<g class="coastg">' + E.coast(W, H, land, { cell: 6, seed: E.hash(T.id), tints: [-1.05, -.5], lines: 2 }) + '</g>';
    sea.setAttribute('width', W); sea.setAttribute('height', H); sea.setAttribute('viewBox', `0 0 ${W} ${H}`);
    sea.innerHTML = o;
  }
  function drawGutter(lh) {
    gutter.innerHTML = '';
    const rows = new Map();
    const put = (y, html, sortKey, id) => { const k = Math.round(y / 4); let r = null; for (const [kk, v] of rows) if (Math.abs(kk - k) <= 2) { r = v; break; } if (!r) { r = { y, cells: [] }; rows.set(k, r); } r.cells.push({ html, sortKey, id }); };
    const anns = A.annotationsOn(T.id).concat(mine.filter(m => m.textId === T.id));
    anns.forEach(a => { const p = anchorY({ anchor: a.id }); if (!p) return; put(p.y, `<button class="sd" data-id="${a.id}">${E.snd(a.date)}${Q[a.kind] ? `<span class="q">${Q[a.kind]}</span>` : ''}</button>`, 'b' + a.date, a.id); });
    items.filter(i => i.agent).forEach(it => { const struck = it.comp && it.comp.state === 'struck'; put(it.y, `<button class="sd fl" data-id="${it.id}" data-agent="${it.agent}">${E.flare(struck ? 'struck' : '')}</button>`, 'a' + it.date, it.id); });
    for (const r of rows.values()) {
      r.cells.sort((a, b) => a.sortKey < b.sortKey ? -1 : 1);
      const row = h('div', { class: 'grow', style: { top: r.y + 'px', height: lh + 'px' }, html: r.cells.map(c => c.html).join('') });
      gutter.append(row);
    }
  }
  function hot(id, on) {
    textEl.querySelectorAll(`[data-ids~="${id}"]`).forEach(n => n.classList.toggle('hot', on));
    const g = gutter.querySelector(`[data-id="${id}"]`); g && g.classList.toggle('hot', on);
    const n = margin.querySelector(`[data-id="${id}"]`); n && n.classList.toggle('hot', on);
  }
  function jumpTo(id) {
    const node = textEl.querySelector(`[data-ids~="${id}"]`) || textEl.querySelector(`[data-id="${id}"]`); if (!node) return;
    const r = node.getBoundingClientRect(), sr = scroll.getBoundingClientRect();
    scroll.scrollTo({ top: scroll.scrollTop + r.top - sr.top - sr.height * .32, behavior: 'smooth' });
    hot(id, true); setTimeout(() => hot(id, false), 1600);
  }
  let askLay = 0;
  function askLayout() { cancelAnimationFrame(askLay); askLay = requestAnimationFrame(layout); }
  function rebuild() { const st = scroll.scrollTop; renderText(); buildMargin(); layout(); scroll.scrollTop = st; FS.margins(); }

  // ── the graduated neat line: the chapter to scale, and where she is in it ─
  function measure() {
    const total = plan.scrollHeight, bl = [...textEl.querySelectorAll('.b:not(.fn)')];
    fracs = bl.map(b => b.offsetTop / total);
    onScroll(true);
  }
  function onScroll(force) {
    const total = scroll.scrollHeight, a = scroll.scrollTop / total, z = (scroll.scrollTop + scroll.clientHeight) / total;
    const mid = (scroll.scrollTop + scroll.clientHeight * .35) / total;
    let p = 1; for (let i = 0; i < fracs.length; i++) if (fracs[i] <= mid) p = i + 1;
    const moved = p !== curPara; curPara = p;
    here = [a, z];
    if (FS.cur && FS.cur.id === 'reader') { FS.border(); if (moved || force) { document.getElementById('mg-pos').innerHTML = view.pos(); } }
  }
  let here = [0, 1];

  // ── selection: the lead ───────────────────────────────────────────────────
  function readSelection() {
    const sel = getSelection(); if (!sel.rangeCount || sel.isCollapsed) return null;
    const rg = sel.getRangeAt(0); if (!textEl.contains(rg.commonAncestorContainer)) return null;
    const node = rg.startContainer.nodeType === 1 ? rg.startContainer : rg.startContainer.parentElement;
    const blk = node.closest('.b'); if (!blk) return null;
    const quote = sel.toString().replace(/\s+/g, ' ').trim(); if (quote.length < 2) return null;
    const ref = blk.dataset.id, full = A.textOf(ref);
    // offset of the selection inside its block, counted on the text and not on the markup
    const pre = document.createRange(); pre.selectNodeContents(blk); pre.setEnd(rg.startContainer, rg.startOffset);
    let guess = pre.toString().length - (blk.classList.contains('fn') ? 1 : 0) - (blk.querySelector('.spk') ? blk.querySelector('.spk').textContent.length + 1 : 0);
    let start = full.indexOf(quote, Math.max(0, guess - 6)); if (start < 0 || start > guess + 8) start = full.indexOf(quote);
    if (start < 0) return null;
    return { ref, quote, start, end: start + quote.length, rect: rg.getBoundingClientRect(), rects: rg.getClientRects() };
  }
  function showLead() {
    selInfo = readSelection();
    if (!selInfo) { lead.hidden = true; return; }
    const pr = plan.getBoundingClientRect(), r = selInfo.rects[0] || selInfo.rect;
    lead.hidden = false;
    lead.style.left = Math.max(textEl.offsetLeft, r.left - pr.left) + 'px';
    lead.style.top = (r.top - pr.top - 34) + 'px';
  }
  function newAnnotation(kind, draft) {
    if (!selInfo) return;
    const a = { id: 'a-new-' + (mine.length + 1), date: TODAY, kind, workId: T.workId, textId: T.id, target: selInfo.ref, targetType: 'block', quote: selInfo.quote, start: selInfo.start, end: selInfo.end, note: '', motifs: [], links: [], draft: !!draft };
    mine.push(a); getSelection().removeAllRanges(); lead.hidden = true; selInfo = null; rebuild();
  }
  function showLight(preset, anchor) {
    const an = anchor || selInfo; if (!an) return null;
    const pr0 = an.rect || null;
    const c = new FS.Summons({ anchor: { ref: an.ref, quote: an.quote, start: an.start, end: an.end }, surface: 'reader', onLayout: askLayout,
      onState: (st, agent, comp) => {
        textEl.querySelectorAll(`[data-ids~="${comp.id}"]`).forEach(n => { n.className = n.className.replace(/ul-\w+/g, '').trim() + ' ' + (st === 'struck' || st === 'cancelled' ? '' : agent ? 'ul-' + agent : 'ul-pending'); });
        const it = items.find(i => i.id === comp.id); if (it) it.agent = agent;
        if (st === 'cancelled') { live = live.filter(x => x !== comp); rebuild(); } else askLayout();
        // a report never arrives below the fold: the sheet is brought round to it
        if (st === 'reporting' || st === 'reported') requestAnimationFrame(() => FS.bringIntoView(comp.el, scroll));
      } });
    c.id = 'live-' + (live.length + 1) + '-' + Date.now() % 10000;
    live.push(c); getSelection().removeAllRanges(); lead.hidden = true; selInfo = null;
    rebuild();
    c.openAsk(preset);
    // a pencil line is ruled from the words to the margin
    requestAnimationFrame(() => { const er = c.el.getBoundingClientRect(); if (pr0) FS.fly.rule([pr0.right + 2, pr0.bottom - 4], [er.left - 4, er.top + 12], 'pencil', 380, 1300); });
    return c;
  }

  // ── transitions ───────────────────────────────────────────────────────────
  // taking a bearing from a note: a pencil line is ruled toward the sheet it lies on, then the sheet slides that way
  function travel(id, fromEl) {
    const r = fromEl.getBoundingClientRect(), deg = FS.bearingTo(id), cx = r.left + 6, cy = r.top + r.height / 2;
    const [x, y] = E.polar(cx, cy, 2200, deg);
    FS.fly.rule([cx, cy], [x, y], 'pencil', 420, 700);
    setTimeout(() => FS.course(id), 260);
  }
  // the match cut: her words hold their place while the sheet changes under them
  function toDiscovery(d, nd) {
    const span = [...textEl.querySelectorAll('span')].find(x => x.textContent.includes(nd.quote.slice(0, 18)));
    const blk = textEl.querySelector(`[data-id="${nd.ref}"]`);
    let rect = null;
    if (blk) { const rg = document.createRange(), tw = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT); let n, acc = 0, full = blk.textContent, at = full.indexOf(nd.quote), sN, sO, eN, eO;
      while ((n = tw.nextNode())) { const L = n.nodeValue.length; if (sN == null && at < acc + L) { sN = n; sO = at - acc; } if (at + nd.quote.length <= acc + L) { eN = n; eO = at + nd.quote.length - acc; break; } acc += L; }
      if (sN && eN && at >= 0) { rg.setStart(sN, sO); rg.setEnd(eN, eO); rect = rg.getClientRects()[0]; } }
    FS.matchCut = rect ? { ref: nd.ref, quote: nd.quote, rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height }, face: 'plate' } : null;
    FS.go('#discovery/' + d.id);
  }

  // a passage becomes a sounding: the words hold their place, the sheet slides to the General Chart, and they go down to their node
  function toChart() {
    if (!selInfo) return;
    const r = selInfo.rect;
    FS.matchCut = { ref: selInfo.ref, quote: selInfo.quote, rect: { left: r.left, top: r.top, width: Math.max(r.width, 200), height: r.height }, face: 'plate' };
    getSelection().removeAllRanges(); lead.hidden = true;
    const id = selInfo.ref; selInfo = null;
    FS.go('#graph/' + id);
  }

  // ── the demonstration route: a summons in progress ────────────────────────
  function demo(done) {
    const x = A.get('s-01');
    live.forEach(c => { clearTimeout(c.timer); c.state = 'cancelled'; }); live = [];
    hidden = new Set(['s-01']);
    renderText(); buildMargin(); layout();
    const loc = A.locate(x.anchor.ref, x.anchor.quote);
    const fn = textEl.querySelector(`[data-id="${x.anchor.ref}"]`);
    scroll.scrollTop = fn.offsetTop - 96;
    const c = showLight(x.prompt, { ref: x.anchor.ref, quote: x.anchor.quote, start: loc.start, end: loc.end });
    c.script = FS.scriptFor(x.anchor.ref, x.anchor.quote, 'claude');
    c.agent = 'claude'; c.el.dataset.agent = 'claude';
    c.submit(x.prompt, { wait: 350, startWords: done ? 0 : 88, playFollowups: true });
    if (done) c.finishNow();
    FS.demoSummons = c;
  }

  // ── load a text ───────────────────────────────────────────────────────────
  function load(id, opts) {
    const t = A.get(id); if (!t) return;
    if (T && T.id === id && !(opts && opts.force)) return;
    T = t; live.forEach(c => clearTimeout(c.timer)); live = []; hidden = new Set();
    renderTitle(); renderText(); buildMargin();
    scroll.scrollTop = 0;
    layout();
  }

  const view = {
    init(el) {
      root = el;
      scroll = h('div', { class: 'scroll' });
      plan = h('div', { class: 'plan reader' });
      plan.append(
        sea = s('svg', { class: 'sea', 'aria-hidden': 'true' }),
        titleEl = h('header', { class: 'title-block' }),
        gutter = h('div', { class: 'gutter' }),
        textEl = h('article', { class: 'text plate' }),
        margin = h('aside', { class: 'margin' }),
        outer = h('aside', { class: 'outer' }),
        lines = s('svg', { class: 'leaders' }),
        lead = h('div', { class: 'lead', hidden: '' }),
        h('footer', { class: 'colophon ital', html: 'Here the plan ends.' }));
      lead.append(
        h('button', { html: 'underline<kbd>u</kbd>', onmousedown: e => { e.preventDefault(); newAnnotation('highlight'); } }),
        h('button', { html: 'sound<kbd>s</kbd>', onmousedown: e => { e.preventDefault(); newAnnotation('note', true); } }),
        h('button', { html: 'show a light<kbd>@</kbd>', onmousedown: e => { e.preventDefault(); showLight('@'); } }),
        h('button', { html: 'find on the chart<kbd>k</kbd>', onmousedown: e => { e.preventDefault(); toChart(); } }));
      scroll.append(plan); el.append(scroll);
      scroll.addEventListener('scroll', () => { FS.quiet(); lead.hidden = true; cancelAnimationFrame(raf); raf = requestAnimationFrame(() => onScroll()); }, { passive: true });
      document.addEventListener('selectionchange', () => { if (FS.cur === view) { clearTimeout(view._st); view._st = setTimeout(showLead, 120); } });
      gutter.addEventListener('click', e => { const b = e.target.closest('.sd'); if (!b) return; const it = items.find(i => i.id === b.dataset.id); if (it) { if (it.kind === 'report') { it.el.classList.add('open'); layout(); } it.el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } hot(b.dataset.id, true); setTimeout(() => hot(b.dataset.id, false), 1500); });
      gutter.addEventListener('mouseover', e => { const b = e.target.closest('.sd'); if (b) hot(b.dataset.id, true); });
      gutter.addEventListener('mouseout', e => { const b = e.target.closest('.sd'); if (b) hot(b.dataset.id, false); });
    },
    show(arg) {
      const parts = (arg || '').split('/');
      if (parts[0] === 'summon') { load('t-moby-dick-42', { force: true }); requestAnimationFrame(() => demo(parts[1] === 'done')); return; }
      const id = parts[0] || (T ? T.id : 't-moby-dick-42');
      const en = A.entry(id), tid = en && en.type === 'text' ? id : en && en.parent && A.typeOf(en.parent) === 'text' ? en.parent : 't-moby-dick-42';
      const wasDemo = hidden.size > 0;
      load(tid, { force: wasDemo });
      layout();
      if (en && en.type !== 'text') requestAnimationFrame(() => { const b = textEl.querySelector(`[data-id="${id}"]`); if (b) scroll.scrollTop = b.offsetTop - scroll.clientHeight * .3; });
    },
    settled() { layout(); },
    recolor() { requestAnimationFrame(layout); },
    resize() { if (T) { buildMargin(); layout(); } },
    title() { return T ? `${A.get(T.workId).short}, ${T.short}` : 'reader'; },
    short() { return T ? `${A.get(T.workId).short} ${T.short.replace(/^.*?(\d|[IVX]+$|[IVX]+,)/, '$1')}` : 'The Plan'; },
    pos() { if (!T) return ''; const n = T.blocks.length, unit = T.form === 'verse' ? 'tercet' : T.form === 'dialogue' ? 'speech' : '¶'; return `${unit} ${curPara} of ${n} · ${Math.round(here[1] * 100)}%`; },
    border() {
      if (!T || !fracs.length) return {};
      const div = [0].concat(fracs.slice(1), [1]);
      const labels = fracs.map((f, i) => ({ at: f, text: (i + 1) % 5 === 0 ? String(T.form === 'verse' ? T.blocks[i].lines[0].n : i + 1) : null })).filter(l => l.text);
      return { left: { div, labels, here } };
    },
    key(e) {
      const lv = live.find(c => c.state === 'reported' || c.state === 'reporting');
      if (lv && lv.key(e)) return true;
      if (e.target && (e.target.isContentEditable || e.target.tagName === 'INPUT')) return false;
      if (e.ctrlKey || e.metaKey || e.altKey) return false;
      if (selInfo && !lead.hidden) {
        if (e.key === 'u') { newAnnotation('highlight'); return true; }
        if (e.key === 's') { newAnnotation('note', true); return true; }
        if (e.key === '@') { showLight('@'); return true; }
        if (e.key === 'k') { toChart(); return true; }
      }
      if (e.key === 'm') { plan.classList.toggle('no-margin'); layout(); return true; }
      if (e.key === ']' || e.key === '[') {
        const ys = [...gutter.querySelectorAll('.grow')].map(r => parseFloat(r.style.top)).sort((a, b) => a - b), cur = scroll.scrollTop + scroll.clientHeight * .32;
        const t = e.key === ']' ? ys.find(y => y > cur + 8) : ys.reverse().find(y => y < cur - 8);
        if (t != null) scroll.scrollTo({ top: t - scroll.clientHeight * .32, behavior: 'smooth' });
        return true;
      }
      return false;
    },
  };
  FS.view('reader', view);
  FS.reader = { layout, jumpTo, at: () => { if (!T) return null; const bl = [...textEl.querySelectorAll('.b:not(.fn)')], b = bl[curPara - 1]; return { text: T.id, block: b && b.dataset.id }; } };
})();

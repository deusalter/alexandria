/* Zwischenraum — the Tafel: a bounded board of black cloth, prints pinned to it, no lines.
   Distance, alignment and scale are the stored claims. The gap is addressable (chalk an interval note
   into it). Every re-pinning is kept as a dated plate state. Discoveries are panels an agent pinned. */
(function () {
  'use strict';
  const Z = window.Z, A = Z.A, h = Z.h, esc = Z.esc;
  const BW = 200, BH = 150;                              // the board, in centimetres
  const TODAY = A.meta.today;
  Z.density = Z.density || ((c) => { let s = '<span class="dens" title="density ' + c.toFixed(2) + '">'; for (let i = 0; i < 7; i++) s += `<i class="${i < Math.round(c * 7) ? 'on' : ''}"></i>`; return s + '</span>'; });

  /* ---------- small prints used off the board ---------- */
  Z.provClass = (id) => { const p = A.provenanceOf(id); return p === 'book' ? 'matted book' : p === 'correspondent' ? 'bare letter corr' : (p === 'human' ? 'bare ines' : 'neg ' + p); };
  Z.mini = (id, label) => {
    const t = A.typeOf(id); let text = A.textOf(id) || '';
    if (t === 'annotation') { const a = A.get(id); text = a.note || a.quote; }
    return h('a.mini.print.' + Z.provClass(id).split(' ').join('.'), { title: Z.label(id) }, h('.sheet', h('.tiny', text.slice(0, 260))), h('span.cap.furn', label || Z.label(id)));
  };

  /* ---------- the text around a quote, for a photographed page-fragment ---------- */
  function context(ref, quote) {
    const t = A.typeOf(ref); let body = '';
    const q = quote.replace(/\*/g, '');
    if (t === 'chapter') { const c = A.get(ref), ps = (c.text || c.opening || []).map((p) => p.replace(/\*/g, '')); const i = ps.findIndex((p) => p.includes(q)); body = i < 0 ? q : [ps[i - 1], ps[i], ps[i + 1]].filter(Boolean).join(' '); }
    else if (t === 'work') body = A.get(ref).note;
    else body = (A.textOf(ref) || q).replace(/\*/g, '').replace(/\n+/g, ' ');
    let i = body.indexOf(q); if (i < 0) { body = q; i = 0; }
    return { before: body.slice(Math.max(0, i - 420), i), quote: q, after: body.slice(i + q.length, i + q.length + 420) };
  }

  /* ---------- a print ---------- */
  /* spec: { key, ref, form: detail|enlarge|plate|slip, quote, words, plate:[kind,opts], n, own, w, h, fs } (cm) */
  function makePrint(spec) {
    const cls = spec.cls || (spec.ref ? Z.provClass(spec.ref) : 'matted book'); if (spec.form === 'slip') spec.own = true;
    const el = h('figure.print.pp.' + cls.split(' ').join('.') + '.f-' + spec.form, { data: { key: spec.key, ref: spec.ref || '' } });
    const sheet = h('.sheet'); el.append(sheet);
    if (spec.form === 'detail') {
      const c = context(spec.ref, spec.quote);
      sheet.innerHTML = `<span class="vh">${esc(c.quote)}</span>`;
      const kind = cls.includes('letter') ? 'corr' : cls.includes('matted') || cls.includes('book') ? 'book' : 'ines';
      spec._render = (u) => { sheet.querySelectorAll('canvas').forEach((x) => x.remove()); const w = sheet.clientWidth, hh = sheet.clientHeight; if (!w || !hh) return; const cv = Z.plates.fragment({ kind, before: c.before, quote: c.quote, after: c.after, w, h: hh, fs: Math.round(u * (spec.fs || 2.3) * (kind === 'ines' ? 1.04 : kind === 'corr' ? 0.9 : 1) * 4) / 4, dpr: Math.min(2, (window.devicePixelRatio || 1)) * (Z.zoom || 1) }); cv.style.width = '100%'; cv.style.height = '100%'; sheet.prepend(cv); };
      if (cls.includes('letter')) sheet.append(h('.crease'));
    } else if (spec.form === 'enlarge') {
      sheet.innerHTML = `<span class="vh">${esc(spec.words)}</span>`;
      spec._render = (u) => { sheet.querySelectorAll('canvas').forEach((x) => x.remove()); const w = sheet.clientWidth, hh = sheet.clientHeight; if (!w || !hh) return; const f = spec.fs || 14; const cv = Z.plates.enlarge({ word: spec.words, w, h: hh, fs: f * u, dx: (spec.dx || -2) * u, dy: ((spec.dy || -3) + f * 0.98) * u, face: cls.includes('ines') ? '"Alegreya"' : '"Brygada 1918"', dpr: Math.min(2, (window.devicePixelRatio || 1)) * (Z.zoom || 1) }); cv.style.width = '100%'; cv.style.height = '100%'; sheet.prepend(cv); };
    } else if (spec.form === 'plate') {
      spec._plate = () => { sheet.querySelectorAll('canvas').forEach((c) => c.remove()); const c = Z.plates.get(spec.plate[0], spec.plate[1], Math.round(spec.w * 6), Math.round(spec.h * 6)); c.style.width = '100%'; c.style.height = '100%'; sheet.prepend(c); };
      spec._plate();
    } else if (spec.form === 'slip') {
      sheet.innerHTML = `<div class="sliptxt">${spec.d ? `<span class="d">${esc(spec.d)}</span>` : ''}${Z.md(spec.text)}</div>`;
    }
    /* pins and the numbering slip */
    if (!spec.nopin) { el.append(h('.pinhead.p1')); if (spec.w > 44) { el.append(h('.pinhead.p2')); el.classList.add('two'); } }
    const lab = spec.label != null ? spec.label : spec.n;
    if (lab != null) el.append(h('.numslip' + (spec.own ? '.own' : '') + (spec.of || spec.sub ? '.sub' : ''), String(lab)));
    return el;
  }

  /* ---------- how an agent pins: an even, orderly arrangement (which is itself a tell) ---------- */
  const TEMPLATES = {
    3: [[22, 46], [116, 14], [126, 92]],
    4: [[68, 52], [14, 13], [140, 18], [134, 104]],
    5: [[70, 53], [16, 13], [138, 13], [16, 106], [140, 104]],
    6: [[72, 57], [12, 12], [148, 10], [10, 100], [152, 102], [80, 8]],
  };
  const SIZES = [[60, 40], [46, 30], [46, 30], [42, 28], [42, 28], [40, 24]];
  /* the nearest free place on the cloth for a w × h print, keeping an interval round everything */
  function freeSpot(prints, w, hh, px, py, pad) {
    pad = pad == null ? 5 : pad; let best = null, bd = 1e9;
    for (let y = 8; y <= BH - hh - 8; y += 2) for (let x = 6; x <= BW - w - 6; x += 2) {
      if (prints.some((p) => x < p.x + p.w + pad && x + w + pad > p.x && y < p.y + p.h + pad && y + hh + pad > p.y)) continue;
      const dd = Math.hypot(x - px, y - py); if (dd < bd) { bd = dd; best = [x, y]; }
    }
    return best || [Z.clamp(px, 6, BW - w - 6), Z.clamp(py, 8, BH - hh - 8)];
  }
  function autoPrints(d) {
    const r = Z.rng(d.id), n = Z.clamp(d.nodes.length, 3, 6), tpl = TEMPLATES[n], mirror = r() < 0.5, out = [];
    const seen = new Set();
    d.nodes.slice(0, 6).forEach((nd, i) => {
      let [w, hh] = SIZES[i]; const long = nd.quote.length > 90; if (long) { w += 6; hh += 5; }
      let [x, y] = tpl[i]; x += (r() - 0.5) * 7; y += (r() - 0.5) * 6; if (mirror) x = BW - x - w;
      const key = 'p' + (i + 1); if (seen.has(nd.ref + nd.quote)) return; seen.add(nd.ref + nd.quote);
      out.push({ key, ref: nd.ref, form: 'detail', quote: nd.quote, n: i + 1, x: Z.clamp(x, 6, BW - w - 6), y: Z.clamp(y, 8, BH - hh - 8), w, h: hh, fs: i === 0 ? 2.65 : 2.2, role: nd.role });
    });
    /* one enlargement: a few words of the first quote blown up until the grain shows */
    const first = d.nodes[0], words = first.quote.replace(/[“”".,;:*?!]/g, '').split(/\s+/).filter((w) => w.length > 3), big = words.sort((a, b) => b.length - a.length)[0] || 'white';
    const p1 = out[0], ex = mirror ? p1.x + p1.w + 5 : p1.x - 36, ey = p1.y + p1.h - 14;
    if (n !== 6) { const [fx, fy] = freeSpot(out, 31, 15, ex, ey + 18, 4); out.push({ key: 'e1', ref: first.ref, form: 'enlarge', words: big, x: fx, y: fy, w: 31, h: 15, fs: 11.5, dx: -1.5, dy: -3.6, of: 'p1', sub: 'a', role: 'the same page, enlarged until the grain shows' }); }
    return out;
  }

  /* ---------- Tafel 1, composed by hand: four states of one thought ---------- */
  function tafel1(d) {
    const N = d.nodes;
    const prints = [
      { key: 'p1', ref: N[0].ref, form: 'detail', quote: N[0].quote, n: 1, w: 62, h: 41, fs: 2.7, role: N[0].role },
      { key: 'p2', ref: N[1].ref, form: 'detail', quote: N[1].quote, n: 2, w: 48, h: 31, fs: 2.25, role: N[1].role },
      { key: 'p3', ref: N[2].ref, form: 'detail', quote: N[2].quote, n: 3, w: 46, h: 31, fs: 2.3, role: N[2].role },
      { key: 'p4', ref: N[3].ref, form: 'detail', quote: N[3].quote, n: 4, w: 40, h: 25, fs: 2.1, role: N[3].role },
      { key: 'p5', ref: N[4].ref, form: 'detail', quote: N[4].quote, n: 5, w: 44, h: 30, fs: 2.15, role: N[4].role },
      { key: 'e2', ref: N[1].ref, form: 'enlarge', words: 'blankness', w: 38, h: 17, fs: 13.5, dx: -2.2, dy: -4.6, of: 'p2', sub: 'a', role: 'the same page, enlarged until the grain shows' },
      { key: 'e3', ref: N[2].ref, form: 'plate', plate: ['whiteout', { seed: 31 }], cls: 'bare ines', w: 27, h: 21, of: 'p3', sub: 'a', role: 'the plateau: no horizon, one dark mark hung in it' },
      { key: 'e5', ref: 'w-chart-5011', form: 'plate', plate: ['symbols', { only: 'nobottom', seed: 5 }], w: 21, h: 21, of: 'p5', sub: 'a', role: 'Chart 5011: no bottom found at the depth shown' },
      { key: 'e1', ref: N[0].ref, form: 'plate', plate: ['chart', { seed: 7, pecked: false, soundings: 80, cx: 0.56, title: 'Trosay, east side. 1857.' }], cls: 'bare ines', w: 42, h: 31, of: 'p1', sub: 'a', role: 'the fair sheet itself: east in ink, west of the ridge nothing' },
      { key: 'p6', ref: 'h-2013-01-13', form: 'detail', quote: 'White with something under it.', n: 6, own: true, w: 40, h: 27, fs: 2.15, role: 'pinned by her: the list of four whites' },
    ];
    const states = [
      { by: 'claude', date: '2025-04-20', act: 'pinned', head: 'Blank surfaces: chart, whale, snowfield. White as a surplus, not an absence.',
        pos: { p1: [69, 53], p2: [15, 14], p3: [138, 14], p4: [17, 107], p5: [139, 104], e2: [17, 52], e3: [154, 52], e5: [112, 112] }, notes: [] },
      { by: 'ines', date: '2025-04-20', act: 're-pinned', head: 'The snowfield moved against the chart. One sentence, said twice.',
        pos: { p1: [52, 56], p2: [8, 8], p3: [123, 50], p4: [8, 116], p5: [146, 108], e2: [70, 20], e3: [150, 22], e5: [122, 116] },
        notes: [{ a: 'p1', b: 'p3', text: 'mine first. then his.', date: '2025-04-20', pol: '=' }, { a: 'p2', b: 'p1', text: 'stole it. not the words', date: '2025-04-20', pol: '=' }] },
      { by: 'ines', date: '2025-06-10', act: 're-pinned', head: 'The list of four whites added (1913 → 2013). The fourth lies under the third.',
        pos: { p1: [52, 48], p2: [8, 8], p3: [123, 42], p4: [8, 114], p5: [150, 106], e2: [70, 16], e3: [150, 13], e5: [126, 114], p6: [62, 98] },
        notes: [{ a: 'p1', b: 'p3', text: 'mine first. then his.', date: '2025-04-20', pol: '=' }, { a: 'p2', b: 'p1', text: 'stole it. not the words', date: '2025-04-20', pol: '=' }, { a: 'p1', b: 'p6', text: 'the fourth white. he only has three', date: '2025-06-10', pol: '≠' }] },
      { by: 'ines', date: '2026-12-14', act: 're-pinned', head: 'Tobias set apart: the practitioner is not afraid of it. The fair sheet itself pinned under the chapter.',
        pos: { p1: [52, 50], p2: [10, 10], p3: [123, 44], p4: [76, 13], p5: [150, 104], e2: [8, 52], e3: [150, 14], e5: [126, 112], p6: [62, 100], e1: [9, 102] },
        notes: [{ a: 'p1', b: 'p3', text: 'mine first. then his.', date: '2025-04-20', pol: '=' }, { a: 'p1', b: 'p6', text: 'the fourth white. he only has three', date: '2025-06-10', pol: '≠' }, { a: 'p3', b: 'p5', text: 'he is not afraid of it', date: '2026-12-14', pol: '≠' }, { a: 'p2', b: 'p4', text: '1851, 1854. in the air', date: '2026-12-14', pol: '=' }] },
    ];
    states[2].head = 'The list of four whites added (2013). The fourth lies under the third.';
    return { prints, states };
  }
  /* a few more panels get plates brought from the shelf */
  const EXTRA = {
    'd-28': [{ key: 'x1', ref: 'w-chart-5011', form: 'plate', plate: ['symbols', { only: 'nobottom', seed: 8 }], w: 24, h: 24, at: [88, 112], role: 'Chart 5011: no bottom found at the depth shown' }, { key: 'x2', ref: 'w-chart-5011', form: 'plate', plate: ['sea', { seed: 12, horizon: 0.5 }], w: 44, h: 26, at: [78, 10], role: 'a horizon, for scale' }],
    'd-09': [{ key: 'x1', ref: 'w-chart-5011', form: 'plate', plate: ['chart', { seed: 4, pecked: false, soundings: 60 }], w: 46, h: 34, at: [84, 104], role: 'a fair sheet: east side in ink, west side not observed' }],
    'd-07': [{ key: 'x1', ref: 'h-2023-09-09', form: 'plate', plate: ['register', { seed: 3 }], cls: 'bare ines', w: 34, h: 40, at: [6, 54], role: 'her photograph: entry 4,117 and the gap after it' }],
    'd-30': [{ key: 'x1', ref: 'w-chart-5011', form: 'plate', plate: ['chart', { seed: 9, pecked: true, soundings: 40 }], w: 44, h: 32, at: [80, 108], role: 'an approximate coast' }],
    'd-21': [{ key: 'x1', ref: 'w-wharton', form: 'plate', plate: ['levels', { seed: 2 }], w: 36, h: 44, at: [6, 54], role: 'a levelling book: back sight, fore sight, rise, fall' }],
    'd-10': [{ key: 'x1', ref: 'w-wharton', form: 'plate', plate: ['tide', { seed: 2 }], w: 50, h: 22, at: [76, 116], role: 'a tide curve' }],
    'd-16': [{ key: 'x1', ref: 'h-2019-03-17', form: 'plate', plate: ['whiteout', { seed: 6 }], cls: 'bare ines', w: 44, h: 30, at: [78, 108], role: 'a field with no edges' }],
  };
  /* contested panels carry her objection on the board; agents' states have no chalk */
  Z.tafel = (d) => {
    if (d._tafel) return d._tafel;
    let prints, states;
    if (d.id === 'd-01') ({ prints, states } = tafel1(d));
    else {
      prints = autoPrints(d);
      (EXTRA[d.id] || []).forEach((x) => { const [fx, fy] = freeSpot(prints, x.w, x.h, x.at[0], x.at[1], 4); prints.push(Object.assign({}, x, { x: fx, y: fy, sub: '+' })); });
      /* contested: her objection is pinned on the board itself, in the interval */
      if (d.status === 'contested' && d.response) { const [fx, fy] = freeSpot(prints, 44, 19, 100, 80, 6); prints.push({ key: 'obj', form: 'slip', cls: 'bare ines', text: d.response.text, d: Z.rdate(d.response.date) + ' · I.V.', x: fx, y: fy, w: 44, h: 19, sub: '?', role: 'her objection, pinned in the interval' }); }
      states = [{ by: d.agent, date: d.date, act: 'pinned', head: d.motifs.map((m) => (A.get(m) || { name: m }).name).join('. ') + '.', pos: Object.fromEntries(prints.map((p) => [p.key, [p.x, p.y]])), notes: [] }];
    }
    prints.forEach((p) => { if (p.of) p.label = prints.find((q) => q.key === p.of).n + p.sub; else if (p.sub === '+') p.label = '+'; else if (p.sub === '?') p.label = null; else p.label = String(p.n); });
    return (d._tafel = { prints, states, cur: states.length - 1 });
  };

  /* ---------- the board ---------- */
  function Board(host, T, opts) {
    opts = opts || {};
    const B = { T, el: h('.board.cloth-bg'), prints: {}, sel: null };
    const layer = h('.players'), chalkL = h('.chalklayer'), cal = h('.caliper', h('i.t1'), h('i.t2'), h('span.cm.chalk'));
    B.el.append(chalkL, layer, cal); host.append(B.el);
    T.prints.forEach((p) => { const el = makePrint(p); el.style.width = `calc(var(--u) * ${p.w})`; el.style.height = `calc(var(--u) * ${p.h})`; if (p.fs) el.style.setProperty('--fs', p.fs); B.prints[p.key] = { spec: p, el, x: 0, y: 0 }; layer.append(el); });
    const U = () => B.el.clientWidth / BW;
    B.place = (key, x, y, animate, rot) => { const P = B.prints[key]; P.x = x; P.y = y; if (rot != null) P.el.style.setProperty('--rot', rot + 'deg'); P.el.classList.toggle('moving', !!animate); P.el.style.left = `calc(var(--u) * ${x})`; P.el.style.top = `calc(var(--u) * ${y})`; };
    /* centre the in-focus line of every page-fragment */
    B.setState = (i, animate) => {
      const s = T.states[i]; T.cur = i;
      Object.keys(B.prints).forEach((k) => { const P = B.prints[k], on = !!s.pos[k]; P.el.classList.toggle('absent', !on); if (on) B.place(k, s.pos[k][0], s.pos[k][1], animate, s.by === 'ines' ? (s.rot && s.rot[k] != null ? s.rot[k] : ((Z.hash(k + s.date) % 11) - 5) * 0.14) : 0); });
      B.notes = s.notes.map((n) => Object.assign({}, n)); B.drawNotes(animate);
      opts.onState && opts.onState(i);
    };
    /* chalk in the gap: an interval note sits at the midpoint between its two prints */
    function gap(a, b) {
      const A1 = B.prints[a], B1 = B.prints[b]; if (!A1 || !B1) return null;
      const ar = { x: A1.x, y: A1.y, w: A1.spec.w, h: A1.spec.h }, br = { x: B1.x, y: B1.y, w: B1.spec.w, h: B1.spec.h };
      const ax = Z.clamp(br.x + br.w / 2, ar.x, ar.x + ar.w), ay = Z.clamp(br.y + br.h / 2, ar.y, ar.y + ar.h);
      const bx = Z.clamp(ax, br.x, br.x + br.w), by = Z.clamp(ay, br.y, br.y + br.h);
      const ax2 = Z.clamp(bx, ar.x, ar.x + ar.w), ay2 = Z.clamp(by, ar.y, ar.y + ar.h);
      return { ax: ax2, ay: ay2, bx, by, cm: Math.hypot(bx - ax2, by - ay2), mx: (ax2 + bx) / 2, my: (ay2 + by) / 2, horiz: Math.abs(bx - ax2) >= Math.abs(by - ay2) };
    }
    B.gap = gap;
    B.drawNotes = (animate) => {
      chalkL.innerHTML = '';
      (B.notes || []).forEach((n, i) => {
        const g = gap(n.a, n.b); if (!g) return;
        const narrow = g.horiz && g.cm < 17, rot = (narrow ? -90 : 0) + ((Z.hash(n.text) % 9) - 4) * 0.6;
        const el = h('.inote' + (animate ? '.developing' : '') + (narrow || !g.horiz ? '.line' : ''), { style: { maxWidth: narrow || !g.horiz ? 'none' : `calc(var(--u) * ${Math.max(14, g.cm - 3)})`, left: `calc(var(--u) * ${g.mx})`, top: `calc(var(--u) * ${g.my})`, transform: `translate(-50%,-50%) rotate(${rot}deg)` }, title: `interval note · ${Z.rdate(n.date)} · between ${B.prints[n.a].spec.label} and ${B.prints[n.b].spec.label}` },
          h('span.chalk', n.text), h('span.pol', { title: n.pol === '=' ? 'the echo confirms' : 'the echo reverses' }, n.pol === '=' ? '=' : '≠'), h('span.nd', `${Z.rdateShort(n.date)} · ${Math.round(g.cm)} cm`));
        chalkL.append(el);
      });
    };
    /* the caliper: moving through the black between two prints measures it */
    let hoverGap = null;
    function nearestTwo(px, py) {
      const d = Object.values(B.prints).filter((P) => !P.el.classList.contains('absent')).map((P) => { const dx = Math.max(P.x - px, 0, px - (P.x + P.spec.w)), dy = Math.max(P.y - py, 0, py - (P.y + P.spec.h)); return { P, d: Math.hypot(dx, dy) }; }).sort((a, b) => a.d - b.d);
      if (d.length < 2 || d[0].d === 0) return null;
      return [d[0].P.spec.key, d[1].P.spec.key];
    }
    function showCaliper(px, py) {
      const two = nearestTwo(px, py); if (!two) return hideCaliper();
      const g = gap(two[0], two[1]); if (!g || g.cm < 1.5) return hideCaliper();
      /* the pointer must actually lie in the interval, not merely near two prints */
      const t = ((px - g.ax) * (g.bx - g.ax) + (py - g.ay) * (g.by - g.ay)) / (g.cm * g.cm); if (t < -0.15 || t > 1.15) return hideCaliper();
      hoverGap = { a: two[0], b: two[1], g, px, py };
      cal.classList.add('on'); cal.dataset.dir = g.horiz ? 'h' : 'v';
      const t1 = Z.$('.t1', cal), t2 = Z.$('.t2', cal), cm = Z.$('.cm', cal), u = 'calc(var(--u) * ';
      /* ticks on the two facing edges, slid along them to stand level with the pointer where they can */
      const a = B.prints[two[0]], b = B.prints[two[1]];
      let ax = g.ax, ay = g.ay, bx = g.bx, by = g.by;
      if (g.horiz) { const lo = Math.max(a.y, b.y), hi = Math.min(a.y + a.spec.h, b.y + b.spec.h); if (hi > lo) ay = by = Z.clamp(py, lo, hi); }
      else { const lo = Math.max(a.x, b.x), hi = Math.min(a.x + a.spec.w, b.x + b.spec.w); if (hi > lo) ax = bx = Z.clamp(px, lo, hi); }
      t1.style.left = u + ax + ')'; t1.style.top = u + ay + ')'; t2.style.left = u + bx + ')'; t2.style.top = u + by + ')';
      cm.style.left = u + (ax + bx) / 2 + ')'; cm.style.top = u + (ay + by) / 2 + ')'; cm.textContent = Math.round(g.cm) + ' cm';
      hoverGap.mx = (ax + bx) / 2; hoverGap.my = (ay + by) / 2;
    }
    function hideCaliper() { hoverGap = null; cal.classList.remove('on'); }
    const toCm = (ev) => { const r = B.el.getBoundingClientRect(); return [(ev.clientX - r.left) / r.width * BW, (ev.clientY - r.top) / r.height * BH]; };
    B.el.addEventListener('pointermove', (ev) => { if (drag || composing || B.locked) return; if (ev.target.closest('.print, .inote')) return hideCaliper(); const [x, y] = toCm(ev); showCaliper(x, y); });
    B.el.addEventListener('pointerleave', () => { if (!composing) hideCaliper(); });
    /* click in the gap: chalk an interval note into it */
    let composing = null;
    B.el.addEventListener('click', (ev) => {
      if (B.locked || composing || ev.target.closest('.print, .inote')) return;
      if (!hoverGap) { B.select(null); return; }
      const hg = hoverGap; composing = hg; cal.classList.add('held');
      const el = h('.inote.new', { style: { left: `calc(var(--u) * ${hg.mx})`, top: `calc(var(--u) * ${hg.my + 4.4})`, transform: 'translate(-50%,-50%)' } }, h('span.chalk', { contenteditable: 'true' }));
      chalkL.append(el); const t = Z.$('.chalk', el); t.focus();
      const end = (keep) => { const text = t.textContent.trim(); el.remove(); cal.classList.remove('held'); composing = null; hideCaliper(); if (keep && text) { B.notes.push({ a: hg.a, b: hg.b, text, date: TODAY, pol: /^(not|no|but)\b|≠/.test(text) ? '≠' : '=' }); B.commit('chalked'); } };
      t.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); end(true); } if (e.key === 'Escape') { e.preventDefault(); end(false); } });
      t.addEventListener('blur', () => composing && end(true));
    });
    /* re-pinning: drag a print; the new arrangement is kept as a state */
    let drag = null;
    layer.addEventListener('pointerdown', (ev) => {
      const pe = ev.target.closest('.print'); if (!pe || B.locked || ev.button) return;
      const P = B.prints[pe.dataset.key], [x, y] = toCm(ev); drag = { P, ox: x - P.x, oy: y - P.y, sx: P.x, sy: P.y, moved: false }; pe.setPointerCapture(ev.pointerId); hideCaliper();
    });
    layer.addEventListener('pointermove', (ev) => {
      if (!drag) return; const [x, y] = toCm(ev), P = drag.P; const nx = Z.clamp(x - drag.ox, 2, BW - P.spec.w - 2), ny = Z.clamp(y - drag.oy, 3, BH - P.spec.h - 2);
      if (!drag.moved && Math.hypot(nx - drag.sx, ny - drag.sy) < 0.8) return;
      if (!drag.moved) { drag.moved = true; P.el.classList.add('lifted'); P.el.classList.remove('moving', 'developing'); P.el.style.setProperty('--rot', (((Z.hash(P.spec.key + nx) % 11) - 5) * 0.16) + 'deg'); }
      B.place(P.spec.key, nx, ny, false); B.drawNotes(false);
    });
    const drop = (ev) => { if (!drag) return; const d = drag; drag = null; d.P.el.classList.remove('lifted'); if (d.moved) { d.P.el.classList.add('settle'); setTimeout(() => d.P.el.classList.remove('settle'), 220); B.commit('re-pinned'); B.justDragged = performance.now(); } else B.select(d.P.spec.key === B.sel ? B.sel : d.P.spec.key, true); };
    layer.addEventListener('pointerup', drop); layer.addEventListener('pointercancel', drop);
    layer.addEventListener('dblclick', (ev) => { const pe = ev.target.closest('.print'); if (pe) opts.onOpen && opts.onOpen(B.prints[pe.dataset.key].spec); });
    layer.addEventListener('pointerover', (ev) => { const pe = ev.target.closest('.print'); opts.onHover && opts.onHover(pe ? pe.dataset.key : null); });
    layer.addEventListener('pointerleave', () => opts.onHover && opts.onHover(null));
    B.select = (key, user) => { B.sel = key; Object.values(B.prints).forEach((P) => P.el.classList.toggle('sel', P.spec.key === key)); opts.onSelect && opts.onSelect(key, user); };
    B.commit = (act) => {
      const pos = {}; Object.values(B.prints).forEach((P) => { if (!P.el.classList.contains('absent')) pos[P.spec.key] = [Math.round(P.x * 10) / 10, Math.round(P.y * 10) / 10]; });
      const last = T.states[T.cur], fresh = last.by === 'ines' && last.date === TODAY && last._session;
      const rot = {}; Object.values(B.prints).forEach((P) => { rot[P.spec.key] = parseFloat(P.el.style.getPropertyValue('--rot')) || 0; });
      const s = { by: 'ines', date: TODAY, act, rot, head: act === 'chalked before it developed' ? 'Her note, written in the interval before the plate developed.' : last.by === 'ines' && last._session ? last.head : 'Re-pinned by hand. Not yet said why.', pos, notes: B.notes.map((n) => Object.assign({}, n)), _session: true };
      if (fresh) T.states[T.cur] = s; else { T.states.splice(T.cur + 1); T.states.push(s); T.cur = T.states.length - 1; }
      B.drawNotes(false); opts.onState && opts.onState(T.cur, true);
    };
    B.fit = () => { const u = B.el.clientWidth / BW; B.el.style.setProperty('--u', u + 'px'); if (Math.abs((B._u || 0) - u) > 0.05) { B._u = u; Object.values(B.prints).forEach((P) => P.spec._render && P.spec._render(u)); } };
    B.focus = () => { B._u = 0; B.fit(); };
    return B;
  }
  Z.Board = Board;

  /* a state drawn small: rectangles on black, for the states strip and the contact sheet */
  Z.stateThumb = (T, i, w) => {
    const s = T.states[i], hh = Math.round(w * BH / BW), el = h('.sthumb', { style: { width: w + 'px', height: hh + 'px' } });
    T.prints.forEach((p) => { const at = s.pos[p.key]; if (!at) return; const prov = p.cls || Z.provClass(p.ref); el.append(h('i.' + (prov.includes('matted') ? 'm' : prov.includes('letter') ? 'l' : 'b') + (p.form === 'plate' ? '.pl' : ''), { style: { left: at[0] / BW * 100 + '%', top: at[1] / BH * 100 + '%', width: p.w / BW * 100 + '%', height: p.h / BH * 100 + '%' } })); });
    return el;
  };

  /* ---------- the discovery view ---------- */
  Z.views.discovery = (view, r) => {
    const d = A.get(r.arg) && A.typeOf(r.arg) === 'discovery' ? A.get(r.arg) : A.get('d-01');
    const T = Z.tafel(d), num = parseInt(d.id.slice(2), 10), ag = Z.AGENTS[d.agent];
    const root = h('.disc'), wrap = h('.boardwrap'), strip = h('.states'), nb = h('.notebook');
    root.append(wrap, strip, nb); view.append(root);
    let latent = d.status === 'new' && !d._developed && !r.q.developed;
    if (r.q.state != null) T.cur = Z.clamp(parseInt(r.q.state, 10) - 1, 0, T.states.length - 1);

    const B = Board(wrap, T, {
      onState: (i, fresh) => { drawStrip(); drawNotebook(); where(); },
      onHover: (key) => Z.$$('.key li', nb).forEach((li) => li.classList.toggle('hot', li.dataset.key === key)),
      onSelect: (key) => Z.$$('.key li', nb).forEach((li) => li.classList.toggle('sel', li.dataset.key === key)),
      onOpen: (spec) => open(spec),
    });
    wrap.append(h('.batten.t'), h('.batten.b'));
    const holes = h('.holes'); B.el.prepend(holes);

    function open(spec) {
      if (!spec.ref) return; const t = A.typeOf(spec.ref), q = spec.quote ? '&quote=' + encodeURIComponent(spec.quote) : '';
      const pe = A.entry(spec.ref);
      if (t === 'block' || t === 'footnote') Z.send(`reader/${pe.parent}?at=${spec.ref}${q}`);
      else if (t === 'chapter') Z.send(`studio/${spec.ref}?x=1${q}`);
      else if (t === 'memory') Z.send(`human-memory/${spec.ref}`);
      else if (t === 'passage') { const w = A.get(pe.parent); Z.send(`reader/${spec.ref}`); }
      else if (t === 'work') Z.send(`reader/${(A.get(spec.ref).anchorTexts || [])[0] || spec.ref}`);
    }

    /* --- the states strip: the history of the arrangement is the history of the thought --- */
    function drawStrip() {
      strip.innerHTML = '';
      strip.append(h('.furn.lab', { html: `Plate states<br><b>${T.cur + 1}</b> of ${T.states.length}` }));
      T.states.forEach((s, i) => {
        const el = h('button.st' + (i === T.cur ? '.on' : ''), { title: `State ${i + 1} · ${s.act} ${Z.rdate(s.date)}` }, Z.stateThumb(T, i, 78),
          h('span.cap', { html: `${s.by === 'ines' ? 'I.V.' : `<span class="notch-sign">${Z.notch(s.by, 10)}</span>`} ${Z.rdateShort(s.date)}` }));
        el.addEventListener('click', () => B.setState(i, true));
        strip.append(el);
      });
      const cs = T.states[T.cur];
      strip.append(cs.by === 'ines' ? h('.bing.own', h('.pinhead'), h('span.d', `State ${T.cur + 1} · ${cs.act} ${Z.rdate(cs.date)} · I.V.`), h('p', cs.head))
        : h('.film.bingfilm', { data: { agent: cs.by }, html: `<div class="frebate">${Z.notch(cs.by)}<b>${Z.AGENTS[cs.by].short}</b>state ${T.cur + 1} · pinned ${Z.rdateShort(cs.date)}<span class="sp"></span></div><p>${esc(cs.head)}</p>` }));
      strip.append(h('.furn.hint', { html: 'drag a print to re-pin it · click the black between two prints to chalk into it · [ ] steps through the states · double-click lays a print on the table' }));
    }

    /* --- the notebook: captions live elsewhere --- */
    function drawNotebook() {
      const s = T.states[T.cur];
      nb.innerHTML = '';
      const headEl = h('.tnum' + ('.s-' + d.status), h('span.furn', 'Tafel'), h('span.num', String(num), h('i.ring')));
      nb.append(headEl);
      /* the heading for this state, in Bing's register: an agent's is film, hers is a typed card */
      const f = h('.film.page' + (latent ? '.undev' : ''), { data: { agent: d.agent } });
      f.innerHTML = `<div class="frebate">${Z.notch(d.agent)}<b>${ag.name}</b>notebook · ${Z.rdateShort(d.date)}<span class="sp"></span>${d.kind}${Z.density(d.strength)}</div>` +
        (latent ? `<div class="undeveloped"><p>Undeveloped.</p><p class="sm">Pinned ${Z.rdate(d.date)}. ${d.nodes.length} prints, strength ${d.strength.toFixed(2)} by its own estimate. Nothing has been said about it yet, including by it.</p><p class="sm">The interval on the board is open: write in it first, if you like, before the agent’s plate is shown.</p></div>` :
          `<h2>${esc(d.title)}</h2><p class="thesis">${Z.md(d.thesis)}</p><p class="expl">${Z.md(d.explanation)}</p>` +
          `<ol class="key">${T.prints.filter((p) => s.pos[p.key]).map((p) => `<li data-key="${p.key}" title="${esc(p.role || '')}"><span class="k">${p.label || '?'}</span><span class="l">${esc(p.sub === '+' || !p.ref ? p.role : Z.label(p.ref))}</span><span class="r">${esc(p.role || '')}</span></li>`).join('')}</ol>`);
      nb.append(f);
      if (latent) { const b = h('.fkeys', h('button', { html: '<kbd>D</kbd>develop' })); b.addEventListener('click', develop); nb.append(b); return; }
      /* her verdict, on buff */
      if (d.response) nb.append(h('.verdict.s-' + d.status, h('.pinhead'), h('span.d', `${Z.rdate(d.response.date)} · I.V. · ${d.response.stance}`), h('p', d.response.text), d.response.reason ? h('span.why', d.response.reason) : null));
      /* agents asked about this panel */
      A.summons.filter((x) => x.anchor.ref === d.id).forEach((x) => { const g = h('.film.gloss', { data: { agent: x.agent } }); g.innerHTML = `<div class="frebate">${Z.notch(x.agent)}<b>${Z.AGENTS[x.agent].short}</b>asked ${Z.rdateShort(x.date)}<span class="sp"></span></div><div class="g">${Z.md(x.residue.gloss.replace(/\s+—\s+\w+\s*$/, ''))}</div>`; nb.append(g);
        x.followups.filter((f) => f.who !== 'ines' && f.who !== x.agent).forEach((fu) => { const g2 = h('.film.gloss', { data: { agent: fu.who } }); g2.innerHTML = `<div class="frebate">${Z.notch(fu.who)}<b>${Z.AGENTS[fu.who].short}</b>dissents<span class="sp"></span></div><div class="g">${Z.md(fu.text)}</div>`; nb.append(g2); }); });
      const keys = h('.fkeys'); keys.innerHTML = `<button data-k="k"><kbd>K</kbd>keep</button><button data-k="c"><kbd>C</kbd>contest</button><button data-k="x"><kbd>X</kbd>dismiss</button><button data-k="g"><kbd>G</kbd>find on the wall</button>`;
      keys.addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) act(b.dataset.k); });
      nb.append(keys);
      Z.$$('.key li', nb).forEach((li) => { li.addEventListener('mouseenter', () => B.prints[li.dataset.key].el.classList.add('hot')); li.addEventListener('mouseleave', () => B.prints[li.dataset.key].el.classList.remove('hot')); li.addEventListener('click', () => B.select(li.dataset.key)); li.addEventListener('dblclick', () => open(B.prints[li.dataset.key].spec)); });
    }
    function where() { const s = T.states[T.cur]; Z.setRebate(`Tafel <b>${num}</b> · ${esc(d.title)} · state <b>${T.cur + 1}</b>/${T.states.length} · ${s.act} ${Z.rdate(s.date)} by ${s.by === 'ines' ? 'I.V.' : Z.AGENTS[s.by].name} · <i>${latent ? 'undeveloped' : d.status}</i>`); }

    /* --- developing a latent plate --- */
    async function develop() {
      if (!latent) return; latent = false; d._developed = true; B.locked = false; root.classList.remove('is-latent'); const fi = Z.$('.inote.first', B.el); if (fi) fi.remove(); Z.$$('.pair', B.el).forEach((e) => e.classList.remove('pair'));
      const order = T.prints.filter((p) => T.states[T.cur].pos[p.key]);
      for (const p of order) { const el = B.prints[p.key].el; el.classList.remove('latent'); el.classList.add('developing', 'slow'); await Z.wait(260); }
      drawNotebook(); Z.$('.film.page', nb).classList.add('developing'); where();
    }
    /* --- deciding --- */
    function mark() { root.dataset.status = d.status; drawNotebook(); where(); Z.rebate(); drawHoles(); B.locked = d.status === 'dismissed'; }
    function act(k) {
      if (k === 'g') { Z.go('graph?focus=' + d.id); return; }
      if (latent) return;
      if (k === 'k') { d.status = 'kept'; d.response = d.response && d.response.stance.startsWith('kept') ? d.response : { date: TODAY, stance: 'kept', text: 'Kept.' }; mark(); Z.$('.tnum', nb).classList.add('fresh'); }
      if (k === 'c' || k === 'x') {
        const dismiss = k === 'x'; d.status = dismiss ? 'dismissed' : 'contested'; mark();
        const v = h('.verdict.new.s-' + d.status, h('.pinhead'), h('span.d', `${Z.rdate(TODAY)} · I.V. · ${dismiss ? 'dismissed' : 'contested'}`), h('p', { contenteditable: 'true', data: { ph: dismiss ? 'one line of reason…' : 'her objection…' } }));
        const old = Z.$('.verdict', nb); if (old) old.replaceWith(v); else Z.$('.film.page', nb).after(v);
        const p = Z.$('p', v); p.focus();
        p.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); d.response = { date: TODAY, stance: dismiss ? 'dismissed' : 'contested', text: p.textContent.trim() || (dismiss ? 'No.' : 'Not yet.') }; p.blur(); mark(); } });
      }
    }
    /* dismissed: everything is unpinned. The cloth keeps the pinholes. */
    function drawHoles() {
      holes.innerHTML = ''; const off = d.status === 'dismissed'; root.classList.toggle('is-dismissed', off);
      Z.$$('.dismissal', B.el).forEach((e) => e.remove());
      if (!off) return; const s = T.states[T.cur];
      if (d.response) B.el.append(h('.dismissal', h('span.chalk', d.response.text), h('span.furn', `unpinned ${Z.rdate(d.response.date)} · I.V. · the cloth keeps the holes`)));
      T.prints.forEach((p) => { const at = s.pos[p.key]; if (!at) return; [[p.w / 2, 0.6]].concat(p.w > 44 ? [[p.w - 4, 0.6]] : []).forEach(([dx, dy]) => holes.append(h('i', { style: { left: `calc(var(--u) * ${at[0] + dx})`, top: `calc(var(--u) * ${at[1] + dy})` } }))); });
    }

    const keys = (ev) => {
      if (Z.typing(ev) || ev.ctrlKey || ev.metaKey || ev.altKey) return false;
      const k = ev.key.toLowerCase();
      if (k === '[' && T.cur > 0) { B.setState(T.cur - 1, true); return true; }
      if (k === ']' && T.cur < T.states.length - 1) { B.setState(T.cur + 1, true); return true; }
      if (ev.key === 'Enter' && latent) { const c = Z.$('.inote.first .chalk', B.el); if (c) { c.focus(); return true; } }
      if (k === 'd' && !ev.shiftKey && latent) { develop(); return true; }
      if ('kcxg'.includes(k) && k.length === 1 && !ev.shiftKey) { act(k); return true; }
      if (k === 'enter' && B.sel) { open(B.prints[B.sel].spec); return true; }
      if (k === 'arrowright' || k === 'arrowleft') { const i = A.discoveries.indexOf(d), j = (i + (k === 'arrowright' ? 1 : A.discoveries.length - 1)) % A.discoveries.length; Z.go('discovery/' + A.discoveries[j].id); return true; }
      if (k === 'escape' && B.sel) { B.select(null); return true; }
      return false;
    };
    Z.keys.push(keys);

    /* --- size and go --- */
    function fit() {
      const W = view.clientWidth, H = view.clientHeight, nbw = Z.clamp(W * 0.235, 330, 400), left = 34, top = 30, stripH = 92;
      const bw = Math.min(W - nbw - left - 56, (H - top - stripH - 14) * BW / BH), bh = bw * BH / BW;
      wrap.style.cssText = `left:${left}px;top:${top}px;width:${bw}px;height:${bh}px`;
      strip.style.cssText = `left:${left}px;top:${top + bh + 16}px;width:${bw}px`;
      nb.style.cssText = `left:${left + bw + 40}px;top:${top - 6}px;width:${W - left - bw - 40 - 26}px;height:${H - top}px`;
      B.fit();
    }
    fit(); B.setState(T.cur, false); mark();
    if (latent) { root.classList.add('is-latent'); B.locked = true; Object.values(B.prints).forEach((P) => P.el.classList.add('latent')); openInterval(); }
    /* a new discovery opens as an interval: before the agent's plate develops, the gap between its two
       principal prints is open, and hers to write in first. What she chalks there is kept as the first state. */
    function openInterval() {
      const keys = T.prints.filter((p) => T.states[T.cur].pos[p.key]).map((p) => p.key).slice(0, 5);
      let best = null; for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) { const g = B.gap(keys[i], keys[j]); if (g && g.cm >= 9 && (!best || (i + j) < best.r || ((i + j) === best.r && g.cm > best.g.cm))) best = { a: keys[i], b: keys[j], g, r: i + j }; }
      if (!best) return; const { a, b, g } = best;
      [a, b].forEach((k) => B.prints[k].el.classList.add('pair'));
      const el = h('.inote.new.first', { style: { left: `calc(var(--u) * ${g.mx})`, top: `calc(var(--u) * ${g.my})`, transform: 'translate(-50%,-50%)' } },
        h('span.ask.typed', 'Before it develops: what lies between these two?'), h('span.chalk', { contenteditable: 'true' }), h('span.hint.typed', { html: '<kbd>⏎</kbd> write in it, <kbd>⏎</kbd> again to chalk it and develop · <kbd>D</kbd> develop without' }));
      Z.$('.chalklayer', B.el).append(el); const t = Z.$('.chalk', el);
      el.addEventListener('click', (e) => { e.stopPropagation(); t.focus(); });
      const close = () => { el.remove(); [a, b].forEach((k) => B.prints[k] && B.prints[k].el.classList.remove('pair')); };
      t.addEventListener('keydown', async (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); t.blur(); return; }
        if (e.key !== 'Enter') return; e.preventDefault();
        const text = t.textContent.trim(); close(); if (!text) { develop(); return; }
        B.notes.push({ a, b, text, date: TODAY, pol: /^(not|no|but)\b|≠/.test(text) ? '≠' : '=' }); B.drawNotes(true);
        await develop(); B.commit('chalked before it developed');
      });
    }
    if (!latent && !Z.carry) Object.values(B.prints).forEach((P, i) => { P.el.classList.add('developing'); P.el.style.animationDelay = (i * 55) + 'ms'; });
    const onR = () => fit(); window.addEventListener('resize', onR);
    document.fonts.ready.then(() => B.focus()); setTimeout(() => B.focus(), 300);

    /* a passage arriving from the table becomes its print */
    if (Z.carry && Z.carry.d === d.id && performance.now() - Z.carry.t < 4000) {
      const c = Z.carry; Z.carry = null; const P = Object.values(B.prints).find((p) => p.spec.ref === c.ref && p.spec.form === 'detail');
      if (P) { P.el.style.visibility = 'hidden'; requestAnimationFrame(() => requestAnimationFrame(() => { Z.fly(c.rect, P.el, c.html, { ms: 760 }).then(() => { P.el.style.visibility = ''; P.el.classList.add('developing'); B.select(P.spec.key); }); })); }
    } else Z.carry = null;
    if (r.q.develop) setTimeout(develop, 500);

    return { board: B, unmount() { Z.keys = Z.keys.filter((k) => k !== keys); window.removeEventListener('resize', onR); } };
  };
})();

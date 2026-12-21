/* leaf.js — the Leaf: one calm column with two keyed margins.
   Right margin: hers (solid, red). Left margin: the engine's (pecked, tinctured).
   Shared by the Reader and the Studio. Also holds the summoning ritual: the key-line, the dial,
   the pecked tube, the lettered answer that keys itself into the page, and the residue. */
(function () {
  'use strict';
  const PE = window.PE, E = PE.E, A = PE.A;
  const h = E.h;
  const LET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const TODAY = A.meta.today;
  const SIGN = { note: '', highlight: '', crossref: 'cf.', objection: '÷', question: '?' };

  function firstSentences(text, maxWords) {
    const parts = PE.plain(text).match(/[^.!?]+[.!?]+["”’)]*\s*/g) || [text];
    let out = '', n = 0;
    for (const p of parts) { const w = p.trim().split(/\s+/).length; if (n && n + w > maxWords) break; out += p; n += w; }
    return out.trim();
  }
  PE.firstSentences = firstSentences;

  class Leaf {
    constructor(host, o) {
      this.host = host; this.o = o || {}; this.doc = null; this.live = null; this.fast = false; this.gen = 0;
      /* the leaf lies in the aperture of a wheel too big for the screen: only its two crescents show, and they turn as she reads */
      host.innerHTML = '<svg class="lf-wheel" aria-hidden="true"></svg><div class="lf-aperture"></div><div class="lf-scroll" tabindex="-1"><div class="sheet"><div class="mg mg-l"></div><article class="col"></article><div class="mg mg-r"></div><svg class="tubes"></svg></div></div>' +
        '<div class="lf-band top"></div><div class="lf-band bot"></div><div class="lf-run"></div><div class="lf-index"></div>';
      this.wheel = host.querySelector('.lf-wheel'); this.aperture = host.querySelector('.lf-aperture'); this.bandT = host.querySelector('.lf-band.top'); this.bandB = host.querySelector('.lf-band.bot');
      this.theta = null; this.thetaT = 0;
      const spin = () => { if (this.theta == null || !this.gRot) return; const d = this.thetaT - this.theta; if (Math.abs(d) < 0.004) { if (this.theta !== this.thetaT) { this.theta = this.thetaT; this.turnWheel(); } return; } this.theta += PE.state.still || PE.reduced() ? d : d * 0.16; this.turnWheel(); };
      spin.always = true; PE.tick(spin);
      this.scroll = host.querySelector('.lf-scroll'); this.sheet = host.querySelector('.sheet'); this.col = host.querySelector('.col');
      this.mgL = host.querySelector('.mg-l'); this.mgR = host.querySelector('.mg-r'); this.tubes = host.querySelector('.tubes');
      this.run = host.querySelector('.lf-run'); this.index = host.querySelector('.lf-index');
      this.scroll.addEventListener('scroll', () => this.onScroll(), { passive: true });
      document.addEventListener('selectionchange', () => this.onSelection());
      this.col.addEventListener('mouseover', (e) => this.hover(e, true)); this.col.addEventListener('mouseout', (e) => this.hover(e, false));
      this.sheet.addEventListener('mouseover', (e) => this.hoverMargin(e, true)); this.sheet.addEventListener('mouseout', (e) => this.hoverMargin(e, false));
      this.scroll.addEventListener('click', (e) => this.click(e));
      this.index.addEventListener('mousedown', (e) => { e.preventDefault(); const b = e.target.closest('[data-act]'); if (b) this.indexAct(b.dataset.act); });
      new ResizeObserver(() => this.queueLayout()).observe(this.col);
      new ResizeObserver(() => { if (this.doc) { this.buildWheel(); this.snapBands(); } }).observe(host);
      if (document.fonts) { document.fonts.ready.then(() => { if (this.doc) this.snapBands(); }); document.fonts.addEventListener("loadingdone", () => { if (this.doc) this.snapBands(); }); }
    }

    /* ---------- loading a document ---------- */
    load(doc) {
      this.gen++; this.doc = doc; this.live = null; this.fast = false;
      doc.blocks.forEach((b) => { b.keys = b.keys || []; });
      this.byId = new Map(doc.blocks.map((b) => [b.id, b]));
      this.col.replaceChildren(); this.mgL.replaceChildren(); this.mgR.replaceChildren();
      const head = h('header', { class: 'lf-head' }, `<p class="over sc">${doc.head.over}</p><p class="label">${doc.head.label || ''}</p><h1>${doc.head.title}</h1><p class="colophon mono">${doc.head.colophon || ''}</p>`);
      if (this.o.editable) head.setAttribute('contenteditable', 'false');
      this.col.append(head);
      const body = h('div', { class: 'lf-body f-' + (doc.form || 'prose') });
      if (this.o.editable) { body.contentEditable = 'true'; body.spellcheck = false; body.addEventListener('input', () => { this.o.onInput && this.o.onInput(); this.queueLayout(); }); }
      this.body = body;
      doc.blocks.forEach((b) => body.append(this.renderBlock(b)));
      this.col.append(body);
      if (doc.foot) { const ft = h('footer', { class: 'lf-foot' }, doc.foot); if (this.o.editable) ft.setAttribute('contenteditable', 'false'); this.col.append(ft); }
      doc.notes.forEach((n) => this.mgR.append(this.renderNote(n)));
      doc.glosses.forEach((g) => this.mgL.append(this.renderGloss(g)));
      (doc.leaders || []).forEach((l) => this.mgL.append(this.renderLeader(l)));
      this.scroll.scrollTop = 0;
      this.layout(); this.buildScale(); this.onScroll();
    }

    rangesFor(b) {
      const R = [], doc = this.doc;
      (b.em || []).forEach(([s, e]) => R.push({ s, e, cls: 'i' }));
      doc.notes.forEach((n) => { if (n.block === b.id) R.push({ s: n.start, e: n.end, cls: 'hu', n: n.id }); });
      doc.glosses.forEach((g) => { if (g.block === b.id && g.start != null) R.push({ s: g.start, e: g.end, cls: 'pk pk-' + g.agent + (g.state === 'struck' ? ' struck' : ''), g: g.id }); });
      (doc.leaders || []).forEach((l) => { if (l.block === b.id && l.start != null) R.push({ s: l.start, e: l.end, cls: 'pk ld pk-' + l.agent, g: l.id }); });
      if (this.live && this.live.block === b.id) R.push({ s: this.live.start, e: this.live.end, cls: 'pk live pk-' + this.live.agent, g: 'live' });
      return R;
    }
    markup(b, part, R) {
      const s0 = part.off, s1 = part.off + part.text.length;
      const rs = R.filter((r) => r.e > s0 && r.s < s1);
      const cuts = new Set([s0, s1]);
      rs.forEach((r) => { cuts.add(Math.max(s0, r.s)); cuts.add(Math.min(s1, r.e)); });
      const pts = b.keys.filter((k) => k.at >= s0 && k.at <= s1 && (k.at > s0 || s0 === 0));
      pts.forEach((k) => cuts.add(k.at));
      const cs = [...cuts].sort((x, y) => x - y);
      let out = '';
      const keyHtml = (at) => pts.filter((k) => k.at === at).map((k) => `<sup class="key k-${k.agent}${k.fresh ? ' fresh' : ''}" data-k="${k.letter}" data-g="${k.g}" contenteditable="false"></sup>`).join('');
      for (let i = 0; i < cs.length - 1; i++) {
        const a = cs[i], z = cs[i + 1];
        out += keyHtml(a);
        const act = rs.filter((r) => r.s <= a && r.e >= z);
        const txt = PE.esc(part.text.slice(a - s0, z - s0));
        if (!act.length) { out += txt; continue; }
        const cls = [...new Set(act.map((r) => r.cls).join(' ').split(' '))].join(' ');
        const ns = act.filter((r) => r.n).map((r) => r.n).join(' '), gs = act.filter((r) => r.g).map((r) => r.g).join(' ');
        out += `<span class="m ${cls}"${ns ? ` data-n="${ns}"` : ''}${gs ? ` data-g="${gs}"` : ''}>${txt}</span>`;
      }
      out += keyHtml(s1);
      return out;
    }
    renderBlock(b) {
      const el = h('div', { class: `blk b-${b.type}${b.first ? ' first' : ''}`, 'data-id': b.id });
      if (b.n != null && b.type !== 'fn') el.dataset.no = b.n;
      this.fillBlock(el, b);
      return el;
    }
    fillBlock(el, b) {
      const R = this.rangesFor(b);
      el.replaceChildren();
      if (b.type === 'fn') el.append(h('span', { class: 'fn-mark', contenteditable: 'false' }, b.mark || '*'));
      b.parts.forEach((part, i) => {
        const p = h(b.type === 'stanza' ? 'div' : 'p', { class: 'part' + (/^[“‘"—]/.test(part.text) ? ' hang' : '') + (i ? ' cont' : '') });
        if (part.speaker) p.append(h('span', { class: 'spk sc' }, PE.esc(part.speaker) + '.'), ' ');
        if (part.ln != null && part.ln % 3 === 0) p.append(h('span', { class: 'lno' }, String(part.ln)));
        const pt = h('span', { class: 'pt', 'data-off': part.off }); pt.innerHTML = this.markup(b, part, R) + (part.fnMark ? `<sup class="fn-call">${part.fnMark}</sup>` : '');
        p.append(pt); el.append(p);
      });
    }
    refreshBlock(id) { const b = this.byId.get(id); const el = this.blockEl(id); if (b && el) this.fillBlock(el, b); }
    blockEl(id) { return this.col.querySelector(`.blk[data-id="${CSS.escape(id)}"]`); }

    /* ---------- margins ---------- */
    renderNote(n) {
      const el = h('aside', { class: 'note k-' + n.kind + (n.note ? '' : ' bare') + (n.fresh ? ' fresh' : ''), 'data-id': n.id });
      const sign = SIGN[n.kind] ? `<span class="sign">${SIGN[n.kind]}</span>` : '';
      let html = `<p class="n-date">${sign}<span class="sc">${PE.date(n.date)}</span></p>`;
      if (n.note || n.fresh) html += `<p class="n-text"${n.fresh ? ' contenteditable="true" data-ph="write beside it…"' : ''}>${PE.md(n.note || '')}</p>`;
      if (n.links && n.links.length) html += `<p class="n-cf">` + n.links.map((id) => `<a data-open="${id}"><span class="cfw">cf.</span> ${PE.esc(A.label(id))}</a>`).join('') + `</p>`;
      el.innerHTML = html;
      return el;
    }
    renderGloss(g) {
      const el = h('aside', { class: `gloss g-${g.agent} s-${g.state || 'kept'}`, 'data-id': g.id });
      const em = PE.makeEmblem(g.agent, 24);
      const head = h('div', { class: 'g-head' });
      head.append(em.node, h('span', { class: 'who sc' }, PE.NAME[g.agent]), h('span', { class: 'when mono' }, PE.date(g.date) + (g.conf != null ? ' · conf. ' + g.conf.toFixed(2).replace(/^0/, '') : '')));
      el.append(h('div', { class: 'band b-' + g.agent }), head);
      if (g.ask) el.append(h('p', { class: 'g-ask' }, PE.md(g.ask)));
      if (g.title) el.append(h('p', { class: 'g-title' }, PE.md(g.title)));
      el.append(h('p', { class: 'g-text v-' + g.agent }, PE.md(g.text)));
      if (g.cf && g.cf.length) el.append(h('p', { class: 'g-cf' }, g.cf.map((c) => `<a data-open="${c.to}">${c.letter ? `<span class="key k-${g.agent}" data-k="${c.letter}"></span>` : '<span class="cfw">cf.</span>'} ${PE.esc(c.label)}</a>`).join('')));
      if (g.human) el.append(h('p', { class: 'g-human' }, PE.md(g.human)));
      const st = g.state === 'contested' ? '<span class="st">Disputatum</span> ' + PE.date(g.stateDate || TODAY) : g.state === 'struck' ? '<span class="st">Refutatum</span> ' + PE.date(g.stateDate || TODAY) + ' · kept in errata' : g.state === 'undecided' ? '<span class="st">Quaestio</span> answered, not yet decided' : g.kept ? `<span class="tick">Probatum</span> ${PE.date(g.kept)}` : '';
      const mem = (g.memory || []).map((id) => `<a data-open="${id}">${id}</a>`).join(' ');
      el.append(h('p', { class: 'g-foot mono' }, `${st}${st && mem ? ' · ' : ''}${mem ? 'filed ' + mem + ' →' : ''}`));
      return el;
    }
    renderLeader(l) {
      const el = h('aside', { class: `leader g-${l.agent}`, 'data-id': l.id, 'data-open': l.discovery });
      el.innerHTML = `<svg class="ld-line" width="100%" height="24" preserveAspectRatio="none"><path d="M-2000 12H2000" class="pk" style="stroke:${PE.COLOR[l.agent]}"/></svg><span class="ld-lab"><span class="mono">Quaestio · ${PE.date(l.date)}</span> <span class="v-${l.agent}">${PE.esc(l.title)}</span> <span class="mono">· follow ↵</span></span>`;
      return el;
    }
    anchorY(sel, fallbackBlock) {
      const top = this.sheet.getBoundingClientRect().top;
      let el = sel ? this.col.querySelector(sel) : null;
      if (el) { const r = el.getClientRects()[0] || el.getBoundingClientRect(); return r.top - top; }
      el = fallbackBlock ? this.blockEl(fallbackBlock) : null;
      return el ? el.getBoundingClientRect().top - top : 0;
    }
    queueLayout() { if (this._lq) return; this._lq = requestAnimationFrame(() => { this._lq = 0; this.layout(); this.snapBands(); }); }
    layout() {
      if (!this.doc || PE.turning) return;
      const doc = this.doc, lh = 32;
      const place = (items, gap) => {
        items.sort((a, b) => a.ay - b.ay);
        let bottom = -1e9; const fixed = items.filter((i) => i.pin);
        items.forEach((it) => {
          let y = it.pin ? it.ay : Math.max(it.ay, bottom + gap);
          if (!it.pin) fixed.forEach((fx) => { if (y < fx.ay + fx.hgt + gap && y + it.hgt > fx.ay - gap) y = fx.ay + fx.hgt + gap; });
          it.y = y; bottom = Math.max(bottom, y + it.hgt);
        });
        items.forEach((it) => { it.el.style.top = it.y + 'px'; });
      };
      const R = []; this.mgR.querySelectorAll('.note').forEach((el) => {
        const n = doc.notes.find((x) => x.id === el.dataset.id); if (!n) return;
        R.push({ el, ay: this.anchorY(`.m[data-n~="${n.id}"]`, n.block) - 3, hgt: el.offsetHeight });
      });
      place(R, 12);
      const L = []; this.mgL.querySelectorAll('.gloss, .leader, .slip').forEach((el) => {
        const id = el.dataset.id; const src = el.classList.contains('slip') ? this.live : (doc.glosses.find((x) => x.id === id) || (doc.leaders || []).find((x) => x.id === id));
        if (!src) return;
        const sel = el.classList.contains('slip') ? '.m[data-g~="live"]' : (src.start != null ? `.m[data-g~="${id}"]` : null);
        L.push({ el, ay: this.anchorY(sel, src.block) - (el.classList.contains('leader') ? -9 : 4), hgt: el.offsetHeight, pin: el.classList.contains('slip'), span: src.start != null });
      });
      place(L, 16);
      /* leaders in the gutters: a red hair from her span to her note when the stack has pushed it away;
         a pecked tube from the live span to the emblem */
      const sw = this.sheet.offsetWidth, colL = this.col.offsetLeft, colR = colL + this.col.offsetWidth;
      this.tubes.setAttribute('width', sw); this.tubes.setAttribute('height', this.sheet.offsetHeight);
      this.tubes.replaceChildren();
      R.forEach((it) => { if (it.y - it.ay > 26) this.tubes.append(E.el('path', { class: 'tb-h', d: `M${colR + 6} ${it.ay + lh * 0.62}L${this.mgR.offsetLeft - 5} ${it.y + 11}` })); });
      L.forEach((it) => {
        const col = it.el.classList.contains('g-claude') ? 'azure' : it.el.classList.contains('g-codex') ? 'or' : 'vert';
        if (it.el.classList.contains('slip')) this.tubes.append(E.el('path', { class: 'tb-a t-' + col + ' tube-live', d: `M${this.mgL.offsetLeft + this.mgL.offsetWidth - 2} ${it.y + 27}C${colL - 26} ${it.y + 27} ${colL - 26} ${it.ay + lh * 0.7 + 4} ${colL - 2} ${it.ay + lh * 0.7 + 4}` }));
        else if (it.el.classList.contains('gloss') && it.span && it.y - it.ay > 26) this.tubes.append(E.el('path', { class: 'tb-a t-' + col, d: `M${this.mgL.offsetLeft + this.mgL.offsetWidth + 4} ${it.y + 12}L${colL - 6} ${it.ay + lh * 0.62}` }));
      });
      this.o.onLayout && this.o.onLayout();
    }
    /* ---------- the machine around the leaf ----------
       One engraved wheel, centred on the screen and larger than it. The leaf covers its middle, so only two crescents
       show. Its scale ring is this document: a tick per paragraph, her notes cut in red outside, the engine's glosses
       pecked inside. The wheel turns with the reading (with a little weight: it lags and settles), and the red index
       at the right always points at the line under the key-line. Llull's nine letters ride a counter-turning ring. */
    buildScale() { this.buildWheel(); }
    buildWheel() {
      const svg = this.wheel, host = this.host; if (!svg || !this.doc) return;
      const W = host.clientWidth, H = host.clientHeight; if (!W || !H) return;
      const sw = this.sheet.offsetWidth, apW = Math.min(W - 24, sw + 56), vis = (W - apW) / 2;
      Object.assign(this.aperture.style, { left: ((W - apW) / 2) + 'px', width: apW + 'px' });
      [this.bandT, this.bandB].forEach((b) => Object.assign(b.style, { left: ((W - apW) / 2) + 'px', width: apW + 'px' }));
      svg.setAttribute('width', W); svg.setAttribute('height', H); svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      svg.replaceChildren();
      this.apL = (W - apW) / 2; this.apR = this.apL + apW;
      if (vis < 14) { this.gRot = null; return; }
      const u = Math.max(0.7, Math.min(2.6, vis / 150)), cx = W / 2, cy = H / 2, R0 = W / 2 - 7 * u;
      this.wc0 = { cx, cy, u, R0 };
      const el = E.el, f = E.f, SPAN = 330;
      const rS = R0 - 16 * u, rL = rS - 50 * u, rI = rL - 32 * u;
      /* fixed furniture: the inner shading of the disc, the rim, the aperture's shadow */
      const fix = el('g', { class: 'w-fix' });
      fix.append(el('path', { class: 'w-hx', d: E.arcHatch(cx, cy, Math.max(20, rI - 300 * u), rI - 2 * u, 0, 359.99, 3.1 * Math.max(1, u * 0.8)) }));
      for (let k = 0; k < 7; k++) fix.append(el('path', { class: 'w-hx', d: E.arcHatch(cx, cy, rI - (14 + k * 9) * u, rI - (13 + k * 9) * u + 0.01, 0, 359.99, 1) }));
      fix.append(el('circle', { cx, cy, r: f(R0), class: 'w-rim' }), el('circle', { cx, cy, r: f(R0 - 3 * u), class: 'w-hair' }));
      /* rays beyond the rim, cut with the burin: long and short, thickest where the light falls away (lower right) */
      let rays = '', raysB = '';
      for (let i = 0; i < 720; i++) {
        const a = i / 2, L = (8 + (i % 10 === 0 ? 30 : i % 2 === 0 ? 14 : 0) + 16 * Math.pow(Math.sin(i * 1.7), 2)) * u;
        const d = `M${E.pt(cx, cy, R0 + 5 * u, a).map(f).join(' ')}L${E.pt(cx, cy, R0 + 5 * u + L, a).map(f).join(' ')}`;
        if (Math.cos((a - 45) * Math.PI / 180) > 0.2) raysB += d; else rays += d;
      }
      fix.append(el('path', { class: 'w-hx', d: rays }), el('path', { class: 'w-hx', d: raysB, 'stroke-width': f(0.5 + 0.35 * u) }));
      /* volume: the rings are shaded on the side away from the light, in concentric line */
      fix.append(el('path', { class: 'w-hx', d: E.arcHatch(cx, cy, rL, rS - 12 * u, 8, 172, 2.1) }));
      fix.append(el('path', { class: 'w-hx', d: E.arcHatch(cx, cy, rI + 3 * u, rL - 3 * u, 188, 352, 2.6) }));
      ['L', 'R'].forEach((side) => { const a0 = side === 'R' ? -70 : 110, a1 = a0 + 140; fix.append(el('path', { class: 'w-sw', d: E.swellArc(cx, cy, R0 + 0.8 * u, a0, a1, 4.4 * u, 0.4) }), el('path', { class: 'w-sw', d: E.swellArc(cx, cy, rI - 1.2 * u, a0 + 10, a1 - 10, 2.6 * u, 0.3) })); });
      svg.append(fix);
      /* the turning wheel: the scale ring (this document) */
      const g = el('g', { class: 'w-rot' }); this.gRot = g;
      g.append(el('circle', { cx, cy, r: f(rS), class: 'w-ln' }), el('circle', { cx, cy, r: f(rL), class: 'w-ln' }), el('circle', { cx, cy, r: f(rL - 3 * u), class: 'w-hair' }));
      /* the cut band between rim and scale: alternate cells laid in with radial hatch */
      let hb = ''; const st = 1.9 / R0 * 180 / Math.PI; for (let a = 0; a < 360; a += 6) hb += E.radialHatch(cx, cy, R0 - 13 * u, R0 - 4 * u, a, a + 3, st);
      g.append(el('path', { class: 'w-hx', d: hb }), el('circle', { cx, cy, r: f(R0 - 13 * u), class: 'w-hair' }));
      const top = this.sheet.getBoundingClientRect().top, total = this.sheet.offsetHeight || 1;
      this.wTotal = total; this.SPAN = SPAN;
      const ang = (y) => (y / total) * SPAN;
      let dMin = '', dMaj = '';
      this.col.querySelectorAll('.blk').forEach((b) => {
        const y = b.getBoundingClientRect().top - top; const a = ang(y); const no = +b.dataset.no;
        if (no && no % 5 === 0) { dMaj += `M${E.pt(cx, cy, rS, a).map(f).join(' ')}L${E.pt(cx, cy, rS - 11 * u, a).map(f).join(' ')}`; E.textRadial(g, { cx, cy, r: rS - 14 * u, a, text: '¶' + no, cls: 'w-no', anchor: 'end', style: `font-size:${f(8.5 + 1.6 * u)}px` }); }
        else dMin += `M${E.pt(cx, cy, rS, a).map(f).join(' ')}L${E.pt(cx, cy, rS - 5 * u, a).map(f).join(' ')}`;
      });
      g.append(el('path', { class: 'w-hair', d: dMin }), el('path', { class: 'w-ln', d: dMaj }));
      /* hers: solid red cuts; theirs: pecked, in tincture */
      let dr = ''; this.doc.notes.forEach((n) => { const m = this.col.querySelector(`.m[data-n~="${CSS.escape(n.id)}"]`) || this.blockEl(n.block); if (!m) return; const a = ang(m.getBoundingClientRect().top - top); dr += `M${E.pt(cx, cy, rL + 24 * u, a).map(f).join(' ')}L${E.pt(cx, cy, rL + 36 * u, a).map(f).join(' ')}`; });
      g.append(el('path', { class: 'w-g', d: dr, 'stroke-width': f(1.1 * u) }));
      this.doc.glosses.concat(this.doc.leaders || []).forEach((gl) => { const m = this.col.querySelector(`[data-g~="${CSS.escape(gl.id)}"]`) || this.blockEl(gl.block); if (!m) return; const a = ang(m.getBoundingClientRect().top - top);
        g.append(el('path', { class: 'w-pk', style: `stroke:${PE.COLOR[gl.agent]}`, d: `M${E.pt(cx, cy, rL + 5 * u, a).map(f).join(' ')}L${E.pt(cx, cy, rL + 21 * u, a).map(f).join(' ')}`, 'stroke-width': f(1.1 * u), 'stroke-dasharray': `${f(2.4 * u)} ${f(1.6 * u)}` })); });
      /* where the document begins and ends: the gap of thirty degrees, lettered */
      g.append(el('path', { class: 'w-hx', d: E.radialHatch(cx, cy, rL, rS, SPAN + 2, 358, 0.6 / u) }));
      E.textArc(g, { cx, cy, r: rL + 25 * u, a0: SPAN + 4, a1: 356, text: 'EXPLICIT · INCIPIT', cls: 'w-cap', style: `font-size:${f(7 + 2 * u)}px` });
      svg.append(g);
      /* the letter ring: Llull's alphabet, counter-turning */
      const gl2 = el('g', { class: 'w-let' }); this.gLet = gl2;
      gl2.append(el('circle', { cx, cy, r: f(rI), class: 'w-ln' }), el('circle', { cx, cy, r: f(rI + 2.6 * u), class: 'w-hair' }));
      /* the reader's ring carries Llull's letters; the studio's carries her chapters, this one marked, in her red */
      const ms = this.o.editable && this.doc.ms, nCh = ms ? (ms.chapters ? ms.chapters.length : 24) : 0, chN = ms && this.doc.ch ? this.doc.ch.n : 0;
      const NL = 36, words = ms ? [[8, 'ARS INVENIENDI'], [17, ms.title.toUpperCase()], [26, 'TABVLA']] : [[8, 'MACHINA'], [17, 'ARS COMBINATORIA'], [26, 'ARS LVLLIANA']];
      let chK = 0;
      for (let i = 0; i < NL; i++) {
        const a = i * 360 / NL; gl2.append(el('path', { class: 'w-hair', d: `M${E.pt(cx, cy, rI + 2.6 * u, a - 5).map(f).join(' ')}L${E.pt(cx, cy, rL - 3 * u, a - 5).map(f).join(' ')}` }));
        if (words.some(([k]) => Math.abs(k - i) <= 1)) continue;
        if (ms) { if (chK >= nCh) continue; const n = ++chK; E.textRadial(gl2, { cx, cy, r: (rL + rI) / 2, a, text: String(n).padStart(2, '0'), cls: 'w-let-t' + (n === chN ? ' here' : ''), anchor: 'middle', style: `font-size:${f(10 + 4.4 * u)}px` }); }
        else E.textRadial(gl2, { cx, cy, r: (rL + rI) / 2, a, text: PE.LLULL[i % 9], cls: 'w-let-t', anchor: 'middle', style: `font-size:${f(11 + 6 * u)}px` });
      }
      words.forEach(([k, w]) => E.textArc(gl2, { cx, cy, r: (rL + rI) / 2 - 3 * u, a0: (k - 1) * 10 - 4, a1: (k + 1) * 10 - 6, text: w, cls: 'w-cap', style: `font-size:${f(7.5 + 2.6 * u)}px;letter-spacing:.24em`, fit: 0.9 }));
      svg.append(gl2);
      /* the leaf sits on the wheel: a plate-mark round the aperture and an engraved shadow to the right (light from the upper left) */
      const sh = el('g', { class: 'w-shadow' });
      const shw = 12 * u; sh.append(el('rect', { x: f(this.apR), y: 0, width: f(shw), height: H, class: 'w-paper' }), el('path', { class: 'w-hx', d: E.rectHatch(this.apR, 0, shw, H, 90, 1.5) }), el('path', { class: 'w-hx', d: E.rectHatch(this.apR, 0, shw * 0.45, H, 90, 1.5) }), el('path', { class: 'w-hx', d: E.rectHatch(this.apR, 0, shw * 0.2, H, 90, 1.5) }));
      sh.append(el('path', { class: 'w-ln', d: `M${f(this.apL - 0.5)} 0V${H}M${f(this.apR + 0.5)} 0V${H}`, 'stroke-width': 1.2 }), el('path', { class: 'w-hair', d: `M${f(this.apL - 4)} 0V${H}M${f(this.apR + 3 + shw)} 0V${H}` }));
      svg.append(sh);
      /* the index: red at the right, where the reading is; ink at the left */
      const ix = el('g', { class: 'w-ix' });
      ix.append(el('path', { class: 'w-red', d: `M${f(this.apR + 12 * u + 5)} ${f(cy)}H${f(W - 2)}` }), el('path', { class: 'w-lead', d: `M${f(this.apR + 12 * u + 5)} ${f(cy)}l${f(9 * u)} ${f(-3.4 * u)}v${f(6.8 * u)}Z` }));
      ix.append(el('path', { class: 'w-ln', d: `M2 ${f(cy)}H${f(this.apL - 5)}` }));
      svg.append(ix);
      this.theta = null; this.turnTo(); this.theta = this.thetaT; this.turnWheel();
    }
    turnTo() {
      if (!this.wTotal) return;
      const p = (this.scroll.scrollTop + this.scroll.clientHeight * 0.35) / this.wTotal;
      this.thetaT = -p * this.SPAN;
      if (this.theta == null) this.theta = this.thetaT;
    }
    turnWheel() {
      if (!this.gRot || !this.wc0) return;
      const { cx, cy } = this.wc0;
      this.gRot.setAttribute('transform', `rotate(${E.f(this.theta)} ${E.f(cx)} ${E.f(cy)})`);
      this.gLet.setAttribute('transform', `rotate(${E.f(-this.theta * 0.38)} ${E.f(cx)} ${E.f(cy)})`);
    }
    wheelClick(e) {
      if (!this.wc0 || (e.clientX > this.host.getBoundingClientRect().left + this.apL && e.clientX < this.host.getBoundingClientRect().left + this.apR)) return false;
      const r = this.host.getBoundingClientRect(); const { cx, cy } = this.wc0;
      let a = Math.atan2(e.clientY - r.top - cy, e.clientX - r.left - cx) * 180 / Math.PI - this.theta; a = ((a % 360) + 360) % 360;
      if (a > this.SPAN) return true;
      this.scroll.scrollTo({ top: a / this.SPAN * this.wTotal - this.scroll.clientHeight * 0.35, behavior: PE.reduced() ? 'auto' : 'smooth' });
      return true;
    }
    /* the leaf ends on a whole line, top and foot: the paper bands stop at the nearest line box, never across one */
    snapBands() {
      const sr = this.scroll.getBoundingClientRect(); if (!sr.height) return;
      const x = this.col.getBoundingClientRect().left + 40;
      const lineAt = (y) => {
        let p = null; for (const el of document.elementsFromPoint(x, y)) { const c = el.closest && el.closest('.part, .lf-head > *, .lf-foot'); if (c && this.col.contains(c)) { p = c; break; } } if (!p) return null;
        const rg = document.createRange(); rg.selectNodeContents(p);
        let best = null; for (const r of rg.getClientRects()) { if (r.height < 4) continue; if (r.top <= y && r.bottom >= y) { if (!best || r.top < best.top) best = { top: r.top, bottom: r.bottom }; else best.bottom = Math.max(best.bottom, r.bottom); } }
        return best;
      };
      const yb = sr.bottom - 36, lb = lineAt(yb);
      this.bandB.style.height = Math.ceil(sr.bottom - (lb ? Math.min(yb, lb.top - 3) : yb)) + 'px';
      const yt = sr.top + 56, lt = lineAt(yt);
      this.bandT.style.height = Math.ceil((lt ? Math.max(yt, lt.bottom + 3) : yt) - sr.top) + 'px';
    }
    onScroll() {
      if (!this.doc) return;
      this.turnTo();
      const st = this.scroll.scrollTop;
      if (st > 260) {
        const probe = this.scroll.getBoundingClientRect().top + 120; let cur = null;
        for (const el of this.body.children) { if (el.getBoundingClientRect().top > probe) break; cur = el; }
        const b = cur && this.byId.get(cur.dataset.id);
        this.run.innerHTML = `<span class="sc">${this.doc.head.run}</span>${b && b.addr ? ' <span class="mono">' + b.addr + '</span>' : ''}`;
        this.run.classList.add('on'); this.curBlock = b;
      } else this.run.classList.remove('on');
      if (!this._sb) this._sb = requestAnimationFrame(() => { this._sb = 0; this.snapBands(); });
      this.hideIndex();
    }
    scrollToBlock(id, offset, smooth) {
      const el = this.blockEl(id); if (!el) return;
      const y = el.getBoundingClientRect().top - this.sheet.getBoundingClientRect().top - (offset == null ? 140 : offset);
      this.scroll.scrollTo({ top: y, behavior: smooth ? 'smooth' : 'auto' });
    }
    scrollToSpan(sel, offset) {
      const el = this.col.querySelector(sel); if (!el) return false;
      const y = el.getBoundingClientRect().top - this.sheet.getBoundingClientRect().top - (offset == null ? 300 : offset);
      this.scroll.scrollTo({ top: y }); return true;
    }

    /* ---------- hover: a span and its marginal note answer one another ---------- */
    hover(e, on) {
      const m = e.target.closest('.m, .key'); if (!m) return;
      const ids = ((m.dataset.n || '') + ' ' + (m.dataset.g || '')).trim().split(/\s+/);
      ids.forEach((id) => { const n = this.sheet.querySelector(`.mg [data-id="${CSS.escape(id)}"]`); n && n.classList.toggle('hot', on); });
    }
    hoverMargin(e, on) {
      const n = e.target.closest('.note, .gloss, .leader, .slip'); if (!n) return;
      const id = n.classList.contains('slip') ? 'live' : n.dataset.id;
      this.col.querySelectorAll(`[data-n~="${CSS.escape(id)}"], [data-g~="${CSS.escape(id)}"]`).forEach((s) => s.classList.toggle('hot', on));
    }
    click(e) {
      const a = e.target.closest('[data-open]');
      if (!a && !e.target.closest('.mg > *') && this.wheelClick(e)) return;
      if (a) {
        e.preventDefault(); const id = a.dataset.open;
        if (a.classList.contains('leader')) return this.followLeader(a);
        return PE.open(id);
      }
      const v = e.target.closest('[data-verb]'); if (v) { this.verb(v.dataset.verb); return; }
      const g = e.target.closest('.gloss'); if (g && !e.target.closest('a')) g.classList.toggle('open');
    }
    followLeader(el) {
      const l = (this.doc.leaders || []).find((x) => x.id === el.dataset.id); if (!l) return;
      const span = this.col.querySelector(`[data-g~="${CSS.escape(l.id)}"]`);
      const r = span ? span.getBoundingClientRect() : el.getBoundingClientRect();
      PE.carryQuote = { text: l.quote, ref: l.ref, from: { left: r.left, top: r.top, width: Math.max(r.width, 200), height: r.height } };
      PE.go('discovery/' + l.discovery);
    }

    /* ---------- selection: the index ---------- */
    selectionInfo() {
      const sel = document.getSelection(); if (!sel || !sel.rangeCount) return null;
      const r = sel.getRangeAt(0);
      const sp = (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement).closest('.pt'); if (!sp || !this.col.contains(sp)) return null;
      const blkEl = sp.closest('.blk'); const b = this.byId.get(blkEl.dataset.id); if (!b) return null;
      const off = (pt, node, o) => { let n = 0; const w = document.createTreeWalker(pt, NodeFilter.SHOW_TEXT); let t; while ((t = w.nextNode())) { if (t === node) return n + o; n += t.data.length; } return n; };
      const s = +sp.dataset.off + off(sp, r.startContainer, r.startOffset);
      let ep = (r.endContainer.nodeType === 1 ? r.endContainer : r.endContainer.parentElement).closest('.pt');
      let e;
      if (ep && ep.closest('.blk') === blkEl) e = +ep.dataset.off + off(ep, r.endContainer, r.endOffset);
      else e = +sp.dataset.off + sp.textContent.length;
      let s2 = s, e2 = e; const T = b.text || '';
      if (!r.collapsed && T) { /* a selection is taken to whole words: no mark ever starts or ends inside one */
        while (s2 > 0 && /[\p{L}\p{N}’'-]/u.test(T[s2 - 1])) s2--;
        while (e2 < T.length && /[\p{L}\p{N}’'-]/u.test(T[e2])) e2++;
        while (e2 > s2 && /\s/.test(T[e2 - 1])) e2--;
        while (s2 < e2 && /\s/.test(T[s2])) s2++;
      }
      return { block: b, s: s2, e: e2, collapsed: r.collapsed, rect: r.getBoundingClientRect(), text: r.collapsed ? '' : T.slice(s2, e2) || sel.toString() };
    }
    onSelection() {
      if (!this.doc || !this.host.closest('.plate.on')) return;
      const info = this.selectionInfo();
      if (!info || info.collapsed || info.e - info.s < 2 || this.live) { this.hideIndex(); return; }
      this.sel = info;
      clearTimeout(this._it); this._it = setTimeout(() => this.showIndex(info), 180);
    }
    showIndex(info) {
      const r = info.rect; if (!r.width) return;
      if (!this.index.firstChild) {
        this.index.innerHTML = `<button data-act="mark" class="c-ines"><i>mark</i></button><button data-act="note" class="c-ines"><i>note</i></button><button data-act="objection" class="c-ines">÷</button><button data-act="question" class="c-ines">?</button><span class="sep"></span>`;
        PE.AGENTS.forEach((a) => { const b = h('button', { 'data-act': 'summon-' + a, title: '@' + a }); b.append(E.emblem(a, 22).node); this.index.append(b); });
        this.index.append(h('span', { class: 'hint mono' }, '@'));
      }
      const hr = this.host.getBoundingClientRect();
      this.index.style.left = Math.max(10, Math.min(hr.width - 330, r.left - hr.left + r.width / 2 - 150)) + 'px';
      this.index.style.top = (r.top - hr.top - 46) + 'px';
      this.index.classList.add('on');
    }
    hideIndex() { clearTimeout(this._it); this.index.classList.remove('on'); }
    indexAct(act) {
      const info = this.sel; if (!info) return;
      if (act.startsWith('summon-')) return this.beginSummon({ block: info.block.id, start: info.s, end: info.e, agent: act.slice(7), quote: info.text });
      this.annotate(info, act === 'mark' ? 'highlight' : act);
    }
    annotate(info, kind) {
      const n = { id: 'a-new-' + Date.now().toString(36), date: TODAY, kind, block: info.block.id, start: info.s, end: info.e, note: '', links: [], fresh: kind !== 'highlight' };
      this.doc.notes.push(n);
      document.getSelection().removeAllRanges(); this.hideIndex();
      this.refreshBlock(n.block);
      const el = this.renderNote(n); this.mgR.append(el);
      this.layout(); this.buildScale(); this.onScroll();
      const p = el.querySelector('[contenteditable]'); if (p) { p.focus(); p.addEventListener('input', () => { n.note = p.textContent; this.queueLayout(); }); }
      return n;
    }

    /* ---------- the summoning ---------- */
    scriptFor(agent, block, start, end, prompt) {
      const ref = block.ref || block.id;
      let s = A.summons.find((x) => x.agent === agent && x.anchor.ref === ref && (block.text || '').indexOf(PE.plain(x.anchor.quote).slice(0, 24)) >= 0 && Math.abs((block.text || '').indexOf(PE.plain(x.anchor.quote).slice(0, 24)) - start) < 400);
      if (!s) s = A.summons.find((x) => x.agent === agent && x.anchor.ref === ref && !block.chapter);
      if (s) return { response: s.response, followups: s.followups, gloss: s.residue.gloss.replace(/\s+—\s+\w+$/, ''), cf: s.residue.crossrefs.map((c) => ({ to: c.to, label: c.label })), memory: s.residue.memory, date: this.o.replayDates ? s.date : TODAY };
      const interp = A.agent(agent).memory.interpretations.find((x) => x.target === ref || (block.chapter && x.target === block.chapter));
      if (interp) return { response: interp.text.match(/[^.!?]+[.!?]+["”’)]*\s*/g).reduce((acc, snt) => { if (!acc.length || acc[acc.length - 1].length > 260) acc.push(snt); else acc[acc.length - 1] += snt; return acc; }, []).map((x) => x.trim()), followups: [], gloss: firstSentences(interp.text, 34), cf: [], memory: [interp.id], date: TODAY };
      /* nothing prepared: answer from what can be computed on the page, in the agent's manner */
      const txt = block.text || ''; const q = txt.slice(start, end); const wc = A.wordCount(q);
      const all = this.doc.blocks.map((b) => b.text || '').join(' ');
      const words = (q.toLowerCase().match(/[a-z’']{6,}/g) || []).filter((w, i, a) => a.indexOf(w) === i).slice(0, 3);
      const counts = words.map((w) => `“${w}” ${(all.toLowerCase().split(w).length - 1)} time${all.toLowerCase().split(w).length - 1 === 1 ? '' : 's'}`).join(', ');
      const hers = this.doc.notes.filter((n) => n.block === block.id && n.note);
      if (agent === 'codex') return { response: [`The selection is ${wc} word${wc === 1 ? '' : 's'}, ${q.length} characters, in ${block.addr || 'this block'} of ${this.doc.blocks.filter((b) => b.type !== 'fn').length}.`, counts ? `In this text as it stands: ${counts}. Method: case-folded substring count over every block and note on the leaf.` : 'There is no word in the selection long enough to be worth a count.', hers.length ? `You have ${hers.length} note${hers.length === 1 ? '' : 's'} on this block, the first dated ${PE.date(hers[0].date)}.` : 'You have no notes on this block.', 'I have not interpreted it.'], followups: [], gloss: `${wc} words selected. ${counts ? counts.charAt(0).toUpperCase() + counts.slice(1) + ' in this text.' : ''} No interpretation offered.`, cf: [], memory: [], date: TODAY };
      if (agent === 'claude') return { response: ['I have no settled reading of this span, and I would rather say so than improvise one.', `What I can say from the page: it falls in ${block.addr || 'this block'}, and “${q.slice(0, 60).trim()}${q.length > 60 ? '…' : ''}” is doing the work of the sentence it sits in rather than decorating it.` + (hers.length ? ` You marked this block on ${PE.date(hers[0].date)}: “${PE.plain(hers[0].note)}” I would start from that, since it is yours.` : ''), 'Confidence: low. Ask me what it is doing next to something else and I can be more use.'], followups: [], gloss: 'No settled reading. The span does the sentence’s work rather than decorating it; confidence low.', cf: hers.slice(0, 1).map((n) => ({ to: n.id, label: 'her note, ' + PE.year(n.date) })), memory: [], date: TODAY };
      const mot = (this.doc.motifs || []).slice(0, 3).map((m) => A.get(m));
      const side = mot.length ? A.byMotif(mot[0].id).works.filter((w) => w.id !== this.doc.workId).slice(0, 3) : [];
      return { response: [`Sideways from this, quickly, and half of it will not survive.`, mot.length ? `The leaf is filed under ${mot.map((m) => m.name.toLowerCase()).join(', ')}. On your shelf the first of those also runs through ${side.map((w) => '*' + w.short + '*').join(', ')}. I would put the span next to each and see which one flinches.` : 'Nothing on the shelf has this shape that I can find.', 'If you want an experiment rather than a reading: read it aloud once with the noun removed.'], followups: [], gloss: `Sideways: try it beside ${side.map((w) => w.short).join(', ') || 'something off the shelf'}. Unverified.`, cf: side.map((w) => ({ to: w.id, label: w.short })), memory: [], date: TODAY };
    }

    beginSummon(o) {
      if (this.live) return;
      const b = this.byId.get(o.block); if (!b) return;
      document.getSelection().removeAllRanges(); this.hideIndex();
      this.live = { block: o.block, start: o.start, end: o.end, agent: o.agent || 'claude', quote: o.quote, state: 'asking', gen: this.gen };
      this.refreshBlock(o.block);
      const slip = h('aside', { class: 'slip g-' + this.live.agent + ' asking', 'data-id': 'live' });
      slip.innerHTML = `<div class="band"></div><div class="s-head"><div class="dial"><div class="dial-ring"></div><i class="dial-ix"></i></div><div class="s-who"><span class="who sc"></span><span class="when mono"></span></div></div>
        <div class="s-ask"><span class="ask-line" contenteditable="true" spellcheck="false"></span></div><ol class="s-answer"></ol><div class="s-follow"></div><div class="s-verbs mono"></div>`;
      this.mgL.append(slip); this.slip = slip;
      /* the dial: a three-place volvelle; alignment chooses the intelligence */
      const ring = slip.querySelector('.dial-ring'); this.dialEm = {};
      PE.AGENTS.forEach((a, i) => { const em = PE.makeEmblem(a, 45); const w = h('span', { class: 'dial-em', 'data-a': a, style: `--i:${i}` }); w.append(em.node); ring.append(w); this.dialEm[a] = em; });
      this.dial = E.Rotor({ steps: 3, pos: PE.AGENTS.indexOf(this.live.agent), onMove: (pos) => { ring.style.setProperty('--rot', (-pos * 120) + 'deg'); } });
      this.dial.jump(PE.AGENTS.indexOf(this.live.agent));
      this.setSummonAgent(this.live.agent, true);
      const line = slip.querySelector('.ask-line');
      line.textContent = o.prefill != null ? o.prefill : '@';
      const caretEnd = () => { const r = document.createRange(); r.selectNodeContents(line); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); };
      line.addEventListener('input', () => { const m = line.textContent.match(/^@(\w+)/); if (m) { const a = PE.AGENTS.find((x) => x.startsWith(m[1].toLowerCase())); if (a && a !== this.live.agent) this.setSummonAgent(a); } this.queueLayout(); });
      line.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); this.submitSummon(line.textContent); }
        else if (e.key === 'Escape') { e.preventDefault(); this.cancelSummon(); }
        else if (e.key === 'Tab') { e.preventDefault(); const i = (PE.AGENTS.indexOf(this.live.agent) + (e.shiftKey ? 2 : 1)) % 3; this.setSummonAgent(PE.AGENTS[i]); line.textContent = line.textContent.replace(/^@\w*/, '@' + PE.AGENTS[i]); caretEnd(); }
      });
      this.layout();
      if (!o.silent) { line.focus(); caretEnd(); }
      slip.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      return slip;
    }
    setSummonAgent(a, init) {
      const L = this.live; if (!L) return;
      const prev = L.agent; L.agent = a;
      this.slip.className = this.slip.className.replace(/g-\w+/, 'g-' + a);
      this.slip.querySelector('.band').className = 'band b-' + a;
      this.slip.querySelector('.who').textContent = PE.NAME[a];
      this.slip.querySelector('.when').textContent = PE.EMBLEM[a] + ' · ' + A.agent(a).temperament.toLowerCase();
      this.slip.querySelectorAll('.dial-em').forEach((n) => n.classList.toggle('sel', n.dataset.a === a));
      if (!init) { this.dial.style = a === 'codex' ? 'stepped' : a === 'antigravity' ? 'eccentric' : 'smooth'; this.dial.to(PE.AGENTS.indexOf(a)); }
      if (prev !== a || init) { this.refreshBlock(L.block); this.queueLayout(); }
    }
    cancelSummon() {
      if (!this.live) return; const b = this.live.block;
      this.byId.get(b).keys = this.byId.get(b).keys.filter((k) => k.g !== 'live');
      this.doc.blocks.forEach((x) => { if (x.keys.some((k) => k.g === 'live')) { x.keys = x.keys.filter((k) => k.g !== 'live'); this.refreshBlock(x.id); } });
      this.live = null; this.slip.remove(); this.slip = null; this.refreshBlock(b); this.layout();
    }
    wait(ms) { return this.fast ? Promise.resolve() : PE.sleep(ms); }
    async submitSummon(prompt, script) {
      const L = this.live; if (!L || L.state !== 'asking') return;
      const b = this.byId.get(L.block);
      prompt = prompt.trim(); if (prompt.length < 2) prompt = '@' + L.agent;
      const m = prompt.match(/^@(\w+)/); if (m) { const a = PE.AGENTS.find((x) => x.startsWith(m[1].toLowerCase())); if (a && a !== L.agent) this.setSummonAgent(a); }
      L.state = 'streaming'; L.prompt = prompt;
      script = script || this.scriptFor(L.agent, b, L.start, L.end, prompt); L.script = script;
      const slip = this.slip, gen = this.gen, agent = L.agent;
      slip.classList.remove('asking'); slip.classList.add('streaming');
      const line = slip.querySelector('.ask-line'); line.contentEditable = 'false'; line.blur();
      slip.querySelector('.when').textContent = PE.date(script.date);
      slip.querySelector('.s-ask').insertAdjacentHTML('afterbegin', `<span class="n-date sc">${PE.date(script.date)}</span>`);
      const em = this.dialEm[agent]; em.active = true;
      this.layout();
      { const r = slip.getBoundingClientRect(), sr = this.scroll.getBoundingClientRect(); if (r.top > sr.top + sr.height * 0.5) this.scroll.scrollBy({ top: r.top - sr.top - sr.height * 0.26, behavior: 'smooth' }); }
      /* where does the answer quote the page? those places will take the paragraph's letter */
      const plan = script.response.map((para, pi) => {
        const keys = []; const re = /“([^”]{12,})”/g; let mm; const plain = PE.plain(para);
        while ((mm = re.exec(plain))) {
          const q = mm[1].split('…')[0].replace(/[.,;:]+$/, '').trim(); if (q.length < 12) continue;
          for (const blk of this.doc.blocks) { const at = (blk.text || '').indexOf(q); if (at >= 0) { keys.push({ block: blk.id, at: at + q.length, wordIdx: plain.slice(0, mm.index + mm[0].length).split(/\s+/).length, letter: LET[pi] }); break; } }
        }
        return keys;
      });
      await this.wait(1100);
      const ol = slip.querySelector('.s-answer');
      for (let pi = 0; pi < script.response.length; pi++) {
        if (gen !== this.gen || this.live !== L) return;
        const li = h('li', { class: 'v-' + agent, 'data-k': LET[pi] }); ol.append(li);
        await this.streamInto(li, script.response[pi], gen, (wi) => {
          plan[pi].forEach((k) => { if (!k.done && wi >= k.wordIdx) { k.done = true; const blk = this.byId.get(k.block); blk.keys.push({ at: k.at, letter: k.letter, agent, g: 'live', fresh: !this.fast }); this.refreshBlock(k.block); if (!this.fast) setTimeout(() => { blk.keys.forEach((x) => { x.fresh = false; }); }, 900); } });
        });
        this.queueLayout();
        await this.wait(380);
      }
      if (gen !== this.gen || this.live !== L) return;
      em.active = false; L.state = 'answered'; slip.classList.remove('streaming'); slip.classList.add('answered');
      this.showVerbs();
      this.layout();
      this.o.onAnswered && this.o.onAnswered(L);
    }
    async streamInto(el, text, gen, onWord) {
      const tokens = PE.md(text).split(/(\s+)/); let wi = 0;
      if (this.fast) { el.innerHTML = tokens.join(''); onWord && onWord(1e9); return; }
      let html = '';
      for (let i = 0; i < tokens.length; i++) {
        if (gen !== this.gen) return;
        html += tokens[i];
        if (/\S/.test(tokens[i])) {
          wi++; el.innerHTML = html + (html.split('<i>').length > html.split('</i>').length ? '</i>' : '');
          onWord && onWord(wi);
          if (wi % 9 === 0) this.queueLayout();
          if (this.fast) { el.innerHTML = tokens.join(''); onWord && onWord(1e9); return; }
          await PE.sleep(/[.;:?!]["”]?$/.test(tokens[i]) ? 150 : /,$/.test(tokens[i]) ? 70 : 26 + Math.random() * 22);
        }
      }
      el.innerHTML = tokens.join('');
    }
    showVerbs() {
      const v = this.slip.querySelector('.s-verbs');
      v.innerHTML = `<button data-verb="keep"><b>K</b> keep</button><button data-verb="contest"><b>÷</b> contest</button><button data-verb="strike"><b>X</b> strike</button><button data-verb="reply"><b>R</b> reply</button>`;
    }
    async verb(vb, text) {
      const L = this.live; if (!L || L.state !== 'answered') return;
      if (vb === 'reply' || vb === 'contest') {
        const f = this.slip.querySelector('.s-follow');
        if (f.querySelector('.ask-line[contenteditable=true]')) return;
        const row = h('div', { class: 's-ask' + (vb === 'contest' ? ' contest' : '') }, `<span class="n-date sc">${vb === 'contest' ? '÷ ' : ''}${PE.date(TODAY)}</span><span class="ask-line" contenteditable="true" spellcheck="false"></span>`);
        f.append(row); const line = row.querySelector('.ask-line');
        const done = async (val) => {
          line.contentEditable = 'false'; line.textContent = val;
          if (vb === 'contest') { L.human = val; return this.settle('contested'); }
          const next = (L.script.followups || []).filter((x) => x.who === L.agent)[L.replies = (L.replies || 0)]; L.replies++;
          const ans = next ? next.text : (L.agent === 'codex' ? 'Noted.' : L.agent === 'claude' ? 'I have nothing to add that the page does not already say.' : 'Leave it with me.');
          const p = h('p', { class: 'f-agent v-' + L.agent }); f.append(p);
          this.dialEm[L.agent].active = true; await this.wait(700); await this.streamInto(p, ans, this.gen); this.dialEm[L.agent].active = false; this.layout();
        };
        line.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); if (line.textContent.trim()) done(line.textContent.trim()); } if (e.key === 'Escape') { e.preventDefault(); row.remove(); this.layout(); } });
        this.layout();
        if (text != null) { if (!this.fast) for (const ch of text) { line.textContent += ch; await PE.sleep(14); } await done(text); } else line.focus();
        return;
      }
      if (vb === 'keep') return this.settle('kept');
      if (vb === 'strike') return this.settle('struck');
    }
    /* the slip folds to its residue; if kept, the full answer travels to the agent's memory */
    async settle(state) {
      const L = this.live; if (!L) return;
      const sc = L.script, slip = this.slip;
      const g = { id: 'g-' + Date.now().toString(36), agent: L.agent, block: L.block, start: L.start, end: L.end, ask: L.prompt, text: sc.gloss, date: sc.date, cf: sc.cf, memory: sc.memory, state, kept: state === 'kept' ? TODAY : null, stateDate: TODAY, human: L.human };
      const r = slip.getBoundingClientRect();
      this.doc.glosses.push(g);
      this.doc.blocks.forEach((x) => { x.keys = x.keys.filter((k) => k.g !== 'live'); });
      if (state !== 'struck') PE.cutCf(this.doc, this.byId, g);
      this.live = null; this.slip = null;
      const el = this.renderGloss(g); el.classList.add('arriving');
      slip.replaceWith(el);
      this.doc.blocks.forEach((x) => this.refreshBlock(x.id));
      this.layout(); this.buildScale(); this.onScroll();
      if (state === 'kept') {
        const ans = slip.querySelector('.s-answer'); const html = `<div class="band b-${g.agent}"></div><p class="mono">${(g.memory && g.memory[0]) || 'answer'} → ${PE.NAME[g.agent]}’s wheel, plate E</p><ol class="s-answer">${ans ? ans.innerHTML : ''}</ol>`;
        PE.fly({ from: { left: r.left, top: r.top, width: r.width, height: Math.min(r.height, 220) }, to: { left: 58, top: innerHeight - 64, width: 236, height: 40 }, html, cls: 'fly-slip g-' + g.agent, ms: 1000, geom: true });
      }
      setTimeout(() => el.classList.remove('arriving'), 700);
      this.o.onSettled && this.o.onSettled(g);
      return g;
    }

    /* ---------- keys while the leaf is up ---------- */
    key(e) {
      const typing = e.target && e.target.isContentEditable;
      if (this.live) {
        if (this.live.state === 'streaming' && (e.key === ' ' || e.key === 'Enter') && !typing) { this.fast = true; setTimeout(() => { this.fast = false; }, 400); return true; }
        if (this.live.state === 'answered' && !typing) {
          const k = e.key.toLowerCase();
          if (k === 'k') { this.verb('keep'); return true; } if (k === 'x') { this.verb('strike'); return true; }
          if (k === 'r') { this.verb('reply'); return true; } if (e.key === '÷' || k === 'c' || e.key === '/') { this.verb('contest'); return true; }
          /* Esc decides nothing: the answer stays on the page, undecided, and Esc goes on to the quadrant */
        }
        if (this.live.state === 'asking' && e.key === 'Escape') { this.cancelSummon(); return true; }
        return false;
      }
      if (e.key === '@') {
        const info = this.selectionInfo(); if (!info) return false;
        let s = info.s, en = info.e; const t = info.block.text || '';
        if (info.collapsed) { // the sentence the caret is in
          s = Math.max(t.lastIndexOf('. ', s - 1) + 2, 0); if (s === 1) s = 0; const nx = t.indexOf('. ', en); en = nx < 0 ? t.length : nx + 1;
        }
        this.beginSummon({ block: info.block.id, start: s, end: en, quote: t.slice(s, en) });
        return true;
      }
      return false;
    }
  }
  PE.Leaf = Leaf;
})();

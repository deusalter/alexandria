/* leaf.js — the facing leaf at full size: a text column, the chain (the chapter's body, which is also the scroll),
   her labels typed in the margin, agents' slips pinned beyond them. Shared by the Leaf (reader) and the Bench (studio). */
(function () {
  'use strict';
  const H = window.H, A = H.A, M = window.MORPH;
  const KIND = { highlight: '', note: '', crossref: 'cf.', objection: 'contra', question: '?' };

  /* text + ranges → html. ranges: {s, e, t:'an'|'em'|'anchor'|'found', id} */
  function rangesHTML(text, ranges, keyOf) {
    const cuts = new Set([0, text.length]);
    for (const r of ranges) { if (r.s >= 0 && r.e <= text.length && r.e > r.s) { cuts.add(r.s); cuts.add(r.e); } }
    const pts = Array.from(cuts).sort((a, b) => a - b); let html = '';
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      for (const r of ranges) if (r.t === 'anchor' && r.s === a) html += '<i class="brk l" data-s="' + r.id + '" contenteditable="false"></i>';
      const ans = ranges.filter((r) => r.t === 'an' && r.s <= a && r.e >= b).map((r) => r.id);
      const em = ranges.some((r) => r.t === 'em' && r.s <= a && r.e >= b), found = ranges.some((r) => r.t === 'found' && r.s <= a && r.e >= b);
      const wrap = (t) => { let h = H.esc(t); if (em) h = '<em>' + h + '</em>'; if (found) h = '<mark class="found">' + h + '</mark>'; if (ans.length) h = '<span class="an" data-a="' + ans.join(' ') + '">' + h + '</span>'; return h; };
      html += text.slice(a, b).split('\n\n').map(wrap).join('\u0001');
      const ends = ranges.filter((r) => r.t === 'an' && r.e === b).sort((x, y) => keyOf[x.id] - keyOf[y.id]);
      for (const r of ends) html += '<sup class="key" data-a="' + r.id + '">' + keyOf[r.id] + '</sup>';
      for (const r of ranges) if (r.t === 'anchor' && r.e === b) html += '<i class="brk r" data-s="' + r.id + '" contenteditable="false"></i>';
    }
    return html;
  }
  H.rangesHTML = rangesHTML;

  class Leaf {
    constructor(root, cfg) {
      this.root = root; this.cfg = cfg; this.rootId = cfg.id; this.slips = []; this.anchors = []; this.found = null; this.uid = 0;
      this.ann = cfg.annotations.slice();
      const kept = H.store.get('slips', cfg.id), labs = H.store.get('labels', cfg.id), holes = H.store.get('holes', cfg.id);
      for (const m of kept) if (!cfg.slips.some((x) => x.key === m.key)) { if (m.src) cfg.slips = cfg.slips.filter((x) => x.key !== m.src); cfg.slips.push(Object.assign({}, m)); }
      cfg.slips = cfg.slips.filter((m) => !holes.some((h) => h.key === m.key));
      for (const a of labs) if (!this.ann.some((x) => x.id === a.id)) this.ann.push(Object.assign({}, a, { editing: false }));
      this.uid = Math.max(this.uid, ...kept.map((m) => +(m.key.split('-').pop()) || 0), ...labs.map((a) => +(a.id.split('-').pop()) || 0));
      root.innerHTML = '<div class="leaf leaf--' + cfg.mode + ' v-' + cfg.voice + '"><div class="scroll"><div class="sheet">' +
        '<div class="paper"></div><div class="col-text">' + cfg.headHTML + '<div class="text' + (cfg.editable ? ' ms" contenteditable="true" spellcheck="false' : '') + '"></div>' + (cfg.footHTML || '') + '</div>' +
        '<div class="col-lab"></div><div class="col-slip"><div class="lf-tools">' + (cfg.toolsHTML || '') + '</div></div><svg class="leaders"></svg>' +
        '<div class="forceps" hidden></div></div></div>' +
        '<div class="gutter"><a class="gut-body" href="' + (cfg.bodyHref || '#library') + '" data-tip="' + H.esc(cfg.bodyTip || '') + '">' + cfg.bodyHTML + '</a><div class="gut-cap cap"></div><svg class="chain"></svg></div></div>';
      const q = (s) => root.querySelector(s);
      this.leaf = q('.leaf'); this.scroll = q('.scroll'); this.sheet = q('.sheet'); this.text = q('.text'); this.colLab = q('.col-lab'); this.colSlip = q('.col-slip');
      this.colSlip.addEventListener('pointerdown', (e) => { const el = e.target.closest('.slip'); if (el) { this.touched = el; this.raise(); } });
      this.leaders = q('.leaders'); this.forceps = q('.forceps'); this.gutter = q('.gutter'); this.chainEl = q('svg.chain'); this.capEl = q('.gut-cap');
      for (const m of cfg.slips) if (m.quote) this.anchors.push({ key: m.key, ref: m.ref, quote: m.quote });
      this.number(); this.renderText(); this.renderLabels();
      for (const m of cfg.slips) this.addSlip(m, true);
      this.renderForeign();
      for (const h of holes) this.pinholes(h);
      this.bind();
      this.layout(); this.buildChain(); this.onScroll();
      requestAnimationFrame(() => { this.layout(); this.buildChain(); this.onScroll(); });
    }
    get blocks() { return this.cfg.blocks; }
    number() { // her notes are numbered in the order they fall in the text
      const order = new Map(this.blocks.map((b, i) => [b.id, i]));
      this.ann.sort((x, y) => (order.get(x.target) - order.get(y.target)) || (x.end - y.end) || (x.date < y.date ? -1 : 1));
      this.keyOf = {}; this.ann.forEach((a, i) => { this.keyOf[a.id] = i + 1; });
    }
    blockHTML(b) {
      if (this.cfg.editable) {
        let t = b.text; const an = this.anchors.find((x) => x.ref === b.id && t.includes(x.quote));
        if (an) { const i = t.indexOf(an.quote), pre = t.slice(0, i), post = t.slice(i + an.quote.length); if ((pre.split('*').length - 1) % 2 === 0) return H.md(pre) + '<i class="brk l" data-s="' + an.key + '" contenteditable="false"></i>' + H.md(an.quote) + '<i class="brk r" data-s="' + an.key + '" contenteditable="false"></i>' + H.md(post); }
        return H.md(t) || '<br>';
      }
      const R = [];
      for (const e of b.em || []) R.push({ s: e[0], e: e[1], t: 'em' });
      for (const a of this.ann) if (a.target === b.id && !a.blockOnly) R.push({ s: a.start, e: a.end, t: 'an', id: a.id });
      for (const an of this.anchors) if (an.ref === b.id) { const i = b.text.indexOf(an.quote); if (i >= 0) R.push({ s: i, e: i + an.quote.length, t: 'anchor', id: an.key }); }
      if (this.found && this.found.id === b.id) { const i = b.text.indexOf(this.found.quote); if (i >= 0) R.push({ s: i, e: i + this.found.quote.length, t: 'found' }); }
      return rangesHTML(b.text, R, this.keyOf);
    }
    blockEl(b, i) {
      const html = this.blockHTML(b), prev = this.blocks[i - 1];
      if (b.kind === 'fn') return html.split('\u0001').map((h, k) => '<p class="blk fn" data-b="' + b.id + '" data-i="' + i + '">' + (k === 0 ? '<span class="fnm">' + b.mark + '</span>' : '') + h + '</p>').join('');
      let cls = 'blk', pre = '';
      if (i === 0) cls += ' first'; else if (prev && prev.kind === 'fn') cls += ' flush';
      if (b.kind === 'speech') { cls += ' speech'; pre = '<span class="spk">' + H.esc(b.speaker) + '.</span>'; }
      if (b.kind === 'stanza') { cls += ' stanza'; pre = b.firstLine ? '<span class="ln">' + b.firstLine + '</span>' : ''; }
      if (this.cfg.editable && /^[—–]/.test(b.text)) cls += ' dlg';
      return '<p class="' + cls + '" data-b="' + b.id + '" data-i="' + i + '">' + pre + html.replace(/\u0001/g, ' ') + '</p>';
    }
    renderText() { this.text.innerHTML = this.blocks.map((b, i) => this.blockEl(b, i)).join('') + (this.cfg.afterText || ''); }
    rerenderBlock(id) {
      const i = this.blocks.findIndex((b) => b.id === id); if (i < 0) return;
      const olds = H.$$('[data-b="' + CSS.escape(id) + '"]', this.text); if (!olds.length) return;
      const t = document.createElement('template'); t.innerHTML = this.blockEl(this.blocks[i], i);
      olds[0].before(t.content); olds.forEach((o) => o.remove());
    }
    /* ---- her labels ---- */
    labelEl(a) {
      const k = KIND[a.kind] || '';
      const el = H.el('<div class="lab" data-a="' + a.id + '"><div class="lab-h"><span class="k">' + (this.keyOf[a.id] || '') + '</span><span class="date">' + H.date(a.date) + '</span>' + (k ? '<span class="kind">' + k + '</span>' : '') +
        (!a.note && !a.editing ? '<span class="date">marked</span>' : '') + '</div>' + (a.note || a.editing ? '<div class="lab-t">' + H.md(a.note || '') + '</div>' : '') +
        ((a.links || []).length ? '<div class="lab-l">' + a.links.map((l) => H.ref(l)).join('<br>') + '</div>' : '') + '</div>');
      return el;
    }
    renderLabels() { this.colLab.innerHTML = ''; for (const a of this.ann) this.colLab.appendChild(this.labelEl(a)); }
    /* ---- slips ---- */
    addSlip(model, quiet) {
      const s = new H.Slip(model, this); this.slips.push(s); this.colSlip.appendChild(s.el);
      if (!quiet) { s.el.classList.add('pinning'); }
      return s;
    }
    removeSlip(slip, silent) {
      const i = this.slips.indexOf(slip); if (i < 0) return;
      const top = slip.el.style.top; slip.el.remove(); this.slips.splice(i, 1);
      this.anchors = this.anchors.filter((a) => a.key !== slip.m.key);
      if (!this.cfg.editable) this.rerenderBlock(slip.m.ref); else H.$$('i.brk[data-s="' + slip.m.key + '"]', this.text).forEach((b) => b.remove());
      H.store.drop('slips', this.rootId, slip.m.key);
      if (!silent) { const h = { key: slip.m.key, ref: slip.m.ref, date: slip.m.date, agent: slip.m.agent }; H.store.put('holes', this.rootId, h); this.pinholes(h, top); }
      this.layout(); this.buildChain();
    }
    pinholes(h, top) { const ph = H.el('<div class="pinholes" data-tip="A label was pinned here and taken down. The asking is kept.">asked ' + H.date(h.date) + ' · ' + H.agentName(h.agent) + ' · unpinned</div>'); if (top) ph.style.top = top; ph.dataset.ref = h.ref; this.colSlip.appendChild(ph); }
    /* a slip she keeps or contests stays pinned for the rest of the session, wherever she goes */
    remember(slip) { const m = slip.m; if (m.state !== 'kept' && m.state !== 'contested') return; if (!String(m.key).startsWith('live-') && !m.contra) return; H.store.put('slips', this.rootId, { key: m.key, agent: m.agent, ref: m.ref, quote: m.quote, date: m.date, ask: m.ask, full: m.full, followups: m.followups, gloss: m.gloss, crossrefs: m.crossrefs, memory: m.memory, hypothesis: m.hypothesis, state: m.state, src: m.src, contra: m.contra, contraDate: m.contraDate, conf: m.conf, title: m.title }); }
    /* the label last touched comes to the front of its pin */
    raise() { (this.slips || []).forEach((s) => { s.el.style.zIndex = String(+(s.el.dataset.z || 5) + (s.el === this.touched ? 100 : 0)); }); }
    slipChanged(slip) { if (slip) { this.remember(slip); this.touched = slip.el; this.raise(); } clearTimeout(this._sc); this._sc = setTimeout(() => this.buildChain(), 60); }
    summon(o) {
      const b = this.blocks.find((x) => x.id === o.ref); if (!b) return null;
      const key = 'live-' + (++this.uid); this.frozen = false;
      if (o.quote && b.text.includes(o.quote)) { this.anchors.push({ key, ref: o.ref, quote: o.quote }); if (!this.cfg.editable) this.rerenderBlock(o.ref); else this.bracketLive(key, o); }
      const model = { key, agent: o.agent || 'claude', ref: o.ref, quote: o.quote, date: o.date || A.meta.today, state: 'asking', full: [], followups: [], crossrefs: [], memory: [] };
      const s = this.addSlip(model); this.forceps.hidden = true;
      this.layout();
      const r = s.el.getBoundingClientRect(); if (r.top < 60 || r.top > innerHeight - 260) this.scroll.scrollBy({ top: r.top - innerHeight * 0.3, behavior: 'smooth' });
      if (o.recorded) { // replay a summons exactly as it is preserved
        const rec = A.get(o.recorded); model.src = o.recorded; model.ask = rec.prompt; model.date = rec.date; s.el.querySelector('.date').textContent = H.date(rec.date);
        Object.assign(model, { full: rec.response, gloss: rec.residue.gloss.replace(/\s+—\s+\w+\.?$/, ''), crossrefs: rec.residue.crossrefs || [], memory: rec.residue.memory || [], hypothesis: rec.residue.hypothesis, pendingFollow: (rec.followups || []).slice() });
        const ask = s.el.querySelector('.slip-ask'); ask.style.display = ''; ask.textContent = rec.prompt; s.run();
      } else if (o.auto) s.send(o.ask);
      else s.ask(o.prefill);
      return s;
    }
    bracketLive(key, o) { // on the Bench the text is hers and editable: wrap the live selection instead of re-rendering
      const sel = getSelection(); if (!sel.rangeCount || sel.isCollapsed) return;
      const r = sel.getRangeAt(0); if (!this.text.contains(r.commonAncestorContainer)) return;
      const a = H.el('<i class="brk l" data-s="' + key + '" contenteditable="false"></i>'), b = H.el('<i class="brk r" data-s="' + key + '" contenteditable="false"></i>');
      const r2 = r.cloneRange(); r2.collapse(false); r2.insertNode(b); r.insertNode(a); sel.removeAllRanges();
    }
    /* ---- discoveries announce themselves as foreign bodies beside the paragraph they concern ---- */
    renderForeign() {
      this.foreign = [];
      for (const f of this.cfg.foreign || []) {
        const d = f.d, isNew = d.status === 'new';
        const el = H.el('<a class="foreign ' + d.status + '" href="#discovery/' + d.id + '" data-ref="' + f.ref + '" data-tip="' + H.esc('<b>' + (isNew ? 'Not yet opened. ' : '') + d.title + '</b><br><i>' + H.agentName(d.agent) + ', ' + H.date(d.date) + ' · ' + d.status + '</i><br>' + d.thesis) + '">' + H.svg(H.body(d.id, 1), 26, 'small') + '</a>');
        this.text.parentNode.appendChild(el); this.foreign.push(el);
      }
    }
    /* ---- the margin is laid out against the text; the text never moves for it ---- */
    /* margin columns and the text column share one grid row: measure from its top, not the sheet's (which has padding) */
    yOf(el) { return el.getBoundingClientRect().top - this.colLab.getBoundingClientRect().top; }
    sheetY(el) { return el.getBoundingClientRect().top - this.sheet.getBoundingClientRect().top; }
    layout(soft) {
      const tr = this.text.getBoundingClientRect(), lr = this.leaf.getBoundingClientRect(), gw = this.gutter.offsetWidth || 150;
      this.gutter.style.left = Math.max(0, tr.left - lr.left - gw - 14) + 'px';
      if (this.frozen && !this._force) { this._owed = true; return; }
      this._owed = false;
      if (!soft) {
        let bottom = -1e9;
        const labs = H.$$('.lab', this.colLab).map((el) => { const a = this.ann.find((x) => x.id === el.dataset.a); const anchor = this.text.querySelector('sup.key[data-a="' + el.dataset.a + '"]') || this.text.querySelector('[data-b="' + CSS.escape(a.target) + '"]'); return { el, y: anchor ? this.yOf(anchor) - 4 : 0, a }; });
        labs.sort((p, q) => (p.y - q.y) || (p.a.date < q.a.date ? -1 : 1));
        for (const L of labs) { const top = Math.max(L.y, bottom + 9); L.el.style.top = top + 'px'; bottom = top + L.el.offsetHeight; }
        for (const f of this.foreign || []) { const b = this.text.querySelector('[data-b="' + CSS.escape(f.dataset.ref) + '"]'); if (b) { f.style.top = (this.yOf(b) + 2) + 'px'; f.style.left = '0px'; } }
      }
      const tools = this.colSlip.querySelector('.lf-tools'); let prevBottom = tools ? tools.offsetTop + tools.offsetHeight + 16 : 0, prevTop = -1e9;
      const items = this.slips.map((s) => ({ el: s.el, m: s.m })).concat(H.$$('.pinholes', this.colSlip).map((el) => ({ el, m: { ref: el.dataset.ref, key: '', date: '0' } })));
      for (const it of items) { const anchor = this.text.querySelector('i.brk.l[data-s="' + it.m.key + '"]') || this.text.querySelector('[data-b="' + CSS.escape(it.m.ref) + '"]'); it.y = anchor ? this.yOf(anchor) - 6 : 0; }
      items.sort((p, q) => (p.y - q.y) || (p.m.date < q.m.date ? -1 : 1));
      /* labels for one paragraph that she has already dealt with go onto one pin, fanned so each shows its determination line;
         a label still being asked or answered always stands alone at full size */
      const settled = (it) => !it.el.classList.contains('pinholes') && /is-(kept|contested)/.test(it.el.className) && !it.el.classList.contains('is-lifted');
      let pin = null;
      items.forEach((it, i) => {
        it.el.classList.remove('stacked', 'stack-top'); it.el.style.removeProperty('--fan');
        if (pin && settled(it) && settled(pin.last) && it.m.ref === pin.ref && pin.n < 4) {
          const top = pin.last.top + Math.min(96, pin.last.el.offsetHeight - 40); it.el.classList.add('stacked'); pin.n++; it.el.style.setProperty('--fan', pin.n);
          it.el.style.top = top + 'px'; it.el.dataset.z = String(5 + i); it.top = top; pin.last = it; prevBottom = Math.max(prevBottom, top + it.el.offsetHeight); prevTop = top; return;
        }
        let top = Math.max(it.y, prevBottom + 14);
        it.el.style.top = top + 'px'; it.el.dataset.z = String(5 + i); it.top = top; prevTop = top; prevBottom = Math.max(prevBottom, top + it.el.offsetHeight);
        pin = settled(it) ? { ref: it.m.ref, last: it, n: 0 } : null;
      });
      this.raise();
      const need = prevBottom + 240; if (this.sheet.offsetHeight < need) this.sheet.style.minHeight = need + 'px';
      this.tops = H.$$('.blk', this.text).map((el) => ({ i: +el.dataset.i, top: el.offsetTop, h: el.offsetHeight }));
      this.textTop = 0; // block offsetTops are already measured from the sheet (the positioned ancestor), which sits at the scroll origin
    }
    /* ---- the chain: one cell per paragraph; a red seta per note of hers; a dotted blue bud per slip ---- */
    buildChain() {
      const bs = this.blocks, cells = [], map = [];
      bs.forEach((b, i) => {
        if (b.kind === 'fn') { const c = cells[cells.length - 1]; if (c) { c.foot = (c.foot || 0) + 1; c.ids.push(b.id); } return; }
        cells.push({ len: Math.max(4, b.words != null ? b.words : H.wc(b.text)), ids: [b.id], i, b }); map.push(i);
      });
      if (!cells.length) { this.chainEl.innerHTML = ''; return; }
      const Hh = Math.max(240, innerHeight - 196 - 104), lay = M.chain({ cells, height: Math.min(Hh, cells.length * 46 + 30), width: 10, gap: cells.length > 60 ? 1.5 : 3, minCell: cells.length > 60 ? 2.5 : 5 });
      let s = '';
      for (const c of lay.cells) {
        const cell = c.c, y = c.y, h = c.h;
        const notes = this.ann.filter((a) => cell.ids.includes(a.target)), slips = this.slips.filter((x) => cell.ids.includes(x.m.ref) || (this.cfg.editable && x.m.ref === cell.b.id));
        s += '<g class="cell" data-i="' + cell.i + '"><path class="cb" d="' + c.d + '"/>';
        if (h > 9) s += '<path class="gd" d="M-5 ' + M.r1(y + h / 2) + 'h10"/>';
        if (h > 26) s += '<path class="gd" d="M-5 ' + M.r1(y + 4) + 'h10M-5 ' + M.r1(y + h - 4) + 'h10"/>';
        notes.forEach((a, k) => { const yy = y + Math.min(h - 1.5, 1.5 + (k + 0.5) * (h / (notes.length))), L = 15 + ((this.keyOf[a.id] * 7) % 4) * 3 + Math.min(14, (a.note || '').length / 14); s += '<path class="seta" d="M5 ' + M.r1(yy) + 'q' + M.r1(L * 0.5) + ' -1 ' + M.r1(L) + ' ' + M.r1(3 + L * 0.16) + '"/>'; });
        slips.forEach((x, k) => { const yy = y + Math.min(h - 2, 3 + k * 9), cx = -16 - (k % 2) * 7; s += '<path class="stalk" d="M-5 ' + M.r1(yy) + 'H' + (cx + 4) + '"/><circle class="bud' + (x.m.state === 'kept' ? ' kept' : '') + ' ag-' + x.m.agent + '" cx="' + cx + '" cy="' + M.r1(yy) + '" r="3.4"/>'; });
        if (cell.foot) s += '<path class="foot" d="M-5 ' + M.r1(y + h - 2) + 'q-5 1 -5 6q0 4 3 4q3 0 3 -5z"/>';
        const fb = (this.cfg.foreign || []).filter((f) => cell.ids.includes(f.ref)); if (fb.length) s += '<circle class="dsc" cx="18" cy="' + M.r1(y + h - 3) + '" r="2.6" style="' + (fb.some((f) => f.d.status === 'new') ? '' : 'stroke:var(--ink);stroke-dasharray:none;stroke-width:.8') + '"/>';
        const n = cell.b.n; if (n && (n % 5 === 0 || n === 1) && lay.cells.length > 6) s += '<text x="-30" y="' + M.r1(y + Math.min(h / 2 + 3.5, 9)) + '">' + n + '</text>';
        s += '</g>';
      }
      this.chainEl.setAttribute('width', 150); this.chainEl.setAttribute('height', lay.height + 8);
      this.chainEl.setAttribute('viewBox', '-110 -4 150 ' + (lay.height + 8));
      this.chainEl.style.right = '0px'; this.chainEl.innerHTML = s; this.onScroll(true);
    }
    onScroll(force) {
      if (!this.tops) return;
      const st = this.scroll.scrollTop, a = st + innerHeight * 0.1 - this.textTop, b = st + innerHeight * 0.86 - this.textTop;
      const on = new Set(); let firstN = null;
      for (const t of this.tops) if (t.top + t.h > a && t.top < b) { on.add(this.cellIndexOf(t.i)); if (firstN == null) firstN = t.i; }
      const key = Array.from(on).join(','); if (key === this._on && !force) return; this._on = key;
      for (const g of this.chainEl.querySelectorAll('.cell')) g.classList.toggle('on', on.has(+g.dataset.i));
      if (this.cfg.cap) this.capEl.innerHTML = this.cfg.cap(firstN == null ? 0 : firstN, this);
    }
    cellIndexOf(i) { let j = i; while (j > 0 && this.blocks[j].kind === 'fn') j--; return j; }
    scrollToBlock(i, flash) {
      const el = this.text.querySelector('[data-i="' + i + '"]'); if (!el) return;
      this.scroll.scrollTo({ top: Math.max(0, el.offsetTop + this.textTop - innerHeight * 0.3), behavior: H.reduced || flash === 'jump' ? 'auto' : 'smooth' });
      if (flash && flash !== 'jump') { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
    }
    goTo(id, quote) {
      const i = this.blocks.findIndex((b) => b.id === id); if (i < 0) return;
      if (quote) { this.found = { id, quote }; this.rerenderBlock(id); this.layout(); }
      const el = this.text.querySelector('[data-i="' + i + '"]'); const mk = this.text.querySelector('mark.found');
      const y = (mk ? this.sheetY(mk) : el.offsetTop + this.textTop);
      this.scroll.scrollTop = Math.max(0, y - innerHeight * 0.36); this.onScroll(true);
      el.classList.add('flash');
    }
    /* ---- selection → forceps ---- */
    selection() {
      const sel = getSelection(); if (!sel.rangeCount || sel.isCollapsed) return null;
      const r = sel.getRangeAt(0); if (!this.text.contains(r.commonAncestorContainer)) return null;
      const up = (n) => (n.nodeType === 1 ? n : n.parentNode).closest('.blk'); const b0 = up(r.startContainer), b1 = up(r.endContainer);
      if (!b0 || b0.dataset.b !== (b1 && b1.dataset.b)) return null;
      const quote = sel.toString().replace(/\s+/g, ' ').trim(); if (quote.length < 2) return null;
      const rects = r.getClientRects(); return { quote, ref: b0.dataset.b, rect: rects[rects.length - 1] || r.getBoundingClientRect(), blockEl: b0 };
    }
    showForceps() {
      const s = this.selection(); if (!s) { this.forceps.hidden = true; return; }
      this.sel = s; const sr = this.sheet.getBoundingClientRect(), tr = this.text.getBoundingClientRect(), f = this.forceps;
      f.innerHTML = '<div class="fq">“' + H.esc(s.quote.length > 74 ? s.quote.slice(0, 70) + '…' : s.quote) + '”</div>' +
        '<button data-f="label">type a label<kbd>N</kbd></button><button data-f="mark">mark only<kbd>M</kbd></button><hr>' +
        H.AGENTS.map((a) => '<button data-f="' + a + '"><span class="sig">' + H.svg(H.sigil(a, 1), 18, 'small') + '</span>@' + a + '<kbd>' + (a === 'claude' ? '@' : '') + '</kbd></button>').join('');
      f.hidden = false; f.style.left = (tr.right - sr.left + 16) + 'px'; f.style.top = Math.max(0, s.rect.top - sr.top - 30) + 'px';
    }
    act(what) {
      const s = this.sel || this.selection(); if (!s) return;
      if (what === 'label' || what === 'mark') this.addLabel(s, what === 'mark');
      else this.summon({ agent: what, ref: s.ref, quote: this.exact(s), prefill: '@' + what + ' ' });
      this.forceps.hidden = true;
    }
    exact(s) { const b = this.blocks.find((x) => x.id === s.ref); if (!b) return s.quote; if (b.text.includes(s.quote)) return s.quote; const sel = getSelection().toString(); return b.text.includes(sel) ? sel : s.quote; }
    addLabel(s, markOnly) {
      const b = this.blocks.find((x) => x.id === s.ref), q = this.exact(s), i = b ? b.text.indexOf(q) : -1;
      const a = { id: 'a-new-' + (++this.uid), date: A.meta.today, kind: markOnly ? 'highlight' : 'note', target: s.ref, start: Math.max(0, i), end: Math.max(0, i) + q.length, quote: q, note: '', links: [], editing: !markOnly, blockOnly: i < 0 || this.cfg.editable };
      this.ann.push(a); this.number(); getSelection().removeAllRanges();
      if (!this.cfg.editable) { this.renderText(); } this.renderLabels(); this.layout(); this.buildChain();
      if (markOnly) H.store.put('labels', this.rootId, Object.assign({}, a, { editing: false }));
      if (!markOnly) {
        const t = this.colLab.querySelector('.lab[data-a="' + a.id + '"] .lab-t'); t.contentEditable = 'plaintext-only'; t.focus();
        t.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); t.blur(); } if (e.key === 'Escape') { t.textContent = ''; t.blur(); } });
        t.addEventListener('input', () => this.layout());
        t.addEventListener('blur', () => { a.note = t.textContent.trim(); a.editing = false; t.contentEditable = 'false'; if (a.note) H.store.put('labels', this.rootId, Object.assign({}, a)); if (!a.note) { this.ann = this.ann.filter((x) => x !== a); this.number(); if (!this.cfg.editable) this.renderText(); this.renderLabels(); } this.layout(); this.buildChain(); });
      }
    }
    hot(id, on) {
      for (const el of this.text.querySelectorAll('.an')) el.classList.toggle('hot', on && el.dataset.a.split(' ').includes(id));
      for (const el of this.colLab.querySelectorAll('.lab')) { el.classList.toggle('hot', on && el.dataset.a === id); }
      this.leaders.innerHTML = '';
      if (!on) return;
      const lab = this.colLab.querySelector('.lab[data-a="' + id + '"]'), sup = this.text.querySelector('sup.key[data-a="' + id + '"]'); if (!lab || !sup) return;
      const sr = this.sheet.getBoundingClientRect(), a = sup.getBoundingClientRect(), b = lab.getBoundingClientRect(), tr = this.text.getBoundingClientRect();
      const x0 = a.right - sr.left + 2, y0 = a.top - sr.top + 5, x1 = b.left - sr.left - 4, y1 = b.top - sr.top + 8, xm = tr.right - sr.left + 18;
      this.leaders.innerHTML = '<path d="M' + x0 + ' ' + y0 + 'H' + xm + 'L' + (xm + 12) + ' ' + y1 + 'H' + x1 + '"/>';
    }
    stepNote(dir) {
      const keys = H.$$('sup.key', this.text); if (!keys.length) return;
      this._ni = ((this._ni == null ? (dir > 0 ? -1 : 0) : this._ni) + dir + keys.length) % keys.length;
      const k = keys[this._ni]; this.scroll.scrollTo({ top: Math.max(0, this.sheetY(k) - innerHeight * 0.36), behavior: 'auto' }); this.onScroll(); this.hot(k.dataset.a, true);
    }
    bind() {
      let raf = 0;
      this.scroll.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; this.onScroll(); }); }, { passive: true });
      this.chainEl.addEventListener('click', (e) => { const g = e.target.closest('.cell'); if (g) this.scrollToBlock(+g.dataset.i, true); });
      this.chainEl.addEventListener('mousemove', (e) => {
        const g = e.target.closest('.cell'); if (!g) { H.tip(null); return; }
        const b = this.blocks[+g.dataset.i], ids = [b.id].concat(this.blocks.filter((x) => x.parent === b.id).map((x) => x.id));
        const nn = this.ann.filter((a) => ids.includes(a.target)).length, ns = this.slips.filter((s) => ids.includes(s.m.ref)).length;
        H.tip('<b>' + (this.cfg.unit || '¶') + ' ' + b.n + '</b> · ' + (b.words || H.wc(b.text)) + ' words' + (nn ? ' · ' + nn + ' note' + (nn > 1 ? 's' : '') + ' of hers' : '') + (ns ? ' · ' + ns + ' slip' + (ns > 1 ? 's' : '') : '') + '<br><i>' + H.esc(b.text.slice(0, 64)) + '…</i>', e.clientX, e.clientY);
      });
      this.chainEl.addEventListener('mouseleave', () => H.tip(null));
      this.sheet.addEventListener('mouseover', (e) => {
        const k = e.target.closest('sup.key, .lab, .an'); if (!k) return;
        const id = k.classList.contains('an') ? k.dataset.a.split(' ')[0] : k.dataset.a; this.hot(id, true);
        k.addEventListener('mouseleave', () => this.hot(id, false), { once: true });
      });
      this.text.addEventListener('click', (e) => { const k = e.target.closest('sup.key'); if (k) { const lab = this.colLab.querySelector('.lab[data-a="' + k.dataset.a + '"]'); if (lab) this.hot(k.dataset.a, true); } });
      this._sel = () => { clearTimeout(this._st); this._st = setTimeout(() => { if (!this.forceps.matches(':hover')) this.showForceps(); }, 140); };
      document.addEventListener('selectionchange', this._sel);
      this.forceps.addEventListener('mousedown', (e) => { e.preventDefault(); const b = e.target.closest('button'); if (b) this.act(b.dataset.f); });
    }
    destroy() { document.removeEventListener('selectionchange', this._sel); clearTimeout(this._st); clearTimeout(this._sc); }
    key(e) {
      const k = e.key;
      if (k === '@') { const s = this.selection(); if (s) { this.sel = s; this.summon({ agent: 'claude', ref: s.ref, quote: this.exact(s), prefill: '@' }); } else { const i = this.onBlock(); this.summon({ agent: 'claude', ref: this.blocks[i].id, quote: null, prefill: '@' }); } return true; }
      if ((k === 'n' || k === 'N') && this.selection()) { this.act('label'); return true; }
      if ((k === 'm' || k === 'M') && this.selection()) { this.act('mark'); return true; }
      if (k === 'j') { this.stepNote(1); return true; }
      if (k === 'J') { this.stepNote(-1); return true; }
      if (k === 'k' || k === 'K') { const live = this.slips.slice().reverse().find((s) => ['open', 'streaming', 'thinking'].includes(s.m.state)); if (live) live.keepWhenReady(); else H.note && H.note('Nothing to keep: no answer is open on this leaf.'); return true; }
      if (k === ' ' || k === 'PageDown') { this.scroll.scrollBy({ top: innerHeight * 0.8 }); return true; }
      if (k === 'PageUp') { this.scroll.scrollBy({ top: -innerHeight * 0.8 }); return true; }
      if (k === 'ArrowDown') { this.scroll.scrollBy({ top: 64 }); return true; }
      if (k === 'ArrowUp') { this.scroll.scrollBy({ top: -64 }); return true; }
      if (k === 'Home') { this.scroll.scrollTop = 0; return true; }
      if (k === 'End') { this.scroll.scrollTop = 1e7; return true; }
      return false;
    }
    onBlock() { const st = this.scroll.scrollTop + innerHeight * 0.36 - this.textTop; let best = 0; for (const t of this.tops) if (t.top <= st) best = t.i; return best; }
  }
  H.Leaf = Leaf;
})();

/* Legenda — margin.js : the two margins of a text leaf.
 * Inner margin: hers (ink, her hand). Outer margin: the agents' (pencil, tipped-in slips).
 * Position is provenance.
 */
(function () {
  'use strict';
  const LG = window.LG, A = LG.A, el = LG.el;
  const NAMES = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };
  const KINDS = { interpretation: 'a reading', hypothesis: 'a hypothesis', understanding: 'an understanding', research: 'research', gloss: 'gloss', discovery: 'a graft' };

  /* the ductus rule: a vertical line drawn in each hand's own stroke */
  function ductusURL(agent) {
    const col = LG.ink(agent);
    let body;
    if (agent === 'claude') body = '<path d="M4.5 1.5V8M4.5 8L7 10.4M4.5 12V16.5" stroke-width="1.5"/><path d="M2.6 0L4.5 1.6" stroke-width=".7"/>';
    else if (agent === 'codex') body = '<path d="M2.5 0V6H7V12H2.5V18" stroke-width="1.15" stroke-linecap="square"/>';
    else body = '<circle cx="4.6" cy="9" r="2.7" stroke-width="1"/><path d="M4.6 0V6.3M4.6 11.7V18" stroke-width=".8"/>';
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="18" fill="none" stroke="' + col + '">' + body + '</svg>';
    return 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")';
  }
  function ductus(agent) { return el('div', { class: 'ductus', style: { backgroundImage: ductusURL(agent), backgroundRepeat: 'repeat-y' } }); }
  function siglum(agent, size) { return LG.Asemic.svgLine(agent, NAMES[agent], size || 23); }

  /* one of her notes */
  function human(a, key, anchor) {
    const y = LG.year(a.date);
    const n = el('div', { class: 'mn mn-human' + (y <= 2014 ? ' older' : y <= 2019 ? ' old' : ''), 'data-for': a.id });
    const kd = el('div', { class: 'kd' });
    kd.append(el('span', { class: 'kn', text: key }), el('span', { text: LG.fmtDate(a.date) }));
    if (a.kind !== 'note' && a.kind !== 'highlight') kd.append(el('span', { class: 'kind', text: a.kind }));
    n.append(kd);
    if (a.note) { const t = el('div', { class: 't', html: LG.md(a.note) }); lead(t); n.append(t); }
    (a.links || []).forEach((id) => { if (A.get(id)) n.append(el('a', { class: 'see', text: A.label(id), onclick: () => LG.follow(id) })); });
    n._anchor = anchor;
    return n;
  }

  /* her notes open in her hand, as a signature, and go on in type she can read for hours */
  function lead(t, n) {
    n = n || 3;
    const w = document.createTreeWalker(t, NodeFilter.SHOW_TEXT);
    const tn = w.nextNode(); if (!tn) return t;
    const m = /^(\s*\S+(?:\s+\S+){0,2})/.exec(tn.nodeValue); if (!m) return t;
    let head = m[1];
    const cut = head.search(/[.;:!?—]/); if (cut > 0) head = head.slice(0, cut + 1);
    const sp = el('span', { class: 'lead', text: head });
    tn.nodeValue = tn.nodeValue.slice(head.length);
    tn.parentNode.insertBefore(sp, tn);
    return t;
  }
  /* an agent's slip. o: { agent, id, kind, meta, paras[], sealed, date, sees[], mem[], anchor, more } */
  function slip(o) {
    const s = el('div', { class: 'slip ' + o.agent + (o.sealed ? ' sealed' : ''), 'data-id': o.id || '' });
    s.append(ductus(o.agent));
    const sig = el('div', { class: 'sig' });
    sig.append(siglum(o.agent));
    const nm = el('span', { class: 'nm' });
    nm.append((o.key ? o.key + ' · ' : '') + NAMES[o.agent], el('i', { text: o.meta || KINDS[o.kind] || '' }));
    sig.append(nm);
    s.append(sig);
    const body = el('div', { class: 'body' });
    (o.paras || []).forEach((p) => body.append(el('p', { html: LG.md(p) })));
    s.append(body);
    if (o.sees) o.sees.forEach((x) => s.append(el('a', { class: 'see', text: x.label, onclick: (e) => { e.stopPropagation(); LG.follow(x.to); } })));
    if (o.mem && o.mem.length) s.append(el('div', { class: 'mem', text: 'written to memory: ' + o.mem.join(', ') }));
    if (o.hers) s.append(el('div', { class: 'hers', html: LG.md(o.hers) }));
    s._anchor = o.anchor;
    if (o.sealed) {
      const note = el('div', { class: 'sealnote', text: 'unread · written ' + LG.fmtDate(o.date) });
      s.append(note);
      // veil once it is in the document
      s._seal = () => { LG.Asemic.veil(body, o.agent); };
      const open = () => {
        if (!s.classList.contains('sealed')) return;
        s.classList.remove('sealed');
        LG.Asemic.resolve(body, { rate: 26 }).then(() => { if (o.onOpen) o.onOpen(); });
        if (o.id) LG.markRead(o.id);
        note.className = 'first'; note.textContent = 'first read ' + LG.fmtDate(A.meta.today);
      };
      s.addEventListener('click', open);
      s._open = open;
    } else if (o.id && LG.state.firstRead[o.id]) s.append(el('div', { class: 'first', text: 'first read ' + LG.fmtDate(LG.state.firstRead[o.id]) }));
    if (o.more) s.append(el('a', { class: 'see', text: o.more.label, onclick: (e) => { e.stopPropagation(); LG.follow(o.more.to); } }));
    return s;
  }

  /* stack the notes of each margin beside their anchors */
  function layout(leafEl) {
    const base = leafEl.getBoundingClientRect().top;
    let maxB = 0;
    LG.$$('.margin', leafEl).forEach((m) => {
      const items = Array.from(m.children).filter((c) => c._anchor && !c.classList.contains('ghost'));
      items.forEach((it, i) => { const a = it._anchor(); it._y = a ? a.getBoundingClientRect().top - base : 0; it._i = i; });
      items.sort((a, b) => a._y - b._y || a._i - b._i);
      const gap = (it) => (it.classList.contains('slip') ? 22 : 15);
      // a slip being written is pinned level with its words; everything else makes room around it
      const pin = items.find((it) => it._pin);
      const pTop = pin ? Math.max(m.classList.contains('theirs') ? (leafEl._floor || 0) : 0, pin._y - 6) : 0, pBot = pin ? pTop + pin.offsetHeight + 26 : 0;
      if (pin) pin.style.top = pTop + 'px';
      let y = m.classList.contains('theirs') ? (leafEl._floor || 0) : 0;
      for (const it of items) {
        if (it === pin) continue;
        let top = Math.max(it._y - 4, y);
        if (pin && top < pBot && top + it.offsetHeight + gap(it) > pTop) top = Math.max(top, pBot);
        it.style.top = top + 'px';
        y = top + it.offsetHeight + gap(it);
      }
      maxB = Math.max(maxB, y, pBot);
    });
    leafEl.style.minHeight = maxB + 140 + 'px';
    LG.$$('.slip.sealed', leafEl).forEach((s) => { if (s._seal) { s._seal(); s._seal = null; } });
  }

  /* text with ranges -> html. anns: [{ start, end, cls, attr, key, keyCls }], ems: [[s, e]]. sep splits into wrappers. */
  function ranges(text, anns, ems, wrap) {
    const cuts = new Set([0, text.length]);
    anns.forEach((a) => { cuts.add(LG.clamp(a.start, 0, text.length)); cuts.add(LG.clamp(a.end, 0, text.length)); });
    (ems || []).forEach((e) => { cuts.add(e[0]); cuts.add(e[1]); });
    let sepRe = null;
    if (wrap) { sepRe = new RegExp(wrap.sep, 'g'); let m; while ((m = sepRe.exec(text))) { cuts.add(m.index); cuts.add(m.index + m[0].length); } }
    const pts = Array.from(cuts).sort((a, b) => a - b);
    let html = wrap ? wrap.open(0) : '', wi = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const s = pts[i], e = pts[i + 1], piece = text.slice(s, e);
      if (wrap && new RegExp('^(?:' + wrap.sep + ')$').test(piece)) { html += wrap.close + wrap.open(++wi); continue; }
      const act = anns.filter((a) => a.start <= s && a.end >= e);
      const em = (ems || []).some((r) => r[0] <= s && r[1] >= e);
      let h = LG.esc(piece);
      if (em) h = '<em>' + h + '</em>';
      if (act.length) h = '<span class="an ' + act.map((a) => a.cls).join(' ') + '" data-a="' + act.map((a) => a.id).join(' ') + '">' + h + '</span>';
      html += h;
      anns.forEach((a) => { if (a.end === e && a.key != null) html += '<sup class="k ' + (a.keyCls || '') + '" data-a="' + a.id + '">' + a.key + '</sup>'; });
    }
    return html + (wrap ? wrap.close : '');
  }

  /* character offset of a DOM position inside a block, ignoring key numerals */
  function offsetIn(block, node, off) {
    const w = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement.closest('.k, .pn, .lno, .who, .fm, svg') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
    let total = 0;
    while (w.nextNode()) {
      const n = w.currentNode;
      if (n === node) return total + off;
      total += n.nodeValue.length;
    }
    // node may be an element: count text before it
    if (node.nodeType === 1) { const r = document.createRange(); r.selectNodeContents(block); r.setEnd(node, off); return r.toString().length; }
    return total;
  }

  /* hover links between a mark in the text and its note */
  function wire(leafEl) {
    const find = (id) => LG.$$('[data-for="' + id + '"], .slip[data-id="' + id + '"]', leafEl);
    leafEl.addEventListener('mouseover', (e) => {
      const t = e.target.closest('[data-a]');
      if (t) t.dataset.a.split(' ').forEach((id) => { find(id).forEach((n) => n.classList.add('hot')); });
      const n = e.target.closest('.mn[data-for], .slip[data-id]');
      if (n) { const id = n.dataset.for || n.dataset.id; LG.$$('.an[data-a~="' + id + '"]', leafEl).forEach((s) => s.classList.add('hot')); }
    });
    leafEl.addEventListener('mouseout', (e) => {
      const t = e.target.closest('[data-a]');
      if (t) t.dataset.a.split(' ').forEach((id) => { find(id).forEach((n) => n.classList.remove('hot')); });
      const n = e.target.closest('.mn[data-for], .slip[data-id]');
      if (n) { const id = n.dataset.for || n.dataset.id; LG.$$('.an.hot', leafEl).forEach((s) => s.classList.remove('hot')); }
    });
  }

  LG.Margin = { layout, human, slip, lead, ductus, siglum, ranges, offsetIn, wire, NAMES, KINDS };
})();

// reader.js — the page at 1:1. The measure is flat and still; the hand has the left margin,
// the screens have the right, and the fore-edge is a one-row-per-line proof of how the text has been read.
(function () {
  'use strict';
  const A = PP.A, h = PP.h, esc = PP.esc;
  const R = (PP.surfaces.reader = {});
  let st = null;

  /* ---------- how well a book is known → the cell it is printed at ---------- */
  PP.know = w => Math.max(0, Math.min(1, w.progress * (w.timesRead >= 2 ? 1 : 0.86) * (w.status === 'abandoned' ? 0.6 : 1)));
  const LADDER = [1, 2, 3, 4, 6, 8, 12, 16];
  PP.cellOf = w => LADDER[Math.round((1 - PP.know(w)) * 7)];
  const byAcq = A.works.slice().sort((a, b) => a.acquired < b.acquired ? -1 : 1);
  PP.worldX = id => { const i = byAcq.findIndex(w => w.id === id); return ((i < 0 ? 40 : i) + 0.5) / byAcq.length * PLATES.COAST.aspect; };

  /* ---------- ranges → spans: every mark in running text is a range on a block ---------- */
  // ranges: [{start,end,cls,attr,val}]; overlapping ranges are flattened into single-level spans
  PP.renderRanges = function (text, ranges, from = 0, to = text.length) {
    const cuts = new Set([from, to]);
    for (const r of ranges) { if (r.end <= from || r.start >= to) continue; cuts.add(Math.max(from, r.start)); cuts.add(Math.min(to, r.end)); }
    const pts = [...cuts].sort((a, b) => a - b);
    let out = '';
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], act = ranges.filter(r => r.start <= a && r.end >= b && r.start < r.end);
      const s = esc(text.slice(a, b));
      if (!act.length) { out += s; continue; }
      const cls = [...new Set(act.map(r => r.cls).join(' ').split(' '))].join(' ');
      const attrs = {};
      for (const r of act) if (r.attr) attrs[r.attr] = (attrs[r.attr] ? attrs[r.attr] + ' ' : '') + r.val;
      const first = act.filter(r => r.start === a).map(r => r.cls.split(' ')[0] + '-a').join(' ');
      const last = act.filter(r => r.end === b).map(r => r.cls.split(' ')[0] + '-z').join(' ');
      out += `<span class="${cls} ${first} ${last}"${Object.entries(attrs).map(([k, v]) => ` ${k}="${v}"`).join('')}>${s}</span>`;
    }
    return out;
  };

  function rangesFor(id, block) {
    const text = A.textOf(id), out = [];
    const anns = A.annotationsOn(id).concat(PP.state.userAnns.filter(u => u.target === id));
    for (const a of anns) if (a.target === id) out.push({ start: a.start, end: a.end, cls: 'an an-' + a.kind, attr: 'data-a', val: a.id });
    for (const s of A.summons) if (s.anchor.ref === id) {
      const l = A.locate(id, s.anchor.quote);
      if (l && !(st && st.replay === s.id)) out.push({ start: l.start, end: l.end, cls: 'sum sum-' + SCR.agentScreen[s.agent], attr: 'data-s', val: s.id });
    }
    for (const d of A.discoveries) for (const n of d.nodes) if (n.ref === id) {
      const l = A.locate(id, n.quote), s = PP.discStatus(d);
      if (l && s !== 'dismissed') out.push({ start: l.start, end: l.end, cls: 'dq dq-' + s, attr: 'data-d', val: d.id });
    }
    if (st) for (const r of st.runs) if (r.target === id) out.push({ start: r.start, end: r.end, cls: 'sum ' + (r.cls || 'sum-pending'), attr: 'data-run', val: r.id });
    const em = block && block.em;
    if (em && typeof em[0] === 'object' && typeof em[0][0] === 'number') for (const [s, e] of em) out.push({ start: s, end: e, cls: 'em' });
    return { text, ranges: out };
  }

  function blockHTML(b) {
    if (b.type === 'stanza') {
      const { text, ranges } = rangesFor(b.id, b);
      let off = 0;
      return '<div class="stanza">' + b.lines.map(l => {
        const s = off, e = off + l.text.length; off = e + 1;
        return `<div class="vl"><span class="ln bit q">${l.n % 3 === 1 || b.lines.length < 3 ? l.n : ''}</span>${PP.renderRanges(text, ranges, s, e)}</div>`;
      }).join('') + '</div>';
    }
    const { text, ranges } = rangesFor(b.id, b);
    const sp = b.type === 'speech' ? `<span class="spk sc">${esc(b.speaker)}.</span> ` : '';
    const hang = /^[“‘]/.test(text) ? ' hang' : '';
    return `<p class="${hang}">${sp}${PP.renderRanges(text, ranges)}</p>`;
  }

  function fnHTML(f) {
    const { text, ranges } = rangesFor(f.id, null);
    if (f.em) { let off = 0; f.paragraphs.forEach((p, i) => { (f.em[i] || []).forEach(([s, e]) => ranges.push({ start: off + s, end: off + e, cls: 'em' })); off += p.length + 2; }); }
    let off = 0;
    return `<span class="fn-mark">${esc(f.mark)}</span>` + f.paragraphs.map(p => { const s = off; off += p.length + 2; return `<p data-off="${s}">${PP.renderRanges(text, ranges, s, s + p.length)}</p>`; }).join('');
  }

  /* ---------- machine margin items (shared with the Studio) ---------- */
  PP.mi = {
    interp(ag, it, relayout) {
      const scr = SCR.agentScreen[ag.id];
      const el = h('div', { class: 'mi interp', 'data-agent': ag.id, 'data-id': it.id, tabindex: '0',
        'data-st': `${PP.agentName[ag.id]} · A READING ON FILE · CONFIDENCE ${it.confidence.toFixed(2)} · CLICK TO RESOLVE` });
      el._ord = 5;
      el.append(h('i', { class: 'bar scr', 'data-scr': scr, 'data-k': String(it.confidence) }),
        h('div', { class: 'mi-h bit' }, `${PP.agentName[ag.id]} · READING · ${it.confidence.toFixed(2)} · ${PP.bitDate(it.date)}`),
        h('div', { class: 'mi-t rd ' + PP.grade(it.confidence) }, it.title),
        h('div', { class: 'mi-x rd', html: PP.md(it.text) }),
        h('a', { class: 'mi-go bit q', href: PP.hrefOf(it.id) }, it.id.toUpperCase() + ' · IN MEMORY →'));
      el.addEventListener('click', ev => { if (ev.target.closest('a')) return; el.classList.toggle('open'); relayout && relayout(); });
      return el;
    },
    gloss(s) {
      const scr = SCR.agentScreen[s.agent], mem = s.residue.memory.map(id => A.get(id)).find(m => m && m.confidence != null);
      const conf = mem ? mem.confidence : s.agent === 'codex' ? 0.95 : 0.8;
      const el = h('div', { class: 'mi gloss', 'data-agent': s.agent, 'data-s': s.id });
      el._ord = 1;
      el.append(h('i', { class: 'bar scr', 'data-scr': scr, 'data-k': String(conf) }),
        h('div', { class: 'mi-h bit' }, `${PP.agentName[s.agent]} · GLOSS · ${conf.toFixed(2)} · ${PP.bitDate(s.date)}`),
        h('div', { class: 'mi-ask' }, s.prompt.replace(/^(@\w+\s*)+/, '')),
        h('div', { class: 'mi-t rd ' + PP.grade(conf) }, s.residue.gloss.replace(/\s*—\s*\w+\s*$/, '')),
        h('div', { class: 'mi-refs rd' }, s.residue.crossrefs.map(c => h('a', { href: PP.hrefOf(c.to) || '#', 'data-st': 'CROSS-REFERENCE · ' + (A.label(c.to) || c.to).toUpperCase() }, '→ ' + c.label))),
        h('div', { class: 'mi-mem bit q' }, 'IN MEMORY · ' + s.residue.memory.join(' · ').toUpperCase()));
      return el;
    },
    disc(d) {
      const status = PP.discStatus(d);
      if (status === 'dismissed') return null;
      const el = h('a', { class: 'mi disc', href: '#discovery/' + d.id, 'data-status': status, 'data-agent': d.agent,
        'data-st': `${status === 'new' ? 'OUT OF REGISTER · NEW' : status.toUpperCase()} · ${d.title.toUpperCase()} · ${PP.agentName[d.agent]} ${d.strength.toFixed(2)} · OPEN THE PROGRESSIVE` });
      el._ord = 9;
      el.innerHTML = PP.reg(15, status === 'new' ? [3, -2] : status === 'contested' ? [2, 2] : null) +
        `<span class="bit">${d.id.toUpperCase()} · ${status === 'new' ? 'NEW' : status.toUpperCase()}</span><span class="rd ${PP.grade(d.strength)}">${esc(d.title)}</span>`;
      return el;
    },
  };

  /* ---------- which text ---------- */
  function resolve(arg) {
    const [a, b] = (arg || '').split('/');
    let text = null, focus = null, work = null;
    const t = a ? A.get(a) : null;
    if (t && A.typeOf(a) === 'text') text = t;
    else if (t && A.typeOf(a) === 'work') {
      work = t;
      if (t.anchorTexts.length) text = A.get(t.anchorTexts[0]);
      else text = { id: t.id, workId: t.id, pseudo: true, title: t.title, label: t.passages.length ? 'Extracts copied out' : 'Shelf record', form: 'prose', author: t.author,
        blocks: t.passages.map(p => p.form === 'verse'
          ? { id: p.id, n: p.n, type: 'stanza', loc: p.loc, lines: p.text.split('\n').map((x, i) => ({ n: i + 1, text: x })) }
          : { id: p.id, n: p.n, type: 'para', loc: p.loc, text: p.text }), footnotes: [], words: 0 };
    }
    if (!text) text = A.get('t-moby-dick-42');
    work = work || A.get(text.workId);
    if (b) focus = /^p-/.test(b) ? b : text.id + ':' + b;
    return { text, work, focus };
  }

  /* ---------- mount ---------- */
  R.mount = async function (host, arg, opts) {
    const { text, work, focus } = resolve(arg);
    st = { host, text, work, runs: [], replay: null, summonRoute: opts.route === 'summon' };
    if (st.summonRoute) st.replay = 's-01';
    const scroller = (st.scroller = h('div', { class: 'reader scroller' }));
    const fore = (st.fore = h('canvas', { class: 'fore' })), win = (st.win = h('i', { class: 'fore-win' }));
    host.append(scroller, fore, win);

    // head
    const cell = PP.cellOf(work), anchors = A.texts;
    const head = h('header', { class: 'r-head' });
    const desk = h('div', { class: 'r-desk bit' }, h('div', { class: 'q' }, 'ON THE DESK · [ ] TO TURN'),
      anchors.map(t2 => h('a', { href: '#reader/' + t2.id, class: t2.id === text.id ? 'on' : '', 'data-st': (A.get(t2.workId).short + ' · ' + t2.title + ' · ' + t2.words + ' WORDS').toUpperCase() },
        h('i'), A.get(t2.workId).short.replace(/,.*$/, '') + ' · ' + t2.short)));
    // the column: one picture the height of the window, printed in her ink, resolved as far as she has read
    st.rp = PP.column(host, {
      num: (text.label || '').match(/\d+/) ? (text.label || '').match(/\d+/)[0] : (work.title.replace(/^(The|A)\s+/, '')[0]),
      cap: `PL.${String(A.works.indexOf(work) + 1).padStart(2, '0')} · ${work.timesRead > 1 ? 'READ ×' + work.timesRead : Math.round(work.progress * 100) + '% READ'} · CELL ${cell} · RESOLVED AS FAR AS YOU HAVE READ`,
      cell, scroller,
      plate: work.id === 'w-moby-dick' || /moby/.test(work.id) ? { scene: 'whale', A: [0.62, 0.16, 0.90, 1.32], world: 'column-whale' } : { scene: 'coast', world: 'column-coast', x: PP.worldX(work.id) },
    });
    head.append(
      h('div', { class: 'r-kicker sc' }, text.pseudo ? text.label : (text.label || '')),
      h('h1', null, text.pseudo ? work.title : text.title),
      h('div', { class: 'r-by', html: `<em>${esc(work.title)}</em> · ${esc(work.author)}${work.translator ? ', tr. ' + esc(work.translator) : ''} · ${esc(work.yearLabel)}` }),
      desk);
    scroller.append(head);

    // body: text column + two margin layers
    const body = (st.body = h('div', { class: 'r-body' }));
    const col = (st.col = h('div', { class: 'r-text form-' + text.form }));
    const hand = (st.hand = h('div', { class: 'layer hand' })), mach = (st.mach = h('div', { class: 'layer mach' }));
    body.append(hand, col, mach);
    scroller.append(body);
    const fnBy = {};
    (text.footnotes || []).forEach(f => { (fnBy[f.block] = fnBy[f.block] || []).push(f); });
    if (!text.blocks.length) col.append(h('p', { class: 'r-none' }, 'No text of this book is on file. It is on the shelf in paper; what Alexandria holds is the record of it and of her reading.'));
    text.blocks.forEach((b, i) => {
      if (b.loc) col.append(h('div', { class: 'r-loc sc' }, b.loc));
      const el = h('div', { class: 'blk' + (i === 0 || b.loc || text.form !== 'prose' ? ' first' : ''), 'data-id': b.id, html: `<span class="pn bit q">${b.n}</span>` + blockHTML(b) });
      col.append(el);
      (fnBy[b.id] || []).forEach(f => col.append(h('aside', { class: 'fn', 'data-id': f.id, html: fnHTML(f) })));
    });
    if (text.source) col.append(h('div', { class: 'r-colophon bit q' }, `${text.source.name} EBOOK #${text.source.ebook} · ${text.words.toLocaleString('en-GB')} WORDS · ${text.blockCount} BLOCKS · ${A.annotationsOn(text.id).length} OF HER MARKS · SET IN NEWSREADER`));
    if (work.note) col.append(h('div', { class: 'r-note' }, h('span', { class: 'sc' }, 'her shelf note'), h('br'), work.note));

    buildMargins();
    drawPlate();
    wire();
    await new Promise(r => requestAnimationFrame(r));
    R.layout();
    PP.coords(`${text.id.toUpperCase()} · 1:1 · SELECT, THEN @ SUMMON · N NOTE · H HIGHLIGHT · G TO GRAPH`);
    if (focus) R.focus(focus, false);
    if (st.summonRoute) replay();
  };

  R.update = function (arg) {
    const { text, focus } = resolve(arg);
    if (!st || text.id !== st.text.id) return false;
    if (focus) R.focus(focus, true);
  };

  R.unmount = function () { if (PP.Summon.active) PP.Summon.active.close(true); st = null; };
  R.onTheme = function () { if (!st) return; drawPlate(); requestAnimationFrame(() => R.layout()); };
  R.onPlates = function () { if (st) requestAnimationFrame(() => { R.layout(); }); };

  function drawPlate() { if (st && st.rp) st.rp.draw(true); }

  /* ---------- margins ---------- */
  function anchorOf(sel) { return st.col.querySelector(sel); }

  function handNote(a) {
    const el = h('div', { class: 'hn' + (a.note ? '' : ' tick'), 'data-a': a.id, 'data-kind': a.kind });
    el._anchor = anchorOf(`[data-a~="${a.id}"]`);
    el._ord = +new Date(a.date);
    const kind = { note: '', highlight: a.note ? '' : 'marked', crossref: 'cf.', objection: 'objection', question: 'question' }[a.kind] || '';
    el.append(h('div', { class: 'hn-d sc' }, PP.softDate(a.date) + (kind ? ' · ' + kind : '')));
    if (a.note || a.user) {
      const t = h('div', { class: 'hn-t', html: PP.md(a.note || '') });
      if (a.user) {
        t.contentEditable = 'plaintext-only'; t.spellcheck = false; t.dataset.ph = 'your note';
        t.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter' || ev.key === 'Escape') { ev.preventDefault(); t.blur(); } });
        t.addEventListener('input', () => { a.note = t.textContent; R.layout(); });
        t.addEventListener('blur', () => { a.note = t.textContent.trim(); R.layout(); drawFore(); PP.save(); });
      }
      el.append(t);
    }
    if (a.links && a.links.length) el.append(h('div', { class: 'hn-l' }, a.links.map(id =>
      h('a', { href: PP.hrefOf(id) || '#', 'data-st': 'HER LINK · ' + (A.label(id) || id).toUpperCase() }, '→ ' + PP.shortLabel(id)))));
    return el;
  }

  function buildMargins() {
    const { text } = st;
    st.hand.innerHTML = ''; st.mach.querySelectorAll('.mi:not(.plate):not(.gloss.live):not(.killed)').forEach(e => e.remove());
    const targets = text.blocks.map(b => b.id).concat((text.footnotes || []).map(f => f.id));
    const anns = [];
    for (const id of targets) for (const a of A.annotationsOn(id).concat(PP.state.userAnns.filter(u => u.target === id))) if (a.target === id) anns.push(a);
    anns.forEach(a => st.hand.append(handNote(a)));

    // machine margin: readings filed against a block, residues of past summonses, discovery marks
    const hush = st.replay ? A.get(st.replay).residue.memory : [];
    for (const ag of A.agents) for (const it of ag.memory.interpretations) {
      const whole = it.target === text.id, inText = whole || targets.includes(it.target);
      if (!inText || hush.includes(it.id)) continue;
      const el = PP.mi.interp(ag, it, R.layout);
      el._anchor = whole ? st.col.querySelector('.blk') : st.col.querySelector(`[data-id="${it.target}"]`);
      st.mach.append(el);
    }
    const reprinted = new Set(PP.state.glosses.map(g => g.script));
    for (const s of A.summons) {
      if (!targets.includes(s.anchor.ref) || st.replay === s.id || reprinted.has(s.id)) continue;
      const el = PP.mi.gloss(s);
      el._anchor = anchorOf(`[data-s~="${s.id}"]`);
      st.mach.append(el);
    }
    for (const rec of PP.state.glosses) {
      if (rec.surface === 'studio' || !targets.includes(rec.block)) continue;
      const el = PP.Summon.glossFrom(rec);
      el._anchor = st.col.querySelector(`[data-id="${rec.block}"]`);
      st.mach.append(el);
    }
    const seen = new Set();
    for (const d of A.discoveries) for (const n of d.nodes) {
      if (!targets.includes(n.ref) || seen.has(d.id + n.ref)) continue;
      seen.add(d.id + n.ref);
      const el = PP.mi.disc(d);
      if (!el) continue;
      el._anchor = anchorOf(`[data-d~="${d.id}"]`) || st.col.querySelector(`[data-id="${n.ref}"]`);
      st.mach.append(el);
    }
    SCR.scan(st.mach);
  }

  R.layout = function () {
    if (!st) return;
    PP.layoutMargin(st.hand, 10); PP.layoutMargin(st.mach, 14);
    const need = Math.max(st.hand.scrollHeight, st.mach.offsetHeight ? parseFloat(st.mach.style.minHeight) || 0 : 0, parseFloat(st.hand.style.minHeight) || 0);
    st.body.style.minHeight = need + 40 + 'px';
    clearTimeout(st.ft); st.ft = setTimeout(drawFore, 60);
  };

  /* ---------- fore-edge ---------- */
  function drawFore(x) {
    const st = x && x.host ? x : stCur();
    if (!st) return;
    const cv = st.fore, H = st.host.clientHeight, W = 44, sc = st.scroller, total = sc.scrollHeight || 1;
    const [dw, dh] = PLATES.size(cv, W, H), g = cv.getContext('2d'), dpr = SCR.dpr(), u = SCR.u();
    g.clearRect(0, 0, dw, dh);
    const base = sc.getBoundingClientRect().top - sc.scrollTop, Y = el => (el.getBoundingClientRect().top - base) / total * H;
    const ink = n => PLATES.ink(n), m = SCR.maps.bayer, P = PP.state.plates;
    // text mass: one cell row per stretch of lines, in the press's screen
    if (st.own) {
      // her own text: ruled, never screened
      if (P.h) { g.fillStyle = ink('--hb');
        st.col.querySelectorAll('p').forEach(b => {
          const y0 = Math.round(Y(b) * dpr), y1 = Math.round((Y(b) + b.offsetHeight / total * H) * dpr);
          for (let y = y0; y < y1 - u; y += 3 * u) g.fillRect(0, y, (b.classList.contains('speech') ? 9 : 14) * u, u);
        }); }
    } else if (P.k) {
      g.fillStyle = ink('--k');
      st.col.querySelectorAll('.blk, .fn').forEach(b => {
        const y0 = Math.round(Y(b) * dpr), y1 = Math.round((Y(b) + b.offsetHeight / total * H) * dpr), fn = b.classList.contains('fn');
        for (let y = y0; y < y1 - u; y += u) for (let x = (fn ? 4 : 0); x < 14; x++)
          if (m.t[((y / u) % 8 | 0) * 8 + (x % 8)] < (fn ? 0.22 : 0.42)) g.fillRect(x * u, y, u, u);
      });
    }
    // her marks: solid ticks, as long as the note
    if (P.h) {
      g.fillStyle = ink('--h');
      st.hand.querySelectorAll('.hn').forEach(n => { if (!n._anchor || !st.col.contains(n._anchor)) return; const y = Math.round(Y(n._anchor) * dpr); g.fillRect(17 * u, y, Math.round(Math.min(12, 3 + n.textContent.length / 28) * u), 2 * u); });
    }
    // machine marks: patches of their own screens
    g.fillStyle = ink('--m');
    st.mach.querySelectorAll('.mi').forEach(n => {
      if (!n._anchor || !n.dataset.agent || !P[n.dataset.agent]) return;
      const mm = SCR.maps[SCR.agentScreen[n.dataset.agent]], y0 = Math.round(Y(n._anchor) * dpr), rows = n.classList.contains('plate') ? 14 : n.classList.contains('disc') ? 4 : 8;
      for (let r = 0; r < rows; r++) for (let x = 0; x < 10; x++) if (mm.t[(r % mm.n) * mm.n + (x % mm.n)] < 0.5) g.fillRect((32 + x) * u, y0 + r * u, u, u);
    });
    moveWin(st);
  }
  function moveWin(x) {
    const st = x && x.host ? x : stCur();
    if (!st) return;
    const sc = st.scroller, H = st.host.clientHeight, total = sc.scrollHeight || 1;
    st.win.style.top = Math.round(sc.scrollTop / total * H) + 'px';
    st.win.style.height = Math.max(8, Math.round(sc.clientHeight / total * H)) + 'px';
  }

  /* ---------- focus a block or a quoted span ---------- */
  R.focus = function (id, smooth) {
    const el = st.col.querySelector(`[data-id="${id}"]`);
    if (!el) return;
    const top = el.getBoundingClientRect().top - st.scroller.getBoundingClientRect().top + st.scroller.scrollTop;
    st.scroller.scrollTo({ top: Math.max(0, top - st.scroller.clientHeight * 0.3), behavior: smooth ? 'smooth' : 'auto' });
    el.classList.add('aim'); setTimeout(() => el.classList.remove('aim'), 2400);
  };

  /* ---------- selection → the four proof marks ---------- */
  function offsetIn(root, node, off) {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n, total = 0;
    while ((n = w.nextNode())) { if (n === node) return total + off; if (!n.parentNode.closest('.pn, .fn-mark, .ln, .spk')) total += n.length; }
    return total;
  }
  function readSelection() {
    const sel = getSelection();
    if (!sel.rangeCount || sel.isCollapsed) return null;
    const r = sel.getRangeAt(0);
    const sp = r.startContainer.parentNode.closest('p, .stanza'), ep = r.endContainer.parentNode.closest('p, .stanza');
    if (!sp || sp !== ep || !st.col.contains(sp)) return null;
    const host = sp.closest('.blk, .fn');
    if (!host) return null;
    const base = +(sp.dataset.off || 0);
    let a = base + offsetIn(sp, r.startContainer, r.startOffset), b = base + offsetIn(sp, r.endContainer, r.endOffset);
    const full = A.textOf(host.dataset.id);
    while (a < b && /\s/.test(full[a])) a++; while (b > a && /\s/.test(full[b - 1])) b--;
    if (b <= a) return null;
    return { target: host.dataset.id, start: a, end: b, quote: full.slice(a, b), rect: r.getBoundingClientRect(), host };
  }

  function rerender(id) {
    const host = st.col.querySelector(`[data-id="${id}"]`);
    if (!host) return;
    if (host.classList.contains('fn')) host.innerHTML = fnHTML(st.text.footnotes.find(f => f.id === id));
    else { const b = st.text.blocks.find(x => x.id === id); host.innerHTML = `<span class="pn bit q">${b.n}</span>` + blockHTML(b); }
  }

  function showTool(s) {
    hideTool();
    const t = (st.tool = h('div', { class: 'seltool bit' }));
    const mk = (k, label, fn, stx) => t.append(h('button', { class: 'mark', 'data-st': stx, onmousedown: ev => { ev.preventDefault(); fn(s); } }, h('kbd', null, k), label));
    mk('@', 'SUMMON', summonSel, '@ · CALL AN AGENT TO THESE WORDS');
    mk('N', 'NOTE', s2 => annotate(s2, 'note'), 'N · A NOTE IN YOUR HAND, IN THE LEFT MARGIN');
    mk('H', 'MARK', s2 => annotate(s2, 'highlight'), 'H · HIGHLIGHT');
    mk('G', 'TO GRAPH', toGraph, 'G · REDUCE THIS PASSAGE TO ONE CELL AND FIND IT ON THE CHART');
    st.body.append(t);
    const br = st.body.getBoundingClientRect(), cr = st.col.getBoundingClientRect();
    t.style.left = Math.round(cr.right - br.left + 12) + 'px';
    t.style.top = Math.round(s.rect.top - br.top - 2) + 'px';
  }
  function hideTool() { if (st && st.tool) { st.tool.remove(); st.tool = null; } }

  function annotate(s, kind) {
    const a = { id: 'u-' + (PP.state.userAnns.length + 1), date: A.meta.today, kind, target: s.target, start: s.start, end: s.end, quote: s.quote, note: '', links: [], user: kind === 'note' };
    PP.state.userAnns.push(a); PP.save();
    getSelection().removeAllRanges(); hideTool();
    rerender(s.target); buildMargins(); R.layout();
    if (kind === 'note') { const el = st.hand.querySelector(`[data-a="${a.id}"] .hn-t`); if (el) el.focus(); }
    PP.status(kind === 'note' ? 'YOUR NOTE · LEFT MARGIN · ENTER WHEN DONE' : 'MARKED · ' + PP.bitDate(A.meta.today), 2500);
  }

  function summonSel(s, preset) {
    const run = { id: 'p' + Date.now(), target: s.target, start: s.start, end: s.end, cls: 'sum-pending' };
    st.runs.push(run);
    getSelection().removeAllRanges(); hideTool();
    rerender(s.target);
    const els = [...st.col.querySelectorAll(`[data-run~="${run.id}"]`)];
    buildMargins();
    const live = PP.Summon.open(Object.assign({
      layer: st.mach, anchorEls: els, ref: s.target, quote: s.quote, surface: 'reader', relayout: R.layout,
      ensureRoom: (el, est) => {
        const sr = st.scroller.getBoundingClientRect(), top = els[0].getBoundingClientRect().top - sr.top;
        const over = top + est - (sr.height - 30);
        if (over > 0) st.scroller.scrollBy({ top: Math.min(over, Math.max(0, top - 70)), behavior: 'smooth' });
      },
      onCancel: () => { st.runs = st.runs.filter(r => r !== run); rerender(s.target); buildMargins(); R.layout(); },
      onDone: (rr, how) => { run.cls = how === 'killed' ? 'sum-none' : 'sum-' + SCR.agentScreen[rr.agent]; const g = st.mach.querySelector('.gloss:not([data-s])'); if (g) g.classList.add('live'); R.layout(); },
    }, preset || {}));
    R.layout();
    return live;
  }

  // Passage to node: the selected words reduce to one cell at the middle of the window, which is
  // exactly where the chart opens on that node (at ×26) before it pulls back to show the neighbourhood.
  async function toGraph(s) {
    hideTool();
    PP.status('REDUCING · ' + s.target.toUpperCase() + ' → ONE CELL', 1500);
    const pg = document.getElementById('page').getBoundingClientRect();
    const cx = Math.round(pg.left + pg.width / 2), cy = Math.round(pg.top + pg.height / 2);
    await PP.fly(s.rect, { left: cx - 4, top: cy - 4, width: 8, height: 8 }, { ink: 'var(--k)', k: 0.42, frames: 6 });
    PP.go('#graph/' + s.target);
  }

  // #summon: the recorded summons of 19 March 2025, replayed at its place
  async function replay() {
    const s = A.get('s-01'), l = A.locate(s.anchor.ref, s.anchor.quote);
    const host = st.col.querySelector(`[data-id="${s.anchor.ref}"]`);
    const top = host.getBoundingClientRect().top - st.scroller.getBoundingClientRect().top + st.scroller.scrollTop;
    st.scroller.scrollTop = Math.max(0, top - 250);
    await SCR.wait(350);
    if (!st) return;
    const mem = A.get('cl-i-01');
    summonSel({ target: s.anchor.ref, start: l.start, end: l.end, quote: s.anchor.quote },
      { auto: true, agent: s.agent, prompt: s.prompt,
        script: { id: s.id, response: s.response, followups: s.followups, gloss: s.residue.gloss, crossrefs: s.residue.crossrefs, memory: s.residue.memory, conf: mem.confidence, recorded: s.date } });
  }

  function wire() {
    const sc = st.scroller;
    let trimT = 0;
    sc.addEventListener('scroll', () => {
      moveWin();
      if (st.rp) st.rp.scrolled();
      if (st.tool) hideTool();
      // reading trims the sheet: after a moment of scrolling the furniture recedes
      if (sc.scrollTop > 260 && !PP.Summon.active && !st.summonRoute) { clearTimeout(trimT); trimT = setTimeout(() => { if (st && PP.cur.surf === R && !st.noTrim) PP.trim(true); }, 900); }
    }, { passive: true });
    st.col.addEventListener('mouseup', () => setTimeout(() => { if (!st) return; const s = readSelection(); if (s) showTool(s); else hideTool(); }, 0));
    // note ↔ span
    const lit = (id, on) => { st.col.querySelectorAll(`[data-a~="${id}"]`).forEach(e => e.classList.toggle('lit', on)); const n = st.hand.querySelector(`[data-a="${id}"]`); if (n) n.classList.toggle('lit', on); };
    st.hand.addEventListener('mouseover', e => { const n = e.target.closest('.hn'); if (n) lit(n.dataset.a, true); });
    st.hand.addEventListener('mouseout', e => { const n = e.target.closest('.hn'); if (n) lit(n.dataset.a, false); });
    st.col.addEventListener('mouseover', e => { const n = e.target.closest('[data-a]'); if (n) n.dataset.a.split(' ').forEach(id => lit(id, true)); });
    st.col.addEventListener('mouseout', e => { const n = e.target.closest('[data-a]'); if (n) n.dataset.a.split(' ').forEach(id => lit(id, false)); });
    // fore-edge is the scrollbar
    const jump = e => { const r = st.fore.getBoundingClientRect(); sc.scrollTop = (e.clientY - r.top) / r.height * sc.scrollHeight - sc.clientHeight / 2; };
    st.fore.addEventListener('mousedown', e => { jump(e); const mv = ev => jump(ev), up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); }; addEventListener('mousemove', mv); addEventListener('mouseup', up); });
    st.ro = new ResizeObserver(() => { if (st) { drawPlate(); R.layout(); } });
    st.ro.observe(st.host);
  }

  R.keys = function (e, typing) {
    if (!st) return false;
    if (PP.Summon.keys(e, typing)) return true;
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return false;
    const s = readSelection();
    if (e.key === '@') { if (s) summonSel(s); else PP.status('SELECT THE WORDS FIRST, THEN @', 2500); return true; }
    if (s && e.key === 'n') { annotate(s, 'note'); return true; }
    if (s && e.key === 'h') { annotate(s, 'highlight'); return true; }
    if (s && e.key === 'g') { toGraph(s); return true; }
    if (e.key === '[' || e.key === ']') {
      const i = A.texts.findIndex(t => t.id === st.text.id), n = A.texts[(i + (e.key === ']' ? 1 : A.texts.length - 1)) % A.texts.length];
      PP.go('#reader/' + n.id); return true;
    }
    if (e.key === ' ' && !e.shiftKey) { st.scroller.scrollBy({ top: st.scroller.clientHeight * 0.8, behavior: 'smooth' }); return true; }
    if (e.key === 'j' || e.key === 'ArrowDown') { st.scroller.scrollBy({ top: 96 }); return true; }
    if (e.key === 'k' || e.key === 'ArrowUp') { st.scroller.scrollBy({ top: -96 }); return true; }
    return false;
  };
  function stCur() { return st; }
  PP.fore = drawFore; PP.foreWin = moveWin;
  R.summonSel = (...a) => summonSel(...a);
  R.state = () => st;
})();

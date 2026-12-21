/* Zwischenraum — the table: one leaf under a lamp.
   Reader (the book's matted leaf), Studio (her bare buff leaf), and the cloth beside them where
   film, Tafel slips and second leaves lie. Paper is for the book and for her; nothing else touches it. */
(function () {
  'use strict';
  const Z = window.Z, A = Z.A, h = Z.h, esc = Z.esc;
  const TODAY = A.meta.today;

  /* ---------- rich text: overlapping marks -> spans ---------- */
  function rich(text, marks) {
    marks = (marks || []).filter((m) => m.e > m.s && m.s < text.length && m.e > 0);
    if (!marks.length) return esc(text);
    const cuts = new Set([0, text.length]); marks.forEach((m) => { cuts.add(Math.max(0, m.s)); cuts.add(Math.min(text.length, m.e)); });
    const pts = [...cuts].sort((a, b) => a - b); let out = '';
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], act = marks.filter((m) => m.s <= a && m.e >= b), t = esc(text.slice(a, b));
      if (!act.length) { out += t; continue; }
      const cls = [...new Set(act.map((m) => m.cls))].join(' '), g = act.filter((m) => m.g).map((m) => m.g).join(' ');
      out += `<span class="${cls}"${g ? ` data-g="${g}"` : ''}>${t}</span>`;
    }
    return out;
  }
  const clip = (marks, a, b) => marks.filter((m) => m.e > a && m.s < b).map((m) => Object.assign({}, m, { s: Math.max(0, m.s - a), e: Math.min(b - a, m.e - a) }));
  const emMarks = (em) => (em || []).map(([s, e]) => ({ s, e, cls: 'i' }));

  /* ---------- annotations grouped by span ---------- */
  function groupsFor(targetId) {
    const map = new Map();
    A.annotationsOn(targetId).filter((a) => a.target === targetId).forEach((a) => { const k = a.start + '-' + a.end; if (!map.has(k)) map.set(k, { s: a.start, e: a.end, anns: [] }); map.get(k).anns.push(a); });
    return [...map.values()];
  }

  /* ---------- the generic leaf: any corpus thing laid on the table in its own voice ---------- */
  function turnsHTML(turns) {
    return turns.map((t) => {
      const time = t.at ? ' · ' + t.at.slice(11) : '';
      if (Z.AGENTS[t.who]) return `<div class="turn film" data-agent="${t.who}"><div class="frebate">${Z.notch(t.who)}<b>${Z.AGENTS[t.who].name}</b><span class="sp"></span>${time.slice(3)}</div>${Z.md(t.text)}</div>`;
      if (t.who === 'ines') return `<div class="turn h"><span class="who">I.V.${time}</span>${Z.md(t.text)}</div>`;
      const p = A.get(t.who); return `<div class="turn c"><span class="who" style="font:500 9.5px/1.6 var(--f-furn);letter-spacing:.15em;text-transform:uppercase;font-style:normal;display:block;opacity:.7">${esc(p ? p.name : t.who)}${time}</span>${Z.md(t.text)}</div>`;
    }).join('');
  }
  /* returns { cls, over[], chap, title, sub, body(html), foot(html), open(hash) } */
  Z.leafOf = (id, opts) => {
    opts = opts || {}; const e0 = A.entry(id); if (!e0) return null; const e = { type: e0.type, item: e0.item, parent: e0.parent ? A.get(e0.parent) : null }, it = e.item;
    const paras = (arr, first) => arr.map((p, i) => `<p${/^—/.test(p) ? ' class="dash"' : ''}>${Z.md(p)}</p>`).join('');
    switch (e.type) {
      case 'memory': {
        const corr = it.voice === 'correspondent', who = it.with ? A.get(it.with) : null;
        return { cls: corr ? 'bare letter corr' : 'bare ines', over: [it.kind.replace(/-/g, ' '), Z.rdate(it.date), it.place].filter(Boolean), chap: corr && who ? 'from ' + who.name : '', title: it.title,
          body: it.turns ? turnsHTML(it.turns) : paras(it.text), foot: `<b>${esc(it.source)}</b>`, open: 'human-memory/' + id };
      }
      case 'chapter': {
        const ms = A.get(it.manuscriptId), text = it.text || it.opening || [it.summary];
        return { cls: 'bare ines', over: [ms.title, 'chapter ' + it.n, it.status], title: it.title, body: paras(opts.all ? text : text.slice(0, opts.n || 4)), foot: `${Z.words(it.words)} words · last touched ${Z.rdate(it.lastEdited)}`, open: 'studio/' + id };
      }
      case 'passage': { const w = A.get(it.workId); return { cls: 'matted book', over: [w.author, w.yearLabel], chap: it.loc, title: w.short, body: it.form === 'verse' ? `<div class="stz">${it.text.split('\n').map((l) => `<span class="ln">${esc(l)}</span>`).join('')}</div>` : `<p>${esc(it.text)}</p>`, foot: esc(w.edition || ''), open: w.anchorTexts[0] ? 'reader/' + w.anchorTexts[0] : 'library/' + w.id }; }
      case 'block': { const t = e.parent, w = A.get(t.workId); return { cls: 'matted book', over: [w.author, w.short], chap: `${t.label} · ¶${it.n}`, title: t.title, body: `<p>${esc(A.textOf(id))}</p>`, foot: esc(t.source.name + ' #' + t.source.ebook), open: 'reader/' + t.id + '?at=' + id }; }
      case 'footnote': { const t = e.parent, w = A.get(t.workId); return { cls: 'matted book', over: [w.author, w.short], chap: `${t.label} · note ${it.mark}`, title: t.title, body: it.paragraphs.map((p) => `<p>${esc(p)}</p>`).join(''), foot: '', open: 'reader/' + t.id + '?at=' + id }; }
      case 'text': { const w = A.get(it.workId); return { cls: 'matted book', over: [w.author, w.short], chap: it.label, title: it.title, body: `<p>${esc(A.textOf(it.blocks[0].id))}</p>`, foot: '', open: 'reader/' + it.id }; }
      case 'work': return { cls: 'matted book', over: [it.author, it.yearLabel, it.kind], chap: it.format, title: it.short, body: `<p style="font-family:var(--f-ines);font-style:italic">${esc(it.note)}</p>`, foot: esc(it.edition || ''), open: it.anchorTexts[0] ? 'reader/' + it.anchorTexts[0] : 'library/' + it.id };
      case 'character': return { cls: 'bare ines', over: ['character', it.role], title: it.name, body: `<p>${Z.md(it.note)}</p>`, foot: '', open: null };
      case 'manuscript': return { cls: 'bare ines', over: [it.kind, it.status], title: it.title, body: `<p>${Z.md(it.premise)}</p>`, foot: '', open: 'studio/' + it.chapters[0].id };
      default: return { cls: 'bare ines', over: [e.type], title: A.label(id), body: `<p>${esc(A.textOf(id) || '')}</p>`, foot: '', open: null };
    }
  };

  /* find a Range for a quote inside a root element (text nodes only, ignoring furniture) */
  function findRange(root, quote) {
    quote = quote.replace(/\*/g, '');
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => n.parentElement.closest('.pn,.lnn,.fnmark,.who') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
    const nodes = []; let all = '', n;
    while ((n = walker.nextNode())) { nodes.push({ n, at: all.length }); all += n.nodeValue; }
    let idx = all.indexOf(quote); if (idx < 0) { idx = all.indexOf(quote.slice(0, 28)); if (idx < 0) return null; }
    const end = idx + quote.length, r = document.createRange(); let s = false;
    for (const o of nodes) { const len = o.n.nodeValue.length; if (!s && idx < o.at + len) { r.setStart(o.n, idx - o.at); s = true; } if (s && end <= o.at + len) { r.setEnd(o.n, Math.max(0, end - o.at)); return r; } }
    return null;
  }
  Z.findRange = findRange;

  /* any book can be laid on the table: what is not in the corpus whole is the leaf of passages she copied out of it */
  function copiedLeaf(w, focus) {
    const blocks = (w.passages || []).map((p, i) => ({ id: p.id, n: i + 1, type: 'para', text: p.text, loc: p.loc, focus: p.id === focus }));
    return { id: w.id, workId: w.id, author: w.author, label: blocks.length ? 'copied out' : 'on the shelf', note: w.note, title: w.short, translator: w.translator, blocks, form: 'prose', copied: true, focus, words: blocks.reduce((a, b) => a + b.text.split(/\s+/).length, 0) };
  }
  Z.copiedLeaf = copiedLeaf;

  /* ---------- the table ---------- */
  function mountTable(view, o) {
    const ms = o.mode === 'ms';
    let e = A.entry(o.id) || A.entry(ms ? 'ms-unlit/07' : 't-moby-dick-42');
    if (!ms && (e.type === 'work' || e.type === 'passage')) e = { type: 'text', item: copiedLeaf(e.type === 'work' ? e.item : A.get(e.item.workId), e.type === 'passage' ? e.item.id : null) };
    const doc = e.item, work = ms ? null : A.get(doc.workId), manu = ms ? A.get(doc.manuscriptId) : null;
    const T = { o, id: doc.id, mode: o.mode, doc, notes: [], citems: [], keys: null, live: null, groups: 0 };
    const root = T.root = h('.table.cloth-bg', { data: { mode: o.mode } });
    const scroller = T.scroller = h('.scroller', { tabindex: '-1' }), bench = T.bench = h('.bench');
    const leaf = T.leaf = h('article.leaf.' + (ms ? 'bare.ines' : 'matted.book'));
    const col = T.col = h('.col'), pencil = T.pencil = h('.pencil'), marks = T.marks = h('.marks');
    const cloth = T.cloth = h('.cloth');

    /* --- head --- */
    const head = h('header.lhead');
    if (ms) {
      const part = manu.parts.find((p) => p.n === doc.part);
      head.innerHTML = `<div class="over"><span>${esc(manu.title)}</span>${part ? `<span>Part ${Z.roman(part.n)}, ${esc(part.title)}</span><span>${esc(part.span)}</span>` : ''}</div><div class="chap">${doc.n}</div><h1>${esc(doc.title)}</h1>`;
      leaf.append(h('.pinhead'));
      const rc = manu.repo.recentCommits.find((c) => new RegExp('ch\\.?\\s?' + doc.n + '\\b').test(c.message)) || manu.repo.recentCommits[0];
      T.stamp = h('.stamp', { html: `${esc(manu.repo.name)} @ ${esc(manu.repo.branch)}<br><b>${rc.hash}</b> · ${Z.rdate(rc.date)}<br><span class="wc">${Z.words(doc.words)}</span> words · ${doc.status}<br><span class="unfixed"></span>` });
      leaf.append(T.stamp);
    } else {
      head.innerHTML = `<div class="over"><span>${esc(doc.author)}</span><span>${esc(work.title)}</span><span>${esc(work.yearLabel)}</span></div><div class="chap">${esc(doc.label)}</div><h1>${esc(doc.title)}</h1>${doc.translator ? `<div class="sub">in the English of ${esc(doc.translator)}</div>` : ''}`;
    }

    /* --- body --- */
    const addGroups = (targetId, marksArr, anchorSel) => {
      groupsFor(targetId).forEach((g) => { const key = 'g' + (T.groups++); marksArr.push({ s: g.s, e: g.e, cls: 'hl', g: key }); T.notes.push({ key, anns: g.anns }); });
    };
    let html = '';
    if (ms) {
      const text = doc.text || doc.opening || [];
      html = text.map((p, i) => `<p data-i="${i}" class="${/^—/.test(p) ? 'dash' : ''}${/^\[/.test(p) ? ' note' : ''}">${Z.md(p)}</p>`).join('');
      col.contentEditable = 'true'; col.spellcheck = false;
    } else {
      doc.blocks.forEach((b, bi) => {
        const m = emMarks(b.em); addGroups(b.id, m);
        if (b.type === 'para') {
          if (bi === 0) { const lead = b.text.split(' ').slice(0, 4).join(' ').length; m.push({ s: 0, e: lead, cls: 'lead' }); }
          if (b.loc) html += `<p class="blk loc${b.focus ? ' focus' : ''}" data-for="${b.id}">${esc(b.loc)}</p>`;
          html += `<p class="blk${bi === 0 ? ' first' : ''}${b.loc ? ' copied' : ''}" data-id="${b.id}"><span class="pn">${b.n}</span>${rich(b.text, m)}</p>`;
        } else if (b.type === 'speech') {
          html += `<p class="blk speech" data-id="${b.id}"><span class="pn">${b.n}</span><span class="who">${esc(b.speaker)}</span>${rich(b.text, m)}</p>`;
        } else if (b.type === 'stanza') {
          let at = 0; const verse = doc.form === 'verse';
          html += `<div class="blk stz${verse ? '' : ' quote'}" data-id="${b.id}">` + b.lines.map((l, li) => { const s = `<span class="ln">${verse && li === 0 ? `<span class="lnn">${l.n}</span>` : ''}${rich(l.text, clip(m, at, at + l.text.length))}</span>`; at += l.text.length + 1; return s; }).join('') + '</div>';
        }
        (b.fn || []).forEach((fid) => {
          const fn = A.get(fid), fm = []; addGroups(fid, fm); let at = 0;
          html += `<aside class="blk fn" data-id="${fid}"><span class="fnmark">${esc(fn.mark)}</span>` + fn.paragraphs.map((p, pi) => { const pm = clip(fm, at, at + p.length).concat(emMarks(fn.em && fn.em[pi])); at += p.length + 2; return `<p>${rich(p, pm)}</p>`; }).join('') + '</aside>';
        });
      });
    }
    if (doc.copied && !doc.blocks.length) html = `<div class="shelfonly"><p class="typed">No leaf of this book is on the table. It stands in the library, run ${(Z.shelf && Z.shelf.pos && Z.shelf.pos[doc.workId]) ? Z.shelf.pos[doc.workId].run.n : '–'}, between its neighbours.</p>${doc.note ? `<div class="verdict note"><div class="pinhead"></div><p>${esc(doc.note)}</p></div>` : ''}</div>`;
    col.innerHTML = html;

    /* --- foot --- */
    const foot = h('footer.lfoot');
    if (ms) foot.innerHTML = doc.hasFullText ? `End of chapter ${doc.n}. <b>${manu.repo.commits} states</b> of this manuscript are kept; the first is ${Z.rdate(manu.repo.firstCommit)}.` : `<b>Opening only.</b> ${Z.words(doc.words)} words stand in the repository; the prototype carries the first ${(doc.opening || []).join(' ').split(/\s+/).length}.<br>${esc(doc.summary)}`;
    else if (doc.copied) foot.innerHTML = doc.blocks.length ? `Not on the table whole. <b>${doc.blocks.length} passage${doc.blocks.length > 1 ? 's' : ''}</b> she copied out of her copy (${esc(work.edition || work.format)}); the book itself stands in the library.<br>${work.annotationCount} pencil marks in her copy since ${Z.rdate(work.acquired)}.` : `<b>Nothing of this book has been copied out.</b> It stands on the shelf; ${work.annotationCount} pencil marks in her copy, last opened ${work.lastOpened ? Z.rdate(work.lastOpened) : 'never'}.<br>Her copy: ${esc(work.edition || work.format)}.`;
    else foot.innerHTML = `Text: <b>${esc(doc.source.name)} eBook #${doc.source.ebook}</b>. Her copy: ${esc(work.edition || '')}.<br>${work.annotationCount} pencil marks in this book since ${Z.rdate(work.acquired)}; ${A.annotationsOn(doc.id).length} of them in this chapter.`;

    leaf.append(head, col, pencil, marks, foot);
    bench.append(leaf, cloth);
    scroller.append(bench);
    root.append(buildPeriphery(), scroller, h('.lamps'), h('.hyperdark'));
    root.addEventListener('click', (e) => { T.lastClick = { el: e.target.closest('.cf, .slipnote, .mini, a, button') || e.target, t: performance.now() }; }, true);
    view.append(root);

    /* --- her pencil --- */
    function buildNotes() {
      T.notes.forEach((n) => {
        const kinds = n.anns.map((a) => a.kind), kind = kinds.includes('objection') ? 'objection' : kinds.includes('question') ? 'question' : kinds.includes('crossref') ? 'crossref' : kinds.includes('note') ? 'note' : 'highlight';
        const el = h('.pnote.k-' + kind, { data: { g: n.key } });
        el.innerHTML = n.anns.map((a) => `<div class="one"><span class="d">${Z.rdate(a.date)}${a.kind === 'question' ? '<span class="k">?</span>' : a.kind === 'highlight' && !a.note ? '<span class="k">underlined</span>' : ''}</span>${a.note ? `<span class="t">${Z.md(a.note)}</span>` : ''}${a.links.map((l) => `<span class="cf" data-ref="${l}"><i>cf.</i>${esc(Z.label(l))}</span>`).join('')}</div>`).join('');
        el.addEventListener('mouseenter', () => hot(n.key, true)); el.addEventListener('mouseleave', () => hot(n.key, false));
        n.el = el; pencil.append(el);
      });
    }
    function hot(key, on) { Z.$$(`.hl[data-g~="${key}"]`, col).forEach((s) => s.classList.toggle('hot', on)); const n = T.notes.find((x) => x.key === key); if (n && n.el) n.el.classList.toggle('hot', on); }
    col.addEventListener('mouseover', (ev) => { const s = ev.target.closest('.hl'); if (s) s.dataset.g.split(' ').forEach((k) => hot(k, true)); });
    col.addEventListener('mouseout', (ev) => { const s = ev.target.closest('.hl'); if (s) s.dataset.g.split(' ').forEach((k) => hot(k, false)); });
    pencil.addEventListener('click', (ev) => { const cf = ev.target.closest('.cf'); if (cf) T.project(cf.dataset.ref); const sl = ev.target.closest('.slipnote'); if (sl && !cf) T.project(sl.dataset.ref); });

    /* in the studio the margin carries the chapter's own dated history: her journal, her commits */
    function buildMsSlips() {
      const text = doc.text || doc.opening || [];
      const where = (re) => { const i = text.findIndex((p) => re.test(p)); return i < 0 ? null : col.children[i]; };
      const KEY = { 'h-2021-02-14': /three whites on a chart/, 'h-2021-02-15': /picked up the ruling pen/, 'h-2026-06-02': /had not lit the lamp/, 'h-2022-11-03': null, 'h-2013-01-13': /But it would be read/, 'h-2026-05-09': null, 'h-2026-12-04': /I have this page/ };
      const mems = A.backlinks(doc.id).filter((b) => b.rel === 'link' && /^h-/.test(b.from)).map((b) => A.get(b.from)).filter((m) => m.voice === 'human' && m.kind !== 'conversation' && (m.id in KEY || !doc.hasFullText));
      if (doc.id === 'ms-unlit/07') mems.push(A.get('h-2013-01-13'));
      mems.sort((a, b) => a.date < b.date ? -1 : 1).forEach((m) => {
        const anchor = (KEY[m.id] && where(KEY[m.id])) || head;
        const commit = manu.repo.recentCommits.find((c) => c.date === m.date);
        const el = h('.pnote.slipnote', { data: { ref: m.id } }, h('.pinhead'));
        el.insertAdjacentHTML('beforeend', `<span class="d">${Z.rdate(m.date)} · ${esc(m.source.split(/[,(]/)[0])}</span><span class="t">${esc(m.title)}</span>${commit ? `<span class="h">${commit.hash} · ${esc(commit.message.slice(0, 44))}${commit.message.length > 44 ? '…' : ''}</span>` : ''}`);
        T.notes.push({ key: 'm' + m.id, el, anchor }); pencil.append(el);
      });
    }

    /* --- the cloth: readings that wait, Tafel slips --- */
    function anchorFor(ref, quote) {
      if (ms) { if (quote) { const r = findRange(col, quote); if (r) return r.startContainer.parentElement.closest('p') || head; } return head; }
      return Z.$(`.blk[data-id="${ref}"]`, col) || head;
    }
    function buildCloth() {
      const mine = (ref) => ref === doc.id || (!ms && ref.startsWith(doc.id + ':'));
      /* agents' interpretations of this leaf */
      A.agents.forEach((ag) => ag.memory.interpretations.filter((i) => mine(i.target)).forEach((i) => {
        const el = h('.film.chip', { data: { agent: ag.id, id: i.id } });
        el.innerHTML = `<div class="frebate">${Z.notch(ag.id)}<b>${Z.AGENTS[ag.id].short}</b>reading · ${Z.rdateShort(i.date)}<span class="sp"></span>${density(i.confidence)}</div><div class="ttl">${Z.md(i.title)}</div><div class="body">${Z.md(i.text)}</div>`;
        el.addEventListener('click', () => { el.classList.toggle('open'); T.layout(); });
        T.addCloth({ el, anchor: anchorFor(i.target), rest: true, order: 2 });
      }));
      /* discoveries that pin something from this leaf */
      const byAnchor = new Map();
      A.discoveries.forEach((d) => d.nodes.filter((n) => mine(n.ref)).slice(0, 1).forEach((n) => { const a = anchorFor(n.ref, n.quote); if (!byAnchor.has(a)) byAnchor.set(a, []); byAnchor.get(a).push({ d, n }); }));
      byAnchor.forEach((list, a) => {
        const el = h('.tslips');
        list.sort((x, y) => x.d.id < y.d.id ? -1 : 1).forEach(({ d, n }) => {
          const s = h('a.tslip.s-' + d.status, { title: `${d.title} · ${d.status}`, data: { d: d.id } }, h('span.n', 'TAFEL ' + parseInt(d.id.slice(2), 10)), h('span.tt', d.status === 'new' ? 'undeveloped' : d.title));
          s.addEventListener('click', () => T.toPanel(d, n));
          el.append(s);
        });
        T.addCloth({ el, anchor: a, rest: true, order: 3 });
      });
      /* summonings already fixed on this leaf leave a gloss */
      A.summons.filter((s) => mine(s.anchor.ref) && s.id !== o.summon).forEach((s) => Z.summon.residue(T, s));
      /* and what she fixed or struck herself, on any earlier visit */
      Z.store.residues(doc.id).forEach((r) => Z.summon.residue(T, r.s, { struck: r.struck }));
    }
    function density(c) { let s = '<span class="dens" title="density ' + c.toFixed(2) + '">'; for (let i = 0; i < 7; i++) s += `<i class="${i < Math.round(c * 7) ? 'on' : ''}"></i>`; return s + '</span>'; }
    Z.density = density;
    T.addCloth = (it) => { it.el.classList.add('citem'); if (it.rest) it.el.classList.add('rest'); T.citems.push(it); cloth.append(it.el); return it; };
    T.removeCloth = (it) => { T.citems = T.citems.filter((x) => x !== it); it.el.remove(); T.layout(); };

    /* --- layout: everything in the margins stands level with what it speaks of --- */
    const zoom = () => Z.zoom || 1;
    const yIn = (el, box) => ((el.getBoundingClientRect ? el.getBoundingClientRect().top : el.top) - box.getBoundingClientRect().top) / zoom();
    T.layout = (force) => {
      if (T.frozen && force !== true) return;
      let floor = 0;
      T.notes.map((n) => { const a = n.anchor || Z.$(`[data-g~="${n.key}"]`, col); return { n, y: a ? yIn(a, pencil) : 0 }; }).sort((a, b) => a.y - b.y)
        .forEach(({ n, y }) => { if (!n.el) return; const top = Math.max(y - (n.anchor ? -2 : 4), floor); n.el.style.top = top + 'px'; floor = top + n.el.offsetHeight + 13; });
      floor = 0;
      T.citems.map((it) => ({ it, y: yIn(it.range ? it.range.getBoundingClientRect() : it.anchor, cloth) })).sort((a, b) => (a.y - b.y) || (a.it.order - b.it.order))
        .forEach(({ it, y }) => { const top = Math.max(y + (it.dy || 0), floor); it.el.style.top = top + 'px'; floor = top + it.el.offsetHeight + 16; });
      T.drawMarks();
    };
    T.anchors = [];          // ranges that have been addressed: crop marks, hers
    T.drawMarks = () => {
      marks.innerHTML = ''; const lr = marks.getBoundingClientRect(), z = zoom();
      const hl = []; T.anchors.forEach((r) => { const rs = r.getClientRects(); if (!rs.length) return; const a = rs[0], b = rs[rs.length - 1];
        marks.append(h('i.tl', { style: { left: (a.left - lr.left) / z - 6 + 'px', top: (a.top - lr.top) / z - 1 + 'px' } }), h('i.br', { style: { left: (b.right - lr.left) / z - 3 + 'px', top: (b.bottom - lr.top) / z - 9 + 'px' } })); hl.push(r); });
      if (window.Highlight && CSS.highlights) { if (hl.length) CSS.highlights.set('anchor', new Highlight(...hl)); else CSS.highlights.delete('anchor'); }
    };
    T.rangeFor = (ref, quote) => findRange(ms ? col : (Z.$(`.blk[data-id="${ref}"]`, col) || col), quote);
    T.scrollTo = (el, offset, smooth) => { const y = yIn(el.getBoundingClientRect ? el : el, bench) - (offset == null ? 150 : offset); scroller.scrollTo({ top: Math.max(0, y), behavior: smooth ? 'smooth' : 'auto' }); };

    /* --- double projection: lay a second thing beside this leaf --- */
    T.project = (id, opts) => {
      T.unproject();
      const L = Z.leafOf(id, opts); if (!L) return;
      const el = h('article.leaf.second.' + L.cls.split(' ').join('.') + '.developing');
      el.innerHTML = `${L.cls.includes('bare') ? '<span class="pinhead" style="left:50%"></span>' : ''}<span class="x">ESC</span><header class="lhead"><div class="over">${L.over.map((s) => `<span>${esc(s)}</span>`).join('')}</div>${L.chap ? `<div class="chap">${esc(L.chap)}</div>` : ''}<h1>${esc(L.title)}</h1></header><div class="col">${L.body}</div><footer class="lfoot">${L.foot || ''}${L.open ? `${L.foot ? '<br>' : ''}<a data-open="${L.open}">lay it on the table</a>` : ''}</footer>`;
      el.style.top = (scroller.scrollTop / 1 + 96) + 'px';
      el.addEventListener('click', (ev) => { if (ev.target.closest('.x')) T.unproject(); const a = ev.target.closest('[data-open]'); if (a) Z.go(a.dataset.open); });
      /* two leaves under two lamps: the first leaf steps left into its own pool, the second is laid beside
         it and its lamp comes on. Everything else on the table goes dark. */
      const W = root.clientWidth, H = root.clientHeight, per = parseFloat(getComputedStyle(root).getPropertyValue('--periph')) || 150, lw = leaf.offsetWidth;
      const S = Math.max(0, per - 26, Math.min(per + Math.round(lw * 0.06), per + lw + 44 + 380 + 24 - W)), w2 = Z.clamp(W - per + S - lw - 44 - 24, 340, Math.round(Math.min(700, lw * 0.72)));
      el.style.width = w2 + 'px'; el.style.left = (lw - S + 44) + 'px';
      root.style.setProperty('--shift', S + 'px');
      root.style.setProperty('--l1x', (per - S + lw / 2) + 'px'); root.style.setProperty('--l1w', Math.round(lw * 0.92) + 'px');
      root.style.setProperty('--l2x', (per - S + lw + 44 + w2 / 2) + 'px'); root.style.setProperty('--l2wt', Math.round(w2 * 0.84) + 'px'); root.style.setProperty('--lamph', Math.round(H * 0.8) + 'px');
      bench.append(el); T.second = el; cloth.style.opacity = '.12'; cloth.style.pointerEvents = 'none';
      root.classList.add('two-lamps'); root.style.setProperty('--lamph2', Math.round(Math.min(H * 0.8, el.offsetHeight * 1.35 + 80)) + 'px'); root.style.setProperty('--l2y', Math.round(96 + Math.min(el.offsetHeight, H - 140) / 2) + 'px');
      const lc = T.lastClick && performance.now() - T.lastClick.t < 400 ? T.lastClick.el : null;
      if (lc && !Z.reducedMotion()) {
        el.style.opacity = '0'; const fr = lc.getBoundingClientRect();
        requestAnimationFrame(() => { const er = el.getBoundingClientRect(); Z.fly(fr, { left: er.left, top: er.top, width: er.width, height: Math.min(er.height, innerHeight - er.top) }, '<div class="carry-print"></div>', { ms: 560, fade: 0.85 }).then(() => { if (T.second === el) { el.style.opacity = ''; el.classList.remove('developing'); void el.offsetWidth; el.classList.add('developing'); } }); });
      }
      Z.setRebate(`${T.where} <i>beside</i> <b>${esc(Z.label(id))}</b> · double projection`);
    };
    T.unproject = () => { if (T.second) { T.second.remove(); T.second = null; root.classList.remove('two-lamps'); cloth.style.opacity = ''; cloth.style.pointerEvents = ''; Z.setRebate(T.where); return true; } return false; };

    /* --- a passage becomes a print on a panel --- */
    T.toPanel = (d, node) => {
      const r = T.rangeFor(node.ref, node.quote);
      if (r) { const rects = r.getClientRects(), a = rects[0], b = rects[rects.length - 1]; const box = { left: a.left, top: a.top, width: Math.max(a.width, b.right - a.left), height: b.bottom - a.top };
        Z.carry = { ref: node.ref, d: d.id, rect: box, html: `<div class="carry-quote ${ms ? 'ines' : 'book'}">${esc(node.quote)}</div>`, t: performance.now() };
        /* the span is photographed: a short exposure, then it leaves for the panel */
        const fl = h('.flash', { style: { left: (box.left - 6) + 'px', top: (box.top - 6) + 'px', width: (box.width + 12) + 'px', height: (box.height + 12) + 'px' } }); Z.$('#fly').append(fl); setTimeout(() => fl.remove(), 700);
        setTimeout(() => Z.go('discovery/' + d.id), 170); return; }
      Z.go('discovery/' + d.id);
    };

    /* --- periphery --- */
    function buildPeriphery() {
      const p = h('aside.periph');
      if (!ms) {
        const nb = Z.shelf.neighbours(work.id);
        if (nb) {
          const sp = Z.plates.spines([nb.left, null, nb.right].filter((x, i) => i === 1 || x), { k: 1.28, slotMm: Math.max(18, work.spineMm), pad: 3, top: 22, grain: 0.1, vig: 0.2 });
          const wrap = h('.shelfgap', { style: { width: sp.w + 'px' }, title: 'The shelf this book was taken from' }, sp.canvas);
          sp.rects.forEach((r) => { if (r.id) wrap.append(h('a', { href: '#library/' + r.id, title: A.get(r.id).short, style: { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' } })); else wrap.append(h('a', { href: '#library/' + work.id, title: 'Back to the shelf', style: { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' } })); });
          p.append(wrap, h('.reason', { html: `<span class="furn">Taken from run ${nb.run.n}, between</span>${[[nb.left, nb.reasonL], [nb.right, nb.reasonR]].filter((x) => x[0]).map(([w, why]) => `<a href="#library/${w.id}"><b>${esc(w.short)}</b><span class="furn">${esc(why)}</span></a>`).join('')}` }));
        }
        const pile = h('.pile', h('.furn', 'Also on the table'));
        A.texts.forEach((t) => pile.append(h('a' + (t.id === doc.id ? '.cur' : ''), { href: '#reader/' + t.id, style: { width: Math.round(40 + Math.sqrt(t.words) * 1.15) + 'px' } }, h('span', A.get(t.workId).short + ' · ' + t.short))));
        p.append(pile);
      } else {
        p.append(h('.ms-title', manu.title), h('.ms-meta.furn', { html: `${manu.chapters.length} leaves · ${Z.words(manu.words)} w.<br>head ${manu.repo.head}` }));
        const fe = Z.plates.foreEdge(manu, { w: 112, row: 8, gap: 3, current: doc.id }), line = h('.hoverline.furn');
        /* part labels between the slivers */
        manu.parts.forEach((pt) => { const first = manu.chapters.find((c) => c.part === pt.n); if (first) { const s = Z.$(`.sliver[data-n="${first.n}"]`, fe); s && fe.insertBefore(h('.part.furn', `${Z.roman(pt.n)} · ${pt.title}`), s); } });
        fe.addEventListener('mouseover', (ev) => { const s = ev.target.closest('.sliver'); if (s) { const c = manu.chapters.find((c) => String(c.n) === s.dataset.n); line.innerHTML = `${c.n} · ${esc(c.title)}<br>${c.status} · ${Z.words(c.words)}`; } });
        fe.addEventListener('mouseleave', () => (line.innerHTML = ''));
        fe.addEventListener('click', (ev) => { const s = ev.target.closest('.sliver.closed'); if (s) ev.preventDefault(); });
        p.append(fe, line);
        const pile = h('.pile', h('.furn', 'Also on the table'));
        A.manuscripts.forEach((m) => { const c = m.chapters.find((c) => c.hasFullText) || m.chapters[0]; pile.append(h('a.own' + (m.id === manu.id ? '.cur' : ''), { href: '#studio/' + c.id, style: { width: Math.round(30 + m.words / 1000) + 'px' } }, h('span', m.title))); });
        p.append(pile);
      }
      return p;
    }

    /* --- the threshold: a latent plate at the end of the chapter --- */
    function buildThreshold() {
      const mine = (ref) => ref === doc.id || (!ms && ref.startsWith(doc.id + ':'));
      const d = A.discoveries.filter((d) => d.status === 'new' && d.nodes.some((n) => mine(n.ref))).sort((a, b) => a.date < b.date ? 1 : -1)[0];
      if (!d) return;
      const n = parseInt(d.id.slice(2), 10), node = d.nodes.find((x) => mine(x.ref));
      const el = h('.threshold', h('.latent', { title: 'Develop this plate', html: `${Z.notch(d.agent)}<span class="n">${n}</span>` }),
        h('.say', h('span.furn', 'A plate was pinned while you ' + (ms ? 'wrote' : 'read')), h('p', { html: `Tafel ${n}. Pinned ${Z.rdate(d.date)} by ${Z.AGENTS[d.agent].name}. ${['Three', 'Three', 'Three', 'Three', 'Four', 'Five', 'Six'][d.nodes.length] || d.nodes.length} prints; one of them is from this ${ms ? 'chapter' : 'leaf'}. Undeveloped. It will wait.` })));
      Z.$('.latent', el).addEventListener('click', () => T.toPanel(d, node));
      bench.append(el);
    }

    /* --- selection: the pencil or the summons --- */
    let selslip = null, lastRange = null;
    function clearSel() { if (selslip) { selslip.remove(); selslip = null; } }
    function onSel() {
      const s = window.getSelection(); clearSel();
      if (!s.rangeCount || s.isCollapsed || !col.contains(s.anchorNode) || !col.contains(s.focusNode) || T.live && T.live.composing) return;
      const r = s.getRangeAt(0); if (r.toString().trim().length < 3) return; lastRange = r.cloneRange();
      const rr = r.getClientRects(), last = rr[rr.length - 1], pr = pencil.getBoundingClientRect();
      selslip = h('.selslip', { style: { left: '6px', top: ((last.top - pr.top) / zoom() - 3) + 'px' } });
      selslip.innerHTML = (ms ? '' : '<span data-do="note"><b>⏎</b>pencil</span>') + '<span data-do="summon"><b>@</b>summon</span>';
      selslip.addEventListener('mousedown', (ev) => { ev.preventDefault(); const d = ev.target.closest('[data-do]'); if (d) d.dataset.do === 'note' ? startNote() : startSummon(); });
      pencil.append(selslip);
    }
    const selHandler = () => { clearTimeout(onSel.t); onSel.t = setTimeout(onSel, 120); };
    document.addEventListener('selectionchange', selHandler);

    function wrapRange(range, cls, g) {
      const walker = document.createTreeWalker(range.commonAncestorContainer.nodeType === 3 ? range.commonAncestorContainer.parentNode : range.commonAncestorContainer, NodeFilter.SHOW_TEXT);
      const parts = []; let n;
      while ((n = walker.nextNode())) { if (!range.intersectsNode(n) || n.parentElement.closest('.pn,.lnn,.fnmark')) continue; const s = n === range.startContainer ? range.startOffset : 0, e = n === range.endContainer ? range.endOffset : n.nodeValue.length; if (e > s) parts.push([n, s, e]); }
      parts.forEach(([n, s, e]) => { const mid = n.splitText(s); mid.splitText(e - s); const sp = document.createElement('span'); sp.className = cls; sp.dataset.g = g; mid.parentNode.replaceChild(sp, mid); sp.append(mid); });
    }
    /* her own notes made here on an earlier visit: rewrap the span, put the note back */
    function restoreNotes() {
      Z.store.notes(doc.id).forEach((n) => {
        const blk = Z.$(`.blk[data-id="${n.ref}"]`, col), r = blk && findRange(blk, n.quote); if (!r) return;
        const key = 'g' + (T.groups++); wrapRange(r, 'hl', key);
        T.notes.push({ key, anns: [{ kind: n.text ? 'note' : 'highlight', date: n.date, note: n.text, links: [] }] });
      });
    }
    function startNote() {
      if (!lastRange || ms) return; const range = lastRange; clearSel();
      const key = 'g' + (T.groups++); wrapRange(range, 'hl', key); window.getSelection().removeAllRanges();
      const el = h('.pnote.new.k-note', { data: { g: key } }); el.innerHTML = `<div class="one"><span class="d">${Z.rdate(TODAY)}</span><span class="t" contenteditable="true"></span></div>`;
      const note = { key, el, anns: [] }; T.notes.push(note); pencil.append(el); T.layout();
      const blk0 = (range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer).closest('.blk'), skey = 'n' + Date.now();
      Z.store.addNote(doc.id, { key: skey, ref: blk0 ? blk0.dataset.id : doc.id, quote: range.toString(), date: TODAY, text: '' });
      const t = Z.$('.t', el); t.focus();
      const done = (keep) => { t.contentEditable = 'false'; el.classList.remove('new'); Z.store.setNote(doc.id, skey, t.textContent.trim()); if (!keep && !t.textContent.trim()) { Z.$('.d', el).insertAdjacentHTML('beforeend', '<span class="k">underlined</span>'); t.remove(); } T.layout(); };
      t.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); done(true); t.blur(); } if (ev.key === 'Escape') { ev.preventDefault(); done(false); t.blur(); } ev.stopPropagation(); });
      el.addEventListener('mouseenter', () => hot(key, true)); el.addEventListener('mouseleave', () => hot(key, false));
    }
    function startSummon(preset) {
      let range = lastRange; const s = window.getSelection();
      if (ms && (!range || s.isCollapsed)) {                     // no selection in the manuscript: the sentence under the caret
        if (!s.rangeCount) return; const node = s.anchorNode, p = (node.nodeType === 3 ? node.parentElement : node).closest('p'); if (!p) return;
        const text = p.textContent, off = caretOffsetIn(p, s.anchorNode, s.anchorOffset); let a = text.lastIndexOf('. ', Math.max(0, off - 2)); a = a < 0 ? 0 : a + 2; let b = text.indexOf('. ', off); b = b < 0 ? text.length : b + 1;
        range = findRange(p, text.slice(a, b).replace(/^—/, '')) || (() => { const r = document.createRange(); r.selectNodeContents(p); return r; })();
      }
      if (!range) return; clearSel();
      const blk = (range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer).closest('.blk');
      Z.summon.compose(T, { range, ref: ms ? doc.id : (blk ? blk.dataset.id : doc.id), quote: range.toString(), preset });
    }
    function caretOffsetIn(p, node, off) { const r = document.createRange(); r.selectNodeContents(p); r.setEnd(node, off); return r.toString().length; }
    T.startSummon = startSummon;

    /* --- writing --- */
    let hyperTimer = null;
    if (ms) {
      col.addEventListener('beforeinput', (ev) => { if (ev.inputType === 'insertText' && ev.data === '@') { ev.preventDefault(); startSummon(); } });
      /* her punctuation, set as she types: curly quotes, -- to an em dash, ... to an ellipsis */
      col.addEventListener('beforeinput', (ev) => {
        if (ev.inputType !== 'insertText' || !ev.data || ev.data.length !== 1 || !'"\'-.'.includes(ev.data)) return;
        const sel = getSelection(); if (!sel.rangeCount || !sel.isCollapsed) return;
        const r = sel.getRangeAt(0), pre = r.startContainer.nodeType === 3 ? r.startContainer.textContent.slice(0, r.startOffset) : '';
        const prev = pre.slice(-1), open = !prev || /[\s(\[{\u2014\u2013]/.test(prev);
        let ins = null, back = 0;
        if (ev.data === '"') ins = open ? '\u201C' : '\u201D';
        else if (ev.data === "'") ins = open ? '\u2018' : '\u2019';
        else if (ev.data === '-' && prev === '-') { ins = '\u2014'; back = 1; }
        else if (ev.data === '.' && pre.slice(-2) === '..') { ins = '\u2026'; back = 2; }
        if (!ins) return;
        ev.preventDefault();
        for (let i = 0; i < back; i++) sel.modify('extend', 'backward', 'character');
        document.execCommand('insertText', false, ins);
      });
      col.addEventListener('input', () => {
        const wc = (col.innerText.trim().match(/\S+/g) || []).length, d = wc - doc.words;
        Z.$('.wc', T.stamp).textContent = Z.words(wc); Z.$('.unfixed', T.stamp).textContent = d ? `${d > 0 ? '+' : '−'}${Math.abs(d)} unfixed` : '';
        /* the margin holds still while the caret is in the leaf; it recedes, and settles when she stops */
        root.dataset.hyper = '1'; clearTimeout(hyperTimer); T.frozen = true;
        hyperTimer = setTimeout(() => { T.frozen = false; T.layout(); }, 1200);
      });
      col.addEventListener('blur', () => { T.frozen = false; T.layout(); });
      root.addEventListener('mousemove', (ev) => { if (root.dataset.hyper === '1' && !T.hyperHeld && (Math.abs(ev.movementX) + Math.abs(ev.movementY) > 3)) delete root.dataset.hyper; });
    }

    /* --- keys --- */
    T.keys = (ev) => {
      if (T.live && T.live.key && T.live.key(ev)) return true;
      const typing = Z.typing(ev);
      if (ev.key === 'Escape') { if (T.unproject()) return true; if (typing) { document.activeElement.blur(); window.getSelection().removeAllRanges(); return true; } if (selslip) { window.getSelection().removeAllRanges(); return true; } if (root.dataset.hyper) { delete root.dataset.hyper; T.hyperHeld = false; return true; } return false; }
      if (typing || ev.ctrlKey || ev.metaKey || ev.altKey) return false;
      if (ev.key === '@' && lastRange && selslip) { startSummon(); return true; }
      if (ev.key === 'Enter' && selslip && !ms) { startNote(); return true; }
      if (ev.key === ' ' || ev.key === 'PageDown' || ev.key === 'PageUp') { const d = (ev.key === 'PageUp' || ev.shiftKey ? -1 : 1) * (scroller.clientHeight - 96); scroller.scrollBy({ top: d, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); return true; }
      if (ev.key === 'f') { if (root.dataset.hyper) { delete root.dataset.hyper; T.hyperHeld = false; } else { root.dataset.hyper = '1'; T.hyperHeld = true; } return true; }
      if (ev.key === ']' || ev.key === '[') { const list = ms ? manu.chapters.filter((c) => c.hasFullText || c.opening).map((c) => c.id) : A.texts.map((t) => t.id); const i = list.indexOf(doc.id), j = (i + (ev.key === ']' ? 1 : list.length - 1)) % list.length; Z.go((ms ? 'studio/' : 'reader/') + list[j]); return true; }
      return false;
    };
    Z.keys.push(T.keys);

    /* --- go --- */
    T.where = ms ? `Tisch <b>T²</b> · ${esc(manu.title)} · <b>${doc.n} ${esc(doc.title)}</b> · state ${manu.repo.head}` : `Tisch <b>T¹</b> · ${esc(work.short)} · <b>${esc(doc.label)}</b> · ${Z.words(doc.words)} words`;
    Z.setRebate(T.where);
    /* the page is measured, then the leaf is cut to it: column 600 (about 61 characters of Brygada at 20.5),
       growing with the window above 2200 px so that the type, not the paper, takes the room */
    function fit() {
      const W = view.clientWidth, st = root.style, big = W >= 2200, narrow = W < 1540, tight = W < 1380;
      const k = big ? Math.min(1.2, 1 + (W - 2200) / 1800) : 1;
      const text = Math.round((ms ? 572 : 600) * k * (big ? 1.0 : 1)), lm = tight ? 52 : narrow ? 64 : Math.round(84 * k), gap = tight ? 22 : narrow ? 28 : Math.round(34 * k), pencil = tight ? 168 : narrow ? 186 : Math.round(204 * k);
      st.setProperty('--fs', (20.5 * k).toFixed(2) + 'px'); st.setProperty('--lh', Math.round(32 * k) + 'px');
      st.setProperty('--fs-ms', (21 * k).toFixed(2) + 'px'); st.setProperty('--lh-ms', (31.5 * k).toFixed(1) + 'px');
      st.setProperty('--text', text + 'px'); st.setProperty('--ms-text', Math.round(572 * k) + 'px');
      st.setProperty('--lm', lm + 'px'); st.setProperty('--pencil', pencil + 'px'); st.setProperty('--gap', gap + 'px');
      const leafw = 32 + lm + (ms ? Math.round(572 * k) + 20 : text) + gap + pencil + 20;
      const per = tight ? 96 : narrow ? 120 : Math.min(260, 150 + Math.max(0, W - 1600) * 0.25);
      st.setProperty('--periph', per + 'px');
      /* the leaf sits a little left of the window's middle; the film needs room to its right */
      st.setProperty('--filmw', Z.clamp(W - per - leafw + 22 - 28, 260, Math.round(400 * k)) + 'px');
      st.setProperty('--leafw', leafw + 'px');
    }
    fit();
    if (ms) buildMsSlips(); else { restoreNotes(); buildNotes(); }
    buildCloth(); buildThreshold();
    const relayout = () => { fit(); T.layout(); };
    window.addEventListener('resize', relayout); window.addEventListener('z:lamp', relayout);
    T.layout(); document.fonts.ready.then(() => { T.layout(); setTimeout(T.layout, 250); });

    /* arrive at a place: ?at=<block id>, or a summons */
    /* a book taken down from Tafel B: its spine travels to the table and opens into the leaf */
    if (Z.carry && Z.carry.spine && performance.now() - Z.carry.t < 4000) {
      const c = Z.carry; Z.carry = null; leaf.style.opacity = '0';
      requestAnimationFrame(() => requestAnimationFrame(() => { const lr = leaf.getBoundingClientRect(); Z.fly(c.rect, { left: lr.left, top: lr.top, width: lr.width, height: Math.min(lr.height, window.innerHeight - lr.top) }, c.html, { ms: 620, fade: 0.9 }).then(() => { leaf.style.opacity = ''; leaf.classList.add('developing'); }); }));
    }
    requestAnimationFrame(() => {
      if (doc.focus) { const el = Z.$(`.loc[data-for="${doc.focus}"]`, col); if (el) T.scrollTo(el, 170); }
      if (o.q && o.q.at) { const el = Z.$(`.blk[data-id="${o.q.at}"]`, col); if (el) T.scrollTo(el, 170); }
      if (o.q && o.q.quote) { const r = findRange(col, o.q.quote); if (r) { T.anchors.push(r); T.scrollTo(r.getBoundingClientRect(), 300); T.drawMarks(); } }
      if (o.summon) Z.summon.replay(T, A.get(o.summon), o.q || {});
      if (o.q && o.q.beside) T.project(o.q.beside);
      if (o.q && o.q.hyper) { root.dataset.hyper = '1'; T.hyperHeld = true; }
    });

    return {
      table: T,
      unmount() { document.removeEventListener('selectionchange', selHandler); window.removeEventListener('resize', relayout); window.removeEventListener('z:lamp', relayout); Z.keys = Z.keys.filter((k) => k !== T.keys); if (T.live && T.live.stop) T.live.stop(); if (window.CSS && CSS.highlights) CSS.highlights.delete('anchor'); },
    };
  }

  Z.views.reader = (view, r) => mountTable(view, { mode: 'book', id: A.get(r.arg) && ['text', 'work', 'passage'].includes(A.typeOf(r.arg)) ? r.arg : 't-moby-dick-42', q: r.q, summon: r.q.summon });
  Z.views.studio = (view, r) => mountTable(view, { mode: 'ms', id: A.get(r.arg) && A.typeOf(r.arg) === 'chapter' ? r.arg : 'ms-unlit/07', q: r.q, summon: r.q.summon });
  /* #summon: the reader with a summons in progress (s-01 on the polar-bear footnote), or any other by ?s= */
  Z.views.summon = (view, r) => {
    const s = A.get(r.q.s || 's-01'), ref = s.anchor.ref, t = A.typeOf(ref);
    if (t === 'chapter') return mountTable(view, { mode: 'ms', id: ref, q: r.q, summon: s.id });
    const pe = A.entry(ref), text = pe.parent ? A.get(pe.parent) : pe.item;
    return mountTable(view, { mode: 'book', id: text.id, q: r.q, summon: s.id });
  };
})();

/* studio.js — the Bench (×40): her manuscript, typed, with the chapter's chain growing as she writes;
   and one objective out, the colony: the whole manuscript as a siphonophore. */
(function () {
  'use strict';
  const H = window.H, A = H.A, M = window.MORPH;
  let leaf = null, cur = 'ms-unlit/07', mode = 'bench', typed = false, base = 0, plate = null;
  const STATE = { revised: 'revised', drafted: 'drafted', stalled: 'stalled', unwritten: 'not written' };

  /* the colony as a thing to point at: svg + a hit area and numeral for every polyp */
  H.colonyWidget = function (ms, width, o) {
    o = o || {};
    const D = H.body(ms.id, o.lod == null ? 2 : o.lod, { alive: o.alive || 'none', key: 'w' });
    const k = width / (D.w + 8), X = (x) => (x - D.x0 + 4) * k, Y = (y) => (y - D.y0 + 4) * k;
    let h = '<div class="colony" style="width:' + width + 'px;height:' + Math.round((D.h + 8) * k) + 'px">' + D.svg({ cls: o.draw ? 'draw' : '', attrs: ' width="' + width + '" height="' + Math.round((D.h + 8) * k) + '"' });
    for (const m of D.marks) {
      if (m.name === 'zooid') {
        const c = A.get(m.data.id), w = Math.max(14, 26 * k);
        h += '<a class="zh' + (c.id === o.alive ? ' on' : '') + ' st-' + c.status + '" href="#studio/' + c.id + '" data-ch="' + c.id + '" style="left:' + (X(m.x) - w / 2) + 'px;top:' + (Y(m.y) - (o.nums ? 20 : 4)) + 'px;width:' + w + 'px;height:' + ((m.data.bottom - m.y) * k + (o.nums ? 24 : 8)) + 'px" data-tip="' +
          H.esc('<b>' + c.n + ' · ' + c.title + '</b><br>' + H.words(c.words) + ' words · ' + STATE[c.status] + (c.lastEdited ? ' · ' + H.date(c.lastEdited) : '') + '<br><i>' + c.summary + '</i>') + '">' + (o.nums ? '<span class="zn lnum">' + c.n + '</span>' : '') + '</a>';
      } else if (m.name === 'part' && o.nums) {
        const pt = ms.parts[m.data], ty = Math.min.apply(null, D.marks.map(q => Y(q.y))) - 66;
        h += '<i class="zl" style="left:' + X(m.x) + 'px;top:' + ty + 'px;height:' + (Y(m.y) - ty) + 'px"></i><span class="zp" style="left:' + (X(m.x) + 8) + 'px;top:' + (ty - 3) + 'px"><i>' + ['Part One', 'Part Two', 'Part Three', 'Part Four'][m.data] + '</i> ' + H.esc(pt.title) + '<br><span class="cap">' + H.esc(pt.span || '') + ' · ' + pt.status + '</span></span>';
      }
    }
    return h + '</div>';
  };

  function locate(ch, blocks, text) { // which paragraph is an agent's reading about? the one that holds its longest quotation
    const qs = (text.match(/“([^”]{6,})”/g) || []).map((q) => q.slice(1, -1)).sort((a, b) => b.length - a.length);
    for (const q of qs) { const b = blocks.find((x) => x.text.includes(q)); if (b) return b.id; }
    return blocks.length ? blocks[0].id : null;
  }

  function benchConfig(chId) {
    const c = A.get(chId), ms = A.get(c.manuscriptId), paras = c.text || c.opening || [];
    const blocks = paras.map((t, i) => ({ id: chId + '#' + (i + 1), n: i + 1, kind: 'para', text: t }));
    const slips = H.slipsFor(chId, (ref) => ref === chId).map((m) => { const b = m.quote ? blocks.find((x) => x.text.includes(m.quote)) : null; m.ref = b ? b.id : locate(c, blocks, m.full.join(' ')); return m; }).filter((m) => m.ref);
    const foreign = []; for (const d of A.discoveries) { if (d.status === 'dismissed') continue; const n = d.nodes.find((x) => x.ref === chId); if (n) { const b = blocks.find((x) => x.text.includes(n.quote)); if (b || blocks.length) foreign.push({ d, ref: (b || blocks[blocks.length - 1]).id }); } }
    const part = ms.parts[(c.part || 1) - 1], words = paras.reduce((s, t) => s + H.wc(t), 0); base = words;
    const head = '<header class="lf-head"><div class="lf-over"><a href="#studio/' + ms.id + '" data-tip="The whole colony — key O"><span class="sc">' + H.esc(ms.title) + '</span></a>' + (part ? ' · ' + ['Part One', 'Part Two', 'Part Three'][c.part - 1] + ', <i>' + H.esc(part.title) + '</i>' : '') + '</div>' +
      '<div class="lf-num">' + c.n + '</div><h1 class="lf-title">' + H.esc(c.title) + '</h1>' +
      '<div class="lf-sub"><span class="lf-count"></span><span class="date" style="margin-left:auto">' + STATE[c.status] + (c.lastEdited ? ' · last touched ' + H.date(c.lastEdited) : '') + '</span></div></header>';
    const rest = c.words - words;
    const after = c.hasFullText ? '' : '<p class="more" contenteditable="false">' + (c.status === 'unwritten' ? 'Nothing is written here yet.' : c.status === 'stalled' && rest < 400 ? 'The chapter stops here: ' + H.words(c.words) + ' words, stalled since ' + H.date(c.lastEdited) + '. ' + H.esc(c.summary) :
      'Only the opening of this chapter is on the bench. The remaining ' + H.words(Math.max(0, rest)) + ' words are in the repository. — ' + H.esc(c.summary)) + '</p>';
    const file = (ms.repo.tree || []).find((f) => new RegExp('/' + String(c.n).padStart(2, '0') + '-').test(f)) || '';
    const log = ms.repo.recentCommits.filter((k) => new RegExp('\\bch\\.?\\s?' + c.n + '\\b', 'i').test(k.message)).slice(0, 4);
    const foot = '<div class="ms-label"><b>leg.</b><span class="v">I. Varley, ' + H.esc(A.meta.owner.city || 'Leith') + '</span><b>loc.</b><span>' + H.esc(ms.repo.path + '/' + file) + '</span><b>head</b><span><span class="v">' + ms.repo.head + '</span> · ' + ms.repo.branch + ' · ' + ms.repo.commits + ' commits since ' + H.date(ms.repo.firstCommit) + '</span>' +
      log.map((k, i) => '<b>' + (i ? '' : 'log') + '</b><span>' + k.hash + ' · ' + H.date(k.date) + ' · <span class="v">' + H.esc(k.message) + '</span></span>').join('') + '</div>';
    const tools = '<h4><a href="#studio/' + ms.id + '">The colony: ' + H.esc(ms.title) + ' — ' + ms.chapters.length + ' chapters, ' + H.words(ms.words) + ' words</a></h4>' + H.colonyWidget(ms, innerWidth < 1301 ? 214 : innerWidth < 1440 ? 232 : innerWidth >= 2200 ? 314 : 266, { alive: chId, lod: 1 });
    const one = M.colony({ parts: [{ zooids: [{ id: chId, size: c.words / 4200, state: c.status, tent: c.motifs.length, alive: true }] }], lod: 2, unit: 30, sag: 8 });
    return { mode: 'studio', voice: 'human', id: chId, blocks, annotations: [], slips, foreign, headHTML: head, footHTML: foot, toolsHTML: tools, editable: true, afterText: after, unit: '¶',
      bodyHTML: H.svg(one, 100), bodyHref: '#studio/' + ms.id, bodyTip: '<b>' + c.title + '</b> — one person of the colony. Its length is its words; the tentilla are its ' + c.motifs.length + ' motifs.',
      cap: (i, lf) => '<span class="lnum">¶ ' + ((lf.blocks[i] || {}).n || 1) + ' of ' + lf.blocks.length + '</span>' };
  }

  function sync() { // the text is hers and changes under her hands: read the paragraphs back and regrow the chain
    if (!leaf) return;
    const ps = H.$$('p.blk, .ms > div, .ms > p:not(.more)', leaf.text), seen = new Set(), blocks = [];
    ps.forEach((p, i) => {
      if (p.classList.contains('more')) return;
      if (!p.classList.contains('blk')) p.className = 'blk';
      let id = p.dataset.b; if (!id || seen.has(id)) { id = cur + '#n' + (++leaf.uid); p.dataset.b = id; } seen.add(id);
      p.dataset.i = blocks.length; const t = p.textContent; p.classList.toggle('dlg', /^[—–]/.test(t));
      blocks.push({ id, n: blocks.length + 1, kind: 'para', text: t });
    });
    leaf.cfg.blocks = blocks; count();
    leaf.buildChain();
    clearTimeout(sync.t); sync.t = setTimeout(() => leaf && leaf.layout(), 160);
  }
  function count() {
    const n = leaf.blocks.reduce((s, b) => s + H.wc(b.text), 0), d = n - base, el = leaf.root.querySelector('.lf-count'); if (!el) return;
    el.innerHTML = '<span class="lnum">' + H.words(n) + '</span> words in ' + leaf.blocks.length + ' paragraphs' + (d ? ' · <b>' + (d > 0 ? '+' : '−') + Math.abs(d) + '</b> since ' + A.get(cur).manuscriptId.replace('ms-', '') + '@' + A.get(A.get(cur).manuscriptId).repo.head : '');
  }

  function mountBench(root, chId) {
    cur = chId; mode = 'bench'; H.here = chId;
    try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch (e) { /* older engines */ }
    leaf = new H.Leaf(root, benchConfig(chId)); H.leaf = leaf;
    leaf.leaf.classList.toggle('typed', typed);
    count();
    let raf = 0;
    /* hyperfocus: while she types the margin recedes (170 ms) and holds still; after 1.2 s of quiet it re-flows (200 ms) and returns */
    const lf = leaf, settle = () => { if (leaf !== lf) return; lf.frozen = false; lf.leaf.classList.remove('typing'); if (lf._owed) lf.layout(); };
    leaf.text.addEventListener('input', () => { lf.frozen = true; lf.leaf.classList.add('typing'); clearTimeout(lf._idle); lf._idle = setTimeout(settle, 1600); if (!raf) raf = requestAnimationFrame(() => { raf = 0; sync(); }); });
    leaf.text.addEventListener('focusout', () => { clearTimeout(lf._idle); settle(); });
    leaf.text.addEventListener('paste', (e) => { e.preventDefault(); document.execCommand('insertText', false, (e.clipboardData || window.clipboardData).getData('text/plain')); });
    const pend = H.pending; H.pending = null;
    if (pend && pend.id === chId && pend.quote) setTimeout(() => { const b = leaf.blocks.find((x) => x.text.includes(pend.quote)); if (b) { const el = leaf.text.querySelector('[data-b="' + CSS.escape(b.id) + '"]'); leaf.scroll.scrollTop = Math.max(0, el.offsetTop + leaf.textTop - innerHeight * 0.36); el.classList.add('flash'); leaf.onScroll(true); } }, 60);
    H.awake();
  }

  /* ---- the colony plate ---- */
  function mountColony(root, msId) {
    mode = 'colony'; const ms = A.get(msId); plate = ms;
    const W = Math.min(innerWidth - 520, 1500);
    const rows = ms.chapters.map((c) => '<a class="er st-' + c.status + (c.id === cur ? ' on' : '') + '" href="#studio/' + c.id + '" data-ch="' + c.id + '"><span class="er-n lnum">' + c.n + '</span><span class="er-t">' + H.esc(c.title) + '</span><span class="er-w lnum">' + (c.words ? H.words(c.words) : '—') + '</span><span class="er-s">' + STATE[c.status] + '</span></a>').join('');
    const others = A.manuscripts.filter((m) => m.id !== msId).map((m) => '<a class="oc" href="#studio/' + m.id + '">' + H.svg(H.body(m.id, 1), 190) + '<span><i>' + H.esc(m.title) + '</i><br><span class="cap">' + m.chapters.length + ' ' + (m.kind === 'essays' ? 'essays' : 'chapters') + ' · ' + H.words(m.words) + ' words</span></span></a>').join('');
    root.innerHTML = '<div class="ps ps-colony"><div class="plate"><header class="pl-h"><div class="pl-no">Bench · the colony</div><h1 class="pl-title">' + H.esc(ms.title) + '</h1>' +
      '<p class="pl-lede">' + H.esc(ms.premise) + '</p></header>' +
      '<div class="colony-wrap">' + H.colonyWidget(ms, W, { alive: cur.startsWith(msId) ? cur : 'none', lod: 3, nums: true, draw: true }) + '</div>' +
      '<div class="pl-foot"><div class="legend">' + [['revised', 'shaded'], ['drafted', 'contour only'], ['stalled', 'tied off, red thread'], ['not written', 'dotted'], ['the polyp in carmine', 'on the bench now'], ['length of polyp and tentacle', 'words'], ['tentilla', 'motifs'], ['beads at the stem', 'slips kept there']].map((l) => '<span><i>' + l[1] + '</i> ' + l[0] + '</span>').join('') + '</div>' +
      '<div class="others">' + others + '</div></div></div>' +
      '<aside class="erkl"><div class="er-h">Erklärung</div><p class="cap">' + H.esc(ms.status) + ' · begun ' + H.date(ms.started) + ' · ' + H.words(ms.words) + ' of ' + H.words(ms.targetWords) + ' words</p><div class="er-list">' + rows + '</div>' +
      '<blockquote class="epi v-bookq">' + H.esc(ms.epigraph.text) + '<cite>' + H.esc(ms.epigraph.source) + '</cite></blockquote>' +
      '<div class="ms-label"><b>repo</b><span class="v">' + H.esc(ms.repo.remote) + '</span><b>head</b><span><span class="v">' + ms.repo.head + '</span> · ' + ms.repo.branch + ' · ' + ms.repo.commits + ' commits</span>' +
      ms.repo.recentCommits.slice(0, 5).map((k, i) => '<b>' + (i ? '' : 'log') + '</b><span>' + H.date(k.date) + ' · <span class="v">' + H.esc(k.message) + '</span></span>').join('') + '</div></aside></div>';
    const link = (id, on) => { for (const el of root.querySelectorAll('[data-ch="' + CSS.escape(id) + '"]')) el.classList.toggle('hot', on); };
    root.addEventListener('mouseover', (e) => { const a = e.target.closest('[data-ch]'); if (a) { link(a.dataset.ch, true); a.addEventListener('mouseleave', () => link(a.dataset.ch, false), { once: true }); } });
  }

  function mount(root, args) {
    let id = args.join('/'); const t = A.typeOf(id);
    if (t === 'manuscript') return mountColony(root, id);
    if (t !== 'chapter') id = cur;
    mountBench(root, id);
  }
  H.surface('studio', {
    field: 'either', quiet: true, mount,
    update(args) { const st = H.$('#stage'); if (leaf) leaf.destroy(); leaf = null; st.innerHTML = ''; mount(st, args); },
    unmount() { if (leaf) leaf.destroy(); leaf = null; },
    resize() { if (leaf) { leaf.layout(); leaf.buildChain(); } },
    onField() { if (leaf) leaf.buildChain(); },
    back() { if (mode === 'bench') H.go('#studio/' + A.get(cur).manuscriptId); else H.go('#library'); },
    key(e) {
      const k = e.key;
      if (mode === 'colony') {
        const chs = plate.chapters, i = Math.max(0, chs.findIndex((c) => c.id === cur));
        if (k === 'ArrowRight' || k === 'ArrowDown') { cur = chs[Math.min(chs.length - 1, i + 1)].id; H.surface.refresh(); return true; }
        if (k === 'ArrowLeft' || k === 'ArrowUp') { cur = chs[Math.max(0, i - 1)].id; H.surface.refresh(); return true; }
        if (k === 'Enter' || k === 'o' || k === 'O') { H.go('#studio/' + (cur.startsWith(plate.id) ? cur : chs[0].id)); return true; }
        return false;
      }
      if (!leaf) return false;
      if (k === 'o' || k === 'O') { H.go('#studio/' + A.get(cur).manuscriptId); return true; }
      if (k === 'f' || k === 'F') { toggleFair(); return true; }
      if (k === 'Enter' || k === 'i') { leaf.text.focus(); return true; }
      return leaf.key(e);
    },
    keyTyping(e) { // she is typing in the manuscript
      if (!leaf || !leaf.text.contains(e.target)) return;
      if (e.key === '@') {
        e.preventDefault();
        const sel = getSelection(), r = sel.rangeCount ? sel.getRangeAt(0) : null; if (!r) return;
        const p = (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentNode).closest('.blk'); if (!p) return;
        sync();
        let quote = sel.isCollapsed ? null : sel.toString().trim();
        if (!quote) { const pre = document.createRange(); pre.selectNodeContents(p); pre.setEnd(r.startContainer, r.startOffset); const off = pre.toString().length, t = p.textContent; let a = t.lastIndexOf('. ', off - 2); a = a < 0 ? 0 : a + 2; let b = t.indexOf('. ', off); b = b < 0 ? t.length : b + 1; quote = t.slice(a, b).trim(); }
        leaf.summon({ agent: 'claude', ref: p.dataset.b, quote, prefill: '@' });
      } else if (e.key === 'Escape') { e.target.blur(); }
      else if (e.key === 'f' && e.altKey) { toggleFair(); }
    },
  });
  H.surface.refresh = () => { const st = H.$('#stage'); st.innerHTML = ''; mountColony(st, plate.id); };
  function toggleFair() { typed = !typed; leaf.leaf.classList.toggle('typed', typed); H.note(typed ? 'Typescript: the draft as her machine set it' : 'The draft in her working face'); requestAnimationFrame(() => leaf.layout()); }
  H.toggleFair = toggleFair;
})();

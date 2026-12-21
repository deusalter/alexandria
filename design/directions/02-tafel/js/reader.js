/* reader.js — the Leaf (×40): an anchor text set as print, with her notes and the agents' slips. Also the #summon route. */
(function () {
  'use strict';
  const H = window.H, A = H.A;
  const NUM = { 't-moby-dick-42': '42', 't-phaedrus-274': '274', 't-confessions-10': 'X', 't-urn-burial-5': 'V', 't-inferno-1': 'I', 't-circles': '' };
  let leaf = null, curId = 't-moby-dick-42';

  function blocksOf(t) {
    const out = [];
    for (const b of t.blocks) {
      if (b.type === 'stanza') out.push({ id: b.id, n: b.n, kind: 'stanza', text: b.lines.map((l) => l.text).join('\n'), em: b.em, firstLine: b.lines[0].n });
      else if (b.type === 'speech') out.push({ id: b.id, n: b.n, kind: 'speech', speaker: b.speaker, text: b.text, em: b.em });
      else out.push({ id: b.id, n: b.n, kind: 'para', text: b.text, em: b.em });
      for (const fid of b.fn || []) {
        const f = t.footnotes.find((x) => x.id === fid); if (!f) continue;
        const em = []; let off = 0; f.paragraphs.forEach((p, i) => { for (const e of (f.em && f.em[i]) || []) em.push([e[0] + off, e[1] + off]); off += p.length + 2; });
        out.push({ id: f.id, n: b.n, kind: 'fn', mark: f.mark, parent: b.id, text: f.paragraphs.join('\n\n'), em });
      }
    }
    return out;
  }

  function config(tid) {
    const t = A.get(tid), w = A.get(t.workId), blocks = blocksOf(t);
    const ids = new Set(blocks.map((b) => b.id));
    const ann = A.annotationsOn(tid).filter((a) => ids.has(a.target));
    const slips = H.slipsFor(tid, (ref) => ids.has(ref) || ref === tid).map((m) => (m.ref === tid ? Object.assign(m, { ref: blocks[0].id }) : m));
    const foreign = [];
    for (const d of A.discoveries) { if (d.status === 'dismissed') continue; for (const n of d.nodes) if (ids.has(n.ref) && !foreign.some((f) => f.d === d)) foreign.push({ d, ref: n.ref }); }
    const yrs = ann.map((a) => +a.date.slice(0, 4));
    const fnN = t.footnotes.length, unit = t.form === 'verse' ? 'tercets' : t.form === 'dialogue' ? 'speeches' : 'paragraphs';
    const head = '<header class="lf-head"><div class="lf-over"><span class="sc">' + H.esc(t.author) + '</span> · <i>' + H.esc(w.title) + '</i>, ' + H.esc(w.yearLabel) + (t.translator ? ' · tr. ' + H.esc(t.translator) : '') + '</div>' +
      (NUM[tid] ? '<div class="lf-num">' + NUM[tid] + '</div>' : '<div style="height:34px"></div>') + '<h1 class="lf-title">' + H.esc(t.title) + '</h1>' +
      '<div class="lf-sub"><span class="cap"><b>' + H.words(t.words) + '</b> words in <b>' + t.blockCount + '</b> ' + unit + (fnN ? ', <b>' + fnN + '</b> notes of the author’s' : '') + '</span>' +
      (ann.length ? '<span class="cap"><b>' + ann.length + '</b> notes of hers, ' + Math.min(...yrs) + '–' + Math.max(...yrs) + '</span>' : '') + '</div></header>';
    const tools = '<h4>Leaves in the cabinet with a full text</h4>' + A.texts.map((x) => '<a class="other' + (x.id === tid ? ' on' : '') + '" href="#reader/' + x.id + '"><span class="xb">' + H.bodySVG(x.workId, 18) + '</span><span class="xt">' + H.esc(A.get(x.workId).short) + '</span><i>' + H.esc(x.short) + '</i></a>').join('');
    return {
      mode: 'reader', voice: 'book', id: tid, blocks, annotations: ann, slips, foreign, headHTML: head, toolsHTML: tools, unit: t.form === 'verse' ? 'tercet' : t.form === 'dialogue' ? 'speech' : '¶',
      footHTML: '<div class="lf-end cap">' + H.esc(t.source.name) + ', eBook ' + t.source.ebook + ' · ' + H.esc(w.edition || '') + '<br>Her copy: ' + H.esc(w.format) + ', ' + w.pages + ' pp., acquired ' + H.date(w.acquired) + '; last opened ' + H.date(w.lastOpened) + '.</div>',
      bodyHTML: H.bodySVG(w.id, 100, 2), bodyHref: '#library/' + w.id, bodyTip: '<b>' + w.short + '</b> — its body. ' + H.legend(w.id).map((l) => l[0] + ': ' + l[2]).join(' · '),
      cap: (i, lf) => { const b = lf.blocks[i]; return '<span class="lnum">' + (t.form === 'verse' ? 'tercet ' : '¶ ') + (b ? b.n : 1) + ' of ' + t.blockCount + '</span>'; },
    };
  }

  function mount(root, args, summonMode) {
    let tid = args[0] && A.typeOf(args[0]) === 'text' ? args[0] : (summonMode ? 't-moby-dick-42' : curId);
    curId = tid; H.here = tid;
    leaf = new H.Leaf(root, config(tid)); H.leaf = leaf;
    const pend = H.pending; H.pending = null;
    const sub = args[1];
    if (pend && pend.id.split(':')[0] === tid) setTimeout(() => leaf.goTo(pend.id, pend.quote), 60);
    else if (sub) setTimeout(() => leaf.goTo(tid + ':' + sub), 60);
    if (summonMode) setTimeout(() => replay(args[1]), 80);
    H.awake();
  }
  /* #summon: the footnote about the polar bear, 19 March 2025, as it happened */
  function replay(which) {
    const sid = which && A.typeOf(which) === 'summons' ? which : 's-01', rec = A.get(sid);
    for (const old of leaf.slips.filter((s) => s.m.key === sid || s.m.src === sid)) leaf.removeSlip(old, true);
    const i = leaf.blocks.findIndex((b) => b.id === rec.anchor.ref); if (i < 0) return;
    const el = leaf.text.querySelector('[data-i="' + i + '"]');
    leaf.scroll.scrollTop = Math.max(0, el.offsetTop + leaf.textTop - innerHeight * 0.2); leaf.onScroll(true);
    leaf.summon({ agent: rec.agent, ref: rec.anchor.ref, quote: rec.anchor.quote, recorded: sid });
  }
  const common = {
    field: 'either', quiet: true,
    unmount() { if (leaf) leaf.destroy(); leaf = null; },
    resize() { if (leaf) { leaf.layout(); leaf.buildChain(); } },
    onField() { if (leaf) leaf.buildChain(); },
    back() { H.go('#library/' + A.get(curId).workId); },
    key(e) {
      if (!leaf) return false;
      if (e.key === 't' || e.key === 'T') { const i = A.texts.findIndex((t) => t.id === curId); H.go('#reader/' + A.texts[(i + 1) % A.texts.length].id); return true; }
      return leaf.key(e);
    },
  };
  H.surface('reader', Object.assign({}, common, {
    mount: (root, args) => mount(root, args, false),
    update(args) { const st = H.$('#stage'); if (leaf) leaf.destroy(); st.innerHTML = ''; mount(st, args, false); },
  }));
  H.surface('summon', Object.assign({}, common, {
    mount: (root, args) => mount(root, ['t-moby-dick-42', args[0]], true),
    update(args) { const st = H.$('#stage'); if (leaf) leaf.destroy(); st.innerHTML = ''; mount(st, ['t-moby-dick-42', args[0]], true); },
  }));
})();

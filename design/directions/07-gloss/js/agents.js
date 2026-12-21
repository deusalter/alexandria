// agents.js — a glossator's memory. The same page, everted: the machine that lives in ring II
// of her pages is here at the centre, in its own face, and she is the one in the margin.
// The root page is a Bayle leaf: a short article above the waterline, a sea of remarks below.
(function () {
  'use strict';
  const { A, el } = App;
  let stage = null, S = null;
  const KIND = { understanding: 'understanding', interpretations: 'reading', hypotheses: 'hypothesis', research: 'research' };
  const LIST = { understanding: 'understanding', interpretation: 'interpretations', hypothesis: 'hypotheses', research: 'research' };
  const wt = (c) => 'wt' + Math.max(1, Math.min(6, Math.ceil((c == null ? 0.5 : c) * 6)));
  const STATUS = {
    'open': { sign: '?', word: 'open' }, 'supported': { sign: '+', word: 'supported' }, 'weakened': { sign: '−', word: 'weakened' },
    'confirmed-by-human': { sign: 'I.V.', word: 'confirmed by her', h: true }, 'rejected-by-human': { sign: 'I.V.', word: 'rejected by her', h: true, strike: 'struck-h' },
    'abandoned': { sign: '×', word: 'abandoned by its author', strike: 'struck' }
  };
  const short = (s, n) => s.length <= n ? s : s.slice(0, n).replace(/\s\S*$/, '') + ' …';
  const num = (id) => id.split('-').slice(1).join(' ');

  function regions(g) {
    const U = App.U;
    return {
      L: { x: g.r2LX + U(14), w: g.r1LX + g.r1W - g.r2LX - U(14) },
      R: { x: g.r1RX + U(14), w: g.r2RX + g.r2RW - g.r1RX - U(14) }
    };
  }
  const heading = (t) => ({ cls: 'gl-h', paras: [{ runs: [{ t, c: 'reg-h', nohy: true }], align: 'left' }] });

  function hypPara(h, ag, brief) {
    const st = STATUS[h.status] || STATUS.open;
    const runs = [{ t: brief ? short(h.claim, 96) : h.claim, c: wt(h.confidence) + (st.strike ? ' ' + st.strike : ''), a: { ref: h.id } }];
    runs.push({ t: '  ' });
    runs.push({ t: 'c. ' + h.confidence.toFixed(2) + (brief ? '' : ' · ' + st.word + ' · ' + h.evidence.length + ' witnesses'), c: 'meta num', nohy: true });
    return { id: h.id, runs, hang: { t: st.sign, c: 'gl-key' + (st.h ? ' q-h cs' : '') } };
  }

  // ── the root page ────────────────────────────────────────────────────────────────
  function root() {
    const ag = S.ag, v = App.V[ag.id], g = S.g, U = App.U;
    const e = App.esc;
    stage.innerHTML = '';
    const isl = el('div', 'island ag-isl ' + v.c);
    Object.assign(isl.style, { left: g.islX + 'px', top: g.top + 'px', width: g.islW + 'px', height: (g.islB - g.top) + 'px' });
    const H0 = g.islB - g.top;
    let y = 0;
    const leaf = S.leaf || 0;
    const fl = U(16), cw = (g.islW - U(28)) / 2;
    // the sea: her machine's settled understandings, lettered like Bayle's remarks
    const sea = ag.memory.understanding.map((u, i) => {
      const runs = [{ t: u.title.replace(/\.$/, '') + '. ', c: 'ttl', a: { ref: u.id } }].concat(App.runs(u.text, ag.id, {}));
      runs.push({ t: '  ' }); runs.push({ t: 'rev. ' + u.revisions.length + ' · ' + App.date(u.updated), c: 'meta num', nohy: true });
      return { id: u.id, runs, hang: { t: '(' + String.fromCharCode(65 + i) + ')', c: 'gl-key' }, gap: i ? 0.5 : 0 };
    });
    let seaTop = 0, rows0 = 0;
    if (leaf === 0) {
      isl.appendChild(el('div', 'ag-temp ' + v.ring, e(ag.temperament) + ' &nbsp;·&nbsp; here since ' + App.date(ag.since)));
      const nm = el('div', 'ag-name ' + v.tx + ' ' + v.c, e(ag.name)); nm.style.top = U(18) + 'px';
      isl.appendChild(nm);
      y = U(92);
      const lines = Typeset.flow([{ runs: App.runs(ag.self, ag.id, {}) }], (k) => ({ x: 0, y: y + k * U(28), w: g.islW }), { base: v.tx, tol: 2.5 });
      Typeset.paint(isl, lines, { fontSize: App.fs(v.tx) });
      y += lines.length * U(28) + U(10);
      const mn = el('div', 'ag-manner ' + v.ring, ag.manner.map(e).join(' &nbsp;·&nbsp; '));
      mn.style.top = y + 'px'; isl.appendChild(mn);
      y += U(44);
      seaTop = y;
      rows0 = Math.floor((H0 - seaTop) / fl);
    }
    const rowsN = Math.floor((H0 - U(8)) / fl);
    const slotAt = (k) => {
      // which leaf, which column, which row
      let lf = 0, kk = k, rows = rows0;
      if (kk >= rows0 * 2) { kk -= rows0 * 2; lf = 1 + Math.floor(kk / (rowsN * 2)); kk %= rowsN * 2; rows = rowsN; }
      const c = kk < rows ? 0 : 1, r = c ? kk - rows : kk;
      return { x: c * (cw + U(28)), y: (lf === 0 ? S.seaTop0 : U(8)) + r * fl, w: cw, col: lf };
    };
    S.seaTop0 = leaf === 0 ? seaTop : S.seaTop0;
    // (the slots need leaf 0's geometry even when we are on a later leaf)
    if (leaf > 0 && S.rows0 != null) rows0 = S.rows0; else S.rows0 = rows0;
    const seaLines = Typeset.flow(sea, slotAt, { base: v.ring, tol: 3.5, hyphenPenalty: 30 });
    const leaves = 1 + Math.max.apply(null, seaLines.map(l => l.col || 0));
    S.leaves = leaves;
    const here = seaLines.filter(l => (l.col || 0) === leaf);
    const box = el('div', 'gl sea');
    Typeset.paint(box, here, { fontSize: App.fs(v.ring) });
    isl.appendChild(box);
    const wy = (leaf === 0 ? seaTop : U(8)) - U(12);
    const wl = el('div', 'waterline'); wl.style.left = '0'; wl.style.width = g.islW + 'px'; wl.style.top = wy + 'px';
    isl.appendChild(wl);
    stage.appendChild(isl);

    // the regions: hypotheses on one hand, readings and researches on the other
    const r2 = el('div', 'ringII');
    const reg = regions(g);
    const col = (r) => ({ x: r.x, w: r.w, top: g.top, bottom: g.colBot, lead: g.rl, base: v.ring, gap: U(9), tol: 3.5 });
    const hyp = [heading('Hypotheses, by weight of belief')].concat(ag.memory.hypotheses.slice().sort((a, b) => b.confidence - a.confidence).map(h => ({ id: h.id, cls: 'gl', data: { ref: h.id }, paras: [hypPara(h, ag)] })));
    Page.stack(r2, hyp, col(reg.L));
    const rd = [heading('Readings')].concat(ag.memory.interpretations.map(it => ({
      id: it.id, cls: 'gl', data: { ref: it.id },
      paras: [{ id: it.id, runs: [{ t: it.title.replace(/\.$/, '') + '. ', c: 'ttl' }, { t: short(it.text, 110) + '  ', c: wt(it.confidence) }, { t: '→ ' + App.cite(it.target) + ' · c. ' + it.confidence.toFixed(2), c: 'meta num', nohy: true }] }]
    })));
    const rs = [heading('Researches')].concat(ag.memory.research.map(it => ({ id: it.id, cls: 'gl', data: { ref: it.id }, paras: [{ id: it.id, runs: [{ t: it.question + '  ' }, { t: App.date(it.date) + ' · ' + it.sources.length + ' sources', c: 'meta num', nohy: true }] }] })));
    // readings are many: let them take what the researches leave
    const rcol = col(reg.R);
    const probe = el('div');
    const endRs = Page.stack(probe, rs, Object.assign({}, rcol)) - g.top;
    rcol.bottom = g.colBot - endRs - U(8);
    const fit = [];
    for (const it of rd) { fit.push(it); const end = Page.stack(el('div'), fit.slice(), Object.assign({}, rcol, { bottom: 1e6 })); if (end > rcol.bottom) { fit.pop(); break; } }
    Page.stack(r2, fit, rcol);
    if (fit.length < rd.length) { const more = el('div', 'gl more ' + v.ring, '… and ' + (rd.length - fit.length) + ' more, by leap <kbd>/</kbd>'); more.style.left = rcol.x + 'px'; more.style.top = (rcol.bottom - U(8)) + 'px'; r2.appendChild(more); }
    rs.forEach(it => { it.anchorY = null; });
    Page.stack(r2, rs, Object.assign(col(reg.R), { top: g.colBot - endRs + U(6) }));
    stage.appendChild(r2);
    Typeset.justify(stage);

    furniture(null);
    App.foot('the memory of ' + e(ag.short) + ' · ' + ag.memory.understanding.length + ' understandings · ' + ag.memory.hypotheses.length + ' hypotheses', (leaf + 1) + ' / ' + leaves);
    App.direct([{ k: '← →', t: 'glossator' }, leaves > 1 ? { k: 'Space', t: leaf + 1 < leaves ? 'the sea continues' : 'first leaf', fn: () => turn(1) } : { t: '' }, { t: 'a weight is a belief: heavier, surer' }, { k: '0–5', t: 'rings' }, { k: 'N', t: App.night ? 'day' : 'night', fn: () => App.setNight(!App.night) }]);
    App.arrive(isl);
  }
  function turn(n) { S.leaf = ((S.leaf || 0) + n + S.leaves) % S.leaves; root(); }

  function furniture(it) {
    const ag = S.ag, e = App.esc;
    const sw = App.agents.map(a => '<span class="' + App.V[a].q + (a === ag.id ? ' b' : '') + '" data-ref="' + a + '" style="cursor:pointer;font-variant-caps:normal;letter-spacing:0;font-size:1.15em;margin-right:.6em">' + App.V[a].sig + '</span>').join('');
    App.head(sw + ' &nbsp; ' + (it ? '<b data-ref="' + ag.id + '">' + e(ag.name) + '</b>' : e(ag.name)) + ' &nbsp;·&nbsp; memory',
      it ? '<span class="sc">' + KIND[LIST[it.kind]] + ' ' + num(it.id).replace(/^\w+ /, '') + '</span> &nbsp; ' + e(short(it.title || it.claim || it.question, 60)) : '<span class="sc">the glossator</span> &nbsp; ' + e(ag.temperament));
  }

  // ── one item, brought to the centre ──────────────────────────────────────────────
  function item() {
    const ag = S.ag, it = S.it, v = App.V[ag.id], g = S.g, U = App.U, e = App.esc;
    stage.innerHTML = '';
    const isl = el('div', 'island ag-isl');
    Object.assign(isl.style, { left: g.islX + 'px', top: g.islY + 'px', width: g.islW + 'px', height: g.islH + 'px' });
    const st = it.kind === 'hypothesis' ? (STATUS[it.status] || STATUS.open) : null;
    const when = it.created || it.date || it.updated;
    const kick = el('div', 'ag-kick ' + v.ring, '<span class="sig">' + v.sig + '</span> &nbsp;' + KIND[LIST[it.kind]] + ' ' + num(it.id).replace(/^\w+ /, '') + ' &nbsp;·&nbsp; ' + (it.kind === 'understanding' ? 'last revised ' : it.kind === 'hypothesis' ? 'first stated ' : '') + App.date(when) + (st ? ' &nbsp;·&nbsp; ' + (st.h ? '<span class="q-h">' + st.word + '</span>' : st.word) : ''));
    isl.appendChild(kick);
    let y = U(34);
    const paras = [];
    const lead = U(28);
    if (it.title) paras.push({ runs: [{ t: it.title, c: 'b' }], align: 'left' });
    if (it.question) paras.push({ runs: [{ t: it.question, c: 'b' }], align: 'left' });
    const body = it.claim || it.text || it.summary;
    const cls = it.kind === 'hypothesis' ? wt(it.confidence) + (st.strike ? ' ' + st.strike : '') : (it.confidence != null ? wt(it.confidence) : '');
    const runs = App.runs(body, ag.id, { c: cls || undefined });
    paras.push({ runs, gap: paras.length ? 0.5 : 0, align: it.kind === 'hypothesis' ? 'left' : undefined });
    const big = it.kind === 'hypothesis' && body.length < 260;
    const base = v.tx, L = big ? U(36) : lead;
    const hb = el('div', big ? 'ag-big' : '');
    const lines = Typeset.flow(paras, (k) => ({ x: 0, y: y + k * L, w: g.islW }), big ? { base: v.tx + ' big', mode: 'greedy', align: 'left', hyphenate: false } : { base, tol: 2.5 });
    Typeset.paint(hb, lines, { fontSize: App.fs(base), protrude: !big });
    isl.appendChild(hb);
    y += (lines.used) * L + U(18);

    // confidence, as a ruled measure
    if (it.confidence != null) {
      const m = el('div', 'measure ' + v.c);
      m.style.top = y + 'px'; m.style.width = g.islW + 'px';
      m.innerHTML = '<i style="width:' + (it.confidence * 100) + '%"></i><b style="left:' + (it.confidence * 100) + '%" class="' + v.ring + (it.confidence < 0.2 ? ' lo' : '') + '">c. ' + it.confidence.toFixed(2) + '</b><u style="left:0">0</u><u style="right:0">1</u>';
      isl.appendChild(m);
      y += U(46);
    }

    // below the waterline: what it rests on
    const below = [];
    let belowHead = '';
    if (it.evidence) {
      belowHead = 'witnesses';
      it.evidence.forEach(ev => {
        const sv = App.voice(ev.ref);
        const runs = [{ t: App.cite(ev.ref), c: 'ref ' + sv.c + ' b', a: { ref: ev.ref }, nohy: true }, { t: '  ' }].concat(App.runs(ev.note, ag.id, ev.weight < 0 ? { c: 'i' } : {}));
        below.push({ id: ev.ref, runs, hang: { t: ev.weight < 0 ? 'contra' : 'pro', c: 'gl-key cs' }, gap: below.length ? 0.4 : 0 });
      });
    } else if (it.revisions) {
      belowHead = 'revisions';
      it.revisions.forEach(r => below.push({ runs: [{ t: App.date(r.date) + '  ', c: 'num b', nohy: true }].concat(App.runs(r.note, ag.id, {})), gap: below.length ? 0.4 : 0 }));
    } else if (it.findings) {
      belowHead = 'findings';
      it.findings.forEach((f, i) => below.push({ runs: App.runs(f, ag.id, {}), hang: { t: String(i + 1), c: 'gl-key' }, gap: i ? 0.4 : 0 }));
    }
    if (below.length) {
      const wl = el('div', 'waterline'); wl.style.left = '0'; wl.style.width = g.islW + 'px'; wl.style.top = (y + U(2)) + 'px';
      isl.appendChild(wl);
      const lab = el('div', 'ag-below ' + v.ring, belowHead); lab.style.top = (y + U(8)) + 'px'; isl.appendChild(lab);
      y += U(34);
      const cw = (g.islW - U(64)) / 2, fl = U(16);
      const rows = Math.max(4, Math.floor((g.islH - y) / fl));
      // balance the two columns
      const all = Typeset.flow(below, (k) => ({ x: 0, y: 0, w: cw }), { base: v.ring, tol: 3.5 });
      const total = all.used, half = Math.min(rows, Math.ceil(total / 2) + 1);
      const slots = (k) => { const c = k < half ? 0 : 1, r = c ? k - half : k; if (r >= rows) return null; return { x: U(36) + c * (cw + U(64)), y: y + r * fl, w: cw - U(4) }; };
      const bl = Typeset.flow(below, slots, { base: v.ring, tol: 3.5, hyphenPenalty: 30 });
      const bx = el('div', 'gl sea');
      Typeset.paint(bx, bl, { fontSize: App.fs(v.ring) });
      isl.appendChild(bx);
    }
    stage.appendChild(isl);

    // ring I: her verdict, beside the claim
    const reg = regions(g);
    const r1 = el('div', 'ringI');
    let ry = g.islY + U(34);
    if (it.human) {
      const paras = Page.noteParas({ id: it.id, lemma: it.human.stance, text: it.human.text, date: it.human.date });
      ry = Page.stack(r1, [{ paras, cls: 'nt', anchorY: ry + App.baseline(v.tx) - App.baseline('f-hand') }], { x: reg.R.x, w: Math.min(reg.R.w, U(300)), top: g.top, bottom: g.colBot, lead: g.hl, base: 'f-hand', mode: 'greedy', align: 'left', hyphenate: false }) + U(18);
    }
    stage.appendChild(r1);

    // ring II: left, where it came from; right, its neighbours
    const r2 = el('div', 'ringII');
    const col = (r, top, o) => Object.assign({ x: r.x, w: r.w, top, bottom: g.colBot, lead: g.rl, base: v.ring, gap: U(9), tol: 3.5 }, o || {});
    if (it.history) {
      const hs = [heading('History of the belief')].concat(it.history.map(h => ({ cls: 'gl', paras: [{ runs: [{ t: App.date(h.date), c: 'num', nohy: true }, { t: '  c. ' + h.confidence.toFixed(2) + '  ', c: wt(h.confidence) + ' num', nohy: true }].concat(App.runs(h.note, ag.id, { c: wt(h.confidence) })) }] })));
      Page.stack(r2, hs, col(reg.L, g.islY));
    } else if (it.target) {
      const tv = App.voice(it.target);
      let txt = '';
      try { txt = A.textOf(it.target).replace(/\*/g, '').replace(/\n+/g, ' '); } catch (x) { txt = ''; }
      const face = tv.k === 'h' ? 'f-hand' : 'f-bookfn';
      const hd = el('div', 'tgt-h f-app ' + tv.c, e(App.cite(it.target)) + ' &nbsp;→');
      hd.dataset.ref = it.target; hd.style.left = reg.L.x + 'px'; hd.style.top = (g.islY + U(4)) + 'px';
      r2.appendChild(hd);
      if (txt) {
        const tl = Typeset.flow([{ runs: [{ t: short(txt, 900) }] }], (k) => { const yy = g.islY + U(30) + k * U(20); return yy + U(20) > g.colBot ? null : { x: reg.L.x, y: yy, w: reg.L.w - U(40) }; }, face === 'f-hand' ? { base: face, mode: 'greedy', align: 'left', hyphenate: false } : { base: face, tol: 3 });
        const tb = el('div', 'tgt'); tb.dataset.ref = it.target;
        Typeset.paint(tb, tl, { fontSize: App.fs(face) });
        r2.appendChild(tb);
      }
    } else if (it.sources) {
      const ss = [heading('Sources')].concat(it.sources.map(s => ({ cls: 'gl', data: s.ref ? { ref: s.ref } : null, paras: [{ runs: [{ t: s.author + '. ', c: 'q-book sc' }, { t: s.title, c: 'q-book i' }, { t: ', ' + s.year + '.', c: 'q-book', nohy: true }], rest: U(12), align: 'left' }] })));
      Page.stack(r2, ss, col(reg.L, g.islY, { mode: 'greedy', align: 'left' }));
    }
    const sib = ag.memory[LIST[it.kind]];
    const ix = [heading('The other ' + (it.kind === 'hypothesis' ? 'hypotheses' : it.kind === 'interpretation' ? 'readings' : it.kind === 'research' ? 'researches' : 'understandings'))].concat(sib.filter(x => x.id !== it.id).map(x => ({
      cls: 'gl', data: { ref: x.id },
      paras: [x.kind === 'hypothesis' ? hypPara(x, ag, true) : { runs: [{ t: short(x.title || x.question, 80), c: x.confidence != null ? wt(x.confidence) : '' }] }]
    })));
    Page.stack(r2, ix, col(reg.R, Math.max(ry, g.islY + U(150)), { gap: U(5), mode: 'greedy', align: 'left', hyphenate: false }));
    stage.appendChild(r2);
    Typeset.justify(stage);

    furniture(it);
    const i = sib.indexOf(it);
    App.foot('the memory of ' + e(ag.short) + ' · ' + it.id, (i + 1) + ' / ' + sib.length);
    App.direct([{ k: '← →', t: KIND[LIST[it.kind]] }, { k: 'Esc', t: 'back to ' + e(ag.short), fn: () => App.go('#agent-memory/' + ag.id) }, { t: 'a weight is a belief: heavier, surer' }].concat(/^c[lx]-h-09$/.test(it.id) ? [{ k: '=', t: 'set against the other’s', fn: () => App.go('#dispute/h-09') }] : [{ k: 'N', t: App.night ? 'day' : 'night', fn: () => App.setNight(!App.night) }]));
    App.arrive(isl);
  }

  function enter(args, st) {
    stage = st;
    const ag = A.agent(args[0]) || A.agent('claude');
    const it = args[1] && A.get(args[1]) && A.get(args[1]).agent === ag.id ? A.get(args[1]) : null;
    S = { ag, it, g: Page.geo(), leaf: 0 };
    if (it) item(); else root();
  }
  function key(e, typing) {
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return false;
    const k = e.key;
    const d = k === 'ArrowRight' || k === 'ArrowDown' ? 1 : k === 'ArrowLeft' || k === 'ArrowUp' ? -1 : 0;
    if (S.it) {
      const sib = S.ag.memory[LIST[S.it.kind]];
      if (d) { const n = sib[(sib.indexOf(S.it) + d + sib.length) % sib.length]; App.go('#agent-memory/' + S.ag.id + '/' + n.id); return true; }
      if (k === 'Escape') { App.go('#agent-memory/' + S.ag.id); return true; }
      if (k === '=' && /^c[lx]-h-09$/.test(S.it.id)) { App.go('#dispute/h-09'); return true; }
      return false;
    }
    if (d) { const i = App.agents.indexOf(S.ag.id); App.go('#agent-memory/' + App.agents[(i + d + 3) % 3]); return true; }
    if (k === ' ' || k === 'PageDown') { turn(1); return true; }
    if (k === 'PageUp') { turn(-1); return true; }
    return false;
  }
  App.surfaces['agent-memory'] = { enter, key, remake: () => App.route() };
})();

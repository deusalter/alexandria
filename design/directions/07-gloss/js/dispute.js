// dispute.js — the disputation. Two glossators answer the same question; their answers are set
// side by side at the centre (the island belongs to whoever is speaking), and the gutter between
// them carries the signs of an apparatus — = they agree, ≈ nearly, ≠ they part — each with a
// hairline leader to the exact clause on either side. Nobody adjudicates unless she does.
// Adopted from the interaction study's "disputation" (design/studies/interaction, #disputation),
// set in this direction's faces and inks. Every sentence is recorded corpus text.
(function () {
  'use strict';
  const { A, el } = App;
  const esc = App.esc;
  let S = null, stage = null, timer = 0;
  const seen = {};                    // what she decided, per disputation, for this session

  // the disputations the corpus can support: two recorded answers to one question
  const TOPICS = {
    's-10': () => {
      const s = A.get('s-10'), d = A.get('d-05');
      return {
        id: 's-10', date: s.date, about: d, kicker: 'on parallel ' + App.roman(5).toUpperCase() + ', “' + d.title + '”',
        q: s.prompt, her: s.followups.find(f => f.who === 'ines').text,
        L: { agent: 'codex', head: 'counts', paras: s.response },
        R: { agent: 'claude', head: 'reads', paras: [s.followups.find(f => f.who === 'claude').text] },
        lemma: { label: 'The Unlit Coast', items: A.get('ms-unlit').chapters.filter(c => c.words).map(c => ({ n: c.n, w: c.words, hit: [7, 14, 21].includes(c.n) })) },
        pairs: [
          { l: 'Chapters 7, 14 and 21 are each the shortest chapter in their group of seven', r: 'you have needed it three times', rel: '=', why: 'both accept the observation' },
          { l: 'What I cannot establish is intention', r: 'the blank deliberate', rel: '≠', why: 'intention: not established, or deliberate' },
          { l: '“blank” is a category I applied after seeing the pattern', r: 'I think there is a rhythm', rel: '≠', why: 'an artefact of counting, or a need of the book' },
          { l: 'I have therefore set the confidence at 0.55', r: 'I hold that at about even odds', rel: '≈', why: '0.55 against “even”' }
        ],
        back: '#discovery/d-05'
      };
    },
    'h-09': () => {
      const cl = A.get('cl-h-09'), cx = A.get('cx-h-09');
      const hyp = (x) => [x.claim].concat(x.evidence.map(e => (e.weight > 0 ? 'For: ' : e.weight < 0 ? 'Against: ' : 'Neither: ') + e.note));
      return {
        id: 'h-09', date: cx.history[cx.history.length - 1].date, kicker: 'two hypotheses about her objections',
        q: '@claude @codex what do my objections have in common?', her: '',
        L: { agent: 'codex', head: cx.status + ', ' + cx.confidence, paras: hyp(cx) },
        R: { agent: 'claude', head: cl.status + ', ' + cl.confidence, paras: hyp(cl) },
        pairs: [
          { l: 'do not chiefly target consolation', r: 'fall mainly on authors at the moment they offer consolation', rel: '≠', why: 'the two claims contradict' },
          { l: 'of nine annotations of kind “objection”, four do', r: 'Codex counts four of nine', rel: '=', why: 'Claude accepts the count' },
          { l: 'About evidence', r: 'evidence (Melville’s footnote)', rel: '≈', why: 'both file one objection under evidence, for different reasons' }
        ],
        back: '#agent-memory/codex/cx-h-09'
      };
    }
  };

  // a paragraph as words, with the paired clauses marked; every word is present from the start
  // (hidden until written), so the page never reflows while the answers are being written
  function words(text, pairs, side) {
    const marks = [];
    pairs.forEach((p, i) => { const q = side === 'L' ? p.l : p.r; const k = text.indexOf(q); if (k >= 0 && !marks.some(m => k < m.e && k + q.length > m.s)) marks.push({ s: k, e: k + q.length, i, rel: p.rel }); });
    marks.sort((a, b) => a.s - b.s);
    let html = '', at = 0, n = 0;
    const put = (t) => t.split(/(\s+)/).map(w => w.trim() ? '<span class="w" data-n="' + (n++) + '">' + esc(w) + '</span>' : w).join('');
    marks.forEach(m => {
      html += put(text.slice(at, m.s));
      html += '<span class="cl rel-' + (m.rel === '=' ? 'eq' : m.rel === '≈' ? 'ap' : 'ne') + '" data-p="' + m.i + '">' + put(text.slice(m.s, m.e)) + '</span>';
      at = m.e;
    });
    html += put(text.slice(at));
    return { html, n };
  }

  function enter(args, st) {
    stage = st;
    const key = TOPICS[args[0]] ? args[0] : 's-10';
    const T = TOPICS[key]();
    const U = App.U, W = App.W, H = App.H;
    S = { T, key, side: seen[key] || null };
    const colW = U(470), gut = U(196);
    const x0 = Math.round((W - (colW * 2 + gut)) / 2);
    const top = U(96);
    const root = el('div', 'dsp');
    stage.appendChild(root);
    // her question, in her hand, at the head: the lemma of the whole disputation
    const qh = el('div', 'dsp-q');
    qh.style.left = x0 + 'px'; qh.style.width = (colW * 2 + gut) + 'px'; qh.style.top = top + 'px';
    const qq = T.q.replace(/@(\w+)/g, (m, a) => '<span class="' + App.V[a].q + ' b">@' + a + '</span>');
    qh.innerHTML = '<div class="dsp-k">a disputation · ' + App.date(T.date) + ' · ' + esc(T.kicker) + '</div><div class="dsp-her f-handtx">' + qq.replace(/^((?:<span[^>]*>@\w+<\/span>\s*)+)(.*)$/, '$1<i>$2</i>') + '</div>' + (T.about ? '<div class="dsp-thesis">' + App.runs(T.about.thesis, 'book').map(r => '<span class="' + (r.c || '') + '">' + esc(r.t) + '</span>').join('') + '</div>' : '');
    root.appendChild(qh);
    // the two columns
    const colTop = top + U(150);
    S.cols = {};
    ['L', 'R'].forEach((side, i) => {
      const c = T[side], v = App.V[c.agent];
      const col = el('div', 'dsp-col dsp-' + v.k + (S.side && S.side !== c.agent ? ' aside' : ''));
      col.style.left = (x0 + i * (colW + gut)) + 'px'; col.style.top = colTop + 'px'; col.style.width = colW + 'px';
      let total = 0;
      const body = c.paras.map(p => { const w = words(p, T.pairs, side); total += w.n; return '<p>' + w.html + '</p>'; }).join('');
      col.innerHTML = '<div class="dsp-h ' + v.c + '"><span class="sig">' + esc(v.sig) + '</span> ' + esc(v.name) + ' <i>' + esc(c.head) + '</i></div><div class="dsp-b ' + v.tx + '">' + body + '</div>';
      // number words across paragraphs
      col.querySelectorAll('.w').forEach((w, k) => { w.dataset.n = k; });
      root.appendChild(col);
      S.cols[side] = { el: col, n: total, at: 0, agent: c.agent };
    });
    // the gutter
    const gx = x0 + colW, svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', 'dsp-gut');
    Object.assign(svg.style, { left: (gx - U(14)) + 'px', top: '0px', width: (gut + U(28)) + 'px', height: H + 'px' });
    root.appendChild(svg);
    S.svg = svg; S.gx = gx; S.gut = gut; S.x0 = x0; S.colW = colW; S.colTop = colTop;
    // the outer rings: the lemma (her chapters, by length) on the left; the ledger on the right
    if (T.lemma) {
      const lm = el('div', 'dsp-lemma');
      lm.style.left = U(40) + 'px'; lm.style.top = colTop + 'px'; lm.style.width = (x0 - U(80)) + 'px';
      const mx = Math.max.apply(null, T.lemma.items.map(i => i.w));
      lm.innerHTML = '<div class="dsp-sm">' + esc(T.lemma.label) + ', chapters by length</div>' + T.lemma.items.map(i => '<div class="lm-r' + (i.hit ? ' hit' : '') + '"><span class="lm-n">' + App.roman(i.n) + '</span><span class="lm-b" style="width:' + (i.w / mx * 100).toFixed(1) + '%"></span><span class="lm-w">' + i.w.toLocaleString('en') + '</span></div>').join('');
      root.appendChild(lm);
      lm.addEventListener('click', (e) => { const r = e.target.closest('.lm-r'); if (r) App.go('#studio/ms-unlit/' + String(T.lemma.items[[...lm.querySelectorAll('.lm-r')].indexOf(r)].n).padStart(2, '0'), r); });
    }
    const led = el('div', 'dsp-led');
    led.style.left = (x0 + colW * 2 + gut + U(40)) + 'px'; led.style.top = colTop + 'px'; led.style.width = (W - (x0 + colW * 2 + gut + U(40)) - U(36)) + 'px';
    root.appendChild(led);
    S.led = led;
    App.head('<b>Disputation</b>', '<span class="sc">ring ii, everted</span> &nbsp; two glossators, one question');
    App.foot('the gutter: = agree · ≈ nearly · ≠ part', 'Cx. | Cl.');
    App.sheetCls = 'disp';
    direct();
    App.arrive(qh);
    // written at once, both of them; Claude a beat later, as recorded
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches || seen[key + ':done'];
    if (reduce) finish(); else write();
  }

  function write() {
    const t0 = performance.now();
    const step = () => {
      if (!S) return;
      const t = performance.now() - t0;
      let more = false;
      [['L', 500, 34], ['R', 1500, 26]].forEach(([side, delay, rate]) => {
        const c = S.cols[side];
        const want = Math.max(0, Math.floor((t - delay) / 1000 * rate));
        while (c.at < Math.min(want, c.n)) { const w = c.el.querySelector('.w[data-n="' + c.at + '"]'); if (w) w.classList.add('on'); c.at++; }
        if (c.at < c.n) more = true;
      });
      if (more) timer = requestAnimationFrame(step); else signs(true);
    };
    timer = requestAnimationFrame(step);
  }
  function finish() {
    cancelAnimationFrame(timer);
    ['L', 'R'].forEach(s => { S.cols[s].el.querySelectorAll('.w').forEach(w => w.classList.add('on')); S.cols[s].at = S.cols[s].n; });
    signs(false);
  }

  // the signs: each placed between its two clauses, never on top of another
  function signs(animate) {
    if (S.signed) return; S.signed = true;
    seen[S.key + ':done'] = 1;
    const T = S.T, U = App.U, svg = S.svg, sr = svg.getBoundingClientRect();
    const ns = 'http://www.w3.org/2000/svg';
    const items = [];
    T.pairs.forEach((p, i) => {
      const a = S.cols.L.el.querySelector('.cl[data-p="' + i + '"]'), b = S.cols.R.el.querySelector('.cl[data-p="' + i + '"]');
      if (!a || !b) return;
      const ra = a.getClientRects(), rb = b.getClientRects();
      const la = ra[ra.length - 1], fb = rb[0];
      items.push({ p, i, y1: la.top + la.height * 0.62, y2: fb.top + fb.height * 0.62, a, b });
    });
    items.forEach(it => { it.ym = (it.y1 + it.y2) / 2; });
    items.sort((p, q) => p.ym - q.ym);
    for (let k = 1; k < items.length; k++) if (items[k].ym < items[k - 1].ym + U(52)) items[k].ym = items[k - 1].ym + U(52);
    const xL = S.gx - sr.left + U(8), xR = S.gx + S.gut - sr.left - U(10), xm = (xL + xR) / 2;
    items.forEach((it, k) => {
      const cls = it.p.rel === '=' ? 'eq' : it.p.rel === '≈' ? 'ap' : 'ne';
      const y1 = it.y1 - sr.top, y2 = it.y2 - sr.top, ym = it.ym - sr.top;
      const d = 'M' + xL + ' ' + y1 + ' C ' + (xL + 46) + ' ' + y1 + ', ' + (xm - 60) + ' ' + ym + ', ' + (xm - 22) + ' ' + ym +
        ' M ' + (xm + 22) + ' ' + ym + ' C ' + (xm + 60) + ' ' + ym + ', ' + (xR - 46) + ' ' + y2 + ', ' + xR + ' ' + y2;
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', d); path.setAttribute('class', 'ld ' + cls);
      svg.appendChild(path);
      const sg = el('div', 'dsp-sign ' + cls, it.p.rel);
      sg.title = it.p.why;
      sg.style.left = (S.gx + S.gut / 2 + U(4)) + 'px'; sg.style.top = it.ym + 'px';
      stage.querySelector('.dsp').appendChild(sg);
      it.a.classList.add('lit'); it.b.classList.add('lit');
      const hov = (on) => { [it.a, it.b, sg, path].forEach(x => x.classList.toggle('hot', on)); };
      [it.a, it.b, sg].forEach(x => { x.addEventListener('mouseenter', () => hov(true)); x.addEventListener('mouseleave', () => hov(false)); });
      if (animate && path.getTotalLength) {
        const L = path.getTotalLength();
        path.style.strokeDasharray = cls === 'ap' ? '' : L + ' ' + L; path.style.strokeDashoffset = cls === 'ap' ? '' : L;
        sg.style.opacity = 0;
        setTimeout(() => { path.style.transition = 'stroke-dashoffset .6s cubic-bezier(.5,0,.2,1)'; path.style.strokeDashoffset = 0; sg.style.transition = 'opacity .35s .35s'; sg.style.opacity = 1; setTimeout(() => { path.style.strokeDasharray = ''; }, 700); }, 220 + k * 420);
      }
    });
    S.items = items;
    // the ledger: where they part, and her line
    S.led.innerHTML = '<div class="dsp-sm">Where they part</div>' + items.slice().sort((p, q) => p.i - q.i).map(it => '<div class="lg-i"><b class="' + (it.p.rel === '=' ? 'eq' : it.p.rel === '≈' ? 'ap' : 'ne') + '">' + it.p.rel + '</b> ' + esc(it.p.why) + '</div>').join('') +
      (T.her ? '<div class="dsp-herline f-hand">' + esc(T.her) + ' <span class="date">' + App.date(T.date) + '</span></div>' : '') +
      '<div class="dsp-judge">' + judge() + '</div>';
    direct();
  }
  function judge() {
    const s = S.side;
    return s ? 'She sides with ' + App.V[s].name + '. The other column is not struck: it recedes, and keeps its marks.' : 'Nobody adjudicates unless she does.';
  }
  function side(who) {
    S.side = who; seen[S.key] = who;
    ['L', 'R'].forEach(k => S.cols[k].el.classList.toggle('aside', !!who && S.cols[k].agent !== who));
    const j = S.led.querySelector('.dsp-judge'); if (j) j.innerHTML = judge();
    direct();
  }
  function direct() {
    if (!S) return;
    const T = S.T;
    if (!S.signed) { App.direct([{ t: 'both are writing', cls: 'c-cx' }, { k: 'Esc', t: 'show it all', fn: finish }]); return; }
    App.direct([
      { k: '←', t: 'side with ' + App.V[T.L.agent].name, fn: () => side(T.L.agent) },
      { k: '→', t: 'side with ' + App.V[T.R.agent].name, fn: () => side(T.R.agent) },
      { k: 'O', t: 'leave it contested', fn: () => side(null) },
      { k: 'T', t: S.key === 's-10' ? 'the other disputation' : 'the seventh chapters', fn: () => App.go('#dispute/' + (S.key === 's-10' ? 'h-09' : 's-10')) },
      { k: '↵', t: 'where it came from', fn: () => App.go(T.back) }
    ]);
  }
  function key(e, typing) {
    if (typing || !S) return false;
    const k = e.key;
    if (!S.signed) { if (k === 'Escape' || k === ' ' || k === 'Enter') { finish(); return true; } return false; }
    if (k === 'ArrowLeft') { side(S.T.L.agent); return true; }
    if (k === 'ArrowRight') { side(S.T.R.agent); return true; }
    if (k === 'o' || k === 'O') { side(null); return true; }
    if (k === 't' || k === 'T') { App.go('#dispute/' + (S.key === 's-10' ? 'h-09' : 's-10')); return true; }
    if (k === 'Enter') { App.go(S.T.back); return true; }
    return false;
  }
  function leave() { cancelAnimationFrame(timer); S = null; }
  App.surfaces.dispute = { enter, key, leave, escape: () => { if (S && !S.signed) finish(); }, remake: () => App.route() };
})();

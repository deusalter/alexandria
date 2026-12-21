/* darkfield.js — agent memory. Always dark field: what is shown here was inferred, not observed, and the ground says so.
   One agent at a time. Its hypotheses are bodies: a spine for each piece of evidence (snapped when the evidence is against),
   inked as far round as the agent is confident, dotted for the rest. */
(function () {
  'use strict';
  const H = window.H, A = H.A, M = window.MORPH;
  const KEY = { c: 'claude', x: 'codex', a: 'antigravity' };
  const STATUS = { open: 'open', supported: 'supported', weakened: 'weakened', 'confirmed-by-human': 'confirmed by her', 'rejected-by-human': 'rejected by her', abandoned: 'abandoned by itself' };
  const DEF = { claude: 'cl-h-03', codex: 'cx-h-02', antigravity: 'ag-h-04' };
  let root, agent = 'codex', cur = null;
  const itemsOf = (ag) => { const m = A.agent(ag).memory; return { h: m.hypotheses, u: m.understanding, i: m.interpretations, r: m.research }; };
  const allOf = (ag) => { const s = itemsOf(ag); return s.h.concat(s.u, s.i, s.r); };
  const sent = (t, n) => t.split(/(?<=[.?!])\s/).slice(0, n).join(' ');
  const titleOf = (o) => o.claim || o.title || o.question;
  const conf = (c) => '<span class="cf-n lnum">' + (+c).toFixed(2) + '</span>';
  const bar = (c) => '<span class="cbar"><i style="width:' + Math.round(c * 100) + '%"></i></span>';

  function verdict(hm) {
    if (!hm) return '';
    return '<div class="verdict"><span class="stamp">' + H.esc(hm.stance) + ' · I.V. ' + H.date(hm.date) + '</span>' + H.labelHTML(hm.text, { cls: 'tl-big' }) + '</div>';
  }
  function leafHTML(o) {
    const ag = A.agent(agent), t = o.kind; let h = '';
    h += '<header class="dl-who"><span class="sig">' + H.svg(H.sigil(agent, 2), 40) + '</span><span><b>' + ag.name + '</b> <span class="hd">' + H.esc(ag.handle || '@' + agent) + '</span><br><span class="dl-t">' + H.esc(ag.temperament) + ' · here since ' + H.date(ag.since) + '</span></span></header>';
    h += '<div class="dl-kind"><span>' + t + '</span><span>' + o.id + '</span></div>';
    if (t === 'hypothesis') {
      h += '<h2 class="dl-claim">' + H.md(o.claim) + '</h2>';
      h += '<div class="dl-conf">' + conf(o.confidence) + bar(o.confidence) + '<span class="dl-st st-' + o.status + '">' + STATUS[o.status] + '</span></div>';
      h += verdict(o.human);
      h += '<h3 class="dsec">Evidence <span>one spine each</span></h3><ol class="ev">' + o.evidence.map((e, i) => '<li class="' + (e.weight < 0 ? 'neg' : 'pos') + '" data-i="' + i + '"><span class="ev-n">' + (i + 1) + '</span><div><span class="ev-w">' + (e.weight < 0 ? 'against · spine snapped' : 'for') + '</span>' + H.md(e.note) + '<div class="ev-r">' + H.ref(e.ref) + '</div></div></li>').join('') + '</ol>';
      h += '<h3 class="dsec">Growth series <span>oldest first</span></h3><div class="gs">' + o.history.map((s, i) => {
        const D = M.radiolarian(Object.assign(H.hypParams(o, 1), { complete: Math.max(0.04, s.confidence), shells: Math.min(4, i + 1), pin: false, humanMark: false, broken: false }));
        return '<div class="gs-r"><span class="gs-b">' + H.svg(D, 46, 'small') + '</span><div><span class="gs-d">' + H.date(s.date) + '</span> ' + conf(s.confidence) + '<br>' + H.md(s.note) + '</div></div>';
      }).join('') + '</div>';
    } else if (t === 'understanding') {
      h += '<h2 class="dl-claim">' + H.esc(o.title) + '</h2><p class="dl-p">' + H.md(o.text) + '</p>';
      h += '<h3 class="dsec">Revisions <span>it has changed its mind ' + o.revisions.length + '×</span></h3><div class="gs">' + o.revisions.map((s) => '<div class="gs-r nob"><div><span class="gs-d">' + H.date(s.date) + '</span><br>' + H.md(s.note) + '</div></div>').join('') + '</div><p class="dl-up">last written ' + H.date(o.updated) + '</p>';
    } else if (t === 'interpretation') {
      h += '<h2 class="dl-claim">' + H.esc(o.title) + '</h2><div class="dl-conf">' + conf(o.confidence) + bar(o.confidence) + '<span class="dl-st">' + H.date(o.date) + '</span></div>';
      h += '<div class="ev-r tgt">reading of ' + H.ref(o.target) + '</div><p class="dl-p">' + H.md(o.text) + '</p>';
    } else {
      h += '<h2 class="dl-claim">' + H.esc(o.question) + '</h2><p class="dl-up">' + H.date(o.date) + '</p><p class="dl-p">' + H.md(o.summary) + '</p>';
      h += '<h3 class="dsec">Findings</h3><ol class="ev">' + o.findings.map((f, i) => '<li><span class="ev-n">' + (i + 1) + '</span><div>' + H.md(f) + '</div></li>').join('') + '</ol>';
      h += '<h3 class="dsec">Sources <span>one foot each</span></h3><div class="src">' + o.sources.map((s) => '<div>' + (s.ref && H.hrefOf(s.ref) ? H.ref(s.ref, s.author + ', ' + s.title + ' (' + s.year + ')') : '<span class="xref"><span class="xb"></span><span class="xt">' + H.esc(s.author + ', ' + s.title + ' (' + s.year + ')') + '</span></span>') + '</div>').join('') + '</div>';
    }
    const back = A.backlinks(o.id).filter((b) => ['discovery', 'summons', 'memory', 'hypothesis'].includes(A.typeOf(b.from)));
    if (back.length) h += '<h3 class="dsec">Where it surfaced</h3><div class="src">' + Array.from(new Set(back.map((b) => b.from))).map((id) => '<div>' + H.ref(id) + '</div>').join('') + '</div>';
    h += '<h3 class="dsec">Of itself</h3><p class="dl-self">' + H.esc(ag.self) + '</p>';
    return h;
  }

  function render() {
    H.here = cur; const ag = A.agent(agent), S = itemsOf(agent), o = A.get(cur), just = H.justKept && H.justKept.agent === agent ? (H.justKept.ids || []) : [];
    const ring = S.h.filter((x) => x.id !== cur);
    root.innerHTML = '<div class="ps ps-dark df v-' + agent + '"><div class="plate"><header class="pl-h"><div class="pl-no">Dark field · agent memory · ground fixed</div><h1 class="pl-title">' + ag.name + '</h1><p class="pl-lede">What it has inferred about her and her work, and how far it would stand behind each thing. Nothing on this ground was observed.</p></header>' +
      '<nav class="ag-sw">' + H.AGENTS.map((a) => '<a href="#agent-memory/' + a + '" class="' + (a === agent ? 'on' : '') + '"><span class="sig">' + H.svg(H.sigil(a, 1), 26, 'small') + '</span>' + H.agentName(a) + ' <kbd>' + ({ claude: 'C', codex: 'X', antigravity: 'A' })[a] + '</kbd></a>').join('') + '</nav>' +
      '<div class="dcentre"></div><div class="dring"></div><div class="drows"></div></div><aside class="erkl dleaf">' + leafHTML(o) + '</aside></div>';
    const plate = H.$('.plate', root), W = plate.clientWidth, Hh = plate.clientHeight, pr = plate.getBoundingClientRect();
    // the ring lives between the plate heading and the rows of other memory, never under either
    const top = H.$('.pl-h', root).getBoundingClientRect().bottom - pr.top + 8, bot = H.$('.drows', root).getBoundingClientRect().top - pr.top - 14;
    const cx = W / 2, cy = (top + bot) / 2 - 8, RY = (bot - top) / 2 - 118, S0 = Math.round(Math.min(330, Hh * 0.36, W * 0.3, RY * 1.35));
    // the centre
    const lodC = 3, D = H.body(cur, lodC), k = S0 / Math.max(D.w, D.h, 1), sw = Math.round(D.w * k + 8 * k), sh = Math.round(D.h * k + 8 * k);
    let marks = '';
    if (o.kind === 'hypothesis') for (const m of D.marks) if (m.name === 'spine' && m.data < o.evidence.length) {
      const L = Math.hypot(m.x, m.y) || 1, px = (m.x * (1 + 13 / k / L) - (D.x0 - 4)) * k, py = (m.y * (1 + 13 / k / L) - (D.y0 - 4)) * k, neg = o.evidence[m.data].weight < 0;
      marks += '<a class="evk' + (neg ? ' neg' : '') + '" data-i="' + m.data + '" style="left:' + px + 'px;top:' + py + 'px">' + (m.data + 1) + '</a>';
    }
    const c = H.$('.dcentre', root); c.style.cssText = 'left:' + (cx - sw / 2) + 'px;top:' + (cy - sh / 2) + 'px;width:' + sw + 'px;height:' + sh + 'px';
    c.innerHTML = H.svg(D, S0, H.reduced || H.fast ? '' : 'draw') + marks + '<div class="dc-cap">' + (o.kind === 'hypothesis' ? conf(o.confidence) + ' ' + STATUS[o.status] : o.kind) + '</div>';
    // the ring of hypotheses
    const rx = Math.min(W * 0.37, S0 / 2 + 250), ry = Math.min(Hh * 0.3, S0 / 2 + 122, RY), n = ring.length; let rh = '';
    ring.forEach((x, i) => {
      const a = -Math.PI / 2 + (i + (n % 2 ? 0 : 0.5)) / n * Math.PI * 2, px = cx + rx * Math.cos(a), py = cy + ry * Math.sin(a) + (Math.abs(Math.sin(a)) > 0.9 ? Math.sign(Math.sin(a)) * 14 : 0), s = 96;
      rh += '<a class="dh' + (just.includes(x.id) ? ' just' : '') + '" href="#agent-memory/' + agent + '/' + x.id + '" style="left:' + px + 'px;top:' + py + 'px" data-tip="' + H.esc('<b>' + (S.h.indexOf(x) + 1) + '.</b> ' + H.esc(x.claim)) + '"><span class="dh-b" style="width:' + s + 'px;height:' + s + 'px">' + H.bodySVG(x.id, s, 2) + '</span><span class="dh-c">' + conf(x.confidence) + ' <i>' + STATUS[x.status] + '</i></span></a>';
    });
    H.$('.dring', root).innerHTML = rh;
    // the other three kinds of memory, as rows
    const row = (label, list, what) => '<div class="drow"><div class="drow-l"><b>' + label + '</b> ' + list.length + ' <i>' + what + '</i></div><div class="drow-b">' + list.map((x) => '<a class="di' + (x.id === cur ? ' on' : '') + (just.includes(x.id) ? ' just' : '') + '" href="#agent-memory/' + agent + '/' + x.id + '" data-tip="' + H.esc('<b>' + H.esc(titleOf(x)) + '</b>') + '">' + H.bodySVG(x.id, 34, 1, 'small') + '</a>').join('') + '</div></div>';
    H.$('.drows', root).innerHTML = row('Understanding', S.u, 'rewritten when it changes its mind') + row('Readings', S.i, 'of one thing each') + row('Research', S.r, 'with sources');
    // evidence ↔ spine
    const hot = (i, on) => { H.$$('.evk[data-i="' + i + '"], .ev li[data-i="' + i + '"]', root).forEach((e) => e.classList.toggle('hot', on)); };
    root.querySelectorAll('.evk, .ev li[data-i]').forEach((e) => { e.addEventListener('mouseenter', () => hot(e.dataset.i, true)); e.addEventListener('mouseleave', () => hot(e.dataset.i, false)); });
    if (just.length) setTimeout(() => { if (H.justKept && Date.now() - H.justKept.at > 4000) H.justKept = null; }, 6000);
  }

  function parse(args) {
    let ag = args[0], id = args[1];
    if (ag && !A.agent(ag) && A.get(ag) && A.get(ag).agent) { id = ag; ag = A.get(ag).agent; }
    if (!A.agent(ag)) ag = H.justKept ? H.justKept.agent : agent;
    if (!id || !A.get(id) || A.get(id).agent !== ag) id = (H.justKept && H.justKept.agent === ag && (H.justKept.ids || [])[0]) || DEF[ag];
    agent = ag; cur = id;
  }
  H.surface('agent-memory', {
    field: 'dark',
    mount(r, args) { root = r; parse(args); render(); },
    update(args) { parse(args); render(); },
    resize() { render(); },
    key(e) {
      const k = e.key.toLowerCase();
      if (KEY[k]) { H.go('#agent-memory/' + KEY[k]); return true; }
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { const L = allOf(agent), i = L.findIndex((x) => x.id === cur); H.go('#agent-memory/' + agent + '/' + L[(i + (e.key === 'ArrowRight' ? 1 : -1) + L.length) % L.length].id); return true; }
      return false;
    },
  });
})();

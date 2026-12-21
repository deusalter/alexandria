/* discovery.js — the Lieferung: plates an agent issued unasked. The witnesses are observed and drawn in ink, with their own
   words in their own faces. What joins them is the agent's reconstruction, and is drawn dotted, in blue, and can be switched off. */
(function () {
  'use strict';
  const H = window.H, A = H.A, M = window.MORPH;
  const DS = A.discoveries;
  H.seen = H.seen || {}; H.dstate = H.dstate || {};
  const st = (d) => Object.assign({ status: d.status, response: d.response }, H.dstate[d.id] || {});
  const LIEF = [{ n: 'I', a: '2025-01-01', b: '2025-07-31', span: 'iii – vii 2025' }, { n: 'II', a: '2025-08-01', b: '2025-12-31', span: 'viii – xii 2025' }, { n: 'III', a: '2026-01-01', b: '2026-12-31', span: '2026' }];
  const ORDER = DS.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const voice = (ref) => { const p = A.provenanceOf(ref); return p === 'correspondent' ? 'recd' : p; };
  let root, cur = 'd-01', ideal = true, typing = null;

  function reconSVG(d, size, s) {
    const D = M.centric({ n: Math.max(3, d.nodes.length), variant: 'arachno', lod: 3, rings: 2 + Math.round(d.strength * 6), seed: M.hash(d.id), R: 50, hub: 0.1, rot: -Math.PI / 2, processes: 0, setae: 0 });
    return H.svg(D, size, 'recon-b' + (H.reduced || H.fast || !s ? '' : ' grow'));
  }
  function slipBody(d, s) {
    const stamp = { kept: 'kept', contested: 'contra', dismissed: 'dismissed', new: '' }[s.status];
    let h = '<div class="dv-thesis">' + H.md(d.thesis) + '</div><div class="dv-ex">' + H.md(d.explanation) + '</div>';
    return h;
  }
  function threadHTML(d) {
    let h = '';
    for (const sm of A.summons.filter((x) => x.anchor.ref === d.id)) {
      h += '<h3 class="sc sec">Summoned to the plate, ' + H.date(sm.date) + '</h3><p class="blk-typed">' + H.esc(sm.prompt) + '</p>' + H.slipHTML(sm.agent, sm.response.map((p) => '<p class="sp-p">' + H.md(p) + '</p>').join(''), { date: sm.date, cls: 'turn' });
      for (const f of sm.followups) h += f.who === 'ines' ? '<p class="blk-typed">' + H.md(f.text) + '</p>' : H.slipHTML(f.who, '<p class="sp-p">' + H.md(f.text) + '</p>', { cls: 'turn' });
    }
    return h;
  }
  function leafHTML(d) {
    const s = st(d), i = ORDER.indexOf(d), L = LIEF.find((l) => d.date >= l.a && d.date <= l.b);
    let h = '<div class="dv-no sc">Lieferung ' + L.n + ' · plate ' + (i + 1) + ' of ' + ORDER.length + ' · ' + d.kind + '</div>';
    h += H.slipHTML(d.agent, slipBody(d, s), { date: d.date, conf: d.strength, cls: 'dv-slip' + (ideal ? '' : ' off'), foot: '<span class="det">det. ' + H.agentName(d.agent) + ', unasked</span><span class="verbs"><button data-v="ideal">' + (ideal ? 'show only what was observed' : 'show the reconstruction') + '</button></span>' });
    h += '<div class="dv-resp">';
    if (s.response && s.response.text) h += '<span class="stamp st-' + s.status + '">' + H.esc(s.response.stance) + ' · I.V. ' + H.date(s.response.date) + '</span>' + H.labelHTML(s.response.text, { cls: 'tl-big' }) + (s.response.reason ? '<p class="cap rsn">Filed under: ' + H.esc(s.response.reason) + '</p>' : '');
    else if (s.status !== 'new') h += '<span class="stamp st-' + s.status + '">' + s.status + ' · I.V. ' + H.date((s.response && s.response.date) || A.meta.today) + '</span>';
    else h += '<p class="cap">Issued ' + (H.daysAgo(d.date) === 0 ? 'this morning' : H.daysAgo(d.date) === 1 ? 'yesterday' : H.date(d.date)) + '. You have not answered it.</p>';
    h += '</div>';
    h += '<div class="dv-verbs"><button data-v="keep" class="' + (s.status === 'kept' ? 'on' : '') + '"><kbd>K</kbd> keep</button><button data-v="contest" class="' + (s.status === 'contested' ? 'on' : '') + '"><kbd>C</kbd> contest</button><button data-v="dismiss" class="' + (s.status === 'dismissed' ? 'on' : '') + '"><kbd>X</kbd> dismiss</button></div>';
    h += '<div class="dv-type" hidden><div class="dv-in" contenteditable="plaintext-only" spellcheck="false"></div><span class="cap">Enter files it · Esc withdraws</span></div>';
    h += threadHTML(d);
    h += '<h3 class="sc sec">Witnesses <span class="cap">observed; in their own faces</span></h3><ol class="wl">' + d.nodes.map((n, k) => '<li><span class="wl-n">' + (k + 1) + '</span><div>' + H.ref(n.ref) + '<div class="wl-r' + (ideal ? '' : ' off') + '">' + H.esc(n.role) + '</div></div></li>').join('') + '</ol>';
    if (d.motifs && d.motifs.length) h += '<p class="mot cap">' + d.motifs.map((x) => '<a href="#graph/' + x + '">' + A.get(x).name.toLowerCase() + '</a>').join(' · ') + '</p>';
    return h;
  }
  function indexHTML() {
    const cell = (d) => { const s = st(d), fresh = s.status === 'new' && !H.seen[d.id]; return '<a class="ix st-' + s.status + (d.id === cur ? ' on' : '') + (fresh ? ' fresh' : '') + '" href="#discovery/' + d.id + '" data-tip="' + H.esc('<b>' + H.esc(d.title) + '</b><br>' + H.agentName(d.agent) + ' · ' + H.date(d.date) + ' · ' + s.status + (s.response && s.response.reason ? '<br><i>' + H.esc(s.response.reason) + '</i>' : '')) + '">' + H.svg(M.centric({ n: Math.max(3, d.nodes.length), variant: 'arachno', lod: 1, rings: 2 + Math.round(d.strength * 5), complete: s.status === 'new' ? 0 : 1, seed: M.hash(d.id), rot: -Math.PI / 2 }), 26, 'small') + '</a>'; };
    let h = '';
    for (const L of LIEF) { const ds = ORDER.filter((d) => d.date >= L.a && d.date <= L.b && st(d).status !== 'dismissed'); h += '<div class="lf"><div class="lf-l"><b>Lieferung ' + L.n + '</b> <i>' + L.span + '</i></div><div class="lf-b">' + ds.map(cell).join('') + '</div></div>'; }
    const rj = ORDER.filter((d) => st(d).status === 'dismissed');
    h += '<div class="lf rej"><div class="lf-l"><b>Rejectamenta</b> <i>kept, struck through</i></div><div class="lf-b">' + rj.map(cell).join('') + '</div></div>';
    return h;
  }

  function render(anim) {
    const d = A.get(cur), s = st(d), n = d.nodes.length; H.here = cur;
    const fresh = s.status === 'new' && !H.seen[d.id];
    root.innerHTML = '<div class="ps ps-disc' + (ideal ? '' : ' observed') + ' st-' + s.status + '"><div class="plate"><header class="pl-h"><div class="pl-no">Lieferung · a plate issued unasked</div><h1 class="pl-title">' + H.esc(d.title) + '</h1><p class="pl-lede">' + H.agentName(d.agent) + ', ' + H.date(d.date) + '. ' + n + ' witnesses, drawn as found; what joins them is dotted.</p></header>' +
      '<button class="io" data-v="ideal"><i class="' + (ideal ? '' : 'on') + '">observed</i><span></span><i class="' + (ideal ? 'on' : '') + '">ideal</i> <kbd>I</kbd></button>' +
      '<svg class="dv-lines"></svg><div class="recon"></div><div class="wits"></div><nav class="fasc">' + indexHTML() + '</nav></div><aside class="erkl dv-leaf">' + leafHTML(d) + '</aside></div>';
    const plate = H.$('.plate', root), W = plate.clientWidth, Hh = plate.clientHeight, cx = W / 2, cy = Hh * 0.455, rx = Math.min(W * 0.35, 430), ry = Math.min(Hh * 0.275, 280);
    const S0 = Math.round(Math.min(236, Hh * 0.26));
    const rc = H.$('.recon', root); rc.style.cssText = 'left:' + (cx - S0 / 2) + 'px;top:' + (cy - S0 / 2) + 'px;width:' + S0 + 'px;height:' + S0 + 'px';
    rc.innerHTML = reconSVG(d, S0, anim) + (s.status === 'dismissed' ? '<i class="strike"></i>' : '') + '<span class="rc-cap">reconstruction · ' + (+d.strength).toFixed(2) + '</span>';
    let wh = '', lines = '';
    d.nodes.forEach((nd, k) => {
      const a = -Math.PI / 2 + k / n * Math.PI * 2, px = cx + rx * Math.cos(a), py = cy + ry * Math.sin(a), v = voice(nd.ref), bs = 92;
      const side = 't';
      wh += '<a class="wit w-' + side + (anim ? ' in' : '') + '" href="' + H.hrefOf(nd.ref) + '" data-ref="' + nd.ref + '" data-k="' + k + '" style="left:' + px + 'px;top:' + py + 'px;--dl:' + (k * 140) + 'ms"><span class="wit-b" style="width:' + bs + 'px;height:' + bs + 'px">' + H.bodySVG(nd.ref, bs, 2, anim ? 'draw' : '') + '<span class="fig">' + (k + 1) + '</span></span>' +
        '<span class="wit-t"><span class="q q-' + v + '">“' + H.esc(nd.quote) + '”</span><span class="wit-l">' + H.esc(A.label(nd.ref)) + '</span></span></a>';
      const dist = Math.hypot(rx * Math.cos(a), ry * Math.sin(a)), ux = rx * Math.cos(a) / dist, uy = ry * Math.sin(a) / dist, r0 = S0 / 2 + 8, r1 = dist - bs / 2 - 12 - (uy < -0.3 ? 96 * -uy : 0);
      lines += '<path class="spoke" style="--dl:' + (700 + k * 90) + 'ms" d="M' + (cx + r0 * ux) + ' ' + (cy + r0 * uy) + 'L' + (cx + r1 * ux) + ' ' + (cy + r1 * uy) + '"/>';
    });
    H.$('.wits', root).innerHTML = wh;
    const sv = H.$('.dv-lines', root); sv.setAttribute('width', W); sv.setAttribute('height', Hh); sv.innerHTML = lines;
    sv.classList.toggle('grow', !!anim && !H.reduced && !H.fast);
    H.$$('.wit', root).forEach((a) => { a.onclick = (e) => { e.preventDefault(); const nd = d.nodes[+a.dataset.k]; H.open(nd.ref, nd.quote); }; });
    root.querySelectorAll('[data-v]').forEach((b) => { b.onclick = () => act(b.dataset.v); });
    if (!H.seen[d.id]) { H.seen[d.id] = true; H.drawScale && H.drawScale(); }
  }

  function file(status, stance, text) {
    const d = A.get(cur); H.dstate[d.id] = { status, response: text || status !== 'kept' ? { date: A.meta.today, stance, text: text || '', reason: status === 'dismissed' ? (text || 'Dismissed without a reason.') : undefined } : { date: A.meta.today, stance, text: '' } };
    typing = null; render(false);
    const stp = H.$('.dv-resp .stamp', root); if (stp && !H.reduced) stp.animate([{ transform: 'scale(1.7) rotate(-7deg)', opacity: 0 }, { transform: 'scale(1) rotate(-2deg)', opacity: 1 }], { duration: 170, easing: 'cubic-bezier(.2,.9,.3,1.2)' });
  }
  function act(v) {
    if (v === 'ideal') { ideal = !ideal; render(false); return; }
    if (v === 'keep') { file('kept', 'kept'); return; }
    const box = H.$('.dv-type', root), inp = H.$('.dv-in', root); typing = v; box.hidden = false;
    inp.dataset.ph = v === 'contest' ? 'What is wrong with it, in your words…' : 'One line: why it goes in the tray…'; inp.textContent = ''; inp.focus();
    inp.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); const t = inp.textContent.trim(); if (!t) return; if (typing === 'contest') file('contested', 'contested', t); else { const d = A.get(cur); H.dstate[d.id] = { status: 'dismissed', response: { date: A.meta.today, stance: 'dismissed', text: t, reason: t } }; typing = null; render(false); } }
      else if (e.key === 'Escape') { e.preventDefault(); typing = null; box.hidden = true; inp.blur(); }
    };
  }
  function step(dn) { const i = ORDER.findIndex((d) => d.id === cur); H.go('#discovery/' + ORDER[(i + dn + ORDER.length) % ORDER.length].id); }

  H.surface('discovery', {
    field: 'either',
    mount(r, args) { root = r; if (args[0] && A.typeOf(args[0]) === 'discovery') cur = args[0]; else { cur = 'd-01'; } render(true); },
    update(args) { if (args[0] && A.typeOf(args[0]) === 'discovery') cur = args[0]; ideal = true; render(true); },
    resize() { render(false); },
    key(e) {
      const k = e.key.toLowerCase();
      if (e.key === 'ArrowRight') { step(1); return true; } if (e.key === 'ArrowLeft') { step(-1); return true; }
      if (k === 'i') { act('ideal'); return true; } if (k === 'k') { act('keep'); return true; }
      if (k === 'c') { act('contest'); return true; } if (k === 'x') { act('dismiss'); return true; }
      if (k === 'n') { const f = ORDER.slice().reverse().find((d) => st(d).status === 'new' && !H.seen[d.id]) || ORDER.slice().reverse().find((d) => st(d).status === 'new'); if (f) H.go('#discovery/' + f.id); return true; }
      return false;
    },
    keyTyping() {},
  });
})();

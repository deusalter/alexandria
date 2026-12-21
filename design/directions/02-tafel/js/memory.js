/* memory.js — the Core: human memory as a sediment column, 2011 at the bottom, today on top. Always bright field.
   One entry is lifted out and mounted on a sheet; whatever later hands attached to it is laid on the stone beside it. */
(function () {
  'use strict';
  const H = window.H, A = H.A;
  const MEM = A.memories, T0 = Date.parse(A.meta.earliest || '2011-01-09'), T1 = Date.parse(A.meta.today);
  const KINDS = { journal: 'journal', 'reading-log': 'reading log', 'letter-received': 'letter received', list: 'list', conversation: 'conversation, preserved', letter: 'letter sent', email: 'email sent', 'email-received': 'email received', fragment: 'fragment', photo: 'photograph', 'voice-note': 'voice note, transcribed', dream: 'dream', postcard: 'postcard', messages: 'messages' };
  const person = (id) => { if (!id) return ''; const a = A.agent(id); if (a) return a.name; const c = (A.meta.correspondents || []).find((c) => c.id === id); return c ? c.name : id === 'ines' ? 'Ines' : id; };
  let root, cur = 'h-2019-03-17', pos = new Map(), geom = null;

  function layoutCore() {
    const el = H.$('.core', root), W = el.clientWidth, Hh = el.clientHeight, top = 176, bot = Hh - 58, ax = Math.round(W / 2 + 16);
    const yOf = (iso) => bot - (Date.parse(iso) - T0) / (T1 - T0) * (bot - top);
    const placed = []; pos = new Map();
    MEM.forEach((m, i) => {
      const r = 9.5 + 12 * Math.sqrt(Math.min(900, m.words || H.wc((m.turns || []).map((t) => t.text).join(' '))) / 600), y = yOf(m.date);
      let x = 0; const dir = i % 2 ? 1 : -1;
      for (let k = 0; k < 60; k++) {
        x = (k === 0 ? 0 : (k % 2 ? dir : -dir) * Math.ceil(k / 2) * 7);
        if (!placed.some((p) => Math.hypot(p.x - x, p.y - y) < p.r + r + 1.5)) break;
      }
      placed.push({ x, y, r }); pos.set(m.id, { x: ax + x, y, r });
    });
    geom = { W, Hh, top, bot, ax, yOf };
    let svg = '', lab = '';
    for (let y = 2011; y <= 2027; y++) { const yy = yOf(y + '-01-01'); if (yy < top - 4) continue; svg += '<path class="yr" d="M46 ' + yy + 'H' + (W - 22) + '"/>'; if (y <= 2026) lab += '<span class="yl date" style="top:' + (yy - (yOf('2011-01-01') - yOf('2012-01-01')) / 2 - 7) + 'px">' + y + '</span>'; }
    const ya = yOf(A.meta.alexandriaSince);
    svg += '<path class="arr" d="M46 ' + ya + 'H' + (W - 22) + '"/><path class="axl" d="M' + ax + ' ' + (top - 14) + 'V' + (bot + 10) + '"/><path class="lead" d=""/>';
    lab += '<span class="arl" style="top:' + (ya + 5) + 'px">' + H.date(A.meta.alexandriaSince) + '<br>the agents arrive</span>';
    let f = '';
    for (const m of MEM) { const p = pos.get(m.id), s = Math.round(p.r * 2); f += '<a class="fm' + (m.voice === 'correspondent' ? ' recd' : '') + '" href="#human-memory/' + m.id + '" data-id="' + m.id + '" style="left:' + p.x + 'px;top:' + p.y + 'px;width:' + s + 'px;height:' + s + 'px" data-tip="' + H.esc('<span class="typed"><b>' + H.date(m.date) + '</b> · ' + (KINDS[m.kind] || m.kind) + '<br>' + H.esc(m.title) + '</span>') + '">' + H.bodySVG(m.id, s, s < 24 ? 0 : 1, 'small') + '</a>'; }
    H.$('.core-in', root).innerHTML = '<svg class="core-svg" width="' + W + '" height="' + Hh + '">' + svg + '</svg>' + lab + f + '<span class="topl cap" style="top:' + (top - 34) + 'px;left:' + (ax + 12) + 'px">today</span><span class="topl cap" style="top:' + (bot + 14) + 'px;left:' + (ax + 12) + 'px">9 i 2011</span>';
  }

  function turnHTML(t) {
    if (t.who === 'ines') return '<p class="blk me">' + H.md(t.text) + '</p>';
    if (A.agent(t.who)) return H.slipHTML(t.who, '<div class="slip-gloss">' + H.md(t.text) + '</div>', { pin: false, date: null, cls: 'turn', foot: t.at ? '<span class="det">' + t.at.slice(11) + '</span>' : '' });
    return '<p class="blk recd"><span class="who">' + person(t.who) + '</span>' + H.md(t.text) + '</p>';
  }
  function sheetHTML(m) {
    const i = MEM.indexOf(m), leg = H.legend(m.id), recd = m.voice === 'correspondent';
    const body = m.turns && m.turns.length ? m.turns.map(turnHTML).join('') : m.text.map((p) => '<p class="blk' + (recd ? ' recd' : '') + '">' + H.md(p).replace(/\n/g, '<br>') + '</p>').join('');
    return '<div class="mm-top"><div class="mm-body">' + H.bodySVG(m.id, 132, 3, H.reduced || H.fast ? '' : 'draw') + '</div>' +
      '<div class="mm-label"><div class="ml-k sc">' + (KINDS[m.kind] || m.kind) + (recd ? ' · <i>recd.</i>' : '') + '</div><div class="ml-d">' + H.date(m.date) + '</div>' + (m.place ? '<div>' + H.esc(m.place) + '</div>' : '') + (m.with ? '<div>' + (recd ? 'from ' : 'with ') + H.esc(person(m.with)) + '</div>' : '') + '<div class="ml-s">' + H.esc(m.source) + '</div></div></div>' +
      '<h1 class="mm-title">' + H.esc(m.title) + '</h1>' +
      (m.kind === 'photo' ? '<div class="mm-photo"><span class="cap">No image is held. The caption is the record.</span></div>' : '') +
      '<div class="mm-text">' + body + '</div>' +
      '<footer class="mm-foot"><span class="cap">Core, entry ' + (i + 1) + ' of ' + MEM.length + ' · ' + leg.map((r) => r[0] + (r[1] ? ' ' + r[1] : '') + ': ' + r[2]).join(' · ') + '</span></footer>';
  }
  function pinsHTML(m) {
    let h = '';
    const out = (m.links || []);
    if (out.length || (m.motifs || []).length) {
      h += '<h3 class="sc sec first">It points at</h3>' + out.map((l) => '<div class="cfl">' + H.ref(l) + '</div>').join('') +
        ((m.motifs || []).length ? '<p class="mot cap">' + m.motifs.map((x) => '<a href="#graph/' + x + '">' + A.get(x).name.toLowerCase() + '</a>').join(' · ') + '</p>' : '');
    }
    const back = A.backlinks(m.id).filter((b) => b.rel !== 'motif').map((b) => ({ b, t: A.typeOf(b.from), d: A.dateOf(b.from) || '' })).sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : 0));
    const seen = new Set(); let hh = '';
    for (const { b, t, d } of back) {
      if (seen.has(b.from)) continue; seen.add(b.from); const o = A.get(b.from);
      if (t === 'annotation') hh += H.labelHTML(o.note || '“' + o.quote + '”', { date: o.date, kind: ({ crossref: 'cf.', objection: 'contra', question: '?' })[o.kind] || '' }) + '<div class="tl-l">' + H.ref(o.target) + '</div>';
      else if (t === 'memory') hh += '<div class="tl"><div class="tl-h"><span class="date">' + H.date(o.date) + '</span><span class="kind">recalled</span></div><div class="tl-l" style="margin-top:2px">' + H.ref(o.id, o.title) + '</div></div>';
      else if (t === 'chapter') hh += '<div class="tl"><div class="tl-h"><span class="date">' + H.date(o.lastEdited) + '</span><span class="kind">drawn on</span></div><div class="tl-l" style="margin-top:2px">' + H.ref(o.id) + '</div></div>';
      else if (t === 'discovery') { const nd = o.nodes.find((n) => n.ref === m.id); hh += H.slipHTML(o.agent, (nd ? '<div class="slip-q">“' + H.esc(nd.quote) + '”</div>' : '') + '<div class="slip-gloss"><b>' + H.esc(o.title) + '.</b> ' + H.esc(nd ? nd.role : o.thesis) + '</div>', { date: o.date, conf: o.strength, cls: o.status === 'dismissed' ? 'dis' : '', foot: '<span class="det">' + o.status + '</span><span class="verbs"><a href="#discovery/' + o.id + '">the plate</a></span>' }); }
      else if (t === 'hypothesis') { const ev = o.evidence.find((e) => e.ref === m.id); hh += H.slipHTML(o.agent, '<div class="slip-gloss"><b>' + (ev && ev.weight < 0 ? 'Against' : 'Evidence for') + ':</b> ' + H.esc(o.claim) + (ev ? '<br><span class="evn">' + H.esc(ev.note) + '</span>' : '') + '</div>', { date: o.created, conf: o.confidence, foot: '<span class="det">' + o.status.replace(/-/g, ' ') + '</span><span class="verbs"><a href="' + H.hrefOf(o.id) + '">in its memory</a></span>' }); }
      else if (t === 'summons') hh += H.slipHTML(o.agent, '<div class="slip-ask">' + H.esc(o.prompt) + '</div><div class="slip-gloss">' + H.md(o.residue.gloss) + '</div>', { date: o.date, foot: '<span class="det">summoned here</span>' });
      else if (t === 'interpretation' || t === 'research' || t === 'understanding') hh += H.slipHTML(o.agent, '<div class="slip-gloss"><b>' + H.esc(o.title || o.question) + '.</b> ' + H.md((o.text || o.summary || '').split(/(?<=[.?!])\s/).slice(0, 2).join(' ')) + '</div>', { date: o.date || o.updated, conf: o.confidence, foot: '<span class="det">' + t + '</span><span class="verbs"><a href="' + H.hrefOf(o.id) + '">in its memory</a></span>' });
      else if (H.hrefOf(b.from)) hh += '<div class="cfl">' + H.ref(b.from) + '</div>';
    }
    if (hh) h += '<h3 class="sc sec' + (h ? '' : ' first') + '">Later hands, in order</h3>' + hh;
    else h += '<h3 class="sc sec' + (h ? '' : ' first') + '">Later hands</h3><p class="cap">Nothing has been attached to this entry since it was written.</p>';
    return h;
  }

  function show(id, quiet) {
    const m = A.get(id); if (!m || A.typeOf(id) !== 'memory') return; cur = id; H.here = id;
    H.$$('.fm.on', root).forEach((e) => e.classList.remove('on'));
    const a = root.querySelector('.fm[data-id="' + id + '"]'); if (a) a.classList.add('on');
    const p = pos.get(id); if (p && geom) H.$('.core-svg .lead', root).setAttribute('d', 'M' + (p.x + p.r + 4) + ' ' + p.y + 'H' + geom.W);
    const sh = H.$('.core-sheet', root); sh.innerHTML = sheetHTML(m); sh.scrollTop = 0;
    if (p) { const lab = H.$('.mm-top', sh); }
    const pins = H.$('.core-pins', root); pins.innerHTML = pinsHTML(m); pins.scrollTop = 0;
    if (H.pending && H.pending.id === id && H.pending.quote) {
      const q = H.pending.quote; H.pending = null;
      for (const blk of H.$$('.blk, .slip-gloss', sh)) { const i = blk.textContent.indexOf(q); if (i >= 0) { blk.innerHTML = blk.innerHTML.replace(H.esc(q), '<mark class="found">' + H.esc(q) + '</mark>'); blk.scrollIntoView({ block: 'center' }); break; } }
    }
  }
  function step(d) { const i = MEM.findIndex((m) => m.id === cur), j = Math.max(0, Math.min(MEM.length - 1, i + d)); if (j !== i) { cur = MEM[j].id; history.replaceState(null, '', '#human-memory/' + cur); show(cur); } }
  function nearest(y) { let best = null, bd = 1e9; for (const [id, p] of pos) { const d = Math.abs(p.y - y); if (d < bd) { bd = d; best = id; } } return best; }

  H.surface('human-memory', {
    field: 'bright',
    mount(r, args) {
      root = r; if (args[0] && A.typeOf(args[0]) === 'memory') cur = args[0];
      root.innerHTML = '<div class="ps ps-core"><div class="core"><header class="pl-h"><div class="pl-no">Core · human memory · ground fixed</div><h1 class="pl-title">The Core</h1><p class="pl-lede">' + MEM.length + ' entries in her own hand and her correspondents’, ' + H.date(MEM[0].date) + ' to today. Read upward: the newest lies on top.</p></header><div class="core-in"></div>' +
        '<footer class="core-f cap"><i>spiral</i> journal · <i>uniserial</i> letter · <i>biserial</i> list, talk · <i>cluster</i> dream · <i>flask</i> voice · <i>orb</i> photograph</footer></div>' +
        '<article class="core-sheet"></article><aside class="core-pins"></aside></div>';
      layoutCore(); show(cur);
      const core = H.$('.core', root); let down = false;
      const at = (e) => { const y = e.clientY - core.getBoundingClientRect().top; const id = nearest(y); if (id && id !== cur) { history.replaceState(null, '', '#human-memory/' + id); show(id); } };
      core.addEventListener('pointerdown', (e) => { if (e.target.closest('a.fm, header')) return; down = true; core.setPointerCapture(e.pointerId); at(e); });
      core.addEventListener('pointermove', (e) => { if (down) at(e); });
      core.addEventListener('pointerup', () => { down = false; });
      core.addEventListener('wheel', (e) => { e.preventDefault(); step(e.deltaY > 0 ? -1 : 1); }, { passive: false });
    },
    update(args) { if (args[0]) show(args[0]); },
    resize() { layoutCore(); show(cur); },
    key(e) {
      if (e.key === 'ArrowUp' || e.key === 'k') { step(1); return true; }
      if (e.key === 'ArrowDown' || e.key === 'j') { step(-1); return true; }
      if (e.key === 'Home') { cur = MEM[MEM.length - 1].id; H.go('#human-memory/' + cur); return true; }
      if (e.key === 'End') { cur = MEM[0].id; H.go('#human-memory/' + cur); return true; }
      return false;
    },
  });
})();

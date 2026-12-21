// discovery.js — a discovery is a claim that several plates are in register: that passages from different
// hands, printed one over another, coincide. New ones arrive out of register. She keeps one (the plates
// snap true), contests it (they stay off, with her line across them), or dismisses it (the ink is taken off).
(function () {
  'use strict';
  const A = PP.A, h = PP.h, esc = PP.esc;
  const D = (PP.surfaces.discovery = {});
  let st = null;
  PP.state.discResp = PP.state.discResp || {};

  const OFF = [[0, -9], [5, 7], [-4, -4], [3, 11], [-6, 3], [4, -7]];      // how far each plate sits off register, px
  const statusOf = d => PP.discStatus(d);
  const respOf = d => PP.state.discResp[d.id] || d.response;

  // whose voice a node is in
  function voice(ref) {
    const t = A.typeOf(ref), e = A.entry(ref);
    if (t === 'chapter' || t === 'manuscript') return { cls: 'v-ms', sep: 'H', name: 'HER MANUSCRIPT' };
    if (t === 'memory') {
      if (e.item.voice !== 'human') return { cls: 'v-corr', sep: 'K', name: 'A CORRESPONDENT' };
      return { cls: 'v-hand', sep: 'H', name: 'HER ' + e.item.kind.replace('-', ' ').toUpperCase() };
    }
    if (t === 'annotation') return { cls: 'v-hand', sep: 'H', name: 'HER NOTE' };
    if (/understanding|interpretation|hypothesis|research/.test(t)) return { cls: 'v-agent', sep: 'M', name: PP.agentName[e.item.agent] };
    return { cls: 'v-book', sep: 'K', name: 'THE BOOK' };
  }
  function sourceLine(ref) {
    const t = A.typeOf(ref), e = A.entry(ref);
    if (t === 'memory') return `${e.item.title}, ${PP.softDate(e.item.date)}`;
    if (t === 'block' || t === 'footnote') { const tx = A.get(e.parent), w = A.get(tx.workId); return `${w.author.split(' ').pop()}, ${w.short}, ${tx.short} ¶${e.item.n || e.item.mark}`; }
    if (t === 'passage') { const w = A.get(e.parent); return `${w.author.split(' ').pop()}, ${w.short}, ${e.item.loc}`; }
    if (t === 'chapter') return `${A.get(e.parent).title}, ch. ${e.item.n}, “${e.item.title}”`;
    return A.label(ref) || ref;
  }

  D.mount = async function (host, arg) {
    st = { host, id: A.get(arg) && A.typeOf(arg) === 'discovery' ? arg : 'd-01' };
    host.append((st.wrap = h('div', { class: 'dv' })));
    build();
  };
  D.update = function (arg) { if (A.get(arg) && A.typeOf(arg) === 'discovery') { st.id = arg; build(); } };
  D.unmount = function () { st = null; };

  function build() {
    const d = A.get(st.id), status = statusOf(d), scr = SCR.agentScreen[d.agent], resp = respOf(d);
    const sorted = A.discoveries.slice().sort((a, b) => (a.date < b.date ? -1 : 1));
    st.sorted = sorted;
    const wrap = st.wrap; wrap.innerHTML = ''; wrap.dataset.status = status; wrap.dataset.agent = d.agent;

    /* the register: all thirty, in the order they were found */
    const count = s => sorted.filter(x => statusOf(x) === s).length;
    const strip = h('nav', { class: 'dv-strip' },
      h('div', { class: 'cells' }, sorted.map(x => {
        const s = statusOf(x);
        return h('a', { href: '#discovery/' + x.id, class: 'c s-' + s + (x.id === d.id ? ' on' : ''), 'data-agent': x.agent,
          'data-st': `${x.id.toUpperCase()} · ${PP.bitDate(x.date)} · ${s.toUpperCase()} · ${PP.agentName[x.agent]} ${x.strength.toFixed(2)} · ${x.title.toUpperCase()}`,
          html: s === 'dismissed' ? '<i class="blank"></i>' : PP.reg(17, s === 'new' ? [3, -2] : s === 'contested' ? [2, 3] : null) });
      })),
      h('div', { class: 'bit q tally' }, `THE REGISTER · 30 FOUND SINCE APR 2025 · ${count('kept')} IN REGISTER · ${count('new')} NEW · ${count('contested')} CONTESTED · ${count('dismissed')} TAKEN OFF · ← → THROUGH THEM`));

    /* the claim */
    const patch = h('div', { class: 'dv-patch' }, h('i', { class: 'scr a', 'data-scr': scr, 'data-k': String(d.strength), 'data-cell': '2' }),
      status === 'contested' ? h('i', { class: 'scr b', 'data-scr': scr === 'line' ? 'dot' : 'line', 'data-k': String(Math.max(0.3, d.strength - 0.1)), 'data-cell': '2' }) : null,
      h('div', { class: 'bit2 num' }, d.strength.toFixed(2).replace(/^0/, '')));
    const grade = status === 'dismissed' ? 'g100' : PP.grade(d.strength);
    const claim = h('section', { class: 'dv-claim' },
      h('div', { class: 'bit kick' }, `${d.id.toUpperCase()} · ${d.kind.toUpperCase()} · FOUND BY ${PP.agentName[d.agent]} · ${SCR.screenName[scr]} · ${PP.bitDate(d.date)} · `,
        h('b', { class: 'stat' }, { kept: 'IN REGISTER', new: 'NEW · OUT OF REGISTER', contested: 'CONTESTED · OUT OF REGISTER', dismissed: 'DISMISSED · INK TAKEN OFF' }[status])),
      h('h1', { class: 'dv-title rd vh ' + grade }, d.title),
      (st.lt = h('canvas', { class: 'dv-letter', 'data-st': `THE CLAIM, LETTERED AT ITS STRENGTH · ${d.strength.toFixed(2)} · ${SCR.screenName[scr]}` })),
      h('p', { class: 'dv-thesis rd ' + grade, html: PP.md(d.thesis) }));
    const side = h('section', { class: 'dv-side' });
    if (resp) side.append(h('div', { class: 'dv-her' }, h('span', { class: 'sc' }, `${PP.softDate(resp.date)} · ${resp.stance}`), h('br'), resp.text,
      resp.reason ? h('div', { class: 'why' }, resp.reason) : null));
    const acts = h('div', { class: 'dv-acts bit' });
    if (status === 'new' || status === 'contested') acts.append(
      h('button', { class: 'mark', onclick: () => act('kept'), 'data-st': 'K · KEEP: THE PLATES ARE BROUGHT INTO REGISTER AND THE CONNECTION JOINS THE GRAPH AS A SOLID LINE' }, h('kbd', null, 'K'), 'KEEP'));
    if (status === 'new') acts.append(
      h('button', { class: 'mark h', onclick: () => act('contested'), 'data-st': 'C · CONTEST: IT STAYS OUT OF REGISTER, WITH YOUR LINE ACROSS IT' }, h('kbd', null, 'C'), 'CONTEST'));
    if (status !== 'dismissed') acts.append(
      h('button', { class: 'mark', onclick: () => act('dismissed'), 'data-st': 'X · DISMISS: THE INK IS TAKEN OFF; YOUR REASON IS KEPT SHARP' }, h('kbd', null, 'X'), 'DISMISS'));
    else acts.append(h('button', { class: 'mark', onclick: () => act('new'), 'data-st': 'R · PUT THE INK BACK AND LOOK AGAIN' }, h('kbd', null, 'R'), 'RESTORE'));
    side.append(acts, h('p', { class: 'dv-exp rd', html: PP.md(d.explanation) }));

    /* the plates */
    const plates = h('section', { class: 'dv-plates' });
    plates.style.setProperty('--n', String(d.nodes.length));
    d.nodes.forEach((n, i) => {
      const v = voice(n.ref), off = status === 'kept' ? [0, 0] : OFF[i % OFF.length];
      const q = n.quote.replace(/\*/g, ''), size = q.length <= 34 ? 31 : q.length <= 62 ? 26 : q.length <= 100 ? 22 : 19;
      const el = h('a', { class: 'dv-plate ' + v.cls, href: PP.hrefOf(n.ref) || '#', style: { transform: `translate(${off[0]}px, ${off[1]}px)` },
        'data-st': `PLATE ${i + 1} OF ${d.nodes.length} · ${v.name} · ${(A.label(n.ref) || n.ref).toUpperCase()} · CLICK TO GO TO THE PAGE` });
      el._off = off;
      el.append(
        h('div', { class: 'top bit' }, h('span', { html: PP.reg(15, status === 'kept' || status === 'dismissed' ? null : [off[0] > 0 ? 3 : -3, off[1] > 0 ? 3 : -3]) }), `${v.sep} · ${v.name}`),
        h('blockquote', { style: { fontSize: size + 'px' } }, q),
        h('div', { class: 'src' }, sourceLine(n.ref)),
        h('div', { class: 'role rd ' + PP.grade(d.strength) }, n.role));
      el.addEventListener('click', ev => { ev.preventDefault(); toPage(el, n); });
      plates.append(el);
    });
    st.band = h('canvas', { class: 'dv-band', 'data-st': status === 'kept' ? 'THE SEPARATIONS IN REGISTER · ONE PICTURE PER WITNESS, IN ITS OWN INK' : 'OUT OF REGISTER UNTIL SHE KEEPS IT · ONE PICTURE PER WITNESS, IN ITS OWN INK' });
    wrap.append(strip, h('div', { class: 'dv-top' }, patch, claim, side), st.band, plates);
    SCR.scan(wrap);
    requestAnimationFrame(() => { if (st && st.id === d.id) { letter(d, status, scr); band(d, status); } });
    PP.coords(`${d.id.toUpperCase()} · ${status.toUpperCase()} · ${d.nodes.length} PLATES · ← → THROUGH THE REGISTER · CLICK A PLATE TO GO TO ITS PAGE`);
    if (location.hash.split('/')[0] === '#discovery' && location.hash !== '#discovery/' + d.id) { history.replaceState(null, '', '#discovery/' + d.id); if (PP.cur) PP.cur.arg = d.id; }
  }

  // The claim is lettered as a picture: the agent's ink, through its screen, at a density and cell set by
  // the strength of the finding. A .94 claim prints fine and nearly solid; a .42 one is coarse and thin.
  function letter(d, status, scr) {
    const s = d.strength, cell = s >= 0.9 ? 2 : s >= 0.75 ? 3 : s >= 0.55 ? 4 : 5;
    const w = st.lt.parentNode.clientWidth;
    SCR.letter(st.lt, d.title, { px: Math.min(84, Math.max(56, w / 9)), cell, screen: scr === 'stipple' ? 'bayer' : 'bayer', k: status === 'dismissed' ? 0.12 : 0.5 + 0.5 * s,
      ink: PLATES.ink('--m'), weight: 560, font: 'Newsreader', maxW: w, lead: 1.0 });
  }

  // One picture per witness, each printed in its own ink and regime, overprinted. While the finding is
  // new or contested the separations are out of register by a few pixels; kept, they come into register.
  const PIC = {
    'v-book': (asp, i) => ({ scene: 'whale', A: PLATES.WHALE.A, screen: 'bayer', ink: '--k', world: [0.70 - 0.13 * asp, 0.40, 0.70 + 0.13 * asp, 0.66], seed: i }),
    'v-ms': (asp, i) => ({ scene: 'coast', screen: 'none', ink: '--h', world: [0.62 + i * 0.1, 0.22, 0.62 + i * 0.1 + 0.42 * asp, 0.64], seed: i }),
    'v-hand': (asp, i) => ({ scene: 'rock', screen: 'none', ink: '--h', world: [0.45, 0.28, 0.45 + 0.5 * asp, 0.78], seed: i }),
    'v-corr': (asp, i) => ({ scene: 'hut', screen: 'none', ink: '--k', world: [0.30, 0.38, 0.30 + 0.48 * asp, 0.86], seed: i }),
    'v-agent': (asp, i, ag) => ({ scene: 'whiteout', screen: SCR.agentScreen[ag] || 'dot', ink: '--m', A: [0.4 * asp, 0.57, 0, 0], world: [0, 0.38, 0.8 * asp, 0.78], seed: i }),
  };
  function band(d, status) {
    const cv = st.band, W = cv.parentNode.clientWidth - 56, hh0 = st.host.clientHeight, H = Math.round(Math.max(88, Math.min(230, hh0 * 0.2 - (hh0 < 980 ? 64 : 0))));
    PLATES.size(cv, W, H);
    const g = cv.getContext('2d'); g.clearRect(0, 0, cv.width, cv.height);
    const n = d.nodes.length, seg = W / n, over = seg * 0.22;
    d.nodes.forEach((nd, i) => {
      const v = voice(nd.ref), off = status === 'kept' || status === 'dismissed' ? [0, 0] : OFF[i % OFF.length];
      const x = Math.max(0, i * seg - over), w = Math.min(W, (i + 1) * seg + over) - x, asp = w / H;
      const ag = v.cls === 'v-agent' ? A.entry(nd.ref).item.agent : d.agent;
      const p = PIC[v.cls](asp, i, ag);
      const plate = Object.assign({}, p, { rect: [x + off[0] * 1.6, off[1] * 1.6, w, H], cell: 1, ink: PLATES.ink(p.ink),
        lift: status === 'dismissed' ? 0.8 : 0 });
      const tmp = document.createElement('canvas'); tmp.width = cv.width; tmp.height = cv.height;
      PLATES.render(tmp, [plate]);
      g.globalCompositeOperation = 'multiply'; g.drawImage(tmp, 0, 0); g.globalCompositeOperation = 'source-over';
    });
  }

  // a plate reduces to one cell and is carried to the signature where its page is
  async function toPage(el, n) {
    const href = PP.hrefOf(n.ref);
    if (!href) return;
    const sig = href.slice(1).split('/')[0];
    const lad = document.querySelector(`#ladder a[data-s="${sig}"] i`);
    const v = voice(n.ref);
    if (lad) await PP.fly(el.getBoundingClientRect(), lad.getBoundingClientRect(), { ink: v.sep === 'H' ? 'var(--h)' : v.sep === 'M' ? 'var(--m)' : 'var(--k)', k: 0.35, frames: 8 });
    PP.go(href);
  }

  async function act(to) {
    const d = A.get(st.id), from = statusOf(d);
    if (from === to) return;
    const plates = [...st.wrap.querySelectorAll('.dv-plate')];
    if (to === 'kept') {
      // registration: four steps, each halving the error
      PP.status(`REGISTERING · ${d.nodes.length} PLATES · ${d.title.toUpperCase()}`);
      await SCR.steps(4, (i, n) => plates.forEach(p => { const f = 1 - i / n; p.style.transform = `translate(${Math.round(p._off[0] * f)}px, ${Math.round(p._off[1] * f)}px)`; }));
      PP.state.disc[d.id] = 'kept';
      PP.state.discResp[d.id] = { date: A.meta.today, stance: 'kept', text: (PP.state.discResp[d.id] || {}).text || 'Kept.' }; PP.save();
      PP.refreshReg(); build();
      PP.status(`IN REGISTER · KEPT ${PP.bitDate(A.meta.today)} · THE CONNECTION IS NOW A SOLID LINE ON THE CHART`, 4200);
      const reg = document.getElementById('reg'); PP.flash(reg);
      return;
    }
    if (to === 'new') { delete PP.state.disc[d.id]; if (d.status !== 'new') PP.state.disc[d.id] = 'new'; delete PP.state.discResp[d.id]; PP.refreshReg(); PP.save(); build(); return; }
    // contest / dismiss: she says why, in her own hand, before anything changes
    const side = st.wrap.querySelector('.dv-side'), acts = side.querySelector('.dv-acts');
    side.querySelectorAll('.dv-say').forEach(e => e.remove());
    const say = h('div', { class: 'dv-her dv-say' }, h('span', { class: 'sc' }, `${PP.softDate(A.meta.today)} · ${to === 'contested' ? 'contesting' : 'dismissing'}`), h('br'));
    const inp = h('span', { class: 'pl-in', contenteditable: 'plaintext-only', spellcheck: 'false', 'data-ph': to === 'contested' ? 'say what is wrong with it' : 'say why, briefly' });
    say.append(inp); side.insertBefore(say, acts);
    inp.focus();
    PP.status(`${to === 'contested' ? 'CONTEST' : 'DISMISS'} · YOUR LINE, IN YOUR HAND · ENTER SETS IT · ESC LEAVES IT AS IT WAS`, 6000);
    inp.addEventListener('keydown', async ev => {
      ev.stopPropagation();
      if (ev.key === 'Escape') { ev.preventDefault(); say.remove(); return; }
      if (ev.key !== 'Enter') return;
      ev.preventDefault();
      const text = inp.textContent.trim() || (to === 'contested' ? 'Not yet.' : 'No.');
      if (to === 'dismissed') {
        const v = h('i', { class: 'veil' }); const top = st.wrap.querySelector('.dv-claim'); top.style.position = 'relative'; top.append(v);
        await SCR.steps(4, i => SCR.fill(v, 'bayer', i / 5, [2, 4, 8, 16][i - 1]));
      }
      PP.state.disc[d.id] = to;
      PP.state.discResp[d.id] = { date: A.meta.today, stance: to, text }; PP.save();
      PP.refreshReg(); build();
      PP.status(to === 'contested' ? 'CONTESTED · IT STAYS OUT OF REGISTER, WITH YOUR LINE ON IT · THE GRAPH WILL DRAW IT BROKEN' : 'DISMISSED · THE INK IS OFF · YOUR REASON IS KEPT', 4200);
    });
  }

  D.keys = function (e, typing) {
    if (!st || typing || e.ctrlKey || e.metaKey || e.altKey) return false;
    const i = st.sorted.findIndex(x => x.id === st.id), status = statusOf(A.get(st.id));
    if (e.key === 'ArrowRight' || e.key === 'l' || e.key === 'j') { const n = st.sorted[Math.min(st.sorted.length - 1, i + 1)]; PP.go('#discovery/' + n.id); return true; }
    if (e.key === 'ArrowLeft' || e.key === 'h') { const n = st.sorted[Math.max(0, i - 1)]; PP.go('#discovery/' + n.id); return true; }
    if (e.key === 'n') { const n = st.sorted.filter(x => statusOf(x) === 'new'); if (n.length) PP.go('#discovery/' + n[(n.findIndex(x => x.id === st.id) + 1) % n.length].id); return true; }
    if (e.key === 'k' && (status === 'new' || status === 'contested')) { act('kept'); return true; }
    if (e.key === 'c' && status === 'new') { act('contested'); return true; }
    if (e.key === 'x' && status !== 'dismissed') { act('dismissed'); return true; }
    if (e.key === 'r' && status === 'dismissed') { act('new'); return true; }
    return false;
  };
})();

// memory.js — her memory. One separation only: H. Nothing here is screened, counted in cells or stepped.
// Distance is optical: what is near in time is sharp, what is far is soft, small and pale, and it comes
// back continuously, the way remembered things do. The machine's memory (agents.js) is the opposite on purpose.
(function () {
  'use strict';
  const A = PP.A, h = PP.h, esc = PP.esc;
  const M = (PP.surfaces['human-memory'] = {});
  let st = null;

  const PHOTO = { 'h-2013-09-14': 'hut', 'h-2019-08-31': 'rock', 'h-2023-09-09': 'ledger' };
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const longDate = iso => { const [y, m, d] = iso.slice(0, 10).split('-'); return `${+d} ${MONTHS[+m - 1]} ${y}`; };
  const KIND = { 'journal': 'journal', 'reading-log': 'reading log', 'letter-received': 'a letter, received', 'letter': 'a letter, sent', 'list': 'a list', 'photo': 'a photograph',
    'email': 'an email, sent', 'email-received': 'an email, received', 'fragment': 'a fragment', 'voice-note': 'a voice note', 'dream': 'a dream', 'postcard': 'a postcard', 'messages': 'messages', 'conversation': 'a conversation, kept' };
  const tFrac = iso => { const d = new Date(iso.slice(0, 10)); return (d - new Date('2011-01-01')) / (new Date('2027-01-01') - new Date('2011-01-01')); };

  function card(m) {
    const el = h('article', { class: 'hm-card v-' + m.voice + ' k-' + m.kind, 'data-id': m.id });
    const who = m.with ? (A.agent(m.with) ? A.agent(m.with).name : m.with.charAt(0).toUpperCase() + m.with.slice(1)) : null;
    el.append(h('div', { class: 'hm-date sc' }, longDate(m.date) + (m.place ? ' · ' + m.place : '')),
      h('h2', { class: 'hm-title' }, m.title),
      h('div', { class: 'hm-kind' }, KIND[m.kind] || m.kind, who && m.kind !== 'conversation' ? (/received/.test(m.kind) ? ', from ' : ', to ') + who : ''));
    const body = h('div', { class: 'hm-body' });
    if (PHOTO[m.id]) body.append(h('canvas', { class: 'hm-photo', 'data-scene': PHOTO[m.id] }));
    (m.text || []).forEach(p => {
      const list = /^\d+\.\s|^[-–•]\s/.test(p);
      body.append(h('p', { class: list ? 'li' : '', html: PP.md(p) }));
    });
    (m.turns || []).forEach(t => {
      const ag = A.agent(t.who);
      if (ag) body.append(h('div', { class: 'hm-turn agent', 'data-agent': ag.id },
        h('i', { class: 'bar scr', 'data-scr': SCR.agentScreen[ag.id], 'data-k': '0.6' }),
        h('div', { class: 'bit who' }, PP.agentName[ag.id] + (t.at ? ' · ' + t.at.slice(11) : '')),
        h('p', { class: 'rd', html: PP.md(t.text) })));
      else body.append(h('div', { class: 'hm-turn' }, h('p', { html: PP.md(t.text) })));
    });
    if (m.links && m.links.length) body.append(h('div', { class: 'hm-links' }, m.links.map(id =>
      PP.hrefOf(id) ? h('a', { href: PP.hrefOf(id), 'data-st': 'HER LINK · ' + (A.label(id) || id).toUpperCase() }, '→ ' + PP.shortLabel(id)) : null)));
    body.append(h('div', { class: 'hm-src sc' }, m.source + ' · ' + m.words + ' words'));
    el.append(body);
    el.addEventListener('click', e => { if (st && st.i !== el._i && !e.target.closest('a')) { e.preventDefault(); focus(el._i); } });
    return el;
  }

  M.mount = async function (host, arg) {
    const mems = A.memories.slice().sort((a, b) => (a.date < b.date ? -1 : 1));
    st = { host, mems, i: 0, cards: [] };
    const wrap = h('div', { class: 'hm' });
    const head = h('header', { class: 'hm-head' },
      h('div', { class: 'hm-h' }, 'Ines Varley, her memory'),
      h('div', { class: 'hm-s' }, `${mems.length} things kept, ${mems[0].date.slice(0, 4)} to ${mems[mems.length - 1].date.slice(0, 4)}: notebooks, letters, lists, three photographs, six conversations. Nothing on this sheet is screened.`));
    const roll = (st.roll = h('div', { class: 'hm-roll' }));
    mems.forEach((m, i) => { const c = card(m); c._i = i; st.cards.push(c); roll.append(c); });
    const gram = (st.gram = h('div', { class: 'hm-gram' }));
    // the ground: one continuous-tone coast in her ink, the whole window wide. It pans with time,
    // so walking through her years is walking along one shore. Unscreened: memory does not come in cells.
    const ground = (st.ground = h('canvas', { class: 'hm-ground', 'aria-hidden': 'true' }));
    wrap.append(ground, head, roll, gram);
    host.append(wrap);
    drawGram();
    let i = arg ? mems.findIndex(m => m.id === arg) : -1;
    if (i < 0) i = mems.findIndex(m => m.id === 'h-2019-08-31');
    st.i = Math.max(0, i);
    st.gx0 = shoreX(st.i);
    place(false);
    await PLATES.ready('coast');
    paintGround(st.gx0);
    photos();
    PP.coords('HER MEMORY · H ALONE · ← → OR WHEEL THROUGH TIME · [ ] BY YEAR · NOTHING HERE IS SCREENED');
    host.addEventListener('wheel', onWheel, { passive: false });
    st.ro = new ResizeObserver(() => { if (st) { drawGram(); place(false); paintGround(st.gx0); } });
    st.ro.observe(host);
  };
  M.unmount = function () { if (st) { st.ro.disconnect(); st.host.removeEventListener('wheel', onWheel); } st = null; };
  M.update = function (arg) { const i = st.mems.findIndex(m => m.id === arg); if (i >= 0) focus(i); };
  M.onTheme = function () { if (st) { photos(true); paintGround(st.gx0); } };

  // where along the shore a memory stands: 2011 at the western end, 2026 at the eastern
  const shoreX = i => 0.15 + 1.75 * tFrac(st.mems[i].date);
  function paintGround(x) {
    if (!st) return;
    const r = st.host.getBoundingClientRect(), w = r.width, hh = r.height - 132;
    const asp = w / hh, night = document.body.classList.contains('night');
    PLATES.plate(st.ground, w, hh, { scene: 'coast', screen: 'none', ink: PLATES.ink('--h'), paper: PLATES.ink('--paper'),
      world: [x - asp * 0.335, 0.25, x + asp * 0.335, 0.92], A: PLATES.COAST.A, seed: 5, gain: night ? 0.42 : 0.7, lift: night ? 0.34 : 0.16 });
  }
  function panGround(to) {
    const from = st.gx0, t0 = performance.now(), D = 620, tok = (st.pan = (st.pan || 0) + 1);
    st.gx0 = to;
    if (SCR.reduced) return paintGround(to);
    const ease = t => 1 - Math.pow(1 - t, 3);
    const step = now => {
      if (!st || st.pan !== tok) return;
      const t = Math.min(1, (now - t0) / D);
      paintGround(from + (to - from) * ease(t));
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function photos(force) {
    st.roll.querySelectorAll('.hm-photo').forEach(c => {
      if (c._done && !force) return;
      const cardEl = c.closest('.hm-card');
      if (Math.abs(cardEl._i - st.i) > 3 && !force) return;
      c._done = true;
      PLATES.plate(c, 600, 318, { scene: c.dataset.scene, screen: 'none', ink: PLATES.ink('--hb'), paper: PLATES.ink('--paper'), world: [0, 0.12, 1.4, 0.86], seed: 3 });
    });
  }

  // where each card sits relative to the one in focus
  function place(animate) {
    const W = st.host.clientWidth, cx = Math.round(W / 2), cw = 600;
    st.roll.classList.toggle('still', !animate);
    const sc = a => (a === 0 ? 1 : Math.max(0.42, 0.74 - (a - 1) * 0.11));
    const offs = [0]; for (let a = 1; a <= 4; a++) offs[a] = offs[a - 1] + cw * sc(a - 1) / 2 + (a === 1 ? 70 : 44) + cw * sc(a) / 2;
    st.cards.forEach((c, i) => {
      const d = i - st.i, a = Math.abs(d);
      if (a > 4) { c.style.display = 'none'; return; }
      c.style.display = '';
      const s = sc(a);
      const off = Math.sign(d) * offs[a];
      c.style.transform = `translate(${cx - cw / 2 + off}px, ${a === 0 ? 0 : 34 + a * 10}px) scale(${s})`;
      c.style.filter = a === 0 ? 'none' : `blur(${(a * 1.5).toFixed(1)}px)`;
      c.style.opacity = a === 0 ? 1 : Math.max(0, 0.6 - (a - 1) * 0.17);
      c.style.zIndex = String(10 - a);
      c.classList.toggle('on', a === 0);
    });
    if (!animate) requestAnimationFrame(() => st && st.roll.classList.remove('still'));
    const m = st.mems[st.i];
    // the cursor on the trace
    const x = st.gx(tFrac(m.date));
    st.cur.setAttribute('transform', `translate(${x} 0)`);
    st.curLabel.textContent = longDate(m.date);
    st.curLabel.setAttribute('text-anchor', x > st.gw - 120 ? 'end' : x < 120 ? 'start' : 'middle');
    st.ticks.forEach((t, i) => t.classList.toggle('on', i === st.i));
    photos();
    SCR.scan(st.cards[st.i]);
  }

  function focus(i, quiet) {
    i = Math.max(0, Math.min(st.mems.length - 1, i));
    if (i === st.i) return;
    st.i = i;
    place(true);
    panGround(shoreX(i));
    st.cards[i].querySelector('.hm-body').scrollTop = 0;
    if (!quiet) history.replaceState(null, '', '#human-memory/' + st.mems[i].id), PP.cur && (PP.cur.arg = st.mems[i].id);
  }

  let wheelAcc = 0, wheelT = 0;
  function onWheel(e) {
    // inside the focused entry, the wheel reads it; at its ends (or anywhere else) the wheel moves through time
    const body = e.target.closest && e.target.closest('.hm-card.on .hm-body');
    if (body && body.scrollHeight > body.clientHeight + 2) {
      const atEnd = e.deltaY > 0 ? body.scrollTop + body.clientHeight >= body.scrollHeight - 1 : body.scrollTop <= 0;
      if (!atEnd) return;
    }
    e.preventDefault();
    wheelAcc += e.deltaY + e.deltaX;
    clearTimeout(wheelT); wheelT = setTimeout(() => { wheelAcc = 0; }, 200);
    if (Math.abs(wheelAcc) >= 90) { focus(st.i + Math.sign(wheelAcc)); wheelAcc = 0; }
  }

  // the trace: words kept per month, smoothed. A continuous line, as a tide gauge draws it.
  function drawGram() {
    const W = st.host.clientWidth - 112, H = 96, padT = 26;
    st.gw = W;
    const months = 16 * 12, raw = new Float32Array(months);
    st.mems.forEach(m => { const k = (+m.date.slice(0, 4) - 2011) * 12 + (+m.date.slice(5, 7) - 1); raw[k] += m.words; });
    const sm = new Float32Array(months), sig = 2.6;
    let max = 0;
    for (let i = 0; i < months; i++) { let s = 0, w = 0; for (let j = -9; j <= 9; j++) { const k = i + j; if (k < 0 || k >= months) continue; const g = Math.exp(-j * j / (2 * sig * sig)); s += raw[k] * g; w += g; } sm[i] = s / w; if (sm[i] > max) max = sm[i]; }
    const gx = (st.gx = f => Math.round(f * W * 10) / 10), gy = v => padT + (H - padT - 20) * (1 - v / max);
    let d = '';
    for (let i = 0; i < months; i++) {
      const x = gx((i + 0.5) / months), y = gy(sm[i]);
      if (!i) d += `M0 ${gy(sm[0]).toFixed(1)} L${x} ${y.toFixed(1)}`;
      else { const px = gx((i - 0.5) / months), py = gy(sm[i - 1]), mx = (px + x) / 2; d += ` C${mx} ${py.toFixed(1)} ${mx} ${y.toFixed(1)} ${x} ${y.toFixed(1)}`; }
    }
    d += ` L${W} ${gy(sm[months - 1]).toFixed(1)}`;
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', W); svg.setAttribute('height', H + 24); svg.setAttribute('viewBox', `0 0 ${W} ${H + 24}`);
    let inner = `<path class="base" d="M0 ${H - 20 + 0.5}H${W}"/><path class="trace" d="${d}"/>`;
    for (let y = 2011; y <= 2026; y++) {
      const x = gx((y - 2011) / 16);
      inner += `<path class="yr" d="M${x + 0.5} ${H - 20}v6"/><text class="yl" x="${x + 5}" y="${H - 2}">${y}</text>`;
    }
    inner += st.mems.map((m, i) => {
      const x = gx(tFrac(m.date)), own = m.voice === 'human', conv = m.kind === 'conversation', ph = m.kind === 'photo';
      return `<g class="tk${own ? '' : ' other'}" data-i="${i}" transform="translate(${x} ${H - 20})">` +
        (ph ? `<rect x="-3" y="-13" width="6" height="6"/>` : conv ? `<path d="M-1.5 -12V-2M1.5 -12V-2"/>` : `<path d="M0 ${own ? -11 : -7}V-2"/>`) + `<rect class="hit" x="-5" y="-22" width="10" height="26"/></g>`;
    }).join('');
    inner += `<g class="cur"><path d="M0.5 ${padT - 12}V${H - 14}"/><circle cx="0.5" cy="${H - 20}" r="3.5"/><text class="cl" x="0" y="${padT - 18}"></text></g>`;
    inner += `<text class="lg" x="${W}" y="${H + 20}" text-anchor="end">the trace is the number of her own words kept each month, smoothed · long tick hers, short tick received, square a photograph, double a conversation</text>`;
    svg.innerHTML = inner;
    st.gram.innerHTML = ''; st.gram.append(svg);
    st.cur = svg.querySelector('.cur'); st.curLabel = svg.querySelector('.cl'); st.ticks = [...svg.querySelectorAll('.tk')];
    // scrub: press and drag along the trace
    const at = e => { const r = svg.getBoundingClientRect(), f = (e.clientX - r.left) / r.width; let best = 0, bd = 9; st.mems.forEach((m, i) => { const dd = Math.abs(tFrac(m.date) - f); if (dd < bd) { bd = dd; best = i; } }); focus(best); };
    svg.addEventListener('mousedown', e => { at(e); const mv = ev => at(ev), up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); }; addEventListener('mousemove', mv); addEventListener('mouseup', up); e.preventDefault(); });
  }

  M.keys = function (e, typing) {
    if (!st || typing || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === 'ArrowRight' || e.key === 'l' || e.key === 'j') { focus(st.i + 1); return true; }
    if (e.key === 'ArrowLeft' || e.key === 'h' || e.key === 'k') { focus(st.i - 1); return true; }
    if (e.key === '[' || e.key === ']') {
      const y = +st.mems[st.i].date.slice(0, 4) + (e.key === ']' ? 1 : -1);
      const i = e.key === ']' ? st.mems.findIndex(m => +m.date.slice(0, 4) >= y) : st.mems.map(m => +m.date.slice(0, 4) <= y).lastIndexOf(true);
      focus(i < 0 ? (e.key === ']' ? st.mems.length - 1 : 0) : i); return true;
    }
    if (e.key === 'Home') { focus(0); return true; }
    if (e.key === 'End') { focus(st.mems.length - 1); return true; }
    if (e.key === 'ArrowDown' || e.key === ' ') { st.cards[st.i].querySelector('.hm-body').scrollBy({ top: 200, behavior: 'smooth' }); return true; }
    if (e.key === 'ArrowUp') { st.cards[st.i].querySelector('.hm-body').scrollBy({ top: -200, behavior: 'smooth' }); return true; }
    if (e.key === 'Enter') { const a = st.cards[st.i].querySelector('.hm-links a'); if (a) { PP.go(a.getAttribute('href')); return true; } }
    return false;
  };
})();

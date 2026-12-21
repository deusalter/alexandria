/* memory.js — Sheet 7, The Leadline (human memory).
   A line paid out from today's surface to no bottom. Depth is time. Ninety-three entries hang at their depths,
   beside a marigram of her reading and writing-down computed from the archive. Firm line only: nothing here is corrected from reports. */
(function () {
  'use strict';
  const A = FS.A, { h, s } = E;
  const PXY = 204, TOP = 150, LX = 252, BX = LX - 88;     // pixels per year (fathom); surface offset; x of the line
  let root, secScroll, secEl, page, current = null, filter = null, rows = [], here = [0, 1], total = 0;
  const KQ = { journal: 'jl.', 'reading-log': 'r.l.', 'letter-received': 'let.', list: 'list', letter: 'let.', photo: 'ph.', email: 'em.', 'email-received': 'em.', fragment: 'frag.', 'voice-note': 'v.n.', dream: 'dr.', postcard: 'p.c.', messages: 'msg.', conversation: 'conv.' };
  const KN = { journal: 'Journal', 'reading-log': 'Reading log', 'letter-received': 'Letter received', list: 'List', letter: 'Letter', photo: 'Photograph', email: 'Email', 'email-received': 'Email received', fragment: 'Fragment', 'voice-note': 'Voice note', dream: 'Dream', postcard: 'Postcard', messages: 'Messages', conversation: 'Conversation' };
  // the traditional marks of a hand lead-line; the fathoms between are "deeps"
  const MARKS = { 2: 'two strips of leather', 3: 'three strips of leather', 5: 'white calico', 7: 'red bunting', 10: 'leather with a hole', 13: 'blue serge', 15: 'white calico' };
  const person = id => (A.meta.correspondents.find(c => c.id === id) || {}).name || (E.lights[id] ? E.lights[id].name : id);
  const Yd = iso => TOP + (new Date(E.DATUM) - new Date(iso)) / (365.25 * 864e5) * PXY;

  // ── the marigram: monthly figures from the archive ────────────────────────
  function series() {
    const n = 192, wr = new Float32Array(n), rd = new Float32Array(n);
    const idx = iso => E.clamp(E.months(iso), 0, n - 1);
    A.memories.forEach(m => { if (m.voice === 'human') wr[idx(m.date)] += m.words || 40; });
    A.annotations.forEach(a => { rd[idx(a.date)] += 1; });
    return { wr: E.smoothSeries(wr, 3), rd: E.smoothSeries(rd, 3) };
  }

  function drawSection() {
    const W = 622, mem = A.memories.slice().sort((a, b) => a.date < b.date ? 1 : -1);
    const depthEnd = E.months(A.meta.earliest) / 12, H = TOP + depthEnd * PXY + 300;
    total = H;
    let o = '';
    // marigram
    const { wr, rd } = series(), mw = Math.max(...wr), mr = Math.max(...rd), amp = 128;
    const P1 = [], P2 = [];
    for (let i = 0; i < 192; i++) { const y = TOP + (i + .5) / 12 * PXY; P1.push([BX - wr[i] / mw * amp, y]); P2.push([BX - rd[i] / mr * amp * .8, y]); }
    o += `<path class="mg-fill" d="${E.curveD(P1, .5)}L${BX} ${P1[191][1]}L${BX} ${P1[0][1]}Z"/>`;
    E.hachures(E.chaikin(P1, false, 1), false, 3.4, 5.5, -1).forEach(q => { if (BX - q[0] > 5) o += `<line class="hch" x1="${E.f1(q[0])}" y1="${E.f1(q[1])}" x2="${E.f1(q[2])}" y2="${E.f1(q[3])}"/>`; });
    o += `<line class="mg0" x1="${BX}" y1="${TOP}" x2="${BX}" y2="${TOP + 16 * PXY}"/><path class="mg1" d="${E.curveD(P1, .5)}"/><path class="mg2" d="${E.curveD(P2, .5)}"/>`;
    o += `<text class="cap" x="${BX}" y="${TOP - 44}" text-anchor="end">Marigram</text><text class="capi" x="${BX}" y="${TOP - 30}" text-anchor="end">words set down, monthly</text><text class="capi" x="${BX}" y="${TOP - 17}" text-anchor="end">marks in books (fine line)</text>`;
    // the surface, the line, its marks and deeps
    o += `<line class="surf" x1="26" y1="${TOP}" x2="${W - 10}" y2="${TOP}"/><line class="surf2" x1="26" y1="${TOP + 3}" x2="${W - 10}" y2="${TOP + 3}"/>`;
    o += `<text class="cap" x="${LX + 14}" y="${TOP - 30}">Chart datum</text><text class="capi" x="${LX + 14}" y="${TOP - 16}">Monday 14 December 2026. Soundings below it in years and months.</text>`;
    o += `<line class="lead" x1="${LX}" y1="${TOP - 60}" x2="${LX}" y2="${TOP + depthEnd * PXY}"/>`;
    for (let f = 1; f <= 15; f++) {
      const y = TOP + f * PXY, mk = MARKS[f];
      for (let m = 1; m < 12; m++) { const ym = TOP + (f - 1 + m / 12) * PXY; o += `<line class="tk" x1="${LX}" y1="${E.f1(ym)}" x2="${LX + (m === 6 ? 6 : 3)}" y2="${E.f1(ym)}"/>`; }
      o += `<line class="fm" x1="${LX - 9}" y1="${y}" x2="${LX + 9}" y2="${y}"/>`;
      if (mk) o += `<rect class="rag${f === 7 || f === 13 ? ' dk' : ''}" x="${LX - 4}" y="${y + 2}" width="8" height="${f === 10 ? 8 : 11}"/>` + (f === 10 ? `<circle class="hole" cx="${LX}" cy="${y + 6}" r="1.5"/>` : '');
      o += `<text class="fl" x="${LX - 15}" y="${y + 5.5}" text-anchor="end">${f}</text><text class="fli" x="${LX - 36}" y="${y}" text-anchor="end">${mk ? 'by the mark' : 'by the deep'}</text><text class="fy" x="${LX - 36}" y="${y + 11}" text-anchor="end">Dec ${2026 - f}</text>`;
    }
    for (let m = 1; m < 12; m++) { const ym = TOP + (15 + m / 12) * PXY; if (ym < TOP + depthEnd * PXY) o += `<line class="tk" x1="${LX}" y1="${E.f1(ym)}" x2="${LX + (m === 6 ? 6 : 3)}" y2="${E.f1(ym)}"/>`; }
    // the day the reports began: the only magenta on this sheet that is not an agent's own turn
    const ya = Yd(A.meta.alexandriaSince);
    o += `<line class="since" x1="30" y1="${E.f1(ya)}" x2="${W - 14}" y2="${E.f1(ya)}"/><text class="since-t" x="30" y="${E.f1(ya + 13)}">2 Mar 2025. Above this</text><text class="since-t" x="30" y="${E.f1(ya + 25)}">line, lights are shown.</text>`;
    // the lead, and no bottom
    const yb = TOP + depthEnd * PXY;
    o += `<path class="plumb" d="M${LX - 4} ${yb}h8l2 20h-12z"/><text class="nb" x="${LX + 22}" y="${yb + 14}">15</text><text class="nb sub" x="${LX + 43}" y="${yb + 19}">11</text><line class="nbl" x1="${LX + 19}" y1="${yb - 8}" x2="${LX + 54}" y2="${yb - 8}"/><circle class="nbd" cx="${LX + 36}" cy="${yb - 13}" r="1.4"/>`;
    o += `<text class="cap" x="${LX + 70}" y="${yb + 6}">No bottom</text><text class="capi" x="${LX + 70}" y="${yb + 20}">9 Jan 2011: the first notebook. All the line there is.</text><text class="capi" x="${LX + 70}" y="${yb + 34}">The oldest book on the shelf was acquired at 37.</text>`;
    // the entries, each at its depth
    let floor = TOP + 12; rows = [];
    mem.forEach(m => {
      const yt = Yd(m.date), y = Math.max(yt, floor); floor = y + 19.5;
      rows.push({ m, y, yt });
      const corr = m.voice === 'correspondent', ag = E.lights[m.with] ? m.with : null;
      o += `<g class="ent${corr ? ' crs' : ''}${ag ? ' ag' : ''}" data-id="${m.id}" data-with="${m.with || ''}">` +
        `<rect x="${LX + 12}" y="${E.f1(y - 12)}" width="${W - LX - 20}" height="19" fill="transparent"/>` +
        (Math.abs(y - yt) > 3 ? `<path class="jn" d="M${LX} ${E.f1(yt)}L${LX + 12} ${E.f1(y - 3)}"/>` : `<line class="jn" x1="${LX}" y1="${E.f1(yt)}" x2="${LX + 12}" y2="${E.f1(yt)}"/>`) +
        `<circle class="pt" cx="${LX}" cy="${E.f1(yt)}" r="1.7"/>` +
        `<text class="sn" x="${LX + 44}" y="${E.f1(y + 2)}" text-anchor="end">${m.date === E.DATUM ? '<tspan text-decoration="underline">0</tspan>' : Math.floor(E.months(m.date) / 12)}<tspan class="sb" dy="3">${m.date === E.DATUM ? '' : (E.months(m.date) % 12 || '')}</tspan></text>` +
        `<text class="kq" x="${LX + 62}" y="${E.f1(y + 2)}">${KQ[m.kind]}</text>` +
        (ag ? `<path class="flr" transform="translate(${LX + 97} ${E.f1(y)}) rotate(38)" d="M0 -1 C1.5 -2.8 1.4 -5.2 0 -6 C-1.4 -5.2 -1.5 -2.8 0 -1Z"/>` : '') +
        `<text class="tt" x="${LX + (ag ? 106 : 94)}" y="${E.f1(y + 2)}">${E.esc(m.title)}</text></g>`;
    });
    secEl.setAttribute('viewBox', `0 0 ${W} ${H}`); secEl.setAttribute('width', W); secEl.setAttribute('height', H);
    secEl.innerHTML = o;
    applyFilter();
  }
  function applyFilter() {
    secEl.querySelectorAll('.ent').forEach(g => { const w = g.dataset.with; g.classList.toggle('dim', !!filter && !(filter === 'agents' ? E.lights[w] : filter === 'self' ? !w : w === filter)); g.classList.toggle('sel', g.dataset.id === current); });
    root.querySelectorAll('.threads .lnk').forEach(b => b.classList.toggle('on', (b.dataset.f || null) === filter));
  }

  // ── the logbook page ──────────────────────────────────────────────────────
  function renderPage(id) {
    const m = A.get(id); if (!m) return;
    current = id;
    const corr = m.voice === 'correspondent', mo = E.months(m.date), d = new Date(m.date + 'T12:00');
    const longDate = d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    page.innerHTML = ''; page.dataset.voice = m.voice; page.scrollTop = 0;
    const head = h('header', { class: 'lg-head' });
    head.append(
      h('div', { class: 'lg-snd', html: m.date === E.DATUM ? '<u>0</u>' : `${Math.floor(mo / 12)}<sub>${mo % 12 || ''}</sub>` }),
      h('div', { class: 'caps', text: KN[m.kind] + (m.with ? (m.kind.includes('received') ? ' from ' : m.kind === 'conversation' || m.kind === 'messages' ? ' with ' : /letter|email|postcard/.test(m.kind) ? ' to ' : ' · with ') + person(m.with) : '') }),
      h('h1', { class: 'lg-title' + (corr ? ' crs' : ''), text: m.title }),
      h('div', { class: 'ital', html: `${m.place ? E.esc(m.place) + ' · ' : ''}${longDate}` }),
      h('div', { class: 'ital src', html: E.esc(m.source) }));
    const body = h('div', { class: 'lg-body text ' + (corr ? 'crs' : 'hand') });
    const marks = A.summons.filter(x => x.anchor.ref === id);
    if (m.kind === 'photo') body.append(h('div', { class: 'blank-frame', html: '<span class="ital">The photograph is not on this sheet. Her caption is.</span>' }));
    if (m.turns && m.turns.length) {
      m.turns.forEach(t => {
        const who = t.who, ag = E.lights[who];
        const el = h('div', { class: 'turn ' + (who === 'ines' ? 'hers-t' : ag ? 'agent-t' : 'corr-t'), 'data-agent': ag ? who : null });
        el.append(h('div', { class: 'who', html: ag ? `${E.flare()}<span class="light-name"><b>${ag.name}</b> · ${ag.code}</span>` : `<span class="ital">${who === 'ines' ? 'I.V.' : E.esc(person(who))}</span>` , }), h('span', { class: 'at ital', text: t.at ? t.at.slice(11) : '' }));
        el.append(h('p', { class: ag ? 'agent-voice' : '', html: E.md(t.text) }));
        body.append(el);
      });
    }
    m.text.forEach(p => { let html = E.md(p); marks.forEach(x => { const q = E.md(x.anchor.quote); if (html.includes(q)) html = html.replace(q, `<span class="ul-${x.agent}">${q}</span>`); }); body.append(h('p', { html })); });
    const foot = h('footer', { class: 'lg-foot ital', html: corr ? `In ${E.esc(person(m.with).split(' ')[0])}’s words, as received. Not hers; not corrected.` : 'Surveyed by I. Varley. Not corrected from reports.' });
    const main = h('div', { class: 'lg-main' }, head, body, foot);
    // bearings: from this entry, and taken on it
    const side = h('aside', { class: 'lg-side' });
    if (m.links && m.links.length) { side.append(h('div', { class: 'caps', text: 'Bearings from here' })); const x = h('div', { class: 'xrefs' }); m.links.forEach(l => x.append(FS.brg(l))); side.append(x); }
    const back = A.backlinks(id).filter(b => b.from !== id);
    const hers = back.filter(b => ['human', 'correspondent', 'book'].includes(A.provenanceOf(b.from))), theirs = back.filter(b => E.lights[A.provenanceOf(b.from)] && A.typeOf(b.from) !== 'summons');
    if (hers.length) { side.append(h('div', { class: 'caps', text: 'Bearings taken on it' })); const x = h('div', { class: 'xrefs' }); hers.slice(0, 8).forEach(b => x.append(FS.brg(b.from))); side.append(x); }
    if (theirs.length || marks.length) {
      side.append(h('div', { class: 'caps rep-cap', html: 'Reported of it' }), h('div', { class: 'ital', text: 'Laid beside the entry, never on it.' }));
      marks.forEach(x => { const c = new FS.Summons({ anchor: x.anchor, agent: x.agent, script: FS.scriptFor(x.anchor.ref, x.anchor.quote, x.agent), date: x.date, state: 'charted' }); side.append(c.el); });
      const x = h('div', { class: 'xrefs theirs' });
      theirs.slice(0, 7).forEach(b => { const ag = A.provenanceOf(b.from), it = A.get(b.from); const el = FS.brg(b.from, (it.title || it.claim || it.question || A.label(b.from)).slice(0, 64)); el.dataset.agent = ag; el.classList.add('agent-brg'); el.insertAdjacentHTML('afterbegin', E.flare()); x.append(el); });
      side.append(x);
    }
    if (m.motifs && m.motifs.length) side.append(h('div', { class: 'caps', text: 'Swells' }), h('div', { class: 'ital sw', text: m.motifs.map(x => A.get(x).name.toLowerCase()).join(' · ') }));
    page.append(main, side);
    applyFilter();
    FS.margins(); FS.relabelRoute();
  }
  function select(id, scrollTo) {
    renderPage(id);
    if (scrollTo !== false) { const r = rows.find(x => x.m.id === id); if (r) secScroll.scrollTo({ top: r.y - secScroll.clientHeight * .42, behavior: scrollTo === 'smooth' ? 'smooth' : 'auto' }); }
    if (location.hash !== '#human-memory/' + id) history.replaceState(null, '', '#human-memory/' + id);
  }
  function stepSel(dir) {
    const vis = rows.filter(r => !secEl.querySelector(`.ent[data-id="${r.m.id}"]`).classList.contains('dim'));
    const i = vis.findIndex(r => r.m.id === current), n = vis[E.clamp(i + dir, 0, vis.length - 1)];
    if (n) select(n.m.id, 'smooth');
  }
  function onScroll() {
    here = [secScroll.scrollTop / total, (secScroll.scrollTop + secScroll.clientHeight) / total];
    if (FS.cur === view) { FS.border(); document.getElementById('mg-pos').innerHTML = view.pos(); }
  }

  const view = {
    init(el) {
      root = el; el.classList.add('leadline');
      const threads = h('div', { class: 'threads ital' }, 'lines of sounding: ');
      [[null, 'all'], ['self', 'alone'], ['tobias', 'Tobias'], ['dervla', 'Dervla'], ['anselm', 'Anselm'], ['lucia', 'Lucía'], ['marina', 'Mariña'], ['gerald', 'Gerald'], ['kirsty', 'Kirsty'], ['agents', 'the three lights']].forEach(([f, t], i, a) => {
        const b = h('button', { class: 'lnk', text: t, onclick: () => { filter = f; applyFilter(); } }); if (f) b.dataset.f = f; threads.append(b, i < a.length - 1 ? ' · ' : ''); });
      const title = h('div', { class: 'll-title' }, h('div', { class: 'caps big', text: 'The Leadline' }), h('div', { class: 'ital', html: 'Surveyed by <span class="hand">I. Varley</span>, 2011–2026. Ninety-three casts. Not corrected from reports.' }), threads);
      secScroll = h('div', { class: 'scroll sec-scroll' }); secEl = s('svg', { class: 'll-sec' }); secScroll.append(secEl);
      page = h('div', { class: 'scroll lg-page' });
      el.append(secScroll, title, page);
      drawSection();
      secEl.addEventListener('click', e => { const g = e.target.closest('.ent'); if (g) select(g.dataset.id, false); });
      secScroll.addEventListener('scroll', () => requestAnimationFrame(onScroll), { passive: true });
    },
    show(arg) {
      const id = arg && A.get(arg) && A.typeOf(arg) === 'memory' ? arg : (current || 'h-2019-03-17');
      renderPage(id);
      requestAnimationFrame(() => { const r = rows.find(x => x.m.id === id); if (r) secScroll.scrollTop = r.y - secScroll.clientHeight * .42; onScroll(); });
    },
    title() { const m = current && A.get(current); return m ? `${A.formatDate(m.date)} — ${m.title}` : 'human memory'; },
    short() { const m = current && A.get(current); return m ? m.title : 'The Leadline'; },
    pos() { const top = Math.max(0, (secScroll.scrollTop - TOP + secScroll.clientHeight * .42) / PXY); return `line out: ${Math.floor(top)}<sub style="font-size:.7em">${Math.floor(top % 1 * 12) || ''}</sub> · ${2026 - Math.floor(top + .04)}`; },
    border() {
      const div = [0]; for (let f = 0; f <= 15; f++) div.push((TOP + f * PXY) / total); div.push(1);
      const labels = []; for (let f = 1; f <= 15; f += 2) labels.push({ at: (TOP + f * PXY) / total, text: String(f) });
      return { left: { div, labels, here } };
    },
    key(e) {
      if (e.target && (e.target.isContentEditable || e.target.tagName === 'INPUT') || e.ctrlKey || e.metaKey || e.altKey) return false;
      if (e.key === 'ArrowDown' || e.key === 'j') { stepSel(1); return true; }
      if (e.key === 'ArrowUp' || e.key === 'k') { stepSel(-1); return true; }
      return false;
    },
  };
  FS.view('human-memory', view);
})();

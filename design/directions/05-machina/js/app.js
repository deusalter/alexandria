/* app.js — the folio: routing between plates, the quadrant, the explanation, day and night, the clock that
   drives every self-moving part (and can be stopped). */
(function () {
  'use strict';
  const PE = window.PE, E = PE.E;
  const A = window.ALEXANDRIA;
  PE.A = A;
  PE.plates = {};
  PE.state = { plate: null, still: false, theme: 'day' };

  /* ---------- small tools ---------- */
  PE.esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  PE.md = (s) => PE.esc(s).replace(/\*([^*]+)\*/g, '<i>$1</i>');
  PE.plain = (s) => String(s).replace(/\*([^*]+)\*/g, '$1');
  PE.date = (iso) => A.formatDate(iso.slice(0, 10));
  PE.year = (iso) => +iso.slice(0, 4);
  PE.words = (n) => n.toLocaleString('en-GB');
  PE.AGENTS = ['claude', 'codex', 'antigravity'];
  PE.NAME = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', ines: 'Ines', human: 'Ines', book: 'The book' };
  PE.EMBLEM = { claude: 'the Prism', codex: 'the Linkage', antigravity: 'the Orrery' };
  PE.TINCT = { claude: 'azure', codex: 'or', antigravity: 'vert', ines: 'gules', human: 'gules' };
  PE.COLOR = { claude: 'var(--azure)', codex: 'var(--or)', antigravity: 'var(--vert)', ines: 'var(--gules)', human: 'var(--gules)', book: 'var(--ink)', correspondent: 'var(--ink)' };
  PE.agentOf = (id) => id.startsWith('cl-') ? 'claude' : id.startsWith('cx-') ? 'codex' : id.startsWith('ag-') ? 'antigravity' : null;
  /* the status of a claim, in the words of the disputation (Llull, Kircher): a claim is put as a question,
     leans probable or doubtful as evidence comes, and only she can prove or refute it */
  PE.STATUS = {
    'open': ['Q.', 'quaestio: put, not yet examined'], 'supported': ['Prob.', 'probabile: the evidence leans for it'], 'weakened': ['Dub.', 'dubium: the evidence leans against it'],
    'confirmed-by-human': ['Pbt.', 'probatum: she confirmed it'], 'rejected-by-human': ['Ref.', 'refutatum: she refused it'], 'abandoned': ['Retr.', 'retractatum: withdrawn by the agent'],
    'new': ['Q.', 'quaestio: put to her, unread'], 'kept': ['Pbt.', 'probatum: kept by her'], 'contested': ['Disp.', 'disputatum: contested by her'], 'dismissed': ['Ref.', 'refutatum: struck by her'],
  };
  PE.STATUS_WORD = { 'Q.': 'Quaestio', 'Prob.': 'Probabile', 'Dub.': 'Dubium', 'Pbt.': 'Probatum', 'Ref.': 'Refutatum', 'Retr.': 'Retractatum', 'Disp.': 'Disputatum' };
  /* Llull's alphabet: the nine letters of the Ars brevis (no J, no A: A is the whole) */
  PE.LLULL = 'BCDEFGHIK';
  PE.reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  PE.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  PE.raf = () => new Promise((r) => requestAnimationFrame(r));

  /* ---------- the clock: everything that moves by itself is registered here, and `.` stops it ---------- */
  const tickers = new Set();
  PE.tick = (fn) => { tickers.add(fn); return () => tickers.delete(fn); };
  function loop(t) { if (!PE.state.still) tickers.forEach((fn) => fn(t)); else tickers.forEach((fn) => fn.always && fn(t)); requestAnimationFrame(loop); }
  /* shared emblems: active while an agent is "working" */
  PE.makeEmblem = function (agent, size, opts) {
    const em = E.emblem(agent, size);
    em.active = !!(opts && opts.active);
    const off = PE.tick((t) => { if (!em.node.isConnected) { if (em.seen) off(); return; } em.seen = true; em.tick(t, em.active); });
    return em;
  };

  /* ---------- theme ---------- */
  PE.setTheme = function (th) {
    PE.state.theme = th; document.documentElement.dataset.theme = th;
    try { sessionStorage.setItem('pe-theme', th); } catch (e) { /* private mode */ }
    drawPressmark();
    PE.onTheme && PE.onTheme.forEach((fn) => fn(th));
  };
  PE.onTheme = [];
  PE.cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  /* ---------- routing ---------- */
  const ORDER = ['library', 'reader', 'studio', 'human-memory', 'agent-memory', 'discovery', 'graph'];
  const LETTER = { library: 'A', reader: 'B', studio: 'C', 'human-memory': 'D', 'agent-memory': 'E', discovery: 'F', graph: 'G' };
  const TITLE = { library: ['Library', 'the Theatre'], reader: ['Reader', 'the Leaf'], studio: ['Studio', 'the Fair Sheet'], 'human-memory': ['Her memory', 'the Loci'], 'agent-memory': ['Their memories', 'the Intelligences'], discovery: ['Discoveries', 'the Table'], graph: ['Graph', 'the Planisphere'] };
  PE.ORDER = ORDER; PE.LETTER = LETTER; PE.TITLE = TITLE;

  function parseHash() {
    const h = decodeURIComponent(location.hash.replace(/^#\/?/, '')) || 'library';
    const [name, ...rest] = h.split('/');
    return { name, args: rest };
  }
  let navToken = 0, busy = 0, pending = null;
  /* one change of plate at a time: a request made while a plate is still swinging waits, and only the last one is kept */
  PE.show = function (name, args, opts) {
    if (busy && performance.now() - busy < 1200) { pending = [name, args, opts]; return Promise.resolve(); }
    busy = performance.now();
    const done = () => { busy = 0; if (pending) { const p = pending; pending = null; PE.show(p[0], p[1], p[2]); } };
    const pr = show(name, args, opts);
    const t = setTimeout(done, PE.reduced() ? 220 : 640);
    pr.catch((e) => { clearTimeout(t); done(); throw e; });
    return pr;
  };
  async function show(name, args, opts) {
    args = args || []; opts = opts || {};
    let plate = name, mode = null;
    if (name === 'summon') { plate = args[0] === 'studio' ? 'studio' : 'reader'; mode = 'summon'; }
    if (!PE.plates[plate]) plate = 'library';
    const token = ++navToken;
    const prev = PE.state.plate;
    const el = document.getElementById('p-' + plate);
    const P = PE.plates[plate];
    if (!P.mounted) { P.mount(el); P.mounted = true; }
    let swing = 0;
    if (prev && prev !== plate) {
      const pe = document.getElementById('p-' + prev);
      PE.plates[prev].leave && PE.plates[prev].leave();
      const fwd = ORDER.indexOf(plate) > ORDER.indexOf(prev);
      if (opts.iris) {
        el.style.zIndex = 5; el.classList.add('on');
        el.animate([{ clipPath: `circle(0px at ${opts.iris[0]}px ${opts.iris[1]}px)` }, { clipPath: `circle(150vmax at ${opts.iris[0]}px ${opts.iris[1]}px)` }], { duration: PE.reduced() ? 1 : 820, easing: 'cubic-bezier(.5,0,.2,1)' })
          .finished.then(() => { el.style.zIndex = ''; pe.classList.remove('on'); });
      } else if (opts.flat) {
        /* something is being carried across: no turn, the old plate thins out under the carried thing */
        pe.classList.remove('on'); pe.classList.add('noturn'); setTimeout(() => pe.classList.remove('noturn'), 500);
        el.classList.remove('off-cw', 'off-ccw'); el.classList.add('on');
        el.animate([{ opacity: 0 }, { opacity: 0, offset: 0.45 }, { opacity: 1 }], { duration: 760, easing: 'ease-out' });
      } else {
        pe.classList.remove('on'); pe.classList.add(fwd ? 'off-cw' : 'off-ccw');
        setTimeout(() => pe.classList.remove('off-cw', 'off-ccw'), 650);
        el.classList.remove('off-cw', 'off-ccw'); el.classList.add('on');
        swing = PE.reduced() ? 0 : fwd ? -5 : 5;
      }
    } else el.classList.add('on');
    PE.state.plate = plate;
    document.body.classList.toggle('reading', plate === 'reader' || plate === 'studio');
    document.body.dataset.plate = plate;
    const want = '#' + [name].concat(args).join('/');
    if (location.hash !== want && !opts.keepHash) history.replaceState(null, '', want);
    drawQuadrantRest(); drawPressmark();
    /* the plate is laid flat and measured first; only then does it swing in about the corner pivot */
    const entered = P.enter(args, Object.assign({ mode, token }, opts));
    if (swing) {
      PE.turning = true;
      el.animate([{ transform: `rotate(${swing}deg)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 620, easing: 'cubic-bezier(.22,1.25,.36,1)' })
        .finished.then(() => { PE.turning = false; if (PE.state.plate === plate && P.resize) P.resize(); });
    }
    await entered;
  }
  PE.go = (hash, opts) => { const [name, ...args] = hash.replace(/^#/, '').split('/'); closeQuadrant(); return PE.show(name, args, opts); };

  /* open any corpus id where it lives */
  PE.open = function (id, opts) {
    const type = A.typeOf(id);
    if (type === 'block' || type === 'footnote') { const t = id.split(':')[0]; return PE.go(`reader/${t}/${id}`, opts); }
    if (type === 'text') return PE.go('reader/' + id, opts);
    if (type === 'annotation') { const a = A.get(id); if (a.textId) return PE.go(`reader/${a.textId}/${a.target}`, opts); return PE.go('library/' + a.workId, opts); }
    if (type === 'passage') return PE.go('library/' + A.get(id).workId, opts);
    if (type === 'work') { const w = A.get(id); if (w.anchorTexts && w.anchorTexts.length && opts && opts.read) return PE.go('reader/' + w.anchorTexts[0], opts); return PE.go('library/' + id, opts); }
    if (type === 'chapter') { return PE.go('studio/' + id, opts); }
    if (type === 'manuscript') return PE.go('studio/' + id + '/07', opts);
    if (type === 'memory') return PE.go('human-memory/' + id, opts);
    if (type === 'discovery') return PE.go('discovery/' + id, opts);
    if (type === 'motif') return PE.go('library/' + id, opts);
    if (type === 'summons') { const s = A.get(id); return PE.open(s.anchor.ref, opts); }
    const ag = PE.agentOf(id); if (ag) return PE.go(`agent-memory/${ag}/${id}`, opts);
    if (type === 'agent') return PE.go('agent-memory/' + id, opts);
    if (type === 'character') return PE.go('studio', opts);
  };

  /* a thing carried across a change of plate: fly a box from one rect to another */
  PE.fly = function (o) {
    const box = E.h('div', { class: 'carried ' + (o.cls || '') }, o.html || '');
    const a = o.from, layer = document.getElementById('carry');
    Object.assign(box.style, { left: a.left + 'px', top: a.top + 'px', width: a.width + 'px', height: a.height + 'px', transformOrigin: '50% 50%', transform: `rotate(${o.rot0 || 0}deg)` });
    if (o.style) Object.assign(box.style, o.style);
    layer.append(box);
    return new Promise((res) => {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const b = typeof o.to === 'function' ? o.to() : o.to;
        if (!b) { box.remove(); return res(); }
        const dur = PE.reduced() ? 1 : Math.min(880, o.ms || 700);
        box.style.transitionDuration = dur + 'ms, ' + Math.round(dur * 0.5) + 'ms';
        box.style.transitionDelay = '0ms, ' + Math.round(dur * 0.7) + 'ms';
        if (o.geom) { /* lines keep their weight: the box itself is resized, not magnified */
          box.style.transitionProperty = 'left, top, width, height, transform, opacity'; box.style.transitionDuration = Array(5).fill(dur + 'ms').join(', ') + ', ' + Math.round(dur * 0.5) + 'ms'; box.style.transitionDelay = '0ms, 0ms, 0ms, 0ms, 0ms, ' + Math.round(dur * 0.7) + 'ms';
          Object.assign(box.style, { left: b.left + 'px', top: b.top + 'px', width: b.width + 'px', height: b.height + 'px', transform: `rotate(${o.rot || 0}deg)` });
        } else box.style.transform = `translate(${(b.left + b.width / 2) - (a.left + a.width / 2)}px, ${(b.top + b.height / 2) - (a.top + a.height / 2)}px) rotate(${o.rot || 0}deg) scale(${b.width / a.width}, ${b.height / a.height})`;
        if (o.fade !== false) box.style.opacity = 0;
        setTimeout(() => { box.remove(); res(); }, dur * 1.25 + 60);
      }));
    });
  };

  /* ---------- the quadrant ---------- */
  const Q = { open: false, sel: 0, focus: 'scale', obj: 0 };
  const QA0 = -86, QA1 = -4, QSTEP = (QA1 - QA0) / 7;
  const qAngle = (i) => QA0 + QSTEP * (i + 0.5);
  let qsvg, qRest, qOpen, qAlidade, qRotor, qObjects, qVeil;

  function objectsFor(plate) {
    const L = [];
    if (plate === 'reader') A.texts.forEach((t) => L.push({ label: `${A.get(t.workId).short} — <i>${PE.esc(t.title)}</i>`, meta: t.label, go: 'reader/' + t.id }));
    if (plate === 'studio') {
      [['ms-unlit/07', 'complete'], ['ms-datum/03', 'complete'], ['ms-doubtful/01', 'complete'], ['ms-unlit/21', 'stalled'], ['ms-unlit/17', 'opening'], ['ms-datum/09', 'opening']].forEach(([id, m]) => {
        const c = A.get(id), ms = A.get(c.manuscriptId); L.push({ label: `<i>${PE.esc(ms.title)}</i>, ${c.n}. ${PE.esc(c.title)}`, meta: m, go: 'studio/' + id });
      });
    }
    if (plate === 'library') {
      A.works.filter((w) => w.status === 'reading' || w.status === 'rereading').sort((a, b) => b.lastOpened.localeCompare(a.lastOpened)).slice(0, 6)
        .forEach((w) => L.push({ label: `${PE.esc(w.short)} <span style="color:var(--soft)">· ${PE.esc(w.author)}</span>`, meta: PE.date(w.lastOpened), go: 'library/' + w.id }));
    }
    if (plate === 'human-memory') {
      ['h-2026-12-14', 'h-2026-11-08', 'h-2025-11-02', 'h-2019-03-17', 'h-2015-08-22', 'h-2013-01-13'].forEach((id) => { const m = A.get(id); L.push({ label: PE.esc(m.title), meta: PE.date(m.date), go: 'human-memory/' + id }); });
    }
    if (plate === 'agent-memory') A.agents.forEach((g) => L.push({ label: `${g.name} <span style="color:var(--soft)">· ${g.temperament.toLowerCase()}</span>`, meta: PE.EMBLEM[g.id], go: 'agent-memory/' + g.id }));
    if (plate === 'discovery') {
      A.discoveries.filter((d) => d.status === 'new').sort((a, b) => b.date.localeCompare(a.date)).concat([A.get('d-01'), A.get('d-05'), A.get('d-18')])
        .forEach((d) => L.push({ label: PE.esc(d.title), meta: PE.STATUS[d.status][0] + ' ' + PE.date(d.date), go: 'discovery/' + d.id }));
    }
    if (plate === 'graph') {
      L.push({ label: 'The whole plate', meta: '5,000', go: 'graph' }, { label: 'From <i>Moby-Dick</i>, ch. 42, ¶26', meta: 'fly', go: 'graph/t-moby-dick-42:26' }, { label: 'Ambient: no chrome, slow drift', meta: 'A', go: 'graph/ambient' });
    }
    return L;
  }

  function buildQuadrant() {
    const host = document.getElementById('quadrant');
    qsvg = E.el('svg', { viewBox: '0 0 560 560' });
    const cx = 0, cy = 560;
    /* at rest: a small limb with seven ticks and the plate's letter */
    qRest = E.el('g', { class: 'q-rest' });
    qsvg.append(qRest);
    /* open */
    qOpen = E.el('g', { class: 'q-open' });
    qOpen.append(E.el('path', { class: 'q-ground', d: `M0 560L0 150A410 410 0 0 1 410 560Z` }));
    qOpen.append(E.el('path', { class: 'ln', d: E.arc(cx, cy, 384, -90, 0) }), E.el('path', { class: 'hair', d: E.arc(cx, cy, 378, -90, 0) }),
      E.el('path', { class: 'hair', d: E.ticks(cx, cy, 384, -90, 0, 1, 5, 5, 10) }), E.el('path', { class: 'ln', d: E.arc(cx, cy, 124, -90, 0) }), E.el('path', { class: 'hair', d: E.arc(cx, cy, 118, -90, 0) }));
    // section-cut hatch along the two straight edges of the quadrant
    qOpen.append(E.el('path', { class: 'hx', d: E.radialHatch(cx, cy, 118, 124, -90, 0, 1.2) }));
    ORDER.forEach((p, i) => {
      const a0 = QA0 + QSTEP * i, a1 = a0 + QSTEP, am = qAngle(i);
      const g = E.el('g', { class: 'q-item', 'data-i': i });
      const sec = E.el('path', { class: 'q-sector', d: E.sector(cx, cy, 124, 378, a0, a1) });
      sec.addEventListener('click', () => { Q.sel = i; qRotor.to(i); Q.focus = 'scale'; engage(); });
      sec.addEventListener('mouseenter', () => { if (Q.sel !== i) { Q.sel = i; Q.obj = 0; qRotor.to(i); drawObjects(); markSel(); } });
      g.append(sec);
      const lab = E.el('g', { class: 'q-lab', 'pointer-events': 'none' });
      E.textRadial(lab, { cx, cy, r: 356, a: am, text: LETTER[p], cls: 'q-letter', anchor: 'end' });
      E.textRadial(lab, { cx, cy, r: 138, a: am - 1.5, text: TITLE[p][0], cls: 'lt q-name', anchor: 'start' });
      E.textRadial(lab, { cx, cy, r: 138, a: am + 2.4, text: TITLE[p][1], cls: 'lt it soft', anchor: 'start' });
      g.append(lab);
      if (i > 0) qOpen.append(E.el('path', { class: 'hair', d: `M${E.pt(cx, cy, 124, a0).map(E.f).join(' ')}L${E.pt(cx, cy, 378, a0).map(E.f).join(' ')}` }));
      qOpen.append(g);
    });
    E.textArc(qOpen, { cx, cy, r: 96, a0: -84, a1: -6, text: 'Paper Engine', cls: 'lt', style: 'font-size:12px;letter-spacing:.34em' });
    E.textArc(qOpen, { cx, cy, r: 72, a0: -84, a1: -6, text: 'Mon 14 Dec 2026', cls: 'rd' });
    qAlidade = E.el('g', { class: 'q-alidade' });
    qAlidade.append(E.el('path', { class: 'alidade', d: 'M0 560H398' }), E.el('path', { class: 'lead', d: 'M398 560c5 -4.5 9 -5.5 12 -5.5a5.5 5.5 0 0 1 0 11c-3 0 -7 -1 -12 -5.5Z' }), E.el('circle', { cx: 0, cy: 560, r: 5, class: 'lead' }));
    qOpen.append(qAlidade);
    qsvg.append(qOpen);
    host.append(qsvg);
    qRotor = E.Rotor({ steps: 7, wrap: false, pos: 0, onMove: (pos) => qAlidade.setAttribute('transform', `rotate(${E.f(QA0 + QSTEP * (pos + 0.5))} 0 560)`) });
    qRotor.jump(0);
    qObjects = E.h('div', { id: 'q-objects' }); qVeil = E.h('div', { id: 'q-veil' });
    host.after(qObjects); host.before(qVeil);
    qVeil.addEventListener('click', closeQuadrant);
    /* the closed quadrant is a real control: 56px, reachable by Tab, and it says once what Esc does */
    const btn = E.h('button', { id: 'q-btn', 'aria-label': 'Open the quadrant (Esc)', title: 'Esc · the quadrant' });
    btn.addEventListener('click', openQuadrant); host.before(btn);
    let seen = false; try { seen = sessionStorage.getItem('pe-qhint') === '1'; sessionStorage.setItem('pe-qhint', '1'); } catch (e) { /* ignore */ }
    const hint = E.h('p', { id: 'q-hint', class: seen ? '' : 'once' }, '<b>Esc</b> · the quadrant'); host.before(hint);
    qRest.addEventListener('click', openQuadrant);
    qsvg.addEventListener('wheel', (e) => { if (!Q.open) return; e.preventDefault(); const n = e.deltaY > 0 ? 1 : -1; Q.sel = Math.max(0, Math.min(6, Q.sel + n)); Q.obj = 0; qRotor.to(Q.sel); drawObjects(); markSel(); }, { passive: false });
  }
  function drawQuadrantRest() {
    if (!qRest) return;
    qRest.replaceChildren();
    const cx = 0, cy = 560, i = Math.max(0, ORDER.indexOf(PE.state.plate));
    qRest.append(E.el('rect', { x: 0, y: 470, width: 90, height: 90, fill: 'transparent' }));
    qRest.append(E.el('path', { class: 'hair rec ln', d: E.arc(cx, cy, 52, -90, 0) }));
    let d = ''; ORDER.forEach((p, k) => { const a = qAngle(k); const [x0, y0] = E.pt(cx, cy, 52, a), [x1, y1] = E.pt(cx, cy, k === i ? 62 : 57, a); d += `M${E.f(x0)} ${E.f(y0)}L${E.f(x1)} ${E.f(y1)}`; });
    qRest.append(E.el('path', { class: 'ln rec', d }));
    const a = qAngle(i); const [x1, y1] = E.pt(cx, cy, 66, a);
    qRest.append(E.el('path', { class: 'alidade', d: `M0 560L${E.f(x1)} ${E.f(y1)}`, 'stroke-width': 0.9 }));
    const t = E.el('text', { class: 'lt', x: 16, y: 546 }); t.textContent = LETTER[PE.state.plate] || ''; qRest.append(t);
  }
  function markSel() {
    qOpen.querySelectorAll('.q-item').forEach((g) => { g.classList.toggle('sel', +g.dataset.i === Q.sel); g.classList.toggle('here', ORDER[+g.dataset.i] === PE.state.plate); });
    qObjects.querySelectorAll('li').forEach((li, k) => li.classList.toggle('sel', Q.focus === 'objects' && k === Q.obj));
  }
  function drawObjects() {
    const p = ORDER[Q.sel], L = objectsFor(p);
    Q.objects = L;
    qObjects.innerHTML = `<p class="qo-sub">${LETTER[p]} · ${PE.esc(TITLE[p][0]).toUpperCase()}</p><h3 class="qo-head">${PE.esc(TITLE[p][1][0].toUpperCase() + TITLE[p][1].slice(1))}</h3><p class="qo-sub">${PE.esc(BLURB[p])}</p><ol></ol><p class="qo-keys">↑ ↓ turn the alidade · → into the list · ↵ engage<br>a b c… open the thing so lettered · Shift+A…G another plate · Esc back</p>`;
    const ol = qObjects.querySelector('ol');
    L.forEach((o, k) => { const li = E.h('li', null, `<span class="k">${String.fromCharCode(97 + k)}</span><span>${o.label}</span><span class="m">${PE.esc(o.meta || '')}</span>`); li.addEventListener('click', () => { PE.go(o.go); }); ol.append(li); });
  }
  const BLURB = {
    library: '89 books on one tier, two rings of her motifs beneath. Align two motifs; read what answers.',
    reader: 'One column. Her notes to the right, the engine’s keys to the left. The dials recede.',
    studio: 'The same leaf, hers, editable. Commits are states of the plate. The arca recombines only her own sentences.',
    'human-memory': 'Sixteen years laid out as places. In each place, the first words of what she set down there.',
    'agent-memory': 'Three wheels, three mechanisms. Every hypothesis is a quaestio until she proves or refutes it.',
    discovery: 'Thirty-eight motifs against themselves. A discovery is a clique of cells; an empty cell is a question.',
    graph: 'The archive as a star plate: angle is motif, radius is year. Solid lines are hers; pecked are theirs.',
  };
  function openQuadrant() {
    Q.open = true; Q.sel = Math.max(0, ORDER.indexOf(PE.state.plate)); Q.focus = 'scale'; Q.obj = 0;
    document.getElementById('quadrant').classList.add('open'); qVeil.classList.add('on');
    qRotor.jump(Q.sel); drawObjects(); markSel();
  }
  function closeQuadrant() { if (!Q.open) return; Q.open = false; document.getElementById('quadrant').classList.remove('open'); qVeil.classList.remove('on'); }
  function engage() { const p = ORDER[Q.sel]; if (Q.focus === 'objects' && Q.objects[Q.obj]) PE.go(Q.objects[Q.obj].go); else PE.go(p); }
  PE.quadrant = { open: openQuadrant, close: closeQuadrant, isOpen: () => Q.open };
  function quadrantKey(e) {
    const k = e.key;
    if (k === 'Escape') { closeQuadrant(); return true; }
    if (k === 'Enter') { engage(); return true; }
    if (Q.focus === 'scale') {
      if (k === 'ArrowDown' || k === 'ArrowUp') { Q.sel = Math.max(0, Math.min(6, Q.sel + (k === 'ArrowDown' ? 1 : -1))); Q.obj = 0; qRotor.to(Q.sel); drawObjects(); markSel(); return true; }
      if (k === 'ArrowRight' || k === 'Tab') { if (Q.objects.length) { Q.focus = 'objects'; markSel(); } return true; }
    } else {
      if (k === 'ArrowDown' || k === 'ArrowUp') { Q.obj = Math.max(0, Math.min(Q.objects.length - 1, Q.obj + (k === 'ArrowDown' ? 1 : -1))); markSel(); return true; }
      if (k === 'ArrowLeft' || k === 'Tab') { Q.focus = 'scale'; markSel(); return true; }
    }
    /* the letters printed beside the objects open them; capitals (Shift) turn the alidade to another plate */
    if (e.shiftKey && /^[A-G]$/.test(k)) { const i = k.charCodeAt(0) - 65; Q.sel = i; Q.obj = 0; Q.focus = 'scale'; qRotor.to(i); drawObjects(); markSel(); return true; }
    if (/^[a-z]$/.test(k) && !e.ctrlKey && !e.metaKey) { const i = k.charCodeAt(0) - 97; if (Q.objects[i]) { Q.focus = 'objects'; Q.obj = i; markSel(); setTimeout(engage, 140); } return true; }
    return true;
  }

  /* ---------- the explanation ---------- */
  function buildLegend() {
    const host = document.getElementById('legend');
    const sw = (who) => { const s = E.el('svg', { width: 38, height: 22, viewBox: '0 0 38 22' }); if (who !== 'book') s.append(E.tinctFill(who, 1, 1, 36, 20, who === 'codex' ? 4.4 : 3.6)); s.append(E.el('rect', { x: 0.5, y: 0.5, width: 37, height: 21, class: 'ln' })); return s.outerHTML; };
    const ln = (cls, col) => `<svg width="56" height="12" viewBox="0 0 56 12"><path d="M1 6H55" class="${cls}" style="stroke:${col || 'var(--ink)'}"/></svg>`;
    host.innerHTML = `<h2>Explanation of the signs</h2><p class="sub">TINCTURES AFTER PETRA SANCTA, 1638 · TERMS AFTER LLULL, ARS BREVIS, 1308, AND KIRCHER, ARS MAGNA SCIENDI, 1669</p>
    <table>
      <tr><td>${sw('book')}</td><td>The book<small>argent: plain paper · roman</small></td><td class="s">${ln('ln')}</td></tr>
      <tr><td>${sw('ines')}</td><td style="color:var(--gules)"><i>Ines</i><small>gules: the pale · italic, red rule</small></td><td class="s">${ln('ln', 'var(--gules)')}</td></tr>
      <tr><td>${sw('claude')}</td><td class="v-claude" style="font-size:13px">Claude<small>azure: level line · the Prism</small></td><td class="s">${ln('pk', 'var(--azure)')}</td></tr>
      <tr><td>${sw('codex')}</td><td class="v-codex" style="font-size:12.5px">Codex<small>or: dots · the Linkage</small></td><td class="s">${ln('pk', 'var(--or)')}</td></tr>
      <tr><td>${sw('antigravity')}</td><td class="v-antigravity" style="font-size:13px">Antigravity<small>vert: the diagonal · the Orrery</small></td><td class="s">${ln('pk', 'var(--vert)')}</td></tr>
    </table>
    <p class="rule"><b>A solid line</b> was asserted by a book or by her. <b>A pecked line</b> was inferred by an agent. Anything that moves without her hand is the instrument idling, never a relation, and <span class="mono" style="font-size:11px">.</span> stops it.</p>
    <p class="keys"><b>Q.</b> quaestio, put · <b>Prob.</b> probabile · <b>Dub.</b> dubium · <b>Disp.</b> disputatum · <b style="color:var(--gules)">Pbt.</b> probatum, by her · <b>Ref.</b> refutatum · <b>Retr.</b> retractatum<br>
    <b>Esc</b> quadrant · <b>Shift+A…G</b> leap to a plate · <b>N</b> day/night · <b>?</b> this key · <b>.</b> still<br><span id="legend-local"></span></p>`;
  }
  PE.legend = { toggle: (on) => document.getElementById('legend').classList.toggle('on', on), local: (html) => { const n = document.getElementById('legend-local'); if (n) n.innerHTML = html; } };

  function drawPressmark() {
    const host = document.getElementById('pressmark'); if (!host) return;
    const p = PE.state.plate; if (!p) return;
    const night = PE.state.theme === 'night';
    const sun = `<svg width="13" height="13" viewBox="-7 -7 14 14"><circle r="5.2" class="ln" style="stroke:currentColor"/>${night ? '' : '<path d="M-5 -1.5H5M-5 1.5H5M-3.6 -3.8H3.6M-3.6 3.8H3.6" class="hx" style="stroke:currentColor"/>'}</svg>`;
    host.innerHTML = `<span>PLATE ${LETTER[p]} · ${TITLE[p][1].toUpperCase()}</span><button data-act="theme" title="N">${sun}${night ? 'WHITE-LINE' : 'PRINTED'}</button><button data-act="legend" title="?">? KEY</button><span>${PE.state.still ? 'STILLED' : ''}</span>`;
    host.querySelector('[data-act=theme]').onclick = () => PE.setTheme(night ? 'day' : 'night');
    host.querySelector('[data-act=legend]').onclick = () => PE.legend.toggle();
  }

  /* ---------- keyboard ---------- */
  function isTyping(e) { const t = e.target; return t && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName)); }
  function onKey(e) {
    if (Q.open) { if (quadrantKey(e)) e.preventDefault(); return; }
    const P = PE.plates[PE.state.plate];
    if (P && P.key && P.key(e) === true) { e.preventDefault(); return; }
    if (isTyping(e)) { if (e.key === 'Escape') { e.target.blur(); e.preventDefault(); } return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') { if (document.getElementById('legend').classList.contains('on')) PE.legend.toggle(false); else if (document.body.classList.contains('ambient')) document.body.classList.remove('ambient'); else openQuadrant(); e.preventDefault(); return; }
    if (e.key === '?') { PE.legend.toggle(); e.preventDefault(); return; }
    if (e.key === 'n' || e.key === 'N' && !e.shiftKey) { PE.setTheme(PE.state.theme === 'night' ? 'day' : 'night'); return; }
    if (e.key === '.') { PE.state.still = !PE.state.still; drawPressmark(); return; }
    if (e.shiftKey && /^[A-G]$/.test(e.key)) { const p = ORDER[e.key.charCodeAt(0) - 65]; if (p === 'graph' && P && P.toGraph) return P.toGraph(); PE.go(p); e.preventDefault(); }
  }

  function resize() {
    const s = Math.min(innerWidth / 1600, innerHeight / 1000);
    document.documentElement.style.setProperty('--fs', s.toFixed(4));
    PE.fs = s;
    const P = PE.plates[PE.state.plate]; P && P.resize && P.resize();
  }
  /* client point -> field (1600x1000) coordinates */
  PE.toField = (field, x, y) => { const r = field.getBoundingClientRect(); return [(x - r.left) / r.width * 1600, (y - r.top) / r.height * 1000]; };

  PE.boot = async function () {
    let th = 'day'; try { th = sessionStorage.getItem('pe-theme') || 'day'; } catch (e) { /* ignore */ }
    const q = new URLSearchParams(location.search); if (q.get('theme')) th = q.get('theme');
    PE.state.theme = th; document.documentElement.dataset.theme = th;
    buildQuadrant(); buildLegend(); resize();
    addEventListener('resize', resize);
    addEventListener('keydown', onKey);
    addEventListener('hashchange', () => { const r = parseHash(); closeQuadrant(); PE.show(r.name, r.args, { keepHash: true }); });
    let stirT = 0; addEventListener('mousemove', (e) => { if (e.clientY > innerHeight - 60 && e.clientX > innerWidth - 420) { document.body.classList.add('stirred'); clearTimeout(stirT); stirT = setTimeout(() => document.body.classList.remove('stirred'), 1600); } });
    try {
      await Promise.all(['430 21.5px Junicode', 'italic 430 21.5px Junicode', '400 14px "IBM Plex Sans"', 'italic 400 14px "IBM Plex Sans"', '400 12px "IBM Plex Mono"'].map((f) => document.fonts.load(f)));
    } catch (e) { /* fonts are local; carry on */ }
    requestAnimationFrame(loop);
    const r = parseHash();
    const shown = PE.show(r.name, r.args, { keepHash: true });
    await PE.raf(); await PE.raf();
    document.body.classList.remove('booting');
    await shown;
  };
})();

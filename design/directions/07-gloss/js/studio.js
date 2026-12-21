// studio.js — her manuscript at the centre. It is ragged because it is not set: nobody has
// printed these words yet. Ring I is her own journal about the chapter and travels with the
// text; ring II is the agents, keyed by paragraph, standing still; ring III is the repository,
// set as an apparatus criticus. While she types, every ring falls silent.
(function () {
  'use strict';
  const { A, el } = App;
  const store = {};
  let S = null, stage = null, idle = 0;

  const html = (t) => App.esc(t).replace(/\*([^*]+)\*/g, '<em>$1</em>');
  const plain = (p) => p.textContent;
  const words = (t) => (t.trim().match(/\S+/g) || []).length;

  // which paragraph does a piece of writing about this chapter belong beside?
  function nearestPara(text, paras) {
    if (/^(Chapter|Blank →)|retitled/i.test(text)) return -1;
    const m = /“([^”]{8,})”/.exec(text);
    if (m) { const i = paras.findIndex(p => p.includes(m[1].replace(/[.,;]$/, ''))); if (i >= 0) return i; }
    const df = {};
    const tok = (s) => [...new Set((s.toLowerCase().match(/[a-z]{5,}/g) || []))];
    paras.forEach(p => tok(p).forEach(w => { df[w] = (df[w] || 0) + 1; }));
    const q = tok(text);
    let best = -1, bs = 0;
    paras.forEach((p, i) => {
      const set = new Set(tok(p));
      let sc = 0;
      q.forEach(w => { if (set.has(w)) sc += 1 / df[w]; });
      if (sc > bs) { bs = sc; best = i; }
    });
    return bs >= 0.9 ? best : -1;
  }

  function load(id) {
    if (store[id]) return store[id];
    const ch = A.get(id), ms = A.get(ch.manuscriptId);
    const paras = (ch.text || ch.opening || [ch.summary]).slice();
    const st = { id, paras, notes: [], glosses: [], full: !!ch.text, nid: 0 };
    // ring I: what she has written about this chapter, elsewhere
    A.backlinks(id).forEach(b => {
      const it = A.get(b.from);
      if (A.typeOf(b.from) === 'memory' && it.voice === 'human' && !it.turns) {
        st.notes.push({ id: it.id, date: it.date, title: it.title, text: it.text[0].split(/(?<=[.?!])\s+/).slice(0, 2).join(' '), para: nearestPara(it.title + ' ' + it.text.join(' '), paras), ref: it.id });
      }
    });
    st.notes.sort((a, b) => (a.para - b.para) || a.date.localeCompare(b.date));
    // ring II: residues of summons here, and the agents' readings of the chapter
    const covered = new Set();
    A.summons.forEach(s => {
      if (s.anchor.ref !== id) return;
      const pi = paras.findIndex(p => p.includes(s.anchor.quote));
      st.glosses.push({ id: s.id, agent: s.agent, para: pi, lemma: App.lemma(s.anchor.quote), text: s.residue.gloss.replace(/\s+—\s+[\w ]+$/, ''), date: s.date, mem: s.residue.memory[0], kind: 'residue' });
      s.residue.memory.forEach(m => covered.add(m));
    });
    A.agents.forEach(ag => ag.memory.interpretations.forEach(it => {
      if (it.target !== id || covered.has(it.id)) return;
      st.glosses.push({ id: it.id, agent: ag.id, para: nearestPara(it.title + '. ' + it.text, paras), title: it.title, text: it.text, date: it.date, conf: it.confidence, mem: it.id, kind: 'interp' });
    }));
    st.glosses.sort((a, b) => a.para - b.para);
    return (store[id] = st);
  }

  function enter(args, stg) {
    stage = stg;
    let id = args.length >= 2 ? args[0] + '/' + args[1] : 'ms-unlit/07';
    if (!A.get(id) || A.typeOf(id) !== 'chapter') id = 'ms-unlit/07';
    const st = load(id);
    const ch = A.get(id), ms = A.get(ch.manuscriptId);
    S = { st, ch, ms, live: null, g: Page.geo(), cur: -1 };
    const g = S.g, U = App.U;

    // the galley: island + ring I, one scroll
    const gal = el('div', 'galley');
    gal.style.left = g.r1LX + 'px'; gal.style.width = (g.r1RX + g.r1W - g.r1LX) + 'px';
    gal.style.top = g.islY + 'px'; gal.style.height = (g.islH - App.U(14)) + 'px';
    const inner = el('div', 'galley-in');
    const head = el('div', 'ms-head', '<div class="n">' + App.esc(ms.title) + ' · ' + App.roman(ch.n) + '</div><div class="t">' + App.esc(ch.title) + '</div>');
    head.style.marginLeft = (g.islX - g.r1LX) + 'px'; head.style.width = g.islW + 'px';
    const text = el('div', 'ms f-handtx');
    text.contentEditable = 'true'; text.spellcheck = false;
    text.style.marginLeft = (g.islX - g.r1LX) + 'px'; text.style.width = g.islW + 'px';
    text.innerHTML = st.paras.map(p => '<p>' + html(p) + '</p>').join('');
    inner.appendChild(head); inner.appendChild(text);
    if (!st.full) {
      const more = el('div', 'ms-more f-app', ch.words > 300 ? '[ the corpus carries only the opening of this chapter — ' + ch.words.toLocaleString() + ' words stand in ' + App.esc(ms.repo.name) + ' @ ' + ms.repo.head + ' ]' : '[ ' + ch.words + ' words. ' + App.esc(ch.status) + ', last touched ' + App.date(ch.lastEdited) + ' ]');
      more.style.marginLeft = (g.islX - g.r1LX) + 'px'; more.style.width = g.islW + 'px';
      inner.appendChild(more);
    }
    const r1 = el('div', 'ringI r1host'); inner.appendChild(r1);
    const gut = el('div', 'ringIII gutter'); inner.appendChild(gut);
    gal.appendChild(inner);
    stage.appendChild(gal);
    stage.appendChild(el('div', 'ringII r2host'));
    stage.appendChild(el('div', 'ringIII r3host'));
    S.text = text; S.gal = gal; S.inner = inner;
    const redirect = () => setTimeout(() => { if (S && S.live && S.live.phase !== 'composing' && !S.live.reasoning) Summon.direct(S.live); }, 0);
    text.addEventListener('focus', redirect); text.addEventListener('blur', redirect);
    try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch (e) { /* older engines */ }
    const dw = el('span', 'f-handtx', '—'); dw.style.cssText = 'position:absolute;visibility:hidden;white-space:pre'; document.body.appendChild(dw);
    text.style.setProperty('--dash', dw.getBoundingClientRect().width.toFixed(2) + 'px'); dw.remove();
    dress();
    paintNotes(); paintGlosses(); paintApparatus();
    furniture();
    direct();

    text.addEventListener('input', () => {
      P().forEach((p, i) => { if (i > 0 && p.classList.contains('first')) p.classList.remove('first'); });
      document.getElementById('sheet').classList.add('typing');
      clearTimeout(idle);
      idle = setTimeout(() => { document.getElementById('sheet').classList.remove('typing'); dress(); paintNotes(); furniture(); }, 2200);
      furniture();
    });
    text.addEventListener('keydown', (e) => {
      if (e.key === '@' && !e.ctrlKey) { e.preventDefault(); e.stopPropagation(); summonHere(); }
      else if (e.key === 'Escape') { text.blur(); wake(); e.preventDefault(); e.stopPropagation(); }
    });
    stage.addEventListener('mousemove', wake);
    document.addEventListener('selectionchange', onSel);
    stage.onmouseover = (e) => { const b = e.target.closest('.gl, .nt'); hover(b ? b.dataset.id : null); };
    stage.onclick = (e) => {
      if (e.target.closest('[data-ref]') || e.target.closest('.ms') || e.target.closest('.composer')) return;
      const b = e.target.closest('.gl, .nt');
      if (!b) return;
      const gl = S.st.glosses.find(x => x.id === b.dataset.id);
      if (gl && gl.mem && !gl.live) { App.evert(b, App.hrefOf(gl.mem)); return; }
      const nt = S.st.notes.find(x => x.id === b.dataset.id);
      if (nt && nt.ref) App.go(App.hrefOf(nt.ref), b.querySelector('.ln'));
    };
    App.arrive(text);
    if (args[2] === 'summon') setTimeout(() => demo(), 300);
  }
  function wake() { if (!S) return; clearTimeout(idle); document.getElementById('sheet').classList.remove('typing'); }

  const P = () => [...S.text.children].filter(n => n.tagName === 'P');
  // paragraph furniture: hanging dialogue dashes, the author's bracketed notes, section numbers
  function dress() {
    const ps = P();
    S.st.paras = ps.map(plain);
    ps.forEach((p, i) => {
      const t = p.textContent;
      p.classList.toggle('dlg', /^[—–]/.test(t));
      p.classList.toggle('self', /^\[/.test(t));
      p.classList.toggle('first', i === 0);
    });
    const gut = S.inner.querySelector('.gutter');
    gut.innerHTML = '';
    const g = S.g, U = App.U, x0 = g.islX - g.r1LX;
    ps.forEach((p, i) => {
      const n = el('div', 'secno', String(i + 1));
      n.style.left = (x0 - U(44)) + 'px'; n.style.top = (S.text.offsetTop + p.offsetTop + U(1)) + 'px';
      gut.appendChild(n);
      const gs = S.st.glosses.filter(x => x.para === i);
      gs.forEach((x, k) => {
        const m = el('div', 'pmark mk-' + App.V[x.agent].k, '¶');
        m.dataset.mk = x.id;
        m.style.left = (x0 + g.islW + U(8) + k * U(10)) + 'px'; m.style.top = (S.text.offsetTop + p.offsetTop) + 'px';
        gut.appendChild(m);
      });
    });
  }
  const paraTop = (i) => { const ps = P(); const p = ps[Math.max(0, Math.min(ps.length - 1, i))]; return p ? S.text.offsetTop + p.offsetTop : 0; };

  // ring I — her journal about this chapter, travelling beside the paragraphs it is about
  function paintNotes() {
    const g = S.g, U = App.U;
    const r1 = S.inner.querySelector('.r1host');
    r1.querySelectorAll('.nt').forEach(e => e.remove());
    const x0 = g.islX - g.r1LX;
    const sides = { L: [], R: [] };
    const bl = App.baseline('f-handtx') - App.baseline('f-hand');
    S.st.notes.forEach((n, i) => {
      const paras = Page.noteParas({ id: n.id, lemma: n.title ? null : n.lemma, text: n.text, date: n.date, more: n.more });
      if (n.title) paras[0].runs.unshift({ t: n.title + '. ', c: 'rm ttl-h' });
      const item = { id: n.id, cls: 'nt', anchorY: (n.para < 0 ? U(6) : paraTop(n.para) + bl), paras, note: n };
      sides[n.side || (i % 2 ? 'L' : 'R')].push(item);
    });
    ['L', 'R'].forEach(k => sides[k].sort((a, b) => a.anchorY - b.anchorY));
    const col = (x) => ({ x, w: g.r1W - U(14), top: 0, bottom: 1e6, lead: g.hl, base: 'f-hand', mode: 'greedy', align: 'left', hyphenate: false, gap: U(14) });
    Page.stack(r1, sides.L, col(U(14)));
    Page.stack(r1, sides.R, col(x0 + g.islW + g.gut1 + U(14)));
    S.noteItems = sides.L.concat(sides.R);
    if (S.openSide) { const q = S.noteItems.find(n => S.live && n.id === S.live.gl.ann); if (q && q.box) q.box.classList.add('asking'); Page.waiting(S.inner, S.openSide); }
  }

  // ring II — the agents: they stand still, each in its place, keyed to her paragraphs
  function paintGlosses() {
    const g = S.g, U = App.U;
    const r2 = stage.querySelector('.r2host');
    r2.querySelectorAll('.gl').forEach(e => e.remove());
    const here = { claude: [], codex: [], antigravity: [] };
    S.st.glosses.forEach(x => {
      const v = App.V[x.agent];
      const paras = Page.glossParas({ id: x.id, agent: x.agent, num: x.para >= 0 ? '¶' + (x.para + 1) : '§', lemma: x.lemma, title: x.title, text: x.text, contested: x.contested,
        tail: x.live ? null : Page.glossTail({ date: x.date, conf: x.conf, mem: x.kind === 'residue' ? x.mem : null }) });
      if (x.cursor) paras[paras.length - 1].runs.push({ t: ' ', c: 'cursor', atom: true });
      here[x.agent].push({ id: x.id, cls: 'gl gl-' + v.k + (x.live ? ' live' : ''), paras, live: !!x.live, data: { agent: x.agent, para: x.para } });
    });
    // an open answer takes ring I and ring II on its side, level with her question
    const open = S.live && S.live.gl && (S.live.gl.agent === 'claude' || S.live.gl.agent === 'codex') ? S.live.gl : null;
    S.inner.querySelectorAll('.nt.waiting, .nt.asking').forEach(n => n.classList.remove('waiting', 'asking'));
    S.openSide = open ? (open.agent === 'claude' ? 'L' : 'R') : null;
    if (open) {
      const it = here[open.agent].find(i => i.id === open.id);
      here[open.agent] = [];
      if (it) {
        const q = (S.noteItems || []).find(n => n.id === open.ann);
        if (q && q.box) q.box.classList.add('asking');
        const qb = q && q.box && q.box.lastChild ? q.box.lastChild.getBoundingClientRect().bottom + U(14) : g.islY + U(8);
        if (open.reserve) it.reserve = Page.glossParas({ id: open.id, agent: open.agent, num: open.para >= 0 ? '¶' + (open.para + 1) : '§', lemma: open.lemma, text: open.reserve });
        Page.openAnswer(r2, it, open.agent === 'claude' ? 'L' : 'R', g, Math.max(g.islY + U(8), qb), S.inner);
      }
    }
    const cEnd = Page.stack(r2, here.claude, { x: g.r2LX + U(26), w: g.r2LW - U(26), top: g.islY + U(8), bottom: g.colBot, lead: g.rl, base: 'f-cl', gap: U(20) });
    const xEnd = Page.stack(r2, here.codex, { x: g.r2RX + U(26), w: g.r2RW - U(26), top: g.islY + U(8), bottom: g.colBot, lead: g.rl, base: 'f-cx', gap: U(20), mode: 'greedy', align: 'left', hyphenate: false });
    // Antigravity floats above: the eyebrow, in three columns
    if (here.antigravity.length) {
      const live = here.antigravity.some(i => i.live);
      const slots = Page.bandSlots(g.browX + U(26), g.top, g.browW - U(26), 3, Math.round(g.browH / g.rl), g.rl, U(40));
      const ends = { L: here.claude.length || (open && open.agent === 'claude') ? cEnd : g.islY, R: here.codex.length || (open && open.agent === 'codex') ? xEnd : g.islY };
      const side = open ? (open.agent === 'claude' ? 'R' : 'L') : ends.L <= ends.R ? 'L' : 'R';
      const cx = side === 'L' ? g.r2LX + U(26) : g.r2RX + U(26), cw = (side === 'L' ? g.r2LW : g.r2RW) - U(26);
      for (let y = Math.max(ends[side] + U(18), g.islY + U(8)); y + g.rl <= g.colBot; y += g.rl) slots.push({ x: cx, y, w: cw });
      const lines = Typeset.flow([].concat(...here.antigravity.map(i => i.paras)), slots, live ? { base: 'f-ag', mode: 'greedy', align: 'left', hyphenate: false } : { base: 'f-ag', tol: 3, hyphenPenalty: 30 });
      const box = el('div', 'gl gl-ag' + (live ? ' live' : ''));
      box.dataset.id = here.antigravity[0].id; box.dataset.agent = 'antigravity'; box.dataset.para = here.antigravity[0].data.para;
      Typeset.paint(box, lines, { fontSize: App.fs('f-ag'), protrude: !live });
      r2.appendChild(box);
    }
    Typeset.justify(r2);
  }

  // ring III — the repository as an apparatus criticus
  function paintApparatus() {
    const g = S.g, U = App.U, ms = S.ms, ch = S.ch;
    const r3 = stage.querySelector('.r3host');
    r3.innerHTML = '';
    const tag = 'ch' + ch.n;
    const re = new RegExp('(^|\\W)(ch\\.? ?0?' + ch.n + '|' + (ch.n === 7 ? 'seven' : '§§') + ')(\\W|$)', 'i');
    let cs = ms.repo.recentCommits.filter(c => re.test(c.message));
    if (cs.length < 2) cs = ms.repo.recentCommits.slice(0, 4);
    const paras = cs.map(c => ({
      runs: [{ t: App.date(c.date) + '  ', c: 'num pale', nohy: true }].concat(App.runs(c.message.replace(/->/g, '→'), 'human', { c: 'q-h', noquote: true })),
      hang: { t: c.hash, c: 'hash' }, align: 'left'
    }));
    const box = el('div', 'app');
    const hw = U(60), gutter = U(36), cw = (g.islW - gutter) / 2;
    const slots = [];
    for (let c = 0; c < 2; c++) for (let i = 0; i < g.appLines; i++) slots.push({ x: g.islX + hw + c * (cw + gutter), y: g.appY + i * g.rl, w: cw - hw });
    const lines = Typeset.flow(paras, slots, { base: 'f-app', mode: 'greedy', align: 'left', hyphenate: false });
    Typeset.paint(box, lines, { protrude: false });
    r3.appendChild(box);
    S.collation = cs;
  }

  function furniture() {
    const ms = S.ms, ch = S.ch;
    const part = ms.parts.find(p => p.n === ch.part);
    App.head('<b data-ref="' + ms.id + '" data-href="#library/' + ms.id + '">' + App.esc(ms.title) + '</b> &nbsp;·&nbsp; ' + (part ? 'Part ' + App.roman(part.n).toUpperCase() + ', ' + App.esc(part.title) : App.esc(ms.kind)),
      '<span class="sc">' + App.roman(ch.n) + '</span> &nbsp; ' + App.esc(ch.title));
    const n = S.st.paras.reduce((a, p) => a + words(p), 0);
    App.foot(App.esc(ms.repo.name) + ' @ ' + ms.repo.head + ' · ' + App.esc(ms.repo.branch) + ' · ' + App.esc(ch.status), n.toLocaleString() + ' words' + (S.cur >= 0 ? ' · ¶ ' + (S.cur + 1) + ' / ' + S.st.paras.length : ''));
  }
  function direct() {
    if (S.live) { Summon.direct(S.live); return; }
    App.direct([
      { t: 'write' }, { k: '@', t: 'summon at the caret', fn: () => summonHere() }, { k: 'Esc', t: 'leave the text' },
      { k: 'Alt ← →', t: 'chapter' }, { k: '0–5', t: 'rings' }, { k: 'N', t: App.night ? 'day' : 'night', fn: () => App.setNight(!App.night) }
    ]);
  }

  function caretPara() {
    const s = getSelection();
    if (!s || !s.rangeCount) return -1;
    let n = s.anchorNode;
    if (!n || !S.text.contains(n)) return -1;
    while (n && n.parentNode !== S.text) n = n.parentNode;
    return n ? P().indexOf(n) : -1;
  }
  function onSel() {
    if (!S) return;
    const i = caretPara();
    if (i === S.cur) return;
    S.cur = i;
    furniture();
    if (document.getElementById('sheet').classList.contains('composing')) return;
    if (i >= 0 && S.st.glosses.some(x => x.para === i)) Page.focus(stage, '.gl[data-para="' + i + '"], .nt');
    else Page.focus(stage, null);
  }
  let hov = null;
  function hover(id) {
    if (id === hov) return; hov = id;
    stage.querySelectorAll('.ms p.lit').forEach(p => p.classList.remove('lit', 'lit-cl', 'lit-cx', 'lit-ag', 'lit-h'));
    if (!id) { onSel(); S.cur = -2; return; }
    const gl = S.st.glosses.find(x => x.id === id), nt = S.st.notes.find(x => x.id === id);
    const pi = gl ? gl.para : nt ? nt.para : -1;
    Page.focus(stage, '[data-id="' + id + '"]');
    if (pi >= 0) { const p = P()[pi]; if (p) p.classList.add('lit', 'lit-' + (gl ? App.V[gl.agent].k : 'h')); }
  }

  // @ at the caret: the question is written beside the paragraph, in ring I
  function summonHere(seed) {
    let pi = caretPara();
    if (pi < 0) pi = Math.max(0, S.cur);
    const g = S.g, U = App.U, x0 = g.islX - g.r1LX;
    const sel = getSelection();
    const quote = sel && !sel.isCollapsed && S.text.contains(sel.anchorNode) ? sel.toString().trim() : '';
    const p = P()[pi];
    const lemma = App.lemma(quote || p.textContent.split(/(?<=[.?!])\s/)[0], 4);
    wake();
    const taken = S.noteItems.filter(i => i.box && i.note.side !== 'L' && parseFloat(i.box.querySelector('.ln').style.left) > x0);
    Page.focus(stage, '.none');
    Page.composer(S.inner.querySelector('.r1host'), {
      x: x0 + g.islW + g.gut1 + U(14), y: S.text.offsetTop + p.offsetTop + U(8), w: g.r1W - U(14), seed: seed != null ? seed : '@',
      onDone: (txt, ag) => {
        Page.focus(stage, null);
        if (!txt) { direct(); S.text.focus(); return; }
        const note = { id: 'sn-' + (++S.st.nid), date: A.meta.today, lemma, text: txt, para: pi, side: 'R' };
        S.st.notes.push(note);
        paintNotes();
        if (ag) Summon.begin(api, { agent: ag, bid: S.st.id, start: 0, end: 0, quote: quote || lemma, prompt: txt, ann: note, para: pi });
        else direct();
      }
    });
  }
  // #studio/ms-unlit/07/summon — s-07 replayed without hands
  function demo() {
    const s = A.summons.find(x => x.surface === 'studio' && x.anchor.ref === S.st.id && S.st.paras.some(p => p.includes(x.anchor.quote))) || A.get('s-07');
    const pi = Math.max(0, S.st.paras.findIndex(p => p.includes(s.anchor.quote)));
    S.st.glosses = S.st.glosses.filter(x => x.id !== s.id && !x.replay);
    S.st.notes = S.st.notes.filter(x => !x.replay);
    const note = { id: 'sn-replay', replay: true, date: s.date, lemma: App.lemma(s.anchor.quote, 4), text: s.prompt, para: pi, side: 'R' };
    S.st.notes.push(note);
    const p = P()[pi];
    S.gal.scrollTop = Math.max(0, S.text.offsetTop + p.offsetTop - S.gal.clientHeight * 0.35);
    paintNotes();
    Summon.begin(api, { agent: s.agent, bid: S.st.id, start: 0, end: 0, quote: s.anchor.quote, prompt: s.prompt, ann: note, para: pi, auto: true, speed: 1.6, replay: true, date: s.date, script: { response: s.response, followups: s.followups, residue: s.residue, from: s.id } });
  }

  const api = {
    get S() { return S; },
    addGloss: (gl) => { gl.para = S.live ? S.live.o.para : gl.para; S.st.glosses.push(gl); },
    removeGloss: (id) => { S.st.glosses = S.st.glosses.filter(x => x.id !== id); },
    remake: () => { S.st.glosses.forEach(x => { if (x.para == null && S.live) x.para = S.live.o.para; }); dress(); paintGlosses(); direct(); },
    remakeKeep: () => { dress(); paintNotes(); paintGlosses(); direct(); },
    repaintGlosses: () => paintGlosses(), repaintNotes: () => paintNotes(),
    direct, stage: () => stage, inText: () => !!S && document.activeElement === S.text
  };

  function key(e, typing) {
    if (e.altKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      const chs = S.ms.chapters, i = chs.findIndex(c => c.id === S.ch.id);
      const n = chs[i + (e.key === 'ArrowRight' ? 1 : -1)];
      if (n) App.go('#studio/' + n.id);
      return true;
    }
    // in her manuscript a bare letter is always a letter; the answer's verbs need Alt there
    if (typing && e.altKey && S.live && Summon.key(S.live, e)) return true;
    if (typing) return false;
    if (S.live && Summon.key(S.live, e)) return true;
    if (e.key === '@') { summonHere(); return true; }
    if (e.key === 'Enter') { S.text.focus(); return true; }
    return false;
  }
  function leave() {
    if (S && S.live) Summon.finish(S.live);
    Summon.stop();
    document.removeEventListener('selectionchange', onSel);
    clearTimeout(idle);
    document.getElementById('sheet').classList.remove('typing', 'composing');
    S = null;
  }
  App.surfaces.studio = { enter, key, leave };
})();

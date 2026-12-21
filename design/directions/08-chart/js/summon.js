/* summon.js — showing a light.
   One component, used in the Plan, the Fair Sheet and the Leadline. It is a log in a margin, never a chat.
   states: asking → watching → reporting → reported → charted | contested | struck                                  */
(function () {
  'use strict';
  const A = FS.A, { h } = E;
  const UNIT = 95;                                         // ms per unit of a light's character while it reports
  const WORDS = { claude: 3, codex: 5, antigravity: 9 };   // words per lit unit (so the three run at a like pace)
  const TODAY = A.meta.today;

  const STOP = new Set(('the of and a to in is it that was he for as with his on be at by i this had not are but from or have an they which one you were her all she there would their we him been has when who will more no if out so said what up its about into than them can only other new some could time these two may then do first any my now such like our over man me even most made after also did many before must through back years where much your way well down should because each just those people how too little state good very make world still own see men work long get here between both life being under never day same another know while last might us great old year off come since against go came right used take three').split(' '));

  // ── which script answers a summons made by hand ───────────────────────────
  function words(t) { return (t.toLowerCase().match(/[a-zà-ÿ’'-]+/g) || []).map(w => w.replace(/^['’-]+|['’-]+$/g, '')).filter(Boolean); }
  function countIn(text, w) { const re = new RegExp('(^|[^a-zà-ÿ])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![a-zà-ÿ])', 'gi'); return (text.match(re) || []).length; }

  function concordance(ref, quote) {
    const ws = words(quote).filter(w => w.length > 3 && !STOP.has(w));
    const w = ws.sort((a, b) => b.length - a.length)[0] || words(quote)[0] || 'white';
    const here = A.entry(ref), par = FS.parent(ref), text = here.type === 'chapter' ? here.item : (par && par.blocks ? par : null);
    let inThis = 0, first = null, blocksHit = 0;
    if (text && text.blocks) text.blocks.forEach(b => { const c = countIn(A.textOf(b.id), w); if (c) { inThis += c; blocksHit++; if (!first) first = b.n; } });
    else if (text && text.text) text.text.forEach((p, i) => { const c = countIn(p, w); if (c) { inThis += c; blocksHit++; if (!first) first = i + 1; } });
    const rows = [];
    A.texts.forEach(t => { if (text && t.id === text.id) return; const c = countIn(A.textOf(t.id), w); if (c) rows.push([t.author.split(' ').pop() + ', ' + t.short, c]); });
    let ms = 0, msWhere = [];
    A.manuscripts.forEach(m => m.chapters.forEach(c => { if (text && c.id === text.id) return; const body = (c.text || c.opening || []).join(' '); const n = countIn(body, w); if (n) { ms += n; msWhere.push(m.title + ' ' + c.n); } }));
    let mem = 0, memFirst = null; A.memories.forEach(x => { const n = countIn(x.text.join(' '), w); if (n) { mem += n; if (!memFirst) memFirst = x; } });
    let notes = 0; A.annotations.forEach(x => { notes += countIn(x.note, w); });
    const unit = text && text.blocks ? (text.form === 'verse' ? 'stanzas' : text.form === 'dialogue' ? 'speeches' : 'paragraphs') : 'paragraphs';
    const whereThis = text ? (text.label ? text.label : 'this chapter') : 'this text';
    const resp = [
      `“${w}”: ${inThis} instance${inThis === 1 ? '' : 's'} in ${whereThis}, in ${blocksHit} of its ${text && (text.blocks || text.text).length} ${unit}${first ? '; first at ¶' + first : ''}.`,
      rows.length ? 'Elsewhere among the six texts held complete: ' + rows.map(r => `${r[0]}, ${r[1]}`).join('; ') + '.' : 'It does not occur in the other texts held complete.',
      `In your own pages: ${ms} in the manuscript text I hold${msWhere.length ? ' (' + msWhere.slice(0, 4).join(', ') + (msWhere.length > 4 ? ', and ' + (msWhere.length - 4) + ' more' : '') + ')' : ''}; ${mem} in the 93 memory entries${memFirst ? ', the earliest on ' + A.formatDate(memFirst.date) : ''}; ${notes} in your 114 marginal notes.`,
      'Method: whole-word, case-insensitive, over six anchor texts, three complete chapters, twelve openings, the memory entries and the notes. The 43 works held as metadata only are not counted, and inflected forms are not folded in. I have not said what the count means.',
    ];
    return { agent: 'codex', response: resp, followups: [], computed: true,
      residue: { gloss: `“${w}”: ${inThis} here, in ${blocksHit} ${unit}; ${rows.reduce((s, r) => s + r[1], 0)} in the other complete texts; ${ms + mem + notes} in her own pages. Whole-word count; method in the report. — Codex`, crossrefs: memFirst ? [{ to: memFirst.id, label: 'earliest in her own hand' }] : [], memory: ['cx-r-01'] } };
  }

  function fromInterpretation(it, agent) {
    const name = E.lights[agent].name.split(' ')[0];
    const paras = it.text.split(/(?<=[.”’)]) (?=[A-Z“‘])/).reduce((acc, snt) => { const l = acc[acc.length - 1]; if (l && (l + ' ' + snt).length < 330) acc[acc.length - 1] = l + ' ' + snt; else acc.push(snt); return acc; }, []);
    const g = it.text.split(/(?<=[.]) /)[0];
    const gw = g.split(' ');
    return { agent, response: paras.concat([`I hold this at ${it.confidence.toFixed(2)}. It is on my sheet as “${it.title}”, reported ${A.formatDate(it.date)}, and has not been examined.`]), followups: [],
      residue: { gloss: (gw.length > 34 ? gw.slice(0, 34).join(' ') + '…' : g) + ' — ' + name, crossrefs: [], memory: [it.id] } };
  }

  function plainClaude(ref, quote) {
    const en = A.entry(ref), ann = A.annotationsOn(ref).filter(a => a.note);
    const n = en.item && en.item.n, par = FS.parent(ref);
    const total = par && par.blocks ? par.blocks.length : null;
    const sentence = (A.textOf(ref).split(/(?<=[.!?]) /).find(sn => sn.includes(quote.slice(0, 24))) || quote);
    const r = [`I have no reading of this passage that I would put on the sheet yet, so grade what follows as a first report. What I can give you is its position: ${n ? '¶' + n + (total ? ' of ' + total : '') : 'this place'}, in a sentence of ${A.wordCount(sentence)} words, of which you have marked ${A.wordCount(quote)}.`];
    if (ann.length) r.push(`You have sounded this paragraph ${ann.length === 1 ? 'once' : ann.length + ' times'}. The earliest note, ${A.formatDate(ann[0].date)}: “${ann[0].note}” I would start from that and not from me.`);
    else r.push('You have never marked this paragraph. That is information too, though I cannot tell from here whether it is the white of water that was sounded and found clear, or the white of a place nobody went.');
    r.push('If you want a reading and not a position, ask me what the sentence is doing. I will say how sure I am.');
    return { agent: 'claude', response: r, followups: [], residue: { gloss: `No reading on file. Position only: ${n ? '¶' + n : 'here'}; ${ann.length} of her own notes within reach${ann.length ? ', the earliest ' + ann[0].date.slice(0, 4) : ''}. — Claude`, crossrefs: ann.slice(0, 2).map(a => ({ to: a.id, label: 'her note, ' + a.date.slice(0, 4) })), memory: [] } };
  }
  function plainAnti(ref) {
    const res = A.agent('antigravity').memory.research;
    const pick = res[E.hash(ref) % res.length];
    return { agent: 'antigravity', response: [
      'I went sideways from this and came back with nothing that holds its weight. Three things had the right shape and none of them survived a second look, so I am not going to show you them dressed up.',
      `The nearest thing I do have is a dossier from ${A.formatDate(pick.date)}: “${pick.question}” ${pick.findings[0]}`,
      'That is adjacent, not an answer. Mark it E.D. if it is no use. I would rather it sat on the sheet struck through than not be there.'],
      followups: [], residue: { gloss: `Nothing that survives. Nearest dossier: “${pick.question}” Adjacent, not an answer. — Antigravity`, crossrefs: [], memory: [pick.id] } };
  }

  FS.scriptFor = function (ref, quote, agent) {
    // 1. a summons that really happened here
    const real = A.summons.find(x => x.anchor.ref === ref && x.agent === agent && (x.anchor.quote.includes(quote.slice(0, 20)) || quote.includes(x.anchor.quote.slice(0, 20))))
      || A.summons.find(x => x.anchor.ref === ref && x.agent === agent);
    if (real) return { id: real.id, agent, response: real.response, followups: real.followups, residue: real.residue, prompt: real.prompt };
    // 2. the agent's standing interpretation of this place
    const it = A.agent(agent).memory.interpretations.find(i => i.target === ref);
    if (agent === 'codex' && (A.wordCount(quote) <= 4 || !it)) return concordance(ref, quote);
    if (it) return fromInterpretation(it, agent);
    // 3. an honest first report
    return agent === 'claude' ? plainClaude(ref, quote) : agent === 'antigravity' ? plainAnti(ref) : concordance(ref, quote);
  };

  // ── the component ─────────────────────────────────────────────────────────
  FS.Summons = function (opts) {
    // opts: { anchor:{ref,quote}, agent?, prompt?, script?, date?, state?, onState(state, agent), onLayout(), surface }
    const self = this;
    this.opts = opts; this.agent = opts.agent || null; this.state = opts.state || 'asking';
    this.date = opts.date || TODAY; this.script = opts.script || null; this.timer = 0;
    const el = this.el = h('div', { class: 'summons', 'data-state': this.state });
    if (this.agent) el.dataset.agent = this.agent;
    el.append(
      this.rule = h('span', { class: 'rule-v' }),
      this.ask = h('div', { class: 'ask' }),
      this.offer = h('div', { class: 'offer' }),
      this.head = h('div', { class: 'head' }),
      this.report = h('div', { class: 'report agent-voice' }),
      this.logx = h('div', { class: 'logx' }),
      this.reply = h('div', { class: 'reply' }),
      this.verbs = h('div', { class: 'verbs' }),
      this.residue = h('div', { class: 'residue' }),
    );
    const ro = new ResizeObserver(() => opts.onLayout && opts.onLayout());
    ro.observe(el);

    this.setState = function (st) {
      self.state = st; el.dataset.state = st;
      if (self.agent) el.dataset.agent = self.agent;
      opts.onState && opts.onState(st, self.agent, self);
    };

    // 1 ── asking: her pencil line, and the lights offered by character
    this.openAsk = function (preset) {
      const inp = self.input = h('span', { class: 'ask-in', contenteditable: 'plaintext-only', spellcheck: 'false' });
      inp.textContent = preset || '@';
      self.ask.innerHTML = ''; self.ask.append(inp);
      const offer = () => {
        const m = /^@(\w*)/.exec(inp.textContent.trim()); const pre = m ? m[1].toLowerCase() : null;
        const match = E.agentIds.filter(a => pre != null && a.startsWith(pre));
        const exact = E.agentIds.find(a => new RegExp('^@' + a + '\\b', 'i').test(inp.textContent.trim()));
        self.offer.innerHTML = '';
        E.agentIds.forEach(a => {
          const L = E.lights[a], on = exact ? exact === a : match.includes(a);
          const b = h('button', { class: 'lt' + (on ? ' on' : ''), 'data-agent': a, html: `${E.charStrip(a, 2.6, 5)}<span class="light-name"><b>${L.handle}</b> ${L.code}</span>` });
          b.addEventListener('mousedown', ev => { ev.preventDefault(); const rest = inp.textContent.replace(/^@\w*\s?/, ''); inp.textContent = L.handle + ' ' + rest; caretEnd(inp); offer(); });
          self.offer.append(b);
        });
        const ag = exact || (match.length === 1 && pre.length > 0 ? match[0] : null);
        if (ag !== self.agent) { self.agent = ag; if (ag) el.dataset.agent = ag; else delete el.dataset.agent; opts.onState && opts.onState('asking', ag, self); }
        return { exact, match, pre };
      };
      inp.addEventListener('input', offer);
      inp.addEventListener('keydown', ev => {
        ev.stopPropagation();
        if (ev.key === 'Escape') { ev.preventDefault(); self.cancel(); }
        else if (ev.key === 'Tab' || ev.key === 'Enter') {
          ev.preventDefault();
          const o = offer();
          if (!o.exact && o.match.length >= 1 && o.pre != null) { const rest = inp.textContent.replace(/^@\w*\s?/, ''); inp.textContent = E.lights[o.match[0]].handle + ' ' + rest; caretEnd(inp); offer(); if (ev.key === 'Tab' || !rest.trim()) return; }
          if (ev.key === 'Enter' && self.agent) self.submit(inp.textContent.trim());
        }
      });
      offer();
      setTimeout(() => { inp.focus(); caretEnd(inp); }, 0);
    };
    function other(who) { const L = E.lights[who]; return L && who !== self.agent ? `<span class="light-name">${E.flare()} <b style="font-family:var(--af)">${L.name}</b> · ${L.code} · answers</span>` : ''; }
    function caretEnd(node) { if (!node.isConnected) return; const r = document.createRange(); r.selectNodeContents(node); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }

    this.cancel = function () { clearTimeout(self.timer); ro.disconnect(); self.setState('cancelled'); el.remove(); opts.onLayout && opts.onLayout(); };

    // 2 ── the light is shown; then it reports
    this.submit = function (prompt, o) {
      o = o || {}; self.subOpts = o;
      self.prompt = prompt;
      self.script = self.script || FS.scriptFor(opts.anchor.ref, opts.anchor.quote, self.agent);
      self.ask.innerHTML = `<span class="ask-said">${E.esc(prompt)}</span>`;
      self.offer.innerHTML = '';
      drawHead('light shown — report awaited');
      self.setState('watching');
      runStrip();
      self.timer = setTimeout(() => self.stream(self.script.response, self.report, () => afterReport(o), o.startWords || 0), o.wait == null ? 1100 : o.wait);
    };
    function drawHead(status) {
      const L = E.lights[self.agent];
      self.head.innerHTML = `${E.flare()}${E.charStrip(self.agent, 3, 5)}<span class="light-name"><b>${L.name}</b> · ${L.code}</span><span class="grade">${status}</span>`;
    }
    let stripT = 0, unitNow = 0;
    function runStrip() {
      clearInterval(stripT);
      const run = () => { const r = self.head.querySelector('.cstrip .run'); if (!r) return; r.style.visibility = 'visible'; r.setAttribute('x', (unitNow % E.lightTotal(self.agent)) * 3); };
      stripT = setInterval(() => { if (self.state !== 'watching' && self.state !== 'reporting') { clearInterval(stripT); const r = self.head.querySelector('.cstrip .run'); if (r) r.style.visibility = 'hidden'; return; } if (self.state === 'watching') unitNow++; run(); }, UNIT);
    }

    // tokens arrive while the light is lit, and stop in its eclipses
    this.stream = function (paras, into, done, startWords, voice) {
      self.setState(self.state === 'watching' ? 'reporting' : self.state);
      if (self.state === 'reporting') drawHead(`Rep. ${A.formatDate(self.date)}`), runStrip();
      const toks = paras.map(p => p.split(' '));
      const ps = paras.map(() => { const p = h('p'); into.append(p); return p; });
      let pi = 0, wi = 0, shown = 0;
      const paint = () => { for (let i = 0; i <= pi && i < ps.length; i++) { let t = toks[i].slice(0, i < pi ? toks[i].length : wi).join(' '); if ((t.match(/\*/g) || []).length % 2) t = t.replace(/\*([^*]*)$/, '$1'); ps[i].innerHTML = E.md(t); } };
      const adv = n => { while (n > 0 && pi < toks.length) { const take = Math.min(n, toks[pi].length - wi); wi += take; n -= take; shown += take; if (wi >= toks[pi].length) { pi++; wi = 0; } } };
      if (startWords) { adv(startWords); paint(); }
      const tick = () => {
        if (self.state === 'cancelled') return;
        if (pi >= toks.length) { paint(); done && done(); return; }
        if (E.lit(self.agent, unitNow)) { adv(WORDS[self.agent]); paint(); }
        unitNow++;
        self.timer = setTimeout(tick, UNIT);
      };
      tick();
    };
    this.finishNow = function () {   // for the impatient, and for the tour: Esc while reporting lets it all in
      clearTimeout(self.timer);
      self.report.innerHTML = self.script.response.map(p => `<p>${E.md(p)}</p>`).join('');
      if (self.state === 'watching') self.setState('reporting');
      drawHead(`Rep. ${A.formatDate(self.date)}`);
      afterReport({ instant: true, playFollowups: self.subOpts && self.subOpts.playFollowups });
    };

    function afterReport(o) {
      self.setState('reported');
      const fu = (self.script.followups || []).slice();
      const next = () => {
        const f = fu.shift();
        if (!f || !o.playFollowups) { showVerbs(); return; }
        if (f.who === 'ines') { self.logx.append(h('p', { class: 'hers', html: E.md(f.text) })); self.timer = setTimeout(next, o.instant ? 0 : 700); }
        else { const box = h('div', { class: 'theirs agent-voice', 'data-agent': f.who }); self.logx.append(box); const nm = other(f.who); if (nm) box.insertAdjacentHTML('beforeend', nm);
          if (o.instant) { box.insertAdjacentHTML('beforeend', `<p>${E.md(f.text)}</p>`); next(); } else self.stream([f.text], box, next); }
      };
      self.pendingFollow = fu;
      next();
    }
    function showVerbs() {
      // her answer, in pencil
      const inp = h('span', { class: 'reply-in', contenteditable: 'plaintext-only', spellcheck: 'false', 'data-ph': 'answer in pencil, or give a verdict' });
      inp.addEventListener('keydown', ev => {
        ev.stopPropagation();
        if (ev.key === 'Enter') { ev.preventDefault(); const t = inp.textContent.trim(); if (!t) { self.chart(); return; }
          self.logx.append(h('p', { class: 'hers', text: t })); inp.textContent = '';
          const f = (self.pendingFollow || []).find(x => x.who !== 'ines');
          if (f) { self.pendingFollow = []; const box = h('div', { class: 'theirs agent-voice', 'data-agent': f.who }); self.logx.append(box); self.stream([f.text], box, () => {}); } }
        else if (ev.key === 'Escape') { inp.blur(); }
      });
      self.reply.innerHTML = ''; self.reply.append(inp);
      self.verbs.innerHTML = '';
      self.verbs.append(
        h('button', { class: 'verb', html: 'chart it<kbd>enter</kbd>', onclick: () => self.chart() }),
        h('button', { class: 'verb', html: 'contest<kbd>c</kbd>', onclick: () => self.contest() }),
        h('button', { class: 'verb', html: 'strike off<kbd>x</kbd>', onclick: () => self.strike() }));
      opts.onLayout && opts.onLayout();
    }

    // 3 ── the verdict
    function drawResidue(grade, extra) {
      const L = E.lights[self.agent], r = self.script.residue || {};
      const gloss = (r.gloss || '').replace(/\s—\s[A-Z][a-z]+$/, '');
      self.residue.innerHTML = '';
      const headEl = h('button', { class: 'res-head', title: 'Open the full report', html: `${E.flare()}<span class="grade">${grade}</span><span class="light-name"><b>${L.name}</b> · ${L.code}</span>` });
      headEl.addEventListener('click', () => { el.classList.toggle('open'); opts.onLayout && opts.onLayout(); });
      self.residue.append(headEl, h('p', { class: 'gloss agent-voice', html: E.md(gloss) }));
      if (extra) self.residue.append(extra);
      const xr = h('div', { class: 'xrefs' });
      (r.crossrefs || []).forEach(c => xr.append(FS.brg(c.to, c.label)));
      (r.memory || []).forEach(id => xr.append(FS.brg(id, 'written to ' + L.name.split(' ')[0] + '’s reports: ' + (A.get(id).title || A.get(id).question || id))));
      if (r.hypothesis) xr.append(FS.brg(r.hypothesis.id, `re-surveyed: ${r.hypothesis.from} → ${r.hypothesis.to}`));
      if (xr.children.length) self.residue.append(xr);
    }
    this.chart = function (o) {
      drawResidue(`Rep. ${A.formatDate(self.date)}`);
      self.setState('charted');
      if (!(o && o.silent)) {
        // the report goes north-west, to the agent's own sheet
        const r = el.getBoundingClientRect();
        FS.fly.mote([r.left + 8, r.top + 10], [70, 14], E.flare(), 1100);
        FS.notice && FS.notice(`${E.lights[self.agent].name}: report charted${(self.script.residue.memory || []).length ? '; ' + self.script.residue.memory.join(', ') + ' written to its sheet' : ''}`);
      }
    };
    this.contest = function (text) {
      const box = h('div', { class: 'objection' });
      if (text) box.append(h('p', { class: 'hers', html: E.md(text) }));
      else {
        const inp = h('span', { class: 'reply-in', contenteditable: 'plaintext-only', spellcheck: 'false', 'data-ph': 'your objection, in pencil' });
        inp.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter') { ev.preventDefault(); const t = inp.textContent.trim(); if (t) { box.innerHTML = ''; box.append(h('p', { class: 'hers', text: t }), h('span', { class: 'ital sig', html: `I.V. ${A.formatDate(TODAY)}` })); opts.onLayout && opts.onLayout(); } } });
        box.append(inp); setTimeout(() => inp.focus(), 30);
      }
      drawResidue('P.D.', box);
      self.setState('contested');
    };
    this.strike = function () {
      const L = E.lights[self.agent];
      self.residue.innerHTML = `<p class="struck-line">${E.flare('struck')}<s><span class="grade">Rep. ${A.formatDate(self.date)}</span> <span class="light-name"><b>${L.name}</b></span></s> <span class="ital">struck off, I.V. ${A.formatDate(TODAY)} — kept in the notices</span></p>`;
      self.setState('struck');
      FS.notice && FS.notice(`${L.name}: report struck off`);
    };
    this.key = function (e) {
      if (self.state === 'reporting' && e.key === 'Escape') { self.finishNow(); return true; }
      if (self.state !== 'reported') return false;
      if (e.target && e.target.isContentEditable) return false;
      if (e.key === 'Enter') { self.chart(); return true; }
      if (e.key === 'c') { self.contest(); return true; }
      if (e.key === 'x') { self.strike(); return true; }
      return false;
    };

    // a summons from the record, already charted (the residue a past summoning left on the page)
    if (opts.state === 'charted' && this.script) {
      this.prompt = this.script.prompt;
      this.ask.innerHTML = `<span class="ask-said">${E.esc(this.script.prompt || '')}</span>`;
      this.report.innerHTML = this.script.response.map(p => `<p>${E.md(p)}</p>`).join('');
      (this.script.followups || []).forEach(f => { if (f.who === 'ines') this.logx.append(h('p', { class: 'hers', html: E.md(f.text) })); else this.logx.append(h('div', { class: 'theirs agent-voice', 'data-agent': f.who, html: `${other(f.who)}<p>${E.md(f.text)}</p>` })); });
      drawHead(`Rep. ${A.formatDate(this.date)}`);
      drawResidue(`Rep. ${A.formatDate(this.date)}`);
    }
  };

  // ── the session's notices (small corrections, bottom margin) ──────────────
  FS.notices = [];
  FS.notice = function (text) { FS.notices.push({ text, at: Date.now() }); };
})();

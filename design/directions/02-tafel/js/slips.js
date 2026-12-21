/* slips.js — determination slips: the summoning of an agent, its answer, and what stays pinned afterwards.
   A slip never covers the specimen or her labels. It can be kept (cut down to its gloss), contested, replied to, or unpinned. */
(function () {
  'use strict';
  const H = window.H, A = H.A;
  const strip = (g) => g.replace(/\s+—\s+(Claude|Codex|Antigravity)\.?$/, '');
  const firstWords = (t, n) => { const w = t.split(/\s+/); return w.length <= n ? t : w.slice(0, n).join(' ').replace(/[,;:]$/, '') + '…'; };
  const sentence = (t) => { const m = t.match(/^.*?[.?!](?=\s|$)(\s+.*?[.?!](?=\s|$))?/); return firstWords(m ? m[0] : t, 38); };

  /* slips already in the archive for a place: recorded summons + agent interpretations aimed at it */
  H.slipsFor = function (rootId, matchRef) {
    const out = [];
    for (const s of A.summons) {
      if (!matchRef(s.anchor.ref)) continue;
      out.push({ key: s.id, agent: s.agent, ref: s.anchor.ref, quote: s.anchor.quote, date: s.date, ask: s.prompt, full: s.response, followups: s.followups || [], gloss: strip(s.residue.gloss),
        crossrefs: s.residue.crossrefs || [], memory: s.residue.memory || [], hypothesis: s.residue.hypothesis, state: 'kept', src: s.id });
    }
    for (const ag of A.agents) for (const it of ag.memory.interpretations) {
      if (!matchRef(it.target)) continue;
      if (out.some((o) => o.memory.includes(it.id))) continue;
      out.push({ key: it.id, agent: ag.id, ref: it.target, quote: null, date: it.date, ask: null, full: [it.text], followups: [], gloss: sentence(it.text), crossrefs: [], memory: [it.id], state: 'kept', conf: it.confidence, title: it.title, src: it.id });
    }
    out.sort((a, b) => (a.date < b.date ? -1 : 1));
    return out;
  };

  /* what would this agent say here? recorded summons first, then its own memory, then an honest shrug in its voice */
  H.scriptFor = function (agent, ref, quote, rootId) {
    const pool = A.summons.filter((s) => s.agent === agent);
    let s = pool.find((x) => x.anchor.ref === ref) || pool.find((x) => x.anchor.ref === rootId || x.anchor.ref.split(':')[0] === rootId);
    if (s) return { full: s.response, followups: s.followups || [], gloss: strip(s.residue.gloss), crossrefs: s.residue.crossrefs || [], memory: s.residue.memory || [], hypothesis: s.residue.hypothesis, src: s.id };
    const mem = A.agent(agent).memory.interpretations;
    const it = mem.find((i) => i.target === ref) || mem.find((i) => i.target === rootId || i.target.split(':')[0] === rootId);
    if (it) return { full: [it.text, 'That is what I already hold on this place, dated ' + H.date(it.date).replace(/ /g, ' ') + '. I have not added to it by being asked again.'], followups: [], gloss: sentence(it.text), crossrefs: [], memory: [it.id], src: it.id };
    const q = quote ? '“' + firstWords(quote, 9) + '”' : 'this line';
    const shrug = {
      claude: ['I have no earlier reading of ' + q + ' to stand on, so this is a first pass and should be treated as one.', 'What the sentence does, as far as I can see, is delay its own claim: the main verb arrives late and what comes before it is concession. I would want to read the paragraphs either side before saying whether that is a habit of the passage or of this line only. I am not confident enough to leave a gloss; I would rather you asked me again with the page.'],
      codex: ['No record for ' + q + ' in the concordance.', 'Counted: ' + (quote ? quote.split(/\s+/).length : 0) + ' words selected. I can tell you where else each of them occurs and in which commits; I cannot tell you what they are doing. That is where I stop, and I know that stopping there is a choice.'],
      antigravity: ['Nothing on file for ' + q + '. Going sideways from it:', 'the nearest thing I have is from optics, not from literature, and by my own count about half of what I bring back from that direction does not survive your reading it. I would rather not pin a guess to your margin. Ask me for the research and I will come back with sources.'],
    }[agent];
    return { full: shrug, followups: [], gloss: firstWords(shrug[1], 30), crossrefs: [], memory: [], src: null, thin: true };
  };

  /* how each agent's label is cut: Claude's with scissors (never quite square), Codex's torn from a roll along its perforation,
     Antigravity's a contact print with one corner trimmed. The jitter is fixed by the label's key, so a label keeps its edge. */
  function cutOf(agent, key) {
    let h = 2166136261; for (const c of String(key)) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
    const j = (n) => { h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0; return ((h % 1000) / 1000 * n).toFixed(1); };
    if (agent === 'codex') {
      const T = 46, top = []; for (let i = 0; i <= T; i++) top.push('calc(' + (i / T * 100).toFixed(2) + '% ) ' + (i % 2 ? 0 : 3.2) + 'px');
      return 'polygon(' + top.join(',') + ', calc(100% - ' + j(1.5) + 'px) calc(100% - ' + j(1.5) + 'px), ' + j(2) + 'px 100%)';
    }
    if (agent === 'antigravity') return 'polygon(' + j(1.5) + 'px ' + j(1.5) + 'px, calc(100% - 15px) 0, 100% 15px, calc(100% - ' + j(1.5) + 'px) 100%, 0 calc(100% - ' + j(1.5) + 'px))';
    return 'polygon(' + j(2) + 'px ' + j(2.5) + 'px, calc(55% + ' + j(4) + 'px) ' + j(1) + 'px, 100% ' + j(1.5) + 'px, calc(100% - ' + j(2) + 'px) calc(100% - ' + j(1.5) + 'px), calc(40% - ' + j(5) + 'px) 100%, 0 calc(100% - ' + j(2.5) + 'px))';
  }
  H.cutOf = cutOf;

  class Slip {
    constructor(model, host) { this.m = model; this.host = host; this.build(); }
    build() {
      const m = this.m, name = H.agentName(m.agent);
      const el = this.el = H.el('<article class="slip a-' + m.agent + '" data-key="' + m.key + '" data-agent="' + m.agent + '"><span class="pin"></span>' +
        '<header class="slip-h"><span class="sig"></span><span class="who">' + name + '</span>' + (m.conf != null ? '<span class="conf lnum" data-tip="its own confidence in this reading">' + m.conf.toFixed(2) + '</span>' : '') +
        '<span class="date">' + H.date(m.date) + '</span></header>' +
        '<div class="slip-ask"></div><div class="slip-gloss"></div><div class="slip-full"></div><div class="slip-cf"></div>' +
        '<footer class="slip-f"><span class="det">det. ' + name + '</span><span class="verbs">' +
        '<button class="v-live" data-v="keep" data-tip="Keep: the slip is cut down to its gloss and stays pinned — key K">keep</button><button class="v-live" data-v="reply">reply</button><button class="v-live" data-v="contest" data-tip="Contest: your counter-label is typed onto the slip">contest</button>' +
        '<button class="v-kept" data-v="lift" data-tip="Lift the slip: the whole answer is underneath">lift</button><button data-v="unpin" data-tip="Unpin: the slip goes, two pinholes stay">unpin</button></span></footer></article>');
      el.querySelector('.sig').innerHTML = H.svg(H.sigil(m.agent, 1), 24, 'small');
      el.style.setProperty('--cut', cutOf(m.agent, m.key));
      el.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-v]'); if (b) { e.stopPropagation(); this[b.dataset.v](); return; }
        if (this.streaming) { this.skip = true; return; }
        if (e.target.closest('a')) return;
        if ((m.state === 'kept' || m.state === 'contested') && !e.target.closest('[contenteditable]')) this.lift();
      });
      this.fill(); this.setState(m.state || 'kept');
    }
    fill() {
      const m = this.m, el = this.el;
      const ask = el.querySelector('.slip-ask'); ask.className = 'slip-ask'; ask.textContent = m.ask || ''; if (!m.ask) ask.style.display = 'none'; else ask.style.display = '';
      el.querySelector('.slip-gloss').innerHTML = (m.title ? '<b>' + H.esc(m.title) + '.</b> ' : '') + H.md(m.gloss || '');
      const full = el.querySelector('.slip-full');
      full.innerHTML = (m.full || []).map((p) => '<p>' + H.md(p) + '</p>').join('') + '<div class="slip-thread">' + (m.followups || []).map((f) => this.turn(f)).join('') + '</div>' + (m.contra ? this.contraHTML() : '');
      const cf = el.querySelector('.slip-cf'); let h = '';
      for (const c of m.crossrefs || []) h += '<div class="cfl">' + H.ref(c.to, c.label) + '</div>';
      for (const id of m.memory || []) h += '<div class="cfl mem">' + H.ref(id, 'in its memory · ' + (A.get(id).title || id)) + '</div>';
      if (m.hypothesis) h += '<div class="cfl">' + H.ref(m.hypothesis.id, 'hypothesis moved ' + m.hypothesis.from + ' → ' + m.hypothesis.to) + '</div>';
      cf.innerHTML = h;
    }
    turn(f) { return f.who === 'ines' ? '<div class="slip-me">' + H.md(f.text) + '</div>' : '<div class="slip-them">' + H.md(f.text) + '</div>'; }
    contraHTML() { return '<div class="contra"><span class="stamp">contra I.V. ' + H.date(this.m.contraDate || A.meta.today) + '</span><div class="slip-me">' + H.md(this.m.contra) + '</div></div>'; }
    setState(s) {
      this.m.state = s; const el = this.el;
      el.classList.remove('is-asking', 'is-thinking', 'is-streaming', 'is-open', 'is-kept', 'is-contested');
      el.classList.add('is-' + s);
      if (s === 'contested' && !el.querySelector('.slip-gloss .stamp')) el.querySelector('.slip-gloss').insertAdjacentHTML('afterbegin', '<span class="stamp">contra I.V.</span><br>');
      this.host && this.host.slipChanged && this.host.slipChanged(this);
    }
    /* 1. the question */
    ask(prefill) {
      this.setState('asking');
      const ask = this.el.querySelector('.slip-ask'); ask.style.display = ''; ask.contentEditable = 'plaintext-only'; ask.dataset.ph = '@' + this.m.agent + ' …';
      ask.textContent = prefill || '@' + this.m.agent + ' ';
      const det = this.el.querySelector('.det'); det.innerHTML = '<span class="thinking">Enter sends · Esc withdraws</span>';
      setTimeout(() => { ask.focus(); const r = document.createRange(); r.selectNodeContents(ask); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }, 30);
      ask.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const t = ask.textContent.trim(); if (t.replace(/@\w+/g, '').trim().length < 2) return; this.send(t); }
        else if (e.key === 'Escape') { e.preventDefault(); this.host.removeSlip(this, true); }
        e.stopPropagation();
      });
    }
    send(text) {
      const m = this.m, ask = this.el.querySelector('.slip-ask');
      const handles = (text.match(/@(claude|codex|antigravity)/g) || []).map((h) => h.slice(1));
      if (handles.length && handles[0] !== m.agent) { m.agent = handles[0]; this.reAgent(); }
      m.ask = text; ask.contentEditable = 'false'; ask.textContent = text; ask.blur();
      const sc = H.scriptFor(m.agent, m.ref, m.quote, this.host.rootId);
      Object.assign(m, { full: sc.full, followups: [], script: sc, gloss: sc.gloss, crossrefs: sc.crossrefs, memory: sc.memory, hypothesis: sc.hypothesis, pendingFollow: sc.followups.slice() });
      this.run();
      if (handles.length > 1) for (const h of handles.slice(1)) this.host.summon({ agent: h, ref: m.ref, quote: m.quote, ask: text, auto: true });
    }
    reAgent() { const el = this.el, m = this.m; el.className = el.className.replace(/a-\w+/, 'a-' + m.agent); el.style.setProperty('--cut', cutOf(m.agent, m.key)); el.dataset.agent = m.agent; el.querySelector('.who').textContent = H.agentName(m.agent); el.querySelector('.sig').innerHTML = H.svg(H.sigil(m.agent, 1), 24, 'small'); }
    /* 2. the sigil is ruled in while it thinks; 3. the answer is set onto the slip */
    async run() {
      const m = this.m, el = this.el, full = el.querySelector('.slip-full'), det = el.querySelector('.det');
      this.setState('thinking'); this.streaming = true; this.skip = false;
      const sig = el.querySelector('.sig'); sig.innerHTML = H.svg(H.sigil(m.agent, 2), 24, 'draw'); sig.firstChild.style.setProperty('--draw', '1500ms');
      det.innerHTML = '<span class="thinking">' + H.agentName(m.agent) + ' is reading ' + H.esc(A.label(m.ref) || '') + '</span>';
      full.innerHTML = '';
      await this.pause(H.fast ? 60 : 1250);
      this.setState('streaming');
      det.innerHTML = '<span class="thinking">setting · click to set at once</span>';
      for (const para of m.full) await this.stream(full, para, 'p');
      this.streaming = false;
      full.insertAdjacentHTML('beforeend', '<div class="slip-thread"></div>');
      det.textContent = 'det. ' + H.agentName(m.agent);
      this.fillCf();
      this.setState('open');
      if (this._keepAfter) { this._keepAfter = false; this.host.layout(); this.keep(); return; }
      this.host.layout();
    }
    fillCf() { const keep = { full: this.el.querySelector('.slip-full').innerHTML }; this.fill(); this.el.querySelector('.slip-full').innerHTML = keep.full; }
    pause(ms) { return new Promise((r) => { const t0 = performance.now(); const tick = () => { if (this.skip || performance.now() - t0 >= ms) r(); else setTimeout(tick, 30); }; tick(); }); }
    async stream(parent, text, tag, cls) {
      const p = document.createElement(tag); if (cls) p.className = cls; parent.appendChild(p);
      const toks = text.split(/(\s+)/); let buf = '', n = 0, lastLayout = performance.now();
      for (let i = 0; i < toks.length; i++) {
        buf += toks[i];
        if (/^\s+$/.test(toks[i])) continue;
        if (this.skip || H.fast) continue;
        n++;
        if (n % 2 === 0 || /[.?!:;,]$/.test(toks[i])) {
          p.innerHTML = H.md(buf);
          const d = /[.?!]$/.test(toks[i]) ? 190 : /[,;:]$/.test(toks[i]) ? 90 : 34 + Math.random() * 30;
          await H.wait(d);
          if (performance.now() - lastLayout > 260) { this.host.layout(true); lastLayout = performance.now(); }
        }
      }
      p.innerHTML = H.md(buf);
      if (!this.skip && !H.fast) await H.wait(260);
    }
    /* 4. what she does with it */
    keepWhenReady() { if (this.m.state === 'open') { this.keep(); return; } this.skip = true; this._keepAfter = true; }
    keep() {
      if (this.m.state === 'kept') return;
      this.setState('kept'); this.el.classList.remove('is-lifted');
      this.host.layout(); this.host.buildChain && this.host.buildChain();
      H.travel(this.el, 'agent-memory');
      H.justKept = { agent: this.m.agent, ids: this.m.memory, at: Date.now() };
    }
    lift() { this.el.classList.toggle('is-lifted'); this.host.layout(); }
    reply() {
      const th = this.el.querySelector('.slip-thread') || this.el.querySelector('.slip-full');
      if (this.el.querySelector('.slip-me[contenteditable]')) return;
      const box = H.el('<div class="slip-me" contenteditable="plaintext-only"></div>'); th.appendChild(box); box.focus(); this.host.layout();
      box.addEventListener('keydown', async (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') { box.remove(); this.host.layout(); return; }
        if (e.key !== 'Enter' || e.shiftKey) return;
        e.preventDefault(); const t = box.textContent.trim(); if (!t) return;
        box.contentEditable = 'false'; box.blur();
        this.m.followups.push({ who: 'ines', text: t });
        const pf = this.m.pendingFollow || [], nxt = pf.find((f) => f.who !== 'ines');
        const say = nxt ? nxt.text : { claude: 'I take the point. I would not put that in a gloss without the page in front of both of us.', codex: 'Noted. Nothing in the record contradicts you.', antigravity: 'Fair. I will put it on my list of misses if it turns out to be one.' }[this.m.agent];
        if (nxt) this.m.pendingFollow = pf.slice(pf.indexOf(nxt) + 1);
        this.streaming = true; this.skip = false; await H.wait(H.fast ? 10 : 600);
        await this.stream(th, say, 'div', 'slip-them'); this.streaming = false;
        this.m.followups.push({ who: this.m.agent, text: say }); this.host.layout();
      });
    }
    contest() {
      if (this.el.querySelector('.contra-in')) return;
      const box = H.el('<div class="contra contra-in"><span class="stamp">contra I.V.</span><div class="slip-me" contenteditable="plaintext-only" data-ph="what is wrong with it"></div></div>');
      this.el.querySelector('.slip-full').appendChild(box); const ed = box.querySelector('[contenteditable]'); ed.focus(); this.host.layout();
      ed.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') { box.remove(); this.host.layout(); return; }
        if (e.key !== 'Enter' || e.shiftKey) return;
        e.preventDefault(); const t = ed.textContent.trim(); if (!t) return;
        this.m.contra = t; this.m.contraDate = A.meta.today; ed.contentEditable = 'false'; box.classList.remove('contra-in');
        this.el.querySelector('.slip-gloss').innerHTML = '<span class="stamp">contra I.V. ' + H.date(A.meta.today) + '</span><div class="slip-me">' + H.md(t) + '</div>' + H.md(this.m.gloss || '');
        this.setState('contested'); this.host.layout(); this.host.buildChain && this.host.buildChain();
      });
    }
    unpin() { this.host.removeSlip(this); }
  }
  H.Slip = Slip;
})();

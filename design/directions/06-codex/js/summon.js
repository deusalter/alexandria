/* Legenda — summon.js : calling a hand to a place in a text.
 *
 * She types @ in her own hand. The agent answers in the outer margin, at that place,
 * writing in its own script; a few words behind the pen the script resolves into type.
 * Kept, the slip folds to a gloss. Contested, her ink is added under it. Rubbed out, it goes.
 */
(function () {
  'use strict';
  const LG = window.LG, A = LG.A, el = LG.el, M = LG.Margin;
  let live = null; // { slip, writer, leader, ctx }

  const TEMPER = { claude: 'the close reader', codex: 'the philologist-engineer', antigravity: 'the associative researcher' };

  /* ---------------------------------------------------------------- replies not in the record
   * When she summons a hand somewhere it has not been called before, the answer is assembled
   * from things that are true of the page: counts, lengths, what else on her shelves shares a motif. */
  function sourceText(ctx) {
    const t = A.typeOf(ctx.ref);
    if (ctx.fullText) return ctx.fullText;
    const whole = (T) => (T && T.blocks ? T.blocks.map((b) => A.textOf(b.id) || '').join('\n\n') : '');
    if (t === 'block' || t === 'footnote') { const p = A.entry(ctx.ref).parent; return A.textOf(p.id) || whole(p); }
    return A.textOf(ctx.ref) || whole(A.get(ctx.ref)) || '';
  }
  function improvise(agent, ctx) {
    const q = ctx.quote.trim(), words = q.split(/\s+/);
    const full = sourceText(ctx), where = A.label(ctx.ref);
    const cand = words.map((w) => w.replace(/[^\p{L}’'-]/gu, '')).filter((w) => w.length > 3).sort((a, b) => b.length - a.length)[0] || words[0];
    const re = new RegExp('\\b' + cand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'gi');
    const all = (full.match(re) || []).length, before = (full.slice(0, Math.max(0, full.indexOf(q))).match(re) || []).length;
    const short = q.length > 60 ? q.slice(0, 57).replace(/\s+\S*$/, '') + '…' : q;
    const e = A.entry(ctx.ref), parent = e && e.parent ? e.parent : e && e.item;
    const motifs = (parent && parent.motifs) || (e && e.item && e.item.motifs) || (parent && parent.workId && A.get(parent.workId).motifs) || [];
    if (agent === 'codex') {
      return {
        response: [
          '“' + short + '”: ' + words.length + ' word' + (words.length === 1 ? '' : 's') + ', ' + q.length + ' characters. ' + where + '.',
          '“' + cand + '” occurs ' + all + ' time' + (all === 1 ? '' : 's') + ' in this text. ' + before + ' of them come before this point' + (before === 0 ? '; this is the first.' : '.'),
          'Method: whole-word, case-insensitive, this text only. I have not searched the three repositories; ask and I will.',
          'That is a count and not a reading. I have stopped there, and where I stop is a choice.',
        ],
        gloss: '“' + cand + '”: ' + all + ' in this text; ' + before + ' precede this one. Whole-word, case-insensitive. Not searched: the repositories.',
      };
    }
    if (agent === 'antigravity') {
      const m = motifs.map((id) => A.get(id)).filter(Boolean)[LG.hash(q) % Math.max(1, motifs.length)];
      const kin = m ? A.byMotif(m.id).works.filter((w) => !parent || w.id !== parent.workId).slice(0, 3) : [];
      return {
        response: [
          'Sideways, then. I have nothing that holds weight yet, only directions to walk in.',
          m ? 'On your own shelves this has the shape of “' + m.name.toLowerCase() + '”. You wrote of it: ' + m.gloss + ' ' + (kin.length ? 'The same shape turns up in ' + kin.map((w) => w.short).join(', ') + '.' : '') : 'I do not find a motif of yours that fits, which is interesting in itself.',
          'Something to do, not to think: read the words aloud, once, in a room with no window, and see which one you slow down on. I would start from that word and not from this one.',
          'Half of what I bring back does not survive. I have put this on the list with the others so that you can see it fail.',
        ],
        gloss: (m ? 'Shape: “' + m.name.toLowerCase() + '”' + (kin.length ? ', as in ' + kin.map((w) => w.short).slice(0, 2).join(' and ') : '') + '. ' : '') + 'Nothing here bears weight yet. Proposed: read it aloud; start from the word you slow down on.',
      };
    }
    const sents = full.split(/(?<=[.?!])\s+/), mine = sents.find((s) => s.includes(q.slice(0, Math.min(24, q.length)))) || q;
    const real = sents.filter((x) => x.trim().split(/\s+/).length > 1);
    const avg = Math.round(real.reduce((n, x) => n + x.trim().split(/\s+/).length, 0) / Math.max(1, real.length)), len = mine.trim().split(/\s+/).length;
    return {
      response: [
        'I can say what these words are doing more safely than what they mean.',
        'The sentence they sit in is ' + len + ' words long. The sentences around it average ' + avg + '. ' + (len < avg * 0.6 ? 'So it is short for this page, and on this page the short sentences are where the weight is put down.' : len > avg * 1.6 ? 'So it is long for this page; it is holding something open that a shorter sentence would have closed.' : 'So it does not stand out by length. If it stood out to you, it is doing so by some other means, and I would look at the verb.'),
        'I have not been called to this place before, so there is nothing in my memory to lean on, and I have read only this leaf. I would want the paragraph before it and the one after before I said more.',
        'I hold this loosely. If you tell me what stopped you here I can be of more use.',
      ],
      gloss: 'A sentence of ' + len + ' words among sentences averaging ' + avg + '. Not yet a reading: first call to this place; confidence low.',
    };
  }

  function recorded(ref, agent) {
    return A.summons.find((s) => s.agent === agent && (s.anchor.ref === ref));
  }

  /* ---------------------------------------------------------------- the leader line */
  function drawLeader(ctx, slip) {
    if (live && live.leader) live.leader.remove();
    const a = ctx.anchor && ctx.anchor();
    if (!a) return null;
    const base = ctx.leaf.getBoundingClientRect();
    const rs = a.getClientRects(), ar = rs[rs.length - 1] || a.getBoundingClientRect(), sr = slip.getBoundingClientRect();
    const x1 = ar.right - base.left + 3, y1 = ar.bottom - base.top - 5, x2 = sr.left - base.left - 6, y2 = sr.top - base.top + 16;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'leader'); svg.setAttribute('width', 1); svg.setAttribute('height', 1);
    const mx = x1 + (x2 - x1) * 0.5;
    svg.innerHTML = '<path d="M' + x1 + ' ' + y1 + 'C' + mx + ' ' + y1 + ' ' + mx + ' ' + y2 + ' ' + x2 + ' ' + y2 + '" stroke="' + LG.ink(slip._agent) + '"/>';
    ctx.leaf.append(svg);
    return svg;
  }

  function typeInto(node, text, cps) {
    if (LG.reduced()) { node.append(text); return Promise.resolve(); }
    return new Promise((done) => {
      let i = 0; const t = document.createTextNode(''); node.append(t);
      const step = () => { if (!node.isConnected) return done(); i = Math.min(text.length, i + 1 + (Math.random() < 0.3 ? 1 : 0)); t.nodeValue = text.slice(0, i); if (i < text.length) setTimeout(step, 1000 / cps * (0.6 + Math.random() * 0.8)); else done(); };
      step();
    });
  }
  function askHTML(prompt, agent) { return LG.esc(prompt).replace(/@(\w+)/g, '<span class="at">@$1</span>'); }

  /* ---------------------------------------------------------------- composing: the hand-chooser */
  function compose(ctx) {
    abort();
    const slip = el('div', { class: 'slip composing' });
    const ask = el('div', { class: 'ask', contenteditable: 'plaintext-only', spellcheck: 'false' });
    ask.textContent = '@';
    const hands = el('div', { class: 'hands' });
    const btns = {};
    LG.agentIds.forEach((id) => {
      const b = el('button', { class: 'h', 'data-agent': id });
      b.append(M.siglum(id, 22));
      b.append(el('span', { class: 'nm', html: '@' + id + '<i>' + TEMPER[id] + '</i>' }));
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => { const rest = ask.textContent.replace(/^@\w*\s*/, ''); ask.textContent = '@' + id + ' ' + rest; caretEnd(ask); update(); });
      btns[id] = b; hands.append(b);
    });
    const foot = el('div', { class: 'foot', html: '<span class="note">Ask in your own hand. ⏎ sends; esc puts the pen down.</span>' });
    slip.append(ask, hands, foot);
    slip._anchor = ctx.anchor; slip._pin = true; slip.style.zIndex = 5;
    ctx.margin.append(slip);
    Array.from(ctx.margin.children).forEach((c) => { if (c !== slip) c.classList.add('dim'); });
    live = { slip, ctx, composing: true };
    ctx.relayout();
    inView(slip, ctx);
    function chosen() { const m = /^@(\w*)/.exec(ask.textContent.trim()); if (!m) return null; const h = m[1].toLowerCase(); if (!h) return null; return LG.agentIds.filter((id) => id.startsWith(h)); }
    function update() { const c = chosen(); LG.agentIds.forEach((id) => { btns[id].classList.toggle('off', !!c && !c.includes(id)); btns[id].classList.toggle('sel', !!c && c.length === 1 && c[0] === id); }); }
    ask.addEventListener('input', update);
    ask.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); abort(); if (ctx.cancel) ctx.cancel(); }
      else if (e.key === 'Tab') { e.preventDefault(); const c = chosen(); const id = (c && c[0]) || 'claude'; const rest = ask.textContent.replace(/^@\w*\s*/, ''); ask.textContent = '@' + id + ' ' + rest; caretEnd(ask); update(); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        const c = chosen(); const agent = (c && c[0]) || 'claude';
        let prompt = ask.textContent.trim().replace(/^@\w*/, '@' + agent);
        if (prompt === '@' + agent) prompt += ' what is this doing here?';
        slip.remove(); live = null;
        const rec = ctx.matchRecord ? ctx.matchRecord(agent) : recorded(ctx.ref, agent);
        run(Object.assign({}, ctx, { agent, prompt, summons: rec || null, typed: true }));
      }
    });
    setTimeout(() => { ask.focus(); caretEnd(ask); }, 0);
    return slip;
  }
  function caretEnd(node) { const r = document.createRange(); r.selectNodeContents(node); r.collapse(false); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); }
  /* a live slip is pinned level with its words (margin.layout makes room round it); then the leaf
   * turns just far enough for the whole slip to be seen while it is written */
  function place(slip, ctx) { slip._pin = true; ctx.relayout(); }
  function inView(slip, ctx) {
    const sc = LG.leaf, r = slip.getBoundingClientRect(), H = window.innerHeight;
    const over = r.bottom - (H - 36);
    if (over > 0) sc.scrollBy({ top: Math.min(over, r.top - 110), behavior: LG.reduced() ? 'auto' : 'smooth' });
    else if (r.top < 60) sc.scrollBy({ top: r.top - 110, behavior: LG.reduced() ? 'auto' : 'smooth' });
  }

  /* ---------------------------------------------------------------- the answer */
  async function run(ctx) {
    abort();
    const rec = ctx.summons;
    const agent = ctx.agent || rec.agent;
    const data = rec ? { response: rec.response, gloss: rec.residue.gloss.replace(/\s*—\s*\w+$/, ''), followups: rec.followups, crossrefs: rec.residue.crossrefs, memory: rec.residue.memory, hypothesis: rec.residue.hypothesis } : Object.assign({ followups: [], crossrefs: [], memory: [] }, improvise(agent, ctx));
    const prompt = ctx.prompt || rec.prompt;
    const id = rec ? rec.id : 'sum-live';

    const slip = el('div', { class: 'slip live ' + agent, 'data-id': id });
    slip._agent = agent; slip._anchor = ctx.anchor; slip._pin = true; slip.style.zIndex = 5;
    const ask = el('div', { class: 'ask' });
    const duct = M.ductus(agent);
    const sig = el('div', { class: 'sig' });
    sig.append(M.siglum(agent)); sig.append(el('span', { class: 'nm', html: M.NAMES[agent] + '<i>' + TEMPER[agent] + '</i>' }));
    const thread = el('div', { class: 'thread' });
    const body = el('div', { class: 'body' });
    data.response.forEach((p) => body.append(el('p', { html: LG.md(p) })));
    thread.append(body);
    const foot = el('div', { class: 'foot' });
    slip.append(ask, duct, sig, thread, foot);
    duct.style.top = '0'; // set after ask is measured
    ctx.margin.append(slip);
    Array.from(ctx.margin.children).forEach((c) => { if (c !== slip) c.classList.add('dim'); });
    live = { slip, ctx, id };

    // her question, in her hand
    if (ctx.typed || LG.reduced()) ask.innerHTML = askHTML(prompt, agent);
    else { ask.innerHTML = askHTML(prompt, agent); const full = ask.offsetHeight; ask.style.minHeight = full + 'px'; ask.innerHTML = ''; }
    sig.style.visibility = 'hidden'; duct.style.visibility = 'hidden';
    const paras = Array.from(body.children);
    paras.forEach((p) => LG.Asemic.veil(p, agent, { unwritten: true }));
    place(slip, ctx);
    duct.style.top = ask.offsetHeight + 12 + 'px';
    live.leader = drawLeader(ctx, slip);
    if (!ctx.auto) inView(slip, ctx);
    const me = live;
    if (!ctx.typed && !LG.reduced()) {
      const m = /^(@\w+)(.*)$/s.exec(prompt) || [0, '', prompt];
      const at = el('span', { class: 'at' }); ask.append(at);
      await typeInto(at, m[1], 16); await typeInto(ask, m[2], 30);
      await LG.sleep(380);
    }
    if (live !== me) return;
    sig.style.visibility = ''; duct.style.visibility = '';
    if (ctx.onStart) ctx.onStart();
    await LG.sleep(LG.reduced() ? 0 : 260);

    // the pen
    const rate = ctx.rate || (agent === 'codex' ? 17 : agent === 'antigravity' ? 15 : 12.5);
    for (const p of paras) {
      if (live !== me) return;
      me.writer = LG.Asemic.write(p, { rate, lag: agent === 'codex' ? 7 : 10 });
      await me.writer;
      await LG.sleep(LG.reduced() ? 0 : 160);
    }
    if (live !== me) return;
    me.writer = null;

    // afterwards
    const fu = (data.followups || []).slice();
    const actions = () => {
      foot.innerHTML = '';
      const mk = (label, key, fn) => { const b = el('button', { html: label + '<kbd>' + key + '</kbd>' }); b.onclick = fn; return b; };
      foot.append(mk('keep', 'k', () => settle('kept')), mk('contest', 'c', () => settle('contested')), mk('rub out', 'x', () => settle('rubbed')));
      foot.append(el('span', { class: 'note', text: 'Kept, this folds to a gloss of under forty words and a copy goes to ' + M.NAMES[agent] + '’s memory.' }));
    };
    async function playFollowups() {
      for (const f of fu) {
        if (live !== me) return;
        if (f.who === 'ines') { const h = el('div', { class: 'hers' }); thread.append(h); await typeInto(h, f.text, 30); await LG.sleep(300); }
        else { const b = el('div', { class: 'body' }), p = el('p', { html: LG.md(f.text) }); b.append(p); thread.append(b); LG.Asemic.veil(p, f.who, { unwritten: true }); growLeaf(); await LG.Asemic.write(p, { rate, lag: 9 }); }
        growLeaf();
      }
      fu.length = 0;
    }
    function growLeaf() { ctx.relayout(); }
    if (ctx.auto) { await LG.sleep(700); await playFollowups(); actions(); }
    else {
      const reply = el('div', { class: 'reply', contenteditable: 'plaintext-only', 'data-ph': fu.length ? 'reply in your hand — or ⏎ for what you said that day' : 'reply in your hand, if you want the last word' });
      thread.append(reply); growLeaf();
      reply.addEventListener('keydown', async (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          const txt = reply.textContent.trim();
          reply.remove();
          if (!txt && fu.length) await playFollowups();
          else if (txt) {
            thread.append(el('div', { class: 'hers', text: txt })); me.hers = txt;
            const ack = { claude: 'Noted, and put beside mine. Your sentence stays yours; I have not folded it into my reading.', codex: 'Recorded verbatim, with the time. No change to the counts.', antigravity: 'Fair. Onto the list it goes, next to the others that did not hold.' }[agent];
            const b = el('div', { class: 'body' }), p = el('p', { text: ack }); b.append(p); thread.append(b); LG.Asemic.veil(p, agent, { unwritten: true }); growLeaf();
            await LG.Asemic.write(p, { rate, lag: 9 });
          }
          growLeaf();
        } else if (e.key === 'Escape') reply.blur();
      });
      actions();
    }
    growLeaf();

    function settle(how) {
      if (live !== me) return;
      const r = slip.getBoundingClientRect();
      if (rec) LG.state.residues[rec.id] = how === 'rubbed' ? 'rubbed' : { status: how, hers: me.hers || null };
      if (me.leader) me.leader.remove();
      if (me.unkey) me.unkey();
      Array.from(ctx.margin.children).forEach((c) => c.classList.remove('dim'));
      live = null;
      if (how === 'rubbed') {
        slip.classList.add('rubbed');
        setTimeout(() => { slip.classList.add('ghost'); slip.classList.remove('rubbed'); if (ctx.cancel) ctx.cancel(); else if (ctx.done) ctx.done(); }, 900);
        return;
      }
      // fold to the residue
      const res = M.slip({
        agent, id, key: ctx.key || '·', kind: 'gloss', meta: 'gloss · summoned ' + LG.fmtDate(rec ? rec.date : A.meta.today), paras: [data.gloss],
        sees: (data.crossrefs || []).map((c) => ({ label: c.label, to: c.to })), mem: data.memory, anchor: ctx.anchor, hers: me.hers || null,
      });
      slip.replaceWith(res);
      if (how === 'contested') {
        const reply = el('div', { class: 'reply', contenteditable: 'plaintext-only', 'data-ph': 'what you would say against it, in ink' });
        res.append(reply); setTimeout(() => reply.focus(), 30);
        reply.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); reply.blur(); } });
        reply.addEventListener('blur', () => { const t = reply.textContent.trim(); if (t) { const h = el('div', { class: 'hers', text: t }); reply.replaceWith(h); if (rec) LG.state.residues[rec.id] = { status: 'contested', hers: t }; } else reply.remove(); ctx.relayout(); });
      }
      ctx.relayout();
      travel(res, agent, r);
      if (ctx.done && how === 'kept' && ctx.rebuild) ctx.done();
    }
    const onKey = (e) => {
      const t = e.target; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName))) return;
      if (live !== me || me.writer || !foot.children.length) return;
      if (e.key === 'k') settle('kept'); else if (e.key === 'c') settle('contested'); else if (e.key === 'x') settle('rubbed'); else return;
      e.preventDefault(); e.stopImmediatePropagation();
    };
    document.addEventListener('keydown', onKey, true);
    me.unkey = () => document.removeEventListener('keydown', onKey, true);
    me.settle = settle;
  }

  /* the gloss turns back into its author's hand and goes to Book V */
  function travel(res, agent) {
    if (LG.reduced()) return;
    const body = res.querySelector('.body'); if (!body) return;
    const r = body.getBoundingClientRect();
    const ghost = el('div', { class: 'traveller slip ' + agent, style: { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', padding: 0 } });
    const b = body.cloneNode(true); ghost.append(b);
    document.body.append(ghost);
    LG.Asemic.veil(b, agent);
    const mark = LG.$('#edge .mark[data-book="agent-memory"]');
    const mr = mark ? mark.getBoundingClientRect() : { left: window.innerWidth - 40, top: 460, width: 40, height: 70 };
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const dx = mr.left + mr.width * 0.5 - (r.left + r.width), dy = mr.top + mr.height * 0.4 - r.top;
      ghost.style.transform = 'translate(' + dx + 'px,' + dy + 'px) scale(.12)'; ghost.style.opacity = '.0';
    }));
    setTimeout(() => { ghost.remove(); if (mark) { mark.classList.add('on'); setTimeout(() => LG.refreshEdge(), 500); } }, 1000);
  }

  function abort() {
    if (!live) return;
    const l = live; live = null;
    if (l.writer && l.writer.cancel) l.writer.cancel();
    if (l.leader) l.leader.remove();
    if (l.unkey) l.unkey();
    if (l.slip && l.slip.isConnected) l.slip.remove();
    if (l.ctx) Array.from(l.ctx.margin.children).forEach((c) => c.classList.remove('dim'));
  }

  LG.Summon = { compose, run, abort, improvise, isLive: () => !!live, TEMPER };
})();

// summon.js — the summoning ritual, shared by the Reader and the Studio.
// A summons is a "pull": an agent's screen laid onto the page beside the words it was called to.
// ask → expose → develop (text arrives behind a developer front, coarse first) → pulled → kept / contested / killed.
(function () {
  'use strict';
  const A = PP.A, h = PP.h, esc = PP.esc;
  const SM = (PP.Summon = { active: null, n: 0 });

  /* ---------- margin layout: items hang at the line of their anchor and never overlap ---------- */
  PP.layoutMargin = function (layer, gap = 16) {
    if (!layer) return;
    const base = layer.getBoundingClientRect().top;
    const items = [...layer.children].filter(el => !el.hidden && getComputedStyle(el).display !== 'none');
    for (const el of items) {
      const a = el._anchor && el._anchor.isConnected ? el._anchor : null;
      el._want = a ? a.getBoundingClientRect().top - base + (el._dy || 0) : (el._want || 0);
    }
    items.sort((a, b) => a._want - b._want || (a._ord || 0) - (b._ord || 0));
    let y = -1e9;
    for (const el of items) {
      const top = Math.max(el._want, y);
      el.style.top = Math.round(top) + 'px';
      y = top + el.offsetHeight + gap;
    }
    layer.style.minHeight = Math.max(0, y) + 'px';
  };

  /* ---------- scripts: what an agent says when called to a place ---------- */
  const HEDGE = /\b(I am less sure|I am not sure|less sure of|I think (he|she|it|the)\b[^.]*\bmay\b|may well|might well|might be|perhaps|I would say|I suspect|possibly|one reader’s ear|cannot tell|not established|I do not know|I may be|seems to me|I am guessing|could be)\b/i;
  const DEEP = /\b(does not survive|half of (it|this)|I withdraw|unverified|I have not checked|a guess)\b/i;
  const CARRY = /\b(I am less sure|less sure of)\b/i;
  const SURE = /\b(I am fairly confident|I am confident|It is right|Counted|verified)\b/i;
  // split a paragraph into sentences, each with the grade its hedging earns
  SM.grade = function (para) {
    const parts = para.match(/[^.!?…]+(?:[.!?…]+[”’)]*\s*|$)/g) || [para];
    let carry = false;
    return parts.filter(s => s.trim()).map(s => {
      let g = '';
      if (CARRY.test(s)) carry = true;
      if (DEEP.test(s) || carry) g = 'g50'; else if (HEDGE.test(s) && !SURE.test(s)) g = 'g35';
      return { text: s, g };
    });
  };

  const words = s => (s.toLowerCase().match(/[a-zà-ÿ’'-]{3,}/g) || []);
  const STOP = new Set('the and that with for was his her had not but they this from were all which one would there their what has have been him its you who when out are any into more than then them these some could only very upon such those over about after before where while though thou thy thee here said did shall may might must can will our your she too now how most much many'.split(' '));

  function codexCount(ref, quote, prompt) {
    const e = A.entry(ref);
    const tid = e && (e.type === 'block' || e.type === 'footnote') ? e.parent : ref;
    const ws = words(quote).filter(w => !STOP.has(w));
    // the term: a word she quoted or named in the question, if the text has it; else the longest word of the selection
    const doc = (A.textOf(tid) || '').toLowerCase();
    const quoted = prompt && (prompt.match(/[“"‘']([^”"’']{2,30})[”"’']/) || [])[1];
    const cand = prompt ? words(prompt).filter(w => !STOP.has(w) && !/^(often|say|said|word|used?|else|times|count|where|write|written|does|appear|have|how|many)$/.test(w)) : [];
    const named = cand.filter(w => doc.includes(w)).pop() || cand.pop() || null;
    const pick = (quoted && quoted.toLowerCase()) || named || ws.sort((a, b) => b.length - a.length)[0] || words(quote)[0] || quote.trim().toLowerCase();
    const re = new RegExp('\\b' + pick.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'gi');
    const hits = [];
    let blocks = [];
    const item = A.get(tid);
    if (item && item.blocks) blocks = item.blocks.map(b => ({ n: b.n, t: A.textOf(b.id) }));
    else if (item && item.text) blocks = item.text.map((t, i) => ({ n: i + 1, t }));
    let total = 0, totalWords = 0;
    for (const b of blocks) { const m = b.t.match(re); totalWords += A.wordCount(b.t); if (m) { total += m.length; hits.push(`¶${b.n}${m.length > 1 ? ' ×' + m.length : ''}`); } }
    // other places on file
    let elsewhere = 0, where = [];
    for (const ms of A.manuscripts) for (const c of ms.chapters) {
      if (c.id === tid) continue;
      const t = (c.text || c.opening || []).join(' '); const m = t.match(re);
      if (m) { elsewhere += m.length; where.push(`${ms.title} ${c.n}${c.text ? '' : ' (opening only)'} ×${m.length}`); }
    }
    const sent = quote.split(/[.!?]+/).filter(s => s.trim()), mean = sent.length ? Math.round(A.wordCount(quote) / sent.length) : A.wordCount(quote);
    return {
      conf: 0.97, memory: ['cx-r-01'],
      response: [
        `Counted, not interpreted. Search term: “${pick}”, whole word, case-insensitive, in ${A.label(tid) || tid} as it stands at HEAD.`,
        `${total} instance${total === 1 ? '' : 's'} in ${blocks.length} blocks (${totalWords.toLocaleString('en-GB')} words): ${hits.length ? hits.join(', ') : 'none'}. The words you selected run to ${A.wordCount(quote)}, in ${sent.length || 1} sentence${sent.length === 1 ? '' : 's'}; mean ${mean} to the sentence.`,
        where.length ? `Elsewhere in the three repositories, in the files I hold text for: ${where.slice(0, 6).join('; ')}. Where I hold only an opening the count is a floor.` : `No other instance in the manuscript files I hold text for. I hold complete text for three chapters and openings for twelve, so that is a floor and not a finding.`,
        `I have stopped at the count. Whether ${total > 3 ? 'the recurrence' : 'the rarity'} means anything is not something the method can say.`,
      ],
      gloss: `“${pick}”: ${total} in this text (${hits.slice(0, 5).join(', ') || 'none'}); ${elsewhere} elsewhere on file. Count only. — Codex`,
      crossrefs: [],
    };
  }

  function nearestNote(ref) {
    const anns = A.annotationsOn(ref).filter(a => a.note);
    return anns.length ? anns[anns.length - 1] : null;
  }

  function claudeFirst(ref, quote) {
    const n = nearestNote(ref), wc = A.wordCount(quote), lab = A.label(ref) || ref;
    const first = quote.trim().split(/\s+/).slice(0, 3).join(' '), last = quote.trim().split(/\s+/).slice(-3).join(' ');
    return {
      conf: 0.55, memory: [],
      response: [
        `I have nothing in my notes anchored to these words, so this is a first reading and I will mark it as one.`,
        `What I can say from the page: you have taken ${wc} words of ${lab}, from “${first}” to “${last}”. ${wc < 9 ? 'A span this short is usually a hinge: the sentence turns on it and you want to know which way.' : 'A span this long is usually a movement and not a phrase; I would ask what it is doing before asking what it means.'}`,
        n ? `Your own latest mark on this block is from ${A.formatDate(n.date)}: “${n.note.replace(/\*/g, '')}” I would start from that and not from me.` : `You have not written on this block before. That is itself unusual in a chapter you have marked this heavily.`,
        `I think the phrase may be carrying more of the paragraph’s argument than its length suggests, but I am less sure of that than I would like to be. Ask me what it is doing, with a second passage to set it against, and I can be checked.`,
      ],
      gloss: `First reading only, unanchored in memory: the selection reads as ${wc < 9 ? 'a hinge' : 'a movement'}; set it against a second passage before trusting this. — Claude`,
      crossrefs: n ? [{ from: ref, to: n.id, label: `her note, ${n.date.slice(0, 4)}` }] : [],
    };
  }

  function antigravitySideways(ref, quote) {
    const e = A.entry(ref), parent = e && (typeof e.parent === 'string' ? A.get(e.parent) : e.item), work = parent && (A.get(parent.workId) || parent);
    const motifs = (work && work.motifs) || (e && e.item.motifs) || ['m-whiteness'];
    const m = A.get(motifs[0]) || A.motifs[0], by = A.byMotif(m.id);
    const others = by.works.filter(w => !work || w.id !== work.id).slice(0, 3);
    return {
      conf: 0.4, memory: [],
      response: [
        `Sideways from here, and unverified: I have not been asked this before, so what follows is where I would start looking and not what I found.`,
        `The words sit under what you call “${m.name}” (${m.gloss.replace(/\.$/, '')}). On your own shelf that thought also runs through ${others.map(w => w.short).join(', ') || 'nothing else I can name'}.`,
        others[0] ? `Of ${others[0].short} you wrote: “${others[0].note}” That is the nearest thing in the archive with the same shape, and it could be a coincidence of vocabulary.` : `I have no second object with this shape yet.`,
        `Half of this will not survive. Give me a day with the instrument behind the image (what was measured, with what, and who paid for it) and I will bring back the part that holds its weight, and say which part did not.`,
      ],
      gloss: `Unverified lead: the same shape as ${others[0] ? others[0].short : 'nothing yet'}, under “${m.name}”. To be checked against the instrument before it is trusted. — Antigravity`,
      crossrefs: others.slice(0, 2).map(w => ({ from: ref, to: w.id, label: w.short })),
    };
  }

  // The best script for an agent called to (ref, quote): a recorded summons, else a filed reading, else a first answer.
  SM.script = function (agent, ref, quote, prompt) {
    const overlap = (a, b) => a.includes(b) || b.includes(a) || words(a).filter(w => words(b).includes(w) && !STOP.has(w)).length >= 3;
    let s = A.summons.find(x => x.agent === agent && x.anchor.ref === ref && overlap(x.anchor.quote, quote));
    if (s) {
      const mem = s.residue.memory.map(id => A.get(id)).find(m => m && m.confidence != null);
      return { id: s.id, response: s.response, followups: s.followups, gloss: s.residue.gloss, crossrefs: s.residue.crossrefs,
        memory: s.residue.memory, conf: mem ? mem.confidence : agent === 'codex' ? 0.95 : 0.7, recorded: s.date };
    }
    const ag = A.agent(agent);
    const it = ag.memory.interpretations.find(i => i.target === ref) ||
      ag.memory.interpretations.find(i => ref.startsWith(i.target + ':'));
    if (it && agent !== 'codex') {
      const sents = it.text.match(/[^.!?]+[.!?]+[”’)]*\s*/g) || [it.text];
      const cut = Math.ceil(sents.length / 2);
      return { id: it.id, response: [`I have a note on this, filed ${A.formatDate(it.date)} under “${it.title}”. It still seems right to me, at ${it.confidence.toFixed(2)}.`,
        sents.slice(0, cut).join('').trim(), sents.slice(cut).join('').trim()].filter(Boolean),
        followups: [], gloss: sents[0].trim() + ` — ${ag.short}`, crossrefs: [{ from: ref, to: it.id, label: `filed as ${it.id}` }], memory: [it.id], conf: it.confidence };
    }
    if (agent === 'codex') return codexCount(ref, quote, prompt);
    if (agent === 'claude') return claudeFirst(ref, quote);
    return antigravitySideways(ref, quote);
  };

  /* ---------- streaming: language in progressive scan ---------- */
  async function stream(body, paras, run) {
    const tail = [];
    let count = 0;
    for (const para of paras) {
      const p = h('p'); body.append(p);
      for (const sent of SM.grade(para)) {
        const sp = h('span', { class: 's ' + sent.g }); p.append(sp);
        // tokens: words with their trailing space; *italic* runs flagged
        const toks = [];
        sent.text.split(/(\*[^*]+\*)/).forEach((seg, i) => {
          const it = i % 2 === 1; if (it) seg = seg.slice(1, -1);
          (seg.match(/\S+\s*|\s+/g) || []).forEach(w => toks.push({ w, it }));
        });
        for (const t of toks) {
          if (run.dead) return;
          const w = h('span', { class: 'w g100' + (t.it ? ' em' : '') }, t.w);
          sp.append(w); tail.push(w); count++;
          if (tail.length > 2) { const a = tail[tail.length - 3]; a.classList.replace('g100', 'g50'); }
          if (tail.length > 5) { const a = tail[tail.length - 6]; a.classList.replace('g50', 'g20'); }
          if (tail.length > 9) { const a = tail.shift(); a.classList.remove('g20'); }
          if (count % 6 === 0 && run.relayout) run.relayout();
          let d = 10 + t.w.length * 2.4;
          if (/[.!?…][”’)]*\s*$/.test(t.w)) d += 90; else if (/[,;:]\s*$/.test(t.w)) d += 30;
          if (!run.skip) await SCR.wait(d);
        }
      }
      if (!run.skip) await SCR.wait(150);
    }
    for (const w of tail) w.classList.remove('g100', 'g50', 'g20');
    if (run.relayout) run.relayout();
  }

  /* ---------- a kept gloss, from its record ---------- */
  SM.glossFrom = function (r) {
    const scr = SCR.agentScreen[r.agent], name = PP.agentName[r.agent];
    const g = h('div', { class: 'mi gloss kept', 'data-agent': r.agent, 'data-state': r.state, 'data-rec': r.id });
    g._ord = -1;
    [h('i', { class: 'bar scr', 'data-scr': scr, 'data-k': String(r.conf) }),
      r.state === 'contested' ? h('i', { class: 'bar ghost scr', 'data-scr': scr, 'data-k': String(r.conf) }) : null,
      h('div', { class: 'mi-h bit' }, `${name} · GLOSS · ${r.conf.toFixed(2)} · ${PP.bitDate(r.date)}${r.state === 'contested' ? ' · CONTESTED' : ' · KEPT'}`),
      h('div', { class: 'mi-t rd ' + PP.grade(r.conf) }, r.gloss),
      r.herLine ? h('div', { class: 'mi-her' }, r.herLine, h('span', { class: 'sc' }, ' · ' + PP.softDate(r.date))) : null,
      r.crossrefs.length ? h('div', { class: 'mi-refs rd' }, r.crossrefs.map(c => h('a', { href: PP.hrefOf(c.to) || '#', 'data-st': 'CROSS-REFERENCE · ' + (A.label(c.to) || c.to).toUpperCase() }, '→ ' + c.label))) : null,
      r.memory.length ? h('div', { class: 'mi-mem bit q' }, 'WRITTEN TO MEMORY · ' + r.memory.join(' · ').toUpperCase()) : null].forEach(k => k && g.append(k));
    return g;
  };

  /* ---------- the pull ---------- */
  // o: { layer, anchorEls, ref, quote, surface, relayout, agent?, prompt?, auto?, script?, onDone? }
  SM.open = function (o) {
    if (SM.active) SM.active.close(true);
    const run = { id: 'run-' + (++SM.n), o, state: 'asking', agent: o.agent || null, relayout: o.relayout, dead: false, skip: false };
    const el = (run.el = h('div', { class: 'mi plate', 'data-state': 'asking' }));
    el._anchor = o.anchorEls[0]; el._ord = -1; el._dy = -4;
    const ask = h('div', { class: 'pl-ask' });
    const input = h('span', { class: 'pl-in', contenteditable: 'plaintext-only', spellcheck: 'false' });
    const sug = h('div', { class: 'pl-sug bit' });
    const body = h('div', { class: 'pl-body rd' });
    const front = h('i', { class: 'pl-front scr' });
    const col = h('div', { class: 'pl-col bit' });
    const acts = h('div', { class: 'pl-acts bit' });
    ask.append(input); el.append(ask, sug, body, front, col, acts);
    o.layer.append(el);
    o.anchorEls.forEach(a => a.classList.add('sum', 'sum-pending'));
    SM.active = run;

    const agents = A.agents;
    const drawSug = () => {
      const m = input.textContent.match(/^@(\w*)/), q = m ? m[1].toLowerCase() : '';
      sug.innerHTML = '';
      agents.forEach(a => {
        const on = a.id.startsWith(q) && q.length > 0, off = q.length > 0 && !a.id.startsWith(q);
        const row = h('button', { class: 'sug' + (on ? ' on' : '') + (off ? ' off' : ''), 'data-agent': a.id,
          'data-st': `${a.name.toUpperCase()} · ${a.temperament.toUpperCase()} · ${SCR.screenName[SCR.agentScreen[a.id]]}` },
          h('i', { class: 'scr', 'data-scr': SCR.agentScreen[a.id], 'data-k': on ? '0.65' : '0.3' }),
          h('span', null, '@' + a.id), h('span', { class: 'q' }, a.temperament.replace('The ', '')));
        row.addEventListener('mousedown', ev => { ev.preventDefault(); complete(a.id); });
        sug.append(row);
      });
      SCR.scan(sug);
      if (run.relayout) run.relayout();
    };
    const complete = id => {
      const rest = input.textContent.replace(/^@\w*\s*/, '');
      input.textContent = '@' + id + ' ' + rest;
      const r = document.createRange(); r.selectNodeContents(input); r.collapse(false);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      drawSug();
    };
    const send = () => {
      const txt = input.textContent.trim(), m = txt.match(/^@(\w+)/);
      let id = m && agents.find(a => a.id.startsWith(m[1].toLowerCase()));
      if (!id) id = agents.find(a => a.id === (o.agent || 'claude'));
      run.agent = id.id; run.prompt = txt.replace(/^@\w+\s*/, '') || 'what is this doing?';
      go();
    };
    input.addEventListener('input', drawSug);
    input.addEventListener('keydown', ev => {
      ev.stopPropagation();
      if (ev.key === 'Enter') { ev.preventDefault(); send(); }
      else if (ev.key === 'Tab') { ev.preventDefault(); const m = input.textContent.match(/^@(\w*)/); const a = agents.find(x => x.id.startsWith(m ? m[1].toLowerCase() : '')) || agents[0]; complete(a.id); }
      else if (ev.key === 'Escape') { ev.preventDefault(); run.close(true); }
    });

    run.close = function (silent) {
      run.dead = true;
      if (run.state === 'asking' || silent) {
        o.anchorEls.forEach(a => a.classList.remove('sum', 'sum-pending', 'sum-dot', 'sum-line', 'sum-stipple'));
        if (run.state === 'asking' && o.onCancel) o.onCancel(run);
        el.remove();
      }
      if (SM.active === run) SM.active = null;
      if (run.relayout) run.relayout();
    };

    async function go() {
      const scr = SCR.agentScreen[run.agent], name = PP.agentName[run.agent];
      el.dataset.agent = run.agent; el.dataset.state = run.state = 'exposing';
      const sc = (run.script = o.script || SM.script(run.agent, o.ref, o.quote, run.prompt));
      ask.innerHTML = '';
      ask.append(h('span', { class: 'pl-who bit' }, h('i', { class: 'scr', 'data-scr': scr, 'data-k': '0.65' }), name), h('span', { class: 'pl-q' }, run.prompt));
      sug.remove(); SCR.scan(ask);
      o.anchorEls.forEach(a => { a.classList.remove('sum-pending'); a.classList.add('sum-' + scr); a.dataset.run = run.id; });
      PP.status(`EXPOSING · ${name} · ${SCR.screenName[scr]} · ${o.ref.toUpperCase()}`);
      if (run.relayout) run.relayout();
      // one deliberate movement at the moment of summoning, so the whole pull will fit; then the page is still
      if (o.ensureRoom) o.ensureRoom(el, 170 + sc.response.join(' ').length / 58 * 25.5 + sc.response.length * 12);
      // the developer front: a band of the agent's screen that runs ahead of the words, never under them
      const beat = [0.10, 0.18, 0.28, 0.40, 0.28, 0.18];
      let fi = 0; const pulse = setInterval(() => { if (run.dead) return clearInterval(pulse); SCR.fill(front, scr, beat[fi++ % beat.length], 1); }, 1000 / 12);
      SCR.fill(front, scr, 0.1, 1);
      await SCR.wait(o.auto ? 700 : 900);
      if (run.dead) return clearInterval(pulse);
      el.dataset.state = run.state = 'developing';
      PP.status(`DEVELOPING · ${name} · TEXT ARRIVES COARSE AND RESOLVES · HEDGED SENTENCES STAY BITTEN`);
      await stream(body, sc.response, run);
      clearInterval(pulse);
      if (run.dead) return;
      pulled();
    }

    function pulled() {
      const sc = run.script, scr = SCR.agentScreen[run.agent], name = PP.agentName[run.agent];
      el.dataset.state = run.state = 'pulled';
      SCR.fill(front, scr, sc.conf, 1);
      const wc = A.wordCount(sc.response.join(' '));
      col.innerHTML = `<span>${name} · ${SCR.screenName[scr]} · ${PP.bitDate(sc.recorded || A.meta.today)}</span><span>${wc} WORDS · CONF ${sc.conf.toFixed(2)}${sc.id ? ' · ' + sc.id.toUpperCase() : ''}</span>`;
      acts.innerHTML = '';
      acts.append(
        h('button', { class: 'mark', onclick: keep, 'data-st': 'KEEP · PASS THIS PULL: IT REDUCES TO ITS GLOSS AND IS WRITTEN TO ' + name + '’S MEMORY' }, 'KEEP ', h('kbd', null, 'ENTER')),
        h('button', { class: 'mark h', onclick: contest, 'data-st': 'CONTEST · ANSWER IT IN YOUR OWN HAND; THE GLOSS WILL PRINT OUT OF REGISTER' }, 'CONTEST ', h('kbd', null, 'C')),
        h('button', { class: 'mark', onclick: kill, 'data-st': 'KILL · THE INK IS REMOVED; ONLY THE FACT OF THE SUMMONS IS KEPT' }, 'KILL ', h('kbd', null, 'X')));
      PP.status(`PULLED · ${name} · ${wc} WORDS · ENTER KEEP · C CONTEST · X KILL`, 5000);
      if (run.relayout) run.relayout();
      acts.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      if (o.onPulled) o.onPulled(run);
    }

    // a kept pull is recorded in the session's state, so the gloss is reprinted wherever its passage is
    function glossEl(state, herLine) {
      const sc = run.script, a0 = o.anchorEls[0], blk = a0 && a0.closest('[data-id]'), p = a0 && a0.closest('p');
      const rec = { id: run.id, script: sc.id || null, surface: o.surface, ref: o.ref, block: blk ? blk.dataset.id : null,
        para: p && p.parentNode ? [...p.parentNode.children].indexOf(p) : -1, quote: o.quote, agent: run.agent, conf: sc.conf,
        gloss: sc.gloss.replace(/\s*—\s*\w+\s*$/, ''), herLine: herLine || null, crossrefs: sc.crossrefs || [], memory: sc.memory || [], state, date: A.meta.today };
      run.rec = rec;
      const g = SM.glossFrom(rec);
      g._anchor = el._anchor; g._ord = -1;
      return g;
    }

    async function keep() {
      if (run.state !== 'pulled' && run.state !== 'answered') return;
      run.state = 'kept';
      const g = glossEl(run.herLine ? 'contested' : 'kept', run.herLine);
      await SCR.dissolve(el, () => { el.replaceWith(g); SCR.scan(g); if (run.relayout) run.relayout(); return g; }, { frames: 3, cell: 4 });
      SM.active = null;
      (run.script.memory || []).forEach(id => { PP.state.kept[id] = true; });
      if (run.rec) { PP.state.glosses.push(run.rec); PP.save(); }
      // the memory item being written: one cell travels to the agent's patch on the control strip
      const patch = document.querySelector(`#strip .patch[data-p="${run.agent}"] .ramp`), bar = g.querySelector('.bar');
      if (patch && bar) {
        PP.status(`WRITING TO ${PP.agentName[run.agent]}’S MEMORY · ${(run.script.memory || []).join(' · ').toUpperCase() || 'ONE ITEM'}`, 2600);
        await PP.fly(bar.getBoundingClientRect(), patch.getBoundingClientRect(), { screen: SCR.agentScreen[run.agent], k: run.script.conf });
        PP.flash(patch.parentNode);
      }
      if (o.onDone) o.onDone(run, 'kept');
    }

    function contest() {
      if (run.state !== 'pulled') return;
      const sc = run.script, fu = (sc.followups || []), mine = fu.find(f => f.who === 'ines'), theirs = fu.find(f => f.who !== 'ines');
      run.state = 'contesting'; el.dataset.state = 'contesting';
      acts.innerHTML = '';
      const line = h('div', { class: 'pl-her' });
      const inp = h('span', { class: 'pl-in', contenteditable: 'plaintext-only', spellcheck: 'false' }, mine ? mine.text : '');
      line.append(inp); el.insertBefore(line, front);
      if (run.relayout) run.relayout();
      inp.focus();
      const r = document.createRange(); r.selectNodeContents(inp); getSelection().removeAllRanges(); getSelection().addRange(r);
      PP.status('CONTEST · YOUR LINE, IN YOUR HAND · ENTER SENDS', 4000);
      setTimeout(() => front.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 30);
      inp.addEventListener('keydown', async ev => {
        ev.stopPropagation();
        if (ev.key === 'Escape') { ev.preventDefault(); line.remove(); run.state = 'pulled'; pulled(); return; }
        if (ev.key !== 'Enter') return;
        ev.preventDefault();
        run.herLine = inp.textContent.trim() || 'No.';
        inp.removeAttribute('contenteditable'); inp.blur(); getSelection().removeAllRanges();
        const reply = h('div', { class: 'pl-body rd pl-reply' }); el.insertBefore(reply, front);
        const scr = SCR.agentScreen[run.agent];
        el.dataset.state = 'developing';
        const lower = Math.max(0.05, sc.conf - 0.15);
        const say = theirs ? theirs.text : `Noted against this reading, in your words. I am keeping the observation and lowering my confidence in the join from ${sc.conf.toFixed(2)} to ${lower.toFixed(2)}.`;
        const beat = [0.12, 0.22, 0.34, 0.22]; let fi = 0;
        const pulse = setInterval(() => SCR.fill(front, scr, beat[fi++ % 4], 1), 1000 / 12);
        await SCR.wait(500);
        await stream(reply, [say], run);
        clearInterval(pulse);
        if (!theirs) sc.conf = lower;
        SCR.fill(front, scr, sc.conf, 1);
        el.dataset.state = 'pulled'; run.state = 'answered';
        acts.append(h('button', { class: 'mark', onclick: keep, 'data-st': 'KEEP AS CONTESTED · THE GLOSS PRINTS OUT OF REGISTER, WITH YOUR LINE' }, 'KEEP, CONTESTED ', h('kbd', null, 'ENTER')),
          h('button', { class: 'mark', onclick: kill }, 'KILL ', h('kbd', null, 'X')));
        if (run.relayout) run.relayout();
        acts.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
    }

    async function kill() {
      if (run.state === 'kept') return;
      run.dead = true; run.state = 'killed';
      const scr = SCR.agentScreen[run.agent], name = PP.agentName[run.agent];
      const v = h('i', { class: 'veil' }); el.style.position = 'absolute'; el.append(v);
      // de-rez: the pull loses resolution until there is nothing to read
      await SCR.steps(5, i => SCR.fill(v, 'bayer', i / 5, [1, 2, 4, 8, 16][i - 1]));
      const k = h('div', { class: 'mi killed', 'data-agent': run.agent });
      k._anchor = el._anchor; k._ord = -1;
      k.append(h('i', { class: 'cell' }), h('span', { class: 'bit q' }, `${name} · SUMMONED ${PP.bitDate(A.meta.today)} · KILLED · NO INK KEPT`));
      el.replaceWith(k);
      o.anchorEls.forEach(a => a.classList.remove('sum', 'sum-dot', 'sum-line', 'sum-stipple'));
      SM.active = null;
      if (run.relayout) run.relayout();
      if (o.onDone) o.onDone(run, 'killed');
    }
    run.keep = keep; run.contest = contest; run.kill = kill;

    // start
    if (o.auto) {
      run.agent = o.agent; run.prompt = (o.prompt || '').replace(/^@\w+\s*/, '');
      input.textContent = ''; drawSug();
      (async () => {
        const full = o.prompt || '@' + o.agent;
        for (let i = 1; i <= full.length; i++) { if (run.dead) return; input.textContent = full.slice(0, i); if (i < 9) drawSug(); await SCR.wait(i < 8 ? 55 : 16); }
        await SCR.wait(260);
        if (!run.dead) go();
      })();
    } else {
      input.textContent = '@' + (o.agent ? o.agent + ' ' : '');
      drawSug();
      setTimeout(() => { input.focus(); const r = document.createRange(); r.selectNodeContents(input); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }, 0);
    }
    if (run.relayout) run.relayout();
    return run;
  };

  // keys while a pull is on the page (called by the surface)
  SM.keys = function (e, typing) {
    const run = SM.active;
    if (!run || typing) return false;
    if (run.state === 'pulled' || run.state === 'answered') {
      if (e.key === 'Enter') { run.keep(); return true; }
      if (e.key === 'c' && run.state === 'pulled') { run.contest(); return true; }
      if (e.key === 'x') { run.kill(); return true; }
      if (e.key === 'Escape') { run.keep(); return true; }
    }
    if (run.state === 'developing' && (e.key === 'Escape' || e.key === ' ')) { run.skip = true; return true; }
    return false;
  };
})();

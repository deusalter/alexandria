/* Zwischenraum — summoning.
   Her question is a buff slip pinned to the cloth, level with the passage. The answer develops as a
   sheet of film across a fixed interval from the paper. Develop, stop, fix: an unfixed answer does not last. */
(function () {
  'use strict';
  const Z = window.Z, A = Z.A, h = Z.h, esc = Z.esc;
  const S = Z.summon = {};
  const ORDER = ['claude', 'codex', 'antigravity'];

  const stripSig = (g) => g.replace(/\s+—\s+(Claude|Codex|Antigravity)\s*$/, '');
  const clampQuote = (q, n) => { const w = q.split(/\s+/); return w.length > n ? w.slice(0, n).join(' ') + '…' : q; };
  /* words of a paragraph, each knowing whether it is italic (light markdown) */
  function tokens(par) {
    let em = false; return par.split(/(\s+)/).filter((w) => w.trim()).map((w) => {
      let t = w, open = false; if (t.startsWith('*')) { em = true; t = t.slice(1); }
      const was = em; if (/\*[^\w]*$/.test(t)) { t = t.replace('*', ''); em = false; }
      return { t, em: was };
    });
  }
  const agentOf = (text) => { const m = text.match(/@(\w*)/); if (!m) return null; const p = m[1].toLowerCase(); if (!p) return null; return ORDER.find((a) => a.startsWith(p)) || null; };

  /* ---------- scripted answers when the corpus has none for this span ---------- */
  function fallback(agent, T, quote) {
    const doc = T.doc, ms = T.mode === 'ms', label = ms ? `chapter ${doc.n}` : doc.label, date = A.meta.today;
    if (agent === 'codex') {
      const stop = /^(which|there|their|would|could|should|about|these|those|where|while|being|after|before|other|still|never|every|under|again)$/i;
      const cand = (quote.match(/[A-Za-z’']{4,}/g) || []).filter((w) => !stop.test(w)).sort((a, b) => b.length - a.length)[0] || 'white';
      const word = cand.toLowerCase().replace(/(ness|ed|ing|s)$/, ''), re = new RegExp('\\b' + word, 'gi');
      const paras = ms ? (doc.text || doc.opening || []).map((t, i) => ({ n: i + 1, t })) : doc.blocks.map((b) => ({ n: b.n, t: A.textOf(b.id) }));
      const counts = paras.map((p) => ({ n: p.n, c: (p.t.match(re) || []).length })).filter((p) => p.c), total = counts.reduce((a, p) => a + p.c, 0), words = paras.reduce((a, p) => a + p.t.split(/\s+/).length, 0);
      const top = counts.slice().sort((a, b) => b.c - a.c).slice(0, 5).sort((a, b) => a.n - b.n).map((p) => `¶${p.n} (${p.c})`).join(', ');
      return {
        response: [
          `Counted, not interpreted. The stem “${word}” occurs ${total} time${total === 1 ? '' : 's'} in ${label} (${Z.words(words)} words as it stands on the table), which is ${(total / words * 1000).toFixed(1)}‰. It falls in ${counts.length} of ${paras.length} paragraphs. Densest: ${top || 'none'}.`,
          `Method: case-insensitive match on the stem at a word boundary, so derivatives are included and compounds are not. The span you marked is ${quote.split(/\s+/).length} words long.`,
          ms ? `This is the text as it stands unfixed on the table, not HEAD. I can list every instance with its sentence and the commit in which it first appeared. I have not said what the number means.` : `I can list every instance with its sentence, checked against the edition on the shelf. I have not said what the number means.`,
        ],
        gloss: `“${word}”: ${total} in ${label}, in ${counts.length} of ${paras.length} paragraphs; densest ${top.split(',')[0] || '—'}. Counted ${Z.rdate(date)}. Not interpreted.`,
        followups: [{ who: 'codex', text: `Then the concordance is attached to this strip: ${total} rows, sortable by paragraph. Where I stopped is a choice; I have noted that too.` }], memory: [],
      };
    }
    if (agent === 'antigravity') return {
      response: [
        'Sideways, then, and expect half of it not to hold.',
        `The shape I see in “${clampQuote(quote, 9)}” is a thing known only by a report of it. Hydrography has a word for that: a *vigia*, a danger sighted once and never examined, which stays on the chart because nobody will take the responsibility of removing it. The Admiralty kept some of them for a century.`,
        'I cannot tell you whether that is what the sentence means. I can suggest something to do: copy the sentence out by hand, with the 4H, and notice which word your hand wants to change. That is an instrument too, and a cheaper one than I am.',
      ],
      gloss: 'A thing known only by a report of it: compare the vigia, a danger sighted once and kept on the chart because nobody will take it off. Half of this may not hold.',
      followups: [{ who: 'antigravity', text: 'Then it goes on the list of misses, with the date. I would rather show it and have it thrown out.' }], memory: [],
    };
    const blk = T.rangeFor ? null : null; const n = quote.split(/\s+/).length;
    return {
      response: [
        'I have no earlier reading of this span in my notebook, so this is a first reading and I hold it at about even odds.',
        `What can be checked against the page: the span is ${n} words, and it ${/\?\s*$/.test(quote) ? 'is a question, which here is a way of asserting without being answerable' : / not |n’t |never|no /.test(quote) ? 'turns on a negative, so that what it denies is kept in view while it is denied' : 'is flatly declarative where the sentences round it qualify'}. I would ask what it does that the sentence before it had not already done. If the answer is “nothing”, it is emphasis; if it changes who is answerable for the thought, it is the hinge.`,
        'That is observation up to the semicolon and inference after it. If the reading depends on something in your life, the join is mine and not yours.',
      ],
      gloss: `First reading, at even odds: ${n} words that ${/\?\s*$/.test(quote) ? 'assert by asking' : 'declare where their neighbours qualify'}. Ask what the span does that the sentence before had not already done.`,
      followups: [{ who: 'claude', text: 'That is fair. I will lower it to four in ten and leave the note where you can strike it.' }], memory: [],
    };
  }
  S.scriptFor = (T, agent, ref, quote) => A.summons.find((s) => s.agent === agent && s.anchor.ref === ref && (quote.includes(s.anchor.quote.slice(0, 24).replace(/\*/g, '')) || s.anchor.quote.replace(/\*/g, '').includes(quote.slice(0, 24)))) || null;

  /* ---------- the stack: question slip, film, replies ---------- */
  function makeStack(T, range, ref, quote) {
    const el = h('.sstack'), ms = T.mode === 'ms';
    const st = { T, el, range, ref, quote, item: null, date: A.meta.today, composing: false };
    st.item = T.addCloth({ el, range, order: 0, dy: -6 });
    T.anchors.push(range); T.layout();
    return st;
  }
  function slip(st, cls) {
    const ms = st.T.mode === 'ms';
    const el = h('.qslip' + (cls || ''), h('.pinhead'));
    if (!cls) el.append(h('.q.' + (ms ? 'ines' : 'book'), '“' + clampQuote(st.quote, 16) + '”'));
    el.append(h('.d', `${Z.rdate(st.date)} · I.V.`));
    const ask = h('.ask'); el.append(ask);
    if (cls && st.filmEl) st.filmEl.insertBefore(el, Z.$('.ffoot', st.filmEl)); else st.el.append(el);
    return { el, ask };
  }
  function film(st, agent, small) {
    const a = Z.AGENTS[agent];
    if (small && st.filmEl && st.filmEl.dataset.agent === agent) {
      /* a second exposure on the same strip: a frame line, then the new image */
      const n = Z.$$('.frame', st.filmEl).length + 1, fr = h('.frame');
      fr.innerHTML = `<div class="fline"><span>${n}</span><span>${a.short}</span><span>${Z.rdateShort(st.date)}</span><span class="sp"></span><span class="timer"></span></div><div class="body"></div>`;
      st.filmEl.insertBefore(fr, Z.$('.ffoot', st.filmEl)); return fr;
    }
    const el = h('.film.sheet.strip' + (small ? '.small' : ''), { data: { agent } });
    el.innerHTML = Z.filmEdge(agent, st.date, '<span class="timer"></span>') + '<div class="frame first"><div class="body"></div></div>' + Z.filmFoot(agent);
    st.el.append(el); if (!st.filmEl) st.filmEl = el; return el;
  }
  /* developing: words come up the way an image comes up in the tray */
  function stream(st, filmEl, paras, opt) {
    opt = opt || {}; const body = Z.$('.body', filmEl), timer = Z.$('.timer', filmEl);
    const all = []; paras.forEach((p, pi) => tokens(p).forEach((t, i) => all.push({ ...t, pi, first: i === 0 })));
    let i = 0, cur = null, stopped = false, t0 = performance.now() - (opt.elapsed || 0);
    const put = (tok, instant) => { if (tok.first) { cur = document.createElement('p'); body.append(cur); } const w = document.createElement('span'); w.className = 'w' + (instant ? '' : ' dev'); w.innerHTML = (tok.em ? '<em>' + esc(tok.t) + '</em>' : esc(tok.t)) + ' '; cur.append(w); };
    const pre = Math.floor(all.length * (opt.prefill || 0)); while (i < pre) put(all[i++], true);
    const tick = () => { const s = Math.floor((performance.now() - t0) / 1000); timer.textContent = `DEV ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
    const clock = setInterval(tick, 250); tick();
    filmEl.classList.add('wet');
    return new Promise((res) => {
      const step = () => {
        if (stopped) return;
        if (i >= all.length) { clearInterval(clock); const s = Math.floor((performance.now() - t0) / 1000); timer.textContent = `STOP ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; filmEl.classList.remove('wet'); st.T.layout(); res(true); return; }
        const n = 1 + (Math.random() < 0.35 ? 1 : 0); for (let k = 0; k < n && i < all.length; k++) put(all[i++]);
        const last = all[i - 1], pause = i < all.length && all[i].first ? 420 : /[.;:?]$/.test(last.t) ? 150 : 0;
        if ((i & 7) === 0 || pause > 200) st.T.layout();
        st.timer = setTimeout(step, (opt.ms || 46) + Math.random() * 34 + pause);
      };
      st.stop = () => { stopped = true; clearTimeout(st.timer); clearInterval(clock); res(false); };
      step();
    });
  }
  function fkeys(st, filmEl, keys) {
    Z.$$('.fkeys', st.el).forEach((e) => e.remove());
    const el = h('.fkeys'); el.innerHTML = keys.map(([k, t, fn]) => `<button data-k="${k}"><kbd>${k}</kbd>${t}</button>`).join('');
    el.addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) keys.find((x) => x[0] === b.dataset.k)[2](); });
    st.el.append(el); st.keymap = Object.fromEntries(keys.map(([k, , fn]) => [k.toLowerCase(), fn])); st.T.layout();
  }
  function hookKeys(st) {
    st.key = (ev) => {
      if (Z.typing(ev) || ev.ctrlKey || ev.metaKey || ev.altKey) return false;
      const k = ev.key === 'Escape' ? 'esc' : ev.key.toLowerCase();
      if (st.keymap && st.keymap[k]) { st.keymap[k](); return true; }
      return false;
    };
    st.T.live = st;
  }

  /* after the film has stopped: fix, contest, discard */
  function settle(st, agent, script, prompt) {
    const filmEl = Z.$('.film.sheet:not(.small)', st.el), T = st.T; let turn = 0;
    const fix = () => { close(st); const rs = { agent, date: st.date, prompt, anchor: { ref: st.ref, quote: st.quote }, residue: { gloss: script.gloss || script.residue.gloss, crossrefs: (script.residue && script.residue.crossrefs) || [], memory: (script.residue && script.residue.memory) || script.memory || [], hypothesis: script.residue && script.residue.hypothesis } }; Z.store.addResidue(T.doc.id, rs); S.residue(T, rs, { fresh: true, range: st.range }); Z.setRebate(`${T.where} · <b>fixed</b> · a gloss stays on the cloth`); };
    const discard = () => { close(st); const rs = { agent, date: st.date, prompt, anchor: { ref: st.ref, quote: st.quote }, residue: null }; Z.store.addResidue(T.doc.id, rs, true); S.residue(T, rs, { fresh: true, range: st.range, struck: true }); Z.setRebate(`${T.where} · discarded · her question stays, struck`); };
    const contest = () => {
      Z.$$('.fkeys', st.el).forEach((e) => e.remove());
      const sl = slip(st, '.reply'); sl.ask.contentEditable = 'true'; st.composing = true; T.layout(); sl.ask.focus();
      const mine = (script.followups || []).filter((f) => f.who === 'ines')[turn]; if (mine) sl.ask.dataset.ghost = mine.text;
      sl.ask.addEventListener('keydown', async (ev) => {
        ev.stopPropagation();
        if (ev.key === 'Tab' && sl.ask.dataset.ghost && !sl.ask.textContent) { ev.preventDefault(); sl.ask.textContent = sl.ask.dataset.ghost; const r = document.createRange(); r.selectNodeContents(sl.ask); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
        if (ev.key === 'Escape') { ev.preventDefault(); sl.el.remove(); st.composing = false; offer(); }
        if (ev.key === 'Enter') { ev.preventDefault(); if (!sl.ask.textContent.trim()) return; sl.ask.contentEditable = 'false'; sl.ask.blur(); st.composing = false;
          const replies = (script.followups || []).filter((f) => f.who !== 'ines'), rep = replies[turn] || { who: agent, text: 'Noted. I have written your objection beside the reading and lowered its density.' }; turn++;
          const f = film(st, rep.who, true); T.layout(); await stream(st, f, [rep.text], { ms: 40 }); offer(); }
      });
      sl.ask.addEventListener('input', () => T.layout());
    };
    const offer = () => fkeys(st, filmEl, [['K', 'fix', fix], ['C', 'contest', contest], ['X', 'discard', discard]]);
    st.keymapExtra = { esc: discard };
    offer(); st.keymap.esc = discard;
  }
  function close(st) { st.stop && st.stop(); const T = st.T; T.anchors = T.anchors.filter((r) => r !== st.range); T.removeCloth(st.item); if (T.live === st) T.live = null; }

  /* ---------- compose by hand: select, type @ ---------- */
  S.compose = (T, o) => {
    if (T.live) close(T.live);
    const st = makeStack(T, o.range, o.ref, o.quote), sl = slip(st), ask = sl.ask;
    const who = h('.who'); ORDER.forEach((a) => who.append(h('button', { data: { a }, html: `<span class="notch-sign">${Z.notch(a)}</span>${Z.AGENTS[a].handle}` }))); sl.el.append(who);
    ask.contentEditable = 'true'; ask.textContent = o.preset || '@'; st.composing = true; hookKeys(st); T.layout();
    const caretEnd = () => { const r = document.createRange(); r.selectNodeContents(ask); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); };
    ask.focus(); caretEnd();
    const mark = () => { const a = agentOf(ask.textContent); Z.$$('button', who).forEach((b) => b.classList.toggle('on', b.dataset.a === a)); return a; };
    who.addEventListener('mousedown', (ev) => { ev.preventDefault(); const b = ev.target.closest('button'); if (!b) return; ask.textContent = ask.textContent.replace(/^@\w*\s?/, Z.AGENTS[b.dataset.a].handle + ' '); if (!/^@/.test(ask.textContent)) ask.textContent = Z.AGENTS[b.dataset.a].handle + ' ' + ask.textContent; caretEnd(); mark(); });
    ask.addEventListener('input', () => { mark(); T.layout(); });
    ask.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Tab') { ev.preventDefault(); const m = ask.textContent.match(/^@(\w*)$/); const a = agentOf(ask.textContent) || 'claude'; if (m) { ask.textContent = Z.AGENTS[a].handle + ' '; caretEnd(); mark(); } }
      if (ev.key === 'Escape') { ev.preventDefault(); close(st); window.getSelection().removeAllRanges(); if (T.mode === 'ms') T.col.focus(); }
      if (ev.key === 'Enter') {
        ev.preventDefault(); const a = mark(); if (!a) { who.classList.add('ask'); return; }
        const prompt = ask.textContent.trim(); ask.contentEditable = 'false'; ask.blur(); st.composing = false; who.remove();
        ask.innerHTML = promptHTML(prompt); window.getSelection().removeAllRanges();
        S.run(st, a, prompt);
      }
    });
    mark();
    Z.setRebate(`${T.where} · <i>summons</i> · type a name, then the question · ⏎ sends`);
    return st;
  };
  const promptHTML = (p) => esc(p).replace(/@(\w+)/g, (m, a) => { const ag = ORDER.find((x) => x === a.toLowerCase()); return ag ? `<span class="at">${m}</span>` : m; });

  S.run = async (st, agent, prompt, opt) => {
    const T = st.T, script = S.scriptFor(T, agent, st.ref, st.quote) || fallback(agent, T, st.quote);
    if (script.date && opt && opt.replay) st.date = script.date;
    const f = film(st, agent); hookKeys(st); st.keymap = { esc: () => { close(st); } }; T.layout();
    Z.setRebate(`${T.where} · <b>${Z.AGENTS[agent].name}</b> · <i>developing</i>`);
    const done = await stream(st, f, script.response, opt);
    if (!done) return;
    Z.setRebate(`${T.where} · <b>${Z.AGENTS[agent].name}</b> · stopped · K fix · C contest · X discard`);
    settle(st, agent, script, prompt);
  };

  /* ---------- replay a summons from the corpus (the #summon route) ---------- */
  S.replay = (T, s, q) => {
    const range = T.rangeFor(s.anchor.ref, s.anchor.quote); if (!range) return;
    T.scrollTo(range.getBoundingClientRect(), q.at === 'fixed' ? 300 : 190);
    if (q.at === 'fixed') { S.residue(T, s, { fresh: true, range }); return; }
    const st = makeStack(T, range, s.anchor.ref, s.anchor.quote); st.date = s.date;
    const sl = slip(st); sl.ask.innerHTML = promptHTML(s.prompt);
    if (q.at === 'answered' || q.at === 'contested') {
      const f = film(st, s.agent); const body = Z.$('.body', f); body.innerHTML = s.response.map((p) => `<p>${Z.md(p)}</p>`).join(''); Z.$('.timer', f).textContent = 'STOP 0:11'; hookKeys(st);
      if (q.at === 'contested') s.followups.forEach((fu) => { if (fu.who === 'ines') { const r = slip(st, '.reply'); r.ask.textContent = fu.text; } else { const ff = film(st, fu.who, true); Z.$('.body', ff).innerHTML = `<p>${Z.md(fu.text)}</p>`; Z.$('.timer', ff).textContent = 'STOP 0:02'; } });
      settle(st, s.agent, s, s.prompt); T.layout();
      Z.setRebate(`${T.where} · <b>${Z.AGENTS[s.agent].name}</b> · stopped · K fix · C contest · X discard`);
    } else S.run(st, s.agent, s.prompt, { prefill: q.at === 'start' ? 0 : 0.56, elapsed: q.at === 'start' ? 0 : 6400, replay: true });
  };

  /* ---------- residue: what a fixed summoning leaves on the cloth ---------- */
  S.residue = (T, s, opt) => {
    opt = opt || {}; const a = Z.AGENTS[s.agent], el = h('.residue');
    const range = opt.range || T.rangeFor(s.anchor.ref, s.anchor.quote);
    const anchorEl = range ? null : T.col;
    el.append(h('.qline' + (opt.struck ? '.struck' : ''), { html: `<span class="d">${Z.rdate(s.date)}</span> she asked ${promptHTML(s.prompt)}` }));
    if (s.residue) {
      const r = s.residue, g = h('.film.gloss', { data: { agent: s.agent } });
      g.innerHTML = Z.filmEdge(s.agent, s.date, 'gloss · fixed') + `<div class="g">${Z.md(stripSig(r.gloss))}</div>` +
        (r.hypothesis ? `<div class="filed">density of <a data-mem="${r.hypothesis.id}">${r.hypothesis.id}</a> moved ${r.hypothesis.from.toFixed(2)} to ${r.hypothesis.to.toFixed(2)}</div>` : '') +
        (r.memory && r.memory.length ? `<div class="filed">filed in its notebook · ${r.memory.map((m) => `<a data-mem="${m}">${m}</a>`).join(' · ')}</div>` : '') + Z.filmFoot(s.agent);
      el.append(g);
      if (r.crossrefs && r.crossrefs.length) {
        const nb = h('.nbs'); r.crossrefs.filter((c) => c.to !== s.anchor.ref).slice(0, 3).forEach((c) => { const m = Z.mini(c.to, c.label); m.addEventListener('click', () => T.project(A.typeOf(c.to) === 'annotation' ? A.get(c.to).target : c.to)); nb.append(m); }); el.append(nb);
      }
      /* the gloss travels to the agent's negative file */
      g.addEventListener('click', (ev) => { const m = ev.target.closest('[data-mem]'); if (!m) return; ev.stopPropagation(); const fr = g.getBoundingClientRect(); Z.carry = { mem: m.dataset.mem, rect: { left: fr.left, top: fr.top, width: fr.width, height: fr.height }, html: g.outerHTML, t: performance.now() }; Z.go(`agent-memory/${s.agent}/${m.dataset.mem}`); });
    }
    const item = T.addCloth({ el, range, anchor: anchorEl, rest: !opt.fresh, order: 1, dy: -4 });
    if (range && s.residue) { T.anchors.push(range); }
    if (opt.fresh) el.classList.add('developing');
    T.layout(); return item;
  };
})();

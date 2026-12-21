// summon.js — the summoning. Her question is written in ring I; the answer is composed in the
// agent's own region of ring II: ragged while it is being set, locked up (justified) when done.
// Scripts come from the corpus `summons`; nothing is generated.
(function () {
  'use strict';
  const { A } = App;
  let timer = 0, uid = 0;
  const Summon = {};
  window.Summon = Summon;

  // find the recorded answer that belongs here
  Summon.script = (agent, bid) => {
    const root = bid.split(':')[0];
    const s = A.summons.find(x => x.agent === agent && x.anchor.ref === bid) ||
              A.summons.find(x => x.agent === agent && (x.anchor.ref === root || x.anchor.ref.split(':')[0] === root));
    if (s) return { response: s.response, followups: s.followups, residue: s.residue, from: s.id };
    const mem = A.agent(agent).memory;
    const it = mem.interpretations.find(i => i.target === bid) || mem.interpretations.find(i => i.target.split(':')[0] === root) || mem.interpretations[0];
    const sent = it.text.split(/(?<=[.?!])\s+/);
    let gloss = '';
    for (const x of sent) { if ((gloss + ' ' + x).split(/\s+/).length > 38) break; gloss += (gloss ? ' ' : '') + x; }
    return { response: [it.text], followups: [], residue: { gloss: gloss || sent[0], memory: [it.id], crossrefs: [] }, from: it.id };
  };

  Summon.stop = () => { clearTimeout(timer); timer = 0; App.busy = false; };

  // o: { agent, bid, start, end, quote, prompt, ann, auto, speed }
  Summon.begin = (api, o) => {
    Summon.stop();
    const S = api.S;
    const sc = o.script || Summon.script(o.agent, o.bid);
    // the same recorded answer is not set twice: its residue gives way to the live answer
    if (sc.from && api.removeGloss) api.removeGloss(sc.from);
    const gl = { id: 'sm-' + (++uid), ann: o.ann && o.ann.id, agent: o.agent, bid: o.bid, start: o.start, at: o.end, lemma: App.lemma(o.quote), text: [''], live: true, kind: 'session', date: o.date || A.meta.today, cursor: true, replay: !!o.replay };
    gl.reserve = sc.response.concat(sc.followups.filter(f => f.who === o.agent).map(f => f.text));
    api.addGloss(gl);
    const L = S.live = { api, gl, sc, ann: o.ann, phase: 'composing', auto: o.auto, speed: o.speed || 1, o };
    S.anchor = { bid: o.bid, off: o.end };
    api.remake();
    S.anchor = null;
    App.busy = true;
    stream(L, sc.response, () => {
      L.phase = 'answered'; lock(L);
      if (L.auto && sc.followups.length) timer = setTimeout(() => Summon.reply(L), 900 / L.speed);
    });
  };

  // compose paragraphs word by word into gl.text
  function stream(L, paras, done) {
    const gl = L.gl;
    const base = gl.text.length - 1;
    let pi = 0, wi = 0;
    let words = paras[0].split(' ');
    gl.live = true; gl.cursor = true;
    const tick = () => {
      const n = 1 + Math.floor(Math.random() * 3);
      let pause = 30 + Math.random() * 40;
      for (let i = 0; i < n && wi < words.length; i++) {
        const w = words[wi++];
        gl.text[base + pi] += (gl.text[base + pi] ? ' ' : '') + w;
        if (/[.?!]”?$/.test(w)) { pause += 110; break; }
        if (/[,;:]$/.test(w)) pause += 30;
      }
      if (wi >= words.length) {
        pi++;
        if (pi >= paras.length) { paintGloss(L); done(); return; }
        words = paras[pi].split(' '); wi = 0; gl.text.push(''); pause += 260;
      }
      paintGloss(L);
      timer = setTimeout(tick, pause / L.speed);
    };
    timer = setTimeout(tick, 380 / L.speed);
  }
  function paintGloss(L) { L.api.repaintGlosses(); }
  // lock up the forme: the ragged composition is re-broken and justified
  function lock(L) {
    L.gl.live = false; L.gl.cursor = false;
    App.busy = false;
    L.api.repaintGlosses();
    const box = L.api.stage().querySelector('[data-id="' + L.gl.id + '"]');
    if (box) { box.classList.add('locking'); setTimeout(() => box.classList.remove('locking'), 500); }
    L.api.direct();
  }

  // the recorded follow-ups: hers go to ring I, the agent's are composed after its answer
  Summon.reply = (L) => {
    const f = L.sc.followups.slice(L.fi || 0);
    if (!f.length) return;
    L.fi = (L.fi || 0) + 1;
    const turn = f[0];
    if (turn.who === 'ines') {
      L.ann.more = (L.ann.more || []).concat(turn.text);
      L.api.repaintNotes();
      L.api.direct();
      if (f.length > 1) timer = setTimeout(() => Summon.reply(L), 700 / L.speed);
    } else {
      // another voice may answer in the same place (s-10: Claude after Codex) — it is set in its own face
      L.phase = 'composing';
      App.busy = true;
      if (turn.who !== L.gl.agent) {
        const g2 = { id: 'sm-' + (++uid), agent: turn.who, bid: L.gl.bid, start: L.gl.start, at: L.gl.at, lemma: L.gl.lemma, text: [''], live: true, kind: 'session', date: A.meta.today, cursor: true };
        L.api.addGloss(g2);
        const L2 = Object.assign({}, L, { gl: g2 });
        L.second = g2;
        L.api.remakeKeep();
        stream(L2, [turn.text], () => { g2.live = false; g2.cursor = false; App.busy = false; L.phase = 'answered'; L.api.repaintGlosses(); L.api.direct(); if (L.auto && f.length > 1) timer = setTimeout(() => Summon.reply(L), 700 / L.speed); });
        return;
      }
      L.gl.text.push('');
      stream(L, [turn.text], () => { L.phase = 'answered'; lock(L); if (L.auto && f.length > 1) timer = setTimeout(() => Summon.reply(L), 700 / L.speed); });
    }
  };

  // leaving the page mid-answer: the answer is simply all there when she comes back
  Summon.finish = (L) => {
    Summon.stop();
    if (L.gl.kind !== 'session') return;
    L.gl.text = L.gl.reserve.slice(); L.gl.live = false; L.gl.cursor = false;
    if (L.second) { L.second.live = false; L.second.cursor = false; }
    const mine = L.sc.followups.filter(f => f.who === 'ines').map(f => f.text);
    if (mine.length && !(L.ann.more || []).length) L.ann.more = mine;
  };

  // K — keep: distil to the signed residue; the full answer travels to the agent's memory
  Summon.keep = (L) => {
    Summon.stop();
    const gl = L.gl, api = L.api;
    const box = api.stage().querySelector('[data-id="' + gl.id + '"]');
    const from = box ? box.getBoundingClientRect() : null;
    gl.text = L.sc.residue.gloss.replace(/\s+—\s+[\w ]+$/, '');
    gl.live = false; gl.cursor = false; gl.kind = 'residue'; gl.mem = L.sc.residue.memory[0]; gl.kept = true;
    api.S.live = null;
    api.repaintGlosses();
    const dial = document.querySelector('#dial .rg2');
    if (from && dial) App.ghost(from, dial.getBoundingClientRect());
    api.direct();
  };
  // D — distribute: the type goes back in the case
  Summon.dismiss = (L) => {
    Summon.stop();
    const api = L.api;
    api.removeGloss(L.gl.id);
    if (L.second) api.removeGloss(L.second.id);
    api.S.live = null;
    api.remakeKeep();
  };
// C — contest: an obelus is set against it, with her reason. C opens a line in her hand under
  // the gloss; everything typed there is hers (no key is a verb while she writes); Enter sets it.
  Summon.contest = (L) => {
    if (L.reasoning) return;
    const st = L.api.stage();
    const box = st.querySelector('[data-id="' + L.gl.id + '"]');
    // the box itself may have no extent of its own: take the union of its lines, in the stage's frame
    const ls = box ? [...box.querySelectorAll('.ln')].map(l => l.getBoundingClientRect()).filter(q => q.width > 0) : [];
    const sr = st.getBoundingClientRect();
    const r = ls.length ? { left: Math.min(...ls.map(q => q.left)) - sr.left, bottom: Math.max(...ls.map(q => q.bottom)) - sr.top, width: Math.max(...ls.map(q => q.right)) - Math.min(...ls.map(q => q.left)) }
      : { left: App.W / 2 - 120, bottom: App.H / 2, width: 240 };
    L.reasoning = true;
    App.direct([{ t: 'her reason, in her hand', cls: 'c-h' }, { k: 'Enter', t: 'set the obelus' }, { k: 'Esc', t: 'withdraw' }]);
    const ed = Page.composer(st, { x: r.left, y: Math.min(App.H - App.U(90), r.bottom + App.U(8)), w: Math.max(App.U(220), Math.min(r.width, App.U(360))), seed: '', quiet: true,
      onDone: (txt) => { L.reasoning = false; if (txt) Summon.obelus(L, txt); else Summon.direct(L); } });
    ed.classList.add('reason');
    ed.dataset.ph = 'Why not?';
  };
  Summon.obelus = (L, why) => {
    Summon.stop();
    L.gl.contested = true; L.gl.live = false; L.gl.cursor = false; L.gl.why = why;
    L.ann.more = (L.ann.more || []).concat('† ' + why + '  — contested ' + App.date(A.meta.today) + '; the gloss stays, with the obelus against it.');
    L.api.S.live = null;
    L.api.repaintNotes();
    L.api.repaintGlosses();
    L.api.direct();
  };

  Summon.direct = (L) => {
    const v = App.V[L.gl.agent];
    if (L.phase === 'composing') {
      App.direct([{ t: v.name + ' is composing', cls: v.c }, { k: 'Esc', t: 'stop and distribute', fn: () => Summon.dismiss(L) }]);
    } else {
      const more = L.sc.followups.length > (L.fi || 0);
      // with the caret in her manuscript a bare letter is hers: the verbs say Alt there
      const a = L.api.inText && L.api.inText() ? 'Alt ' : '';
      const items = [{ t: v.name + ' has answered', cls: v.c }];
      if (more) items.push({ k: a + 'R', t: 'reply', fn: () => Summon.reply(L) });
      items.push({ k: a + 'K', t: 'keep the gloss', fn: () => Summon.keep(L) }, { k: a + 'C', t: 'contest', fn: () => Summon.contest(L) }, { k: a + 'D', t: 'distribute', fn: () => Summon.dismiss(L) });
      App.direct(items);
    }
  };
  Summon.key = (L, e) => {
    if (L.reasoning) return false;
    // with Alt the verbs work from inside her manuscript too (by physical key, so ⌥ on a Mac is the same)
    const k = e.altKey && /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : e.key.toLowerCase();
    if (L.phase === 'composing') { if (k === 'escape') { Summon.dismiss(L); return true; } return false; }
    if (k === 'k') { Summon.keep(L); return true; }
    if (k === 'c') { Summon.contest(L); return true; }
    if (k === 'd' || k === 'escape') { Summon.dismiss(L); return true; }
    if (k === 'r') { Summon.reply(L); return true; }
    return false;
  };
})();

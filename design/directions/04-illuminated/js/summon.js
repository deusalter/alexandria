/* Mordant — summon.js
   The bite. A wax wall (one line of hers, in relief) opens in the bitten margin; Enter pours the
   agent's ground; the acid works; the answer is bitten in as white-line; then she keeps it (a proof
   is pulled: the plate shrinks to its gloss), contests it (her contrary stands against it), or
   burnishes it out (a ghost remains).
*/
(function () {
  const MX = window.MX, A = MX.A, G = MX.Grow, el = MX.el, esc = MX.esc, $ = MX.$, $$ = MX.$$;
  const AG = ['claude', 'codex', 'antigravity'];
  const Sm = (MX.Summon = { cur: null, replaying: null, n: 0 });

  function agentOf(text) { const m = /@([a-z]*)/i.exec(text); if (!m) return null; const h = m[1].toLowerCase(); if (!h) return null; if ('antigravity'.startsWith(h)) return 'antigravity'; if ('codex'.startsWith(h) && h.length > 1) return 'codex'; if ('claude'.startsWith(h)) return 'claude'; return null; }

  // ---- when the corpus has no recorded summons for this place, each agent answers in character,
  //      from what can actually be computed here ------------------------------------------------
  function improvise(agent, o) {
    const q = o.quote.replace(/\s+/g, ' ').trim(), words = q.split(' '), pid = MX.parentOf(o.ref) || o.ref, parent = A.get(pid) || {}, whole = A.textOf(pid) || '';
    const head = words.slice(0, 7).join(' ') + (words.length > 7 ? '…' : ''), tail = words.slice(-4).join(' ').replace(/[.,;:!?]+$/, '');
    if (agent === 'codex') {
      const colour = /colou?r|hue/i.test(o.prompt || '');
      const w = colour ? 'colour words' : words.map((x) => x.replace(/[^A-Za-z’'-]/g, '')).filter((x) => x.length > 4).sort((a, b) => b.length - a.length)[0] || words[0].replace(/[^A-Za-z]/g, '');
      const re = colour ? /\b(white|whiteness|black|red|scarlet|crimson|purple|green|blue|yellow|gold|golden|grey|gray|pale|dusky|milk-white|snow-white|colou?rs?|colou?rless|hues?)\b/gi : new RegExp('\\b' + w.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&') + '\\b', 'gi'), n = (whole.match(re) || []).length;
      const inSel = colour ? (q.match(re) || []).length : 0;
      const own = ['ms-unlit/07', 'ms-datum/03', 'ms-doubtful/01'].map((id) => [A.label(id), (A.textOf(id).match(re) || []).length]);
      const m = own.reduce((s, x) => s + x[1], 0);
      return { agent, response: [`“${w}”: ${n} ${n === 1 ? 'occurrence' : 'occurrences'} in ${A.label(pid) || parent.title || 'this text'}, counted case-insensitively on word boundaries.`,
        `In the three pieces of yours I hold in full: ${own.map((x) => `${x[0]}, ${x[1]}`).join('; ')}. Total ${m}.`,
        `${colour ? `In the words you selected, ${inSel}. The list I counted is twenty-one words long and I will show it to you; “pale” is on it and you may not agree. ` : ''}The selection itself is ${words.length} words. That is a count and not a reading. Where I stop is a choice, and I am stopping here.`], followups: [],
        residue: { gloss: `“${w}”: ${n} in this text, ${m} in the three chapters held in full. Counted, not read.`, crossrefs: m ? [{ to: own.sort((a, b) => b[1] - a[1])[0][0] === A.label('ms-unlit/07') ? 'ms-unlit/07' : own[0][1] ? 'ms-datum/03' : 'ms-doubtful/01', label: 'most occurrences in her own pages' }] : [], memory: [] } };
    }
    if (agent === 'antigravity') return { agent, response: [`Sideways, then. The shape I see in “${head}” is a thing known only by what comes up with it: a sounding lead tells you the bottom by the mud on the tallow, never by the bottom.`,
      'Two places the same shape turns up. In the Ganzfeld experiments a field with no gradients is not seen as empty; subjects report presence, fog, sometimes figures. And in the old sounding books an entry of “no bottom” records the length of the line, which is a fact about the ship.',
      'One of these will not survive inspection. I would put the second in front of Tobias before I believed the first.'], followups: [],
      residue: { gloss: `“${tail}”: known by what comes up with it. Compare the Ganzfeld and the “no bottom” entries. One of these will not hold.`, crossrefs: [{ to: 'd-16', label: 'the Ganzfeld, contested' }, { to: 'd-28', label: 'no bottom' }], memory: [] } };
    const marked = A.annotationsOn(o.ref).length;
    return { agent, response: [`I would start with what these ${words.length} words are doing. The weight falls late, on “${tail}”; everything before it is approach.`,
      `That much can be checked against the page. What cannot be: why you stopped here today. You have marked this ${A.typeOf(o.ref) === 'footnote' ? 'note' : 'passage'} ${marked === 0 ? 'never' : marked === 1 ? 'once' : marked + ' times'} before, and not on this line.`,
      'My confidence in anything further is low. If you tell me what you were listening for, I will read it again for that and say how sure I am.'], followups: [],
      residue: { gloss: `The weight falls on “${tail}”. Not marked on this line before today. Confidence low beyond that.`, crossrefs: [], memory: [] } };
  }
  function scriptFor(agent, o) {
    if (o.script && o.script.agent === agent) return o.script;
    const hit = A.summons.find((s) => s.agent === agent && s.anchor.ref === o.ref && (s.anchor.quote.includes(o.quote.slice(0, 24)) || o.quote.includes(s.anchor.quote.slice(0, 24))));
    return hit || improvise(agent, o);
  }

  function wordsHTML(text) { return MX.md(text).split(/(\s+)/).map((w) => (/^\s+$/.test(w) || !w ? w : `<span class="w">${w}</span>`)).join(''); }
  async function stream(node, speed, grow) {
    const ws = $$('.w', node); let i = 0, hi = 0;
    const reach = () => { if (!grow) return; const w = ws[i - 1]; if (!w) return; const b = w.offsetTop + w.offsetHeight; if (b > hi + 2) { hi = b; grow(b); } };
    while (i < ws.length) {
      if (Sm.skip) { ws.forEach((w) => { w.classList.add('in'); w.style.animation = 'none'; w.style.opacity = 1; }); if (grow) grow(1e5); return; }
      const n = 1 + (Math.random() < 0.45 ? 1 : 0) + (Math.random() < 0.15 ? 2 : 0);
      for (let k = 0; k < n && i < ws.length; k++, i++) ws[i].classList.add('in');
      reach();
      const last = ws[i - 1], end = last && /[.?!]”?$/.test(last.textContent);
      await MX.sleep((speed || 46) * n * (0.6 + Math.random() * 0.8) + (end ? 170 : 0) + (last && last.parentElement.lastElementChild === last ? 260 : 0));
    }
  }
  async function typeInto(node, text, ms) { for (const ch of text) { node.textContent += ch; node.dispatchEvent(new Event('input')); await MX.sleep((ms || 34) * (0.5 + Math.random())); } }

  Sm.open = function (o) {
    if (Sm.cur) Sm.cur.close('left');
    const S = { o, agent: o.agent || 'claude', stage: 'wall' }; Sm.cur = S; Sm.skip = false;
    const root = el('div', 'summon', `<canvas class="pour"></canvas><div class="wall relief"><div class="ask" contenteditable="plaintext-only" spellcheck="false">@</div></div>
      <div class="who">${AG.map((a) => `<button class="ag-${a}" data-ag="${a}"><i></i>${MX.agentName[a]}</button>`).join('')}<span class="hint">tab · ↵ pours · esc</span></div>`);
    root.style.left = o.x0 + 'px'; root.style.width = o.x1 - o.x0 + 'px'; root.style.top = o.y - 12 + 'px'; o.host.append(root); S.root = root;
    const ask = $('.ask', root), pourCv = $('.pour', root);
    if (o.onBusy) o.onBusy(true); document.body.classList.add('summoning');
    const mark = () => { const a = agentOf(ask.textContent) || S.agent; S.agent = a; $$('.who button', root).forEach((b) => b.classList.toggle('on', b.dataset.ag === a)); root.style.setProperty('--g', `var(--${a})`); };
    const caretEnd = () => { const r = document.createRange(); r.selectNodeContents(ask); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); };
    const setAgent = (a) => { const t = ask.textContent; ask.textContent = /@[a-z]*/i.test(t) ? t.replace(/@[a-z]*/i, '@' + a) : '@' + a + ' ' + t; if (!/\s$/.test(ask.textContent) && !/@[a-z]+\s/.test(ask.textContent)) ask.textContent += ' '; mark(); caretEnd(); };
    ask.addEventListener('input', mark);
    ask.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Tab') { e.preventDefault(); setAgent(AG[(AG.indexOf(S.agent) + (e.shiftKey ? 2 : 1)) % 3]); }
      else if (e.key === 'Enter') { e.preventDefault(); pour(); }
      else if (e.key === 'Escape') { e.preventDefault(); S.close('left'); }
    });
    root.addEventListener('click', (e) => { const b = e.target.closest('[data-ag]'); if (b && S.stage === 'wall') { setAgent(b.dataset.ag); ask.focus(); } const act = e.target.closest('[data-act]'); if (act) S.act(act.dataset.act); });
    if (o.agent) setAgent(o.agent); else mark();
    if (!o.auto) { ask.focus(); caretEnd(); }
    if (o.scroller && !o.noScroll) { const want = o.y - o.scroller.clientHeight * 0.16; if (Math.abs(o.scroller.scrollTop - want) > 140) o.scroller.scrollTo({ top: Math.max(0, want), behavior: o.auto ? 'auto' : 'smooth' }); }

    async function pour() {
      if (S.stage !== 'wall') return; S.stage = 'pouring';
      const agent = agentOf(ask.textContent) || S.agent; S.agent = agent;
      if (!/@[a-z]+/i.test(ask.textContent)) ask.textContent = '@' + agent + ' ' + ask.textContent.replace(/^@\s*/, '');
      o.prompt = ask.textContent; const sc = (S.script = scriptFor(agent, o));
      ask.contentEditable = 'false'; ask.innerHTML = esc(ask.textContent).replace(/@[a-z]+/i, (m) => `<span class="h">${m}</span>`); root.classList.add('poured'); root.style.setProperty('--g', `var(--${agent})`);
      const bath = el('div', 'bath bitten ag-' + agent, sc.response.map((p) => `<p>${wordsHTML(p)}</p>`).join('') + `<div class="tail" style="visibility:hidden"><div class="sig">${MX.agentName[agent]} · ${MX.date(A.meta.today)} · on ${esc(A.label(o.ref))}</div><div class="acts"><button data-act="keep">keep<kbd>K</kbd></button><button data-act="contest">contest<kbd>C</kbd></button><button data-act="burnish">burnish out<kbd>X</kbd></button></div></div>`);
      root.append(bath); S.bath = bath;
      await flood(bath, agent, 1150, 900 + Math.random() * 500);
      if (S.dead) return;
      S.stage = 'biting';
      keepInView(bath);
      await stream(bath, agent === 'codex' ? 38 : 46, S.growTo);
      if (S.growTo) S.growTo(1e5);
      if (S.dead) return;
      if (o.varnished) bath.insertBefore(el('div', 'sig', 'This passage is under stop-out. I have read it; I may not propose a change to it.'), $('.tail', bath));
      const bite = sc.bite || (o.biteFor && o.biteFor(sc)); if (bite && o.onBite && !o.varnished) o.onBite(bite, S);
      $('.tail', bath).style.visibility = '';
      S.stage = 'answered';
      follow(); S.flush();
    }
    S.pour = pour;

    /* the pour: wet ground spreading from the corner nearest the text, then drying to a hard edge */
    function flood(bath, agent, ms, think) {
      const pad = 46, bw = bath.offsetWidth, bh = bath.offsetHeight, bx = bath.offsetLeft, by = bath.offsetTop;
      const prev = S.pourRect, top = prev ? Math.min(prev.y, by - pad) : by - pad, bot = by + bh + pad;
      const w = bw + pad * 2, h = bot - top, ox = o.x0 + bx - pad, oy = o.y - 12 + top;
      pourCv.style.left = bx - pad + 'px'; pourCv.style.top = top + 'px';
      S.pourRect = { y: top }; S.boxes = (S.boxes || []).concat([{ x: ox + pad, y: o.y - 12 + by, w: bw, h: Math.min(bh, 58), full: bh, agent }]);
      const mine = S.boxes[S.boxes.length - 1], rnd = G.rng(S.boxes.length * 7 + 3), bub = [];
      for (let i = 0; i < 26; i++) bub.push({ x: rnd(), y: rnd(), r: 1.5 + rnd() * 4, t: rnd(), v: 0.5 + rnd() });
      const P = MX.pour(pourCv, { x: ox, y: oy, w, h, plates: o.plates, seed: 3, burn: () => S.boxes.map((b) => [b.x + 13, b.y + 11, b.x + b.w - 13, b.y + b.h - 9]), blobs: (t) => {
        const e = MX.ease(MX.clamp(t, 0, 1)), out = [];
        for (const b of S.boxes) {
          if (b !== mine) { out.push([b.x + b.w / 2, b.y + b.h / 2, b.w / 2 + 6, b.h / 2 + 5, 15, 0, 1, b.agent + '#']); continue; }
          const hx = (b.w / 2 + 6) * e, hy = (b.h / 2 + 5) * (0.08 + 0.92 * e * e);
          out.push([b.x + b.w - hx + 6, b.y + hy - 5, hx, hy, 15 + (1 - e) * 26, 0, Math.min(1, 0.35 + t * 1.3), agent + '#']);
          for (let i = 0; i < 5; i++) out.push([b.x + b.w * (1 - e * (0.2 + i * 0.17)), b.y + b.h * e * (0.3 + 0.14 * i) * (i % 2 ? 1 : 0.6), 2, 2, 20 + 26 * e * (1 - e) * 4, 0, e < 0.98 ? 0.7 * (1 - e) + 0.2 : 0, agent + '#']);
        }
        return out;
      } });
      const ctx = pourCv.getContext('2d'), dpr = window.devicePixelRatio || 1;
      const overlay = (t, fizz) => {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0); const inks = MX.inks();
        for (const b of S.boxes) if (b.agent === 'codex') { ctx.strokeStyle = MX.night ? 'rgba(20,14,10,.2)' : 'rgba(240,236,220,.13)'; ctx.lineWidth = 1; ctx.beginPath(); const e = b === mine ? MX.ease(Math.min(1, t)) : 1; const y0 = b.y - oy - 4, y1 = b.y - oy + b.h * e + 3, xa = b.x - ox - 6 + b.w * (1 - e), xb = b.x - ox + b.w + 6; for (let yy = y0 + 0.5; yy < y1; yy += 3) { if (yy < y0 + 22 || yy > y1 - 22) { ctx.moveTo(xa, yy); ctx.lineTo(xb, yy); } else { ctx.moveTo(xa, yy); ctx.lineTo(xa + 20, yy); ctx.moveTo(xb - 20, yy); ctx.lineTo(xb, yy); } } ctx.stroke(); }
        if (o.lineTo && S.boxes[0]) { const b0 = S.boxes[0]; G.draw(ctx, [G.bez(b0.x + b0.w + 12, b0.y + 16, b0.x + b0.w + 26, b0.y + 16, o.lineTo.x - 20, o.lineTo.y + 4, o.lineTo.x, o.lineTo.y, 3, 2.2, S.boxes[0].agent, { dot: true, gap: 6.5 })], { ox, oy, prog: Math.min(1, t * 2) }); }
        if (fizz > 0) { ctx.strokeStyle = MX.night ? 'rgba(20,14,10,.6)' : 'rgba(247,241,226,.7)'; ctx.lineWidth = 1; for (const q of bub) { const ph = (q.t + fizz * q.v * 0.9) % 1, e = MX.ease(Math.min(1, t)); const x = mine.x - ox + mine.w * (1 - e) + q.x * mine.w * e, y = mine.y - oy + mine.h * e * (1 - ph) * (0.25 + 0.75 * q.y); ctx.globalAlpha = Math.sin(ph * Math.PI) * 0.9; ctx.beginPath(); ctx.arc(x, y, q.r * (0.5 + ph), 0, 6.3); ctx.stroke(); } ctx.globalAlpha = 1; }
      };
      S.repaint = () => { P.frame(1); overlay(1, 0); };
      /* the ground is bitten only as far as the words have come: the plate grows down from the anchored line */
      S.growTo = (hh) => { const nh = Math.min(mine.full, Math.max(mine.h, hh + 22)); if (nh === mine.h) return; mine.h = nh; if (S.stage !== 'pouring') { P.frame(1); overlay(1, 0); } };
      const t0 = performance.now();
      return new Promise((res) => { (function f(now) { if (S.dead) return res(); const el_ = now - t0, t = el_ / ms, total = Sm.skip ? 0 : ms + think; P.frame(Math.min(1, t)); overlay(t, el_ < total ? el_ / 1000 : 0); if (el_ < total) requestAnimationFrame(f); else { P.frame(1); overlay(1, 0); res(); } })(t0); });
    }
    function keepInView(node) { if (!o.scroller) return; const r = node.getBoundingClientRect(), vh = o.scroller.clientHeight; if (r.bottom > vh - 30) o.scroller.scrollBy({ top: Math.min(r.bottom - vh + 60, r.top - 70), behavior: 'smooth' }); }

    /* what she may say next, under the plate, in relief */
    function follow() {
      const sc = S.script, fu = sc.followups || []; S.fi = S.fi || 0;
      const next = fu[S.fi] && fu[S.fi].who === 'ines' ? fu[S.fi] : null;
      const slip = el('div', 'slip relief', `<div class="ask2" contenteditable="plaintext-only" spellcheck="false" data-ph="${next ? esc(next.text) + '  ↵' : 'answer, or leave it'}"></div>`);
      root.append(slip); S.slip = slip; const a2 = $('.ask2', slip);
      a2.addEventListener('keydown', async (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); a2.blur(); return; }
        if (e.key !== 'Enter') return; e.preventDefault();
        if (S.stage !== 'answered') return;
        if (!a2.textContent.trim()) { if (!next) return; S.stage = 'saying'; await typeInto(a2, next.text, 22); }
        S.say();
      });
      S.say = async () => {
        S.stage = 'saying'; a2.contentEditable = 'false'; a2.blur();
        const reply = next && fu[S.fi + 1] && fu[S.fi + 1].who !== 'ines' ? fu[S.fi + 1] : { who: S.agent, text: 'I have nothing further that I could check against the page.' };
        S.fi += 2; S.said = (S.said || []).concat([a2.textContent]);
        const b = el('div', 'bath small bitten ag-' + reply.who, `<p>${wordsHTML(reply.text)}</p>`); root.append(b);
        await flood(b, reply.who, 700, 500); if (S.dead) return; keepInView(b); await stream(b, 46, S.growTo); if (S.dead) return; if (S.growTo) S.growTo(1e5);
        S.stage = 'answered'; if (fu[S.fi]) follow(); S.flush();
      };
      if (o.auto && next && !S.autoSaid) { S.autoSaid = true; if (o.autoFollow) (async () => { await MX.sleep(900); if (S.dead || S.stage !== 'answered') return; S.stage = 'saying'; await typeInto(a2, next.text, 26); S.say(); })(); }
    }

    /* a verdict given while the acid is still working waits for it to finish */
    S.flush = () => { if (S.queued && S.stage === 'answered') { const q = S.queued; S.queued = null; S.act(q); } };
    S.act = async function (what) {
      if (S.stage !== 'answered') { if (S.stage === 'biting' || S.stage === 'pouring' || S.stage === 'saying') { Sm.skip = true; S.queued = what; } return; }
      const sc = S.script, res = { id: 'k-' + ++Sm.n, src: sc.id || null, agent: S.agent, ref: o.ref, quote: o.quote, date: A.meta.today, text: (sc.residue.gloss || '').replace(/\s*—\s*\w+\s*$/, ''), crossrefs: sc.residue.crossrefs || [], memory: sc.residue.memory || [], state: what === 'keep' ? 'kept' : what === 'contest' ? 'contested' : 'burnished', said: S.said };
      if (what === 'contest') {
        if (S.slip && !$('.ask2', S.slip).isContentEditable) S.slip = null;
        const slip = el('div', 'slip relief', `<div class="ask2" contenteditable="plaintext-only" spellcheck="false" data-ph="your contrary — it will stand against this, unmerged  ↵"></div>`);
        if (S.slip) S.slip.remove(); root.append(slip); const a2 = $('.ask2', slip); a2.focus(); S.stage = 'contesting'; keepInView(slip);
        a2.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') { slip.remove(); S.stage = 'answered'; } if (e.key === 'Enter') { e.preventDefault(); res.contra = a2.textContent.trim() || 'No.'; S.close('contested', res); } });
        return;
      }
      S.close(res.state, res);
    };
    S.close = function (state, res) {
      if (S.dead) return; S.dead = true; Sm.cur = null; Sm.replaying = null;
      if (o.onBusy) o.onBusy(false); document.body.classList.remove('summoning');
      root.remove();
      if (o.onResolve) o.onResolve(res || { state: 'left' });
    };
    if (o.auto) (async () => { await MX.sleep(350); if (S.dead) return; ask.textContent = ''; await typeInto(ask, (o.script && o.script.prompt) || '@claude ', 30); await MX.sleep(420); if (!S.dead) pour(); })();
    return S;
  };

  /* keys while a summons is open; returns true when it took the key */
  Sm.key = function (e, typing) {
    const S = Sm.cur; if (!S) return false;
    if (typing) return false;
    const k = e.key.toLowerCase();
    if (k === 'escape') { if (S.stage === 'wall') S.close('left'); else if (S.stage === 'answered') S.close('left'); else Sm.skip = true; return true; }
    if (k === 'k') { S.act('keep'); return true; } if (k === 'c') { e.preventDefault(); S.act('contest'); return true; } if (k === 'x') { S.act('burnish'); return true; }
    if (k === 'enter' && S.stage === 'answered' && S.slip) { e.preventDefault(); const a2 = $('.ask2', S.slip); if (a2 && a2.isContentEditable) { a2.focus(); a2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); } return true; }
    if (k === ' ') { Sm.skip = true; return true; }
    return ['n', 'w', 'l', 'r', 's', 'm', 'a', 'd', 'g', 'tab'].includes(k) ? (e.preventDefault(), true) : false;   // nothing leaves the bench mid-bite
  };
  Sm.retheme = function () { if (Sm.cur && Sm.cur.repaint) Sm.cur.repaint(); };
})();

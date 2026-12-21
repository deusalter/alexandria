/* Legenda — memory.js : Book IV, Of Her Own Words. Sixteen years, in ink.
 * A ledger. No pencil, no colouring-in, nothing asemic: she wrote every word of it and has read it.
 * Other people's letters are in other people's ink (sepia). The agents may only stand in the outer
 * margin, small, where they have cited an entry.
 */
(function () {
  'use strict';
  const LG = window.LG, A = LG.A, el = LG.el;
  const KIND = { journal: 'journal', 'reading-log': 'reading log', 'letter-received': 'letter received', list: 'list', letter: 'letter sent', photo: 'photograph', email: 'email sent', fragment: 'fragment', 'voice-note': 'voice note', 'email-received': 'email received', dream: 'dream', postcard: 'postcard', messages: 'messages', conversation: 'conversation' };
  const PEOPLE = { tobias: 'Tobias Reuss', gerald: 'Gerald Varley', lucia: 'Lucía Varley', anselm: 'Anselm', dervla: 'Dervla', claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', ines: 'I.' };
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /* where the agents have leaned on her words */
  let TR = null;
  function traces() {
    if (TR) return TR; TR = {};
    const add = (id, t) => { (TR[id] = TR[id] || []).push(t); };
    A.summons.forEach((s) => { if (A.typeOf(s.anchor.ref) === 'memory') add(s.anchor.ref, { agent: s.agent, text: 'called here, ' + LG.fmtDate(s.date), to: null, s }); });
    A.agents.forEach((ag) => {
      ag.memory.interpretations.forEach((i) => { if (A.typeOf(i.target) === 'memory') add(i.target, { agent: ag.id, text: 'a reading: ' + i.title, to: i.id }); });
      ag.memory.hypotheses.forEach((h) => h.evidence.forEach((e) => { if (A.typeOf(e.ref) === 'memory') add(e.ref, { agent: ag.id, text: (e.weight < 0 ? 'cited against ' : 'cited for ') + h.id, to: h.id }); }));
    });
    A.discoveries.forEach((d) => d.nodes.forEach((n) => { if (A.typeOf(n.ref) === 'memory' && d.status !== 'dismissed') add(n.ref, { agent: d.agent, text: 'grafted: ' + d.title, to: d.id }); }));
    return TR;
  }

  LG.surfaces['human-memory'] = {
    mount(root, args) {
      const focus = args[0] && A.typeOf(args[0]) === 'memory' ? args[0] : null;
      const surface = el('div', { class: 'surface plate ledger' });
      root.append(surface);
      const mems = A.memories.slice().sort((a, b) => a.date.localeCompare(b.date));
      const years = []; for (let y = 2011; y <= 2026; y++) years.push(y);
      const T = traces();

      /* ---- the frieze: every entry as one stroke of the pen */
      const frieze = el('nav', { class: 'frieze', 'aria-label': 'Sixteen years' });
      const cells = {}, strokes = {};
      years.forEach((y) => {
        const c = el('button', { class: 'yr', 'data-y': y, onclick: () => jumpYear(y) });
        const st = el('span', { class: 'st' });
        mems.filter((m) => LG.year(m.date) === y).forEach((m) => {
          const s = el('i', { class: m.voice === 'correspondent' ? 'c' : '', style: { height: Math.round(6 + Math.min(30, Math.sqrt(m.words) * 2.1)) + 'px', left: ((new Date(m.date) - new Date(y, 0, 1)) / (366 * 864e5)) * 100 + '%' }, title: LG.fmtDate(m.date) + ' — ' + m.title });
          s.addEventListener('click', (e) => { e.stopPropagation(); jump(m.id); });
          strokes[m.id] = s; st.append(s);
        });
        c.append(st, el('span', { class: 'y', text: y === 2011 || y % 5 === 0 || y === 2026 ? y : '’' + String(y).slice(2) }));
        if (y === 2025) c.append(el('span', { class: 'since', text: 'the agents arrive' }));
        cells[y] = c; frieze.append(c);
      });
      surface.append(frieze);

      /* ---- title */
      const title = el('header', { class: 'ptitle' });
      const tl = el('div'); const cap = el('div', { class: 'over' });
      cap.append(LG.Asemic.numeral(4, 13), el('span', { class: 'caps', text: 'Book IV · notebooks, letters, recordings · ' + LG.fmtDate(A.meta.earliest) + ' to ' + LG.fmtDate(mems[mems.length - 1].date) }));
      tl.append(cap, el('h2', { text: 'Of her own words' }));
      tl.append(el('p', { class: 'lede', html: '<b>' + mems.length + '</b> entries in sixteen years. Everything on these leaves is ink: hers in blue, other people’s in brown. No agent has written here. Where one has leaned on an entry, its mark stands in the outer margin and nowhere else.' }));
      title.append(tl); surface.append(title);

      /* ---- the ledger */
      const book = el('div', { class: 'book' });
      let lastY = 0;
      mems.forEach((m) => {
        const y = LG.year(m.date), d = new Date(m.date);
        if (y !== lastY) {
          lastY = y;
          const yh = el('div', { class: 'yhead', 'data-y': y });
          yh.append(LG.Asemic.numeral(y - 2010, 30), el('span', { class: 'big', text: y }), el('span', { class: 'n', text: mems.filter((x) => LG.year(x.date) === y).length + ' entries · she is ' + (y - 1980 - (1)) + '–' + (y - 1980) }));
          book.append(yh);
        }
        const row = el('article', { class: 'en k-' + m.kind + (m.voice === 'correspondent' ? ' theirs-ink' : ''), id: 'e-' + m.id, 'data-id': m.id, 'data-y': y });
        const g = el('div', { class: 'gut' });
        g.append(el('div', { class: 'day', html: d.getUTCDate() + ' <span>' + MON[d.getUTCMonth()] + '</span>' }));
        g.append(el('div', { class: 'kind', text: KIND[m.kind] || m.kind }));
        if (m.place) g.append(el('div', { class: 'place', text: m.place }));
        row.append(g);
        const b = el('div', { class: 'body' });
        b.append(el('h3', { class: m.voice === 'correspondent' ? 'letter' : 'hand', text: m.title }));
        if (m.kind === 'photo') b.append(el('div', { class: 'frame', html: '<span>photograph, not reproduced in this book</span>' }));
        (m.text || []).forEach((p, i) => b.append(el('p', { class: /^(Dear|Yours|A\.$|—)/.test(p) || (m.voice === 'correspondent' && (i === 0 || i === m.text.length - 1) && p.length < 60) ? 'sal' : '', html: LG.md(p) })));
        if (m.turns) {
          const tw = el('div', { class: 'turns' });
          m.turns.forEach((t) => { const r = el('div', { class: 'turn who-' + t.who }); r.append(el('span', { class: 'w', text: PEOPLE[t.who] || t.who }), el('p', { html: LG.md(t.text) })); tw.append(r); });
          b.append(tw);
        }
        b.append(el('div', { class: 'src', text: m.source + (m.with && PEOPLE[m.with] && m.voice !== 'correspondent' && !m.turns ? ' · with ' + PEOPLE[m.with] : '') }));
        row.append(b);
        const side = el('div', { class: 'side' });
        (m.links || []).forEach((id) => { if (A.get(id)) side.append(el('a', { class: 'see', text: A.label(id), onclick: () => LG.follow(id) })); });
        (T[m.id] || []).slice(0, 4).forEach((t) => {
          const a = el('a', { class: 'trace ' + t.agent, onclick: () => (t.to ? LG.follow(t.to) : t.s && t.s.surface === 'reader' ? LG.follow(t.s.anchor.ref) : LG.go('agent-memory/' + t.agent)) });
          a.append(LG.Asemic.svgLine(t.agent, LG.Margin.NAMES[t.agent], 13), el('span', { text: t.text }));
          side.append(a);
        });
        row.append(side);
        book.append(row);
      });
      const fin = el('div', { class: 'fin cap', html: 'Here the ledger stands, ' + LG.fmtDate(A.meta.today) + '. &nbsp; <a href="#agent-memory">What the three hands have made of it →</a>' });
      book.append(fin);
      surface.append(book);

      /* ---- moving through time */
      const rows = LG.$$('.en', book);
      let cur = -1, curY = 0;
      function at(i, smooth) {
        cur = LG.clamp(i, 0, rows.length - 1);
        rows.forEach((r, k) => r.classList.toggle('cur', k === cur));
        const r = rows[cur].getBoundingClientRect();
        root.scrollTo({ top: root.scrollTop + r.top - 190, behavior: smooth && !LG.reduced() ? 'smooth' : 'auto' });
      }
      function jump(id) { const i = rows.findIndex((r) => r.dataset.id === id); if (i >= 0) at(i, true); }
      function jumpYear(y) { const i = rows.findIndex((r) => +r.dataset.y === y); if (i >= 0) { const yh = LG.$('.yhead[data-y="' + y + '"]', book); root.scrollTo({ top: root.scrollTop + yh.getBoundingClientRect().top - 150, behavior: LG.reduced() ? 'auto' : 'smooth' }); cur = i - 1; } }
      function sync() {
        let top = rows[0];
        for (const r of rows) { if (r.getBoundingClientRect().top < 320) top = r; else break; }
        const m = A.get(top.dataset.id), y = +top.dataset.y;
        if (y !== curY) { if (cells[curY]) cells[curY].classList.remove('on'); curY = y; cells[y].classList.add('on'); }
        LG.$$('i.on', frieze).forEach((s) => s.classList.remove('on')); strokes[m.id].classList.add('on');
        let last = top; for (const r of rows) { if (r.getBoundingClientRect().top < window.innerHeight - 60) last = r; else break; }
        LG.setHead({ book: 'human-memory', guide: [LG.fmtDate(m.date), LG.fmtDate(A.get(last.dataset.id).date)], where: mems.length + ' entries', folio: y - 2010 });
      }
      let tick = 0;
      const onScroll = () => { if (!tick) tick = requestAnimationFrame(() => { tick = 0; sync(); }); };
      root.addEventListener('scroll', onScroll, { passive: true });
      const onKey = (e) => {
        const t = e.target; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName))) return;
        if (e.metaKey || e.ctrlKey || e.altKey || LG.over.classList.contains('open')) return;
        const topI = () => { let k = 0; rows.forEach((r, i) => { if (r.getBoundingClientRect().top < 200) k = i; }); return k; };
        if (e.key === 'j') at((cur < 0 ? topI() : cur) + 1, true);
        else if (e.key === 'k') at((cur < 0 ? topI() : cur) - 1, true);
        else if (e.key === ']') jumpYear(Math.min(2026, curY + 1));
        else if (e.key === '[') jumpYear(Math.max(2011, curY - 1));
        else if (e.key === 'Home') root.scrollTo({ top: 0 });
        else if (e.key === 'End') jumpYear(2026);
      };
      document.addEventListener('keydown', onKey);
      if (focus) { const i = rows.findIndex((r) => r.dataset.id === focus); if (i >= 0) at(i, false); }
      sync();
      return () => { document.removeEventListener('keydown', onKey); root.removeEventListener('scroll', onScroll); };
    },
  };
})();

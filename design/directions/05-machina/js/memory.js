/* memory.js — Plate D, the Loci: her own memory.
   After the art of memory: sixteen years laid out as a building of places, a row a year, the year's days across.
   In every place stand the first words of what she set down there, in her hand (red italic) or her correspondent's
   (black roman). The counts, which round one led with, now lie at the foot as a profile.
   Nothing here is summarised and nothing is the engine's. */
(function () {
  'use strict';
  const PE = window.PE, E = PE.E, A = PE.A, f = E.f;
  const X0 = 170, X1 = 1004, Y0 = 186, ROW = 44, YTOP = 2026, NY = 16, PY = 912;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MDAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const ABBR = { journal: 'j', 'reading-log': 'rl', 'letter-received': 'L', letter: 'l', list: 'li', photo: 'ph', email: 'e', 'email-received': 'E', fragment: 'fr', 'voice-note': 'v', dream: 'dr', postcard: 'pc', messages: 'm', conversation: '' };
  const KIND = { journal: 'journal', 'reading-log': 'reading log', 'letter-received': 'letter received', letter: 'letter sent', list: 'list', photo: 'photograph', email: 'email sent', 'email-received': 'email received', fragment: 'fragment', 'voice-note': 'voice note', dream: 'dream', postcard: 'postcard', messages: 'messages', conversation: 'conversation kept' };
  const doy = (iso) => { const m = +iso.slice(5, 7) - 1, d = +iso.slice(8, 10); let n = d - 1; for (let i = 0; i < m; i++) n += MDAYS[i]; return n; };
  const xOf = (iso) => X0 + (doy(iso) + 0.5) / 365 * (X1 - X0);
  const rowOf = (iso) => YTOP - +iso.slice(0, 4);
  const yRow = (k) => Y0 + k * ROW;
  let host, field, svg, leaf, hoverOut, gLinks, lead, rotor, ents = [], byId = {}, cur = 0;
  const person = (id) => { if (PE.NAME[id]) return PE.NAME[id]; const p = A.get(id); return p ? p.name : id; };

  function build(el) {
    host = el;
    field = E.h('div', { class: 'field mem' });
    svg = E.el('svg', { viewBox: '0 0 1600 1000' });
    ents = A.memories.slice().sort((a, b) => a.date.localeCompare(b.date)).map((m, i) => ({ m, i, x: xOf(m.date), row: rowOf(m.date) }));
    ents.forEach((e) => { byId[e.m.id] = e; });
    const totalW = A.memories.reduce((s, m) => s + m.words, 0);

    /* border scale: months across the head, years down the side, alternate blocks laid in with line */
    const g = E.el('g', { class: 'scale' });
    let acc = 0;
    MONTHS.forEach((mn, i) => {
      const xa = X0 + acc / 365 * (X1 - X0); acc += MDAYS[i]; const xb = X0 + acc / 365 * (X1 - X0);
      if (i % 2 === 0) g.append(E.el('path', { class: 'hx', d: E.rectHatch(xa, Y0 - 9, xb - xa, 6, 90, 2.1) }));
      g.append(E.el('path', { class: 'hair', d: `M${f(xb)} ${Y0 - 9}V${Y0 - 3}` }));
      if (i < 11) g.append(E.el('path', { class: 'guide', d: `M${f(xb)} ${Y0}V${yRow(NY)}` }));
      const t = E.el('text', { class: 'lt', x: f((xa + xb) / 2), y: Y0 - 17, 'text-anchor': 'middle' }); t.textContent = mn; g.append(t);
    });
    g.append(E.el('path', { class: 'ln', d: `M${X0} ${Y0 - 9}H${X1}M${X0} ${Y0 - 3}H${X1}M${X0} ${Y0 - 9}V${Y0 - 3}` }));
    /* the surface: one swelling stroke */
    g.append(E.el('path', { class: 'sw', d: E.swellLine(X0 - 34, Y0, X1 + 4, Y0, 2.6, 0.7) }));
    for (let k = 0; k < NY; k++) {
      const y0 = yRow(k), y1 = yRow(k + 1), yr = YTOP - k;
      if (k % 2 === 0) g.append(E.el('path', { class: 'hx', d: E.rectHatch(X0 - 15, y0, 6, ROW, 0, 2.1) }));
      g.append(E.el('path', { class: 'hair', d: `M${X0 - 15} ${y1}H${X0 - 9}` }));
      g.append(E.el('path', { class: 'ln rec', d: `M${X0} ${y1}H${X1}` }));
      const t = E.el('text', { class: 'yr', x: X0 - 26, y: f(y0 + ROW / 2 + 5), 'text-anchor': 'end' }); t.textContent = yr; g.append(t);
      const d = E.el('text', { class: 'rd', x: X0 - 26, y: f(y0 + ROW / 2 + 18), 'text-anchor': 'end' }); d.textContent = k === 0 ? 'this year' : k + (k === 1 ? ' yr back' : ' yrs back'); g.append(d);
      const inYear = ents.filter((e) => e.row === k), w = inYear.reduce((s, e) => s + e.m.words, 0);
      const r = E.el('text', { class: 'rd', x: X1 + 12, y: f(y0 + ROW / 2 + 3) }); r.textContent = PE.words(w) + ' w'; g.append(r);
    }
    g.append(E.el('path', { class: 'ln', d: `M${X0 - 15} ${Y0}V${yRow(NY)}M${X0 - 9} ${Y0}V${yRow(NY)}M${X0 - 15} ${yRow(NY)}H${X1}M${X1} ${Y0}V${yRow(NY)}` }));
    svg.append(g);

    /* what else she did on those days: wrote in a book (red tick), took a book in (square) */
    let tk = '', sq = '';
    A.annotations.forEach((a) => { const k = rowOf(a.date); if (k < 0 || k >= NY) return; const x = xOf(a.date), y = yRow(k + 1); tk += `M${f(x)} ${y}v-6`; });
    A.works.forEach((w) => { const k = rowOf(w.acquired); if (k < 0 || k >= NY) return; const x = xOf(w.acquired), y = yRow(k + 1); sq += `M${f(x - 1.8)} ${y - 4.2}h3.6v3.6h-3.6z`; });
    svg.append(E.el('path', { class: 'tick-a', d: tk }), E.el('path', { class: 'tick-w', d: sq }));
    /* two fixed marks */
    const ax = xOf('2025-03-02'), ay = yRow(1);
    svg.append(E.el('path', { class: 'hair', d: `M${f(ax)} ${ay + 3}V${ay + ROW - 1}`, 'stroke-dasharray': '1.5 2' }));
    const at = E.el('text', { class: 'rd', x: X0 + 6, y: ay + 29 }); at.textContent = 'ALEXANDRIA OPENS →'; svg.append(at);
    const tx = xOf('2026-12-14'); svg.append(E.el('path', { class: 'ln g', d: `M${f(tx)} ${Y0 - 3}v-9` }));
    const tt = E.el('text', { class: 'rd', x: f(tx + 5), y: Y0 - 30 }); tt.textContent = 'TODAY'; tt.setAttribute('style', 'fill:var(--gules)'); svg.append(tt);
    for (let k = 0; k < 1; k++) svg.append(E.el('path', { class: 'hx', d: E.rectHatch(tx + 2.4, Y0 + 1, X1 - tx - 2.4, ROW - 1, -45, 3.4) }));

    /* the places: her first words at each, as many as the place has room for */
    gLinks = E.el('g', { class: 'links' }); svg.append(gLinks);
    const gs = E.el('g', { class: 'snds' });
    const first = (m) => { const t = m.turns ? (m.turns.find((x) => x.who === 'ines') || m.turns[0]).text : (m.text && m.text[0]) || m.title; return PE.plain(t).replace(/\s+/g, ' ').trim(); };
    const CW = 5.6; // average advance of 12.5px Junicode italic
    for (let k = 0; k < NY; k++) {
      const row = ents.filter((e) => e.row === k).sort((p, q) => p.x - q.x);
      row.forEach((e, j) => {
        const level = j % 3, nxt = row[j + 3];
        e.level = level; e.room = Math.min(176, (nxt ? nxt.x : X1 + 4) - e.x - 9);
      });
    }
    ents.forEach((e) => {
      const m = e.m, agent = m.kind === 'conversation' ? m.with : null, hers = m.voice !== 'correspondent';
      e.y = yRow(e.row) + 14 + e.level * 12.5;
      const words = first(m).split(' '); let txt = '';
      for (const w of words) { if ((txt.length + w.length + 1) * CW > e.room - (agent ? 13 : 0)) break; txt += (txt ? ' ' : '') + w; }
      if (!txt) txt = words[0].slice(0, Math.max(2, Math.floor(e.room / CW) - 1));
      if (txt.length < first(m).length) txt = txt.replace(/[,;:.]$/, '') + '…';
      const gg = E.el('g', { class: 'snd ' + (hers ? 'hers' : 'theirs'), 'data-i': e.i });
      gg.append(E.el('rect', { x: f(e.x - 3), y: f(e.y - 10), width: f(Math.max(24, txt.length * CW + 8)), height: 13, fill: 'transparent' }));
      gg.append(E.el('path', { class: 'loc', d: `M${f(e.x)} ${f(e.y - 8.5)}v10` }));
      const t = E.el('text', { class: 'fw', x: f(e.x + 3), y: f(e.y) }); t.textContent = txt; gg.append(t);
      if (agent) { const em = E.emblem(agent, 15); em.node.setAttribute('x', f(e.x + 4 + txt.length * CW)); em.node.setAttribute('y', f(e.y - 12)); gg.append(em.node); }
      e.fx = e.x; e.g = gg; gs.append(gg);
    });
    svg.append(gs);
    /* the counts, as a profile at the foot: one stem a place, its height the square root of its words */
    const prof = E.el('g', { class: 'prof' }); let dh = '', dc = '';
    ents.forEach((e) => { const hgt = Math.sqrt(e.m.words) * 1.25; const d = `M${f(e.x)} ${PY + 38}v${f(-hgt)}`; if (e.m.voice === 'correspondent') dc += d; else dh += d; });
    prof.append(E.el('path', { class: 'ln rec', d: `M${X0} ${PY + 38}H${X1}` }), E.el('path', { class: 'pf-h', d: dh }), E.el('path', { class: 'pf-c', d: dc }));
    const pl = E.el('text', { class: 'rd', x: X0 - 26, y: PY + 36, 'text-anchor': 'end' }); pl.textContent = 'WORDS √'; prof.append(pl);
    svg.append(prof);
    /* the lead-line */
    lead = E.el('g', { class: 'leadline' });
    lead.append(E.el('path', { class: 'll' }), E.el('path', { class: 'lead', d: 'M-4.2 0h8.4l-4.2 9Z' }), E.el('circle', { class: 'eye', r: 3.2 }));
    svg.append(lead);
    field.append(svg);

    field.append(E.h('header', { class: 'mem-head' }, `<p class="plate-no">Plate D · her own memory</p><h1 class="plate-title">The Loci</h1>
      <p class="readout">9 JAN 2011 — 14 DEC 2026 · ${ents.length} PLACES · ${PE.words(totalW)} WORDS · HER FIRST WORDS IN EACH; THE COUNTS AT THE FOOT</p>`));
    field.append(E.h('p', { class: 'mem-note' }, `<span class="c-ines"><i>Sloping words in red are hers,</i></span> the first she set down in each place. Upright words in black were written to her. A red tick on a year’s line is a day she wrote in a book; a square, a book arriving. <span class="soft">Nothing here was written by the engine.</span>`));
    field.append(E.h('p', { class: 'mem-key readout' }, 'AT THE FOOT, THE COUNTS: ONE STEM A PLACE, ITS HEIGHT THE SQUARE ROOT OF ITS WORDS · <span class="c-ines">RED, HERS</span> · BLACK, WRITTEN TO HER · A SMALL MECHANISM AFTER THE WORDS: A CONVERSATION SHE KEPT WITH THAT AGENT'));
    hoverOut = E.h('p', { class: 'mem-hover readout' }); field.append(hoverOut);
    leaf = E.h('article', { class: 'mem-leaf' }); field.append(leaf);
    host.append(field);

    rotor = E.Rotor({ steps: ents.length, wrap: false, pos: ents.length - 1, onMove: moveLead, onStep: (i) => { show(i); } });

    gs.addEventListener('click', (e) => { const g2 = e.target.closest('.snd'); if (g2) rotor.to(+g2.dataset.i); });
    gs.addEventListener('pointerover', (e) => { const g2 = e.target.closest('.snd'); if (g2) hover(ents[+g2.dataset.i]); });
    gs.addEventListener('pointerout', () => hover(null));
    svg.addEventListener('wheel', (e) => { e.preventDefault(); rotor.wheel(e.deltaY); }, { passive: false });
    leaf.addEventListener('click', (e) => { const o = e.target.closest('[data-open]'); if (o) PE.open(o.dataset.open); });
  }

  function moveLead(pos) {
    const i0 = Math.max(0, Math.min(ents.length - 1, Math.floor(pos))), i1 = Math.min(ents.length - 1, i0 + 1), t = Math.max(0, Math.min(1, pos - i0));
    const a = ents[i0], b = ents[i1];
    const over = pos - Math.round(pos);
    const x = a.fx + (b.fx - a.fx) * t, y = (a.y + (b.y - a.y) * t) - 21 + (pos < 0 ? pos * 20 : 0);
    lead.querySelector('.ll').setAttribute('d', `M${f(x)} ${Y0 - 40}V${f(y)}`);
    lead.querySelector('.lead').setAttribute('transform', `translate(${f(x)} ${f(y)})`);
    lead.querySelector('.eye').setAttribute('cx', f(x)); lead.querySelector('.eye').setAttribute('cy', Y0 - 43);
    void over;
  }
  function hover(e) {
    if (!e) { hoverOut.innerHTML = ''; return; }
    const m = e.m; hoverOut.innerHTML = `${PE.date(m.date).toUpperCase()} · ${KIND[m.kind].toUpperCase()} · <span class="t ${m.voice === 'correspondent' ? '' : 'c-ines'}">${PE.esc(m.title)}</span>`;
  }

  const provOf = (id) => {
    const t = A.typeOf(id), ag = PE.agentOf(id);
    if (ag) return ag; if (t === 'discovery') return A.get(id).agent;
    if (t === 'memory') return A.get(id).voice === 'correspondent' ? 'correspondent' : 'ines';
    if (t === 'annotation' || t === 'chapter' || t === 'manuscript' || t === 'character') return 'ines';
    return 'book';
  };
  function refItem(id, letter, rel) {
    const p = provOf(id), t = A.typeOf(id);
    let label = A.label(id);
    if (t === 'annotation') { const a = A.get(id); label = `note of ${PE.date(a.date)}: ${a.note ? a.note.slice(0, 54) + (a.note.length > 54 ? '…' : '') : '“' + a.quote.slice(0, 44) + '…”'}`; }
    const cls = p === 'ines' ? 'r-ines' : p === 'book' || p === 'correspondent' ? 'r-book' : 'r-agent v-' + p + ' c-' + p;
    return `<li class="${cls}" data-open="${id}"><span class="k mono">${letter}</span><span>${PE.md(label)}${rel ? ` <span class="rel mono">${rel}${PE.NAME[p] && p !== 'ines' && p !== 'book' ? ' · ' + PE.NAME[p] : ''}</span>` : ''}</span></li>`;
  }
  function show(i) {
    cur = i; const e = ents[i], m = e.m;
    svg.querySelectorAll('.snd.on').forEach((n) => n.classList.remove('on')); e.g.classList.add('on');
    const corr = m.voice === 'correspondent';
    const d = new Date(m.date + 'T12:00:00Z');
    const wd = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getUTCDay()];
    const down = YTOP - +m.date.slice(0, 4);
    const who = m.with ? (m.kind === 'letter-received' || m.kind === 'email-received' ? 'from ' : m.kind === 'letter' || m.kind === 'email' || m.kind === 'postcard' ? 'to ' : 'with ') + person(m.with) : '';
    let body = '';
    if (m.turns && m.turns.length) {
      body = m.turns.map((t) => {
        const ag = PE.AGENTS.includes(t.who) ? t.who : null, isI = t.who === 'ines';
        const at = t.at ? ` <span class="mono at">${t.at.slice(11)}</span>` : '';
        if (ag) return `<div class="turn t-agent"><div class="band b-${ag}"></div><p class="who sc c-${ag}">${PE.NAME[ag]}${at}</p><p class="v-${ag}">${PE.md(t.text)}</p></div>`;
        return `<div class="turn ${isI ? 't-ines' : 't-corr'}"><p class="who sc">${isI ? 'Ines' : PE.esc(person(t.who))}${at}</p><p>${PE.md(t.text)}</p></div>`;
      }).join('');
    } else {
      if (m.kind === 'photo') body += `<div class="plate-blank"><span class="mono">PHOTOGRAPH · NOT ENGRAVED HERE · HER CAPTION FOLLOWS</span></div>`;
      body += `<div class="${corr ? 't-corr' : 't-ines'} prose">` + m.text.map((p) => `<p>${PE.md(p)}</p>`).join('') + '</div>';
    }
    const links = (m.links || []).filter((id) => A.get(id));
    const back = A.backlinks(m.id).filter((b) => A.get(b.from));
    const hersBack = back.filter((b) => ['ines', 'correspondent', 'book'].includes(provOf(b.from))), theirs = back.filter((b) => !['ines', 'correspondent', 'book'].includes(provOf(b.from)));
    let L = 0; const letter = () => String.fromCharCode(97 + (L++));
    let foot = '';
    if (links.length) foot += `<p class="fh sc">She points from here to</p><ol class="refs">${links.map((id) => refItem(id, letter())).join('')}</ol>`;
    if (hersBack.length) foot += `<p class="fh sc">She came back to it in</p><ol class="refs">${hersBack.slice(0, 6).map((b) => refItem(b.from, letter())).join('')}</ol>`;
    if (theirs.length) foot += `<p class="fh sc pkd">The engine has leaned on it <span class="mono">· INFERRED, NOT HERS</span></p><ol class="refs theirs">${theirs.slice(0, 6).map((b) => refItem(b.from, letter(), b.rel)).join('')}</ol>`;
    leaf.innerHTML = `<header><p class="over sc">${wd} ${PE.date(m.date)} <span class="soft">· ${down === 0 ? 'this year' : down + (down === 1 ? ' year back' : ' years back')} · place ${i + 1} of ${ents.length}</span></p>
      <h2 class="${corr ? 'corr' : ''}">${PE.esc(m.title)}</h2>
      <p class="src mono">${KIND[m.kind].toUpperCase()}${who ? ' ' + PE.esc(who).toUpperCase() : ''}${m.place ? ' · ' + PE.esc(m.place).toUpperCase() : ''} · ${m.words} WORDS<br>${PE.esc(m.source || '')}</p></header>
      <div class="body">${body}</div><footer>${foot}</footer>`;
    leaf.scrollTop = 0;
    leaf._refs = links.concat(hersBack.slice(0, 6).map((b) => b.from), theirs.slice(0, 6).map((b) => b.from));
    /* her own cross-references, drawn solid on the chart: she made them */
    gLinks.replaceChildren();
    const seen = new Set();
    links.concat(hersBack.map((b) => b.from)).forEach((id) => {
      const o = byId[id]; if (!o || seen.has(id)) return; seen.add(id);
      const x0 = e.fx, y0 = e.y - 5, x1 = o.fx, y1 = o.y - 5, mx = (x0 + x1) / 2 + (y1 - y0) * 0.16, my = (y0 + y1) / 2 - (x1 - x0) * 0.16;
      gLinks.append(E.el('path', { class: 'lk', d: `M${f(x0)} ${f(y0)}Q${f(mx)} ${f(my)} ${f(x1)} ${f(y1)}` }), E.el('circle', { class: 'lk-end', cx: f(x1), cy: f(y1), r: 11 }));
    });
    if (PE.state.plate === 'human-memory') { const want = '#human-memory/' + m.id; if (location.hash !== want) history.replaceState(null, '', want); }
  }

  PE.plates['human-memory'] = {
    mount(el) { build(el); },
    enter(args) {
      let i = ents.length - 1;
      if (args && args[0] && byId[args[0]]) i = byId[args[0]].i; else if (!args || !args[0]) i = byId['h-2019-03-17'].i;
      rotor.jump(i); show(i);
      PE.legend.local('<b>← →</b> the next place in time · <b>↑ ↓</b> a year up or down · <b>a…</b> follow a reference · <b>Home/End</b> first, last');
    },
    key(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key;
      if (k === 'ArrowRight') { rotor.step(1); return true; }
      if (k === 'ArrowLeft') { rotor.step(-1); return true; }
      if (k === 'ArrowUp' || k === 'ArrowDown') {
        const tgt = rotor.target != null ? rotor.target : cur, c = ents[Math.max(0, Math.min(ents.length - 1, tgt))], dir = k === 'ArrowUp' ? -1 : 1;
        for (let row = c.row + dir; row >= 0 && row < NY; row += dir) {
          const L = ents.filter((x) => x.row === row); if (!L.length) continue;
          const best = L.reduce((b, x) => (Math.abs(x.x - c.x) < Math.abs(b.x - c.x) ? x : b), L[0]); rotor.to(best.i); break;
        }
        return true;
      }
      if (k === 'Home') { rotor.to(0); return true; }
      if (k === 'End') { rotor.to(ents.length - 1); return true; }
      if (/^[a-m]$/.test(k) && !e.shiftKey && leaf._refs) { const id = leaf._refs[k.charCodeAt(0) - 97]; if (id) { PE.open(id); return true; } }
    },
    leave() {},
    resize() {},
  };
})();

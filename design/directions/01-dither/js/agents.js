// agents.js — an agent's memory is a proof pulled in that agent's screen. Nothing here is continuous:
// density is confidence, cell size is staleness, type is graded by how sure the sentence is,
// a claim she confirmed prints solid and one she rejected prints hollow and unreadable until looked at.
(function () {
  'use strict';
  const A = PP.A, h = PP.h, esc = PP.esc;
  const G = (PP.surfaces['agent-memory'] = {});
  let st = null;

  const KINDS = [['hypotheses', 'HYPOTHESES', 'h'], ['understanding', 'UNDERSTANDING', 'u'], ['interpretations', 'READINGS', 'i'], ['research', 'RESEARCH', 'r']];
  const KOF = { 'cl': 'claude', 'cx': 'codex', 'ag': 'antigravity' };
  const TODAY = new Date(A.meta.today);
  const days = iso => Math.round((TODAY - new Date(iso.slice(0, 10))) / 864e5);
  // staleness → cell: a memory not touched for a long time is held at a coarser resolution
  const cellOf = d => (d <= 45 ? 1 : d <= 200 ? 2 : d <= 420 ? 3 : 4);
  const age = d => (d <= 1 ? 'TODAY' : d < 60 ? d + ' DAYS' : d < 700 ? Math.round(d / 30.4) + ' MONTHS' : (d / 365).toFixed(1) + ' YEARS');
  const STATUS = { 'open': 'OPEN', 'supported': 'SUPPORTED', 'weakened': 'WEAKENED', 'confirmed-by-human': 'CONFIRMED BY HER', 'rejected-by-human': 'REJECTED BY HER', 'abandoned': 'ABANDONED BY ' };

  function parse(arg) {
    const [a, id] = (arg || '').split('/');
    let agent = A.agent(a) ? a : null, kind = 'hypotheses';
    const real = id || (a && !agent ? a : null);
    if (real && A.get(real)) {
      agent = A.get(real).agent || KOF[real.slice(0, 2)] || agent;
      kind = { u: 'understanding', i: 'interpretations', h: 'hypotheses', r: 'research' }[real.split('-')[1]] || kind;
    }
    return { agent: agent || 'claude', kind, id: real && A.get(real) ? real : null };
  }

  G.mount = async function (host, arg) {
    const p = parse(arg);
    st = { host, agent: p.agent, kind: p.kind, sel: p.id };
    host.append((st.wrap = h('div', { class: 'am' })));
    build();
  };
  G.update = function (arg) {
    const p = parse(arg);
    if (p.agent !== st.agent) return false;
    st.kind = p.kind; st.sel = p.id; build();
  };
  G.unmount = function () { st = null; };

  function lastTouched(it) {
    if (PP.state.kept[it.id]) return A.meta.today;
    if (it.history && it.history.length) return it.history[it.history.length - 1].date;
    return it.updated || it.date || it.created;
  }

  function build() {
    const ag = A.agent(st.agent), scr = SCR.agentScreen[ag.id], mem = ag.memory;
    st.wrap.innerHTML = '';
    st.wrap.dataset.agent = ag.id;
    const all = [].concat(mem.understanding, mem.interpretations, mem.hypotheses, mem.research);
    const side = h('aside', { class: 'am-side' },
      h('div', { class: 'am-three bit' }, A.agents.map((a, i) => h('a', { href: '#agent-memory/' + a.id, class: a.id === ag.id ? 'on' : '', 'data-st': `${a.name.toUpperCase()} · ${a.temperament.toUpperCase()} · ${SCR.screenName[SCR.agentScreen[a.id]]} · TAB TO CHANGE` },
        h('i', { class: 'scr', 'data-scr': SCR.agentScreen[a.id], 'data-k': a.id === ag.id ? '0.7' : '0.35' }), PP.agentName[a.id]))),
      (st.pic = h('div', { class: 'am-pic' }, h('canvas', { class: 'am-plate', 'aria-hidden': 'true' }), h('canvas', { class: 'am-letter' }),
        h('div', { class: 'am-pic-cap bit q' }))),
      h('h1', { class: 'am-name rd g20 vh' }, ag.name),
      h('div', { class: 'am-temp bit' }, `${ag.temperament} · ${SCR.screenName[scr]} · SINCE ${PP.bitDate(ag.since)}`),
      h('p', { class: 'am-self rd' }, ag.self),
      h('div', { class: 'am-leg' },
        h('div', { class: 'bit q' }, 'DENSITY IS CONFIDENCE'),
        h('div', { class: 'wedge' }, [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1].map(k => h('i', { class: 'scr', 'data-scr': scr, 'data-k': String(k) }))),
        h('div', { class: 'bit q ends' }, h('span', null, '.10 A GUESS'), h('span', null, 'SURE 1.0')),
        h('div', { class: 'bit q', style: { marginTop: '16px' } }, 'CELL IS STALENESS'),
        h('div', { class: 'wedge four' }, [1, 2, 3, 4].map(c => h('i', { class: 'scr', 'data-scr': scr, 'data-k': '0.5', 'data-cell': String(c) }))),
        h('div', { class: 'bit q ends' }, h('span', null, 'THIS MONTH'), h('span', null, 'OVER A YEAR')),
        h('div', { class: 'marks bit q' },
          h('span', null, h('i', { class: 'm solid' }), 'SOLID: CONFIRMED BY HER'), h('span', null, h('i', { class: 'm hollow' }), 'HOLLOW: REJECTED BY HER'))),
      h('div', { class: 'am-count bit q' }, `${all.length} ITEMS · ${all.filter(x => days(lastTouched(x)) <= 45).length} TOUCHED THIS MONTH · SHE HAS ANSWERED ${mem.hypotheses.filter(x => x.human).length} OF ${mem.hypotheses.length} HYPOTHESES`));
    const main = h('section', { class: 'am-main' });
    const tabs = h('div', { class: 'am-tabs bit' }, KINDS.map(([k, label, key]) => h('button', { class: 'mark' + (k === st.kind ? ' on' : ''), onclick: () => { st.kind = k; st.sel = null; build(); } }, h('kbd', null, key.toUpperCase()), `${label} ${mem[k].length}`)),
      h('span', { class: 'q hint' }, st.kind === 'hypotheses' ? 'ORDERED BY CONFIDENCE · J K MOVE · ENTER OPENS THE EVIDENCE' : 'NEWEST FIRST · J K MOVE'));
    const list = (st.list = h('div', { class: 'am-list' }));
    let items = mem[st.kind].slice();
    if (st.kind === 'hypotheses') items.sort((a, b) => b.confidence - a.confidence);
    else items.sort((a, b) => (lastTouched(a) < lastTouched(b) ? 1 : -1));
    st.items = items;
    if (!st.sel || !items.find(x => x.id === st.sel)) st.sel = items[0] && items[0].id;
    items.forEach(it => list.append(row(ag, it)));
    main.append(tabs, list);
    st.wrap.append(side, main);
    SCR.scan(st.wrap);
    requestAnimationFrame(() => picture(ag, all));
    PP.coords(`${ag.name.toUpperCase()} · MEMORY · ${KINDS.find(k => k[0] === st.kind)[1]} · TAB CHANGES AGENT · H U I R CHANGES DRAWER`);
    const on = list.querySelector('.am-row.on');
    if (on) on.scrollIntoView({ block: 'nearest' });
  }

  // The agent's picture: one proof in its own screen and in vermilion. Its density is the mean
  // confidence of everything it holds; its cell is how long, on average, those things have gone untouched.
  // The name is lettered in carbon and overprinted on it, a second separation in register.
  const SCENE_OF = { claude: 'whale', codex: 'ledger', antigravity: 'rock' };
  async function picture(ag, all) {
    if (!st || !st.pic.isConnected) return;
    const scr = SCR.agentScreen[ag.id];
    const confs = all.map(x => x.confidence).filter(x => x != null);
    const mean = confs.reduce((a, b) => a + b, 0) / Math.max(1, confs.length);
    const stale = all.map(x => days(lastTouched(x))).sort((a, b) => a - b)[Math.floor(all.length / 2)];
    const cell = cellOf(stale) >= 3 ? 2 : 1;
    const w = st.pic.clientWidth, hh = Math.round(w * 0.78);
    const cv = st.pic.querySelector('.am-plate'), lt = st.pic.querySelector('.am-letter');
    const scene = SCENE_OF[ag.id] || 'ledger';
    const world = scene === 'whale' ? [0.34, 0.0, 1.04, 0.55] : scene === 'rock' ? [0.25, 0.1, 1.05, 0.9] : [0.1, 0.05, 0.9, 0.85];
    await PLATES.ready(scene);
    if (!st || !cv.isConnected) return;
    PLATES.develop(cv, w, hh, { scene, screen: scr, cell, ink: PLATES.ink('--m'), paper: PLATES.ink('--paper'), world,
      A: scene === 'whale' ? PLATES.WHALE.A : undefined, seed: 2, gain: 0.55 + 0.6 * mean, lift: (1 - mean) * 0.12 }, 16);
    SCR.letter(lt, ag.name, { font: 'Newsreader', weight: 640, px: Math.min(84, (w - 24) / (Math.max(...ag.name.split(' ').map(x => x.length)) * 0.56)), cell: 3, ink: PLATES.ink('--k'), maxW: w - 24, lead: 0.98 });
    st.pic.querySelector('.am-pic-cap').textContent = `MEAN CONFIDENCE ${mean.toFixed(2).replace(/^0/, '')} · MEDIAN ${age(stale)} UNTOUCHED · CELL ${cell}`;
  }

  function link(id) {
    const href = PP.hrefOf(id);
    return href ? h('a', { class: 'ref', href, 'data-st': 'EVIDENCE · ' + (A.label(id) || id).toUpperCase() }, '→ ' + PP.shortLabel(id)) : null;
  }

  function row(ag, it) {
    const scr = SCR.agentScreen[ag.id], touched = lastTouched(it), d = days(touched), cell = cellOf(d);
    const conf = it.confidence, st8 = it.status || '', rejected = /rejected|abandoned/.test(st8), confirmed = /confirmed/.test(st8);
    const k = conf == null ? 0.8 : conf;
    const el = h('article', { class: 'am-row' + (it.id === st.sel ? ' on' : '') + (rejected ? ' rej' : '') + (confirmed ? ' conf' : ''), 'data-id': it.id, tabindex: '0' });
    // the patch: this item as ink
    const patch = h('div', { class: 'am-patch' });
    if (rejected) patch.append(h('i', { class: 'hollow' }));
    else if (confirmed) patch.append(h('i', { class: 'scr solid' }), h('i', { class: 'sign', 'data-st': 'COUNTERSIGNED IN HER HAND' }));
    else patch.append(h('i', { class: 'scr', 'data-scr': scr, 'data-k': String(k), 'data-cell': String(cell) }));
    if (conf != null) patch.append(h('div', { class: 'bit2 num' }, conf.toFixed(2).replace(/^0/, '')));
    const body = h('div', { class: 'am-body' });
    const meta = [it.id.toUpperCase()];
    if (st8) meta.push(STATUS[st8] + (st8 === 'abandoned' ? PP.agentName[ag.id] : ''));
    if (it.target) meta.push('ON ' + PP.shortLabel(it.target).toUpperCase());
    meta.push((PP.state.kept[it.id] ? 'WRITTEN TO TODAY' : 'UNTOUCHED ' + age(d)) + ' · CELL ' + cell);
    body.append(h('div', { class: 'am-meta bit' + (PP.state.kept[it.id] ? ' fresh' : '') }, meta.join(' · ')));
    const title = it.claim || it.title || it.question;
    body.append(h('h3', { class: 'am-claim rd ' + (rejected ? 'g100' : conf == null ? '' : PP.grade(conf)), html: PP.md(title) }));
    if (it.human) body.append(h('div', { class: 'am-her' }, h('span', { class: 'sc' }, `${PP.softDate(it.human.date)} · ${it.human.stance}`), h('br'), it.human.text));
    // history: the confidence at each move, as patches
    if (it.history) body.append(h('div', { class: 'am-hist' }, it.history.map((hh, i) => h('span', { 'data-st': `${PP.bitDate(hh.date)} · ${hh.confidence.toFixed(2)} · ${hh.note.toUpperCase()}` },
      h('i', { class: 'scr', 'data-scr': scr, 'data-k': String(hh.confidence), 'data-cell': String(cellOf(days(hh.date))) }), h('b', { class: 'bit q' }, hh.confidence.toFixed(2).replace(/^0/, '') + (i < it.history.length - 1 ? ' →' : ''))))));
    // the drawer
    const more = h('div', { class: 'am-more' });
    if (it.text) more.append(h('p', { class: 'rd', html: PP.md(it.text) }));
    if (it.summary) more.append(h('p', { class: 'rd', html: PP.md(it.summary) }));
    if (it.evidence) more.append(h('div', { class: 'am-ev' }, it.evidence.map(e => h('div', { class: 'ev ' + (e.weight > 0 ? 'for' : 'against') },
      h('i', { 'data-st': e.weight > 0 ? 'EVIDENCE FOR: INK' : 'EVIDENCE AGAINST: NO INK' }), h('span', { class: 'rd', html: PP.md(e.note) }), link(e.ref)))));
    if (it.history) more.append(h('div', { class: 'am-notes' }, it.history.map(hh => h('div', null, h('span', { class: 'bit q' }, PP.bitDate(hh.date) + ' · ' + hh.confidence.toFixed(2)), h('span', { class: 'rd', html: PP.md(hh.note) })))));
    if (it.revisions) more.append(h('div', { class: 'am-notes' }, it.revisions.map(r => h('div', null, h('span', { class: 'bit q' }, PP.bitDate(r.date)), h('span', { class: 'rd', html: PP.md(r.note) })))));
    if (it.findings) more.append(h('ol', { class: 'am-find rd' }, it.findings.map(f => h('li', { html: PP.md(f) }))));
    if (it.sources) more.append(h('div', { class: 'am-src' }, it.sources.map(s => h('div', { class: 'rd' }, `${s.author}, `, h('em', null, s.title), ` (${s.year})`, s.ref ? link(s.ref) : null))));
    if (it.target) more.append(h('div', { class: 'am-src' }, link(it.target)));
    body.append(more);
    el.append(patch, body);
    el.addEventListener('click', e => { if (e.target.closest('a')) return; select(it.id, true); });
    return el;
  }

  function select(id, toggle) {
    const was = st.sel;
    st.sel = id;
    st.list.querySelectorAll('.am-row').forEach(r => r.classList.toggle('on', r.dataset.id === id && !(toggle && was === id && r.classList.contains('on'))));
    const on = st.list.querySelector('.am-row.on');
    if (on) on.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    history.replaceState(null, '', `#agent-memory/${st.agent}/${id}`); if (PP.cur) PP.cur.arg = `${st.agent}/${id}`;
  }

  G.keys = function (e, typing) {
    if (!st || typing || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === 'Tab') { const i = A.agents.findIndex(a => a.id === st.agent); PP.go('#agent-memory/' + A.agents[(i + (e.shiftKey ? 2 : 1)) % 3].id); return true; }
    const kd = KINDS.find(k => k[2] === e.key);
    if (kd) { st.kind = kd[0]; st.sel = null; build(); return true; }
    const i = st.items.findIndex(x => x.id === st.sel);
    if (e.key === 'j' || e.key === 'ArrowDown') { const n = st.items[Math.min(st.items.length - 1, i + 1)]; if (n) select(n.id); return true; }
    if (e.key === 'k' || e.key === 'ArrowUp') { const n = st.items[Math.max(0, i - 1)]; if (n) select(n.id); return true; }
    // Enter opens the evidence; on an open row it follows the first piece of evidence
    if (e.key === 'Enter') {
      const on = st.list.querySelector('.am-row.on');
      if (on && on.dataset.id === st.sel) { const a = on.querySelector('a.ref'); if (a) PP.go(a.getAttribute('href')); else PP.status('NO EVIDENCE ON FILE FOR THIS ITEM', 2000); }
      else if (st.sel || st.items[0]) select(st.sel || st.items[0].id);
      return true;
    }
    return false;
  };
})();

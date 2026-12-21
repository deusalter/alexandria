/* Agents’ memory: what each agent holds, one item open at a time. */
// ================= AGENTS' MEMORY =================
// Calm as the reader: an index of what the agent holds, one item open at a time in a reading column,
// your replies on the right. The agent's words are in its own face with its rule; never your ink.
S['agent-memory'] = function (main, r) {
  const hl = handLayout();
  const am = hl.lists && hl.lists['agent-memory'];
  const [aid0, item] = (r.arg || 'claude').split('/');
  const aid = am && am.agent && AGENTS.includes(am.agent) ? am.agent : (AGENTS.includes(aid0) ? aid0 : 'claude');
  const ag = A.agent(aid), mem = ag.memory, nm = agentName(aid);
  const page = h('div', { class: 'page memory agents', 'data-agent': aid });
  const onAgentClick = e => {
    hand.userSuperseded('list.arrange', 'agent-memory');
    if (hand.layout && hand.layout.lists) hand.layout.lists['agent-memory'] = null;
    if (location.hash === e.currentTarget.getAttribute('href')) { e.preventDefault(); redraw({ keepScroll: false }); }
  };
  const who = h('div', { class: 'agent-switch' }, AGENTS.map(id => h('a', {
    href: '#agent-memory/' + id,
    class: 'as mk-name' + (id === aid ? ' on' : ''),
    'data-agent': id,
    onclick: onAgentClick,
  }, agentName(id))));
  page.append(where('agent-memory', who));
  const index = h('div', { class: 'mem-index am-index scroller-y' });
  const pane = h('div', { class: 'mem-pane scroller' });
  page.append(h('div', { class: 'mem-split' }, index, pane));
  main.append(page);
  const order = (am && am.order) || 'default';
  const byRecent = (p, q) => (q.updated || q.created || q.date || '').localeCompare(p.updated || p.created || p.date || '');
  let uList = mem.understanding.map(u => Object.assign({ kind: 'understanding' }, u));
  let hList = mem.hypotheses.slice().sort((p, q) => conf(q) - conf(p)).map(x => Object.assign({ kind: 'hypothesis', title: x.claim }, x));
  let iList = mem.interpretations.map(x => Object.assign({ kind: 'interpretation' }, x));
  let rList = mem.research.map(x => Object.assign({ kind: 'research', title: x.question }, x));
  if (order === 'confidence') {
    hList = hList.slice().sort((p, q) => conf(q) - conf(p));
    iList = iList.slice().sort((p, q) => (q.confidence || 0) - (p.confidence || 0));
  } else if (order === 'recent') {
    uList = uList.slice().sort(byRecent);
    hList = hList.slice().sort(byRecent);
    iList = iList.slice().sort(byRecent);
    rList = rList.slice().sort(byRecent);
  }
  let groups = [
    ['understanding', 'Believes', uList],
    ['hypotheses', 'Testing', hList],
    ['interpretations', 'Readings', iList],
    ['research', 'Research', rList],
  ];
  if (am && am.group && am.group !== 'all') {
    const focused = groups.filter(([k, , xs]) => k === am.group && xs.length);
    if (focused.length) groups = focused;
  }
  const all = groups.flatMap(g => g[2]);
  const cur = all.find(x => x.id === item) || all[0];
  const side = x => x.kind === 'research' ? date(x.date).replace(/^\d+ /, '') : ''; // confidence only beside its meter, in the item
  groups.forEach(([, g, xs]) => {
    index.append(h('div', { class: 'yr am-g' }, g));
    xs.forEach(x => index.append(h('a', { href: '#agent-memory/' + aid + '/' + x.id, class: 'mi am-mi' + (x.id === cur.id ? ' on' : '') + (x.kind === 'hypothesis' ? ' st-' + x.status : ''), 'data-id': x.id },
      h('span', { class: 'md label' }, side(x)), h('span', { class: 'mt' }, x.title),
      x.kind === 'hypothesis' ? h('span', { class: 'mk label' }, x.status.replace(/-/g, ' ')) : null)));
  });
  const kindWord = { understanding: 'what it believes about you', hypothesis: 'a claim it is testing', interpretation: 'a reading', research: 'research' }[cur.kind];
  const when = cur.updated || cur.created || cur.date;
  const art = h('article', { class: 'entry am-entry', 'data-agent': aid },
    h('div', { class: 'label' }, kindWord + (when ? ' · ' + date(when) : '')),
    h('h2', { class: 'entry-title am-title', 'data-agent': aid }, cur.title),
    h('div', { class: 'am-by' }, h('span', { class: 'am-badge mk-agent', 'data-agent': aid }, nm), h('span', { class: 'label' }, cur.kind === 'hypothesis' || cur.kind === 'interpretation' ? 'inference, not yours' : '')));
  const voice = paras => h('div', { class: 'am-voice' + (cur.kind === 'hypothesis' || cur.kind === 'interpretation' ? ' mk-inferred' : ''), 'data-agent': aid }, paras.map(p => h('p', { html: md(p) })));
  const sec = (t, ...kids) => h('section', { class: 'am-sec' }, h('div', { class: 'label am-sh' }, t), ...kids);
  if (cur.kind === 'understanding') {
    art.append(voice([cur.text]));
    art.append(sec('How it changed its mind', h('ol', { class: 'am-hist' }, cur.revisions.map(v => h('li', null, h('span', { class: 'label' }, date(v.date)), ' ', h('span', { class: 'am-n', html: md(v.note) }))))));
  }
  if (cur.kind === 'hypothesis') {
    art.append(confMeter(conf(cur)), h('div', { class: 'label am-status' }, cur.status.replace(/-/g, ' ')));
    const ev = (w, t) => { const xs = cur.evidence.filter(e => (w > 0 ? e.weight > 0 : e.weight < 0)); return xs.length ? sec(t, h('ul', { class: 'am-ev' }, xs.map(e => h('li', null, h('span', { html: md(e.note) }), ' ', linkTo(e.ref))))) : null; };
    art.append(...[ev(1, 'For'), ev(-1, 'Against')].filter(Boolean));
    art.append(sec('Confidence over time', h('ol', { class: 'am-hist' }, cur.history.map(v => h('li', null, h('span', { class: 'label' }, date(v.date)), ' ', confMeter(v.confidence), ' ', h('span', { class: 'am-n', html: md(v.note) }))))));
    if (cur.human) art.append(h('aside', { class: 'am-you mk-you' }, h('div', { class: 'label' }, 'You replied, ' + date(cur.human.date)), h('p', { html: md(cur.human.text) })));
  }
  if (cur.kind === 'interpretation') {
    art.append(h('div', { class: 'am-on label' }, 'on ', linkTo(cur.target)), voice([cur.text]), confMeter(cur.confidence));
  }
  if (cur.kind === 'research') {
    art.append(voice([cur.summary]));
    if (cur.findings) art.append(sec('What it found', h('ul', { class: 'am-ev' }, cur.findings.map(f => h('li', { html: md(f) })))));
    if (cur.sources) art.append(sec('Sources', h('ul', { class: 'am-src' }, cur.sources.map(x => h('li', null, x.ref && A.get(x.ref) ? linkTo(x.ref) : h('span', null, x.title), h('span', { class: 'label' }, ' · ' + [x.author, x.year].filter(Boolean).join(', ')))))));
  }
  pane.append(art);
  const i = AGENTS.indexOf(aid), k = all.indexOf(cur);
  const switchAgent = nextAid => {
    if (am && am.agent && hand.userSuperseded) hand.userSuperseded('list.arrange', 'agent-memory');
    if (am && am.agent && hand.layout && hand.layout.lists) hand.layout.lists['agent-memory'] = null;
    go('#agent-memory/' + nextAid, { replace: true });
  };
  onKey([']'], () => switchAgent(AGENTS[(i + 1) % 3]));
  onKey(['['], () => switchAgent(AGENTS[(i + 2) % 3]));
  onKey(['ArrowDown'], () => go('#agent-memory/' + aid + '/' + all[Math.min(all.length - 1, k + 1)].id, { replace: true }));
  onKey(['ArrowUp'], () => go('#agent-memory/' + aid + '/' + all[Math.max(0, k - 1)].id, { replace: true }));
  restList(index);
};

const conf = x => x.history.length ? x.history[x.history.length - 1].confidence : x.confidence;

/* ==== live ==== */

// ---------- empty-safe Agents' memory ----------
const origAgentMemory = surfaces['agent-memory'];
export function mount(main, r, ctx) {
  const [aid0] = (r.arg || 'claude').split('/');
  const aid = AGENTS.includes(aid0) ? aid0 : 'claude';
  const ag = A.agent ? A.agent(aid) : null;
  const mem = (ag && ag.memory) || {};
  const total = (mem.understanding || []).length + (mem.hypotheses || []).length + (mem.interpretations || []).length + (mem.research || []).length;
  if (!ag || !total) {
    const page = h('div', { class: 'page memory agents', 'data-agent': aid });
    const who = h('div', { class: 'agent-switch' }, AGENTS.map(id => h('a', { href: '#agent-memory/' + id, class: 'as mk-name' + (id === aid ? ' on' : ''), 'data-agent': id }, agentName(id))));
    page.append(where('agent-memory', who));
    const index = h('div', { class: 'mem-index am-index scroller-y' }, h('div', { class: 'live-empty-quiet label' }, 'Nothing recorded yet.'));
    const pane = h('div', { class: 'mem-pane scroller' }, emptyState(agentName(aid) + ' has not kept anything in memory yet.'));
    page.append(h('div', { class: 'mem-split' }, index, pane));
    main.append(page);
    const i = AGENTS.indexOf(aid);
    onKey([']'], () => go('#agent-memory/' + AGENTS[(i + 1) % 3], { replace: true }));
    onKey(['['], () => go('#agent-memory/' + AGENTS[(i + 2) % 3], { replace: true }));
    return;
  }
  return origAgentMemory.call(surfaces, main, r);
}

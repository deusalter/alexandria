/* Discoveries: connections the agents found, to keep, contest or dismiss. */
// ================= DISCOVERIES =================
S.discovery = function (main, r) {
  const hl = handLayout();
  const dm = hl.lists && hl.lists['discovery'];
  const verdicts = store.get('verdicts', {});
  const status = d => verdicts[d.id] || d.status;
  const page = h('div', { class: 'page discovery' });
  page.append(where('discovery'));
  const list = h('div', { class: 'disc-list scroller-y' });
  const statusOrder = ['new', 'kept', 'contested', 'dismissed'];
  const heads = { new: 'New', kept: 'Kept', contested: 'Contested', dismissed: 'Dismissed' };
  const wantGroup = dm && dm.group && dm.group !== 'all' && heads[dm.group] ? dm.group : null;
  const wantOrder = (dm && dm.order) || 'status';
  const filtered = wantGroup ? A.discoveries.filter(d => status(d) === wantGroup) : A.discoveries;
  const pool = filtered.length ? filtered : A.discoveries;
  const activeGroup = filtered.length ? wantGroup : null;
  const sections = [];
  if (wantOrder === 'strength') {
    sections.push([activeGroup ? heads[activeGroup] + ' · by strength' : 'By strength', pool.slice().sort((a, b) => (b.strength || 0) - (a.strength || 0))]);
  } else if (wantOrder === 'recent') {
    sections.push([activeGroup ? heads[activeGroup] + ' · most recent' : 'Most recent', pool.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''))]);
  } else if (wantOrder === 'agent') {
    for (const aid of AGENTS) {
      const ds = pool.filter(d => d.agent === aid);
      if (ds.length) sections.push([agentName(aid), ds]);
    }
  } else {
    for (const st of statusOrder) {
      if (activeGroup && st !== activeGroup) continue;
      const ds = pool.filter(d => status(d) === st);
      if (ds.length) sections.push([heads[st], ds]);
    }
  }
  const displayed = sections.flatMap(s => s[1]);
  const argId = r.arg && A.get(r.arg) && A.typeOf(r.arg) === 'discovery' ? r.arg : null;
  let cur = argId || (displayed[0] ? displayed[0].id : null);
  if (!displayed.some(x => x.id === cur) && displayed[0]) cur = displayed[0].id;
  for (const [heading, ds] of sections) {
    list.append(h('div', { class: 'dl-h label' }, heading));
    ds.forEach(d => list.append(h('a', { href: '#discovery/' + d.id, class: 'dl st-' + status(d) + (d.id === cur ? ' on' : ''), tabindex: d.id === cur ? null : '-1' },
      h('span', { class: 'dt' }, d.title), h('span', { class: 'label' }, agentName(d.agent)))));
  }
  const d = A.get(cur), st = status(d);
  const pane = h('div', { class: 'scroller disc-pane' });
  const art = h('article', { class: 'disc st-' + st },
    h('div', { class: 'label' }, `found by ${agentName(d.agent)} · ${date(d.date)}`),
    h('h2', { class: 'disc-title' }, d.title),
    h('div', { class: 'thesis mk-agent mk-inferred', 'data-agent': d.agent },
      h('div', { class: 'who label' }, agentName(d.agent) + ' · inference'), h('p', { html: md(d.thesis) }), confMeter(d.strength)),
    // Evidence by provenance: the book (and any agent's words) on the left; your words and words you
    // received on the right, as everywhere else.
    (() => { const nodes = d.nodes.map((n, k) => {
      const prov = A.provenanceOf(n.ref);
      return h('div', { class: 'node prov-' + prov, 'data-side': prov === 'human' || prov === 'correspondent' ? 'right' : 'left' },
        h('div', { class: 'label' }, (k + 1) + ' · ' + provLabel(prov) + ' · ' + n.role),
        h('blockquote', { class: 'mk-' + (prov === 'human' ? 'you' : prov === 'book' ? 'book' : prov === 'correspondent' ? 'correspondent' : 'agent'), 'data-agent': AGENTS.includes(prov) ? prov : null, html: md('“' + n.quote + '”') }),
        linkTo(n.ref));
    });
    return h('div', { class: 'nodes' }, h('div', { class: 'nodes-col left' }, nodes.filter(n => n.dataset.side === 'left')), h('div', { class: 'nodes-col right' }, nodes.filter(n => n.dataset.side === 'right')));
    })(),
    h('div', { class: 'explain mk-agent', 'data-agent': d.agent }, h('div', { class: 'who label' }, 'Its explanation'), h('p', { html: md(d.explanation) })));
  if (d.response && !verdicts[d.id]) art.append(h('div', { class: 'your-verdict mk-you' }, h('div', { class: 'label' }, 'Your answer, ' + date(d.response.date) + ' · ' + d.response.stance), h('p', { html: md(d.response.text) }), d.response.reason ? h('p', { class: 'label' }, 'Reason: ' + d.response.reason) : null));
  if (verdicts[d.id]) art.append(h('div', { class: 'your-verdict mk-you' }, h('div', { class: 'label' }, 'Your verdict, today'), h('p', null, { kept: 'Kept.', contested: 'Contested: it stands, with your objection beside it.', dismissed: 'Dismissed.' }[verdicts[d.id]])));
  const verdict = v => { verdicts[d.id] = v; store.set('verdicts', verdicts); redraw(); toast({ kept: 'Kept.', contested: 'Contested.', dismissed: 'Dismissed.' }[v]); };
  art.append(h('div', { class: 'verdicts' },
    h('button', { class: 'vb', onclick: () => verdict('kept') }, h('span', { class: 'k' }, 'K'), ' Keep'),
    h('button', { class: 'vb', onclick: () => verdict('contested') }, h('span', { class: 'k' }, 'C'), ' Contest'),
    h('button', { class: 'vb', onclick: () => verdict('dismissed') }, h('span', { class: 'k' }, 'X'), ' Dismiss')));
  pane.append(art);
  page.append(h('div', { class: 'mem-split' }, list, pane));
  main.append(page);
  state.focusTarget = () => pane.querySelector('.node a[href]') || pane.querySelector('.vb');
  onKey(['k', 'K'], () => verdict('kept')); onKey(['c', 'C'], () => verdict('contested')); onKey(['x', 'X'], () => verdict('dismissed'));
  const ids = displayed.map(x => x.id), i = ids.indexOf(cur);
  onKey([']', 'ArrowDown'], () => go('#discovery/' + ids[(i + 1) % ids.length], { replace: true }));
  onKey(['[', 'ArrowUp'], () => go('#discovery/' + ids[(i - 1 + ids.length) % ids.length], { replace: true }));
  restList(list);
};

/* ==== live ==== */

// ---------- empty-safe Discoveries ----------
const origDiscovery = surfaces.discovery;
surfaces.discovery = function (main, r) {
  if (!A.discoveries || !A.discoveries.length) {
    const page = h('div', { class: 'page discovery' });
    page.append(where('discovery'));
    const list = h('div', { class: 'disc-list scroller-y' }, h('div', { class: 'live-empty-quiet label' }, 'None yet.'));
    const pane = h('div', { class: 'scroller disc-pane' }, emptyState('No discoveries yet.'));
    page.append(h('div', { class: 'mem-split' }, list, pane));
    main.append(page);
    return;
  }
  if (!r.arg || !A.get(r.arg)) {
    const patched = Object.assign({}, r, { arg: A.discoveries[0].id });
    return origDiscovery.call(surfaces, main, patched);
  }
  return origDiscovery.call(surfaces, main, r);
};

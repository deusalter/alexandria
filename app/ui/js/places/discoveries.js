/* Discoveries: connections the agents found, each with its evidence, to keep, contest or dismiss. */
import { A, AGENTS, agentName, date, provLabel } from '../archive.js';
import { h, md } from '../dom.js';
import { hand } from '../hand.js';
import { confMeter, emptyState, linkTo, restList, toast, where } from '../pieces.js';
import { redraw } from '../router.js';
import { store } from '../store.js';

const HEADS = { new: 'New', kept: 'Kept', contested: 'Contested', dismissed: 'Dismissed' };
const VERDICT = { kept: 'Kept.', contested: 'Contested: it stands, with your objection beside it.', dismissed: 'Dismissed.' };
const statusOf = d => store.get('verdicts', {})[d.id] || d.status;

/** [heading, discoveries], as an agent asked for them, or by status. */
function sectionsOf(asked) {
  const only = asked && HEADS[asked.group] && A.discoveries.some(d => statusOf(d) === asked.group) ? asked.group : null;
  const pool = A.discoveries.filter(d => !only || statusOf(d) === only), order = asked && asked.order;
  const headed = (lone, among) => (only ? HEADS[only] + ' · ' + among : lone);
  if (order === 'strength') return [[headed('By strength', 'by strength'), pool.sort((a, b) => (b.strength || 0) - (a.strength || 0))]];
  if (order === 'recent') return [[headed('Most recent', 'most recent'), pool.sort((a, b) => (b.date || '').localeCompare(a.date || ''))]];
  const by = order === 'agent' ? AGENTS.map(id => [agentName(id), d => d.agent === id]) : Object.keys(HEADS).map(s => [HEADS[s], d => statusOf(d) === s]);
  return by.map(([heading, test]) => [heading, pool.filter(test)]).filter(s => s[1].length);
}

export function mount(main, r, ctx) {
  const list = h('div', { class: 'disc-list scroller-y' }), pane = h('div', { class: 'scroller disc-pane' });
  main.append(h('div', { class: 'page discovery' }, where('discovery'), h('div', { class: 'mem-split' }, list, pane)));
  const sections = sectionsOf(hand.layout.lists.discovery), shown = sections.flatMap(s => s[1]);
  if (!shown.length) {
    list.append(h('div', { class: 'live-empty-quiet label' }, 'None yet.'));
    pane.append(emptyState('No discoveries yet.'));
    return {};
  }
  const open = shown.find(d => d.id === r.arg) || shown[0];
  for (const [heading, ds] of sections) {
    list.append(h('div', { class: 'dl-h label' }, heading), ...ds.map(d => h('a', {
      href: '#discovery/' + d.id, class: 'dl st-' + statusOf(d) + (d === open ? ' on' : ''), tabindex: d === open ? null : '-1', 'data-id': d.id,
    }, h('span', { class: 'dt' }, d.title), h('span', { class: 'label' }, agentName(d.agent)))));
  }
  const say = verdict => {
    store.set('verdicts', { ...store.get('verdicts', {}), [open.id]: verdict });
    redraw(); toast(HEADS[verdict] + '.');
  };
  pane.append(discovery(open, say));
  ctx.onKey(['k', 'K'], () => say('kept'));
  ctx.onKey(['c', 'C'], () => say('contested'));
  ctx.onKey(['x', 'X'], () => say('dismissed'));
  const step = by => ctx.go('#discovery/' + shown[(shown.indexOf(open) + by + shown.length) % shown.length].id, { replace: true });
  ctx.onKey([']', 'ArrowDown'], () => step(1));
  ctx.onKey(['[', 'ArrowUp'], () => step(-1));
  restList(list);
  return { focus: () => pane.querySelector('.node a[href], .vb') };
}

function discovery(d, say) {
  const verdict = store.get('verdicts', {})[d.id];
  const nodes = d.nodes.map((n, i) => {
    const prov = A.provenanceOf(n.ref), ink = { human: 'you', book: 'book', correspondent: 'correspondent' }[prov] || 'agent';
    // The book, and any agent's words, on the left; your words and those you received on the right, as everywhere.
    return h('div', { class: 'node prov-' + prov, 'data-side': prov === 'human' || prov === 'correspondent' ? 'right' : 'left' },
      h('div', { class: 'label' }, (i + 1) + ' · ' + provLabel(prov) + ' · ' + n.role),
      h('blockquote', { class: 'mk-' + ink, 'data-agent': AGENTS.includes(prov) ? prov : null, html: md('“' + n.quote + '”') }),
      linkTo(n.ref));
  });
  const side = s => h('div', { class: 'nodes-col ' + s }, nodes.filter(n => n.dataset.side === s));
  const button = (key, label, v) => h('button', { type: 'button', class: 'vb', onclick: () => say(v) }, h('span', { class: 'k' }, key), ' ' + label);
  const answer = d.response;
  return h('article', { class: 'disc st-' + statusOf(d), 'data-id': d.id },
    h('div', { class: 'label' }, `found by ${agentName(d.agent)} · ${date(d.date)}`),
    h('h2', { class: 'disc-title' }, d.title),
    h('div', { class: 'thesis mk-agent mk-inferred', 'data-agent': d.agent },
      h('div', { class: 'who label' }, agentName(d.agent) + ' · inference'), h('p', { html: md(d.thesis) }), confMeter(d.strength)),
    h('div', { class: 'nodes' }, side('left'), side('right')),
    h('div', { class: 'explain mk-agent', 'data-agent': d.agent }, h('div', { class: 'who label' }, 'Its explanation'), h('p', { html: md(d.explanation) })),
    verdict ? h('div', { class: 'your-verdict mk-you' }, h('div', { class: 'label' }, 'Your verdict'), h('p', null, VERDICT[verdict]))
      : answer ? h('div', { class: 'your-verdict mk-you' }, h('div', { class: 'label' }, 'Your answer, ' + date(answer.date) + ' · ' + answer.stance), h('p', { html: md(answer.text) }),
        answer.reason ? h('p', { class: 'label' }, 'Reason: ' + answer.reason) : null) : null,
    h('div', { class: 'verdicts' }, button('K', 'Keep', 'kept'), button('C', 'Contest', 'contested'), button('X', 'Dismiss', 'dismissed')));
}

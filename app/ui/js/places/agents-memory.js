/* Agents’ memory: what each agent holds, one thing open at a time in a reading column. Your replies stand
   on the right. An agent's words are in its own face with its rule, never in your ink. */
import { A, AGENTS, agentName, date } from '../archive.js';
import { h, md } from '../dom.js';
import { hand } from '../hand.js';
import { confMeter, emptyState, linkTo, restList, where } from '../pieces.js';
import { hrefFor, redraw } from '../router.js';

const ID = 'agent-memory';
const when = x => x.updated || x.created || x.date || '';
/** How sure it is now: the last entry of a hypothesis's history. */
const sureness = x => (x.history && x.history.length ? x.history[x.history.length - 1].confidence : x.confidence) || 0;
const KIND_WORD = { understanding: 'what it believes about you', hypothesis: 'a claim it is testing', interpretation: 'a reading', research: 'research' };
const words = x => String(x.status || '').replace(/-/g, ' ');

/** [group id, heading, what is in it], in the order asked for. */
function groupsOf(mem, order, only) {
  const by = order === 'recent' ? (a, b) => when(b).localeCompare(when(a)) : order === 'confidence' ? (a, b) => sureness(b) - sureness(a) : null;
  const sorted = (xs, usual) => (by || usual ? xs.sort(by || usual) : xs);
  const list = (key, kind, title) => (mem[key] || []).map(x => ({ kind, title: x[title], ...x }));
  const groups = [
    ['understanding', 'Believes', sorted(list('understanding', 'understanding', 'title'))],
    ['hypotheses', 'Testing', sorted(list('hypotheses', 'hypothesis', 'claim'), (a, b) => sureness(b) - sureness(a))],
    ['interpretations', 'Readings', sorted(list('interpretations', 'interpretation', 'title'))],
    ['research', 'Research', sorted(list('research', 'research', 'question'))],
  ].filter(g => g[2].length);
  const one = groups.filter(g => g[0] === only);
  return one.length ? one : groups;
}

export function mount(main, r, ctx) {
  const asked = hand.layout.lists[ID]; // how an agent set this list, if one did
  const [named, item] = (r.arg || '').split('/');
  const agent = [asked && asked.agent, named].find(x => AGENTS.includes(x)) || 'claude';
  const yours = () => { hand.userSuperseded('list.arrange', ID); hand.layout.lists[ID] = null; }; // choosing an agent yourself ends what one chose
  const choose = e => { yours(); if (location.hash === e.currentTarget.getAttribute('href')) { e.preventDefault(); redraw({ keepScroll: false }); } };
  const turn = by => { if (asked && asked.agent) yours(); ctx.go('#agent-memory/' + AGENTS[(AGENTS.indexOf(agent) + by + AGENTS.length) % AGENTS.length], { replace: true }); };
  ctx.onKey([']'], () => turn(1));
  ctx.onKey(['['], () => turn(-1));

  const index = h('div', { class: 'mem-index am-index scroller-y' }), pane = h('div', { class: 'mem-pane scroller' });
  main.append(h('div', { class: 'page memory agents', 'data-agent': agent },
    where(ID, h('div', { class: 'agent-switch' }, AGENTS.map(id => h('a', { href: '#agent-memory/' + id, class: 'as mk-name' + (id === agent ? ' on' : ''), 'data-agent': id, onclick: choose }, agentName(id))))),
    h('div', { class: 'mem-split' }, index, pane)));

  const groups = groupsOf((A.agent(agent) || {}).memory || {}, asked && asked.order, asked && asked.group);
  const all = groups.flatMap(g => g[2]);
  if (!all.length) {
    index.append(h('div', { class: 'live-empty-quiet label' }, 'Nothing recorded yet.'));
    pane.append(emptyState(agentName(agent) + ' has not kept anything in memory yet.'));
    return {};
  }
  const open = all.find(x => x.id === item) || all[0];
  for (const [, heading, xs] of groups) {
    index.append(h('div', { class: 'yr am-g' }, heading));
    xs.forEach(x => index.append(h('a', { href: '#agent-memory/' + agent + '/' + x.id, class: 'mi am-mi' + (x === open ? ' on' : '') + (x.kind === 'hypothesis' ? ' st-' + x.status : ''), 'data-id': x.id },
      h('span', { class: 'md label' }, x.kind === 'research' ? date(x.date).replace(/^\d+ /, '') : ''), h('span', { class: 'mt' }, x.title),
      x.kind === 'hypothesis' ? h('span', { class: 'mk label' }, words(x)) : null)));
  }
  pane.append(thing(agent, open));
  const step = by => ctx.go('#agent-memory/' + agent + '/' + all[Math.max(0, Math.min(all.length - 1, all.indexOf(open) + by))].id, { replace: true });
  ctx.onKey(['ArrowDown'], () => step(1));
  ctx.onKey(['ArrowUp'], () => step(-1));
  restList(index);
  return {};
}

function thing(agent, x) {
  const guess = x.kind === 'hypothesis' || x.kind === 'interpretation';
  const voice = text => h('div', { class: 'am-voice' + (guess ? ' mk-inferred' : ''), 'data-agent': agent }, h('p', { html: md(text) }));
  const section = (title, body) => h('section', { class: 'am-sec' }, h('div', { class: 'label am-sh' }, title), body);
  const history = (title, xs, meter) => (xs && xs.length ? section(title, h('ol', { class: 'am-hist' }, xs.map(v => h('li', null,
    h('span', { class: 'label' }, date(v.date)), ' ', meter ? confMeter(v.confidence) : null, meter ? ' ' : null, h('span', { class: 'am-n', html: md(v.note) }))))) : null);
  const evidence = (title, side) => {
    const xs = (x.evidence || []).filter(e => (side > 0 ? e.weight > 0 : e.weight < 0));
    return xs.length ? section(title, h('ul', { class: 'am-ev' }, xs.map(e => h('li', null, h('span', { html: md(e.note) }), ' ', e.ref ? linkTo(e.ref) : null)))) : null;
  };
  const parts = {
    understanding: () => [voice(x.text), history('How it changed its mind', x.revisions)],
    hypothesis: () => [confMeter(sureness(x)), h('div', { class: 'label am-status' }, words(x)), evidence('For', 1), evidence('Against', -1), history('Confidence over time', x.history, true),
      x.human ? h('aside', { class: 'am-you mk-you' }, h('div', { class: 'label' }, 'You replied, ' + date(x.human.date)), h('p', { html: md(x.human.text) })) : null],
    interpretation: () => [x.target ? h('div', { class: 'am-on label' }, 'on ', linkTo(x.target)) : null, voice(x.text), x.confidence != null ? confMeter(x.confidence) : null],
    research: () => [voice(x.summary),
      x.findings && x.findings.length ? section('What it found', h('ul', { class: 'am-ev' }, x.findings.map(f => h('li', { html: md(f) })))) : null,
      x.sources && x.sources.length ? section('Sources', h('ul', { class: 'am-src' }, x.sources.map(s => h('li', null, s.ref && A.typeOf(s.ref) ? linkTo(s.ref) : h(hrefFor(s.ref) ? 'a' : 'span', { class: 'xref', href: hrefFor(s.ref) }, s.title),
        h('span', { class: 'label' }, ' · ' + [s.author, s.year].filter(Boolean).join(', ')))))) : null],
  }[x.kind]();
  return h('article', { class: 'entry am-entry', 'data-agent': agent, 'data-id': x.id },
    h('div', { class: 'label' }, [KIND_WORD[x.kind], date(when(x))].filter(Boolean).join(' · ')),
    h('h2', { class: 'entry-title am-title', 'data-agent': agent }, x.title),
    h('div', { class: 'am-by' }, h('span', { class: 'am-badge mk-agent', 'data-agent': agent }, agentName(agent)), h('span', { class: 'label' }, guess ? 'inference, not yours' : '')),
    parts);
}

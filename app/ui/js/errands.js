/* What agents were sent to read: the list of errands as the archive has it, and what every screen that sends one shares.
   Drawn by places/errands.js and, beside a question, by ask.js. */
import { A, agentName, api } from './archive.js';
import { emit, on } from './bus.js';
import { h } from './dom.js';
import { arrow, openMenu } from './menu.js';
import { count, toast } from './pieces.js';
import { ofErrand } from '../desk/passage.js';
import { go, hrefFor } from './router.js';

export const errands = { list: null, failed: false };
let loading = null;
export function loadErrands() {
  loading ||= api('GET', '/api/errands')
    .then(
      r => Object.assign(errands, { list: r.errands, failed: false }),
      () => Object.assign(errands, { failed: true }),
    )
    .finally(() => {
      loading = null;
      emit('errands');
    });
  return loading;
}
let stale = false;
on('errands:changed', async () => {
  // Told of a change while the last one is being read: read once more after it.
  if (stale) return;
  stale = !!loading;
  if (loading) await loading;
  stale = false;
  loadErrands();
});

let drawLink = null; // of the link on the page now. One listener for all of them, so that a page you have left is let go
on('errands', () => drawLink?.());
/** The way to them, with how many are back that you have not looked at. */
export function errandsLink() {
  const n = h('span', { class: 'n' }),
    el = h('a', { class: 'mbt', href: '#errands' }, 'Reading reports ', n);
  const draw = () => {
    const back = (errands.list || []).filter(e => e.isNew).length;
    n.textContent = back || '';
    el.setAttribute('aria-label', back ? `Reading reports, ${back} back` : 'Reading reports');
  };
  drawLink = draw;
  if (!errands.list) loadErrands();
  draw();
  return el;
}

/** Your shelves: the names you gave when you added books. */
export const shelves = () =>
  [...new Set(A.works.flatMap(w => w.collections || []))]
    .sort((a, b) => a.localeCompare(b))
    .map(name => ({ id: 'shelf:' + name, name, ids: A.works.filter(w => (w.collections || []).includes(name)).map(w => w.id) }));
export const nameOf = b => A.get(b.id || b.workId)?.short || b.title;
/** "Walden, chapters 8 to 18" */
export const stretch = u => `${nameOf(u)}, ${u.from === u.to ? 'chapter ' + u.from : `chapters ${u.from} to ${u.to}`}`;
/** Where it is, in words that can be checked. */
export function whereItIs(e) {
  if (e.state === 'waiting') return 'Waiting';
  if (e.elsewhere) return 'On your other computer';
  if (e.writing) return 'Writing it down';
  if (e.reading) return `${nameOf(e.reading)}, ${e.reading.chapter} of ${count(e.reading.chapters, 'chapter')}`;
  if (e.state === 'stopped') return 'Stopped';
  if (e.state === 'done') return e.answered === 'no' || !e.claims ? 'Not answered' : count(e.claims, 'claim');
  return '';
}

const CEILINGS = [5, 10, 20, 40, 80, 160, 320, 640, 1000];
/* What sending it means, in one line, before it goes: the calls, whose they are, and how many at most.
   ask(): { agent, works, anchor }. ready(plan or null) says whether it can go. */
export function terms({ ask, ready }) {
  let ceiling = 40,
    turn = 0,
    timer = null;
  const line = h('p', { class: 'et-calls' }),
    rest = h('p', { class: 'et-rest' }),
    el = h('div', { class: 'terms', 'aria-live': 'polite' }, line, rest);
  const most = () =>
    h(
      'button',
      {
        type: 'button',
        class: 'et-most',
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
        'aria-label': `At most ${ceiling} calls`,
        onclick: e =>
          openMenu(
            e.currentTarget,
            CEILINGS.map(n => ({ label: String(n), on: n === ceiling, act: () => ((ceiling = n), look()) })),
            { label: 'At most' },
          ),
      },
      `${ceiling} at most`,
      arrow(),
    );
  async function read(mine) {
    const { agent, works, anchor } = ask();
    let plan;
    try {
      plan = await api('POST', '/api/errands/plan', { agent, works, ceiling, anchor });
    } catch (e) {
      if (mine === turn) say(e.message || 'The server cannot be reached.');
      return;
    }
    if (mine !== turn) return;
    if (plan.blockedReason || !plan.calls.planned) return say(plan.blockedReason || 'There is nothing here that may be read.');
    line.replaceChildren(`${count(plan.calls.willMake, 'call')} to ${agentName(agent)}, `, most());
    rest.replaceChildren(
      ...[
        plan.unread.length ? 'Not read: ' + few(plan.unread.map(stretch)) + '.' : null,
        plan.keptBack ? `${count(plan.keptBack, 'book')} you keep from the agents ${plan.keptBack === 1 ? 'stays' : 'stay'} out.` : null,
      ]
        .filter(Boolean)
        .flatMap((x, i) => (i ? [' ', x] : [x])),
    );
    ready({ agent, works, ceiling, anchor });
  }
  function say(words) {
    line.replaceChildren(words);
    rest.replaceChildren();
  }
  /** What it would read has changed. */
  function look() {
    const mine = ++turn;
    clearTimeout(timer);
    ready(null);
    if (!ask().works.length || !ask().agent) return say('');
    timer = setTimeout(() => read(mine), 120);
  }
  return Object.assign(el, { look });
}
export const few = (all, n = 3) => (all.length > n ? [...all.slice(0, n - 1), `${all.length - n + 1} more`] : all).join('; ');

/** A question, the words it is about and books, carried from where you were to the page where you choose them. */
export const carried = { question: '', works: [], agent: null, anchor: null };
/** The words it is asked about, in the letters of whoever wrote them. */
export function aboutWords({ ref, block, textId, quote }) {
  const at = ref || block || textId;
  return h('a', { class: 'eo-about ' + (/^t-/.test(at) ? 'mk-book' : 'mk-you'), href: (at && hrefFor(at)) || (textId && hrefFor(textId)) }, `“${quote.replace(/\u00ad/g, '')}”`); // without the places where a line may break
}
export async function sendOff({ agent, works, ceiling, question, anchor }) {
  const { errand } = await api('POST', '/api/errands', { agent, works, ceiling, question, anchor });
  loadErrands();
  return errand;
}

/** Beside a question: what an agent sent off with it would read, what that means, and Send off.
    book: the one the question is about; anchor: the words you chose in it, or null. agent(), question(): as they are when it goes; no agent, and it cannot. gone(): it is on its way. */
export function slip({ book, anchor, agent, question, cancel, gone }) {
  const mine = A.get(book),
    sets = shelves();
  let reads = { name: nameOf(mine), works: [book] },
    plan = null;
  const b = (label, onclick, cls = '', more = {}) => h('button', { type: 'button', class: 'mbt ' + cls, onclick, ...more }, label);
  const what = b('', e => {
    const at = e.currentTarget;
    const put = to => () => ((reads = to), draw(), line.look(), at.focus());
    openMenu(
      at,
      [
        ...[{ name: nameOf(mine), works: [book] }, ...sets.map(x => ({ name: x.name, works: x.ids }))].map(x => ({ label: x.name, on: x.name === reads.name, act: put(x) })),
        agent() && { label: 'Some books…', act: elsewhere }, // while nobody can go there is nothing to take there
      ].filter(Boolean),
      { label: 'What to read' },
    );
  }, 'sl-what', { 'aria-haspopup': 'menu', 'aria-expanded': 'false' });
  const send = b('Send off', off, 'main'),
    line = terms({ ask: () => ({ agent: agent(), works: reads.works, anchor }), ready: p => ((plan = p), ready()) });
  const el = h('div', { class: 'dl-slip' }, h('p', { class: 'sl-reads' }, 'Reads ', what), line, h('div', { class: 'sl-acts' }, send, b('Cancel', cancel)));
  const draw = () => {
    what.replaceChildren(reads.name, ' ', arrow());
    what.setAttribute('aria-label', 'Reads ' + reads.name);
  };
  const ready = () => {
    send.disabled = !plan || !question().trim();
  };
  function elsewhere() {
    Object.assign(carried, { question: question().trim(), works: [...reads.works], agent: agent(), anchor });
    gone();
    go('#errands/new');
  }
  async function off() {
    if (send.disabled) return;
    send.disabled = true;
    try {
      const errand = await sendOff({ ...plan, question: question().trim() });
      gone();
      toast(agentName(errand.agent) + ' is reading.', 6000, { label: 'See', run: () => go('#errands/' + errand.id) });
    } catch (e) {
      toast(e.message || 'That could not be sent.');
      ready();
    }
  }
  draw();
  ready();
  line.look();
  return { el, off, ready, look: line.look, focus: () => what.focus() };
}

// ---------- notes they proposed ----------
/* Notes that agents proposed beside a passage: the list as the archive has it, and the way to them. Drawn by places/proposed.js. */
export const proposed = { list: null, failed: false };
let reading = null, again = false;
export function loadProposed() {
  if (reading) return (again = true), reading; // something changed while it was read: once more after it
  reading = api('GET', '/api/proposals')
    .then(
      r => Object.assign(proposed, { list: r.proposals.filter(p => !ofErrand(p)).reverse(), failed: false }),
      () => Object.assign(proposed, { failed: true }),
    )
    .finally(() => {
      reading = null;
      if (again) return (again = false), loadProposed();
      emit('proposed');
    });
  return reading;
}
let drawWay = null, // of the link on the page now
  way = null;
on('proposed', () => drawWay?.());
on('proposed:changed', () => (proposed.list || drawWay) && loadProposed());
/** The way to them, there only while one waits. */
export function proposedLink() {
  const el = (way = h('span', { hidden: true }, h('a', { class: 'mbt', href: '#proposed' })));
  drawWay = () => {
    const n = (proposed.list || []).filter(p => p.status === 'pending').length;
    el.hidden = !n;
    el.firstChild.replaceChildren('Proposed notes\u00a0', h('span', { class: 'n' }, String(n)));
  };
  drawWay();
  loadProposed();
  return el;
}
// An agent in a window of its own writes without a word to this one.
const back = () => document.visibilityState === 'visible' && way?.isConnected && loadProposed();
addEventListener('focus', back);
document.addEventListener('visibilitychange', back);

// ---------- what you took ----------
/* What you took, a claim from an errand or from two agents or a note an agent proposed, stands in the margin of the book, signed. It is asked for once, and again when one of them changes. */
let taken = null;
function loadTaken() {
  return api('GET', '/api/proposals?status=accepted').then(
    r => {
      const was = JSON.stringify(taken || []);
      taken = r.proposals;
      if (JSON.stringify(taken) !== was) emit('taken');
    },
    () => {},
  );
}
export const takenAgain = () => taken && loadTaken();
on('errands', takenAgain);
on('two:changed', takenAgain);
on('proposed:changed', takenAgain);
/** Those that stand in a chapter: { id, agent, target, text, from, disputed?, against? }. `beside` gives the paragraph a passage stands beside: itself, or for a footnote the one it hangs on. from: the errand or the conversation, null for a note that was proposed. disputed: { agent, note }, what the other of two agents holds against it; against, in the same form, what it was said against. */
export function takenBeside(beside) {
  if (!taken) {
    taken = [];
    loadTaken();
  }
  const at = p => beside(p.place || p.target);
  return taken.filter(at).map(p => ({ id: p.id, agent: p.agent, target: at(p), text: p.note, from: ofErrand(p) ? p.reason.split(':')[0] : null, disputed: p.disputed || null, against: p.against || null }));
}

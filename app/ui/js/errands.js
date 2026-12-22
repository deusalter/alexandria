/* What agents were sent to read: the list of errands as the archive has it, and what every screen that sends one shares.
   Drawn by places/errands.js and, beside a question, by ask.js. */
import { A, agentName, api } from './archive.js';
import { emit, on } from './bus.js';
import { h } from './dom.js';
import { openMenu } from './menu.js';
import { count } from './pieces.js';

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
  if (e.state === 'done') return e.claims ? count(e.claims, 'claim') : 'Nothing found';
  return '';
}

const CEILINGS = [5, 10, 20, 40, 80, 160, 300];
/* What sending it means, in one line, before it goes: the calls, whose they are, and how many at most.
   ask(): { agent, works }. ready(plan or null) says whether it can go. */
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
      h('span', { class: 'mb-more', 'aria-hidden': 'true' }, ' ▾'),
    );
  async function read(mine) {
    const { agent, works } = ask();
    let plan;
    try {
      plan = await api('POST', '/api/errands/plan', { agent, works, ceiling });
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
    ready({ agent, works, ceiling });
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

/** A question and books, carried from where you were to the page where you choose them. */
export const carried = { question: '', works: [], agent: null };
export async function sendOff({ agent, works, ceiling, question }) {
  const { errand } = await api('POST', '/api/errands', { agent, works, ceiling, question });
  loadErrands();
  return errand;
}

/* How agents made your graph look: the ones that are kept, the one that is worn, and the one being made. Making one goes on
   while you do something else: the agent writes it, the app draws it out of sight, the agent looks at the picture and mends
   it, and only what is left at the end is shown and kept. */
import { api, agentName } from '../archive.js';
import { on, onFiles } from '../bus.js';
import { store } from '../store.js';
import { askServer } from '../stream.js';

const pictures = (...asked) => import('./easel.js').then(m => m.pictures(...asked)); // fetched with the first one that is painted

/** The graphs an agent can make look another way. */
export const PAINTED = {
  planet: 'Planet',
  celestial: 'Uranographia',
  murmuration: 'Murmuration',
  cloisonne: 'Cloisonné',
  pixelfield: 'Pixelfield',
};
const LOOKS = 2, // how often it sees what it made
  MENDS = 3; // and how often what cannot be drawn goes back to it
const heard = new Set();
/** Calls fn when one is kept, thrown away or worn, when something else did that, and at every step of the one being made. Returns how to stop. */
export const onChange = fn => (heard.add(fn), () => heard.delete(fn));
const changed = what => heard.forEach(fn => fn(what));

// ---------- the ones that are kept ----------
let kept = null, // those known so far
  reading = null, // the answer that is waited for, or the one that holds
  holds = false; // whether those known are what the archive has
function read() {
  holds = false;
  const now = (reading = api('GET', '/api/compositions').then(
    r => {
      if (now === reading) [kept, holds] = [r.compositions, true];
    },
    e => {
      if (now === reading) reading = null;
      throw e;
    },
  ));
  return now;
}
export async function all() {
  for (let now; now !== reading;) await (now = reading || read()); // again, if the archive has changed meanwhile
  return kept;
}
/** The archive has changed. Those known stay known until they are read again: an agent can put one on at any moment. */
const again = () => {
  reading = null;
  if (kept) all().catch(() => {});
};
on('archive:changed', again);
on('elsewhere', ({ changes }) => { if (!changes || changes.some(c => c.kind === 'composition')) again(); });
/** One came or went here. A list that was asked for before that does not count any more. */
const now = list => {
  kept = list;
  if (list && holds) reading = Promise.resolve();
  else again();
};
// An agent can be asked to put one on wherever you are.
setTimeout(() => all().catch(() => {}), 1000);
/** Those that have been read so far, at once. */
export const known = () => kept || [];
// What follows from the new list waits until the files have settled.
onFiles('composition', async () => {
  const list = await all().catch(() => null);
  if (!list) return;
  if (worn() && !list.some(c => c.id === worn().id)) wear(null); // the one you wear was thrown away
  changed('elsewhere');
});
/** Its address. When it was made is part of it: another one with the same title can have the id of one you threw away. */
export const pictureOf = c => `/api/compositions/${encodeURIComponent(c.id)}/picture?made=${encodeURIComponent(c.made || '')}`;

async function keep(composition, agent, wish, picture) {
  const { composition: c } = await api('POST', '/api/compositions', { composition, agent, wish, picture: await inBase64(picture) });
  now(kept && [c, ...kept.filter(x => x.id !== c.id)]);
  changed('kept');
  return c;
}
/** Into the trash. Gives back how to have it again. */
export async function throwAway(c) {
  const picture = await (await fetch(pictureOf(c))).blob();
  await api('DELETE', `/api/compositions/${encodeURIComponent(c.id)}`);
  if (worn()?.id === c.id) wear(null);
  now(kept && kept.filter(x => x.id !== c.id));
  changed('gone');
  return () => keep(c, c.agent, c.wish, picture);
}
/** The file to hand to somebody else, and one that somebody handed to you: it is drawn on your graph, and kept. */
export const toHandOn = async c =>
  new File([JSON.stringify(await api('GET', `/api/compositions/${encodeURIComponent(c.id)}/file`), null, 2)], `${c.id}.json`, {
    type: 'application/json',
  });
export async function takeIn(file) {
  let made = null;
  try {
    made = JSON.parse(await file.text());
  } catch {}
  if (!made || !Object.hasOwn(PAINTED, made.graph)) throw new Error('That file is not a picture of a graph.');
  const [picture] = await pictures(made.graph, made, [{ width: 1600 }]);
  return keep(made, made.agent, '', picture);
}

// ---------- the one that is worn ----------
/** { id, graph, title, agent, made } of the one your graph wears, or null. */
export const worn = () => {
  const w = store.get('graph.worn', null);
  return w && Object.hasOwn(PAINTED, w.graph) ? w : null;
};
export function wear(c) {
  store.set('graph.worn', c ? { id: c.id, graph: c.graph, title: c.title, agent: c.agent, made: c.made } : null);
  changed('worn');
}

// ---------- the one being made ----------
/** { agent, graph, wish, from, title, colours: [[name, hex]], look, draft, failed, stop() } or null. draft: an address of the
    picture it is looking at; look: how often it has seen what it made. Before an agent is sent a picture of your graph for the
    first time, you see it: asks is its address (true until it is drawn), names whether titles stand in it, and send() your yes. */
export let making = null;

const inBase64 = blob =>
  new Promise((done, no) => {
    const read = new FileReader();
    read.onload = () => done(read.result.split(',')[1]);
    read.onerror = no;
    read.readAsDataURL(blob);
  });
const PATIENT = { width: 1280 }; // what an agent is shown

/** One look: { composition }, { refused, attempt } or { done }. */
const look = (m, payload) =>
  new Promise((done, no) => {
    askServer('/api/compositions/ask', payload, {
      ctrl: m.ctrl,
      otherwise: 'done',
      onFail: said => no(new Error(said)),
      unfinished: () => no(new Error(`${agentName(m.agent)} stopped before it was done.`)),
      onEvent(kind, data) {
        if (kind === 'colour') m.colours = [...m.colours.filter(([k]) => k !== data.name), [data.name, data.hex]];
        else if (kind === 'title') m.title = data.title;
        else if (kind === 'done') return (done(data), true);
        changed('making');
        return false;
      },
    });
    m.ctrl.signal.addEventListener('abort', () => no(Object.assign(new Error('Stopped.'), { stopped: true })), { once: true });
  });

/** Which agents you have let see a picture of your graph, each 'names' or 'nameless'. */
const seenBy = () => store.get('graph.shown-to', null) || {};

/** Has an agent make one, or one like `from`, changed as you wish. Resolves to what is kept, or null when you stopped it or it came to nothing: making.failed says why. */
export async function make({ agent, graph, wish = '', from = null }) {
  if (making && !making.failed) return null;
  if (from) graph = from.graph;
  const m = (making = {
    agent,
    graph,
    wish,
    from,
    title: '',
    colours: [],
    look: 0,
    draft: null,
    asks: !seenBy()[agent],
    names: false,
    failed: null,
    ctrl: new AbortController(),
    stop() {
      m.ctrl.abort();
      leave();
    },
  });
  const leave = () => {
    for (const src of [m.draft, m.asks]) if (typeof src === 'string') URL.revokeObjectURL(src);
    if (making === m) making = null;
    changed('making');
  };
  changed('making');
  try {
    let { names } = await api('GET', '/api/compositions/picture-for-agents');
    const shown = { ...PATIENT, names };
    const [plain] = await pictures(graph, from, [shown], { signal: m.ctrl.signal });
    if (m.ctrl.signal.aborted) return null;
    if (!seenBy()[agent] || (names && seenBy()[agent] === 'nameless')) {
      [m.names, m.asks] = [names, URL.createObjectURL(plain)];
      await new Promise((yes, no) => {
        m.send = yes;
        m.ctrl.signal.addEventListener('abort', no, { once: true });
        changed('making');
      });
      store.set('graph.shown-to', { ...seenBy(), [agent]: names ? 'names' : 'nameless' });
      URL.revokeObjectURL(m.asks);
      m.asks = null;
    }
    let good = null, // the last one that could be drawn
      best = null,
      picture = plain,
      said = {};
    const refuse = (why, attempt) => {
      said = { refused: why, attempt };
      picture = plain;
      refusals++;
    };
    let refusals = 0;
    while (m.look <= LOOKS && refusals < MENDS) {
      m.colours = [];
      changed('making');
      const answer = await look(m, {
        agent,
        graph,
        wish,
        ...(from ? { from: from.id } : {}),
        nameless: !names,
        picture: await inBase64(picture),
        ...said,
        ...(m.look ? { round: m.look, rounds: LOOKS } : {}),
      });
      if (answer.done) break;
      if (answer.refused) {
        refuse(answer.refused, answer.attempt);
        continue;
      }
      try {
        const [large, seen] = await pictures(graph, answer.composition, [{ width: 1600 }, shown], { signal: m.ctrl.signal });
        [good, best, picture] = [answer.composition, large, seen];
        said = { composition: good };
        if (m.draft) URL.revokeObjectURL(m.draft);
        m.draft = URL.createObjectURL(large);
        m.title = good.title;
        m.look++;
      } catch (e) {
        refuse(e.message, answer.composition);
      }
      if (m.ctrl.signal.aborted) return null;
    }
    if (!good) throw new Error(`${agentName(agent)} wrote nothing that could be drawn: ${said.refused || 'try again.'}`);
    const c = await keep(good, agent, wish, best);
    leave();
    return c;
  } catch (e) {
    if (m.ctrl.signal.aborted) return null;
    m.failed = e.message;
    changed('making');
    return null;
  }
}
export const forgive = () => {
  if (making?.failed) making = null;
};

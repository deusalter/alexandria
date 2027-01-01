// Two passages that cannot both be true, found by an agent you ask about one name. What it found is kept in the archive and
// looked up in the text as it stands: when you have changed one of the two, it is gone. “This is meant” puts it away for good.
import { stands } from '../desk/passage.js';
import { knownAgentList, pickAgent, yourAgents } from '../js/yours.js';
import { bodyOf, sectionOf } from './text.js';
import { same } from './said.js';

const many = (n) => (n === 1 ? 'a contradiction' : n + ' contradictions');

// o: { id, api, view, draft, store, say(text, act, long), agents: { ids, nameOf(id), hear(url, body, on) } or none, drawn(), see(name) }
export function makeDisagreements(o) {
  const url = `/api/manuscripts/${encodeURIComponent(o.id)}/disagreements`; let list = [], who = [], run = null, dead = false, left = 0, told = Promise.resolve();
  async function load() {
    if (!o.agents) return; if (!who.length) yourAgents().then((have) => { const allowed = o.agents.ids.filter((id) => have.includes(id)); const first = pickAgent(allowed, knownAgentList()); who = allowed.sort((x, y) => (y === first) - (x === first)); if (who.length && !dead) o.drawn(); }).catch(() => { /* then there are none to ask */ });
    const d = await o.api('GET', url).catch(() => null); if (d && !dead) list = d.disagreements;
  }
  // Those about this line whose two passages both stand in the text now: [{ d, first: { n, off, long }, second }].
  function of(line) {
    const state = o.view.state, find = (s) => { const own = sectionOf(state, 'chapter', s.chapter), i = own ? stands(bodyOf(state, own), s) : -1; return i < 0 ? null : { n: String(s.chapter).padStart(2, '0'), off: i, long: s.words.length }; };
    return list.filter((d) => [line.name, ...line.also].some((n) => same(n, d.name))).map((d) => ({ d, first: find(d.first), second: find(d.second) })).filter((x) => x.first && x.second);
  }
  const settle = (d, state) => { if (state === 'meant') list = list.filter((x) => x !== d); else if (!list.includes(d)) list = [...list, d]; o.drawn(); told = told.then(() => o.api('PATCH', url, { states: { [d.id]: state } })).catch(() => o.say('It could not be kept.')); };
  async function ask(name, agent) {
    if (run || !who.includes(agent)) return; o.store.set('lastAgent', agent); const ctrl = new AbortController(), says = o.agents.nameOf(agent), it = run = { name, text: `${says} is reading.`, added: 0, stop() { ctrl.abort(); left = performance.now(); over('Stopped.'); } };
    const over = (text) => { if (run !== it) return; run = null; if (dead) return; o.drawn(it.added ? name : null); o.say(text, it.added && !o.shown() ? { word: 'See', fn: () => o.see(name) } : null); }; o.drawn(); await o.draft.save(); if (run !== it || dead) return;
    o.agents.hear(url + '/ask', { agent, name }, {
      ctrl, otherwise: 'message', letGoBy: left && left + 5000, onFail: (m) => over(m), unfinished: () => over('The answer was broken off.'),
      onEvent(kind, data) {
        if (dead) return true; if (kind === 'started') { it.text = `${says} is reading ${data.places} places.`; o.drawn(); } else if (kind === 'found') { it.added++; list = [...list, data.disagreement]; }
        else if (kind === 'done') { over(it.added ? `${says} found ${many(it.added)}.` : data.dropped ? `${says} answered, but not in words that stand here.` : `${says} found no contradiction.`); return true; } return false;
      },
    });
  }
  return { load, of, ask, settle, get who() { return who; }, get run() { return run; }, destroy() { dead = true; run?.stop(); } };
}

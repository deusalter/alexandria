/* Settings, Agents: your archive in an agent's own window. Which agent may read it there, and in which of your folders.
   Each agent has limits of its own (server/mcp/external.mjs): what is changed in one row changes nothing in another. */
import { agentName, api } from '../archive.js';
import { h } from '../dom.js';
import { choice, markChoice } from '../pieces.js';

const WHERE = [['off', 'Off'], ['projects', 'In these projects'], ['all', 'Everywhere']];
const going = new Map(); // agent → { to, folders, done }: what is under way goes on when you leave the page
const had = new Map();   // agent → its folders when it was switched off, for as long as the app is open
const word = (label, onclick, more) => h('button', { type: 'button', class: 'word', onclick, ...more }, label);
const last = path => path.split(/[\\/]/).filter(Boolean).pop() || path;
const inside = path => { const at = path.replace(/[\\/]+$/, ''), cut = Math.max(at.lastIndexOf('/'), at.lastIndexOf('\\')); return at.slice(0, cut) || at.slice(0, cut + 1); }; // the folder it stands in
const AS = /Win/.test(navigator.platform) ? 'C:\\Users\\you\\Documents\\Thesis' : '/Users/you/Documents/Thesis';

/** The question, above the agents, and how much they would read. */
export const ownReads = host => host.append(h('p', { class: 'own-reads', role: 'status' }, 'May they read it in their own windows? ', h('span')));

/** ask: the line with the question. rows: { id, at } of each agent that is installed; its choice is put on its own row.
    Where this app cannot be reached from outside there is nothing to choose, and no question. */
export function ownWindows(ask, rows) {
  api('GET', '/api/mcp/external').then(got => {
    if (!got.available) { ask.hidden = true; return; }
    ask.querySelector('.own-reads span').textContent = got.readable.summary;
    for (const { id, at } of rows) if (got.agents.some(a => a.id === id)) row(id, at)(got);
  }).catch(e => { ask.querySelector('.own-reads').textContent = e.message; });
}

function row(id, el) {
  const name = agentName(id), said = h('span', { class: 'see-under own-said', role: 'status' }), under = h('div', { class: 'own-under' });
  // The arrows only move from word to word here: connecting takes a while, so it waits until you press.
  const pick = choice(name + ' in its own window', WHERE, '', () => {});
  pick.addEventListener('click', e => { const b = e.target.closest('[role=radio]'); if (b) choose(b.dataset.id); });
  el.classList.add('own-agent'); el.querySelector('.see-row').append(said, pick); el.lastChild.append(under);
  let now = null, asking = false, typed = '', wrong = '', notes = [], fresh = false; // now: what the server says of this agent; fresh: it was told just now
  const folders = () => (now.projects.length ? now.projects : had.get(id) || []);

  function take(got) { now = got.agents.find(a => a.id === id); going.get(id)?.done.then(settle); draw(); }
  function choose(to) {
    if (!now || going.has(id)) return;
    if (to === 'off') { if (now.connected || now.leftBehind) off(); else if (asking) { asking = false; draw(); } return; }
    if (now.connected && now.scope === to) return;
    if (to === 'all' || folders().length) connect(to, folders()); else ask();
  }
  const connect = (scope, projects) => run('connect', scope, projects);
  const off = () => { if (now.projects.length) had.set(id, now.projects); run('disconnect', 'off', []); };
  function run(way, to, list) {
    asking = false; wrong = ''; notes = []; fresh = false; const before = now.connected ? now : { projects: [] };
    const done = api('POST', '/api/mcp/external/' + way, { agent: id, ...(way === 'connect' ? { scope: to, projects: list } : {}) })
      .then(got => ({ got, fresh: way === 'connect' && (!before.connected || list.some(p => !before.projects.includes(p))) }), async e => ({ wrong: e.message, got: await api('GET', '/api/mcp/external').catch(() => null) }))
      .finally(() => going.delete(id));
    going.set(id, { to, folders: list, done }); draw(); done.then(settle);
  }
  function settle({ got, wrong: why = '', fresh: told = false }) {
    if (got) { now = got.agents.find(a => a.id === id); notes = (got.warnings || []).filter(w => w.agent === id).map(w => w.text); }
    // A folder that could not be used stands in the field again, as you wrote it.
    wrong = why; fresh = told; asking = !!(why && typed); const here = el.contains(document.activeElement); draw(); if (asking && here) under.querySelector('input').focus(); if (!why) typed = '';
  }

  // ---------- its folders ----------
  function ask() {
    const chooser = window.alexandriaDesktop?.chooseFolder; // the desktop app can show you your folders
    if (chooser) chooser(folders().at(-1) || '').then(path => path && add(path)); else { asking = true; typed = ''; draw(); under.querySelector('input').focus(); }
  }
  const add = path => { const list = now.connected && now.scope === 'projects' ? now.projects : folders(); if (list.includes(path)) { asking = false; draw(); } else connect('projects', [...list, path]); };
  const drop = path => { const rest = now.projects.filter(p => p !== path); if (rest.length) connect('projects', rest); else { run('disconnect', 'off', []); had.delete(id); } };
  const focus = () => pick.querySelector('[aria-checked=true]').focus({ preventScroll: true });
  function field() {
    const box = h('input', { class: 'see-find', value: typed, placeholder: AS, 'aria-label': 'Folder for ' + name, spellcheck: 'false', autocomplete: 'off' });
    return h('form', { class: 'see-row own-ask', onsubmit: e => { e.preventDefault(); const path = box.value.trim(); if (path) { typed = path; add(path); } else box.focus(); },
      onkeydown: e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); asking = false; draw(); } } }, box, word('Add', null, { type: 'submit' }));
  }

  function draw() {
    const on = going.get(id), at = on ? on.to : now.connected ? now.scope : 'off', list = on ? on.folders : now.projects;
    markChoice(pick, at); pick.classList.toggle('is-busy', !!on); pick.querySelectorAll('button').forEach(b => { b.setAttribute('aria-disabled', String(!!on)); });
    said.textContent = on ? (on.to === 'off' ? 'Switching off…' : 'Connecting…') : fresh && now.connected ? 'From the next window you open' : ''; // one that is open already does not see it
    const why = on ? '' : wrong || now.problem || '', can = !on, held = under.contains(document.activeElement);
    under.replaceChildren(...[
      ...(at === 'projects' ? list.map(p => h('div', { class: 'see-row', title: p }, h('div', { class: 'see-what' }, h('span', { class: 'see-name' }, last(p)), h('span', { class: 'see-under own-in' }, h('bdi', { dir: 'ltr' }, inside(p)))), can ? word('Remove', () => drop(p), { 'aria-label': `Remove ${last(p)}` }) : null)) : []),
      asking ? field() : at === 'projects' && can ? h('div', { class: 'see-row' }, word('Add a folder', ask)) : null,
      why ? h('div', { class: 'see-row own-why' }, h('p', { role: 'alert' }, why), now.leftBehind ? word('Try again', off) : null) : null,
      ...(on ? [] : notes.filter(t => t !== why).map(t => h('div', { class: 'see-row own-why' }, h('p', null, t)))),
    ].filter(Boolean));
    if (held) focus(); // what you had pressed may be gone
  }
  return take;
}

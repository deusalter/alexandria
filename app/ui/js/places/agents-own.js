/* Settings, Agents: your archive in an agent's own window. Which agent may read it there, and in which of your folders.
   Each agent has limits of its own (server/mcp/external.mjs): what is changed in one row changes nothing in another. */
import { agentName, api } from '../archive.js';
import { h } from '../dom.js';
import { keyLabel } from '../commands.js';
import { choice, markChoice, toast } from '../pieces.js';
import { store } from '../store.js';

const OWN_LAST_KEY = 'agents.own.last';
const WHERE = [['off', 'Off'], ['projects', 'In these projects'], ['all', 'Everywhere']];
const going = new Map(); // agent → { to, folders, done }: what is under way goes on when you leave the page
const had = new Map();   // agent → the folders you last left it, for as long as the app is open
const after = new Map(); // agent → what came of it while you were somewhere else
const standing = () => api('GET', '/api/mcp/external');
const word = (label, onclick, more) => h('button', { type: 'button', class: 'word', onclick, ...more }, label);
const last = path => path.split(/[\\/]/).filter(Boolean).pop() || path;
const inside = path => { const at = path.replace(/[\\/]+$/, ''), cut = Math.max(at.lastIndexOf('/'), at.lastIndexOf('\\')); return at.slice(0, cut) || at.slice(0, cut + 1); }; // the folder it stands in
const AS = /Win/.test(navigator.platform) ? 'C:\\Users\\you\\Documents\\Thesis' : '/Users/you/Documents/Thesis';

function rememberOwn(got) {
  if (!got || typeof got !== 'object') return;
  store.set(OWN_LAST_KEY, {
    available: Boolean(got.available),
    readable: { summary: got.readable?.summary || '' },
    agents: (got.agents || []).map(a => ({
      id: a.id,
      installed: Boolean(a.installed),
      connected: Boolean(a.connected),
      leftBehind: Boolean(a.leftBehind),
      scope: a.scope || null,
      projects: Array.isArray(a.projects) ? [...a.projects] : [],
      byHand: Boolean(a.byHand),
      problem: a.problem || null,
      busy: null,
      toAdd: [],
      toRemove: [],
    })),
  });
}

function readLastOwn() {
  const saved = store.get(OWN_LAST_KEY, null);
  if (!saved || typeof saved !== 'object' || !Array.isArray(saved.agents)) return null;
  return saved;
}

/** A command you run yourself, where an agent's program cannot be told from here. */
function command(text) {
  const code = h('code', { class: 'own-command', title: text }, text);
  const copy = word('Copy', () => {
    // The desktop window grants no page the clipboard, but lets what is selected be copied.
    getSelection().selectAllChildren(code);
    if (!document.execCommand('copy')) { toast(`It is selected. Press ${keyLabel('Ctrl C')}.`); return; }
    getSelection().removeAllRanges(); copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy'; }, 1600);
  });
  return h('div', { class: 'see-row' }, code, copy);
}

/** The question, above the agents, and how much they would read. */
export const ownReads = host => host.append(h('p', { class: 'own-reads', role: 'status' }, 'May they read it in their own windows? ', h('span')));

/** How much they would read now, after you made something private or opened it. */
export const readsAgain = ask => standing().then(got => { ask.querySelector('.own-reads span').textContent = got.readable.summary; }).catch(() => {});

/** ask: the line with the question. rows: { id, at } of each agent; its choice is put on its own row, if it is installed or
    may still read. Where this app cannot be reached from outside there is nothing to choose, and no question. */
export function ownWindows(ask, rows, onFound) {
  const attached = new Map();
  let seq = 0;
  function apply(got, live) {
    if (live) rememberOwn(got);
    const here = rows.filter(({ id }) => got.agents.some(a => a.id === id && (a.installed || a.connected || a.leftBehind || a.busy)));
    const hereIds = new Set(got.available ? here.map(r => r.id) : []);
    for (const [id, ctrl] of [...attached]) {
      if (!hereIds.has(id) && !ctrl.typing()) {
        ctrl.remove();
        attached.delete(id);
      }
    }
    if (!got.available || !here.length) { ask.hidden = true; onFound?.([]); return; }
    ask.hidden = false;
    ask.querySelector('.own-reads span').textContent = got.readable.summary;
    const active = got.agents.filter(a => a.connected || a.leftBehind || a.busy).map(a => a.id);
    if (active.length) onFound?.(active);
    for (const { id, at } of here) {
      let ctrl = attached.get(id);
      if (!ctrl) { ctrl = row(id, at); attached.set(id, ctrl); }
      ctrl.take(got, live);
    }
  }
  const cached = readLastOwn();
  if (cached) apply(cached, false);
  function load() {
    const mine = ++seq;
    return standing().then(got => {
      if (mine !== seq || !ask.isConnected) return;
      apply(got, true);
    }).catch(() => {
      if (mine !== seq || !ask.isConnected) return;
      if (attached.size) {
        ask.querySelector('.own-reads span').textContent = 'Could not check';
        for (const ctrl of attached.values()) ctrl.markUnchecked();
      } else {
        ask.hidden = false;
        ask.querySelector('.own-reads span').textContent = 'Could not check';
      }
    });
  }
  load();
  return load;
}

function row(id, el) {
  const name = agentName(id), said = h('span', { class: 'see-under own-said', role: 'status' }), under = h('div', { class: 'own-under' });
  // The arrows only move from word to word here: connecting takes a while, so it waits until you press.
  const pick = choice(name + ' in its own window', WHERE, '', () => {});
  pick.addEventListener('click', e => { const b = e.target.closest('[role=radio]'); if (b) choose(b.dataset.id); });
  el.classList.add('own-agent'); el.querySelector('.own-row').append(said, pick); el.lastChild.append(under);
  let now = null, asking = false, typed = '', wrong = '', notes = [], fresh = false, failed = null, unchecked = false; // now: what the server says of this agent; fresh: it was told just now; failed: what its program did not take; unchecked: remembered state whose live check failed
  const folders = () => had.get(id) ?? now.projects;
  const hear = (got, live = true) => {
    const found = got.agents.find(a => a.id === id);
    if (!found) return;
    now = found;
    if (live) unchecked = false;
    if (now.connected && now.scope === 'projects') had.set(id, now.projects);
    if (now.busy && !going.has(id)) setTimeout(() => { if (el.isConnected) look(); }, 1000);
  };
  const look = () => standing().then(got => { rememberOwn(got); if (!going.has(id)) { hear(got, true); draw(); } }).catch(() => {});
  /** What is under way: begun here, or in another window or before the page was loaded. */
  const busy = () => going.get(id) || (now.busy ? { to: now.busy.to, folders: now.busy.projects } : null);

  function take(got, live = true) {
    const late = after.get(id); hear(got, live); going.get(id)?.done.then(result => { if (el.isConnected) settle(result); }); draw();
    if (late && !going.has(id)) settle({ ...late, fresh: false, got: { ...got, warnings: late.got?.warnings } });
  }
  function markUnchecked() {
    unchecked = true;
    draw();
  }
  function choose(to) {
    if (!now || busy()) return;
    typed = '';
    const stands = () => (now.connected ? now.scope : 'off');
    if (to === 'off' && (unchecked || now.connected || now.leftBehind)) { off(); return; }
    // It stands there already, as far as this page knows: another window may have changed it since.
    if (!unchecked && to === stands()) { if (asking) { asking = false; draw(); } look().then(() => { if (to !== stands()) choose(to); }); return; }
    if (to === 'projects' && asking) { under.querySelector('input')?.focus(); return; }
    if (to === 'all' || folders().length) connect(to, folders()); else ask();
  }
  const connect = (scope, projects, more) => run('connect', scope, projects, more);
  const off = () => run('disconnect', 'off', []);
  function run(way, to, list, more = {}) {
    asking = false; wrong = ''; notes = []; fresh = false; failed = null; const before = now.connected ? now : { projects: [] };
    const done = api('POST', '/api/mcp/external/' + way, { agent: id, ...(way === 'connect' ? { scope: to, projects: list } : {}), ...more })
      .then(got => { rememberOwn(got); return { got, fresh: way === 'connect' && (!before.connected || got.agents.find(a => a.id === id).projects.some(p => !before.projects.includes(p))) }; }, async e => { const got = await standing().catch(() => null); if (got) rememberOwn(got); return { wrong: e.message, failed: way === 'connect' && e.status > 500 ? { scope: to, projects: list } : null, got }; })
      .finally(() => going.delete(id));
    going.set(id, { to, folders: list, done }); draw(); done.then(result => { if (el.isConnected) settle(result); else after.set(id, result); });
  }
  function settle({ got, wrong: why = '', fresh: told = false, failed: not = null }) {
    after.delete(id);
    if (got) { hear(got); notes = (got.warnings || []).filter(w => w.agent === id).map(w => w.text); }
    // A folder that could not be used stands in the field again, as you wrote it.
    wrong = why; fresh = told; failed = not; asking = !!(why && typed); const here = el.contains(document.activeElement); draw(); if (asking && here) under.querySelector('input')?.focus(); if (!why) typed = '';
  }

  // ---------- its folders ----------
  function ask() {
    const chooser = window.alexandriaDesktop?.chooseFolder; // the desktop app can show you your folders
    if (chooser) chooser(folders().at(-1) || '').then(path => path && add(path)); else { asking = true; typed = ''; draw(); under.querySelector('input')?.focus(); }
  }
  /** From the folders as they are at this moment: another window may have changed them. */
  const anew = act => standing().then(got => { rememberOwn(got); if (!going.has(id)) hear(got); }).catch(() => {}).then(() => { if (busy()) draw(); else act(); });
  const add = path => anew(() => connect('projects', [...folders(), path]));
  const drop = path => anew(() => { const rest = now.projects.filter(p => p !== path); had.set(id, rest); if (rest.length) connect('projects', rest); else off(); });
  const focus = () => pick.querySelector('[aria-checked=true]')?.focus({ preventScroll: true });
  function field() {
    const box = h('input', {
      class: 'see-find',
      value: typed,
      placeholder: AS,
      'aria-label': 'Folder for ' + name,
      spellcheck: 'false',
      autocomplete: 'off',
      oninput: () => { typed = box.value; },
    });
    return h('form', { class: 'see-row own-ask', onsubmit: e => { e.preventDefault(); const path = box.value.trim(); if (path) { typed = path; add(path); } else box.focus(); },
      onkeydown: e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); asking = false; typed = ''; draw(); } } }, box, word('Add', null, { type: 'submit' }));
  }

  function draw() {
    const liveBox = under.querySelector('.own-ask input');
    let kept = null;
    if (liveBox) {
      typed = liveBox.value;
      if (document.activeElement === liveBox) {
        kept = { start: liveBox.selectionStart, end: liveBox.selectionEnd, dir: liveBox.selectionDirection || 'none' };
      }
    }
    const on = busy(), at = on ? on.to : now.connected ? now.scope : 'off', list = on ? on.folders : now.projects;
    markChoice(pick, at); pick.classList.toggle('is-busy', !!on); pick.querySelectorAll('button').forEach(b => { b.setAttribute('aria-disabled', String(!!on)); });
    said.textContent = on ? (on.to === 'off' ? 'Switching off…' : 'Connecting…') : unchecked ? 'Could not check' : fresh && now.connected && !now.byHand ? 'From the next window you open' : ''; // one that is open already does not see it
    const why = on ? '' : wrong || now.problem || '', can = !on, held = under.contains(document.activeElement);
    /** What you run yourself for this folder, or for all of them. */
    const yours = folder => (can && now.toAdd || []).filter(x => x.folder === folder).map(x => h('div', { class: 'own-hand' }, h('p', null, 'Run this once in a terminal'), command(x.command)));
    under.replaceChildren(...[
      ...(at === 'projects' ? list.flatMap(p => [h('div', { class: 'see-row', title: p }, h('div', { class: 'see-what' }, h('span', { class: 'see-name' }, last(p)), h('span', { class: 'see-under own-in' }, h('bdi', { dir: 'ltr' }, inside(p)))), can ? word('Remove', () => drop(p), { 'aria-label': `Remove ${last(p)}` }) : null), ...yours(p)]) : []),
      asking ? field() : at === 'projects' && can ? h('div', { class: 'see-row' }, word('Add a folder', ask)) : null,
      ...yours(null),
      why ? h('div', { class: 'see-row own-why' }, h('p', { role: 'alert' }, why), now.leftBehind ? word('Try again', off) : failed ? word('Connect it yourself', () => connect(failed.scope, failed.projects, { byHand: true })) : null) : null,
      ...(can && now.toRemove?.length ? [...now.toRemove.map(command), h('div', { class: 'see-row' }, word('Done', () => run('disconnect', 'off', [], { byHand: true })))] : []),
      ...(on ? [] : notes.filter(t => t !== why).map(t => h('div', { class: 'see-row own-why' }, h('p', null, t)))),
    ].filter(Boolean));
    if (asking && kept) {
      const box = under.querySelector('.own-ask input');
      if (box) {
        box.focus({ preventScroll: true });
        try { box.setSelectionRange(kept.start, kept.end, kept.dir); } catch {}
      }
    } else if (held) {
      focus(); // what you had pressed may be gone
    }
  }
  function remove() {
    el.classList.remove('own-agent');
    said.remove();
    pick.remove();
    under.remove();
  }
  return { take, markUnchecked, remove, typing: () => asking };
}

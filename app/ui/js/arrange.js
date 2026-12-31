/* Asking an agent to arrange the page or the graph: which requests those are, what the agent is told,
   and carrying out what it asks for through the agents' hand. */
import { A, agentName } from './archive.js';
import { registerArrange } from './ask-door.js';
import { blockIn, buildCard, cameFrom, cardButton, giveBack, marginPage, settleCard, standCard, takeCardAway, waiting, withoutHandle } from './card.js';
import { h, md } from './dom.js';
import { AGENT_KEY } from './graph-looks.js';
import { hand } from './hand.js';
import { known } from './mind/compositions.js';
import { LAID_VERBS } from './mind/laid.js';
import { travel } from './mind/travel.js';
import { dayOf, standing } from './morning.js';
import { toast } from './pieces.js';
import { GRAPHS, currentGraph, dressed, graphHost } from './places/graph.js';
import { lastText } from './router.js';
import { state } from './state.js';
import { store } from './store.js';
import { askServer, newRun, stopRun } from './stream.js';
import { themeOrder, themes } from './themes.js';

let active = null;       // the arrangement being asked for or shown
let applying = false;    // its changes are being carried out: the redraw they cause must not close its card

const HAND_VERBS = new Set(['theme.switch', 'tokens.tune', 'layout.arrange', 'library.order', 'library.pull', 'list.arrange', 'graph.direct', 'graph.compose', 'view.keep', 'view.revert', ...LAID_VERBS]);
export const handName = agent => (agent === 'claude' ? 'claude-code' : agent);

let isOrder = null; // what tells an order from a question: it comes when you first ask
/** Nothing if it is here, otherwise a promise for it. Without it, what you say is a question. */
export const ordersCome = () => (isOrder ? null : import('./orders.js').then(m => { isOrder = m.isOrder; }, () => {})); // it is asked for again the next time
/** True when a request is an order to show things otherwise, not something to be answered in words. */
export const shouldArrange = (request, place) => Boolean(isOrder?.(withoutHandle(request), place, themeOrder.flatMap(id => [id, themes[id].name.toLowerCase()])));

// ---------- what the agent is told ----------
function extractMotifNames(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const name = typeof item === 'string'
      ? item.trim()
      : (item && typeof item === 'object' ? String(item.name || item.title || item.label || '').trim() : '');
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push(name);
    if (out.length >= 30) break;
  }
  return out;
}


/** Something read from the open graph's own page, which may not be there or may fail. */
const fromGraph = read => { try { return read(graphHost.api() || {}, graphHost.win() || {}); } catch (e) { return null; } };

function graphMotifs() {
  const value = v => (typeof v === 'function' ? v() : v);
  const own = fromGraph(api => ['motifs', 'clusters', 'flocks', 'massifs'].map(k => extractMotifNames(value(api[k]))).find(n => n.length));
  if (own) return own;
  const clusters = fromGraph((api, win) => extractMotifNames(win.ALEXANDRIA.makeGraph().clusters));
  return clusters && clusters.length ? clusters : extractMotifNames(A.motifs);
}
const graphDescription = () => fromGraph(api => {
  const method = ['describe', 'context', 'brief'].find(m => typeof api[m] === 'function');
  return method ? String(api[method]()).trim().slice(0, 3500) : '';
});

function openText(place) {
  const id = (place === 'reader' || place === 'studio') && (state.route.arg || lastText(place));
  const item = id && A.get(id);
  if (!item) return null;
  const parent = A.get(item.workId || item.manuscriptId) || item;
  return { id: item.id, title: item.title || item.short || '', workTitle: parent.title || '', author: parent.author || '' };
}

function lastOpenContext(place) {
  if (place === 'reader' || place === 'studio') return null;
  const out = {};
  const lastReaderId = store.get('last.reader', null);
  const rItem = lastReaderId && A.get(lastReaderId);
  if (rItem) {
    const work = A.get(rItem.workId) || rItem;
    out.book = {
      id: work.id,
      ...(rItem.id !== work.id ? { textId: rItem.id } : {}),
      title: work.title || rItem.title || work.id,
      ...(work.author ? { author: work.author } : {}),
    };
  }
  const lastStudioId = store.get('last.studio', null);
  const sItem = lastStudioId && A.get(lastStudioId);
  if (sItem) {
    const ms = A.get(sItem.manuscriptId) || sItem;
    out.manuscript = {
      id: ms.id,
      ...(sItem.id !== ms.id ? { chapterId: sItem.id } : {}),
      title: ms.title || sItem.title || ms.id,
    };
  }
  return Object.keys(out).length ? out : null;
}

function atlasState(request = '') {
  const atlas = fromGraph(api => api.atlas);
  if (!atlas || !Array.isArray(atlas.lands) || !Array.isArray(atlas.nodes)) return null;
  const rawLands = atlas.lands
    .map((l, idx) => ({
      id: l.id,
      name: l.name || '',
      notes: Number(l.all) || 0,
      parent: l.parent >= 0 && atlas.lands[l.parent] ? atlas.lands[l.parent].id : null,
      idx,
    }))
    .filter(l => l.name && l.notes > 0)
    .sort((a, b) => b.notes - a.notes || a.name.localeCompare(b.name));
  const lands = rawLands.slice(0, 150).map(({ id, name, notes, parent }) => ({ id, name, notes, parent }));
  const motifs = lands.slice(0, 30).map(l => l.name);

  // Include only notes whose name occurs in the question, plus the note open or chosen now — never 5,000 names.
  const q = String(request || '').toLowerCase();
  const wantedRefs = new Set();
  if (state.about?.ref) wantedRefs.add(state.about.ref);
  const lastNote = store.get('last.notes', null) || store.get('last.human-memory', null);
  if (typeof lastNote === 'string' && lastNote) {
    wantedRefs.add(lastNote.startsWith('note:') ? lastNote : `note:${lastNote}`);
  }
  const notes = [];
  const seenIds = new Set();
  const pushNote = n => {
    if (!n || !n.id || seenIds.has(n.id)) return;
    seenIds.add(n.id);
    notes.push({ id: n.id, title: String(n.label || n.id), land: n.land || '' });
  };
  for (const n of atlas.nodes) {
    if (wantedRefs.has(n.id) || (n.ref && wantedRefs.has(n.ref))) pushNote(n);
  }
  if (q.trim().length >= 2) {
    let matched = 0;
    for (const n of atlas.nodes) {
      if (matched >= 40) break;
      if (!n || !n.id || seenIds.has(n.id)) continue;
      const title = String(n.label || '').trim().toLowerCase();
      if (title.length < 3) continue;
      if (q.includes(title)) {
        pushNote(n);
        matched++;
      }
    }
  }
  return { lands, motifs, notes };
}

/** What is on screen and what could be changed: { place, graph, state }. */
export function arrangeState(place, request = '') {
  const graph = place === 'graph' ? graphHost.gid || currentGraph() : null;
  const L = hand.layout, now = {
    theme: state.theme,
    light: state.light,
    availableThemes: themeOrder.map(id => ({ id, name: themes[id].name, conditions: (themes[id].conditions || []).slice() })),
    tune: Object.assign({}, L.tune),
    layout: {
      notes: L.notes || null, glosses: L.glosses || null, chrome: L.chrome || null, chapters: L.chapters || null,
      graph: L.graph || null, libraryOrder: L.libraryOrder || null,
      libraryPull: L.libraryPull ? L.libraryPull.label || L.libraryPull.query || null : null,
      lists: structuredClone(L.lists),
    },
    handDescription: hand.describe(),
    supportedVerbs: [...HAND_VERBS],
  };
  const text = openText(place);
  if (text) now.openText = text;
  const recent = lastOpenContext(place);
  if (recent) now.lastOpen = recent;
  const kept = known().slice(0, 40).map(({ id, title, graph: of }) => ({ id, title, graph: of, ...(dressed()?.id === id ? { on: true } : {}) }));
  if (kept.length) now.pictures = kept;
  if (graph) {
    const atlasInfo = graph === 'atlas' ? atlasState(request) : null;
    Object.assign(now, {
      graphName: GRAPHS[graph].name,
      arrangeable: !!GRAPHS[graph].embed,
      graphReady: graphHost.ready,
      motifs: atlasInfo ? atlasInfo.motifs : graphMotifs(),
      ...(atlasInfo ? { lands: atlasInfo.lands } : {}),
      ...(atlasInfo && atlasInfo.notes.length ? { notes: atlasInfo.notes } : {}),
    });
    const said = graphDescription();
    if (said) now.graphDescription = said;
  }
  return { place, graph, state: now };
}

// ---------- the card ----------
export const arrangeOpen = () => !!active;
const cardOf = S => S.at.dock || S.at.item.el, holds = S => !!S.at && cardOf(S).contains(document.activeElement);
/** The button you were on has gone from the card: the keyboard is on the one that closes it. */
const stay = S => cardOf(S).querySelector('.ans-close').focus({ preventScroll: true });

/** Closes the card and stops what it was waiting for. */
export function closeArrange() {
  if (!active) return;
  const S = active; active = null;
  S.ctrl.abort();
  if (!S.at) return;
  const here = holds(S);
  takeCardAway(S.at); settleCard(S.at);
  if (here) giveBack(S.from);
}

/** A place is about to be drawn. The card stays if it floats over the same place (or the same graph). */
export function arrangeOnRedraw() {
  if (!active || applying) return;
  const here = active.at && active.at.dock && active.place === state.route.surface;
  if (here && (active.place !== 'graph' || active.graph === (graphHost.gid || currentGraph()))) return;
  closeArrange();
}

function stand(S, card) {
  if (S.at) takeCardAway(S.at);
  const P = S.place === 'reader' || S.place === 'studio' ? marginPage() : null;
  const anchor = P && (blockIn(P.col, S.blockId) || P.col.querySelector('[data-block], .live-editor, .text-head') || P.col);
  S.at = standCard(card.el, { P, anchor, agent: S.agent, label: agentName(S.agent) + ' arrangement', role: 'status', dockClass: 'live-arrange-dock' });
  settleCard(S.at);
}
function arrangeCard(S, status) {
  const card = buildCard(S.agent, S.request, status, { onClose: closeArrange, cls: 'live-arrange-card' });
  card.el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeArrange(); } });
  return card;
}

// ---------- the graph's answer ----------
/** True once the graph is drawn, or false after ms. */
function graphReady(gid, S, ms) {
  const ready = () => graphHost.ready && graphHost.gid === gid;
  return new Promise(resolve => {
    const until = Date.now() + ms;
    (function look() {
      if (ready() || S !== active || Date.now() >= until) resolve(ready()); else setTimeout(look, 100);
    })();
  });
}
/** Listens for what the graph did with the directives about to be sent. Call the result with a time limit
    to wait for { applied, refused }, or null if the graph did not say. Without a limit it stops listening. */
function graphReply(gid, S) {
  let reply = null, settle = null;
  const listen = e => {
    if (!e.data || e.data.type !== 'graph.directed' || graphHost.gidOf(e.source) !== gid) return;
    reply = { applied: Number(e.data.applied) || 0, refused: (e.data.refused || []).length };
    if (settle) settle();
  };
  window.addEventListener('message', listen);
  return async ms => {
    if (ms && !reply) await new Promise(resolve => {
      settle = resolve; setTimeout(resolve, ms); S.ctrl.signal.addEventListener('abort', resolve);
    });
    window.removeEventListener('message', listen);
    return reply;
  };
}

// ---------- carrying it out ----------
function direct(list) {
  applying = true;
  try { return hand.direct(list) || []; } finally { applying = false; }
}

/** Carries out what the agent asked for: { applied, refused, batch, say }. batch is what Step back undoes.
    Null when the card was closed meanwhile. */
async function carryOut(S, done) {
  const list = (Array.isArray(done.do) ? done.do : []).filter(d => d && typeof d === 'object');
  const say = String(done.say || '').trim();
  const out = { applied: 0, refused: (done.refused || []).length, batch: null, say };
  if (!list.length) return out;
  const agent = handName(S.agent), forGraph = S.graph && GRAPHS[S.graph].embed && done.scope !== 'shell' && !list.some(d => HAND_VERBS.has(d.verb));

  let orders;
  if (forGraph) { // in the graph's own words: they travel inside one directive
    await graphReady(S.graph, S, 4000);
    if (S !== active) return null;
    const key = (AGENT_KEY[S.graph] && AGENT_KEY[S.graph][S.agent]) || agent;
    const params = { list: list.map(d => ({ ...d, agent: d.agent || key })) };
    const name = String(done.lookName || '').trim();
    if (name && name.split(/\s+/).length <= 5) params.lookName = name;
    orders = [{ agent, verb: 'graph.direct', target: { graph: S.graph }, params, reason: say || S.request }];
  } else {
    orders = list.map(d => ({ agent, verb: d.verb, target: d.target || {}, params: d.params || {}, reason: d.reason || say || S.request }));
  }

  if (orders.some(d => d.verb === 'graph.compose')) { // you see it being painted: the card has done its work
    const why = direct(orders).find(r => r.status === 'refused')?.why;
    if (!why) { closeArrange(); return null; }
    return { ...out, refused: 1, say: why };
  }
  const reply = S.graph && orders.some(d => d.verb === 'graph.direct') ? graphReply(S.graph, S) : null;
  const results = await travel(() => direct(orders));
  let sent = 0;
  results.forEach((r, i) => {
    const size = forGraph ? list.length : 1, held = (r.shellRefused || []).length;
    if (r.status === 'refused') out.refused += size;
    else if (r.status === 'sent') { sent += size - (forGraph ? held : 0); out.refused += held; }
    else if (r.status === 'applied') out.applied++;
    const undoable = r.status === 'sent' || (r.status === 'applied' && !/^view\./.test(orders[i].verb));
    if (undoable && out.batch == null) out.batch = r.batch;
  });
  if (reply) {
    const said = await reply(sent ? 3000 : 0);
    if (S !== active) return null;
    out.applied += said ? said.applied : sent;
    out.refused += said ? said.refused : 0;
  }
  if (!out.applied) out.batch = null;
  return out;
}

// ---------- the morning page ----------
let coming = null; // the page that was asked for, until it comes: { ctrl, run }
/** Nobody watches a page being made. The one you have stands, and the other takes its place when it comes. If you have
    gone on by then, it stands there when you come back, also when the window was closed meanwhile. Another light or theme is worn wherever you are: the one gate for
    drawing again (shell.js) takes no word from you. Anything else is let be. If nothing comes, nothing changes. */
function composeAnew(agent, request, lost) {
  if (coming) { coming.ctrl.abort(); stopRun(coming.run).catch(e => console.error(e)); }
  toast('Asked ' + agentName(agent) + '.');
  const now = arrangeState('morning'), run = newRun();
  if (standing) now.state.morningPage = standing;
  pageComes({ agent, request, lost, run, was: worn() }, (hears) => askServer('/api/arrange', { run, worn: worn(), agent, request, ...now }, hears));
}
/** The page that was asked for in a window that is gone: it is laid now, or when it comes. */
export function takeUpMorning({ agent, request, worn: was, run = null, done = null }) {
  if (coming) return; // another was asked for here already
  pageComes({ agent, request, run, was }, hears => {
    if (done) hears.onEvent('done', done);
    else if (run) askServer('/api/answers/' + encodeURIComponent(run), null, hears);
    else hears.onFail();
  });
}
const worn = () => state.theme + ' ' + state.light;
function pageComes({ agent, request, lost = null, run, was }, ask) {
  const ctrl = new AbortController(), mine = coming = { ctrl, run }, here = () => state.route.surface === 'morning', name = agentName(agent);
  const none = (what = ' made no page.') => { lost?.(); toast(name + what); }, fail = () => { if (coming === mine) { coming = null; none(); } };
  ask({
    ctrl, otherwise: 'progress', onFail: fail, unfinished: fail,
    onEvent(kind, data) {
      if (kind !== 'done') return false;
      if (coming !== mine) return true;
      const all = ((data && Array.isArray(data.do) && data.do) || []).filter(Boolean), said = String(data?.say || '').trim(), page = d => d.verb === 'morning.compose', chose = worn() !== was; // you put on another theme or light yourself since: it stays
      const list = all.filter(d => (page(d) ? !d.params?.day || d.params.day === dayOf() : d.verb === 'theme.switch' ? !chose : here())).map(d => ({ agent: handName(agent), verb: d.verb, target: d.target || {}, params: d.params || {}, reason: d.reason || d.why || request }));
      const lay = () => (list.length ? hand.direct(list, { stay: true }) : []);
      coming = null;
      Promise.resolve(here() ? travel(lay) : lay()).then(did => {
        if (did.some(r => r.status === 'applied')) return;
        const refused = all.length || data?.refused?.length;
        if (said && !refused) toast(`${name}: “${said}”`, 9000); // an answer in words; what it says of a change that was not made is not repeated
        else none(refused ? ' changed nothing.' : undefined);
      });
      return true;
    },
  });
}

// ---------- asking ----------
export function startArrange({ agent, request, place, blockId = null, lost = null }) { // lost(): no agent took the request, and no card says so
  closeArrange();
  store.set('lastAgent', agent);
  if (place === 'morning') { composeAnew(agent, request, lost); return; }
  const now = arrangeState(place, request);
  const S = active = { agent, request, place, graph: now.graph, blockId, ctrl: new AbortController(), at: null, from: cameFrom() };
  const card = arrangeCard(S, 'arranging'), wait = waiting('arranging…');
  card.foot.append(wait.el, cardButton('Cancel', closeArrange, 'ans-cancel'));
  stand(S, card);

  const fail = message => {
    if (S !== active) return;
    const held = holds(S);
    card.status('did not arrange');
    card.body.replaceChildren(h('p', { class: 'live-summon-err' }, String(message)));
    card.foot.replaceChildren(cardButton('Try again', () => startArrange({ agent, request, place, blockId })), cardButton('Close (Esc)', closeArrange, 'arr-close'));
    if (held && !holds(S)) stay(S);
    settleCard(S.at);
  };
  const finish = async done => {
    const held = holds(S), did = await carryOut(S, done);
    if (!did || S !== active) return;
    const result = arrangeCard(S, did.applied ? 'arranged' : 'nothing applied');
    if (did.say) result.body.append(h('p', { class: 'arr-say', html: md(did.say) }));
    if (did.refused) result.body.append(h('p', { class: 'live-arrange-counts label' }, did.applied + ' applied, ' + did.refused + ' refused'));
    if (did.batch != null) result.foot.append(cardButton('Step back', () => { closeArrange(); hand.stepBackBatch(did.batch, travel); }, 'arr-stepback'));
    result.foot.append(cardButton('Close (Esc)', closeArrange, 'arr-close'));
    stand(S, result); // the page it stood on may have been drawn again
    if (held && [document.body, document.getElementById('main')].includes(document.activeElement)) stay(S);
  };
  askServer('/api/arrange', { agent, request, ...now }, {
    ctrl: S.ctrl, otherwise: 'progress', onFail: fail,
    unfinished: () => fail('Connection closed before the agent finished arranging.'),
    onEvent(kind, data) {
      if (kind === 'done') { finish(data && typeof data === 'object' ? data : { say: data }).catch(e => { console.error(e); fail('The arrangement could not be carried out.'); }); return true; }
      const said = data && typeof data === 'object' ? data.message || data.status || data.text : data;
      if (kind === 'progress' && said) wait.say(said);
    },
  });
}

registerArrange({ arrangeOpen, closeArrange });

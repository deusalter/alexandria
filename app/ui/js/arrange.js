/* Asking an agent to arrange the page or the graph: which requests those are, what the agent is told,
   and carrying out what it asks for through the agents' hand. */
import { A, agentName } from './archive.js';
import { blockIn, buildCard, cameFrom, cardButton, giveBack, marginPage, settleCard, standCard, takeCardAway, waiting, withoutHandle } from './card.js';
import { h, md } from './dom.js';
import { AGENT_KEY } from './graph-looks.js';
import { hand } from './hand.js';
import { LAID_VERBS } from './mind/laid.js';
import { travel } from './mind/travel.js';
import { dayOf, standing } from './morning.js';
import { toast } from './pieces.js';
import { GRAPHS, currentGraph, graphHost } from './places/graph.js';
import { lastText } from './router.js';
import { state } from './state.js';
import { store } from './store.js';
import { askServer } from './stream.js';
import { themeOrder, themes } from './themes.js';

let active = null;       // the arrangement being asked for or shown
let applying = false;    // its changes are being carried out: the redraw they cause must not close its card

const HAND_VERBS = new Set(['theme.switch', 'tokens.tune', 'layout.arrange', 'library.order', 'library.pull', 'list.arrange', 'graph.direct', 'view.keep', 'view.revert', ...LAID_VERBS]);
export const handName = agent => (agent === 'claude' ? 'claude-code' : agent);

// ---------- is it about how things are shown, or a question about the words? ----------
// Strong interface-arrangement commands that always route to /api/arrange, unless they stand in a question.
const STRONG_ARRANGE_RE = new RegExp(
  [
    '\\bwhat\\s+bears\\s+on\\b',
    '\\bbears\\s+on\\b',
    '\\bpull\\s+forward\\b',
    '\\bmost\\s+marked\\b',
    '\\bby\\s+author\\b',
    '\\bby\\s+confidence\\b',
    '\\bkept\\s+only\\b',
    '\\bstrongest\\s+first\\b',
    '\\bnewest\\s+first\\b',
    '\\boldest\\s+first\\b',
    '\\bchronological\\b',
    '\\bstep\\s+back\\b',
    '\\bundo\\b',
    '\\brevert\\b',
    '\\bkeep\\s+this\\s+view\\b',
    '\\bsave\\s+this\\s+view\\b',
    '\\bswitch\\s+to\\b',
    '\\brearrange\\b',
    '\\bset\\s+(?:this|the)\\s+page\\b',
    '\\bfor\\s+drafting\\b',
    '\\blate\\s+at\\s+night\\b',
    '\\bfor\\s+night\\b',
    '\\bfor\\s+day\\b',
    '\\beasier\\s+on\\s+(?:my|the)\\s+eyes\\b',
    '\\bshow\\s+me\\s+what\\s+matters\\b',
    '\\btext\\s+size\\b',
    '\\bfont\\s+size\\b',
    '\\bline\\s+spacing\\b',
    '\\bnotes\\s+beside\\b',
    '\\bnotes\\s+inline\\b',
    '\\bmy\\s+notes\\b',
    '\\broom\\s+for\\b',
    '\\b(?:fold|unfold|collapse|expand|hide)\\s+(?:the\\s+|my\\s+|your\\s+|agent\\s+)?(?:chrome|navigation|nav|chapters?|glosses?|provenance|marks?)\\b',
    '\\b(?:quiet|quieter|calm|calmer)\\s+(?:chrome|navigation|nav|page)\\b',
    '\\bmake\\s+(?:this|it)\\s+(?:easier|warmer|cooler|darker|lighter|quieter|calmer|cleaner|bigger|larger|smaller|wider|narrower|better|night|day|dark|light|warm|cool|quiet|calm|clean)\\b',
    '\\b(?:sort|order|group|filter)\\s+(?:this|the|my|your|books?|library|list|notes?|entries|memory|discoveries|by)\\b',
  ].join('|'),
  'i'
);

// Clear literary / factual / passage questions that belong to /api/summon, not /api/arrange.
const LITERARY_QUESTION_RE = new RegExp(
  [
    '^(?:why|who|when|where|how\\s+(?:does|did|do|is|are|was|were)|what\\s+(?:is|are|was|were|does|did|do|happens?|means?|signifies?)|explain|summari[sz]e|define|translate|interpret|analy[sz]e|in\\s+one\\s+(?:short\\s+)?sentence|are\\s+we\\s+online)\\b',
    '\\b(?:in\\s+this\\s+passage|this\\s+passage|this\\s+paragraph|this\\s+sentence|this\\s+quote|this\\s+line|this\\s+benchmark|cut\\s+into\\s+stone)\\b',
  ].join('|'),
  'i'
);

// Broad appearance, lighting, typography, layout, list, and view terms.
const GENERAL_ARRANGE_RE = new RegExp(
  [
    // Reading / lighting / mood / theme / look
    '\\b(?:night|tonight|day|daylight|dark|darker|light|lighter|warm|warmer|cool|cooler|contrast|glare|eyes|theme|colou?r|palette|look|atmosphere|winter|dusk|dawn|candle|candlelit|vellum|quiet|quieter|calm|calmer|clutter|clean|focus|drafting|reading)\\b',
    // Typography / layout / regions
    '\\b(?:font|type|bigger|larger|smaller|leading|measure|column|wider|narrower|margin|inline|fold|unfold|collapse|expand|hide|chrome|navigation|nav|chapters|glosses)\\b',
    // Library / lists / graph / views
    '\\b(?:sort|order|group|filter|newest|oldest|strongest|arrange|style|make\\s+(?:this|it)|quieten|highlight|emphasi[sz]e)\\b',
  ].join('|'),
  'i'
);

// Place-specific short commands on non-reading surfaces (library, memory, discovery).
const LIST_SURFACE_RE = /\b(?:clear\s+(?:pull|filter|set)|show\s+(?:all|research|readings?|hypothes[ei]s|believes)|(?:my|your)\s+notes|contested|dismissed|unreviewed|by\s+(?:kind|title|count|agent|status)|when\s+acquired|acquired)\b/i;
// On the morning page: what leads it, and what stands on it. A question is answered in words, unless it only asks politely.
const MORNING_RE = /\b(?:page|leads?|(?:begin|start)s?\s+(?:with|from)|compose|another\s+(?:one|question)|instead|without|leave\s+out|(?:put|move|set|bring|take)\b.*\b(?:first|last|top|bottom|foot|head|left|right|under|below|above|over|next\s+to|up|down|off|away|aside|lead|before|after|beside|back))\b/i;
const QUESTION_RE = /^(?!(?:can|could|would|will)\s+you\b)(?:.*[?？؟]\s*$|(?:tell|explain|define|translate|is|are|was|were|am|do|does|did|have|has|had|should|which|what|whose|how)\b)/is;

// A target for a manuscript: "ninety thousand words by March", "500 words a day".
const AIM_RE = /\b(?:target|goal)\b.*\bwords\b|\bwords\b.*\b(?:target|goal|(?:a|per|every|each) day|daily|by (?:the |next |new |end|\d|jan|feb|mar|apr|may|june|july|aug|sep|oct|nov|dec|spring|summer|autumn|fall|winter|christmas|easter))/i;
const ASKS_RE = /^(?:how|what|which|who|when|where|why|did|do|does|have|has|is|are|am|was|were|will|can i|should)\b/i;

// Before a request these say nothing: "please could you", "hey, can you".
const FIRST_RE = /^(?:(?:please|hey|hi|hello|ok|okay|so|and|now|then)\b[\s,]*)+(?=\S)/i;
// Asked for, though it reads as a question: "can we have larger type?", "darker?", and in a list "what bears on exile?".
const WISH_RE = /^(?:can|could|may)\s+(?:i|we)\s+have\b|^(?:an?\s+(?:bit|little)\s+)?(?:darker|lighter|warmer|cooler|bigger|larger|smaller|wider|narrower|quieter|calmer)\b/i;
const PULL_RE = /^what\s+bears\s+on\b/i;
// Asked for words: "rewrite this in a quieter style", "could you tell me how old the light is".
const WORDS_RE = /^(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?)?(?:tell|explain|say|define|translate|describe|compare|summari[sz]e|remind|write|rewrite|rephrase|suggest|quote|name|review|critici[sz]e|comment)\b/i;

/** True when a request is about how things are shown, not a question for an answer in words. What names a theme, a
    light or an order may be about the book: a question is answered, and with its answer the agent can still arrange. */
export function shouldArrange(request, place) {
  const line = withoutHandle(request);
  if (!line) return false;
  if (place === 'graph') return true;
  const own = place === 'reader' || place === 'studio', plain = line.replace(FIRST_RE, ''), asks = QUESTION_RE.test(plain) && !WISH_RE.test(plain) && (own || !PULL_RE.test(plain));
  if (place === 'studio' && !asks && AIM_RE.test(line) && !ASKS_RE.test(line) && !LITERARY_QUESTION_RE.test(line)) return true;
  if (asks || (own && WORDS_RE.test(plain))) return false; // elsewhere "suggest another question" and "review order" are about what stands there
  if (STRONG_ARRANGE_RE.test(line)) return true;
  if (LITERARY_QUESTION_RE.test(line)) return false;
  if (GENERAL_ARRANGE_RE.test(line) || (place === 'morning' && MORNING_RE.test(line))) return true;
  return !own && LIST_SURFACE_RE.test(line);
}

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

/** What is on screen and what could be changed: { place, graph, state }. */
export function arrangeState(place) {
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
  if (graph) {
    Object.assign(now, { graphName: GRAPHS[graph].name, arrangeable: !!GRAPHS[graph].embed, graphReady: graphHost.ready, motifs: graphMotifs() });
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
let coming = null; // what a page was asked for with, until it comes
/** Nobody watches a page being made. The one you have stands, and the other takes its place when it comes. If you have
    gone on by then, it stands there when you come back. Another light or theme is worn wherever you are: the one gate for
    drawing again (shell.js) takes no word from you. Anything else is let be. If nothing comes, nothing changes. */
function composeAnew(agent, request, lost) {
  if (coming) coming.abort();
  const ctrl = coming = new AbortController(), here = () => state.route.surface === 'morning', name = agentName(agent);
  const none = (what = ' made no page.') => { lost?.(); toast(name + what); }, fail = () => { if (coming === ctrl) { coming = null; none(); } };
  toast('Asked ' + name + '.');
  const now = arrangeState('morning'), worn = () => state.theme + ' ' + state.light, was = worn();
  if (standing) now.state.morningPage = standing;
  askServer('/api/arrange', { agent, request, ...now }, {
    ctrl, otherwise: 'progress', onFail: fail, unfinished: fail,
    onEvent(kind, data) {
      if (kind !== 'done') return false;
      if (coming !== ctrl) return true;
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
  const now = arrangeState(place);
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

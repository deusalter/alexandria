/* Graph: the frame that holds a graph, kept alive between visits, and the one line at its foot.
   Find and the card of what you chose are in mind/graph-card.js.
   The five graphs are pages of their own in ui/graphs, shown with ?embed=1&hosted=1 (none of their own
   chrome) and spoken to by postMessage:
     { type:'graph.direct', list } → { type:'graph.directed', ok, applied, refused:[{index, verb, reason}] }
     { type:'graph.control', op:'revert'|'untouched'|'stepBack'|'legend', on } → { type:'graph.controlled', op, ok }
   A graph's frame is made the first time it is shown and kept after that, hidden, so coming back is instant. */
import { askOpen, backOutOfAsk, openAsk } from '../ask.js';
import { A } from '../archive.js';
import { on } from '../bus.js';
import { h } from '../dom.js';
import { searchFor, searching } from '../search.js';
import { hand } from '../hand.js';
import { commandFor, keyName, optionWrites, run } from '../commands.js';
import { onKey } from '../keys.js';
import { arrow, openMenu } from '../menu.js';
import { slashTo } from '../mind/find-key.js';
import { addressOf, graphCard, graphFind } from '../mind/graph-card.js';
import { PLACES, back, go, redraw } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { currentTheme, nextTheme, toggleLight } from '../themes.js';

const isNight = () => document.documentElement.dataset.light === 'night';
const graph = (id, name) => ({ id, name, embed: true, url: () => `graphs/${id}/index.html?embed=1&hosted=1` });
export const GRAPHS = {
  celestial: graph('celestial', 'Uranographia'),
  cloisonne: graph('cloisonne', 'Cloisonné'),
  murmuration: graph('murmuration', 'Murmuration'),
  pixelfield: graph('pixelfield', 'Pixelfield'),
  planet: graph('planet', 'Planet'),
};
// Pixelfield draws its dark plate only when it is opened with it. Murmuration is opened at its hour, and lets the evening come when it is told.
for (const id of ['pixelfield', 'murmuration']) GRAPHS[id].url = () => `graphs/${id}/index.html?embed=1&hosted=1${isNight() ? '&theme=night' : ''}`;
GRAPHS.murmuration.told = gid => G.post({ type: 'graph.control', op: 'late', on: isNight() }, gid);

/** The graph you chose with this theme, or the theme's own. */
export function currentGraph() {
  const t = currentTheme(), chosen = store.get('graph.' + t.id, null);
  return GRAPHS[chosen] ? chosen : GRAPHS[t.graph] ? t.graph : 'celestial';
}

// ---------- the one frame, kept alive ----------
const KEEP = 3;
export const graphHost = { gid: null, frame: null, ready: false, shown: false, frames: {} };
const G = graphHost;
let host, veil;
function ensureHost() {
  if (host) return;
  host = h('div', { id: 'graph-host', 'aria-hidden': 'true' }, veil = h('div', { class: 'graph-veil' }, h('span', { class: 'gv-name' })));
  document.body.append(host);
  addEventListener('resize', () => { if (G.shown) { place(); room(); } });
}
function place() {
  const st = document.querySelector('.graph-stage'); if (!st) return;
  const r = st.getBoundingClientRect();
  Object.assign(host.style, { top: r.top + 'px', left: r.left + 'px', width: r.width + 'px', height: r.height + 'px' });
}
G.win = (gid) => { const fr = gid ? (G.frames[gid] || {}).frame : G.frame; try { return fr && fr.contentWindow; } catch (e) { return null; } };
G.gidOf = (win) => Object.keys(G.frames).find(id => { try { return G.frames[id].frame.contentWindow === win; } catch (e) { return false; } }) || null;
G.api = () => { try { const w = G.win(); return w && w.graph; } catch (e) { return null; } };
G.spec = () => GRAPHS[G.gid];
function tellLight(gid) {
  GRAPHS[gid].told(gid);
  G.frames[gid].url = GRAPHS[gid].url();
}
function load(gid) {
  ensureHost();
  // A graph whose address follows the light is drawn again when the light changes,
  // unless an agent's arrangement is on it, or it can be told.
  const drawn = G.frames[gid], other = drawn && drawn.url !== GRAPHS[gid].url();
  if (other && drawn.ready && GRAPHS[gid].told) tellLight(gid);
  else if (other && !hand.graphHeld(gid)) { G.frames[gid].frame.remove(); delete G.frames[gid]; if (G.gid === gid) G.frame = null; }
  if (G.gid === gid && G.frame) return;
  const old = G.gid;
  if (old && old !== gid && G.frames[old]) {
    // A graph nobody has arranged is simply let go; one that carries an arrangement is kept, hidden.
    if (hand.graphHeld(old)) { G.frames[old].frame.hidden = true; G.frames[old].at = Date.now(); }
    else { G.frames[old].frame.remove(); delete G.frames[old]; }
  }
  G.gid = gid;
  const g = GRAPHS[gid];
  host.dataset.graph = gid;
  veil.querySelector('.gv-name').textContent = g.name;
  let rec = G.frames[gid];
  if (!rec) {
    const kept = Object.keys(G.frames).sort((a, b) => G.frames[a].at - G.frames[b].at);
    while (kept.length >= KEEP) { const id = kept.shift(); G.frames[id].frame.remove(); delete G.frames[id]; hand.graphLeft(id); }
    const f = h('iframe', { class: 'graph-frame', src: g.url(), title: g.name, tabindex: '-1', 'aria-hidden': 'true' });
    rec = G.frames[gid] = { frame: f, url: g.url(), ready: false, at: Date.now(), index: [] };
    host.append(f);
    f.addEventListener('load', () => wire(f));
  }
  rec.frame.hidden = false;
  G.frame = rec.frame; G.ready = rec.ready;
  host.dataset.state = rec.ready ? 'ready' : 'loading';
  hand.redraw();
}
function wire(f) {
  forwardKeys(f.contentWindow);
  // It says when it is ready. If it cannot draw on this computer it says that on its own page, which is then shown.
  const cannot = () => [...f.contentDocument.querySelectorAll('#fail, #nogl')].some(e => e.getClientRects().length);
  const look = () => {
    const gid = f.contentWindow && G.gidOf(f.contentWindow);
    if (!gid || G.frames[gid].ready) return;
    if (cannot()) markReady(gid);
    else setTimeout(look, 500);
  };
  look();
}
// ---------- what the drawing says ----------
let card = null,
  find = null; // while the place is open
let chosen = null, // what the card is about and what Find looks for, as the drawing is told: one that is drawn anew hears it again
  sought = null;
const tell = message => {
  if (message.op === 'find') sought = message.text ? message : null;
  else if (!G.ready && ['go', 'link'].includes(message.op)) chosen = message; // it is told when it can hear
  return G.post({ type: 'graph.control', ...message });
};
/** Closes the card and gives back the view you had, or empties Find. True if there was anything to close. */
export const closeGraphSelection = () => {
  if (find && find.close()) return true;
  if (!card || !card.close()) return false;
  state.about = chosen = null;
  tell({ op: 'clear', back: true });
  return true;
};
// The card stands on the right and the line at the foot: what the graph shows you comes into the rest.
const room = gid => {
  const at = q => document.querySelector(q)?.getBoundingClientRect(), stage = at('.graph-stage'), line = at('.gfoot');
  G.post({ type: 'graph.control', op: 'room', right: card ? card.room() : 0, bottom: line ? Math.ceil(stage.bottom - line.top) : 64 }, gid);
};
window.addEventListener('message', ev => {
  const m = ev.data || {};
  if (m.type === 'graph.ready') {
    const gid = G.gidOf(ev.source);
    if (gid) {
      if (Array.isArray(m.index)) G.frames[gid].index = m.index;
      markReady(gid);
    }
    return;
  }
  if (m.type === 'graph.index') {
    const gid = G.gidOf(ev.source);
    if (gid && Array.isArray(m.nodes)) G.frames[gid].index = m.nodes;
    return;
  }
  if (!G.shown || !card || ev.source !== G.win()) return;
  if (m.type === 'graph.select') {
    if (!m.node) card.close();
    else if (!m.again || !card.shows(m)) card.node(m.node);
    chosen = m.node && { op: 'go', id: m.node.id };
    state.about = m.node ? { ref: m.node.id, title: m.node.title } : null; // Ask is about it
  } else if (m.type === 'graph.link') {
    const { source, target } = m.link;
    if (!m.again || !card.shows(m)) card.link(m.link);
    chosen = { op: 'link', id: m.link.id };
    state.about = { refs: [source.id, target.id], title: `${source.title}, ${target.title}` };
  }
  if (m.type === 'graph.found') find.found(m);
  else if (m.type === 'graph.open') {
    const hash = addressOf(m.id);
    if (hash) go(hash);
  }
});
function markReady(gid) {
  G.frames[gid].ready = true;
  room(gid);
  if (GRAPHS[gid].told && G.frames[gid].url !== GRAPHS[gid].url()) tellLight(gid); // the light changed while it was being drawn
  hand.replayGraph(gid);
  if (G.gid !== gid) return;
  G.ready = true; host.dataset.state = 'ready'; hand.redraw();
  if (G.shown) for (const m of [sought, chosen]) if (m) tell({ ...m, again: true });
}

// Keys inside the graph: the shell's own keys still work there (Back, places, help, hold U).
// Everything else stays the graph's. Shift+D forwards as the graph's own D key (decoration toggle).
let forwardingD = false;
G.forwardD = function () {
  const w = G.win();
  if (!w || !G.shown) return false;
  try {
    const target = (w.document && (w.document.body || w.document)) || w;
    const init = { key: 'd', code: 'KeyD', keyCode: 68, which: 68, bubbles: true, cancelable: true };
    forwardingD = true;
    target.dispatchEvent(new w.KeyboardEvent('keydown', init));
    target.dispatchEvent(new w.KeyboardEvent('keyup', init));
    return true;
  } catch (e) {
    return false;
  } finally {
    forwardingD = false;
  }
};
function forwardKeys(win) {
  const typing = t => t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  const stop = e => { e.preventDefault(); e.stopImmediatePropagation(); };
  win.addEventListener('keydown', e => {
    if (forwardingD) return;
    if (typing(e.target) && (!e.altKey || optionWrites(e))) return;
    if (e.ctrlKey || e.metaKey) { const c = commandFor(keyName(e)); if (c) { stop(e); if (G.frame) G.frame.blur(); window.focus(); c.run(); } return; }
    if (e.altKey && e.key === 'ArrowLeft') { stop(e); back(); return; }
    if (!e.altKey && /^[1-7]$/.test(e.key)) { stop(e); go('#' + PLACES[+e.key - 1].id); return; }
    if (e.key === '?') { stop(e); run('keys'); return; }
    if (e.key === 'F1') { stop(e); run('guide'); return; }
    if (e.key === 'Escape') {
      if (askOpen()) { stop(e); backOutOfAsk(); return; }
      if (closeGraphSelection()) { stop(e); return; }
      if (searching()) { stop(e); searchFor(false); return; }
      if (!document.getElementById('hand').hidden) { stop(e); hand.toggle(false); return; }
    }
    if ((e.key === 'u' || e.key === 'U') && hand.anyActive()) { stop(e); if (!e.repeat) hand.untouched(true); return; }
    if ((e.key === 'h' || e.key === 'H') && !e.altKey) { stop(e); hand.toggle(); return; }
    if ((e.key === 'g' || e.key === 'G') && !e.altKey) { stop(e); if (G.frame) G.frame.blur(); window.focus(); searchFor(true); return; }
    if ((e.key === 't' || e.key === 'T') && !e.altKey) { stop(e); nextTheme(); return; }
    if ((e.key === 'd' || e.key === 'D') && !e.altKey) { stop(e); if (e.shiftKey) G.forwardD(); else toggleLight(); return; }
    if (e.key === '/') { stop(e); G.frame.blur(); window.focus(); if (find) find.focus(); return; }
    if ((e.key === 'f' || e.key === 'F') && !e.altKey) { stop(e); wide(); return; }
    if (e.key === '@' && !e.altKey) { stop(e); if (G.frame) G.frame.blur(); window.focus(); openAsk(); return; }
    if (!e.shiftKey && !e.altKey && !e.ctrlKey && /^(Arrow(Up|Down|Left|Right)|Page(Up|Down))$/.test(e.key) && card) {
      stop(e);
      if (G.frame) G.frame.blur();
      window.focus();
      card.stepKey(e.key);
      return;
    }
  }, true);
  win.addEventListener('keyup', e => { if ((e.key === 'u' || e.key === 'U') && hand.holding) { e.stopImmediatePropagation(); hand.untouched(false); } }, true);
}

G.show = function (gid) {
  load(gid);
  G.shown = true; host.classList.add('on');
  requestAnimationFrame(place); place();
};
G.hide = function () {
  if (!host || !G.shown) return;
  G.shown = false; host.classList.remove('on');
  // Focus must not stay in a hidden frame, or the next keys would go nowhere visible.
  if (document.activeElement && document.activeElement.tagName === 'IFRAME') { G.frame.blur(); window.focus(); document.getElementById('main')?.focus({ preventScroll: true }); }
  if (old) drop();
};
G.post = function (msg, gid) { const w = G.win(gid); if (!w) return false; w.postMessage(msg, '*'); return true; };
// ---------- the place ----------
/** The bar goes, but for an agent's signature, and the graph has all of the window. */
function wide(on) {
  document.body.classList.toggle('graph-wide', on);
  place();
}
const drawings = () => {
  const cur = G.gid || currentGraph();
  return Object.values(GRAPHS).map(g => ({
    label: g.name,
    on: g.id === cur,
    act: () => {
      store.set('graph.' + state.theme, g.id);
      hand.userSuperseded('layout.arrange', 'graph', { noRender: true }); // your choice comes before an agent's
      redraw({ keepScroll: false });
    },
  }));
};

// The archive changed: the frames kept from before show the old one, so they go, and the open one is drawn again.
// While you have chosen something in it or are asking, it stays as it is until you leave: an answer is a change too.
// Active graph arrangements stay in hand.log and replay automatically when the fresh frame reports ready.
let old = false;
function drop() {
  old = false;
  for (const id of Object.keys(G.frames)) { G.frames[id].frame.remove(); delete G.frames[id]; }
  G.frame = null; G.gid = null; G.ready = false;
}
on('archive:changed', () => {
  const open = G.shown && G.gid;
  if (open && (state.about || askOpen())) { old = true; return; }
  drop();
  if (open) G.show(open);
});

export function mount(main) {
  if (!A.works.length && !(A.manuscripts || []).length && !(A.memories || []).length) {
    main.append(
      h(
        'div',
        { class: 'page mind' },
        h('div', { class: 'mind-empty' }, h('h1', null, 'Graph'), h('a', { class: 'mbt main big', href: '#library' }, 'Add a book')),
      ),
    );
    return {};
  }
  const wanted = () => (GRAPHS[hand.layout.graph] ? hand.layout.graph : currentGraph()); // an agent may have laid out another
  const gid = wanted();
  const which = h(
    'button',
    { type: 'button', class: 'mbt gfoot-which', onclick: e => openMenu(e.currentTarget, drawings()) },
    h('span', { class: 'gn' }, GRAPHS[gid].name),
    arrow(),
  );
  const foot = h('div', { class: 'gfoot even' }, which),
    stage = h('div', { class: 'graph-stage', role: 'application', 'aria-label': 'Graph' }, foot); // application: a screen reader hands the arrows over
  main.append(h('div', { class: 'page mind graph' }, stage, h('h1', { class: 'sr-only' }, 'Graph')));
  card = graphCard(stage, tell, {
    index: () => (G.gid && G.frames[G.gid] && G.frames[G.gid].index) || [],
    onCloseFocus: () => which.focus({ preventScroll: true }),
  });
  find = graphFind(foot, tell);
  onKey(['f', 'F'], () => wide());
  G.show(gid);
  if (G.ready) {
    room();
    if (!(G.frames[gid]?.index || []).length) tell({ op: 'index' });
  }
  const slash = slashTo(() => find);
  let { theme, light } = state;
  const PAN = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, -0.12], ArrowDown: [0, 0.12] };
  return {
    focus: () => which,
    /** Day or night comes to the graph you are looking at: what you chose and the whole window stay. */
    again() {
      if (state.theme !== theme || state.light === light || wanted() !== gid) return false;
      light = state.light;
      G.show(gid);
      return true;
    },
    key(e) {
      if (slash(e)) return true;
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.closest?.('.mind-menu, .menu-list, #finder, .dlg, #hand'))) return false;
      if (e.ctrlKey || e.metaKey || e.altKey) return false;
      if (e.shiftKey && PAN[e.key]) { const [dx, dy] = PAN[e.key]; tell({ op: 'pan', dx, dy }); return true; }
      if (e.key === '+' || e.key === '=') { tell({ op: 'nearer' }); return true; }
      if (e.key === '-') { tell({ op: 'further' }); return true; }
      if (e.key === '0') { tell({ op: 'whole' }); return true; }
      if (!e.shiftKey && /^(Arrow(Up|Down|Left|Right)|Page(Up|Down))$/.test(e.key)) {
        if (t && t.closest?.('#head')) return false;
        return card.stepKey(e.key);
      }
      return false;
    },
    destroy() {
      tell({ op: 'clear' });
      card = find = chosen = sought = null;
      wide(false);
      if (state.route.surface !== 'graph') G.hide(); // drawn again in place, the graph goes on
    },
  };
}

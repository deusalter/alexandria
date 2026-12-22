/* Graph: the frame that holds a graph, kept alive between visits, and the one line at its foot.
   Find and the card of what you chose are in mind/graph-card.js.
   The five graphs are pages of their own in ui/graphs, shown with ?embed=1&hosted=1 (none of their own
   chrome) and spoken to by postMessage:
     { type:'graph.direct', list } → { type:'graph.directed', ok, applied, refused:[{index, verb, reason}] }
     { type:'graph.control', op:'revert'|'untouched'|'stepBack'|'legend', on } → { type:'graph.controlled', op, ok }
   A graph's frame is made the first time it is shown and kept after that, hidden, so coming back is instant. */
import { askOpen, closeAsk, openAsk } from '../ask.js';
import { A } from '../archive.js';
import { on } from '../bus.js';
import { h } from '../dom.js';
import { goTo, goToOpen } from '../goto.js';
import { hand } from '../hand.js';
import { onKey, toggleKeys } from '../keys.js';
import { openMenu } from '../mind/menu.js';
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
// Pixelfield draws its dark plate only when it is opened with it.
GRAPHS.pixelfield.url = () => 'graphs/pixelfield/index.html?embed=1&hosted=1' + (isNight() ? '&theme=night' : '');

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
  addEventListener('resize', () => G.shown && place());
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
function load(gid) {
  ensureHost();
  // A graph whose address follows the light is drawn again when the light changes,
  // unless an agent's arrangement is on it.
  const stale = G.frames[gid] && G.frames[gid].url !== GRAPHS[gid].url() && !hand.graphHeld(gid);
  if (stale) { G.frames[gid].frame.remove(); delete G.frames[gid]; if (G.gid === gid) G.frame = null; }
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
    const f = h('iframe', { class: 'graph-frame', src: g.url(), title: g.name, tabindex: '0' });
    rec = G.frames[gid] = { frame: f, url: g.url(), ready: false, at: Date.now() };
    host.append(f);
    f.addEventListener('load', () => wire(f));
  }
  rec.frame.hidden = false;
  G.frame = rec.frame; G.ready = rec.ready;
  host.dataset.state = rec.ready ? 'ready' : 'loading';
  hand.redraw();
}
function wire(f) {
  let doc, win;
  try { doc = f.contentDocument; win = f.contentWindow; } catch (e) { markReady(f); return; }
  if (!doc || !win) { markReady(f); return; }
  forwardKeys(win);
  // Ready when the graph has put up its interface (standalone graphs build for a few seconds after load).
  const t0 = performance.now();
  const poll = () => {
    if (!f.isConnected) return;
    let ok = false;
    try { ok = !!(win.graph && typeof win.graph.direct === 'function'); } catch (e) { ok = true; }
    if (ok || performance.now() - t0 > 15000) setTimeout(() => markReady(f), 350);
    else setTimeout(poll, 120);
  };
  poll();
}
// ---------- what the drawing says ----------
let card = null,
  find = null; // while the place is open
const tell = message => G.post({ type: 'graph.control', ...message });
/** Closes the card and gives back the view you had, or empties Find. True if there was anything to close. */
export const closeGraphSelection = () => {
  if (find && find.close()) return true;
  if (!card || !card.close()) return false;
  tell({ op: 'clear', back: true });
  return true;
};
// The card stands on the right and the line at the foot: what the graph shows you comes into the rest.
const room = gid => G.post({ type: 'graph.control', op: 'room', right: card ? 24 * 16 : 0, bottom: 64 }, gid);
window.addEventListener('message', ev => {
  const m = ev.data || {};
  if (m.type === 'graph.ready') {
    room(G.gidOf(ev.source));
    return;
  }
  if (!G.shown || !card || ev.source !== G.win()) return;
  if (m.type === 'graph.select') {
    if (m.node) card.node(m.node);
    else card.close();
  } else if (m.type === 'graph.link') card.link(m.link);
  else if (m.type === 'graph.found') find.found(m);
  else if (m.type === 'graph.open') {
    const hash = addressOf(m.id);
    if (hash) go(hash);
  }
});
function markReady(f) {
  const id = Object.keys(G.frames).find(k => G.frames[k].frame === f); if (!id) return;
  G.frames[id].ready = true;
  if (G.frame !== f) return;
  G.ready = true; host.dataset.state = 'ready'; hand.redraw();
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
    if (typing(e.target) && !e.altKey) return;
    if (e.ctrlKey || e.metaKey) return;
    if (e.altKey && e.key === 'ArrowLeft') { stop(e); back(); return; }
    if (!e.altKey && /^[1-7]$/.test(e.key)) { stop(e); go('#' + PLACES[+e.key - 1].id); return; }
    if (e.key === '?') { stop(e); toggleKeys(); return; }
    if (e.key === 'Escape') {
      if (closeGraphSelection()) { stop(e); return; }
      if (askOpen()) { stop(e); closeAsk(); return; }
      if (goToOpen()) { stop(e); goTo(false); return; }
      if (!document.getElementById('keys').hidden || !document.getElementById('hand').hidden) { stop(e); if (!document.getElementById('keys').hidden) toggleKeys(false); else hand.toggle(false); return; }
    }
    if ((e.key === 'u' || e.key === 'U') && hand.anyActive()) { stop(e); if (!e.repeat) hand.untouched(true); return; }
    if ((e.key === 'h' || e.key === 'H') && !e.altKey) { stop(e); hand.toggle(); return; }
    if ((e.key === 'g' || e.key === 'G') && !e.altKey) { stop(e); if (G.frame) G.frame.blur(); window.focus(); goTo(true); return; }
    if ((e.key === 't' || e.key === 'T') && !e.altKey) { stop(e); nextTheme(); return; }
    if ((e.key === 'd' || e.key === 'D') && !e.altKey) { stop(e); if (e.shiftKey) G.forwardD(); else toggleLight(); return; }
    if (e.key === '/') { stop(e); G.frame.blur(); window.focus(); if (find) find.focus(); return; }
    if ((e.key === 'f' || e.key === 'F') && !e.altKey) { stop(e); wide(); return; }
    if (e.key === '@' && !e.altKey) { stop(e); if (G.frame) G.frame.blur(); window.focus(); openAsk(); return; }
  }, true);
  win.addEventListener('keyup', e => { if ((e.key === 'u' || e.key === 'U') && hand.holding) { e.stopImmediatePropagation(); hand.untouched(false); } }, true);
}

G.show = function (gid) {
  load(gid);
  G.shown = true; host.classList.add('on'); host.removeAttribute('aria-hidden');
  requestAnimationFrame(place); place();
};
G.hide = function () {
  if (!host || !G.shown) return;
  G.shown = false; host.classList.remove('on'); host.setAttribute('aria-hidden', 'true');
  // Focus must not stay in a hidden frame, or the next keys would go nowhere visible.
  if (document.activeElement && document.activeElement.tagName === 'IFRAME') { G.frame.blur(); window.focus(); document.body.focus(); }
};
G.post = function (msg, gid) { const w = G.win(gid); if (!w) return false; w.postMessage(msg, '*'); return true; };
// In Help, on the Graph place: the graph's own legend, if it has one to show.
export function graphLegend() {
  const g = G.spec(); if (!g || !g.embed || !G.shown) return null;
  return h('p', { class: 'kp' }, h('button', { class: 'legend-btn', onclick: () => { toggleKeys(false); G.post({ type: 'graph.control', op: 'legend' }); } }, g.name + ': its legend'));
}
// ---------- the place ----------
/** The bar of the app goes, and the graph has all of the window. */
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
      redraw({ keepScroll: false });
    },
  }));
};

// The archive changed: the frames kept from before show the old one, so they go, and the open one is drawn again.
on('archive:changed', () => {
  const open = G.shown && G.gid;
  for (const id of Object.keys(G.frames)) { G.frames[id].frame.remove(); delete G.frames[id]; hand.graphLeft(id); }
  G.frame = null; G.gid = null; G.ready = false;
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
  const arranged = hand.layout.graph;
  const gid = GRAPHS[arranged] ? arranged : currentGraph();
  const which = h(
    'button',
    { type: 'button', class: 'mbt graph-btn', onclick: e => openMenu(e.currentTarget, drawings()) },
    h('span', { class: 'gn' }, GRAPHS[gid].name),
    h('span', { class: 'mb-more', 'aria-hidden': 'true' }, ' ▾'),
  );
  const ask = h('button', { type: 'button', class: 'mbt', onclick: () => openAsk() }, 'Ask');
  // The hand's stamp stands at the foot while the Graph is open.
  const stamp = document.getElementById('stamp');
  const foot = h('div', { class: 'gfoot even' }, which, ask),
    stage = h('div', { class: 'graph-stage' }, foot, stamp);
  main.append(h('div', { class: 'page mind graph' }, stage));
  card = graphCard(stage, tell);
  find = graphFind(foot, tell);
  onKey(['/'], () => find.focus());
  onKey(['f', 'F'], () => wide());
  G.show(gid);
  if (G.ready) room();
  return {
    destroy() {
      tell({ op: 'clear' });
      card = find = null;
      wide(false);
      document.body.append(stamp);
      if (state.route.surface !== 'graph') G.hide(); // drawn again in place, the graph goes on
    },
  };
}

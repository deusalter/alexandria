/* Graph: the frame that holds a graph, kept alive between visits, and the one line at its foot.
   Find and the card of what you chose are in mind/graph-card.js.
   The five graphs are pages of their own in ui/graphs, shown with ?embed=1&hosted=1 (none of their own
   chrome) and spoken to by postMessage:
     { type:'graph.direct', list } → { type:'graph.directed', ok, applied, refused:[{index, verb, reason}] }
     { type:'graph.control', op:'revert'|'untouched'|'stepBack'|'legend', on } → { type:'graph.controlled', op, ok }
   A graph's frame is made the first time it is shown and kept after that, hidden, so coming back is instant. */
import { askOpen, backOutOfAsk, closeAskOnOutside, openAsk } from '../ask.js';
import { A, agentName, api } from '../archive.js';
import { emit, on as heed } from '../bus.js';
import { h, picture } from '../dom.js';
import { watchNames } from '../names.js';
import { searchFor, searching } from '../search.js';
import { hand } from '../hand.js';
import { commandOf, heldKey, keyName, run } from '../commands.js';
import { onKey } from '../keys.js';
import { partSheet } from '../loader.js';
import { arrow, openMenu } from '../menu.js';
import { all, onChange, pictureOf, wear, worn } from '../mind/compositions.js';
import { toast } from '../pieces.js';
import { PLACES, back, forward, go, goPlace, redraw, step } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { currentTheme, nextTheme, toggleLight } from '../themes.js';
import { handleTrialKey, isTrying, trialGraph } from '../try-look.js';

/* "/" goes to the place's own Find while it shows one. Everywhere else it opens Search. */
const typing = t => t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);

/** The answer of a place to a key (docs/PLACES.md, `key`). `find()` is the field, or null. */
const slashTo = find => e => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || typing(e.target)) return false;
  const field = find();
  if (field) field.focus();
  return !!field;
};

const isNight = () => document.documentElement.dataset.light === 'night';
const graph = (id, name) => ({ id, name, embed: true, url: () => `graphs/${id}/index.html?embed=1&hosted=1` });
export const GRAPHS = {
  atlas: graph('atlas', 'Atlas'),
  celestial: graph('celestial', 'Uranographia'),
  cloisonne: graph('cloisonne', 'Cloisonné'),
  murmuration: graph('murmuration', 'Murmuration'),
  pixelfield: graph('pixelfield', 'Pixelfield'),
  planet: graph('planet', 'Planet'),
};
// Pixelfield has a plate for the night, and Murmuration an evening. They are opened as it is outside, and turn when they are told.
for (const id of ['pixelfield', 'murmuration'])
  Object.assign(GRAPHS[id], {
    url: () => `graphs/${id}/index.html?embed=1&hosted=1${isNight() ? '&theme=night' : ''}`,
    told: () => G.post({ type: 'graph.control', op: 'late', on: isNight() }, id),
  });
GRAPHS.atlas.told = () => G.post({ type: 'graph.control', op: 'late', on: isNight() }, 'atlas');

/** The picture the graph has on: the one an agent put there, or yours; or null. */
const on = () => hand.layout.laid.worn || worn();
export const dressed = () => (on()?.id ? on() : null);
/** The graph of that picture (mind/compositions.js), the one you chose with this theme, or the theme's own. */
export function currentGraph() {
  if (on()?.graph) return on().graph;
  const themeId = currentTheme().id;
  const chosen = store.get('graph.of.' + themeId, null);   // 'graph.<theme>' was chosen before there was the Atlas: it was never chosen instead of it
  return GRAPHS[chosen] ? chosen : 'atlas';
}
/** When each thing came: asked for in the shape the graph on the screen was asked for, whose ties are counted differently. */
export const timelineOf = () => '/api/graph/timeline' + ((graphHost.gid || currentGraph()) === 'atlas' ? '?shape=atlas' : '');

const PICTURES = '#graph/pictures', DAYS = '#graph/days'; // mind/pictures.js and mind/graph-days.js, fetched when the graph is first opened
let pictures = null, dayByDay = null;
const picturesHere = () => import('../mind/pictures.js').then(m => (pictures = m)),
  daysHere = () => Promise.all([import('../mind/graph-days.js'), partSheet('edge')]).then(([m]) => (dayByDay = m));
/** The place is drawn once what draws it is here. */
function late(main, app, fetched) {
  let left = false;
  fetched.then(() => left || app.again(), e => { console.error(e); if (!left) main.append(h('p', { class: 'err', role: 'alert' }, 'This place failed to draw: ' + e.message)); });
  return { late: true, destroy() { left = true; } };
}

// ---------- the one frame, kept alive ----------
const KEEP = 3;
export const graphHost = { gid: null, frame: null, ready: false, shown: false, frames: {} };
const G = graphHost;
let host, veil;
let atlasPreload = null;
let pendingSketchPress = null;
function prefetchAtlas() {
  const token = localStorage.getItem('alexandria.token') || '';
  const headers = token ? { 'X-Alexandria-Token': token } : undefined;
  const graphP = fetch('/api/graph?shape=atlas&stale=1&skeleton=1', { cache: 'no-store', headers })
    .then(async r => {
      if (!r.ok) throw new Error('The graph could not be read.');
      return {
        data: await r.json(),
        stale: r.headers.get('x-graph-stale') === '1',
        skeleton: r.headers.get('x-graph-skeleton') === '1',
        revision: Number(r.headers.get('x-graph-revision') || 0) || 0,
      };
    });
  const placesP = fetch('/api/graph/places?graph=atlas', { cache: 'no-store', headers })
    .then(r => (r.status === 200 ? r.json() : null))
    .catch(() => null);
  const stateP = fetch('/api/state', { cache: 'no-store', headers })
    .then(r => (r.ok ? r.json() : null))
    .catch(() => null);
  const freshP = graphP.then(
    res => (res.stale
      ? fetch('/api/graph?shape=atlas', { cache: 'no-store', headers })
          .then(r => (r.ok ? r.json() : null))
          .catch(() => null)
      : null),
    () => null,
  );
  return { graphP, placesP, stateP, freshP, view: null };
}
if (typeof window !== 'undefined') {
  window.__axTakeAtlasPreload = () => {
    const p = atlasPreload;
    atlasPreload = null;
    return p;
  };
}
/** Under Search the graph is still the page you are on: it rests, and one that is still loading goes on loading. */
function cover(covered) {
  host.classList.toggle('on', G.shown && !covered);
  host.classList.toggle('covered', G.shown && covered);
}
function ensureHost() {
  if (host) return;
  host = h('div', { id: 'graph-host', 'aria-hidden': 'true' }, veil = h('div', { class: 'graph-veil', 'aria-hidden': 'true' }, h('span', { class: 'gv-name' })));
  document.body.append(host);
  veil.addEventListener('click', e => {
    if (G.ready || !G.gid) return;
    const hit = e.target?.closest?.('.gv-sketch [data-id], .gv-sketch [data-land]');
    if (!hit) return;
    veil.querySelectorAll('.gv-hit.picked').forEach(el => el.classList.remove('picked'));
    hit.classList.add('picked');
    const id = hit.getAttribute('data-id');
    const land = hit.getAttribute('data-land');
    pendingSketchPress = id ? { gid: G.gid, kind: 'node', id } : land ? { gid: G.gid, kind: 'land', land } : null;
  });
  // Search covers the whole window. The graph watches its host's visibility
  // to stop drawing and resume the same view, just as when leaving the page.
  heed('search:visibility', cover);
  heed('theme', () => {
    if (shown && shown.startsWith('last-')) {
      veil.querySelector('.gv-pic')?.remove();
      shown = null;
    }
    if (G.shown && G.gid === 'atlas' && G.ready) {
      G.post({ type: 'graph.control', op: 'late', on: isNight() }, 'atlas');
      room('atlas');
    }
  });
  addEventListener('resize', () => { if (G.shown) { place(); room(); } });
  heed('rail:layout', () => { if (G.shown) { place(); room(); } });
  heed('nav:changed', () => { if (G.shown) requestAnimationFrame(() => { place(); room(); }); });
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
  GRAPHS[gid].told();
  G.frames[gid].url = GRAPHS[gid].url();
}
function load(gid) {
  ensureHost();
  // The light or theme may have changed since this frame was last told.
  if (G.frames[gid]?.ready && (gid === 'atlas' || G.frames[gid].url !== GRAPHS[gid].url())) tellLight(gid);
  if (G.gid === gid && G.frame) return veiled(gid);
  const old = G.gid;
  if (old && old !== gid && G.frames[old]) {
    // A graph nobody has arranged is simply let go; one that carries an arrangement is kept, hidden.
    if (hand.graphHeld(old) && G.frames[old].ready) { G.post({ type: 'graph.control', op: 'legend', on: false }, old); G.frames[old].frame.hidden = true; G.frames[old].at = Date.now(); }
    else forget(old);
  }
  G.gid = gid;
  pendingSketchPress = null;
  const g = GRAPHS[gid];
  host.dataset.graph = gid;
  if (gid === 'atlas' && !G.frames[gid] && !atlasPreload) atlasPreload = prefetchAtlas();
  const seen = veiled(gid);
  let rec = G.frames[gid];
  if (!rec) {
    const kept = Object.keys(G.frames).sort((a, b) => G.frames[a].at - G.frames[b].at);
    while (kept.length >= KEEP) { const id = kept.shift(); forget(id); hand.graphLeft(id); }
    const f = h('iframe', { class: 'graph-frame', 'aria-label': g.name, tabindex: '-1', 'aria-hidden': 'true' });
    rec = G.frames[gid] = { frame: f, url: g.url(), ready: false, dead: false, at: Date.now(), index: [] };
    host.append(f);
    f.addEventListener('load', () => wire(f, rec));
    // The graph keeps this window busy while it begins, so what you see until then comes first.
    const begin = () => {
      if (rec.dead || G.frames[gid] !== rec || !G.shown || !f.isConnected) return;
      f.src = rec.url = g.url();
    };
    if (seen) {
      // For Atlas, let a cached sketch/sight paint right away, but never stall iframe startup behind slow network waits.
      if (gid === 'atlas' && !due(gid)) Promise.race([seen, new Promise(done => setTimeout(done, 60))]).then(begin);
      else seen.then(begin);
    } else begin();
  }
  rec.frame.hidden = false;
  G.frame = rec.frame; G.ready = rec.ready;
  host.dataset.state = rec.ready ? 'ready' : 'loading';
  hear(legendOpen());
  hand.redraw();
}
function wire(f, rec) {
  if (!rec || rec.dead || !f.isConnected) return;
  let win, doc;
  try { win = f.contentWindow; doc = f.contentDocument; } catch { return; }
  if (!win || !doc || !G.gidOf(win)) return;
  const href = String(win.location?.href || '');
  if (!href || href === 'about:blank') return;
  if (win.__axWired) return;
  win.__axWired = true;
  forwardKeys(win);
  watchNames(doc, f);
  for (const what of ['pointermove', 'pointerdown', 'keydown', 'wheel']) win.addEventListener(what, e => {
    emit('here', e);
    if (what !== 'pointermove' && G.gid && G.gid !== 'atlas' && shadows.has(G.gid)) {
      requestAnimationFrame(() => {
        if (G.gid && G.gid !== 'atlas' && shadows.has(G.gid) && (state.about || askOpen() || G.api()?.away?.())) {
          cancelShadow(G.gid);
          old = true;
          updateInFlight = false;
        }
      });
    }
  }, { capture: true, passive: true }); // that you are here is not seen from outside the frame
  // It says when it is ready. If it cannot draw on this computer it says that on its own page, which is then shown.
  const cannot = () => {
    try { return !!f.contentDocument && [...f.contentDocument.querySelectorAll('#fail, #nogl')].some(e => e.getClientRects().length); }
    catch { return false; }
  };
  const look = () => {
    if (rec.dead || !f.isConnected) return;
    const gid = f.contentWindow && G.gidOf(f.contentWindow);
    if (!gid || G.frames[gid] !== rec || rec.ready) return;
    if (cannot()) markReady(gid);
    else setTimeout(look, 500);
  };
  look();
}
// ---------- what the drawing says ----------
let card = null,
  days = null, // on #graph/days
  find = null, // while the place is open
  orphansOn = false;
export const orphansActive = () => orphansOn;
export const toggleOrphans = (on = !orphansOn) => {
  if (!G.shown || !G.ready) return false;
  if (on && state.route?.arg === 'days') go('#graph');
  orphansOn = Boolean(on);
  emit('graph:orphans', { on: orphansOn });
  return tell({ op: 'orphans', on: orphansOn });
};
const tell = message => {
  if (G.frames[G.gid]) G.frames[G.gid].asked = true; // it no longer looks as it opens
  return G.post({ type: 'graph.control', ...message });
};
const legendOpen = () => {
  try { return !!G.win()?.graph?.legend?.(); } catch { return false; } // the graph's page is not there yet
};
/** Opens or closes the legend. A screen reader hears the graph's page while it is open, for it is all that can be heard there. */
export const readLegend = (on = !legendOpen()) => {
  if (on) {
    if (document.querySelector('.gc-over')) putDown(); // the pages of a discovery would lie over it
    before = document.activeElement;
  }
  hear(Boolean(on));
  return tell({ op: 'legend', on });
};
const hear = on => [host, G.frame].forEach(el => el?.setAttribute('aria-hidden', String(!on)));
let before = null; // where the keyboard was: it goes back there
/** Closes the legend, or empties Find, or closes the card and gives back the view you had. True if there was anything to close. */
export const closeGraphSelection = () => {
  if (find && legendOpen() && !document.getElementById('hand').hidden) return hand.toggle(false), true; // the changes lie before it
  if (find && legendOpen()) return readLegend(false), true;
  if (find?.close()) return true;
  if (putDown()) return true;
  if (G.shown && G.ready && (G.api()?.away?.() || G.api()?.atlas?.arranged?.userOnlyLand?.() >= 0)) {
    tell({ op: 'whole' });
    return true;
  }
  return false;
};
const putDown = () => {
  const wasOrphans = orphansOn;
  if (orphansOn) { orphansOn = false; emit('graph:orphans', { on: false }); }
  if (!card || !card.close()) {
    if (wasOrphans) { tell({ op: 'clear', back: true }); return true; }
    return false;
  }
  state.about = null;
  tell({ op: 'clear', back: true });
  if (old && !askOpen()) scheduleChange(null);
  return true;
};
// The card stands on the right and the line at the foot: what the graph shows you comes into the rest. By night its key is dark.
const speaks = () => (G.ready ? G.api() : null);
function openNode(hash, id, message = {}) {
  const pre = G.api()?.beforeView?.();
  pendingOpenSnap = {
    gid: G.gid,
    view: message.view !== undefined ? message.view : (pre ? pre.view : (G.api()?.view?.() ?? null)),
    away: message.away !== undefined ? !!message.away : (pre ? !!pre.away : !!G.api()?.away?.()),
    size: message.size !== undefined ? message.size : (pre ? pre.size : (G.api()?.size?.() ?? null)),
    selected: null,
    flashId: id,
    day: days ? days.now() : null,
  };
  // Opening consumes the card. A visit elsewhere keeps an intentional selection.
  putDown();
  go(hash);
}
const cornerKeep = stage => {
  if (!stage) return [];
  const boxes = [];
  const add = el => {
    if (!el || el.hidden) return;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.05) return;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    const l = Math.floor(r.left - stage.left - 8);
    const t = Math.floor(r.top - stage.top - 6);
    const right = Math.ceil(r.right - stage.left + 8);
    const b = Math.ceil(r.bottom - stage.top + 6);
    if (right > 0 && b > 0 && l < stage.width && t < stage.height) boxes.push([l, t, right, b]);
  };
  const root = document.documentElement;
  if (root.dataset.nav === 'left' && root.dataset.railFolded === 'true' && root.dataset.railPeek !== 'true') {
    add(document.getElementById('rail-corner'));
  }
  add(document.getElementById('stamp'));
  add(document.querySelector('.gfoot'));
  return boxes;
};
const room = gid => {
  const stage = document.querySelector('.graph-stage')?.getBoundingClientRect(),
    foot = document.querySelector('.gfoot')?.getBoundingClientRect();
  const footOnStage = Boolean(foot?.height && stage && foot.right > stage.left + 2 && foot.left < stage.right - 2);
  const r = card ? card.room() : 0;
  const leftCard = card?.side?.() === 'left';
  G.post({
    type: 'graph.control',
    op: 'room',
    left: leftCard ? r : 0,
    right: leftCard ? 0 : r,
    bottom: footOnStage ? Math.ceil(stage.bottom - foot.top) + 4 : 0,
    line: footOnStage ? Math.ceil(foot.right - stage.left) + 4 : 0,
    night: isNight(),
    keep: cornerKeep(stage),
  }, gid);
};
const graphRest = () => {
  const which = document.querySelector('.gfoot-which');
  return which?.getClientRects().length ? which : document.querySelector('.graph-stage');
};
window.addEventListener('message', ev => {
  const m = ev.data || {};
  if (m.type === 'graph.ready') {
    const sh = shadowByWin(ev.source);
    if (sh) {
      if (Array.isArray(m.index)) sh.index = m.index;
      finishShadow(sh);
      return;
    }
    const gid = G.gidOf(ev.source);
    if (gid) {
      wire(G.frames[gid].frame, G.frames[gid]);
      if (Array.isArray(m.index)) G.frames[gid].index = m.index;
      markReady(gid);
    }
    return;
  }
  if (m.type === 'graph.controlled' && m.op === 'update') {
    if (ev.source === G.win()) finishLiveUpdate(m.count);
    return;
  }
  if (m.type === 'graph.index') {
    const gid = G.gidOf(ev.source);
    if (gid && Array.isArray(m.nodes)) G.frames[gid].index = m.nodes;
    return;
  }
  if (m.type === 'atlas.layout' && Array.isArray(m.lands)) {
    firstSight().then(mod => mod.saveAtlasLayout(m.lands)).catch(() => {});
    return;
  }
  if (m.type === 'atlas.reconciled') {
    if (ev.source === G.win('atlas') && G.frames.atlas?.ready) keepLook('atlas', G.frames.atlas);
    return;
  }
  if (ev.source !== G.win()) return;
  if (m.type === 'graph.whole') return void (old && scheduleChange(null));
  if (m.type === 'graph.legend') {
    hear(m.on);
    if (m.on || !G.shown || document.activeElement !== G.frame || before === G.frame) return;
    G.frame.blur();
    window.focus();
    // Asked for in Search, there was no such place: its line had gone.
    const target = before?.isConnected && before !== document.body && before.getClientRects().length ? before : graphRest();
    target?.focus({ preventScroll: true });
    return;
  }
  if (!G.shown || !card) return;
  if (m.type === 'graph.select') {
    if (orphansOn) { orphansOn = false; emit('graph:orphans', { on: false }); }
    if (m.node) {
      let stageAt = null;
      if (m.at && Number.isFinite(m.at.x) && Number.isFinite(m.at.y) && G.frame) {
        const fb = G.frame.getBoundingClientRect();
        const sb = document.querySelector('.graph-stage')?.getBoundingClientRect();
        if (sb) stageAt = { x: fb.left - sb.left + m.at.x, y: fb.top - sb.top + m.at.y };
      }
      card.node(m.node, { refresh: Boolean(m.refresh), at: stageAt, localDepth: m.localDepth || 0 });
    } else card.close();
    state.about = m.node ? { ref: m.node.id, title: m.node.title } : null; // Ask is about it
    if (m.node) days?.chose(m.node.id);
    else if (old && !askOpen() && !G.api()?.away?.()) scheduleChange(null);
  } else if (m.type === 'graph.link') {
    if (orphansOn) { orphansOn = false; emit('graph:orphans', { on: false }); }
    const { source, target } = m.link;
    card.link(m.link, { refresh: Boolean(m.refresh) });
    state.about = { refs: [source.id, target.id], title: `${source.title}, ${target.title}` };
  } else if (m.type === 'graph.strait') {
    if (orphansOn) { orphansOn = false; emit('graph:orphans', { on: false }); }
    card.strait(m.strait, { refresh: Boolean(m.refresh) });
    state.about = { title: `${m.strait.a.name}, ${m.strait.b.name}` };
  } else if (m.type === 'graph.orphans') {
    orphansOn = Boolean(m.nodes);
    emit('graph:orphans', { on: orphansOn });
    if (m.nodes) {
      card.orphans(m.nodes, m.total, { refresh: Boolean(m.refresh) });
      state.about = { title: 'Standing alone' };
    } else {
      card.close();
      state.about = null;
    }
  } else if (m.type === 'graph.local') {
    card.setLocalDepth?.(m.id || null, m.depth || 0);
  }
  if (m.type === 'graph.found') find.found(m);
  else if (m.type === 'graph.open') {
    const hash = parts.addressOf(m.id);
    if (hash) openNode(hash, m.id, m);
  }
});
let pendingOpenSnap = null;
function applyPendingRestore(gid) {
  if (!pendingRestore || (pendingRestore.gid && pendingRestore.gid !== gid)) return;
  const rs = pendingRestore;
  pendingRestore = null;
  tell({ op: 'restore', view: rs.view, away: rs.away, size: rs.size || null, selected: rs.selected || null, flashId: rs.flashId || null });
}
// ---------- until it is drawn ----------
/** The last picture of a plain graph, or your books in pencil the first time (mind/first-sight.js, fetched when the graph is opened). */
const firstSight = () => import('../mind/first-sight.js');
const SOON = 2000; // however slow that is, the graph waits no longer
const painted = () => Promise.race([
  new Promise(done => requestAnimationFrame(() => setTimeout(done))),
  new Promise(done => setTimeout(done, 32)),
]);
/** Settles once that can be seen. */
const soon = there => Promise.race([there.then(painted, () => {}), new Promise(done => setTimeout(done, SOON))]);
function atFirst(gid) {
  const theme = document.documentElement.dataset.theme || 'mordant';
  const light = document.documentElement.dataset.light === 'night' ? 'night' : 'day';
  const key = `last-${gid}-${theme}-${light}`;
  const waits = () => G.gid === gid && !G.frames[gid]?.ready && !shown;
  const byName = () => waits() && (gid === 'atlas' ? counted() : (veil.querySelector('.gv-name').textContent = GRAPHS[gid].name));
  const pre = gid === 'atlas' ? atlasPreload : null;
  return firstSight().then(m => m.show(veil, gid, waits, src => shows({ plain: true, id: key }, src), pre)).then(there => (there && gid !== 'atlas') || byName(), byName);
}
/** Your notes are still being read, and nothing can be drawn before: how far that is. */
function counted() {
  const slot = document.getElementById('reading-files');
  if (!slot || slot.hidden || !veil || G.gid !== 'atlas' || G.frames.atlas?.ready || shown || veil.querySelector('.gv-sketch')) return;
  veil.querySelector('.gv-name').textContent = slot.textContent;
}
heed('search:reading', () => queueMicrotask(counted)); // the bar has its count by then
/** Keeps what it looks like now that it is drawn, if it is as it always opens. */
function keepLook(gid, rec) {
  if (isTrying()) return;
  if (gid === 'atlas' && rec.frame.contentWindow?.graph?.atlas?.skeleton) return;
  const plain = () => G.frames[gid] === rec && G.gid === gid && G.shown && !rec.wears && !rec.asked && !hand.graphHeld(gid) && !state.about && !days && !(gid === 'atlas' && rec.frame.contentWindow?.graph?.atlas?.skeleton);
  firstSight().then(m => m.keep(gid, rec.frame.contentWindow, plain)).catch(() => {}); // the next first sight is the one before, or the pencil
}
// ---------- the picture it wears ----------
/** The one that is on, if it is of this graph. */
const due = gid => (trialGraph() ? null : dressed()?.graph === gid ? dressed() : null);
/** Puts it on the graph, or takes it off, before you see it: what there is to wait for, or null when it wears what it should. */
function dress(gid, expected = null) {
  const rec = G.frames[gid];
  if (!rec || rec.dead || !rec.frame.isConnected || (expected && rec !== expected)) return null;
  const c = due(gid), id = c && pictureOf(c);
  if ((rec.wears || null) !== id) {
    rec.wears = id;
    const going = rec.dressing = putOn(rec, c).then(() => { if (rec.dressing === going) rec.dressing = null; });
  }
  return rec.dressing || null;
}
async function putOn(rec, c) {
  try {
    const made = c && (await all()).find(x => x.id === c.id);
    if (rec.dead || !rec.frame.isConnected) return;
    const wearFn = rec.frame.contentWindow?.graph?.wear;
    if (!wearFn) return;
    await wearFn(made || null);
    if (rec.dead || !rec.frame.isConnected) return;
    if (c && !made) takesOff(); // its file has gone
  } catch (e) {
    if (rec.dead || !rec.frame.isConnected) return;
    toast(e.message, 6000);
    takesOff();
  }
}
/** Until the graph stands there, a picture of it does: the one it wears, the last there was, or a sketch in pencil.
    What there is to wait for until that can be seen, or null. */
let shown = null; // the one the veil has
function veiled(gid) {
  const flown = !due(gid) && shown === `plain-${gid}`; // you chose it from its picture, and that is there still
  veil.querySelector('.gv-name').textContent = '';
  veil.querySelector('.gv-sketch')?.remove();
  if (flown) return null;
  const pic = shows(due(gid));
  return G.frames[gid]?.ready ? null : soon(pic ? pic.decode() : atFirst(gid));
}
function shows(c, src) {
  const old = veil.querySelector('.gv-pic'), id = c && (c.plain ? c.id : pictureOf(c));
  if (id && id === shown) return old;
  shown = id;
  const pic = src ? h('img', { class: 'gv-pic', alt: '', src }) : id ? picture(id, { class: 'gv-pic' }) : null;
  old?.remove();
  if (pic) {
    veil.querySelector('.gv-sketch')?.remove();
    veil.append(pic);
  }
  return pic;
}
function takesOff() {
  hand.graphChosen();
  wear(null);
}
/** You put a picture on: that comes before what agents did to its graph, and before what one of them put there. */
function puts(c, img) {
  if (c.plain) store.set('graph.of.' + state.theme, c.graph); // one of the five as it is
  hand.graphChosen();
  wear(c.plain ? null : c);
  if (hand.graphHeld(c.graph)) {
    hand.userSuperseded('graph.direct', null, { graph: c.graph, noRender: true });
    forget(c.graph);
  }
  fly(c, img);
}
/** The picture flies from its sheet to where the graph will stand, and is there until the graph has been drawn. */
function fly(c, img) {
  if (!img?.naturalWidth) return;
  ensureHost();
  const pic = shows(c, img.src);
  const from = img.getBoundingClientRect();
  requestAnimationFrame(() => {
    const to = host.getBoundingClientRect(), at = r => ({ left: r.left - to.left + 'px', top: r.top - to.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    pic.animate([at(from), at(to)], { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 520, easing: 'cubic-bezier(.2, .7, .1, 1)' });
  });
}
onChange(what => what === 'worn' && G.shown && redraw({ keepScroll: false }));

async function markReady(gid) {
  const rec = G.frames[gid];
  if (!rec || rec.dead || !rec.frame.isConnected) return;
  wire(rec.frame, rec);
  while (G.frames[gid] === rec && !rec.dead && rec.frame.isConnected) {
    const going = dress(gid, rec);
    if (!going) break;
    await going;
  }
  if (rec.dead || G.frames[gid] !== rec || !rec.frame.isConnected) return;
  rec.ready = true;
  room(gid);
  if (G.frames[gid].url !== GRAPHS[gid].url()) tellLight(gid); // the light changed while it was being drawn
  hand.replayGraph(gid);
  if (G.gid !== gid) return;
  G.ready = true; host.dataset.state = 'ready'; hand.redraw();
  applyPendingRestore(gid);
  days?.ready();
  const pressed = pendingSketchPress && pendingSketchPress.gid === gid ? pendingSketchPress : null;
  pendingSketchPress = null;
  if (pressed && G.shown && G.gid === gid) {
    if (pressed.kind === 'node') {
      const hash = parts.addressOf(pressed.id);
      if (hash) openNode(hash, pressed.id);
      else tell({ op: 'open', id: pressed.id });
    } else if (pressed.kind === 'land') {
      tell({ op: 'goLand', land: pressed.land });
    }
  }
  if (G.shown && !pressed) find?.replay?.(); // what was pressed on the sketch goes before what was typed in Find
  keepLook(gid, rec);
  if (old && gid === 'atlas' && G.shown) scheduleChange(null); // what came while it was on its way
  // Warm secondary graph views & compositions after the living graph is standing so they never compete on startup sockets.
  if (gid === 'atlas' && G.shown) {
    setTimeout(() => {
      if (!G.shown || G.gid !== 'atlas') return;
      if (!pictures) picturesHere().catch(() => {});
      if (!dayByDay) daysHere().catch(() => {});
      all().catch(() => {});
    }, 400);
  }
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
  win.addEventListener('pointerdown', e => {
    if (e.button === 0 && closeAskOnOutside()) stop(e);
  }, true);
  win.addEventListener('keydown', e => {
    if (isTrying() && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && /^(ArrowLeft|ArrowRight|Enter|Escape)$/.test(e.key)) {
      stop(e);
      if (G.frame) G.frame.blur();
      window.focus();
      handleTrialKey(e);
      return;
    }
    if (e.key === 'Escape' && askOpen()) {
      stop(e);
      if (G.frame) G.frame.blur();
      window.focus();
      backOutOfAsk();
      return;
    }
    if (forwardingD || (searching() && e.key !== 'Escape')) return;
    if (typing(e.target) && !heldKey(e)) return;
    if (e.ctrlKey || e.metaKey) { const c = commandOf(keyName(e)); if (c) { stop(e); if (G.frame) G.frame.blur(); window.focus(); c.run(); } return; }
    if (e.altKey && e.key === 'ArrowLeft') { stop(e); back(); return; }
    if (e.altKey && e.key === 'ArrowRight') { stop(e); forward(); return; }
    if (e.key === 'BrowserBack' || e.key === 'BrowserForward') { stop(e); if (!e.repeat) step(e.key === 'BrowserBack' ? 'back' : 'forward', 'key'); return; }
    if (!e.altKey && PLACES[e.key - 1]) { stop(e); goPlace(PLACES[e.key - 1].id); return; }
    if (e.key === '?') { stop(e); run('keys'); return; }
    if (e.key === 'F1') { stop(e); run('guide'); return; }
    if (e.key === 'Escape') {
      if (win.document.querySelector('#land-menu.on')) return;
      if (win.graph?.atlas?.arranged?.userOnlyLand?.() >= 0) return;
      stop(e);
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, bubbles: true, cancelable: true }));
      return;
    }
    if ((e.key === 'u' || e.key === 'U') && hand.anyActive()) { stop(e); if (!e.repeat) hand.untouched(true); return; }
    if ((e.key === 'h' || e.key === 'H') && !e.altKey) { stop(e); hand.toggle(); return; }
    if ((e.key === 'g' || e.key === 'G') && !e.altKey) { stop(e); if (G.frame) G.frame.blur(); window.focus(); searchFor(true); return; }
    if ((e.key === 't' || e.key === 'T') && !e.altKey) { stop(e); nextTheme(); return; }
    if ((e.key === 'd' || e.key === 'D') && !e.altKey) { stop(e); if (e.shiftKey) G.forwardD(); else toggleLight(); return; }
    if (e.key === '/') { stop(e); G.frame.blur(); window.focus(); if (find) find.focus(); return; }
    if ((e.key === 'f' || e.key === 'F') && !e.altKey) { stop(e); wide(); return; }
    if ((e.key === 'p' || e.key === 'P') && !e.altKey) { stop(e); go(PICTURES); return; }
    if ((e.key === 'y' || e.key === 'Y') && !e.altKey) { stop(e); go(days ? '#graph' : DAYS); return; }
    if (days && e.key === ' ' && !e.altKey && !e.target.closest?.('button')) { stop(e); if (!e.repeat) days.play(); return; }
    if (e.key === '@' && !e.altKey) { stop(e); if (G.frame) G.frame.blur(); window.focus(); openAsk(); return; }
    if ((e.key === 'l' || e.key === 'L') && !e.altKey) { stop(e); readLegend(); return; }
    if ((e.key === 'i' || e.key === 'I') && !e.altKey && !e.ctrlKey && !e.metaKey) { stop(e); tell({ op: 'inspect' }); return; }
    if (e.target.closest?.('#legend')) return; // its own keys scroll it
    if (e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey && card) {
      stop(e);
      if (G.frame) G.frame.blur();
      window.focus();
      along(e.shiftKey ? 'PageUp' : 'PageDown');
      return;
    }
    if (!e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && (/^(Arrow(Up|Down|Left|Right)|Page(Up|Down))$/.test(e.key) || (days && ENDS.test(e.key))) && card) {
      stop(e);
      if (G.frame) G.frame.blur();
      window.focus();
      along(e.key);
      return;
    }
  }, true);
  win.addEventListener('keyup', e => { if ((e.key === 'u' || e.key === 'U') && hand.holding) { e.stopImmediatePropagation(); hand.untouched(false); } }, true);
  win.addEventListener('mouseup', e => { if (e.button === 3 || e.button === 4) { e.preventDefault(); e.stopImmediatePropagation(); step(e.button === 3 ? 'back' : 'forward', 'mouse'); } }, true);
  win.addEventListener('auxclick', e => { if (e.button === 3 || e.button === 4) e.preventDefault(); }, true);
}

G.show = function (gid) {
  ensureHost();
  G.shown = true; cover(searching());
  place();
  load(gid);
  const rec = G.frames[gid], going = rec?.ready && dress(gid, rec);
  if (going) {
    host.dataset.state = 'loading';
    going.then(() => { if (G.frame === rec.frame && !rec.dead && !rec.dressing) host.dataset.state = 'ready'; });
  }
  requestAnimationFrame(place);
  if (G.ready) {
    room(gid);
    if (gid === 'atlas') G.post({ type: 'graph.control', op: 'shown' }, gid);
  }
};
G.hide = function () {
  if (!host || !G.shown) return;
  pendingSketchPress = null;
  G.shown = false; cover(false);
  // Focus must not stay in a hidden frame, or the next keys would go nowhere visible.
  if (document.activeElement && document.activeElement.tagName === 'IFRAME') { G.frame?.blur(); window.focus(); document.getElementById('main')?.focus({ preventScroll: true }); }
  // Any graph still loading when you leave stops quietly instead of drawing behind another place.
  for (const id of Object.keys(G.frames)) {
    if (!G.frames[id].ready) forget(id);
  }
  for (const id of [...shadows.keys()]) cancelShadow(id);
  if (old || pendingDirty) drop();
};
G.post = function (msg, gid) { const w = G.win(gid); if (!w) return false; w.postMessage(msg, '*'); return true; };
// ---------- the place ----------
/** An arrow goes along the days while nothing is chosen in the graph, else from tie to tie. Home and End are the last day and the first. */
const ENDS = /^(Home|End)$/,
  along = key => (days && (ENDS.test(key) || (!state.about && /^(ArrowUp|ArrowDown|PageUp|PageDown)$/.test(key))) ? days.step(key) : card.stepKey(key));
/** The bar goes, but for an agent's signature, and the graph has all of the window. */
function wide(on) {
  document.body.classList.toggle('graph-wide', on);
  place();
}
export function chooseGraph(gid) {
  if (!GRAPHS[gid]) return;
  store.set('graph.of.' + state.theme, gid);
  const prev = store.get('graphs.recent', []);
  const next = [gid, ...(Array.isArray(prev) ? prev.filter(x => x !== gid && GRAPHS[x]) : [])].slice(0, 4);
  store.set('graphs.recent', next);
  hand.graphChosen();
  if (worn()) wear(null);
}
export function showTrialGraph(gid) {
  if (!GRAPHS[gid] || !G.shown) return;
  G.show(gid);
}
export function recentGraphs() {
  const saved = store.get('graphs.recent', []);
  return Array.isArray(saved) ? saved.filter(id => Boolean(GRAPHS[id])) : [];
}

// The archive changed:
// - When the graph is hidden, drop cached frames immediately so returning opens fresh.
// - While the graph is open, coalesce bursts (at most one update every ~2.4 s while changes keep arriving, plus one at the end).
// - On the Atlas, changes flow into the living iframe in place (same iframe, view, choice, "Only this", drag, and Ctrl+Z stay).
// - On older drawings (or any full redraw), the old frame stays visible until a shadow frame stands at the same view, then swaps softly.
const GRAPH_KINDS = new Set(['note-doc', 'note-file', 'work', 'text', 'annotation', 'manuscript', 'memory', 'discovery']);
const QUIET_MS = 350;
const BURST_INTERVAL = 2400;
const LONG_WAIT = 120000; // an Atlas that has not come by then is asked for again
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let old = false;
let written = null; // whether there is a note of yours: asked when there is nothing else to draw
let quietTimer = 0, burstTimer = 0, lastUpdateAt = 0, updateInFlight = false;
let pendingChanges = [], pendingDirty = false;
const shadows = new Map(); // gid -> shadowRec

function shadowByWin(win) {
  for (const sh of shadows.values()) {
    try { if (!sh.dead && sh.frame.contentWindow === win) return sh; } catch {}
  }
  return null;
}
function cancelShadow(gid) {
  const sh = shadows.get(gid);
  if (!sh) return;
  sh.dead = true;
  shadows.delete(gid);
  try { sh.frame.contentWindow?.stop?.(); } catch {}
  try { sh.frame.src = 'about:blank'; } catch {}
  sh.frame.remove();
}
function drop() {
  old = false;
  written = null;
  atlasPreload = null;
  clearTimeout(quietTimer); quietTimer = 0;
  clearTimeout(burstTimer); burstTimer = 0;
  pendingChanges = []; pendingDirty = false;
  updateInFlight = false;
  for (const id of [...shadows.keys()]) cancelShadow(id);
  Object.keys(G.frames).forEach(forget);
}
function forget(id) {
  if (id === 'atlas') atlasPreload = null;
  cancelShadow(id);
  const rec = G.frames[id];
  if (rec) {
    rec.dead = true;
    const f = rec.frame;
    try { f.contentWindow?.stop?.(); } catch {}
    try { f.src = 'about:blank'; } catch {}
    f.remove();
    delete G.frames[id];
  }
  if (G.gid === id) { G.frame = null; G.gid = null; G.ready = false; }
}
function finishLiveUpdate(count) {
  updateInFlight = false;
  lastUpdateAt = Date.now();
  if (foot && typeof count === 'number' && (count > 0) !== !foot.bare) {
    firstOrLast();
  }
  if (pendingDirty) scheduleChange(null);
}
/** Double-buffered soft swap for drawings that must redraw whole: keeps old frame visible until new stands at the same view. */
function swapFrame(gid) {
  const prev = G.frames[gid];
  if (!prev || prev.dead || !prev.ready) return;
  cancelShadow(gid);
  const g = GRAPHS[gid];
  const snapView = G.api()?.view?.() ?? null;
  const snapAway = Boolean(G.api()?.away?.());
  const f = h('iframe', { class: 'graph-frame', 'data-shadow': '1', 'aria-label': g.name, tabindex: '-1', 'aria-hidden': 'true' });
  const calm = reducedMotion();
  Object.assign(f.style, {
    opacity: '0',
    pointerEvents: 'none',
    transition: calm ? 'none' : 'opacity 220ms ease',
    zIndex: '2',
  });
  const sh = { frame: f, url: g.url(), ready: false, dead: false, at: Date.now(), index: [], gid, snapView, snapAway };
  shadows.set(gid, sh);
  host.append(f);
  f.addEventListener('load', () => { if (!sh.dead && G.frames[gid] === sh) wire(f, sh); });
  f.src = sh.url;
}
async function finishShadow(sh) {
  if (sh.dead || shadows.get(sh.gid) !== sh || !sh.frame.isConnected) return;
  const gid = sh.gid;
  const prev = G.frames[gid];
  if (!G.shown || G.gid !== gid || !prev || prev.dead) {
    cancelShadow(gid);
    return;
  }
  const c = due(gid);
  if (c) {
    sh.wears = pictureOf(c);
    await putOn(sh, c);
    if (sh.dead || shadows.get(gid) !== sh || !sh.frame.isConnected) return;
  }
  sh.ready = true;
  // Re-read the live camera right before swapping so panning/zooming during load is never lost.
  const curView = G.api()?.view?.() ?? sh.snapView;
  const curAway = Boolean(G.api()?.away?.() ?? sh.snapAway);
  const postTo = (msg) => { try { sh.frame.contentWindow?.postMessage(msg, '*'); } catch {} };
  const stage = document.querySelector('.graph-stage')?.getBoundingClientRect();
  const ft = document.querySelector('.gfoot')?.getBoundingClientRect();
  const ftOnStage = Boolean(ft?.height && stage && ft.right > stage.left + 2 && ft.left < stage.right - 2);
  postTo({ type: 'graph.control', op: 'room', right: card ? card.room() : 0, bottom: ftOnStage ? Math.ceil(stage.bottom - ft.top) + 4 : 0, line: ftOnStage ? Math.ceil(ft.right - stage.left) + 4 : 0, night: isNight() });
  if (sh.url !== GRAPHS[gid].url()) {
    postTo({ type: 'graph.control', op: 'late', on: isNight() });
    sh.url = GRAPHS[gid].url();
  }
  if (curView != null) {
    postTo({ type: 'graph.control', op: 'restore', view: curView, away: curAway, size: G.api()?.size?.() ?? null });
  }
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  if (sh.dead || shadows.get(gid) !== sh || !sh.frame.isConnected || G.gid !== gid) {
    cancelShadow(gid);
    return;
  }
  if (state.about || askOpen() || G.api()?.away?.()) {
    cancelShadow(gid);
    old = true;
    updateInFlight = false;
    return;
  }
  shadows.delete(gid);
  delete sh.frame.dataset.shadow;
  G.frames[gid] = sh;
  G.frame = sh.frame;
  G.ready = true;
  wire(sh.frame, sh);
  host.dataset.state = 'ready';
  hand.replayGraph(gid);
  days?.ready();
  sh.frame.style.pointerEvents = '';
  sh.frame.style.opacity = '1';
  const removeOld = () => {
    sh.frame.style.zIndex = '';
    sh.frame.style.transition = '';
    prev.dead = true;
    try { prev.frame.contentWindow?.stop?.(); } catch {}
    try { prev.frame.src = 'about:blank'; } catch {}
    prev.frame.remove();
  };
  if (reducedMotion()) removeOld();
  else setTimeout(removeOld, 240);
  finishLiveUpdate();
}
function flushChange() {
  clearTimeout(quietTimer); quietTimer = 0;
  clearTimeout(burstTimer); burstTimer = 0;
  const open = G.shown && G.gid;
  const changes = pendingChanges;
  pendingChanges = [];
  pendingDirty = false;
  if (!open) {
    drop();
    return;
  }
  const rec = G.frames[open];
  // Drop any parked hidden frames for other drawings so they open fresh later.
  for (const id of Object.keys(G.frames)) {
    if (id !== open) forget(id);
  }
  // Atlas updates in place on the living iframe: view, choice, "Only this", drag, and Ctrl+Z stay intact.
  if (open === 'atlas' && rec && !rec.dead && rec.ready) {
    old = false;
    updateInFlight = true;
    lastUpdateAt = Date.now();
    G.post({ type: 'graph.control', op: 'update', changes: changes.length ? changes : null }, 'atlas');
    days?.again();
    // Safety release if iframe never answers (e.g. hidden mid-update).
    setTimeout(() => { if (updateInFlight && Date.now() - lastUpdateAt >= 8000) finishLiveUpdate(); }, 8500);
    return;
  }
  // The Atlas is still on its way: what it is given then has this news, or takes it in as soon as it stands. Begun anew it would only come later.
  if (open === 'atlas' && rec && !rec.dead && Date.now() - rec.at < LONG_WAIT) {
    old = true;
    return;
  }
  // Older drawings (or a still-loading frame): defer while card/Ask is open or you have zoomed/panned away, else soft double-buffered swap.
  if (state.about || askOpen() || G.api()?.away?.()) {
    old = true;
    return;
  }
  if (rec && !rec.dead && rec.ready) {
    old = false;
    updateInFlight = true;
    lastUpdateAt = Date.now();
    swapFrame(open);
    days?.again();
    firstOrLast();
    return;
  }
  drop();
  G.show(open);
  days?.again();
  firstOrLast();
}
function scheduleChange(changes) {
  if (Array.isArray(changes) && changes.length) {
    if (pendingChanges.length < 200) pendingChanges.push(...changes.slice(0, 200 - pendingChanges.length));
  }
  if (!G.shown || !G.gid) {
    drop();
    return;
  }
  pendingDirty = true;
  if (updateInFlight) return;
  clearTimeout(quietTimer);
  quietTimer = setTimeout(flushChange, QUIET_MS);
  if (!burstTimer) {
    const wait = Math.max(QUIET_MS, BURST_INTERVAL - (Date.now() - lastUpdateAt));
    burstTimer = setTimeout(flushChange, wait);
  }
}
function changed(payload) {
  scheduleChange(payload?.changes || null);
}
/** There is nothing in the archive but, perhaps, notes of yours. */
let foot = null; // of the open graph: { bare, again }
/** The first thing came while you look, or the last one went: the line at the foot goes with it. */
async function firstOrLast() {
  const its = foot, some = !onlyNotes() || (await anyNote(true));
  if (!its || foot !== its || some === null || some === !its.bare) return;
  written = onlyNotes() ? some : null;
  its.again();
}
const anyNote = (fresh = false) => (!fresh && atlasPreload?.graphP
  ? atlasPreload.graphP.then(
      r => ((!r?.stale || r?.skeleton) && r?.data?.nodes?.length > 0
        ? true
        : api('GET', '/api/graph?notesLimit=1').then(g => g.slice.total > 0, () => null)),
      () => api('GET', '/api/graph?notesLimit=1').then(g => g.slice.total > 0, () => null),
    )
  : api('GET', '/api/graph?notesLimit=1').then(g => g.slice.total > 0, () => null)); // null: nobody can say
const onlyNotes = () => !A.works.length && !(A.manuscripts || []).length && !(A.memories || []).length;
heed('archive:changed', changed);
heed('notes:changed', e => {
  if (!e?.words) changed(e);
  if (G.shown) find?.replay?.();
}); // a word mended in a note leaves the graph as you left it
heed('elsewhere', ({ changes, own } = {}) => {
  if (own) return;
  if (changes && !changes.some(c => GRAPH_KINDS.has(c.kind))) return;
  scheduleChange(changes || null);
  if (G.shown) find?.replay?.();
});
heed('rail:layout', () => { if (G.shown) room(); });
heed('graph:foot', () => { if (G.shown) room(); });

let left = null; // how far the days were when another theme came
let pendingRestore = null; // saved camera & selection when returning to Graph via Back/Forward
const shownNow = () => {
  const tg = trialGraph();
  if (tg && GRAPHS[tg]) return tg;
  return GRAPHS[hand.layout.graph] ? hand.layout.graph : currentGraph();
};
/** The card and Find come with the first visit: the rest of this file is wanted as the app opens. */
let parts = null;
export const prepare = () => {
  if (shownNow() === 'atlas' && !G.frames['atlas'] && !atlasPreload && state.route.arg !== 'pictures' && state.route.arg !== 'days') {
    atlasPreload = prefetchAtlas();
  }
  return parts ? null : import('../mind/graph-card.js').then(m => { parts = m; });
};
export function mount(main, route, app) {
  if (shownNow() === 'atlas' && !G.frames['atlas'] && !atlasPreload && state.route.arg !== 'pictures' && state.route.arg !== 'days') {
    atlasPreload = prefetchAtlas();
  }
  const bare = onlyNotes() && !written; // the sky without a bird, the globe without land: it waits for a book
  if (bare) {
    if (written === null) {
      let left = false;
      anyNote().then(yes => { if (left) return; written = !!yes; app.again(); }); // what comes after you left is not true of your next visit
      return { late: true, destroy() { left = true; } };
    }
    written = null; // asked again when you come back
    atlasPreload = null;
  }
  if (state.route.arg === 'pictures' && !bare) {
    G.hide();
    if (pictures) return pictures.picturesPlace(main, { dressed, shown: shownNow, puts, takesOff, fly });
    return late(main, app, picturesHere());
  }
  const past = state.route.arg === 'days' && !bare;
  if (past && !dayByDay) return late(main, app, daysHere());
  const gid = shownNow(), made = due(gid) ? dressed() : null;
  if (gid !== 'atlas') {
    if (!pictures) picturesHere().catch(() => {}); // asked again when they are opened
    if (!dayByDay) daysHere().catch(() => {});
  }
  const rs = route.restored && route.state && typeof route.state === 'object' ? route.state : null;
  if (rs) route.restored = false; // Back applies once. A redraw follows your next choice.
  const which = made
    ? h(
        'button',
        {
          type: 'button',
          class: 'mbt gfoot-which',
          'data-worn': 'true',
          onclick: e => openMenu(e.currentTarget, [{
            label: hand.layout.laid.worn ? 'Step back' : 'Take off',
            act: () => (hand.layout.laid.worn ? hand.stepBack() : takesOff()),
          }]),
        },
        h('span', { class: 'gn' }, made.title),
        h('span', { class: 'gn-by mk-name', 'data-agent': made.maker || made.agent }, agentName(made.maker || made.agent)),
        arrow(),
      )
    : null;
  const more = bare
      ? [h('a', { class: 'mbt main', href: '#library' }, 'Add a book')]
      : [h('a', { class: 'mbt', href: PICTURES }, 'Pictures'), h('a', { class: 'mbt', href: past ? '#graph' : DAYS, 'aria-current': past ? 'page' : null }, 'Days')],
    line = h('div', { class: 'gfoot even' }, which, more),
    stage = h('div', { class: 'graph-stage', role: 'application', 'aria-label': 'Graph', tabindex: '-1' }, line); // application: a screen reader hands the arrows over
  const page = h('div', { class: 'page mind graph' + (past ? ' past' : '') + (bare ? ' bare' : '') }, stage, past ? null : h('h1', { class: 'sr-only' }, 'Graph'));
  main.append(page);
  if (gid !== 'atlas' || made) all().catch(() => {}); // an agent may be asked to put one of them on
  card = parts.graphCard(stage, tell, {
    openNode,
    canLocal: () => G.gid === 'atlas',
    index: () => (G.gid && G.frames[G.gid] && G.frames[G.gid].index) || [],
    onCloseFocus: () => graphRest()?.focus({ preventScroll: true }),
    onSide: () => room(),
  });
  find = bare ? null : parts.graphFind(line, tell);
  let tall = 0; // the line is higher in a large window, and in some themes
  const grown = new ResizeObserver(() => line.offsetHeight !== tall && ((tall = line.offsetHeight), room()));
  grown.observe(line);
  const onStageResize = () => { if (G.shown) room(); };
  window.addEventListener('resize', onStageResize);
  foot = { bare, again: app.again };
  onKey(['f', 'F'], () => wide());
  onKey(['l', 'L'], () => readLegend());
  if (!bare) {
    onKey(['p', 'P'], () => go(PICTURES));
    onKey(['y', 'Y'], () => go(past ? '#graph' : DAYS));
  }
  if (past) {
    days = dayByDay.graphDays({ graph: speaks, show: id => tell({ op: 'go', id }), letGo: closeGraphSelection, chosen: () => state.about?.ref, drop: putDown, from: state.route.query.get('d'), left: rs?.day ?? left });
    left = null;
    page.append(days.el);
    onKey([' '], () => days.play());
  }
  const sameGraph = !rs?.gid || rs.gid === gid;
  pendingRestore = rs && sameGraph && (rs.view != null || rs.selected || rs.flashId) ? { gid, view: rs.view ?? null, away: Boolean(rs.away), size: rs.size || null, selected: rs.selected || null, flashId: rs.flashId || null } : null;
  G.show(gid);
  if (G.ready) {
    if (!(G.frames[gid]?.index || []).length) tell({ op: 'index' });
    if (pendingRestore && pendingRestore.gid === gid) {
      const r0 = pendingRestore;
      pendingRestore = null;
      requestAnimationFrame(() => { if (G.shown && G.gid === gid) tell({ op: 'restore', view: r0.view, away: r0.away, size: r0.size || null, selected: r0.selected, flashId: r0.flashId }); });
    }
  }
  const slash = slashTo(() => find);
  let { theme, light } = state;
  const PAN = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, -0.12], ArrowDown: [0, 0.12] };
  return {
    focus: () => graphRest(),
    snapshot() {
      if (pendingOpenSnap) {
        const snap = pendingOpenSnap;
        pendingOpenSnap = null;
        return { state: snap };
      }
      const api = G.ready ? G.api() : null;
      return { state: { gid, view: api?.view?.() ?? null, away: Boolean(api?.away?.()), size: api?.size?.() ?? null, selected: state.about?.ref || null, day: days ? days.now() : null } };
    },
    /** Day or night comes to the graph you are looking at: what you chose and the whole window stay. */
    again() {
      if (state.theme !== theme || state.light === light || shownNow() !== gid) return false;
      light = state.light;
      G.show(gid);
      return true;
    },
    key(e) {
      if (slash(e)) return true;
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.closest?.('.mind-menu, .menu-list, #finder, .dlg, #hand'))) return false;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'z' && shownNow() === 'atlas') {
        tell({ op: e.shiftKey ? 'redo' : 'undo' });
        return true;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return false;
      if (e.shiftKey && PAN[e.key]) { const [dx, dy] = PAN[e.key]; tell({ op: 'pan', dx, dy }); return true; }
      if (e.key === '+') { tell({ op: 'nearer' }); return true; }
      if (e.key === '=') { tell({ op: 'nearer' }); return true; }
      if (e.key === '-') { tell({ op: 'further' }); return true; }
      if (e.key === '0') { tell({ op: 'whole' }); return true; }
      if (e.key === 'i' || e.key === 'I') { tell({ op: 'inspect' }); return true; }
      if (!e.shiftKey && (/^(Arrow(Up|Down|Left|Right)|Page(Up|Down))$/.test(e.key) || (days && ENDS.test(e.key)))) {
        if (t && t.closest?.('#head')) return false;
        return along(e.key);
      }
      return false;
    },
    destroy() {
      grown.disconnect();
      window.removeEventListener('resize', onStageResize);
      line.remove();
      if (orphansOn) { orphansOn = false; emit('graph:orphans', { on: false }); }
      tell({ op: 'clear' });
      left = days && state.theme !== theme ? days.now() : null;
      days?.destroy();
      card = find = days = foot = null;
      wide(false);
      if (state.route.surface === 'graph') return; // drawn again in place, the graph goes on
      if (legendOpen()) readLegend(false);
      G.hide();
    },
  };
}

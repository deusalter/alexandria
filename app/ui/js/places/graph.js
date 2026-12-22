/* Graph: the frame that holds a graph, kept alive between visits, and the menus above it.
   The five graphs are pages of their own in ui/graphs, shown with ?embed=1&hosted=1 (none of their own
   chrome) and spoken to by postMessage:
     { type:'graph.direct', list } → { type:'graph.directed', ok, applied, refused:[{index, verb, reason}] }
     { type:'graph.control', op:'revert'|'untouched'|'stepBack'|'legend', on } → { type:'graph.controlled', op, ok }
   A graph's frame is made the first time it is shown and kept after that, hidden, so coming back is instant. */
import { askOpen, closeAsk, openAsk } from '../ask.js';
import { A, AGENTS, agentName, isChapter, provLabel } from '../archive.js';
import { on } from '../bus.js';
import { h } from '../dom.js';
import { goTo, goToOpen } from '../goto.js';
import { graphLooks } from '../graph-looks.js';
import { hand } from '../hand.js';
import { toggleKeys } from '../keys.js';
import { toast, where } from '../pieces.js';
import { PLACES, back, go, hrefFor, openTarget, redraw } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { currentTheme, nextTheme, toggleLight } from '../themes.js';

const isNight = () => document.documentElement.dataset.light === 'night';
const graph = (id, name, more) => Object.assign({ id, name, embed: true, url: () => `graphs/${id}/index.html?embed=1&hosted=1` }, more);
// compose asks the graph's own composer (same origin) for an agent's request, so every directive is one the
// graph accepts. refusal is one the graph itself refuses, so the refusal is in the graph's own words.
export const GRAPHS = {
  celestial: graph('celestial', 'Uranographia', {
    compose: (G, a) => G.plan(a, 'light'),
    refusal: { verb: 'ink', target: null, params: { condition: 'night', stars: 'violet' } },
    reasons: { claude: 'Its subject lifted; the rest recede.', codex: 'A chart plate, echoes weighted.', antigravity: 'A violet night; stars to match.' } }),
  cloisonne: graph('cloisonne', 'Cloisonné', {
    compose: (G, a) => { const r = G.requests(a); return (r.find(x => x.id === 'light') || r[0]).directives; },
    refusal: { verb: 'promote', params: { scale: 1.6 } }, refusalTarget: true,
    reasons: { claude: 'An evening lantern behind it.', codex: 'Noon light, the panes counted.', antigravity: 'A night lantern, and its panes larger.' } }),
  murmuration: graph('murmuration', 'Murmuration', {
    compose: (G, a) => G.compose(a, 'light'),
    refusal: { verb: 'stream', target: { from: 'Shipwreck', to: 'Signal' }, params: {} },
    reasons: { claude: 'Late dusk; one flock gilded.', codex: 'A clear sky; the flock counted.', antigravity: 'Blue hour, weather, and a stream.' } }),
  pixelfield: graph('pixelfield', 'Pixelfield', {
    compose: (G, a) => G.plan(a, 'isolate'),
    refusal: { verb: 'ink', target: null, params: { ink: 'gold' } },
    reasons: { claude: 'The rest thinned; the motif framed.', codex: 'Its three bridges, framed and counted.', antigravity: 'Gathered, masked, and inked in gold.' } }),
  planet: graph('planet', 'Planet', {
    agentKey: { claude: 'claude-code' },
    compose: (G, a) => G.compose('present', a),
    refusal: { verb: 'raise', params: { by: 1.5 } }, refusalTarget: true, refusalNative: true,
    reasons: { claude: 'Evening sun; its range named.', codex: 'Noon, graticule, measured names.', antigravity: 'From orbit, and the range raised.' } }),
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
  attachTurnStop(win);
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
// ---------- selection card for graphs that report clicks via postMessage ----------
let selEl = null;
function openTargetFor(id) {
  if (!id) return null;
  const t = A.typeOf(id), it = A.get(id);
  if (isChapter(id) || t === 'block' || t === 'footnote' || t === 'passage') return { hash: hrefFor(id), label: 'Open in Reader' }; // its words may not be here yet
  if (!t || !it) return null;
  if (t === 'work') return { hash: openTarget(id), label: 'Open in Reader' };
  if (t === 'annotation') return { hash: '#human-memory/notes/' + it.workId, label: 'Open in Your memory', altHash: it.textId ? '#reader/' + it.textId + '?at=' + id : null };
  if (t === 'memory') return { hash: '#human-memory/' + id, label: 'Open in Your memory' };
  if (t === 'manuscript' || t === 'chapter') return { hash: hrefFor(id), label: 'Open in Studio' };
  if (t === 'character') {
    const ms = A.manuscripts.find(m => (m.characters || []).some(c => c.id === id));
    return ms ? { hash: openTarget(ms.id), label: 'Open in Studio' } : null;
  }
  if (['understanding', 'interpretation', 'hypothesis', 'research'].includes(t)) return { hash: hrefFor(id), label: 'Open in Agents’ memory' };
  if (t === 'discovery') return { hash: hrefFor(id), label: 'Open in Discoveries' };
  if (t === 'summons') { const hash = hrefFor(id); return hash && { hash, label: hash.startsWith('#studio') ? 'Open in Studio' : 'Open in Reader' }; }
  return null;
}
function renderSelection(node) {

  if (!selEl) return;
  selEl.innerHTML = '';
  if (!node) { selEl.hidden = true; return; }
  const target = openTargetFor(node.ref || node.id);
  const kindRaw = String(node.kind || '').trim().toLowerCase();
  const kindName = { work: 'book', author: 'author', passage: 'passage', note: 'note', memory: 'memory', scene: 'chapter', character: 'character', motif: 'motif', hypothesis: 'hypothesis', discovery: 'discovery' }[kindRaw] || node.kind || '';
  const provRaw = String(node.provenance || '').trim();
  const prov = provRaw ? provLabel(provRaw.toLowerCase()) : '';
  const seenMeta = new Set();
  const meta = [kindName, prov, node.year != null ? String(node.year) : '', node.cluster].reduce((acc, v) => {
    const s = String(v || '').trim();
    if (!s) return acc;
    const key = s.toLowerCase();
    if (seenMeta.has(key)) return acc;
    seenMeta.add(key);
    acc.push(s);
    return acc;
  }, []).join(' · ');
  const sub = node.held
    ? (node.degree ? node.degree + ' threads' : '')
    : 'Only named — no text behind this label.';
  selEl.append(...[
    h('div', { class: 'gs-top' },
      h('div', { class: 'gs-meta label' }, meta),
      h('button', { type: 'button', class: 'gs-close', 'aria-label': 'Close selection', title: 'Close (Esc)', onclick: () => renderSelection(null) }, '×')),
    h('div', { class: 'gs-title' }, node.title || node.id),
    sub ? h('div', { class: 'gs-sub label' }, sub) : null,
    target ? h('div', { class: 'gs-act' },
      h('button', { type: 'button', class: 'gs-open', onclick: () => { renderSelection(null); go(target.hash); } }, target.label + ' →'),
      target.altHash ? h('button', { type: 'button', class: 'gs-alt', onclick: () => { renderSelection(null); go(target.altHash); } }, 'In book →') : null) : null,
  ].filter(Boolean));
  selEl.hidden = false;
}
export const closeGraphSelection = () => {
  if (selEl && !selEl.hidden) { renderSelection(null); return true; }
  return false;
};
window.addEventListener('message', ev => {
  const m = ev.data || {};
  if (!G.shown || ev.source !== G.win()) return;
  if (m.type === 'graph.select') renderSelection(m.node);
  else if (m.type === 'graph.open') {
    const target = openTargetFor(m.id);
    if (target) { renderSelection(null); go(target.hash); }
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
      if (closeGraphMenus()) { stop(e); return; }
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
  turns.stop();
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
G.compose = function (agent) {
  const g = G.spec(), api = G.api();
  if (!g || !g.embed || !api || !G.ready) return null;
  try { const list = g.compose(api, (g.agentKey && g.agentKey[agent]) || agent); return Array.isArray(list) && list.length ? list : null; } catch (e) { console.warn('[graph] compose failed', e); return null; }
};

// ---------- "Let them take turns" & Commission control (standalone graphs only) ----------
const stillness = matchMedia('(prefers-reduced-motion: reduce)');
const reducedMotion = () => stillness.matches;

let turnTimer = null;
const turns = {
  active: false,
  intervalMs: 25000,
  agentIndex: 0,
  startedAt: 0,
  _seq: 0,
  start() {
    if (reducedMotion()) {
      toast('Reduced motion is on: automatic turns stay off.');
      syncTurnsUI();
      return false;
    }
    const g = G.spec();
    if (!G.shown || !g || !g.embed) return false;
    if (!G.ready) {
      toast(g.name + ' is still drawing.');
      return false;
    }
    if (turns.active) return true;
    turns.active = true;
    turns.startedAt = performance.now();
    turns._seq++;
    syncTurnsUI();
    commissionMenu(false);
    clearTimeout(turnTimer);
    turnTimer = setTimeout(runTurn, 300);
    return true;
  },
  stop() {
    clearTimeout(turnTimer);
    turnTimer = null;
    const was = turns.active;
    turns.active = false;
    syncTurnsUI();
    return was;
  },
  toggle() {
    return turns.active ? (turns.stop(), false) : turns.start();
  },
};

function runTurn() {
  turnTimer = null;
  if (!turns.active) return;
  const g = G.spec();
  if (!G.shown || !g || !g.embed || reducedMotion()) { turns.stop(); return; }
  if (!G.ready) { turnTimer = setTimeout(runTurn, 400); return; }
  const agent = AGENTS[turns.agentIndex % AGENTS.length];
  turns.agentIndex = (turns.agentIndex + 1) % AGENTS.length;
  const imp = graphLooks.improvise(G.gid, agent, G.api());
  if (imp) hand.applyGraphTurn(agent, G.gid, imp);
  if (turns.active) {
    const wait = Math.max(200, Number(turns.intervalMs) || 25000);
    turnTimer = setTimeout(runTurn, wait);
  }
}

function attachTurnStop(win) {
  let lastPt = null, seenSeq = -1;
  const pastGrace = () => performance.now() - turns.startedAt >= 1200;
  const stopOnInput = () => { if (turns.active && pastGrace()) turns.stop(); };
  win.addEventListener('keydown', stopOnInput, true);
  win.addEventListener('pointerdown', stopOnInput, true);
  win.addEventListener('pointermove', e => {
    if (!turns.active || !pastGrace()) { lastPt = null; return; }
    if (seenSeq !== turns._seq || !lastPt) { seenSeq = turns._seq; lastPt = { x: e.clientX, y: e.clientY }; return; }
    if (Math.hypot(e.clientX - lastPt.x, e.clientY - lastPt.y) > 6) { lastPt = null; turns.stop(); }
  }, true);
}
attachTurnStop(window);
stillness.addEventListener('change', e => { if (e.matches && turns.active) turns.stop(); syncTurnsUI(); });

function syncTurnsUI() {
  const btn = document.getElementById('commission-btn');
  if (btn) {
    btn.classList.toggle('turns-on', turns.active);
    let dot = btn.querySelector('.cm-dot');
    if (turns.active && !dot) {
      dot = h('span', { class: 'cm-dot', 'aria-hidden': 'true' });
      btn.prepend(dot);
    } else if (!turns.active && dot) {
      dot.remove();
    }
  }
  const tb = document.querySelector('#commission-menu .cm-turns-btn');
  if (tb) {
    const rm = reducedMotion();
    tb.disabled = rm;
    tb.setAttribute('aria-pressed', turns.active ? 'true' : 'false');
    const st = tb.querySelector('.cm-turns-state');
    if (st) st.textContent = rm ? 'Off (reduced motion)' : (turns.active ? 'On' : 'Off');
  }
}

let cmAgent = 'claude';
function applyCommission(agent, look, isImprov) {
  turns.stop();
  const g = G.spec();
  if (!g || !g.embed) return;
  if (!G.ready) { toast(g.name + ' is still drawing.'); return; }
  const chosen = isImprov
    ? graphLooks.improvise(G.gid, agent, G.api())
    : graphLooks.resolveLook(look, G.api());
  if (!chosen || !Array.isArray(chosen.list) || !chosen.list.length) return;
  hand.direct([{
    agent: agent === 'claude' ? 'claude-code' : agent,
    verb: 'graph.direct',
    target: { graph: G.gid },
    params: { list: chosen.list, lookName: chosen.name, improvised: !!isImprov },
    reason: chosen.reason,
  }]);
  commissionMenu(false);
}

function renderCommissionLooks(menu) {
  const box = menu.querySelector('.cm-looks');
  if (!box) return;
  box.innerHTML = '';
  const gid = G.gid || currentGraph();
  const looks = graphLooks.forAgent(gid, cmAgent);
  looks.forEach(look => {
    box.append(h('button', {
      type: 'button',
      class: 'cm-look',
      onclick: () => applyCommission(cmAgent, look, false),
    }, look.name));
  });
  box.append(h('button', {
    type: 'button',
    class: 'cm-improv',
    'data-agent': cmAgent,
    onclick: () => applyCommission(cmAgent, null, true),
  }, 'Improvise'));
}

export function commissionMenu(show) {
  const m = document.getElementById('commission-menu');
  const btn = document.getElementById('commission-btn');
  if (!m) return;
  show = show == null ? m.hidden : !!show;
  if (show) {
    graphMenu(false);
    m.innerHTML = '';
    const agentsRow = h('div', { class: 'cm-agents', role: 'tablist', 'aria-label': 'Agents' },
      AGENTS.map(a => h('button', {
        type: 'button',
        class: 'cm-agent mk-name' + (a === cmAgent ? ' on' : ''),
        'data-agent': a,
        role: 'tab',
        'aria-selected': a === cmAgent ? 'true' : 'false',
        onclick: e => {
          e.stopPropagation();
          cmAgent = a;
          m.querySelectorAll('.cm-agent').forEach(b => {
            const on = b.dataset.agent === cmAgent;
            b.classList.toggle('on', on);
            b.setAttribute('aria-selected', on ? 'true' : 'false');
          });
          renderCommissionLooks(m);
        },
      }, agentName(a))));
    const looksBox = h('div', { class: 'cm-looks' });
    const rm = reducedMotion();
    const turnsRow = h('div', { class: 'cm-turns-row' },
      h('button', {
        type: 'button',
        class: 'cm-turns-btn',
        disabled: rm,
        'aria-pressed': turns.active ? 'true' : 'false',
        onclick: e => { e.stopPropagation(); turns.toggle(); },
      }, h('span', null, 'Let them take turns'), h('span', { class: 'cm-turns-state' }, rm ? 'Off (reduced motion)' : (turns.active ? 'On' : 'Off'))));
    m.append(agentsRow, looksBox, turnsRow);
    renderCommissionLooks(m);
    m.hidden = false;
    if (btn) btn.setAttribute('aria-expanded', 'true');
    requestAnimationFrame(() => {
      const first = m.querySelector('.cm-look') || m.querySelector('.cm-agent.on');
      if (first) first.focus({ preventScroll: true });
    });
  } else {
    m.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }
}

function commissionMenuKeys(e) {
  const m = e.currentTarget;
  if (e.key === 'Escape') {
    e.preventDefault(); e.stopPropagation();
    commissionMenu(false);
    const b = document.getElementById('commission-btn'); if (b) b.focus();
    return;
  }
  const cur = document.activeElement;
  const tabs = [...m.querySelectorAll('.cm-agent')];
  const items = [...m.querySelectorAll('.cm-look, .cm-improv, .cm-turns-btn:not([disabled])')];
  if (tabs.includes(cur)) {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault(); e.stopPropagation();
      const i = tabs.indexOf(cur);
      const j = (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
      tabs[j].click();
      tabs[j].focus();
    } else if (e.key === 'ArrowDown' && items.length) {
      e.preventDefault(); e.stopPropagation();
      items[0].focus();
    }
    return;
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!items.length) return;
    e.preventDefault(); e.stopPropagation();
    const i = items.indexOf(cur);
    if (e.key === 'ArrowUp' && i === 0) {
      const activeTab = m.querySelector('.cm-agent.on') || tabs[0];
      if (activeTab) activeTab.focus();
      return;
    }
    const j = i < 0 ? 0 : Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    items[j].focus();
  }
}

/** Closes whichever menu is open above the graph, giving the focus back to its button. True if one was. */
export function closeGraphMenus() {
  for (const [menu, button, close] of [['#commission-menu', '#commission-btn', commissionMenu], ['#graph-menu', '.graph-btn', graphMenu]]) {
    const m = document.querySelector(menu);
    if (!m || m.hidden) continue;
    close(false);
    document.querySelector(button).focus();
    return true;
  }
  return false;
}

// ---------- the place ----------
function graphMenu(show) {
  const m = document.getElementById('graph-menu'), btn = document.querySelector('.graph-btn');
  if (!m) return;
  show = show == null ? m.hidden : !!show;
  if (show) {
    commissionMenu(false);
    const cur = G.gid || currentGraph(), own = currentTheme().graph;
    m.replaceChildren(...Object.values(GRAPHS).map(g => h('button', {
      type: 'button', class: 'theme-opt graph-opt' + (g.id === cur ? ' on' : ''), 'data-id': g.id,
      role: 'menuitemradio', 'aria-checked': g.id === cur ? 'true' : 'false',
      onclick: () => { graphMenu(false); turns.stop(); store.set('graph.' + state.theme, g.id); redraw({ keepScroll: false }); },
    }, h('span', { class: 'tn' }, g.name, g.id === own ? h('small', null, ' default') : null))));
    requestAnimationFrame(() => (m.querySelector('.graph-opt.on') || m.querySelector('.graph-opt')).focus({ preventScroll: true }));
  }
  m.hidden = !show;
  btn.setAttribute('aria-expanded', show ? 'true' : 'false');
}
document.addEventListener('click', e => {
  if (!e.target.closest('.graph-switch')) graphMenu(false);
  if (!e.target.closest('.commission-switch')) commissionMenu(false);
});

// The archive changed: the frames kept from before show the old one, so they go, and the open one is drawn again.
on('archive:changed', () => {
  const open = G.shown && G.gid;
  for (const id of Object.keys(G.frames)) { G.frames[id].frame.remove(); delete G.frames[id]; hand.graphLeft(id); }
  G.frame = null; G.gid = null; G.ready = false;
  if (open) G.show(open);
});

export function mount(main) {
  const arranged = hand.layout.graph;
  const gid = GRAPHS[arranged] ? arranged : currentGraph();
  const sw = h('div', { class: 'graph-switch' },
    h('button', { type: 'button', class: 'graph-btn', 'aria-haspopup': 'true', 'aria-expanded': 'false', onclick: e => { e.stopPropagation(); graphMenu(); } }, h('span', { class: 'gn' }, GRAPHS[gid].name), ' ▾'),
    h('div', { id: 'graph-menu', class: 'menu', role: 'menu', hidden: true, onkeydown: e => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault(); e.stopPropagation();
      const o = [...e.currentTarget.querySelectorAll('.graph-opt')], i = o.indexOf(document.activeElement);
      o[Math.max(0, Math.min(o.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))].focus();
    } }));
  const cm = h('div', { class: 'commission-switch' },
    h('button', { class: 'commission-btn' + (turns.active ? ' turns-on' : ''), id: 'commission-btn', type: 'button', 'aria-haspopup': 'true', 'aria-expanded': 'false',
      title: 'Commission an agent to arrange this graph', onclick: e => { e.stopPropagation(); commissionMenu(); } },
    turns.active ? h('span', { class: 'cm-dot', 'aria-hidden': 'true' }) : null, 'Commission ▾'),
    h('div', { id: 'commission-menu', class: 'menu', role: 'dialog', 'aria-label': 'Commission an agent', hidden: true, onkeydown: commissionMenuKeys }));
  // The hand's stamp stands in this row while the Graph is open, not over the graph.
  const stamp = document.getElementById('stamp');
  selEl = h('aside', { class: 'graph-sel', hidden: true, 'aria-live': 'polite' });
  main.append(h('div', { class: 'page graph' },
    h('div', { class: 'graph-bar' }, where('graph'), sw, cm, stamp),
    h('div', { class: 'graph-stage' }, selEl)));
  G.show(gid);
  return {
    destroy() {
      renderSelection(null); selEl = null;
      document.body.append(stamp);
      if (state.route.surface !== 'graph') G.hide(); // drawn again in place, the graph and the agents' turns go on
    },
  };
}

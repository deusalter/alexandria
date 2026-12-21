import { AGENTS, GRAPHS } from './looks.js';

const AGENTS_BY_ID = new Map(AGENTS.map((a) => [a.id, a]));
const GRAPHS_BY_ID = new Map(GRAPHS.map((g) => [g.id, g]));

const els = {
  tabs: document.getElementById('graph-tabs'),
  stage: document.getElementById('stage'),
  veilLabel: document.getElementById('stage-veil-label'),
  signedMark: document.getElementById('signed-mark'),
  btnCompare: document.getElementById('btn-compare'),
  btnStepBack: document.getElementById('btn-step-back'),
  railTitle: document.getElementById('rail-title'),
  btnUntouched: document.getElementById('btn-untouched'),
  railAgents: document.getElementById('rail-agents'),
  btnAllGraphs: document.getElementById('btn-all-graphs'),
  plates: document.getElementById('plates'),
  platesList: document.getElementById('plates-list'),
};

const state = {
  graphId: GRAPHS[0] ? GRAPHS[0].id : 'celestial',
  iframe: null,
  iframeToken: 0,
  ready: false,
  comparing: false,
  history: [], // [{ look, applied: number|null, refused: Array, status: 'pending'|'applied'|'refused' }]
  opSeq: 0,
};

let readyWaiters = [];
let controlWaiters = [];
let directQueue = [];

function prefersReducedMotion() {
  return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isTypingTarget(target) {
  if (!target) return false;
  if (target.isContentEditable) return true;
  return /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
}

function normalizeAgentId(raw) {
  if (!raw) return AGENTS[0] ? AGENTS[0].id : 'claude';
  const s = String(raw).toLowerCase();
  if (s === 'claude-code' || s === 'claude') return 'claude';
  if (s === 'codex') return 'codex';
  if (s === 'antigravity' || s === 'ag') return 'antigravity';
  return AGENTS_BY_ID.has(s) ? s : (AGENTS[0] ? AGENTS[0].id : 'claude');
}

function currentGraph() {
  return GRAPHS_BY_ID.get(state.graphId) || GRAPHS[0];
}

function currentEntry() {
  return state.history.length > 0 ? state.history[state.history.length - 1] : null;
}

function findLookInGraph(graph, lookId) {
  if (!graph || !lookId) return null;
  return graph.looks.find((l) => l.id === lookId) || null;
}

function findLookAnywhere(lookId) {
  const cur = currentGraph();
  const inCur = findLookInGraph(cur, lookId);
  if (inCur) return { graph: cur, look: inCur };
  for (const g of GRAPHS) {
    const found = findLookInGraph(g, lookId);
    if (found) return { graph: g, look: found };
  }
  return null;
}

function postToFrame(msg) {
  if (!state.iframe) return false;
  try {
    const win = state.iframe.contentWindow;
    if (!win) return false;
    win.postMessage(msg, '*');
    return true;
  } catch (_) {
    return false;
  }
}

function flushWaiters() {
  for (const w of controlWaiters) {
    clearTimeout(w.timer);
    w.resolve({ op: w.op, ok: false, aborted: true });
  }
  controlWaiters = [];

  for (const w of directQueue) {
    clearTimeout(w.timer);
    w.resolve({ ok: false, applied: 0, refused: [], aborted: true });
  }
  directQueue = [];

  for (const w of readyWaiters) {
    w.resolve(false);
  }
  readyWaiters = [];
}

function waitForReady(token) {
  if (state.ready && token === state.iframeToken) return Promise.resolve(true);
  return new Promise((resolve) => {
    readyWaiters.push({ token, resolve });
  });
}

function resolveReadyWaiters(token, ok) {
  const remaining = [];
  for (const w of readyWaiters) {
    if (w.token === token) w.resolve(ok);
    else remaining.push(w);
  }
  readyWaiters = remaining;
}

function sendControlAndWait(op, extra = {}, timeoutMs = 600) {
  const token = state.iframeToken;
  if (!state.iframe || !state.ready) {
    return Promise.resolve({ op, ok: false });
  }
  return new Promise((resolve) => {
    const waiter = { op, token, resolve, timer: null };
    waiter.timer = setTimeout(() => {
      const idx = controlWaiters.indexOf(waiter);
      if (idx >= 0) controlWaiters.splice(idx, 1);
      resolve({ op, ok: true, timedOut: true });
    }, timeoutMs);
    controlWaiters.push(waiter);
    const sent = postToFrame({ type: 'graph.control', op, ...extra });
    if (!sent) {
      clearTimeout(waiter.timer);
      const idx = controlWaiters.indexOf(waiter);
      if (idx >= 0) controlWaiters.splice(idx, 1);
      resolve({ op, ok: false });
    }
  });
}

function sendDirectForEntry(entry, directives, seq, token) {
  return new Promise((resolve) => {
    if (seq !== state.opSeq || token !== state.iframeToken || !state.iframe) {
      resolve({ ok: false, applied: 0, refused: [], superseded: true });
      return;
    }
    const waiter = { token, seq, entry, resolve, timer: null };
    waiter.timer = setTimeout(() => {
      const idx = directQueue.indexOf(waiter);
      if (idx >= 0) directQueue.splice(idx, 1);
      resolve({ ok: false, applied: 0, refused: [], timedOut: true });
    }, 15000);
    directQueue.push(waiter);
    const sent = postToFrame({ type: 'graph.direct', list: directives });
    if (!sent) {
      clearTimeout(waiter.timer);
      const idx = directQueue.indexOf(waiter);
      if (idx >= 0) directQueue.splice(idx, 1);
      resolve({ ok: false, applied: 0, refused: [] });
    }
  });
}

function syncUrlQuery() {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('graph', state.graphId);
    const top = currentEntry();
    if (top && top.look && top.look.id && top.look.id !== '__raw__') {
      url.searchParams.set('look', top.look.id);
    } else {
      url.searchParams.delete('look');
    }
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  } catch (_) {
    // Ignore on non-HTTP origins
  }
}

/* ---------- Rendering ---------- */

function renderTabs() {
  els.tabs.innerHTML = '';
  GRAPHS.forEach((graph, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'graph-tab';
    btn.role = 'tab';
    btn.dataset.graph = graph.id;
    btn.id = `tab-${graph.id}`;
    btn.setAttribute('aria-selected', graph.id === state.graphId ? 'true' : 'false');
    btn.tabIndex = graph.id === state.graphId ? 0 : -1;
    btn.textContent = graph.name;
    btn.addEventListener('click', () => {
      if (graph.id !== state.graphId) selectGraph(graph.id);
    });
    btn.addEventListener('keydown', (e) => {
      let nextIdx = -1;
      if (e.key === 'ArrowRight') nextIdx = (index + 1) % GRAPHS.length;
      else if (e.key === 'ArrowLeft') nextIdx = (index - 1 + GRAPHS.length) % GRAPHS.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = GRAPHS.length - 1;
      if (nextIdx < 0) return;
      e.preventDefault();
      const targetGraph = GRAPHS[nextIdx];
      selectGraph(targetGraph.id);
      const nextBtn = els.tabs.querySelector(`[data-graph="${targetGraph.id}"]`);
      if (nextBtn) nextBtn.focus();
    });
    els.tabs.appendChild(btn);
  });
}

function updateTabs() {
  els.tabs.querySelectorAll('.graph-tab').forEach((btn) => {
    const active = btn.dataset.graph === state.graphId;
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    btn.tabIndex = active ? 0 : -1;
  });
}

function renderRail() {
  const graph = currentGraph();
  els.railTitle.textContent = graph.name;
  els.railAgents.innerHTML = '';

  const activeEntry = currentEntry();
  const activeLookId = activeEntry && activeEntry.look ? activeEntry.look.id : null;

  for (const agent of AGENTS) {
    const looks = graph.looks.filter((l) => l.agent === agent.id);
    const section = document.createElement('section');
    section.className = 'agent-group';
    section.style.setProperty('--agent-color', agent.color);
    section.setAttribute('aria-label', agent.name);

    const head = document.createElement('div');
    head.className = 'agent-head';

    const swatch = document.createElement('span');
    swatch.className = 'agent-swatch';
    swatch.setAttribute('aria-hidden', 'true');

    const name = document.createElement('span');
    name.className = 'agent-name';
    name.textContent = agent.name;

    const mark = document.createElement('span');
    mark.className = 'agent-mark';
    mark.textContent = agent.mark;

    head.append(swatch, name, mark);
    section.appendChild(head);

    const list = document.createElement('ul');
    list.className = 'look-list';

    for (const look of looks) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'look-btn';
      btn.dataset.look = look.id;
      btn.dataset.agent = agent.id;
      const isActive = activeLookId === look.id;
      if (isActive) btn.classList.add('is-active');
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');

      const label = document.createElement('span');
      label.className = 'look-label';
      label.textContent = look.name;

      const arrow = document.createElement('span');
      arrow.className = 'look-arrow';
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '→';

      btn.append(label, arrow);
      btn.addEventListener('click', () => {
        applyLook(look);
      });
      li.appendChild(btn);
      list.appendChild(li);
    }

    section.appendChild(list);
    els.railAgents.appendChild(section);
  }

  updateRailActiveState();
}

function updateRailActiveState() {
  const activeEntry = currentEntry();
  const activeLookId = activeEntry && activeEntry.look ? activeEntry.look.id : null;
  const isUntouched = !activeEntry;

  els.btnUntouched.classList.toggle('is-active', isUntouched);
  els.btnUntouched.setAttribute('aria-pressed', isUntouched ? 'true' : 'false');

  els.railAgents.querySelectorAll('.look-btn').forEach((btn) => {
    const on = btn.dataset.look === activeLookId;
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

function updateColophon() {
  const entry = currentEntry();
  const arranged = !!entry;

  els.signedMark.innerHTML = '';

  if (state.comparing && arranged) {
    const status = document.createElement('span');
    status.className = 'mark-status is-comparing';
    status.textContent = 'Untouched';
    els.signedMark.appendChild(status);
  } else if (!arranged) {
    const status = document.createElement('span');
    status.className = 'mark-status';
    status.textContent = 'Untouched';
    els.signedMark.appendChild(status);
  } else {
    const agent = AGENTS_BY_ID.get(entry.look.agent) || AGENTS[0];
    const swatch = document.createElement('span');
    swatch.className = 'mark-swatch';
    swatch.style.setProperty('--agent-color', agent ? agent.color : 'var(--ink)');
    swatch.setAttribute('aria-hidden', 'true');

    const by = document.createElement('span');
    by.className = 'mark-by';
    by.textContent = `Arranged by ${agent ? agent.name : entry.look.agent}`;

    const sep = document.createElement('span');
    sep.className = 'mark-sep';
    sep.setAttribute('aria-hidden', 'true');
    sep.textContent = '·';

    const lookName = document.createElement('em');
    lookName.className = 'mark-look';
    lookName.textContent = entry.look.name;

    els.signedMark.append(swatch, by, sep, lookName);

    if (Array.isArray(entry.refused) && entry.refused.length > 0) {
      const ref = document.createElement('span');
      ref.className = 'mark-refusal';
      const appliedCount = typeof entry.applied === 'number' ? entry.applied : 0;
      ref.textContent = `${appliedCount} applied, ${entry.refused.length} refused`;
      const reasons = entry.refused.map((r) => r && r.reason).filter(Boolean);
      if (reasons.length > 0) ref.title = reasons.join(' · ');
      els.signedMark.appendChild(ref);
    }
  }

  els.btnCompare.disabled = !arranged || !state.ready;
  els.btnCompare.classList.toggle('is-held', state.comparing);
  els.btnCompare.setAttribute('aria-pressed', state.comparing ? 'true' : 'false');

  els.btnStepBack.disabled = !arranged;
}

function renderPlates() {
  els.platesList.innerHTML = '';

  for (const graph of GRAPHS) {
    const row = document.createElement('article');
    row.className = 'plate-row';
    row.dataset.graph = graph.id;

    const head = document.createElement('div');
    head.className = 'plate-row-head';

    const titleBtn = document.createElement('button');
    titleBtn.type = 'button';
    titleBtn.className = 'plate-graph-btn';
    titleBtn.textContent = graph.name;
    titleBtn.addEventListener('click', () => {
      scrollToStage();
      if (graph.id !== state.graphId) selectGraph(graph.id);
    });

    const count = document.createElement('span');
    count.className = 'plate-graph-count';
    count.textContent = `${graph.looks.length} ${graph.looks.length === 1 ? 'look' : 'looks'}`;

    head.append(titleBtn, count);
    row.appendChild(head);

    const grid = document.createElement('div');
    grid.className = 'plate-grid';
    const tileCount = 1 + graph.looks.length;
    grid.style.setProperty('--tiles', String(tileCount));
    grid.dataset.tiles = String(tileCount);

    // Untouched tile first
    grid.appendChild(createPlateTile(graph, null));

    // Look tiles ordered consistently by agent (Claude Code -> Codex -> Antigravity)
    const orderedLooks = AGENTS.flatMap((agent) =>
      graph.looks.filter((look) => look.agent === agent.id)
    );
    for (const look of orderedLooks) {
      grid.appendChild(createPlateTile(graph, look));
    }

    row.appendChild(grid);
    els.platesList.appendChild(row);
  }

  updatePlatesActiveState();
}

function createPlateTile(graph, look) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'plate-tile';
  btn.dataset.graph = graph.id;
  btn.dataset.look = look ? look.id : '__untouched__';

  const frame = document.createElement('span');
  frame.className = 'plate-frame';

  const img = document.createElement('img');
  img.src = look ? look.shot : graph.untouchedShot;
  img.loading = 'lazy';
  img.decoding = 'async';

  const cap = document.createElement('span');
  cap.className = 'plate-cap';

  if (!look) {
    img.alt = `${graph.name} — Untouched`;
    const label = document.createElement('span');
    label.className = 'plate-cap-untouched';
    label.textContent = 'Untouched';
    cap.appendChild(label);
  } else {
    const agent = AGENTS_BY_ID.get(look.agent) || AGENTS[0];
    img.alt = `${graph.name} — ${look.name} by ${agent ? agent.name : look.agent}`;

    const dot = document.createElement('span');
    dot.className = 'plate-dot';
    dot.style.setProperty('--agent-color', agent ? agent.color : 'var(--ink)');
    dot.setAttribute('aria-hidden', 'true');

    const agentLabel = document.createElement('span');
    agentLabel.className = 'plate-agent';
    agentLabel.textContent = agent ? agent.short : look.agent;

    const nameLabel = document.createElement('span');
    nameLabel.className = 'plate-name';
    nameLabel.textContent = look.name;

    cap.append(dot, agentLabel, nameLabel);
  }

  frame.appendChild(img);
  btn.append(frame, cap);

  btn.addEventListener('click', () => {
    scrollToStage();
    if (!look) {
      if (graph.id !== state.graphId) selectGraph(graph.id);
      else revertToUntouched();
    } else if (graph.id !== state.graphId) {
      selectGraph(graph.id, look.id);
    } else {
      applyLook(look);
    }
  });

  return btn;
}

function updatePlatesActiveState() {
  const entry = currentEntry();
  const activeKey = entry && entry.look ? entry.look.id : '__untouched__';
  els.platesList.querySelectorAll('.plate-tile').forEach((tile) => {
    const on = tile.dataset.graph === state.graphId && tile.dataset.look === activeKey;
    tile.classList.toggle('is-active', on);
  });
}

function updateAllUI() {
  updateTabs();
  updateRailActiveState();
  updateColophon();
  updatePlatesActiveState();
  syncUrlQuery();
}

function scrollToStage() {
  window.scrollTo({
    top: 0,
    behavior: prefersReducedMotion() ? 'auto' : 'smooth',
  });
}

function scrollToPlates() {
  els.plates.scrollIntoView({
    behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    block: 'start',
  });
}

/* ---------- Graph Loading & Bridge ---------- */

function wireIframeKeys(win, token) {
  if (!win) return;
  try {
    win.addEventListener(
      'keydown',
      (e) => {
        if (token !== state.iframeToken) return;
        if (isTypingTarget(e.target)) return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;

        if ((e.key === 'u' || e.key === 'U') && state.history.length > 0 && state.ready) {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (!e.repeat) setComparing(true);
          return;
        }
        if (e.key === 'Backspace') {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (state.history.length > 0) stepBack();
          return;
        }
        if (/^[1-5]$/.test(e.key)) {
          const idx = Number(e.key) - 1;
          if (GRAPHS[idx]) {
            e.preventDefault();
            e.stopImmediatePropagation();
            if (GRAPHS[idx].id !== state.graphId) selectGraph(GRAPHS[idx].id);
          }
        }
      },
      true
    );

    win.addEventListener(
      'keyup',
      (e) => {
        if (token !== state.iframeToken) return;
        if ((e.key === 'u' || e.key === 'U') && state.comparing) {
          e.preventDefault();
          e.stopImmediatePropagation();
          setComparing(false);
        }
      },
      true
    );
  } catch (_) {
    // Cross-origin fallback (same-origin expected)
  }
}

async function selectGraph(graphId, initialLookId = null) {
  const graph = GRAPHS_BY_ID.get(graphId) || GRAPHS[0];
  if (!graph) return false;

  if (state.comparing) {
    state.comparing = false;
    document.body.classList.remove('is-comparing');
  }

  flushWaiters();
  const token = ++state.iframeToken;
  state.opSeq++;
  state.graphId = graph.id;
  state.ready = false;
  state.history = [];

  if (state.iframe) {
    try {
      state.iframe.remove();
    } catch (_) {}
    state.iframe = null;
  }

  els.stage.dataset.state = 'loading';
  els.veilLabel.textContent = `Loading ${graph.name}…`;

  const iframe = document.createElement('iframe');
  iframe.className = 'stage-frame';
  iframe.src = graph.url;
  iframe.title = graph.name;
  iframe.tabIndex = 0;

  state.iframe = iframe;
  els.stage.appendChild(iframe);

  renderRail();
  updateAllUI();

  const readyPromise = waitForReady(token);

  iframe.addEventListener('load', () => {
    if (token !== state.iframeToken || !iframe.isConnected) return;
    let win = null;
    try {
      win = iframe.contentWindow;
    } catch (_) {}

    if (win) wireIframeKeys(win, token);

    const t0 = performance.now();
    const poll = () => {
      if (token !== state.iframeToken || !iframe.isConnected) return;
      let booted = false;
      try {
        booted = !!(win && win.graph && typeof win.graph.direct === 'function');
      } catch (_) {
        booted = true;
      }
      if (booted || performance.now() - t0 > 15000) {
        setTimeout(() => {
          if (token !== state.iframeToken || !iframe.isConnected) return;
          state.ready = true;
          els.stage.dataset.state = 'ready';
          updateColophon();
          resolveReadyWaiters(token, true);
        }, 350);
      } else {
        setTimeout(poll, 100);
      }
    };
    poll();
  });

  const ok = await readyPromise;
  if (!ok || token !== state.iframeToken) return initialLookId ? { ok: false, applied: 0, refused: [] } : false;

  if (initialLookId) {
    const look = findLookInGraph(graph, initialLookId);
    if (look) return applyLook(look);
  }
  return true;
}

async function applyLook(lookOrId) {
  let look = null;
  if (typeof lookOrId === 'string') {
    const found = findLookAnywhere(lookOrId);
    if (!found) return { ok: false, applied: 0, refused: [] };
    if (found.graph.id !== state.graphId) {
      return selectGraph(found.graph.id, found.look.id);
    }
    look = found.look;
  } else if (lookOrId && typeof lookOrId === 'object') {
    look = lookOrId;
  }
  if (!look) return { ok: false, applied: 0, refused: [] };

  const token = state.iframeToken;
  const seq = ++state.opSeq;

  if (!state.ready) {
    const ok = await waitForReady(token);
    if (!ok || seq !== state.opSeq || token !== state.iframeToken) {
      return { ok: false, applied: 0, refused: [], superseded: true };
    }
  }

  if (state.comparing) setComparing(false);

  const hadHistory = state.history.length > 0;
  const entry = {
    look,
    applied: null,
    refused: [],
    status: 'pending',
  };
  state.history.push(entry);
  updateAllUI();

  if (hadHistory) {
    await sendControlAndWait('revert', {}, 600);
    if (seq !== state.opSeq || token !== state.iframeToken) {
      return { ok: false, applied: 0, refused: [], superseded: true };
    }
  }

  return sendDirectForEntry(entry, look.directives, seq, token);
}

async function stepBack() {
  if (state.history.length === 0) return false;
  if (state.comparing) setComparing(false);

  const token = state.iframeToken;
  const seq = ++state.opSeq;

  state.history.pop();
  const prev = currentEntry();
  if (prev) {
    prev.status = 'pending';
  }
  updateAllUI();

  await sendControlAndWait('stepBack', {}, 600);
  if (seq !== state.opSeq || token !== state.iframeToken) return false;

  if (prev && prev.look && Array.isArray(prev.look.directives)) {
    await sendDirectForEntry(prev, prev.look.directives, seq, token);
  }
  return true;
}

async function revertToUntouched() {
  if (state.comparing) setComparing(false);

  state.opSeq++;
  const hadHistory = state.history.length > 0;
  state.history = [];
  updateAllUI();

  if (state.ready && state.iframe && hadHistory) {
    await sendControlAndWait('revert', {}, 600);
  }
  return true;
}

function setComparing(on) {
  const next = !!on;
  if (next && (state.history.length === 0 || !state.ready)) return false;
  if (next === state.comparing) return state.comparing;

  state.comparing = next;
  document.body.classList.toggle('is-comparing', next);
  postToFrame({ type: 'graph.control', op: 'untouched', on: next });
  updateColophon();
  return state.comparing;
}

async function sendRawDirect(list, opts = {}) {
  if (!Array.isArray(list) || list.length === 0) {
    return { ok: false, applied: 0, refused: [] };
  }

  const token = state.iframeToken;
  const seq = ++state.opSeq;

  if (!state.ready) {
    const ok = await waitForReady(token);
    if (!ok || seq !== state.opSeq || token !== state.iframeToken) {
      return { ok: false, applied: 0, refused: [], superseded: true };
    }
  }
  if (state.comparing) setComparing(false);

  const hadHistory = state.history.length > 0;
  const agentId = normalizeAgentId(opts.agent || (list[0] && list[0].agent));
  const syntheticLook = {
    id: opts.id || '__raw__',
    agent: agentId,
    name: opts.name || 'Custom arrangement',
    directives: list,
  };
  const entry = {
    look: syntheticLook,
    applied: null,
    refused: [],
    status: 'pending',
  };
  state.history.push(entry);
  updateAllUI();

  if (hadHistory && !opts.append) {
    await sendControlAndWait('revert', {}, 600);
    if (seq !== state.opSeq || token !== state.iframeToken) {
      return { ok: false, applied: 0, refused: [], superseded: true };
    }
  }

  return sendDirectForEntry(entry, list, seq, token);
}

/* ---------- Message Listener ---------- */

window.addEventListener('message', (ev) => {
  const m = ev.data;
  if (!m || typeof m !== 'object') return;
  if (!state.iframe || ev.source !== state.iframe.contentWindow) return;

  if (m.type === 'graph.controlled') {
    const idx = controlWaiters.findIndex(
      (w) => w.token === state.iframeToken && w.op === m.op
    );
    if (idx >= 0) {
      const [waiter] = controlWaiters.splice(idx, 1);
      clearTimeout(waiter.timer);
      waiter.resolve({ op: m.op, ok: !!m.ok });
    }
    return;
  }

  if (m.type === 'graph.directed') {
    const idx = directQueue.findIndex((w) => w.token === state.iframeToken);
    if (idx < 0) return;
    const [waiter] = directQueue.splice(idx, 1);
    clearTimeout(waiter.timer);

    const applied = Number(m.applied) || 0;
    const refused = Array.isArray(m.refused) ? m.refused : [];
    const ok = !!m.ok && refused.length === 0;

    waiter.entry.applied = applied;
    waiter.entry.refused = refused;
    waiter.entry.status = applied > 0 ? 'applied' : 'refused';

    updateColophon();
    waiter.resolve({ ok, applied, refused });
  }
});

/* ---------- Controls & Global Keyboard ---------- */

function releaseCompare() {
  if (state.comparing) setComparing(false);
}

els.btnCompare.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || els.btnCompare.disabled) return;
  e.preventDefault();
  try {
    els.btnCompare.setPointerCapture(e.pointerId);
  } catch (_) {}
  setComparing(true);
});

els.btnCompare.addEventListener('keydown', (e) => {
  if ((e.key === ' ' || e.key === 'Enter') && !e.repeat && !els.btnCompare.disabled) {
    e.preventDefault();
    setComparing(true);
  }
});

els.btnCompare.addEventListener('keyup', (e) => {
  if (e.key === ' ' || e.key === 'Enter') {
    releaseCompare();
  }
});

els.btnCompare.addEventListener('blur', releaseCompare);

window.addEventListener('pointerup', releaseCompare, true);
window.addEventListener('pointercancel', releaseCompare, true);
window.addEventListener('blur', releaseCompare);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) releaseCompare();
});

els.btnStepBack.addEventListener('click', () => {
  stepBack();
});

els.btnUntouched.addEventListener('click', () => {
  revertToUntouched();
});

els.btnAllGraphs.addEventListener('click', () => {
  scrollToPlates();
});

window.addEventListener('keydown', (e) => {
  if (isTypingTarget(e.target)) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  if ((e.key === 'u' || e.key === 'U') && state.history.length > 0 && state.ready) {
    e.preventDefault();
    if (!e.repeat) setComparing(true);
    return;
  }

  if (e.key === 'Backspace' && state.history.length > 0) {
    e.preventDefault();
    stepBack();
    return;
  }

  if (/^[1-5]$/.test(e.key)) {
    const idx = Number(e.key) - 1;
    if (GRAPHS[idx]) {
      e.preventDefault();
      if (GRAPHS[idx].id !== state.graphId) selectGraph(GRAPHS[idx].id);
    }
  }
});

window.addEventListener('keyup', (e) => {
  if ((e.key === 'u' || e.key === 'U') && state.comparing) {
    e.preventDefault();
    setComparing(false);
  }
});

/* ---------- Verification API ---------- */

window.__iui = {
  getState() {
    const top = currentEntry();
    const graph = currentGraph();
    return {
      graphId: state.graphId,
      graphName: graph ? graph.name : null,
      ready: state.ready,
      comparing: state.comparing,
      activeLookId: top && top.look ? top.look.id : null,
      activeAgentId: top && top.look ? top.look.agent : null,
      historyLength: state.history.length,
      history: state.history.map((e) => ({
        lookId: e.look.id,
        agent: e.look.agent,
        name: e.look.name,
        applied: e.applied,
        refused: e.refused,
        status: e.status,
      })),
      lastApplied: top ? top.applied : null,
      lastRefused: top ? top.refused : [],
      colophonText: els.signedMark.textContent.trim(),
    };
  },
  selectGraph,
  applyLook,
  stepBack,
  revertToUntouched,
  setComparing,
  sendRawDirect,
};

/* ---------- Boot ---------- */

function boot() {
  renderTabs();
  renderPlates();

  const params = new URLSearchParams(window.location.search);
  const qGraph = params.get('graph');
  const qLook = params.get('look');

  let initialGraphId = GRAPHS[0] ? GRAPHS[0].id : 'celestial';
  let initialLookId = null;

  if (qGraph && GRAPHS_BY_ID.has(qGraph)) {
    initialGraphId = qGraph;
    if (qLook && findLookInGraph(GRAPHS_BY_ID.get(qGraph), qLook)) {
      initialLookId = qLook;
    }
  } else if (qLook) {
    const found = findLookAnywhere(qLook);
    if (found) {
      initialGraphId = found.graph.id;
      initialLookId = found.look.id;
    }
  }

  selectGraph(initialGraphId, initialLookId);
}

boot();

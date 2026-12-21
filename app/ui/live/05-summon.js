/* Alexandria live summoning — real agent availability (GET /api/agents) and SSE streaming (POST /api/summon). */
(function () {
  'use strict';
  if (!window.AX || !window.AX.live || !window.AX.live.active) return;

  const AX = window.AX;
  const A = window.ALEXANDRIA;
  const { h, md, agentName } = AX;

  const AGENT_CACHE_MS = 15000;
  const LAYOUT_THROTTLE_MS = 120;
  const HANDLES = { claude: 'claude', codex: 'codex', antigravity: 'antigravity' };

  let open = null; // active summon session
  let agentCache = null; // { at, map }
  let agentInFlight = null;

  const handle = a => HANDLES[a] || a;

  function currentPlace() {
    return (AX.state.route && AX.state.route.surface) || 'library';
  }

  function resolveTextId(blockId) {
    const r = AX.state.route || {};
    if (r.surface === 'reader' || r.surface === 'studio') {
      const raw = r.arg || (AX.lastText ? AX.lastText(r.surface) : null);
      if (raw) return String(raw).split('?')[0];
    }
    if (blockId) return String(blockId).split(/[:#]/)[0];
    return null;
  }

  function findBlockEl(root, blockId) {
    if (!root || !blockId) return null;
    const blocks = root.querySelectorAll('[data-block]');
    for (const b of blocks) {
      if (b.dataset.block === blockId) return b;
    }
    return null;
  }

  function leadWords(text, maxWords) {
    const s = String(text || '').replace(/\s+/g, ' ').trim();
    if (!s) return '';
    if (AX.lead) return AX.lead(s, maxWords).lead;
    const words = s.split(/\s+/);
    return words.length > maxWords ? words.slice(0, maxWords).join(' ') + '…' : s;
  }

  function unwrap(m) {
    if (!m || !m.parentNode) return;
    while (m.firstChild) m.parentNode.insertBefore(m.firstChild, m);
    m.remove();
  }

  function offsetIn(root, node, off) {
    let n = 0;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) {
      if (w.currentNode === node) return n + off;
      n += w.currentNode.data.length;
    }
    return n;
  }

  function findRange(root, quote, max = 60) {
    if (!root || !quote) return null;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let acc = '';
    const nodes = [];
    while (w.nextNode()) {
      nodes.push([w.currentNode, acc.length]);
      acc += w.currentNode.data;
    }
    const snippet = quote.slice(0, max);
    const i = acc.indexOf(snippet);
    if (i < 0) return null;
    const j = i + Math.min(quote.length, max);
    const r = document.createRange();
    const at = pos => {
      for (let k = nodes.length - 1; k >= 0; k--) {
        if (nodes[k][1] <= pos) return [nodes[k][0], pos - nodes[k][1]];
      }
      return null;
    };
    const st = at(i);
    const en = at(j);
    if (!st || !en) return null;
    try {
      r.setStart(st[0], st[1]);
      r.setEnd(en[0], en[1]);
    } catch (e) {
      return null;
    }
    if (r.startContainer !== r.endContainer) return null;
    return r;
  }

  function phraseAt(block, txt, off) {
    const before = txt.slice(0, off);
    const after = txt.slice(off);
    const stops = /[.;:!?\u2014\u2013()]/g;
    let st = 0;
    for (const m of before.matchAll(stops)) st = m.index + 1;
    const m2 = after.search(/[.;:!?\u2014\u2013()]/);
    const en = m2 < 0 ? txt.length : off + m2 + (/[.!?]/.test(after[m2]) ? 1 : 0);
    let q = txt.slice(st, en);
    const words = q.trim().split(/\s+/);
    if (words.length > 16) {
      const caretWord = txt.slice(st, off).trim().split(/\s+/).length - 1;
      const from = Math.max(0, Math.min(words.length - 12, caretWord - 6));
      q = words.slice(from, from + 12).join(' ');
    }
    q = q.trim().replace(/^[,\s]+|[,\s]+$/g, '');
    return { range: findRange(block, q, 200), quote: q };
  }

  function scheduleLayout(o) {
    if (!o || o.mode !== 'margin' || !o.P || !o.P.col || !o.P.col.isConnected) return;
    if (o.layoutTimer) return;
    o.layoutTimer = setTimeout(() => {
      o.layoutTimer = null;
      if (o.P && o.P.col && o.P.col.isConnected) AX.layoutMargins(o.P);
    }, LAYOUT_THROTTLE_MS);
  }

  function flushLayout(o) {
    if (!o) return;
    if (o.layoutTimer) {
      clearTimeout(o.layoutTimer);
      o.layoutTimer = null;
    }
    if (o.mode === 'margin' && o.P && o.P.col && o.P.col.isConnected) {
      AX.layoutMargins(o.P);
    }
  }

  // ---------- Agent availability (GET /api/agents, 15s cache, no cache on error) ----------
  function normalizeAgents(data) {
    const list = Array.isArray(data)
      ? data
      : (data && Array.isArray(data.agents) ? data.agents : null);
    if (!list) return null;
    const byId = Object.create(null);
    for (const item of list) {
      if (item && typeof item.id === 'string') {
        byId[item.id] = {
          id: item.id,
          installed: item.installed === true,
          version: item.version || null,
        };
      }
    }
    const map = Object.create(null);
    for (const id of AX.AGENTS) {
      map[id] = byId[id] || { id, installed: false, version: null };
    }
    return map;
  }

  function getCachedAgents() {
    if (agentCache && (Date.now() - agentCache.at) < AGENT_CACHE_MS) {
      return agentCache.map;
    }
    return null;
  }

  async function fetchAgents(force) {
    if (!force) {
      const cached = getCachedAgents();
      if (cached) return { ok: true, map: cached };
    } else {
      agentCache = null;
    }
    if (agentInFlight) return agentInFlight;

    agentInFlight = (async () => {
      try {
        const res = await fetch('/api/agents', { method: 'GET', cache: 'no-store' });
        if (!res.ok) {
          agentCache = null;
          return { ok: false, offline: false, message: 'Offline — could not check agents.' };
        }
        const data = await res.json().catch(() => null);
        const map = normalizeAgents(data);
        if (!map) {
          agentCache = null;
          return { ok: false, offline: false, message: 'Offline — could not check agents.' };
        }
        agentCache = { at: Date.now(), map };
        return { ok: true, map };
      } catch (err) {
        agentCache = null;
        return { ok: false, offline: true, message: 'Offline — could not check agents.' };
      } finally {
        agentInFlight = null;
      }
    })();

    return agentInFlight;
  }

  function installedList(map) {
    if (!map) return [];
    return AX.AGENTS.filter(id => map[id] && map[id].installed === true);
  }

  function defaultAgentFrom(map) {
    const avail = installedList(map);
    if (!avail.length) return null;
    const last = AX.store.get('lastAgent', null);
    if (last && avail.includes(last)) return last;
    return avail[0];
  }

  // ---------- Context & anchoring ----------
  function context() {
    const P = AX._activePage;
    const hasMargin = !!(P && P.col && P.col.isConnected && P.left && P.left.isConnected && P.items && Array.isArray(P.items.left));
    const place = currentPlace();

    if (hasMargin) {
      const s = window.getSelection();
      const active = document.activeElement;
      const inEditorInput = !!(active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT'));

      // 1. Live DOM text selection inside P.col (Reader or non-textarea text).
      if (!inEditorInput && s && s.rangeCount && !s.isCollapsed && P.col.contains(s.anchorNode)) {
        const range = s.getRangeAt(0);
        const node = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
        const quote = s.toString().trim();
        if (quote && node && !node.closest('textarea, input')) {
          const blockEl = node.closest('[data-block]');
          const blockId = blockEl ? blockEl.dataset.block : null;
          return {
            mode: 'margin',
            P,
            range,
            quote,
            block: blockEl || node,
            blockId,
            textId: resolveTextId(blockId),
            place,
          };
        }
      }

      // 2. Studio <textarea class="live-editor"> hook.
      if (typeof P.getEditorSelection === 'function') {
        let edSel = null;
        try { edSel = P.getEditorSelection(); } catch (e) { edSel = null; }
        if (edSel) {
          const quote = String(edSel.quote || '').trim();
          const blockId = edSel.block || null;
          const textId = edSel.textId || resolveTextId(blockId);
          const blockEl =
            (edSel.el && edSel.el.isConnected ? edSel.el : null) ||
            (blockId ? findBlockEl(P.col, blockId) : null) ||
            P.col.querySelector('.live-editor') ||
            P.col.querySelector('[data-block]') ||
            P.col.querySelector('.text-head') ||
            P.col;
          return {
            mode: 'margin',
            P,
            range: null,
            quote,
            block: blockEl,
            blockId,
            textId,
            place,
          };
        }
      }

      // 3. Contenteditable Studio fallback (caret clause).
      if (P.col.querySelector('.manuscript') && s && s.rangeCount && P.col.contains(s.anchorNode)) {
        const node = s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement;
        const blockEl = node && node.closest('[data-block]');
        if (blockEl) {
          const txt = blockEl.textContent || '';
          const off = s.anchorNode.nodeType === 3 ? offsetIn(blockEl, s.anchorNode, s.anchorOffset) : 0;
          const ph = phraseAt(blockEl, txt, off);
          const blockId = blockEl.dataset.block || null;
          return {
            mode: 'margin',
            P,
            range: ph.range,
            quote: ph.quote,
            block: blockEl,
            blockId,
            textId: resolveTextId(blockId),
            place,
          };
        }
      }

      // 4. Reader with no selection: top visible [data-block] in the viewport.
      const sc = P.col.closest('.scroller');
      const top = sc ? sc.getBoundingClientRect().top + 40 : 100;
      const allBlocks = [...P.col.querySelectorAll('[data-block]')];
      const substantial = allBlocks.filter(b => (b.textContent || '').trim().length > 20);
      const pool = substantial.length ? substantial : allBlocks;
      const blockEl = pool.find(b => b.getBoundingClientRect().bottom > top + 24) || pool[0];
      if (blockEl) {
        const ph = phraseAt(blockEl, blockEl.textContent || '', 0);
        const blockId = blockEl.dataset.block || null;
        return {
          mode: 'margin',
          P,
          range: ph.range,
          quote: ph.quote,
          block: blockEl,
          blockId,
          textId: resolveTextId(blockId),
          place,
        };
      }
    }

    // 5. Non-reading surface (Library, Your memory, Agents' memory, Discoveries, Graph, or empty page):
    //    clean floating bar with anchor: null.
    return {
      mode: 'bar',
      P: null,
      range: null,
      quote: '',
      block: null,
      blockId: null,
      textId: null,
      place,
    };
  }

  // ---------- Public state & closing ----------
  AX.summonOpen = function () {
    return !!open;
  };

  AX.closeSummon = function (silent) {
    if (!open) return;
    const o = open;
    open = null;

    if (o.ctrl) {
      try { o.ctrl.abort(); } catch (e) {}
      o.ctrl = null;
    }
    if (o.layoutTimer) {
      clearTimeout(o.layoutTimer);
      o.layoutTimer = null;
    }

    if (o.mode === 'bar') {
      if (o.dock && o.dock.parentNode) o.dock.remove();
      else if (o.el && o.el.parentNode) o.el.remove();
      o.state = 'closed';
      return;
    }

    const P = o.P;
    if (o.state !== 'kept' && o.state !== 'contested') {
      if (o.el && o.el.parentNode) o.el.remove();
      if (o.mark) unwrap(o.mark);
      if (P && P.items && Array.isArray(P.items.left) && o.item) {
        const idx = P.items.left.indexOf(o.item);
        if (idx >= 0) P.items.left.splice(idx, 1);
      }
    }
    o.state = 'closed';
    if (!silent && P && P.col && P.col.isConnected) {
      AX.layoutMargins(P);
    }
  };

  // ---------- Composer ----------
  function placeDisplayName() {
    const r = AX.state.route;
    return r ? AX.placeName(r) : 'Alexandria';
  }

  function stripLeadingHandle(raw) {
    return String(raw || '').replace(/^@(claude|codex|antigravity)\b\s*/i, '').trim();
  }

  function parseLeadingHandle(raw) {
    const m = String(raw || '').match(/^@([a-zA-Z]+)/);
    if (!m) return null;
    const tok = m[1].toLowerCase();
    return AX.AGENTS.find(id => handle(id) === tok || (tok.length >= 2 && handle(id).startsWith(tok))) || null;
  }

  AX.summon = function (preset) {
    const c = preset || context();
    AX.closeSummon(true);

    const mode = c.mode === 'bar' || !c.P ? 'bar' : 'margin';
    const P = mode === 'margin' ? c.P : null;
    let mark = null;
    if (mode === 'margin' && c.range) {
      try {
        mark = document.createElement('span');
        mark.className = 'asked';
        c.range.surroundContents(mark);
      } catch (e) {
        mark = null;
      }
    }

    try {
      const sel = window.getSelection();
      if (sel && mode === 'margin' && mark) sel.removeAllRanges();
    } catch (e) {}
    document.querySelectorAll('.selbar').forEach(b => { b.hidden = true; });

    const cachedMap = getCachedAgents();
    let agentsStatus = cachedMap ? 'ready' : 'loading';
    let agentMap = cachedMap;
    let agent = cachedMap ? defaultAgentFrom(cachedMap) : null;

    const quote = String(c.quote || '').trim();
    const blockId = c.blockId || (c.block && c.block.dataset ? c.block.dataset.block : null);
    const textId = c.textId || (mode === 'margin' ? resolveTextId(blockId) : null);
    const place = c.place || currentPlace();

    const headingText = mode === 'margin' && quote
      ? 'Ask about “' + (quote.split(/\s+/).length > 18 ? leadWords(quote, 14) : quote) + '”'
      : 'Ask an agent · ' + placeDisplayName();

    const closeBtn = h('button', {
      type: 'button',
      class: 'ask-close',
      'aria-label': 'Close',
      title: 'Close (Esc)',
      onclick: () => AX.closeSummon(),
    }, '×');

    const chooser = h('div', { class: 'ask-agents', role: 'group', 'aria-label': 'Choose an agent' });
    const input = h('input', {
      type: 'text',
      class: 'ask-input',
      value: agent ? '@' + handle(agent) + ' ' : '',
      placeholder: 'Ask a question…',
      'aria-label': 'Your question',
      autocomplete: 'off',
    });
    const sendBtn = h('button', {
      type: 'button',
      class: 'ask-send',
      onclick: () => trySubmit(),
    }, 'Ask');
    const notice = h('div', { class: 'ask-notice', role: 'status', 'aria-live': 'polite' });

    const el = h('div', {
      class: 'summon composer' + (mode === 'bar' ? ' summon-bar' : ''),
      'data-agent': agent || null,
    },
      h('div', { class: 'ask-top' },
        h('div', { class: 'label ask-heading' }, headingText),
        closeBtn),
      chooser,
      h('div', { class: 'ask-form-row' }, input, sendBtn),
      notice);

    let item = null;
    if (mode === 'margin') {
      P.left.append(el);
      item = { el, anchor: mark || c.block, agent: agent || 'claude' };
      P.items.left.push(item);
    } else {
      document.body.append(el);
    }

    const o = {
      el,
      dock: null,
      item,
      P,
      mode,
      agent,
      state: 'asking',
      quote,
      block: c.block || null,
      blockId,
      textId,
      place,
      prompt: '',
      gloss: '',
      replyText: '',
      summon: null,
      mark,
      ctrl: null,
      layoutTimer: null,
    };
    open = o;

    const isInstalled = id => !!(agentMap && agentMap[id] && agentMap[id].installed === true);

    function setNotice(text, opts = {}) {
      notice.innerHTML = '';
      notice.className = 'ask-notice' + (opts.err ? ' is-err' : '');
      if (!text) {
        notice.hidden = true;
        return;
      }
      notice.hidden = false;
      notice.append(h('span', null, text));
      if (opts.retry) {
        notice.append(h('button', {
          type: 'button',
          class: 'ask-retry',
          onclick: () => loadAgents(true),
        }, 'Retry'));
      }
    }

    function syncPrefix(nextAgent) {
      if (!nextAgent) return;
      const cur = input.value;
      if (/^@\w*\s*/.test(cur)) {
        input.value = cur.replace(/^@\w*\s*/, '@' + handle(nextAgent) + ' ');
      } else {
        input.value = '@' + handle(nextAgent) + ' ' + cur;
      }
    }

    function setAgent(nextAgent) {
      if (!isInstalled(nextAgent)) return;
      agent = nextAgent;
      o.agent = agent;
      if (o.item) o.item.agent = agent;
      syncPrefix(agent);
      setNotice('');
      drawComposerState();
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }

    function drawComposerState() {
      chooser.innerHTML = '';
      const ready = agentsStatus === 'ready';
      const offline = agentsStatus === 'offline';
      const avail = ready ? installedList(agentMap) : [];
      const canSubmit = ready && !!agent && isInstalled(agent);

      AX.AGENTS.forEach(id => {
        const info = agentMap && agentMap[id];
        const unavail = ready ? !(info && info.installed === true) : offline;
        const checking = agentsStatus === 'loading';
        const active = canSubmit && id === agent;
        const btnDisabled = unavail || checking;
        const title = checking
          ? 'Checking whether ' + agentName(id) + ' is installed…'
          : offline
            ? 'Could not check whether ' + agentName(id) + ' is installed.'
            : unavail
              ? agentName(id) + ' is not installed on this machine.'
              : (info && info.version ? agentName(id) + ' (' + info.version + ')' : agentName(id));

        const btn = h('button', {
          type: 'button',
          class: 'ask-a mk-name' + (active ? ' on' : '') + (unavail ? ' is-unavailable' : '') + (checking ? ' is-checking' : ''),
          'data-agent': id,
          disabled: btnDisabled,
          'aria-disabled': btnDisabled ? 'true' : null,
          'aria-pressed': (!btnDisabled && active) ? 'true' : 'false',
          title,
          onmousedown: e => {
            if (btnDisabled) return;
            e.preventDefault();
            setAgent(id);
          },
          onclick: e => {
            if (btnDisabled) { e.preventDefault(); return; }
            setAgent(id);
          },
        },
          h('span', { class: 'ask-a-name' }, agentName(id)),
          ready && unavail ? h('span', { class: 'ask-unavail' }, 'unavailable') : null);
        chooser.append(btn);
      });

      if (agent) {
        el.dataset.agent = agent;
        if (mark) mark.dataset.agent = agent;
      } else {
        delete el.dataset.agent;
        if (mark) delete mark.dataset.agent;
      }

      if (agentsStatus === 'loading') {
        sendBtn.disabled = true;
        input.disabled = false;
        setNotice('Checking installed agents…');
      } else if (offline) {
        sendBtn.disabled = true;
        input.disabled = true;
        setNotice('Offline — could not check agents.', { err: true, retry: true });
      } else if (!avail.length) {
        sendBtn.disabled = true;
        input.disabled = true;
        input.value = '';
        input.placeholder = 'No agent available';
        setNotice('No coding agent is installed on this machine.');
      } else {
        sendBtn.disabled = false;
        input.disabled = false;
        input.placeholder = 'Ask a question…';
      }

      flushLayout(o);
    }

    function trySubmit() {
      if (open !== o || o.state !== 'asking') return;
      if (agentsStatus === 'loading') {
        setNotice('Still checking installed agents…');
        return;
      }
      if (agentsStatus === 'offline') {
        setNotice('Offline — could not check agents.', { err: true, retry: true });
        return;
      }
      const avail = installedList(agentMap);
      if (!avail.length) {
        setNotice('No coding agent is installed on this machine.');
        return;
      }
      const typedAgent = parseLeadingHandle(input.value);
      if (typedAgent && !isInstalled(typedAgent)) {
        setNotice(agentName(typedAgent) + ' is not installed on this machine.', { err: true });
        return;
      }
      const chosen = (typedAgent && isInstalled(typedAgent)) ? typedAgent : agent;
      if (!chosen || !isInstalled(chosen)) {
        setNotice('Choose an installed agent first.', { err: true });
        return;
      }
      const cleaned = stripLeadingHandle(input.value);
      if (!cleaned) {
        setNotice('Type a question first.', { err: true });
        input.focus();
        return;
      }
      ask(chosen, cleaned);
    }

    async function loadAgents(force) {
      if (open !== o || o.state !== 'asking') return;
      agentsStatus = 'loading';
      drawComposerState();
      const res = await fetchAgents(force);
      if (open !== o || o.state !== 'asking') return;
      if (!res.ok) {
        agentsStatus = 'offline';
        agentMap = null;
        agent = null;
        o.agent = null;
        drawComposerState();
        return;
      }
      agentsStatus = 'ready';
      agentMap = res.map;
      const next = (agent && isInstalled(agent)) ? agent : defaultAgentFrom(agentMap);
      agent = next;
      o.agent = next;
      if (o.item && next) o.item.agent = next;
      if (next) {
        const userBody = stripLeadingHandle(input.value);
        input.value = '@' + handle(next) + ' ' + userBody;
        setNotice('');
      }
      drawComposerState();
      if (next) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
    }

    input.addEventListener('input', () => {
      if (agentsStatus !== 'ready') return;
      const typed = parseLeadingHandle(input.value);
      if (typed) {
        if (isInstalled(typed)) {
          if (typed !== agent) {
            agent = typed;
            o.agent = agent;
            if (o.item) o.item.agent = agent;
            drawComposerState();
          }
          setNotice('');
        } else {
          setNotice(agentName(typed) + ' is not installed on this machine.', { err: true });
        }
      } else if (notice.classList.contains('is-err')) {
        setNotice('');
      }
    });

    input.addEventListener('keydown', e => {
      if (e.key === 'Tab') {
        e.preventDefault();
        if (agentsStatus !== 'ready') return;
        const avail = installedList(agentMap);
        if (!avail.length) return;
        const idx = avail.indexOf(agent);
        setAgent(avail[(idx + 1) % avail.length]);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        AX.closeSummon();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        trySubmit();
      }
    });

    el.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        AX.closeSummon();
      }
    });

    drawComposerState();
    if (agentsStatus === 'loading') {
      loadAgents(false);
    } else if (agent) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  };

  // ---------- Streaming reply renderer ----------
  function renderReply(bodyEl, text) {
    bodyEl.innerHTML = '';
    const s = String(text || '');
    if (!s) return;
    const paras = s.split(/\n{2,}/);
    for (const p of paras) {
      const clean = p.replace(/^\n+|\n+$/g, '');
      if (!clean) continue;
      bodyEl.append(h('p', { html: md(clean).replace(/\n/g, '<br>') }));
    }
  }

  function extractTextFromSummon(s) {
    if (!s || typeof s !== 'object') return '';
    if (Array.isArray(s.response)) return s.response.join('\n\n');
    if (typeof s.response === 'string') return s.response;
    if (typeof s.reply === 'string') return s.reply;
    if (typeof s.text === 'string') return s.text;
    return '';
  }

  function buildAnswerElement(o, agent, prompt, statusLabel) {
    const statusSpan = h('span', { class: 'ans-status' }, ' · ' + statusLabel);
    const body = h('div', { class: 'ans-body' });
    const foot = h('div', { class: 'ans-foot label' });
    const closeBtn = o.mode === 'bar'
      ? h('button', {
          type: 'button',
          class: 'ask-close ans-close',
          'aria-label': 'Close',
          title: 'Close (Esc)',
          onclick: () => AX.closeSummon(),
        }, '×')
      : null;

    const who = h('div', { class: 'who label' },
      h('span', { class: 'ans-who-text' }, h('b', { class: 'mk-name' }, agentName(agent)), statusSpan),
      closeBtn);

    const el = h('div', { class: 'summon answer mk-agent mk-inferred', 'data-agent': agent },
      who,
      h('div', { class: 'asked-q mk-you' }, h('span', { class: 'label' }, 'asked '), prompt),
      body,
      foot);

    return { el, statusSpan, body, foot };
  }

  function mountAnswer(o, el, agent) {
    if (o.mode === 'bar') {
      if (o.dock && o.dock.isConnected) {
        o.dock.innerHTML = '';
        o.dock.append(el);
      } else {
        const dock = h('div', { class: 'live-summon-dock', role: 'dialog', 'aria-label': agentName(agent) + ' answer' }, el);
        if (o.el && o.el.isConnected) o.el.replaceWith(dock);
        else document.body.append(dock);
        o.dock = dock;
      }
      o.el = el;
      return;
    }

    if (o.el && o.el.isConnected) o.el.replaceWith(el);
    else if (o.P && o.P.left) o.P.left.append(el);
    o.el = el;
    if (o.item) {
      o.item.el = el;
      o.item.agent = agent;
    }
    if (o.mark) o.mark.dataset.agent = agent;
    flushLayout(o);
  }

  function saveLastAnswer(o, agent, prompt, replyText, summonObj) {
    const r = AX.state.route || {};
    const base = (r.surface === 'studio' || r.surface === 'reader')
      ? (r.arg ? '#' + r.surface + '/' + r.arg : '#' + r.surface + '/' + AX.lastText(r.surface))
      : (r.hash || '#library').split('?')[0];
    AX.store.set('lastAnswer', {
      id: summonObj && summonObj.id ? summonObj.id : null,
      hash: base.split('?')[0],
      target: o.blockId || null,
      textId: o.textId || null,
      agent,
      quote: o.quote || '',
      prompt,
      reply: replyText,
      gloss: o.gloss,
      place: o.place,
    });
  }

  function populateVerdictFoot(o, foot) {
    foot.innerHTML = '';
    foot.append(
      h('button', { type: 'button', class: 'vb', onclick: () => AX.verdictOnSummon('K') }, h('span', { class: 'k' }, 'K'), ' Keep'),
      h('button', { type: 'button', class: 'vb', onclick: () => AX.verdictOnSummon('C') }, h('span', { class: 'k' }, 'C'), ' Contest'),
      h('button', { type: 'button', class: 'vb', onclick: () => AX.verdictOnSummon('X') }, h('span', { class: 'k' }, 'X'), ' Dismiss'));
  }

  function ask(agent, prompt) {
    if (!open) return;
    const o = open;
    if (o.ctrl) {
      try { o.ctrl.abort(); } catch (e) {}
      o.ctrl = null;
    }

    AX.store.set('lastAgent', agent);
    o.agent = agent;
    o.prompt = prompt;
    o.state = 'answering';
    o.replyText = '';
    o.summon = null;

    const anchor = (o.mode === 'margin' && (o.textId || o.blockId || o.quote))
      ? { textId: o.textId || null, block: o.blockId || null, quote: o.quote || '' }
      : null;

    const payload = {
      agent,
      prompt,
      anchor,
      place: o.place || currentPlace(),
    };

    const ui = buildAnswerElement(o, agent, prompt, 'answering');
    const waitEl = h('span', { class: 'ans-wait' },
      h('span', { class: 'ans-pulse', 'aria-hidden': 'true' }),
      'waiting for ' + agentName(agent) + '…');
    const cancelBtn = h('button', {
      type: 'button',
      class: 'vb ans-cancel',
      onclick: () => AX.closeSummon(),
    }, 'Cancel');
    ui.foot.append(waitEl, cancelBtn);
    mountAnswer(o, ui.el, agent);

    const ctrl = new AbortController();
    o.ctrl = ctrl;

    let accumulated = '';
    let gotDone = false;
    let gotError = false;
    let sawFirstDelta = false;

    const isStale = () => open !== o || ctrl.signal.aborted || o.state === 'closed';

    function finishDone(summonObj) {
      if (isStale() || gotError) return;
      gotDone = true;
      o.ctrl = null;
      o.state = 'answered';
      o.summon = summonObj || null;

      if (!accumulated.trim() && summonObj) {
        accumulated = extractTextFromSummon(summonObj);
        if (accumulated) renderReply(ui.body, accumulated);
      }
      o.replyText = accumulated;

      const residueGloss = summonObj && summonObj.residue && summonObj.residue.gloss;
      o.gloss = residueGloss || leadWords(accumulated, 28) || prompt;

      ui.statusSpan.textContent = ' · answered';
      populateVerdictFoot(o, ui.foot);
      saveLastAnswer(o, agent, prompt, accumulated, summonObj);
      flushLayout(o);

      if (AX.live && typeof AX.live.refreshCorpus === 'function') {
        AX.live.refreshCorpus().catch(() => {});
      }
    }

    function finishError(message) {
      if (isStale()) return;
      gotError = true;
      o.ctrl = null;
      o.state = 'error';

      ui.statusSpan.textContent = ' · did not answer';
      const plain = String(message || 'Network unavailable — could not reach the agent.').trim();
      ui.body.append(h('p', { class: 'live-summon-err' }, plain));
      ui.foot.innerHTML = '';
      ui.foot.append(
        h('button', { type: 'button', class: 'vb', onclick: () => ask(agent, prompt) }, 'Try again'),
        h('button', { type: 'button', class: 'vb', onclick: () => AX.closeSummon() }, 'Close (Esc)'));
      flushLayout(o);
    }

    function onDeltaText(chunk) {
      if (!chunk || isStale()) return;
      if (!sawFirstDelta) {
        sawFirstDelta = true;
        waitEl.lastChild.textContent = 'streaming…';
      }
      accumulated += chunk;
      renderReply(ui.body, accumulated);
      scheduleLayout(o);
    }

    function handleSseFrame(rawFrame) {
      if (isStale() || gotDone || gotError) return;
      let eventType = '';
      const dataLines = [];
      for (const line of rawFrame.split('\n')) {
        if (!line || line.startsWith(':')) continue;
        const colon = line.indexOf(':');
        const field = colon === -1 ? line : line.slice(0, colon);
        let val = colon === -1 ? '' : line.slice(colon + 1);
        if (val.startsWith(' ')) val = val.slice(1);
        if (field === 'event') eventType = val.trim();
        else if (field === 'data') dataLines.push(val);
      }
      if (!eventType && !dataLines.length) return;
      const dataStr = dataLines.join('\n');
      let parsed = null;
      if (dataStr) {
        try { parsed = JSON.parse(dataStr); } catch (e) { parsed = dataStr; }
      }
      const kind = eventType || (parsed && typeof parsed === 'object' && parsed.type) || 'delta';

      if (kind === 'error') {
        const msg = (parsed && typeof parsed === 'object' && (parsed.message || parsed.error))
          || (typeof parsed === 'string' && parsed)
          || 'The agent could not answer.';
        finishError(msg);
        return;
      }

      if (kind === 'done') {
        const summonObj = (parsed && typeof parsed === 'object' && parsed.summon)
          ? parsed.summon
          : (parsed && typeof parsed === 'object' ? parsed : null);
        finishDone(summonObj);
        return;
      }

      // delta / message
      let text = '';
      if (typeof parsed === 'string') text = parsed;
      else if (parsed && typeof parsed === 'object') {
        if (typeof parsed.text === 'string') text = parsed.text;
        else if (typeof parsed.delta === 'string') text = parsed.delta;
      }
      if (text) onDeltaText(text);
    }

    (async () => {
      let res;
      try {
        res = await fetch('/api/summon', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'text/event-stream, application/json',
          },
          body: JSON.stringify(payload),
          signal: ctrl.signal,
          cache: 'no-store',
        });
      } catch (err) {
        if (ctrl.signal.aborted || (err && err.name === 'AbortError')) return;
        finishError('Network unavailable — could not reach the agent.');
        return;
      }

      if (isStale()) return;

      const ct = (res.headers.get('content-type') || '').toLowerCase();

      if (!res.ok) {
        let msg = 'Request failed (' + res.status + ').';
        try {
          if (ct.includes('application/json')) {
            const errJson = await res.json();
            if (errJson && (errJson.message || errJson.error)) msg = errJson.message || errJson.error;
          } else {
            const errText = (await res.text()).trim();
            if (errText) msg = errText;
          }
        } catch (e) {}
        finishError(msg);
        return;
      }

      // Plain JSON fallback if the server answered without SSE.
      if (ct.includes('application/json')) {
        try {
          const data = await res.json();
          if (data && (data.error || data.message) && !data.summon && !data.text && !data.reply && !data.response) {
            finishError(data.message || data.error);
            return;
          }
          const summonObj = (data && data.summon) || data;
          const text = extractTextFromSummon(summonObj) || (data && (data.text || data.reply)) || '';
          if (text) onDeltaText(text);
          finishDone(summonObj);
        } catch (err) {
          if (!ctrl.signal.aborted) finishError('Could not read the agent’s response.');
        }
        return;
      }

      // Standard SSE stream via ReadableStream reader.
      if (!res.body || typeof res.body.getReader !== 'function') {
        try {
          const fullText = await res.text();
          for (const frame of fullText.replace(/\r\n/g, '\n').split('\n\n')) {
            if (frame.trim()) handleSseFrame(frame);
          }
          if (!gotDone && !gotError && !isStale()) {
            if (accumulated.trim()) finishDone(null);
            else finishError('The agent returned an empty reply.');
          }
        } catch (err) {
          if (!ctrl.signal.aborted) finishError('Network unavailable — could not reach the agent.');
        }
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buf = '';

      try {
        while (true) {
          const { value, done } = await reader.read();
          if (isStale()) {
            try { await reader.cancel(); } catch (e) {}
            return;
          }
          if (value) {
            buf += decoder.decode(value, { stream: !done });
          } else if (done) {
            buf += decoder.decode();
          }

          // Normalize CRLF safely without splitting a trailing CR before LF.
          buf = buf.replace(/\r\n/g, '\n');
          if (done) buf = buf.replace(/\r/g, '\n');

          let sep;
          while ((sep = buf.indexOf('\n\n')) !== -1) {
            const frame = buf.slice(0, sep);
            buf = buf.slice(sep + 2);
            if (frame.trim()) handleSseFrame(frame);
            if (gotDone || gotError || isStale()) break;
          }

          if (gotDone || gotError || isStale()) {
            if (!done) {
              try { await reader.cancel(); } catch (e) {}
            }
            break;
          }

          if (done) {
            if (buf.trim()) handleSseFrame(buf);
            break;
          }
        }
      } catch (err) {
        if (ctrl.signal.aborted || (err && err.name === 'AbortError')) return;
        finishError('Network unavailable — could not reach the agent.');
        return;
      }

      if (!gotDone && !gotError && !isStale()) {
        if (accumulated.trim()) {
          finishDone(null);
        } else {
          finishError('Connection closed before the agent replied.');
        }
      }
    })();
  }

  // ---------- Verdict (Keep / Contest / Dismiss) ----------
  AX.verdictOnSummon = function (k) {
    if (!open || open.state !== 'answered') return;
    const o = open;
    const key = String(k || '').toUpperCase();

    if (key === 'K') {
      if (o.mode === 'margin' && o.P) {
        const gloss = AX.agentGloss(o.agent, {
          kind: 'kept today',
          text: o.gloss || leadWords(o.replyText, 28),
          fullText: (o.replyText && o.replyText !== o.gloss) ? o.replyText : null,
          foot: 'asked: ' + o.prompt,
        });
        o.el.replaceWith(gloss);
        if (o.item) o.item.el = gloss;
        o.state = 'kept';
        open = null;
        AX.layoutMargins(o.P);
        AX.toast('Kept in the margin.');
      } else {
        AX.toast('Saved in the archive.');
        AX.closeSummon();
      }
      return;
    }

    if (key === 'C') {
      if (o.el.querySelector('.contest')) {
        const existing = o.el.querySelector('.contest input');
        if (existing) existing.focus();
        return;
      }
      const ta = h('input', {
        type: 'text',
        class: 'ask-input mk-you',
        placeholder: 'Your objection — Enter sets it beside the answer',
        'aria-label': 'Your objection',
      });
      const slot = h('div', { class: 'contest mk-you' },
        h('div', { class: 'label' }, 'your objection'),
        ta);
      o.el.append(slot);
      ta.focus();
      flushLayout(o);
      ta.addEventListener('keydown', e => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          slot.remove();
          flushLayout(o);
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          const val = ta.value.trim() || 'No.';
          slot.innerHTML = '';
          slot.append(
            h('div', { class: 'label' }, 'your objection, today · both stand'),
            h('p', null, val));
          o.state = 'contested';
          if (o.mode === 'margin') {
            open = null;
            flushLayout(o);
          } else {
            const foot = o.el.querySelector('.ans-foot');
            if (foot) {
              foot.innerHTML = '';
              foot.append(h('button', { type: 'button', class: 'vb', onclick: () => AX.closeSummon() }, 'Close (Esc)'));
            }
          }
        }
      });
      return;
    }

    if (key === 'X') {
      AX.closeSummon();
    }
  };

  // Keyboard K / C / X while a floating-bar answer is open on non-reading surfaces.
  document.addEventListener('keydown', e => {
    if (!open || open.mode !== 'bar' || open.state !== 'answered') return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (e.key === 'K' || e.key === 'C' || e.key === 'X') {
      e.preventDefault();
      e.stopPropagation();
      AX.verdictOnSummon(e.key);
    }
  }, true);

  // ---------- Return to last answer (never invokes fake compose()) ----------
  function showSavedAnswer(la) {
    if (!la || !la.agent) return;
    const saved = la.id && A && A.get ? A.get(la.id) : null;
    const replyText = extractTextFromSummon(saved) || la.reply || la.gloss || '';
    const prompt = (saved && saved.prompt) || la.prompt || '';
    const gloss = (saved && saved.residue && saved.residue.gloss) || la.gloss || leadWords(replyText, 28);

    const P = AX._activePage;
    const blockEl = (P && P.col && P.col.isConnected && la.target) ? findBlockEl(P.col, la.target) : null;
    const mode = (P && P.left && P.left.isConnected && blockEl) ? 'margin' : 'bar';

    AX.closeSummon(true);

    let mark = null;
    if (mode === 'margin' && la.quote) {
      const range = findRange(blockEl, la.quote, 200);
      if (range) {
        try {
          mark = document.createElement('span');
          mark.className = 'asked';
          mark.dataset.agent = la.agent;
          range.surroundContents(mark);
        } catch (e) {
          mark = null;
        }
      }
    }

    const o = {
      el: null,
      dock: null,
      item: null,
      P: mode === 'margin' ? P : null,
      mode,
      agent: la.agent,
      state: 'answered',
      quote: la.quote || '',
      block: blockEl,
      blockId: la.target || null,
      textId: la.textId || null,
      place: la.place || currentPlace(),
      prompt,
      gloss,
      replyText,
      summon: saved || null,
      mark,
      ctrl: null,
      layoutTimer: null,
    };

    const ui = buildAnswerElement(o, la.agent, prompt, 'answered');
    renderReply(ui.body, replyText);
    populateVerdictFoot(o, ui.foot);

    if (mode === 'margin') {
      P.left.append(ui.el);
      o.el = ui.el;
      o.item = { el: ui.el, anchor: mark || blockEl, agent: la.agent };
      P.items.left.push(o.item);
      if (!la.hash || !la.hash.startsWith('#reader')) {
        try { blockEl.scrollIntoView({ block: 'center' }); } catch (e) {}
      }
      AX.layoutMargins(P);
    } else {
      mountAnswer(o, ui.el, la.agent);
    }
    open = o;
  }

  AX.showLastAnswer = function () {
    const la = AX.store.get('lastAnswer', null);
    if (!la) return;
    const targetHash = la.hash
      ? la.hash + (la.target && la.hash.startsWith('#reader') ? '?at=' + la.target : '')
      : null;

    if (targetHash && (!AX.state.route || AX.state.route.hash !== targetHash)) {
      AX.go(targetHash);
      setTimeout(() => showSavedAnswer(la), 350);
    } else {
      showSavedAnswer(la);
    }
  };

  // Replace prototype replaySummon so nothing ever invokes fake compose().
  AX.replaySummon = function (sid) {
    const s = A && A.get ? A.get(sid) : null;
    if (!s) return;
    showSavedAnswer({
      id: s.id,
      agent: s.agent,
      prompt: stripLeadingHandle(s.prompt),
      reply: extractTextFromSummon(s),
      gloss: s.residue && s.residue.gloss,
      target: s.anchor && s.anchor.ref,
      quote: s.anchor && s.anchor.quote,
      hash: AX.state.route ? AX.state.route.hash.split('?')[0] : '#reader',
    });
  };
})();

/* Explain in the Reader: one press on a chosen passage (or E on the whole page in view) streams a brief,
   spoiler-bounded explanation with no typing required. In scrolled reading with a wide left margin it stands
   beside the words; in facing pages or a narrow margin it opens in the shared leaf (js/leaf.js) on the
   passage's own page, never covering the chosen words. Closing leaves a quiet sign at the passage. */
import { A, agentName, api, putSummons } from './archive.js';
import { h, lead, md } from './dom.js';
import { openLeaf } from './leaf.js';
import { chosenModel, signatureParts } from './models.js';
import { announce, whyNow } from './pieces.js';
import { store } from './store.js';
import { askServer, newRun, stopRun } from './stream.js';
import { fetchAgents, knownAgentList, usableAgents } from './yours.js';

const WIDE_MARGIN = 200;
let active = null; // current open Explain session

const paragraphs = (text) =>
  String(text || '')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => h('p', { html: md(p).replace(/\n/g, '<br>') }));

const firstWords = (text, n = 22) => lead(String(text || '').replace(/\s+/g, ' ').trim(), n).lead;

function usualAgent(have) {
  const last = store.get('lastAgent', null);
  return have.includes(last) ? last : have[0] || null;
}

const highlight = typeof Highlight === 'function' ? new Highlight() : null;
if (highlight) CSS.highlights.set('explain-passage', highlight);

function setPassageHighlight(range) {
  if (!highlight) return;
  highlight.clear();
  if (range) {
    try { highlight.add(range); } catch {}
  }
}

/** Whether an Explain card or leaf is currently open. */
export const explainOpen = () => Boolean(active);

/** Closes the open Explain view (collapsing saved explanations to a quiet sign at the passage). */
export function closeExplain({ silent = false } = {}) {
  if (!active) return;
  active.close({ reason: 'api', silent });
}

/** Escape puts the answer away. Stop is a separate action. */
export function explainKey(e) {
  if (!active || e.key !== 'Escape') return false;
  e.preventDefault();
  e.stopPropagation();
  active.close({ reason: 'escape' });
  return true;
}

/** Quiet sign in the margin for a saved Explain thread; pressing it reopens the explanation. */
export function explainGloss(s, onOpen) {
  const turns = Array.isArray(s.turns) && s.turns.length
    ? s.turns
    : [{ by: s.agent || 'claude', text: Array.isArray(s.response) ? s.response.join('\n\n') : String(s.response || ''), status: 'done' }];
  const firstAns = turns.find((t) => t.by !== 'you' && t.text) || turns.find((t) => t.by !== 'you');
  const by = firstAns?.by || s.agent || 'claude';
  const snippet = firstWords(firstAns?.text || s.residue?.gloss || '', 18);
  const el = h(
    'div',
    { class: 'gloss ex-sign mk-agent', 'data-agent': by, 'data-explain': s.id },
    h(
      'button',
      {
        type: 'button',
        class: 'ex-sign-btn',
        'aria-label': `Open explanation by ${agentName(by)}`,
        onclick: (e) => {
          e.stopPropagation();
          onOpen?.(s, el);
        },
      },
      h('span', { class: 'ex-sign-who' }, h('b', { class: 'mk-name' }, agentName(by).replace(/ Code$/, '')), ' · Explained'),
      snippet ? h('span', { class: 'ex-sign-lead' }, snippet) : null,
    ),
  );
  el.says = `explain:${s.id}:${by}:${snippet}`;
  return el;
}

/**
 * Opens Explain on a passage (or the whole page in view) and streams the brief explanation immediately.
 *
 * opts:
 *   host          Reader `.reading-host` element
 *   P             active Reader chapter page object ({ id, col, left, items, blocks })
 *   flow          Reader flow controller ({ type, geo, add, drop, settle })
 *   workId        book work id
 *   sel           optional selection `{ parts: [{ block, el, start, end, quote }], range, quote }`
 *   wholePage     true when triggered by E with no selection
 *   visibleRange  `{ pageStart: { textId, block }, pageEnd: { textId, block } }`
 *   anchorFn      `() => DOMRect | null` for the chosen passage (or top visible block)
 *   boundsFn      `() => { left, right, top, bottom }` page-column bounds for facing pages
 *   from          element to return focus to on close
 *   saved         optional existing saved Explain thread to reopen instead of starting fresh
 *   onClose       `({ outside, from }) => void`
 */
export function openExplain(opts = {}) {
  if (active) active.close({ reason: 'replace', silent: true });

  const {
    host = document.body,
    P = null,
    flow = null,
    workId = null,
    sel = null,
    wholePage = false,
    visibleRange = null,
    anchorFn = null,
    boundsFn = null,
    from = document.activeElement,
    saved = null,
    onClose = null,
  } = opts;

  const firstPart = sel?.parts?.[0] || null;
  const lastPart = sel?.parts?.at(-1) || firstPart;
  const textId = saved?.anchor?.textId || firstPart?.el?.closest?.('.book')?.dataset.text || P?.id || visibleRange?.pageStart?.textId || null;
  const blockId = saved?.anchor?.block || saved?.anchor?.ref || firstPart?.block || visibleRange?.pageStart?.block || P?.chapter?.blocks?.[0]?.id || null;
  const quote = saved?.anchor?.quote || (!wholePage ? String(sel?.quote || '').trim() : '');
  const passageEnd = lastPart?.block
    ? { textId: lastPart.el?.closest?.('.book')?.dataset.text || textId, block: lastPart.block }
    : (blockId ? { textId, block: blockId } : null);

  const col = P?.col.getBoundingClientRect();
  const anchor = anchorFn?.();
  const spread = flow?.type.turned && flow.geo.spread;
  const side = spread && anchor && (anchor.left + anchor.right) > col.left + col.right ? 'right' : 'left';
  const margin = P?.[side]?.getBoundingClientRect();
  const hostBox = host.getBoundingClientRect();
  const available = spread && margin?.width
    ? (side === 'left' ? col.left - hostBox.left : hostBox.right - col.right) - 36
    : margin?.width || 0;
  const useLeaf = !P || !flow || available < WIDE_MARGIN || (flow.type.turned && !spread);

  const session = {
    id: saved?.id || null,
    workId: saved?.explain?.workId || workId || (textId ? A.get(textId)?.workId : null) || null,
    agent: saved?.agent || null,
    model: null,
    wholePage: Boolean(saved ? saved.explain?.wholePage : wholePage),
    turns: [],
    knows: null,
    knowsOpen: false,
    leftOut: new Set(),
    run: null,
    closed: false,
    leaf: null,
    marginItem: null,
    outsideOff: null,
    rootEl: null,
    bodyEl: null,
    footEl: null,
    headEl: null,
    followInput: null,
    noAgent: false,
  };

  if (saved) {
    const rawTurns = Array.isArray(saved.turns) && saved.turns.length
      ? saved.turns.map((t) => ({ ...t }))
      : [
          { id: 'turn-1', by: 'you', depth: 'brief', text: saved.prompt || 'Explain this passage', status: 'done' },
          { id: 'turn-2', by: saved.agent || 'claude', depth: 'brief', text: Array.isArray(saved.response) ? saved.response.join('\n\n') : String(saved.response || ''), status: 'done' },
        ];
    session.turns = rawTurns;
    const lastAgentTurn = [...rawTurns].reverse().find((t) => t.by !== 'you');
    if (lastAgentTurn?.knows) session.knows = lastAgentTurn.knows;
    if (lastAgentTurn?.by) session.agent = lastAgentTurn.by;
    if (lastAgentTurn?.model) session.model = lastAgentTurn.model;
  }

  const running = () => Boolean(session.run) || session.turns.some((t) => t.status === 'streaming');
  const hasMoreTurn = () => session.turns.some((t) => t.by !== 'you' && t.depth === 'more' && (t.status === 'done' || t.status === 'streaming'));
  const hasDoneBrief = () => session.turns.some((t) => t.by !== 'you' && t.status === 'done' && t.text);

  function stop() {
    if (session.run) session.run.stop();
  }

  function place() {
    if (session.closed) return;
    if (session.leaf) session.leaf.place();
    else if (P && flow) flow.settle(P);
  }

  async function loadKnows() {
    if (!session.workId) return;
    try {
      const res = await api('GET', `/api/works/${encodeURIComponent(session.workId)}/knows`);
      if (session.closed) return;
      session.leftOut = new Set((res?.leftOut || []).map((x) => x.ref));
      renderFoot();
    } catch {}
  }

  async function toggleLeaveOut(item, leaveOut) {
    if (!session.workId || !item?.ref) return;
    try {
      const res = await api('POST', `/api/works/${encodeURIComponent(session.workId)}/knows/leave-out`, {
        ref: item.ref,
        kind: item.kind || 'item',
        label: item.label || '',
        leaveOut,
      });
      if (session.closed) return;
      session.leftOut = new Set((res?.leftOut || []).map((x) => x.ref));
      renderFoot({ focusRef: item.ref });
    } catch {}
  }

  function renderHead() {
    if (session.closed) return;
    const by = session.agent || 'claude';
    const sig = signatureParts(by, session.model);
    const sigNode = h(
      'span',
      { class: 'ex-sig', 'data-agent': by },
      h('b', { class: 'mk-name' }, sig.agent),
      sig.model ? h('span', { class: 'ex-model-sig' }, ' · ' + sig.model) : null,
      session.wholePage ? h('span', { class: 'ex-scope' }, ' · This page') : null,
    );
    const stopBtn = running()
      ? h('button', { type: 'button', class: 'ex-stop', onclick: () => stop() }, 'Stop')
      : null;

    if (session.leaf) {
      session.leaf.setAgent(session.noAgent ? null : by);
      session.leaf.setHead(session.noAgent ? h('span', { class: 'ex-sig' }, 'Explain') : sigNode, stopBtn);
    } else if (session.headEl) {
      session.rootEl?.setAttribute('data-agent', session.noAgent ? '' : by);
      const closeBtn = h(
        'button',
        {
          type: 'button',
          class: 'ex-close',
          'aria-label': 'Close',
          title: 'Close (Esc)',
          onclick: () => close({ reason: 'button' }),
        },
        '×',
      );
      session.headEl.replaceChildren(
        h('div', { class: 'ex-head-left' }, session.noAgent ? h('span', { class: 'ex-sig' }, 'Explain') : sigNode, stopBtn),
        closeBtn,
      );
    }
  }

  function renderBody() {
    if (session.closed || !session.bodyEl) return;
    const nodes = [];

    if (session.noAgent) {
      nodes.push(
        h(
          'p',
          { class: 'ex-none' },
          'No agent chosen. ',
          h('a', { href: '#settings', onclick: () => close({ reason: 'nav' }) }, 'Choose one in Settings'),
        ),
      );
      session.bodyEl.replaceChildren(...nodes);
      place();
      return;
    }

    let shownAgentTurns = 0;
    for (let i = 0; i < session.turns.length; i++) {
      const t = session.turns[i];
      if (t.by === 'you') {
        if (t.depth === 'followup' && t.text) {
          nodes.push(h('p', { class: 'ex-q mk-you' }, t.text));
        }
        continue;
      }
      if (shownAgentTurns > 0 && t.depth === 'more') {
        nodes.push(h('hr', { class: 'ex-rule' }));
      }
      shownAgentTurns += 1;

      const wrap = h('div', { class: 'ex-turn', 'data-depth': t.depth || 'brief', 'data-turn': t.id });
      if (t.text) {
        wrap.append(...paragraphs(t.text));
      } else if (t.status === 'streaming') {
        wrap.append(h('span', { class: 'ans-pulse', role: 'img', 'aria-label': 'Explaining' }));
      }
      if (t.status === 'failed') {
        wrap.append(
          h('p', { class: 'ex-err' }, whyNow(t.error || 'No explanation came.', t.at)),
          !running()
            ? h('button', { type: 'button', class: 'ex-retry', onclick: () => sendDepth(t.depth || 'brief', t.retryPrompt || '') }, 'Try again')
            : null,
        );
      } else if (t.status === 'stopped' && !t.text && !running()) {
        wrap.append(
          h('p', { class: 'ex-err' }, 'Stopped.'),
          h('button', { type: 'button', class: 'ex-retry', onclick: () => sendDepth(t.depth || 'brief', t.retryPrompt || '') }, 'Try again'),
        );
      }
      nodes.push(wrap);
    }

    session.bodyEl.replaceChildren(...nodes);
    if (running() && session.leaf) {
      session.bodyEl.scrollTop = session.bodyEl.scrollHeight;
    }
    place();
  }

  function renderFoot({ focusRef = null, focusToggle = false } = {}) {
    if (session.closed) return;
    if (session.noAgent) {
      if (session.leaf) session.leaf.setFoot();
      else if (session.footEl) { session.footEl.replaceChildren(); session.footEl.hidden = true; }
      return;
    }

    const busy = running();
    const canAct = Boolean(session.id) && hasDoneBrief() && !busy;
    const rows = [];

    if (canAct) {
      const moreBtn = !hasMoreTurn()
        ? h(
            'button',
            {
              type: 'button',
              class: 'ex-more',
              onclick: () => sendDepth('more'),
            },
            'More',
          )
        : null;

      if (!session.followInput) {
        session.followInput = h('input', {
          type: 'text',
          class: 'ex-follow mk-you',
          placeholder: 'Ask a follow-up…',
          'aria-label': 'Follow-up question',
          autocomplete: 'off',
          onkeydown: (e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
              e.preventDefault();
              e.stopPropagation();
              const q = session.followInput.value.trim();
              if (q && !running()) {
                session.followInput.value = '';
                sendDepth('followup', q);
              }
            }
          },
        });
      }

      const answers = session.turns.filter(t => t.by !== 'you' && t.status === 'done' && t.text);
      const last = answers.at(-1);
      const keep = h('button', {
        type: 'button', class: 'ex-keep', disabled: !!last.kept,
        onclick: async () => {
          if (last.kept) return;
          last.kept = true;
          keep.disabled = true;
          const source = A.get(session.workId)?.title || A.get(textId)?.title || 'Reading';
          const content = [quote && '> ' + quote.replace(/\n/g, '\n> '),
            ...answers.map(t => t.text + '\n\n— ' + agentName(t.by)),
            '[' + source + '](#reader/' + textId + '?at=' + blockId + ')'].filter(Boolean).join('\n\n');
          try {
            await api('POST', '/api/notes/file', { title: 'Explanation — ' + source.slice(0, 80), content });
            keep.textContent = 'Kept';
            announce('Explanation kept in Notes.');
          } catch (err) {
            last.kept = false;
            keep.disabled = false;
            keep.textContent = 'Try again';
            announce(err.message);
          }
        },
      }, last.kept ? 'Kept' : 'Keep as note');
      rows.push(h('div', { class: 'ex-acts' }, moreBtn, keep, session.followInput));
    }

    const k = session.knows;
    if (k && k.summary) {
      const items = Array.isArray(k.items) ? k.items : [];
      const toggle = h(
        'button',
        {
          type: 'button',
          class: 'ex-knows-toggle',
          'aria-expanded': String(session.knowsOpen),
          onclick: () => {
            session.knowsOpen = !session.knowsOpen;
            if (session.knowsOpen && session.workId) loadKnows();
            renderFoot({ focusToggle: true });
          },
        },
        `knows: ${k.summary}`,
      );
      let list = null;
      if (session.knowsOpen && items.length > 0) {
        list = h(
          'ul',
          { class: 'ex-knows-list' },
          items.map((it) => {
            const isOut = Boolean(it.ref && session.leftOut.has(it.ref));
            const label = it.label || it.ref;
            const meta = it.place && !label.includes(it.place) ? it.place : '';
            const nameEl = it.href
              ? h('a', { class: 'ex-knows-link', href: it.href, onclick: () => close({ reason: 'nav' }) }, label)
              : h('span', { class: 'ex-knows-name' }, label);
            const outBtn = session.workId && it.ref
              ? h(
                  'button',
                  {
                    type: 'button',
                    class: 'ex-knows-out',
                    'data-ref': it.ref,
                    'aria-pressed': String(isOut),
                    onclick: () => toggleLeaveOut(it, !isOut),
                  },
                  isOut ? 'Put back' : 'Leave out',
                )
              : null;
            return h(
              'li',
              { class: 'ex-knows-item', ...(isOut ? { 'data-left-out': 'true' } : {}) },
              h('span', { class: 'ex-knows-what' }, nameEl, meta ? h('span', { class: 'ex-knows-place' }, meta) : null),
              outBtn,
            );
          }),
        );
      }
      rows.push(h('div', { class: 'ex-knows' + (session.knowsOpen ? ' is-open' : '') }, toggle, list));
    }

    if (session.leaf) {
      session.leaf.setFoot(...rows);
      session.leaf.place({ refit: canAct });
    } else if (session.footEl) {
      session.footEl.replaceChildren(...rows);
      session.footEl.hidden = rows.length === 0;
      if (P && flow) flow.settle(P);
    }

    const scope = session.leaf ? session.leaf.footEl : session.footEl;
    if (focusRef && scope) {
      scope.querySelector(`.ex-knows-out[data-ref="${CSS.escape(focusRef)}"]`)?.focus({ preventScroll: true });
    } else if (focusToggle && scope) {
      scope.querySelector('.ex-knows-toggle')?.focus({ preventScroll: true });
    }
  }

  function updateCorpusSummary(serverThread) {
    if (!session.id) return;
    const existing = A.get(session.id) || {};
    const firstAns = session.turns.find((t) => t.by !== 'you' && t.text) || session.turns.find((t) => t.by !== 'you');
    putSummons(session.id, {
      ...existing,
      id: session.id,
      kind: 'explain',
      agent: serverThread?.agent || session.agent || existing.agent || 'claude',
      date: serverThread?.date || existing.date || new Date().toLocaleDateString('sv'),
      anchor: serverThread?.anchor || existing.anchor || { workId: session.workId, textId, block: blockId, quote },
      explain: serverThread?.explain || existing.explain || { workId: session.workId, wholePage: session.wholePage },
      prompt: serverThread?.prompt || existing.prompt || (session.wholePage ? 'Explain this page' : 'Explain this passage'),
      response: firstAns?.text ? firstAns.text.split(/\n{2,}/) : (existing.response || []),
      turns: session.turns.map((t) => ({ ...t })),
      residue: serverThread?.residue || existing.residue || { gloss: firstWords(firstAns?.text || '', 24) },
    });
  }

  function putSignInMargin() {
    if (!session.id || !P || !flow || flow.pageOf(P.id) !== P) return;
    const hasText = session.turns.some((t) => t.by !== 'you' && t.text);
    if (!hasText) return;
    // Drop any previous sign for the same Explain thread on this page.
    for (const old of [...P.items.left, ...P.items.right].filter((it) => it.summons === session.id || it.el?.dataset?.explain === session.id)) {
      flow.drop(P, old.el);
    }
    const anchorEl = (blockId && P.blocks?.get?.(blockId)?.el) || P.col.querySelector('[data-block]') || P.col;
    const savedCopy = A.get(session.id) || {
      id: session.id,
      kind: 'explain',
      agent: session.agent || 'claude',
      anchor: { workId: session.workId, textId, block: blockId, quote },
      explain: { workId: session.workId, wholePage: session.wholePage },
      turns: session.turns.map((t) => ({ ...t })),
    };
    const signEl = explainGloss(savedCopy, (s, el) => {
      openExplain({
        ...opts,
        saved: A.get(s.id) || s,
        from: el,
        anchorFn: anchorFn || (() => anchorEl?.getBoundingClientRect?.() || null),
      });
    });
    flow.add(P, side, {
      el: signEl,
      anchor: anchorEl,
      block: blockId,
      quote,
      agent: session.agent || 'claude',
      kind: 'agent',
      summons: session.id,
    });
    flow.settle(P);
  }

  function sendDepth(depth = 'brief', promptText = '') {
    if (session.closed || running() || !session.agent) return;
    const agent = session.agent;
    const model = chosenModel(agent, 'reader');
    const cleanPrompt = String(promptText || '').trim();
    const qTurn = {
      id: 'you-' + session.turns.length,
      by: 'you',
      depth,
      text: cleanPrompt || (depth === 'more' ? 'More' : (session.wholePage ? 'Explain this page' : 'Explain this passage')),
      status: 'done',
    };
    const aTurn = {
      id: 'ans-' + (session.turns.length + 1),
      by: agent,
      depth,
      text: '',
      status: 'streaming',
      retryPrompt: cleanPrompt,
    };
    session.turns.push(qTurn, aTurn);
    renderHead();
    renderBody();
    renderFoot();

    const name = newRun();
    const ctrl = new AbortController();
    const run = {
      name,
      stop() {
        ctrl.abort();
        stopRun(name).catch(() => {});
        if (session.run === run) session.run = null;
        if (aTurn.status === 'streaming') aTurn.status = 'stopped';
        renderHead();
        renderBody();
        renderFoot();
      },
    };
    session.run = run;

    const payload = {
      run: name,
      agent,
      ...(model ? { model } : {}),
      place: 'reader',
      ...(cleanPrompt ? { prompt: cleanPrompt } : {}),
      ...(session.id ? { threadId: session.id } : {}),
      anchor: {
        ...(session.workId ? { workId: session.workId } : {}),
        ...(textId ? { textId } : {}),
        ...(blockId ? { block: blockId, ref: blockId } : {}),
        ...(quote ? { quote, chosen: !session.wholePage } : {}),
      },
      explain: {
        depth,
        wholePage: session.wholePage,
        ...(visibleRange?.pageStart ? { pageStart: visibleRange.pageStart } : {}),
        ...(visibleRange?.pageEnd ? { pageEnd: visibleRange.pageEnd } : {}),
        ...(passageEnd ? { passageEnd } : {}),
      },
    };

    const finish = (status, errMsg = '') => {
      if (session.run === run) session.run = null;
      aTurn.status = status;
      if (errMsg && status === 'failed') aTurn.error = errMsg;
      if (session.id) updateCorpusSummary(null);
      if (session.closed) {
        if (status === 'done') putSignInMargin();
        return;
      }
      renderHead();
      renderBody();
      renderFoot();
      if (status === 'done' && aTurn.text) announce(`${agentName(agent)}: ${firstWords(aTurn.text, 28)}`);
    };

    askServer('/api/summon', payload, {
      ctrl,
      otherwise: 'delta',
      onFail: (message, said) => {
        finish(said?.code === 'stopped' ? 'stopped' : 'failed', message || 'No explanation came.');
      },
      unfinished: () => finish(aTurn.text.trim() ? 'stopped' : 'failed', 'Connection ended.'),
      onEvent(kind, data) {
        if (kind === 'started' && data) {
          session.id = data.threadId || session.id;
          aTurn.id = data.turnId || aTurn.id;
          return false;
        }
        if (kind === 'delta') {
          const chunk = typeof data === 'string' ? data : data?.text || data?.delta || '';
          if (chunk) {
            aTurn.text += chunk;
            if (!session.closed) renderBody();
          }
          return false;
        }
        if (kind === 'done' && data) {
          const srvThread = data.thread || data.summon || null;
          session.id = srvThread?.id || session.id;
          if (data.turn?.id) aTurn.id = data.turn.id;
          if (data.turn?.model) { aTurn.model = data.turn.model; session.model = data.turn.model; }
          if (data.turn?.text && !aTurn.text) aTurn.text = data.turn.text;
          if (data.knows || data.turn?.knows) {
            session.knows = data.knows || data.turn?.knows;
            aTurn.knows = session.knows;
          }
          if (srvThread) updateCorpusSummary(srvThread);
          finish(aTurn.text.trim() ? 'done' : 'failed', 'The explanation was empty.');
          return true;
        }
        return false;
      },
    });
  }

  function close({ reason = 'close', outside = false, silent = false } = {}) {
    if (session.closed) return;
    session.closed = true;
    if (active === session) active = null;
    setPassageHighlight(null);
    session.outsideOff?.();
    session.outsideOff = null;
    if (session.leaf) {
      const lf = session.leaf;
      session.leaf = null;
      lf.destroy();
    }
    if (session.marginItem && P && flow) {
      flow.drop(P, session.marginItem.el);
      session.marginItem = null;
      flow.settle(P);
    }
    if (session.id) putSignInMargin();
    if (!silent) onClose?.({ reason, outside, from });
  }

  // Mount in either shared leaf (facing pages / narrow margin) or left margin (wide scrolled reading).
  if (useLeaf) {
    session.leaf = openLeaf({
      host,
      anchor: anchorFn,
      bounds: boundsFn,
      label: 'Explanation',
      className: 'ex-leaf',
      agent: session.agent || undefined,
      width: 380,
      focus: true,
      from,
      ignoreOutside: (target) => Boolean(target.closest?.('.selbar, .ex-sign')),
      onClose: ({ reason, outside }) => {
        if (!session.closed) close({ reason, outside });
      },
    });
    session.rootEl = session.leaf.el;
    session.bodyEl = session.leaf.bodyEl;
    session.footEl = session.leaf.footEl;
    session.headEl = session.leaf.headEl;
  } else {
    session.headEl = h('div', { class: 'ex-head' });
    session.bodyEl = h('div', { class: 'ex-body' });
    session.footEl = h('div', { class: 'ex-foot', hidden: true });
    session.rootEl = h(
      'aside',
      {
        class: 'ex-card even',
        role: 'dialog',
        'aria-label': 'Explanation',
        tabindex: '-1',
        'data-agent': session.agent || 'claude',
        onkeydown: (e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            close({ reason: 'escape' });
          }
        },
      },
      session.headEl,
      session.bodyEl,
      session.footEl,
    );
    const anchorEl = (blockId && P.blocks?.get?.(blockId)?.el) || P.col.querySelector('[data-block]') || P.col;
    // Drop existing sign for the same saved thread while expanded in margin.
    if (session.id) {
      for (const old of [...P.items.left, ...P.items.right].filter((it) => it.summons === session.id || it.el?.dataset?.explain === session.id)) {
        flow.drop(P, old.el);
      }
    }
    session.marginItem = {
      el: session.rootEl,
      rise(top) {
        const box = boundsFn?.();
        if (!box || top < box.top || top > box.bottom) return top;
        return Math.max(box.top, Math.min(top, box.bottom - session.rootEl.getBoundingClientRect().height - 30));
      },
      anchor: anchorEl,
      block: blockId,
      quote,
      kind: 'agent',
      open: true,
    };
    if (spread) {
      const gap = side === 'left' ? col.left - margin.right : margin.left - col.right;
      const zoom = flow.geo.scale || 1;
      session.rootEl.style[side === 'left' ? 'right' : 'left'] = (20 - gap) / zoom + 'px';
      session.rootEl.style[side] = 'auto';
      session.rootEl.style.width = Math.min(310, available / zoom) + 'px';
    }
    flow.add(P, side, session.marginItem);
    flow.settle(P);
    session.rootEl.focus({ preventScroll: true });

    const onOutside = (e) => {
      if (session.closed || !session.rootEl?.isConnected) return;
      if (session.rootEl.contains(e.target) || e.target.closest?.('.selbar, .ex-sign')) return;
      close({ reason: 'outside', outside: true });
    };
    setTimeout(() => {
      if (session.closed) return;
      document.addEventListener('pointerdown', onOutside, true);
      session.outsideOff = () => document.removeEventListener('pointerdown', onOutside, true);
    }, 0);
  }

  if (sel?.range && !wholePage) setPassageHighlight(sel.range);

  active = {
    close,
    running,
    stop,
    get id() { return session.id; },
  };

  renderHead();
  renderBody();
  renderFoot();

  if (saved) {
    // Refresh from server in case more turns or knows receipt exist on disk.
    if (session.id) {
      const count = session.turns.length;
      api('GET', `/api/conversations/${encodeURIComponent(session.id)}`)
        .then(({ conversation: c }) => {
          if (session.closed || session.turns.length !== count || !Array.isArray(c?.turns)) return;
          session.turns = c.turns.map((t) => ({ ...t }));
          const lastA = [...session.turns].reverse().find((t) => t.by !== 'you');
          if (lastA?.knows) session.knows = lastA.knows;
          if (lastA?.by) session.agent = lastA.by;
          if (lastA?.model) session.model = lastA.model;
          renderHead();
          renderBody();
          renderFoot();
        })
        .catch(() => {});
    }
    return active;
  }

  // Pick the user's chosen agent and start streaming immediately (no typing required!).
  const startWithAgents = (list) => {
    if (session.closed) return;
    const have = usableAgents(list || []);
    const chosen = usualAgent(have);
    if (!chosen) {
      session.noAgent = true;
      renderHead();
      renderBody();
      renderFoot();
      return;
    }
    session.agent = chosen;
    sendDepth('brief');
  };

  const cached = knownAgentList();
  if (cached) startWithAgents(cached);
  else fetchAgents().then(startWithAgents).catch(() => startWithAgents([]));

  return active;
}

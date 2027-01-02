/* Quick question at the chosen words: one line, Enter, a short answer in the shared leaf,
   signed with agent and reported model, with "Ask <Stronger>" and "Keep". Gone on Esc unless kept. */
import { A, agentName, api, putSummons, refresh } from './archive.js';
import { emit } from './bus.js';
import { addressee, withoutHandle } from './card.js';
import { h } from './dom.js';
import { openLeaf } from './leaf.js';
import { renderAnswerInto } from './mind/answer-md.js';
import { chosenModel, closeModelPicker, escalatedKinds, rememberEscalation, signatureParts } from './models.js';
import { announce, toast, whyNow } from './pieces.js';
import { state } from './state.js';
import { askServer, newRun, stopRun } from './stream.js';
import { addressedAgent, agentListNow, fetchAgents, isAgentSignedOut, readyAgents, signedOutNotice, toAgentsSettings, unresolvedHandleNotice } from './yours.js';

const shutName = (ref) => (ref.startsWith('note:') ? ref.slice(5).split('/').at(-1).replace(/\.md$/i, '') : A.get(ref) ? A.label(ref) : 'This');
const plainAgent = (id) => agentName(id).replace(/ Code$/, '');
const cleanText = (s) => String(s || '').replace(/\u00ad/g, '');
const normText = (s) => cleanText(s).replace(/\s+/g, ' ').trim().toLowerCase();

const MAX_QUICK_CACHE = 80;
const quickCache = new Map();

function anchorMatchKey(a) {
  if (!a || typeof a !== 'object') return '';
  const block = a.block || a.ref || a.textId || (Array.isArray(a.refs) ? a.refs.join(',') : '');
  const quote = normText(a.quote);
  const start = Number.isInteger(a.start) ? String(a.start) : '';
  const end = Number.isInteger(a.end) ? String(a.end) : (start !== '' && a.quote ? String(Number(start) + cleanText(a.quote).length) : '');
  return [block, start, end, quote].join('\x1f');
}

function rememberQuick(anchorPayload, question, entry) {
  const k = anchorMatchKey(anchorPayload) + '\x1e' + normText(question);
  if (!k || !entry?.answer) return;
  quickCache.delete(k);
  quickCache.set(k, { ...entry });
  if (quickCache.size > MAX_QUICK_CACHE) {
    const first = quickCache.keys().next().value;
    if (first !== undefined) quickCache.delete(first);
  }
}

function forgetQuick(anchorPayload, question) {
  const k = anchorMatchKey(anchorPayload) + '\x1e' + normText(question);
  if (k) quickCache.delete(k);
}

function conversationHasMoreTurns(s) {
  if (!s || typeof s !== 'object') return false;
  if (Array.isArray(s.two) && s.two.length > 1) return true;
  if (Array.isArray(s.followups) && s.followups.length > 0) return true;
  if (Array.isArray(s.turns)) {
    const youCount = s.turns.filter(t => t && t.by === 'you').length;
    const agentCount = s.turns.filter(t => t && t.by !== 'you' && String(t.text || '').trim()).length;
    if (youCount > 1 || agentCount > 1) return true;
  }
  return false;
}

function findExistingQuick(anchorPayload, question) {
  const wantQ = normText(question);
  const wantKey = anchorMatchKey(anchorPayload);
  if (!wantQ || !wantKey) return null;
  const cached = quickCache.get(wantKey + '\x1e' + wantQ);
  if (cached?.answer) {
    if (cached.id) {
      const live = A.get(cached.id);
      if (live) return { ...cached, hasMoreTurns: conversationHasMoreTurns(live) };
      if (cached.kept) quickCache.delete(wantKey + '\x1e' + wantQ);
      else return { ...cached, hasMoreTurns: false };
    } else {
      return { ...cached, hasMoreTurns: false };
    }
  }
  const list = Array.isArray(A.summons) ? A.summons : [];
  const wantBlock = anchorPayload?.block || anchorPayload?.ref || anchorPayload?.textId || '';
  const wantQuote = normText(anchorPayload?.quote);
  const wantStart = Number.isInteger(anchorPayload?.start) ? anchorPayload.start : null;
  const wantEnd = Number.isInteger(anchorPayload?.end)
    ? anchorPayload.end
    : (wantStart != null && anchorPayload?.quote ? wantStart + cleanText(anchorPayload.quote).length : null);
  for (let i = list.length - 1; i >= 0; i--) {
    const s = list[i];
    if (!s || s.kind === 'explain' || normText(s.prompt) !== wantQ) continue;
    const sa = s.anchor || {};
    if ((sa.block || sa.ref || sa.textId || '') !== wantBlock) continue;
    if (normText(sa.quote) !== wantQuote) continue;
    const sStart = Number.isInteger(sa.start) ? sa.start : null;
    const sEnd = Number.isInteger(sa.end)
      ? sa.end
      : (sStart != null && sa.quote ? sStart + cleanText(sa.quote).length : null);
    if (wantStart != null && sStart != null && (sStart !== wantStart || (wantEnd != null && sEnd != null && sEnd !== wantEnd))) continue;
    const ansText = Array.isArray(s.response) ? s.response.join('\n\n').trim() : String(s.response || '').trim();
    if (!ansText) continue;
    return {
      id: s.id || null,
      agent: s.agent || null,
      model: s.model || null,
      answer: ansText,
      route: null,
      kept: true,
      escalated: false,
      hasMoreTurns: conversationHasMoreTurns(s),
    };
  }
  return null;
}

let active = null;
let savedDraft = '';
let unloading = false;
if (typeof addEventListener === 'function') {
  for (const ev of ['beforeunload', 'pagehide']) addEventListener(ev, () => { unloading = true; });
}
const cleanDraft = (s) => String(s || '').replace(/\r\n?/g, '\n').trim();
const takeDraft = () => { const prev = savedDraft; savedDraft = ''; return prev; };
const mergeDraft = (...parts) => parts.map(cleanDraft).filter(Boolean).join('\n');

export const quickAskOpen = () => Boolean(active);

export function closeQuickAsk() {
  if (!active) return;
  const cur = active;
  active = null;
  cur.leaf.close({ reason: 'api', immediate: true });
}

/**
 * Open a compact Quick Ask leaf right at the chosen words.
 *
 * Options:
 *   agent         taken agent id (or null if none)
 *   anchor        () => DOMRect of the chosen words
 *   bounds        () => DOMRect of the page the words stand on
 *   anchorPayload server anchor object ({ textId, block, quote } or { ref, quote })
 *   place         surface name ('reader', etc.)
 *   from          element to return focus to on close
 *   onKeep        (savedThread) => void — called when the reader clicks Keep
 *   onClose       ({ kept }) => void
 */
export function startQuickAsk({ agent, anchor, bounds, preferMargin = false, preferFacing = false, marginRects = null, initialWords = null, oneShotAgent = null, onDraftChange = null, onSent = null, onSaveDraft = null, onAskAnyway = null, onReady = null, anchorPayload, book, place = 'reader', from = null, onKeep, onRemove, onOpenConversation, onClose } = {}) {
  closeQuickAsk();
  closeModelPicker(false);

  let hadDraft = false;
  const persistDraft = (words) => {
    const clean = cleanDraft(words);
    if (clean) {
      hadDraft = true;
      if (onSaveDraft) onSaveDraft(clean);
      else savedDraft = mergeDraft(clean, savedDraft);
    } else if (hadDraft) {
      hadDraft = false;
      if (onSaveDraft) onSaveDraft('');
    }
  };

  if (!agent) {
    persistDraft(mergeDraft(initialWords, takeDraft()));
    let leaf;
    const onFocus = async () => {
      if (!leaf?.open) return;
      const list = await fetchAgents({ force: true }).catch(() => null);
      if (!leaf?.open || !list) return;
      const ready = readyAgents(list);
      if (ready.length && (onReady || onAskAnyway)) {
        leaf.close({ reason: 'api' });
        (onReady || onAskAnyway)(ready[0]);
      }
    };
    addEventListener('focus', onFocus);
    leaf = openLeaf({
      anchor,
      bounds,
      preferMargin,
      preferFacing,
      marginRects,
      label: 'Quick question',
      className: 'qk-leaf',
      width: 340,
      body: h('p', { class: 'qk-none' }, toAgentsSettings(() => leaf.close({ reason: 'api' }), agentListNow(), {
        onAskAnyway: onAskAnyway ? (id) => { leaf.close({ reason: 'api' }); onAskAnyway(id); } : null,
      })),
      from,
      onClose: () => {
        removeEventListener('focus', onFocus);
        if (active?.leaf === leaf) active = null;
        onClose?.({ kept: false });
      },
    });
    active = { leaf };
    return active;
  }

  let run = null;
  let lastQuestion = '';
  let lastRawQuestion = '';
  let lastAnswer = '';
  let lastModel = null;
  let lastRoute = null;
  let kept = false;
  let keptId = null;
  let hasMoreTurns = false;
  let escalated = false;
  let reused = false;
  let removing = false;
  let failed = false;
  let signedOutAgent = null;
  let handleNotice = false;
  let resolvingList = false;

  const line = h('textarea', {
    rows: '1',
    class: 'qk-line mk-you',
    placeholder: 'Quick question',
    'aria-label': 'Quick question',
    autocomplete: 'off',
    spellcheck: 'true',
  });
  line.value = mergeDraft(initialWords, takeDraft());
  hadDraft = Boolean(cleanDraft(line.value));
  const fitLine = () => {
    line.style.height = 'auto';
    if (line.scrollHeight > 0) line.style.height = Math.min(120, line.scrollHeight) + 'px';
  };
  let allowOnce = oneShotAgent || null;
  const showSignedOut = (id, retryOpts = null) => {
    signedOutAgent = id;
    errorEl.replaceChildren(signedOutNotice(id, {
      onLeave: () => leaf.close({ reason: 'api' }),
      onAskAnyway: (chosenId) => {
        signedOutAgent = null;
        errorEl.hidden = true;
        errorEl.textContent = '';
        ask(line.value, { ...(retryOpts || {}), allowAgent: chosenId });
      },
    }));
    errorEl.hidden = false;
    leaf.place();
  };
  const onFocusSignedOut = async () => {
    if (!signedOutAgent || !leaf?.open) return;
    const list = await fetchAgents({ force: true }).catch(() => null);
    if (!leaf?.open || !list || !signedOutAgent) return;
    const addr = addressedAgent(line.value, list);
    if (!addr.signedOut) {
      signedOutAgent = null;
      errorEl.hidden = true;
      errorEl.textContent = '';
      if (addr.agent) {
        agent = addr.agent;
        answerEl.dataset.agent = addr.agent;
        leaf.setAgent(addr.agent);
      }
      leaf.place();
    }
  };
  addEventListener('focus', onFocusSignedOut);
  line.addEventListener('input', () => {
    fitLine();
    if (cleanDraft(line.value)) {
      hadDraft = true;
      onDraftChange?.(line.value);
    } else if (hadDraft) {
      hadDraft = false;
      onDraftChange?.('');
    }
    const listNow = agentListNow();
    const addr = listNow ? addressedAgent(line.value, listNow) : { agent: null, signedOut: false, unresolved: false, text: line.value.trim() };
    if (addr.signedOut) {
      handleNotice = false;
      showSignedOut(addr.agent);
    } else if (addr.unresolved) {
      signedOutAgent = null;
      handleNotice = true;
      errorEl.textContent = unresolvedHandleNotice(addr);
      errorEl.hidden = false;
      leaf.place();
    } else {
      if (signedOutAgent || handleNotice) {
        signedOutAgent = null;
        handleNotice = false;
        errorEl.hidden = true;
        errorEl.textContent = '';
        leaf.place();
      }
      if (addr.agent && addr.agent !== agent) {
        agent = addr.agent;
        answerEl.dataset.agent = addr.agent;
        leaf.setAgent(addr.agent);
      }
    }
  });
  line.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      ask(line.value);
    }
  });
  const sendBtn = h('button', { type: 'submit', class: 'mbt qk-send' }, 'Ask');
  const form = h('form', { class: 'qk-form' }, line, sendBtn);
  const questionEl = h('p', { class: 'qk-q mk-you', hidden: true });
  const answerEl = h('div', { class: 'qk-ans mk-agent', 'data-agent': agent, hidden: true });
  const errorEl = h('p', { class: 'qk-err', role: 'alert', hidden: true });
  const retryRow = h('div', { class: 'qk-retry', hidden: true });

  const body = h('div', { class: 'qk-body' }, form, questionEl, answerEl, errorEl, retryRow);

  const leaf = openLeaf({
    anchor,
    bounds,
    preferMargin,
    preferFacing,
    marginRects,
    label: 'Quick question',
    className: 'qk-leaf',
    agent,
    width: 424,
    body,
    focus: line,
    from,
    onKey(e) {
      if (e.key === 'Escape' && run) {
        e.preventDefault();
        e.stopPropagation();
        stopActive();
        return true;
      }
      return false;
    },
    onClose() {
      removeEventListener('focus', onFocusSignedOut);
      if (run) stopActive();
      if (!lastQuestion) persistDraft(line.value);
      else if (failed && !lastAnswer) persistDraft(lastRawQuestion || lastQuestion);
      if (active?.leaf === leaf) active = null;
      onClose?.({ kept });
    },
  });
  fitLine();

  async function removeQuick() {
    if (run || removing) return;
    if (!keptId) {
      forgetQuick(anchorPayload, lastQuestion);
      leaf.close({ reason: 'remove' });
      return;
    }
    removing = true;
    const id = keptId;
    try {
      await api('DELETE', `/api/conversations/${encodeURIComponent(id)}`);
    } catch (e) {
      removing = false;
      errorEl.textContent = e?.message || 'Could not remove this answer.';
      errorEl.hidden = false;
      leaf.place();
      return;
    }
    forgetQuick(anchorPayload, lastQuestion);
    kept = false;
    keptId = null;
    putSummons(id, null);
    onRemove?.(id);
    emit('archive:changed', { changes: [{ kind: 'summons', id }] });
    leaf.close({ reason: 'remove' });
    refresh().catch(() => {});
    state.place?.follow?.();
    toast('Removed.', 7000, {
      label: 'Step back',
      run: async () => {
        try {
          const { conversation } = await api('POST', `/api/conversations/${encodeURIComponent(id)}/restore`);
          if (conversation) putSummons(id, conversation);
          emit('archive:changed', { changes: [{ kind: 'summons', id }] });
          await refresh().catch(() => {});
          state.place?.follow?.();
          announce('Put back.');
        } catch (err) {
          toast(err?.message || 'Could not put this back.', 6000);
        }
      },
    }, { keepAcrossPlaces: true });
  }

  function stopActive() {
    if (!run) return;
    const r = run;
    run = null;
    r.ctrl.abort();
    stopRun(r.name).catch(() => {});
    if (!lastAnswer) {
      questionEl.hidden = true;
      form.hidden = false;
      line.focus({ preventScroll: true });
    } else {
      errorEl.textContent = 'Stopped.';
      errorEl.hidden = false;
      retryRow.replaceChildren(
        h('button', { type: 'button', class: 'mbt', onclick: () => ask(lastQuestion, { trigger: 'quick', quick: true, fresh: true }) }, 'Try again'),
        h('button', { type: 'button', class: 'mbt qk-remove', onclick: removeQuick }, 'Remove'),
      );
      retryRow.hidden = false;
    }
    drawFoot();
  }

  function drawFoot() {
    if (!lastAnswer && !run) {
      leaf.setFoot();
      leaf.place();
      return;
    }
    const sig = signatureParts(agent, lastModel);
    const sigEl = h('span', { class: 'qk-sig', 'data-agent': agent },
      h('b', { class: 'mk-name' }, sig.agent),
      sig.model ? h('span', { class: 'dl-model-sig' }, ' · ' + sig.model) : null,
    );
    const acts = [];
    if (run) {
      acts.push(h('button', { type: 'button', class: 'mbt', onclick: stopActive }, 'Stop'));
    } else if (lastAnswer) {
      if (reused) {
        acts.push(h('button', {
          type: 'button',
          class: 'mbt qk-again',
          onclick: () => ask(lastQuestion, { trigger: 'quick', quick: true, fresh: true }),
        }, 'Ask again'));
      }
      if (!escalated && lastRoute?.strongerModel) {
        const upLabel = lastRoute?.strongerLabel ? `Ask ${lastRoute.strongerLabel}` : 'Ask a stronger one';
        acts.push(h('button', {
          type: 'button',
          class: 'mbt qk-up',
          onclick: () => {
            if (lastRoute?.kind) rememberEscalation(lastRoute.kind, book);
            escalated = true;
            ask(lastQuestion, { trigger: 'stronger', quick: false, fresh: true });
          },
        }, upLabel));
      }
      const keepBtn = h('button', {
        type: 'button',
        class: 'mbt qk-keep',
        disabled: kept,
        onclick: async () => {
          if (kept) return;
          keepBtn.disabled = true;
          try {
            const res = await api('POST', '/api/conversations/keep', {
              agent,
              model: lastModel,
              prompt: lastQuestion,
              response: lastAnswer,
              anchor: anchorPayload,
              place,
            });
            const saved = res.conversation || res.summon;
            kept = true;
            keptId = saved?.id || null;
            rememberQuick(anchorPayload, lastQuestion, { id: keptId, agent, model: lastModel, answer: lastAnswer, route: lastRoute, kept: true, escalated });
            keepBtn.textContent = 'Kept';
            onKeep?.(saved);
            drawFoot();
            announce('Kept in the margin.');
          } catch (e) {
            keepBtn.disabled = false;
            errorEl.textContent = e?.message || 'Could not keep this answer.';
            errorEl.hidden = false;
            leaf.place();
          }
        },
      }, kept ? 'Kept' : 'Keep');
      acts.push(keepBtn);
      if (keptId && hasMoreTurns) {
        acts.push(h('button', {
          type: 'button',
          class: 'mbt qk-open-thread',
          onclick: () => {
            const id = keptId;
            leaf.close({ reason: 'open-thread' });
            onOpenConversation?.(id);
          },
        }, 'Open conversation'));
      } else {
        acts.push(h('button', { type: 'button', class: 'mbt qk-remove', onclick: removeQuick }, 'Remove'));
      }
    }
    leaf.setFoot(h('div', { class: 'qk-foot' }, sigEl, h('div', { class: 'qk-acts' }, ...acts)));
    leaf.place({ refit: true });
  }

  async function ask(prompt, { trigger = 'quick', quick = true, modelOverride = undefined, fresh = false, allowAgent = null } = {}) {
    if (run || resolvingList) return;
    const raw = cleanDraft(prompt);
    if (!raw) { line.focus(); return; }
    let list = agentListNow();
    if (!list) {
      resolvingList = true;
      try { list = await fetchAgents(); } catch { list = null; }
      resolvingList = false;
      if (!leaf?.open || run) return;
      if (!form.hidden && cleanDraft(line.value) !== raw) return;
    }
    const allow = allowAgent || allowOnce;
    const addr = addressedAgent(raw, list);
    if (addr.signedOut && addr.agent !== allow) {
      handleNotice = false;
      showSignedOut(addr.agent, { trigger, quick, modelOverride, fresh });
      line.focus();
      return;
    }
    if (addr.unresolved) {
      signedOutAgent = null;
      handleNotice = true;
      errorEl.textContent = unresolvedHandleNotice(addr);
      errorEl.hidden = false;
      leaf.place();
      line.focus();
      return;
    }
    const targetAgent = addr.agent || agent;
    if (list && isAgentSignedOut(targetAgent, list) && targetAgent !== allow) {
      handleNotice = false;
      showSignedOut(targetAgent, { trigger, quick, modelOverride, fresh });
      line.focus();
      return;
    }
    allowOnce = null;
    signedOutAgent = null;
    handleNotice = false;
    if (addr.agent) {
      agent = addr.agent;
      answerEl.dataset.agent = addr.agent;
      leaf.setAgent(addr.agent);
    }
    const q = addr.text;
    if (!q) { line.focus(); return; }
    savedDraft = '';
    lastRawQuestion = raw;
    lastQuestion = q;
    failed = false;
    if (!fresh && trigger === 'quick' && quick && modelOverride === undefined) {
      const hit = findExistingQuick(anchorPayload, q);
      if (hit) {
        if (hit.agent) {
          agent = hit.agent;
          answerEl.dataset.agent = agent;
          leaf.setAgent(agent);
        }
        lastAnswer = hit.answer;
        lastModel = hit.model || null;
        lastRoute = hit.route || null;
        kept = Boolean(hit.kept);
        keptId = hit.id || null;
        hasMoreTurns = Boolean(hit.hasMoreTurns);
        escalated = Boolean(hit.escalated);
        reused = true;
        form.hidden = true;
        questionEl.textContent = q;
        questionEl.hidden = false;
        errorEl.hidden = true;
        retryRow.hidden = true;
        retryRow.replaceChildren();
        answerEl.hidden = false;
        renderAnswerInto(answerEl, lastAnswer);
        hadDraft = false;
        onSent?.();
        drawFoot();
        announce(`${agentName(agent)} answered earlier.`);
        return;
      }
    }
    lastAnswer = '';
    lastModel = null;
    kept = false;
    keptId = null;
    hasMoreTurns = false;
    reused = false;
    form.hidden = true;
    questionEl.textContent = q;
    questionEl.hidden = false;
    errorEl.hidden = true;
    retryRow.hidden = true;
    retryRow.replaceChildren();
    answerEl.hidden = false;
    const waitTitle = (anchorPayload?.textId && A.get(anchorPayload.textId)?.title) || (anchorPayload?.ref?.startsWith('note:') ? shutName(anchorPayload.ref) : '');
    answerEl.replaceChildren(h('span', { class: 'dl-wait ans-pulse', role: 'status' }, waitTitle ? ['Reads ', h('i', null, waitTitle)] : 'Reads this passage'));

    const name = newRun();
    const ctrl = new AbortController();
    run = { name, ctrl };
    hadDraft = false;
    onSent?.();
    drawFoot();

    const chosen = modelOverride !== undefined ? modelOverride : chosenModel(agent, place);
    const payload = {
      run: name,
      agent,
      ...(chosen ? { model: chosen } : {}),
      prompt: q,
      anchor: anchorPayload,
      place,
      quick,
      trigger,
      ephemeral: true,
      escalatedKinds: escalatedKinds(book),
      allowRearrange: false,
      useMcp: false,
    };

    askServer('/api/summon', payload, {
      ctrl,
      otherwise: 'delta',
      onFail(message, said) {
        if (run?.name !== name) return;
        run = null;
        if (!lastAnswer) failed = true;
        answerEl.hidden = !lastAnswer;
        const buttons = [];
        if (said?.private) {
          const shut = said.private;
          errorEl.textContent = shutName(shut) + ' is private.';
          let opening = false;
          buttons.push(h('button', {
            type: 'button',
            class: 'mbt',
            onclick: async () => {
              if (opening) return;
              opening = true;
              try {
                const { letRead } = await import('./places/agents-see.js');
                await letRead(shut, shutName(shut));
                ask(q, { trigger, quick, modelOverride });
              } catch (err) {
                errorEl.textContent = err?.message || 'Could not allow agents to read this item.';
                retryRow.replaceChildren(h('button', {
                  type: 'button',
                  class: 'mbt',
                  onclick: () => ask(q, { trigger, quick, modelOverride }),
                }, 'Try again'));
                drawFoot();
              } finally {
                opening = false;
              }
            },
          }, 'Agents may read it'));
        } else if (said?.leftOut) {
          const item = said.leftOut;
          errorEl.textContent = `${item.label || 'This'} is left out for this book.`;
          let putting = false;
          buttons.push(h('button', {
            type: 'button',
            class: 'mbt',
            onclick: async () => {
              if (putting) return;
              putting = true;
              try {
                await api('POST', `/api/works/${encodeURIComponent(item.workId)}/knows/leave-out`, {
                  ref: item.ref,
                  kind: item.kind,
                  label: item.label || '',
                  leaveOut: false,
                });
                ask(q, { trigger, quick, modelOverride });
              } catch (err) {
                errorEl.textContent = err?.message || 'Could not put this item back.';
                retryRow.replaceChildren(h('button', {
                  type: 'button',
                  class: 'mbt',
                  onclick: () => ask(q, { trigger, quick, modelOverride }),
                }, 'Try again'));
                drawFoot();
              } finally {
                putting = false;
              }
            },
          }, 'Put back'));
        } else {
          errorEl.textContent = whyNow(message || 'No answer came.', said?.at);
          if (said?.code === 'model_unavailable') {
            buttons.push(h('button', {
              type: 'button',
              class: 'mbt',
              onclick: () => ask(q, { trigger, quick, modelOverride: '' }),
            }, `Ask again as in ${agentName(agent)}`));
          }
          buttons.push(h('button', {
            type: 'button',
            class: 'mbt',
            onclick: () => ask(q, { trigger, quick, modelOverride }),
          }, 'Try again'));
          const others = readyAgents(agentListNow() || []).filter((id) => id !== agent);
          for (const otherId of others) {
            buttons.push(h('button', {
              type: 'button',
              class: 'mbt mk-name',
              'data-agent': otherId,
              onclick: () => {
                agent = otherId;
                answerEl.dataset.agent = otherId;
                leaf.setAgent(otherId);
                ask(q, { trigger, quick, modelOverride: undefined });
              },
            }, 'Ask ' + plainAgent(otherId)));
          }
        }
        buttons.push(h('button', { type: 'button', class: 'mbt qk-remove', onclick: removeQuick }, 'Remove'));
        errorEl.hidden = false;
        retryRow.replaceChildren(...buttons);
        retryRow.hidden = false;
        if (!lastAnswer && !unloading) persistDraft(lastRawQuestion || lastQuestion);
        drawFoot();
      },
      unfinished() {
        if (run?.name !== name) return;
        run = null;
        if (!lastAnswer) {
          failed = true;
          errorEl.textContent = 'No answer came.';
          errorEl.hidden = false;
          if (!unloading) persistDraft(lastRawQuestion || lastQuestion);
          retryRow.replaceChildren(
            h('button', { type: 'button', class: 'mbt', onclick: () => ask(q, { trigger, quick, modelOverride }) }, 'Try again'),
            h('button', { type: 'button', class: 'mbt qk-remove', onclick: removeQuick }, 'Remove'),
          );
          retryRow.hidden = false;
        }
        drawFoot();
      },
      onEvent(kind, data) {
        if (run?.name !== name) return true;
        if (kind === 'delta') {
          const chunk = typeof data === 'string' ? data : (data?.text || data?.delta || '');
          if (chunk) {
            lastAnswer += chunk;
            renderAnswerInto(answerEl, lastAnswer);
            leaf.place();
          }
          return false;
        }
        if (kind === 'done') {
          run = null;
          const turn = data?.turn || {};
          if (turn.text) lastAnswer = turn.text;
          if (turn.model) lastModel = turn.model;
          if (data?.route) lastRoute = data.route;
          if (lastAnswer) {
            rememberQuick(anchorPayload, lastQuestion, { agent, model: lastModel, answer: lastAnswer, route: lastRoute, kept, escalated });
          }
          renderAnswerInto(answerEl, lastAnswer);
          onSent?.();
          drawFoot();
          announce(`${agentName(agent)} answered.`);
          return true;
        }
        return false;
      },
    });
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    ask(line.value);
  });

  active = { leaf, stop: stopActive };
  return active;
}

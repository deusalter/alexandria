/* Quick question at the chosen words: one line, Enter, a short answer in the shared leaf,
   signed with agent and reported model, with "Ask <Stronger>" and "Keep". Closing while waiting lets the answer go on. */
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
import { addressedAgent, agentListNow, fetchAgents, isAgentSignedOut, knownAgentList, readyAgents, signedOutNotice, toAgentsSettings, unresolvedHandleNotice, usableAgents } from './yours.js';

const shutName = (ref) => (ref.startsWith('note:') ? ref.slice(5).split('/').at(-1).replace(/\.md$/i, '') : A.get(ref) ? A.label(ref) : 'This');
const plainAgent = (id) => agentName(id).replace(/ Code$/, '');
const cleanText = (s) => String(s || '').replace(/\u00ad/g, '');
const normText = (s) => cleanText(s).replace(/\s+/g, ' ').trim().toLowerCase();

const MAX_QUICK_CACHE = 80;
const quickCache = new Map();
const MAX_PENDING_QUICK = 20;
const pendingSessions = []; // running or unseen quick sessions: closing the leaf never discards them

function placeMatchKey(place, anchorPayload, book) {
  return [place || 'reader', anchorPayload?.textId || anchorPayload?.ref || book || ''].join('\x1f');
}

function rememberPending(session) {
  const idx = pendingSessions.indexOf(session);
  if (idx >= 0) pendingSessions.splice(idx, 1);
  pendingSessions.push(session);
  while (pendingSessions.length > MAX_PENDING_QUICK) {
    const drop = pendingSessions.findIndex((s) => s.status !== 'running');
    pendingSessions.splice(drop >= 0 ? drop : 0, 1);
  }
}

function dropPending(session) {
  const idx = pendingSessions.indexOf(session);
  if (idx >= 0) pendingSessions.splice(idx, 1);
}

function findPendingSession({ resumeSession = null, anchorPayload = null, place = 'reader', book = null, chosen = false } = {}) {
  if (resumeSession) return resumeSession;
  const wantAnchor = anchorMatchKey(anchorPayload);
  if (wantAnchor) {
    for (let i = pendingSessions.length - 1; i >= 0; i--) {
      const s = pendingSessions[i];
      if ((s.status === 'running' || !s.seen) && s.anchorKey === wantAnchor) return s;
    }
  }
  if (!chosen) {
    const wantPlace = placeMatchKey(place, anchorPayload, book);
    for (let i = pendingSessions.length - 1; i >= 0; i--) {
      const s = pendingSessions[i];
      if ((s.status === 'running' || !s.seen) && s.placeKey === wantPlace) return s;
    }
  }
  return null;
}

export function peekPendingQuick(opts = {}) {
  return findPendingSession(opts);
}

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
const hasDraftLine = (haystack, needle) => Boolean(needle) && ('\n' + cleanDraft(haystack) + '\n').includes('\n' + cleanDraft(needle) + '\n');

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
export function startQuickAsk({ agent, anchor, bounds, preferMargin = false, preferFacing = false, marginRects = null, initialWords = null, failedDraft = null, draftKept = false, oneShotAgent = null, getDraft = null, onDraftChange = null, onSent = null, onSaveDraft = null, onAskAnyway = null, onReady = null, anchorPayload, book, place = 'reader', chosen = false, resumeSession = null, onReopen = null, from = null, onKeep, onRemove, onOpenConversation, onClose } = {}) {
  closeQuickAsk();
  closeModelPicker(false);

  const restored = findPendingSession({ resumeSession, anchorPayload, place, book, chosen });
  if (restored) {
    if (restored.agent) agent = restored.agent;
    if (restored.anchorPayload) anchorPayload = restored.anchorPayload;
    if (restored.book) book = restored.book;
    if (restored.place) place = restored.place;
  }

  let hadDraft = false;
  let editingDraft = !restored;
  const offerDraft = (words, failInfo = null) => {
    const clean = cleanDraft(words);
    if (!clean) return;
    if (onSaveDraft) onSaveDraft(clean, failInfo);
    else savedDraft = hasDraftLine(savedDraft, clean) ? savedDraft : mergeDraft(clean, savedDraft);
  };
  const syncBoxDraft = (words, opts = undefined) => {
    if (!editingDraft) return;
    const clean = cleanDraft(words);
    if (clean) {
      hadDraft = true;
      if (onDraftChange) onDraftChange(clean, opts);
      else savedDraft = clean;
    } else if (hadDraft) {
      hadDraft = false;
      if (onDraftChange) onDraftChange('', opts);
      else savedDraft = '';
    }
  };

  if (!agent && !restored) {
    offerDraft(mergeDraft(initialWords, takeDraft()));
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
    active = { leaf, draftToKeep: () => null, isEditing: () => false };
    return active;
  }

  let session = restored || {
    agent,
    anchorPayload,
    anchorKey: anchorMatchKey(anchorPayload),
    placeKey: placeMatchKey(place, anchorPayload, book),
    book,
    place,
    run: null,
    status: 'idle', // 'idle' | 'running' | 'done' | 'failed' | 'stopped'
    question: '',
    rawQuestion: '',
    answer: '',
    model: null,
    route: null,
    outboundId: null,
    kept: false,
    keptId: null,
    hasMoreTurns: false,
    escalated: false,
    reused: false,
    failed: false,
    error: '',
    failSaid: null,
    trigger: 'quick',
    quick: true,
    modelOverride: undefined,
    seen: true,
    view: null,
    onSaveDraft,
    reopen: onReopen,
  };
  if (onSaveDraft) session.onSaveDraft = onSaveDraft;
  if (onReopen) session.reopen = onReopen;
  let removing = false;
  let closed = false;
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
    ...(draftKept ? { 'data-kept': 'yes' } : {}),
  });
  if (!restored) {
    line.value = mergeDraft(initialWords, takeDraft());
    hadDraft = Boolean(cleanDraft(line.value));
  }
  const fitLine = () => {
    line.style.height = 'auto';
    if (line.scrollHeight > 0) line.style.height = Math.min(120, line.scrollHeight) + 'px';
  };
  let activeFailedDraft = !restored && failedDraft && hasDraftLine(line.value, failedDraft.question) ? failedDraft : null;
  const syncFailedDraftRow = () => {
    if (!activeFailedDraft || session.question || session.run) return;
    const detail = activeFailedDraft.error ? whyNow(activeFailedDraft.error, activeFailedDraft.at) : '';
    errorEl.textContent = detail && /\bfail/i.test(detail) ? detail : detail ? `Last answer failed — ${detail}` : 'Last answer failed.';
    errorEl.hidden = false;
    retryRow.replaceChildren(h('button', {
      type: 'button',
      class: 'mbt qk-retry-draft',
      onclick: () => {
        const fail = activeFailedDraft;
        const q = fail?.question || line.value;
        const have = usableAgents(knownAgentList() || []);
        const named = addressee(q, have);
        const retryAgent = !named && fail?.agent && have.includes(fail.agent) ? fail.agent : null;
        if (retryAgent) {
          session.agent = retryAgent;
          answerEl.dataset.agent = retryAgent;
          leaf.setAgent(retryAgent);
        }
        activeFailedDraft = null;
        errorEl.hidden = true;
        retryRow.hidden = true;
        ask(q, { trigger: 'quick', quick: true, fresh: true });
      },
    }, 'Retry'));
    retryRow.hidden = false;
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
        session.agent = addr.agent;
        answerEl.dataset.agent = addr.agent;
        leaf.setAgent(addr.agent);
      }
      leaf.place();
    }
  };
  addEventListener('focus', onFocusSignedOut);
  line.addEventListener('input', () => {
    fitLine();
    if (activeFailedDraft && !hasDraftLine(line.value, activeFailedDraft.question)) {
      activeFailedDraft = null;
      errorEl.hidden = true;
      retryRow.hidden = true;
      retryRow.replaceChildren();
    }
    syncBoxDraft(line.value);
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
      if (addr.agent && addr.agent !== session.agent) {
        session.agent = addr.agent;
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
  const answerEl = h('div', { class: 'qk-ans mk-agent', 'data-agent': session.agent, hidden: true });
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
    agent: session.agent,
    width: 400,
    snapLines: true,
    body,
    focus: restored ? true : line,
    from,
    onClose({ reason } = {}) {
      closed = true;
      removeEventListener('focus', onFocusSignedOut);
      if (session.view === view) session.view = null;
      if (session.status !== 'running') {
        if (!session.question) syncBoxDraft(line.value, { immediate: true });
        else if (session.failed && !session.answer && reason !== 'remove') offerDraft(session.rawQuestion || session.question);
      }
      if (active?.leaf === leaf) active = null;
      onClose?.({ kept: session.kept, running: session.status === 'running' });
    },
  });
  fitLine();

  async function removeQuick() {
    if (session.run || removing) return;
    dropPending(session);
    if (!session.keptId) {
      forgetQuick(session.anchorPayload, session.question);
      leaf.close({ reason: 'remove' });
      return;
    }
    removing = true;
    const id = session.keptId;
    try {
      await api('DELETE', `/api/conversations/${encodeURIComponent(id)}`);
    } catch (e) {
      removing = false;
      errorEl.textContent = e?.message || 'Could not remove this answer.';
      errorEl.hidden = false;
      leaf.place();
      return;
    }
    forgetQuick(session.anchorPayload, session.question);
    session.kept = false;
    session.keptId = null;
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
    if (!session.run) return;
    const r = session.run;
    session.run = null;
    session.status = 'stopped';
    session.seen = true;
    dropPending(session);
    r.ctrl.abort();
    stopRun(r.name).catch(() => {});
    if (!session.answer) {
      const words = session.rawQuestion || session.question;
      session.question = '';
      session.rawQuestion = '';
      session.failed = false;
      const existing = cleanDraft(getDraft?.());
      line.value = existing && !hasDraftLine(existing, words) ? mergeDraft(words, existing) : (existing || words);
      editingDraft = true;
      hadDraft = Boolean(cleanDraft(line.value));
      syncBoxDraft(line.value, { immediate: true });
      fitLine();
      questionEl.hidden = true;
      answerEl.hidden = true;
      errorEl.hidden = true;
      retryRow.hidden = true;
      retryRow.replaceChildren();
      form.hidden = false;
      line.focus({ preventScroll: true });
    } else {
      errorEl.textContent = 'Stopped.';
      errorEl.hidden = false;
      retryRow.replaceChildren(
        h('button', { type: 'button', class: 'mbt', onclick: () => ask(session.question, { trigger: 'quick', quick: true, fresh: true }) }, 'Try again'),
        h('button', { type: 'button', class: 'mbt qk-remove', onclick: removeQuick }, 'Remove'),
      );
      retryRow.hidden = false;
    }
    drawFoot();
  }

  function renderFailure() {
    const q = session.question;
    const { trigger, quick, modelOverride } = session;
    const said = session.failSaid;
    const message = session.error;
    answerEl.hidden = !session.answer;
    if (session.answer) renderAnswerInto(answerEl, session.answer);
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
        }, `Ask again as in ${agentName(session.agent)}`));
      }
      buttons.push(h('button', {
        type: 'button',
        class: 'mbt',
        onclick: () => ask(q, { trigger, quick, modelOverride }),
      }, 'Try again'));
      const others = readyAgents(agentListNow() || []).filter((id) => id !== session.agent);
      for (const otherId of others) {
        buttons.push(h('button', {
          type: 'button',
          class: 'mbt mk-name',
          'data-agent': otherId,
          onclick: () => {
            session.agent = otherId;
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
  }

  function drawFoot() {
    if (closed) return;
    if (!session.answer && !session.run) {
      leaf.setFoot();
      leaf.place();
      return;
    }
    const sig = signatureParts(session.agent, session.model);
    const sigEl = h('span', { class: 'qk-sig', 'data-agent': session.agent },
      h('b', { class: 'mk-name' }, sig.agent),
      sig.model ? h('span', { class: 'dl-model-sig' }, ' · ' + sig.model) : null,
    );
    const acts = [];
    if (session.run) {
      acts.push(h('button', { type: 'button', class: 'mbt', onclick: stopActive }, 'Stop'));
    } else if (session.answer) {
      if (session.reused) {
        acts.push(h('button', {
          type: 'button',
          class: 'mbt qk-again',
          onclick: () => ask(session.question, { trigger: 'quick', quick: true, fresh: true }),
        }, 'Ask again'));
      }
      if (!session.escalated && session.route?.strongerModel) {
        const upLabel = session.route?.strongerLabel ? `Ask ${session.route.strongerLabel}` : 'Ask a stronger one';
        acts.push(h('button', {
          type: 'button',
          class: 'mbt qk-up',
          onclick: () => {
            if (session.route?.kind) rememberEscalation(session.route.kind, session.book);
            session.escalated = true;
            ask(session.question, { trigger: 'stronger', quick: false, fresh: true });
          },
        }, upLabel));
      }
      const keepBtn = h('button', {
        type: 'button',
        class: 'mbt qk-keep',
        disabled: session.kept,
        onclick: async () => {
          if (session.kept) return;
          keepBtn.disabled = true;
          try {
            const res = await api('POST', '/api/conversations/keep', {
              agent: session.agent,
              model: session.model,
              prompt: session.question,
              response: session.answer,
              anchor: session.anchorPayload,
              place: session.place,
              ...(session.outboundId ? { outboundId: session.outboundId } : {}),
            });
            const saved = res.conversation || res.summon;
            session.kept = true;
            session.keptId = saved?.id || null;
            rememberQuick(session.anchorPayload, session.question, { id: session.keptId, agent: session.agent, model: session.model, answer: session.answer, route: session.route, outboundId: session.outboundId, kept: true, escalated: session.escalated });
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
      }, session.kept ? 'Kept' : 'Keep');
      acts.push(keepBtn);
      if (session.keptId && session.hasMoreTurns) {
        acts.push(h('button', {
          type: 'button',
          class: 'mbt qk-open-thread',
          onclick: () => {
            const id = session.keptId;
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

  function renderSession() {
    if (closed) return;
    answerEl.dataset.agent = session.agent;
    leaf.setAgent(session.agent);
    form.hidden = true;
    questionEl.textContent = session.question;
    questionEl.hidden = false;
    if (session.status === 'running') {
      errorEl.hidden = true;
      retryRow.hidden = true;
      retryRow.replaceChildren();
      answerEl.hidden = false;
      if (session.answer) renderAnswerInto(answerEl, session.answer);
      else {
        const waitTitle = (session.anchorPayload?.textId && A.get(session.anchorPayload.textId)?.title) || (session.anchorPayload?.ref?.startsWith('note:') ? shutName(session.anchorPayload.ref) : '');
        answerEl.replaceChildren(h('span', { class: 'dl-wait ans-pulse', role: 'status' }, waitTitle ? ['Reads ', h('i', null, waitTitle)] : 'Reads this passage'));
      }
      drawFoot();
      return;
    }
    if (session.status === 'failed') {
      renderFailure();
      drawFoot();
      return;
    }
    if (session.status === 'stopped') {
      answerEl.hidden = !session.answer;
      if (session.answer) renderAnswerInto(answerEl, session.answer);
      errorEl.textContent = 'Stopped.';
      errorEl.hidden = false;
      retryRow.replaceChildren(
        h('button', { type: 'button', class: 'mbt', onclick: () => ask(session.question, { trigger: 'quick', quick: true, fresh: true }) }, 'Try again'),
        h('button', { type: 'button', class: 'mbt qk-remove', onclick: removeQuick }, 'Remove'),
      );
      retryRow.hidden = false;
      drawFoot();
      return;
    }
    errorEl.hidden = true;
    retryRow.hidden = true;
    retryRow.replaceChildren();
    answerEl.hidden = false;
    renderAnswerInto(answerEl, session.answer);
    drawFoot();
  }

  const view = {
    onDelta() {
      if (closed) return;
      renderAnswerInto(answerEl, session.answer);
      leaf.place();
    },
    onDone() {
      if (closed) return;
      renderAnswerInto(answerEl, session.answer);
      drawFoot();
      announce(`${agentName(session.agent)} answered.`);
    },
    onFail() {
      if (closed) return;
      renderFailure();
      if (!session.answer && !unloading) {
        const keptQ = session.rawQuestion || session.question;
        offerDraft(keptQ, {
          question: keptQ,
          agent: session.agent,
          error: session.error || '',
          errorCode: session.failSaid?.code || null,
          shut: session.failSaid?.private || null,
          leftOut: session.failSaid?.leftOut || null,
          at: session.failSaid?.at || new Date().toISOString(),
        });
      }
      drawFoot();
    },
    onUnfinished() {
      if (closed) return;
      if (!session.answer) {
        renderFailure();
        if (!unloading) {
          const keptQ = session.rawQuestion || session.question;
          offerDraft(keptQ, {
            question: keptQ,
            agent: session.agent,
            error: session.error || 'No answer came.',
            at: new Date().toISOString(),
          });
        }
      }
      drawFoot();
    },
  };
  session.view = view;

  if (restored) {
    if (session.status !== 'running') {
      session.seen = true;
      dropPending(session);
    }
    renderSession();
  } else if (activeFailedDraft) {
    syncFailedDraftRow();
  }

  async function ask(prompt, { trigger = 'quick', quick = true, modelOverride = undefined, fresh = false, allowAgent = null } = {}) {
    if (session.run || resolvingList) return;
    const raw = cleanDraft(prompt);
    if (!raw) { line.focus(); return; }
    let list = agentListNow();
    if (!list) {
      resolvingList = true;
      try { list = await fetchAgents(); } catch { list = null; }
      resolvingList = false;
      if (closed || !leaf?.open || session.run) return;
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
    const targetAgent = addr.agent || session.agent;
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
      session.agent = addr.agent;
      answerEl.dataset.agent = addr.agent;
      leaf.setAgent(addr.agent);
    }
    const q = addr.text;
    if (!q) { line.focus(); return; }
    savedDraft = '';
    session.rawQuestion = raw;
    session.question = q;
    session.failed = false;
    session.error = '';
    session.failSaid = null;
    session.trigger = trigger;
    session.quick = quick;
    session.modelOverride = modelOverride;
    if (!fresh && trigger === 'quick' && quick && modelOverride === undefined) {
      const hit = findExistingQuick(session.anchorPayload, q);
      if (hit) {
        if (hit.agent) {
          session.agent = hit.agent;
          answerEl.dataset.agent = session.agent;
          leaf.setAgent(session.agent);
        }
        session.answer = hit.answer;
        session.model = hit.model || null;
        session.route = hit.route || null;
        session.outboundId = hit.outboundId || null;
        session.kept = Boolean(hit.kept);
        session.keptId = hit.id || null;
        session.hasMoreTurns = Boolean(hit.hasMoreTurns);
        session.escalated = Boolean(hit.escalated);
        session.reused = true;
        session.status = 'done';
        session.seen = true;
        dropPending(session);
        editingDraft = false;
        hadDraft = false;
        onSent?.(raw);
        renderSession();
        announce(`${agentName(session.agent)} answered earlier.`);
        return;
      }
    }
    session.answer = '';
    session.model = null;
    session.outboundId = null;
    session.kept = false;
    session.keptId = null;
    session.hasMoreTurns = false;
    session.reused = false;
    session.status = 'running';
    session.seen = false;

    const name = newRun();
    const ctrl = new AbortController();
    const curSession = session;
    curSession.run = { name, ctrl };
    rememberPending(curSession);
    editingDraft = false;
    hadDraft = false;
    onSent?.(raw);
    renderSession();

    const chosenModelId = modelOverride !== undefined ? modelOverride : chosenModel(curSession.agent, curSession.place);
    const payload = {
      run: name,
      agent: curSession.agent,
      ...(chosenModelId ? { model: chosenModelId } : {}),
      prompt: q,
      anchor: curSession.anchorPayload,
      place: curSession.place,
      quick,
      trigger,
      ephemeral: true,
      escalatedKinds: escalatedKinds(curSession.book),
      allowRearrange: false,
      useMcp: false,
    };

    askServer('/api/summon', payload, {
      ctrl,
      otherwise: 'delta',
      onFail(message, said) {
        if (curSession.run?.name !== name) return;
        curSession.run = null;
        curSession.status = 'failed';
        curSession.error = message || 'No answer came.';
        curSession.failSaid = said || null;
        if (!curSession.answer) curSession.failed = true;
        if (curSession.view) {
          curSession.seen = true;
          dropPending(curSession);
          curSession.view.onFail();
        } else {
          curSession.seen = false;
          rememberPending(curSession);
          if (!curSession.answer && !unloading) {
            const keptQ = curSession.rawQuestion || curSession.question;
            curSession.onSaveDraft?.(keptQ, {
              question: keptQ,
              agent: curSession.agent,
              error: curSession.error || '',
              errorCode: curSession.failSaid?.code || null,
              shut: curSession.failSaid?.private || null,
              leftOut: curSession.failSaid?.leftOut || null,
              at: curSession.failSaid?.at || new Date().toISOString(),
            });
          }
        }
      },
      unfinished() {
        if (curSession.run?.name !== name) return;
        curSession.run = null;
        if (!curSession.answer) {
          curSession.status = 'failed';
          curSession.failed = true;
          curSession.error = 'No answer came.';
          curSession.failSaid = null;
        } else {
          curSession.status = 'done';
        }
        if (curSession.view) {
          curSession.seen = true;
          dropPending(curSession);
          curSession.view.onUnfinished();
        } else {
          curSession.seen = false;
          rememberPending(curSession);
          if (!curSession.answer && !unloading) {
            const keptQ = curSession.rawQuestion || curSession.question;
            curSession.onSaveDraft?.(keptQ, {
              question: keptQ,
              agent: curSession.agent,
              error: curSession.error || '',
              errorCode: curSession.failSaid?.code || null,
              shut: curSession.failSaid?.private || null,
              leftOut: curSession.failSaid?.leftOut || null,
              at: curSession.failSaid?.at || new Date().toISOString(),
            });
          }
        }
      },
      onEvent(kind, data) {
        if (curSession.run?.name !== name) return true;
        if (kind === 'started') {
          if (data?.outboundId) curSession.outboundId = data.outboundId;
          return false;
        }
        if (kind === 'delta') {
          const chunk = typeof data === 'string' ? data : (data?.text || data?.delta || '');
          if (chunk) {
            curSession.answer += chunk;
            curSession.view?.onDelta();
          }
          return false;
        }
        if (kind === 'done') {
          curSession.run = null;
          curSession.status = 'done';
          const turn = data?.turn || {};
          if (turn.text) curSession.answer = turn.text;
          if (turn.model) curSession.model = turn.model;
          if (data?.route) curSession.route = data.route;
          if (data?.outbound?.id) curSession.outboundId = data.outbound.id;
          else if (data?.outboundId) curSession.outboundId = data.outboundId;
          if (curSession.answer) {
            rememberQuick(curSession.anchorPayload, curSession.question, { agent: curSession.agent, model: curSession.model, answer: curSession.answer, route: curSession.route, outboundId: curSession.outboundId, kept: curSession.kept, escalated: curSession.escalated });
          }
          if (curSession.view) {
            curSession.seen = true;
            dropPending(curSession);
            curSession.view.onDone();
          } else {
            curSession.seen = false;
            rememberPending(curSession);
            toast(
              `${agentName(curSession.agent)} answered.`,
              6000,
              curSession.reopen ? { label: 'Show', run: () => curSession.reopen(curSession) } : null,
              { keepAcrossPlaces: true },
            );
            announce(`${agentName(curSession.agent)} answered.`);
          }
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

  const draftToKeep = () => {
    if (editingDraft && !session.question) {
      const clean = cleanDraft(line.value);
      if (clean) return { words: clean, clear: false, editing: true };
      if (hadDraft) return { words: '', clear: true, editing: true };
      return null;
    }
    if ((session.failed || session.run) && !session.answer) {
      const clean = cleanDraft(session.rawQuestion || session.question);
      return clean ? { words: clean, clear: false, editing: false } : null;
    }
    return null;
  };

  active = { leaf, stop: stopActive, draftToKeep, isEditing: () => editingDraft && !session.question };
  return active;
}

/* Quick question at the chosen words: one line, Enter, a short answer in the shared leaf,
   signed with agent and reported model, with "Ask <Stronger>" and "Keep". Gone on Esc unless kept. */
import { A, agentName, api } from './archive.js';
import { h } from './dom.js';
import { openLeaf } from './leaf.js';
import { paragraphs } from './mind/dialogue.js';
import { chosenModel, closeModelPicker, escalatedKinds, rememberEscalation, signatureParts } from './models.js';
import { announce, whyNow } from './pieces.js';
import { askServer, newRun, stopRun } from './stream.js';
import { knownAgentList, toAgentsSettings, usableAgents } from './yours.js';

const shutName = (ref) => (ref.startsWith('note:') ? ref.slice(5).split('/').at(-1).replace(/\.md$/i, '') : A.get(ref) ? A.label(ref) : 'This');
const plainAgent = (id) => agentName(id).replace(/ Code$/, '');

let active = null;
let savedDraft = '';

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
export function startQuickAsk({ agent, anchor, bounds, anchorPayload, book, place = 'reader', from = null, onKeep, onClose } = {}) {
  closeQuickAsk();
  closeModelPicker(false);

  if (!agent) {
    let leaf;
    leaf = openLeaf({
      anchor,
      bounds,
      label: 'Quick question',
      className: 'qk-leaf',
      width: 340,
      body: h('p', { class: 'qk-none' }, toAgentsSettings(() => leaf.close({ reason: 'api' }))),
      from,
      onClose: () => {
        if (active?.leaf === leaf) active = null;
        onClose?.({ kept: false });
      },
    });
    active = { leaf };
    return active;
  }

  let run = null;
  let lastQuestion = '';
  let lastAnswer = '';
  let lastModel = null;
  let lastRoute = null;
  let kept = false;
  let escalated = false;

  const line = h('input', {
    type: 'text',
    class: 'qk-line mk-you',
    placeholder: 'Quick question',
    'aria-label': 'Quick question',
    autocomplete: 'off',
    spellcheck: 'true',
  });
  line.value = savedDraft;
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
      if (run) stopActive();
      if (!lastQuestion) savedDraft = line.value.trim();
      if (active?.leaf === leaf) active = null;
      onClose?.({ kept });
    },
  });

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
      if (!escalated && lastRoute?.strongerModel) {
        const upLabel = lastRoute?.strongerLabel ? `Ask ${lastRoute.strongerLabel}` : 'Ask a stronger one';
        acts.push(h('button', {
          type: 'button',
          class: 'mbt qk-up',
          onclick: () => {
            if (lastRoute?.kind) rememberEscalation(lastRoute.kind, book);
            escalated = true;
            ask(lastQuestion, { trigger: 'stronger', quick: false });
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
            kept = true;
            keepBtn.textContent = 'Kept';
            onKeep?.(res.conversation || res.summon);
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
    }
    leaf.setFoot(h('div', { class: 'qk-foot' }, sigEl, h('div', { class: 'qk-acts' }, ...acts)));
    leaf.place({ refit: true });
  }

  function ask(prompt, { trigger = 'quick', quick = true, modelOverride = undefined } = {}) {
    const q = String(prompt || '').trim();
    if (!q) { line.focus(); return; }
    savedDraft = '';
    lastQuestion = q;
    lastAnswer = '';
    lastModel = null;
    kept = false;
    form.hidden = true;
    questionEl.textContent = q;
    questionEl.hidden = false;
    errorEl.hidden = true;
    retryRow.hidden = true;
    retryRow.replaceChildren();
    answerEl.hidden = false;
    answerEl.replaceChildren(h('span', { class: 'ans-pulse', role: 'img', 'aria-label': 'Thinking' }));

    const name = newRun();
    const ctrl = new AbortController();
    run = { name, ctrl };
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
          const others = usableAgents(knownAgentList() || []).filter((id) => id !== agent);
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
        errorEl.hidden = false;
        retryRow.replaceChildren(...buttons);
        retryRow.hidden = false;
        drawFoot();
      },
      unfinished() {
        if (run?.name !== name) return;
        run = null;
        if (!lastAnswer) {
          errorEl.textContent = 'No answer came.';
          errorEl.hidden = false;
        }
        drawFoot();
      },
      onEvent(kind, data) {
        if (run?.name !== name) return true;
        if (kind === 'delta') {
          const chunk = typeof data === 'string' ? data : (data?.text || data?.delta || '');
          if (chunk) {
            lastAnswer += chunk;
            answerEl.replaceChildren(...paragraphs(lastAnswer));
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
          answerEl.replaceChildren(...paragraphs(lastAnswer));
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

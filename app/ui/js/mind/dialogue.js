/* A dialogue set as in print: what you asked in your hand, each answer in its agent's, one under the other, and a
   line to write on at the end. All but the last exchange fold to a line, and what nobody took. docs/design/mind.md says why. */
import { questionWords } from '../project-rules.js';
import { A, AGENTS, agentName, api } from '../archive.js';
import { commandOf, heldKey, keyLabel, keyName, keyed } from '../commands.js';
import { h } from '../dom.js';
import { preserveAnswerScroll, quietKnows, renderAnswer, renderAnswerInto } from './answer-md.js';
import { hand } from '../hand.js';
import { calm, registerOverlay } from '../overlay.js';
import { go } from '../router.js';
import { drawWho } from '../who.js';
import { announce, whyNow } from '../pieces.js';
import { chosenModel, chosenModelLabel, closeModelPicker, openModelPicker, signatureParts } from '../models.js';
import { knownAgentList, toAgentsSettings } from '../yours.js';

let wordModPromise = null;

const plain = by => agentName(by).replace(/ Code$/, '');
/** The turns of a conversation as questions, each with its answers. */
export const exchanges = turns =>
  turns.reduce((all, t) => {
    if (t.by === 'you' || !all.length) all.push({ asked: null, answers: [] });
    if (t.by === 'you') all.at(-1).asked = t;
    else all.at(-1).answers.push(t);
    return all;
  }, []);
/** The answers to the last question that are done. */
export const settled = o =>
  exchanges(o.turns)
    .at(-1)
    .answers.filter(t => t.status === 'done');
/** Two answers to the last question are there to be compared, and no other is coming or has failed. */
export const twoOf = o => o.turns.length > 0 && settled(o).length > 1 && settled(o).length === exchanges(o.turns).at(-1).answers.length;
export const paragraphs = renderAnswer;

/* act: { two (whether a first question can go to several at once), through() and errand() (offer a wider reading after an answer), send(words, agent), stop(), again(turn), too(agent), lay(turn), recall(turn) and unkeep(turn, id) (one Step back for what it forgot, one for each sentence it kept), out(), close(), chosen() (another agent is to answer) }. What it shows is given to draw():
   { turns, crux, agents, agent, title, notice, shut, out, opens }. shut: { shut }, what is private and kept a question to several from going; opens: whether there is something to open it out beside; agents: the ones on this computer, or null while that is being found out. */
export function dialogue(act) {
  const unfolded = new Set(),
    knowsOpen = new Set(),
    leftOut = new Map(), // workId -> Set(ref)
    bodies = new WeakMap(); // turn → where its words stand
  let now = { turns: [], agents: null },
    moreOpen = false,
    lastWriting = null,
    lastEmpty = null,
    footState = null;
  const title = h('p', { class: 'dl-title', hidden: true }),
    said = h('div', { class: 'dl-said' });
  const line = h('textarea', { class: 'dl-line mk-you', rows: 1, placeholder: 'Ask', 'aria-label': 'Your question' });
  const send = h('button', { type: 'submit', class: 'mbt dl-send' }, 'Ask');
  const who = h('div', { class: 'dl-who', role: 'group', 'aria-label': 'Who answers' }),
    modelSlot = h('div', { class: 'dl-model-slot', hidden: true }),
    failedRow = h('div', { class: 'dl-failed-draft', role: 'status', hidden: true }),
    foot = h('div', { class: 'dl-foot' }),
    notice = h('p', { class: 'dl-notice', hidden: true }),
    way = h('div', { hidden: true }),
    get = h('p', { class: 'dl-get', hidden: true });
  /** Several of them together: their names are pressed, and what it costs stands beside them. Each can be let go of; the last one is asked alone. */
  const pick = id => {
    if (!now.two) return { agent: id };
    const its = AGENTS.filter(x => now.two.includes(x) !== (x === id));
    return its.length > 1 ? { two: its } : { two: null, agent: its[0] };
  };
  const sendOff = h('button', { type: 'button', class: 'mbt dl-errand', hidden: true, onclick: () => { moreOpen = false; act.errand(); } });
  const form = h('form', { class: 'dl-form' }, line, send),
    beside = h('div', { class: 'dl-beside', hidden: true });
  const close = h(
    'button',
    { type: 'button', class: 'dl-close', 'aria-label': 'Close', ...keyed('Esc', 'Close'), onclick: () => { cleanupWordLook(); act.close(); } },
    '×',
  );
  const el = h(
    'section',
    { class: 'dlg even', role: 'dialog', 'aria-label': 'Ask', tabindex: -1 },
    close,
    title,
    said,
    form,
    failedRow,
    who,
    modelSlot,
    beside,
    notice,
    way,
    get,
    foot,
  );

  const syncState = () => {
    const hasSaid = said.childElementCount > 0;
    const isBare = !hasSaid && title.hidden;
    el.classList.toggle('is-bare', isBare);
    el.classList.toggle('has-said', hasSaid);
    const leaf = el.closest('.dl-leaf');
    if (leaf) {
      leaf.classList.toggle('is-bare', isBare);
      leaf.classList.toggle('has-said', hasSaid);
    }
  };
  syncState();

  const running = () => now.turns.some(t => t.status === 'streaming');
  const fit = () => {
    line.style.height = 'auto';
    line.style.height = line.scrollHeight + 'px';
    if (act.grown) act.grown();
  };
  const grow = () => {
    fit();
    if (document.fonts.status !== 'loaded') document.fonts.ready.then(fit); // in its own letters it may be longer
  };
  const submit = e => {
    if (e) e.preventDefault();
    const words = line.value.trim();
    if (!words) line.focus({ preventScroll: true });
    else if (now.slip) now.slip.off();
    else if (!running() && act.send(words)) {
      moreOpen = false;
      line.value = '';
      grow();
    }
  };
  form.addEventListener('submit', submit);
  line.addEventListener('input', () => {
    grow();
    rows();
    if (act.typed) act.typed(line.value);
  });
  // ---- looking up a word selected inside an agent's answer ----
  let wordLook = null;
  const selBar = calm(h('div', { class: 'selbar dl-selbar', role: 'toolbar', 'aria-label': 'The selected words', hidden: true }), { from: 'fade', pace: 'quick', fadeOnly: true });
  const selBarReg = registerOverlay({
    el: selBar,
    group: 'selbar',
    lies: false,
    coexist: true,
    dismissOutside: true,
    restoreFocus: false,
    handleFocus: false,
    isOpen: () => !selBar.hidden,
    onClose: () => { selBar.hidden = true; },
  });
  const hideSelBar = () => { if (!selBarReg.close({ reason: 'program', restoreFocus: false })) selBar.hidden = true; };

  function answerSelection() {
    if (!el.isConnected) return null;
    const s = getSelection();
    if (!s || !s.rangeCount || s.isCollapsed) return null;
    const aNode = s.anchorNode && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement);
    const fNode = s.focusNode && (s.focusNode.nodeType === 1 ? s.focusNode : s.focusNode.parentElement);
    if (!aNode || !fNode) return null;
    const body = aNode.closest('.ans-body');
    if (!body || !said.contains(body) || fNode.closest('.ans-body') !== body) return null;
    if (aNode.closest('button, a, input, textarea, [contenteditable]')) return null;
    const quote = s.toString().replace(/\s+/g, ' ').trim();
    if (!quote || quote.length > 80 || quote.split(/\s+/).length > 4) return null;
    const range = s.getRangeAt(0).cloneRange();
    const r = range.getBoundingClientRect();
    if (!r || (!r.width && !r.height)) return null;
    const para = aNode.closest('p, li') || body;
    let before = '', after = '';
    try {
      const pre = document.createRange();
      pre.selectNodeContents(para);
      pre.setEnd(range.startContainer, range.startOffset);
      before = pre.toString().slice(-120);
      const post = document.createRange();
      post.selectNodeContents(para);
      post.setStart(range.endContainer, range.endOffset);
      after = post.toString().slice(0, 120);
    } catch { /* plain lookup */ }
    const rect = { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    return { quote, before, after, range, rect, focusEl: body, turnId: body.closest('.dl-a')?.dataset.turn || null };
  }

  let lastAnswerTurnId = null;
  async function lookUpAnswer(sel) {
    if (!sel) return;
    hideSelBar();
    lastAnswerTurnId = sel.turnId || null;
    if (!wordLook) {
      const { makeWord } = await (wordModPromise ||= import('../../reader/word.js'));
      if (!el.isConnected) return;
      wordLook = makeWord({
        host: document.body,
        api,
        light() {},
        met: act.wordMet || null,
        inBook: false,
        coexist: () => Boolean(el.closest('.dl-leaf')),
        found() {},
        yours: () => !!A.meta.words,
        go: (hit) => { if (hit?.open) go(hit.open); },
        onClose: (from) => {
          const target = from?.isConnected
            ? from
            : (lastAnswerTurnId && el.querySelector(`.dl-a[data-turn="${CSS.escape(lastAnswerTurnId)}"] .ans-body`))
              || el.querySelector('.ans-body')
              || el;
          if (target?.isConnected) {
            if (target.tabIndex < 0) target.tabIndex = -1;
            target.focus({ preventScroll: true });
          }
        },
      });
    }
    const backEl = sel.focusEl;
    if (backEl && backEl.tabIndex < 0) backEl.tabIndex = -1;
    getSelection()?.removeAllRanges();
    const anchorFn = () => {
      const r = sel.range?.startContainer?.isConnected && sel.range.getBoundingClientRect();
      return r && (r.width || r.height) ? r : sel.rect;
    };
    const bookCtx = act.wordContext?.() || {};
    wordLook.show(sel.quote, { ...bookCtx, before: sel.before, after: sel.after }, backEl, anchorFn, () => ({ left: 12, right: innerWidth - 12, top: 12, bottom: innerHeight - 12 }));
  }

  function showSelBar(sel) {
    if (!selBar.isConnected) document.body.append(selBar);
    const btn = (name, key, fn) => h('button', { type: 'button', title: key ? `${name} (${key})` : null, onpointerdown: (e) => e.preventDefault(), onclick: fn }, name);
    selBar.replaceChildren(
      btn('Look up', 'W', () => lookUpAnswer(sel)),
      btn('Copy', null, async () => { await navigator.clipboard.writeText(sel.quote); hideSelBar(); }),
    );
    selBar.hidden = false;
    selBarReg.open();
    const w = selBar.offsetWidth || 120, tall = selBar.offsetHeight || 34;
    const x = Math.max(w / 2 + 8, Math.min(innerWidth - w / 2 - 8, sel.rect.left + sel.rect.width / 2));
    const below = sel.rect.bottom + 8;
    const y = below + tall <= innerHeight - 8 ? below : Math.max(8, sel.rect.top - tall - 8);
    selBar.style.left = Math.round(x) + 'px';
    selBar.style.top = Math.round(y) + 'px';
  }

  let everConnected = false;
  const cleanupWordLook = () => {
    if (waitTimer) { clearInterval(waitTimer); waitTimer = 0; }
    hideSelBar();
    selBarReg.destroy();
    selBar.remove();
    wordLook?.destroy();
    wordLook = null;
    document.removeEventListener('selectionchange', onAnswerSel);
  };
  const onAnswerSel = () => {
    if (el.isConnected) everConnected = true;
    else if (everConnected) { cleanupWordLook(); return; }
    else return;
    const sel = answerSelection();
    if (!sel) { hideSelBar(); return; }
    showSelBar(sel);
  };
  document.addEventListener('selectionchange', onAnswerSel);

  el.addEventListener('keydown', e => {
    if (e.isComposing) return;
    if (e.target === line && e.key === 'Enter' && !e.shiftKey) submit(e);
    if (e.target === el && e.key === ' ') e.preventDefault(); // typed on while there is no line: it would turn the page under you
    if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'w' && !e.target.closest?.('textarea, input, [contenteditable]')) {
      const sel = answerSelection();
      if (sel) { e.preventDefault(); e.stopPropagation(); lookUpAnswer(sel); return; }
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      if (wordLook?.open) { wordLook.close(); e.stopPropagation(); return; }
      if (!selBar.hidden) { hideSelBar(); getSelection()?.removeAllRanges(); e.stopPropagation(); return; }
      if (now.slip) act.errand(false);
      else if (moreOpen) {
        moreOpen = false;
        renderFoot();
        foot.querySelector('.dl-more')?.focus({ preventScroll: true });
        if (act.grown) act.grown();
      } else { cleanupWordLook(); act.close(); }
    }
    // The keys of the page are not for somebody writing; what is held and leads elsewhere from everywhere, such as Ctrl K, is.
    if (!heldKey(e) || !commandOf(keyName(e))) e.stopPropagation();
  });

  // Where there is no line to write on, while an answer comes or with no agent here, the keys are the dialogue's all the
  // same: left where they were, they would go into the manuscript.
  const hold = () => el.focus({ preventScroll: true });

  // One row under the line: while you write, who will answer; otherwise what else can be done.
  function renderFoot() {
    if (!footState) return;
    const { busy, answered, last, others, upLabel, latestAns, have } = footState;
    const inLeaf = Boolean(el.closest('.at-leaf'));
    const empty = !line.value.trim();
    const writing = !!now.slip || !empty || !now.turns.length;
    lastWriting = writing;
    lastEmpty = empty;
    if (busy) {
      moreOpen = false;
      sendOff.hidden = true;
      foot.replaceChildren(...(inLeaf ? [] : [sendOff]), button('Stop', act.stop));
      return;
    }
    const quickBtn = !now.turns.length && !now.slip && !line.disabled && have?.length && act.quick
      ? button('Quick', () => { moreOpen = false; act.quick(); }, { class: 'mbt dl-quick', title: `Quick question (${keyLabel('Shift A')})`, 'aria-label': 'Quick question' })
      : null;
    const earlierBtn = !now.turns.length && !now.slip && empty && now.hasEarlier && act.earlier
      ? button('Earlier', () => { moreOpen = false; act.earlier(); }, { class: 'mbt dl-earlier' })
      : null;
    const upBtn = upLabel && act.stronger ? button(upLabel, () => { moreOpen = false; act.stronger(latestAns); }, { class: 'mbt dl-stronger' }) : null;
    const workBtn = answered.length && now.canWork ? button('Work on this', () => { moreOpen = false; act.work(last.asked, answered.at(-1)); }, { class: 'mbt dl-work' }) : null;
    const otherBtns = others.map(id => button(plain(id) + ' too', () => { moreOpen = false; act.too(id); }, { class: 'mbt mk-name', 'data-agent': id }));
    const openBtn = answered.length && now.opens && !now.out ? button('Open out', () => { moreOpen = false; act.out(); }, { class: 'mbt dl-open' }) : null;
    const keepBtn = answered.length && now.canKeep && act.keepNote
      ? button(now.keptNote ? 'Kept' : 'Keep as note', () => { moreOpen = false; act.keepNote(); }, { class: 'mbt dl-keep', disabled: Boolean(now.keptNote || now.keepingNote) })
      : null;
    const removeBtn = now.canRemove && act.remove
      ? button('Remove', () => { moreOpen = false; act.remove(); }, { class: 'mbt dl-remove' })
      : null;
    const errandReady = Boolean(sendOff.textContent && !now.slip && !writing && !line.disabled);
    if (!inLeaf) {
      moreOpen = false;
      sendOff.hidden = !errandReady;
      foot.replaceChildren(sendOff, ...[quickBtn, earlierBtn, upBtn, workBtn, ...otherBtns, openBtn, keepBtn, removeBtn].filter(Boolean));
      return;
    }
    sendOff.hidden = !errandReady;
    const all = [quickBtn, earlierBtn, workBtn, keepBtn, upBtn, ...otherBtns, openBtn, errandReady ? sendOff : null, removeBtn].filter(Boolean);
    const shown = [];
    if (!answered.length) {
      const lead = quickBtn || earlierBtn;
      if (lead) shown.push(lead);
    } else {
      const longOrMulti = Boolean(footState.multiTurn) || (said.scrollHeight > said.clientHeight + 24) || (said.textContent || '').length > 900;
      const lead = workBtn || keepBtn || upBtn || otherBtns[0];
      if (lead) shown.push(lead);
      if (longOrMulti && openBtn && !shown.includes(openBtn)) shown.push(openBtn);
    }
    const rest = all.filter(b => !shown.includes(b));
    if (!rest.length) {
      moreOpen = false;
      foot.replaceChildren(...shown);
      return;
    }
    const moreBtn = button(
      'More',
      () => {
        moreOpen = !moreOpen;
        renderFoot();
        foot.querySelector(moreOpen ? '.dl-more-tray button' : '.dl-more')?.focus({ preventScroll: true });
        if (act.grown) act.grown();
      },
      { class: 'mbt dl-more', 'aria-expanded': String(moreOpen) },
    );
    const tray = h('div', { class: 'dl-more-tray', hidden: !moreOpen }, ...rest);
    foot.replaceChildren(...shown, moreBtn, tray);
  }
  function rows() {
    const empty = !line.value.trim();
    const writing = !!now.slip || !empty || !now.turns.length;
    const inLeaf = Boolean(el.closest('.at-leaf'));
    who.hidden = running() || !who.childElementCount || !writing;
    if (inLeaf) {
      if (writing !== lastWriting || (!now.turns.length && empty !== lastEmpty)) renderFoot();
      send.hidden = !!now.slip;
      if (now.slip) now.slip.ready();
      foot.hidden = foot.childElementCount === 0 || !!now.slip || (!who.hidden && !!now.turns.length);
      return;
    }
    if (!now.turns.length && empty !== lastEmpty) renderFoot();
    sendOff.hidden = !sendOff.textContent || !!now.slip || writing || line.disabled;
    send.hidden = !!now.slip;
    if (now.slip) now.slip.ready();
    foot.hidden = foot.childElementCount < (sendOff.hidden ? 2 : 1) || !!now.slip || (!who.hidden && !!now.turns.length);
  }
  const button = (label, onclick, attrs) => h('button', { type: 'button', class: 'mbt', onclick, ...attrs }, label);
  const forgets = m => m.action === 'withdraw' || m.action === 'retract';
  const refusedToForget = t => (t.memoryRefused || []).some(forgets) && !(t.memoryUpdates || []).some(forgets);
  function knowsRow(t) {
    const k = t.knows;
    if (t.status !== 'done' || !k || !k.summary) return null;
    const key = t.id || 'turn';
    const isOpen = knowsOpen.has(key);
    const items = Array.isArray(k.items) ? k.items : [];
    const outSet = leftOut.get(k.workId) || new Set();
    const quietLabel = quietKnows(k.summary);
    const toggle = h(
      'button',
      {
        type: 'button',
        class: 'dl-knows-toggle',
        title: `What it read: ${k.summary}`,
        'aria-label': `What it read: ${k.summary}`,
        'aria-expanded': String(isOpen),
        onclick: () => {
          const next = !knowsOpen.has(key);
          if (next) {
            knowsOpen.add(key);
            if (k.workId) act.loadKnows?.(k.workId);
          } else {
            knowsOpen.delete(key);
          }
          draw();
          el.querySelector(`.dl-a[data-turn="${CSS.escape(key)}"] .dl-knows-toggle`)?.focus({ preventScroll: true });
        },
      },
      quietLabel,
    );
    if (!isOpen || items.length === 0) return h('div', { class: 'dl-knows' }, toggle);
    const hasLiveOut = k.workId && leftOut.has(k.workId);
    const list = h(
      'ul',
      { class: 'dl-knows-list' },
      items.map(it => {
        const isOut = hasLiveOut ? Boolean(it.ref && outSet.has(it.ref)) : Boolean(it.leftOut);
        const label = it.label || it.ref;
        const meta = it.place && !label.includes(it.place) ? it.place : '';
        const nameEl = it.href
          ? h('a', { class: 'dl-knows-link', href: it.href }, label)
          : h('span', { class: 'dl-knows-name' }, label);
        const outBtn = k.workId && it.ref && act.leaveOut
          ? h(
              'button',
              {
                type: 'button',
                class: 'dl-knows-out',
                'data-ref': it.ref,
                'aria-pressed': String(isOut),
                onclick: () => act.leaveOut(k.workId, it, !isOut),
              },
              isOut ? 'Put back' : 'Leave out',
            )
          : null;
        return h(
          'li',
          { class: 'dl-knows-item', ...(isOut ? { 'data-left-out': 'true' } : {}) },
          h('span', { class: 'dl-knows-what' }, nameEl, meta ? h('span', { class: 'dl-knows-place' }, meta) : null),
          outBtn,
        );
      }),
    );
    return h('div', { class: 'dl-knows is-open' }, toggle, list);
  }

  let waitTimer = 0;
  const elapsedText = (t) => {
    const start = Number.isFinite(t?.startedAt) ? t.startedAt : (typeof t?.at === 'string' ? Date.parse(t.at) : NaN);
    if (!Number.isFinite(start)) return '';
    const mins = Math.floor((Date.now() - start) / 60_000);
    return mins >= 1 ? ` · ${mins} min` : '';
  };
  function syncElapsed() {
    if (!running() || !el.isConnected) {
      if (waitTimer) { clearInterval(waitTimer); waitTimer = 0; }
      return;
    }
    for (const t of now.turns) {
      if (t.status !== 'streaming') continue;
      const span = el.querySelector(`.dl-a[data-turn="${CSS.escape(t.id)}"] .dl-elapsed`);
      if (!span) continue;
      const text = elapsedText(t);
      if (span.textContent !== text) span.textContent = text;
      span.hidden = !text;
    }
  }
  function ensureWaitTimer() {
    if (running() && el.isConnected) {
      syncElapsed();
      if (!waitTimer) waitTimer = setInterval(syncElapsed, 15_000);
    } else if (waitTimer) {
      clearInterval(waitTimer);
      waitTimer = 0;
    }
  }
  const waitNodes = () => {
    const r = now.reading;
    if (!r) return ['is answering'];
    return r.target ? [r.verb + ' ', h('i', null, r.target)] : [r.verb];
  };

  function answer(t, retryOthers = []) {
    const waiting = t.status === 'streaming' && !t.text;
    const body = renderAnswerInto(h('div', { class: 'ans-body' }), t.text);
    bodies.set(t, body);
    if (t.status === 'failed') body.append(h('p', { class: 'dl-failed' }, t.shut ? act.named(t.shut) + ' is private.' : t.leftOut ? `${t.leftOut.label || 'This'} is left out for this book.` : whyNow(t.error || 'No answer came.', t.at)));
    else if (t.status === 'stopped') body.append(h('p', { class: 'dl-stopped' }, 'Stopped.'));
    const sig = signatureParts(t.by, t.model);
    const otherButtons = !t.shut && !t.leftOut && retryOthers.length
      ? retryOthers.map(id => button('Ask ' + plain(id), () => { now.agent = id; act.too(id); }, { class: 'mbt mk-name', 'data-agent': id }))
      : [];
    const elap = t.status === 'streaming' ? elapsedText(t) : '';
    const whoEl = h(
      'div',
      { class: 'who label' },
      h('span', { class: 'dl-sig' }, h('b', { class: 'mk-name' }, sig.agent), sig.model ? h('span', { class: 'dl-model-sig' }, ' · ' + sig.model) : null),
      waiting ? [' ', h('span', { class: 'dl-wait ans-pulse', role: 'status' }, ...waitNodes())] : null,
      t.status === 'streaming' ? h('span', { class: 'dl-elapsed', hidden: !elap }, elap) : null,
    );
    return h(
      'div',
      { class: 'dl-a summon answer mk-agent' + (waiting ? ' is-waiting' : ''), 'data-agent': t.by, 'data-turn': t.id },
      whoEl,
      body,
      knowsRow(t),
      // It may have said that it forgot something, and nothing came of it.
      refusedToForget(t) ? h('p', { class: 'label dl-unforgotten' }, 'Nothing was forgotten.') : null,
      act.unkeep ? (t.kept || []).map(k => h('p', { class: 'dl-kept' }, h('span', { class: 'label' }, 'Kept'), h('q', null, k.words), button('Step back', () => act.unkeep(t, k.id)))) : null,
      act.recall && t.forgot ? h('p', { class: 'dl-kept' }, h('span', { class: 'label' }, 'Forgotten'), button('Step back', () => act.recall(t))) : null,
      t.status === 'done' && (t.directives || []).length
        ? h(
            'div',
            { class: 'dl-lay' },
            button(hand.brief(t.directives[0]), () => act.lay(t)),
          )
        : null,
      ['failed', 'stopped'].includes(t.status) && !running()
        ? h(
            'div',
            { class: 'dl-again' },
            ...(t.shut
              ? [button('Agents may read it', () => act.open(t))]
              : t.leftOut && act.putBack
                ? [button('Put back', () => act.putBack(t))]
                : t.errorCode === 'model_unavailable' && act.againAsDefault
                  ? [button('Ask again as in ' + agentName(t.by), () => act.againAsDefault(t)), button('Try again', () => act.again(t)), ...otherButtons]
                  : [button('Try again', () => act.again(t)), ...otherButtons]),
          )
        : null,
    );
  }
  function exchange(x, i, all, retryOthers = []) {
    const key = x.asked ? x.asked.id : 'first';
    if (!now.out && i < all.length - 1 && !x.asked?.unsent && !unfolded.has(key))
      return button(
        h('span', null, x.asked ? x.asked.text : agentName(x.answers[0].by)),
        () => {
          unfolded.add(key);
          draw();
        },
        { class: 'dl-fold mk-you', 'aria-expanded': 'false', title: 'Show earlier answer' },
      );
    const isLast = i === all.length - 1;
    const crux = isLast && x.answers.length > 1 && now.crux;
    return [
      x.asked ? h('p', { class: 'dl-q mk-you' }, questionWords(x.asked.text, x.asked.skills)) : null,
      x.answers.map((t, ai) => answer(t, isLast && ai === x.answers.length - 1 ? retryOthers : [])),
      crux ? h('p', { class: 'dl-crux', 'data-agent': crux.by }, crux.text) : null,
    ];
  }

  function draw(next) {
    Object.assign(now, next);
    const all = exchanges(now.turns),
      last = all.at(-1),
      busy = running(),
      have = now.agents || [],
      writing = document.activeElement === line;
    const answered = last ? last.answers.filter(t => t.status === 'done') : [];
    const failedLast = last ? last.answers.filter(t => ['failed', 'stopped'].includes(t.status) && !t.shut) : [];
    const retryOthers = !answered.length && failedLast.length ? have.filter(id => !last.answers.some(t => t.by === id)) : [];
    title.hidden = !now.title;
    title.textContent = now.title || '';
    preserveAnswerScroll(said, () => {
      said.replaceChildren(...all.map((x, i) => exchange(x, i, all, retryOthers)).flat(3).filter(Boolean));
    });
    syncState();
    const talking = [...new Set(now.turns.map(t => t.by).filter(by => by !== 'you'))];
    // Who answers: any of your taken agents for the first question or after a failed/stopped turn; otherwise those already talking if still taken.
    const talked = have.filter(id => talking.includes(id));
    const choice = now.turns.length && !now.slip && talked.length && !failedLast.length ? talked : AGENTS.filter(id => have.includes(id));
    const several = act.two && !now.turns.length && choice.length > 1;
    const agentList = now.agentList || knownAgentList() || [];
    const place = now.place || 'reader';
    drawWho(who, {
      agents: choice, agent: now.agent, team: now.two, name: agentName,
      modelOf: id => {
        const m = chosenModel(id, place);
        if (choice.length === 1) return chosenModelLabel(id, m, agentList);
        return m && m !== 'auto' ? chosenModelLabel(id, m, agentList) : '';
      },
      pickModel(id, btn) {
        const inLeaf = Boolean(el.closest('.at-leaf, .leaf'));
        if (inLeaf) modelSlot.hidden = false;
        openModelPicker({
          anchor: btn,
          agentId: id,
          place,
          agentList,
          inlineHost: inLeaf ? modelSlot : null,
          onPick: () => { draw({}); line.focus({ preventScroll: true }); },
          onClose: () => { modelSlot.hidden = true; act.grown?.(); },
        });
        act.grown?.();
      },
      pick(id) {
        closeModelPicker(false);
        draw(pick(id));
        act.chosen?.();
        now.slip?.look();
        line.focus({ preventScroll: true });
      },
      together: several && (() => {
        closeModelPicker(false);
        draw({ two: now.two ? null : choice });
        line.focus({ preventScroll: true });
      }),
      calls: several && now.two && `${2 * now.two.length} calls`,
    });
    const none = !!now.agents && !have.length; // nobody ready: one line explains why (none installed, signed out, or none chosen)
    form.hidden = busy || (none && !line.value.trim());
    get.hidden = !none;
    if (none) {
      const nextMsg = toAgentsSettings(() => act.close(), agentList, { onAskAnyway: act.askAnyway });
      if (get.textContent !== nextMsg.textContent) {
        get.replaceChildren(nextMsg);
        act.grown?.();
      }
    }
    ensureWaitTimer();
    beside.hidden = !now.slip;
    const turned = now.slip ? beside.firstChild !== now.slip.el : !!beside.firstChild;
    if (turned) beside.replaceChildren(...(now.slip ? [now.slip.el] : []));
    line.disabled = none;
    send.disabled = line.disabled;
    if (writing && (busy || line.disabled)) hold();
    line.placeholder = now.turns.length ? 'Reply' : 'Ask';
    send.textContent = now.turns.length ? 'Send' : 'Ask';
    sendOff.textContent = !busy && answered.length && last.asked?.text ? act.through?.() || '' : '';
    said.hidden = !!now.slip;
    const others = answered.length ? have.filter(id => !last.answers.some(t => t.by === id)) : [];
    const latestAns = answered.at(-1);
    const upLabel = latestAns?.route?.strongerModel && (latestAns.route.tier === 'quick' || latestAns.by !== 'claude')
      ? (latestAns.route.strongerLabel ? `Ask ${latestAns.route.strongerLabel}` : 'Ask a stronger one')
      : null;
    footState = { busy, answered, last, others, upLabel, latestAns, have, multiTurn: all.length > 1 || Boolean(now.two) };
    renderFoot();
    rows();
    const noticeText = typeof now.notice === 'string' ? now.notice : (now.notice?.textContent || '');
    if (noticeText && notice.textContent !== noticeText) announce(noticeText);
    if (turned) grow(); // the question has more room beside it, or less
    notice.hidden = !now.notice;
    if (!now.notice) notice.textContent = '';
    else if (typeof now.notice === 'string') notice.textContent = now.notice;
    else if (notice.firstChild !== now.notice) notice.replaceChildren(now.notice);
    const fd = !now.turns.length && !now.slip && !busy ? now.failedDraft : null;
    failedRow.hidden = !fd;
    if (fd) {
      const detail = fd.shut
        ? act.named(fd.shut) + ' is private.'
        : fd.leftOut
          ? `${fd.leftOut.label || 'This'} is left out for this book.`
          : fd.error
            ? whyNow(fd.error, fd.at)
            : '';
      const msg = detail && /\bfail/i.test(detail) ? detail : detail ? `Last answer failed — ${detail}` : 'Last answer failed.';
      failedRow.replaceChildren(
        h('span', { class: 'dl-failed-draft-msg' }, msg),
        act.retryFailed ? button('Retry', () => act.retryFailed(), { class: 'mbt dl-retry-draft' }) : null,
      );
    } else {
      failedRow.replaceChildren();
    }
    way.hidden = !now.shut || !now.notice;
    way.replaceChildren(...(way.hidden ? [] : [h('div', { class: 'dl-again' }, button('Agents may read it', () => act.openForAll(now.shut)))]));
    if (act.grown) act.grown();
  }
  return {
    el,
    draw,
    submit,
    /** More of an answer has arrived. */
    more(t) {
      const body = bodies.get(t);
      if (body) {
        const card = body.closest('.dl-a');
        if (card?.classList.contains('is-waiting')) {
          card.classList.remove('is-waiting');
          card.querySelector('.dl-wait')?.remove();
        }
        renderAnswerInto(body, t.text);
      }
      if (act.grown) act.grown();
    },
    /** Update the set of left-out refs for a book and redraw. */
    setLeftOut(workId, refs) {
      if (!workId) return;
      const active = document.activeElement;
      const focusedTurn = active?.closest?.('.dl-a')?.dataset.turn || null;
      const focusedRef = active?.closest?.('.dl-knows-out')?.dataset.ref || null;
      const focusedToggle = Boolean(active?.closest?.('.dl-knows-toggle'));
      const focusedLinkHref = active?.closest?.('.dl-knows-link')?.getAttribute('href') || null;
      leftOut.set(workId, new Set(Array.isArray(refs) ? refs : []));
      draw();
      if (focusedTurn) {
        const turnSel = `.dl-a[data-turn="${CSS.escape(focusedTurn)}"]`;
        if (focusedRef) {
          el.querySelector(`${turnSel} .dl-knows-out[data-ref="${CSS.escape(focusedRef)}"]`)?.focus({ preventScroll: true });
        } else if (focusedToggle) {
          el.querySelector(`${turnSel} .dl-knows-toggle`)?.focus({ preventScroll: true });
        } else if (focusedLinkHref) {
          el.querySelector(`${turnSel} .dl-knows-link[href="${CSS.escape(focusedLinkHref)}"]`)?.focus({ preventScroll: true });
        }
      }
    },
    get agent() {
      return now.agent;
    },
    /** The two or three that were chosen to answer together, or null. */
    get two() {
      return now.two || null;
    },
    get words() {
      return line.value;
    },
    set words(words) {
      line.value = words;
      const none = !!now.agents && !(now.agents || []).length;
      const wasHidden = form.hidden;
      form.hidden = running() || (none && !line.value.trim());
      grow();
      rows();
      if (wasHidden !== form.hidden && act.grown) act.grown();
    },
    /** Whether you are here, or nowhere else (the button you pressed is gone). */
    get attended() {
      return el.contains(document.activeElement) || document.activeElement === document.body;
    },
    /** An answer as it is read out: its words without their signs. */
    aloud: t => (bodies.get(t)?.innerText || '').replace(/\s+/g, ' ').trim(),
    /** While an answer comes there is no line to write on, but Esc still stops it. */
    wait: hold,
    focus(words) {
      if (words != null) {
        line.value = words;
        const none = !!now.agents && !(now.agents || []).length;
        const wasHidden = form.hidden;
        form.hidden = running() || (none && !line.value.trim());
        if (wasHidden !== form.hidden && act.grown) act.grown();
      }
      grow();
      rows();
      line.focus({ preventScroll: true });
      line.setSelectionRange(line.value.length, line.value.length);
      if (document.activeElement !== line) hold();
    },
  };
}

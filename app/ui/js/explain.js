/* Explain in the Reader: one press on a chosen passage (or E on the whole page in view) streams a brief,
   spoiler-bounded explanation with no typing required. In scrolled reading with a wide left margin it stands
   beside the words; in facing pages or a narrow margin it opens in the shared leaf (js/leaf.js) on the
   passage's own page, never covering the chosen words. Closing leaves a quiet sign at the passage. */
import { A, agentName, api, putSummons, refresh } from './archive.js';
import { emit } from './bus.js';
import { h, lead } from './dom.js';
import { plainLine } from './plain-markdown.js';
import { openLeaf } from './leaf.js';
import { preserveAnswerScroll, quietKnows, renderAnswerInto } from './mind/answer-md.js';
import { chosenModel, signatureParts } from './models.js';
import { registerOverlay } from './overlay.js';
import { announce, toast, whyNow } from './pieces.js';
import { go } from './router.js';
import { state } from './state.js';
import { store } from './store.js';
import { askServer, newRun, stopRun } from './stream.js';
import { addressedAgent, agentListNow, fetchAgents, isAgentSignedOut, knownAgentList, pickAgent, readyAgents, signedOutNotice, toAgentsSettings, unresolvedHandleNotice, usableAgents } from './yours.js';
import { bring } from '../reader/margin.js';
import { rangeOf, wordsIn } from '../reader/offsets.js';

const WIDE_MARGIN = 220;
let active = null; // current open Explain session
const keptTitles = new Set();
let lastPointer = null;
if (typeof addEventListener === 'function') {
  addEventListener('pointerdown', (e) => {
    lastPointer = { x: e.clientX, y: e.clientY, t: performance.now() };
  }, { capture: true, passive: true });
}

const draftStorageKey = () => 'alexandria:explain-drafts:' + ((typeof window !== 'undefined' && window.ALEXANDRIA_STATE_META?.archive) || 'default');
function readDrafts() {
  try {
    const raw = localStorage.getItem(draftStorageKey());
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}
function writeDrafts(map) {
  try {
    const keys = Object.keys(map);
    if (!keys.length) { localStorage.removeItem(draftStorageKey()); return; }
    if (keys.length > 60) for (const k of keys.slice(0, keys.length - 60)) delete map[k];
    localStorage.setItem(draftStorageKey(), JSON.stringify(map));
  } catch {}
}
const getDraft = (id) => (id ? String(readDrafts()[id] || '') : '');
function setDraft(id, value) {
  if (!id) return;
  const text = String(value || '');
  const map = readDrafts();
  if (text.trim()) map[id] = text;
  else delete map[id];
  writeDrafts(map);
}

async function keepExplanationNote(source, content) {
  const cleanSource = String(source || 'Reading')
    .replace(/[<>:"/\\|?*#^\[\]\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64) || 'Reading';
  const base = 'Explanation — ' + cleanSource;
  const taken = new Set(keptTitles);
  for (const m of A.memories || []) {
    if (m.title) taken.add(String(m.title).normalize('NFC').toLowerCase());
    if (m.path) taken.add(String(m.path).replace(/\.md$/i, '').split('/').pop().normalize('NFC').toLowerCase());
  }
  const keyOf = (t) => t.normalize('NFC').toLowerCase();
  let n = 1;
  while (taken.has(keyOf(n === 1 ? base : `${base} (${n})`))) n += 1;
  for (let tries = 0; tries < 50; tries += 1, n += 1) {
    const title = n === 1 ? base : `${base} (${n})`;
    try {
      const res = await api('POST', '/api/notes/file', { title, content });
      keptTitles.add(keyOf(title));
      return res;
    } catch (err) {
      if (err?.status !== 409) throw err;
      keptTitles.add(keyOf(title));
    }
  }
  const fallback = `${base} (${Date.now().toString(36)})`;
  const res = await api('POST', '/api/notes/file', { title: fallback, content });
  keptTitles.add(keyOf(fallback));
  return res;
}

const firstWords = (text, n = 22) => lead(plainLine(text, { ellipsis: false }), n).lead;
const cleanText = (s) => String(s || '').replace(/\u00ad/g, '');
const normPassage = (s) => cleanText(s).replace(/\s+/g, ' ').trim();
const shutName = (ref) => (ref.startsWith('note:') ? ref.slice(5).split('/').at(-1).replace(/\.md$/i, '') : A.get(ref) ? A.label(ref) : 'This');
const plainAgent = (id) => agentName(id).replace(/ Code$/, '');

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

/** The thread id of the currently open Explain card or leaf, if any. */
export const explainActiveId = () => active?.id || null;

/** Live passage selection of the currently open Explain card or leaf (for handing off to Ask with `A`). */
export const explainPassageSel = () => active?.passage?.() || null;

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
  const rawPrompt = String(s.prompt || '').replace(/\s+/g, ' ').trim();
  const quote = String(s.anchor?.quote || '').replace(/\u00ad/g, '').replace(/\s+/g, ' ').trim();
  const genericExplain = !rawPrompt || /^explain this (passage|page)\.?$/i.test(rawPrompt);
  const question = genericExplain && quote
    ? `Explain “${lead(quote, 10).lead}”`
    : (rawPrompt || (s.explain?.wholePage ? 'Explain this page' : 'Explain this passage'));
  const el = h(
    'div',
    { class: 'gloss ex-sign mk-agent', 'data-agent': by, 'data-explain': s.id },
    h(
      'button',
      {
        type: 'button',
        class: 'ex-sign-btn',
        title: question,
        'aria-label': question,
        onclick: (e) => {
          e.stopPropagation();
          onOpen?.(s, el);
        },
      },
      h('span', { class: 'who ex-sign-who' }, h('b', { class: 'mk-name' }, agentName(by).replace(/ Code$/, '')), ' · Explained'),
      h('span', { class: 'ex-sign-q mk-asked' }, question),
      snippet ? h('span', { class: 'gx ex-sign-lead' }, snippet) : null,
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
  if (active && opts.saved?.id && active.id === opts.saved.id && opts.from?.closest?.('.ex-sign.is-sign-open')) {
    if (performance.now() - (active.openedAt || 0) < 450) return active;
    active.close({ reason: 'toggle' });
    return null;
  }
  if (active) active.close({ reason: 'replace', silent: true });
  const openedAt = performance.now();
  const originPt = lastPointer && (openedAt - lastPointer.t < 450) ? { x: lastPointer.x, y: lastPointer.y } : null;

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
    forceFresh = false,
    onClose = null,
  } = opts;

  const firstPart = sel?.parts?.[0] || null;
  const lastPart = sel?.parts?.at(-1) || firstPart;
  const singleBlock = !lastPart || lastPart.block === (firstPart?.block || null);
  const rawBlockId = firstPart?.block || visibleRange?.pageStart?.block || P?.chapter?.blocks?.[0]?.id || null;
  const rawQuote = !wholePage ? String(sel?.quote || '').trim() : '';
  const rawStart = !wholePage && Number.isInteger(firstPart?.start)
    ? firstPart.start
    : (wholePage && Number.isInteger(visibleRange?.pageStart?.start) ? visibleRange.pageStart.start : null);
  const rawEnd = !wholePage && singleBlock && Number.isInteger(lastPart?.end)
    ? lastPart.end
    : (!wholePage && Number.isInteger(rawStart) && rawQuote ? rawStart + cleanText(rawQuote).length : null);

  function findExistingExplain() {
    const list = Array.isArray(A.summons) ? A.summons : [];
    const wantQuote = normPassage(rawQuote);
    for (let i = list.length - 1; i >= 0; i--) {
      const s = list[i];
      if (!s || s.kind !== 'explain') continue;
      if (Boolean(s.explain?.wholePage) !== Boolean(wholePage)) continue;
      const hasAns = Array.isArray(s.turns)
        ? s.turns.some((t) => t.by !== 'you' && t.status === 'done' && String(t.text || '').trim())
        : Boolean(Array.isArray(s.response) ? s.response.join('').trim() : String(s.response || '').trim());
      if (!hasAns) continue;
      const sa = s.anchor || {};
      if ((sa.block || sa.ref) !== rawBlockId) continue;
      if (wholePage) {
        const sStart = Number.isInteger(sa.start) ? sa.start : null;
        if (rawStart == null ? sStart == null : sStart === rawStart) return s;
        continue;
      }
      const sStart = Number.isInteger(sa.start) ? sa.start : null;
      const sQuote = normPassage(sa.quote);
      const sEnd = Number.isInteger(sa.end)
        ? sa.end
        : (sStart != null && sa.quote ? sStart + cleanText(sa.quote).length : null);
      if (singleBlock) {
        if (rawStart != null && rawEnd != null && sStart === rawStart && sEnd === rawEnd) return s;
      } else if (rawStart != null && sStart === rawStart && wantQuote && sQuote === wantQuote) {
        return s;
      }
    }
    return null;
  }

  const existingSaved = saved || (!forceFresh ? findExistingExplain() : null);

  const textId = existingSaved?.anchor?.textId || firstPart?.el?.closest?.('.book')?.dataset.text || P?.id || visibleRange?.pageStart?.textId || null;
  const blockId = existingSaved?.anchor?.block || existingSaved?.anchor?.ref || rawBlockId;
  const quote = existingSaved?.anchor?.quote || rawQuote;
  const startOffset = Number.isInteger(existingSaved?.anchor?.start) ? existingSaved.anchor.start : rawStart;
  const endOffset = Number.isInteger(existingSaved?.anchor?.end)
    ? existingSaved.anchor.end
    : (rawEnd != null ? rawEnd : (!wholePage && Number.isInteger(startOffset) && quote ? startOffset + cleanText(quote).length : null));
  const passageEnd = lastPart?.block
    ? { textId: lastPart.el?.closest?.('.book')?.dataset.text || textId, block: lastPart.block }
    : (blockId ? { textId, block: blockId } : null);

  const col = P?.col.getBoundingClientRect();
  const anchor = anchorFn?.();
  const spread = flow?.type.turned && flow.geo.spread;
  const side = spread && anchor && (anchor.left + anchor.right) > col.left + col.right ? 'right' : 'left';
  const marginEl = P?.[side] || null;
  const margin = marginEl?.getBoundingClientRect();
  const scale = flow?.geo?.scale || 1;
  const marginW = margin?.width || 0;
  const minMargin = Math.round(WIDE_MARGIN * scale);
  const boxNow = boundsFn?.();
  const viewTop = boxNow ? boxNow.top : 12;
  const viewBottom = boxNow ? boxNow.bottom : window.innerHeight - 12;
  const otherMarginEls = marginEl
    ? [...marginEl.children].filter((el) => !el.hidden && (!existingSaved?.id || el.dataset?.explain !== existingSaved.id))
    : [];
  const inViewMarginEls = spread
    ? otherMarginEls
    : otherMarginEls.filter((el) => {
        const r = el.getBoundingClientRect();
        return r.height > 0 && r.bottom > viewTop && r.top < viewBottom;
      });
  const marginCrowded = Boolean(marginEl && (marginEl.classList.contains('brim') || inViewMarginEls.length >= 3));
  const useLeaf = !P || !flow || flow.type.turned || marginW < minMargin || marginCrowded;
  const isNarrowMargin = () => (session.leaf ? session.leaf.el.classList.contains('is-narrow') : marginW < Math.round(260 * scale));
  const visibleReadingRectsOf = (page) => {
    if (!page?.col) return [];
    const c = page.col.getBoundingClientRect();
    const l = Math.max(0, c.left), r = Math.min(window.innerWidth, c.right);
    const t = Math.max(0, c.top), b = Math.min(window.innerHeight, c.bottom);
    const out = [];
    for (const el of page.col.querySelectorAll('[data-block], .text-head')) {
      if (el.matches('.shut')) continue;
      for (const rect of el.getClientRects()) {
        if (rect.width > 4 && rect.height > 4 && rect.right > l + 1 && rect.left < r - 1 && rect.bottom > t + 1 && rect.top < b - 1) {
          const rl = Math.max(l, rect.left), rr = Math.min(r, rect.right);
          const rt = Math.max(t, rect.top), rb = Math.min(b, rect.bottom);
          if (rr - rl > 4 && rb - rt > 4) out.push({ left: rl, right: rr, top: rt, bottom: rb, width: rr - rl, height: rb - rt });
        }
      }
    }
    return out;
  };

  const session = {
    id: existingSaved?.id || null,
    workId: existingSaved?.explain?.workId || workId || (textId ? A.get(textId)?.workId : null) || null,
    agent: existingSaved?.agent || null,
    model: null,
    wholePage: Boolean(existingSaved ? existingSaved.explain?.wholePage : wholePage),
    turns: [],
    knows: null,
    knowsOpen: false,
    knowsShown: false,
    leftOut: new Set(),
    run: null,
    closed: false,
    leaf: null,
    marginItem: null,
    overlayReg: null,
    rootEl: null,
    bodyEl: null,
    footEl: null,
    headEl: null,
    followInput: null,
    followNoticeEl: null,
    followNotice: null,
    signedOutAgent: null,
    allowOnce: null,
    resolvingFollow: false,
    noAgent: false,
    signedInReady: null,
    removed: false,
    passage() {
      if (session.wholePage) return null;
      if (sel?.range && sel.range.startContainer?.isConnected && !sel.range.collapsed) {
        return { ...sel, range: sel.range.cloneRange() };
      }
      const el = blockId && P?.blocks?.get?.(blockId)?.el;
      if (!el?.isConnected) return null;
      let range = null;
      if (Number.isInteger(startOffset) && Number.isInteger(endOffset) && endOffset > startOffset && el._text) {
        range = rangeOf(el, startOffset, Math.min(el._text.length, endOffset));
      }
      if ((!range || range.collapsed) && quote && el._text) range = wordsIn(el, quote);
      if (!range || range.collapsed) return null;
      return { parts: [{ block: blockId, el, start: startOffset, end: endOffset, quote }], range, quote };
    },
  };

  if (existingSaved) {
    const rawTurns = Array.isArray(existingSaved.turns) && existingSaved.turns.length
      ? existingSaved.turns.map((t) => ({ ...t }))
      : [
          { id: 'turn-1', by: 'you', depth: 'brief', text: existingSaved.prompt || 'Explain this passage', status: 'done' },
          { id: 'turn-2', by: existingSaved.agent || 'claude', depth: 'brief', text: Array.isArray(existingSaved.response) ? existingSaved.response.join('\n\n') : String(existingSaved.response || ''), status: 'done' },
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
    if (session.leaf) {
      session.leaf.place();
    } else if (P && flow) {
      flow.settle(P);
      if (session.rootEl?.isConnected) {
        const box = boundsFn?.();
        const topEdge = box ? Math.max(12, box.top) : 12;
        const capBottom = box ? Math.min(window.innerHeight - 12, box.bottom) : window.innerHeight - 12;
        const r = session.rootEl.getBoundingClientRect();
        if (r.bottom > capBottom) {
          const z = session.rootEl.currentCSSZoom || flow?.geo?.scale || 1;
          const room = Math.max(140, Math.floor(capBottom - Math.max(topEdge, r.top) - 4));
          session.rootEl.style.maxHeight = Math.floor(room / z) + 'px';
          flow.settle(P);
        }
        bring(session.rootEl);
        const r2 = session.rootEl.getBoundingClientRect();
        if (r2.height <= 0 || r2.top < topEdge - 12 || r2.bottom > capBottom + 12 || r2.top > capBottom - 140) {
          promoteToLeaf();
        }
      }
    }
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
    const narrow = isNarrowMargin();
    const agentLabel = narrow ? sig.agent.replace(/ Code$/, '') : sig.agent;
    const canToggleKnows = narrow && Boolean(session.knows?.summary) && !session.noAgent;
    const knowsVisible = Boolean(session.knows?.summary) && (!narrow || hasMoreTurn() || session.knowsShown);
    const sigChildren = [
      h('b', { class: 'mk-name' }, agentLabel),
      !narrow && sig.model ? h('span', { class: 'ex-model-sig' }, ' · ' + sig.model) : null,
      session.wholePage ? h('span', { class: 'ex-scope' }, ' · This page') : null,
    ];
    const sigNode = canToggleKnows
      ? h(
          'button',
          {
            type: 'button',
            class: 'ex-sig ex-sig-btn',
            'data-agent': by,
            'aria-expanded': String(knowsVisible && (session.knowsOpen || !hasMoreTurn())),
            title: 'What it knew',
            onclick: () => {
              if (!hasMoreTurn()) {
                session.knowsShown = !session.knowsShown;
                session.knowsOpen = session.knowsShown;
              } else {
                session.knowsOpen = !session.knowsOpen;
              }
              if (session.knowsOpen && session.workId) loadKnows();
              renderHead();
              renderFoot();
            },
          },
          ...sigChildren,
        )
      : h('span', { class: 'ex-sig', 'data-agent': by }, ...sigChildren);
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
      if (session.signedInReady) {
        const readyId = session.signedInReady;
        nodes.push(h('p', { class: 'ex-none' },
          `${agentName(readyId)} is signed in. `,
          h('button', {
            type: 'button',
            class: 'mbt ex-retry-signin',
            onclick: () => {
              session.noAgent = false;
              session.signedInReady = null;
              session.agent = readyId;
              sendDepth('brief');
            },
          }, 'Explain'),
        ));
      } else {
        nodes.push(h('p', { class: 'ex-none' }, toAgentsSettings(() => close({ reason: 'nav' }), agentListNow(), {
          onAskAnyway: (id) => {
            session.noAgent = false;
            session.signedInReady = null;
            session.agent = id;
            sendDepth('brief');
          },
        })));
      }
      preserveAnswerScroll(session.bodyEl, () => {
        session.bodyEl.replaceChildren(...nodes);
      });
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
        renderAnswerInto(wrap, t.text);
      } else if (t.status === 'streaming') {
        wrap.append(h('span', { class: 'dl-wait ans-pulse', role: 'status' }, session.wholePage ? 'Reads this page' : 'Reads this passage'));
      }
      if (t.status === 'failed') {
        const acts = [];
        if (!running()) {
          if (t.shut) {
            acts.push(h('button', {
              type: 'button',
              class: 'ex-retry',
              onclick: async () => {
                if (t.opening) return;
                t.opening = true;
                try {
                  const { letRead } = await import('./places/agents-see.js');
                  await letRead(t.shut, shutName(t.shut));
                  if (!session.closed) sendDepth(t.depth || 'brief', t.retryPrompt || '');
                } catch (err) {
                  if (!session.closed) {
                    t.shut = null;
                    t.error = err?.message || 'Could not allow agents to read this item.';
                    renderBody();
                  }
                } finally {
                  t.opening = false;
                }
              },
            }, 'Agents may read it'));
          } else if (t.leftOut) {
            acts.push(h('button', {
              type: 'button',
              class: 'ex-retry',
              onclick: async () => {
                if (t.puttingBack) return;
                t.puttingBack = true;
                try {
                  const res = await api('POST', `/api/works/${encodeURIComponent(t.leftOut.workId)}/knows/leave-out`, {
                    ref: t.leftOut.ref,
                    kind: t.leftOut.kind,
                    label: t.leftOut.label || '',
                    leaveOut: false,
                  });
                  session.leftOut = new Set((res?.leftOut || []).map((x) => x.ref));
                  if (!session.closed) sendDepth(t.depth || 'brief', t.retryPrompt || '');
                } catch (err) {
                  if (!session.closed) {
                    t.leftOut = null;
                    t.error = err?.message || 'Could not put this item back.';
                    renderBody();
                  }
                } finally {
                  t.puttingBack = false;
                }
              },
            }, 'Put back'));
          } else {
            acts.push(h('button', { type: 'button', class: 'ex-retry', onclick: () => sendDepth(t.depth || 'brief', t.retryPrompt || '') }, 'Try again'));
            const others = readyAgents(agentListNow() || []).filter((id) => id !== t.by);
            for (const otherId of others) {
              acts.push(h('button', {
                type: 'button',
                class: 'ex-retry mk-name',
                'data-agent': otherId,
                onclick: () => {
                  session.agent = otherId;
                  store.set('lastAgent', otherId);
                  sendDepth(t.depth || 'brief', t.retryPrompt || '');
                },
              }, 'Ask ' + plainAgent(otherId)));
            }
          }
        }
        wrap.append(
          h('p', { class: 'ex-err' }, t.shut ? shutName(t.shut) + ' is private.' : t.leftOut ? `${t.leftOut.label || 'This'} is left out for this book.` : whyNow(t.error || 'No explanation came.', t.at)),
          acts.length ? h('div', { class: 'ex-err-acts' }, ...acts) : null,
        );
      } else if (t.status === 'stopped' && !running()) {
        wrap.append(
          h('p', { class: 'ex-err' }, 'Stopped.'),
          h('button', { type: 'button', class: 'ex-retry', onclick: () => sendDepth(t.depth || 'brief', t.retryPrompt || '') }, 'Try again'),
        );
      }
      nodes.push(wrap);
    }

    preserveAnswerScroll(session.bodyEl, () => {
      session.bodyEl.replaceChildren(...nodes);
    });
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
        : h(
            'button',
            {
              type: 'button',
              class: 'ex-more ex-again',
              onclick: () => {
                const freshSel = !session.wholePage
                  ? (sel || (blockId ? { parts: [{ block: blockId, el: P?.blocks?.get?.(blockId)?.el || null, start: startOffset, end: endOffset, quote }], quote } : null))
                  : null;
                openExplain({
                  ...opts,
                  sel: freshSel,
                  saved: null,
                  forceFresh: true,
                  wholePage: session.wholePage,
                });
              },
            },
            'Ask again',
          );

      const updateFollowNotice = () => {
        if (!session.followNoticeEl) return;
        const n = session.followNotice;
        if (!n) {
          session.followNoticeEl.replaceChildren();
          session.followNoticeEl.hidden = true;
        } else {
          session.followNoticeEl.replaceChildren(typeof n === 'string' ? n : n);
          session.followNoticeEl.hidden = false;
        }
        place();
      };

      const showFollowSignedOut = (id) => {
        session.signedOutAgent = id;
        session.followNotice = signedOutNotice(id, {
          onLeave: () => close({ reason: 'nav' }),
          onAskAnyway: (chosenId) => {
            session.allowOnce = chosenId;
            session.signedOutAgent = null;
            session.followNotice = null;
            updateFollowNotice();
            submitFollow();
          },
        });
        updateFollowNotice();
      };

      const submitFollow = async () => {
        const raw = session.followInput.value.trim();
        if (!raw) {
          session.followInput.focus();
          return;
        }
        if (running() || session.resolvingFollow) return;
        let list = agentListNow();
        if (!list) {
          session.resolvingFollow = true;
          try { list = await fetchAgents(); } catch { list = null; }
          session.resolvingFollow = false;
          if (session.closed || running()) return;
          if (session.followInput && session.followInput.value.trim() !== raw) return;
        }
        const allow = session.allowOnce;
        const addr = addressedAgent(raw, list);
        if (addr.signedOut && addr.agent !== allow) {
          showFollowSignedOut(addr.agent);
          session.followInput?.focus({ preventScroll: true });
          return;
        }
        if (addr.unresolved) {
          session.signedOutAgent = null;
          session.followNotice = unresolvedHandleNotice(addr);
          updateFollowNotice();
          session.followInput?.focus({ preventScroll: true });
          return;
        }
        const q = addr.text;
        if (!q) {
          session.followInput.focus();
          return;
        }
        const targetAgent = addr.agent || session.agent;
        if (list && isAgentSignedOut(targetAgent, list) && targetAgent !== allow) {
          showFollowSignedOut(targetAgent);
          session.followInput?.focus({ preventScroll: true });
          return;
        }
        session.allowOnce = null;
        session.signedOutAgent = null;
        session.followNotice = null;
        updateFollowNotice();
        if (addr.agent) {
          session.agent = addr.agent;
          if (list && !isAgentSignedOut(addr.agent, list)) store.set('lastAgent', addr.agent);
        }
        session.followInput.value = '';
        setDraft(session.id, '');
        sendDepth('followup', q);
      };

      if (!session.followNoticeEl) {
        session.followNoticeEl = h('p', { class: 'ex-err ex-follow-notice', role: 'alert', hidden: true });
      }
      if (session.followNotice) {
        session.followNoticeEl.replaceChildren(typeof session.followNotice === 'string' ? session.followNotice : session.followNotice);
        session.followNoticeEl.hidden = false;
      } else {
        session.followNoticeEl.replaceChildren();
        session.followNoticeEl.hidden = true;
      }

      if (!session.followInput) {
        session.followInput = h('input', {
          type: 'text',
          class: 'ex-follow mk-you',
          placeholder: isNarrowMargin() ? 'Ask more' : 'Ask a follow-up…',
          'aria-label': 'Follow-up question',
          autocomplete: 'off',
          oninput: () => {
            setDraft(session.id, session.followInput.value);
            const listNow = agentListNow();
            const addr = listNow ? addressedAgent(session.followInput.value, listNow) : { agent: null, signedOut: false, unresolved: false };
            if (addr.signedOut && addr.agent !== session.allowOnce) {
              showFollowSignedOut(addr.agent);
            } else if (addr.unresolved) {
              session.signedOutAgent = null;
              session.followNotice = unresolvedHandleNotice(addr);
              updateFollowNotice();
            } else if (session.signedOutAgent || session.followNotice) {
              session.signedOutAgent = null;
              session.followNotice = null;
              updateFollowNotice();
            }
          },
          onkeydown: (e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
              e.preventDefault();
              e.stopPropagation();
              submitFollow();
            }
          },
        });
        const pending = getDraft(session.id);
        if (pending) session.followInput.value = pending;
      }

      const followForm = h(
        'form',
        {
          class: 'ex-follow-form',
          onsubmit: (e) => {
            e.preventDefault();
            e.stopPropagation();
            submitFollow();
          },
        },
        session.followInput,
        h('button', { type: 'submit', class: 'ex-send' }, 'Send'),
      );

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
            await keepExplanationNote(source, content);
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
      rows.push(h('div', { class: 'ex-acts' }, moreBtn, keep, session.id ? h('button', { type: 'button', class: 'ex-remove', onclick: () => removeExplain() }, 'Remove') : null, followForm));
      rows.push(session.followNoticeEl);
    } else if (!busy && (session.id || session.turns.some((t) => t.status === 'failed' || t.status === 'stopped'))) {
      rows.push(h('div', { class: 'ex-acts' }, h('button', { type: 'button', class: 'ex-remove', onclick: () => removeExplain() }, 'Remove')));
    }

    const k = session.knows;
    const showKnows = Boolean(k && k.summary) && (!isNarrowMargin() || hasMoreTurn() || session.knowsShown);
    if (showKnows) {
      const items = Array.isArray(k.items) ? k.items : [];
      const toggle = h(
        'button',
        {
          type: 'button',
          class: 'ex-knows-toggle',
          title: `What it read: ${k.summary}`,
          'aria-label': `What it read: ${k.summary}`,
          'aria-expanded': String(session.knowsOpen),
          onclick: () => {
            session.knowsOpen = !session.knowsOpen;
            if (session.knowsOpen && session.workId) loadKnows();
            renderFoot({ focusToggle: true });
          },
        },
        quietKnows(k.summary),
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
      anchor: serverThread?.anchor || existing.anchor || { workId: session.workId, textId, block: blockId, ...(startOffset != null ? { start: startOffset } : {}), ...(endOffset != null ? { end: endOffset } : {}), quote },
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
      anchor: { workId: session.workId, textId, block: blockId, ...(startOffset != null ? { start: startOffset } : {}), ...(endOffset != null ? { end: endOffset } : {}), quote },
      explain: { workId: session.workId, wholePage: session.wholePage },
      turns: session.turns.map((t) => ({ ...t })),
    };
    const signEl = explainGloss(savedCopy, (s, el) => {
      openExplain({
        ...opts,
        sel: null,
        saved: A.get(s.id) || s,
        from: el,
        anchorFn: () => anchorFn?.() || P.blocks?.get?.(blockId)?.el?.getBoundingClientRect?.() || null,
      });
    });
    flow.add(P, 'left', {
      el: signEl,
      anchor: anchorEl,
      block: blockId,
      ...(startOffset != null ? { start: startOffset } : {}),
      quote,
      agent: session.agent || 'claude',
      kind: 'agent',
      summons: session.id,
      explain: true,
      wholePage: session.wholePage,
      fold: false,
    });
    flow.settle(P);
  }

  function sendDepth(depth = 'brief', promptText = '') {
    if (session.closed || running() || !session.agent) return;
    const prevA = session.turns.at(-1);
    if (prevA && prevA.by !== 'you' && (prevA.status === 'failed' || (prevA.status === 'stopped' && !prevA.text.trim())) && (prevA.depth || 'brief') === depth) {
      session.turns.pop();
      if (session.turns.at(-1)?.by === 'you' && (session.turns.at(-1).depth || 'brief') === depth) session.turns.pop();
    }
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
        ...(startOffset != null ? { start: startOffset } : {}),
        ...(endOffset != null ? { end: endOffset } : {}),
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

    const reopenSavedExplain = async () => {
      const savedNow = session.id ? A.get(session.id) : null;
      const targetTextId = savedNow?.anchor?.textId || textId;
      const targetBlock = savedNow?.anchor?.block || blockId;
      const chWork = targetTextId ? (A.get(targetTextId)?.workId || session.workId || null) : null;
      if (targetTextId && state.route.surface === 'reader' && state.place?.jumpTo && state.place.work && chWork === state.place.work) {
        const moved = await state.place.jumpTo({
          textId: targetTextId,
          block: targetBlock,
          ...(Number.isInteger(savedNow?.anchor?.start ?? startOffset) ? { start: savedNow?.anchor?.start ?? startOffset } : {}),
        });
        if (moved) {
          if (savedNow) state.place.explainSaved?.(savedNow);
          return;
        }
      }
      if (targetTextId) {
        const hash = `#reader/${targetTextId}${targetBlock ? '?at=' + targetBlock : ''}`;
        if (state.route.hash !== hash) go(hash);
        const { route } = state;
        if (state.place?.arriving) await state.place.arriving;
        else await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        if (state.route !== route) return;
        if (savedNow) state.place?.explainSaved?.(savedNow);
      }
    };

    const finish = (status, errMsg = '') => {
      if (session.run === run) session.run = null;
      aTurn.status = status;
      if (errMsg && status === 'failed') aTurn.error = errMsg;
      if (session.id) updateCorpusSummary(null);
      if (session.closed) {
        if (status === 'done') {
          putSignInMargin();
          toast(
            `${agentName(agent)} answered.`,
            6000,
            session.id ? { label: 'Show', run: reopenSavedExplain } : null,
            { keepAcrossPlaces: true },
          );
        }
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
        aTurn.shut = said?.private || null;
        aTurn.leftOut = said?.leftOut || null;
        finish(said?.code === 'stopped' ? 'stopped' : 'failed', message || 'No explanation came.');
      },
      unfinished: () => finish(aTurn.text.trim() ? 'stopped' : 'failed', 'Connection ended.'),
      onEvent(kind, data) {
        if (kind === 'started' && data) {
          session.id = data.threadId || session.id;
          if (session.marginItem && session.id) session.marginItem.summons = session.id;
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
          if (session.marginItem && session.id) session.marginItem.summons = session.id;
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

  async function removeExplain() {
    if (running() || session.removed) return;
    const id = session.id;
    if (!id) {
      session.removed = true;
      close({ reason: 'remove' });
      return;
    }
    try {
      await api('DELETE', `/api/conversations/${encodeURIComponent(id)}`);
    } catch (err) {
      toast(err?.message || 'Could not remove this explanation.', 6000);
      return;
    }
    session.removed = true;
    putSummons(id, null);
    if (P && flow) {
      for (const old of [...P.items.left, ...P.items.right].filter((it) => it.summons === id || it.el?.dataset?.explain === id)) {
        flow.drop(P, old.el);
      }
      flow.settle(P);
    }
    emit('archive:changed', { changes: [{ kind: 'summons', id }] });
    close({ reason: 'remove' });
    refresh().catch(() => {});
    state.place?.follow?.();
    toast('Removed.', 7000, {
      label: 'Step back',
      run: async () => {
        try {
          const { conversation } = await api('POST', `/api/conversations/${encodeURIComponent(id)}/restore`);
          if (conversation) putSummons(id, { ...conversation, kind: 'explain' });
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

  const onFocusNoAgent = async () => {
    if (session.closed) return;
    if (session.noAgent && !session.signedInReady) {
      const list = await fetchAgents({ force: true }).catch(() => null);
      if (session.closed || !session.noAgent || !list) return;
      const chosen = pickAgent(usableAgents(list), list);
      if (chosen) {
        session.signedInReady = chosen;
        renderHead();
        renderBody();
        renderFoot();
      }
      return;
    }
    if (session.signedOutAgent && session.followInput) {
      const list = await fetchAgents({ force: true }).catch(() => null);
      if (session.closed || !session.signedOutAgent || !list) return;
      const addr = addressedAgent(session.followInput.value, list);
      if (!addr.signedOut && !isAgentSignedOut(addr.agent || session.agent, list)) {
        session.signedOutAgent = null;
        session.followNotice = null;
        if (session.followNoticeEl) {
          session.followNoticeEl.replaceChildren();
          session.followNoticeEl.hidden = true;
        }
        place();
      }
    }
  };
  addEventListener('focus', onFocusNoAgent);

  let handle = null;
  function close({ reason = 'close', outside = false, silent = false, event = null } = {}) {
    if (session.closed) return;
    removeEventListener('focus', onFocusNoAgent);
    if (session.id && session.followInput) setDraft(session.id, session.followInput.value);
    session.closed = true;
    if (active === handle) active = null;
    setPassageHighlight(null);
    session.overlayReg?.destroy();
    session.overlayReg = null;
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
    if (openSignEl) {
      if (session.removed && P && flow) flow.drop(P, openSignEl);
      else {
        openSignEl.classList.remove('is-sign-open');
        openSignEl.querySelector('.ex-sign-btn')?.setAttribute('aria-expanded', 'false');
      }
      openSignEl = null;
    }
    if (session.id && !session.removed) putSignInMargin();
    if (!silent) onClose?.({ reason, outside, from, event });
  }

  // On narrow full-book pages, keep the quiet edge sign visible and marked open while its leaf is open.
  const keepNarrowSign = Boolean(useLeaf && session.id && P?.page?.classList.contains('full-book') && P?.page?.classList.contains('narrow'));
  let openSignEl = null;
  if (session.id && P && flow) {
    let dropped = false;
    for (const old of [...P.items.left, ...P.items.right].filter((it) => it.summons === session.id || it.el?.dataset?.explain === session.id)) {
      if (keepNarrowSign && !openSignEl && old.el?.matches?.('.ex-sign')) {
        openSignEl = old.el;
        openSignEl.classList.add('is-sign-open');
        openSignEl.querySelector('.ex-sign-btn')?.setAttribute('aria-expanded', 'true');
        continue;
      }
      flow.drop(P, old.el);
      dropped = true;
    }
    if (dropped && useLeaf) flow.settle(P);
  }

  function mountLeaf() {
    session.leaf = openLeaf({
      host,
      anchor: anchorFn,
      bounds: boundsFn,
      preferMargin: true,
      preferFacing: Boolean(spread),
      marginRects: P ? () => visibleReadingRectsOf(P) : null,
      snapLines: true,
      label: 'Explanation',
      className: 'ex-leaf',
      agent: session.agent || undefined,
      width: 380,
      focus: true,
      from,
      ignoreOutside: () => true,
      onClose: ({ reason, outside }) => {
        if (!session.closed) close({ reason, outside });
      },
    });
    session.rootEl = session.leaf.el;
    session.bodyEl = session.leaf.bodyEl;
    session.footEl = session.leaf.footEl;
    session.headEl = session.leaf.headEl;
  }

  function registerSurface() {
    session.overlayReg?.destroy();
    session.overlayReg = registerOverlay({
      el: session.rootEl,
      group: 'explain',
      dismissOutside: true,
      swallowPress: false,
      handleFocus: false,
      ignoreOutside: (target, ev) => {
        if (ev && originPt && (performance.now() - openedAt < 450) && Math.hypot(ev.clientX - originPt.x, ev.clientY - originPt.y) <= 12) {
          ev.preventDefault();
          ev.stopPropagation();
          const dropClick = (ce) => {
            if (Math.hypot(ce.clientX - originPt.x, ce.clientY - originPt.y) <= 12) {
              ce.preventDefault();
              ce.stopPropagation();
            }
            document.removeEventListener('click', dropClick, true);
          };
          document.addEventListener('click', dropClick, true);
          setTimeout(() => document.removeEventListener('click', dropClick, true), 400);
          return true;
        }
        return Boolean(target.closest?.('.selbar, .ex-sign'));
      },
      isOpen: () => !session.closed && Boolean(session.rootEl?.isConnected),
      onClose: ({ reason, event }) => {
        if (!session.closed) close({ reason, outside: reason === 'outside-page' || reason === 'outside-control', event });
      },
    });
    session.overlayReg.open({ from });
  }

  function promoteToLeaf() {
    if (session.closed || session.leaf || !session.marginItem) return;
    if (P && flow) {
      flow.drop(P, session.marginItem.el);
      session.marginItem = null;
      flow.settle(P);
    }
    mountLeaf();
    registerSurface();
    if (session.followInput) session.followInput.placeholder = 'Ask a follow-up…';
    renderHead();
    renderBody();
    renderFoot();
  }

  // Mount in either shared leaf (facing pages / narrow or crowded margin) or left margin (wide scrolled reading).
  if (useLeaf) {
    mountLeaf();
  } else {
    session.headEl = h('div', { class: 'ex-head' });
    session.bodyEl = h('div', { class: 'ex-body' });
    session.footEl = h('div', { class: 'ex-foot', hidden: true });
    session.rootEl = h(
      'aside',
      {
        class: isNarrowMargin() ? 'ex-card even is-narrow' : 'ex-card even',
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
    session.marginItem = {
      el: session.rootEl,
      rise(top) {
        const box = boundsFn?.();
        if (!box) return top;
        const full = anchorEl.getBoundingClientRect();
        if (full.bottom <= box.top || full.top >= box.bottom) return top;
        const z = session.rootEl.currentCSSZoom || flow?.geo?.scale || 1;
        const avail = Math.min(Math.round(window.innerHeight * 0.6), Math.max(160, Math.floor(box.bottom - box.top - 16)));
        session.rootEl.style.maxHeight = Math.floor(avail / z) + 'px';
        const hNow = Math.min(Math.max(session.rootEl.getBoundingClientRect().height || 0, 160), avail);
        return Math.max(box.top, Math.min(top, Math.max(box.top, box.bottom - hNow - 16)));
      },
      anchor: anchorEl,
      block: blockId,
      ...(startOffset != null ? { start: startOffset } : {}),
      quote,
      kind: 'agent',
      summons: session.id,
      explain: true,
      wholePage: session.wholePage,
      fixedSide: side,
      fold: false,
      open: true,
    };
    if (spread) {
      session.rootEl.style.left = '0';
      session.rootEl.style.right = '0';
      session.rootEl.style.width = 'auto';
    }
    flow.add(P, 'left', session.marginItem);
    flow.settle(P);
    if (!flow.type.turned && session.rootEl.isConnected) {
      const box = boundsFn?.();
      const topEdge = box ? box.top : 12;
      const bottomEdge = box ? Math.min(window.innerHeight - 12, box.bottom) : window.innerHeight - 12;
      const r = session.rootEl.getBoundingClientRect();
      const scrollHost = P.col.closest('.scroller, .page-run');
      if (scrollHost && r.top < topEdge) {
        scrollHost.scrollTop = Math.max(0, scrollHost.scrollTop + (r.top - topEdge) - 8);
        flow.settle(P);
      } else if (scrollHost && r.top > bottomEdge - 140) {
        const anchorRect = anchorEl.getBoundingClientRect();
        // Only scroll when the anchor itself sits below the fold; if margin items pushed the card down, place() will take the leaf.
        if (anchorRect.top >= bottomEdge - 140) {
          scrollHost.scrollTop = Math.max(0, scrollHost.scrollTop + (r.top - topEdge) - 8);
          flow.settle(P);
        }
      }
    }
    session.rootEl.focus({ preventScroll: true });
  }

  registerSurface();

  if (!wholePage) {
    let hlRange = sel?.range || null;
    if (!hlRange && firstPart?.el && Number.isInteger(firstPart.start) && Number.isInteger(firstPart.end)) {
      try { hlRange = rangeOf(firstPart.el, firstPart.start, firstPart.end); } catch {}
    }
    if (hlRange) setPassageHighlight(hlRange);
  }

  handle = {
    close,
    running,
    stop,
    openedAt,
    passage: session.passage,
    get id() { return session.id; },
  };
  active = handle;

  renderHead();
  renderBody();
  renderFoot();

  if (existingSaved) {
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

  // Pick a signed-in agent (last used if signed in, else another) and start streaming immediately.
  const startWithAgents = (list) => {
    if (session.closed) return;
    const have = usableAgents(list || []);
    const chosen = pickAgent(have, list || []);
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

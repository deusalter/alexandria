// Studio Dashboard (#studio/<id>/table):
//   1. Where you stopped: open sheet with closing whole lines, caret, click-to-caret, primary Write button.
//   2. The whole book: scaled paper piles in order, parts named, plan slips, bare empty names, drag/keyboard reorder, quiet +.
//   3. How it is going: flush full-width 28-day writing marks (Days link) + one plain sentence (goal only if set).
//   4. Since you were last here & 5. Open: clickable to exact place, one-key Delete/Backspace put-away with Step back.
//   6. Other projects: scaled piles with name & last line, plus New and Bring in.
import { planningIndex, noteLabel } from './table-notes.js';
import { enc } from '../js/address.js';
import { altKey } from '../js/commands.js';
import { h } from '../js/dom.js';
import { sentences } from '../desk/sentences.js';
import { buildSourceIndex } from './cite-plain.js';
import { placeIn } from './laid.js';
import { planKeeper } from './plan-keeper.js';
import { makeStudioSwitcher } from './switcher.js';
import { renderLedgerView, renderProjectsFooterView } from './table-ledger.js';
import {
  buildOrderPayload,
  cardTextToPlanPatch,
  cleanExcerpt,
  hasPlanCardContent,
  openingProseRaw,
  planPreviewText,
  planToCardText,
  reconcileOrderForUndo,
  renderFormattedInline,
  tailParagraphs,
} from './table-plan.js';
import { nn, UNTITLED } from './basics.js';

const num = (n) => Number(n || 0).toLocaleString('en');
const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;
const draftLayersOf = (ch) => ((Number(ch?.words || 0) <= 0) ? 0 : Math.max(1, Math.min(8, Math.round(Number(ch.words) / 750))));
const cardFormOf = (ch, plan) => (Number(ch?.words || 0) > 0 ? 'draft' : (hasPlanCardContent(plan) || ch?.summary?.trim()) ? 'plan' : 'empty');
const chapterLabel = (ch, idx, essay) => (ch?.title?.trim() || (essay ? `Section ${idx + 1}` : `Chapter ${idx + 1}`));

function groupByParts(parts, chapters) {
  const list = Array.isArray(parts) ? parts : [];
  if (!list.length) return [{ part: null, title: '', chapters }];
  const byN = new Map(list.map((p) => [Number(p.n), p]));
  const groups = [], seen = new Set();
  for (const ch of chapters) {
    const pn = ch.part != null && byN.has(Number(ch.part)) ? Number(ch.part) : null;
    let g = groups.find((x) => x.part === pn);
    if (!g) {
      g = { part: pn, title: (pn !== null ? byN.get(pn)?.title : null) || (pn !== null ? `Part ${pn}` : 'Opening'), chapters: [] };
      groups.push(g);
      if (pn !== null) seen.add(pn);
    }
    g.chapters.push(ch);
  }
  for (const p of list) { if (!seen.has(Number(p.n))) groups.push({ part: Number(p.n), title: p.title || `Part ${p.n}`, chapters: [] }); }
  return groups;
}

function fitWholeLinesToCaret(proseEl) {
  if (!proseEl || proseEl.clientHeight <= 0) return;
  const overflows = () => proseEl.scrollHeight > proseEl.clientHeight + 1;
  if (!overflows()) return;

  while (proseEl.children.length > 0 && overflows()) {
    while (proseEl.children.length > 1 && overflows()) {
      const first = proseEl.firstElementChild, second = first.nextElementSibling;
      const removedH = second.getBoundingClientRect().top - first.getBoundingClientRect().top;
      if (proseEl.scrollHeight - removedH > proseEl.clientHeight + 4) first.remove();
      else break;
    }
    if (!overflows()) return;
    const first = proseEl.firstElementChild;
    if (!first) return;
    const prevEllipsis = first.querySelector('.tb-ellipsis');
    if (prevEllipsis) prevEllipsis.remove();
    const nodes = [];
    const walker = document.createTreeWalker(first, NodeFilter.SHOW_TEXT);
    let totalLen = 0;
    for (let n; (n = walker.nextNode()); ) {
      if (n.parentElement?.closest?.('.tb-caret, .tb-ellipsis')) continue;
      if (n.nodeValue) {
        nodes.push({ node: n, orig: n.nodeValue, start: totalLen, end: totalLen + n.nodeValue.length });
        totalLen += n.nodeValue.length;
      }
    }
    if (!nodes.length) {
      if (proseEl.children.length > 1) { first.remove(); continue; }
      return;
    }
    const flat = nodes.map((x) => x.orig).join('');
    const starts = [];
    let ni = 0;
    for (const [from, to] of sentences(flat)) {
      let pos = from;
      while (pos < to && /\s/.test(flat[pos])) pos++;
      if (pos >= to) continue;
      while (ni < nodes.length - 1 && pos >= nodes[ni].end) ni++;
      if (pos >= nodes[ni].start && pos < nodes[ni].end) {
        starts.push({ ni, off: pos - nodes[ni].start, charPos: pos });
      }
    }
    const applyAt = (st) => {
      for (let j = 0; j < nodes.length; j++) {
        nodes[j].node.nodeValue = j < st.ni ? '' : j === st.ni ? nodes[j].orig.slice(st.off) : nodes[j].orig;
      }
    };
    const pruneEmpty = () => {
      for (const el of [...first.querySelectorAll('em, strong, u, mark, s, span.sc')]) {
        if (!el.textContent) el.remove();
      }
    };
    let best = -1;
    if (starts.length > 1) {
      let lo = 1, hi = starts.length - 1;
      first.classList.add('is-mid-para');
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        applyAt(starts[mid]);
        if (!overflows()) { best = mid; hi = mid - 1; } else lo = mid + 1;
      }
    }
    if (best >= 0) {
      applyAt(starts[best]);
      first.dataset.rawFrom = String(Number(first.dataset.rawFrom || 0) + starts[best].charPos);
      pruneEmpty();
      return;
    }
    if (proseEl.children.length > 1) {
      first.remove();
      continue;
    }
    // No whole sentence fits in the last paragraph (long sentence or verse without full stops):
    // cut at a word boundary with a leading "…" so where you stopped stays in view.
    for (const item of nodes) item.node.nodeValue = item.orig;
    const wordStarts = [];
    for (let k = 0; k < nodes.length; k++) {
      const s = nodes[k].orig;
      for (let i = 0; i < s.length; i++) {
        const prev = i > 0 ? s[i - 1] : (k > 0 ? nodes[k - 1].orig.at(-1) : ' ');
        if (/\s/.test(prev) && !/\s/.test(s[i])) wordStarts.push({ ni: k, off: i, charPos: nodes[k].start + i });
      }
    }
    if (wordStarts.length > 1) {
      const ell = h('span', { class: 'tb-ellipsis', 'aria-hidden': 'true' }, '… ');
      first.prepend(ell);
      first.classList.add('is-mid-para');
      let lo = 1, hi = wordStarts.length - 1, wBest = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        applyAt(wordStarts[mid]);
        if (!overflows()) { wBest = mid; hi = mid - 1; } else lo = mid + 1;
      }
      if (wBest < 0) wBest = wordStarts.length - 1;
      applyAt(wordStarts[wBest]);
      first.dataset.rawFrom = String(Number(first.dataset.rawFrom || 0) + wordStarts[wBest].charPos);
      pruneEmpty();
      return;
    }
    first.classList.remove('is-mid-para');
    return;
  }
}

function clickedOffsetInProse(e, proseEl, rawProse) {
  if (!proseEl || !rawProse) return rawProse.length;
  let node = null, offset = 0;
  if (document.caretPositionFromPoint) { const pos = document.caretPositionFromPoint(e.clientX, e.clientY); if (pos) { node = pos.offsetNode; offset = pos.offset; } }
  else if (document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(e.clientX, e.clientY); if (r) { node = r.startContainer; offset = r.startOffset; } }
  const p = node && (node.nodeType === 1 ? node : node.parentElement)?.closest?.('.tb-open-p');
  if (!p || !proseEl.contains(p)) return rawProse.length;
  const blockFrom = Math.max(0, Number(p.dataset.blockFrom || p.dataset.rawFrom || 0));
  const rawFrom = Math.max(0, Number(p.dataset.rawFrom || 0));
  const rawTo = Math.min(rawProse.length, Number(p.dataset.rawTo || rawProse.length));
  if (node.nodeType !== 3) return rawFrom;
  const text = node.nodeValue || '', clamped = Math.max(0, Math.min(text.length, offset));
  const winStart = Math.max(0, clamped - 14), winEnd = Math.min(text.length, clamped + 14);
  const needle = text.slice(winStart, winEnd).trim();
  if (needle) {
    const idx = rawProse.slice(blockFrom, rawTo).indexOf(needle);
    if (idx >= 0) return Math.min(rawTo, blockFrom + idx + Math.max(0, clamped - (winStart + text.slice(winStart, winEnd).indexOf(needle))));
  }
  return Math.min(rawTo, rawFrom + clamped);
}

const tableCache = new Map();
function keepTableCache(msId, patch) {
  const next = { ...(tableCache.get(msId) || {}), ...patch };
  tableCache.delete(msId);
  tableCache.set(msId, next);
  if (tableCache.size > 4) tableCache.delete(tableCache.keys().next().value);
}

export function mountTable(host, route, ctx) {
  const arg = String(route.arg || '');
  const argId = arg.endsWith('/table') ? arg.slice(0, -6) : arg.endsWith('/home') ? arg.slice(0, -5) : arg.split('/')[0];
  const lastRaw = String(ctx.store.get('last.studio', '') || ''), [lastId, lastChStr] = lastRaw.split('/');
  const knownIds = (ctx.A.manuscripts || []).map((m) => m.id);
  const msId = (argId && knownIds.includes(argId) && argId) || (lastId && knownIds.includes(lastId) && lastId) || knownIds[0] || argId;
  if (argId && argId === msId && lastId !== msId) {
    const mObj = (ctx.A.manuscripts || []).find((m) => m.id === msId);
    if (mObj) {
      const savedPlace = ctx.store.get('place.' + msId, null);
      const chs = mObj.chapters || [];
      const n = savedPlace?.kind === 'chapter' && chs.some((c) => Number(c.n) === Number(savedPlace.n))
        ? Number(savedPlace.n)
        : Number(chs[0]?.n || 0);
      ctx.store.set('last.studio', n ? `${msId}/${nn(n)}` : msId);
    }
  }
  const dismissKey = `table.dismissed.${msId}`;

  const UNSET = Symbol('unset');
  const OPAQUE_KEY = /^k-[0-9a-f]{16}$/;
  let dead = false, draft = null, plansByN = new Map(), daysData = null, askedList = [], suggestionsList = [];
  const rs = route?.restored && route.state && typeof route.state === 'object' ? route.state : null;
  if (rs) route.restored = false;
  let askedLoaded = false, sugFull = null, sourceIndex = null, sourcesLoaded = false, sourcesLoading = false;
  let recentNotes = [], bookFolders = [], projectsList = [], stoppedN = 1, activePart = rs && 'activePart' in rs ? rs.activePart : UNSET, plansEpoch = 0, reloadEpoch = 0, needFollow = false;
  let pendingScrollTop = typeof rs?.scrollTop === 'number' && rs.scrollTop > 0 ? rs.scrollTop : null;
  let draggingN = null, statusTimer = 0, orderLine = Promise.resolve(), orderEpoch = 0, litQuestion = null;
  let notesLeafOpen = false, editingPlanN = null, emptyChoiceN = null, wantPlanFocus = false, redrawing = false;
  const liveEditors = new Map();
  const inOrder = (fn) => { const p = orderLine.then(fn); orderLine = p.catch(() => {}); return p; };
  const undoStack = [];
  const rawDismissed = ctx.store.get(dismissKey, []);
  const cleanDismissed = (Array.isArray(rawDismissed) ? rawDismissed : []).filter((k) => typeof k === 'string' && OPAQUE_KEY.test(k));
  const dismissed = new Set(cleanDismissed);
  if (Array.isArray(rawDismissed) && cleanDismissed.length !== rawDismissed.length) ctx.store.set(dismissKey, [...dismissed]);

  const reads = new AbortController();
  const read = (url) => ctx.api('GET', url, null, { signal: reads.signal });
  const postRead = (url, body) => ctx.api('POST', url, body, { signal: reads.signal });
  const sendPlan = (id, n, payload, opts) => ctx.api('PUT', `/api/manuscripts/${encodeURIComponent(id)}/plans/${n}`, payload, opts);
  const knownProjects = () => projectsList.length ? projectsList : (ctx.A.manuscripts || []).map((m) => ({
    id: m.id, chosenWorkId: m.id, notesOnly: false, key: `work:${m.id}`, title: m.title || UNTITLED, folder: null,
    works: [{ id: m.id, title: m.title || UNTITLED }], leadWork: { id: m.id, stoppedN: 1 },
  }));

  const root = h('div', { class: 'page studio studio-table even', tabindex: '-1', 'data-ms': msId });
  const headerEl = h('header', { class: 'tb-head' });
  const notesLeafEl = h('div', { class: 'tb-notes-leaf', hidden: true, 'aria-label': 'Choose notes folder' });
  const switcher = makeStudioSwitcher({
    api: ctx.api,
    msId,
    getProjects: knownProjects,
    surface: 'table',
    onGo: (href) => ctx.go(href),
    onStatus: (msg) => setStatus(msg),
    onThoughtKept: (_res, target) => {
      if (target?.works?.some((w) => w.id === msId)) { refreshNotes(); reloadPlans(); }
    },
  });
  const statusEl = h('div', { class: 'tb-status', role: 'status', 'aria-live': 'polite', hidden: true });
  const bodyEl = h('div', { class: 'tb-dash-grid' });
  const manuscriptCol = h('main', { class: 'tb-manuscript', 'aria-label': 'Manuscript on the table' });
  const ledgerCol = h('aside', { class: 'tb-ledger', 'aria-label': 'Studio ledger', hidden: true });
  const notebook = h('section', { class: 'tb-notebook', hidden: true, 'aria-label': 'Planning notes' });
  bodyEl.append(manuscriptCol, ledgerCol);
  const projectsFooter = h('section', { class: 'tb-projects-foot', 'aria-label': 'Other projects' });
  root.append(headerEl, switcher.thoughtHost, statusEl, bodyEl, projectsFooter);
  host.append(root);

  const chapters = () => draft?.manuscript?.chapters || [];
  const parts = () => draft?.manuscript?.parts || [];
  const chapterByN = (n) => chapters().find((c) => Number(c.n) === Number(n)) || null;
  const isEssay = () => /^(essays?|paper)$/i.test(String(draft?.manuscript?.kind || ''));
  const proseOf = (n) => draft?.texts?.[nn(n)]?.text || '';
  const planNow = (n) => planKeeper.planOf(msId, n, plansByN.get(Number(n)) || null);
  const saveDismissed = () => ctx.store.set(dismissKey, [...dismissed]);

  function setStatus(text, undoFn = null) {
    clearTimeout(statusTimer);
    if (!text) { statusEl.hidden = true; statusEl.replaceChildren(); return; }
    statusEl.hidden = false;
    statusEl.replaceChildren(
      h('span', { class: 'tb-status-text' }, text),
      ...(undoFn ? [h('button', { type: 'button', class: 'tb-status-undo', onclick: () => runUndo() }, 'Step back')] : [])
    );
    statusTimer = setTimeout(() => { if (!dead) { statusEl.hidden = true; statusEl.replaceChildren(); } }, 8000);
  }

  function pushUndo(entry) {
    undoStack.push(entry);
    if (undoStack.length > 20) undoStack.shift();
    setStatus(entry.label, entry.undo);
  }

  async function runUndo() {
    const top = undoStack.pop();
    if (!top) return;
    lastChapterAddedAt = 0;
    setStatus('');
    await top.undo();
  }

  function resolveStoppedChapter() {
    const chs = chapters();
    if (!chs.length) return 1;
    const qCh = Number(route.query?.get?.('ch'));
    if (qCh && chs.some((c) => Number(c.n) === qCh)) return qCh;
    const eligible = chs.some(c => proseOf(c.n).trim()) ? chs.filter(c => proseOf(c.n).trim()) : chs;
    const kept = ctx.store.get('place.' + msId, null);
    if (kept?.kind === 'chapter' && eligible.some((c) => Number(c.n) === Number(kept.n))) return Number(kept.n);
    const lastCh = Number(lastChStr) || null;
    if (lastId === msId && lastCh && eligible.some((c) => Number(c.n) === lastCh)) return lastCh;
    let best = null;
    for (const c of chs) { if ((c.words || 0) > 0 && (!best || String(c.lastEdited || '') >= String(best.lastEdited || ''))) best = c; }
    return Number((best || eligible[0]).n);
  }

  function openChapterAt(n, rawOffset = null, suffix = '') {
    const ch = chapterByN(n);
    if (ch && rawOffset != null) ctx.store.set('place.' + msId, placeIn(ch, rawOffset));
    ctx.store.set('last.studio', `${msId}/${nn(n)}`);
    ctx.go(`#studio/${msId}/${nn(n)}${suffix}`);
  }

  function openStoppedAtEnd() {
    const openCh = chapterByN(stoppedN) || chapters()[0];
    if (!openCh) return;
    const openN = Number(openCh.n);
    openChapterAt(openN, proseOf(openN).length);
  }

  function onDismiss(key, label, originEl) {
    const list = originEl?.closest?.('.tb-ledger-list');
    const items = list ? [...list.querySelectorAll('.tb-ledger-row')] : [];
    const idx = items.indexOf(originEl);
    dismissed.add(key);
    saveDismissed();
    renderLedger();
    pushUndo({
      label: 'Put away.',
      undo: () => { dismissed.delete(key); saveDismissed(); renderLedger(); },
    });
    const nextRows = [...ledgerCol.querySelectorAll('.tb-ledger-row')];
    (nextRows[Math.min(idx, nextRows.length - 1)] || root).focus({ preventScroll: true });
  }

  async function saveOrderNow(nextOrder, prevOrder, label, focusN = null) {
    if (dead || !draft) return;
    if (draft.provisional) await freshDraftReady;
    if (dead || !draft) return;
    const base = Object.fromEntries(Object.entries(draft.texts || {}).map(([k, v]) => [k, v.rev]));
    try {
      const res = await ctx.api('PUT', `/api/manuscripts/${encodeURIComponent(msId)}/draft`, { base, orderRev: draft.orderRev, order: nextOrder, texts: {} });
      draft.manuscript = res.manuscript;
      draft.orderRev = res.orderRev;
      for (const [k, rev] of Object.entries(res.revs || {})) { if (draft.texts[k]) draft.texts[k].rev = rev; }
      ctx.kept?.(draft.manuscript);
      ctx.onDraftMutated?.(msId);
      keepTableCache(msId, { draft });
      if (prevOrder) {
        const myEpoch = orderEpoch;
        pushUndo({
          kind: 'order',
          label,
          undo: () => inOrder(() => {
            if (dead || !draft || myEpoch !== orderEpoch) return;
            return saveOrderNow(reconcileOrderForUndo(prevOrder, parts(), chapters()), null, '', focusN);
          }),
        });
      }
      renderHeader();
      renderManuscript();
      renderLedger();
      if (focusN != null) manuscriptCol.querySelector(`.tb-open-sheet[data-n="${focusN}"] .tb-open-hit, .tb-sheet[data-n="${focusN}"] .tb-sheet-open`)?.focus({ preventScroll: true });
      else if (!chapters().length) manuscriptCol.querySelector('.tb-add-chapter')?.focus({ preventScroll: true });
    } catch (err) {
      if (err?.status === 409) {
        orderEpoch++;
        for (let i = undoStack.length - 1; i >= 0; i--) { if (undoStack[i].kind === 'order') undoStack.splice(i, 1); }
        await reloadDraft();
        setStatus('Chapter order changed elsewhere. Refreshed.');
      } else setStatus(err?.message || 'Could not save chapter order.');
    }
  }

  function shiftChapter(movingN, delta) {
    return inOrder(() => {
      if (dead || !draft) return;
      const chs = [...chapters()];
      const fromIdx = chs.findIndex((c) => Number(c.n) === Number(movingN));
      const toIdx = fromIdx + delta;
      if (fromIdx < 0 || toIdx < 0 || toIdx >= chs.length || fromIdx === toIdx) return;
      const prevOrder = buildOrderPayload(parts(), chs);
      const targetPart = chs[toIdx]?.part;
      const [moved] = chs.splice(fromIdx, 1);
      if (targetPart !== undefined) moved.part = targetPart;
      chs.splice(toIdx, 0, moved);
      return saveOrderNow(buildOrderPayload(parts(), chs), prevOrder, 'Moved chapter.', Number(moved.n));
    });
  }

  function reorderChapter(movingN, targetN, after = false) {
    return inOrder(() => {
      if (dead || !draft) return;
      const chs = [...chapters()];
      const fromIdx = chs.findIndex((c) => Number(c.n) === Number(movingN));
      if (fromIdx < 0) return;
      const prevOrder = buildOrderPayload(parts(), chs);
      if (targetN == null) {
        if (fromIdx === chs.length - 1) return;
        const lastPart = chs[chs.length - 1]?.part;
        const [moved] = chs.splice(fromIdx, 1);
        if (lastPart !== undefined) moved.part = lastPart;
        chs.push(moved);
        return saveOrderNow(buildOrderPayload(parts(), chs), prevOrder, 'Moved chapter.', Number(movingN));
      }
      const toIdx = chs.findIndex((c) => Number(c.n) === Number(targetN));
      if (toIdx < 0 || fromIdx === toIdx) return;
      const targetPart = chs[toIdx]?.part;
      const [moved] = chs.splice(fromIdx, 1);
      const baseIdx = chs.findIndex((c) => Number(c.n) === Number(targetN));
      const destIdx = after ? baseIdx + 1 : baseIdx;
      const nextPart = targetPart !== undefined ? targetPart : moved.part;
      if (destIdx === fromIdx && nextPart === moved.part) return;
      if (targetPart !== undefined) moved.part = targetPart;
      chs.splice(destIdx, 0, moved);
      return saveOrderNow(buildOrderPayload(parts(), chs), prevOrder, 'Moved chapter.', Number(movingN));
    });
  }

  let addingChapter = false;
  let lastChapterAddedAt = 0;
  function addNewChapter(e) {
    if (e?.detail > 1 || addingChapter || Date.now() - lastChapterAddedAt < 450) return;
    addingChapter = true;
    lastChapterAddedAt = Date.now();
    for (const btn of manuscriptCol.querySelectorAll('.tb-add-chapter')) btn.disabled = true;
    return inOrder(async () => {
      try {
        if (dead || !draft) return;
        if (draft.provisional) await freshDraftReady;
        if (dead || !draft) return;
        const chs = chapters(), wasEmpty = !chs.length;
        const newN = Number(draft.nextN || Math.max(0, ...chs.map((c) => Number(c.n))) + 1);
        const part = activePart !== UNSET ? activePart : (parts().length ? Number(parts().at(-1).n) : null);
        const partRank = new Map(parts().map((p, i) => [Number(p.n), i]));
        const targetRank = part == null ? -1 : (partRank.get(Number(part)) ?? partRank.size);
        let insertAt = 0;
        for (let i = 0; i < chs.length; i++) {
          const r = chs[i].part == null ? -1 : (partRank.get(Number(chs[i].part)) ?? partRank.size);
          if (r <= targetRank) insertAt = i + 1;
        }
        const nextChs = [...chs.slice(0, insertAt), { n: newN, title: '', part, words: 0, summary: '' }, ...chs.slice(insertAt)];
        const base = Object.fromEntries(Object.entries(draft.texts || {}).map(([k, v]) => [k, v.rev]));
        try {
          const res = await ctx.api('PUT', `/api/manuscripts/${encodeURIComponent(msId)}/draft`, {
            base, orderRev: draft.orderRev, order: buildOrderPayload(parts(), nextChs), texts: { [nn(newN)]: '' },
          });
          draft.manuscript = res.manuscript;
          draft.orderRev = res.orderRev;
          draft.nextN = newN + 1;
          draft.texts[nn(newN)] = { text: '', rev: res.revs?.[nn(newN)] || '' };
          if (wasEmpty) stoppedN = newN;
          planKeeper.adoptServer(msId, newN, null);
          ctx.kept?.(draft.manuscript);
          ctx.onDraftMutated?.(msId);
          keepTableCache(msId, { draft });
          renderHeader();
          renderManuscript();
          manuscriptCol.querySelector(`.tb-sheet[data-n="${newN}"] .tb-sheet-open, .tb-open-sheet[data-n="${newN}"] .tb-open-hit`)?.focus({ preventScroll: true });
          const myEpoch = orderEpoch;
          pushUndo({
            kind: 'order',
            label: 'Added chapter.',
            undo: () => inOrder(async () => {
              if (dead || !draft || myEpoch !== orderEpoch) return;
              const live = chapterByN(newN);
              if (!live || (live.words || 0) > 0 || proseOf(newN).trim()) { setStatus('Chapter already has words and was kept.'); return; }
              const keptChs = chapters().filter((c) => Number(c.n) !== newN);
              await saveOrderNow(buildOrderPayload(parts(), keptChs), null, '', null);
            }),
          });
        } catch (err) {
          lastChapterAddedAt = 0;
          setStatus(err?.message || 'Could not add chapter.');
        }
      } finally {
        addingChapter = false;
        if (!dead) for (const btn of manuscriptCol.querySelectorAll('.tb-add-chapter')) btn.disabled = false;
      }
    });
  }

  function closeNotesLeaf() {
    notesLeafOpen = false;
    notesLeafEl.hidden = true;
    notesLeafEl.replaceChildren();
    headerEl.querySelector('.tb-way-notes')?.setAttribute('aria-expanded', 'false');
  }

  async function attachBookFolder(folderPath, openAfter = false) {
    try {
      const res = await ctx.api('PUT', `/api/manuscripts/${encodeURIComponent(msId)}/belongs`, { folders: [folderPath] });
      bookFolders = res?.folders || [folderPath];
      closeNotesLeaf();
      renderHeader();
      refreshNotes();
      setStatus(`Notes folder set to ${folderPath}.`);
      if (openAfter) ctx.go(`#human-memory/f/${enc(bookFolders[0])}`);
    } catch (err) {
      setStatus(err?.message || 'Could not attach folder.');
    }
  }

  async function openNotesLeaf() {
    if (notesLeafOpen) { closeNotesLeaf(); return; }
    switcher.closeSwitcher();
    notesLeafOpen = true;
    notesLeafEl.hidden = false;
    headerEl.querySelector('.tb-way-notes')?.setAttribute('aria-expanded', 'true');
    notesLeafEl.replaceChildren(h('span', { class: 'tb-notes-leaf-h' }, 'Choose a notes folder'));
    const tree = await read('/api/notes/tree?includeAttachments=false').catch(() => ({ folders: [] }));
    if (dead || !notesLeafOpen) return;
    const folders = tree?.folders || [];
    const nameInput = h('input', { type: 'text', class: 'tb-new-folder-input', placeholder: 'New folder', 'aria-label': 'New folder name' });
    const newForm = h(
      'form',
      {
        class: 'tb-new-folder-form',
        onsubmit: async (e) => {
          e.preventDefault();
          const name = nameInput.value.trim();
          if (!name) { nameInput.focus(); return; }
          try {
            const created = await ctx.api('POST', '/api/notes/folder', { path: name });
            await attachBookFolder(created?.folder || name, false);
          } catch (err) {
            setStatus(err?.message || 'Could not create folder.');
          }
        },
      },
      nameInput,
      h('button', { type: 'submit', class: 'tb-new-folder-btn' }, 'Create')
    );
    const listEl = folders.length
      ? h('ul', { class: 'tb-notes-leaf-list' }, ...folders.map((f) => h(
          'li',
          null,
          h('button', { type: 'button', class: 'tb-notes-leaf-item', onclick: () => attachBookFolder(f.path, false) }, f.name || f.path)
        )))
      : null;
    notesLeafEl.replaceChildren(...[listEl, newForm].filter(Boolean));
    (notesLeafEl.querySelector('.tb-notes-leaf-item') || nameInput).focus();
  }

  function renderHeader() {
    if (!draft?.manuscript) return;
    const m = draft.manuscript, chs = chapters(), essay = isEssay();
    const totalWords = chs.reduce((sum, c) => sum + (Number(c.words) || 0), 0);
    const stats = chs.length > 1
      ? [plural(chs.length, essay ? 'section' : 'chapter', essay ? 'sections' : 'chapters'), ...(totalWords > 0 ? [plural(totalWords, 'word', 'words')] : [])].join(' · ')
      : totalWords > 0 ? plural(totalWords, 'word', 'words') : '';
    const chCode = nn(stoppedN);
    const notesEl = bookFolders.length
      ? h('a', { class: 'tb-way', href: `#human-memory/f/${enc(bookFolders[0])}` }, 'Note folder')
      : h('button', { type: 'button', class: 'tb-way tb-way-notes', 'aria-expanded': String(notesLeafOpen), onclick: (e) => { e.stopPropagation(); openNotesLeaf(); } }, 'Note folder');

    const focusedLeaf = notesLeafOpen && notesLeafEl.contains(document.activeElement) ? document.activeElement : null;
    const leafSel = focusedLeaf && 'selectionStart' in focusedLeaf ? [focusedLeaf.selectionStart, focusedLeaf.selectionEnd] : null;
    headerEl.replaceChildren(
      h(
        'div',
        { class: 'tb-head-left' },
        h('div', { class: 'tb-switcher-wrap' }, h('h1', { class: 'tb-title-text' }, m.title || UNTITLED), switcher.menuEl),
        stats ? h('span', { class: 'tb-stats' }, stats) : null,
        h(
          'nav',
          { class: 'tb-ways', 'aria-label': 'Book tools' },
          h('a', { class: 'tb-way', href: `#studio/${msId}/${chCode}?panel=people&from=home` }, 'People'),
          h('span', { class: 'tb-notes-anchor' }, notesEl, notesLeafEl),
          h('a', { class: 'tb-way', href: `#studio/${msId}/${chCode}?panel=sources&from=home` }, 'Sources'),
          h('a', { class: 'tb-way', href: `#studio/${msId}/${chCode}?panel=versions&from=home` }, 'Versions'),
          h('a', { class: 'tb-way', href: `#questions/${msId}` }, 'Questions'),
          h('a', { class: 'tb-way', href: `#export/${msId}` }, 'Export')
        )
      ),
      h(
        'div',
        { class: 'tb-head-right' },
        h('button', { type: 'button', class: 'primary tb-write-btn', title: 'Return to writing (Enter or Esc)', onclick: openStoppedAtEnd }, 'Write')
      )
    );
    if (focusedLeaf?.isConnected) {
      focusedLeaf.focus({ preventScroll: true });
      if (leafSel) { try { focusedLeaf.setSelectionRange(leafSel[0], leafSel[1]); } catch {} }
    }
  }

  function makePlanEditor(n, { autofocus = false, onDone = null } = {}) {
    const numN = Number(n);
    const conflict = planKeeper.conflictOf(msId, numN);
    let entry = liveEditors.get(numN);
    if (entry) {
      entry.onDone = onDone;
      if (!planKeeper.isDirty(msId, numN) && document.activeElement !== entry.ta) {
        const freshText = planToCardText(planNow(numN));
        entry.ta.value = freshText;
        entry.initial = freshText;
        entry.dirty = false;
      }
      entry.setConflict(conflict);
      if (autofocus) {
        wantPlanFocus = false;
        queueMicrotask(() => {
          if (entry.ta.isConnected) {
            entry.ta.scrollIntoView({ block: 'nearest' });
            entry.ta.focus({ preventScroll: true });
          }
        });
      }
      return entry.wrap;
    }

    const curPlan = planNow(numN);
    const initial = planToCardText(curPlan);
    const conflictHost = h('div', { class: 'tb-plan-conflict-host', hidden: true });
    entry = { dirty: false, initial, onDone, wrap: null, ta: null, setConflict: null };

    const finish = () => {
      if (entry.dirty) planKeeper.flush(msId, numN, sendPlan);
      if (planKeeper.conflictOf(msId, numN)) return;
      liveEditors.delete(numN);
      entry.onDone?.();
    };

    const ta = h('textarea', {
      class: 'tb-slip-editor',
      rows: '6',
      placeholder: 'Write what happens in this chapter…',
      'aria-label': 'Chapter plan',
      oninput: () => {
        if (!entry.dirty && ta.value === entry.initial) return;
        entry.dirty = true;
        planKeeper.edit(msId, numN, (cur) => cardTextToPlanPatch(cur, ta.value), sendPlan);
      },
      onkeydown: (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          finish();
        }
      },
      onblur: () => {
        if (redrawing) return;
        if (entry.dirty) planKeeper.flush(msId, numN, sendPlan);
      },
    });
    ta.value = initial;
    if (autofocus) {
      wantPlanFocus = false;
      queueMicrotask(() => {
        if (ta.isConnected) {
          ta.scrollIntoView({ block: 'nearest' });
          ta.focus({ preventScroll: true });
        }
      });
    }

    const doneBtn = h('button', {
      type: 'button',
      class: 'tb-plan-done',
      onclick: (e) => {
        e.stopPropagation();
        finish();
      },
    }, 'Done');
    const foot = h('div', { class: 'tb-plan-edit-foot' }, doneBtn);

    const setConflict = (c) => {
      doneBtn.hidden = Boolean(c);
      if (!c) { conflictHost.hidden = true; conflictHost.replaceChildren(); return; }
      conflictHost.hidden = false;
      conflictHost.replaceChildren(
        h(
          'div',
          { class: 'tb-plan-conflict', role: 'alert' },
          h('span', null, 'Changed elsewhere.'),
          h('button', { type: 'button', class: 'tb-conflict-btn', onclick: () => planKeeper.keepMine(msId, numN, sendPlan) }, 'Keep mine'),
          h('button', {
            type: 'button',
            class: 'tb-conflict-btn',
            onclick: () => {
              const adopted = planKeeper.useOther(msId, numN);
              const nextText = planToCardText(adopted || planNow(numN));
              ta.value = nextText;
              entry.initial = nextText;
              entry.dirty = false;
            },
          }, 'Use theirs')
        )
      );
    };
    setConflict(conflict);

    const wrap = h('div', { class: 'tb-plan-edit-wrap', 'data-plan-n': String(numN) }, conflictHost, ta, foot);
    entry.wrap = wrap;
    entry.ta = ta;
    entry.setConflict = setConflict;
    liveEditors.set(numN, entry);
    return wrap;
  }

  function buildOpenFocal(openCh, openIdx) {
    const essay = isEssay(), openN = Number(openCh.n), openPlan = planNow(openN), openProse = proseOf(openN);
    const openForm = cardFormOf(openCh, openPlan);
    const openPartObj = openCh.part != null ? parts().find((p) => Number(p.n) === Number(openCh.part)) : null;
    const tail = openForm === 'draft' ? tailParagraphs(openProse, { maxChars: 2600, maxParas: 7, sources: sourceIndex }) : null;
    const openPlanPreview = openForm === 'plan' ? planPreviewText(openPlan) : '';
    const planPreview = openPlanPreview ? cleanExcerpt(openPlanPreview, 520, sourceIndex) : '';

    const openBodyEl = tail?.paragraphs?.length
      ? h('div', { class: 'tb-open-prose' }, ...tail.paragraphs.map((blk, i) => h(
          'p',
          { class: 'tb-open-p', 'data-block-from': String(blk.rawFrom), 'data-raw-from': String(blk.rawFrom), 'data-raw-to': String(blk.rawTo) },
          renderFormattedInline(blk.raw ?? blk.text, { open: true, sources: sourceIndex }),
          i === tail.paragraphs.length - 1 ? h('span', { class: 'tb-caret', 'aria-hidden': 'true' }) : null
        )))
      : planPreview
        ? h('div', { class: 'tb-open-prose is-plan-only' }, h('p', { class: 'tb-open-p' }, renderFormattedInline(openPlanPreview, { maxChars: 520, open: true, sources: sourceIndex })))
        : h('div', { class: 'tb-open-blank' }, h('span', { class: 'tb-caret is-blank', 'aria-hidden': 'true' }));

    const focalEditing = editingPlanN === openN || Boolean(planKeeper.conflictOf(msId, openN));
    const showFocalPlan = hasPlanCardContent(openPlan) || focalEditing;
    const canAddFocalPlan = openForm === 'draft' && !showFocalPlan;

    const openSheet = h(
      'div',
      { class: `tb-open-sheet form-${openForm} ${openForm === 'draft' ? `layers-${draftLayersOf(openCh)}` : ''}${canAddFocalPlan ? ' can-plan' : ''}`.trim(), 'data-n': String(openN) },
      h('span', { class: 'tb-reg is-tl', 'aria-hidden': 'true' }),
      h('span', { class: 'tb-reg is-br', 'aria-hidden': 'true' }),
      h(
        'button',
        {
          type: 'button',
          class: 'tb-open-hit',
          'aria-label': `Open ${chapterLabel(openCh, openIdx, essay)} to write`,
          onclick: (e) => openChapterAt(openN, openForm === 'draft' && e.detail > 0 ? clickedOffsetInProse(e, openSheet.querySelector('.tb-open-prose'), openProse) : openProse.length),
        },
        h(
          'div',
          { class: 'tb-open-top' },
          h('span', { class: 'tb-open-folio' }, h('span', { class: 'tb-folio-no' }, String(openIdx + 1)), openPartObj ? h('span', { class: 'tb-folio-part' }, openPartObj.title) : null),
          (openCh.words || 0) > 0 ? h('span', { class: 'tb-open-words' }, plural(openCh.words, 'word', 'words')) : null
        ),
        h('h2', { class: 'tb-open-title' }, chapterLabel(openCh, openIdx, essay)),
        openBodyEl
      ),
      canAddFocalPlan
        ? h('button', {
            type: 'button',
            class: 'tb-plan-add tb-open-plan-add',
            'aria-label': `Plan ${chapterLabel(openCh, openIdx, essay)}`,
            onclick: (e) => { e.stopPropagation(); editingPlanN = openN; wantPlanFocus = true; renderManuscript(); },
          }, 'Plan')
        : null,
      openForm === 'empty' && editingPlanN !== openN && !planKeeper.conflictOf(msId, openN)
        ? h(
            'div',
            { class: 'tb-empty-pick tb-open-empty-pick' },
            h('button', { type: 'button', class: 'tb-empty-act', onclick: () => openChapterAt(openN, 0) }, 'Write'),
            h('button', { type: 'button', class: 'tb-empty-act', onclick: () => { editingPlanN = openN; wantPlanFocus = true; renderManuscript(); } }, 'Plan')
          )
        : null
    );

    const planParts = [];
    if (openPlan) {
      const status = String(openPlan.status || '').trim();
      if (status && status !== 'empty') planParts.push(h('p', { class: 'tb-card-p tb-card-stage' }, `Stage: ${status}`));
      const summary = String(openPlan.plan || openPlan.summary || '').trim();
      if (summary) {
        for (const para of summary.split(/\r?\n/)) {
          const line = para.trim();
          if (line) planParts.push(h('p', { class: 'tb-card-p' }, renderFormattedInline(line, { open: true })));
        }
      }
      for (const s of openPlan.scenes || []) { if (String(s || '').trim()) planParts.push(h('p', { class: 'tb-card-p' }, renderFormattedInline(String(s).trim(), { open: true }))); }
      for (const t of openPlan.lines || openPlan.threads || []) { if (String(t || '').trim()) planParts.push(h('p', { class: 'tb-card-p' }, renderFormattedInline(String(t).trim(), { open: true }))); }
      (openPlan.questions || []).forEach((q, qi) => {
        const clean = String(q || '').trim();
        if (!clean) return;
        const lit = litQuestion && litQuestion.n === openN && litQuestion.qIndex === qi;
        planParts.push(h('p', { class: 'tb-card-p tb-card-q' + (lit ? ' is-lit' : ''), 'data-q-index': String(qi), tabindex: '-1' }, renderFormattedInline(clean, { open: true })));
      });
    }
    const planCard = showFocalPlan
      ? h(
          'aside',
          { class: 'tb-plan-card' + (focalEditing ? ' is-editing' : ''), 'data-card-n': String(openN), 'aria-label': 'Chapter plan' },
          h('div', { class: 'tb-card-top' }, h('span', { class: 'tb-card-label' }, 'Plan')),
          focalEditing
            ? makePlanEditor(openN, { autofocus: wantPlanFocus && editingPlanN === openN, onDone: () => { editingPlanN = null; wantPlanFocus = false; renderManuscript(); renderLedger(); } })
            : h('button', { type: 'button', class: 'tb-card-readonly', 'aria-label': 'Edit chapter plan', onclick: () => { editingPlanN = openN; wantPlanFocus = true; renderManuscript(); } }, ...planParts)
        )
      : null;

    return h('section', { class: 'tb-focal' + (planCard ? '' : ' no-card'), 'aria-label': 'Open chapter' }, h('div', { class: 'tb-open-wrap' }, openSheet), planCard);
  }

  function dropSideFor(slotEl, movingN, targetN, clientX) {
    const chs = chapters();
    const fromIdx = chs.findIndex((c) => Number(c.n) === Number(movingN));
    const toIdx = chs.findIndex((c) => Number(c.n) === Number(targetN));
    if (fromIdx >= 0 && toIdx === fromIdx + 1) return true; // right after next chapter (before it is a no-op)
    if (fromIdx >= 0 && toIdx === fromIdx - 1) return false; // right before previous chapter (after it is a no-op)
    const r = slotEl.getBoundingClientRect();
    return Number.isFinite(clientX) && r.width > 0 ? clientX > r.left + r.width / 2 : false;
  }

  function clearDropMarks() {
    manuscriptCol.querySelectorAll('.is-drop-before, .is-drop-after').forEach((x) => {
      x.classList.remove('is-drop-before', 'is-drop-after');
    });
  }

  function bindDrag(slotEl, n) {
    slotEl.addEventListener('dragstart', (e) => { draggingN = n; slotEl.classList.add('is-dragging'); e.dataTransfer?.setData('text/plain', String(n)); });
    slotEl.addEventListener('dragend', () => { draggingN = null; slotEl.classList.remove('is-dragging'); clearDropMarks(); });
    slotEl.addEventListener('dragover', (e) => {
      const from = draggingN;
      if (from == null || from === n) return;
      e.preventDefault();
      const after = dropSideFor(slotEl, from, n, e.clientX);
      slotEl.classList.toggle('is-drop-after', after);
      slotEl.classList.toggle('is-drop-before', !after);
    });
    slotEl.addEventListener('dragleave', () => slotEl.classList.remove('is-drop-before', 'is-drop-after'));
    slotEl.addEventListener('drop', (e) => {
      e.preventDefault();
      const from = draggingN ?? Number(e.dataTransfer?.getData('text/plain'));
      const after = slotEl.classList.contains('is-drop-after') || (from ? dropSideFor(slotEl, from, n, e.clientX) : false);
      clearDropMarks();
      draggingN = null;
      if (from && from !== n) reorderChapter(from, n, after);
    });
  }

  function captureManuscriptFocus() {
    const active = document.activeElement;
    if (!active || !manuscriptCol.contains(active)) return null;
    if (active.classList.contains('tb-slip-editor')) {
      return {
        kind: 'editor',
        ta: active,
        s0: active.selectionStart,
        s1: active.selectionEnd,
        scrollTop: active.scrollTop,
      };
    }
    const n = active.closest('[data-n]')?.dataset.n ?? null;
    if (active.classList.contains('tb-open-hit')) return { kind: 'control', selector: `.tb-open-sheet[data-n="${n}"] .tb-open-hit` };
    if (active.classList.contains('tb-sheet-open')) return { kind: 'control', selector: `.tb-sheet[data-n="${n}"] .tb-sheet-open` };
    if (active.classList.contains('tb-part-tab')) return { kind: 'control', selector: `.tb-part-tab[data-part="${CSS.escape(active.dataset.part ?? '')}"]` };
    if (active.classList.contains('tb-add-chapter')) return { kind: 'control', selector: '.tb-add-chapter' };
    if (active.classList.contains('tb-card-readonly')) return { kind: 'control', selector: `.tb-plan-card[data-card-n="${active.closest('[data-card-n]')?.dataset.cardN}"] .tb-card-readonly` };
    return null;
  }

  function restoreManuscriptFocus(saved) {
    if (!saved) return;
    if (saved.kind === 'editor') {
      if (saved.ta?.isConnected) {
        saved.ta.focus({ preventScroll: true });
        try { saved.ta.setSelectionRange(saved.s0, saved.s1); } catch {}
        saved.ta.scrollTop = saved.scrollTop;
      }
      return;
    }
    if (saved.kind === 'control' && saved.selector) {
      manuscriptCol.querySelector(saved.selector)?.focus({ preventScroll: true });
    }
  }

  function renderManuscript() {
    if (!draft?.manuscript) return;
    const saved = captureManuscriptFocus();
    redrawing = true;
    let fitNow = null;
    try {
      for (const keyN of [...liveEditors.keys()]) {
        if (keyN !== editingPlanN && !planKeeper.conflictOf(msId, keyN)) liveEditors.delete(keyN);
      }
      const chs = chapters(), ps = parts(), essay = isEssay();
      notebook.classList.toggle('is-band', chs.length > 12);
      const openCh = chapterByN(stoppedN) || chs[0];
      if (!openCh) {
        root.classList.remove('is-single-chapter', 'is-few-chapters');
        manuscriptCol.replaceChildren(
          h(
            'div',
            { class: 'tb-solo-add tb-empty-start' },
            h(
              'button',
              {
                type: 'button',
                class: 'tb-add-chapter',
                'aria-label': essay ? 'New section' : 'New chapter',
                title: essay ? 'New section' : 'New chapter',
                onclick: (e) => addNewChapter(e),
              },
              essay ? '+ New section' : '+ New chapter'
            )
          )
        );
        fitNotes();
        return;
      }
      const openN = Number(openCh.n), openIdx = chs.findIndex((c) => Number(c.n) === openN), isSingle = chs.length === 1;
      root.classList.toggle('is-single-chapter', isSingle);
      root.classList.toggle('is-few-chapters', chs.length > 1 && chs.length <= 4 && ps.length <= 1);
      const focal = buildOpenFocal(openCh, openIdx);

      fitNow = () => {
        if (dead) return;
        const proseEl = manuscriptCol.querySelector('.tb-open-prose:not(.is-plan-only)');
        if (proseEl) fitWholeLinesToCaret(proseEl);
        fitNotes();
      };

      if (isSingle) {
        manuscriptCol.replaceChildren(
          focal,
          h('div', { class: 'tb-solo-add' }, h('button', { type: 'button', class: 'tb-add-chapter', 'aria-label': essay ? 'New section' : 'New chapter', title: essay ? 'New section' : 'New chapter', onclick: (e) => addNewChapter(e) }, essay ? '+ New section' : '+ New chapter'))
        );
        return;
      }

      const groups = groupByParts(ps, chs), hasParts = groups.length > 1;
      if (hasParts) { if (activePart === UNSET || !groups.some((g) => g.part === activePart)) activePart = openCh.part != null ? Number(openCh.part) : groups[0]?.part ?? null; }
      else activePart = UNSET;

      const activeGroup = hasParts ? groups.find((g) => g.part === activePart) || groups[0] : groups[0];
      const idxByN = new Map(chs.map((c, i) => [Number(c.n), i]));
      const compact = chs.length <= 4 && !hasParts;
      root.classList.toggle('is-few-chapters', compact);
      if (compact) {
        const sheet = focal.querySelector('.tb-open-sheet');
        sheet.draggable = true;
        bindDrag(sheet, openN);
        sheet.querySelector('.tb-open-hit').addEventListener('keydown', e => {
          if (!e.altKey || !/^Arrow(Left|Right|Up|Down)$/.test(e.key)) return;
          e.preventDefault(); e.stopPropagation();
          shiftChapter(openN, /Left|Up/.test(e.key) ? -1 : 1);
        });
      }
      const spreadChs = activeGroup.chapters.filter(c => !compact || Number(c.n) !== openN);
      const roomy = !compact && spreadChs.length <= 6;
      const anySlip = spreadChs.some((c) => Number(c.words || 0) > 0 && hasPlanCardContent(planNow(Number(c.n))));

      const partsBar = hasParts
        ? h('div', { class: 'tb-parts-bar', role: 'tablist', 'aria-label': 'Parts' }, ...groups.map((g) => {
            const on = g.part === activeGroup.part;
            return h('button', { type: 'button', role: 'tab', class: 'tb-part-tab' + (on ? ' is-on' : ''), 'data-part': g.part == null ? '' : String(g.part), 'aria-selected': String(on), onclick: () => { activePart = g.part; renderManuscript(); } }, h('span', { class: 'tb-part-name' }, g.title), h('span', { class: 'tb-part-count' }, num(g.chapters.length)));
          }))
        : null;

      const sheetNodes = spreadChs.map((ch) => {
        const n = Number(ch.n), idx = idxByN.get(n) ?? 0, plan = planNow(n), form = cardFormOf(ch, plan);
        const isHere = n === openN, hasPlan = hasPlanCardContent(plan), title = chapterLabel(ch, idx, essay);
        const proseRaw = form === 'draft' ? openingProseRaw(proseOf(n), { maxParas: compact || roomy ? 3 : 2 }) : '';
        const cardChars = compact || roomy ? 200 : 145;
        const planPreviewRaw = hasPlan ? planPreviewText(plan) : '';
        const planText = form === 'plan' ? cleanExcerpt(planPreviewRaw, cardChars) : '';
        const hasConflict = Boolean(planKeeper.conflictOf(msId, n));
        const inlinePlanEdit = (editingPlanN === n || hasConflict) && n !== openN
          ? h(
              'div',
              { class: 'tb-slot-plan-editor' },
              h('div', { class: 'tb-slot-plan-head' }, h('span', { class: 'tb-slot-plan-no' }, String(idx + 1)), h('span', { class: 'tb-slot-plan-title' }, title)),
              makePlanEditor(n, { autofocus: wantPlanFocus && editingPlanN === n, onDone: () => { editingPlanN = null; wantPlanFocus = false; renderManuscript(); renderLedger(); } })
            )
          : null;

        const slipEl = !inlinePlanEdit && form === 'draft' && hasPlan
          ? h('button', { type: 'button', class: 'tb-sheet-slip', 'aria-label': `Edit plan for ${idx + 1}. ${title}`, onclick: (e) => { e.stopPropagation(); editingPlanN = n; wantPlanFocus = true; emptyChoiceN = null; renderManuscript(); } }, h('span', { class: 'tb-slip-words' }, cleanExcerpt(planPreviewRaw, 58)))
          : null;

        const canAddPlan = form === 'draft' && !hasPlan;

        const emptyPick = form === 'empty' && (chs.length <= 4 || emptyChoiceN === n) && editingPlanN !== n && !hasConflict
          ? h(
              'div',
              { class: 'tb-empty-pick' },
              h('button', { type: 'button', class: 'tb-empty-act', onclick: () => openChapterAt(n) }, 'Write'),
              h('button', { type: 'button', class: 'tb-empty-act', onclick: () => { editingPlanN = n; wantPlanFocus = true; emptyChoiceN = null; renderManuscript(); } }, 'Plan')
            )
          : null;

        const slotEl = h(
          'div',
          { class: `tb-slot form-${form}${hasPlan && form === 'draft' && !inlinePlanEdit ? ' has-slip' : ''}${isHere ? ' is-here' : ''}${inlinePlanEdit ? ' is-editing-plan' : ''}`, 'data-n': String(n), draggable: inlinePlanEdit ? 'false' : 'true' },
          slipEl,
          inlinePlanEdit || h(
            'article',
            { class: `tb-sheet form-${form} ${form === 'draft' ? `layers-${draftLayersOf(ch)}` : ''}${canAddPlan ? ' can-plan' : ''}${isHere ? ' is-here' : ''}`.trim(), 'data-n': String(n) },
            form === 'draft' ? h('span', { class: 'tb-reg is-sheet', 'aria-hidden': 'true' }) : null,
            h(
              'button',
              {
                type: 'button',
                class: 'tb-sheet-open',
                title,
                'aria-label': form === 'empty' ? `${idx + 1}. ${title}` : `Write ${idx + 1}. ${title}`,
                onclick: () => {
                  if (form === 'empty') { emptyChoiceN = emptyChoiceN === n ? null : n; renderManuscript(); return; }
                  openChapterAt(n);
                },
                onkeydown: (e) => {
                  if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowUp')) { e.preventDefault(); e.stopPropagation(); shiftChapter(n, -1); }
                  else if (e.altKey && (e.key === 'ArrowRight' || e.key === 'ArrowDown')) { e.preventDefault(); e.stopPropagation(); shiftChapter(n, 1); }
                },
              },
              h('div', { class: 'tb-sheet-top' }, h('span', { class: 'tb-sheet-no' }, String(idx + 1)), (ch.words || 0) > 0 ? h('span', { class: 'tb-sheet-words' }, plural(ch.words, 'word', 'words')) : null),
              h('div', { class: 'tb-sheet-title' }, title),
              proseRaw ? h('div', { class: 'tb-sheet-excerpt is-prose' }, renderFormattedInline(proseRaw, { maxChars: cardChars, open: true, sources: sourceIndex })) : planText ? h('div', { class: 'tb-sheet-excerpt is-plan' }, renderFormattedInline(planPreviewRaw, { maxChars: cardChars, open: true, sources: sourceIndex })) : null
            ),
            canAddPlan ? h('button', { type: 'button', class: 'tb-plan-add tb-sheet-plan-add', 'aria-label': `Plan ${idx + 1}. ${title}`, onclick: (e) => { e.stopPropagation(); editingPlanN = n; wantPlanFocus = true; emptyChoiceN = null; renderManuscript(); } }, 'Plan') : null,
            form === 'plan' ? h('button', { type: 'button', class: 'tb-empty-act tb-plan-edit-link', onclick: (e) => { e.stopPropagation(); editingPlanN = n; wantPlanFocus = true; renderManuscript(); } }, 'Edit plan') : null,
            emptyPick
          )
        );

        bindDrag(slotEl, n);
        return slotEl;
      });

      const addSlot = h(
        'div',
        { class: 'tb-slot form-add' },
        h('button', { type: 'button', class: 'tb-add-chapter', 'aria-label': essay ? 'New section' : 'New chapter', title: essay ? 'New section' : 'New chapter', onclick: (e) => addNewChapter(e) }, essay ? '+ New section' : '+ New chapter')
      );
      addSlot.addEventListener('dragover', (e) => {
        if (draggingN == null) return;
        const chs = chapters();
        if (chs.length && Number(chs[chs.length - 1]?.n) === Number(draggingN)) return;
        e.preventDefault();
        addSlot.classList.add('is-drop-before');
      });
      addSlot.addEventListener('dragleave', () => addSlot.classList.remove('is-drop-before'));
      addSlot.addEventListener('drop', (e) => {
        e.preventDefault();
        const from = draggingN ?? Number(e.dataTransfer?.getData('text/plain'));
        clearDropMarks();
        draggingN = null;
        if (from) reorderChapter(from, null, false);
      });

      manuscriptCol.replaceChildren(
        focal,
        h('section', { class: 'tb-spread' + (compact ? ' is-compact' : roomy ? ' is-roomy' : '') + (anySlip ? ' has-slips' : ''), 'aria-label': 'Chapters' }, partsBar, h('div', { class: 'tb-sheets' }, ...sheetNodes, addSlot))
      );
    } finally {
      redrawing = false;
      restoreManuscriptFocus(saved);
      if (fitNow) {
        fitNow();
        document.fonts?.ready?.then?.(fitNow);
      }
    }
  }

  function onOpenQuestion(n, qIndex) {
    stoppedN = Number(n);
    litQuestion = { n: stoppedN, qIndex: Number(qIndex) };
    const ch = chapterByN(stoppedN);
    if (ch && parts().length) activePart = ch.part != null ? Number(ch.part) : null;
    renderHeader();
    renderManuscript();
    renderLedger();
    const target = manuscriptCol.querySelector(`.tb-plan-card[data-card-n="${stoppedN}"] .tb-card-q[data-q-index="${qIndex}"]`);
    if (target) { target.scrollIntoView({ block: 'nearest' }); target.focus({ preventScroll: true }); }
  }

  const renderLedger = () => draft?.manuscript && renderLedgerView(ledgerCol, root, { msId, stoppedN, draft, plansByN, daysData, askedList, suggestionsList, recentNotes, bookFolders, dismissed, onDismiss, openChapterAt, onOpenQuestion, sources: sourceIndex });
  const renderProjectsFooter = () => renderProjectsFooterView(projectsFooter, root, { msId, projectsList, fallbackManuscripts: ctx.A.manuscripts, sources: sourceIndex });

  function maybeLoadSources() {
    if (sourcesLoaded || sourcesLoading || dead || reads.signal.aborted || !draft) return;
    const hasCite = Object.values(draft.texts || {}).some((t) => t?.text && t.text.includes('@'));
    if (!hasCite) return;
    sourcesLoading = true;
    read('/api/sources').then((res) => {
      sourcesLoading = false;
      if (dead || reads.signal.aborted) return;
      sourceIndex = buildSourceIndex(res);
      sourcesLoaded = true;
      if (draft && !document.activeElement?.classList?.contains?.('tb-slip-editor')) {
        renderManuscript();
        renderProjectsFooter();
      }
    }).catch(() => { sourcesLoading = false; });
  }

  function applyPlansRead(plansRes) {
    const map = plansRes?.plans || {};
    const activeTa = document.activeElement?.classList?.contains?.('tb-slip-editor') ? document.activeElement : null;
    const activeN = Number(activeTa?.closest?.('[data-plan-n]')?.dataset?.planN || 0);
    plansByN = new Map();
    for (const ch of chapters()) {
      const n = Number(ch.n), serverPlan = map[nn(n)] || map[String(n)] || null;
      planKeeper.observeRead(msId, n, serverPlan, { emptyRev: plansRes?.emptyRev || null, fieldFocused: Boolean(activeTa && activeN === n), verified: Boolean(plansRes) });
      plansByN.set(n, planKeeper.planOf(msId, n, serverPlan));
    }
  }

  function fitNotes() {
    notebook.classList.remove('three', 'four', 'five');
    if (notebook.hidden || notebook.classList.contains('is-band') || root.clientWidth < 1500) return;
    for (const size of ['three', 'four', 'five']) {
      notebook.classList.add(size);
      if (root.scrollHeight > root.clientHeight + 1) { notebook.classList.remove(size); break; }
    }
  }

  function applyNotesResult(r) {
    if (!r) return;
    bookFolders = r.belongs?.folders || [];
    const { groups, recent } = planningIndex(r.notes || [], bookFolders);
    recentNotes = recent;
    notebook.hidden = !groups.length;
    notebook.replaceChildren(...groups.map(({ path, label, notes }) => h('div', { class: 'tb-folio' },
      h('h3', {}, h('a', { href: '#human-memory/f/' + enc(path) }, label || path.split('/').pop()), h('small', {}, String(notes.length))),
      ...notes.slice(0, 5).map(note => {
        const [title, date] = noteLabel(note.title);
        return h('a', { href: '#human-memory/n/' + enc(note.path), title: note.title }, title, date ? h('small', {}, date) : null);
      })
    )));
    if (bookFolders.length && notesLeafOpen) closeNotesLeaf();
  }

  function refreshNotes() {
    return postRead('/api/studio/notes', { id: msId, others: [], title: '', haystack: '', paths: [], find: true, dashboard: true }).catch(() => null).then((r) => {
      if (dead || !r) return;
      keepTableCache(msId, { notesRes: r });
      applyNotesResult(r);
      if (draft) { renderHeader(); renderLedger(); fitNotes(); }
    });
  }

  let freshDraftReady = Promise.resolve();

  async function loadAll() {
    let pendingSettled = true;
    let pendingPromise = null;
    if (ctx.pending) {
      pendingSettled = false;
      pendingPromise = Promise.resolve(ctx.pending()).catch(() => {}).finally(() => { pendingSettled = true; });
      await Promise.race([pendingPromise, new Promise((resolve) => setTimeout(resolve, 60))]);
    }
    if (dead || reads.signal.aborted) return;
    const encId = encodeURIComponent(msId);
    const cached = tableCache.get(msId) || null;
    const warmDraft = ctx.initialDraft || cached?.draft || null;

    if (warmDraft?.manuscript) {
      projectsFooter.before(notebook);
      draft = warmDraft;
      if (cached?.daysData) daysData = cached.daysData;
      if (cached?.askedList) { askedList = cached.askedList; askedLoaded = true; }
      if (cached?.suggestionsList) { suggestionsList = cached.suggestionsList; sugFull = cached.sugFull || null; }
      if (cached?.projectsList) { projectsList = cached.projectsList; switcher.syncProjects(); }
      if (cached?.notesRes) applyNotesResult(cached.notesRes);
      stoppedN = resolveStoppedChapter();
      plansByN = new Map();
      for (const ch of chapters()) {
        const n = Number(ch.n);
        plansByN.set(n, planKeeper.planOf(msId, n, null));
      }
      renderHeader();
      renderProjectsFooter();
      renderLedger();
      renderManuscript();
      maybeLoadSources();
      if (pendingScrollTop != null) {
        const y = pendingScrollTop;
        pendingScrollTop = null;
        requestAnimationFrame(() => { if (!dead && root.isConnected) root.scrollTop = y; });
      }

      // Reconcile fresh server state in the background after any parting save lands.
      freshDraftReady = (async () => {
        await ctx.pending?.();
        if (dead || reads.signal.aborted) return;
        const notesReady = refreshNotes();
        const projectsReady = read('/api/studio/projects').catch(() => null).then((r) => {
          if (dead || !r) return;
          projectsList = r.projects || [];
          keepTableCache(msId, { projectsList });
          switcher.syncProjects();
          if (draft) { renderProjectsFooter(); fitNotes(); }
        });
        const [draftRes, plansRes, daysRes, askedRes, sugRes] = await Promise.all([
          read(`/api/manuscripts/${encId}/draft`).catch(() => null),
          read(`/api/manuscripts/${encId}/plans`).catch(() => null),
          read(`/api/manuscripts/${encId}/days`).catch(() => null),
          read(`/api/manuscripts/${encId}/asked`).catch(() => null),
          read(`/api/manuscripts/${encId}/suggestions`).catch(() => null),
        ]);
        if (dead || reads.signal.aborted) return;
        if (draftRes) { draft = draftRes; keepTableCache(msId, { draft: draftRes }); }
        if (daysRes) { daysData = daysRes; keepTableCache(msId, { daysData: daysRes }); }
        if (askedRes) { askedList = askedRes.asked || []; askedLoaded = true; keepTableCache(msId, { askedList }); }
        if (sugRes) { suggestionsList = sugRes.suggestions || []; sugFull = sugRes; keepTableCache(msId, { suggestionsList, sugFull }); }
        if (plansRes) applyPlansRead(plansRes);
        if (!chapterByN(stoppedN)) stoppedN = resolveStoppedChapter();
        renderHeader();
        renderProjectsFooter();
        renderLedger();
        if (!document.activeElement?.classList?.contains?.('tb-slip-editor')) renderManuscript();
        maybeLoadSources();
        await Promise.allSettled([notesReady, projectsReady]);
      })();
      return;
    }

    // Cold open (no known draft yet): load fast small JSONs together so first paint has final column geometry.
    const notesReady = refreshNotes();
    const projectsReady = read('/api/studio/projects').catch(() => null).then(r => {
      if (dead || !r) return;
      projectsList = r.projects || [];
      keepTableCache(msId, { projectsList });
      switcher.syncProjects();
      if (draft) { renderProjectsFooter(); fitNotes(); }
    });
    const [draftRes, plansRes, daysRes, askedRes, sugRes] = await Promise.all([
      read(`/api/manuscripts/${encId}/draft`),
      read(`/api/manuscripts/${encId}/plans`).catch(() => null),
      read(`/api/manuscripts/${encId}/days`).catch(() => null),
      read(`/api/manuscripts/${encId}/asked`).catch(() => null),
      read(`/api/manuscripts/${encId}/suggestions`).catch(() => null),
      // A stalled index must not hold the manuscript hostage.
      Promise.race([Promise.all([notesReady, projectsReady]), new Promise(resolve => setTimeout(resolve, 120))]),
    ]);
    if (dead || reads.signal.aborted) return;
    projectsFooter.before(notebook);
    draft = draftRes;
    daysData = daysRes;
    askedList = askedRes?.asked || [];
    if (askedRes) askedLoaded = true;
    suggestionsList = sugRes?.suggestions || [];
    if (sugRes) sugFull = sugRes;
    keepTableCache(msId, { draft: draftRes, daysData: daysRes, askedList, suggestionsList, sugFull });
    stoppedN = resolveStoppedChapter();
    applyPlansRead(plansRes);
    renderHeader();
    renderProjectsFooter();
    renderLedger();
    renderManuscript();
    maybeLoadSources();
    if (pendingScrollTop != null) {
      const y = pendingScrollTop;
      pendingScrollTop = null;
      requestAnimationFrame(() => { if (!dead && root.isConnected) root.scrollTop = y; });
    }
    if (!pendingSettled && pendingPromise) {
      pendingPromise.then(() => { if (!dead && !reads.signal.aborted) reloadDraft(); });
    } else if (needFollow) {
      needFollow = false;
      reloadDraft();
    }
  }

  const draftSignature = (d) => !d ? '' : JSON.stringify([
    d.orderRev || '',
    d.manuscript?.title || '',
    d.manuscript?.words || 0,
    (d.manuscript?.chapters || []).map((c) => [c.n, c.title || '', c.words || 0, c.part ?? null]),
    Object.entries(d.texts || {}).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, v?.rev || '']),
  ]);

  async function reloadDraft() {
    if (dead || reads.signal.aborted) return;
    const epoch = ++reloadEpoch;
    await ctx.pending?.();
    if (dead || reads.signal.aborted || epoch !== reloadEpoch) return;
    const encId = encodeURIComponent(msId);
    const [d, p, days, asked, sug, proj] = await Promise.all([
      read(`/api/manuscripts/${encId}/draft`).catch(() => null),
      read(`/api/manuscripts/${encId}/plans`).catch(() => null),
      read(`/api/manuscripts/${encId}/days`).catch(() => null),
      read(`/api/manuscripts/${encId}/asked`).catch(() => null),
      read(`/api/manuscripts/${encId}/suggestions`).catch(() => null),
      read('/api/studio/projects').catch(() => null),
    ]);
    if (dead || reads.signal.aborted || epoch !== reloadEpoch || !d) return;
    const prevSig = draftSignature(draft);
    const prevPlans = JSON.stringify([...plansByN.entries()]);
    draft = d;
    if (days) daysData = days;
    if (asked) { askedList = asked.asked || []; askedLoaded = true; }
    if (sug) { suggestionsList = sug.suggestions || []; sugFull = sug; }
    if (proj?.projects) { projectsList = proj.projects; switcher.syncProjects(); }
    if ((!litQuestion && editingPlanN == null) || !chapterByN(stoppedN)) stoppedN = resolveStoppedChapter();
    const activeTa = document.activeElement?.classList?.contains?.('tb-slip-editor') ? document.activeElement : null;
    if (p) applyPlansRead(p);
    const draftChanged = draftSignature(draft) !== prevSig;
    const plansChanged = JSON.stringify([...plansByN.entries()]) !== prevPlans;
    renderHeader();
    renderProjectsFooter();
    if (draftChanged || (plansChanged && !activeTa)) {
      renderManuscript();
    }
    renderLedger();
  }

  async function reloadPlans() {
    const epoch = ++plansEpoch;
    const res = await read(`/api/manuscripts/${encodeURIComponent(msId)}/plans`).catch(() => null);
    if (dead || reads.signal.aborted || epoch !== plansEpoch || !res) return;
    const activeTa = document.activeElement?.classList?.contains?.('tb-slip-editor') ? document.activeElement : null;
    applyPlansRead(res);
    if (!activeTa) renderManuscript();
    renderLedger();
  }

  const unsubscribeKeeper = planKeeper.subscribe((ev) => {
    if (dead || !draft || ev?.msId !== msId) return;
    if (ev?.n != null) plansByN.set(Number(ev.n), planNow(ev.n));
    const activeTa = document.activeElement?.classList?.contains?.('tb-slip-editor') ? document.activeElement : null;
    const activeN = Number(activeTa?.closest?.('[data-plan-n]')?.dataset?.planN || 0);
    if (ev?.kind === 'error') setStatus('Could not save plan. Will try again.');
    if (activeTa && activeN === Number(ev?.n)) {
      if (ev?.kind === 'conflict' || ev?.resolvedConflict) {
        renderManuscript();
        renderLedger();
        return;
      }
      if (ev?.kind !== 'resolved') { renderLedger(); return; }
    }
    renderManuscript();
    renderLedger();
  });

  let planDownInside = false;
  const onDocPointerDown = (e) => {
    planDownInside = Boolean(e.target?.closest?.('.tb-plan-edit-wrap, .tb-plan-card, .tb-slot-plan-editor'));
  };
  const onDocClick = (e) => {
    switcher.handleDocClick(e);
    if (notesLeafOpen && !e.target?.closest?.('.tb-notes-anchor')) closeNotesLeaf();
    if (editingPlanN != null && !planDownInside && !planKeeper.conflictOf(msId, editingPlanN)) {
      const target = e.target;
      if (target?.isConnected && !target.closest('.tb-plan-edit-wrap, .tb-plan-card, .tb-slot-plan-editor, .tb-empty-act, .tb-plan-add, .tb-sheet-slip, .tb-card-readonly')) {
        const closingN = editingPlanN;
        editingPlanN = null;
        wantPlanFocus = false;
        planKeeper.flush(msId, closingN, sendPlan);
        renderManuscript();
        renderLedger();
      }
    }
    planDownInside = false;
  };
  document.addEventListener('pointerdown', onDocPointerDown, true);
  document.addEventListener('click', onDocClick);

  const onKey = (e) => {
    if (dead || !draft || ctx.over?.(e)) return;
    if (switcher.handleKey(e)) return;
    if (e.key === 'Escape' && notesLeafOpen) { e.preventDefault(); e.stopImmediatePropagation(); closeNotesLeaf(); return; }
    const target = e.target;
    const alt = altKey(e);
    if ((alt === 'o' || alt === 'j' || alt === 'v' || alt === 's') && !notesLeafOpen) {
      if (!target?.closest?.('#hand, #finder, .dlg, .menu, [role="menu"], input, textarea, select, [contenteditable]') && !document.querySelector('.menu:not([hidden]), [role="menu"]:not([hidden])')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const which = { o: 'people', j: 'days', v: 'versions', s: 'sources' }[alt];
        const chCode = nn(stoppedN || draft.chapters?.[0]?.n || 1);
        ctx.go(`#studio/${msId}/${chCode}?panel=${which}&from=home`);
        return;
      }
    }
    if (target?.closest?.('#head, #hand, #finder, .dlg, input, textarea, select, [contenteditable]')) return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && undoStack.length) { e.preventDefault(); e.stopImmediatePropagation(); runUndo(); return; }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (editingPlanN != null) {
        if (!planKeeper.conflictOf(msId, editingPlanN)) liveEditors.delete(editingPlanN);
        editingPlanN = null;
        wantPlanFocus = false;
        renderManuscript();
        root.focus({ preventScroll: true });
      } else openChapterAt(stoppedN);
      return;
    }
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.isComposing && editingPlanN == null && !notesLeafOpen) {
      if (target?.closest?.('button, a, summary, [role="button"], [role="tab"], [role="menuitem"], [role="option"]')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      // Swallow OS key-repeat Enter events until Enter is released so holding Enter on the dashboard
      // never writes blank lines into the chapter once the editor opens and focuses.
      const swallow = ev => {
        if (ev.key === 'Enter' && ev.repeat) { ev.preventDefault(); ev.stopImmediatePropagation(); return; }
        drop();
      };
      const onUp = ev => { if (ev.key === 'Enter') drop(); };
      const drop = () => {
        window.removeEventListener('keydown', swallow, true);
        window.removeEventListener('keyup', onUp, true);
        window.removeEventListener('blur', drop);
      };
      window.addEventListener('keydown', swallow, true);
      window.addEventListener('keyup', onUp, true);
      window.addEventListener('blur', drop);
      openStoppedAtEnd();
      return;
    }
  };
  document.addEventListener('keydown', onKey, true);

  let resizeTimer = 0;
  const onResize = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (!dead && draft) renderManuscript(); }, 80); };
  window.addEventListener('resize', onResize);

  const ready = loadAll().catch((err) => {
    if (reads.signal.aborted) return;
    root.replaceChildren(h('p', { class: 'desk-gone' }, err?.status === 404 ? 'This work is not in the archive.' : 'The Studio could not be opened.'));
  });

  return {
    table: true, id: msId, ready,
    snapshot: () => ({ state: { scrollTop: root.scrollTop, activePart: activePart === UNSET ? null : activePart } }),
    snapshotDraft: () => (draft && !draft.provisional ? draft : null),
    snapshotDesk: () => ({ asked: askedLoaded ? askedList : null, suggestions: sugFull }),
    again() { if (draft) { renderManuscript(); renderLedger(); } },
    follow() {
      if (dead || reads.signal.aborted) return;
      if (!draft) { needFollow = true; return; }
      reloadDraft();
    },
    followProjects() {
      if (dead || !draft || reads.signal.aborted) return;
      read('/api/studio/projects').catch(() => null).then((r) => {
        if (dead || !r?.projects) return;
        projectsList = r.projects;
        switcher.syncProjects();
        renderProjectsFooter();
      });
    },
    followNotes() { if (!dead && draft && !reads.signal.aborted) refreshNotes(); },
    focus() { root.focus({ preventScroll: true }); },
    save() { return planKeeper.settle(msId, sendPlan); },
    leave() { reads.abort(); planKeeper.flush(msId, null, sendPlan); },
    destroy() {
      reads.abort();
      planKeeper.flush(msId, null, sendPlan);
      dead = true;
      unsubscribeKeeper();
      clearTimeout(resizeTimer);
      clearTimeout(statusTimer);
      document.removeEventListener('pointerdown', onDocPointerDown, true);
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
      root.remove();
      return planKeeper.settle(msId, sendPlan);
    },
  };
}

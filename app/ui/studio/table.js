// Studio Dashboard (#studio/<id>/table):
//   1. Where you stopped: open sheet with closing whole lines, caret, click-to-caret, first-letter typing, primary Write button.
//   2. The whole book: scaled paper piles in order, parts named, plan slips, bare empty names, drag/keyboard reorder, quiet +.
//   3. How it is going: flush full-width 28-day writing marks (Days link) + one plain sentence (goal only if set).
//   4. Since you were last here & 5. Open: clickable to exact place, one-key Delete/Backspace put-away with Step back.
//   6. Other projects: scaled piles with name & last line, plus New and Bring in.
import { enc } from '../js/address.js';
import { h } from '../js/dom.js';
import { placeIn } from './laid.js';
import { planKeeper } from './plan-keeper.js';
import { renderLedgerView, renderProjectsFooterView } from './table-ledger.js';
import {
  buildOrderPayload,
  cleanExcerpt,
  hasPlanCardContent,
  openingParagraphs,
  planToCardText,
  queueTableTyping,
  reconcileOrderForUndo,
  tailParagraphs,
} from './table-plan.js';
import { nn, UNTITLED } from './text.js';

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
  while (proseEl.children.length > 1 && overflows()) {
    const first = proseEl.firstElementChild, second = first.nextElementSibling;
    const removedH = second.getBoundingClientRect().top - first.getBoundingClientRect().top;
    if (proseEl.scrollHeight - removedH > proseEl.clientHeight + 4) first.remove();
    else break;
  }
  if (!overflows()) return;
  const first = proseEl.firstElementChild;
  const textNode = first && [...first.childNodes].find((n) => n.nodeType === 3 && n.nodeValue);
  if (!textNode) return;
  const full = textNode.nodeValue, baseRaw = Number(first.dataset.rawFrom || 0), starts = [0];
  for (let i = 0; i < full.length; i++) { if (full[i] === ' ' && i + 1 < full.length && full[i + 1] !== ' ') starts.push(i + 1); }
  let lo = 1, hi = starts.length - 1, best = -1;
  first.classList.add('is-mid-para');
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    textNode.nodeValue = full.slice(starts[mid]);
    if (!overflows()) { best = mid; hi = mid - 1; } else lo = mid + 1;
  }
  if (best >= 0) { textNode.nodeValue = full.slice(starts[best]); first.dataset.rawFrom = String(baseRaw + starts[best]); }
  else if (proseEl.children.length > 1) first.remove();
  else { textNode.nodeValue = full; first.classList.remove('is-mid-para'); }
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

export function mountTable(host, route, ctx) {
  const arg = String(route.arg || '');
  const argId = arg.endsWith('/table') ? arg.slice(0, -6) : arg.endsWith('/home') ? arg.slice(0, -5) : arg.split('/')[0];
  const lastRaw = String(ctx.store.get('last.studio', '') || ''), [lastId, lastChStr] = lastRaw.split('/');
  const knownIds = (ctx.A.manuscripts || []).map((m) => m.id);
  const msId = (argId && knownIds.includes(argId) && argId) || (lastId && knownIds.includes(lastId) && lastId) || knownIds[0] || argId;
  const dismissKey = `table.dismissed.${msId}`;

  const UNSET = Symbol('unset');
  const OPAQUE_KEY = /^k-[0-9a-f]{16}$/;
  let dead = false, draft = null, plansByN = new Map(), daysData = null, askedList = [], suggestionsList = [];
  let recentNotes = [], bookFolders = [], projectsList = [], stoppedN = 1, activePart = UNSET, plansEpoch = 0;
  let draggingN = null, statusTimer = 0, orderLine = Promise.resolve(), orderEpoch = 0, litQuestion = null;
  const inOrder = (fn) => { const p = orderLine.then(fn); orderLine = p.catch(() => {}); return p; };
  const undoStack = [];
  const rawDismissed = ctx.store.get(dismissKey, []);
  const cleanDismissed = (Array.isArray(rawDismissed) ? rawDismissed : []).filter((k) => typeof k === 'string' && OPAQUE_KEY.test(k));
  const dismissed = new Set(cleanDismissed);
  if (Array.isArray(rawDismissed) && cleanDismissed.length !== rawDismissed.length) ctx.store.set(dismissKey, [...dismissed]);

  const reads = new AbortController();
  const read = (url) => ctx.api('GET', url, null, { signal: reads.signal });
  const postRead = (url, body) => ctx.api('POST', url, body, { signal: reads.signal });

  const root = h('div', { class: 'page studio studio-table even', tabindex: '-1', 'data-ms': msId });
  const headerEl = h('header', { class: 'tb-head' });
  const statusEl = h('div', { class: 'tb-status', role: 'status', 'aria-live': 'polite', hidden: true });
  const bodyEl = h('div', { class: 'tb-dash-grid' });
  const manuscriptCol = h('main', { class: 'tb-manuscript', 'aria-label': 'Manuscript on the table' });
  const ledgerCol = h('aside', { class: 'tb-ledger', 'aria-label': 'Studio ledger', hidden: true });
  bodyEl.append(manuscriptCol, ledgerCol);
  const projectsFooter = h('section', { class: 'tb-projects-foot', 'aria-label': 'Other projects' });
  root.append(headerEl, statusEl, bodyEl, projectsFooter);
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
      undoFn ? h('button', { type: 'button', class: 'tb-status-undo', onclick: () => runUndo() }, 'Step back') : null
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
    setStatus('');
    await top.undo();
  }

  function resolveStoppedChapter() {
    const chs = chapters();
    if (!chs.length) return 1;
    const qCh = Number(route.query?.get?.('ch'));
    if (qCh && chs.some((c) => Number(c.n) === qCh)) return qCh;
    const kept = ctx.store.get('place.' + msId, null);
    if (kept?.kind === 'chapter' && chs.some((c) => Number(c.n) === Number(kept.n))) return Number(kept.n);
    const lastCh = Number(lastChStr) || null;
    if (lastId === msId && lastCh && chs.some((c) => Number(c.n) === lastCh)) return lastCh;
    let best = null;
    for (const c of chs) { if ((c.words || 0) > 0 && (!best || String(c.lastEdited || '') >= String(best.lastEdited || ''))) best = c; }
    return Number((best || chs[0]).n);
  }

  function openChapterAt(n, rawOffset = null, suffix = '') {
    const ch = chapterByN(n);
    if (ch && rawOffset != null) ctx.store.set('place.' + msId, placeIn(ch, rawOffset));
    ctx.store.set('last.studio', `${msId}/${nn(n)}`);
    ctx.go(`#studio/${msId}/${nn(n)}${suffix}`);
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
    const base = Object.fromEntries(Object.entries(draft.texts || {}).map(([k, v]) => [k, v.rev]));
    try {
      const res = await ctx.api('PUT', `/api/manuscripts/${encodeURIComponent(msId)}/draft`, { base, orderRev: draft.orderRev, order: nextOrder, texts: {} });
      draft.manuscript = res.manuscript;
      draft.orderRev = res.orderRev;
      for (const [k, rev] of Object.entries(res.revs || {})) { if (draft.texts[k]) draft.texts[k].rev = rev; }
      ctx.kept?.(draft.manuscript);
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
      if (focusN != null) manuscriptCol.querySelector(`.tb-sheet[data-n="${focusN}"] .tb-sheet-open`)?.focus({ preventScroll: true });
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

  function reorderBefore(movingN, targetN) {
    return inOrder(() => {
      if (dead || !draft) return;
      const chs = [...chapters()];
      const fromIdx = chs.findIndex((c) => Number(c.n) === Number(movingN));
      const toIdx = chs.findIndex((c) => Number(c.n) === Number(targetN));
      if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
      const prevOrder = buildOrderPayload(parts(), chs);
      const targetPart = chs[toIdx]?.part;
      const [moved] = chs.splice(fromIdx, 1);
      const destIdx = chs.findIndex((c) => Number(c.n) === Number(targetN));
      if (targetPart !== undefined) moved.part = targetPart;
      chs.splice(destIdx, 0, moved);
      return saveOrderNow(buildOrderPayload(parts(), chs), prevOrder, 'Moved chapter.', Number(movingN));
    });
  }

  function addNewChapter() {
    return inOrder(async () => {
      if (dead || !draft) return;
      const chs = chapters();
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
        planKeeper.adoptServer(msId, newN, null);
        ctx.kept?.(draft.manuscript);
        renderHeader();
        renderManuscript();
        manuscriptCol.querySelector(`.tb-sheet[data-n="${newN}"] .tb-sheet-open`)?.focus({ preventScroll: true });
        const myEpoch = orderEpoch;
        pushUndo({
          kind: 'order',
          label: 'Added chapter.',
          undo: () => inOrder(async () => {
            if (dead || !draft || myEpoch !== orderEpoch) return;
            const live = chapterByN(newN);
            if (!live || (live.words || 0) > 0 || proseOf(newN).trim()) { setStatus('Chapter already has words and was kept.'); return; }
            const keptChs = chapters().filter((c) => Number(c.n) !== newN);
            if (!keptChs.length) return;
            await saveOrderNow(buildOrderPayload(parts(), keptChs), null, '', null);
          }),
        });
      } catch (err) {
        setStatus(err?.message || 'Could not add chapter.');
      }
    });
  }

  function renderHeader() {
    if (!draft?.manuscript) return;
    const m = draft.manuscript, chs = chapters(), essay = isEssay();
    const totalWords = chs.reduce((sum, c) => sum + (Number(c.words) || 0), 0);
    const stats = chs.length > 1
      ? [plural(chs.length, essay ? 'section' : 'chapter', essay ? 'sections' : 'chapters'), ...(totalWords > 0 ? [plural(totalWords, 'word', 'words')] : [])].join(' · ')
      : totalWords > 0 ? plural(totalWords, 'word', 'words') : '';
    const chCode = nn(stoppedN);
    const notesHref = bookFolders.length ? `#human-memory/f/${enc(bookFolders[0])}` : '#human-memory';

    headerEl.replaceChildren(
      h(
        'div',
        { class: 'tb-head-left' },
        h('h1', { class: 'tb-title-text' }, m.title || UNTITLED),
        stats ? h('span', { class: 'tb-stats' }, stats) : null,
        h(
          'nav',
          { class: 'tb-ways', 'aria-label': 'Book tools' },
          h('a', { class: 'tb-way', href: `#studio/${msId}/${chCode}?panel=people` }, 'People'),
          h('a', { class: 'tb-way', href: notesHref }, 'Notes'),
          h('a', { class: 'tb-way', href: `#studio/${msId}/${chCode}?panel=sources` }, 'Sources'),
          h('a', { class: 'tb-way', href: `#studio/${msId}/${chCode}?panel=versions` }, 'Versions'),
          h('a', { class: 'tb-way', href: `#export/${msId}` }, 'Export')
        )
      ),
      h(
        'div',
        { class: 'tb-head-right' },
        h('button', { type: 'button', class: 'primary tb-write-btn', title: 'Return to writing (Esc)', onclick: () => openChapterAt(stoppedN) }, 'Write')
      )
    );
  }

  function buildOpenFocal(openCh, openIdx) {
    const essay = isEssay(), openN = Number(openCh.n), openPlan = planNow(openN), openProse = proseOf(openN);
    const openForm = cardFormOf(openCh, openPlan);
    const openPartObj = openCh.part != null ? parts().find((p) => Number(p.n) === Number(openCh.part)) : null;
    const tail = openForm === 'draft' ? tailParagraphs(openProse, { maxChars: 2600, maxParas: 7 }) : null;
    const planPreview = openForm === 'plan' ? cleanExcerpt(planToCardText(openPlan), 520) : '';

    const openBodyEl = tail?.paragraphs?.length
      ? h('div', { class: 'tb-open-prose' }, ...tail.paragraphs.map((blk, i) => h(
          'p',
          { class: 'tb-open-p', 'data-block-from': String(blk.rawFrom), 'data-raw-from': String(blk.rawFrom), 'data-raw-to': String(blk.rawTo) },
          blk.text,
          i === tail.paragraphs.length - 1 ? h('span', { class: 'tb-caret', 'aria-hidden': 'true' }) : null
        )))
      : planPreview
        ? h('div', { class: 'tb-open-prose is-plan-only' }, h('p', { class: 'tb-open-p' }, planPreview))
        : h('div', { class: 'tb-open-blank' }, h('span', { class: 'tb-caret is-blank', 'aria-hidden': 'true' }));

    const openSheet = h(
      'div',
      { class: `tb-open-sheet form-${openForm} ${openForm === 'draft' ? `layers-${draftLayersOf(openCh)}` : ''}`.trim(), 'data-n': String(openN) },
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
      )
    );

    const planParts = [];
    if (openPlan) {
      const summary = String(openPlan.plan || openPlan.summary || '').trim();
      if (summary) planParts.push(h('p', { class: 'tb-card-p' }, summary));
      for (const s of openPlan.scenes || []) { if (String(s || '').trim()) planParts.push(h('p', { class: 'tb-card-p' }, String(s).trim())); }
      for (const t of openPlan.lines || openPlan.threads || []) { if (String(t || '').trim()) planParts.push(h('p', { class: 'tb-card-p' }, String(t).trim())); }
      (openPlan.questions || []).forEach((q, qi) => {
        const clean = String(q || '').trim();
        if (!clean) return;
        const lit = litQuestion && litQuestion.n === openN && litQuestion.qIndex === qi;
        planParts.push(h('p', { class: 'tb-card-p tb-card-q' + (lit ? ' is-lit' : ''), 'data-q-index': String(qi), tabindex: '-1' }, clean));
      });
    }
    const planCard = planParts.length
      ? h('aside', { class: 'tb-plan-card', 'data-card-n': String(openN), 'aria-label': 'Chapter plan' }, h('div', { class: 'tb-card-top' }, h('span', { class: 'tb-card-label' }, 'Plan')), h('div', { class: 'tb-card-readonly' }, ...planParts))
      : null;

    return h('section', { class: 'tb-focal' + (planCard ? '' : ' no-card'), 'aria-label': 'Open chapter' }, h('div', { class: 'tb-open-wrap' }, openSheet), planCard);
  }

  function renderManuscript() {
    if (!draft?.manuscript) return;
    const chs = chapters(), ps = parts(), essay = isEssay();
    const openCh = chapterByN(stoppedN) || chs[0];
    if (!openCh) { manuscriptCol.replaceChildren(); return; }
    const openN = Number(openCh.n), openIdx = chs.findIndex((c) => Number(c.n) === openN), isSingle = chs.length === 1;
    root.classList.toggle('is-single-chapter', isSingle);
    root.classList.toggle('is-few-chapters', chs.length > 1 && chs.length <= 4 && ps.length <= 1);
    const focal = buildOpenFocal(openCh, openIdx);

    const fitNow = () => {
      if (dead) return;
      const proseEl = manuscriptCol.querySelector('.tb-open-prose:not(.is-plan-only)');
      if (proseEl) fitWholeLinesToCaret(proseEl);
    };

    if (isSingle) {
      manuscriptCol.replaceChildren(
        focal,
        h('div', { class: 'tb-solo-add' }, h('button', { type: 'button', class: 'tb-add-chapter', 'aria-label': essay ? 'New section' : 'New chapter', title: essay ? 'New section' : 'New chapter', onclick: () => addNewChapter() }, '+'))
      );
      fitNow();
      document.fonts?.ready?.then?.(fitNow);
      return;
    }

    const groups = groupByParts(ps, chs), hasParts = groups.length > 1;
    if (hasParts) { if (activePart === UNSET || !groups.some((g) => g.part === activePart)) activePart = openCh.part != null ? Number(openCh.part) : groups[0]?.part ?? null; }
    else activePart = UNSET;

    const activeGroup = hasParts ? groups.find((g) => g.part === activePart) || groups[0] : groups[0];
    const idxByN = new Map(chs.map((c, i) => [Number(c.n), i]));
    const spreadChs = activeGroup.chapters;
    const anySlip = spreadChs.some((c) => Number(c.words || 0) > 0 && hasPlanCardContent(planNow(Number(c.n))));

    const partsBar = hasParts
      ? h('div', { class: 'tb-parts-bar', role: 'tablist', 'aria-label': 'Parts' }, ...groups.map((g) => {
          const on = g.part === activeGroup.part;
          return h('button', { type: 'button', role: 'tab', class: 'tb-part-tab' + (on ? ' is-on' : ''), 'aria-selected': String(on), onclick: () => { activePart = g.part; renderManuscript(); } }, h('span', { class: 'tb-part-name' }, g.title), h('span', { class: 'tb-part-count' }, num(g.chapters.length)));
        }))
      : null;

    const sheetNodes = spreadChs.map((ch) => {
      const n = Number(ch.n), idx = idxByN.get(n) ?? 0, plan = planNow(n), form = cardFormOf(ch, plan);
      const isHere = n === openN, hasPlan = hasPlanCardContent(plan), title = chapterLabel(ch, idx, essay);
      const paras = form === 'draft' ? openingParagraphs(proseOf(n), { maxChars: 145, maxParas: 2 }) : [];
      const planText = form === 'plan' ? cleanExcerpt(planToCardText(plan), 145) : '';
      const slipEl = form === 'draft' && hasPlan ? h('div', { class: 'tb-sheet-slip', 'aria-label': `Plan for ${idx + 1}. ${title}` }, h('span', { class: 'tb-slip-words' }, cleanExcerpt(planToCardText(plan), 58))) : null;

      const slotEl = h(
        'div',
        { class: `tb-slot form-${form}${hasPlan && form === 'draft' ? ' has-slip' : ''}${isHere ? ' is-here' : ''}`, 'data-n': String(n), draggable: 'true' },
        slipEl,
        h(
          'article',
          { class: `tb-sheet form-${form} ${form === 'draft' ? `layers-${draftLayersOf(ch)}` : ''}${isHere ? ' is-here' : ''}`.trim(), 'data-n': String(n) },
          h(
            'button',
            {
              type: 'button',
              class: 'tb-sheet-open',
              'aria-label': `Write ${idx + 1}. ${title}`,
              onclick: () => openChapterAt(n),
              onkeydown: (e) => {
                if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowUp')) { e.preventDefault(); e.stopPropagation(); shiftChapter(n, -1); }
                else if (e.altKey && (e.key === 'ArrowRight' || e.key === 'ArrowDown')) { e.preventDefault(); e.stopPropagation(); shiftChapter(n, 1); }
              },
            },
            h('div', { class: 'tb-sheet-top' }, h('span', { class: 'tb-sheet-no' }, String(idx + 1)), (ch.words || 0) > 0 ? h('span', { class: 'tb-sheet-words' }, plural(ch.words, 'word', 'words')) : null, form === 'draft' ? h('span', { class: 'tb-reg is-sheet', 'aria-hidden': 'true' }) : null),
            h('div', { class: 'tb-sheet-title' }, title),
            paras.length ? h('div', { class: 'tb-sheet-excerpt is-prose' }, paras.join(' ')) : planText ? h('div', { class: 'tb-sheet-excerpt is-plan' }, planText) : null
          )
        )
      );

      slotEl.addEventListener('dragstart', (e) => { draggingN = n; slotEl.classList.add('is-dragging'); e.dataTransfer?.setData('text/plain', String(n)); });
      slotEl.addEventListener('dragend', () => { draggingN = null; slotEl.classList.remove('is-dragging'); manuscriptCol.querySelectorAll('.is-drop-before').forEach((x) => x.classList.remove('is-drop-before')); });
      slotEl.addEventListener('dragover', (e) => { if (draggingN == null || draggingN === n) return; e.preventDefault(); slotEl.classList.add('is-drop-before'); });
      slotEl.addEventListener('dragleave', () => slotEl.classList.remove('is-drop-before'));
      slotEl.addEventListener('drop', (e) => { e.preventDefault(); slotEl.classList.remove('is-drop-before'); const from = draggingN ?? Number(e.dataTransfer?.getData('text/plain')); draggingN = null; if (from && from !== n) reorderBefore(from, n); });
      return slotEl;
    });

    const addSlot = h(
      'div',
      { class: 'tb-slot form-add' },
      h('button', { type: 'button', class: 'tb-add-chapter', 'aria-label': essay ? 'New section' : 'New chapter', title: essay ? 'New section' : 'New chapter', onclick: () => addNewChapter() }, '+')
    );

    manuscriptCol.replaceChildren(
      focal,
      h('section', { class: 'tb-spread' + (chs.length <= 4 && !hasParts ? ' is-compact' : '') + (anySlip ? ' has-slips' : ''), 'aria-label': 'Chapters' }, partsBar, h('div', { class: 'tb-sheets' }, ...sheetNodes, addSlot))
    );
    fitNow();
    document.fonts?.ready?.then?.(fitNow);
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

  const renderLedger = () => draft?.manuscript && renderLedgerView(ledgerCol, root, { msId, stoppedN, draft, plansByN, daysData, askedList, suggestionsList, recentNotes, bookFolders, dismissed, onDismiss, openChapterAt, onOpenQuestion });
  const renderProjectsFooter = () => renderProjectsFooterView(projectsFooter, root, { msId, projectsList, fallbackManuscripts: ctx.A.manuscripts });

  function applyPlansRead(plansRes) {
    const map = plansRes?.plans || {};
    plansByN = new Map();
    for (const ch of chapters()) {
      const n = Number(ch.n), serverPlan = map[nn(n)] || map[String(n)] || null;
      planKeeper.observeRead(msId, n, serverPlan, { emptyRev: plansRes?.emptyRev || null, verified: Boolean(plansRes) });
      plansByN.set(n, planKeeper.planOf(msId, n, serverPlan));
    }
  }

  async function loadAll() {
    const encId = encodeURIComponent(msId);
    // Load fast small JSONs together so first paint has final column geometry (zero layout jump when 1,000 notes arrive).
    const [draftRes, plansRes, daysRes, askedRes, sugRes] = await Promise.all([
      read(`/api/manuscripts/${encId}/draft`),
      read(`/api/manuscripts/${encId}/plans`).catch(() => null),
      read(`/api/manuscripts/${encId}/days`).catch(() => null),
      read(`/api/manuscripts/${encId}/asked`).catch(() => null),
      read(`/api/manuscripts/${encId}/suggestions`).catch(() => null),
    ]);
    if (dead || reads.signal.aborted) return;
    draft = draftRes;
    daysData = daysRes;
    askedList = askedRes?.asked || [];
    suggestionsList = sugRes?.suggestions || [];
    stoppedN = resolveStoppedChapter();
    applyPlansRead(plansRes);
    renderHeader();
    renderManuscript();
    renderLedger();
    renderProjectsFooter();

    // Stream large note list & full project details in the background without shifting manuscript width
    postRead('/api/studio/notes', { id: msId, others: [], title: '', haystack: '', paths: [], find: true }).catch(() => null).then((r) => {
      if (dead || !r) return;
      bookFolders = r.belongs?.folders || [];
      recentNotes = r.notes || [];
      renderHeader();
      renderLedger();
    });
    read('/api/studio/projects').catch(() => null).then((r) => {
      if (dead || !r) return;
      projectsList = r.projects || [];
      renderProjectsFooter();
    });
  }

  async function reloadDraft() {
    const encId = encodeURIComponent(msId);
    const [d, p] = await Promise.all([read(`/api/manuscripts/${encId}/draft`).catch(() => null), read(`/api/manuscripts/${encId}/plans`).catch(() => null)]);
    if (dead || reads.signal.aborted || !d) return;
    draft = d;
    if (p) applyPlansRead(p);
    renderHeader();
    renderManuscript();
    renderLedger();
  }

  async function reloadPlans() {
    const epoch = ++plansEpoch;
    const res = await read(`/api/manuscripts/${encodeURIComponent(msId)}/plans`).catch(() => null);
    if (dead || reads.signal.aborted || epoch !== plansEpoch || !res) return;
    applyPlansRead(res);
    renderManuscript();
    renderLedger();
  }

  const onKey = (e) => {
    if (dead || !draft || ctx.over?.(e)) return;
    const target = e.target;
    if (target?.closest?.('#head, #hand, #finder, .dlg, input, textarea, select, [contenteditable]')) return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && undoStack.length) { e.preventDefault(); e.stopImmediatePropagation(); runUndo(); return; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); openChapterAt(stoppedN); return; }
    if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing && e.key.length === 1 && /[\p{L}"'“‘]/u.test(e.key)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const openCh = chapterByN(stoppedN) || chapters()[0];
      if (!openCh) return;
      const openN = Number(openCh.n);
      queueTableTyping(msId, openN, e.key);
      openChapterAt(openN, proseOf(openN).length);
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
    again() { if (draft) { renderManuscript(); renderLedger(); } },
    follow() { if (draft && !reads.signal.aborted) reloadPlans(); },
    focus() { root.focus({ preventScroll: true }); },
    save() { return planKeeper.settle(msId); },
    leave() { reads.abort(); },
    destroy() { reads.abort(); dead = true; clearTimeout(resizeTimer); clearTimeout(statusTimer); document.removeEventListener('keydown', onKey, true); window.removeEventListener('resize', onResize); root.remove(); },
  };
}

// Chapter Plan slip: one plain page of text tucked under the sheet above each chapter's title.
// Existing structured plans (plan, scenes, lines, questions) appear in readable prose and stay
// stored losslessly via planKeeper without touching status, numbering, extra frontmatter, or extra sections.
import { StateEffect, StateField } from '../vendor/codemirror/state.js';
import { Decoration, EditorView, WidgetType } from '../vendor/codemirror/view.js';
import { h } from '../reader/set.js';
import { headSpace } from '../js/head-space.js';
import { planKeeper } from './plan-keeper.js';
import { shownName } from './inline.js';
import { sectionOf, sections } from './text.js';

const EXPLICIT_HEADING_RE = /^##[ \t]+(scenes|lines|open)[ \t]*#*[ \t]*$/i;
const BARE_HEADING_RE = /^(scenes|lines|open)[ \t]*$/i;
const isHeadingLine = (line) => EXPLICIT_HEADING_RE.test(line.trim()) || BARE_HEADING_RE.test(line.trim());
const UPDATE_PLANS = StateEffect.define();

/** Format a structured chapter plan into one readable plain page of text. */
export function planToText(plan, fallbackSummary = '') {
  const blocks = [];
  const prose = String(plan?.plan || '').replace(/\r\n?/g, '\n').trim();
  const scenes = Array.isArray(plan?.scenes) ? plan.scenes.map((s) => String(s || '').trim()).filter(Boolean) : [];
  const lines = Array.isArray(plan?.lines) ? plan.lines.map((s) => String(s || '').trim()).filter(Boolean) : [];
  const questions = Array.isArray(plan?.questions) ? plan.questions.map((s) => String(s || '').trim()).filter(Boolean) : [];

  if (prose) {
    blocks.push(
      prose.split('\n').map((l) => (isHeadingLine(l.replace(/^\\+/, '')) ? '\\' + l : l)).join('\n')
    );
  } else if (!scenes.length && !lines.length && !questions.length && String(fallbackSummary || '').trim()) {
    const fb = String(fallbackSummary).trim();
    blocks.push(fb.split('\n').map((l) => (isHeadingLine(l.replace(/^\\+/, '')) ? '\\' + l : l)).join('\n'));
  }

  if (scenes.length) blocks.push('Scenes\n' + scenes.map((s) => '- ' + s).join('\n'));
  if (lines.length) blocks.push('Lines\n' + lines.map((s) => '> ' + s).join('\n'));
  if (questions.length) blocks.push('Open\n' + questions.map((s) => '- ' + s).join('\n'));

  return blocks.join('\n\n');
}

/** Parse one plain page of text back into structured plan fields without touching status/frontmatter. */
export function textToPlan(raw) {
  const text = String(raw || '').replace(/\r\n?/g, '\n');
  const buckets = { plan: [], scenes: [], lines: [], questions: [] };
  const allLines = text.split('\n');
  let mode = 'plan';

  for (let i = 0; i < allLines.length; i++) {
    const line = allLines[i];
    const trimmed = line.trim();
    const prevBlank = i === 0 || !allLines[i - 1].trim();
    const m = EXPLICIT_HEADING_RE.exec(trimmed) || (prevBlank && BARE_HEADING_RE.exec(trimmed));
    if (m) {
      const key = m[1].toLowerCase();
      mode = key === 'open' ? 'questions' : key;
      continue;
    }
    if (mode === 'plan') {
      buckets.plan.push(line.startsWith('\\') && isHeadingLine(line.slice(1).replace(/^\\+/, '')) ? line.slice(1) : line);
    } else {
      if (!trimmed) continue;
      if (mode === 'lines') {
        buckets.lines.push(trimmed.replace(/^(?:>[ \t]?|[-*+•][ \t]+)/, '').trim());
      } else {
        buckets[mode].push(trimmed.replace(/^[-*+•][ \t]+/, '').trim());
      }
    }
  }

  return {
    plan: buckets.plan.join('\n').trim(),
    scenes: buckets.scenes.filter(Boolean),
    lines: buckets.lines.filter(Boolean),
    questions: buckets.questions.filter(Boolean),
  };
}

/** One quiet line summarizing a chapter's plan for the folded edge above its title. */
export function planSnippet(plan, fallbackSummary = '', maxLen = 78) {
  const first =
    String(plan?.plan || '').trim().split(/\r?\n/).find((l) => l.trim()) ||
    (Array.isArray(plan?.scenes) && plan.scenes[0]) ||
    (Array.isArray(plan?.lines) && plan.lines[0]) ||
    (Array.isArray(plan?.questions) && plan.questions[0]) ||
    String(fallbackSummary || '').trim() ||
    '';
  const clean = shownName(first).replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxLen) return clean;
  const cut = clean.slice(0, maxLen);
  const sp = cut.lastIndexOf(' ');
  return (sp > 24 ? cut.slice(0, sp) : cut).trim() + '…';
}

export function hasPlanContent(plan, fallbackSummary = '') {
  return Boolean(
    String(plan?.plan || '').trim() ||
    plan?.scenes?.length ||
    plan?.lines?.length ||
    plan?.questions?.length ||
    String(fallbackSummary || '').trim()
  );
}

/**
 * Chapter Plan slips as CodeMirror block widgets tucked above each chapter's opening line.
 * o: { msId, api, draft, view(), say(text), onPlansChange(), onReturnFocus() }
 */
export function makePlanCards(o) {
  const { msId, api, draft } = o;
  const opened = new Set();
  const domByN = new Map();
  const knownChapters = new Set();
  const deferredReads = new Map();
  const returnSpots = new Map();
  const pendingFocus = new Set();
  let revTick = 0;
  let dead = false;
  let loadState = 'idle'; // 'idle' | 'loading' | 'loaded' | 'failed'
  let loadInFlight = null;
  let loadSeq = 0;
  let wantReload = false;
  let knownEmptyRev = '';
  let pendingPlan = null;

  function clearPendingPlan() {
    if (!pendingPlan) return;
    document.removeEventListener('keydown', pendingPlan.onKey, true);
    pendingPlan = null;
  }

  function startPendingPlan(num) {
    if (pendingPlan?.num === num) return;
    clearPendingPlan();
    const keys = [];
    const onKey = (e) => {
      if (dead || !opened.has(num)) { clearPendingPlan(); return; }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        clearPendingPlan();
        pendingFocus.delete(num);
        close(num, true);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      const cur = domByN.get(num);
      const active = document.activeElement;
      if (active && active !== document.body && active !== cur?.sheet && active !== cur?.wrap) {
        if (active.matches('input, textarea, select, button, a, [contenteditable]')) return;
      }
      if (e.key === 'Backspace') { e.preventDefault(); e.stopImmediatePropagation(); keys.pop(); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); keys.push('\n'); }
      else if (e.key.length === 1) { e.preventDefault(); e.stopImmediatePropagation(); keys.push(e.key); }
    };
    document.addEventListener('keydown', onKey, true);
    pendingPlan = { num, keys, onKey };
  }

  function flushPendingPlan(num, area) {
    if (!pendingPlan || pendingPlan.num !== num) return;
    const queued = pendingPlan.keys.slice();
    clearPendingPlan();
    if (!queued.length || !area) return;
    area.value += queued.join('');
    area.setSelectionRange(area.value.length, area.value.length);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  }

  const sendPlan = (id, n, payload, opts) =>
    api('PUT', `/api/manuscripts/${encodeURIComponent(id)}/plans/${Number(n)}`, payload, opts);

  const summaryOf = (n) => {
    const p = planKeeper.planOf(msId, Number(n));
    if (p?.file || planKeeper.isDirty(msId, Number(n))) return '';
    return draft?.more?.get(Number(n))?.summary || '';
  };
  const planOf = (n) => planKeeper.planOf(msId, Number(n));

  // Seed newly created chapters (or fields focused during initial read) with their verified baseRev.
  // If a real plan existed on disk while the field was focused unseen, return it on edit so typing
  // promotes a conflict instead of silently overwriting the unseen server plan.
  function ensureChapterKnown(n, { forEdit = false } = {}) {
    const num = Number(n);
    if (loadState !== 'loaded' || !knownEmptyRev || knownChapters.has(num)) return null;
    knownChapters.add(num);
    const hasDeferred = deferredReads.has(num);
    const deferred = hasDeferred ? deferredReads.get(num) : null;
    deferredReads.delete(num);
    if (forEdit && deferred) return deferred;
    if (!planKeeper.isDirty(msId, num)) {
      planKeeper.observeRead(msId, num, deferred, { emptyRev: knownEmptyRev, fieldFocused: false, send: sendPlan });
    }
    return null;
  }

  function notifyEditor() {
    revTick++;
    const view = o.view?.();
    if (view && !dead) view.dispatch({ effects: UPDATE_PLANS.of(revTick) });
    o.onPlansChange?.();
  }

  function autoHeight(ta) {
    if (!ta || !ta.isConnected) return;
    ta.style.height = 'auto';
    ta.style.height = Math.max(84, ta.scrollHeight) + 'px';
  }

  function syncCardDom(n) {
    const entry = domByN.get(n);
    if (!entry) return;
    const isOpen = opened.has(n);
    const ready = loadState === 'loaded';
    const failed = loadState === 'failed';
    const waiting = !ready && !failed;
    const plan = planOf(n);
    const sum = summaryOf(n);
    const has = ready && hasPlanContent(plan, sum);
    const conflict = ready ? planKeeper.conflictOf(msId, n) : null;

    entry.wrap.classList.toggle('is-open', isOpen);
    entry.wrap.classList.toggle('has-plan', has);
    entry.wrap.classList.toggle('is-loading', isOpen && waiting);
    entry.wrap.classList.toggle('is-error', isOpen && failed);
    entry.tabBtn.setAttribute('aria-expanded', String(isOpen));
    const snip = ready ? planSnippet(plan, sum) : '';
    entry.tabSnippet.textContent = snip;
    entry.tabSnippet.hidden = !snip;
    entry.sheet.hidden = !isOpen;

    if (isOpen) {
      entry.waitEl.hidden = !waiting;
      entry.errEl.hidden = !failed;
      entry.area.hidden = !ready;
      entry.area.disabled = !ready;
      if (ready) {
        if (!entry.seeded || (document.activeElement !== entry.area && !planKeeper.isDirty(msId, n))) {
          const nextText = planToText(plan, sum);
          if (entry.area.value !== nextText) entry.area.value = nextText;
          entry.seeded = true;
        }
        entry.conflictBar.hidden = !conflict;
        requestAnimationFrame(() => autoHeight(entry.area));
      } else {
        entry.conflictBar.hidden = true;
      }
    }
  }

  function ensureCardDom(n) {
    ensureChapterKnown(n);
    let entry = domByN.get(n);
    if (entry) {
      syncCardDom(n);
      return entry.wrap;
    }

    const tabLabel = h('span', { class: 'ch-plan-label' }, 'Plan');
    const tabSnippet = h('span', { class: 'ch-plan-snippet', hidden: true });
    const tabBtn = h(
      'button',
      {
        type: 'button',
        class: 'ch-plan-tab',
        'aria-expanded': 'false',
        onclick: (e) => {
          e.preventDefault();
          e.stopPropagation();
          toggle(n, true);
        },
      },
      tabLabel,
      tabSnippet
    );

    const area = h('textarea', {
      class: 'ch-plan-text',
      rows: '3',
      'aria-label': `Plan for chapter ${n}`,
      placeholder: 'Notes for this chapter',
      autocomplete: 'off',
      oninput: () => {
        autoHeight(area);
        const unseenPlan = ensureChapterKnown(n, { forEdit: true });
        const parsed = textToPlan(area.value);
        planKeeper.type(msId, n, parsed, sendPlan, { delayMs: 650 });
        if (unseenPlan) {
          planKeeper.observeRead(msId, n, unseenPlan, { emptyRev: knownEmptyRev, fieldFocused: false, send: sendPlan });
        }
        syncCardDom(n);
        o.onPlansChange?.();
      },
      onblur: () => {
        ensureChapterKnown(n);
        planKeeper.flush(msId, n, sendPlan);
        syncCardDom(n);
      },
      onkeydown: (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          close(n, true);
        }
      },
    });

    const foldBtn = h(
      'button',
      {
        type: 'button',
        class: 'ch-plan-fold',
        'aria-label': 'Fold plan',
        onclick: (e) => {
          e.preventDefault();
          e.stopPropagation();
          close(n, true);
        },
      },
      'Fold'
    );

    const conflictBar = h(
      'div',
      { class: 'ch-plan-conflict', hidden: true },
      h('span', null, 'Changed elsewhere.'),
      h(
        'button',
        {
          type: 'button',
          onclick: () => {
            planKeeper.keepMine(msId, n, sendPlan);
            area.focus({ preventScroll: true });
          },
        },
        'Keep mine'
      ),
      h(
        'button',
        {
          type: 'button',
          onclick: () => {
            const adopted = planKeeper.useOther(msId, n);
            if (adopted) {
              area.value = planToText(adopted, summaryOf(n));
              autoHeight(area);
              syncCardDom(n);
            }
            area.focus({ preventScroll: true });
          },
        },
        'Use other'
      )
    );

    const waitEl = h('div', {
      class: 'ch-plan-wait',
      hidden: true,
      'aria-busy': 'true',
      'aria-label': 'Reading plan',
    });

    const retryBtn = h(
      'button',
      {
        type: 'button',
        onclick: (e) => {
          e.preventDefault();
          e.stopPropagation();
          pendingFocus.add(n);
          startPendingPlan(n);
          load();
        },
      },
      'Try again'
    );

    const errEl = h(
      'div',
      { class: 'ch-plan-error', role: 'alert', hidden: true },
      h('span', null, 'Could not read this plan.'),
      retryBtn
    );

    const sheet = h(
      'div',
      {
        class: 'ch-plan-sheet',
        hidden: true,
        tabindex: '-1',
        onkeydown: (e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            close(n, true);
          }
        },
      },
      h('div', { class: 'ch-plan-head' }, h('span', { class: 'ch-plan-title' }, 'Plan'), foldBtn),
      waitEl,
      errEl,
      area,
      conflictBar
    );

    const wrap = h('div', { class: 'ch-plan-slot', 'data-chapter': String(n) }, tabBtn, sheet);
    wrap.addEventListener('mousedown', (e) => e.stopPropagation());
    wrap.addEventListener('pointerdown', (e) => e.stopPropagation());

    entry = { wrap, tabBtn, tabSnippet, sheet, waitEl, errEl, retryBtn, area, conflictBar, seeded: false };
    domByN.set(n, entry);
    syncCardDom(n);
    return wrap;
  }

  class PlanWidget extends WidgetType {
    constructor(n, isOpen, sig) {
      super();
      this.n = n;
      this.isOpen = isOpen;
      this.sig = sig;
    }
    eq(other) {
      return other.n === this.n;
    }
    toDOM() {
      return ensureCardDom(this.n);
    }
    ignoreEvent() {
      return true;
    }
  }

  function widgetSig(n) {
    const isOpen = opened.has(n);
    const ready = loadState === 'loaded';
    const plan = planOf(n);
    const sum = summaryOf(n);
    const has = ready && hasPlanContent(plan, sum);
    const conflict = Boolean(ready && planKeeper.conflictOf(msId, n));
    return `${isOpen ? 1 : 0}:${loadState}:${has ? 1 : 0}:${conflict ? 1 : 0}:${ready ? planSnippet(plan, sum) : ''}`;
  }

  function buildDecos(state) {
    const out = [];
    for (const s of sections(state)) {
      if (s.kind !== 'chapter') continue;
      const n = Number(s.n);
      const isOpen = opened.has(n);
      out.push(Decoration.widget({ widget: new PlanWidget(n, isOpen, widgetSig(n)), block: true, side: -1 }).range(s.pos));
    }
    return Decoration.set(out, true);
  }

  const ext = StateField.define({
    create(state) {
      return buildDecos(state);
    },
    update(decos, tr) {
      if (tr.docChanged || tr.effects.some((e) => e.is(UPDATE_PLANS))) {
        return buildDecos(tr.state);
      }
      return decos;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

  function revealAndFocus(num, { focus = true, scrollIntoView = true } = {}) {
    const view = o.view?.();
    const margin = 20;
    const topEdgeOf = (b) => Math.max(b.top, headSpace().top) + margin;
    const ready = () => loadState === 'loaded';
    const focusNow = () => {
      if (dead || !opened.has(num)) return false;
      const cur = domByN.get(num);
      if (!ready()) {
        if (loadState === 'failed' && cur?.retryBtn?.isConnected) {
          cur.retryBtn.focus({ preventScroll: true });
          return true;
        }
        if (cur?.sheet?.isConnected) {
          cur.sheet.focus({ preventScroll: true });
          return true;
        }
        return false;
      }
      if (!cur?.area.isConnected || cur.area.hidden || cur.area.disabled) return false;
      cur.area.focus({ preventScroll: true });
      cur.area.setSelectionRange(cur.area.value.length, cur.area.value.length);
      if (document.activeElement !== cur.area) return false;
      pendingFocus.delete(num);
      flushPendingPlan(num, cur.area);
      autoHeight(cur.area);
      return true;
    };
    const revealWrap = (el) => {
      if (!el?.isConnected || !view) return false;
      const r = el.getBoundingClientRect();
      const b = view.scrollDOM.getBoundingClientRect();
      if (r.height <= 0) return false;
      const topEdge = topEdgeOf(b);
      if (r.top < topEdge) {
        view.scrollDOM.scrollTop += r.top - topEdge;
      } else if (r.bottom > b.bottom - margin) {
        view.scrollDOM.scrollTop += Math.min(r.top - topEdge, r.bottom - (b.bottom - margin));
      }
      return true;
    };

    const focusedAtOnce = focus && ready() && focusNow();
    if (focus && !focusedAtOnce) {
      if (view?.hasFocus) view.contentDOM.blur();
      if (loadState !== 'failed') startPendingPlan(num);
      if (!ready()) {
        pendingFocus.add(num);
        focusNow();
      }
    }

    if (view && !dead) {
      const s = focus ? sectionOf(view.state, 'chapter', num) : null;
      const curWrap = domByN.get(num)?.wrap;
      const b0 = view.scrollDOM.getBoundingClientRect();
      const r0 = curWrap?.isConnected ? curWrap.getBoundingClientRect() : null;
      const inView = Boolean(r0 && r0.height > 0 && r0.top >= topEdgeOf(b0) && r0.bottom <= b0.bottom - margin);
      const yMargin = Math.min(380, Math.max(margin + 180, Math.round(view.scrollDOM.clientHeight * 0.45)));
      const effects = [UPDATE_PLANS.of(revTick)];
      const scrollViaCm = Boolean(scrollIntoView && focus && !inView && s);
      if (scrollViaCm) effects.push(EditorView.scrollIntoView(s.pos, { y: 'start', yMargin }));
      view.dispatch({ effects });
      if (focus) {
        const settle = (tries = 0) => {
          if (dead || !opened.has(num)) { clearPendingPlan(); return; }
          const cur = domByN.get(num);
          if (cur?.wrap.isConnected && cur.wrap.getBoundingClientRect().height > 0) {
            revealWrap(cur.wrap);
            const r = cur.wrap.getBoundingClientRect(), b = view.scrollDOM.getBoundingClientRect();
            const visible = r.top >= topEdgeOf(b) - 1 && r.bottom <= b.bottom - margin + 1;
            if (visible && focusNow()) {
              view.requestMeasure({
                read() {
                  if (dead || !opened.has(num) || !cur.wrap.isConnected) return null;
                  const rr = cur.wrap.getBoundingClientRect(), bb = view.scrollDOM.getBoundingClientRect();
                  return rr.top < topEdgeOf(bb) - 1 || rr.bottom > bb.bottom - margin + 1 ? true : null;
                },
                write(off) { if (off) revealWrap(cur.wrap); },
              });
              return;
            }
          }
          if (tries === 4 && s && scrollIntoView) {
            view.dispatch({ effects: [EditorView.scrollIntoView(s.pos, { y: 'start', yMargin })] });
          }
          if (tries < 30) requestAnimationFrame(() => settle(tries + 1));
          else if (ready()) clearPendingPlan();
        };
        if (scrollViaCm) {
          requestAnimationFrame(() => settle(0));
        } else {
          view.requestMeasure({
            read() {
              const cur = domByN.get(num);
              if (cur?.wrap.isConnected) {
                const r = cur.wrap.getBoundingClientRect();
                const b = view.scrollDOM.getBoundingClientRect();
                if (r.height > 0) return { connected: true, top: r.top, bottom: r.bottom, topEdge: topEdgeOf(b), bBottom: b.bottom };
              }
              return { connected: false };
            },
            write(m) {
              if (dead || !opened.has(num)) { clearPendingPlan(); return; }
              if (m.connected) {
                if (m.top < m.topEdge) {
                  view.scrollDOM.scrollTop += m.top - m.topEdge;
                } else if (m.bottom > m.bBottom - margin) {
                  view.scrollDOM.scrollTop += Math.min(m.top - m.topEdge, m.bottom - (m.bBottom - margin));
                }
                if (!focusNow()) requestAnimationFrame(() => settle(0));
                return;
              }
              requestAnimationFrame(() => settle(0));
            },
          });
        }
      } else {
        view.requestMeasure();
      }
    }
  }

  function open(n, focus = true) {
    const num = Number(n);
    const wasOpen = opened.has(num);
    const view = o.view?.();
    if (focus && !wasOpen && view) {
      const pos = view.state.selection.main.head;
      const cr = view.coordsAtPos(pos), b = view.scrollDOM.getBoundingClientRect();
      returnSpots.set(num, {
        pos,
        snap: view.scrollSnapshot(),
        offset: cr ? Math.max(0, Math.min(b.height - 24, cr.top - b.top)) : null,
      });
    }
    if (loadState === 'idle' || loadState === 'failed') load();
    ensureChapterKnown(num);
    opened.add(num);
    ensureCardDom(num);
    syncCardDom(num);
    revTick++;
    o.onOpen?.();

    revealAndFocus(num, { focus, scrollIntoView: true });
    o.onPlansChange?.();
  }

  function closeAll() {
    clearPendingPlan();
    pendingFocus.clear();
    if (!opened.size) return;
    returnSpots.clear();
    for (const num of [...opened]) {
      planKeeper.flush(msId, num, sendPlan);
      opened.delete(num);
      syncCardDom(num);
    }
    notifyEditor();
    o.view?.()?.requestMeasure();
  }

  function close(n, returnFocus = false) {
    const num = Number(n);
    if (pendingPlan?.num === num) clearPendingPlan();
    pendingFocus.delete(num);
    if (!opened.has(num)) return;
    const spot = returnSpots.get(num);
    returnSpots.delete(num);
    planKeeper.flush(msId, num, sendPlan);
    opened.delete(num);
    syncCardDom(num);
    revTick++;
    const view = o.view?.();
    const restore = Boolean(returnFocus && spot?.snap && view && view.state.selection.main.head === spot.pos);
    if (restore) o.onOpen?.();
    if (view && !dead) {
      const effects = [UPDATE_PLANS.of(revTick)];
      if (restore) effects.push(spot.snap);
      view.dispatch({ effects });
      if (!restore) view.requestMeasure();
    }
    if (returnFocus) o.onReturnFocus?.();
    if (restore && view && !dead) {
      const land = (tries = 0) => {
        if (dead || opened.has(num) || view.state.selection.main.head !== spot.pos) return;
        const b = view.scrollDOM.getBoundingClientRect();
        const r = view.coordsAtPos(spot.pos);
        const want = spot.offset != null ? spot.offset : Math.round(b.height * 0.42);
        if (!r) {
          view.dispatch({ effects: [EditorView.scrollIntoView(spot.pos, { y: 'start', yMargin: Math.round(want) })] });
          if (tries < 3) requestAnimationFrame(() => land(tries + 1));
          return;
        }
        const curOff = r.top - b.top;
        const inView = r.top >= b.top - 2 && r.bottom <= b.bottom + 2;
        if (!inView || Math.abs(curOff - want) > 20) {
          view.scrollDOM.scrollTop += curOff - want;
          if (tries < 2) requestAnimationFrame(() => land(tries + 1));
        }
      };
      requestAnimationFrame(() => land(0));
    }
    o.onPlansChange?.();
  }

  function toggle(n, focus = true) {
    const num = Number(n);
    if (opened.has(num)) close(num, true);
    else open(num, focus);
  }

  function focusOpen() {
    const first = [...opened][0];
    if (first == null) return false;
    const cur = domByN.get(first);
    if (!cur) return false;
    if (loadState === 'loaded' && cur.area.isConnected && !cur.area.hidden && !cur.area.disabled) {
      cur.area.focus({ preventScroll: true });
      return true;
    }
    if (loadState === 'failed' && cur.retryBtn.isConnected) {
      cur.retryBtn.focus({ preventScroll: true });
      return true;
    }
    if (cur.sheet.isConnected) {
      cur.sheet.focus({ preventScroll: true });
      return true;
    }
    return false;
  }

  function resetIfClean() {
    if (planKeeper.hasUnsaved(msId)) return;
    loadSeq++;
    loadInFlight = null;
    wantReload = false;
    loadState = 'idle';
    knownChapters.clear();
    deferredReads.clear();
    pendingFocus.clear();
    clearPendingPlan();
    for (const entry of domByN.values()) entry.seeded = false;
  }

  async function load() {
    if (dead) return false;
    if (loadInFlight) {
      if (loadState === 'loaded') wantReload = true;
      return loadInFlight;
    }
    const mySeq = ++loadSeq;
    const wasLoaded = loadState === 'loaded';
    if (!wasLoaded) {
      loadState = 'loading';
      for (const n of domByN.keys()) syncCardDom(n);
    }
    const run = (async () => {
      const epochs = planKeeper.snapshotEpochs(msId);
      try {
        const res = await api('GET', `/api/manuscripts/${encodeURIComponent(msId)}/plans`);
        if (dead || mySeq !== loadSeq) return false;
        if (!res || typeof res !== 'object' || !res.plans || typeof res.plans !== 'object') {
          throw new Error('Could not read chapter plans.');
        }
        const emptyRev = res.emptyRev || '';
        if (emptyRev) { knownEmptyRev = emptyRev; planKeeper.setEmptyRev(msId, emptyRev); }
        const plans = res.plans;
        const seen = new Set();
        const prevSigs = new Map();
        for (const n of domByN.keys()) prevSigs.set(n, widgetSig(n));
        let changed = false;
        for (const [k, p] of Object.entries(plans)) {
          const n = Number(p?.n ?? k);
          if (!Number.isInteger(n) || n < 1) continue;
          seen.add(n);
          const focused = wasLoaded && domByN.get(n)?.area === document.activeElement;
          const obs = planKeeper.observeRead(msId, n, p, { emptyRev, fieldFocused: focused, send: sendPlan, readEpoch: epochs.get(n) });
          if (obs.adopted || obs.promotedConflict || obs.retried) { knownChapters.add(n); deferredReads.delete(n); }
          else if (focused) deferredReads.set(n, p);
          if (planKeeper.conflictOf(msId, n) && !opened.has(n)) { opened.add(n); changed = true; }
        }
        const view = o.view?.();
        if (view) {
          for (const s of sections(view.state)) {
            if (s.kind !== 'chapter' || seen.has(Number(s.n))) continue;
            const n = Number(s.n);
            const focused = wasLoaded && domByN.get(n)?.area === document.activeElement;
            const obs = planKeeper.observeRead(msId, n, null, { emptyRev, fieldFocused: focused, send: sendPlan, readEpoch: epochs.get(n) });
            if (obs.adopted || obs.promotedConflict || obs.retried) { knownChapters.add(n); deferredReads.delete(n); }
            else if (focused) deferredReads.set(n, null);
            if (planKeeper.conflictOf(msId, n) && !opened.has(n)) { opened.add(n); changed = true; }
          }
        }
        loadState = 'loaded';
        for (const n of domByN.keys()) {
          syncCardDom(n);
          if (prevSigs.get(n) !== widgetSig(n)) changed = true;
        }
        if (changed) notifyEditor();
        for (const num of [...pendingFocus]) {
          pendingFocus.delete(num);
          if (opened.has(num)) revealAndFocus(num, { focus: true, scrollIntoView: true });
        }
        return true;
      } catch {
        if (dead || mySeq !== loadSeq) return false;
        if (!wasLoaded) {
          loadState = 'failed';
          clearPendingPlan();
          for (const n of domByN.keys()) syncCardDom(n);
          notifyEditor();
          for (const num of [...pendingFocus]) {
            pendingFocus.delete(num);
            if (opened.has(num)) {
              const cur = domByN.get(num);
              if (cur?.retryBtn?.isConnected) cur.retryBtn.focus({ preventScroll: true });
              else if (cur?.sheet?.isConnected) cur.sheet.focus({ preventScroll: true });
            }
          }
        }
        return false;
      } finally {
        if (loadInFlight === run) loadInFlight = null;
        if (!dead && wantReload && mySeq === loadSeq) {
          wantReload = false;
          load();
        }
      }
    })();
    loadInFlight = run;
    return run;
  }

  const unsub = planKeeper.subscribe((ev) => {
    if (dead || ev.msId !== msId) return;
    if (ev.kind === 'conflict' && !opened.has(ev.n)) open(ev.n, false);
    else syncCardDom(ev.n);
    if (ev.kind === 'error') o.say?.('The plan could not be saved.');
    if (ev.kind === 'saved' || ev.kind === 'resolved' || ev.kind === 'conflict') notifyEditor();
  });

  return {
    ext,
    load,
    open,
    close,
    closeAll,
    toggle,
    focusOpen,
    resetIfClean,
    isOpen: (n) => opened.has(Number(n)),
    anyOpen: () => opened.size > 0,
    planOf,
    snippetOf: (n) => planSnippet(planOf(n), summaryOf(n)),
    get loaded() { return loadState === 'loaded'; },
    settle: () => planKeeper.settle(msId, sendPlan),
    destroy() {
      dead = true;
      loadSeq++;
      loadInFlight = null;
      wantReload = false;
      pendingFocus.clear();
      clearPendingPlan();
      unsub();
      planKeeper.flush(msId, null, sendPlan);
      domByN.clear();
    },
  };
}

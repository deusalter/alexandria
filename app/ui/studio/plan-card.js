// Chapter Plan card: one plain page of text tucked under the sheet above each chapter's title.
// No form fields, no status words. Existing structured plans (plan, scenes, lines, questions)
// appear in readable prose and stay stored losslessly via planKeeper.
import { StateEffect, StateField } from '../vendor/codemirror/state.js';
import { Decoration, EditorView, WidgetType } from '../vendor/codemirror/view.js';
import { h } from '../reader/set.js';
import { planKeeper } from './plan-keeper.js';
import { nn, sections } from './text.js';

const HEADING_RE = /^(?:##[ \t]+)?(scenes|lines|open)[ \t]*#*[ \t]*$/i;
const UPDATE_PLANS = StateEffect.define();

function stripQuotes(s) {
  const t = String(s || '').trim();
  if ((t.startsWith('“') && t.endsWith('”')) || (t.startsWith('"') && t.endsWith('"'))) {
    return t.slice(1, -1).trim();
  }
  return t;
}

/** Format a structured chapter plan into one readable plain page of text. */
export function planToText(plan, fallbackSummary = '') {
  const blocks = [];
  const prose = String(plan?.plan || '').replace(/\r\n?/g, '\n').trim();
  const scenes = Array.isArray(plan?.scenes) ? plan.scenes.map((s) => String(s || '').trim()).filter(Boolean) : [];
  const lines = Array.isArray(plan?.lines) ? plan.lines.map((s) => String(s || '').trim()).filter(Boolean) : [];
  const questions = Array.isArray(plan?.questions) ? plan.questions.map((s) => String(s || '').trim()).filter(Boolean) : [];

  if (prose) blocks.push(prose);
  else if (!scenes.length && !lines.length && !questions.length && String(fallbackSummary || '').trim()) {
    blocks.push(String(fallbackSummary).trim());
  }

  if (scenes.length) blocks.push('Scenes\n' + scenes.map((s) => '- ' + s).join('\n'));
  if (lines.length) blocks.push('Lines\n' + lines.map((s) => '“' + stripQuotes(s) + '”').join('\n'));
  if (questions.length) blocks.push('Open\n' + questions.map((s) => '- ' + s).join('\n'));

  return blocks.join('\n\n');
}

/** Parse one plain page of text back into structured plan fields without touching status/frontmatter. */
export function textToPlan(raw) {
  const text = String(raw || '').replace(/\r\n?/g, '\n');
  const buckets = { plan: [], scenes: [], lines: [], questions: [] };
  let mode = 'plan';

  for (const line of text.split('\n')) {
    const m = HEADING_RE.exec(line.trim());
    if (m) {
      const key = m[1].toLowerCase();
      mode = key === 'open' ? 'questions' : key;
      continue;
    }
    if (mode === 'plan') {
      buckets.plan.push(line);
    } else {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (mode === 'lines') {
        buckets.lines.push(stripQuotes(trimmed.replace(/^(?:>[ \t]?|[-*+•][ \t]+)/, '').trim()));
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
  const clean = first.replace(/\s+/g, ' ').trim();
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
 * Chapter Plan cards as CodeMirror block widgets tucked above each chapter's opening line.
 * o: { msId, api, draft, view(), onPlansChange(), onReturnFocus() }
 */
export function makePlanCards(o) {
  const { msId, api, draft } = o;
  const opened = new Set();
  const domByN = new Map();
  let revTick = 0;
  let dead = false;
  let loaded = false;

  const sendPlan = (id, n, payload) =>
    api('PUT', `/api/manuscripts/${encodeURIComponent(id)}/plans/${Number(n)}`, payload);

  const summaryOf = (n) => draft?.more?.get(Number(n))?.summary || '';
  const planOf = (n) => planKeeper.planOf(msId, Number(n));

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
    const plan = planOf(n);
    const sum = summaryOf(n);
    const has = hasPlanContent(plan, sum);
    const conflict = planKeeper.conflictOf(msId, n);

    entry.wrap.classList.toggle('is-open', isOpen);
    entry.wrap.classList.toggle('has-plan', has);
    entry.tabBtn.setAttribute('aria-expanded', String(isOpen));
    const snip = planSnippet(plan, sum);
    entry.tabSnippet.textContent = snip;
    entry.tabSnippet.hidden = !snip;
    entry.sheet.hidden = !isOpen;

    if (isOpen) {
      if (document.activeElement !== entry.area) {
        const nextText = planToText(plan, sum);
        if (entry.area.value !== nextText) entry.area.value = nextText;
      }
      entry.conflictBar.hidden = !conflict;
      requestAnimationFrame(() => autoHeight(entry.area));
    }
  }

  function ensureCardDom(n) {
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
        const parsed = textToPlan(area.value);
        planKeeper.type(msId, n, parsed, sendPlan, { delayMs: 650 });
        syncCardDom(n);
        o.onPlansChange?.();
      },
      onblur: () => {
        planKeeper.flush(msId, n, sendPlan);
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
            planKeeper.keepMine(msId, n, sendPlan, { livePlanText: textToPlan(area.value).plan });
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
          },
        },
        'Use other'
      )
    );

    const sheet = h(
      'div',
      { class: 'ch-plan-sheet', hidden: true },
      h('div', { class: 'ch-plan-head' }, h('span', { class: 'ch-plan-title' }, 'Plan'), foldBtn),
      area,
      conflictBar
    );

    const wrap = h('div', { class: 'ch-plan-slot', 'data-chapter': String(n) }, tabBtn, sheet);
    wrap.addEventListener('mousedown', (e) => e.stopPropagation());
    wrap.addEventListener('pointerdown', (e) => e.stopPropagation());

    entry = { wrap, tabBtn, tabSnippet, sheet, area, conflictBar };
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
      return other.n === this.n && other.isOpen === this.isOpen && other.sig === this.sig;
    }
    toDOM() {
      return ensureCardDom(this.n);
    }
    ignoreEvent() {
      return true;
    }
  }

  function buildDecos(state) {
    const out = [];
    for (const s of sections(state)) {
      if (s.kind !== 'chapter') continue;
      const n = Number(s.n);
      const isOpen = opened.has(n);
      const plan = planOf(n);
      const sig = `${isOpen ? 1 : 0}:${plan?.rev || ''}:${planSnippet(plan, summaryOf(n))}`;
      out.push(Decoration.widget({ widget: new PlanWidget(n, isOpen, sig), block: true, side: -1 }).range(s.pos));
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

  function open(n, focus = true) {
    const num = Number(n);
    opened.add(num);
    ensureCardDom(num);
    syncCardDom(num);
    notifyEditor();
    if (focus) {
      requestAnimationFrame(() => {
        const entry = domByN.get(num);
        if (entry && !dead) {
          autoHeight(entry.area);
          entry.area.focus({ preventScroll: true });
          entry.area.setSelectionRange(entry.area.value.length, entry.area.value.length);
        }
      });
    }
  }

  function close(n, returnFocus = false) {
    const num = Number(n);
    if (!opened.has(num)) return;
    planKeeper.flush(msId, num, sendPlan);
    opened.delete(num);
    syncCardDom(num);
    notifyEditor();
    if (returnFocus) o.onReturnFocus?.();
  }

  function toggle(n, focus = true) {
    const num = Number(n);
    if (opened.has(num)) close(num, true);
    else open(num, focus);
  }

  async function load() {
    const epochs = planKeeper.snapshotEpochs(msId);
    try {
      const res = await api('GET', `/api/manuscripts/${encodeURIComponent(msId)}/plans`);
      if (dead || !res) return;
      const emptyRev = res.emptyRev || '';
      if (emptyRev) planKeeper.setEmptyRev(msId, emptyRev);
      const plans = res.plans || {};
      const seen = new Set();
      for (const [k, p] of Object.entries(plans)) {
        const n = Number(p?.n ?? k);
        if (!Number.isInteger(n) || n < 1) continue;
        seen.add(n);
        const focused = domByN.get(n)?.area === document.activeElement;
        planKeeper.observeRead(msId, n, p, { emptyRev, fieldFocused: focused, send: sendPlan, readEpoch: epochs.get(n) });
      }
      const view = o.view?.();
      if (view) {
        for (const s of sections(view.state)) {
          if (s.kind !== 'chapter' || seen.has(Number(s.n))) continue;
          const n = Number(s.n);
          const focused = domByN.get(n)?.area === document.activeElement;
          planKeeper.observeRead(msId, n, null, { emptyRev, fieldFocused: focused, send: sendPlan, readEpoch: epochs.get(n) });
        }
      }
      loaded = true;
      for (const n of domByN.keys()) syncCardDom(n);
      notifyEditor();
    } catch {
      /* plans stay usable when reachable */
    }
  }

  const unsub = planKeeper.subscribe((ev) => {
    if (dead || ev.msId !== msId) return;
    syncCardDom(ev.n);
    if (ev.kind === 'saved' || ev.kind === 'resolved') notifyEditor();
  });

  return {
    ext,
    load,
    open,
    close,
    toggle,
    isOpen: (n) => opened.has(Number(n)),
    planOf,
    snippetOf: (n) => planSnippet(planOf(n), summaryOf(n)),
    get loaded() { return loaded; },
    settle: () => planKeeper.settle(msId, sendPlan),
    destroy() {
      dead = true;
      unsub();
      planKeeper.flush(msId, null, sendPlan);
      domByN.clear();
    },
  };
}

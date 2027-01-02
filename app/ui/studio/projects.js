// All Projects desk (#studio/projects): 1 project passes through to Studio Home;
// several projects lie together on the desk (the one you were in last first, never alone on top),
// each showing its last lines, how far it is, what changed lately, and the next thing left open.
import { enc } from '../js/address.js';
import { emit } from '../js/bus.js';
import { h, shape } from '../js/dom.js';
import { sentences } from '../desk/sentences.js';
import { mountFront } from './front.js';
import { mountFolderHome } from './home.js';
import { makeQuickThoughtBar } from './thought.js';
import { renderFormattedInline } from './table-plan.js';
import { nn, savedChapterOf, UNTITLED } from './basics.js';

function projectLayersOf(words) {
  const w = Number(words || 0);
  return w <= 0 ? 0 : Math.max(1, Math.min(5, Math.round(w / 6000)));
}

const projHomeHref = (p, w = p.leadWork) => (p.notesOnly ? `#studio/folder/${enc(p.folder)}` : `#studio/${w.id}/home`);
const projWriteHref = (p, w = p.leadWork) => (p.notesOnly ? `#studio/folder/${enc(p.folder)}` : `#studio/${w.id}/${nn(w.stoppedN)}`);

const THREAD_VARS = ['var(--accent)', 'var(--v-claude, var(--p-claude))', 'var(--v-codex, var(--p-codex))', 'var(--v-antigravity, var(--p-antigravity))'];
const num = (n) => Number(n || 0).toLocaleString('en');
const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;
const workStateLabel = (w) => ((w.words || 0) > 0 ? plural(w.words, 'word', 'words') : (w.plannedCount || 0) > 0 ? 'planned' : (w.thoughtCount || 0) > 0 ? 'thought' : 'empty');

function relativeWhen(ms, now = Date.now()) {
  if (!ms || !Number.isFinite(ms)) return '';
  const d = new Date(ms), t = new Date(now);
  const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(t) - startOf(d)) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

function howFarText(proj, work) {
  if (proj.notesOnly) {
    const n = proj.livingNoteCount ?? proj.noteCount ?? 0;
    return [n ? plural(n, 'note', 'notes') : null, 'notes only'].filter(Boolean).join(' · ');
  }
  const bits = [];
  if (work.targetWords > 0) bits.push(`${num(work.words)} of ${num(work.targetWords)} words`);
  else if ((work.words || 0) > 0) bits.push(plural(work.words, 'word', 'words'));
  else if ((work.plannedCount || 0) > 0) bits.push(`${plural(work.plannedCount, 'chapter', 'chapters')} planned`);
  else if ((work.thoughtCount || 0) > 0) bits.push(plural(work.thoughtCount, 'thought', 'thoughts'));
  else bits.push('empty');

  if (work.chapterCount > 1) {
    bits.push(work.draftedCount > 0 && work.draftedCount < work.chapterCount
      ? `${num(work.draftedCount)} of ${num(work.chapterCount)} ch.`
      : `${num(work.chapterCount)} ch.`);
  }
  const shownNotes = proj.livingNoteCount ?? proj.noteCount ?? 0;
  if (shownNotes > 0 && bits.length < 3) bits.push(plural(shownNotes, 'note', 'notes'));
  return bits.join(' · ');
}

function renderProgressStrip(work) {
  if (work.targetWords > 0) {
    const pct = Math.max(0, Math.min(100, Math.round(((work.words || 0) / work.targetWords) * 100)));
    return h('div', { class: 'sp-meter', 'aria-hidden': 'true' },
      h('span', { class: 'sp-meter-fill', style: { width: `${pct}%` } })
    );
  }
  const gatherings = (work.gatherings || []).slice(0, 24);
  if (gatherings.length < 2) return null;
  return h('div', { class: 'sp-cadence', 'aria-hidden': 'true' },
    ...gatherings.map((g) => h('span', { class: `sp-cad-mark form-${g.form}` + (g.n === work.stoppedN ? ' is-here' : '') }))
  );
}

function trimLastPage(paras, limit) {
  if (!Array.isArray(paras) || !paras.length) return [];
  const kept = [];
  for (let i = paras.length - 1, total = 0; i >= 0; i--) {
    if (kept.length && total + paras[i].length + 2 > limit) break;
    kept.unshift(paras[i]);
    total += paras[i].length + 2;
  }
  if (kept.length === 1 && kept[0].length > limit) {
    const s = kept[0];
    const parts = sentences(s).map(([from, to]) => s.slice(from, to).trim()).filter(Boolean);
    const joined = parts.length > 1 ? (() => {
      const picked = [];
      for (let i = parts.length - 1, len = 0; i >= 0; i--) {
        if (picked.length && len + parts[i].length + 1 > limit) break;
        picked.unshift(parts[i]);
        len += parts[i].length + 1;
      }
      return picked.join(' ');
    })() : (parts[0] || s);
    if (joined.length <= limit) return [joined];
    const cut = joined.slice(joined.length - limit).replace(/^\S+\s+/, '').trim();
    return [cut ? `… ${cut}` : joined.slice(joined.length - limit).trim()];
  }
  return kept;
}

function renderThoughtFrame(thoughtText, { compact = false } = {}) {
  const cords = shape('svg', { class: 'sp-thought-cords', viewBox: '0 0 320 180', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  for (const y of [36, 72, 108, 144]) {
    cords.append(
      shape('path', { class: 'sp-thought-cord', d: `M10,${y} Q160,${y + 4} 310,${y}` }),
      shape('circle', { class: 'sp-thought-peg', cx: '10', cy: String(y), r: '2' }),
      shape('circle', { class: 'sp-thought-peg', cx: '310', cy: String(y), r: '2' })
    );
  }
  return h('div', { class: 'sp-thought-frame' + (compact ? ' is-compact' : '') }, cords,
    h('div', { class: 'sp-thought-slip' },
      h('span', { class: 'sp-thought-pin', 'aria-hidden': 'true' }),
      h('p', { class: 'sp-thought-text' }, thoughtText || '')));
}

function renderLastPageLeaf(work, { compact = false, showCaret = false } = {}) {
  const raw = work.lastPageFormatted?.length ? work.lastPageFormatted : work.lastPage;
  const paras = trimLastPage(raw, compact ? 180 : 280);
  const headText = work.stoppedTitle || (work.stoppedN ? `Chapter ${work.stoppedN}` : '');
  const layers = projectLayersOf(work.words);
  return h('div', { class: `sp-leaf-stack layers-${layers}` + (compact ? ' is-compact' : '') },
    h('div', { class: 'sp-leaf-front' },
      headText ? h('div', { class: 'sp-leaf-head' }, headText) : null,
      h('div', { class: 'sp-leaf-prose' },
        ...paras.map((p) => h('p', null, renderFormattedInline(p, { maxChars: 300, open: true }))),
        h('span', { class: 'sp-leaf-caret' + (showCaret ? ' is-live' : ''), 'aria-hidden': 'true' }))
    )
  );
}

function renderRecentLine(proj, work, { isEmptyLeaf = false } = {}) {
  const change = (work && work.id === proj.leadWork?.id ? proj.recentChange : work?.recentChange) || proj.recentChange;
  if (!change) return null;
  const when = relativeWhen(change.atMs);
  let href = projHomeHref(proj, work);
  let text = '';
  if (change.kind === 'running') {
    href = change.id ? `#studio/${work.id}/${nn(change.n)}?asked=${encodeURIComponent(change.id)}` : projWriteHref(proj, work);
    const verb = change.many || /\s&\s/.test(change.who || '') ? 'are' : 'is';
    text = change.text ? `${change.who} ${verb} working on “${change.text}”` : `${change.who} ${verb} working on the draft…`;
  } else if (change.kind === 'suggestion') {
    href = `#studio/${work.id}/${nn(change.n)}?panel=suggest${change.id ? '&item=' + encodeURIComponent(change.id) : ''}`;
    text = `${change.who} · Ch. ${change.n}: ${change.text}`;
  } else if (change.kind === 'asked') {
    href = change.id ? `#studio/${work.id}/${nn(change.n)}?asked=${encodeURIComponent(change.id)}` : projWriteHref(proj, work);
    text = change.answered === false ? `You asked ${change.who} · ${change.text}` : `${change.who} · ${change.text}`;
  } else if (change.kind === 'note') {
    href = change.path ? `#human-memory/n/${enc(change.path)}` : projHomeHref(proj, work);
    text = `Note · ${change.label}`;
  } else if (change.kind === 'plan') {
    href = `#studio/${work.id}/home?ch=${change.n}`;
    text = `Plan · ${change.label}`;
  } else {
    href = `#studio/${work.id}/${nn(change.n)}`;
    text = isEmptyLeaf && Number(change.n) === Number(work?.stoppedN) ? 'Started' : (change.label || `Chapter ${change.n}`);
  }
  return h('a', { class: 'sp-line is-lately' + (change.kind === 'running' ? ' is-running' : ''), href },
    h('span', { class: 'sp-line-tag' }, 'Lately'),
    h('span', { class: 'sp-line-body' }, text),
    when ? h('span', { class: 'sp-line-when' }, when) : null
  );
}

function renderOpenLine(proj, work, shownThought = '', { isEmptyLeaf = false } = {}) {
  const open = work?.nextOpen;
  if (!open) return null;
  if (isEmptyLeaf && open.kind === 'empty' && Number(open.n) === Number(work?.stoppedN)) return null;
  const textRaw = open.text || '';
  if (shownThought && textRaw && shownThought.trim() === textRaw.trim()) return null;
  let href = projHomeHref(proj, work);
  let tag = 'Open';
  let text = textRaw;
  if (open.kind === 'mark') {
    href = `#studio/${work.id}/${nn(open.n)}`;
  } else if (open.kind === 'question') {
    href = `#studio/${work.id}/home?ch=${open.n}`;
  } else if (open.kind === 'planned') {
    tag = 'Next';
    href = `#studio/${work.id}/home?ch=${open.n}`;
    text = open.chapterTitle && open.text !== open.chapterTitle ? `${open.chapterTitle} — ${open.text}` : text;
  } else {
    tag = 'Next';
    href = `#studio/${work.id}/${nn(open.n)}`;
  }
  return h('a', { class: 'sp-line is-open', href },
    h('span', { class: 'sp-line-tag' }, tag),
    h('span', { class: 'sp-line-body' + (open.kind === 'mark' || open.kind === 'question' ? ' is-italic' : '') }, text),
    open.n ? h('span', { class: 'sp-line-when' }, `Ch. ${open.n}`) : null
  );
}

function renderMicroStrip(work) {
  const gatherings = (work.gatherings || []).slice(0, 14), strands = (work.strands || []).slice(0, 3);
  return h('div', { class: 'sp-micro', 'aria-hidden': 'true' },
    h('div', { class: 'sp-micro-bars' }, ...gatherings.map((g) => h('span', { class: `sp-micro-bar form-${g.form}` }))),
    strands.length ? h('div', { class: 'sp-micro-threads' }, ...strands.map((_, i) => h('span', { class: 'sp-micro-dot', style: { background: THREAD_VARS[i % THREAD_VARS.length] } }))) : null
  );
}

export function mountProjects(host, route, ctx) {
  let dead = false, delegatedHome = null, projects = [], quickBar = null, notice = '';
  const chosenByProj = new Map();
  const root = h('div', { class: 'page studio studio-projects even' });
  host.append(root);

  function render() {
    if (dead || delegatedHome) return;
    if (projects.length === 1) {
      root.remove();
      delegatedHome = projects[0].notesOnly
        ? mountFolderHome(host, { ...route, arg: `folder/${enc(projects[0].folder)}` }, ctx)
        : mountFront(host, { ...route, arg: `${projects[0].id}/home` }, ctx);
      emit('studio:project');
      return;
    }
    if (!projects.length) {
      root.replaceChildren(h('div', { class: 'sp-empty' }, h('a', { class: 'sp-continue-btn', href: '#studio/new' }, 'New project')));
      return;
    }

    const activeRaw = projects.filter((p) => p.stage === 'active');
    const quietRaw = projects.filter((p) => p.stage !== 'active');
    const deskProjects = activeRaw.length ? activeRaw : projects.slice(0, 2);
    const quietRest = activeRaw.length ? quietRaw : projects.slice(deskProjects.length);
    const isMany = projects.length >= 8;
    root.classList.toggle('is-many', isMany);

    const barEl = h('div', { class: 'sp-bar' },
      h('div', { class: 'sp-bar-acts' },
        h('button', {
          type: 'button', class: 'sp-bar-btn sp-divider-thought', 'aria-expanded': String(Boolean(quickBar)),
          onclick: () => {
            if (quickBar) { quickBar = null; render(); return; }
            notice = '';
            const bar = makeQuickThoughtBar({
              api: ctx.api, projects, defaultKey: (deskProjects[1] || deskProjects[0]).key,
              onClose: () => { if (quickBar === bar) { quickBar = null; render(); } },
              onKept: (res, target) => {
                if (res?.error) return;
                if (quickBar === bar) {
                  quickBar = null;
                  notice = `Kept for ${target.title || UNTITLED}.`;
                  ctx.announce?.(notice);
                  render();
                }
                load().catch(() => { if (!dead) render(); });
              },
            });
            quickBar = bar;
            render();
            quickBar.input.focus();
          },
        }, 'Note a thought'),
        h('a', { class: 'sp-bar-btn', href: '#bring-in' }, 'Bring in'),
        h('a', { class: 'sp-bar-btn sp-divider-new', href: '#studio/new' }, 'New project')
      )
    );

    if (quickBar) quickBar.setProjects(projects);
    const quickEl = quickBar
      ? quickBar.form
      : notice
        ? h('div', { class: 'sp-notice', role: 'status', 'aria-live': 'polite' }, notice)
        : null;

    const colsClass = deskProjects.length === 1 ? 'cols-1' : (deskProjects.length === 2 || deskProjects.length === 4) ? 'cols-2' : 'cols-3';

    const deskEl = h('section', { class: `sp-desk ${colsClass}` + (isMany ? ' is-compact' : ''), 'aria-label': 'Active projects' },
      ...deskProjects.map((proj, idx) => {
        const isFirst = idx === 0;
        const chosenId = chosenByProj.get(proj.key) || proj.chosenWorkId || proj.works[0]?.id || proj.id;
        const w = proj.works.find((x) => x.id === chosenId) || proj.leadWork;
        const isThoughtOnly = proj.notesOnly || (w.words || 0) === 0;
        const homeHref = projHomeHref(proj, w);
        const writeHref = projWriteHref(proj, w);
        const writeLabel = proj.notesOnly ? 'Open' : ((w.words || 0) > 0 ? 'Continue' : 'Write');
        const Heading = isFirst ? 'h1' : 'h2';

        const tabsEl = proj.works.length > 1
          ? h('nav', { class: 'sp-work-tabs', 'aria-label': `Works in ${proj.title}` }, ...proj.works.map((wk) => {
              const isChosen = wk.id === w.id;
              return h('button', {
                type: 'button', class: 'sp-work-tab' + (isChosen ? ' is-chosen' : ''), 'aria-pressed': String(isChosen),
                'data-proj': proj.key, 'data-work': wk.id,
                onclick: (e) => {
                  if (isChosen) ctx.go(`#studio/${wk.id}/home`);
                  else {
                    const keepFocus = document.activeElement === e.currentTarget;
                    chosenByProj.set(proj.key, wk.id);
                    render();
                    if (keepFocus) {
                      root.querySelector(`.sp-work-tab[data-proj="${CSS.escape(proj.key)}"][data-work="${CSS.escape(wk.id)}"]`)?.focus({ preventScroll: true });
                    }
                  }
                },
              }, h('span', { class: 'sp-work-tab-name' }, wk.title), h('span', { class: 'sp-work-tab-meta' }, workStateLabel(wk)));
            }))
          : null;

        const thoughtText = isThoughtOnly ? (w.lastPage?.[0] || w.gatherings?.[0]?.preview || '') : '';
        const isEmptyLeaf = isThoughtOnly && !thoughtText;
        const visualEl = h('a', { class: 'sp-folio-visual', href: isThoughtOnly ? homeHref : writeHref, 'aria-label': isThoughtOnly ? `Open ${proj.title}` : `Continue ${proj.title}` },
          isThoughtOnly
            ? (thoughtText
                ? renderThoughtFrame(thoughtText, { compact: isMany || deskProjects.length >= 3 })
                : h('div', { class: 'sp-leaf-stack is-empty' + (isMany || deskProjects.length >= 3 ? ' is-compact' : '') },
                    h('div', { class: 'sp-leaf-front is-empty' },
                      w.stoppedTitle ? h('div', { class: 'sp-leaf-head' }, w.stoppedTitle) : null)))
            : renderLastPageLeaf(w, { compact: isMany || deskProjects.length >= 3, showCaret: isFirst })
        );

        const ledgerEl = h('div', { class: 'sp-ledger' },
          h('div', { class: 'sp-far' },
            renderProgressStrip(w),
            h('span', { class: 'sp-meta' }, howFarText(proj, w))
          ),
          renderRecentLine(proj, w, { isEmptyLeaf }),
          renderOpenLine(proj, w, thoughtText, { isEmptyLeaf })
        );

        return h('article', { class: 'sp-folio' + (isFirst ? ' is-last' : ''), ...(w.id ? { 'data-ms': w.id } : {}) },
          h('div', { class: 'sp-folio-head' },
            h(Heading, { class: 'sp-folio-heading' },
              h('a', { class: 'sp-folio-title', href: homeHref }, proj.title || UNTITLED)
            ),
            h('a', { class: isFirst ? 'sp-continue-btn' : 'sp-continue-quiet', href: writeHref }, writeLabel)
          ),
          tabsEl,
          visualEl,
          ledgerEl
        );
      })
    );

    const heading = quietRest.every((p) => p.stage === 'finished') ? 'Finished' : quietRest.every((p) => p.stage === 'resting') ? 'Resting' : 'Resting and finished';
    const quietEl = quietRest.length
      ? h('section', { class: 'sp-quiet', 'aria-label': heading },
          h('h2', { class: 'sp-quiet-head' }, heading),
          h('ul', { class: 'sp-quiet-list' }, ...quietRest.map((proj) => {
            const w = proj.leadWork;
            return h('li', { class: 'sp-quiet-row' },
              h('a', { class: 'sp-quiet-link', href: projHomeHref(proj, w) },
                renderMicroStrip(w),
                h('span', { class: 'sp-quiet-title' }, proj.title || UNTITLED),
                h('span', { class: 'sp-quiet-meta' }, proj.notesOnly ? plural(proj.livingNoteCount ?? proj.noteCount, 'note', 'notes') : workStateLabel(w)),
                h('span', { class: 'sp-quiet-stage' + (proj.stage === 'finished' ? ' is-done' : '') }, proj.stage === 'finished' ? 'Finished' : 'Resting')
              )
            );
          }))
        )
      : null;

    root.replaceChildren(...[barEl, quickEl, deskEl, quietEl].filter(Boolean));
  }

  function projectsQuery() {
    const params = new URLSearchParams();
    const pairs = [], lastId = String(ctx.store?.get?.('last.studio', '') || '').split('/')[0];
    for (const m of ctx.A?.manuscripts || []) {
      const saved = savedChapterOf(m, ctx.store);
      const n = Number(saved?.n || 0);
      if (Number.isInteger(n) && n > 0) pairs.push(`${m.id}:${n}`);
    }
    if (pairs.length) params.set('places', pairs.join(','));
    if (lastId) params.set('last', lastId);
    const qs = params.toString();
    return qs ? `?${qs}` : '';
  }

  async function load() {
    const res = await ctx.api('GET', '/api/studio/projects' + projectsQuery());
    if (dead) return;
    projects = res?.projects || [];
    render();
  }

  const ready = load().catch(() => { if (!dead) root.replaceChildren(h('p', { class: 'desk-gone' }, 'Studio projects could not be loaded.')); });
  return {
    projects: true, id: null, ready,
    again() { if (delegatedHome) delegatedHome.again?.(); else render(); },
    follow() { if (delegatedHome) delegatedHome.follow?.(); else load().catch(() => {}); },
    focus() { if (delegatedHome) delegatedHome.focus?.(); else root.querySelector('.sp-continue-btn, .sp-folio-title')?.focus({ preventScroll: true }); },
    save() { return delegatedHome?.save?.() || null; },
    destroy() { dead = true; if (delegatedHome) return delegatedHome.destroy?.(); root.remove(); return null; },
  };
}

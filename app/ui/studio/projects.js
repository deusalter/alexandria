// All Projects page (#studio/projects): 1 project passes through to Studio Home; leading project shows full-width
// readable sheets + sewn threads with names at each tail; active projects below show real last-page leaves or pinned thought slips.
import { enc } from '../js/address.js';
import { h, shape } from '../js/dom.js';
import { sentences } from '../desk/sentences.js';
import { mountTable } from './table.js';
import { mountFolderHome } from './home.js';
import { makeQuickThoughtBar } from './thought.js';
import { nn, UNTITLED } from './basics.js';

const projHomeHref = (p) => (p.notesOnly ? `#studio/folder/${enc(p.folder)}` : `#studio/${p.leadWork.id}/home`);
const projWriteHref = (p, w = p.leadWork) => (p.notesOnly ? `#studio/folder/${enc(p.folder)}` : `#studio/${w.id}/${nn(w.stoppedN)}`);

const THREAD_VARS = ['var(--accent)', 'var(--v-claude, var(--p-claude))', 'var(--v-codex, var(--p-codex))', 'var(--v-antigravity, var(--p-antigravity))'];
const num = (n) => Number(n || 0).toLocaleString('en');
const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;
const workStateLabel = (w) => ((w.words || 0) > 0 ? plural(w.words, 'word', 'words') : (w.plannedCount || 0) > 0 ? 'planned' : (w.thoughtCount || 0) > 0 ? 'thought' : 'empty');

function twoStats(proj, work) {
  const out = [];
  if (proj.notesOnly) {
    if ((proj.livingNoteCount || proj.noteCount || 0) > 0) out.push(plural(proj.livingNoteCount || proj.noteCount, 'note', 'notes'));
    out.push('notes only');
    return out.slice(0, 2).join(' · ');
  }
  if (proj.works.length > 1) out.push(plural(proj.works.length, 'work', 'works'));
  else if ((work.words || 0) > 0) out.push(plural(work.words, 'word', 'words'));
  else if ((work.plannedCount || 0) > 0) out.push(plural(work.chapterCount, 'chapter', 'chapters'));
  else if ((work.thoughtCount || 0) > 0) out.push(plural(work.thoughtCount, 'thought', 'thoughts'));
  const shownNotes = proj.livingNoteCount != null ? proj.livingNoteCount : proj.noteCount;
  if ((shownNotes || 0) > 0) out.push(plural(shownNotes, 'note', 'notes'));
  else if (out.length < 2 && proj.works.length > 1 && (proj.totalWords || 0) > 0) out.push(plural(proj.totalWords, 'word', 'words'));
  return out.slice(0, 2).join(' · ');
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
    if (parts.length > 1) {
      const picked = [];
      for (let i = parts.length - 1, len = 0; i >= 0; i--) {
        if (picked.length && len + parts[i].length + 1 > limit) break;
        picked.unshift(parts[i]);
        len += parts[i].length + 1;
      }
      return [picked.join(' ')];
    }
    return [parts[0] || s];
  }
  return kept;
}

function renderThoughtFrame(thoughtText, { compact = false } = {}) {
  const cords = shape('svg', { class: 'sp-thought-cords', viewBox: '0 0 320 260', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  for (const y of [44, 88, 132, 176, 220]) {
    cords.append(
      shape('path', { class: 'sp-thought-cord', d: `M10,${y} Q160,${y + 4} 310,${y}` }),
      shape('circle', { class: 'sp-thought-peg', cx: '10', cy: String(y), r: '2.1' }),
      shape('circle', { class: 'sp-thought-peg', cx: '310', cy: String(y), r: '2.1' })
    );
  }
  return h('div', { class: 'sp-thought-frame' + (compact ? ' is-compact' : '') }, cords,
    h('div', { class: 'sp-thought-slip' }, h('span', { class: 'sp-thought-pin', 'aria-hidden': 'true' }), h('p', { class: 'sp-thought-text' }, thoughtText || '')));
}

function renderLastPageLeaf(work, { compact = false, showCaret = false } = {}) {
  const narrow = typeof window !== 'undefined' && window.innerWidth <= 1440;
  const paras = trimLastPage(work.lastPage, compact ? 86 : narrow ? 200 : 350);
  const headText = work.stoppedTitle || (work.stoppedN ? `Chapter ${work.stoppedN}` : '');
  return h('div', { class: 'sp-leaf-stack' + (compact ? ' is-compact' : '') },
    h('div', { class: 'sp-leaf-next', 'aria-hidden': 'true' }),
    h('div', { class: 'sp-leaf-front' },
      headText ? h('div', { class: 'sp-leaf-head' }, headText) : null,
      h('div', { class: 'sp-leaf-prose' }, ...paras.map((p) => h('p', null, p)), h('span', { class: 'sp-leaf-caret' + (showCaret ? ' is-live' : ''), 'aria-hidden': 'true' }))
    )
  );
}

function renderMicroStrip(work) {
  const gatherings = (work.gatherings || []).slice(0, 14), strands = (work.strands || []).slice(0, 3);
  return h('div', { class: 'sp-micro', 'aria-hidden': 'true' },
    h('div', { class: 'sp-micro-bars' }, ...gatherings.map((g) => h('span', { class: `sp-micro-bar form-${g.form}` }))),
    strands.length ? h('div', { class: 'sp-micro-threads' }, ...strands.map((_, i) => h('span', { class: 'sp-micro-dot', style: { background: THREAD_VARS[i % THREAD_VARS.length] } }))) : null
  );
}

function drawHeroThreads(stripEl, svgWrap, svgEl, strands, compact) {
  const colEls = [...stripEl.querySelectorAll('.sp-sheet-col')].filter((el) => el.offsetParent !== null);
  if (!colEls.length || !strands.length) { svgWrap.hidden = true; return; }
  const stripRect = stripEl.getBoundingClientRect();
  if (!stripRect.width) return;
  const centers = colEls.map((el) => { const r = el.getBoundingClientRect(); return r.left - stripRect.left + r.width / 2; });
  const drawn = strands.map((s, ri) => ({ s, ri, stops: (s.stops || []).filter((idx) => idx < centers.length) })).filter((x) => x.stops.length > 0);
  if (!drawn.length) { svgWrap.hidden = true; return; }

  const rowH = compact ? 17 : 20, padY = 6, width = Math.ceil(stripRect.width), height = padY * 2 + drawn.length * rowH;
  svgWrap.hidden = false;
  svgWrap.style.height = height + 'px';
  svgEl.setAttribute('width', String(width));
  svgEl.setAttribute('height', String(height));
  svgEl.setAttribute('viewBox', `0 0 ${width} ${height}`);

  const frag = document.createDocumentFragment();
  drawn.forEach(({ s, ri, stops }, row) => {
    const y = padY + row * rowH + rowH / 2, g = shape('g', { style: `color: ${THREAD_VARS[ri % THREAD_VARS.length]}` }), hs = 13;
    for (let i = 0; i < stops.length - 1; i++) {
      const x1 = centers[stops[i]] + hs, x2 = centers[stops[i + 1]] - hs;
      if (x2 > x1) g.append(shape('path', { class: 'sp-sew-under', d: `M${x1.toFixed(1)},${y.toFixed(1)} Q${((x1 + x2) / 2).toFixed(1)},${(y + 4).toFixed(1)} ${x2.toFixed(1)},${y.toFixed(1)}` }));
    }
    for (const idx of stops) {
      const cx = centers[idx];
      g.append(shape('path', { class: 'sp-sew-stitch', d: `M${(cx - hs).toFixed(1)},${y.toFixed(1)} Q${cx.toFixed(1)},${(y - 2).toFixed(1)} ${(cx + hs).toFixed(1)},${y.toFixed(1)}` }));
    }
    const lastCx = centers[stops.at(-1)], tailEnd = Math.min(width - 20, lastCx + hs + 18), needleEnd = Math.min(width - 4, tailEnd + 14);
    const nameEst = Math.max(48, String(s.name || '').length * 8 + 10), fitsRight = needleEnd + 8 + nameEst <= width;
    g.append(
      shape('path', { class: 'sp-sew-tail', d: `M${(lastCx + hs).toFixed(1)},${y.toFixed(1)} Q${((lastCx + hs + tailEnd) / 2).toFixed(1)},${(y + 3.5).toFixed(1)} ${tailEnd.toFixed(1)},${(y + 1).toFixed(1)}` }),
      shape('line', { class: 'sp-sew-needle', x1: (tailEnd + 1.5).toFixed(1), y1: (y + 1).toFixed(1), x2: needleEnd.toFixed(1), y2: (y - 2.4).toFixed(1) })
    );
    const label = shape('text', { class: 'sp-sew-name' + (ri === 0 ? ' is-first' : ''), x: (fitsRight ? needleEnd + 8 : Math.max(4, centers[stops[0]] - hs - 8)).toFixed(1), y: (y + 4).toFixed(1), ...(fitsRight ? {} : { 'text-anchor': 'end' }) });
    label.textContent = s.name;
    g.append(label);
    frag.append(g);
  });
  svgEl.replaceChildren(frag);
}

function maxHeroSheets() {
  const w = typeof window !== 'undefined' ? window.innerWidth : 1920;
  return w <= 860 ? 4 : w <= 1440 ? 6 : 8;
}

function renderHeroPanorama(work, { compact = false, registerObserver, href } = {}) {
  const all = work.gatherings || [];
  if (!all.length || (all.length === 1 && all[0].form === 'thought')) {
    return h('a', { class: 'sp-hero-solo-wrap', href: href || `#studio/${work.id}/home` }, renderThoughtFrame(all[0]?.preview || work.lastPage?.[0] || ''));
  }
  const cap = maxHeroSheets();
  const stoppedIdx = Math.max(0, all.findIndex((g) => g.n === work.stoppedN));
  const start = all.length > cap ? Math.max(0, Math.min(all.length - cap, stoppedIdx - Math.floor(cap / 2))) : 0;
  const gatherings = all.slice(start, start + cap);
  const sheetCols = gatherings.map((g) => {
    const isStopped = g.n === work.stoppedN, thick = g.form === 'draft' ? `thick-${g.thick || 2}` : '';
    const footText = g.words > 0 ? plural(g.words, 'word', 'words') : g.scenesCount > 0 ? plural(g.scenesCount, 'scene', 'scenes') : '';
    return h('a', { class: `sp-sheet-col form-${g.form}` + (isStopped ? ' is-stopped' : ''), href: isStopped ? `#studio/${work.id}/${nn(g.n)}` : `#studio/${work.id}/home?ch=${g.n}` },
      h('div', { class: 'sp-sheet-slot' },
        h('div', { class: `sp-sheet form-${g.form} ${thick}`.trim() },
          h('div', { class: 'sp-sheet-top' }, h('span', { class: 'sp-sheet-no' }, String(g.index))),
          g.preview ? h('div', { class: `sp-sheet-body is-${g.previewKind}` }, g.preview) : null,
          footText || isStopped ? h('div', { class: 'sp-sheet-foot' }, h('span', null, footText), isStopped ? h('span', { class: 'sp-stopped-mark' }, 'Here') : null) : null
        )
      ),
      h('div', { class: 'sp-sheet-cap' }, g.title || `Chapter ${g.index}`)
    );
  });

  const stripEl = h('div', { class: 'sp-hero-strip' + (compact ? ' is-compact' : '') }, ...sheetCols);
  const svgEl = shape('svg', { class: 'sp-hero-threads-svg', 'aria-hidden': 'true' });
  const svgWrap = h('div', { class: 'sp-hero-threads-wrap', hidden: true }, svgEl);
  const strands = (work.strands || [])
    .slice(0, compact ? 3 : 4)
    .map((s) => ({ ...s, stops: (s.stops || []).filter((i) => i >= start && i < start + gatherings.length).map((i) => i - start) }))
    .filter((s) => s.stops.length > 0);
  if (strands.length && gatherings.length) {
    const paint = () => drawHeroThreads(stripEl, svgWrap, svgEl, strands, compact);
    requestAnimationFrame(paint);
    registerObserver?.(stripEl, paint);
  }
  return h('div', { class: 'sp-hero-panorama' }, stripEl, svgWrap);
}

export function mountProjects(host, route, ctx) {
  let dead = false, delegatedHome = null, projects = [], chosenHeroWorkId = null, stripObserver = null, lastCap = maxHeroSheets(), quickBar = null, notice = '';
  const root = h('div', { class: 'page studio studio-projects even' });
  host.append(root);
  const clearObserver = () => { stripObserver?.disconnect(); stripObserver = null; };
  const onResize = () => {
    if (dead || delegatedHome) return;
    const cap = maxHeroSheets();
    if (cap !== lastCap) { lastCap = cap; render(); }
  };
  window.addEventListener('resize', onResize, { passive: true });

  function render() {
    if (dead || delegatedHome) return;
    clearObserver();
    if (projects.length === 1) {
      root.remove();
      delegatedHome = projects[0].notesOnly
        ? mountFolderHome(host, { ...route, arg: `folder/${enc(projects[0].folder)}` }, ctx)
        : mountTable(host, { ...route, arg: `${projects[0].id}/home` }, ctx);
      return;
    }
    if (!projects.length) { root.replaceChildren(h('div', { class: 'sp-empty' }, h('a', { class: 'sp-continue-btn', href: '#studio/new' }, 'New project'))); return; }

    const active = projects.filter((p) => p.stage === 'active'), quiet = projects.filter((p) => p.stage !== 'active');
    const hero = active[0] || projects[0], activeRest = active.filter((p) => p !== hero), quietRest = !active.length ? quiet.filter((p) => p !== hero) : quiet;
    const isMany = projects.length >= 8;
    root.classList.toggle('is-many', isMany);
    if (!chosenHeroWorkId || !hero.works.some((w) => w.id === chosenHeroWorkId)) chosenHeroWorkId = hero.chosenWorkId || hero.works[0]?.id || hero.id;

    const shownWork = hero.works.find((w) => w.id === chosenHeroWorkId) || hero.leadWork;
    const heroBtnLabel = shownWork.words > 0 && shownWork.stoppedTitle ? `Continue · ${shownWork.stoppedTitle}` : 'Write';
    const heroHref = hero.notesOnly ? projHomeHref(hero) : `#studio/${shownWork.id}/home`;
    const heroEl = h('section', { class: 'sp-hero', 'aria-label': hero.title },
      h('div', { class: 'sp-hero-top' },
        h('div', { class: 'sp-hero-id' },
          h('h1', { class: 'sp-hero-heading' }, h('a', { class: 'sp-hero-title', href: heroHref }, hero.title || UNTITLED)),
          h('span', { class: 'sp-meta' }, twoStats(hero, shownWork))
        ),
        h('a', { class: 'sp-continue-btn', href: projWriteHref(hero, shownWork) }, heroBtnLabel)
      ),
      hero.works.length > 1
        ? h('nav', { class: 'sp-work-tabs', 'aria-label': `Works in ${hero.title}` }, ...hero.works.map((w) => {
            const isChosen = w.id === shownWork.id;
            return h('button', {
              type: 'button', class: 'sp-work-tab' + (isChosen ? ' is-chosen' : ''), 'aria-pressed': String(isChosen),
              onclick: () => { if (chosenHeroWorkId === w.id) ctx.go(`#studio/${w.id}/home`); else { chosenHeroWorkId = w.id; render(); } },
            }, h('span', { class: 'sp-work-tab-name' }, w.title), h('span', { class: 'sp-work-tab-meta' }, workStateLabel(w)));
          }))
        : null,
      renderHeroPanorama(shownWork, {
        compact: isMany, href: heroHref,
        registerObserver: (el, paint) => { stripObserver = new ResizeObserver(() => { if (!dead) requestAnimationFrame(paint); }); stripObserver.observe(el); },
      })
    );

    const dividerEl = h('div', { class: 'sp-divider' },
      h('span', { class: 'sp-divider-rule', 'aria-hidden': 'true' }),
      h('div', { class: 'sp-divider-acts' },
        h('button', {
          type: 'button', class: 'sp-divider-btn sp-divider-thought', 'aria-expanded': String(Boolean(quickBar)),
          onclick: () => {
            if (quickBar) { quickBar = null; render(); return; }
            notice = '';
            const bar = makeQuickThoughtBar({
              api: ctx.api, projects, defaultKey: (activeRest[0] || hero).key,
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
        h('a', { class: 'sp-divider-btn sp-divider-new', href: '#studio/new' }, 'New project')
      )
    );

    if (quickBar) quickBar.setProjects(projects);
    const quickEl = quickBar
      ? quickBar.form
      : notice
        ? h('div', { class: 'sp-notice', role: 'status', 'aria-live': 'polite' }, notice)
        : null;

    const colsClass = activeRest.length >= 3 ? 'cols-3' : activeRest.length === 2 ? 'cols-2' : 'cols-1';
    const activeGridEl = activeRest.length
      ? h('section', { class: `sp-active-grid ${colsClass}` + (isMany ? ' is-compact' : ''), 'aria-label': 'Active projects' }, ...activeRest.map((proj) => {
          const w = proj.leadWork, isThoughtOnly = proj.notesOnly || (w.words || 0) === 0;
          const continueLabel = w.words > 0 && w.stoppedTitle ? `Continue · ${w.stoppedTitle}` : 'Write';
          return h('article', { class: 'sp-proj' },
            h('a', { class: 'sp-proj-visual', href: projHomeHref(proj), 'aria-label': `Open ${proj.title}` },
              isThoughtOnly ? renderThoughtFrame(w.lastPage?.[0] || w.gatherings?.[0]?.preview || '', { compact: isMany }) : renderLastPageLeaf(w, { compact: isMany })
            ),
            h('div', { class: 'sp-proj-info' },
              h('a', { class: 'sp-proj-title', href: projHomeHref(proj) }, proj.title || UNTITLED),
              h('span', { class: 'sp-meta' }, twoStats(proj, w)),
              h('a', { class: 'sp-continue-quiet', href: projWriteHref(proj, w) }, continueLabel)
            )
          );
        }))
      : null;

    const heading = quietRest.every((p) => p.stage === 'finished') ? 'Finished' : quietRest.every((p) => p.stage === 'resting') ? 'Resting' : 'Resting and finished';
    const quietEl = quietRest.length
      ? h('section', { class: 'sp-quiet', 'aria-label': heading },
          h('h2', { class: 'sp-quiet-head' }, heading),
          h('ul', { class: 'sp-quiet-list' }, ...quietRest.map((proj) => {
            const w = proj.leadWork;
            return h('li', { class: 'sp-quiet-row' },
              h('a', { class: 'sp-quiet-link', href: projHomeHref(proj) },
                renderMicroStrip(w),
                h('span', { class: 'sp-quiet-title' }, proj.title || UNTITLED),
                h('span', { class: 'sp-quiet-meta' }, proj.notesOnly ? plural(proj.livingNoteCount || proj.noteCount, 'note', 'notes') : workStateLabel(w)),
                h('span', { class: 'sp-quiet-stage' + (proj.stage === 'finished' ? ' is-done' : '') }, proj.stage === 'finished' ? 'Finished' : 'Resting')
              )
            );
          }))
        )
      : null;

    root.replaceChildren(...[heroEl, dividerEl, quickEl, activeGridEl, quietEl].filter(Boolean));
  }

  function savedPlacesQuery() {
    const pairs = [];
    const lastStudio = String(ctx.store?.get?.('last.studio', '') || '');
    const [lastId, lastCh] = lastStudio.split('/');
    for (const m of ctx.A?.manuscripts || []) {
      const saved = ctx.store?.get?.('place.' + m.id, null);
      const n = Number(saved?.n) || (m.id === lastId ? Number(lastCh) : 0);
      if (Number.isInteger(n) && n > 0) pairs.push(`${m.id}:${n}`);
    }
    return pairs.length ? `?places=${encodeURIComponent(pairs.join(','))}` : '';
  }

  async function load() {
    const res = await ctx.api('GET', '/api/studio/projects' + savedPlacesQuery());
    if (dead) return;
    projects = res?.projects || [];
    render();
  }

  const ready = load().catch(() => { if (!dead) root.replaceChildren(h('p', { class: 'desk-gone' }, 'Studio projects could not be loaded.')); });
  return {
    projects: true, id: null, ready,
    again() { if (delegatedHome) delegatedHome.again?.(); else render(); },
    follow() { if (delegatedHome) delegatedHome.follow?.(); else load().catch(() => {}); },
    focus() { if (delegatedHome) delegatedHome.focus?.(); else root.querySelector('.sp-continue-btn, .sp-hero-title')?.focus({ preventScroll: true }); },
    save() { return delegatedHome?.save?.() || null; },
    destroy() { dead = true; window.removeEventListener('resize', onResize); clearObserver(); if (delegatedHome) return delegatedHome.destroy?.(); root.remove(); return null; },
  };
}

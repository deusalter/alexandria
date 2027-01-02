// All projects (#studio/projects): each is its name, the last words you wrote in it and the whole work in strokes, all to
// one scale, the one you were in last first and larger. What rests and what is finished lies folded beneath. One project
// alone passes through to its own page.
import { enc } from '../js/address.js';
import { emit } from '../js/bus.js';
import { h } from '../js/dom.js';
import { nn, savedChapterOf, UNTITLED } from './basics.js';
import { bookRows, chapterName } from './book-rows.js';
import { mountFront } from './front.js';
import { mountFolderHome } from './home.js';
import { placeIn } from './laid.js';
import { lastWords } from './last-words.js';
import { makeQuickThoughtBar } from './thought.js';

const homeOf = (p, w) => (p.notesOnly ? `#studio/folder/${enc(p.folder)}` : `#studio/${w.id}/home`);
// A project of several pieces has a row for each.
const linesOf = (p) => (p.notesOnly || !(p.works?.length > 1) ? [{ p, w: p.leadWork, name: p.title || UNTITLED }] : p.works.map((w) => ({ p, w, name: w.title || UNTITLED })));

export function mountProjects(host, route, ctx) {
  let dead = false, delegatedHome = null, projects = [], quickBar = null, notice = '', unfolded = null;
  let books = null, sized = null, width = 0;
  const root = h('div', { class: 'page studio studio-projects even' });
  host.append(root);

  /** How tall the strokes stand: a few works share the page, many are each lower. */
  function size() {
    const count = root.querySelectorAll(root.querySelector('.sp-open') ? '.sp-open .sp-item' : '.sp-item').length;
    const tall = Math.max(0.85, Math.min(1.5, window.innerHeight / 900));
    let lead, rest;
    if (count <= 4) {
      const room = root.clientHeight - (root.querySelector('.sf-head')?.offsetHeight || 60) - 140 - count * 62;
      const one = room / (count + 0.5);
      lead = Math.max(120, Math.min(340, one * 1.5));
      rest = Math.max(72, Math.min(240, one));
    } else if (count <= 14) { lead = 150 * tall; rest = 58 * tall; } else { lead = 124 * tall; rest = 40 * tall; }
    root.style.setProperty('--sp-lead-h', `${Math.round(lead)}px`);
    root.style.setProperty('--sp-h', `${Math.round(rest)}px`);
  }

  function openChapter({ w }, chapter, at) {
    const code = nn(chapter.n);
    if (chapter.words) ctx.store.set('place.' + w.id, placeIn(chapter, at));
    ctx.store.set('last.studio', `${w.id}/${code}`);
    ctx.go(`#studio/${w.id}/${code}${chapter.words ? '' : '?panel=plan'}`);
  }

  /** One work: its name and words lead to its page, its strokes to a chapter. By keyboard, left and right choose a chapter. */
  function item(line, rows, lead) {
    const { p, w, name } = line, chapters = w?.gatherings || [];
    const wordsText = lastWords(w, 160);
    const words = h('span', { class: 'sp-words' }, wordsText);
    const say = (i) => { words.textContent = i == null ? wordsText : chapterName(chapters[i], i); words.classList.toggle('is-chapter', i != null); };
    const link = h('a', { class: 'sp-row', href: homeOf(p, w), 'data-key': w?.id || p.key, ...(w?.id ? { 'data-ms': w.id } : {}) },
      h('span', { class: 'sp-name' }, name), words);
    const li = h('li', { class: lead ? 'sp-item sp-lead' : 'sp-item' }, link);
    let row = null;
    if (chapters.length) {
      const canvas = h('canvas', { class: 'sp-canvas', 'aria-hidden': 'true' });
      const strokes = h('div', { class: 'sp-strokes' }, canvas);
      li.append(strokes);
      row = { el: li, canvas, work: w, chosen: null };
      rows.push(row);
      const over = (e) => {
        const hit = books?.point(row, e.clientX, e.clientY);
        books?.choose(row, hit ? hit.i : null);
        strokes.style.cursor = hit ? 'pointer' : 'default';
        say(hit ? hit.i : null);
      };
      strokes.addEventListener('pointermove', over);
      strokes.addEventListener('pointerleave', () => { books?.choose(row, null); say(null); });
      strokes.addEventListener('click', (e) => {
        const hit = books?.point(row, e.clientX, e.clientY);
        if (hit) openChapter(line, chapters[hit.i], hit.at);
        else ctx.go(homeOf(p, w));
      });
    }
    link.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const all = [...root.querySelectorAll('.sp-row')].filter((a) => a.offsetParent);
        e.preventDefault();
        all[all.indexOf(link) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
        return;
      }
      if (!row) return;
      let i = row.chosen;
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const here = Math.max(0, chapters.findIndex((c) => Number(c.n) === Number(w.stoppedN)));
        i = i == null ? here : Math.max(0, Math.min(chapters.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)));
      } else if (e.key === 'Escape' && i != null) i = null;
      else if (e.key === 'Enter' && i != null) { e.preventDefault(); openChapter(line, chapters[i], 0); return; }
      else return;
      e.preventDefault();
      e.stopPropagation();
      books?.choose(row, i);
      say(i);
      if (i != null) ctx.announce?.(chapterName(chapters[i], i));
    });
    link.addEventListener('blur', () => { if (row && row.chosen != null) { books?.choose(row, null); say(null); } });
    return li;
  }

  function render() {
    if (dead || delegatedHome) return;
    if (projects.length === 1) {
      books?.destroy();
      sized?.disconnect();
      root.remove();
      delegatedHome = projects[0].notesOnly
        ? mountFolderHome(host, { ...route, arg: `folder/${enc(projects[0].folder)}` }, ctx)
        : mountFront(host, { ...route, arg: `${projects[0].id}/home` }, ctx);
      emit('studio:project');
      return;
    }
    // With no project there is nothing to list: this is then the Studio's blank first page.
    if (!projects.length) { location.replace('#studio'); return; }

    const active = projects.filter((p) => p.stage === 'active');
    const quiet = projects.filter((p) => !active.includes(p));

    const thoughtBtn = h('button', {
      type: 'button', class: 'sf-have-read sp-bar-btn sp-divider-thought', 'aria-expanded': String(Boolean(quickBar)),
      onclick: () => {
        if (quickBar) { quickBar = null; render(); return; }
        notice = '';
        const bar = makeQuickThoughtBar({
          api: ctx.api, projects, defaultKey: (active[1] || active[0] || projects[0]).key,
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
    }, 'Note a thought');
    const head = h('header', { class: 'sf-head sp-bar' },
      h('div', { class: 'sf-title-wrap' }, h('h1', { class: 'sf-title' }, 'Projects')),
      h('div', { class: 'sf-head-actions' },
        thoughtBtn,
        h('a', { class: 'sf-have-read sp-bar-btn', href: '#bring-in' }, 'Bring in'),
        h('a', { class: 'sf-write primary sp-divider-new', href: '#studio/new' }, 'New')));

    if (quickBar) quickBar.setProjects(projects);
    const quickEl = quickBar
      ? quickBar.form
      : notice
        ? h('div', { class: 'sp-notice', role: 'status', 'aria-live': 'polite' }, notice)
        : null;

    const rows = [];
    const list = (some, label, cls, first) => h('ul', { class: `sp-list ${cls}`, 'aria-label': label },
      ...some.flatMap(linesOf).map((line, i) => item(line, rows, first && i === 0)));

    // The one you wrote in last comes first, and within it the piece you wrote in.
    const ordered = active.map((p) => (p.works?.length > 1 ? { ...p, works: [...p.works].sort((a, b) => Number(b.id === p.leadWork?.id) - Number(a.id === p.leadWork?.id)) } : p));
    const stages = new Set(quiet.map((p) => p.stage));
    const heading = !stages.has('resting') && stages.has('finished') ? 'Finished' : !stages.has('finished') ? 'Resting' : 'Resting and finished';
    const quietEl = quiet.length
      ? h('details', { class: 'sp-quiet', open: unfolded ?? !active.length, ontoggle: (e) => { unfolded = e.currentTarget.open; books?.draw(); } }, h('summary', null, heading), list(quiet, heading, 'sp-resting', !active.length))
      : null;

    const had = root.contains(document.activeElement) ? document.activeElement.dataset?.key : null;
    const scrolled = root.scrollTop;
    books?.destroy();
    root.replaceChildren(...[head, quickEl, active.length ? list(ordered, 'Projects', 'sp-open', true) : null, quietEl].filter(Boolean));
    size();
    books = bookRows({ api: (url) => ctx.api('GET', url), rows, scroller: root });
    books.draw();
    width = root.clientWidth;
    root.scrollTop = scrolled;
    if (had) root.querySelector(`.sp-row[data-key="${CSS.escape(had)}"]`)?.focus({ preventScroll: true });
  }

  sized = new ResizeObserver(() => { if (!dead && !delegatedHome && root.clientWidth !== width) { width = root.clientWidth; books?.draw(); } });
  sized.observe(root);
  const onResize = () => { if (!dead && !delegatedHome) { size(); books?.draw(); } };
  window.addEventListener('resize', onResize);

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
    focus() { if (delegatedHome) delegatedHome.focus?.(); else root.querySelector('.sp-row, .sp-continue-btn')?.focus({ preventScroll: true }); },
    save() { return delegatedHome?.save?.() || null; },
    destroy() {
      dead = true;
      books?.destroy();
      sized.disconnect();
      window.removeEventListener('resize', onResize);
      if (delegatedHome) return delegatedHome.destroy?.();
      root.remove();
      return null;
    },
  };
}

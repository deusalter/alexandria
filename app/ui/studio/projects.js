// All projects (#studio/projects): one line for each, its name and the last words you wrote in it, the one you were in last
// first. What rests and what is finished lies folded beneath. One project alone passes through to its own page.
import { enc } from '../js/address.js';
import { emit } from '../js/bus.js';
import { h } from '../js/dom.js';
import { mountFront } from './front.js';
import { mountFolderHome } from './home.js';
import { lastWords } from './last-words.js';
import { makeQuickThoughtBar } from './thought.js';
import { savedChapterOf, UNTITLED } from './basics.js';

const homeOf = (p, w) => (p.notesOnly ? `#studio/folder/${enc(p.folder)}` : `#studio/${w.id}/home`);
// A project of several pieces has a line for each.
const linesOf = (p) => (p.notesOnly || !(p.works?.length > 1) ? [{ p, w: p.leadWork, name: p.title || UNTITLED }] : p.works.map((w) => ({ p, w, name: w.title || UNTITLED })));

export function mountProjects(host, route, ctx) {
  let dead = false, delegatedHome = null, projects = [], quickBar = null, notice = '', unfolded = false;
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

    const active = projects.filter((p) => p.stage === 'active');
    const open = active.length ? active : projects.slice(0, 2);
    const quiet = projects.filter((p) => !open.includes(p));

    const barEl = h('div', { class: 'sp-bar' },
      h('div', { class: 'sp-bar-acts' },
        h('button', {
          type: 'button', class: 'sp-bar-btn sp-divider-thought', 'aria-expanded': String(Boolean(quickBar)),
          onclick: () => {
            if (quickBar) { quickBar = null; render(); return; }
            notice = '';
            const bar = makeQuickThoughtBar({
              api: ctx.api, projects, defaultKey: (open[1] || open[0]).key,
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
        h('a', { class: 'sp-bar-btn sp-divider-new', href: '#studio/new' }, 'New')
      )
    );

    if (quickBar) quickBar.setProjects(projects);
    const quickEl = quickBar
      ? quickBar.form
      : notice
        ? h('div', { class: 'sp-notice', role: 'status', 'aria-live': 'polite' }, notice)
        : null;

    const line = ({ p, w, name }) => h('li', null,
      h('a', { class: 'sp-row', href: homeOf(p, w), ...(w?.id ? { 'data-ms': w.id } : {}) },
        h('span', { class: 'sp-name' }, name),
        h('span', { class: 'sp-words' }, lastWords(w, 140))));
    const list = (some, label) => h('ul', { class: 'sp-list', 'aria-label': label }, ...some.flatMap(linesOf).map(line));

    const stages = new Set(quiet.map((p) => p.stage));
    const heading = !stages.has('resting') && stages.has('finished') ? 'Finished' : !stages.has('finished') ? 'Resting' : 'Resting and finished';
    const quietEl = quiet.length
      ? h('details', { class: 'sp-quiet', open: unfolded, ontoggle: (e) => { unfolded = e.currentTarget.open; } }, h('summary', null, heading), list(quiet, heading))
      : null;

    root.replaceChildren(...[barEl, quickEl, list(open, 'Projects'), quietEl].filter(Boolean));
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
    focus() { if (delegatedHome) delegatedHome.focus?.(); else root.querySelector('.sp-row, .sp-continue-btn')?.focus({ preventScroll: true }); },
    save() { return delegatedHome?.save?.() || null; },
    destroy() { dead = true; if (delegatedHome) return delegatedHome.destroy?.(); root.remove(); return null; },
  };
}

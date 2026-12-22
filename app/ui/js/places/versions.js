/* A page with two versions: #versions/<id>. It is one text where they agree and parts into two where they do not. Take one
   version, keep both as two pages, or press the passages you want and make one page of them. Whatever you do not take
   goes to the archive's trash. */
import { A, agentName, api, known, refresh } from '../archive.js';
import { h } from '../dom.js';
import { iso, longDate, plain } from '../mind/daybook.js';
import { blocksOf, draw } from '../mind/markdown.js';
import { toast } from '../pieces.js';
import { go } from '../router.js';
import { apartIn, forks, together } from '../two.js';
import { look } from '../versions.js';

/** What the page is called where you know it from. */
function name(c) {
  const [, id] = c.openRoute.split('/').map(decodeURIComponent), it = () => (c.domain === 'annotations' ? known(id) : A.get(id));
  if (c.domain === 'agent-memory' && id) return agentName(id) || id;
  if (c.domain === 'memory') { const m = it(), day = m?.date || /\d{4}-\d\d-\d\d/.exec(c.relPath)?.[0]; return (m?.title !== day && m?.title) || (day ? longDate(day) : c.title.split('/').pop()); }
  return (/^(annotations|manuscript)/.test(c.domain) && it()?.title) || c.title.split('/').pop();
}
const written = new Map(); // what you made by hand and have not kept yet, by the passages it began with: it outlives the page
const left = new Map(); // id → { rev, picks, hand }: what you had taken, when the page is drawn anew
const FEW = 3; // paragraphs of what both have that stay in sight on each side of a fork
/** The words in a record of a list, such as a note beside a book. */
const wordsOf = r => (r && ['note', 'text', 'body', 'claim', 'title', 'quote'].map(k => r[k]).find(x => typeof x === 'string' && x.trim())) || '';
const none = s => s === null || !s.trim();
const bare = s => s && s.replace(/^(\s*\n)+|(\n\s*)+$/g, ''); // empty lines at either end are kept, but not shown
const when = t => {
  if (!t) return '';
  const d = new Date(t), day = iso(d), time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return (day === iso() ? 'Today' : longDate(day)) + ', ' + time;
};

export function mount(main, route, ctx) {
  const page = h('div', { class: 'page two' }), id = decodeURIComponent(route.arg || '');
  main.append(page);
  let back = null; // from your hand to both
  let c = null, parts = [], picks = [], gone = false, busy = false;

  const says = v => h('div', { class: 'tw-who' }, h('b', null, v.by || (v === c.current ? 'This page' : 'The other')), h('span', null, when(v.mtime)));
  const home = () => (c && c.openRoute) || '#human-memory';
  const press = (label, act, cls = '') => h('button', { type: 'button', class: 'mbt ' + cls, onclick: act }, label);

  async function settle(body, said) {
    if (busy) return;
    busy = true;
    try {
      const done = await api('POST', `/api/sync/conflicts/${encodeURIComponent(id)}/resolve`, { ...body, rev: c.rev });
      await Promise.all([look(), refresh([{ kind: 'notes' }]).catch(e => console.error(e))]); // what every page knows of it
      left.delete(id);
      if (!gone) go(home(), { replace: true });
      toast(said(done));
    } catch (e) {
      if (e.status === 404) { toast('There is one version now.'); await look(); if (!gone) go(home(), { replace: true }); }
      else if (e.status === 409) { const mine = page.querySelector('.tw-hand')?.value; if (await read() && mine !== undefined) byHand(mine); toast('It has just changed. Look again.', 6000); }
      else toast('Not saved. Try again.');
    }
    busy = false;
  }
  const other = () => 'Kept. The other is in the trash.';

  /** What both have. Only what stands near a fork is shown; the rest opens where you press it. */
  function same(text, first, last) {
    // As the page itself is drawn, without the title that stands above it already.
    const title = first && /^\s*# +(.+?)\s*(\n|$)/.exec(text), said = title && title[1] === name(c) ? text.slice(title[0].length) : text;
    const all = /\.(md|txt)$/i.test(c.relPath) ? blocksOf(said).map(b => () => draw(b, said, plain)) : said.split('\n').filter(p => p.trim()).map(p => () => h('p', null, p));
    const el = h('div', { class: 'tw-same sheet' }), paras = list => list.map(f => f());
    const head = first ? 0 : FEW, tail = last ? 0 : FEW;
    if (all.length <= head + tail + 1) el.append(...paras(all));
    else {
      const rest = all.slice(head, all.length - tail);
      const more = h('button', { type: 'button', class: 'tw-more', 'aria-label': 'Show what is the same', onclick: () => {
        const got = paras(rest); more.replaceWith(...got); got[0].tabIndex = -1; got[0].focus({ preventScroll: true });
      } }, '…');
      el.append(...paras(all.slice(0, head)), more, ...paras(all.slice(all.length - tail)));
    }
    return el;
  }
  function fork(x, i) {
    if (c.recordConflicts) return h('div', { class: 'tw-fork' }, [[x.mine, x.theirs], [x.theirs, x.mine]].map(([a, b]) => h('div', { class: 'tw-side', 'aria-label': none(a) ? 'Nothing here' : null, role: none(a) ? 'group' : null }, h('span', null, none(a) ? h('i', { class: 'tw-none' }) : apartIn(a, b).map(([t, is]) => (is ? h('mark', null, t) : t))))));
    const side = (name, a, b) => h('button', {
      type: 'button', class: 'tw-side', 'aria-pressed': String(!!picks[i]?.[name]),
      'aria-label': none(a) ? 'Nothing here' : null,
      onclick: e => { const p = (picks[i] ||= {}); p[name] = !p[name]; const took = picks[i][name]; e.currentTarget.setAttribute('aria-pressed', String(took)); row.classList.toggle('chosen', !!(picks[i].mine || picks[i].theirs)); page.classList.toggle('taking', picks.some(p => p && (p.mine || p.theirs))); },
    }, h('span', null, none(a) ? h('i', { class: 'tw-none' }) : apartIn(bare(a), none(b) ? null : bare(b)).map(([t, is]) => (is ? h('mark', null, t) : t))));
    const row = h('div', { class: 'tw-fork' + (picks[i]?.mine || picks[i]?.theirs ? ' chosen' : ''), role: 'group', 'aria-label': 'Where they differ' }, side('mine', x.mine, x.theirs), side('theirs', x.theirs, x.mine));
    return row;
  }

  function both() {
    let n = 0;
    left.set(id, { rev: JSON.stringify(c.rev), picks, hand: false });
    back = null;
    const kids = parts.map((x, i) => ('same' in x ? same(x.same, i === 0, i === parts.length - 1) : fork(x, n++)));
    page.classList.toggle('taking', picks.some(p => p && (p.mine || p.theirs)));
    page.replaceChildren(
      h('header', { class: 'tw-head' }, h('h1', null, name(c)), press('Keep both', () => settle({ choice: 'keep-both' }, () => (c.recordConflicts ? 'Both are kept.' : 'Both are kept, as two pages.'))), c.recordConflicts ? null : press('Put together', byHand, 'tw-go')),
      h('div', { class: 'tw-tops' },
        h('div', null, says(c.current), press('Keep this', () => settle({ choice: 'keep-current' }, other), 'tw-keep')),
        h('div', null, says(c.other), press('Keep this', () => settle({ choice: 'keep-other' }, other), 'tw-keep'))),
      h('div', { class: 'tw scroller', tabindex: '0', role: 'group', 'aria-label': 'Both versions' }, h('div', { class: 'tw-text' }, kids)));
  }
  /** One page out of both, yours to finish by hand before it is kept. */
  function byHand(words) {
    const box = h('textarea', { class: 'tw-hand', 'aria-label': name(c), spellcheck: 'true' });
    const from = id + '\n' + together(parts, picks);
    box.value = typeof words === 'string' ? words : written.get(from) ?? together(parts, picks); // the words you had written stay when the page changed under them
    const fit = () => { box.style.height = 'auto'; box.style.height = box.scrollHeight + 'px'; };
    box.addEventListener('input', () => { fit(); written.set(from, box.value); });
    if (typeof words === 'string') written.set(from, words);
    left.set(id, { rev: JSON.stringify(c.rev), picks, hand: true });
    back = () => { both(); page.querySelector('.tw-go').focus(); };
    box.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); back(); } });
    const save = () => settle({ choice: 'save-merged', mergedText: /\r\n/.test(c.current.text) ? box.value.replace(/\n/g, '\r\n') : box.value }, () => 'Kept. Both versions are in the trash.');
    page.classList.remove('taking');
    page.replaceChildren(
      h('header', { class: 'tw-head' }, h('h1', null, name(c)), press('Back to both', back), press('Keep this', save, 'main')),
      h('div', { class: 'tw scroller' }, h('div', { class: 'tw-text' }, box)));
    fit(); box.focus({ preventScroll: true }); box.setSelectionRange(0, 0);
  }
  async function read() {
    try { c = (await api('GET', '/api/sync/conflicts/' + encodeURIComponent(id))).conflict; }
    catch (e) {
      if (gone) return;
      back = null;
      page.replaceChildren(h('div', { class: 'mind-empty' }, h('h1', null, e.status === 404 ? 'There is one version now' : 'It could not be read'),
        e.status === 404 ? h('a', { class: 'mbt main big', href: '#human-memory' }, 'Notes') : press('Try again', read, 'main big')));
      return false;
    }
    if (gone) return false;
    parts = c.recordConflicts ? c.recordConflicts.map(r => ({ mine: wordsOf(r.current), theirs: wordsOf(r.other) })) : forks(c.diff); picks = [];
    const was = left.get(id);
    if (was && was.rev === JSON.stringify(c.rev)) picks = was.picks;
    if (was?.hand && was.rev === JSON.stringify(c.rev)) byHand(); else both();
    return true;
  }
  read();
  ctx.onKey(['Escape'], () => (back ? back() : ctx.back()));
  return { focus: () => page.querySelector('button, a')?.focus(), destroy: () => { gone = true; } };
}

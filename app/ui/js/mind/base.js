/* A base among your notes: the notes it asks for as a table, a list or cards. It only reads. */
import { h } from '../dom.js';
import { columnOf, isDay, isFile, isLink, leftOut, sameNote, shownBy, Unknown, wordsOf, yamlOf } from './base-read.js';
import { ask, toNote } from './folders.js';
import { inline } from './markdown.js';

const PICTURE = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i,
  dayAs = d => new Date(d.ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', ...(d.time ? { hour: '2-digit', minute: '2-digit' } : {}) });
export const MANY = 100,
  NAMES = { name: 'Name', basename: 'Name', path: 'Path', folder: 'Folder', ext: 'Kind', size: 'Size', mtime: 'Changed', ctime: 'Made', tags: 'Tags', links: 'Links', backlinks: 'Linked from', embeds: 'Shows', aliases: 'Also called', link: 'Name', inlinks: 'Linked from', outlinks: 'Links', mday: 'Changed', cday: 'Made', day: 'Day', etags: 'Tags', tasks: 'To do' };

export const cannot = what => h('p', { class: 'md-embed-lost' }, 'This cannot be worked out here: ', h('code', null, what));

/** In a base a picture is shown; anything else is a link, or a base could show itself in itself without end. */
export const plainly = around => ({ ...around, embed: (to, words) => { const [path, ...more] = to.split('|'); return PICTURE.test(path) ? around.embed(to, words) : around.link(path, [words || more.pop() || path]); } });
/** How a value is put on the page. own: whether what stands under this name is the note itself. */
export const showing = (rows, ctx, own = () => false) => function shown(v, id = '') {
  if (v == null || v === '') return '';
  if (Array.isArray(v)) return v.flatMap((x, i) => [i && !/tags$/.test(id) ? ', ' : i ? ' ' : null, shown(x, id)]);
  if (/(^|\.)tags$/.test(id) && typeof v === 'string') return ctx.tag(v.replace(/^#/, ''));
  if (isFile(v)) return h('a', { class: own(id) ? 'wl md-base-own' : 'wl', href: toNote(v.row.path) }, wordsOf(v));
  if (isLink(v)) {
    const row = rows.find(r => sameNote(r.path, v.to));
    return row ? h('a', { class: 'wl', href: toNote(row.path) }, wordsOf(v)) : wordsOf(v);
  }
  if (isDay(v)) return h('span', { class: 'md-base-day' }, dayAs(v));
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  return typeof v === 'string' ? inline(v, ctx) : wordsOf(v);
};

/** text: what the base says. view: the name of the one view to show, or null. self: the note it stands in.
    ctx: as in markdown.js. → an element that fills itself, and reads again with .again() */
export function base(text, { view = null, self = null, ctx: around }) {
  const ctx = plainly(around);
  const el = h('div', { class: 'md-base' });
  let at = 0, // the view you look at
    turn = 0;
  /** now: what the base says by now, if it has changed. */
  el.again = async now => {
    if (now !== undefined) text = now;
    const mine = ++turn;
    let all, rows;
    try {
      all = yamlOf(text) || {};
      if (typeof all !== 'object' || Array.isArray(all)) throw new Unknown(text.trim().split('\n')[0]);
      rows = (await ask('/api/notes/rows', /ctime/.test(text) ? { made: 1 } : {})).rows;
    } catch (e) {
      if (mine === turn) el.replaceChildren(e instanceof Unknown ? cannot(e.message) : h('p', { class: 'md-embed-lost' }, 'Your notes could not be read.'));
      return;
    }
    if (mine !== turn) return;
    const views = (Array.isArray(all.views) ? all.views : []).filter(v => v && typeof v === 'object');
    if (!views.length) views.push({ type: 'table' });
    const one = view && views.find(v => String(v.name).toLowerCase() === view.toLowerCase()),
      nameOf = v => String(v.name || { cards: 'Cards', list: 'List' }[v.type] || 'Table'),
      body = h('div', { class: 'md-base-body' }),
      tabs = !one && views.length > 1 ? h('div', { class: 'md-base-views', role: 'group', 'aria-label': 'Views' }, views.map((v, i) => h('button', { type: 'button', 'aria-pressed': 'false', onclick: () => show(i) }, nameOf(v)))) : null;
    const show = i => {
      at = i;
      if (tabs) [...tabs.children].forEach((x, k) => x.setAttribute('aria-pressed', String(k === i)));
      body.replaceChildren(...drawn(all, one || views[i], rows, self, ctx));
    };
    el.replaceChildren(...[view && !one ? h('p', { class: 'md-embed-lost' }, 'No view is called ', h('code', null, view)) : null, tabs, body].filter(Boolean));
    show(Math.min(at, views.length - 1));
  };
  el.again();
  return el;
}

function drawn(all, view, rows, self, ctx) {
  let got;
  try {
    got = shownBy(all, view, rows, self);
  } catch (e) {
    return [cannot(e instanceof Unknown ? e.message : String(view.name || view.type || 'filters'))];
  }
  const kind = ['cards', 'list'].includes(view.type) ? view.type : 'table',
    order = (Array.isArray(view.order) ? view.order : []).map(String),
    ids = order.length ? order : ['file.name'],
    own = id => /^file\.(base)?name$/.test(id),
    lost = new Map(), // column → what could not be worked out in it
    value = (id, row) => {
      try {
        return columnOf(id, got.here(row));
      } catch (e) {
        lost.set(id, e instanceof Unknown ? e.message : id);
        return null;
      }
    };
  const called = id => {
    const [, of, name] = /^(file|note|formula)\.(.+)$/s.exec(id) || [null, 'note', id],
      own = all.properties?.[id]?.displayName ?? (of === 'note' ? all.properties?.[name]?.displayName ?? all.properties?.['note.' + name]?.displayName : null);
    return String(own || (of === 'file' && NAMES[name]) || name);
  };
  const noteAt = to => rows.find(r => sameNote(r.path, to));
  let away = false; // a picture that is not here
  const shown = showing(rows, ctx, own);
  const table = part => {
    const cells = part.map(r => ids.map(id => value(id, r))),
      num = ids.map((_, i) => cells.some(c => typeof c[i] === 'number') && cells.every(c => c[i] == null || c[i] === '' || typeof c[i] === 'number'));
    const row = c => h('tr', null, c.map((v, i) => h('td', { class: num[i] ? 'num' : own(ids[i]) ? 'own' : null }, shown(v, ids[i]))));
    const body = h('tbody', null, cells.slice(0, MANY).map(row));
    return [sideways(h('div', { class: 'md-table' }, h('table', null, h('thead', null, h('tr', null, ids.map((id, i) => h('th', { class: num[i] ? 'num' : own(id) ? 'own' : null }, called(id))))), body)), String(view.name || 'Table')), rest(cells.slice(MANY), more => body.append(...more.map(row)))];
  };
  const list = part => {
    const item = r => {
        const said = ids.map(id => [id, value(id, r)]).filter(([, v]) => v != null && v !== '' && !(Array.isArray(v) && !v.length));
        return h('li', null, h('span', null, said.flatMap(([id, v], i) => [i ? ' · ' : null, shown(v, id)])));
      },
      el = h('ul', null, part.slice(0, MANY).map(item));
    return [el, rest(part.slice(MANY), more => el.append(...more.map(item)))];
  };
  const cards = part => {
    const [name, ...others] = ids;
    const card = r => {
        const cover = view.image && value(String(view.image), r),
          all = [cover].flat().map(v => (isLink(v) ? v.to : isFile(v) ? v.row.path : typeof v === 'string' ? v : '')),
          to = all.find(p => PICTURE.test(p) && !/^\w+:/.test(p));
        if (!to && all.some(p => /^(https?|data):/i.test(p))) away = true;
        return h(
          'div',
          { class: 'md-base-card' },
          to ? h('div', { class: 'md-base-pic' }, ctx.embed(noteAt(to)?.path || to, '')) : null,
          h('p', { class: 'md-base-name' }, shown(value(name, r), name)),
          others.map(id => [id, value(id, r)]).filter(([, v]) => v != null && v !== '' && !(Array.isArray(v) && !v.length)).map(([id, v]) => h('p', null, h('i', null, called(id)), ' ', shown(v, id))),
        );
      },
      el = h('div', { class: 'md-base-cards' }, part.slice(0, MANY).map(card));
    return [stacked(el), rest(part.slice(MANY), more => (el.append(...more.map(card)), stacked(el)))];
  };
  const out = got.groups.flatMap(g => [got.groups.length > 1 || g.value != null ? h('p', { class: 'md-base-group' }, g.value == null || g.value === '' ? '–' : shown(g.value, '')) : null, ...{ table, list, cards }[kind](g.rows)]);
  if (!got.rows.length) out.splice(0, out.length, h('p', { class: 'md-embed-lost' }, 'Nothing here.'));
  if (!['table', 'cards', 'list', undefined, null].includes(view.type)) out.unshift(cannot(String(view.type)));
  for (const what of leftOut(all, view)) out.push(cannot(what));
  if (away) out.push(h('p', { class: 'md-embed-lost' }, 'Pictures from the web are not shown.'));
  for (const [id, what] of lost) out.push(h('p', { class: 'md-embed-lost' }, called(id), ' cannot be worked out here: ', h('code', null, what)));
  return out.filter(Boolean);
}
/** A table wider than the page moves sideways by itself, and the names stay. */
export function sideways(el, name) {
  new ResizeObserver(() => {
    const wide = el.scrollWidth > el.clientWidth + 1;
    el.classList.toggle('wide', wide);
    for (const [k, v] of [['tabindex', '0'], ['role', 'region'], ['aria-label', name]]) wide ? el.setAttribute(k, v) : el.removeAttribute(k);
  }).observe(el);
  return el;
}
/** Cards of which some have a picture: each as high as it is, and the next one under the shortest. */
const ROW = 4;
const heights = new ResizeObserver(all => {
  for (const { target: card } of all) {
    const gap = parseFloat(getComputedStyle(card.parentElement || card).columnGap) || 0;
    if (card.isConnected) card.style.gridRowEnd = 'span ' + Math.ceil((card.offsetHeight + gap) / ROW);
  }
});
function stacked(el) {
  if (!el.querySelector('.md-base-pic')) return el;
  el.classList.add('stacked');
  for (const x of el.children) heights.observe(x);
  return el;
}
export const rest = (more, put) => more.length > 0 && h('button', { type: 'button', class: 'md-more', onclick: e => (put(more), e.currentTarget.remove()) }, `${more.length} more`);

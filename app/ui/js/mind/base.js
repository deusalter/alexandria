/* A base among your notes: the notes it asks for as a table, a list or cards. It only reads. */
import { h } from '../dom.js';
import { columnOf, isDay, isFile, isLink, sameNote, shownBy, Unknown, wordsOf, yamlOf } from './base-read.js';
import { ask, toNote } from './folders.js';
import { inline } from './markdown.js';

const PICTURE = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i,
  MANY = 100,
  NAMES = { name: 'Name', basename: 'Name', path: 'Path', folder: 'Folder', ext: 'Kind', size: 'Size', mtime: 'Changed', ctime: 'Made', tags: 'Tags', links: 'Links', backlinks: 'Linked from', embeds: 'Shows', aliases: 'Also called' };

const cannot = what => h('p', { class: 'md-embed-lost' }, 'This cannot be worked out here: ', h('code', null, what));
const dayAs = d => new Date(d.ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', ...(d.time ? { hour: '2-digit', minute: '2-digit' } : {}) });

/** text: what the base says. view: the name of the one view to show, or null. self: the note it stands in.
    ctx: as in markdown.js. → an element that fills itself, and reads again with .again() */
export function base(text, { view = null, self = null, ctx }) {
  const el = h('div', { class: 'md-base' });
  let at = 0, // the view you look at
    turn = 0;
  el.again = async () => {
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
    el.replaceChildren(...[tabs, body].filter(Boolean));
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
    if (e instanceof Unknown) return [cannot(e.message)];
    throw e;
  }
  const kind = ['cards', 'list'].includes(view.type) ? view.type : 'table',
    order = (Array.isArray(view.order) ? view.order : []).map(String),
    ids = order.length ? order : ['file.name'],
    lost = new Map(), // column → what could not be worked out in it
    value = (id, row) => {
      try {
        return columnOf(id, got.here(row));
      } catch (e) {
        if (!(e instanceof Unknown)) throw e;
        lost.set(id, e.message);
        return null;
      }
    };
  const called = id => {
    const [, of, name] = /^(file|note|formula)\.(.+)$/s.exec(id) || [null, 'note', id],
      own = all.properties?.[id]?.displayName ?? (of === 'note' ? all.properties?.[name]?.displayName ?? all.properties?.['note.' + name]?.displayName : null);
    return String(own || (of === 'file' && NAMES[name]) || name);
  };
  const noteAt = to => rows.find(r => sameNote(r.path, to));
  const shown = (v, id) => {
    if (v == null || v === '') return '';
    if (Array.isArray(v)) return v.flatMap((x, i) => [i && !/tags$/.test(id) ? ', ' : i ? ' ' : null, shown(x, id)]);
    if (/(^|\.)tags$/.test(id) && typeof v === 'string') return ctx.tag(v.replace(/^#/, ''));
    if (isFile(v)) return h('a', { class: 'wl', href: toNote(v.row.path) }, wordsOf(v));
    if (isLink(v)) {
      const row = noteAt(v.to);
      return row ? h('a', { class: 'wl', href: toNote(row.path) }, wordsOf(v)) : wordsOf(v);
    }
    if (isDay(v)) return h('span', { class: 'md-base-day' }, dayAs(v));
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    return typeof v === 'string' ? inline(v, ctx) : wordsOf(v);
  };
  const table = part => {
    const cells = part.map(r => ids.map(id => value(id, r))),
      num = ids.map((_, i) => cells.some(c => typeof c[i] === 'number') && cells.every(c => c[i] == null || c[i] === '' || typeof c[i] === 'number'));
    const row = c => h('tr', null, c.map((v, i) => h('td', { class: num[i] ? 'num' : null }, shown(v, ids[i]))));
    const body = h('tbody', null, cells.slice(0, MANY).map(row));
    return [h('div', { class: 'md-table' }, h('table', null, h('thead', null, h('tr', null, ids.map((id, i) => h('th', { class: num[i] ? 'num' : null }, called(id))))), body)), rest(cells.slice(MANY), more => body.append(...more.map(row)))];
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
          to = [cover].flat().map(v => (isLink(v) ? v.to : isFile(v) ? v.row.path : typeof v === 'string' ? v : '')).find(p => PICTURE.test(p) && !/^\w+:/.test(p));
        return h(
          'div',
          { class: 'md-base-card' },
          to ? h('div', { class: 'md-base-pic' }, ctx.embed(noteAt(to)?.path || to, '')) : null,
          h('p', { class: 'md-base-name' }, shown(value(name, r), name)),
          others.map(id => [id, value(id, r)]).filter(([, v]) => v != null && v !== '' && !(Array.isArray(v) && !v.length)).map(([id, v]) => h('p', null, h('i', null, called(id)), ' ', shown(v, id))),
        );
      },
      el = h('div', { class: 'md-base-cards' }, part.slice(0, MANY).map(card));
    return [el, rest(part.slice(MANY), more => el.append(...more.map(card)))];
  };
  const out = got.groups.flatMap(g => [got.groups.length > 1 || g.value != null ? h('p', { class: 'md-base-group' }, g.value == null || g.value === '' ? '–' : shown(g.value, '')) : null, ...{ table, list, cards }[kind](g.rows)]);
  if (!got.rows.length) out.splice(0, out.length, h('p', { class: 'md-embed-lost' }, 'Nothing here.'));
  if (!['table', 'cards', 'list', undefined, null].includes(view.type)) out.unshift(cannot(String(view.type)));
  for (const [id, what] of lost) out.push(h('p', { class: 'md-embed-lost' }, called(id), ' cannot be worked out here: ', h('code', null, what)));
  return out.filter(Boolean);
}
const rest = (more, put) => more.length > 0 && h('button', { type: 'button', class: 'md-more', onclick: e => (put(more), e.currentTarget.remove()) }, `${more.length} more`);

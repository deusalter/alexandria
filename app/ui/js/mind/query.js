/* What a note asks of your others in the words of Dataview, answered: a table, a list, or what is to be done. It only reads. */
import { h } from '../dom.js';
import { cannot, MANY, NAMES, plainly, rest, showing, sideways } from './base.js';
import { isFile, isLink, Unknown } from './base-read.js';
import { ask } from './folders.js';
import { inline } from './markdown.js';
import { answered, readQuery } from './query-read.js';

const lost = words => h('p', { class: 'md-embed-lost' }, words);

/** text: what stands between the fences. self: the note it stands in, by its path. ctx: as in markdown.js.
    → an element that fills itself, and asks again with .again() */
export function dataview(text, { self = null, ctx: around }) {
  const ctx = plainly(around),
    el = h('div', { class: 'md-base' });
  let turn = 0;
  el.again = async () => {
    const mine = ++turn;
    let now;
    try {
      const asked = readQuery(text),
        { rows } = await ask('/api/notes/rows', { said: 1, ...(/\bc(time|day)\b/.test(text) ? { made: 1 } : {}) });
      now = drawn(answered(asked, rows, self), rows, ctx);
    } catch (e) {
      // What cannot be worked out stays as it was written, and what is not known is named.
      now = [h('pre', { 'data-lang': 'dataview' }, h('code', null, text)), e instanceof Unknown ? cannot(e.message) : lost('Your notes could not be read.')];
    }
    if (mine === turn) el.replaceChildren(...now.filter(Boolean));
  };
  el.again();
  return el;
}

function drawn(got, rows, ctx) {
  if (!(got.groups || got.rows).length) return [lost('Nothing here.')];
  const shown = showing(rows, ctx, id => id === 'own'),
    leads = v => isFile(v) || isLink(v),
    // Notes beside each other are hard to tell apart: each stands on a line of its own.
    many = (v, id) => (Array.isArray(v) && v.length > 1 && v.every(leads) ? h('ul', { class: 'md-base-lines' }, v.map(x => h('li', null, shown(x)))) : shown(v, id)),
    upTo = (all, el, one) => (el.append(...all.slice(0, MANY).map(one)), [el, rest(all.slice(MANY), more => el.append(...more.map(one)))]);
  if (got.kind === 'list') {
    return upTo(got.rows, h('ul'), ([of, value]) => {
      const under = Array.isArray(value) && (of !== null || value.length > 1),
        has = value !== null && value !== '' && !(Array.isArray(value) && !value.length);
      return h('li', null, h('span', null, of === null ? null : shown(of, 'own'), of !== null && has && !under ? ' · ' : null, under ? null : shown(value)), under && has ? h('ul', null, value.map(x => h('li', null, h('span', null, shown(x))))) : null);
    });
  }
  if (got.kind === 'task')
    return got.groups.flatMap(({ of, tasks }) => [
      h('p', { class: 'md-base-group' }, of === null || of === '' ? '–' : shown(of, 'own')),
      ...upTo(tasks, h('ul'), t =>
        h(
          'li',
          { class: 'md-task' + (t.done ? ' done' : '') + (t.mark === '-' ? ' cancelled' : ''), 'data-task': t.mark },
          h('button', { type: 'button', class: 'md-box', role: 'checkbox', 'aria-checked': String(t.done), 'aria-label': t.text, 'data-task': t.mark, disabled: true }),
          h('span', null, inline(t.text, ctx)),
        ),
      ),
    ]);
  const own = i => got.own && !i,
    nameOf = ({ name, as }) => (!as && /^file\.\w+$/.test(name) && NAMES[name.slice(5)]) || name,
    id = i => (own(i) ? 'own' : /tags$/i.test(got.heads[i].name) ? 'tags' : ''),
    num = got.heads.map((_, i) => got.rows.some(r => typeof r[i] === 'number') && got.rows.every(r => r[i] == null || typeof r[i] === 'number')),
    kind = i => (num[i] ? 'num' : own(i) ? 'own' : null),
    body = h('tbody'),
    [, more] = upTo(got.rows, body, r => h('tr', null, r.map((v, i) => h('td', { class: kind(i) }, many(v, id(i))))));
  return [sideways(h('div', { class: 'md-table' }, h('table', null, h('thead', null, h('tr', null, got.heads.map((x, i) => h('th', { class: kind(i) }, nameOf(x))))), body)), 'Table'), more];
}

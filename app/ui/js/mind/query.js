/* What a note asks of your others in the words of Dataview or of Tasks, answered: a table, a list, or what is to be done. */
import { h } from '../dom.js';
import { cannot, MANY, NAMES, plainly, rest, showing, sideways } from './base.js';
import { isFile, isLink, Unknown } from './base-read.js';
import { ask, stem, toNote } from './folders.js';
import { inline } from './markdown.js';
import { answered, readQuery } from './query-read.js';
import { readTasks, tasksIn, theTasks } from './tasks-read.js';
import { tickQueryTask } from './task-tick.js';
import { A } from '../archive.js';
import { isYours, toDay } from './daybook.js';
import { longDate } from './dates.js';

const lost = words => h('p', { class: 'md-embed-lost' }, words);

/** text: what stands between the fences. self: the note it stands in, by its path. ctx: as in markdown.js.
    → an element that fills itself, and asks again with .again() */
export const dataview = (text, how) => answers('dataview', text, how, async (ctx, self, redraw) => {
  const asked = readQuery(text),
    { rows } = await ask('/api/notes/rows', { said: 1, ...(/\bc(time|day)\b/.test(text) ? { made: 1 } : {}) });
  return drawn(answered(asked, rows, self), rows, ctx, redraw);
});
/** The same for what is asked in the words of Tasks. Your days are asked too: most of what is to be done stands there. */
export const tasks = (text, how) => answers('tasks', text, how, async (ctx, _self, redraw) => {
  const asked = readTasks(text),
    { rows } = await ask('/api/notes/rows', { said: 1 }),
    days = A.memories.filter(isYours).map(m => ({ id: m.id, path: m.date + '.md', name: longDate(m.date), href: toDay(m), tasks: tasksIn((m.text || []).join('\n\n')) })),
    { groups, total } = theTasks(asked, [...rows.filter(r => /\.md$/i.test(r.path)), ...days]);
  if (!total) return [lost('Nothing here.')];
  return groups.flatMap(({ name, tasks: some }) => [name == null ? null : h('p', { class: 'md-base-group' }, name), ...upTo(some, h('ul'), t => taskOf(t, ctx, { from: h('a', { class: 'wl md-from', href: t.row.href || toNote(t.row.path) }, t.row.name || stem(t.row.path)), redraw }))]);
});
function answers(lang, text, { self = null, ctx: around }, work) {
  const ctx = plainly(around),
    el = h('div', { class: 'md-base' });
  let turn = 0;
  el.again = async () => {
    const mine = ++turn;
    const activeBox = document.activeElement?.matches?.('.md-box') && el.contains(document.activeElement) ? document.activeElement : null;
    const focusKey = activeBox?.dataset?.taskKey || null;
    const focusIdx = activeBox ? [...el.querySelectorAll('.md-box')].indexOf(activeBox) : -1;
    let now;
    try {
      now = await work(ctx, self, () => el.again());
    } catch (e) {
      // What cannot be worked out stays as it was written, and what is not known is named.
      now = [h('pre', { 'data-lang': lang }, h('code', null, text)), e instanceof Unknown ? cannot(e.message) : lost('Your notes could not be read.')];
    }
    if (mine !== turn) return;
    el.replaceChildren(...now.filter(Boolean));
    if (focusKey || focusIdx >= 0) {
      const boxes = [...el.querySelectorAll('.md-box:not(:disabled)')];
      const next = (focusKey && boxes.find(b => b.dataset.taskKey === focusKey)) || boxes[Math.min(focusIdx, boxes.length - 1)] || null;
      next?.focus({ preventScroll: true });
    }
  };
  el.again();
  return el;
}

/** The first of them, and the rest at a press. */
const upTo = (all, el, one) => (el.append(...all.slice(0, MANY).map(one)), [el, rest(all.slice(MANY), more => el.append(...more.map(one)))]);
const taskOf = (t, ctx, { from = null, redraw = null } = {}) => {
  const readOnly = Boolean(ctx?.readOnly);
  const key = `${t.row?.id || t.row?.path || ''}\n${t.line || 0}\n${t.text}`;
  const btn = h('button', {
    type: 'button',
    class: 'md-box',
    role: 'checkbox',
    'aria-checked': String(t.done),
    'aria-label': t.text,
    'data-task': t.mark,
    'data-task-key': key,
    ...(readOnly ? { disabled: true } : {}),
  });
  const li = h(
    'li',
    { class: 'md-task' + (t.done ? ' done' : '') + (t.mark === '-' ? ' cancelled' : ''), 'data-task': t.mark },
    btn,
    h('span', null, inline(t.text, ctx), from ? [' ', from] : null),
  );
  if (!readOnly) {
    btn.addEventListener('click', async e => {
      e.preventDefault();
      e.stopPropagation();
      if (btn.dataset.busy) return;
      btn.dataset.busy = '1';
      const prevDone = Boolean(t.done), prevMark = t.mark;
      const nextDone = !prevDone, nextMark = nextDone ? 'x' : ' ';
      li.classList.toggle('done', nextDone);
      li.classList.toggle('cancelled', nextMark === '-');
      li.dataset.task = nextMark;
      btn.dataset.task = nextMark;
      btn.setAttribute('aria-checked', String(nextDone));
      try {
        const res = await tickQueryTask(t, { onRedraw: redraw });
        if (res?.ok) {
          t.done = nextDone;
          t.mark = nextMark;
          if (res.line) t.line = res.line;
        } else {
          li.classList.toggle('done', prevDone);
          li.classList.toggle('cancelled', prevMark === '-');
          li.dataset.task = prevMark;
          btn.dataset.task = prevMark;
          btn.setAttribute('aria-checked', String(prevDone));
        }
      } finally {
        delete btn.dataset.busy;
      }
    });
  }
  return li;
};
function drawn(got, rows, ctx, redraw) {
  if (!(got.groups || got.rows).length) return [lost('Nothing here.')];
  const shown = showing(rows, ctx, id => id === 'own'),
    leads = v => isFile(v) || isLink(v),
    // Notes beside each other are hard to tell apart: each stands on a line of its own.
    many = (v, id) => (Array.isArray(v) && v.length > 1 && v.every(leads) ? h('ul', { class: 'md-base-lines' }, v.map(x => h('li', null, shown(x)))) : shown(v, id));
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
      ...upTo(tasks, h('ul'), t => taskOf(t, ctx, { redraw })),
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

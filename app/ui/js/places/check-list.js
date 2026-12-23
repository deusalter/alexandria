/* What the archive's check found that needs you, at the head of Settings, Archive: the file, what is wrong, and one
   thing to do. Nothing at all when there is nothing. Many of one kind stand as one line until you open it. */
import { api, date } from '../archive.js';
import { on } from '../bus.js';
import { h } from '../dom.js';
import { toast } from '../pieces.js';

const MANY = 3;

// A day in a name, or a name that is only a day, is written as dates are written everywhere here.
const called = it => (it.day ? `${it.name}, ${date(it.day)}` : /^\d{4}-\d{2}-\d{2}$/.test(it.name) ? date(it.name) : it.name);

export function checkList(host) {
  const list = h('div', { class: 'set-lines set-wrong', hidden: true });
  host.prepend(list);
  const open = new Set();
  let items = [], dead = false, busy = false;

  const read = () => api('GET', '/api/archive/check').then(x => draw(x.items), e => console.error(e));

  // By keyboard, you are put on Undo, and after it back in the list.
  const toUndo = () => document.querySelector('#toast button')?.focus();

  async function send(body, button, keys = false) {
    if (busy) return;
    busy = true;
    if (button) button.disabled = true;
    try {
      const done = await api('POST', '/api/archive/check/resolve', body);
      draw(done.items);
      toast(done.done, 8000, done.undo ? { label: 'Undo', run: () => send({ undo: done.undo }, null, keys) } : null);
      if (keys && done.undo) toUndo();
      else if (keys) list.querySelector('.word')?.focus({ preventScroll: true });
    } catch (e) {
      if (button) button.disabled = false;
      if (e.status === 409 && e.data?.items) { draw(e.data.items); toast('It has just changed. Look again.', 6000); }
      else toast(e.status === 507 ? e.message : 'Not done. Try again.', 8000);
      if (keys) list.querySelector('.word')?.focus({ preventScroll: true });
    }
    busy = false;
  }

  const action = it => (it.fix.href
    ? h('a', { class: 'word', href: it.fix.href }, it.fix.label)
    : h('button', { type: 'button', class: 'word', onclick: e => send({ id: it.id }, e.currentTarget, e.detail === 0) }, it.fix.label));

  // What may have been taken away on purpose can be left so.
  const leave = group => (group.every(it => it.leave)
    ? h('button', { type: 'button', class: 'word', onclick: e => send({ ids: group.map(it => it.id), leave: true }, e.currentTarget, e.detail === 0) }, group.length === 1 ? group[0].leave : 'Leave them')
    : null);

  // A long title takes two lines at most; the whole of it is in its tooltip.
  const name = (tag, props, text) => h(tag, { title: text, ...props }, h('span', { class: 'set-two' }, text));

  const line = (named, problem, where, what, title) => h('div', { class: 'set-line' }, named,
    h('div', { class: 'set-what' }, h('div', { class: 'set-wrong-said', title }, problem ? h('span', null, problem) : null, where ? h('span', { class: 'set-path set-soft' }, where) : null), what));

  // Under a heading that says what is wrong, it is not said again.
  const row = (it, said = true) => line(
    it.href && it.code !== 'alone' ? name('a', { class: 'set-name word', href: it.href }, called(it)) : name('span', { class: 'set-name' }, called(it)),
    [said || it.code === 'book' ? it.problem : null, it.lost].filter(Boolean).join(' ') || null, it.code === 'restore' ? null : it.target || it.file, it.leave ? h('div', { class: 'set-wrong-acts' }, action(it), leave([it])) : action(it), it.detail || null);

  const all = group => (group.every(it => ['bring', 'restore', 'book', 'letters'].includes(it.fix.kind))
    ? h('button', { type: 'button', class: 'word', onclick: e => send({ ids: group.map(it => it.id) }, e.currentTarget, e.detail === 0) }, group.every(it => it.fix.mend || it.fix.kind === 'letters') ? 'Mend all' : 'Bring all back')
    : null);

  function rows() {
    const kinds = new Map();
    for (const it of items) kinds.set(it.head || it.code, [...(kinds.get(it.head || it.code) || []), it]);
    const headed = [...kinds.values()].some(group => group.length > 1);
    return [...kinds].flatMap(([kind, group]) => {
      const head = headed && group[0].head ? [h('h2', null, group[0].head)] : [];
      if (group.length <= MANY) return [...head, ...group.map(it => row(it, !head.length))];
      const shown = open.has(kind);
      const more = h('button', { type: 'button', class: 'word', 'aria-expanded': String(shown), onclick: () => { if (!open.delete(kind)) open.add(kind); draw(items); } }, shown ? 'Fold away' : 'Show');
      return [...head, line(h('span', { class: 'set-name' }, `${group.length.toLocaleString()} ${group[0].code === 'book' ? 'books' : 'files'}`), null, null, h('div', { class: 'set-wrong-acts' }, all(group), leave(group), more)), ...(shown ? group.map(it => row(it, false)) : [])];
    });
  }

  function draw(next) {
    if (dead) return;
    const held = list.contains(document.activeElement) ? [...list.querySelectorAll('.word')].indexOf(document.activeElement) : -1;
    items = next;
    list.hidden = !items.length;
    list.replaceChildren(...rows());
    if (held >= 0) [...list.querySelectorAll('.word')][held]?.focus({ preventScroll: true });
  }

  read();
  const off = on('check', read);
  return () => { dead = true; off(); };
}

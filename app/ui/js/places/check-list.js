/* What the archive's check found that needs you, at the head of Settings, Archive: the file, what is wrong, and one
   thing to do. Nothing at all when there is nothing. Many of one kind stand as one line until you open it. */
import { api } from '../archive.js';
import { on } from '../bus.js';
import { h } from '../dom.js';
import { toast } from '../pieces.js';

const MANY = 3;

export function checkList(host) {
  const list = h('div', { class: 'set-lines set-wrong', hidden: true });
  host.prepend(list);
  const open = new Set();
  let items = [], dead = false, busy = false;

  const read = () => api('GET', '/api/archive/check').then(x => draw(x.items), e => console.error(e));

  async function send(body, button) {
    if (busy) return;
    busy = true;
    if (button) button.disabled = true;
    try {
      const done = await api('POST', '/api/archive/check/resolve', body);
      draw(done.items);
      toast(done.done, 8000, done.undo ? { label: 'Undo', run: () => send({ undo: done.undo }) } : null);
    } catch (e) {
      if (button) button.disabled = false;
      if (e.status === 409) { draw(e.data.items); toast('It has just changed. Look again.', 6000); }
      else toast('Not done. Try again.');
    }
    busy = false;
  }

  const action = it => (it.fix.href
    ? h('a', { class: 'word', href: it.fix.href }, it.fix.label)
    : h('button', { type: 'button', class: 'word', onclick: e => send({ id: it.id }, e.currentTarget) }, it.fix.label));

  const line = (name, problem, where, what, title) => h('div', { class: 'set-line' }, name,
    h('div', { class: 'set-what' }, h('div', { class: 'set-wrong-said', title }, h('span', null, problem), where ? h('span', { class: 'set-path set-soft' }, where) : null), what));

  const row = it => line(
    it.href && it.code !== 'alone' ? h('a', { class: 'set-name word', href: it.href }, it.name) : h('span', { class: 'set-name' }, it.name),
    it.problem, it.code === 'restore' ? null : it.target || it.file, action(it), it.detail || null);

  function rows() {
    const kinds = new Map();
    for (const it of items) kinds.set(it.code, [...(kinds.get(it.code) || []), it]);
    return [...kinds].flatMap(([code, group]) => {
      if (group.length <= MANY) return group.map(row);
      const shown = open.has(code);
      const more = h('button', { type: 'button', class: 'word', 'aria-expanded': String(shown), 'data-code': code, onclick: () => { if (!open.delete(code)) open.add(code); draw(items); } }, shown ? 'Fold away' : 'Show');
      return [line(h('span', { class: 'set-name' }, `${group.length.toLocaleString()} files`), group[0].problem, null, more), ...(shown ? group.map(row) : [])];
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

/* Your templates, from the pages that use them: the names that lie under an empty page, and "Use as a template".
   The list of them and their own writing page are mind/template-page.js. */
import { api } from '../archive.js';
import { h } from '../dom.js';
import { toast } from '../pieces.js';
import { go, redraw } from '../router.js';
import { store } from '../store.js';

export const TEMPLATES = '#human-memory/templates';
export const toTemplate = id => `${TEMPLATES}/${id.split('/').map(encodeURIComponent).join('/')}`;
export const KINDS = [['note', 'Notes', 'Every note'], ['day', 'Days', 'Every day'], ['book', 'Books', null], ['chapter', 'Chapters', 'Every chapter']];
const USED = 'templates.used'; // id → when you last used it
const file = id => '/api/templates/file?id=' + encodeURIComponent(id);

/** The names of the templates of a kind, lying under an empty page.
    empty()       nothing is written there
    vars()        what {{title}}, {{date}} and the rest stand for on this page
    give(text, at, own) writes it in, the cursor at `at`; own when nobody pressed for it
    back()        returns to the page
    drawn()       the names have arrived, for a page that has to be measured again
    start         a page that has just been made: the one that starts every such page is written in by itself */
export function offer(kind, { empty, vars = () => ({}), give, back, drawn, start = false }) {
  const el = h('nav', { class: 'tp-names', 'aria-label': 'Templates', hidden: true });
  let some = false,
    every = null; // the one that starts every such page
  const sync = () => (el.hidden = !some || !empty());
  const take = async (t, own) => {
    try {
      const r = await api('POST', '/api/templates/render', { id: t.id, vars: vars() });
      if (!own) store.set(USED, { ...store.get(USED, {}), [t.id]: Date.now() });
      if (el.isConnected && empty()) give(r.text, r.cursorOffset ?? r.text.length, own);
      sync();
    } catch (e) {
      toast('That template could not be read.');
    }
  };
  el.addEventListener('mousedown', e => e.preventDefault()); // the page keeps the cursor
  el.addEventListener('keydown', e => {
    const rows = [...el.children], at = rows.indexOf(document.activeElement);
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'ArrowDown') rows[Math.min(at + 1, rows.length - 1)].focus();
    else if (e.key === 'ArrowUp' && at > 0) rows[at - 1].focus();
    else if (e.key === 'ArrowUp' || e.key === 'Escape') back();
    else return void (e.key === 'Enter' && e.stopPropagation());
    e.preventDefault();
    e.stopPropagation();
  });
  api('GET', '/api/templates?kind=' + kind).then(({ templates }) => {
    const when = store.get(USED, {});
    const all = templates.sort((a, b) => (when[b.id] || 0) - (when[a.id] || 0) || a.name.localeCompare(b.name));
    some = all.length > 0;
    el.replaceChildren(
      ...all.slice(0, 5).map(t => h('button', { type: 'button', onclick: () => take(t) }, t.name)),
      ...(all.length > 5 ? [h('a', { href: TEMPLATES }, 'All templates')] : []),
    );
    sync();
    drawn?.();
    every = all.find(t => t.isDefault) || null;
    if (start) fill();
  }, () => {});
  /** Writes in the one that starts every such page, when there is one. */
  const fill = () => every && empty() && take(every, true);
  /** Down from the empty page: to the first name, when there are names. */
  return Object.assign(el, { sync, fill, first: () => !el.hidden && (el.firstChild.focus(), true) });
}

/** Ctrl+Z in a plain field takes back what a template wrote into it, while nothing has been written on it. */
export function takesBack(box, given) {
  box.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z' || !box.value || box.value !== given()) return;
    e.preventDefault();
    box.value = '';
    box.dispatchEvent(new Event('input'));
  });
}

async function create(body) {
  for (let k = 1; ; k++)
    try {
      return (await api('POST', '/api/templates', { ...body, name: body.name || (k > 1 ? `Untitled ${k}` : 'Untitled') })).template;
    } catch (e) {
      if (body.name || e.status !== 409 || k > 50) throw e;
    }
}

/** A copy of this page becomes a template. A page with no name of its own opens as one, its name ready to be typed. */
export async function useAsTemplate(kind, { name, content }) {
  try {
    const made = await create({ kind, content, name, fromPage: true, replace: !!name });
    if (!name) return go(toTemplate(made.id) + '?name');
    toast(made.replaced ? `${made.name} replaced the template of that name` : `${made.name} is a template`, 9000, [
      { label: 'Open', run: () => go(toTemplate(made.id)) },
      {
        label: 'Undo',
        run: async () => {
          try {
            await api('DELETE', file(made.id));
            if (made.replaced) await api('POST', '/api/templates/restore', { id: made.replaced });
            if (location.hash.startsWith(TEMPLATES)) redraw();
          } catch (e) {
            toast(e.message);
          }
        },
      },
    ]);
  } catch (e) {
    toast(e.message || 'That could not be done.');
  }
}

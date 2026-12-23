/* One of your notes beside something else you write (the Studio's page): read there and written there as in Notes, and
   saved in the same way. mind/note.js draws it; here it gets a place of its own, and what leads out of it stays there. */
import { h } from '../dom.js';
import { ask, HOME, isNote, parent, stem } from './folders.js';
import { note } from './note.js';

/** Your notes that have these words, by name first and then by what they say; without words, the last ones written on. */
export async function found(q) {
  const { notes = [] } = await ask('/api/notes/list', q ? { q, limit: 60 } : { sort: 'updated', limit: 60 });
  return notes.filter(n => isNote(n.path)).map(n => ({ name: n.title || stem(n.path), by: (n.folder || '').split('/').pop(), note: n.path }));
}
export const nameOf = path => stem(path);

/** o: { path or null for a new one, called: the name a new one begins with, at: a heading, top: how far it was turned,
    named(path): it has a file, or another name; to(path, at): a link to a note was followed; none(): it is not here any more;
    seek(words): a tag was pressed } */
export function open(place, o) {
  const leaf = h('article', { class: 'nt-leaf' }),
    side = h('aside', { class: 'nt-side', hidden: true }), // what stands beside a note has no room here
    page = h('div', { class: 'mind note-beside' }, leaf, side),
    P = { page, leaf, side, col: h('nav'), folder: o.path ? parent(o.path) : '', path: o.path, called: o.called || '', stop: [], seek: o.seek, redrawColumn() {}, beside: { named: o.named, none: o.none, to: (...a) => page.isConnected && o.to(...a) } },
    scroll = () => leaf.querySelector('.ns');
  place.replaceChildren(page);
  const ready = note(P, o.at).then(() => {
    const s = scroll();
    if (!s) return;
    s.tabIndex = 0;
    if (o.top && !o.at) s.scrollTop = o.top;
  });
  leaf.addEventListener(
    'click',
    e => {
      const a = e.target.closest?.(`a[href^="${HOME}/n/"]`);
      if (!a || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      const [path, query] = a.getAttribute('href').slice(HOME.length + 3).split('?');
      o.to(path.split('/').map(decodeURIComponent).join('/'), new URLSearchParams(query).get('at'));
    },
    true,
  );
  return {
    ready,
    get path() {
      return P.path;
    },
    get top() {
      return scroll()?.scrollTop || 0;
    },
    /** A list of names is open over it, so the keys are for that. */
    busy: () => !!document.querySelector('.sheet-links'),
    /** Where it begins, or in a new one its first empty line. */
    write: () => P.words?.start(),
    close: () => P.words?.close(),
    reads: x => x === scroll(),
    focus: () => ready.then(() => page.isConnected && (P.path ? scroll()?.focus({ preventScroll: true }) : P.called ? P.words?.start() : leaf.querySelector('.ns-title')?.focus())),
    destroy() {
      for (const stop of P.stop) stop(); // the last words are saved
      page.remove();
    },
  };
}

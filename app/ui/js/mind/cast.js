/* A folder of characters: each of them with a face, those your writing speaks of most in front. */
import { h } from '../dom.js';
import { store } from '../store.js';
import { face } from './face.js';
import { ask, isNote, opening, stem, toNote } from './folders.js';

const KEY = 'notes.faces', // folder → true or false, where you chose otherwise
  FRONT = 3;
const chosen = folder => (store.get(KEY, null) || {})[folder];
export const choose = (folder, faces) => store.set(KEY, { ...store.get(KEY, null), [folder]: faces });
/** A folder has another name, and what you chose for it and for those in it goes along. */
export function castMoved(from, to) {
  const all = Object.entries(store.get(KEY, null) || {}),
    now = all.map(([f, faces]) => [f === from || f.startsWith(from + '/') ? to + f.slice(from.length) : f, faces]);
  if (now.some(([f], i) => f !== all[i][0])) store.set(KEY, Object.fromEntries(now));
}

/** Who is in this folder, or null when it is read as a list. */
export async function castOf(folder) {
  const own = chosen(folder);
  if (own === false) return null;
  const got = await ask('/api/notes/cast', { folder, ...(own && { all: 1 }) }).catch(() => null);
  return got?.notes.length && (own || got.cast) ? got.notes.filter(n => isNote(n.path)) : null;
}

/** The plates of a cast. A note about the folder itself is none of them, and comes back as the rest. */
export function plates(folder, all) {
  const name = folder.split('/').pop().toLowerCase(),
    about = n => [name, 'index', '_index', 'readme'].includes(stem(n.path).toLowerCase()),
    who = all.filter(n => !about(n)),
    front = who.length > FRONT * 2 && who[FRONT - 1].from > who.at(-1).from ? FRONT : 0;
  return {
    rest: all.filter(about),
    el: h(
      'div',
      { class: 'cs-all' },
      front ? h('div', { class: 'cs-front' }, who.slice(0, front).map(n => plate(n, true))) : null,
      h('div', { class: 'cs-more' }, who.slice(front).map(n => plate(n))),
    ),
  };
}
function plate(n, first) {
  const name = n.title || stem(n.path),
    says = n.is ? opening(n.is) : '',
    begins = (first || !says) && n.opening ? opening(n.opening) : '';
  return h(
    'a',
    { class: 'cs-one', href: toNote(n.path) },
    face(name, n.picture),
    h('b', null, name),
    says ? h('span', { class: 'cs-is' }, says) : null,
    begins ? h('span', { class: 'cs-says' }, begins) : null,
  );
}

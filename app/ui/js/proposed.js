/* Notes that agents proposed beside a passage: the list as the archive has it, and the way to them. A claim you took from
   an errand or from two agents is kept in the same file, and is no such note. */
import { api } from './archive.js';
import { emit, on } from './bus.js';
import { h } from './dom.js';
import { ofErrand } from '../desk/proposed-place.js';

export const proposed = { list: null, failed: false };
let loading = null, again = false;
export function loadProposed() {
  if (loading) return (again = true), loading; // something changed while it was read: once more after it
  loading = api('GET', '/api/proposals')
    .then(
      r => Object.assign(proposed, { list: r.proposals.filter(p => !ofErrand(p)).reverse(), failed: false }),
      () => Object.assign(proposed, { failed: true }),
    )
    .finally(() => {
      loading = null;
      if (again) return (again = false), loadProposed();
      emit('proposed');
    });
  return loading;
}

let drawLink = null, // of the link on the page now, as with the errands
  link = null;
on('proposed', () => drawLink?.());
on('proposed:changed', () => (proposed.list || drawLink) && loadProposed());
/** The way to them, there only while one waits. */
export function proposedLink() {
  const el = (link = h('span', { hidden: true }, h('a', { class: 'mbt', href: '#proposed' })));
  drawLink = () => {
    const n = (proposed.list || []).filter(p => p.status === 'pending').length;
    el.hidden = !n;
    el.firstChild.replaceChildren('Proposed notes\u00a0', h('span', { class: 'n' }, String(n)));
  };
  drawLink();
  loadProposed();
  return el;
}
// An agent in a window of its own writes without a word to this one.
const back = () => document.visibilityState === 'visible' && link?.isConnected && loadProposed();
addEventListener('focus', back);
document.addEventListener('visibilitychange', back);

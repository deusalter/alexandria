/* Pages the archive has two versions of, because two computers wrote on them. Nothing is said while everything agrees.
   Where there are two, a small tab hangs from the bar on that page; it leads to both, side by side (places/versions.js).
   A page that has not come whole from the other computer says so in the same spot. */
import { api, known } from './archive.js';
import { on, emit } from './bus.js';
import { h } from './dom.js';
import { state } from './state.js';

let two = [], missing = [], part = [];
export const twoOf = relPath => two.find(x => x.relPath === relPath) || null;
export const versionHref = c => '#versions/' + encodeURIComponent(c.id);
/** Files of a folder the other computer has and this one does not yet. */
export const awaited = folder => missing.filter(x => x.startsWith(folder + '/') && !x.slice(folder.length + 1).includes('/'));

const plain = s => { try { return decodeURIComponent(s); } catch { return s; } };
const here = () => plain((state.route?.hash || '').split('?')[0]);
/** Whether the open address is this page, or something inside it: a chapter, for the notes in a book. */
const isAt = route => {
  const at = here(), r = route && plain(route);
  if (!r || !r.includes('/')) return false;
  if (at === r || at.startsWith(r + '/')) return true;
  const { surface, arg } = state.route, open = surface === 'reader' && known((arg || '').split(':')[0]);
  return !!open && r === '#reader/' + open.workId;
};

let tab = null;
function mark() {
  const c = two.find(x => isAt(x.openRoute)), late = !c && part.some(x => isAt(x.openRoute));
  tab?.remove(); tab = null;
  if (c) tab = h('a', { id: 'two', href: versionHref(c) }, 'Two versions');
  else if (late) tab = h('p', { id: 'two', role: 'status' }, 'Still arriving');
  if (tab) document.getElementById('main').before(tab);
}

let asking = null, again = false;
/** Reads what there is now. Asked twice at once, it reads once more afterwards. */
export function look() {
  if (asking) { again = true; return asking; }
  asking = (async () => {
    try {
      const { conflicts } = await api('GET', '/api/sync/conflicts'), s = await api('GET', '/api/sync/status');
      two = conflicts;
      missing = (s.placeholders || []).map(x => x.originalRelPath);
      part = s.incomplete || [];
      mark();
      emit('versions:changed');
    } catch (e) { console.error(e); } // what was known stays
    asking = null;
    if (again) { again = false; look(); }
  })();
  return asking;
}
on('route', mark);
on('archive:named', mark);
on('sync', look);
addEventListener('focus', look); // you may come from the other computer's words having just arrived

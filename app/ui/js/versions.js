/* Pages the archive has two versions of, because two computers wrote on them. Nothing is said while everything agrees.
   Where there are two, a small tab hangs from the bar on that page; it leads to both, side by side (places/versions.js).
   A page that has not come whole from the other computer says so in the same spot. */
import { api, known } from './archive.js';
import { on, emit } from './bus.js';
import { h } from './dom.js';
import { state } from './state.js';

let two = [], missing = [], part = [], waiting = [];
export const twoOf = relPath => two.find(x => x.relPath === relPath) || null;
export const versionHref = c => '#versions/' + encodeURIComponent(c.id);
/** The two versions of a day in the daybook, which is all on one page: the day itself says it (mind/daybook.js). */
export const twoOfDay = id => two.find(x => x.domain === 'memory' && plain(x.openRoute) === '#human-memory/' + id) || null;
/** Whether a day of the daybook has come only in part. */
export const dayLate = id => part.some(x => plain(x.openRoute) === '#human-memory/' + id);
/** Files of a folder the other computer has and this one does not yet. */
export const awaited = folder => missing.filter(x => x.startsWith(folder + '/') && !x.slice(folder.length + 1).includes('/'));
/** Files waiting to be read (e.g. online-only cloud files not yet downloaded). */
export const waitingFiles = () => waiting;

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

/** A day of the daybook, which says it under its date. A note's address goes on with n/. */
const isDay = route => /^#human-memory\/(?!n\/)/.test(route || '');

let tab = null, said = null;
function mark() {
  const c = two.find(x => x.domain !== 'memory' && isAt(x.openRoute));
  const onArchiveSettings = here() === '#settings/archive' || here() === '#settings/backup';
  const waitHere = !c && !onArchiveSettings && waiting.find(x => isAt(x.openRoute));
  const late = !c && !waitHere && part.some(x => !isDay(x.openRoute) && isAt(x.openRoute));
  const anyWait = !c && !waitHere && !late && !onArchiveSettings && waiting.length > 0 ? waiting : null;
  const is = c ? versionHref(c) : waitHere ? 'wait:' + waitHere.relPath : late ? 'late' : anyWait ? 'waiting:' + anyWait.map(w => w.relPath).join(',') : null;
  if (tab?.isConnected && is === said) return; // it may have the focus
  tab?.remove(); tab = null; said = is;
  if (c) tab = h('a', { id: 'two', href: versionHref(c) }, 'Two versions');
  else if (waitHere) tab = h('a', { id: 'two', class: 'is-wait', href: '#settings/archive', title: waitHere.reason }, 'Waiting: ' + waitHere.name);
  else if (late) tab = h('p', { id: 'two', role: 'status' }, 'Still arriving');
  else if (anyWait) {
    const label = anyWait.length === 1 ? `Waiting: ${anyWait[0].name}` : `Waiting: ${anyWait.length} files`;
    tab = h('a', { id: 'two', class: 'is-wait', href: '#settings/archive', title: anyWait.map(w => w.reason).join('\n') }, label);
  }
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
      waiting = Array.isArray(s.waiting) ? s.waiting : [];
      missing = (s.placeholders || []).map(x => x.originalRelPath);
      part = [...(s.incomplete || []), ...(s.placeholders || []).filter(x => x.openRoute)];
      mark();
      emit('versions:changed');
    } catch (e) { console.error(e); } // what was known stays
    asking = null;
    if (again) { again = false; look(); }
  })();
  return asking;
}
on('route', mark);
on('address', mark); // the Reader and the Studio write where you are as you go
on('archive:named', mark);
// Before this point a focus or file change is covered by the first read.
export function watchVersions() {
  let soon = null;
  on('elsewhere', ({ changes, own }) => { // a second version came or went, or one of the two was written on
    if (own || (changes && !changes.some(c => c.kind === 'sync' || two.some(x => c.relPath && x.relPath.endsWith('/' + c.relPath))))) return;
    soon ||= setTimeout(() => { soon = null; look(); }, 250); // many files may come at once
  });
  on('notes:changed', ({ words }) => { if (words === undefined && two.some(x => x.domain === 'note')) look(); }); // you named, moved or threw away one yourself
  addEventListener('focus', look); // you may come from the other computer's words having just arrived
  look();
}

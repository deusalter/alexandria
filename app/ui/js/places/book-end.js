/* The end of a book: what you may read next, each book as your theme binds it, under the last words or on the page after them.
   It is not of the book: it is never marked, read aloud, copied or counted among its pages. */
import { A, api } from '../archive.js';
import { lastLine } from '../../reading/last-line.js';
import { h } from '../dom.js';
import { through } from '../read.js';
import { chapterCount, openTarget } from '../router.js';
import { capitals } from '../script.js';
import { store } from '../store.js';

const MOST = 3;
const opened = w => Math.max(store.when('place.' + w.id), store.when('last.' + w.id));
const came = w => String(w.acquired || '') + String(w.addedAt || '');
/** First what you are in the middle of, last opened first, but not only that; then by the same hand; then what came last and waits for you. Nothing you have read. */
export function nextAfter(work) {
  const left = A.works.filter(w => w.id !== work.id && !w.guide && chapterCount(w) > 0 && !through(w)), begun = left.filter(w => opened(w) && w.progress > 0).sort((a, b) => opened(b) - opened(a)).slice(0, MOST - 1);
  const same = w => Number(!!w.author && w.author === work.author), rest = left.filter(w => !begun.includes(w)).sort((a, b) => same(b) - same(a) || Number(!!opened(a)) - Number(!!opened(b)) || came(b).localeCompare(came(a)));
  return [...begun, ...rest].slice(0, MOST);
}
/** Its words are there at once, with room over them; the drawings come when that page is near. */
export function bookEnd(work) {
  const books = nextAfter(work); if (!books.length) return null;
  const el = h('nav', { class: 'book-end', 'aria-label': 'Read next', 'data-x': '', inert: true }, books.map(w => { const title = w.short || w.title || w.id;
    return h('a', { href: openTarget(w.id) }, h('span', { class: 'be-book' }), h('span', { class: 'be-title', ...capitals(title) }, title), w.author ? h('span', { class: 'be-by' }, w.author) : null); }));
  const rooms = [...el.querySelectorAll('.be-book')]; let worn = '', near = false, plate = null;
  const draw = () => {
    if (!near || !plate || !el.isConnected) return; const { theme, light } = document.documentElement.dataset, now = theme + light;
    if (now !== worn) { worn = now; rooms.forEach((r, i) => r.replaceChildren(plate(A.get(books[i].id) || books[i], true))); }
    for (const r of rooms) r.firstChild._place();
  };
  const watch = new IntersectionObserver(seen => {
    if (!seen.some(x => x.isIntersecting)) return; near = true; watch.disconnect();
    Promise.all([import('./plate.js'), import('../loader.js').then(m => m.fetchScreen('morning'))]).then(([m]) => { plate = m.plate; draw(); }).catch(e => console.error('next books', e));   // the names are there without them
  }, { rootMargin: '600px' }); watch.observe(el);
  // Keep the line in the existing space above the bindings. It must never move a word.
  const line = h('span', { class: 'be-time', dir: 'ltr' });
  let request = 0, host = null;
  const syncEndTime = () => {
    const cur = el.isConnected ? el.closest('.reading-host') : null;
    if (host && host !== cur) host.classList.remove('has-end-time');
    host = cur;
    if (host) host.classList.toggle('has-end-time', !el.inert && line.parentNode === el && Boolean(line.textContent));
  };
  el.refreshTime = async () => {
    if (el.inert || !el.isConnected) return;
    const mine = ++request;
    try {
      const { rows } = await api('GET', '/api/reading/sessions?book=' + encodeURIComponent(work.id));
      if (mine !== request || !el.isConnected) return;
      line.textContent = lastLine(rows, store.get('reading.days', {}));
      if (line.textContent) el.prepend(line); else line.remove();
      syncEndTime();
    } catch { if (mine === request) { line.remove(); syncEndTime(); } }
  };
  // The keyboard finds them when you are there: Tab in the middle of the chapter would carry you to its end.
  const io = new IntersectionObserver(seen => {
    el.inert = !seen.at(-1).isIntersecting;
    syncEndTime();
    if (!el.inert) el.refreshTime();
  });
  io.observe(el);
  el.syncTime = syncEndTime;
  el.destroy = () => {
    watch.disconnect();
    io.disconnect();
    if (host) { host.classList.remove('has-end-time'); host = null; }
  };
  el.placed = draw; return el;
}

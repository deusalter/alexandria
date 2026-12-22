/* Studio: a manuscript open where you left it, saved as you write. The writing itself is ui/studio; this gives it the
   archive, what agents said about it, and an address. */
import { A, api, openChapter, refresh } from '../archive.js';
import { askOpen, openAsk } from '../ask.js';
import { h } from '../dom.js';
import { searching } from '../search.js';
import { hand } from '../hand.js';
import { answersFor, drawFurniture } from '../page.js';
import { go, PLACES } from '../router.js';
import { scale } from '../scale.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { mount as openStudio } from '../../studio/index.js';
import { asset, remember, stuck, unsaved } from './reader.js';

// Kept when the place is drawn again (another theme, an agent's arrangement), so the caret stays where it was.
let now = null; // { host, arg, studio, page, leaving }
let wrote = false;

// Answers you asked agents for here, each beside the words it was about: { n: the chapter, quote, el }.
const remarks = id => answersFor(to => {
  const [ms, n] = String(to.textId || to.block || to.ref || '').split(/[:#]/)[0].split('/');
  return ms === id ? { n: Number(n) || 1, quote: to.quote || '' } : null;
}).map(({ target, ...x }) => ({ ...x, ...target }));

const isShown = id => { const el = document.getElementById(id); return el && !el.hidden; };
const context = shell => ({
  A, store, local: window.localStorage, api, remarks, go,
  // The Reader beside the manuscript: the same book, the same marks.
  reader: { A, api, chapter: openChapter, stuck, go, asset, remember, unsaved, local: window.localStorage, session: window.sessionStorage, scale: () => scale, empty() {} },
  scale: () => scale,
  bring: '#bring-in',
  exported: id => '#export/' + id,
  tuned: () => { const t = hand.layout.tune || {}; return { size: t.size, leading: t.leading, chars: t.measure }; },
  chapters: () => hand.layout.chapters || null,
  furniture: P => { if (state.route.surface === 'studio') drawFurniture(P); },
  ask: () => openAsk(),
  opened(P) { if (!now) return; now.page = P; P.lay = () => now?.studio.sides?.place(); },
  replace: address => { if (state.route.surface !== 'studio') return; shell.replace(address); if (now) now.arg = state.route.arg; },
  quiet: yes => document.body.classList.toggle('writing', yes),
  over: () => searching() || askOpen() || isShown('hand'),
  made: () => refresh(),
  unsaved,
  kept(m) { wrote = true; const x = A.manuscripts.find(y => y.id === m.id); if (x) Object.assign(x, { title: m.title, words: m.words, targetWords: m.targetWords }); },
});

// You came here with its number key, and the caret stands in your words. A number pressed next, before anything else,
// goes on to that place as it would from anywhere; it is not written into the manuscript.
let came = false;
addEventListener('pointerdown', () => { came = false; }, true);
addEventListener('keydown', e => {
  const typing = e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
  const to = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.isComposing && PLACES.find(p => p.key === e.key);
  if (typing && to && came && now?.host.contains(e.target)) { e.preventDefault(); e.stopImmediatePropagation(); if (to.id !== 'studio') go('#' + to.id); return; }
  came = !typing && !!to && to.id === 'studio';
}, true);

export function mount(main, route, shell) {
  if (now) { clearTimeout(now.leaving); main.append(now.host); }
  const at = route.query.get('at');
  if (now && now.studio.view && !at && (now.arg === route.arg || (!route.arg && now.studio.id))) now.studio.again();
  else if (now && now.studio.view && now.studio.show(route)) now.arg = route.arg;
  else {
    if (now) close();
    const it = now = { host: h('div', { class: 'reader-place' }), arg: route.arg, studio: null, page: null, leaving: 0 };
    main.append(it.host);
    it.studio = openStudio(it.host, route, context(shell));
    it.studio.ready.then(() => { if (now === it && !searching() && !askOpen()) it.studio.focus(); });
  }
  const it = now;
  return {
    get page() { return it.page; },
    focus: () => it.studio.view?.contentDOM || it.host.querySelector('input, a, button'),
    destroy() { it.leaving = setTimeout(() => { if (now === it) close(); }); },
  };
}
function close() {
  clearTimeout(now.leaving); const saved = now.studio.destroy(), last = parting = Promise.resolve(saved).finally(() => { if (parting === last) parting = null; }); now.host.remove(); now = null;
  if (wrote) { wrote = false; Promise.resolve(saved).then(refresh, refresh).catch(e => console.error(e)); }
}

/* The desktop app asks for the last words before its window closes, with 'ax:save'. The answer stands on the page:
   data-saved is "no" while they are on their way, then "yes" or "error". Words that are not in the archive are kept in
   localStorage under alexandria.unsaved.<manuscript>, notes under alexandria.unsaved-notes; 'ax:unsaved' says that they changed, and the desktop app keeps a copy. */
let parting = null; // the last words of a manuscript you have just left
addEventListener('ax:save', async () => {
  const words = [parting, now?.studio.save?.()].filter(Boolean), root = document.documentElement;
  if (!words.length) return;
  root.dataset.saved = 'no';
  const done = await Promise.all(words).catch(() => [false]);
  root.dataset.saved = done.includes(false) ? 'error' : 'yes';
});

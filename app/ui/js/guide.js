/* The guide is a book. F1 opens it at the chapter about the place you are in, and puts it on your shelf first if it is not there yet.
   F1 again brings you back. */
import { A, api, refresh } from './archive.js';
import { askOpen, closeAsk } from './ask.js';
import { toast } from './pieces.js';
import { back, behind, currentSurface, go, openTarget, redraw } from './router.js';
import { searchFor, searching } from './search.js';
import { state } from './state.js';
import { store } from './store.js';

/** The chapter about a place, by the name of its file in guide/. */
export const ABOUT = {
  library: 'the-shelf', reader: 'the-page', studio: 'the-desk', 'human-memory': 'notes', 'agent-memory': 'what-they-know', discovery: 'between-two-books', graph: 'between-two-books',
  morning: 'mornings', days: 'where-it-is-kept', sources: 'chapter-and-verse', questions: 'chapter-and-verse', export: 'the-desk', 'bring-in': 'the-desk', versions: 'the-desk', gathered: 'the-hand',
  'settings/look': 'eleven-rooms', 'settings/agents': 'asking', settings: 'where-it-is-kept', margin: 'the-margin', ask: 'asking', hand: 'the-hand',
};
function here() {
  const r = state.route, at = document.activeElement;
  if (searching()) return ABOUT.library;
  if (askOpen()) return ABOUT.ask;
  if (!document.getElementById('hand').hidden) return ABOUT.hand;
  if (r.surface === 'reader' && at?.closest('.margin')) return ABOUT.margin;
  return ABOUT[`${r.surface}/${r.arg}`] || ABOUT[currentSurface()];
}
/** Whether the guide is what you are reading. The list of its chapters may still be on its way. */
const inIt = () => { const g = A.works.find(w => w.guide), id = state.route.arg || ''; return currentSurface() === 'reader' && !!g && (id === g.id || id.startsWith(`t-${g.id.slice(2)}-`)); };

/** The guide as it is now, on your shelf. Your bookmarks in it and the place you were at go along with the words. */
async function bring(beside) {
  const got = await api('POST', '/api/guide', { beside }), { work, moved } = got;
  if (moved) {
    const on = p => (p && moved[p.block || p.textId] ? { ...p, ...(p.block ? { block: moved[p.block] } : {}), textId: (moved[p.block] || moved[p.textId]).split(':')[0] } : p);
    store.set('bookmarks.' + work.id, store.get('bookmarks.' + work.id, []).map(on)); store.set('place.' + work.id, on(store.get('place.' + work.id, null)));
  }
  store.set('guide', A.meta?.version || null);
  await refresh();
  return got;
}
/** Opens it: at a chapter, or where you left it. beside: the new one next to the one you have changed. */
export async function openGuide({ about = null, beside = false } = {}) {
  try {
    const { work, chapters, newer } = await bring(beside);
    go(about && chapters[about] ? '#reader/' + chapters[about] : openTarget(work.id));
    if (newer && store.get('guide.offered', null) !== A.meta?.version) { store.set('guide.offered', A.meta?.version || null); toast('There is a new guide.', 8000, { label: 'Add it', run: () => openGuide({ beside: true }) }); }
  } catch (e) { toast(e.message); }
}
export function guideHere() {
  const about = here(), again = inIt() && !!behind();
  if (searching()) searchFor(false);
  closeAsk(); // what you had begun to ask is there when you ask again
  return again ? back() : openGuide({ about });
}

/** Once after the app itself is new, the guide on your shelf is made new too. */
export async function renewGuide() {
  if (!A.works.some(w => w.guide) || store.get('guide', null) === (A.meta?.version || null)) return;
  try { if ((await bring(false)).moved && inIt()) redraw(); } catch { /* F1 tries again */ }
}

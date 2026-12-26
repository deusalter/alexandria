/* The questions behind a piece of writing, or standalone research: #questions/<manuscript-or-project>, with ?at=<line> at that one. In ui/desk/questions.js. */
import { makeQuestions } from '../../desk/questions.js';
import { A, AGENTS, agentName, api, openChapter } from '../archive.js';
import { toast } from '../pieces.js';
import { bookName, replace } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { askServer } from '../stream.js';
import { coming, slot } from '../themes.js';

export function mount(main, route, ctx) {
  const arg = route.arg || '';
  const isMs = /^ms-[^/]+$/.test(arg);
  const ms = isMs ? A.get(arg) : null;
  const projectId = !isMs && /^[a-z0-9][a-z0-9._-]*$/i.test(arg) ? arg : null;
  if ((isMs && !ms?.title) || (arg && !ms?.title && !projectId)) { ctx.go('#studio', { replace: true }); return {}; }
  const at = route.query.get('at'); if (at) replace('#questions/' + encodeURIComponent(arg)); // it is where you begin; from there you go on
  let page = null, dead = false; makeQuestions({ host: main, api, at, slot, coming, ...(ms?.title ? { ms } : { projectId }), bookOf: bookName, draftTitle: (id) => A.get(id)?.title || null, pieces: () => A.manuscripts.map(({ id, title }) => ({ id, title })).filter((x) => x.title), store, works: A.works || [], agentName, agents: AGENTS, hear: askServer, go: ctx.go,
    marked: (e) => e.textId ? A.annotations.filter((a) => a.quote && a.textId === e.textId && (!a.target || !e.blockId || a.target === e.blockId || /\n/.test(e.quote || ''))).map((a) => a.quote) : [], chapter: async (id) => { await openChapter(id); return { blocks: A.get(id)?.blocks || [] }; }, toast: (text, undo) => toast(text, undo ? 6000 : 4000, undo ? { label: 'Undo', run: undo } : null) }).then((p) => { page = p; if (dead) p.destroy(); });
  ctx.onKey(['Escape'], () => ctx.back());
  /** Another light or theme is the stylesheet's affair: it stays as it is, with what you are writing. */
  const again = () => { const same = !!page && state.route.surface === 'questions' && state.route.arg === route.arg && !state.route.query.get('at'); if (same) page.look(); return same; };
  return { focus: () => page?.focus(), again, destroy() { dead = true; page?.destroy(); } };
}

/* The questions behind a piece of writing: #questions/<manuscript>. In ui/desk/questions.js. */
import { makeQuestions } from '../../desk/questions.js';
import { A, AGENTS, agentName, api, openChapter } from '../archive.js';
import { toast } from '../pieces.js';
import { bookName } from '../router.js';
import { store } from '../store.js';
import { askServer } from '../stream.js';

export function mount(main, route, ctx) {
  const ms = A.get(route.arg); if (!/^ms-[^/]+$/.test(route.arg || '') || !ms?.title) { ctx.go('#studio', { replace: true }); return {}; }
  let page = null, dead = false; makeQuestions({ host: main, api, ms, bookOf: bookName, store, works: A.works || [], agentName, agents: AGENTS, hear: askServer, go: ctx.go,
    chapter: async (id) => { await openChapter(id); return { blocks: A.get(id)?.blocks || [] }; }, toast: (text, undo) => toast(text, undo ? 6000 : 4000, undo ? { label: 'Undo', run: undo } : null) }).then((p) => { page = p; if (dead) p.destroy(); });
  ctx.onKey(['Escape'], () => ctx.back());
  return { focus: () => page?.focus(), destroy() { dead = true; page?.destroy(); } };
}

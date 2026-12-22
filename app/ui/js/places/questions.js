/* The questions behind a piece of writing, or standalone research: #questions/<manuscript-or-project>. In ui/desk/questions.js. */
import { makeQuestions } from '../../desk/questions.js';
import { A, api } from '../archive.js';
import { bookName } from '../router.js';

export function mount(main, route, ctx) {
  const arg = route.arg || '';
  const isMs = /^ms-[^/]+$/.test(arg);
  const ms = isMs ? A.get(arg) : null;
  const projectId = !isMs && /^[a-z0-9][a-z0-9._-]*$/i.test(arg) ? arg : null;
  if ((isMs && !ms?.title) || (arg && !ms?.title && !projectId)) { ctx.go('#studio', { replace: true }); return {}; }
  let page = null, dead = false; makeQuestions({ host: main, api, ...(ms?.title ? { ms } : { projectId }), bookOf: bookName, draftTitle: (id) => A.get(id)?.title || null }).then((p) => { page = p; if (dead) p.destroy(); });
  ctx.onKey(['Escape'], () => ctx.back());
  return { focus: () => page?.focus(), destroy() { dead = true; page?.destroy(); } };
}

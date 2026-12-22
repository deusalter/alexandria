/* The questions behind a piece of writing: #questions/<manuscript>. In ui/desk/questions.js. */
import { makeQuestions } from '../../desk/questions.js';
import { A, api } from '../archive.js';
import { bookName } from '../router.js';

export function mount(main, route, ctx) {
  const ms = A.get(route.arg); if (!/^ms-[^/]+$/.test(route.arg || '') || !ms?.title) { ctx.go('#studio', { replace: true }); return {}; }
  let page = null, dead = false; makeQuestions({ host: main, api, ms, bookOf: bookName }).then((p) => { page = p; if (dead) p.destroy(); });
  ctx.onKey(['Escape'], () => ctx.back());
  return { focus: () => page?.focus(), destroy() { dead = true; page?.destroy(); } };
}

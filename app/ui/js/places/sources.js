/* What you cite: #sources, or #sources/<source> with that one open. In ui/desk/sources.js. */
import { makeSources } from '../../desk/sources.js';
import { A, api } from '../archive.js';
import { go } from '../router.js';

export function mount(main, route, ctx) {
  const page = makeSources({ host: main, A, api, page: true, read: (workId) => go('#reader/' + workId) });
  page.show(null, route.arg); ctx.onKey(['Escape'], () => ctx.back());
  return { focus: page.focus, destroy: page.destroy };
}

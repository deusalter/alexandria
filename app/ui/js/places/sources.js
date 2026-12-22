/* What you cite: #sources, or #sources/<source> with that one open. In ui/desk/sources.js. */
import { BUILTIN_STYLES, chosenCitationStyle, nameOfCitationStyle } from '../../desk/copy-quote.js';
import { makeSources } from '../../desk/sources.js';
import { A, api } from '../archive.js';
import { go } from '../router.js';
import { store } from '../store.js';

export function mount(main, route, ctx) {
  let styles = [...BUILTIN_STYLES];
  const loadStyles = () => api('GET', '/api/styles').then((l) => {
    if (!Array.isArray(l) || !l.length) return false;
    const next = l.map((s) => ({ id: s.id, name: nameOfCitationStyle(s) }));
    const changed = next.length !== styles.length || next.some((s, i) => s.id !== styles[i].id || s.name !== styles[i].name);
    styles = next;
    return changed;
  }).catch(() => false);
  const page = makeSources({
    host: main, A, api, store, page: true,
    style: () => chosenCitationStyle(store, A),
    styles: () => styles,
    restyle: (id) => { store.set('citation.style', id); },
    restyled: async (id) => { await loadStyles(); store.set('citation.style', id); },
    read: (workId) => go('#reader/' + workId),
  });
  page.show(null, route.arg);
  loadStyles().then((changed) => { if (changed) page.draw(); });
  ctx.onKey(['Escape'], () => ctx.back());
  return { focus: page.focus, destroy: page.destroy };
}
